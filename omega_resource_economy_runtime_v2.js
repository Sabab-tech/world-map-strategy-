/* OMEGA RESOURCE ECONOMY RUNTIME v2.1
   Deposit -> Extraction -> Batch -> Inventory -> Processing -> Factory
   -> Market/Internal Contract -> Trade Settlement -> Company/Worker/Supplier/Transport
   -> Fiscal Receipt -> Treasury -> Interoperability
*/
(function(g){
  'use strict';

  var VERSION='2.2.0';
  var handlerInstallReport={ready:false,registered:0,total:0,actionRegistrationWarnings:[],errors:[]};
  var activeTurnPublicationScope=null;
  var resourceEconomyTurnParticipantRegistered=false;
  var resourceEconomyLegacyTurnListener=null;
  var DEFAULT_RULES={
    schemaVersion:'1.0.0',
    inventory:{legacyOpeningBalancePolicy:'PRESERVE_AND_MARK',batchConsumptionPolicy:'FIFO',sellableSurplusPolicy:'OBSERVED_INVENTORY_ONLY'},
    fiscal:{royaltyRate:0.02,resourceTaxRate:0.01,corporateTaxRate:0.20,exportDutyRate:0,otherReceiptRate:0},
    operatingAllocation:{workerIncomeRate:0.12,transportRevenueRate:0.05},
    runtime:{maxLedgerEntries:2048,maxBatches:8192},
    market:{offerFractionOfObservedInventory:0.25,minOfferQuantity:1},
    demand:{enabled:false,resourceProfiles:{}},
    actions:{
       survey:{durationTurns:2,maxResultRecords:64},
       facilityExpansion:{capacityIncreaseFraction:0.25,durationTurns:4,budgetUnitsPerCapacityUnit:10,reservationExpiresAfterTurns:64},
       strategicBuffer:{targetDays:30,maxTransferBatches:128}
     },
  };

  function clone(v,seen){
    if(v===null||typeof v!=='object')return v;
    seen=seen||[];
    for(var i=0;i<seen.length;i++)if(seen[i][0]===v)return seen[i][1];
    var out=Array.isArray(v)?[]:{};
    seen.push([v,out]);
    Object.keys(v).forEach(function(k){
      if(k==='__proto__'||k==='constructor'||typeof v[k]==='function'||v[k]===undefined)return;
      out[k]=clone(v[k],seen);
    });
    return out;
  }
  // Inventory is a flat resourceId -> quantity map. Copy scalar balances directly
  // instead of allocating a WeakMap and entering recursive clone for every entry.
  // Preserve deep isolation for legacy/non-scalar values and the clone() filtering rules.
  function cloneInventoryQuantities(value){
    if(value===null||typeof value!=='object')return{};
    if(Array.isArray(value))return clone(value);
    var out={},seen=[[value,out]],keys=Object.keys(value);
    for(var i=0;i<keys.length;i++){
      var key=keys[i];
      if(key==='__proto__'||key==='constructor')continue;
      var item=value[key];
      if(typeof item==='function'||item===undefined)continue;
      out[key]=item!==null&&typeof item==='object'?clone(item,seen):item;
    }
    return out;
  }
  // Copy only the collection boundary for transaction handlers that replace rows
  // rather than mutate existing row objects. Nested lots/ledger rows stay read-only
  // until an individual row is copied immediately before a write.
  function copyMapShallow(value){
    if(!value||typeof value!=='object'||Array.isArray(value))return{};
    var out={},keys=Object.keys(value);
    for(var i=0;i<keys.length;i++){
      var key=keys[i];
      if(key==='__proto__'||key==='constructor')continue;
      var item=value[key];
      if(typeof item==='function'||item===undefined)continue;
      out[key]=item;
    }
    return out;
  }
  // Warehouses mutate only the resource-quantity book and the receipt/batch-ID
  // arrays in these handlers. Keep all other nested metadata read-only by reference.
  function cloneWarehouseForMutation(value,fallback){
    var source=value&&typeof value==='object'?value:(fallback||{}),out=copyMapShallow(source);
    if(source.availableByResource&&typeof source.availableByResource==='object')
      out.availableByResource=cloneInventoryQuantities(source.availableByResource);
    if(Array.isArray(source.storedBatchIds))out.storedBatchIds=source.storedBatchIds.slice();
    if(Array.isArray(source.receipts))out.receipts=source.receipts.slice();
    return out;
  }
  function resolveInventoryKey(base,pending,resourceId){
    var key=String(resourceId??'').trim();
    if(!key)return key;
    if(Object.prototype.hasOwnProperty.call(pending||{},key)||Object.prototype.hasOwnProperty.call(base||{},key))return key;
    var keys=Object.keys(base||{});
    for(var i=0;i<keys.length;i++)if(tok(keys[i])===tok(key))return keys[i];
    keys=Object.keys(pending||{});
    for(var j=0;j<keys.length;j++)if(tok(keys[j])===tok(key))return keys[j];
    return key;
  }
  function readInventoryQuantity(base,pending,key){
    return Object.prototype.hasOwnProperty.call(pending||{},key)
      ?pending[key]:(base||{})[key];
  }
  function stageInventoryQuantity(ctx,base,key,value){
    var name=String(key??'').trim();
    if(!name||name==='__proto__'||name==='constructor')return false;
    if(name.indexOf('.')>=0){
      var snapshot=cloneInventoryQuantities(base||{});
      Object.defineProperty(snapshot,name,{value:value,writable:true,enumerable:true,configurable:true});
      ctx.stateTransaction.set('resource.inventory',snapshot);
      return true;
    }
    ctx.stateTransaction.set('resource.inventory.'+name,value);
    return true;
  }
  function stageInventoryQuantities(ctx,base,changes){
    var keys=Object.keys(changes||{});
    if(!keys.length)return true;
    if(keys.some(function(key){return !key||key==='__proto__'||key==='constructor';}))return false;
    if(keys.some(function(key){return key.indexOf('.')>=0;})){
      var snapshot=cloneInventoryQuantities(base||{});
      keys.forEach(function(key){Object.defineProperty(snapshot,key,{value:changes[key],writable:true,enumerable:true,configurable:true});});
      ctx.stateTransaction.set('resource.inventory',snapshot);
      return true;
    }
    keys.forEach(function(key){ctx.stateTransaction.set('resource.inventory.'+key,changes[key]);});
    return true;
  }
  function num(v){if(v===null||v===undefined||v===''||typeof v==='boolean')return null;var n=Number(v);return Number.isFinite(n)?n:null;}
  function id(v){return String(v==null?'':v).trim().toUpperCase();}
  function tok(v){return String(v==null?'':v).normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');}
  function state(){return g.Game&&g.Game.state?g.Game.state:(g.gameState||{});}
  function turn(){
    var s=state(),x=s&&s.simulation?num(s.simulation.turn):null;
    if(x!==null)return x;
    x=num(s&&s.turn);if(x!==null)return x;
    x=num(s&&s.simulationTurn);if(x!==null)return x;
    return 0;
  }
  function registry(){return g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||(g.Omega&&g.Omega.CanonicalIdentity)||null;}
  function canonical(v){
    var raw=v&&typeof v==='object'
      ?(v.iso3||v.iso3Code||v.countryCode||v.countryId||v.code||v.name||v.id||v.canonicalId):v;
    var direct=id(raw);
    if(/^[A-Z]{3}$/.test(direct))return direct;
    try{
      var r=registry(),x=r&&typeof r.resolveCountry==='function'?r.resolveCountry(raw):null,
        source=x&&x.raw&&x.raw.raw||x&&x.raw&&x.raw.datasets&&x.raw.datasets['countries.json']||x&&x.raw||x||{},
        iso3=source.iso3||source.iso3Code||x&&x.iso3||x&&x.iso3Code||
          (String(source.countryCode||'').trim().length===3?source.countryCode:null)||
          (String(x&&x.countryCode||'').trim().length===3?x.countryCode:null)||
          (String(source.countryId||'').trim().length===3?source.countryId:null)||
          (String(x&&x.countryId||'').trim().length===3?x.countryId:null);
      if(iso3&&/^[A-Z]{3}$/.test(id(iso3)))return id(iso3);
      var engineCountry=g.ResourceMinistryEngine?.normalizeCountryCode?.(raw);
      if(engineCountry&&/^[A-Z]{3}$/.test(id(engineCountry)))return id(engineCountry);
      if(x&&/^[A-Z]{3}$/.test(id(x.id)))return id(x.id);
      if(x&&/^[A-Z]{3}$/.test(id(x.canonicalId)))return id(x.canonicalId);
    }catch(_){}
    return direct;
  }
  function countries(){
    var r=registry(),out=[];
    try{
      if(r&&typeof r.list==='function'){
        var a=r.list('COUNTRY');
        if(!Array.isArray(a)||!a.length)a=r.list();
        if(Array.isArray(a))a.forEach(function(v){
          var x=canonical(v);
          if(x&&out.indexOf(x)<0)out.push(x);
        });
      }
    }catch(_){}
    if(!out.length){
      var rr=state().resource||{};
      Object.keys(rr).forEach(function(k){var x=canonical(k);if(x&&out.indexOf(x)<0)out.push(x);});
    }
    return out.sort();
  }
  function playerSimulationCountryId(){
    var sim=g.Omega&&g.Omega.Simulation,root=state()||{};
    var session=root.simulation&&root.simulation.session||sim&&sim.world&&sim.world.state&&sim.world.state.simulation&&sim.world.state.simulation.session||{};
    var direct=null;
    try{if(sim&&typeof sim.getPlayerCountryId==='function')direct=sim.getPlayerCountryId();}catch(_){}
    var candidates=[session.playerCountryId,direct,root.simulation&&root.simulation.playerCountryId,root.playerCountryId,root.playerCountryCode,
      g.Game&&(g.Game.playerCountryId||g.Game.playerCountryCode||g.Game.playerCountry),g.OMEGA_PLAYER_COUNTRY_ID];
    for(var i=0;i<candidates.length;i++){
      var value=candidates[i],raw=value&&typeof value==='object'?(value.iso3||value.iso3Code||value.countryCode||value.countryId||value.code||value.id||value.name):value;
      var cid=canonical(raw);
      if(cid&&cid!=='GLOBAL'&&cid!=='WORLD'&&/^[A-Z0-9]{2,3}$/.test(cid))return cid;
    }
    return null;
  }

  function bucket(c,domain){
    var root=state()[domain];if(!root||typeof root!=='object')return null;
    var cid=canonical(c);
    if(root[cid]&&typeof root[cid]==='object')return root[cid];
    var ks=Object.keys(root);
    for(var i=0;i<ks.length;i++)if(canonical(ks[i])===cid)return root[ks[i]];
    return null;
  }
  function read(c,path){
    var p=String(path||'').split('.'),cur=bucket(c,p.shift());
    for(var i=0;i<p.length;i++){
      if(cur==null||!Object.prototype.hasOwnProperty.call(Object(cur),p[i]))return undefined;
      cur=cur[p[i]];
    }
    return cur;
  }
  function interop(){return(g.Omega&&g.Omega.MinistryInteroperability)||g.OmegaMinistryInteroperability||null;}
  function boundary(){return(g.Omega&&g.Omega.ResourceCountryBoundaryGuard)||g.OmegaResourceCountryBoundaryGuard||null;}
  function financialIdempotencyKey(){
    return Array.prototype.slice.call(arguments).map(function(value){
      return encodeURIComponent(String(value==null?'':value).trim());
    }).join(':');
  }
  function dispatch(owner,type,c,payload){
    var m=interop(),data=payload||{};
    if(!m||typeof m.dispatchCommand!=='function')return{status:'UNAVAILABLE',reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    try{
      var options={turn:turn(),commandType:type,correlationId:(data.correlationId||data.transactionId||data.saleId||data.settlementId)||null};
      var key=String(data.idempotencyKey||'').trim();
      if(key)options.commandId=['OMEGA-RESOURCE-ECON-V2',canonical(c),String(owner),String(type),key].join(':');
      return m.dispatchCommand(owner,type,canonical(c),data,options);
    }catch(e){return{status:'FAILED',reason:String(e&&e.message||e)};}
  }
  function emit(type,c,payload,source){
    var m=interop(),cid=canonical(c);
    try{
      if(m&&typeof m.emitEvent==='function')return m.emitEvent(type,cid,source||'resource-economy',
        {countryId:cid,payload:clone(payload||{}),source:source||'resource-economy',simulationTurn:turn()},
        {turn:turn(),correlationId:(payload&&(payload.correlationId||payload.transactionId||payload.saleId||payload.settlementId))||null});
    }catch(_){}
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')g.dispatchEvent(new g.CustomEvent(type,{detail:{eventType:type,countryId:cid,payload:clone(payload||{}),simulationTurn:turn()}}));
    }catch(_){}
    return null;
  }
  function rules(){return g.__OmegaResourceEconomyRules||DEFAULT_RULES;}
  function loadRules(){
    if(g.__OmegaResourceEconomyRules)return Promise.resolve(g.__OmegaResourceEconomyRules);
    if(typeof fetch!=='function'){g.__OmegaResourceEconomyRules=clone(DEFAULT_RULES);return Promise.resolve(g.__OmegaResourceEconomyRules);}
    return fetch('./resource_economy_rules.json',{cache:'no-store'}).then(function(r){
      if(!r||!r.ok)throw new Error('RESOURCE_ECONOMY_RULES_NOT_AVAILABLE');
      return r.json();
    }).then(function(d){
      g.__OmegaResourceEconomyRules={
        schemaVersion:d.schemaVersion||DEFAULT_RULES.schemaVersion,
        inventory:Object.assign({},DEFAULT_RULES.inventory,d.inventory||{}),
        fiscal:Object.assign({},DEFAULT_RULES.fiscal,d.fiscal||{}),
        operatingAllocation:Object.assign({},DEFAULT_RULES.operatingAllocation,d.operatingAllocation||{}),
        runtime:Object.assign({},DEFAULT_RULES.runtime,d.runtime||{}),
        market:Object.assign({},DEFAULT_RULES.market,d.market||{}),
        demand:Object.assign({},DEFAULT_RULES.demand,d.demand||{}),
        actions:Object.assign({},DEFAULT_RULES.actions,d.actions||{}),
        finalProductProfiles:Object.assign({},d.finalProductProfiles||{})
      };
      return g.__OmegaResourceEconomyRules;
    }).catch(function(e){
      g.__OmegaResourceEconomyRulesError=String(e&&e.message||e);
      g.__OmegaResourceEconomyRules=clone(DEFAULT_RULES);
      return g.__OmegaResourceEconomyRules;
    });
  }

  function invObj(c){var x=read(c,'resource.inventory');return x&&typeof x==='object'?x:{};}
  function batches(c){var x=read(c,'resource.batches');return Array.isArray(x)?x:[];}
  function mineCompany(c,rid){
    var mines=read(c,'resource.mines');
    if(Array.isArray(mines))for(var i=0;i<mines.length;i++)if(tok(mines[i].resourceId)===tok(rid)&&(mines[i].operatorKey||mines[i].ownerKey))return String(mines[i].operatorKey||mines[i].ownerKey);
    return 'STATE_RESOURCE_POOL_'+canonical(c);
  }
  function assetCompany(c,a){
    // Cash-flow attribution follows the operating entity. Ownership and state
    // control rights remain separate; legacy companyId is the compatibility fallback.
    return String((a&&(a.operatorCompanyId||a.operatorId||a.companyId||a.ownerCompanyId||a.ownerId||a.company))||
      ('STATE_INDUSTRY_'+canonical(c)));
  }
  function sovereignCompany(x){return /^STATE_|^GOVERNMENT_/i.test(String(x||''));}

  // Mine-logistics batches can span mine-held cargo, in-transit cargo, and received
  // warehouse stock. Their full remainingQuantity is not the same as warehouse inventory.
  // Count only the portion actually receipted into the sovereign warehouse, minus portions
  // already accepted by factories; leave mine-held and in-transit quantities out of inventory.
  function batchInventoryQuantity(batch,flowByBatch,factoryInTransitByBatch){
    var remaining=Math.max(0,num(batch&&(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity))||0);
    var batchId=String(batch&&batch.batchId||''),flow=flowByBatch&&flowByBatch.get(batchId);
    if(flow&&(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true)){
      var received=Math.max(0,num(flow.mineWarehouseReceivedQuantity)||0);
      // A factory-bound shipment remains in raw-warehouse available+reserved stock
      // until receipt commits. Once DELIVERED, its quantity must leave the country
      // raw-inventory ledger. Subtract completed factory transfers, not in-transit
      // reservations, so delivery validation still sees the reserved source quantity.
      var factoryDispatched=Math.max(0,num(flow.factoryDispatchedQuantity)||0);
      var factoryInTransit=Math.max(0,num(factoryInTransitByBatch&&factoryInTransitByBatch[batchId])||0);
      var factoryDelivered=Math.max(0,factoryDispatched-factoryInTransit);
      var warehouseConsumed=Math.max(0,num(flow.mineWarehouseConsumedQuantity)||0);
      var warehouseExported=Math.max(0,num(flow.mineWarehouseExportedQuantity)||0);
      return Math.min(remaining,Math.max(0,received-factoryDelivered-warehouseConsumed-warehouseExported));
    }
    return remaining;
  }
  function warehouseFreeQuantity(warehouse,resourceId){
    var available=warehouse&&warehouse.availableByResource&&typeof warehouse.availableByResource==='object'
      ?warehouse.availableByResource:{};
    var reserved=warehouse&&warehouse.reservedByResource&&typeof warehouse.reservedByResource==='object'
      ?warehouse.reservedByResource:{};
    var availableKey=Object.keys(available).find(function(key){return tok(key)===tok(resourceId);});
    if(availableKey===undefined)return 0;
    var reservedKey=Object.keys(reserved).find(function(key){return tok(key)===tok(resourceId);});
    var onHand=Math.max(0,num(available[availableKey])||0);
    var held=reservedKey===undefined?0:Math.max(0,num(reserved[reservedKey])||0);
    return Math.max(0,onHand-held);
  }
  function logisticsIndexForCountry(countryId,network){
    var runtime=g.Omega&&g.Omega.ResourceIndustrialNetwork||g.OmegaResourceIndustrialNetwork;
    try{
      return runtime&&typeof runtime.getLogisticsStructuralIndex==='function'
        ?runtime.getLogisticsStructuralIndex(countryId,network):null;
    }catch(_){return null;}
  }
  function indexedPositions(index,key){
    return index&&index.get(String(key==null?'':key))||[];
  }
  function consumptionLedgerMaps(network,countryId,batchRows,options){
    var flows=new Map(),flowIndexByBatch=new Map(),reservedByBatch=Object.create(null),factoryInTransitByBatch=Object.create(null),
      flowRows=Array.isArray(network&&network.siteFlowLedger)?network.siteFlowLedger:[],
      sourceBatches=Array.isArray(batchRows)?batchRows:[],
      structural=countryId?logisticsIndexForCountry(countryId,network):null,
      batchIndicesByResource=options&&options.includeBatchIndex===true?Object.create(null):null;
    function indexBatchPosition(batch,position){
      if(!batchIndicesByResource)return;
      var resourceId=tok(batch&&(batch.resourceId||batch.materialIdentity));
      if(!resourceId)return;
      if(!batchIndicesByResource[resourceId])batchIndicesByResource[resourceId]=[];
      batchIndicesByResource[resourceId].push(position);
    }
    var activeStatuses=new Set(['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH',
      'BLOCKED_BATCH_LEDGER_MISMATCH','BLOCKED_FACTORY_MISSING']);
    if(structural){
      var shipments=structural.shipmentRows||[],reservations=structural.reservationRows||[],seen=new Set();
      sourceBatches.forEach(function(batch,batchIndex){
        indexBatchPosition(batch,batchIndex);
        var batchId=String(batch&&batch.batchId||'').trim();
        if(!batchId||seen.has(batchId))return;
        seen.add(batchId);
        var flowPositions=indexedPositions(structural.siteFlowPositionsByBatchId,batchId);
        if(flowPositions.length){
          var flowIndex=flowPositions[flowPositions.length-1],flow=flowRows[flowIndex];
          if(flow){flows.set(batchId,flow);flowIndexByBatch.set(batchId,flowIndex);}
        }
        indexedPositions(structural.shipmentPositionsByBatchId,batchId).forEach(function(position){
          var shipment=shipments[position],type=String(shipment&&shipment.shipmentType||'');
          if(!shipment||!activeStatuses.has(String(shipment.status||'')))return;
          if(!['MINE_TO_WAREHOUSE','RAW_TO_FACTORY','WAREHOUSE_TO_FACTORY'].includes(type)||type==='MINE_TO_WAREHOUSE')return;
          var quantity=Math.max(0,num(shipment.quantity)||0);
          reservedByBatch[batchId]=(reservedByBatch[batchId]||0)+quantity;
          if(type==='RAW_TO_FACTORY'||type==='WAREHOUSE_TO_FACTORY')
            factoryInTransitByBatch[batchId]=(factoryInTransitByBatch[batchId]||0)+quantity;
        });
        indexedPositions(structural.reservationPositionsByBatchId,batchId).forEach(function(position){
          var res=reservations[position],status=String(res&&res.status||'ACTIVE').toUpperCase();
          if(!res||!['ACTIVE','RESERVED','LOCKED'].includes(status))return;
          var quantity=Math.max(0,num(res.quantity)||0);
          if(quantity>0)reservedByBatch[batchId]=(reservedByBatch[batchId]||0)+quantity;
        });
      });
      // Preserve the legacy object-shaped reservation contract used by older saves.
      var legacyReservations=network&&network.batchReservations;
      if(!Array.isArray(legacyReservations)&&legacyReservations&&typeof legacyReservations==='object'){
        Object.keys(legacyReservations).forEach(function(batchId){
          var entry=legacyReservations[batchId],quantity=typeof entry==='number'?num(entry):num(entry&&entry.quantity),
            status=entry&&typeof entry==='object'?String(entry.status||'ACTIVE').toUpperCase():'ACTIVE';
          if(quantity!==null&&quantity>0&&['ACTIVE','RESERVED','LOCKED'].includes(status))
            reservedByBatch[String(batchId)]=(reservedByBatch[String(batchId)]||0)+quantity;
        });
      }
      return{flowByBatch:flows,flowIndexByBatch:flowIndexByBatch,
        reservedByBatch:reservedByBatch,factoryInTransitByBatch:factoryInTransitByBatch,
        batchIndicesByResource:batchIndicesByResource};
    }
    if(batchIndicesByResource)sourceBatches.forEach(indexBatchPosition);
    flowRows.forEach(function(flow,index){
      if(flow&&flow.batchId){
        var batchId=String(flow.batchId);
        flows.set(batchId,flow);flowIndexByBatch.set(batchId,index);
      }
    });
    (Array.isArray(network&&network.shipments)?network.shipments:[]).forEach(function(shipment){
      var batchId=String(shipment&&shipment.batchId||'').trim(),type=String(shipment&&shipment.shipmentType||'');
      if(!batchId||!activeStatuses.has(String(shipment.status||'')))return;
      if(!['MINE_TO_WAREHOUSE','RAW_TO_FACTORY','WAREHOUSE_TO_FACTORY'].includes(type))return;
      if(type==='MINE_TO_WAREHOUSE')return;
      var quantity=Math.max(0,num(shipment.quantity)||0);
      reservedByBatch[batchId]=(reservedByBatch[batchId]||0)+quantity;
      if(type==='RAW_TO_FACTORY'||type==='WAREHOUSE_TO_FACTORY')
        factoryInTransitByBatch[batchId]=(factoryInTransitByBatch[batchId]||0)+quantity;
    });
    var explicitReservations=network&&network.batchReservations;
    if(Array.isArray(explicitReservations)){
      explicitReservations.forEach(function(res){
        if(!res||!res.batchId)return;
        var st=String(res.status||'ACTIVE').toUpperCase();
        if(st!=='ACTIVE'&&st!=='RESERVED'&&st!=='LOCKED')return;
        var q=Math.max(0,num(res.quantity)||0);
        if(q>0)reservedByBatch[String(res.batchId)]=(reservedByBatch[String(res.batchId)]||0)+q;
      });
    }else if(explicitReservations&&typeof explicitReservations==='object'){
      Object.keys(explicitReservations).forEach(function(bid){
        var entry=explicitReservations[bid],q=typeof entry==='number'?num(entry):num(entry&&entry.quantity);
        var st=entry&&typeof entry==='object'?String(entry.status||'ACTIVE').toUpperCase():'ACTIVE';
        if(q!==null&&q>0&&(st==='ACTIVE'||st==='RESERVED'||st==='LOCKED')){
          reservedByBatch[String(bid)]=(reservedByBatch[String(bid)]||0)+q;
        }
      });
    }
    return{flowByBatch:flows,flowIndexByBatch:flowIndexByBatch,
      reservedByBatch:reservedByBatch,factoryInTransitByBatch:factoryInTransitByBatch,
      batchIndicesByResource:batchIndicesByResource};
  }
  // Apply site-flow consumption with copy-on-write. National demand may issue many
  // per-resource consume commands in one turn; deep-cloning the entire logistics
  // network for every resource made publication time grow with the full shipment/
  // route history rather than with the one or two batches actually consumed.
  function applyMineWarehouseConsumption(network,maps,consumedByBatch){
    var ids=Object.keys(consumedByBatch||{});
    if(!ids.length)return null;
    var originalRows=Array.isArray(network&&network.siteFlowLedger)?network.siteFlowLedger:[];
    var nextRows=originalRows.slice(),changed=false;
    ids.forEach(function(batchId){
      var index=maps&&maps.flowIndexByBatch&&maps.flowIndexByBatch.get(String(batchId));
      if(index===undefined||index<0||index>=originalRows.length)return;
      var prior=originalRows[index];
      if(!prior||!(prior.mineLogisticsRouteId||prior.mineLogisticsStockDebited===true))return;
      var quantity=Math.max(0,num(consumedByBatch[batchId])||0);
      if(quantity<=0)return;
      nextRows[index]=Object.assign({},prior,{
        mineWarehouseConsumedQuantity:Math.max(0,num(prior.mineWarehouseConsumedQuantity)||0)+quantity,
        lastMineWarehouseConsumptionTurn:turn()
      });
      changed=true;
    });
    return changed?Object.assign({},network,{siteFlowLedger:nextRows}):null;
  }
  function recordMineWarehouseConsumption(flowByBatch,batchId,quantity){
    var flow=flowByBatch&&flowByBatch.get(String(batchId||''));
    if(!flow||!(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true))return false;
    flow.mineWarehouseConsumedQuantity=(Math.max(0,num(flow.mineWarehouseConsumedQuantity)||0)+Math.max(0,num(quantity)||0));
    flow.lastMineWarehouseConsumptionTurn=turn();
    return true;
  }
  function inventoryResourceGroups(inv){
    var groups=Object.create(null);
    Object.keys(inv||{}).forEach(function(rid){
      var key=tok(rid);if(!key)return;
      var group=groups[key]||(groups[key]={resourceId:rid,keys:[],quantity:0,invalidKeys:[]});
      group.keys.push(rid);
      var actual=num(inv[rid]);
      if(actual===null||actual<0)group.invalidKeys.push({resourceId:rid,value:inv[rid]});
      else group.quantity+=actual;
    });
    return groups;
  }
  function inventoryGaps(inv,rows,flowByBatch,factoryInTransitByBatch){
    var allocated=Object.create(null),resourceIds=Object.create(null),g=[];
    (rows||[]).forEach(function(b){
      var rid=String((b&&(b.resourceId||b.materialIdentity))||'').trim(),key=tok(rid),
        q=batchInventoryQuantity(b,flowByBatch,factoryInTransitByBatch);
      if(!key||q<=0)return;
      allocated[key]=(allocated[key]||0)+q;
      if(!resourceIds[key])resourceIds[key]=rid;
    });
    var inventoryGroups=inventoryResourceGroups(inv),keys=new Set(Object.keys(inventoryGroups).concat(Object.keys(allocated)));
    keys.forEach(function(key){
      var group=inventoryGroups[key],actual=group?group.quantity:0,batchAllocated=allocated[key]||0,
        resourceId=resourceIds[key]||(group&&group.resourceId)||key;
      if(group&&group.invalidKeys.length)group.invalidKeys.forEach(function(row){
        g.push({resourceId:row.resourceId,normalizedResourceId:key,type:'INVALID_INVENTORY_VALUE',value:row.value});
      });
      if(group&&group.invalidKeys.length)return;
      if(Math.abs(actual-batchAllocated)>1e-9)g.push({
        resourceId:resourceId,normalizedResourceId:key,
        type:actual>batchAllocated?'UNALLOCATED_INVENTORY':'OVERALLOCATED_BATCH_LEDGER',
        inventory:actual,batchAllocated:batchAllocated,delta:actual-batchAllocated,
        inventoryKeys:group?group.keys.slice():[]
      });
    });
    return g;
  }
  function sameValue(a,b){
    if(a===b)return true;
    if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;
    var arrayA=Array.isArray(a),arrayB=Array.isArray(b);
    if(arrayA!==arrayB)return false;
    var keysA=Object.keys(a),keysB=Object.keys(b);
    if(keysA.length!==keysB.length)return false;
    for(var i=0;i<keysA.length;i++){
      var key=keysA[i];
      if(!Object.prototype.hasOwnProperty.call(b,key)||!sameValue(a[key],b[key]))return false;
    }
    return true;
  }

  function reconcileHandler(cmd,ctx){
    var c=canonical(ctx.countryId),
      invBefore=ctx.stateTransaction.peek('resource.inventory')||{},inv=cloneInventoryQuantities(invBefore),
      batchesBefore=ctx.stateTransaction.peek('resource.batches'),bs=Array.isArray(batchesBefore)?batchesBefore.slice():[],
      batchIds=new Set(bs.map(function(row){return String(row&&row.batchId||'');})),
      ledgerBefore=ctx.stateTransaction.peek('resource.inventoryLedger'),ledger=Array.isArray(ledgerBefore)?ledgerBefore.slice():[],
      warehouseDefault={warehouseId:'WH-'+c+'-RAW',countryId:c,type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':RAW',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]},
      warehouseBefore=ctx.stateTransaction.peek('resource.warehouse')||warehouseDefault,warehouse=cloneWarehouseForMutation(warehouseBefore),
      processedDefault={warehouseId:'WH-'+c+'-PROCESSED',countryId:c,type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':PROCESSED',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]},
      processedWarehouseBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||processedDefault,processedWarehouse=cloneWarehouseForMutation(processedWarehouseBefore),
      inventoryLotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{},inventoryLots=copyMapShallow(inventoryLotsBefore),
      integrityBefore=ctx.stateTransaction.peek('resource.inventoryIntegrity')||null;
    var previousProcessedReceipts=new Map((Array.isArray(processedWarehouseBefore.receipts)?processedWarehouseBefore.receipts:[])
      .filter(function(row){return row&&row.batchId;})
      .map(function(row){return[String(row.batchId),row];}));
    // This network snapshot is read-only here. peek() returns the effective
    // state without allocating a deep copy unless this transaction staged child writes.
    var network=ctx.stateTransaction.peek('resource.industrialNetwork')||{},
      reconciliationMaps=consumptionLedgerMaps(network,c,bs),flowByBatch=reconciliationMaps.flowByBatch,
      factoryInTransitByBatch=reconciliationMaps.factoryInTransitByBatch;
    var boundaryCheck=boundary()?.validateResourceCollection?.(bs,c);
    if(boundaryCheck&&!boundaryCheck.ok){
      ctx.stateTransaction.set('resource.inventoryIntegrity',{status:'DEGRADED',checkedTurn:turn(),gaps:[],boundaryViolations:clone(boundaryCheck.violations||[]),authority:'RESOURCE_INVENTORY_AUTHORITY'});
      emit('OMEGA_RESOURCE_COUNTRY_BOUNDARY_VIOLATION',c,{violations:clone(boundaryCheck.violations||[]),turn:turn()});
      return{accepted:false,status:'DEGRADED',countryId:c,reason:'CROSS_COUNTRY_RESOURCE_BREACH',violations:clone(boundaryCheck.violations||[])};
    }
    var warehouseBoundary=boundary()?.validateWarehouse?.(warehouse,c);
    if(warehouseBoundary&&!warehouseBoundary.ok){
      ctx.stateTransaction.set('resource.inventoryIntegrity',{status:'DEGRADED',checkedTurn:turn(),gaps:[],boundaryViolations:[clone(warehouseBoundary)],authority:'RESOURCE_INVENTORY_AUTHORITY'});
      emit('OMEGA_RESOURCE_COUNTRY_BOUNDARY_VIOLATION',c,{violations:[clone(warehouseBoundary)],turn:turn()});
      return{accepted:false,status:'DEGRADED',countryId:c,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',violations:[clone(warehouseBoundary)]};
    }
    var processedWarehouseBoundary=boundary()?.validateWarehouse?.(processedWarehouse,c);
    if(processedWarehouseBoundary&&!processedWarehouseBoundary.ok){
      ctx.stateTransaction.set('resource.inventoryIntegrity',{status:'DEGRADED',checkedTurn:turn(),gaps:[],boundaryViolations:[clone(processedWarehouseBoundary)],authority:'RESOURCE_INVENTORY_AUTHORITY'});
      emit('OMEGA_RESOURCE_COUNTRY_BOUNDARY_VIOLATION',c,{violations:[clone(processedWarehouseBoundary)],turn:turn()});
      return{accepted:false,status:'DEGRADED',countryId:c,reason:'CROSS_COUNTRY_PROCESSED_WAREHOUSE_BREACH',violations:[clone(processedWarehouseBoundary)]};
    }
    var before=inventoryGaps(inv,bs,flowByBatch,factoryInTransitByBatch),
      allocated=Object.create(null),allocatedResourceIds=Object.create(null);
    bs.forEach(function(b){
      var rid=String((b&&(b.resourceId||b.materialIdentity))||'').trim(),key=tok(rid),
        q=batchInventoryQuantity(b,flowByBatch,factoryInTransitByBatch);
      if(!key||q<=0)return;
      allocated[key]=(allocated[key]||0)+q;
      if(!allocatedResourceIds[key])allocatedResourceIds[key]=rid;
    });
    var inventoryGroups=inventoryResourceGroups(inv);
    // Inventory keys are legacy presentation aliases, not separate resource
    // identities. Reconcile their combined quantity against batches by normalized
    // resource identity so lowercase saves cannot be duplicated by uppercase output IDs.
    Object.keys(allocated).forEach(function(key){
      var group=inventoryGroups[key];
      if(group&&group.invalidKeys.length)return;
      var current=group?group.quantity:0,onHand=Math.max(0,num(allocated[key])||0);
      if(current+1e-9>=onHand)return;
      var rid=group?(group.keys.find(function(value){return value===allocatedResourceIds[key];})||group.keys[0]):allocatedResourceIds[key];
      if(!rid)return;
      var restored=onHand-current,currentAtKey=num(inv[rid]);
      inv[rid]=(currentAtKey===null?0:currentAtKey)+restored;
      ledger.push({type:'INVENTORY_RECONCILIATION',resourceId:rid,quantity:restored,
        policy:'RESTORE_FROM_RECEIVED_BATCH_LEDGER',status:'INVENTORY_RESTORED_FROM_BATCH_LEDGER',turn:turn()});
    });
    inventoryGroups=inventoryResourceGroups(inv);
    // Received source-batch balances and their mine-flow receipts are the physical
    // on-hand authority. Preserve pre-existing unallocated stock as a distinct,
    // warehouse-backed legacy batch without counting aliases as separate balances.
    bs.forEach(function(b){
      var batchId=String(b&&b.batchId||''),lot=batchId?inventoryLots[batchId]:null;
      if(!lot)return;
      var rid=String((b&&(b.resourceId||b.materialIdentity))||'').trim();
      if(lot.resourceId&&tok(lot.resourceId)!==tok(rid))return;
      if(lot.countryId&&canonical(lot.countryId)!==c)return;
      var quantity=num(b.quantity),remaining=num(b.remainingQuantity!=null?b.remainingQuantity:b.quantity);
      if(quantity===null||quantity<0||remaining===null||remaining<0||remaining>quantity+1e-9)return;
      if(num(lot.quantity)===quantity&&num(lot.remainingQuantity)===remaining)return;
      inventoryLots[batchId]=Object.assign({},lot,{quantity:quantity,remainingQuantity:remaining,lastReconciledTurn:turn()});
      ledger.push({type:'INVENTORY_LOT_RECONCILIATION',resourceId:rid,batchId:batchId,
        quantity:Math.abs((num(lot.quantity)||0)-quantity),policy:'MATCH_BATCH_LEDGER',
        status:'LOT_BALANCE_RESTORED_FROM_BATCH_LEDGER',turn:turn()});
    });
    Object.keys(inventoryGroups).forEach(function(key){
      var group=inventoryGroups[key];
      if(!group||group.invalidKeys.length)return;
      var q=group.quantity,diff=q-(num(allocated[key])||0);
      if(Math.abs(diff)<=1e-9)return;
      var rid=group.keys.find(function(value){return value===allocatedResourceIds[key];})||
        group.keys[0]||allocatedResourceIds[key]||key;
      if(diff>0){
        var legacyBatchBase='LEGACY_OPENING_'+c+'_'+String(rid).trim().toUpperCase();
        var legacyBatchId=legacyBatchBase;
        // A legacy opening batch can remain in the ledger after its stock has been
        // consumed. Never treat that historical ID as proof that a new unallocated
        // balance is already represented: append a distinct top-up lot instead.
        if(batchIds.has(legacyBatchBase)){
          var topUpSequence=1,topUpCandidate='';
          do{
            topUpCandidate=legacyBatchBase+'_TOPUP_T'+turn()+'_'+topUpSequence;
            topUpSequence+=1;
          }while(batchIds.has(topUpCandidate));
          legacyBatchId=topUpCandidate;
        }
        var legacyBatch={batchId:legacyBatchId,resourceId:rid,materialIdentity:rid,
          quantity:diff,remainingQuantity:diff,unit:null,stage:'RAW',status:'AVAILABLE',
          countryId:c,sourceCountryId:c,originCountryId:c,ownerCountryCode:c,destinationCountryId:c,
          ownerCompanyId:'UNKNOWN_SOURCE',sourceBatchIds:[],purity:null,grade:null,quality:null,
          qualityState:{purity:null,purityStatus:'UNOBSERVED',source:'PRE_EXISTING_RESOURCE_INVENTORY'},
          warehouseId:'WH-'+c+'-RAW',locationNodeKey:'WAREHOUSE:'+c+':RAW',
          createdTurn:turn(),lastMovementTurn:turn(),
          provenance:{source:'PRE_EXISTING_RESOURCE_INVENTORY',status:'UNALLOCATED_LEGACY_BALANCE',
            simulationTurn:turn(),authority:'RESOURCE_INVENTORY_AUTHORITY'}};
        bs.push(legacyBatch);batchIds.add(legacyBatchId);
        inventoryLots[legacyBatchId]=Object.assign({},legacyBatch,{status:'AVAILABLE'});
        warehouse.availableByResource[rid]=(num(warehouse.availableByResource[rid])||0)+diff;
        if(!Array.isArray(warehouse.storedBatchIds))warehouse.storedBatchIds=[];
        if(!warehouse.storedBatchIds.includes(legacyBatchId))warehouse.storedBatchIds.push(legacyBatchId);
        if(!Array.isArray(warehouse.receipts))warehouse.receipts=[];
        if(!warehouse.receipts.some(function(row){return String(row&&row.batchId)===legacyBatchId;})){
          warehouse.receipts.push({receiptId:'WH-REC-'+legacyBatchId,warehouseId:'WH-'+c+'-RAW',
            countryId:c,batchId:legacyBatchId,resourceId:rid,quantity:diff,unit:null,
            simulationTurn:turn(),receivedFrom:'LEGACY_BALANCE_RECONCILIATION',status:'RECEIVED'});
        }
        ledger.push({type:'INVENTORY_RECONCILIATION',resourceId:rid,quantity:diff,
          policy:'PRESERVE_AND_MARK',status:'LEGACY_UNALLOCATED_BALANCE',batchId:legacyBatchId,turn:turn()});
      }else if(diff<0){
        ledger.push({type:'INVENTORY_RECONCILIATION',resourceId:rid,quantity:-diff,policy:'OBSERVE_MISMATCH',status:'BATCH_LEDGER_EXCEEDS_INVENTORY',turn:turn()});
      }
    });
    while(bs.length>(num(rules().runtime.maxBatches)||8192))bs.shift();
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    var after=inventoryGaps(inv,bs,flowByBatch,factoryInTransitByBatch);
    warehouse.availableByResource={};warehouse.storedBatchIds=[];
    processedWarehouse.availableByResource={};processedWarehouse.storedBatchIds=[];processedWarehouse.receipts=[];
    bs.forEach(function(b){
      var q=batchInventoryQuantity(b,flowByBatch,factoryInTransitByBatch);
      if(q<=0)return;
      var rid=String(b&&(b.resourceId||b.materialIdentity)||'').trim();if(!rid)return;
      var stage=String(b.stage||'RAW').toUpperCase(),isProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage);
      var target=isProcessed?processedWarehouse:warehouse;
      target.availableByResource[rid]=(num(target.availableByResource[rid])||0)+q;
      if(b.batchId)target.storedBatchIds.push(String(b.batchId));
      if(isProcessed&&b.batchId){
        var batchId=String(b.batchId),priorReceipt=previousProcessedReceipts.get(batchId);
        processedWarehouse.receipts.push({receiptId:'WH-REC-'+batchId,warehouseId:processedWarehouse.warehouseId,countryId:c,batchId:batchId,resourceId:rid,quantity:q,unit:b.unit||null,
          simulationTurn:priorReceipt?(num(priorReceipt.simulationTurn)??turn()):(num(b.timestampTurn??b.createdTurn??b.turn)??turn()),status:'RECONCILED'});
      }
    });
    warehouse.storedBatchIds=[...new Set(warehouse.storedBatchIds)];
    processedWarehouse.storedBatchIds=[...new Set(processedWarehouse.storedBatchIds)];
    var rawWarehouseChanged=!sameValue(warehouseBefore.availableByResource||{},warehouse.availableByResource)||
      !sameValue(warehouseBefore.storedBatchIds||[],warehouse.storedBatchIds);
    if(rawWarehouseChanged)warehouse.lastReconciledTurn=turn();
    else if(Object.prototype.hasOwnProperty.call(warehouseBefore,'lastReconciledTurn'))warehouse.lastReconciledTurn=warehouseBefore.lastReconciledTurn;
    else delete warehouse.lastReconciledTurn;
    var processedWarehouseChanged=!sameValue(processedWarehouseBefore.availableByResource||{},processedWarehouse.availableByResource)||
      !sameValue(processedWarehouseBefore.storedBatchIds||[],processedWarehouse.storedBatchIds)||
      !sameValue(processedWarehouseBefore.receipts||[],processedWarehouse.receipts);
    if(processedWarehouseChanged)processedWarehouse.lastReconciledTurn=turn();
    else if(Object.prototype.hasOwnProperty.call(processedWarehouseBefore,'lastReconciledTurn'))processedWarehouse.lastReconciledTurn=processedWarehouseBefore.lastReconciledTurn;
    else delete processedWarehouse.lastReconciledTurn;
    if(!sameValue(invBefore,inv))ctx.stateTransaction.set('resource.inventory',inv);
    if(!sameValue(batchesBefore||[],bs))ctx.stateTransaction.set('resource.batches',bs);
    if(!sameValue(inventoryLotsBefore,inventoryLots))ctx.stateTransaction.set('resource.inventoryLots',inventoryLots);
    if(!sameValue(ledgerBefore||[],ledger))ctx.stateTransaction.set('resource.inventoryLedger',ledger);
    if(!sameValue(warehouseBefore,warehouse))ctx.stateTransaction.set('resource.warehouse',warehouse);
    if(!sameValue(processedWarehouseBefore,processedWarehouse))ctx.stateTransaction.set('resource.processedWarehouse',processedWarehouse);
    var integrityAfter={status:after.length?'DEGRADED':'HEALTHY',checkedTurn:turn(),gaps:after.slice(-64),previousGaps:before.slice(-64),authority:'RESOURCE_INVENTORY_AUTHORITY'};
    if(!sameValue(integrityBefore,integrityAfter))ctx.stateTransaction.set('resource.inventoryIntegrity',integrityAfter);
    return{accepted:true,countryId:c,status:after.length?'DEGRADED':'HEALTHY',gaps:after.slice(-64)};
  }

  function npcAggregateOutputHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},c=canonical(ctx&&ctx.countryId||p.countryId),currentTurn=turn(),
      player=playerSimulationCountryId();
    if(!/^[A-Z]{3}$/.test(c))return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_COUNTRY_INVALID'};
    if(player&&c===player)return{accepted:false,reason:'PLAYER_COUNTRY_FACTORY_RUNTIME_PRESERVED'};
    if(String(p.sourceAuthority||'')!=='OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2'||
       String(p.schemaVersion||'')!=='1.0.0'||
       typeof p.inputFingerprint!=='string'||!p.inputFingerprint)
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_PROVENANCE_INVALID'};
    var toTurn=num(p.toTurn),groups=Array.isArray(p.groups)?p.groups:[],
      inputRequirements=p.inputRequirements&&typeof p.inputRequirements==='object'?p.inputRequirements:{};
    if(toTurn===null||Math.floor(toTurn)!==currentTurn||toTurn<0||!Array.isArray(groups)||groups.length>32)
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_TURN_OR_GROUPS_INVALID'};
    var prior=ctx.stateTransaction.get('resource.npcAggregateOutputRuntime');
    prior=prior&&typeof prior==='object'?prior:{};
    var lastTurn=num(prior.lastAccruedTurn);
    var suppliedElapsedTurns=num(p.elapsedTurns);
    var suppliedElapsedDays=num(p.elapsedDays);
    var dayFraction=suppliedElapsedDays!==null&&suppliedElapsedTurns!==null&&suppliedElapsedTurns>0
      ?suppliedElapsedDays/suppliedElapsedTurns:1;
    if(!Number.isFinite(dayFraction)||dayFraction<=0||dayFraction>30)
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_DAY_DURATION_INVALID'};
    var elapsedTurns=lastTurn===null
      ?Math.max(1,Math.floor(suppliedElapsedTurns||1))
      :Math.max(1,Math.floor(toTurn-lastTurn));
    var elapsedDays=elapsedTurns*dayFraction;
    if(!Number.isFinite(elapsedDays)||elapsedDays<=0||elapsedDays>3650)
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_ELAPSED_DAYS_INVALID'};
    if(lastTurn!==null&&lastTurn>=toTurn)
      return{accepted:true,duplicate:true,countryId:c,turn:toTurn,
        totalOutputQuantity:0,outputResourceCount:0,reason:'NPC_AGGREGATE_OUTPUT_ALREADY_ACCRUED'};
    if(lastTurn!==null&&lastTurn>toTurn)
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_STALE_TURN'};
    var inventoryBefore=ctx.stateTransaction.peek('resource.inventory');
    if(!inventoryBefore||typeof inventoryBefore!=='object'||Array.isArray(inventoryBefore))
      return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_INVENTORY_UNAVAILABLE'};
    var unitsBefore=ctx.stateTransaction.peek('resource.inventoryUnits')||{},
      rawWarehouseBefore=ctx.stateTransaction.peek('resource.warehouse')||null,
      processedBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||null,
      strategicReserve=ctx.stateTransaction.peek('resource.strategicReserve')||{},
      protectedMap=strategicReserve.availableByResource||strategicReserve.protectedByResource||
        strategicReserve.minimumByResource||{},stockRatios=Object.create(null);
    function keyed(source,rid){
      var keys=Object.keys(source||{}),exact=keys.indexOf(rid);
      if(exact>=0)return keys[exact];
      var normalized=tok(rid);
      for(var i=0;i<keys.length;i++)if(tok(keys[i])===normalized)return keys[i];
      return null;
    }
    function inputStockRatio(rid,requirement){
      var key=keyed(inventoryBefore,rid),available=key===null?0:Math.max(0,num(inventoryBefore[key])||0),
        raw=warehouseFreeQuantity(rawWarehouseBefore,rid),
        processed=warehouseFreeQuantity(processedBefore,rid),
        protectedKey=keyed(protectedMap,rid),
        protectedQuantity=protectedKey===null?0:Math.max(0,num(protectedMap[protectedKey])||0),
        physical=Math.max(0,Math.min(available,raw+processed)-protectedQuantity),
        unitKey=keyed(unitsBefore,rid),observedUnit=unitKey===null?null:String(unitsBefore[unitKey]||'').trim(),
        requiredUnit=String(requirement&&requirement.unit||'').trim(),
        requiredPerDay=num(requirement&&requirement.quantityPerDay),
        requiredForPeriod=requiredPerDay===null?null:requiredPerDay*elapsedDays,
        status=String(requirement&&requirement.status||'').toUpperCase();
      if(!requiredUnit||requiredPerDay===null||requiredPerDay<=0||
         status==='UNIT_CONFLICT')
        return{ratio:0,reason:'INPUT_REQUIREMENT_EVIDENCE_UNAVAILABLE',available:physical,requiredPerDay:requiredPerDay};
      if(observedUnit&&tok(observedUnit)!==tok(requiredUnit))
        return{ratio:0,reason:'INPUT_UNIT_MISMATCH',available:physical,requiredPerDay:requiredPerDay};
      // Require the input stock for the full elapsed interval before realizing
      // the matching aggregate output. This keeps skipped shifts physically bounded.
      var ratio=Math.max(0,Math.min(1,physical/requiredForPeriod));
      return{ratio:ratio,reason:ratio<1?'INPUT_STOCK_LIMITED':null,
        available:physical,requiredPerDay:requiredPerDay,requiredForPeriod:requiredForPeriod,
        unit:requiredUnit};
    }
    var outputTotals=Object.create(null),outputUnits=Object.create(null),
      groupResults=[],totalFactoryUnits=0;
    for(var gi=0;gi<groups.length;gi++){
      var group=groups[gi]||{},factoryType=String(group.factoryType||'').trim(),
        factoryCount=num(group.factoryCount),inputs=Array.isArray(group.inputs)?group.inputs:[],
        outputs=Array.isArray(group.outputs)?group.outputs:[];
      if(!factoryType||factoryCount===null||factoryCount<=0||outputs.length>32||inputs.length>32)
        return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_GROUP_INVALID',index:gi};
      if(String(group.status||group.productionStatus||'').toUpperCase()!=='AGGREGATED')
        continue;
      // Dynamic 42-route plants are not realized here until their exact per-route
      // input provenance has been represented in the aggregate checkpoint.
      if(group.processingRouteCount>0&&!inputs.length)continue;
      var utilization=1,groupReason=null,groupInputRows=[];
      for(var ii=0;ii<inputs.length;ii++){
        var input=inputs[ii]||{},rid=String(input.resourceId||'').trim(),
          inputUnit=String(input.unit||'').trim(),inputStatus=String(input.status||'').toUpperCase(),
          inputQuantity=num(input.requiredPerDay);
        if(!rid||!inputUnit||inputQuantity===null||inputQuantity<=0||input.tradeComparable===false||
           !['CALCULATED','CALCULATED_FROM_OBSERVED_RAW_SUPPLY','OBSERVED_NATIONAL_RESOURCE_PRODUCTION'].includes(inputStatus)){
          utilization=0;groupReason='INPUT_EVIDENCE_UNAVAILABLE';break;
        }
        var requirementKey=keyed(inputRequirements,rid);
        var requirement=requirementKey===null?null:inputRequirements[requirementKey];
        if(!requirement){
          utilization=0;groupReason='NATIONAL_INPUT_REQUIREMENT_UNAVAILABLE';break;
        }
        if(tok(requirement.unit||'')!==tok(inputUnit)){
          utilization=0;groupReason='NATIONAL_INPUT_UNIT_CONFLICT';break;
        }
        if(!Object.prototype.hasOwnProperty.call(stockRatios,rid))
          stockRatios[rid]=inputStockRatio(rid,requirement);
        var ratio=stockRatios[rid];
        utilization=Math.min(utilization,ratio.ratio);
        if(ratio.ratio<1)groupReason=ratio.reason||'INPUT_STOCK_LIMITED';
        groupInputRows.push({resourceId:rid,available:ratio.available,requiredPerDay:ratio.requiredPerDay,
          requiredForPeriod:ratio.requiredForPeriod,utilization:ratio.ratio,unit:ratio.unit||inputUnit});
      }
      var groupOutputCount=0;
      if(utilization>0){
        for(var oi=0;oi<outputs.length;oi++){
          var output=outputs[oi]||{},outId=String(output.resourceId||'').trim(),
            outUnit=String(output.unit||'').trim(),daily=num(output.outputPerDay);
          if(!outId||!outUnit||daily===null||daily<=0||output.tradeComparable!==true)
            continue;
          var outKey=keyed(outputUnits,outId);
          if(outKey!==null&&tok(outputUnits[outKey])!==tok(outUnit))
            return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_UNIT_CONFLICT',resourceId:outId};
          var stockUnitKey=keyed(unitsBefore,outId),
            stockUnit=stockUnitKey===null?null:String(unitsBefore[stockUnitKey]||'').trim();
          if(stockUnit&&tok(stockUnit)!==tok(outUnit))
            return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_EXISTING_UNIT_MISMATCH',resourceId:outId,
              expectedUnit:outUnit,observedUnit:stockUnit};
          outputUnits[outId]=outUnit;
          outputTotals[outId]=(outputTotals[outId]||0)+(daily*utilization*elapsedDays);
          groupOutputCount++;
        }
      }
      totalFactoryUnits+=Math.floor(factoryCount);
      groupResults.push({factoryType:factoryType,factoryCount:Math.floor(factoryCount),
        utilizationFactor:Number(utilization.toFixed(6)),reason:groupReason,
        inputRows:groupInputRows,outputResourceCount:groupOutputCount});
    }
    var outputRows=Object.keys(outputTotals).sort().map(function(resourceId){
      return{resourceId:resourceId,quantity:Number(outputTotals[resourceId].toFixed(9)),
        unit:outputUnits[resourceId],utilizationFactor:1};
    }).filter(function(row){return Number.isFinite(row.quantity)&&row.quantity>1e-9;});
    if(!outputRows.length){
      var noOutputRuntime={
        schemaVersion:'1.0.0',lastAccruedTurn:toTurn,
        elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
        lastTransactionId:'NPC-AGGREGATE-OUTPUT-'+c+'-'+toTurn,
        inputFingerprint:p.inputFingerprint,lastOutputResourceCount:0,lastOutputQuantity:0,
        lastUtilizationFactor:groupResults.length?Math.min.apply(null,groupResults.map(function(x){return x.utilizationFactor;})):0,
        groupResults:groupResults.slice(0,32),status:'NO_REALIZED_OUTPUT',updatedTurn:toTurn,
        authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'
      };
      ctx.stateTransaction.set('resource.npcAggregateOutputRuntime',noOutputRuntime);
      return{accepted:true,countryId:c,turn:toTurn,status:'NO_REALIZED_OUTPUT',duplicate:false,
        elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
        groupCount:groupResults.length,outputResourceCount:0,totalOutputQuantity:0,
        groupResults:groupResults,transactionId:noOutputRuntime.lastTransactionId};
    }
    var inventoryNext=cloneInventoryQuantities(inventoryBefore),unitsNext=cloneInventoryQuantities(unitsBefore),
      batchesBefore=ctx.stateTransaction.peek('resource.batches'),
      batchesNext=Array.isArray(batchesBefore)?batchesBefore.slice():[],
      lotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{},
      lotsNext=copyMapShallow(lotsBefore),
      processedNext=cloneWarehouseForMutation(processedBefore,{
        warehouseId:'WH-'+c+'-PROCESSED',countryId:c,type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',
        locationNodeKey:'WAREHOUSE:'+c+':PROCESSED',status:'OPERATIONAL',
        availableByResource:{},storedBatchIds:[],receipts:[]
      }),
      ledgerBefore=ctx.stateTransaction.peek('resource.inventoryLedger'),
      ledgerNext=Array.isArray(ledgerBefore)?ledgerBefore.slice():[],
      batchIndex=Object.create(null),maxBatches=Math.max(1,num(rules().runtime.maxBatches)||8192);
    batchesNext.forEach(function(row,index){if(row&&row.batchId)batchIndex[String(row.batchId)]=index;});
    processedNext.availableByResource=processedNext.availableByResource||{};
    processedNext.storedBatchIds=Array.isArray(processedNext.storedBatchIds)?processedNext.storedBatchIds:[];
    processedNext.receipts=Array.isArray(processedNext.receipts)?processedNext.receipts:[];
    var committedRows=[],totalOutput=0;
    for(var oi=0;oi<outputRows.length;oi++){
      var row=outputRows[oi],resourceId=row.resourceId,batchId='NPC-AGG-OUTPUT-'+c+'-'+tok(resourceId),
        inventoryKey=keyed(inventoryNext,resourceId)||resourceId,priorInventory=Math.max(0,num(inventoryNext[inventoryKey])||0),
        delta=row.quantity,warehouseKey=keyed(processedNext.availableByResource,resourceId)||resourceId,
        priorWarehouse=Math.max(0,num(processedNext.availableByResource[warehouseKey])||0),
        existingIndex=Object.prototype.hasOwnProperty.call(batchIndex,batchId)?batchIndex[batchId]:-1,
        existing=existingIndex>=0?batchesNext[existingIndex]:null;
      if(existing&&String(existing.provenance&&existing.provenance.source||'')!=='OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2')
        return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_BATCH_ID_COLLISION',batchId:batchId};
      if(!existing&&batchesNext.length>=maxBatches)
        return{accepted:false,reason:'NPC_AGGREGATE_OUTPUT_BATCH_CAP_REACHED',maxBatches:maxBatches};
      var cumulative=(Math.max(0,num(existing&&existing.quantity)||0)+delta),
        remaining=(Math.max(0,num(existing&&existing.remainingQuantity)||0)+delta),
        batch=existing?Object.assign({},existing,{
          quantity:cumulative,remainingQuantity:remaining,unit:row.unit,stage:'FINISHED',
          status:'AVAILABLE',lastProducedTurn:toTurn,lastMovementTurn:toTurn,
          lastMovementType:'NPC_AGGREGATE_PRODUCTION',
          provenance:Object.assign({},existing.provenance||{},{
            source:'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2',
            inputFingerprint:p.inputFingerprint,simulationOnly:true,authority:'COUNTRY_AGGREGATE_RATE'
          })
        }):{
          batchId:batchId,resourceId:resourceId,materialIdentity:resourceId,
          quantity:delta,remainingQuantity:delta,unit:row.unit,stage:'FINISHED',status:'AVAILABLE',
          countryId:c,sourceCountryId:c,originCountryId:c,ownerCountryCode:c,
          destinationCountryId:c,ownerCompanyId:'NATIONAL_AGGREGATE_PRODUCTION',
          operatorCompanyId:'NATIONAL_AGGREGATE_PRODUCTION',
          ownerAttributionStatus:'SOVEREIGN_AGGREGATE_SIMULATION',sourceBatchIds:[],
          warehouseId:'WH-'+c+'-PROCESSED',
          locationNodeKey:'WAREHOUSE:'+c+':PROCESSED',
          timestampTurn:toTurn,createdTurn:toTurn,lastProducedTurn:toTurn,
          lastMovementTurn:toTurn,lastMovementType:'NPC_AGGREGATE_PRODUCTION',
          transferType:'NPC_AGGREGATE_PRODUCTION',
          provenance:{source:'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2',
            inputFingerprint:p.inputFingerprint,simulationOnly:true,authority:'COUNTRY_AGGREGATE_RATE'}
        };
      if(existing) batchesNext[existingIndex]=batch;
      else{batchIndex[batchId]=batchesNext.length;batchesNext.push(batch);}
      inventoryNext[inventoryKey]=priorInventory+delta;
      unitsNext[resourceId]=row.unit;
      processedNext.availableByResource[warehouseKey]=priorWarehouse+delta;
      if(processedNext.storedBatchIds.indexOf(batchId)<0)processedNext.storedBatchIds.push(batchId);
      var receiptIndex=processedNext.receipts.findIndex(function(receipt){return String(receipt&&receipt.batchId||'')===batchId;});
      var receipt={receiptId:'WH-REC-'+batchId,warehouseId:batch.warehouseId,countryId:c,batchId:batchId,
        resourceId:resourceId,quantity:cumulative,remainingQuantity:remaining,unit:row.unit,
        simulationTurn:toTurn,status:'RECEIVED',source:'NPC_AGGREGATE_PRODUCTION'};
      if(receiptIndex>=0)processedNext.receipts[receiptIndex]=receipt;
      else processedNext.receipts.push(receipt);
      var priorLot=lotsNext[batchId]||{};
      lotsNext[batchId]=Object.assign({},priorLot,{
        batchId:batchId,resourceId:resourceId,quantity:cumulative,remainingQuantity:remaining,
        unit:row.unit,stage:'FINISHED',countryId:c,warehouseId:batch.warehouseId,
        locationNodeKey:batch.locationNodeKey,ownerCompanyId:batch.ownerCompanyId,
        operatorCompanyId:batch.operatorCompanyId,ownerAttributionStatus:batch.ownerAttributionStatus,
        sourceBatchIds:[],status:'AVAILABLE',provenance:clone(batch.provenance),
        createdTurn:num(priorLot.createdTurn)??toTurn,lastMovementTurn:toTurn,
        lastMovementType:'NPC_AGGREGATE_PRODUCTION'
      });
      totalOutput+=delta;
      committedRows.push({resourceId:resourceId,quantity:delta,cumulativeQuantity:cumulative,
        remainingQuantity:remaining,unit:row.unit,batchId:batchId});
    }
    var transactionId='NPC-AGGREGATE-OUTPUT-'+c+'-'+toTurn;
    var ledgerRow={type:'NPC_AGGREGATE_FACTORY_OUTPUT_ACCRUAL',transactionId:transactionId,
      countryId:c,fromTurn:lastTurn===null?Math.max(0,toTurn-elapsedTurns):lastTurn,toTurn:toTurn,
      elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
      inputFingerprint:p.inputFingerprint,groupCount:groupResults.length,
      factoryUnits:totalFactoryUnits,outputs:committedRows,turn:toTurn,
      authority:'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2'};
    if(committedRows.length)ledgerNext.push(ledgerRow);
    while(ledgerNext.length>(num(rules().runtime.maxLedgerEntries)||2048))ledgerNext.shift();
    var runtimeNext={
      schemaVersion:'1.0.0',lastAccruedTurn:toTurn,lastTransactionId:transactionId,
      elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
      inputFingerprint:p.inputFingerprint,lastOutputResourceCount:committedRows.length,
      lastOutputQuantity:Number(totalOutput.toFixed(9)),
      lastUtilizationFactor:groupResults.length?Math.min.apply(null,groupResults.map(function(x){return x.utilizationFactor;})):0,
      groupResults:groupResults.slice(0,32),status:committedRows.length?'ACCRUED':'NO_REALIZED_OUTPUT',
      updatedTurn:toTurn,authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'
    };
    ctx.stateTransaction.set('resource.inventory',inventoryNext);
    ctx.stateTransaction.set('resource.inventoryUnits',unitsNext);
    ctx.stateTransaction.set('resource.batches',batchesNext);
    ctx.stateTransaction.set('resource.inventoryLots',lotsNext);
    ctx.stateTransaction.set('resource.processedWarehouse',processedNext);
    ctx.stateTransaction.set('resource.inventoryLedger',ledgerNext);
    ctx.stateTransaction.set('resource.npcAggregateOutputRuntime',runtimeNext);
    committedRows.forEach(function(row){
      emit('OMEGA_RESOURCE_INVENTORY_CHANGED',c,{
        resourceId:row.resourceId,delta:row.quantity,newQuantity:inventoryNext[keyed(inventoryNext,row.resourceId)||row.resourceId],
        warehouseQuantity:processedNext.availableByResource[keyed(processedNext.availableByResource,row.resourceId)||row.resourceId],
        transactionId:transactionId,source:'NPC_AGGREGATE_FACTORY_OUTPUT'
      },'resource-economy');
    });
    return{accepted:true,countryId:c,turn:toTurn,status:committedRows.length?'ACCRUED':'NO_REALIZED_OUTPUT',
      duplicate:false,elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
      groupCount:groupResults.length,outputResourceCount:committedRows.length,
      totalOutputQuantity:Number(totalOutput.toFixed(9)),groupResults:groupResults,
      outputs:committedRows,transactionId:transactionId};
  }

  function registerBatchHandler(cmd,ctx){
    var c=canonical(ctx.countryId),p=cmd&&cmd.payload||{},row=clone(p.batch||p.producedBatch||p),rid=String(row.resourceId||row.materialIdentity||p.resourceId||'').trim(),q=num(row.quantity!=null?row.quantity:(row.approvedQuantity!=null?row.approvedQuantity:p.quantity));
    if(!rid||q===null||q<=0)return{accepted:false,reason:'BATCH_INPUT_INVALID'};
    var stage=String(row.stage||'RAW').toUpperCase(),processed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage);
    var warehouseId=processed?'WH-'+c+'-PROCESSED':'WH-'+c+'-RAW',locationNodeKey='WAREHOUSE:'+c+':'+(processed?'PROCESSED':'RAW');
    var b={...row,batchId:String(row.batchId||p.batchId||('BATCH_'+turn()+'_'+c+'_'+tok(rid)+'_'+((ctx.stateTransaction.peek('resource.batches')||[]).length+1))),
      resourceId:rid,materialIdentity:String(row.materialIdentity||rid),quantity:q,remainingQuantity:num(row.remainingQuantity)??q,unit:row.unit||null,stage,
      countryId:c,sourceCountryId:c,originCountryId:c,ownerCountryCode:c,custodianKey:c,destinationCountryId:c,ownerCompanyId:String(row.ownerCompanyId||p.ownerCompanyId||mineCompany(c,rid)),
      sourceBatchIds:Array.isArray(row.sourceBatchIds)?row.sourceBatchIds.slice():[],purity:num(row.purity),grade:num(row.grade!=null?row.grade:row.gradePercent),quality:num(row.quality),
      qualityState:clone(row.qualityState||{purity:num(row.purity),purityStatus:num(row.purity)!==null?'OBSERVED':'UNOBSERVED',gradePercent:num(row.grade!=null?row.grade:row.gradePercent)}),
      warehouseId,locationNodeKey,extractionReference:row.extractionReference||p.extractionId||null,processId:row.processId||null,timestampTurn:turn(),transferType:'LOCAL_RUNTIME',
      provenance:clone(row.provenance||p.provenance||{})};
    var boundaryCheck=boundary()?.validateLocalBatch?.(b,c);
    if(boundaryCheck&&!boundaryCheck.ok)return{accepted:false,reason:boundaryCheck.reason||'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,detail:clone(boundaryCheck)};
    var batchRows=ctx.stateTransaction.peek('resource.batches'),bs=Array.isArray(batchRows)?batchRows.slice():[];
    if(bs.some(function(x){return String(x&&x.batchId)===b.batchId;}))return{accepted:true,duplicate:true,batchId:b.batchId};
    bs.push(b);while(bs.length>(num(rules().runtime.maxBatches)||8192))bs.shift();
    var ledgerRows=ctx.stateTransaction.peek('resource.inventoryLedger'),ledger=Array.isArray(ledgerRows)?ledgerRows.slice():[];
    ledger.push({type:'BATCH_CREATED',batchId:b.batchId,resourceId:rid,quantity:q,stage:stage,turn:turn(),source:b.extractionReference?'EXTRACTION':'RUNTIME'});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    var wh=cloneWarehouseForMutation(ctx.stateTransaction.peek('resource.warehouse'),{warehouseId:'WH-'+c+'-RAW',countryId:c,type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':RAW',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]});
    var pwh=cloneWarehouseForMutation(ctx.stateTransaction.peek('resource.processedWarehouse'),{warehouseId:'WH-'+c+'-PROCESSED',countryId:c,type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':PROCESSED',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]});
    var target=processed?pwh:wh;target.availableByResource=target.availableByResource||{};target.storedBatchIds=Array.isArray(target.storedBatchIds)?target.storedBatchIds:[];
    target.availableByResource[rid]=(num(target.availableByResource[rid])||0)+Math.max(0,num(b.remainingQuantity)||0);
    if(num(b.remainingQuantity)>0&&!target.storedBatchIds.includes(b.batchId))target.storedBatchIds.push(b.batchId);
    target.receipts=Array.isArray(target.receipts)?target.receipts:[];target.receipts.push({receiptId:'WH-REC-'+b.batchId,warehouseId:warehouseId,countryId:c,batchId:b.batchId,resourceId:rid,quantity:b.remainingQuantity,unit:b.unit,purity:b.purity,gradePercent:b.grade,simulationTurn:turn(),status:'RECEIVED'});
    while(target.receipts.length>(num(rules().runtime.maxLedgerEntries)||2048))target.receipts.shift();
    var lots=copyMapShallow(ctx.stateTransaction.peek('resource.inventoryLots')||{});
    lots[b.batchId]={batchId:b.batchId,resourceId:rid,quantity:q,remainingQuantity:b.remainingQuantity,unit:b.unit,stage:stage,countryId:c,warehouseId:warehouseId,
      locationNodeKey:locationNodeKey,ownerCompanyId:b.ownerCompanyId,sourceBatchIds:b.sourceBatchIds,status:'AVAILABLE',provenance:clone(b.provenance),createdTurn:turn()};
    ctx.stateTransaction.set('resource.batches',bs);ctx.stateTransaction.set('resource.inventoryLedger',ledger);ctx.stateTransaction.set('resource.inventoryLots',lots);
    ctx.stateTransaction.set('resource.warehouse',wh);ctx.stateTransaction.set('resource.processedWarehouse',pwh);
    emit('OMEGA_RESOURCE_BATCH_CREATED',c,{batch:b},'resource');return{accepted:true,batch:b};
  }
  function consumeHandler(cmd,ctx){
    var c=canonical(ctx.countryId),p=cmd&&cmd.payload||{},rid=String(p.resourceId||'').trim(),q=num(p.quantity);
    if(!rid||q===null||q<=0)return{accepted:false,reason:'CONSUME_INPUT_INVALID'};
    // Read large ledgers by reference and copy only the containers/rows that this
    // transaction actually changes. The previous deep clones copied every site-flow
    // record, route, shipment and lot for every individual resource debit.
    var invBefore=ctx.stateTransaction.peek('resource.inventory')||{},
      key=Object.prototype.hasOwnProperty.call(invBefore,rid)?rid:Object.keys(invBefore).find(function(k){return tok(k)===tok(rid);}),
      cur=key==null?null:num(invBefore[key]);
    var batchesBefore=ctx.stateTransaction.peek('resource.batches'),
      sourceBatches=Array.isArray(batchesBefore)?batchesBefore:[],
      lotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{};
    var boundaryCheck=boundary()?.validateResourceCollection?.(sourceBatches,c);
    if(boundaryCheck&&!boundaryCheck.ok)return{accepted:false,reason:'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,violations:clone(boundaryCheck.violations||[])};
    var whBefore=ctx.stateTransaction.peek('resource.warehouse')||null,
      pwhBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||null;
    var wb=boundary()?.validateWarehouse?.(whBefore,c);if(wb&&!wb.ok)return{accepted:false,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',countryId:c,detail:clone(wb)};
    var pwb=boundary()?.validateWarehouse?.(pwhBefore,c);if(pwb&&!pwb.ok)return{accepted:false,reason:'CROSS_COUNTRY_PROCESSED_WAREHOUSE_BREACH',countryId:c,detail:clone(pwb)};
    if(cur===null||cur<q)return{accepted:false,reason:'RESOURCE_INVENTORY_INSUFFICIENT',resourceId:rid,requested:q,available:cur===null?0:cur};
    var networkBefore=ctx.stateTransaction.peek('resource.industrialNetwork')||{},
      maps=consumptionLedgerMaps(networkBefore,c,sourceBatches),flowByBatch=maps.flowByBatch,reservedByBatch=maps.reservedByBatch,
      rawBudget=warehouseFreeQuantity(whBefore,rid),processedBudget=warehouseFreeQuantity(pwhBefore,rid);
    var rem=q,used=[],rawDebit=0,processedDebit=0,consumedBySiteBatch={},
      batchesNext=null,lotsNext=null,warehouseNext=null,processedWarehouseNext=null;
    for(var i=0;i<sourceBatches.length&&rem>1e-9;i++){
      var sourceBatch=sourceBatches[i];
      if(tok(sourceBatch&&(sourceBatch.resourceId||sourceBatch.materialIdentity))!==tok(rid))continue;
      var batchId=String(sourceBatch&&sourceBatch.batchId||''),stage=String(sourceBatch&&sourceBatch.stage||'RAW').toUpperCase(),
        isProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage);
      var batchRemaining=Math.max(0,num(sourceBatch&&(sourceBatch.remainingQuantity!=null?sourceBatch.remainingQuantity:sourceBatch.quantity))||0);
      var warehouseOnHand=batchInventoryQuantity(sourceBatch,flowByBatch,maps.factoryInTransitByBatch);
      var batchReserved=Math.max(0,num(reservedByBatch[batchId])||0);
      var spendable=Math.max(0,Math.min(batchRemaining,warehouseOnHand-batchReserved));
      spendable=Math.min(spendable,isProcessed?processedBudget:rawBudget);
      if(spendable<=1e-9)continue;
      var take=Math.min(spendable,rem),remainingAfter=Math.max(0,batchRemaining-take);
      rem-=take;
      if(isProcessed){processedDebit+=take;processedBudget=Math.max(0,processedBudget-take);}
      else{rawDebit+=take;rawBudget=Math.max(0,rawBudget-take);}
      if(batchId&&flowByBatch.has(batchId)){
        var flow=flowByBatch.get(batchId);
        if(flow&&(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true))
          consumedBySiteBatch[batchId]=(consumedBySiteBatch[batchId]||0)+take;
      }
      if(!batchesNext)batchesNext=sourceBatches.slice();
      var updatedBatch=Object.assign({},sourceBatch,{remainingQuantity:remainingAfter});
      batchesNext[i]=updatedBatch;
      if(batchId&&Object.prototype.hasOwnProperty.call(lotsBefore,batchId)){
        if(!lotsNext)lotsNext=Object.assign({},lotsBefore);
        var priorLot=lotsBefore[batchId],lotRemaining=remainingAfter;
        lotsNext[batchId]=Object.assign({},priorLot,{
          remainingQuantity:lotRemaining,
          status:lotRemaining>0?'PARTIALLY_CONSUMED':'CONSUMED',
          lastMovementTurn:turn(),lastMovementType:'CONSUME'
        });
      }
      used.push({batchId:sourceBatch.batchId,quantity:take,stage:stage,ownerCompanyId:sourceBatch.ownerCompanyId,purity:num(sourceBatch.purity),
        grade:num(sourceBatch.grade!=null?sourceBatch.grade:sourceBatch.gradePercent),quality:num(sourceBatch.quality),
        qualityState:clone(sourceBatch.qualityState||null)});
    }
    if(rem>1e-9){
      var legacyRaw=Math.min(rawBudget,rem);rawDebit+=legacyRaw;rawBudget=Math.max(0,rawBudget-legacyRaw);rem-=legacyRaw;
      var legacyProcessed=Math.min(processedBudget,rem);processedDebit+=legacyProcessed;
      processedBudget=Math.max(0,processedBudget-legacyProcessed);rem-=legacyProcessed;
      var legacyUsed=legacyRaw+legacyProcessed;
      if(legacyUsed>1e-9)used.push({batchId:null,quantity:legacyUsed,stage:'LEGACY_UNALLOCATED',ownerCompanyId:'UNKNOWN_SOURCE'});
    }
    if(rem>1e-9)return{accepted:false,reason:'RESOURCE_INVENTORY_NOT_WAREHOUSE_AVAILABLE',
      resourceId:rid,requested:q,available:q-rem,unavailableOrReserved:rem};
    var nextQuantity=cur-q;
    if(!stageInventoryQuantity(ctx,invBefore,key,nextQuantity))
      return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID',resourceId:rid};
    var ledgerBefore=ctx.stateTransaction.peek('resource.inventoryLedger'),
      ledger=Array.isArray(ledgerBefore)?ledgerBefore.slice():[];
    ledger.push({type:'INVENTORY_CONSUMED',resourceId:rid,quantity:q,reason:p.reason||'PROCESSING_OR_FACTORY_INPUT',turn:turn(),consumed:used});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    if(whBefore&&whBefore.availableByResource&&rawDebit>1e-9){
      var rawKey=Object.keys(whBefore.availableByResource).find(function(k){return tok(k)===tok(rid);})||rid;
      var rawBook=Object.assign({},whBefore.availableByResource);
      rawBook[rawKey]=Math.max(0,(num(rawBook[rawKey])||0)-rawDebit);
      warehouseNext=Object.assign({},whBefore,{availableByResource:rawBook,lastMovementTurn:turn(),lastMovementType:'CONSUME'});
    }
    if(pwhBefore&&pwhBefore.availableByResource&&processedDebit>1e-9){
      var processedKey=Object.keys(pwhBefore.availableByResource).find(function(k){return tok(k)===tok(rid);})||rid;
      var processedBook=Object.assign({},pwhBefore.availableByResource);
      processedBook[processedKey]=Math.max(0,(num(processedBook[processedKey])||0)-processedDebit);
      processedWarehouseNext=Object.assign({},pwhBefore,{availableByResource:processedBook,lastMovementTurn:turn(),lastMovementType:'CONSUME'});
    }
    var networkNext=applyMineWarehouseConsumption(networkBefore,maps,consumedBySiteBatch);
    if(batchesNext)ctx.stateTransaction.set('resource.batches',batchesNext);
    if(lotsNext)ctx.stateTransaction.set('resource.inventoryLots',lotsNext);
    ctx.stateTransaction.set('resource.inventoryLedger',ledger);
    if(warehouseNext)ctx.stateTransaction.set('resource.warehouse',warehouseNext);
    if(processedWarehouseNext)ctx.stateTransaction.set('resource.processedWarehouse',processedWarehouseNext);
    if(networkNext)ctx.stateTransaction.set('resource.industrialNetwork',networkNext);
    emit('OMEGA_RESOURCE_INVENTORY_CHANGED',c,{resourceId:rid,delta:-q,newQuantity:nextQuantity,
      rawWarehouseQuantity:warehouseNext?.availableByResource?.[rid]??whBefore?.availableByResource?.[rid]??null,
      processedWarehouseQuantity:processedWarehouseNext?.availableByResource?.[rid]??pwhBefore?.availableByResource?.[rid]??null},'resource');
    return{accepted:true,resourceId:rid,quantity:q,consumed:used};
  }
  function consumeInventoryBatchHandler(cmd,ctx){
    var c=canonical(ctx.countryId),p=cmd&&cmd.payload||{},
      items=Array.isArray(p.consumptions)?p.consumptions:(Array.isArray(p.items)?p.items:[]);
    if(!items.length||items.length>64)return{accepted:false,reason:'CONSUME_BATCH_INPUT_INVALID',itemCount:items.length};
    var invBefore=ctx.stateTransaction.peek('resource.inventory')||{},
      inventoryKeyByToken=Object.create(null),inventoryValues=Object.create(null),
      inventoryChanges=Object.create(null),inventoryChangeKeys=[];
    Object.keys(invBefore).forEach(function(key){
      var normalized=tok(key);
      if(normalized&&!Object.prototype.hasOwnProperty.call(inventoryKeyByToken,normalized))
        inventoryKeyByToken[normalized]=key;
    });
    var batchesBefore=ctx.stateTransaction.peek('resource.batches'),
      sourceBatches=Array.isArray(batchesBefore)?batchesBefore:[],
      lotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{},
      whBefore=ctx.stateTransaction.peek('resource.warehouse')||null,
      pwhBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||null;
    var collectionBoundary=boundary()?.validateResourceCollection?.(sourceBatches,c);
    if(collectionBoundary&&!collectionBoundary.ok)
      return{accepted:false,reason:'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,violations:clone(collectionBoundary.violations||[])};
    var warehouseBoundary=boundary()?.validateWarehouse?.(whBefore,c);
    if(warehouseBoundary&&!warehouseBoundary.ok)
      return{accepted:false,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',countryId:c,detail:clone(warehouseBoundary)};
    var processedBoundary=boundary()?.validateWarehouse?.(pwhBefore,c);
    if(processedBoundary&&!processedBoundary.ok)
      return{accepted:false,reason:'CROSS_COUNTRY_PROCESSED_WAREHOUSE_BREACH',countryId:c,detail:clone(processedBoundary)};
    var networkBefore=ctx.stateTransaction.peek('resource.industrialNetwork')||{},
      maps=consumptionLedgerMaps(networkBefore,c,sourceBatches,{includeBatchIndex:true}),
      flowByBatch=maps.flowByBatch,reservedByBatch=maps.reservedByBatch;
    var rawAvailable=whBefore&&whBefore.availableByResource&&typeof whBefore.availableByResource==='object'
        ?Object.assign({},whBefore.availableByResource):null,
      processedAvailable=pwhBefore&&pwhBefore.availableByResource&&typeof pwhBefore.availableByResource==='object'
        ?Object.assign({},pwhBefore.availableByResource):null,
      rawWarehouseView=whBefore&&rawAvailable?Object.assign({},whBefore,{availableByResource:rawAvailable}):whBefore,
      processedWarehouseView=pwhBefore&&processedAvailable?Object.assign({},pwhBefore,{availableByResource:processedAvailable}):pwhBefore;
    var rawWarehouseKeyByToken=Object.create(null),processedWarehouseKeyByToken=Object.create(null),
      rawWarehouseReservedKeyByToken=Object.create(null),processedWarehouseReservedKeyByToken=Object.create(null);
    function indexWarehouseKeys(source,target){
      Object.keys(source||{}).forEach(function(key){
        var normalized=tok(key);
        if(normalized&&!Object.prototype.hasOwnProperty.call(target,normalized))target[normalized]=key;
      });
    }
    indexWarehouseKeys(rawAvailable,rawWarehouseKeyByToken);
    indexWarehouseKeys(processedAvailable,processedWarehouseKeyByToken);
    indexWarehouseKeys(whBefore&&whBefore.reservedByResource,rawWarehouseReservedKeyByToken);
    indexWarehouseKeys(pwhBefore&&pwhBefore.reservedByResource,processedWarehouseReservedKeyByToken);
    var batchUpdatesByIndex=Object.create(null),batchUpdateIndices=[],
      lotUpdatesByBatchId=Object.create(null),lotUpdateIds=[],ledgerEntries=[],
      warehouseNext=false,processedWarehouseNext=false,
      consumedBySiteBatch=Object.create(null),results=[],events=[],acceptedCount=0;
    function queueBatchUpdate(index,row){
      var key=String(index);
      if(!Object.prototype.hasOwnProperty.call(batchUpdatesByIndex,key))batchUpdateIndices.push(index);
      batchUpdatesByIndex[key]=row;
    }
    function queueLotUpdate(batchId,row){
      if(!Object.prototype.hasOwnProperty.call(lotUpdatesByBatchId,batchId))lotUpdateIds.push(batchId);
      lotUpdatesByBatchId[batchId]=row;
    }
    function warehouseFreeQuantityIndexed(warehouse,availableKeys,reservedKeys,resourceId){
      var available=warehouse&&warehouse.availableByResource||{},
        reserved=warehouse&&warehouse.reservedByResource||{},
        normalized=tok(resourceId),availableKey=availableKeys[normalized],
        reservedKey=reservedKeys[normalized];
      if(availableKey===undefined)return 0;
      var onHand=Math.max(0,num(available[availableKey])||0),
        held=reservedKey===undefined?0:Math.max(0,num(reserved[reservedKey])||0);
      return Math.max(0,onHand-held);
    }
    function canUseNestedKey(key){
      return !!key&&key.indexOf('.')<0&&key!=='__proto__'&&key!=='constructor';
    }
    var maxLedger=Math.max(1,Math.floor(num(rules().runtime.maxLedgerEntries)||2048));
    function currentInventory(key){
      if(Object.prototype.hasOwnProperty.call(inventoryChanges,key))return inventoryChanges[key];
      if(Object.prototype.hasOwnProperty.call(inventoryValues,key))return inventoryValues[key];
      var value=num(invBefore[key]);inventoryValues[key]=value;return value;
    }
    function debitWarehouse(available,keys,resourceId,quantity){
      if(!available||quantity<=1e-9)return;
      var token=tok(resourceId),key=keys[token];
      if(key===undefined)key=resourceId;
      if(Object.prototype.hasOwnProperty.call(available,key))
        available[key]=Math.max(0,(num(available[key])||0)-quantity);
    }
    for(var itemIndex=0;itemIndex<items.length;itemIndex++){
      var item=items[itemIndex]||{},rid=String(item.resourceId||'').trim(),q=num(item.quantity);
      if(!rid||q===null||q<=0){
        results.push({accepted:false,resourceId:rid||null,reason:'CONSUME_INPUT_INVALID'});
        continue;
      }
      var normalizedRid=tok(rid),inventoryKey=inventoryKeyByToken[normalizedRid]||rid,
        cur=currentInventory(inventoryKey);
      if(cur===null||cur<q){
        results.push({accepted:false,resourceId:rid,reason:'RESOURCE_INVENTORY_INSUFFICIENT',
          requested:q,available:cur===null?0:cur});
        continue;
      }
      var rawBudget=warehouseFreeQuantityIndexed(rawWarehouseView,rawWarehouseKeyByToken,rawWarehouseReservedKeyByToken,rid),
        processedBudget=warehouseFreeQuantityIndexed(processedWarehouseView,processedWarehouseKeyByToken,processedWarehouseReservedKeyByToken,rid),
        remaining=q,itemUsed=[],rawDebit=0,processedDebit=0,
        itemConsumedBySiteBatch=Object.create(null),itemBatchUpdates=[],itemLotUpdates=[];
      var indices=maps.batchIndicesByResource&&maps.batchIndicesByResource[normalizedRid]||[];
      for(var index=0;index<indices.length&&remaining>1e-9;index++){
        var batchIndex=indices[index],batchIndexKey=String(batchIndex),
          sourceBatch=Object.prototype.hasOwnProperty.call(batchUpdatesByIndex,batchIndexKey)
            ?batchUpdatesByIndex[batchIndexKey]:sourceBatches[batchIndex];
        if(!sourceBatch)continue;
        var batchId=String(sourceBatch.batchId||''),
          stage=String(sourceBatch.stage||'RAW').toUpperCase(),
          isProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage),
          batchRemaining=Math.max(0,num(sourceBatch.remainingQuantity!=null?sourceBatch.remainingQuantity:sourceBatch.quantity)||0),
          warehouseOnHand=batchInventoryQuantity(sourceBatch,flowByBatch,maps.factoryInTransitByBatch),
          batchReserved=Math.max(0,num(reservedByBatch[batchId])||0),
          spendable=Math.max(0,Math.min(batchRemaining,warehouseOnHand-batchReserved));
        spendable=Math.min(spendable,isProcessed?processedBudget:rawBudget);
        if(spendable<=1e-9)continue;
        var take=Math.min(spendable,remaining),remainingAfter=Math.max(0,batchRemaining-take);
        remaining-=take;
        if(isProcessed){processedDebit+=take;processedBudget=Math.max(0,processedBudget-take);}
        else{rawDebit+=take;rawBudget=Math.max(0,rawBudget-take);}
        if(batchId&&flowByBatch.has(batchId)){
          var flow=flowByBatch.get(batchId);
          if(flow&&(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true))
            itemConsumedBySiteBatch[batchId]=(itemConsumedBySiteBatch[batchId]||0)+take;
        }
        itemBatchUpdates.push({index:batchIndex,row:Object.assign({},sourceBatch,{remainingQuantity:remainingAfter}),batchId:batchId});
        if(batchId&&Object.prototype.hasOwnProperty.call(lotsBefore,batchId)){
          var priorLot=Object.prototype.hasOwnProperty.call(lotUpdatesByBatchId,batchId)
            ?lotUpdatesByBatchId[batchId]:lotsBefore[batchId];
          itemLotUpdates.push({batchId:batchId,row:Object.assign({},priorLot,{
            remainingQuantity:remainingAfter,status:remainingAfter>0?'PARTIALLY_CONSUMED':'CONSUMED',
            lastMovementTurn:turn(),lastMovementType:'CONSUME'
          })});
        }
        itemUsed.push({batchId:sourceBatch.batchId,quantity:take,stage:stage,
          ownerCompanyId:sourceBatch.ownerCompanyId,purity:num(sourceBatch.purity),
          grade:num(sourceBatch.grade!=null?sourceBatch.grade:sourceBatch.gradePercent),
          quality:num(sourceBatch.quality),qualityState:clone(sourceBatch.qualityState||null)});
      }
      if(remaining>1e-9){
        var legacyRaw=Math.min(rawBudget,remaining);
        rawDebit+=legacyRaw;rawBudget=Math.max(0,rawBudget-legacyRaw);remaining-=legacyRaw;
        var legacyProcessed=Math.min(processedBudget,remaining);
        processedDebit+=legacyProcessed;processedBudget=Math.max(0,processedBudget-legacyProcessed);remaining-=legacyProcessed;
        var legacyUsed=legacyRaw+legacyProcessed;
        if(legacyUsed>1e-9)itemUsed.push({batchId:null,quantity:legacyUsed,stage:'LEGACY_UNALLOCATED',ownerCompanyId:'UNKNOWN_SOURCE'});
      }
      if(remaining>1e-9){
        results.push({accepted:false,resourceId:rid,reason:'RESOURCE_INVENTORY_NOT_WAREHOUSE_AVAILABLE',
          requested:q,available:q-remaining,unavailableOrReserved:remaining});
        continue;
      }
      var nextQuantity=cur-q;
      inventoryChanges[inventoryKey]=nextQuantity;
      if(!Object.prototype.hasOwnProperty.call(inventoryValues,inventoryKey))inventoryValues[inventoryKey]=cur;
      inventoryChangeKeys.push(inventoryKey);
      itemBatchUpdates.forEach(function(update){queueBatchUpdate(update.index,update.row);});
      itemLotUpdates.forEach(function(update){queueLotUpdate(update.batchId,update.row);});
      Object.keys(itemConsumedBySiteBatch).forEach(function(batchId){
        consumedBySiteBatch[batchId]=(consumedBySiteBatch[batchId]||0)+itemConsumedBySiteBatch[batchId];
      });
      debitWarehouse(rawAvailable,rawWarehouseKeyByToken,rid,rawDebit);
      debitWarehouse(processedAvailable,processedWarehouseKeyByToken,rid,processedDebit);
      if(rawDebit>1e-9&&whBefore)warehouseNext=true;
      if(processedDebit>1e-9&&pwhBefore)processedWarehouseNext=true;
      ledgerEntries.push({type:'INVENTORY_CONSUMED',resourceId:rid,quantity:q,
        reason:item.reason||p.reason||'PROCESSING_OR_FACTORY_INPUT',turn:turn(),consumed:itemUsed});
      var rawEventKey=rawWarehouseKeyByToken[normalizedRid]||rid,
        processedEventKey=processedWarehouseKeyByToken[normalizedRid]||rid;
      var eventPayload={resourceId:rid,delta:-q,newQuantity:nextQuantity,
        rawWarehouseQuantity:rawAvailable&&Object.prototype.hasOwnProperty.call(rawAvailable,rawEventKey)
          ?Math.max(0,num(rawAvailable[rawEventKey])||0):null,
        processedWarehouseQuantity:processedAvailable&&Object.prototype.hasOwnProperty.call(processedAvailable,processedEventKey)
          ?Math.max(0,num(processedAvailable[processedEventKey])||0):null};
      events.push({payload:eventPayload,correlationId:item.correlationId||item.transactionId||item.decisionId||null});
      results.push({accepted:true,resourceId:rid,quantity:q,consumed:itemUsed,
        transactionId:item.transactionId||item.decisionId||null});
      acceptedCount++;
    }
    if(!acceptedCount)return{accepted:false,reason:'NO_INVENTORY_CONSUMPTION_ACCEPTED',items:results};
    if(!stageInventoryQuantities(ctx,invBefore,inventoryChanges))
      return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID'};
    // Stage only the batch rows that changed. Replacing the entire growing
    // collection made transaction conflict checks and commit fingerprints scale
    // with every historical batch instead of the small set consumed this turn.
    batchUpdateIndices.forEach(function(index){
      ctx.stateTransaction.set('resource.batches.'+index,batchUpdatesByIndex[String(index)]);
    });
    if(lotUpdateIds.length){
      var hasUnsafeLotKey=lotUpdateIds.some(function(batchId){return !canUseNestedKey(String(batchId));});
      if(hasUnsafeLotKey){
        var nextLots=copyMapShallow(lotsBefore);
        lotUpdateIds.forEach(function(batchId){nextLots[batchId]=lotUpdatesByBatchId[batchId];});
        ctx.stateTransaction.set('resource.inventoryLots',nextLots);
      }else{
        lotUpdateIds.forEach(function(batchId){
          ctx.stateTransaction.set('resource.inventoryLots.'+batchId,lotUpdatesByBatchId[batchId]);
        });
      }
    }
    if(ledgerEntries.length){
      var ledgerBeforeValue=ctx.stateTransaction.peek('resource.inventoryLedger'),
        ledgerBefore=Array.isArray(ledgerBeforeValue)?ledgerBeforeValue:[];
      if(!Array.isArray(ledgerBeforeValue)||ledgerBefore.length+ledgerEntries.length>maxLedger){
        var nextLedger=ledgerBefore.slice();
        ledgerEntries.forEach(function(entry){nextLedger.push(entry);});
        if(nextLedger.length>maxLedger)nextLedger.splice(0,nextLedger.length-maxLedger);
        ctx.stateTransaction.set('resource.inventoryLedger',nextLedger);
      }else{
        ledgerEntries.forEach(function(entry,index){
          ctx.stateTransaction.set('resource.inventoryLedger.'+(ledgerBefore.length+index),entry);
        });
      }
    }
    function stageWarehouse(path,warehouse,available){
      var original=warehouse&&warehouse.availableByResource||{},
        changedKeys=Object.keys(available||{}).filter(function(key){return !Object.is(available[key],original[key]);}),
        hasUnsafeKey=changedKeys.some(function(key){return !canUseNestedKey(String(key));});
      if(hasUnsafeKey){
        // Resource identities containing dots are literal map keys, not state paths.
        // Keep the complete (small) resource map as the compatibility fallback.
        ctx.stateTransaction.set(path+'.availableByResource',available);
      }else{
        changedKeys.forEach(function(key){
          ctx.stateTransaction.set(path+'.availableByResource.'+key,available[key]);
        });
      }
      ctx.stateTransaction.set(path+'.lastMovementTurn',turn());
      ctx.stateTransaction.set(path+'.lastMovementType','CONSUME');
    }
    if(warehouseNext&&whBefore)stageWarehouse('resource.warehouse',whBefore,rawAvailable);
    if(processedWarehouseNext&&pwhBefore)stageWarehouse('resource.processedWarehouse',pwhBefore,processedAvailable);

    // Update only the affected site-flow rows. The map was built once for the
    // complete bounded command; do not replace the entire logistics network.
    var flowRows=Array.isArray(networkBefore.siteFlowLedger)?networkBefore.siteFlowLedger:[];
    Object.keys(consumedBySiteBatch).forEach(function(batchId){
      var flowIndex=maps.flowIndexByBatch&&maps.flowIndexByBatch.get(String(batchId));
      if(flowIndex===undefined||flowIndex<0||flowIndex>=flowRows.length)return;
      var prior=flowRows[flowIndex];
      if(!prior||!(prior.mineLogisticsRouteId||prior.mineLogisticsStockDebited===true))return;
      var quantity=Math.max(0,num(consumedBySiteBatch[batchId])||0);
      if(quantity<=0)return;
      ctx.stateTransaction.set('resource.industrialNetwork.siteFlowLedger.'+flowIndex,
        Object.assign({},prior,{
          mineWarehouseConsumedQuantity:Math.max(0,num(prior.mineWarehouseConsumedQuantity)||0)+quantity,
          lastMineWarehouseConsumptionTurn:turn()
        }));
    });
    events.forEach(function(event){
      try{
        if(typeof ctx.emitEvent==='function')ctx.emitEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',{
          countryId:c,payload:clone(event.payload),source:'resource',simulationTurn:turn()
        },{turn:turn(),correlationId:event.correlationId});
      }catch(error){
        throw error;
      }
    });
    return{accepted:true,countryId:c,itemCount:items.length,acceptedCount:acceptedCount,
      rejectedCount:items.length-acceptedCount,items:results};
  }
  function applyProductionHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},inputs=Array.isArray(p.inputs)?p.inputs:[],outputs=Array.isArray(p.outputs)?p.outputs:[],
        inventoryBase=ctx.stateTransaction.peek('resource.inventory')||{},inventoryChanges=Object.create(null),
        batchRows=ctx.stateTransaction.peek('resource.batches'),
        working=Array.isArray(batchRows)?batchRows.slice():[],
        lotRows=ctx.stateTransaction.peek('resource.inventoryLots')||{},inventoryLots=copyMapShallow(lotRows),
        ledgerRows=ctx.stateTransaction.peek('resource.inventoryLedger'),
        ledger=Array.isArray(ledgerRows)?ledgerRows.slice():[],
        warehouseBefore=ctx.stateTransaction.peek('resource.warehouse')||null,
        warehouse=warehouseBefore?cloneWarehouseForMutation(warehouseBefore):null,
        processedWarehouseBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||null,
        processedWarehouse=cloneWarehouseForMutation(processedWarehouseBefore,{warehouseId:'WH-'+canonical(ctx.countryId)+'-PROCESSED',countryId:canonical(ctx.countryId),type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+canonical(ctx.countryId)+':PROCESSED',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]}),
        network=clone(ctx.stateTransaction.peek('resource.industrialNetwork')||{}),
        c=canonical(ctx.countryId),
        maps=consumptionLedgerMaps(network,c,working),flowByBatch=maps.flowByBatch,reservedByBatch=maps.reservedByBatch,
        consumed=[],sourceBatchIds=[],inputQuality={},siteFlowChanged=false,
        priorLosses=ctx.stateTransaction.peek('resource.stockLossLedger');
    priorLosses=Array.isArray(priorLosses)?priorLosses:[];
    if(!inputs.length||!outputs.length)return{accepted:false,reason:'PRODUCTION_TRANSACTION_SHAPE_INVALID'};
    var lossEvents=Array.isArray(p.lossEvents)?clone(p.lossEvents):[],
      lossMeasurementStatus=String(p.lossMeasurementStatus||'UNOBSERVED').toUpperCase(),
      lossMeasurementAuthority=String(p.lossMeasurementAuthority||'').trim(),
      lossMeasurementBasis=String(p.lossMeasurementBasis||'').trim(),
      inputLossTotals={};
    var transactionId=String(p.transactionId||'').trim();
    if(lossMeasurementStatus==='MEASURED_EVENTS'){
      if(!transactionId||!lossEvents.length||!lossMeasurementAuthority||!lossMeasurementBasis)
        return{accepted:false,reason:'PRODUCTION_LOSS_EVIDENCE_INCOMPLETE'};
      for(var le=0;le<lossEvents.length;le++){
        var loss=lossEvents[le]||{},lossResource=String(loss.resourceId||'').trim(),
          lossQuantity=num(loss.quantity),lossEventId=String(loss.eventId||'').trim();
        if(!lossResource||lossQuantity===null||lossQuantity<=0||!lossEventId)
          return{accepted:false,reason:'PRODUCTION_LOSS_EVENT_INVALID',index:le};
        if(loss.sourceType&&String(loss.sourceType).toUpperCase()!=='PRODUCTION')
          return{accepted:false,reason:'PRODUCTION_LOSS_SOURCE_TYPE_INVALID',eventId:lossEventId};
        // priorLosses is a read-only transaction view; no full ledger copy is needed.
        if(priorLosses.some(function(row){return String(row&&row.eventId||'')===lossEventId;}))
          return{accepted:false,reason:'PRODUCTION_LOSS_EVENT_ALREADY_RECORDED',eventId:lossEventId};
        var normalizedLoss=tok(lossResource);
        inputLossTotals[normalizedLoss]=(inputLossTotals[normalizedLoss]||0)+lossQuantity;
      }
      for(var lossKey in inputLossTotals){
        if(!Object.prototype.hasOwnProperty.call(inputLossTotals,lossKey))continue;
        var correspondingInput=inputs.filter(function(item){return tok(item&&item.resourceId)===lossKey;})
          .reduce(function(sum,item){return sum+(num(item&&item.quantity)||0);},0);
        if(correspondingInput<=0||inputLossTotals[lossKey]>correspondingInput+1e-9)
          return{accepted:false,reason:'PRODUCTION_LOSS_EXCEEDS_INPUT',resourceId:lossKey,
            inputQuantity:correspondingInput,lossQuantity:inputLossTotals[lossKey]};
      }
    }else if(lossMeasurementStatus==='MEASURED_ZERO'){
      if(!transactionId||lossEvents.length||!lossMeasurementAuthority||!lossMeasurementBasis)
        return{accepted:false,reason:'PRODUCTION_MEASURED_ZERO_EVIDENCE_INVALID'};
    }else if(lossMeasurementStatus!=='UNOBSERVED'){
      return{accepted:false,reason:'PRODUCTION_LOSS_MEASUREMENT_STATUS_INVALID'};
    }
    var productionBoundary=boundary()?.validateResourceCollection?.(working,c);
    if(productionBoundary&&!productionBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,violations:clone(productionBoundary.violations||[])};
    var productionWarehouseBoundary=boundary()?.validateWarehouse?.(warehouse,c);
    if(productionWarehouseBoundary&&!productionWarehouseBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',countryId:c,detail:clone(productionWarehouseBoundary)};
    var productionProcessedBoundary=boundary()?.validateWarehouse?.(processedWarehouse,c);
    if(productionProcessedBoundary&&!productionProcessedBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_PROCESSED_WAREHOUSE_BREACH',countryId:c,detail:clone(productionProcessedBoundary)};

    var requestedByResource={};
    for(var i=0;i<inputs.length;i++){
      var item=inputs[i],rid=String(item&&item.resourceId||'').trim(),q=num(item&&item.quantity);
      var key=resolveInventoryKey(inventoryBase,inventoryChanges,rid),
        availableValue=readInventoryQuantity(inventoryBase,inventoryChanges,key),
        available=availableValue===undefined?null:num(availableValue);
      if(!rid||q===null||q<=0)return{accepted:false,reason:'PRODUCTION_INPUT_INVALID'};
      if(available===null||available<q)return{accepted:false,reason:'RESOURCE_INVENTORY_INSUFFICIENT',resourceId:rid,requested:q,available:available===null?0:available};
      requestedByResource[rid]=(requestedByResource[rid]||0)+q;
    }
    for(var resourceId in requestedByResource){
      if(!Object.prototype.hasOwnProperty.call(requestedByResource,resourceId))continue;
      var rawFree=warehouseFreeQuantity(warehouse,resourceId),processedFree=warehouseFreeQuantity(processedWarehouse,resourceId),
        physicalFree=rawFree+processedFree,inventoryKey=resolveInventoryKey(inventoryBase,inventoryChanges,resourceId);
      if(physicalFree+1e-9<requestedByResource[resourceId])
        return{accepted:false,reason:'PRODUCTION_INPUT_NOT_WAREHOUSE_AVAILABLE',resourceId:resourceId,
          requested:requestedByResource[resourceId],available:physicalFree};
    }

    for(var j=0;j<inputs.length;j++){
      var row=inputs[j],resId=String(row.resourceId),need=num(row.quantity);
      var resolvedKey=resolveInventoryKey(inventoryBase,inventoryChanges,resId),
        currentQuantity=num(readInventoryQuantity(inventoryBase,inventoryChanges,resolvedKey));
      if(currentQuantity===null||currentQuantity<need)
        return{accepted:false,reason:'RESOURCE_INVENTORY_INSUFFICIENT',resourceId:resId,requested:need,available:currentQuantity===null?0:currentQuantity};
      inventoryChanges[resolvedKey]=currentQuantity-need;
      var remaining=need,used=[],rawDebit=0,processedDebit=0,
        rawBudget=warehouseFreeQuantity(warehouse,resId),processedBudget=warehouseFreeQuantity(processedWarehouse,resId);
      for(var b=0;b<working.length&&remaining>1e-9;b++){
        var batch=working[b];
        if(tok(batch&&(batch.resourceId||batch.materialIdentity))!==tok(resId))continue;
        var batchId=String(batch&&batch.batchId||''),batchStage=String(batch.stage||'RAW').toUpperCase(),
          isProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(batchStage);
        var batchQty=Math.max(0,num(batch&&(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity))||0);
        var warehouseOnHand=batchInventoryQuantity(batch,flowByBatch,maps.factoryInTransitByBatch);
        var batchReserved=Math.max(0,num(reservedByBatch[batchId])||0);
        var spendable=Math.max(0,Math.min(batchQty,warehouseOnHand-batchReserved));
        spendable=Math.min(spendable,isProcessed?processedBudget:rawBudget);
        if(spendable<=1e-9)continue;
        var take=Math.min(spendable,remaining);
        batch=Object.assign({},batch,{remainingQuantity:Math.max(0,batchQty-take)});
        working[b]=batch;
        remaining-=take;
        if(isProcessed){processedDebit+=take;processedBudget=Math.max(0,processedBudget-take);}
        else{rawDebit+=take;rawBudget=Math.max(0,rawBudget-take);}
        if(recordMineWarehouseConsumption(flowByBatch,batchId,take))siteFlowChanged=true;
        if(batchId&&inventoryLots[batchId]){
          var processLot=clone(inventoryLots[batchId]);
          processLot.remainingQuantity=Math.max(0,num(batch.remainingQuantity)??0);
          processLot.status=processLot.remainingQuantity>0?'PARTIALLY_CONSUMED':'CONSUMED';
          processLot.lastMovementTurn=turn();processLot.lastMovementType='PROCESSING';
          inventoryLots[batchId]=processLot;
        }
        used.push({batchId:batch.batchId,quantity:take,stage:batch.stage,ownerCompanyId:batch.ownerCompanyId,
          ownerAttributionStatus:batch.ownerAttributionStatus,operatorCompanyId:batch.operatorCompanyId,
          purity:num(batch.purity),grade:num(batch.grade!=null?batch.grade:batch.gradePercent),quality:num(batch.quality),
          qualityState:clone(batch.qualityState||null),sourceBatchIds:Array.isArray(batch.sourceBatchIds)?batch.sourceBatchIds.slice():[],
          siteId:batch.siteId||batch.sourceSiteId||batch.siteReferenceKey||null,siteReferenceKey:batch.siteReferenceKey||null,
          occurrenceKey:batch.occurrenceKey||batch.sourceOccurrenceKey||null,warehouseId:batch.warehouseId||null,
          provenance:clone(batch.provenance||null)});
        if(num(batch.purity)!==null){
          if(!inputQuality[resId])inputQuality[resId]={quantity:0,purityMass:0};
          inputQuality[resId].quantity+=take;inputQuality[resId].purityMass+=take*num(batch.purity);
        }
        if(batch.batchId)sourceBatchIds.push(batch.batchId);
      }
      if(remaining>1e-9){
        var legacyRaw=Math.min(rawBudget,remaining);rawDebit+=legacyRaw;rawBudget=Math.max(0,rawBudget-legacyRaw);remaining-=legacyRaw;
        var legacyProcessed=Math.min(processedBudget,remaining);processedDebit+=legacyProcessed;
        processedBudget=Math.max(0,processedBudget-legacyProcessed);remaining-=legacyProcessed;
        var legacyUsed=legacyRaw+legacyProcessed;
        if(legacyUsed>1e-9)used.push({batchId:null,quantity:legacyUsed,stage:'LEGACY_UNALLOCATED',ownerCompanyId:'UNKNOWN_SOURCE'});
      }
      if(remaining>1e-9)return{accepted:false,reason:'PRODUCTION_INPUT_NOT_WAREHOUSE_AVAILABLE',
        resourceId:resId,requested:need,available:need-remaining,unavailableOrReserved:remaining};
      if(warehouse&&warehouse.availableByResource){
        var rawWarehouseKey=Object.keys(warehouse.availableByResource).find(function(key){return tok(key)===tok(resId);})||resId;
        warehouse.availableByResource[rawWarehouseKey]=Math.max(0,(num(warehouse.availableByResource[rawWarehouseKey])||0)-rawDebit);
      }
      if(processedWarehouse&&processedWarehouse.availableByResource){
        var processedWarehouseKey=Object.keys(processedWarehouse.availableByResource).find(function(key){return tok(key)===tok(resId);})||resId;
        processedWarehouse.availableByResource[processedWarehouseKey]=Math.max(0,(num(processedWarehouse.availableByResource[processedWarehouseKey])||0)-processedDebit);
      }
      consumed.push({resourceId:resId,quantity:need,consumed:used});
    }

    var created=[];
    for(var o=0;o<outputs.length;o++){
      var out=outputs[o],outId=String(out&&out.resourceId||'').trim(),outQty=num(out&&out.quantity);
      if(!outId||outQty===null||outQty<=0)return{accepted:false,reason:'PRODUCTION_OUTPUT_INVALID'};
      var outKey=resolveInventoryKey(inventoryBase,inventoryChanges,outId),
        previousOutputQuantity=num(readInventoryQuantity(inventoryBase,inventoryChanges,outKey))||0;
      inventoryChanges[outKey]=previousOutputQuantity+outQty;
      var observedInputs=Object.keys(inputQuality).filter(function(k){return inputQuality[k].quantity>0;});
      var derivedPurity=num(out&&out.purity);
      if(derivedPurity===null&&observedInputs.length===1)derivedPurity=inputQuality[observedInputs[0]].purityMass/inputQuality[observedInputs[0]].quantity;
      var derivedGrade=num(out&&out.grade!=null?out.grade:out&&out.gradePercent);
      var outputQualityState=clone(out&&out.qualityState||{purity:derivedPurity,purityStatus:derivedPurity===null?'UNOBSERVED_TRANSFORMATION_QUALITY':'INHERITED_FROM_INPUT',gradePercent:derivedGrade,sourceBatchIds:[...new Set(sourceBatchIds)]});
      var newBatch={
        batchId:String(out&&out.batchId||('BATCH_'+turn()+'_'+canonical(ctx.countryId)+'_'+tok(outId)+'_'+(working.length+created.length+1))),
        resourceId:outId,materialIdentity:outId,quantity:outQty,remainingQuantity:outQty,
        unit:out&&out.unit||null,stage:String(out&&out.stage||'FINISHED').toUpperCase(),
        ownerCountryCode:canonical(ctx.countryId),
        ownerCompanyId:String(p.ownerCompanyId||'UNKNOWN_SOURCE'),
        operatorCompanyId:String(p.operatorCompanyId||p.companyId||'').trim()||null,
        ownerAttributionStatus:String(p.ownerAttributionStatus||'UNASSIGNED'),
        sourceBatchIds:[...new Set(sourceBatchIds)],purity:derivedPurity,grade:derivedGrade,quality:derivedPurity,qualityState:outputQualityState,
        countryId:c,sourceCountryId:c,originCountryId:c,ownerCountryCode:c,custodianKey:c,destinationCountryId:c,
        warehouseId:(['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(String(out&&out.stage||'FINISHED').toUpperCase())?'WH-'+c+'-PROCESSED':'WH-'+c+'-RAW'),
        locationNodeKey:'WAREHOUSE:'+c+':'+(['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(String(out&&out.stage||'FINISHED').toUpperCase())?'PROCESSED':'RAW'),
        transformReference:p.transactionId||null,processId:p.facilityId||null,timestampTurn:turn(),transferType:'LOCAL_PROCESSING',
        provenance:clone(p.provenance||{source:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',simulationTurn:turn()})
      };
      var outputBoundary=boundary()?.validateLocalBatch?.(newBatch,c);
      if(outputBoundary&&!outputBoundary.ok)return{accepted:false,reason:outputBoundary.reason||'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,detail:clone(outputBoundary)};
      working.push(newBatch);created.push(newBatch);
      inventoryLots[newBatch.batchId]={batchId:newBatch.batchId,resourceId:outId,quantity:outQty,remainingQuantity:outQty,unit:newBatch.unit,stage:newBatch.stage,countryId:c,warehouseId:newBatch.warehouseId,
        locationNodeKey:newBatch.locationNodeKey,ownerCompanyId:newBatch.ownerCompanyId,
        operatorCompanyId:newBatch.operatorCompanyId,ownerAttributionStatus:newBatch.ownerAttributionStatus,
        sourceBatchIds:newBatch.sourceBatchIds,status:'AVAILABLE',provenance:clone(newBatch.provenance),createdTurn:turn()};
      var outputProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(newBatch.stage),outputWarehouse=outputProcessed?processedWarehouse:warehouse;
      if(outputWarehouse){
        outputWarehouse.availableByResource=outputWarehouse.availableByResource||{};
        outputWarehouse.availableByResource[outId]=(num(outputWarehouse.availableByResource[outId])||0)+outQty;
        outputWarehouse.storedBatchIds=Array.isArray(outputWarehouse.storedBatchIds)?outputWarehouse.storedBatchIds:[];
        if(!outputWarehouse.storedBatchIds.includes(newBatch.batchId))outputWarehouse.storedBatchIds.push(newBatch.batchId);
        outputWarehouse.receipts=Array.isArray(outputWarehouse.receipts)?outputWarehouse.receipts:[];
        outputWarehouse.receipts.push({receiptId:'WH-REC-'+newBatch.batchId,warehouseId:newBatch.warehouseId,countryId:c,batchId:newBatch.batchId,
          resourceId:outId,quantity:outQty,unit:newBatch.unit,simulationTurn:turn(),status:'RECEIVED'});
        outputWarehouse.lastMovementTurn=turn();outputWarehouse.lastMovementType='PRODUCTION_OUTPUT';
      }
    }

    var tx=String(p.transactionId||('PROD-'+turn()+'-'+canonical(ctx.countryId)+'-'+working.length));
    var committedLossEvents=[];
    if(lossMeasurementStatus==='MEASURED_EVENTS'){
      for(var li=0;li<lossEvents.length;li++){
        var lossRow=lossEvents[li],canonicalLoss={
          eventId:String(lossRow.eventId),sourceEventId:tx,transactionId:tx,
          sourceType:'PRODUCTION',lossType:'PRODUCTION',
          resourceId:String(lossRow.resourceId),quantity:num(lossRow.quantity),
          unit:lossRow.unit||null,reason:String(lossRow.reason||'MEASURED_PRODUCTION_PROCESS_LOSS'),
          facilityId:p.facilityId||lossRow.facilityId||null,recipeId:p.recipeId||lossRow.recipeId||null,
          evidenceAuthority:lossMeasurementAuthority,evidenceBasis:lossMeasurementBasis,
          measurementStatus:'MEASURED_EVENTS'
        };
        var lossAppend=appendStockLoss(ctx,canonicalLoss);
        if(!lossAppend.accepted)return lossAppend;
        committedLossEvents.push(clone(canonicalLoss));
      }
    }
    ledger.push({type:'PRODUCTION_TRANSACTION_COMMITTED',transactionId:tx,facilityId:p.facilityId||null,
      companyId:p.companyId||null,ownerCompanyId:p.ownerCompanyId||'UNKNOWN_SOURCE',
      operatorCompanyId:p.operatorCompanyId||p.companyId||null,
      ownerAttributionStatus:p.ownerAttributionStatus||'UNASSIGNED',
      inputs:clone(consumed),outputs:clone(created),turn:turn(),
      periodId:'GAME_TURN_'+String(turn()),lossEvents:committedLossEvents,
      lossMeasurementStatus:lossMeasurementStatus,
      lossMeasurementAuthority:lossMeasurementAuthority||null,
      lossMeasurementBasis:lossMeasurementBasis||null});
    while(working.length>(num(rules().runtime.maxBatches)||8192))working.shift();
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    if(warehouse)ctx.stateTransaction.set('resource.warehouse',warehouse);
    if(processedWarehouse)ctx.stateTransaction.set('resource.processedWarehouse',processedWarehouse);
    if(!stageInventoryQuantities(ctx,inventoryBase,inventoryChanges))
      return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID'};
    ctx.stateTransaction.set('resource.batches',working);
    ctx.stateTransaction.set('resource.inventoryLots',inventoryLots);
    ctx.stateTransaction.set('resource.inventoryLedger',ledger);
    if(siteFlowChanged)ctx.stateTransaction.set('resource.industrialNetwork',network);
    emit('OMEGA_RESOURCE_INVENTORY_CHANGED',ctx.countryId,{transactionId:tx,type:'PRODUCTION_TRANSACTION_COMMITTED'},'resource');
    return{accepted:true,transactionId:tx,consumed:consumed,created:created,lossEventsCommitted:committedLossEvents.length,
      lossMeasurementStatus:lossMeasurementStatus};
  }
  function addInventoryHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},rid=String(p.resourceId||'').trim(),q=num(p.quantity);
    if(!rid||q===null||q<=0)return{accepted:false,reason:'ADD_INPUT_INVALID'};
    var c=canonical(ctx.countryId),inventory=ctx.stateTransaction.peek('resource.inventory')||{},
      key=resolveInventoryKey(inventory,null,rid),nextQuantity=(num(inventory[key])||0)+q;
    if(!stageInventoryQuantity(ctx,inventory,key,nextQuantity))
      return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID',resourceId:rid};
    var batchRows=ctx.stateTransaction.peek('resource.batches'),
      bs=Array.isArray(batchRows)?batchRows.slice():[],stage=String(p.stage||'FINISHED').toUpperCase();
    var batchId=String(p.batchId||('BATCH_'+turn()+'_'+c+'_'+tok(rid)+'_'+(bs.length+1))),processed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage);
    var warehouseId=processed?'WH-'+c+'-PROCESSED':'WH-'+c+'-RAW',locationNodeKey='WAREHOUSE:'+c+':'+(processed?'PROCESSED':'RAW');
    var b={batchId,resourceId:rid,materialIdentity:rid,quantity:q,remainingQuantity:q,unit:p.unit||null,stage,ownerCountryCode:c,ownerCompanyId:String(p.ownerCompanyId||('STATE_INDUSTRY_'+c)),
      sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[],transformReference:p.transactionId||null,processId:p.processId||null,timestampTurn:turn(),
      countryId:c,sourceCountryId:c,originCountryId:c,destinationCountryId:c,warehouseId,locationNodeKey,provenance:clone(p.provenance||{source:'OMEGA_RESOURCE_ECONOMY_RUNTIME',simulationTurn:turn()})};
    var boundaryCheck=boundary()?.validateLocalBatch?.(b,c);
    if(boundaryCheck&&!boundaryCheck.ok)return{accepted:false,reason:boundaryCheck.reason||'CROSS_COUNTRY_RESOURCE_BREACH',countryId:c,detail:clone(boundaryCheck)};
    bs.push(b);while(bs.length>(num(rules().runtime.maxBatches)||8192))bs.shift();
    var ledgerRows=ctx.stateTransaction.peek('resource.inventoryLedger'),ledger=Array.isArray(ledgerRows)?ledgerRows.slice():[];
    ledger.push({type:'INVENTORY_CREATED',resourceId:rid,quantity:q,stage:stage,turn:turn(),batchId:b.batchId,sourceBatchIds:b.sourceBatchIds});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    var wh=cloneWarehouseForMutation(ctx.stateTransaction.peek('resource.warehouse'),{warehouseId:'WH-'+c+'-RAW',countryId:c,type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':RAW',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]});
    var pwh=cloneWarehouseForMutation(ctx.stateTransaction.peek('resource.processedWarehouse'),{warehouseId:'WH-'+c+'-PROCESSED',countryId:c,type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',locationNodeKey:'WAREHOUSE:'+c+':PROCESSED',status:'OPERATIONAL',availableByResource:{},storedBatchIds:[],receipts:[]});
    var target=processed?pwh:wh;target.availableByResource=target.availableByResource||{};target.storedBatchIds=Array.isArray(target.storedBatchIds)?target.storedBatchIds:[];
    target.availableByResource[rid]=(num(target.availableByResource[rid])||0)+q;if(!target.storedBatchIds.includes(b.batchId))target.storedBatchIds.push(b.batchId);
    target.receipts=Array.isArray(target.receipts)?target.receipts:[];target.receipts.push({receiptId:'WH-REC-'+b.batchId,warehouseId:warehouseId,countryId:c,batchId:b.batchId,resourceId:rid,quantity:q,unit:b.unit,simulationTurn:turn(),status:'RECEIVED'});
    var lots=copyMapShallow(ctx.stateTransaction.peek('resource.inventoryLots')||{});lots[b.batchId]={batchId:b.batchId,resourceId:rid,quantity:q,remainingQuantity:q,unit:b.unit,stage,countryId:c,warehouseId,locationNodeKey,ownerCompanyId:b.ownerCompanyId,sourceBatchIds:b.sourceBatchIds,status:'AVAILABLE',provenance:clone(b.provenance),createdTurn:turn()};
    ctx.stateTransaction.set('resource.batches',bs);ctx.stateTransaction.set('resource.inventoryLedger',ledger);ctx.stateTransaction.set('resource.inventoryLots',lots);
    ctx.stateTransaction.set('resource.warehouse',wh);ctx.stateTransaction.set('resource.processedWarehouse',pwh);
    emit('OMEGA_RESOURCE_INVENTORY_CHANGED',c,{resourceId:rid,delta:q,newQuantity:nextQuantity,warehouseQuantity:target.availableByResource[rid],stage:stage,transactionId:p.transactionId||null},'resource');
    return{accepted:true,resourceId:rid,quantity:q,batch:b};
  }
  function publishResourceRuntimeHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{};
    ctx.stateTransaction.set('resource.inventoryDelta',clone(p.inventoryDelta||{}));
    ctx.stateTransaction.set('resource.inventoryIntegrity',clone(p.integrity||null));
    ctx.stateTransaction.set('resource.lastEconomyTurn',turn());
    return{accepted:true,turn:turn()};
  }

  function publishCapacityUpgradeRequestsHandler(cmd,ctx){
    var c=canonical(ctx.countryId),p=cmd&&cmd.payload||{},
      rows=Array.isArray(p.requests)?p.requests:[],scopedRows=[];
    if(!c)return{accepted:false,reason:'CAPACITY_UPGRADE_COUNTRY_REQUIRED'};
    for(var i=0;i<rows.length;i++){
      var row=rows[i];
      if(!row||typeof row!=='object'||Array.isArray(row))
        return{accepted:false,reason:'CAPACITY_UPGRADE_REQUEST_INVALID',index:i};
      var requestCountry=String(row.countryId||'').trim()?canonical(row.countryId):c;
      if(requestCountry!==c)
        return{accepted:false,reason:'CAPACITY_UPGRADE_REQUEST_COUNTRY_MISMATCH',
          index:i,expectedCountryId:c,requestCountryId:requestCountry};
      scopedRows.push(row.countryId?clone(row):Object.assign({},clone(row),{countryId:c}));
    }
    var maximum=Math.max(1,Math.floor(num(rules().runtime.maxLedgerEntries)||2048));
    ctx.stateTransaction.set('economy.capacityUpgradeRequests',scopedRows.slice(-maximum));
    return{accepted:true,countryId:c,requestCount:scopedRows.length,turn:turn(),
      authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'};
  }

  function companyFlowHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},cid=String(p.companyId||'').trim(),a=num(p.amount),key=String(p.idempotencyKey||'').trim();
    if(!cid||a===null||a<0)return{accepted:false,reason:'COMPANY_FLOW_INPUT_INVALID'};
    if(!key)return{accepted:false,reason:'COMPANY_FLOW_IDEMPOTENCY_KEY_REQUIRED'};
    var direction=String(p.direction||'CREDIT').toUpperCase();
    if(direction!=='CREDIT'&&direction!=='DEBIT')return{accepted:false,reason:'COMPANY_FLOW_DIRECTION_INVALID'};
    var category=String(p.category||'OTHER').toUpperCase();
    var accounts=clone(ctx.stateTransaction.get('economy.companyAccounts')||{}),x=accounts[cid];
    if(!x||typeof x!=='object')x={companyId:cid,openingCashStatus:'UNKNOWN',runtimeNetCashFlow:0,grossRevenue:0,paymentsReceived:0,paymentsMade:0,taxPaid:0,workerIncomePaid:0,transportPaid:0,supplierRevenue:0,lastTurn:turn()};
    var entries=Array.isArray(x.cashFlowEntries)?x.cashFlowEntries:[];
    var grossRevenue=direction==='CREDIT'?(num(p.grossRevenue)===null?a:num(p.grossRevenue)):0;
    var sourceId=String(p.saleId||p.settlementId||p.transactionId||p.projectId||p.sourceTransactionId||'')||null;
    var currency=String(p.currency||'GAME_CURRENCY_UNITS');
    var prior=entries.find(function(row){return String(row&&row.entryId||'')===key;});
    if(prior){
      if(Math.abs((num(prior.amount)||0)-a)>1e-9||String(prior.direction||'')!==direction||
         String(prior.category||'')!==category||Math.abs((num(prior.grossRevenue)||0)-grossRevenue)>1e-9||
         String(prior.sourceId||'')!==String(sourceId||'')||String(prior.currency||'')!==currency)
        return{accepted:false,reason:'COMPANY_FLOW_IDEMPOTENCY_COLLISION',companyId:cid,entryId:key};
      return{accepted:true,duplicate:true,noStateChangeAccepted:true,companyId:cid,amount:0,entryId:key};
    }
    if(direction==='CREDIT'){
      x.runtimeNetCashFlow=(num(x.runtimeNetCashFlow)||0)+a;
      x.paymentsReceived=(num(x.paymentsReceived)||0)+a;
      x.grossRevenue=(num(x.grossRevenue)||0)+(num(p.grossRevenue)===null?a:num(p.grossRevenue));
      if(category==='DOMESTIC_SUPPLY'||category==='SUPPLIER_SALE')x.supplierRevenue=(num(x.supplierRevenue)||0)+a;
    }else{
      x.runtimeNetCashFlow=(num(x.runtimeNetCashFlow)||0)-a;
      x.paymentsMade=(num(x.paymentsMade)||0)+a;
      if(category==='TAX'||category==='CORPORATE_PROFIT_TAX')x.taxPaid=(num(x.taxPaid)||0)+a;
      if(category==='WORKER_INCOME')x.workerIncomePaid=(num(x.workerIncomePaid)||0)+a;
      if(category==='TRANSPORT')x.transportPaid=(num(x.transportPaid)||0)+a;
    }
    if(x.cashFlowJournalStartedAtTurn===undefined||x.cashFlowJournalStartedAtTurn===null)
      x.cashFlowJournalStartedAtTurn=turn();
    // Resource-flow rows must not downgrade a journal owned by the newer firm runtime.
    x.cashFlowJournalVersion=Math.max(1,Math.floor(num(x.cashFlowJournalVersion)||1));
    entries.push({
      entryId:key,companyId:cid,amount:a,direction:direction,category:category,
      grossRevenue:grossRevenue,currency:currency,sourceId:sourceId,
      turn:turn(),status:'POSTED',authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',
      sectorJournalV1:{
        schemaVersion:1,status:'UNAVAILABLE',reason:'RESOURCE_ECONOMY_COMPANY_FLOW_CATEGORY_NOT_MAPPED',
        sourceAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',countryId:canonical(ctx.countryId),
        companyId:cid,currency:currency
      }
    });
    while(entries.length>(num(rules().runtime.maxLedgerEntries)||2048)){
      var dropped=entries.shift(),droppedTurn=num(dropped&&dropped.turn);
      x.cashFlowJournalDroppedEntries=(num(x.cashFlowJournalDroppedEntries)||0)+1;
      if(droppedTurn!==null){
        var earliest=num(x.cashFlowJournalEarliestDroppedTurn);
        x.cashFlowJournalEarliestDroppedTurn=earliest===null?droppedTurn:Math.min(earliest,droppedTurn);
      }
    }
    x.cashFlowEntries=entries;
    x.lastTurn=turn();accounts[cid]=x;ctx.stateTransaction.set('economy.companyAccounts',accounts);
    return{accepted:true,companyId:cid,amount:a,entryId:key};
  }
  function flowHandler(path,field){
    return function(cmd,ctx){
      var p=cmd&&cmd.payload||{},a=num(p.amount),key=String(p.idempotencyKey||'').trim(),
        sourceId=String(p.saleId||p.settlementId||p.transactionId||p.projectId||'').trim()||null;
      if(a===null||a<0)return{accepted:false,reason:field+'_FLOW_INVALID'};
      if(!key)return{accepted:false,reason:field+'_FLOW_IDEMPOTENCY_KEY_REQUIRED'};
      var x=clone(ctx.stateTransaction.get(path)||{}),entries=Array.isArray(x.appliedEntries)?x.appliedEntries:[],
        prior=entries.find(function(row){return String(row&&row.entryId||'')===key;});
      if(prior){
        if(Math.abs((num(prior.amount)||0)-a)>1e-9||String(prior.sourceId||'')!==String(sourceId||''))
          return{accepted:false,reason:field+'_FLOW_IDEMPOTENCY_COLLISION',entryId:key};
        return{accepted:true,duplicate:true,noStateChangeAccepted:true,amount:0,entryId:key};
      }
      entries.push({entryId:key,amount:a,sourceId:sourceId,turn:turn()});
      while(entries.length>(num(rules().runtime.maxLedgerEntries)||2048))entries.shift();
      x.appliedEntries=entries;
      x.totalSinceRuntimeStart=(num(x.totalSinceRuntimeStart)||0)+a;
      x.lastTurn=turn();ctx.stateTransaction.set(path,x);
      return{accepted:true,amount:a,entryId:key};
    };
  }

  function fiscalReceiptKey(r){
    if(!r||typeof r!=='object')return null;
    if(r.receiptId)return 'RECEIPT:'+String(r.receiptId);
    if(r.settlementId)return ['SETTLEMENT',r.settlementId,r.sellerCountryId||r.countryId||'',r.resourceId||'',r.companyId||'',r.direction||''].join(':');
    if(r.saleId)return ['SALE',r.saleId,r.countryId||'',r.resourceId||'',r.companyId||'',r.direction||''].join(':');
    if(r.batchId&&r.direction)return ['BATCH',r.batchId,r.countryId||'',r.resourceId||'',r.companyId||'',r.direction].join(':');
    return null;
  }

  function fiscalHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},r=clone(p.receipt||p),total=num(r.total);
    if(total===null||total<0)return{accepted:false,reason:'FISCAL_RECEIPT_INVALID'};
    var fiscalLedgerSnapshot=ctx.stateTransaction.get('finance.resourceFiscalLedger'),
      existingLedger=Array.isArray(fiscalLedgerSnapshot)?fiscalLedgerSnapshot:[];
    var fiscalKey=fiscalReceiptKey(r);
    if(fiscalKey&&existingLedger.some(function(x){return fiscalReceiptKey(x)===fiscalKey;}))
      return{accepted:true,duplicate:true,total:0,receiptId:r.receiptId||null};
    var f=clone(ctx.stateTransaction.get('finance.resourceFiscal')||{cumulative:{royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0},thisTurn:{royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0},lastTurn:null});
    var sameTurn=f.lastTurn===turn();
    if(!sameTurn)f.thisTurn={royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0};
    ['royalty','resourceTax','corporateTax','exportDuty','other'].forEach(function(k){var q=num(r[k])||0;f.cumulative[k]=(num(f.cumulative[k])||0)+q;f.thisTurn[k]=(num(f.thisTurn[k])||0)+q;});
    f.cumulative.total=(num(f.cumulative.total)||0)+total;
    f.thisTurn.total=(num(f.thisTurn.total)||0)+total;
    f.lastTurn=turn();f.policySource='resource_economy_rules.json';
    var l=existingLedger;r.turn=turn();l.push(r);while(l.length>(num(rules().runtime.maxLedgerEntries)||2048))l.shift();
    ctx.stateTransaction.set('finance.resourceFiscal',f);
    ctx.stateTransaction.set('finance.resourceFiscalLedger',l);
    var budgetContribution=num(ctx.stateTransaction.get('finance.resourceBudgetContribution'))||0;
    var budgetThisTurn=sameTurn?(num(ctx.stateTransaction.get('finance.resourceBudgetContributionThisTurn'))||0):0;
    ctx.stateTransaction.set('finance.resourceBudgetContribution',budgetContribution+total);
    ctx.stateTransaction.set('finance.resourceBudgetContributionThisTurn',budgetThisTurn+total);
    var rev=num(ctx.stateTransaction.get('finance.revenue')),tax=num(ctx.stateTransaction.get('finance.taxRevenue')),av=num(ctx.stateTransaction.get('finance.available')),res=num(ctx.stateTransaction.get('finance.reserves'));
    ctx.stateTransaction.set('finance.revenue',(rev===null?0:rev)+total);
    ctx.stateTransaction.set('finance.taxRevenue',(tax===null?0:tax)+total);
    if(av!==null)ctx.stateTransaction.set('finance.available',av+total);else if(res!==null)ctx.stateTransaction.set('finance.reserves',res+total);
    return{accepted:true,total:total};
  }
  function fiscalBatchHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},records=Array.isArray(p.receipts)?p.receipts:[],
      ledgerSnapshot=ctx.stateTransaction.get('finance.resourceFiscalLedger'),
      ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[],receiptKeys=new Set();
    ledger.forEach(function(row){var key=fiscalReceiptKey(row);if(key)receiptKeys.add(key);});
    if(!records.length)return{accepted:true,added:0,duplicates:0,total:0};
    var prepared=[],invalid=[],duplicates=0,amounts={royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0};
    records.forEach(function(raw,index){
      var receipt=clone(raw||{}),total=num(receipt.total);
      if(total===null||total<0){
        invalid.push({index:index,receiptId:receipt.receiptId||null,reason:'FISCAL_RECEIPT_INVALID'});
        return;
      }
      var key=fiscalReceiptKey(receipt);
      if(key&&receiptKeys.has(key)){duplicates++;return;}
      if(key)receiptKeys.add(key);
      ['royalty','resourceTax','corporateTax','exportDuty','other'].forEach(function(name){
        amounts[name]+=num(receipt[name])||0;
      });
      amounts.total+=total;
      receipt.turn=turn();
      prepared.push(receipt);
    });
    if(invalid.length)return{accepted:false,reason:'FISCAL_RECEIPT_BATCH_INVALID',invalid};
    if(!prepared.length)return{accepted:true,added:0,duplicates:duplicates,total:0};
    var fiscalSnapshot=ctx.stateTransaction.get('finance.resourceFiscal');
    var fiscal=fiscalSnapshot&&typeof fiscalSnapshot==='object'?fiscalSnapshot:{
      cumulative:{royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0},
      thisTurn:{royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0},lastTurn:null
    };
    var sameTurn=fiscal.lastTurn===turn();
    if(!sameTurn)fiscal.thisTurn={royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0};
    ['royalty','resourceTax','corporateTax','exportDuty','other'].forEach(function(name){
      fiscal.cumulative[name]=(num(fiscal.cumulative&&fiscal.cumulative[name])||0)+amounts[name];
      fiscal.thisTurn[name]=(num(fiscal.thisTurn&&fiscal.thisTurn[name])||0)+amounts[name];
    });
    fiscal.cumulative.total=(num(fiscal.cumulative.total)||0)+amounts.total;
    fiscal.thisTurn.total=(num(fiscal.thisTurn.total)||0)+amounts.total;
    fiscal.lastTurn=turn();fiscal.policySource='resource_economy_rules.json';
    prepared.forEach(function(receipt){ledger.push(receipt);});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    ctx.stateTransaction.set('finance.resourceFiscal',fiscal);
    ctx.stateTransaction.set('finance.resourceFiscalLedger',ledger);
    var budgetContribution=num(ctx.stateTransaction.get('finance.resourceBudgetContribution'))||0,
      budgetThisTurn=sameTurn?(num(ctx.stateTransaction.get('finance.resourceBudgetContributionThisTurn'))||0):0;
    ctx.stateTransaction.set('finance.resourceBudgetContribution',budgetContribution+amounts.total);
    ctx.stateTransaction.set('finance.resourceBudgetContributionThisTurn',budgetThisTurn+amounts.total);
    var revenue=num(ctx.stateTransaction.get('finance.revenue')),taxRevenue=num(ctx.stateTransaction.get('finance.taxRevenue')),
      available=num(ctx.stateTransaction.get('finance.available')),reserves=num(ctx.stateTransaction.get('finance.reserves'));
    ctx.stateTransaction.set('finance.revenue',(revenue===null?0:revenue)+amounts.total);
    ctx.stateTransaction.set('finance.taxRevenue',(taxRevenue===null?0:taxRevenue)+amounts.total);
    if(available!==null)ctx.stateTransaction.set('finance.available',available+amounts.total);
    else if(reserves!==null)ctx.stateTransaction.set('finance.reserves',reserves+amounts.total);
    return{accepted:true,added:prepared.length,duplicates:duplicates,total:amounts.total};
  }

  function extractionFiscalPendingHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},r=clone(p.record||p),c=canonical(ctx.countryId);
    if(!r.batchId||!r.resourceId||num(r.quantity)===null||num(r.quantity)<=0)return{accepted:false,reason:'EXTRACTION_FISCAL_RECORD_INVALID'};
    var ledgerSnapshot=ctx.stateTransaction.get('finance.resourceExtractionFiscalLedger');
    var ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[];
    var prior=ledger.find(function(x){return String(x.batchId||'')===String(r.batchId||'');});
    if(prior)return{accepted:true,duplicate:true,countryId:c,batchId:r.batchId,status:prior.status};
    r.countryId=c;r.turn=turn();r.status='PENDING_MARKET_VALUATION';r.cashPosted=false;r.valuationComplete=false;
    r.sourceAuthority=r.sourceAuthority||r.quantityAuthority||'UNOBSERVED';
    ledger.push(r);while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    ctx.stateTransaction.set('finance.resourceExtractionFiscalLedger',ledger);
    return{accepted:true,countryId:c,batchId:r.batchId,status:r.status};
  }

  function extractionFiscalValuedHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},r=clone(p.record||p),batchId=String(r.batchId||'').trim(),c=canonical(ctx.countryId);
    if(!batchId)return{accepted:false,reason:'EXTRACTION_FISCAL_BATCH_ID_REQUIRED'};
    var ledgerSnapshot=ctx.stateTransaction.get('finance.resourceExtractionFiscalLedger');
    var ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[];
    var index=ledger.findIndex(function(x){return String(x.batchId||'')===batchId;});
    if(index<0)return{accepted:false,reason:'EXTRACTION_FISCAL_PENDING_RECORD_NOT_FOUND',batchId};
    if(ledger[index].valuationComplete)return{accepted:true,duplicate:true,batchId,status:ledger[index].status};
    ledger[index]=Object.assign({},ledger[index],r,{countryId:c,batchId,valuationComplete:true,valuationTurn:turn()});
    ctx.stateTransaction.set('finance.resourceExtractionFiscalLedger',ledger);
    return{accepted:true,batchId,status:ledger[index].status,cashPosted:!!ledger[index].cashPosted};
  }

  function extractionFiscalPendingBatchHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},records=Array.isArray(p.records)?p.records:[],c=canonical(ctx.countryId);
    if(!records.length)return{accepted:true,countryId:c,added:0,duplicates:0};
    var ledgerSnapshot=ctx.stateTransaction.get('finance.resourceExtractionFiscalLedger');
    var ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[],batchIds=new Set();
    ledger.forEach(function(row){var id=String(row&&row.batchId||'');if(id)batchIds.add(id);});
    var prepared=[],invalid=[];
    records.forEach(function(source,index){
      var r=clone(source||{}),batchId=String(r.batchId||'');
      if(!batchId.trim()||!r.resourceId||num(r.quantity)===null||num(r.quantity)<=0){
        invalid.push({index:index,batchId:batchId,reason:'EXTRACTION_FISCAL_RECORD_INVALID'});
        return;
      }
      if(batchIds.has(batchId))return;
      batchIds.add(batchId);
      r.countryId=c;r.turn=turn();r.status='PENDING_MARKET_VALUATION';
      r.cashPosted=false;r.valuationComplete=false;
      r.sourceAuthority=r.sourceAuthority||r.quantityAuthority||'UNOBSERVED';
      prepared.push(r);
    });
    if(invalid.length)return{accepted:false,reason:'EXTRACTION_FISCAL_BATCH_RECORD_INVALID',invalid};
    prepared.forEach(function(row){ledger.push(row);});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    if(prepared.length)ctx.stateTransaction.set('finance.resourceExtractionFiscalLedger',ledger);
    return{accepted:true,countryId:c,added:prepared.length,duplicates:records.length-prepared.length};
  }
  function extractionFiscalValuedBatchHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},records=Array.isArray(p.records)?p.records:[],c=canonical(ctx.countryId);
    if(!records.length)return{accepted:true,countryId:c,updated:0,duplicates:0};
    var ledgerSnapshot=ctx.stateTransaction.get('finance.resourceExtractionFiscalLedger');
    var ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[],indexByBatchId=new Map();
    for(var i=0;i<ledger.length;i++){
      var existingId=String(ledger[i]&&ledger[i].batchId||'');
      if(existingId&&!indexByBatchId.has(existingId))indexByBatchId.set(existingId,i);
    }
    var plans=[],seen=new Set(),duplicates=0,missing=[];
    records.forEach(function(source,index){
      var record=clone(source||{}),batchId=String(record.batchId||'').trim();
      if(!batchId){missing.push({index:index,reason:'EXTRACTION_FISCAL_BATCH_ID_REQUIRED'});return;}
      if(seen.has(batchId)){duplicates++;return;}
      seen.add(batchId);
      var ledgerIndex=indexByBatchId.get(batchId);
      if(ledgerIndex===undefined){missing.push({index:index,batchId:batchId,reason:'EXTRACTION_FISCAL_PENDING_RECORD_NOT_FOUND'});return;}
      if(ledger[ledgerIndex].valuationComplete){duplicates++;return;}
      plans.push({index:ledgerIndex,batchId:batchId,record:record});
    });
    if(missing.length)return{accepted:false,reason:'EXTRACTION_FISCAL_BATCH_UPDATE_NOT_APPLIED',missing};
    var currentTurn=turn();
    plans.forEach(function(plan){
      ledger[plan.index]=Object.assign({},ledger[plan.index],plan.record,{
        countryId:c,batchId:plan.batchId,valuationComplete:true,valuationTurn:currentTurn
      });
    });
    if(plans.length)ctx.stateTransaction.set('finance.resourceExtractionFiscalLedger',ledger);
    return{accepted:true,countryId:c,updated:plans.length,duplicates:duplicates};
  }

  function recordDomesticSaleHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},sale=clone(p.sale||p),salesSnapshot=ctx.stateTransaction.get('trade.domesticSales'),
      rows=Array.isArray(salesSnapshot)?salesSnapshot:[];
    var saleId=String(sale.saleId||'').trim();
    if(!saleId)return{accepted:false,reason:'DOMESTIC_SALE_ID_REQUIRED'};
    var existing=rows.find(function(row){return String(row&&row.sale&&row.sale.saleId||'')===saleId;});
    if(existing){
      if(JSON.stringify(existing.sale)!==JSON.stringify(sale))return{accepted:false,reason:'DOMESTIC_SALE_IDEMPOTENCY_COLLISION'};
      return{accepted:true,duplicate:true,noStateChangeAccepted:true,saleId:saleId};
    }
    rows.push({sale:sale,turn:turn(),status:sale.status||'SETTLED'});while(rows.length>(num(rules().runtime.maxLedgerEntries)||2048))rows.shift();ctx.stateTransaction.set('trade.domesticSales',rows);return{accepted:true,saleId:saleId};
  }
  function publishOffersHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},incoming=Array.isArray(p.offers)?p.offers:[],existing=ctx.stateTransaction.get('trade.offerBook'),rows=[];
    // get() already returns a detached snapshot and set() copies the completed rows.
    // Re-cloning either side here used to copy every offer twice per daily publication.
    if(Array.isArray(existing))rows=existing;
    else if(existing&&typeof existing==='object')Object.keys(existing).forEach(function(rid){var v=existing[rid];if(Array.isArray(v))v.forEach(function(x){rows.push(Object.assign({},x,{resourceId:x.resourceId||rid}));});else if(v&&typeof v==='object')rows.push(Object.assign({},v,{resourceId:v.resourceId||rid}));});
    rows=rows.filter(function(x){return x&&x.source!=='OMEGA_RESOURCE_ECON_AUTO_OFFER';});incoming.forEach(function(x){rows.push(x);});while(rows.length>(num(rules().runtime.maxLedgerEntries)||2048))rows.shift();
    ctx.stateTransaction.set('trade.offerBook',rows);return{accepted:true,offerCount:incoming.length};
  }
  function financeClearHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},a=num(p.amount),settlementId=String(p.settlementId||'').trim(),companyId=String(p.companyId||'').trim();
    if(a===null||a<0)return{accepted:false,reason:'TRADE_CLEAR_AMOUNT_INVALID'};
    if(!settlementId||!companyId)return{accepted:false,reason:'TRADE_CLEAR_SETTLEMENT_AND_COMPANY_REQUIRED'};
    var clearingSnapshot=ctx.stateTransaction.get('finance.resourceSettlementClearing'),
      l=Array.isArray(clearingSnapshot)?clearingSnapshot:[];
    var prior=l.find(function(row){return String(row&&row.settlementId||'')===settlementId;});
    if(prior){
      if(Math.abs((num(prior.amount)||0)-a)>1e-9||String(prior.companyId||'')!==companyId)
        return{accepted:false,reason:'TRADE_CLEAR_SETTLEMENT_IDEMPOTENCY_COLLISION'};
      return{accepted:true,duplicate:true,noStateChangeAccepted:true,amount:0,settlementId:settlementId};
    }
    var av=num(ctx.stateTransaction.get('finance.available')),res=num(ctx.stateTransaction.get('finance.reserves')),base=av!==null?av:res;
    if(base===null||base<a)return{accepted:false,reason:'TRADE_CLEAR_LIQUIDITY_UNAVAILABLE'};
    if(av!==null)ctx.stateTransaction.set('finance.available',av-a);else ctx.stateTransaction.set('finance.reserves',res-a);
    l.push({type:'TRADE_CLEAR_TO_COMPANY',amount:a,settlementId:settlementId,companyId:companyId,turn:turn()});while(l.length>(num(rules().runtime.maxLedgerEntries)||2048))l.shift();
    ctx.stateTransaction.set('finance.resourceSettlementClearing',l);return{accepted:true,amount:a,settlementId:settlementId};
  }

  function fiscalFor(gross,direction,companyId){
    var r=rules().fiscal;
    var royalty=gross*(num(r.royaltyRate)||0),resourceTax=gross*(num(r.resourceTaxRate)||0),
      exportDuty=String(direction||'').toUpperCase()==='EXPORT'?gross*(num(r.exportDutyRate)||0):0,other=gross*(num(r.otherReceiptRate)||0);
    // Corporate income tax is assessed at the company financial-period close on recorded positive net cash-basis profit.
    // It must never be charged on gross mineral receipts here as well.
    var corporate=0;
    return{gross:gross,royalty:royalty,resourceTax:resourceTax,corporateTax:corporate,exportDuty:exportDuty,other:other,
      total:royalty+resourceTax+corporate+exportDuty+other,policySource:'resource_economy_rules.json',
      corporateTaxTreatment:'NET_CASH_BASIS_COMPANY_PERIOD_CLOSE'};
  }

  function settleDomestic(c,rid,q,consumed,buyer,facility,tx){
    var pm=read(c,'trade.marketPrice')||{},price=num(pm[rid]);
    if(price===null){
      var priceKey=Object.keys(pm).find(function(key){return tok(key)===tok(rid);});
      if(priceKey!==undefined)price=num(pm[priceKey]);
    }
    if(price===null&&g.OmegaGlobalMarket&&typeof g.OmegaGlobalMarket.localPrice==='function'){try{price=num(g.OmegaGlobalMarket.localPrice(c,rid));}catch(_){}}
    var consumedRows=(Array.isArray(consumed)?consumed:[]).filter(function(x){return x&&num(x.quantity)>0;});
    var suppliers={},unattributedQuantity=0,attributedQuantity=0;
    consumedRows.forEach(function(x){
      var owner=String(x.ownerCompanyId||'').trim(),ownerStatus=String(x.ownerAttributionStatus||'').toUpperCase(),quantity=num(x.quantity)||0;
      var ownerRoleKnown=owner&&owner!=='UNKNOWN_SOURCE'&&
        ownerStatus!=='LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED'&&ownerStatus!=='UNASSIGNED';
      if(ownerRoleKnown){suppliers[owner]=(suppliers[owner]||0)+quantity;attributedQuantity+=quantity;}
      else unattributedQuantity+=quantity;
    });
    var totalSource=Object.keys(suppliers).reduce(function(sum,key){return sum+suppliers[key];},0);
    var ownershipResolved=consumedRows.length>0&&Object.keys(suppliers).length>0&&
      unattributedQuantity<=1e-6&&Math.abs(attributedQuantity-q)<=1e-5&&Math.abs(totalSource-q)<=1e-5;
    var batchTransfers=consumedRows.map(function(x){
      var roots=[...new Set([...(Array.isArray(x.sourceBatchIds)?x.sourceBatchIds:[]),x.batchId].filter(Boolean).map(String))];
      return{sourceBatchId:x.batchId||null,sourceBatchIds:roots,siteId:x.siteId||x.sourceSiteId||x.siteReferenceKey||null,
        siteReferenceKey:x.siteReferenceKey||null,occurrenceKey:x.occurrenceKey||null,resourceId:rid,quantity:num(x.quantity)||0,
        unit:x.unit||null,stage:x.stage||'UNOBSERVED',warehouseId:x.warehouseId||null,sourceCountryId:canonical(c),destinationCountryId:canonical(c),
        ownerCompanyId:x.ownerCompanyId||null,operatorCompanyId:x.operatorCompanyId||null,
        ownerAttributionStatus:x.ownerAttributionStatus|| (x.ownerCompanyId?'OWNER_ROLE_UNCLASSIFIED_BY_LEGACY_RECORD':'OWNER_NOT_RECORDED'),
        provenance:clone(x.provenance||{sourceAuthority:'UNOBSERVED'})};
    });
    var sourceBatchIds=[...new Set(batchTransfers.flatMap(function(x){return [...(x.sourceBatchIds||[]),x.sourceBatchId].filter(Boolean).map(String);}))];
    var sale={saleId:'DOM-'+turn()+'-'+canonical(c)+'-'+tok(rid)+'-'+facility+'-'+tx,transactionId:tx,facilityId:facility,countryId:canonical(c),sellerCountryId:canonical(c),
      resourceId:rid,quantity:q,buyerCompanyId:buyer,supplierAllocations:clone(suppliers),direction:'DOMESTIC',simulationTurn:turn(),
      batchTransfers:batchTransfers,sourceBatchIds:sourceBatchIds};
    if(price===null||price<=0){
      sale.status='PHYSICAL_TRANSFER_COMPLETED';sale.paymentStatus='UNOBSERVED';sale.valuationStatus='UNOBSERVED_MARKET_PRICE';
      dispatch('trade','OMEGA_RESOURCE_ECON_RECORD_DOMESTIC_SALE',c,{sale:sale,correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('DOMESTIC_SALE',sale.saleId)});
      return sale;
    }
    sale.unitPrice=price;sale.totalValue=q*price;
    if(!ownershipResolved){
      sale.status='PHYSICAL_TRANSFER_COMPLETED';
      sale.paymentStatus='UNOBSERVED_OWNER_ALLOCATION';
      sale.valuationStatus='OBSERVED_RUNTIME_MARKET_PRICE_OWNER_UNRESOLVED';
      sale.ownerAllocationStatus='UNRESOLVED';
      sale.unattributedQuantity=unattributedQuantity||q;
      dispatch('trade','OMEGA_RESOURCE_ECON_RECORD_DOMESTIC_SALE',c,{sale:sale,correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('DOMESTIC_SALE',sale.saleId)});
      return sale;
    }
    sale.status='SETTLED';sale.paymentStatus='SETTLED';sale.valuationStatus='OBSERVED_RUNTIME_MARKET_PRICE';
    sale.ownerAllocationStatus='RECONCILED';
    Object.keys(suppliers).forEach(function(companyId){
      var gross=sale.totalValue*(suppliers[companyId]/totalSource);
      dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:companyId,amount:gross,direction:'CREDIT',grossRevenue:gross,supplierRevenue:gross,category:'DOMESTIC_SUPPLY',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','DOMESTIC',sale.saleId,companyId,'CREDIT','DOMESTIC_SUPPLY')});
      var f=fiscalFor(gross,'DOMESTIC',companyId);
      if(f.total>0)dispatch('finance','OMEGA_RESOURCE_ECON_FISCAL_RECEIPT',c,{receipt:Object.assign({},f,{saleId:sale.saleId,resourceId:rid,companyId:companyId,direction:'DOMESTIC'}),correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('FISCAL_RECEIPT','DOMESTIC',sale.saleId,companyId)});
      var w=gross*(num(rules().operatingAllocation.workerIncomeRate)||0),t=gross*(num(rules().operatingAllocation.transportRevenueRate)||0);
      if(w>0){dispatch('economy','OMEGA_RESOURCE_ECON_WORKER_FLOW',c,{amount:w,saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('WORKER_FLOW','DOMESTIC',sale.saleId,companyId)});dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:companyId,amount:w,direction:'DEBIT',category:'WORKER_INCOME',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','DOMESTIC',sale.saleId,companyId,'DEBIT','WORKER_INCOME')});}
      if(t>0){dispatch('transport','OMEGA_RESOURCE_ECON_TRANSPORT_REVENUE',c,{amount:t,saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('TRANSPORT_FLOW','DOMESTIC',sale.saleId,companyId)});dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:companyId,amount:t,direction:'DEBIT',category:'TRANSPORT',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','DOMESTIC',sale.saleId,companyId,'DEBIT','TRANSPORT')});}
    });
    if(buyer)dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:buyer,amount:sale.totalValue,direction:'DEBIT',category:'FACTORY_INPUT_PURCHASE',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','DOMESTIC',sale.saleId,buyer,'DEBIT','FACTORY_INPUT_PURCHASE')});
    dispatch('economy','OMEGA_RESOURCE_ECON_SUPPLIER_FLOW',c,{amount:sale.totalValue,saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('SUPPLIER_FLOW','DOMESTIC',sale.saleId)});
    dispatch('trade','OMEGA_RESOURCE_ECON_RECORD_DOMESTIC_SALE',c,{sale:sale,correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('DOMESTIC_SALE',sale.saleId)});
    emit('OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',c,sale,'trade');
    return sale;
  }

  function recipe(asset){
    var ins={},outs={};
    function norm(v,target){if(!v)return;if(Array.isArray(v))v.forEach(function(x){if(!x)return;var rid=x.resourceId||x.resource||x.materialId||x.id,q=num(x.coefficient!=null?x.coefficient:(x.quantity!=null?x.quantity:(x.amount!=null?x.amount:x.ratio)));if(rid&&q!==null&&q>0)target[String(rid)]=q;});else if(typeof v==='object')Object.keys(v).forEach(function(rid){var x=v[rid],q=num(x&&typeof x==='object'?(x.coefficient!=null?x.coefficient:(x.quantity!=null?x.quantity:(x.amount!=null?x.amount:x.ratio))):x);if(q!==null&&q>0)target[rid]=q;});}
    norm(asset.inputCoefficients||asset.inputs||asset.inputProfile,ins);norm(asset.outputProfile||asset.outputs||asset.outputCoefficients,outs);
    if(!Object.keys(ins).length){var inId=asset.inputResourceId||asset.inputResource||asset.feedstockResourceId||asset.feedstock;if(inId)ins[String(inId)]=1;}
    if(!Object.keys(outs).length){var outId=asset.outputResourceId||asset.outputResource||asset.productResourceId;if(outId)outs[String(outId)]=1;}
    if(!Object.keys(outs).length&&Object.keys(ins).length&&g.__OmegaResourceEconomyOntology){
      var first=Object.keys(ins)[0],row=g.__OmegaResourceEconomyOntology[tok(first)]||g.__OmegaResourceEconomyOntology[String(first).toUpperCase()]||g.__OmegaResourceEconomyOntology[first],list=row&&Array.isArray(row.refinedOutputs)?row.refinedOutputs:[],yf=num(asset.yieldFactor!=null?asset.yieldFactor:(asset.conversionYield!=null?asset.conversionYield:asset.processYield));
      if(list.length&&yf!==null&&yf>0){var share=yf/list.length;list.forEach(function(x){outs[String(x)]=share;});}
    }
    return{inputs:ins,outputs:outs};
  }
  function stage(asset){
    var s=tok(asset&&((asset.stage||asset.assetStage||asset.facilityStage||asset.facilityType||asset.type)||''));
    if(/processing|process|refin|benefici|smelt|mill|separat|concentrat|distill|cracker/.test(s))return'PROCESSING';
    if(/factory|manufact|plant|assembly|industrial|battery|petrochem|fertilizer|steel|wire|chemical/.test(s))return'FACTORY';
    return String(asset&&(asset.stage||asset.assetStage)||'').toUpperCase()||'UNKNOWN';
  }

  function* executeFactorySteps(c,options){
    options=options||{};
    var econ=bucket(c,'economy')||{},sourceAssets=Array.isArray(econ.productionAssets)?econ.productionAssets:[],
      inv=invObj(c),records=[],blocked=[],executed=[],assetRows=[],
      allowedIds=Array.isArray(options.factoryIds)?new Set(options.factoryIds.map(String)):null,
      maximumFactories=num(options.maxFactories);
    maximumFactories=maximumFactories===null?null:Math.max(0,Math.floor(maximumFactories));
    if(Array.isArray(options.factoryIndices)){
      options.factoryIndices.slice(0,maximumFactories===null?options.factoryIndices.length:maximumFactories).forEach(function(rawPosition){
        var position=Math.floor(num(rawPosition));
        if(Number.isInteger(position)&&position>=0&&position<sourceAssets.length&&sourceAssets[position])
          assetRows.push({asset:sourceAssets[position],position:position});
      });
    }else{
      for(var sourcePosition=0;sourcePosition<sourceAssets.length;sourcePosition++){
        var sourceAsset=sourceAssets[sourcePosition];
        var sourceId=String(sourceAsset.projectId||sourceAsset.assetId||sourceAsset.id||sourceAsset.siteId||('ASSET_'+sourcePosition));
        if(allowedIds&&!allowedIds.has(sourceId))continue;
        if(maximumFactories!==null&&assetRows.length>=maximumFactories)break;
        assetRows.push({asset:sourceAsset,position:sourcePosition});
      }
    }
    for(var index=0;index<assetRows.length;index++){
      var asset=assetRows[index].asset;
      var sourcePosition=assetRows[index].position;
      var fid=String(asset.projectId||asset.assetId||asset.id||asset.siteId||('ASSET_'+sourcePosition));
      var st=stage(asset),rc=recipe(asset),
        cap=num(asset.capacity!=null?asset.capacity:(asset.productionCapacity!=null?asset.productionCapacity:asset.throughput)),
        explicitOwner=String(asset.ownerCompanyId||asset.ownerId||'').trim(),
        ownerCompanyId=explicitOwner||'UNKNOWN_SOURCE',
        operatorCompanyId=String(asset.operatorCompanyId||asset.operatorId||asset.companyId||explicitOwner||'').trim()||null,
        ownerAttributionStatus=explicitOwner?'EXPLICIT_ASSET_OWNER':
          asset.companyId?'LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED':'UNASSIGNED',
        row={facilityId:fid,stage:st,status:'BLOCKED',capacityObserved:cap,
          companyId:assetCompany(c,asset),ownerCompanyId:ownerCompanyId,
          operatorCompanyId:operatorCompanyId,ownerAttributionStatus:ownerAttributionStatus,
          inputCoefficients:rc.inputs,outputProfile:rc.outputs};
      if(cap===null||cap<=0){row.reason='PRODUCTION_CAPACITY_UNAVAILABLE';blocked.push(row);records.push(row);yield;continue;}
      if(!Object.keys(rc.inputs).length){row.reason='INPUT_RECIPE_UNOBSERVED';blocked.push(row);records.push(row);yield;continue;}
      if(!Object.keys(rc.outputs).length){row.reason='OUTPUT_RECIPE_UNOBSERVED';blocked.push(row);records.push(row);yield;continue;}
      // NPC macro production follows each factory recipe's in-game cycle length.
      // The player economy path remains unchanged unless the caller explicitly opts in.
      var cycleDays=options.respectCycleDays===true?Math.max(1,num(asset.cycleDays)||1):1;
      var productionCapacity=cap/cycleDays;
      var scale=productionCapacity,available={};
      Object.keys(rc.inputs).forEach(function(rid){
        var key=Object.prototype.hasOwnProperty.call(inv,rid)?rid:Object.keys(inv).find(function(k){return tok(k)===tok(rid);});
        var amount=key==null?null:num(inv[key]);available[rid]=amount===null?0:amount;
        if(amount===null||amount<scale*rc.inputs[rid])scale=Math.min(scale,amount===null?0:amount/rc.inputs[rid]);
      });
      if(scale<=0){row.reason='INPUT_STOCK_UNAVAILABLE';row.inputsAvailable=available;blocked.push(row);records.push(row);yield;continue;}
      row.status='READY';row.plannedScale=scale;row.inputsAvailable=available;row.computedOutputs={};
      Object.keys(rc.outputs).forEach(function(rid){row.computedOutputs[rid]=scale*rc.outputs[rid];});
      records.push(row);
      yield;
    }

    for(var recordIndex=0;recordIndex<records.length;recordIndex++){
      var row=records[recordIndex];
      if(row.status!=='READY'){yield;continue;}
      var tx='IND-'+turn()+'-'+canonical(c)+'-'+row.facilityId+'-'+(executed.length+1);
      var inputs=Object.keys(row.inputCoefficients).map(function(rid){return{resourceId:rid,quantity:row.plannedScale*row.inputCoefficients[rid],purpose:row.stage==='FACTORY'?'FACTORY_INPUT':'PROCESSING_INPUT'};});
      var outputs=Object.keys(row.computedOutputs).map(function(rid){return{resourceId:rid,quantity:row.computedOutputs[rid],stage:row.stage==='PROCESSING'?'INTERMEDIATE':'FINISHED',unit:null};});
      var result=dispatch('resource','OMEGA_RESOURCE_ECON_APPLY_PRODUCTION',c,{
        transactionId:tx,facilityId:row.facilityId,companyId:row.companyId,
        ownerCompanyId:row.ownerCompanyId,operatorCompanyId:row.operatorCompanyId,
        ownerAttributionStatus:row.ownerAttributionStatus,
        inputs:inputs,outputs:outputs,
        provenance:{source:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',facilityId:row.facilityId,turn:turn(),
          ownerCompanyId:row.ownerCompanyId,operatorCompanyId:row.operatorCompanyId},
        correlationId:tx
      });
      if(!result||result.status!=='APPLIED'){
        row.status='BLOCKED';row.reason=result&&result.result&&result.result.reason||'PRODUCTION_TRANSACTION_FAILED';
        row.failureDetail=result&&result.result||result&&result.reason||null;blocked.push(row);yield;continue;
      }
      var consumed=result.result&&result.result.consumed||[],sourceBatchIds=[];
      consumed.forEach(function(item){(item.consumed||[]).forEach(function(x){if(x.batchId)sourceBatchIds.push(x.batchId);});});
      consumed.forEach(function(item){settleDomestic(c,item.resourceId,item.quantity,item.consumed,row.companyId,row.facilityId,tx);});
      var done={transactionId:tx,countryId:canonical(c),facilityId:row.facilityId,companyId:row.companyId,
        ownerCompanyId:row.ownerCompanyId||null,operatorCompanyId:row.operatorCompanyId||row.companyId||null,
        ownerAttributionStatus:row.ownerAttributionStatus||'NOT_RECORDED',
        stage:row.stage,inputQuantities:{},outputQuantities:clone(row.computedOutputs),
        sourceBatchIds:[...new Set(sourceBatchIds)],turn:turn(),status:'COMPLETED'};
      Object.keys(row.inputCoefficients).forEach(function(rid){done.inputQuantities[rid]=row.plannedScale*row.inputCoefficients[rid];});
      executed.push(done);
      emit(row.stage==='PROCESSING'?'OMEGA_RESOURCE_PROCESSING_COMPLETED':'OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED',c,done,'resource-economy');
      yield;
    }
    return{assets:assetRows.map(function(row){return row.asset;}),records:records,executed:executed,blocked:blocked};
  }
  function executeFactories(c,options){
    var iterator=executeFactorySteps(c,options),step;
    do{step=iterator.next();}while(!step.done);
    return step.value;
  }
  function yieldFactoryRuntimeToUi(){
    return new Promise(function(resolve){
      if(typeof g.setTimeout==='function')g.setTimeout(resolve,0);
      else Promise.resolve().then(resolve);
    });
  }
  async function executeFactoriesCooperatively(c){
    var iterator=executeFactorySteps(c),nav=g.navigator||{},ua=String(nav.userAgent||''),
      constrained=/Android|Mobile|iPhone|iPad/i.test(ua)||Number(nav.deviceMemory||8)<=4||Number(nav.hardwareConcurrency||8)<=4,
      sliceItems=constrained?3:8,work=0,sliceStartedAt=Date.now(),step;
    while(true){
      step=iterator.next();
      if(step.done)return step.value;
      work++;
      if(work>=sliceItems||Date.now()-sliceStartedAt>=8){
        work=0;
        await yieldFactoryRuntimeToUi();
        sliceStartedAt=Date.now();
      }
    }
  }
  function baseReferencePrice(rid){
    var engine=g.ResourceMinistryEngine||g.OmegaResourceMinistryEngine||g.Omega&&g.Omega.ResourceMinistryEngine;
    var rows=Array.isArray(engine?.resourceTypes)?engine.resourceTypes:[];
    var row=rows.find(function(x){return tok(x?.id||x?.resourceId||x?.key)===tok(rid);});
    var p=num(row?.basePrice??row?.marketPrice??row?.referencePrice);
    return p!==null&&p>0?p:null;
  }
  function isNonTradableWasteOrLoss(rid){
    var key=tok(rid);
    if(!key)return true;
    var lifecycle=g.__OmegaByProductLifecycleCache||g.OmegaResourceIndustrialNetwork?.getByProductLifecycle?.(rid);
    if(lifecycle&&typeof lifecycle==='object'){
      var entry=lifecycle.entries?lifecycle.entries[key]:lifecycle;
      if(entry&&entry.tradable===false)return true;
      if(entry&&entry.tradable===true)return false;
    }
    return new Set([
      'ore_tailings','tailings','mill_tailings','quarry_loss','loss','processing_dust','waste_heat',
      'stack_loss','furnace_offgas','flue_dust_loss','unrecovered_gangue'
    ]).has(key);
  }
  function resolvePriceWithProvenance(c,rid,prices,marketContext){
    var pm=marketContext?marketContext.marketPrices:(prices&&typeof prices==='object'?prices:(read(c,'trade.marketPrice')||{}));
    var direct=num(pm[rid]);
    if(direct===null){
      var priceKey=marketContext?marketContext.marketPriceKeys.get(tok(rid)):Object.keys(pm).find(function(k){return tok(k)===tok(rid);});
      if(priceKey!==undefined)direct=num(pm[priceKey]);
    }
    if(direct!==null&&direct>0){
      var priceMeta=marketContext?marketContext.marketPriceMeta:(read(c,'trade.marketPriceMeta')||{}),
        metaKey=marketContext?marketContext.marketPriceMetaKeys.get(tok(rid)):Object.keys(priceMeta).find(function(k){return tok(k)===tok(rid);}),
        metaRow=metaKey?priceMeta[metaKey]:null,
        metaAuthority=String(metaRow&&metaRow.authority||'COUNTRY_MARKET_PRICE').toUpperCase(),
        referenceOnly=metaAuthority==='GLOBAL_MARKET_REFERENCE_PRICE'||
          String(metaRow&&metaRow.priceProvenance||'').toUpperCase()==='REFERENCE'||
          metaRow&&metaRow.executablePrice===false;
      return{price:direct,authority:metaAuthority,priceProvenance:referenceOnly?'REFERENCE':(metaAuthority==='PLAYER_AUTHORIZED_SELLER_ASK'?'PLAYER_AUTHORIZED':'OBSERVED'),
        isSimulatedPrice:false,isReferencePrice:referenceOnly,executablePrice:!referenceOnly,basisResourceId:rid};
    }
    if(g.OmegaGlobalMarket){
      if(typeof g.OmegaGlobalMarket.executableLocalPrice==='function'){
        try{
          var execPrice=num(g.OmegaGlobalMarket.executableLocalPrice(c,rid));
          if(execPrice!==null&&execPrice>0){
            return{price:execPrice,authority:'GLOBAL_MARKET_QUOTE',priceProvenance:'OBSERVED',
              isSimulatedPrice:false,isReferencePrice:false,executablePrice:true,basisResourceId:rid};
          }
        }catch(_){}
      }
      if(typeof g.OmegaGlobalMarket.bestCrossBorderBid==='function'&&
         typeof g.OmegaGlobalMarket.localPriceFromUsd==='function'){
        try{
          var crossBorderBid=g.OmegaGlobalMarket.bestCrossBorderBid(c,rid);
          var bidLocalPrice=crossBorderBid?num(g.OmegaGlobalMarket.localPriceFromUsd(c,crossBorderBid.priceUsd)):null;
          if(crossBorderBid&&bidLocalPrice!==null&&bidLocalPrice>0){
            return{price:bidLocalPrice,authority:'OBSERVED_CROSS_BORDER_BUYER_BID',
              priceProvenance:'OBSERVED',isSimulatedPrice:false,isReferencePrice:false,executablePrice:true,
              basisResourceId:rid,buyerCountryId:crossBorderBid.countryId,buyerRequestId:crossBorderBid.requestId,
              priceSource:'CROSS_BORDER_BUYER_BID'};
          }
        }catch(_){}
      }
      if(typeof g.OmegaGlobalMarket.localPrice==='function'){
        try{
          var quote=typeof g.OmegaGlobalMarket.quote==='function'?g.OmegaGlobalMarket.quote(rid):null;
          var localP=num(g.OmegaGlobalMarket.localPrice(c,rid));
          if(localP!==null&&localP>0){
            var cleared=quote&&String(quote.status||'').toUpperCase()==='CLEARED'&&num(quote.clearingPriceUsd)>0;
            return{price:localP,authority:cleared?'GLOBAL_MARKET_QUOTE':'GLOBAL_MARKET_REFERENCE_PRICE',
              priceProvenance:cleared?'OBSERVED':'REFERENCE',
              isSimulatedPrice:false,isReferencePrice:!cleared,executablePrice:!!cleared,basisResourceId:rid};
          }
        }catch(_){}
      }
    }
    direct=baseReferencePrice(rid);
    if(direct!==null){
      return{price:direct,authority:'RESOURCE_REFERENCE_PRICE',priceProvenance:'REFERENCE',
        isSimulatedPrice:false,isReferencePrice:true,executablePrice:false,basisResourceId:rid};
    }
    var rs=marketContext?marketContext.resourceState:(bucket(c,'resource')||{}),
      batchRows=marketContext?(marketContext.batchesByResource.get(tok(rid))||[]):(Array.isArray(rs.batches)?rs.batches:[]),
      outputs=batchRows.filter(function(b){
        return tok(b?.resourceId||b?.materialIdentity)===tok(rid)&&['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(String(b?.stage||'').toUpperCase());
      });
    for(var i=outputs.length-1;i>=0;i--){
      var batch=outputs[i],roots=Array.isArray(batch.sourceBatchIds)?batch.sourceBatchIds:[];
      var source=roots.map(function(id){return marketContext?marketContext.batchById.get(String(id)):
        batchRows.find(function(b){return String(b?.batchId||'')===String(id);});}).find(Boolean);
      if(!source)continue;
      var sourcePrice=num(pm[source.resourceId]);
      if(sourcePrice===null&&g.OmegaGlobalMarket&&typeof g.OmegaGlobalMarket.localPrice==='function'){try{sourcePrice=num(g.OmegaGlobalMarket.localPrice(c,source.resourceId));}catch(_){}}
      if(sourcePrice===null)sourcePrice=baseReferencePrice(source.resourceId);
      if(sourcePrice===null||sourcePrice<=0)continue;
      var processId=String(batch.processId||'');
      var run=marketContext?marketContext.eventsByTransaction.get(processId):
        (rs.industrialNetwork?.events||[]).find(function(e){return String(e?.transactionId||'')===processId;});
      var yields=run?.outputQuantities||run?.outputs||run?.recipe?.outputs||{},ratios=Object.entries(yields).filter(function(x){return num(x[1])>0;}).sort(function(a,b){return num(b[1])-num(a[1]);});
      var ratio=num(yields[rid]);
      if(ratio===null||ratio<=0)ratio=0.1;
      var primary=ratios.length?tok(ratios[0][0]):tok(rid);
      var price=primary===tok(rid)?sourcePrice/Math.max(0.05,ratio):sourcePrice*Math.max(0.01,ratio)*0.05;
      if(price>0){
        return{price:price,authority:'SIMULATED_FROM_SOURCE_COMMODITY',priceProvenance:'SIMULATED',
          isSimulatedPrice:true,isReferencePrice:false,executablePrice:false,basisResourceId:source.resourceId};
      }
    }
    var hash=0;for(var h=0;h<String(rid).length;h++)hash=(hash*31+String(rid).charCodeAt(h))>>>0;
    return{price:5+(hash%46),authority:'SIMULATED_FALLBACK',priceProvenance:'SIMULATED',
      isSimulatedPrice:true,isReferencePrice:false,executablePrice:false,basisResourceId:null};
  }
  function simulatedOfferPrice(c,rid,prices){
    return resolvePriceWithProvenance(c,rid,prices);
  }
  function matchingStockKey(obj,rid){
    if(!obj||typeof obj!=='object')return null;
    if(Object.prototype.hasOwnProperty.call(obj,rid))return rid;
    return Object.keys(obj).find(function(k){return tok(k)===tok(rid);})||null;
  }
  function indexMarketObjectKeys(value){
    var index=new Map();
    Object.keys(value&&typeof value==='object'?value:{}).forEach(function(key){
      var resourceKey=tok(key);
      if(!index.has(resourceKey))index.set(resourceKey,key);
    });
    return index;
  }
  function marketIndexedKey(value,rid,index){
    if(value&&Object.prototype.hasOwnProperty.call(value,rid))return rid;
    return index&&index.has(tok(rid))?index.get(tok(rid)):matchingStockKey(value,rid);
  }
  function buildMarketOfferContext(resourceState,marketPrices,marketPriceMeta,countryId){
    var rs=resourceState||{},network=rs.industrialNetwork||{},
      batches=Array.isArray(rs.batches)?rs.batches:[],
      flowRows=Array.isArray(network.siteFlowLedger)?network.siteFlowLedger:[],
      shipments=Array.isArray(network.shipments)?network.shipments:[],
      events=Array.isArray(network.events)?network.events:[],
      batchesByResource=new Map(),batchById=new Map(),
      firstFlowByBatch=new Map(),firstSiteFlowByBatch=new Map(),
      inTransitReservationsByResource=new Map(),reservationsByResource=new Map(),
      eventsByTransaction=new Map(),logisticsIndex=logisticsIndexForCountry(countryId,network),
      consumptionMaps=consumptionLedgerMaps(network,countryId,batches),
      rawBook=rs.warehouse?.availableByResource||{},
      processedBook=rs.processedWarehouse?.availableByResource||{};
    // Preserve source order for FIFO allocation and the original first-match lineage rules.
    batches.forEach(function(row){
      if(!row)return;
      var resourceKey=tok(row.resourceId||row.materialIdentity),batchId=String(row.batchId||'');
      if(!batchesByResource.has(resourceKey))batchesByResource.set(resourceKey,[]);
      batchesByResource.get(resourceKey).push(row);
      if(!batchById.has(batchId))batchById.set(batchId,row);
    });
    if(logisticsIndex){
      batchesByResource.forEach(function(rows,resourceKey){
        rows.forEach(function(row){
          var batchId=String(row&&row.batchId||'');
          if(!batchId)return;
          var flowPositions=indexedPositions(logisticsIndex.siteFlowPositionsByBatchId,batchId);
          if(flowPositions.length){
            var first=flowRows[flowPositions[0]];
            if(first&&!firstFlowByBatch.has(batchId))firstFlowByBatch.set(batchId,first);
            if(!firstSiteFlowByBatch.has(batchId)){
              for(var fp=0;fp<flowPositions.length;fp++){
                var candidate=flowRows[flowPositions[fp]];
                if(candidate&&(candidate.siteId||candidate.siteReferenceKey||candidate.occurrenceKey)){
                  firstSiteFlowByBatch.set(batchId,candidate);break;
                }
              }
            }
          }
        });
        var shipmentPositions=indexedPositions(logisticsIndex.shipmentPositionsByResourceId,resourceKey);
        for(var sp=0;sp<shipmentPositions.length;sp++){
          var shipment=shipments[shipmentPositions[sp]];
          if(!shipment||!String(shipment.resourceId||'').trim()||
             String(shipment.status||'').toUpperCase()!=='IN_TRANSIT'||!shipment.batchId)continue;
          var batchId=String(shipment.batchId);
          if(!inTransitReservationsByResource.has(resourceKey))
            inTransitReservationsByResource.set(resourceKey,new Map());
          var reservations=inTransitReservationsByResource.get(resourceKey);
          reservations.set(batchId,(reservations.get(batchId)||0)+Math.max(0,num(shipment.quantity)||0));
        }
      });
    }else{
      flowRows.forEach(function(flow){
        if(!flow)return;
        var batchId=String(flow.batchId||'');
        if(!firstFlowByBatch.has(batchId))firstFlowByBatch.set(batchId,flow);
        if((flow.siteId||flow.siteReferenceKey||flow.occurrenceKey)&&!firstSiteFlowByBatch.has(batchId))
          firstSiteFlowByBatch.set(batchId,flow);
      });
      shipments.forEach(function(shipment){
        if(!shipment||!String(shipment.resourceId||'').trim()||
           String(shipment.status||'').toUpperCase()!=='IN_TRANSIT'||!shipment.batchId)return;
        var resourceKey=tok(shipment.resourceId),batchId=String(shipment.batchId);
        if(!inTransitReservationsByResource.has(resourceKey))
          inTransitReservationsByResource.set(resourceKey,new Map());
        var reservations=inTransitReservationsByResource.get(resourceKey);
        reservations.set(batchId,(reservations.get(batchId)||0)+Math.max(0,num(shipment.quantity)||0));
      });
    }
    batchesByResource.forEach(function(rows,resourceKey){
      var reserved=new Map();
      rows.forEach(function(row){
        var batchId=String(row&&row.batchId||'');
        if(batchId&&!reserved.has(batchId)&&Object.prototype.hasOwnProperty.call(consumptionMaps.reservedByBatch,batchId))
          reserved.set(batchId,Math.max(0,num(consumptionMaps.reservedByBatch[batchId])||0));
      });
      var inTransit=inTransitReservationsByResource.get(resourceKey);
      if(inTransit)inTransit.forEach(function(quantity,batchId){
        reserved.set(batchId,(reserved.get(batchId)||0)+quantity);
      });
      reservationsByResource.set(resourceKey,reserved);
    });
    events.forEach(function(event){
      if(!event)return;
      var transactionId=String(event.transactionId||'');
      if(!eventsByTransaction.has(transactionId))eventsByTransaction.set(transactionId,event);
    });
    return{resourceState:rs,network,batches,
      lots:rs.inventoryLots&&typeof rs.inventoryLots==='object'?rs.inventoryLots:{},
      batchesByResource,batchById,firstFlowByBatch,firstSiteFlowByBatch,
      consumptionMaps,reservationsByResource,eventsByTransaction,
      inventoryKeys:indexMarketObjectKeys(rs.inventory),
      rawWarehouseKeys:indexMarketObjectKeys(rawBook),
      processedWarehouseKeys:indexMarketObjectKeys(processedBook),
      marketPrices:marketPrices&&typeof marketPrices==='object'?marketPrices:{},
      marketPriceKeys:indexMarketObjectKeys(marketPrices),
      marketPriceMeta:marketPriceMeta&&typeof marketPriceMeta==='object'?marketPriceMeta:{},
      marketPriceMetaKeys:indexMarketObjectKeys(marketPriceMeta)};
  }
  function marketFreeQuantity(c,rid,aggregate,marketContext){
    var rs=marketContext?marketContext.resourceState:(bucket(c,'resource')||{}),
      raw=rs.warehouse||{},processed=rs.processedWarehouse||{},
      rawBook=raw.availableByResource||{},procBook=processed.availableByResource||{},
      rawKey=marketContext?marketIndexedKey(rawBook,rid,marketContext.rawWarehouseKeys):matchingStockKey(rawBook,rid),
      procKey=marketContext?marketIndexedKey(procBook,rid,marketContext.processedWarehouseKeys):matchingStockKey(procBook,rid);
    var aggNum=num(aggregate);
    if(aggNum===null){
      var inv=rs.inventory||{},invKey=marketContext?marketIndexedKey(inv,rid,marketContext.inventoryKeys):matchingStockKey(inv,rid);
      aggNum=invKey!==null?num(inv[invKey]):null;
    }
    if(rawKey===null&&procKey===null){
      // Aggregate-only legacy stock without authoritative warehouses remains visible for compatibility.
      // If a country warehouse contract exists, never offer stock that has no physical warehouse balance.
      return raw.warehouseId||processed.warehouseId?0:Math.max(0,aggNum||0);
    }
    var rawAvailable=rawKey===null?0:Math.max(0,num(rawBook[rawKey])||0),
      procAvailable=procKey===null?0:Math.max(0,num(procBook[procKey])||0),
      rawReserved=rawKey===null?0:Math.max(0,num(raw.reservedByResource?.[rawKey]??raw.reservedByResource?.[rid])||0),
      procReserved=procKey===null?0:Math.max(0,num(processed.reservedByResource?.[procKey]??processed.reservedByResource?.[rid])||0);
    var maps=marketContext?marketContext.consumptionMaps:consumptionLedgerMaps(rs.industrialNetwork||{},c,Array.isArray(rs.batches)?rs.batches:[]),
      batchesRows=marketContext?(marketContext.batchesByResource.get(tok(rid))||[]):(Array.isArray(rs.batches)?rs.batches:[]);
    var batchHeld=0;
    batchesRows.forEach(function(b){
      if(!b||tok(b.resourceId||b.materialIdentity)!==tok(rid))return;
      var bid=String(b.batchId||'');
      if(bid&&maps.reservedByBatch[bid]>0){
        var rem=Math.max(0,num(b.remainingQuantity!=null?b.remainingQuantity:b.quantity)||0);
        batchHeld+=Math.min(rem,maps.reservedByBatch[bid]);
      }
    });
    var free=Math.max(0,rawAvailable-rawReserved)+Math.max(0,procAvailable-procReserved)-batchHeld;
    return aggNum!==null?Math.max(0,Math.min(Math.max(0,aggNum),free)):Math.max(0,free);
  }
  function marketBatchAllocations(c,rid,requested,marketContext){
    var rs=marketContext?marketContext.resourceState:(bucket(c,'resource')||{}),
      batches=marketContext?(marketContext.batchesByResource.get(tok(rid))||[]):(Array.isArray(rs.batches)?rs.batches:[]),
      lots=marketContext?marketContext.lots:(rs.inventoryLots&&typeof rs.inventoryLots==='object'?rs.inventoryLots:{}),
      network=marketContext?marketContext.network:(rs.industrialNetwork||{}),
      maps=marketContext?marketContext.consumptionMaps:consumptionLedgerMaps(network,c,batches),
      reserved=marketContext?(marketContext.reservationsByResource.get(tok(rid))||new Map()):new Map(),
      blockedStages=new Set(['FACTORY_INPUT','CONSUMED','TRANSFERRED_TO_FACTORY','TRANSFERRED_OUT','SOLD','TRANSFERRED','DEPLETED']),
      isFinished=function(stage){return ['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(String(stage||'').toUpperCase());};
    if(!marketContext){
      Object.keys(maps.reservedByBatch).forEach(function(bid){
        reserved.set(bid,(reserved.get(bid)||0)+Math.max(0,num(maps.reservedByBatch[bid])||0));
      });
      (Array.isArray(network.shipments)?network.shipments:[]).forEach(function(shipment){
        if(tok(shipment?.resourceId)!==tok(rid)||String(shipment?.status||'').toUpperCase()!=='IN_TRANSIT'||!shipment.batchId)return;
        reserved.set(String(shipment.batchId),(reserved.get(String(shipment.batchId))||0)+Math.max(0,num(shipment.quantity)||0));
      });
    }
    function quantityOf(row){
      if(!row)return 0;
      if(['CONSUMED','SOLD','TRANSFERRED','DEPLETED'].includes(String(row.status||'').toUpperCase()))return 0;
      var q=Math.max(0,num(row.remainingQuantity!=null?row.remainingQuantity:row.quantity)||0),lot=lots[row.batchId];
      if(lot){
        if(['CONSUMED','SOLD','TRANSFERRED','DEPLETED'].includes(String(lot.status||'').toUpperCase()))return 0;
        q=Math.min(q,Math.max(0,num(lot.remainingQuantity!=null?lot.remainingQuantity:lot.quantity)||0));
      }
      return q;
    }
    function siteLineage(row){
      var queue=[String(row?.batchId||''),...(Array.isArray(row?.sourceBatchIds)?row.sourceBatchIds.map(String):[])],seen=new Set(),site=null,originBatchId=null,originResourceId=null;
      while(queue.length&&seen.size<64){
        var id=String(queue.shift()||'');if(!id||seen.has(id))continue;seen.add(id);
        var source=marketContext?marketContext.batchById.get(id):batches.find(function(x){return String(x?.batchId||'')===id;});
        if(!source)continue;
        var sourceFlow=marketContext?marketContext.firstSiteFlowByBatch.get(id):
          (Array.isArray(network.siteFlowLedger)?network.siteFlowLedger:[])
            .find(function(flow){return String(flow?.batchId||'')===id&&
              (flow.siteId||flow.siteReferenceKey||flow.occurrenceKey);});
        if(sourceFlow&&!originBatchId){
          originBatchId=id;originResourceId=source.resourceId||source.materialIdentity||null;
        }
        if(sourceFlow&&!site){
          site={siteId:sourceFlow.siteId||sourceFlow.siteReferenceKey||null,
            occurrenceKey:sourceFlow.occurrenceKey||null,
            sourceCountryId:sourceFlow.countryId||source.originCountryId||source.sourceCountryId||source.countryId||null};
        }
        if(!originBatchId&&['RAW','RAW_EXTRACTED','EXTRACTED','LEGACY_UNTRACKED'].includes(String(source.stage||'').toUpperCase())){originBatchId=id;originResourceId=source.resourceId||source.materialIdentity||null;}
        if(!site&&(source.siteReferenceKey||source.siteId||source.sourceSiteId||source.occurrenceKey)){
          site={siteId:source.siteReferenceKey||source.siteId||source.sourceSiteId||null,occurrenceKey:source.occurrenceKey||source.sourceOccurrenceKey||null,
            sourceCountryId:source.originCountryId||source.sourceCountryId||source.countryId||null};
        }
        for(const id2 of Array.isArray(source.sourceBatchIds)?source.sourceBatchIds:[])queue.push(String(id2));
      }
      var flowId=String(originBatchId||row?.batchId||'');
      var flow=marketContext?marketContext.firstFlowByBatch.get(flowId):
        (Array.isArray(network.siteFlowLedger)?network.siteFlowLedger:[])
          .find(function(x){return String(x.batchId||'')===flowId;});
      if(flow){
        site={
          siteId:flow.siteId||site?.siteId||null,
          occurrenceKey:flow.occurrenceKey||site?.occurrenceKey||null,
          sourceCountryId:flow.countryId||site?.sourceCountryId||null
        };
      }
      return{originBatchId,originResourceId,site};
    }
    var rows=batches.filter(function(row){
      var stage=String(row?.stage||'RAW').toUpperCase();
      return tok(row?.resourceId||row?.materialIdentity)===tok(rid)&&!blockedStages.has(stage)&&quantityOf(row)>1e-9;
    }).sort(function(a,b){return Number(a.createdTurn||a.timestampTurn||0)-Number(b.createdTurn||b.timestampTurn||0)||String(a.batchId||'').localeCompare(String(b.batchId||''));});
    var requestedQuantity=Math.max(0,num(requested)||0),allocations=[];
    var eligibleRows=rows.map(function(row){
      var q=quantityOf(row),stage=String(row.stage||'RAW').toUpperCase(),isRaw=!isFinished(stage),
        alreadyReserved=Math.max(0,reserved.get(String(row.batchId)||'')||0),
        available=Math.max(0,q-(isRaw?alreadyReserved:alreadyReserved));
      if(available<=1e-9)return null;
      return{row:row,stage:stage,available:available};
    }).filter(Boolean);
    var totalAvailable=eligibleRows.reduce(function(sum,item){return sum+item.available;},0),
      trackedTarget=Math.min(requestedQuantity,totalAvailable);
    if(totalAvailable>1e-9&&trackedTarget>1e-9){
      var proportionalTotal=0;
      eligibleRows.forEach(function(item){
        item.take=trackedTarget*(item.available/totalAvailable);
        proportionalTotal+=item.take;
      });
      if(eligibleRows.length){
        var last=eligibleRows[eligibleRows.length-1];
        last.take=Math.max(0,Math.min(last.available,last.take+(trackedTarget-proportionalTotal)));
      }
      for(var item of eligibleRows){
        var row=item.row,take=item.take,stage=item.stage;
        if(take<=1e-12)continue;
        var lineage=siteLineage(row),flow=lineage.originBatchId
          ?(marketContext?marketContext.firstFlowByBatch.get(String(lineage.originBatchId)):
            (Array.isArray(network.siteFlowLedger)?network.siteFlowLedger.find(function(x){return String(x.batchId||'')===lineage.originBatchId;}):null))
          :null;
        allocations.push({batchId:String(row.batchId||''),resourceId:rid,quantity:take,unit:row.unit||null,stage:stage,
          ownerCompanyId:String(row.ownerCompanyId||'').trim()||null,
          operatorCompanyId:String(row.operatorCompanyId||'').trim()||null,
          ownerAttributionStatus:String(row.ownerAttributionStatus||'NOT_RECORDED').trim().toUpperCase(),
          sourceBatchIds:[...new Set((Array.isArray(row.sourceBatchIds)?row.sourceBatchIds:[]).map(String).filter(Boolean))],
          originatingBatchId:lineage.originBatchId||String(row.batchId||''),originResourceId:lineage.originResourceId||rid,
          siteId:flow?.siteId||lineage.site?.siteId||row.siteReferenceKey||row.siteId||null,
          siteReferenceKey:flow?.siteId||lineage.site?.siteId||row.siteReferenceKey||null,
          occurrenceKey:flow?.occurrenceKey||lineage.site?.occurrenceKey||row.occurrenceKey||null,
          sourceCountryId:flow?.countryId||lineage.site?.sourceCountryId||row.originCountryId||row.sourceCountryId||canonical(c),
          destinationCountryId:canonical(c),ownerCountryCode:row.ownerCountryCode||canonical(c),
          sourceAuthority:row.provenance?.sourceAuthority||row.provenance?.authority||row.provenance?.source||'UNOBSERVED',
          quantityAuthority:row.provenance?.quantityAuthority||row.provenance?.authority||'UNOBSERVED',
          provenance:clone(row.provenance||{sourceAuthority:'UNOBSERVED'})});
      }
    }
    var allocatedTotal=allocations.reduce(function(sum,row){return sum+(num(row.quantity)||0);},0),
      left=Math.max(0,requestedQuantity-allocatedTotal);
    if(left>1e-6)allocations.push({batchId:null,resourceId:rid,quantity:left,unit:null,stage:'UNOBSERVED_OPENING_BALANCE',
      sourceBatchIds:[],originatingBatchId:null,originResourceId:rid,siteId:null,siteReferenceKey:null,occurrenceKey:null,
      sourceCountryId:canonical(c),destinationCountryId:canonical(c),ownerCountryCode:canonical(c),sourceAuthority:'UNOBSERVED',
      quantityAuthority:'UNOBSERVED',provenance:{authority:'AGGREGATE_STOCK_WITHOUT_BATCH_LINEAGE'}});
    return allocations;
  }
  function publishOffers(c){
    var inv=invObj(c),prices=read(c,'trade.marketPrice')||{},offers=[],f=num(rules().market.offerFractionOfObservedInventory);if(f===null)f=0.25;f=Math.max(0,Math.min(1,f));
    var min=num(rules().market.minOfferQuantity);if(min===null)min=1;
    var resourceState=bucket(c,'resource')||{},marketIndexStarted=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now(),
      marketContext=buildMarketOfferContext(resourceState,prices,read(c,'trade.marketPriceMeta')||{},canonical(c)),
      marketIndexEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now(),
      offerResourceIds=new Set(Object.keys(inv));
    if(g.__OMEGA_RESOURCE_ECON_PERF__===true){
      try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
        turn:turn(),countryId:canonical(c),label:'market-offer-index-build',
        durationMs:Number((marketIndexEnded-marketIndexStarted).toFixed(2)),status:'COMPLETED'}));}catch(_){}
    }
    [resourceState.warehouse?.availableByResource,resourceState.processedWarehouse?.availableByResource,
      resourceState.production].forEach(function(source){
      if(source&&typeof source==='object')Object.keys(source).forEach(function(id){offerResourceIds.add(id);});
    });
    var offerBuildStarted=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    Array.from(offerResourceIds).forEach(function(rid){
      if(isNonTradableWasteOrLoss(rid))return;
      var rawBook=resourceState.warehouse?.availableByResource||{},processedBook=resourceState.processedWarehouse?.availableByResource||{},
        rawKey=marketIndexedKey(rawBook,rid,marketContext.rawWarehouseKeys),
        processedKey=marketIndexedKey(processedBook,rid,marketContext.processedWarehouseKeys),
        warehouseAggregate=(rawKey===null?0:Math.max(0,num(rawBook[rawKey])||0))+
          (processedKey===null?0:Math.max(0,num(processedBook[processedKey])||0)),
        aggregate=Math.max(0,num(inv[rid])||0,warehouseAggregate),
        q=marketFreeQuantity(c,rid,aggregate,marketContext);if(q<min)return;
      var pricing=resolvePriceWithProvenance(c,rid,prices,marketContext),p=num(pricing?.price);if(p===null||p<=0)return;
      var oq=q*f;if(oq<min)return;
      var batchAllocations=marketBatchAllocations(c,rid,oq,marketContext),allocationTotal=batchAllocations.reduce(function(sum,row){return sum+(num(row.quantity)||0);},0);
      if(Math.abs(allocationTotal-oq)>1e-5)return;
      offers.push({offerId:'AUTO-'+turn()+'-'+canonical(c)+'-'+tok(rid),resourceId:rid,quantity:oq,available:oq,price:p,unitPrice:p,
        countryId:canonical(c),source:'OMEGA_RESOURCE_ECON_AUTO_OFFER',referenceOnly:pricing.executablePrice!==true,
        indicativeOnly:pricing.executablePrice!==true,
        executableOffer:pricing.executablePrice===true,
        priceProvenance:pricing.priceProvenance||'SIMULATED',
        isSimulatedPrice:!!pricing.isSimulatedPrice,
        isReferencePrice:!!pricing.isReferencePrice,
        simulationTurn:turn(),
        priceAuthority:pricing.authority||'SIMULATED_FALLBACK',priceBasisResourceId:pricing.basisResourceId||null,
        warehouseFreeQuantity:q,batchAllocations:batchAllocations,sourceBatchIds:[...new Set(batchAllocations.flatMap(function(x){return [...(x.sourceBatchIds||[]),x.originatingBatchId].filter(Boolean).map(String);}))],
        sourceSiteIds:[...new Set(batchAllocations.map(function(x){return x.siteId;}).filter(Boolean).map(String))]});
    });
    var offerBuildEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    if(g.__OMEGA_RESOURCE_ECON_PERF__===true){
      try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
        turn:turn(),countryId:canonical(c),label:'market-offer-candidate-build',
        durationMs:Number((offerBuildEnded-offerBuildStarted).toFixed(2)),status:'COMPLETED',
        candidateResourceCount:offerResourceIds.size,publishedOfferCount:offers.length}));}catch(_){}
    }
    var publishStarted=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    var result=dispatch('trade','OMEGA_RESOURCE_ECON_PUBLISH_OFFER_BOOK',c,{offers:offers,correlationId:'AUTO-OFFER-'+turn()+'-'+canonical(c)});
    var publishEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    if(g.__OMEGA_RESOURCE_ECON_PERF__===true){
      try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
        turn:turn(),countryId:canonical(c),label:'market-offer-book-dispatch',
        durationMs:Number((publishEnded-publishStarted).toFixed(2)),status:'COMPLETED'}));}catch(_){}
    }
    return result;
  }
  function recordTradeOwnershipBlock(countryId,settlementId,resourceId,reason,details){
    var econ=bucket(countryId,'economy')||{},runtime=clone(econ.industrialRuntime||{}),
      rows=Array.isArray(runtime.tradeSettlementOwnershipFailures)?runtime.tradeSettlementOwnershipFailures:[];
    if(!rows.some(function(row){return String(row&&row.settlementId||'')===String(settlementId); })){
      rows.push({settlementId:String(settlementId),resourceId:String(resourceId||''),reason:String(reason),
        details:clone(details||{}),turn:turn(),authority:'OMEGA_RESOURCE_ECONOMY_V2',status:'REQUIRES_CORPORATE_OWNER_RECONCILIATION'});
    }
    while(rows.length>(num(rules().runtime.maxLedgerEntries)||2048))rows.shift();
    runtime.tradeSettlementOwnershipFailures=rows;runtime.lastTradeOwnershipFailureTurn=turn();
    dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',countryId,{
      industrialRuntime:runtime,companyAccounts:clone(econ.companyAccounts||{}),
      workerIncome:clone(econ.workerIncome||{}),supplierRevenue:clone(econ.supplierRevenue||{}),
      factoryOutput:clone(econ.factoryOutput||{}),correlationId:'TRADE-OWNER-BLOCK-'+settlementId,
      idempotencyKey:financialIdempotencyKey('TRADE_OWNER_BLOCK',settlementId)
    });
  }
  function recordTradeFiscalizationFailure(countryId,settlementId,resourceId,reason,details){
    var econ=bucket(countryId,'economy')||{},runtime=clone(econ.industrialRuntime||{}),
      rows=Array.isArray(runtime.tradeSettlementFiscalizationFailures)?runtime.tradeSettlementFiscalizationFailures:[];
    if(!rows.some(function(row){return String(row&&row.settlementId||'')===String(settlementId);}))
      rows.push({settlementId:String(settlementId),resourceId:String(resourceId||''),reason:String(reason),
        details:clone(details||{}),turn:turn(),authority:'OMEGA_RESOURCE_ECONOMY_V2',status:'BLOCKED'});
    while(rows.length>(num(rules().runtime.maxLedgerEntries)||2048))rows.shift();
    runtime.tradeSettlementFiscalizationFailures=rows;runtime.lastTradeFiscalizationFailureTurn=turn();
    dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',countryId,{
      industrialRuntime:runtime,companyAccounts:clone(econ.companyAccounts||{}),
      workerIncome:clone(econ.workerIncome||{}),supplierRevenue:clone(econ.supplierRevenue||{}),
      factoryOutput:clone(econ.factoryOutput||{}),correlationId:'TRADE-FISCAL-BLOCK-'+settlementId,
      idempotencyKey:financialIdempotencyKey('TRADE_FISCAL_BLOCK',settlementId)
    });
    emit('OMEGA_RESOURCE_TRADE_FISCALIZATION_BLOCKED',countryId,{
      settlementId,resourceId,reason,details:clone(details||{}),status:'BLOCKED'
    },'finance');
  }

  function fiscalizeTrade(evt){
    var d=evt&&evt.detail?evt.detail:{},p=d.payload||(d.data&&d.data.payload)||d,sid=String(p.settlementId||'').trim();if(!sid)return;
    if(!g.__OmegaResourceFiscalizedSettlements)g.__OmegaResourceFiscalizedSettlements={};
    if(g.__OmegaResourceFiscalizedSettlements[sid])return;
    var seller=canonical(p.sellerCountryId||p.targetCountryId||p.countryId),
      rid=String(p.resourceId||'').trim(),grossLocal=num(p.totalValue!=null?p.totalValue:p.sellerTotal);
    if(!seller||!rid||grossLocal===null||grossLocal<0)return;
    var econ=bucket(seller,'economy')||{},owners=econ.industrialRuntime&&econ.industrialRuntime.materialOwners||{};
    var batchRows=read(seller,'resource.batches');batchRows=Array.isArray(batchRows)?batchRows:[];
    var batchById=new Map(batchRows.map(function(row){return[String(row&&row.batchId||''),row];}));
    var transfers=Array.isArray(p.batchTransfers)?p.batchTransfers:[];
    var resolvedOwners=[],unresolvedBatchIds=[];
    if(transfers.length){
      transfers.forEach(function(transfer){
        var sourceId=String(transfer&&transfer.sourceBatchId||'').trim(),batch=batchById.get(sourceId),
          owner=String(transfer&&transfer.ownerCompanyId||batch&&batch.ownerCompanyId||'').trim();
        if(owner)resolvedOwners.push(owner);else unresolvedBatchIds.push(sourceId||'UNIDENTIFIED_BATCH');
      });
    }else{
      var knownOwner=String(owners[rid]||'').trim();
      if(knownOwner)resolvedOwners.push(knownOwner);
    }
    var distinctOwners=[...new Set(resolvedOwners)];
    if(unresolvedBatchIds.length){
      recordTradeOwnershipBlock(seller,sid,rid,'EXPORT_BATCH_OWNER_UNOBSERVED',{
        unresolvedBatchIds:unresolvedBatchIds,sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[]
      });
      return;
    }
    if(distinctOwners.length!==1){
      recordTradeOwnershipBlock(seller,sid,rid,distinctOwners.length>1?
        'EXPORT_MULTIPLE_BATCH_OWNERS_REQUIRE_ALLOCATION':'EXPORT_OWNER_NOT_RECORDED',{
        ownerCompanyIds:distinctOwners,sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[]
      });
      return;
    }
    var company=distinctOwners[0];
    var privateCompanyTrade=p.privateCompanyPurchase===true||!!(p.buyerCompanyId||p.sellerCompanyId);
    if(privateCompanyTrade&&(!p.buyerCompanyId||!p.sellerCompanyId||
       String(p.sellerCompanyId).trim().toUpperCase()!==String(company).trim().toUpperCase())){
      recordTradeOwnershipBlock(seller,sid,rid,'PRIVATE_EXPORT_SETTLEMENT_COMPANY_OWNER_MISMATCH',{
        expectedSellerCompanyId:p.sellerCompanyId||null,observedOwnerCompanyId:company,
        buyerCompanyId:p.buyerCompanyId||null});
      return;
    }
    // Private-company procurement already posts both company wallets, import tariff,
    // seller revenue and its cash journal in completePrivateCompanyImport(). It must not
    // enter the sovereign mineral-export fiscal path or create a second wage/freight split.
    if(privateCompanyTrade){
      g.__OmegaResourceFiscalizedSettlements[sid]=true;
      emit('OMEGA_RESOURCE_TRADE_RECONCILED',seller,{settlementId:sid,resourceId:rid,
        companyId:company,gross:grossLocal,grossLocal:grossLocal,
        status:'PRIVATE_COMPANY_CASH_ALREADY_RECONCILED',
        buyerCompanyId:p.buyerCompanyId,sellerCompanyId:p.sellerCompanyId,
        quantity:num(p.quantity)||null,batchTransfers:Array.isArray(p.batchTransfers)?clone(p.batchTransfers):[],
        sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[],
        publicTreasuryClearing:false,authority:'OMEGA_PRIVATE_COMPANY_PROCUREMENT_V1'},'finance');
      return;
    }

    // Global Trade posts government Treasury credit in USD. Its settlement event carries
    // sellerTotalLocal in the seller's currency, so never clear that local amount directly
    // from the USD Treasury. Prefer the committed bank transaction; use the canonical FX
    // rate only for a non-bank settlement with explicit currency evidence.
    var bank=g.OmegaGovernmentBanking||g.Omega&&g.Omega.GovernmentBanking,
      storedTxn=bank&&typeof bank.getTransaction==='function'?bank.getTransaction(sid):null,
      bankTxn=storedTxn&&(storedTxn.result||storedTxn),
      bankStatus=String(storedTxn&&storedTxn.status||bankTxn&&bankTxn.status||'').toUpperCase(),
      sellerCurrency=String(p.sellerCurrency||bankTxn&&bankTxn.sellerCurrencyCode||'USD').trim().toUpperCase(),
      grossUsd=null;
    if(bank&&typeof bank.getTransaction==='function'){
      if(!bankTxn||bankStatus!=='SETTLED'){
        recordTradeFiscalizationFailure(seller,sid,rid,'SETTLED_BANK_TRANSACTION_NOT_AVAILABLE',{
          bankStatus,bankTransactionPresent:!!bankTxn,sellerCurrency,grossLocal
        });
        return;
      }
      if(canonical(bankTxn.sellerCountryCode)!==seller||
         String(bankTxn.sellerCurrencyCode||'').trim().toUpperCase()!==sellerCurrency){
        recordTradeFiscalizationFailure(seller,sid,rid,'BANK_SELLER_IDENTITY_OR_CURRENCY_MISMATCH',{
          expectedSeller:seller,bankSeller:bankTxn.sellerCountryCode||null,
          expectedCurrency:sellerCurrency,bankCurrency:bankTxn.sellerCurrencyCode||null
        });
        return;
      }
      grossUsd=num(bankTxn.sellerCreditUsd);
    }else if(sellerCurrency==='USD'){
      grossUsd=grossLocal;
    }else{
      var forex=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine,
        localPerUsd=num(forex&&typeof forex.getRate==='function'?forex.getRate(sellerCurrency,'SIMULATION'):null);
      if(localPerUsd!==null&&localPerUsd>0)grossUsd=grossLocal/localPerUsd;
    }
    if(grossUsd===null||grossUsd<0){
      recordTradeFiscalizationFailure(seller,sid,rid,'SELLER_SETTLEMENT_USD_VALUE_UNAVAILABLE',{
        sellerCurrency,grossLocal,grossUsd
      });
      return;
    }

    var clear=dispatch('finance','OMEGA_RESOURCE_ECON_TRADE_CLEAR_TO_COMPANY',seller,{
      amount:grossUsd,settlementId:sid,companyId:company,correlationId:sid,
      idempotencyKey:financialIdempotencyKey('EXPORT_CLEAR',sid,company)
    });
    if(!clear||clear.status!=='APPLIED')return;
    var companyCredit=dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',seller,{
      companyId:company,amount:grossUsd,direction:'CREDIT',grossRevenue:grossUsd,supplierRevenue:grossUsd,
      category:'SUPPLIER_SALE',settlementId:sid,currency:'USD',
      idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','EXPORT',sid,company,'CREDIT','SUPPLIER_SALE')
    });
    if(!companyCredit||companyCredit.status!=='APPLIED')return;
    var f=fiscalFor(grossUsd,'EXPORT',company);
    if(f.total>0){
      var fiscal=dispatch('finance','OMEGA_RESOURCE_ECON_FISCAL_RECEIPT',seller,{
        receipt:Object.assign({},f,{settlementId:sid,sellerCountryId:seller,resourceId:rid,companyId:company,
          currency:'USD',amountCurrency:'USD',sellerCurrency:sellerCurrency,sellerTotalLocal:grossLocal,sellerTotalUsd:grossUsd}),
        correlationId:sid,idempotencyKey:financialIdempotencyKey('FISCAL_RECEIPT','EXPORT',sid,company)
      });
      if(!fiscal||fiscal.status!=='APPLIED')return;
    }
    var w=grossUsd*(num(rules().operatingAllocation.workerIncomeRate)||0),
      t=grossUsd*(num(rules().operatingAllocation.transportRevenueRate)||0);
    if(w>0){
      var worker=dispatch('economy','OMEGA_RESOURCE_ECON_WORKER_FLOW',seller,{
        amount:w,settlementId:sid,companyId:company,
        idempotencyKey:financialIdempotencyKey('WORKER_FLOW','EXPORT',sid,company)
      });
      if(!worker||worker.status!=='APPLIED')return;
      var workerExpense=dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',seller,{
        companyId:company,amount:w,direction:'DEBIT',category:'WORKER_INCOME',settlementId:sid,currency:'USD',
        idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','EXPORT',sid,company,'DEBIT','WORKER_INCOME')
      });
      if(!workerExpense||workerExpense.status!=='APPLIED')return;
    }
    if(t>0){
      var transport=dispatch('transport','OMEGA_RESOURCE_ECON_TRANSPORT_REVENUE',seller,{
        amount:t,settlementId:sid,companyId:company,
        idempotencyKey:financialIdempotencyKey('TRANSPORT_FLOW','EXPORT',sid,company)
      });
      if(!transport||transport.status!=='APPLIED')return;
      var transportExpense=dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',seller,{
        companyId:company,amount:t,direction:'DEBIT',category:'TRANSPORT',settlementId:sid,currency:'USD',
        idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','EXPORT',sid,company,'DEBIT','TRANSPORT')
      });
      if(!transportExpense||transportExpense.status!=='APPLIED')return;
    }
    // Commit the volatile fast-path guard only after every durable ledger accepted.
    // A partial failure remains retryable; persisted idempotency journals prevent replayed legs.
    g.__OmegaResourceFiscalizedSettlements[sid]=true;
    emit('OMEGA_RESOURCE_TRADE_RECONCILED',seller,{settlementId:sid,resourceId:rid,companyId:company,
      gross:grossUsd,grossUsd:grossUsd,grossLocal:grossLocal,sellerCurrency:sellerCurrency,currency:'USD',
      companyClearingUsd:grossUsd,fiscal:f,status:'FISCALIZED',
      quantity:num(p.quantity)||null,batchTransfers:Array.isArray(p.batchTransfers)?clone(p.batchTransfers):[],
      sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[]},'finance');
  }

  function activeTurnPublicationFor(countryValue){
    var scope=activeTurnPublicationScope;
    return scope&&scope.turn===turn()&&scope.countryId===canonical(countryValue)?scope:null;
  }

  function finishedGoodsOfferList(c){
    var offerState=read(c,'trade.offerBook')||[];
    return Array.isArray(offerState)?offerState:(offerState&&typeof offerState==='object'
      ?Object.keys(offerState).flatMap(function(k){var value=offerState[k];return Array.isArray(value)?value:[value];})
      :[]);
  }

  function emitFinishedGoodsEconomyRegistered(c,row,offerPublication,offerList){
    var quantities=row.outputQuantities||{},relevantOffers=(offerList||finishedGoodsOfferList(c)).filter(function(offer){
      return offer&&offer.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER'&&
        Object.keys(quantities).some(function(rid){return tok(offer.resourceId)===tok(rid)&&num(offer.quantity)>0;});
    });
    emit('OMEGA_RESOURCE_FINISHED_GOODS_ECONOMY_REGISTERED',c,{
      transactionId:row.transactionId,productCount:Object.keys(quantities).length,status:'REGISTERED_WITH_ECONOMY',
      sourceBatchIds:Array.isArray(row.sourceBatchIds)?row.sourceBatchIds.slice():[],
      createdBatchIds:Array.isArray(row.createdBatchIds)?row.createdBatchIds.slice():[],
      outputQuantities:clone(quantities),marketPublishStatus:offerPublication&&offerPublication.status||'UNKNOWN',
      offerCount:relevantOffers.length
    },'economy');
  }

  function publishTurnPublication(scope,publication,alreadyDetached){
    if(!scope)return null;
    publication=publication||{};
    var c=scope.countryId,econ=bucket(c,'economy')||{},
      runtime=alreadyDetached&&Object.prototype.hasOwnProperty.call(publication,'industrialRuntime')
        ?publication.industrialRuntime:clone(Object.prototype.hasOwnProperty.call(publication,'industrialRuntime')
          ?publication.industrialRuntime:(econ.industrialRuntime||{})),
      ledger=Array.isArray(runtime.finishedGoodsLedger)?runtime.finishedGoodsLedger.slice():[],
      addedRows=false;
    scope.finishedGoodsRows.forEach(function(row){
      if(ledger.some(function(existing){return String(existing&&existing.transactionId||'')===String(row.transactionId||'');}))return;
      ledger.push(clone(row));addedRows=true;
    });
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    runtime.finishedGoodsLedger=ledger;
    if(addedRows)runtime.lastFinishedGoodsTurn=turn();

    var owners=alreadyDetached?(runtime.materialOwners||{}):clone(runtime.materialOwners||{});
    Object.keys(scope.materialOwners||{}).forEach(function(resourceId){
      owners[resourceId]=scope.materialOwners[resourceId];
    });
    if(Object.keys(owners).length)runtime.materialOwners=owners;

    var factoryOutput=Object.prototype.hasOwnProperty.call(publication,'factoryOutput')
      ?(alreadyDetached?(publication.factoryOutput||{}):clone(publication.factoryOutput||{}))
      :clone(econ.factoryOutput||{});
    if(!Object.prototype.hasOwnProperty.call(publication,'factoryOutput')){
      scope.finishedGoodsRows.forEach(function(row){
        Object.keys(row.outputQuantities||{}).forEach(function(resourceId){
          var amount=num(row.outputQuantities[resourceId])||0;
          factoryOutput[resourceId]=(num(factoryOutput[resourceId])||0)+amount;
        });
      });
    }

    if(!scope.offersPublished){
      var offerStarted=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
      scope.offerPublication=publishOffers(c);
      scope.offersPublished=true;
      if(g.__OMEGA_RESOURCE_ECON_PERF__===true){
        var offerEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
        try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
          turn:turn(),countryId:c,label:'publish-offer-book',status:'COMPLETED',
          durationMs:Number((offerEnded-offerStarted).toFixed(2))}));}catch(_){}
      }
    }
    if(!scope.economyPublished){
      var economyStarted=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
      scope.economyPublication=dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',c,{
        industrialRuntime:runtime,
        companyAccounts:Object.prototype.hasOwnProperty.call(publication,'companyAccounts')
          ?(alreadyDetached?publication.companyAccounts:clone(publication.companyAccounts)):(alreadyDetached?(econ.companyAccounts||{}):clone(econ.companyAccounts||{})),
        workerIncome:Object.prototype.hasOwnProperty.call(publication,'workerIncome')
          ?(alreadyDetached?publication.workerIncome:clone(publication.workerIncome)):(alreadyDetached?(econ.workerIncome||{}):clone(econ.workerIncome||{})),
        supplierRevenue:Object.prototype.hasOwnProperty.call(publication,'supplierRevenue')
          ?(alreadyDetached?publication.supplierRevenue:clone(publication.supplierRevenue)):(alreadyDetached?(econ.supplierRevenue||{}):clone(econ.supplierRevenue||{})),
        factoryOutput:factoryOutput,
        correlationId:'ECO-'+turn()+'-'+canonical(c)
      });
      scope.economyPublished=!!(scope.economyPublication&&scope.economyPublication.status==='APPLIED');
      if(g.__OMEGA_RESOURCE_ECON_PERF__===true){
        var economyEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
        try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
          turn:turn(),countryId:c,label:'publish-economy-state',status:'COMPLETED',
          durationMs:Number((economyEnded-economyStarted).toFixed(2))}));}catch(_){}
      }
    }

    if(scope.economyPublished&&scope.offersPublished&&!scope.registrationEventsPublished){
      var offerList=finishedGoodsOfferList(c);
      scope.finishedGoodsRows.forEach(function(row){
        emitFinishedGoodsEconomyRegistered(c,row,scope.offerPublication,offerList);
      });
      scope.registrationEventsPublished=true;
    }
    return{economy:scope.economyPublication||null,offers:scope.offerPublication||null,
      finishedGoodsRegistrations:scope.finishedGoodsRows.length};
  }

  function recordOwner(c,done){
    // Only an explicit asset owner can own finished goods. An operator or legacy
    // companyId must never be promoted into legal ownership.
    var company=String(done&&done.ownerCompanyId||'').trim();
    var ownerStatus=String(done&&done.ownerAttributionStatus||'').trim().toUpperCase();
    if(!company||ownerStatus==='LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED'||ownerStatus==='UNASSIGNED')return;
    var owners=done.outputQuantities||{},scope=activeTurnPublicationFor(c);
    if(scope){
      Object.keys(owners).forEach(function(resourceId){scope.materialOwners[resourceId]=company;});
      return;
    }
    var econ=bucket(c,'economy')||{},runtime=clone(econ.industrialRuntime||{}),
      materialOwners=clone(runtime.materialOwners||{});
    Object.keys(owners).forEach(function(resourceId){materialOwners[resourceId]=company;});
    runtime.materialOwners=materialOwners;runtime.lastTurn=turn();
    dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',c,{
      industrialRuntime:runtime,companyAccounts:clone(econ.companyAccounts||{}),
      workerIncome:clone(econ.workerIncome||{}),supplierRevenue:clone(econ.supplierRevenue||{}),
      factoryOutput:clone(econ.factoryOutput||{}),correlationId:'OWNER-'+turn()+'-'+canonical(c)
    });
  }

  function factoryInputEventHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},econ=bucket(ctx.countryId,'economy')||{},
      runtime=ctx.stateTransaction.peek('economy.industrialRuntime')||econ.industrialRuntime||{},
      events=Array.isArray(runtime.factoryInputEvents)?runtime.factoryInputEvents.slice():[],
      resourceId=String(p.resourceId||p.batch&&p.batch.resourceId||'').trim(),
      assets=Array.isArray(econ.productionAssets)?econ.productionAssets:[];
    var candidateFactoryIds=assets.filter(function(asset){
      var coeff=asset&&asset.inputCoefficients;
      if(!coeff||typeof coeff!=='object'||!resourceId)return false;
      return Object.keys(coeff).some(function(k){return tok(k)===tok(resourceId);});
    }).map(function(asset){return String(asset.id||asset.facilityId||asset.nodeId||'').trim();}).filter(Boolean);
    // Extraction creates a source batch at the mine. It is not yet warehouse stock and must not
    // trigger a second logistics ledger or a pretend in-transit factory shipment here.
    // ResourceIndustrialNetwork owns the actual mine haul, warehouse receipt and factory dispatch.
    var logisticsPlans=[];
    events.push({eventId:p.eventId||null,eventType:'OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',countryId:canonical(ctx.countryId),extractionId:p.extractionId||null,batchId:p.batch&&p.batch.batchId||p.batchId||null,resourceId:resourceId,quantity:num(p.quantity)||0,purity:num(p.purity),gradePercent:num(p.gradePercent),warehouseId:p.warehouseId||null,candidateFactoryIds:candidateFactoryIds,dispatchStatus:candidateFactoryIds.length?'PENDING_RAW_WAREHOUSE_RECEIPT':'NO_MATCHING_FACTORY',movementStatus:'AWAITING_CORE_NETWORK_DISPATCH',movementAuthority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1',logisticsPlans:logisticsPlans,simulationTurn:turn(),sourceAuthority:p.sourceAuthority||'RESOURCE_JSON'});
    while(events.length>(num(rules().runtime.maxLedgerEntries)||2048))events.shift();
    // Stage only the bounded event ledger and its turn marker. Replacing the
    // complete industrialRuntime here copied production, material-owner,
    // settlement and finished-goods ledgers for every extracted batch event.
    ctx.stateTransaction.set('economy.industrialRuntime.factoryInputEvents',events);
    ctx.stateTransaction.set('economy.industrialRuntime.lastFactoryInputEventTurn',turn());
    return{accepted:true,eventCount:events.length};
  }

  function economyPublishHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{};
    // StateTransaction.set() owns the defensive deep copy; pre-cloning here duplicates
    // the full industrial ledgers and account books immediately before that copy.
    ctx.stateTransaction.set('economy.industrialRuntime',p.industrialRuntime||{});
    ctx.stateTransaction.set('economy.companyAccounts',p.companyAccounts||{});
    ctx.stateTransaction.set('economy.workerIncome',p.workerIncome||{});
    ctx.stateTransaction.set('economy.supplierRevenue',p.supplierRevenue||{});
    ctx.stateTransaction.set('economy.factoryOutput',p.factoryOutput||{});
    emit('OMEGA_INDUSTRIAL_RUNTIME_PUBLISHED',ctx.countryId,{turn:turn()},'economy');return{accepted:true};
  }

  function demandRuntimePublishHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},current=ctx.stateTransaction.get('resource.consumption');
    var next=clone(current&&typeof current==='object'&&!Array.isArray(current)?current:{});
    var incoming=p.consumption&&typeof p.consumption==='object'&&!Array.isArray(p.consumption)?p.consumption:{};
    Object.keys(incoming).forEach(function(key){var value=num(incoming[key]);if(value!==null&&value>=0)next[key]=value;});
    var runtime=p.demandRuntime&&typeof p.demandRuntime==='object'?clone(p.demandRuntime):{};
    ctx.stateTransaction.set('resource.consumption',next);
    ctx.stateTransaction.set('resource.demandRuntime',runtime);
    return{accepted:true,resourceCount:Object.keys(incoming).length,turn:turn(),runtimeStatus:runtime.status||'UNKNOWN'};
  }

  function buyerOrderHandler(cmd,ctx){
    var c=canonical(ctx.countryId),p=cmd&&cmd.payload||{},o=clone(p.order||p),rid=String(o.resourceId||'').trim(),qty=num(o.quantity);
    if(!c||!rid||qty===null||qty<=0)return{accepted:false,reason:'BUYER_ORDER_INPUT_INVALID'};
    var rawType=String(o.buyerType||'HOUSEHOLD_RETAIL').trim().toUpperCase();
    var buyerAliases={HOUSEHOLD:'HOUSEHOLD_RETAIL',CONSUMER:'HOUSEHOLD_RETAIL',RETAIL:'HOUSEHOLD_RETAIL',GOVERNMENT:'GOVERNMENT_PROCUREMENT'};
    var bType=buyerAliases[rawType]||rawType;
    var validTypes=new Set(['HOUSEHOLD_RETAIL','GOVERNMENT_PROCUREMENT','COMMERCIAL_FLEET','AGRICULTURAL_BUYER','DOMESTIC_FACTORY','EXPORT_IMPORTER']);
    if(!validTypes.has(bType))return{accepted:false,reason:'BUYER_TYPE_UNSUPPORTED',buyerType:bType};
    var budget=o.budgetAvailable!=null?num(o.budgetAvailable):null;
    if(budget!==null&&budget<=0)return{accepted:false,reason:'BUYER_BUDGET_ZERO_CANNOT_BUY'};
    var ordersSnapshot=ctx.stateTransaction.get('trade.buyerOrders'),
      orders=Array.isArray(ordersSnapshot)?ordersSnapshot:[];
    var orderId=String(o.orderId||('BUY-'+turn()+'-'+c+'-'+tok(rid)+'-'+bType+'-'+(orders.length+1))).trim();
    var existing=orders.find(function(x){return String(x&&x.orderId||'')===orderId;});
    if(existing)return{accepted:true,duplicate:true,order:clone(existing)};
    var rec={
      orderId:orderId,countryId:c,buyerType:bType,buyerId:String(o.buyerId||('BUYER_'+bType+'_'+c)),
      resourceId:rid,quantity:qty,fulfilledQuantity:0,remainingQuantity:qty,
      maxUnitPrice:num(o.maxUnitPrice),contractUnitPrice:num(o.contractUnitPrice),
      allowExplicitContractPrice:o.allowExplicitContractPrice===true,
      budgetAvailable:budget,debitGovernmentTreasury:o.debitGovernmentTreasury===true,
      status:'OPEN',reason:null,simulationTurn:turn(),createdTurn:turn(),source:String(o.source||'OMEGA_BUYER_DEMAND')
    };
    orders.push(rec);
    var maxRows=num(rules().runtime.maxLedgerEntries)||2048;
    while(orders.length>maxRows)orders.shift();
    ctx.stateTransaction.set('trade.buyerOrders',orders);
    emit('OMEGA_RESOURCE_BUYER_ORDER_CREATED',c,{order:clone(rec)},'trade');
    return{accepted:true,order:rec};
  }
  function updateBuyerOrdersHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},orders=Array.isArray(p.orders)?clone(p.orders):[];
    var maxRows=num(rules().runtime.maxLedgerEntries)||2048;
    ctx.stateTransaction.set('trade.buyerOrders',orders.slice(-maxRows));
    return{accepted:true,count:orders.length};
  }
  function recordBuyerSettlementHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},rec=clone(p.settlement||p),sid=String(rec.settlementId||'').trim();
    if(!sid)return{accepted:false,reason:'BUYER_SETTLEMENT_ID_REQUIRED'};
    var settlementsSnapshot=ctx.stateTransaction.get('trade.buyerSettlements'),
      list=Array.isArray(settlementsSnapshot)?settlementsSnapshot:[];
    if(list.some(function(x){return String(x&&x.settlementId||'')===sid;}))return{accepted:true,duplicate:true,settlementId:sid};
    list.push(rec);
    var maxRows=num(rules().runtime.maxLedgerEntries)||2048;
    while(list.length>maxRows)list.shift();
    ctx.stateTransaction.set('trade.buyerSettlements',list);
    return{accepted:true,settlementId:sid};
  }
  function debitTreasuryBuyerHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},amount=num(p.amount),sid=String(p.settlementId||'').trim();
    if(amount===null||amount<0||!sid)return{accepted:false,reason:'TREASURY_BUYER_DEBIT_INVALID'};
    var av=num(ctx.stateTransaction.get('finance.available')),res=num(ctx.stateTransaction.get('finance.reserves')),
      base=av!==null?av:res;
    if(base===null||base<amount)return{accepted:false,reason:'GOVERNMENT_BUYER_LIQUIDITY_INSUFFICIENT',available:base,required:amount};
    if(av!==null)ctx.stateTransaction.set('finance.available',av-amount);
    else ctx.stateTransaction.set('finance.reserves',res-amount);
    return{accepted:true,settlementId:sid,debited:amount};
  }
  function submitBuyerOrder(countryId,order){
    installHandlers();
    var c=canonical(countryId);
    if(!c||!order||typeof order!=='object')return{status:'FAILED',reason:'BUYER_ORDER_INPUT_INVALID'};
    return dispatch('trade','OMEGA_RESOURCE_ECON_BUYER_ORDER',c,{order:order,correlationId:order.orderId||null});
  }
  function settleBuyerOrders(countryId,options){
    installHandlers();
    var c=canonical(countryId),opts=options||{};
    var orders=clone(read(c,'trade.buyerOrders')||[]);
    if(!Array.isArray(orders)||!orders.length)return{countryId:c,turn:turn(),processed:0,settled:0,blocked:0,settlements:[],orders:[]};
    var prices=read(c,'trade.marketPrice')||{},settled=0,blocked=0,settlements=[];
    orders.forEach(function(order){
      if(!order||order.status==='SETTLED'||order.status==='CANCELLED')return;
      var rem=Math.max(0,num(order.remainingQuantity!=null?order.remainingQuantity:order.quantity)||0);
      if(rem<=1e-9){order.status='SETTLED';return;}
      var rid=String(order.resourceId||'').trim();
      var pricing=resolvePriceWithProvenance(c,rid,prices);
      var unitPrice=null,priceSource=pricing.authority;
      if(pricing.executablePrice&&num(pricing.price)>0){
        unitPrice=num(pricing.price);
      }else if(order.allowExplicitContractPrice===true&&num(order.contractUnitPrice)>0){
        unitPrice=num(order.contractUnitPrice);
        priceSource='EXPLICIT_BUYER_CONTRACT';
      }else{
        order.status='AWAITING_OBSERVED_PRICE';
        order.reason='INDICATIVE_OR_SIMULATED_PRICE_CANNOT_SETTLE';
        order.observedPriceProvenance=pricing.priceProvenance;
        blocked++;
        return;
      }
      if(num(order.maxUnitPrice)!==null&&unitPrice>num(order.maxUnitPrice)){
        order.status='PRICE_EXCEEDS_BUYER_BID';
        order.reason='MARKET_PRICE_EXCEEDS_MAX_UNIT_PRICE';
        blocked++;
        return;
      }
      var maxByBudget=rem;
      if(order.budgetAvailable!=null){
        var bgt=num(order.budgetAvailable);
        if(bgt===null||bgt<=0){order.status='BLOCKED_NO_BUDGET';order.reason='INSUFFICIENT_BUYER_BUDGET';blocked++;return;}
        maxByBudget=Math.min(rem,bgt/unitPrice);
      }
      var inv=invObj(c),key=matchingStockKey(inv,rid),aggregate=key==null?0:Math.max(0,num(inv[key])||0);
      var freeStock=marketFreeQuantity(c,rid,aggregate);
      var targetQty=Math.min(maxByBudget,freeStock);
      if(targetQty<=1e-9){
        order.status='BACKORDERED_NO_STOCK';
        order.reason='INSUFFICIENT_FREE_WAREHOUSE_STOCK';
        blocked++;
        return;
      }
      var consumeRes=dispatch('resource','OMEGA_RESOURCE_ECON_CONSUME_INVENTORY',c,{
        resourceId:rid,quantity:targetQty,reason:'BUYER_ORDER_SALE:'+order.buyerType,
        correlationId:order.orderId
      });
      if(!consumeRes||consumeRes.status!=='APPLIED'||!consumeRes.result||!consumeRes.result.accepted){
        order.status='BACKORDERED_NO_STOCK';
        order.reason=consumeRes&&consumeRes.result&&consumeRes.result.reason||'CONSUME_FAILED';
        blocked++;
        return;
      }
      var txSuffix=settlements.length+1,sid='BSET-'+turn()+'-'+c+'-'+tok(rid)+'-'+order.orderId+'-'+txSuffix;
      var consumed=consumeRes.result.consumed||[];
      var gross=targetQty*unitPrice;
      var treasuryDebited=false;
      if(order.debitGovernmentTreasury===true){
        var tRes=dispatch('finance','OMEGA_RESOURCE_ECON_BUYER_TREASURY_DEBIT',c,{
          amount:gross,settlementId:sid,correlationId:sid,
          idempotencyKey:financialIdempotencyKey('GOV_BUYER_DEBIT',sid)
        });
        if(tRes&&tRes.status==='APPLIED'&&tRes.result&&tRes.result.accepted)treasuryDebited=true;
      }
      var suppliers={},unattributed=0,attributed=0;
      consumed.forEach(function(row){
        var qty=num(row&&row.quantity)||0,owner=String(row&&row.ownerCompanyId||'').trim();
        var st=String(row&&row.ownerAttributionStatus||'').toUpperCase();
        var resolved=owner&&owner!=='UNKNOWN_SOURCE'&&st!=='LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED'&&st!=='UNASSIGNED';
        if(resolved){suppliers[owner]=(suppliers[owner]||0)+qty;attributed+=qty;}
        else unattributed+=qty;
      });
      var ownershipResolved=Object.keys(suppliers).length>0&&unattributed<=1e-6&&Math.abs(attributed-targetQty)<=1e-5;
      var batchIds=[...new Set(consumed.map(function(row){return row&&row.batchId;}).filter(Boolean).map(String))];
      var sale={
        saleId:'DSALE-'+sid,settlementId:sid,orderId:order.orderId,countryId:c,sellerCountryId:c,
        resourceId:rid,quantity:targetQty,unitPrice:unitPrice,totalValue:gross,
        direction:'DOMESTIC_FINAL',buyerType:order.buyerType,buyerId:order.buyerId,
        priceAuthority:priceSource,priceProvenance:pricing.executablePrice?'OBSERVED':'EXPLICIT_CONTRACT',
        supplierAllocations:clone(suppliers),sourceBatchIds:batchIds,simulationTurn:turn(),
        status:ownershipResolved?'SETTLED':'PHYSICAL_TRANSFER_COMPLETED',
        paymentStatus:ownershipResolved?'SETTLED':'UNOBSERVED_OWNER_ALLOCATION'
      };
      if(ownershipResolved){
        var totalSrc=Object.keys(suppliers).reduce(function(s,k){return s+suppliers[k];},0);
        Object.keys(suppliers).forEach(function(compId){
          var compGross=gross*(suppliers[compId]/totalSrc);
          dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{
            companyId:compId,amount:compGross,direction:'CREDIT',grossRevenue:compGross,supplierRevenue:compGross,
            category:'DOMESTIC_FINAL_SALE',saleId:sale.saleId,
            idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','BUYER_SALE',sale.saleId,compId,'CREDIT')
          });
          var f=fiscalFor(compGross,'DOMESTIC',compId);
          if(f.total>0){
            dispatch('finance','OMEGA_RESOURCE_ECON_FISCAL_RECEIPT',c,{
              receipt:Object.assign({},f,{saleId:sale.saleId,resourceId:rid,companyId:compId,direction:'DOMESTIC_FINAL'}),
              correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('FISCAL_RECEIPT','BUYER_SALE',sale.saleId,compId)
            });
          }
          var w=compGross*(num(rules().operatingAllocation.workerIncomeRate)||0),
            t=compGross*(num(rules().operatingAllocation.transportRevenueRate)||0);
          if(w>0){
            dispatch('economy','OMEGA_RESOURCE_ECON_WORKER_FLOW',c,{amount:w,saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('WORKER_FLOW','BUYER_SALE',sale.saleId,compId)});
            dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:compId,amount:w,direction:'DEBIT',category:'WORKER_INCOME',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','BUYER_SALE',sale.saleId,compId,'DEBIT','WORKER_INCOME')});
          }
          if(t>0){
            dispatch('transport','OMEGA_RESOURCE_ECON_TRANSPORT_REVENUE',c,{amount:t,saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('TRANSPORT_FLOW','BUYER_SALE',sale.saleId,compId)});
            dispatch('economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW',c,{companyId:compId,amount:t,direction:'DEBIT',category:'TRANSPORT',saleId:sale.saleId,idempotencyKey:financialIdempotencyKey('COMPANY_FLOW','BUYER_SALE',sale.saleId,compId,'DEBIT','TRANSPORT')});
          }
        });
      }
      dispatch('trade','OMEGA_RESOURCE_ECON_RECORD_DOMESTIC_SALE',c,{sale:sale,correlationId:sale.saleId,idempotencyKey:financialIdempotencyKey('DOMESTIC_SALE',sale.saleId)});
      var settlementRecord={
        settlementId:sid,orderId:order.orderId,saleId:sale.saleId,countryId:c,buyerType:order.buyerType,buyerId:order.buyerId,
        resourceId:rid,quantity:targetQty,unitPrice:unitPrice,totalValue:gross,treasuryDebited:treasuryDebited,
        ownershipResolved:ownershipResolved,sourceBatchIds:batchIds,priceAuthority:priceSource,turn:turn(),
        status:sale.status
      };
      dispatch('trade','OMEGA_RESOURCE_ECON_RECORD_BUYER_SETTLEMENT',c,{settlement:settlementRecord,correlationId:sid});
      order.fulfilledQuantity=(num(order.fulfilledQuantity)||0)+targetQty;
      order.remainingQuantity=Math.max(0,rem-targetQty);
      if(order.budgetAvailable!=null)order.budgetAvailable=Math.max(0,(num(order.budgetAvailable)||0)-gross);
      order.lastSettledTurn=turn();
      order.lastSaleId=sale.saleId;
      order.status=order.remainingQuantity<=1e-6?'SETTLED':'PARTIALLY_SETTLED';
      order.reason=null;
      settled++;
      settlements.push(settlementRecord);
      emit('OMEGA_RESOURCE_BUYER_ORDER_SETTLED',c,settlementRecord,'trade');
    });
    dispatch('trade','OMEGA_RESOURCE_ECON_UPDATE_BUYER_ORDERS',c,{orders:orders,correlationId:'BUYER-ORDERS-'+turn()+'-'+c});
    return{countryId:c,turn:turn(),processed:orders.length,settled:settled,blocked:blocked,settlements:settlements,orders:orders};
  }


  function stockFlowSnapshot(ctx,c){
    var resource={
      inventory:ctx.stateTransaction.get('resource.inventory'),
      inventoryUnits:ctx.stateTransaction.get('resource.inventoryUnits'),
      batches:ctx.stateTransaction.get('resource.batches')
    };
    var inventory=resource.inventory&&typeof resource.inventory==='object'&&!Array.isArray(resource.inventory)
      ?resource.inventory:null;
    var units=resource.inventoryUnits&&typeof resource.inventoryUnits==='object'?resource.inventoryUnits:{};
    var batches=Array.isArray(resource.batches)?resource.batches:[];
    var assets=ctx.stateTransaction.get('economy.productionAssets')||[];
    var byIdentity=new Map(),batchTotals=new Map(),complete=!!inventory;
    function unitFor(resourceId){
      var keys=Object.keys(units).filter(function(key){return tok(key)===tok(resourceId);});
      var observed=keys.map(function(key){return String(units[key]||'').trim();}).filter(Boolean);
      if(new Set(observed).size===1)return observed[0];
      var candidates=[];
      batches.forEach(function(batch){
        if(tok(batch&&(batch.resourceId||batch.materialIdentity))!==tok(resourceId))return;
        var unit=String(batch&&batch.unit||'').trim();
        if(unit&&candidates.indexOf(unit)<0)candidates.push(unit);
      });
      return candidates.length===1?candidates[0]:null;
    }
    function add(resourceId,unit,quantity){
      var name=String(resourceId||'').trim(),q=num(quantity),u=String(unit||'').trim();
      if(!name||q===null||q<0){complete=false;return;}
      if(!u){if(q>1e-9)complete=false;return;}
      var key=name+'\u0000'+u,row=byIdentity.get(key)||{resourceId:name,unit:u,quantity:0};
      row.quantity+=q;byIdentity.set(key,row);
    }
    var inactive=new Set(['CONSUMED','SOLD','TRANSFERRED_OUT','EXHAUSTED','DECOMMISSIONED']);
    batches.forEach(function(batch){
      if(inactive.has(String(batch&&batch.status||'').toUpperCase()))return;
      var rid=String(batch&&(batch.resourceId||batch.materialIdentity)||'').trim(),
        quantity=num(batch&&(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity));
      if(!rid||quantity===null||quantity<0){complete=false;return;}
      if(quantity<=1e-9)return;
      var key=tok(rid);batchTotals.set(key,(batchTotals.get(key)||0)+quantity);
      add(rid,batch.unit,quantity);
    });
    if(inventory){
      var seen=new Set();
      Object.keys(inventory).forEach(function(key){
        var quantity=num(inventory[key]),normalized=tok(key);
        if(!normalized||quantity===null||quantity<0){complete=false;return;}
        if(seen.has(normalized))complete=false;
        seen.add(normalized);
        var tracked=batchTotals.get(normalized)||0;
        if(tracked>1e-9){if(quantity>tracked+1e-6)complete=false;return;}
        add(key,unitFor(key),quantity);
      });
    }
    (Array.isArray(assets)?assets:[]).forEach(function(asset){
      var stock=asset&&asset.inputInventory&&typeof asset.inputInventory==='object'?asset.inputInventory:{},
        lots=Array.isArray(asset&&asset.inputBatchLots)?asset.inputBatchLots:[];
      Object.keys(stock).forEach(function(resourceId){
        var total=num(stock[resourceId]);
        if(total===null||total<0){complete=false;return;}
        var activeLots=lots.filter(function(lot){
          var status=String(lot&&lot.status||'').toUpperCase();
          return tok(lot&&(lot.resourceId||lot.materialIdentity))===tok(resourceId)&&
            !inactive.has(status)&&!['IN_TRANSIT','RESERVED'].includes(status);
        });
        var grouped=new Map(),lotTotal=0,bad=false;
        activeLots.forEach(function(lot){
          var quantity=num(lot&&(lot.remainingQuantity!=null?lot.remainingQuantity:lot.quantity)),
            unit=String(lot&&lot.unit||'').trim();
          if(quantity===null||quantity<0||!unit){bad=true;return;}
          lotTotal+=quantity;grouped.set(unit,(grouped.get(unit)||0)+quantity);
        });
        if(!bad&&Math.abs(lotTotal-total)<=1e-6){
          grouped.forEach(function(quantity,unit){add(resourceId,unit,quantity);});
        }else if(total>1e-9){
          complete=false;add(resourceId,null,total);
        }
      });
    });
    return{complete:complete,identities:Array.from(byIdentity.values()).sort(function(a,b){
      return a.resourceId.localeCompare(b.resourceId)||a.unit.localeCompare(b.unit);
    }),countryId:c,turn:turn()};
  }
  function invalidateStockLossCoverage(ctx,source,turnNumber){
    var periodSnapshot=ctx.stateTransaction.get('resource.stockFlowPeriods'),
      periods=Array.isArray(periodSnapshot)?periodSnapshot:[];
    var periodId='GAME_TURN_'+String(turnNumber),period=periods.find(function(row){return String(row&&row.periodId||'')===periodId;});
    if(!period)return false;
    period.lossCoverageStatus='UNOBSERVED_SOURCE_COVERAGE_NOT_ATTESTED';
    period.lossCoverageInvalidatedTurn=turnNumber;
    period.lossCoverageInvalidationReason='NEW_PHYSICAL_STOCK_LOSS_EVENT';
    period.lossCoverageBySource=period.lossCoverageBySource||{};
    var key=String(source||'').toUpperCase();
    if(key&&period.lossCoverageBySource[key]){
      period.lossCoverageBySource[key]=Object.assign({},period.lossCoverageBySource[key],{
        status:'INVALIDATED_BY_NEW_LOSS_EVENT',invalidatedTurn:turnNumber
      });
    }
    ctx.stateTransaction.set('resource.stockFlowPeriods',periods);
    return true;
  }
  function appendStockLoss(ctx,row){
    var ledgerSnapshot=ctx.stateTransaction.get('resource.stockLossLedger'),
      ledger=Array.isArray(ledgerSnapshot)?ledgerSnapshot:[];
    var eventId=String(row&&row.eventId||'').trim();
    if(!eventId)return {accepted:false,reason:'STOCK_LOSS_EVENT_ID_REQUIRED'};
    var prior=ledger.find(function(item){return String(item&&item.eventId||'')===eventId;});
    if(prior){
      var same=String(prior.sourceType||'')===String(row.sourceType||'')&&
        String(prior.resourceId||'')===String(row.resourceId||'')&&
        Math.abs((num(prior.quantity)||0)-(num(row.quantity)||0))<=1e-9&&
        String(prior.sourceEventId||'')===String(row.sourceEventId||'');
      return same?{accepted:true,duplicate:true,event:prior}:{accepted:false,reason:'STOCK_LOSS_EVENT_IDEMPOTENCY_COLLISION',eventId:eventId};
    }
    var event=Object.assign({},clone(row),{
      eventId:eventId,turn:turn(),periodId:'GAME_TURN_'+String(turn()),
      status:'COMMITTED',evidenceAuthority:row.evidenceAuthority||'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'
    });
    ledger.push(event);
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    ctx.stateTransaction.set('resource.stockLossLedger',ledger);
    invalidateStockLossCoverage(ctx,event.sourceType,turn());
    return {accepted:true,event:event};
  }
  function captureStockFlowPeriodHandler(cmd,ctx){
    var c=canonical(ctx.countryId),t=turn(),periodId='GAME_TURN_'+String(t),
      existing=ctx.stateTransaction.get('resource.stockFlowPeriods'),
      // get() already returns an isolated transaction snapshot. Re-cloning this
      // growing ledger every day doubled the full historical traversal.
      periods=Array.isArray(existing)?existing:[];
    if(!c)return{accepted:false,reason:'STOCK_FLOW_COUNTRY_REQUIRED'};
    var alreadyCaptured=periods.find(function(row){return String(row&&row.periodId||'')===periodId;});
    if(alreadyCaptured){
      var existingLossLedger=ctx.stateTransaction.get('resource.stockLossLedger');
      if(!Array.isArray(existingLossLedger))ctx.stateTransaction.set('resource.stockLossLedger',[]);
      alreadyCaptured.lossCoverageBySource=alreadyCaptured.lossCoverageBySource||{
        STORAGE:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null},
        TRANSPORT:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null},
        PRODUCTION:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null}
      };
      ctx.stateTransaction.set('resource.stockFlowPeriods',periods);
      return{accepted:true,duplicate:true,status:'ALREADY_CAPTURED',periodId:periodId};
    }
    var snapshot=stockFlowSnapshot(ctx,c),previous=periods.length?periods[periods.length-1]:null;
    if(previous&&num(previous.turn)!==null&&num(previous.turn)<t){
      if(num(previous.turn)===t-1){
        previous.closingStockByIdentity=clone(snapshot.identities);
        previous.closingCoverageComplete=snapshot.complete;
        previous.closingCaptured=true;
        previous.closingCaptureSource='NEXT_TURN_PRE_MOVEMENT_SNAPSHOT';
        var losses=ctx.stateTransaction.get('resource.stockLossLedger');
        previous.stockLossLedgerRowsAtClosing=Array.isArray(losses)?losses.length:0;
        previous.lossLedgerClosingCaptured=true;
        previous.lossLedgerClosingSource='NEXT_TURN_PRE_MOVEMENT_SNAPSHOT';
      }else{
        previous.closingCaptured=false;previous.closingCaptureStatus='TURN_GAP_UNOBSERVED';
        previous.lossLedgerClosingCaptured=false;previous.lossLedgerClosingStatus='TURN_GAP_UNOBSERVED';
      }
    }
    var inventoryLedger=ctx.stateTransaction.get('resource.inventoryLedger'),
      lossLedger=ctx.stateTransaction.get('resource.stockLossLedger');
    if(!Array.isArray(lossLedger)){
      lossLedger=[];
      ctx.stateTransaction.set('resource.stockLossLedger',lossLedger);
    }
    periods.push({
      schemaVersion:1,periodId:periodId,turn:t,periodType:'GAME_TURN',
      openingStockByIdentity:clone(snapshot.identities),openingCoverageComplete:snapshot.complete,
      openingCaptured:true,openingCaptureSource:'BEFORE_FIRST_PHYSICAL_STOCK_MUTATION',
      inventoryLedgerRowsAtOpening:Array.isArray(inventoryLedger)?inventoryLedger.length:0,
      stockLossLedgerRowsAtOpening:Array.isArray(lossLedger)?lossLedger.length:0,
      lossCoverageStatus:'UNOBSERVED_NO_AUTHORITATIVE_LOSS_LEDGER',
      lossCoverageBySource:{
        STORAGE:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null},
        TRANSPORT:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null},
        PRODUCTION:{status:'UNOBSERVED',lossEventsObserved:0,attestedTurn:null}
      }
    });
    while(periods.length>32)periods.shift();
    ctx.stateTransaction.set('resource.stockFlowPeriods',periods);
    return{accepted:true,status:'CAPTURED',periodId:periodId,openingCoverageComplete:snapshot.complete};
  }
  function writeOffInventoryHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},c=canonical(ctx.countryId),eventId=String(p.eventId||'').trim(),
      rid=String(p.resourceId||'').trim(),q=num(p.quantity),reason=String(p.reason||'').trim();
    if(!c||!eventId||!rid||q===null||q<=0||!reason)return{accepted:false,reason:'STOCK_WRITE_OFF_INPUT_INVALID'};
    var existing=ctx.stateTransaction.peek('resource.stockLossLedger')||[];
    var prior=existing.find(function(row){return String(row&&row.eventId||'')===eventId;});
    if(prior){
      if(String(prior.resourceId||'')!==rid||Math.abs((num(prior.quantity)||0)-q)>1e-9||
        String(prior.reason||'')!==reason)return{accepted:false,reason:'STOCK_LOSS_EVENT_IDEMPOTENCY_COLLISION'};
      return{accepted:true,duplicate:true,noStateChangeAccepted:true,event:clone(prior)};
    }
    var invBefore=ctx.stateTransaction.peek('resource.inventory')||{},
      invKey=resolveInventoryKey(invBefore,null,rid),
      available=invKey===undefined?null:num(invBefore[invKey]);
    if(available===null||available+1e-9<q)return{accepted:false,reason:'STOCK_WRITE_OFF_INVENTORY_INSUFFICIENT',resourceId:rid,requested:q,available:available===null?0:available};
    var rawBefore=ctx.stateTransaction.peek('resource.warehouse')||null,
      processedBefore=ctx.stateTransaction.peek('resource.processedWarehouse')||null,
      rawBoundary=boundary()?.validateWarehouse?.(rawBefore,c),
      processedBoundary=boundary()?.validateWarehouse?.(processedBefore,c);
    if(rawBoundary&&!rawBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',detail:clone(rawBoundary)};
    if(processedBoundary&&!processedBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_PROCESSED_WAREHOUSE_BREACH',detail:clone(processedBoundary)};
    var raw=rawBefore,processed=processedBefore,
      network=ctx.stateTransaction.peek('resource.industrialNetwork')||{},
      batchesBefore=ctx.stateTransaction.peek('resource.batches'),
      batches=Array.isArray(batchesBefore)?batchesBefore.slice():[],maps=consumptionLedgerMaps(network,c,batches),lotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{},
      lots=copyMapShallow(lotsBefore),rawBudget=warehouseFreeQuantity(rawBefore,rid),
      processedBudget=warehouseFreeQuantity(processedBefore,rid),remaining=q,rawDebit=0,processedDebit=0,used=[];
    for(var i=0;i<batches.length&&remaining>1e-9;i++){
      var batch=batches[i],batchResource=String(batch&&(batch.resourceId||batch.materialIdentity)||'');
      if(tok(batchResource)!==tok(rid))continue;
      var batchId=String(batch&&batch.batchId||''),stage=String(batch&&batch.stage||'RAW').toUpperCase(),
        isProcessed=['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'].includes(stage),
        batchRemaining=num(batch&&(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity));
      if(batchRemaining===null||batchRemaining<=0)continue;
      var held=Math.max(0,num(maps.reservedByBatch[batchId])||0),
        physical=batchInventoryQuantity(batch,maps.flowByBatch,maps.factoryInTransitByBatch),
        free=Math.max(0,Math.min(batchRemaining,physical-held));
      free=Math.min(free,isProcessed?processedBudget:rawBudget);
      if(free<=1e-9)continue;
      var take=Math.min(free,remaining),after=Math.max(0,batchRemaining-take);
      batches[i]=Object.assign({},batch,{remainingQuantity:after,status:after>0?'PARTIALLY_WRITTEN_OFF':'WRITTEN_OFF',
        lastMovementTurn:turn(),lastMovementType:'STOCK_LOSS'});
      if(isProcessed){processedDebit+=take;processedBudget-=take;}else{rawDebit+=take;rawBudget-=take;}
      remaining-=take;
      if(batchId&&lots[batchId]){
        lots[batchId]=Object.assign({},lots[batchId],{remainingQuantity:after,
          status:after>0?'PARTIALLY_WRITTEN_OFF':'WRITTEN_OFF',lastMovementTurn:turn(),lastMovementType:'STOCK_LOSS'});
      }
      used.push({batchId:batchId||null,quantity:take,stage:stage,warehouseId:batch.warehouseId||null});
    }
    if(remaining>1e-9)return{accepted:false,reason:'STOCK_WRITE_OFF_NOT_FREE_PHYSICAL_STOCK',
      resourceId:rid,requested:q,allocatable:q-remaining,unavailableOrReserved:remaining};
    var nextQuantity=Math.max(0,available-q);
    if(!stageInventoryQuantity(ctx,invBefore,invKey,nextQuantity))
      return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID',resourceId:rid};
    function debitWarehouse(warehouse,amount){
      if(!warehouse||amount<=1e-9)return warehouse;
      var book=Object.assign({},warehouse.availableByResource||{}),
        key=Object.keys(book).find(function(name){return tok(name)===tok(rid);})||rid;
      book[key]=Math.max(0,(num(book[key])||0)-amount);
      return Object.assign({},warehouse,{availableByResource:book,lastMovementTurn:turn(),lastMovementType:'STOCK_LOSS'});
    }
    raw=debitWarehouse(raw,rawDebit);processed=debitWarehouse(processed,processedDebit);
    var ledgerRows=ctx.stateTransaction.peek('resource.inventoryLedger'),
      ledger=Array.isArray(ledgerRows)?ledgerRows.slice():[];
    var event={eventId:eventId,sourceEventId:eventId,sourceType:'STORAGE',lossType:'STORAGE',
      resourceId:rid,quantity:q,unit:p.unit||null,reason:reason,used:used,
      evidenceAuthority:p.evidenceAuthority||'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'};
    var appended=appendStockLoss(ctx,event);
    if(!appended.accepted)return appended;
    ledger.push({type:'STORAGE_LOSS_COMMITTED',eventId:eventId,resourceId:rid,quantity:q,reason:reason,
      unit:p.unit||null,turn:turn(),periodId:'GAME_TURN_'+String(turn()),batchAllocations:used});
    while(ledger.length>(num(rules().runtime.maxLedgerEntries)||2048))ledger.shift();
    ctx.stateTransaction.set('resource.batches',batches);
    ctx.stateTransaction.set('resource.inventoryLots',lots);
    ctx.stateTransaction.set('resource.inventoryLedger',ledger);
    if(raw)ctx.stateTransaction.set('resource.warehouse',raw);
    if(processed)ctx.stateTransaction.set('resource.processedWarehouse',processed);
    emit('OMEGA_RESOURCE_INVENTORY_CHANGED',c,{resourceId:rid,delta:-q,eventId:eventId,type:'STORAGE_LOSS_COMMITTED'},'resource');
    return{accepted:true,eventId:eventId,resourceId:rid,quantity:q,used:used};
  }
  function processStorageDeteriorationHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},policy=p.policy||{},c=canonical(ctx.countryId),t=turn();
    if(policy.simulationOnly!==true)return{accepted:false,reason:'STORAGE_DETERIORATION_POLICY_MUST_BE_SIMULATION_ONLY'};
    var inventory=ctx.stateTransaction.peek('resource.inventory')||{},
      batchesBefore=ctx.stateTransaction.peek('resource.batches'),
      batches=Array.isArray(batchesBefore)?batchesBefore:[],
      known=Array.isArray(p.knownResourceIds)?p.knownResourceIds:[],
      profiles=policy.profiles&&typeof policy.profiles==='object'?policy.profiles:{},
      defaultProfile=policy.defaultProfile&&typeof policy.defaultProfile==='object'?policy.defaultProfile:{},
      observationRows=ctx.stateTransaction.peek('resource.storageDeteriorationLedger'),
      observations=Array.isArray(observationRows)?observationRows.slice():[],
      seen={},measured=0,measuredZero=0,lossEventsCommitted=0;
    var resourceIds=known.slice();
    Object.keys(inventory).forEach(function(rid){if(!resourceIds.some(function(value){return tok(value)===tok(rid);}))resourceIds.push(rid);});
    resourceIds=resourceIds.slice(0,64);
    var fractionalByBatch={};
    batches.forEach(function(batch){
      if(!batch||!batch.batchId||!batch.resourceId)return;
      var profileKey=Object.keys(profiles).find(function(key){return tok(key)===tok(batch.resourceId);}),
        profile=profileKey?profiles[profileKey]:defaultProfile,
        grace=Math.max(0,Math.floor(num(profile.graceTurns)||0)),
        rate=Math.max(0,num(profile.lossRatePerEligibleTurn)||0),
        created=num(batch.createdTurn!=null?batch.createdTurn:batch.timestampTurn),
        age=created===null?null:t-created,
        eligible=age===null?0:Math.max(0,age-grace),
        priorCarry=Math.max(0,num(batch.storageLossFractionalCarry)||0),
        remaining=Math.max(0,num(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity)||0),
        exact=remaining*rate*eligible+priorCarry,
        loss=Math.min(remaining,Math.floor(exact*1000000+1e-7)/1000000),
        carry=Math.max(0,exact-loss);
      if(eligible<=0||remaining<=0)carry=priorCarry;
      fractionalByBatch[batch.batchId]={loss:loss,carry:carry,resourceId:batch.resourceId,profileClass:profile.class||'UNKNOWN'};
    });
    var writeOffPayloads=[];
    resourceIds.forEach(function(rid){
      var key=tok(rid);
      if(seen[key])return;seen[key]=true;
      var matching=batches.filter(function(batch){return tok(batch&&batch.resourceId)===key;}),
        positive=matching.map(function(batch){return fractionalByBatch[batch.batchId]||{loss:0,carry:0};})
          .reduce(function(sum,row){return sum+row.loss;},0),
        eventId='STORAGE-DETERIORATION:'+c+':'+t+':'+key;
      if(observations.some(function(row){return String(row&&row.eventId||'')===eventId;}))return;
      measured++;
      var row={eventId:eventId,countryId:c,resourceId:rid,turn:t,periodId:'GAME_TURN_'+String(t),
        status:positive>1e-9?'MEASURED_EVENTS':'MEASURED_ZERO',
        measuredQuantity:positive,unit:null,policyId:policy.policyId||'UNKNOWN',
        simulationOnly:true,eligibleBatchCount:matching.length,reason:'POLICY_BASED_STORAGE_OBSERVATION'};
      observations.push(row);
      if(positive>1e-9){
        writeOffPayloads.push({eventId:eventId,resourceId:rid,quantity:positive,
          reason:'AUTOMATIC_STORAGE_DETERIORATION',unit:null,
          evidenceAuthority:'ATOMIC_AUTOMATIC_STORAGE_DETERIORATION'});
        lossEventsCommitted++;
      }else measuredZero++;
    });
    // Commit observations and fractional carry in the same country transaction as losses.
    for(var i=0;i<writeOffPayloads.length;i++){
      var result=writeOffInventoryHandler({payload:writeOffPayloads[i]},
        {countryId:c,stateTransaction:ctx.stateTransaction});
      if(!result||result.accepted!==true)return{accepted:false,reason:'STORAGE_DETERIORATION_WRITE_OFF_FAILED',detail:result};
    }
    // Re-read the post-write-off batch ledger before adding fractional carry.
    // Starting from the pre-write-off snapshot here would silently restore stock.
    var persistedBatches=ctx.stateTransaction.peek('resource.batches'),
      updatedBatches=Array.isArray(persistedBatches)?persistedBatches.slice():batches.slice();
    updatedBatches.forEach(function(batch,index){
      var carry=fractionalByBatch[batch&&batch.batchId];
      if(!carry)return;
      updatedBatches[index]=Object.assign({},batch,{storageLossFractionalCarry:carry.carry,
        lastStorageDeteriorationTurn:t,storageDeteriorationProfileClass:carry.profileClass});
    });
    ctx.stateTransaction.set('resource.batches',updatedBatches);
    ctx.stateTransaction.set('resource.storageDeteriorationLedger',observations);
    return{accepted:true,measured:measured,measuredZero:measuredZero,lossEventsCommitted:lossEventsCommitted,
      observations:observations.slice(-measured),turn:t,simulationOnly:true};
  }
  function shipmentLossHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},c=canonical(ctx.countryId),eventId=String(p.eventId||'').trim(),
      shipmentId=String(p.shipmentId||'').trim(),rid=String(p.resourceId||'').trim(),q=num(p.quantity);
    if(!c||!eventId||!shipmentId||!rid||q===null||q<=0)return{accepted:false,reason:'SHIPMENT_LOSS_INPUT_INVALID'};
    var existingRows=ctx.stateTransaction.peek('resource.stockLossLedger'),
      existing=Array.isArray(existingRows)?existingRows:[];
    var prior=existing.find(function(row){return String(row&&row.eventId||'')===eventId;});
    if(prior){
      if(String(prior.shipmentId||'')!==shipmentId||String(prior.resourceId||'')!==rid||
        Math.abs((num(prior.quantity)||0)-q)>1e-9)return{accepted:false,reason:'STOCK_LOSS_EVENT_IDEMPOTENCY_COLLISION'};
      return{accepted:true,duplicate:true,noStateChangeAccepted:true,event:clone(prior),remainingShipmentQuantity:prior.remainingShipmentQuantity};
    }
    var network=clone(ctx.stateTransaction.peek('resource.industrialNetwork')||{}),
      shipments=Array.isArray(network.shipments)?network.shipments:[],
      shipmentIndex=shipments.findIndex(function(row){return String(row&&row.shipmentId||'')===shipmentId;});
    if(shipmentIndex<0)return{accepted:false,reason:'SHIPMENT_LOSS_SHIPMENT_NOT_FOUND',shipmentId:shipmentId};
    var shipment=Object.assign({},shipments[shipmentIndex]),shipmentType=String(shipment.shipmentType||'').toUpperCase(),
      shipmentQty=num(shipment.quantity),batchId=String(shipment.batchId||''),
      shipmentResource=String(shipment.resourceId||'');
    if(tok(shipmentResource)!==tok(rid))return{accepted:false,reason:'SHIPMENT_LOSS_RESOURCE_MISMATCH'};
    if(shipmentQty===null||q>shipmentQty+1e-9)return{accepted:false,reason:'SHIPMENT_LOSS_EXCEEDS_REMAINING_CARGO',
      remainingShipmentQuantity:shipmentQty,requested:q};
    var isMineHaul=shipmentType==='MINE_TO_WAREHOUSE',
      isProcessed=shipmentType==='FACTORY_INPUT'||String(shipment.sourceWarehouseId||shipment.warehouseId||'').toUpperCase().includes('PROCESSED'),
      warehousePath=isProcessed?'resource.processedWarehouse':'resource.warehouse',
      warehouseBefore=ctx.stateTransaction.peek(warehousePath)||null,
      warehouse=warehouseBefore,
      invBefore=ctx.stateTransaction.peek('resource.inventory')||{},
      inventoryKey=resolveInventoryKey(invBefore,null,rid),
      batchesBefore=ctx.stateTransaction.peek('resource.batches'),batches=Array.isArray(batchesBefore)?batchesBefore.slice():[],
      lotsBefore=ctx.stateTransaction.peek('resource.inventoryLots')||{},lots=copyMapShallow(lotsBefore);
    var resourceBoundary=boundary()?.validateResourceCollection?.(batches,c);
    if(resourceBoundary&&!resourceBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_RESOURCE_BREACH',detail:clone(resourceBoundary)};
    var sourceWarehouseBoundary=boundary()?.validateWarehouse?.(warehouse,c);
    if(sourceWarehouseBoundary&&!sourceWarehouseBoundary.ok)return{accepted:false,reason:'CROSS_COUNTRY_WAREHOUSE_BREACH',detail:clone(sourceWarehouseBoundary)};
    var batchIndex=batchId?batches.findIndex(function(row){return String(row&&row.batchId||'')===batchId;}):-1;
    if(batchIndex<0)return{accepted:false,reason:'SHIPMENT_LOSS_SOURCE_BATCH_NOT_FOUND',batchId:batchId};
    var batch=batches[batchIndex],batchRemaining=num(batch.remainingQuantity!=null?batch.remainingQuantity:batch.quantity);
    if(batchRemaining===null||batchRemaining+1e-9<q)return{accepted:false,reason:'SHIPMENT_LOSS_EXCEEDS_BATCH_REMAINDER'};
    var lostEvents=Array.isArray(shipment.lossEvents)?shipment.lossEvents.slice():[];
    if(lostEvents.some(function(row){return String(row&&row.eventId||'')===eventId;}))return{accepted:false,reason:'SHIPMENT_LOSS_EVENT_DUPLICATE'};
    var unitBridge=shipment.unitBridge||{},bridgeFactor=num(unitBridge.factor),
      targetLoss=bridgeFactor!==null? q*bridgeFactor : q;
    var afterBatch=batchRemaining-q;
    batches[batchIndex]=Object.assign({},batch,{remainingQuantity:afterBatch,
      status:afterBatch>0?'PARTIALLY_LOST':'LOST',lastMovementTurn:turn(),lastMovementType:'TRANSPORT_LOSS'});
    if(lots[batchId]){
      lots[batchId]=Object.assign({},lots[batchId],{remainingQuantity:Math.max(0,(num(lots[batchId].remainingQuantity)||0)-q),
        status:afterBatch>0?'PARTIALLY_LOST':'LOST',lastMovementTurn:turn(),lastMovementType:'TRANSPORT_LOSS'});
    }
    var flowRows=Array.isArray(network.siteFlowLedger)?network.siteFlowLedger.slice():[],
      flowIndex=flowRows.findIndex(function(row){return String(row&&row.batchId||'')===batchId;});
    if(isMineHaul){
      if(flowIndex>=0){
        var flow=Object.assign({},flowRows[flowIndex]);
        flow.mineHeldQuantity=Math.max(0,(num(flow.mineHeldQuantity)||0)-q);
        flow.lastMineHeldLossTurn=turn();flowRows[flowIndex]=flow;
      }
    }else{
      var inventoryAvailable=num(invBefore[inventoryKey]);
      if(inventoryAvailable===null||inventoryAvailable+1e-9<q)
        return{accepted:false,reason:'SHIPMENT_LOSS_INVENTORY_INSUFFICIENT'};
      if(!warehouse)return{accepted:false,reason:'SHIPMENT_LOSS_SOURCE_WAREHOUSE_UNAVAILABLE'};
      var available=warehouse.availableByResource||{},reserved=warehouse.reservedByResource||{},
        stockKey=Object.keys(available).find(function(key){return tok(key)===tok(rid);})||rid,
        reserveKey=Object.keys(reserved).find(function(key){return tok(key)===tok(rid);})||rid,
        totalAvailable=num(available[stockKey]),totalReserved=num(reserved[reserveKey])||0;
      if(totalAvailable===null||totalAvailable+1e-9<q||totalReserved+1e-9<q)
        return{accepted:false,reason:'SHIPMENT_LOSS_WAREHOUSE_RESERVATION_MISMATCH',
          available:totalAvailable,reserved:totalReserved,requested:q};
      var inventoryNextQuantity=Math.max(0,inventoryAvailable-q);
      if(!stageInventoryQuantity(ctx,invBefore,inventoryKey,inventoryNextQuantity))
        return{accepted:false,reason:'RESOURCE_INVENTORY_KEY_INVALID',resourceId:rid};
      var nextAvailable=Object.assign({},available),nextReserved=Object.assign({},reserved);
      nextAvailable[stockKey]=Math.max(0,totalAvailable-q);
      nextReserved[reserveKey]=Math.max(0,totalReserved-q);
      warehouse=Object.assign({},warehouse,{availableByResource:nextAvailable,reservedByResource:nextReserved,
        lastMovementTurn:turn(),lastMovementType:'TRANSPORT_LOSS'});
      if(network.reservations&&network.reservations[shipmentId]){
        var reservations=Object.assign({},network.reservations),
          oldReservation=reservations[shipmentId],
          reservation=typeof oldReservation==='number'?{quantity:oldReservation}:Object.assign({},oldReservation);
        reservation.quantity=Math.max(0,(num(reservation.quantity)||0)-q);
        if(reservation.quantity<=1e-9)reservation.status='RELEASED';
        reservations[shipmentId]=reservation;network.reservations=reservations;
      }
    }
    shipment.quantity=Math.max(0,shipmentQty-q);
    shipment.lostQuantity=(num(shipment.lostQuantity)||0)+q;
    if(bridgeFactor!==null)shipment.targetQuantity=Math.max(0,(num(shipment.targetQuantity)||0)-targetLoss);
    lostEvents.push({eventId:eventId,sourceEventId:shipmentId,resourceId:rid,quantity:q,targetQuantity:targetLoss,
      unit:p.unit||shipment.unit||null,reason:String(p.reason||'CONFIRMED_CARGO_LOSS'),turn:turn(),
      evidenceAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'});
    shipment.lossEvents=lostEvents;
    shipment.lastLossTurn=turn();
    shipment.lossMeasurementStatus='MEASURED_EVENTS';
    shipment.lossMeasurementAuthority='OMEGA_RESOURCE_ECONOMY_RUNTIME_V2';
    shipment.lossMeasurementBasis='CONFIRMED_CARGO_LOSS_EVENTS';
    shipment.lossMeasurementTurn=turn();
    shipment.lossMeasurementComplete=false;
    shipments[shipmentIndex]=shipment;network.shipments=shipments;
    if(flowIndex>=0){network.siteFlowLedger=flowRows;}
    var event={eventId:eventId,sourceEventId:shipmentId,sourceType:'TRANSPORT',lossType:'TRANSPORT',
      shipmentId:shipmentId,batchId:batchId,resourceId:rid,quantity:q,unit:p.unit||shipment.unit||null,
      reason:String(p.reason||'CONFIRMED_CARGO_LOSS'),
      evidenceAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'};
    var appended=appendStockLoss(ctx,event);
    if(!appended.accepted)return appended;
    var inventoryLedgerRows=ctx.stateTransaction.peek('resource.inventoryLedger'),
      inventoryLedger=Array.isArray(inventoryLedgerRows)?inventoryLedgerRows.slice():[];
    inventoryLedger.push({type:'TRANSPORT_LOSS_COMMITTED',eventId:eventId,shipmentId:shipmentId,batchId:batchId,
      resourceId:rid,quantity:q,turn:turn(),periodId:'GAME_TURN_'+String(turn()),shipmentType:shipmentType});
    while(inventoryLedger.length>(num(rules().runtime.maxLedgerEntries)||2048))inventoryLedger.shift();
    ctx.stateTransaction.set('resource.batches',batches);ctx.stateTransaction.set('resource.inventoryLots',lots);
    if(!isMineHaul)ctx.stateTransaction.set(warehousePath,warehouse);
    ctx.stateTransaction.set('resource.industrialNetwork',network);
    ctx.stateTransaction.set('resource.inventoryLedger',inventoryLedger);
    emit('OMEGA_RESOURCE_INVENTORY_CHANGED',c,{eventId:eventId,shipmentId:shipmentId,resourceId:rid,delta:isMineHaul?0:-q,
      type:'TRANSPORT_LOSS_COMMITTED'},'resource');
    return{accepted:true,eventId:eventId,shipmentId:shipmentId,quantity:q,
      remainingShipmentQuantity:shipment.quantity,remainingBatchQuantity:afterBatch};
  }
  function attestStockLossCoverageHandler(cmd,ctx){
    var p=cmd&&cmd.payload||{},source=String(p.source||'').toUpperCase(),c=canonical(ctx.countryId),t=turn(),
      periodSnapshot=ctx.stateTransaction.get('resource.stockFlowPeriods'),
      periods=Array.isArray(periodSnapshot)?periodSnapshot:[],
      periodId='GAME_TURN_'+String(t),period=periods.find(function(row){return String(row&&row.periodId||'')===periodId;});
    if(['STORAGE','TRANSPORT','PRODUCTION'].indexOf(source)<0)return{accepted:false,reason:'STOCK_LOSS_COVERAGE_SOURCE_INVALID'};
    if(!period)return{accepted:false,reason:'STOCK_FLOW_PERIOD_NOT_CAPTURED',periodId:periodId};
    var errors=[],observed=0,lossLedgerSnapshot=ctx.stateTransaction.get('resource.stockLossLedger'),
      lossLedger=Array.isArray(lossLedgerSnapshot)?lossLedgerSnapshot:[];
    if(source==='STORAGE'){
      var rows=Array.isArray(ctx.stateTransaction.get('resource.storageDeteriorationLedger'))
        ?ctx.stateTransaction.get('resource.storageDeteriorationLedger'):[];
      var scoped=rows.filter(function(row){return num(row.turn)===t;});
      if(scoped.length===0)errors.push('STORAGE_LOSS_MEASUREMENT_UNOBSERVED_FOR_TURN');
      scoped.forEach(function(row){if(!['MEASURED_ZERO','MEASURED_EVENTS'].includes(String(row.status||'')))errors.push('STORAGE_LOSS_MEASUREMENT_UNOBSERVED:'+row.resourceId);});
      observed=lossLedger.filter(function(row){return String(row.sourceType||'').toUpperCase()==='STORAGE'&&num(row.turn)===t;}).length;
    }else if(source==='TRANSPORT'){
      var network=ctx.stateTransaction.get('resource.industrialNetwork')||{},
        shipments=Array.isArray(network.shipments)?network.shipments:[];
      var active=shipments.filter(function(row){return ['MINE_TO_WAREHOUSE','RAW_TO_FACTORY','WAREHOUSE_TO_FACTORY','FACTORY_INPUT'].includes(String(row.shipmentType||'').toUpperCase())&&
        ['IN_TRANSIT','DELIVERED','DELIVERED_TO_FACTORY','COMPLETED'].includes(String(row.status||'').toUpperCase());});
      active.forEach(function(row){
        var type=String(row.shipmentType||'').toUpperCase();
        if(type==='MINE_TO_WAREHOUSE'&&Array.isArray(row.lossEvents)&&row.lossEvents.length)return;
        if(!['MEASURED_EVENTS','MEASURED_ZERO'].includes(String(row.lossMeasurementStatus||'')))
          errors.push('TRANSPORT_LOSS_MEASUREMENT_UNOBSERVED:'+String(row.shipmentId||'UNKNOWN'));
      });
      observed=lossLedger.filter(function(row){return String(row.sourceType||'').toUpperCase()==='TRANSPORT'&&num(row.turn)===t;}).length;
    }else{
      var inventoryLedgerSnapshot=ctx.stateTransaction.get('resource.inventoryLedger'),
        inventoryLedger=Array.isArray(inventoryLedgerSnapshot)?inventoryLedgerSnapshot:[];
      var productionRows=inventoryLedger.filter(function(row){
        return ['PRODUCTION_TRANSACTION_COMMITTED','FACTORY_MULTI_INPUT_PROCESSING_COMMITTED']
          .includes(String(row.type||''))&&num(row.turn)===t;
      });
      productionRows.forEach(function(row){
        if(!['MEASURED_EVENTS','MEASURED_ZERO'].includes(String(row.lossMeasurementStatus||'')))
          errors.push('PRODUCTION_LOSS_MEASUREMENT_UNOBSERVED:'+String(row.transactionId||'UNKNOWN'));
      });
      var residue=ctx.stateTransaction.get('resource.productionResidueLedger');
      (Array.isArray(residue)?residue:[]).filter(function(row){return num(row.turn)===t;}).forEach(function(row){
        if(!['MEASURED_EVENTS','MEASURED_ZERO'].includes(String(row.status||'')))
          errors.push('PRODUCTION_RESIDUE_MEASUREMENT_UNOBSERVED:'+String(row.transactionId||'UNKNOWN'));
        observed+=Array.isArray(row.measurements)?row.measurements.length:0;
      });
      observed+=lossLedger.filter(function(row){return String(row.sourceType||'').toUpperCase()==='PRODUCTION'&&num(row.turn)===t;}).length;
    }
    var coverageStatus=errors.length?'PARTIAL':'COMPLETE',
      coverage={status:coverageStatus,source:source,lossEventsObserved:observed,
        integrityErrors:errors,attestedTurn:t,authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'};
    period.lossCoverageBySource=period.lossCoverageBySource||{};
    period.lossCoverageBySource[source]=coverage;
    var allSources=['STORAGE','TRANSPORT','PRODUCTION'];
    var allComplete=allSources.every(function(key){return period.lossCoverageBySource[key]&&period.lossCoverageBySource[key].status==='COMPLETE';});
    period.lossCoverageStatus=allComplete?'COMPLETE':'PARTIAL';
    period.lastLossCoverageAttestedTurn=t;
    ctx.stateTransaction.set('resource.stockFlowPeriods',periods);
    return{accepted:true,coverageStatus:coverageStatus,source:source,lossEventsObserved:observed,
      integrityErrors:errors,periodId:periodId};
  }
  function installHandlers(){
    var m=interop();
    var list=[
      ['OMEGA_RESOURCE_ECON_RECONCILE_INVENTORY','resource',reconcileHandler],
      ['OMEGA_RESOURCE_ECON_REGISTER_BATCH','resource',registerBatchHandler],
      ['OMEGA_RESOURCE_ECON_ACCRUE_NPC_AGGREGATE_OUTPUT','resource',npcAggregateOutputHandler],
      ['OMEGA_RESOURCE_ECON_CONSUME_INVENTORY','resource',consumeHandler],
      ['OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH','resource',consumeInventoryBatchHandler],
      ['OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME','resource',demandRuntimePublishHandler],
      ['OMEGA_RESOURCE_ECON_ADD_INVENTORY','resource',addInventoryHandler],
      ['OMEGA_RESOURCE_ECON_APPLY_PRODUCTION','resource',applyProductionHandler],
      ['OMEGA_RESOURCE_ECON_CAPTURE_STOCK_FLOW_PERIOD','resource',captureStockFlowPeriodHandler],
      ['OMEGA_RESOURCE_ECON_WRITE_OFF_INVENTORY','resource',writeOffInventoryHandler],
      ['OMEGA_RESOURCE_ECON_PROCESS_STORAGE_DETERIORATION','resource',processStorageDeteriorationHandler],
      ['OMEGA_RESOURCE_ECON_RECORD_SHIPMENT_LOSS','resource',shipmentLossHandler],
      ['OMEGA_RESOURCE_ECON_ATTEST_STOCK_LOSS_COVERAGE','resource',attestStockLossCoverageHandler],
      ['OMEGA_RESOURCE_ECON_PUBLISH_RESOURCE_RUNTIME','resource',publishResourceRuntimeHandler],
      ['OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY','economy',economyPublishHandler],
      ['OMEGA_RESOURCE_ECON_PUBLISH_CAPACITY_UPGRADE_REQUESTS','economy',publishCapacityUpgradeRequestsHandler],
      ['OMEGA_RESOURCE_ECON_FACTORY_INPUT_EVENT','economy',factoryInputEventHandler],
      ['OMEGA_RESOURCE_ECON_COMPANY_FLOW','economy',companyFlowHandler],
      ['OMEGA_RESOURCE_ECON_WORKER_FLOW','economy',flowHandler('economy.workerIncome','WORKER')],
      ['OMEGA_RESOURCE_ECON_SUPPLIER_FLOW','economy',flowHandler('economy.supplierRevenue','SUPPLIER')],
      ['OMEGA_RESOURCE_ECON_TRANSPORT_REVENUE','transport',flowHandler('transport.resourceRevenue','TRANSPORT')],
      ['OMEGA_RESOURCE_ECON_FISCAL_RECEIPT','finance',fiscalHandler],
      ['OMEGA_RESOURCE_ECON_FISCAL_RECEIPT_BATCH','finance',fiscalBatchHandler],
      ['OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_PENDING','finance',extractionFiscalPendingHandler],
      ['OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_PENDING_BATCH','finance',extractionFiscalPendingBatchHandler],
      ['OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_VALUED','finance',extractionFiscalValuedHandler],
      ['OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_VALUED_BATCH','finance',extractionFiscalValuedBatchHandler],
      ['OMEGA_RESOURCE_ECON_TRADE_CLEAR_TO_COMPANY','finance',financeClearHandler],
      ['OMEGA_RESOURCE_ECON_BUYER_TREASURY_DEBIT','finance',debitTreasuryBuyerHandler],
      ['OMEGA_RESOURCE_ECON_RECORD_DOMESTIC_SALE','trade',recordDomesticSaleHandler],
      ['OMEGA_RESOURCE_ECON_PUBLISH_OFFER_BOOK','trade',publishOffersHandler],
      ['OMEGA_RESOURCE_ECON_BUYER_ORDER','trade',buyerOrderHandler],
      ['OMEGA_RESOURCE_ECON_UPDATE_BUYER_ORDERS','trade',updateBuyerOrdersHandler],
      ['OMEGA_RESOURCE_ECON_RECORD_BUYER_SETTLEMENT','trade',recordBuyerSettlementHandler]
    ];
    var report={ready:false,registered:0,total:list.length,actionRegistrationWarnings:[],errors:[]};
    if(!m||typeof m.registerCommandHandler!=='function'){
      report.errors.push('MINISTRY_COMMAND_REGISTRY_UNAVAILABLE');handlerInstallReport=report;return false;
    }
    list.forEach(function(x){
      try{if(m.registerAction)m.registerAction(x[0],{actionId:x[0],stateOwnerMinistry:x[1],authority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2'});}
      catch(e){report.actionRegistrationWarnings.push({type:x[0],reason:String(e&&e.message||e)});}
      try{m.registerCommandHandler(x[0],x[1],x[2]);report.registered++;}
      catch(e){report.errors.push({type:x[0],owner:x[1],reason:String(e&&e.message||e)});}
    });
    report.ready=report.registered===report.total;handlerInstallReport=report;
    return report.ready;
  }

  function finishedGoodsEventHandler(e){
    var d=e&&e.detail?e.detail:{},raw=d.payload||(d.data&&d.data.payload)||d,p=raw&&raw.payload&&raw.source?raw.payload:raw;
    var c=canonical(p.countryId||raw.countryId||d.countryId),tx=String(p.transactionId||'').trim();if(!c||!tx)return;
    var quantities=p.outputQuantities||p.outputs||{},econ=bucket(c,'economy')||{},
      runtime=clone(econ.industrialRuntime||{}),rows=Array.isArray(runtime.finishedGoodsLedger)?runtime.finishedGoodsLedger:[],
      scope=activeTurnPublicationFor(c);
    if(rows.some(function(x){return String(x.transactionId||'')===tx;})||
       (scope&&scope.finishedGoodsRows.some(function(x){return String(x.transactionId||'')===tx;})))return;
    var row={transactionId:tx,countryId:c,factoryId:p.factoryId||null,companyId:p.companyId||null,
      ownerCompanyId:p.ownerCompanyId||null,operatorCompanyId:p.operatorCompanyId||p.companyId||null,
      ownerAttributionStatus:p.ownerAttributionStatus||'NOT_RECORDED',
      outputQuantities:clone(quantities),sourceBatchIds:Array.isArray(p.sourceBatchIds)?p.sourceBatchIds.slice():[],
      createdBatchIds:Array.isArray(p.createdBatchIds)?p.createdBatchIds.slice():[],
      turn:num(p.turn)===null?turn():num(p.turn),authority:p.authority||'SIMULATED_PROCESSING_YIELD',
      status:'REGISTERED_WITH_ECONOMY'};
    if(scope){
      scope.finishedGoodsRows.push(row);
      return;
    }
    rows.push(row);
    while(rows.length>(num(rules().runtime.maxLedgerEntries)||2048))rows.shift();
    runtime.finishedGoodsLedger=rows;runtime.lastFinishedGoodsTurn=turn();
    var factoryOutput=clone(econ.factoryOutput||{});
    Object.keys(quantities).forEach(function(resourceId){
      var amount=num(quantities[resourceId])||0;
      factoryOutput[resourceId]=(num(factoryOutput[resourceId])||0)+amount;
    });
    dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',c,{
      industrialRuntime:runtime,companyAccounts:clone(econ.companyAccounts||{}),
      workerIncome:clone(econ.workerIncome||{}),supplierRevenue:clone(econ.supplierRevenue||{}),
      factoryOutput:factoryOutput,correlationId:'FINISHED-GOODS-'+tx
    });
    var offerPublication=publishOffers(c);
    emitFinishedGoodsEconomyRegistered(c,row,offerPublication,finishedGoodsOfferList(c));
  }

  function tradeRequestCreatedEventHandler(e){
    var d=e&&e.detail?e.detail:{},
      raw=d.payload||(d.data&&d.data.payload)||d,
      p=raw&&raw.request&&typeof raw.request==='object'?raw.request:raw,
      seller=canonical(p.targetCountryId||p.sellerCountryId||p.sellerCountryCode),
      buyer=canonical(p.countryId||p.buyerCountryId||d.countryId),
      resourceId=String(p.resourceId||'').trim(),
      quantity=num(p.quantity),unitPrice=num(p.unitPrice),
      status=id(p.status||'SENT');
    if(!seller||seller!==playerSimulationCountryId()||!buyer||buyer===seller||
       !resourceId||quantity===null||quantity<=0||unitPrice===null||unitPrice<=0||
       !['SENT','COUNTER_OFFERED','ACCEPTED'].includes(status))return;
    // The trade request event is emitted inside the buyer command handler. Defer this
    // refresh one microtask so the buyer's import-request transaction is committed
    // before the market discovers its bid and the seller republishes finished goods.
    Promise.resolve().then(function(){
      if(playerSimulationCountryId()!==seller)return;
      var market=g.OmegaGlobalMarket||(g.Omega&&g.Omega.GlobalMarket);
      if(!market||typeof market.rebuild!=='function')return;
      market.rebuild();
      var publication=publishMarketOffers(seller);
      if(!publication||publication.status==='FAILED'||publication.status==='UNAVAILABLE'||
         publication.result&&publication.result.accepted===false){
        emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',seller,{
          status:'DEGRADED',reason:'MARKET_OFFER_REFRESH_AFTER_BUYER_BID_FAILED',
          buyerCountryId:buyer,resourceId:resourceId,requestId:p.requestId||null,turn:turn()
        },'resource-economy');
        return;
      }
      market.rebuild();
    }).catch(function(error){
      emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',seller,{
        status:'DEGRADED',reason:'MARKET_OFFER_REFRESH_AFTER_BUYER_BID_FAILED',
        buyerCountryId:buyer,resourceId:resourceId,requestId:p.requestId||null,
        error:String(error&&error.message||error),turn:turn()
      },'resource-economy');
    });
  }

  function installEvents(){
    if(g.__OmegaResourceEconomyV2Events||typeof g.addEventListener!=='function')return;
    g.__OmegaResourceEconomyV2Events=true;
    g.addEventListener('OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',function(e){
      var p=e&&e.detail?e.detail.payload||e.detail:{},country=p.countryId||e.detail&&e.detail.countryId;
      if(country)dispatch('economy','OMEGA_RESOURCE_ECON_FACTORY_INPUT_EVENT',country,p);
    });
    g.addEventListener('OMEGA_RESOURCE_PROCESSING_COMPLETED',function(e){var p=e&&e.detail?e.detail.payload||e.detail:{};recordOwner(p.countryId||e.detail&&e.detail.countryId,p);});
    g.addEventListener('OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED',function(e){var d=e&&e.detail?e.detail:{},raw=d.payload||d,p=raw&&raw.payload&&raw.source?raw.payload:raw;recordOwner(p.countryId||raw.countryId||d.countryId,p);});
    g.addEventListener('OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE',finishedGoodsEventHandler);
    g.addEventListener('OMEGA_TRADE_REQUEST_CREATED',tradeRequestCreatedEventHandler);
    g.addEventListener('OMEGA_TRADE_SETTLEMENT_COMPLETED',fiscalizeTrade);
  }

  function valueExtractionFiscalPending(c){
    var cid=canonical(c),pending=read(cid,'finance.resourceExtractionFiscalLedger');
    pending=Array.isArray(pending)?pending:[];
    var prices=read(cid,'trade.marketPrice')||{},visited=0,posted=0,skipped=0,failed=[],
      valuationRecords=[],valuationEvents=[],fiscalReceipts=[],currentTurn=turn();
    var fiscalRules=rules().fiscal||{};
    for(var i=0;i<pending.length;i++){
      var row=pending[i]||{},batchId=String(row.batchId||'').trim(),rid=String(row.resourceId||'').trim(),quantity=num(row.quantity);
      if(!batchId||!rid||quantity===null||quantity<=0){skipped++;continue;}
      if(row.valuationComplete||row.cashPosted||['VALUED_AND_POSTED','VALUED_NO_FISCAL_RECEIPT'].includes(String(row.status||'')))continue;
      visited++;
      var receiptId='EXTRACTION-FISCAL:'+cid+':'+batchId;
      var pricing=simulatedOfferPrice(cid,rid,prices),price=num(pricing&&pricing.price);
      if(price===null||price<=0){failed.push({batchId:batchId,reason:'POSITIVE_PRICE_UNAVAILABLE'});continue;}
      var marketValue=quantity*price,royalty=marketValue*(num(fiscalRules.royaltyRate)||0),
        resourceTax=marketValue*(num(fiscalRules.resourceTaxRate)||0),total=royalty+resourceTax;
      var fiscal={royalty:royalty,resourceTax:resourceTax,corporateTax:0,exportDuty:0,other:0,total:total,policySource:'resource_economy_rules.json'};
      fiscalReceipts.push(Object.assign({},fiscal,{
        receiptId:receiptId,batchId:batchId,countryId:cid,resourceId:rid,quantity:quantity,unit:row.unit||null,direction:'EXTRACTION',
        marketValue:marketValue,unitPrice:price,priceAuthority:pricing.authority||'SIMULATED_FALLBACK',
        priceBasisResourceId:pricing.basisResourceId||null,sourceAuthority:row.sourceAuthority||row.quantityAuthority||'UNOBSERVED',
        quantityAuthority:row.quantityAuthority||row.sourceAuthority||'UNOBSERVED',occurrenceKey:row.occurrenceKey||null,
        siteReferenceKey:row.siteReferenceKey||null,siteName:row.siteName||null,simulationTurn:currentTurn
      }));
      var valuationRecord=Object.assign({},row,{status:total>0?'VALUED_AND_POSTED':'VALUED_NO_FISCAL_RECEIPT',
        valuationStatus:pricing.authority||'SIMULATED_FALLBACK',valuationAuthority:pricing.authority||'SIMULATED_FALLBACK',
        priceAuthority:pricing.authority||'SIMULATED_FALLBACK',priceBasisResourceId:pricing.basisResourceId||null,
        unitPrice:price,marketValue:marketValue,royalty:royalty,resourceTax:resourceTax,corporateTax:0,exportDuty:0,other:0,fiscalTotal:total,
        receiptId:receiptId,cashPosted:total>0,valuationComplete:true,valuationTurn:currentTurn});
      valuationRecords.push(valuationRecord);
      valuationEvents.push({receiptId:receiptId,batchId:batchId,resourceId:rid,quantity:quantity,unit:row.unit||null,
        marketValue:marketValue,unitPrice:price,priceAuthority:pricing.authority||'SIMULATED_FALLBACK',
        priceBasisResourceId:pricing.basisResourceId||null,sourceAuthority:row.sourceAuthority||row.quantityAuthority||'UNOBSERVED',
        fiscal:fiscal});
    }
    if(valuationRecords.length){
      var fiscalPosted=dispatch('finance','OMEGA_RESOURCE_ECON_FISCAL_RECEIPT_BATCH',cid,{
        receipts:fiscalReceipts,correlationId:'EXTRACTION-FISCAL-RECEIPTS:'+cid+':'+currentTurn
      });
      if(fiscalPosted?.status!=='APPLIED'||fiscalPosted?.result?.accepted===false){
        var fiscalReason=fiscalPosted?.result?.reason||fiscalPosted?.reason||'FISCAL_RECEIPT_BATCH_POST_FAILED';
        valuationRecords.forEach(function(record){failed.push({batchId:record.batchId,reason:fiscalReason});});
      }else{
        var marked=dispatch('finance','OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_VALUED_BATCH',cid,{
          records:valuationRecords,correlationId:'EXTRACTION-FISCAL-VALUED:'+cid+':'+currentTurn
        });
        if(marked?.status!=='APPLIED'||marked?.result?.accepted===false){
          var reason=marked?.result?.reason||marked?.reason||'EXTRACTION_FISCAL_BATCH_STATUS_UPDATE_FAILED';
          valuationRecords.forEach(function(record){failed.push({batchId:record.batchId,reason:reason});});
        }else{
          posted+=valuationRecords.length;
          valuationEvents.forEach(function(event){
            emit('OMEGA_RESOURCE_FISCAL_RECEIPT_POSTED',cid,{receiptId:event.receiptId,batchId:event.batchId,
              resourceId:event.resourceId,quantity:event.quantity,unit:event.unit,marketValue:event.marketValue,
              unitPrice:event.unitPrice,priceAuthority:event.priceAuthority,priceBasisResourceId:event.priceBasisResourceId,
              sourceAuthority:event.sourceAuthority,fiscal:event.fiscal,turn:currentTurn,status:'RECEIPT_POSTED'},'finance');
          });
        }
      }
    }
    return{countryId:cid,turn:currentTurn,visited:visited,posted:posted,skipped:skipped,failed:failed};
  }

  function productionSummaryFromIndustrialResult(cid,result){
    // Checkpointed industrial work wraps the industrial runtime result in `production`.
    var industrialResult=result&&result.production&&typeof result.production==='object'
      ?result.production:result;
    var economy=bucket(cid,'economy')||{},assets=Array.isArray(economy.productionAssets)?economy.productionAssets:[],
      factory=industrialResult&&industrialResult.factory||{},completed=Array.isArray(factory.completed)?factory.completed:[],
      executed=completed.filter(function(row){return row&&row.status==='COMPLETED';}).map(function(row){
        var asset=assets.find(function(item){return String(item.id||item.assetId||item.factoryId||item.projectId)===String(row.factoryId||'');})||{};
        return{transactionId:row.transactionId||null,facilityId:row.factoryId,factoryId:row.factoryId,
          companyId:asset.operatorCompanyId||asset.operatorId||asset.companyId||asset.ownerCompanyId||asset.ownerId||null,
          ownerCompanyId:asset.ownerCompanyId||asset.ownerId||null,
          operatorCompanyId:asset.operatorCompanyId||asset.operatorId||asset.companyId||null,
          ownerAttributionStatus:asset.ownerCompanyId||asset.ownerId?'EXPLICIT_ASSET_OWNER':
            asset.companyId?'LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED':'UNASSIGNED',
          factoryType:asset.factoryType||asset.type||null,stage:'PROCESSING',
          inputQuantities:clone(row.inputQuantities||{}),outputQuantities:clone(row.outputQuantities||{}),
          sourceBatchIds:clone(row.sourceBatchIds||[]),createdBatchIds:clone(row.createdBatchIds||[]),
          quantity:num(row.actualProductionQuantity)||num(row.productionQuantity)||0,
          turn:turn(),status:'COMPLETED',authority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK'};
      });
    var blocked=(Array.isArray(factory.blocked)?factory.blocked:[]).map(function(row){
      return Object.assign({},row,{facilityId:row.facilityId||row.factoryId||null});
    });
    return{assets,executed,blocked,records:executed,source:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK'};
  }
  async function finalizeCountryProcessing(cid,prod){
    var perfEnabled=g.__OMEGA_RESOURCE_ECON_PERF__===true;
    function measureFinalizationPhase(label,work){
      if(!perfEnabled)return work();
      var started=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
      function completed(value){
        var ended=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
        try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
          turn:turn(),countryId:cid,label:label,status:'COMPLETED',durationMs:Number((ended-started).toFixed(2))}));}catch(_){}
        return value;
      }
      function failed(error){
        var failedAt=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
        try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE '+JSON.stringify({
          turn:turn(),countryId:cid,label:label,status:'FAILED',durationMs:Number((failedAt-started).toFixed(2)),
          error:String(error&&error.message||error)}));}catch(_){}
        throw error;
      }
      try{
        var value=work();
        return value&&typeof value.then==='function'
          ?value.then(completed,failed):completed(value);
      }catch(error){return failed(error);}
    }
    var extractionFiscal=valueExtractionFiscalPending(cid),rs=bucket(cid,'resource')||{},
      before=measureFinalizationPhase('inventory-snapshot-before',function(){return cloneInventoryQuantities(rs.inventory||{});}),
      recon=measureFinalizationPhase('inventory-reconcile',function(){return dispatch('resource','OMEGA_RESOURCE_ECON_RECONCILE_INVENTORY',cid,{correlationId:'RECON-'+turn()+'-'+cid});}),
      nationalDemand=null,afterState=null,after=null,delta={},keys={};
    if(g.OmegaResourceNationalDemandRuntime&&typeof g.OmegaResourceNationalDemandRuntime.processCountry==='function'){
      try{nationalDemand=await measureFinalizationPhase('national-demand-process-country',function(){
        return g.OmegaResourceNationalDemandRuntime.processCountry(cid,prod.executed);
      });}
      catch(error){nationalDemand={countryId:cid,turn:turn(),status:'FAILED',reason:String(error&&error.message||error)};emit('OMEGA_RESOURCE_DEMAND_RUNTIME_HEALTH',cid,nationalDemand,'resource-economy');}
    }
    afterState=bucket(cid,'resource')||{};
    after=measureFinalizationPhase('inventory-snapshot-after',function(){return cloneInventoryQuantities(afterState.inventory||{});});
    Object.keys(before).forEach(function(k){keys[k]=true;});Object.keys(after).forEach(function(k){keys[k]=true;});Object.keys(keys).forEach(function(k){delta[k]=(num(after[k])||0)-(num(before[k])||0);});
    measureFinalizationPhase('publish-resource-runtime',function(){
      return dispatch('resource','OMEGA_RESOURCE_ECON_PUBLISH_RESOURCE_RUNTIME',cid,{
        inventoryDelta:delta,integrity:clone(afterState.inventoryIntegrity||((recon&&recon.result)||null)),
        correlationId:'RES-RUNTIME-'+turn()+'-'+cid});
    });
    var econ=bucket(cid,'economy')||{},runtime=clone(econ.industrialRuntime||{}),
      accounts=clone(econ.companyAccounts||{}),workers=clone(econ.workerIncome||{}),
      suppliers=clone(econ.supplierRevenue||{}),out={};
    runtime.lastTurn=turn();runtime.facilities=prod.executed.concat(prod.blocked);
    runtime.productionLedger=(Array.isArray(runtime.productionLedger)?runtime.productionLedger:[]).concat(prod.executed).slice(-(num(rules().runtime.maxLedgerEntries)||2048));
    runtime.blockedFacilities=prod.blocked.slice(-256);runtime.status=prod.blocked.length?'DEGRADED':(prod.assets.length?'HEALTHY':'NO_FACTORY_ASSETS');
    prod.executed.forEach(function(x){Object.keys(x.outputQuantities||{}).forEach(function(rid){out[rid]=(out[rid]||0)+x.outputQuantities[rid];});});
    var publicationScope=activeTurnPublicationFor(cid);
    measureFinalizationPhase('publish-economy-runtime',function(){
      if(publicationScope){
        return publishTurnPublication(publicationScope,{industrialRuntime:runtime,companyAccounts:accounts,
          workerIncome:workers,supplierRevenue:suppliers,factoryOutput:out},true);
      }
      publishOffers(cid);
      return dispatch('economy','OMEGA_RESOURCE_ECON_PUBLISH_ECONOMY',cid,{
        industrialRuntime:runtime,companyAccounts:accounts,workerIncome:workers,
        supplierRevenue:suppliers,factoryOutput:out,correlationId:'ECO-'+turn()+'-'+cid
      });
    });
    emit('OMEGA_RESOURCE_INVENTORY_RECONCILED',cid,{turn:turn(),delta:delta,factoriesExecuted:prod.executed.length,factoriesBlocked:prod.blocked.length},'resource-economy');
    invalidateWorldMineStats(cid);
    return{countryId:cid,turn:turn(),mineCount:Array.isArray(rs.mines)?rs.mines.length:0,inventoryBefore:before,inventoryAfter:after,inventoryDelta:delta,
      extractionFiscal:extractionFiscal,factoriesExecuted:prod.executed.length,factoriesBlocked:prod.blocked.length,blockedFacilities:prod.blocked,nationalDemand:nationalDemand};
  }
  function processCountry(c,industrialResult){
    var cid=canonical(c),prod=industrialResult?productionSummaryFromIndustrialResult(cid,industrialResult):executeFactories(cid);
    return finalizeCountryProcessing(cid,prod);
  }
  function processCountryWithOptions(c,options){
    var cid=canonical(c),prod=executeFactories(cid,options);
    return finalizeCountryProcessing(cid,prod);
  }
  async function processCountryForTurn(c,industrialResult,industrialCheckpointed){
    var cid=canonical(c),prod;
    if(industrialResult)prod=productionSummaryFromIndustrialResult(cid,industrialResult);
    else if(industrialCheckpointed){
      // A missing slice result means the checkpointed domain already handled this turn.
      // Never run the legacy factory executor as a second industrial pass.
      prod=productionSummaryFromIndustrialResult(cid,{factory:{completed:[],blocked:[]}});
    }else prod=await executeFactoriesCooperatively(cid);
    return await finalizeCountryProcessing(cid,prod);
  }
  var worldMineStatsCache=null,worldMineStatsByCountry=Object.create(null),
    worldMineStatsDirty=true,worldMineStatsDirtyCountries=new Set();
  function invalidateWorldMineStats(countryId){
    var cid=countryId?canonical(countryId):null;
    if(cid)worldMineStatsDirtyCountries.add(cid);
    else worldMineStatsDirty=true;
  }
  function mineStatsForCountry(country){
    var resource=bucket(country,'resource')||{},mines=Array.isArray(resource.mines)?resource.mines:[],
      outputs=resource.mineOutputs||{},active=0,blocked=0;
    for(var i=0;i<mines.length;i++){
      var mine=mines[i]||{},output=mine.occurrenceKey&&outputs[mine.occurrenceKey]||{},
        status=String(output.status||mine.operationalStatus||'UNKNOWN').toUpperCase();
      if(/ACTIVE|DEPLETING|OPERATING|RUNNING/.test(status))active++;
      if(/BLOCKED|FAILED|UNAVAILABLE|UNKNOWN/.test(status))blocked++;
    }
    return{total:mines.length,active:active,blocked:blocked};
  }
  function sameMineStats(a,b){
    return!!a&&!!b&&a.total===b.total&&a.active===b.active&&a.blocked===b.blocked;
  }
  function setWorldMineStatsForCountry(countryId,next){
    var previous=worldMineStatsByCountry[countryId];
    if(sameMineStats(previous,next))return false;
    if(!worldMineStatsCache)worldMineStatsCache={total:0,active:0,blocked:0};
    if(previous){
      worldMineStatsCache.total-=previous.total;
      worldMineStatsCache.active-=previous.active;
      worldMineStatsCache.blocked-=previous.blocked;
    }
    worldMineStatsByCountry[countryId]=next;
    worldMineStatsCache.total+=next.total;
    worldMineStatsCache.active+=next.active;
    worldMineStatsCache.blocked+=next.blocked;
    return true;
  }
  function getWorldMineStats(localCountryId,localStats){
    var localId=localCountryId?canonical(localCountryId):null;
    if(worldMineStatsDirty||!worldMineStatsCache){
      var next=Object.create(null),total=0,active=0,blocked=0;
      countries().forEach(function(country){
        var cid=canonical(country),row=localId===cid&&localStats?localStats:mineStatsForCountry(country);
        next[cid]=row;
        total+=row.total;active+=row.active;blocked+=row.blocked;
      });
      worldMineStatsByCountry=next;
      worldMineStatsCache={total:total,active:active,blocked:blocked};
      worldMineStatsDirty=false;
      worldMineStatsDirtyCountries.clear();
      return worldMineStatsCache;
    }
    if(localId&&localStats){
      setWorldMineStatsForCountry(localId,localStats);
      worldMineStatsDirtyCountries.delete(localId);
    }
    worldMineStatsDirtyCountries.forEach(function(cid){
      if(cid===localId&&localStats)return;
      setWorldMineStatsForCountry(cid,mineStatsForCountry(cid));
    });
    worldMineStatsDirtyCountries.clear();
    return worldMineStatsCache;
  }
  function dashboardHealth(c){
    var cid=canonical(c),rs=bucket(cid,'resource')||{},econ=bucket(cid,'economy')||{},
      mines=Array.isArray(rs.mines)?rs.mines:[],outputs=rs.mineOutputs||{},
      runtime=econ.industrialRuntime||{},warehouse=rs.warehouse||{},active=0,blocked=0,
      worldActive=0,worldBlocked=0;
    for(var i=0;i<mines.length;i++){
      var mine=mines[i]||{},output=mine.occurrenceKey&&outputs[mine.occurrenceKey]||{};
      var status=String(output.status||mine.operationalStatus||
        mine.reserveState&&mine.reserveState.operationalStatus||'UNKNOWN').toUpperCase(),
        worldStatus=String(output.status||mine.operationalStatus||'UNKNOWN').toUpperCase();
      if(/ACTIVE|DEPLETING|OPERATING|RUNNING/.test(status))active++;
      if(/BLOCKED|FAILED|UNAVAILABLE|UNKNOWN/.test(status))blocked++;
      if(/ACTIVE|DEPLETING|OPERATING|RUNNING/.test(worldStatus))worldActive++;
      if(/BLOCKED|FAILED|UNAVAILABLE|UNKNOWN/.test(worldStatus))worldBlocked++;
    }
    var worldStats=getWorldMineStats(cid,{total:mines.length,active:worldActive,blocked:worldBlocked});
    return{
      status:blocked>0||runtime.status==='DEGRADED'||
        rs.inventoryIntegrity&&rs.inventoryIntegrity.status==='DEGRADED'
        ?'DEGRADED':(mines.length?'HEALTHY':'NO_MINE_RECORDS'),
      worldMineCount:worldStats.total,
      worldActiveMines:worldStats.active,
      worldBlockedMines:worldStats.blocked,
      runtimeVersion:VERSION,
      rulesVersion:rules().schemaVersion,
      warehouseAuthoritative:!!warehouse.warehouseId,
      dataAuthority:rs.resourceAuthority?.source||'UNKNOWN'
    };
  }
  function dashboard(c){
    var cid=canonical(c),rs=bucket(cid,'resource')||{},econ=bucket(cid,'economy')||{},fin=bucket(cid,'finance')||{},tr=bucket(cid,'trade')||{},tp=bucket(cid,'transport')||{},mines=Array.isArray(rs.mines)?rs.mines:[],inv=rs.inventory&&typeof rs.inventory==='object'?rs.inventory:{},outs=rs.mineOutputs||{},mineTotals=rs.mineOutputTotals||{},mineHistory=Array.isArray(rs.mineProductionLedger)?rs.mineProductionLedger:[],warehouse=rs.warehouse||{},runtime=econ.industrialRuntime||{},factoryInputEvents=Array.isArray(runtime.factoryInputEvents)?runtime.factoryInputEvents:[],fisc=fin.resourceFiscal||{},currentFiscal=fisc.lastTurn===turn()?(fisc.thisTurn||{}):{royalty:0,resourceTax:0,corporateTax:0,exportDuty:0,other:0,total:0},sales=Array.isArray(tr.domesticSales)?tr.domesticSales:[],offer=tr.offerBook,offerRows=Array.isArray(offer)?offer:(offer&&typeof offer==='object'?Object.keys(offer).map(function(k){return offer[k];}):[]);
    var rows=mines.map(function(m){var o=m.occurrenceKey&&outs[m.occurrenceKey]||{},tot=mineTotals[m.occurrenceKey]||{},st=String(o.status||m.operationalStatus||m.reserveState&&m.reserveState.operationalStatus||'UNKNOWN').toUpperCase(),rb=o.reserveBefore&&num(o.reserveBefore.residualQuantity),ra=o.reserveAfter&&num(o.reserveAfter.residualQuantity);return{occurrenceKey:m.occurrenceKey,depositName:m.depositName||m.occurrenceKey||'UNNAMED MINE',resourceId:m.resourceId||'',ownerKey:m.ownerKey||null,operatorKey:m.operatorKey||null,status:st,reserve:num(m.reserveState&&m.reserveState.residualQuantity!=null?m.reserveState.residualQuantity:m.residualQuantity),outputThisTurn:num(o.producedQuantity)||0,outputCumulative:num(o.outputCumulative)||num(tot.cumulativeQuantity)||0,outputRatePerDay:num(m.outputRatePerDay),purity:num(o.purity!=null?o.purity:m.purity),gradePercent:num(o.gradePercent!=null?o.gradePercent:m.gradePercent),batchId:o.batchId||m.lastBatchId||null,warehouseId:o.warehouseId||m.warehouseId||warehouse.warehouseId||null,sourceDatasetId:m.sourceDatasetId||o.sourceDatasetId||null,deltaReserve:(rb!==null&&ra!==null)?ra-rb:null};});
    var active=0,blocked=0;
    for(var rowIndex=0;rowIndex<rows.length;rowIndex++){
      if(/ACTIVE|DEPLETING|OPERATING|RUNNING/.test(rows[rowIndex].status))active++;
      if(/BLOCKED|FAILED|UNAVAILABLE|UNKNOWN/.test(rows[rowIndex].status))blocked++;
    }
    var worldStats=getWorldMineStats(),
      world=worldStats.total,worldActive=worldStats.active,worldBlocked=worldStats.blocked;
    var fiscalPending=Array.isArray(fin.resourceExtractionFiscalLedger)?fin.resourceExtractionFiscalLedger:[],minePaths=rs.minePaths&&typeof rs.minePaths==='object'?rs.minePaths:{},inventoryLots=rs.inventoryLots&&typeof rs.inventoryLots==='object'?rs.inventoryLots:{};
    return{version:VERSION,countryId:cid,turn:turn(),pipeline:(function(){var p=g.__OMEGA_DAILY_PIPELINE_STATUS__;return p&&p.countryId===cid?clone(p):null;})(),mines:{total:mines.length,active:active,blocked:blocked,rows:rows},inventory:{actual:cloneInventoryQuantities(inv),delta:clone(rs.inventoryDelta||{}),batches:Array.isArray(rs.batches)?rs.batches.length:0,batchRows:Array.isArray(rs.batches)?clone(rs.batches.slice(-64)):[],lotCount:Object.keys(inventoryLots).length,warehouse:clone(warehouse),integrity:clone(rs.inventoryIntegrity||null),minePathCount:Object.keys(minePaths).length,minePaths:clone(minePaths)},telemetry:{mineProductionHistory:clone(mineHistory.slice(-64)),factoryInputEvents:clone(factoryInputEvents.slice(-64))},industry:{runtime:clone(runtime),factoryOutput:clone(econ.factoryOutput||{}),blockedFacilities:clone(runtime.blockedFacilities||[])},market:{prices:clone(tr.marketPrice||{}),domesticSalesTotal:sales.length,domesticSalesThisTurn:sales.filter(function(x){return num(x.turn)===turn();}).length,autoOffers:offerRows.filter(function(x){return x&&x.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER';}).length},nationalDemand:(function(){var d=rs.demandRuntime&&typeof rs.demandRuntime==='object'?rs.demandRuntime:{},s=d.lastSummary&&typeof d.lastSummary==='object'?d.lastSummary:null,by=d.byResource&&typeof d.byResource==='object'?d.byResource:{};var resources=Object.keys(by).map(function(k){return clone(by[k]);});resources.sort(function(a,b){return(num(b.priority)||0)-(num(a.priority)||0)||String(a.resourceId||'').localeCompare(String(b.resourceId||''));});return{status:d.status||'NOT_INITIALIZED',lastTurn:num(d.lastTurn),resourceCount:num(d.resourceCount),modeled:s?num(s.modeled):null,unknown:s?num(s.unknown):null,shortages:s?num(s.shortages):null,consumedResourceCount:s?num(s.consumedResourceCount):null,procurementDecisions:Array.isArray(d.procurementDecisions)?d.procurementDecisions.length:0,procurementLastTurn:num(d.lastProcurementTurn),resources:resources};})(),treasury:{fiscalThisTurn:clone(currentFiscal),fiscalCumulative:clone(fisc.cumulative||{}),revenue:num(fin.revenue),taxRevenue:num(fin.taxRevenue),available:num(fin.available),reserves:num(fin.reserves),resourceBudgetContribution:num(fin.resourceBudgetContribution),resourceBudgetContributionThisTurn:fisc.lastTurn===turn()?(num(fin.resourceBudgetContributionThisTurn)||0):0,transportRevenue:num(tp.resourceRevenue&&tp.resourceRevenue.totalSinceRuntimeStart),companyAccounts:clone(econ.companyAccounts||{}),extractionFiscalPendingCount:fiscalPending.length,extractionFiscalPending:clone(fiscalPending.slice(-64))},health:{status:blocked>0||runtime.status==='DEGRADED'||rs.inventoryIntegrity&&rs.inventoryIntegrity.status==='DEGRADED'?'DEGRADED':(mines.length?'HEALTHY':'NO_MINE_RECORDS'),worldMineCount:world,worldActiveMines:worldActive,worldBlockedMines:worldBlocked,runtimeVersion:VERSION,rulesVersion:rules().schemaVersion,warehouseAuthoritative:!!warehouse.warehouseId,dataAuthority:rs.resourceAuthority?.source||'UNKNOWN'},fiscalReceiptThisTurn:num(currentFiscal.total)||0};
  }

  function diagnostics(){var stats=getWorldMineStats();return{version:VERSION,countryCount:countries().length,mineCount:stats.total,activeMines:stats.active,blockedMines:stats.blocked,allMineRowsUncapped:true,worldMineStatsCached:!!worldMineStatsCache,handlersReady:handlerInstallReport.ready,commandHandlersInstalled:handlerInstallReport.registered,commandHandlerCount:handlerInstallReport.total,handlerInstallErrors:clone(handlerInstallReport.errors),actionRegistrationWarnings:clone(handlerInstallReport.actionRegistrationWarnings),rulesLoaded:!!g.__OmegaResourceEconomyRules,turnParticipantMode:resourceEconomyTurnParticipantRegistered?'ORDERED_SUBSYSTEM':(resourceEconomyLegacyTurnListener?'LEGACY_FALLBACK':'NOT_REGISTERED')};}

  function resourcePhasePeriodIdentity(sessionId,periodTurn){
    return 'OMEGA_RESOURCE_DAY:'+encodeURIComponent(String(sessionId))+':'+String(periodTurn);
  }
  function resourcePhaseBaselineTurn(countryId,targetTurn,session){
    var resource=bucket(countryId,'resource')||{},known=[];
    var lastExtraction=num(resource.lastExtractionTurn);
    if(lastExtraction!==null)known.push(lastExtraction);
    var ledger=Array.isArray(resource.mineProductionLedger)?resource.mineProductionLedger:[];
    for(var i=0;i<ledger.length;i++){
      var row=ledger[i]||{},rowTurn=num(row.turn??row.simulationTurn);
      if(rowTurn!==null&&(num(row.quantity)||0)>0)known.push(rowTurn);
    }
    var outputs=resource.mineOutputs&&typeof resource.mineOutputs==='object'?Object.values(resource.mineOutputs):[];
    for(var j=0;j<outputs.length;j++){
      var outputTurn=num(outputs[j]?.simulationTurn??outputs[j]?.turn);
      if(outputTurn!==null&&(
        (num(outputs[j]?.producedQuantity??outputs[j]?.approvedQuantity??outputs[j]?.quantity)||0)>0||
        String(outputs[j]?.status||'').toUpperCase().startsWith('BLOCK')||outputs[j]?.blockReason
      ))known.push(outputTurn);
    }
    var createdTurn=num(session?.createdTurn);
    var baseline;
    if(known.length){
      baseline=Math.max(createdTurn===null?0:createdTurn,Math.max.apply(null,known));
    }else if(createdTurn!==null&&targetTurn<=createdTurn+1){
      baseline=createdTurn;
    }else{
      // A pre-checkpoint save with no resource execution evidence must not
      // retroactively mint resources for every historical turn. Keep only the
      // current turn pending so the first post-migration day still extracts.
      baseline=Math.max(0,targetTurn-1);
    }
    return Math.max(0,Math.min(targetTurn,Math.floor(baseline)));
  }
  function industrialPhasePeriodIdentity(sessionId,periodTurn){
    return 'OMEGA_INDUSTRIAL_DAY:'+encodeURIComponent(String(sessionId))+':'+String(periodTurn);
  }
  async function runCheckpointedIndustrialProduction(countryId,industrial,options={}){
    var cid=canonical(countryId),liveTurn=Math.max(0,Math.floor(turn()));
    var requestedThrough=num(options?.throughTurn);
    var targetTurn=requestedThrough===null?liveTurn:Math.max(0,Math.min(liveTurn,Math.floor(requestedThrough)));
    if(requestedThrough!==null&&(!Number.isSafeInteger(requestedThrough)||requestedThrough<0||requestedThrough>liveTurn))
      return{status:'FAILED',reason:'INDUSTRIAL_PHASE_THROUGH_TURN_INVALID',requestedThrough,liveTurn};
    if(!industrial||typeof industrial.runCountryTurn!=='function')
      return{status:'NOT_AVAILABLE',reason:'INDUSTRIAL_COUNTRY_TURN_UNAVAILABLE'};
    var simulation=g.Omega&&g.Omega.Simulation;
    var root=simulation?.world?.state||state()||{};
    var session=root.simulation?.session||state()?.simulation?.session||{};
    var api=g.Omega?.EconomyPhaseCheckpoints;
    var sessionId=String(session.sessionId||'').trim();
    // Only hosts without the canonical Simulation runtime may use the legacy
    // direct runner. A live game must never bypass its durable industrial checkpoint.
    if(!simulation)return industrial.runCountryTurn(cid);
    if(!api||typeof api.get!=='function'||typeof api.seed!=='function'||
       typeof api.begin!=='function'||typeof api.fail!=='function'||
       typeof api.resume!=='function'||typeof api.commit!=='function'||
       typeof industrial.reconcileProductionPeriod!=='function'||
       typeof industrial.markProductionPeriodRecovery!=='function')
      return{status:'FAILED',reason:'INDUSTRIAL_PHASE_CHECKPOINT_API_UNAVAILABLE'};
    if(!sessionId||!session.playerCountryId||canonical(session.playerCountryId)!==cid)
      return{status:'FAILED',reason:'INDUSTRIAL_PHASE_ACTIVE_SESSION_IDENTITY_MISMATCH',
        countryId:cid,sessionCountryId:session.playerCountryId||null};
    var scope={domain:'industrial',countryId:cid,sessionId};
    var fetched=api.get(scope);
    if(fetched?.status!=='OK')
      return{status:'FAILED',reason:fetched?.reason||'INDUSTRIAL_PHASE_CHECKPOINT_UNAVAILABLE'};
    var checkpoint=fetched.checkpoint||{};
    if(!checkpoint.baseline&&Number(checkpoint.revision||0)===0&&
       Number(checkpoint.lastProcessedTurn||0)===0&&!checkpoint.activeExecution){
      var createdTurn=num(session.createdTurn);
      var baseline=createdTurn===null?Math.max(0,targetTurn-1):Math.max(0,Math.min(targetTurn,Math.floor(createdTurn)));
      var seeded=api.seed(Object.assign({},scope,{baselineTurn:baseline,
        source:'LEGACY_SAVE_MIGRATION',baselineDate:state()?.simulation?.date||null}));
      if(!['SEEDED','ALREADY_SEEDED'].includes(String(seeded?.status||'')))
        return{status:'FAILED',reason:seeded?.reason||'INDUSTRIAL_PHASE_BASELINE_SEED_FAILED',detail:seeded};
      checkpoint=seeded.checkpoint||checkpoint;
    }
    var lastProcessed=Math.max(0,Math.floor(num(checkpoint.lastProcessedTurn)||0));
    if(lastProcessed>targetTurn)
      return{status:'FAILED',reason:'INDUSTRIAL_PHASE_CHECKPOINT_AHEAD_OF_CLOCK',lastProcessedTurn:lastProcessed,targetTurn};
    var pendingDays=targetTurn-lastProcessed;
    var periodResults=[],lastPeriodResult=null;
    for(var periodTurn=lastProcessed+1;periodTurn<=targetTurn;periodTurn++){
      var periodId=industrialPhasePeriodIdentity(sessionId,periodTurn);
      var executionId='INDUSTRIAL:'+encodeURIComponent(sessionId)+':'+cid+':'+periodTurn;
      var started=api.begin(Object.assign({},scope,{executionId,targetTurn:periodTurn}));
      if(started?.status==='ALREADY_PROCESSED'){
        checkpoint=started.checkpoint||checkpoint;
        continue;
      }
      if(!['STARTED','RECOVERY_REQUIRED'].includes(String(started?.status||'')))
        return{status:'FAILED',reason:started?.reason||'INDUSTRIAL_PHASE_EXECUTION_COULD_NOT_START',
          checkpoint:started?.checkpoint||checkpoint,periodTurn};
      var runResult;
      try{
        runResult=await industrial.runCountryTurn(cid,{
          productionPeriodTurn:periodTurn,productionPeriodId:periodId
        });
      }catch(error){
        api.fail(Object.assign({},scope,{executionId,error:String(error?.message||error)}));
        return{status:'FAILED',reason:String(error?.message||error),periodTurn,
          checkpoint:api.get(scope)?.checkpoint||checkpoint};
      }
      var reconciliation=industrial.reconcileProductionPeriod(cid,periodTurn,periodId,runResult);
      if(!reconciliation?.ok){
        industrial.markProductionPeriodRecovery(cid,periodId,
          reconciliation?.reason||'INDUSTRIAL_PERIOD_RECONCILIATION_FAILED');
        api.fail(Object.assign({},scope,{executionId,error:reconciliation?.reason||'INDUSTRIAL_PERIOD_RECONCILIATION_FAILED'}));
        return{status:'FAILED',reason:reconciliation?.reason||'INDUSTRIAL_PERIOD_RECONCILIATION_FAILED',
          periodTurn,runResult,reconciliation,checkpoint:api.get(scope)?.checkpoint||checkpoint};
      }
      if(started.status==='RECOVERY_REQUIRED'){
        var resumed=api.resume(Object.assign({},scope,{executionId,reconciliation:{
          status:'RECONCILED',evidenceId:reconciliation.evidenceId
        }}));
        if(resumed?.status!=='RESUMED')
          return{status:'FAILED',reason:resumed?.reason||'INDUSTRIAL_PHASE_RECOVERY_REJECTED',
            periodTurn,runResult,reconciliation,checkpoint:resumed?.checkpoint||checkpoint};
      }
      var clock=simulation?.clock||{},stepMs=num(clock.stepDurationMs),epochMs=num(clock.startEpochMs);
      var processedDate=stepMs!==null&&stepMs>0&&epochMs!==null
        ?new Date(epochMs+periodTurn*stepMs).toISOString()
        :(state()?.simulation?.date||null);
      var committed=api.commit(Object.assign({},scope,{
        executionId,processedThroughTurn:periodTurn,processedDate,
        phase:'INDUSTRIAL_PRODUCTION',
        lastProcessedEventId:periodId,
        reconciliation:{status:'RECONCILED',evidenceId:reconciliation.evidenceId}
      }));
      if(committed?.status!=='COMMITTED')
        return{status:'FAILED',reason:committed?.reason||'INDUSTRIAL_PHASE_CHECKPOINT_COMMIT_FAILED',
          periodTurn,runResult,reconciliation,checkpoint:committed?.checkpoint||checkpoint};
      checkpoint=committed.checkpoint;
      periodResults.push(reconciliation);
      lastPeriodResult=runResult;
      // Long historical production recovery remains unlimited by calendar age;
      // yield after each four committed periods to keep the UI and controls responsive.
      if(pendingDays>1&&(periodTurn-lastProcessed)%4===0)await yieldFactoryRuntimeToUi();
    }
    return{status:'COMPLETED',countryId:cid,turn:targetTurn,
      processedPeriods:periodResults.length,
      pendingElapsedDays:Math.max(0,targetTurn-Number(checkpoint.lastProcessedTurn||0)),
      lastProcessedTurn:Number(checkpoint.lastProcessedTurn||0),
      production:lastPeriodResult||{status:'ALREADY_PROCESSED'},
      reconciliation:periodResults[periodResults.length-1]||null};
  }

  function reconcileResourceProductionPeriod(countryId,periodTurn,periodId,runResult){
    var resource=bucket(countryId,'resource')||{};
    var samePeriod=function(row){
      if(row?.productionPeriodId)return String(row.productionPeriodId)===periodId;
      return periodId==='GAME_DAY_'+periodTurn&&num(row?.turn??row?.simulationTurn)===periodTurn;
    };
    var ledger=(Array.isArray(resource.mineProductionLedger)?resource.mineProductionLedger:[])
      .filter(row=>samePeriod(row)&&(num(row?.quantity)||0)>0);
    var warehouse=resource.warehouse&&typeof resource.warehouse==='object'?resource.warehouse:{};
    var receipts=(Array.isArray(warehouse.receipts)?warehouse.receipts:[])
      .filter(row=>samePeriod(row)&&String(row?.receivedFrom||'').toUpperCase()==='MINE_EXTRACTION');
    var ledgerByBatch=new Map(),receiptByBatch=new Map(),receiptRowByBatch=new Map(),ledgerQuantity=0,receiptQuantity=0;
    for(var i=0;i<ledger.length;i++){
      var row=ledger[i]||{},batchId=String(row.batchId||'').trim(),quantity=num(row.quantity);
      if(!batchId||quantity===null||quantity<=0||ledgerByBatch.has(batchId))
        return{ok:false,reason:'RESOURCE_PERIOD_LEDGER_BATCH_INVALID',ledgerRows:ledger.length};
      ledgerByBatch.set(batchId,quantity);ledgerQuantity+=quantity;
    }
    for(var j=0;j<receipts.length;j++){
      var receipt=receipts[j]||{},receiptBatchId=String(receipt.batchId||'').trim(),receiptQty=num(receipt.quantity);
      if(!receiptBatchId||receiptQty===null||receiptQty<=0||receiptByBatch.has(receiptBatchId))
        return{ok:false,reason:'RESOURCE_PERIOD_WAREHOUSE_RECEIPT_INVALID',receiptRows:receipts.length};
      receiptByBatch.set(receiptBatchId,receiptQty);receiptRowByBatch.set(receiptBatchId,receipt);
      receiptQuantity+=receiptQty;
    }
    if(ledgerByBatch.size!==receiptByBatch.size)
      return{ok:false,reason:'RESOURCE_PERIOD_LEDGER_RECEIPT_COUNT_MISMATCH',ledgerRows:ledger.length,receiptRows:receipts.length};
    for(var [batch,quantity] of ledgerByBatch){
      if(!receiptByBatch.has(batch)||Math.abs(receiptByBatch.get(batch)-quantity)>Math.max(1e-8,Math.abs(quantity)*1e-9))
        return{ok:false,reason:'RESOURCE_PERIOD_LEDGER_RECEIPT_QUANTITY_MISMATCH',batchId:batch};
    }
    if(Math.abs(ledgerQuantity-receiptQuantity)>Math.max(1e-8,Math.abs(ledgerQuantity)*1e-9))
      return{ok:false,reason:'RESOURCE_PERIOD_LEDGER_RECEIPT_TOTAL_MISMATCH'};
    var batches=Array.isArray(resource.batches)?resource.batches:[],lots=resource.inventoryLots||{};
    var storedBatchIds=new Set(Array.isArray(warehouse.storedBatchIds)?warehouse.storedBatchIds.map(String):[]);
    // Index only this period's expected batches in one pass. The former filter()
    // inside the ledger loop rescanned the complete historical batch list per row.
    var batchesById=new Map();
    for(var batchIndex=0;batchIndex<batches.length;batchIndex++){
      var batchRow=batches[batchIndex],indexedBatchId=String(batchRow?.batchId||'');
      if(!ledgerByBatch.has(indexedBatchId))continue;
      var indexedBatch=batchesById.get(indexedBatchId);
      if(indexedBatch)indexedBatch.count++;
      else batchesById.set(indexedBatchId,{row:batchRow,count:1});
    }
    var rawWarehouseId=String(warehouse.warehouseId||('WH-'+countryId+'-RAW'));
    var industrialNetwork=resource.industrialNetwork&&typeof resource.industrialNetwork==='object'
      ?resource.industrialNetwork:{};
    var siteFlows=Array.isArray(industrialNetwork.siteFlowLedger)?industrialNetwork.siteFlowLedger:[];
    var shipments=Array.isArray(industrialNetwork.shipments)?industrialNetwork.shipments:[];
    var activeMineShipmentStatuses=new Set([
      'IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH',
      'BLOCKED_BATCH_LEDGER_MISMATCH','BLOCKED_FACTORY_MISSING'
    ]);
    // Reuse the industrial network's persistent structural index. It is
    // incrementally maintained for appended rows and invalidated/rebuilt after
    // load or structural changes; this reconciliation must not build a second
    // private copy of the same shipment and site-flow indexes every day.
    var logisticsIndex=logisticsIndexForCountry(countryId,industrialNetwork),
      siteFlowPositionsByBatchId=logisticsIndex&&logisticsIndex.siteFlowPositionsByBatchId,
      shipmentPositionsByBatchId=logisticsIndex&&logisticsIndex.shipmentPositionsByBatchId;
    function isAccountedForByMineLogistics(batchId,batch,lot){
      // A selected-country extraction can immediately start its authoritative mine-haul
      // leg. That operation deliberately removes the batch from raw-warehouse stock,
      // reverses the initial receipt, and records the batch at the mine/in transit.
      // Treat that as accounted inventory only when the source flow, reversal receipt,
      // batch/lot location and exact active shipment (or held-at-mine balance) agree.
      var flowPositions=indexedPositions(siteFlowPositionsByBatchId,batchId),flow=null;
      if(flowPositions.length){
        for(var flowPositionIndex=0;flowPositionIndex<flowPositions.length&&!flow;flowPositionIndex++){
          var flowCandidate=siteFlows[flowPositions[flowPositionIndex]];
          if(flowCandidate&&String(flowCandidate.batchId||'')===batchId)flow=flowCandidate;
        }
      }else if(!logisticsIndex){
        flow=siteFlows.find(function(item){return String(item?.batchId||'')===batchId;})||null;
      }
      if(!flow||flow.mineLogisticsStockDebited!==true||!String(flow.mineLogisticsRouteId||'').trim())return false;
      var originalReceipt=receiptRowByBatch.get(batchId);
      if(String(originalReceipt?.status||'')!=='REVERSED_FOR_MINE_LOGISTICS'||
         String(originalReceipt?.reversalShipmentId||'')!=='MINE-HAUL-OPEN:'+batchId)return false;
      var shipmentIds=new Set([
        ...(Array.isArray(flow.mineHaulShipmentIds)?flow.mineHaulShipmentIds.map(String):[]),
        ...(flow.mineHaulShipmentId?[String(flow.mineHaulShipmentId)]:[])
      ].filter(Boolean));
      var expectedRouteId=String(flow.mineLogisticsRouteId||''),activeMineHaul=false;
      if(logisticsIndex){
        var shipmentPositions=indexedPositions(shipmentPositionsByBatchId,batchId);
        for(var shipmentIndex=0;shipmentIndex<shipmentPositions.length&&!activeMineHaul;shipmentIndex++){
          var shipment=shipments[shipmentPositions[shipmentIndex]];
          activeMineHaul=!!(shipment&&
            String(shipment.batchId||'')===batchId&&
            String(shipment.countryId||'').toUpperCase()===String(countryId).toUpperCase()&&
            String(shipment.shipmentType||'').toUpperCase()==='MINE_TO_WAREHOUSE'&&
            shipmentIds.has(String(shipment.shipmentId||''))&&
            activeMineShipmentStatuses.has(String(shipment.status||'').toUpperCase())&&
            String(shipment.route&&shipment.route.routeId||'')===expectedRouteId&&
            (num(shipment.quantity)||0)>0);
        }
      }else{
        activeMineHaul=shipments.some(function(shipment){
          return String(shipment?.batchId||'')===batchId&&
            String(shipment?.countryId||'').toUpperCase()===String(countryId).toUpperCase()&&
            String(shipment?.shipmentType||'').toUpperCase()==='MINE_TO_WAREHOUSE'&&
            shipmentIds.has(String(shipment?.shipmentId||''))&&
            activeMineShipmentStatuses.has(String(shipment?.status||'').toUpperCase())&&
            String(shipment?.route?.routeId||'')===expectedRouteId&&
            (num(shipment?.quantity)||0)>0;
        });
      }
      var heldAtMine=(num(flow.mineHeldQuantity)||0)>1e-6;
      if(!activeMineHaul&&!heldAtMine)return false;
      var validMineStage=new Set(['MINE_AWAITING_HAUL','MINE_TO_WAREHOUSE_IN_TRANSIT','PARTIALLY_MINE_HAULED']);
      return batch.warehouseId==null&&lot.warehouseId==null&&
        String(batch.sourceWarehouseId||'')===rawWarehouseId&&
        String(batch.destinationWarehouseId||'')===rawWarehouseId&&
        String(lot.sourceWarehouseId||'')===rawWarehouseId&&
        String(lot.destinationWarehouseId||'')===rawWarehouseId&&
        validMineStage.has(String(batch.stage||'').toUpperCase())&&
        validMineStage.has(String(lot.stage||'').toUpperCase())&&
        (activeMineHaul||heldAtMine);
    }
    for(var [batchId,quantity] of ledgerByBatch){
      var indexedBatch=batchesById.get(batchId);
      var batch=indexedBatch?.row||null,lot=lots[batchId]||null;
      var batchQuantity=num(batch?.quantity??batch?.remainingQuantity);
      var lotQuantity=num(lot?.quantity??lot?.remainingQuantity);
      var warehouseResident=storedBatchIds.has(batchId);
      var mineLogisticsAccounted=!warehouseResident&&batch&&lot
        ?isAccountedForByMineLogistics(batchId,batch,lot):false;
      if(!indexedBatch||indexedBatch.count!==1||!lot||(!warehouseResident&&!mineLogisticsAccounted)||
         String(batch?.productionPeriodId||'')!==periodId||String(lot?.productionPeriodId||'')!==periodId||
         batchQuantity===null||lotQuantity===null||
         Math.abs(batchQuantity-quantity)>Math.max(1e-8,Math.abs(quantity)*1e-9)||
         Math.abs(lotQuantity-quantity)>Math.max(1e-8,Math.abs(quantity)*1e-9))
        return{ok:false,reason:'RESOURCE_PERIOD_BATCH_WAREHOUSE_STATE_MISMATCH',batchId};
    }
    var outputs=resource.mineOutputs&&typeof resource.mineOutputs==='object'?Object.values(resource.mineOutputs):[];
    var periodOutputs=outputs.filter(samePeriod);
    var status=String(runResult?.status||'').toUpperCase();
    var allowed=['STARTED','PARTIALLY_STARTED','ALREADY_ACTIVE','BLOCKED','SKIPPED'];
    if(!allowed.includes(status))
      return{ok:false,reason:runResult?.reason||'RESOURCE_PERIOD_EXTRACTION_NOT_COMPLETED',status};
    if(runResult?.dispatchStatus&&runResult.dispatchStatus!=='APPLIED')
      return{ok:false,reason:'RESOURCE_PERIOD_EXTRACTION_DISPATCH_NOT_COMMITTED',dispatchStatus:runResult.dispatchStatus};
    var attempted=Math.max(0,num(runResult?.attemptedOccurrenceCount)||0);
    var processed=Math.max(0,num(runResult?.processedOccurrenceCount)||0);
    var blocked=Math.max(0,num(runResult?.blockedOccurrenceCount)||0);
    if(processed+blocked<attempted)
      return{ok:false,reason:'RESOURCE_PERIOD_OCCURRENCE_ACCOUNTING_INCOMPLETE',
        attemptedOccurrenceCount:attempted,processedOccurrenceCount:processed,blockedOccurrenceCount:blocked};
    if(status==='BLOCKED'&&runResult?.reason!=='NO_UNATTEMPTED_SITE_OCCURRENCES'&&
       runResult?.reason!=='NO_SITE_PRODUCTION_APPROVED'&&periodOutputs.length===0&&
       Object.keys(resource.mineStates||{}).length>0)
      return{ok:false,reason:runResult?.reason||'RESOURCE_PERIOD_EXTRACTION_BLOCKED'};
    var evidenceId=['RESOURCE-PERIOD-RECONCILED',countryId,periodId,
      'L'+ledger.length,'R'+receipts.length,'O'+periodOutputs.length,
      'Q'+ledgerQuantity.toPrecision(14)].join(':');
    return{ok:true,evidenceId,periodTurn,productionPeriodId:periodId,
      ledgerRows:ledger.length,warehouseReceipts:receipts.length,
      outputRows:periodOutputs.length,quantity:ledgerQuantity,
      attemptedOccurrenceCount:attempted,processedOccurrenceCount:processed,
      blockedOccurrenceCount:blocked};
  }
  async function runCheckpointedResourceExtraction(countryId,endowment,options={}){
    var cid=canonical(countryId),liveTurn=Math.max(0,Math.floor(turn()));
    var requestedThrough=num(options?.throughTurn);
    var targetTurn=requestedThrough===null?liveTurn:Math.max(0,Math.min(liveTurn,Math.floor(requestedThrough)));
    if(requestedThrough!==null&&(!Number.isSafeInteger(requestedThrough)||requestedThrough<0||requestedThrough>liveTurn))
      return{status:'FAILED',reason:'RESOURCE_PHASE_THROUGH_TURN_INVALID',requestedThrough,liveTurn};
    if(!endowment)return{status:'NOT_AVAILABLE',reason:'COUNTRY_SCOPED_EXTRACTION_UNAVAILABLE'};
    if(typeof endowment.initialize==='function'){
      var initialized;
      try{initialized=await endowment.initialize({coreOnly:true});}
      catch(error){return{status:'FAILED',reason:String(error&&error.message||error)};}
      if(initialized&&['FAILED','WAITING_DEPENDENCIES'].includes(String(initialized.status||'').toUpperCase()))
        return{status:'FAILED',reason:initialized.reason||'RESOURCE_ENDOWMENT_NOT_READY',detail:initialized};
    }
    var simulation=g.Omega&&g.Omega.Simulation;
    var root=simulation?.world?.state||state()||{};
    var session=root.simulation?.session||state()?.simulation?.session||{};
    var api=g.Omega?.EconomyPhaseCheckpoints;
    var sessionId=String(session.sessionId||'').trim();
    // Legacy standalone hosts can still use the pre-checkpoint extraction API.
    // A running canonical Simulation must fail closed rather than minting output
    // outside the active session/country checkpoint.
    if(!simulation){
      if(typeof endowment.startCountryProduction==='function')
        return endowment.startCountryProduction(cid,null,{skipHydrationIfReady:true,coreOnly:true});
      if(typeof endowment.extractCountry==='function')return endowment.extractCountry(cid);
      return{status:'NOT_AVAILABLE',reason:'COUNTRY_SCOPED_EXTRACTION_UNAVAILABLE'};
    }
    if(!api||typeof api.get!=='function'||typeof api.seed!=='function'||
       typeof api.begin!=='function'||typeof api.fail!=='function'||
       typeof api.resume!=='function'||typeof api.commit!=='function')
      return{status:'FAILED',reason:'RESOURCE_PHASE_CHECKPOINT_API_UNAVAILABLE'};
    if(!sessionId||!session.playerCountryId||canonical(session.playerCountryId)!==cid)
      return{status:'FAILED',reason:'RESOURCE_PHASE_ACTIVE_SESSION_IDENTITY_MISMATCH',
        countryId:cid,sessionCountryId:session.playerCountryId||null};
    var scope={domain:'resources',countryId:cid,sessionId};
    var fetched=api.get(scope);
    if(fetched?.status!=='OK')return{status:'FAILED',reason:fetched?.reason||'RESOURCE_PHASE_CHECKPOINT_UNAVAILABLE'};
    var checkpoint=fetched.checkpoint||{};
    if(!checkpoint.baseline&&Number(checkpoint.revision||0)===0&&
       Number(checkpoint.lastProcessedTurn||0)===0&&!checkpoint.activeExecution){
      var baseline=resourcePhaseBaselineTurn(cid,targetTurn,session);
      var seeded=api.seed(Object.assign({},scope,{baselineTurn:baseline,
        source:'LEGACY_SAVE_MIGRATION',baselineDate:state()?.simulation?.date||null}));
      if(!['SEEDED','ALREADY_SEEDED'].includes(String(seeded?.status||'')))
        return{status:'FAILED',reason:seeded?.reason||'RESOURCE_PHASE_BASELINE_SEED_FAILED',detail:seeded};
      checkpoint=seeded.checkpoint||checkpoint;
    }
    var lastProcessed=Math.max(0,Math.floor(num(checkpoint.lastProcessedTurn)||0));
    if(lastProcessed>targetTurn)
      return{status:'FAILED',reason:'RESOURCE_PHASE_CHECKPOINT_AHEAD_OF_CLOCK',lastProcessedTurn:lastProcessed,targetTurn};
    var pendingDays=targetTurn-lastProcessed;
    var periodResults=[],lastPeriodResult=null;
    for(var periodTurn=lastProcessed+1;periodTurn<=targetTurn;periodTurn++){
      var periodId=resourcePhasePeriodIdentity(sessionId,periodTurn);
      var executionId='RESOURCE:'+encodeURIComponent(sessionId)+':'+cid+':'+periodTurn;
      var started=api.begin(Object.assign({},scope,{executionId,targetTurn:periodTurn}));
      if(started?.status==='ALREADY_PROCESSED'){
        checkpoint=started.checkpoint||checkpoint;
        continue;
      }
      if(!['STARTED','RECOVERY_REQUIRED'].includes(String(started?.status||'')))
        return{status:'FAILED',reason:started?.reason||'RESOURCE_PHASE_EXECUTION_COULD_NOT_START',
          checkpoint:started?.checkpoint||checkpoint,periodTurn};
      var extraction;
      try{
        if(typeof endowment.startCountryProduction==='function'){
          extraction=await endowment.startCountryProduction(cid,null,{
            skipHydrationIfReady:true,coreOnly:true,productionPeriodTurn:periodTurn,productionPeriodId:periodId
          });
        }else if(typeof endowment.extractCountry==='function'){
          extraction=await endowment.extractCountry(cid,null,{
            productionPeriodTurn:periodTurn,productionPeriodId:periodId
          });
        }else{
          extraction={status:'NOT_AVAILABLE',reason:'COUNTRY_SCOPED_EXTRACTION_UNAVAILABLE'};
        }
      }catch(error){
        extraction={status:'FAILED',reason:String(error&&error.message||error)};
      }
      const extractionStatus=String(extraction?.status||'').toUpperCase();
      if(['FAILED','BLOCKED','WAITING_DEPENDENCIES','NOT_AVAILABLE'].includes(extractionStatus)){
        const failureReason=extraction?.reason||'RESOURCE_EXTRACTION_DID_NOT_RUN';
        api.fail(Object.assign({},scope,{executionId,error:failureReason}));
        return{status:'FAILED',reason:'RESOURCE_EXTRACTION_EXECUTION_BLOCKED:'+failureReason,
          periodTurn,extraction,checkpoint:api.get(scope)?.checkpoint||checkpoint};
      }
      var reconciliation=reconcileResourceProductionPeriod(cid,periodTurn,periodId,extraction);
      if(!reconciliation.ok){
        api.fail(Object.assign({},scope,{executionId,error:reconciliation.reason}));
        return{status:'FAILED',reason:reconciliation.reason,periodTurn,
          extraction,reconciliation,checkpoint:api.get(scope)?.checkpoint||checkpoint};
      }
      if(started.status==='RECOVERY_REQUIRED'){
        var resumed=api.resume(Object.assign({},scope,{executionId,reconciliation:{
          status:'RECONCILED',evidenceId:reconciliation.evidenceId
        }}));
        if(resumed?.status!=='RESUMED')
          return{status:'FAILED',reason:resumed?.reason||'RESOURCE_PHASE_RECOVERY_REJECTED',
            periodTurn,extraction,reconciliation,checkpoint:resumed?.checkpoint||checkpoint};
      }
      var committed=api.commit(Object.assign({},scope,{
        executionId,processedThroughTurn:periodTurn,
        processedDate:state()?.simulation?.date||null,
        phase:'RESOURCE_EXTRACTION',
        lastProcessedEventId:periodId,
        reconciliation:{status:'RECONCILED',evidenceId:reconciliation.evidenceId}
      }));
      if(committed?.status!=='COMMITTED')
        return{status:'FAILED',reason:committed?.reason||'RESOURCE_PHASE_CHECKPOINT_COMMIT_FAILED',
          periodTurn,extraction,reconciliation,checkpoint:committed?.checkpoint||checkpoint};
      checkpoint=committed.checkpoint;
      periodResults.push(reconciliation);
      lastPeriodResult=extraction;
      // Large legacy-save recovery remains unlimited by calendar age, while yielding
      // periodically so the browser can paint controls and process user input.
      if(pendingDays>1&&(periodTurn-lastProcessed)%4===0)await yieldFactoryRuntimeToUi();
    }
    return{status:'COMPLETED',countryId:cid,turn:targetTurn,
      processedPeriods:periodResults.length,pendingElapsedDays:Math.max(0,targetTurn-Number(checkpoint.lastProcessedTurn||0)),
      lastProcessedTurn:Number(checkpoint.lastProcessedTurn||0),
      production: lastPeriodResult||{status:'ALREADY_PROCESSED'},
      reconciliation:periodResults[periodResults.length-1]||null};
  }

  function seedDailyWorkloadCheckpointBaselines(countryId,sessionId,targetTurn,session){
    var api=g.Omega?.EconomyPhaseCheckpoints;
    if(!api||typeof api.get!=='function'||typeof api.seed!=='function')
      return{status:'FAILED',reason:'DAILY_WORKLOAD_CHECKPOINT_API_UNAVAILABLE'};
    var domains=['resources','industrial'];
    for(var i=0;i<domains.length;i++){
      var domain=domains[i],scope={domain,countryId:canonical(countryId),sessionId:String(sessionId||'')};
      var fetched=api.get(scope);
      if(fetched?.status!=='OK')
        return{status:'FAILED',reason:fetched?.reason||'DAILY_WORKLOAD_CHECKPOINT_READ_FAILED',domain};
      var checkpoint=fetched.checkpoint||{};
      if(checkpoint.baseline||Number(checkpoint.revision||0)!==0||
         Number(checkpoint.lastProcessedTurn||0)!==0||checkpoint.activeExecution)continue;
      var baseline=domain==='resources'
        ?resourcePhaseBaselineTurn(countryId,targetTurn,session)
        :(num(session?.createdTurn)===null
          ?Math.max(0,targetTurn-1)
          :Math.max(0,Math.min(targetTurn,Math.floor(num(session.createdTurn)))));
      var seeded=api.seed(Object.assign({},scope,{baselineTurn:baseline,
        source:'LEGACY_SAVE_MIGRATION',baselineDate:state()?.simulation?.date||null}));
      if(!['SEEDED','ALREADY_SEEDED'].includes(String(seeded?.status||'')))
        return{status:'FAILED',reason:seeded?.reason||'DAILY_WORKLOAD_CHECKPOINT_BASELINE_SEED_FAILED',
          domain,baseline,detail:seeded};
    }
    return{status:'READY',countryId:canonical(countryId),sessionId:String(sessionId||''),targetTurn};
  }
  function dailyWorkloadEconomicProgress(domain,countryId,sessionId,foodRuntime,throughTurn){
    if(domain==='food'){
      if(!foodRuntime||typeof foodRuntime.getProgress!=='function')
        return{lastProcessedTurn:0,status:'FOOD_AGRICULTURE_RUNTIME_NOT_READY'};
      return foodRuntime.getProgress({countryId:canonical(countryId),sessionId:String(sessionId||''),
        targetTurn:throughTurn??Math.max(0,Math.floor(turn()))});
    }
    var api=g.Omega?.EconomyPhaseCheckpoints;
    if(!api||typeof api.get!=='function')return{lastProcessedTurn:0,status:'CHECKPOINT_API_UNAVAILABLE'};
    var result=api.get({domain,countryId:canonical(countryId),sessionId:String(sessionId||'')});
    if(result?.status!=='OK')return{lastProcessedTurn:0,status:result?.reason||'CHECKPOINT_READ_FAILED'};
    var checkpoint=result.checkpoint||{};
    return{lastProcessedTurn:Math.max(0,Math.floor(num(checkpoint.lastProcessedTurn)||0)),
      status:String(checkpoint.status||'READY'),pendingDays:Math.max(0,Math.floor(num(checkpoint.pendingDays)||0))};
  }
  function isDailyWorkloadObject(value){return!!value&&typeof value==='object'&&!Array.isArray(value);}
  function dailyWorkloadScheduleEntry(domain,context={},foodRuntime){
    var root=context.root||state(),countryId=canonical(context.countryId),sessionId=String(context.sessionId||'').trim(),
      targetTurn=Math.max(0,Math.floor(num(context.targetTurn,turn()))),scopeKey=encodeURIComponent(countryId)+'|'+encodeURIComponent(sessionId);
    if(!root||!isDailyWorkloadObject(root))throw new Error('DAILY_WORKLOAD_ROTATION_STATE_UNAVAILABLE');
    if(!isDailyWorkloadObject(root.simulation))root.simulation={};
    var schedulerState=root.simulation.dailyWorkloadSchedulerV1;
    if(!isDailyWorkloadObject(schedulerState))schedulerState=root.simulation.dailyWorkloadSchedulerV1={schemaVersion:1,domains:{},counters:{slices:0,failures:0,plans:0}};
    if(!isDailyWorkloadObject(schedulerState.domains))schedulerState.domains={};
    var row=schedulerState.domains[domain];
    if(!isDailyWorkloadObject(row))row=schedulerState.domains[domain]={};
    if(row.rotationScopeKey!==scopeKey||!Number.isSafeInteger(Number(row.lastScheduledTurn))){
      var baseline=dailyWorkloadEconomicProgress(domain,countryId,sessionId,foodRuntime,targetTurn);
      var baselineTurn=Math.max(0,Math.floor(num(baseline?.lastProcessedTurn)||0));
      row.rotationScopeKey=scopeKey;
      row.lastScheduledTurn=baselineTurn;
      row.lastActiveTurn=baselineTurn;
      row.lastReconciledThroughTurn=baselineTurn;
      row.lastNoopTurn=null;
      row.lastNoopEvidenceId=null;
      row.rotationNoopHistory=[];
      row.rotationStatus='READY';
    }
    if(Number(row.lastScheduledTurn)>targetTurn)
      throw new Error('DAILY_WORKLOAD_ROTATION_CURSOR_AHEAD_OF_CLOCK:'+domain+':'+row.lastScheduledTurn+':'+targetTurn);
    return row;
  }
  function dailyWorkloadProgress(domain,context={},foodRuntime){
    var countryId=canonical(context.countryId),sessionId=String(context.sessionId||'').trim(),
      targetTurn=Math.max(0,Math.floor(num(context.targetTurn,turn()))),
      row=dailyWorkloadScheduleEntry(domain,context,foodRuntime);
    return{lastProcessedTurn:Math.max(0,Math.floor(num(row.lastScheduledTurn)||0)),
      pendingDays:Math.max(0,targetTurn-Math.max(0,Math.floor(num(row.lastScheduledTurn)||0))),
      status:String(row.rotationStatus||'READY'),
      detail:{domain,lastActiveTurn:Math.max(0,Math.floor(num(row.lastActiveTurn)||0)),
        lastReconciledThroughTurn:Math.max(0,Math.floor(num(row.lastReconciledThroughTurn)||0)),
        lastNoopTurn:row.lastNoopTurn??null,scopeKey:row.rotationScopeKey,
        countryId,sessionId}};
  }
  function commitDailyWorkloadRotationNoop(domain,context,foodRuntime){
    var row=dailyWorkloadScheduleEntry(domain,context,foodRuntime),periodTurn=Math.max(0,Math.floor(num(context.periodTurn)||0));
    if(periodTurn!==Number(row.lastScheduledTurn||0)+1)
      return{status:'FAILED',reason:'DAILY_WORKLOAD_ROTATION_PERIOD_GAP',domain,expectedTurn:Number(row.lastScheduledTurn||0)+1,actualTurn:periodTurn};
    var evidenceId='ROTATION-NOOP:'+domain+':'+row.rotationScopeKey+':'+periodTurn;
    row.lastScheduledTurn=periodTurn;row.lastNoopTurn=periodTurn;row.lastNoopEvidenceId=evidenceId;
    row.rotationStatus='ROTATION_NOOP_COMMITTED';
    row.rotationNoopHistory=Array.isArray(row.rotationNoopHistory)?row.rotationNoopHistory:[];
    row.rotationNoopHistory.push({periodTurn,status:'NOOP_COMMITTED',evidenceId,reason:'ROTATION_OFF_DAY'});
    if(row.rotationNoopHistory.length>48)row.rotationNoopHistory.splice(0,row.rotationNoopHistory.length-48);
    publishDailyPipelineStatus(context.countryId,domain,'SKIPPED',{
      periodTurn,reason:null,summary:'Rotation off-day · explicit no-op checkpoint committed',
      checkpointStatus:'NOOP_COMMITTED',reconciliationEvidenceId:evidenceId
    });
    return{status:'COMPLETED',outcome:'ROTATION_NOOP_COMMITTED',domain,periodTurn,evidenceId};
  }
  function commitDailyWorkloadActivePeriod(domain,context,foodRuntime,result){
    var row=dailyWorkloadScheduleEntry(domain,context,foodRuntime),periodTurn=Math.max(0,Math.floor(num(context.periodTurn)||0)),
      economic=dailyWorkloadEconomicProgress(domain,context.countryId,context.sessionId,foodRuntime,periodTurn);
    if(periodTurn!==Number(row.lastScheduledTurn||0)+1)
      return{ok:false,reason:'DAILY_WORKLOAD_ROTATION_PERIOD_GAP',expectedTurn:Number(row.lastScheduledTurn||0)+1,actualTurn:periodTurn};
    if(Number(economic?.lastProcessedTurn||0)<periodTurn)
      return{ok:false,reason:'DOMAIN_ECONOMIC_CHECKPOINT_NOT_CAUGHT_UP',domain,periodTurn,
        lastProcessedTurn:Number(economic?.lastProcessedTurn||0)};
    var reconciliation=result?.reconciliation||result?.period?.reconciliation||{};
    var evidenceId=String(reconciliation?.evidenceId||result?.reconciliation?.evidenceId||
      ('DOMAIN-CHECKPOINT:'+domain+':'+row.rotationScopeKey+':'+periodTurn));
    row.lastScheduledTurn=periodTurn;row.lastActiveTurn=periodTurn;
    row.lastReconciledThroughTurn=Number(economic.lastProcessedTurn);
    row.lastActiveEvidenceId=evidenceId;row.rotationStatus='ACTIVE_RECONCILED';
    return{ok:true,lastProcessedTurn:row.lastScheduledTurn,lastReconciledThroughTurn:row.lastReconciledThroughTurn,evidenceId};
  }
  async function runFoodAgricultureCatchUp(foodRuntime,context){
    var countryId=canonical(context.countryId),sessionId=String(context.sessionId||'').trim(),
      targetTurn=Math.max(0,Math.floor(num(context.periodTurn)||0)),periods=[];
    var progress=foodRuntime.getProgress({countryId,sessionId,targetTurn});
    var last=Math.max(0,Math.floor(num(progress?.lastProcessedTurn)||0));
    if(last>targetTurn)return{status:'FAILED',reason:'FOOD_CHECKPOINT_AHEAD_OF_CLOCK',lastProcessedTurn:last,targetTurn};
    for(var periodTurn=last+1;periodTurn<=targetTurn;periodTurn++){
      var result=await foodRuntime.runCountryDay({...context,periodTurn});
      if(String(result?.status||'').toUpperCase()!=='COMPLETED')
        return{status:'FAILED',reason:result?.reason||'FOOD_PERIOD_EXECUTION_FAILED',
          failedPeriodTurn:periodTurn,lastProcessedTurn:last,detail:result,periods};
      var refreshed=foodRuntime.getProgress({countryId,sessionId,targetTurn});
      var committedThrough=Math.max(0,Math.floor(num(refreshed?.lastProcessedTurn)||0));
      if(committedThrough<periodTurn)
        return{status:'FAILED',reason:'FOOD_PERIOD_CHECKPOINT_NOT_ADVANCED',
          failedPeriodTurn:periodTurn,lastProcessedTurn:committedThrough,detail:result,periods};
      last=committedThrough;periods.push(result);
      if(periodTurn<targetTurn&&(periodTurn-last+periods.length)%4===0)await yieldFactoryRuntimeToUi();
    }
    return{status:'COMPLETED',countryId,sessionId,lastProcessedTurn:last,processedPeriods:periods.length,
      periods,period:periods.length?periods[periods.length-1].period:null,
      reconciliation:periods.length?periods[periods.length-1].reconciliation||null:null,
      unobserved:periods.length?periods[periods.length-1].unobserved===true:false};
  }
  var dailyWorkloadRegistrationScheduler=null,dailyWorkloadRegistrationEndowment=null,
    dailyWorkloadRegistrationIndustrial=null,dailyWorkloadRegistrationFoodRuntime=null,
    dailyWorkloadResourcesReady=null,dailyWorkloadIndustrialReady=null,dailyWorkloadFoodReady=null;
  function dailyPipelineResultDetails(result){
    const source=result?.production||result?.runResult||result||{},
      reconciliation=result?.reconciliation||source?.reconciliation||{},parts=[];
    const reason=result?.reason||source?.reason||null;
    if(result?.processedPeriods!==undefined)parts.push('periods '+result.processedPeriods);
    if(source?.extractedRecordCount!==undefined)parts.push('extracted records '+source.extractedRecordCount);
    if(source?.processedOccurrenceCount!==undefined)parts.push('mine occurrences '+source.processedOccurrenceCount);
    if(source?.startedSiteCount!==undefined)parts.push('producing sites '+source.startedSiteCount);
    if(reconciliation?.ledgerQuantity!==undefined)parts.push('warehouse receipts '+reconciliation.ledgerQuantity);
    if(reconciliation?.finishedGoodsQuantity!==undefined)parts.push('finished goods '+reconciliation.finishedGoodsQuantity);
    if(reason)parts.push(reason);
    return{reason,summary:parts.join(' · ')||'No activity details returned'};
  }
  function publishDailyPipelineStatus(countryId,domainId,status,details){
    const cid=canonical(countryId),domain=String(domainId||'').trim().toLowerCase();
    if(!cid||!domain)return null;
    const previous=g.__OMEGA_DAILY_PIPELINE_STATUS__,
      same=previous&&previous.countryId===cid&&Number(previous.turn)===Number(turn()),
      domains=same&&previous.domains&&typeof previous.domains==='object'
        ?Object.assign({},previous.domains):{};
    domains[domain]=Object.assign({},domains[domain]||{},details||{},{
      status:String(status||'UNKNOWN').toUpperCase(),turn:turn(),updatedAtMs:Date.now()
    });
    const snapshot={countryId:cid,turn:turn(),status:domains.overall?.status||'RUNNING',
      lastChangedDomain:domain,phaseStatus:String(status||'UNKNOWN').toUpperCase(),
      updatedAtMs:Date.now(),domains};
    if(domain==='overall')snapshot.status=domains.overall.status;
    g.__OMEGA_DAILY_PIPELINE_STATUS__=snapshot;
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_DAILY_PIPELINE_STATUS_UPDATED',{detail:clone(snapshot)}));
    }catch(_){}
    return snapshot;
  }

  async function runDailyWorkloadPlan(countryId,endowment,industrial){
    var scheduler=g.Omega?.DailyWorkloadScheduler;
    if(!scheduler||typeof scheduler.registerDomain!=='function'||typeof scheduler.runPlan!=='function')return null;
    var cid=canonical(countryId),session=state()?.simulation?.session||{},
      sessionId=String(session.sessionId||'').trim(),targetTurn=Math.max(0,Math.floor(turn()));
    if(!sessionId||canonical(session.playerCountryId)!==cid)
      return{status:'FAILED',reason:'DAILY_WORKLOAD_ACTIVE_SESSION_IDENTITY_MISMATCH',countryId:cid};
    var baselineStatus=seedDailyWorkloadCheckpointBaselines(cid,sessionId,targetTurn,session);
    if(baselineStatus?.status!=='READY')return baselineStatus;
    var resourcesReady=!!endowment&&typeof endowment.startCountryProduction==='function';
    var industrialReady=!!industrial&&typeof industrial.runCountryTurn==='function';
    var foodRuntime=g.Omega?.FoodAgricultureRuntime||g.OmegaFoodAgricultureRuntime||null;
    var foodReady=!!foodRuntime&&typeof foodRuntime.getProgress==='function'&&typeof foodRuntime.runCountryDay==='function';
    var registrationChanged=scheduler!==dailyWorkloadRegistrationScheduler||
      endowment!==dailyWorkloadRegistrationEndowment||industrial!==dailyWorkloadRegistrationIndustrial||
      foodRuntime!==dailyWorkloadRegistrationFoodRuntime||resourcesReady!==dailyWorkloadResourcesReady||
      industrialReady!==dailyWorkloadIndustrialReady||foodReady!==dailyWorkloadFoodReady;
    if(registrationChanged){
      scheduler.registerDomain({
        id:'resources',label:'Mining & Raw Materials',pageId:'resource-ministry',priority:10,
        cadenceTurns:3,rotationOffset:0,enabled:resourcesReady,disabledReason:'RESOURCE_ENDOWMENT_RUNTIME_NOT_READY',
        getProgress:function(context){return dailyWorkloadProgress('resources',context);},
        skipSlice:function(context){return commitDailyWorkloadRotationNoop('resources',context);},
        runSlice:async function(context){
          var sliceCountry=context?.countryId||cid,periodTurn=context?.periodTurn;
          publishDailyPipelineStatus(sliceCountry,'resources','RUNNING',{
            periodTurn,reason:null,summary:'Mining rotation · reconciling every elapsed daily extraction period'
          });
          try{
            var result=await runCheckpointedResourceExtraction(context?.countryId||cid,endowment,{throughTurn:periodTurn});
            if(String(result?.status||'').toUpperCase()!=='COMPLETED'){
              publishDailyPipelineStatus(sliceCountry,'resources',result?.status||'FAILED',
                Object.assign({periodTurn},dailyPipelineResultDetails(result)));
              return result;
            }
            var committed=commitDailyWorkloadActivePeriod('resources',context,null,result);
            if(!committed.ok)return{status:'FAILED',reason:committed.reason,detail:committed};
            publishDailyPipelineStatus(sliceCountry,'resources','COMPLETED',
              Object.assign({periodTurn,lastProcessedTurn:committed.lastProcessedTurn,
                elapsedPeriods:result.processedPeriods??null},dailyPipelineResultDetails(result)));
            return Object.assign({},result,{rotation:{status:'ACTIVE_RECONCILED',lastActiveTurn:periodTurn,
              lastProcessedTurn:committed.lastProcessedTurn,evidenceId:committed.evidenceId}});
          }catch(error){
            publishDailyPipelineStatus(sliceCountry,'resources','FAILED',{
              periodTurn,reason:String(error&&error.message||error),summary:'Mine extraction stage threw an error'
            });
            throw error;
          }
        }
      });
      scheduler.registerDomain({
        id:'industrial',label:'Industrial Production',pageId:'industry',priority:20,
        cadenceTurns:3,rotationOffset:1,dependencies:['resources'],enabled:industrialReady&&resourcesReady,
        disabledReason:!resourcesReady?'RESOURCE_PHASE_REQUIRED':'INDUSTRIAL_RUNTIME_NOT_READY',
        getProgress:function(context){return dailyWorkloadProgress('industrial',context);},
        skipSlice:function(context){return commitDailyWorkloadRotationNoop('industrial',context);},
        runSlice:async function(context){
          var sliceCountry=context?.countryId||cid,periodTurn=context?.periodTurn;
          publishDailyPipelineStatus(sliceCountry,'industrial','RUNNING',{
            periodTurn,reason:null,summary:'Industry rotation · advancing factory cycles and transport across elapsed daily periods'
          });
          try{
            var result=await runCheckpointedIndustrialProduction(context?.countryId||cid,industrial,{throughTurn:periodTurn});
            if(String(result?.status||'').toUpperCase()!=='COMPLETED'){
              publishDailyPipelineStatus(sliceCountry,'industrial',result?.status||'FAILED',
                Object.assign({periodTurn},dailyPipelineResultDetails(result)));
              return result;
            }
            var committed=commitDailyWorkloadActivePeriod('industrial',context,null,result);
            if(!committed.ok)return{status:'FAILED',reason:committed.reason,detail:committed};
            publishDailyPipelineStatus(sliceCountry,'industrial','COMPLETED',
              Object.assign({periodTurn,lastProcessedTurn:committed.lastProcessedTurn,
                elapsedPeriods:result.processedPeriods??null},dailyPipelineResultDetails(result)));
            return Object.assign({},result,{rotation:{status:'ACTIVE_RECONCILED',lastActiveTurn:periodTurn,
              lastProcessedTurn:committed.lastProcessedTurn,evidenceId:committed.evidenceId}});
          }catch(error){
            publishDailyPipelineStatus(sliceCountry,'industrial','FAILED',{
              periodTurn,reason:String(error&&error.message||error),summary:'Industrial production stage threw an error'
            });
            throw error;
          }
        }
      });
      scheduler.registerDomain({
        id:'food',label:'Food & Agriculture',pageId:'agriculture_food',priority:30,
        cadenceTurns:3,rotationOffset:2,enabled:foodReady,disabledReason:'FOOD_AGRICULTURE_RUNTIME_NOT_READY',
        getProgress:function(context){return foodReady?dailyWorkloadProgress('food',context,foodRuntime):
          {lastProcessedTurn:targetTurn,status:'FOOD_AGRICULTURE_RUNTIME_NOT_READY'};},
        skipSlice:function(context){return commitDailyWorkloadRotationNoop('food',context,foodRuntime);},
        runSlice:async function(context){
          var sliceCountry=context?.countryId||cid,periodTurn=context?.periodTurn;
          publishDailyPipelineStatus(sliceCountry,'food','RUNNING',{
            periodTurn,reason:null,summary:'Food rotation · reconciling every elapsed day of production and population consumption'
          });
          try{
            var result=await runFoodAgricultureCatchUp(foodRuntime,context);
            if(String(result?.status||'').toUpperCase()!=='COMPLETED'){
              publishDailyPipelineStatus(sliceCountry,'food','FAILED',{
                periodTurn,reason:result?.reason||'FOOD_PERIOD_EXECUTION_FAILED',
                summary:'Food catch-up stopped before all elapsed periods reconciled'
              });
              return result;
            }
            var committed=commitDailyWorkloadActivePeriod('food',context,foodRuntime,result);
            if(!committed.ok)return{status:'FAILED',reason:committed.reason,detail:committed};
            var period=result?.period||{};
            var summary=result?.unobserved?'Population evidence unavailable; elapsed periods recorded as UNOBSERVED':
              'Reconciled '+Number(result.processedPeriods||0)+' daily periods · produced '+
              Number(period.productionTonnes||0).toFixed(2)+' t · consumed '+
              Number(period.consumedTonnes||0).toFixed(2)+' t · shortage '+
              Number(period.shortageTonnes||0).toFixed(2)+' t in latest period';
            publishDailyPipelineStatus(sliceCountry,'food','COMPLETED',{
              periodTurn,reason:null,summary,lastProcessedTurn:committed.lastProcessedTurn,
              elapsedPeriods:result.processedPeriods,reconciliationEvidenceId:committed.evidenceId
            });
            return Object.assign({},result,{rotation:{status:'ACTIVE_RECONCILED',lastActiveTurn:periodTurn,
              lastProcessedTurn:committed.lastProcessedTurn,evidenceId:committed.evidenceId}});
          }catch(error){
            publishDailyPipelineStatus(sliceCountry,'food','FAILED',{
              periodTurn,reason:String(error&&error.message||error),summary:'Food & Agriculture catch-up failed before reconciliation'
            });
            throw error;
          }
        }
      });
      dailyWorkloadRegistrationScheduler=scheduler;
      dailyWorkloadRegistrationEndowment=endowment;
      dailyWorkloadRegistrationIndustrial=industrial;
      dailyWorkloadRegistrationFoodRuntime=foodRuntime;
      dailyWorkloadResourcesReady=resourcesReady;
      dailyWorkloadIndustrialReady=industrialReady;
      dailyWorkloadFoodReady=foodReady;
    }
    var nav=g.navigator||{},ua=String(nav.userAgent||'');
    var constrainedDevice=/Android|Mobile|iPhone|iPad/i.test(ua)||Number(nav.deviceMemory||8)<=4||Number(nav.hardwareConcurrency||8)<=4;
    var catchUpBudgetMs=constrainedDevice?2400:4800;
    var schedulerLimits=scheduler.diagnostics?.().limits||{};
    var perPassBudgetMs=constrainedDevice?Number(schedulerLimits.MOBILE_BUDGET_MS)||1200:
      Number(schedulerLimits.DESKTOP_BUDGET_MS)||2400;
    var catchUpStartedAt=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
    var planInput={countryId:cid,sessionId,targetTurn};
    var domainResults={resources:null,industrial:null,food:null},domainSliceHistory=[],report=null,catchUpPasses=0,catchUpYields=0;
    function catchUpNow(){return typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();}
    function remainingCatchUpBudget(){return Math.max(0,catchUpBudgetMs-(catchUpNow()-catchUpStartedAt));}
    function boundedPlanInput(){
      return Object.assign({},planInput,{budgetMs:Math.max(100,Math.min(perPassBudgetMs,remainingCatchUpBudget()))});
    }
    function rememberDomainResults(plan){
      var rows=Array.isArray(plan?.results)?plan.results:[];
      for(var i=0;i<rows.length;i++){
        var row=rows[i]||{},id=String(row.id||''),result=row.result||{};
        if(id==='resources'||id==='industrial'||id==='food')domainResults[id]=result;
        if(id==='resources'||id==='industrial'||id==='food')domainSliceHistory.push({
          id:id,periodTurn:Number(row.periodTurn)||0,workKind:row.workKind||null,
          status:row.status||null,durationMs:Number(row.durationMs)||0,
          mainThreadBlockingMs:Number.isFinite(Number(row.mainThreadBlockingMs))?Number(row.mainThreadBlockingMs):null,
          longTaskCount:Number.isFinite(Number(row.longTaskCount))?Number(row.longTaskCount):null,
          maxLongTaskMs:Number.isFinite(Number(row.maxLongTaskMs))?Number(row.maxLongTaskMs):null,
          longAnimationFrameCount:Number.isFinite(Number(row.longAnimationFrameCount))?Number(row.longAnimationFrameCount):null,
          resultStatus:result.status||null,resultReason:result.reason||null
        });
      }
    }
    function pendingKey(rows){
      return(Array.isArray(rows)?rows:[]).map(function(row){
        return String(row.id||'')+':'+String(row.lastProcessedTurn||0)+':'+String(row.pendingDays||0);
      }).sort().join('|');
    }
    report=await scheduler.runPlan(boundedPlanInput());
    catchUpPasses++;
    rememberDomainResults(report);
    while(report?.status==='CATCHING_UP'){
      var before=pendingKey(report.pending),remaining=remainingCatchUpBudget();
      if(remaining<=50){
        report=Object.assign({},report,{status:'CATCHING_UP',catchUpBudgetExhausted:true,
          catchUpBudgetMs:catchUpBudgetMs,catchUpElapsedMs:Number((catchUpNow()-catchUpStartedAt).toFixed(2))});
        break;
      }
      await yieldFactoryRuntimeToUi();catchUpYields++;
      remaining=remainingCatchUpBudget();
      if(remaining<=50){
        report=Object.assign({},report,{status:'CATCHING_UP',catchUpBudgetExhausted:true,
          catchUpBudgetMs:catchUpBudgetMs,catchUpElapsedMs:Number((catchUpNow()-catchUpStartedAt).toFixed(2))});
        break;
      }
      var next=await scheduler.runPlan(boundedPlanInput());
      catchUpPasses++;
      rememberDomainResults(next);
      if(next?.status==='CATCHING_UP'&&
         (Number(next.processedSlices||0)<=0||pendingKey(next.pending)===before)){
        report=Object.assign({},next,{status:'FAILED',reason:'DAILY_WORKLOAD_CATCH_UP_STALLED'});
        break;
      }
      report=next;
    }
    if(report&&typeof report==='object'){
      report=Object.assign({},report,{catchUpPasses:catchUpPasses,catchUpYields:catchUpYields,
        catchUpBudgetMs:catchUpBudgetMs,catchUpElapsedMs:Number((catchUpNow()-catchUpStartedAt).toFixed(2)),
        catchUpBudgetExhausted:report.catchUpBudgetExhausted===true,domainResults:domainResults,
        domainSliceHistory:domainSliceHistory,
        industrialHandled:resourcesReady&&industrialReady,foodHandled:foodReady,
        rotation:{enabled:true,cadenceTurns:3,cycle:['MINING','INDUSTRY','FOOD'],
          activeSector:targetTurn%3===1?'MINING':targetTurn%3===2?'INDUSTRY':'FOOD'}});
    }
    return report;
  }
  function runTurnCore(cid){
    publishDailyPipelineStatus(cid,'overall','RUNNING',{reason:null,summary:'Daily economy pipeline started'});
    var perfEnabled=g.__OMEGA_RESOURCE_ECONOMY_PERF__===true;
    var bootPerformance=g.OmegaBootPerformanceMonitor;
    var telemetryEnabled=!!(bootPerformance&&typeof bootPerformance.recordSpan==='function');
    var perfStarted=perfEnabled?(typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now()):0;
    var perfProfile=perfEnabled?{turn:turn(),countryId:cid,phases:[]}:null;
    if(perfEnabled)g.__OMEGA_RESOURCE_ECONOMY_LAST_TURN_PROFILE=perfProfile;
    function measure(label,work){
      var started=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
      var previousStage=g.__OMEGA_RESOURCE_ECONOMY_ACTIVE_STAGE__||null;
      var activeStage={label:label,turn:turn(),countryId:cid,startedAt:started};
      g.__OMEGA_RESOURCE_ECONOMY_ACTIVE_STAGE__=activeStage;
      function clearStage(){
        if(g.__OMEGA_RESOURCE_ECONOMY_ACTIVE_STAGE__===activeStage)
          g.__OMEGA_RESOURCE_ECONOMY_ACTIVE_STAGE__=previousStage;
      }
      function finish(status,error){
        clearStage();
        if(!perfEnabled&&!telemetryEnabled)return;
        var ended=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
        var row={label:label,status:status,durationMs:Number((ended-started).toFixed(2))};
        if(error)row.error=String(error&&error.message||error);
        if(telemetryEnabled){
          try{bootPerformance.recordSpan('resource-economy.'+label,started,ended,
            {turn:turn(),countryId:cid,status:status});}catch(_){}
        }
        if(perfEnabled){
          perfProfile.phases.push(row);
          try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_PHASE '+JSON.stringify(Object.assign({turn:turn(),countryId:cid},row)));}catch(_){}
        }
      }
      try{
        var value=work();
        if(value&&typeof value.then==='function')return value.then(function(result){finish('COMPLETED');return result;},function(error){finish('FAILED',error);throw error;});
        finish('COMPLETED');return value;
      }catch(error){finish('FAILED',error);throw error;}
    }
    return measure('load-rules',function(){return loadRules();}).then(async function(){
      measure('install-handlers-events',function(){installHandlers();installEvents();});
      var publicationScope={turn:turn(),countryId:canonical(cid),finishedGoodsRows:[],
        materialOwners:{},economyPublished:false,offersPublished:false,registrationEventsPublished:false,
        economyPublication:null,offerPublication:null};
      var previousPublicationScope=activeTurnPublicationScope;
      activeTurnPublicationScope=publicationScope;
      try{
      // Capture the opening physical stock position before extraction, transport,
      // production, deterioration, trade or Treasury mutations for this country turn.
      var stockFlowOpening=measure('capture-stock-flow-period',function(){
        return resourceCommand('OMEGA_RESOURCE_ECON_CAPTURE_STOCK_FLOW_PERIOD',cid,{periodId:'GAME_TURN_'+turn()});
      });
      if(!stockFlowOpening||stockFlowOpening.status!=='APPLIED'){
        emit('OMEGA_RESOURCE_STOCK_FLOW_HEALTH',cid,{
          status:'DEGRADED',reason:'OPENING_STOCK_FLOW_CAPTURE_FAILED',
          detail:stockFlowOpening,turn:turn()
        },'resource-economy');
      }
      if(g.OmegaResourceNationalDemandRuntime){
        try{
          if(typeof g.OmegaResourceNationalDemandRuntime.prepareCountry==='function')
            await measure('national-demand-prepare-country',function(){return g.OmegaResourceNationalDemandRuntime.prepareCountry(cid);});
          else if(!g.__OmegaResourceNationalDemandPrepared&&typeof g.OmegaResourceNationalDemandRuntime.prepare==='function'){
            await measure('national-demand-prepare-world-fallback',function(){return g.OmegaResourceNationalDemandRuntime.prepare();});
            g.__OmegaResourceNationalDemandPrepared=true;
          }
        }catch(error){
          emit('OMEGA_RESOURCE_DEMAND_RUNTIME_HEALTH',cid,{status:'DEGRADED',reason:String(error&&error.message||error),turn:turn()},'resource-economy');
        }
      }
      var endowment=g.OmegaResourceEndowmentRuntime||g.Omega&&g.Omega.ResourceEndowmentRuntime;
      var industrialResult=null;
      var industrial=g.Omega&&g.Omega.ResourceIndustrialNetwork;
      var workloadPlan=null,extractionResult=null,industrialCheckpointed=false;
      var catchUpWindows=0,totalCatchUpElapsedMs=0,totalCatchUpPasses=0,totalCatchUpYields=0;
      var previousCatchUpPendingKey=null,noProgressWindows=0;
      // A single window has a strict overall budget across every scheduler.runPlan pass.
      // When its budget is consumed, yield to the browser and resume the same persisted
      // domain checkpoints in a fresh window. The turn participant stays pending: no
      // Treasury, Market, publication or next-day commit can run until all domains finish.
      while(true){
        try{
          workloadPlan=await measure('universal-daily-workload-plan',function(){
            return runDailyWorkloadPlan(cid,endowment,industrial);
          });
        }catch(error){
          workloadPlan={status:'FAILED',reason:String(error&&error.message||error)};
        }
        if(workloadPlan?.status!=='CATCHING_UP')break;
        catchUpWindows++;
        totalCatchUpElapsedMs+=Math.max(0,Number(workloadPlan.catchUpElapsedMs)||0);
        totalCatchUpPasses+=Math.max(0,Number(workloadPlan.catchUpPasses)||0);
        totalCatchUpYields+=Math.max(0,Number(workloadPlan.catchUpYields)||0);
        var pendingRows=Array.isArray(workloadPlan.pending)?workloadPlan.pending:[];
        var pendingWindowKey=pendingRows.map(function(row){
          return String(row.id||'')+':'+String(row.lastProcessedTurn||0)+':'+String(row.pendingDays||0);
        }).sort().join('|');
        if(!Number(workloadPlan.processedSlices||0)||pendingWindowKey===previousCatchUpPendingKey)
          noProgressWindows++;
        else noProgressWindows=0;
        previousCatchUpPendingKey=pendingWindowKey;
        if(noProgressWindows>=1){
          workloadPlan=Object.assign({},workloadPlan,{status:'FAILED',
            reason:'DAILY_WORKLOAD_CATCH_UP_NO_PROGRESS'});
          break;
        }
        publishDailyPipelineStatus(cid,'overall','RUNNING',{
          reason:null,summary:'Daily workload continuation · bounded catch-up window '+catchUpWindows,
          pending:pendingRows,catchUpElapsedMs:totalCatchUpElapsedMs
        });
        await yieldFactoryRuntimeToUi();
      }
      if(workloadPlan&&typeof workloadPlan==='object'){
        workloadPlan=Object.assign({},workloadPlan,{catchUpWindows:catchUpWindows,
          totalCatchUpElapsedMs:Number(totalCatchUpElapsedMs.toFixed(2)),
          totalCatchUpPasses:totalCatchUpPasses,totalCatchUpYields:totalCatchUpYields});
      }
      if(perfProfile&&workloadPlan){
        var workloadRows=Array.isArray(workloadPlan.domainSliceHistory)&&workloadPlan.domainSliceHistory.length
          ?workloadPlan.domainSliceHistory:(Array.isArray(workloadPlan.results)?workloadPlan.results:[]);
        perfProfile.dailyWorkload={
          status:workloadPlan.status||null,
          processedSlices:Number(workloadPlan.processedSlices)||0,
          elapsedMs:Number(workloadPlan.elapsedMs)||0,
          budgetMs:Number(workloadPlan.budgetMs)||0,
          maxSlices:Number(workloadPlan.maxSlices)||0,
          catchUpWindows:catchUpWindows,
          catchUpPasses:totalCatchUpPasses,
          catchUpYields:totalCatchUpYields,
          totalCatchUpElapsedMs:Number(totalCatchUpElapsedMs.toFixed(2)),
          pending:(Array.isArray(workloadPlan.pending)?workloadPlan.pending:[]).map(function(row){return{
            id:row.id||null,lastProcessedTurn:Number(row.lastProcessedTurn)||0,
            pendingDays:Number(row.pendingDays)||0,status:row.status||null
          };}),
          results:workloadRows.map(function(row){
            var result=row&&row.result||{};
            return{
              id:row.id||null,pageId:row.pageId||null,periodTurn:Number(row.periodTurn)||0,
              workKind:row.workKind||null,status:row.status||null,durationMs:Number(row.durationMs)||0,
              mainThreadBlockingMs:Number.isFinite(Number(row.mainThreadBlockingMs))?Number(row.mainThreadBlockingMs):null,
              longTaskCount:Number.isFinite(Number(row.longTaskCount))?Number(row.longTaskCount):null,
              maxLongTaskMs:Number.isFinite(Number(row.maxLongTaskMs))?Number(row.maxLongTaskMs):null,
              longAnimationFrameCount:Number.isFinite(Number(row.longAnimationFrameCount))?Number(row.longAnimationFrameCount):null,
              resultStatus:result.status||null,resultReason:result.reason||null,
              processedPeriods:Number(result.processedPeriods)||null,
              extractedRecordCount:Number(result.extractedRecordCount)||null,
              processedOccurrenceCount:Number(result.processedOccurrenceCount)||null,
              startedSiteCount:Number(result.startedSiteCount)||null
            };
          }),
          domains:(Array.isArray(workloadPlan.domains)?workloadPlan.domains:[]).map(function(row){return{
            id:row.id||null,label:row.label||null,lastProcessedTurn:Number(row.lastProcessedTurn)||0,
            pendingDays:Number(row.pendingDays)||0,status:row.status||null
          };})
        };
      }
      if(workloadPlan){
        var resultRows=Array.isArray(workloadPlan.results)?workloadPlan.results:[],
          resourceWork=resultRows.filter(function(row){return row.id==='resources';}).pop()||null,
          industrialWork=resultRows.filter(function(row){return row.id==='industrial';}).pop()||null,
          domainResults=workloadPlan.domainResults||{};
        extractionResult=domainResults.resources||resourceWork?.result||null;
        industrialResult=domainResults.industrial||industrialWork?.result||null;
        industrialCheckpointed=workloadPlan.industrialHandled===true;
        if(workloadPlan.status==='FAILED'){
          var failedReason=workloadPlan.failure?.reason||workloadPlan.reason||'DAILY_WORKLOAD_PHASE_FAILED';
          emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{
            status:'DEGRADED',reason:failedReason,turn:turn(),
            failedDomain:workloadPlan.failure?.domainId||null,
            pending:workloadPlan.pending||[]
          },'resource-economy');
        }
      }else{
        // Compatibility fallback for isolated hosts which do not load the universal
        // workload scheduler. The canonical browser application loads it before this runtime.
        extractionResult=await measure('endowment-start-country-production-resource-phase-checkpointed',function(){
          return runCheckpointedResourceExtraction(cid,endowment);
        });
        if(industrial&&typeof industrial.runCountryTurn==='function'){
          try{
            industrialResult=await measure('industrial-run-country-turn',function(){
              return runCheckpointedIndustrialProduction(cid,industrial);
            });
          }catch(error){
            emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{status:'DEGRADED',reason:String(error&&error.message||error),turn:turn()},'resource-economy');
          }
        }
      }
      if(extractionResult&&['FAILED','BLOCKED','WAITING_DEPENDENCIES'].includes(String(extractionResult.status||'').toUpperCase())){
        emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{
          status:'DEGRADED',reason:extractionResult.reason||'RESOURCE_EXTRACTION_FAILED',turn:turn()
        },'resource-economy');
      }
      if(workloadPlan&&workloadPlan.status==='CATCHING_UP'){
        emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{
          status:'DEGRADED',reason:'DAILY_WORKLOAD_CATCHING_UP',turn:turn(),
          pending:workloadPlan.pending||[],processedSlices:workloadPlan.processedSlices
        },'resource-economy');
      }
      if(workloadPlan&&String(workloadPlan.status||'').toUpperCase()!=='COMPLETED'){
        var incompleteReason=workloadPlan.failure?.reason||workloadPlan.reason||'DAILY_WORKLOAD_NOT_RECONCILED',
          failedDomain=String(workloadPlan.failure?.domainId||'').toLowerCase();
        publicationScope.failed=true;
        if(failedDomain==='resources'||failedDomain==='industrial')
          publishDailyPipelineStatus(cid,failedDomain,'FAILED',{reason:incompleteReason,summary:'Execution stopped before period reconciliation'});
        publishDailyPipelineStatus(cid,'overall','FAILED',{
          reason:incompleteReason,failedDomain:failedDomain||null,
          summary:'A required production phase failed; downstream work was not reported as completed'
        });
        throw new Error('DAILY_WORKLOAD_NOT_RECONCILED:'+incompleteReason);
      }
      publishDailyPipelineStatus(cid,'treasury','RUNNING',{
        reason:null,summary:'Reconciling inventory, company cash flow and fiscal receipts'
      });
      try{
        await measure('process-country-finalization',function(){
          return processCountryForTurn(cid,industrialResult,industrialCheckpointed);
        });
        publishDailyPipelineStatus(cid,'treasury','COMPLETED',{
          reason:null,summary:'Country inventory, fiscal and treasury finalization completed'
        });
      }catch(error){
        publicationScope.failed=true;
        var treasuryFailure=String(error&&error.message||error);
        publishDailyPipelineStatus(cid,'treasury','FAILED',{reason:treasuryFailure,summary:'Treasury finalization failed'});
        publishDailyPipelineStatus(cid,'overall','FAILED',{reason:treasuryFailure,failedDomain:'treasury',summary:'Treasury finalization failed'});
        emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{status:'DEGRADED',reason:treasuryFailure,turn:turn()},'resource-economy');
        throw error;
      }
      // World market data may be read as a shared reference; state-changing trade,
      // inventory and production ticks are invoked only for the player country.
      var marketFailure=null,marketAttempted=false;
      publishDailyPipelineStatus(cid,'market','RUNNING',{
        reason:null,summary:'Rebuilding country market offers and processing trade settlement'
      });
      if(g.OmegaGlobalMarket&&typeof g.OmegaGlobalMarket.rebuildCountry==='function'){
        marketAttempted=true;
        try{await measure('global-market-rebuild-country',function(){return g.OmegaGlobalMarket.rebuildCountry(cid);});}
        catch(error){marketFailure=String(error&&error.message||error);}
      }
      if(g.OmegaGlobalTrade&&typeof g.OmegaGlobalTrade.processCountry==='function'){
        marketAttempted=true;
        try{measure('global-trade-process-country',function(){return g.OmegaGlobalTrade.processCountry(cid);});}
        catch(error){marketFailure=marketFailure||String(error&&error.message||error);}
      }
      publishDailyPipelineStatus(cid,'market',marketFailure?'FAILED':marketAttempted?'COMPLETED':'NOT_AVAILABLE',{
        reason:marketFailure,summary:marketFailure?'Market/settlement stage failed':
          marketAttempted?'Market rebuild and trade processing invoked':'Market runtime unavailable'
      });
      var healthRow=measure('dashboard-health',function(){return dashboardHealth(cid);});
      emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,healthRow,'resource-economy');
      try{
        if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function'){
          g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_ECONOMY_UPDATED',{detail:dashboardRow}));
        }
      }catch(_){}
      return{status:'COMPLETED',turn:turn(),countryId:cid,extraction:extractionResult,
        catchUp:{windows:catchUpWindows,totalElapsedMs:Number(totalCatchUpElapsedMs.toFixed(2)),
          schedulerPasses:totalCatchUpPasses,yields:totalCatchUpYields}};
      }finally{
        try{
          if(!publicationScope.failed&&(!publicationScope.economyPublished||!publicationScope.offersPublished||
             !publicationScope.registrationEventsPublished)){
            measure('turn-publication',function(){return publishTurnPublication(publicationScope);});
          }
        }catch(error){
          publicationScope.failed=true;
          var publicationError=String(error&&error.message||error);
          emit('OMEGA_RESOURCE_ECONOMY_RUNTIME_HEALTH',cid,{
            status:'DEGRADED',reason:'DEFERRED_PUBLICATION_FAILED:'+publicationError,turn:turn()
          },'resource-economy');
          publishDailyPipelineStatus(cid,'overall','DEGRADED',{
            reason:'DEFERRED_PUBLICATION_FAILED:'+publicationError,
            summary:'Production completed but market publication failed'
          });
        }
        if(!publicationScope.failed){
          publishDailyPipelineStatus(cid,'overall',marketFailure||!marketAttempted?'DEGRADED':'COMPLETED',{
            reason:marketFailure||(!marketAttempted?'MARKET_RUNTIME_UNAVAILABLE':null),
            summary:marketFailure?'Core production completed; market settlement failed':
              marketAttempted?'Mining, industry, market and treasury stages completed':'Core production completed; market runtime unavailable'
          });
        }
        if(perfEnabled){
          var perfEnded=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():Date.now();
          perfProfile.totalMs=Number((perfEnded-perfStarted).toFixed(2));
          try{console.info('[SAB34_PROGRESS] RESOURCE_ECONOMY_TURN_PROFILE '+JSON.stringify(perfProfile));}catch(_){}
        }
        if(activeTurnPublicationScope===publicationScope)activeTurnPublicationScope=previousPublicationScope;
      }
    });
  }
  var resourceTurnPromises=new Map(),resourceTurnTail=Promise.resolve();
  function runTurn(){
    var cid=playerSimulationCountryId();
    if(!cid)return Promise.resolve({status:'SKIPPED',reason:'PLAYER_COUNTRY_NOT_SELECTED',turn:turn()});
    var key=String(turn())+':'+String(cid);
    if(resourceTurnPromises.has(key))return resourceTurnPromises.get(key);
    var task=resourceTurnTail.catch(function(){return undefined;}).then(function(){return runTurnCore(cid);});
    resourceTurnTail=task.then(function(){return undefined;},function(){return undefined;});
    resourceTurnPromises.set(key,task);
    while(resourceTurnPromises.size>6)resourceTurnPromises.delete(resourceTurnPromises.keys().next().value);
    return task;
  }
  function runResourceEconomyTurnParticipant(){
    var cid=playerSimulationCountryId();
    if(!cid)return Promise.resolve({status:'SKIPPED',reason:'PLAYER_COUNTRY_NOT_SELECTED',turn:turn()});
    var token=String(turn())+':'+cid;
    if(g.__OmegaResourceEconomyV2Turn===token)
      return Promise.resolve({status:'SKIPPED',reason:'TURN_ALREADY_PUBLISHED',turn:turn(),countryId:cid});
    return runTurn().then(function(result){
      if(result&&result.status==='COMPLETED')g.__OmegaResourceEconomyV2Turn=token;
      return result;
    });
  }

  function installResourceEconomyTurnParticipant(){
    var simulation=g.Omega&&g.Omega.Simulation;
    if(simulation&&(typeof simulation.registerSubsystem==='function'||typeof simulation.registerTurnParticipant==='function')){
      if(resourceEconomyLegacyTurnListener&&typeof g.removeEventListener==='function'){
        g.removeEventListener('OMEGA_SIMULATION_TURN_COMMITTED',resourceEconomyLegacyTurnListener);
        resourceEconomyLegacyTurnListener=null;
      }
      if(!resourceEconomyTurnParticipantRegistered){
        var register=simulation.registerSubsystem||simulation.registerTurnParticipant;
        register.call(simulation,'omega.resource-economy.player-country',runResourceEconomyTurnParticipant,{priority:0});
        resourceEconomyTurnParticipantRegistered=true;
      }
      return true;
    }
    if(!resourceEconomyLegacyTurnListener&&typeof g.addEventListener==='function'){
      resourceEconomyLegacyTurnListener=runResourceEconomyTurnParticipant;
      g.addEventListener('OMEGA_SIMULATION_TURN_COMMITTED',resourceEconomyLegacyTurnListener);
    }
    return false;
  }

  var resourceUiRefreshPending=false;
  function scheduleResourceEconomyUiRefresh(){
    if(resourceUiRefreshPending)return;
    resourceUiRefreshPending=true;
    var refresh=function(){
      resourceUiRefreshPending=false;
      // Resource production, inventories and treasury calculations run in the
      // committed turn participant. Only the visual chapter repaint is skipped
      // while the world map is the active screen.
      if(g.Game&&g.Game.Map&&g.Game.Map.__omegaMapUiActive===true)return;
      if(g.document&&g.document.visibilityState==='hidden')return;
      ui();
      refreshUI();
    };
    if(typeof g.requestAnimationFrame==='function')g.requestAnimationFrame(refresh);
    else if(typeof g.setTimeout==='function')g.setTimeout(refresh,0);
    else Promise.resolve().then(refresh);
  }
  var uiOriginal=null;
  function esc(v){return String(v==null?'':v).replace(/[&<>"]/g,function(ch){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch];});}
  function money(v){
    var n=num(v),formatter=g.OmegaNumberFormat;
    if(n===null)return '—';
    return formatter&&typeof formatter.compact==='function'?formatter.compact(n,{maximumFractionDigits:2}):n.toLocaleString(undefined,{maximumFractionDigits:2});
  }
  function sig(v){
    var n=num(v),formatter=g.OmegaNumberFormat;
    if(n===null)return '—';
    return (n>0?'+':'')+(formatter&&typeof formatter.compact==='function'?formatter.compact(n,{maximumFractionDigits:2}):n.toLocaleString(undefined,{maximumFractionDigits:2}));
  }
  function pct(v){var n=num(v);return n===null?'—':(n*100).toFixed(2)+'%';}
  function ui(){
    if(!g.CountryIOS||typeof g.CountryIOS.renderChapter5_Resources!=='function')return;
    if(g.__OmegaResourceEconomyV2UI)return;
    uiOriginal=g.CountryIOS.renderChapter5_Resources;
    g.CountryIOS.renderChapter5_Resources=function(c){
      var d=dashboard(c);if(!d||!d.countryId)return uiOriginal.call(this,c);
      var mines=d.mines.rows.map(function(m){return'<div class="omega-re2-row"><div><b>'+esc(m.depositName)+'</b><small>'+esc(m.resourceId)+' · '+esc(m.sourceDatasetId||'RESOURCE_JSON')+'</small></div><span>'+esc(m.status)+'</span><strong>'+money(m.outputThisTurn)+'</strong><strong>'+pct(m.purity)+'</strong><strong>'+money(m.outputCumulative)+'</strong><em>'+esc(m.batchId||'—')+'</em><small>'+esc(m.warehouseId||'—')+'</small></div>';}).join('')||'<div class="omega-re2-empty">No authoritative mine records are observed.</div>';
      var inv=Object.keys(d.inventory.actual).sort().map(function(r){return'<div class="omega-re2-line"><span>'+esc(r)+'</span><strong>'+money(d.inventory.actual[r])+'</strong><em>'+sig(d.inventory.delta[r])+'</em></div>';}).join('')||'<div class="omega-re2-empty">No authoritative inventory is observed.</div>';
      var demandRows=(d.nationalDemand&&Array.isArray(d.nationalDemand.resources)?d.nationalDemand.resources:[]).map(function(r){return'<div class="omega-re2-row"><div><b>'+esc(r.resourceId)+'</b><small>'+esc(r.unit||'UNIT UNOBSERVED')+' · priority '+esc(r.priority==null?'—':r.priority)+'</small></div><span>'+esc(r.status||'UNKNOWN')+'</span><strong>'+money(r.demandPerDay!=null?r.demandPerDay:r.demand)+'</strong><strong>'+money(r.nationalConsumption)+'</strong><strong>'+money(r.unmetDemand)+'</strong><em>'+money(r.inventoryAfter)+'</em><small>'+(r.stockCoverageDays==null?'coverage unknown':money(r.stockCoverageDays)+' days')+'</small></div>';}).join('')||'<div class="omega-re2-empty">National demand has not been calculated for this country yet.</div>';
      var warehouse=Object.keys(d.inventory.warehouse.availableByResource||{}).sort().map(function(r){return'<div class="omega-re2-line"><span>'+esc(r)+'</span><strong>'+money(d.inventory.warehouse.availableByResource[r])+'</strong><em>stored</em></div>';}).join('')||'<div class="omega-re2-empty">Warehouse is empty.</div>';
      var batches=d.inventory.batchRows.map(function(b){return'<div class="omega-re2-line"><span>'+esc(b.batchId)+'<small>'+esc(b.resourceId)+' · '+esc(b.stage||'RAW')+'</small></span><strong>'+money(b.remainingQuantity!=null?b.remainingQuantity:b.quantity)+'</strong><em>'+pct(b.purity)+'</em></div>';}).join('')||'<div class="omega-re2-empty">No material batches recorded.</div>';
      var history=d.telemetry.mineProductionHistory.slice().reverse().slice(0,16).map(function(x){return'<div class="omega-re2-line"><span>'+esc(x.mineName||x.mineId)+'<small>T'+esc(x.turn)+' · '+esc(x.resourceId)+' · '+esc(x.batchId)+'</small></span><strong>'+money(x.quantity)+'</strong><em>'+pct(x.purity)+'</em></div>';}).join('')||'<div class="omega-re2-empty">No mine production history recorded.</div>';
      var factoryEvents=d.telemetry.factoryInputEvents.slice().reverse().slice(0,16).map(function(x){return'<div class="omega-re2-line"><span>'+esc(x.batchId||'—')+'<small>'+esc(x.resourceId||'')+' · T'+esc(x.simulationTurn)+'</small></span><strong>'+money(x.quantity)+'</strong><em>'+pct(x.purity)+'</em></div>';}).join('')||'<div class="omega-re2-empty">No factory-input events recorded.</div>';
      var bl=d.industry.blockedFacilities.map(function(x){return'<div class="omega-re2-line"><span>'+esc(x.facilityId)+'</span><em>'+esc(x.reason||'UNKNOWN')+'</em></div>';}).join('')||'<div class="omega-re2-empty">No blocked facility is recorded.</div>';
      var comp=Object.keys(d.treasury.companyAccounts).slice(-12).map(function(k){var x=d.treasury.companyAccounts[k]||{};return'<div class="omega-re2-line"><span>'+esc(k)+'</span><strong>'+sig(x.runtimeNetCashFlow)+'</strong><small>received '+money(x.paymentsReceived)+' · paid '+money(x.paymentsMade)+' · tax '+money(x.taxPaid)+' · opening '+esc(x.openingCashStatus||'UNKNOWN')+'</small></div>';}).join('')||'<div class="omega-re2-empty">No company cash-flow records yet.</div>';
      var f=d.treasury.fiscalThisTurn||{},pipeline=d.pipeline||{},pipelineDomains=pipeline.domains||{};
      var pipelineRows=[
        ['resources','MINE → RAW WAREHOUSE'],
        ['industrial','FACTORY INPUT → FINISHED GOODS'],
        ['market','MARKET / BUYER SETTLEMENT'],
        ['treasury','TREASURY / FISCAL']
      ].map(function(pair){
        var stage=pipelineDomains[pair[0]]||{},stageStatus=String(stage.status||'WAITING').toUpperCase(),
          stageDetail=stage.reason||stage.summary||'Waiting for this day\'s execution';
        return'<div class="omega-re2-line"><span>'+esc(pair[1])+'</span><strong>'+esc(stageStatus)+'</strong><em>'+esc(stageDetail)+'</em></div>';
      }).join('');
      if(!pipelineRows)pipelineRows='<div class="omega-re2-empty">No daily execution status is available yet.</div>';
      return'<div class="omega-re2">'+
        '<section class="omega-re2-head"><div><small>RESOURCE ECONOMIC CONTROL // LIVE</small><h3>'+esc(d.countryId)+' RESOURCE → INDUSTRY → MARKET → TREASURY</h3><p>Turn '+d.turn+' · local mines '+d.mines.total+' · world mines '+d.health.worldMineCount+' · world active '+d.health.worldActiveMines+' · world blocked '+d.health.worldBlockedMines+'</p></div><b>'+esc(d.health.status)+'</b></section>'+
        '<section class="omega-re2-kpi"><div><small>MINES</small><strong>'+d.mines.total+'</strong><em>'+d.mines.active+' active · '+d.mines.blocked+' blocked</em></div><div><small>INVENTORY LOTS</small><strong>'+d.inventory.lotCount+'</strong><em>'+d.inventory.batches+' tracked batches</em></div><div><small>MINE PATHS</small><strong>'+d.inventory.minePathCount+'</strong><em>sovereign paths</em></div><div><small>TREASURY RECEIPTS</small><strong>+'+money(d.fiscalReceiptThisTurn)+'</strong><em>'+d.treasury.extractionFiscalPendingCount+' extraction entries pending valuation</em></div></section>'+
        '<div class="omega-re2-panel wide"><header>DAILY EXECUTION STATUS <span>'+esc(pipeline.status||'WAITING')+' · turn '+esc(pipeline.turn==null?d.turn:pipeline.turn)+'</span></header><div class="omega-re2-scroll">'+pipelineRows+'</div></div>'+
        '<section class="omega-re2-flow"><b>LIVE MATERIAL & MONEY FLOW</b><div>DEPOSIT ↓ EXTRACTION ↓ BATCH ↓ RAW INVENTORY ↓ PROCESSING ↓ INTERMEDIATE ↓ FACTORY ↓ FINISHED GOODS ↓ MARKET ↓ SETTLEMENT ↓ TREASURY</div></section>'+
        '<section class="omega-re2-grid"><div class="omega-re2-panel wide"><header>NATIONAL DEMAND & CONSUMPTION <span>'+esc(d.nationalDemand.status)+' · '+(d.nationalDemand.modeled||0)+' modeled · '+(d.nationalDemand.shortages||0)+' shortages · '+(d.nationalDemand.unknown||0)+' unknown</span></header><div class="omega-re2-scroll">'+demandRows+'</div><footer>Demand is displayed as a daily rate; consumption and unmet demand are quantities for the current simulation turn. Coverage estimates usable-stock days.</footer></div>'+
        '<div class="omega-re2-panel wide"><header>OPERATING MINE REGISTER <span>'+d.mines.total+' sites · output / purity / batch</span></header><div class="omega-re2-scroll">'+mines+'</div></div>'+
        '<div class="omega-re2-panel"><header>AUTHORITATIVE INVENTORY <span>aggregate physical state</span></header><div class="omega-re2-scroll">'+inv+'</div></div>'+
        '<div class="omega-re2-panel"><header>RAW-MATERIAL WAREHOUSE <span>'+esc(d.inventory.warehouse.warehouseId||'UNAVAILABLE')+'</span></header><div class="omega-re2-scroll">'+warehouse+'</div></div>'+
        '<div class="omega-re2-panel"><header>TRACKED MATERIAL BATCHES <span>'+d.inventory.batches+' lots</span></header><div class="omega-re2-scroll">'+batches+'</div></div>'+
        '<div class="omega-re2-panel"><header>MINE PRODUCTION LOG <span>latest 16 receipts</span></header><div class="omega-re2-scroll">'+history+'</div></div>'+
        '<div class="omega-re2-panel"><header>FACTORY INPUT EVENT LOG <span>'+d.telemetry.factoryInputEvents.length+' recorded</span></header><div class="omega-re2-scroll">'+factoryEvents+'</div></div>'+
        '<div class="omega-re2-panel"><header>PROCESSING / FACTORY <span>'+esc(d.industry.runtime.status||'UNKNOWN')+'</span></header><div class="omega-re2-scroll">'+bl+'</div></div>'+
        '<div class="omega-re2-panel"><header>MARKET / INTERNAL CONTRACTS <span>'+d.market.autoOffers+' live offers</span></header><div class="omega-re2-scroll"><div class="omega-re2-line"><span>Domestic contracts this turn</span><strong>'+d.market.domesticSalesThisTurn+'</strong><em>recorded '+d.market.domesticSalesTotal+'</em></div></div></div>'+
        '<div class="omega-re2-panel"><header>TREASURY / FISCAL RECEIPTS <span>turn '+d.turn+'</span></header><div class="omega-re2-scroll"><div class="omega-re2-line"><span>Extraction fiscal entries</span><strong>'+d.treasury.extractionFiscalPendingCount+'</strong><em>pending market valuation</em></div><div class="omega-re2-line"><span>Royalty</span><strong>+'+money(f.royalty)+'</strong></div><div class="omega-re2-line"><span>Resource tax</span><strong>+'+money(f.resourceTax)+'</strong></div><div class="omega-re2-line"><span>Corporate tax</span><strong>+'+money(f.corporateTax)+'</strong></div><div class="omega-re2-line"><span>Export duty</span><strong>+'+money(f.exportDuty)+'</strong></div><div class="omega-re2-line"><span>Budget input this turn</span><strong>+' + money(d.treasury.resourceBudgetContributionThisTurn) + '</strong></div><div class="omega-re2-total"><span>TOTAL</span><strong>+'+money(f.total)+'</strong></div><small>Revenue '+money(d.treasury.revenue)+' · Tax revenue '+money(d.treasury.taxRevenue)+' · Available '+money(d.treasury.available)+' · Reserves '+money(d.treasury.reserves)+'</small></div></div>'+
        '<div class="omega-re2-panel"><header>COMPANY CASH FLOW <span>runtime deltas</span></header><div class="omega-re2-scroll">'+comp+'</div></div>'+
        '<div class="omega-re2-panel"><header>INCREASE / DECREASE <span>this turn</span></header><div class="omega-re2-scroll">'+Object.keys(d.inventory.delta).sort().map(function(k){return'<div class="omega-re2-line"><span>'+esc(k)+'</span><strong>'+sig(d.inventory.delta[k])+'</strong></div>';}).join('')+'</div></div></section>'+
        '<footer>Rules '+esc(d.health.rulesVersion||'UNKNOWN')+' · data authority '+esc(d.health.dataAuthority||'UNKNOWN')+' · legacy balances are preserved and explicitly marked</footer></div>';
    };
    var s=document.createElement('style');s.id='omega-re2-style';s.textContent='.omega-re2{font-family:var(--font-mono,monospace);color:#dce8f0;display:flex;flex-direction:column;gap:10px;padding:2px 2px 28px}.omega-re2-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;background:linear-gradient(135deg,rgba(6,16,29,.98),rgba(15,29,47,.98));border:1px solid rgba(91,213,255,.35);border-radius:12px;padding:14px}.omega-re2-head small{color:#61d7ff;letter-spacing:1.4px;font-size:8px}.omega-re2-head h3{margin:5px 0;font-size:14px;color:#f4f8fb}.omega-re2-head p{margin:0;color:#6f879a;font-size:9px}.omega-re2-head>b{font-size:8px;border:1px solid currentColor;border-radius:999px;padding:6px 8px}.omega-re2-kpi{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.omega-re2-kpi>div,.omega-re2-panel{background:rgba(7,17,29,.96);border:1px solid rgba(255,255,255,.07);border-radius:9px}.omega-re2-kpi>div{padding:9px}.omega-re2-kpi small{display:block;color:#6d8497;font-size:7px}.omega-re2-kpi strong{display:block;color:#edf6fa;font-size:17px}.omega-re2-kpi em{font-size:7px;color:#7297ac;font-style:normal}.omega-re2-flow{background:rgba(4,11,21,.97);border:1px solid rgba(165,113,255,.22);border-radius:9px;padding:9px;font-size:8px;color:#c8b1ff}.omega-re2-flow div{margin-top:6px;color:#8ea3b2;line-height:1.8}.omega-re2-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.omega-re2-panel{overflow:hidden;min-width:0}.omega-re2-panel.wide{grid-column:1/-1}.omega-re2-panel header{padding:8px 9px;border-bottom:1px solid rgba(255,255,255,.06);font-size:8px;font-weight:800;display:flex;justify-content:space-between}.omega-re2-panel header span{color:#6d8497;font-weight:400}.omega-re2-scroll{max-height:250px;overflow:auto}.omega-re2-row{display:grid;grid-template-columns:2.0fr .8fr 1fr .7fr 1fr 1.25fr 1.1fr;gap:5px;align-items:center;padding:7px 8px;border-bottom:1px solid rgba(255,255,255,.04);font-size:8px}.omega-re2-row b{display:block;color:#e9f3f7}.omega-re2-row small,.omega-re2-line small{color:#6a8193;font-size:7px}.omega-re2-line{display:grid;grid-template-columns:1fr auto auto;gap:8px;padding:7px 9px;border-bottom:1px solid rgba(255,255,255,.04);font-size:8px}.omega-re2-line strong{color:#cfe8f2}.omega-re2-line em{color:#36d399;font-style:normal}.omega-re2-total{display:flex;justify-content:space-between;padding:9px;font-size:9px;border-top:1px solid rgba(255,213,105,.18)}.omega-re2-total strong{color:#ffd56a}.omega-re2-empty{padding:12px;color:#5f7688;font-size:8px;text-align:center}.omega-re2 footer{color:#5f7688;font-size:7px;padding:2px}@media(max-width:850px){.omega-re2-kpi{grid-template-columns:repeat(2,minmax(0,1fr))}.omega-re2-grid{grid-template-columns:1fr}.omega-re2-panel.wide{grid-column:auto}.omega-re2-row{grid-template-columns:1.5fr .7fr 1fr .7fr 1fr}.omega-re2-row small:last-child{grid-column:1/-1}}';document.head&&document.head.appendChild(s);g.__OmegaResourceEconomyV2UI=true;
  }

  function refreshUI(){
    try{
      if(!g.CountryIOS||!g.document||typeof g.document.getElementById!=='function')return;
      // The legacy Country IOS renderer is only a compatibility surface. Do
      // not rebuild its large resource dashboard behind a closed modal or a
      // different UI v2 screen.
      var modal=g.document.getElementById('command-hub-modal');
      if(!modal||modal.hidden===true||(modal.style&&modal.style.display==='none'))return;
      if(typeof g.getComputedStyle==='function'){
        var style=g.getComputedStyle(modal);
        if(style&&(style.display==='none'||style.visibility==='hidden'))return;
      }
      var active=g.CountryIOS.activeChapter;
      if((active===5||active==='5')&&typeof g.CountryIOS.switchChapter==='function')g.CountryIOS.switchChapter(5);
    }catch(_){}
  }

  function boot(){
    installHandlers();installEvents();loadRules();initOntology();
    installResourceEconomyTurnParticipant();
    if(typeof document!=='undefined'&&(document.readyState==='interactive'||document.readyState==='complete'))ui();
    else if(typeof document!=='undefined')document.addEventListener('DOMContentLoaded',ui,{once:true});
    if(typeof g.addEventListener==='function'){
      g.addEventListener('OMEGA_READY',function(){
        invalidateWorldMineStats();
        installHandlers();installEvents();installResourceEconomyTurnParticipant();scheduleResourceEconomyUiRefresh();
      });
      g.addEventListener('OMEGA_GAME_SESSION_STARTED',function(){
        invalidateWorldMineStats();
        installHandlers();installEvents();installResourceEconomyTurnParticipant();scheduleResourceEconomyUiRefresh();
      });
      g.addEventListener('RESOURCE_STATE_UPDATED',function(event){
        var detail=event&&event.detail||{},payload=detail.payload||detail.data||{};
        invalidateWorldMineStats(detail.countryId||payload.countryId);
        scheduleResourceEconomyUiRefresh();
      });
      g.addEventListener('OMEGA_RESOURCE_ECONOMY_UPDATED',function(){scheduleResourceEconomyUiRefresh();});
      g.addEventListener('OMEGA_DAILY_PIPELINE_STATUS_UPDATED',function(){scheduleResourceEconomyUiRefresh();});
      g.addEventListener('OMEGA_RESOURCE_EXTRACTION_COMPLETED',function(event){
        var detail=event&&event.detail||{},payload=detail.payload||detail.data||{};
        invalidateWorldMineStats(detail.countryId||payload.countryId);
      });
    }
  }
  function initOntology(){
    if(typeof fetch!=='function')return;
    fetch('./resource_ontology.json',{cache:'no-store'}).then(function(r){return r&&r.ok?r.json():null;}).then(function(d){if(d)g.__OmegaResourceEconomyOntology=d.COMMODITY_ONTOLOGIES||d.commodity_ontologies||{};}).catch(function(e){g.__OmegaResourceEconomyOntologyError=String(e&&e.message||e);});
  }

  function resourceCommand(type,c,payload){installHandlers();return dispatch('resource',type,canonical(c),payload||{});}
  function publishMarketOffers(countryId){
    var cid=canonical(countryId||playerSimulationCountryId()),selected=playerSimulationCountryId();
    if(!cid||!selected)return{status:'BLOCKED',reason:'PLAYER_COUNTRY_NOT_SELECTED',countryId:cid||null};
    if(cid!==selected)return{status:'BLOCKED',reason:'PLAYER_COUNTRY_SCOPE_VIOLATION',countryId:cid,playerCountryId:selected};
    installHandlers();
    return publishOffers(cid);
  }
  var API={VERSION:VERSION,diagnostics:diagnostics,getCountryDashboard:dashboard,processCountry:processCountry,runTurn:runTurn,
    reconcileCountry:function(c){installHandlers();return dispatch('resource','OMEGA_RESOURCE_ECON_RECONCILE_INVENTORY',canonical(c),{correlationId:'MANUAL-RECON-'+turn()+'-'+canonical(c)});},
    captureStockFlowPeriod:function(c){return resourceCommand('OMEGA_RESOURCE_ECON_CAPTURE_STOCK_FLOW_PERIOD',c,{periodId:'GAME_TURN_'+turn()});},
    writeOffInventory:function(c,p){return resourceCommand('OMEGA_RESOURCE_ECON_WRITE_OFF_INVENTORY',c,p);},
    processStorageDeterioration:function(c,p){return resourceCommand('OMEGA_RESOURCE_ECON_PROCESS_STORAGE_DETERIORATION',c,p);},
    recordShipmentLoss:function(c,p){return resourceCommand('OMEGA_RESOURCE_ECON_RECORD_SHIPMENT_LOSS',c,p);},
    attestStockLossCoverage:function(c,source){return resourceCommand('OMEGA_RESOURCE_ECON_ATTEST_STOCK_LOSS_COVERAGE',c,{source:source});},
    processCountry:processCountry,processCountryWithOptions:processCountryWithOptions,executeCountryFactories:executeFactories,resolvePriceWithProvenance:resolvePriceWithProvenance,
    submitBuyerOrder:submitBuyerOrder,settleBuyerOrders:settleBuyerOrders,
    marketFreeQuantity:marketFreeQuantity,marketBatchAllocations:marketBatchAllocations,publishMarketOffers:publishMarketOffers};
  g.Omega=g.Omega||{};g.Omega.ResourceEconomy=API;g.OmegaResourceEconomy=API;boot();

})(typeof window!=='undefined'?window:globalThis);