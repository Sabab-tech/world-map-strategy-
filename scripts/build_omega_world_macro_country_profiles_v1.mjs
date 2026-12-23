import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const REGISTRY_PATH = path.join(ROOT, 'country_general_data_registry_v1.json');
const MANIFEST_PATH = path.join(ROOT, 'minister_country_roster_manifest_v1.json');
const OUTPUT_PATH = path.join(ROOT, 'omega_world_macro_country_profiles_v1.json');
const REFERENCE_YEAR = 2025;
const MAX_OBSERVATION_AGE = 5;
const ALLOWED_STATUSES = new Set([
  'WORLD_BANK_API_OBSERVATION',
  'DERIVED_SAME_YEAR_OBSERVATIONS',
  'UNDP_HDR_OBSERVATION',
  'TRANSPARENCY_INTERNATIONAL_CPI_2025',
  'IMF_WEO_DATAMAPPER_VALUE'
]);
const WEIGHTS = Object.freeze({
  industrialProductionCapacity: 18,
  investmentCapitalFormation: 14,
  internationalTradeExports: 14,
  energyInfrastructure: 12,
  workforceProductivity: 10,
  fiscalDebtStability: 10,
  inflationCurrencyStability: 10,
  politicalSecurityStability: 12
});
const COMPONENTS = Object.freeze({
  industrialProductionCapacity: [
    ['industryValueAddedPctGdp', 'higher'],
    ['manufacturingValueAddedPctGdp', 'higher']
  ],
  investmentCapitalFormation: [
    ['grossCapitalFormationPctGdp', 'higher'],
    ['foreignDirectInvestmentToGdpPct', 'higher'],
    ['domesticCreditPrivateSectorPctGdp', 'higher'],
    ['rAndDSpendPctGdp', 'higher']
  ],
  internationalTradeExports: [
    ['exportToGdpPct', 'higher'],
    ['tradeBalanceToGdpPct', 'higher'],
    ['tradeOpennessPctGdp', 'higher']
  ],
  energyInfrastructure: [
    ['electricityAccessPct', 'higher'],
    ['internetUsersPct', 'higher'],
    ['fixedBroadbandSubscriptionsPer100', 'higher']
  ],
  workforceProductivity: [
    ['laborForceParticipationPct', 'higher'],
    ['unemploymentRatePct', 'lower'],
    ['secondarySchoolEnrollmentPct', 'higher'],
    ['tertiarySchoolEnrollmentPct', 'higher']
  ],
  fiscalDebtStability: [
    ['publicDebtToGdpPct', 'lower'],
    ['budgetBalancePctGdp', 'higher'],
    ['governmentRevenuePctGdp', 'higher'],
    ['bankNonperformingLoansPct', 'lower'],
    ['bankCapitalToAssetsPct', 'higher'],
    ['bankLiquidReservesToAssetsPct', 'higher']
  ],
  inflationCurrencyStability: [
    ['inflationTargetDistanceScore', 'direct'],
    ['fxReservesToGdpPct', 'higher']
  ],
  politicalSecurityStability: [
    ['politicalStabilityWgiEstimate', 'higher'],
    ['ruleOfLawWgiEstimate', 'higher'],
    ['controlOfCorruptionWgiEstimate', 'higher'],
    ['corruptionPerceptionIndex', 'direct']
  ]
});

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, value));
const decode = (values, index) => Number.isInteger(index) && index >= 0 ? (values?.[index] ?? null) : null;

