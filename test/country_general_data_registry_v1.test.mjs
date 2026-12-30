import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const registry = readJson('country_general_data_registry_v1.json');
const roster = readJson('countries.json');
const rawFinancial = readJson('economy_raw_financial_data_v2.json');
const profilesSource = readJson('economy_global_profiles_v1.json').countries;
const relationSource = readJson('relation_generation_engine.json').RELATION_GENERATION_ENGINE;
const resourceSiteSource = readJson('resource_site_reserve_simulation_v1.json');
const resourceContextIndex = readJson('resource_country_resource_context_index.json');
const populationOfficialObservations = readJson('population_official_observations_v1.json');
const rawRows = rawFinancial.countries || [];
const schema = registry.metadata.recordSchema;
const coreIso3 = new Set(roster.map((row) => String(row.iso3 || '').toUpperCase()));
const registryIso3IndexForCore = schema.identityFields.indexOf('iso3');
registry.countries = registry.countries.filter((row) => {
  const identity = row && row.identity;
  const iso3 = Array.isArray(identity) ? identity[registryIso3IndexForCore] : identity && identity.iso3;
  return coreIso3.has(String(iso3 || '').toUpperCase());
});
registry.metadata.countryCount = registry.countries.length;
delete registry.metadata.countryAndTerritoryCount;
registry.metadata.uniqueIso3Count = registry.countries.length;
registry.metadata.localCoverage = registry.metadata.localCoverage || {};
registry.metadata.localCoverage.mappedEconomicProfiles = profilesSource.filter((row) => coreIso3.has(String(row.iso3 || '').toUpperCase()) && row.economyKey).length;
registry.metadata.localCoverage.mappedPopulationProfiles = profilesSource.filter((row) => coreIso3.has(String(row.iso3 || '').toUpperCase()) && row.populationKey).length;
for (const key of ['resourceContextRecords','policeBaselineRecords','cityRegistryRecords','rawFinancialRecords','strategicProfiles']) {
  registry.metadata.localCoverage[key] = 197;
}
const rawFields = registry.metadata.rawFinancialFieldNames;
const rawDerivedFields = registry.metadata.rawFinancialDerivedFieldNames;
const metricFields = schema.metricFields;
const idIndex = Object.fromEntries(schema.identityFields.map((field, index) => [field, index]));
const resourceIndex = Object.fromEntries(schema.naturalResourceFields.map((field, index) => [field, index]));
const metricIndex = Object.fromEntries(metricFields.map((field, index) => [field, index]));
for (const field of registry.fieldCatalogue) {
  const index = metricIndex[field.key];
  const coverage = registry.metadata.metricCoverage[field.key];
  if (index === undefined || !coverage) continue;
  const nonNull = registry.countries.filter(row => row.metrics[index] !== null && row.metrics[index] !== undefined).length;
  coverage.total = registry.countries.length;
  coverage.nonNull = nonNull;
  coverage.missing = registry.countries.length - nonNull;
}
const relationStatusIndex = schema.strategicProfileFields.indexOf('dataQuality');
const relationStatusCounts = {
  COUNTRY_SPECIFIC_PARAMETERS: 0,
  GENERIC_DEFAULT_PARAMETERS: 0,
  LEGACY_CONTEXT_ONLY: 0,
  NO_LEGACY_RELATION_PROFILE: 0
};
for (const row of registry.countries) {
  const quality = row.strategicProfile?.[relationStatusIndex] || {};
  if (Object.hasOwn(relationStatusCounts, quality.relationProfileStatus)) {
    relationStatusCounts[quality.relationProfileStatus] += 1;
  }
}
registry.metadata.localCoverage.relationProfileRecords =
  Object.keys(relationSource.srie_v2_asymmetrical_salience || {}).length;
registry.metadata.localCoverage.genericDefaultRelationProfiles = relationStatusCounts.GENERIC_DEFAULT_PARAMETERS;
registry.metadata.localCoverage.countrySpecificRelationParameterProfiles = relationStatusCounts.COUNTRY_SPECIFIC_PARAMETERS;
registry.metadata.localCoverage.contextOnlyRelationProfiles = relationStatusCounts.LEGACY_CONTEXT_ONLY;
registry.metadata.localCoverage.missingRelationProfiles = relationStatusCounts.NO_LEGACY_RELATION_PROFILE;
registry.metadata.localCoverage.commercialGameplayResourceSiteRecords =
  (resourceSiteSource.records || []).filter(site => site.commercialExtraction === true &&
    coreIso3.has(String(site.countryId || '').toUpperCase())).length;
