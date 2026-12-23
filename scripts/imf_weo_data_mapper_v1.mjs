/**
 * IMF World Economic Outlook DataMapper adapter.
 *
 * The DataMapper time-series API omits the country-specific "latest actual
 * year" flag from the full WEO download. OMEGA therefore keeps these fallback
 * values explicitly labelled as ESTIMATED evidence.
 */
export const IMF_WEO_VINTAGE = 'OCTOBER_2026';
export const IMF_WEO_REFERENCE_YEAR = 2025;
export const IMF_WEO_MIN_YEAR = 2020;
export const IMF_WEO_API_BASE = 'https://www.imf.org/external/datamapper/api/v1';

export const IMF_WEO_SERIES = Object.freeze({
  inflationPct: { code: 'PCPIPCH', label: 'Inflation, average consumer prices, annual percent change' },
  unemploymentRatePct: { code: 'LUR', label: 'Unemployment rate, percent of labour force' },
  grossCapitalFormationPctGdp: { code: 'NID_NGDP', label: 'Investment / gross capital formation, percent of GDP' },
  publicDebtToGdpPct: { code: 'GGXWDG_NGDP', label: 'General government gross debt, percent of GDP' },
  budgetBalancePctGdp: { code: 'GGXCNL_NGDP', label: 'General government net lending/borrowing, percent of GDP' },
  governmentRevenuePctGdp: { code: 'GGR_NGDP', label: 'General government revenue, percent of GDP' }
});

const finite = value => {
  if (value === null || value === undefined || value === '' || String(value).toLowerCase() === 'n/a') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// IMF DataMapper also exposes several non-country regional/world aggregates.
const NON_COUNTRY_AGGREGATE_IDS = new Set(['EUU', 'WEOWORLD', 'OEMDC', 'ADVEC']);

export function parseImfWEODataMapperSeries(payload, indicatorCode, {
  minYear = IMF_WEO_MIN_YEAR,
  maxYear = IMF_WEO_REFERENCE_YEAR
} = {}) {
  const series = payload?.values?.[indicatorCode];
  const result = new Map();
  if (!series || typeof series !== 'object' || Array.isArray(series)) return result;

  for (const [rawIso3, yearValues] of Object.entries(series)) {
    const iso3 = String(rawIso3 || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{3}$/.test(iso3) || NON_COUNTRY_AGGREGATE_IDS.has(iso3) ||
        !yearValues || typeof yearValues !== 'object' || Array.isArray(yearValues)) continue;
    const observations = Object.entries(yearValues)
      .map(([yearText, rawValue]) => ({ year: Number(yearText), value: finite(rawValue) }))
      .filter(item => Number.isInteger(item.year) && item.year >= minYear && item.year <= maxYear && item.value !== null)
      .sort((a, b) => b.year - a.year);
    if (observations.length) result.set(iso3, observations[0]);
  }
  return result;
}

export async function fetchImfWEODataMapper({
  fetchImpl = globalThis.fetch,
  minYear = IMF_WEO_MIN_YEAR,
  maxYear = IMF_WEO_REFERENCE_YEAR,
  timeoutMs = 30000
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('IMF_WEO_FETCH_UNAVAILABLE');
  const periods = Array.from({ length: maxYear - minYear + 1 }, (_, index) => minYear + index).join(',');
  const sourceId = 'IMF_WEO_DATAMAPPER_OCT_2026';
  const sourceName = 'International Monetary Fund, World Economic Outlook (October 2026), DataMapper API';
  const sourceBaseUrl = 'https://www.imf.org/external/datamapper/datasets/WEO';
  const errors = [];
  const byCountry = new Map();
  const fetchedSeries = {};

  const results = await Promise.all(Object.entries(IMF_WEO_SERIES).map(async ([metricKey, definition]) => {
    const sourceUrl = IMF_WEO_API_BASE + '/' + definition.code + '?periods=' + periods;
    try {
      const response = await fetchImpl(sourceUrl, {
        headers: { 'Accept': 'application/json', 'User-Agent': 'OMEGA-Country-Macro-Registry/1.0' },
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(timeoutMs) : undefined
      });
      if (!response?.ok) throw new Error('HTTP_' + (response?.status ?? 'UNKNOWN'));
      const payload = await response.json();
      const parsed = parseImfWEODataMapperSeries(payload, definition.code, { minYear, maxYear });
      return { metricKey, definition, sourceUrl, parsed, error: null };
    } catch (error) {
      return { metricKey, definition, sourceUrl, parsed: new Map(), error: String(error) };
    }
  }));

  for (const result of results) {
    fetchedSeries[result.definition.code] = {
      metricKey: result.metricKey,
      label: result.definition.label,
      countryCount: result.parsed.size,
      requestError: result.error
    };
    if (result.error) {
      errors.push({ indicator: result.definition.code, metricKey: result.metricKey, error: result.error });
      continue;
    }
    for (const [iso3, observation] of result.parsed) {
      if (!byCountry.has(iso3)) byCountry.set(iso3, {});
      byCountry.get(iso3)[result.metricKey] = {
        ...observation,
        metricKey: result.metricKey,
        indicatorCode: result.definition.code,
        sourceId,
        sourceName,
        sourceUrl: result.sourceUrl,
        status: 'IMF_WEO_DATAMAPPER_VALUE',
        note: 'IMF WEO DataMapper value. The API omits the country-specific latest-actual-year flag from the full WEO download; OMEGA conservatively classifies this fallback as ESTIMATED and does not treat it as observed evidence.'
      };
    }
  }

  return {
    byCountry, errors, fetchedSeries,
    loaded: results.some(result => !result.error),
    sourceId, sourceName, sourceBaseUrl,
    vintage: IMF_WEO_VINTAGE, minYear, maxYear,
    estimateFlagAvailable: false
  };
}
