import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../omega_daily_workload_scheduler_v1.js',import.meta.url),'utf8');
function harness({mobile=false}={}){
  const state={simulation:{turn:0,session:{playerCountryId:'BGD',sessionId:'SESSION-1'}}};
  const progress={resources:0,industrial:0};
  const progressReads={resources:0,industrial:0};
  const calls=[];
  let clock=0,yields=0,failResource=false;
  const sandbox={console,Promise,Map,Set,Object,Array,Number,String,Math,Date,JSON,
    performance:{now(){return clock;}},
    navigator:mobile?{userAgent:'Android Mobile',deviceMemory:2,hardwareConcurrency:4}:{userAgent:'desktop'},
    setTimeout(callback){yields++;clock+=1;queueMicrotask(callback);return 0;},
    Omega:{Simulation:{world:{state},clock:{turn:0}}},
    Game:{state}};
  vm.runInNewContext(source,sandbox,{filename:'omega_daily_workload_scheduler_v1.js'});
  const api=sandbox.Omega.DailyWorkloadScheduler;
  api.registerDomain({id:'resources',label:'Mining',pageId:'resource-ministry',priority:10,cadenceTurns:1,
    getProgress(){progressReads.resources++;return{lastProcessedTurn:progress.resources};},
    async runSlice(ctx){calls.push(['resources',ctx.periodTurn]);clock+=3;
      if(failResource)return{status:'FAILED',reason:'MINE_LEDGER_NOT_RECONCILED'};
      progress.resources=ctx.periodTurn;return{status:'COMPLETED'};}});
  api.registerDomain({id:'industrial',label:'Industrial',pageId:'industry',priority:20,cadenceTurns:1,dependencies:['resources'],
    getProgress(){progressReads.industrial++;return{lastProcessedTurn:progress.industrial};},
    async runSlice(ctx){calls.push(['industrial',ctx.periodTurn]);clock+=3;
      progress.industrial=ctx.periodTurn;return{status:'COMPLETED'};}});
  api.registerDomain({id:'food',label:'Food & Agriculture',pageId:'agriculture_food',enabled:false,
    disabledReason:'AUTHORITATIVE_FOOD_RUNTIME_NOT_AVAILABLE',priority:30});
  return{state,progress,progressReads,calls,api,sandbox,yields:()=>yields,setTurn(v){state.simulation.turn=v;sandbox.Omega.Simulation.clock.turn=v;},
    fail(v){failResource=v;}};
}
test('universal planner processes daily resource/industrial periods in dependency order and retains page mappings',async()=>{
  const h=harness();
  for(let turn=1;turn<=100;turn++){
    h.setTurn(turn);
    const result=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:turn,maxSlices:8,budgetMs:10000});
    assert.equal(result.status,'COMPLETED',JSON.stringify(result));
    assert.equal(h.progress.resources,turn);
    assert.equal(h.progress.industrial,turn);
  }
  assert.deepEqual(h.calls.slice(0,6),[['resources',1],['industrial',1],['resources',2],['industrial',2],['resources',3],['industrial',3]]);
  assert.equal(h.calls.length,200,'each of the 100 days must run exactly one resource and one industrial slice');
  for(let turn=1;turn<=100;turn++)assert.deepEqual(h.calls.slice((turn-1)*2,turn*2),[['resources',turn],['industrial',turn]],'Day '+turn+' must keep the same domain timetable');
  const domains=h.api.diagnostics().registeredDomains;
  assert.equal(domains.find(x=>x.id==='resources').pageId,'resource-ministry');
  assert.equal(domains.find(x=>x.id==='resources').cadenceTurns,1);
  assert.equal(domains.find(x=>x.id==='industrial').pageId,'industry');
  assert.equal(domains.find(x=>x.id==='industrial').cadenceTurns,1);
  assert.equal(domains.find(x=>x.id==='food').enabled,false);
  assert.equal(domains.find(x=>x.id==='food').pageId,'agriculture_food');
  assert.equal(h.api.diagnostics().domainCount,3);
});
test('scheduler reads each domain checkpoint once per plan plus its completed-slice refresh',async()=>{
  const h=harness();h.setTurn(1);
  const result=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:1,maxSlices:8,budgetMs:10000});
  assert.equal(result.status,'COMPLETED');
  assert.deepEqual(h.progressReads,{resources:2,industrial:2},
    'candidate selection, dependencies and report generation must reuse the current per-domain progress snapshot');
});

