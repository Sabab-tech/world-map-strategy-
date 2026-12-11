import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dataPath = fileURLToPath(new URL('../omega_home_ministry_country_police_baseline_v1.json', import.meta.url));
const baselineData = JSON.parse(readFileSync(dataPath, 'utf8'));
const populationRows = baselineData.countries.filter(row => Number(row.population?.value) > 0);
const observedHomicideRows = baselineData.countries.filter(row => Number.isFinite(Number(row.crime?.observedHomicide?.ratePer100k)));
const vehicleTypes = baselineData.vehicles;
const events = new Map();
globalThis.window = globalThis;
globalThis.Omega = {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail || null; } };
globalThis.addEventListener = (type, fn) => { const rows = events.get(type) || []; rows.push(fn); events.set(type, rows); };
globalThis.dispatchEvent = event => { for (const fn of events.get(event.type) || []) fn(event); return true; };
globalThis.updateGlobalResourceHUD = () => {};
globalThis.Game = { countryId: 'BD', currentActiveCountry: 'BD', state: {
  economy: { BD: { treasury: 12_000_000, gdp: 250_000_000_000 } },
  finance: { BD: { available: 12_000_000, reserves: 0 } },
  population: { BD: { population: baselineData.countries.find(row => row.iso3 === 'BGD').population.value } },
  simulation: { turn: 0, simulationTimeMs: 0 }
} };
globalThis.CountryIOS = { activeCountry: 'BD' };

const financeModel = {
  countryCode: 'BD', treasuryBalanceUsd: 12_000_000, revision: 0, fiscalYearIndex: 0, ledger: [],
  allocations: {
    interior: { budgetUsd: 10_000_000, spentUsd: 0, remainingUsd: 10_000_000 },
    defense: { budgetUsd: 10_000_000, spentUsd: 0, remainingUsd: 10_000_000 }
  }
};
let transactionSequence = 0;
const financeApi = {
  diagnostics: () => ({ initialized: true }),
  getPlayerCountry: () => ({ countryCode: 'BD', name: 'Bangladesh', iso3: 'BGD' }),
  resolveCountry(value) {
    const raw = String(value || '').toUpperCase().replace(/[\s_-]+/g, '');
    const row = baselineData.countries.find(item =>
      [item.code, item.iso2, item.iso3, item.name].some(alias => String(alias || '').toUpperCase().replace(/[\s_-]+/g, '') === raw));
    return row ? { countryCode: row.iso2 || row.code, countryName: row.name, name: row.name, iso3: row.iso3 } : null;
  },
  getFinanceState(value) { return String(value || '').toUpperCase() === 'BD' ? financeModel : null; },
  applyAction(action) {
    if (action.type === 'rollback-home-ministry-expense') {
      const row = financeModel.ledger.find(item => item.transactionId === action.transactionId);
      if (!row || row.reversedBy) return { ok: false, code: 'ROLLBACK_REFERENCE_INVALID' };
      row.reversedBy = 'RB-' + row.transactionId;
      const allocation = financeModel.allocations[row.department];
      allocation.spentUsd = Math.max(0, allocation.spentUsd - row.amountUsd);
      allocation.remainingUsd = allocation.budgetUsd - allocation.spentUsd;
      financeModel.treasuryBalanceUsd += row.amountUsd;
      financeModel.revision++;
      return { ok: true, code: 'ROLLED_BACK' };
    }
    if (action.type !== 'spend-budget') return { ok: false, code: 'UNSUPPORTED_ACTION' };
    const allocation = financeModel.allocations[action.department];
    const amount = Number(action.amountUsd);
    if (!allocation || !(amount > 0)) return { ok: false, code: 'INVALID_EXPENSE' };
    if (amount > allocation.remainingUsd + 0.01) return { ok: false, code: 'ALLOCATION_LIMIT_EXCEEDED', treasuryBalanceUsd: financeModel.treasuryBalanceUsd };
    if (amount > financeModel.treasuryBalanceUsd + 0.01) return { ok: false, code: 'INSUFFICIENT_TREASURY', treasuryBalanceUsd: financeModel.treasuryBalanceUsd };
    allocation.spentUsd += amount;
    allocation.remainingUsd = Math.max(0, allocation.budgetUsd - allocation.spentUsd);
    financeModel.treasuryBalanceUsd -= amount;
    financeModel.revision++;
    const transactionId = 'POL-' + (++transactionSequence);
    financeModel.ledger.push({ transactionId, fiscalYearIndex: financeModel.fiscalYearIndex,
      action: 'EXPENSE', department: action.department, category: action.spendType,
      amountUsd: amount, description: String(action.description || ''), balanceAfterUsd: financeModel.treasuryBalanceUsd });
    globalThis.Game.state.finance.BD.available = financeModel.treasuryBalanceUsd;
    return { ok: true, code: 'EXPENSE_POSTED', transactionId, treasuryBalanceUsd: financeModel.treasuryBalanceUsd };
  }
};
globalThis.OmegaFinanceMinistry = financeApi;
globalThis.Omega.FinanceMinistry = financeApi;
await import('../omega_home_ministry_engine_v1.js');
const engine = globalThis.OmegaHomeMinistryEngine;

