import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const catalog=JSON.parse(fs.readFileSync('resource_industrial_catalog_v1.json','utf8'));
const testSiteLogisticsRoutes=[
  ['SITE_BGD_COAL_01','coal'],
  ['SITE_BGD_IRON_01','iron_ore'],
  ['SITE_BGD_IRON_02','iron_ore'],
  ['SITE_BGD_COPPER_01','copper'],
  ['SITE_BGD_GAS_01','natural_gas'],
  ['SITE_BGD_OIL_01','crude_oil']
].map(([siteId,resourceId])=>({
  countryId:'BGD',siteId,resourceId,routeId:'TEST_MINE_ROUTE:'+siteId,
  routePlan:{
    routeType:resourceId==='natural_gas'?'PIPELINE':(resourceId==='coal'||resourceId==='crude_oil'?undefined:'RAIL'),
    strategyCode:(resourceId==='coal'||resourceId==='crude_oil')?'MINE_HAULAGE_RAIL_LAST_MILE':undefined,
    routeStatus:'TEST_FIXTURE_SIMULATION_ONLY',
    capacityBottleneckPerDay:(resourceId==='natural_gas'||resourceId==='crude_oil')?1200:120000,
    estimatedRouteDistanceKm:100,
    plannedTransitDays:1,
    minimumTransitDays:1,
    legs:resourceId==='coal' ? [
      {sequence:1,transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:100,designCapacityUnit:'tonnes'},
      {sequence:2,transportMode:'rail',estimatedDistanceKm:60,designCapacityPerTrip:5000,designCapacityPerDay:120000,designCapacityUnit:'tonnes'},
      {sequence:3,transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:100,designCapacityUnit:'tonnes'}
    ] : (resourceId==='natural_gas' ? [
      {transportMode:'pipeline',estimatedDistanceKm:100,designCapacityPerDay:1200,designCapacityPerLinePerDay:400,designCapacityUnit:'tonnes'}
    ] : (resourceId==='crude_oil' ? [
      {sequence:1,transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:100,designCapacityUnit:'tonnes'},
      {sequence:2,transportMode:'rail',estimatedDistanceKm:60,designCapacityPerTrip:5000,designCapacityPerDay:120000,designCapacityUnit:'tonnes'},
      {sequence:3,transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:100,designCapacityUnit:'tonnes'}
    ] : [{transportMode:'rail',estimatedDistanceKm:100,estimatedTravelHours:24,
      designCapacityPerDay:120000,designCapacityUnit:'tonnes'}]))
  },
  quantityUnitBridge:{sourceProductionUnit:'tonnes',cargoCapacityUnit:'tonnes'},
  provenance:{authority:'TEST_FIXTURE_SIMULATION_ONLY'}
}));
const context={
  console,Math,Number,String,Object,Array,Set,Map,WeakMap,JSON,Date,Promise,Intl,
  OmegaResourceIndustrialCatalogData:catalog,
  OmegaResourceSiteLogisticsRoutesManifestData:{
    schemaVersion:'1.0.0',datasetId:'TEST_SITE_LOGISTICS_ROUTES_BGD',
    authority:'TEST_FIXTURE_SIMULATION_ONLY',
    countryToPart:{BGD:1},
    parts:[{part:1,file:'test_resource_site_logistics_routes_bgd.json',routeCount:6,countries:['BGD']}]
  },
  fetch:async()=>({ok:true,json:async()=>({schemaVersion:'1.0.0',routes:testSiteLogisticsRoutes})}),
  OmegaCanonicalIdentityRegistry:{
    resolveCountry(value){
      const key=String(value??'').trim().toUpperCase();
      if(key==='KUWAIT'||key==='KW'||key==='KWT')return{id:'KW',raw:{iso3:'KWT',iso2:'KW',name:'Kuwait'}};
      if(key==='BD'||key==='BANGLADESH')return{id:'BD',canonicalId:'BD',countryCode:'BD',raw:{countryCode:'BD',iso2:'BD',name:'Bangladesh'}};
      return null;
    }
  },
  ResourceMinistryEngine:{
    countryProfiles:{
      BGD:{identity:{iso2:'BD',iso3:'BGD',countryCode:'BD',countryName:'Bangladesh'}}
    },
    // Deliberately keep the legacy display code: the authoritative country profile
    // must supply ISO-3 even when a generic normalizer returns the ISO-2 alias.
    normalizeCountryCode(value){return String(value??'').trim().toUpperCase();}
  },
  OmegaResourceSiteMasterResearchData:{
    siteCount:6,
    sites:[
      {siteId:'SITE_BGD_COAL_01',countryId:'BGD',siteName:'Test Coal Mine',real:{resourceId:'coal'},sourceSiteRecord:{id:'SITE_BGD_COAL_01',resourceId:'coal',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'COAL_MINE'},
      {siteId:'SITE_BGD_IRON_01',countryId:'BGD',siteName:'Test Iron Mine',real:{resourceId:'iron_ore'},sourceSiteRecord:{id:'SITE_BGD_IRON_01',resourceId:'iron_ore',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'OPEN_PIT_MINE'},
      {siteId:'SITE_BGD_IRON_02',countryId:'BGD',siteName:'Test Iron Mine 02',real:{resourceId:'iron_ore'},sourceSiteRecord:{id:'SITE_BGD_IRON_02',resourceId:'iron_ore',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'OPEN_PIT_MINE'},
      {siteId:'SITE_BGD_COPPER_01',countryId:'BGD',siteName:'Test Copper Mine',real:{resourceId:'copper'},sourceSiteRecord:{id:'SITE_BGD_COPPER_01',resourceId:'copper',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'OPEN_PIT_MINE'},
      {siteId:'SITE_BGD_GAS_01',countryId:'BGD',siteName:'Test Natural Gas Field',real:{resourceId:'natural_gas'},sourceSiteRecord:{id:'SITE_BGD_GAS_01',resourceId:'natural_gas',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'GAS_FIELD'},
      {siteId:'SITE_BGD_OIL_01',countryId:'BGD',siteName:'Test Crude Oil Field',real:{resourceId:'crude_oil'},sourceSiteRecord:{id:'SITE_BGD_OIL_01',resourceId:'crude_oil',commercialExtraction:true},simulation:{transportRoute:[]},siteType:'OIL_FIELD'}
    ]
  },
  OmegaResourceScenarioEngineeringData:{
    records:[
      {siteId:'SITE_BGD_COAL_01',countryId:'BGD',resourceId:'coal',unit:'TONNES',nominalCapacity:1000,minimumCapacity:500,maximumCapacity:1300,utilization:.8,recovery:.85,decline:.01,maintenance:.03,scenarioLifeYears:375},
      {siteId:'SITE_BGD_IRON_01',countryId:'BGD',resourceId:'iron_ore',unit:'TONNES',nominalCapacity:2000,minimumCapacity:1000,maximumCapacity:2600,utilization:.8,recovery:.9,decline:.01,maintenance:.03,scenarioLifeYears:375},
      {siteId:'SITE_BGD_IRON_02',countryId:'BGD',resourceId:'iron_ore',unit:'TONNES',nominalCapacity:2000,minimumCapacity:1000,maximumCapacity:2600,utilization:.8,recovery:.9,decline:.01,maintenance:.03,scenarioLifeYears:375},
      {siteId:'SITE_BGD_COPPER_01',countryId:'BGD',resourceId:'copper',unit:'TONNES',nominalCapacity:1500,minimumCapacity:800,maximumCapacity:2000,utilization:.8,recovery:.85,decline:.01,maintenance:.03,scenarioLifeYears:375},
      {siteId:'SITE_BGD_GAS_01',countryId:'BGD',resourceId:'natural_gas',unit:'TONNES',nominalCapacity:1200,minimumCapacity:900,maximumCapacity:1500,utilization:.8,recovery:.85,decline:.01,maintenance:.03,scenarioLifeYears:375},
      {siteId:'SITE_BGD_OIL_01',countryId:'BGD',resourceId:'crude_oil',unit:'TONNES',nominalCapacity:1200,minimumCapacity:900,maximumCapacity:1500,utilization:.8,recovery:.85,decline:.01,maintenance:.03,scenarioLifeYears:375}
    ]
  },
  Omega:{
    ResourceRealism:{
      siteModel(site,_profile,countryId){
        const s=(context.OmegaResourceScenarioEngineeringData.records||[]).find(x=>x.siteId===site.siteId&&x.resourceId===site.resourceId)||{};
        return {commodityStreams:[{resourceId:site.resourceId,reserve:{quantity:500000,unit:'TONNES',authority:'SIMULATED'},production:{activeRate:s.nominalCapacity||1000,nominalCapacity:s.nominalCapacity||1000,recovery:s.recovery||.8}}]};
      }
    }
  },
  Game:{
    state:{
      simulation:{turn:1,startYear:2015,date:'2015-01-01',daysPerTurn:30,playerCountryId:'BGD'},
      resource:{BGD:{inventory:{coal:50000,iron_ore:50000,coal_concentrate:228625},warehouse:{availableByResource:{coal:50000,iron_ore:50000},reservedByResource:{}},technologyCapabilities:[]}},
      economy:{BGD:{unemploymentCount:600000,laborForce:6000000,unemployment_rate:10,productionAssets:[]}},
      transport:{BGD:{infrastructure:{roads:{capacityPerDay:50000,quality:.9},rail:{capacityPerDay:120000,quality:.8},ports:{capacityPerDay:200000,quality:.9},bridges:{capacityPerDay:50000,quality:.8},pipelines:{capacityPerDay:400000,quality:.8},
        utilitySupply:{electricityMWhPerDay:1000000,waterM3PerDay:1000000,authority:'TEST_FIXTURE',status:'AVAILABLE',simulationOnly:true,assets:[]}}}},
      foreign:{BGD:{relations:{USA:80}}}
    }
  }
};
context.globalThis=context;
// Mirror the game runtime's extraction event bridge so the test exercises real mine-haul dispatch.
const browserEventHandlers=new Map();
context.addEventListener=(type,handler)=>{
  const listeners=browserEventHandlers.get(type)||[];
  listeners.push(handler);
  browserEventHandlers.set(type,listeners);
};
context.dispatchEvent=(event)=>{
  for(const handler of browserEventHandlers.get(event?.type)||[])handler.call(context,event);
  return true;
};
context.CustomEvent=class CustomEvent{
  constructor(type,options={}){this.type=type;this.detail=options.detail||null;}
};
const handlers=new Map();
context.Omega.MinistryInteroperability={
  registerAction(){},
  registerCommandHandler(type,_owner,handler){handlers.set(type,handler)},
  dispatchCommand(_owner,type,country,payload){return handlers.get(type)?.({payload},{countryId:country,stateTransaction:{get:()=>null,set(){}}})||{status:'UNAVAILABLE'}},
  emitEvent(){return true}
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('omega_resource_industrial_network_v1.js','utf8'),context,{filename:'omega_resource_industrial_network_v1.js'});
const shipmentQueueRuntimeSource=fs.readFileSync('omega_resource_industrial_network_v1.js','utf8');
const advanceShipmentsStart=shipmentQueueRuntimeSource.indexOf('function advanceShipments(c){');
const advanceShipmentsEnd=shipmentQueueRuntimeSource.indexOf('function ',advanceShipmentsStart+20);
const advanceShipmentsSource=shipmentQueueRuntimeSource.slice(advanceShipmentsStart,
  advanceShipmentsEnd>advanceShipmentsStart?advanceShipmentsEnd:advanceShipmentsStart+20000);
assert.match(advanceShipmentsSource,/const deliveryOrder=n\.shipments\.filter\(/,
  'the delivery queue must exclude terminal shipment history before sorting');
assert.doesNotMatch(advanceShipmentsSource,/\[\.\.\.n\.shipments\]\.sort\(/,
  'delivered shipment history must not participate in the daily delivery-order sort');
const N=context.Omega.ResourceIndustrialNetwork;

// Dynamic processing must reuse one country-scoped structural index across all
// candidate recipes/factories. Only live batch fields are read from indexed rows.
const dynamicRecipeStart=shipmentQueueRuntimeSource.indexOf('function selectFactoryProductionRecipeForTurn(');
const dynamicRecipeEnd=shipmentQueueRuntimeSource.indexOf('async function processPendingFactoryInputs(',dynamicRecipeStart);
const dynamicRecipeSource=shipmentQueueRuntimeSource.slice(dynamicRecipeStart,dynamicRecipeEnd);
assert.match(dynamicRecipeSource,/function selectFactoryProductionRecipeForTurn\(countryId,asset,availabilityIndex=null\)/);
assert.match(dynamicRecipeSource,/batchesByResource\?\.get\(inputId\)/);
assert.match(dynamicRecipeSource,/availabilityIndex\?\.flowSiteByBatchId/);
assert.match(dynamicRecipeSource,/refreshFactoryInputAvailabilityIndex\(cid,availabilityIndex\)/,
  'a yielded dynamic recipe pass must rebind current state arrays before reading indexed rows');
assert.doesNotMatch(dynamicRecipeSource,/countryBatches\.filter\(/,
  'dynamic recipe discovery must not rescan every national batch for each candidate input');
assert.match(shipmentQueueRuntimeSource,
  /async function processPendingFactoryInputs\(countryId\)\{[\s\S]*?let availabilityIndex=null[\s\S]*?if\(!availabilityIndex\)availabilityIndex=createFactoryInputAvailabilityIndex\(cid\)[\s\S]*?selectFactoryProductionRecipeForTurn\(cid,asset,availabilityIndex\)[\s\S]*?availabilityIndex=availabilityIndex[\s\S]*?planFactoryInputRequests\(cid,pendingPlans,availabilityIndex\)/,
  'one post-cycle production-pass index must be shared with recipe selection and requisition planning');
assert.match(shipmentQueueRuntimeSource,/assets=Array\.isArray\(options\.assets\)\?options\.assets:factoryAssets\(cid\)/);
assert.match(shipmentQueueRuntimeSource,/reconcileFactoryEmployment\(cid,\{assets\}\)/);
// Player identity may arrive from the global country selector as ISO-2 (BD), while
// logistics assets/state are keyed by ISO-3 (BGD). Resolve through the repository's
// canonical resource-country normalizer before applying the player-country scope gate.
context.Game.state.simulation.playerCountryId='BD';
const iso2PlayerShipmentResult=await N.advanceShipments('BGD');
assert.notEqual(iso2PlayerShipmentResult.reason,'PLAYER_COUNTRY_SCOPE_VIOLATION',
  'an ISO-2 player identity must resolve to the same ISO-3 country bucket before logistics runs');
assert.notEqual(iso2PlayerShipmentResult.reason,'PLAYER_COUNTRY_NOT_SELECTED');
assert.equal(iso2PlayerShipmentResult.countryId,'BGD');
context.Game.state.simulation.playerCountryId='BGD';
const genericCoalPreview=await N.previewSiteTransport({countryId:'BGD',siteId:'SITE_BGD_COAL_01',quantity:1000});
assert.equal(genericCoalPreview.status,'READY',JSON.stringify(genericCoalPreview));
assert.equal(genericCoalPreview.routeLegCount,1,'generic unverified intermodal template must resolve to one commodity-preferred mode');
assert.equal(genericCoalPreview.legs[0].transportMode,'rail','coal route should use its first preferred available mode');
assert.equal(genericCoalPreview.legs[0].distanceKm,100,'single-mode conversion must preserve total estimated distance');
assert.equal(genericCoalPreview.distinctTransportModeCount,1);
assert.equal(genericCoalPreview.individualVehicleIdsRequired,false);
const pipelineMinePreview=await N.previewSiteTransport({countryId:'BGD',siteId:'SITE_BGD_GAS_01',quantity:1000});
assert.equal(pipelineMinePreview.status,'READY',JSON.stringify(pipelineMinePreview));
assert.equal(pipelineMinePreview.routeLegCount,1);
assert.equal(pipelineMinePreview.legs[0].transportMode,'pipeline');
assert.equal(pipelineMinePreview.legs[0].requiredTrips,null,'mine pipeline routing must not create per-vehicle trips');
assert.equal(pipelineMinePreview.legs[0].requiredLineCount,3,'mine pipeline lines derive from corridor flow and explicit per-line capacity');
assert.equal(pipelineMinePreview.vehicleCount,0,'pipeline lines do not enter total vehicle count');
assert.equal(pipelineMinePreview.configuredPipelineLineCount,null,'design line count stays separate from actual configured line count');
assert.equal(pipelineMinePreview.transportTypes[0].countUnit,'PIPELINE_LINES');

// BCM/BCF are volume units and must be normalized to the MMCF route-capacity unit.
const gasVolumeRoute=testSiteLogisticsRoutes.find(route=>route.siteId==='SITE_BGD_GAS_01');
gasVolumeRoute.quantityUnitBridge={sourceProductionUnit:'BCM_PER_DAY',cargoCapacityUnit:'MMCF_PER_DAY'};
gasVolumeRoute.routePlan.legs[0].designCapacityUnit='MMCF_PER_DAY';
const bcmPreview=await N.previewSiteTransport({countryId:'BGD',siteId:'SITE_BGD_GAS_01',quantity:1,unit:'BCM'});
assert.equal(bcmPreview.status,'READY',JSON.stringify(bcmPreview));
assert.ok(Math.abs(bcmPreview.quantityCapacityFactor-35314.6667)<0.01);
assert.ok(Math.abs(bcmPreview.quantityInCapacityUnits-35314.6667)<0.01);
assert.equal(bcmPreview.legs[0].requiredLineCount,3,'pipeline lines require explicit per-line capacity');
const bcfPreview=await N.previewSiteTransport({countryId:'BGD',siteId:'SITE_BGD_GAS_01',quantity:1,unit:'BCF'});
assert.equal(bcfPreview.status,'READY',JSON.stringify(bcfPreview));
assert.equal(bcfPreview.quantityCapacityFactor,1000);
const genericOilPreview=await N.previewSiteTransport({countryId:'BGD',siteId:'SITE_BGD_OIL_01',quantity:1000});
assert.equal(genericOilPreview.status,'READY',JSON.stringify(genericOilPreview));
assert.equal(genericOilPreview.routeLegCount,1);
assert.equal(genericOilPreview.legs[0].transportMode,'pipeline',
  'preferred pipeline mode must override a generic truck/rail template');
assert.equal(genericOilPreview.legs[0].distanceKm,100);
assert.equal(genericOilPreview.legs[0].requiredLineCount,null,
  'line need stays unknown without explicit per-line capacity');
function advanceOneGameTurn(state){
  const sim=state.simulation||(state.simulation={});
  const step=Math.max(1,Math.round(Number(sim.daysPerTurn)||1));
  const base=String(sim.date||String(Number(sim.startYear)||2015)+'-01-01');
  const date=new Date(base+'T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate()+step);
  sim.date=date.toISOString().slice(0,10);
  sim.turn=(Number(sim.turn)||1)+1;
}
function advanceToGameTurn(state,targetTurn){
  const target=Math.max(1,Number(targetTurn)||1);
  let guard=0;
  while((Number(state.simulation?.turn)||1)<target){
    advanceOneGameTurn(state);
    if(++guard>10000)throw new Error('TEST_GAME_CLOCK_TURN_GUARD');
  }
}
function advanceToCycleFinish(state,cycle){
  const sim=state.simulation||(state.simulation={});
  if(!sim.date)sim.date=String(cycle?.startDate||String(Number(sim.startYear)||2015)+'-01-01');
  const currentTurn=Number(sim.turn)||1;
  const targetTurn=Math.max(currentTurn+1,Number(cycle?.finishTurn)||currentTurn+1);
  const targetDate=cycle?.finishDate?new Date(String(cycle.finishDate)+'T00:00:00.000Z'):null;
  let guard=0;
  while((Number(sim.turn)||1)<targetTurn||(targetDate&&new Date(String(sim.date)+'T00:00:00.000Z')<targetDate)){
    advanceOneGameTurn(state);
    if(++guard>10000)throw new Error('TEST_FACTORY_CYCLE_CLOCK_GUARD');
  }
}

// Older save states may persist a partial industrial-network object without the extraction ledger.
context.Game.state.resource.BGD.industrialNetwork={
  schemaVersion:'1.0.0',shipments:[],projects:[],reservations:{},deliveries:[],siteFlowLedger:[],
  infrastructure:{nodes:{},edges:{},corridors:{}},events:[],factoryRuntime:{},technologyContracts:[]
};
const extraction=N.planExtraction({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:2000});
assert.ok(Array.isArray(context.Game.state.resource.BGD.industrialNetwork.extractions),
  'legacy network state must initialize its extraction ledger before appending a plan');
assert.equal(extraction.status,'PLANNED');
assert.equal(extraction.method,'UNDERGROUND_LONGWALL');
assert.ok(extraction.totalDurationDays>0);
assert.ok(extraction.crewRequired>0);
assert.ok(extraction.equipmentRequired.length>0);

const none=N.planShipment({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:5000});
assert.equal(none.status,'BLOCKED');
assert.equal(none.reason,'NO_MATCHING_FACTORY');

context.Game.state.economy.BGD.productionAssets.push({
  id:'FAC-COAL-PREP',countryId:'BGD',stage:'PROCESSING',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
  capacity:1000,inputCoefficients:{coal:1},outputProfile:{COAL_CONCENTRATE:.82,COAL_REJECT:.18},
  ownerCompanyId:'COAL_FACTORY_OWNER',ownerType:'GOVERNMENT',
  operatorCompanyId:'COAL_FACTORY_OPERATOR',operatorType:'STATE_GOVERNMENT_OPERATOR',companyId:'LEGACY_FACTORY_COMPANY_LABEL',
  transportAccess:['rail','road'],locationNodeKey:'INDUSTRIAL_ZONE:BGD'
});

const plan=N.planShipment({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:5000,transportMode:'rail'});
assert.equal(plan.status,'PLANNED');
assert.equal(plan.route.transportMode,'rail');
assert.ok(plan.route.vehiclePlan.some(x=>x.mode==='rail'));
assert.ok(plan.route.totalDistanceKm>0);
assert.ok(plan.route.travelTimeDays>0);
assert.equal(Number(plan.route.legs.reduce((sum,leg)=>sum+(Number(leg.distanceKm)||0),0).toFixed(6)),
  Number(plan.route.totalDistanceKm.toFixed(6)),
  'the sum of every recorded leg must equal the complete route distance');
assert.ok(Math.abs(plan.route.legs.reduce((sum,leg)=>sum+(Number(leg.travelDays)||0),0)-plan.route.travelTimeDays)<0.00001,
  'route time must reconcile with each leg\'s complete trip-wave ETA within rounding tolerance');
assert.deepEqual(Object.keys(plan.route.vehiclesByMode),['rail'],
  'an explicitly selected rail mode must not fabricate truck legs');
assert.ok(plan.route.vehiclesByMode.rail>0,
  'the route must report the rail trip count derived from payload capacity');
assert.equal(plan.route.routeLegCount,1,'single-mode route must contain one rail leg');
assert.ok(plan.route.vehiclePlan.every(x=>x.units===Math.ceil(plan.route.requestedQuantity/Math.max(.001,Number(x.payloadTonnes)||1))),
  'planned vehicles must be derived from each mode load capacity');
assert.equal(plan.route.crossBorderRequired,false);
assert.equal(plan.route.sourceSiteId,'SITE_BGD_COAL_01','shipment retains the originating mine identity');
assert.equal(plan.route.sourceWarehouseId,'WH-BGD-RAW','factory transport must start from the sovereign raw warehouse');
assert.equal(plan.route.sourceNode,'WAREHOUSE:BGD:RAW','mine-to-warehouse extraction must not be mislabeled as the warehouse-to-factory leg');

const sent=N.dispatchShipment({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:5000,transportMode:'rail'});
assert.equal(sent.status,'DISPATCHED');
assert.equal(context.Game.state.resource.BGD.warehouse.reservedByResource.coal,5000);

const selectedPlayerBeforePause=context.Game.state.simulation.playerCountryId;
delete context.Game.state.simulation.playerCountryId;
const paused=N.advanceShipments('BGD');
assert.equal(paused.status,'SKIPPED','logistics must not advance any country without a selected player');
assert.equal(context.Game.state.resource.BGD.industrialNetwork.shipments.find(x=>x.shipmentId===sent.shipment.shipmentId)?.status,'IN_TRANSIT',
  'a missing player selection must not deliver an in-transit shipment');
context.Game.state.simulation.playerCountryId=selectedPlayerBeforePause;
advanceToGameTurn(context.Game.state,sent.shipment.etaTurn);
const advanced=N.advanceShipments('BGD');
assert.equal(advanced.delivered,1);
assert.equal(advanced.shipments[0].destinationStatus,'FACTORY_RECEIVED');
assert.equal(advanced.shipments[0].processingStatus,'IN_PROGRESS',
  'delivery should schedule production, not synchronously commit finished goods: '+JSON.stringify(advanced.shipments[0]));
assert.equal(context.Game.state.resource.BGD.warehouse.availableByResource.coal,45000,'delivered raw stock must leave the sovereign warehouse');
assert.equal(context.Game.state.resource.BGD.warehouse.reservedByResource.coal,0,'shipment reservation must be released on delivery');
assert.equal(context.Game.state.resource.BGD.inventory.coal,45000,'raw inventory must be debited once when the shipment is delivered');
const factory=context.Game.state.economy.BGD.productionAssets[0];
const cycle=context.Game.state.resource.BGD.industrialNetwork.factoryProductionCycles[factory.id];
assert.ok(cycle&&cycle.status==='IN_PROGRESS','factory receipt must create a dated production cycle');
assert.ok(cycle.finishDate,'factory cycle must expose its authoritative finish date');
const normalizedResourceKey = value => String(value||'').trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
const normalizedResourceEntries = (map,resourceId) => Object.entries(map||{}).filter(([key])=>
  normalizedResourceKey(key)===normalizedResourceKey(resourceId));
const normalizedResourceQuantity = (map,resourceId) => normalizedResourceEntries(map,resourceId)
  .reduce((sum,[,quantity])=>sum+(Number(quantity)||0),0);
assert.equal(normalizedResourceEntries(context.Game.state.resource.BGD.inventory,'COAL_CONCENTRATE').length,1,
  'pre-existing finished-good stock must have one normalized inventory key');
assert.equal(normalizedResourceQuantity(context.Game.state.resource.BGD.inventory,'COAL_CONCENTRATE'),228625,
  'the opening finished-good aggregate remains readable before processing');
assert.equal(context.Game.state.resource.BGD.inventory.COAL_REJECT||0,0,'processing coproduct must not exist before cycle completion');
assert.equal(factory.inputInventory.coal,5000,'all delivered material stays recorded at the factory until the cycle finishes');
assert.equal(context.Game.state.resource.BGD.processedWarehouse,undefined,
  'the processed warehouse must not be fabricated before there is production output');
// A save may already have an empty product key in its processed warehouse. The
// single-input path must credit that normalized key rather than creating an alias.
context.Game.state.resource.BGD.processedWarehouse={
  warehouseId:'WH-BGD-PROCESSED',countryId:'BGD',type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',
  availableByResource:{coal_concentrate:0},storedBatchIds:[],receipts:[]
};

context.Game.state.simulation.turn=Math.max(Number(context.Game.state.simulation.turn)||0,Number(cycle.finishTurn)||0);
// The committed central turn can be due while both legacy and central date mirrors
// lag by one day. The cycle must finish by its authoritative finishTurn, and its
// recorded completion date must never precede the scheduled finishDate.
const cycleFinishEpoch=Date.parse(String(cycle.finishDate)+'T00:00:00.000Z');
const staleCycleDate=new Date(cycleFinishEpoch-86400000).toISOString().slice(0,10);
context.Game.state.simulation.date=staleCycleDate;
context.Omega.Simulation={clock:{turn:Number(cycle.finishTurn),simulationDate:()=>staleCycleDate+'T00:00:00.000Z'}};
const completed= await N.processPendingFactoryInputs('BGD');
delete context.Omega.Simulation;
assert.equal(completed.completed[0].actualCompletionDate,cycle.finishDate,
  'turn-based recovery must not record a completion date before the scheduled factory finish date');
assert.equal(completed.completedCount,1,JSON.stringify(completed));
assert.equal(completed.completed[0].status,'COMPLETED');
assert.equal(normalizedResourceEntries(context.Game.state.resource.BGD.inventory,'COAL_CONCENTRATE').length,1,
  'single-input production must not create a duplicate normalized inventory key');
assert.equal(normalizedResourceQuantity(context.Game.state.resource.BGD.inventory,'COAL_CONCENTRATE'),228625+820,
  'finished output must credit the existing normalized inventory balance');
assert.equal(normalizedResourceQuantity(context.Game.state.resource.BGD.inventory,'COAL_REJECT'),180,
  'processing coproduct must be recorded on completion');
assert.equal(factory.inputInventory.coal,4000,'only the completed cycle input should be debited from factory input stock');
assert.equal(normalizedResourceEntries(context.Game.state.resource.BGD.processedWarehouse.availableByResource,'COAL_CONCENTRATE').length,1,
  'single-input production must not create a duplicate normalized processed-warehouse key');
assert.equal(normalizedResourceQuantity(context.Game.state.resource.BGD.processedWarehouse.availableByResource,'COAL_CONCENTRATE'),820);
assert.equal(normalizedResourceQuantity(context.Game.state.resource.BGD.processedWarehouse.availableByResource,'COAL_REJECT'),180);
assert.ok(context.Game.state.resource.BGD.batches.some(x=>x.stage==='FINISHED'&&x.resourceId==='COAL_CONCENTRATE'));
assert.ok(Object.values(context.Game.state.resource.BGD.inventoryLots).some(x=>x.stage==='FINISHED'&&x.resourceId==='COAL_REJECT'));
const coalFinishedBatch=context.Game.state.resource.BGD.batches.find(x=>x.stage==='FINISHED'&&x.resourceId==='COAL_CONCENTRATE');
assert.ok(coalFinishedBatch);
assert.equal(coalFinishedBatch.ownerCompanyId,'COAL_FACTORY_OWNER',
  'finished-goods inventory ownership must follow the explicit asset owner, not the operator');
assert.equal(coalFinishedBatch.operatorCompanyId,'COAL_FACTORY_OPERATOR');
assert.equal(coalFinishedBatch.ownerAttributionStatus,'EXPLICIT_ASSET_OWNER');
const coalFactoryRecord=context.Game.state.resource.BGD.industrialNetwork.factoryRuntime['FAC-COAL-PREP'];
assert.equal(coalFactoryRecord.companyId,'COAL_FACTORY_OPERATOR',
  'production transaction companyId must stay with the operator for operating expenses');
assert.equal(coalFactoryRecord.ownerCompanyId,'COAL_FACTORY_OWNER');
assert.equal(coalFactoryRecord.operatorCompanyId,'COAL_FACTORY_OPERATOR');
assert.equal(coalFactoryRecord.ownerAttributionStatus,'EXPLICIT_ASSET_OWNER');
assert.equal(factory.inputBatchLots.reduce((sum,x)=>sum+(Number(x.remainingQuantity)||0),0),4000);

const factoryBuildProfile=catalog.factoryProfiles.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT
for(const [materialId,requiredQty] of Object.entries(factoryBuildProfile.constructionMaterials||{})){
  context.Game.state.resource.BGD.inventory[materialId]=(Number(context.Game.state.resource.BGD.inventory[materialId])||0)+Number(requiredQty);
  context.Game.state.resource.BGD.warehouse.availableByResource[materialId]=(Number(context.Game.state.resource.BGD.warehouse.availableByResource[materialId])||0)+Number(requiredQty);
}
const factoryProject=N.startFactoryProject({countryId:'BGD',resourceId:'iron_ore',capacityPerDay:1500,buildDays:60,requiredTechnologyIds:['DIGITAL_MAINTENANCE']});
assert.equal(factoryProject.status,'UNDER_CONSTRUCTION');
context.Game.state.simulation.turn=2;
N.advanceProjects('BGD');
context.Game.state.simulation.turn=3;
let projectAdvance=N.advanceProjects('BGD');
assert.equal(projectAdvance.status,'ADVANCED');
const locked=context.Game.state.economy.BGD.productionAssets.find(x=>x.id===factoryProject.factoryId);
assert.equal(locked.status,'TECHNOLOGY_LOCKED');

context.Game.state.simulation.turn=4;
const tech=N.startTechnologyProject({countryId:'BGD',technologyId:'DIGITAL_MAINTENANCE',mode:'RESEARCH'});
assert.equal(tech.status,'IN_PROGRESS');
context.Game.state.simulation.turn=8;
N.advanceProjects('BGD');
assert(context.Game.state.resource.BGD.technologyCapabilities.some(x=>x.technologyId==='DIGITAL_MAINTENANCE'));
const fx=context.Game.state.economy.BGD.productionAssets.find(x=>x.id===factoryProject.factoryId);
assert.equal(fx.status,'OPERATIONAL');
assert.equal(fx.companyId,'STATE_INDUSTRY_BGD','the EPC builder must not be recorded as the factory owner/company');
assert.equal(fx.ownerId,'STATE_INDUSTRY_BGD');
assert.equal(fx.ownerCompanyId,'STATE_INDUSTRY_BGD');
assert.equal(fx.ownerType,'STATE_OWNED_ENTERPRISE');
assert.equal(fx.operatorId,'STATE_INDUSTRY_BGD');
assert.equal(fx.operatorCompanyId,'STATE_INDUSTRY_BGD');
assert.equal(fx.operatorType,'STATE_ENTERPRISE_OPERATOR');
assert.equal(fx.constructionContractorType,'DOMESTIC_EPC');
assert.equal(fx.stateControlRights.operationalControl,'STATE_OPERATOR');
assert.equal(fx.stateControlRights.strategicOversight,true);
assert.equal(fx.stateControlRights.emergencyIntervention,true);
assert.equal(fx.stateControlRights.authority,'OMEGA_STATE_FACTORY_OWNERSHIP_V1');
assert.notEqual(fx.companyId,'EPC_FACTORY_OWNER','construction contractor identity must never be used as operating company identity');

// Starting allocations and player construction must coexist in the exact same live
// country registry and be visible to the same industrial runtime after commissioning.
const sharedFactoryRegistry=context.Game.state.economy.BGD.productionAssets;
const builtFactoryBeforeOpeningRegistration=sharedFactoryRegistry.find(asset=>asset.id===factoryProject.factoryId);
assert.strictEqual(builtFactoryBeforeOpeningRegistration,fx);
const openingFactoryCounts=Object.fromEntries(Object.keys(catalog.factoryProfiles).sort().map(type=>[type,0]));
openingFactoryCounts.TEXTILE_GARMENT_MILL=1;
const openingRegistration=N.registerStartingFactoryAssets({
  countryId:'BGD',factoryCounts:openingFactoryCounts,sessionId:'SAME-RUNTIME-STARTING-FACTORY-TEST',
  datasetVersion:'SAME_RUNTIME_BASELINE_V1'
});
assert.equal(openingRegistration.status,'COMPLETED',JSON.stringify(openingRegistration));
const openingTextileFactory=sharedFactoryRegistry.find(asset=>
  asset.sourceType==='COUNTRY_STARTING_FACTORY_BASELINE'&&asset.factoryType==='TEXTILE_GARMENT_MILL');
assert.ok(openingTextileFactory,'starting allocation must become a normal live factory asset');
assert.equal(openingTextileFactory.ownerId,'STATE_INDUSTRY_BGD');
assert.equal(openingTextileFactory.ownerType,'STATE_OWNED_ENTERPRISE');
assert.equal(openingTextileFactory.operatorId,'STATE_INDUSTRY_BGD');
assert.equal(openingTextileFactory.operatorType,'STATE_ENTERPRISE_OPERATOR');
assert.equal(openingTextileFactory.companyId,'STATE_INDUSTRY_BGD');
assert.equal(openingTextileFactory.stateControlRights.operationalControl,'STATE_OPERATOR');
assert.ok(sharedFactoryRegistry.includes(fx),'the previously constructed factory must remain in the same registry');
assert.ok(sharedFactoryRegistry.includes(openingTextileFactory),'the starting factory must join that registry');
assert.strictEqual(context.Game.state.economy.BGD.productionAssets,sharedFactoryRegistry,
  'both origins must share the single persisted country productionAssets array');
assert.ok(N.candidateFactories('BGD','cotton_fibre').some(row=>row.asset.id===openingTextileFactory.id),
  'the starting factory must be eligible in the same runtime input-routing and production path');
assert.ok(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===fx.id),
  'the player-built factory must remain eligible in that same runtime path');

// A purpose-built facility must win over an older generic starting allocation for
// the same commodity. Otherwise site extraction silently routes into a baseline
// factory that may already have an unrelated cycle in flight.
const baselineIronFactory={
  id:'FAC-START:BGD:UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT:1',
  countryId:'BGD',factoryType:fx.factoryType,status:'OPERATIONAL',
  sourceType:'COUNTRY_STARTING_FACTORY_BASELINE',
  ownerType:'STATE_OWNED_ENTERPRISE',operatorType:'STATE_ENTERPRISE_OPERATOR',
  inputCoefficients:{iron_ore:1},outputProfile:{IRON_CONCENTRATE:0.67,ORE_TAILINGS:0.33}
};
sharedFactoryRegistry.unshift(baselineIronFactory);
assert.equal(N.candidateFactories('BGD','iron_ore')[0]?.asset?.id,fx.id,
  'newly commissioned compatible factories must be selected before generic starting-baseline fallback assets');
const siteBoundIronFactory={...baselineIronFactory,id:'FAC-SITE-BOUND:BGD:IRON',
  sourceType:'COUNTRY_STARTING_FACTORY_BASELINE',sourceSiteId:'SITE_BGD_iron_mine'};
sharedFactoryRegistry.unshift(siteBoundIronFactory);
assert.equal(N.candidateFactories('BGD','iron_ore','SITE_BGD_iron_mine')[0]?.asset?.id,siteBoundIronFactory.id,
  'an explicit source-site factory assignment must outrank unbound capacity');
sharedFactoryRegistry.splice(sharedFactoryRegistry.indexOf(siteBoundIronFactory),1);
sharedFactoryRegistry.splice(sharedFactoryRegistry.indexOf(baselineIronFactory),1);

// Simulate an older saved baseline asset that predates explicit owner/operator fields.
// Re-registration must repair only this known government baseline record, without respawning it.
['ownerId','ownerCompanyId','ownerType','operatorId','operatorCompanyId','operatorType','companyId',
  'stateControlRights','ownershipMetadataAuthority'].forEach(key=>delete openingTextileFactory[key]);
const legacyEpcFactory={
  id:'LEGACY-EPC-FACTORY',countryId:'BGD',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
  status:'OPERATIONAL',authority:'SIMULATED_FACTORY_ASSET',companyId:'EPC_FACTORY_OWNER'
};
sharedFactoryRegistry.push(legacyEpcFactory);
const repairedOpeningRegistration=N.registerStartingFactoryAssets({
  countryId:'BGD',factoryCounts:openingFactoryCounts,sessionId:'SAME-RUNTIME-STARTING-FACTORY-TEST',
  datasetVersion:'SAME_RUNTIME_BASELINE_V1'
});
assert.equal(repairedOpeningRegistration.status,'ALREADY_REGISTERED');
assert.equal(openingTextileFactory.ownerId,'STATE_INDUSTRY_BGD');
assert.equal(openingTextileFactory.operatorId,'STATE_INDUSTRY_BGD');
assert.equal(openingTextileFactory.stateControlRights.authority,'OMEGA_STATE_FACTORY_OWNERSHIP_V1');
assert.equal(legacyEpcFactory.ownerId,'STATE_INDUSTRY_BGD',
  'legacy EPC sentinel must be migrated to the state owner, not retained as a private owner');
assert.equal(legacyEpcFactory.operatorId,'STATE_INDUSTRY_BGD');
assert.equal(legacyEpcFactory.companyId,'STATE_INDUSTRY_BGD',
  'the compatibility operating-company field must no longer point to the EPC sentinel');
assert.equal(legacyEpcFactory.legacyCompanyAttributionId,'EPC_FACTORY_OWNER',
  'the historical sentinel must remain auditable after migration');
assert.strictEqual(context.Game.state.economy.BGD.productionAssets,sharedFactoryRegistry,
  'ownership repair must not replace or fork the shared production asset registry');
assert.equal(sharedFactoryRegistry.filter(asset=>asset.sourceType==='COUNTRY_STARTING_FACTORY_BASELINE'&&
  asset.factoryType==='TEXTILE_GARMENT_MILL').length,1,'legacy repair must not duplicate the baseline factory');

const importCapability={technologyId:'AUTONOMOUS_MINE_HAULAGE',targetSiteId:'*',targetResourceId:'coal',targetSiteType:'*',status:'COMPLETE',effects:catalog.technologyProjects.AUTONOMOUS_MINE_HAULAGE.effects};
context.Game.state.resource.USA={technologyCapabilities:[importCapability]};
const imported=N.startTechnologyProject({countryId:'BGD',technologyId:'AUTONOMOUS_MINE_HAULAGE',mode:'IMPORT',donorCountryId:'USA',targetSiteId:'SITE_BGD_COAL_01',resourceId:'coal'});
assert.equal(imported.status,'IN_PROGRESS');
context.Game.state.simulation.turn=12;
N.advanceProjects('BGD');
assert(context.Game.state.resource.BGD.technologyCapabilities.some(x=>x.technologyId==='AUTONOMOUS_MINE_HAULAGE'&&x.sourceType==='IMPORTED'));

const padma=N.startPadmaCorridorProject({countryId:'BGD'});
assert.equal(padma.infrastructureType,'bridge');
for(let turn=13;turn<=42;turn++){context.Game.state.simulation.turn=turn;N.advanceProjects('BGD');}
assert.equal(context.Game.state.resource.BGD.industrialNetwork.infrastructure.corridors.PADMA_EAST_WEST.status,'OPERATIONAL');

// Full runtime integration: canonical site identity -> exact occurrence -> extraction batch -> country warehouse
// -> site-specific shipment -> factory input inventory -> processed output. The endowment fixture mirrors the
// committed endowment API contract; the existing global-pipeline suite independently exercises the real endowment engine.
context.Omega.ResourceEndowmentRuntime={
  async initialize(){return{status:'READY'};},
  async hydrateCountry(countryId){
    const rs=context.Game.state.resource[countryId]||(context.Game.state.resource[countryId]={inventory:{},warehouse:{availableByResource:{},reservedByResource:{}},mineSiteControllers:{}});
    rs.mineSiteControllers=rs.mineSiteControllers||{};
    rs.mineSiteControllers.SITE_BGD_COPPER_01={siteReferenceKey:'SITE_BGD_COPPER_01',linkedOccurrenceKeys:['SITE_OCC:BGD:SITE_BGD_COPPER_01'],controllerStatus:'RUNNING'};
    rs.mineSiteControllers.SITE_BGD_IRON_01={siteReferenceKey:'SITE_BGD_IRON_01',linkedOccurrenceKeys:['SITE_OCC:BGD:SITE_BGD_IRON_01'],controllerStatus:'RUNNING'};
    rs.mineSiteControllers.SITE_BGD_IRON_02={siteReferenceKey:'SITE_BGD_IRON_02',linkedOccurrenceKeys:['SITE_OCC:BGD:SITE_BGD_IRON_02'],controllerStatus:'RUNNING'};
    rs.mineStates=rs.mineStates||{};
    rs.mineStates['SITE_OCC:BGD:SITE_BGD_COPPER_01']={resourceId:'copper',countryId};
    rs.mineStates['SITE_OCC:BGD:SITE_BGD_IRON_01']={resourceId:'iron_ore',countryId};
    rs.mineStates['SITE_OCC:BGD:SITE_BGD_IRON_02']={resourceId:'iron_ore',countryId};
    return{status:'APPLIED',result:{accepted:true,countryId}};
  },
  async extractCountry(countryId,occurrenceKeys){
    assert.equal(occurrenceKeys.length,1,'execution must use one exact controller-linked occurrence key, not a display siteId');
    const rs=context.Game.state.resource[countryId],quantity=1200;
    const occurrenceKey=occurrenceKeys[0];
    const resourceId=occurrenceKey.includes('IRON_')?'iron_ore':'copper';
    const batchId=occurrenceKey.includes('IRON_02')?'BATCH-E2E-IRON-02':resourceId==='iron_ore'?'BATCH-E2E-IRON':'BATCH-E2E-COPPER';
    rs.inventory[resourceId]=(Number(rs.inventory[resourceId])||0)+quantity;
    rs.warehouse.availableByResource[resourceId]=(Number(rs.warehouse.availableByResource[resourceId])||0)+quantity;
    rs.warehouse.warehouseId='WH-'+countryId+'-RAW';rs.warehouse.countryId=countryId;rs.warehouse.locationNodeKey='WAREHOUSE:'+countryId+':RAW';
    rs.warehouse.storedBatchIds=rs.warehouse.storedBatchIds||[];rs.batches=rs.batches||[];rs.inventoryLots=rs.inventoryLots||{};
    const trackedBatch={batchId,resourceId,materialIdentity:resourceId,quantity,remainingQuantity:quantity,unit:'TONNES',
      stage:'RAW_EXTRACTED',countryId,sourceCountryId:countryId,originCountryId:countryId,ownerCountryCode:countryId,destinationCountryId:countryId,
      warehouseId:'WH-'+countryId+'-RAW',locationNodeKey:'WAREHOUSE:'+countryId+':RAW',occurrenceKey:occurrenceKeys[0],sourceBatchIds:[],
      provenance:{sourceAuthority:'SIMULATED_TEST_FIXTURE'}};
    rs.batches.push(trackedBatch);rs.inventoryLots[batchId]={...trackedBatch,status:'AVAILABLE'};rs.warehouse.storedBatchIds.push(batchId);
    const record={occurrenceKey:occurrenceKeys[0],countryId,resourceId,approvedQuantity:quantity,
      producedBatch:{batchId,quantity,unit:'TONNES',warehouseId:'WH-'+countryId+'-RAW'}};
    context.dispatchEvent(new context.CustomEvent('OMEGA_RESOURCE_EXTRACTION_COMPLETED',{detail:{
      eventType:'OMEGA_RESOURCE_EXTRACTION_COMPLETED',countryId,
      payload:{countryId,resourceId,quantity,occurrenceKey:occurrenceKeys[0],batch:trackedBatch,
        sourceAuthority:'SIMULATED_TEST_FIXTURE'}
    }}));
    return{status:'APPLIED',result:{accepted:true,records:[record]}};
  }
};
const siteRun=await N.executeSitePipeline({countryId:'BGD',siteId:'SITE_BGD_COPPER_01',resourceId:'copper',autoCommissionFactory:true,transportMode:'rail'});
assert.equal(siteRun.status,'IN_TRANSIT','a selected resource site must commit extraction and dispatch a real shipment record: '+JSON.stringify(siteRun));
assert.equal(siteRun.extractionStatus,'COMMITTED');
assert.equal(siteRun.batchId,'BATCH-E2E-COPPER');
assert.ok(siteRun.shipment.route.travelTimeDays>0&&siteRun.shipment.route.travelTimeDays<1,
  'mine-haul transit time must be calculated from distance/speed plus loading/unloading, not the manifest 1-day estimate');
assert.equal(Number(siteRun.shipment.route.legs.reduce((sum,leg)=>sum+(Number(leg.distanceKm)||0),0).toFixed(6)),
  Number(siteRun.shipment.route.totalDistanceKm.toFixed(6)),
  'mine-haul distance must reconcile exactly to the stored route legs');
assert.equal(siteRun.shipment.route.vehicleCount,Math.ceil(1200/5000),
  'the test rail formation uses one train load for 1200 tonnes');
assert.ok(siteRun.extractionPlanId,'industrial extraction planner must be part of the same site action');
assert.ok(siteRun.shipmentId,'shipment must be persisted in the country industrial network');
assert.equal(siteRun.factoryBootstrapStatus,'CREATED_SIMULATION_ONLY','fallback processing capacity must be clearly marked simulation-only');
assert.equal(context.Game.state.resource.BGD.industrialNetwork.siteExecutions[0].siteId,'SITE_BGD_COPPER_01');
const copperMineShipment=siteRun.shipment;
assert.equal(copperMineShipment.shipmentType,'MINE_TO_WAREHOUSE');
advanceToGameTurn(context.Game.state,copperMineShipment.etaTurn);
const copperMineArrival=N.advanceShipments('BGD');
assert.equal(copperMineArrival.mineDelivered,1,JSON.stringify(copperMineArrival));
assert.equal(copperMineArrival.delivered,0,'a mine receipt is not a factory delivery');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.copper)||0,1200,
  'raw copper must enter the sovereign warehouse only after the mine-haul ETA');
const copperFactoryDispatch=N.advanceShipments('BGD');
const copperFactoryShipment=(context.Game.state.resource.BGD.industrialNetwork.shipments||[]).find(row=>
  String(row.batchId)===String(siteRun.batchId)&&row.shipmentType==='RAW_TO_FACTORY'&&row.status==='IN_TRANSIT');
assert.ok(copperFactoryShipment,'warehouse receipt must start a separate timed warehouse-to-factory shipment: '+JSON.stringify(copperFactoryDispatch));
assert.notEqual(copperFactoryShipment.shipmentId,copperMineShipment.shipmentId,
  'the two logistics legs require distinct shipment identities');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.copper)||0,1200,
  'reserved raw cargo remains in the warehouse ledger during the second leg');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.reservedByResource.copper)||0,1200,
  'the factory leg reserves the warehouse stock exactly once');
advanceToGameTurn(context.Game.state,copperFactoryShipment.etaTurn);
const copperDeliveryResult=N.advanceShipments('BGD');
const copperDelivery=(copperDeliveryResult.shipments||[]).find(row=>String(row.shipmentId)===String(copperFactoryShipment.shipmentId));
assert.ok(copperDelivery,'the second-leg shipment must reach the factory: '+JSON.stringify(copperDeliveryResult));
assert.equal(copperDeliveryResult.delivered,1);
assert.equal(copperDelivery.processingStatus,'IN_PROGRESS',
  'factory receipt must schedule production instead of bypassing cycle timing');
assert.equal(Number(context.Game.state.resource.BGD.inventory.COPPER_CONCENTRATE)||0,0,
  'copper output must not be committed on the delivery tick');
const copperFactory=context.Game.state.economy.BGD.productionAssets.find(x=>String(x.id||x.assetId||x.projectId)===String(siteRun.factoryId));
const copperCycle=context.Game.state.resource.BGD.industrialNetwork.factoryProductionCycles[copperFactory.id];
assert.ok(copperCycle&&copperCycle.finishDate,'auto-commissioned copper processing must have a dated production cycle');
context.Game.state.simulation.turn=Math.max(Number(context.Game.state.simulation.turn)||0,Number(copperCycle.finishTurn)||0);
context.Game.state.simulation.date=copperCycle.finishDate;
const copperCompleted= await N.processPendingFactoryInputs('BGD');
assert.equal(copperCompleted.completedCount,1,JSON.stringify(copperCompleted));
assert.ok(context.Game.state.resource.BGD.inventory.COPPER_CONCENTRATE>0,'completed site output must be persisted in the country inventory');
assert.ok(context.Game.state.resource.BGD.inventory.TAILINGS>0,'completed processing by-product must be persisted too');
assert.equal(context.Game.state.resource.BGD.warehouse.availableByResource.copper,0,'raw shipment quantity must be removed from warehouse exactly once');
assert.equal(context.Game.state.resource.BGD.warehouse.reservedByResource.copper,0,'site shipment reservation must be cleared');
const copperDeliveryRow=context.Game.state.resource.BGD.industrialNetwork.deliveries.find(x=>String(x.shipmentId)===String(copperFactoryShipment.shipmentId));
assert.equal(copperDeliveryRow.processingStatus,'PROCESSED','delivery record must reconcile when its cycle commits');
assert.ok(context.Game.state.resource.BGD.industrialNetwork.events.some(x=>x.transactionId&&x.status==='COMPLETED'),
  'factory processing must be written to the runtime event ledger');

// A constructed and commissioned factory must receive a mine batch through the normal
// country warehouse and transport path; this action does not opt into simulation bootstrap.
const builtFactoryId=String(factoryProject.factoryId);
const builtFactory=context.Game.state.economy.BGD.productionAssets.find(asset=>String(asset.id)===builtFactoryId);
assert.ok(builtFactory,'the commissioned factory project must exist as a production asset');
assert.equal(builtFactory.status,'OPERATIONAL');
const factoryStatusSnapshot=context.Game.state.economy.BGD.productionAssets.map(asset=>asset.status);
context.Game.state.economy.BGD.productionAssets.forEach(asset=>{
  asset.status=String(asset.id)===builtFactoryId?'OPERATIONAL':'CLOSED';
});
const ironRawBefore=Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore)||0;
const siteExecutionsBeforeExplicitChoice=context.Game.state.resource.BGD.industrialNetwork.siteExecutions.length;
const rejectedFactoryRun=await N.executeSitePipeline({
  countryId:'BGD',siteId:'SITE_BGD_IRON_02',resourceId:'iron_ore',
  factoryId:'FAC-BGD-NOT-A-CANDIDATE',transportMode:'rail'
});
assert.equal(rejectedFactoryRun.status,'BLOCKED',JSON.stringify(rejectedFactoryRun));
assert.equal(rejectedFactoryRun.reason,'FACTORY_NOT_ELIGIBLE_FOR_SITE');
assert.equal(context.Game.state.resource.BGD.industrialNetwork.siteExecutions.length,siteExecutionsBeforeExplicitChoice,
  'an invalid explicit factory choice must be rejected before extraction or site-flow mutation');
const builtFactoryRun=await N.executeSitePipeline({
  countryId:'BGD',siteId:'SITE_BGD_IRON_02',resourceId:'iron_ore',
  factoryId:builtFactoryId,transportMode:'rail'
});
assert.equal(builtFactoryRun.status,'IN_TRANSIT',JSON.stringify(builtFactoryRun));
assert.equal(builtFactoryRun.factoryId,builtFactoryId,
  'normal mine execution must route the batch to the real commissioned compatible factory');
assert.equal(builtFactoryRun.batchId,'BATCH-E2E-IRON-02');
const builtFactoryFlow=context.Game.state.resource.BGD.industrialNetwork.siteFlowLedger.find(
  row=>String(row.batchId||'')===String(builtFactoryRun.batchId));
assert.ok(builtFactoryFlow,'the explicit factory destination must be persisted on the extracted batch flow');
assert.equal(builtFactoryFlow.factoryId,builtFactoryId);
assert.equal(builtFactoryFlow.factorySelectionAuthority,'EXPLICIT_SITE_FACTORY_SELECTION',
  'an explicit same-ID factory choice must not lose selection provenance when observer pre-populates destination');
assert.ok(Number.isFinite(Number(builtFactoryFlow.factorySelectedAtTurn)),
  'the explicit factory choice must be timestamped on the persisted site flow');
assert.notEqual(builtFactoryRun.factoryBootstrapStatus,'CREATED_SIMULATION_ONLY',
  'using a constructed factory must not silently create a second simulation-only factory');
assert.equal(builtFactoryRun.shipment.shipmentType,'MINE_TO_WAREHOUSE');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore),ironRawBefore,
  'newly extracted iron is debited from warehouse availability while physically at the mine');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.reservedByResource.iron_ore)||0,0,
  'mine-to-warehouse cargo is not reserved as a factory shipment');
