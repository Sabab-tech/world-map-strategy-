import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const repoRoot=new URL('../',import.meta.url);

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
async function completeFactoryCycle(state,industry,countryId,factoryId,sourceBatchId,maxTurns=32){
  const resourceState=()=>state.resource?.[countryId]||{};
  const flow=()=> (resourceState().industrialNetwork?.siteFlowLedger||[])
    .find(row=>String(row.batchId||'')===String(sourceBatchId||''));
  const flowSummary=()=>{
    const row=flow();
    return row?{flowId:row.flowId,siteId:row.siteId,batchId:row.batchId,quantity:row.quantity,
      stages:(row.stages||[]).map(x=>({stage:x.stage,status:x.status,turn:x.turn,transactionId:x.transactionId,
        reason:x.reason,sourceBatchIds:x.sourceBatchIds,createdBatchIds:x.createdBatchIds}))}:null;
  };
  const completed=()=>flow()?.stages?.some(step=>step.stage==='PROCESSING'&&step.status==='COMPLETED');
  const history=[];
  for(let step=0;step<maxTurns;step++){
    if(completed())return{status:'COMPLETED',sourceBatchId,turns:step,flow:flowSummary(),history};
    const cycle=resourceState().industrialNetwork?.factoryProductionCycles?.[String(factoryId)];
    if(cycle&&cycle.status==='IN_PROGRESS'&&cycle.finishDate){
      advanceToCycleFinish(state,cycle);
    }else{
      // A prior cycle may belong to an older batch. Complete/start cycles one turn at a time
      // until this exact source batch appears in a committed lineage, not merely any cycle.
      advanceOneGameTurn(state);
    }
    const result=await industry.processPendingFactoryInputs(countryId);
    history.push({turn:state.simulation?.turn,date:state.simulation?.date,cycleId:cycle?.cycleId||null,
      cycleStatus:cycle?.status||null,completedCount:result?.completedCount||0,startedCount:result?.startedCount||0,
      blocked:(result?.blocked||[]).slice(0,5).map(x=>({factoryId:x.factoryId,reason:x.reason,
        missingInputs:(x.missingInputs||[]).map(n=>({resourceId:n.resourceId,available:n.available,required:n.required,tracked:n.tracked})),
        utilityStatus:x.utilityStatus||x.utilities?.status||null,technologyStatus:x.technologyStatus||null,
        workforceStatus:x.workforceStatus||null,warehouseTransferStatus:x.warehouseTransferStatus||null}))});
  }
  const cycle=resourceState().industrialNetwork?.factoryProductionCycles?.[String(factoryId)]||null;
  assert.ok(completed(),JSON.stringify({reason:'SOURCE_BATCH_FACTORY_CYCLE_NOT_COMPLETED',countryId,factoryId,sourceBatchId,
    flow:flowSummary(),cycle:cycle?{cycleId:cycle.cycleId,status:cycle.status,startDate:cycle.startDate,finishDate:cycle.finishDate,
      finishTurn:cycle.finishTurn,sourceBatchIds:cycle.sourceBatchIds,inputQuantities:cycle.inputQuantities,
      expectedOutputs:cycle.expectedOutputs,utilityConsumption:cycle.utilityConsumption,reason:cycle.reason}:null,history}));
  return{status:'COMPLETED',sourceBatchId,flow:flowSummary(),history};
}
const resourceFiles=new Map([
  ['resources.json',new URL('../resources.json',import.meta.url)],
  ['resources_2.json',new URL('../resources_2.json',import.meta.url)],
  ['resource_site_reserve_simulation_v1.json',new URL('../resource_site_reserve_simulation_v1.json',import.meta.url)],
  ['resource_site_quantity_completion_v1.json',new URL('../resource_site_quantity_completion_v1.json',import.meta.url)],
  ['resource_site_country_mineplay_batch_20261020_v1.json',new URL('../resource_site_country_mineplay_batch_20261020_v1.json',import.meta.url)],
  ['resource_site_country_mineplay_batch_20261024_v1.json',new URL('../resource_site_country_mineplay_batch_20261024_v1.json',import.meta.url)],
  ['resource_site_country_mineplay_critical_batch_20261024_v1.json',new URL('../resource_site_country_mineplay_critical_batch_20261024_v1.json',import.meta.url)],
  ['resource_site_canonical_catalog_v1.json',new URL('../resource_site_canonical_catalog_v1.json',import.meta.url)],
  ['resource_site_master_registry_v1.json',new URL('../resource_site_master_registry_v1.json',import.meta.url)],
  ['resource_site_reference_expanded_manifest.json',new URL('../resource_site_reference_expanded_manifest.json',import.meta.url)],
  ['resource_site_reference_expanded_part_01.json',new URL('../resource_site_reference_expanded_part_01.json',import.meta.url)],
  ['resource_site_reference_expanded_part_02.json',new URL('../resource_site_reference_expanded_part_02.json',import.meta.url)],
  ['resource_site_reference_expanded_part_03.json',new URL('../resource_site_reference_expanded_part_03.json',import.meta.url)],
  ['resource_site_reference_expanded_part_04.json',new URL('../resource_site_reference_expanded_part_04.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_1_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_1_v1.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_2_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_2_v1.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_3_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_3_v1.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_4_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_4_v1.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_5_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_5_v1.json',import.meta.url)],
  ['resource_site_legacy_gameplay_expansion_part_6_v1.json',new URL('../resource_site_legacy_gameplay_expansion_part_6_v1.json',import.meta.url)],
  ['resource_industrial_catalog_v1.json',new URL('../resource_industrial_catalog_v1.json',import.meta.url)],
  ['resource_site_logistics_routes_v1.json',new URL('../resource_site_logistics_routes_v1.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_01.json',new URL('../resource_site_logistics_routes_v1_part_01.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_02.json',new URL('../resource_site_logistics_routes_v1_part_02.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_03.json',new URL('../resource_site_logistics_routes_v1_part_03.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_04.json',new URL('../resource_site_logistics_routes_v1_part_04.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_05.json',new URL('../resource_site_logistics_routes_v1_part_05.json',import.meta.url)],
  ['resource_site_logistics_routes_v1_part_06.json',new URL('../resource_site_logistics_routes_v1_part_06.json',import.meta.url)]
]);
const nativeFetch=globalThis.fetch;
globalThis.fetch=async function(input){
  const name=String(input).split('?')[0].replace(/^\.\//,'');
  const target=resourceFiles.get(name);
  if(!target)return{ok:false,status:404,json:async()=>({})};
  return{ok:true,status:200,json:async()=>JSON.parse(fs.readFileSync(fileURLToPath(target),'utf8'))};
};

globalThis.Game={state:{simulation:{turn:1},resource:{},finance:{},economy:{},trade:{},foreign:{},cabinet:{}}};
globalThis.CustomEvent=globalThis.CustomEvent||class{constructor(type,init={}){this.type=String(type);this.detail=init.detail;}};
if(typeof globalThis.dispatchEvent!=='function'){const t=new EventTarget();globalThis.dispatchEvent=t.dispatchEvent.bind(t);globalThis.addEventListener=t.addEventListener.bind(t);}

await import('../omega_universal_entity_identity_engine.js');
await import('../omega_country_semantic_bridge.js');
const countryIdentity=globalThis.OmegaCanonicalIdentityRegistry||globalThis.OmegaCountrySemanticBridge;
await countryIdentity.init();

await import('../resource_ministry_engine.js');
await import('../omega_resource_part04_identity_runtime.js');
const engine=globalThis.ResourceMinistryEngine;
await engine.init();
const source=JSON.parse(fs.readFileSync(new URL('../resources.json',import.meta.url),'utf8'));

assert.equal(engine.isReady,true);
const dataReport=engine.getDataLoadReport();
assert.equal(dataReport.authority,'RESOURCE_JSON');
assert.equal(dataReport.status,'READY');
assert.ok(dataReport.depositCount>0,'resource runtime must load at least one canonical deposit');
assert.equal(dataReport.fallbackUsed,false);
assert.ok(engine.deposits.length>0,'resource runtime must expose canonical deposits');
assert.equal(engine.deposits.some(x=>x.sourceAuthority==='RESOURCE_JSON'),true);
assert.equal(engine.deposits.some(x=>x.id==='dep-barapukuria-coal'&&x.resId==='coal'),true);

await import('../omega_ministry_registry.js');
await import('../omega_ministry_state_provider.js');
await import('../omega_ministry_information_policy.js');
await import('../omega_ministry_decision_framework.js');
await import('../omega_ministry_state_transaction.js');
await import('../omega_ministry_interoperability_system.js');

const seen=[];
globalThis.addEventListener('OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',e=>seen.push(e.detail));

await import('../omega_resource_part05_reserve_extraction_runtime.js');
await import('../omega_resource_production_model_v2.js');
await import('../omega_resource_production_capacity_contract_v1.js');
await import('../omega_resource_quantity_normalization_v1.js');
await import('../omega_resource_realism_runtime_v1.js');
await import('../omega_resource_endowment_runtime.js');
const runtime=globalThis.OmegaResourceEndowmentRuntime;

{
const endowmentRuntimeSource=fs.readFileSync(new URL('../omega_resource_endowment_runtime.js',import.meta.url),'utf8');
assert.match(endowmentRuntimeSource,/const sliceSize=constrained\?2:8/,
  'constrained mobile extraction should keep transaction slices small to limit main-thread task time');
const extractionHandlerStart=endowmentRuntimeSource.indexOf('function extractHandler(cmd,ctx){');
const extractionHandlerEnd=endowmentRuntimeSource.indexOf('function publishCommittedExtractionEvents',extractionHandlerStart);
assert.ok(extractionHandlerStart>=0&&extractionHandlerEnd>extractionHandlerStart,
  'the authoritative extraction handler must remain discoverable for regression checks');
const extractionHandlerSource=endowmentRuntimeSource.slice(extractionHandlerStart,extractionHandlerEnd);
assert.match(extractionHandlerSource,/let existingBatchById=extractionHistoryIndex\?extractionHistoryIndex\.existingBatchById:null/);
assert.match(extractionHandlerSource,/const sliceBatchById=new Map\(\)/,
  'the shared daily batch index must not be cloned for every slice');
assert.match(extractionHandlerSource,/existingBatchById=new Map\(\)/,
  'standalone extraction must retain its one-pass existing-batch identity index');
assert.match(extractionHandlerSource,/const mineProductionLedgerSnapshot=extractionHistoryIndex\?\[\]:ctx\.stateTransaction\.get\('resource\.mineProductionLedger'\)/,
  'a slice must contain only new mine-production rows instead of copying the old ledger');
assert.match(extractionHandlerSource,/const extractionLedgerSnapshot=extractionHistoryIndex\?\[\]:ctx\.stateTransaction\.get\('resource\.extractionLedger'\)/,
  'a slice must carry only newly-created extraction ledger records');
assert.match(extractionHandlerSource,/const existingBatchesSnapshot=extractionHistoryIndex\?\[\]:ctx\.stateTransaction\.get\('resource\.batches'\)/,
  'a slice must stage only newly-created batches');
assert.match(extractionHandlerSource,/sliceBatchById\.get\(batchIdentity\)\|\|existingBatchById\.get\(batchIdentity\)/,
  'same-slice collision checks must use the shared identity index plus a local overlay');
assert.match(extractionHandlerSource,/existingBatches\.push\(batch\);\s*sliceBatchById\.set\(batchIdentity,batch\);\s*if\(!extractionHistoryIndex\)existingBatchById\.set\(batchIdentity,batch\)/,
  'all new IDs must remain collision-detectable during the slice and standalone calls');
assert.ok(extractionHandlerSource.includes("ctx.stateTransaction.set(path+'.'+(base.length+index),additions[index]);"),
  'new history rows must be appended through per-row StateTransaction child paths');
assert.doesNotMatch(extractionHandlerSource,/extractionHistoryIndex\.(?:mineProductionLedger|batches|extractionLedger)\.slice\(\)/,
  'a slice must not clone the full retained history arrays');
assert.doesNotMatch(endowmentRuntimeSource,/while\(cache\.(?:mineProductionLedger|batches|extractionLedger)\.length>/,
  'the transient country-day index must retain appended rows until its final transaction is committed');
assert.match(extractionHandlerSource,/finalExtractionSlice&&base\.length\+additions\.length>maxRows/,
  'retention caps must be enforced by a single end-of-day compaction when exceeded');
assert.match(endowmentRuntimeSource,/const finalExtractionSlice=offset\+sliceSize>=candidates\.length/);
assert.match(extractionHandlerSource,/const mineOutputWrites=new Map\(\)/,
  'mine-output updates must be staged as a small set of changed records rather than by copying the full history map');
assert.match(extractionHandlerSource,/const touchedMinePathStageOffsets=new Map\(\)/,
  'period finalization must retain each touched path opening stage count');
assert.match(extractionHandlerSource,/for\(let i=Math\.min\(startStageIndex,stages\.length\);i<stages\.length;i\+\+\)/,
  'period finalization must tag only newly appended stages on touched paths');
assert.doesNotMatch(extractionHandlerSource,/Object\.values\(mineOutputs\)|Object\.values\(minePaths\)/,
  'an extraction slice must never rescan every historical mine output and path stage');
assert.match(extractionHandlerSource,/readOnlyStatePath\('resource\.minePaths'\)/,
  'extraction must read the historical path map without cloning the complete map');
assert.match(extractionHandlerSource,/typeof ctx\.stateTransaction\[['"]peek['"]\]==='function'[\s\S]*?ctx\.stateTransaction\[['"]peek['"]\]\(path\)[\s\S]*?ctx\.stateTransaction\.get\(path\)/,
  'production adapters must use zero-copy peek while legacy adapters retain a get fallback');
assert.equal(extractionHandlerSource.includes('ctx.stateTransaction.peek('),false,
  'the extraction handler must not require optional peek support from existing transaction adapters');
assert.match(extractionHandlerSource,/readOnlyStatePath\('resource\.inventoryLots'\)/,
  'extraction must read the historical inventory-lot map without cloning the complete map');
assert.match(extractionHandlerSource,/writeKeyedResourceRows\('resource\.minePaths',existingMinePaths,minePathWrites\)/,
  'path updates must commit only the mine paths changed by this slice');
assert.match(extractionHandlerSource,/writeKeyedResourceRows\('resource\.mineOutputs',existingMineOutputs,mineOutputWrites\)/,
  'mine-output updates must commit only records changed by this slice');
assert.match(extractionHandlerSource,/writeKeyedResourceRows\('resource\.inventoryLots',existingInventoryLots,inventoryLotWrites\)/,
  'inventory-lot updates must commit only newly created batch lots');
assert.doesNotMatch(extractionHandlerSource,/stateTransaction\.(?:get|set)\('resource\.(?:minePaths|mineOutputs|inventoryLots)'/,
  'extraction must not deep-copy or replace the three growing keyed maps for each slice');
assert.doesNotMatch(extractionHandlerSource,/existingBatches\.find\(/,
  'the extraction loop must not rescan the historical batch array for every occurrence');


const day2OfflineShellSource=fs.readFileSync(new URL('../omega-offline-map-sw.js',import.meta.url),'utf8');
const shellCacheVersion=Number(day2OfflineShellSource.match(/const CACHE_NAME = "omega-offline-atlas-shell-v([0-9]+)"/)?.[1]||0);
assert.ok(shellCacheVersion>160,
  'the updated core extraction runtime must be fetched by a new offline shell cache');
assert.match(day2OfflineShellSource,/const DATA_CACHE_NAME = "omega-country-data-v1"/,
  'updating the app shell must preserve the separate downloaded country-data cache');

}

const initialized=await runtime.initialize();
assert.equal(initialized.status,'READY',JSON.stringify(initialized));
assert.equal(globalThis.OmegaResourceSiteQuantityCompletionData?.recordCount,305,'all additive missing-site gameplay quantities must load');
assert.equal(new Set((globalThis.OmegaResourceSiteQuantityCompletionData?.records||[]).map(row=>row.siteId)).size,305,'quantity completion rows must preserve their unique physical site IDs');
assert.equal(globalThis.OmegaResourceSiteQuantityCompletionReport?.recordsSeen,305,'all supplemental reserve rows must be audited');
assert.ok(Number(globalThis.OmegaResourceSiteQuantityCompletionReport?.recordsRejectedForUnitProvenance)>=1,
  'an incompatible source unit must be rejected rather than mislabeled as a canonical gameplay quantity');
assert.equal(initialized.countries,Object.keys(engine.countryProfiles||{}).length);
// Startup must not claim READY if either supplemental production batch is absent or partial.
const mineplayReadiness=globalThis.OmegaResourceSiteCanonicalCatalogData;
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.base?.status,'READY',JSON.stringify(mineplayReadiness?.mineplayBatchCoverage));
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.base?.recordCount,44);
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.expanded?.status,'READY',JSON.stringify(mineplayReadiness?.mineplayBatchCoverage));
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.expanded?.recordCount,108);
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.critical?.status,'READY',JSON.stringify(mineplayReadiness?.mineplayBatchCoverage));
assert.equal(mineplayReadiness?.mineplayBatchCoverage?.critical?.recordCount,58);
assert.equal(mineplayReadiness?.mineplaySourceRecordCount,210);
assert.equal(mineplayReadiness?.mineplayUniqueRecordCount,210,'the base, expanded and critical batches must contain 210 unique site identities');
assert.equal(mineplayReadiness?.legacyLoadedParts,6);
assert.ok(Number(mineplayReadiness?.totalSiteCount)>=500,
  'canonical runtime catalog must contain the 315-site authority plus eligible legacy and mineplay additions');
const mineplayBaseScenario=JSON.parse(fs.readFileSync(new URL('../resource_site_country_mineplay_batch_20261020_v1.json',import.meta.url),'utf8'));
const mineplayExpandedScenario=JSON.parse(fs.readFileSync(new URL('../resource_site_country_mineplay_batch_20261024_v1.json',import.meta.url),'utf8'));
const mineplayCriticalScenario=JSON.parse(fs.readFileSync(new URL('../resource_site_country_mineplay_critical_batch_20261024_v1.json',import.meta.url),'utf8'));
assert.equal(mineplayBaseScenario.records.length,44);
assert.equal(mineplayExpandedScenario.records.length,108);
assert.equal(mineplayCriticalScenario.records.length,58);
const mineplayScenarioRows=[
  ...mineplayBaseScenario.records,
  ...mineplayExpandedScenario.records.filter(site=>
    !site?.runtime?.aliasOfSiteId&&site?.map?.markerEligible!==false&&
    String(site?.siteId||'')!=='SITE_PRK_musan_iron_ore_mine'),
  ...mineplayCriticalScenario.records.filter(site=>
    !site?.runtime?.aliasOfSiteId&&site?.map?.markerEligible!==false)
];
const mineplayScenario={
  ...mineplayBaseScenario,
  batchId:'COUNTRY_MINEPLAY_COMBINED_TEST_FIXTURE',
  recordCount:mineplayScenarioRows.length,
  records:mineplayScenarioRows
};
const reserveScenario=JSON.parse(fs.readFileSync(new URL('../resource_site_reserve_simulation_v1.json',import.meta.url),'utf8'));
assert.equal(reserveScenario.siteCount,250);
assert.equal(reserveScenario.commercialSiteCount,246);
// Regression: reserve-only physical sites must receive their independent scenario reserve
// at the canonical site-binding boundary. Cigar Lake's source reserve/annual output are
// pounds U3O8; the runtime must normalize both to the uranium commodity's canonical tonnes
// before creating extraction capacity. This does not promote scenario values to real data.
const cigarLakeBinding=runtime.normalizeBoundSiteForRuntime({
  siteId:'SITE_CAN_cigar_lake_uranium_mine',
  siteReferenceKey:'SITE_CAN_cigar_lake_uranium_mine',
  countryId:'CAN',countryCode:'CAN',
  siteName:'Cigar Lake Uranium Mine',resourceId:'uranium',resourceTypeId:'uranium',
  location:{countryIso3:'CAN',coordinates:{lat:58,lng:-106}},
  operation:{status:'ACTIVE_PRODUCING',operationalStatus:'ACTIVE_PRODUCING',commercialExtraction:true},
  commercialExtraction:true,map:{markerEligible:true,countryIsolationKey:'CAN'}
});
assert.equal(cigarLakeBinding.status,'READY',JSON.stringify(cigarLakeBinding));
assert.equal(cigarLakeBinding.site.simulationReserveAuthority,'SCENARIO_SIMULATION_DATA');
assert.ok(Number(cigarLakeBinding.site.simulationReserveQuantity)>0);
assert.equal(cigarLakeBinding.site.simulationReserveUnit,'TONNES',
  'Cigar Lake U3O8 reserve must be normalized before it is used by the uranium extraction engine');
assert.equal(cigarLakeBinding.site.simulationAnnualOutputUnit,'TONNES');
assert.ok(Number(cigarLakeBinding.site.simulationAnnualProductionRatePerDay)>0,
  'Cigar Lake annual-output provenance must normalize to the same canonical unit as its reserve');
assert.equal(cigarLakeBinding.site.simulationTargetGameplayLifeYears,437);

// Audit every distinct physical/commercial identity through the same runtime normalizer.
// Simulation defaults never overwrite source values: the source/real view remains separate.
const canonicalScenario=JSON.parse(fs.readFileSync(new URL('../resource_site_canonical_catalog_v1.json',import.meta.url),'utf8'));
const unifiedProfileRows=[
  ...(canonicalScenario.sites||[]),
  ...(mineplayBaseScenario.records||[]),
  ...(mineplayExpandedScenario.records||[]),
  ...(mineplayCriticalScenario.records||[]),
  ...[1,2,3,4,5,6].flatMap(part=>JSON.parse(fs.readFileSync(
    new URL('../resource_site_legacy_gameplay_expansion_part_'+part+'_v1.json',import.meta.url),'utf8')).records||[])
];
const auditedMineIds=new Set();
let unifiedProfileCount=0;
for(const site of unifiedProfileRows){
  const siteId=String(site?.siteId||'').trim();
  if(!siteId||auditedMineIds.has(siteId)||site?.runtime?.aliasOfSiteId||
     site?.map?.markerEligible===false||site?.operation?.commercialExtraction===false||
     site?.commercialExtraction===false||
     String(site?.operation?.status||site?.operation?.operationalStatus||site?.status||'').toUpperCase()==='NOT_APPLICABLE')continue;
  auditedMineIds.add(siteId);
  const normalized=runtime.normalizeBoundSiteForRuntime(site);
  if(normalized.status==='REJECTED'&&
     ['SITE_ALIAS_OR_NON_MARKER_CANNOT_EXECUTE','NON_COMMERCIAL_SITE'].includes(normalized.reason))continue;
  assert.equal(normalized.status,'READY',siteId+': canonical mine profile rejected '+JSON.stringify(normalized));
  const bound=normalized.site,q=bound.quantitative||{},sim=bound.simulation||{};
  assert.equal(bound.runtime?.identityAuthority,'CANONICAL_SITE_REGISTRY',siteId+': identity authority mismatch');
  assert.equal(bound.runtime?.countryWarehouseId,'WH-'+bound.countryId+'-RAW',siteId+': warehouse ownership mismatch');
  assert.equal(bound.identity?.countryIso3,bound.countryId,siteId+': ISO-3 identity mismatch');
  assert.equal(bound.map?.countryIsolationKey,bound.countryId,siteId+': map country boundary mismatch');
  assert.ok(Number(q.reserve?.quantity)>0,siteId+': simulation reserve missing');
  assert.ok(Number(q.production?.rate)>0,siteId+': production rate missing');
  assert.ok(Number(q.production?.annual)>0,siteId+': annual production missing');
  assert.ok(Number(q.grade?.value)>0,siteId+': grade field missing');
  assert.ok(Number(q.recovery?.value)>0&&Number(q.recovery.value)<=100,siteId+': recovery profile invalid');
  assert.ok(Number(q.purity?.value)>0&&Number(q.purity.value)<=100,siteId+': purity profile invalid');
  assert.ok(Number(q.throughput?.value)>0,siteId+': throughput profile missing');
  assert.ok(Number(q.capacity?.minimum)>0&&Number(q.capacity.minimum)<=Number(q.capacity.nominal)&&
    Number(q.capacity.nominal)<=Number(q.capacity.maximum),siteId+': capacity range invalid');
  assert.equal(q.quantitativeProvenance?.externalMeasuredValuePromotion,false,siteId+': simulation profile promoted to measured fact');
  assert.equal(sim.productionReadiness,'CAPACITY_READY',siteId+': production readiness missing');
  assert.equal(sim.gameplayProductionEnabled,true,siteId+': gameplay extraction switch not enabled');
  assert.ok(Array.isArray(sim.transportRoute)&&sim.transportRoute.length>0,siteId+': route template missing');
  assert.equal(sim.transportRoute[0].countryIsolationKey,bound.countryId,siteId+': cross-country route leak');
  assert.equal(sim.factoryBinding?.requiresSameCountryWarehouse,true,siteId+': local factory/warehouse binding missing');
  unifiedProfileCount++;
}
assert.ok(unifiedProfileCount>=400,'the normalized authority audit must cover the canonical and supplemental physical-site population; count='+unifiedProfileCount);
const hydrated=runtime.hydrateCountry('BGD');
const indDiag=runtime.hydrateCountry('IND');
const indState=runtime.countryResourceState('IND')||{};

// The 115-site legacy gameplay overlay is loaded into real per-country site references,
// reserve state and extraction models, without rewriting the canonical 250-site files.
const expansionReport=globalThis.OmegaResourceLegacyGameplayExpansion||globalThis.Omega?.ResourceLegacyGameplayExpansion;
assert.equal(expansionReport?.status,'READY',JSON.stringify(expansionReport));
assert.equal(expansionReport?.count,115,JSON.stringify(expansionReport));
assert.equal(expansionReport?.activeAdded,102,JSON.stringify(expansionReport));
assert.equal(expansionReport?.aliasCount,13,JSON.stringify(expansionReport));
// Every supplemental site must resolve through the same live country reference API used by the Ministry UI.
const mineplayByCountry=new Map();
for(const site of mineplayScenario.records){
  const rows=mineplayByCountry.get(site.countryId)||[];
  rows.push(site);mineplayByCountry.set(site.countryId,rows);
}
for(const [countryId,expectedSites] of mineplayByCountry){
  runtime.hydrateCountry(countryId);
  const refs=runtime.countryMineSiteReferences(countryId)||[];
  const refIds=new Set(refs.map(x=>String(x.siteId||x.siteReferenceKey||x.id||'')));
  for(const site of expectedSites){
    assert.ok(refIds.has(site.siteId),countryId+': '+site.siteId+' must be available to the live country mine reference API');
  }
}
assert.ok((runtime.countryMineSiteReferences('BWA')||[]).some(x=>String(x.siteId||x.siteReferenceKey||x.id||'')==='SITE_BWA_sua_pan_salt_soda_ash_operation'),
  'Botswana ministry should be able to list its supplemental Sua Pan site');

const ausDiag=runtime.hydrateCountry('AUS');
assert.equal(ausDiag.status,'APPLIED',JSON.stringify(ausDiag));
const ausState=runtime.countryResourceState('AUS')||{};
const pilbaraSite=(ausState.mineSiteReferences||[]).find(x=>x.siteReferenceKey==='SITE_AUS_pilbara_iron_ore_range');
assert(pilbaraSite,'Pilbara legacy site must be bound to country-level site references');
assert.equal(pilbaraSite.quantitative.grade.status,'SIMULATED');
assert.equal(pilbaraSite.quantitative.purity.status,'SIMULATED');
assert.equal(pilbaraSite.quantitative.production.status,'SIMULATED');
assert.ok(pilbaraSite.simulationReserveQuantity>0);
const pilbaraExecution=(ausState.mineStates||{});
const pilbaraOccurrence=Object.keys(pilbaraExecution).find(k=>k.toLowerCase().includes('site_aus_pilbara_iron_ore_range'.toLowerCase()));
if(!pilbaraOccurrence){
  const directModel=(globalThis.OmegaResourceRealism||globalThis.Omega?.ResourceRealism)?.siteModel?.({
    ...pilbaraSite,siteId:pilbaraSite.siteId,siteReferenceKey:pilbaraSite.siteReferenceKey,
    resourceId:pilbaraSite.resourceId||pilbaraSite.resourceTypeId,
    simulationReserveQuantity:pilbaraSite.simulationReserveQuantity,
    simulationReserveUnit:pilbaraSite.simulationReserveUnit
  },null,'AUS');
  assert(pilbaraOccurrence,'Pilbara should have an initialized reserve/extraction state; diagnostic='+JSON.stringify({
    mineStateKeyCount:Object.keys(pilbaraExecution).length,
    sampleMineStateKeys:Object.keys(pilbaraExecution).slice(-8),
    siteRef:{siteId:pilbaraSite.siteId,resourceId:pilbaraSite.resourceId,resourceTypeId:pilbaraSite.resourceTypeId,
      commercialExtraction:pilbaraSite.commercialExtraction,siteReferenceKey:pilbaraSite.siteReferenceKey,
      quantity:pilbaraSite.simulationReserveQuantity,sourceAuthority:pilbaraSite.sourceAuthority,
      provenance:pilbaraSite.quantitativeProvenance},
    modelStatus:directModel?.status,modelResourceId:directModel?.resourceId,
    modelStreams:directModel?.commodityStreams?.map(x=>({resourceId:x.resourceId,reserve:x.reserve,production:x.production,quality:x.quality}))
  }));
}
assert.equal(pilbaraExecution[pilbaraOccurrence].provenance.stateAuthority,'SIMULATED');
assert.ok(pilbaraExecution[pilbaraOccurrence].recoverableQuantity>0);

// Exercise SITE -> extraction -> country warehouse -> route -> factory -> processing.
await import('../omega_resource_industrial_network_v1.js');
const industrialPipelineRuntime=globalThis.OmegaResourceIndustrialNetwork||globalThis.Omega?.ResourceIndustrialNetwork;
assert(industrialPipelineRuntime?.executeSitePipeline,'industrial site-pipeline executor must be installed');
// Explicit game-simulation resources for the four end-to-end routes. No production runtime fallback creates stock.
function provisionIndustrialTestResources(countryId){
  for(const root of [globalThis.Game?.state,globalThis.OmegaMinistryStateProvider?.getState?.()].filter(Boolean)){
    root.economy=root.economy||{};
    root.economy[countryId]=root.economy[countryId]||{productionAssets:[]};
    const econ=root.economy[countryId];
    if(!Array.isArray(econ.productionAssets))econ.productionAssets=[];
    econ.unemploymentCount=100000;
    econ.laborForce=1000000;
    econ.unemployment_rate=10;
    root.transport=root.transport||{};
    root.transport[countryId]=root.transport[countryId]||{};
    const transport=root.transport[countryId];
    transport.infrastructure=transport.infrastructure||{};
    transport.infrastructure.roads=transport.infrastructure.roads||{capacityPerDay:50000,quality:.9};
    transport.infrastructure.rail=transport.infrastructure.rail||{capacityPerDay:120000,quality:.8};
    transport.infrastructure.ports=transport.infrastructure.ports||{capacityPerDay:200000,quality:.9};
    transport.infrastructure.bridges=transport.infrastructure.bridges||{capacityPerDay:50000,quality:.8};
    transport.infrastructure.pipelines=transport.infrastructure.pipelines||{capacityPerDay:400000,quality:.8};
    transport.infrastructure.utilitySupply={electricityMWhPerDay:1000000,waterM3PerDay:1000000,
      authority:'TEST_FIXTURE',status:'AVAILABLE',simulationOnly:true,assets:[]};
  }
}
for(const cid of ['AUS','KWT','BGD','CHL'])provisionIndustrialTestResources(cid);
// Selected-country mine -> warehouse -> factory proof. Selecting a different
// country must pause this country's movements until it is selected again.
globalThis.Game.state.simulation.playerCountryId='AUS';
globalThis.Game.state.simulation.session=globalThis.Game.state.simulation.session||{};
globalThis.Game.state.simulation.session.playerCountryId='AUS';
const pilbaraPipeline=await industrialPipelineRuntime.executeSitePipeline({
  countryId:'AUS',siteId:'SITE_AUS_pilbara_iron_ore_range',resourceId:'iron_ore',quantity:100,autoCommissionFactory:true
});
assert.equal(pilbaraPipeline.status,'IN_TRANSIT',JSON.stringify(pilbaraPipeline));
assert.equal(pilbaraPipeline.countryId,'AUS');
assert.equal(pilbaraPipeline.extractionStatus,'COMMITTED');
assert.equal(pilbaraPipeline.shipmentStatus,'DISPATCHED');
assert.equal(pilbaraPipeline.shipment?.shipmentType,'MINE_TO_WAREHOUSE');
assert.ok(Number.isFinite(pilbaraPipeline.route?.totalDistanceKm)&&pilbaraPipeline.route.totalDistanceKm>0);
assert.equal(pilbaraPipeline.route?.crossBorderRequired,false);
const ausAfterExtraction=runtime.countryResourceState('AUS')||{};
const pipelineOccurrence=pilbaraPipeline.occurrenceKey;
assert.equal(pipelineOccurrence,pilbaraOccurrence);
const pilbaraBatch=(ausAfterExtraction.batches||[]).find(b=>b.occurrenceKey===pipelineOccurrence);
assert(pilbaraBatch,'site pipeline extraction must create an auditable raw batch');
assert.equal(pilbaraBatch.countryId,'AUS');
assert.equal(pilbaraBatch.sourceCountryId,'AUS');
assert.equal(pilbaraBatch.originCountryId,'AUS');
assert.equal(pilbaraBatch.ownerCountryCode,'AUS');
assert.equal(pilbaraBatch.warehouseId,null,'batch remains at the mine until first-leg receipt');
assert.ok(Number(pilbaraBatch.quantity)>0);
assert.equal(pilbaraBatch.stateAuthority,'SIMULATED');
assert.equal(ausAfterExtraction.warehouse.countryId,'AUS');
const pilbaraMineShipment=pilbaraPipeline.shipment;
const pausedPlayer=globalThis.Game.state.simulation.playerCountryId;
globalThis.Game.state.simulation.playerCountryId=null;
globalThis.Game.state.simulation.session.playerCountryId=null;
const pausedAUS=industrialPipelineRuntime.advanceShipments('AUS');
assert.equal(pausedAUS.status,'SKIPPED','a country must not move cargo while it is not selected');
assert.equal(ausAfterExtraction.industrialNetwork.shipments.find(x=>x.shipmentId===pilbaraMineShipment.shipmentId)?.status,'IN_TRANSIT');
globalThis.Game.state.simulation.playerCountryId=pausedPlayer;
globalThis.Game.state.simulation.session.playerCountryId='AUS';
advanceToGameTurn(globalThis.Game.state,Number(pilbaraMineShipment.etaTurn));
const pilbaraMineArrival=industrialPipelineRuntime.advanceShipments('AUS');
assert.ok(pilbaraMineArrival.mineDelivered>=1,JSON.stringify(pilbaraMineArrival));
const ausAfterMineArrival=runtime.countryResourceState('AUS')||{};
const pilbaraWarehouseReceipt=ausAfterMineArrival.warehouse.receipts.find(x=>String(x.receiptId)==='MINE-WH-REC:'+String(pilbaraMineShipment.shipmentId));
assert.equal(pilbaraWarehouseReceipt?.status,'RECEIVED');
const pilbaraFactoryShipment=(ausAfterMineArrival.industrialNetwork?.shipments||[]).find(x=>
  String(x.batchId)===String(pilbaraPipeline.batchId)&&x.shipmentType==='RAW_TO_FACTORY'&&x.status==='IN_TRANSIT');
assert.ok(pilbaraFactoryShipment,'the warehouse receipt must trigger the separate warehouse-to-factory leg; shipments='+
  JSON.stringify((ausAfterMineArrival.industrialNetwork?.shipments||[]).filter(x=>String(x.batchId)===String(pilbaraPipeline.batchId)))+
  '; flow='+JSON.stringify((ausAfterMineArrival.industrialNetwork?.siteFlowLedger||[]).find(x=>String(x.batchId)===String(pilbaraPipeline.batchId)))+
  '; routeProfile='+JSON.stringify(industrialPipelineRuntime.loadSiteLogisticsRoutes ? await industrialPipelineRuntime.loadSiteLogisticsRoutes('AUS') : null));
const factoryEta=Number(pilbaraFactoryShipment.etaTurn);
advanceToGameTurn(globalThis.Game.state,factoryEta);
const delivery=industrialPipelineRuntime.advanceShipments('AUS');
assert.equal(delivery.status,'ADVANCED',JSON.stringify(delivery));
assert.ok(delivery.delivered>=1,JSON.stringify(delivery));
const pilbaraDelivered=delivery.shipments.find(x=>x.shipmentId===pilbaraFactoryShipment.shipmentId);
assert.ok(pilbaraDelivered,"the selected country's second-leg shipment must reach the factory");
assert.equal(pilbaraDelivered.status,'DELIVERED');
assert.equal(pilbaraDelivered.processingStatus,'IN_PROGRESS',JSON.stringify(pilbaraDelivered.processing));
const ausAfterDelivery=runtime.countryResourceState('AUS')||{};
const factoryRuntime=globalThis.OmegaMinistryStateProvider?.getState?.()?.economy?.AUS?.productionAssets||globalThis.Game.state.economy?.AUS?.productionAssets||[];
const pilbaraFactory=factoryRuntime.find(x=>String(x.id||x.assetId||x.projectId)===pilbaraPipeline.factoryId);
assert.ok(pilbaraFactory,'simulated factory must remain country-owned and findable');
const pilbaraCycle=ausAfterDelivery.industrialNetwork?.factoryProductionCycles?.[String(pilbaraPipeline.factoryId)];
assert.ok(pilbaraCycle&&pilbaraCycle.status==='IN_PROGRESS'&&pilbaraCycle.finishDate,
  'mine-to-factory delivery must start an auditable calendar-based production cycle');
assert.equal((ausAfterDelivery.batches||[]).some(x=>x.stage==='FINISHED'&&x.sourceBatchIds?.includes(pilbaraBatch.batchId)),false,
  'finished-goods batches must not appear on the delivery tick');
globalThis.Game.state.simulation.turn=Math.max(Number(globalThis.Game.state.simulation.turn)||0,Number(pilbaraCycle.finishTurn)||0);
globalThis.Game.state.simulation.date=pilbaraCycle.finishDate;
const pilbaraCompletion=await industrialPipelineRuntime.processPendingFactoryInputs('AUS');
assert.equal(pilbaraCompletion.completedCount,1,JSON.stringify(pilbaraCompletion));
const ausAfterProcessing=runtime.countryResourceState('AUS')||{};
const completedPilbaraDelivery=(ausAfterProcessing.industrialNetwork?.deliveries||[])
  .find(x=>String(x.shipmentId)===String(pilbaraFactoryShipment.shipmentId));
assert.equal(completedPilbaraDelivery?.processingStatus,'PROCESSED',
  'delivery ledger must be reconciled only after the scheduled cycle commits');
const gevraRef=(indState.mineSiteReferences||[]).find(x=>x.siteReferenceKey==='SITE_IND_gevra_oc_mine');
const kwtDiag=runtime.hydrateCountry('KWT');const kwtState=runtime.countryResourceState('KWT')||{};const kwtRef=(kwtState.mineSiteReferences||[]).find(x=>x.siteReferenceKey==='SITE_KWT_greater_burgan_oilfield');const kwtRuntimeModel=globalThis.Omega?.ResourceRealism?.siteModel?.(kwtRef,engine.countryProfiles?.KWT,'KWT');console.log('ENDOWMENT_KWT_MODEL '+JSON.stringify({hydrate:kwtDiag.status,ref:kwtRef&&{siteReferenceKey:kwtRef.siteReferenceKey,resourceId:kwtRef.resourceId,commercialExtraction:kwtRef.commercialExtraction,simulationReserveQuantity:kwtRef.simulationReserveQuantity},model:kwtRuntimeModel,controller:Object.values(kwtState.mineSiteControllers||{}).find(x=>x.siteReferenceKey==='SITE_KWT_greater_burgan_oilfield')}));
// Regression: nullable catalog metrics must stay missing, not be coerced to numeric zero.
// A commercial scenario site with positive reserves must then use the realism model's
// explicit simulation fallback rate instead of being silently blocked from extraction.
if(kwtRef?.quantitative?.production?.rate==null){
  assert.equal(kwtRef.productionRate,null,'missing production rate must remain null in the authoritative site reference');
  assert.ok(Number(kwtRuntimeModel?.commodityStreams?.[0]?.production?.activeRate)>0,
    'missing production metrics must enable a positive simulated fallback rate for eligible commercial sites');
}
assert.equal(hydrated.status,'APPLIED', JSON.stringify(hydrated));

const before=runtime.countryResourceState('BGD');
assert(before);
assert(Array.isArray(before.mines));
assert(before.mines.length>=4);
assert((before.reserves.natural_gas||0)>0);
assert((before.endowment.natural_gas||0)>0);
assert(before.resourceAuthority);
assert.equal(String(before.resourceAuthority.mineSource).includes('RESOURCE_JSON.runtime_deposits'),true);
assert.equal(before.resourceAuthority.dataLoadReport.authority,'RESOURCE_JSON');
assert.equal(before.resourceAuthority.fullEffortPolicy,'MODEL_DRIVEN');
assert.ok(before.mines.every(x=>x.resourceAsset&&x.resourceAsset.schemaVersion==='1.0.0'));
const unifiedMineKeys=Object.keys(before.mines[0]?.resourceAsset||{}).sort();
assert.ok(before.mines.every(x=>Object.keys(x.resourceAsset||{}).sort().join('|')===unifiedMineKeys.join('|')));
assert.equal(before.mines[0].resourceAsset.countryId,'BGD');
assert(before.mines[0].resourceAsset.warehouse.id==='WH-BGD-RAW');

const gasMine=before.mines.find(x=>x.depositName==='Titas Gas Field Reservoir');
assert(gasMine);
assert.equal(gasMine.resourceId,'natural_gas');
assert.equal(gasMine.purity,null);
assert.ok(Math.abs(gasMine.qualityState.normalized.concentrationPercent-96.2)<1e-9);
assert.equal(gasMine.qualityState.concentrationStatus,'OBSERVED');

const extraction=await runtime.extractCountry('BGD',[gasMine.occurrenceKey]);
assert.equal(extraction.status,'APPLIED');
const after=runtime.countryResourceState('BGD');
const output=after.mineOutputs[gasMine.occurrenceKey];
assert(output);
assert.ok(output.effortUtilization>0&&output.effortUtilization<=1);
assert.equal(output.simulationGenerated,false);
assert((after.production.natural_gas||0)>0);
assert((after.inventory.natural_gas||0)>0);
assert((after.reserves.natural_gas||0)<(before.reserves.natural_gas||0));
assert(after.extractionLedger.some(x=>x.extractionId));
assert(after.mineStates[gasMine.occurrenceKey]);
assert(Array.isArray(after.batches));
assert(after.batches.some(x=>x.batchId===output.batchId));
const batch=after.batches.find(x=>x.batchId===output.batchId);
assert(batch);
assert(batch.quantity>0);
assert(batch.remainingQuantity===batch.quantity);
assert.equal(batch.resourceId,'natural_gas');
assert.equal(batch.purity,null);
assert.ok(Math.abs(batch.qualityState.normalized.concentrationPercent-96.2)<1e-9);
assert.equal(batch.qualityState.concentrationStatus,'OBSERVED');
assert.equal(batch.warehouseId,'WH-BGD-RAW');
assert(after.warehouse);
assert(after.warehouse.storedBatchIds.includes(batch.batchId));
assert((after.warehouse.availableByResource.natural_gas||0)>=batch.quantity);
assert(after.warehouse.receipts.some(x=>x.batchId===batch.batchId&&x.status==='RECEIVED'));
assert(after.mineProductionLedger.some(x=>x.batchId===batch.batchId&&x.mineId===gasMine.occurrenceKey));
assert(seen.some(x=>x&&x.payload&&x.payload.batch&&x.payload.batch.batchId===batch.batchId));

const preGlobal=runtime.diagnostics();
const expectedResourceCountries=Object.keys(engine.countryProfiles||{});
assert.equal(preGlobal.countryCount,expectedResourceCountries.length);
assert.equal(preGlobal.mineSiteReferenceCount,561,'58 additional unique mineplay sites must hydrate into the authoritative endowment runtime');
assert.equal(preGlobal.mineSiteControllerCount,561,'each hydrated mineplay site must receive an executable site controller');
const extractionPromiseA=runtime.extractAll();
const extractionPromiseB=runtime.extractAll();
assert.equal(extractionPromiseA,extractionPromiseB,'concurrent turn listeners must share one in-flight world extraction');
const globalExtraction=await extractionPromiseA;
assert.equal(globalExtraction.status,'COMPLETED');
assert.equal(globalExtraction.results.length,expectedResourceCountries.length);
const duplicateGlobalExtraction=await runtime.extractAll();
assert.equal(duplicateGlobalExtraction.status,'ALREADY_EXTRACTED','a completed same-turn extraction must remain idempotent');

const worldState=globalThis.Game.state.resource;
const hydratedAssetRows=Object.values(worldState).reduce((sum,row)=>sum+(Array.isArray(row?.mines)?row.mines.length:0),0);
const structuredMineRows=Object.values(worldState).reduce((sum,row)=>sum+(Array.isArray(row?.mines)?row.mines.filter(x=>!x?.simulationGenerated).length:0),0);
const siteReferenceRows=Object.values(worldState).reduce((sum,row)=>sum+(Array.isArray(row?.mineSiteReferences)?row.mineSiteReferences.length:0),0);
const siteControllerRows=Object.values(worldState).reduce((sum,row)=>sum+(row?.mineSiteControllers&&typeof row.mineSiteControllers==='object'?Object.keys(row.mineSiteControllers).length:0),0);
const allMineOutputs=Object.values(worldState).flatMap(row=>Object.values(row?.mineOutputs&&typeof row.mineOutputs==='object'?row.mineOutputs:{}));
const profileMineOutputs=allMineOutputs.filter(x=>x?.assetType==='MINE_SITE');
const siteLinkedExecutionOutputs=allMineOutputs.filter(x=>x?.siteReferenceKey&&Number(x?.producedQuantity)>0);
const simulatedMineOutputs=profileMineOutputs.filter(x=>x?.simulationGenerated===true);
const simulatedFieldOutputs=allMineOutputs.filter(x=>x?.simulationGenerated===true&&['OIL_FIELD','GAS_FIELD'].includes(x?.assetType));
assert.equal(siteReferenceRows,561,'site reference rows include all 58 new unique mineplay sites');
assert.equal(siteControllerRows,561,'site controllers include all 58 new unique mineplay sites');

// Every new Part 6 mine must use the same authoritative runtime identity and extraction path.
const part6Data=JSON.parse(fs.readFileSync(new URL('../resource_site_legacy_gameplay_expansion_part_6_v1.json',import.meta.url),'utf8'));
assert.equal(part6Data.records.length,50,'Part 6 source pack must retain all 50 records including the explicit alias');
const part6AliasRows=part6Data.records.filter(site=>site?.runtime?.aliasOfSiteId||site?.map?.markerEligible===false);
assert.equal(part6AliasRows.length,3,'duplicate physical sites must remain non-executable aliases');
const voiseyAlias=part6AliasRows.find(site=>site.siteId==='SITE_CAN_voiseys_bay_nickel_mine');
const boulbyAlias=part6AliasRows.find(site=>site.siteId==='SITE_GBR_boulby_mine');
const kirunaAlias=part6AliasRows.find(site=>site.siteId==='SITE_SWE_kiruna_iron_ore_mine');
assert.equal(voiseyAlias?.runtime?.aliasOfSiteId,'SITE_CAN_voisey_s_bay_nickel_mine');
assert.equal(boulbyAlias?.runtime?.aliasOfSiteId,'SITE_GBR_boulby_potash_mine');
assert.equal(kirunaAlias?.runtime?.aliasOfSiteId,'SITE_SWE_kiruna_iron_mine');
assert.equal(part6AliasRows.every(site=>site.operation?.commercialExtraction===false&&site.map?.markerEligible===false),true);
function expectedRawWarehouseForBatch(countryRow,countryId,batchId){
  const network=countryRow?.industrialNetwork||{};
  const flow=(network.siteFlowLedger||[]).find(row=>String(row.batchId||'')===String(batchId||''))||{};
  // Only the timed mine-logistics path uses batch-level mixed-location semantics.
  // Legacy raw-to-factory transfers retain their established warehouse location until receipt.
  const mineFlowUsesLogistics=!!(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true);
  const activeMineHaul=mineFlowUsesLogistics&&(network.shipments||[]).some(shipment=>
    String(shipment.batchId||'')===String(batchId||'')&&
    String(shipment.shipmentType||'')==='MINE_TO_WAREHOUSE'&&
    ['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH'].includes(String(shipment.status||'')));
  const activeDownstreamHaul=mineFlowUsesLogistics&&(network.shipments||[]).some(shipment=>
    String(shipment.batchId||'')===String(batchId||'')&&
    String(shipment.shipmentType||'')==='RAW_TO_FACTORY'&&
    ['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH'].includes(String(shipment.status||'')));
  const cargoHeldAtMine=flow.mineLogisticsStockDebited===true&&Number(flow.mineHeldQuantity||0)>1e-6;
  return activeMineHaul||activeDownstreamHaul||cargoHeldAtMine?null:'WH-'+countryId+'-RAW';
}
const part6PhysicalSites=part6Data.records.filter(site=>!site?.runtime?.aliasOfSiteId&&site?.map?.markerEligible!==false);
assert.equal(part6PhysicalSites.length,47,'only 47 unique physical sites should be executable after alias exclusions');
const part6SiteIds=new Set(part6PhysicalSites.map(site=>site.siteId));
const part6PositiveOutputs=new Set(siteLinkedExecutionOutputs.map(output=>output.siteReferenceKey).filter(siteId=>part6SiteIds.has(siteId)));
assert.equal(part6PositiveOutputs.size,47,'each executable Part 6 site must create positive site-linked extraction output');
for(const alias of part6AliasRows){
 const aliasCountryState=worldState[alias.countryId]||{};
 assert.equal((aliasCountryState.mineSiteReferences||[]).some(ref=>ref.siteReferenceKey===alias.siteId),false,alias.siteId+': alias must not create its own executable site reference');
 assert.equal(Object.values(aliasCountryState.mineOutputs||{}).some(output=>output.siteReferenceKey===alias.siteId),false,alias.siteId+': alias must not produce mine output');
}
for(const site of part6PhysicalSites){
  const countryRow=worldState[site.countryId];
  assert(countryRow,site.siteId+': owning country runtime state missing');
  const ref=(countryRow.mineSiteReferences||[]).find(item=>item.siteReferenceKey===site.siteId);
  assert(ref,site.siteId+': authoritative site reference missing');
  assert.equal(ref.countryId,site.countryId,site.siteId+': country identity changed');
  assert.equal(ref.resourceId,site.resourceId,site.siteId+': resource identity changed');
  assert.equal(ref.commercialExtraction,true,site.siteId+': eligible simulation mine must be extractable');
  const q=ref.quantitative||{};
  for(const metric of ['reserve','production','grade','recovery','throughput','purity','capacity']){
    assert.equal(q[metric]?.status,'SIMULATED',site.siteId+': '+metric+' must retain simulated authority');
  }
  assert.ok(Number(q.reserve?.quantity)>0,site.siteId+': positive simulated reserve required');
  assert.ok(Number(q.production?.rate)>0&&Number(q.production?.annual)>0,site.siteId+': production rate/annual output required');
  assert.ok(Number(q.grade?.value)>0,site.siteId+': grade required');
  assert.ok(Number(q.purity?.value)>0&&Number(q.purity?.value)<=100,site.siteId+': purity range required');
  assert.ok(Number(q.recovery?.value)>0&&Number(q.recovery?.value)<=100,site.siteId+': recovery range required');
  assert.ok(Number(q.throughput?.value)>0,site.siteId+': throughput required');
  assert.ok(Number(q.capacity?.minimum)>0&&Number(q.capacity.minimum)<=Number(q.capacity.nominal),site.siteId+': minimum/nominal capacity ordering');
  assert.ok(Number(q.capacity?.nominal)<=Number(q.capacity?.maximum),site.siteId+': nominal/maximum capacity ordering');
  const controller=countryRow.mineSiteControllers?.[site.siteId];
  assert.equal(controller?.extractionExecutable,true,site.siteId+': controller must link to an executable occurrence');
  assert.ok(controller.linkedOccurrenceKeys?.length,site.siteId+': occurrence link missing');
  const output=Object.values(countryRow.mineOutputs||{}).find(item=>item.siteReferenceKey===site.siteId&&Number(item.producedQuantity)>0);
  assert(output,site.siteId+': positive output record missing');
  assert(output.batchId,site.siteId+': output batch missing');
  const batch=(countryRow.batches||[]).find(item=>item.batchId===output.batchId);
  assert(batch,site.siteId+': extraction batch missing');
  assert.equal(batch.countryId,site.countryId,site.siteId+': batch crossed country boundary');
  assert.equal(batch.warehouseId,expectedRawWarehouseForBatch(countryRow,site.countryId,batch.batchId),
    site.siteId+': batch location must match the authoritative mine/warehouse/factory shipment stage');
  const lot=countryRow.inventoryLots?.[output.batchId];
  assert(lot,site.siteId+': warehouse inventory lot missing');
  assert.equal(lot.countryId,site.countryId,site.siteId+': inventory lot country mismatch');
  assert.equal(lot.warehouseId,expectedRawWarehouseForBatch(countryRow,site.countryId,output.batchId),
    site.siteId+': inventory lot location must match its authoritative batch location');
  assert((countryRow.mineProductionLedger||[]).some(item=>item.batchId===batch.batchId&&item.mineId===output.occurrenceKey),
    site.siteId+': site-specific production ledger missing');
}
assert.ok(structuredMineRows>=engine.deposits.length,'structured mine rows must include canonical runtime deposits plus profile-derived structured sites');
const unifiedReferences=[];
let siteReferenceHoleCount=0;
for(const row of Object.values(worldState)){
  const refs=row?.mineSiteReferences;
  if(!Array.isArray(refs))continue;
  siteReferenceHoleCount+=refs.length-Object.keys(refs).length;
  for(let i=0;i<refs.length;i++)if(refs[i]!==undefined)unifiedReferences.push(refs[i]);
}
assert.equal(siteReferenceHoleCount,0,'site reference arrays must be dense');
assert.equal(unifiedReferences.length,siteReferenceRows);
assert.ok(unifiedReferences.every(x=>x.resourceAsset&&x.resourceAsset.schemaVersion==='1.0.0'));
assert.ok(unifiedReferences.every(x=>x.resourceAsset.assetId===x.siteReferenceKey));
assert.deepEqual(Object.keys(unifiedReferences[0]?.resourceAsset||{}).sort(),unifiedMineKeys);
const expandedReferenceRows=[1,2,3,4].flatMap(part=>{
  const data=JSON.parse(fs.readFileSync(new URL('../resource_site_reference_expanded_part_0'+part+'.json',import.meta.url),'utf8'));
  return Array.isArray(data.sites)?data.sites:[];
});
const expandedReferenceById=new Map(expandedReferenceRows.filter(site=>site?.siteId).map(site=>[String(site.siteId),site]));
const expandedSiteStatusById=new Map();
for(const site of expandedReferenceRows){
  const status=String(site?.operation?.status||site?.operation?.operationalStatus||
    site?.currentStatus||site?.sourceSiteRecord?.status||site?.status||'').trim().toUpperCase();
  if(site?.siteId&&status)expandedSiteStatusById.set(String(site.siteId),status);
}
const explicitlyNonOperationalStatus=status=>{
  const normalized=String(status||'').toUpperCase().replace(/[^A-Z0-9]+/g,'_');
  return /(^|_)(INACTIVE|NOT_ACTIVE|HISTORICAL|HISTORICALLY|CARE_AND_MAINTENANCE|SUSPEND|SUSPENDED|BLOCKED|CLOSED|ABANDON|ABANDONED|DEPLETED|DEVELOPMENT|RESTARTING|CESSATION_OF_PRODUCTION|DISRUPTED|NOT_APPLICABLE|NO_CURRENT_CONCESSION|PERMIT_PROCESSING|RESOURCE_IDENTITY_UNVERIFIED|DISPUTED_OPERATION|RESTRICTED)(_|$)/.test(normalized);
};
// Reserve authority says whether a site is commercially categorized, not whether it is
// operational this turn. Explicit negative lifecycle evidence must beat that broader flag.
const allCommercialBaselineSiteIds=(globalThis.OmegaResourceSiteReserveSimulationData?.records||[])
  .filter(x=>x.commercialExtraction===true).map(x=>String(x.siteId));
const inactiveCommercialBaselineSiteIds=allCommercialBaselineSiteIds
  .filter(siteId=>explicitlyNonOperationalStatus(expandedSiteStatusById.get(siteId)));
const baseCommercialCatalogIds=allCommercialBaselineSiteIds
  .filter(siteId=>!explicitlyNonOperationalStatus(expandedSiteStatusById.get(siteId)));
const legacyExpansionRows=[1,2,3,4,5,6].flatMap(part=>{
  const data=JSON.parse(fs.readFileSync(new URL('../resource_site_legacy_gameplay_expansion_part_'+part+'_v1.json',import.meta.url),'utf8'));
  return Array.isArray(data.records)?data.records:[];
});
const legacyCanonicalAliasIds=new Set([
  'SITE_AUS_olympic_dam_uranium_copper','SITE_BRA_carajas_iron_ore_mine_legacy2',
  'SITE_CHL_escondida_copper_mine_legacy2','SITE_IDN_grasberg_copper_gold_mine',
  'SITE_COD_tenke_fungurume_copper_cobalt_complex','SITE_COD_kibali_gold_mine_complex','SITE_CAN_voiseys_bay_nickel_mine','SITE_GBR_boulby_mine','SITE_SWE_kiruna_iron_ore_mine'
]);
const expandedCommercialCatalogIds=legacyExpansionRows
  .filter(site=>site?.operation?.commercialExtraction===true&&site?.map?.markerEligible!==false&&
    !site?.runtime?.aliasOfSiteId&&!legacyCanonicalAliasIds.has(String(site?.siteId||'')))
  .map(site=>String(site.siteId));
const mineplayCommercialCatalogIds=mineplayScenario.records
  .filter(site=>site?.operation?.commercialExtraction===true&&site?.map?.markerEligible!==false)
  .map(site=>String(site.siteId));
const commercialCatalogIds=[...new Set([...baseCommercialCatalogIds,...expandedCommercialCatalogIds,...mineplayCommercialCatalogIds])];
const canonicalSiteIds=new Set((globalThis.OmegaResourceSiteCanonicalCatalogData?.sites||[]).map(x=>x.siteId).filter(Boolean));
const executedProfileSiteIds=new Set(siteLinkedExecutionOutputs.map(x=>x.siteReferenceKey).filter(x=>canonicalSiteIds.has(x)));
const missingCommercialSiteIds=commercialCatalogIds.filter(siteId=>!executedProfileSiteIds.has(siteId));
assert.deepEqual(missingCommercialSiteIds,[],
  'all explicitly operational commercial baseline and physical expansion site identities must have positive linked extraction output; missing='+missingCommercialSiteIds.join(', '));
assert.equal(executedProfileSiteIds.size,commercialCatalogIds.length,
  'positive-output count must match the deduplicated set of sites eligible to extract this turn');

// Commercial classification alone must never force a suspended, development, disputed,
// historically inactive, or otherwise explicitly non-operational deposit to produce stock.
// Every such site still needs its own country controller and a traceable blocked output.
for(const siteId of inactiveCommercialBaselineSiteIds){
  const site=expandedReferenceById.get(siteId);
  assert(site,siteId+': explicit non-operational status source record missing');
  const countryId=String(site.countryId||site.identity?.countryIso3||'').toUpperCase();
  const countryRow=worldState[countryId];
  assert(countryRow,siteId+': owning country runtime state missing for blocked site');
  const controller=countryRow.mineSiteControllers?.[siteId];
  assert(controller,siteId+': non-operational site controller missing');
  assert(controller.linkedOccurrenceKeys?.length,siteId+': blocked site must retain its exact occurrence link');
  const blockedOutput=controller.linkedOccurrenceKeys
    .map(key=>countryRow.mineOutputs?.[key])
    .find(output=>String(output?.blockReason||'').toUpperCase()==='MINE_NOT_OPERATIONAL');
  assert(blockedOutput,siteId+': status '+expandedSiteStatusById.get(siteId)+' must produce an explicit MINE_NOT_OPERATIONAL diagnostic, not positive output');
  assert.equal(Number(blockedOutput.producedQuantity)||0,0,siteId+': non-operational deposit must not create inventory');
}
assert(simulatedFieldOutputs.length>0,'expected hydrocarbon field execution assets');
assert(siteLinkedExecutionOutputs.every(x=>(x?.producedQuantity||0)>0&&x?.effortUtilization>0&&x?.effortUtilization<=1),'some canonical site-linked output did not execute with valid utilization');
assert(simulatedFieldOutputs.every(x=>(x?.producedQuantity||0)>0&&x?.effortUtilization>0&&x?.effortUtilization<=1),'some hydrocarbon field did not execute with modeled utilization');

const controllerCountrySets=new Set();
for(const [countryId,row] of Object.entries(worldState)){
  if(!row)continue;
  for(const [siteKey,controller] of Object.entries(row.mineSiteControllers||{})){
    assert.equal(controller.countryId,countryId);
    assert.equal(controller.controllerStatus,'RUNNING');
    const reserveRecord=(globalThis.OmegaResourceSiteReserveSimulationData?.records||[]).find(x=>x.siteId===siteKey);
    const commercial=controller.rawSiteReference?.commercialExtraction===true || reserveRecord?.commercialExtraction===true;
    const rawSite=controller.rawSiteReference||{};
    const lifecycleStatus=String(rawSite.operation?.status||rawSite.operation?.operationalStatus||
      rawSite.sourceSiteRecord?.status||rawSite.status||expandedSiteStatusById.get(siteKey)||'').toUpperCase();
    const explicitlyNonOperational=commercial&&explicitlyNonOperationalStatus(lifecycleStatus);
    if(commercial&&explicitlyNonOperational){
      assert(Array.isArray(controller.linkedOccurrenceKeys)&&controller.linkedOccurrenceKeys.length>=1,
        countryId+' non-operational site must retain its occurrence link '+siteKey);
      const blockedOutput=controller.linkedOccurrenceKeys
        .map(key=>row.mineOutputs?.[key])
        .find(output=>String(output?.blockReason||'').toUpperCase()==='MINE_NOT_OPERATIONAL');
      assert(blockedOutput,countryId+' site status '+lifecycleStatus+' must be explicitly blocked '+siteKey);
      assert.equal(Number(blockedOutput.producedQuantity)||0,0,countryId+' non-operational site must not produce '+siteKey);
      assert.equal(blockedOutput.batchId,undefined,countryId+' non-operational site must not create an extraction batch '+siteKey);
      const blockedPath=row.minePaths?.[siteKey];
      assert(blockedPath,countryId+' non-operational site path missing '+siteKey);
      assert.equal(blockedPath.status,'BLOCKED',countryId+' non-operational site path must be blocked '+siteKey);
      assert.equal(blockedPath.blockReason,'MINE_NOT_OPERATIONAL',countryId+' site path must retain the lifecycle reason '+siteKey);
    }else if(commercial){
      assert.equal(controller.extractionExecutable,true,countryId+' operational commercial controller not executable '+siteKey);
      assert.equal(controller.extractionPathStatus,'EXECUTABLE_OCCURRENCE_ATTACHED');
      assert(Array.isArray(controller.linkedOccurrenceKeys)&&controller.linkedOccurrenceKeys.length>=1);
      const occurrenceKey=controller.linkedOccurrenceKeys[0];
      const output=row.mineOutputs?.[occurrenceKey];
      assert(output,countryId+' missing site output '+siteKey);
      assert.equal(output.siteReferenceKey,siteKey);
      assert.ok(['MINE_SITE','STRUCTURED_MINE'].includes(output.assetType),countryId+' unexpected site output asset type '+siteKey);
      assert.ok(Number(output.producedQuantity)>0,countryId+' operational commercial site produced no positive quantity '+siteKey);
      assert(output.batchId,countryId+' missing site batch '+siteKey);
      assert.ok(output.effortUtilization>0&&output.effortUtilization<=1);
      const lot=row.inventoryLots?.[output.batchId];
      assert(lot,countryId+' missing site inventory lot '+siteKey);
      assert.equal(lot.countryId,countryId);
      assert.equal(lot.warehouseId,expectedRawWarehouseForBatch(row,countryId,output.batchId));
      assert(row.mineProductionLedger.some(x=>x.batchId===output.batchId&&x.mineId===occurrenceKey),countryId+' missing site production ledger '+siteKey);
      controllerCountrySets.add(countryId);
    }else{
      assert.equal(controller.extractionExecutable,false,countryId+' non-commercial controller unexpectedly executable '+siteKey);
      assert.equal(controller.extractionPathStatus,'BLOCKED_MISSING_QUANTITATIVE_DATA');
      assert.deepEqual(controller.linkedOccurrenceKeys,[]);
    }
  }
}
assert.equal(executedProfileSiteIds.size,commercialCatalogIds.length);



for(const [countryId,row] of Object.entries(worldState)){
  if(!row||!Array.isArray(row.mines))continue;
  for(const mine of row.mines){
    const output=row.mineOutputs?.[mine.occurrenceKey];
    assert.ok(output, countryId+' missing mine evaluation '+mine.occurrenceKey);
    if(output.batchId){
      const mineBatch=row.batches.find(x=>x.batchId===output.batchId);
      assert.ok(mineBatch, countryId+' missing batch '+output.batchId);
      assert.equal(mineBatch.countryId,countryId);
      assert.equal(mineBatch.sourceCountryId,countryId);
      assert.equal(mineBatch.ownerCountryCode,countryId);
      assert.equal(mineBatch.destinationCountryId,countryId);
      assert.equal(mineBatch.warehouseId,expectedRawWarehouseForBatch(row,countryId,mineBatch.batchId));
    }
  }
}



// REAL ENDOWMENT -> INDUSTRIAL NETWORK END-TO-END REGRESSION
// This deliberately uses the real ResourceMinistryEngine + Endowment Runtime above.
// The industrial network is not allowed to manufacture a fake extraction batch in this fixture.
globalThis.OmegaResourceIndustrialCatalogData=JSON.parse(
  fs.readFileSync(new URL('../resource_industrial_catalog_v1.json',import.meta.url),'utf8')
);
// Make the manifest deterministic in this offline integration fixture. Route shards are still
// fetched through the same local-file fetch adapter used by the runtime.
globalThis.OmegaResourceSiteLogisticsRoutesManifestData=JSON.parse(
  fs.readFileSync(new URL('../resource_site_logistics_routes_v1.json',import.meta.url),'utf8')
);
globalThis.Omega=globalThis.Omega||{};
globalThis.Omega.ResourceSiteLogisticsRoutesManifestData=globalThis.OmegaResourceSiteLogisticsRoutesManifestData;
await import('../omega_resource_industrial_network_v1.js');
const industrial=globalThis.Omega?.ResourceIndustrialNetwork||globalThis.OmegaResourceIndustrialNetwork;
assert.ok(industrial?.executeSitePipeline,'industrial runtime must export the individual site pipeline');
assert.equal((await industrial.loadCatalog()).status,'READY');

const realPipelineSiteId='SITE_KWT_greater_burgan_oilfield';
const masterRows=globalThis.OmegaResourceSiteMasterResearchData?.sites||[];
const realPipelineSite=masterRows.find(s=>String(s?.siteId||'')===realPipelineSiteId);
assert.ok(realPipelineSite,'real Greater Burgan record must exist in the authoritative 250-site master registry');
const realPipelineResourceId=String(realPipelineSite?.real?.resourceId||
  realPipelineSite?.sourceSiteRecord?.resourceId||
  realPipelineSite?.sourceSiteRecord?.resourceTypeId||
  realPipelineSite?.identity?.resourceTypeId||'').trim().toLowerCase();
assert.equal(realPipelineResourceId,'crude_oil',"selected site commodity identity must be retained");

globalThis.Game.state.transport=globalThis.Game.state.transport||{};
globalThis.Game.state.transport.KWT=globalThis.Game.state.transport.KWT||{
  infrastructure:{
    roads:{capacityPerDay:50000,quality:0.9},
    rail:{capacityPerDay:120000,quality:0.8},
    ports:{capacityPerDay:200000,quality:0.9},
    bridges:{capacityPerDay:50000,quality:0.8},
    pipelines:{capacityPerDay:400000,quality:0.8}
  }
};
globalThis.Game.state.simulation.playerCountryId='KWT';
globalThis.Game.state.simulation.session=globalThis.Game.state.simulation.session||{};
globalThis.Game.state.simulation.session.playerCountryId='KWT';
globalThis.Game.state.simulation.turn=2;
const kwtWarehouseBeforeMine=Number(runtime.countryResourceState('KWT')?.warehouse?.availableByResource?.[realPipelineResourceId]||0);
const kwtInventoryBeforeMine=Number(runtime.countryResourceState('KWT')?.inventory?.[realPipelineResourceId]||0);
const realPipeline=await industrial.executeSitePipeline({
  countryId:'KWT',siteId:realPipelineSiteId,resourceId:realPipelineResourceId,
  autoCommissionFactory:true,transportMode:'rail'
});
assert.equal(realPipeline.status,'IN_TRANSIT',
  'real Endowment extraction must commit and dispatch a site-specific mine haul: '+JSON.stringify({
    status:realPipeline.status,reason:realPipeline.reason,countryId:realPipeline.countryId,siteId:realPipeline.siteId,
    resourceId:realPipeline.resourceId,extractionStatus:realPipeline.extractionStatus,
    shipmentStatus:realPipeline.shipmentStatus,detail:realPipeline.detail
  }));
assert.equal(realPipeline.extractionStatus,'COMMITTED');
assert.equal(realPipeline.shipment?.shipmentType,'MINE_TO_WAREHOUSE');
assert.ok(realPipeline.batchId,'real extraction must return its own batch ID');
assert.ok(realPipeline.occurrenceKey,'pipeline must retain the controller-linked occurrence key');
assert.ok(realPipeline.shipmentId,'pipeline must persist a mine shipment ID');
assert.ok(realPipeline.factoryId,'shipment must target a concrete country-scoped factory asset');
assert.ok((globalThis.Game.state.economy?.KWT?.productionAssets||[]).some(x=>String(x?.id||x?.assetId||x?.projectId)===realPipeline.factoryId),
  'auto-commissioned processing factory must persist in the Kuwait economy state');
const realSourceAfterMineDispatch=runtime.countryResourceState('KWT')||{};
const realSourceBatch=(realSourceAfterMineDispatch.batches||[]).find(x=>String(x.batchId)===String(realPipeline.batchId));
assert.ok(realSourceBatch,'mine haul must retain the authoritative extraction batch');
assert.equal(realSourceBatch.warehouseId,null,'source batch must stay at the mine while the first leg is in transit');
assert.ok(Math.abs((Number(realSourceAfterMineDispatch.warehouse?.availableByResource?.[realPipelineResourceId])||0)-kwtWarehouseBeforeMine)<1e-5,
  'first-leg dispatch must not pre-credit raw warehouse stock');
assert.ok(Math.abs((Number(realSourceAfterMineDispatch.inventory?.[realPipelineResourceId])||0)-kwtInventoryBeforeMine)<1e-5,
  'first-leg dispatch must remove the complete batch from available country inventory exactly once');
const playerBeforePause=globalThis.Game.state.simulation.playerCountryId;
globalThis.Game.state.simulation.playerCountryId=null;
globalThis.Game.state.simulation.session.playerCountryId=null;
const pausedKWT=industrial.advanceShipments('KWT');
assert.equal(pausedKWT.status,'SKIPPED','logistics must pause while no player country is selected');
assert.equal(realSourceAfterMineDispatch.industrialNetwork.shipments.find(x=>x.shipmentId===realPipeline.shipmentId)?.status,'IN_TRANSIT');
globalThis.Game.state.simulation.playerCountryId=playerBeforePause;
globalThis.Game.state.simulation.session.playerCountryId='KWT';
advanceToGameTurn(globalThis.Game.state,Number(realPipeline.shipment.etaTurn));
const mineArrival=industrial.advanceShipments('KWT');
assert.ok(mineArrival.mineDelivered>=1,'the exact mine haul must arrive at the sovereign raw warehouse: '+JSON.stringify(mineArrival));
const afterMineArrival=runtime.countryResourceState('KWT')||{};
const mineReceipt=afterMineArrival.warehouse.receipts.find(x=>String(x.receiptId)==='MINE-WH-REC:'+String(realPipeline.shipmentId));
assert.equal(mineReceipt?.status,'RECEIVED');
const factoryShipment=(afterMineArrival.industrialNetwork?.shipments||[]).find(x=>
  String(x.batchId)===String(realPipeline.batchId)&&x.shipmentType==='RAW_TO_FACTORY'&&x.status==='IN_TRANSIT');
assert.ok(factoryShipment,'the factory-bound leg must be dispatched only after the mine warehouse receipt');
assert.equal(factoryShipment.siteId,realPipelineSiteId,'factory haul must keep exact mine lineage');
const preDeliveryState=runtime.countryResourceState('KWT');
const beforeWarehouse=Number(preDeliveryState?.warehouse?.availableByResource?.[realPipelineResourceId]||0);
const beforeReserved=Number(preDeliveryState?.warehouse?.reservedByResource?.[realPipelineResourceId]||0);
const beforeCountryRaw=Number(preDeliveryState?.inventory?.[realPipelineResourceId]||0);
const inTransitBeforeDelivery=new Set((preDeliveryState?.industrialNetwork?.shipments||[])
  .filter(x=>String(x.resourceId)===String(realPipelineResourceId)&&String(x.status)==='IN_TRANSIT').map(x=>String(x.shipmentId)));
const deliveredQuantity=Number(factoryShipment.quantity||0);
assert.ok(deliveredQuantity>0,'factory-bound route must dispatch a positive quantity');
assert.ok(beforeWarehouse>=deliveredQuantity,'factory-bound cargo must be available in the sovereign warehouse before arrival');
assert.ok(beforeReserved>=deliveredQuantity,'factory-bound shipment quantity must be reserved in the raw warehouse before arrival');
advanceToGameTurn(globalThis.Game.state,Number(factoryShipment.etaTurn));
const realDelivery=industrial.advanceShipments('KWT');
const delivered=realDelivery.shipments.find(x=>x.shipmentId===factoryShipment.shipmentId);
assert.ok(delivered,'the exact warehouse-to-factory shipment must arrive through the selected-country turn tick: '+JSON.stringify({
  targetShipmentId:factoryShipment.shipmentId,deliveredShipmentIds:realDelivery.shipments.map(x=>x.shipmentId),deliveredCount:realDelivery.delivered
}));
const sameResourceDeliveredQuantity=realDelivery.shipments.filter(x=>String(x.resourceId)===String(realPipelineResourceId))
  .reduce((sum,x)=>sum+(Number(x.quantity)||0),0);
const sameResourceMineReceiptQuantity=(realDelivery.mineShipments||[])
  .filter(x=>String(x.resourceId)===String(realPipelineResourceId))
  .reduce((sum,x)=>sum+(Number(x.quantity)||0),0);
assert.equal(delivered.destinationStatus,'FACTORY_RECEIVED');
assert.ok(['IN_PROGRESS','AWAITING_PROCESSING'].includes(delivered.processingStatus),
  'delivery either starts its own cycle or waits for a different active cycle: '+JSON.stringify(delivered));
if(delivered.processingStatus==='AWAITING_PROCESSING'){
  assert.equal(delivered.processing?.reason,'FACTORY_CYCLE_ALREADY_RUNNING');
  assert.equal(delivered.processingTransactionId,null,'unrelated active cycles must never own this delivery');
}
await completeFactoryCycle(globalThis.Game.state,industrial,'KWT',realPipeline.factoryId,realPipeline.batchId);
const postDeliveryState=runtime.countryResourceState('KWT');
const completedRealDelivery=(postDeliveryState.industrialNetwork?.deliveries||[]).find(x=>String(x.shipmentId)===String(factoryShipment.shipmentId));
assert.equal(completedRealDelivery?.processingStatus,'PROCESSED','Kuwait delivery ledger must reconcile after cycle completion');
assert.ok(Math.abs(Number(postDeliveryState.warehouse.availableByResource[realPipelineResourceId])-
  (beforeWarehouse+sameResourceMineReceiptQuantity-sameResourceDeliveredQuantity))<1e-5,
  'raw warehouse on-hand stock must reconcile mine receipts minus factory receipts in this turn');
const newlyReservedOtherShipments=(postDeliveryState.industrialNetwork?.shipments||[])
  // Only RAW_TO_FACTORY shipments reserve the raw warehouse. Mine-haul shipments
  // debit warehouse stock and hold cargo at the mine/in transit until receipt.
  .filter(x=>String(x.resourceId)===String(realPipelineResourceId)&&String(x.shipmentType||'')==='RAW_TO_FACTORY'&&
    String(x.status)==='IN_TRANSIT'&&!inTransitBeforeDelivery.has(String(x.shipmentId)))
  .reduce((sum,x)=>sum+(Number(x.quantity)||0),0);
assert.ok(Math.abs(Number(postDeliveryState.warehouse.reservedByResource[realPipelineResourceId])-
  (beforeReserved-sameResourceDeliveredQuantity+newlyReservedOtherShipments))<1e-5,
  'delivery must release each delivered shipment reservation exactly once while retaining new in-transit reservations');
assert.equal(postDeliveryState.industrialNetwork?.reservations?.[delivered.reservationId]?.status,'DELIVERED',
  'the delivered shipment reservation record must close');
assert.ok(Math.abs(Number(postDeliveryState.inventory[realPipelineResourceId])-
  (beforeCountryRaw+sameResourceMineReceiptQuantity-sameResourceDeliveredQuantity))<1e-5,
  'country raw inventory must reconcile mine receipts and factory consumption exactly once');
const realProcessedOutputs=Object.keys(completedRealDelivery?.processing?.outputs||completedRealDelivery?.processing?.outputQuantities||{});
assert.ok(realProcessedOutputs.length>0,'real factory cycle must produce at least one output');
assert.ok(realProcessedOutputs.every(k=>Number(postDeliveryState.inventory[k])>0),
  'real processed outputs must be recorded in country inventory');
const executionLedger=postDeliveryState.industrialNetwork?.siteExecutions||[];
assert.ok(executionLedger.some(x=>x.siteId===realPipelineSiteId&&x.batchId===realPipeline.batchId&&x.occurrenceKey===realPipeline.occurrenceKey),
  'site execution ledger must preserve the exact site, batch and occurrence identities');
assert.ok((postDeliveryState.industrialNetwork?.events||[]).some(x=>x.transactionId===completedRealDelivery?.processingTransactionId&&x.status==='COMPLETED'),
  'factory processing must be represented in the industrial event ledger');

// Future-deposit contract: a canonical-only physical site with no matching legacy
// resources.json deposit receives simulated reserve/capacity, then traverses the same pipeline.
const futureCanonicalSite={
  siteId:'SITE_TEST_FUTURE_CANONICAL_SILVER',schemaVersion:'1.0.0',countryId:'BGD',siteName:'Future Canonical Silver Mine',
  siteType:'OPEN_PIT_SILVER_MINE',
  identity:{countryIso3:'BGD',resourceTypeId:'silver',siteType:'OPEN_PIT_SILVER_MINE'},
  location:{countryName:'Bangladesh',coordinates:{lat:24.1,lng:90.2},coordinateStatus:'ESTIMATED_SITE_POINT'},
  operation:{status:'ACTIVE_PRODUCING',operationalStatus:'ACTIVE_PRODUCING',commercialExtraction:true,extractionMethod:'OPEN_PIT_DRILL_BLAST'},
  processing:{upstreamProcess:'Open-pit extraction',downstreamSectors:['INDUSTRIAL_METALS']},
  map:{markerEligible:true,countryIsolationKey:'BGD'},
  ownership:{owner:'SIMULATED_STATE_ENTERPRISE',operator:'SIMULATED_STATE_ENTERPRISE'},
  sourceReference:{sourcePath:'TEST_FIXTURE_CANONICAL_ONLY'},
  runtime:{identityAuthority:'CANONICAL_SITE_REGISTRY'}
};
const futureRegistration=runtime.registerCanonicalSiteSimulationRecord(futureCanonicalSite);
assert.equal(futureRegistration.status,'REGISTERED',JSON.stringify(futureRegistration));
const futureHydration=runtime.hydrateCountry('BGD');
assert.equal(futureHydration.status,'APPLIED',JSON.stringify(futureHydration));
const futureOccurrence=Object.entries(runtime.countryResourceState('BGD')?.mineStates||{}).find(([,row])=>
  String(row?.siteReferenceKey||'')===futureCanonicalSite.siteId&&String(row?.resourceId||'')==='silver');
assert.ok(futureOccurrence,'canonical-only site must receive an executable reserve/extraction occurrence');
assert.ok(Number(futureOccurrence[1].residualQuantity)>0);
assert.equal(futureOccurrence[1].provenance.quantityAuthority,'SIMULATED');
assert.ok(Number(futureOccurrence[1].geologicalQuantity)>0,'new canonical site must carry simulated geological quantity');
globalThis.Game.state.simulation.playerCountryId='BGD';
globalThis.Game.state.simulation.session=globalThis.Game.state.simulation.session||{};
globalThis.Game.state.simulation.session.playerCountryId='BGD';
const futurePipeline=await industrial.executeSitePipeline({countryId:'BGD',siteId:futureCanonicalSite.siteId,resourceId:'silver',quantity:25,autoCommissionFactory:true,transportMode:'rail'});
assert.equal(futurePipeline.status,'IN_TRANSIT',JSON.stringify(futurePipeline));
assert.equal(futurePipeline.extractionStatus,'COMMITTED');
assert.ok(futurePipeline.batchId&&futurePipeline.shipmentId&&futurePipeline.factoryId);
assert.equal(futurePipeline.countryId,'BGD');
const futureState=runtime.countryResourceState('BGD');
const futureBatch=futureState.batches.find(x=>String(x.batchId)===String(futurePipeline.batchId));
assert.ok(futureBatch,'future canonical-only deposit must create an inventory batch');
assert.equal(futureBatch.siteReferenceKey,futureCanonicalSite.siteId);
assert.equal(futureBatch.countryId,'BGD');
assert.equal(futureBatch.stateAuthority,'SIMULATED');
assert.ok(Number(futureState.warehouse.availableByResource.silver)>0||Number(futureState.warehouse.reservedByResource.silver)>0);
assert.ok(futureState.industrialNetwork?.siteFlowLedger?.some(x=>x.batchId===futurePipeline.batchId&&x.siteId===futureCanonicalSite.siteId),
  'future canonical-only deposit must be present in the site flow ledger');

// One tap must bind a new, canonical-only site to the shared extraction runtime.
// The first call starts its missing turn work; the second call must not duplicate
// successful quantities even when another occurrence at the same site was blocked.
const oneTapSite={
  siteId:'SITE_TEST_ONE_TAP_LIMESTONE',schemaVersion:'1.0.0',countryId:'BGD',
  siteName:'One Tap Limestone Quarry',siteType:'QUARRY',
  identity:{countryIso3:'BGD',resourceTypeId:'limestone',siteType:'QUARRY'},
  location:{countryName:'Bangladesh',coordinates:{lat:24.25,lng:90.35},coordinateStatus:'ESTIMATED_SITE_POINT'},
  operation:{status:'ACTIVE_PRODUCING',operationalStatus:'ACTIVE_PRODUCING',commercialExtraction:true},
  quantitative:{
    reserve:{quantity:null,unit:'TONNES',status:'UNOBSERVED'},
    production:{rate:null,unit:'TONNES_PER_DAY',status:'UNOBSERVED'},
    capacity:{nominal:null,minimum:null,maximum:null,unit:'TONNES_PER_DAY',status:'UNOBSERVED'}
  },
  map:{markerEligible:true,countryIsolationKey:'BGD'},
  simulation:{simulationOnly:true,transportRoute:[]},
  runtime:{identityAuthority:'CANONICAL_SITE_REGISTRY'}
};
const oneTapRegistration=runtime.registerCanonicalSiteSimulationRecord(oneTapSite);
assert.equal(oneTapRegistration.status,'REGISTERED',JSON.stringify(oneTapRegistration));
// Production slices stay inside one country and avoid repeated world-catalog scans.
const endowmentRuntimeSource=fs.readFileSync(new URL('../omega_resource_endowment_runtime.js',import.meta.url),'utf8');
const identityRuntimeSource=fs.readFileSync(new URL('../omega_resource_part04_identity_runtime.js',import.meta.url),'utf8');
assert.match(identityRuntimeSource,/listMineSiteReferenceCountryIds:function\(\)\{return Array\.from\(siteRefsByCountry\.keys\(\)\);\}/,'identity registry must expose country keys from its pre-grouped index');
assert.match(endowmentRuntimeSource,/listMineSiteReferenceCountryIds\?\.\(\)/,'work-country discovery must use country keys rather than full site rows');
assert.doesNotMatch(endowmentRuntimeSource,/listMineSiteReferences\?\.\(\)/,'work-country discovery must never clone and enumerate every site-reference row');
assert.match(endowmentRuntimeSource,/function resourceExtractionSourceCountryIndex\(\)/,'profile and deposit work-country keys must be indexed once per source snapshot');
assert.doesNotMatch(endowmentRuntimeSource,/const gameplaySiteIds=new Set\(Object\.values\(canonicalSiteCatalogMap/);
assert.ok(endowmentRuntimeSource.includes('canonicalDepositKeys=new Set()')&&
  endowmentRuntimeSource.includes('canonicalSiteExtractionIndex.canonicalDepositKeys'),
  'canonical deposit identities must be indexed once and reused by each extraction slice');
assert.doesNotMatch(endowmentRuntimeSource,/Object\.values\(canonicalSiteCatalogMap\|\|\{\}\)/,
  'country hydration, per-turn scheduling and diagnostics must not enumerate the full canonical catalog repeatedly');
assert.match(endowmentRuntimeSource,/const catalogSites=canonicalSiteCandidates\(wanted\);/,
  'country hydration must reuse the prebuilt canonical country index');
const siteReferenceSourceIndexDiagnostics=runtime.diagnostics().siteReferenceSourceIndex;
assert.ok(Number(siteReferenceSourceIndexDiagnostics?.canonicalCatalogBuildCount)>0,
  'the canonical catalog must publish a reusable country-index build count');
assert.ok(Number(siteReferenceSourceIndexDiagnostics?.canonicalIndexedCountryCount)>0,
  'the canonical catalog country index must contain indexed country rows');
assert.match(endowmentRuntimeSource,/const controllerKeyBySiteId=new Map/);
const extractionHandlerStart=endowmentRuntimeSource.indexOf('function extractHandler(cmd,ctx){');
const extractionHandlerEnd=endowmentRuntimeSource.indexOf('function publishCommittedExtractionEvents',extractionHandlerStart);
assert.ok(extractionHandlerStart>=0&&extractionHandlerEnd>extractionHandlerStart,
  'the authoritative extraction handler must remain available for copy-cost regression checks');
const extractionHandlerSource=endowmentRuntimeSource.slice(extractionHandlerStart,extractionHandlerEnd);
const stateTransactionSource=fs.readFileSync(new URL('../omega_ministry_state_transaction.js',import.meta.url),'utf8');
assert.ok(stateTransactionSource.includes('return clone(this._readEffectivePath(path));'),
  'StateTransaction.get must keep its detached-copy contract');
const appendProbeState={resource:{BGD:{mineProductionLedger:[{batchId:'BASE'}]}}};
const appendProbe=globalThis.Omega.MinistryStateTransaction.create(
  'resource','BGD',2,'TEST_RESOURCE_LEDGER_APPEND',appendProbeState);
appendProbe.set('resource.mineProductionLedger.1',{batchId:'APPENDED'});
assert.equal(appendProbeState.resource.BGD.mineProductionLedger.length,1,
  'ledger append must not mutate live state before transaction commit');
appendProbe.commit();
assert.deepEqual(appendProbeState.resource.BGD.mineProductionLedger,
  [{batchId:'BASE'},{batchId:'APPENDED'}],
  'numeric child writes must append a new row and preserve old history');
assert.equal(extractionHandlerSource.includes('clone(ctx.stateTransaction.get('),false,
  'extraction must not deep-clone snapshots a second time after StateTransaction.get');
assert.equal(extractionHandlerSource.includes('Array.isArray(ctx.stateTransaction.get('),false,
  'large ledger arrays must be read once and reused rather than cloning the same history twice');
assert.equal(extractionHandlerSource.includes('const existingResourceState='),false,
  'extraction must not deep-copy the complete country resource bucket when that snapshot is unused');
assert.ok(endowmentRuntimeSource.includes('function getCanonicalSiteExtractionIndex(countryId,rows)'),
  'authoritative site identity must be indexed once for each country-day row snapshot');
assert.ok(extractionHandlerSource.includes('occurrenceRows(c,explicitOccurrenceKeys.size?explicitOccurrenceKeys:null)'),
  'each small extraction slice must refresh only its selected occurrence states');
assert.ok(extractionHandlerSource.includes('candidateRows=selectedCanonicalRows.concat(siteRows)'),
  'each slice must build its working set from requested occurrences rather than scanning every country mine');
assert.ok(extractionHandlerSource.includes('extractionHistoryIndex.canonicalTotalWindowCapacityByResource'),
  'selected-site demand shares must retain the full-country canonical capacity denominator');
assert.ok(extractionHandlerSource.includes("extractionHistoryIndex?.mineSiteControllers||readOnlyStatePath('resource.mineSiteControllers')"),
  'the controller registry must be read-only and reused from the day context');
assert.equal(extractionHandlerSource.includes("ctx.stateTransaction.set('resource.mineSiteControllers'"),false,
  'unchanged controller state must not be recommitted for every extraction slice');
assert.ok(extractionHandlerSource.includes('mineIndexByOccurrence?.get(String(x.occurrenceKey))'),
  'mine row positions must be resolved once per day rather than with a full array search for every extracted site');
assert.ok(extractionHandlerSource.includes('const persistedMineStates=current;'),
  'site inspection must reuse the already-detached mine-state snapshot instead of reading the full mine state twice');
assert.ok(extractionHandlerSource.includes("const consumption=ctx.stateTransaction.get('resource.consumption')"),
  'read-only domestic demand must keep compatibility with transaction adapters exposing get/set');
assert.ok(extractionHandlerSource.includes("const exportDemand=ctx.stateTransaction.get('resource.exportDemand')||ctx.stateTransaction.get('trade.exportDemand')"),
  'read-only export demand must keep compatibility with transaction adapters exposing get/set');
assert.equal(extractionHandlerSource.includes('ctx.stateTransaction.peek('),false,
  'the extraction handler must not require optional peek support from existing transaction adapters');

assert.match(endowmentRuntimeSource,/PLAYER_COUNTRY_SCOPE_VIOLATION/);
assert.match(endowmentRuntimeSource,/const requestedPeriodTurn=n\(cmd\?\.payload\?\.productionPeriodTurn\)/,
  'resource extraction commands must carry an explicit historical production period without changing the world clock');
assert.match(endowmentRuntimeSource,/simulationTick:productionPeriodTurn,timeWindowDurationHours:windowHours/,
  'each catch-up day must receive its own P5 extraction tick and retain the existing capacity window');
assert.match(endowmentRuntimeSource,/receivedFrom:'MINE_EXTRACTION',simulationTurn:productionPeriodTurn,productionPeriodId/,
  'raw warehouse receipts must retain the same stable period identity as their source extraction');
assert.match(endowmentRuntimeSource,/warehouseId:batch\.warehouseId,turn:productionPeriodTurn,productionPeriodId/,
  'mine production ledger rows must preserve legacy turn fields and add period identity');
assert.match(endowmentRuntimeSource,/const samePeriod=row=>row\?\.productionPeriodId/,
  'duplicate suppression must use period identity instead of treating every elapsed day as one current turn');
assert.match(endowmentRuntimeSource,/extractCountry\(c,slice,\{productionPeriodTurn:t,productionPeriodId,extractionIndexCacheId,finalExtractionSlice\}\)/,
  'all slices in a country-day extraction must share one stable historical-index context');
assert.match(endowmentRuntimeSource,/function createExtractionHistoryIndexCache/);
assert.match(endowmentRuntimeSource,/const mineProductionLedgerPeriodIndexCache=new WeakMap\(\)/);
assert.match(endowmentRuntimeSource,/const batchIdentityIndexCache=new WeakMap\(\)/);
assert.match(endowmentRuntimeSource,/const extractionRecordIdentityIndexCache=new WeakMap\(\)/);
assert.match(endowmentRuntimeSource,/function getMineProductionPeriodIndex\(rows,periodId\)/);
const historyIndexStart=endowmentRuntimeSource.indexOf('function createExtractionHistoryIndexCache');
const historyIndexEnd=endowmentRuntimeSource.indexOf('function getExtractionHistoryIndexCache',historyIndexStart);
const historyIndexSource=endowmentRuntimeSource.slice(historyIndexStart,historyIndexEnd);
assert.doesNotMatch(historyIndexSource,/mineProductionLedger\.slice\(\)|batches\.slice\(\)|extractionLedger\.slice\(\)/,
  'each day must reuse per-array indexes without copying all retained histories');
const countryProductionStart=endowmentRuntimeSource.indexOf('async function startCountryProduction');
const countryProductionEnd=endowmentRuntimeSource.indexOf('function countryResourceState',countryProductionStart);
const countryProductionSource=endowmentRuntimeSource.slice(countryProductionStart,countryProductionEnd);
assert.match(countryProductionSource,/getMineProductionPeriodIndex\(currentLedger,productionPeriodId\)/);
assert.match(countryProductionSource,/if\(n\(bucket\.lastExtractionTurn\)===t\)/,
  'fresh resource periods must bypass retained mine output/path attempt scans');
assert.ok(extractionHandlerSource.includes("readOnlyStatePath('resource.mines')"),
  'mine rows must be read without deep-cloning the whole country mine array');
assert.ok(extractionHandlerSource.includes("ctx.stateTransaction.set('resource.mines.'+index"),
  'changed mines must be committed using sparse numeric child-path writes');
assert.ok(!extractionHandlerSource.includes("ctx.stateTransaction.get('resource.mines')") &&
  !extractionHandlerSource.includes("ctx.stateTransaction.set('resource.mines',mines)"),
  'extraction must not copy and recommit the full mine register for each slice');
assert.ok(extractionHandlerSource.includes("readOnlyStatePath('resource.mineStates')") &&
  extractionHandlerSource.includes("writeKeyedResourceRows('resource.mineStates',current,mineStateWrites)"),
  'mine reserve state must use sparse writes instead of cloning and recommitting the full occurrence map');
assert.ok(extractionHandlerSource.includes("readOnlyStatePath('resource.mineOutputTotals')") &&
  extractionHandlerSource.includes("writeKeyedResourceRows('resource.mineOutputTotals',mineOutputTotals,mineOutputTotalWrites)"),
  'cumulative output totals must use sparse writes instead of cloning and recommitting the full occurrence map');
assert.ok(extractionHandlerSource.includes("readOnlyStatePath('resource.warehouse')") &&
  extractionHandlerSource.includes("writeKeyedResourceRows('resource.warehouse.availableByResource'") &&
  extractionHandlerSource.includes("ctx.stateTransaction.set('resource.warehouse.storedBatchIds.'+row.index"),
  'warehouse stock and growing stored-batch IDs must be committed sparsely');
assert.match(extractionHandlerSource,/const warehouseReceiptWrites=\[\]/,
  'each extraction slice must stage only its newly created raw-warehouse receipts');
assert.match(extractionHandlerSource,/warehouseReceiptWrites\.push\(\{/,
  'raw-warehouse receipts must be appended to a small per-slice write buffer');
assert.match(extractionHandlerSource,/ctx\.stateTransaction\.set\('resource\.warehouse\.receipts\.'\+\(receiptBase\.length\+index\),warehouseReceiptWrites\[index\]\)/,
  'existing receipt history must use sparse indexed child-path writes');
assert.match(extractionHandlerSource,/finalExtractionSlice&&receiptBase\.length\+warehouseReceiptWrites\.length>MAX_LEDGER/,
  'receipt history may be compacted only once when the final extraction slice crosses retention');
assert.ok(!extractionHandlerSource.includes("ctx.stateTransaction.set('resource.warehouse.receipts',warehouse.receipts)"),
  'an existing warehouse receipt history must not be recommitted wholesale on every extraction slice');
assert.ok(extractionHandlerSource.includes("readOnlyStatePath('resource.strategicReserve')") &&
  extractionHandlerSource.includes("if(!liveStrategicReserve)ctx.stateTransaction.set('resource.strategicReserve',strategicReserve)"),
  'read-only extraction must not clone and recommit an existing strategic-reserve transfer ledger');
assert.ok(!extractionHandlerSource.includes("ctx.stateTransaction.get('resource.warehouse')"),
  'an existing warehouse must be read without deep-cloning the full object');
assert.ok(extractionHandlerSource.includes("if(!liveWarehouse){") &&
  extractionHandlerSource.includes("ctx.stateTransaction.set('resource.warehouse',warehouse);") &&
  extractionHandlerSource.includes("}else{"),
  'a full warehouse write is permitted only once when creating a missing legacy warehouse');
const warehouseCreateGuardIndex=extractionHandlerSource.indexOf("if(!liveWarehouse){");
const warehouseInitialWriteIndex=extractionHandlerSource.indexOf("ctx.stateTransaction.set('resource.warehouse',warehouse);");
const warehouseExistingBranchIndex=extractionHandlerSource.indexOf("}else{",warehouseCreateGuardIndex);
assert.ok(warehouseCreateGuardIndex>=0 &&
  warehouseInitialWriteIndex>warehouseCreateGuardIndex &&
  warehouseExistingBranchIndex>warehouseInitialWriteIndex,
  'whole warehouse write must be confined to the one-time missing-warehouse creation branch');
assert.doesNotMatch(countryProductionSource,/for\(const row of currentLedger\)|currentLedger\.filter\(/,
  'mine candidate selection must not rescan the complete retained production ledger');
assert.match(countryProductionSource,/for\(let stageIndex=stages\.length-1;stageIndex>=0;stageIndex--\)/);
assert.match(countryProductionSource,/const mineAssetStatusBySite=new Map\(\)/);
assert.match(countryProductionSource,/const sliceSize=constrained\?2:8,sliceRecords=\[\]/,
  'constrained browsers should keep extraction transactions bounded to two occurrences');
assert.match(countryProductionSource,/if\(offset\+sliceSize<candidates\.length\)await yieldResourceExtractionToUi\(\)/,
  'each bounded slice must yield between transactions so browser input and rendering remain responsive');
assert.doesNotMatch(countryProductionSource,/sliceResults\.flatMap/,
  'country-day extraction should not retain and flatten one result wrapper per small transaction');
assert.match(endowmentRuntimeSource,/rememberCommittedExtractionHistory\(payload\.extractionIndexCacheId/);
assert.match(endowmentRuntimeSource,/if\(!extractionHistoryIndex\)\{/,
  'standalone extraction must retain its one-pass authoritative history-index fallback');
assert.match(endowmentRuntimeSource,/extractionHistoryIndexCaches\.delete\(extractionIndexCacheId\)/,
  'country-day extraction must release its transient history index after completion or failure');

globalThis.Game.state.simulation.playerCountryId='BGD';
globalThis.Game.state.simulation.session=globalThis.Game.state.simulation.session||{};
globalThis.Game.state.simulation.session.playerCountryId='BGD';
const foreignCountryStart=await runtime.startCountryProduction('AUS');
assert.equal(foreignCountryStart.status,'BLOCKED',JSON.stringify(foreignCountryStart));
assert.equal(foreignCountryStart.reason,'PLAYER_COUNTRY_SCOPE_VIOLATION',JSON.stringify(foreignCountryStart));
const extractionIndexCacheBefore=runtime.diagnostics().extractionHistoryIndexCache;
const oneTapStart=await runtime.startCountryProduction('BGD',[oneTapSite.siteId]);
const extractionIndexCacheAfter=runtime.diagnostics().extractionHistoryIndexCache;
assert.equal(extractionIndexCacheAfter.buildCount,extractionIndexCacheBefore.buildCount+1,
  'a country-day extraction must build its large history indexes only once');
assert.ok(extractionIndexCacheAfter.hitCount>extractionIndexCacheBefore.hitCount,
  'the extraction command must consume its prepared country-day history indexes');
assert.equal(extractionIndexCacheAfter.activeContexts,0,
  'completed extraction must release its transient history index context');
assert.ok(['STARTED','PARTIALLY_STARTED'].includes(oneTapStart.status),
  'one tap must start simulated extraction on an unattempted commercial site: '+JSON.stringify(oneTapStart));
assert.ok(oneTapStart.startedSiteCount>0,JSON.stringify(oneTapStart));
const oneTapLedger=()=>((runtime.countryResourceState('BGD')||{}).mineProductionLedger||[]).filter(row=>
  row.siteReferenceKey===oneTapSite.siteId&&Number(row.turn)===Number(globalThis.Game.state.simulation.turn)&&Number(row.quantity)>0);
const oneTapLedgerBefore=oneTapLedger();
assert.ok(oneTapLedgerBefore.length>0,'the one-tap site must create a successful production ledger row');
const successfulQuantityBefore=oneTapLedgerBefore.reduce((sum,row)=>sum+Number(row.quantity||0),0);
const oneTapTurn=Number(globalThis.Game.state.simulation.turn)||0;
const oneTapPeriodId='GAME_DAY_'+oneTapTurn;
const oneTapResourceState=runtime.countryResourceState('BGD')||{};
const oneTapOutput=oneTapResourceState.mineOutputs?.[oneTapLedgerBefore[0].mineId];
assert.equal(oneTapOutput?.productionPeriodId,oneTapPeriodId,
  'sparse mine-output writes must retain the game-day identity on committed output rows');
const oneTapPath=oneTapResourceState.minePaths?.[oneTapLedgerBefore[0].mineId];
const oneTapCurrentStages=(oneTapPath?.stages||[]).filter(stage=>Number(stage?.turn)===oneTapTurn);
assert.ok(oneTapCurrentStages.length>0,'the extracted mine path must retain its current-day stages');
assert.ok(oneTapCurrentStages.every(stage=>stage.productionPeriodId===oneTapPeriodId),
  'newly appended path stages must retain the same production-period identity');
const probeState=globalThis.Game.state.resource.BGD;
probeState.mineOutputs=probeState.mineOutputs&&typeof probeState.mineOutputs==='object'?probeState.mineOutputs:{};
probeState.minePaths=probeState.minePaths&&typeof probeState.minePaths==='object'?probeState.minePaths:{};
const untouchedProbeKey='__TEST_ONLY_UNTOUCHED_EXTRACTION_HISTORY__';
probeState.mineOutputs[untouchedProbeKey]={simulationTurn:oneTapTurn,producedQuantity:0};
probeState.minePaths[untouchedProbeKey]={pathId:untouchedProbeKey,stages:[{stage:'HISTORICAL_SCAN_PROBE',turn:oneTapTurn}]};
try{
  await runtime.extractCountry('BGD',[oneTapLedgerBefore[0].mineId]);
  assert.equal(probeState.mineOutputs[untouchedProbeKey].productionPeriodId,undefined,
    'a slice must not rewrite unrelated historical mine outputs that happen to share the same turn number');
  assert.equal(probeState.minePaths[untouchedProbeKey].stages[0].productionPeriodId,undefined,
    'a slice must not rewrite stages from unrelated historical mine paths');
}finally{
  delete probeState.mineOutputs[untouchedProbeKey];
  delete probeState.minePaths[untouchedProbeKey];
}
await runtime.startCountryProduction('BGD',[oneTapSite.siteId]);
const oneTapLedgerAfter=oneTapLedger();
assert.equal(oneTapLedgerAfter.length,oneTapLedgerBefore.length,
  'a repeat one-tap action must not create a second successful row for already-produced occurrences');
assert.equal(oneTapLedgerAfter.reduce((sum,row)=>sum+Number(row.quantity||0),0),successfulQuantityBefore,
  'a repeat one-tap action must not duplicate successful production quantities');

// Force more sites than one desktop slice can contain. All slices in this country-day
// must share the canonical identity index and controller reverse lookup.
const multiSliceSiteIds=[];
for(let index=0;index<9;index++){
  const site=structuredClone(oneTapSite);
  site.siteId='SITE_TEST_MULTI_SLICE_LIMESTONE_'+String(index+1).padStart(2,'0');
  site.siteName='Multi Slice Limestone Quarry '+(index+1);
  site.location.coordinates={lat:24.3+index*0.001,lng:90.36+index*0.001};
  const registration=runtime.registerCanonicalSiteSimulationRecord(site);
  assert.equal(registration.status,'REGISTERED',JSON.stringify(registration));
  multiSliceSiteIds.push(site.siteId);
}
const multiSliceHydration=await runtime.hydrateCountry('BGD');
assert.equal(multiSliceHydration.status,'APPLIED',JSON.stringify(multiSliceHydration));
const multiSliceIndexBefore=runtime.diagnostics().canonicalSiteExtractionIndex;
const multiSliceMineRowsBefore=globalThis.Game.state.resource.BGD.mines;
const multiSliceMineStatesBefore=globalThis.Game.state.resource.BGD.mineStates;
const multiSliceMineOutputTotalsBefore=globalThis.Game.state.resource.BGD.mineOutputTotals;
const multiSliceWarehouseBefore=globalThis.Game.state.resource.BGD.warehouse;
const multiSliceWarehouseBatchIdsBefore=globalThis.Game.state.resource.BGD.warehouse?.storedBatchIds;
const multiSliceStrategicReserveBefore=globalThis.Game.state.resource.BGD.strategicReserve;
const multiSliceStart=await runtime.startCountryProduction('BGD',multiSliceSiteIds,{skipHydrationIfReady:true});
assert.equal(globalThis.Game.state.resource.BGD.mines,multiSliceMineRowsBefore,
  'multi-slice extraction must preserve mine-array identity and update only touched rows');
assert.equal(globalThis.Game.state.resource.BGD.mineStates,multiSliceMineStatesBefore,
  'multi-slice extraction must preserve mine-state map identity and update only touched occurrences');
assert.equal(globalThis.Game.state.resource.BGD.mineOutputTotals,multiSliceMineOutputTotalsBefore,
  'multi-slice extraction must preserve cumulative mine-output map identity and update only touched occurrences');
assert.equal(globalThis.Game.state.resource.BGD.warehouse,multiSliceWarehouseBefore,
  'multi-slice extraction must preserve an existing warehouse object identity');
assert.equal(globalThis.Game.state.resource.BGD.warehouse?.storedBatchIds,multiSliceWarehouseBatchIdsBefore,
  'multi-slice extraction must append warehouse batch IDs sparsely without replacing the growing array');
assert.equal(globalThis.Game.state.resource.BGD.strategicReserve,multiSliceStrategicReserveBefore,
  'resource extraction must not replace the read-only strategic reserve and transfer ledger');
const multiSliceIndexAfter=runtime.diagnostics().canonicalSiteExtractionIndex;
assert.ok(multiSliceStart.extractionSliceCount>=2,
  'the regression fixture must exercise more than one extraction slice: '+JSON.stringify(multiSliceStart));
assert.ok(multiSliceIndexAfter.buildCount-multiSliceIndexBefore.buildCount<=1,
  'the same country-day must not rebuild its canonical identity index for every slice');
assert.ok(multiSliceIndexAfter.cacheHitCount-multiSliceIndexBefore.cacheHitCount>=multiSliceStart.extractionSliceCount,
  'each slice must hit the shared canonical identity index instead of rebuilding it');
assert.ok(multiSliceIndexAfter.indexedRows>=multiSliceIndexBefore.indexedRows,
  'canonical index row diagnostics must remain monotonic while slices reuse an existing index');
assert.equal(runtime.diagnostics().extractionHistoryIndexCache.activeContexts,0,
  'multi-slice extraction must release the shared day context after its final slice');

// Selected-occurrence fallback must index the country reference array once, then
// resolve only the requested site ID on every subsequent slice. This prevents a
// one-occurrence command from enumerating hundreds of unrelated country references.
const selectedIndexBucket=globalThis.Game.state.resource.BGD;
selectedIndexBucket.mineStates=selectedIndexBucket.mineStates&&typeof selectedIndexBucket.mineStates==='object'
  ?selectedIndexBucket.mineStates:{};
const selectedIndexProbeKey='TEST_ONLY_NONCANONICAL_SELECTED_OCCURRENCE';
const previousSelectedIndexProbe=selectedIndexBucket.mineStates[selectedIndexProbeKey];
selectedIndexBucket.mineStates[selectedIndexProbeKey]={
  occurrenceKey:selectedIndexProbeKey,siteReferenceKey:oneTapSite.siteId,siteId:oneTapSite.siteId,
  resourceId:'limestone',countryId:'BGD',simulationOnly:true
};
const selectedIndexBefore=runtime.diagnostics().siteReferenceRowIndex;
await runtime.extractCountry('BGD',[selectedIndexProbeKey]);
const selectedIndexAfterFirst=runtime.diagnostics().siteReferenceRowIndex;
await runtime.extractCountry('BGD',[selectedIndexProbeKey]);
const selectedIndexAfterSecond=runtime.diagnostics().siteReferenceRowIndex;
assert.equal(selectedIndexAfterSecond.buildCount,selectedIndexAfterFirst.buildCount,
  'repeated selected-site extraction must reuse the same site-reference index, not rebuild or rescan the country array');
assert.equal(selectedIndexAfterSecond.cacheHitCount,selectedIndexAfterFirst.cacheHitCount+1,
  'the second selected-site slice must use the cached reference index');
assert.ok(selectedIndexAfterSecond.lookupCount>selectedIndexAfterFirst.lookupCount,
  'selected-site slices must perform keyed lookups instead of whole-array filtering');
assert.ok(selectedIndexAfterSecond.selectedReferenceCount>=selectedIndexAfterFirst.selectedReferenceCount,
  'selected-site index results must remain bounded to matching reference rows');
if(previousSelectedIndexProbe===undefined)delete selectedIndexBucket.mineStates[selectedIndexProbeKey];
else selectedIndexBucket.mineStates[selectedIndexProbeKey]=previousSelectedIndexProbe;

// Country row caches must survive a full multi-country turn. The former four-entry
// LRU evicted the first country as soon as the fifth was hydrated, forcing the next
// simulation turn to rebuild its occurrence and execution rows again.
const cacheProbeReferences=globalThis.__OmegaResourceIdentityRegistry?.listMineSiteReferences?.()||[];
const cacheProbeCounts=new Map();
for(const reference of cacheProbeReferences){
  const country=String(reference?.countryId||reference?.countryCode||reference?.countryIso3||'').trim().toUpperCase();
  if(!/^[A-Z]{3}$/.test(country))continue;
  cacheProbeCounts.set(country,(cacheProbeCounts.get(country)||0)+1);
}
const cacheProbeCountries=[...cacheProbeCounts.entries()]
  .sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]))
  .slice(0,5).map(([country])=>country);
assert.equal(cacheProbeCountries.length,5,
  'the runtime fixture must provide at least five resource countries for the cache-retention regression');
for(const country of cacheProbeCountries){
  const hydrated=await runtime.hydrateCountry(country);
  assert.equal(hydrated?.status,'APPLIED',JSON.stringify({country,hydrated}));
}
// A second sweep lets the global reserve registry finish adding any country-specific
// reserve rows before asserting stable cache reuse.
for(const country of cacheProbeCountries){
  const hydrated=await runtime.hydrateCountry(country);
  assert.equal(hydrated?.status,'APPLIED',JSON.stringify({country,hydrated}));
}
const countryCacheBeforeRevisit=runtime.diagnostics().countryRowCaches;
const countryCacheRevisit=await runtime.hydrateCountry(cacheProbeCountries[0]);
assert.equal(countryCacheRevisit?.status,'APPLIED',JSON.stringify(countryCacheRevisit));
const countryCacheAfterRevisit=runtime.diagnostics().countryRowCaches;
assert.equal(countryCacheAfterRevisit.occurrenceRows.buildCount,countryCacheBeforeRevisit.occurrenceRows.buildCount,
  'revisiting the first country must not rebuild its occurrence rows after five-country hydration');
assert.equal(countryCacheAfterRevisit.siteExecutionRows.buildCount,countryCacheBeforeRevisit.siteExecutionRows.buildCount,
  'revisiting the first country must not rebuild its site execution rows after five-country hydration');
assert.ok(countryCacheAfterRevisit.occurrenceRows.cacheHitCount>countryCacheBeforeRevisit.occurrenceRows.cacheHitCount,
  'occurrence rows must report a warm cache hit on the revisited country');
assert.ok(countryCacheAfterRevisit.siteExecutionRows.cacheHitCount>countryCacheBeforeRevisit.siteExecutionRows.cacheHitCount,
  'site execution rows must report a warm cache hit on the revisited country');
assert.ok(countryCacheAfterRevisit.occurrenceRows.entryCount>=5&&countryCacheAfterRevisit.siteExecutionRows.entryCount>=5,
  'both bounded country caches must retain all five active country entries');
assert.equal(countryCacheAfterRevisit.occurrenceRows.evictionCount,countryCacheBeforeRevisit.occurrenceRows.evictionCount,
  'a normal five-country simulation must not evict a warm occurrence cache entry');
assert.equal(countryCacheAfterRevisit.siteExecutionRows.evictionCount,countryCacheBeforeRevisit.siteExecutionRows.evictionCount,
  'a normal five-country simulation must not evict a warm site execution cache entry');

// Part 6 integration proof: the mine haul must be receipted at the sovereign
// warehouse before the existing warehouse-to-factory shipment can be dispatched.
const part6CopperSite=part6Data.records.find(site=>site.siteId==='SITE_CHL_collahuasi_copper_mine');
assert(part6CopperSite,'Part 6 copper pipeline fixture must exist');
globalThis.Game.state.transport.CHL=globalThis.Game.state.transport.CHL||{
  infrastructure:{
    roads:{capacityPerDay:50000,quality:0.9},rail:{capacityPerDay:120000,quality:0.8},
    ports:{capacityPerDay:200000,quality:0.9},bridges:{capacityPerDay:50000,quality:0.8},
    pipelines:{capacityPerDay:400000,quality:0.8}
  }
};
// The logistics runtime treats the active session as the authoritative selected player country.
const part6SimulationState=globalThis.Game.state.simulation;
part6SimulationState.session=part6SimulationState.session&&typeof part6SimulationState.session==='object'
  ?part6SimulationState.session:{};
part6SimulationState.session.playerCountryId=part6CopperSite.countryId;
part6SimulationState.playerCountryId=part6CopperSite.countryId;
const part6NextTurn=Number(globalThis.Game.state.simulation.turn||0)+1;
const part6ResourceBeforeMine=globalThis.Game.state.resource?.[part6CopperSite.countryId]||{};
const part6InventoryBeforeMine=Number(part6ResourceBeforeMine.inventory?.[part6CopperSite.resourceId])||0;
const part6WarehouseBeforeMine=Number(part6ResourceBeforeMine.warehouse?.availableByResource?.[part6CopperSite.resourceId])||0;
const part6PriorProduction=(part6ResourceBeforeMine.mineProductionLedger||[]).find(row=>
  Number(row.turn??row.simulationTurn)===part6NextTurn&&
  String(row.siteReferenceKey||'')===String(part6CopperSite.siteId)&&
  String(row.resourceId||'')===String(part6CopperSite.resourceId)&&
  Number(row.quantity||0)>0
);
const part6PriorBatch=part6PriorProduction
  ?(part6ResourceBeforeMine.batches||[]).find(row=>String(row.batchId||'')===String(part6PriorProduction.batchId||'')):null;
const part6PriorFlow=part6PriorProduction
  ?(part6ResourceBeforeMine.industrialNetwork?.siteFlowLedger||[]).find(row=>String(row.batchId||'')===String(part6PriorProduction.batchId||'')):null;
const part6PriorActiveHaul=part6PriorProduction
  ?(part6ResourceBeforeMine.industrialNetwork?.shipments||[]).some(row=>
    String(row.batchId||'')===String(part6PriorProduction.batchId||'')&&row.shipmentType==='MINE_TO_WAREHOUSE'&&
    ['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE'].includes(String(row.status||''))):false;
const part6ExpectedStockDebit=part6PriorBatch&&!part6PriorFlow?.mineLogisticsStockDebited&&!part6PriorActiveHaul
  ?Math.max(0,Number(part6PriorBatch.remainingQuantity??part6PriorBatch.quantity)||0):0;
globalThis.Game.state.simulation.turn=part6NextTurn;
const part6Pipeline=await industrial.executeSitePipeline({
  countryId:part6CopperSite.countryId,siteId:part6CopperSite.siteId,
  resourceId:part6CopperSite.resourceId,autoCommissionFactory:true,transportMode:'rail'
});
assert.equal(part6Pipeline.status,'IN_TRANSIT',
  'new Part 6 mine must enter the same production pipeline: '+JSON.stringify({
    status:part6Pipeline.status,reason:part6Pipeline.reason,siteId:part6Pipeline.siteId,
    resourceId:part6Pipeline.resourceId,extractionStatus:part6Pipeline.extractionStatus,
    shipmentStatus:part6Pipeline.shipmentStatus,detail:part6Pipeline.detail,quantity:part6Pipeline.quantity,shipment:part6Pipeline.shipment
  }));
assert.equal(part6Pipeline.extractionStatus,'COMMITTED');
assert.equal(part6Pipeline.shipment?.shipmentType,'MINE_TO_WAREHOUSE');
assert.ok(part6Pipeline.batchId&&part6Pipeline.shipmentId&&part6Pipeline.factoryId,
  'Part 6 pipeline must persist its extraction batch, mine shipment and factory identities');
const part6MineShipment=part6Pipeline.shipment;
const part6SourceState=runtime.countryResourceState(part6CopperSite.countryId);
const part6MineQuantity=Number(part6MineShipment.quantity||0);
assert.ok(part6MineQuantity>0);
assert.equal(part6SourceState.batches.find(item=>String(item.batchId)===String(part6Pipeline.batchId))?.warehouseId,null,
  'the Part 6 source batch stays at the mine until its first-leg receipt');
const part6ExpectedInventoryAfterMine=Math.max(0,part6InventoryBeforeMine-part6ExpectedStockDebit);
const part6ExpectedWarehouseAfterMine=Math.max(0,part6WarehouseBeforeMine-part6ExpectedStockDebit);
assert.ok(Math.abs((Number(part6SourceState.warehouse?.availableByResource?.[part6CopperSite.resourceId])||0)-part6ExpectedWarehouseAfterMine)<1e-5,
  'mine haul must remove only a previously committed, not-yet-held source batch from raw warehouse stock: '+JSON.stringify({
    before:part6WarehouseBeforeMine,after:Number(part6SourceState.warehouse?.availableByResource?.[part6CopperSite.resourceId])||0,
    expectedDebit:part6ExpectedStockDebit,priorBatch:part6PriorBatch?.batchId||null,priorFlowDebited:part6PriorFlow?.mineLogisticsStockDebited===true,
    priorActiveHaul:part6PriorActiveHaul
  }));
assert.ok(Math.abs((Number(part6SourceState.inventory?.[part6CopperSite.resourceId])||0)-part6ExpectedInventoryAfterMine)<1e-5,
  'mine haul must debit aggregate inventory exactly once for a pre-existing batch and must not debit pre-existing country stock: '+JSON.stringify({
    before:part6InventoryBeforeMine,after:Number(part6SourceState.inventory?.[part6CopperSite.resourceId])||0,
    expectedDebit:part6ExpectedStockDebit
  }));
advanceToGameTurn(globalThis.Game.state,Number(part6MineShipment.etaTurn));
const part6MineArrival=industrial.advanceShipments(part6CopperSite.countryId);
assert.ok(part6MineArrival.mineDelivered>=1,'Part 6 mine haul must reach the warehouse: '+JSON.stringify(part6MineArrival));
const part6AfterMineArrival=runtime.countryResourceState(part6CopperSite.countryId);
const part6WarehouseReceipt=part6AfterMineArrival.warehouse.receipts.find(item=>String(item.receiptId)==='MINE-WH-REC:'+String(part6MineShipment.shipmentId));
assert.equal(part6WarehouseReceipt?.status,'RECEIVED');
const part6FactoryShipment=(part6AfterMineArrival.industrialNetwork?.shipments||[]).find(item=>
  String(item.batchId)===String(part6Pipeline.batchId)&&item.shipmentType==='RAW_TO_FACTORY'&&item.status==='IN_TRANSIT');
assert.ok(part6FactoryShipment,'Part 6 factory shipment must start only after warehouse receipt');
assert.equal(part6FactoryShipment.siteId,part6CopperSite.siteId);
const part6PreDelivery=runtime.countryResourceState(part6CopperSite.countryId);
const part6ShipQuantity=Number(part6FactoryShipment.quantity||0);
assert.ok(part6ShipQuantity>0);
assert.ok(Number(part6PreDelivery?.warehouse?.reservedByResource?.[part6CopperSite.resourceId]||0)>=part6ShipQuantity,
  'Part 6 factory shipment must reserve material from its country raw warehouse');
advanceToGameTurn(globalThis.Game.state,Number(part6FactoryShipment.etaTurn));
const part6Delivery=industrial.advanceShipments(part6CopperSite.countryId);
assert.ok(part6Delivery.delivered>=1,'global country turn must deliver the due Part 6 factory shipment: '+JSON.stringify({delivered:part6Delivery.delivered,targetShipmentId:part6FactoryShipment.shipmentId}));
const part6Delivered=part6Delivery.shipments.find(item=>item.shipmentId===part6FactoryShipment.shipmentId);
assert(part6Delivered);
assert.equal(part6Delivered.destinationStatus,'FACTORY_RECEIVED');
assert.ok(['IN_PROGRESS','AWAITING_PROCESSING'].includes(part6Delivered.processingStatus),JSON.stringify(part6Delivered));
if(part6Delivered.processingStatus==='AWAITING_PROCESSING'){
  assert.equal(part6Delivered.processing?.reason,'FACTORY_CYCLE_ALREADY_RUNNING');
  assert.equal(part6Delivered.processingTransactionId,null,'Part 6 shipment must not attach to an unrelated cycle');
}
await completeFactoryCycle(globalThis.Game.state,industrial,part6CopperSite.countryId,part6Pipeline.factoryId,part6Pipeline.batchId);
const part6PostDelivery=runtime.countryResourceState(part6CopperSite.countryId);
const part6Flow=part6PostDelivery.industrialNetwork?.siteFlowLedger?.find(item=>String(item.batchId)===String(part6Pipeline.batchId));
const part6CompletedDelivery=(part6PostDelivery.industrialNetwork?.deliveries||[]).find(item=>String(item.shipmentId)===String(part6FactoryShipment.shipmentId));
assert.equal(part6CompletedDelivery?.processingStatus,'PROCESSED','Part 6 output must commit after its calendar finish date');
assert.ok(Object.keys(part6CompletedDelivery?.processing?.outputs||{}).some(key=>Number(part6PostDelivery.inventory?.[key])>0),
  'Part 6 finished products must enter the owning country inventory');
assert.ok(part6Flow?.stages?.some(step=>step.stage==='PROCESSING'&&step.status==='COMPLETED'));
assert.ok((part6PostDelivery.industrialNetwork?.siteExecutions||[]).some(item=>
  item.siteId===part6CopperSite.siteId&&item.batchId===part6Pipeline.batchId&&item.occurrenceKey===part6Pipeline.occurrenceKey),
  'Part 6 industrial ledger must retain the exact site, batch and occurrence identities');


if(nativeFetch)globalThis.fetch=nativeFetch;
// This completion line is reached only after the real site pipeline assertions above pass.
console.log('OMEGA RESOURCE JSON -> MINE -> BATCH -> WAREHOUSE -> FACTORY EVENT TEST PASSED');