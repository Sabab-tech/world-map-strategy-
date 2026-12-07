import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sourceText = readFileSync(new URL('../omega_home_ministry_engine_v1.js', import.meta.url), 'utf8');
const baselineData = JSON.parse(readFileSync(new URL('../omega_home_ministry_country_police_baseline_v1.json', import.meta.url), 'utf8'));
const events = new Map();
globalThis.window = globalThis;
globalThis.CustomEvent = class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail || null; } };
globalThis.addEventListener = (type, fn) => { const list = events.get(type) || []; list.push(fn); events.set(type, list); };
globalThis.dispatchEvent = event => { for (const fn of events.get(event.type) || []) fn(event); return true; };
globalThis.updateGlobalResourceHUD = () => {};
globalThis.Omega = {};
function setup(treasury = 10000000) {
  globalThis.Game = { playerCountryId: 'AAA', countryId: 'AAA', state: {
    economy: { AAA: { treasury } },
    population: { AAA: { population: 1000000 } },
    simulation: { turn: 0, simulationTimeMs: 0 }
  } };
  globalThis.CountryIOS = { activeCountry: 'AAA' };
  return Game.state;
}
await import('../omega_home_ministry_engine_v1.js');
const api = globalThis.OmegaHomeMinistryEngine;
const DAY = 86400000;

test('15 fixed vehicle tiers have unique names, SVG identities and progressive stats', () => {
  assert.equal(api.VEHICLES.length, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.name)).size, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.id)).size, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.iconId)).size, 15);
  assert.deepEqual(api.VEHICLES.map(v => v.level), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.ok(api.VEHICLES.every(v => v.enduranceHours > 0 && v.rangeKm > 0 && v.maintenancePerDay > 0));
  assert.ok(api.VEHICLES.every(v => v.specialFeatures.length >= 3 && v.strengths && v.tradeoff));
});