test('catch-up automatically divides backlog into bounded reconciled period slices',async()=>{
  const h=harness({mobile:true});h.setTurn(8);
  const first=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:8,maxSlices:4,budgetMs:10000});
  assert.equal(first.processedSlices,4);
  assert.equal(first.status,'CATCHING_UP');
  assert.equal(h.progress.resources,2);
  assert.equal(h.progress.industrial,2);
  assert.ok(first.pending.every(row=>row.pendingDays===6));
  const second=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:8,maxSlices:4,budgetMs:10000});
  assert.equal(second.processedSlices,4);
  assert.equal(h.progress.resources,4);
  assert.equal(h.progress.industrial,4);
});

test('daily workload catch-up continues beyond four scheduler passes and beyond 365 days',async()=>{
  const h=harness();h.setTurn(400);
  const input={countryId:'BGD',sessionId:'SESSION-1',targetTurn:400,maxSlices:8,budgetMs:10000};
  let report=await h.api.runPlan(input),passes=1;
  while(report.status==='CATCHING_UP'&&passes<256){
    report=await h.api.runPlan(input);
    passes++;
  }
  assert.equal(report.status,'COMPLETED',JSON.stringify(report));
  assert.ok(passes>4,'the backlog must not stop at the former four-pass ceiling');
  assert.equal(h.progress.resources,400);
  assert.equal(h.progress.industrial,400);
  assert.equal(report.pending.length,0);
});

test('diagnostics identify the exact active daily slice while its task is pending',async()=>{
  const h=harness();h.setTurn(1);
  let release,notifyStarted;
  const gate=new Promise(resolve=>{release=resolve;});
  const started=new Promise(resolve=>{notifyStarted=resolve;});
  h.api.registerDomain({id:'resources',label:'Mining',pageId:'resource-ministry',priority:10,
    getProgress(){return{lastProcessedTurn:h.progress.resources};},
    async runSlice(ctx){notifyStarted();await gate;h.progress.resources=ctx.periodTurn;return{status:'COMPLETED'};}});
  const running=h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:1,maxSlices:8,budgetMs:10000});
  await started;
  const diagnostics=h.api.diagnostics();
  const activeSnapshot=h.api.getActiveSlice();
  assert.equal(activeSnapshot.id,'resources');
  assert.equal(activeSnapshot.periodTurn,1);
  assert.equal(activeSnapshot.lastPlan,undefined,
    'the frequent HUD path receives only the active slice, not the full completed plan');
  assert.equal(diagnostics.processing,true);
  assert.equal(diagnostics.activeSlice.id,'resources');
  assert.equal(diagnostics.activeSlice.periodTurn,1);
  assert.ok(diagnostics.activeSlice.elapsedMs>=0);
  release();
  const result=await running;
  assert.equal(result.status,'COMPLETED');
  assert.equal(h.api.getActiveSlice(),null);
  assert.equal(h.api.diagnostics().activeSlice,null);
  assert.equal(h.api.diagnostics().lastSlice.status,'COMPLETED');
});
test('a failed prerequisite stops downstream work without advancing it',async()=>{
  const h=harness();h.setTurn(2);h.fail(true);
  const failed=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:2,maxSlices:8,budgetMs:10000});
  assert.equal(failed.status,'FAILED');
  assert.equal(h.progress.resources,0);
  assert.equal(h.progress.industrial,0);
  assert.equal(h.calls.some(row=>row[0]==='industrial'),false);
  h.fail(false);
  const recovered=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:2,maxSlices:8,budgetMs:10000});
  assert.equal(recovered.status,'COMPLETED');
  assert.equal(h.progress.resources,2);
  assert.equal(h.progress.industrial,2);
});
test('identity mismatch fails closed and duplicate in-flight turn requests share one plan',async()=>{
  const h=harness();h.setTurn(1);
  const mismatch=await h.api.runPlan({countryId:'USA',sessionId:'SESSION-1',targetTurn:1});
  assert.equal(mismatch.status,'FAILED');
  assert.equal(mismatch.reason,'ACTIVE_PLAYER_SESSION_IDENTITY_MISMATCH');
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  let calls=0;
  h.api.registerDomain({id:'resources',label:'Mining',pageId:'resource-ministry',priority:10,
    getProgress(){return{lastProcessedTurn:0};},
    async runSlice(ctx){calls++;await gate;h.progress.resources=ctx.periodTurn;return{status:'COMPLETED'};}});
  const a=h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:1});
  const b=h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:1});
  assert.strictEqual(a,b);
  release();
  const [ra,rb]=await Promise.all([a,b]);
  assert.strictEqual(ra,rb);
  assert.equal(calls,1);
});
test('disabled domain cannot execute and unknown dependency is rejected before any mutation',async()=>{
  const h=harness();h.setTurn(1);
  h.api.registerDomain({id:'agriculture-extension',label:'Agriculture',pageId:'food',priority:1,
    dependencies:['missing-authority'],getProgress(){return{lastProcessedTurn:0};},
    runSlice(){throw new Error('must not run');}});
  const result=await h.api.runPlan({countryId:'BGD',sessionId:'SESSION-1',targetTurn:1});
  assert.equal(result.status,'FAILED');
  assert.equal(result.reason,'DAILY_WORKLOAD_DEPENDENCY_UNAVAILABLE');
  assert.equal(h.progress.resources,0);
});