advanceToGameTurn(context.Game.state,builtFactoryRun.shipment.etaTurn);
const builtMineArrival=N.advanceShipments('BGD');
assert.equal(builtMineArrival.mineDelivered,1,JSON.stringify(builtMineArrival));
assert.equal(builtMineArrival.delivered,0,'the first leg must not count as a factory delivery');
const builtFactoryShipment=(context.Game.state.resource.BGD.industrialNetwork.shipments||[]).find(row=>
  String(row.batchId)===String(builtFactoryRun.batchId)&&row.shipmentType==='RAW_TO_FACTORY'&&row.status==='IN_TRANSIT');
assert.ok(builtFactoryShipment,'a warehouse receipt must create a separate factory-bound shipment');
assert.notEqual(builtFactoryShipment.shipmentId,builtFactoryRun.shipment.shipmentId);
assert.equal(builtFactoryShipment.factoryId,builtFactoryId);
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore),ironRawBefore+1200,
  'received iron is available in the warehouse while the factory shipment is in transit');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.reservedByResource.iron_ore),1200,
  'only the factory leg reserves the warehouse batch');
advanceToGameTurn(context.Game.state,builtFactoryShipment.etaTurn);
const builtDeliveryResult=N.advanceShipments('BGD');
const builtDelivery=(builtDeliveryResult.shipments||[]).find(row=>String(row.shipmentId)===String(builtFactoryShipment.shipmentId));
assert.ok(builtDelivery,'the constructed-factory shipment must settle by its own shipment ID');
assert.equal(builtDelivery.factoryId,builtFactoryId,'delivered shipment must retain its selected factory ID');
assert.equal(builtDelivery.destinationStatus,'FACTORY_RECEIVED');
assert.equal(builtDelivery.processingStatus,'IN_PROGRESS',
  'receiving input must schedule a dated cycle, not create finished goods immediately');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore),ironRawBefore,
  'raw warehouse stock must be debited when the shipment is actually delivered');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.reservedByResource.iron_ore)||0,0,
  'delivery must release the shipment reservation exactly once');