test('cooperative country police baseline bootstrap yields between bounded country batches', async () => {
  const state = setup();
  let yields = 0;
  const oldIdleCallback = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = callback => {
    yields++;
    return setImmediate(() => callback({ didTimeout: false, timeRemaining: () => 10 }));
  };
  try {
    const result = await api.bootstrapCountryPoliceBaselinesCooperatively(baselineData.countries, { chunkSize: 8 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.countryCount, baselineData.countries.length);
    assert.equal(result.seededCountries, baselineData.countries.length,
      'all canonical police baselines must still be seeded');
    assert.ok(yields >= Math.ceil(baselineData.countries.length / 8) - 1,
      'country writes must yield at each bounded batch');
    assert.equal(Object.keys(state.interior).length, baselineData.countries.length);
    assert.equal(state.omegaHomePoliceBaselineCountryCount, baselineData.countries.length);
  } finally {
    if (oldIdleCallback === undefined) delete globalThis.requestIdleCallback;
    else globalThis.requestIdleCallback = oldIdleCallback;
  }
});

test('police baseline commits use detached country states and preserve prior saved state objects', async () => {
  const state = setup();
  const row = baselineData.countries.find(item => item.code === 'BD');
  assert.ok(row, 'the test baseline must contain Bangladesh');
  const savedPolice = {
    baselineVersion: 1,
    baselineSource: 'EXISTING_SAVED_POLICE_STATE',
    lastUpdatedTurn: 5,
    policeCount: 1234,
    vehiclesOwned: { 1: 9 },
    crimeBaseline: { version: 1, nested: { source: 'saved' } },
    crimeHistory: [{ turn: 5, incidents: 12 }]
  };
  const savedSnapshot = JSON.parse(JSON.stringify(savedPolice));
  state.interior = { BD: { police: savedPolice } };
  const previousIdle = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = callback => setImmediate(() => callback({ didTimeout: false, timeRemaining: () => 10 }));
  try {
    const result = await api.bootstrapCountryPoliceBaselinesCooperatively(baselineData.countries, { chunkSize: 8 });
    assert.equal(result.ok, true, JSON.stringify(result));
    const committed = state.interior.BD.police;
    assert.notStrictEqual(committed, savedPolice, 'the runtime must not store a caller-owned saved object');
    assert.notStrictEqual(committed.crimeBaseline, savedPolice.crimeBaseline, 'nested saved state must remain detached');
    assert.deepEqual(savedPolice, savedSnapshot, 'bootstrap must not mutate the prior saved object');
    assert.equal(committed.policeCount, 1234, 'existing operational police count remains authoritative');
    const secondCountry = baselineData.countries.find(item => item.code !== 'BD');
    const secondState = state.interior[secondCountry.code].police;
    assert.notStrictEqual(committed, secondState, 'country states must never share one mutable object');
    assert.notStrictEqual(committed.crimeBaseline, secondState.crimeBaseline,
      'country crime baselines must remain independently owned');
  } finally {
    if (previousIdle === undefined) delete globalThis.requestIdleCallback;
    else globalThis.requestIdleCallback = previousIdle;
  }
});

test('180-day police turn catch-up completes with bounded crime history and projected daily records', () => {
  const state = setup(100000000000);
  const countryRows = baselineData.countries;
  const bangladeshBaseline = countryRows.find(row => row.code === 'BD');
  assert.ok(bangladeshBaseline, 'the checked-in Bangladesh police baseline must be available');
  Game.countryId = 'BD';
  Game.playerCountryId = 'BD';
  CountryIOS.activeCountry = 'BD';
  state.economy.BD = { treasury: 100000000000 };
  state.population.BD = { population: bangladeshBaseline.population.value };
  state.simulation = { turn: 0, simulationTimeMs: 0 };
  const boot = api.bootstrapCountryPoliceBaselines(countryRows);
  assert.equal(boot.ok, true, JSON.stringify(boot));
  api.getState('BD');
  const police = state.interior.BD.police;
  assert.ok(police.crimeBaseline?.ratesPer100k, 'the selected country crime baseline must be loaded');
  police.lastPayrollDay = 0;
  police.lastFleetSimulationDay = 0;
  police.lastCrimeSimulationDay = 0;
  state.simulation.simulationTimeMs = 180 * DAY;
  state.simulation.turn = 4320;

  const startedAt = performance.now();
  api.processTurn({ detail: { payload: { countryId: 'BD', turn: 4320 } } });
  const elapsedMs = performance.now() - startedAt;
  const after = api.getState('BD');

  assert.equal(after.lastCrimeSimulationDay, 180);
  assert.equal(after.crimeModel?.lastUpdatedDay, 180);
  assert.equal(after.crimeHistory?.length, 90, 'the daily model must retain its bounded 90-day history');
  assert.ok(after.crimeHistory.every(row => Number.isFinite(row.crimeIndex)));
  assert.ok(after.crimeHistory.every(row => Number.isFinite(row.incidents) && Number.isFinite(row.clearedCases)));
  assert.ok(elapsedMs < 15000, 'a 180-day single-turn catch-up must not rebuild full dashboard snapshots per day: ' + elapsedMs + 'ms');
});

test('recruiting charges upfront cost, increases daily payroll and firing does not charge money', () => {
  const state = setup();
  assert.equal(api.recruitPolice(2, 'AAA').ok, true);
  assert.equal(api.getState('AAA').policeCount, 252);
  assert.equal(state.economy.AAA.treasury, 10000000 - 5000);
  assert.equal(api.getDailyPayroll('AAA'), 252 * 65);
  const before = state.economy.AAA.treasury;
  assert.equal(api.firePolice(1, 'AAA').ok, true);
  assert.equal(state.economy.AAA.treasury, before);
  assert.equal(api.getState('AAA').policeCount, 251);
  assert.equal(api.firePolice(251, 'AAA').reason, 'MINIMUM_FORCE_REQUIRED');
});

test('vehicle tiers cannot be skipped and delivery takes 180 simulation days', () => {
  const state = setup();
  assert.equal(api.orderVehicle(15, 1, 'AAA').reason, 'VEHICLE_TIER_LOCKED');
  assert.equal(api.orderVehicle(1, 2, 'AAA').ok, true);
  assert.equal(state.economy.AAA.treasury, 9990000);
  assert.equal(api.orderVehicle(1, 1, 'AAA').reason, 'PROCUREMENT_ALREADY_IN_PROGRESS');
  state.simulation.simulationTimeMs = 180 * DAY;
  state.simulation.turn = 4320;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 4320 } } });
  assert.equal(api.getState('AAA').vehiclesOwned[1], 2);
  assert.equal(api.getState('AAA').unlockedVehicleLevel, 2);
  assert.equal(api.getState('AAA').pendingVehicleOrder, null);
  assert.equal(api.orderVehicle(15, 1, 'AAA').reason, 'VEHICLE_TIER_LOCKED');
  assert.equal(api.orderVehicle(2, 1, 'AAA').ok, true);
});

