import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const home = readFileSync(new URL('../omega_home_ministry_engine_v1.js', import.meta.url), 'utf8');
const hardening = readFileSync(new URL('../omega_resource_system_hardening_v1.js', import.meta.url), 'utf8');
const resource = readFileSync(new URL('../resource_ministry_engine.js', import.meta.url), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'expected source section: ' + start);
  return source.slice(from, to);
}

test('Home Ministry fleet reconciliation uses bounded per-pass indexes', () => {
  const reconcile = section(home, 'function ensureFleetInventory(state,country){', 'function environmentSpec(environmentId)');
  assert.match(reconcile, /countByLevel=new Map\(\)/);
  assert.match(reconcile, /fleetById=new Map\(\)/);
  assert.match(reconcile, /availableByLevel=new Map\(\)/);
  assert.doesNotMatch(reconcile, /state\.vehicleFleet\.filter\(|state\.vehicleFleet\.some\(/,
    'each deployment must not rescan the complete fleet');
  assert.match(reconcile, /availableCursorByLevel/);
  const baseline = section(home, 'function applyPoliceBaselineRange(rows,start,end,context){', 'function finishPoliceBaselineBootstrap(context)');
  assert.match(baseline, /const state=raw\?mergeState\(raw\):baseState\(\)/);
  assert.match(baseline, /root\.interior\[cid\]\.police=result\.state/);
  assert.doesNotMatch(baseline, /clone\(result\.state\)/,
    'the already detached country state must not be deep-cloned a second time');
  assert.match(reconcile, /availableCursorByLevel/);
});

test('Home Ministry daily fleet advance avoids repeated vehicle and deployment scans', () => {
  const advance = section(home, 'function advanceFleetSimulation(state,country,toDay){', 'function recruitPolice(amount,country)');
  assert.match(advance, /unitById=new Map\(\)/);
  assert.match(advance, /routeAssessmentByKey=new Map\(\)/);
  assert.match(advance, /deployedIds=new Set\(\)/);
  assert.doesNotMatch(advance, /state\.vehicleFleet\.find\(/,
    'vehicle IDs must resolve through one per-pass index');
  assert.doesNotMatch(advance, /state\.guardDeployments\|\|\[\]\)\.some\(/,
    'fleet status reconciliation must use the deployed-ID set');
});

test('Home Ministry operating cost reuses deployment ownership and route assessments', () => {
  const operatingCost = section(home, 'function dailyOperatingCost(s){', 'function getCrimeSimulationProjection(country,suppliedState,sharedCrimeContext)');
  assert.match(operatingCost, /deploymentByVehicleId=new Map\(\)/);
  assert.match(operatingCost, /assessmentByDeployment=new Map\(\)/);
  assert.doesNotMatch(operatingCost, /VEHICLES\.find\(/);
  assert.doesNotMatch(operatingCost, /guardDeployments\)\|\|\[\]\)\.find\(/);
});

test('factory recipe repair is copy-on-write and keeps unchanged factory objects intact', () => {
  const repair = section(hardening, 'function ensureFactoryRecipes(){', 'function logisticsConstraints(p={})');
  assert.match(repair, /const assets=econ\.productionAssets/);
  assert.match(repair, /if\(!nextAssets\)nextAssets=assets\.slice\(\)/);
  assert.match(repair, /if\(addInputs\)/);
  assert.match(repair, /if\(addOutputs\)/);
  assert.doesNotMatch(repair, /productionAssets\.map\(/,
    'unchanged factory rows must not be cloned or replaced on every turn');
});

test('optional semantic graph remains explicitly request-driven', () => {
  const initStart = resource.indexOf('async init()');
  const initEnd = resource.indexOf('_mergeRuntimeDeposits(rows, sourceDatasetId)', initStart);
  const init = resource.slice(initStart, initEnd);
  const methodStart = resource.indexOf('async bootstrapOptionalSemanticGraph()');
  const methodEnd = resource.indexOf('async init()', methodStart);
  assert.ok(methodStart >= 0 && methodEnd > methodStart);
  assert.match(init, /GSRSK_MASTER_ENGINE_BOOTSTRAP_REQUESTED/);
  assert.doesNotMatch(init, /requestIdleCallback\(runSemanticBootstrap/);
  assert.match(resource.slice(methodStart, methodEnd), /GSRSK_MASTER_ENGINE_BOOTSTRAP_COMPLETE/);
});