test('Mining, Industry and Food rotate on separate days while every off-day receives an explicit no-op checkpoint',async()=>{
  const state={simulation:{turn:0,session:{playerCountryId:'BGD',sessionId:'ROTATION-SESSION'}}};
  const progress={resources:0,industrial:0,food:0},calls=[];
  let clock=0;
  const sandbox={console,Promise,Map,Set,Object,Array,Number,String,Math,Date,JSON,
    performance:{now(){return clock;}},
    navigator:{userAgent:'Android Mobile',deviceMemory:2,hardwareConcurrency:4},
    setTimeout(callback){queueMicrotask(callback);return 0;},
    Omega:{Simulation:{world:{state},clock:{turn:0}}},Game:{state}};
  vm.runInNewContext(source,sandbox,{filename:'omega_daily_workload_scheduler_rotation.test.js'});
  const api=sandbox.Omega.DailyWorkloadScheduler;
  for(const [id,offset,priority,dependencies] of [
    ['resources',0,10,[]],['industrial',1,20,['resources']],['food',2,30,[]]
  ]){
    api.registerDomain({id,label:id,pageId:id,priority,cadenceTurns:3,rotationOffset:offset,dependencies,
      getProgress(){return{lastProcessedTurn:progress[id]};},
      async runSlice(ctx){calls.push([id,ctx.periodTurn,'ACTIVE']);progress[id]=ctx.periodTurn;clock+=1;return{status:'COMPLETED'};},
      async skipSlice(ctx){calls.push([id,ctx.periodTurn,'NOOP']);progress[id]=ctx.periodTurn;clock+=1;
        return{status:'COMPLETED',outcome:'ROTATION_NOOP_COMMITTED'};}});
  }
  const active=[];
  for(let turn=1;turn<=9;turn++){
    state.simulation.turn=turn;sandbox.Omega.Simulation.clock.turn=turn;
    const result=await api.runPlan({countryId:'BGD',sessionId:'ROTATION-SESSION',targetTurn:turn,maxSlices:4,budgetMs:10000});
    assert.equal(result.status,'COMPLETED',JSON.stringify(result));
    assert.equal(result.processedSlices,3,'each day must record all three domain checkpoints');
    for(const domain of Object.keys(progress))assert.equal(progress[domain],turn,domain+' rotation cursor must not skip a calendar day');
    active.push(...calls.filter(row=>row[1]===turn&&row[2]==='ACTIVE').map(row=>row[0]));
    assert.equal(result.pending.length,0);
  }
  assert.deepEqual(active,['resources','industrial','food','resources','industrial','food','resources','industrial','food']);
  for(const [id,offset] of [['resources',0],['industrial',1],['food',2]]){
    for(let turn=1;turn<=9;turn++){
      const row=calls.find(call=>call[0]===id&&call[1]===turn);
      assert.ok(row,'missing '+id+' day '+turn);
      assert.equal(row[2],((turn-1-offset)%3===0)?'ACTIVE':'NOOP',id+' day '+turn+' rotation');
    }
  }
  const diagnostics=api.diagnostics().registeredDomains;
  assert.equal(diagnostics.find(row=>row.id==='resources').rotationOffset,0);
  assert.equal(diagnostics.find(row=>row.id==='industrial').rotationOffset,1);
  assert.equal(diagnostics.find(row=>row.id==='food').rotationOffset,2);
  for(const [id,offset] of [['resources',0],['industrial',1],['food',2]]){
    const expected=((9-1-offset)%3===0)?'COMPLETED':'ROTATION_NOOP';
    assert.equal(state.simulation.dailyWorkloadSchedulerV1.domains[id].lastStatus,expected,
      'scheduler persistence must retain active versus explicit no-op status for '+id);
  }
});

