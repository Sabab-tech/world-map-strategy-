import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source=fs.readFileSync(new URL('../opponent_country_rules.js',import.meta.url),'utf8');

const countries=JSON.parse(fs.readFileSync(new URL('../countries.json',import.meta.url),'utf8'));
const coreCountryContext=JSON.parse(fs.readFileSync(new URL('../resource_country_resource_context_index.json',import.meta.url),'utf8'));
const countryManifest=JSON.parse(fs.readFileSync(new URL('../minister_country_roster_manifest_v1.json',import.meta.url),'utf8'));
const populationData=JSON.parse(fs.readFileSync(new URL('../population.json',import.meta.url),'utf8'));
const economyData=JSON.parse(fs.readFileSync(new URL('../economy.json',import.meta.url),'utf8'));
const citiesData=JSON.parse(fs.readFileSync(new URL('../cities.json',import.meta.url),'utf8'));
const relationsData=JSON.parse(fs.readFileSync(new URL('../relations.json',import.meta.url),'utf8'));

let resourceRuntime={
  production:{crude_oil:80},
  consumption:{crude_oil:100},
  reserves:{crude_oil:30},
  inventory:{crude_oil:20}
};

const queued=[],actions=new Map(),handlers=new Map(),listeners=new Map();let fetchCount=0;
const state={
  simulation:{turn:1,session:{playerCountryId:'AAA'}},
  population:{BD:{labor:{available:100,skilled:50}}},
  resource:{BD:{demand:{total:100,food:100,energy:100},supply:{effective:80,total:80,food:80,energy:80},inventory:20,reserve:30}},
  economy:{BD:{consumerDemand:{value:100,trend:'RISING'},investmentDemand:{value:100,trend:'RISING'},output:90,revenue:100,expenditure:80}},
  cities:{BD:{housing:{required:100,available:80}}},
  industry:{BD:{inputs:{required:80,available:60},demand:100,effectiveCapacity:120,currentOutput:90,capacity:120,output:90}},
  infrastructure:{BD:{load:80,capacity:120}},
  finance:{BD:{revenue:100,expenditure:80,capitalAvailable:50,operationalRequirement:40,liquidity:100}},
  trade:{BD:{imports:40,exports:20,externalDemand:80,currentExports:20,routeCapacity:100,routeLoad:20}},
  interior:{BD:{stability:{trend:'STABLE'},corruption:{trend:'STABLE'},serviceCapacity:100}},
  defense:{BD:{threatLevel:{trend:'LOW'},readiness:{trend:'RISING'}}},
  technology:{BD:{capability:{trend:'STABLE'},r_and_d:{trend:'RISING'}}},
  health:{BD:{capacity:100,pressure:{trend:'STABLE'},demand:100}},
  education:{BD:{capacity:100,demand:100}},
  projects:{BD:{maintenanceBacklog:{trend:'STABLE'}}},
  relations:{BD:{foreignTension:{trend:'STABLE'}}},
  events:[]
};

const fake={
  console:{log(){},error(){}},Map,Set,WeakMap,Object,Array,Number,String,JSON,Promise,Math,Date,
  CustomEvent:class{constructor(type,init={}){this.type=type;this.detail=init.detail;}},
  addEventListener(type,fn){const a=listeners.get(type)||[];a.push(fn);listeners.set(type,a);},
  dispatchEvent(event){for(const fn of listeners.get(event.type)||[])fn(event);return true;},
  fetch:async url=>{fetchCount++;const source=String(url).split('?')[0];const data=source.endsWith('resource_country_resource_context_index.json')?coreCountryContext:
      source.endsWith('minister_country_roster_manifest_v1.json')?countryManifest:countries;return{ok:true,json:async()=>data};},
  Game:{state},
  ResourceMinistryEngine:{getIntegratedResourceState(){return resourceRuntime;}},
  Omega:{
    Simulation:{clock:{turn:1},getPlayerCountryId(){return'AAA';},enqueueCommand(c){queued.push(c);return c;}},
    MinistryInteroperability:{
      registerAction(id,d){actions.set(id,d);return d;},
      registerCommandHandler(id,owner,fn){handlers.set(id,{owner,fn});return{id,owner};}
    }
  }
};

vm.createContext(fake);
vm.runInContext(source,fake,{filename:'opponent_country_rules.js'});
const api=fake.Omega.OpponentCountryRules;