beforeEach(() => {
  // Keep country and Finance mutations from one test from starving the next test.
  financeModel.treasuryBalanceUsd = 12_000_000;
  financeModel.revision = 0;
  financeModel.fiscalYearIndex = 0;
  financeModel.ledger.length = 0;
  financeModel.allocations = {
    interior: { budgetUsd: 10_000_000, spentUsd: 0, remainingUsd: 10_000_000 },
    defense: { budgetUsd: 10_000_000, spentUsd: 0, remainingUsd: 10_000_000 }
  };
  transactionSequence = 0;
  globalThis.Game.countryId = 'BD';
  globalThis.Game.currentActiveCountry = 'BD';
  globalThis.CountryIOS.activeCountry = 'BD';
  globalThis.Game.state.interior = {};
  globalThis.Game.state.economy = { BD: { treasury: 12_000_000, gdp: 250_000_000_000 } };
  globalThis.Game.state.finance = { BD: { available: 12_000_000, reserves: 0 } };
  globalThis.Game.state.population = {
    BD: { population: baselineData.countries.find(row => row.iso3 === 'BGD').population.value }
  };
  globalThis.Game.state.simulation = { turn: 0, simulationTimeMs: 0 };
});


test('world police baseline covers the full country registry with provenance-separated population and homicide rows', () => {
  assert.equal(baselineData.schemaVersion, '1.0.0');
  assert.equal(baselineData.countries.length, 249);
  assert.equal(vehicleTypes.length, 15);
  assert.ok(populationRows.length >= 210);
  assert.ok(observedHomicideRows.length >= 180);
  assert.ok(baselineData.countries.every(row => row.baselinePolice?.source === 'MODELED_POLICY_BASELINE_NOT_OBSERVED_ROSTER'));
  assert.ok(baselineData.countries.every(row => Object.values(row.crime.rateSources).every(source =>
    source === 'MODELED_SIMULATION_BASELINE' || source.startsWith('WORLD_BANK_'))));
  assert.ok(baselineData.countries.every(row => Object.values(row.baselineFleet.countsByTier).reduce((sum,n)=>sum+Number(n),0) === row.baselineFleet.totalUnits));
  assert.ok(baselineData.countries.every(row => String(row.baselineFleet?.modelNote || '').startsWith('MODELED_ESTIMATE_NOT_OBSERVED_ROSTER:')), 'every country fleet must disclose that its starting roster is modeled, not observed');
  assert.ok(baselineData.countries.every(row => row.fleetProfile?.source === 'MODELED_FROM_COUNTRY_URBANIZATION_GEOGRAPHY_CITY_NETWORK_AND_ECONOMY'));
  assert.ok(new Set(baselineData.countries.map(row => JSON.stringify(row.baselineFleet.countsByTier))).size > 180);
  assert.ok(baselineData.countries.every(row => row.fleetProfile?.premiumTierPolicy === 'PRESERVE_PREVIOUS_COUNTRY_STARTING_COUNTS_FOR_TIERS_9_TO_15'));
  assert.ok(baselineData.countries.some(row => Object.entries(row.baselineFleet.countsByTier).some(([tier,n]) => Number(tier) > 8 && Number(n) > 0)));
  assert.ok(baselineData.countries.every(row => Object.values(row.baselineFleet.countsByTier).every(n => Number.isFinite(Number(n)) && Number(n) >= 0)));
  const bangladesh = baselineData.countries.find(row => row.iso3 === 'BGD');
  assert.ok(baselineData.gameRules.fleetSizing.includes('modeled baseline total'));
  assert.ok(baselineData.gameRules.policeStaffingPlanningTarget.includes('not a claim'));
  assert.ok(baselineData.gameRules.facilityAndTrainingTargets.includes('strategy-game'));
  assert.ok(bangladesh.population.year >= 2020);
  assert.equal(bangladesh.population.source, 'WORLD_BANK_LATEST_AVAILABLE');
  assert.equal(bangladesh.crime.observedHomicide.source, 'WORLD_BANK_VC.IHR.PSRC.P5');
  assert.ok(Object.values(bangladesh.baselineFleet.countsByTier).reduce((sum,n)=>sum+Number(n),0) > 0);
});