test('academy upgrades unlock training quality and costs scale with level', () => {
  setup();
  assert.equal(api.upgradeTraining(2, 'AAA').reason, 'ACADEMY_LEVEL_TOO_LOW');
  assert.equal(api.estimateFacilityCost('academy', 1, 'AAA'), 30000);
  assert.equal(api.buildFacility('academy', 1, 'AAA').ok, true);
  assert.equal(api.getState('AAA').facilityLevels.academy, 2);
  assert.equal(api.upgradeTraining(2, 'AAA').ok, true);
  assert.equal(api.getState('AAA').trainingQualityLevel, 2);
});

test('research completes only after its simulation-time duration', () => {
  const state = setup();
  assert.equal(api.startResearch('antiRiot', 'AAA').ok, true);
  assert.equal(api.getState('AAA').tacticsResearched.antiRiot, false);
  state.simulation.simulationTimeMs = 30 * DAY;
  state.simulation.turn = 720;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 720 } } });
  assert.equal(api.getState('AAA').tacticsResearched.antiRiot, true);
  assert.equal(api.getState('AAA').pendingResearch, null);
});

test('agent hiring reduces modeled risk and payroll settles elapsed simulation days', () => {
  const state = setup();
  assert.equal(api.recruitAgents(1, 'AAA').ok, true);
  assert.equal(api.getState('AAA').sabotageRisk, 41);
  const before = state.economy.AAA.treasury;
  state.simulation.simulationTimeMs = DAY;
  state.simulation.turn = 24;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 24 } } });
  assert.equal(state.economy.AAA.treasury, before - (250 * 65 + 500));
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 25 } } });
  assert.equal(state.economy.AAA.treasury, before - (250 * 65 + 500));
});

test('vehicle maintenance is included in daily security operating cost', () => {
  const state = setup();
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned[1] = 2;
  assert.equal(api.getDailyPayroll('AAA'), 250 * api.POLICE_SALARY_PER_DAY);
  assert.equal(api.getDailyOperatingCost('AAA'), 250 * api.POLICE_SALARY_PER_DAY + 2 * api.VEHICLES[0].maintenancePerDay);
});

test('agents can be assigned to an existing rival and reports expose only recorded fields', () => {
  const state = setup();
  state.economy.BBB = { treasury: 4000000, gdp: 50000000 };
  state.population.BBB = { population: 500000 };
  assert.deepEqual(api.getAvailableCountries('AAA'), ['BBB']);
  const recruited = api.recruitAgents(2, 'AAA', 'BBB');
  assert.equal(recruited.ok, true);
  assert.equal(api.getState('AAA').agentDeployments.BBB, 2);
  state.simulation.simulationTimeMs = 7 * DAY;
  state.simulation.turn = 168;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 168 } } });
  const reports = api.getState('AAA').intelligenceReports;
  assert.ok(reports.length >= 1);
  assert.equal(reports[0].targetCountryId, 'BBB');
  assert.ok(reports[0].observations.some(item => item.field === 'economy.gdp' && item.value === 50000000));
  assert.ok(reports[0].observations.every(item => item.value !== null && Number.isFinite(item.value)));
});

test('finance available ledger is authoritative when economy treasury is also present', () => {
  const state = setup();
  const economyTreasury = state.economy.AAA.treasury;
  state.finance = { AAA: { available: 100000, reserves: 200000 } };
  assert.equal(api.getTreasury('AAA').source, 'FINANCE_AVAILABLE');
  assert.equal(api.recruitPolice(2, 'AAA').ok, true);
  assert.equal(state.finance.AAA.available, 95000);
  assert.equal(state.economy.AAA.treasury, economyTreasury);
});

test('missing treasury does not mark a due payroll day as paid', () => {
  const state = setup(null);
  api.getState('AAA');
  state.simulation.simulationTimeMs = DAY;
  state.simulation.turn = 24;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 24 } } });
  assert.equal(api.getState('AAA').lastPayrollDay, 0);
  state.economy.AAA.treasury = 1000000;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 24 } } });
  assert.equal(api.getState('AAA').lastPayrollDay, 1);
  assert.equal(state.economy.AAA.treasury, 1000000 - 250 * api.POLICE_SALARY_PER_DAY);
});

