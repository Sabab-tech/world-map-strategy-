#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_PATH = path.join(ROOT, 'country_trade_intelligence_index_v1.json');
const MAPPING_PATH = path.join(ROOT, 'country_trade_intelligence_mapping_v1.json');
const DATA_DIR = path.join(ROOT, 'data', 'country-trade-intelligence');
const CHECKPOINT_DIR = path.join(DATA_DIR, '.checkpoints');
const YEARS_DEFAULT = [2021, 2022, 2023];
const CHUNK_SIZE_DEFAULT = 60;
const MAX_RECORDS = 100000;
const API_ROOT = 'https://comtradeapi.un.org/data/v1/get/C/A/H5';

function parseArgs(argv) {
  const out = { years: YEARS_DEFAULT, maxRequests: 500, chunkSize: CHUNK_SIZE_DEFAULT, force: false, country: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i], value = argv[i + 1];
    if (arg === '--years' && value) { out.years = value.split(',').map(Number).filter(Number.isInteger); i++; }
    else if (arg === '--max-requests' && value) { out.maxRequests = Math.max(1, Number(value) || 500); i++; }
    else if (arg === '--chunk-size' && value) { out.chunkSize = Math.max(1, Math.min(80, Number(value) || CHUNK_SIZE_DEFAULT)); i++; }
    else if (arg === '--country' && value) { out.country = value.toUpperCase(); i++; }
    else if (arg === '--force') out.force = true;
    else if (arg === '--help') {
      console.log('Usage: node scripts/ingest_country_trade_intelligence_v1.mjs [--years 2021,2022,2023] [--max-requests 500] [--chunk-size 60] [--country BGD] [--force]');
      process.exit(0);
    }
  }
  if (!out.years.length || out.years.some(y => y < 2000 || y > new Date().getUTCFullYear())) throw new Error('Invalid --years value');
  return out;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const numeric = value => {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};