test('country-aware modeled fleet baseline has diverse country mixes and transparent provenance', () => {
  const mixes = new Set(baselineData.countries.map(row => JSON.stringify(row.baselineFleet.countsByTier)));
  assert.ok(mixes.size > 180, 'country fleet mixes must not collapse to a small shared default');
  for (const code of ['BM', 'MF', 'VG', 'CX', 'CC', 'CK', 'GI', 'MT', 'NR', 'PW', 'TV']) {
    const row = baselineData.countries.find(country => country.code === code);
    assert.ok(row, code + ': modeled country record must exist');
    assert.match(row.baselineFleet.modelNote || '', /^MODELED_ESTIMATE_NOT_OBSERVED_ROSTER:/,
      code + ': modeled inventory must not be presented as an observed police roster');
    assert.equal(Object.values(row.baselineFleet.countsByTier).reduce((sum, count) => sum + Number(count), 0),
      row.baselineFleet.totalUnits, code + ': tier counts must reconcile to total fleet units');
    assert.equal(row.fleetProfile.baselineFleetAdjustment.observed, false);
  }
});

test('baseline bootstrap seeds every country once, preserves a country opening fleet and produces a baseline crime index of 100', () => {
  const result = engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  assert.equal(result.ok, true);
  assert.equal(result.countryCount, 249);
  assert.ok(result.seededCountries >= 240);
  assert.equal(globalThis.Game.state.interior.BD.police.baselineVersion, 1);
  assert.equal(Object.keys(globalThis.Game.state.interior).length >= 249, true);
  const bangladesh = baselineData.countries.find(row => row.iso3 === 'BGD');
  const s = engine.getState('BD');
  assert.equal(s.policeCount, bangladesh.baselinePolice.activePersonnel);
  assert.deepEqual(Object.fromEntries(Object.entries(s.vehiclesOwned).map(([k,v])=>[k,Number(v)])), bangladesh.baselineFleet.countsByTier);
  const crime = engine.getCrimeSnapshot('BD');
  assert.equal(crime.available, true);
  assert.equal(crime.baselineCrimeIndex, 100);
  assert.ok(crime.projectedCrimeIndex > 100, 'Opening crime projection reflects modeled staffing, fleet, facility and training gaps');
  assert.ok(crime.policeStaffingCoveragePct < 100);
  assert.ok(crime.vehicleCoveragePct < 100);
  assert.ok(crime.facilityReadinessPct < 50);
  assert.ok(crime.trainingCoveragePct < 50);
  assert.equal(crime.simulationTargetSource, 'GAMEPLAY_POLICY_TARGET_NOT_OFFICIAL_COUNTRY_STANDARD');
  assert.equal(crime.population, bangladesh.population.value);
  assert.equal(crime.categories.homicide.observed, true);
  assert.equal(crime.categories.theft.observed, false);
  assert.equal(crime.categories.theft.source, 'MODELED_SIMULATION_BASELINE');
});