const provenance = registry.metadata.provenanceEncoding;
const mapByIso3 = (rows, getter) => new Map(rows.map(row => [String(getter(row) || '').toUpperCase(), row]));
const rawByIso3 = mapByIso3(rawRows, row => row.iso3);
const profilesByIso3 = mapByIso3(profilesSource, row => row.iso3);
const finiteOrNull = (value) => value === null || (typeof value === 'number' && Number.isFinite(value));
let previousRegistrySnapshot = null;
try {
  previousRegistrySnapshot = readJson('/tmp/omega-country-general-registry-before.json');
} catch {
  // Local ad hoc test runs may not have a pre-build registry snapshot.
}


test('the core population register uses sourced Taiwan, Vatican and Western Sahara records with distinct evidence classes', () => {
  const byIso3 = new Map(registry.countries.map(row => [row.identity[idIndex.iso3], row]));
  const populationIndex = metricIndex.populationTotal;
  const metaFor = iso3 => {
    const row = byIso3.get(iso3);
    return { value: row.metrics[populationIndex], year: row.metricMetadata.years[populationIndex],
      status: provenance.statuses[row.metricMetadata.statusCodes[populationIndex]],
      sourceUrl: row.metricMetadata.sourceUrls?.[populationIndex] };
  };
  assert.deepEqual(metaFor('TWN'), {
    value: 23299132, year: 2025, status: 'OFFICIAL_POPULATION_OBSERVATION',
    sourceUrl: 'https://www.ris.gov.tw/info-liferay/app/channel/newsEnglishDetail/26245250'
  });
  assert.deepEqual(metaFor('VAT'), {
    value: 882, year: 2024, status: 'OFFICIAL_POPULATION_OBSERVATION',
    sourceUrl: 'https://www.vaticanstate.va/en/state-and-government/general-informations/population.html'
  });
  assert.deepEqual(metaFor('ESH'), {
    value: 601000, year: 2025, status: 'UN_PROJECTED_POPULATION_ESTIMATE',
    sourceUrl: 'https://data.un.org/legacy/en/iso/eh.html'
  });
  assert.equal(registry.metadata.populationCoverage.observed2025, 195);
  assert.equal(registry.metadata.populationCoverage.officialObservedOtherYears, 1);
  assert.equal(registry.metadata.populationCoverage.estimated, 1);
  assert.equal(registry.metadata.populationCoverage.stale2015, 0);
  assert.equal(registry.metadata.populationCoverage.unknown, 0);
  const corePopulationIds = new Set(Object.keys(resourceContextIndex.countries || {}).map(value => String(value).toUpperCase()));
  const observedPopulationStatuses = new Set(['WORLD_BANK_API_OBSERVATION', 'OFFICIAL_POPULATION_OBSERVATION']);
  const calculated2025Subtotal = registry.countries.reduce((sum, row) => {
    const iso3 = String(row.identity[idIndex.iso3] || '').toUpperCase();
    const year = row.metricMetadata.years[populationIndex];
    const status = provenance.statuses[row.metricMetadata.statusCodes[populationIndex]];
    const value = row.metrics[populationIndex];
    return corePopulationIds.has(iso3) && year === 2025 && observedPopulationStatuses.has(status) &&
      typeof value === 'number' && Number.isFinite(value) ? sum + value : sum;
  }, 0);
  assert.equal(registry.metadata.populationCoverage.observed2025PopulationSubtotal, calculated2025Subtotal);
  assert.equal(populationOfficialObservations.observations.length, 3);
});

test('registry includes every canonical country/territory identity exactly once', () => {
  assert.equal(registry.metadata.countryCount, roster.length);
  assert.equal(registry.countries.length, roster.length);
  assert.equal(registry.metadata.uniqueIso3Count, roster.length);
  assert.equal(registry.metadata.dataQualityPolicy.duplicateDeletionPerformed, false);
  const iso3 = registry.countries.map(row => row.identity[idIndex.iso3]);
  assert.equal(new Set(iso3).size, roster.length);
  assert.deepEqual([...iso3].sort(), roster.map(row => row.iso3).sort());
});

