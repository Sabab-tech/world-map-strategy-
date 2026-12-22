#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_PATH = path.join(ROOT, 'country_trade_intelligence_index_v1.json');
const MAPPING_PATH = path.join(ROOT, 'country_trade_intelligence_mapping_v1.json');
const DATA_DIR = path.join(ROOT, 'data', 'country-trade-intelligence');
const CHECKPOINT_DIR = path.join(DATA_DIR, '.public-preview-checkpoints');
const API_ROOT = 'https://comtradeapi.un.org/public/v1/preview/C/A/HS';
const YEARS_DEFAULT = [2021, 2022, 2023];
const FLOWS = ['M', 'X'];
const MAX_RECORDS = 500;

function parseArgs(argv) {
  const args = { years: YEARS_DEFAULT, maxRequests: 2000, delayMs: 1100, country: null, force: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i], value = argv[i + 1];
    if (arg === '--years' && value) { args.years = value.split(',').map(Number).filter(Number.isInteger); i++; }
    else if (arg === '--max-requests' && value) { args.maxRequests = Math.max(1, Number(value) || 2000); i++; }
    else if (arg === '--delay-ms' && value) { args.delayMs = Math.max(1000, Number(value) || 1100); i++; }
    else if (arg === '--country' && value) { args.country = value.trim().toUpperCase(); i++; }
    else if (arg === '--force') args.force = true;
    else if (arg === '--help') {
      console.log('Usage: node scripts/ingest_country_bilateral_totals_public_v1.mjs [--years 2021,2022,2023] [--max-requests 2000] [--delay-ms 1100] [--country BGD] [--force]');
      process.exit(0);
    }
  }
  if (!args.years.length || args.years.some(year => year < 2000 || year > new Date().getUTCFullYear())) {
    throw new Error('Invalid --years value.');
  }
  return args;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const numeric = value => {
  if (value === null || value === undefined || value === '') return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};