const cleanCode = value => String(value ?? '').trim().replace(/\.0+$/, '');
const countryFile = id => path.join(DATA_DIR, id + '.json');
const checkpointFile = id => path.join(CHECKPOINT_DIR, id + '.json');
async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value) + '\n', 'utf8');
  await fs.rename(temp, file);
}
function stableObservations(map) {
  return [...map.values()].sort((a, b) => a.year - b.year ||
    String(a.partnerCountryId).localeCompare(String(b.partnerCountryId)) ||
    String(a.hsCode).localeCompare(String(b.hsCode)) ||
    String(a.flow).localeCompare(String(b.flow)));
}
function buildCodeIndex(mapping) {
  const index = new Map();
  const add = (code, ref) => {
    const key = cleanCode(code);
    if (!index.has(key)) index.set(key, []);
    const rows = index.get(key);
    const signature = [ref.scope, ref.productId || ref.factoryType].join(':');
    if (!rows.some(row => [row.scope, row.productId || row.factoryType].join(':') === signature)) rows.push(ref);
  };
  for (const row of mapping.resourceProducts || []) for (const code of row.hsCodes || []) add(code, {
    scope: 'RESOURCE', productId: row.productId, label: row.label,
    mappingPrecision: row.mappingPrecision, sharedCodeGroup: row.sharedCodeGroup || null
  });
  for (const row of mapping.factoryProfiles || []) for (const code of row.hsCodes || []) add(code, {
    scope: 'FACTORY', factoryType: row.factoryType, label: row.label,
    mappingPrecision: row.mappingPrecision, notAdditiveWithRawResources: row.notAdditiveWithRawResources === true
  });
  for (const row of mapping.foodStaples || []) for (const code of row.hsCodes || []) add(code, {
    scope: 'FOOD', productId: row.productId, label: row.label,
    mappingPrecision: row.classificationLevel || 'HS4'
  });
  for (const row of mapping.industrialInputProducts || []) for (const code of row.hsCodes || []) add(code, {
    scope: 'INDUSTRIAL_INPUT', productId: row.productId, label: row.label,
    mappingPrecision: row.mappingPrecision || 'HS4', sharedCodeGroup: row.sharedCodeGroup || null,
    nonAdditive: row.nonAdditive === true
  });
  return index;
}
function mergeObservation(target, source) {
  for (const field of ['tradeValueUsd', 'fobValueUsd', 'cifValueUsd', 'netWeightKg']) {
    if (target[field] !== null && source[field] !== null) target[field] += source[field];
    else if (source[field] !== null) target[field] = source[field];
  }
  if (target.quantityUnit === source.quantityUnit && target.quantity !== null && source.quantity !== null) target.quantity += source.quantity;
  else if (!target.quantityUnit && source.quantityUnit && source.quantity !== null) {
    target.quantity = source.quantity; target.quantityUnit = source.quantityUnit;
  } else if (target.quantityUnit !== source.quantityUnit) { target.quantity = null; target.quantityUnit = null; }
  target.sourceRows = (target.sourceRows || 1) + (source.sourceRows || 1);
}
function normalizeRows(rows, reporter, year, countryByCode, codeIndex) {
  const aggregated = new Map();
  let excludedPartnerRows = 0;
  for (const row of rows || []) {
    if (Number(row.reporterCode) !== Number(reporter.numericCode)) continue;
    const rowYear = Number(row.period || row.refYear || row.year);
    if (rowYear !== year) continue;
    const flowCode = String(row.flowCode || '').toUpperCase();
    if (flowCode !== 'M' && flowCode !== 'X') continue;
    const hsCode = cleanCode(row.cmdCode);
    const mappings = codeIndex.get(hsCode);
    if (!mappings?.length) continue;
    const partnerCodeRaw = cleanCode(row.partnerCode);
    const partnerCode = partnerCodeRaw === '0' ? '0' : String(Number(partnerCodeRaw)).padStart(3, '0');
    const partner = partnerCode === '0' ? { countryId: 'WORLD', name: 'World' } : countryByCode.get(partnerCode);
    if (!partner) { excludedPartnerRows++; continue; }
    const tradeValueUsd = numeric(row.primaryValue);
    if (tradeValueUsd === null) continue;
    const key = [year, partner.countryId, hsCode, flowCode].join('|');
    const observation = {
      year, partnerCountryId: partner.countryId, partnerName: partner.name, hsCode,
      hsDescription: row.cmdDesc || null, flow: flowCode === 'M' ? 'IMPORT' : 'EXPORT',
      tradeValueUsd, fobValueUsd: numeric(row.fobvalue), cifValueUsd: numeric(row.cifvalue),
      netWeightKg: numeric(row.netWgt), quantity: numeric(row.qty), quantityUnit: row.qtyUnitAbbr || null,
      mappings, sourceRows: 1
    };
    if (aggregated.has(key)) mergeObservation(aggregated.get(key), observation);
    else aggregated.set(key, observation);
  }
  return { observations: [...aggregated.values()], excludedPartnerRows };
}
async function fetchComtrade(reporterCode, year, codes, apiKey) {
  const params = new URLSearchParams({
    reporterCode: String(reporterCode), period: String(year),
    partnerCode: 'all', cmdCode: Array.isArray(codes) ? codes.join(',') : String(codes),
    flowCode: 'M,X', maxRecords: String(MAX_RECORDS), includeDesc: 'true'
  });
  const url = API_ROOT + '?' + params.toString();
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'Ocp-Apim-Subscription-Key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(120000)
      });
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after')) || 0;
        await sleep(Math.max(retryAfter * 1000, 1200 * (attempt + 1)));
        continue;
      }
      if (!response.ok) throw new Error('UN_COMTRADE_HTTP_' + response.status + ': ' + (await response.text()).slice(0, 700));
      const payload = await response.json();
      if (payload.error) throw new Error('UN_COMTRADE_API_ERROR: ' + payload.error);
      const rows = Array.isArray(payload.data) ? payload.data : [];
      const count = numeric(payload.count);
      if (count !== null && count > rows.length) throw new Error(
        'UN_COMTRADE_TRUNCATED_RESPONSE: received ' + rows.length + ' of ' + count + ' rows; reduce --chunk-size'
      );
      return rows;
    } catch (error) {
      lastError = error;
      if (/^UN_COMTRADE_HTTP_4|^UN_COMTRADE_API_ERROR|^UN_COMTRADE_TRUNCATED_RESPONSE/.test(String(error?.message || ''))) throw error;
      await sleep(900 * (attempt + 1));
    }
  }
  throw lastError || new Error('UN_COMTRADE_REQUEST_FAILED');
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = process.env.UN_COMTRADE_API_KEY || process.env.UN_COMTRADE_SUBSCRIPTION_KEY;
  if (!apiKey) throw new Error('Set UN_COMTRADE_API_KEY as an environment secret. The key is never written to repository files.');
  const [index, mapping] = await Promise.all([readJson(INDEX_PATH), readJson(MAPPING_PATH)]);
  if (Object.keys(index.countries || {}).length !== 197) throw new Error('Country index must contain exactly 197 playable countries.');
  if ((mapping.resourceProducts || []).length !== 41 || (mapping.factoryProfiles || []).length !== 21) throw new Error('Product crosswalk does not match the canonical 41-resource / 21-factory scope.');
  const codeIndex = buildCodeIndex(mapping);
  const allCommodityCodeIndex = new Map([['TOTAL', [{
    scope: 'NATIONAL_TOTAL', productId: 'all-commodities', label: 'All commodities',
    mappingPrecision: 'UN_COMTRADE_TOTAL'
  }]]]);
  const allCodes = [...codeIndex.keys()].sort();
  const chunks = [];
  for (let i = 0; i < allCodes.length; i += args.chunkSize) chunks.push(allCodes.slice(i, i + args.chunkSize));
  const countryByCode = new Map(Object.values(index.countries).map(row => [
    String(row.numericCode).padStart(3, '0'), { countryId: row.countryId, name: row.countryName }
  ]));
  const reporters = Object.values(index.countries).filter(row => !args.country || row.countryId === args.country);
  if (args.country && reporters.length !== 1) throw new Error('Country is not in the canonical 197-country roster: ' + args.country);

  const expectedRequests = args.years.length * (chunks.length + 1);
  let requestsUsed = 0, completedCountries = 0, pendingWork = false;
  const delayMs = Math.max(1000, Number(process.env.UN_COMTRADE_REQUEST_DELAY_MS) || 1100);
  for (const reporter of reporters) {
    const finalPath = countryFile(reporter.countryId);
    if (!args.force) {
      try {
        const existing = await readJson(finalPath);
        if (existing.countryId === reporter.countryId && existing.referencePeriod?.years?.join(',') === args.years.join(',') &&
            existing.mappingVersion === mapping.schemaVersion &&
            existing.coverage?.allCommodityRequestCount === args.years.length &&
            existing.coverage?.completedRequestCount === expectedRequests &&
            existing.coverage?.expectedRequestCount === expectedRequests) { completedCountries++; continue; }
      } catch (_) {}
    }
    let checkpoint = null;
    try { checkpoint = await readJson(checkpointFile(reporter.countryId)); } catch (_) {}
    if (checkpoint && (checkpoint.years?.join(',') !== args.years.join(',') ||
        checkpoint.mappingVersion !== mapping.schemaVersion || checkpoint.allCommodityVersion !== 1)) checkpoint = null;
    const observationMap = new Map((checkpoint?.observations || []).map(row => [
      [row.year, row.partnerCountryId, row.hsCode, row.flow].join('|'), row
    ]));
    const completedRequests = new Set(checkpoint?.completedRequests || []);
    let excludedPartnerRows = Number(checkpoint?.excludedPartnerRows) || 0;
    let reporterPaused = false;
    for (const year of args.years) {
      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        const requestKey = year + ':' + chunkIndex;
        if (completedRequests.has(requestKey)) continue;
        if (requestsUsed >= args.maxRequests) { pendingWork = true; reporterPaused = true; break; }
        const rows = await fetchComtrade(reporter.numericCode, year, chunks[chunkIndex], apiKey);
        const normalized = normalizeRows(rows, reporter, year, countryByCode, codeIndex);
        excludedPartnerRows += normalized.excludedPartnerRows;
        for (const row of normalized.observations) {
          const key = [row.year, row.partnerCountryId, row.hsCode, row.flow].join('|');
          if (observationMap.has(key)) mergeObservation(observationMap.get(key), row);
          else observationMap.set(key, row);
        }
        completedRequests.add(requestKey);
        requestsUsed++;
        await writeJson(checkpointFile(reporter.countryId), {
          countryId: reporter.countryId, years: args.years, mappingVersion: mapping.schemaVersion,
          allCommodityVersion: 1, completedRequests: [...completedRequests].sort(), expectedRequests,
          allCommodityRequestCount: [...completedRequests].filter(key => key.endsWith(':TOTAL')).length,
          excludedPartnerRows, observations: stableObservations(observationMap)
        });
        if (requestsUsed < args.maxRequests) await sleep(delayMs);
      }
      if (reporterPaused) break;

      // One TOTAL query per year returns the country's full merchandise trade with every
      // reporter partner and the World aggregate. This is intentionally separate from
      // the mapped product queries so overlapping HS crosswalks never inflate national totals.
      const totalRequestKey = year + ':TOTAL';
      if (!completedRequests.has(totalRequestKey)) {
        if (requestsUsed >= args.maxRequests) { pendingWork = true; reporterPaused = true; break; }
        const totalRows = await fetchComtrade(reporter.numericCode, year, 'TOTAL', apiKey);
        const normalizedTotal = normalizeRows(totalRows, reporter, year, countryByCode, allCommodityCodeIndex);
        excludedPartnerRows += normalizedTotal.excludedPartnerRows;
        for (const row of normalizedTotal.observations) {
          const key = [row.year, row.partnerCountryId, row.hsCode, row.flow].join('|');
          if (observationMap.has(key)) mergeObservation(observationMap.get(key), row);
          else observationMap.set(key, row);
        }
        completedRequests.add(totalRequestKey);
        requestsUsed++;
        await writeJson(checkpointFile(reporter.countryId), {
          countryId: reporter.countryId, years: args.years, mappingVersion: mapping.schemaVersion,
          allCommodityVersion: 1, completedRequests: [...completedRequests].sort(), expectedRequests,
          allCommodityRequestCount: [...completedRequests].filter(key => key.endsWith(':TOTAL')).length,
          excludedPartnerRows, observations: stableObservations(observationMap)
        });
        if (requestsUsed < args.maxRequests) await sleep(delayMs);
      }
    }
    if (reporterPaused) break;
    const observations = stableObservations(observationMap);
    const yearsObserved = [...new Set(observations.map(row => row.year))].sort();
    const worldRows = observations.filter(row => row.partnerCountryId === 'WORLD').length;
    const partnerRows = observations.filter(row => row.partnerCountryId !== 'WORLD').length;
    const importedAt = new Date().toISOString();
    const countryRecord = {
      schemaVersion: '1.0.0', mappingVersion: mapping.schemaVersion,
      countryId: reporter.countryId, countryName: reporter.countryName, iso2: reporter.iso2,
      referencePeriod: {
        years: args.years,
        averageMethod: 'Mean of reported annual values only; missing years are not filled with zero.',
        currency: 'USD',
        priceBasis: 'Reported nominal annual trade value; not inflation-adjusted.'
      },
      source: {
        provider: 'UN Comtrade', sourceUrl: 'https://comtradeapi.un.org/',
        classificationCode: 'H5', classificationLabel: 'Harmonized System 2017',
        valueField: 'primaryValue', importedAt
      },
      coverage: {
        requestedYears: args.years, observedYears: yearsObserved, requestedHsCodeCount: allCodes.length,
        completedRequestCount: completedRequests.size, expectedRequestCount,
        allCommodityRequestCount: [...completedRequests].filter(key => key.endsWith(':TOTAL')).length,
        allCommodityCoverageStatus: [...completedRequests].filter(key => key.endsWith(':TOTAL')).length === args.years.length ? 'COMPLETE' : 'INCOMPLETE',
        allCommodityObservationCount: observations.filter(row => row.hsCode === 'TOTAL').length,
        allCommodityPartnerObservationCount: observations.filter(row => row.hsCode === 'TOTAL' && row.partnerCountryId !== 'WORLD').length,
        allCommodityWorldObservationCount: observations.filter(row => row.hsCode === 'TOTAL' && row.partnerCountryId === 'WORLD').length,
        observationCount: observations.length, bilateralObservationCount: partnerRows,
        worldAggregateObservationCount: worldRows, excludedNonRosterPartnerRows: excludedPartnerRows,
        status: observations.length ? 'LOADED' : 'NO_RETURNED_ROWS'
      },
      observations
    };
    await writeJson(finalPath, countryRecord);
    try { await fs.unlink(checkpointFile(reporter.countryId)); } catch (_) {}
    index.countries[reporter.countryId].status = observations.length ? 'LOADED' : 'NO_RETURNED_ROWS';
    index.countries[reporter.countryId].recordCount = observations.length;
    index.countries[reporter.countryId].observedYears = yearsObserved;
    index.countries[reporter.countryId].allCommodityCoverageStatus = countryRecord.coverage.allCommodityCoverageStatus;
    index.countries[reporter.countryId].allCommodityRequestCount = countryRecord.coverage.allCommodityRequestCount;
    index.countries[reporter.countryId].partnerObservationCount = countryRecord.coverage.allCommodityPartnerObservationCount;
    index.countries[reporter.countryId].updatedAt = importedAt;
    await writeJson(INDEX_PATH, index);
    completedCountries++;
  }
  const loadedCountryCount = Object.values(index.countries).filter(row => row.status === 'LOADED').length;
  const recordCount = Object.values(index.countries).reduce((sum, row) => sum + (Number(row.recordCount) || 0), 0);
  index.coverage = {
    loadedCountryCount,
    noReturnedRowsCountryCount: Object.values(index.countries).filter(row => row.status === 'NO_RETURNED_ROWS').length,
    recordCount, allCommodityReadyCountryCount: Object.values(index.countries).filter(row => row.allCommodityCoverageStatus === 'COMPLETE').length,
    expectedRequestCount: Object.values(index.countries).filter(row => row.status === 'LOADED').length * expectedRequests,
    lastUpdated: new Date().toISOString(), requestedYears: args.years
  };
  await writeJson(INDEX_PATH, index);
  console.log(JSON.stringify({
    requestsUsed, completedCountriesThisRun: completedCountries, totalCountriesInRoster: 197,
    loadedCountryCount, recordCount, pendingWork,
    nextStep: pendingWork ? 'Run the workflow again to continue from saved country checkpoints.' : 'All selected reporters were processed.'
  }, null, 2));
}
main().catch(error => { console.error('[country-trade-intelligence-ingest]', error?.stack || error); process.exitCode = 1; });