test('finance spending uses the finance-owned transaction when OMEGA interop is available', () => {
  const state = {
    economy: { AAA: { treasury: 987654 } },
    finance: { AAA: { available: 100000, reserves: 200000 } },
    population: { AAA: { population: 1000000 } },
    simulation: { turn: 0, simulationTimeMs: 0 }
  };
  const handlers = new Map();
  const mesh = {
    registerCommandHandler(commandType, owner, handler) {
      handlers.set(commandType, { owner, handler });
    },
    dispatchCommand(source, action, country, payload = {}, options = {}) {
      const type = options.commandType || action;
      const registered = handlers.get(type);
      if (!registered) return { status: 'UNHANDLED' };
      const staged = {};
      const transaction = {
        get(path) {
          if (path === 'finance.available') return state.finance[country]?.available;
          if (path === 'economy') return state.economy[country];
          if (path === 'interior.police') return state.interior?.[country]?.police;
          return undefined;
        },
        set(path, value) { staged[path] = value; }
      };
      const result = registered.handler({ countryId: country, payload, simulationTurn: options.turn || 0 }, {
        countryId: country, simulationTurn: options.turn || 0, stateTransaction: transaction
      });
      if (result && result.accepted === false) return { status: 'FAILED', result };
      for (const [path, value] of Object.entries(staged)) {
        if (path === 'finance.available') state.finance[country].available = value;
        else if (path === 'interior.police') {
          state.interior ||= {};
          state.interior[country] ||= {};
          state.interior[country].police = value;
        } else if (path === 'economy') state.economy[country] = value;
      }
      return { status: 'APPLIED', result };
    }
  };
  const world = {
    Game: { state, playerCountryId: 'AAA', countryId: 'AAA' },
    CountryIOS: { activeCountry: 'AAA' },
    Omega: { MinistryInteroperability: mesh },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail || null; } },
    addEventListener() {},
    dispatchEvent() { return true; },
    updateGlobalResourceHUD() {}
  };
  world.window = world;
  new Function('window', sourceText)(world);
  const result = world.OmegaHomeMinistryEngine.recruitPolice(1, 'AAA');
  assert.equal(result.ok, true);
  assert.equal(state.finance.AAA.available, 97500);
  assert.equal(state.economy.AAA.treasury, 987654);
  assert.equal(handlers.get('HOME_POLICE_FINANCE_CASH_ADJUST').owner, 'finance');
  assert.equal(state.interior.AAA.police.policeCount, 251);
});


test('each police vehicle has a distinct role, visual ID and feature profile', () => {
  setup();
  assert.equal(api.VEHICLES.length, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.id)).size, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.iconId)).size, 15);
  assert.equal(new Set(api.VEHICLES.map(v => v.name)).size, 15);
  assert.ok(api.VEHICLES.every(v => v.specialFeatures.length >= 3));
  assert.ok(api.VEHICLES.every(v => v.strengths && v.tradeoff && v.specialty && v.terrain));
  assert.ok(api.VEHICLES.every(v => Object.keys(v.capabilities).length === 8 &&
    Object.values(v.capabilities).every(n => n >= 0 && n <= 100)));
  assert.equal(api.GUARD_MISSIONS.length, 6);
});

test('guard-out deployment reserves owned vehicles and police officers until stand-down', () => {
  const state = setup();
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 2 };
  const preview = api.getGuardDeploymentPreview(1, 'industrial_guard', 2, 'AAA');
  assert.equal(preview.ok, true);
  assert.equal(preview.requiredOfficers, api.VEHICLES[0].capacity * 2);
  const deployed = api.deployGuard(1, 2, 'industrial_guard', 'Aluminium Plant North Gate', 'AAA');
  assert.equal(deployed.ok, true);
  assert.equal(deployed.deployment.quantity, 2);
  assert.equal(deployed.deployment.sector, 'Aluminium Plant North Gate');
  assert.equal(api.getGuardCapacity('AAA').availableVehicles[1], 0);
  assert.equal(api.getGuardCapacity('AAA').availableOfficers, 250 - api.VEHICLES[0].capacity * 2);
  assert.equal(api.deployGuard(1, 1, 'urban_patrol', 'Sector 5', 'AAA').reason, 'INSUFFICIENT_UNASSIGNED_VEHICLES');
  assert.ok(api.getGuardCoverageForIncident('INDUSTRIAL_SABOTAGE', 'AAA') > 0);
  assert.equal(api.getGuardCoverageForIncident('INDUSTRIAL_SABOTAGE', 'AAA') >=
    api.getGuardCoverageForIncident('CIVIL_UNREST', 'AAA'), true);
  const stoodDown = api.standDownGuard(deployed.deployment.id, 'AAA');
  assert.equal(stoodDown.ok, true);
  assert.equal(stoodDown.releasedVehicles, 2);
  assert.equal(api.getGuardCapacity('AAA').availableVehicles[1], 2);
  assert.equal(api.getGuardCapacity('AAA').availableOfficers, 250);
});