function build() {
  const registry = readJson(REGISTRY_PATH);
  const manifest = readJson(MANIFEST_PATH);
  const schema = registry?.metadata?.recordSchema;
  const ids = Object.keys(manifest?.countries || {}).map(id => String(id).trim().toUpperCase()).filter(Boolean).sort();
  if (!Array.isArray(registry?.countries) || !Array.isArray(schema?.identityFields) ||
      !Array.isArray(schema?.metricFields) || ids.length !== 197 ||
      Number(manifest?.counts?.countryEntities) !== 197 || new Set(ids).size !== 197) {
    throw new Error('WORLD_MACRO_PROFILE_SOURCE_SCHEMA_OR_CORE_ROSTER_INVALID');
  }
  const identityFields = schema.identityFields;
  const generalFactFields = schema.generalFactFields || [];
  const metricFields = schema.metricFields;
  const identityIndex = identityFields.indexOf('iso3');
  if (identityIndex < 0) throw new Error('WORLD_MACRO_PROFILE_ISO3_FIELD_MISSING');
  const metricIndex = new Map(metricFields.map((name, index) => [name, index]));
  const enc = registry.metadata.provenanceEncoding || {};
  const rows = new Map();
  for (const row of registry.countries) {
    const iso3 = String(row?.identity?.[identityIndex] || '').trim().toUpperCase();
    if (iso3) {
      if (rows.has(iso3)) throw new Error('WORLD_MACRO_PROFILE_DUPLICATE_IDENTITY:' + iso3);
      rows.set(iso3, row);
    }
  }
  const missing = ids.filter(id => !rows.has(id));
  if (missing.length) throw new Error('WORLD_MACRO_PROFILE_ROSTER_JOIN_FAILED:' + missing.join(','));

  const readMetric = (row, key) => {
    const index = metricIndex.get(key);
    if (!Number.isInteger(index)) return null;
    const value = finite(row.metrics?.[index]);
    const metadata = row.metricMetadata || {};
    const year = finite(metadata.years?.[index]);
    const status = decode(enc.statuses, metadata.statusCodes?.[index]) || 'UNKNOWN';
    const sourceId = decode(enc.sourceIds, metadata.sourceCodes?.[index]);
    const sourceName = decode(enc.sourceNames, metadata.sourceNameCodes?.[index]);
    const sourceUrl = metadata.sourceUrls?.[index] || null;
    const confidence = finite(metadata.sourceConfidence?.[index]);
    const available = value !== null && year !== null &&
      year >= REFERENCE_YEAR - MAX_OBSERVATION_AGE && ALLOWED_STATUSES.has(status);
    return {
      key, value: available ? value : null,
      rawValue: value, year, status, sourceId, sourceName, sourceUrl, confidence,
      availability: available ? 'AVAILABLE' : 'UNOBSERVED',
      reason: value === null ? 'SOURCE_VALUE_MISSING' :
        year === null ? 'OBSERVATION_YEAR_MISSING' :
        year < REFERENCE_YEAR - MAX_OBSERVATION_AGE ? 'OBSERVATION_TOO_OLD' :
        !ALLOWED_STATUSES.has(status) ? 'SOURCE_STATUS_NOT_ELIGIBLE' : null
    };
  };

  const metricCache = new Map();
  const valueFor = (iso3, key) => metricCache.get(iso3)?.[key] || null;
  for (const iso3 of ids) {
    const row = rows.get(iso3);
    const cache = {};
    for (const key of metricFields) cache[key] = readMetric(row, key);
    const gdp = cache.gdpCurrentUsd;
    const exports = cache.exportsUsd;
    const imports = cache.importsUsd;
    const exportsToGdp = cache.exportsToGdpPct;
    const importsToGdp = cache.importsToGdpPct;
    const fdi = cache.foreignDirectInvestmentUsd;
    const sameYear = (a, b) => a?.availability === 'AVAILABLE' && b?.availability === 'AVAILABLE' && a.year === b.year;
    const derived = {};
    if (exportsToGdp?.availability === 'AVAILABLE') {
      derived.exportToGdpPct = {
        ...exportsToGdp, key: 'exportToGdpPct',
        method: 'DIRECT_WORLD_BANK_EXPORTS_OF_GOODS_AND_SERVICES_PERCENT_OF_GDP'
      };
    } else if (sameYear(exports, gdp) && gdp.value > 0) {
      derived.exportToGdpPct = {
        key: 'exportToGdpPct', value: exports.value / gdp.value * 100,
        year: gdp.year, status: 'DERIVED_SAME_YEAR_OBSERVATIONS',
        sourceId: 'OMEGA_WORLD_MACRO_DERIVED_V1', sourceName: 'OMEGA same-year macro derivation',
        sourceUrl: null, availability: 'AVAILABLE', method: 'exportsUsd / gdpCurrentUsd * 100'
      };
    } else derived.exportToGdpPct = { key: 'exportToGdpPct', value: null, availability: 'UNOBSERVED', reason: 'DIRECT_EXPORT_SHARE_OR_SAME_YEAR_EXPORT_AND_GDP_REQUIRED' };
    if (sameYear(exportsToGdp, importsToGdp)) {
      derived.tradeOpennessPctGdp = {
        key: 'tradeOpennessPctGdp', value: exportsToGdp.value + importsToGdp.value,
        year: exportsToGdp.year,
        status: 'DERIVED_SAME_YEAR_OBSERVATIONS',
        sourceId: 'OMEGA_WORLD_MACRO_DERIVED_V1', sourceName: 'OMEGA same-year WDI trade-share derivation',
        sourceUrl: null, availability: 'AVAILABLE', method: 'exportsToGdpPct + importsToGdpPct'
      };
    } else if (sameYear(exports, imports) && sameYear(exports, gdp) && gdp.value > 0) {
      derived.tradeOpennessPctGdp = {
        key: 'tradeOpennessPctGdp', value: (exports.value + imports.value) / gdp.value * 100,
        year: gdp.year, status: 'DERIVED_SAME_YEAR_OBSERVATIONS',
        sourceId: 'OMEGA_WORLD_MACRO_DERIVED_V1', sourceName: 'OMEGA same-year macro derivation',
        sourceUrl: null, availability: 'AVAILABLE', method: '(exportsUsd + importsUsd) / gdpCurrentUsd * 100'
      };
    } else derived.tradeOpennessPctGdp = { key: 'tradeOpennessPctGdp', value: null, availability: 'UNOBSERVED', reason: 'DIRECT_SAME_YEAR_EXPORT_IMPORT_SHARES_OR_SAME_YEAR_USD_EXPORT_IMPORT_AND_GDP_REQUIRED' };
    if (sameYear(fdi, gdp) && gdp.value > 0) {
      derived.foreignDirectInvestmentToGdpPct = {
        key: 'foreignDirectInvestmentToGdpPct', value: fdi.value / gdp.value * 100,
        year: gdp.year, status: 'DERIVED_SAME_YEAR_OBSERVATIONS',
        sourceId: 'OMEGA_WORLD_MACRO_DERIVED_V1', sourceName: 'OMEGA same-year macro derivation',
        sourceUrl: null, availability: 'AVAILABLE', method: 'foreignDirectInvestmentUsd / gdpCurrentUsd * 100'
      };
    } else derived.foreignDirectInvestmentToGdpPct = { key: 'foreignDirectInvestmentToGdpPct', value: null, availability: 'UNOBSERVED', reason: 'SAME_YEAR_FDI_AND_GDP_REQUIRED' };
    const inflation = cache.inflationPct;
    derived.inflationTargetDistanceScore = inflation?.availability === 'AVAILABLE'
      ? { key: 'inflationTargetDistanceScore', value: clamp(100 - Math.abs(inflation.value - 2.5) * 4),
          year: inflation.year, status: inflation.status, sourceId: inflation.sourceId,
          sourceName: inflation.sourceName, sourceUrl: inflation.sourceUrl,
          availability: 'AVAILABLE', method: 'max(0, 100 - abs(inflationPct - 2.5) * 4)' }
      : { key: 'inflationTargetDistanceScore', value: null, availability: 'UNOBSERVED', reason: 'CURRENT_INFLATION_OBSERVATION_REQUIRED' };
    const fragile = cache.fragileStatesIndex;
    derived.fragileStatesStabilityScore = fragile?.availability === 'AVAILABLE'
      ? { key: 'fragileStatesStabilityScore', value: clamp(100 - fragile.value / 120 * 100),
          year: fragile.year, status: fragile.status, sourceId: fragile.sourceId,
          sourceName: fragile.sourceName, sourceUrl: fragile.sourceUrl,
          availability: 'AVAILABLE', method: '100 - fragileStatesIndex / 120 * 100' }
      : { key: 'fragileStatesStabilityScore', value: null, availability: 'UNOBSERVED', reason: 'CURRENT_FRAGILE_STATES_OBSERVATION_REQUIRED' };
    metricCache.set(iso3, { ...cache, ...derived });
  }

  const percentiles = {};
  for (const [indicatorId, components] of Object.entries(COMPONENTS)) {
    for (const [metricId, direction] of components) {
      if (direction === 'direct') continue;
      const values = ids.map(id => valueFor(id, metricId)).filter(row => row?.availability === 'AVAILABLE')
        .map(row => ({ countryId: row.key ? row.key : '', value: row.value }));
      const numeric = ids.map(id => ({ countryId: id, row: valueFor(id, metricId) }))
        .filter(item => item.row?.availability === 'AVAILABLE')
        .map(item => ({ countryId: item.countryId, value: item.row.value }))
        .sort((a, b) => a.value - b.value || a.countryId.localeCompare(b.countryId));
      const ranks = new Map();
      let cursor = 0;
      while (cursor < numeric.length) {
        let end = cursor + 1;
        while (end < numeric.length && numeric[end].value === numeric[cursor].value) end++;
        const percentile = numeric.length <= 1 ? 50 : ((cursor + end - 1) / 2) / (numeric.length - 1) * 100;
        const score = direction === 'lower' ? 100 - percentile : percentile;
        for (let index = cursor; index < end; index++) ranks.set(numeric[index].countryId, Number(score.toFixed(2)));
        cursor = end;
      }
      percentiles[metricId] = ranks;
    }
  }

  const countries = {};
  const coverage = {};
  for (const indicatorId of Object.keys(WEIGHTS)) coverage[indicatorId] = { available: 0, estimated: 0, unobserved: 0 };
  for (const iso3 of ids) {
    const row = rows.get(iso3);
    const identity = row.identity || [];
    const getIdentity = key => {
      const index = identityFields.indexOf(key);
      return index >= 0 ? identity[index] ?? null : null;
    };
    const getFact = key => {
      const index = generalFactFields.indexOf(key);
      return index >= 0 ? row.generalFacts?.[index] ?? null : null;
    };
    const indicators = {};
    for (const [indicatorId, components] of Object.entries(COMPONENTS)) {
      const available = [];
      const missingComponents = [];
      for (const [metricId, direction] of components) {
        const input = valueFor(iso3, metricId);
        if (!input || input.availability !== 'AVAILABLE') {
          missingComponents.push({ metricId, reason: input?.reason || 'SOURCE_INPUT_UNAVAILABLE' });
          continue;
        }
        const score = direction === 'direct'
          ? Number(clamp(input.value).toFixed(2))
          : (percentiles[metricId]?.get(iso3) ?? null);
        if (score === null) {
          missingComponents.push({ metricId, reason: 'PEER_SCORE_UNAVAILABLE' });
          continue;
        }
        available.push({
          metricId, value: Number(input.value.toFixed(6)), score,
          year: input.year ?? null, status: input.status || null,
          sourceId: input.sourceId || null, sourceName: input.sourceName || null,
          sourceUrl: input.sourceUrl || null, method: input.method || null,
          direction
        });
      }
      const estimatedComponentCount = available.filter(item => item.status === 'IMF_WEO_DATAMAPPER_VALUE').length;
      const availableComponentCount = available.length - estimatedComponentCount;
      const score = available.length
        ? Number((available.reduce((sum, item) => sum + item.score, 0) / available.length).toFixed(2))
        : null;
      const availability = score === null ? 'UNOBSERVED' :
        estimatedComponentCount > 0 ? 'ESTIMATED' : 'AVAILABLE';
      indicators[indicatorId] = {
        score, availability,
        weight: WEIGHTS[indicatorId],
        availableComponentCount,
        estimatedComponentCount,
        expectedComponentCount: components.length,
        coveragePct: Number((available.length / components.length * 100).toFixed(2)),
        components: available, missingComponents
      };
      coverage[indicatorId][availability === 'ESTIMATED' ? 'estimated' :
        (score === null ? 'unobserved' : 'available')]++;
    }
    const baseGrowth = valueFor(iso3, 'gdpGrowthPct');
    const baselineGdp = valueFor(iso3, 'gdpCurrentUsd');
    const inflation = valueFor(iso3, 'inflationPct');
    const unemployment = valueFor(iso3, 'unemploymentRatePct');
    const debt = valueFor(iso3, 'publicDebtToGdpPct');
    const tradeBalance = valueFor(iso3, 'tradeBalanceToGdpPct');
    const reserves = valueFor(iso3, 'fxReservesToGdpPct');
    const natural = Array.isArray(row.naturalResources) ? row.naturalResources : [];
    const recordedResources = [
      ...(Array.isArray(natural[2]) ? natural[2].flat(Infinity) : []),
      ...(Array.isArray(natural[3]) ? natural[3].flat(Infinity) : [])
    ].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().toLowerCase());
    const resourceIds = [...new Set(recordedResources)].sort();
    const has = (...ids) => ids.some(id => resourceIds.includes(id));
    const resourceEndowmentGroups = {
      oil: resourceIds.length ? has('crude_oil', 'oil', 'petroleum') || null : null,
      naturalGas: resourceIds.length ? has('natural_gas', 'gas') || null : null,
      coal: resourceIds.length ? has('coal') || null : null,
      industrialMetals: resourceIds.length ? has('copper', 'iron_ore', 'bauxite', 'aluminium', 'aluminum', 'nickel', 'zinc', 'tin', 'manganese') || null : null,
      criticalMinerals: resourceIds.length ? has('lithium', 'cobalt', 'rare_earth', 'graphite', 'uranium') || null : null,
      fertilizers: resourceIds.length ? has('phosphate', 'potash') || null : null
    };
    countries[iso3] = {
      identity: {
        iso3, iso2: getIdentity('iso2'), name: getIdentity('name'),
        region: getIdentity('continent'), subregion: getIdentity('subregion'),
        worldBankRegion: getFact('worldBankRegion'),
        incomeLevel: getFact('worldBankIncomeLevel'),
        borderingIso3: Array.isArray(getFact('borderingIso3')) ? getFact('borderingIso3') : []
      },
      baseAnnualGrowthPct: baseGrowth?.availability === 'AVAILABLE' ? Number(baseGrowth.value.toFixed(6)) : null,
      baseAnnualGrowthAvailability: baseGrowth?.availability || 'UNOBSERVED',
      baseAnnualGrowthSource: baseGrowth?.availability === 'AVAILABLE'
        ? { year: baseGrowth.year, status: baseGrowth.status, sourceId: baseGrowth.sourceId, sourceUrl: baseGrowth.sourceUrl }
        : null,
      referenceMetrics: Object.fromEntries([
        ['gdpCurrentUsd', baselineGdp], ['inflationPct', inflation], ['unemploymentRatePct', unemployment],
        ['publicDebtToGdpPct', debt], ['tradeBalanceToGdpPct', tradeBalance], ['fxReservesToGdpPct', reserves],
        ['bankNonperformingLoansPct', valueFor(iso3, 'bankNonperformingLoansPct')],
        ['bankCapitalToAssetsPct', valueFor(iso3, 'bankCapitalToAssetsPct')],
        ['bankLiquidReservesToAssetsPct', valueFor(iso3, 'bankLiquidReservesToAssetsPct')]
      ].map(([key, input]) => [key, input?.availability === 'AVAILABLE'
        ? { value: Number(input.value.toFixed(6)), year: input.year, status: input.status, sourceId: input.sourceId, sourceUrl: input.sourceUrl }
        : { value: null, availability: 'UNOBSERVED', reason: input?.reason || 'SOURCE_INPUT_UNAVAILABLE' }])),
      indicators,
      bankingStatistics: Object.fromEntries([
        ['bankNonperformingLoansPct', valueFor(iso3, 'bankNonperformingLoansPct')],
        ['bankCapitalToAssetsPct', valueFor(iso3, 'bankCapitalToAssetsPct')],
        ['bankLiquidReservesToAssetsPct', valueFor(iso3, 'bankLiquidReservesToAssetsPct')]
      ].map(([key, input]) => [key, input?.availability === 'AVAILABLE'
        ? { value: Number(input.value.toFixed(6)), year: input.year, status: input.status,
            sourceId: input.sourceId, sourceUrl: input.sourceUrl }
        : { value: null, availability: 'UNOBSERVED', reason: input?.reason || 'SOURCE_INPUT_UNAVAILABLE' }])),
      tradeExposure: {
        exportsToGdpPct: valueFor(iso3, 'exportToGdpPct')?.availability === 'AVAILABLE'
          ? Number(valueFor(iso3, 'exportToGdpPct').value.toFixed(6)) : null,
        tradeOpennessPctGdp: valueFor(iso3, 'tradeOpennessPctGdp')?.availability === 'AVAILABLE'
          ? Number(valueFor(iso3, 'tradeOpennessPctGdp').value.toFixed(6)) : null,
        status: valueFor(iso3, 'tradeOpennessPctGdp')?.availability || 'UNOBSERVED'
      },
      resourceEndowment: {
        status: resourceIds.length ? 'RECORDED_ENDOWMENT_ONLY_NOT_NET_EXPORT_OR_IMPORT_DEPENDENCY' : 'UNOBSERVED',
        resourceIds, groups: resourceEndowmentGroups
      }
    };
  }
  // Missing source components stay UNOBSERVED. Never substitute another country's
  // score or a peer-group average for this country's unavailable economic data.
  // This keeps source coverage honest and prevents synthetic values entering GDP.


  const bankingMetricIds = [
    'bankNonperformingLoansPct',
    'bankCapitalToAssetsPct',
    'bankLiquidReservesToAssetsPct'
  ];
  const bankingStatisticsCoverage = Object.fromEntries(bankingMetricIds.map(metricId => [
    metricId,
    {
      available: ids.filter(id => valueFor(id, metricId)?.availability === 'AVAILABLE').length,
      unobserved: ids.filter(id => valueFor(id, metricId)?.availability !== 'AVAILABLE').length
    }
  ]));

  const counts = ids.reduce((result, id) => {
    const c = countries[id];
    result.withGrowthBaseline += c.baseAnnualGrowthPct === null ? 0 : 1;
    result.withGdp += c.referenceMetrics.gdpCurrentUsd.value === null ? 0 : 1;
    return result;
  }, { withGrowthBaseline: 0, withGdp: 0 });
  const weightTotal = Object.values(WEIGHTS).reduce((sum, value) => sum + value, 0);
  if (weightTotal !== 100 || Object.keys(countries).length !== 197) {
    throw new Error('WORLD_MACRO_PROFILE_COUNTRY_OR_WEIGHT_TOTAL_MISMATCH');
  }
  return {
    metadata: {
      datasetId: 'OMEGA_WORLD_MACRO_COUNTRY_PROFILES_V1',
      schemaVersion: '1.3.0',
      modelVersion: 'OMEGA_WORLD_MACRO_MODEL_V3',
      referenceYear: REFERENCE_YEAR,
      maxObservationAgeYears: MAX_OBSERVATION_AGE,
      countryCount: ids.length,
      sourceRegistry: 'country_general_data_registry_v1.json',
      sourceRegistryGeneratedAt: registry.metadata.generatedAt || null,
      sourceRoster: 'minister_country_roster_manifest_v1.json',
      scoreMethod: 'CORE_197_SOURCE_BACKED_COMPONENT_PERCENTILE_MEAN_V3',
      missingValuePolicy: 'UNOBSERVED_COMPONENTS_REMAIN_NULL; IMF_WEO_DATAMAPPER_FALLBACKS_ARE_ESTIMATED_AND_NEVER_RELABELLED_AS_OBSERVED',
      weights: WEIGHTS,
      countryCoverage: counts,
      indicatorCoverage: coverage,
      bankingStatisticsCoverage,
      notes: [
        'Every country uses the same versioned formulas and the same 197-country peer set.',
        'Peer-percentile scores are game calibration inputs, not official ratings or causal estimates.',
        'Industry value-added is a scale proxy, not measured spare capacity or factory utilization.',
        'Energy/infrastructure uses electricity and digital access proxies; it does not measure energy import dependency.',
        'Workforce score uses labour participation, unemployment and education proxies; it is not a direct productivity index.',
        'Trade exposure is aggregate trade openness only; it does not identify commodity-specific import dependence.',
        'Bank asset quality, Tier 1 capital and bank liquidity use IMF Financial Soundness Indicators or International Financial Statistics mirrored in World Bank WDI.',
        'When a country lacks a usable component for an indicator, that component remains UNOBSERVED and is excluded from the country score.',
        'Natural-resource entries indicate recorded endowment context only, never net export capacity.',
        'Observed and same-year derived inputs retain their year and provenance; unavailable inputs are never replaced with peer-country averages.',
        'IMF WEO DataMapper fallback values are separately labelled ESTIMATED because the time-series API omits each country’s latest-actual-year flag; NPC observed-score decisions do not consume estimated-only indicators.'
      ]
    },
    countries
  };
}

const generated = build();
const expected = JSON.stringify(generated, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (!existsSync(OUTPUT_PATH) || readFileSync(OUTPUT_PATH, 'utf8') !== expected) {
    throw new Error('WORLD_MACRO_COUNTRY_PROFILES_STALE: regenerate with scripts/build_omega_world_macro_country_profiles_v1.mjs');
  }
  console.log('WORLD MACRO COUNTRY PROFILES CHECK PASSED; countries=' + generated.metadata.countryCount);
} else {
  writeFileSync(OUTPUT_PATH, expected, 'utf8');
  console.log('Generated omega_world_macro_country_profiles_v1.json; countries=' +
    generated.metadata.countryCount + '; indicatorCoverage=' + JSON.stringify(generated.metadata.indicatorCoverage));
}