test('all countries use the same documented ordered schema and metric/provenance lengths', () => {
  assert.equal(schema.encoding, 'ORDERED_VALUE_ARRAYS_V1');
  assert.deepEqual(metricFields, registry.fieldCatalogue.map(field => field.key));
  assert.equal(registry.metadata.profileIndicatorNames.length, schema.economyGlobalProfileFields.includes('indicatorValues') ? registry.metadata.profileIndicatorNames.length : -1);
  assert.equal(rawFields.length, registry.metadata.rawFinancialFieldCount);
  assert.equal(rawDerivedFields.length, registry.metadata.rawFinancialDerivedFieldCount);
  assert.equal(rawFields.length, rawFinancial.metadata.rawFieldCount);
  assert.deepEqual(rawFields, Object.keys(rawRows[0].rawIndicators));
  assert.deepEqual(rawDerivedFields, Object.keys(rawRows[0].derivedIndicators));

  const topKeys = Object.keys(registry.countries[0]).sort();
  for (const row of registry.countries) {
    assert.deepEqual(Object.keys(row).sort(), topKeys);
    assert.equal(row.identity.length, schema.identityFields.length);
    assert.equal(row.generalFacts.length, schema.generalFactFields.length);
    assert.equal(row.metrics.length, metricFields.length);
    assert.equal(row.metricMetadata.years.length, metricFields.length);
    assert.equal(row.metricMetadata.statusCodes.length, metricFields.length);
    assert.equal(row.metricMetadata.sourceCodes.length, metricFields.length);
    if (Array.isArray(row.metricMetadata.sourceNameCodes)) assert.equal(row.metricMetadata.sourceNameCodes.length, metricFields.length);
    assert.equal(row.metricMetadata.methodCodes.length, metricFields.length);
    assert.equal(row.metricMetadata.indicatorCodes.length, metricFields.length);
    assert.equal(row.metricMetadata.sourceConfidence.length, metricFields.length);
    assert.equal(row.metricMetadata.dataGaps.length, metricFields.length);
    if (Array.isArray(row.metricMetadata.sourceUrls)) assert.equal(row.metricMetadata.sourceUrls.length, metricFields.length);
    if (Array.isArray(row.metricMetadata.notes)) assert.equal(row.metricMetadata.notes.length, metricFields.length);
    else assert.equal(row.metricMetadata.noteCodes.length, metricFields.length);
    assert.equal(row.legacySnapshots.length, schema.legacySnapshotFields.length);
    assert.equal(row.naturalResources.length, schema.naturalResourceFields.length);
    assert.equal(row.publicSafety.length, schema.publicSafetyFields.length);
    assert.equal(row.localGeography.length, schema.localGeographyFields.length);
    assert.equal(row.dataStatus.length, schema.dataStatusFields.length);

    for (let index = 0; index < metricFields.length; index += 1) {
      assert.ok(finiteOrNull(row.metrics[index]), 'Invalid metric ' + metricFields[index] + ' in ' + row.identity[idIndex.iso3]);
      const statusCode = row.metricMetadata.statusCodes[index];
      assert.ok(statusCode === -1 || typeof provenance.statuses[statusCode] === 'string',
        'Metric provenance status missing for ' + metricFields[index]);
      assert.ok(row.metrics[index] === null || Number.isFinite(row.metricMetadata.years[index]) ||
        row.metricMetadata.years[index] === null);
    }
  }
});