test('guard-out refuses deployments without owned vehicles, enough officers, or valid mission', () => {
  const state = setup();
  assert.equal(api.deployGuard(1, 1, 'urban_patrol', 'City Centre', 'AAA').reason, 'INSUFFICIENT_UNASSIGNED_VEHICLES');
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1 };
  state.interior.AAA.police.policeCount = 2;
  assert.equal(api.deployGuard(1, 1, 'industrial_guard', 'Factory Gate', 'AAA').reason, 'INSUFFICIENT_UNASSIGNED_OFFICERS');
  assert.equal(api.deployGuard(1, 1, 'not-a-mission', 'Factory Gate', 'AAA').reason, 'GUARD_MISSION_INVALID');
  assert.equal(api.getGuardDeploymentPreview(1, 'urban_patrol', 101, 'AAA').reason, 'GUARD_QUANTITY_INVALID');
});

test('guard deployments bind to recorded factories and only protect their selected asset', () => {
  const state = setup();
  state.economy.AAA.factories = [
    { factoryId: 'AL-01', name: 'Aluminium Plant North Gate', type: 'factory', productionCapacity: 100, operationalStatus: 'ACTIVE' },
    { factoryId: 'ST-02', name: 'Steelworks South', type: 'industrial factory', productionCapacity: 120, operationalStatus: 'ACTIVE' },
    { factoryId: 'OLD-03', name: 'Closed old plant', type: 'factory', productionCapacity: 0, operationalStatus: 'CLOSED' },
    { factoryId: 'PL-04', name: 'Future planned plant', type: 'factory', productionCapacity: 0, operationalStatus: 'PLANNED' }
  ];
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1 };
  const assets = api.getGuardableAssets('AAA');
  assert.deepEqual(assets.map(x => x.id), ['AL-01', 'ST-02']);
  assert.equal(assets[0].name, 'Aluminium Plant North Gate');
  const deployed = api.deployGuard(1, 1, 'industrial_guard', 'Aluminium Plant North Gate', 'AAA', 'AL-01');
  assert.equal(deployed.ok, true, JSON.stringify(deployed));
  assert.equal(deployed.deployment.assetId, 'AL-01');
  assert.equal(deployed.deployment.assetName, 'Aluminium Plant North Gate');
  assert.ok(api.getGuardCoverageForIncident('INDUSTRIAL_SABOTAGE', 'AAA', 'AL-01') > 0);
  assert.equal(api.getGuardCoverageForIncident('INDUSTRIAL_SABOTAGE', 'AAA', 'ST-02'), 0);
  assert.equal(api.getGuardCoverageForIncident('INDUSTRIAL_SABOTAGE', 'AAA'), 0);
  assert.ok(sourceText.includes('rows[Math.max(0,Math.floor(num(week)||0))%rows.length]'), 'guard preview must use the recorded asset selection index');
  assert.match(sourceText, /incident\.simulationWeek%candidates\.length/, 'the economy damage transaction must use the same incident-to-asset index');

  assert.equal(api.deployGuard(1, 1, 'industrial_guard', 'Imaginary factory', 'AAA', 'FAKE-99').reason, 'GUARD_ASSET_UNAVAILABLE');
  assert.equal(api.standDownGuard(deployed.deployment.id, 'AAA').ok, true);
});

