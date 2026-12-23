import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../omega_world_simulation_scheduler_v1.js',import.meta.url),'utf8');
function harness(count=197,existingState=null,userAgent='',evaluationCostMs=0){
 const ids=[],profiles=[],byId=new Map();
 for(let i=0;i<count;i++){const id=String.fromCharCode(65+Math.floor(i/26))+String.fromCharCode(65+i%26),row={countryCode:id,iso3:'X'+String(i).padStart(2,'0')};ids.push(id);profiles.push(row);byId.set(id,row);}
 const participants=new Map(),listeners=new Set(),evaluations=[],queued=[],handled=[],executionTrace=[];let yields=0,simulatedClock=0,handlerCostMs=0;
 const state=existingState||{simulation:{turn:0,session:{playerCountryId:'AA',status:'RUNNING'}},projects:{BB:{registry:[{projectId:'P1',autonomy:true,status:'UNDER_CONSTRUCTION'}]}},military:{CC:{trainingQueue:[{trainingId:'T1',status:'IN_TRAINING'}]}},trade:{}};
 const simulation={world:{state},clock:{turn:0,stepDurationMs:10000},getPlayerCountryId:()=>state.simulation.session?.playerCountryId||null,registerTurnParticipant(id,handler,options){participants.set(id,{handler,options});return()=>participants.delete(id);},events:{subscribe(type,handler){if(type==='*')listeners.add(handler);return()=>listeners.delete(handler);}}};
 let rosterCalls=0;
 const rules={async listCountryIds(){rosterCalls++;return ids;},async evaluateCountry(countryId,turn){evaluations.push({countryId,turn});executionTrace.push({type:'NPC_EVALUATION',countryId,turn});simulatedClock+=evaluationCostMs;return{status:'COMPLETE',decisions:[{decisionId:'D-'+countryId+'-'+turn,scenarioId:'RESOURCE_DEFICIT',priorityScore:1,selected:{action:'IMPORT'}}]};},queueDecision(decision,turn){queued.push({decisionId:decision.decisionId,turn});return{commandId:decision.decisionId};}};
 const sandbox={console,Promise,Map,Set,WeakMap,Object,Array,Number,String,Math,Date,JSON,performance:{now:()=>simulatedClock},...(userAgent?{navigator:{userAgent,deviceMemory:2,hardwareConcurrency:4}}:{}),Omega:{Simulation:simulation,OpponentCountryRules:rules},OmegaCountryRuntimeData:{resolveCountry(v){return byId.get(String(v).toUpperCase())||null;},listProfiles(){return profiles;}},Game:{state},addEventListener(){},removeEventListener(){},setTimeout(callback){yields++;queueMicrotask(callback);return 0;}};
 vm.runInNewContext(source,sandbox,{filename:'omega_world_simulation_scheduler_v1.js'});
 const scheduler=sandbox.Omega.WorldSimulationScheduler,participant=participants.get('omega.world-simulation.scheduler.v1');
 assert.ok(participant,'scheduler must register one canonical turn participant');
 scheduler.registerCountryHandler('test.player-active-handler',async(cid,ctx)=>{handled.push({countryId:cid,tier:ctx.tier,turn:ctx.turn});executionTrace.push({type:'HANDLER',countryId:cid,tier:ctx.tier});},{tiers:['PLAYER','ACTIVE']});
 scheduler.registerCountryHandler('test.macro-work-cost',async()=>{simulatedClock+=handlerCostMs;},{tiers:['MACRO'],priority:20});
 return{ids,participants,listeners,evaluations,queued,handled,executionTrace,yields:()=>yields,rosterCalls:()=>rosterCalls,state,simulation,scheduler,participant,sandbox,
  setEvaluationCost(value){evaluationCostMs=Math.max(0,Number(value)||0);},
  setHandlerCost(value){handlerCostMs=Math.max(0,Number(value)||0);}};
}
test('100-game-day schedule is bounded and all 196 non-player test countries are evaluated',async()=>{
 const h=harness(197);
 for(let turn=1;turn<=100;turn++){h.state.simulation.turn=turn;h.simulation.clock.turn=turn;const r=await h.participant.handler({}, {turn,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});assert.equal(r.status,'COMPLETED');assert.ok(r.active.selected<=4);assert.ok(r.macro.selected<=h.scheduler.LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN);assert.ok(r.active.selected+r.macro.selected<=h.scheduler.LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN);assert.ok(!r.active.results.some(x=>x.countryId==='AA'));assert.ok(!r.macro.results.some(x=>x.countryId==='AA'));}
 const processed=new Set(h.evaluations.map(x=>x.countryId));
 assert.equal(processed.size,196,'every non-player country, including active-tier countries, should be evaluated');
 assert.equal(processed.has('AA'),false,'player must remain outside opponent AI');
 assert.ok(h.evaluations.length<=196*100);assert.ok(h.queued.length<=h.evaluations.length);assert.ok(h.yields()>0,'large turns must yield cooperatively to the browser');
 assert.equal(h.scheduler.LIMITS.COUNTRY_BATCH_BUDGET_MS,8,'country execution slices must have a bounded time budget');assert.equal(h.scheduler.diagnostics().lastTurn,100);
});
test('trade events promote both counterparties and duplicate event IDs are ignored',async()=>{
 const h=harness(197),event={eventId:'SETTLEMENT-1',eventType:'OMEGA_TRADE_SETTLEMENT_COMPLETED',simulationTurn:1,payload:{sourceCountryId:'BB',destinationCountryId:'CC'}};
 assert.equal(h.scheduler.enqueueEvent(event).status,'QUEUED');assert.equal(h.scheduler.enqueueEvent(event).status,'DUPLICATE');h.state.simulation.turn=1;
 const r=await h.participant.handler({}, {turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation});assert.ok(r.active.results.some(x=>x.countryId==='BB'));assert.ok(r.active.results.some(x=>x.countryId==='CC'));
});
test('active countries and event intake are capped and unknown IDs are ignored at dispatch',async()=>{
 const h=harness(197);for(let i=1;i<80;i++)h.scheduler.activateCountry(h.ids[i],{turn:1,reason:'WAR',priority:100});assert.ok(h.scheduler.diagnostics().activeCountryCount<=48);
 for(let i=0;i<300;i++)h.scheduler.enqueueEvent({eventId:'EVENT-'+i,eventType:'OMEGA_TRADE_REQUEST_CREATED',simulationTurn:1,payload:{countryId:'BB'}});
 assert.ok(h.scheduler.diagnostics().pendingEvents<=256);assert.ok(h.scheduler.diagnostics().eventOverflowCount>0);
 assert.equal(h.scheduler.activateCountry('ZZ',{turn:1,reason:'TRADE',priority:100}).status,'ACTIVATED');h.state.simulation.turn=1;
 const result=await h.participant.handler({}, {turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation});
 assert.equal(result.active.results.some(row=>row.countryId==='ZZ'),false);
 assert.equal(h.state.simulation.worldSimulationScheduler.activeCountries.ZZ,undefined);
});
test('event queue and deduplication survive scheduler recreation',()=>{
 const first=harness(10);
 first.scheduler.enqueueEvent({eventId:'LOW-1',eventType:'OMEGA_TRADE_REQUEST_CREATED',simulationTurn:1,payload:{countryId:'BB'}});
 const second=harness(10,first.state);
 assert.equal(second.scheduler.diagnostics().pendingEvents,1);
 assert.equal(second.scheduler.enqueueEvent({eventId:'LOW-1',eventType:'OMEGA_TRADE_REQUEST_CREATED',simulationTurn:1,payload:{countryId:'BB'}}).status,'DUPLICATE');
 for(let i=0;i<300;i++)second.scheduler.enqueueEvent({eventId:'TRADE-'+i,eventType:'OMEGA_TRADE_REQUEST_CREATED',simulationTurn:1,payload:{countryId:'BB'}});
 const before=second.scheduler.diagnostics().pendingEvents;assert.equal(before,256);
 assert.equal(second.scheduler.enqueueEvent({eventId:'WAR-1',eventType:'OMEGA_WAR_DECLARED',simulationTurn:1,payload:{countryId:'CC'}}).status,'QUEUED');
 assert.equal(second.scheduler.diagnostics().pendingEvents,before);
 assert.ok(second.state.simulation.worldSimulationScheduler.pendingEvents.some(row=>row.eventId==='WAR-1'));
});
test('low-resource mobile starts with the conservative two-active/four-macro baseline',async()=>{
 const h=harness(197,null,'Mobile');h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const result=await h.participant.handler({}, {turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation});
 assert.equal(result.status,'COMPLETED');assert.equal(result.budget.profile,'CONSTRAINED');
 assert.equal(result.active.selected,2);assert.equal(result.macro.selected,4);
 assert.ok(h.yields()>=result.active.selected+result.macro.selected);
});
test('unselected active countries can fill unused macro slots without duplicate same-turn evaluation',async()=>{
 const h=harness(197,null,'Mobile',0);
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 for(let index=1;index<=48;index++){
   const id=h.ids[index];
   h.scheduler.activateCountry(id,{turn:1,reason:'WAR',priority:100});
 }
 const result=await h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(result.status,'COMPLETED');
 assert.equal(result.active.selected,2);
 assert.equal(result.macro.selected,4);
 const activeIds=new Set(result.active.results.map(row=>row.countryId));
 const macroIds=new Set(result.macro.results.map(row=>row.countryId));
 assert.ok(macroIds.has(h.ids[3]),
   'the first active country left outside the two-country mobile active slice must be eligible in the macro batch');
 assert.equal([...macroIds].filter(id=>activeIds.has(id)).length,0,'one country must never run twice in the same turn');
 assert.equal(h.evaluations.length,result.active.selected+result.macro.selected);
 assert.equal(h.evaluations.some(row=>row.countryId==='AA'),false);
});