assert.equal(api.VERSION,'4.5.0');
const readyListeners=listeners.get('OMEGA_READY')||[];
assert.equal(readyListeners.length,1,'opponent rules must subscribe to the canonical browser-ready lifecycle');
await Promise.all(readyListeners.map(listener=>listener({type:'OMEGA_READY'})));
assert.equal(api.diagnostics().initialized,true,'OMEGA_READY must initialize NPC decision handlers');
assert.ok(api.diagnostics().registeredCommands>0,'NPC command handlers must bind before the scheduler queues decisions');
await api.initialize({fetchCountries:true});
const coreCountryIds=await api.listCountryIds();
assert.equal(coreCountryContext.countryCount,197,'the supporting core resource context remains scoped to 197 countries');
assert.equal(countryManifest.counts.countryEntities,197,'the single minister manifest must declare exactly 197 gameplay country identities');
assert.equal(coreCountryIds.length,197,'NPC country list must contain exactly the 197 playable core countries');
assert.equal(new Set(coreCountryIds).size,197,'NPC country IDs must be unique');
assert.ok(coreCountryIds.includes('BD'),'Bangladesh must resolve into the playable core roster');
assert.ok(!coreCountryIds.includes('AX'),'territory-only Åland identity must not become an NPC country');
assert.equal(api.instance.idr.resolve('ALA')?.id,'AX','geographic identity lookup must still resolve excluded territory aliases');
assert.equal(api.listActors('COUNTRY').length,197,'the NPC country actor registry must contain only playable core countries');
const excludedTerritory=await api.evaluateCountry('AX',1);
assert.equal(excludedTerritory.status,'SKIPPED','territory-only identities must never receive NPC policy evaluation');
assert.equal(excludedTerritory.reason,'COUNTRY_NOT_IN_CORE_GAME_ROSTER');
const queuedBeforeExcludedAction=queued.length;
assert.equal(api.queueDecision({countryId:'AX',scenarioId:'RESOURCE_DEFICIT',decisionId:'EXCLUDED-TERRITORY'},1),null,
  'territory-only identities must not be able to enter the NPC command queue');
assert.equal(queued.length,queuedBeforeExcludedAction,'rejected non-core actions must not enqueue a command');
assert.equal(api.diagnostics().countryRoster.playableCoreCount,197);
assert.equal(api.diagnostics().countryRoster.authority,'minister_country_roster_manifest_v1.json');
assert.equal(api.getDataset('countryManifest').counts.countryEntities,197,'the authoritative manifest must load as a required runtime dataset');
const fetchesBeforeOptional=fetchCount;
await Promise.all([api.loadDataset('population'),api.loadDataset('population')]);
assert.equal(fetchCount-fetchesBeforeOptional,1,'same dataset concurrent load is shared');
assert.equal(api.releaseDataset('population'),true);
assert.equal(api.getDataset('population'),undefined);
const originalFetch=api.instance.gw.fetch;
let resolveSharedFetch;
api.instance.gw.fetch=()=>new Promise(resolve=>{resolveSharedFetch=resolve;});
const internalSharedLoad=api.instance.gw.load('industry',{copy:false});
const publicSharedLoad=api.instance.gw.load('industry',{copy:true});
resolveSharedFetch({ok:true,json:async()=>({records:[{id:'SHARED'}]})});
const [internalSharedValue,publicSharedValue]=await Promise.all([internalSharedLoad,publicSharedLoad]);
publicSharedValue.records.push({id:'PUBLIC_MUTATION'});
assert.equal(internalSharedValue.records.length,1,'public callers must receive a defensive copy even when sharing an internal load');
api.releaseDataset('industry');
let releaseDelayedFetch;
api.instance.gw.fetch=()=>new Promise(resolve=>{releaseDelayedFetch=resolve;});
const releasedInFlight=api.loadDataset('industry');
assert.equal(api.releaseDataset('industry'),true,'releasing a pending dataset should invalidate its request');
releaseDelayedFetch({ok:true,json:async()=>({records:[{id:'STALE'}]})});
assert.equal(await releasedInFlight,undefined,'a released request must not publish its stale result');
assert.equal(api.getDataset('industry'),undefined,'a released request must not repopulate the cache');
api.instance.gw.fetch=originalFetch;
api.setDataset('countries',countries);
api.setDataset('population',populationData);
api.setDataset('economy',economyData);
api.setDataset('cities',citiesData);
api.setDataset('relations',relationsData);
assert.ok(api.instance.gw.c.size<=7,'the source gateway must retain the three required identity/roster datasets and four optional working datasets');
api.setDataset('industry',{records:[{countryCode:'BD',output:1},{countryCode:'US',output:2}]});
assert.ok(api.instance.gw.c.size<=7,'new datasets must evict the least-recent optional dataset instead of accumulating');
const indexedIndustry=api.instance.gw.peek('industry');
const indexBuildsBefore=api.diagnostics().countryRecordIndex.buildCount;
assert.strictEqual(api.instance.gw.findCountryRecord(indexedIndustry,['BD']),indexedIndustry.records[0]);
assert.strictEqual(api.instance.gw.findCountryRecord(indexedIndustry,['US']),indexedIndustry.records[1]);
assert.equal(api.diagnostics().countryRecordIndex.buildCount,indexBuildsBefore+1,
  'a dataset country-row index should be built once and reused instead of rescanning records per country');