test('simulation incident records the deterministic target asset and matching guard coverage', () => {
  const state = setup();
  state.economy.AAA.factories = [
    { factoryId: 'AL-01', name: 'Aluminium Plant North Gate', type: 'factory', productionCapacity: 100, operationalStatus: 'ACTIVE' },
    { factoryId: 'ST-02', name: 'Steelworks South', type: 'industrial factory', productionCapacity: 120, operationalStatus: 'ACTIVE' }
  ];
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1 };
  state.interior.AAA.police.sabotageRisk = 95;
  const deployment = api.deployGuard(1, 1, 'industrial_guard', 'Aluminium Plant North Gate', 'AAA', 'AL-01');
  assert.equal(deployment.ok, true, JSON.stringify(deployment));

  // Deterministic fixture: week 10 / turn 1680 selects Industrial Sabotage
  // and has a detection roll high enough to preserve an actionable incident.
  const week = 10;
  state.simulation.simulationTimeMs = week * 7 * DAY;
  state.simulation.turn = 1680;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 1680 } } });
  const incident = api.getState('AAA').incidentLedger.at(-1);
  assert.ok(incident);
  assert.equal(incident.type, 'INDUSTRIAL_SABOTAGE');
  assert.equal(incident.targetAssetId, 'AL-01');
  assert.equal(incident.targetAssetName, 'Aluminium Plant North Gate');
  assert.ok(incident.guardMitigationPercent > 0);
  assert.equal(incident.activeGuardDeployments, 1);
});

test('vehicle route suitability differentiates urban, highway and border platforms', () => {
  setup();
  const environments = api.getOperatingEnvironments();
  assert.deepEqual(environments.map(x => x.id), ['city', 'highway', 'rural', 'border', 'industrial', 'mountain', 'coastal']);
  assert.equal(api.getRoadConditions().length, 5);
  const cityCar = api.getVehicleUseAssessment(1, 'city', 'congested', 'AAA');
  const cityCarAtBorder = api.getVehicleUseAssessment(1, 'border', 'rough', 'AAA');
  const borderSUV = api.getVehicleUseAssessment(7, 'border', 'rough', 'AAA');
  assert.ok(cityCar.fit > cityCarAtBorder.fit, JSON.stringify({ cityCar, cityCarAtBorder }));
  assert.ok(borderSUV.fit > cityCarAtBorder.fit + 45, JSON.stringify({ cityCarAtBorder, borderSUV }));
  assert.ok(cityCarAtBorder.wearPerDay > cityCar.wearPerDay);
  assert.ok(cityCarAtBorder.damageRisk > cityCar.damageRisk);
  assert.ok(borderSUV.dailyDistanceKm < api.getVehicleUseAssessment(7, 'border', 'smooth', 'AAA').dailyDistanceKm);
});

test('deployment rejects severely mismatched vehicles and reserves individually identified fleet units', () => {
  const state = setup();
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1, 7: 1 };
  state.interior.AAA.police.unlockedVehicleLevel = 7;
  const inventory = api.getVehicleFleet('AAA');
  assert.equal(inventory.length, 2);
  assert.equal(new Set(inventory.map(x => x.id)).size, 2);
  assert.equal(api.deployGuard(1, 1, 'border_interdiction', 'Remote border', 'AAA', null, 'border', 'rough').reason, 'VEHICLE_ROUTE_MISMATCH');
  const suited = api.deployGuard(7, 1, 'border_interdiction', 'Remote border', 'AAA', null, 'border', 'rough');
  assert.equal(suited.ok, true, JSON.stringify(suited));
  assert.equal(suited.deployment.environmentId, 'border');
  assert.equal(suited.deployment.roadCondition, 'rough');
  assert.equal(suited.deployment.vehicleIds.length, 1);
  assert.equal(api.getVehicleFleet('AAA').find(x => x.id === suited.deployment.vehicleIds[0]).status, 'DEPLOYED');
  assert.equal(api.serviceVehicle(suited.deployment.vehicleIds[0], 'AAA').reason, 'VEHICLE_STILL_DEPLOYED');
});