test('adaptive NPC AI budget reduces costly country evaluations and restores measured limits from save state',async()=>{
 const h=harness(197,null,'Mobile',12);
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const first=await h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(first.status,'COMPLETED');
 const stored=h.state.simulation.worldSimulationScheduler.evaluationPerformanceV1.profiles.CONSTRAINED;
 assert.ok(stored.sampleCount>=2,'NPC evaluations must persist their measured duration');
 assert.ok(stored.averageDurationMs>=12,'the EMA must reflect the injected 12ms evaluation cost');
 assert.ok(stored.recentSamples.length<=8,'persisted cost samples must stay bounded');
 const previousEvaluations=h.evaluations.length;
 h.state.simulation.turn=2;h.simulation.clock.turn=2;
 const second=await h.participant.handler({},{turn:2,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(second.status,'COMPLETED');
 assert.equal(second.budget.adaptiveLimits.reason,'MEASURED_COUNTRY_WORK_BUDGET');
 assert.equal(second.budget.adaptiveLimits.evaluationLimit,1);
 assert.equal(second.active.selected,1);
 assert.equal(second.macro.selected,0);
 assert.equal(h.evaluations.length-previousEvaluations,1,'the measured profile must stop before exceeding the remaining mobile work budget');
 const restored=harness(197,h.state,'Mobile',12);
 restored.state.simulation.turn=3;restored.simulation.clock.turn=3;
 const third=await restored.participant.handler({},{turn:3,countryId:'AA',playerCountryId:'AA',state:restored.state,simulation:restored.simulation,stepDurationMs:10000});
 assert.equal(third.status,'COMPLETED');
 assert.equal(third.budget.adaptiveLimits.evaluationLimit,1,'the measured country-work ceiling must survive scheduler recreation');
 assert.ok(restored.scheduler.diagnostics().evaluationPerformance.profiles.CONSTRAINED.sampleCount>=stored.sampleCount);
});

test('measured NPC throughput expands beyond the old 4+8/2+4 caps while keeping player work first',async()=>{
 const h=harness(197,null,'',0.25);
 h.setHandlerCost(1);
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const first=await h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(first.status,'COMPLETED');
 assert.ok(first.active.selected+first.macro.selected<=12,'cold start must keep the known-safe baseline');
 h.state.simulation.turn=2;h.simulation.clock.turn=2;
 const before=h.evaluations.length;
 const second=await h.participant.handler({},{turn:2,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(second.status,'COMPLETED');
 assert.ok(second.budget.adaptiveLimits.evaluationLimit>12,'low measured country-work cost must unlock a larger same-turn batch');
 assert.ok(second.macro.selected>8,'the macro tier must grow beyond its old fixed eight-country cap');
 assert.ok(second.active.selected+second.macro.selected<=196,'one player plus 196 NPC identities is the hard roster ceiling');
 assert.equal(h.evaluations.length-before,second.active.selected+second.macro.selected);
 assert.equal(second.budget.adaptiveLimits.sampleCount>=2,true);
 assert.ok(second.budget.adaptiveLimits.averageDurationMs>0.5,
   'the adaptive estimate must include the macro country handler cost as well as evaluateCountry');
 assert.equal(h.evaluations.some(row=>row.countryId==='AA'),false,'player country must never enter NPC evaluation');
 const playerHandlerIndex=h.executionTrace.findIndex(row=>row.type==='HANDLER'&&row.tier==='PLAYER'&&row.countryId==='AA');
 const firstNpcIndex=h.executionTrace.findIndex(row=>row.type==='NPC_EVALUATION');
 assert.ok(playerHandlerIndex>=0&&firstNpcIndex>playerHandlerIndex,
   'player-tier handlers must finish before the expanded NPC batch begins');
 assert.ok(second.budget.elapsedMs<=second.budget.budgetMs,
   'adaptive work must remain inside the canonical turn budget');
});

test('player-authored trade, finance, diplomacy and security actions create a persisted target-priority ledger',async()=>{
 const h=harness(197);
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const events=[
  {eventId:'PLAYER-TRADE-1',eventType:'OMEGA_BILATERAL_TRADE_PROPOSAL_SENT',countryId:'AA',sourceMinistryId:'trade',simulationTurn:1,payload:{proposalId:'BTP-1',targetCountryId:'BB'}},
  {eventId:'PLAYER-LOAN-1',eventType:'OMEGA_COUNTRY_LOAN_REQUEST_SENT',countryId:'AA',sourceMinistryId:'finance',simulationTurn:1,payload:{requestId:'LOAN-1',targetCountryId:'CC'}},
  {eventId:'PLAYER-TREATY-1',eventType:'OMEGA_TREATY_NEGOTIATION_REQUESTED',countryId:'AA',sourceMinistryId:'foreign',simulationTurn:1,payload:{negotiationId:'TREATY-1',targetCountryId:'DD'}},
  {eventId:'PLAYER-WAR-1',eventType:'OMEGA_WAR_DECLARED',countryId:'AA',sourceMinistryId:'defense',simulationTurn:1,payload:{targetCountryId:'EE'}}
 ];
 for(const event of events)assert.equal(h.scheduler.enqueueEvent(event).status,'QUEUED');
 const ledger=h.state.simulation.worldSimulationScheduler.playerActionLedger;
 assert.equal(ledger.length,4);
 assert.ok(ledger.every(row=>row.sourceCountryId==='AA'&&row.status==='PENDING'));
 assert.ok(ledger.find(row=>row.targetCountryId==='BB').priority>=160,'trade proposal receives player-action priority');
 assert.ok(ledger.find(row=>row.targetCountryId==='CC').category==='FINANCE','loan request is classified as finance');
 assert.ok(ledger.find(row=>row.targetCountryId==='DD').category==='DIPLOMACY','treaty request is classified as diplomacy');
 assert.ok(ledger.find(row=>row.targetCountryId==='EE').priority>ledger.find(row=>row.targetCountryId==='BB').priority,
   'war/security target outranks a commercial proposal');
 const run=await h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(run.status,'COMPLETED');
 assert.equal(run.active.results[0].countryId,'EE','the player security target must be first in the active tier');
 assert.equal(run.active.results.some(row=>row.countryId==='AA'),false,'the player must never be selected as its own NPC target');
 assert.equal(run.macro.results.some(row=>row.countryId==='AA'),false);
 assert.ok(run.active.results.some(row=>row.countryId==='DD'||row.countryId==='CC'||row.countryId==='BB'));
 assert.ok(h.scheduler.diagnostics().playerActionLedger.pendingCount>=4,
   'the action ledger should persist through the target evaluation window');
});

test('unselected player action targets run before background round-robin NPCs',async()=>{
 const h=harness(197,null,'Mobile');
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const actions=[
  ['PLAYER-WAR-A','OMEGA_WAR_DECLARED','BB'],
  ['PLAYER-DIPLOMACY-B','OMEGA_TREATY_NEGOTIATION_REQUESTED','CC'],
  ['PLAYER-TRADE-C','OMEGA_BILATERAL_TRADE_PROPOSAL_SENT','DD'],
  ['PLAYER-FINANCE-D','OMEGA_COUNTRY_LOAN_REQUEST_SENT','EE']
 ];
 for(const [eventId,eventType,targetCountryId] of actions){
  assert.equal(h.scheduler.enqueueEvent({eventId,eventType,countryId:'AA',simulationTurn:1,
    payload:{targetCountryId,requestId:eventId}}).status,'QUEUED');
 }
 const result=await h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(result.status,'COMPLETED');
 assert.equal(result.active.selected,2);
 assert.deepEqual(Array.from(result.active.results,row=>row.countryId),['BB','CC'],
   'highest-priority player targets should lead the constrained mobile active slice');
 assert.equal(result.macro.results[0].countryId,'EE',
   'the finance action target must be prioritized ahead of unrelated round-robin macro candidates');
 assert.equal(result.macro.results[1].countryId,'DD',
   'all remaining player action targets must be drained before background macro work');
 const all=[...result.active.results,...result.macro.results].map(row=>row.countryId);
 assert.equal(new Set(all).size,all.length,'a target must not execute twice during one turn');
 assert.equal(all.includes('AA'),false,'the player country remains excluded from every NPC tier');
});

test('NPC-originated actions do not enter the player action ledger and player sources are enforced',()=>{
 const h=harness(12);
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const npcEvent=h.scheduler.enqueueEvent({eventId:'NPC-WAR-1',eventType:'OMEGA_WAR_DECLARED',
   countryId:'CC',simulationTurn:1,payload:{targetCountryId:'DD'}});
 assert.equal(npcEvent.status,'QUEUED');
 assert.equal(h.state.simulation.worldSimulationScheduler.playerActionLedger.length,0,
   'NPC country actions must not be mislabeled as player actions');
 const blocked=h.scheduler.recordPlayerAction('DD','OMEGA_WAR_DECLARED',{sourceCountryId:'CC',actionId:'FALSE-PLAYER-ACTION'});
 assert.equal(blocked.status,'BLOCKED');
 assert.equal(blocked.reason,'PLAYER_ACTION_SOURCE_NOT_PLAYER_CONTROLLED');
 assert.equal(h.state.simulation.worldSimulationScheduler.playerActionLedger.length,0);
});

test('same turn commits are idempotent',async()=>{
 const h=harness(20);h.state.simulation.turn=1;const ctx={turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation};
 const first=await h.participant.handler({},ctx),before=h.evaluations.length,second=await h.participant.handler({},ctx);assert.equal(first.status,'COMPLETED');assert.equal(second.status,'ALREADY_PROCESSED');assert.equal(h.evaluations.length,before);
});
test('missing player identity does not fabricate a default player country',async()=>{
 const h=harness(4);h.state.simulation.session.playerCountryId=null;h.state.playerCountryId=null;const r=await h.participant.handler({}, {turn:1,countryId:null,state:h.state,simulation:h.simulation});assert.equal(r.status,'WAITING');assert.equal(r.reason,'PLAYER_COUNTRY_REQUIRED');assert.equal(h.scheduler.diagnostics().installed,true);
});
test('scheduler reuses canonical simulation clock and country roster APIs',()=>{
 const h=harness(3);assert.equal(h.scheduler.engineIntegrated,true);assert.equal(typeof h.scheduler.registerCountryHandler,'function');assert.equal(typeof h.scheduler.getCountryRoster,'function');
 h.scheduler.diagnostics();assert.equal(h.state.simulation.worldSimulationScheduler?.schemaVersion,1);
 assert.equal(h.state.worldClock,undefined,'scheduler must not create a second clock');
});

test('canonical roster is reused between refresh boundaries',async()=>{
 const h=harness(12);
 for(let turn=1;turn<=5;turn++){
  h.state.simulation.turn=turn;h.simulation.clock.turn=turn;
  await h.participant.handler({}, {turn,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 }
 assert.equal(h.rosterCalls(),1,'roster API should not be called once per game day');
 h.state.simulation.turn=31;h.simulation.clock.turn=31;
 await h.participant.handler({}, {turn:31,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000});
 assert.equal(h.rosterCalls(),2,'roster should be refreshed at its 30-turn boundary');
});


test('concurrent callbacks for one turn share one execution and do not duplicate handlers',async()=>{
 const h=harness(24);h.state.simulation.turn=1;h.simulation.clock.turn=1;
 let releaseSlow,slowCalls=0,signalStarted;
 const started=new Promise(resolve=>{signalStarted=resolve;});
 const gate=new Promise(resolve=>{releaseSlow=resolve;});
 h.scheduler.registerCountryHandler('test.concurrent-turn-gate',async()=>{
   slowCalls++;signalStarted();await gate;return'RELEASED';
 },{tiers:['PLAYER'],priority:10});
 const ctx={turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000};
 const first=h.participant.handler({},ctx);
 await started;
 const second=h.participant.handler({},ctx);
 assert.strictEqual(first,second,'overlapping requests for the same turn must share the in-flight promise');
 assert.equal(h.scheduler.diagnostics().processing,true);
 assert.equal(h.scheduler.diagnostics().inFlightTurn,1);
 releaseSlow();
 const [a,b]=await Promise.all([first,second]);
 assert.strictEqual(a,b,'both callers receive the same committed turn result');
 assert.equal(a.status,'COMPLETED');
 assert.equal(slowCalls,1,'player handler must execute once for the turn');
 assert.equal(h.handled.filter(x=>x.countryId==='AA'&&x.tier==='PLAYER').length,1,
   'normal player handlers must not be repeated by concurrent clock callbacks');
 assert.equal(h.evaluations.length,a.active.selected+a.macro.selected,
   'opponent evaluations must not be doubled');
 assert.equal(h.scheduler.diagnostics().processing,false);
 assert.equal(h.scheduler.diagnostics().inFlightTurn,null);
});



test('diagnostics expose the exact country handler while a turn participant is waiting',async()=>{
 const h=harness(12);h.state.simulation.turn=1;h.simulation.clock.turn=1;
 let release,notifyStarted;
 const started=new Promise(resolve=>{notifyStarted=resolve;});
 const gate=new Promise(resolve=>{release=resolve;});
 h.scheduler.registerCountryHandler('test.waiting-player-handler',async()=>{notifyStarted();await gate;return'RELEASED';},
  {tiers:['PLAYER'],priority:1});
 const pending=h.participant.handler({},{turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation});
 await started;
 const active=h.scheduler.diagnostics().activeTask;
 assert.equal(active.kind,'COUNTRY_HANDLER');
 assert.equal(active.id,'test.waiting-player-handler');
 assert.equal(active.countryId,'AA');
 assert.equal(active.tier,'PLAYER');
 assert.equal(active.turn,1);
 assert.ok(active.elapsedMs>=0);
 release();
 await pending;
 assert.equal(h.scheduler.diagnostics().activeTask,null);
});

test('world scheduler exposes per-country-handler duration and main-thread blocking',async()=>{
 const h=harness(12);
 const spanIds=[];
 h.sandbox.OmegaBootPerformanceMonitor={
  recordSpan(id,start,end,metadata){
   spanIds.push({id,metadata});
   return{durationMs:2.5,mainThreadBlockingMs:4,longTaskCount:1,maxLongTaskMs:58};
  },
  getSpanDiagnostics(prefix){
   return spanIds.filter(row=>row.id.startsWith(prefix)).map(row=>({
    id:row.id,sampleCount:1,lastDurationMs:2.5,lastMainThreadBlockingMs:4,lastLongTaskCount:1
   }));
  },
  snapshot(){return{fps:60,frameIntervalMsP95:16.7};}
 };
 h.scheduler.registerCountryHandler('test.perf.player-handler',async()=>({status:'COMPLETED'}),
  {tiers:['PLAYER'],priority:5});
 h.state.simulation.turn=1;h.simulation.clock.turn=1;
 const result=await h.participant.handler({},{
  turn:1,countryId:'AA',playerCountryId:'AA',state:h.state,simulation:h.simulation,stepDurationMs:10000
 });
 assert.equal(result.player.handlers,2,'both registered player handlers should execute');
 const handler=h.scheduler.diagnostics().domainTimings.find(row=>row.id==='world-scheduler.handler.PLAYER.test.perf.player-handler');
 assert.ok(handler,'the per-domain timing sample should be visible in diagnostics');
 assert.equal(handler.lastDurationMs,2.5);
 assert.equal(handler.lastMainThreadBlockingMs,4);
 assert.equal(handler.lastLongTaskCount,1);
 assert.ok(spanIds.some(row=>row.id==='world-scheduler.handler.PLAYER.test.perf.player-handler'));
 assert.equal(h.scheduler.diagnostics().browserPerformance.fps,60);
});
