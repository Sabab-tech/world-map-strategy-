import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../omega_food_agriculture_runtime_v1.js',import.meta.url),'utf8');
const rules=JSON.parse(await readFile(new URL('../food_agriculture_rules_v1.json',import.meta.url),'utf8'));
function harness({population=1000000,sessionId='FOOD-SESSION-1'}={}){
  const state={simulation:{turn:0,session:{playerCountryId:'BGD',sessionId,createdTurn:0}},
    population:{BGD:{population}},resource:{BGD:{inventory:{iron_ore:500}}},
    warehouses:{BGD:{raw:{iron_ore:500}}}};
  const events=[];
  const context={console,Promise,Map,Set,Object,Array,Number,String,Math,Date,JSON,
    Game:{state},gameState:state,
    Omega:{Simulation:{world:{state},clock:{turn:0,stepDurationMs:86400000,startEpochMs:Date.UTC(2015,0,1)}}},
    fetch:async path=>{
      if(String(path).includes('population.json'))return{ok:true,json:async()=>({BANGLADESH:{population_2015:1000000,annual_growth_rate:1}})};
      if(String(path).includes('food_agriculture_rules_v1.json'))return{ok:true,json:async()=>rules};
      throw new Error('UNEXPECTED_FOOD_FETCH:'+path);
    },
    dispatchEvent(event){events.push(event);return true;},
    CustomEvent:class CustomEvent{constructor(type,init={}){this.type=type;this.detail=init.detail;}}
  };
  context.window=context;context.globalThis=context;
  vm.runInNewContext(source,context,{filename:'omega_food_agriculture_runtime_v1.js'});
  return{context,state,events,api:context.Omega.FoodAgricultureRuntime};
}
test('food domain owns a separate inventory/ledger and reconciles daily crop-group production and consumption',async()=>{
  const h=harness();const api=h.api;
  const progress=api.getProgress({countryId:'BGD',sessionId:'FOOD-SESSION-1',targetTurn:1});
  assert.equal(progress.lastProcessedTurn,0);
  const run=await api.runCountryDay({countryId:'BGD',sessionId:'FOOD-SESSION-1',periodTurn:1,
    simulation:h.context.Omega.Simulation});
  assert.equal(run.status,'COMPLETED');
  assert.equal(run.lastProcessedTurn,1);
  assert.equal(run.reconciliation.status,'RECONCILED');
  assert.match(run.reconciliation.evidenceId,/^FOOD-RECONCILED:/);
  assert.equal(run.period.status,'BALANCED');
  assert.ok(run.period.population>0);
  assert.ok(run.period.productionTonnes>0);
  assert.ok(run.period.consumedTonnes>0);
  assert.equal(run.period.shortageTonnes,0);
  const dashboard=api.getDashboard('BGD');
  const foodCountryId=dashboard.countryId;
  assert.equal(dashboard.lastProcessedTurn,1);
  assert.equal(dashboard.crops.length,5);
  assert.ok(dashboard.ledgerCount>=10);
  assert.equal(h.state.resource.BGD.inventory.iron_ore,500,'food processing must not modify raw resource inventory');
  assert.equal(h.state.warehouses.BGD.raw.iron_ore,500,'food processing must not modify raw warehouse authority');
  assert.ok(h.state.food[foodCountryId].agricultureRuntimeV1.inventoryTonnes.cereals>0);
  for(const crop of run.period.cropRows){
    assert.ok(Math.abs(crop.openingInventoryTonnes+crop.productionTonnes-crop.consumedTonnes-crop.inventoryTonnes)<1e-8,
      crop.cropId+' food stock-flow must reconcile');
  }
  assert.ok(h.events.some(event=>event.type==='OMEGA_FOOD_AGRICULTURE_UPDATED'));
});
test('food periods are idempotent across retries and save/load checkpoints',async()=>{
  const h=harness();const api=h.api;
  const input={countryId:'BGD',sessionId:'FOOD-SESSION-1',periodTurn:1,simulation:h.context.Omega.Simulation};
  await api.runCountryDay(input);
  const foodCountryId=api.getDashboard('BGD').countryId;
  const before=JSON.stringify(h.state.food[foodCountryId].agricultureRuntimeV1);
  const duplicate=await api.runCountryDay(input);
  assert.equal(duplicate.duplicate,true);
  assert.equal(JSON.stringify(h.state.food[foodCountryId].agricultureRuntimeV1),before);
  const resumed=harness({population:1000000});
  resumed.state.food=h.state.food;
  const p=resumed.api.getProgress({countryId:'BGD',sessionId:'FOOD-SESSION-1',targetTurn:2});
  assert.equal(p.lastProcessedTurn,1);
  const day2=await resumed.api.runCountryDay({...input,periodTurn:2,simulation:resumed.context.Omega.Simulation});
  assert.equal(day2.status,'COMPLETED');
  assert.equal(day2.period.turn,2);
});
test('legacy saves without food checkpoints start at the current turn rather than minting retroactive food',()=>{
  const h=harness();
  h.state.simulation.turn=120;
  h.context.Omega.Simulation.clock.turn=120;
  const progress=h.api.getProgress({countryId:'BGD',sessionId:'FOOD-SESSION-1',targetTurn:120});
  assert.equal(progress.lastProcessedTurn,120);
  assert.equal(progress.pendingDays,0);
  const foodCountryId=h.api.getDashboard('BGD').countryId;
  assert.equal(h.state.food[foodCountryId].agricultureRuntimeV1.sessions['$FOOD-SESSION-1'].baselineSource,'LEGACY_SAVE_MIGRATION');
});
test('food records do not invent production or consumption when population evidence is unavailable',async()=>{
  const h=harness({population:0});delete h.state.population.BGD;
  h.context.fetch=async()=>{throw new Error('DATA_OFFLINE');};
  const result=await h.api.runCountryDay({countryId:'BGD',sessionId:'FOOD-SESSION-1',periodTurn:1,
    simulation:h.context.Omega.Simulation});
  assert.equal(result.status,'COMPLETED');
  assert.equal(result.unobserved,true);
  assert.equal(result.period.status,'UNOBSERVED');
  const foodCountryId=h.api.getDashboard('BGD').countryId;
  assert.equal(h.state.food[foodCountryId].agricultureRuntimeV1.inventoryInitialized,false);
  assert.equal(h.state.food[foodCountryId].agricultureRuntimeV1.ledger.length,0);
});

test('food rotation catch-up reconciles each missed day exactly once in chronological order',async()=>{
  const h=harness({population:1000000}),api=h.api,periods=[];
  for(let periodTurn=1;periodTurn<=9;periodTurn++){
    const result=await api.runCountryDay({countryId:'BGD',sessionId:'FOOD-SESSION-1',periodTurn,
      simulation:h.context.Omega.Simulation});
    assert.equal(result.status,'COMPLETED',JSON.stringify(result));
    assert.equal(result.lastProcessedTurn,periodTurn);
    assert.equal(result.reconciliation.status,'RECONCILED');
    periods.push(result.period.turn);
  }
  assert.deepEqual(periods,[1,2,3,4,5,6,7,8,9]);
  const foodCountryId=api.getDashboard('BGD').countryId;
  const model=h.state.food[foodCountryId].agricultureRuntimeV1;
  assert.equal(model.sessions['$FOOD-SESSION-1'].lastProcessedTurn,9);
  const transactions=model.ledger.map(row=>row.transactionId).filter(Boolean);
  assert.equal(new Set(transactions).size,transactions.length,'a replay must not duplicate food ledger transaction IDs');
  assert.equal(model.periodHistory.filter(row=>row.status!=='UNOBSERVED').length,9);
});