const ironCycle=context.Game.state.resource.BGD.industrialNetwork.factoryProductionCycles[builtFactoryId];
assert.ok(ironCycle&&ironCycle.finishDate,'the built factory must have an authoritative production finish date');
assert.equal(Number(builtFactory.inputInventory.iron_ore)||0,1200,
  'all delivered iron must be recorded as factory input before cycle completion');
assert.equal(Number(context.Game.state.resource.BGD.inventory.IRON_CONCENTRATE)||0,0,
  'finished iron concentrate must not appear before the processing date');
advanceToCycleFinish(context.Game.state,ironCycle);
const builtFactoryCycleResult= await N.processPendingFactoryInputs('BGD');
assert.equal(builtFactoryCycleResult.completedCount,1,JSON.stringify(builtFactoryCycleResult));
assert.equal(Number(builtFactory.inputInventory.iron_ore)||0,0,
  'the commissioned factory must consume the complete input batch only on cycle completion');
assert.ok(Number(context.Game.state.resource.BGD.inventory.IRON_CONCENTRATE)>0,
  'completed factory output must reach national inventory');
assert.ok(Number(context.Game.state.resource.BGD.inventory.ORE_TAILINGS)>0,
  'the recipe coproduct must be reconciled in national inventory');
assert.ok(context.Game.state.resource.BGD.processedWarehouse?.availableByResource?.IRON_CONCENTRATE>0,
  'finished goods must reach the processed warehouse');