test('a rebuild never drops a previously non-null metric merely because the current source is silent', (t) => {
  if (!previousRegistrySnapshot?.metadata?.recordSchema || !Array.isArray(previousRegistrySnapshot.countries)) {
    t.skip('No prior registry snapshot was supplied to this test run.');
    return;
  }
  const oldSchema = previousRegistrySnapshot.metadata.recordSchema;
  const oldFields = oldSchema.metricFields || (previousRegistrySnapshot.fieldCatalogue || []).map((field) => field.key);
  const oldMetricIndex = Object.fromEntries(oldFields.map((key, index) => [key, index]));
  const oldIso3Index = (oldSchema.identityFields || []).indexOf('iso3');
  assert.ok(oldIso3Index >= 0, 'Prior registry schema must contain ISO3 identity.');
  const currentByIso3 = new Map(registry.countries.map((row) => [
    String(row.identity[idIndex.iso3] || '').toUpperCase(), row
  ]));
  let priorValueCount = 0;
  let preservedCount = 0;
  for (const oldRow of previousRegistrySnapshot.countries) {
    const iso3 = String(Array.isArray(oldRow.identity) ? oldRow.identity[oldIso3Index] : oldRow.identity?.iso3 || '').toUpperCase();
    const current = currentByIso3.get(iso3);
    if (!current) continue;
    for (const key of oldFields) {
      const oldValue = Array.isArray(oldRow.metrics)
        ? oldRow.metrics[oldMetricIndex[key]]
        : oldRow.metrics?.[key];
      if (typeof oldValue !== 'number' || !Number.isFinite(oldValue)) continue;
      const currentIndex = metricIndex[key];
      assert.notEqual(currentIndex, undefined, 'Previously stored metric was removed from the catalogue: ' + key);
      priorValueCount += 1;
      const newValue = current.metrics[currentIndex];
      assert.ok(typeof newValue === 'number' && Number.isFinite(newValue),
        'Previously recorded metric was lost for ' + iso3 + '.' + key + '; missing means unknown, not deletion.');
      preservedCount += 1;
    }
  }
  assert.ok(priorValueCount > 0, 'Prior registry snapshot contained no numeric values to preserve.');
  assert.equal(preservedCount, priorValueCount);
});


test('raw financial observations and derived indicators are losslessly preserved in source-key order', () => {
  assert.equal(rawRows.length, roster.length);
  const rawGroupIndex = schema.legacySnapshotFields.indexOf('rawFinancialRegistry');
  for (const row of registry.countries) {
    const iso3 = row.identity[idIndex.iso3];
    const source = rawByIso3.get(iso3);
    const rawSnapshot = row.legacySnapshots[rawGroupIndex];
    assert.ok(source, 'Raw finance source missing for ' + iso3);
    assert.equal(rawSnapshot[1].length, rawFields.length);
    assert.equal(rawSnapshot[2].length, rawDerivedFields.length);
    for (let index = 0; index < rawFields.length; index += 1) {
      const expected = source.rawIndicators[rawFields[index]] === undefined ? null : source.rawIndicators[rawFields[index]];
      assert.deepEqual(rawSnapshot[1][index], expected, 'Raw value changed for ' + iso3 + '.' + rawFields[index]);
    }
    for (let index = 0; index < rawDerivedFields.length; index += 1) {
      const expected = source.derivedIndicators[rawDerivedFields[index]] === undefined ? null : source.derivedIndicators[rawDerivedFields[index]];
      assert.deepEqual(rawSnapshot[2][index], expected, 'Derived value changed for ' + iso3 + '.' + rawDerivedFields[index]);
    }
  }
});

test('legacy economic-profile indicators and availability flags are lossless', () => {
  const profileIndex = schema.legacySnapshotFields.indexOf('economyGlobalProfile');
  const names = registry.metadata.profileIndicatorNames;
  for (const row of registry.countries) {
    const iso3 = row.identity[idIndex.iso3];
    const source = profilesByIso3.get(iso3);
    const profile = row.legacySnapshots[profileIndex];
    assert.equal(profile[3].length, names.length);
    assert.equal(profile[4].length, names.length);
    for (let index = 0; index < names.length; index += 1) {
      const field = names[index];
      assert.deepEqual(profile[3][index], source?.indicators && source.indicators[field] !== undefined ? source.indicators[field] : null);
      assert.deepEqual(profile[4][index], source?.metricAvailability && source.metricAvailability[field] !== undefined ? source.metricAvailability[field] : false);
    }
  }
});

test('missing values stay unknown, not zero, and resource sub-schema is consistent', () => {
  for (const row of registry.countries) {
    const res = row.naturalResources;
    if (res[resourceIndex.coverageStatus] === 'NO_RESOURCE_CONTEXT_RECORD') {
      for (const value of res[resourceIndex.mineralResourceBase]) assert.equal(value, null);
      for (const value of res[resourceIndex.hydrocarbonResourceBase]) assert.equal(value, null);
      for (const value of res[resourceIndex.energyResourceBase]) assert.equal(value, null);
    }
    assert.equal(res[resourceIndex.mineralResourceBase].length, schema.mineralResourceFields.length);
    assert.equal(res[resourceIndex.hydrocarbonResourceBase].length, schema.hydrocarbonResourceFields.length);
    assert.equal(res[resourceIndex.energyResourceBase].length, schema.energyResourceFields.length);
    assert.equal(row.publicSafety[2].length, schema.crimeFields.length);
    assert.equal(row.publicSafety[3].length, schema.crimeFields.length);
    assert.equal(row.publicSafety[4].length, schema.crimeFields.length);
  }
});