assert.equal(api.getDataset('population'),undefined,'the oldest optional dataset should be evicted from the bounded working set');
api.setDataset('population',populationData);
api.setDataset('economy',economyData);

const bd=await api.evaluateCountry('BD',1);
assert.equal(bd.status,'COMPLETE');
assert.equal(bd.datasetObservations.population_2015.status,'AVAILABLE');
assert.equal(bd.datasetObservations.annual_growth_rate.status,'AVAILABLE');
assert.equal(bd.datasetObservations.gdp.status,'AVAILABLE');
assert.equal(bd.signals.POPULATION.value,populationData.BANGLADESH.population_2015);
assert.equal(bd.signals.POPULATION_GROWTH.value,populationData.BANGLADESH.annual_growth_rate);
assert.equal(bd.signals.GDP_GROWTH.value,economyData.BANGLADESH.gdp_growth);
assert.equal(bd.signals.INFLATION.value,economyData.BANGLADESH.inflation);
assert.equal(bd.signals.UNEMPLOYMENT.value,economyData.BANGLADESH.unemployment_rate);
assert.equal(bd.signals.FOREIGN_CURRENCY.value,economyData.BANGLADESH.reserves);
assert.equal(bd.signals.POPULATION.provenance.authoritative,false);
const unchangedTraceBefore=api.getTrace().filter(x=>x.layer==='L03_WORLD_STATE_KERNEL'&&x.countryId==='BD').length;
const unchangedRun=await api.evaluateCountry('BD',2);
assert.equal(unchangedRun.status,'SKIPPED','unchanged country evidence must not trigger another deep review');
assert.equal(unchangedRun.reason,'NOT_DUE');
assert.equal(api.getTrace().filter(x=>x.layer==='L03_WORLD_STATE_KERNEL'&&x.countryId==='BD').length,unchangedTraceBefore,
  'an unchanged country must be skipped before snapshot hydration and dataset scans');

const deficit=bd.runtimeAnalysis.measurements.find(x=>x.kind==='RESOURCE_FLOW'&&x.resourceId==='crude_oil');
assert.ok(deficit);
assert.equal(deficit.status,'DEFICIT');
assert.equal(deficit.required,100);
assert.equal(deficit.available,80);
assert.equal(deficit.gap,20);
assert.equal(deficit.candidates[0].action,'IMPORT');
assert.equal(deficit.candidates[0].quantity,20);

