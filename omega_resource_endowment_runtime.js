/* OMEGA RESOURCE ENDOWMENT & MINE EXTRACTION RUNTIME v1.0.0
 * resources.json/resources_2.json -> resource profiles
 * ResourceMinistryEngine -> canonical mine/deposit inventory
 * Part 04 -> identity/ownership/location
 * Part 05 -> reserve/extraction calculation
 * country resource state -> production/reserves/inventory -> trade/autonomy
 */
(function(g){
  'use strict';
  const VERSION='2.0.0',DAY_HOURS=24,MAX_LEDGER=2048,MAX_MINE_HISTORY=4096;
  const clone=(v,seen=new WeakMap())=>{
    if(v===null||typeof v!=='object')return v;
    if(seen.has(v))return seen.get(v);
    if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}
    const o={};seen.set(v,o);for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function'&&v[k]!==undefined)o[k]=clone(v[k]);return o;
  };
  // Normalize every canonical and additive site into one lossless, typed runtime contract.
  // Missing real-world values stay null/UNOBSERVED; the simulation layer is never promoted to evidence.
  function normalizeSiteQuantitative(row){
    const sharedIntegrity=g.OmegaResourceSiteIntegrity||g.Omega?.ResourceSiteIntegrity;
    if(typeof sharedIntegrity?.normalizeQuantitative==='function')return sharedIntegrity.normalizeQuantitative(row?.quantitative&&typeof row.quantitative==='object'?row.quantitative:row||{});
    const q=row?.quantitative&&typeof row.quantitative==='object'?clone(row.quantitative):{};
    const ensure=(key,shape,status='UNOBSERVED')=>{
      const old=q[key]&&typeof q[key]==='object'?q[key]:{};
      q[key]={...shape,...old};
      if(!q[key].status)q[key].status=status;
      return q[key];
    };
    const reserve=ensure('reserve',{quantity:null,unit:null,year:null,basis:null});
    if(reserve.quantity===null||reserve.quantity===undefined)reserve.status=reserve.status||'UNQUANTIFIED';
    ensure('production',{annual:null,rate:null,unit:null,year:null,period:null,basis:null});
    ensure('grade',{value:null,unit:null,year:null,metric:null,basis:null});
    ensure('recovery',{value:null,unit:'percent',year:null,period:null,basis:null});
    ensure('throughput',{value:null,unit:null,year:null,period:null,basis:null});
    ensure('purity',{value:null,unit:null,year:null,metric:null,basis:null});
    ensure('capacity',{nominal:null,minimum:null,maximum:null,unit:null,period:null,basis:null});
    q.reportedMetrics=q.reportedMetrics&&typeof q.reportedMetrics==='object'?q.reportedMetrics:{};
    q.quantitativeProvenance=q.quantitativeProvenance&&typeof q.quantitativeProvenance==='object'?q.quantitativeProvenance:{};
    q.completeness=q.completeness&&typeof q.completeness==='object'?q.completeness:{};
    for(const key of ['reserve','production','grade','recovery','throughput','purity','capacity']){
      q.completeness[key]=q[key].status||'UNOBSERVED';
    }
    const realKnown=['reserve','production','grade','recovery','throughput','purity','capacity'].some(key=>{
      const v=q[key];
      return Object.entries(v).some(([k,x])=>!['status','basis','metric','period','year','unit'].includes(k)&&x!==null&&x!==undefined&&x!=='');
    });
    q.completeness.overall=realKnown?'PARTIAL':'IDENTITY_AND_LOCATION_ONLY';
    return q;
  }
  function normalizeSiteRecord(raw){
    const sharedIntegrity=g.OmegaResourceSiteIntegrity||g.Omega?.ResourceSiteIntegrity;
    let row;
    if(typeof sharedIntegrity?.normalizeSiteRecord==='function'){
      row=sharedIntegrity.normalizeSiteRecord(raw)||clone(raw||{});
    }else{
      row=clone(raw||{});
      const country=String(row.countryId||row.identity?.countryIso3||row.countryCode||'').trim().toUpperCase();
      row.countryId=country;
      row.identity={...(row.identity||{}),countryIso3:row.identity?.countryIso3||country};
      row.quantitative=normalizeSiteQuantitative(row);
      row.map={...(row.map||{}),markerEligible:row.map?.markerEligible!==false,countryIsolationKey:row.map?.countryIsolationKey||country};
      row.runtime={...(row.runtime||{}),identityAuthority:row.runtime?.identityAuthority||'SITE_REFERENCE',
        quantityAuthority:row.runtime?.quantityAuthority||'SIMULATION_RUNTIME',
        productionAuthority:row.runtime?.productionAuthority||'SIMULATION_RUNTIME',
        qualityAuthority:row.runtime?.qualityAuthority||'OBSERVED_OR_EXPLICITLY_UNOBSERVED',
        countryWarehouseId:row.runtime?.countryWarehouseId||('WH-'+country+'-RAW'),
        requiresSiteSpecificRoute:row.runtime?.requiresSiteSpecificRoute!==false,
        requiresFactoryBinding:row.runtime?.requiresFactoryBinding!==false};
    }
    // Quantity normalization applies only to simulation-authority values and preserves
    // source quantity/unit/provenance; observed quantitative evidence is never rewritten.
    const quantityNormalizer=g.Omega?.ResourceQuantityNormalization||g.OmegaResourceQuantityNormalization;
    if(typeof quantityNormalizer?.normalizeSiteRecord==='function')row=quantityNormalizer.normalizeSiteRecord(row)||row;
    else if(typeof quantityNormalizer?.normalizeSiteQuantities==='function')row=quantityNormalizer.normalizeSiteQuantities(row)||row;
    // Attach per-site simulation reserves after quantity normalization. The reserve
    // dataset is a separate authority from the canonical physical-site catalog, so
    // reserve-only sites (for example Cigar Lake) must be enriched at the binding
    // boundary instead of silently receiving no extractable reserve/capacity.
    return enrichSimulationReserve(row);
  }
  g.OmegaResourceSiteDataContract={version:'1.0.0',normalizeSiteRecord,normalizeSiteQuantitative};
  const id=v=>String(v??'').trim().toUpperCase();
  const rid=v=>String(v??'').replace(/^RES_TYPE:/i,'').trim().toLowerCase();
  const tok=v=>String(v??'').trim().toLowerCase().replace(/[\s-]+/g,'_');
  const n=v=>{if(v===null||v===undefined||v==='')return null;const x=Number(v);return Number.isFinite(x)?x:null;};
  const state=()=>g.Game?.state||g.gameState||{};
  const simulationWindowHours=()=>{
    const clock=g.Omega?.Simulation?.clock;
    let milliseconds=n(clock?.stepDurationMs);
    if(milliseconds===null)milliseconds=n(state()?.simulation?.stepDurationMs);
    // Older runtime-only harnesses have no simulation clock; preserve their daily tick.
    if(milliseconds===null||milliseconds<=0)return DAY_HOURS;
    return Math.max(1/3600,milliseconds/3600000);
  };
  const simulationYear=()=>{const d=state()?.simulation?.date;if(d){const y=Number(String(d).slice(0,4));if(Number.isFinite(y))return y;}const sy=Number(state()?.simulation?.startYear);return Number.isFinite(sy)?sy:2015;};
  let simulationReserveMap=null,simulationReservePromise=null,researchEvidenceMap=null,researchEvidencePromise=null;
  let canonicalSiteCatalogMap=null,canonicalSiteCatalogPromise=null,canonicalSiteCatalogLoadReport=null;
  let losslessReferenceMap=null,losslessReferencePromise=null,masterResearchMap=null,masterResearchPromise=null;
  const LEGACY_GAMEPLAY_EXPANSION_FILES=['resource_site_legacy_gameplay_expansion_part_1_v1.json','resource_site_legacy_gameplay_expansion_part_2_v1.json','resource_site_legacy_gameplay_expansion_part_3_v1.json','resource_site_legacy_gameplay_expansion_part_4_v1.json','resource_site_legacy_gameplay_expansion_part_5_v1.json','resource_site_legacy_gameplay_expansion_part_6_v1.json'];
  const LEGACY_CANONICAL_ALIAS_IDS={SITE_AUS_olympic_dam_uranium_copper:'SITE_AUS_olympic_dam_mine',SITE_BRA_carajas_iron_ore_mine_legacy2:'SITE_BRA_carajas_iron_ore_mine',SITE_CHL_escondida_copper_mine_legacy2:'SITE_CHL_escondida_copper_mine',SITE_IDN_grasberg_copper_gold_mine:'SITE_IDN_grasberg_mine',SITE_COD_tenke_fungurume_copper_cobalt_complex:'SITE_COD_tenke_fungurume_mine',SITE_COD_kibali_gold_mine_complex:'SITE_COD_kibali_gold_mine',SITE_CAN_voiseys_bay_nickel_mine:'SITE_CAN_voisey_s_bay_nickel_mine',SITE_GBR_boulby_mine:'SITE_GBR_boulby_potash_mine',SITE_SWE_kiruna_iron_ore_mine:'SITE_SWE_kiruna_iron_mine',SITE_PRK_musan_iron_ore_mine:'SITE_PRK_musan_iron_mine'};
  let legacyGameplayExpansionRows=null,legacyGameplayExpansionPromise=null,legacyGameplayExpansionLoadedParts=0;
  async function mapWithConcurrency(items,limit,worker){
    const results=new Array(items.length);
    let cursor=0;
    const count=Math.max(1,Math.min(items.length,Math.floor(Number(limit)||1)));
    const runners=Array.from({length:count},async()=>{
      while(cursor<items.length){
        const index=cursor++;
        results[index]=await worker(items[index],index);
      }
    });
    await Promise.all(runners);
    return results;
  }
  async function loadLegacyGameplayExpansionRows(){
    if(Array.isArray(legacyGameplayExpansionRows))return{status:legacyGameplayExpansionLoadedParts===6?'READY':'PARTIAL',count:legacyGameplayExpansionRows.length,reused:true,rows:legacyGameplayExpansionRows,loadedParts:legacyGameplayExpansionLoadedParts};
    if(legacyGameplayExpansionPromise)return legacyGameplayExpansionPromise;
    legacyGameplayExpansionPromise=(async()=>{
      const packs=await mapWithConcurrency(LEGACY_GAMEPLAY_EXPANSION_FILES,2,async file=>{
        try{
          const response=await fetch(file,{cache:'no-store'});
          if(!response?.ok)return null;
          const data=await response.json();
          return data?.datasetId?.startsWith('OMEGA_RESOURCE_SITE_LEGACY_GAMEPLAY_EXPANSION_PART_')&&Array.isArray(data.records)?data:null;
        }catch(_){return null;}
      });
      legacyGameplayExpansionLoadedParts=packs.filter(Boolean).length;
      const unique=new Map();
      for(const pack of packs.filter(Boolean).sort((a,b)=>Number(a.part)-Number(b.part)))
        for(const row of pack.records)if(row?.siteId&&!unique.has(String(row.siteId)))unique.set(String(row.siteId),row);
      legacyGameplayExpansionRows=[...unique.values()];
      return{status:legacyGameplayExpansionRows.length===115?'READY':'PARTIAL',count:legacyGameplayExpansionRows.length,rows:legacyGameplayExpansionRows,loadedParts:legacyGameplayExpansionLoadedParts};
    })().finally(()=>{legacyGameplayExpansionPromise=null;});
    return legacyGameplayExpansionPromise;
  }
  // Runtime indexes: these datasets are immutable during a simulation turn. Reusing the indexes avoids rebuilding and deep-enriching the same country/site rows for every gate and extraction pass.
  let countryListCache=null;
  const profileCache=new Map();
  const mineSiteReferenceCache=new Map();
  const siteExecutionRowsCache=new Map();
  let resourceWorkCountryIndexEngine=null,resourceWorkCountryIndexProfiles=null;
  let resourceWorkCountryIndexDeposits=null,resourceWorkCountryIndexDepositLength=-1;
  let resourceWorkCountryIndexCountries=new Set(),resourceWorkCountryIndexBuildCount=0;
  // Selected extraction slices must not rescan every site reference. Build one lookup
  // per immutable country reference-array snapshot, then resolve only requested site IDs.
  const siteReferenceRowIndexCache=new WeakMap();
  let siteReferenceRowIndexBuildCount=0,siteReferenceRowIndexHitCount=0;
  let siteReferenceRowIndexIndexedCount=0,siteReferenceRowIndexLookupCount=0,siteReferenceRowIndexSelectedCount=0;
  // A country-day extraction is sliced to yield to mobile browsers. Keep the
  // expensive historical identity indexes for that whole extraction window,
  // then increment them only after each slice has committed successfully.
  const extractionHistoryIndexCaches=new Map();
  const mineProductionLedgerPeriodIndexCache=new WeakMap();
  const batchIdentityIndexCache=new WeakMap();
  const extractionRecordIdentityIndexCache=new WeakMap();
  let extractionHistoryIndexCacheSequence=0,extractionHistoryIndexCacheBuildCount=0;
  let extractionHistoryIndexCacheHitCount=0,extractionHistoryIndexRowsIndexed=0;
  let extractionHistoryIndexRowsReused=0;
  function mineProductionRowPeriodId(row){
    if(row?.productionPeriodId)return String(row.productionPeriodId);
    const rowTurn=n(row?.turn??row?.simulationTurn);
    return rowTurn===null?'':'GAME_DAY_'+rowTurn;
  }
  function getMineProductionPeriodIndex(rows,periodId){
    const source=Array.isArray(rows)?rows:[];
    let index=mineProductionLedgerPeriodIndexCache.get(source);
    if(!index){
      index=new Map();
      for(const row of source){
        const key=mineProductionRowPeriodId(row);
        if(!key)continue;
        let period=index.get(key);
        if(!period){
          period={positiveRows:[],rowKeys:new Set(),
            firstPositiveProductionByOccurrence:new Map(),committedProductionByOccurrence:new Map()};
          index.set(key,period);
        }
        const quantity=n(row?.quantity)||0;
        if(quantity<=0)continue;
        const occurrenceKey=String(row?.occurrenceKey||row?.mineId||'').trim();
        if(!occurrenceKey)continue;
        period.positiveRows.push(row);
        period.rowKeys.add(occurrenceKey);
        if(!period.firstPositiveProductionByOccurrence.has(occurrenceKey))
          period.firstPositiveProductionByOccurrence.set(occurrenceKey,row);
        if(String(row?.batchId||'').trim()&&!period.committedProductionByOccurrence.has(occurrenceKey))
          period.committedProductionByOccurrence.set(occurrenceKey,row);
      }
      mineProductionLedgerPeriodIndexCache.set(source,index);
      extractionHistoryIndexRowsIndexed+=source.length;
    }
    let period=index.get(String(periodId||''));
    if(!period){
      period={positiveRows:[],rowKeys:new Set(),
        firstPositiveProductionByOccurrence:new Map(),committedProductionByOccurrence:new Map()};
      index.set(String(periodId||''),period);
    }
    return period;
  }
  function getBatchIdentityIndex(rows){
    const source=Array.isArray(rows)?rows:[];
    let index=batchIdentityIndexCache.get(source);
    if(!index){
      index=new Map();
      for(const batch of source){
        const batchId=String(batch?.batchId||'');
        if(batchId&&!index.has(batchId))index.set(batchId,batch);
      }
      batchIdentityIndexCache.set(source,index);
      extractionHistoryIndexRowsIndexed+=source.length;
    }
    return index;
  }
  function getExtractionRecordIdentityIndex(rows){
    const source=Array.isArray(rows)?rows:[];
    let index=extractionRecordIdentityIndexCache.get(source);
    if(!index){
      index=new Map();
      for(const row of source){
        const key=String(row?.extractionId||'')+'\\u0000'+String(row?.occurrenceKey||'');
        if(!index.has(key))index.set(key,row);
      }
      extractionRecordIdentityIndexCache.set(source,index);
      extractionHistoryIndexRowsIndexed+=source.length;
    }
    return index;
  }
  const canonicalSiteExtractionIndexCache=new WeakMap();
  let canonicalSiteExtractionIndexBuildCount=0,canonicalSiteExtractionIndexHitCount=0,
    canonicalSiteExtractionIndexIndexedRows=0;
  function normalizeProfileDuplicateSiteName(value){
    const ignored=new Set(['site','mine','field','quarry','facility','deposit','orebody','area','zone','complex','project']);
    return [...new Set(String(value||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ')
      .trim().split(/\s+/).filter(x=>x.length>1&&!ignored.has(x)))].sort().join(' ');
  }
  function normalizeExtractionPhysicalSiteName(value){
    return String(value||'').toLowerCase().normalize('NFKC').replace(/[^a-z0-9]+/g,' ')
      .trim().split(/\s+/).filter(token=>!['mine','deposit','site','operation','operations','facility','complex'].includes(token)).join(' ');
  }
  function getCanonicalSiteExtractionIndex(countryId,rows){
    const source=Array.isArray(rows)?rows:[];
    let index=canonicalSiteExtractionIndexCache.get(source);
    if(index){canonicalSiteExtractionIndexHitCount++;return index;}
    const cid=canonical(countryId),byOccurrenceKey=new Map(),positionByOccurrenceKey=new Map(),
      occurrenceKeys=new Set(),canonicalSignatures=new Set(),canonicalSiteResourceKeys=new Set(),
      canonicalDirectSiteResourceKeys=new Set(),canonicalDepositKeys=new Set(),
      authoritativeStreams=[],authoritativeByPhysicalSiteResource=new Map();
    for(let position=0;position<source.length;position++){
      const row=source[position]||{},occurrenceKey=String(row.occurrenceKey||'');
      if(occurrenceKey&&!byOccurrenceKey.has(occurrenceKey)){
        byOccurrenceKey.set(occurrenceKey,row);
        positionByOccurrenceKey.set(occurrenceKey,position);
        occurrenceKeys.add(occurrenceKey);
      }
      canonicalSignatures.add([
        cid,String(row.resourceId||'').toLowerCase(),
        String(row.depositName||row.rawDeposit?.name||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'')
      ].join('|'));
      const normalizedName=normalizeExtractionPhysicalSiteName(row.depositName||row.rawDeposit?.name||'');
      const siteResourceKey=[canonical(row.countryId||row.rawDeposit?.countryCode||cid),tok(row.resourceId),normalizedName].join('|');
      if(normalizedName)canonicalSiteResourceKeys.add(siteResourceKey);
      const raw=row.rawDeposit||{},direct=String(raw.siteId||raw.siteReferenceKey||raw.resourceSiteId||'').trim().toUpperCase();
      if(direct)canonicalDirectSiteResourceKeys.add([canonical(row.countryId||cid),tok(row.resourceId),'ID:'+direct].join('|'));
      const depositKey=String(row.depositKey||'').trim();
      if(depositKey)canonicalDepositKeys.add(depositKey);
      if(row.siteReferenceKey&&row.resourceId){
        const stream={
          siteReferenceKey:String(row.siteReferenceKey),resourceId:rid(row.resourceId),
          occurrenceKey,depositName:String(row.depositName||row.rawDeposit?.siteName||row.rawDeposit?.name||''),
          directSiteIds:[row.rawDeposit?.siteId,row.rawDeposit?.siteReferenceKey,row.rawDeposit?.resourceSiteId].filter(Boolean).map(String)
        };
        authoritativeStreams.push(stream);
        const duplicateName=normalizeProfileDuplicateSiteName(stream.depositName);
        if(duplicateName){
          const key=stream.siteReferenceKey+'\\u0000'+stream.resourceId+'\\u0000'+duplicateName;
          if(!authoritativeByPhysicalSiteResource.has(key))authoritativeByPhysicalSiteResource.set(key,stream);
        }
      }
    }
    index={rows:source,byOccurrenceKey,positionByOccurrenceKey,occurrenceKeys,canonicalSignatures,
      canonicalSiteResourceKeys,canonicalDirectSiteResourceKeys,canonicalDepositKeys,
      authoritativeStreams,authoritativeByPhysicalSiteResource};
    canonicalSiteExtractionIndexCache.set(source,index);
    canonicalSiteExtractionIndexBuildCount++;
    canonicalSiteExtractionIndexIndexedRows+=source.length;
    return index;
  }
  function requestedSiteReferenceRows(rows,requestedKeys){
    if(!Array.isArray(rows)||!requestedKeys?.size)return[];
    let index=siteReferenceRowIndexCache.get(rows);
    if(!index){
      index=new Map();
      for(const row of rows){
        const key=String(row?.siteReferenceKey||row?.siteId||'').trim();
        if(!key)continue;
        let matches=index.get(key);
        if(!matches){matches=[];index.set(key,matches);}
        matches.push(row);
      }
      siteReferenceRowIndexCache.set(rows,index);
      siteReferenceRowIndexBuildCount++;
      siteReferenceRowIndexIndexedCount+=rows.length;
    }else siteReferenceRowIndexHitCount++;
    const selected=[],seen=new Set();
    for(const key of requestedKeys){
      siteReferenceRowIndexLookupCount++;
      for(const row of index.get(String(key))||[]){
        if(seen.has(row))continue;
        seen.add(row);selected.push(row);
      }
    }
    siteReferenceRowIndexSelectedCount+=selected.length;
    return selected;
  }
  let siteExecutionRowsCacheTurn=null;
  const occurrenceRowsCache=new Map();
  let occurrenceRowsCacheTurn=null;
  // ISO-3166 alpha-3 has fewer than 256 assigned codes. Keep enough country entries
  // for a complete sovereign roster so sequential world turns do not LRU-thrash.
  const MAX_COUNTRY_INDEX_CACHE_ENTRIES=256;
  let occurrenceRowsCacheBuildCount=0,occurrenceRowsCacheHitCount=0,occurrenceRowsCacheEvictionCount=0;
  let siteExecutionRowsCacheBuildCount=0,siteExecutionRowsCacheHitCount=0,siteExecutionRowsCacheEvictionCount=0;
  function countryIndexCacheGet(cache,countryId){
    const key=canonical(countryId);
    if(!cache.has(key))return null;
    const value=cache.get(key);
    cache.delete(key);cache.set(key,value);
    return value;
  }
  function countryIndexCacheSet(cache,countryId,value){
    const key=canonical(countryId);
    if(cache.has(key))cache.delete(key);
    cache.set(key,value);
    while(cache.size>MAX_COUNTRY_INDEX_CACHE_ENTRIES){
      const oldestKey=cache.keys().next().value;
      cache.delete(oldestKey);
      if(cache===occurrenceRowsCache)occurrenceRowsCacheEvictionCount++;
      else if(cache===siteExecutionRowsCache)siteExecutionRowsCacheEvictionCount++;
    }
    return value;
  }
  let mineSiteReferenceCacheYear=null;
  let engineDepositKeySource=null,engineDepositKeySourceLength=-1,engineDepositKeySet=new Set(),engineDepositKeyBuildCount=0;
  // ResourceMinistryEngine publishes its deposit array as a stable data snapshot. Build
  // the ID index once per snapshot instead of rescanning every deposit for every country.
  function engineDepositKeyIndex(e){
    const deposits=Array.isArray(e?.deposits)?e.deposits:[];
    if(engineDepositKeySource===deposits&&engineDepositKeySourceLength===deposits.length)return engineDepositKeySet;
    const next=new Set();
    for(const row of deposits){
      for(const key of [row?.id,row?.depositId,row?.mineId]){
        const value=String(key??'').trim();
        if(value)next.add(value);
      }
    }
    engineDepositKeySource=deposits;
    engineDepositKeySourceLength=deposits.length;
    engineDepositKeySet=next;
    engineDepositKeyBuildCount++;
    g.__OmegaResourceDepositKeyIndexDiagnostics={
      buildCount:engineDepositKeyBuildCount,depositCount:deposits.length,indexedIdCount:next.size
    };
    return engineDepositKeySet;
  }
  // Index by country only: the resource predicate remains in the original matcher,
  // so legacy rows with late or alternate resource overlays cannot be dropped.
  let canonicalSiteIndexSource=null,canonicalSiteIndexDirty=true;
  let canonicalSitesByCountry=new Map(),canonicalSiteMatchCache=new Map();
  let canonicalSiteIndexBuildCount=0;
  const knowledgeReferenceCountryIndexCache=new WeakMap();
  let knowledgeReferenceCountryIndexBuildCount=0,knowledgeReferenceCountryIndexRowCount=0;
  function knowledgeReferenceRowsByCountry(rows,countryId){
    if(!Array.isArray(rows)||!rows.length)return[];
    let cached=knowledgeReferenceCountryIndexCache.get(rows);
    if(!cached||cached.length!==rows.length){
      const byCountry=new Map();
      for(const row of rows){
        const country=canonical(row?.countryCode||row?.countryId||row?.country);
        if(!country)continue;
        let list=byCountry.get(country);if(!list){list=[];byCountry.set(country,list);}
        list.push(row);
      }
      cached={length:rows.length,byCountry};
      knowledgeReferenceCountryIndexCache.set(rows,cached);
      knowledgeReferenceCountryIndexBuildCount++;
      knowledgeReferenceCountryIndexRowCount+=rows.length;
    }
    return cached.byCountry.get(canonical(countryId))||[];
  }
  function invalidateCanonicalSiteIndexes(){
    canonicalSiteIndexDirty=true;
    canonicalSiteMatchCache.clear();
  }
  function canonicalSiteCandidates(countryId){
    const source=canonicalSiteCatalogMap||{};
    if(canonicalSiteIndexDirty||canonicalSiteIndexSource!==source){
      const next=new Map();
      for(const site of Object.values(source)){
        if(!String(site?.siteId||'').trim()||site?.map?.markerEligible===false||site?.runtime?.aliasOfSiteId||
           LEGACY_CANONICAL_ALIAS_IDS[String(site?.siteId||'')])continue;
        const country=canonical(site?.countryId||site?.identity?.countryIso3||'');
        if(!country)continue;
        let rows=next.get(country);if(!rows){rows=[];next.set(country,rows);}
        rows.push(site);
      }
      canonicalSitesByCountry=next;
      canonicalSiteIndexSource=source;
      canonicalSiteIndexBuildCount++;
      canonicalSiteIndexDirty=false;
      canonicalSiteMatchCache.clear();
    }
    return canonicalSitesByCountry.get(canonical(countryId))||[];
  }
  let engineDepositRowSource=null,engineDepositRowSourceLength=-1,engineDepositRowsByCountryName=new Map();
  function engineDepositRowIndex(e){
    const deposits=Array.isArray(e?.deposits)?e.deposits:[];
    if(engineDepositRowSource===deposits&&engineDepositRowSourceLength===deposits.length)return engineDepositRowsByCountryName;
    const next=new Map();
    for(const row of deposits){
      const key=id(row?.countryCode||row?.country||'')+'\\u0000'+String(row?.name||'').trim().toUpperCase();
      if(key&&!next.has(key))next.set(key,row);
    }
    engineDepositRowSource=deposits;
    engineDepositRowSourceLength=deposits.length;
    engineDepositRowsByCountryName=next;
    return engineDepositRowsByCountryName;
  }
  async function loadSimulationReserveData(){
    if(simulationReserveMap)return{status:'READY',count:Object.keys(simulationReserveMap).length,reused:true};
    if(simulationReservePromise)return simulationReservePromise;
    simulationReservePromise=(async()=>{
      try{
        const inline=g.OmegaResourceSiteReserveSimulationData||g.Omega?.ResourceSiteReserveSimulationData;
        let data=inline||null;
        if(!data){
          const shared=g.OmegaSharedJsonAssetLoader;
          if(shared&&typeof shared.load==='function'){
            data=await shared.load('resource_site_reserve_simulation_v1.json');
          }else{
            const res=await fetch('resource_site_reserve_simulation_v1.json',{cache:'no-store'});
            if(!res?.ok)throw new Error('RESOURCE_SITE_RESERVE_DATA_FETCH_FAILED');
            data=await res.json();
          }
        }
        const rows=Array.isArray(data?.records)?data.records:[];
        const map={};
        const quantityNormalizer=g.Omega?.ResourceQuantityNormalization||g.OmegaResourceQuantityNormalization;
        const normalizeReserveRow=row=>quantityNormalizer?.normalizeSiteQuantities?.(clone(row))||clone(row);
        for(const row of rows)if(row?.siteId)map[String(row.siteId)]=normalizeReserveRow(row);
        // This additive dataset fills only eligible site IDs absent from the authoritative
        // base reserve file. Every value is simulation-only and carries source-unit provenance.
        let quantityCompletionAdded=0,quantityCompletionRecordCount=0,quantityCompletionRejectedCount=0;
        try{
          const inlineCompletion=g.OmegaResourceSiteQuantityCompletionData||g.Omega?.ResourceSiteQuantityCompletionData;
          let completion=inlineCompletion||null;
          if(!completion){
            const completionResponse=await fetch('resource_site_quantity_completion_v1.json?v='+Date.now(),{cache:'no-store'});
            if(completionResponse?.ok)completion=await completionResponse.json();
          }
          const completionRows=Array.isArray(completion?.records)?completion.records:[];
          const completionIds=new Set(completionRows.map(row=>String(row?.siteId||'').trim()).filter(Boolean));
          const completionValid=completion?.datasetId==='OMEGA_RESOURCE_SITE_QUANTITY_COMPLETION_V1'&&
            Number(completion?.recordCount)===completionRows.length&&completionIds.size===completionRows.length;
          if(completionValid){
            quantityCompletionRecordCount=completionRows.length;
            for(const row of completionRows){
              const siteId=String(row?.siteId||'').trim();
              const country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
              const resourceId=String(row?.resourceId||row?.identity?.resourceTypeId||'').trim().toLowerCase();
              const reserve=row?.reserve;
              if(!siteId||!/^[A-Z]{3}$/.test(country)||!resourceId||!reserve||
                 String(reserve.status||'').toUpperCase()!=='SIMULATED'||!(Number(reserve.quantity)>0)||map[siteId])continue;
              // Validate declared source quantity/unit against its claimed canonical quantity.
              // A simulation-only label is not permission to turn an incompatible mass into gas volume.
              const provenance=reserve.quantityNormalization&&typeof reserve.quantityNormalization==='object'?reserve.quantityNormalization:{};
              const sourceUnit=String(provenance.sourceUnit||reserve.sourceUnit||'').trim();
              const sourceQuantity=n(provenance.sourceQuantity??reserve.sourceQuantity);
              let provenanceValid=true;
              if(sourceUnit&&sourceQuantity!==null&&typeof quantityNormalizer?.normalizeQuantity==='function'){
                const recomputed=quantityNormalizer.normalizeQuantity(resourceId,sourceQuantity,sourceUnit,{simulationOnly:true});
                const recomputedQuantity=n(recomputed?.quantity);
                if(recomputedQuantity===null||recomputedQuantity<=0||
                   Math.abs(recomputedQuantity-Number(reserve.quantity))>Math.max(1e-6,Math.abs(Number(reserve.quantity))*1e-8)){
                  provenanceValid=false;
                }
              }
              if(!provenanceValid){quantityCompletionRejectedCount++;continue;}
              const normalized=quantityNormalizer?.normalizeSiteRecord?.(clone(row))||
                quantityNormalizer?.normalizeSiteQuantities?.(clone(row))||clone(row);
              map[siteId]={
                ...normalized,quantityCompletionDatasetId:completion.datasetId,
                quantityCompletionSource:'resource_site_quantity_completion_v1.json'
              };
              quantityCompletionAdded++;
            }
            g.OmegaResourceSiteQuantityCompletionData=completion;
            g.OmegaResourceSiteQuantityCompletionReport={
              status:quantityCompletionRejectedCount?'DEGRADED':'READY',
              datasetId:completion.datasetId,recordsSeen:quantityCompletionRecordCount,
              recordsAdded:quantityCompletionAdded,recordsRejectedForUnitProvenance:quantityCompletionRejectedCount,
              authority:'SIMULATION_ONLY_SOURCE_UNIT_VALIDATED'
            };
            g.Omega=g.Omega||{};
            g.Omega.ResourceSiteQuantityCompletionData=completion;
            g.Omega.ResourceSiteQuantityCompletionReport=g.OmegaResourceSiteQuantityCompletionReport;
          }
        }catch(_){}
        const legacy=await loadLegacyGameplayExpansionRows();let legacyAdded=0;
        for(const row of (legacy.rows||[])){
          const siteId=String(row?.siteId||'');
          if(!siteId||row.runtime?.aliasOfSiteId||LEGACY_CANONICAL_ALIAS_IDS[siteId])continue;
          if(!map[siteId]&&row.reserve?.status==='SIMULATED'&&Number(row.reserve.quantity)>0){map[siteId]=normalizeReserveRow(row);legacyAdded++;}
        }
        let mineplayAdded=0;
        try{
          const inlineSupplement=g.OmegaResourceCountryMineplaySupplementData||g.Omega?.ResourceCountryMineplaySupplementData;
          let supplement=inlineSupplement||null;
          if(!supplement){
            const mineplayResponse=await fetch('resource_site_country_mineplay_batch_20261020_v1.json?v='+Date.now(),{cache:'no-store'});
            if(mineplayResponse?.ok)supplement=await mineplayResponse.json();
          }
          try{
            const extraResponse=await fetch('resource_site_country_mineplay_batch_20261024_v1.json?v='+Date.now(),{cache:'no-store'});
            const extra=extraResponse?.ok?await extraResponse.json():null;
            const criticalResponse=await fetch('resource_site_country_mineplay_critical_batch_20261024_v1.json?v='+Date.now(),{cache:'no-store'});
            const critical=criticalResponse?.ok?await criticalResponse.json():null;
            const merged=[
              ...(supplement?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(supplement.records)?supplement.records:[]),
              ...(extra?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(extra.records)?extra.records:[]),
              ...(critical?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(critical.records)?critical.records:[])
            ];
            if(merged.length){
              const unique=Array.from(new Map(merged.filter(row=>row?.siteId).map(row=>[String(row.siteId),row])).values());
              supplement={...(supplement||extra||critical),batchId:'COUNTRY_MINEPLAY_COMBINED_CRITICAL_MINERALS_20261024',recordCount:unique.length,countryCount:new Set(unique.map(row=>String(row?.countryId||row?.identity?.countryIso3||'').toUpperCase()).filter(Boolean)).size,records:unique};
            }
          }catch(_){}
          if(supplement?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&Array.isArray(supplement.records)){
            for(const row of supplement.records){
              const siteId=String(row?.siteId||'').trim(),country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
              const reserve=row?.reserve;
              if(!siteId||!/^[A-Z]{3}$/.test(country)||!reserve||String(reserve.status).toUpperCase()!=='SIMULATED'||!(Number(reserve.quantity)>0))continue;
              if(!map[siteId]){map[siteId]=normalizeReserveRow(row);mineplayAdded++;}
            }
            g.OmegaResourceCountryMineplaySupplementData=supplement;g.Omega=g.Omega||{};g.Omega.ResourceCountryMineplaySupplementData=supplement;
          }
        }catch(_){}
        simulationReserveMap=map;
        g.__OmegaResourceSiteReferenceCount=Object.keys(map).length;
        g.OmegaResourceSiteReserveSimulationData=data;
        g.Omega=g.Omega||{};
        g.Omega.ResourceSiteReserveSimulationData=data;
        // Do not let a reserve-only completion file mutate the long-standing physical-site
        // expansion counters. It enriches quantities, not the canonical site registry.
        const priorExpansion=g.OmegaResourceLegacyGameplayExpansion||g.Omega?.ResourceLegacyGameplayExpansion||{};
        g.OmegaResourceLegacyGameplayExpansion={
          ...priorExpansion,status:priorExpansion.status==='READY'?'READY':legacy.status,
          count:Math.max(Number(priorExpansion.count)||0,Number(legacy.count)||0),
          activeAdded:Number.isFinite(Number(priorExpansion.activeAdded))?Number(priorExpansion.activeAdded):legacyAdded,
          reserveRowsAdded:legacyAdded,loadedParts:legacy.loadedParts||priorExpansion.loadedParts||0
        };
        g.Omega.ResourceLegacyGameplayExpansion=g.OmegaResourceLegacyGameplayExpansion;
        return{status:'READY',count:Object.keys(map).length,baseSiteCount:Number(data?.siteCount)||rows.length,
          legacyAdded,mineplayAdded,quantityCompletionAdded,quantityCompletionRecordCount,quantityCompletionRejectedCount,legacyCandidateCount:legacy.count};
      }catch(e){
        simulationReserveMap={};
        return{status:'FAILED',count:0,reason:String(e?.message||e)};
      }finally{simulationReservePromise=null;}
    })();
    return simulationReservePromise;
  }
  function applyPlayerMineCommissionOverlay(row){
    if(!row||typeof row!=='object')return row;
    const siteId=String(row.siteId||'').trim(),country=canonical(row.countryId||row.identity?.countryIso3||'');
    if(!siteId||!/^[A-Z]{3}$/.test(country))return row;
    const assets=Array.isArray(state()?.resource?.[country]?.mineAssets)?state().resource[country].mineAssets:[];
    const asset=assets.filter(x=>String(x?.siteId||'')===siteId&&String(x?.status||'').toUpperCase()==='OPERATIONAL').slice(-1)[0];
    if(!asset)return row;
    const operation=row.operation||{},status=String(operation.realWorldStatus||operation.status||row.sourceSiteRecord?.realWorldStatus||row.sourceSiteRecord?.status||'UNOBSERVED');
    return{
      ...row,
      operation:{...operation,realWorldStatus:status,status:'SIMULATED_PLAYER_MINE_OPERATIONAL',operationalStatus:'PLAYER_COMMISSIONED',
        commercialExtraction:true,statusAuthority:'SIMULATED_PLAYER_MINE_ASSET_OVERRIDE',commissionedByProjectId:asset.buildProjectId||null},
      sourceSiteRecord:{...(row.sourceSiteRecord||{}),realWorldStatus:status,status:'SIMULATED_PLAYER_MINE_OPERATIONAL',commercialExtraction:true},
      runtime:{...(row.runtime||{}),playerMineAssetId:asset.mineId||asset.id||null,commissioningAuthority:'GAME_STATE_RESOURCE_MINE_ASSETS'}
    };
  }
  function onMineCommissioned(evt){
    const d=evt?.detail||{},p=d.payload||d;
    const country=canonical(p.countryId||d.countryId||''),siteId=String(p.siteId||'').trim();
    if(!/^[A-Z]{3}$/.test(country)||!siteId)return;
    const selectedCountryId=playerSimulationCountryId();
    if(!selectedCountryId){
      g.__OmegaLastMineCommissionBinding={countryId:country,siteId,status:'WAITING_FOR_PLAYER_COUNTRY',turn:turn()};
      return;
    }
    if(country!==selectedCountryId){
      g.__OmegaLastMineCommissionBinding={countryId:country,siteId,status:'IGNORED_FOREIGN_COUNTRY',reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',playerCountryId:selectedCountryId,turn:turn()};
      return;
    }
    const existing=canonicalSiteCatalogMap?.[siteId];
    if(existing&&canonical(existing.countryId||existing.identity?.countryIso3)===country){
      canonicalSiteCatalogMap[siteId]=normalizeSiteRecord(applyPlayerMineCommissionOverlay(existing));
       invalidateCanonicalSiteIndexes();
      const data=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData;
      if(Array.isArray(data?.sites)){
        const i=data.sites.findIndex(x=>String(x?.siteId||'')===siteId);
        if(i>=0)data.sites[i]=clone(canonicalSiteCatalogMap[siteId]);
      }
    }
    // Keep the exploration ledger aligned with the authoritative player mine-commission event.
    // This is a simulation operation state, not a claim that the real-world site is active.
    const resourceRow=state()?.resource?.[country];
    if(resourceRow&&String(p.status||'').toUpperCase()==='OPERATIONAL'&&p.mineId){
      resourceRow.commissionedSites=Array.isArray(resourceRow.commissionedSites)?resourceRow.commissionedSites:[];
      if(!resourceRow.commissionedSites.some(x=>String(x?.siteId||'')===siteId&&String(x?.status||'').toUpperCase()==='COMMISSIONED')){
        resourceRow.commissionedSites.push({siteId,resourceId:p.resourceId||existing?.identity?.resourceTypeId||null,
          mineId:p.mineId,projectId:p.projectId||null,status:'COMMISSIONED',commissionedTurn:turn(),
          authority:'SIMULATED_PLAYER_MINE_ASSET'});
        resourceRow.commissionedSites=resourceRow.commissionedSites.slice(-2048);
      }
    }
    try{mineSiteReferenceCache?.clear?.();siteExecutionRowsCache?.clear?.();siteExecutionRowsCacheTurn=-1;}catch(_){}
    let hydration=null;
    try{hydration=hydrateCountry(country);}catch(error){hydration={status:'FAILED',reason:String(error?.message||error)};}
    g.__OmegaLastMineCommissionBinding={countryId:country,siteId,status:'APPLIED_TO_RESOURCE_RUNTIME',hydrationStatus:hydration?.status||'NOT_CONFIRMED',turn:turn()};
  }

  async function loadCanonicalSiteCatalogData(){
    // Await the in-flight catalog promise before consulting the partially populated map.
    // The map is assigned before supplemental batch coverage is finalized; checking it first
    // can leak a premature READY report with no mineplayBatchCoverage to concurrent callers.
    if(canonicalSiteCatalogPromise)return canonicalSiteCatalogPromise;
    if(canonicalSiteCatalogMap&&canonicalSiteCatalogLoadReport)return canonicalSiteCatalogLoadReport;
    canonicalSiteCatalogPromise=(async()=>{
      try{
        const inline=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData;
        let data=inline||null;
        if(!data){
          const res=await fetch('resource_site_canonical_catalog_v1.json',{cache:'no-store'});
          if(!res?.ok)throw new Error('RESOURCE_SITE_CANONICAL_CATALOG_FETCH_FAILED');
          data=await res.json();
        }
        const baseRows=Array.isArray(data?.sites)?data.sites:[];
        // Canonical catalog is the single site-identity authority. The expansion file is a migration manifest only.
        let expansionRows=[];
        try{
          let expansion=g.OmegaResourceSiteCountryExpansionData||g.Omega?.ResourceSiteCountryExpansionData||null;
          if(!expansion){
            const er=await fetch('resource_site_country_expansion_v1.json',{cache:'no-store'});
            if(er?.ok)expansion=await er.json();
          }
          if(expansion&&expansion.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_EXPANSION_V1'&&Array.isArray(expansion.records)){
            expansionRows=expansion.records.filter(row=>{
              const id=String(row?.siteId||'').trim();
              const country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
              const lat=Number(row?.location?.coordinates?.lat),lng=Number(row?.location?.coordinates?.lng);
              return id&&/^[A-Z]{3}$/.test(country)&&Number.isFinite(lat)&&lat>=-90&&lat<=90&&Number.isFinite(lng)&&lng>=-180&&lng<=180;
            });
            g.OmegaResourceSiteCountryExpansionData=expansion;
            g.Omega=g.Omega||{};
            g.Omega.ResourceSiteCountryExpansionData=expansion;
          }
        }catch(_){ expansionRows=[]; }
        const ids=new Set(baseRows.map(row=>String(row?.siteId||'')));
        const acceptedExpansion=expansionRows.filter(row=>!ids.has(String(row.siteId))&&ids.add(String(row.siteId)));
        const legacy=await loadLegacyGameplayExpansionRows();
        const legacyRows=(legacy.rows||[]).filter(row=>{
          const siteId=String(row?.siteId||'').trim(),country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
          const lat=Number(row?.location?.coordinates?.lat),lng=Number(row?.location?.coordinates?.lng);
          return siteId&&!row.runtime?.aliasOfSiteId&&!LEGACY_CANONICAL_ALIAS_IDS[siteId]&&!ids.has(siteId)&&/^[A-Z]{3}$/.test(country)&&Number.isFinite(lat)&&lat>=-90&&lat<=90&&Number.isFinite(lng)&&lng>=-180&&lng<=180;
        });
        const acceptedLegacy=legacyRows.filter(row=>!ids.has(String(row.siteId))&&ids.add(String(row.siteId)));
        const legacyCanonicalRows=Number(data?.legacyGameplayExpansion?.candidateRecordCount)===65?baseRows.slice(-65):baseRows.filter(row=>row?.runtime?.identityAuthority==='LEGACY_SITE_GAMEPLAY_EXPANSION_WITH_SOURCE_LINEAGE');
        const legacyCanonicalPhysicalRows=legacyCanonicalRows.filter(row=>row?.map?.markerEligible!==false&&!row?.runtime?.aliasOfSiteId&&!LEGACY_CANONICAL_ALIAS_IDS[String(row?.siteId||'')]);
        let mineplayRows=[];
        const mineplayBatchCoverage={
          base:{file:'resource_site_country_mineplay_batch_20261020_v1.json',expectedRecordCount:44,recordCount:0,status:'MISSING'},
          expanded:{file:'resource_site_country_mineplay_batch_20261024_v1.json',expectedRecordCount:108,recordCount:0,status:'MISSING'},
          critical:{file:'resource_site_country_mineplay_critical_batch_20261024_v1.json',expectedRecordCount:58,recordCount:0,status:'MISSING'}
        };
        let mineplaySourceRecordCount=0,mineplayUniqueRecordCount=0;
        try{
          // These three batches are required production data, not optional map decoration.
          // A missing batch must make runtime initialization fail visibly rather than silently
          // publishing READY with only the historical 315-site catalog.
          const baseResponse=await fetch(mineplayBatchCoverage.base.file+'?v='+Date.now(),{cache:'no-store'});
          if(!baseResponse?.ok)throw new Error('RESOURCE_SITE_MINEPLAY_BATCH_20261020_FETCH_FAILED');
          const base=await baseResponse.json();
          mineplayBatchCoverage.base.recordCount=Array.isArray(base?.records)?base.records.length:0;
          mineplayBatchCoverage.base.status=
            base?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&
            mineplayBatchCoverage.base.recordCount===mineplayBatchCoverage.base.expectedRecordCount&&
            Number(base?.recordCount)===mineplayBatchCoverage.base.expectedRecordCount&&
            new Set((base.records||[]).map(row=>String(row?.siteId||'').trim()).filter(Boolean)).size===mineplayBatchCoverage.base.expectedRecordCount
              ?'READY':'INVALID';
          if(mineplayBatchCoverage.base.status!=='READY')throw new Error('RESOURCE_SITE_MINEPLAY_BATCH_20261020_INVALID');

          const extraResponse=await fetch(mineplayBatchCoverage.expanded.file+'?v='+Date.now(),{cache:'no-store'});
          if(!extraResponse?.ok)throw new Error('RESOURCE_SITE_MINEPLAY_BATCH_20261024_FETCH_FAILED');
          const extra=await extraResponse.json();
          mineplayBatchCoverage.expanded.recordCount=Array.isArray(extra?.records)?extra.records.length:0;
          mineplayBatchCoverage.expanded.status=
            extra?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&
            mineplayBatchCoverage.expanded.recordCount===mineplayBatchCoverage.expanded.expectedRecordCount&&
            Number(extra?.recordCount)===mineplayBatchCoverage.expanded.expectedRecordCount&&
            new Set((extra.records||[]).map(row=>String(row?.siteId||'').trim()).filter(Boolean)).size===mineplayBatchCoverage.expanded.expectedRecordCount
              ?'READY':'INVALID';
          if(mineplayBatchCoverage.expanded.status!=='READY')throw new Error('RESOURCE_SITE_MINEPLAY_BATCH_20261024_INVALID');

          const criticalResponse=await fetch(mineplayBatchCoverage.critical.file+'?v='+Date.now(),{cache:'no-store'});
          if(!criticalResponse?.ok)throw new Error('RESOURCE_SITE_MINEPLAY_CRITICAL_BATCH_20261024_FETCH_FAILED');
          const critical=await criticalResponse.json();
          mineplayBatchCoverage.critical.recordCount=Array.isArray(critical?.records)?critical.records.length:0;
          mineplayBatchCoverage.critical.status=
            critical?.datasetId==='OMEGA_RESOURCE_SITE_COUNTRY_MINEPLAY_BATCH_V1'&&
            mineplayBatchCoverage.critical.recordCount===mineplayBatchCoverage.critical.expectedRecordCount&&
            Number(critical?.recordCount)===mineplayBatchCoverage.critical.expectedRecordCount&&
            new Set((critical.records||[]).map(row=>String(row?.siteId||'').trim()).filter(Boolean)).size===mineplayBatchCoverage.critical.expectedRecordCount
              ?'READY':'INVALID';
          if(mineplayBatchCoverage.critical.status!=='READY')throw new Error('RESOURCE_SITE_MINEPLAY_CRITICAL_BATCH_20261024_INVALID');

          const merged=[...base.records,...extra.records,...critical.records];
          mineplaySourceRecordCount=merged.length;
          const unique=Array.from(new Map(merged.filter(row=>row?.siteId).map(row=>[String(row.siteId),row])).values());
          mineplayUniqueRecordCount=unique.length;
          const supplement={
            ...base,batchId:'COUNTRY_MINEPLAY_COMBINED_20261024',
            recordCount:unique.length,
            countryCount:new Set(unique.map(row=>String(row?.countryId||row?.identity?.countryIso3||'').toUpperCase()).filter(Boolean)).size,
            sourceBatchCoverage:clone(mineplayBatchCoverage),records:unique
          };
          const accepted=[];
          for(const row of supplement.records){
            const siteId=String(row?.siteId||'').trim(),country=String(row?.countryId||row?.identity?.countryIso3||'').trim().toUpperCase();
            const lat=n(row?.location?.coordinates?.lat),lng=n(row?.location?.coordinates?.lng);
            if(!siteId||!/^[A-Z]{3}$/.test(country)||lat===null||lat<-90||lat>90||lng===null||lng<-180||lng>180||
               row?.runtime?.aliasOfSiteId||row?.map?.markerEligible===false||ids.has(siteId))continue;
            const aliasTarget=LEGACY_CANONICAL_ALIAS_IDS[siteId]||null;
            const candidate=aliasTarget?{
              ...row,
              operation:{...(row.operation||{}),commercialExtraction:false},
              map:{...(row.map||{}),markerEligible:false,aliasOfSiteId:aliasTarget},
              runtime:{...(row.runtime||{}),aliasOfSiteId:aliasTarget}
            }:row;
            ids.add(siteId);accepted.push(candidate);
          }
          mineplayRows=accepted;
          g.OmegaResourceCountryMineplaySupplementData=supplement;
          g.Omega=g.Omega||{};
          g.Omega.ResourceCountryMineplaySupplementData=supplement;
        }catch(error){
          mineplayBatchCoverage.error=String(error?.message||error);
          mineplayRows=[];
        }
        const rows=baseRows.concat(acceptedExpansion,acceptedLegacy,mineplayRows);
        const normalizedRows=rows.map(row=>normalizeSiteRecord(applyPlayerMineCommissionOverlay(row)));
        const integrity=g.OmegaResourceSiteIntegrity||g.Omega?.ResourceSiteIntegrity;
        if(typeof integrity?.auditRegistry==='function'){
          const integrityReport=integrity.auditRegistry(normalizedRows,{aliasMap:LEGACY_CANONICAL_ALIAS_IDS});
          g.OmegaResourceSiteIntegrityReport=integrityReport;
          g.Omega=g.Omega||{};
          g.Omega.ResourceSiteIntegrityReport=integrityReport;
          if(integrityReport.status!=='PASS')throw new Error('OMEGA_RESOURCE_SITE_INTEGRITY_FAILED:'+JSON.stringify({siteCount:integrityReport.siteCount,errorCount:integrityReport.errorCount,errors:integrityReport.errors.slice(0,12)}));
        }
        const map={};
        for(const row of normalizedRows)if(row?.siteId)map[String(row.siteId)]=row;
        canonicalSiteCatalogMap=map;
         invalidateCanonicalSiteIndexes();
        // The resource runtime can ask for site references before the full canonical
        // catalog finishes loading. Invalidate those earlier profile-only caches so the
        // newly loaded legacy records produce their reserve/extraction occurrences too.
        try{mineSiteReferenceCache?.clear?.();}catch(_){}
        try{siteExecutionRowsCache?.clear?.();siteExecutionRowsCacheTurn=-1;}catch(_){}
        data.sites=normalizedRows;
        data.baseSiteCount=baseRows.length;
        data.expansionSiteCount=acceptedExpansion.length;
        data.mineplaySupplementSiteCount=mineplayRows.length;
        data.totalSiteCount=normalizedRows.length;
        data.mineplayBatchCoverage=clone(mineplayBatchCoverage);
        data.mineplaySourceRecordCount=mineplaySourceRecordCount;
        data.mineplayUniqueRecordCount=mineplayUniqueRecordCount;
        data.legacyLoadedParts=legacy.loadedParts||0;
        g.OmegaResourceSiteCanonicalCatalogData=data;
        g.Omega=g.Omega||{};
        g.Omega.ResourceSiteCanonicalCatalogData=data;
        const legacyAliasCount=legacy.rows.filter(row=>row?.runtime?.aliasOfSiteId||row?.map?.markerEligible===false||LEGACY_CANONICAL_ALIAS_IDS[String(row?.siteId||'')]).length;
        g.OmegaResourceLegacyGameplayExpansion={status:legacy.count>=115?'READY':legacy.status,count:Math.max(Number(legacy.count)||0,legacyCanonicalRows.length),activeAdded:acceptedLegacy.length+legacyCanonicalPhysicalRows.length,activeCanonical:legacyCanonicalPhysicalRows.length,canonicalCandidateCount:legacyCanonicalRows.length,aliasCount:legacyAliasCount,loadedParts:legacy.loadedParts||0};
        g.Omega=g.Omega||{};
        g.Omega.ResourceLegacyGameplayExpansion=g.OmegaResourceLegacyGameplayExpansion;
        canonicalSiteCatalogLoadReport={status:'READY',count:baseRows.length,siteCount:baseRows.length,totalSiteCount:rows.length,expansionSiteCount:acceptedExpansion.length,mineplaySupplementSiteCount:mineplayRows.length,mineplayBatchCoverage:clone(mineplayBatchCoverage),mineplaySourceRecordCount,mineplayUniqueRecordCount,legacyCandidateCount:Math.max(Number(legacy.count)||0,legacyCanonicalRows.length),legacyExpansionSiteCount:acceptedLegacy.length+legacyCanonicalPhysicalRows.length,legacyCanonicalCandidateCount:legacyCanonicalRows.length,legacyAliasCount,legacyLoadedParts:legacy.loadedParts||0};
        return canonicalSiteCatalogLoadReport;
      }catch(e){
        canonicalSiteCatalogMap={};
         invalidateCanonicalSiteIndexes();
        return{status:'FAILED',count:0,reason:String(e?.message||e)};
      }finally{canonicalSiteCatalogPromise=null;}
    })();
    return canonicalSiteCatalogPromise;
  }

  async function loadLosslessResourceReferenceData(){
    if(losslessReferenceMap)return{status:'READY',count:Object.keys(losslessReferenceMap).length,reused:true};
    if(losslessReferencePromise)return losslessReferencePromise;
    losslessReferencePromise=(async()=>{
      try{
        const inline=g.OmegaResourceLosslessReferenceData||g.Omega?.ResourceLosslessReferenceData;
        const map={};
        if(inline&&Array.isArray(inline.sites)){
          for(const row of inline.sites)if(row?.siteId)map[String(row.siteId)]=clone(row);
        }else{
          const manifestRes=await fetch('resource_site_reference_expanded_manifest.json',{cache:'no-store'});
          if(!manifestRes?.ok)throw new Error('RESOURCE_SITE_REFERENCE_MANIFEST_FETCH_FAILED');
          const manifest=await manifestRes.json();
          for(const part of (Array.isArray(manifest?.parts)?manifest.parts:[])){
            const file=String(part?.file||'').trim();
            if(!file)continue;
            const res=await fetch(file,{cache:'no-store'});
            if(!res?.ok)throw new Error('RESOURCE_SITE_REFERENCE_PART_FETCH_FAILED:'+file);
            const data=await res.json();
            for(const row of (Array.isArray(data?.sites)?data.sites:[]))if(row?.siteId)map[String(row.siteId)]=clone(row);
          }
        }
        losslessReferenceMap=map;
        g.OmegaResourceLosslessReferenceData={siteCount:Object.keys(map).length,sites:Object.values(map)};
        g.Omega=g.Omega||{};
        g.Omega.ResourceLosslessReferenceData=g.OmegaResourceLosslessReferenceData;
        return{status:'READY',count:Object.keys(map).length};
      }catch(e){losslessReferenceMap=null;return{status:'FAILED',count:0,reason:String(e?.message||e)};}
      finally{losslessReferencePromise=null;}
    })();
    return losslessReferencePromise;
  }
  function enrichMasterResourceResearch(site){
    const s=clone(site||{}),idKey=String(s.siteId||s.siteReferenceKey||s.id||'').trim();
    const row=masterResearchMap?.[idKey];
    if(!row)return s;
    s.masterResearch=clone(row.real||null);
    s.masterSimulation=clone(row.simulation||null);
    s.masterResearchSourceRecord=clone(row.sourceSiteRecord||null);
    s.masterResearchRegistryPath='resource_site_master_registry_v1.json';
    return s;
  }

  function enrichLosslessResourceReference(site){
    const s=clone(site||{}),idKey=String(s.siteId||s.siteReferenceKey||s.id||'').trim();
    const master=masterResearchMap?.[idKey];
    if(master){s.masterResearch=clone(master.real||null);s.masterSimulation=clone(master.simulation||null);s.masterResearchSourceRecord=clone(master.sourceSiteRecord||null);s.masterResearchRegistryPath='resource_site_master_registry_v1.json';}
    const row=losslessReferenceMap?.[idKey];
    if(!row)return s;
    s.resourceJsonReference=clone(row.sourceSiteRecord||null);
    s.resourceJsonReferenceSiteDataPackage=clone(row.siteDataPackage||null);
    s.resourceJsonReferencePath=row.sourcePath||null;
    s.resourceJsonReferenceFile=row.expandedReferenceFile||null;
    s.resourceJsonReferenceProvenance={
      authority:'RESOURCE_JSON_LOSSLESS_REFERENCE',
      sourceFiles:Array.isArray(row.sourceFiles)?clone(row.sourceFiles):['resources.json','resources_2.json'],
      sourcePath:row.sourcePath||null,
      expandedReferenceFile:row.expandedReferenceFile||null,
      expandedReferenceSiteIndex:Number.isInteger(row.expandedReferenceSiteIndex)?row.expandedReferenceSiteIndex:null
    };
    return s;
  }

  async function loadMasterResourceResearchData(){
    if(masterResearchMap)return{status:'READY',count:Object.keys(masterResearchMap).length,reused:true};
    if(masterResearchPromise)return masterResearchPromise;
    masterResearchPromise=(async()=>{
      try{
        const inline=g.OmegaResourceSiteMasterResearchData||g.Omega?.ResourceSiteMasterResearchData;
        let data=inline||null;
        if(!data){
          const res=await fetch('resource_site_master_registry_v1.json',{cache:'no-store'});
          if(!res?.ok)throw new Error('RESOURCE_SITE_MASTER_REGISTRY_FETCH_FAILED');
          data=await res.json();
        }
        const rows=Array.isArray(data?.sites)?data.sites:[];
        const map={};
        for(const row of rows)if(row?.siteId)map[String(row.siteId)]=clone(row);
        if(rows.length!==250)throw new Error('RESOURCE_SITE_MASTER_REGISTRY_INCOMPLETE:'+rows.length);
        masterResearchMap=map;
        g.OmegaResourceSiteMasterResearchData=data;
        g.Omega=g.Omega||{};
        g.Omega.ResourceSiteMasterResearchData=data;
        return{status:'READY',count:rows.length};
      }catch(e){masterResearchMap=null;return{status:'FAILED',count:0,reason:String(e?.message||e)}}
      finally{masterResearchPromise=null;}
    })();
    return masterResearchPromise;
  }

  async function loadResearchEvidenceData(){
    if(researchEvidenceMap)return{status:'READY',count:Object.keys(researchEvidenceMap).length,reused:true};
    if(researchEvidencePromise)return researchEvidencePromise;
    researchEvidencePromise=(async()=>{
      try{
        const inline=g.OmegaResourceSiteResearchEvidenceData||g.Omega?.ResourceSiteResearchEvidenceData;
        let data=inline||null;
        if(!data){const res=await fetch('resource_site_research_evidence_v1.json',{cache:'no-store'});if(!res?.ok)throw new Error('RESOURCE_SITE_RESEARCH_EVIDENCE_FETCH_FAILED');data=await res.json();}
        const rows=Array.isArray(data?.records)?data.records:[],map={};for(const row of rows)if(row?.siteId)map[String(row.siteId)]=clone(row);
        researchEvidenceMap=map;g.OmegaResourceSiteResearchEvidenceData=data;g.Omega=g.Omega||{};g.Omega.ResourceSiteResearchEvidenceData=data;
        return{status:'READY',count:rows.length};
      }catch(e){researchEvidenceMap=null;return{status:'FAILED',count:0,reason:String(e?.message||e)}}
      finally{researchEvidencePromise=null;}
    })();
    return researchEvidencePromise;
  }
  function enrichResearchEvidence(site){
    const s=clone(site||{}),keys=[s.siteReferenceKey,s.id,s.siteId,s.rawSiteReference?.id].filter(Boolean).map(String);
    let row=null;for(const key of keys){if(researchEvidenceMap?.[key]){row=researchEvidenceMap[key];break;}}
    if(!row){const wanted=canonical(s.countryId||s.countryCode||s.country||'');const name=String(s.siteName||s.name||s.mineName||s.depositName||'').trim().toLowerCase();row=Object.values(researchEvidenceMap||{}).find(x=>canonical(x?.countryId||'')===wanted&&String(x?.siteName||x?.name||'').trim().toLowerCase()===name)||null;}
    if(!row)return s;
    const facts=clone(row.facts||{});
    s.researchEvidence=clone(row.evidence||[]);
    s.researchFacts=facts;
    s.researchEvidenceDataset='resource_site_research_evidence_v1.json';
    s.researchEvidenceAuthority='SITE_SPECIFIC_WEB_RESEARCH';
    const evidenceYear=Math.max(...(row.evidence||[]).map(x=>Number(String(x?.accessed||'').slice(0,4))).filter(Number.isFinite),simulationYear());
    const put=(k,v)=>{if(v===undefined||v===null||v==='')return;if(s[k]===undefined||s[k]===null||s[k]===''||s[k]==='UNOBSERVED')s[k]=clone(v);};
    // Stable physical identity can be used immediately; time-sensitive control/status is gated by evidence year.
    put('extractionMethod',facts.extractionMethod);
    if(facts.owner&&simulationYear()>=evidenceYear)put('owner',facts.owner);
    if(facts.operator&&simulationYear()>=evidenceYear)put('operator',facts.operator);
    if(facts.status&&simulationYear()>=evidenceYear)put('status',facts.status);
    if(facts.resourceClassification)s.resourceClassification=clone(facts.resourceClassification);
    if(facts.infrastructure)s.infrastructure={...(s.infrastructure||{}),...clone(facts.infrastructure)};
    if(facts.processingDependency)s.processingDependency=clone(facts.processingDependency);
    if(facts.processing)s.processing={...(s.processing||{}),...clone(facts.processing)};
    if(facts.minePlan)s.minePlan=clone(facts.minePlan);
    if(facts.economics)s.economics=clone(facts.economics);
    if(facts.siteContext)s.siteContext={...(s.siteContext||{}),...clone(facts.siteContext)};
    if(facts.depositContext)s.depositContext=clone(facts.depositContext);
    if(facts.currentAgreement)s.currentAgreement=clone(facts.currentAgreement);
    // Quantitative facts carry their own year when available. Only measurements effective by the game year are promoted.
    if(facts.quantitativeProfile){
      const qp={...(s.quantitativeProfile||{})};
      for(const [k,v] of Object.entries(facts.quantitativeProfile)){
        const vy=Number(v?.year);
        if(!Number.isFinite(vy)||vy<=simulationYear())qp[k]=clone(v);
      }
      s.quantitativeProfile=qp;
    }
    s.researchEffectiveYear=evidenceYear;
    s.researchEffectiveForSimulationYear=simulationYear()>=evidenceYear;
    return s;
  }

  function enrichSimulationReserve(site){
    const s=clone(site||{});
    const candidates=[s.siteReferenceKey,s.id,s.siteId,s.rawSiteReference?.id].filter(Boolean).map(String);
    let row=null;
    for(const key of candidates){if(simulationReserveMap?.[key]){row=simulationReserveMap[key];break;}}
    if(!row){
      const country=canonical(s.countryCode||s.countryId||s.country||'');
      const name=String(s.siteName||s.name||s.mineName||s.depositName||'').trim().toLowerCase();
      row=Object.values(simulationReserveMap||{}).find(x=>canonical(x?.countryId||'')===country&&String(x?.siteName||'').trim().toLowerCase()===name)||null;
    }
    if(row?.reserve?.status==='SIMULATED'&&row.reserve.quantity>0){
      s.simulationReserveQuantity=Number(row.reserve.quantity);
      s.simulationReserveUnit=row.reserve.unit||null;
      s.simulationReserveRecordId=row.siteId;
      s.simulationReserveAuthority='SCENARIO_SIMULATION_DATA';
      const reserveProvenance=row.provenance&&typeof row.provenance==='object'?row.provenance:{};
      const annualOutputBasis=n(reserveProvenance.annualOutputBasis);
      const annualOutputSourceUnit=String(reserveProvenance.annualOutputUnit||'').trim();
      const quantityNormalizer=g.Omega?.ResourceQuantityNormalization||g.OmegaResourceQuantityNormalization;
      const normalizedAnnualOutput=annualOutputBasis!==null&&annualOutputBasis>0&&annualOutputSourceUnit&&
        typeof quantityNormalizer?.normalizeQuantity==='function'
          ?quantityNormalizer.normalizeQuantity(rid(s.resourceId||s.resourceTypeId||s.resId||row.resourceId),
            annualOutputBasis,annualOutputSourceUnit,{simulationOnly:true}):null;
      const normalizedAnnualQuantity=n(normalizedAnnualOutput?.quantity);
      const annualUnit=String(normalizedAnnualOutput?.unit||'').trim();
      // Scenario reserve and annual output must reach the same canonical commodity unit.
      // Do not infer a daily rate from un-normalized or dimensionally incompatible source figures.
      if(normalizedAnnualQuantity!==null&&normalizedAnnualQuantity>0&&annualUnit&&annualUnit===String(s.simulationReserveUnit||'')){
        s.simulationAnnualOutputSourceQuantity=annualOutputBasis;
        s.simulationAnnualOutputSourceUnit=annualOutputSourceUnit;
        s.simulationAnnualOutputQuantity=normalizedAnnualQuantity;
        s.simulationAnnualOutputUnit=annualUnit;
        s.simulationAnnualProductionRatePerDay=Number((normalizedAnnualQuantity/365).toFixed(9));
        s.simulationAnnualProductionRateUnit=annualUnit;
        s.simulationAnnualProductionAuthority='SCENARIO_ANNUAL_OUTPUT_BASIS_NORMALIZED_PER_DAY';
        s.simulationAnnualOutputNormalization=clone(normalizedAnnualOutput);
        s.simulationTargetGameplayLifeYears=n(reserveProvenance.targetGameplayLifeYears);
      }
      const legacyOperation=s.operation||s.rawSiteReference?.operation||{};
      const legacyRuntime=s.runtime||s.rawSiteReference?.runtime||{};
      const legacyMap=s.map||s.rawSiteReference?.map||{};
      const legacyScenarioEligible=legacyOperation.commercialExtraction===true&&!legacyRuntime.aliasOfSiteId&&legacyMap.markerEligible!==false;
      const reserveRowEligible=row.commercialExtraction===true;
      s.commercialExtraction=legacyScenarioEligible||reserveRowEligible;
      s.simulationCommercialExtraction=legacyScenarioEligible||reserveRowEligible;
      s.simulationReserveSourceDataset='resource_site_reserve_simulation_v1.json';
      const resourceId=rid(s.resourceId||s.resourceTypeId||s.resId||row.resourceId);
      const petroleum=resourceId==='crude_oil'||resourceId==='natural_gas';
      s.researchPolicyDataset='OMEGA_RESOURCE_RESEARCH_POLICY_V1';
      s.researchFramework=petroleum?'SPE_PRMS_2018':'CRIRSCO_STYLE';
      s.classificationState='SIMULATION_ONLY_NO_PUBLIC_RESERVE_CLASSIFICATION';
      s.declinePolicy=petroleum?'FIELD_SPECIFIC_DECLINE':'SITE_ENGINEERING_CAPACITY_DEPLETION';
      s.universalDeclineRateAllowed=false;
      s.calibrationPolicy='USGS_MCS_2026_COMMODITY_LEVEL_VALIDATION';
    }
    return s;
  }
  const registry=()=>g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||g.Omega?.CanonicalIdentity||null;
  const canonical=v=>{
    const raw=String(v??'').trim(),u=raw.toUpperCase(),e=engine(),profiles=e?.countryProfiles&&typeof e.countryProfiles==='object'?e.countryProfiles:{};
    if(profiles[u]){
      const identity=profiles[u]?.identity||profiles[u]||{};
      return id(identity.iso3||identity.countryId||u);
    }
    const direct=Object.entries(profiles).find(function(entry){
      const key=String(entry[0]).toUpperCase(),p=entry[1]||{},i=p.identity||p;
      return key===u||String(i.countryId||'').toUpperCase()===u||String(i.iso3||'').toUpperCase()===u;
    });
    if(direct){
      const identity=direct[1]?.identity||direct[1]||{};
      return id(identity.iso3||identity.countryId||direct[0]);
    }
    const nameNorm=raw.normalize?.('NFKC').trim().toLowerCase();
    if(nameNorm){
      const matches=Object.entries(profiles).filter(function(entry){
        const p=entry[1]||{},i=p.identity||p;
        return [i.name,i.countryName,i.officialName,i.shortName,i.displayName].filter(Boolean).some(function(x){return String(x).normalize?.('NFKC').trim().toLowerCase()===nameNorm;});
      });
      if(matches.length===1)return String(matches[0][0]).toUpperCase();
    }
    try{
      const r=registry()?.resolveCountry?.(v);
      if(r?.id){
        const source=r.raw?.raw||r.raw?.datasets?.['countries.json']||r.raw;
        const resolved=id(source?.iso3||source?.iso3Code||source?.countryCode||source?.countryId||r.id);
        const byResolved=Object.entries(profiles).find(function(entry){
          const i=entry[1]?.identity||entry[1]||{};
          return String(entry[0]).toUpperCase()===resolved||String(i.countryId||'').toUpperCase()===resolved||String(i.iso3||'').toUpperCase()===resolved;
        });
        if(byResolved)return String(byResolved[0]).toUpperCase();
        const byIso2=Object.entries(profiles).filter(function(entry){return String((entry[1]?.identity||entry[1]||{}).iso2||'').toUpperCase()===resolved;});
        if(byIso2.length===1)return String(byIso2[0][0]).toUpperCase();
      }
    }catch(_){}
    return u;
  };
  const interop=()=>g.Omega?.MinistryInteroperability||g.OmegaMinistryInteroperability||null;
  const boundary=()=>g.Omega?.ResourceCountryBoundaryGuard||g.OmegaResourceCountryBoundaryGuard||null;
  const turn=()=>n(state()?.simulation?.turn??state()?.turn??state()?.simulationTurn??g.Omega?.Simulation?.clock?.turn)??0;
  function playerSimulationCountryId(){
    const sim=g.Omega?.Simulation,root=state()||{};
    const session=root.simulation?.session||sim?.world?.state?.simulation?.session||{};
    let direct=null;
    try{if(typeof sim?.getPlayerCountryId==='function')direct=sim.getPlayerCountryId();}catch(_){}
    const candidates=[session.playerCountryId,direct,root.simulation?.playerCountryId,root.playerCountryId,root.playerCountryCode,
      g.Game?.playerCountryId,g.Game?.playerCountryCode,g.Game?.playerCountry,g.OMEGA_PLAYER_COUNTRY_ID];
    for(const value of candidates){
      const raw=value&&typeof value==='object'?(value.iso3||value.iso3Code||value.countryCode||value.countryId||value.code||value.id):value;
      const cid=canonical(raw);
      if(cid&&/^[A-Z]{3}$/.test(cid)&&cid!=='GLOBAL'&&cid!=='WORLD')return cid;
    }
    return null;
  }
  const engine=()=>g.ResourceMinistryEngine||null;
  function countries(){
    if(Array.isArray(countryListCache))return countryListCache.slice();
    const out=new Set(),authoritative=new Set(),allowedExtras=new Set();
    try{
      const e=engine(),profiles=e?.countryProfiles&&typeof e.countryProfiles==='object'?e.countryProfiles:{};
      Object.entries(profiles).forEach(function(entry){
        const key=entry[0],profile=entry[1]||{},identity=profile.identity||profile;
        const c=canonical(identity.iso3||identity.countryCode||identity.country_code||key);
        if(c){out.add(c);authoritative.add(c);}
      });
      const deposits=Array.isArray(e?.deposits)?e.deposits:[];
      deposits.forEach(function(row){
        const c=canonical(row?.countryCode||row?.countryIso3||row?.countryId||row?.iso3||row?.country||'');
        if(c){allowedExtras.add(c);out.add(c);}
      });
    }catch(_){}
    try{
      const exportRows=registry()?.exportData?.().countries||[];
      if(Array.isArray(exportRows))exportRows.forEach(function(x){
        const c=canonical(x?.id||x?.iso3||x?.iso2||x?.countryCode||x);
        if(c)out.add(c);
      });
    }catch(_){}
    try{
      Object.keys(state()?.resource||{}).forEach(function(x){const c=canonical(x);if(c&&(authoritative.has(c)||allowedExtras.has(c)))out.add(c);});
    }catch(_){}
    countryListCache=[...out].filter(function(c){return authoritative.has(c)||allowedExtras.has(c);}).sort();
    return countryListCache.slice();
  }
  function countryState(c){
    const cid=canonical(c),s=state();if(!s.resource)s.resource={};if(!s.resource[cid])s.resource[cid]={};
    return s.resource[cid];
  }
  function dispatch(type,c,payload){
    const m=interop();if(!m?.dispatchCommand)return{status:'UNAVAILABLE',reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    try{return m.dispatchCommand('resource',type,canonical(c),payload,{turn:turn(),commandType:type,correlationId:payload?.correlationId||payload?.extractionId||null});}
    catch(e){return{status:'FAILED',reason:String(e?.message||e)};}
  }
  function emit(type,c,payload={},commandId=null){
    const m=interop();if(!m?.emitEvent)return null;
    try{return m.emitEvent(type,canonical(c),'resource',{countryId:canonical(c),...clone(payload)},{turn:turn(),causationId:commandId,correlationId:payload?.correlationId||payload?.extractionId||null});}
    catch(_){return null;}
  }
  function profile(c){
    const cid=canonical(c);
    if(profileCache.has(cid))return profileCache.get(cid);
    const e=engine(),value=e?.countryProfiles?.[cid]||e?.countryProfiles?.[Object.keys(e?.countryProfiles||{}).find(k=>id(k)===cid)]||null;
    profileCache.set(cid,value||null);
    return value||null;
  }
  function buildKnowledge(){
    const e=engine();if(!e?.isReady)return null;
    const profiles=e.countryProfiles&&typeof e.countryProfiles==='object'?e.countryProfiles:{};
    const profileList=Object.values(profiles);
    const countriesRaw=profileList.map(p=>clone(p?.identity||p)).filter(Boolean).map(p=>{
      const x=clone(p);if(!x.iso3)x.iso3=x.countryId||x.isoCode||null;if(!x.id)x.id=x.iso3;return x;
    });
    const refs=Array.isArray(e.deposits)?e.deposits.slice():[];
    for(const [profileKey,p] of Object.entries(profiles)){
      const identity=p?.identity||p||{};
      const countryId=canonical(identity.countryId||identity.iso3||profileKey);
      const sites=p?.resource_infrastructure_context?.mineSites||p?.infrastructure_context?.mineSites||[];
      if(!Array.isArray(sites))continue;
      sites.forEach((site,index)=>{
        const name=typeof site==='string'?site:String(site?.name||site?.siteName||site?.mineName||site?.depositName||('MINE_SITE_'+index)).trim();
        if(!name)return;
        const sourceSiteId=String(
          site&&typeof site==='object'
            ? (site.siteId||site.id||site.resourceInstanceId||site.instanceId||site.depositId||site.mineId||'')
            : ''
        ).trim();
        const stableSiteId=sourceSiteId||('SITE_REF_'+countryId+'_'+String(index+1).padStart(3,'0'));
        refs.push({
          ...(site&&typeof site==='object'?clone(site):{}),
          id:stableSiteId,
          siteId:sourceSiteId||stableSiteId,
          name,
          countryCode:countryId,
          country:identity.name||countryId,
          metadata:{
            ...(site&&typeof site==='object'&&site.metadata&&typeof site.metadata==='object'?clone(site.metadata):{}),
            subType:'mineSites',
            referenceIdentity:'SOURCE_RESOURCE_SITE_ID'
          },
          sourceAuthority:'RESOURCE_JSON',
          sourceDatasetId:'resources.json.countryProfiles',
          sourceProfileKey:String(profileKey),
          sourcePath:'GSRSK_Master_CountryProfiles_v14.countryProfiles.'+String(profileKey)+'.resource_infrastructure_context.mineSites['+index+']',
          sourceIdentity:{
            siteId:stableSiteId,
            countryId:countryId,
            resourceId:site&&typeof site==='object'?(site.resourceId||site.resourceTypeId||site.resourceTypeKey||null):null,
            siteType:site&&typeof site==='object'?(site.siteType||null):null,
            sourceRecordPresent:!!(site&&typeof site==='object')
          }
        });
      });
    }
    const dedup=new Map();
    refs.forEach(ref=>{
      const key=String(ref?.id||'').trim().toUpperCase();
      if(key)dedup.set(key,ref);
    });
    return{
      sovereignEntities:{countries:countriesRaw,resourceTypes:clone(e.resourceTypes||[])},
      refCatalog:{allReferences:[...dedup.values()]}
    };
  }
  function prepareCompileContext(){
    try{g.Omega?.ResourceProductionModelV2?.patch?.();}catch(_){}
    const p4=g.GSRSK_Part04||g.GSRSK_ResourceIdentityEngine;
    const p5=g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine;
    const knowledge=buildKnowledge();
    if(!knowledge||!p4?.compileIdentities||!p5?.compileReserves)return{status:'WAITING_DEPENDENCIES'};
    return{status:'READY',p4,p5,knowledge};
  }
  function compileIdentityStage(context){
    const identityResult=context.p4.compileIdentities(context.knowledge,null,null);
    if(!identityResult?.registry)return{status:'FAILED',reason:'RESOURCE_IDENTITY_COMPILATION_FAILED',detail:clone(identityResult)};
    const identityRegistry=g.OmegaResourceProductionModelV2?.normalizeIdentityRegistry?.(identityResult.registry)||identityResult.registry;
    return{status:'READY',identityResult,identityRegistry,p5:context.p5,knowledge:context.knowledge};
  }
  function compileReserveStage(context){
    const reserveResult=context.p5.compileReserves(context.identityRegistry,null,context.knowledge,{});
    if(!reserveResult?.registry)return{status:'FAILED',reason:'RESOURCE_RESERVE_COMPILATION_FAILED',detail:clone(reserveResult)};
    g.__OmegaResourceIdentityRegistry=context.identityRegistry;
    g.__OmegaResourceReserveRegistry=reserveResult.registry;
    g.__OmegaResourceKnowledgeModel=context.knowledge;
    return{status:'READY',identity:context.identityResult,reserve:reserveResult};
  }
  function compile(){
    const prepared=prepareCompileContext();
    if(prepared.status!=='READY')return prepared;
    const identity=compileIdentityStage(prepared);
    if(identity.status!=='READY')return identity;
    return compileReserveStage(identity);
  }
  async function compileCooperatively(){
    const prepared=prepareCompileContext();
    if(prepared.status!=='READY')return prepared;
    await yieldResourceInitializationToUi();
    const identity=compileIdentityStage(prepared);
    if(identity.status!=='READY')return identity;
    await yieldResourceInitializationToUi();
    return compileReserveStage(identity);
  }
  function applyPersistedReserveStates(){
    const r=g.__OmegaResourceReserveRegistry;if(!r?.getReserveState)return;
    for(const c of countries()){
      const saved=state()?.resource?.[c]?.mineStates||{};
      for(const [occKey,row] of Object.entries(saved)){
        try{
          const current=r.getReserveState(occKey);if(!current||!row)continue;
          const next=new (g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine).ReserveState({...clone(row),occurrenceKey:occKey});
          r.registerReserveState(next);
        }catch(_){}
      }
    }
  }
  function mineSiteReferenceRows(c){
    const wanted=canonical(c);
    const currentYear=simulationYear();
    if(mineSiteReferenceCacheYear!==currentYear){
      mineSiteReferenceCache.clear();
      occurrenceRowsCache.clear();occurrenceRowsCacheTurn=null;
      siteExecutionRowsCache.clear();
      mineSiteReferenceCacheYear=currentYear;
    }
    const cached=mineSiteReferenceCache.get(wanted);
    if(cached)return cached;
    const reg=g.__OmegaResourceIdentityRegistry;
    let rows=[];
    try{
      const primary=reg?.getMineSiteReferencesByCountry?.(wanted)||[];
      if(Array.isArray(primary)&&primary.length)rows=primary.map(enrichSimulationReserve).map(enrichResearchEvidence);
    }catch(_){}
    if(!rows.length){
      const refs=g.__OmegaResourceKnowledgeModel?.refCatalog?.allReferences;
      if(Array.isArray(refs))rows=knowledgeReferenceRowsByCountry(refs,wanted).map(enrichSimulationReserve).map(enrichResearchEvidence);
    }
    // The canonical catalog remains the identity authority. Additive legacy gameplay
    // rows are accepted only after identity, country and coordinate checks in the loader.
    // Existing canonical rows are preserved and alias candidates are excluded, so each
    // distinct legacy physical asset gets at most one additional site-reference row.
    const profileRows=rows.map(enrichLosslessResourceReference);
    const tokens=value=>new Set(String(value||'').toLowerCase().normalize('NFKC').replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(x=>x.length>2&&!['site','mine','area','zone','facility','quarry','sites'].includes(x)));
    const similarity=(a,b)=>{
      const A=tokens(a),B=tokens(b);if(!A.size||!B.size)return 0;
      let common=0;for(const x of A)if(B.has(x))common++;
      return common/Math.max(A.size,B.size);
    };
    const catalogSites=canonicalSiteCandidates(wanted);
    const usedProfile=new Set(),canonicalRows=[];
    for(const site of catalogSites){
      const siteId=String(site?.siteId||'').trim(),siteName=String(site?.siteName||'').trim(),identity=site?.identity||{};
      if(!siteId||!siteName)continue;
      let best=null,bestScore=0;
      for(let i=0;i<profileRows.length;i++){
        if(usedProfile.has(i))continue;
        const candidate=profileRows[i];
        const candidateId=String(candidate?.siteId||candidate?.rawSiteReference?.siteId||'').trim();
        const candidateName=String(candidate?.siteName||candidate?.name||'').trim();
        const candidateResource=rid(candidate?.resourceId||candidate?.resourceTypeId||candidate?.rawSiteReference?.resourceId);
        const catalogResource=rid(identity?.resourceTypeId);
        let score=0;
        if(candidateId&&candidateId===siteId)score=100;
        else if(candidateName&&candidateName.toLowerCase()===siteName.toLowerCase())score=90;
        else if(candidateResource&&catalogResource&&candidateResource===catalogResource){
          score=similarity(candidateName,siteName);
          if(score<0.34)continue;
          score+=0.01;
        }else continue;
        if(score>bestScore){bestScore=score;best={index:i,row:candidate};}
      }
      if(best)usedProfile.add(best.index);
      const location=site.location||{},ownership=site.ownership||{},operation=site.operation||{};
      const q=site.quantitative||{},qReserve=q.reserve||site.reserve||{},qProduction=q.production||{},qGrade=q.grade||{},qPurity=q.purity||{},qRecovery=q.recovery||{},qCapacity=q.capacity||{},sim=site.simulation||{};
      const gasResource=rid(identity?.resourceTypeId)==='natural_gas',runtimeDivisor=gasResource?1000:1;
      const runtimeReserveQuantity=n(qReserve.quantity);
      const runtimeReserveUnit=qReserve.unit||null;
      const runtimeRate=n(qProduction.rate)===null?null:n(qProduction.rate)/runtimeDivisor;
      const runtimeNominal=n(qCapacity.nominal)===null?null:n(qCapacity.nominal)/runtimeDivisor;
      const runtimeMinimum=n(qCapacity.minimum)===null?null:n(qCapacity.minimum)/runtimeDivisor;
      const runtimeMaximum=n(qCapacity.maximum)===null?null:n(qCapacity.maximum)/runtimeDivisor;
      const runtimeRecovery=n(qRecovery.value)===null?null:n(qRecovery.value)/100;
      const runtimeProductionModel={
        nominalCapacity:runtimeNominal,minimumCapacity:runtimeMinimum,maximumCapacity:runtimeMaximum,
        productionRate:runtimeRate,dailyRate:runtimeRate,activeRate:runtimeRate,
        annualProduction:qProduction.annual==null?null:{value:qProduction.annual,unit:qProduction.annualUnit||null},
        utilization:n(sim.utilization),recovery:runtimeRecovery,
        decline:0.005+(Number(site.naturalRisk?.geological)||35)/10000,
        maintenance:0.02+(Number(site.naturalRisk?.environmental)||35)/10000,
        rateUnit:gasResource?'BCF_PER_DAY':qProduction.unit||null,unit:runtimeReserveUnit,
        authority:'SIMULATED',stateAuthority:'SIMULATED',dataStatus:'SIMULATED',productionAuthority:'SIMULATED'
      };
      const profile=best?.row||{};
      const rawSite={
        ...clone(profile?.rawSiteReference||profile||{}),
        ...clone(site),
        siteId,siteReferenceKey:siteId,siteName,name:siteName,
        countryId:wanted,countryCode:wanted,
        resourceId:identity.resourceTypeId||profile?.resourceId||null,
        resourceTypeId:identity.resourceTypeId||profile?.resourceTypeId||null,
        siteType:identity.siteType||profile?.siteType||null,
        status:operation.status||profile?.status||'ACTIVE_SITE_REFERENCE',commercialExtraction:operation.commercialExtraction!==false&&String(operation.status||'').toUpperCase()!=='NOT_APPLICABLE',
        owner:ownership.owner||profile?.owner||null,operator:ownership.operator||profile?.operator||null,
        lat:location.coordinates?.lat??profile?.lat??null,lon:location.coordinates?.lng??profile?.lon??null,
        quantitative:clone(q),simulation:clone(sim),quantitativeProvenance:clone(q.quantitativeProvenance||{}),
        quantitativeProfile:{grade:clone(qGrade),purity:clone(qPurity),production:{rate:runtimeRate,annual:qProduction.annual,nominalCapacity:runtimeNominal,minimumCapacity:runtimeMinimum,maximumCapacity:runtimeMaximum}},
        simulationReserveQuantity:runtimeReserveQuantity,simulationReserveUnit:runtimeReserveUnit,
        reserveQuantity:runtimeReserveQuantity,unit:runtimeReserveUnit,
        productionRate:runtimeRate,dailyRate:runtimeRate,annualProduction:runtimeProductionModel.annualProduction,
        nominalCapacity:runtimeNominal,minimumCapacity:runtimeMinimum,maximumCapacity:runtimeMaximum,
        productionModel:runtimeProductionModel,capacity:runtimeProductionModel,
        grade:qGrade.value??null,purity:qPurity.value??null,recoveryRate:runtimeRecovery,
        throughputRate:n(q.throughput?.value),
        sourceAuthority:'SIMULATED',sourceDatasetId:'OMEGA_LEGACY_GAMEPLAY_EXPANSION',
        sourcePath:site.sourceReference?.sourcePath||'resource_site_legacy_gameplay_expansion_v1',
        sourceProfileReferenceKey:profile?.siteReferenceKey||null
      };
      const resourceAsset=g.GSRSK_Part04?.normalizeUnifiedAsset?.({
        ...rawSite,assetType:'MINE_SITE',assetId:siteId,siteReferenceKey:siteId,siteName,countryId:wanted,countryCode:wanted,
        sourceAuthority:'RESOURCE_JSON',sourceDatasetId:'resource_site_canonical_catalog_v1.json',
        extractionExecutable:false
      })||rawSite;
      canonicalRows.push({
        siteReferenceKey:siteId,siteId,countryId:wanted,countryCode:wanted,commercialExtraction:operation.commercialExtraction!==false&&String(operation.status||'').toUpperCase()!=='NOT_APPLICABLE',
        countryId:wanted,countryCode:wanted,resourceId:identity.resourceTypeId||profile?.resourceId||null,
        resourceTypeId:identity.resourceTypeId||profile?.resourceTypeId||null,resourceTypeKey:identity.resourceTypeId||profile?.resourceTypeKey||null,
        profileKey:'CANONICAL_SITE_CATALOG',
        siteName,status:'ACTIVE_SITE_REFERENCE',activationState:'ACTIVE_REFERENCE',extractionExecutable:false,
        quantitativeExtractionDataAvailable:resourceAsset.quantitativeExtractionDataAvailable===true,
        sourceAuthority:rawSite.sourceAuthority||'RESOURCE_JSON',sourceDatasetId:rawSite.sourceDatasetId,
        sourcePath:rawSite.sourcePath,sourceProfileReferenceKey:rawSite.sourceProfileReferenceKey,
        rawSiteReference:clone(rawSite),resourceAsset,
        quantitative:clone(rawSite.quantitative||{}),simulation:clone(rawSite.simulation||{}),
        quantitativeProvenance:clone(rawSite.quantitativeProvenance||{}),
        quantitativeProfile:clone(rawSite.quantitativeProfile||{}),
        simulationReserveQuantity:runtimeReserveQuantity,simulationReserveUnit:runtimeReserveUnit,
        reserveQuantity:runtimeReserveQuantity,unit:runtimeReserveUnit,
        productionRate:runtimeRate,dailyRate:runtimeRate,annualProduction:clone(runtimeProductionModel.annualProduction),
        nominalCapacity:runtimeNominal,minimumCapacity:runtimeMinimum,maximumCapacity:runtimeMaximum,
        utilization:runtimeProductionModel.utilization,recovery:runtimeProductionModel.recovery,
        productionModel:clone(runtimeProductionModel),capacity:clone(runtimeProductionModel),
        grade:qGrade.value??null,purity:qPurity.value??null,recoveryRate:runtimeRecovery,
        throughputRate:n(q.throughput?.value)
      });
    }
    rows=(catalogSites.length>0?canonicalRows:profileRows).map(enrichLosslessResourceReference).map(enrichSimulationReserve).map(enrichResearchEvidence);
    mineSiteReferenceCache.set(wanted,rows);
    return rows;
  }
  function canonicalSiteReferenceForOccurrence(countryId,resourceId,rawDeposit,depositName){
    const wanted=canonical(countryId),ridWanted=rid(resourceId);
    const direct=String(rawDeposit?.siteId||rawDeposit?.siteReferenceKey||rawDeposit?.resourceSiteId||'').trim();
    const directSite=direct?canonicalSiteCatalogMap?.[direct]:null;
    if(directSite&&directSite.map?.markerEligible!==false&&!directSite.runtime?.aliasOfSiteId&&!LEGACY_CANONICAL_ALIAS_IDS[direct])return direct;
    const normalizeName=v=>String(v||'').toLowerCase().replace(/oilfield/g,'oil field').replace(/[^a-z0-9]+/g,' ').trim();
    const target=normalizeName(rawDeposit?.siteName||rawDeposit?.siteName||depositName||rawDeposit?.name);
    if(!target)return null;
    const matchKey=wanted+'\\u0000'+ridWanted+'\\u0000'+target;
    if(canonicalSiteMatchCache.has(matchKey))return canonicalSiteMatchCache.get(matchKey);
    const tt=new Set(target.split(/\\s+/).filter(x=>x.length>2&&!['site','mine','field','area','zone','facility','complex'].includes(x)));
    let best=null,bestScore=0;
    const scoreCandidates=rows=>{
      for(const site of rows){
        if(site?.map?.markerEligible===false||site?.runtime?.aliasOfSiteId||
           LEGACY_CANONICAL_ALIAS_IDS[String(site?.siteId||'')])continue;
        if(canonical(site?.countryId||site?.identity?.countryIso3||'')!==wanted||
           rid(site?.identity?.resourceTypeId)!==ridWanted)continue;
        const name=normalizeName(site?.siteName),st=new Set(name.split(/\\s+/).filter(x=>x.length>2&&!['site','mine','field','area','zone','facility','complex'].includes(x)));
        let common=0;for(const t of tt)if(st.has(t))common++;
        const score=common/Math.max(tt.size,st.size,1);
        if(score>bestScore){bestScore=score;best=site;}
      }
    };
    scoreCandidates(canonicalSiteCandidates(wanted));
    const resolved=bestScore>=0.25?String(best?.siteId||''):null;
    if(canonicalSiteMatchCache.size>8192)canonicalSiteMatchCache.clear();
    canonicalSiteMatchCache.set(matchKey,resolved);
    return resolved;
  }

  function occurrenceRows(c,requestedOccurrenceKeys=null){
    const reg=g.__OmegaResourceIdentityRegistry;const e=engine();const rr=g.__OmegaResourceReserveRegistry;if(!reg||!e||!rr)return[];
    const wanted=canonical(c),siteReferences=mineSiteReferenceRows(wanted);
    const requestedKeys=requestedOccurrenceKeys instanceof Set?requestedOccurrenceKeys:
      (Array.isArray(requestedOccurrenceKeys)?new Set(requestedOccurrenceKeys.map(String)):null);
    const reserveStates=rr.reserveStates||null,cached=countryIndexCacheGet(occurrenceRowsCache,wanted);
    if(cached&&cached.registry===reg&&cached.engine===e&&cached.reserveRegistry===rr&&
       cached.reserveStates===reserveStates&&cached.reserveSize===(reserveStates?.size??null)&&
       cached.siteReferences===siteReferences){
      occurrenceRowsCacheHitCount++;
      const refresh=row=>{
        if(!row)return;
        const key=String(row.occurrenceKey||'');
        row.reserveState=rr.getReserveState?.(key)||row.reserveState;
        row.capacity=rr.getCapacityForOccurrence?.(key)||row.capacity;
        row.lifecycle=rr.lifecycles?.get?.(key)||row.lifecycle;
        row.accessibility=rr.accessibilityStates?.get?.(key)||row.accessibility;
      };
      if(requestedKeys&&requestedKeys.size){
        const byOccurrenceKey=cached.byOccurrenceKey instanceof Map?cached.byOccurrenceKey:
          new Map(cached.rows.map(row=>[String(row?.occurrenceKey||''),row]));
        for(const key of requestedKeys)refresh(byOccurrenceKey.get(String(key)));
      }else{
        for(const row of cached.rows)refresh(row);
      }
      return cached.rows;
    }
    const out=[],seen=new Set(),siteResourceSeen=new Set();
    // Reserve-state membership is stable during this read. Index it once instead of
    // rescanning every reserve for each parent occurrence and each canonical site.
    const reserveKeysByParent=new Map(),reserveBySiteResource=new Map();
    const reserveEntries=rr.reserveStates?.entries?.();
    if(reserveEntries){
      for(const [rawKey,reserve] of reserveEntries){
        const reserveKey=String(rawKey||'');
        const parentKey=String(reserve?.parentOccurrenceKey||'').trim();
        if(parentKey){
          let keys=reserveKeysByParent.get(parentKey);
          if(!keys){keys=[];reserveKeysByParent.set(parentKey,keys);}
          keys.push(reserveKey);
        }
        const siteId=String(reserve?.siteReferenceKey||reserve?.siteId||'').trim();
        const resourceId=rid(reserve?.resourceId);
        if(siteId&&resourceId){
          const indexKey=siteId+'\\u0000'+resourceId;
          if(!reserveBySiteResource.has(indexKey))reserveBySiteResource.set(indexKey,reserve);
        }
      }
    }
    try{
      const engineDepositKeys=engineDepositKeyIndex(e);
      const occurrences=reg.getOccurrencesByCountry?.(wanted)||[];
      for(const occ of occurrences){
        const depositKey=String(occ?.depositKey??'').trim();
        if(!engineDepositKeys.has(depositKey))continue;
        const dep=reg.getDeposit?.(depositKey);if(!dep)continue;
        const rawDepositIndex=engineDepositRowIndex(e);
        const raw=clone(occ.rawDeposit||dep.rawDeposit||
          rawDepositIndex.get(wanted+'\\u0000'+String(dep.depositRawName||'').trim().toUpperCase())||null);
        const parentKey=String(occ.occurrenceKey||'');
        const keys=[];
        const addKey=k=>{const s=String(k||'');if(s&&!seen.has(s))keys.push(s);};
        addKey(parentKey);
        for(const key of reserveKeysByParent.get(parentKey)||[])addKey(key);
        for(const key of keys){
          const reserve=rr.getReserveState?.(key),capacity=rr.getCapacityForOccurrence?.(key);if(!reserve)continue;
          const resourceId=rid(reserve.resourceId||occ.resourceTypeId||occ.resourceTypeKey);if(!resourceId)continue;
          const child=String(key)!==parentKey;
          const commodity=rr.commodityDeposits?.get?.(key)||null;
          if(!child&&!String(key).includes(':COM:')&&!commodity&&rr.reserveStates?.size>0){
            /* parent record may be a legacy single-commodity stream */
          }
          out.push({
            occurrenceKey:key,parentOccurrenceKey:reserve.parentOccurrenceKey||occ.occurrenceKey,depositKey:occ.depositKey,resourceId,countryId:wanted,siteReferenceKey:canonicalSiteReferenceForOccurrence(wanted,resourceId,raw,dep.depositRawName),
            depositName:dep.depositRawName,locationNodeKey:dep.locationNodeKey||occ.locationNodeKey||null,
            resourceTypeKey:resourceId,reserveState:reserve,capacity,
            rawDeposit:clone(raw||null),ownerKey:occ.ownerKey||null,operatorKey:occ.operatorKey||null,
            sourceDatasetId:raw?.sourceDatasetId||raw?.provenance?.sourceDatasetId||null,
            lifecycle:rr.lifecycles?.get?.(key)||null,accessibility:rr.accessibilityStates?.get?.(key)||null,
            commodityKey:child?key:null
          });
          seen.add(key);
        }
      }
    }catch(_){}
    // Future canonical sites do not have to be duplicated in resources.json to become
    // executable. Materialize a deterministic, explicitly simulated reserve/capacity
    // contract for each commercial non-alias site missing from the source-deposit registry.
    try{
      for(const row of out){
        const siteId=String(row?.siteReferenceKey||'').trim(),resourceId=rid(row?.resourceId);
        if(siteId&&resourceId)siteResourceSeen.add(siteId+'\\u0000'+resourceId);
      }
      const canonicalRows=siteReferences;
      const reserveCtor=(g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine)?.ReserveState;
      const capacityCtor=(g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine)?.Capacity;
      if(reserveCtor&&capacityCtor){
        for(const site of canonicalRows){
          const siteId=String(site?.siteReferenceKey||site?.siteId||'').trim();
          const rawSite=site?.rawSiteReference||site?.resourceAsset||site||{};
          const operation=rawSite.operation||{},runtime=rawSite.runtime||{},map=rawSite.map||{};
          const siteResource=rid(site?.resourceId||site?.resourceTypeId||rawSite?.identity?.resourceTypeId||rawSite?.resourceId||rawSite?.resourceTypeId);
          if(!siteId||!siteResource||site.commercialExtraction===false||operation.commercialExtraction===false||
             String(operation.status||rawSite.status||'').toUpperCase()==='NOT_APPLICABLE'||runtime.aliasOfSiteId||
             site.map?.markerEligible===false||map.markerEligible===false)continue;
          const siteResourceKey=siteId+'\\u0000'+siteResource;
          if(siteResourceSeen.has(siteResourceKey))continue;
          const existingReserve=reserveBySiteResource.get(siteId+'\\u0000'+siteResource)||null;
          const occurrenceKey=String(existingReserve?.occurrenceKey||('SITE_RUNTIME:'+wanted+':'+siteId+':'+siteResource));
          let reserve=existingReserve||rr.getReserveState?.(occurrenceKey)||null;
          let capacity=rr.getCapacityForOccurrence?.(occurrenceKey)||null;
          if(!reserve||!capacity){
            let hash=2166136261;
            const seed=siteId+'|'+wanted+'|'+siteResource;
            for(let i=0;i<seed.length;i++)hash=Math.imul(hash^seed.charCodeAt(i),16777619)>>>0;
            const observedReserve=site.quantitative?.reserve||rawSite.quantitative?.reserve||{};
            const reserveCandidate=n(site.simulationReserveQuantity??site.reserveQuantity??observedReserve.quantity);
            const reserveStatus=String(observedReserve.status||site.reserveStatus||rawSite.simulationReserveAuthority||'').toUpperCase();
            const reserveAuthority=reserveCandidate!==null&&reserveCandidate>0&&reserveStatus==='OBSERVED'?'OBSERVED':
              reserveCandidate!==null&&reserveCandidate>0?'SIMULATED_SITE_RESERVE':'SIMULATED_400_YEAR_FALLBACK';
            const production=site.quantitative?.production||rawSite.quantitative?.production||{};
            const unit=String(site.simulationReserveUnit||site.unit||observedReserve.unit||production.unit||'TONNES');
            const candidateRate=n(site.dailyRate??site.productionRate??site.capacity?.activeRate??site.capacity?.nominalCapacity??production.rate);
            const rateStatus=String(production.status||site.productionStatus||site.capacity?.authority||'').toUpperCase();
            const scenarioAnnualRate=n(site.simulationAnnualProductionRatePerDay);
            const scenarioAnnualUnit=String(site.simulationAnnualProductionRateUnit||'').trim();
            const scenarioAnnualRateValid=scenarioAnnualRate!==null&&scenarioAnnualRate>0&&scenarioAnnualUnit===unit;
            const observedRate=candidateRate!==null&&candidateRate>0&&rateStatus==='OBSERVED';
            const useScenarioAnnualRate=!observedRate&&scenarioAnnualRateValid;
            const rateAuthority=observedRate?'OBSERVED':(useScenarioAnnualRate?'SIMULATED_SCENARIO_ANNUAL_OUTPUT_BASIS':'SIMULATED_SITE_CAPACITY');
            const dailyRate=observedRate?candidateRate:(useScenarioAnnualRate?scenarioAnnualRate:
              (candidateRate!==null&&candidateRate>0?candidateRate:(0.5+((hash%200)+1)/10)));
            const reserveQuantity=reserveCandidate!==null&&reserveCandidate>0?reserveCandidate:dailyRate*365*400;
            reserve=reserve||new reserveCtor({
              occurrenceKey,countryId:wanted,siteReferenceKey:siteId,siteId,depositKey:'SIM_SITE:'+siteId,
              resourceId:siteResource,geologicalQuantity:reserveQuantity,recoverableQuantity:reserveQuantity,residualQuantity:reserveQuantity,
              unit,operationalStatus:'ACTIVE_EXTRACTION',stateVersion:1,simulationOnly:reserveAuthority!=='OBSERVED',
              provenance:{sourceAuthority:reserveAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',
                stateAuthority:reserveAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',
                quantityAuthority:reserveAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',authorityDetail:reserveAuthority,
                sourceDatasetId:site.sourceDatasetId||rawSite.sourceDatasetId||'resource_site_canonical_catalog_v1.json',
                siteReferenceKey:siteId,simulationExtractionHorizonYears:reserveAuthority==='SIMULATED_400_YEAR_FALLBACK'?400:null,
                simulationRule:'CANONICAL_SITE_EXECUTION_BRIDGE_V1'}
            });
            capacity=capacity||new capacityCtor({
              occurrenceKey,countryId:wanted,siteReferenceKey:siteId,siteId,resourceId:siteResource,unit,
              nominalRate:dailyRate,dailyRate,nominalCapacity:dailyRate,activeRate:dailyRate,
              minimumCapacity:dailyRate*0.55,maximumCapacity:dailyRate*1.25,utilization:0.85,
              assetReference:'MINE:SITE:'+siteId,authority:rateAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',
              productionAuthority:rateAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',
              stateAuthority:rateAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',dataStatus:rateAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',
              simulationOnly:rateAuthority!=='OBSERVED',provenance:{sourceAuthority:rateAuthority==='OBSERVED'?'OBSERVED':'SIMULATED',authorityDetail:rateAuthority,
                sourceDatasetId:site.sourceDatasetId||rawSite.sourceDatasetId||'resource_site_canonical_catalog_v1.json',
                siteReferenceKey:siteId,simulationRule:'CANONICAL_SITE_EXECUTION_BRIDGE_V1'}
            });
            if(rr.registerReserveState)rr.registerReserveState(reserve);
            else rr.reserveStates?.set?.(occurrenceKey,reserve);
            rr.capacities?.set?.(occurrenceKey,capacity);
            rr.lifecycles?.set?.(occurrenceKey,{occurrenceKey,countryId:wanted,siteReferenceKey:siteId,status:'ACTIVE_EXTRACTION',
              mode:'CANONICAL_SITE_SIMULATION_BRIDGE',sourceAuthority:'SIMULATED'});
            rr.accessibilityStates?.set?.(occurrenceKey,{state:'AVAILABLE',sourceAuthority:'SIMULATED'});
          }
          // A reserve/capacity pair may have been materialized by an earlier identity pass.
          // Reconcile only simulated capacities to the site's explicit annual scenario baseline;
          // preserve the existing reserve balance and never rewrite observed capacity data.
          const existingScenarioRate=n(site.simulationAnnualProductionRatePerDay);
          const existingScenarioUnit=String(site.simulationAnnualProductionRateUnit||'').trim();
          const reserveUnit=String(reserve?.unit||'').trim();
          if(capacity&&existingScenarioRate!==null&&existingScenarioRate>0&&
             existingScenarioUnit&&existingScenarioUnit===reserveUnit&&
             String(capacity.authority||capacity.productionAuthority||capacity.dataStatus||'').toUpperCase()!=='OBSERVED'){
            Object.assign(capacity,{
              nominalRate:existingScenarioRate,dailyRate:existingScenarioRate,activeRate:existingScenarioRate,
              nominalCapacity:existingScenarioRate,minimumCapacity:existingScenarioRate*0.55,
              maximumCapacity:existingScenarioRate*1.25,unit:existingScenarioUnit,
              authority:'SIMULATED',productionAuthority:'SIMULATED',stateAuthority:'SIMULATED',
              dataStatus:'SIMULATED',
              provenance:{
                ...(capacity.provenance||{}),
                sourceAuthority:'SIMULATED',
                siteReferenceKey:siteId,
                sourceDatasetId:'resource_site_reserve_simulation_v1.json',
                simulationRule:'SITE_ANNUAL_OUTPUT_BASIS_NORMALIZED_PER_DAY',
                sourceAnnualQuantity:site.simulationAnnualOutputSourceQuantity??null,
                sourceAnnualUnit:site.simulationAnnualOutputSourceUnit??null,
                normalizedAnnualQuantity:site.simulationAnnualOutputQuantity??null,
                normalizedAnnualUnit:existingScenarioUnit,
                targetGameplayLifeYears:site.simulationTargetGameplayLifeYears??null
              }
            });
            rr.capacities?.set?.(occurrenceKey,capacity);
          }
          const rawDeposit={
            ...clone(rawSite),siteId,siteReferenceKey:siteId,siteName:site.siteName||rawSite.siteName||siteId,
            name:site.siteName||rawSite.siteName||siteId,countryId:wanted,countryCode:wanted,
            resourceId:siteResource,resourceTypeId:siteResource,sourceAuthority:'SIMULATED_CANONICAL_SITE_BRIDGE',
            sourceDatasetId:site.sourceDatasetId||rawSite.sourceDatasetId||'resource_site_canonical_catalog_v1.json'
          };
          out.push({
            occurrenceKey,reserveState:reserve,capacity,resourceId:siteResource,resourceTypeKey:siteResource,countryId:wanted,
            siteReferenceKey:siteId,depositKey:reserve.depositKey||('SIM_SITE:'+siteId),depositName:rawDeposit.siteName,
            locationNodeKey:'MINE:'+wanted+':'+siteId,rawDeposit,ownerKey:rawSite.ownership?.owner||null,
            operatorKey:rawSite.ownership?.operator||null,sourceDatasetId:rawDeposit.sourceDatasetId,
            lifecycle:rr.lifecycles?.get?.(occurrenceKey)||null,accessibility:rr.accessibilityStates?.get?.(occurrenceKey)||null,
            simulationOnly:true,identityAuthority:'CANONICAL_SITE_REGISTRY'
          });
          seen.add(occurrenceKey);
        }
      }
    }catch(error){
      g.__OmegaCanonicalSiteExecutionBridgeError=String(error?.message||error);
    }
    occurrenceRowsCacheBuildCount++;
    const byOccurrenceKey=new Map();
    for(const row of out){
      const key=String(row?.occurrenceKey||'');
      if(key&&!byOccurrenceKey.has(key))byOccurrenceKey.set(key,row);
    }
    countryIndexCacheSet(occurrenceRowsCache,wanted,{
      registry:reg,engine:e,reserveRegistry:rr,reserveStates,
      reserveSize:reserveStates?.size??null,siteReferences,rows:out,byOccurrenceKey
    });
    return out;
  }

  function rid0(v){return String(v??'').replace(/^RES_TYPE:/i,'').trim().toLowerCase();}
  function parsePurityFromGrade(text,resourceId){
    const raw=String(text||'').trim();if(!raw)return{purity:null,purityStatus:'UNOBSERVED',gradePercent:null};
    const key=rid0(resourceId),patterns=[];
    if(key==='natural_gas')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*(?:methane|gas)/i);
    if(key==='iron_ore')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*fe/i);
    if(key==='bauxite')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*(?:al2o3|aluminum|alumina)/i);
    if(key==='copper')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*cu/i);
    if(key==='nickel')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*ni/i);
    if(key==='cobalt')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*co/i);
    if(key==='rare_earth')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*(?:reo|rare|bastn)/i);
    if(key==='phosphate')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*(?:p2o5|bpl|phosphate)/i);
    if(key==='potash')patterns.push(/([0-9]+(?:\.[0-9]+)?)\s*%[^,;]*(?:k2o|potash)/i);
    for(const pattern of patterns){const m=raw.match(pattern);if(m){const p=n(m[1]);if(p!==null&&p>=0&&p<=100)return{purity:p/100,purityStatus:'OBSERVED',gradePercent:p};}}
    const generic=raw.match(/([0-9]+(?:\.[0-9]+)?)\s*%/);
    if(generic){const p=n(generic[1]);if(p!==null&&p>=0&&p<=100)return{purity:p/100,purityStatus:'OBSERVED',gradePercent:p};}
    return{purity:null,purityStatus:'UNOBSERVED',gradePercent:null};
  }
  function resourceDefinition(resourceId){
    const e=engine(),key=rid0(resourceId),list=Array.isArray(e?.resourceTypes)?e.resourceTypes:[];
    return list.find(x=>rid0(x?.id)===key)||null;
  }
  function mineQuality(x){
    const raw=x?.rawDeposit||{},stateQuality=x?.reserveState?.quality||null,model=x?.siteModel?.commodityStreams?.find?.(s=>rid(s?.resourceId)===rid(x?.resourceId))?.quality;
    const mergedInput=stateQuality?{...clone(stateQuality),...clone(raw)}:raw;
    const rawQuality=(g.Omega?.ResourceRealism?.quality&&(raw||stateQuality))?g.Omega.ResourceRealism.quality(mergedInput,x.resourceId):model;
    const base=stateQuality||rawQuality||model;
    if(base){
      const mergedQuality={...clone(rawQuality||{}),...clone(stateQuality||{}),normalized:{...clone(rawQuality?.normalized||{}),...clone(stateQuality?.normalized||{})}};
      if(mergedQuality.concentration==null&&rawQuality?.concentration!=null)mergedQuality.concentration=rawQuality.concentration;
      if(mergedQuality.concentrationStatus!=='OBSERVED'&&rawQuality?.concentrationStatus==='OBSERVED')mergedQuality.concentrationStatus='OBSERVED';
      if(mergedQuality.purity==null&&stateQuality?.purity==null&&rawQuality?.purity!=null)mergedQuality.purity=rawQuality.purity;
      if(mergedQuality.APIGravity==null&&rawQuality?.APIGravity!=null)mergedQuality.APIGravity=rawQuality.APIGravity;
      return{...mergedQuality,
        gradePercent:mergedQuality.normalized?.gradePercent??null,
        concentrationPercent:mergedQuality.normalized?.concentrationPercent??null,
        purity:mergedQuality.normalized?.purityFraction??mergedQuality.purity??null,
        APIGravity:mergedQuality.normalized?.APIGravity??mergedQuality.APIGravity??null,
        qualityAuthority:mergedQuality.gradeStatus==='OBSERVED'||mergedQuality.concentrationStatus==='OBSERVED'||mergedQuality.purityStatus==='OBSERVED'||mergedQuality.apiGravityStatus==='OBSERVED'?'OBSERVED':'SIMULATED'
      };
    }
    const legacy=parsePurityFromGrade(raw.grade,x?.resourceId);
    return{purity:legacy.purity,purityStatus:legacy.purityStatus,gradePercent:legacy.gradePercent,gradeText:raw.grade||null,qualityAuthority:'UNOBSERVED',qualitySource:'UNOBSERVED',physicalState:String(raw.physicalState||'SOLID_RUN_OF_MINE').toUpperCase()};
  }