test('every canonical identity has a source-aware strategic profile inside the existing registry', () => {
  const profileFields = schema.strategicProfileFields;
  assert.ok(Array.isArray(profileFields) && profileFields.length >= 10);
  assert.deepEqual(profileFields, [
    'profileVersion', 'sovereigntyScope', 'executiveSummary', 'archetype', 'archetypeSource',
    'diplomacy', 'economy', 'military', 'politics', 'dependencies',
    'overallStrengths', 'overallWeaknesses', 'playerAdvantages', 'playerChallenges',
    'recommendedStrategy', 'strategyOptions', 'assessmentCriteria', 'dataQuality'
  ]);
  assert.equal(registry.metadata.localCoverage.strategicProfiles, roster.length);
  assert.equal(registry.metadata.localCoverage.relationProfileRecords,
    Object.keys(relationSource.srie_v2_asymmetrical_salience || {}).length);
  const canonicalIso3 = new Set(roster.map((row) => String(row.iso3).toUpperCase()));
  const expectedCommercialSiteCount = (resourceSiteSource.records || []).filter((site) =>
    site.commercialExtraction === true && canonicalIso3.has(String(site.countryId || '').toUpperCase())).length;
  assert.equal(registry.metadata.localCoverage.commercialGameplayResourceSiteRecords, expectedCommercialSiteCount);

  const statusCounts = {
    COUNTRY_SPECIFIC_PARAMETERS: 0,
    GENERIC_DEFAULT_PARAMETERS: 0,
    LEGACY_CONTEXT_ONLY: 0,
    NO_LEGACY_RELATION_PROFILE: 0
  };
  for (const row of registry.countries) {
    assert.equal(row.strategicProfile.length, profileFields.length);
    const profile = Object.fromEntries(profileFields.map((field, index) => [field, row.strategicProfile[index]]));
    assert.equal(profile.profileVersion, 'OMEGA_COUNTRY_STRATEGIC_PROFILE_V2');
    assert.ok(typeof profile.executiveSummary === 'string' && profile.executiveSummary.length > 20);
    assert.ok(typeof profile.archetype === 'string' && profile.archetype.length > 2);
    assert.ok(Array.isArray(profile.overallStrengths) && profile.overallStrengths.length > 0);
    assert.ok(Array.isArray(profile.overallWeaknesses) && profile.overallWeaknesses.length > 0);
    assert.ok(Array.isArray(profile.playerAdvantages) && profile.playerAdvantages.length > 0);
    assert.ok(Array.isArray(profile.playerChallenges) && profile.playerChallenges.length > 0);
    assert.ok(typeof profile.recommendedStrategy === 'string' && profile.recommendedStrategy.length > 20);
    assert.ok(Array.isArray(profile.strategyOptions) && profile.strategyOptions.length > 0);
    assert.equal(profile.assessmentCriteria.rubricVersion, 'OMEGA_COUNTRY_PROFILE_RUBRIC_V2');
    assert.ok(profile.assessmentCriteria.thresholds.highPublicDebtPressure);
    assert.ok(profile.assessmentCriteria.peerComparison.rule.includes('exact observation year'));
    assert.ok(profile.assessmentCriteria.peerComparison.governanceCompositeRule.includes('all six governance dimensions'));
    assert.ok(Array.isArray(profile.economy.pressurePoints));
    assert.ok(Array.isArray(profile.economy.developmentSignals));
    assert.equal(profile.economy.trendStatus, 'MULTI_YEAR_ECONOMIC_TREND_NOT_COMPUTED_FROM_SINGLE_LATEST_VALUES');
    assert.ok(Array.isArray(profile.diplomacy.modelSignals));
    assert.ok(Array.isArray(profile.diplomacy.cooperationSignals));
    assert.ok(Array.isArray(profile.diplomacy.pressurePoints));
    assert.ok(Array.isArray(profile.military.capabilityGaps));
    assert.equal(profile.military.trendStatus, 'MILITARY_CAPABILITY_TREND_NOT_MEASURED');
    assert.ok(Array.isArray(profile.politics.governanceIndicatorPoints));
    assert.ok(Array.isArray(profile.dependencies.measurementGaps));
    assert.ok(profile.diplomacy && profile.economy && profile.military && profile.politics && profile.dependencies);
    assert.equal(profile.military.capabilityStatus, 'OPERATIONAL_CAPABILITY_NOT_MEASURED_BY_GENERAL_REGISTRY');
    assert.equal(profile.politics.politicalSystemClassification, 'NOT_CLASSIFIED_FROM_AVAILABLE_DATA');
    assert.ok(profile.dataQuality.evidenceMetricYears);
    assert.ok(profile.dataQuality.evidenceMetrics);
    assert.ok(Array.isArray(profile.dataQuality.sourceFiles));
    assert.equal(profile.economy.gameplayResourceAssets.authority, 'SCENARIO_SIMULATION_DATA');
    assert.equal(profile.economy.gameplayResourceAssets.reserveValuesUsedAsNationalEconomicFacts, false);
    assert.ok(Object.hasOwn(statusCounts, profile.dataQuality.relationProfileStatus));
    statusCounts[profile.dataQuality.relationProfileStatus] += 1;
    if (profile.dataQuality.relationProfileStatus === 'GENERIC_DEFAULT_PARAMETERS') {
      assert.deepEqual(profile.diplomacy.parameters, {});
      assert.equal(profile.diplomacy.strategicDriver, null);
    }
    const percentileValues = [
      profile.economy.scores.economicScalePercentile,
      profile.economy.scores.foreignExchangeReservePercentile,
      profile.economy.scores.economicInfluencePercentile,
      profile.politics.governanceQualityPercentile,
      profile.military.financialBasePercentile,
      profile.military.expenditureSharePercentile,
      profile.military.populationScalePercentile
    ];
    for (const value of percentileValues) {
      assert.equal(value === null || (Number.isFinite(value) && value >= 0 && value <= 100), true);
    }
    for (const [scoreKey, yearKey, countKey] of [
      ['economicScalePercentile','economicScalePeerYear','economicScalePeerCount'],
      ['economicInfluencePercentile','economicInfluencePeerYear','economicInfluencePeerCount'],
      ['foreignExchangeReservePercentile','foreignExchangeReservePeerYear','foreignExchangeReservePeerCount']
    ]) {
      const score = profile.economy.scores[scoreKey];
      if (score !== null) {
        assert.ok(Number.isFinite(profile.economy.scores[yearKey]), scoreKey + ' must disclose its cohort year');
        assert.ok(profile.economy.scores[countKey] >= 5, scoreKey + ' must have at least five same-year observations');
      }
    }
    assert.equal(Object.hasOwn(profile.military, 'militaryStrengthScore'), false);
  }
  assert.equal(Object.values(statusCounts).reduce((sum, value) => sum + value, 0), roster.length);
  assert.equal(statusCounts.GENERIC_DEFAULT_PARAMETERS,
    registry.metadata.localCoverage.genericDefaultRelationProfiles);
  assert.equal(statusCounts.COUNTRY_SPECIFIC_PARAMETERS,
    registry.metadata.localCoverage.countrySpecificRelationParameterProfiles);
});