test('fleet turn indexes preserve deployed assignments across multi-unit deployments', () => {
  const world = setup(1000000000);
  api.getState('AAA');
  const police = world.interior.AAA.police;
  police.vehiclesOwned = { 1: 12, 7: 12 };
  police.unlockedVehicleLevel = 7;
  const first = api.deployGuard(1, 6, 'urban_patrol', 'Rural patrol perimeter', 'AAA', null, 'rural', 'rough');
  const second = api.deployGuard(7, 6, 'border_interdiction', 'Northern border', 'AAA', null, 'border', 'rough');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(second.ok, true, JSON.stringify(second));
  const assignedIds = new Set([...first.deployment.vehicleIds, ...second.deployment.vehicleIds]);
  assert.equal(assignedIds.size, 12);
  police.lastFleetSimulationDay = 0;
  world.simulation.simulationTimeMs = 30 * DAY;
  world.simulation.turn = 720;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 720 } } });
  const current = api.getState('AAA');
  assert.equal(current.lastFleetSimulationDay, 30, 'fleet runtime must process the entire elapsed day range');
  const currentIds = new Set(current.vehicleFleet.map(row => row.id));
  assert.ok([...assignedIds].every(id => currentIds.has(id)), 'every deployed vehicle must remain in the canonical fleet');
  assert.ok(current.guardDeployments.some(row => row.id === first.deployment.id));
  assert.ok(current.guardDeployments.some(row => row.id === second.deployment.id));
  for (const id of assignedIds) {
    const unit = current.vehicleFleet.find(row => row.id === id);
    assert.equal(unit.status, 'DEPLOYED');
    assert.ok(Number.isFinite(unit.condition) && unit.condition >= 0 && unit.condition <= 100,
      'fleet indexing must preserve each vehicle condition within its authoritative range');
  }
  const unassigned = current.vehicleFleet.filter(row => !assignedIds.has(row.id));
  assert.equal(unassigned.length, 12);
  assert.ok(unassigned.every(row => row.status === 'AVAILABLE'));
});

test('wrong-route driving degrades vehicle condition and forces scheduled service before it can be reassigned', () => {
  const state = setup();
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1 };
  const deployment = api.deployGuard(1, 1, 'urban_patrol', 'Secondary roads', 'AAA', null, 'rural', 'rough');
  assert.equal(deployment.ok, true, JSON.stringify(deployment));
  assert.ok(deployment.environmentAssessment.fit < 40);
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 0 } } });
  state.simulation.simulationTimeMs = 100 * DAY;
  state.simulation.turn = 2400;
  api.processTurn({ detail: { payload: { countryId: 'AAA', turn: 2400 } } });
  let fleet = api.getVehicleFleet('AAA');
  assert.equal(fleet.length, 1);
  assert.equal(fleet[0].status, 'MAINTENANCE_DUE');
  assert.ok(fleet[0].condition < 70, JSON.stringify(fleet[0]));
  assert.ok(fleet[0].odometerKm >= fleet[0].nextServiceAtKm);
  assert.equal(api.getGuardCapacity('AAA').availableVehicles[1], 0);
  assert.equal(api.getState('AAA').guardDeployments.length, 0);
  const before = state.economy.AAA.treasury;
  const repair = api.serviceVehicle(fleet[0].id, 'AAA');
  assert.equal(repair.ok, true, JSON.stringify(repair));
  fleet = api.getVehicleFleet('AAA');
  assert.equal(fleet[0].condition, 100);
  assert.equal(fleet[0].status, 'AVAILABLE');
  assert.ok(fleet[0].nextServiceAtKm > fleet[0].odometerKm);
  assert.ok(state.economy.AAA.treasury < before);
  assert.ok(api.getGuardCapacity('AAA').availableVehicles[1] === 1);
});

test('poorly matched and harsh routes have a higher wear forecast than well matched smooth routes', () => {
  setup();
  const suited = api.getVehicleUseAssessment(7, 'border', 'smooth', 'AAA');
  const harsh = api.getVehicleUseAssessment(1, 'rural', 'rough', 'AAA');
  assert.ok(harsh.wearPerDay > suited.wearPerDay * 1.5, JSON.stringify({ suited, harsh }));
  assert.ok(harsh.damageRisk > suited.damageRisk);
});

test('strategic recommendations prefer a city vehicle in traffic and a border platform on rough frontier routes', () => {
  const state = setup();
  api.getState('AAA');
  state.interior.AAA.police.vehiclesOwned = { 1: 1, 7: 1, 10: 1 };
  state.interior.AAA.police.unlockedVehicleLevel = 10;
  const urban = api.getVehicleRecommendations('urban_patrol', 'city', 'congested', 1, 'AAA');
  assert.ok(urban.length >= 2);
  assert.equal(urban[0].vehicleLevel, 1, JSON.stringify(urban));
  assert.ok(urban[0].environmentFit > urban[1].environmentFit);
  assert.ok(urban[0].strategicScore > urban[1].strategicScore);

  const frontier = api.getVehicleRecommendations('border_interdiction', 'border', 'rough', 1, 'AAA');
  assert.ok(frontier.length >= 1);
  assert.equal(frontier[0].vehicleLevel, 7, JSON.stringify(frontier));
  assert.ok(frontier[0].environmentFit >= 65);
  assert.ok(frontier[0].estimatedWear30Days < 10);
});

