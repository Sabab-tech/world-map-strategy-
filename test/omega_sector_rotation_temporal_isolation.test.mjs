import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const industrial = read('omega_resource_industrial_network_v1.js');
const economy = read('omega_resource_economy_runtime_v2.js');
const endowment = read('omega_resource_endowment_runtime.js');
const food = read('omega_food_agriculture_runtime_v1.js');

function section(source,startToken,endToken){
  const start=source.indexOf(startToken);
  const end=source.indexOf(endToken,start+startToken.length);
  assert.ok(start>=0&&end>start,'missing source section '+startToken);
  return source.slice(start,end);
}

test('historical factory periods cannot consume resource batches minted in a future period',()=>{
  assert.match(industrial,/function batchProductionTurn\(batch\)/);
  assert.match(industrial,/const batchAvailableByPeriod=\(batch,periodTurn=turn\(\)\)/);
  const mineDispatch=section(industrial,'function dispatchResidualMineHauls(countryId){','function receiveMineWarehouseShipment');
  assert.match(mineDispatch,/if\(!source\|\|!batchAvailableByPeriod\(source\)\)continue/);
  const siteDispatch=section(industrial,'function dispatchResidualSiteBatches(c){','function dispatchResidualFactoryOutputs');
  assert.match(siteDispatch,/if\(!source\|\|!batchAvailableByPeriod\(source\)\)continue/);
  const finishedDispatch=section(industrial,'function dispatchResidualFactoryOutputs(countryId){','function settleFactoryInputShipment');
  assert.match(finishedDispatch,/batchAvailableByPeriod\(batch\)/);
  const factoryTransfer=section(industrial,'function transferFactoryInputsFromWarehouse(countryId,asset,recipe,allocationTargets=null){','function factoryCycleDue');
  assert.ok((factoryTransfer.match(/batchAvailableByPeriod\(batch\)/g)||[]).length>=2,
    'both direct and route-managed warehouse candidates must be filtered by source period');
});

test('historical factory periods cannot deliver shipments created in a future period',()=>{
  const shipmentProgress=section(industrial,'function advanceShipments(c){','function ');
  assert.match(shipmentProgress,/shipmentAvailableByPeriod\(shipment\)/);
  assert.match(shipmentProgress,/if\(!shipmentAvailableByPeriod\(s\)\)continue/);
});

test('industry catch-up keeps the original dated period active for cycles, projects and transport',()=>{
  const run=section(industrial,'function runCountryTurn(countryValue,options={}){','function markProductionPeriodRecovery');
  assert.match(run,/const periodExecution=requestedPeriodTurn===null\?null:\{countryId:cid,turn:periodTurn,productionPeriodId:periodId\}/);
  assert.match(run,/activeIndustrialProductionPeriod=periodExecution/);
  assert.match(run,/finally\{\s*\/\/ Also restore the context/);
  const date=section(industrial,'function factoryCurrentGameDate(){','function factoryAddGameDays');
  assert.match(date,/period\.turn/);
  assert.match(economy,/for\(var periodTurn=lastProcessed\+1;periodTurn<=targetTurn;periodTurn\+\+\)/);
  assert.match(economy,/productionPeriodTurn:periodTurn,productionPeriodId:periodId/);
});

test('Mining uses distinct historical P5 ticks and Food commits each elapsed day independently',()=>{
  assert.match(endowment,/simulationTick:productionPeriodTurn,timeWindowDurationHours:windowHours/);
  assert.match(economy,/runFoodAgricultureCatchUp\(foodRuntime,context\)/);
  const runner=section(economy,'async function runFoodAgricultureCatchUp(foodRuntime,context){','var dailyWorkloadRegistrationScheduler');
  assert.match(runner,/for\(var periodTurn=last\+1;periodTurn<=targetTurn;periodTurn\+\+\)/);
  assert.match(runner,/FOOD_PERIOD_CHECKPOINT_NOT_ADVANCED/);
  assert.match(runner,/reconciliation:periods\.length\?periods\[periods\.length-1\]\.reconciliation\|\|null:null/);
  assert.match(food,/function reconcileFoodPeriod\(model,sessionId,period\)/);
  assert.match(food,/const reconciliation=reconcileFoodPeriod\(model,sessionId,period\)/);
  assert.match(food,/root\.food\[countryId\]\.agricultureRuntimeV1=model/);
});