const builtOutputBatch=context.Game.state.resource.BGD.batches.find(row=>
  row.stage==='FINISHED'&&row.resourceId==='IRON_CONCENTRATE'&&
  (row.sourceBatchIds||[]).includes('BATCH-E2E-IRON-02'));
assert.ok(builtOutputBatch,'finished product batch must retain lineage to the mine-produced source batch');
assert.equal(builtOutputBatch.status,'AVAILABLE',
  'newly completed output batches must be eligible for sale/procurement without a legacy status repair');
assert.equal(builtOutputBatch.sourceFactoryId,builtFactoryId,
  'finished batches must retain the canonical factory asset that manufactured them');
const builtOutputLot=context.Game.state.resource.BGD.inventoryLots[builtOutputBatch.batchId];
assert.ok(builtOutputLot,'the finished batch must have a matching lot');
assert.equal(builtOutputLot.status,'AVAILABLE');
assert.equal(builtOutputLot.sourceFactoryId,builtFactoryId,
  'the lot must retain the same factory provenance as its batch');
assert.equal(builtOutputLot.ownerCompanyId,builtOutputBatch.ownerCompanyId);
assert.equal(builtOutputLot.operatorCompanyId,builtOutputBatch.operatorCompanyId);
assert.equal(builtOutputLot.ownerAttributionStatus,builtOutputBatch.ownerAttributionStatus);
const builtDeliveryAfterCycle=(context.Game.state.resource.BGD.industrialNetwork.deliveries||[])
  .find(row=>String(row.shipmentId)===String(builtFactoryShipment.shipmentId));
assert.ok(builtDeliveryAfterCycle,'the persisted delivered-input ledger row must survive cycle completion');
assert.equal(builtDeliveryAfterCycle.processingStatus,'PROCESSED',
  'the delivered input record must reconcile with the actual factory cycle');
context.Game.state.economy.BGD.productionAssets.forEach((asset,index)=>{
  if(factoryStatusSnapshot[index]===undefined)delete asset.status;
  else asset.status=factoryStatusSnapshot[index];
});

// A normal gameplay site action must not manufacture a free simulation factory.
// It commits extraction to a timed mine-to-warehouse leg; with all compatible factories
// closed, the receipt remains raw inventory and no factory shipment is dispatched.
context.Game.state.simulation.turn=Number(context.Game.state.simulation.turn||0)+1;
const assetsBeforeWaiting=context.Game.state.economy.BGD.productionAssets.length;
const factoriesForWaiting=context.Game.state.economy.BGD.productionAssets;
const originalFactoryStatuses=factoriesForWaiting.map(asset=>asset.status);
factoriesForWaiting.forEach(asset=>{asset.status='CLOSED';});
const ironWarehouseBefore=Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore)||0;
const waitingForFactory=await N.executeSitePipeline({
  countryId:'BGD',siteId:'SITE_BGD_IRON_01',resourceId:'iron_ore',transportMode:'rail'
});
assert.equal(waitingForFactory.status,'IN_TRANSIT',JSON.stringify(waitingForFactory));
assert.equal(waitingForFactory.shipment?.shipmentType,'MINE_TO_WAREHOUSE');
assert.equal(waitingForFactory.batchId,'BATCH-E2E-IRON');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore),ironWarehouseBefore,
  'raw stock is held at the mine until the first-leg receipt');
advanceToGameTurn(context.Game.state,waitingForFactory.shipment.etaTurn);
const waitingMineArrival=N.advanceShipments('BGD');
assert.equal(waitingMineArrival.mineDelivered,1,JSON.stringify(waitingMineArrival));
assert.equal(waitingMineArrival.delivered,0);
assert.equal(Number(context.Game.state.resource.BGD.warehouse.availableByResource.iron_ore),ironWarehouseBefore+1200,
  'unrouted extracted raw material reaches the sovereign warehouse once');
assert.equal(Number(context.Game.state.resource.BGD.warehouse.reservedByResource.iron_ore)||0,0,
  'no factory leg is reserved while every compatible factory is unavailable');
assert.equal(context.Game.state.economy.BGD.productionAssets.length,assetsBeforeWaiting,
  'a missing compatible factory must not be fabricated by a normal mine action');
assert.ok(!context.Game.state.resource.BGD.industrialNetwork.shipments.some(row=>
  String(row.batchId)==='BATCH-E2E-IRON'&&row.shipmentType==='RAW_TO_FACTORY'&&row.status==='IN_TRANSIT'),
  'warehouse receipt must wait for a commissioned factory rather than send cargo to a closed one');
assert.ok(!context.Game.state.economy.BGD.productionAssets.some(x=>String(x.id||'').startsWith('FAC-SIM:BGD:SITE_BGD_IRON_01')),
  'normal mine actions must not create an unapproved simulation-only factory');
factoriesForWaiting.forEach((asset,index)=>{
  if(originalFactoryStatuses[index]===undefined)delete asset.status;
  else asset.status=originalFactoryStatuses[index];
});

const kuwaitProject=N.startInfrastructureProject({
  countryId:'Kuwait',infrastructureType:'road',distanceKm:10,capacityPerDay:100,cost:100
});
assert.equal(kuwaitProject.countryId,'KWT','country alias must canonicalize to runtime ISO-3, not ISO-2 display ID');
assert.ok(context.Game.state.resource.KWT.industrialNetwork.projects.some(x=>x.projectId===kuwaitProject.projectId),
  'country-scoped industrial state must remain under the matching ISO-3 resource bucket');
assert.equal(context.Game.state.resource.KW?.industrialNetwork?.projects?.some(x=>x.projectId===kuwaitProject.projectId)||false,false,
  'country alias resolution must not silently create a competing ISO-2 bucket');

// The authoritative daily clock overrides stale 30-day-per-turn hints from older saves.
context.Omega.Simulation={clock:{turn:42,stepDurationMs:86400000}};
assert.equal(N.diagnostics().daysPerTurn,1,'industrial route ETAs and construction progress must follow one day per clock turn');

const diag=N.diagnostics();
assert.equal(diag.siteCount,6,'diagnostics must cover every registered source-site row in the six-site logistics fixture');
assert.equal(diag.extractionPlans,diag.siteCount,'diagnostics must build one extraction plan per registered source site, including the commissioned-factory path');
assert.equal(diag.targetArchitecture,'SITE -> EXTRACTION -> WAREHOUSE -> ROUTE -> FACTORY -> PROCESS -> OUTPUT');

// Every route segment shares a per-turn transport ledger across shipments.
const capacityLedgerTurns=Object.keys(context.Game.state.resource.BGD.industrialNetwork.transportCapacityLedger?.turns||{})
  .map(Number).filter(Number.isFinite);
const capacityLedgerTurn=Math.max(
  Number(context.Game.state.simulation.turn)||0,
  Number(context.Omega.Simulation.clock.turn)||0,
  ...capacityLedgerTurns,
  42
)+1;
context.Omega.Simulation.clock.turn=capacityLedgerTurn;
// Industrial ledgers use the shared Game simulation state as the canonical turn source.
context.Game.state.simulation.turn=capacityLedgerTurn;
context.Game.state.transport.BGD.infrastructure.roads.capacityPerDay=11000;
context.Game.state.transport.BGD.infrastructure.roads.quality=1;
const firstCapacityShipment=N.dispatchShipment({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:5000,transportMode:'rail'});
assert.equal(firstCapacityShipment.status,'DISPATCHED',JSON.stringify(firstCapacityShipment));
const secondCapacityShipment=N.dispatchShipment({countryId:'BGD',siteId:'SITE_BGD_COAL_01',resourceId:'coal',quantity:1000,transportMode:'rail'});
assert.equal(secondCapacityShipment.status,'DISPATCHED',JSON.stringify(secondCapacityShipment));
const secondRailQuantity=Number(secondCapacityShipment.shipment.quantity);
assert.ok(secondRailQuantity>0&&secondRailQuantity<=1000,'remaining rail capacity must cap the second shipment without inventing road transfers');
assert.ok(secondCapacityShipment.shipment.route.vehiclePlan.every(leg=>leg.mode==='rail'),
  'selecting rail must create rail-only routing unless an explicit intermodal route plan is recorded');
assert.ok(secondCapacityShipment.shipment.route.vehiclePlan.every(leg =>
  leg.units === Math.ceil(secondRailQuantity / Math.max(.001, Number(leg.payloadTonnes) || 1))),
  'vehicle trips must be recalculated from the capacity-limited shipment quantity');
assert.ok(secondCapacityShipment.shipment.route.vehiclePlan.every(leg => leg.dispatchQuantity === secondRailQuantity),
  'every recorded route leg must report the same adjusted dispatch quantity');
const sharedTransport=context.Game.state.resource.BGD.industrialNetwork.transportCapacityLedger.turns[String(capacityLedgerTurn)];
assert.equal(sharedTransport.usedByMode.truck||0,0,'a rail-only route must not consume road capacity');
assert.equal(sharedTransport.usedByMode.rail,5000+secondRailQuantity,'rail capacity must be tracked against the actual cargo moved');
assert.equal(sharedTransport.shipments.length,2);

// Explicit transport selection is single-mode by default. Mixed transport is legal
// only when the route profile spells out each leg and its distance.
{
  const routeSite={siteId:'SITE_ROUTE_MODE_REGRESSION',countryId:'BGD'};
  const routeAsset={id:'FAC_ROUTE_MODE_REGRESSION',countryId:'BGD',transportAccess:[]};
  const cases=[
    {mode:'truck',resource:'coal'},
    {mode:'rail',resource:'coal'},
    {mode:'ship',resource:'iron_ore'},
    {mode:'barge',resource:'iron_ore'},
    {mode:'pipeline',resource:'crude_oil'}
  ];
  for(const item of cases){
    const route=N.buildRoute(routeSite,routeAsset,item.resource,100,{countryId:'BGD',transportMode:item.mode,unit:'TONNES'});
    assert.equal(route.status,'PLANNED',JSON.stringify({mode:item.mode,route}));
    assert.equal(Array.from(new Set(route.vehiclePlan.map(leg=>leg.mode))).join(','),item.mode,
      'selected mode must remain independent: '+item.mode);
    assert.equal(route.routeLegCount,1,'no unrequested transfer legs should be invented: '+item.mode);
    assert.ok(route.totalDistanceKm>0,'route estimate must be positive and derived by the route-distance source: '+item.mode);
    if(item.mode==='pipeline'){
      assert.equal(route.vehicleCount,0,'pipeline lines are not individual vehicles or trips');
      assert.equal(route.vehiclePlan[0].requiredTrips,null,'continuous pipeline flow must not fabricate vehicle trips');
      assert.equal(route.configuredPipelineLineCount,null,'unknown actual pipeline line count stays unknown');
    }
  }
  const explicitIntermodalAsset={
    ...routeAsset,
    routePlan:{legs:[
      {transportMode:'truck',distanceKm:12,designCapacityPerTrip:25,designCapacityPerDay:1000,edgeClass:'MINE_ACCESS_ROAD'},
      {transportMode:'rail',distanceKm:210,designCapacityPerTrip:5000,designCapacityPerDay:120000,edgeClass:'HEAVY_RAIL_CORRIDOR'},
      {transportMode:'truck',distanceKm:19,designCapacityPerTrip:25,designCapacityPerDay:1000,edgeClass:'WAREHOUSE_LAST_MILE'}
    ]}
  };
  const explicitRoute=N.buildRoute(routeSite,explicitIntermodalAsset,'coal',1000,
    {countryId:'BGD',transportMode:'rail',unit:'TONNES'});
  assert.equal(explicitRoute.status,'PLANNED',JSON.stringify(explicitRoute));
  assert.equal(Array.from(explicitRoute.vehiclePlan,leg=>leg.mode).join(','),'truck,rail,truck');
  assert.equal(Array.from(explicitRoute.vehiclePlan,leg=>leg.distanceKm).join(','),'12,210,19',
    'explicit leg distances must be preserved instead of dividing total distance evenly');
  assert.equal(explicitRoute.totalDistanceKm,241);
  const pipelineDesignRoute=N.buildRoute(routeSite,{
    ...routeAsset,
    routePlan:{legs:[{transportMode:'pipeline',distanceKm:50,designCapacityPerDay:1200,
      designCapacityPerLinePerDay:400,edgeClass:'PIPELINE_CORRIDOR'}]}
  },'natural_gas',1000,{countryId:'BGD',transportMode:'pipeline',unit:'TONNES'});
  assert.equal(pipelineDesignRoute.status,'PLANNED',JSON.stringify(pipelineDesignRoute));
  assert.equal(pipelineDesignRoute.vehicleCount,0,'continuous flow has no vehicle count');
  assert.equal(pipelineDesignRoute.vehiclePlan[0].requiredTrips,null);
  assert.equal(pipelineDesignRoute.vehiclePlan[0].requiredLineCount,3,
    'required pipeline lines must derive from daily route flow divided by explicit per-line capacity');
  assert.equal(pipelineDesignRoute.configuredPipelineLineCount,null,
    'design line count must not be confused with the actual in-game pipeline count');

  const genericIntermodalSite={
    ...routeSite,
    routePlan:{routeType:'TRUCK_TO_RAIL_TO_TRUCK',destinationWarehouseId:'WH-BGD-RAW',
      estimatedRouteDistanceKm:241,capacityBottleneckPerDay:1000,capacityUnit:'TONNES_PER_DAY',
      legs:[
        {transportMode:'truck',estimatedDistanceKm:12,designCapacityPerTrip:25,designCapacityPerDay:1000},
        {transportMode:'rail',estimatedDistanceKm:210,designCapacityPerTrip:5000,designCapacityPerDay:120000},
        {transportMode:'truck',estimatedDistanceKm:19,designCapacityPerTrip:25,designCapacityPerDay:1000}
      ]}
  };
  const genericRailRoute=N.buildRoute(genericIntermodalSite,routeAsset,'coal',1000,
    {countryId:'BGD',transportMode:'rail',unit:'TONNES'});
  assert.equal(genericRailRoute.status,'PLANNED',JSON.stringify(genericRailRoute));
  assert.equal(genericRailRoute.routeLegCount,1,
    'a generic truck/rail template must not be treated as three connected physical legs');
  assert.equal(genericRailRoute.vehiclePlan[0].mode,'rail');
  assert.equal(genericRailRoute.totalDistanceKm,241,
    'normalizing a legacy template must preserve the full simulated corridor distance');
  assert.equal(genericRailRoute.vehiclePlan[0].sourceAuthority,'SIMULATED_TOTAL_ROUTE_DISTANCE_NOT_A_SURVEYED_MODE_PATH');
  const genericTruckRoute=N.buildRoute(genericIntermodalSite,routeAsset,'coal',1000,
    {countryId:'BGD',transportMode:'truck',unit:'TONNES'});
  assert.equal(genericTruckRoute.routeLegCount,1);
  assert.equal(genericTruckRoute.vehiclePlan[0].mode,'truck',
    'a selected truck-only route must not silently change into truck/rail/truck');

  const crossBorderGenericRoute=N.buildRoute(genericIntermodalSite,
    {...routeAsset,countryId:'USA'},'coal',1000,
    {countryId:'BGD',destinationCountryId:'USA',transportMode:'rail',unit:'TONNES'});
  assert.equal(crossBorderGenericRoute.status,'BLOCKED');
  assert.equal(crossBorderGenericRoute.reason,'CROSS_BORDER_ROUTE_LEGS_REQUIRED',
    'a generic domestic route template must not invent a foreign sea corridor');

  const crossBorderRoadSeaRoadSite={
    ...routeSite,
    routePlan:{destinationCountryId:'USA',destinationWarehouseId:'WH-USA-RAW',requiresSeaLane:true,
      estimatedRouteDistanceKm:200,capacityBottleneckPerDay:500,capacityUnit:'TONNES_PER_DAY',
      legs:[
        {transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:1000,edgeClass:'MINE_TO_PORT',toNodeId:'PORT:BGD:EXPORT'},
        {transportMode:'ship',estimatedDistanceKm:160,designCapacityPerTrip:50000,designCapacityPerDay:50000,edgeClass:'SEA_LANE',fromNodeId:'PORT:BGD:EXPORT',toNodeId:'PORT:USA:IMPORT'},
        {transportMode:'truck',estimatedDistanceKm:20,designCapacityPerTrip:25,designCapacityPerDay:1000,edgeClass:'PORT_TO_DESTINATION',toCountryId:'USA',toNodeId:'WH-USA-RAW'}
      ]}
  };
  const crossBorderShipRoute=N.buildRoute(crossBorderRoadSeaRoadSite,
    {...routeAsset,countryId:'USA'},'coal',1000,
    {countryId:'BGD',destinationCountryId:'USA',transportMode:'ship',requiresSeaLane:true,unit:'TONNES'});
  assert.equal(crossBorderShipRoute.status,'PLANNED',JSON.stringify(crossBorderShipRoute));
  assert.equal(crossBorderShipRoute.crossBorderRequired,true);
  assert.equal(Array.from(crossBorderShipRoute.vehiclePlan,leg=>leg.mode).join(','),'truck,ship,truck',
    'recorded international freight must preserve road access, the ship lane and destination access');
  assert.equal(crossBorderShipRoute.totalDistanceKm,200);
  const crossBorderWithoutSea=N.buildRoute({
    ...crossBorderRoadSeaRoadSite,
    routePlan:{...crossBorderRoadSeaRoadSite.routePlan,legs:crossBorderRoadSeaRoadSite.routePlan.legs.filter(leg=>leg.transportMode!=='ship')}
  },{...routeAsset,countryId:'USA'},'coal',1000,
    {countryId:'BGD',destinationCountryId:'USA',requiresSeaLane:true,unit:'TONNES'});
  assert.equal(crossBorderWithoutSea.status,'BLOCKED');
  assert.equal(crossBorderWithoutSea.reason,'SEA_LANE_REQUIRED_BUT_NOT_CONFIGURED',
    'sea-dependent international flows must block until a real ship leg is recorded');
}

// Selected-country UI diagnostics must not walk every country's industrial ledger.
context.Game.state.resource.SAU={
  inventory:{oil:1000},
  industrialNetwork:{
    siteFlowLedger:[{siteId:'SITE_SAU_TEST',resourceId:'oil',status:'BLOCKED',
      stages:[{stage:'EXTRACTION',status:'BLOCKED'}]}],
    shipments:[]
  }
};
const scopedPipeline=N.gameplayPipelineDiagnostics('BGD');
assert.equal(scopedPipeline.diagnosticScope,'BGD');
assert.equal(scopedPipeline.countryCount,1);
assert.equal(Array.from(scopedPipeline.perCountry, row=>row.countryId).join(','),'BGD');
assert.equal(
  scopedPipeline.perCountry[0].blockedFlows.some((row) => row.siteId === 'SITE_SAU_TEST'),
  false,
  'selected-country diagnostics must not read or report another country\'s flow ledger'
);
const globalPipeline=N.gameplayPipelineDiagnostics();
assert.equal(globalPipeline.diagnosticScope,'GLOBAL',
  'no-argument diagnostics must preserve the global aggregate contract');
assert.ok(globalPipeline.countryCount>1,
  'world-level verification must continue to include multiple countries');
const unresolvedPipeline=N.gameplayPipelineDiagnostics('NOT A REAL COUNTRY');
assert.equal(unresolvedPipeline.diagnosticScope,'UNRESOLVED');
assert.equal(unresolvedPipeline.countryCount,0,
  'an invalid explicit country scope must not silently start the global scan');