test('purchases fail closed when treasury is unavailable and advice is non-mutating', () => {
  setup(null);
  assert.equal(api.recruitPolice(5, 'AAA').reason, 'TREASURY_DATA_UNAVAILABLE');
  setup();
  const balance = Game.state.economy.AAA.treasury;
  const advice = api.advice('vehicle', { level: 1 }, 'AAA');
  assert.ok(advice.amount > 0);
  assert.equal(advice.cost, advice.amount * api.VEHICLES[0].cost);
  assert.equal(Game.state.economy.AAA.treasury, balance);
  assert.equal(api.FACILITIES.length, 10);
  assert.equal(api.TACTICS.length, 5);
});


test('world fleet registry includes every baseline country and ties vehicle orders, delivery, efficiency and crime to the same runtime state', () => {
  const DAY = 86400000;
  const rows = baselineData.countries;
  setup(1000000000);
  globalThis.Game.countryId = 'BD';
  globalThis.Game.playerCountryId = 'BD';
  globalThis.CountryIOS.activeCountry = 'BD';
  globalThis.Game.state.economy.BD = { treasury: 1000000000 };
  globalThis.Game.state.population.BD = { population: rows.find(row => row.code === 'BD').population.value };
  globalThis.Game.state.simulation = { turn: 0, simulationTimeMs: 0 };
  const boot = api.bootstrapCountryPoliceBaselines(rows);
  assert.equal(boot.ok, true, JSON.stringify(boot));
  const registry = api.getWorldFleetSnapshot();
  assert.equal(registry.available, true);
  assert.equal(registry.countryCount, 249);
  assert.equal(registry.countries.length, 249);
  assert.equal(new Set(registry.countries.map(row => row.countryCode)).size, 249);
  assert.equal(registry.totalBaselineUnits, rows.reduce((sum, row) => sum + row.baselineFleet.totalUnits, 0));
  assert.ok(registry.countries.every(row => Object.keys(row.ownedCountsByTier).length === api.VEHICLES.length));
  const baseline = rows.find(row => row.code === 'BD');
  const before = api.getCountryFleetSnapshot('BD');
  assert.equal(before.ownedUnits, baseline.baselineFleet.totalUnits);
  assert.equal(before.dataQuality.startsWith('MODELED_ESTIMATE_NOT_OBSERVED_ROSTER:'), true);
  const baselineCrime = api.getCrimeSnapshot('BD');
  assert.equal(baselineCrime.available, true);
  const efficiencyBefore = api.getState('BD').policeEfficiency;
  const ordered = api.orderVehicle(1, 100, 'BD');
  assert.equal(ordered.ok, true, JSON.stringify(ordered));
  const transit = api.getCountryFleetSnapshot('BD');
  assert.equal(transit.ownedUnits, before.ownedUnits, 'vehicles do not become operational before delivery');
  assert.equal(transit.inTransitUnits, 100, 'a successfully paid order must be visible immediately');
  assert.equal(transit.committedUnits, before.ownedUnits + 100);
  const crimeWhileInTransit = api.getCrimeSnapshot('BD');
  assert.equal(crimeWhileInTransit.projectedCrimeIndex, baselineCrime.projectedCrimeIndex,
    'in-transit vehicles must not affect the active policing result before delivery');
  const raw = globalThis.Game.state.interior.BD.police;
  raw.lastPayrollDay = 180;
  raw.lastFleetSimulationDay = 180;
  raw.lastCrimeSimulationDay = 180;
  globalThis.Game.state.simulation.simulationTimeMs = 180 * DAY;
  globalThis.Game.state.simulation.turn = 4320;
  api.processTurn({ detail: { payload: { countryId: 'BD', turn: 4320 } } });
  const delivered = api.getCountryFleetSnapshot('BD');
  assert.equal(delivered.ownedUnits, before.ownedUnits + 100);
  assert.equal(delivered.inTransitUnits, 0);
  assert.equal(delivered.committedUnits, before.ownedUnits + 100);
  assert.equal(delivered.operationalUnits, before.operationalUnits + 100);
  assert.ok(api.getState('BD').policeEfficiency > efficiencyBefore, 'vehicle delivery must improve the police-efficiency stat');
  const afterCrime = api.getCrimeSnapshot('BD');
  assert.ok(afterCrime.projectedCrimeIndex < baselineCrime.projectedCrimeIndex,
    'delivered operational vehicles must lower the modeled projected crime index');
});
