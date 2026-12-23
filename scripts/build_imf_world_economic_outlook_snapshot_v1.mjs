import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUTPUT_PATH = path.join(ROOT, 'imf_world_economic_outlook_v1.json');
const API_BASE = 'https://www.imf.org/external/datamapper/api/v1';
const PERIODS = [2024, 2025, 2026];
const SOURCE_RELEASE = 'October 2026';

const SERIES = Object.freeze([
  { code: 'NGDP_RPCH', label: 'Real GDP growth', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_PER_YEAR', required: true },
  { code: 'PCPIPCH', label: 'Inflation rate, average consumer prices', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_PER_YEAR', required: true },
  { code: 'LUR', label: 'Unemployment rate', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT', required: true },
  { code: 'BCA_NGDPD', label: 'Current account balance, percent of GDP', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: true },
  { code: 'GGXWDG_NGDP', label: 'General government gross debt', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: true },
  { code: 'GGXCNL_NGDP', label: 'General government net lending or borrowing', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: true },
  { code: 'NGDPDPC', label: 'GDP per capita, current prices', dataset: 'WEO', sourceStatus: 'IMF_WEO_OCTOBER_2026_ESTIMATE', unit: 'USD_PER_CAPITA', required: false },
  { code: 'GGR_G01_GDP_PT', label: 'Government revenue', dataset: 'FISCAL_MONITOR', sourceStatus: 'IMF_FISCAL_MONITOR_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'NI_GDP', label: 'Total investment', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'NGS_GDP', label: 'Gross national savings', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'BX_GDP', label: 'Exports of goods and services', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'BM_GDP', label: 'Imports of goods and services', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'BT_GDP', label: 'Trade balance', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'BFD_GDP', label: 'Net foreign direct investment', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'PERCENT_OF_GDP', required: false },
  { code: 'BRASS_MI', label: 'Reserves in months of imports', dataset: 'AFR_REGIONAL_ECONOMIC_OUTLOOK', sourceStatus: 'IMF_AFR_REO_OCTOBER_2026_ESTIMATE', unit: 'MONTHS_OF_IMPORTS', required: false }
]);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const readPrevious = () => {
  if (!existsSync(OUTPUT_PATH)) return null;
  try {
    return JSON.parse(readFileSync(OUTPUT_PATH, 'utf8'));
  } catch {
    return null;
  }
};

function unwrapValue(raw) {
  if (Array.isArray(raw)) return finite(raw[0]);
  if (isObject(raw)) return finite(raw.value ?? raw.observation ?? raw.data);
  return finite(raw);
}

function selectObservation(series) {
  if (!isObject(series)) return null;
  for (const year of [2025, 2024, 2026]) {
    const value = unwrapValue(series[String(year)]);
    if (value === null) continue;
    return {
      value,
      year,
      observationType: year === 2026 ? 'PROJECTION' : 'ESTIMATE',
      sourceStatus: year === 2026 ? 'IMF_WEO_OCTOBER_2026_PROJECTION' : null
    };
  }
  return null;
}

async function fetchSeries(definition) {
  const url = new URL(API_BASE + '/' + encodeURIComponent(definition.code));
  url.searchParams.set('periods', PERIODS.join(','));
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          accept: 'application/json',
          'user-agent': 'OMEGA-World-Macro-Profile-Builder/1.0'
        },
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error('HTTP_' + response.status);
      const payload = await response.json();
      const values = payload?.values?.[definition.code];
      if (!isObject(values)) throw new Error('IMF_SERIES_VALUES_MISSING:' + definition.code);
      const result = {};
      for (const [rawCode, rawSeries] of Object.entries(values)) {
        const countryCode = String(rawCode).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(countryCode)) continue;
        const observation = selectObservation(rawSeries);
        if (!observation) continue;
        result[countryCode] = {
          value: observation.value,
          year: observation.year,
          observationType: observation.observationType,
          sourceStatus: observation.sourceStatus || definition.sourceStatus,
          sourceId: 'IMF_' + definition.dataset + '_OCT_2026',
          sourceName: definition.dataset === 'WEO'
            ? 'International Monetary Fund, World Economic Outlook, October 2026'
            : definition.dataset === 'FISCAL_MONITOR'
              ? 'International Monetary Fund, Fiscal Monitor, October 2026'
              : 'International Monetary Fund, African Regional Economic Outlook, October 2026',
          sourceUrl: url.toString(),
          indicatorCode: definition.code,
          unit: definition.unit
        };
      }
      return { ok: true, rows: result, url: url.toString() };
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 750));
    }
  }
  return { ok: false, rows: {}, url: url.toString(), error: String(lastError?.message || lastError || 'IMF_FETCH_FAILED') };
}

