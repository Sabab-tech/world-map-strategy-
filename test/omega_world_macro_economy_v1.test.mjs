import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
const source=readFileSync('omega_world_macro_economy_runtime_v1.js','utf8');
const rules=JSON.parse(readFileSync('omega_world_macro_economy_rules_v1.json','utf8'));
const baselines=JSON.parse(readFileSync('omega_world_macro_economy_baselines_v1.json','utf8'));
const commodityResources=JSON.parse(readFileSync('omega_world_macro_commodity_resource_exposure_v1.json','utf8'));
const DAY=86400000;
function createHarness(){
  const profiles=Object.entries(baselines.countries).map(([id,row])=>({
    iso3:id,countryCode:row.iso2||id,economyKey:'ECON_'+id,name:row.countryName,
    profileStatus:'OBSERVED',indicators:{gdpCurrentUsd:row.metrics.gdpCurrentUsd.value}
  }));
  const byId=new Map(profiles.map(p=>[p.iso3,p]));
  const root={simulation:{turn:0,session:{playerCountryId:'BGD'}},economy:{},trade:{},foreign:{},politics:{},security:{},finance:{}};
  for(const p of profiles)root.economy[p.economyKey]={gdp:byId.get(p.iso3).indicators.gdpCurrentUsd};
  const finalizers=new Map(),eventHandlers=new Map(),queued=[];
  const simulation={world:{state:root},clock:{turn:0},getPlayerCountryId:()=> 'BGD',
    registerTurnFinalizer(id,fn,opts){finalizers.set(id,{fn,opts});return()=>finalizers.delete(id);}};
  const scheduler={registerEventHandler(type,id,fn,opts){eventHandlers.set(id,{type,fn,opts});return()=>eventHandlers.delete(id);},
    enqueueEvent(event){queued.push(event);return{status:'QUEUED'};}};
  const financeCalls=[];
  const finance={resolveCountry(value){const raw=String(value||'').toUpperCase();return byId.get(raw)||profiles.find(p=>p.countryCode===raw||p.economyKey===raw)||null;},
    getProfiles:()=>profiles,getPlayerCountry:()=>byId.get('BGD'),getFinanceState(id){const marker=root.economy[byId.get(String(id).toUpperCase())?.economyKey]?.nationalMacroGdpStateV1;return marker?{lastProcessedTurn:marker.lastAppliedTurn}:null;},
    applyWorldMacroGdp(id,rate,ctx){financeCalls.push({id,rate,ctx});const economy=root.economy[byId.get(String(id).toUpperCase())?.economyKey];if(!economy)return{status:'UNAVAILABLE'};const marker=economy.nationalMacroGdpStateV1||{lastAppliedTurn:0,appliedShockIds:[]};if(ctx.turn<=marker.lastAppliedTurn)return{status:'DUPLICATE'};let gdp=economy.gdp,last=marker.lastAppliedTurn;const rates=new Map((ctx.growthSlices||[]).map(x=>[x.turn,x.annualGrowthPct]));const shocks=new Map((ctx.levelShocks||[]).map(x=>[x.turn,x]));let applied=marker.appliedShockIds.slice();for(let t=last+1;t<=ctx.turn;t++){const shock=shocks.get(t);if(shock&&!applied.includes(shock.eventId)){gdp*=1-shock.percent/100;applied.push(shock.eventId);}const r=rates.get(t)??rate;gdp*=Math.pow(1+r/100,ctx.stepDurationMs/ctx.annualizationMs);}economy.gdp=gdp;economy.nationalMacroGdpStateV1={lastAppliedTurn:ctx.turn,appliedShockIds:applied};return{status:ctx.turn-last>1?'CAUGHT_UP':'APPLIED',gdpAfter:gdp};}};
  const context={console,Promise,Math,Number,String,Object,Array,Map,Set,Date,JSON,WeakMap,CustomEvent:class{constructor(type,options={}){this.type=type;this.detail=options.detail||{};}},addEventListener(){},dispatchEvent(){return true;},
    fetch:async url=>{const file=String(url);if(file.includes('omega_world_macro_economy_rules_v1.json'))return{ok:true,json:async()=>rules};if(file.includes('omega_world_macro_economy_baselines_v1.json'))return{ok:true,json:async()=>baselines};if(file.includes('omega_world_macro_commodity_resource_exposure_v1.json'))return{ok:true,json:async()=>commodityResources};throw new Error('Unexpected fetch '+file);},
    Omega:{Simulation:simulation,WorldSimulationScheduler:scheduler},OmegaFinanceMinistry:finance,Game:{state:root},gameState:root};
  context.window=context;context.globalThis=context;
  vm.runInNewContext(source,context,{filename:'omega_world_macro_economy_runtime_v1.js'});
  return{context,root,profiles,finalizers,eventHandlers,queued,financeCalls,api:context.Omega.WorldMacroEconomy};
}
test('one existing Simulation finalizer registers a shared macro model for exactly 197 country inputs',async()=>{
  const h=createHarness();const diagnostics=await h.api.init();
  assert.equal(diagnostics.countryCount,197);assert.equal(diagnostics.indicatorCount,8);
  assert.equal(diagnostics.indicatorWeights,100);assert.equal(diagnostics.singleClockFinalizerRegistered,true);
  assert.equal(h.finalizers.size,1);assert.equal(h.eventHandlers.size,1);
});
test('weighted indicators renormalize missing components and UNOBSERVED never becomes zero',async()=>{
  const h=createHarness();await h.api.init();
  const profile={metrics:{industryValueAddedPctGdp:{value:25,year:2024,sourceStatus:'SOURCE_OBSERVATION'},manufacturingValueAddedPctGdp:{value:null,year:null,sourceStatus:'MISSING'},electricityAccessPct:{value:null,year:null,sourceStatus:'MISSING'}}};
  const indicator=h.api.scoreIndicator(profile,rules.indicators[0]);
  assert.equal(indicator.value,50);assert.equal(indicator.availability,'AVAILABLE');assert.equal(indicator.coverageWeightPct,45);
  const none={metrics:{}};const absent=h.api.scoreIndicator(none,rules.indicators[0]);
  assert.equal(absent.value,null);assert.equal(absent.availability,'UNOBSERVED');
  const combined=h.api.weightedIndicatorScore({
    industrialProductionCapacity:{value:80},investmentAndCapitalFormation:{value:60},
    internationalTradeAndExports:{value:null},energyAndInfrastructure:{value:null},
    workforceAndProductivity:{value:null},fiscalAndPublicDebtStability:{value:null},
    inflationAndCurrencyStability:{value:null},politicalAndSecurityStability:{value:null}
  });
  assert.equal(combined.availableWeightPct,32);assert.equal(combined.value,71.25);
});
test('daily and monthly growth rates are compounded derivatives of the annual rate',async()=>{
  const h=createHarness();await h.api.init();const rate=3;
  assert.ok(Math.abs(h.api.annualDailyRate(rate)-(Math.pow(1+rate/100,1/365)-1))<1e-14);
  assert.ok(Math.abs(h.api.annualMonthlyRate(rate)-(Math.pow(1+rate/100,30.4375/365)-1))<1e-14);
});
test('one global pass updates 196 NPC GDP profiles, preserves the player and transmits war and commodity exposure',async()=>{
  const h=createHarness();await h.api.init();
  h.root.simulation.turn=1;
  h.root.foreign.PAK={relations:{IND:{status:'WAR',war_state:true}}};
  h.root.trade.IND={globalTradeLedger:{settlements:[{settlementId:'OIL-SET-1',status:'SETTLED',turn:1,resourceId:'crude_oil',buyerCountryId:'IND',sellerCountryId:'SAU',buyerValue:500,sellerValue:450}]}};
  const result=await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(result.countryCount,197);assert.equal(result.updatedNpcGdpCountries,196);
  assert.equal(result.playerCountrySkipped,1);assert.equal(h.financeCalls.length,196);
  assert.equal(h.financeCalls.some(row=>row.id==='BGD'),false);
  assert.equal(h.api.getWorldBoard().length,197);
  const afghanistan=h.api.getCountryOverview('AFG');
  assert.ok(afghanistan.activeEvents.some(row=>row.role==='BORDER_NEIGHBOR'),'a documented neighbouring country receives a regional event exposure');
  const saudi=h.api.getCountryOverview('SAU'),india=h.api.getCountryOverview('IND');
  assert.ok(saudi.activeEvents.some(row=>row.role==='SETTLED_TRADE_PARTNER'));
  assert.ok(india.activeEvents.some(row=>row.role==='TARGET'));
  assert.ok(saudi.commodityGrowthModifierAnnualPct>india.commodityGrowthModifierAnnualPct,
    'settled exporters receive a different commodity-price transmission from importers');
  assert.ok(h.root.worldMacroEconomyV1.commodityIndexes.CRUDE_OIL.index>100);
  const duplicate=await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  assert.equal(duplicate.status,'DUPLICATE');
  assert.equal(h.financeCalls.length,196);
});
test('macro checkpoints, event IDs and Finance GDP markers survive a JSON save/load round-trip',async()=>{
  const first=createHarness();await first.api.init();
  first.root.foreign.PAK={relations:{IND:{status:'WAR',war_state:true}}};
  first.root.simulation.turn=4;
  await first.api.runCommittedTurn({turn:4,stepDurationMs:DAY,state:first.root});
  const saved=JSON.parse(JSON.stringify(first.root));
  assert.ok(saved.worldMacroEconomyV1);
  assert.equal(saved.worldMacroEconomyV1.lastProcessedTurn,4);
  assert.ok(saved.worldMacroEconomyV1.seenEventIds.length>0);
  assert.ok(saved.economy.ECON_IND.nationalMacroGdpStateV1);
  assert.ok(saved.economy.ECON_IND.nationalMacroGdpStateV1.lastAppliedTurn>0);
  const second=createHarness();await second.api.init();
  for(const key of Object.keys(second.root))delete second.root[key];
  Object.assign(second.root,saved);
  const before=second.root.economy.ECON_IND.gdp;
  const duplicate=await second.api.runCommittedTurn({turn:4,stepDurationMs:DAY,state:second.root});
  assert.equal(duplicate.status,'DUPLICATE');
  assert.equal(second.root.economy.ECON_IND.gdp,before);
  assert.equal(second.financeCalls.length,0);
  assert.equal(second.root.worldMacroEconomyV1.lastProcessedTurn,4);
  assert.ok(second.root.worldMacroEconomyV1.events.some(row=>row.kind==='WAR'));
});
test('stored Macro Stability policy adjustment is composed into the one annual NPC growth rate',async()=>{
  const h=createHarness();await h.api.init();
  h.root.finance.ECON_IND={macroStability:{lastAppliedGrowthAdjustmentPct:1.25,lastProcessedTurn:0}};
  h.root.simulation.turn=1;
  const result=await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  assert.equal(result.updatedNpcGdpCountries,196);
  const row=h.api.getCountryOverview('IND');
  assert.equal(row.macroStabilityGrowthModifierAnnualPct,1.25);
  const expected=Math.max(-12,Math.min(15,row.baseAnnualGrowthPct+row.indexGrowthAdjustmentAnnualPct+1.25+row.eventGrowthModifierAnnualPct+row.commodityGrowthModifierAnnualPct));
  assert.ok(Math.abs(row.annualGrowthPct-expected)<0.00011);
});
test('queued world events are persistent and duplicate event IDs do not create duplicate effects',async()=>{
  const h=createHarness();await h.api.init();
  const handler=[...h.eventHandlers.values()][0].fn;
  const event={eventId:'SANCTION-ONE',eventType:'SANCTION_IMPOSED',simulationTurn:3,payload:{sourceCountryId:'USA',targetCountryId:'CHN',severity:80,durationTurns:12}};
  const first=handler(event,{turn:3,state:h.root}),second=handler(event,{turn:3,state:h.root});
  assert.equal(first.status,'RECORDED');assert.equal(second.status,'DUPLICATE');
  assert.equal(h.root.worldMacroEconomyV1.events.length,1);
  assert.ok(h.root.worldMacroEconomyV1.seenEventIds.includes('SANCTION-ONE'));
});
test('war ending removes the active penalty and leaves only the bounded recovery window',async()=>{
  const h=createHarness();await h.api.init();h.root.foreign.PAK={relations:{IND:{status:'WAR',war_state:true}}};
  h.root.simulation.turn=1;await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  h.root.simulation.turn=2;await h.api.runCommittedTurn({turn:2,stepDurationMs:DAY,state:h.root});
  const store=h.root.worldMacroEconomyV1;assert.equal(store.events.length,1);
  delete h.root.foreign.PAK;
  h.root.simulation.turn=3;await h.api.runCommittedTurn({turn:3,stepDurationMs:DAY,state:h.root});
  assert.equal(store.events[0].status,'ENDED');assert.equal(store.events[0].endTurn,2);
  const row=h.api.getCountryOverview('PAK');
  assert.equal(row.activeEvents.length,0);
  assert.ok(row.recoveryModifierAnnualPct>0);
});