test('hiring impact is calculated from population, current skill and current vehicle mix; hiring really charges Finance', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const before = engine.getCrimeSnapshot('BD');
  const quote = engine.estimateRecruitmentImpact(100, 'BD');
  assert.equal(quote.ok, true);
  assert.ok(quote.upfrontCostUsd > 0);
  assert.ok(quote.addedDailyPayrollUsd > 0);
  assert.ok(quote.additionalIncidentsAvoidedPerYear > 0);
  const countBefore = engine.getState('BD').policeCount;
  const cashBefore = financeModel.treasuryBalanceUsd;
  const result = engine.recruitPolice(100, 'BD');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(engine.getState('BD').policeCount, countBefore + 100);
  assert.equal(financeModel.treasuryBalanceUsd, cashBefore - quote.upfrontCostUsd);
  assert.match(financeModel.ledger.at(-1).description, /^OMEGA_HOME_BUDGET:personnel\|POLICE_RECRUITMENT$/);
  const after = engine.getCrimeSnapshot('BD');
  assert.ok(after.projectedAnnualIncidentEstimate < before.projectedAnnualIncidentEstimate);
});

test('opening Home Ministry efficiency and trust are modeled from each country baseline rather than shared constants', () => {
  const previousInterior = globalThis.Game.state.interior;
  globalThis.Game.state.interior = {};
  try {
    const boot = engine.bootstrapCountryPoliceBaselines(baselineData.countries);
    assert.equal(boot.ok, true, JSON.stringify(boot));
    const bangladesh = engine.getState('BD');
    const japan = engine.getState('JP');
    const nigeria = engine.getState('NG');
    assert.equal(bangladesh.openingConditionModel, 'MODELED_COUNTRY_SPECIFIC_POLICE_FLEET_CRIME_GEOGRAPHY_V1');
    assert.equal(bangladesh.baselinePolicePersonnel, baselineData.countries.find(row => row.code === 'BD').baselinePolice.activePersonnel);
    assert.notEqual(bangladesh.policeEfficiency, japan.policeEfficiency, 'country-specific fleet, staffing and geography should change the opening efficiency index');
    assert.notEqual(bangladesh.policeTrust, nigeria.policeTrust, 'country-specific crime baselines should change the opening trust index');
    assert.notEqual(bangladesh.publicSatisfaction, japan.publicSatisfaction, 'opening satisfaction should not be one shared constant');
  } finally {
    if (previousInterior === undefined) delete globalThis.Game.state.interior;
    else globalThis.Game.state.interior = previousInterior;
  }
});

test('untouched persisted police baselines migrate shared 60/55 opening constants without resetting the fleet', () => {
  const previousInterior = globalThis.Game.state.interior;
  const row = baselineData.countries.find(country => country.code === 'BD');
  assert.ok(row, 'Bangladesh baseline is present');
  const fleetCounts = Object.assign({}, row.baselineFleet.countsByTier || {});
  globalThis.Game.state.interior = {
    BD: { police: {
      baselineVersion: 1,
      fleetProfileModelVersion: 1,
      baselineSource: 'OMEGA_COUNTRY_POLICE_BASELINE_V1',
      baselinePolicePersonnel: row.baselinePolice.activePersonnel,
      baselineFleetUnits: row.baselineFleet.totalUnits,
      policeCount: row.baselinePolice.activePersonnel,
      policeEfficiency: 60,
      policeTrust: 55,
      publicSatisfaction: 55,
      misconductRiskPct: 20,
      privacyRiskPct: 20,
      vehiclesOwned: fleetCounts,
      vehicleFleet: [],
      lastUpdatedTurn: 0
    } }
  };
  try {
    const boot = engine.bootstrapCountryPoliceBaselines(baselineData.countries);
    assert.equal(boot.ok, true, JSON.stringify(boot));
    const migrated = engine.getState('BD');
    assert.equal(migrated.openingConditionModel, 'MODELED_COUNTRY_SPECIFIC_POLICE_FLEET_CRIME_GEOGRAPHY_V1');
    assert.equal(migrated.policeCount, row.baselinePolice.activePersonnel, 'migration must preserve police personnel');
    assert.deepEqual(migrated.vehiclesOwned, fleetCounts, 'migration must preserve the existing per-tier fleet inventory');
    assert.notEqual(migrated.policeEfficiency, 60, 'legacy shared efficiency must be replaced by the country model');
    assert.notEqual(migrated.policeTrust, 55, 'legacy shared trust must be replaced by the country crime model');
    assert.equal(migrated.baselineSource, 'OMEGA_COUNTRY_POLICE_BASELINE_V1');
    assert.notEqual(migrated.crimeBaseline.referenceEfficiency, 60, 'crime reference efficiency must match the country model');
  } finally {
    if (previousInterior === undefined) delete globalThis.Game.state.interior;
    else globalThis.Game.state.interior = previousInterior;
  }
});