// Capacity exhaustion is queued for a later turn instead of being reported as a permanent route blockade.
const industrialRuntimeSource=fs.readFileSync('omega_resource_industrial_network_v1.js','utf8');
assert.match(industrialRuntimeSource,/waitForCapacity=String\(reason\)\.toUpperCase\(\)==='TRANSPORT_CAPACITY_EXHAUSTED'/);
assert.match(industrialRuntimeSource,/flow\.blockReason=null;flow\.lastResidualBlockReason=null;flow\.transportQueueReason=null;/);
assert.match(industrialRuntimeSource,/awaitingTransportCapacity/);

// Decommissioning is an explicit, country-scoped action that stops future cycles
// while preserving the physical asset record and historical production ledgers.
const decommissionAsset = {
  id:'FAC-DECOMMISSION-TEST',
  factoryType:'STEEL_AND_ALLOY_WORKS',
  status:'OPERATIONAL',
  ownerType:'PRIVATE_ENTERPRISE',
  ownerCompanyId:'NOVA_CONSUMER_INDUSTRIES',
  operatorType:'PRIVATE_COMPANY_OPERATOR',
  operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',
  companyId:'MERIDIAN_ENGINEERING_GROUP',
  capacityPerDay:100,
  inputBatchLots:[{
    batchId:'INPUT:DECOMMISSION-TEST',
    resourceId:'iron_ore',
    quantity:20,
    remainingQuantity:20,
    status:'AVAILABLE',
    cycleReservationId:'CYCLE-DECOMMISSION-TEST',
    cycleReservedQuantity:20,
    cycleReservedResourceId:'iron_ore',
    cycleReservedTurn:43
  }]
};
context.Game.state.economy.BGD.productionAssets.push(decommissionAsset);
const decommissionNetwork = context.Game.state.resource.BGD.industrialNetwork;
decommissionNetwork.factoryProductionCycles = decommissionNetwork.factoryProductionCycles || {};
decommissionNetwork.factoryProductionCycleHistory = decommissionNetwork.factoryProductionCycleHistory || [];
decommissionNetwork.factoryProductionCycles[decommissionAsset.id] = {
  cycleId:'CYCLE-DECOMMISSION-TEST',
  countryId:'BGD',
  factoryId:decommissionAsset.id,
  status:'IN_PROGRESS',
  productionQuantity:20,
  startTurn:43
};
decommissionAsset.activeProductionCycleId = 'CYCLE-DECOMMISSION-TEST';
const confirmation = N.decommissionFactory({countryId:'BGD',factoryId:decommissionAsset.id});
assert.equal(confirmation.status,'CONFIRMATION_REQUIRED');
assert.equal(decommissionAsset.status,'OPERATIONAL','missing confirmation must not alter the factory');
const decommissionResult = N.decommissionFactory({
  countryId:'BGD',factoryId:decommissionAsset.id,confirmed:true
});
assert.equal(decommissionResult.status,'DECOMMISSIONED');
assert.equal(decommissionAsset.status,'DECOMMISSIONED');
assert.equal(decommissionAsset.ownerType,'PRIVATE_ENTERPRISE');
assert.equal(decommissionAsset.ownerCompanyId,'NOVA_CONSUMER_INDUSTRIES',
  'decommissioning preserves the canonical private factory owner');
assert.equal(decommissionAsset.operatorType,'PRIVATE_COMPANY_OPERATOR');
assert.equal(decommissionAsset.operatorCompanyId,'MERIDIAN_ENGINEERING_GROUP',
  'decommissioning preserves the distinct operating company');
assert.equal(decommissionAsset.companyId,'MERIDIAN_ENGINEERING_GROUP',
  'legacy factory company attribution remains aligned to its operator');
assert.equal(decommissionAsset.productionHealth.status,'STOPPED');
assert.equal(decommissionAsset.productionHealth.reason,'FACTORY_DECOMMISSIONED_BY_PLAYER');
assert.equal(decommissionAsset.activeProductionCycleId,null);
assert.equal(decommissionNetwork.factoryProductionCycles[decommissionAsset.id],undefined,
  'an active cycle must not remain eligible after decommissioning');
assert.equal(decommissionNetwork.factoryProductionCycleHistory.at(-1).status,'CANCELLED');
assert.equal(decommissionAsset.inputBatchLots[0].cycleReservationId,undefined,
  'reserved input batches must be released when a cycle is cancelled');
assert.equal(decommissionAsset.inputBatchLots[0].remainingQuantity,20,
  'decommissioning preserves the unconsumed input quantity');
assert.ok(decommissionNetwork.factoryDecommissionHistory.some(row=>row.factoryId===decommissionAsset.id),
  'decommissioning must be auditable without deleting the factory asset record');
assert.equal(N.decommissionFactory({countryId:'BGD',factoryId:decommissionAsset.id,confirmed:true}).idempotent,true,
  'repeated decommission calls must be safe and idempotent');
assert.equal(N.factoryProductionStatus('BGD',decommissionAsset.id).health.status,'STOPPED');


// Mine decommissioning stops future extraction while preserving the site, batches and history.
context.Game.state.simulation.session = { playerCountryId:'BGD' };
const foreignMineAsset = {
  id:'MINE-FOREIGN-DECOMMISSION-TEST',
  siteId:'SITE_USA_COAL_01',
  resourceId:'coal',
  status:'OPERATIONAL'
};
context.Game.state.resource.USA = { mineAssets:[foreignMineAsset] };
const foreignDecommission = N.decommissionMine({
  countryId:'USA',siteId:'SITE_USA_COAL_01',confirmed:true
});
assert.equal(foreignDecommission.status,'BLOCKED');
assert.equal(foreignDecommission.reason,'PLAYER_COUNTRY_SCOPE_VIOLATION');
assert.equal(foreignMineAsset.status,'OPERATIONAL','a view/action for another country must not mutate its mine');
const mineAssetForDecommission = {
  id:'MINE-DECOMMISSION-TEST',
  siteId:'SITE_BGD_COAL_01',
  resourceId:'coal',
  status:'OPERATIONAL',
  workersCommitted:240,
  constructionCostUsd:48000000
};
context.Game.state.resource.BGD.mineAssets = [mineAssetForDecommission];
const mineRawStockBefore = context.Game.state.resource.BGD.warehouse.availableByResource.coal;
const mineDecommissionConfirmation = N.decommissionMine({
  countryId:'BGD',siteId:'SITE_BGD_COAL_01'
});
assert.equal(mineDecommissionConfirmation.status,'CONFIRMATION_REQUIRED');
assert.equal(mineAssetForDecommission.status,'OPERATIONAL','missing confirmation must not alter the mine');
const mineDecommissionResult = N.decommissionMine({
  countryId:'BGD',siteId:'SITE_BGD_COAL_01',confirmed:true
});
assert.equal(mineDecommissionResult.status,'DECOMMISSIONED');
assert.equal(mineAssetForDecommission.status,'DECOMMISSIONED');
assert.equal(mineAssetForDecommission.productionStatus,'STOPPED');
assert.equal(context.Game.state.resource.BGD.mineAssets.length,1,'the physical mine asset record must be retained');
assert.equal(context.Game.state.resource.BGD.warehouse.availableByResource.coal,mineRawStockBefore,
  'mine demolition must not delete raw warehouse stock');
assert.ok(context.Game.state.resource.BGD.industrialNetwork.mineDecommissionHistory.some(row=>row.siteId==='SITE_BGD_COAL_01'),
  'mine shutdown must be auditable');
assert.equal(N.decommissionMine({countryId:'BGD',siteId:'SITE_BGD_COAL_01',confirmed:true}).idempotent,true,
  'repeated demolition is safe and idempotent');
const decommissionedSource = fs.readFileSync('omega_resource_industrial_network_v1.js','utf8');
assert.match(decommissionedSource,/reason:'MINE_DECOMMISSIONED'/);
const endowmentDecommissionGuard = fs.readFileSync('omega_resource_endowment_runtime.js','utf8');
assert.match(endowmentDecommissionGuard,/decommissionedSiteIds/,'selected-country production must skip decommissioned mine sites');

// Android 9 regression: lazily initialize turn-scoped utility and transport ledgers
// without relying on object-spread behavior in the WebView compatibility path.
context.Game.state.simulation.turn = Math.max(1, Number(context.Game.state.simulation.turn) || 1);
const utilityCountryState = context.Game.state.resource.USA;
utilityCountryState.industrialNetwork = {
  utilityLedger: { schemaVersion:'1.0.0', turns:{} },
  transportCapacityLedger: { schemaVersion:'1.0.0', turns:{} }
};
assert.doesNotThrow(() => N.factoryUtilityDiagnostics('USA'),
  'factory utility diagnostics must initialize empty turn ledgers safely');
assert.equal(utilityCountryState.industrialNetwork.infrastructure.baselineInitialized, true,
  'diagnostics must restore a missing infrastructure bucket without discarding the turn ledgers');
assert.ok(utilityCountryState.industrialNetwork.infrastructure.nodes &&
  utilityCountryState.industrialNetwork.infrastructure.edges &&
  utilityCountryState.industrialNetwork.infrastructure.corridors,
  'partial infrastructure state must regain the canonical nested route ledgers');
const utilityTurnKey = String(context.Game.state.simulation.turn);
const utilityLedgerTurn = utilityCountryState.industrialNetwork.utilityLedger.turns[utilityTurnKey];
const transportLedgerTurn = utilityCountryState.industrialNetwork.transportCapacityLedger.turns[utilityTurnKey];
assert.ok(utilityLedgerTurn, 'the current utility ledger turn must be created');
assert.equal(utilityLedgerTurn.used.electricityMWh, 0);
assert.equal(utilityLedgerTurn.used.waterM3, 0);
assert.equal(utilityLedgerTurn.transactions.length, 0);
assert.ok(transportLedgerTurn, 'the current transport ledger turn must be created');
assert.equal(Object.keys(transportLedgerTurn.usedByMode).length, 0);
assert.equal(transportLedgerTurn.shipments.length, 0);

console.log('OMEGA RESOURCE INDUSTRIAL NETWORK V1 TEST PASSED');


// Regression: a factory commissioned for one mine must not drain older, same-resource
// stock from another mine just because the country warehouse is FIFO-sorted.
{
  const countryId='NPL';
  const boundSiteId='SITE_NPL_BOUND_IRON_MINE';
  const unrelatedSiteId='SITE_NPL_UNRELATED_IRON_MINE';
  const unrelatedBatchId='BATCH-NPL-UNRELATED-IRON';
  const boundBatchId='BATCH-NPL-BOUND-IRON';
  const makeBatch=(batchId,siteId,quantity,createdTurn)=>({
    batchId,resourceId:'iron_ore',quantity,remainingQuantity:quantity,unit:'TONNES',
    stage:'RAW_EXTRACTED',status:'AVAILABLE',countryId,sourceCountryId:countryId,
    warehouseId:'WH-'+countryId+'-RAW',siteReferenceKey:siteId,
    occurrenceKey:'SITE_RUNTIME:'+countryId+':'+siteId+':iron_ore',
    sourceBatchIds:[],createdTurn
  });
  const unrelated=makeBatch(unrelatedBatchId,unrelatedSiteId,10,1);
  const bound=makeBatch(boundBatchId,boundSiteId,5,2);
  const genericBatchId='BATCH-NPL-OPENING-STOCK';
  const generic=makeBatch(genericBatchId,'',5,3);
  generic.siteReferenceKey=null;generic.occurrenceKey=null;
  context.Game.state.resource[countryId]={
    inventory:{iron_ore:20},
    warehouse:{warehouseId:'WH-'+countryId+'-RAW',countryId,
      availableByResource:{iron_ore:20},reservedByResource:{iron_ore:0},
      storedBatchIds:[unrelatedBatchId,boundBatchId,genericBatchId]},
    batches:[unrelated,bound,generic],
    inventoryLots:{
      [unrelatedBatchId]:{...unrelated,status:'AVAILABLE'},
      [boundBatchId]:{...bound,status:'AVAILABLE'},
      [genericBatchId]:{...generic,status:'AVAILABLE'}
    },
    industrialNetwork:{
      siteFlowLedger:[
        {batchId:unrelatedBatchId,siteId:unrelatedSiteId,countryId,resourceId:'iron_ore'},
        {batchId:boundBatchId,siteId:boundSiteId,countryId,resourceId:'iron_ore'}
      ],
      shipments:[],deliveries:[],factoryInputTransfers:[],factoryProductionCycles:{}
    }
  };
  const boundFactory={
    id:'FAC-SIM:'+countryId+':'+boundSiteId+':iron_ore',countryId,
    sourceSiteId:boundSiteId,factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    capacityPerDay:5,inputCoefficients:{iron_ore:1},inputInventory:{},inputBatchLots:[],
    status:'OPERATIONAL'
  };
  const recipe={inputs:{iron_ore:1},outputs:{IRON_CONCENTRATE:.8},inputUnit:'TONNES'};
  const boundTransfer=N.transferFactoryInputsFromWarehouse(countryId,boundFactory,recipe);
  assert.equal(boundTransfer.transferCount,0,
    'mine-backed batches must wait for the core RAW_TO_FACTORY route instead of instant transfer');
  assert.ok(boundTransfer.blocked.some(row=>row.reason==='SITE_BATCH_REQUIRES_RAW_TO_FACTORY_LOGISTICS'));
  assert.equal(unrelated.remainingQuantity,10,'unrelated mine batch must remain untouched');
  assert.equal(bound.remainingQuantity,5,'the destination mine batch must remain available for route dispatch');
  assert.equal(boundFactory.inputBatchLots.length,0);
  assert.equal(context.Game.state.resource[countryId].inventory.iron_ore,20);
  assert.equal(context.Game.state.resource[countryId].warehouse.availableByResource.iron_ore,20);

  // Opening/import batches without mine lineage must still move through a real
  // warehouse-to-factory shipment, reserve stock, wait for ETA and receipt exactly once.
  const pooledFactory={
    id:'FAC-POOL:'+countryId+':iron_ore',countryId,
    factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    capacityPerDay:5,inputCoefficients:{iron_ore:1},inputInventory:{},inputBatchLots:[],
    status:'OPERATIONAL'
  };
  const priorSimulation=context.Game.state.simulation;
  const economyRoot=context.Game.state.economy||(context.Game.state.economy={});
  const priorEconomy=economyRoot[countryId];
  try {
    context.Game.state.simulation={...(priorSimulation||{}),turn:100,startYear:2025,date:'2025-01-01',
      daysPerTurn:1,playerCountryId:countryId,session:{playerCountryId:countryId}};
    economyRoot[countryId]={...(priorEconomy||{}),productionAssets:[pooledFactory]};
    await N.loadCatalog();
    const warehouseFleet=N.setTransportFleet({countryId,siteId:'WH-'+countryId+'-RAW',transportType:'truck',count:2});
    assert.equal(warehouseFleet.status,'APPLIED','the country raw warehouse can store its own count-based fleet profile');
    assert.equal(N.getTransportFleet({countryId,siteId:'WH-'+countryId+'-RAW'}).transportTypes
      .find(row=>row.transportType==='truck').count,2);
    const pooledTransfer=N.transferFactoryInputsFromWarehouse(countryId,pooledFactory,recipe);
    assert.equal(pooledTransfer.transferCount,1,JSON.stringify(pooledTransfer));
    const shipment=context.Game.state.resource[countryId].industrialNetwork.shipments
      .find(row=>row.shipmentType==='WAREHOUSE_TO_FACTORY'&&row.batchId===genericBatchId);
    assert.ok(shipment,'opening stock must create a canonical Industrial Network shipment');
    assert.equal(shipment.status,'IN_TRANSIT');
    assert.equal(shipment.factoryId,pooledFactory.id);
    assert.equal(shipment.sourceWarehouseId,'WH-'+countryId+'-RAW');
    assert.ok(shipment.route.totalDistanceKm>0,'warehouse freight must have a non-zero route distance estimate');
    assert.ok(shipment.etaTurn>100,'warehouse freight cannot be delivered in the dispatch turn');
    assert.equal(generic.remainingQuantity,5,'source batch quantity is unchanged while cargo is in transit');
    assert.equal(pooledFactory.inputInventory.iron_ore||0,0,'factory input cannot be credited before receipt');
    assert.equal(context.Game.state.resource[countryId].inventory.iron_ore,20);
    assert.equal(context.Game.state.resource[countryId].warehouse.availableByResource.iron_ore,20);
    assert.equal(context.Game.state.resource[countryId].warehouse.reservedByResource.iron_ore,5);
    assert.equal(unrelated.remainingQuantity,10,'unrelated mine batch remains untouched');
    assert.equal(bound.remainingQuantity,5,'source-bound mine batch remains reserved for mine logistics');

    context.Game.state.simulation.turn=Number(shipment.etaTurn);
    const arrival=N.advanceShipments(countryId);
    assert.equal(shipment.status,'DELIVERED',JSON.stringify(arrival));
    assert.equal(shipment.destinationStatus,'FACTORY_RECEIVED');
    assert.equal(generic.remainingQuantity,0,'source batch is debited only at confirmed delivery');
    assert.equal(context.Game.state.resource[countryId].inventory.iron_ore,15);
    assert.equal(context.Game.state.resource[countryId].warehouse.availableByResource.iron_ore,15);
    assert.equal(context.Game.state.resource[countryId].warehouse.reservedByResource.iron_ore,0);
    assert.equal(pooledFactory.inputInventory.iron_ore,5,'factory input appears only after transport receipt');
    assert.equal(pooledFactory.inputBatchLots.length,1,'receipt creates one factory input lot with provenance');
    N.advanceShipments(countryId);
    assert.equal(pooledFactory.inputInventory.iron_ore,5,'replaying the same turn cannot duplicate warehouse receipt');
  } finally {
    context.Game.state.simulation=priorSimulation;
    if(priorEconomy===undefined)delete economyRoot[countryId];
    else economyRoot[countryId]=priorEconomy;
  }
  console.log('OMEGA MINE-BOUND FACTORY INPUT ISOLATION PASSED');
}

// Regression: fleet identity is count-based, persisted per country/site/type, and
// re-planning uses the latest count and profile without creating vehicle identifiers.
{
  await N.loadCatalog();
  await N.loadSiteLogisticsRoutes('BGD');
  const baseline = await N.previewSiteTransport({
    countryId:'BGD', siteId:'SITE_BGD_COAL_01', quantity:10000, unit:'TONNES'
  });
  assert.equal(baseline.status,'READY',JSON.stringify(baseline));
  assert.equal(baseline.transportTypes[0].count,null,'an unknown fleet remains unknown, not invented');

  const configured = N.setTransportFleet({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',transportType:'train',count:2,
    profile:{payloadTonnes:1000,speedKmh:90,loadHours:0,unloadHours:0}
  });
  assert.equal(configured.status,'APPLIED',JSON.stringify(configured));
  assert.equal(configured.transportType,'rail','train is normalized to the route engine mode');
  assert.equal(configured.count,2);
  assert.equal(configured.individualVehicleIdsRequired,false);

  const readback = N.getTransportFleet({countryId:'BGD',siteId:'SITE_BGD_COAL_01'});
  const railRecord = readback.transportTypes.find(row=>row.transportType==='rail');
  assert.equal(railRecord.count,2,'count settings persist in the country/site fleet record');
  assert.equal(railRecord.payloadTonnes,1000,'profile overrides are returned as live values');
  assert.equal(railRecord.speedKmh,90);

  const recalculated = await N.previewSiteTransport({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',quantity:10000,unit:'TONNES'
  });
  assert.equal(recalculated.status,'READY',JSON.stringify(recalculated));
  assert.equal(recalculated.transportTypes[0].count,2);
  assert.notEqual(recalculated.capacityPerDay,baseline.capacityPerDay,
    'changing the configured count/profile must recalculate route capacity');
  assert.equal(recalculated.transportTypes[0].cargoIconPath,
    'assets/omega-industrial-icons-v1/transport/cargo/coal-dry-bulk/train.svg');

  const zero = N.setTransportFleet({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',transportType:'rail',count:0
  });
  assert.equal(zero.status,'APPLIED');
  const zeroPreview = await N.previewSiteTransport({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',quantity:10000,unit:'TONNES'
  });
  assert.equal(zeroPreview.capacityPerDay,0,'zero available fleet must stop dispatch capacity');
  assert.equal(zeroPreview.transportTypes[0].fleetSufficiency,false);
  assert.equal(zeroPreview.status,'BLOCKED','a configured zero-unit mode must block movement');
  assert.equal(zeroPreview.travelTimeDays,null,'a zero-unit transport mode cannot claim an ETA');

  assert.equal(N.setTransportFleet({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',transportType:'rail',count:1.5
  }).reason,'INVALID_TRANSPORT_FLEET_COUNT','fractional vehicle counts are rejected');
  assert.equal(N.setTransportFleet({
    countryId:'USA',siteId:'SITE_BGD_COAL_01',transportType:'rail',count:2
  }).reason,'PLAYER_COUNTRY_SCOPE_VIOLATION','fleet configuration cannot be written outside the selected player country');
  console.log('OMEGA COUNT-BASED TRANSPORT FLEET REGRESSION PASSED');
}




