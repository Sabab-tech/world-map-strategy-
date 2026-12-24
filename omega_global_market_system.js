/* OMEGA GLOBAL MARKET CLEARING SYSTEM v1.0.0
 * Real order-book aggregation and deterministic price discovery.
 * Reference prices are explicitly marked as REFERENCE_ONLY and never treated
 * as observed market prices.
 */
(function(g){
  'use strict';
  const VERSION='1.2.0',MAX_ORDERS=2048,MAX_MARKET_HISTORY=128;
  const clone=(v,seen=new WeakMap())=>{
    if(v===null||typeof v!=='object')return v;
    if(seen.has(v))return seen.get(v);
    if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}
    const o={};seen.set(v,o);for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function'&&v[k]!==undefined)o[k]=clone(v[k]);return o;
  };
  const id=v=>String(v??'').trim().toUpperCase();
  const n=v=>{const x=Number(v);return Number.isFinite(x)?x:null;};
  const token=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  const clamp=(v,a=0,b=1)=>{const x=n(v);return x===null?null:Math.max(a,Math.min(b,x));};
  const state=()=>g.Game?.state||g.gameState||{};
  const registry=()=>g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||g.Omega?.CanonicalIdentity||null;
  const canonical=v=>{try{const r=registry()?.resolveCountry?.(v);if(r?.id)return id(r.id);}catch(_){}return id(v);};
  const interop=()=>g.Omega?.MinistryInteroperability||g.OmegaMinistryInteroperability||null;
  const turn=()=>n(state()?.simulation?.turn??state()?.turn??state()?.simulationTurn??g.Omega?.Simulation?.clock?.turn)??0;
  function logisticsIndexForCountry(countryId,network){
    const runtime=g.Omega?.ResourceIndustrialNetwork||g.OmegaResourceIndustrialNetwork;
    try{return runtime?.getLogisticsStructuralIndex?.(countryId,network,{createIfMissing:false})||null;}catch(_){return null;}
  }
  const logisticsResourceKey=value=>String(value??'').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  function marketNow(){
    try{const value=Number(g.performance?.now?.());if(Number.isFinite(value))return value;}catch(_){}
    return Date.now();
  }
  function yieldMarketRefresh(){
    return new Promise(resolve=>{
      if(typeof g.setTimeout==='function'){g.setTimeout(resolve,0);return;}
      Promise.resolve().then(resolve);
    });
  }
  function drainMarketWorkSync(iterator){
    let next=iterator.next();
    while(!next.done)next=iterator.next();
    return next.value;
  }
  async function drainMarketWorkCooperatively(iterator,pacing){
    let next=iterator.next();
    while(!next.done){
      const now=marketNow(),sliceMs=Math.max(0,now-pacing.sliceStartedAt);
      pacing.maxSliceMs=Math.max(pacing.maxSliceMs,sliceMs);
      if(sliceMs>=MARKET_REFRESH_SLICE_MS){
        await yieldMarketRefresh();
        pacing.yieldCount+=1;
        pacing.sliceStartedAt=marketNow();
      }
      next=iterator.next();
    }
    // Include the generator's final tail in the budget and let the browser paint
    // before publishing even when the last chunk reaches the time-slice limit.
    const finalSliceMs=Math.max(0,marketNow()-pacing.sliceStartedAt);
    pacing.maxSliceMs=Math.max(pacing.maxSliceMs,finalSliceMs);
    if(finalSliceMs>=MARKET_REFRESH_SLICE_MS){
      await yieldMarketRefresh();
      pacing.yieldCount+=1;
      pacing.sliceStartedAt=marketNow();
    }
    return next.value;
  }
  async function yieldIfMarketSliceExpired(pacing){
    const now=marketNow(),sliceMs=Math.max(0,now-pacing.sliceStartedAt);
    if(sliceMs<MARKET_REFRESH_SLICE_MS)return false;
    pacing.maxSliceMs=Math.max(pacing.maxSliceMs,sliceMs);
    await yieldMarketRefresh();
    pacing.yieldCount+=1;
    pacing.sliceStartedAt=marketNow();
    return true;
  }
  // A market rebuild reads one stable world snapshot for every resource. Resolve each
  // country/domain bucket once so resource-by-resource clearing does not repeatedly scan
  // all country keys and re-resolve the same aliases.
  let activeMarketSnapshot=null;
  let activeProductIndex=null;
  let rebuildCountryInFlight=null;
  let marketSnapshotIndexCache=null,marketSnapshotCacheHits=0,marketSnapshotCacheBuilds=0;
  let productIndexCache=null,productIndexCacheSources=null,productIndexCacheHits=0,productIndexCacheBuilds=0;
  const countryTradeOrderRowsCache=new Map(),countryTradeOrderRowsVersions=new Map();
  let countryTradeOrderRowsGlobalVersion=0;
  const MARKET_REFRESH_SLICE_MS=6;
  const MARKET_REFRESH_DEBOUNCE_MS=180,MARKET_REFRESH_PIPELINE_RETRY_MS=350;
  const MARKET_REFRESH_GLOBAL_EVENTS=new Set([
    'OMEGA_TRADE_REQUEST_CREATED','OMEGA_TRADE_REQUEST_ACCEPTED','OMEGA_TRADE_REQUEST_REJECTED',
    'OMEGA_TRADE_COUNTER_OFFERED','OMEGA_TRADE_REQUEST_RETRY_CREATED','OMEGA_TRADE_REQUEST_RETRY_SCHEDULED',
    'OMEGA_MARKET_STRUCTURAL_SURPLUS_OFFERS_UPDATED',
    'OMEGA_FOREX_RATE_UPDATED','OMEGA_FOREX_MARKET_UPDATED','OMEGA_FX_RATE_UPDATED',
    'OMEGA_TRADE_SHIPMENT_CREATED','OMEGA_TRADE_SETTLEMENT_COMPLETED','OMEGA_TRADE_SETTLEMENT_FAILED',
    'OMEGA_RESOURCE_BUYER_ORDER_CREATED','OMEGA_RESOURCE_BUYER_ORDER_SETTLED'
  ]);
  const MARKET_REFRESH_EVENTS=Object.freeze([
    ...MARKET_REFRESH_GLOBAL_EVENTS,
    'OMEGA_RESOURCE_BATCH_CREATED','OMEGA_RESOURCE_INVENTORY_CHANGED','OMEGA_RESOURCE_INVENTORY_RECONCILED',
    'OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE','OMEGA_RESOURCE_EXTRACTION_COMPLETED','OMEGA_RESOURCE_PROCESSING_COMPLETED',
    'OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE','OMEGA_RESOURCE_DELIVERY_COMPLETED',
    'OMEGA_RESOURCE_MINE_WAREHOUSE_RECEIPT_POSTED','OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED',
    'OMEGA_FACTORY_CAPACITY_CHANGED','OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',
    'OMEGA_RESOURCE_ECONOMY_UPDATED','OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED'
  ]);
  let marketRefreshTimer=null,marketRefreshInFlight=false;
  let marketRefreshRequestedRevision=0,marketRefreshCompletedRevision=0;
  let marketRefreshReasons=Object.create(null),marketRefreshLastReasons=[];
  let marketRefreshLastError=null,marketRefreshLastAt=null;
  function invalidateCountryTradeOrderRows(countryIds){
    const ids=Array.isArray(countryIds)?countryIds:[countryIds];
    if(!ids.length||ids.every(value=>!value)){
      countryTradeOrderRowsGlobalVersion++;
      countryTradeOrderRowsCache.clear();return;
    }
    for(const value of ids){
      const cid=canonical(value);if(!cid)continue;
      countryTradeOrderRowsVersions.set(cid,(countryTradeOrderRowsVersions.get(cid)||0)+1);
      countryTradeOrderRowsCache.delete(cid);
    }
  }
  function marketEventCountries(event){
    const detail=event?.detail??{},payload=detail?.payload&&typeof detail.payload==='object'?detail.payload:{};
    const values=[detail.countryId,detail.playerCountryId,detail.sourceCountryId,detail.buyerCountryId,
      detail.sellerCountryId,payload.countryId,payload.playerCountryId,payload.sourceCountryId,
      payload.buyerCountryId,payload.sellerCountryId];
    return [...new Set(values.map(value=>value?canonical(value):'').filter(Boolean))];
  }
  function sameDomainKeys(source,expected){
    if(!source||typeof source!=='object')return!expected||expected.length===0;
    if(!Array.isArray(expected))return false;
    let index=0;
    for(const key in source){
      if(!Object.prototype.hasOwnProperty.call(source,key))continue;
      if(expected[index]!==key)return false;
      index++;
    }
    return index===expected.length;
  }
  function* createMarketSnapshotWork(options={}){
    const root=state()||{},domains=['trade','resource','finance','foreign','economy'];
    const registryRef=registry(),cached=marketSnapshotIndexCache;
    const validateDomainKeys=options.validateDomainKeys===true;
    let reusable=!!cached&&cached.root===root&&cached.registry===registryRef;
    // Country state transactions update values inside existing country buckets.
    // The automatic committed-day path can therefore reuse stable domain references
    // without enumerating every country key. Explicit synchronous full-market rebuilds
    // retain structural validation for legacy callers and out-of-session data changes.
    if(reusable){
      for(const domain of domains){
        const source=root[domain],keys=cached.domainKeys[domain];
        if(cached.domainSources[domain]!==((source&&typeof source==='object')?source:null)||
           (validateDomainKeys&&!sameDomainKeys(source,keys))){
          reusable=false;break;
        }
      }
    }
    if(reusable){
      marketSnapshotCacheHits++;
      const snapshot=cached.snapshot;
      snapshot.currencyByCountry.clear();
      snapshot.usdRateByCountry.clear();
      snapshot.cacheHit=true;
      return snapshot;
    }
    const countryIds=new Set(),buckets=Object.create(null),domainSources=Object.create(null),
      domainKeys=Object.create(null);
    let scanned=0;
    const resolveRow=row=>{
      const raw=row&&typeof row==='object'
        ?(row.iso3||row.iso3Code||row.countryCode||row.country_id||row.countryId||row.canonicalId||row.id||row.code)
        :row;
      const value=canonical(raw);
      if(value&&value!=='[OBJECT OBJECT]')countryIds.add(value);
    };
    try{
      const rows=registryRef?.list?.('COUNTRY')||registryRef?.list?.()||[];
      if(Array.isArray(rows)){
        for(const row of rows){
          resolveRow(row);
          if(++scanned%8===0)yield null;
        }
      }
    }catch(_){}
    for(const domain of domains){
      const source=root[domain];
      if(!source||typeof source!=='object'){domainSources[domain]=null;domainKeys[domain]=[];continue;}
      domainSources[domain]=source;
      const index=Object.create(null),keys=Object.keys(source);
      domainKeys[domain]=keys;
      for(const key of keys){
        const cid=canonical(key);
        if(cid){
          countryIds.add(cid);
          // A direct canonical key must win over an alias regardless of key order.
          if(key===cid||!Object.prototype.hasOwnProperty.call(index,cid))index[cid]=key;
        }
        if(++scanned%8===0)yield null;
      }
      buckets[domain]=index;
    }
    const countryRows=[...countryIds].filter(Boolean).sort();
    const snapshot={countryIds:countryRows,buckets,domainSources,domainKeys,
      currencyByCountry:new Map(),usdRateByCountry:new Map(),cacheHit:false};
    marketSnapshotIndexCache={root,registry:registryRef,domainSources,domainKeys,buckets,countryIds:countryRows,snapshot};
    marketSnapshotCacheBuilds++;
    return snapshot;
  }
  function createMarketSnapshot(){
    return drainMarketWorkSync(createMarketSnapshotWork({validateDomainKeys:true}));
  }
  const countries=()=>activeMarketSnapshot?activeMarketSnapshot.countryIds:(()=>{
    const out=new Set();
    const resolveRow=row=>{
      const raw=row&&typeof row==='object'
        ?(row.iso3||row.iso3Code||row.countryCode||row.country_id||row.countryId||row.canonicalId||row.id||row.code)
        :row;
      const value=canonical(raw);
      if(value&&value!=='[OBJECT OBJECT]')out.add(value);
    };
    try{
      const rows=registry()?.list?.('COUNTRY')||registry()?.list?.()||[];
      if(Array.isArray(rows))rows.forEach(resolveRow);
    }catch(_){}
    const s=state()||{};
    for(const domain of ['trade','resource','finance','foreign','economy']){
      const root=s[domain];
      if(root&&typeof root==='object')Object.keys(root).forEach(resolveRow);
    }
    return [...out].filter(Boolean).sort();
  })();
  function countryValue(c,path){
    const cid=canonical(c),parts=String(path||'').split('.'),domain=parts.shift();let bucket;
    if(activeMarketSnapshot){
      const source=activeMarketSnapshot.domainSources?.[domain],key=activeMarketSnapshot.buckets[domain]?.[cid];
      bucket=source&&key!==undefined?source[key]:undefined;
    }else{
      bucket=state()?.[domain];
      if(bucket&&typeof bucket==='object')bucket=bucket[cid]??bucket[Object.keys(bucket).find(k=>canonical(k)===cid)];
    }
    for(const p of parts){if(bucket==null||!Object.prototype.hasOwnProperty.call(Object(bucket),p))return undefined;bucket=bucket[p];}
    return bucket;
  }
  const SUPPLIER_INDEX_EVENTS=new Set([
    'OMEGA_RESOURCE_INVENTORY_CHANGED','OMEGA_RESOURCE_INVENTORY_RECONCILED',
    'OMEGA_RESOURCE_BATCH_CREATED','OMEGA_RESOURCE_DELIVERY_COMPLETED',
    'OMEGA_RESOURCE_MINE_WAREHOUSE_RECEIPT_POSTED','OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE',
    'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED','OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',
    'OMEGA_TRADE_SHIPMENT_CREATED','OMEGA_TRADE_SETTLEMENT_COMPLETED',
    'OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED'
  ]);
  const supplierIndexByResource=new Map();
  let supplierIndexInitialized=false,supplierIndexSource=null,supplierIndexBuilds=0,
    supplierIndexCountriesScanned=0,supplierIndexResourceRowsScanned=0,
    supplierIndexCountryUpdates=0,supplierIndexResourceUpdates=0,supplierIndexQueries=0;
  let supplierIndexStateCountryIds=new Set(),supplierIndexStateCountryCount=0,
    supplierIndexRosterDeltaScans=0;
  const supplierResourceToken=value=>token(value);
  function mapQuantity(map,rid){
    if(!map||typeof map!=='object'||Array.isArray(map))return null;
    const wanted=supplierResourceToken(rid);
    for(const key of Object.keys(map))if(supplierResourceToken(key)===wanted){
      const value=n(map[key]);return value===null?null:Math.max(0,value);
    }
    return null;
  }
  function addMapResourceKeys(target,map){
    if(!map||typeof map!=='object'||Array.isArray(map))return;
    for(const key of Object.keys(map)){const value=String(key||'').trim();if(value)target.set(supplierResourceToken(value),value);}
  }
  function supplierCountryResourceState(countryId){
    const cid=canonical(countryId),root=state()?.resource;
    if(!root||typeof root!=='object')return null;
    const direct=root[cid];if(direct&&typeof direct==='object')return direct;
    const key=Object.keys(root).find(value=>canonical(value)===cid);
    return key?root[key]:null;
  }
  function supplierReservationTotal(network,rid){
    const wanted=supplierResourceToken(rid),reservations=network?.reservations||{};
    let reserved=0;
    if(reservations&&typeof reservations==='object'&&!Array.isArray(reservations)){
      for(const row of Object.values(reservations)){
        if(!row||supplierResourceToken(row.resourceId)!==wanted)continue;
        if(!['RESERVED','ACTIVE'].includes(id(row.status)))continue;
        reserved+=Math.max(0,n(row.quantity)||0);
      }
    }
    const batchReservations=Array.isArray(network?.batchReservations)?network.batchReservations:[];
    for(const row of batchReservations){
      if(!row||supplierResourceToken(row.resourceId)!==wanted)continue;
      if(!['RESERVED','ACTIVE'].includes(id(row.status)))continue;
      reserved+=Math.max(0,n(row.remainingQuantity??row.quantity)||0);
    }
    return reserved;
  }
  function supplierTransitTotal(network,rid){
    const wanted=supplierResourceToken(rid),shipments=Array.isArray(network?.shipments)?network.shipments:[];
    return shipments.reduce((sum,row)=>{
      if(!row||supplierResourceToken(row.resourceId)!==wanted||id(row.status)!=='IN_TRANSIT')return sum;
      return sum+Math.max(0,n(row.remainingQuantity??row.quantity)||0);
    },0);
  }
  function supplierAvailableForCountry(countryId,rid,resourceState){
    const rs=resourceState||supplierCountryResourceState(countryId);
    if(!rs||typeof rs!=='object')return null;
    const raw=rs.warehouse&&typeof rs.warehouse==='object'?rs.warehouse:{};
    const processed=rs.processedWarehouse&&typeof rs.processedWarehouse==='object'?rs.processedWarehouse:{};
    const rawTotal=mapQuantity(raw.availableByResource,rid),processedTotal=mapQuantity(processed.availableByResource,rid);
    const hasWarehouse=rawTotal!==null||processedTotal!==null;
    const protectedStock=mapQuantity(rs.strategicReserve?.availableByResource,rid)||0;
    const network=rs.industrialNetwork||{};
    const tradeable=mapQuantity(rs.tradeAvailability,rid);
    let available=null,authority=null;
    if(hasWarehouse){
      const rawFree=Math.max(0,(rawTotal||0)-(mapQuantity(raw.reservedByResource,rid)||0));
      const processedFree=Math.max(0,(processedTotal||0)-(mapQuantity(processed.reservedByResource,rid)||0));
      available=Math.max(0,rawFree+processedFree-protectedStock);
      authority='RAW_AND_PROCESSED_WAREHOUSE_FREE_STOCK';
    }else if(tradeable!==null){
      const warehouseReserved=Math.max(mapQuantity(raw.reservedByResource,rid)||0,
        mapQuantity(processed.reservedByResource,rid)||0);
      const committed=Math.max(supplierReservationTotal(network,rid)+supplierTransitTotal(network,rid),warehouseReserved);
      available=Math.max(0,tradeable-protectedStock-committed);
      authority='PUBLISHED_TRADE_AVAILABILITY_NET_OF_PROTECTION';
    }else{
      const inventory=mapQuantity(rs.inventory,rid);
      if(inventory===null)return null;
      const warehouseReserved=Math.max(mapQuantity(raw.reservedByResource,rid)||0,
        mapQuantity(processed.reservedByResource,rid)||0);
      const committed=Math.max(supplierReservationTotal(network,rid)+supplierTransitTotal(network,rid),warehouseReserved);
      available=Math.max(0,inventory-protectedStock-committed);
      authority='LEGACY_INVENTORY_NET_OF_COMMITMENTS';
    }
    return{countryId:canonical(countryId),resourceId:String(rid),available:Number(available.toFixed(6)),
      authority,protectedStock,warehouseObserved:hasWarehouse};
  }
  function removeSupplierCountry(countryId,onlyResourceKey){
    const cid=canonical(countryId);
    for(const [key,rows] of supplierIndexByResource){
      if(onlyResourceKey&&key!==onlyResourceKey)continue;
      rows.delete(cid);
      if(!rows.size)supplierIndexByResource.delete(key);
    }
  }
  function indexSupplierRow(countryId,rid,resourceState){
    const key=supplierResourceToken(rid);if(!key)return;
    const row=supplierAvailableForCountry(countryId,rid,resourceState);
    const prior=supplierIndexByResource.get(key);
    if(row&&row.available>1e-9){
      const rows=prior||new Map();
      rows.set(canonical(countryId),row);
      supplierIndexByResource.set(key,rows);
    }else if(prior){
      prior.delete(canonical(countryId));if(!prior.size)supplierIndexByResource.delete(key);
    }
    supplierIndexResourceRowsScanned++;
  }
  function supplierResourceKeys(resourceState){
    const keys=new Map(),rs=resourceState||{};
    addMapResourceKeys(keys,rs.inventory);
    addMapResourceKeys(keys,rs.tradeAvailability);
    addMapResourceKeys(keys,rs.warehouse?.availableByResource);
    addMapResourceKeys(keys,rs.processedWarehouse?.availableByResource);
    addMapResourceKeys(keys,rs.strategicReserve?.availableByResource);
    return [...keys.values()];
  }
  function updateSupplierCountry(countryId,resourceIds){
    const cid=canonical(countryId);if(!cid)return false;
    const rs=supplierCountryResourceState(cid);
    if(rs)supplierIndexStateCountryIds.add(cid);
    const selected=Array.isArray(resourceIds)?[...new Set(resourceIds.map(supplierResourceToken).filter(Boolean))]:null;
    if(!selected){
      removeSupplierCountry(cid);
      const keys=supplierResourceKeys(rs);
      for(const rid of keys)indexSupplierRow(cid,rid,rs);
      supplierIndexResourceUpdates+=keys.length;
    }else{
      const originalResources=[...new Set(resourceIds.map(value=>String(value||'').trim()).filter(Boolean))];
      for(const rid of originalResources){
        const key=supplierResourceToken(rid);
        const prior=supplierIndexByResource.get(key);
        if(prior){prior.delete(cid);if(!prior.size)supplierIndexByResource.delete(key);}
        indexSupplierRow(cid,rid,rs);
      }
      supplierIndexResourceUpdates+=selected.length;
    }
    supplierIndexCountryUpdates++;
    return true;
  }
  function rebuildSupplierIndex(){
    supplierIndexByResource.clear();
    const ids=countries(),resourceRoot=state()?.resource||{};
    supplierIndexSource=resourceRoot;
    supplierIndexStateCountryIds=new Set(Object.keys(resourceRoot).map(canonical).filter(Boolean));
    supplierIndexStateCountryCount=Object.keys(resourceRoot).length;
    supplierIndexCountriesScanned=0;
    supplierIndexResourceRowsScanned=0;
    for(const cid of ids){
      const rs=supplierCountryResourceState(cid);
      for(const rid of supplierResourceKeys(rs))indexSupplierRow(cid,rid,rs);
      supplierIndexCountriesScanned++;
    }
    supplierIndexInitialized=true;
    supplierIndexBuilds++;
    return{countryCount:ids.length,commodityCount:supplierIndexByResource.size};
  }
  function syncSupplierIndexCountryRoster(){
    const resourceRoot=state()?.resource||{},keys=Object.keys(resourceRoot);
    if(keys.length===supplierIndexStateCountryCount)return false;
    supplierIndexRosterDeltaScans++;
    const current=new Set(keys.map(canonical).filter(Boolean));
    for(const cid of current)if(!supplierIndexStateCountryIds.has(cid))updateSupplierCountry(cid);
    for(const prior of supplierIndexStateCountryIds)if(!current.has(prior))removeSupplierCountry(prior);
    supplierIndexStateCountryIds=current;
    supplierIndexStateCountryCount=keys.length;
    return true;
  }
  function ensureSupplierIndex(){
    const resourceRoot=state()?.resource||null;
    if(!supplierIndexInitialized||supplierIndexSource!==resourceRoot){
      rebuildSupplierIndex();
      return;
    }
    // Country bucket creation/removal is detected without rescanning country inventories.
    // Only roster key changes trigger this bounded key reconciliation; commodity stock
    // changes continue to use the event-driven per-country/per-product path.
    syncSupplierIndexCountryRoster();
  }
  function updateSupplierIndexFromEvent(event){
    if(!SUPPLIER_INDEX_EVENTS.has(String(event?.type||'')))return;
    const detail=event?.detail??{},payload=detail?.payload&&typeof detail.payload==='object'?detail.payload:{};
    const ids=marketEventCountries(event);
    if(!ids.length){supplierIndexInitialized=false;return;}
    let resources=[];
    for(const source of [detail,payload]){
      for(const key of ['resourceId','productId','materialId'])if(source?.[key])resources.push(source[key]);
      for(const key of ['resourceIds','productIds','materialIds'])if(Array.isArray(source?.[key]))resources.push(...source[key]);
    }
    const unique=resources.length?[...new Set(resources.map(String))]:null;
    ids.forEach(cid=>updateSupplierCountry(cid,unique));
  }
  function supplierIndexSuppliers(rid){
    ensureSupplierIndex();supplierIndexQueries++;
    return[...(supplierIndexByResource.get(supplierResourceToken(rid))?.values()||[])];
  }
  const WORLD_BANK_PINK_SHEET_DEC_2026=Object.freeze({
    coal:{priceUsd:146.4,unit:'METRIC_TONNE',benchmark:'AUSTRALIA_THERMAL_COAL'},
    crude_oil:{priceUsd:95.3,unit:'BARREL',benchmark:'BRENT_CRUDE_OIL'},
    copper:{priceUsd:13109,unit:'METRIC_TONNE',benchmark:'COPPER_CATHODE'},
    iron_ore:{priceUsd:90.6,unit:'DRY_METRIC_TONNE',benchmark:'IRON_ORE_62_PERCENT_FE'},
    nickel:{priceUsd:15646,unit:'METRIC_TONNE',benchmark:'NICKEL'},
    tin:{priceUsd:44151,unit:'METRIC_TONNE',benchmark:'TIN'},
    zinc:{priceUsd:3735,unit:'METRIC_TONNE',benchmark:'ZINC'},
    gold:{priceUsd:3821,unit:'TROY_OUNCE',benchmark:'GOLD'},
    platinum:{priceUsd:1421,unit:'TROY_OUNCE',benchmark:'PLATINUM'},
    silver:{priceUsd:47.4,unit:'TROY_OUNCE',benchmark:'SILVER'},
    phosphate:{priceUsd:130,unit:'METRIC_TONNE',benchmark:'PHOSPHATE_ROCK'},
    potash:{priceUsd:354.3,unit:'METRIC_TONNE',benchmark:'POTASSIUM_CHLORIDE'}
  });
  // USD per canonical resource unit. Direct exchange benchmarks are kept separate
  // from lower-confidence industrial/gemstone estimates; these do not become executable asks.
  const RAW_PRICE_REFERENCE_USD=Object.freeze({
    aragonite:{price:25,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    basalt:{price:22,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    bauxite:{price:85,unit:'METRIC_TONNE',source:'INDUSTRY_MARKET_ESTIMATE',confidence:'MEDIUM'},
    boron:{price:700,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    chromite:{price:280,unit:'METRIC_TONNE',source:'INDUSTRY_MARKET_ESTIMATE',confidence:'LOW'},
    cobalt:{price:49585,unit:'METRIC_TONNE',source:'DEC_18_2026_LME_INDICATIVE',confidence:'MEDIUM'},
    construction_aggregate:{price:18,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    copper:{price:13109,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    coral_aggregate:{price:35,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    crude_oil:{price:95.3,unit:'BARREL',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    diamond:{price:100,unit:'CARAT',source:'SIMULATION_ESTIMATE_GEMSTONE_MIX',confidence:'LOW'},
    diatomite:{price:250,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    dolomite:{price:70,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    gold:{price:3821,unit:'TROY_OUNCE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    granite:{price:75,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    graphite:{price:410,unit:'METRIC_TONNE',source:'DEC_18_2026_CHINA_FLAKE_GRAPHITE',confidence:'MEDIUM'},
    gypsum:{price:20,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    ilmenite:{price:153,unit:'METRIC_TONNE',source:'DEC_18_2026_CHINA_ILMENITE_CONCENTRATE',confidence:'MEDIUM'},
    iron_ore:{price:90.6,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    limestone:{price:30,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    lithium:{price:12702,unit:'METRIC_TON_LCE',source:'DEC_2026_LITHIUM_CARBONATE_SPOT',confidence:'MEDIUM'},
    magnesite:{price:250,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    manganese:{price:400,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE_ORE_GRADE',confidence:'LOW'},
    marble:{price:500,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    natural_gas:{price:596428000,unit:'BCM',source:'WORLD_BANK_LNG_MMBTU_CONVERSION',confidence:'LOW'},
    nickel:{price:15646,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    niobium:{price:45000,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE_FERRONIOBIUM_PROXY',confidence:'LOW'},
    oil_shale:{price:40,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    phosphate:{price:130,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    platinum:{price:1421,unit:'TROY_OUNCE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    potash:{price:354.3,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    rare_earth:{price:15000,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE_NDPR_OXIDE_PROXY',confidence:'LOW'},
    ruby:{price:87.16,unit:'CARAT',source:'GEMFIELDS_DEC_14_2026_MIXED_QUALITY_AUCTION',confidence:'MEDIUM'},
    rutile:{price:1171,unit:'METRIC_TONNE',source:'DEC_18_2026_CHINA_RUTILE_CONCENTRATE',confidence:'MEDIUM'},
    salt:{price:60,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE',confidence:'LOW'},
    silver:{price:47.4,unit:'TROY_OUNCE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    tin:{price:44151,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'},
    tungsten:{price:50000,unit:'METRIC_TONNE',source:'SIMULATION_ESTIMATE_TUNGSTEN_CONCENTRATE',confidence:'LOW'},
    uranium:{price:233500,unit:'METRIC_TONNE_U',source:'SPROTT_DEC_2026_U3O8_SPOT_CONVERSION',confidence:'MEDIUM'},
    zinc:{price:3735,unit:'METRIC_TONNE',source:'WORLD_BANK_PINK_SHEET_DEC_2026',confidence:'HIGH'}
  });
  function unitToken(value){return String(value||'').toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');}
  function benchmarkPriceForResource(rid,row){
    const benchmark=WORLD_BANK_PINK_SHEET_DEC_2026[token(rid)];if(!benchmark)return null;
    const unit=unitToken(row?.unit||benchmark.unit);
    const tonneUnits=['TON','TONS','TONNE','TONNES','METRIC_TON','METRIC_TONS','METRIC_TONNE','METRIC_TONNES','MT'];
    const isTonne=tonneUnits.includes(unit);
    const troyUnits=['TROY_OUNCE','TROY_OUNCES','TOZ','OZT'];
    if(troyUnits.includes(unit))return{price:benchmark.priceUsd,unit:row?.unit||benchmark.unit,
      source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK',confidence:'HIGH'};
    if((unit==='BARRELS_PER_DAY'||unit==='BARREL_PER_DAY')&&benchmark.unit==='BARREL')
      return{price:benchmark.priceUsd,unit:row?.unit||benchmark.unit,source:'WORLD_BANK_PINK_SHEET_DEC_2026',
        benchmark:benchmark.benchmark,numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK',confidence:'HIGH'};
    if(isTonne&&troyUnits.includes(unitToken(benchmark.unit))){
      return{price:benchmark.priceUsd*32150.7465686,unit:row?.unit||'METRIC_TONNE',
        source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,conversion:'TROY_OUNCE_TO_METRIC_TONNE',
        numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK'};
    }
    if(benchmark.unit==='DRY_METRIC_TONNE'&&isTonne)return{price:benchmark.priceUsd,unit:row?.unit||benchmark.unit,
      source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,conversion:'DRY_METRIC_TONNE_APPROX_METRIC_TONNE',
      numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK'};
    if(benchmark.unit==='BARREL'&&isTonne)return{price:benchmark.priceUsd*7.33,unit:row?.unit||'METRIC_TONNE',
      source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,conversion:'BARREL_TO_METRIC_TONNE_APPROX_7_33',
      numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK',confidence:'MEDIUM'};
    if(benchmark.unit==='MMBTU'&&unit==='MMBTU')return{price:benchmark.priceUsd,unit:row?.unit||benchmark.unit,
      source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK'};
    if(benchmark.unit==='MMBTU'&&unit==='BCM')return{price:benchmark.priceUsd*35800000,unit:row?.unit||'BCM',
      source:'WORLD_BANK_PINK_SHEET_DEC_2026',benchmark:benchmark.benchmark,conversion:'MMBTU_TO_BCM_APPROX_35_8M',
      numeraire:'USD',referenceOnly:true,priceProvenance:'OBSERVED_BENCHMARK',confidence:'LOW'};
    return null;
  }
  function rawReferencePrice(rid){
    const rt=g.ResourceMinistryEngine?.resourceTypes||[];
    const row=Array.isArray(rt)?rt.find(x=>token(x?.id)===token(rid)):null;
    const benchmark=benchmarkPriceForResource(rid,row);
    if(benchmark)return benchmark;
    const estimate=RAW_PRICE_REFERENCE_USD[token(rid)];
    if(estimate)return{price:estimate.price,unit:row?.unit||estimate.unit,
      source:estimate.source,numeraire:'USD',referenceOnly:true,
      priceProvenance:String(estimate.source).indexOf('SIMULATION_ESTIMATE')===0?'SIMULATION_ESTIMATE':
        (String(estimate.source).indexOf('INDUSTRY_MARKET_ESTIMATE')===0?'MARKET_PROXY':'OBSERVED_MARKET_REFERENCE'),
      confidence:estimate.confidence};
    const p=n(row?.basePrice);
    return p===null?null:{price:p,unit:row?.unit||null,source:'ResourceMinistryEngine.resourceTypes.basePrice',
      numeraire:'LOCAL',referenceOnly:true,priceProvenance:'BASELINE_REFERENCE',confidence:'UNVERIFIED'};
  }
  let estimatedFactoryPriceCache=null,estimatedFactoryPriceSources=null;
  function factoryPriceEstimate(rid,seen=new Set()){
    const key=token(rid);
    if(!key||seen.has(key)||seen.size>8)return null;
    const product=describeProduct(rid);
    if(product.productType!=='FACTORY_PRODUCT'||product.usageClass==='NOT_DIRECTLY_CONSUMED')return null;
    const resourceRows=g.ResourceMinistryEngine?.resourceTypes||null;
    const catalog=g.OmegaResourceIndustrialCatalogData||g.Omega?.ResourceIndustrialCatalogData||
      g.OmegaResourceIndustrialNetwork?.catalog||g.Omega?.ResourceIndustrialNetwork?.catalog||null;
    if(estimatedFactoryPriceCache&&estimatedFactoryPriceSources?.resourceRows===resourceRows&&estimatedFactoryPriceSources?.catalog===catalog&&
       estimatedFactoryPriceCache.has(key))return estimatedFactoryPriceCache.get(key);
    const nextSeen=new Set(seen);nextSeen.add(key);
    const recipes=[];
    for(const [inputId,rule] of Object.entries(catalog?.processingRules||{})){
      if(rule?.outputs&&Object.keys(rule.outputs).some(output=>token(output)===key))
        recipes.push({inputs:rule.inputs||{[inputId]:1},outputs:rule.outputs,role:product.productRole});
    }
    for(const recipe of Object.values(catalog?.downstreamFactoryRecipes||{})){
      if(recipe?.outputs&&Object.keys(recipe.outputs).some(output=>token(output)===key))
        recipes.push({inputs:recipe.inputs||{},outputs:recipe.outputs,role:product.productRole});
    }
    const estimates=[];
    for(const recipe of recipes){
      const inputs=Object.entries(recipe.inputs||{}),outputs=Object.entries(recipe.outputs||{});
      if(!inputs.length||!outputs.length)continue;
      let inputCost=0,inputCount=0,unpricedInput=false;
      for(const [inputId,quantity] of inputs){
        const amount=n(quantity);if(amount===null||amount<=0)continue;
        const raw=rawReferencePrice(inputId);
        const upstream=raw||factoryPriceEstimate(inputId,nextSeen);
        if(!upstream||n(upstream.price)===null||upstream.price<=0){unpricedInput=true;break;}
        inputCost+=upstream.price*amount;inputCount++;
      }
      if(!inputCount||unpricedInput)continue;
      const sellable=outputs.reduce((sum,[outputId,quantity])=>{
        const output=describeProduct(outputId);
        const amount=n(quantity)||0;
        return output.usageClass==='NOT_DIRECTLY_CONSUMED'?sum:sum+Math.max(0,amount);
      },0);
      const targetQty=outputs.reduce((sum,[outputId,quantity])=>token(outputId)===key?sum+Math.max(0,n(quantity)||0):sum,0);
      if(!(sellable>0&&targetQty>0))continue;
      const share=product.productRole==='BY_PRODUCT'?0.22:
        product.productRole==='CO_PRODUCT'?0.78:product.productRole==='PRIMARY_OUTPUT'?1.12:1;
      estimates.push({price:(inputCost/sellable)*1.16*share,sourceRecipeIds:product.sourceRecipeIds||[]});
    }
    if(!estimatedFactoryPriceCache||estimatedFactoryPriceSources?.resourceRows!==resourceRows||estimatedFactoryPriceSources?.catalog!==catalog){
      estimatedFactoryPriceCache=new Map();estimatedFactoryPriceSources={resourceRows,catalog};
    }
    if(!estimates.length){estimatedFactoryPriceCache.set(key,null);return null;}
    const price=estimates.reduce((sum,row)=>sum+row.price,0)/estimates.length;
    const result={price,unit:product.unit||'SIMULATION_RESOURCE_UNIT',source:'RECIPE_INPUT_COST_ESTIMATE',
      numeraire:'USD',referenceOnly:true,priceProvenance:'SIMULATION_ESTIMATE',
      confidence:'LOW',sourceRecipeIds:product.sourceRecipeIds||[],processingMarkup:0.16};
    estimatedFactoryPriceCache.set(key,result);
    return result;
  }
  function completedSettlementReferencePrice(rid){
    const marketOwner=playerSimulationCountryId();
    const index=marketOwner?countryValue(marketOwner,'trade.settlementPriceIndex'):null;
    if(!index||typeof index!=='object')return null;
    const key=Object.keys(index).find(value=>token(value)===token(rid));
    const row=key?index[key]:null,price=n(row?.weightedAveragePriceUsd);
    if(price===null||price<=0)return null;
    return{price,unit:describeProduct(rid).unit||null,
      source:'COMPLETED_TRADE_SETTLEMENT_WMA',numeraire:'USD',referenceOnly:true,
      priceProvenance:'OBSERVED_SETTLEMENT_WMA',confidence:(n(row.sampleCount)||0)>=5?'HIGH':'MEDIUM',
      settlementSampleCount:n(row.sampleCount)||0,lastSettlementId:row.lastSettlementId||null,
      lastSettlementTurn:n(row.lastSettlementTurn)||null,windowSize:n(row.windowSize)||20};
  }
  function referencePrice(rid){
    return completedSettlementReferencePrice(rid)||rawReferencePrice(rid)||factoryPriceEstimate(rid);
  }
  function currency(c){
    const target=canonical(c),cache=activeMarketSnapshot?.currencyByCountry;
    if(cache?.has(target))return cache.get(target);
    const remember=value=>{if(cache)cache.set(target,value);return value;};
    const stored=String(countryValue(c,'finance.currencyCode')||countryValue(c,'economy.currency_code')||countryValue(c,'economy.currencyCode')||countryValue(c,'trade.settlementCurrency')||'').trim().toUpperCase();
    if(stored)return remember(stored);

    // Finance country buckets are not guaranteed to be materialized in older saves.
    // Currency identity still belongs to the canonical Finance/Forex profile registry.
    const monetary=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
    if(!monetary)return remember(null);
    if(!target)return remember(null);

    // Forex quote rows expose the canonical countryCode used by the simulation
    // state (often ISO2) as well as the source ISO3. Prefer that exact key before
    // falling back to Finance profile identity resolution.
    if(typeof monetary.getCountryQuotes==='function'){
      try{
        const quotes=monetary.getCountryQuotes('SIMULATION')||[];
        const quote=quotes.find(row=>
          [row?.countryCode,row?.iso3].some(value=>
            value&&(id(value)===target||canonical(value)===target)));
        const quoteCode=String(quote?.currencyCode||'').trim().toUpperCase();
        if(quoteCode)return remember(quoteCode);
      }catch(_){}
    }
    if(typeof monetary.getProfiles!=='function'||typeof monetary.getCurrencyCode!=='function')return remember(null);
    let profiles=[];
    try{profiles=monetary.getProfiles()||[];}catch(_){return remember(null);}
    const profile=profiles.find(row=>
      [row?.countryCode,row?.code,row?.iso2,row?.iso3]
        .some(value=>value&&(id(value)===target||canonical(value)===target)));
    if(!profile)return remember(null);
    try{return remember(String(monetary.getCurrencyCode(profile)||'').trim().toUpperCase()||null);}
    catch(_){return remember(null);}
  }
  function usdRate(c){
    const target=canonical(c),cache=activeMarketSnapshot?.usdRateByCountry;
    if(cache?.has(target))return cache.get(target);
    const remember=value=>{if(cache)cache.set(target,value);return value;};
    const code=currency(c);
    if(!code)return remember(null);
    if(code==='USD')return remember(1);
    const raw=n(countryValue(c,'economy.exchange_rate_usd')??countryValue(c,'finance.exchange_rate_usd')??countryValue(c,'finance.usdPerUnit'));
    if(raw!==null&&raw>0)return remember(raw);

    // Trade settlement and market clearing must share the same canonical Forex
    // simulation rate. A country's Finance bucket can contain a valid currency code
    // while its legacy exchange_rate_usd field is still absent; returning null here
    // silently drops its bids/asks from the executable order book.
    const monetary=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
    if(!monetary||typeof monetary.getRate!=='function')return remember(null);
    const simulationRate=n(monetary.getRate(code,'SIMULATION'));
    return remember(simulationRate!==null&&simulationRate>0?simulationRate:null);
  }
  function toUsd(c,price){
    const p=n(price),r=usdRate(c);if(p===null||r===null)return null;
    return currency(c)==='USD'?p:p/r;
  }
  function* resourceIdsWork(countryRows,options={}){
    const ids=new Set;
    let scanned=0;
    const playerCountryId=options.playerCountryId?canonical(options.playerCountryId):null;
    const scoped=!!playerCountryId;
    const rt=g.ResourceMinistryEngine?.resourceTypes;
    if(Array.isArray(rt))for(const x of rt)if(x?.id)ids.add(String(x.id));
    // A player-day market refresh starts from the authoritative resource/factory
    // catalog and the selected country's live stock keys. NPC stock is a baseline,
    // not a daily production feed, so it must not trigger a world inventory scan.
    if(scoped){
      const index=currentProductIndex();
      for(const source of [index.rawById,index.factoryById]){
        if(!source||typeof source!=='object')continue;
        for(const key in source){
          if(!Object.prototype.hasOwnProperty.call(source,key))continue;
          const row=source[key],resourceId=String(row?.id||key).trim();
          if(resourceId)ids.add(resourceId);
          if(++scanned%64===0)yield null;
        }
      }
    }
    const rows=scoped?[playerCountryId]:(Array.isArray(countryRows)?countryRows:countries());
    const addKeys=function*(source){
      if(!source||typeof source!=='object')return;
      for(const key in source){
        if(!Object.prototype.hasOwnProperty.call(source,key))continue;
        ids.add(key);
        if(++scanned%64===0)yield null;
      }
    };
    for(let countryIndex=0;countryIndex<rows.length;countryIndex++){
      const c=rows[countryIndex];
      const inv=countryValue(c,'resource.inventory'),prod=countryValue(c,'resource.production'),cons=countryValue(c,'resource.consumption');
      yield* addKeys(inv);
      yield* addKeys(prod);
      yield* addKeys(cons);
      if(options.includeMarketOrders!==false){
        const req=countryValue(c,'trade.importRequests');
        if(Array.isArray(req))for(const row of req){
          if(row?.resourceId)ids.add(row.resourceId);
          if(++scanned%64===0)yield null;
        }
        const offers=countryValue(c,'trade.offerBook');
        if(offers&&typeof offers==='object'){
          if(Array.isArray(offers)){
            for(const row of offers){
              if(row?.resourceId)ids.add(row.resourceId);
              if(++scanned%64===0)yield null;
            }
          }else{
            for(const key in offers){
              if(!Object.prototype.hasOwnProperty.call(offers,key))continue;
              const value=offers[key];
              if(value&&typeof value==='object')ids.add(value.resourceId||key);
              if(++scanned%64===0)yield null;
            }
          }
        }
      }
      if((countryIndex+1)%8===0)yield null;
    }
    return [...ids].map(String).filter(Boolean).sort((a,b)=>token(a).localeCompare(token(b)));
  }
  function resourceIds(){
    return drainMarketWorkSync(resourceIdsWork());
  }
  function referencePrice(rid){
    return completedSettlementReferencePrice(rid)||rawReferencePrice(rid)||factoryPriceEstimate(rid);
  }
  function displayProductName(value){
    const raw=String(value||'').trim();
    if(!raw)return 'Unknown product';
    return raw.toLowerCase().replace(/[_-]+/g,' ').replace(/\b[a-z]/g,function(ch){return ch.toUpperCase();});
  }
  function buildProductIndex(){
    const rawById=Object.create(null),factoryById=Object.create(null);
    const resourceRows=g.ResourceMinistryEngine?.resourceTypes;
    (Array.isArray(resourceRows)?resourceRows:[]).forEach(function(row){
      const rid=String(row?.id||row?.resourceId||'').trim(),key=token(rid);
      if(!key)return;
      rawById[key]={id:rid,productId:rid,name:String(row.name||row.label||displayProductName(rid)),
        productType:'RAW_RESOURCE',productRole:'RAW_MATERIAL',unit:row.unit||null,
        referencePrice:n(row.basePrice),sourceFactoryTypes:[],sourceRecipeIds:[],usageClass:'RAW_RESOURCE',
        endUses:[],catalogAuthority:'RESOURCE_MINISTRY_CANONICAL_CATALOG'};
    });
    const catalog=g.OmegaResourceIndustrialCatalogData||g.Omega?.ResourceIndustrialCatalogData||
      g.OmegaResourceIndustrialNetwork?.catalog||g.Omega?.ResourceIndustrialNetwork?.catalog||{};
    const productUses=catalog.productUseCatalog?.products||{};
    const rolePriority={FACTORY_OUTPUT:1,BY_PRODUCT:2,CO_PRODUCT:3,PRIMARY_OUTPUT:4,PROCESSING_OUTPUT:1};
    function roleOf(rid,presentation,fallback){
      const wanted=token(rid),primary=Array.isArray(presentation?.primaryOutputs)?presentation.primaryOutputs:[],
        co=Array.isArray(presentation?.coProducts)?presentation.coProducts:[],
        by=Array.isArray(presentation?.byProducts)?presentation.byProducts:[];
      if(primary.some(function(x){return token(x)===wanted;}))return 'PRIMARY_OUTPUT';
      if(co.some(function(x){return token(x)===wanted;}))return 'CO_PRODUCT';
      if(by.some(function(x){return token(x)===wanted;}))return 'BY_PRODUCT';
      return fallback||'FACTORY_OUTPUT';
    }
    function addFactoryOutput(rid,recipeId,factoryType,unit,presentation){
      const productId=String(rid||'').trim(),key=token(productId);
      if(!key||rawById[key])return;
      const existing=factoryById[key]||{
        id:productId,productId:productId,name:displayProductName(productId),
        productType:'FACTORY_PRODUCT',productRole:'FACTORY_OUTPUT',
        unit:unit||'SIMULATION_RESOURCE_UNIT',sourceFactoryTypes:[],sourceRecipeIds:[],
        usageClass:null,endUses:[],catalogAuthority:'OMEGA_RESOURCE_INDUSTRIAL_CATALOG_V1'
      };
      const role=roleOf(productId,presentation,recipeId&&String(recipeId).indexOf('PROCESSING_RULE:')===0?'PROCESSING_OUTPUT':'FACTORY_OUTPUT');
      if((rolePriority[role]||0)>(rolePriority[existing.productRole]||0))existing.productRole=role;
      if(recipeId&&existing.sourceRecipeIds.indexOf(String(recipeId))<0)existing.sourceRecipeIds.push(String(recipeId));
      if(factoryType&&existing.sourceFactoryTypes.indexOf(String(factoryType))<0)existing.sourceFactoryTypes.push(String(factoryType));
      if(unit)existing.unit=unit;
      const use=productUses[key]||productUses[productId]||{};
      if(use.usageClass)existing.usageClass=use.usageClass;
      if(Array.isArray(use.endUses))existing.endUses=use.endUses.slice(0,6);
      if(use.name||use.displayName||use.label)existing.name=String(use.name||use.displayName||use.label);
      factoryById[key]=existing;
    }
    Object.entries(catalog.processingRules||{}).forEach(function(entry){
      const inputId=entry[0],rule=entry[1]||{};
      Object.keys(rule.outputs||{}).forEach(function(rid){
        addFactoryOutput(rid,rule.recipeId||('PROCESSING_RULE:'+inputId),rule.factoryType,
          rule.outputUnit||'SIMULATION_RESOURCE_UNIT',rule.presentation||{});
      });
    });
    Object.entries(catalog.downstreamFactoryRecipes||{}).forEach(function(entry){
      const recipe=entry[1]||{},recipeId=recipe.recipeId||entry[0];
      Object.keys(recipe.outputs||{}).forEach(function(rid){
        addFactoryOutput(rid,recipeId,recipe.factoryType,recipe.outputUnit||'SIMULATION_RESOURCE_UNIT',recipe.presentation||{});
      });
    });
    return{rawById:rawById,factoryById:factoryById};
  }
  function currentProductIndex(){
    if(activeProductIndex)return activeProductIndex;
    const resourceRows=g.ResourceMinistryEngine?.resourceTypes||null;
    const catalog=g.OmegaResourceIndustrialCatalogData||g.Omega?.ResourceIndustrialCatalogData||
      g.OmegaResourceIndustrialNetwork?.catalog||g.Omega?.ResourceIndustrialNetwork?.catalog||null;
    const productUses=catalog?.productUseCatalog?.products||null;
    const processingRules=catalog?.processingRules||null;
    const downstreamRecipes=catalog?.downstreamFactoryRecipes||null;
    const cached=productIndexCacheSources;
    if(productIndexCache&&cached&&cached.resourceRows===resourceRows&&cached.catalog===catalog&&
       cached.productUses===productUses&&cached.processingRules===processingRules&&
       cached.downstreamRecipes===downstreamRecipes){
      productIndexCacheHits++;return productIndexCache;
    }
    productIndexCache=buildProductIndex();
    productIndexCacheSources={resourceRows,catalog,productUses,processingRules,downstreamRecipes};
    productIndexCacheBuilds++;
    return productIndexCache;
  }
  function describeProduct(resourceId){
    const key=token(resourceId),index=currentProductIndex();
    const row=index.rawById[key]||index.factoryById[key];
    if(row)return clone(row);
    return{id:String(resourceId||''),productId:String(resourceId||''),name:displayProductName(resourceId),
      productType:'UNCLASSIFIED',productRole:null,unit:null,sourceFactoryTypes:[],sourceRecipeIds:[],
      usageClass:null,endUses:[],catalogAuthority:'UNCLASSIFIED_LEGACY_IDENTITY'};
  }
  function productCatalog(){
    const index=currentProductIndex();
    return clone(Object.values(index.rawById).concat(Object.values(index.factoryById))
      .sort(function(a,b){
        if(a.productType!==b.productType)return a.productType==='RAW_RESOURCE'?-1:1;
        return String(a.name||a.id).localeCompare(String(b.name||b.id));
      }));
  }
  function bookForProduct(resourceId){
    const books=g.__OmegaMarketBooks||{},key=Object.keys(books).find(function(x){return token(x)===token(resourceId);});
    return key?books[key]:null;
  }
  function marketLanes(){
    const lanes={rawResources:[],factoryProducts:[],summary:{rawCatalogCount:0,factoryProductCatalogCount:0,
      activeRawResourceCount:0,activeFactoryProductCount:0,turn:turn()}};
    const catalogRows=productCatalog();
    lanes.summary.rawCatalogCount=catalogRows.filter(function(x){return x.productType==='RAW_RESOURCE';}).length;
    lanes.summary.factoryProductCatalogCount=catalogRows.filter(function(x){return x.productType==='FACTORY_PRODUCT';}).length;
    const discovered=new Set(resourceIds().map(token));
    catalogRows.forEach(function(product){
      if(!discovered.has(token(product.id)))return;
      const book=bookForProduct(product.id),orders=book?.orders||{bids:[],asks:[]},quoteRow=quote(product.id),
        bids=(orders.bids||[]).slice().sort(function(a,b){return (n(b.priceUsd)||0)-(n(a.priceUsd)||0);}).slice(0,5).map(function(x){return{countryId:x.countryId,quantity:x.quantity,price:x.price,
          currency:x.currency,source:x.source,productType:x.productType,productRole:x.productRole};}),
        asks=(orders.asks||[]).filter(function(x){return x.referenceOnly!==true;}).slice().sort(function(a,b){return (n(a.priceUsd)||0)-(n(b.priceUsd)||0);}).slice(0,5).map(function(x){
          return{countryId:x.countryId,quantity:x.quantity,price:x.price,currency:x.currency,source:x.source,
            priceAuthority:x.priceAuthority||x.priceAuthorityStatus||null,productType:x.productType,productRole:x.productRole};
        }),
        referenceAsks=(orders.asks||[]).filter(function(x){return x.referenceOnly===true;}),
        active=bids.length>0||asks.length>0||referenceAsks.length>0||Number(quoteRow.matchedQuantity)>0;
      if(!active)return;
      const row=Object.assign({},product,{quote:quoteRow,orderBook:{
        bidCount:(orders.bids||[]).length,executableAskCount:(orders.asks||[]).filter(function(x){return x.referenceOnly!==true;}).length,
        referenceAskCount:referenceAsks.length,bids:bids,asks:asks,
        referenceLiquidityQuantity:referenceAsks.reduce(function(sum,x){return sum+(n(x.quantity)||0);},0)
      }});
      if(product.productType==='RAW_RESOURCE')lanes.rawResources.push(row);
      else if(product.productType==='FACTORY_PRODUCT')lanes.factoryProducts.push(row);
    });
    lanes.summary.activeRawResourceCount=lanes.rawResources.length;
    lanes.summary.activeFactoryProductCount=lanes.factoryProducts.length;
    return clone(lanes);
  }

  function pushOrder(book,order){if(!order.resourceId||order.quantity<=0||order.price===null)return;const key=String(order.resourceId);if(!book[key])book[key]={bids:[],asks:[]};book[key][order.side].push(order);}
  function* indexCountryOrdersWork(countryRows,resourceRows,options={}){
    const books=Object.create(null),products=Object.create(null),idsByToken=new Map();
    const scopedPlayerCountryId=options.playerCountryId?canonical(options.playerCountryId):null;
    const productIndex=currentProductIndex();
    const counters={countriesScanned:0,importRequestsScanned:0,offerRowsScanned:0,
      stockResourceRowsScanned:0,stockCountriesScanned:0,nonPlayerStockCountriesSkipped:0,ordersIndexed:0,
      orderRowCacheHits:0,orderRowCacheBuilds:0};
    for(const rid of resourceRows){
      books[rid]={bids:[],asks:[]};
      products[rid]=describeProduct(rid);
      const key=token(rid),matches=idsByToken.get(key)||[];
      matches.push(rid);idsByToken.set(key,matches);
    }
    const workLimit=64;
    let workSinceYield=0;
    const maybeYield=function*(){
      workSinceYield++;
      if(workSinceYield>=workLimit){workSinceYield=0;yield null;}
    };
    const ensureProduct=rid=>{
      if(!books[rid])books[rid]={bids:[],asks:[]};
      if(!products[rid])products[rid]=describeProduct(rid);
      return products[rid];
    };
    const addNormalizedOrder=(row)=>{
      if(!row||!row.resourceId||!row.order)return;
      const rid=row.resourceId,side=row.side;
      ensureProduct(rid);
      if(side!=='bids'&&side!=='asks')return;
      books[rid][side].push(row.order);
      counters.ordersIndexed++;
    };
    const stockIds=new Set();
    const addStockKeys=source=>{
      if(!source||typeof source!=='object')return;
      for(const key in source)if(Object.prototype.hasOwnProperty.call(source,key))stockIds.add(key);
    };
    for(let countryIndex=0;countryIndex<countryRows.length;countryIndex++){
      const c=countryRows[countryIndex],countryId=canonical(c);
      counters.countriesScanned++;
      const tradeState=countryValue(c,'trade')||{};
      const reqs=tradeState.importRequests,offers=tradeState.offerBook;
      const cacheVersion=String(countryTradeOrderRowsGlobalVersion)+':'+
        String(countryTradeOrderRowsVersions.get(countryId)||0);
      const cachedRows=countryTradeOrderRowsCache.get(countryId);
      let normalizedOrders=null;
      if(cachedRows&&cachedRows.version===cacheVersion&&cachedRows.tradeState===tradeState&&
         cachedRows.requests===reqs&&cachedRows.offers===offers&&cachedRows.productIndex===productIndex){
        normalizedOrders=cachedRows.normalizedOrders;
        counters.orderRowCacheHits++;
      }else{
        const normalizedGroups=new Map();
        const retainOrder=(rid,side,order)=>{
          const key=side+':'+rid;
          let group=normalizedGroups.get(key);
          if(!group){
            group={resourceId:rid,side,rows:[],count:0,next:0};
            normalizedGroups.set(key,group);
          }
          if(group.count<MAX_ORDERS){
            group.rows.push(order);group.count++;
          }else{
            // Ring buffer retains only the newest per-country rows without repeated
            // array searches/shifts or unbounded normalized cache growth.
            group.rows[group.next]=order;
            group.next=(group.next+1)%MAX_ORDERS;
          }
        };
        const pushForResource=(resourceId,side,orderFactory)=>{
          const normalized=String(resourceId||'').trim(),key=token(normalized);
          if(!key)return;
          let targets=idsByToken.get(key);
          // Trade orders can reference legacy or newly introduced product identities.
          if(!targets){
            targets=[normalized];idsByToken.set(key,targets);
            ensureProduct(normalized);
            resourceRows.push(normalized);
          }
          for(const rid of targets){
            const order=orderFactory(rid,ensureProduct(rid));
            if(!order||!order.resourceId||order.quantity<=0||order.price===null)continue;
            retainOrder(rid,side,order);
          }
        };
        if(Array.isArray(reqs)){
          const requestStart=Math.max(0,reqs.length-256);
          for(let requestIndex=requestStart;requestIndex<reqs.length;requestIndex++){
            const q=reqs[requestIndex];
            counters.importRequestsScanned++;
            if(['SENT','COUNTER_OFFERED','ACCEPTED'].includes(id(q?.status))){
              pushForResource(q?.resourceId,'bids',(rid,product)=>{
                const usd=toUsd(c,q.unitPrice);if(usd===null)return null;
                return{resourceId:rid,side:'bids',countryId,quantity:n(q.quantity)||0,price:n(q.unitPrice),
                  priceUsd:usd,currency:currency(c),source:'TRADE_IMPORT_REQUEST',referenceOnly:false,
                  requestId:q.requestId,productType:product.productType,productRole:product.productRole,
                  unit:q.unit||product.unit||null};
              });
            }
            yield* maybeYield();
          }
        }
        const indexOffer=(q,fallbackResourceId)=>{
          counters.offerRowsScanned++;
          const resourceId=q?.resourceId||q?.resource||fallbackResourceId;
          pushForResource(resourceId,'asks',(rid,product)=>{
            const usd=toUsd(c,q.unitPrice??q.price);if(usd===null)return null;
            const rawAuthority=String(q.priceAuthority||q.priceAuthorityStatus||'').toUpperCase();
            const rawProvenance=String(q.priceProvenance||'').toUpperCase();
            const isIndicative=q.referenceOnly===true||q.indicativeOnly===true||q.executableOffer===false||
              rawProvenance==='REFERENCE'||rawProvenance==='SIMULATED'||
              (q.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER'&&['RESOURCE_REFERENCE_PRICE','SIMULATED_FROM_SOURCE_COMMODITY','SIMULATED_FALLBACK'].includes(rawAuthority));
            return{resourceId:rid,side:'asks',countryId:canonical(q?.countryId||c),quantity:n(q.quantity)||n(q.available)||0,
              price:n(q.unitPrice??q.price),priceUsd:usd,currency:currency(c),source:q.source||'TRADE_OFFER_BOOK',
              referenceOnly:isIndicative,indicativeOnly:isIndicative,
              priceProvenance:rawProvenance||(isIndicative?'REFERENCE':'OBSERVED'),
              offerId:q.offerId||q.id||null,productType:product.productType,productRole:product.productRole,
              unit:q.unit||product.unit||null,priceAuthority:q.priceAuthority||null};
          });
        };
        if(Array.isArray(offers)){
          for(const q of offers){indexOffer(q,null);yield* maybeYield();}
        }else if(offers&&typeof offers==='object'){
          for(const key in offers){
            if(!Object.prototype.hasOwnProperty.call(offers,key))continue;
            const value=offers[key];
            if(Array.isArray(value)){
              for(const q of value){indexOffer(q,key);yield* maybeYield();}
            }else if(value&&typeof value==='object'){
              indexOffer(value,key);yield* maybeYield();
            }
          }
        }
        normalizedOrders=[];
        for(const group of normalizedGroups.values()){
          for(let index=0;index<group.count;index++){
            const rowIndex=group.count<MAX_ORDERS?index:(group.next+index)%MAX_ORDERS;
            normalizedOrders.push({resourceId:group.resourceId,side:group.side,order:group.rows[rowIndex]});
          }
        }
        const currentVersion=String(countryTradeOrderRowsGlobalVersion)+':'+
          String(countryTradeOrderRowsVersions.get(countryId)||0);
        if(currentVersion===cacheVersion){
          countryTradeOrderRowsCache.set(countryId,{version:cacheVersion,tradeState,requests:reqs,
            offers,productIndex,normalizedOrders});
        }
        counters.orderRowCacheBuilds++;
      }
      for(const row of normalizedOrders){
        addNormalizedOrder(row);
        yield* maybeYield();
      }
      // NPCs retain real posted import requests and seller offers above. Their untouched
      // baseline inventories are not re-read into reference-only daily market liquidity.
      if(scopedPlayerCountryId&&countryId!==scopedPlayerCountryId){
        counters.nonPlayerStockCountriesSkipped++;
        if((countryIndex+1)%8===0)yield null;
        continue;
      }
      counters.stockCountriesScanned++;
      const rs=countryValue(c,'resource')||{};
      const inv=rs.inventory||{},tradeable=rs.tradeAvailability||{},
        rawWarehouse=rs.warehouse?.availableByResource||{},
        processedWarehouse=rs.processedWarehouse?.availableByResource||{},
        availableStock=rs.strategicReserve?.availableByResource||{};
      stockIds.clear();
      addStockKeys(inv);addStockKeys(tradeable);addStockKeys(rawWarehouse);
      addStockKeys(processedWarehouse);addStockKeys(availableStock);
      for(const rid of stockIds){
        counters.stockResourceRowsScanned++;
        if(!books[rid]){yield* maybeYield();continue;}
        const product=products[rid],availability=supplierAvailableForCountry(c,rid,rs),
          available=availability?.available??0;
        if(available>0){
          const ref=referencePrice(rid),usd=ref?(ref.numeraire==='USD'?ref.price:toUsd(c,ref.price)):null;
          if(ref&&usd!==null){
            const localReferencePrice=ref.numeraire==='USD'?localPriceFromUsd(c,ref.price):ref.price;
            const order={resourceId:rid,side:'asks',countryId,quantity:available,price:localReferencePrice,
              priceUsd:usd,currency:currency(c),source:'OBSERVED_STOCK_LIQUIDITY_AT_REFERENCE',
              referenceOnly:true,availabilityAuthority:availability.authority,
              priceAuthority:ref.source,priceProvenance:ref.priceProvenance||'REFERENCE',
              productType:product.productType,productRole:product.productRole,
              unit:ref.unit||product.unit||null};
            if(order.quantity>0&&order.price!==null){books[rid].asks.push(order);counters.ordersIndexed++;}
          }
        }
        yield* maybeYield();
      }
      if((countryIndex+1)%8===0)yield null;
    }
    resourceRows.sort((a,b)=>token(a).localeCompare(token(b)));
    for(const rid of resourceRows){
      books[rid].bids=books[rid].bids.slice(-MAX_ORDERS);
      books[rid].asks=books[rid].asks.slice(-MAX_ORDERS);
    }
    return{books,counters};
  }
    function* clearResourceWork(rid,orders,history=[]){
    const bids=[...orders.bids].sort((a,b)=>b.priceUsd-a.priceUsd||a.countryId.localeCompare(b.countryId)||String(a.requestId||'').localeCompare(String(b.requestId||'')));
    const asks=[...orders.asks].sort((a,b)=>a.priceUsd-b.priceUsd||a.countryId.localeCompare(b.countryId)||String(a.offerId||'').localeCompare(String(b.offerId||'')));
    let matched=0,lastBid=null,lastAsk=null,matches=[],blockedPairs=[];
    const bidRemain=bids.map(x=>({...x,remaining:x.quantity}));
    const askRemain=asks.map(x=>({...x,remaining:x.quantity}));
    const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
    // Match each buyer against price-eligible sellers independently. An embargoed pair
    // is skipped without discarding that seller's offer for other countries.
    let pairOperations=0;
    for(const bid of bidRemain){
      for(const ask of askRemain){
        if(++pairOperations>=128){pairOperations=0;yield null;}
        if(bid.remaining<=1e-9)break;
        if(ask.remaining<=1e-9)continue;
        // Resource inventory at a reference price is a quote signal, not a seller order.
        // It must never create a fill or a fictitious clearing price.
        if(ask.referenceOnly===true)continue;
        if(bid.priceUsd+1e-12<ask.priceUsd)break;
        if(bid.countryId===ask.countryId)continue;
        const embargo=strategicPolicy?.isResourceEmbargoed?.(bid.countryId,ask.countryId,rid);
        if(embargo?.blocked){blockedPairs.push({buyerCountryId:bid.countryId,sellerCountryId:ask.countryId,resourceId:rid,reason:embargo.reason||'RESOURCE_EMBARGO_ACTIVE'});continue;}
        const routeMode=String(bid.transportMode||ask.transportMode||'ship');
        const buyerBlockade=strategicPolicy?.isRouteBlocked?.(bid.countryId,{resourceId:rid,transportMode:routeMode,routeId:bid.routeId,siteId:bid.siteId});
        const sellerBlockade=strategicPolicy?.isRouteBlocked?.(ask.countryId,{resourceId:rid,transportMode:routeMode,routeId:ask.routeId,siteId:ask.siteId});
        if(buyerBlockade?.blocked||sellerBlockade?.blocked){blockedPairs.push({buyerCountryId:bid.countryId,sellerCountryId:ask.countryId,resourceId:rid,reason:'RESOURCE_ROUTE_BLOCKADE_ACTIVE',blockades:[...(buyerBlockade?.blockades||[]),...(sellerBlockade?.blockades||[])]});continue;}
        const q=Math.min(bid.remaining,ask.remaining);if(!(q>0))continue;
        const stateDirective=strategicPolicy?.evaluateExportDirective?.(ask.countryId,bid.countryId,rid,q,
          ask.governmentContractId||bid.governmentContractId);
        if(stateDirective&&stateDirective.allowed===false){
          blockedPairs.push({buyerCountryId:bid.countryId,sellerCountryId:ask.countryId,resourceId:rid,
            reason:stateDirective.reason||'STATE_SUPPLY_DIRECTIVE_BLOCKED',stateSupplyDirective:stateDirective});
          continue;
        }
        matched+=q;lastBid=bid;lastAsk=ask;
        matches.push({buyerCountryId:bid.countryId,sellerCountryId:ask.countryId,quantity:q,bidPriceUsd:bid.priceUsd,askPriceUsd:ask.priceUsd,bidPrice:bid.price,askPrice:ask.price,referenceLiquidity:!!ask.referenceOnly,productType:bid.productType||ask.productType||describeProduct(rid).productType,productRole:bid.productRole||ask.productRole||null});
        bid.remaining-=q;ask.remaining-=q;
      }
    }
    const ref=referencePrice(rid);
    const clearing=matched>0?Number(((lastBid.priceUsd+lastAsk.priceUsd)/2).toFixed(8)):null;
    const bestBid=bids[0]?.priceUsd??null,bestAsk=asks.find(x=>x.referenceOnly!==true)?.priceUsd??null,
      bestBidCountryId=bids[0]?.countryId??null;
    const status=clearing!==null?'CLEARED':(bestBid!==null||bestAsk!==null?'NO_CROSS':'NO_ORDERS');
    const matchedNotional=matches.reduce((s,x)=>s+(x.quantity||0)*((x.bidPriceUsd+x.askPriceUsd)/2),0);
    const vwap=matched>0?Number((matchedNotional/matched).toFixed(8)):null;
    const spread=bestBid!==null&&bestAsk!==null?Number((bestAsk-bestBid).toFixed(8)):null;
    const priceSamples=(Array.isArray(history)?history:[]).map(x=>n(x?.clearingPriceUsd)).filter(x=>x!==null);
    if(clearing!==null)priceSamples.push(clearing);
    const mean=priceSamples.length?priceSamples.reduce((s,x)=>s+x,0)/priceSamples.length:null;
    const variance=priceSamples.length>1?priceSamples.reduce((s,x)=>s+Math.pow(x-mean,2),0)/priceSamples.length:null;
    const volatilityUsd=variance!==null?Number(Math.sqrt(variance).toFixed(8)):null;
    const product=describeProduct(rid);
    return{resourceId:rid,productType:product.productType,productRole:product.productRole||null,status,numeraire:'USD',settlementAuthority:'PRICE_DISCOVERY_ONLY',clearingPriceUsd:clearing,bestBidUsd:bestBid,bestBidCountryId,bestAskUsd:bestAsk,matchedQuantity:matched,blockedTradePairs:blockedPairs,
      bidDepth:bids.reduce((s,x)=>s+(n(x.quantity)||0),0),askDepth:asks.filter(x=>x.referenceOnly!==true).reduce((s,x)=>s+(n(x.quantity)||0),0),referenceAskDepth:asks.filter(x=>x.referenceOnly===true).reduce((s,x)=>s+(n(x.quantity)||0),0),
      priceDiscovery:clearing!==null?'ORDER_BOOK_CROSSING':(bestBid!==null&&bestAsk!==null?'NEGOTIATION_RANGE':ref?'REFERENCE_ONLY':'UNAVAILABLE'),
      referencePrice:ref?.price??null,referenceUnit:ref?.unit??null,referenceSource:ref?.source??null,
      referenceNumeraire:ref?.numeraire||'LOCAL',referencePriceProvenance:ref?.priceProvenance||null,
      referenceConfidence:ref?.confidence||null,matches,vwapUsd:vwap,spreadUsd:spread,volatilityUsd,
      microstructure:{bidCount:bids.length,askCount:asks.filter(x=>x.referenceOnly!==true).length,referenceAskCount:asks.filter(x=>x.referenceOnly===true).length},
      generatedTurn:turn(),orderBookDepth:{bid:bids.length,ask:asks.filter(x=>x.referenceOnly!==true).length,referenceAsks:asks.filter(x=>x.referenceOnly===true).length}};
  }
  function clearResource(rid,orders,history=[]){return drainMarketWorkSync(clearResourceWork(rid,orders,history));}
  async function rebuildCooperatively(options={}){
    const previousSnapshot=activeMarketSnapshot,previousProductIndex=activeProductIndex;
    const playerCountryId=options.playerCountryId?canonical(options.playerCountryId):null;
    const marketScope=playerCountryId?{playerCountryId,includeMarketOrders:false}:{};
    const startedAt=marketNow(),pacing={sliceStartedAt:startedAt,yieldCount:0,maxSliceMs:0};
    const snapshotYieldStart=pacing.yieldCount,snapshotStartedAt=marketNow();
    activeMarketSnapshot=await drainMarketWorkCooperatively(createMarketSnapshotWork(),pacing);
    if(pacing.yieldCount===snapshotYieldStart){
      // Small first-time snapshots and zero-work cache hits both give the browser
      // one paint opportunity before the heavier resource/order-book stages.
      await yieldMarketRefresh();
      pacing.yieldCount+=1;
      const resumedAt=marketNow();
      pacing.maxSliceMs=Math.max(pacing.maxSliceMs,Math.max(0,resumedAt-pacing.sliceStartedAt));
      pacing.sliceStartedAt=resumedAt;
    }
    const snapshotDurationMs=Number(Math.max(0,marketNow()-snapshotStartedAt).toFixed(2));
    const snapshotYieldCount=pacing.yieldCount-snapshotYieldStart;
    const productIndexStartedAt=marketNow();
    activeProductIndex=currentProductIndex();
    const productIndexDurationMs=Number(Math.max(0,marketNow()-productIndexStartedAt).toFixed(2));
    try{
      const markets={},countryRows=activeMarketSnapshot.countryIds;
      const discoveryYieldStart=pacing.yieldCount,discoveryStartedAt=marketNow();
      const resourceRows=await drainMarketWorkCooperatively(resourceIdsWork(countryRows,marketScope),pacing);
      const resourceDiscoveryDurationMs=Number(Math.max(0,marketNow()-discoveryStartedAt).toFixed(2));
      const resourceDiscoveryYieldCount=pacing.yieldCount-discoveryYieldStart;
      const seedCountry=countryRows[0];
      const persisted=seedCountry?countryValue(seedCountry,'trade.marketHistory'):{};
      const orderBookStartedAt=marketNow();
      const indexingStartedAt=marketNow();
      const orderIndex=await drainMarketWorkCooperatively(indexCountryOrdersWork(countryRows,resourceRows,marketScope),pacing);
      const indexingDurationMs=Number(Math.max(0,marketNow()-indexingStartedAt).toFixed(2));
      for(let index=0;index<resourceRows.length;index++){
        const rid=resourceRows[index],orders=orderIndex.books[rid]||{bids:[],asks:[]};
        const h=Array.isArray(persisted?.[rid])?persisted[rid]:[];
        const clearing=await drainMarketWorkCooperatively(clearResourceWork(rid,orders,h),pacing);
        markets[rid]={orders,clearing,history:h.concat([{turn:turn(),...clearing}]).slice(-MAX_MARKET_HISTORY)};
        await yieldIfMarketSliceExpired(pacing);
      }
      const orderBookDurationMs=Number(Math.max(0,marketNow()-orderBookStartedAt).toFixed(2));
      g.__OmegaMarketBooks=markets;
      const completedAt=marketNow();
      g.__omegaGlobalMarketRefreshDiagnostics={
        status:'COMPLETED',turn:turn(),countryCount:countryRows.length,resourceCount:resourceRows.length,
        marketScope:playerCountryId?'PLAYER_COUNTRY_STOCK_PLUS_GLOBAL_ORDERS':'GLOBAL_FULL_INDEX',
        resourceDiscoveryCountryCount:playerCountryId?1:countryRows.length,
        stockCountriesScanned:orderIndex.counters.stockCountriesScanned,
        nonPlayerStockCountriesSkipped:orderIndex.counters.nonPlayerStockCountriesSkipped,
        yieldCount:pacing.yieldCount,snapshotYieldCount,resourceDiscoveryYieldCount,
        snapshotDurationMs,productIndexDurationMs,resourceDiscoveryDurationMs,indexingDurationMs,orderBookDurationMs,
        countriesScanned:orderIndex.counters.countriesScanned,
        importRequestsScanned:orderIndex.counters.importRequestsScanned,
        offerRowsScanned:orderIndex.counters.offerRowsScanned,
        orderRowCacheHits:orderIndex.counters.orderRowCacheHits,
        orderRowCacheBuilds:orderIndex.counters.orderRowCacheBuilds,
        stockResourceRowsScanned:orderIndex.counters.stockResourceRowsScanned,
        indexedOrders:orderIndex.counters.ordersIndexed,
        durationMs:Number(Math.max(0,completedAt-startedAt).toFixed(2)),
        maxSliceMs:Number(pacing.maxSliceMs.toFixed(2)),scheduler:'COOPERATIVE_MAIN_THREAD_SLICES'
      };
      return markets;
    }finally{
      activeMarketSnapshot=previousSnapshot;
      activeProductIndex=previousProductIndex;
    }
  }
  function rebuild(){
    // Keep the last atomically published books while the cooperative daily refresh owns the shared snapshot.
    if(rebuildCountryInFlight)return g.__OmegaMarketBooks||{};
    const previousSnapshot=activeMarketSnapshot,previousProductIndex=activeProductIndex;
    activeMarketSnapshot=createMarketSnapshot();
    activeProductIndex=currentProductIndex();
    try{
      const markets={},countryRows=countries(),
        resourceRows=drainMarketWorkSync(resourceIdsWork(countryRows));
      const seedCountry=countryRows[0];
      const persisted=seedCountry?countryValue(seedCountry,'trade.marketHistory'):{};
      const orderIndex=drainMarketWorkSync(indexCountryOrdersWork(countryRows,resourceRows));
      for(const rid of resourceRows){
        const orders=orderIndex.books[rid]||{bids:[],asks:[]};
        const h=Array.isArray(persisted?.[rid])?persisted[rid]:[];
        const clearing=clearResource(rid,orders,h);
        markets[rid]={orders,clearing,history:h.concat([{turn:turn(),...clearing}]).slice(-MAX_MARKET_HISTORY)};
      }
      g.__OmegaMarketBooks=markets;
      return markets;
    }finally{
      activeMarketSnapshot=previousSnapshot;
      activeProductIndex=previousProductIndex;
    }
  }
  function baselinePrice(rid){
    const value=rawReferencePrice(rid);
    return value?clone(Object.assign({status:'KNOWN',resourceId:String(rid||'').trim(),numeraire:'USD'},value)):
      {status:'UNKNOWN',resourceId:String(rid||'').trim(),price:null,source:null,numeraire:null};
  }
  function quote(rid){
     const key=String(rid||'').trim();
    const row=g.__OmegaMarketBooks?.[key]||g.__OmegaMarketBooks?.[Object.keys(g.__OmegaMarketBooks||{}).find(x=>token(x)===token(key))];
    const product=describeProduct(key);
    const q=row?.clearing||{resourceId:key,productType:product.productType,productRole:product.productRole||null,status:'UNAVAILABLE',priceDiscovery:'UNAVAILABLE',clearingPriceUsd:null,bestBidUsd:null,bestAskUsd:null,referencePrice:null,settlementAuthority:'PRICE_DISCOVERY_ONLY'};
    return clone(q);
  }
  function bestCrossBorderBid(countryId,rid){
    const seller=canonical(countryId),key=String(rid||'').trim(),
      book=g.__OmegaMarketBooks?.[key]||g.__OmegaMarketBooks?.[Object.keys(g.__OmegaMarketBooks||{}).find(x=>token(x)===token(key))],
      rows=Array.isArray(book?.orders?.bids)?book.orders.bids:[];
    const best=rows.filter(row=>canonical(row.countryId)!==seller&&(n(row.priceUsd)||0)>0&&(n(row.quantity)||0)>0)
      .sort((a,b)=>(n(b.priceUsd)||0)-(n(a.priceUsd)||0)||String(a.countryId||'').localeCompare(String(b.countryId||'')))[0];
    return best?clone({countryId:canonical(best.countryId),resourceId:key,requestId:best.requestId||null,
      priceUsd:n(best.priceUsd),quantity:n(best.quantity),source:best.source||'OBSERVED_BUYER_ORDER'}):null;
  }
  function localPriceFromUsd(countryId,usdPrice){
    const usd=n(usdPrice),c=canonical(countryId);
    if(usd===null||usd<=0)return null;
    const rate=usdRate(c);if(rate===null)return null;
    return Number((currency(c)==='USD'?usd:usd*rate).toFixed(8));
  }
  function localPrice(countryId,rid){
    const q=quote(rid),c=canonical(countryId);
    if(q.clearingPriceUsd!==null&&q.clearingPriceUsd!==undefined){
      const rate=usdRate(c);if(rate===null)return null;
      return currency(c)==='USD'?q.clearingPriceUsd:q.clearingPriceUsd*rate;
    }
    if(q.referencePrice===null||q.referencePrice===undefined)return null;
    if(q.referenceNumeraire==='LOCAL')return q.referencePrice;
    const rate=usdRate(c);if(rate===null)return null;
    return currency(c)==='USD'?q.referencePrice:q.referencePrice*rate;
  }
  function executableLocalPrice(countryId,rid){
    const q=quote(rid),c=canonical(countryId);
    const usd=q.status==='CLEARED'?n(q.clearingPriceUsd):null;
    if(usd===null||usd<=0)return null;
    const rate=usdRate(c);if(rate===null)return null;
    return currency(c)==='USD'?usd:usd*rate;
  }
  function suppliers(rid,quantity=0,buyer=null){
    const target=canonical(buyer),out=[],requested=Math.max(0,n(quantity)||0);
    const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
    for(const indexed of supplierIndexSuppliers(rid)){
      const c=indexed.countryId,available=n(indexed.available)||0;
      if(c===target||available<=0||available<requested)continue;
      const embargo=target?strategicPolicy?.isResourceEmbargoed?.(target,c,rid):null;
      if(embargo?.blocked)continue;
      const buyerBlockade=target?strategicPolicy?.isRouteBlocked?.(target,{resourceId:rid,transportMode:'ship'}):null;
      const sellerBlockade=strategicPolicy?.isRouteBlocked?.(c,{resourceId:rid,transportMode:'ship'});
      if(buyerBlockade?.blocked||sellerBlockade?.blocked)continue;
      if(target){
        const stateDirective=strategicPolicy?.evaluateExportDirective?.(c,target,rid,
          requested>0?Math.min(requested,available):available,null,{[rid]:available});
        if(stateDirective&&stateDirective.allowed===false)continue;
      }
      const q=quote(rid),rel=countryValue(target,'foreign.relations')?.[c]||countryValue(c,'foreign.relations')?.[target]||null;
      out.push({countryId:c,resourceId:rid,available,availabilityAuthority:indexed.authority,
        marketQuote:q,relationObserved:!!rel,tradeAgreementObserved:rel?.trade_agreement===true});
    }
    return out.sort((a,b)=>a.countryId.localeCompare(b.countryId));
  }
  function privateCompanySuppliers(rid,quantity=0,buyer=null,sellerCompanyId=null,sellerCountryId=null){
    const target=canonical(buyer),requestedSeller=sellerCountryId?canonical(sellerCountryId):null,
      requested=Math.max(0,n(quantity)||0),companyFilter=String(sellerCompanyId||'').trim().toUpperCase(),
      lifecycle=g.OmegaPrivateEnterpriseLifecycleV1||g.Omega?.PrivateEnterpriseLifecycleV1,
      companyIds=Array.isArray(lifecycle?.companyIds)?lifecycle.companyIds.map(x=>String(x).toUpperCase()):[],
      companyNames=lifecycle?.companyNames||{},out=[];
    if(!companyIds.length)return out;
    for(const c of countries()){
      if(c===target||(requestedSeller&&c!==requestedSeller))continue;
      const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
      const embargo=target?strategicPolicy?.isResourceEmbargoed?.(target,c,rid):null;
      if(embargo?.blocked)continue;
      const buyerBlockade=target?strategicPolicy?.isRouteBlocked?.(target,{resourceId:rid,transportMode:'ship'}):null;
      const sellerBlockade=strategicPolicy?.isRouteBlocked?.(c,{resourceId:rid,transportMode:'ship'});
      if(buyerBlockade?.blocked||sellerBlockade?.blocked)continue;
      const rs=countryValue(c,'resource'),rows=Array.isArray(rs?.batches)?rs.batches:[],
        lots=rs?.inventoryLots&&typeof rs.inventoryLots==='object'?rs.inventoryLots:{},
        network=rs?.industrialNetwork||{},shipments=Array.isArray(network.shipments)?network.shipments:[],
        reserve=rs?.strategicReserve?.availableByResource||{};
      const reserved=new Map(),logisticsIndex=logisticsIndexForCountry(c,network),
        shipmentPositions=logisticsIndex?.shipmentPositionsByResourceId?.get(logisticsResourceKey(rid))||null;
      const addInTransitShipment=row=>{
        if(!row||String(row.status||'').toUpperCase()!=='IN_TRANSIT'||!row.batchId||token(row.resourceId)!==token(rid))return;
        const id=String(row.batchId);reserved.set(id,(reserved.get(id)||0)+Math.max(0,n(row.quantity)||0));
      };
      if(shipmentPositions){
        for(const position of shipmentPositions)addInTransitShipment(shipments[position]);
      }else shipments.forEach(addInTransitShipment);
      const buckets=Object.create(null);
      rows.forEach(batch=>{
        if(!batch||token(batch.resourceId||batch.materialIdentity)!==token(rid))return;
        const owner=String(batch.ownerCompanyId||batch.ownerId||'').trim().toUpperCase(),
          operator=String(batch.operatorCompanyId||batch.operatorId||batch.companyId||'').trim().toUpperCase(),
          ownerStatus=String(batch.ownerAttributionStatus||'').toUpperCase(),
          companyStatus=String(countryValue(c,'economy.privateEnterpriseLifecycle.companyStatuses')?.[owner]||'ACTIVE').toUpperCase(),
          stage=String(batch.stage||'').toUpperCase(),status=String(batch.status||'').toUpperCase();
        if(!companyIds.includes(owner)||(companyFilter&&owner!==companyFilter)||!companyIds.includes(operator)||companyStatus==='CLOSED')return;
        if(['NOT_RECORDED','OWNER_NOT_RECORDED','UNASSIGNED','UNKNOWN_SOURCE','LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED'].includes(ownerStatus))return;
        if(['FACTORY_INPUT','CONSUMED','TRANSFERRED_TO_FACTORY','SOLD','TRANSFERRED_OUT','DEPLETED'].includes(stage)||
           ['SOLD','CONSUMED','TRANSFERRED','DEPLETED'].includes(status))return;
        const batchId=String(batch.batchId||''),lot=lots[batchId];
        let available=Math.max(0,n(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity)||0);
        if(lot){
          if(['SOLD','CONSUMED','TRANSFERRED','DEPLETED'].includes(String(lot.status||'').toUpperCase()))return;
          available=Math.min(available,Math.max(0,n(lot.remainingQuantity!=null?lot.remainingQuantity:lot.quantity)||0));
        }
        available=Math.max(0,available-(reserved.get(batchId)||0));
        if(available<=1e-9)return;
        if(!buckets[owner])buckets[owner]={companyId:owner,companyName:companyNames[owner]||owner,available:0,
          sourceBatchIds:[],sourceFactoryIds:[],operatorCompanyIds:[]};
        buckets[owner].available+=available;buckets[owner].sourceBatchIds.push(batchId);
        const factoryId=String(batch.sourceFactoryId||batch.factoryId||'').trim();
        if(factoryId)buckets[owner].sourceFactoryIds.push(factoryId);
        if(buckets[owner].operatorCompanyIds.indexOf(operator)<0)buckets[owner].operatorCompanyIds.push(operator);
      });
      const raw=rs?.warehouse||{},processed=rs?.processedWarehouse||{};
      const getFree=(book,locked)=>{
        const key=Object.keys(book||{}).find(k=>token(k)===token(rid));if(!key)return 0;
        return Math.max(0,(n(book[key])||0)-(n(locked?.[key])||n(locked?.[rid])||0));
      };
      const warehouseFree=getFree(raw.availableByResource,raw.reservedByResource)+
        getFree(processed.availableByResource,processed.reservedByResource);
      const protectedStock=Math.max(0,n(reserve[rid])||0);
      // Company-attributed batches can exceed the aggregate free warehouse balance when
      // legacy, reserved or stale lot records overlap. Allocate the single exportable
      // warehouse quantity across all owners once, rather than granting each company
      // the same aggregate ceiling.
      const exportableStock=Math.max(0,warehouseFree-protectedStock);
      const owners=Object.keys(buckets).map(companyId=>({
        companyId:companyId,row:buckets[companyId],units:Math.max(0,Math.floor(buckets[companyId].available*1e6+1e-7))
      })).filter(x=>x.units>0);
      const totalOwnerUnits=owners.reduce((sum,x)=>sum+x.units,0);
      const exportableUnits=Math.min(totalOwnerUnits,Math.max(0,Math.floor(exportableStock*1e6+1e-7)));
      let assignedUnits=0;
      owners.forEach(owner=>{
        const exact=totalOwnerUnits>0?exportableUnits*owner.units/totalOwnerUnits:0;
        owner.allocatedUnits=Math.min(owner.units,Math.floor(exact));
        owner.remainder=exact-owner.allocatedUnits;
        assignedUnits+=owner.allocatedUnits;
      });
      owners.slice().sort((a,b)=>b.remainder-a.remainder||a.companyId.localeCompare(b.companyId))
        .slice(0,Math.max(0,exportableUnits-assignedUnits))
        .forEach(owner=>{if(owner.allocatedUnits<owner.units)owner.allocatedUnits++;});
      const q=quote(rid),rel=target?(countryValue(target,'foreign.relations')?.[c]||countryValue(c,'foreign.relations')?.[target]||null):null;
      owners.forEach(owner=>{
        const companyId=owner.companyId,row=owner.row,available=owner.allocatedUnits/1e6;
        if(available<=0||available+1e-9<requested)return;
        const stateDirective=target?strategicPolicy?.evaluateExportDirective?.(c,target,rid,
          requested>0?requested:available,null,{[rid]:available}):null;
        if(stateDirective&&stateDirective.allowed===false)return;
        out.push({countryId:c,resourceId:rid,companyId:companyId,companyName:row.companyName,
          available:Number(available.toFixed(6)),sourceBatchIds:row.sourceBatchIds,
          sourceFactoryIds:[...new Set(row.sourceFactoryIds)],operatorCompanyIds:row.operatorCompanyIds,
          marketQuote:q,relationObserved:!!rel,tradeAgreementObserved:rel?.trade_agreement===true,
          ownerAttributionStatus:'VERIFIED_EXPLICIT_PRIVATE_COMPANY_BATCH_OWNER',
          authority:'EXACT_PRIVATE_BATCH_AND_WAREHOUSE_STOCK'});
      });
    }
    return out.sort((a,b)=>b.available-a.available||a.countryId.localeCompare(b.countryId)||a.companyId.localeCompare(b.companyId));
  }
  function writeProjection(c,markets){
    const m=interop();if(!m?.dispatchCommand)return null;
    const snapshot={turn:turn(),numeraire:'USD',resources:{}};
    for(const [rid,row] of Object.entries(markets||{})){
      snapshot.resources[rid]={...clone(row.clearing),history:clone(row.history||[])};
    }
    return m.dispatchCommand('trade','OMEGA_MARKET_PUBLISH_PROJECTION',canonical(c),{snapshot},{turn:turn(),commandType:'OMEGA_MARKET_PUBLISH_PROJECTION',correlationId:'MARKET-'+turn()+'-'+canonical(c)});
  }
  function projectionHandler(cmd,ctx){
    const p=cmd?.payload||{},snap=clone(p.snapshot||{});
    ctx.stateTransaction.set('trade.marketState',snap);
    const currentPrices=ctx.stateTransaction.get('trade.marketPrice');
    const prices=currentPrices&&typeof currentPrices==='object'?clone(currentPrices):{};
    const currentPriceMeta=ctx.stateTransaction.get('trade.marketPriceMeta');
    const priceMeta=currentPriceMeta&&typeof currentPriceMeta==='object'?clone(currentPriceMeta):{};
    for(const [rid,q] of Object.entries(snap.resources||{})){
      const clearing=n(q?.clearingPriceUsd),reference=n(q?.referencePrice);
      const key=Object.keys(prices).find(value=>token(value)===token(rid))||rid;
      const metaKey=Object.keys(priceMeta).find(value=>token(value)===token(rid))||key;
      if(clearing!==null&&clearing>0){
        const rate=usdRate(ctx.countryId);
        if(rate!==null){
          prices[key]=currency(ctx.countryId)==='USD'?clearing:clearing*rate;
          priceMeta[metaKey]={authority:'GLOBAL_MARKET_CLEARED_PRICE',priceProvenance:'OBSERVED',
            executablePrice:true,turn:turn(),numeraire:'USD'};
        }
      }else if(reference!==null&&reference>0){
        const prior=priceMeta[metaKey];
        // A player's explicit seller ask remains the executable quote until the seller
        // changes it or an actual market clearing replaces it. Reference liquidity must
        // not silently overwrite that asking price.
        if(String(prior?.authority||'')!=='PLAYER_AUTHORIZED_SELLER_ASK'){
          const rate=usdRate(ctx.countryId);
          if(rate!==null){
            prices[key]=q?.referenceNumeraire==='LOCAL'?reference:(currency(ctx.countryId)==='USD'?reference:reference*rate);
            priceMeta[metaKey]={authority:q?.referencePriceProvenance==='SIMULATION_ESTIMATE'?'GLOBAL_MARKET_RECIPE_ESTIMATE':'GLOBAL_MARKET_REFERENCE_PRICE',
              priceProvenance:q?.referencePriceProvenance||'REFERENCE',executablePrice:false,turn:turn(),
              numeraire:q?.referenceNumeraire||'USD',referenceConfidence:q?.referenceConfidence||null};
          }
        }
      }
    }
    ctx.stateTransaction.set('trade.marketPrice',prices);
    ctx.stateTransaction.set('trade.marketPriceMeta',priceMeta);
    const meta=ctx.stateTransaction.get('trade.marketMeta');
    const next=meta&&typeof meta==='object'?clone(meta):{};
    const history=ctx.stateTransaction.get('trade.marketHistory');
    const h=history&&typeof history==='object'?clone(history):{};
    for(const [rid,q] of Object.entries(snap.resources||{})){
      const row=clone(q);const rows=Array.isArray(row.history)?row.history.slice(-MAX_MARKET_HISTORY):[];
      delete row.history;next[rid]=row;h[rid]=rows;
    }
    ctx.stateTransaction.set('trade.marketMeta',next);
    ctx.stateTransaction.set('trade.marketHistory',h);
    return{accepted:true,resourceCount:Object.keys(snap.resources||{}).length,turn:snap.turn};
  }

  function structuralSurplusOfferHandler(cmd,ctx){
    const p=cmd?.payload||{},cid=canonical(ctx.countryId),tradeState=countryValue(cid,'trade')||{};
    if(!cid||!countries().includes(cid))return{accepted:false,reason:'STRUCTURAL_SURPLUS_COUNTRY_NOT_IN_PLAYABLE_ROSTER'};
    const profiles=Array.isArray(p.profiles)?p.profiles.slice(0,192):[];
    const contracts=Array.isArray(tradeState.bilateralContracts)?tradeState.bilateralContracts:[];
    const outbox=Array.isArray(tradeState.bilateralProposalOutbox)?tradeState.bilateralProposalOutbox:[];
    const committedDaily=Object.create(null);
    contracts.forEach(row=>{
      if(!row||id(row.role)!=='SELLER'||!['ACTIVE','AT_RISK','RATIFICATION_PENDING'].includes(id(row.status)))return;
      const key=token(row.resourceId),quantity=n(row.quantityPerDelivery),days=n(row.intervalDays);
      if(!key||quantity===null||quantity<=0||days===null||days<=0)return;
      committedDaily[key]=(committedDaily[key]||0)+quantity/days;
    });
    outbox.forEach(row=>{
      if(!row||id(row.direction)!=='EXPORT'||id(row.contractPurpose)!=='STRUCTURAL_RESOURCE_SUPPLY'||
         !['SENT','OPEN','COUNTER_OFFERED','WAITING_DATA'].includes(id(row.status)))return;
      const key=token(row.resourceId),quantity=n(row.quantityPerDelivery),days=n(row.intervalDays);
      if(!key||quantity===null||quantity<=0||days===null||days<=0)return;
      committedDaily[key]=(committedDaily[key]||0)+quantity/days;
    });
    const offers=[];
    for(const row of profiles){
      if(!row||typeof row!=='object')continue;
      const resourceId=String(row.resourceId||'').trim(),product=describeProduct(resourceId);
      if(!resourceId||!['RAW_RESOURCE','FACTORY_PRODUCT'].includes(product.productType))continue;
      const production=n(row.productionPerDay),demand=n(row.demandPerDay);
      if(production===null||demand===null||production<0||demand<0)continue;
      const dailySurplus=Math.max(0,production-demand-(committedDaily[token(resourceId)]||0));
      if(dailySurplus<=1e-8)continue;
      const intervalDays=30,quantity=Number((dailySurplus*intervalDays).toFixed(8));
      const baseline=product.productType==='RAW_RESOURCE'?rawReferencePrice(resourceId):referencePrice(resourceId);
      if(!baseline||baseline.numeraire!=='USD'||n(baseline.price)===null||baseline.price<=0)continue;
      const localUnitPrice=localPriceFromUsd(cid,baseline.price);
      if(localUnitPrice===null||localUnitPrice<=0)continue;
      const priceProvenance=baseline.priceProvenance||'BASELINE';
      const priceAuthority=priceProvenance==='SIMULATION_ESTIMATE'?'SIMULATION_RECIPE_COST_ESTIMATE':
        (priceProvenance==='OBSERVED_BENCHMARK'?'OBSERVED_MARKET_BENCHMARK':
          (priceProvenance==='OBSERVED_SETTLEMENT_WMA'?'COMPLETED_TRADE_SETTLEMENT_WMA':
            (priceProvenance==='MARKET_PROXY'?'MARKET_ESTIMATE':'FIXED_GLOBAL_BASELINE')));
      offers.push({
        offerId:'NPC-STRUCTURAL-SURPLUS-'+cid+'-'+token(resourceId),
        countryId:cid,resourceId,quantity,unitPrice:localUnitPrice,
        currency:currency(cid),unit:product.unit||baseline.unit||null,
        source:'OMEGA_STRUCTURAL_RESOURCE_SURPLUS',
        priceAuthority:priceAuthority,
        priceProvenance:priceProvenance,
        productType:product.productType,executableOffer:true,referenceOnly:false,deliveryIntervalDays:intervalDays,
        quantityPerDay:dailySurplus,baselineUnitPriceUsd:Number(baseline.price),
        baselinePriceSource:baseline.source||null,updatedTurn:turn(),
        offerType:product.productType==='RAW_RESOURCE'?'RECURRING_RAW_RESOURCE_SUPPLY':'RECURRING_FACTORY_PRODUCT_SUPPLY'
      });
    }
    offers.sort((a,b)=>a.resourceId.localeCompare(b.resourceId));
    const oldBook=ctx.stateTransaction.get('trade.offerBook');
    let previous=[];
    if(Array.isArray(oldBook))previous=clone(oldBook);
    else if(oldBook&&typeof oldBook==='object')for(const [resourceId,value] of Object.entries(oldBook)){
      if(Array.isArray(value))value.forEach(row=>previous.push(row&&typeof row==='object'
        ?Object.assign({resourceId},clone(row)):row));
      else if(value&&typeof value==='object')previous.push(Object.assign({resourceId},clone(value)));
    }
    const preserved=previous.filter(row=>!row||id(row.source)!=='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'||
      canonical(row.countryId)!==cid);
    const next=preserved.concat(offers);
    ctx.stateTransaction.set('trade.offerBook',next);
    const detail={eventType:'OMEGA_MARKET_STRUCTURAL_SURPLUS_OFFERS_UPDATED',countryId:cid,
      sourceCountryId:cid,simulationTurn:turn(),payload:{countryId:cid,resourceIds:offers.map(x=>x.resourceId)}};
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_MARKET_STRUCTURAL_SURPLUS_OFFERS_UPDATED',{detail:detail}));
      else interop()?.emitEvent?.('OMEGA_MARKET_STRUCTURAL_SURPLUS_OFFERS_UPDATED',cid,'trade',
        detail.payload,{turn:turn(),correlationId:'NPC-SURPLUS-'+cid+'-'+turn()});
    }catch(_){}
    return{accepted:true,countryId:cid,turn:turn(),publishedOfferCount:offers.length,
      offers:clone(offers),removedStaleOffers:previous.length-preserved.length};
  }
  function publishStructuralSurplusOffers(countryId,profiles=[]){
    const mesh=interop(),cid=canonical(countryId);
    if(!cid)return{accepted:false,reason:'STRUCTURAL_SURPLUS_COUNTRY_REQUIRED'};
    if(!mesh?.dispatchCommand)return{accepted:false,reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    install();
    const selectedProfiles=Array.isArray(profiles)?profiles.slice(0,192).map(row=>clone(row)):[];
    const result=mesh.dispatchCommand('trade','OMEGA_MARKET_PUBLISH_STRUCTURAL_SURPLUS_OFFERS',cid,{profiles:selectedProfiles},
      {turn:turn(),commandType:'OMEGA_MARKET_PUBLISH_STRUCTURAL_SURPLUS_OFFERS',
       correlationId:'NPC-SURPLUS-'+cid+'-'+turn()});
    return result&&result.status==='APPLIED'&&result.result?result.result:result;
  }
  function sellerAskingPriceHandler(cmd,ctx){
    const p=cmd?.payload||{},cid=canonical(ctx.countryId),resourceId=String(p.resourceId||'').trim(),
      unitPrice=n(p.unitPrice),requestId=String(p.requestId||'').trim();
    if(!cid||!resourceId||unitPrice===null||unitPrice<=0||!requestId)
      return{accepted:false,reason:'SELLER_ASK_IDENTITY_PRICE_AND_REQUEST_REQUIRED'};
    if(playerSimulationCountryId()!==cid)
      return{accepted:false,reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',countryId:cid,playerCountryId:playerSimulationCountryId()};
    const product=describeProduct(resourceId);
    if(!product||product.productType==='UNCLASSIFIED')
      return{accepted:false,reason:'SELLER_ASK_PRODUCT_NOT_IN_CANONICAL_CATALOG',resourceId};
    const oldLedger=ctx.stateTransaction.get('trade.marketPriceLedger');
    const ledger=Array.isArray(oldLedger)?clone(oldLedger):[];
    const prior=ledger.find(row=>String(row?.requestId||'')===requestId);
    if(prior){
      if(String(prior.resourceId||'')!==resourceId||Math.abs((n(prior.unitPrice)||0)-unitPrice)>1e-9)
        return{accepted:false,reason:'SELLER_ASK_IDEMPOTENCY_COLLISION',requestId};
      return{accepted:true,duplicate:true,requestId,resourceId,unitPrice,currencyCode:prior.currencyCode||currency(cid)};
    }
    const oldPrices=ctx.stateTransaction.get('trade.marketPrice');
    const prices=oldPrices&&typeof oldPrices==='object'&&!Array.isArray(oldPrices)?clone(oldPrices):{};
    const priceKey=Object.keys(prices).find(key=>token(key)===token(resourceId))||resourceId;
    const oldMeta=ctx.stateTransaction.get('trade.marketPriceMeta');
    const priceMeta=oldMeta&&typeof oldMeta==='object'&&!Array.isArray(oldMeta)?clone(oldMeta):{};
    const metaKey=Object.keys(priceMeta).find(key=>token(key)===token(resourceId))||priceKey;
    prices[priceKey]=unitPrice;
    priceMeta[metaKey]={authority:'PLAYER_AUTHORIZED_SELLER_ASK',priceProvenance:'PLAYER_AUTHORIZED',
      executablePrice:true,source:'PLAYER_MARKET_ASK',resourceId,unitPrice,currencyCode:currency(cid),
      requestId,turn:turn(),countryId:cid};
    ledger.push({requestId,countryId:cid,resourceId,unitPrice,currencyCode:currency(cid),
      authority:'PLAYER_AUTHORIZED_SELLER_ASK',turn:turn(),status:'ACTIVE'});
    while(ledger.length>1024)ledger.shift();
    ctx.stateTransaction.set('trade.marketPrice',prices);
    ctx.stateTransaction.set('trade.marketPriceMeta',priceMeta);
    ctx.stateTransaction.set('trade.marketPriceLedger',ledger);
    return{accepted:true,requestId,countryId:cid,resourceId,unitPrice,currencyCode:currency(cid),
      authority:'PLAYER_AUTHORIZED_SELLER_ASK',executable:true,turn:turn()};
  }
  function companyResearchRequestHandler(cmd,ctx){
    const p=cmd?.payload||{},cid=canonical(ctx.countryId),requestId=String(p.requestId||'').trim(),
      companyId=id(p.companyId),outputs=Array.isArray(p.outputResources)?p.outputResources.map(x=>token(x)).filter(Boolean):[],
      inputs=Array.isArray(p.inputResources)?p.inputResources.map(x=>token(x)).filter(Boolean):[],
      scopes=Array.isArray(p.marketScopes)?p.marketScopes.map(x=>id(x)).filter(Boolean):[];
    const quantity=value=>{
      if(value===null||value===undefined||value==='')return null;
      const parsed=Number(value);
      return Number.isFinite(parsed)&&parsed>=0?parsed:null;
    };
    const normalizeRequirements=(rows,kind)=>{
      if(!Array.isArray(rows))return[];
      return rows.slice(0,64).map(row=>{
        const resourceId=token(row?.resourceId);
        if(!resourceId)return null;
        if(kind==='INPUT')return{
          resourceId,requiredQuantity30Day:quantity(row.requiredQuantity30Day),
          domesticUncommittedAvailable:quantity(row.domesticUncommittedAvailable),
          expectedImportQuantity:quantity(row.expectedImportQuantity),
          matchedRawMaterialExportsFromCountry:quantity(row.matchedRawMaterialExportsFromCountry),
          demandEvidenceStatus:String(row.demandEvidenceStatus||'UNOBSERVED').slice(0,64),
          internationalMarketEvidenceStatus:String(row.internationalMarketEvidenceStatus||'UNOBSERVED_OR_STALE').slice(0,64),
          sourcingDecision:String(row.sourcingDecision||'SOURCE_AVAILABILITY_UNOBSERVED').slice(0,64)
        };
        return{
          resourceId,projectedProduction30Day:quantity(row.projectedProduction30Day),
          unmetDomesticDemand30Day:quantity(row.unmetDomesticDemand30Day),
          globalUnmatchedBuyOrderDepth:quantity(row.globalUnmatchedBuyOrderDepth),
          globalUnmatchedSellOfferDepth:quantity(row.globalUnmatchedSellOfferDepth),
          domesticDemandEvidenceStatus:String(row.domesticDemandEvidenceStatus||'UNOBSERVED').slice(0,64),
          domesticOutputEvidenceStatus:String(row.domesticOutputEvidenceStatus||'UNOBSERVED').slice(0,64),
          processedStockEvidenceStatus:String(row.processedStockEvidenceStatus||'UNOBSERVED').slice(0,64),
          internationalMarketEvidenceStatus:String(row.internationalMarketEvidenceStatus||'UNOBSERVED_OR_STALE').slice(0,64),
          marketTurn:quantity(row.marketTurn)
        };
      }).filter(Boolean);
    };
    const inputRequirements=normalizeRequirements(p.inputRequirements,'INPUT'),
      outputRequirements=normalizeRequirements(p.outputRequirements,'OUTPUT');
    if(!cid||!requestId||!companyId)return{accepted:false,reason:'COMPANY_MARKET_RESEARCH_IDENTITY_REQUIRED'};
    if(!outputs.length&&!inputs.length)return{accepted:false,reason:'COMPANY_MARKET_RESEARCH_COMMODITIES_REQUIRED'};
    if(outputs.length>64||inputs.length>64||scopes.length>4||
       (Array.isArray(p.inputRequirements)&&p.inputRequirements.length>64)||
       (Array.isArray(p.outputRequirements)&&p.outputRequirements.length>64))
      return{accepted:false,reason:'COMPANY_MARKET_RESEARCH_SCOPE_LIMIT'};
    const unique=rows=>[...new Set(rows)].sort();
    const request={
      requestId,companyId,companyName:String(p.companyName||companyId),
      countryId:cid,factoryType:token(p.factoryType)||null,
      requestedFactoryCount:Number.isInteger(Number(p.factoryCount))?Math.max(0,Number(p.factoryCount)):null,
      outputResources:unique(outputs),inputResources:unique(inputs),
      outputRequirements,inputRequirements,
      plannedDailyCapacity:quantity(p.plannedDailyCapacity),
      marketScopes:unique(scopes.length?scopes:['DOMESTIC','INTERNATIONAL']),
      analysisHorizonDays:Math.max(1,Math.min(3650,Number(p.analysisHorizonDays)||30)),
      requestPurpose:String(p.requestPurpose||'PRIVATE_FACTORY_INVESTMENT_DUE_DILIGENCE').slice(0,180),
      source:'OMEGA_PRIVATE_ENTERPRISE_LIFECYCLE_V1',
      submittedTurn:turn(),status:'QUEUED',responseStatus:'AWAITING_MARKET_EVIDENCE',
      evidencePolicy:'OBSERVED_ONLY_MISSING_DATA_REMAINS_UNOBSERVED'
    };
    const previous=ctx.stateTransaction.get('trade.companyMarketResearchRequests');
    const queue=Array.isArray(previous)?clone(previous):[];
    const existing=queue.find(row=>row&&String(row.requestId)===requestId);
    if(existing){
      const comparable=row=>JSON.stringify({
        requestId:row.requestId,companyId:row.companyId,countryId:row.countryId,
        factoryType:row.factoryType,requestedFactoryCount:row.requestedFactoryCount,
        outputResources:row.outputResources,inputResources:row.inputResources,
        outputRequirements:row.outputRequirements||[],inputRequirements:row.inputRequirements||[],
        plannedDailyCapacity:row.plannedDailyCapacity??null,
        marketScopes:row.marketScopes,analysisHorizonDays:row.analysisHorizonDays,requestPurpose:row.requestPurpose
      });
      return comparable(existing)===comparable(request)
        ?{accepted:true,duplicate:true,request:clone(existing)}
        :{accepted:false,reason:'COMPANY_MARKET_RESEARCH_REQUEST_ID_COLLISION'};
    }
    queue.push(request);
    ctx.stateTransaction.set('trade.companyMarketResearchRequests',queue.slice(-512));
    try{if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
      g.dispatchEvent(new g.CustomEvent('OMEGA_MARKET_RESEARCH_REQUEST_QUEUED',{detail:clone(request)}));}catch(_){}
    return{accepted:true,request:clone(request),queueSize:Math.min(512,queue.length)};
  }
  function setSellerAskingPrice(countryId,resourceId,unitPrice,options={}){
    const mesh=interop(),selected=playerSimulationCountryId(),cid=canonical(countryId||selected),
      rid=String(resourceId||'').trim(),price=n(unitPrice);
    if(!selected)return{accepted:false,reason:'PLAYER_COUNTRY_NOT_SELECTED'};
    if(!cid||cid!==selected)return{accepted:false,reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',countryId:cid,playerCountryId:selected};
    if(!rid||price===null||price<=0)return{accepted:false,reason:'SELLER_ASK_PRODUCT_AND_POSITIVE_PRICE_REQUIRED'};
    if(!mesh?.dispatchCommand)return{accepted:false,reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    install();
    const requestId=String(options.requestId||('SELLER-ASK-'+cid+'-'+token(rid)+'-'+turn()+'-'+String(price)));
    const result=mesh.dispatchCommand('trade','OMEGA_MARKET_SET_SELLER_ASK',cid,
      {resourceId:rid,unitPrice:price,requestId},
      {turn:turn(),commandType:'OMEGA_MARKET_SET_SELLER_ASK',correlationId:requestId});
    if(result?.status==='APPLIED')scheduleMarketRefresh('OMEGA_MARKET_SELLER_ASK_UPDATED');
    return result&&result.status==='APPLIED'&&result.result?result.result:result;
  }
  function requestCompanyResearch(countryId,payload={}){
    const mesh=interop(),cid=canonical(countryId||playerSimulationCountryId());
    if(!cid)return{accepted:false,reason:'PLAYER_COUNTRY_NOT_RESOLVED'};
    if(!mesh?.dispatchCommand)return{accepted:false,reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    install();
    const requestId=String(payload.requestId||('MARKET-RESEARCH-'+cid+'-'+turn()+'-'+token(payload.companyId)+'-'+token(payload.factoryType)));
    const result=mesh.dispatchCommand('trade','OMEGA_MARKET_QUEUE_COMPANY_RESEARCH',cid,
      {...clone(payload),requestId},{turn:turn(),commandType:'OMEGA_MARKET_QUEUE_COMPANY_RESEARCH',correlationId:requestId});
    return result&&result.status==='APPLIED'&&result.result?result.result:result;
  }
  function getCompanyResearchRequests(countryId,companyId){
    const rows=countryValue(countryId||playerSimulationCountryId(),'trade.companyMarketResearchRequests');
    const target=id(companyId);
    return clone((Array.isArray(rows)?rows:[]).filter(row=>!target||id(row.companyId)===target));
  }
  function inspectCommodityEvidence(cid,rid){
    const books=g.__OmegaMarketBooks&&Object.keys(g.__OmegaMarketBooks).length?g.__OmegaMarketBooks:rebuild();
    const bookKey=Object.keys(books||{}).find(k=>token(k)===token(rid));
    const book=bookKey?books[bookKey]:null;
    const clearing=book?.clearing||quote(rid);
    const orders=book?.orders||{bids:[],asks:[]};
    const executableAsks=(orders.asks||[]).filter(x=>x.referenceOnly!==true);
    const referenceAsks=(orders.asks||[]).filter(x=>x.referenceOnly===true);
    const rs=countryValue(cid,'resource')||{};
    const inv=rs.inventory&&typeof rs.inventory==='object'?rs.inventory:{};
    const invKey=Object.keys(inv).find(k=>token(k)===token(rid));
    const rawWh=rs.warehouse?.availableByResource||{},procWh=rs.processedWarehouse?.availableByResource||{};
    const rawRes=rs.warehouse?.reservedByResource||{},procRes=rs.processedWarehouse?.reservedByResource||{};
    const freeOf=(avail,res)=>{
      const k=Object.keys(avail||{}).find(x=>token(x)===token(rid));
      return k?Math.max(0,(n(avail[k])||0)-(n(res?.[k])||n(res?.[rid])||0)):0;
    };
    const protectedStock=Math.max(0,n(rs.strategicReserve?.availableByResource?.[rid]??rs.strategicReserve?.availableByResource?.[token(rid)])||0);
    const warehouseFree=freeOf(rawWh,rawRes)+freeOf(procWh,procRes);
    const domesticUncommittedAvailable=(invKey!==undefined||rs.warehouse?.warehouseId||rs.processedWarehouse?.warehouseId)
      ?Math.max(0,warehouseFree>0?warehouseFree-protectedStock:(invKey!==undefined?Math.max(0,(n(inv[invKey])||0)-protectedStock):0)):null;
    const demandByRes=rs.demandRuntime?.byResource||{};
    const demandKey=Object.keys(demandByRes).find(k=>token(k)===token(rid));
    const demandRow=demandKey?demandByRes[demandKey]:null;
    const horizon=30;
    const unmetDaily=n(demandRow?.unmetDemand);
    const demandPerDay=n(demandRow?.demandPerDay);
    const unmetDomesticDemand30Day=unmetDaily!==null?Number((unmetDaily*horizon).toFixed(4))
      :(demandPerDay!==null?Number(Math.max(0,demandPerDay*horizon-(domesticUncommittedAvailable||0)).toFixed(4)):null);
    const domesticOrders=(Array.isArray(countryValue(cid,'trade.buyerOrders'))?countryValue(cid,'trade.buyerOrders'):[])
      .filter(o=>o&&token(o.resourceId)===token(rid)&&['OPEN','PARTIAL'].includes(id(o.status)));
    const domesticBuyerOrderDepth=domesticOrders.reduce((s,o)=>s+Math.max(0,(n(o.quantity)||0)-(n(o.fulfilledQuantity)||0)),0);
    const supplierList=suppliers(rid,1,cid);
    const privateSuppliers=privateCompanySuppliers(rid,1,cid);
    const catalog=g.OmegaResourceIndustrialCatalogData||g.Omega?.ResourceIndustrialCatalogData||{};
    const terminalRoute=catalog.terminalBuyerCatalog?.products?.[token(rid)]||null;
    const executableClearingUsd=clearing?.status==='CLEARED'?n(clearing.clearingPriceUsd):null;
    const referencePriceUsd=n(clearing?.referencePrice);
    const internationalEvidenceObserved=Boolean(clearing&&(clearing.status==='CLEARED'||(orders.bids||[]).length>0||executableAsks.length>0||supplierList.length>0||privateSuppliers.length>0));
    return{
      resourceId:token(rid),
      product:describeProduct(rid),
      domesticUncommittedAvailable,
      unmetDomesticDemand30Day,
      domesticDemandPerDay:demandPerDay,
      domesticBuyerOrderDepth:domesticOrders.length?Number(domesticBuyerOrderDepth.toFixed(4)):0,
      globalUnmatchedBuyOrderDepth:(orders.bids||[]).reduce((s,x)=>s+(n(x.remaining??x.quantity)||0),0),
      globalUnmatchedSellOfferDepth:executableAsks.reduce((s,x)=>s+(n(x.quantity)||0),0),
      indicativeSellOfferDepth:referenceAsks.reduce((s,x)=>s+(n(x.quantity)||0),0),
      executableClearingPriceUsd:executableClearingUsd,
      priceDiscovery:clearing?.priceDiscovery||'UNAVAILABLE',
      referencePriceUsd,
      referencePriceNotice:referencePriceUsd!==null?'REFERENCE_ONLY_NOT_EXECUTABLE_CLEARING':null,
      crossBorderSupplierCount:supplierList.length,
      crossBorderSuppliers:supplierList.slice(0,10).map(s=>({countryId:s.countryId,available:s.available,tradeAgreementObserved:s.tradeAgreementObserved})),
      privateCompanySupplierCount:privateSuppliers.length,
      privateSuppliers:privateSuppliers.slice(0,10).map(s=>({countryId:s.countryId,companyId:s.companyId,available:s.available})),
      buyerChannels:terminalRoute?.buyerChannels||[],
      compatibleFactoryTypes:terminalRoute?.compatibleFactoryTypes||[],
      domesticDemandEvidenceStatus:demandRow?'OBSERVED':(domesticOrders.length?'BUYER_ORDERS_OBSERVED':'UNOBSERVED'),
      domesticSupplyEvidenceStatus:domesticUncommittedAvailable!==null?'OBSERVED':'UNOBSERVED',
      internationalMarketEvidenceStatus:internationalEvidenceObserved?'OBSERVED_ORDER_BOOK_OR_SUPPLIERS':(referencePriceUsd!==null?'REFERENCE_PRICE_ONLY':'UNOBSERVED')
    };
  }
  function resolveCompanyResearchHandler(cmd,ctx){
    const p=cmd?.payload||{},cid=canonical(ctx.countryId),targetCompany=id(p.companyId),onlyRequestId=String(p.requestId||'').trim();
    const force=p.force===true;
    const previous=ctx.stateTransaction.get('trade.companyMarketResearchRequests');
    const queue=Array.isArray(previous)?clone(previous):[];
    if(!queue.length)return{accepted:true,resolvedCount:0,remainingQueued:0,requests:[]};
    if(!g.__OmegaMarketBooks||!Object.keys(g.__OmegaMarketBooks).length)rebuild();
    let resolvedCount=0;
    const resolvedRows=[];
    const updated=queue.map(req=>{
      if(!req)return req;
      if(onlyRequestId&&String(req.requestId)!==onlyRequestId)return req;
      if(targetCompany&&id(req.companyId)!==targetCompany)return req;
      if(!force&&!['QUEUED','PENDING'].includes(id(req.status)))return req;
      const inputEvidence=(Array.isArray(req.inputResources)?req.inputResources:[]).map(rid=>inspectCommodityEvidence(cid,rid));
      const outputEvidence=(Array.isArray(req.outputResources)?req.outputResources:[]).map(rid=>inspectCommodityEvidence(cid,rid));
      const allEvidence=inputEvidence.concat(outputEvidence);
      const anyObserved=allEvidence.some(e=>e.executableClearingPriceUsd!==null||e.globalUnmatchedBuyOrderDepth>0||e.globalUnmatchedSellOfferDepth>0||e.crossBorderSupplierCount>0||e.domesticDemandEvidenceStatus!=='UNOBSERVED'||e.domesticBuyerOrderDepth>0);
      const anyPartial=allEvidence.some(e=>e.domesticSupplyEvidenceStatus==='OBSERVED'||e.referencePriceUsd!==null||e.buyerChannels.length>0);
      const responseStatus=anyObserved?'MARKET_EVIDENCE_OBSERVED':(anyPartial?'PARTIAL_MARKET_EVIDENCE':'NO_ACTIVE_BUYER_OR_SUPPLIER_OBSERVED');
      const enrichedInputReqs=(Array.isArray(req.inputRequirements)?req.inputRequirements:[]).map(item=>{
        const ev=inputEvidence.find(e=>e.resourceId===token(item.resourceId));
        if(!ev)return item;
        return Object.assign({},item,{
          domesticUncommittedAvailable:ev.domesticUncommittedAvailable!==null?ev.domesticUncommittedAvailable:item.domesticUncommittedAvailable,
          demandEvidenceStatus:ev.domesticDemandEvidenceStatus,
          internationalMarketEvidenceStatus:ev.internationalMarketEvidenceStatus,
          observedSuppliers:ev.crossBorderSuppliers,
          observedPrivateSuppliers:ev.privateSuppliers,
          executableClearingPriceUsd:ev.executableClearingPriceUsd,
          referencePriceUsd:ev.referencePriceUsd
        });
      });
      const enrichedOutputReqs=(Array.isArray(req.outputRequirements)?req.outputRequirements:[]).map(item=>{
        const ev=outputEvidence.find(e=>e.resourceId===token(item.resourceId));
        if(!ev)return item;
        return Object.assign({},item,{
          unmetDomesticDemand30Day:ev.unmetDomesticDemand30Day!==null?ev.unmetDomesticDemand30Day:item.unmetDomesticDemand30Day,
          domesticBuyerOrderDepth:ev.domesticBuyerOrderDepth,
          globalUnmatchedBuyOrderDepth:ev.globalUnmatchedBuyOrderDepth,
          globalUnmatchedSellOfferDepth:ev.globalUnmatchedSellOfferDepth,
          indicativeSellOfferDepth:ev.indicativeSellOfferDepth,
          domesticDemandEvidenceStatus:ev.domesticDemandEvidenceStatus,
          domesticOutputEvidenceStatus:ev.domesticSupplyEvidenceStatus,
          internationalMarketEvidenceStatus:ev.internationalMarketEvidenceStatus,
          buyerChannels:ev.buyerChannels,
          compatibleFactoryTypes:ev.compatibleFactoryTypes,
          executableClearingPriceUsd:ev.executableClearingPriceUsd,
          referencePriceUsd:ev.referencePriceUsd,
          marketTurn:turn()
        });
      });
      const row=Object.assign({},req,{
        status:'RESOLVED',
        responseStatus,
        resolvedTurn:turn(),
        resolutionAuthority:'OMEGA_GLOBAL_MARKET_RESEARCH_RESOLVER_V1',
        inputRequirements:enrichedInputReqs,
        outputRequirements:enrichedOutputReqs,
        evidence:{inputs:inputEvidence,outputs:outputEvidence}
      });
      resolvedCount++;
      resolvedRows.push(clone(row));
      return row;
    });
    if(resolvedCount>0){
      ctx.stateTransaction.set('trade.companyMarketResearchRequests',updated);
      try{if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_MARKET_RESEARCH_RESOLVED',{detail:{countryId:cid,turn:turn(),resolvedCount,requests:clone(resolvedRows)}}));}catch(_){}
    }
    const remainingQueued=updated.filter(r=>r&&['QUEUED','PENDING'].includes(id(r.status))).length;
    return{accepted:true,countryId:cid,resolvedCount,remainingQueued,requests:resolvedRows};
  }
  function resolveCompanyResearch(countryId,options={}){
    const mesh=interop(),cid=canonical(countryId||playerSimulationCountryId());
    if(!cid)return{accepted:false,reason:'COUNTRY_NOT_RESOLVED'};
    if(!mesh?.dispatchCommand)return{accepted:false,reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    install();
    const result=mesh.dispatchCommand('trade','OMEGA_MARKET_RESOLVE_COMPANY_RESEARCH',cid,clone(options||{}),
      {turn:turn(),commandType:'OMEGA_MARKET_RESOLVE_COMPANY_RESEARCH',correlationId:'MARKET-RESEARCH-RESOLVE-'+cid+'-'+turn()});
    return result&&result.status==='APPLIED'&&result.result?result.result:result;
  }

  function install(){
    const m=interop();if(!m?.registerCommandHandler)return false;
    try{
      m.registerAction?.('OMEGA_MARKET_PUBLISH_PROJECTION',{actionId:'OMEGA_MARKET_PUBLISH_PROJECTION',stateOwnerMinistry:'trade',authority:'OMEGA_GLOBAL_MARKET'});
      m.registerCommandHandler('OMEGA_MARKET_PUBLISH_PROJECTION','trade',projectionHandler);
      m.registerAction?.('OMEGA_MARKET_RECORD_SETTLEMENT_PRICE_SAMPLE',{actionId:'OMEGA_MARKET_RECORD_SETTLEMENT_PRICE_SAMPLE',stateOwnerMinistry:'trade',authority:'OMEGA_COMPLETED_TRADE_SETTLEMENT'});
      m.registerCommandHandler('OMEGA_MARKET_RECORD_SETTLEMENT_PRICE_SAMPLE','trade',settlementPriceSampleHandler);
      m.registerAction?.('OMEGA_MARKET_SET_SELLER_ASK',{actionId:'OMEGA_MARKET_SET_SELLER_ASK',stateOwnerMinistry:'trade',authority:'PLAYER_AUTHORIZED_SELLER_ASK'});
      m.registerAction?.('OMEGA_MARKET_PUBLISH_STRUCTURAL_SURPLUS_OFFERS',{actionId:'OMEGA_MARKET_PUBLISH_STRUCTURAL_SURPLUS_OFFERS',stateOwnerMinistry:'trade',authority:'OMEGA_AUTONOMOUS_NPC_RAW_RESOURCE_SURPLUS'});
      m.registerCommandHandler('OMEGA_MARKET_PUBLISH_STRUCTURAL_SURPLUS_OFFERS','trade',structuralSurplusOfferHandler);
      m.registerCommandHandler('OMEGA_MARKET_SET_SELLER_ASK','trade',sellerAskingPriceHandler);
      m.registerAction?.('OMEGA_MARKET_QUEUE_COMPANY_RESEARCH',{actionId:'OMEGA_MARKET_QUEUE_COMPANY_RESEARCH',stateOwnerMinistry:'trade',authority:'OMEGA_GLOBAL_MARKET'});
      m.registerCommandHandler('OMEGA_MARKET_QUEUE_COMPANY_RESEARCH','trade',companyResearchRequestHandler);
      m.registerAction?.('OMEGA_MARKET_RESOLVE_COMPANY_RESEARCH',{actionId:'OMEGA_MARKET_RESOLVE_COMPANY_RESEARCH',stateOwnerMinistry:'trade',authority:'OMEGA_GLOBAL_MARKET'});
      m.registerCommandHandler('OMEGA_MARKET_RESOLVE_COMPANY_RESEARCH','trade',resolveCompanyResearchHandler);
      return true;
    }catch(_){return false;}
  }
  function playerSimulationCountryId(){
    const sim=g.Omega&&g.Omega.Simulation,root=state()||{};
    const session=root.simulation&&root.simulation.session||sim&&sim.world&&sim.world.state&&sim.world.state.simulation&&sim.world.state.simulation.session||{};
    let direct=null;
    try{if(sim&&typeof sim.getPlayerCountryId==='function')direct=sim.getPlayerCountryId();}catch(_){}
    const candidates=[session.playerCountryId,direct,root.simulation&&root.simulation.playerCountryId,root.playerCountryId,root.playerCountryCode,
      g.Game&&(g.Game.playerCountryId||g.Game.playerCountryCode||g.Game.playerCountry),g.OMEGA_PLAYER_COUNTRY_ID];
    for(const value of candidates){
      const raw=value&&typeof value==='object'?(value.iso3||value.iso3Code||value.countryCode||value.countryId||value.code||value.id||value.name):value;
      const cid=canonical(raw);
      if(cid&&cid!=='GLOBAL'&&cid!=='WORLD'&&/^[A-Z0-9]{2,3}$/.test(cid))return cid;
    }
    return null;
  }
  async function rebuildCountry(countryId){
    const selected=playerSimulationCountryId(),target=canonical(countryId||selected);
    if(!selected)return{status:'SKIPPED',reason:'PLAYER_COUNTRY_NOT_SELECTED'};
    if(target!==selected)return{status:'SKIPPED',reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',countryId:target,playerCountryId:selected};
    const token=String(turn())+':'+selected;
    if(g.__omegaGlobalMarketProjectedToken===token)return{status:'ALREADY_UPDATED',countryId:selected,turn:turn()};
    if(rebuildCountryInFlight){
      if(rebuildCountryInFlight.token===token)return rebuildCountryInFlight.promise;
      await rebuildCountryInFlight.promise.catch(()=>null);
      return rebuildCountry(countryId);
    }
    const task=(async()=>{
      install();
      const markets=await rebuildCooperatively({playerCountryId:selected});
      const result=writeProjection(selected,markets);
      const researchResolution=resolveCompanyResearch(selected);
      const marketPriceEventPayload={turn:turn(),resources:Object.keys(markets).length};
      let marketPriceEventPublished=false,marketPriceEventFallback=false,marketPriceEventError=null;
      try{
        const mesh=interop();
        if(typeof mesh?.emitEvent==='function'){
          const event=mesh.emitEvent('OMEGA_MARKET_PRICE_UPDATED',selected,'trade',
            marketPriceEventPayload,{turn:turn(),correlationId:'MARKET-'+turn()+'-'+selected});
          marketPriceEventPublished=!!event&&!event.browserEventError;
          if(event?.browserEventError)marketPriceEventError=String(event.browserEventError);
        }
      }catch(error){marketPriceEventError=String(error?.message||error);}
      if(!marketPriceEventPublished){
        try{
          if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function'){
            g.dispatchEvent(new g.CustomEvent('OMEGA_MARKET_PRICE_UPDATED',{detail:{
              eventType:'OMEGA_MARKET_PRICE_UPDATED',countryId:selected,
              sourceMinistryId:'trade',simulationTurn:turn(),payload:marketPriceEventPayload,
              publicationFallback:true
            }}));
            marketPriceEventPublished=true;
            marketPriceEventFallback=true;
          }
        }catch(error){marketPriceEventError=String(error?.message||error);}
      }
      g.__omegaGlobalMarketEventDiagnostics={
        type:'OMEGA_MARKET_PRICE_UPDATED',countryId:selected,turn:turn(),
        published:marketPriceEventPublished,publicationFallback:marketPriceEventFallback,
        error:marketPriceEventError
      };
      g.__omegaGlobalMarketProjectedToken=token;
      return{status:'COMPLETED',countryId:selected,turn:turn(),resourceCount:Object.keys(markets).length,
        projection:result,researchResolution,refresh:clone(g.__omegaGlobalMarketRefreshDiagnostics||null)};
    })();
    rebuildCountryInFlight={token,promise:task};
    try{return await task;}
    finally{if(rebuildCountryInFlight?.promise===task)rebuildCountryInFlight=null;}
  }
  function queueMarketRefreshRun(delay=MARKET_REFRESH_DEBOUNCE_MS){
    if(marketRefreshTimer!==null)return false;
    if(typeof g.setTimeout==='function'){
      marketRefreshTimer=g.setTimeout(runScheduledMarketRefresh,delay);
    }else{
      Promise.resolve().then(runScheduledMarketRefresh);
    }
    return true;
  }
  function marketEventCountry(event){
    let detail=event?.detail??null;
    if(detail&&detail.payload&&typeof detail.payload==='object'&&
       !detail.countryId&&!detail.playerCountryId&&!detail.sourceCountryId)detail=detail.payload;
    const value=detail?.countryId||detail?.playerCountryId||detail?.sourceCountryId||
      detail?.buyerCountryId||detail?.sellerCountryId||'';
    return value?canonical(value):'';
  }
  function scheduleMarketRefresh(reason,event){
    const name=String(reason||event?.type||'MARKET_INPUT_CHANGED');
    // Only trade-request/offer/settlement and FX events invalidate order rows.
    // Stock/factory events can still refresh prices, but do not mutate NPC order ledgers.
    const orderRowsChanged=MARKET_REFRESH_GLOBAL_EVENTS.has(name);
    const affectedCountries=marketEventCountries(event);
    if(name==='OMEGA_GAME_SESSION_STARTED')
      invalidateCountryTradeOrderRows([]);
    else if(orderRowsChanged){
      if(affectedCountries.length)invalidateCountryTradeOrderRows(affectedCountries);
      else invalidateCountryTradeOrderRows([]);
    }
    const selected=playerSimulationCountryId();
    // Invalidation must happen even during the daily pipeline; only the extra
    // background rebuild is suppressed until the canonical daily market phase.
    if(!selected||g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__===true)return false;
    if(name!=='OMEGA_SIMULATION_TURN_COMMITTED'&&name!=='OMEGA_GAME_SESSION_STARTED'&&
       !MARKET_REFRESH_GLOBAL_EVENTS.has(name)){
      const sourceCountry=marketEventCountry(event);
      if(sourceCountry&&sourceCountry!==selected)return false;
    }
    marketRefreshRequestedRevision+=1;
    marketRefreshReasons[name]=true;
    if(marketRefreshTimer===null&&!marketRefreshInFlight)queueMarketRefreshRun();
    return true;
  }
  function runScheduledMarketRefresh(){
    marketRefreshTimer=null;
    if(marketRefreshInFlight)return;
    if(g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__){
      queueMarketRefreshRun(MARKET_REFRESH_PIPELINE_RETRY_MS);
      return;
    }
    if(rebuildCountryInFlight){
      marketRefreshInFlight=true;
      const pending=rebuildCountryInFlight.promise;
      Promise.resolve(pending).catch(()=>null).then(()=>{
        marketRefreshInFlight=false;
        if(marketRefreshRequestedRevision>marketRefreshCompletedRevision&&marketRefreshTimer===null)
          queueMarketRefreshRun();
      });
      return;
    }
    const selected=playerSimulationCountryId();
    const requestedRevision=marketRefreshRequestedRevision;
    if(!selected){
      marketRefreshCompletedRevision=requestedRevision;
      marketRefreshReasons=Object.create(null);
      return;
    }
    const expectedToken=String(turn())+':'+selected;
    if(g.__omegaGlobalMarketProjectedToken===expectedToken)g.__omegaGlobalMarketProjectedToken=null;
    const reasons=Object.keys(marketRefreshReasons);
    marketRefreshReasons=Object.create(null);
    marketRefreshInFlight=true;
    Promise.resolve().then(()=>{
      if(g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__)return {deferred:true};
      return rebuildCountry(selected);
    }).then(result=>{
      if(result?.deferred){
        reasons.forEach(name=>{marketRefreshReasons[name]=true;});
        marketRefreshInFlight=false;
        if(marketRefreshTimer===null)queueMarketRefreshRun(MARKET_REFRESH_PIPELINE_RETRY_MS);
        return;
      }
      marketRefreshLastError=result&&['COMPLETED','ALREADY_UPDATED'].includes(result.status)
        ?null:String(result?.reason||result?.status||'MARKET_REFRESH_NOT_COMPLETED');
      marketRefreshCompletedRevision=Math.max(marketRefreshCompletedRevision,requestedRevision);
      marketRefreshLastReasons=reasons;
      marketRefreshLastAt=Date.now();
      marketRefreshInFlight=false;
      if(marketRefreshRequestedRevision>marketRefreshCompletedRevision&&marketRefreshTimer===null)
        queueMarketRefreshRun();
    },error=>{
      marketRefreshLastError=String(error?.message||error||'MARKET_REFRESH_FAILED');
      marketRefreshCompletedRevision=Math.max(marketRefreshCompletedRevision,requestedRevision);
      marketRefreshLastReasons=reasons;
      marketRefreshLastAt=Date.now();
      marketRefreshInFlight=false;
      if(marketRefreshRequestedRevision>marketRefreshCompletedRevision&&marketRefreshTimer===null)
        queueMarketRefreshRun();
    });
  }
  function onTurn(){
    const selected=playerSimulationCountryId();
    if(!selected)return {status:'SKIPPED',reason:'PLAYER_COUNTRY_NOT_SELECTED'};
    if(marketRefreshTimer!==null&&typeof g.clearTimeout==='function'){
      try{g.clearTimeout(marketRefreshTimer);}catch(_){}
    }
    marketRefreshTimer=null;
    const coveredRevision=marketRefreshRequestedRevision;
    const coveredReasons=Object.keys(marketRefreshReasons);
    marketRefreshReasons=Object.create(null);
    return Promise.resolve(rebuildCountry(selected)).then(result=>{
      marketRefreshCompletedRevision=Math.max(marketRefreshCompletedRevision,coveredRevision);
      if(coveredReasons.length){
        marketRefreshLastReasons=['OMEGA_SIMULATION_TURN_COMMITTED'].concat(coveredReasons);
        marketRefreshLastAt=Date.now();
        marketRefreshLastError=null;
      }
      if(marketRefreshRequestedRevision>marketRefreshCompletedRevision&&
         !marketRefreshInFlight&&marketRefreshTimer===null)queueMarketRefreshRun();
      return result;
    });
  }
  const SETTLEMENT_WMA_WINDOW=20;
  function settlementPriceSampleHandler(cmd,ctx){
    const p=cmd?.payload||{},rid=String(p.resourceId||'').trim(),
      settlementId=String(p.settlementId||'').trim(),priceUsd=n(p.unitPriceUsd),
      quantity=n(p.quantity),settlementTurn=Math.max(0,Math.floor(n(p.turn)??turn()));
    if(!rid||!settlementId||priceUsd===null||priceUsd<=0||quantity===null||quantity<=0)
      return{accepted:false,reason:'SETTLED_PRICE_SAMPLE_IDENTITY_AND_POSITIVE_VALUES_REQUIRED'};
    const oldHistory=ctx.stateTransaction.get('trade.settlementPriceHistory');
    const history=oldHistory&&typeof oldHistory==='object'&&!Array.isArray(oldHistory)?clone(oldHistory):{};
    const oldIndex=ctx.stateTransaction.get('trade.settlementPriceIndex');
    const index=oldIndex&&typeof oldIndex==='object'&&!Array.isArray(oldIndex)?clone(oldIndex):{};
    const historyKey=Object.keys(history).find(key=>token(key)===token(rid))||rid;
    const indexKey=Object.keys(index).find(key=>token(key)===token(rid))||rid;
    const priorRows=Array.isArray(history[historyKey])?history[historyKey]:[];
    const prior=priorRows.find(row=>String(row?.settlementId||'')===settlementId);
    if(prior)return{accepted:true,duplicate:true,settlementId,resourceId:rid,
      weightedAveragePriceUsd:index[indexKey]?.weightedAveragePriceUsd??null};
    const row={settlementId,resourceId:rid,unitPriceUsd:Number(priceUsd.toFixed(8)),quantity:Number(quantity.toFixed(6)),
      sellerCountryId:canonical(p.sellerCountryId||ctx.countryId),buyerCountryId:canonical(p.buyerCountryId)||null,
      sellerCurrency:String(p.sellerCurrency||'USD').toUpperCase(),turn:settlementTurn,
      source:'OMEGA_TRADE_SETTLEMENT_COMPLETED',authority:'SETTLED_TRANSACTION'};
    const nextRows=priorRows.concat([row]).slice(-SETTLEMENT_WMA_WINDOW);
    let numerator=0,denominator=0;
    nextRows.forEach((sample,i)=>{
      const weight=i+1;
      numerator+=(n(sample.unitPriceUsd)||0)*weight;
      denominator+=weight;
    });
    const weightedAveragePriceUsd=denominator>0?Number((numerator/denominator).toFixed(8)):null;
    history[historyKey]=nextRows;
    index[indexKey]={resourceId:rid,weightedAveragePriceUsd,
      sampleCount:nextRows.length,totalSettledQuantity:Number(nextRows.reduce((sum,sample)=>sum+(n(sample.quantity)||0),0).toFixed(6)),
      lastSettlementId:settlementId,lastSettlementTurn:settlementTurn,windowSize:SETTLEMENT_WMA_WINDOW,
      method:'LINEAR_RECENCY_WEIGHTED_MOVING_AVERAGE',numeraire:'USD',
      source:'COMPLETED_TRADE_SETTLEMENTS_ONLY',updatedTurn:turn()};
    ctx.stateTransaction.set('trade.settlementPriceHistory',history);
    ctx.stateTransaction.set('trade.settlementPriceIndex',index);
    return{accepted:true,duplicate:false,resourceId:rid,settlementId,
      weightedAveragePriceUsd,sampleCount:nextRows.length,windowSize:SETTLEMENT_WMA_WINDOW};
  }
  function recordCompletedSettlementPrice(event){
    if(String(event?.type||'')!=='OMEGA_TRADE_SETTLEMENT_COMPLETED')return null;
    const detail=event?.detail||{},p=detail.payload&&typeof detail.payload==='object'?detail.payload:detail;
    if(p.transferType&&String(p.transferType).toUpperCase()!=='TRADE')return null;
    const rid=String(p.resourceId||'').trim(),settlementId=String(p.settlementId||'').trim(),
      quantity=n(p.quantity),totalValue=n(p.totalValue);
    const seller=canonical(p.sellerCountryId||p.sourceCountryId||p.targetCountryId||detail.countryId);
    if(!rid||!settlementId||quantity===null||quantity<=0||totalValue===null||totalValue<=0||!seller)return null;
    const sellerCurrency=String(p.sellerCurrency||currency(seller)||'').trim().toUpperCase();
    if(!sellerCurrency)return null;
    let localPerUsd=sellerCurrency==='USD'?1:(sellerCurrency===currency(seller)?usdRate(seller):null);
    if(localPerUsd===null||localPerUsd<=0){
      const forex=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
      try{localPerUsd=n(forex?.getRate?.(sellerCurrency,'SIMULATION'));}catch(_){localPerUsd=null;}
    }
    if(localPerUsd===null||localPerUsd<=0)return null;
    const unitPriceUsd=(totalValue/quantity)/localPerUsd;
    if(!Number.isFinite(unitPriceUsd)||unitPriceUsd<=0)return null;
    const mesh=interop();if(!mesh?.dispatchCommand)return null;
    const marketOwner=playerSimulationCountryId()||seller;
    return mesh.dispatchCommand('trade','OMEGA_MARKET_RECORD_SETTLEMENT_PRICE_SAMPLE',marketOwner,{
      resourceId:rid,settlementId,quantity,unitPriceUsd,sellerCurrency,
      sellerCountryId:seller,buyerCountryId:canonical(p.destinationCountryId||detail.countryId)||null,
      turn:turn(),transferType:'TRADE'
    },{turn:turn(),commandType:'OMEGA_MARKET_RECORD_SETTLEMENT_PRICE_SAMPLE',
      correlationId:'SETTLED-PRICE-'+settlementId+'-'+marketOwner});
  }
  function onMarketMutation(event){
    updateSupplierIndexFromEvent(event);
    recordCompletedSettlementPrice(event);
    return scheduleMarketRefresh(event?.type||'MARKET_INPUT_CHANGED',event);
  }
  function formatScaledMoneyUsd(value,options={}){
    const amount=n(value);if(amount===null)return '—';
    const absolute=Math.abs(amount),decimals=Number.isInteger(options.decimals)?Math.max(0,Math.min(3,options.decimals)):2;
    const units=[{limit:1e12,scale:1e12,suffix:'T'},{limit:1e9,scale:1e9,suffix:'B'},
      {limit:1e6,scale:1e6,suffix:'M'}];
    const match=units.find(row=>absolute>=row.limit);
    const formatted=match?(amount/match.scale).toFixed(decimals)+match.suffix:
      amount.toLocaleString('en-US',{maximumFractionDigits:decimals});
    const prefix=options.currencySymbol===false?'':String(options.currencySymbol??'$');
    return prefix+formatted;
  }
  function formatScaledQuantity(value,unit,options={}){
    const amount=n(value);if(amount===null)return '—';
    const absolute=Math.abs(amount),decimals=Number.isInteger(options.decimals)?Math.max(0,Math.min(3,options.decimals)):2;
    const units=[{limit:1e12,scale:1e12,suffix:'T'},{limit:1e9,scale:1e9,suffix:'B'},
      {limit:1e6,scale:1e6,suffix:'M'}];
    const match=units.find(row=>absolute>=row.limit);
    const formatted=match?(amount/match.scale).toFixed(decimals)+match.suffix:
      amount.toLocaleString('en-US',{maximumFractionDigits:decimals});
    return formatted+(unit?' '+unit:'');
  }
  function diagnostics(){
    const markets=g.__OmegaMarketBooks||{},rows=Object.values(markets),catalogRows=productCatalog();
    return{version:VERSION,handlerInstalled:!!interop()?.commandHandlers?.has?.('OMEGA_MARKET_PUBLISH_PROJECTION'),resourceMarkets:rows.length,clearedMarkets:rows.filter(x=>x.clearing?.status==='CLEARED').length,marketOrderCount:rows.reduce((s,x)=>s+(x.orders?.bids?.length||0)+(x.orders?.asks?.length||0),0),rawResourceProducts:catalogRows.filter(x=>x.productType==='RAW_RESOURCE').length,factoryProducts:catalogRows.filter(x=>x.productType==='FACTORY_PRODUCT').length,lastCountryRefresh:clone(g.__omegaGlobalMarketRefreshDiagnostics||null),refreshInFlight:!!rebuildCountryInFlight,
      backgroundRefresh:{requestedRevision:marketRefreshRequestedRevision,completedRevision:marketRefreshCompletedRevision,
        pending:marketRefreshRequestedRevision>marketRefreshCompletedRevision,scheduled:marketRefreshTimer!==null,
        inFlight:marketRefreshInFlight,lastReasons:marketRefreshLastReasons.slice(),lastAt:marketRefreshLastAt,
        lastError:marketRefreshLastError,debounceMs:MARKET_REFRESH_DEBOUNCE_MS},
      snapshotIndexCacheHits:marketSnapshotCacheHits,snapshotIndexCacheBuilds:marketSnapshotCacheBuilds,
      productIndexCacheHits:productIndexCacheHits,productIndexCacheBuilds:productIndexCacheBuilds,
      supplierIndex:{initialized:supplierIndexInitialized,productCount:supplierIndexByResource.size,
        indexedSupplierCount:[...supplierIndexByResource.values()].reduce((sum,rows)=>sum+rows.size,0),
        builds:supplierIndexBuilds,countriesScanned:supplierIndexCountriesScanned,
        resourceRowsScanned:supplierIndexResourceRowsScanned,countryUpdates:supplierIndexCountryUpdates,
        resourceUpdates:supplierIndexResourceUpdates,queries:supplierIndexQueries,
        stateCountryCount:supplierIndexStateCountryCount,rosterDeltaScans:supplierIndexRosterDeltaScans,
        updateMode:'COUNTRY_AND_COMMODITY_EVENT_INVALIDATION'},
      settledPriceIndex:{marketOwner:playerSimulationCountryId(),
        products:Object.keys(playerSimulationCountryId()?countryValue(playerSimulationCountryId(),'trade.settlementPriceIndex')||{}:{}).length,
        samples:Object.values(playerSimulationCountryId()?countryValue(playerSimulationCountryId(),'trade.settlementPriceHistory')||{}:{}).reduce((sum,rows)=>sum+(Array.isArray(rows)?rows.length:0),0),
        method:'LINEAR_RECENCY_WEIGHTED_MOVING_AVERAGE',windowSize:SETTLEMENT_WMA_WINDOW},
      numeraire:'USD',settlementAuthority:'PRICE_DISCOVERY_ONLY'};
  }
  function init(){
    install();
    if(!g.__omegaGlobalMarketHook){
      g.__omegaGlobalMarketHook=true;
      g.addEventListener?.('OMEGA_SIMULATION_TURN_COMMITTED',onTurn);
      const invalidateMarketIndexes=function(){
        marketSnapshotIndexCache=null;productIndexCache=null;productIndexCacheSources=null;
      };
      MARKET_REFRESH_EVENTS.forEach(function(eventName){
        g.addEventListener?.(eventName,onMarketMutation);
      });
      g.addEventListener?.('OMEGA_READY',function(){invalidateMarketIndexes();install();});
      g.addEventListener?.('OMEGA_GAME_SESSION_STARTED',function(){
        invalidateMarketIndexes();install();scheduleMarketRefresh('OMEGA_GAME_SESSION_STARTED');
      });
    }
    if(state()?.simulation?.turn!==undefined)rebuild();
    return diagnostics();
  }
  const API=Object.freeze({VERSION,diagnostics,rebuild,rebuildCountry,quote,baselinePrice,localPrice,localPriceFromUsd,bestCrossBorderBid,executableLocalPrice,suppliers,privateCompanySuppliers,setSellerAskingPrice,publishStructuralSurplusOffers,formatScaledMoneyUsd,formatScaledQuantity,
    describeProduct,productCatalog,marketLanes,requestCompanyResearch,getCompanyResearchRequests,resolveCompanyResearch,inspectCommodityEvidence});
  g.Omega=g.Omega||{};g.Omega.GlobalMarket=API;g.OmegaGlobalMarket=API;
  try{init();}catch(e){g.OmegaGlobalMarketError=String(e?.message||e);}
})(typeof window!=='undefined'?window:globalThis);