resourceRuntime={production:{crude_oil:120},consumption:{crude_oil:100},reserves:{crude_oil:30},inventory:{crude_oil:20}};
const bdVersionBefore=api.getCountrySourceVersion('BD'),usVersionBefore=api.getCountrySourceVersion('US');
fake.dispatchEvent(new fake.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',{detail:{countryId:'BD'}}));
assert.notEqual(api.getCountrySourceVersion('BD'),bdVersionBefore,'a source event must advance only the affected country version');
assert.equal(api.getCountrySourceVersion('US'),usVersionBefore,'unrelated country evidence must remain valid');
const conflictCountryIds=(await api.listCountryIds()).filter(id=>id!=='BD').slice(0,2);
assert.equal(conflictCountryIds.length,2);
const conflictVersions=conflictCountryIds.map(id=>api.getCountrySourceVersion(id));
const bdBeforeConflict=api.getCountrySourceVersion('BD');
fake.dispatchEvent(new fake.CustomEvent('OMEGA_BORDER_CONFLICT_ESCALATED',{detail:{payload:{affectedCountryIds:conflictCountryIds}}}));
conflictCountryIds.forEach((id,index)=>assert.notEqual(api.getCountrySourceVersion(id),conflictVersions[index],
  'a security event must invalidate every affected country'));
assert.equal(api.getCountrySourceVersion('BD'),bdBeforeConflict,
  'a conflict between other countries must not invalidate Bangladesh intelligence');
const surplusRun=await api.evaluateCountry('BD',2);
assert.equal(surplusRun.status,'COMPLETE','changed country evidence must trigger immediate re-analysis');
const surplus=surplusRun.runtimeAnalysis.measurements.find(x=>x.kind==='RESOURCE_FLOW'&&x.resourceId==='crude_oil');
assert.equal(surplus.status,'SURPLUS');
assert.equal(surplus.candidates[0].action,'EXPORT');
assert.equal(surplus.candidates[0].quantity,20);

resourceRuntime={production:{crude_oil:100},consumption:{crude_oil:100},reserves:{crude_oil:30},inventory:{crude_oil:20}};
fake.dispatchEvent(new fake.CustomEvent('OMEGA_RESOURCE_ECONOMY_UPDATED',{detail:{countryId:'BD'}}));
const balancedRun=await api.evaluateCountry('BD',3);
assert.equal(balancedRun.status,'COMPLETE','the next real change must release the review gate');
const balanced=balancedRun.runtimeAnalysis.measurements.find(x=>x.kind==='RESOURCE_FLOW'&&x.resourceId==='crude_oil');
assert.equal(balanced.status,'BALANCED');
assert.equal(balanced.candidates[0].action,'HOLD');
assert.equal(balanced.candidates[0].quantity,0);
const unchangedAgain=await api.evaluateCountry('BD',4);
assert.equal(unchangedAgain.status,'SKIPPED','a second unchanged review must remain asleep until the next due turn or source event');
let periodicProfileRefreshes=[];
fake.OmegaCountryBehaviorEngine={invalidateCountry(countryId){periodicProfileRefreshes.push(countryId);return 1;}};
const periodicReviewTurn=api.instance.scheduler.nextDue.get('BD');
const periodicReview=await api.evaluateCountry('BD',periodicReviewTurn);
assert.equal(periodicReview.status,'COMPLETE','the periodic fallback must still refresh legacy state changes');
assert.deepEqual(periodicProfileRefreshes,['BD'],
  'a due review with no source event must evict only that country profile so silent legacy state changes are visible');

const runtimeDecision=bd.decisions.find(x=>x.decisionOrigin==='RUNTIME_CALCULATION'&&x.runtimeMeasurement?.kind==='RESOURCE_FLOW');
assert.ok(runtimeDecision);
assert.equal(runtimeDecision.selectedActions[0],'IMPORT');

const importedScenario=runtimeDecision.scenarioId;
assert.ok(api.SCENARIO_REGISTRY.some(x=>x.id===importedScenario));
const importHandler=handlers.get('OCR_V42_'+importedScenario);
assert.ok(importHandler);

const txStore=new Map();
const tx={get(k){return txStore.get(k);},set(k,v){txStore.set(k,v);}};
const runtimeHandled=importHandler.fn({
  commandId:'runtime-import-test',
  countryId:'BD',
  sourceMinistryId:importHandler.owner,
  payload:{opponentDecision:runtimeDecision}
},{stateTransaction:tx,simulationTurn:1,emitEvent(){}});
assert.equal(runtimeHandled.accepted,true);
assert.equal(runtimeHandled.batch.executionApplied,false);
assert.equal(runtimeHandled.batch.plans[0].transactionId!==undefined,true);
assert.equal(runtimeHandled.batch.plans[0].quantity,20);
assert.equal(runtimeHandled.batch.plans[0].stateMutationAuthority,false);
assert.equal(runtimeHandled.batch.plans[0].requirements.amountKnown,true);
assert.ok(txStore.has(importHandler.owner+'.executionOrders'));

const projectDecision={
  decisionId:'DEC-PROJECT-1',countryId:'BD',simulationTurn:4,scenarioId:'FACTORY_EXPANSION',
  selectedActions:['DOMESTIC_EXPANSION'],evidence:{test:true}
};
const projectHandler=handlers.get('OCR_V42_FACTORY_EXPANSION');
assert.ok(projectHandler);
const projectHandled=projectHandler.fn({countryId:'BD',sourceMinistryId:projectHandler.owner,payload:{opponentDecision:projectDecision}},
  {stateTransaction:tx,simulationTurn:4,emitEvent(){}});
assert.equal(projectHandled.accepted,true);
assert.equal(projectHandled.batch.executionApplied,false);
assert.equal(projectHandled.batch.plans[0].stateMutationAuthority,false);
assert.ok(txStore.has('projects.executionOrders'));

const outcome=api.handleOutcome({countryId:'BD',projectId:projectHandled.batch.plans[0].projectId,status:'COMPLETED',eventType:'OMEGA_PROJECT_COMPLETED',impactedNodes:['industry'],affectedActors:['AAA']});
assert.ok(outcome.dirty.includes('OUTPUT'));
assert.ok(outcome.affectedActors.includes('AAA'));

const trace=api.getTrace();
assert.ok(trace.some(x=>x.layer==='L26_EVIDENCE_TRACE'));
assert.ok(!trace.some(x=>x.type==='RUNTIME_COVERAGE'));

const trimmedSnapshot=api.saveState();
assert.ok(trimmedSnapshot.datasets.datasets.countries);
assert.ok(trimmedSnapshot.datasets.datasets.coreCountries,'save snapshots must preserve the authoritative playable core roster');
for(const key of ['population','economy','cities','relations'])assert.equal(trimmedSnapshot.datasets.datasets[key],undefined);
const diagnostics=api.diagnostics();
assert.equal(diagnostics.layers,28);
assert.ok(diagnostics.executedLayers>0 && diagnostics.executedLayers<=diagnostics.layers);
assert.ok(diagnostics.unexecutedLayers>=0);
assert.ok(diagnostics.runtimeCalculation.enginePresent);
assert.ok(diagnostics.approvedPolicyLayer.scenarioRules>=20);
assert.equal(diagnostics.approvedPolicyLayer.numericStateTransitions,0);
assert.equal(diagnostics.dataTruth.syntheticFallbackTraceEntries,0);

const originalRuntimeAnalyze=api.instance.runtimeFlow.analyze.bind(api.instance.runtimeFlow);
let skippedRuntimeAnalysisCalls=0;
api.instance.scheduler.dirty.delete('BD');
// This test deliberately creates an unchanged scheduler baseline after the
// earlier outcome test invalidated BD. Clearing the dirty set alone is not
// sufficient: the source-version watermarks must match the current version.
const unchangedSourceToken=api.instance.scheduler.sourceToken('BD');
api.instance.scheduler.observedCountrySourceVersions.set('BD',unchangedSourceToken.countryVersion);
api.instance.scheduler.observedGlobalSourceVersions.set('BD',unchangedSourceToken.globalVersion);
api.instance.scheduler.initializedCountries.add('BD');
api.instance.scheduler.nextDue.set('BD',20);
const originalSnap=api.instance.kernel.snap.bind(api.instance.kernel);
const originalGraphBuild=api.instance.graph.build.bind(api.instance.graph);
let skippedSnapshotCalls=0,skippedGraphBuildCalls=0;
api.instance.kernel.snap=(...args)=>{skippedSnapshotCalls++;return originalSnap(...args);};
api.instance.graph.build=(...args)=>{skippedGraphBuildCalls++;return originalGraphBuild(...args);};
api.instance.runtimeFlow.analyze=(...args)=>{skippedRuntimeAnalysisCalls++;return originalRuntimeAnalyze(...args);};
const skippedRun=await api.evaluateCountry('BD',19);
assert.equal(skippedRun.status,'SKIPPED');
assert.equal(skippedRuntimeAnalysisCalls,0,'unscheduled countries must skip expensive resource-flow analysis');
assert.equal(skippedSnapshotCalls,0,'unscheduled countries must return before country snapshot hydration');
assert.equal(skippedGraphBuildCalls,0,'unscheduled countries must not rebuild the dependency graph');
api.instance.graph.build=originalGraphBuild;
api.instance.kernel.snap=originalSnap;
api.instance.runtimeFlow.analyze=originalRuntimeAnalyze;
assert.equal(api.markDirty('BD',['OUTPUT'],'TEST_SOURCE_UPDATE'),true);
assert.equal(api.instance.runs.has('BD'),false,'dirty state must evict the stale country analysis');
api.instance.kernel.hyd.set('BD',{turn:18});
assert.equal(api.markDirty('BD',['RESOURCE_STOCK'],'TEST_INVENTORY_UPDATE'),true);
assert.equal(api.instance.kernel.hyd.has('BD'),false,'dirty state must evict stale hydrated state');
const dirtyRun=await api.evaluateCountry('BD',19);
assert.equal(dirtyRun.status,'COMPLETE','a dirty country must be evaluated immediately');
api.instance.scheduler.nextDue.set('BD',99);
api.invalidateAllDerived();
assert.equal(api.instance.scheduler.last.size,0,'source invalidation must reset the previous evaluation clock');
const sourceRefreshRun=await api.evaluateCountry('BD',19);
assert.equal(sourceRefreshRun.status,'COMPLETE','a source revision must force recalculation even within the same game turn');

// A source change that arrives after the review captured its source token must
// survive that review's commit and make the next turn eligible.
assert.equal(api.markDirty('BD',['OUTPUT'],'TEST_IN_FLIGHT_SETUP'),true);
const inFlightSourceVersion=api.getCountrySourceVersion('BD');
const snapBeforeInFlight=api.instance.kernel.snap.bind(api.instance.kernel);
let inFlightEventDispatched=false;
api.instance.kernel.snap=(...args)=>{
  const snapshot=snapBeforeInFlight(...args);
  if(!inFlightEventDispatched){
    inFlightEventDispatched=true;
    fake.dispatchEvent(new fake.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',{detail:{countryId:'BD'}}));
  }
  return snapshot;
};
const inFlightRun=await api.evaluateCountry('BD',20);
api.instance.kernel.snap=snapBeforeInFlight;
assert.equal(inFlightRun.status,'COMPLETE','the active review must complete with its captured evidence');
assert.ok(inFlightEventDispatched,'the source event must occur during snapshot hydration');
assert.notEqual(api.getCountrySourceVersion('BD'),inFlightSourceVersion,'the mid-review event must advance the country source version');
assert.equal(api.instance.scheduler.dirty.has('BD'),true,'the in-flight source change must remain dirty after the old review commits');
assert.equal(api.instance.scheduler.nextDue.get('BD'),21,'the in-flight source change must schedule the next simulation turn');
const afterInFlightRun=await api.evaluateCountry('BD',21);
assert.equal(afterInFlightRun.status,'COMPLETE','the retained in-flight change must trigger the next-turn review');
assert.equal(api.instance.scheduler.dirty.has('BD'),false,'the follow-up review must consume the retained dirty state');

const stressCountryIds=coreCountryIds.slice(0,90);
let stressTurn=10;
for(const countryId of stressCountryIds)await api.evaluateCountry(countryId,stressTurn++);
assert.equal(api.instance.runs.size,64,'derived country analyses must stay within the LRU cache bound');
assert.equal(api.diagnostics().countryRunCacheLimit,64);
const saved=api.saveState();
assert.equal(saved.schemaVersion,6);
assert.equal(Object.keys(saved.runs||{}).length,0,'derived country analyses must not be written to autosaves');
assert.equal(Object.keys(saved.hydrated||{}).length,0,'hydrated source snapshots must not be written to autosaves');
api.loadState(saved);
assert.equal(api.instance.runs.size,0,'derived country analyses must be rebuilt after loading a save');
assert.equal(api.instance.kernel.hyd.size,0,'hydrated data must be rebuilt after loading a save');
assert.ok(saved.trace.length<=128,'only a small diagnostic trace window should be persisted');

console.log('OMEGA AUTONOMOUS WORLD CORE TEST PASSED');
console.log(JSON.stringify({
  geographyIdentities:countries.length,
  playableCoreCountries:coreCountryIds.length,
  activeScenarios:bd.scenarios.length,
  policyDecisions:bd.decisions.filter(x=>x.decisionOrigin!=='RUNTIME_CALCULATION').length,
  runtimeComparisons:diagnostics.runtimeCalculation.automaticComparisons,
  deficitAction:deficit.candidates[0].action,
  surplusAction:surplus.candidates[0].action,
  balancedAction:balanced.candidates[0].action,
  transactionQuantity:runtimeHandled.batch.plans[0].quantity,
  executedLayers:diagnostics.executedLayers,
  unexecutedLayers:diagnostics.unexecutedLayers
}));