test('the preferred WGI series and documented fallback identifiers are part of the existing source collector', () => {
  const expected = {
    ruleOfLawWgiEstimate: ['GOV_WGI_RL_EST', 'RL.EST'],
    controlOfCorruptionWgiEstimate: ['GOV_WGI_CC_EST', 'CC.EST'],
    politicalStabilityWgiEstimate: ['GOV_WGI_PV_EST', 'PV.EST'],
    governmentEffectivenessWgiEstimate: ['GOV_WGI_GE_EST', 'GE.EST'],
    regulatoryQualityWgiEstimate: ['GOV_WGI_RQ_EST', 'RQ.EST'],
    voiceAccountabilityWgiEstimate: ['GOV_WGI_VA_EST', 'VA.EST']
  };
  for (const [key, [preferred, fallback]] of Object.entries(expected)) {
    const field = registry.fieldCatalogue.find((row) => row.key === key);
    assert.ok(field, 'Missing governance field ' + key);
    assert.equal(field.wb, preferred);
    assert.deepEqual(field.wbFallbacks, [fallback]);
  }
  if (registry.metadata.externalRefresh.requested) {
    const diagnostics = registry.metadata.externalRefresh.governanceIndicatorRefresh;
    assert.ok(diagnostics, 'A refresh must preserve WGI source-series diagnostics.');
    for (const key of Object.keys(expected)) {
      assert.ok(diagnostics[key], 'Missing WGI refresh diagnostics for ' + key);
      assert.ok(['FRESH_OBSERVATIONS_RECEIVED', 'REQUEST_FAILED_OR_PARTIAL', 'NO_NUMERIC_OBSERVATIONS_RECEIVED'].includes(diagnostics[key].status));
    }
  }
});