{
  // Pipeline count is a number of lines, not a truck-like vehicle count.
  // A corridor-wide capacity without capacity-per-line must not authorize dispatch.
  const configured=N.setTransportFleet({
    countryId:'BGD',siteId:'SITE_BGD_COAL_01',transportType:'pipeline',count:2
  });
  assert.equal(configured.status,'APPLIED',JSON.stringify(configured));
  const pipelineSite={
    siteId:'SITE_BGD_COAL_01',countryId:'BGD',
    simulation:{transportRoute:[{
      transportMode:'pipeline',estimatedDistanceKm:120,
      designCapacityPerDay:500,designCapacityUnit:'MMCF_PER_DAY'
    }]}
  };
  const pipelineRoute=N.buildRoute(pipelineSite,{id:'FAC_PIPELINE_CAPACITY_GATE',countryId:'BGD'},
    'natural_gas',1000,{
      countryId:'BGD',sourceSiteId:'SITE_BGD_COAL_01',
      transportMode:'pipeline',unit:'MMCF_PER_DAY'
    });
  assert.equal(pipelineRoute.status,'BLOCKED',JSON.stringify(pipelineRoute));
  assert.equal(pipelineRoute.reason,'PIPELINE_PER_LINE_CAPACITY_UNAVAILABLE');
  assert.equal(pipelineRoute.dispatchQuantity,0);
  assert.equal(pipelineRoute.travelTimeDays,null);
  assert.equal(pipelineRoute.requiredPipelineLinesByMode.pipeline,null);
  console.log('OMEGA PIPELINE PER-LINE CAPACITY GATE PASSED');
}

// Regression: selecting one transport mode must not silently append truck/rail/ship legs.
// Explicit route-leg profiles remain intermodal; mode-only choices remain mode-only.
{
  await N.loadCatalog();
  const site={siteId:'SITE_ROUTE_MODE_DIRECT_TEST',countryId:'BGD',simulation:{transportRoute:[]}};
  const asset={id:'FAC_ROUTE_MODE_DIRECT_TEST',countryId:'BGD',
    transportAccess:['truck','rail','ship','barge','pipeline']};
  for(const mode of ['truck','rail','ship','barge','pipeline']){
    const route=N.buildRoute(site,asset,'iron_ore',10000,{
      countryId:'BGD',sourceSiteId:site.siteId,transportMode:mode,unit:'TONNES'
    });
    assert.equal(route.status,'PLANNED',mode+': '+JSON.stringify(route));
    assert.equal(route.vehiclePlan.map(leg=>leg.mode).join(','),mode,
      mode+' must not silently gain other transport modes');
    assert.equal(route.vehiclePlan.length,1);
  }
  console.log('OMEGA DIRECT TRANSPORT MODE ROUTING REGRESSION PASSED');
}


{
  const site={siteId:'SITE_ROUTE_DISTANCE_MISSING_TEST',countryId:'BGD',routePlan:{legs:[
    {transportMode:'truck',estimatedDistanceKm:25},
    {transportMode:'rail'}
  ]}};
  const asset={id:'FAC_ROUTE_DISTANCE_MISSING_TEST',countryId:'BGD'};
  const blocked=N.buildRoute(site,asset,'coal',500,{countryId:'BGD',sourceSiteId:site.siteId,transportMode:'rail',unit:'TONNES'});
  assert.equal(blocked.status,'BLOCKED',JSON.stringify(blocked));
  assert.equal(blocked.reason,'ROUTE_LEG_DISTANCE_UNAVAILABLE',
    'a missing distance on an explicitly multi-leg route must not silently become zero kilometres');
  console.log('OMEGA EXPLICIT ROUTE DISTANCE COMPLETENESS REGRESSION PASSED');
}


// A temporary warehouse-ledger mismatch must not strand a mine haul forever.
// The failed receipt is retried at most once per game turn and remains idempotent.
{
  const countryId='TST';
  const batchId='BATCH-TST-LEDGER-RECOVERY';
  const priorSimulation=context.Game.state.simulation;
  const priorOmegaSimulation=context.Omega.Simulation;
  const priorCountryState=context.Game.state.resource[countryId];
  try {
    context.Game.state.simulation={
      turn:100,startYear:2025,date:'2025-01-01',daysPerTurn:1,
      playerCountryId:countryId,session:{playerCountryId:countryId}
    };
    context.Omega.Simulation={clock:{turn:100,stepDurationMs:86400000}};
    const sourceBatch={
      batchId,resourceId:'iron_ore',materialIdentity:'iron_ore',
      quantity:100,remainingQuantity:100,unit:'TONNES',stage:'RAW_EXTRACTED',
      countryId,sourceCountryId:countryId,originCountryId:countryId,
      ownerCountryCode:countryId,destinationCountryId:countryId,
      siteReferenceKey:'SITE_TST_LEDGER_RECOVERY',
      warehouseId:'WH-'+countryId+'-RAW',
      provenance:{sourceAuthority:'TEST_FIXTURE'}
    };
    const shipment={
      shipmentId:'MINEHAUL:'+countryId+':LEDGER-RECOVERY',
      shipmentType:'MINE_TO_WAREHOUSE',countryId,
      siteId:'SITE_TST_LEDGER_RECOVERY',resourceId:'iron_ore',
      batchId,quantity:100,unit:'TONNES',
      warehouseId:'WH-'+countryId+'-RAW',status:'IN_TRANSIT',
      etaTurn:100,route:{legs:[]}
    };
    const countryState={
      inventory:{iron_ore:0},batches:[sourceBatch],inventoryLots:{},
      warehouse:{
        warehouseId:'WH-'+countryId+'-RAW',countryId,
        availableByResource:{iron_ore:0},reservedByResource:{iron_ore:0},
        storedBatchIds:[],receipts:[]
      },
      industrialNetwork:{shipments:[shipment],deliveries:[],siteFlowLedger:[]}
    };
    context.Game.state.resource[countryId]=countryState;

    N.advanceShipments(countryId);
    assert.equal(shipment.status,'BLOCKED_LEDGER_MISMATCH',
      'a receipt without its matching inventory lot must be blocked, not credited');
    assert.equal(shipment.lastDeliveryAttemptTurn,100);
    assert.equal(shipment.deliveryAttemptCount,1);
    assert.equal(countryState.warehouse.receipts.length,0);
    // A save made before retry metadata existed still uses blockedTurn to avoid
    // attempting the same failed delivery twice during one simulation turn.
    delete shipment.lastDeliveryAttemptTurn;
    const blockedDiagnostics=N.gameplayPipelineDiagnostics(countryId);
    assert.equal(blockedDiagnostics.blocked,1,
      'shipment-level ledger failures must be included in pipeline diagnostics');
    assert.equal(blockedDiagnostics.perCountry[0].blockedShipments.length,1);
    assert.equal(blockedDiagnostics.perCountry[0].blockedShipments[0].shipmentId,shipment.shipmentId);

    // An underfilled source lot must not generate a full warehouse/inventory receipt.
    countryState.inventoryLots[batchId]={...sourceBatch,quantity:25,remainingQuantity:25,status:'AVAILABLE'};
    N.advanceShipments(countryId);
    assert.equal(shipment.status,'BLOCKED_LEDGER_MISMATCH');
    assert.equal(countryState.warehouse.receipts.length,0);

    context.Game.state.simulation.turn=101;
    context.Omega.Simulation.clock.turn=101;
    const underfilled=N.advanceShipments(countryId);
    assert.equal(shipment.status,'BLOCKED_LEDGER_MISMATCH',JSON.stringify(underfilled));
    assert.equal(shipment.blockReason,'MINE_WAREHOUSE_SOURCE_BATCH_OR_LOT_QUANTITY_MISMATCH');
    assert.equal(shipment.deliveryRetryCount,1);
    assert.equal(shipment.deliveryAttemptCount,2);
    assert.equal(countryState.warehouse.receipts.length,0);
    assert.equal(countryState.warehouse.availableByResource.iron_ore,0);
    assert.equal(countryState.inventory.iron_ore,0);

    countryState.inventoryLots[batchId]={...sourceBatch,quantity:100,remainingQuantity:100,status:'AVAILABLE'};
    N.advanceShipments(countryId);
    assert.equal(shipment.status,'BLOCKED_LEDGER_MISMATCH');
    assert.equal(shipment.deliveryAttemptCount,2);
    assert.equal(countryState.warehouse.receipts.length,0);

    context.Game.state.simulation.turn=102;
    context.Omega.Simulation.clock.turn=102;
    const recovery=N.advanceShipments(countryId);
    assert.equal(shipment.status,'DELIVERED',JSON.stringify(recovery));
    assert.equal(shipment.deliveryRetryCount,2);
    assert.equal(shipment.deliveryAttemptCount,3);
    assert.equal(recovery.mineDelivered,1);
    assert.equal(countryState.warehouse.receipts.length,1);
    assert.equal(countryState.warehouse.availableByResource.iron_ore,100);
    assert.equal(countryState.inventory.iron_ore,100);

    // A repeated turn callback cannot duplicate the receipt or the raw-stock credit.
    N.advanceShipments(countryId);
    assert.equal(countryState.warehouse.receipts.length,1);
    assert.equal(countryState.warehouse.availableByResource.iron_ore,100);
    assert.equal(countryState.inventory.iron_ore,100);
    assert.equal(N.gameplayPipelineDiagnostics(countryId).blocked,0);
  } finally {
    context.Game.state.simulation=priorSimulation;
    context.Omega.Simulation=priorOmegaSimulation;
    if(priorCountryState===undefined)delete context.Game.state.resource[countryId];
    else context.Game.state.resource[countryId]=priorCountryState;
  }
}