test('patrol plan and active police rules change crime outputs, satisfaction and real Finance ledger', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const before = engine.getCrimeSnapshot('BD');
  const plan = { urban: 42, rural: 2, highway: 10, border: 10, drugs: 10, investigations: 8, cyber: 4, community: 14 };
  const patrol = engine.setPatrolPlan(plan, 'BD');
  assert.equal(patrol.ok, true);
  const afterPatrol = engine.getCrimeSnapshot('BD');
  assert.ok(afterPatrol.categories.theft.projectedRatePer100k < before.categories.theft.projectedRatePer100k);
  const cashBefore = financeModel.treasuryBalanceUsd;
  const satisfactionBeforePolicy = engine.getState('BD').publicSatisfaction;
  const policy = engine.setPolicePolicyRule('body_camera_audit', true, 'BD');
  assert.equal(policy.ok, true, JSON.stringify(policy));
  assert.equal(engine.getState('BD').policeRules.body_camera_audit, true);
  assert.equal(engine.getState('BD').publicSatisfaction, Math.min(100, satisfactionBeforePolicy + 6));
  assert.ok(engine.getState('BD').misconductRiskPct < 20);
  assert.equal(financeModel.treasuryBalanceUsd, cashBefore - 180_000);
  assert.match(financeModel.ledger.at(-1).description, /^OMEGA_HOME_BUDGET:operations\|POLICE_POLICY_BODY_CAMERA_AUDIT$/);
});

test('selected country police data follows the shared view context without permitting foreign mutations', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  globalThis.OmegaMinistryViewCountry = 'NG';
  const expected = baselineData.countries.find(row => row.iso3 === 'NGA');
  assert.equal(engine.getCurrentCountryId(), 'NG');
  const state = engine.getState();
  assert.equal(state.baselinePolicePersonnel, expected.baselinePolice.activePersonnel);
  assert.equal(engine.getCrimeSnapshot().countryId, 'NG');

  const before = engine.getState('NG').policeCount;
  const result = engine.recruitPolice(1);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PLAYER_COUNTRY_SCOPE_VIOLATION');
  assert.equal(engine.getState('NG').policeCount, before);
  delete globalThis.OmegaMinistryViewCountry;
});

test('insufficient treasury rejects police recruitment and preserves both headcount and Finance balance', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const beforeHeadcount = engine.getState('BD').policeCount;
  const beforeCash = financeModel.treasuryBalanceUsd;
  financeModel.treasuryBalanceUsd = 1_000;
  globalThis.Game.state.finance.BD.available = 1_000;
  const result = engine.recruitPolice(100, 'BD');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'INSUFFICIENT_TREASURY');
  assert.equal(engine.getState('BD').policeCount, beforeHeadcount);
  assert.equal(financeModel.treasuryBalanceUsd, 1_000);
  financeModel.treasuryBalanceUsd = beforeCash;
  globalThis.Game.state.finance.BD.available = beforeCash;
});


test('country operating profiles and recommended vehicle mix differ by country', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const bangladesh = engine.getCountryOperatingProfile('BD');
  const unitedStates = engine.getCountryOperatingProfile('US');
  assert.equal(bangladesh.countryName, 'Bangladesh');
  assert.equal(unitedStates.countryName, 'United States');
  assert.notDeepEqual(bangladesh.environmentMixPct, unitedStates.environmentMixPct);
  assert.ok(Math.abs(Object.values(bangladesh.environmentMixPct).reduce((sum, n) => sum + n, 0) - 100) < 0.11);
  const recommendations = engine.getCountryVehicleRecommendations('BD', 4);
  assert.equal(recommendations.length, 4);
  assert.ok(recommendations.every(row => row.source === 'MODELED_COUNTRY_ENVIRONMENT_SUITABILITY'));
  assert.notEqual(recommendations[0].fitPct, null);
});