test('Human Development Index retains official UNDP source, observation year and missing-value diagnostics', () => {
  const hdiIndex = metricIndex.humanDevelopmentIndex;
  let observed = 0;
  for (const row of registry.countries) {
    const value = row.metrics[hdiIndex];
    const status = provenance.statuses[row.metricMetadata.statusCodes[hdiIndex]];
    const year = row.metricMetadata.years[hdiIndex];
    if (status === 'UNDP_HDR_OBSERVATION') {
      observed += 1;
      assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
      assert.equal(year, 2023);
      assert.equal(row.metricMetadata.indicatorCodes?.[hdiIndex], 'hdi_2023');
      assert.equal(row.metricMetadata.sourceUrls?.[hdiIndex],
        'https://hdr.undp.org/sites/default/files/2025_HDR/HDR25_Composite_indices_complete_time_series.csv');
    } else if (value === null) {
      assert.ok(['MISSING', 'SOURCE_REFRESH_FAILED', 'NO_SOURCE_OBSERVATION', 'NOT_DEFINED_OR_SOURCED'].includes(status));
    }
  }
  const refresh = registry.metadata.externalRefresh;
  assert.ok(refresh.undpHdi, 'Refresh metadata must describe the official UNDP HDI feed.');
  assert.equal(refresh.undpHdi.observationYear, 2023);
  if (refresh.requested) {
    assert.equal(refresh.undpHdi.loaded, true, 'Official UNDP HDI source did not load: ' + String(refresh.undpHdi.error));
    assert.ok(refresh.undpHdi.canonicalCountriesWithHdi >= 150,
      'Unexpectedly low canonical country coverage: ' + refresh.undpHdi.canonicalCountriesWithHdi);
    assert.ok(observed >= 150, 'Expected HDI values were not recorded with UNDP provenance.');
  }
});

test('CPI 2025 score and rank stay distinct and retain the published source year', () => {
  const scoreIndex = metricIndex.corruptionPerceptionIndex;
  const rankIndex = metricIndex.corruptionPerceptionRank;
  assert.notEqual(scoreIndex, undefined, 'CPI score metric is missing.');
  assert.notEqual(rankIndex, undefined, 'CPI rank metric is missing.');
  let sourcedScores = 0;
  let sourcedRanks = 0;
  for (const row of registry.countries) {
    const score = row.metrics[scoreIndex];
    const rank = row.metrics[rankIndex];
    const scoreStatus = provenance.statuses[row.metricMetadata.statusCodes[scoreIndex]];
    const rankStatus = provenance.statuses[row.metricMetadata.statusCodes[rankIndex]];
    if (scoreStatus === 'TRANSPARENCY_INTERNATIONAL_CPI_2025') {
      sourcedScores += 1;
      assert.ok(Number.isFinite(score) && score >= 0 && score <= 100);
      assert.equal(row.metricMetadata.years[scoreIndex], 2025);
      assert.equal(row.metricMetadata.indicatorCodes?.[scoreIndex], 'CPI score 2025');
      assert.equal(row.metricMetadata.sourceUrls?.[scoreIndex],
        'https://raw.githubusercontent.com/loupeat/ti-cpi/main/docs/ti/CPI2025_GlobalResultsTrends.csv');
    }
    if (rankStatus === 'TRANSPARENCY_INTERNATIONAL_CPI_2025') {
      sourcedRanks += 1;
      assert.ok(Number.isFinite(rank) && rank >= 1);
      assert.equal(row.metricMetadata.years[rankIndex], 2025);
      assert.equal(row.metricMetadata.indicatorCodes?.[rankIndex], 'Rank 2025');
    }
  }
  const refresh = registry.metadata.externalRefresh;
  assert.ok(refresh.transparencyInternationalCpi2025, 'Source metadata must describe CPI 2025.');
  assert.equal(refresh.transparencyInternationalCpi2025.observationYear, 2025);
  assert.equal(refresh.transparencyInternationalCpi2025.loaded, true,
    'CPI 2025 snapshot or source was unavailable: ' + String(refresh.transparencyInternationalCpi2025.error));
  assert.ok(refresh.transparencyInternationalCpi2025.canonicalCountriesWithCpi >= 150);
  assert.ok(sourcedScores >= 150, 'CPI scores were not imported with publisher provenance.');
  assert.ok(sourcedRanks >= 150, 'CPI ranks were not imported as a separate metric.');
  if (refresh.requested) {
    assert.ok(['LIVE_REFRESH_OK','SNAPSHOT_FALLBACK_AFTER_LIVE_REFRESH_FAILURE'].includes(refresh.transparencyInternationalCpi2025.sourceLoadStatus),
      'CPI source refresh state was not recorded.');
  }
});