test('a failed active rotation period leaves its cursor pending and blocks dependent Industry work',async()=>{
  const state={simulation:{turn:1,session:{playerCountryId:'BGD',sessionId:'ROTATION-FAIL'}}};
  const progress={resources:0,industrial:0},calls=[];
  const sandbox={console,Promise,Map,Set,Object,Array,Number,String,Math,Date,JSON,
    performance:{now(){return 0;}},navigator:{userAgent:'desktop'},
    setTimeout(callback){queueMicrotask(callback);return 0;},
    Omega:{Simulation:{world:{state},clock:{turn:1}}},Game:{state}};
  vm.runInNewContext(source,sandbox,{filename:'omega_daily_workload_scheduler_rotation_fail.test.js'});
  const api=sandbox.Omega.DailyWorkloadScheduler;
  api.registerDomain({id:'resources',cadenceTurns:3,rotationOffset:0,
    getProgress(){return{lastProcessedTurn:progress.resources};},
    runSlice(){calls.push('resources');return{status:'FAILED',reason:'RESOURCE_RECONCILIATION_FAILED'};},
    skipSlice(ctx){progress.resources=ctx.periodTurn;return{status:'COMPLETED'};}});
  api.registerDomain({id:'industrial',cadenceTurns:3,rotationOffset:1,dependencies:['resources'],
    getProgress(){return{lastProcessedTurn:progress.industrial};},
    runSlice(){calls.push('industrial');progress.industrial=1;return{status:'COMPLETED'};},
    skipSlice(ctx){progress.industrial=ctx.periodTurn;return{status:'COMPLETED'};}});
  const result=await api.runPlan({countryId:'BGD',sessionId:'ROTATION-FAIL',targetTurn:1,maxSlices:4,budgetMs:10000});
  assert.equal(result.status,'FAILED');
  assert.equal(progress.resources,0,'failed mining must not advance its scheduled checkpoint');
  assert.equal(progress.industrial,0,'Industry must not run after failed prerequisite Mining');
  assert.deepEqual(calls,['resources']);
});

test('rotation catch-up commits off-days and continues across more than 365 elapsed game days',async()=>{
  const state={simulation:{turn:400,session:{playerCountryId:'BGD',sessionId:'ROTATION-CATCHUP'}}};
  const progress={resources:0,industrial:0,food:0},activeCounts={resources:0,industrial:0,food:0};
  const sandbox={console,Promise,Map,Set,Object,Array,Number,String,Math,Date,JSON,
    performance:{now(){return 0;}},navigator:{userAgent:'Android Mobile',deviceMemory:2,hardwareConcurrency:4},
    setTimeout(callback){queueMicrotask(callback);return 0;},
    Omega:{Simulation:{world:{state},clock:{turn:400}}},Game:{state}};
  vm.runInNewContext(source,sandbox,{filename:'omega_daily_workload_scheduler_rotation_catchup.test.js'});
  const api=sandbox.Omega.DailyWorkloadScheduler;
  for(const [id,offset,priority,dependencies] of [
    ['resources',0,10,[]],['industrial',1,20,['resources']],['food',2,30,[]]
  ])api.registerDomain({id,priority,cadenceTurns:3,rotationOffset:offset,dependencies,
    getProgress(){return{lastProcessedTurn:progress[id]};},
    runSlice(ctx){activeCounts[id]++;progress[id]=ctx.periodTurn;return{status:'COMPLETED'};},
    skipSlice(ctx){progress[id]=ctx.periodTurn;return{status:'COMPLETED',outcome:'ROTATION_NOOP_COMMITTED'};}});
  const input={countryId:'BGD',sessionId:'ROTATION-CATCHUP',targetTurn:400,maxSlices:4,budgetMs:10000};
  let report=await api.runPlan(input),passes=1;
  while(report.status==='CATCHING_UP'&&passes<500){report=await api.runPlan(input);passes++;}
  assert.equal(report.status,'COMPLETED',JSON.stringify(report));
  assert.ok(passes>4,'rotation must remain bounded per scheduler pass rather than using a fixed short horizon');
  assert.deepEqual(progress,{resources:400,industrial:400,food:400});
  assert.deepEqual(activeCounts,{resources:134,industrial:133,food:133});
  assert.equal(report.pending.length,0);
});

test('a rotated domain cannot register without an explicit no-op checkpoint handler',()=>{
  const h=harness();
  assert.throws(()=>h.api.registerDomain({id:'unsafe-rotation',cadenceTurns:3,rotationOffset:0,
    getProgress(){return{lastProcessedTurn:0};},runSlice(){return{status:'COMPLETED'};}}),
  /DAILY_WORKLOAD_ROTATION_NOOP_HANDLER_REQUIRED/);
});