// Starting country factory allocations are commissioned into the exact same live asset
// collection used by factory construction, input routing, production and decommissioning.
{
  const previousState=context.Game.state;
  const simulationClock=context.Omega?.Simulation?.clock;
  const priorGameDaysPerTurn=simulationClock?.gameDaysPerTurn;
  try {
    context.Game.state={
      simulation:{turn:1,playerCountryId:'BGD',session:{sessionId:'STARTING-FACTORY-ASSET-TEST',playerCountryId:'BGD',status:'READY',createdTurn:1}},
      economy:{BGD:{unemploymentCount:100000,laborForce:1000000,productionAssets:[
        {id:'EXISTING-TEXTILE-BGD-1',factoryType:'TEXTILE_GARMENT_MILL',status:'OPERATIONAL',customData:{keep:true}},
        {id:'EXISTING-UNIVERSAL-BGD-1',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
          status:'OPERATIONAL',recipeId:'LEGACY_SINGLE_INPUT_RECIPE',recipeMode:'SINGLE_INPUT',
          inputCoefficients:{iron_ore:1000},outputProfile:{LEGACY_STEEL:1000},customData:{preserve:true}}
      ]}},
      resource:{BGD:{inventory:{},warehouse:{availableByResource:{},reservedByResource:{}},technologyCapabilities:[]}},
      transport:{BGD:{infrastructure:{utilitySupply:{electricityMWhPerDay:1000000,waterM3PerDay:1000000,status:'AVAILABLE',simulationOnly:true}}}}
    };
    await N.loadCatalog();
    const counts=Object.fromEntries(Object.keys(catalog.factoryProfiles).sort().map(type=>[type,0]));
    counts.TEXTILE_GARMENT_MILL=2;
    counts.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT=1;
    const registered=N.registerStartingFactoryAssets({
      countryId:'BGD',factoryCounts:counts,sessionId:'STARTING-FACTORY-ASSET-TEST',datasetVersion:'TEST_BASELINE_V1'
    });
    assert.equal(registered.status,'COMPLETED',JSON.stringify(registered));
    assert.equal(registered.requestedFactoryUnits,3);
    assert.equal(registered.createdCount,1,'existing factories must be hydrated, not duplicated');
    assert.equal(registered.activeAssetCount,3);
    const assets=context.Game.state.economy.BGD.productionAssets;
    assert.equal(assets.length,3);
    const textiles=assets.filter(asset=>asset.factoryType==='TEXTILE_GARMENT_MILL');
    const universal=assets.find(asset=>asset.factoryType==='UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT');
    assert.equal(textiles.length,2);
    const hydratedExisting=textiles.find(asset=>asset.id==='EXISTING-TEXTILE-BGD-1');
    assert.ok(hydratedExisting,'the pre-existing asset id must survive baseline hydration');
    assert.equal(hydratedExisting.customData.keep,true,'custom save fields must be preserved');
    assert.ok(hydratedExisting.capacityPerDay>0,'missing legacy capacity must be filled from the canonical profile');
    assert.equal(hydratedExisting.recipeId,'TEXTILE_GARMENT_ROUTE_V1','missing legacy recipe must be filled from the canonical catalog');
    assert.equal(textiles.every(asset=>asset.status==='OPERATIONAL'&&asset.capacityPerDay>0&&asset.recipeId==='TEXTILE_GARMENT_ROUTE_V1'),true);
    assert.ok(universal,'the universal materials factory is registered as a live processing asset');
    assert.equal(universal.status,'OPERATIONAL');
    assert.equal(universal.id,'EXISTING-UNIVERSAL-BGD-1','legacy universal assets are retained in place');
    assert.equal(universal.customData.preserve,true,'legacy universal custom save data is retained');
    assert.equal(universal.recipeId,'LEGACY_SINGLE_INPUT_RECIPE','legacy recipe fields are preserved in the save');
    assert.deepEqual(universal.inputCoefficients,{iron_ore:1000});
    assert.deepEqual(universal.outputProfile,{LEGACY_STEEL:1000});
    assert.equal(universal.recipeMode,'DYNAMIC_PROCESSING',
      'the universal factory switches to catalog-driven commodity recipes without deleting legacy fields');
    const ironRecipe=N.recipeFor('iron_ore',universal);
    const bauxiteRecipe=N.recipeFor('bauxite',universal);
    assert.ok(ironRecipe.inputs.iron_ore>0);
    assert.equal(ironRecipe.inputs.bauxite,undefined);
    assert.ok(bauxiteRecipe.inputs.bauxite>0);
    assert.equal(bauxiteRecipe.inputs.iron_ore,undefined,
      'the same universal factory resolves different processing recipes by the supplied commodity');
    assert.ok(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===universal.id),
      'the universal plant must accept an eligible mineral processing rule');
    assert.ok(N.candidateFactories('BGD','bauxite').some(row=>row.asset.id===universal.id),
      'the same universal plant must route a second commodity through its own catalog rule');

    // The turn scheduler must select an available commodity for a recipe-less universal
    // plant, transfer a tracked warehouse batch, and complete a real production cycle.
    const resourceState=context.Game.state.resource.BGD;
    const selectedIronRecipe=N.recipeFor('iron_ore',universal);
    const inputBatchId='STARTING-FACTORY-IRON-ORE-INPUT';
    resourceState.inventory.iron_ore=100;
    resourceState.warehouse={
      warehouseId:'WH-BGD-RAW',availableByResource:{iron_ore:100},reservedByResource:{iron_ore:0},
      storedBatchIds:[inputBatchId],receipts:[]
    };
    const inputBatch={
      batchId:inputBatchId,countryId:'BGD',resourceId:'iron_ore',quantity:100,remainingQuantity:100,
      unit:selectedIronRecipe.inputUnit,stage:'RAW',status:'AVAILABLE',warehouseId:'WH-BGD-RAW',createdTurn:1
    };
    resourceState.batches=[inputBatch];
    resourceState.inventoryLots={[inputBatchId]:{...inputBatch,status:'AVAILABLE'}};
    const schedulerStart= await N.processPendingFactoryInputs('BGD');
    let startedCycle=resourceState.industrialNetwork.factoryProductionCycles[universal.id];
    const startupShipment=resourceState.industrialNetwork.shipments.find(row=>
      row.shipmentType==='WAREHOUSE_TO_FACTORY'&&row.factoryId===universal.id&&row.batchId===inputBatchId);
    assert.ok(startupShipment,'the turn scheduler dispatches starting allocation through warehouse freight');
    assert.equal(startupShipment.status,'IN_TRANSIT');
    assert.equal(startedCycle,undefined,'a factory cycle cannot start before warehouse cargo receipt');
    assert.equal(universal.inputInventory.iron_ore||0,0);
    context.Game.state.simulation.turn=Number(startupShipment.etaTurn);
    await N.advanceShipments('BGD');
    const schedulerArrival=await N.processPendingFactoryInputs('BGD');
    startedCycle=resourceState.industrialNetwork.factoryProductionCycles[universal.id];
    assert.ok(['IN_PROGRESS','COMPLETED'].includes(startedCycle.status),JSON.stringify({schedulerStart,schedulerArrival,shipment:startupShipment}));
    const completedOnArrival=startedCycle.status==='COMPLETED';
    const finishedBatchCountBeforeClockReplay=(resourceState.batches||[]).filter(row=>row.stage==='FINISHED').length;
    assert.equal(startedCycle.primaryInputResourceId,'iron_ore');
    assert.equal(universal.inputInventory.iron_ore,completedOnArrival?0:100,
      'tracked opening allocation enters factory input only after receipt and is consumed only if its cycle is already due');
    if(completedOnArrival){
      assert.ok(Number(resourceState.inventory.IRON_CONCENTRATE)>0,
        'a cycle due on the committed turn must publish its finished output immediately');
    }
    context.Game.state.simulation.turn=Number(startedCycle.finishTurn);
    context.Game.state.simulation.date=startedCycle.finishDate;
    const schedulerFinish= await N.processPendingFactoryInputs('BGD');
    if(completedOnArrival){
      assert.equal(schedulerFinish.completedCount,0,'replaying an already-due cycle must be idempotent');
      assert.equal((resourceState.batches||[]).filter(row=>row.stage==='FINISHED').length,finishedBatchCountBeforeClockReplay,
        'replaying the finish clock must not mint duplicate finished-goods batches');
    }else{
      assert.equal(schedulerFinish.completed.some(row=>row.factoryId===universal.id),true,
        'the starting universal factory must finish its dated production cycle');
    }
    assert.ok(Number(resourceState.inventory.IRON_CONCENTRATE)>0,
      'finished processing output must be credited to the country resource inventory');
    assert.equal(universal.productionHealth.status,completedOnArrival?'STOPPED':'REDUCED',
      'a completed cycle with no remaining inputs must stop cleanly; an unfinished partial cycle remains reduced');
    assert.ok(N.candidateFactories('BGD','cotton_fibre').filter(row=>row.asset.factoryType==='TEXTILE_GARMENT_MILL').length===2,
      'the commissioned textile assets must be eligible for their canonical input recipe');

    const repeated=N.registerStartingFactoryAssets({
      countryId:'BGD',factoryCounts:counts,sessionId:'STARTING-FACTORY-ASSET-TEST',datasetVersion:'TEST_BASELINE_V1'
    });
    assert.equal(repeated.status,'ALREADY_REGISTERED');
    assert.equal(repeated.idempotent,true);
    assert.equal(context.Game.state.economy.BGD.productionAssets.length,3,
      'repeated session initialization cannot duplicate starting factories');

    // A completed registration record must not hide a missing country factory row.
    const missingStartingTextile=textiles.find(asset=>asset.sourceType==='COUNTRY_STARTING_FACTORY_BASELINE');
    assert.ok(missingStartingTextile,'the baseline-created textile factory must be identified');
    const missingIndex=assets.indexOf(missingStartingTextile);
    assert.ok(missingIndex>=0);
    assets.splice(missingIndex,1);
    assert.equal(assets.filter(asset=>asset.factoryType==='TEXTILE_GARMENT_MILL').length,1);
    const repaired=N.registerStartingFactoryAssets({
      countryId:'BGD',factoryCounts:counts,sessionId:'STARTING-FACTORY-ASSET-TEST',datasetVersion:'TEST_BASELINE_V1'
    });
    assert.equal(repaired.status,'COMPLETED',
      'the prior success marker is ignored when a factory type record has disappeared');
    assert.equal(assets.filter(asset=>asset.factoryType==='TEXTILE_GARMENT_MILL'&&
      !['DECOMMISSIONED','DESTROYED','UNDER_CONSTRUCTION'].includes(String(asset.status||'').toUpperCase())).length,2);
    const repairedRepeat=N.registerStartingFactoryAssets({
      countryId:'BGD',factoryCounts:counts,sessionId:'STARTING-FACTORY-ASSET-TEST',datasetVersion:'TEST_BASELINE_V1'
    });
    assert.equal(repairedRepeat.status,'ALREADY_REGISTERED',
      'the repair remains idempotent after the missing factory is restored');
    assert.equal(assets.length,3);

    const destroyed=N.decommissionFactory({countryId:'BGD',factoryId:textiles[0].id,confirmed:true});
    assert.equal(destroyed.status,'DECOMMISSIONED');
    assert.equal(textiles[0].status,'DECOMMISSIONED');
    assert.equal(textiles[0].productionHealth.status,'STOPPED');
    assert.equal(N.candidateFactories('BGD','cotton_fibre').filter(row=>row.asset.factoryType==='TEXTILE_GARMENT_MILL').length,1,
      'decommissioned factories are removed from the live input-routing candidates');
    universal.status='DESTROYED';
    assert.equal(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===universal.id),false,
      'destroyed factories must be removed from live input routing');
    const destroyedProduction=N.startFactoryProductionCycle({countryId:'BGD',factoryId:universal.id,resourceId:'iron_ore'});
    assert.equal(destroyedProduction.status,'BLOCKED');
    assert.equal(destroyedProduction.reason,'FACTORY_NOT_OPERATIONAL',
      'destroyed factories cannot start another production cycle');
    const activeTypes=assets.filter(asset=>!['DECOMMISSIONED','DESTROYED'].includes(String(asset.status||'').toUpperCase()));
    assert.equal(activeTypes.length,1,'one textile factory remains active after the other textile and universal plant are retired');
    assert.equal(assets.length,3,'decommissioning preserves the historical asset record');
    // A private expansion must preserve a private owner and private operator through commissioning.
    const privateBuildProfile=catalog.factoryProfiles.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT;
    for(const [materialId,requiredQty] of Object.entries(privateBuildProfile.constructionMaterials||{})){
      resourceState.inventory[materialId]=(Number(resourceState.inventory[materialId])||0)+Number(requiredQty);
      resourceState.warehouse.availableByResource[materialId]=(Number(resourceState.warehouse.availableByResource[materialId])||0)+Number(requiredQty);
    }
    // The central Simulation clock owns turn duration when stepDurationMs is configured.
    // Set its explicit game-day bridge instead of relying on the legacy state field.
    if(simulationClock)simulationClock.gameDaysPerTurn=30;
    context.Game.state.simulation.daysPerTurn=30;
    const privateProjectInput={
      countryId:'BGD',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',resourceId:'iron_ore',
      capacityPerDay:800,buildDays:30,requiredTechnologyIds:[],factoryId:'FAC-PRIVATE-OWNER-OPERATOR-TEST',
      requestId:'PRIVATE-PROPOSAL-TEST:UNIT:1',
      ownershipModel:'PRIVATE_ENTERPRISE',ownerCompanyId:'AURORA_INDUSTRIAL_GROUP',
      operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',companyId:'AURORA_INDUSTRIAL_GROUP',
      privateCompanyId:'AURORA_INDUSTRIAL_GROUP',
      ownerType:'PRIVATE_ENTERPRISE',operatorType:'PRIVATE_COMPANY_OPERATOR',
      stateControlRights:{strategicOversight:true,licensingAndPermits:true,domesticSupplyDirection:true,
        exportControl:true,publicProcurement:true,operationalControl:'STATE_POLICY_ONLY'},
      permitId:'PERMIT-PRIVATE-TEST',permitAuthority:'OMEGA_PRIVATE_ENTERPRISE_LICENSING_V1',permitExpiryTurn:20,
      sourcePrivateProposalId:'PRIVATE-PROPOSAL-TEST',sourcePrivateDecisionId:'PRIVATE-DECISION-TEST',
      sourcePrivateFundingId:'PRIVATE-FUNDING-TEST',constructionFinanceAuthority:'OMEGA_FINANCE_PRIVATE_ENTERPRISE_CAPITAL',
      requirePrivateCommissioningGate:true,cost:100
    };
    const unauthorizedPrivateProject=N.startFactoryProject(privateProjectInput);
    assert.equal(unauthorizedPrivateProject.status,'BLOCKED');
    assert.equal(unauthorizedPrivateProject.reason,'PRIVATE_FACTORY_CONSTRUCTION_AUTHORIZATION_RUNTIME_UNAVAILABLE');
    assert.equal(resourceState.industrialNetwork.projects.some(project=>project.factoryId===privateProjectInput.factoryId),false,
      'direct private construction must fail closed when the lifecycle authority is absent');
    let privateProofReady=false;
    context.OmegaPrivateEnterpriseLifecycleV1={
      companyIds:['AURORA_INDUSTRIAL_GROUP','MERIDIAN_ENGINEERING_GROUP','NOVA_CONSUMER_INDUSTRIES',
        'ATLAS_TECHNOLOGY_CORPORATION','TERRA_INFRASTRUCTURE_GROUP'],
      authorizeFactoryProjectConstruction(input){
        const valid=input.requestId==='PRIVATE-PROPOSAL-TEST:UNIT:1'&&
          input.ownerCompanyId==='AURORA_INDUSTRIAL_GROUP'&&input.operatorCompanyId==='MERIDIAN_ENGINEERING_GROUP'&&
          input.permitId==='PERMIT-PRIVATE-TEST'&&input.sourcePrivateFundingId==='PRIVATE-FUNDING-TEST'&&
          input.requirePrivateCommissioningGate===true;
        return valid?{status:'AUTHORIZED'}:{status:'BLOCKED',reason:'TEST_PRIVATE_AUTHORIZATION_REJECTED'};
      },
      productionProofReady(){return privateProofReady;},
      refreshCommissionedProductionGate(_country,factoryId){
        if(!privateProofReady)return{status:'BLOCKED',reason:'PRIVATE_FACTORY_PRODUCTION_RUNTIME_UNAVAILABLE'};
        const asset=context.Game.state.economy.BGD.productionAssets.find(row=>row.id===factoryId);
        if(!asset)return{status:'BLOCKED',reason:'PRIVATE_FACTORY_NOT_FOUND'};
        asset.status='OPERATIONAL';asset.productionEnabled=true;asset.blockedReason=null;
        return{status:'READY',restoredFactoryIds:[factoryId]};
      }
    };
    const privateFactoryProject=N.startFactoryProject(privateProjectInput);
    assert.equal(privateFactoryProject.status,'UNDER_CONSTRUCTION',JSON.stringify(privateFactoryProject));
    assert.equal(privateFactoryProject.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
    assert.equal(privateFactoryProject.operatorCompanyId,'MERIDIAN_ENGINEERING_GROUP');
    assert.equal(privateFactoryProject.companyId,'MERIDIAN_ENGINEERING_GROUP');
    assert.equal(privateFactoryProject.operatorType,'PRIVATE_COMPANY_OPERATOR');
    assert.equal(privateFactoryProject.stateControlRights.operationalControl,'STATE_POLICY_ONLY');
    const forbiddenStateOperator=N.startFactoryProject({
      countryId:'BGD',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',resourceId:'iron_ore',
      capacityPerDay:800,buildDays:30,requiredTechnologyIds:[],factoryId:'FAC-PRIVATE-STATE-OPERATOR-REJECT',
      ownershipModel:'PRIVATE_ENTERPRISE',ownerCompanyId:'AURORA_INDUSTRIAL_GROUP',
      operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',
      stateControlRights:{operationalControl:'STATE_OPERATOR'}
    });
    assert.equal(forbiddenStateOperator.status,'BLOCKED');
    assert.equal(forbiddenStateOperator.reason,'PRIVATE_FACTORY_CANNOT_ASSIGN_STATE_AS_OWNER_OR_DAILY_OPERATOR');
    assert.equal(resourceState.industrialNetwork.projects.some(project=>project.factoryId==='FAC-PRIVATE-STATE-OPERATOR-REJECT'),false,
      'invalid state operator must be rejected before any construction project is created');
    context.Game.state.simulation.turn+=1;
    N.advanceProjects('BGD');
    const commissionedPrivateFactory=resourceState===context.Game.state.resource.BGD
      ?context.Game.state.economy.BGD.productionAssets.find(asset=>asset.id==='FAC-PRIVATE-OWNER-OPERATOR-TEST'):null;
    assert.ok(commissionedPrivateFactory,'approved private project must commission into the shared productionAssets collection');
    assert.equal(commissionedPrivateFactory.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
    assert.equal(commissionedPrivateFactory.operatorCompanyId,'MERIDIAN_ENGINEERING_GROUP');
    assert.equal(commissionedPrivateFactory.companyId,'MERIDIAN_ENGINEERING_GROUP');
    assert.equal(commissionedPrivateFactory.ownerType,'PRIVATE_ENTERPRISE');
    assert.equal(commissionedPrivateFactory.operatorType,'PRIVATE_COMPANY_OPERATOR');
    assert.equal(commissionedPrivateFactory.stateControlRights.operationalControl,'STATE_POLICY_ONLY');
    assert.equal(commissionedPrivateFactory.privatePermitId,'PERMIT-PRIVATE-TEST');
    assert.equal(commissionedPrivateFactory.privatePermitStatus,'ACTIVE');
    assert.equal(commissionedPrivateFactory.sourcePrivateProposalId,'PRIVATE-PROPOSAL-TEST');
    assert.equal(commissionedPrivateFactory.productionEnabled,false);
    assert.equal(commissionedPrivateFactory.status,'BLOCKED');
    assert.equal(commissionedPrivateFactory.blockedReason,'PRIVATE_FACTORY_PRODUCTION_RUNTIME_UNAVAILABLE');
    assert.equal(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===commissionedPrivateFactory.id),false,
      'a private factory blocked by the SAB-34 production gate cannot receive routed mine shipments');
    const blockedStatus=commissionedPrivateFactory.status;
    commissionedPrivateFactory.status='OPERATIONAL';
    assert.equal(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===commissionedPrivateFactory.id),false,
      'a stale OPERATIONAL label cannot bypass the missing private-production authorization flag');
    commissionedPrivateFactory.status=blockedStatus;
    const privateProductionAttempt=N.startFactoryProductionCycle({countryId:'BGD',factoryId:commissionedPrivateFactory.id,resourceId:'iron_ore'});
    assert.equal(privateProductionAttempt.status,'BLOCKED');
    assert.equal(privateProductionAttempt.reason,'PRIVATE_FACTORY_PRODUCTION_RUNTIME_UNAVAILABLE',
      'private factory must remain blocked until the canonical production runtime and lifecycle authorization are available');
    assert.equal(resourceState.industrialNetwork.factoryProductionCycles[commissionedPrivateFactory.id],undefined);
    privateProofReady=true;
    assert.doesNotThrow(()=>N.startFactoryProductionCycle({
      countryId:'BGD',factoryId:commissionedPrivateFactory.id,resourceId:'iron_ore'
    }), 'proof-ready private operation gate must resolve canonical company IDs without runtime ReferenceError');
    assert.notEqual(commissionedPrivateFactory.blockedReason,'PRIVATE_FACTORY_PRODUCTION_RUNTIME_UNAVAILABLE');
    assert.equal(commissionedPrivateFactory.productionEnabled,true,
      'a valid proof may restore authorization, after which ordinary workforce, utility and stock gates still apply');
    assert.ok(N.candidateFactories('BGD','iron_ore').some(row=>row.asset.id===commissionedPrivateFactory.id),
      'only after proof and lifecycle authorization may the private factory enter real routing candidates');
    assert.equal(commissionedPrivateFactory.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
    assert.equal(commissionedPrivateFactory.operatorCompanyId,'MERIDIAN_ENGINEERING_GROUP');
    assert.equal(commissionedPrivateFactory.stateControlRights.domesticSupplyDirection,true);
    assert.equal(commissionedPrivateFactory.stateControlRights.exportControl,true);
    assert.notEqual(commissionedPrivateFactory.ownerCompanyId,commissionedPrivateFactory.operatorCompanyId);
    assert.ok(!['STATE_OPERATOR','STATE_ENTERPRISE_OPERATOR'].includes(
      commissionedPrivateFactory.stateControlRights.operationalControl));
    console.log('OMEGA STARTING FACTORY LIVE REGISTRY / ADD / DESTROY REGRESSION PASSED');
  } finally {
    context.Game.state=previousState;
    if(simulationClock)simulationClock.gameDaysPerTurn=priorGameDaysPerTurn;
  }
}


// A starting-baseline registration may run after a commissioned project exists.
// It must hydrate baseline assets without rewriting that project's explicit recipe.
{
  const priorState=context.Game.state;
  try{
    context.Game.state={
      simulation:{turn:2,playerCountryId:'BGD',session:{sessionId:'PROJECT-RECIPE-PRESERVATION',playerCountryId:'BGD',status:'READY'}},
      economy:{BGD:{productionAssets:[
        {id:'FAC-START:BGD:UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT:1',
          countryId:'BGD',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
          sourceType:'COUNTRY_STARTING_FACTORY_BASELINE',status:'OPERATIONAL'},
        {id:'FAC:BGD:UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT:T1:P1:COAL',
          countryId:'BGD',factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
          constructionProjectId:'PROJECT-COAL-PLANT',status:'OPERATIONAL',
          recipeId:'PROCESSING:coal',recipeMode:'SINGLE_INPUT',recipeAuthority:'INDUSTRIAL_CATALOG_RULE',
          inputCoefficients:{coal:1},outputProfile:{COAL_CONCENTRATE:0.82,COAL_REJECT:0.18},
          cycleDays:1,inputUnit:'SIMULATION_RESOURCE_UNIT',outputUnit:'SIMULATION_RESOURCE_UNIT'}
      ]}},
      resource:{BGD:{inventory:{},warehouse:{availableByResource:{},reservedByResource:{}}}},
      transport:{BGD:{infrastructure:{utilitySupply:{electricityMWhPerDay:1000000,waterM3PerDay:1000000,status:'AVAILABLE'}}}}
    };
    await N.loadCatalog();
    const counts=Object.fromEntries(Object.keys(catalog.factoryProfiles).sort().map(type=>[type,0]));
    counts.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT=2;
    const registered=N.registerStartingFactoryAssets({
      countryId:'BGD',factoryCounts:counts,sessionId:'PROJECT-RECIPE-PRESERVATION',
      datasetVersion:'TEST_PROJECT_RECIPE_PRESERVATION_V1'
    });
    assert.equal(registered.status,'COMPLETED',JSON.stringify(registered));
    const assets=context.Game.state.economy.BGD.productionAssets;
    const baselineAsset=assets.find(asset=>asset.sourceType==='COUNTRY_STARTING_FACTORY_BASELINE');
    const commissioned=assets.find(asset=>asset.constructionProjectId==='PROJECT-COAL-PLANT');
    assert.equal(baselineAsset.recipeMode,'DYNAMIC_PROCESSING',
      'starting universal baseline assets retain catalog-driven commodity processing');
    assert.equal(commissioned.recipeMode,'SINGLE_INPUT',
      'baseline registration must not replace a commissioned project recipe mode');
    assert.deepEqual(commissioned.inputCoefficients,{coal:1},
      'the commissioned coal input coefficient must remain authoritative');
    assert.deepEqual(commissioned.outputProfile,{COAL_CONCENTRATE:0.82,COAL_REJECT:0.18});
    assert.ok(N.candidateFactories('BGD','coal').some(row=>row.asset.id===commissioned.id),
      'a commissioned coal plant must remain eligible as the selected RAW_TO_FACTORY destination');
    assert.equal(N.recipeFor('coal',commissioned).inputs.coal,1,
      'the live factory recipe must continue to consume coal after baseline registration');
  }finally{
    context.Game.state=priorState;
  }
}


// A boot-time catalog request is shared with factory baseline initialization.
// It must time out, abort the request and release the promise slot for retries.
{
  const timers = new Map();
  const requests = [];
  let nextTimerId = 1;
  let shouldHang = true;
  const timeoutContext = {
    console, Math, Number, String, Object, Array, Set, Map, WeakMap, JSON, Date, Promise, Intl,
    AbortController,
    Game: { state: { simulation: { turn: 1, playerCountryId: 'BGD' } } },
    setTimeout(callback, delay) {
      assert.equal(delay, 15000, 'industrial catalog loading must use the bounded startup deadline');
      const timerId = nextTimerId++;
      timers.set(timerId, callback);
      return timerId;
    },
    clearTimeout(timerId) {
      timers.delete(timerId);
    },
    fetch(url, options) {
      requests.push({ url, signal: options && options.signal });
      if (shouldHang) return new Promise(() => {});
      return Promise.resolve({ ok: true, json: async () => catalog });
    },
    addEventListener() {},
    dispatchEvent() { return true; }
  };
  timeoutContext.globalThis = timeoutContext;
  vm.runInNewContext(
    fs.readFileSync('omega_resource_industrial_network_v1.js', 'utf8'),
    timeoutContext,
    { filename: 'omega_resource_industrial_network_v1.js' }
  );
  const runtime = timeoutContext.Omega.ResourceIndustrialNetwork;
  const pending = runtime.loadCatalog();
  await Promise.resolve();
  assert.equal(requests.length, 1, 'boot and ministry must share one catalog request');
  assert.equal(timers.size, 1, 'the shared catalog request must have a timeout');
  timers.values().next().value();

  const failed = await pending;
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.reason, 'INDUSTRIAL_CATALOG_FETCH_TIMEOUT');
  assert.ok(requests[0].signal && requests[0].signal.aborted,
    'a timed-out catalog request must be aborted');
  assert.equal(timers.size, 0, 'the timeout handle must be released');
  shouldHang = false;

  const retried = await runtime.loadCatalog();
  assert.equal(retried.status, 'READY', 'a timed-out catalog promise must not block later retries');
  assert.equal(retried.count, Object.keys(catalog.resourceRules || {}).length);
}