function batchFromExtraction(x,record){
    const q=mineQuality(x),rs=record?.reserveAfter||{},base=record?.producedBatch||{},qty=n(record?.approvedQuantity)||0;
    const periodTurn=n(record?.simulationTurn)??turn(),productionPeriodId=String(record?.productionPeriodId||('GAME_DAY_'+periodTurn));
    const pa=String(record?.provenance?.productionAuthority||record?.provenance?.quantityAuthority||x?.capacity?.authority||'').toUpperCase();
    const simulatedQuantity=pa==='SIMULATED'||pa==='SIMULATION_RULESET'||x?.capacity?.stateAuthority==='SIMULATED';
    const batchId=String(base?.batchId||('BATCH_EXT_'+periodTurn+'_'+productionPeriodId.replace(/[^A-Z0-9:_-]/gi,'')+'_'+canonical(x.countryId)+'_'+String(x.occurrenceKey).replace(/[^A-Z0-9:_-]/gi,'')));
    const c=canonical(x.countryId);
    const local={
      batchId,resourceId:x.resourceId,materialIdentity:'RES_TYPE:'+x.resourceId,resourceIdentityKey:'RES_TYPE:'+x.resourceId,
      quantity:qty,remainingQuantity:qty,unit:base?.unit||rs?.unit||x?.capacity?.unit||resourceDefinition(x.resourceId)?.unit||null,
      stage:'RAW_EXTRACTED',quality:q.purity===null?null:q.purity,grade:q.gradePercent,purity:q.purity,qualityState:q,
      epistemicState:simulatedQuantity?'SIMULATED':'OBSERVED',stateAuthority:simulatedQuantity?'SIMULATED':'OBSERVED',countryId:c,sourceCountryId:c,originCountryId:c,
      ownerCountryCode:c,ownerKey:x.ownerKey||null,custodianKey:c,destinationCountryId:c,
      locationNodeKey:'WAREHOUSE:'+c+':RAW',warehouseId:'WH-'+c+'-RAW',
      occurrenceKey:x.occurrenceKey,siteReferenceKey:x.siteReferenceKey||null,siteName:x.depositName||null,originKey:x.occurrenceKey,facilityKey:x.occurrenceKey,extractionReference:record?.extractionId||null,sourceBatchIds:[],
      lifecycleStatus:'AVAILABLE',timestampTurn:periodTurn,productionPeriodId,transferType:'LOCAL_EXTRACTION',
      provenance:{
        sourceSubsystem:'OMEGA_RESOURCE_ENDOWMENT_RUNTIME_V2',sourceAuthority:simulatedQuantity?'SIMULATED':'OBSERVED',
        sourceDatasetId:x.sourceDatasetId||x.rawDeposit?.sourceDatasetId||null,depositKey:x.depositKey,occurrenceKey:x.occurrenceKey,simulationTurn:periodTurn,productionPeriodId,quantityAuthority:simulatedQuantity?'SIMULATED':'OBSERVED'
      },
      reserveAfter:clone(rs)
    };
    const check=boundary()?.validateLocalBatch?.(local,c);
    if(check&&!check.ok)throw new Error(check.reason||'RESOURCE_COUNTRY_BOUNDARY_VIOLATION');
    return local;
  }
  function appendBounded(arr,row,max){const next=Array.isArray(arr)?arr.slice():[];next.push(clone(row));while(next.length>max)next.shift();return next;}
  function strategicReserveMap(existing){
    const spr=existing&&typeof existing==='object'&&existing.strategicReserve&&typeof existing.strategicReserve==='object' ? existing.strategicReserve : {};
    return spr.availableByResource&&typeof spr.availableByResource==='object'?spr.availableByResource:{};
  }
  function computeTradeAvailability(inventory,sprMap){
    const out={};
    for(const [k,v] of Object.entries(inventory&&typeof inventory==='object'?inventory:{})){
      const total=n(v); if(total===null)continue;
      out[k]=Math.max(0,total-(n(sprMap?.[k])??0));
    }
    for(const [k,v] of Object.entries(sprMap&&typeof sprMap==='object'?sprMap:{})){
      if(out[k]!==undefined)continue;
      out[k]=Math.max(0,(n(inventory?.[k])??0)-(n(v)??0));
    }
    return out;
  }
  function buildMineSiteControllers(c,rows,existing={}){
    const refs=mineSiteReferenceRows(c);
    const executableKeys=new Set((rows||[]).map(x=>String(x.occurrenceKey)));
    const rowsBySite=new Map();
    for(const row of rows||[]){
      const siteKey=String(row?.siteReferenceKey||'');if(!siteKey)continue;
      let attached=rowsBySite.get(siteKey);if(!attached){attached=[];rowsBySite.set(siteKey,attached);}
      attached.push(row);
    }
    const old=existing&&typeof existing.mineSiteControllers==='object'&&existing.mineSiteControllers?existing.mineSiteControllers:{};
    const controllers={};
    for(const site of refs){
      const siteKey=String(site.siteReferenceKey||'');
      if(!siteKey)continue;
      const prior=old[siteKey]&&typeof old[siteKey]==='object'?clone(old[siteKey]):{};
      const pathId='MINE_PATH:'+canonical(c)+':'+siteKey;
      const existingLinked=Array.isArray(prior.linkedOccurrenceKeys)?prior.linkedOccurrenceKeys:[];
      const attachedRows=rowsBySite.get(siteKey)||[];
      const attachedKeys=attachedRows.map(x=>String(x.occurrenceKey||'')).filter(Boolean);
      const linked=[...new Set([...existingLinked,...attachedKeys])].filter(k=>executableKeys.has(String(k)));
      controllers[siteKey]={
        ...prior,
        siteReferenceKey:siteKey,
        siteName:site.siteName,
        countryId:canonical(c),
        countryCode:canonical(c),
        sourcePath:site.sourcePath||null,
        sourceDatasetId:site.sourceDatasetId||'RESOURCE_JSON.countryProfiles',
        sourceAuthority:'RESOURCE_JSON',
        activationState:'ACTIVE_SITE_CONTROLLER',
        controllerStatus:'RUNNING',
        extractionExecutable:linked.length>0,
        quantitativeDataState:linked.length>0?'AVAILABLE':'MISSING_FROM_SITE_REFERENCE',
        linkedOccurrenceKeys:linked,
        pathId,
        extractionPathStatus:linked.length>0?'EXECUTABLE_OCCURRENCE_ATTACHED':'BLOCKED_MISSING_QUANTITATIVE_DATA',
        lastEvaluationTurn:turn(),
        rawSiteReference:clone(site.rawSiteReference||site.rawSite||null)
      };
    }
    return controllers;
  }


  function siteExecutionRows(c,existing={},authoritativeOccurrences=null){
    const cid=canonical(c);
    const requestedOccurrenceKeys=new Set(Array.isArray(existing?.requestedOccurrenceKeys)?existing.requestedOccurrenceKeys.map(String):[]);
    const p=profile(cid)||{},siteReferences=mineSiteReferenceRows(cid);
    const identityRegistry=g.__OmegaResourceIdentityRegistry||null,resourceEngine=engine();
    const reserveRegistry=g.__OmegaResourceReserveRegistry||null,reserveStates=reserveRegistry?.reserveStates||null;
    const reserveSize=reserveStates?.size??null;
    const cached=countryIndexCacheGet(siteExecutionRowsCache,cid);
    const cacheValid=cached&&cached.profile===p&&cached.siteReferences===siteReferences&&
      cached.registry===identityRegistry&&cached.engine===resourceEngine&&
      cached.reserveRegistry===reserveRegistry&&cached.reserveStates===reserveStates&&
      cached.reserveSize===reserveSize&&Array.isArray(cached.rows);
    if(cacheValid&&requestedOccurrenceKeys.size===0){
      siteExecutionRowsCacheHitCount++;
      const saved=existing?.mineStates&&typeof existing.mineStates==='object'?existing.mineStates:{};
      const reserveCtor=(g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine).ReserveState;
      for(const row of cached.rows){
        const persisted=saved[row.occurrenceKey];
        const latest=persisted?new reserveCtor(clone(persisted)):reserveRegistry?.getReserveState?.(row.occurrenceKey);
        if(latest)row.reserveState=latest;
        const capacity=reserveRegistry?.getCapacityForOccurrence?.(row.occurrenceKey);
        if(capacity)row.capacity=capacity;
        row.lifecycle=reserveRegistry?.lifecycles?.get?.(row.occurrenceKey)||row.lifecycle;
        row.accessibility=reserveRegistry?.accessibilityStates?.get?.(row.occurrenceKey)||row.accessibility;
      }
      return cached.rows;
    }
    const rows=[],seen=new Set(),realism=g.Omega?.ResourceRealism||g.OmegaResourceRealism;
    // Registry-backed deposit occurrences are the production authority. A profile-derived
    // site that resolves to the same canonical site/resource must not create a second mine
    // or extract the same physical deposit again under SITE_OCC while it already runs as OCC.
    const authoritativeRows=Array.isArray(authoritativeOccurrences)?authoritativeOccurrences:occurrenceRows(cid);
    const authoritativeIndex=getCanonicalSiteExtractionIndex(cid,authoritativeRows);
    if(requestedOccurrenceKeys.size&&[...requestedOccurrenceKeys].every(key=>authoritativeIndex.occurrenceKeys.has(key)))return[];
    const authoritativeStreams=authoritativeIndex.authoritativeStreams;
    const authoritativeByPhysicalSiteResource=authoritativeIndex.authoritativeByPhysicalSiteResource;
    const suppressedProfileDuplicates=[];
    const add=(asset,index,explicitResource=null,assetType='MINE_SITE')=>{
      const siteName=String(asset?.siteName||asset?.name||asset?.mineName||asset?.depositName||asset||'').trim();if(!siteName)return;
      const siteKey=String(asset?.siteReferenceKey||('SITE:'+canonical(c)+':'+tok(siteName))).trim();
      const baseOccurrenceKey=(assetType==='MINE_SITE'?'SITE_OCC:':'FIELD_OCC:')+canonical(c)+':'+tok(siteKey);
      const model=realism?.siteModel?.({...clone(asset||{}),siteReferenceKey:siteKey,resourceId:explicitResource||asset?.resourceId||asset?.resourceTypeId},p,canonical(c));
      const streams=Array.isArray(model?.commodityStreams)?model.commodityStreams:[];if(!streams.length)return;
      const p5=g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine;if(!p5?.ReserveState)return;
      for(const stream of streams){
        if(!stream?.resourceId)continue;
        const resolvedResource=rid(stream.resourceId);
        const occurrenceKey=streams.length>1?baseOccurrenceKey+':COM:'+tok(stream.resourceId):baseOccurrenceKey;
        // Do not suppress an occurrence explicitly selected for an individual site-pipeline
        // run. A profile site can share a fuzzy canonical reference with a broader deposit
        // (for example, a mineral province) and still need its own simulated extraction path.
        const requestedExplicitly=requestedOccurrenceKeys.has(occurrenceKey);
        const normalizedSiteName=normalizeProfileDuplicateSiteName(siteName);
        const authoritativeDuplicate=assetType==='MINE_SITE'&&!requestedExplicitly&&normalizedSiteName
          ?authoritativeByPhysicalSiteResource.get(siteKey+'\\u0000'+resolvedResource+'\\u0000'+normalizedSiteName)||null:null;
        if(authoritativeDuplicate){
          suppressedProfileDuplicates.push({siteReferenceKey:siteKey,resourceId:resolvedResource,
            canonicalOccurrenceKey:authoritativeDuplicate.occurrenceKey,matchedBy:authoritativeDuplicate.directSiteIds.includes(siteKey)?'DIRECT_SOURCE_ID':'EXACT_NORMALIZED_PHYSICAL_NAME',
            authoritativeDepositName:authoritativeDuplicate.depositName,profileSiteName:siteName,
            suppressedOccurrenceKey:streams.length>1?baseOccurrenceKey+':COM:'+tok(stream.resourceId):baseOccurrenceKey});
          continue;
        }
        if(seen.has(occurrenceKey))continue;seen.add(occurrenceKey);
        const old=existing?.mineStates?.[occurrenceKey],unit=stream.reserve.unit,prod=stream.production,q=stream.quality;
        const generated={occurrenceKey,countryId:canonical(c),depositKey:'SIM_'+tok(occurrenceKey),resourceId:stream.resourceId,
          geologicalQuantity:stream.reserve.quantity,recoverableQuantity:stream.reserve.quantity,residualQuantity:stream.reserve.quantity,unit,
          operationalStatus:'ACTIVE_EXTRACTION',stateVersion:1,quality:q,productionModel:prod,
          provenance:{sourceAuthority:'RESOURCE_JSON.countryProfiles',stateAuthority:'SIMULATED',sourceDatasetId:'resources.json.countryProfiles',sourcePath:asset?.sourcePath||null,
            quantityAuthority:stream.reserve.authority||'SIMULATED',productionAuthority:prod.authority||'SIMULATED',qualityAuthority:q.gradeStatus==='OBSERVED'?'OBSERVED':'SIMULATED',simulationRuleVersion:realism?.VERSION||null}};
        const merged=realism?.firewall&&old&&typeof old==='object'?realism.firewall(clone(old),generated):generated;
        const previous=merged?new p5.ReserveState(clone(merged)):null;
        const reserve=previous||new p5.ReserveState({
          occurrenceKey,countryId:canonical(c),depositKey:'SIM_'+tok(occurrenceKey),resourceId:stream.resourceId,
          geologicalQuantity:stream.reserve.quantity,recoverableQuantity:stream.reserve.quantity,residualQuantity:stream.reserve.quantity,unit,
          operationalStatus:'ACTIVE_EXTRACTION',stateVersion:1,quality:q,productionModel:prod,
          provenance:{sourceAuthority:'RESOURCE_JSON.countryProfiles',stateAuthority:'SIMULATED',sourceDatasetId:'resources.json.countryProfiles',sourcePath:asset?.sourcePath||null,
            quantityAuthority:stream.reserve.authority||'SIMULATED',productionAuthority:prod.authority||'SIMULATED',qualityAuthority:q.gradeStatus==='OBSERVED'?'OBSERVED':'SIMULATED',simulationRuleVersion:realism?.VERSION||null}
        });
        const capacity=p5?.Capacity?new p5.Capacity({
          occurrenceKey,countryId:canonical(c),resourceId:stream.resourceId,unit,
          quantityUnit:unit,rateUnit:unit+'/DAY',
          nominalCapacity:prod.nominalCapacity,minimumCapacity:prod.minimumCapacity,maximumCapacity:prod.maximumCapacity,
          nominalRate:prod.activeRate,dailyRate:prod.activeRate,utilization:prod.utilization,recovery:prod.recovery,decline:prod.decline,
          maintenance:prod.maintenance,operatingCost:prod.operatingCost,activeRate:prod.activeRate,observedRate:prod.observedRate||null,
          assetReference:assetType+':'+occurrenceKey,authority:prod.authority||'SIMULATED',stateAuthority:prod.authority||'SIMULATED',
          dataStatus:prod.dataStatus||'SIMULATED',quantityAuthority:stream.reserve.authority||'SIMULATED',productionAuthority:prod.authority||'SIMULATED',
          simulationHorizonDays:Math.max(3650,Math.round(stream.reserve.quantity/Math.max(prod.activeRate,1)/365))
        }):{occurrenceKey,countryId:canonical(c),resourceId:stream.resourceId,unit,quantityUnit:unit,rateUnit:unit+'/DAY',nominalRate:prod.activeRate,dailyRate:prod.activeRate,
          nominalCapacity:prod.nominalCapacity,minimumCapacity:prod.minimumCapacity,maximumCapacity:prod.maximumCapacity,utilization:prod.utilization,recovery:prod.recovery,decline:prod.decline,maintenance:prod.maintenance,
          operatingCost:prod.operatingCost,activeRate:prod.activeRate,authority:prod.authority||'SIMULATED',stateAuthority:prod.authority||'SIMULATED',
          productionAuthority:prod.authority||'SIMULATED',dataStatus:prod.dataStatus||'SIMULATED',assetReference:assetType+':'+occurrenceKey,
          computeWindowCapacity(hours){const h=n(hours);return{windowCapacity:(this.activeRate||this.nominalRate||0)*(h===null?1:Math.max(0,h/24))};}};
        rows.push({
          occurrenceKey,parentOccurrenceKey:streams.length>1?baseOccurrenceKey:null,siteReferenceKey:siteKey,depositKey:'SIM_'+tok(occurrenceKey),linkedDepositId:asset?.linkedDepositId||asset?.depositKey||null,depositName:siteName,resourceId:stream.resourceId,countryId:canonical(c),resourceTypeKey:stream.resourceId,
          locationNodeKey:'ASSET:'+canonical(c)+':'+tok(siteName),ownerKey:null,operatorKey:null,status:'ACTIVE_PRODUCING',
          rawDeposit:{id:occurrenceKey,name:siteName,linkedDepositId:asset?.linkedDepositId||asset?.depositKey||null,countryCode:canonical(c),resId:stream.resourceId,status:'ACTIVE_PRODUCING',assetType,simulation:true,stateAuthority:reserve.provenance?.stateAuthority||'SIMULATED',
            sourceDatasetId:'RESOURCE_JSON.countryProfiles',sourcePath:asset?.sourcePath||null,productionModel:prod,quality:q,reserveModel:stream.reserve},
          sourceDatasetId:'RESOURCE_JSON.countryProfiles',
          lifecycle:{status:'ACTIVE_EXTRACTION',mode:'PROFILE_DERIVED_SITE_MODEL',assetType,authority:prod.authority||'SIMULATED'},
          accessibility:{state:'AVAILABLE',sourceAuthority:'RESOURCE_JSON_PROFILE',stateAuthority:reserve.provenance?.stateAuthority||'SIMULATED'},
          reserveState:reserve,capacity,isSimulationGenerated:(prod.authority||'SIMULATED')!=='OBSERVED'||stream.reserve.authority!=='OBSERVED',assetType,siteModel:model,
          dataAuthority:{reserve:stream.reserve.authority||'SIMULATED',production:prod.authority||'SIMULATED',quality:q.gradeStatus==='OBSERVED'?'OBSERVED':'SIMULATED'}
        });
      }
    };
    const requestedSiteReferenceKeys=new Set();
    if(requestedOccurrenceKeys.size){
      for(const key of requestedOccurrenceKeys){
        const mine=existing?.mineStates?.[key]||{};
        const siteId=String(mine.siteReferenceKey||mine.siteId||mine.sourceSiteId||'').trim();
        if(siteId)requestedSiteReferenceKeys.add(siteId);
      }
      const siteIdByOccurrence=existing?.siteIdByOccurrence;
      if(siteIdByOccurrence instanceof Map){
        for(const key of requestedOccurrenceKeys){
          const siteId=String(siteIdByOccurrence.get(key)||'').trim();
          if(siteId)requestedSiteReferenceKeys.add(siteId);
        }
      }else{
        const controllers=state()?.resource?.[cid]?.mineSiteControllers||{};
        for(const [controllerKey,controller] of Object.entries(controllers)){
          const linked=Array.isArray(controller?.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys:[];
          if(linked.some(key=>requestedOccurrenceKeys.has(String(key)))){
            const siteId=String(controller?.siteReferenceKey||controllerKey||'').trim();
            if(siteId)requestedSiteReferenceKeys.add(siteId);
          }
        }
      }
    }
    const executionSiteReferences=requestedOccurrenceKeys.size
      ?requestedSiteReferenceRows(siteReferences,requestedSiteReferenceKeys)
      :siteReferences;
    executionSiteReferences.forEach(ref=>{
      if(ref.commercialExtraction===false)return;
      add(ref,null,ref.resourceId||ref.resourceTypeId||ref.resourceTypeKey||null,'MINE_SITE');
    });
    g.__OmegaResourceSiteIdentityDiagnostics=g.__OmegaResourceSiteIdentityDiagnostics||{};
    g.__OmegaResourceSiteIdentityDiagnostics[c]={turn:turn(),canonicalRegistryOccurrenceCount:authoritativeStreams.length,
      suppressedProfileDuplicateCount:suppressedProfileDuplicates.length,suppressedProfileDuplicates:suppressedProfileDuplicates.slice(0,256)};
    const h=p?.hydrocarbon_resource_base||{};
    for(const key of ['oil','naturalGas']){
      const list=Array.isArray(h[key])?h[key]:[];
      list.forEach(name=>add({name,sourcePath:'GSRSK_Master_CountryProfiles_v14.countryProfiles.'+canonical(c)+'.hydrocarbon_resource_base.'+key},
        null,key==='oil'?'crude_oil':'natural_gas',key==='oil'?'OIL_FIELD':'GAS_FIELD'));
    }
    if(requestedOccurrenceKeys.size===0){
      siteExecutionRowsCacheBuildCount++;
      countryIndexCacheSet(siteExecutionRowsCache,cid,{
        profile:p,siteReferences,registry:identityRegistry,engine:resourceEngine,
        reserveRegistry,reserveStates,reserveSize,rows
      });
    }
    return rows;
  }

  function buildCountryProjection(c,rows,existing={}){
    const byResource={},mines=[],mineSiteReferences=mineSiteReferenceRows(c),mineSiteReferenceCount=mineSiteReferences.length;
    const mineSiteControllers=buildMineSiteControllers(c,rows,existing);
    for(const x of rows){
      const rs=x.reserveState,raw=x.rawDeposit;if(!rs)continue;
      const resource=x.resourceId;
      if(!byResource[resource])byResource[resource]={declared:0,recoverable:0,residual:0,mineCount:0};
      byResource[resource].declared+=n(rs.geologicalQuantity)||0;
      byResource[resource].recoverable+=n(rs.recoverableQuantity)||0;
      byResource[resource].residual+=n(rs.residualQuantity)||0;
      byResource[resource].mineCount+=1;
      const quality=mineQuality(x);
      const productionModel={
        nominalCapacity:n(x.capacity?.nominalCapacity)||n(x.capacity?.nominalRate)||null,
        minimumCapacity:n(x.capacity?.minimumCapacity)||null,maximumCapacity:n(x.capacity?.maximumCapacity)||null,
        utilization:n(x.capacity?.utilization??x.capacity?.effortUtilization)||null,recovery:n(x.capacity?.recovery)||null,
        decline:n(x.capacity?.decline)||null,maintenance:n(x.capacity?.maintenance)||null,operatingCost:n(x.capacity?.operatingCost),
        activeRate:n(x.capacity?.activeRate)||n(x.capacity?.nominalRate)||null,authority:x.capacity?.authority||'UNOBSERVED',
        stateAuthority:x.capacity?.stateAuthority||x.capacity?.authority||'UNOBSERVED',dataStatus:x.capacity?.dataStatus||'UNOBSERVED'
      };
      const resourceAsset=g.GSRSK_Part04?.normalizeUnifiedAsset?.({
        ...clone(x),
        assetType:x.assetType||'RESOURCE_MINE',
        assetId:x.occurrenceKey,
        siteName:x.depositName,
        countryId:canonical(c),
        resourceId:resource,
        resourceTypeId:resource,
        reserveState:rs,
        capacity:x.capacity,
        productionModel,
        qualityState:quality,
        warehouseId:'WH-'+canonical(c)+'-RAW',
        sourceDatasetId:x.sourceDatasetId||raw?.sourceDatasetId||null,
        sourcePath:x.sourcePath||raw?.sourcePath||raw?.provenance?.sourcePath||null,
        extractionExecutable:true
      })||null;
      if((x.assetType||'RESOURCE_MINE')==='RESOURCE_MINE'&&!x.isSimulationGenerated){
      mines.push({
        occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:resource,depositName:x.depositName,
        countryId:canonical(c),locationNodeKey:x.locationNodeKey,resourceTypeKey:x.resourceTypeKey,
        ownerKey:x.ownerKey,operatorKey:x.operatorKey,rawDeposit:raw,
        reserveState:clone(rs.toJSON?.()||rs),operationalStatus:rs.operationalStatus,unit:rs.unit,
        qualityState:quality,purity:quality.purity,gradePercent:quality.gradePercent,
        outputRatePerDay:n(x.capacity?.activeRate)||n(x.capacity?.nominalRate)||n(x.capacity?.dailyRate)||null,
        productionModel,
        resourceAsset,
        sourceDatasetId:x.sourceDatasetId||raw?.sourceDatasetId||null,provenance:clone(rs.provenance||raw?.provenance||null),
        stateAuthority:x.capacity?.stateAuthority||rs.provenance?.stateAuthority||raw?.stateAuthority||'UNOBSERVED',
        reserveAuthority:rs.provenance?.quantityAuthority||raw?.reserveAuthority||'UNOBSERVED',
        productionAuthority:x.capacity?.authority||'UNOBSERVED',
        qualityAuthority:quality?.qualityAuthority||'UNOBSERVED'
        });
      }
    }
    const merge=(derived,old)=>{
      const out=clone(derived||{});if(old&&typeof old==='object')for(const [k,v] of Object.entries(old))if(v!==undefined)out[k]=clone(v);return out;
    };
    const reserves={},endowment={};
    for(const [k,v] of Object.entries(byResource)){reserves[k]=v.residual;endowment[k]=v.recoverable;}
    const inventory=merge({},existing.inventory),production=merge({},existing.production),consumption=merge({},existing.consumption);
    const strategicReserve=clone(existing.strategicReserve||{
      warehouseId:'WH-'+canonical(c)+'-SPR',countryId:canonical(c),type:'STRATEGIC_RESERVE_STOCKPILE',locationNodeKey:'WAREHOUSE:'+canonical(c)+':SPR',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[],transfers:[],lastTransferTurn:null
    });
    const tradeAvailability=computeTradeAvailability(inventory,strategicReserve.availableByResource);
    const mineStates=existing.mineStates&&typeof existing.mineStates==='object'?clone(existing.mineStates):{};
    for(const x of rows)mineStates[x.occurrenceKey]=clone(x.reserveState.toJSON?.()||x.reserveState);
    return{
      ...clone(existing),countryResourceProfile:clone(profile(c)),resourceDomain:clone(profile(c)?.resource_domain||null),
      mines,mineSiteReferences,mineSiteReferenceCount,mineSiteControllers,
      endowment,reserves:merge(reserves,existing.reserves),inventory,production,consumption,tradeAvailability,mineStates,
      strategicReserve,
      batches:Array.isArray(existing.batches)?existing.batches.slice(-MAX_LEDGER):[],
      warehouse:clone(existing.warehouse||{
        warehouseId:'WH-'+canonical(c)+'-RAW',countryId:canonical(c),type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',
        locationNodeKey:'WAREHOUSE:'+canonical(c)+':RAW',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[],lastReceiptTurn:null
      }),
      mineOutputs:clone(existing.mineOutputs||{}),mineOutputTotals:clone(existing.mineOutputTotals||{}),
      mineProductionLedger:Array.isArray(existing.mineProductionLedger)?existing.mineProductionLedger.slice(-MAX_MINE_HISTORY):[],
      extractionLedger:Array.isArray(existing.extractionLedger)?existing.extractionLedger.slice(-MAX_LEDGER):[],
      resourceAuthority:{
        source:'RESOURCE_JSON->PART04->PART05->RESOURCE_RUNTIME',
        knowledgeSources:['resources.json','resources_2.json','resource_site_reserve_simulation_v1.json'],
        mineSource:'RESOURCE_JSON.runtime_deposits + PROFILE_DERIVED_SIMULATION_ASSETS',
        mineSiteSource:'RESOURCE_JSON.countryProfiles.*.resource_infrastructure_context.mineSites',
        executableMineCount:rows.length,
        structuredExecutableMineCount:occurrenceRows(c).length,
        profileDerivedExecutableAssetCount:rows.filter(x=>x.isSimulationGenerated).length,
        mineSiteReferenceCount,
        reserveSource:'GSRSK_Part05.ResourceReserveExtractionEngine',
        countryScoped:true,fullEffortPolicy:'MODEL_DRIVEN',simulationTurn:turn(),dataLoadReport:eDataReport()
      }
    };
  }
  function eDataReport(){try{return clone(engine()?.getDataLoadReport?.()||engine()?.dataLoadReport||null);}catch(_){return null;}}

  function hydrateHandler(cmd,ctx){
    const c=canonical(ctx.countryId),existing=clone(state()?.resource?.[c]||{}),authoritativeRows=occurrenceRows(c),
      rows=[...authoritativeRows,...siteExecutionRows(c,existing,authoritativeRows)];
    const projection=buildCountryProjection(c,rows,existing);
    const mineSiteReferenceCount=Number(projection.mineSiteReferenceCount)||0;
    for(const [path,value] of [
      ['resource.countryResourceProfile',projection.countryResourceProfile],
      ['resource.resourceDomain',projection.resourceDomain],
      ['resource.mines',projection.mines],
      ['resource.mineSiteReferences',projection.mineSiteReferences],
      ['resource.mineSiteReferenceCount',projection.mineSiteReferenceCount],
      ['resource.mineSiteControllers',projection.mineSiteControllers],
      ['resource.endowment',projection.endowment],
      ['resource.reserves',projection.reserves],
      ['resource.inventory',projection.inventory],
      ['resource.production',projection.production],
      ['resource.consumption',projection.consumption],
      ['resource.tradeAvailability',projection.tradeAvailability],
      ['resource.strategicReserve',projection.strategicReserve],
      ['resource.mineStates',projection.mineStates],
      ['resource.mineOutputs',clone(existing.mineOutputs||{})],
      ['resource.mineOutputTotals',projection.mineOutputTotals],
      ['resource.mineProductionLedger',projection.mineProductionLedger],
      ['resource.batches',projection.batches],
      ['resource.warehouse',projection.warehouse],
      ['resource.extractionLedger',projection.extractionLedger],
      ['resource.authority',projection.resourceAuthority]
    ])ctx.stateTransaction.set(path,value);
    emit('OMEGA_RESOURCE_ENDOWMENT_HYDRATED',c,{
      countryId:c,mineCount:rows.length,mineSiteReferenceCount,
      resourceCount:Object.keys(projection.endowment).length,resourceIds:Object.keys(projection.endowment)
    },cmd.commandId);
    return{accepted:true,countryId:c,mineCount:rows.length,mineSiteReferenceCount,resourceCount:Object.keys(projection.endowment).length};
  }
  function createExtractionHistoryIndexCache(countryId,productionPeriodId,productionPeriodTurn,resourceState){
    const c=canonical(countryId),periodId=String(productionPeriodId||''),periodTurn=Number(productionPeriodTurn);
    const cacheId='EXTRACTION_HISTORY_INDEX:'+c+':'+periodId+':'+(++extractionHistoryIndexCacheSequence);
    const mineProductionLedger=Array.isArray(resourceState?.mineProductionLedger)?resourceState.mineProductionLedger:[];
    const batches=Array.isArray(resourceState?.batches)?resourceState.batches:[];
    const extractionLedger=Array.isArray(resourceState?.extractionLedger)?resourceState.extractionLedger:[];
    const mineProductionPeriodIndex=getMineProductionPeriodIndex(mineProductionLedger,periodId);
    const existingBatchById=getBatchIdentityIndex(batches);
    const extractionRecordByIdAndOccurrence=getExtractionRecordIdentityIndex(extractionLedger);
    const canonicalRows=occurrenceRows(c);
    const canonicalSiteExtractionIndex=getCanonicalSiteExtractionIndex(c,canonicalRows);
    const canonicalTotalWindowCapacityByResource={};
    const canonicalWindowHours=simulationWindowHours();
    for(const row of canonicalRows){
      let capacityWindow=0;
      try{capacityWindow=n(row?.capacity?.computeWindowCapacity?.(canonicalWindowHours)?.windowCapacity)||0;}
      catch(_){capacityWindow=(n(row?.capacity?.activeRate)||n(row?.capacity?.nominalRate)||0)*canonicalWindowHours/DAY_HOURS;}
      const resourceId=rid(row?.resourceId);
      if(resourceId)canonicalTotalWindowCapacityByResource[resourceId]=
        (canonicalTotalWindowCapacityByResource[resourceId]||0)+Math.max(0,capacityWindow);
    }
    const mineSiteControllers=resourceState?.mineSiteControllers&&typeof resourceState.mineSiteControllers==='object'
      ?resourceState.mineSiteControllers:{};
    const controllerKeyBySiteId=new Map(),siteIdByOccurrence=new Map();
    for(const [controllerKey,controller] of Object.entries(mineSiteControllers)){
      const siteId=String(controller?.siteReferenceKey||controllerKey||'').trim();
      if(siteId&&!controllerKeyBySiteId.has(siteId))controllerKeyBySiteId.set(siteId,controllerKey);
      for(const occurrenceKey of Array.isArray(controller?.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys:[]){
        const key=String(occurrenceKey||'');
        if(key&&siteId&&!siteIdByOccurrence.has(key))siteIdByOccurrence.set(key,siteId);
      }
    }
    const mineIndexByOccurrence=new Map();
    const countryMines=Array.isArray(resourceState?.mines)?resourceState.mines:[];
    for(let index=0;index<countryMines.length;index++){
      const key=String(countryMines[index]?.occurrenceKey||'');
      if(key&&!mineIndexByOccurrence.has(key))mineIndexByOccurrence.set(key,index);
    }
    const initialStoredBatchIds=Array.isArray(resourceState?.warehouse?.storedBatchIds)
      ?resourceState.warehouse.storedBatchIds:[];
    const warehouseStoredBatchIdsSet=new Set(initialStoredBatchIds.map(String));
    // These are the live country arrays. Numeric child-path writes append in place;
    // retention compaction replaces an array only on the final slice, after which
    // this transient context is immediately released.
    extractionHistoryIndexCaches.set(cacheId,{countryId:c,productionPeriodId:periodId,productionPeriodTurn:periodTurn,
      mineProductionLedger,batches,extractionLedger,mineProductionPeriodIndex,
      firstPositiveProductionByOccurrence:mineProductionPeriodIndex.firstPositiveProductionByOccurrence,
      committedProductionByOccurrence:mineProductionPeriodIndex.committedProductionByOccurrence,
      existingBatchById,extractionRecordByIdAndOccurrence,canonicalRows,canonicalSiteExtractionIndex,
      canonicalTotalWindowCapacityByResource,
      mineSiteControllers,controllerKeyBySiteId,siteIdByOccurrence,
      mines:countryMines,mineIndexByOccurrence,warehouseStoredBatchIdsSet,
      warehouseStoredBatchIdsNextIndex:initialStoredBatchIds.length});
    extractionHistoryIndexCacheBuildCount++;
    while(extractionHistoryIndexCaches.size>8)
      extractionHistoryIndexCaches.delete(extractionHistoryIndexCaches.keys().next().value);
    return cacheId;
  }
  function getExtractionHistoryIndexCache(cacheId,countryId,productionPeriodId){
    const cache=extractionHistoryIndexCaches.get(String(cacheId||''));
    if(!cache||cache.countryId!==canonical(countryId)||cache.productionPeriodId!==String(productionPeriodId||''))return null;
    extractionHistoryIndexCacheHitCount++;
    return cache;
  }
  function rememberCommittedExtractionHistory(cacheId,countryId,productionPeriodId,productionPeriodTurn,dispatchResult){
    const cache=extractionHistoryIndexCaches.get(String(cacheId||''));
    if(!cache||cache.countryId!==canonical(countryId)||cache.productionPeriodId!==String(productionPeriodId||'')||
       dispatchResult?.status!=='APPLIED'||dispatchResult?.result?.accepted===false)return;
    const records=dispatchResult?.result?.records||dispatchResult?.records||[];
    if(!Array.isArray(records))return;
    for(const record of records){
      const occurrenceKey=String(record?.occurrenceKey||record?.mineId||'').trim();
      if(!occurrenceKey)continue;
      const quantity=n(record?.approvedQuantity??record?.quantity)||0;
      const batch=record?.producedBatch||record?.batch||null;
      const batchId=String(batch?.batchId||record?.batchId||'').trim();
      if(batchId&&!cache.warehouseStoredBatchIdsSet.has(batchId)){
        cache.warehouseStoredBatchIdsSet.add(batchId);
        cache.warehouseStoredBatchIdsNextIndex+=1;
      }
      const extractionId=String(record?.extractionId||record?.productionId||'').trim();
      const extractionRecordKey=extractionId+'\\u0000'+occurrenceKey;
      if(quantity>0&&!cache.committedProductionByOccurrence.has(occurrenceKey)){
        const ledgerRow={productionId:extractionId,mineId:occurrenceKey,occurrenceKey,
          siteReferenceKey:record?.siteReferenceKey||null,mineName:record?.siteName||null,
          depositKey:record?.depositKey||null,resourceId:record?.resourceId||batch?.resourceId||null,
          quantity,unit:batch?.unit||null,purity:batch?.purity??null,gradePercent:batch?.grade??null,
          batchId,warehouseId:batch?.warehouseId||null,
          turn:n(record?.simulationTurn)??productionPeriodTurn,
          productionPeriodId:String(record?.productionPeriodId||productionPeriodId),
          reserveBefore:n(record?.reserveBefore?.residualQuantity),reserveAfter:n(record?.reserveAfter?.residualQuantity),
          status:record?.status||'COMMITTED',sourceDatasetId:record?.provenance?.sourceDatasetId||null,
          sourceAuthority:record?.provenance?.sourceAuthority||'UNOBSERVED',
          simulationGenerated:!!record?.simulationGenerated};
        if(!cache.firstPositiveProductionByOccurrence.has(occurrenceKey))
          cache.firstPositiveProductionByOccurrence.set(occurrenceKey,ledgerRow);
        if(batchId)cache.committedProductionByOccurrence.set(occurrenceKey,ledgerRow);
        if(!cache.mineProductionPeriodIndex.rowKeys.has(occurrenceKey)){
          cache.mineProductionPeriodIndex.rowKeys.add(occurrenceKey);
          cache.mineProductionPeriodIndex.positiveRows.push(ledgerRow);
        }
      }
      // The committed StateTransaction already appended these rows to the live
      // arrays. Update only the identity indexes; pushing here would duplicate data.
      if(batchId&&batch&&!cache.existingBatchById.has(batchId))
        cache.existingBatchById.set(batchId,batch);
      if(extractionId&&!cache.extractionRecordByIdAndOccurrence.has(extractionRecordKey))
        cache.extractionRecordByIdAndOccurrence.set(extractionRecordKey,{...record,producedBatch:batch});
      extractionHistoryIndexRowsReused++;
    }
  }
  function extractHandler(cmd,ctx){
    const requestedPeriodTurn=n(cmd?.payload?.productionPeriodTurn);
    const productionPeriodTurn=requestedPeriodTurn===null?turn():requestedPeriodTurn;
    const productionPeriodId=String(cmd?.payload?.productionPeriodId||('GAME_DAY_'+productionPeriodTurn)).trim();
    if(!Number.isSafeInteger(productionPeriodTurn)||productionPeriodTurn<0||productionPeriodTurn>turn()||
       !productionPeriodId||productionPeriodId.length>192)
      return{accepted:false,reason:'PRODUCTION_PERIOD_IDENTITY_INVALID'};
    const c=canonical(ctx.countryId),r=g.__OmegaResourceReserveRegistry,p5=g.GSRSK_Part05||g.GSRSK_ResourceReserveExtractionEngine;
    const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
    if(strategicPolicy&&strategicPolicy.diagnostics?.().rulesLoaded!==true)return{accepted:false,reason:'STRATEGIC_RESOURCE_POLICY_RULES_NOT_READY'};
    if(!r||!p5?.ExtractionRequest||!p5?.executeExtraction)return{accepted:false,reason:'PART05_RESOURCE_EXTRACTION_UNAVAILABLE'};
    const extractionHistoryIndex=getExtractionHistoryIndexCache(
      cmd?.payload?.extractionIndexCacheId,c,productionPeriodId);
    // Mining state and cumulative totals are large occurrence-keyed maps.
    // Read them without cloning and stage only the mine rows changed by this slice.
    const readOnlyStatePath=path=>typeof ctx.stateTransaction['peek']==='function'
      ?ctx.stateTransaction['peek'](path)
      :ctx.stateTransaction.get(path);
    const current=readOnlyStatePath('resource.mineStates')||{};
    const mineStateWrites=new Map();
    const production=ctx.stateTransaction.get('resource.production')||{};
    const previousExtractionTurn=n(ctx.stateTransaction.get('resource.lastExtractionTurn'));
    if(previousExtractionTurn!==productionPeriodTurn){
      for(const key of Object.keys(production))production[key]=0;
      ctx.stateTransaction.set('resource.lastExtractionTurn',productionPeriodTurn);
    }
    const inventory=ctx.stateTransaction.get('resource.inventory')||{};
    const reserves=ctx.stateTransaction.get('resource.reserves')||{};
    // Multi-slice runs keep their opening histories in the country-day index.
    // Each transaction carries only rows newly produced by its current slice.
    const extractionLedgerSnapshot=extractionHistoryIndex?[]:ctx.stateTransaction.get('resource.extractionLedger');
    const ledger=Array.isArray(extractionLedgerSnapshot)?extractionLedgerSnapshot:[];
    const mineProductionLedgerSnapshot=extractionHistoryIndex?[]:ctx.stateTransaction.get('resource.mineProductionLedger');
    const mineProductionLedger=Array.isArray(mineProductionLedgerSnapshot)?mineProductionLedgerSnapshot:[];
    const mineOutputTotals=readOnlyStatePath('resource.mineOutputTotals')||{};
    const mineOutputTotalWrites=new Map();
    const existingBatchesSnapshot=extractionHistoryIndex?[]:ctx.stateTransaction.get('resource.batches');
    const existingBatches=Array.isArray(existingBatchesSnapshot)?existingBatchesSnapshot:[];
    // Read the large keyed maps without cloning them. Each extraction transaction
    // stages only the entries it actually changes, avoiding a full historical-map
    // copy and commit for every small mobile slice.
    // Production StateTransaction supports a zero-copy peek. Keep a safe
    // compatibility fallback for older harnesses/adapters that expose only get/set.
    const existingInventoryLots=readOnlyStatePath('resource.inventoryLots')||{};
    const inventoryLotWrites=new Map();
    const existingMinePaths=readOnlyStatePath('resource.minePaths')||{};
    const minePathWrites=new Map();
    const readMinePath=key=>{
      const normalized=String(key||'');
      return minePathWrites.has(normalized)?minePathWrites.get(normalized):existingMinePaths[normalized];
    };
    const cloneMinePath=key=>{
      const path=readMinePath(key);
      return path&&typeof path==='object'?clone(path):null;
    };
    const writeMinePath=(key,path)=>minePathWrites.set(String(key||''),path);
    const existingMineOutputs=readOnlyStatePath('resource.mineOutputs')||{};
    const mineOutputWrites=new Map();
    const writeMineOutput=(key,row)=>mineOutputWrites.set(String(key||''),row);
    const writeKeyedResourceRows=(path,base,writes)=>{
      if(!writes.size)return;
      const entries=[...writes.entries()];
      if(entries.some(([key])=>{
        const normalized=String(key||'');
        return!normalized||normalized.includes('.')||normalized==='__proto__'||normalized==='constructor';
      })){
        const merged={...(base&&typeof base==='object'?base:{})};
        for(const [key,value] of entries)Object.defineProperty(merged,key,{
          value,writable:true,enumerable:true,configurable:true
        });
        ctx.stateTransaction.set(path,merged);
        return;
      }
      for(const [key,value] of entries)ctx.stateTransaction.set(path+'.'+key,value);
    };
    const liveWarehouse=readOnlyStatePath('resource.warehouse');
    const warehouse=liveWarehouse&&typeof liveWarehouse==='object'?{
      ...liveWarehouse,
      availableByResource:liveWarehouse.availableByResource&&typeof liveWarehouse.availableByResource==='object'
        ?{...liveWarehouse.availableByResource}:{},
      // Keep the existing potentially large ID array read-only; appends are staged below.
      storedBatchIds:Array.isArray(liveWarehouse.storedBatchIds)?liveWarehouse.storedBatchIds:[],
      receipts:Array.isArray(liveWarehouse.receipts)?liveWarehouse.receipts:[]
    }:{
      warehouseId:'WH-'+c+'-RAW',countryId:c,type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',
      locationNodeKey:'WAREHOUSE:'+c+':RAW',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[],lastReceiptTurn:null
    };
    const warehouseStoredBatchIdsSet=extractionHistoryIndex?.warehouseStoredBatchIdsSet||
      new Set(warehouse.storedBatchIds.map(String));
    const warehouseStoredBatchIdsNextIndex=extractionHistoryIndex?.warehouseStoredBatchIdsNextIndex??
      warehouse.storedBatchIds.length;
    const warehouseAvailableByResourceWrites=new Map();
    const warehouseStoredBatchIdsPending=new Set(),warehouseStoredBatchIdWrites=[];
    // Stage only new receipts. Re-copying retained history for each two-row
    // mobile slice made extraction work grow with both history size and slice count.
    const warehouseReceiptWrites=[];
    
    const persistedMineStates=current;
    const explicitOccurrenceKeys=new Set(Array.isArray(cmd?.payload?.occurrenceKeys)?cmd.payload.occurrenceKeys.map(String):[]);
    const canonicalRows=occurrenceRows(c,explicitOccurrenceKeys.size?explicitOccurrenceKeys:null);
    let canonicalSiteExtractionIndex=extractionHistoryIndex?.canonicalSiteExtractionIndex;
    if(!canonicalSiteExtractionIndex||extractionHistoryIndex?.canonicalRows!==canonicalRows){
      canonicalSiteExtractionIndex=getCanonicalSiteExtractionIndex(c,canonicalRows);
      if(extractionHistoryIndex){
        extractionHistoryIndex.canonicalRows=canonicalRows;
        extractionHistoryIndex.canonicalSiteExtractionIndex=canonicalSiteExtractionIndex;
      }
    }
    const siteRows=siteExecutionRows(c,{
      mineStates:persistedMineStates,requestedOccurrenceKeys:[...explicitOccurrenceKeys],
      siteIdByOccurrence:extractionHistoryIndex?.siteIdByOccurrence,
      canonicalSiteExtractionIndex
    },canonicalRows);
    const canonicalOccurrenceKeys=canonicalSiteExtractionIndex.occurrenceKeys;
    const signature=row=>[
      canonical(c),String(row?.resourceId||'').toLowerCase(),
      String(row?.depositName||row?.rawDeposit?.name||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'')
    ].join('|');
    const siteResourceSignature=row=>[
      canonical(row?.countryId||row?.rawDeposit?.countryCode||c),
      tok(row?.resourceId),normalizeExtractionPhysicalSiteName(row?.depositName||row?.rawDeposit?.name||'')
    ].join('|');
    const siteDirectResourceSignature=row=>{
      const direct=String(row?.siteReferenceKey||row?.siteId||row?.rawDeposit?.siteId||'').trim().toUpperCase();
      return direct?[canonical(row?.countryId||c),tok(row?.resourceId),'ID:'+direct].join('|'):'';
    };
    const rowSeen=new Set(),rows=[];
    let candidateRows;
    if(explicitOccurrenceKeys.size){
      const selectedCanonicalRows=[...explicitOccurrenceKeys]
        .map(key=>canonicalSiteExtractionIndex.byOccurrenceKey.get(key))
        .filter(Boolean)
        .sort((a,b)=>canonicalSiteExtractionIndex.positionByOccurrenceKey.get(String(a.occurrenceKey))-
          canonicalSiteExtractionIndex.positionByOccurrenceKey.get(String(b.occurrenceKey)));
      candidateRows=selectedCanonicalRows.concat(siteRows);
    }else{
      candidateRows=canonicalRows.concat(siteRows);
    }
    for(const row of candidateRows){
      const key=String(row?.occurrenceKey||'');
      if(!key||rowSeen.has(key))continue;
      const isCanonicalOccurrence=canonicalOccurrenceKeys.has(key);
      const isExplicitDedicatedGameplaySite=explicitOccurrenceKeys.has(key);
      const duplicatesStructuredDeposit=row?.assetType==='MINE_SITE'&&(
        canonicalSiteExtractionIndex.canonicalSignatures.has(signature(row))||
        canonicalSiteExtractionIndex.canonicalSiteResourceKeys.has(siteResourceSignature(row))||
        canonicalSiteExtractionIndex.canonicalDirectSiteResourceKeys.has(siteDirectResourceSignature(row))||
        (row?.linkedDepositId&&canonicalSiteExtractionIndex.canonicalDepositKeys.has(String(row.linkedDepositId).trim()))
      );
      if(!isCanonicalOccurrence&&row?.assetType==='MINE_SITE'&&!isExplicitDedicatedGameplaySite&&duplicatesStructuredDeposit)continue;
      rowSeen.add(key);rows.push(row);
    }
    const selected=explicitOccurrenceKeys.size
      ?rows.filter(x=>explicitOccurrenceKeys.has(String(x?.occurrenceKey||''))):rows;
    // A multi-slice country-day extraction reuses its opening history indexes.
    // Standalone/manual extraction retains the authoritative one-pass fallback.
    let firstPositiveProductionByOccurrence=extractionHistoryIndex?.firstPositiveProductionByOccurrence;
    let committedProductionByOccurrence=extractionHistoryIndex?.committedProductionByOccurrence;
    let existingBatchById=extractionHistoryIndex?extractionHistoryIndex.existingBatchById:null;
    const sliceBatchById=new Map();
    let extractionRecordByIdAndOccurrence=extractionHistoryIndex?.extractionRecordByIdAndOccurrence;
    const extractionTurn=productionPeriodTurn;
    if(!extractionHistoryIndex){
      firstPositiveProductionByOccurrence=new Map();committedProductionByOccurrence=new Map();
      for(const row of mineProductionLedger){
        const key=String(row?.occurrenceKey||row?.mineId||'').trim();
        if(!key||(row?.productionPeriodId?String(row.productionPeriodId)!==productionPeriodId:
          (productionPeriodId!=='GAME_DAY_'+productionPeriodTurn||n(row?.turn??row?.simulationTurn)!==extractionTurn))||(n(row?.quantity)||0)<=0)continue;
        if(!firstPositiveProductionByOccurrence.has(key))firstPositiveProductionByOccurrence.set(key,row);
        if(String(row?.batchId||'').trim()&&!committedProductionByOccurrence.has(key))
          committedProductionByOccurrence.set(key,row);
      }
      existingBatchById=new Map();
      for(const batch of existingBatches){
        const batchId=String(batch?.batchId||'');
        if(!existingBatchById.has(batchId))existingBatchById.set(batchId,batch);
      }
      extractionRecordByIdAndOccurrence=new Map();
      for(const row of ledger){
        const key=String(row?.extractionId||'')+'\\u0000'+String(row?.occurrenceKey||'');
        if(!extractionRecordByIdAndOccurrence.has(key))extractionRecordByIdAndOccurrence.set(key,row);
      }
    }
    const extracted=[];
    const replayedRecords=[];
    const blocked=[];
    const pendingFiscalRecords=[];
    const mineSiteControllers=extractionHistoryIndex?.mineSiteControllers||readOnlyStatePath('resource.mineSiteControllers')||{};
    // Do not clone the complete country mine register for every tiny extraction
    // slice. Read the stable array without mutation and stage only changed rows.
    const liveMines=readOnlyStatePath('resource.mines');
    const mines=Array.isArray(liveMines)?liveMines:[];
    const mineRecordWrites=new Map();
    const mineRecordAt=index=>mineRecordWrites.has(index)?mineRecordWrites.get(index):mines[index];
    // Capacity and demand are both expressed as rates per day, while extraction
    // commits one simulation-step quantity. Keep production and consumption on
    // the same time window; legacy harnesses without a clock retain a daily tick.
    const windowHours=simulationWindowHours(),turnDays=windowHours/DAY_HOURS;
    const consumption=ctx.stateTransaction.get('resource.consumption')||{};
    const exportDemand=ctx.stateTransaction.get('resource.exportDemand')||ctx.stateTransaction.get('trade.exportDemand')||{};
    const valueForResource=(obj,resourceId)=>{if(!obj||typeof obj!=='object')return null;if(Object.prototype.hasOwnProperty.call(obj,resourceId))return n(obj[resourceId]);const wanted=tok(resourceId);for(const k of Object.keys(obj))if(tok(k)===wanted)return n(obj[k]);return null;};
    const demandTargetByResource={},windowCapacityByOccurrence={},
      totalWindowByResource=extractionHistoryIndex
        ?{...(extractionHistoryIndex.canonicalTotalWindowCapacityByResource||{})}:{};
    // Canonical mine capacity is aggregated once when the country-day context opens.
    // Only this slice's selected profile-derived rows need to be added here.
    for(const row of rows){
      let capWindow=0;try{capWindow=n(row?.capacity?.computeWindowCapacity?.(windowHours)?.windowCapacity)||0;}catch(_){capWindow=(n(row?.capacity?.activeRate)||n(row?.capacity?.nominalRate)||0)*turnDays;}
      windowCapacityByOccurrence[row.occurrenceKey]=Math.max(0,capWindow);
      const rr=rid(row?.resourceId);
      if(!extractionHistoryIndex||!canonicalOccurrenceKeys.has(String(row?.occurrenceKey||'')))
        totalWindowByResource[rr]=(totalWindowByResource[rr]||0)+Math.max(0,capWindow);
      const domestic=valueForResource(consumption,rr),foreign=valueForResource(exportDemand,rr);
      if(domestic!==null||foreign!==null)demandTargetByResource[rr]=Math.max(0,((domestic||0)+(foreign||0))*turnDays);
    }
    let remainingDemandByResource={...demandTargetByResource};
    const controllerKeyBySiteId=extractionHistoryIndex?.controllerKeyBySiteId instanceof Map
      ?extractionHistoryIndex.controllerKeyBySiteId
      :new Map(Object.entries(mineSiteControllers).map(([key,controller])=>
        [String(controller?.siteReferenceKey||key),key]));
    const allSiteKeys=explicitOccurrenceKeys.size
      ?[...new Set([...explicitOccurrenceKeys].map(key=>{
        const mine=persistedMineStates[key]||{};
        const siteId=String(mine.siteReferenceKey||mine.siteId||mine.sourceSiteId||'');
        return siteId?controllerKeyBySiteId.get(siteId):null;
      }).filter(Boolean))]
      :Object.keys(mineSiteControllers);
    // Only records touched by this extraction slice need period-ID finalization.
    // Scanning every historical output/path after every small slice makes later
    // game days progressively slower as their retained ledgers and path stages grow.
    const touchedMinePathStageOffsets=new Map();
    const rememberMinePathStageOffset=(key,path)=>{
      const normalized=String(key||'');
      if(!normalized||touchedMinePathStageOffsets.has(normalized))return;
      touchedMinePathStageOffsets.set(normalized,Array.isArray(path?.stages)?path.stages.length:0);
    };
    for(const key of allSiteKeys){
      rememberMinePathStageOffset(key,readMinePath(key));
    }
    for(const occurrence of selected){
      const occurrenceKey=String(occurrence?.occurrenceKey||'');
      const siteKey=String(occurrence?.siteReferenceKey||'');
      if(occurrenceKey)rememberMinePathStageOffset(occurrenceKey,readMinePath(occurrenceKey));
      if(siteKey)rememberMinePathStageOffset(siteKey,readMinePath(siteKey));
    }
    for(const siteKey of allSiteKeys){
      const controller=mineSiteControllers[siteKey];
      const hasExecutable=Array.isArray(controller.linkedOccurrenceKeys)&&controller.linkedOccurrenceKeys.length>0;
      const pathId=controller.pathId||('MINE_PATH:'+c+':'+siteKey);
      const priorPath=readMinePath(siteKey);
      const path=priorPath&&typeof priorPath==='object'?clone(priorPath):{
        pathId,siteReferenceKey:siteKey,siteName:controller.siteName,countryId:c,resourceId:null,
        sourceCountryId:c,destinationCountryId:c,stages:[],status:hasExecutable?'CONTROLLER_ONLY':'BLOCKED_MISSING_QUANTITATIVE_DATA',
        linkedOccurrenceKeys:Array.isArray(controller.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys.map(String):[],lastTurn:null,batchIds:[],inventoryAllocations:[]
      };
      if(!Array.isArray(path.stages))path.stages=[];
      if(!Array.isArray(path.batchIds))path.batchIds=[];
      if(!Array.isArray(path.inventoryAllocations))path.inventoryAllocations=[];
      path.linkedOccurrenceKeys=Array.isArray(controller.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys.map(String):[];
      if(path.batchIds.length===0&&hasExecutable&&path.status==='READY')path.status='CONTROLLER_ONLY';
      if(path.batchIds.length===0&&!hasExecutable){
        path.status='BLOCKED_MISSING_QUANTITATIVE_DATA';
        path.blockReason='SITE_REFERENCE_HAS_NO_QUANTITATIVE_MINE_RECORD';
      }
      if(path.stages.length===0)path.stages.push({stage:'SITE_CONTROLLER_SCAN',turn:productionPeriodTurn,status:hasExecutable?'EXECUTABLE':'BLOCKED_MISSING_QUANTITATIVE_DATA'});
      path.lastTurn=productionPeriodTurn;
      writeMinePath(siteKey,path);
      if(!hasExecutable){
        writeMineOutput(siteKey,{
          siteReferenceKey:siteKey,siteName:controller.siteName,countryId:c,simulationTurn:productionPeriodTurn,
          producedQuantity:0,status:'BLOCKED_MISSING_QUANTITATIVE_DATA',
          blockReason:'SITE_REFERENCE_HAS_NO_QUANTITATIVE_MINE_RECORD',
          pathId
        });
      }
    }
    for(const x of selected){
      const pathId='MINE_PATH:'+c+':'+String(x.occurrenceKey);
      const priorOccurrencePath=readMinePath(x.occurrenceKey);
      const existingPath=priorOccurrencePath&&typeof priorOccurrencePath==='object'?clone(priorOccurrencePath):{
        pathId,occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,countryId:c,resourceId:x.resourceId,
        sourceCountryId:c,destinationCountryId:c,stages:[],status:'READY',lastTurn:null,batchIds:[],inventoryAllocations:[]
      };
      if(!Array.isArray(existingPath.stages))existingPath.stages=[];
      if(!Array.isArray(existingPath.batchIds))existingPath.batchIds=[];
      if(!Array.isArray(existingPath.inventoryAllocations))existingPath.inventoryAllocations=[];
      const currentTurn=productionPeriodTurn;
      if(!existingPath.stages.some(stage=>stage.stage==='EXTRACTION_SCAN'&&n(stage.turn)===currentTurn))
        existingPath.stages.push({stage:'EXTRACTION_SCAN',turn:currentTurn});
      existingPath.lastTurn=currentTurn;
      writeMinePath(x.occurrenceKey,existingPath);
      const occurrenceKey=String(x.occurrenceKey);
      const alreadyExtractedThisTurn=committedProductionByOccurrence.has(occurrenceKey);
      // Replay the already committed extraction event for downstream logistics retries; never re-add its stock.
      if(alreadyExtractedThisTurn){
        const priorRecord=firstPositiveProductionByOccurrence.get(occurrenceKey);
        const priorBatchId=String(priorRecord?.batchId||'');
        const priorBatch=existingBatchById.get(priorBatchId);
        if(priorRecord&&priorBatch){
          const committedRecord=extractionRecordByIdAndOccurrence.get(
            String(priorRecord.productionId||'')+'\\u0000'+occurrenceKey
          );
          replayedRecords.push(committedRecord?{...clone(committedRecord),producedBatch:clone(priorBatch)}:{
            extractionId:String(priorRecord.productionId||('EXT-'+productionPeriodTurn+'-'+c+'-'+String(x.occurrenceKey))),
            countryId:c,simulationTurn:productionPeriodTurn,occurrenceKey:x.occurrenceKey,
            siteReferenceKey:x.siteReferenceKey||null,siteName:x.depositName||null,
            siteType:x.assetType||x.siteType||null,depositKey:x.depositKey,resourceId:resource,
            approvedQuantity:n(priorRecord.quantity)||0,status:priorRecord.status||'COMMITTED',
            simulationGenerated:!!priorRecord.simulationGenerated,producedBatch:clone(priorBatch),
            provenance:{sourceAuthority:priorRecord.sourceAuthority||'UNOBSERVED'}
          });
          if(!existingPath.stages.some(stage=>stage.stage==='EXTRACTION_REPLAYED_ALREADY_COMMITTED'&&
            stage.turn===productionPeriodTurn&&String(stage.batchId||'')===priorBatchId)){
            existingPath.stages.push({stage:'EXTRACTION_REPLAYED_ALREADY_COMMITTED',turn:productionPeriodTurn,
              batchId:priorBatchId,quantity:n(priorRecord.quantity)||0});
          }
          writeMinePath(x.occurrenceKey,existingPath);
          continue;
        }
      }
      const markPathBlocked=(reason,details={})=>{
        const blockedTurn=productionPeriodTurn;
        existingPath.status='BLOCKED';existingPath.blockReason=String(reason||'EXTRACTION_NOT_APPROVED');
        if(!existingPath.stages.some(stage=>stage.stage==='EXTRACTION_BLOCKED'&&
          n(stage.turn)===blockedTurn&&String(stage.reason||'')===existingPath.blockReason)){
          existingPath.stages.push({stage:'EXTRACTION_BLOCKED',turn:blockedTurn,status:'BLOCKED',reason:existingPath.blockReason,...clone(details)});
        }
        existingPath.lastTurn=blockedTurn;writeMinePath(x.occurrenceKey,existingPath);
        const siteKey=String(x.siteReferenceKey||''),sitePath=siteKey&&siteKey!==String(x.occurrenceKey)?cloneMinePath(siteKey):null;
        if(sitePath&&!(sitePath.batchIds||[]).length){
          sitePath.status='BLOCKED';sitePath.blockReason=existingPath.blockReason;
          sitePath.stages=Array.isArray(sitePath.stages)?sitePath.stages:[];
          if(!sitePath.stages.some(stage=>stage.stage==='LINKED_OCCURRENCE_BLOCKED'&&
            n(stage.turn)===blockedTurn&&String(stage.occurrenceKey||'')===String(x.occurrenceKey)&&
            String(stage.reason||'')===existingPath.blockReason)){
            sitePath.stages.push({stage:'LINKED_OCCURRENCE_BLOCKED',turn:blockedTurn,status:'BLOCKED',occurrenceKey:x.occurrenceKey,reason:existingPath.blockReason});
          }
          sitePath.lastTurn=blockedTurn;writeMinePath(siteKey,sitePath);
        }
      };
      const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
      const policySiteId=String(x.siteReferenceKey||x.rawDeposit?.siteId||x.rawDeposit?.siteReferenceKey||'').trim();
      if(policySiteId&&strategicPolicy?.siteAvailableForExtraction){
        const siteGate=strategicPolicy.siteAvailableForExtraction(c,policySiteId);
        if(siteGate&&!siteGate.allowed){
          const reason={occurrenceKey:x.occurrenceKey,siteId:policySiteId,resourceId:x.resourceId,reason:siteGate.reason||'SITE_EXPLORATION_GATE_BLOCKED'};
          blocked.push(reason);writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,siteReferenceKey:policySiteId,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason});
          markPathBlocked(reason.reason,{siteId:policySiteId});continue;
        }
      }
      const reserve=r.getReserveState(x.occurrenceKey)||x.reserveState;
      if(!reserve){
        const reason={occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason:'RESERVE_STATE_UNAVAILABLE'};
        blocked.push(reason);
        writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason});
        markPathBlocked(reason.reason);continue;
      }
      if(reserve.residualQuantity<=0){
        const reason={occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason:'RESERVE_EXHAUSTED'};
        blocked.push(reason);
        writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason,residualQuantity:n(reserve.residualQuantity)||0});
        markPathBlocked(reason.reason,{residualQuantity:n(reserve.residualQuantity)||0});continue;
      }
      const operationalStatus=String(reserve.operationalStatus||'').toUpperCase().replace(/[^A-Z0-9]+/g,'_');
      const sourceStatus=String(x.rawDeposit?.status||'').toUpperCase().replace(/[^A-Z0-9]+/g,'_');
      const isExplicitlyNonOperational=status=>(/(^|_)(INACTIVE|NOT_ACTIVE|HISTORICAL|HISTORICALLY|CARE_AND_MAINTENANCE|SUSPEND|SUSPENDED|BLOCKED|CLOSED|ABANDON|ABANDONED|DEPLETED|DEVELOPMENT|RESTARTING|CESSATION_OF_PRODUCTION|DISRUPTED|NOT_APPLICABLE|NO_CURRENT_CONCESSION|PERMIT_PROCESSING|RESOURCE_IDENTITY_UNVERIFIED|DISPUTED_OPERATION|RESTRICTED)(_|$)/.test(status));
      const isOperationalStatus=status=>!isExplicitlyNonOperational(status)&&
        /(^|_)(ACTIVE_EXTRACTION|ACTIVE_PRODUCING|ACTIVE|DEPLETING|RESERVE_DEPLETING|OPERATING|RUNNING|PRODUCING)(_|$)/.test(status);
      // Negative operational evidence wins. In particular HISTORICAL_INACTIVE must not match
      // a plain substring search for ACTIVE.
      // A commissioned in-game mine has gameplay authorization independently of the
      // preserved real-world operational status. Never rewrite the source evidence.
      const commissionedMineAsset=(Array.isArray(state()?.resource?.[c]?.mineAssets)?state().resource[c].mineAssets:[])
        .find(asset=>String(asset?.siteId||'')===String(policySiteId||x.siteReferenceKey||'')&&
          String(asset?.status||'').toUpperCase()==='OPERATIONAL');
      const operational=!!commissionedMineAsset||
        (!isExplicitlyNonOperational(operationalStatus)&&!isExplicitlyNonOperational(sourceStatus)&&
        (isOperationalStatus(operationalStatus)||isOperationalStatus(sourceStatus)));
      if(!operational){
        const reason={occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason:'MINE_NOT_OPERATIONAL',operationalStatus:operationalStatus||'UNKNOWN',sourceStatus:sourceStatus||null};
        blocked.push(reason);
        writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason,operationalStatus:operationalStatus||'UNKNOWN',sourceStatus:sourceStatus||null,residualQuantity:n(reserve.residualQuantity)||0});
        markPathBlocked(reason.reason,{operationalStatus:operationalStatus||'UNKNOWN',sourceStatus:sourceStatus||null});continue;
      }
      let capacity=x.isSimulationGenerated?x.capacity:null;try{if(!capacity)capacity=r.getCapacityForOccurrence(x.occurrenceKey);}catch(_){}
      if(!capacity){
        const reason={occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason:'EXTRACTION_CAPACITY_UNAVAILABLE'};
        blocked.push(reason);
        writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason,residualQuantity:n(reserve.residualQuantity)||0});
        markPathBlocked(reason.reason);continue;
      }
      let windowQuantity=0;try{windowQuantity=n(capacity.computeWindowCapacity(windowHours)?.windowCapacity)||0;}catch(_){windowQuantity=(n(capacity.activeRate)||n(capacity.nominalRate)||0)*turnDays;}
      const environmentalMultiplier=strategicPolicy?.extractionMultiplier?.(c,policySiteId||x.occurrenceKey,x.resourceId,ctx.stateTransaction);
      if(n(environmentalMultiplier)!==null)windowQuantity*=Math.max(0,Math.min(1,n(environmentalMultiplier)));
      const resourceKey=rid(x.resourceId),demandConstrained=Object.prototype.hasOwnProperty.call(demandTargetByResource,resourceKey)&&Number(demandTargetByResource[resourceKey])>0;
      if(demandConstrained){
        const aggregateCapacity=Math.max(totalWindowByResource[resourceKey]||0,0);
        const turnDemand=Math.max(0,remainingDemandByResource[resourceKey]||0);
        // Allocate against the original country target, not the shrinking remainder.
        // Using turnDemand * share here repeatedly compounds the share and silently
        // under-produces when several deposits feed the same national demand.
        const countryTarget=Math.max(0,demandTargetByResource[resourceKey]||0);
        const siteShare=aggregateCapacity>0?windowCapacityByOccurrence[x.occurrenceKey]/aggregateCapacity:0;
        const proportionalTarget=countryTarget*siteShare;
        const allocation=aggregateCapacity>0?Math.min(windowQuantity,proportionalTarget,turnDemand):0;
        windowQuantity=Math.max(0,allocation);
        remainingDemandByResource[resourceKey]=Math.max(0,turnDemand-windowQuantity);
      }
      if(windowQuantity<=0){
        const reason={occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason:'EXTRACTION_OUTPUT_RATE_UNAVAILABLE'};
        blocked.push(reason);
        writeMineOutput(x.occurrenceKey,{occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,resourceId:x.resourceId,simulationTurn:productionPeriodTurn,producedQuantity:0,status:'BLOCKED',blockReason:reason.reason,residualQuantity:n(reserve.residualQuantity)||0});
        markPathBlocked(reason.reason);continue;
      }
      const request=new p5.ExtractionRequest({
        occurrenceKey:x.occurrenceKey,requestedQuantity:windowQuantity,requestedUnit:reserve.unit,
        requestedPeriod:p5.TemporalWindowUnit?.PER_DAY||'PER_DAY',assetReference:capacity.assetReference,
        expectedStateVersion:n(reserve.stateVersion)||1,simulationTick:productionPeriodTurn,timeWindowDurationHours:windowHours,
        extractionMethod:p5.ExtractionMethodEnum?.UNKNOWN||'UNKNOWN',
        provenance:{sourceSubsystem:'OMEGA_RESOURCE_ENDOWMENT_RUNTIME',sourceId:x.depositKey,timestamp:0,
          sourceAuthority:x.isSimulationGenerated?'SIMULATED':'OBSERVED',sourceDatasetId:x.sourceDatasetId||x.rawDeposit?.sourceDatasetId||null,
          quantityAuthority:x.isSimulationGenerated?'SIMULATED':'OBSERVED',effortUtilization:n(x.capacity?.utilization??x.capacity?.effortUtilization??0.85)}
      });
      let result;
      try{
        result=p5.executeExtraction(request,reserve,{
          capacity,identityRegistry:g.__OmegaResourceIdentityRegistry,
          accessibilityState:r.accessibilityStates?.get?.(x.occurrenceKey)||undefined,
          recoverabilityModel:r.getRecoverabilityModelForResource?.(x.resourceTypeKey)||undefined,
          overdrawPolicy:p5.OverdrawPolicyEnum?.CAP||'CAP'
        });
      }catch(error){
        const reason=String(error?.message||error);
        blocked.push({occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason});
        markPathBlocked(reason,{error:true});continue;
      }
      if(!result||![p5.ExtractionResultStatus?.APPROVED||'APPROVED',p5.ExtractionResultStatus?.PARTIALLY_APPROVED||'PARTIALLY_APPROVED'].includes(result.status)){
        const reason=result?.diagnostics?.[0]?.message||result?.status||'EXTRACTION_NOT_APPROVED';
        blocked.push({occurrenceKey:x.occurrenceKey,resourceId:x.resourceId,reason});
        markPathBlocked(reason,{extractionStatus:result?.status||null});continue;
      }
      const q=n(result.approvedQuantity)||0,resource=x.resourceId;
      const predictedUnit=result.producedBatch?.unit||result.reserveAfter?.unit||x?.capacity?.unit||resourceDefinition(resource)?.unit||null;
      const carbonGate=strategicPolicy?.previewCarbonActivity?.(c,resource,q,predictedUnit,'RESOURCE_EXTRACTION',ctx,{
        activityId:'EXTRACTION-PREVIEW:'+c+':'+x.occurrenceKey+':T'+productionPeriodTurn,siteId:policySiteId||x.siteReferenceKey||null,sourceId:x.occurrenceKey
      });
      if(carbonGate&&carbonGate.allowed===false){
        const reason=carbonGate.reason||'CARBON_QUOTA_POLICY_BLOCKED_EXTRACTION';
        blocked.push({occurrenceKey:x.occurrenceKey,siteReferenceKey:policySiteId||null,resourceId:resource,reason,carbonGate:clone(carbonGate)});
        writeMineOutput(x.occurrenceKey,{countryId:c,occurrenceKey:x.occurrenceKey,siteReferenceKey:policySiteId||null,resourceId:resource,
          simulationTurn:productionPeriodTurn,status:'BLOCKED',blockReason:reason,approvedQuantity:0,carbonGate:clone(carbonGate)});
        markPathBlocked(reason,{carbonGate:clone(carbonGate)});continue;
      }
      const record={
        extractionId:'EXT-'+productionPeriodTurn+'-'+c+'-'+String(x.occurrenceKey).replace(/[^A-Z0-9:_-]/gi,'')+'-'+productionPeriodId.replace(/[^A-Z0-9:_-]/gi,''),
        countryId:c,simulationTurn:productionPeriodTurn,productionPeriodId,occurrenceKey:x.occurrenceKey,siteReferenceKey:x.siteReferenceKey||null,siteName:x.depositName||null,
        siteType:x.assetType||x.siteType||null,depositKey:x.depositKey,resourceId:resource,
        requestedQuantity:request.requestedQuantity,approvedQuantity:q,status:result.status,
        effortUtilization:n(x.capacity?.utilization??x.capacity?.effortUtilization??0.85),simulationGenerated:!!x.isSimulationGenerated,
        reserveBefore:clone(result.reserveBefore?.toJSON?.()||result.reserveBefore),
        reserveAfter:clone(result.reserveAfter?.toJSON?.()||result.reserveAfter),
        calculationTrace:clone(result.calculationTrace?.toJSON?.()||result.calculationTrace),
        transition:clone(result.transition?.toJSON?.()||result.transition),
        producedBatch:clone(result.producedBatch?.toJSON?.()||result.producedBatch),
        provenance:clone(result.provenance||request.provenance)
      };
      const batch=batchFromExtraction(x,record);
      const batchCheck=boundary()?.validateLocalBatch?.(batch,c);
      if(batchCheck&&!batchCheck.ok)throw new Error(batchCheck.reason||'RESOURCE_COUNTRY_BOUNDARY_VIOLATION');
      if(!batch.batchId||batch.quantity<=0)throw new Error('EXTRACTION_BATCH_CREATION_FAILED');
      const batchIdentity=String(batch.batchId);
      const conflictingBatch=sliceBatchById.get(batchIdentity)||existingBatchById.get(batchIdentity);
      if(conflictingBatch||Object.prototype.hasOwnProperty.call(existingInventoryLots,batch.batchId)||inventoryLotWrites.has(String(batch.batchId))){
        const reason='EXTRACTION_BATCH_ID_COLLISION';
        blocked.push({occurrenceKey:x.occurrenceKey,resourceId:resource,reason,batchId:batch.batchId});
        markPathBlocked(reason,{batchId:batch.batchId,existingOccurrenceKey:conflictingBatch?.occurrenceKey||null});
        continue;
      }
      r.registerReserveState(result.reserveAfter);
      production[resource]=(n(production[resource])||0)+q;
      inventory[resource]=(n(inventory[resource])||0)+q;
      reserves[resource]=n(result.reserveAfter.residualQuantity)||0;
      mineStateWrites.set(String(x.occurrenceKey),
        clone(result.reserveAfter.toJSON?.()||result.reserveAfter));
      existingBatches.push(batch);
      sliceBatchById.set(batchIdentity,batch);
      if(!extractionHistoryIndex)existingBatchById.set(batchIdentity,batch);
      if(typeof strategicPolicy?.recordExtractionImpactTx==='function'){
        const environmentalResult=strategicPolicy.recordExtractionImpactTx(ctx,{transactionId:batch.batchId,siteId:policySiteId||x.occurrenceKey,resourceId:resource,quantity:q,unit:batch.unit,batchId:batch.batchId,extractionId:record.extractionId});
        if(environmentalResult?.accepted===false&&environmentalResult.reason!=='ENVIRONMENTAL_RULES_UNAVAILABLE'){
          existingPath.stages.push({stage:'ENVIRONMENTAL_IMPACT',turn:productionPeriodTurn,status:'DEGRADED',reason:environmentalResult.reason||'ENVIRONMENTAL_IMPACT_NOT_RECORDED'});
        }
      }
      inventoryLotWrites.set(batchIdentity,{
        batchId:batch.batchId,resourceId:resource,countryId:c,sourceCountryId:c,originCountryId:c,
        destinationCountryId:c,warehouseId:batch.warehouseId,quantity:q,remainingQuantity:q,
        stage:'RAW_INVENTORY',purity:batch.purity,gradePercent:batch.grade,qualityState:clone(batch.qualityState),
        occurrenceKey:x.occurrenceKey,depositKey:x.depositKey,pathId,
        extractionReference:record.extractionId,simulationTurn:productionPeriodTurn,productionPeriodId,status:'AVAILABLE'
      });
      existingPath.stages.push({stage:'BATCH_CREATED',turn:productionPeriodTurn,batchId:batch.batchId,quantity:q});
      existingPath.batchIds.push(batch.batchId);
      existingPath.inventoryAllocations.push({batchId:batch.batchId,resourceId:resource,quantity:q,warehouseId:batch.warehouseId,turn:productionPeriodTurn,status:'ALLOCATED_TO_COUNTRY_INVENTORY'});
      existingPath.status='INVENTORY_AVAILABLE';existingPath.lastTurn=productionPeriodTurn;delete existingPath.blockReason;
      writeMinePath(x.occurrenceKey,existingPath);
      const sitePathKey=String(x.siteReferenceKey||'');
      const sitePath=sitePathKey&&sitePathKey!==String(x.occurrenceKey)?cloneMinePath(sitePathKey):null;
      if(sitePath){
        sitePath.batchIds=Array.isArray(sitePath.batchIds)?sitePath.batchIds:[];
        if(!sitePath.batchIds.includes(batch.batchId))sitePath.batchIds.push(batch.batchId);
        sitePath.inventoryAllocations=Array.isArray(sitePath.inventoryAllocations)?sitePath.inventoryAllocations:[];
        if(!sitePath.inventoryAllocations.some(a=>String(a?.batchId||'')===String(batch.batchId))){
          sitePath.inventoryAllocations.push({batchId:batch.batchId,resourceId:resource,quantity:q,warehouseId:batch.warehouseId,turn:productionPeriodTurn,status:'ALLOCATED_TO_COUNTRY_INVENTORY',occurrenceKey:x.occurrenceKey});
        }
        sitePath.status='INVENTORY_AVAILABLE';sitePath.resourceId=sitePath.resourceId||resource;delete sitePath.blockReason;sitePath.lastTurn=productionPeriodTurn;
        sitePath.stages=Array.isArray(sitePath.stages)?sitePath.stages:[];
        sitePath.stages.push({stage:'BATCH_CREATED',turn:productionPeriodTurn,batchId:batch.batchId,quantity:q,occurrenceKey:x.occurrenceKey});
        writeMinePath(sitePathKey,sitePath);
      }
      pendingFiscalRecords.push({
        countryId:c,mineId:x.occurrenceKey,depositKey:x.depositKey,batchId:batch.batchId,resourceId:resource,
        quantity:q,unit:batch.unit,purity:batch.purity,gradePercent:batch.grade,
        occurrencePathId:pathId,warehouseId:batch.warehouseId,extractionId:record.extractionId,
        valuationStatus:'UNOBSERVED_MARKET_VALUE',cashPosted:false,simulationGenerated:!!x.isSimulationGenerated,
        sourceAuthority:x.isSimulationGenerated?'SIMULATED':'OBSERVED'
      });
      const previousOutputTotal=mineOutputTotalWrites.get(String(x.occurrenceKey))||
        mineOutputTotals[x.occurrenceKey]||{cumulativeQuantity:0,turnCount:0,lastTurn:null};
      const updatedOutputTotal={
        ...previousOutputTotal,
        cumulativeQuantity:(n(previousOutputTotal.cumulativeQuantity)||0)+q,
        turnCount:(n(previousOutputTotal.turnCount)||0)+1,
        lastTurn:productionPeriodTurn
      };
      mineOutputTotalWrites.set(String(x.occurrenceKey),updatedOutputTotal);
      writeMineOutput(x.occurrenceKey,{
        occurrenceKey:x.occurrenceKey,siteReferenceKey:x.siteReferenceKey||null,depositKey:x.depositKey,resourceId:resource,simulationTurn:productionPeriodTurn,
        assetType:x.assetType||'STRUCTURED_MINE',simulationGenerated:!!x.isSimulationGenerated,effortUtilization:x.isSimulationGenerated?1:null,
        producedQuantity:q,residualQuantity:n(result.reserveAfter.residualQuantity)||0,status:result.status,
        effortUtilization:record.effortUtilization,simulationGenerated:record.simulationGenerated,
        batchId:batch.batchId,purity:batch.purity,grade:batch.grade,quality:batch.quality,qualityState:clone(batch.qualityState),
        unit:batch.unit,warehouseId:batch.warehouseId,outputCumulative:updatedOutputTotal.cumulativeQuantity
      });
      const cachedMineIndex=extractionHistoryIndex?.mines===mines
        ?extractionHistoryIndex?.mineIndexByOccurrence?.get(String(x.occurrenceKey)):null;
      const mineIndex=Number.isInteger(cachedMineIndex)&&
        String(mineRecordAt(cachedMineIndex)?.occurrenceKey)===String(x.occurrenceKey)
        ?cachedMineIndex:mines.findIndex(m=>String(m?.occurrenceKey)===String(x.occurrenceKey));
      if(mineIndex>=0){
        const previousMine=mineRecordAt(mineIndex)||{};
        const updatedMine={...previousMine,
          reserveState:clone(result.reserveAfter.toJSON?.()||result.reserveAfter),operationalStatus:result.reserveAfter.operationalStatus,
          residualQuantity:n(result.reserveAfter.residualQuantity)||0,lastOutputQuantity:q,lastOutputTurn:productionPeriodTurn,
          lastBatchId:batch.batchId,purity:batch.purity,gradePercent:batch.grade,qualityState:clone(batch.qualityState),warehouseId:batch.warehouseId
        };
        updatedMine.resourceAsset=g.GSRSK_Part04?.normalizeUnifiedAsset?.({
          ...clone(updatedMine),
          assetId:updatedMine.occurrenceKey,
          siteName:updatedMine.depositName,
          countryId:c,
          resourceId:resource,
          reserveState:result.reserveAfter,
          capacity:x.capacity,
          qualityState:batch.qualityState,
          currentProduction:q,
          inventoryQuantity:n(inventory[resource])||0,
          warehouseId:batch.warehouseId,
          extractionExecutable:true
        })||updatedMine.resourceAsset;
        mineRecordWrites.set(mineIndex,updatedMine);
      }
      const updatedAvailable=(n(warehouse.availableByResource[resource])||0)+q;
      warehouse.availableByResource[resource]=updatedAvailable;
      warehouseAvailableByResourceWrites.set(resource,updatedAvailable);
      const storedBatchId=String(batch.batchId||'');
      if(storedBatchId&&!warehouseStoredBatchIdsSet.has(storedBatchId)&&
         !warehouseStoredBatchIdsPending.has(storedBatchId)){
        warehouseStoredBatchIdsPending.add(storedBatchId);
        if(!liveWarehouse)warehouse.storedBatchIds.push(storedBatchId);
        else warehouseStoredBatchIdWrites.push({
          index:warehouseStoredBatchIdsNextIndex+warehouseStoredBatchIdWrites.length,
          batchId:storedBatchId
        });
      }
      warehouseReceiptWrites.push({
        receiptId:'WH-REC-'+batch.batchId,warehouseId:batch.warehouseId,countryId:c,batchId:batch.batchId,
        occurrenceKey:x.occurrenceKey,resourceId:resource,quantity:q,unit:batch.unit,purity:batch.purity,gradePercent:batch.grade,
        receivedFrom:'MINE_EXTRACTION',simulationTurn:productionPeriodTurn,productionPeriodId,status:'RECEIVED'
      });
      warehouse.lastReceiptTurn=productionPeriodTurn;
      mineProductionLedger.push({
        productionId:record.extractionId,mineId:x.occurrenceKey,siteReferenceKey:x.siteReferenceKey||null,mineName:x.depositName,depositKey:x.depositKey,
        resourceId:resource,quantity:q,unit:batch.unit,purity:batch.purity,gradePercent:batch.grade,batchId:batch.batchId,
        warehouseId:batch.warehouseId,turn:productionPeriodTurn,productionPeriodId,reserveBefore:n(result.reserveBefore?.residualQuantity),
        reserveAfter:n(result.reserveAfter?.residualQuantity),status:result.status,
        sourceDatasetId:x.sourceDatasetId||x.rawDeposit?.sourceDatasetId||null,sourceAuthority:x.isSimulationGenerated?'SIMULATED':'OBSERVED',simulationGenerated:!!x.isSimulationGenerated
      });
      while(mineProductionLedger.length>MAX_MINE_HISTORY)mineProductionLedger.shift();
      ledger.push({...record,producedBatch:batch});
      extracted.push({...record,producedBatch:batch});

    }
    if(pendingFiscalRecords.length){
      const fiscalPendingBatch=dispatch('OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_PENDING_BATCH',c,{
        records:pendingFiscalRecords,
        correlationId:'EXTRACTION-FISCAL-PENDING:'+c+':'+productionPeriodId
      });
      const fiscalPendingAccepted=fiscalPendingBatch?.status==='APPLIED'&&fiscalPendingBatch?.result?.accepted!==false;
      for(const fiscalRecord of pendingFiscalRecords){
        const fiscalPath=cloneMinePath(fiscalRecord.mineId);
        if(!fiscalPath)continue;
        fiscalPath.stages=Array.isArray(fiscalPath.stages)?fiscalPath.stages:[];
        if(!fiscalPendingAccepted){
          fiscalPath.stages.push({stage:'TREASURY_FISCAL_LEDGER_PENDING',turn:productionPeriodTurn,status:'DEGRADED',
            reason:fiscalPendingBatch?.result?.reason||fiscalPendingBatch?.reason||'FISCAL_LEDGER_HANDLER_UNAVAILABLE'});
        }else{
          fiscalPath.stages.push({stage:'TREASURY_FISCAL_LEDGER_PENDING',turn:productionPeriodTurn,status:'RECORDED',cashPosted:false});
        }
        writeMinePath(fiscalRecord.mineId,fiscalPath);
      }
    }
    for(const [key,row] of mineOutputWrites){
      if(row&&n(row?.simulationTurn??row?.turn)===productionPeriodTurn&&!row.productionPeriodId)
        row.productionPeriodId=productionPeriodId;
    }
    for(const [key,startStageIndex] of touchedMinePathStageOffsets){
      const stages=minePathWrites.get(key)?.stages;
      if(!Array.isArray(stages))continue;
      for(let i=Math.min(startStageIndex,stages.length);i<stages.length;i++){
        const stage=stages[i];
        if(n(stage?.turn)===productionPeriodTurn&&!stage.productionPeriodId)
          stage.productionPeriodId=productionPeriodId;
      }
    }
    const warehouseCheck=boundary()?.validateWarehouse?.(warehouse,c);
    if(warehouseCheck&&!warehouseCheck.ok)return{accepted:false,countryId:c,extracted:0,blocked:[warehouseCheck],records:[]};
    const finalExtractionSlice=cmd?.payload?.finalExtractionSlice===true;
    const stageExtractionHistoryRows=(path,baseRows,appendedRows,maxRows)=>{
      const base=Array.isArray(baseRows)?baseRows:[];
      const additions=Array.isArray(appendedRows)?appendedRows:[];
      const live=readOnlyStatePath(path);
      if(Array.isArray(live)&&live.length===base.length){
        if(finalExtractionSlice&&base.length+additions.length>maxRows){
          // Compact once at day end, using committed rows to preserve full provenance.
          const currentRows=ctx.stateTransaction.get(path);
          ctx.stateTransaction.set(path,(Array.isArray(currentRows)?currentRows:[]).concat(additions).slice(-maxRows));
          return;
        }
        // Child-path writes clone only the newly-created records.
        for(let index=0;index<additions.length;index++)
          ctx.stateTransaction.set(path+'.'+(base.length+index),additions[index]);
        return;
      }
      // Compatibility fallback when the state changed outside this day-slice chain.
      const currentRows=ctx.stateTransaction.get(path);
      const merged=(Array.isArray(currentRows)?currentRows:[]).concat(additions);
      if(merged.length||base.length)ctx.stateTransaction.set(path,merged.slice(-maxRows));
    };
    writeKeyedResourceRows('resource.mineStates',current,mineStateWrites);
    writeKeyedResourceRows('resource.mineOutputs',existingMineOutputs,mineOutputWrites);
    writeKeyedResourceRows('resource.mineOutputTotals',mineOutputTotals,mineOutputTotalWrites);
    if(extractionHistoryIndex){
      stageExtractionHistoryRows('resource.mineProductionLedger',extractionHistoryIndex.mineProductionLedger,mineProductionLedger,MAX_MINE_HISTORY);
      stageExtractionHistoryRows('resource.batches',extractionHistoryIndex.batches,existingBatches,MAX_LEDGER);
      stageExtractionHistoryRows('resource.extractionLedger',extractionHistoryIndex.extractionLedger,ledger,MAX_LEDGER);
    }else{
      ctx.stateTransaction.set('resource.mineProductionLedger',mineProductionLedger.slice(-MAX_MINE_HISTORY));
      ctx.stateTransaction.set('resource.batches',existingBatches.slice(-MAX_LEDGER));
    }
    writeKeyedResourceRows('resource.inventoryLots',existingInventoryLots,inventoryLotWrites);
    writeKeyedResourceRows('resource.minePaths',existingMinePaths,minePathWrites);
    // Sparse child-path writes keep transaction copy/fingerprint cost proportional
    // to the mine rows changed by this extraction slice, not the full register.
    for(const [index,mineRow] of mineRecordWrites){
      if(Number.isSafeInteger(index)&&index>=0&&index<mines.length)
        ctx.stateTransaction.set('resource.mines.'+index,mineRow);
    }
    // Preserve the legacy empty-array shape when no mine register exists yet.
    if(!Array.isArray(liveMines))ctx.stateTransaction.set('resource.mines',[]);
    if(!liveWarehouse){
      // First creation is a one-time full write; subsequent slices use sparse paths.
      warehouse.receipts=warehouseReceiptWrites.slice(-MAX_LEDGER);
      ctx.stateTransaction.set('resource.warehouse',warehouse);
    }else{
      writeKeyedResourceRows('resource.warehouse.availableByResource',
        liveWarehouse.availableByResource||{},warehouseAvailableByResourceWrites);
      if(!Array.isArray(liveWarehouse.storedBatchIds)&&warehouseStoredBatchIdWrites.length)
        ctx.stateTransaction.set('resource.warehouse.storedBatchIds',[]);
      for(const row of warehouseStoredBatchIdWrites)
        ctx.stateTransaction.set('resource.warehouse.storedBatchIds.'+row.index,row.batchId);

      const receiptBase=Array.isArray(liveWarehouse.receipts)?liveWarehouse.receipts:[];
      if(!Array.isArray(liveWarehouse.receipts)){
        if(warehouseReceiptWrites.length||finalExtractionSlice)
          ctx.stateTransaction.set('resource.warehouse.receipts',warehouseReceiptWrites.slice(-MAX_LEDGER));
      }else if(finalExtractionSlice&&receiptBase.length+warehouseReceiptWrites.length>MAX_LEDGER){
        // Compact once at the end of the country-day operation. Earlier slices
        // append sparse rows so no transaction copies the retained receipt history.
        const currentReceipts=ctx.stateTransaction.get('resource.warehouse.receipts');
        ctx.stateTransaction.set('resource.warehouse.receipts',
          (Array.isArray(currentReceipts)?currentReceipts:[]).concat(warehouseReceiptWrites).slice(-MAX_LEDGER));
      }else{
        for(let index=0;index<warehouseReceiptWrites.length;index++)
          ctx.stateTransaction.set('resource.warehouse.receipts.'+(receiptBase.length+index),warehouseReceiptWrites[index]);
      }
      if(warehouseReceiptWrites.length)
        ctx.stateTransaction.set('resource.warehouse.lastReceiptTurn',warehouse.lastReceiptTurn);
    }
    ctx.stateTransaction.set('resource.production',production);
    ctx.stateTransaction.set('resource.inventory',inventory);
    ctx.stateTransaction.set('resource.reserves',reserves);
    const liveStrategicReserve=readOnlyStatePath('resource.strategicReserve');
    const strategicReserve=liveStrategicReserve||{
      warehouseId:'WH-'+c+'-SPR',countryId:c,type:'STRATEGIC_RESERVE_STOCKPILE',locationNodeKey:'WAREHOUSE:'+c+':SPR',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[],transfers:[],lastTransferTurn:null
    };
    // This stage only reads the strategic stock balance. Do not clone and
    // recommit the complete reserve/transfer ledger on every extraction slice.
    if(!liveStrategicReserve)ctx.stateTransaction.set('resource.strategicReserve',strategicReserve);
    const tradeAvailability=computeTradeAvailability(inventory,strategicReserve.availableByResource);
    ctx.stateTransaction.set('resource.tradeAvailability',tradeAvailability);
    if(!extractionHistoryIndex)
      ctx.stateTransaction.set('resource.extractionLedger',ledger.slice(-MAX_LEDGER));
    for(const x of blocked)emit('OMEGA_RESOURCE_EXTRACTION_BLOCKED',c,{...x,simulationTurn:productionPeriodTurn},cmd.commandId);
    return{accepted:true,countryId:c,extracted:extracted.length,replayed:replayedRecords.length,
      blocked:blocked.length,records:[...extracted,...replayedRecords]};
  }

  function publishCommittedExtractionEvents(countryId,dispatchResult){
    const c=canonical(countryId),records=dispatchResult?.result?.records||dispatchResult?.records||[];
    if(!Array.isArray(records)||!records.length)return;
    for(const record of records){
      const payload={
        countryId:c,extractionId:record.extractionId||null,occurrenceKey:record.occurrenceKey||null,siteReferenceKey:record.siteReferenceKey||null,
        siteName:record.siteName||null,siteType:record.siteType||null,depositKey:record.depositKey||null,
        resourceId:record.resourceId||null,quantity:record.approvedQuantity||0,batch:clone(record.producedBatch||null),
        purity:record.producedBatch?.purity??null,gradePercent:record.producedBatch?.grade??null,
        warehouseId:record.producedBatch?.warehouseId||('WH-'+c+'-RAW'),availabilityStatus:'AVAILABLE_FOR_FACTORY_INPUT',
        simulationTurn:n(record?.simulationTurn)??turn(),productionPeriodId:record?.productionPeriodId||null,sourceAuthority:record?.provenance?.sourceAuthority||'RESOURCE_JSON',simulationGenerated:!!record?.simulationGenerated,targetMinistry:'economy'
      };
      emit('OMEGA_RESOURCE_EXTRACTION_COMPLETED',c,payload,dispatchResult?.commandId||null);
      emit('OMEGA_RESOURCE_BATCH_CREATED',c,payload,dispatchResult?.commandId||null);
      emit('OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',c,payload,dispatchResult?.commandId||null);
    }
  }
  function hydrateCountry(c){
    install();
    return dispatch('OMEGA_RESOURCE_ENDOWMENT_HYDRATE',canonical(c),{correlationId:'RESOURCE-HYDRATE-MANUAL-'+turn()+'-'+canonical(c)});
  }
  async function extractCountry(c,occurrenceKeys=null,options={}){
    install();
    const periodTurn=n(options?.productionPeriodTurn);
    const periodId=String(options?.productionPeriodId||'').trim();
    if(periodTurn!==null&&(!Number.isSafeInteger(periodTurn)||periodTurn<0||periodTurn>turn()))
      return{status:'BLOCKED',reason:'PRODUCTION_PERIOD_TURN_INVALID'};
    if(periodId.length>192)return{status:'BLOCKED',reason:'PRODUCTION_PERIOD_ID_INVALID'};
    const payload={occurrenceKeys:Array.isArray(occurrenceKeys)?occurrenceKeys:undefined,
      productionPeriodTurn:periodTurn===null?undefined:periodTurn,
      productionPeriodId:periodId||undefined,
      extractionIndexCacheId:options?.extractionIndexCacheId||undefined,
      finalExtractionSlice:options?.finalExtractionSlice===true,
      correlationId:'RESOURCE-EXTRACT-MANUAL-'+(periodId||periodTurn||turn())+'-'+canonical(c)};
    const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
    if(strategicPolicy?.loadRules){const ready=await strategicPolicy.loadRules();if(ready?.status!=='READY')return{status:'BLOCKED',reason:'STRATEGIC_RESOURCE_POLICY_RULES_NOT_READY',detail:ready};}
    const result=dispatch('OMEGA_RESOURCE_EXTRACT_TICK',canonical(c),payload);
    if(payload.extractionIndexCacheId)
      rememberCommittedExtractionHistory(payload.extractionIndexCacheId,canonical(c),periodId,periodTurn,result);
    publishCommittedExtractionEvents(c,result);
    return result;
  }

  // Empty placeholders from older saves must trigger one canonical rehydration.
  // Once a country has a non-empty, internally consistent site/controller/occurrence
  // projection, reuse it: rebuilding every country's full canonical occurrence set
  // on each daily slice defeats the active-country workload budget and any legitimate
  // bounded site scope used by logistics or recovery.
  function hasHydratedCountryExtractionState(countryId,bucketValue){
    const c=canonical(countryId),current=bucketValue&&typeof bucketValue==='object'
      ?bucketValue:(state()?.resource?.[c]||{});
    if(!Array.isArray(current.mineSiteReferences)||
       !current.mineSiteControllers||typeof current.mineSiteControllers!=='object'||
       Array.isArray(current.mineSiteControllers))return false;
    const references=current.mineSiteReferences;
    const controllers=current.mineSiteControllers;
    const controllerKeys=Object.keys(controllers);
    const mineStates=current.mineStates&&typeof current.mineStates==='object'&&
      !Array.isArray(current.mineStates)?current.mineStates:{};
    const stateKeys=Object.keys(mineStates);
    const expectedSites=mineSiteReferenceRows(c);
    // A country with no canonical mine sites is already hydrated when all mine
    // projection collections are empty; do not repeat a no-op hydration each day.
    if(expectedSites.length===0)
      return references.length===0&&controllerKeys.length===0&&stateKeys.length===0;
    if(!references.length||!controllerKeys.length||!stateKeys.length)return false;
    const referenceKeys=new Set();
    for(const site of references){
      const key=String(site?.siteReferenceKey||'').trim();
      if(!key||referenceKeys.has(key)||!Object.prototype.hasOwnProperty.call(controllers,key))
        return false;
      referenceKeys.add(key);
    }
    let linkedOccurrenceCount=0,matchedOccurrenceCount=0;
    for(const key of controllerKeys){
      if(!referenceKeys.has(key))return false;
      const linked=Array.isArray(controllers[key]?.linkedOccurrenceKeys)
        ?controllers[key].linkedOccurrenceKeys:[];
      for(const value of linked){
        const occurrenceKey=String(value||'').trim();
        if(!occurrenceKey)continue;
        linkedOccurrenceCount++;
        if(Object.prototype.hasOwnProperty.call(mineStates,occurrenceKey))matchedOccurrenceCount++;
      }
    }
    // Require at least one live occurrence relationship. A deliberately bounded
    // site scope may contain fewer occurrences than the country-wide catalog, but
    // every retained reference/controller pair must remain internally consistent.
    if(linkedOccurrenceCount===0)
      return occurrenceRows(c).length===0;
    return matchedOccurrenceCount>0;
  }

  async function startCountryProduction(countryId,siteIds=null,options={}){
    const c=canonical(countryId);
    if(!/^[A-Z]{3}$/.test(c))return{status:'BLOCKED',reason:'COUNTRY_ID_INVALID',countryId:c||null};
    const selectedCountryId=playerSimulationCountryId();
    if(!selectedCountryId)return{status:'BLOCKED',reason:'PLAYER_COUNTRY_NOT_SELECTED',countryId:c};
    if(c!==selectedCountryId)return{status:'BLOCKED',reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',countryId:c,playerCountryId:selectedCountryId};
    const initialized=await initialize({coreOnly:options.coreOnly===true});
    if(initialized?.status!=='READY')return{status:'BLOCKED',reason:'RESOURCE_ENDOWMENT_NOT_READY',detail:initialized,countryId:c};
    let bucket=state()?.resource?.[c]||{};
    const canReuseHydration=options.skipHydrationIfReady===true&&hasHydratedCountryExtractionState(c,bucket);
    if(!canReuseHydration){
      const refreshed=await hydrateCountry(c),hydration=refreshed?.result||refreshed;
      if(refreshed?.status!=='APPLIED'||hydration?.accepted===false)
        return{status:'BLOCKED',reason:'COUNTRY_HYDRATION_NOT_COMMITTED',detail:refreshed,countryId:c};
      bucket=state()?.resource?.[c]||{};
    }
    const requestedTurn=n(options?.productionPeriodTurn);
    if(requestedTurn!==null&&(!Number.isSafeInteger(requestedTurn)||requestedTurn<0||requestedTurn>turn()))
      return{status:'BLOCKED',reason:'PRODUCTION_PERIOD_TURN_INVALID',countryId:c};
    const t=requestedTurn===null?turn():requestedTurn;
    const productionPeriodId=String(options?.productionPeriodId||('GAME_DAY_'+t)).trim();
    if(!productionPeriodId||productionPeriodId.length>192)
      return{status:'BLOCKED',reason:'PRODUCTION_PERIOD_ID_INVALID',countryId:c};
    const samePeriod=row=>row?.productionPeriodId
      ?String(row.productionPeriodId)===productionPeriodId
      :(productionPeriodId==='GAME_DAY_'+t&&n(row?.turn??row?.simulationTurn)===t);
    const requestedSites=Array.isArray(siteIds)&&siteIds.length?new Set(siteIds.map(String)):null;
    const outputs=bucket.mineOutputs&&typeof bucket.mineOutputs==='object'?bucket.mineOutputs:{};
    const paths=bucket.minePaths&&typeof bucket.minePaths==='object'?bucket.minePaths:{};
    const states=bucket.mineStates&&typeof bucket.mineStates==='object'?bucket.mineStates:{};
    const attempted=new Set(),retryableBlocked=new Set(),successfulOccurrences=new Set();
    const currentLedger=Array.isArray(bucket.mineProductionLedger)?bucket.mineProductionLedger:[];
    const currentPeriodIndex=getMineProductionPeriodIndex(currentLedger,productionPeriodId);
    const currentPositiveLedgerRows=currentPeriodIndex.positiveRows;
    const currentSiteIds=new Set(currentPositiveLedgerRows
      .map(row=>String(row.siteReferenceKey||row.mineId||row.occurrenceKey||'')).filter(Boolean));
    for(const row of currentPositiveLedgerRows){
      const key=String(row.occurrenceKey||row.mineId||'').trim();
      if(key)successfulOccurrences.add(key);
    }
    // A fresh extraction period cannot already contain output/path attempt
    // rows: the handler stamps lastExtractionTurn before committing its first
    // attempt. Avoid enumerating retained history on every normal production
    // period; keep the full scan for a same-period retry or partial recovery.
    if(n(bucket.lastExtractionTurn)===t){
      for(const [key,row] of Object.entries(outputs)){
        if(!samePeriod(row))continue;
        attempted.add(String(key));
        const quantity=n(row?.producedQuantity??row?.approvedQuantity??row?.quantity)||0;
        if(quantity>0){
          successfulOccurrences.add(String(key));
          const siteId=String(row.siteReferenceKey||row.siteId||'');
          if(siteId)currentSiteIds.add(siteId);
        }else if(String(row?.status||'').toUpperCase().startsWith('BLOCK')||row?.blockReason)retryableBlocked.add(String(key));
      }
      for(const [key,path] of Object.entries(paths)){
        const stages=Array.isArray(path?.stages)?path.stages:[];
        let scanned=false;
        // Stages are appended in game-period order. Only inspect today's tail and
        // stop as soon as the first prior-day stage is reached.
        for(let stageIndex=stages.length-1;stageIndex>=0;stageIndex--){
          const stage=stages[stageIndex];
          const stagePeriodId=stage?.productionPeriodId?String(stage.productionPeriodId):
            (n(stage?.turn)!==null?'GAME_DAY_'+n(stage.turn):'');
          if(stagePeriodId!==productionPeriodId)break;
          if(['EXTRACTION_SCAN','EXTRACTION_BLOCKED'].includes(String(stage?.stage||''))){
            scanned=true;break;
          }
        }
        if(scanned){
          attempted.add(String(key));
          if(String(path?.status||'').toUpperCase()==='BLOCKED')retryableBlocked.add(String(key));
        }
      }
    }
    const siteByOccurrence=new Map();
    for(const [siteKey,controller] of Object.entries(bucket.mineSiteControllers||{})){
      for(const key of Array.isArray(controller?.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys:[])
        siteByOccurrence.set(String(key),String(controller.siteReferenceKey||siteKey));
    }
    const mineAssets=Array.isArray(bucket.mineAssets)?bucket.mineAssets:[];
    const mineAssetStatusBySite=new Map();
    for(const asset of mineAssets){
      const siteId=String(asset?.siteId||'').trim();
      if(!siteId)continue;
      let status=mineAssetStatusBySite.get(siteId);
      if(!status){status={operational:false,stopped:false};mineAssetStatusBySite.set(siteId,status);}
      const assetStatus=String(asset?.status||'').toUpperCase();
      if(assetStatus==='OPERATIONAL')status.operational=true;
      if(/DECOMMISSIONED|DESTROYED|STOPPED/.test(assetStatus))status.stopped=true;
    }
    // A site is paused only when none of its commissioned mine units remain operational.
    const decommissionedSiteIds=new Set();
    for(const [siteId,status] of mineAssetStatusBySite)
      if(!status.operational&&status.stopped)decommissionedSiteIds.add(siteId);
    const candidates=Object.keys(states).filter(key=>{
      if(successfulOccurrences.has(String(key)))return false;
      if(attempted.has(String(key))&&!retryableBlocked.has(String(key)))return false;
      const row=states[key]||{},siteKey=String(row.siteReferenceKey||row.siteId||row.sourceSiteId||siteByOccurrence.get(String(key))||'');
      if(decommissionedSiteIds.has(siteKey)||decommissionedSiteIds.has(String(siteByOccurrence.get(String(key))||'')))return false;
      if(!requestedSites)return true;
      return requestedSites.has(siteKey)||requestedSites.has(String(siteByOccurrence.get(String(key))||''));
    });
    if(!candidates.length){
      const activeCount=requestedSites?Array.from(currentSiteIds).filter(id=>requestedSites.has(id)).length:currentSiteIds.size;
      const expectedSites=mineSiteReferenceRows(c),expectedOccurrences=occurrenceRows(c),
        mineStateCount=Object.keys(states).length,controllerCount=Object.keys(bucket.mineSiteControllers||{}).length,
        missingOccurrenceStateCount=expectedOccurrences.reduce((count,row)=>{
          const key=String(row?.occurrenceKey||'').trim();
          return count+(key&&!Object.prototype.hasOwnProperty.call(states,key)?1:0);
        },0),
        blockedOccurrenceCount=Object.values(outputs).filter(row=>samePeriod(row)&&
          (String(row?.status||'').toUpperCase().startsWith('BLOCK')||!!row?.blockReason)).length,
        noMineAssets=expectedSites.length===0&&expectedOccurrences.length===0&&mineStateCount===0,
        reason=noMineAssets?'COUNTRY_HAS_NO_MINE_SITES':
          missingOccurrenceStateCount>0?'COUNTRY_EXTRACTION_STATE_INCOMPLETE':
          expectedSites.length>0&&expectedOccurrences.length===0?'MINE_SITE_QUANTITATIVE_DATA_MISSING':
          'NO_UNATTEMPTED_SITE_OCCURRENCES',
        status=activeCount?'ALREADY_ACTIVE':noMineAssets?'NO_ACTIVITY':'BLOCKED',
        result={status,reason:activeCount?'PRODUCTION_ALREADY_STARTED_THIS_TURN':reason,
          countryId:c,turn:t,productionPeriodId,activeSiteCount:activeCount,
          mineSiteReferenceCount:expectedSites.length,expectedOccurrenceCount:expectedOccurrences.length,
          mineStateCount,controllerCount,missingOccurrenceStateCount,
          attemptedOccurrenceCount:attempted.size,blockedOccurrenceCount,
          requestedSiteIds:requestedSites?[...requestedSites]:null,records:[]};
      if(!activeCount&&!noMineAssets){
        emit('OMEGA_RESOURCE_EXTRACTION_BLOCKED',c,{
          countryId:c,turn:t,productionPeriodId,reason,
          mineSiteReferenceCount:expectedSites.length,expectedOccurrenceCount:expectedOccurrences.length,
          mineStateCount,controllerCount,missingOccurrenceStateCount,
          attemptedOccurrenceCount:attempted.size,blockedOccurrenceCount
        },'resource-endowment');
      }
      return result;
    }
    const nav=g.navigator||{},ua=String(nav.userAgent||'');
    const constrained=/Android|Mobile|iPhone|iPad/i.test(ua)||Number(nav.deviceMemory||8)<=4||Number(nav.hardwareConcurrency||8)<=4;
    // Keep constrained-browser transactions small to cap main-thread task time.
    // Stream each slice's records into one result list so completed transaction
    // envelopes can be released instead of retained until country-day completion.
    const sliceSize=constrained?2:8,sliceRecords=[];
    let blockedOccurrenceCount=0,extractionSliceCount=0,failedSlice=null;
    // Index the growing fiscal/extraction/batch histories once for this complete
    // country-day operation, not once for every mobile-sized slice.
    const extractionIndexCacheId=createExtractionHistoryIndexCache(c,productionPeriodId,t,bucket);
    try{
      for(let offset=0;offset<candidates.length;offset+=sliceSize){
        extractionSliceCount++;
        const slice=candidates.slice(offset,offset+sliceSize);
        const finalExtractionSlice=offset+sliceSize>=candidates.length;
        const result=await extractCountry(c,slice,{productionPeriodTurn:t,productionPeriodId,extractionIndexCacheId,finalExtractionSlice});
        const payload=result?.result||result||{};
        if(Array.isArray(payload.records))for(const record of payload.records)sliceRecords.push(record);
        blockedOccurrenceCount+=Array.isArray(payload.blocked)?payload.blocked.length:Math.max(0,n(payload.blocked)||0);
        if(!failedSlice&&(result?.status!=='APPLIED'||payload?.status==='FAILED'))failedSlice={result,payload};
        if(offset+sliceSize<candidates.length)await yieldResourceExtractionToUi();
      }
    }finally{
      extractionHistoryIndexCaches.delete(extractionIndexCacheId);
    }
    const records=sliceRecords;
    const produced=records.filter(row=>(n(row?.approvedQuantity??row?.quantity)||0)>0);
    const producingSites=new Set(produced.map(row=>String(row.siteReferenceKey||row.siteId||row.occurrenceKey||'')).filter(Boolean));
    const blocked=blockedOccurrenceCount;
    const failed=failedSlice;
    const status=produced.length?(blocked?'PARTIALLY_STARTED':'STARTED'):'BLOCKED';
    return{status,countryId:c,turn:t,productionPeriodId,requestedSiteCount:requestedSites?.size||null,
      attemptedOccurrenceCount:candidates.length,processedOccurrenceCount:records.length,
      extractionSliceCount,startedSiteCount:producingSites.size,
      extractedRecordCount:produced.length,blockedOccurrenceCount:blocked,
      reason:produced.length?null:(failed?.payload?.reason||failed?.result?.reason||'NO_SITE_PRODUCTION_APPROVED'),
      records:clone(records),dispatchStatus:failed?'PARTIALLY_APPLIED':'APPLIED'};
  }
  function countryResourceState(c){
    const out=clone(state()?.resource?.[canonical(c)]||null);
    if(out && !out.resourceAuthority && out.authority)out.resourceAuthority=clone(out.authority);
    return out;
  }
  function countryMines(c){return clone(state()?.resource?.[canonical(c)]?.mines||[]);}
  function install(){
    const m=interop();if(!m?.registerCommandHandler)return false;
    try{m.configure?.({});}catch(_){}
    let handlersRegistered=false;
    try{
      m.registerCommandHandler('OMEGA_RESOURCE_ENDOWMENT_HYDRATE','resource',hydrateHandler);
      handlersRegistered=true;
    }catch(_){}
    try{
      m.registerCommandHandler('OMEGA_RESOURCE_EXTRACT_TICK','resource',extractHandler);
      handlersRegistered=true;
    }catch(_){}
    try{m.registerAction?.('OMEGA_RESOURCE_ENDOWMENT_HYDRATE',{actionId:'OMEGA_RESOURCE_ENDOWMENT_HYDRATE',stateOwnerMinistry:'resource',authority:'OMEGA_RESOURCE_ENDOWMENT_RUNTIME'});}catch(_){}
    try{m.registerAction?.('OMEGA_RESOURCE_EXTRACT_TICK',{actionId:'OMEGA_RESOURCE_EXTRACT_TICK',stateOwnerMinistry:'resource',authority:'OMEGA_RESOURCE_ENDOWMENT_RUNTIME'});}catch(_){}
    return handlersRegistered;
  }
  function scheduleResourceTask(callback,delay=0){
    if(typeof g.setTimeout==='function')return g.setTimeout(callback,delay);
    return Promise.resolve().then(callback);
  }
  function yieldResourceInitializationToUi(){
    return new Promise(resolve=>{
      if(typeof g.requestAnimationFrame==='function'){
        g.requestAnimationFrame(()=>scheduleResourceTask(resolve,0));
      }else{
        scheduleResourceTask(resolve,16);
      }
    });
  }
  let resourceInitializationSchedulePromise=null;
  function scheduleResourceInitialization(){
    if(g.__omegaResourceEndowmentReady)return Promise.resolve({status:'READY',countries:countries().length,reused:true});
    if(g.__omegaResourceEndowmentPromise)return g.__omegaResourceEndowmentPromise;
    if(resourceInitializationSchedulePromise)return resourceInitializationSchedulePromise;
    resourceInitializationSchedulePromise=new Promise(resolve=>{
      const start=()=>scheduleResourceTask(()=>resolve(initialize({coreOnly:true})),0);
      if(typeof g.requestIdleCallback==='function')g.requestIdleCallback(start,{timeout:1800});
      else scheduleResourceTask(start,650);
    }).finally(()=>{resourceInitializationSchedulePromise=null;});
    return resourceInitializationSchedulePromise;
  }
  const SUPPLEMENTAL_DATA_RETRY_MS=60000;
  let supplementalResourceDataPromise=null,supplementalResourceDataReport=null;
  let supplementalResourceDataFailure=null,supplementalResourceDataRetryAt=0;
  async function loadSupplementalResourceData(){
    if(supplementalResourceDataReport)return supplementalResourceDataReport;
    if(supplementalResourceDataPromise)return supplementalResourceDataPromise;
    if(supplementalResourceDataFailure&&Date.now()<supplementalResourceDataRetryAt)return supplementalResourceDataFailure;
    const previousLosslessReferenceMap=losslessReferenceMap;
    const previousMasterResearchMap=masterResearchMap;
    const previousResearchEvidenceMap=researchEvidenceMap;
    supplementalResourceDataPromise=(async()=>{
      const losslessReferenceData=await loadLosslessResourceReferenceData();
      await yieldResourceInitializationToUi();
      const masterResearchData=await loadMasterResourceResearchData();
      await yieldResourceInitializationToUi();
      const researchData=await loadResearchEvidenceData();
      const dependencyLightContext=typeof g.fetch!=='function'&&typeof g.OmegaResourceSiteReserveSimulationData==='undefined'&&typeof g.Omega?.ResourceSiteReserveSimulationData==='undefined';
      const failures=[];
      if((losslessReferenceData.status!=='READY'||losslessReferenceData.count!==199)&&!dependencyLightContext)
        failures.push({dataset:'LOSSLESS_RESOURCE_REFERENCE',detail:losslessReferenceData});
      if((masterResearchData.status!=='READY'||masterResearchData.count!==250)&&!dependencyLightContext)
        failures.push({dataset:'MASTER_RESOURCE_RESEARCH',detail:masterResearchData});
      const report={
        status:failures.length?'DEGRADED':'READY',
        losslessReferenceData,masterResearchData,researchData,
        failures,loadedAtTurn:turn(),
        mode:'IDLE_SUPPLEMENTAL_ENRICHMENT'
      };
      // A failed optional load remains retryable, but repeated state events must not
      // refetch the same missing files on every extraction/site slice.
      supplementalResourceDataReport=report.status==='READY'?report:null;
      if(report.status==='READY'){
        supplementalResourceDataFailure=null;supplementalResourceDataRetryAt=0;
      }else{
        supplementalResourceDataFailure=report;
        supplementalResourceDataRetryAt=Date.now()+SUPPLEMENTAL_DATA_RETRY_MS;
      }
      const supplementalIndexesChanged=previousLosslessReferenceMap!==losslessReferenceMap||
        previousMasterResearchMap!==masterResearchMap||previousResearchEvidenceMap!==researchEvidenceMap;
      if(supplementalIndexesChanged){
        try{profileCache.clear();mineSiteReferenceCache.clear();siteExecutionRowsCache.clear();
          siteExecutionRowsCacheTurn=-1;occurrenceRowsCache.clear();occurrenceRowsCacheTurn=null;}catch(_){}
      }
      g.OmegaResourceSupplementalDataReport=clone(report);
      g.Omega=g.Omega||{};
      g.Omega.ResourceSupplementalDataReport=g.OmegaResourceSupplementalDataReport;
      try{
        if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
          g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_SUPPLEMENTAL_DATA_READY',{detail:clone(report)}));
      }catch(_){}
      return report;
    })().finally(()=>{supplementalResourceDataPromise=null;});
    return supplementalResourceDataPromise;
  }
  let supplementalResourceSchedulePromise=null;
  function scheduleResourceSupplementalData(){
    if(supplementalResourceDataReport)return Promise.resolve(supplementalResourceDataReport);
    if(supplementalResourceDataPromise)return supplementalResourceDataPromise;
    if(supplementalResourceSchedulePromise)return supplementalResourceSchedulePromise;
    supplementalResourceSchedulePromise=new Promise(resolve=>{
      const start=()=>scheduleResourceTask(()=>resolve(loadSupplementalResourceData()),0);
      if(typeof g.requestIdleCallback==='function')g.requestIdleCallback(start,{timeout:5000});
      else scheduleResourceTask(start,2500);
    }).finally(()=>{supplementalResourceSchedulePromise=null;});
    return supplementalResourceSchedulePromise;
  }
  async function initialize(options={}){
    const coreOnly=options?.coreOnly===true;
    if(g.__omegaResourceEndowmentReady){
      if(coreOnly)return{status:'READY',countries:countries().length,reused:true,hydrationMode:'LAZY_ON_EXTRACTION'};
      const supplemental=await loadSupplementalResourceData();
      if(supplemental.status==='DEGRADED'&&supplemental.failures.length)
        return{status:'FAILED',reason:'RESOURCE_SUPPLEMENTAL_DATASETS_INCOMPLETE',detail:supplemental};
      return{status:'READY',countries:countries().length,reused:true,hydrationMode:'LAZY_ON_EXTRACTION',supplementalData:supplemental};
    }
    if(g.__omegaResourceEndowmentPromise){
      const existing=await g.__omegaResourceEndowmentPromise;
      if(coreOnly||existing?.status!=='READY')return existing;
      const supplemental=await loadSupplementalResourceData();
      if(supplemental.status==='DEGRADED'&&supplemental.failures.length)
        return{status:'FAILED',reason:'RESOURCE_SUPPLEMENTAL_DATASETS_INCOMPLETE',detail:supplemental};
      return Object.assign({},existing,{supplementalData:supplemental});
    }
    g.__omegaResourceEndowmentInitializing=true;
    g.__omegaResourceEndowmentPromise=(async function(){
      try{
        for(let i=0;i<400&&!engine()?.isReady;i++)await new Promise(r=>setTimeout(r,0));
        // Reserve quantities and canonical site identity are the only data needed by the playable extraction path.
        const reserveData=await loadSimulationReserveData();
        await yieldResourceInitializationToUi();
        const canonicalCatalogData=await loadCanonicalSiteCatalogData();
        await yieldResourceInitializationToUi();
        const dependencyLightContext=typeof g.fetch!=='function'&&typeof g.OmegaResourceSiteReserveSimulationData==='undefined'&&typeof g.Omega?.ResourceSiteReserveSimulationData==='undefined';
        if((reserveData.status!=='READY'||Number(reserveData.baseSiteCount??reserveData.count)!==250)&&!dependencyLightContext)
          return{status:'FAILED',reason:'PER_SITE_RESERVE_DATASET_INCOMPLETE',detail:reserveData};
        if(canonicalCatalogData.status!=='READY'&&!dependencyLightContext)
          return{status:'FAILED',reason:'CANONICAL_SITE_CATALOG_LOAD_FAILED',detail:canonicalCatalogData};
        const mineplayCoverage=canonicalCatalogData.mineplayBatchCoverage||{};
        const mineplaySupplementReady=canonicalCatalogData.status==='READY'&&
          mineplayCoverage.base?.status==='READY'&&Number(mineplayCoverage.base?.recordCount)===44&&
          mineplayCoverage.expanded?.status==='READY'&&Number(mineplayCoverage.expanded?.recordCount)===108&&
          mineplayCoverage.critical?.status==='READY'&&Number(mineplayCoverage.critical?.recordCount)===58&&
          Number(canonicalCatalogData.mineplaySourceRecordCount)===210&&
          Number(canonicalCatalogData.mineplayUniqueRecordCount)===210;
        if(!mineplaySupplementReady&&!dependencyLightContext)return{
          status:'FAILED',reason:'MINEPLAY_SUPPLEMENTAL_DATASET_INCOMPLETE',
          detail:{coverage:mineplayCoverage,sourceRecordCount:canonicalCatalogData.mineplaySourceRecordCount,
            uniqueRecordCount:canonicalCatalogData.mineplayUniqueRecordCount}
        };
        const canonicalCatalogCountReady=canonicalCatalogData.status==='READY'&&(canonicalCatalogData.count===250||
          (canonicalCatalogData.count===315&&canonicalCatalogData.legacyCanonicalCandidateCount===65&&canonicalCatalogData.legacyLoadedParts===6&&
            ((canonicalCatalogData.legacyExpansionSiteCount===55&&canonicalCatalogData.legacyCandidateCount===65)||
             (canonicalCatalogData.legacyCandidateCount===115&&canonicalCatalogData.legacyExpansionSiteCount+(Number(canonicalCatalogData.legacyAliasCount)||0)===115))));
        if(!canonicalCatalogCountReady&&!dependencyLightContext)
          return{status:'FAILED',reason:'CANONICAL_SITE_CATALOG_INCOMPLETE',detail:canonicalCatalogData};
        if(!engine()?.isReady)return{status:'FAILED',reason:'RESOURCE_MINISTRY_ENGINE_NOT_READY'};
        countryListCache=countries();
        const compiled=await compileCooperatively();
        if(compiled.status!=='READY')return compiled;
        applyPersistedReserveStates();install();
        const countryList=countryListCache?countryListCache.slice():countries();
        const stateRoot=state();
        if(!stateRoot.resource)stateRoot.resource={};
        for(const countryId of countryList)if(!stateRoot.resource[countryId])stateRoot.resource[countryId]={};
        g.__omegaResourceEndowmentReady=true;
        let supplemental=null;
        if(!coreOnly){
          supplemental=await loadSupplementalResourceData();
          if(supplemental.status==='DEGRADED'&&supplemental.failures.length)
            return{status:'FAILED',reason:'RESOURCE_SUPPLEMENTAL_DATASETS_INCOMPLETE',detail:supplemental};
        }
        return{status:'READY',countries:countryList.length,reused:false,hydrationMode:'LAZY_ON_EXTRACTION',
          supplementalData:supplemental||supplementalResourceDataReport};
      }catch(e){
        return{status:'FAILED',reason:String(e?.message||e)};
      }finally{
        g.__omegaResourceEndowmentInitializing=false;
        g.__omegaResourceEndowmentPromise=null;
      }
    })();
    return g.__omegaResourceEndowmentPromise;
  }
  // A country's resource extraction pass is needed only if it owns deposit/site
  // inputs. The previous boot path eagerly hydrated every country profile, including
  // empty countries, in one uninterrupted WebView task. On low-memory Android devices
  // that task could starve UI rendering and button events for several seconds.
  function resourceExtractionSourceCountryIndex(){
    const e=engine();
    const profiles=e?.countryProfiles&&typeof e.countryProfiles==='object'?e.countryProfiles:{};
    const deposits=Array.isArray(e?.deposits)?e.deposits:[];
    if(resourceWorkCountryIndexEngine!==e||
       resourceWorkCountryIndexProfiles!==profiles||
       resourceWorkCountryIndexDeposits!==deposits||
       resourceWorkCountryIndexDepositLength!==deposits.length){
      const next=new Set();
      for(const [key,p0] of Object.entries(profiles)){
        const p=p0||{},identity=p.identity||p;
        const country=canonical(identity.iso3||identity.countryId||identity.countryCode||identity.country_code||key);
        const modern=p.resource_infrastructure_context?.mineSites;
        const legacy=p.infrastructure_context?.mineSites;
        if(country&&((Array.isArray(modern)&&modern.length)||(Array.isArray(legacy)&&legacy.length)))next.add(country);
      }
      for(const row of deposits){
        const country=canonical(row?.countryCode||row?.countryIso3||row?.countryId||row?.iso3||row?.country);
        if(country)next.add(country);
      }
      resourceWorkCountryIndexEngine=e;
      resourceWorkCountryIndexProfiles=profiles;
      resourceWorkCountryIndexDeposits=deposits;
      resourceWorkCountryIndexDepositLength=deposits.length;
      resourceWorkCountryIndexCountries=next;
      resourceWorkCountryIndexBuildCount++;
    }
    return resourceWorkCountryIndexCountries;
  }
  function resourceExtractionWorkCountries(allCountries){
    const work=new Set(resourceExtractionSourceCountryIndex());
    const add=value=>{
      if(value===null||value===undefined||String(value).trim()==='')return;
      const cid=canonical(value);
      if(cid)work.add(cid);
    };
    try{
      const registry=g.__OmegaResourceIdentityRegistry;
      const countryIds=registry?.listMineSiteReferenceCountryIds?.()||[];
      for(const countryId of countryIds)add(countryId);
    }catch(_){}
    // Rebuild the global catalog index only after source mutation, then reuse
    // its country keys on every simulation turn instead of enumerating site rows.
    canonicalSiteCandidates('');
    for(const countryId of canonicalSitesByCountry.keys())add(countryId);
    const root=state()?.resource||{};
    for(const [countryId,row] of Object.entries(root)){
      if(!row||typeof row!=='object')continue;
      if((Array.isArray(row.mineSiteReferences)&&row.mineSiteReferences.length)||
         (row.mineSiteControllers&&typeof row.mineSiteControllers==='object'&&Object.keys(row.mineSiteControllers).length)||
         (Array.isArray(row.mines)&&row.mines.length)||
         (row.mineOutputs&&typeof row.mineOutputs==='object'&&Object.keys(row.mineOutputs).length)||
         (Array.isArray(row.mineProductionLedger)&&row.mineProductionLedger.length)){
        add(countryId);
      }
    }
    return allCountries.filter(country=>work.has(canonical(country)));
  }
  function yieldResourceExtractionToUi(){
    return new Promise(resolve=>{
      if(typeof g.setTimeout==='function')g.setTimeout(resolve,0);
      else Promise.resolve().then(resolve);
    });
  }
  function extractAll(){
    const t=turn();
    // A bootstrap pass can overlap the first live game turn. Keep one global pass in
    // flight; queue a newer turn behind it instead of running two country-wide passes.
    if(g.__omegaResourceExtractionPromise){
      if(g.__omegaResourceExtractionPromiseTurn===t)return g.__omegaResourceExtractionPromise;
      const pending=g.__omegaResourceExtractionPromise;
      return pending.then(()=>{
        const latestTurn=turn();
        if(g.__omegaResourceExtractionTurn===latestTurn)return{status:'ALREADY_EXTRACTED',turn:latestTurn};
        return extractAll();
      });
    }
    if(g.__omegaResourceExtractionTurn===t)return Promise.resolve({status:'ALREADY_EXTRACTED',turn:t});
    let shared=null;
    const workPromise=(async()=>{
      const initialized=await initialize();
      if(!g.__OmegaResourceReserveRegistry||initialized?.status==='FAILED'||initialized?.status==='WAITING_DEPENDENCIES')
        return initialized||{status:'WAITING_DEPENDENCIES'};
      const strategicPolicy=g.Omega?.ResourceStrategicPolicyRuntime||g.OmegaResourceStrategicPolicyRuntime;
      if(strategicPolicy?.loadRules){
        const ready=await strategicPolicy.loadRules();
        if(ready?.status!=='READY')return{status:'FAILED',reason:'STRATEGIC_RESOURCE_POLICY_RULES_NOT_READY',detail:ready};
      }
      // Recheck after initialization so a concurrent caller cannot start a second extraction pass.
      if(g.__omegaResourceExtractionTurn===t)return{status:'ALREADY_EXTRACTED',turn:t};
      g.__omegaResourceExtractionTurn=t;
      install();
      const allCountries=countries();
      const workCountries=resourceExtractionWorkCountries(allCountries);
      const diagnostics={
        status:'RUNNING',turn:t,totalCountryCount:allCountries.length,
        workCountryCount:workCountries.length,processedCountryCount:0,
        skippedCountryCount:allCountries.length-workCountries.length,yieldedBatchCount:0,
        startedAtMs:Date.now(),durationMs:null
      };
      g.__omegaResourceExtractionDiagnostics=diagnostics;
      const results=[];
      const COUNTRIES_PER_UI_SLICE=4;
      for(let index=0;index<workCountries.length;index++){
        const c=workCountries[index];
        const existing=state()?.resource?.[c]||{};
        let hydrationFailed=false;
        if(!Array.isArray(existing.mineSiteReferences)||!existing.mineSiteControllers){
          const hydrate=dispatch('OMEGA_RESOURCE_ENDOWMENT_HYDRATE',c,{correlationId:'RESOURCE-HYDRATE-LAZY-'+t+'-'+c});
          if(hydrate?.status!=='APPLIED'){
            results.push({countryId:c,result:{status:'FAILED',reason:'COUNTRY_HYDRATION_NOT_APPLIED',detail:hydrate}});
            hydrationFailed=true;
          }
        }
        if(!hydrationFailed){
          const result=dispatch('OMEGA_RESOURCE_EXTRACT_TICK',c,{correlationId:'RESOURCE-EXTRACT-'+t+'-'+c});
          publishCommittedExtractionEvents(c,result);
          results.push({countryId:c,result});
        }
        diagnostics.processedCountryCount=results.length;
        if((index+1)%COUNTRIES_PER_UI_SLICE===0&&index+1<workCountries.length){
          diagnostics.yieldedBatchCount++;
          await yieldResourceExtractionToUi();
        }
      }
      diagnostics.status='COMPLETED';
      diagnostics.durationMs=Math.max(0,Date.now()-diagnostics.startedAtMs);
      return{
        status:'COMPLETED',turn:t,results,
        totalCountryCount:diagnostics.totalCountryCount,
        processedCountryCount:diagnostics.processedCountryCount,
        skippedCountryCount:diagnostics.skippedCountryCount,
        yieldedBatchCount:diagnostics.yieldedBatchCount,
        durationMs:diagnostics.durationMs
      };
    })();
    shared=workPromise.finally(()=>{
      if(g.__omegaResourceExtractionPromise===shared){
        g.__omegaResourceExtractionPromise=null;
        g.__omegaResourceExtractionPromiseTurn=null;
      }
    });
    g.__omegaResourceExtractionPromiseTurn=t;
    g.__omegaResourceExtractionPromise=shared;
    return shared;
  }
  function onReady(){
    void scheduleResourceInitialization().then(function(initialized){
      if(initialized?.status==='READY')void scheduleResourceSupplementalData();
      const binding=g.Omega?.IndividualResourceSiteBinding||g.OmegaIndividualResourceSiteBinding;
      const last=g.__omegaResourceEndowmentLastBootstrap;
      const waitingCountrySelected=last?.status==='WAITING_FOR_PLAYER_COUNTRY'&&!!playerSimulationCountryId();
      if(initialized?.status==='READY'&&binding&&Array.isArray(binding.sites)&&binding.sites.length&&
         (!last||last.status==='FAILED'||waitingCountrySelected))void onSiteBindingReady();
    });
  }
  function publishBootstrapStatus(snapshot){
    const detail=Object.assign({eventType:'OMEGA_RESOURCE_BOOTSTRAP_STATUS',simulationTurn:turn(),source:'resource-endowment-runtime'},clone(snapshot||{}));
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function'){
        g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_BOOTSTRAP_STATUS',{detail}));
      }
    }catch(_){}
  }
  function resourceBucketForCountry(countryId){
    const root=state()?.resource||{},wanted=canonical(countryId);
    if(root[wanted]&&typeof root[wanted]==='object')return root[wanted];
    for(const key of Object.keys(root))if(canonical(key)===wanted&&root[key]&&typeof root[key]==='object')return root[key];
    return{};
  }
  function isCommercialBootstrapSite(site){
    if(!site||typeof site!=='object')return false;
    const siteId=String(site.siteId||'').trim(),runtime=site.runtime||{},operation=site.operation||site.operationProfile||{},simulation=site.simulation||{};
    if(!siteId||runtime.aliasOfSiteId||LEGACY_CANONICAL_ALIAS_IDS[siteId])return false;
    if(site.commercialExtraction===false||operation.commercialExtraction===false||simulation.commercialExtraction===false)return false;
    const status=String(operation.status||site.operationStatus||site.status||'').trim().toUpperCase().replace(/[\s-]+/g,'_');
    return !['NOT_APPLICABLE','NOT_APPLICABLE_SITE','N_A','NA'].includes(status);
  }

  function runtimeValueMissing(value){
    if(value===null||value===undefined||value==='')return true;
    if(typeof value==='number'&&!Number.isFinite(value))return true;
    if(typeof value==='string'&&/^(?:UNOBSERVED|UNKNOWN|UNRECORDED|NOT_RECORDED|NOT_REPORTED|UNSPECIFIED|SOURCE_STATUS_UNSPECIFIED|N\/A|NA)$/i.test(value.trim()))return true;
    if(Array.isArray(value))return value.length===0;
    if(typeof value==='object')return Object.keys(value).length===0;
    return false;
  }
  function fillRuntimeMissing(current,fallback){
    if(runtimeValueMissing(current))return clone(fallback);
    if(Array.isArray(current))return current.length?clone(current):clone(fallback);
    if(current&&fallback&&typeof current==='object'&&typeof fallback==='object'&&!Array.isArray(current)&&!Array.isArray(fallback)){
      const out=clone(current);
      for(const [key,value] of Object.entries(fallback)){
        out[key]=Object.prototype.hasOwnProperty.call(out,key)?fillRuntimeMissing(out[key],value):clone(value);
      }
      return out;
    }
    return clone(current);
  }
  // One deterministic gameplay profile for every physical commercial site.
  // It is deliberately separate from source/observed facts. Real/source values remain
  // intact under real.quantitative and sourceSiteRecord; these values exist only to run OMEGA.
  const MINEPLAY_DEFAULT_PROFILE_V1=Object.freeze({
    crude_oil:{rate:2500,rateUnit:'BBL_PER_DAY',reserveUnit:'BBL',grade:32,gradeUnit:'API_GRAVITY',purity:92},
    natural_gas:{rate:1200,rateUnit:'MMCF_PER_DAY',reserveUnit:'MMCF',grade:88,gradeUnit:'PERCENT',purity:95},
    gold:{rate:0.8,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:5.2,gradeUnit:'GRAMS_PER_TONNE',purity:92},
    silver:{rate:18,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:120,gradeUnit:'GRAMS_PER_TONNE',purity:94},
    diamond:{rate:8,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:0.65,gradeUnit:'CARATS_PER_TONNE',purity:90},
    uranium:{rate:120,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:0.12,gradeUnit:'PERCENT',purity:88},
    copper:{rate:6000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:0.9,gradeUnit:'PERCENT',purity:96},
    iron_ore:{rate:25000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:58,gradeUnit:'PERCENT',purity:96},
    coal:{rate:9000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:55,gradeUnit:'PERCENT',purity:88},
    bauxite:{rate:6500,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:42,gradeUnit:'PERCENT',purity:91},
    nickel:{rate:2200,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:1.4,gradeUnit:'PERCENT',purity:93},
    cobalt:{rate:950,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:0.18,gradeUnit:'PERCENT',purity:91},
    lithium:{rate:1400,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:1.1,gradeUnit:'PERCENT',purity:90},
    phosphate:{rate:4200,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:28,gradeUnit:'PERCENT',purity:89},
    potash:{rate:3600,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:18,gradeUnit:'PERCENT',purity:91},
    salt:{rate:7000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:92,gradeUnit:'PERCENT',purity:98},
    limestone:{rate:10000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:82,gradeUnit:'PERCENT',purity:94},
    construction_aggregate:{rate:12000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:85,gradeUnit:'PERCENT',purity:92},
    rare_earth:{rate:750,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES_ORE',grade:4.5,gradeUnit:'PERCENT',purity:90},
    natural_graphite:{rate:900,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:12,gradeUnit:'PERCENT',purity:92}
  });
  function mineplayStableFactor(countryId,siteId,resourceId){
    const seed=String(siteId)+'|'+String(countryId)+'|'+String(resourceId);
    let hash=2166136261;
    for(let i=0;i<seed.length;i++)hash=Math.imul(hash^seed.charCodeAt(i),16777619)>>>0;
    return 0.72+((hash%5901)/10000);
  }
  function mineplayMetricNumber(metric,key){
    const value=metric&&typeof metric==='object'?metric[key]:null;
    const raw=value&&typeof value==='object'?(value.value??value.quantity??value.amount??value.rate):value;
    return n(raw);
  }
  function mineplayUsableUnit(value,fallback){
    const raw=String(value??'').trim(),key=raw.toUpperCase().replace(/[\s-]+/g,'_');
    if(!raw||['UNOBSERVED','UNQUANTIFIED','NOT_RECORDED','NOT_REPORTED','UNKNOWN','UNSPECIFIED',
      'SOURCE_STATUS_UNSPECIFIED','SOURCE_UNSPECIFIED','N/A','NA','UNIT_UNKNOWN'].includes(key))return fallback;
    return raw;
  }
  function mineplayAuthorityAllowsValue(metric,key){
    const amount=mineplayMetricNumber(metric,key),status=String(metric?.status||'').trim().toUpperCase();
    if(amount===null||amount<=0)return false;
    if(['UNOBSERVED','UNQUANTIFIED','NOT_RECORDED','NOT_REPORTED','REPORTED_TEXT_ONLY','UNKNOWN','UNSPECIFIED','SOURCE_STATUS_UNSPECIFIED','SOURCE_UNSPECIFIED','N/A','NA'].includes(status))return false;
    return true;
  }
  function mineplayQuantityUnitCompatible(resourceId,quantity,unit,metric){
    const normalizer=g.Omega?.ResourceQuantityNormalization||g.OmegaResourceQuantityNormalization;
    if(typeof normalizer?.normalizeQuantity!=='function')return true;
    if(!String(unit||'').trim())return false;
    const provenance=metric?.quantityNormalization&&typeof metric.quantityNormalization==='object'?metric.quantityNormalization:{};
    const recordedSourceUnit=String(provenance.sourceUnit||metric?.sourceUnit||'').trim();
    const recordedSourceQuantity=n(provenance.sourceQuantity??metric?.sourceQuantity);
    if(recordedSourceUnit&&recordedSourceQuantity!==null){
      const recomputed=normalizer.normalizeQuantity(resourceId,recordedSourceQuantity,recordedSourceUnit,{simulationOnly:true});
      if(!Number.isFinite(Number(recomputed?.quantity))||Number(recomputed.quantity)<=0)return false;
      const declaredOutput=n(provenance.normalizedQuantity??provenance.quantity??quantity);
      if(declaredOutput!==null&&Math.abs(Number(recomputed.quantity)-declaredOutput)>Math.max(1e-6,Math.abs(declaredOutput)*1e-8))return false;
    }
    const normalized=normalizer.normalizeQuantity(resourceId,quantity,unit,{simulationOnly:true});
    return Number.isFinite(Number(normalized?.quantity))&&Number(normalized.quantity)>0;
  }
  function completeMineplayQuantitativeV1(rawQuantitative,countryId,siteId,resourceId){
    const q=clone(rawQuantitative||{}),profile=MINEPLAY_DEFAULT_PROFILE_V1[resourceId]||{
      rate:2000,rateUnit:'TONNES_PER_DAY',reserveUnit:'TONNES',grade:35,gradeUnit:'PERCENT',purity:90
    };
    const factor=mineplayStableFactor(countryId,siteId,resourceId);
    const rateMetric=q.production&&typeof q.production==='object'?clone(q.production):{};
    const sourceRateUnit=mineplayUsableUnit(rateMetric.rateUnit||rateMetric.unit||rateMetric.sourceRateUnit,profile.rateUnit);
    const suppliedRate=mineplayAuthorityAllowsValue(rateMetric,'rate')&&
      mineplayQuantityUnitCompatible(resourceId,mineplayMetricNumber(rateMetric,'rate'),sourceRateUnit,rateMetric);
    const rawUnit=mineplayUsableUnit(rateMetric.unit||rateMetric.sourceRateUnit,profile.rateUnit);
    const rate=suppliedRate?mineplayMetricNumber(rateMetric,'rate'):Math.max(0.01,Math.round(profile.rate*factor*100)/100);
    // A simulated daily fallback uses a declared gameplay unit, not the potentially
    // incompatible unit attached to an observed annual figure (for example ROM ore).
    const rateUnit=String(suppliedRate?mineplayUsableUnit(rawUnit,'UNIT_UNKNOWN'):(profile.rateUnit||'TONNES_PER_DAY'));
    const reserveMetric=q.reserve&&typeof q.reserve==='object'?clone(q.reserve):{};
    const sourceReserveUnit=mineplayUsableUnit(reserveMetric.unit,profile.reserveUnit);
    const suppliedReserve=mineplayAuthorityAllowsValue(reserveMetric,'quantity')&&
      mineplayQuantityUnitCompatible(resourceId,mineplayMetricNumber(reserveMetric,'quantity'),sourceReserveUnit,reserveMetric);
    const reserve= suppliedReserve?mineplayMetricNumber(reserveMetric,'quantity'):
      Math.max(1,Math.round(rate*365*400));
    const reserveUnit=String(suppliedReserve?sourceReserveUnit:(profile.reserveUnit||'TONNES'));
    const sourceAnnualUnit=mineplayUsableUnit(rateMetric.annualUnit||rateMetric.unit||rateMetric.sourceRateUnit,rateUnit.replace(/_PER_DAY$/,'_PER_YEAR'));
    const annualMetric=mineplayAuthorityAllowsValue(rateMetric,'annual')&&
      mineplayQuantityUnitCompatible(resourceId,mineplayMetricNumber(rateMetric,'annual'),sourceAnnualUnit,rateMetric)
        ?mineplayMetricNumber(rateMetric,'annual'):null;
    const productionStatus=suppliedRate&&rateMetric.status?String(rateMetric.status).toUpperCase():'SIMULATED';
    const annualStatus=annualMetric!==null?(rateMetric.annualStatus||rateMetric.status||'OBSERVED'):'SIMULATED';
    q.production={
      ...rateMetric,rate,annual:annualMetric!==null&&annualMetric>0?annualMetric:Math.round(rate*365*100)/100,
      unit:rateUnit,
      annualUnit:annualMetric!==null?sourceAnnualUnit:
        mineplayUsableUnit(rateUnit.replace(/_PER_DAY$/,'_PER_YEAR'),rateUnit),
      ...(annualMetric===null&&mineplayMetricNumber(rateMetric,'annual')!==null?{
        sourceAnnualEvidence:{
          quantity:mineplayMetricNumber(rateMetric,'annual'),unit:rateMetric.annualUnit||rateMetric.unit||null,
          status:rateMetric.annualStatus||rateMetric.status||'UNOBSERVED',
          disposition:'SOURCE_UNIT_INCOMPATIBLE_WITH_GAMEPLAY_RESOURCE_UNIT'
        }
      }:{}),
      rateStatus:rateMetric.rateStatus||(suppliedRate?(rateMetric.status||'SOURCE_REPORTED'):'SIMULATED'),
      annualStatus,
      period:rateMetric.period||'DAILY_AND_ANNUAL',status:productionStatus,
      authority:rateMetric.authority||(productionStatus==='SIMULATED'?'GAMEPLAY_SIMULATION':'SOURCE_REPORTED'),
      basis:rateMetric.basis||(productionStatus==='SIMULATED'?'DETERMINISTIC_SITE_PROFILE_V1':null)
    };
    const reserveStatus=suppliedReserve&&reserveMetric.status?String(reserveMetric.status).toUpperCase():'SIMULATED';
    q.reserve={
      ...reserveMetric,quantity:reserve,unit:reserveUnit,status:reserveStatus,
      ...(suppliedReserve?{}:{
        sourceReserveEvidence:mineplayMetricNumber(reserveMetric,'quantity')!==null?{
          quantity:mineplayMetricNumber(reserveMetric,'quantity'),unit:reserveMetric.unit||null,
          status:reserveMetric.status||'UNOBSERVED',authority:reserveMetric.authority||null,
          quantityNormalization:clone(reserveMetric.quantityNormalization||null),
          disposition:'SOURCE_UNIT_INCOMPATIBLE_WITH_GAMEPLAY_RESOURCE_UNIT'
        }:reserveMetric.sourceReserveEvidence||null,
        quantityNormalization:null
      }),
      authority:reserveMetric.authority||(reserveStatus==='SIMULATED'?'GAMEPLAY_SIMULATION':'SOURCE_REPORTED'),
      basis:reserveMetric.basis||(reserveStatus==='SIMULATED'?'DETERMINISTIC_400_YEAR_GAMEPLAY_HORIZON':null)
    };
    const unitlessFallback=(key,value,unit,period,compatibilityResourceId=null)=>{
      const metric=q[key]&&typeof q[key]==='object'?clone(q[key]):{};
      const valueKey=key==='throughput'?'value':'value';
      const metricUnit=mineplayUsableUnit(metric.unit,unit);
      const valid=mineplayAuthorityAllowsValue(metric,valueKey)&&
        (!compatibilityResourceId||mineplayQuantityUnitCompatible(compatibilityResourceId,
          mineplayMetricNumber(metric,valueKey),metricUnit,metric));
      const numeric=valid?mineplayMetricNumber(metric,valueKey):value;
      const status=valid&&metric.status?String(metric.status).toUpperCase():'SIMULATED';
      q[key]={
        ...metric,[valueKey]:numeric,unit:valid?metricUnit:unit,
        ...(valid?{}:{
          sourceQuantityEvidence:mineplayMetricNumber(metric,valueKey)!==null?{
            quantity:mineplayMetricNumber(metric,valueKey),unit:metric.unit||null,status:metric.status||'UNOBSERVED',
            disposition:compatibilityResourceId?'SOURCE_UNIT_INCOMPATIBLE_WITH_GAMEPLAY_RESOURCE_UNIT':'GAMEPLAY_FALLBACK'
          }:metric.sourceQuantityEvidence||null
        }),
        ...(period?{period:metric.period||period}:{}),
        status,authority:valid?(metric.authority||(status==='SIMULATED'?'GAMEPLAY_SIMULATION':'SOURCE_REPORTED')):'GAMEPLAY_SIMULATION',
        basis:metric.basis||(status==='SIMULATED'?'DETERMINISTIC_SITE_PROFILE_V1':null)
      };
    };
    const gradeDefaults=profile.grade;
    unitlessFallback('grade',Math.max(0.01,Math.round(gradeDefaults*factor*100)/100),profile.gradeUnit);
    unitlessFallback('recovery',Math.round((78+((Math.floor(factor*10000)%1500)/100))*100)/100,'PERCENT','PROCESSING_CYCLE');
    unitlessFallback('purity',Math.min(99.5,Math.round((profile.purity+((Math.floor(factor*10000)%501)/100))*100)/100),'PERCENT');
    const throughputExisting=q.throughput&&typeof q.throughput==='object'?clone(q.throughput):{};
    const throughputUnit=mineplayAuthorityAllowsValue(throughputExisting,'value')&&
      mineplayQuantityUnitCompatible(resourceId,mineplayMetricNumber(throughputExisting,'value'),
        mineplayUsableUnit(throughputExisting.unit,rateUnit),throughputExisting)
        ?mineplayUsableUnit(throughputExisting.unit,rateUnit):rateUnit;
    unitlessFallback('throughput',Math.max(0.01,Math.round(rate*0.88*100)/100),throughputUnit,'DAILY',resourceId);
    const capacity=q.capacity&&typeof q.capacity==='object'?clone(q.capacity):{};
    const sourceCapacityUnit=mineplayUsableUnit(capacity.gameplayUnit||capacity.rateUnit||capacity.unit,rateUnit);
    const capacityUnitCompatible=mineplayQuantityUnitCompatible(resourceId,
      mineplayMetricNumber(capacity,'nominal')??mineplayMetricNumber(capacity,'maximum')??mineplayMetricNumber(capacity,'minimum')??1,
      sourceCapacityUnit,capacity);
    const suppliedNominal=mineplayAuthorityAllowsValue(capacity,'nominal')&&capacityUnitCompatible;
    const nominal=suppliedNominal?mineplayMetricNumber(capacity,'nominal'):Math.max(0.01,Math.round(rate*1.15*100)/100);
    const minCandidate=capacityUnitCompatible?mineplayMetricNumber(capacity,'minimum'):null;
    const maxCandidate=capacityUnitCompatible?mineplayMetricNumber(capacity,'maximum'):null;
    const minimum=minCandidate!==null&&minCandidate>0&&minCandidate<=nominal?minCandidate:Math.max(0.01,Math.round(nominal*0.65*100)/100);
    const maximum=maxCandidate!==null&&maxCandidate>=nominal?maxCandidate:Math.max(nominal,Math.round(nominal*1.35*100)/100);
    const capacityStatus=suppliedNominal&&capacity.status?String(capacity.status).toUpperCase():'SIMULATED';
    q.capacity={
      ...capacity,minimum,nominal,maximum,unit:rateUnit,gameplayUnit:rateUnit,
      sourceUnit:capacity.unit||capacity.sourceUnit||null,sourceStatus:capacity.status||null,
      ...(suppliedNominal?{}:{
        sourceCapacityEvidence:capacity.nominal!==undefined?{
          nominal:capacity.nominal,minimum:capacity.minimum,maximum:capacity.maximum,
          unit:capacity.unit||null,status:capacity.status||'UNOBSERVED',
          disposition:'SOURCE_UNIT_INCOMPATIBLE_WITH_GAMEPLAY_RESOURCE_UNIT'
        }:capacity.sourceCapacityEvidence||null
      }),
      period:'DAILY',
      status:capacityStatus,authority:capacity.authority||(capacityStatus==='SIMULATED'?'GAMEPLAY_SIMULATION':'SOURCE_REPORTED'),
      basis:capacity.basis||(capacityStatus==='SIMULATED'?'DETERMINISTIC_SITE_CAPACITY_PROFILE_V1':null)
    };
    q.quantitativeProvenance={
      ...(q.quantitativeProvenance||{}),
      upstreamAuthority:q.quantitativeProvenance?.upstreamAuthority||q.quantitativeProvenance?.authority||null,
      authority:'GAMEPLAY_SIMULATION_OVERLAY',
      method:'OMEGA_UNIFIED_MINEPLAY_PROFILE_V1',
      externalMeasuredValuePromotion:false,
      gameplayHorizonYears:Number(q.quantitativeProvenance?.gameplayHorizonYears)||400,
      missingMetricPolicy:'SIMULATED_GAMEPLAY_DEFAULTS_ONLY',
      sourceObservationsPreservedSeparately:true
    };
    q.completeness=q.completeness||{};
    for(const key of ['reserve','production','grade','recovery','throughput','purity','capacity']){
      q.completeness[key]=q[key]?.status||'UNOBSERVED';
    }
    return q;
  }
  function normalizeBoundSiteForRuntime(input={}){
    // This normalization path only reads the incoming row. Every value retained in
    // the canonical result is detached at the field boundary below, so cloning the
    // entire multi-layer site here would duplicate the same large tree before merge.
    const source=input&&typeof input==='object'?input:{},raw=source.sourceSiteRecord||source.resourceJsonReference||source.rawSiteReference||{};
    const identity=source.identity||{},real=source.real||{};
    const resourceId=rid(real.resourceId||identity.resourceTypeId||source.resourceId||source.resourceTypeId||
      raw.resourceId||raw.resourceTypeId||raw.resourceTypeKey||raw.resId||'');
    const countryId=canonical(source.countryId||identity.countryIso3||identity.countryId||source.countryCode||
      source.location?.countryIso3||raw.countryId||raw.countryCode||raw.country||'');
    const siteId=String(source.siteId||source.siteReferenceKey||raw.siteId||raw.id||'').trim();
    const siteName=String(source.siteName||source.name||raw.siteName||raw.name||siteId).trim();
    const location=source.location||real.location||raw.location||{};
    const rawCoords=location.coordinates||source.coordinates||real.coordinates||raw.location?.coordinates||
      raw.coordinates||raw;
    const lat=n(rawCoords?.lat??rawCoords?.latitude??source.lat??raw.lat??raw.latitude);
    const lng=n(rawCoords?.lng??rawCoords?.lon??rawCoords?.longitude??source.lng??source.lon??raw.lng??raw.lon??raw.longitude);
    if(!siteId||!/^[A-Z]{3}$/.test(countryId)||!resourceId||lat===null||lat < -90||lat > 90||lng===null||lng < -180||lng > 180)
      return{status:'REJECTED',reason:'SITE_ID_COUNTRY_RESOURCE_OR_COORDINATES_INVALID',siteId:siteId||null,countryId:countryId||null,resourceId:resourceId||null};
    if(source.runtime?.aliasOfSiteId||raw.runtime?.aliasOfSiteId||source.map?.markerEligible===false||
       LEGACY_CANONICAL_ALIAS_IDS[siteId])return{status:'REJECTED',reason:'SITE_ALIAS_OR_NON_MARKER_CANNOT_EXECUTE',siteId,countryId,resourceId};
    const status=String(source.operation?.status||source.operation?.operationalStatus||raw.operation?.status||
      source.operationStatus||source.status||raw.status||'SOURCE_STATUS_UNSPECIFIED');
    const commercialExtraction=source.commercialExtraction!==false&&source.operation?.commercialExtraction!==false&&
      raw.commercialExtraction!==false&&raw.operation?.commercialExtraction!==false&&
      String(status).toUpperCase()!=='NOT_APPLICABLE';
    if(!commercialExtraction)return{status:'REJECTED',reason:'NON_COMMERCIAL_SITE',siteId,countryId,resourceId};
    const siteType=String(source.siteType||identity.siteType||raw.siteType||raw.assetType||'RESOURCE_SITE');
    let sourceQuantitative=fillRuntimeMissing(
      fillRuntimeMissing(clone(source.quantitative||{}),real.quantitative||{}),raw.quantitative||{});
    const realQuantitative=fillRuntimeMissing(
      fillRuntimeMissing(clone(real.quantitative||{}),source.quantitative||{}),raw.quantitative||{});
    const completionRecord=simulationReserveMap?.[siteId]||null;
    const completionReserve=completionRecord?.quantityCompletionDatasetId==='OMEGA_RESOURCE_SITE_QUANTITY_COMPLETION_V1'
      ?(completionRecord.reserve||completionRecord.quantitative?.reserve||null):null;
    const currentReserve=sourceQuantitative.reserve&&typeof sourceQuantitative.reserve==='object'?sourceQuantitative.reserve:{};
    const currentReserveQuantity=mineplayMetricNumber(currentReserve,'quantity');
    const currentReserveUnit=mineplayUsableUnit(currentReserve.unit,MINEPLAY_DEFAULT_PROFILE_V1[resourceId]?.reserveUnit||'TONNES');
    const currentReserveUsable=mineplayAuthorityAllowsValue(currentReserve,'quantity')&&
      mineplayQuantityUnitCompatible(resourceId,currentReserveQuantity,currentReserveUnit,currentReserve);
    if(completionReserve&&String(completionReserve.status||'').toUpperCase()==='SIMULATED'&&
       mineplayQuantityUnitCompatible(resourceId,completionReserve.quantity,completionReserve.unit,completionReserve)&&
       !currentReserveUsable){
      sourceQuantitative={
        ...sourceQuantitative,
        reserve:{
          ...completionReserve,status:'SIMULATED',authority:'SIMULATED_SITE_QUANTITY_COMPLETION_V1',
          sourceUnit:completionReserve.sourceUnit||completionReserve.quantityNormalization?.sourceUnit||completionReserve.unit,
          quantityNormalization:null,
          sourceEvidence:completionReserve.sourceEvidence||{
            source:'resource_site_quantity_completion_v1.json',
            authority:'SIMULATION_ONLY_SOURCE_UNIT_VALIDATED',
            sourceQuantity:completionReserve.sourceQuantity??completionReserve.quantity,
            sourceUnit:completionReserve.sourceUnit||completionReserve.quantityNormalization?.sourceUnit||completionReserve.unit
          }
        }
      };
    }
    const quantitative=completeMineplayQuantitativeV1(sourceQuantitative,countryId,siteId,resourceId);
    const preferredMode=['crude_oil','natural_gas'].includes(resourceId)?'pipeline':
      ['coal','iron_ore','limestone','construction_aggregate','phosphate','bauxite','potash','salt'].includes(resourceId)?'rail':'truck';
    const simulation=clone(source.simulation||raw.simulation||{});
    const production=quantitative.production||{},capacity=quantitative.capacity||{},reserve=quantitative.reserve||{};
    simulation.productionRate=Number(production.rate);
    simulation.productionRateUnit=String(production.unit||'TONNES_PER_DAY');
    simulation.annualProduction=Number(production.annual);
    simulation.annualProductionUnit=String(production.annualUnit||'TONNES_PER_YEAR');
    simulation.minimumDailyCapacity=Number(capacity.minimum);
    simulation.nominalDailyCapacity=Number(capacity.nominal);
    simulation.maximumDailyCapacity=Number(capacity.maximum);
    simulation.dailyThroughput=Number(quantitative.throughput?.value);
    simulation.dailyThroughputUnit=String(quantitative.throughput?.unit||production.unit||'TONNES_PER_DAY');
    simulation.reserveQuantity=Number(reserve.quantity);
    simulation.reserveUnit=String(reserve.unit||'TONNES');
    simulation.reserveHorizonYears=Number(quantitative.quantitativeProvenance?.gameplayHorizonYears)||400;
    simulation.productionReadiness='CAPACITY_READY';
    simulation.gameplayProductionEnabled=true;
    simulation.productionAuthority='SIMULATED_OR_SOURCE_REPORTED_GAMEPLAY_PROFILE';
    simulation.productionProfileId='OMEGA_UNIFIED_MINEPLAY_PROFILE_V1';
    simulation.factoryBinding={
      ...clone(simulation.factoryBinding||{}),
      countryId,resourceId,warehouseId:'WH-'+countryId+'-RAW',
      requiresSameCountryWarehouse:true,requiresSiteSpecificRecipe:true,
      status:simulation.factoryBinding?.status||'RUNTIME_CATALOG_LOOKUP_REQUIRED',
      authority:simulation.factoryBinding?.authority||'RUNTIME_CATALOG'
    };
    if(!Array.isArray(simulation.transportRoute)||simulation.transportRoute.length===0){
      simulation.transportRoute=[{
        routeId:'SIM_ROUTE:'+countryId+':'+siteId,
        mode:preferredMode,transportMode:preferredMode,
        sourceNode:'MINE:'+countryId+':'+siteId,destinationNode:'WH-'+countryId+'-RAW',
        sourceCountryId:countryId,destinationCountryId:countryId,
        distanceKm:null,distanceStatus:'UNOBSERVED',routeStatus:'SIMULATED_ROUTE_TEMPLATE',
        authority:'SIMULATED_TOPOLOGY_FALLBACK',countryIsolationKey:countryId
      }];
      simulation.routeAuthority='SIMULATED_TOPOLOGY_FALLBACK';
    }else{
      simulation.transportRoute=simulation.transportRoute.map((route,index)=>({
        ...clone(route||{}),
        routeId:route?.routeId||'SITE_ROUTE:'+countryId+':'+siteId+':'+(index+1),
        mode:route?.mode||route?.transportMode||preferredMode,
        transportMode:route?.transportMode||route?.mode||preferredMode,
        sourceNode:route?.sourceNode||'MINE:'+countryId+':'+siteId,
        destinationNode:route?.destinationNode||'WH-'+countryId+'-RAW',
        sourceCountryId:countryId,destinationCountryId:countryId,
        distanceKm:n(route?.distanceKm)??null,
        distanceStatus:route?.distanceStatus||(n(route?.distanceKm)!==null?'SIMULATED':'UNOBSERVED'),
        countryIsolationKey:countryId,
        authority:route?.authority||'SITE_SPECIFIC_SIMULATED_ROUTE'
      }));
    }
    const operation=fillRuntimeMissing(source.operation||raw.operation||{},{
      status,operationalStatus:status,commercialExtraction:true,
      statusAuthority:source.operation?.statusAuthority||raw.operation?.statusAuthority||'SOURCE_REPORTED_OR_UNOBSERVED'
    });
    const processing=fillRuntimeMissing(source.processing||raw.processing||{},{
      recipeSource:'resource_industrial_catalog_v1.json',
      recipeResolution:'RUNTIME_CATALOG_LOOKUP',
      siteSpecificRecipeRequired:true,
      status:'CATALOG_LOOKUP_REQUIRED',
      authority:'RUNTIME_CATALOG'
    });
    const logistics=fillRuntimeMissing(source.logistics||raw.logistics||{},{
      routeRequired:true,transportMode:preferredMode,
      distanceStatus:'UNOBSERVED',routeStatus:'SIMULATED_ROUTE_TEMPLATE',
      authority:'SIMULATED_TOPOLOGY_FALLBACK',
      countryIsolationKey:countryId
    });
    const coordinates={...clone(location.coordinates||{}),lat,lng};
    const normalized=normalizeSiteRecord({
      ...source,siteId,siteName,countryId,siteType,resourceTypeId:resourceId,
      identity:{...clone(identity),countryIso3:countryId,resourceTypeId:resourceId,siteType},
      real:{...clone(real),resourceId,siteType,location:{...clone(location),coordinates},quantitative:clone(realQuantitative)},
      location:{...clone(location),countryName:location.countryName||source.countryName||raw.countryName||null,
        countryIso3:countryId,coordinates},
      coordinates,ownership:fillRuntimeMissing(source.ownership||raw.ownership||{},{
        owner:source.owner||raw.owner||null,operator:source.operator||raw.operator||null
      }),
      operation,quantitative,processing,logistics,simulation,
      map:{...clone(source.map||raw.map||{}),markerEligible:true,countryIsolationKey:countryId},
      runtime:{...clone(source.runtime||raw.runtime||{}),
        sourceIdentityAuthority:source.runtime?.identityAuthority||raw.runtime?.identityAuthority||'RESOURCE_JSON_SITE_BINDING',
        identityAuthority:'CANONICAL_SITE_REGISTRY',quantityAuthority:'SIMULATED',
        productionAuthority:'SIMULATED',requiresSiteSpecificRoute:true,requiresFactoryBinding:true,
        countryWarehouseId:'WH-'+countryId+'-RAW'},
      quantitativeProvenance:fillRuntimeMissing(source.quantitativeProvenance||quantitative.quantitativeProvenance||{},{
        authority:'SIMULATED_RUNTIME_FALLBACK'
      }),
      sourceReference:fillRuntimeMissing(source.sourceReference||raw.sourceReference||{},{
        sourcePath:source.sourcePath||raw.sourcePath||'RESOURCE_JSON_SITE_BINDING',
        authority:'RESOURCE_JSON_SITE_BINDING'
      }),
      sourceSiteRecord:{
        ...clone(raw),id:String(raw.id||raw.siteId||siteId),siteId,
        siteName:String(raw.siteName||raw.name||siteName),
        countryId:canonical(raw.countryId||raw.countryCode||countryId),countryCode:canonical(raw.countryCode||raw.countryId||countryId),
        resourceId:String(raw.resourceId||raw.resourceTypeId||raw.resId||resourceId),
        resourceTypeId:String(raw.resourceTypeId||raw.resourceId||raw.resId||resourceId),siteType,
        status:raw.status||status,commercialExtraction,
        lat:raw.lat??lat,lng:raw.lng??raw.lon??lng,
        location:fillRuntimeMissing(raw.location||{}, {countryIso3:countryId,coordinates})
      }
    });
    return{status:'READY',site:normalized,siteId,countryId,resourceId};
  }
  function mergeBoundSiteIntoCanonical(input={},syncContext=null){
    const prepared=normalizeBoundSiteForRuntime(input);
    if(prepared.status!=='READY')return prepared;
    const {site,siteId,countryId,resourceId}=prepared;
    canonicalSiteCatalogMap=canonicalSiteCatalogMap||{};
    const existing=canonicalSiteCatalogMap[siteId]||null;
    if(existing&&canonical(existing.countryId||existing.identity?.countryIso3)!==countryId)
      return{status:'REJECTED',reason:'SITE_COUNTRY_IDENTITY_CONFLICT',siteId,countryId,resourceId};
    const existingResource=rid(existing?.identity?.resourceTypeId||existing?.real?.resourceId||
      existing?.sourceSiteRecord?.resourceId||existing?.resourceId||'');
    if(existingResource&&existingResource!==resourceId)
      return{status:'REJECTED',reason:'SITE_RESOURCE_IDENTITY_CONFLICT',siteId,countryId,resourceId,existingResource};
    const oldCoordinates=existing?.location?.coordinates||existing?.coordinates||{};
    const oldLat=n(oldCoordinates.lat??oldCoordinates.latitude),oldLng=n(oldCoordinates.lng??oldCoordinates.lon??oldCoordinates.longitude);
    const wasExecutable=!!existing&&!!existingResource&&oldLat!==null&&Math.abs(oldLat)<=90&&oldLng!==null&&Math.abs(oldLng)<=180;
    let merged=existing?fillRuntimeMissing(existing,site):site;
    merged={...merged,siteId,countryId,siteName:runtimeValueMissing(existing?.siteName)?site.siteName:existing.siteName,
      resourceTypeId:resourceId,
      identity:{...clone(merged.identity||{}),countryIso3:countryId,resourceTypeId:resourceId,
        siteType:merged.identity?.siteType||site.identity.siteType},
      real:{...clone(merged.real||{}),resourceId,
        quantitative:fillRuntimeMissing(merged.real?.quantitative||{},site.quantitative)},
      location:fillRuntimeMissing(merged.location||{},site.location),
      operation:fillRuntimeMissing(merged.operation||{},site.operation),
      quantitative:fillRuntimeMissing(merged.quantitative||{},site.quantitative),
      processing:fillRuntimeMissing(merged.processing||{},site.processing),
      logistics:fillRuntimeMissing(merged.logistics||{},site.logistics),
      simulation:fillRuntimeMissing(merged.simulation||{},site.simulation),
      map:{...clone(site.map||{}),...clone(merged.map||{}),countryIsolationKey:countryId},
      runtime:{...clone(site.runtime||{}),...clone(merged.runtime||{}),
        identityAuthority:'CANONICAL_SITE_REGISTRY',
        quantityAuthority:merged.runtime?.quantityAuthority||'SIMULATED',
        productionAuthority:merged.runtime?.productionAuthority||'SIMULATED',
        requiresSiteSpecificRoute:true,requiresFactoryBinding:true,
        countryWarehouseId:'WH-'+countryId+'-RAW'},
      sourceSiteRecord:fillRuntimeMissing(merged.sourceSiteRecord||{},site.sourceSiteRecord),
      sourceReference:fillRuntimeMissing(merged.sourceReference||{},site.sourceReference)
    };
    if(!merged.location?.coordinates||n(merged.location.coordinates.lat??merged.location.coordinates.latitude)===null||
       n(merged.location.coordinates.lng??merged.location.coordinates.lon??merged.location.coordinates.longitude)===null)
      merged.location={...clone(merged.location||{}),coordinates:clone(site.location.coordinates)};
    merged=normalizeSiteRecord(merged);
    const serializedBefore=existing?JSON.stringify(existing):'';
    const serializedAfter=JSON.stringify(merged);
    const changed=!existing||serializedBefore!==serializedAfter;
    if(changed)canonicalSiteCatalogMap[siteId]=merged;
    else merged=existing;
    const data=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData;
    if(data&&changed){
      if(!Array.isArray(data.sites))data.sites=[];
      let index=syncContext?.dataSiteIndex instanceof Map?syncContext.dataSiteIndex.get(siteId):
        data.sites.findIndex(row=>String(row?.siteId||'')===siteId);
      if(Number.isInteger(index)&&index>=0)data.sites[index]=clone(merged);
      else{
        index=data.sites.length;data.sites.push(clone(merged));
        if(syncContext?.dataSiteIndex instanceof Map)syncContext.dataSiteIndex.set(siteId,index);
      }
      data.totalSiteCount=Object.keys(canonicalSiteCatalogMap).length;
      data.runtimeSiteBindingSync={authority:'RESOURCE_JSON_SITE_BINDING',lastUpdatedTurn:turn(),siteCount:data.totalSiteCount};
    }
    const becameExecutable=!wasExecutable;
    if(changed){
      if(syncContext)syncContext.indexesChanged=true;
      else{
        invalidateCanonicalSiteIndexes();
        mineSiteReferenceCache.clear();siteExecutionRowsCache.clear();siteExecutionRowsCacheTurn=-1;
        occurrenceRowsCache.clear();occurrenceRowsCacheTurn=null;
      }
    }
    return{status:!existing?'REGISTERED':changed?'ENRICHED':'EXISTS',siteId,countryId,resourceId,
      changed,executionRequired:!existing||becameExecutable};
  }
  async function syncBoundSiteRegistry(rows=[]){
    const loaded=await loadCanonicalSiteCatalogData();
    if(loaded?.status!=='READY')return{status:'FAILED',reason:loaded?.reason||'CANONICAL_SITE_CATALOG_NOT_READY',registeredCount:0,enrichedCount:0,rejectedCount:0,executionSiteIdsByCountry:{}};
    const executionSiteIdsByCountry={},errors=[];
    const catalogData=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData;
    if(catalogData&&!Array.isArray(catalogData.sites))catalogData.sites=[];
    const dataSiteIndex=catalogData?new Map():null;
    if(dataSiteIndex)for(let index=0;index<catalogData.sites.length;index++){
      const siteId=String(catalogData.sites[index]?.siteId||'').trim();
      if(siteId&&!dataSiteIndex.has(siteId))dataSiteIndex.set(siteId,index);
    }
    const syncContext={dataSiteIndex,indexesChanged:false};
    let registeredCount=0,enrichedCount=0,rejectedCount=0,processedRows=0;
    const seen=new Set();
    for(const input of Array.isArray(rows)?rows:[]){
      if(processedRows>0&&processedRows%64===0)await yieldResourceInitializationToUi();
      processedRows++;
      const candidateId=String(input?.siteId||input?.siteReferenceKey||input?.sourceSiteRecord?.siteId||input?.sourceSiteRecord?.id||'').trim();
      if(!candidateId||seen.has(candidateId))continue;
      seen.add(candidateId);
      const result=mergeBoundSiteIntoCanonical(input,syncContext);
      if(result.status==='REGISTERED')registeredCount++;
      else if(result.status==='ENRICHED')enrichedCount++;
      else if(result.status==='REJECTED'){
        rejectedCount++;
        if(errors.length<40)errors.push({siteId:candidateId,reason:result.reason||'SITE_BINDING_REJECTED'});
      }
      if(result.executionRequired&&result.countryId&&result.siteId){
        executionSiteIdsByCountry[result.countryId]=executionSiteIdsByCountry[result.countryId]||[];
        executionSiteIdsByCountry[result.countryId].push(result.siteId);
      }
    }
    if(syncContext.indexesChanged){
      invalidateCanonicalSiteIndexes();
      mineSiteReferenceCache.clear();siteExecutionRowsCache.clear();siteExecutionRowsCacheTurn=-1;
      occurrenceRowsCache.clear();occurrenceRowsCacheTurn=null;
    }
    for(const ids of Object.values(executionSiteIdsByCountry))ids.sort();
    const siteCount=Object.keys(canonicalSiteCatalogMap||{}).length;
    const summary={status:'READY',sourceSiteCount:Array.isArray(rows)?rows.length:0,siteCount,
      registeredCount,enrichedCount,rejectedCount,executionSiteIdsByCountry,errors,simulationOnlyDefaults:true};
    g.__OmegaResourceSiteBindingSync=clone(summary);
    try{if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
      g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_SITE_BINDING_SYNCED',{detail:clone(summary)}));}catch(_){}
    return summary;
  }

  function onSiteBindingReady(){
    const binding=g.Omega?.IndividualResourceSiteBinding||g.OmegaIndividualResourceSiteBinding;
    if(!binding||!Array.isArray(binding.sites)||binding.sites.length===0)return;
    const t=turn(),last=g.__omegaResourceEndowmentLastBootstrap;
    if(g.__omegaResourceEndowmentBootstrapPromise)return;
    const sites=binding.sites.filter(isCommercialBootstrapSite);
    const selectedCountryId=playerSimulationCountryId();
    const activeCountrySites=selectedCountryId?sites.filter(site=>
      canonical(site?.countryId||site?.identity?.countryIso3||'')===selectedCountryId):[];
    const failureSnapshot=(initialized)=>({
      status:'FAILED',resultStatus:initialized?.status||'FAILED',turn:t,siteCount:binding.sites.length,
      commercialCandidateCount:activeCountrySites.length,productionCapableSiteCount:null,productionCapablePercent:null,
      currentTurnProducingSiteCount:null,extractedRecordCount:0,blockedOccurrenceCount:0,
      failedCountryCount:null,blockedSiteCount:null,unverifiedSiteCount:activeCountrySites.length,blockedSites:[],
      reason:initialized?.reason||'RESOURCE_RUNTIME_NOT_READY',detail:clone(initialized||null)
    });
    const work=(async function(){
      const initialized=await initialize({coreOnly:true});
      if(initialized?.status==='READY')void scheduleResourceSupplementalData();
      if(initialized?.status!=='READY'){
        const snapshot=failureSnapshot(initialized);
        g.__omegaResourceEndowmentLastBootstrap=snapshot;
        publishBootstrapStatus(snapshot);
        return snapshot;
      }
      const bindingSync=await syncBoundSiteRegistry(binding.sites);
      if(bindingSync.status!=='READY'){
        const snapshot=failureSnapshot({status:'FAILED',reason:bindingSync.reason||'SITE_BINDING_REGISTRY_SYNC_FAILED'});
        snapshot.bindingSync=clone(bindingSync);
        g.__omegaResourceEndowmentLastBootstrap=snapshot;
        publishBootstrapStatus(snapshot);
        return snapshot;
      }
      // The canonical catalog is shared static reference data. Only hydrate
      // operational records for the authoritative player country, never every
      // country's production state while the WebView is starting.
      if(!selectedCountryId){
        const snapshot={
          status:'WAITING_FOR_PLAYER_COUNTRY',turn:t,siteCount:binding.sites.length,
          commercialCandidateCount:0,productionCapableSiteCount:null,productionCapablePercent:null,
          currentTurnProducingSiteCount:0,extractedRecordCount:0,blockedOccurrenceCount:0,
          failedCountryCount:0,blockedSiteCount:0,unverifiedSiteCount:0,blockedSites:[],
          bindingSync:{status:bindingSync.status,siteCount:bindingSync.siteCount,
            registeredCount:bindingSync.registeredCount,enrichedCount:bindingSync.enrichedCount,
            rejectedCount:bindingSync.rejectedCount},
          reason:'PLAYER_COUNTRY_NOT_SELECTED'
        };
        g.__omegaResourceEndowmentLastBootstrap=snapshot;
        publishBootstrapStatus(snapshot);
        return snapshot;
      }
      const hydrationCountryIds=activeCountrySites.length?[selectedCountryId]:[];
      for(let hydrationIndex=0;hydrationIndex<hydrationCountryIds.length;hydrationIndex++){
        const countryId=hydrationCountryIds[hydrationIndex];
        const bucket=state()?.resource?.[countryId]||{};
        if(hasHydratedCountryExtractionState(countryId,bucket))continue;
        const hydration=await hydrateCountry(countryId);
        const payload=hydration?.result||hydration;
        if(hydration?.status!=='APPLIED'||payload?.accepted===false){
          bindingSync.hydrationFailures=bindingSync.hydrationFailures||[];
          bindingSync.hydrationFailures.push({countryId,status:hydration?.status||'UNAVAILABLE',reason:payload?.reason||hydration?.reason||'SITE_BINDING_HYDRATION_NOT_COMMITTED'});
        }
      }
      const prior=g.__omegaResourceEndowmentLastBootstrap;
      const hasNewExecutionSites=(bindingSync.executionSiteIdsByCountry[selectedCountryId]||[]).length>0;
      if(prior&&Number(prior.turn)===t&&['COMPLETED','DEGRADED','NO_OUTPUT'].includes(String(prior.status))&&!hasNewExecutionSites){
        prior.bindingSync={status:bindingSync.status,registeredCount:bindingSync.registeredCount,enrichedCount:bindingSync.enrichedCount,
          rejectedCount:bindingSync.rejectedCount,siteCount:bindingSync.siteCount};
        g.__omegaResourceEndowmentLastBootstrap=prior;
        return prior;
      }
      // Bootstrap only registers shared static reference data. The selected-country
      // economy runtime owns the per-turn extraction tick; startup must not advance
      // production or touch another country's operational state.
      const result={
        status:'COMPLETED',turn:t,results:[],countryId:selectedCountryId||null,
        reason:selectedCountryId?'PRODUCTION_TICK_DEFERRED_TO_PLAYER_COUNTRY_TURN':'PLAYER_COUNTRY_NOT_SELECTED',
        automaticProductionDeferred:true
      };
      const countryResults=Array.isArray(result?.results)?result.results:[];
      const failedCountryRows=countryResults.filter(function(row){
        return row?.result?.status!=='APPLIED'||row?.result?.result?.accepted===false;
      });
      const responseRecords=[];
      let blockedOccurrenceCount=0;
      for(const row of countryResults){
        const payload=row?.result?.result||row?.result||{};
        if(Array.isArray(payload.records))for(const record of payload.records){
          if((n(record?.approvedQuantity??record?.quantity)||0)>0)responseRecords.push(record);
        }
        blockedOccurrenceCount+=Math.max(0,Number(payload.blocked)||0);
      }
      const outputKeys=new Set(),producingSiteIds=new Set();
      const countryState=resourceBucketForCountry(selectedCountryId);
      const outputs=Object.values(countryState.mineOutputs&&typeof countryState.mineOutputs==='object'?countryState.mineOutputs:{});
      const outputsBySite=new Map(),outputsByOccurrence=new Map();
      const appendOutputIndex=(index,key,row)=>{
        if(!key)return;
        let rows=index.get(key);
        if(!rows){rows=[];index.set(key,rows);}
        rows.push(row);
      };
      for(const output of outputs){
        const siteId=String(output?.siteReferenceKey||output?.siteId||'').trim();
        const occurrenceKey=String(output?.occurrenceKey||'').trim();
        appendOutputIndex(outputsBySite,siteId,output);
        appendOutputIndex(outputsByOccurrence,occurrenceKey,output);
        const outputTurn=n(output?.simulationTurn??output?.turn);
        if(outputTurn!==t)continue;
        const quantity=n(output?.producedQuantity??output?.approvedQuantity??output?.quantity)||0;
        const key=String(output?.batchId||occurrenceKey||siteId).trim();
        if(quantity>0){
          if(key)outputKeys.add(key);
          if(siteId)producingSiteIds.add(siteId);
        }
      }
      for(const record of Array.isArray(countryState.mineProductionLedger)?countryState.mineProductionLedger:[]){
        if(n(record?.turn)!==t||(n(record?.quantity)||0)<=0)continue;
        const key=String(record?.batchId||record?.productionId||'').trim();
        if(key)outputKeys.add(key);
        const siteId=String(record?.siteReferenceKey||record?.siteId||'').trim();
        if(siteId)producingSiteIds.add(siteId);
      }
      for(const record of responseRecords){
        const key=String(record?.producedBatch?.batchId||record?.batchId||record?.extractionId||record?.occurrenceKey||'').trim();
        if(key)outputKeys.add(key);
        const siteId=String(record?.siteReferenceKey||record?.siteId||'').trim();
        if(siteId)producingSiteIds.add(siteId);
      }
      const blockedSites=[];
      let productionCapableSiteCount=0;
      for(const site of activeCountrySites){
        const siteId=String(site.siteId||'').trim(),cid=canonical(site.countryId||site.identity?.countryIso3||'');
        const controller=countryState.mineSiteControllers&&typeof countryState.mineSiteControllers==='object'?countryState.mineSiteControllers[siteId]:null;
        const linked=Array.isArray(controller?.linkedOccurrenceKeys)?controller.linkedOccurrenceKeys.map(String):[];
        const path=countryState.minePaths&&typeof countryState.minePaths==='object'?countryState.minePaths[siteId]:null;
        const produced=producingSiteIds.has(siteId);
        let currentBlocked=null;
        const seenOutputs=new Set();
        const inspectOutput=output=>{
          if(!output||seenOutputs.has(output))return;
          seenOutputs.add(output);
          if(currentBlocked||n(output?.simulationTurn??output?.turn)!==t)return;
          if(String(output?.status||'').toUpperCase().startsWith('BLOCKED')||output?.blockReason)currentBlocked=output;
        };
        for(const output of outputsBySite.get(siteId)||[])inspectOutput(output);
        for(const occurrenceKey of linked){
          for(const output of outputsByOccurrence.get(occurrenceKey)||[])inspectOutput(output);
        }
        let reason=null;
        if(!controller)reason='COUNTRY_NOT_HYDRATED';
        else if(controller.extractionExecutable!==true||linked.length===0)reason=String(controller.extractionPathStatus||controller.blockReason||'BLOCKED_MISSING_QUANTITATIVE_DATA');
        else if(!produced&&path?.status==='BLOCKED')reason=String(path.blockReason||'EXTRACTION_PATH_BLOCKED');
        else if(!produced&&currentBlocked)reason=String(currentBlocked.blockReason||currentBlocked.status||'EXTRACTION_BLOCKED');
        if(produced||(!reason&&controller?.extractionExecutable===true&&linked.length>0))productionCapableSiteCount++;
        else blockedSites.push({siteId,siteName:String(site.siteName||site.name||siteId),countryId:cid,reason:reason||'PRODUCTION_CAPABILITY_NOT_CONFIRMED'});
      }
      const blockedSiteCount=Math.max(0,activeCountrySites.length-productionCapableSiteCount);
      const productionCapablePercent=activeCountrySites.length?Math.round(productionCapableSiteCount/activeCountrySites.length*1000)/10:0;
      const rawStatus=String(result?.status||'UNKNOWN');
      const extractedRecordCount=outputKeys.size;
      const status=rawStatus==='COMPLETED'
        ?(failedCountryRows.length?'DEGRADED':(extractedRecordCount>0?'COMPLETED':'NO_OUTPUT'))
        :rawStatus;
      const reason=failedCountryRows[0]?.result?.reason||failedCountryRows[0]?.result?.result?.reason||
        result?.reason||(status==='NO_OUTPUT'?'NO_CURRENT_TURN_EXTRACTION_RECORDS':null);
      const snapshot={
        bindingSync:{status:bindingSync.status,siteCount:bindingSync.siteCount,registeredCount:bindingSync.registeredCount,enrichedCount:bindingSync.enrichedCount,rejectedCount:bindingSync.rejectedCount,hydrationFailures:bindingSync.hydrationFailures||[]},
        status,resultStatus:rawStatus,productionStatus:producingSiteIds.size?'ACTIVE_THIS_TURN':'NO_CURRENT_TURN_OUTPUT',
        turn:t,siteCount:binding.sites.length,commercialCandidateCount:activeCountrySites.length,
        productionCapableSiteCount,productionCapablePercent,currentTurnProducingSiteCount:producingSiteIds.size,
        extractedRecordCount,blockedOccurrenceCount,failedCountryCount:failedCountryRows.length,
        blockedSiteCount,unverifiedSiteCount:0,blockedSites:blockedSites.slice(0,80),reason
      };
      g.__omegaResourceEndowmentLastBootstrap=snapshot;
      publishBootstrapStatus(snapshot);
      return snapshot;
    })().catch(function(error){
      const snapshot=failureSnapshot({status:'FAILED',reason:String(error?.message||error)});
      snapshot.reason=String(error?.message||error);
      g.__omegaResourceEndowmentLastBootstrap=snapshot;
      g.OmegaResourceEndowmentRuntimeError=snapshot.reason;
      publishBootstrapStatus(snapshot);
      return snapshot;
    }).finally(function(){g.__omegaResourceEndowmentBootstrapPromise=null;});
    g.__omegaResourceEndowmentBootstrapPromise=work;
    return work;
  }
  function diagnostics(){
    const r=g.__OmegaResourceReserveRegistry, e=engine(), mines=[];
    for(const c of countries()){
      const m=state()?.resource?.[c]?.mines;if(Array.isArray(m))mines.push(...m);
    }
    let batchCount=0,warehouseCount=0,latestMineOutputs=0,inventoryLotCount=0,minePathCount=0,mineSiteReferenceCount=0,mineSiteControllerCount=0,structuredMineCount=0,executableAssetCount=0,fieldAssetCount=0;
    for(const c of countries()){
      const rs=state()?.resource?.[c]||{};
      mineSiteReferenceCount+=Array.isArray(rs.mineSiteReferences)?rs.mineSiteReferences.length:0;
      mineSiteControllerCount+=rs.mineSiteControllers&&typeof rs.mineSiteControllers==='object'?Object.keys(rs.mineSiteControllers).length:0;
      batchCount+=Array.isArray(rs.batches)?rs.batches.length:0;
      warehouseCount+=rs.warehouse?.warehouseId?1:0;
      latestMineOutputs+=rs.mineOutputs&&typeof rs.mineOutputs==='object'?Object.keys(rs.mineOutputs).length:0;
      inventoryLotCount+=rs.inventoryLots&&typeof rs.inventoryLots==='object'?Object.keys(rs.inventoryLots).length:0;
      minePathCount+=rs.minePaths&&typeof rs.minePaths==='object'?Object.keys(rs.minePaths).length:0;
      if(Array.isArray(rs.mines)){structuredMineCount+=rs.mines.filter(x=>!x?.simulationGenerated).length;executableAssetCount+=rs.mines.filter(x=>x?.simulationGenerated===true).length;fieldAssetCount+=rs.mines.filter(x=>x?.simulationGenerated===true&&['OIL_FIELD','GAS_FIELD'].includes(x?.assetType)).length;}
    }
    const modeledSiteReferenceCount=Number(g.__OmegaResourceSiteReferenceCount)||Number(e?.mineSiteReferenceCount)||Object.values(e?.countryProfiles||{}).reduce((sum,p)=>{
      const sites=p?.resource_infrastructure_context?.mineSites||p?.infrastructure_context?.mineSites||[];
      return sum+(Array.isArray(sites)?sites.length:0);
    },0)||Number(g.__OmegaResourceKnowledgeModel?.refCatalog?.allReferences?.length)||0;
    // Global registry count is authoritative even before every country's runtime state is materialized.
    // Alias/non-marker rows remain visible in source/model diagnostics but never count as physical map sites.
    // Read the already-built index: status snapshots must not enumerate the
    // global catalog again when the UI asks for diagnostics.
    canonicalSiteCandidates('');
    const canonicalSiteReferenceCount=[...canonicalSitesByCountry.values()].reduce((sum,rows)=>sum+rows.length,0);
    const globalCanonicalSiteCount=canonicalSiteReferenceCount||mineSiteReferenceCount||modeledSiteReferenceCount;
    let profileDerivedExecutableAssetCount=0,profileDerivedActiveAssetCount=0,profileDerivedBlockedAssetCount=0;for(const c of countries()){const rs=state()?.resource?.[c]||{};const outs=rs.mineOutputs&&typeof rs.mineOutputs==='object'?Object.values(rs.mineOutputs):[];const simOuts=outs.filter(x=>x?.simulationGenerated===true);profileDerivedExecutableAssetCount+=simOuts.length;profileDerivedActiveAssetCount+=simOuts.filter(x=>x?.status==='APPROVED'||x?.status==='PARTIALLY_APPROVED').length;profileDerivedBlockedAssetCount+=simOuts.filter(x=>String(x?.status||'').startsWith('BLOCKED')).length;} return{version:VERSION,unifiedAssetSchemaVersion:g.GSRSK_Part04?.UNIFIED_ASSET_SCHEMA_VERSION||'UNKNOWN',engineReady:!!e?.isReady,dataAuthority:'RESOURCE_JSON + PER_SITE_SIMULATION_RESERVE_DATA',dataLoad:clone(e?.getDataLoadReport?.()||e?.dataLoadReport||null),identityRegistryReady:!!g.__OmegaResourceIdentityRegistry,reserveRegistryReady:!!r,countryCount:countries().length,mineCount:mines.length,structuredMineCount,executableAssetCount,fieldAssetCount,mineSiteReferenceCount:globalCanonicalSiteCount,mineSiteControllerCount:globalCanonicalSiteCount,lastBootstrap:clone(g.__omegaResourceEndowmentLastBootstrap||null),materializedMineSiteReferenceCount:mineSiteReferenceCount,materializedMineSiteControllerCount:mineSiteControllerCount,modeledMineSiteReferenceCount:modeledSiteReferenceCount,compiledReserveStates:r?.reserveStates?.size||0,batchCount,warehouseCount,latestMineOutputs,inventoryLotCount,minePathCount,profileDerivedExecutableAssetCount,profileDerivedActiveAssetCount,profileDerivedBlockedAssetCount,siteReferenceRowIndex:{buildCount:siteReferenceRowIndexBuildCount,cacheHitCount:siteReferenceRowIndexHitCount,indexedReferenceCount:siteReferenceRowIndexIndexedCount,lookupCount:siteReferenceRowIndexLookupCount,selectedReferenceCount:siteReferenceRowIndexSelectedCount},resourceWorkCountryIndex:{buildCount:resourceWorkCountryIndexBuildCount,countryCount:resourceWorkCountryIndexCountries.size},countryRowCaches:{maxEntries:MAX_COUNTRY_INDEX_CACHE_ENTRIES,occurrenceRows:{buildCount:occurrenceRowsCacheBuildCount,cacheHitCount:occurrenceRowsCacheHitCount,evictionCount:occurrenceRowsCacheEvictionCount,entryCount:occurrenceRowsCache.size},siteExecutionRows:{buildCount:siteExecutionRowsCacheBuildCount,cacheHitCount:siteExecutionRowsCacheHitCount,evictionCount:siteExecutionRowsCacheEvictionCount,entryCount:siteExecutionRowsCache.size}},siteReferenceSourceIndex:{canonicalCatalogBuildCount:canonicalSiteIndexBuildCount,canonicalIndexedCountryCount:canonicalSitesByCountry.size,knowledgeReferenceBuildCount:knowledgeReferenceCountryIndexBuildCount,knowledgeReferenceIndexedRowCount:knowledgeReferenceCountryIndexRowCount},extractionHistoryIndexCache:{buildCount:extractionHistoryIndexCacheBuildCount,hitCount:extractionHistoryIndexCacheHitCount,indexedRows:extractionHistoryIndexRowsIndexed,reusedRows:extractionHistoryIndexRowsReused,activeContexts:extractionHistoryIndexCaches.size},canonicalSiteExtractionIndex:{buildCount:canonicalSiteExtractionIndexBuildCount,cacheHitCount:canonicalSiteExtractionIndexHitCount,indexedRows:canonicalSiteExtractionIndexIndexedRows},fullEffortPolicy:'MODEL_DRIVEN'};
  }
  function init(){
    install();
    if(engine()?.isReady)void scheduleResourceInitialization();
    g.addEventListener?.('OMEGA_READY',onReady);
    // Resource mutations do not change static site bindings. Re-running core and
    // supplemental bootstrap for every state update repeats catalog scans and fetches.
    g.addEventListener?.('OMEGA_GAME_SESSION_STARTED',onReady);
    g.addEventListener?.('OMEGA_RESOURCE_SITE_BINDING_READY',onSiteBindingReady);
    g.addEventListener?.('OMEGA_RESOURCE_MINE_COMMISSIONED',onMineCommissioned);
    return diagnostics();
  }
  function registerCanonicalSiteSimulationRecord(input={}){
    const row=normalizeSiteRecord(clone(input)),siteId=String(row?.siteId||'').trim();
    const countryId=canonical(row?.countryId||row?.identity?.countryIso3||''),resourceId=rid(row?.identity?.resourceTypeId||row?.resourceId||row?.resourceTypeId);
    const lat=n(row?.location?.coordinates?.lat),lng=n(row?.location?.coordinates?.lng);
    if(!siteId||!/^[A-Z]{3}$/.test(countryId)||!resourceId||lat===null||lat<-90||lat>90||lng===null||lng<-180||lng>180)
      return{status:'REJECTED',reason:'CANONICAL_SITE_IDENTITY_OR_COORDINATES_INVALID'};
    if(row?.runtime?.aliasOfSiteId||LEGACY_CANONICAL_ALIAS_IDS[siteId])return{status:'REJECTED',reason:'CANONICAL_SITE_ALIAS_CANNOT_EXECUTE'};
    if(row?.map?.markerEligible===false||row?.operation?.commercialExtraction===false||
       String(row?.operation?.status||'').toUpperCase()==='NOT_APPLICABLE')
      return{status:'REJECTED',reason:'CANONICAL_SITE_NOT_COMMERCIALLY_EXECUTABLE'};
    canonicalSiteCatalogMap=canonicalSiteCatalogMap||{};
    if(canonicalSiteCatalogMap[siteId])return{status:'EXISTS',siteId,countryId,resourceId,identityAuthority:'CANONICAL_SITE_REGISTRY'};
    row.countryId=countryId;row.identity=row.identity||{};row.identity.countryIso3=countryId;row.identity.resourceTypeId=resourceId;
    row.map=row.map||{markerEligible:true,countryIsolationKey:countryId};
    row.runtime={...(row.runtime||{}),identityAuthority:'CANONICAL_SITE_REGISTRY',quantityAuthority:'SIMULATED',
      productionAuthority:'SIMULATED',requiresFactoryBinding:true,requiresSiteSpecificRoute:true};
    canonicalSiteCatalogMap[siteId]=row;
     invalidateCanonicalSiteIndexes();
    const data=g.OmegaResourceSiteCanonicalCatalogData||g.Omega?.ResourceSiteCanonicalCatalogData;
    if(data&&Array.isArray(data.sites)&&!data.sites.some(x=>String(x?.siteId||'')===siteId)){
      data.sites.push(clone(row));
      data.totalSiteCount=data.sites.length;
      data.dynamicSimulationSiteCount=Math.max(0,n(data.dynamicSimulationSiteCount)||0)+1;
    }
    mineSiteReferenceCache.clear();siteExecutionRowsCache.clear();siteExecutionRowsCacheTurn=-1;occurrenceRowsCache.clear();occurrenceRowsCacheTurn=null;
    return{status:'REGISTERED',siteId,countryId,resourceId,identityAuthority:'CANONICAL_SITE_REGISTRY',
      quantityAuthority:'SIMULATED',productionAuthority:'SIMULATED'};
  }
  const API=Object.freeze({
    VERSION,diagnostics,initialize,extractAll,extractCountry,hydrateCountry,countryResourceState,countryMines,
    countryMineSiteReferences:function(c){return clone(state()?.resource?.[canonical(c)]?.mineSiteReferences||mineSiteReferenceRows(c));},
    countryMineSiteControllers:function(c){return clone(state()?.resource?.[canonical(c)]?.mineSiteControllers||{});},
    registerCanonicalSiteSimulationRecord,startCountryProduction,normalizeBoundSiteForRuntime,
    compile
  });
  g.Omega=g.Omega||{};g.Omega.ResourceEndowmentRuntime=API;g.OmegaResourceEndowmentRuntime=API;
  try{init();}catch(e){g.OmegaResourceEndowmentRuntimeError=String(e?.message||e);}
})(typeof window!=='undefined'?window:globalThis);