const cleanCode = value => String(value ?? '').trim().replace(/\\.0+$/, '');
const normalizePartnerCode = value => {
  const raw = cleanCode(value);
  if (!raw || raw.toLowerCase() === 'all') return null;
  if (raw === '0') return '0';
  const numberValue = Number(raw);
  return Number.isFinite(numberValue) ? String(Math.trunc(numberValue)).padStart(3, '0') : null;
};
const countryFile = id => path.join(DATA_DIR, id + '.json');
const checkpointFile = id => path.join(CHECKPOINT_DIR, id + '.json');
async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value) + '\\n', 'utf8');
  await fs.rename(temp, file);
}
function stableObservations(rows) {
  return [...rows].sort((a, b) => a.year - b.year ||
    String(a.partnerCountryId).localeCompare(String(b.partnerCountryId)) ||
    String(a.flow).localeCompare(String(b.flow)));
}
function mergeObservation(target, source) {
  target.tradeValueUsd += source.tradeValueUsd;
  target.sourceRows = (target.sourceRows || 1) + (source.sourceRows || 1);
  if (target.netWeightKg !== null && source.netWeightKg !== null) target.netWeightKg += source.netWeightKg;
  else if (source.netWeightKg !== null) target.netWeightKg = source.netWeightKg;
  if (target.quantityUnit === source.quantityUnit && target.quantity !== null && source.quantity !== null) target.quantity += source.quantity;
  else if (target.quantity === null && source.quantity !== null) {
    target.quantity = source.quantity; target.quantityUnit = source.quantityUnit;
  } else if (target.quantityUnit !== source.quantityUnit) { target.quantity = null; target.quantityUnit = null; }
}
function normalizeRows(rows, reporter, year, flow, countryByCode) {
  const aggregated = new Map();
  let excludedNonRosterPartnerRows = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Number(row.reporterCode) !== Number(reporter.numericCode)) continue;
    if (Number(row.period || row.refYear || row.year) !== year) continue;
    if (String(row.flowCode || '').toUpperCase() !== flow) continue;
    if (cleanCode(row.cmdCode).toUpperCase() !== 'TOTAL') continue;
    const partnerCode = normalizePartnerCode(row.partnerCode);
    if (partnerCode === null) continue;
    const partner = partnerCode === '0'
      ? { countryId: 'WORLD', name: 'World' }
      : countryByCode.get(partnerCode);
    if (!partner) { excludedNonRosterPartnerRows++; continue; }
    const tradeValueUsd = numeric(row.primaryValue);
    if (tradeValueUsd === null || tradeValueUsd < 0) continue;
    const netWeightKg = numeric(row.netWgt);
    const quantity = numeric(row.qty);
    const key = [year, partner.countryId, flow].join('|');
    const observation = {
      year,
      partnerCountryId: partner.countryId,
      partnerName: partner.name,
      hsCode: 'TOTAL',
      hsDescription: 'All commodities',
      flow: flow === 'M' ? 'IMPORT' : 'EXPORT',
      tradeValueUsd,
      fobValueUsd: numeric(row.fobvalue),
      cifValueUsd: numeric(row.cifvalue),
      netWeightKg,
      quantity,
      quantityUnit: row.qtyUnitAbbr || null,
      mappings: [],
      sourceRows: 1
    };
    if (aggregated.has(key)) mergeObservation(aggregated.get(key), observation);
    else aggregated.set(key, observation);
  }
  return { observations: [...aggregated.values()], excludedNonRosterPartnerRows };
}
async function fetchPreview(reporterCode, year, flow) {
  const params = new URLSearchParams({
    reporterCode: String(reporterCode),
    partnerCode: 'all',
    period: String(year),
    cmdCode: 'TOTAL',
    flowCode: flow,
    maxRecords: String(MAX_RECORDS),
    includeDesc: 'true'
  });
  const url = API_ROOT + '?' + params.toString();
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get('retry-after')) || 0;
        await sleep(Math.max(retryAfter * 1000, 1500 * (attempt + 1)));
        continue;
      }
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 600);
        throw new Error('UN_COMTRADE_PREVIEW_HTTP_' + response.status + ': ' + detail);
      }
      const payload = await response.json();
      if (payload.error) throw new Error('UN_COMTRADE_PREVIEW_ERROR: ' + payload.error);
      const rows = Array.isArray(payload.data) ? payload.data : [];
      const count = numeric(payload.count);
      if (count !== null && count > rows.length) {
        throw new Error('UN_COMTRADE_PREVIEW_TRUNCATED: received ' + rows.length + ' of ' + count + ' rows for reporter ' + reporterCode + ', ' + year + ', ' + flow + '. Refusing to publish incomplete partner rankings.');
      }
      if (rows.length >= MAX_RECORDS && count === null) {
        throw new Error('UN_COMTRADE_PREVIEW_LIMIT_REACHED: row count reached the 500-record ceiling without a verifiable total.');
      }
      return rows;
    } catch (error) {
      lastError = error;
      if (/^UN_COMTRADE_PREVIEW_HTTP_4|^UN_COMTRADE_PREVIEW_ERROR|^UN_COMTRADE_PREVIEW_TRUNCATED|^UN_COMTRADE_PREVIEW_LIMIT_REACHED/.test(String(error?.message || ''))) throw error;
      await sleep(1000 * (attempt + 1));
    }
  }
  throw lastError || new Error('UN_COMTRADE_PREVIEW_REQUEST_FAILED');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [index, mapping] = await Promise.all([readJson(INDEX_PATH), readJson(MAPPING_PATH)]);
  if (Object.keys(index.countries || {}).length !== 197) throw new Error('The canonical country index must contain exactly 197 country IDs.');
  const countryByCode = new Map(Object.values(index.countries).map(row => [
    String(row.numericCode).padStart(3, '0'),
    { countryId: row.countryId, name: row.countryName }
  ]));
  const reporters = Object.values(index.countries).filter(row => !args.country || row.countryId === args.country);
  if (args.country && reporters.length !== 1) throw new Error('Country is not in the canonical 197-country roster: ' + args.country);
  const expectedPerCountry = args.years.length * FLOWS.length;
  let requestsUsed = 0, completedCountriesThisRun = 0, pendingWork = false;

  for (const reporter of reporters) {
    const finalPath = countryFile(reporter.countryId);
    if (!args.force) {
      try {
        const existing = await readJson(finalPath);
        const complete = existing.countryId === reporter.countryId &&
          existing.referencePeriod?.years?.join(',') === args.years.join(',') &&
          existing.coverage?.publicBilateralTotalsStatus === 'COMPLETE';
        if (complete) { completedCountriesThisRun++; continue; }
      } catch (_) {}
    }
    let checkpoint = null;
    try { checkpoint = await readJson(checkpointFile(reporter.countryId)); } catch (_) {}
    if (checkpoint && (checkpoint.years?.join(',') !== args.years.join(','))) checkpoint = null;
    const observations = new Map((checkpoint?.observations || []).map(row => [
      [row.year, row.partnerCountryId, row.flow].join('|'), row
    ]));
    const completedRequests = new Set(checkpoint?.completedRequests || []);
    let excludedNonRosterPartnerRows = Number(checkpoint?.excludedNonRosterPartnerRows) || 0;
    index.countries[reporter.countryId].status = 'IN_PROGRESS';
    index.countries[reporter.countryId].publicBilateralTotalsStatus = 'IN_PROGRESS';
    await writeJson(INDEX_PATH, index);
    let countryPaused = false;

    for (const year of args.years) {
      for (const flow of FLOWS) {
        const requestKey = year + ':' + flow;
        if (completedRequests.has(requestKey)) continue;
        if (requestsUsed >= args.maxRequests) { pendingWork = true; countryPaused = true; break; }
        const rows = await fetchPreview(reporter.numericCode, year, flow);
        const normalized = normalizeRows(rows, reporter, year, flow, countryByCode);
        excludedNonRosterPartnerRows += normalized.excludedNonRosterPartnerRows;
        for (const row of normalized.observations) {
          const key = [row.year, row.partnerCountryId, row.flow].join('|');
          if (observations.has(key)) mergeObservation(observations.get(key), row);
          else observations.set(key, row);
        }
        completedRequests.add(requestKey);
        requestsUsed++;
        await writeJson(checkpointFile(reporter.countryId), {
          schemaVersion: 1,
          countryId: reporter.countryId,
          years: args.years,
          completedRequests: [...completedRequests].sort(),
          expectedRequests: expectedPerCountry,
          excludedNonRosterPartnerRows,
          observations: stableObservations([...observations.values()])
        });
        if (requestsUsed < args.maxRequests) await sleep(args.delayMs);
      }
      if (countryPaused) break;
    }
    if (countryPaused) break;
    if (completedRequests.size !== expectedPerCountry) {
      pendingWork = true;
      break;
    }

    const publicObservations = stableObservations([...observations.values()]);
    const yearsObserved = [...new Set(publicObservations.map(row => row.year))].sort();
    let prior = null;
    try { prior = await readJson(finalPath); } catch (_) {}
    const detailedObservations = (Array.isArray(prior?.observations) ? prior.observations : [])
      .filter(row => String(row.hsCode || '').toUpperCase() !== 'TOTAL');
    const combined = stableObservations(detailedObservations.concat(publicObservations));
    const now = new Date().toISOString();
    const record = Object.assign({}, prior || {}, {
      schemaVersion: prior?.schemaVersion || '1.0.0',
      mappingVersion: mapping.schemaVersion,
      countryId: reporter.countryId,
      countryName: reporter.countryName,
      iso2: reporter.iso2,
      referencePeriod: {
        years: args.years,
        averageMethod: 'Mean of reported annual values only; missing years are not filled with zero.',
        currency: 'USD',
        priceBasis: 'Reported nominal annual trade value; not inflation-adjusted.'
      },
      source: Object.assign({}, prior?.source || {}, {
        provider: 'UN Comtrade',
        sourceUrl: 'https://comtradeapi.un.org/',
        bilateralTotalsApi: 'Public API preview · HS TOTAL',
        importedAt: now
      }),
      coverage: Object.assign({}, prior?.coverage || {}, {
        requestedYears: args.years,
        publicBilateralTotalsStatus: 'COMPLETE',
        publicBilateralTotalsRequestedFlows: FLOWS,
        publicBilateralTotalsCompletedRequests: completedRequests.size,
        publicBilateralTotalsExpectedRequests: expectedPerCountry,
        publicBilateralTotalsObservationCount: publicObservations.length,
        bilateralObservationCount: publicObservations.filter(row => row.partnerCountryId !== 'WORLD').length,
        worldAggregateObservationCount: publicObservations.filter(row => row.partnerCountryId === 'WORLD').length,
        excludedNonRosterPartnerRows,
        observedYears: yearsObserved,
        observationCount: combined.length,
        status: combined.length ? 'LOADED' : 'NO_RETURNED_ROWS',
        updatedAt: now
      }),
      observations: combined
    });
    await writeJson(finalPath, record);
    try { await fs.unlink(checkpointFile(reporter.countryId)); } catch (_) {}
    index.countries[reporter.countryId].status = combined.length ? 'LOADED' : 'NO_RETURNED_ROWS';
    index.countries[reporter.countryId].publicBilateralTotalsStatus = 'COMPLETE';
    index.countries[reporter.countryId].publicBilateralTotalsObservationCount = publicObservations.length;
    index.countries[reporter.countryId].recordCount = combined.length;
    index.countries[reporter.countryId].observedYears = yearsObserved;
    index.countries[reporter.countryId].updatedAt = now;
    completedCountriesThisRun++;
    await writeJson(INDEX_PATH, index);
  }

  const countryRows = Object.values(index.countries);
  index.coverage = {
    loadedCountryCount: countryRows.filter(row => row.status === 'LOADED').length,
    noReturnedRowsCountryCount: countryRows.filter(row => row.status === 'NO_RETURNED_ROWS').length,
    inProgressCountryCount: countryRows.filter(row => row.status === 'IN_PROGRESS').length,
    recordCount: countryRows.reduce((sum, row) => sum + (Number(row.recordCount) || 0), 0),
    publicBilateralTotalsCountryCount: countryRows.filter(row => row.publicBilateralTotalsStatus === 'COMPLETE').length,
    lastUpdated: new Date().toISOString(),
    requestedYears: args.years
  };
  await writeJson(INDEX_PATH, index);
  console.log(JSON.stringify({
    requestsUsed,
    completedCountriesThisRun,
    totalCountriesInRoster: 197,
    expectedRequestsPerCountry: expectedPerCountry,
    loadedCountryCount: index.coverage.loadedCountryCount,
    publicBilateralTotalsCountryCount: index.coverage.publicBilateralTotalsCountryCount,
    recordCount: index.coverage.recordCount,
    pendingWork,
    nextStep: pendingWork ? 'Run the workflow again; completed reporters and per-country checkpoints are preserved.' : 'All selected reporters have public bilateral totals.'
  }, null, 2));
}

main().catch(error => {
  console.error('[country-bilateral-totals-public-ingest]', error?.stack || error);
  process.exitCode = 1;
});