test('population growth reduces police and vehicle coverage and changes projected incidents and financial exposure', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const originalPopulation = globalThis.Game.state.population.BD.population;
  const before = engine.getCrimeSnapshot('BD');
  assert.equal(before.available, true);
  assert.equal(before.financialImpactSource, 'MODELED_ECONOMIC_EXPOSURE_NOT_POLICE_REVENUE');
  assert.ok(Number.isFinite(before.estimatedAnnualFinancialImpactUsd));
  globalThis.Game.state.population.BD.population = originalPopulation * 2;
  const after = engine.getCrimeSnapshot('BD');
  globalThis.Game.state.population.BD.population = originalPopulation;
  assert.equal(after.population, originalPopulation * 2);
  assert.ok(after.policeStaffingCoveragePct < before.policeStaffingCoveragePct);
  assert.ok(after.vehicleCoveragePct < before.vehicleCoveragePct);
  assert.ok(after.projectedCrimeIndex > before.projectedCrimeIndex);
});

test('interactive rulebook settings persist to the selected country and affect modeled governance quality', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const original = engine.getPoliceRulebook('BD');
  const beforeScore = engine.getPoliceRulebookQuality('BD');
  const changed = engine.updatePoliceRulebook(Object.assign({}, original, { bodyCameraMandatory: false }), 'BD');
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(engine.getPoliceRulebook('BD').bodyCameraMandatory, false);
  assert.ok(changed.qualityScore < beforeScore);
  const restored = engine.updatePoliceRulebook(original, 'BD');
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.equal(engine.getPoliceRulebook('BD').bodyCameraMandatory, true);
});


test('fuel reserve is a country resource and shortages worsen projected crime without inventing a purchase', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const raw = globalThis.Game.state.interior.BD.police;
  const originalReserve = raw.fuelSupplyDays;
  const before = engine.getCrimeSnapshot('BD');
  assert.ok(before.fuel.estimatedDailyFuelCostUsd > 0);
  assert.equal(before.fuel.status, 'READY');
  raw.fuelSupplyDays = 0;
  const shortage = engine.getCrimeSnapshot('BD');
  assert.equal(shortage.fuel.status, 'CRITICAL');
  assert.equal(shortage.fuel.reserveDays, 0);
  assert.ok(shortage.projectedCrimeIndex > before.projectedCrimeIndex);
  raw.fuelSupplyDays = originalReserve;
  const cashBefore = financeModel.treasuryBalanceUsd;
  const reserveBeforePurchase = engine.getFuelSnapshot('BD').reserveDays;
  const purchase = engine.purchaseFuelSupply(1, 'BD');
  assert.equal(purchase.ok, true, JSON.stringify(purchase));
  assert.equal(engine.getFuelSnapshot('BD').reserveDays, reserveBeforePurchase + 1);
  assert.ok(financeModel.treasuryBalanceUsd < cashBefore);
  assert.match(financeModel.ledger.at(-1).description, /^OMEGA_HOME_BUDGET:operations\\|POLICE_FUEL_SUPPLY_PURCHASE$/);
});



test('country police baseline validation rejects corrupt values atomically without replacing the last valid registry', () => {
  const loaded = engine.loadCountryPoliceBaselines(baselineData.countries);
  assert.equal(loaded.ok, true, JSON.stringify(loaded));
  const before = engine.getCountryPoliceBaseline('BD');
  const corrupted = JSON.parse(JSON.stringify(baselineData.countries));
  corrupted[0].baselineFleet.countsByTier['1'] += 1;
  corrupted[0].crime.ratesPer100k.theft = -10;
  const result = engine.loadCountryPoliceBaselines(corrupted);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'POLICE_BASELINE_VALIDATION_FAILED');
  assert.ok(result.errors.some(message => message.includes('vehicle tier sum')));
  assert.ok(result.errors.some(message => message.includes('crime rate theft')));
  assert.equal(engine.getCountryPoliceBaseline('BD').name, before.name);
});

