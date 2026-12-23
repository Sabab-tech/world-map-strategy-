import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const profiles = JSON.parse(readFileSync('omega_world_macro_country_profiles_v1.json', 'utf8'));
const manifest = JSON.parse(readFileSync('minister_country_roster_manifest_v1.json', 'utf8'));
const countries = profiles.countries;
const weights = profiles.metadata.weights;
assert.equal(profiles.metadata.schemaVersion, '1.3.0');
assert.equal(profiles.metadata.modelVersion, 'OMEGA_WORLD_MACRO_MODEL_V3');
const indicatorIds = [
  'industrialProductionCapacity',
  'investmentCapitalFormation',
  'internationalTradeExports',
  'energyInfrastructure',
  'workforceProductivity',
  'fiscalDebtStability',
  'inflationCurrencyStability',
  'politicalSecurityStability'
];

test('world macro profile dataset has an exact one-to-one join to the 197-country gameplay roster', () => {
  const roster = Object.keys(manifest.countries).map(id => id.toUpperCase()).sort();
  const profileIds = Object.keys(countries).sort();
  assert.equal(roster.length, 197);
  assert.equal(profiles.metadata.countryCount, 197);
  assert.deepEqual(profileIds, roster);
  assert.equal(new Set(profileIds).size, 197);
  for (const id of roster) {
    assert.equal(countries[id].identity.iso3, id);
    assert.equal(Object.keys(countries[id].indicators).length, 8);
  }
});

test('all 197 countries track eight indicators without inventing missing scores', () => {
  assert.deepEqual(Object.keys(weights).sort(), indicatorIds.slice().sort());
  assert.equal(Object.values(weights).reduce((sum, weight) => sum + weight, 0), 100);
  for (const [countryId, country] of Object.entries(countries)) {
    assert.deepEqual(Object.keys(country.indicators).sort(), indicatorIds.slice().sort(), countryId);
    for (const indicatorId of indicatorIds) {
      const row = country.indicators[indicatorId];
      assert.equal(row.weight, weights[indicatorId], countryId + ':' + indicatorId);
      assert.ok(row.coveragePct >= 0 && row.coveragePct <= 100);
      assert.ok(row.availableComponentCount <= row.expectedComponentCount);
      assert.ok(row.estimatedComponentCount >= 0);
      if (row.availability === 'AVAILABLE' || row.availability === 'ESTIMATED') {
        assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 100,
          'Scored components need a finite score: ' + countryId + ':' + indicatorId);
        assert.ok(row.components.length > 0, countryId + ':' + indicatorId);
        const estimated = row.components.filter(component => component.status === 'IMF_WEO_DATAMAPPER_VALUE').length;
        assert.equal(row.estimatedComponentCount, estimated);
        assert.equal(row.availableComponentCount, row.components.length - estimated);
        if (row.availability === 'AVAILABLE') assert.equal(estimated, 0, countryId + ':' + indicatorId);
        if (row.availability === 'ESTIMATED') assert.ok(estimated > 0, countryId + ':' + indicatorId);
        for (const component of row.components) {
          assert.ok(Number.isFinite(component.value));
          assert.ok(Number.isFinite(component.score) && component.score >= 0 && component.score <= 100);
          assert.ok(component.year >= profiles.metadata.referenceYear - profiles.metadata.maxObservationAgeYears);
          assert.ok(component.sourceId);
        }
      } else {
        assert.equal(row.availability, 'UNOBSERVED', countryId + ':' + indicatorId);
        assert.equal(row.score, null, 'Missing source data must not be replaced: ' + countryId + ':' + indicatorId);
        assert.equal(row.components.length, 0);
        assert.equal(row.estimatedComponentCount, 0);
        assert.ok(row.missingComponents.length > 0, countryId + ':' + indicatorId);
        assert.equal(row.estimation, undefined);
      }
    }
    if (country.baseAnnualGrowthPct === null) {
      assert.equal(country.baseAnnualGrowthAvailability, 'UNOBSERVED', countryId);
    } else {
      assert.equal(country.baseAnnualGrowthAvailability, 'AVAILABLE', countryId);
      assert.ok(Number.isFinite(country.baseAnnualGrowthPct));
      assert.ok(country.baseAnnualGrowthSource?.sourceId);
    }
  }
});

test('observed and unobserved counts reconcile to all 197 countries without peer imputation', () => {
  for (const indicatorId of indicatorIds) {
    const observed = Object.values(countries).filter(country =>
      country.indicators[indicatorId].availability === 'AVAILABLE').length;
    const estimated = Object.values(countries).filter(country =>
      country.indicators[indicatorId].availability === 'ESTIMATED').length;
    const unobserved = Object.values(countries).filter(country =>
      country.indicators[indicatorId].availability === 'UNOBSERVED').length;
    const coverage = profiles.metadata.indicatorCoverage[indicatorId];
    assert.equal(coverage.available, observed);
    assert.equal(coverage.estimated, estimated);
    assert.equal(coverage.unobserved, unobserved);
    assert.equal(observed + estimated + unobserved, 197);
  }
});

test('IMF and international banking ratios are part of fiscal stability inputs', () => {
  const required = ['bankNonperformingLoansPct','bankCapitalToAssetsPct','bankLiquidReservesToAssetsPct'];
  for (const key of required) {
    assert.ok(Object.hasOwn(profiles.metadata.bankingStatisticsCoverage, key), key);
    const coverage = profiles.metadata.bankingStatisticsCoverage[key];
    assert.equal(coverage.available + coverage.unobserved, 197);
  }
  assert.equal(profiles.metadata.estimationPolicy, undefined);
  assert.equal(Object.values(profiles.metadata.indicatorCoverage).every(row => Number.isInteger(row.estimated)), true);
});

test('resource endowment is not promoted into unsupported commodity export or import exposure', () => {
  for (const country of Object.values(countries)) {
    assert.ok(['RECORDED_ENDOWMENT_ONLY_NOT_NET_EXPORT_OR_IMPORT_DEPENDENCY', 'UNOBSERVED']
      .includes(country.resourceEndowment.status));
    assert.ok(Array.isArray(country.resourceEndowment.resourceIds));
    assert.equal(Object.hasOwn(country, 'commodityImportDependencyPct'), false);
    assert.equal(Object.hasOwn(country, 'commodityExportDependencyPct'), false);
  }
});

test('derived daily and monthly rates remain consistent with one annual growth rate', () => {
  const annualRate = 0.03;
  const dailyRate = Math.pow(1 + annualRate, 1 / 365) - 1;
  const monthlyRate = Math.pow(1 + annualRate, 30.4375 / 365) - 1;
  const annualFromDaily = Math.pow(1 + dailyRate, 365) - 1;
  const annualFromMonthly = Math.pow(1 + monthlyRate, 365 / 30.4375) - 1;
  assert.ok(Math.abs(annualFromDaily - annualRate) < 1e-12);
  assert.ok(Math.abs(annualFromMonthly - annualRate) < 1e-12);
});