async function run() {
  const previous = readPrevious();
  const countries = isObject(previous?.countries) ? structuredClone(previous.countries) : {};
  const failures = [];
  const successfulSeries = [];
  const coverage = {};
  // A small, bounded concurrency keeps requests predictable for the public IMF endpoint.
  for (let start = 0; start < SERIES.length; start += 3) {
    const group = SERIES.slice(start, start + 3);
    const results = await Promise.all(group.map(fetchSeries));
    for (let index = 0; index < group.length; index++) {
      const definition = group[index];
      const result = results[index];
      if (!result.ok) {
        failures.push({ indicatorCode: definition.code, required: definition.required, error: result.error });
        continue;
      }
      successfulSeries.push(definition.code);
      for (const [countryCode, value] of Object.entries(result.rows)) {
        countries[countryCode] = countries[countryCode] || {};
        countries[countryCode][definition.code] = value;
      }
      coverage[definition.code] = Object.keys(result.rows).length;
    }
  }

  const requiredSuccess = SERIES.filter(item => item.required && successfulSeries.includes(item.code)).length;
  const oldSeries = previous?.metadata?.successfulSeries || [];
  const effectiveSeries = [...new Set([...oldSeries, ...successfulSeries])];
  const metadata = {
    datasetId: 'OMEGA_IMF_WORLD_ECONOMIC_OUTLOOK_V1',
    schemaVersion: '1.0.0',
    source: 'International Monetary Fund',
    release: SOURCE_RELEASE,
    apiBase: API_BASE,
    requestedPeriods: PERIODS,
    successfulSeries: effectiveSeries,
    refreshedSeries: successfulSeries,
    failedSeries: failures,
    indicatorCoverage: coverage,
    countryCount: Object.keys(countries).length,
    generatedAt: new Date().toISOString(),
    refreshStatus: failures.length ? (successfulSeries.length ? 'PARTIAL' : 'CACHED') : 'COMPLETE'
  };

  if (requiredSuccess < 4 && effectiveSeries.length < 4) {
    throw new Error('IMF_WEO_REFRESH_INSUFFICIENT_REQUIRED_SERIES:' + requiredSuccess);
  }

  const output = { metadata, countries };
  writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log('IMF_WEO_SNAPSHOT_REFRESHED:' + JSON.stringify({
    refreshStatus: metadata.refreshStatus,
    successfulSeries: successfulSeries.length,
    cachedSeries: oldSeries.length,
    countries: metadata.countryCount,
    coverage,
    failed: failures
  }));
}

function check() {
  const snapshot = readPrevious();
  if (!isObject(snapshot?.metadata) || snapshot.metadata.datasetId !== 'OMEGA_IMF_WORLD_ECONOMIC_OUTLOOK_V1' ||
      !isObject(snapshot.countries) || !Array.isArray(snapshot.metadata.requestedPeriods) ||
      !Array.isArray(snapshot.metadata.successfulSeries)) {
    throw new Error('IMF_WEO_SNAPSHOT_SCHEMA_INVALID');
  }
  for (const [countryCode, indicators] of Object.entries(snapshot.countries)) {
    if (!/^[A-Z]{3}$/.test(countryCode) || !isObject(indicators)) {
      throw new Error('IMF_WEO_COUNTRY_ROW_INVALID:' + countryCode);
    }
    for (const [indicatorCode, value] of Object.entries(indicators)) {
      if (!isObject(value) || finite(value.value) === null || !Number.isInteger(value.year) ||
          !value.sourceId || !value.sourceUrl || value.indicatorCode !== indicatorCode) {
        throw new Error('IMF_WEO_OBSERVATION_INVALID:' + countryCode + ':' + indicatorCode);
      }
    }
  }
  console.log('IMF_WEO_SNAPSHOT_SCHEMA_CHECK_PASSED; countries=' + Object.keys(snapshot.countries).length);
}

if (process.argv.includes('--check')) check();
else await run();