test('shorter arrest response deadline costs more, debits the Treasury and improves the live response model', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const beforeState = globalThis.Game.state.interior.BD.police;
  const current = engine.getPoliceRulebook('BD');
  const beforeCrime = engine.getCrimeSnapshot('BD');
  const beforeCash = financeModel.treasuryBalanceUsd;
  const estimate = engine.getPoliceRulebookCosts('BD', Object.assign({}, current, { arrestResponseHours: 1 }));
  assert.equal(estimate.ok, true, JSON.stringify(estimate));
  assert.ok(estimate.oneTimeCostUsd > 0);
  assert.ok(estimate.newDailyCostUsd > estimate.currentDailyCostUsd);
  assert.ok(estimate.dailyCostDeltaUsd > 0);
  const changed = engine.updatePoliceRulebook(Object.assign({}, current, { arrestResponseHours: 1 }), 'BD');
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(engine.getPoliceRulebook('BD').arrestResponseHours, 1);
  assert.ok(financeModel.treasuryBalanceUsd < beforeCash);
  assert.equal(changed.oneTimeCostUsd, estimate.oneTimeCostUsd);
  assert.ok(changed.dailyCostDeltaUsd > 0);
  assert.ok(engine.getCrimeSnapshot('BD').projectedCrimeIndex < beforeCrime.projectedCrimeIndex);
  const slowQuote = engine.getPoliceRulebookCosts('BD', Object.assign({}, current, { arrestResponseHours: 48 }));
  assert.equal(slowQuote.ok, true);
  assert.ok(slowQuote.newDailyCostUsd < engine.getPoliceRulebookCosts('BD', current).newDailyCostUsd);
  assert.equal(beforeState.policeCount, engine.getState('BD').policeCount);
});

test('specialist police-unit allocation validates to 100 percent and persists headcount with real Finance cost', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const beforePlan = engine.getPoliceDepartmentPlan('BD');
  const beforeCash = financeModel.treasuryBalanceUsd;
  const invalid = Object.assign({}, beforePlan, { generalPatrol: beforePlan.generalPatrol + 1 });
  const invalidResult = engine.validatePoliceDepartmentPlan(invalid, 'BD');
  assert.equal(invalidResult.ok, false);
  assert.equal(invalidResult.code, 'POLICE_DEPARTMENT_PLAN_VALIDATION_FAILED');
  const next = Object.assign({}, beforePlan, {
    generalPatrol: beforePlan.generalPatrol + 2,
    community: beforePlan.community - 2
  });
  const estimate = engine.estimatePoliceDepartmentPlanCost('BD', next);
  assert.equal(estimate.ok, true, JSON.stringify(estimate));
  assert.ok(estimate.oneTimeCostUsd > 0);
  const saved = engine.setPoliceDepartmentPlan(next, 'BD');
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(engine.getPoliceDepartmentPlan('BD').generalPatrol, next.generalPatrol);
  const headcounts = engine.getPoliceDepartmentHeadcounts('BD');
  assert.equal(Object.values(headcounts).reduce((sum, row) => sum + row.headcount, 0), engine.getState('BD').policeCount);
  assert.ok(financeModel.treasuryBalanceUsd < beforeCash);
  assert.match(financeModel.ledger.at(-1).description, /^OMEGA_HOME_BUDGET:operations\\|POLICE_DEPARTMENT_REALLOCATION$/);
});

test('a real simulation day posts recurring Police Rulebook operating expenses to its own Finance ledger category', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const raw = globalThis.Game.state.interior.BD.police;
  const saved = JSON.parse(JSON.stringify(raw));
  const savedTime = globalThis.Game.state.simulation.simulationTimeMs;
  raw.policeCount = 500;
  raw.dailySalaryPerOfficerUsd = 1;
  raw.vehiclesOwned = { '1': 2, '2': 1 };
  raw.vehicleFleet = [];
  raw.nextVehicleUnitId = 1;
  raw.lastPayrollDay = 0;
  raw.lastCrimeSimulationDay = 0;
  raw.lastFleetSimulationDay = 0;
  raw.lastUpdatedTurn = 0;
  raw.policeDepartments = {
    generalPatrol:28,traffic:10,investigations:14,homicide:5,cybercrime:5,
    narcotics:8,border:8,community:10,forensics:4,rapidResponse:8
  };
  globalThis.Game.state.simulation.simulationTimeMs = 86_400_000;
  const expectedDailyRulebook = engine.getCrimeSnapshot('BD').policeRulebookDailyCostUsd;
  const beforeCash = financeModel.treasuryBalanceUsd;
  engine.processTurn({ detail: { countryId: 'BD' } });
  const entry = financeModel.ledger.findLast(row => row.description === 'OMEGA_HOME_BUDGET:operations|POLICE_RULEBOOK_DAILY_OPERATIONS');
  assert.ok(entry, 'recurring Rulebook expense needs its own Finance ledger entry');
  assert.ok(Math.abs(entry.amountUsd - expectedDailyRulebook) < 0.02);
  assert.ok(financeModel.treasuryBalanceUsd < beforeCash);
  globalThis.Game.state.interior.BD.police = saved;
  globalThis.Game.state.simulation.simulationTimeMs = savedTime;
});