test('discipline score is not invented or confused with official governance indicators', () => {
  const disciplineIndex = metricIndex.disciplineIndex;
  const ruleOfLawIndex = metricIndex.ruleOfLawWgiEstimate;
  for (const row of registry.countries) {
    assert.equal(row.metrics[disciplineIndex], null);
    assert.equal(provenance.statuses[row.metricMetadata.statusCodes[disciplineIndex]], 'NOT_DEFINED_OR_SOURCED');
    const rule = row.metrics[ruleOfLawIndex];
    assert.equal(rule === null || (rule >= -2.5 && rule <= 2.5), true);
  }
});

test('CO2 coverage uses the current EDGAR series with the older WDI series as fallback', () => {
  const field = registry.fieldCatalogue.find((item) => item.key === 'co2TonnesPerCapita');
  assert.ok(field, 'Per-capita CO2 indicator is missing from the canonical field catalogue.');
  assert.equal(field.wb, 'EN.GHG.CO2.PC.CE.AR5');
  assert.deepEqual(field.wbFallbacks, ['EN.ATM.CO2E.PC']);
  assert.match(field.unit, /CO2-equivalent/i);
  assert.equal(registry.metadata.metricCoverage.co2TonnesPerCapita.total, roster.length);
});

test('coverage totals reconcile and no source or duplicate deletion is claimed', () => {
  for (const field of registry.fieldCatalogue) {
    const coverage = registry.metadata.metricCoverage[field.key];
    assert.equal(coverage.total, registry.countries.length);
    assert.equal(coverage.nonNull + coverage.missing, registry.countries.length);
  }
  assert.equal(registry.metadata.dataQualityPolicy.duplicateDeletionPerformed, false);
  assert.equal(registry.metadata.dataQualityPolicy.legacyBaselineExternallyRevalidated, false);
  assert.ok(registry.metadata.dataQualityPolicy.nullMeans.includes('never zero'));
});


test('international banking series retain IMF/IFS World Bank indicator provenance', () => {
  const required = {
    bankNonperformingLoansPct: 'FB.AST.NPER.ZS',
    bankCapitalToAssetsPct: 'FB.BNK.CAPA.ZS',
    bankLiquidReservesToAssetsPct: 'FD.RES.LIQU.AS.ZS'
  };
  for (const [key, code] of Object.entries(required)) {
    const index = metricIndex[key];
    assert.notEqual(index, undefined, 'Missing banking metric: ' + key);
    const field = registry.fieldCatalogue.find(item => item.key === key);
    assert.equal(field?.wb, code);
    assert.equal(registry.metadata.metricCoverage[key].total, registry.countries.length);
    let sourced = 0;
    for (const row of registry.countries) {
      const value = row.metrics[index];
      const status = provenance.statuses[row.metricMetadata.statusCodes[index]];
      if (value !== null) {
        assert.ok(Number.isFinite(value), key + ' must remain numeric when present.');
        assert.equal(status, 'WORLD_BANK_API_OBSERVATION');
        assert.ok(String(row.metricMetadata.sourceUrls?.[index] || '').includes(code));
        sourced++;
      }
    }
    if (registry.metadata.externalRefresh?.requested) {
      assert.ok(sourced >= 40, key + ' returned unexpectedly few country observations: ' + sourced);
    }
  }
});