// Consecutive-day reconciliation must scale linearly with existing ledger size.
// Instrument array reads so the regression is deterministic and does not rely on
// wall-clock timing or modify any game-owned data format.
{
  const priorState=context.Game.state;
  try{
    const turn=80,periodId='PERF_RECONCILIATION_DAY_80',rowCount=24,historyCount=800;
    const resource={
      finishedGoodsLedger:[],inventoryLedger:[],batches:[],inventoryLots:{},
      processedWarehouse:{receipts:[],storedBatchIds:[]},
      industrialNetwork:{industrialProductionPeriods:{
        [periodId]:{countryId:'BGD',turn,status:'EXECUTED',productionPeriodId:periodId}
      }}
    };
    for(let index=0;index<historyCount;index++){
      resource.inventoryLedger.push({
        transactionId:'OLD-TX-'+index,turn:turn-1,productionPeriodId:'OLD_PERIOD',
        type:'FACTORY_PROCESSING_COMMITTED'
      });
      resource.batches.push({
        batchId:'OLD-BATCH-'+index,resourceId:'OLD_MATERIAL',quantity:1,productionPeriodId:'OLD_PERIOD'
      });
    }
    for(let index=0;index<rowCount;index++){
      const transactionId='CURRENT-TX-'+index,batchId='CURRENT-BATCH-'+index;
      resource.finishedGoodsLedger.push({
        transactionId,turn,productionPeriodId:periodId,
        outputQuantities:{IRON_INTERMEDIATE:1},createdBatchIds:[batchId]
      });
      resource.inventoryLedger.push({
        transactionId,turn,productionPeriodId:periodId,type:'FACTORY_MULTI_INPUT_PROCESSING_COMMITTED'
      });
      resource.processedWarehouse.receipts.push({
        receiptId:'RECEIPT-'+index,batchId,resourceId:'IRON_INTERMEDIATE',
        quantity:1,simulationTurn:turn,productionPeriodId:periodId
      });
      resource.processedWarehouse.storedBatchIds.push(batchId);
      resource.batches.push({
        batchId,resourceId:'IRON_INTERMEDIATE',quantity:1,productionPeriodId:periodId
      });
      resource.inventoryLots[batchId]={
        batchId,resourceId:'IRON_INTERMEDIATE',quantity:1,productionPeriodId:periodId
      };
    }
    const reads={inventory:0,batches:0};
    const tracked=(rows,key)=>new Proxy(rows,{
      get(target,property,receiver){
        if(property===Symbol.iterator)return function*(){
          for(let index=0;index<target.length;index++)yield receiver[index];
        };
        if(typeof property==='string'&&/^\d+$/.test(property))reads[key]++;
        return Reflect.get(target,property,receiver);
      }
    });
    resource.inventoryLedger=tracked(resource.inventoryLedger,'inventory');
    resource.batches=tracked(resource.batches,'batches');
    context.Game.state={
      simulation:{turn,playerCountryId:'BGD'},
      resource:{BGD:resource}
    };
    const result=N.reconcileProductionPeriod('BGD',turn,periodId,{status:'COMPLETED'});
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(result.ledgerRows,rowCount);
    assert.equal(result.batchCount,rowCount);
    assert.ok(reads.inventory<=resource.inventoryLedger.length+4,
      'inventory postings should be read once, not once for every factory transaction: '+JSON.stringify(reads));
    assert.ok(reads.batches<=resource.batches.length+4,
      'batch rows should be read once, not once for every finished-goods batch: '+JSON.stringify(reads));
  }finally{
    context.Game.state=priorState;
  }
}

const industrialNetworkSource = fs.readFileSync('omega_resource_industrial_network_v1.js', 'utf8');
const siteResolverStart = industrialNetworkSource.indexOf('function resolveSiteForExtraction(');
const siteResolverEnd = industrialNetworkSource.indexOf('function addFlowStage(', siteResolverStart);
assert.ok(siteResolverStart >= 0 && siteResolverEnd > siteResolverStart,
  'the canonical per-mine site resolver must remain present');
const siteResolverSource = industrialNetworkSource.slice(siteResolverStart, siteResolverEnd);
assert.equal(siteResolverSource.includes('masterSites().filter('), false,
  'resolving one mine must use the cached siteId index, not rescan all countries for an unused country array');

// Daily factory requisition planning must reuse structural batch/site-flow indexes
// across cloned daily snapshots, while adding only newly appended ledger rows.
{
  const previousState=context.Game.state;
  try{
    const countryId='TST';
    const resource={
      inventory:{coal:40,iron_ore:60},
      warehouse:{warehouseId:'WH-TST-RAW',availableByResource:{coal:40,iron_ore:60},reservedByResource:{}},
      batches:[
        {batchId:'INDEX-TST-COAL-1',resourceId:'coal',materialIdentity:'coal',quantity:40,remainingQuantity:40,createdTurn:1,stage:'RAW',status:'AVAILABLE'},
        {batchId:'INDEX-TST-IRON-1',resourceId:'iron_ore',materialIdentity:'iron_ore',quantity:60,remainingQuantity:60,createdTurn:2,stage:'RAW',status:'AVAILABLE'}
      ],
      inventoryLots:{},
      industrialNetwork:{
        shipments:[{
          shipmentId:'INDEX-TST-SHIPMENT-1',shipmentType:'RAW_TO_FACTORY',factoryId:'FAC-TST-1',
          batchId:'INDEX-TST-IRON-1',resourceId:'iron_ore',quantity:3,status:'IN_TRANSIT'
        }],batchReservations:[{
          reservationId:'INDEX-TST-RESERVATION-1',commitmentId:'INDEX-TST-COMMITMENT-OLD',
          batchId:'INDEX-TST-IRON-1',resourceId:'iron_ore',quantity:5,status:'ACTIVE'
        }],projects:[],deliveries:[],siteFlowLedger:[{
          flowId:'INDEX-TST-FLOW-1',batchId:'INDEX-TST-COAL-1',siteId:'SITE-TST-COAL',resourceId:'coal',status:'DELIVERED'
        }],
        factoryInputRequests:[],factoryProductionCycles:{},factoryProductionCycleHistory:[],
        factoryRuntime:{},reservations:{},events:[],technologyContracts:[],
        infrastructure:{nodes:{},edges:{},corridors:{}}
      }
    };
    const isolatedState={
      simulation:{turn:1,playerCountryId:countryId},
      resource:{[countryId]:resource},
      economy:{[countryId]:{productionAssets:[],unemploymentCount:0,laborForce:100}},
      transport:{[countryId]:{infrastructure:{utilitySupply:{
        electricityMWhPerDay:100000,waterM3PerDay:100000,status:'AVAILABLE'
      }}}}
    };
    context.Game.state=isolatedState;
    const runPlanningPass=async turnValue=>{
      isolatedState.simulation.turn=turnValue;
      await N.processPendingFactoryInputs(countryId);
      return N.factoryInputAvailabilityIndexDiagnostics(countryId);
    };
    const first=await runPlanningPass(1);
    assert.equal(first.batchIndex.buildCount,1,'the first daily pass builds one structural batch index');
    assert.equal(first.batchIndex.indexedRows,2);
    assert.equal(first.siteFlowIndex.buildCount,1,'the first daily pass builds one site-flow identity index');
    assert.equal(first.siteFlowIndex.indexedRows,1);
    const siteFlowIncrementalRowsBefore=first.counters.siteFlowRowsAddedIncrementally;
    const firstLogistics=N.getLogisticsStructuralIndex(countryId,resource.industrialNetwork);
    assert.equal(Array.from(firstLogistics.shipmentPositionsById.get('INDEX-TST-SHIPMENT-1')||[]).join(','),'0');
    assert.equal(Array.from(firstLogistics.reservationPositionsByBatchId.get('INDEX-TST-IRON-1')||[]).join(','),'0');
    assert.equal(firstLogistics.stats.shipmentIndexedRows,1);
    assert.equal(firstLogistics.stats.reservationIndexedRows,1);

    // A saved daily snapshot may replace array/row objects without changing identity.
    // The position index is reused, but mutable status and quantity always come from live rows.
    resource.industrialNetwork.shipments=resource.industrialNetwork.shipments.map(row=>({...row,status:'DELIVERED',quantity:7}));
    resource.industrialNetwork.batchReservations=resource.industrialNetwork.batchReservations.map(row=>({...row,status:'RELEASED',quantity:0}));
    const secondLogistics=N.getLogisticsStructuralIndex(countryId,resource.industrialNetwork);
    assert.equal(secondLogistics.stats.buildCount,1,'same-order cloned shipment/reservation arrays reuse their identity indexes');
    assert.equal(secondLogistics.stats.reuseCount,firstLogistics.stats.reuseCount+1,
      'one additional snapshot lookup should reuse the same shipment/reservation positions');
    assert.equal(secondLogistics.shipmentRows[0].status,'DELIVERED');
    assert.equal(secondLogistics.shipmentRows[0].quantity,7);
    assert.equal(secondLogistics.reservationRows[0].status,'RELEASED');
    assert.equal(secondLogistics.reservationRows[0].quantity,0);

    // The save/runtime layer may clone these arrays every day. Their immutable
    // identities and row order are unchanged, so the structural index is reusable.
    resource.batches=resource.batches.map(row=>({...row,remainingQuantity:Math.max(0,row.remainingQuantity-1)}));
    resource.industrialNetwork.siteFlowLedger=resource.industrialNetwork.siteFlowLedger.map(row=>({...row,status:'UPDATED'}));
    const second=await runPlanningPass(2);
    assert.equal(second.batchIndex.buildCount,1,'a cloned day snapshot must not trigger a full batch rescan');
    assert.equal(second.batchIndex.reuseCount,1);
    assert.equal(second.siteFlowIndex.buildCount,1,'a cloned flow snapshot must not trigger a full flow rescan');
    assert.ok(second.siteFlowIndex.reuseCount>0,
      'cloned daily flow snapshots must reuse the cached site-flow positions without rebuilding');

    // New records are indexed incrementally; existing resources are not recounted.
    resource.batches.push({
      batchId:'INDEX-TST-COPPER-1',resourceId:'copper',materialIdentity:'copper',
      quantity:25,remainingQuantity:25,createdTurn:3,stage:'RAW',status:'AVAILABLE'
    });
    resource.industrialNetwork.siteFlowLedger.push({
      flowId:'INDEX-TST-FLOW-2',batchId:'INDEX-TST-COPPER-1',siteId:'SITE-TST-COPPER',
      resourceId:'copper',status:'DELIVERED'
    });
    const third=await runPlanningPass(3);
    assert.equal(third.batchIndex.buildCount,1);
    assert.equal(third.batchIndex.indexedRows,3);
    assert.equal(third.batchIndex.incrementalRowsAdded,1,
      'only the newly appended batch should be added to the resource index');
    assert.equal(third.siteFlowIndex.buildCount,1);
    assert.equal(third.siteFlowIndex.indexedRows,2);
    assert.equal(third.counters.siteFlowRowsAddedIncrementally-siteFlowIncrementalRowsBefore,1,
      'only the newly appended site-flow identity should be added to the cached index');
    assert.equal(third.batchIndex.resourceCount,3);
    assert.equal(third.siteFlowIndex.batchCount,2);

    // Reservation creation updates only the new index entries; shipment append is
    // picked up incrementally without rebuilding the existing history.
    const reserved=N.reserveBatchesForCommitment(countryId,'INDEX-TST-COMMITMENT-NEW',[
      {batchId:'INDEX-TST-IRON-1',resourceId:'iron_ore',quantity:2}
    ],{purpose:'STRUCTURAL_INDEX_TEST'});
    assert.equal(reserved.status,'RESERVED');
    resource.industrialNetwork.shipments.push({
      shipmentId:'INDEX-TST-SHIPMENT-2',shipmentType:'RAW_TO_FACTORY',factoryId:'FAC-TST-2',
      batchId:'INDEX-TST-COAL-1',resourceId:'coal',quantity:4,status:'IN_TRANSIT'
    });
    const appendedLogistics=N.getLogisticsStructuralIndex(countryId,resource.industrialNetwork);
    assert.equal(appendedLogistics.stats.buildCount,1,'append-only logistics changes do not rebuild historical indexes');
    assert.equal(Array.from(appendedLogistics.shipmentPositionsById.get('INDEX-TST-SHIPMENT-2')||[]).join(','),'1');
    assert.equal(Array.from(appendedLogistics.reservationPositionsByCommitmentId.get('INDEX-TST-COMMITMENT-NEW')||[]).join(','),'1');
    assert.equal(appendedLogistics.stats.shipmentIndexedRows,2);
    assert.equal(appendedLogistics.stats.reservationIndexedRows,2);
    const logisticsDiagnostics=N.logisticsStructuralIndexDiagnostics(countryId);
    assert.ok(logisticsDiagnostics.counters.shipmentRowsAddedIncrementally>=1);
    assert.ok(logisticsDiagnostics.counters.reservationRowsAddedIncrementally>=1);

    // The canonical Simulation.loadState hook fires this after replacing the
    // authoritative root, so even a same-length restored ledger cannot reuse old positions.
    context.dispatchEvent(new context.CustomEvent('OMEGA_GAME_STATE_LOAD_COMPLETED',{detail:{
      restored:true,turn:3,playerCountryId:countryId,integrity:'VERIFIED'
    }}));
    const afterRestore=N.factoryInputAvailabilityIndexDiagnostics(countryId);
    assert.equal(afterRestore.batchIndex,null);
    assert.equal(afterRestore.siteFlowIndex,null);
    assert.equal(N.logisticsStructuralIndexDiagnostics(countryId).shipments,null,
      'the post-load event must clear the derived shipment index');
    assert.equal(N.logisticsStructuralIndexDiagnostics(countryId).batchReservations,null,
      'the post-load event must clear the derived reservation index');
    assert.equal(N.getLogisticsStructuralIndex(countryId,resource.industrialNetwork,{createIfMissing:false}),null,
      'read-only market sweeps must not populate a cold 197-country logistics cache');
    const rebuiltLogistics=N.getLogisticsStructuralIndex(countryId,resource.industrialNetwork);
    assert.equal(rebuiltLogistics.stats.shipmentIndexedRows,2);
    assert.equal(rebuiltLogistics.stats.reservationIndexedRows,2);
    assert.equal(Array.from(rebuiltLogistics.shipmentPositionsById.get('INDEX-TST-SHIPMENT-2')||[]).join(','),'1');
  }finally{
    context.Game.state=previousState;
  }
}


// Regression: separate warehouse lots of the same resource must never collapse
// into one WAREHOUSE_TO_FACTORY shipment when their route plans are otherwise equal.
{
  const countryId='MLT';
  const warehouseId='WH-'+countryId+'-RAW';
  const batchIds=['BATCH-'+countryId+'-IRON-A','BATCH-'+countryId+'-IRON-B'];
  const makeWarehouseBatch=(batchId,createdTurn)=>({
    batchId,resourceId:'iron_ore',materialIdentity:'iron_ore',
    quantity:5,remainingQuantity:5,unit:'TONNES',
    stage:'RAW_INVENTORY',status:'AVAILABLE',countryId,sourceCountryId:countryId,
    warehouseId,locationNodeKey:'WAREHOUSE:'+countryId+':RAW',createdTurn
  });
  const sourceBatches=batchIds.map((id,index)=>makeWarehouseBatch(id,index+1));
  const factory={
    id:'FAC-POOL:'+countryId+':iron_ore',countryId,
    factoryType:'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    capacityPerDay:10,inputCoefficients:{iron_ore:1},inputUnit:'TONNES',
    inputInventory:{},inputBatchLots:[],status:'OPERATIONAL'
  };
  const priorSimulation=context.Game.state.simulation;
  const resourceRoot=context.Game.state.resource||(context.Game.state.resource={});
  const economyRoot=context.Game.state.economy||(context.Game.state.economy={});
  const priorResource=resourceRoot[countryId],priorEconomy=economyRoot[countryId];
  try {
    context.Game.state.simulation={...(priorSimulation||{}),turn:300,startYear:2025,
      date:'2025-01-01',daysPerTurn:1,playerCountryId:countryId,
      session:{playerCountryId:countryId}};
    resourceRoot[countryId]={
      inventory:{iron_ore:10},
      warehouse:{warehouseId,countryId,availableByResource:{iron_ore:10},
        reservedByResource:{iron_ore:0},storedBatchIds:batchIds.slice()},
      batches:sourceBatches,
      inventoryLots:Object.fromEntries(sourceBatches.map(row=>[row.batchId,{
        ...row,status:'AVAILABLE'
      }])),
      industrialNetwork:{
        siteFlowLedger:[],shipments:[],deliveries:[],factoryInputRequests:[],
        warehouseFactoryDispatches:[],factoryProductionCycles:{}
      }
    };
    economyRoot[countryId]={productionAssets:[factory]};
    await N.loadCatalog();
    const fleet=N.setTransportFleet({countryId,siteId:warehouseId,transportType:'truck',count:2});
    assert.equal(fleet.status,'APPLIED',JSON.stringify(fleet));

    const recipe={inputs:{iron_ore:1},outputs:{IRON_CONCENTRATE:.8,TAILINGS:.2},inputUnit:'TONNES'};
    const transfer=N.transferFactoryInputsFromWarehouse(countryId,factory,recipe);
    assert.equal(transfer.transferCount,2,JSON.stringify(transfer));
    const network=resourceRoot[countryId].industrialNetwork;
    const shipments=network.shipments.filter(row=>row.shipmentType==='WAREHOUSE_TO_FACTORY');
    assert.equal(shipments.length,2,'each tracked source batch needs its own shipment record');
    assert.equal(new Set(shipments.map(row=>row.shipmentId)).size,2,
      'same-resource source batches must not alias a shipment ID');
    assert.deepEqual(shipments.map(row=>row.batchId).sort(),batchIds.slice().sort());
    assert.equal(resourceRoot[countryId].warehouse.reservedByResource.iron_ore,10,
      'both lots must reserve their full quantity independently');
    assert.equal(factory.inputInventory.iron_ore||0,0,
      'factory stock cannot be credited before either shipment arrives');

    const retry=N.transferFactoryInputsFromWarehouse(countryId,factory,recipe);
    assert.equal(retry.transferCount,0,'retrying the same in-transit lots must not create duplicate shipments');
    assert.equal(network.shipments.filter(row=>row.shipmentType==='WAREHOUSE_TO_FACTORY').length,2);
    assert.equal(resourceRoot[countryId].warehouse.reservedByResource.iron_ore,10);

    context.Game.state.simulation.turn=Math.max(...shipments.map(row=>Number(row.etaTurn)||0));
    const arrival=N.advanceShipments(countryId);
    assert.equal(arrival.delivered,2,JSON.stringify(arrival));
    assert.equal(resourceRoot[countryId].inventory.iron_ore,0,
      'country inventory is debited once for the complete delivered quantity');
    assert.equal(resourceRoot[countryId].warehouse.availableByResource.iron_ore,0);
    assert.equal(resourceRoot[countryId].warehouse.reservedByResource.iron_ore,0);
    assert.equal(factory.inputInventory.iron_ore,10,
      'both distinct source batches must become factory input stock');
    assert.equal(factory.inputBatchLots.length,2);
    assert.deepEqual(factory.inputBatchLots.map(row=>row.sourceBatchIds[0]).sort(),batchIds.slice().sort());
    N.advanceShipments(countryId);
    assert.equal(factory.inputInventory.iron_ore,10,
      'replaying delivery cannot credit either factory input batch twice');
    assert.equal(factory.inputBatchLots.length,2);
  } finally {
    context.Game.state.simulation=priorSimulation;
    if(priorResource===undefined)delete resourceRoot[countryId];else resourceRoot[countryId]=priorResource;
    if(priorEconomy===undefined)delete economyRoot[countryId];else economyRoot[countryId]=priorEconomy;
  }
  console.log('OMEGA DISTINCT FACTORY INPUT BATCH SHIPMENTS PASSED');
}