test('police case actions persist, charge Finance, enforce due process and close a cleared case', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const beforeCash = financeModel.treasuryBalanceUsd;
  const quote = engine.estimatePoliceCaseFilingCost('missingPerson', 'high', 'BD');
  assert.equal(quote.ok, true, JSON.stringify(quote));
  assert.ok(quote.oneTimeFilingCostUsd > 0);
  assert.ok(quote.firstActionDeadlineHours <= 0.5, 'high-risk missing-person responses use the tighter emergency deadline');
  const filed = engine.filePoliceCase('missingPerson', 'high', 'Person reported missing; contact family and verify last-known location.', 'BD');
  assert.equal(filed.ok, true, JSON.stringify(filed));
  assert.ok(financeModel.treasuryBalanceUsd < beforeCash);
  const id = filed.caseRecord.id;
  assert.ok(engine.getPoliceCases('BD').some(row => row.id === id));

  for (const [action, decision] of [
    ['START_RESPONSE', undefined],
    ['REQUEST_WARRANT', undefined],
    ['DECIDE_WARRANT', 'APPROVED'],
    ['ARREST', undefined],
    ['REVIEW_ARREST', undefined],
    ['FILE_EVIDENCE', undefined],
    ['CHARGE', undefined],
    ['CLOSE_CASE', undefined]
  ]) {
    const result = engine.recordPoliceCaseAction(id, action, 'BD', decision);
    assert.equal(result.ok, true, action + ': ' + JSON.stringify(result));
  }
  const completed = engine.getPoliceCases('BD').find(row => row.id === id);
  assert.equal(completed.status, 'CLOSED');
  assert.ok(completed.firstResponseAtMs !== null);
  assert.ok(completed.warrantDecisionAtMs !== null);
  assert.ok(completed.arrestReviewedAtMs !== null);
  assert.ok(completed.evidenceFiledAtMs !== null);
  assert.ok(completed.chargedAtMs !== null);
  assert.ok(financeModel.ledger.some(row => row.description === 'OMEGA_HOME_BUDGET:operations|POLICE_CASE_START_RESPONSE'));
});

test('missed case response deadlines persist an overdue flag and lower satisfaction, worsening crime projections', () => {
  engine.bootstrapCountryPoliceBaselines(baselineData.countries);
  const raw = globalThis.Game.state.interior.BD.police;
  const saved = JSON.parse(JSON.stringify(raw));
  const savedTime = globalThis.Game.state.simulation.simulationTimeMs;
  const filed = engine.filePoliceCase('theft', 'critical', 'Critical-priority test report for deadline processing.', 'BD');
  assert.equal(filed.ok, true, JSON.stringify(filed));
  const caseId = filed.caseRecord.id;
  const before = engine.getCrimeSnapshot('BD');
  globalThis.Game.state.simulation.simulationTimeMs = filed.caseRecord.reportedAtMs + 3_600_000;
  engine.processTurn({ detail: { countryId: 'BD' } });
  const late = engine.getPoliceCases('BD').find(row => row.id === caseId);
  assert.equal(late.responseDeadlineMissed, true);
  const after = engine.getCrimeSnapshot('BD');
  assert.ok(after.publicSatisfaction < before.publicSatisfaction);
  assert.ok(after.projectedCrimeIndex > before.projectedCrimeIndex);
  globalThis.Game.state.interior.BD.police = saved;
  globalThis.Game.state.simulation.simulationTimeMs = savedTime;
});


test('automatic world police baseline bootstrap yields after each country on constrained startup', () => {
  const runtime = readFileSync(new URL('../omega_home_ministry_world_police_runtime_v1.js', import.meta.url), 'utf8');
  assert.match(runtime, /bootstrapCountryPoliceBaselinesCooperatively\(payload\.countries, \{ chunkSize: 1 \}\)/,
    'the idle bootstrap must not group eight country writes into one long main-thread task');
});