test('country resource endowment modifies only supply-potential exposure; all six modelled market indices are published',async()=>{
  const h=createHarness();const diagnostics=await h.api.init();
  assert.equal(commodityResources.metadata.countryCount,197);
  assert.equal(diagnostics.commodityExposureCoverage.CRUDE_OIL.observedCountries,24);
  h.root.simulation.turn=1;
  const result=await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  assert.equal(result.updatedNpcGdpCountries,196);
  const saudi=h.api.getCountryOverview('SAU');
  const crude=saudi.commodityExposure.find(row=>row.groupId==='CRUDE_OIL');
  assert.equal(crude.producerPotentialScore,45);
  assert.equal(crude.producerEvidenceStatus,'OBSERVED_RESOURCE_ENDOWMENT');
  assert.equal(crude.producerEvidenceSource,'resource_country_resource_context_index.json');
  assert.equal(saudi.globalCommodityIndexes.CRUDE_OIL.index,100);
  assert.equal(Object.keys(saudi.globalCommodityIndexes).length,6);
  assert.ok(crude.availability.includes('RESOURCE'));
  assert.equal(Object.hasOwn(crude,'exportUsd'),false,'resource endowment is not fabricated export value');
});
test('regional tension score creates a bounded escalation-risk event but never declares war without war-state evidence',async()=>{
  const h=createHarness();await h.api.init();
  assert.equal(h.api.relationTensionScore({border_tension:95,military_threat:90,overall:10,trust:10,political:10}),92.25);
  h.root.relations.IND={PAK:{border_tension:95,military_threat:90,overall:10,trust:10,political:10,war_state:false,sanctions:false}};
  h.root.military.IND={readiness:90};h.root.military.PAK={readiness:90};
  h.root.simulation.turn=1;
  await h.api.runCommittedTurn({turn:1,stepDurationMs:DAY,state:h.root});
  const events=h.root.worldMacroEconomyV1.events;
  const escalation=events.find(row=>row.eventType==='MILITARY_ESCALATION_RISK');
  assert.ok(escalation,JSON.stringify(events));
  assert.ok(escalation.tensionScore>=85);
  assert.equal(events.some(row=>row.eventType==='WAR_DECLARED'),false);
  assert.equal(h.root.foreign.IND,undefined);
  assert.ok(h.api.getCountryOverview('IND').activeEvents.some(row=>row.eventType==='MILITARY_ESCALATION_RISK'));
});
