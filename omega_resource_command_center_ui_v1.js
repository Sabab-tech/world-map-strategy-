/* OMEGA Resource Command Center UI v1.2.0
 * Binds all fifteen Resource Ministry cards to scoped live-data panels.
 * Actions report authoritative runtime outcomes; unavailable systems never report success.
 */
(function (g) {
  'use strict';
  const VERSION = '1.6.0';
  const PANELS = [
    { id: 'matrix', num: '01', title: 'Unit standards & metrology' },
    { id: 'production-line', num: '00', title: 'Integrated Production Line' },
    { id: 'ontology', num: '02', title: 'Commodity ontology' },
    { id: 'reserves', num: '03', title: 'Reserves & in-situ ledger' },
    { id: 'deposits', num: '04', title: 'Deposit registry' },
    { id: 'extraction', num: '05', title: 'Extraction & depletion' },
    { id: 'processing', num: '06', title: 'Processing & smelting' },
    { id: 'inventory', num: '07', title: 'Strategic reserve inventory' },
    { id: 'logistics', num: '08', title: 'Transport corridors' },
    { id: 'industrial', num: '09', title: 'Industrial value chain' },
    { id: 'trade', num: '10', title: 'Supply contracts & tariffs' },
    { id: 'value', num: '11', title: 'Resource rent & sovereign wealth' },
    { id: 'cascade', num: '12', title: 'Cascade disruption sandbox' },
    { id: 'cognitive', num: '13', title: 'Cognitive decision gate' },
    { id: 'power', num: '14', title: 'Power systems & energy projects' },
    { id: 'environment', num: '15', title: 'Circular industry & environmental controls' }
  ];
  const ALIASES = { profile: 'cognitive', inventory: 'inventory', deposits: 'deposits', matrix: 'matrix' };
  let countryId = null;
  let activePanel = 'matrix';
  let lastOutcome = '';
  let lastCascade = null;
  let selectedReserveResourceId = '';
  let selectedReserveCountryId = '';
  let selectedMarketLane = 'RAW_RESOURCE';
  let selectedMarketView = 'intentions';
  let selectedMarketIntentDraft = null;
  let selectedMarketIntentCountryFilter = '';
  let selectedMarketIntentResourceFilter = '';
  let selectedMarketIntentDirectionFilter = '';
  const marketCountryMetaCache = Object.create(null);
  let selectedMarketProductId = '';
  let selectedMarketProductRole = 'PRIMARY_OUTPUT';
  let selectedMarketSearch = '';
  let selectedMarketSort = 'NAME';
  let marketCatalogCache = null;
  let marketCatalogCacheMarket = null;
  let marketCatalogCacheBooks = null;
  let marketCatalogCacheResources = null;
  let marketCatalogCacheIndustrial = null;
  let marketCountryIndexDataset = null;
  let marketCountryIndexCache = null;
  let marketProductIconRenderSequence = 0;
  const marketProductIconMarkupCache = new Map();
  let selectedFleetSiteId = '';
  let fleetPreviewCache = Object.create(null);
  let fleetPreviewPending = Object.create(null);

  function state() { return (g.Game && g.Game.state) || g.gameState || {}; }
  function engine() { return g.ResourceMinistryEngine || null; }
  function text(value) { return value == null || value === '' ? 'Unavailable' : String(value); }
  function esc(value) {
    return text(value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }
  function number(value, unit) {
    if (value === null || value === undefined || value === '') return 'Unavailable';
    if (typeof value === 'object') return shortJson(value);
    const n = Number(value);
    if (!Number.isFinite(n)) return esc(value);
    const format=g.OmegaNumberFormat;
    const output=format&&typeof format.compact==='function'?format.compact(n):n.toLocaleString();
    return output + (unit || '');
  }
  function formatDuration(daysValue) {
    const days = Math.max(0, Math.ceil(Number(daysValue) || 0));
    if (days < 30) return days + (days === 1 ? ' day' : ' days');
    const start = new Date(Date.UTC(2000, 0, 1));
    const end = new Date(start.getTime());
    end.setUTCDate(end.getUTCDate() + days);
    let months = 0;
    while (months < 240) {
      const candidate = new Date(Date.UTC(2000, months + 1, 1));
      const last = new Date(Date.UTC(candidate.getUTCFullYear(), candidate.getUTCMonth() + 1, 0)).getUTCDate();
      candidate.setUTCDate(Math.min(1, last));
      if (candidate.getTime() > end.getTime()) break;
      months += 1;
    }
    const anchor = new Date(Date.UTC(2000, months, 1));
    const remainder = Math.max(0, Math.round((end.getTime() - anchor.getTime()) / 86400000));
    return months + (months === 1 ? ' month' : ' months') + (remainder ? ' ' + remainder + (remainder === 1 ? ' day' : ' days') : '') + ' (' + days + ' days)';
  }
  function displayGameDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return value == null || value === '' ? 'Not recorded' : String(value);
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return new Intl.DateTimeFormat('en-GB', {day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(date);
  }
  function shortJson(value) {
    try { return esc(JSON.stringify(value)); } catch (_) { return 'Unavailable'; }
  }
  function normalizeFactoryType(value, catalog) {
    const data = catalog || g.OmegaResourceIndustrialCatalogData || (g.Omega && g.Omega.ResourceIndustrialCatalogData) || {};
    const aliases = data.factoryTypeAliases || {};
    let key = String(value || '').trim().toUpperCase();
    const seen = Object.create(null);
    while (aliases[key] && !seen[key]) { seen[key] = true; key = String(aliases[key]).trim().toUpperCase(); }
    return key;
  }
  function normaliseCountry(raw) {
    const candidate = String(raw || '').trim();
    if (!candidate) return 'BGD';
    try {
      const e = engine();
      if (e && typeof e.normalizeCountryCode === 'function') {
        const code = e.normalizeCountryCode(candidate);
        if (code) return String(code).trim().toUpperCase();
      }
    } catch (_) {}
    try {
      const resolved = (g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge);
      const hit = resolved && resolved.resolveCountry && resolved.resolveCountry(candidate);
      if (hit && hit.id) return String(hit.id).trim().toUpperCase();
    } catch (_) {}
    return candidate.toUpperCase().replace(/[\s-]+/g, '_');
  }
  function activeCountry(raw) {
    return normaliseCountry(raw || countryId ||
      (g.CountryIOS && g.CountryIOS.activeCountry) ||
      (g.OmegaCabinetUI && g.OmegaCabinetUI.activeCountry) ||
      (g.Game && g.Game.currentActiveCountry) || state().playerCountryId || 'BGD');
  }
  function identityOfRow(row) {
    if (!row || typeof row !== 'object') return 'VALUE:' + String(row);
    for (const key of ['requestId','eventId','batchId','shipmentId','projectId','reservationId','siteId',
      'canonicalSiteId','siteReferenceKey','mineId','occurrenceKey','commandId','correlationId','routeId','id']) {
      if (row[key] !== undefined && row[key] !== null && row[key] !== '') return key + ':' + String(row[key]);
    }
    try { return 'JSON:' + JSON.stringify(row); } catch (_) { return 'OBJECT:' + String(row); }
  }
  function mergeDataValues(base, incoming) {
    if (incoming === undefined || incoming === null || incoming === '') return base;
    if (Array.isArray(base) && Array.isArray(incoming)) {
      const out = [], index = new Map();
      const add = row => {
        const key = identityOfRow(row);
        if (index.has(key)) out[index.get(key)] = mergeDataValues(out[index.get(key)], row);
        else { index.set(key, out.length); out.push(row); }
      };
      base.forEach(add); incoming.forEach(add); return out;
    }
    if (base && incoming && typeof base === 'object' && typeof incoming === 'object' &&
        !Array.isArray(base) && !Array.isArray(incoming)) {
      const out = Object.assign({}, base);
      Object.keys(incoming).forEach(key => {
        if (key === '__proto__' || key === 'constructor') return;
        out[key] = Object.prototype.hasOwnProperty.call(out,key) ? mergeDataValues(out[key],incoming[key]) : incoming[key];
      });
      return out;
    }
    return incoming;
  }
  function countryBucket(domain, country) {
    const group = state()[domain], canonical = activeCountry(country);
    if (!group || typeof group !== 'object' || Array.isArray(group)) return {};
    const keys = Object.keys(group).filter(key =>
      key && !['SCHEMAVERSION','VERSION','METADATA','DEFAULTS','GLOBAL','SHARED'].includes(String(key).trim().toUpperCase()) &&
      normaliseCountry(key) === canonical && group[key] && typeof group[key] === 'object' && !Array.isArray(group[key]));
    // Keep old display-name buckets as fallback data, while canonical-key values win conflicts.
    keys.sort((a,b) => Number(String(a).trim().toUpperCase() === canonical) - Number(String(b).trim().toUpperCase() === canonical));
    return keys.reduce((out,key) => mergeDataValues(out,group[key]),{});
  }
  function bucket(domain, country) { return countryBucket(domain,country); }
  function resourceBucket(country) {
    return mergeDataValues(countryBucket('resources',country),countryBucket('resource',country));
  }
  function aiCountrySnapshot(country) {
    const s = state() || {};
    const code = activeCountry(country);
    function countryState(domain) {
      const root = s[domain];
      if (!root || typeof root !== 'object') return {};
      const key = Object.keys(root).find(function (name) { return String(name).trim().toUpperCase() === code; });
      return key ? (root[key] || {}) : {};
    }
    const primaryResourceState = countryState('resource');
    const r = Object.keys(primaryResourceState).length ? primaryResourceState : countryState('resources');
    const fin = countryState('finance');
    const eco = countryState('economy');
    const impact = r.environmentalImpact && typeof r.environmentalImpact === 'object' ? r.environmentalImpact : {};
    const bySite = impact.bySite && typeof impact.bySite === 'object' ? impact.bySite : {};
    const boundedSites = {};
    Object.keys(bySite).slice(-40).forEach(function (siteId) {
      const site = bySite[siteId] || {};
      boundedSites[siteId] = {
        siteId: site.siteId || siteId,
        landIndex: site.landIndex,
        waterIndex: site.waterIndex,
        wasteIndex: site.wasteIndex
      };
    });
    return {
      simulation: { turn: s.simulation && s.simulation.turn != null ? s.simulation.turn : (s.turn != null ? s.turn : s.simulationTurn) },
      finance: { [code]: { available: fin.available, cash: fin.cash, reserves: fin.reserves, currencyCode: fin.currencyCode } },
      economy: { [code]: { currencyCode: eco.currencyCode || eco.currency_code } },
      resource: { [code]: {
        inventory: r.inventory || {},
        reserves: r.reserves || {},
        production: r.production || {},
        carbonQuota: r.carbonQuota || null,
        carbonEmissionsLedger: (Array.isArray(r.carbonEmissionsLedger) ? r.carbonEmissionsLedger : []).slice(-50),
        carbonQuotaEnforcementLedger: (Array.isArray(r.carbonQuotaEnforcementLedger) ? r.carbonQuotaEnforcementLedger : []).slice(-12),
        environmentalImpact: { revision: impact.revision, bySite: boundedSites },
        powerProjects: (Array.isArray(r.powerProjects) ? r.powerProjects : []).slice(-12),
        powerAssets: (Array.isArray(r.powerAssets) ? r.powerAssets : []).slice(-12),
        environmentalLedger: (Array.isArray(r.environmentalLedger) ? r.environmentalLedger : []).slice(-12)
      } }
    };
  }
  function engineSummary(country) {
    try {
      const e = engine();
      if (e && typeof e.getAuthoritativeResourceSummary === 'function') return e.getAuthoritativeResourceSummary(country);
      if (e && typeof e.getSummary === 'function') return e.getSummary(country);
    } catch (_) {}
    return { resourcesList: [], globalMetrics: {}, briefing: 'Authoritative resource summary is unavailable.' };
  }
  function resources(country) {
    const rows = engineSummary(country).resourcesList;
    return Array.isArray(rows) ? rows : [];
  }
  function resourceTypes() {
    const e = engine();
    return e && Array.isArray(e.resourceTypes) ? e.resourceTypes : [];
  }
  const UNIT_DEFINITIONS = Object.freeze({
    kg: { label: 'Kilogram (kg)', dimension: 'MASS', factor: 1, base: 'kg' },
    metric_tonne: { label: 'Metric tonne (t)', dimension: 'MASS', factor: 1000, base: 'kg' },
    lb: { label: 'Pound (lb)', dimension: 'MASS', factor: 0.45359237, base: 'kg' },
    litre: { label: 'Litre (L)', dimension: 'VOLUME', factor: 1, base: 'L' },
    bbl: { label: 'Oil barrel (bbl)', dimension: 'VOLUME', factor: 158.987294928, base: 'L' },
    cubic_metre: { label: 'Cubic metre (m³)', dimension: 'VOLUME', factor: 1000, base: 'L' },
    gj: { label: 'Gigajoule (GJ)', dimension: 'ENERGY', factor: 1, base: 'GJ' },
    mmbtu: { label: 'Million Btu (MMBtu)', dimension: 'ENERGY', factor: 1.05505585262, base: 'GJ' },
    kwh: { label: 'Kilowatt-hour (kWh)', dimension: 'ENERGY', factor: 0.0036, base: 'GJ' }
  });
  function convertUnits(value, fromUnit, toUnit) {
    if (value === null || value === undefined || String(value).trim() === '') return { status: 'BLOCKED', reason: 'QUANTITY_REQUIRED' };
    const amount = Number(value), from = UNIT_DEFINITIONS[String(fromUnit || '')], to = UNIT_DEFINITIONS[String(toUnit || '')];
    if (!Number.isFinite(amount)) return { status: 'BLOCKED', reason: 'FINITE_QUANTITY_REQUIRED' };
    if (!from || !to) return { status: 'BLOCKED', reason: 'UNKNOWN_UNIT' };
    if (from.dimension !== to.dimension) return { status: 'BLOCKED', reason: 'UNIT_DIMENSION_MISMATCH', fromDimension: from.dimension, toDimension: to.dimension };
    const converted = amount * from.factor / to.factor;
    if (!Number.isFinite(converted)) return { status: 'BLOCKED', reason: 'CONVERSION_RESULT_NOT_FINITE' };
    return { status: 'APPLIED', value: Number(converted.toPrecision(12)), unit: toUnit, label: to.label, dimension: to.dimension, baseUnit: from.base, source: 'FIXED_CANONICAL_UNIT_DEFINITIONS' };
  }
  function deposits() {
    const e = engine();
    return e && Array.isArray(e.deposits) ? e.deposits : [];
  }
  // The selector roster is immutable for the current session. Rendering a panel
  // after Apply must not enumerate every country's state buckets and registry again.
  let countryListCache = null;
  function countryList() {
    if (countryListCache) {
      const selected = activeCountry();
      if (selected && !countryListCache.includes(selected))
        countryListCache = countryListCache.concat(selected).sort();
      return countryListCache;
    }
    const out = new Set([activeCountry()]);
    ['resource', 'resources', 'economy', 'finance', 'trade', 'foreign', 'population'].forEach(function (domain) {
      const group = state()[domain];
      if (group && typeof group === 'object') Object.keys(group).forEach(function (key) {
        if (/^[A-Za-z0-9_-]{2,20}$/.test(key)) out.add(normaliseCountry(key));
      });
    });
    try {
      const registry = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge;
      const rows = registry && registry.list && (registry.list('COUNTRY') || registry.list());
      if (Array.isArray(rows)) rows.forEach(function (row) {
        const id = typeof row === 'string' ? row :
          (row.iso3 || row.iso3Code || row.countryCode || row.countryId || row.id || row.code);
        if (id) out.add(normaliseCountry(id));
      });
    } catch (_) {}
    countryListCache = Array.from(out).filter(Boolean).sort();
    return countryListCache;
  }
  function resourceName(id) {
    const row = resourceTypes().find(function (x) { return String(x.id) === String(id); });
    return row ? (row.name || id) : String(id || 'Resource');
  }
  function viewTitle(id) {
    return (PANELS.find(function (p) { return p.id === id; }) || PANELS[0]).title;
  }
  function card(title, meta, body, actions) {
    return '<article class="omega-rescc-card" data-search-item>' +
      '<div class="omega-rescc-cardhead"><strong>' + esc(title) + '</strong>' +
      (meta ? '<span class="omega-rescc-pill">' + esc(meta) + '</span>' : '') + '</div>' +
      '<div class="omega-rescc-cardbody">' + (body || '') + '</div>' +
      (actions ? '<div class="omega-rescc-actions">' + actions + '</div>' : '') +
      '</article>';
  }
  function actionButton(action, label, attrs, disabled) {
    let extra = '';
    Object.keys(attrs || {}).forEach(function (key) {
      if (attrs[key] !== null && attrs[key] !== undefined) extra += ' data-' + key + '="' + esc(attrs[key]) + '"';
    });
    return '<button type="button" class="omega-rescc-button" data-action="' + esc(action) + '"' + extra +
      (disabled ? ' disabled' : '') + '>' + esc(label) + '</button>';
  }
  function kv(label, value, unit) {
    return '<div class="omega-rescc-kv"><span>' + esc(label) + '</span><strong>' + number(value, unit) + '</strong></div>';
  }
  function empty(message) {
    return '<div class="omega-rescc-empty">' + esc(message) + '</div>';
  }
  function rowsList(list, titleFn, bodyFn, emptyMessage) {
    if (!Array.isArray(list) || !list.length) return empty(emptyMessage || 'No matching live records are available.');
    return list.map(function (row) {
      return card(titleFn(row), row.status || row.operationalStatus || '', bodyFn(row), '');
    }).join('');
  }
  // Raw runtime objects are for diagnostics/API consumers, not the player-facing screen.
  function diagnosticCard() { return ''; }
  function statusRows(list) {
    if (!Array.isArray(list) || !list.length) return empty('No requests or events have been recorded for this country.');
    return list.slice(-80).reverse().map(function (row) {
      const body = '<div class="omega-rescc-kv"><span>ID</span><strong>' + esc(row.requestId || row.eventId || row.batchId || row.shipmentId || row.projectId || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Resource / stage</span><strong>' + esc(row.resourceId || row.stage || row.type || row.projectType || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Turn</span><strong>' + esc(row.requestedTurn ?? row.createdTurn ?? row.simulationTurn ?? row.turn ?? '—') + '</strong></div>' +
        (row.reason || row.blockReason ? '<div class="omega-rescc-warning">' + esc(row.reason || row.blockReason) + '</div>' : '');
      return card(row.title || row.name || row.status || row.projectType || row.eventType || 'Runtime record', row.status || 'RECORDED', body, '');
    }).join('');
  }
  function matchingAssets(country, resourceId) {
    const network = g.Omega && g.Omega.ResourceIndustrialNetwork;
    if (network && typeof network.candidateFactories === 'function' && resourceId) {
      try {
        const candidates = network.candidateFactories(country, resourceId);
        if (Array.isArray(candidates)) return candidates.map(function (row) { return row && row.asset; }).filter(Boolean);
      } catch (_) {}
    }
    const econ = bucket('economy', country);
    const r = resourceBucket(country);
    const assets = Array.isArray(econ.productionAssets) ? econ.productionAssets :
      (Array.isArray(r.productionAssets) ? r.productionAssets : []);
    const wanted = String(resourceId || '').toLowerCase().replace(/[\s-]+/g, '_');
    return assets.filter(function (asset) {
      const values = [asset.resourceId, asset.resource, asset.inputResourceId, asset.outputResourceId]
        .concat(Object.keys(asset.inputCoefficients || {}), Object.keys(asset.outputProfile || {}))
        .filter(Boolean).map(function (x) { return String(x).toLowerCase().replace(/[\s-]+/g, '_'); });
      return !wanted || values.indexOf(wanted) >= 0;
    });
  }
  function allFactories(country) {
    const econ = bucket('economy', country);
    const r = resourceBucket(country);
    const rows = Array.isArray(econ.productionAssets) ? econ.productionAssets :
      (Array.isArray(r.productionAssets) ? r.productionAssets : []);
    return rows.filter(function (x) { return x && (x.id || x.assetId || x.factoryId || x.projectId); });
  }
  function authority(row, field) {
    const value = row && (row[field + 'Authority'] || row[field + 'State'] ||
      (row.provenance && row.provenance[field + 'Authority']));
    return value || 'NOT_RECORDED';
  }
  function panelMatrix(country) {
    const summary = engineSummary(country);
    const rows = resources(country);
    const metrics = summary.globalMetrics || {};
    const unitOptions = Object.keys(UNIT_DEFINITIONS).map(function (id) {
      const unit = UNIT_DEFINITIONS[id];
      return '<option value="' + esc(id) + '">' + esc(unit.label) + '</option>';
    }).join('');
    const metrology = '<form class="omega-rescc-form" data-search-item data-form="metrology"><h3>Canonical unit conversion</h3>' +
      '<div class="omega-rescc-formgrid">' +
      '<label>Quantity<input name="value" type="number" step="any" required placeholder="Enter quantity"></label>' +
      '<label>From unit<select name="fromUnit" required>' + unitOptions + '</select></label>' +
      '<label>To unit<select name="toUnit" required>' + unitOptions + '</select></label></div>' +
      '<p class="omega-rescc-note">Only conversions within the same physical dimension are allowed. Volume, mass and energy are never converted across dimensions.</p>' +
      '<button class="omega-rescc-button" type="submit">Convert quantity</button></form>';
    const top = metrology + '<div class="omega-rescc-metrics">' +
      '<div><span>Autonomy index</span><strong>' + number(metrics.autonomyIndex, '%') + '</strong></div>' +

      '<div><span>Runtime source</span><strong>' + esc(summary.version || 'Unavailable') + '</strong></div></div>' +
      '<p class="omega-rescc-note">' + esc(summary.briefing || 'Missing values remain unavailable; no synthetic values are shown.') + '</p>';
    const content = rows.map(function (r) {
      return card(r.name || r.id, r.id + ' · ' + (r.unit || 'unit not specified'),
        '<div class="omega-rescc-grid2">' + kv('Production/day', r.dailyProduction) +
        kv('Demand/day', r.dailyConsumption) + kv('Net balance', r.netBalance) +
        kv('Current Stock', r.inventory) + kv('Reserve', r.reserve) + '</div>' +
        '<div class="omega-rescc-muted">Production authority: ' + esc(r.productionAuthority || 'NOT_RECORDED') +
        ' · Reserve authority: ' + esc(r.reserveAuthority || 'NOT_RECORDED') + '</div>',
        actionButton('survey', 'Request survey', { 'resource-id': r.id }) +
        actionButton('expansion', 'Request capacity review', { 'resource-id': r.id }) +
        actionButton('reserve', 'Request SPR transfer', { 'resource-id': r.id }) +
        actionButton('focus-map', 'Focus map', { 'resource-id': r.id }));
    }).join('');
    return top + (content || empty('No authoritative commodity rows are available for this country.'));
  }
  function panelOntology(country) {
    const types = resourceTypes();
    if (!types.length) return empty('Commodity ontology catalog is not loaded.');
    return '<p class="omega-rescc-note">Canonical resource identifiers, units and process chains exposed by the installed catalog. Unset chemistry or grade fields are not inferred.</p>' +
      types.map(function (r) {
        return card(r.name || r.id, r.id + ' · ' + (r.unit || 'unit not specified'),
          '<div class="omega-rescc-grid2">' + kv('Category', r.category) + kv('Unit', r.unit) +
          kv('Base price evidence', r.basePrice) + kv('Chemical formula', r.chemicalFormula || r.formula) + '</div>' +
          '<div class="omega-rescc-kv"><span>Process chain</span><strong>' +
          esc(Array.isArray(r.processChain) ? r.processChain.join(' → ') : (r.processChain || 'Not recorded')) + '</strong></div>',
          actionButton('focus-map', 'Locate deposits', { 'resource-id': r.id }));
      }).join('');
  }
  function resourceToken(value) {
    return String(value || '').trim().toLowerCase().replace(/^res_type:/, '').replace(/[\s-]+/g, '_');
  }
  function positiveLedgerQuantity(value) {
    const quantity = ledgerQuantity(value);
    if (quantity === null || quantity === undefined || quantity === '') return false;
    const numeric = typeof quantity === 'number' ? quantity : Number(String(quantity).replace(/,/g, ''));
    return Number.isFinite(numeric) && numeric > 0;
  }
  function siteResourceId(site) {
    const source = site && site.sourceSiteRecord && typeof site.sourceSiteRecord === 'object' ? site.sourceSiteRecord : {};
    const identity = site && site.identity && typeof site.identity === 'object' ? site.identity : {};
    const real = site && site.real && typeof site.real === 'object' ? site.real : {};
    return site && (site.resourceId || site.resId || site.resourceTypeId || site.commodityId || real.resourceId ||
      identity.resourceTypeId || identity.resourceId || source.resourceId || source.resId || source.resourceTypeId) || '';
  }
  function depositResourceId(deposit) {
    return deposit && (deposit.resourceId || deposit.resId || deposit.resourceTypeId || deposit.resource || deposit.commodityId) || '';
  }
  function ledgerResourceHasCountryEvidence(country, type, row, sites, localDeposits) {
    const runtime = resourceBucket(country);
    const id = type && type.id || row && row.id || '';
    const quantities = [
      row && row.endowment, resourceMapValue(runtime.endowment, id),
      row && row.reserve, resourceMapValue(runtime.reserves, id),
      row && row.inventory, resourceMapValue(runtime.inventory, id),
      row && row.dailyProduction, resourceMapValue(runtime.production, id)
    ];
    if (quantities.some(positiveLedgerQuantity)) return true;
    const wanted = resourceToken(id);
    return (Array.isArray(sites) ? sites : []).some(function (site) {
      return resourceToken(siteResourceId(site)) === wanted;
    }) || (Array.isArray(localDeposits) ? localDeposits : []).some(function (deposit) {
      return resourceToken(depositResourceId(deposit)) === wanted;
    });
  }
  function ledgerResourceOptions(rows, country) {
    const out = [], positions = new Map(), selectedCountry = activeCountry(country);
    const sites = siteRows(selectedCountry);
    const localDeposits = deposits().filter(function (deposit) {
      const id = deposit && (deposit.countryCode || deposit.countryId || deposit.country || deposit.countryName || deposit.sovereignCountryId);
      return id && normaliseCountry(id) === selectedCountry;
    });
    function add(row) {
      if (!row || typeof row !== 'object') return;
      const id = row.id || row.resourceId || row.resId || row.resourceTypeId || row.resource || '';
      const key = resourceToken(id);
      if (!key) return;
      const catalogue = resourceTypes().find(function (type) { return resourceToken(type.id) === key; }) || {};
      const normalized = Object.assign({}, catalogue, row, { id: String(id) });
      const pos = positions.get(key);
      if (pos === undefined) {
        positions.set(key, out.length);
        out.push(normalized);
      } else {
        const previous = out[pos];
        const merged = Object.assign({}, previous, normalized);
        ['name', 'bnName', 'icon', 'color', 'unit', 'category'].forEach(function (field) {
          if (!merged[field]) merged[field] = previous[field];
        });
        out[pos] = merged;
      }
    }
    // Start with this country's authoritative rows, not the global commodity catalogue.
    (Array.isArray(rows) ? rows : []).forEach(add);
    // Country-bound mine/site and deposit evidence can establish a resource even before
    // its quantity has been surveyed or a runtime reserve has been initialized.
    sites.forEach(function (site) {
      const id = siteResourceId(site);
      if (!id) return;
      add({ id: id, name: site.resourceName || site.commodityName || resourceName(id), unit: site.unit || '' });
    });
    localDeposits.forEach(function (deposit) {
      const id = depositResourceId(deposit);
      if (!id) return;
      add({ id: id, name: deposit.resourceName || deposit.commodityName || resourceName(id), unit: deposit.unit || '' });
    });
    return out.filter(function (type) {
      const row = (Array.isArray(rows) ? rows : []).find(function (candidate) {
        return candidate && resourceToken(candidate.id) === resourceToken(type.id);
      });
      return ledgerResourceHasCountryEvidence(selectedCountry, type, row, sites, localDeposits);
    });
  }
  function resourceMapValue(map, resourceId) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return undefined;
    if (Object.prototype.hasOwnProperty.call(map, resourceId)) return map[resourceId];
    const wanted = resourceToken(resourceId);
    const key = Object.keys(map).find(function (candidate) { return resourceToken(candidate) === wanted; });
    return key === undefined ? undefined : map[key];
  }
  function ledgerQuantity(value) {
    if (value && typeof value === 'object') {
      for (const key of ['quantity', 'value', 'amount', 'total', 'balance', 'remainingQuantity', 'reserveQuantity']) {
        if (value[key] !== null && value[key] !== undefined && value[key] !== '') return value[key];
      }
      return null;
    }
    return value === '' || value === undefined ? null : value;
  }
  function hasLedgerValue(value) {
    return value !== null && value !== undefined && value !== '';
  }
  function ledgerField(rowValue, map, resourceId) {
    const fromRow = ledgerQuantity(rowValue);
    if (hasLedgerValue(fromRow)) return fromRow;
    return ledgerQuantity(resourceMapValue(map, resourceId));
  }
  function resourceLedgerData(country, type, row) {
    const runtime = resourceBucket(country);
    const id = type && type.id || row && row.id || '';
    const data = {
      endowment: ledgerField(row && row.endowment, runtime.endowment, id),
      reserve: ledgerField(row && row.reserve, runtime.reserves, id),
      inventory: ledgerField(row && row.inventory, runtime.inventory, id),
      warehouseAvailable: ledgerQuantity(resourceMapValue(runtime.warehouse && runtime.warehouse.availableByResource, id)),
      dailyProduction: ledgerField(row && row.dailyProduction, runtime.production, id),
      dailyConsumption: ledgerField(row && row.dailyConsumption, runtime.consumption, id),
      netBalance: ledgerQuantity(row && row.netBalance),
      stockDays: ledgerQuantity(row && row.stockDays)
    };
    data.present = Object.keys(data).some(function (key) {
      return key !== 'present' && hasLedgerValue(data[key]);
    });
    return data;
  }
  function ledgerMetric(icon, label, value, unit) {
    return '<div class="omega-rescc-ledger-metric"><span class="omega-rescc-ledger-metric-icon">' + esc(icon) +
      '</span><div class="omega-rescc-ledger-metric-copy"><span>' + esc(label) + '</span><strong>' +
      number(value, unit ? ' ' + unit : '') + '</strong></div></div>';
  }
  function panelReserves(country) {
    const rows = resources(country), selectedCountry = activeCountry(country);
    const options = ledgerResourceOptions(rows, country);
    if (selectedReserveCountryId !== selectedCountry) {
      const firstLive = options.find(function (type) {
        const row = rows.find(function (candidate) { return resourceToken(candidate.id) === resourceToken(type.id); });
        return resourceLedgerData(country, type, row).present;
      });
      selectedReserveResourceId = (firstLive || options[0] || {}).id || '';
      selectedReserveCountryId = selectedCountry;
    }
    let selected = options.find(function (type) {
      return resourceToken(type.id) === resourceToken(selectedReserveResourceId);
    });
    if (!selected && options.length) selected = options[0];
    if (!selected) {
      selectedReserveResourceId = '';
      return empty('No country-specific reserves, endowment, or resource-site records are available.');
    }
    selectedReserveResourceId = selected.id;
    const row = rows.find(function (candidate) { return resourceToken(candidate.id) === resourceToken(selected.id); });
    const data = resourceLedgerData(country, selected, row);
    const name = selected.name || row && row.name || String(selected.id).replace(/_/g, ' ');
    const icon = selected.icon || row && row.icon || '🪨';
    const unit = row && row.unit || selected.unit || '';
    const optionsHtml = options.map(function (type) {
      const id = String(type.id);
      const label = (type.name || type.bnName || id) + (type.unit ? ' · ' + type.unit : '');
      return '<option value="' + esc(id) + '"' +
        (resourceToken(id) === resourceToken(selected.id) ? ' selected' : '') + '>' +
        esc(label) + '</option>';
    }).join('');
    const picker = '<div class="omega-rescc-ledger-picker" data-search-item>' +
      '<label for="omega-rescc-resource-select">Select one national resource</label>' +
      '<select id="omega-rescc-resource-select" aria-label="Select resource for sovereign reserves">' +
      optionsHtml + '</select></div>';
    const status = data.present
      ? '<span class="omega-rescc-ledger-status">IN LIVE COUNTRY STATE</span>'
      : '<span class="omega-rescc-ledger-status is-missing">UNAVAILABLE</span>';
    const heading = '<div class="omega-rescc-ledger-intro"><span class="omega-rescc-ledger-icon">' + esc(icon) +
      '</span><div class="omega-rescc-ledger-ident"><strong>' + esc(name) + '</strong><span>' +
      esc(unit || 'Unit not recorded') + ' · Sovereign reserve and in-situ snapshot</span></div>' + status + '</div>';
    const metrics = '<div class="omega-rescc-ledger-grid">' +
      ledgerMetric('⛏️', 'Production / day', data.dailyProduction, unit) +
      ledgerMetric('🏭', 'Consumption / day', data.dailyConsumption, unit) +
      ledgerMetric('⚖️', 'Net balance', data.netBalance, unit) +
      ledgerMetric('📦', 'Current Stock', data.inventory, unit) +
      ledgerMetric('🏬', 'Raw Warehouse', data.warehouseAvailable, unit) +
      ledgerMetric('💎', 'Proven reserves', data.reserve, unit) +
      ledgerMetric('🌍', 'In-situ endowment', data.endowment, unit) +
      '</div>';
    const survey = data.present ? '' : '<div class="omega-rescc-actions">' +
      actionButton('survey', 'Survey Resource', { 'resource-id': selected.id }) + '</div>';
    const detail = '<article class="omega-rescc-card" data-search-item>' + heading + metrics + survey + '</article>';
    return picker + detail;
  }
  function panelDeposits(country) {
    const all=deposits(),selected=activeCountry(country);
    const rows=selected==='WORLD'?all:all.filter(d=>{
      const cid=d&&(d.countryCode||d.countryId||d.country||d.countryName||d.sovereignCountryId);
      return cid&&normaliseCountry(cid)===selected;
    });
    if(!rows.length)return empty('No deposits matched '+selected+' in the loaded JSON registry.')+'<p class="omega-rescc-note">'+esc(sourceDataStatus(country))+'</p>';
    const visible=rows.slice(0,250);
    return '<p class="omega-rescc-note">Country-scoped JSON deposit registry: '+rows.length+' records matched '+esc(selected)+'. Showing '+visible.length+'; missing fields stay unavailable.</p>'+
      visible.map(d=>{
        const lat=Number(d.lat??d.latitude??(d.coordinates&&d.coordinates.lat)),lng=Number(d.lng??d.lon??d.longitude??(d.coordinates&&(d.coordinates.lng??d.coordinates.lon)));
        const valid=Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=-90&&lat<=90&&lng>=-180&&lng<=180,rid=d.resourceId||d.resId||d.resourceTypeId||d.resource||'';
        const body='<div class="omega-rescc-grid2">'+kv('Country',d.country||d.countryCode||d.countryId)+kv('Resource',rid||d.name)+kv('Latitude',valid?lat.toFixed(5):null)+kv('Longitude',valid?lng.toFixed(5):null)+kv('Reserves',d.reserves??d.reserve)+kv('Grade',d.grade??d.purity)+kv('Operator',d.operator||d.owner)+'</div>';
        return card(d.name||d.depositName||d.siteName||d.siteId||'Unnamed deposit',d.status||'STATUS NOT RECORDED',body,
          (valid?actionButton('fly-deposit','Fly to coordinates',{lat,lng,'deposit-name':d.name||d.depositName||'Deposit'}):'')+(rid?actionButton('survey','Request resource survey',{'resource-id':rid}):''));
      }).join('')+(rows.length>visible.length?'<p class="omega-rescc-note">Showing the first '+visible.length+' of '+rows.length+' matched records.</p>':'');
  }
  function siteRows(country) {
    const selected=activeCountry(country),r=resourceBucket(country),candidates=[];
    const append=(rows,countryHint)=>{
      if(!Array.isArray(rows))return;
      rows.forEach(site=>{
        if(!site||typeof site!=='object')return;
        const source=site.sourceSiteRecord&&typeof site.sourceSiteRecord==='object'?site.sourceSiteRecord:{};
        const identity=site.identity&&typeof site.identity==='object'?site.identity:{};
        const ownCountry=site.countryId||site.countryCode||site.country||identity.countryIso3||identity.countryId||source.countryId||source.countryCode||countryHint;
        // Filter global catalogs before cloning: rows for other countries are not needed
        // to paint this country's screen and can otherwise create large temporary heaps.
        if(!ownCountry||normaliseCountry(ownCountry)!==selected)return;
        candidates.push(Object.assign({},site,{countryId:selected}));
      });
    };
    // Source profile and the canonical site binding are primary identity sources.
    try{
      const e=engine(),profile=e&&typeof e.getCountryResourceProfile==='function'?e.getCountryResourceProfile(country):null;
      const ctx=profile&&(profile.resource_infrastructure_context||profile.infrastructure_context)||{};
      append(ctx.mineSites||ctx.resourceSites||(profile&&profile.mineSites),selected);
    }catch(_){}
    try{
      const binding=g.Omega&&g.Omega.IndividualResourceSiteBinding||g.OmegaIndividualResourceSiteBinding;
      append(binding&&binding.sites,null);
    }catch(_){}
    try{
      const master=g.OmegaResourceSiteMasterResearchData||(g.Omega&&g.Omega.ResourceSiteMasterResearchData);
      append(master&&master.sites,null);
    }catch(_){}
    // Existing runtime records overlay the file-backed profile rows.
    append(r.mineSiteReferences,selected);
    append(r.mines,selected);
    try{
      const runtime=g.Omega&&g.Omega.ResourceEndowmentRuntime;
      append(runtime&&runtime.countryMineSiteReferences&&runtime.countryMineSiteReferences(country),selected);
      append(runtime&&runtime.countryMines&&runtime.countryMines(country),selected);
    }catch(_){}
    const unique=new Map();
    candidates.forEach(site=>{
      const src=site&&site.sourceSiteRecord&&typeof site.sourceSiteRecord==='object'?site.sourceSiteRecord:{};
      const ident=site&&site.identity&&typeof site.identity==='object'?site.identity:{};
      const cid=site&&(site.countryId||site.countryCode||site.country||ident.countryIso3||ident.countryId||src.countryId||src.countryCode);
      if(!site||typeof site!=='object'||!cid||normaliseCountry(cid)!==selected)return;
      const id=site.siteId||site.canonicalSiteId||site.siteReferenceKey||site.occurrenceKey||site.id||src.siteId||src.id;
      if(!id)return;
      const key=selected+'|'+String(id),row=Object.assign({},site,{siteId:String(id),countryId:selected});
      unique.set(key,unique.has(key)?mergeDataValues(unique.get(key),row):row);
    });
    return [...unique.values()].sort((a,b)=>String(a.siteName||a.name||a.depositName||a.siteId).localeCompare(String(b.siteName||b.name||b.depositName||b.siteId)));
  }
  function siteRouteRows(country,siteRowsOverride){
    const sourceSites=Array.isArray(siteRowsOverride)?siteRowsOverride:siteRows(country);
    return sourceSites.flatMap(site=>{
      const src=site.sourceSiteRecord&&typeof site.sourceSiteRecord==='object'?site.sourceSiteRecord:{};
      const sim=site.simulation||src.simulation||{},log=site.logistics||src.logistics||{};
      const value=sim.transportRoute||sim.transportRoutes||site.transportRoute||log.routes||site.routes||src.transportRoute||src.routes||[];
      return(Array.isArray(value)?value:(value?[value]:[])).map((route,index)=>({
        siteId:site.siteId,siteName:site.siteName||site.name||site.depositName||site.siteId,
        routeId:route&&(route.routeId||route.id)||'',
        routeName:route&&(route.routeName||route.name||route.routeId||route.id)||('Route '+(index+1)),
        mode:route&&(route.mode||route.transportMode||route.routeType)||'',
        from:route&&(route.from||route.source||route.origin||route.fromNode||route.sourceNode)||'',
        to:route&&(route.to||route.target||route.destination||route.toNode||route.destinationNode)||'',
        distanceKm:route&&route.distanceKm!==undefined?route.distanceKm:(route&&route.distance!==undefined?route.distance:null),
        authority:route&&(route.authority||route.sourceAuthority)||site.sourceAuthority||src.sourceAuthority||'SOURCE_PROFILE',
        profileOnly:true,route
      }));
    });
  }
  function sourceDataStatus(country){
    const e=engine();let report={};try{report=e&&(e.getDataLoadReport?e.getDataLoadReport():e.dataLoadReport)||{};}catch(_){}
    const profile=e&&typeof e.getCountryResourceProfile==='function'?e.getCountryResourceProfile(country):null;
    const ctx=profile&&(profile.resource_infrastructure_context||profile.infrastructure_context)||{};
    const datasets=Object.entries(report.datasets||{}).map(([name,row])=>name+': '+String(row&&row.status||'NOT_RECORDED')).join(' · ');
    return 'JSON source '+String(report.status||(e&&e.isReady?'READY':'NOT_READY'))+
      ' · commodities '+String(report.resourceTypeCount??(e&&Array.isArray(e.resourceTypes)?e.resourceTypes.length:0))+
      ' · deposits '+String(report.depositCount??(e&&Array.isArray(e.deposits)?e.deposits.length:0))+
      ' · country profiles '+String(report.countryProfileCount??(e&&e.countryProfiles?Object.keys(e.countryProfiles).length:0))+
      ' · selected-country site profiles '+String(siteRows(country).length||((ctx.mineSites||[]).length||0))+
      (datasets?' · '+datasets:'');
  }
  function panelExtraction(country) {
    const r = resourceBucket(country);
    const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
    const surveys = Array.isArray(r.surveyRequests) ? r.surveyRequests : [];
    const results = Array.isArray(r.surveyResults) ? r.surveyResults : [];
    const explorations = Array.isArray(r.explorationProjects) ? r.explorationProjects : [];
    const commissionedSites = Array.isArray(r.commissionedSites) ? r.commissionedSites : [];
    const sites = siteRows(country);
    const diag = g.Omega && g.Omega.ResourceIndustrialNetwork && g.Omega.ResourceIndustrialNetwork.diagnostics ?
      g.Omega.ResourceIndustrialNetwork.diagnostics(country) : null;
    const visibleSites = sites.slice(0, 150);
    const siteCards = visibleSites.map(function (s) {
      const rid = s.resourceId || s.resId || s.real && s.real.resourceId || s.sourceSiteRecord && s.sourceSiteRecord.resourceId || '';
      const body = '<div class="omega-rescc-grid2">' + kv('Site ID', s.siteId) + kv('Resource', rid || s.resourceName) +
        kv('Reserve', s.reserveQuantity ?? s.remainingReserve ?? s.reserves ?? (s.quantitative && s.quantitative.reserve && (s.quantitative.reserve.quantity ?? s.quantitative.reserve.value))) +
        kv('Production authority', s.productionAuthority || s.productionModel && s.productionModel.authority || 'NOT_RECORDED') +
        kv('Quality authority', s.qualityAuthority || s.qualityState && s.qualityState.qualityAuthority || 'NOT_RECORDED') + '</div>';
      return card(s.name || s.siteName || s.depositName || s.siteId, s.operationalStatus || s.status || 'STATUS NOT RECORDED', body,
        actionButton('extract-site', 'Run authoritative site pipeline', {
          'site-id': s.siteId, 'resource-id': rid, quantity: 1
        }, !(g.Omega && g.Omega.ResourceIndustrialNetwork && g.Omega.ResourceIndustrialNetwork.executeSitePipeline && rid && s.extractionExecutable !== false && !(s.runtime && s.runtime.extractionExecutable === false))) +
        actionButton('start-exploration', 'Start canonical exploration', { 'site-id': s.siteId },
          !(policy && typeof policy.startExploration === 'function' && s.siteId)) +
        (rid ? actionButton('survey', 'Request survey', { 'resource-id': rid }) : ''));
    }).join('');
    const explorationCards = explorations.map(function (p) {
      const status = String(p.status || '').toUpperCase();
      const action = status === 'DISCOVERED_PENDING_INVESTMENT'
        ? actionButton('approve-exploration-investment', 'Approve required site investment', { 'project-id': p.projectId }, !(policy && typeof policy.approveInvestment === 'function'))
        : status === 'INVESTMENT_APPROVED'
          ? actionButton('commission-exploration-site', 'Commission site', { 'project-id': p.projectId, 'site-id': p.siteId }, !(policy && typeof policy.commissionSite === 'function'))
          : '';
      return card(p.siteId || p.projectId || 'Exploration project', status || 'STATUS NOT RECORDED',
        '<div class="omega-rescc-grid2">' + kv('Project ID', p.projectId) + kv('Progress (%)', p.progress) +
        kv('Progress turns', p.progressTurns) + kv('Required turns', p.requiredTurns) +
        kv('Investment status', p.investmentStatus) + kv('Authority', p.authority) + '</div>', action);
    }).join('');
    const rows = resources(country).map(function (x) {
      return card(x.name || x.id, x.id,
        '<div class="omega-rescc-grid2">' + kv('Observed production/day', x.dailyProduction) +
        kv('Observed reserve', x.reserve) + kv('Production authority', x.productionAuthority || 'NOT_RECORDED') + '</div>',
        actionButton('survey', 'Request survey', { 'resource-id': x.id }));
    }).join('');
    return '<div class="omega-rescc-metrics"><div><span>Country site profiles</span><strong>' +
      number(sites.length) + '</strong></div><div><span>Runtime mine records</span><strong>' + number(Array.isArray(r.mines) ? r.mines.length : 0) +
      '</strong></div><div><span>Survey requests</span><strong>' + number(surveys.length) + '</strong></div><div><span>Survey results</span><strong>' + number(results.length) + '</strong></div></div>' +
      (diag ? diagnosticCard('Extraction runtime diagnostics', diag) : '') +
      '<h3 class="omega-rescc-section-title">Canonical site registry</h3>' +
      (siteCards || empty('No country-scoped site profile matched the existing canonical registry or loaded JSON profile. ' + sourceDataStatus(country))) +
      (sites.length > visibleSites.length ? '<p class="omega-rescc-note">Showing the first ' + visibleSites.length + ' of ' + sites.length + ' country site records.</p>' : '') +
      '<h3 class="omega-rescc-section-title">Resource survey requests</h3>' + statusRows(surveys) +
      '<h3 class="omega-rescc-section-title">Completed survey evidence</h3>' + statusRows(results) +
      '<h3 class="omega-rescc-section-title">Authoritative exploration projects</h3>' + (explorationCards || empty('No exploration projects have been recorded.')) +
      '<h3 class="omega-rescc-section-title">Commissioned site records</h3>' + statusRows(commissionedSites) +
      '<h3 class="omega-rescc-section-title">Commodity survey shortcuts</h3>' + (rows || empty('No commodity rows are available.'));
  }
  function panelProcessing(country) {
    const assets=allFactories(country),requests=bucket('economy',country).capacityUpgradeRequests||resourceBucket(country).capacityUpgradeRequests||[];
    const liveCards=assets.map(asset=>{
      const id=asset.id||asset.assetId||asset.factoryId||asset.projectId,inputs=Object.keys(asset.inputCoefficients||{}),outputs=Object.keys(asset.outputProfile||{}),rid=asset.resourceId||asset.inputResourceId||inputs[0]||(resources(country)[0]&&resources(country)[0].id)||'';
      const body='<div class="omega-rescc-grid2">'+kv('Factory ID',id)+kv('Stage',asset.stage||asset.facilityType||asset.factoryType)+kv('Capacity',asset.capacity)+kv('Current input stock',asset.inputInventory&&asset.inputInventory[rid])+kv('Inputs',inputs.join(', ')||'Not recorded')+kv('Outputs',outputs.join(', ')||'Not recorded')+'</div>';
      return card(asset.name||asset.factoryName||id,asset.status||asset.stage||'STATUS NOT RECORDED',body,actionButton('process-factory','Run one real factory cycle',{'factory-id':id,'resource-id':rid,quantity:asset.capacity||1},!(g.Omega&&g.Omega.ResourceIndustrialNetwork&&g.Omega.ResourceIndustrialNetwork.executeFactoryCycle&&id&&rid))+(rid?actionButton('expansion','Request capacity expansion',{'resource-id':rid}):''));
    }).join('');
    const profiles=siteRows(country).map(site=>{
      const src=site.sourceSiteRecord&&typeof site.sourceSiteRecord==='object'?site.sourceSiteRecord:{},p=site.processing||src.processing||site.processingProfile||{},sim=site.simulation||src.simulation||{};
      const outputs=p.refinedOutputs||p.factoryOutputs||site.factoryOutputs||sim.factoryOutputs||sim.refinedOutputs||[],up=p.upstreamProcess||site.upstreamProcess||sim.upstreamProcess,mid=p.midstreamProcess||site.midstreamProcess||sim.midstreamProcess,down=p.downstreamSectors||site.downstreamSectors;
      return([outputs,up,mid,down].some(v=>Array.isArray(v)?v.length>0:v!==null&&v!==undefined&&v!=='')?{site,outputs,up,mid,down}:null);
    }).filter(Boolean);
    const profileCards=profiles.slice(0,150).map(x=>card(x.site.siteName||x.site.name||x.site.siteId,'FILE-BACKED PROCESSING PROFILE',
      '<div class="omega-rescc-grid2">'+kv('Site ID',x.site.siteId)+kv('Commodity',x.site.resourceId||x.site.real&&x.site.real.resourceId||x.site.identity&&x.site.identity.resourceTypeId)+kv('Upstream',x.up)+kv('Midstream',x.mid)+kv('Outputs',x.outputs)+kv('Downstream sectors',x.down)+'</div>','')).join('');
    const industrial=resourceBucket(country).industrialNetwork||{},econ=bucket('economy',country),projects=Array.isArray(industrial.projects)?industrial.projects:(Array.isArray(econ.projects)?econ.projects:(Array.isArray(econ.industrialProjects)?econ.industrialProjects:[]));
    const catalog=g.OmegaResourceIndustrialCatalogData||(g.Omega&&g.Omega.ResourceIndustrialCatalogData)||{};
    const factoryProfiles=catalog.factoryProfiles&&typeof catalog.factoryProfiles==='object'?catalog.factoryProfiles:{};
    const downstreamRecipes=catalog.downstreamFactoryRecipes&&typeof catalog.downstreamFactoryRecipes==='object'?catalog.downstreamFactoryRecipes:{};
    const factoryTypeOptions=Object.entries(factoryProfiles).map(([id,p])=>'<option value="'+esc(id)+'">'+esc(p.name||id)+' · '+esc(id)+'</option>').join('');
    const recipeOptions=Object.entries(downstreamRecipes).map(([id,r])=>'<option value="'+esc(id)+'">'+esc(r.name||id)+' · '+esc(r.factoryType||'')+'</option>').join('');
    const options=resources(country).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name||x.id)+'</option>').join('');
    const form='<form class="omega-rescc-form" data-search-item data-form="factory-project"><h3>Start a catalog-backed factory project</h3>'+
      '<input type="hidden" name="requestId" value="'+esc(uniqueRequestId('FACTORY-PROJECT-FORM','CREATE'))+'"><div class="omega-rescc-formgrid">'+
      '<label>Factory type<select name="factoryType"><option value="">Choose from resource rule</option>'+factoryTypeOptions+'</select></label>'+
      '<label>Production recipe<select name="recipeId"><option value="">Use factory profile default</option>'+recipeOptions+'</select></label>'+
      '<label>Input resource (legacy processing only)<select name="resourceId"><option value="">Use selected factory recipe</option>'+options+'</select></label>'+
      '<label>Budget cost override<input type="number" name="cost" min="1" step="1" placeholder="Use catalog default"></label>'+
      '<label>Capacity/day override<input type="number" name="capacityPerDay" min="1" step="1" placeholder="Use catalog default"></label>'+
      '<label>Construction duration in months<input type="number" name="buildMonths" min="1" max="240" step="1" placeholder="Optional exact calendar months"></label>'+
      '<label>Construction days override<input type="number" name="buildDays" min="1" step="1" placeholder="Use catalog default"></label></div>'+
      '<p class="omega-rescc-note">Choose a factory type and a matching recipe. Empty overrides use catalog defaults. A catalog-backed project preflights and debits every required construction material from the country inventory/warehouse before creating the project. The cost field is a simulation estimate; treasury debit is not performed by this factory action.</p>'+
      '<button class="omega-rescc-button" type="submit">Create factory project</button></form>';
    return '<h3 class="omega-rescc-section-title">Live production and processing assets</h3>'+(liveCards||empty('No factory asset is recorded in this country runtime.'))+
      '<h3 class="omega-rescc-section-title">Processing capabilities from existing site files</h3>'+(profileCards||empty('No per-site processing/output profile is recorded for this country.'))+
      (profiles.length>150?'<p class="omega-rescc-note">Showing 150 of '+profiles.length+' site profiles.</p>':'')+
      '<h3 class="omega-rescc-section-title">Capacity requests</h3>'+statusRows(requests)+
      '<h3 class="omega-rescc-section-title">Factory commissioning calendar</h3>' +
      (projects.filter(function (p) { return p && p.projectType === 'FACTORY_CONSTRUCTION'; }).map(function (p) {
        const duration = p.durationMonthsRequested ? p.durationMonthsRequested + (p.durationMonthsRequested === 1 ? ' month' : ' months') + ' (' + number(p.durationDays, ' days') + ')' : formatDuration(p.durationDays);
        const completion = p.actualCompletionDate || p.estimatedCompletionDate || p.estimatedCommissioningDate;
        const pct = Number(p.progressPct);
        const projectType = normalizeFactoryType(p.factoryType, catalog);
        return card(String((profiles[projectType] && profiles[projectType].name) || projectType || 'Factory project'),
          String(p.status || 'STATUS_NOT_RECORDED'),
          '<div class="omega-rescc-grid2">' +
          kv('Construction started', displayGameDate(p.startDate)) +
          kv('Estimated commissioning', displayGameDate(completion)) +
          kv('Actual commissioning', p.actualCompletionDate ? displayGameDate(p.actualCompletionDate) : 'Not commissioned yet') +
          kv('Planned duration', duration) +
          kv('Construction progress', Number.isFinite(pct) ? number(pct * 100, '%') : 'Not recorded') +
          kv('Recipe / factory ID', String(p.recipeId || p.factoryId || 'Not recorded')) +
          '</div>', '');
      }).join('') || empty('No factory construction project is recorded.')) +
      '<h3 class="omega-rescc-section-title">All industrial construction projects</h3>'+statusRows(projects.filter(function (p) { return !p || p.projectType !== 'FACTORY_CONSTRUCTION'; }))+form;
  }
  function panelInventory(country) {
    const r = resourceBucket(country);
    const warehouse = r.warehouse || {};
    const processedWarehouse = r.processedWarehouse || {};
    const inventory = r.inventory && typeof r.inventory === 'object' ? r.inventory : {};
    const inventoryUnits = r.inventoryUnits && typeof r.inventoryUnits === 'object' ? r.inventoryUnits : {};
    const spr = r.strategicReserve || {};
    const batches = Array.isArray(r.batches) ? r.batches : [];
    const requests = Array.isArray(r.reserveBufferRequests) ? r.reserveBufferRequests : [];
    const baselineRuntime = g.OmegaResourceStartupBaseline || g.Omega && g.Omega.ResourceStartupBaseline;
    const configuredCoverageDays = baselineRuntime && typeof baselineRuntime.getFactoryInputCoverageDays === 'function'
      ? baselineRuntime.getFactoryInputCoverageDays(country) : 100;
    const simulationState = state().simulation || {};
    const playerCountryValue = baselineRuntime && typeof baselineRuntime.getPlayerCountryId === 'function'
      ? baselineRuntime.getPlayerCountryId()
      : (simulationState.session && simulationState.session.playerCountryId ||
        simulationState.playerCountryId || state().playerCountryId || '');
    const canConfigureCoverage = !!(baselineRuntime &&
      typeof baselineRuntime.setFactoryInputCoverageDays === 'function' &&
      playerCountryValue && normaliseCountry(playerCountryValue) === activeCountry(country));
    const coverageTargetForm = '<form class="omega-rescc-form" data-search-item data-form="factory-input-stock-target">' +
      '<h3>Factory input stock target</h3>' +
      '<div class="omega-rescc-formgrid"><label>Target coverage days' +
      '<input name="targetCoverageDays" type="number" min="1" max="3650" step="1" required value="' +
      esc(configuredCoverageDays) + '"' + (canConfigureCoverage ? '' : ' disabled') + '></label></div>' +
      '<p class="omega-rescc-muted">Sets the opening stock target from daily factory input demand. Only the missing quantity is added, for the selected player country.</p>' +
      '<button class="omega-rescc-button" type="submit"' + (canConfigureCoverage ? '' : ' disabled') +
      '>Apply target and top up stock gap</button></form>';
    const factoryInputRows = r.factoryInputBaselineV1 && Array.isArray(r.factoryInputBaselineV1.stockRows)
      ? r.factoryInputBaselineV1.stockRows : [];
    const canonicalRows = resources(country);
    const baselineCatalogRows = baselineRuntime && typeof baselineRuntime.getResourceCatalog === 'function'
      ? baselineRuntime.getResourceCatalog() : [];
    const primaryBaseline = baselineRuntime && typeof baselineRuntime.getCountryPrimaryResourceBaseline === 'function'
      ? baselineRuntime.getCountryPrimaryResourceBaseline(country) : null;
    const primaryRows = Array.isArray(primaryBaseline && primaryBaseline.resources) ? primaryBaseline.resources : [];
    const primaryByResource = Object.create(null);
    primaryRows.forEach(function (row) {
      if (row && row.resourceId) primaryByResource[resourceToken(row.resourceId)] = row;
    });
    const canonicalIds = Object.create(null);
    const products = Object.create(null);
    function addProduct(rawId, metadata, isCanonical) {
      const id = String(rawId || '').trim();
      if (!id) return;
      const key = resourceToken(id);
      if (!key) return;
      const row = products[key] || (products[key] = { id: id });
      if (metadata && typeof metadata === 'object') {
        if (metadata.name && (!row.name || row.name === row.id)) row.name = metadata.name;
        if (metadata.stage) row.stage = metadata.stage;
        if (metadata.productNamespace) row.productNamespace = metadata.productNamespace;
        if (metadata.unit) row.unit = metadata.unit;
        if (metadata.tradeAvailability !== undefined) row.tradeAvailability = metadata.tradeAvailability;
      }
      if (isCanonical) canonicalIds[key] = true;
    }
    canonicalRows.forEach(function (row) { addProduct(row.resourceId || row.id, row, true); });
    baselineCatalogRows.forEach(function (row) { addProduct(row.resourceId || row.id, row, true); });
    Object.keys(inventory).forEach(function (id) { addProduct(id); });
    Object.keys(warehouse.availableByResource || {}).forEach(function (id) { addProduct(id, { stage: 'RAW' }); });
    Object.keys(processedWarehouse.availableByResource || {}).forEach(function (id) { addProduct(id, { stage: 'INTERMEDIATE' }); });
    factoryInputRows.forEach(function (row) { addProduct(row && row.productId, row); });
    function inventoryIcon(id, name, rawResource) {
      const iconApi = g.OmegaUIV2ResourceMinistry;
      const iconPath = rawResource
        ? (iconApi && typeof iconApi.resourceIconPath === 'function'
          ? iconApi.resourceIconPath(id)
          : 'assets/omega-industrial-icons-v1/resources/' + String(id).toLowerCase().replace(/_/g, '-') + '.svg')
        : '';
      return iconPath
        ? '<img class="omega-rescc-inventory-icon" src="' + esc(iconPath) + '" loading="lazy" decoding="async" alt="">'
        : '<span class="omega-rescc-inventory-icon omega-rescc-inventory-icon--fallback" aria-hidden="true">' +
          esc(String(name || id || '?').trim().slice(0, 1).toUpperCase()) + '</span>';
    }
    function stockCell(value, unit) {
      return value === undefined || value === null || value === '' ? 'Not recorded' :
        number(value, unit ? ' ' + unit : '');
    }

    const stockRows = Object.keys(products).sort().map(function (key) {
      const row = products[key], id = row.id;
      const aggregate = resourceMapValue(inventory, id);
      const rawAvailable = resourceMapValue(warehouse.availableByResource || {}, id);
      const processedAvailable = resourceMapValue(processedWarehouse.availableByResource || {}, id);
      const reserved = resourceMapValue(spr.availableByResource || {}, id);
      const unit = resourceMapValue(inventoryUnits, id) || row.unit || 'Unit not recorded';
      const currentStock = aggregate !== undefined && aggregate !== null && aggregate !== ''
        ? aggregate
        : (rawAvailable !== undefined && rawAvailable !== null && rawAvailable !== ''
          ? rawAvailable
          : (processedAvailable !== undefined && processedAvailable !== null && processedAvailable !== ''
            ? processedAvailable : undefined));
      const rawResource = canonicalIds[key] === true;
      const stage = row.stage || (rawResource ? 'RAW' : 'NOT CLASSIFIED');
      const name = row.name || id.replace(/[_-]+/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
      const target = primaryByResource[key];
      const targetQuantity = target && target.openingStockQuantity;
      const tradeAvailability = resourceMapValue(r.tradeAvailability || {}, id) ?? row.tradeAvailability;
      const targetCell = targetQuantity === null || targetQuantity === undefined
        ? 'Unknown' : stockCell(targetQuantity, target.unit || unit);
      const identity = '<td><span class="omega-rescc-inventory-resource">' + inventoryIcon(id, name, rawResource) +
        '<span><strong>' + esc(name) + '</strong><small>' + esc(id) + '</small></span></span></td>';
      if (rawResource) {
        return {
          kind:'NATURAL_RESOURCE',
          html:'<tr data-inventory-kind="NATURAL_RESOURCE" data-search-item data-search="' + esc((name + ' ' + id).toLowerCase()) + '">' +
            identity + '<td>' + stockCell(currentStock, unit) + '</td>' +
            '<td>' + stockCell(rawAvailable, unit) + '</td>' +
            '<td>' + stockCell(reserved, unit) + '</td>' +
            '<td>' + targetCell + '</td>' +
            '<td>' + stockCell(tradeAvailability, '') + '</td>' +
            '<td>' + esc(unit) + '</td>' +
            '<td>' + actionButton('reserve', 'Request stock-backed SPR transfer', { 'resource-id': id }) + '</td></tr>'
        };
      }
      return {
        kind:'INDUSTRIAL_PRODUCT',
        html:'<tr data-inventory-kind="INDUSTRIAL_PRODUCT" data-search-item data-search="' + esc((name + ' ' + id).toLowerCase()) + '">' +
          identity + '<td>' + stockCell(currentStock, unit) + '</td>' +
          '<td>' + stockCell(processedAvailable, unit) + '</td>' +
          '<td>' + esc(stage) + '</td><td>' + esc(unit) + '</td></tr>'
      };
    });
    const naturalStockRows = stockRows.filter(function (row) { return row.kind === 'NATURAL_RESOURCE'; })
      .map(function (row) { return row.html; }).join('');
    const industrialStockRows = stockRows.filter(function (row) { return row.kind === 'INDUSTRIAL_PRODUCT'; })
      .map(function (row) { return row.html; }).join('');
    const batchRows = batches.map(function (batch) {
      const resourceId = String(batch && batch.resourceId || '').trim();
      const key = resourceToken(resourceId);
      const product = products[key] || { id: resourceId };
      const name = product.name || resourceId.replace(/[_-]+/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
      const rawResource = canonicalIds[key] === true;
      const html = '<tr data-inventory-kind="' + (rawResource ? 'NATURAL_RESOURCE' : 'INDUSTRIAL_PRODUCT') +
        '" data-search-item data-search="' + esc(String(batch.batchId || '') + ' ' + name + ' ' + resourceId) + '">' +
        '<td>' + esc(batch.batchId || 'Inventory batch') + '</td>' +
        '<td><span class="omega-rescc-inventory-resource">' + inventoryIcon(resourceId, name, rawResource) +
        '<span><strong>' + esc(name || 'Unknown product') + '</strong><small>' + esc(resourceId || 'Not recorded') + '</small></span></span></td>' +
        '<td>' + stockCell(batch.remainingQuantity !== undefined ? batch.remainingQuantity : batch.quantity, batch.unit) + '</td>' +
        '<td>' + esc(batch.unit || 'Unit not recorded') + '</td>' +
        '<td>' + esc(batch.warehouseId || 'Not recorded') + '</td>' +
        '<td>' + esc(batch.purity === undefined ? '—' : batch.purity) + '</td>' +
        '<td>' + esc(batch.grade || '—') + '</td><td>' + esc(batch.stage || 'Not recorded') + '</td></tr>';
      return { kind:rawResource ? 'NATURAL_RESOURCE' : 'INDUSTRIAL_PRODUCT', html:html };
    });
    const naturalBatchRows = batchRows.filter(function (row) { return row.kind === 'NATURAL_RESOURCE'; })
      .map(function (row) { return row.html; }).join('');
    const industrialBatchRows = batchRows.filter(function (row) { return row.kind === 'INDUSTRIAL_PRODUCT'; })
      .map(function (row) { return row.html; }).join('');
    const naturalStockTable = naturalStockRows
      ? '<div class="omega-rescc-inventory-table-wrap"><table class="omega-rescc-inventory-table" data-inventory-table="natural-resources"><thead><tr>' +
        '<th>Natural resource</th><th>Current Stock</th><th>Raw warehouse</th><th>SPR protected</th>' +
        '<th>Opening target · 100 days</th><th>Trade availability</th><th>Unit</th><th>Action</th>' +
        '</tr></thead><tbody>' + naturalStockRows + '</tbody></table></div>'
      : empty('No canonical natural-resource inventory rows are available for this country.');
    const industrialStockTable = industrialStockRows
      ? '<div class="omega-rescc-inventory-table-wrap"><table class="omega-rescc-inventory-table" data-inventory-table="industrial-products"><thead><tr>' +
        '<th>Industrial product</th><th>Current Stock</th><th>Processed warehouse</th><th>Stage</th><th>Unit</th>' +
        '</tr></thead><tbody>' + industrialStockRows + '</tbody></table></div>'
      : empty('No industrial products are recorded for this country.');
    const naturalBatchTable = naturalBatchRows
      ? '<div class="omega-rescc-inventory-table-wrap"><table class="omega-rescc-inventory-table" data-batch-table="natural-resources"><thead><tr>' +
        '<th>Batch</th><th>Natural resource</th><th>Remaining quantity</th><th>Unit</th><th>Warehouse</th><th>Purity</th><th>Grade</th><th>Stage</th>' +
        '</tr></thead><tbody>' + naturalBatchRows + '</tbody></table></div>'
      : empty('No natural-resource batches are recorded.');
    const industrialBatchTable = industrialBatchRows
      ? '<div class="omega-rescc-inventory-table-wrap"><table class="omega-rescc-inventory-table" data-batch-table="industrial-products"><thead><tr>' +
        '<th>Batch</th><th>Industrial product</th><th>Remaining quantity</th><th>Unit</th><th>Warehouse</th><th>Grade</th><th>Stage</th>' +
        '</tr></thead><tbody>' + industrialBatchRows + '</tbody></table></div>'
      : empty('No industrial-product batches are recorded.');
    return '<div class="omega-rescc-metrics"><div><span>Raw warehouse</span><strong>' + esc(warehouse.warehouseId || 'Not registered') +
      '</strong></div><div><span>Processed warehouse</span><strong>' + esc(processedWarehouse.warehouseId || 'Not registered') +
      '</strong></div><div><span>Current batches</span><strong>' + number(batches.length) + '</strong></div></div>' +
      coverageTargetForm +
      '<p class="omega-rescc-note">Natural resources and industrial products are presented separately. Current stock is shown once from the country inventory ledger; raw and processed warehouse balances remain separate and are not added twice. The 100-day column is a simulated opening-stock target, not a geological reserve or delivery record.</p>' +
      '<h3 class="omega-rescc-section-title">Natural resource inventory</h3>' + naturalStockTable +
      '<h3 class="omega-rescc-section-title">Industrial inventory</h3>' + industrialStockTable +
      '<h3 class="omega-rescc-section-title">Natural resource batches</h3>' + naturalBatchTable +
      '<h3 class="omega-rescc-section-title">Industrial product batches</h3>' + industrialBatchTable +
      '<h3 class="omega-rescc-section-title">SPR request history</h3>' + statusRows(requests);

  }
  function panelLogistics(country){
    const r=resourceBucket(country),log=r.logistics||{},legacyPlans=Array.isArray(log.shipments)?log.shipments:[],allBatches=Array.isArray(r.batches)?r.batches:[],factories=allFactories(country);
    const sites=siteRows(country),network=r.industrialNetwork&&typeof r.industrialNetwork==='object'?r.industrialNetwork:{};
    const shipments=Array.isArray(network.shipments)?network.shipments:[];
    const rawWarehouse=r.warehouse&&typeof r.warehouse==='object'?r.warehouse:{};
    const rawWarehouseId=String(rawWarehouse.warehouseId||('WH-'+activeCountry(country)+'-RAW'));
    // Compute the physical raw-warehouse portion, not the whole source-batch remainder.
    // A single mine batch can be split between mine-held stock, raw warehouse and transit.
    const siteFlows=Array.isArray(network.siteFlowLedger)?network.siteFlowLedger:[];
    const inFlightStatuses=new Set(['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH',
      'BLOCKED_BATCH_LEDGER_MISMATCH','BLOCKED_FACTORY_MISSING']);
    const rawWarehouseAvailableForBatch=batch=>{
      const batchId=String(batch?.batchId||''),rid=String(batch?.resourceId||batch?.materialIdentity||'');
      const remaining=Math.max(0,Number(batch?.remainingQuantity??batch?.quantity)||0);
      if(!batchId||!rid||remaining<=1e-9)return 0;
      const flow=siteFlows.find(row=>String(row?.batchId||'')===batchId);
      if(flow&&(flow.mineLogisticsRouteId||flow.mineLogisticsStockDebited===true)){
        const received=Math.max(0,Number(flow.mineWarehouseReceivedQuantity)||0);
        const factoryDispatched=Math.max(0,Number(flow.factoryDispatchedQuantity)||0);
        return Math.min(remaining,Math.max(0,received-factoryDispatched));
      }
      const location=String(batch?.locationNodeKey||'');
      const atRawWarehouse=String(batch?.warehouseId||'')===rawWarehouseId&&
        (!location||location==='WAREHOUSE:'+activeCountry(country)+':RAW'||location==='MIXED:RAW_WAREHOUSE_OR_TRANSIT');
      if(!atRawWarehouse)return 0;
      const reservedInTransit=shipments.filter(row=>String(row?.batchId||'')===batchId&&
        ['RAW_TO_FACTORY','WAREHOUSE_TO_FACTORY','MINE_TO_WAREHOUSE'].includes(String(row?.shipmentType||''))&&
        inFlightStatuses.has(String(row?.status||'')))
        .reduce((sum,row)=>sum+Math.max(0,Number(row?.quantity)||0),0);
      return Math.min(remaining,Math.max(0,remaining-reservedInTransit));
    };
    const batches=allBatches.map(batch=>({...batch,
      rawWarehouseAvailableQuantity:rawWarehouseAvailableForBatch(batch)}))
      .filter(batch=>batch.rawWarehouseAvailableQuantity>1e-9);
    const fleetBySite=network.transportFleetBySiteId&&typeof network.transportFleetBySiteId==='object'?network.transportFleetBySiteId:{};
    const warehouseFleetId=rawWarehouseId;
    const warehouseFleetSelected=String(selectedFleetSiteId||'')===warehouseFleetId;
    const chosenSite=warehouseFleetSelected
      ?{siteId:warehouseFleetId,siteName:'Raw resource warehouse',countryId:activeCountry(country),siteType:'RAW_MATERIAL_WAREHOUSE'}
      :(sites.find(site=>String(site.siteId)===String(selectedFleetSiteId))||sites[0]||
        {siteId:warehouseFleetId,siteName:'Raw resource warehouse',countryId:activeCountry(country),siteType:'RAW_MATERIAL_WAREHOUSE'});
    if(chosenSite&&String(selectedFleetSiteId)!==String(chosenSite.siteId))selectedFleetSiteId=String(chosenSite.siteId);
    const isWarehouseFleetEndpoint=String(chosenSite?.siteId||'')===warehouseFleetId;
    const siteId=chosenSite?String(chosenSite.siteId):'';
    const siteFleet=siteId&&fleetBySite[siteId]&&typeof fleetBySite[siteId]==='object'?fleetBySite[siteId]:{};
    const fleetRows=siteFleet.transportTypes&&typeof siteFleet.transportTypes==='object'?siteFleet.transportTypes:{};
    const fleetPreviewKey=activeCountry(country)+'|'+siteId;
    const fleetPreview=fleetPreviewCache[fleetPreviewKey]||null;
    const fleetPreviewRuntime=g.Omega&&g.Omega.ResourceIndustrialNetwork;
    if(chosenSite&&!isWarehouseFleetEndpoint&&fleetPreviewRuntime&&typeof fleetPreviewRuntime.previewSiteTransport==='function'&&
       !Object.prototype.hasOwnProperty.call(fleetPreviewCache,fleetPreviewKey)&&!fleetPreviewPending[fleetPreviewKey]){
      fleetPreviewPending[fleetPreviewKey]=true;
      Promise.resolve(fleetPreviewRuntime.previewSiteTransport({countryId:activeCountry(country),siteId:siteId,quantity:10000}))
        .then(function(result){
          fleetPreviewCache[fleetPreviewKey]=result||{status:'UNAVAILABLE',reason:'EMPTY_ROUTE_PREVIEW'};
          delete fleetPreviewPending[fleetPreviewKey];
          if(activePanel==='logistics'&&activeCountry(countryId)===activeCountry(country))scheduleVisiblePanelRefresh();
        },function(error){
          fleetPreviewCache[fleetPreviewKey]={status:'FAILED',reason:String(error&&error.message||error)};
          delete fleetPreviewPending[fleetPreviewKey];
          if(activePanel==='logistics'&&activeCountry(countryId)===activeCountry(country))scheduleVisiblePanelRefresh();
        });
    }
    const siteSource=chosenSite&&(chosenSite.sourceSiteRecord||chosenSite.real||{})||{};
    const cargoText=String(chosenSite&&(chosenSite.real&&chosenSite.real.resourceId||chosenSite.resourceId||chosenSite.sourceSiteRecord&&chosenSite.sourceSiteRecord.resourceId||chosenSite.identity&&chosenSite.identity.resourceTypeId)||'').toLowerCase();
    const cargoClass=/coal|lignite|coke|dry[_ -]?bulk/.test(cargoText)?'coal-dry-bulk':
      /oil|petroleum|diesel|fuel|crude|liquid/.test(cargoText)?'oil-liquid':
      /gas|lng|methane/.test(cargoText)?'gas-lng':
      /ore|iron|copper|bauxite|aggregate|limestone|gravel|stone|mineral/.test(cargoText)?'ore-aggregate':'general-cargo';
    const supportedFleetModes=[
      {id:'truck',label:'Road freight',iconMode:'truck'},
      {id:'rail',label:'Rail freight',iconMode:'train'},
      {id:'ship',label:'Sea freight',iconMode:'ship'},
      {id:'barge',label:'Inland barge',iconMode:'barge'},
      {id:'pipeline',label:'Pipeline flow',iconMode:'pipeline'}
    ];
    const siteOptions='<option value="'+esc(warehouseFleetId)+'"'+(isWarehouseFleetEndpoint?' selected':'')+'>Raw resource warehouse · '+esc(warehouseFleetId)+'</option>'+
      sites.map(site=>'<option value="'+esc(site.siteId)+'"'+(chosenSite&&!isWarehouseFleetEndpoint&&String(site.siteId)===String(chosenSite.siteId)?' selected':'')+'>'+esc(site.siteName||site.name||site.depositName||site.siteId)+' · '+esc(site.siteId)+'</option>').join('');
    const fleetCards=chosenSite?supportedFleetModes.map(mode=>{
      const stored=fleetRows[mode.id]&&typeof fleetRows[mode.id]==='object'?fleetRows[mode.id]:null;
      const calculated=(fleetPreview&&Array.isArray(fleetPreview.transportTypes)?fleetPreview.transportTypes:[])
        .find(row=>String(row.transportType)===String(mode.id))||null;
      const override=stored&&stored.profileOverrides&&typeof stored.profileOverrides==='object'?stored.profileOverrides:{};
      const modeCatalog=((g.OmegaResourceIndustrialCatalogData||(g.Omega&&g.Omega.ResourceIndustrialCatalogData)||{}).transportModes||{});
      const base=modeCatalog[mode.id]||{};
      const count=stored&&stored.count!==undefined&&stored.count!==null?stored.count:'';
      const profileValue=(key)=>override[key]!==undefined&&override[key]!==null?override[key]:(base[key]!==undefined&&base[key]!==null?base[key]:'');
      const payload=profileValue('payloadTonnes'),speed=profileValue('speedKmh'),loadHours=profileValue('loadHours'),unloadHours=profileValue('unloadHours');
      const icon='assets/omega-industrial-icons-v1/transport/cargo/'+cargoClass+'/'+mode.iconMode+'.svg';
      const capacity=count===''?'Fleet count not configured':(Number(count)===0?'No vehicles available':String(count)+' available');
      return card(mode.label+' · '+mode.id.toUpperCase(),capacity,
        '<div style="display:flex;align-items:center;gap:12px;margin-bottom:10px"><img src="'+esc(icon)+'" alt="'+esc(cargoClass+' '+mode.label)+'" loading="lazy" style="width:78px;height:52px;object-fit:contain;filter:drop-shadow(0 0 7px #36d6ff);background:#071525;border:1px solid #1e7890;border-radius:8px;padding:5px;box-sizing:border-box"><div><strong>'+esc(cargoClass.replace(/-/g,' ').toUpperCase())+'</strong><div class="omega-rescc-muted">'+esc(mode.label)+' · no vehicle registration IDs</div></div></div>'+
        '<form data-form="logistics-fleet-count" class="omega-rescc-grid2" style="gap:8px">'+
        '<input type="hidden" name="siteId" value="'+esc(siteId)+'"><input type="hidden" name="transportType" value="'+esc(mode.id)+'">'+
        '<label class="omega-rescc-field"><span>Available count</span><input class="omega-rescc-input" type="number" name="count" min="0" step="1" required value="'+esc(count)+'" placeholder="Enter count"></label>'+
        '<label class="omega-rescc-field"><span>Payload / capacity per unit</span><input class="omega-rescc-input" type="number" name="payloadTonnes" min="0.001" step="any" value="'+esc(override.payloadTonnes??'')+'" placeholder="'+esc(base.payloadTonnes??'Use profile')+'"></label>'+
        '<label class="omega-rescc-field"><span>Speed (km/h)</span><input class="omega-rescc-input" type="number" name="speedKmh" min="0.001" step="any" value="'+esc(override.speedKmh??'')+'" placeholder="'+esc(base.speedKmh??'Use profile')+'"></label>'+
        '<label class="omega-rescc-field"><span>Loading (hours)</span><input class="omega-rescc-input" type="number" name="loadHours" min="0" step="any" value="'+esc(override.loadHours??'')+'" placeholder="'+esc(base.loadHours??'Use profile')+'"></label>'+
        '<label class="omega-rescc-field"><span>Unloading (hours)</span><input class="omega-rescc-input" type="number" name="unloadHours" min="0" step="any" value="'+esc(override.unloadHours??'')+'" placeholder="'+esc(base.unloadHours??'Use profile')+'"></label>'+
        '<div style="grid-column:1/-1">'+'<button type="submit" class="omega-rescc-button">Save fleet profile</button>'+'</div></form>',
        '<div class="omega-rescc-grid2">'+kv('Fleet count',count===''?'Unknown':count)+kv('Payload per unit',payload)+kv('Speed',speed,' km/h')+kv('Load / unload',String(loadHours)+' / '+String(unloadHours)+' h')+
        kv('Calculated capacity / day',calculated&&calculated.capacityPerDay!=null?calculated.capacityPerDay:'Unavailable')+
        kv('Units needed for 10,000 tonnes',calculated&&calculated.requiredVehicleCount!=null?calculated.requiredVehicleCount:'Unavailable')+
        kv('Trip time',calculated&&calculated.travelDays!=null?calculated.travelDays+' days':'Unavailable')+
        kv('Fleet sufficiency',calculated&&calculated.fleetSufficiency!==null?(calculated.fleetSufficiency?'Sufficient':'Insufficient'):'Unknown')+'</div>');
    }).join(''):empty('No registered mine/site is available for this country.');
    const fleetSection='<h3 class="omega-rescc-section-title">Country, warehouse and mine transport fleet</h3>'+
      '<p class="omega-rescc-note">Configure known available counts at the raw warehouse or a mine. Unknown fleet counts stay unknown; warehouse-to-factory movement uses the shared shipment ledger, route capacity and ETA. Individual vehicle registration IDs are not required.</p>'+
      '<form data-form="logistics-fleet-site" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0 14px">'+
      '<label style="flex:1;min-width:220px"><span style="display:block;margin-bottom:5px">Raw warehouse / mine / site</span><select name="siteId" class="omega-rescc-input" required>'+siteOptions+'</select></label>'+
      '<button type="submit" class="omega-rescc-button">Open endpoint</button></form>'+
      (chosenSite?'<div class="omega-rescc-metrics"><div><span>Selected endpoint</span><strong>'+esc(chosenSite.siteName||chosenSite.name||chosenSite.siteId)+'</strong></div><div><span>Transport types</span><strong>5</strong></div><div><span>Configured profiles</span><strong>'+number(Object.values(fleetRows).filter(row=>row&&row.count!==undefined&&row.count!==null).length)+'</strong></div></div>'+
        '<p class="omega-rescc-note">'+(isWarehouseFleetEndpoint?'Warehouse corridor and ETA are calculated per dispatched batch; unrecorded coordinates remain scenario estimates.':
          'Route calculation: '+esc(fleetPreview&&fleetPreview.status||'CALCULATING')+(fleetPreview&&fleetPreview.reason?' · '+esc(fleetPreview.reason):'')+' · reference load 10,000 tonnes')+'</p>':'')+
      (fleetCards||empty('No fleet modes can be configured yet.'));
    const batchCards=batches.map(batch=>{
      const id=batch.batchId,rid=batch.resourceId||batch.materialIdentity||'',qty=batch.rawWarehouseAvailableQuantity,warehouse=rawWarehouseId;
      const compatible=matchingAssets(country,rid).filter(a=>a&&(a.id||a.assetId||a.factoryId||a.projectId)),ids=compatible.map(a=>a.id||a.assetId||a.factoryId||a.projectId);
      return card(id||'Unidentified batch',rid||'Resource not recorded','<div class="omega-rescc-grid2">'+kv('Quantity',qty)+kv('Unit',batch.unit)+kv('Warehouse',warehouse)+kv('Compatible factories',ids.length)+'</div>',
        actionButton('plan-shipment','Preview warehouse-to-factory route',{'batch-id':id,'resource-id':rid,quantity:qty,unit:batch.unit||'','warehouse-id':warehouse,'factory-ids':ids.join(',')},!(id&&rid&&warehouse&&ids.length&&g.Omega&&g.Omega.ResourceLogisticsRuntime&&g.Omega.ResourceLogisticsRuntime.planFromFactoryInput)));
    }).join('');
    const routes=siteRouteRows(country,sites),routeCards=routes.slice(0,200).map(x=>card(x.routeName||x.routeId||'Saved route profile','PROFILE ONLY · NOT DISPATCHED',
      '<div class="omega-rescc-grid2">'+kv('Route ID',x.routeId)+kv('Site',x.siteName)+kv('Site ID',x.siteId)+kv('Transport mode',x.mode)+kv('From',x.from)+kv('To',x.to)+kv('Distance (km)',x.distanceKm)+kv('Route authority',x.authority)+'</div>'+
      '<p class="omega-rescc-note">A saved route definition is not a shipment or proof that material moved.</p>','')).join('');
    const shipmentCards=shipments.slice(-100).reverse().map(s=>{
      const route=s.route&&typeof s.route==='object'?s.route:{};
      const legs=Array.isArray(route.legs)?route.legs:[];
      const legSummary=legs.map((leg,index)=>String(index+1)+'. '+String(leg.transportMode||leg.mode||'UNKNOWN')+
        ' · '+number(leg.distanceKm??leg.estimatedDistanceKm,' km')+
        (leg.vehicleCount!=null?' · '+number(leg.vehicleCount)+' units':'')).join(' → ');
      const source=s.sourceWarehouseId||s.warehouseId||s.siteId||'NOT_RECORDED';
      return card(s.shipmentId||s.routeId||'Shipment',s.status||s.deliveryStatus||'STATUS NOT RECORDED',
        '<div class="omega-rescc-grid2">'+kv('Shipment type',s.shipmentType||'NOT_RECORDED')+
        kv('Resource',s.resourceId)+kv('Quantity',s.quantity)+kv('Source warehouse / site',source)+
        kv('Destination factory',s.factoryId)+kv('Transport mode',route.transportMode||s.transportMode)+
        kv('Distance (km)',route.totalDistanceKm)+kv('ETA turn',s.etaTurn??(s.timing&&s.timing.etaTurn))+
        kv('Route authority',route.distanceAuthority||s.provenance?.authority||'NOT_RECORDED')+'</div>'+
        (legSummary?'<p class="omega-rescc-note">Transport legs: '+esc(legSummary)+'</p>':'')+
        (s.blockReason||s.reason?'<div class="omega-rescc-warning">'+esc(s.blockReason||s.reason)+'</div>':''),'');
    }).join('');
    const legacyPlanCards=legacyPlans.slice(-100).reverse().map(s=>card(s.batchId||s.routeId||s.shipmentId||'Legacy route plan','LEGACY PLAN · NOT A SHIPMENT',
      '<div class="omega-rescc-grid2">'+kv('Resource',s.resourceId)+kv('Quantity',s.quantity)+kv('Factory',s.factoryId)+kv('Recorded status',s.status||s.deliveryStatus||'UNKNOWN')+kv('Route ID',s.routeId||'NOT_RECORDED')+'</div><p class="omega-rescc-note">Historical preview record only. It is not delivery proof and is excluded from live shipment state.</p>','')).join('');
    return '<div class="omega-rescc-metrics"><div><span>Available raw batches</span><strong>'+number(batches.length)+'</strong></div><div><span>Factories in state</span><strong>'+number(factories.length)+'</strong></div><div><span>Saved site routes</span><strong>'+number(routes.length)+'</strong></div></div>'+
      fleetSection+
      '<p class="omega-rescc-note">Route previews do not reserve or move stock. Live shipment status comes only from the Industrial Network transaction ledger.</p>'+
      '<h3 class="omega-rescc-section-title">Available warehouse batches</h3>'+(batchCards||empty('No physical batch is recorded for shipment planning.'))+
      '<h3 class="omega-rescc-section-title">Saved route profiles from existing data files</h3>'+(routeCards||empty('No saved route definition is recorded for this country.'))+
      '<h3 class="omega-rescc-section-title">Actual shipment state</h3>'+(shipmentCards||empty('No shipments have been dispatched by the Industrial Network.'))+
      (legacyPlanCards?'<h3 class="omega-rescc-section-title">Legacy route plan history</h3>'+legacyPlanCards:'');
  }
  function factoryVisual(type, label) {
    const visualCatalog = g.OmegaFactoryVisualCatalog;
    if (visualCatalog && typeof visualCatalog.render === 'function') return visualCatalog.render(type, label);
    const text = String(label || type || 'Factory');
    return '<span class="omega-factory-visual" data-factory-type="' + esc(type) +
      '" data-factory-label="' + esc(text) + '" role="img" aria-label="' + esc(text) +
      '" title="' + esc(text) + '"></span>';
  }
  function panelIndustrial(country){
    const network = g.Omega && g.Omega.ResourceIndustrialNetwork;
    const diag = network && network.diagnostics ? network.diagnostics(country) : null;
    const pipeline = network && network.gameplayPipelineDiagnostics ? network.gameplayPipelineDiagnostics(country) : null;
    const perCountry = pipeline && Array.isArray(pipeline.perCountry)
      ? pipeline.perCountry.find(x => normaliseCountry(x.countryId) === activeCountry(country)) : null;
    const catalog = g.OmegaResourceIndustrialCatalogData || (g.Omega && g.Omega.ResourceIndustrialCatalogData) || {};
    const factoryAudit = network && typeof network.factoryCatalogDiagnostics === 'function' ? network.factoryCatalogDiagnostics() : null;
    const utilityAudit = network && typeof network.factoryUtilityDiagnostics === 'function' ? network.factoryUtilityDiagnostics(country) : null;
    const profiles = catalog.factoryProfiles && typeof catalog.factoryProfiles === 'object' ? catalog.factoryProfiles : {};
    const recipes = catalog.downstreamFactoryRecipes && typeof catalog.downstreamFactoryRecipes === 'object' ? catalog.downstreamFactoryRecipes : {};
    const categories = Array.isArray(catalog.factoryCatalogPolicy && catalog.factoryCatalogPolicy.categoryOrder)
      ? catalog.factoryCatalogPolicy.categoryOrder : [];
    const r = resourceBucket(country);
    const econ = bucket('economy', country);
    const industrialState = r.industrialNetwork || {};
    const flows = Array.isArray(industrialState.siteFlowLedger) ? industrialState.siteFlowLedger :
      (Array.isArray(r.siteFlows) ? r.siteFlows : (Array.isArray(r.siteFlowLedger) ? r.siteFlowLedger : (Array.isArray(r.extractionFlows) ? r.extractionFlows : [])));
    const projects = Array.isArray(industrialState.projects) ? industrialState.projects : (Array.isArray(econ.projects) ? econ.projects : []);
    const contracts = Array.isArray(industrialState.technologyContracts) ? industrialState.technologyContracts : [];
    const assets = Array.isArray(econ.productionAssets) ? econ.productionAssets : [];
    const factoryBaselineRuntime = g.OmegaCountryFactoryStartingBaselineV1 ||
      (g.Omega && g.Omega.CountryFactoryStartingBaselineV1) || null;
    let factoryRegistry = null;
    try {
      if (factoryBaselineRuntime && typeof factoryBaselineRuntime.getCountryFactoryRegistry === 'function') {
        factoryRegistry = factoryBaselineRuntime.getCountryFactoryRegistry(country);
      }
    } catch (_) { factoryRegistry = null; }
    const employmentApi = network && typeof network.reconcileFactoryEmployment === 'function' ? network.reconcileFactoryEmployment(country) : null;
    const employment = econ.factoryEmployment && typeof econ.factoryEmployment === 'object' ? econ.factoryEmployment : {};
    const stages = perCountry && perCountry.stages || {}, sites = siteRows(country);
    function countryFactoryTypeCount(type) {
      const key = normalizeFactoryType(type, catalog) || String(type || '').toUpperCase();
      const matching = assets.filter(function (asset) {
        return normalizeFactoryType(asset && (asset.factoryType || asset.type || asset.facilityType || ''), catalog) === key;
      });
      const active = matching.filter(function (asset) {
        return !['DECOMMISSIONED','DESTROYED','UNDER_CONSTRUCTION'].includes(String(asset.status || '').toUpperCase());
      });
      const row = factoryRegistry && Array.isArray(factoryRegistry.registry)
        ? factoryRegistry.registry.find(function (item) {
            return normalizeFactoryType(item && item.factoryType, catalog) === key;
          }) : null;
      if (!row || factoryRegistry.status !== 'READY') return active.length;
      if (factoryRegistry.runtimeRegistered === true) {
        const liveCount = Number(factoryRegistry.liveFactoryTypeCounts && factoryRegistry.liveFactoryTypeCounts[key]);
        return Number.isFinite(liveCount) && liveCount >= 0 ? liveCount : 0;
      }
      const baselineCount = Math.max(0, Number(row.startingCount) || 0);
      const builtCount = active.filter(function (asset) {
        return String(asset.sourceType || '').toUpperCase() !== 'COUNTRY_STARTING_FACTORY_BASELINE';
      }).length;
      return baselineCount + builtCount;
    }
    const countryFactoryCount = Object.keys(profiles).reduce(function (total, type) {
      return total + countryFactoryTypeCount(type);
    }, 0);
    const factoryCardsByType = Object.create(null);
    const factoryCards = assets.map(function (asset) {
      const id = String(asset.id || asset.assetId || asset.projectId || 'FACTORY_ID_NOT_RECORDED');
      const type = normalizeFactoryType(asset.factoryType || asset.type || asset.facilityType || 'FACTORY_TYPE_NOT_RECORDED', catalog);
      const profile = profiles[type] || {};
      const recipeId = asset.recipeId || profile.defaultRecipeId || 'RECIPE_NOT_RECORDED';
      const stock = asset.inputInventory && typeof asset.inputInventory === 'object' ? asset.inputInventory : {};
      const stockRows = Object.entries(stock).filter(function (pair) { return Number(pair[1]) > 0; })
        .map(function (pair) { return kv(pair[0], number(pair[1])); }).join('');
      const factoryRuns = industrialState.factoryRuntime && typeof industrialState.factoryRuntime === 'object' ? industrialState.factoryRuntime : {};
      const lastRun = factoryRuns[id] || null;
      const last = lastRun && (lastRun.transactionId || lastRun.turn) || asset.lastProductionTransactionId || asset.lastProductionTurn || 'No production transaction recorded';
      const lastOutputs = lastRun && (lastRun.outputQuantities || lastRun.outputs) || 'NOT_RECORDED';
      const health = asset.productionHealth && typeof asset.productionHealth === 'object' ? asset.productionHealth : {};
      const healthStatus = String(health.status || 'NOT_RECORDED').toUpperCase();
      const iconAlertClass = healthStatus === 'STOPPED' ? 'omega-rescc-factory-icon-wrap--stopped' :
        healthStatus === 'REDUCED' ? 'omega-rescc-factory-icon-wrap--partial' : 'omega-rescc-factory-icon-wrap--normal';
      const productivityPct = Number.isFinite(Number(health.productivityPct)) ? Number(health.productivityPct) : 0;
      const activeCycle = industrialState.factoryProductionCycles && industrialState.factoryProductionCycles[id] || null;
      const cycleLine = activeCycle && ['IN_PROGRESS','PAUSED'].includes(String(activeCycle.status || '').toUpperCase())
        ? (String(activeCycle.status).toUpperCase() === 'PAUSED' ? 'Paused · ' : 'Producing · ') +
          number(activeCycle.productionQuantity, ' units/cycle') + ' · completes ' + String(activeCycle.finishDate || 'date unavailable')
        : 'No active production cycle';
      const missingLine = Array.isArray(health.missingInputs) && health.missingInputs.length
        ? health.missingInputs.map(function (x) { return String(x.resourceId || 'input') + (x.available != null ? ' (' + number(x.available) + ')' : ''); }).join(', ')
        : (health.reason || 'No production warning recorded');
      const renderedCard = card(String(profile.name || type) + ' · ' + id, asset.status || 'STATUS_NOT_RECORDED',
        '<div class="omega-rescc-factory-head"><span class="omega-rescc-factory-icon-wrap ' + iconAlertClass + '" title="' + esc(healthStatus + ' · Productivity ' + productivityPct + '%') + '">' +
          factoryVisual(type, profile.name || type) + '<span class="omega-rescc-factory-alert-lamp" aria-hidden="true"></span></span><span>' + esc(type) + '</span></div>' +
        '<div class="omega-rescc-grid2">' + kv('Recipe', recipeId) + kv('Capacity/day', number(asset.capacityPerDay ?? asset.capacity ?? asset.productionCapacity)) +
        kv('Jobs filled', number(asset.employment && asset.employment.jobsFilled)) + kv('Job slots', number((asset.employment && asset.employment.jobsSupported) ?? (profile.employment && profile.employment.jobsPerFactory))) +
        kv('Core operating crew', number((asset.employment && asset.employment.coreOperatingCrew) ?? (profile.employment && profile.employment.coreOperatingCrew))) +
        kv('Other direct roles', number((asset.employment && asset.employment.additionalDirectStaffSlots) ?? (profile.employment && profile.employment.additionalDirectStaffSlots))) +
        kv('Vacancies', number(asset.employment && asset.employment.vacancies)) + kv('Location', asset.locationNodeKey || 'Not recorded') +
        kv('Productivity', number(productivityPct, '%')) + kv('Production cycle', cycleLine) +
        kv('Input warning', healthStatus === 'STOPPED' || healthStatus === 'REDUCED' ? missingLine : 'None') +
        kv('Last production', last) + kv('Latest output quantities', shortJson(lastOutputs)) + '</div>' +
        '<h4 class="omega-rescc-section-title">Factory input stock</h4>' +
        (stockRows ? '<div class="omega-rescc-grid2">' + stockRows + '</div>' : empty('No tracked input stock is currently recorded.')) +
        (Array.isArray(asset.inputBatchLots) && asset.inputBatchLots.length ? '<div class="omega-rescc-muted">Tracked input lots: ' + number(asset.inputBatchLots.length) + '</div>' : '') +
        '<div class="omega-rescc-muted">' + esc(profile.authority || asset.authority || 'PROFILE_AUTHORITY_NOT_RECORDED') + '</div>', '');
      if (!factoryCardsByType[type]) factoryCardsByType[type] = [];
      factoryCardsByType[type].push(renderedCard);
      return renderedCard;
    }).join('');
    const catalogCards = categories.map(function (category) {
      const rows = Object.entries(profiles).filter(function (pair) { return pair[1] && pair[1].category === category; });
      if (!rows.length) return '';
      const contents = rows.map(function (pair) {
        const type = pair[0], profile = pair[1];
          const recipeIds = Array.isArray(profile.recipeIds) ? profile.recipeIds : [];
        const recipeCount = recipeIds.length || Object.values(catalog.processingRules || {}).filter(function (r) { return r && r.factoryType === type; }).length;
        const recipeRows = [];
        recipeIds.forEach(function (id) {
          const recipe = recipes[id];
          if (recipe) recipeRows.push({ id: id, recipe: recipe, requirementKey: id, kind: 'DOWNSTREAM' });
        });
        Object.entries(catalog.processingRules || {}).forEach(function (pair) {
          if (!pair[1] || String(pair[1].factoryType || '').toUpperCase() !== type) return;
          if (recipeRows.some(function (row) { return row.kind === 'PROCESSING' && row.id === pair[0]; })) return;
          recipeRows.push({ id: pair[0], recipe: pair[1], requirementKey: 'PROCESSING:' + pair[0], kind: 'PROCESSING' });
        });
        const recipeList = recipeRows.map(function (entry) {
          const id = entry.id, recipe = entry.recipe || {};
          const requirements = network && typeof network.factoryProductionRequirements === 'function'
            ? network.factoryProductionRequirements(type, entry.requirementKey) : null;
          const capacity = Number(profile.defaultCapacityPerDay) || 0;
          const inputs = recipe.inputs && typeof recipe.inputs === 'object' ? recipe.inputs : {};
          const outputs = recipe.outputs && typeof recipe.outputs === 'object' ? recipe.outputs : {};
          const inputUnit = recipe.inputUnit || 'SIMULATION_RESOURCE_UNIT';
          const outputUnit = recipe.outputUnit || 'SIMULATION_RESOURCE_UNIT';
          const cycleDays = Number(recipe.cycleDays);
          const cycleTimeUnit = String(recipe.cycleTimeUnit || catalog.factoryCatalogPolicy && catalog.factoryCatalogPolicy.recipeTimeUnit || 'IN_GAME_DAYS').toUpperCase();
          const quantityBasis = String(recipe.quantityBasis || catalog.factoryCatalogPolicy && catalog.factoryCatalogPolicy.quantityBasis || 'PER_SIMULATION_PRODUCTION_UNIT').toUpperCase();
          const modeledDailyScale = Number.isFinite(cycleDays) && cycleDays > 0 && capacity > 0 &&
            cycleTimeUnit === 'IN_GAME_DAYS' && quantityBasis === 'PER_SIMULATION_PRODUCTION_UNIT'
            ? capacity / cycleDays : null;
          const fallbackDaily = function (source) {
            if (modeledDailyScale === null) return {};
            return Object.fromEntries(Object.entries(source).map(function (pair) {
              const coefficient = Number(pair[1]);
              return [pair[0], Number.isFinite(coefficient) && coefficient > 0
                ? Number((coefficient * modeledDailyScale).toFixed(6)) : null];
            }));
          };
          const dailyInputs = requirements && requirements.status === 'READY'
            ? (requirements.modeledAverageDailyInputs || {}) : fallbackDaily(inputs);
          const dailyOutputs = requirements && requirements.status === 'READY'
            ? (requirements.modeledAverageDailyOutputs || {}) : fallbackDaily(outputs);
          const inputRows = Object.entries(inputs).map(function (pair) {
            return esc(pair[0]) + ': ' + number(pair[1], ' ' + inputUnit);
          }).join(', ') || 'NOT_RECORDED';
          const outputRows = Object.entries(outputs).map(function (pair) {
            return esc(pair[0]) + ': ' + number(pair[1], ' ' + outputUnit);
          }).join(', ') || 'NOT_RECORDED';
          const dailyInputRows = Object.entries(dailyInputs).map(function (pair) {
            return esc(pair[0]) + ': ' + number(pair[1], ' ' + inputUnit + '/day');
          }).join(', ') || 'NOT_RECORDED';
          const dailyOutputRows = Object.entries(dailyOutputs).map(function (pair) {
            return esc(pair[0]) + ': ' + number(pair[1], ' ' + outputUnit + '/day');
          }).join(', ') || 'NOT_RECORDED';
          const powerDaily = requirements && requirements.utilities ? requirements.utilities.electricityMWhPerDay :
            (profile.utilities && profile.utilities.electricityMWhPerDay);
          const waterDaily = requirements && requirements.utilities ? requirements.utilities.waterM3PerDay :
            (profile.utilities && profile.utilities.waterM3PerDay);
          const powerPerUnit = requirements && requirements.utilities ? requirements.utilities.electricityMWhPerProductionUnit :
            (capacity > 0 && powerDaily != null ? Number(powerDaily) / capacity : null);
          const waterPerUnit = requirements && requirements.utilities ? requirements.utilities.waterM3PerProductionUnit :
            (capacity > 0 && waterDaily != null ? Number(waterDaily) / capacity : null);
          const cycleMode = requirements && requirements.processing ? requirements.processing.runtimeTimingMode :
            (catalog.factoryCatalogPolicy && catalog.factoryCatalogPolicy.recipeTimingRuntimeBehavior);
          return '<li><strong>' + esc(id) + '</strong>' +
            '<div class="omega-rescc-grid2">' +
            kv('Inputs per production unit', inputRows) + kv('Outputs and by-products per production unit', outputRows) +
            kv('Rated daily input at capacity · cycle-adjusted average', dailyInputRows) +
            kv('Rated daily output at capacity · cycle-adjusted average', dailyOutputRows) +
            kv('Declared recipe cycle time', number(recipe.cycleDays, ' in-game days')) +
            kv('Power per production unit (MWh)', number(powerPerUnit)) + kv('Water per production unit (m³)', number(waterPerUnit)) +
            '</div><div class="omega-rescc-muted">' + esc(cycleMode || 'CYCLE_TIMING_MODE_NOT_RECORDED') +
            ' · Quantity basis: ' + esc(recipe.quantityBasis || 'PER_SIMULATION_PRODUCTION_UNIT') + '</div></li>';
        }).join('');
        return '<article class="omega-rescc-factory-catalog-row"><div class="omega-rescc-factory-head">' + factoryVisual(type, profile.name || type) + '<strong>' + esc(profile.name || type) + '</strong><span class="omega-rescc-factory-type">' + esc(type) + '</span></div>' +
          '<div class="omega-rescc-grid2">' + kv('Factories', number(countryFactoryTypeCount(type))) +
          kv('Build cost', number(profile.constructionCost, ' game units')) + kv('Build time', formatDuration(profile.constructionDays)) +
          kv('Capacity/day', number(profile.defaultCapacityPerDay)) + kv('Workers', number((Number(profile.workforce && profile.workforce.operators) || 0) + (Number(profile.workforce && profile.workforce.engineers) || 0))) +
          kv('Jobs per factory', number(profile.employment && profile.employment.jobsPerFactory)) +
          kv('Core operators + engineers', number(profile.employment && profile.employment.coreOperatingCrew)) +
          kv('Other direct job slots', number(profile.employment && profile.employment.additionalDirectStaffSlots)) +
          kv('Job role breakdown', Object.entries(profile.employment && profile.employment.jobBreakdown || {}).map(function (pair) { return pair[0] + ': ' + number(pair[1]); }).join(', ') || 'NOT_RECORDED') +
          kv('Construction materials', Object.entries(profile.constructionMaterials || {}).map(function (pair) { return pair[0] + ': ' + number(pair[1]) + ' ' + String(profile.constructionMaterialUnit || 'SIMULATION_RESOURCE_UNIT'); }).join(', ') || 'NOT_RECORDED') +
          kv('Power (MWh/day)', number(profile.utilities && profile.utilities.electricityMWhPerDay)) + kv('Water (m³/day)', number(profile.utilities && profile.utilities.waterM3PerDay)) +
          kv('Infrastructure', Array.isArray(profile.requiredInfrastructure) ? profile.requiredInfrastructure.join(', ') : 'NOT_RECORDED') +
          kv('Technology', Array.isArray(profile.requiredTechnologyIds) && profile.requiredTechnologyIds.length ? profile.requiredTechnologyIds.join(', ') : 'No technology gate recorded') +
          kv('Recipes', recipeCount) + kv('Data authority', profile.authority || 'NOT_RECORDED') + '</div>' +
          (recipeList ? '<details class="omega-rescc-factory-recipes"><summary>Recipe details (' + recipeIds.length + ')</summary><ul>' + recipeList + '</ul></details>' : '') +
          (factoryCardsByType[type] && factoryCardsByType[type].length
            ? '<div class="omega-rescc-factory-instances">' + factoryCardsByType[type].join('') + '</div>' : '') +
          '<div class="omega-rescc-muted">Build cost, BOM, staffing, recipe ratios, capacity and utility use are simulation values, not certified plant engineering data. Production output is committed only when the in-game cycle finish date is reached; shortages pause the cycle.</div></article>';
      }).join('');
      return '<details class="omega-rescc-factory-category"><summary>' + esc(category.replace(/_/g, ' ')) + ' · ' + rows.length + ' factory types</summary>' + contents + '</details>';
    }).join('');
    const utilityPanel = utilityAudit ? card('Industrial utility balances', utilityAudit.status,
      '<div class="omega-rescc-grid2">' +
      kv('Power supply', utilityAudit.electricityMWhPerDay == null ? 'Not recorded' : number(utilityAudit.electricityMWhPerDay, ' MWh/day')) +
      kv('Power used this turn', number(utilityAudit.electricity && utilityAudit.electricity.usedThisTurn, ' MWh')) +
      kv('Power available this turn', utilityAudit.electricity && utilityAudit.electricity.availableThisTurn == null ? 'Not recorded' : number(utilityAudit.electricity && utilityAudit.electricity.availableThisTurn, ' MWh')) +
      kv('Industrial water supply', utilityAudit.waterM3PerDay == null ? 'Not recorded' : number(utilityAudit.waterM3PerDay, ' m³/day')) +
      kv('Water used this turn', number(utilityAudit.water && utilityAudit.water.usedThisTurn, ' m³')) +
      kv('Water available this turn', utilityAudit.water && utilityAudit.water.availableThisTurn == null ? 'Not recorded' : number(utilityAudit.water && utilityAudit.water.availableThisTurn, ' m³')) +
      kv('Transport capacity usage', Object.entries(utilityAudit.transportCapacity || {}).map(function (pair) {
        return pair[0] + ': ' + number(pair[1].usedThisTurn) + ' / ' + number(pair[1].capacityPerTurn);
      }).join(' · ')) +
      kv('Workforce status', utilityAudit.workforce && utilityAudit.workforce.status || 'NOT_RECORDED') +
      '</div><div class="omega-rescc-muted">Supply is counted only from completed in-game utility projects or explicit game state. Missing supply remains Not recorded, never a fabricated zero-balance source.</div>', '') : empty('Industrial utility ledger is unavailable.');
    const utilityProjectForm = '<form class="omega-rescc-form" data-search-item data-form="factory-utility-project"><h3>Build utility supply for this country</h3>' +
      '<div class="omega-rescc-formgrid">' +
      '<label>Utility type<select name="infrastructureType"><option value="power">Power supply · MWh/day</option><option value="water">Industrial water · m³/day</option></select></label>' +
      '<label>Added supply per day<input name="capacityPerDay" type="number" min="1" step="1" required value="5000"></label>' +
      '<label>Construction time (days)<input name="buildDays" type="number" min="30" step="1" required value="180"></label></div>' +
      '<button class="omega-rescc-button" type="submit">Start utility infrastructure project</button>' +
      '<p class="omega-rescc-muted">Completing this project adds recorded supply to the selected country. Values are simulation-only and the project does not fabricate utilities before completion.</p></form>';
    return (diag ? diagnosticCard('Country industrial network diagnostics', diag) : empty('Industrial network runtime is unavailable.')) +
      utilityPanel + utilityProjectForm +
      (factoryAudit ? diagnosticCard('Canonical factory catalog integrity', factoryAudit) : '') +
      (perCountry ? diagnosticCard('End-to-end site pipeline state', perCountry) : '') +
      '<div class="omega-rescc-metrics"><div><span>Factory types</span><strong>' + number(factoryAudit && factoryAudit.factoryTypeCount) + '</strong></div><div><span>Factories</span><strong>' + number(countryFactoryCount) + '</strong></div><div><span>Unemployed people</span><strong>' + number(employment.unemployedCount ?? econ.unemploymentCount) + '</strong></div><div><span>Jobs filled</span><strong>' + number(employment.jobsFilled) + '</strong></div><div><span>Job vacancies</span><strong>' + number(employment.vacancies) + '</strong></div><div><span>Country site profiles</span><strong>' + number(sites.length) + '</strong></div><div><span>Dispatched shipments</span><strong>' + number(perCountry && perCountry.dispatched) + '</strong></div><div><span>Processed flows</span><strong>' + number(perCountry && perCountry.processed) + '</strong></div></div>' +
      '<p class="omega-rescc-note">Employment: ' + esc(employment.status || employmentApi && employmentApi.status || 'NOT_RECORDED') + ' · ' + esc(employment.labourForceAuthority || 'LABOUR_FORCE_NOT_RECORDED') + ' · simulated job capacity; actual hires are capped by the recorded/estimated unemployed pool. Unknown baseline values stay unavailable rather than being treated as zero.</p>' +
      '<h3 class="omega-rescc-section-title">Factories</h3>' +
      (catalogCards || empty('Factory information is not available for this country.')) +
      '<h3 class="omega-rescc-section-title">Observed flow ledger</h3>' + (flows.length ? statusRows(flows) : empty('No site execution or flow records are present in this country runtime.')) +
      '<h3 class="omega-rescc-section-title">Construction projects</h3>' + statusRows(projects) +
      '<h3 class="omega-rescc-section-title">Technology project contracts</h3>' + statusRows(contracts) +
      (Object.keys(stages).length ? diagnosticCard('Pipeline stage counts', stages) : '');
  }
  function panelMarket(country) {
    const market = g.OmegaGlobalMarket || g.Omega && g.Omega.GlobalMarket;
    if (!market || !market.quote) return empty('Global market runtime is unavailable; no price is fabricated.');

    // Read the latest published market snapshot. Opening or changing a UI selection
    // must never trigger a synchronous world-wide market rebuild.
    const books = g.__OmegaMarketBooks && typeof g.__OmegaMarketBooks === 'object'
      ? g.__OmegaMarketBooks : {};
    // Reuse the catalog while the authoritative market snapshot and canonical catalogs
    // are unchanged. Product selection must not rescan all 197 countries.
    const resourceCatalogRef = g.ResourceMinistryEngine && g.ResourceMinistryEngine.resourceTypes || null;
    const industrialCatalogRef = g.OmegaResourceIndustrialCatalogData || g.Omega && g.Omega.ResourceIndustrialCatalogData ||
      g.OmegaResourceIndustrialNetwork && g.OmegaResourceIndustrialNetwork.catalog || null;
    let catalog = marketCatalogCache;
    if (!catalog || marketCatalogCacheMarket !== market || marketCatalogCacheBooks !== books ||
        marketCatalogCacheResources !== resourceCatalogRef || marketCatalogCacheIndustrial !== industrialCatalogRef) {
      catalog = typeof market.productCatalog === 'function'
        ? market.productCatalog() : resources(country).map(function (row) {
            return Object.assign({}, row, { productType: 'RAW_RESOURCE', productRole: 'RAW_MATERIAL' });
          });
      marketCatalogCache = catalog;
      marketCatalogCacheMarket = market;
      marketCatalogCacheBooks = books;
      marketCatalogCacheResources = resourceCatalogRef;
      marketCatalogCacheIndustrial = industrialCatalogRef;
    }
    const activeById = Object.create(null);
    Object.keys(books).forEach(function (bookId) {
      const key = String(bookId || '').trim().toLowerCase();
      const book = key && books[bookId] && typeof books[bookId] === 'object' ? books[bookId] : null;
      if (key && book) activeById[key] = { quote:book.clearing || null, orderBook:book.orders || {} };
    });

    const laneNames = {
      RAW_RESOURCE: { title: 'Raw Resources', art: 'assets/omega-global-market/raw-mining.svg' },
      FACTORY_PRODUCT: { title: 'Factory Products', art: 'assets/omega-global-market/factory-refinery.svg' },
      FOOD_PRODUCT: { title: 'Food Products', art: 'assets/omega-global-market/food-products.svg' }
    };
    if (!laneNames[selectedMarketLane]) selectedMarketLane = 'RAW_RESOURCE';
    const marketProductRoleOptions = [
      { id:'PRIMARY_OUTPUT', label:'Primary Product' },
      { id:'CO_PRODUCT', label:'Co-product' },
      { id:'BY_PRODUCT', label:'By-product' }
    ];
    if (!marketProductRoleOptions.some(function (item) { return item.id === selectedMarketProductRole; })) {
      selectedMarketProductRole = 'PRIMARY_OUTPUT';
    }
    function isFoodMarketProduct(row) {
      if (!row || row.productType !== 'FACTORY_PRODUCT') return false;
      const id = String(row.id || row.productId || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
      const factories = Array.isArray(row.sourceFactoryTypes) ? row.sourceFactoryTypes.join(' ') : '';
      return id === 'PROCESSED_FOOD' ||
        (/FOOD_PROCESSING_COLD_CHAIN|FOOD_PROCESSING/.test(String(factories).toUpperCase()) && row.productRole === 'PRIMARY_OUTPUT');
    }

    const registry = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge;
    let countryDataset = null;
    try {
      countryDataset = registry && typeof registry.getDataset === 'function'
        ? registry.getDataset('countries.json') : null;
    } catch (_) {}
    if (marketCountryIndexDataset !== countryDataset || !marketCountryIndexCache) {
      const countryRows = [];
      if (Array.isArray(countryDataset)) countryRows.push.apply(countryRows, countryDataset);
      else if (Array.isArray(countryDataset && countryDataset.countries)) countryRows.push.apply(countryRows, countryDataset.countries);
      else if (Array.isArray(countryDataset && countryDataset.data)) countryRows.push.apply(countryRows, countryDataset.data);
      const nextCountryIndex = Object.create(null);
      countryRows.forEach(function (row) {
        if (!row) return;
        [row.iso2, row.iso3, row.code, row.countryCode, row.id].forEach(function (key) {
          const token = String(key || '').trim().toUpperCase();
          if (token) nextCountryIndex[token] = row;
        });
      });
      marketCountryIndexDataset = countryDataset;
      marketCountryIndexCache = nextCountryIndex;
    }
    const countryIndex = marketCountryIndexCache;

    function countryMeta(countryCode) {
      const key = String(countryCode || '').trim().toUpperCase();
      let row = countryIndex[key] || null;
      if (!row) {
        try {
          const registry = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge;
          const resolved = registry && typeof registry.resolveCountry === 'function'
            ? registry.resolveCountry(key) : null;
          if (resolved && typeof resolved === 'object') row = resolved;
        } catch (_) {}
      }
      const iso2 = String(row && (row.iso2 || row.code || row.countryCode) ||
        (key.length === 2 ? key : '')).trim().toUpperCase();
      let flag = '';
      if (/^[A-Z]{2}$/.test(iso2)) {
        flag = String.fromCodePoint(127397 + iso2.charCodeAt(0), 127397 + iso2.charCodeAt(1));
      }
      return {
        code: key,
        name: String(row && (row.name || row.countryName || row.officialName || row.displayName) || key || 'Unknown country'),
        flag: flag
      };
    }

    function marketNumber(value, suffix) {
      if (value === null || value === undefined || value === '') return '—';
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return esc(value);
      return numeric.toLocaleString('en-US', { maximumFractionDigits: 2 }) + (suffix || '');
    }
    function historyValues(history) {
      return (Array.isArray(history) ? history : []).filter(function (point) {
        return point && point.clearingPriceUsd !== null && point.clearingPriceUsd !== undefined &&
          Number.isFinite(Number(point.clearingPriceUsd)) &&
          point.priceDiscovery !== 'REFERENCE_ONLY' && point.referenceLiquidity !== true;
      }).slice(-48);
    }
    function sparkline(history, colour) {
      const values = historyValues(history).map(function (point) { return Number(point.clearingPriceUsd); });
      if (values.length < 2) return '<span class="omega-market-no-trend" aria-label="No recorded trend">—</span>';
      const low = Math.min.apply(null, values), high = Math.max.apply(null, values), span = high - low || 1;
      const points = values.map(function (value, index) {
        const x = 3 + index / (values.length - 1) * 92;
        const y = 25 - ((value - low) / span) * 20;
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
      return '<svg class="omega-market-sparkline" viewBox="0 0 100 28" role="img" aria-label="Recorded price history">' +
        '<polyline points="' + points + '" fill="none" stroke="' + colour + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline></svg>';
    }
    function productIcon(row, large) {
      const id = String(row.id || row.productId || row.resourceId || '').trim();
      const label = String(row.name || id);
      const cacheKey = id.toLowerCase() + '|' + label;
      const industry = g.OmegaUIV2Industry;
      let visual = '';
      if (industry && typeof industry.productIconVisualMarkup === 'function' && id) {
        let template = marketProductIconMarkupCache.get(cacheKey);
        if (!template) {
          try {
            visual = industry.productIconVisualMarkup(id, label, true);
            const tokenMatch = visual.match(/id="(fp-product-[0-9]+)-main"/);
            if (tokenMatch) visual = visual.replace(new RegExp(tokenMatch[1], 'g'), '__OMEGA_MARKET_PRODUCT_ICON__');
            template = visual;
            if (template) {
              marketProductIconMarkupCache.set(cacheKey, template);
              if (marketProductIconMarkupCache.size > 320) marketProductIconMarkupCache.delete(marketProductIconMarkupCache.keys().next().value);
            }
          } catch (_) { visual = ''; }
        } else visual = template;
        if (visual.indexOf('__OMEGA_MARKET_PRODUCT_ICON__') >= 0) {
          visual = visual.replace(/__OMEGA_MARKET_PRODUCT_ICON__/g, 'omega-market-product-' + (++marketProductIconRenderSequence));
        }
      }
      if (!visual) {
        const slug = id.toLowerCase().replace(/[_\\s]+/g, '-');
        const routes = Array.isArray(row.sourceFactoryTypes) ? row.sourceFactoryTypes : [];
        const route = String(routes[0] || '').trim().toLowerCase().replace(/[_\\s]+/g, '-');
        const path = row.productType === 'RAW_RESOURCE' && /^[a-z0-9-]+$/.test(slug)
          ? 'assets/omega-industrial-icons-v1/resources/' + slug + '.svg'
          : route && /^[a-z0-9-]+$/.test(route)
            ? 'assets/omega-industrial-icons-v1/factories/' + route + '.svg'
            : 'assets/omega-industrial-icons-v1/factories/generic-resource-processing-plant.svg';
        visual = '<img src="' + esc(path) + '" loading="lazy" decoding="async" alt="' + esc(label + ' icon') + '">';
      }
      return '<span class="omega-market-product-art' + (large ? ' is-large' : '') + '" role="img" aria-label="' + esc(label) + '">' + visual + '</span>';
    }
    function offerRows(rows, unit) {
      const safeRows = (Array.isArray(rows) ? rows : []).filter(function (order) {
        return order && Number(order.quantity) > 0 && order.referenceOnly !== true;
      }).slice(0, 8);
      if (!safeRows.length) return '<div class="omega-market-offer-empty">No verified seller offers are available for this product yet.</div>';
      return safeRows.map(function (order) {
        const meta = countryMeta(order.countryId);
        const offerId = String(order.offerId || order.id || '');
        return '<article class="omega-market-offer-row" data-market-offer="' + esc(offerId) + '">' +
          '<span class="omega-market-flag" aria-label="' + esc(meta.name) + '">' + esc(meta.flag || '◉') + '</span>' +
          '<strong class="omega-market-offer-country">' + esc(meta.name) + '</strong>' +
          '<span class="omega-market-offer-amount"><small>Amount</small><strong>' + marketNumber(order.quantity, unit ? ' ' + unit : '') + '</strong></span>' +
          '<span class="omega-market-offer-price"><small>Unit price</small><strong>' + marketNumber(order.price, order.currency ? ' ' + order.currency : '') + '</strong></span>' +
          '<div class="omega-market-offer-actions"><span>Respond to national needs in Country Intentions</span></div></article>';
      }).join('');
    }
    function orderRows(rows, side, unit) {
      const safeRows = (Array.isArray(rows) ? rows : []).filter(function (order) {
        return order && Number(order.quantity) > 0 && order.referenceOnly !== true;
      }).slice(0, 5);
      if (!safeRows.length) {
        return '<div class="omega-market-order-empty">No ' + (side === 'buy' ? 'buy orders' : 'executable sell offers') +
          ' are recorded for this commodity.</div>';
      }
      return safeRows.map(function (order) {
        const meta = countryMeta(order.countryId);
        const price = marketNumber(order.price, order.currency ? ' ' + order.currency : '');
        return '<div class="omega-market-order-row">' +
          '<span class="omega-market-flag" aria-label="' + esc(meta.name) + '">' + esc(meta.flag || '◉') + '</span>' +
          '<span class="omega-market-country">' + esc(meta.name) + '</span>' +
          '<strong>' + marketNumber(order.quantity, unit ? ' ' + unit : '') + '</strong>' +
          '<strong class="omega-market-order-price">' + price + '</strong></div>';
      }).join('');
    }
    function historyChart(history) {
      const points = historyValues(history);
      if (points.length < 2) {
        return '<div class="omega-market-history-empty">Historical clearing-price records are not available yet.</div>';
      }
      const values = points.map(function (point) { return Number(point.clearingPriceUsd); });
      const low = Math.min.apply(null, values), high = Math.max.apply(null, values), span = high - low || 1;
      const coords = values.map(function (value, index) {
        const x = 12 + index / (values.length - 1) * 776;
        const y = 88 - ((value - low) / span) * 70;
        return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
      });
      const line = coords.map(function (point, index) {
        return (index ? 'L' : 'M') + point.x + ' ' + point.y;
      }).join(' ');
      const circles = coords.filter(function (_, index) {
        return index === 0 || index === coords.length - 1 || index % Math.max(1, Math.floor(coords.length / 12)) === 0;
      }).map(function (point) {
        return '<circle cx="' + point.x + '" cy="' + point.y + '" r="2.8" fill="#25d8ff" stroke="#071a34" stroke-width="1.2"></circle>';
      }).join('');
      const area = line + ' L 788 96 L 12 96 Z';
      return '<svg class="omega-market-history-chart" viewBox="0 0 800 100" preserveAspectRatio="none" role="img" aria-label="Recorded clearing price history">' +
        '<defs><linearGradient id="omega-market-history-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12bdf5" stop-opacity=".36"></stop><stop offset="1" stop-color="#12bdf5" stop-opacity=".02"></stop></linearGradient></defs>' +
        '<path d="M0 18H800 M0 43H800 M0 68H800 M0 96H800" stroke="#1b4264" stroke-width=".8" fill="none"></path>' +
        '<path d="' + area + '" fill="url(#omega-market-history-fill)"></path>' +
        '<path d="' + line + '" fill="none" stroke="#16cfff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>' +
        circles + '</svg>';
    }

    const laneMeta = laneNames[selectedMarketLane];
    let products = (Array.isArray(catalog) ? catalog : []).filter(function (row) {
      if (!row || !(row.id || row.productId || row.resourceId)) return false;
      if (selectedMarketLane === 'RAW_RESOURCE') return row.productType === 'RAW_RESOURCE';
      if (selectedMarketLane === 'FOOD_PRODUCT') return isFoodMarketProduct(row);
      return row.productType === 'FACTORY_PRODUCT' && !isFoodMarketProduct(row) &&
        row.productRole === selectedMarketProductRole;
    }).map(function (base) {
      const id = String(base.id || base.productId || base.resourceId);
      const active = activeById[id.toLowerCase()] || {};
      const row = Object.assign({}, base, active);
      row.id = id;
      row.quote = active.quote || market.quote(id);
      const key = Object.keys(books).find(function (bookId) { return String(bookId).toLowerCase() === id.toLowerCase(); });
      row._book = key ? books[key] : {};
      row._history = historyValues(row._book.history);
      row._orderBook = active.orderBook || {};
      return row;
    });

    if (selectedMarketSort === 'BID_DESC') {
      products.sort(function (a, b) { return (Number(b.quote.bestBidUsd) || -Infinity) - (Number(a.quote.bestBidUsd) || -Infinity); });
    } else if (selectedMarketSort === 'ASK_ASC') {
      products.sort(function (a, b) { return (Number(a.quote.bestAskUsd) || Infinity) - (Number(b.quote.bestAskUsd) || Infinity); });
    } else {
      products.sort(function (a, b) { return String(a.name || a.id).localeCompare(String(b.name || b.id)); });
    }

    if (!products.length) {
      return '<section class="omega-market-dashboard">' +
        '<header class="omega-market-header" role="img" aria-label="Global Commodity Market · OMEGA World Economy"><h1 class="omega-market-sr-only">Global Commodity Market</h1></header>' +
        '<div class="omega-market-empty">The canonical ' + esc(laneMeta.title.toLowerCase()) + ' catalog is not available in this session.</div></section>';
    }

    if (!products.some(function (row) { return row.id === selectedMarketProductId; })) {
      selectedMarketProductId = products[0].id;
    }
    const selected = products.find(function (row) { return row.id === selectedMarketProductId; }) || products[0];
    const quote = selected.quote || {};
    const orderBook = selected._orderBook || {};
    const book = selected._book || {};
    const bids = Array.isArray(orderBook.bids) ? orderBook.bids :
      ((book.orders && Array.isArray(book.orders.bids)) ? book.orders.bids.slice().sort(function (a, b) {
        return (Number(b.priceUsd) || 0) - (Number(a.priceUsd) || 0);
      }).slice(0, 5) : []);
    const asks = Array.isArray(orderBook.asks) ? orderBook.asks :
      ((book.orders && Array.isArray(book.orders.asks)) ? book.orders.asks.filter(function (row) {
        return row.referenceOnly !== true;
      }).slice().sort(function (a, b) { return (Number(a.priceUsd) || 0) - (Number(b.priceUsd) || 0); }).slice(0, 5) : []);
    const trendHistory = selected._history || [];
    const referenceLiquidityObserved = Array.isArray(quote.matches) &&
      quote.matches.some(function (match) { return match && match.referenceLiquidity === true; });
    const rowHtml = products.map(function (row) {
      const active = row.id === selected.id;
      const tone = row.productType === 'FACTORY_PRODUCT' ? '#b38cff' : '#18cfff';
      return '<button type="button" class="omega-market-product-row' + (active ? ' is-selected' : '') +
        '" data-market-product="' + esc(row.id) + '" data-search-item data-market-search="' + esc(String(row.name || row.id).toLowerCase()) + '">' +
        productIcon(row, false) +
        '<span class="omega-market-product-copy"><strong>' + esc(row.name || row.id) + '</strong></span>' +
        '<span class="omega-market-list-trend">' + sparkline(row._history, tone) + '</span>' +
        '<span class="omega-market-row-chevron" aria-hidden="true">›</span></button>';
    }).join('');

    const marketStatus = String(quote.status || quote.priceDiscovery || 'UNAVAILABLE').replace(/_/g, ' ');
    const sourceTypes = Array.isArray(selected.sourceFactoryTypes) ? selected.sourceFactoryTypes : [];
    const roleLine = selected.productRole
      ? '<span class="omega-market-product-role">' + esc(String(selected.productRole).replace(/_/g, ' ')) +
        (sourceTypes.length ? ' · ' + esc(sourceTypes.slice(0, 3).join(', ').replace(/_/g, ' ')) : '') + '</span>' : '';
    const matchedText = quote.matchedQuantity !== null && quote.matchedQuantity !== undefined
      ? marketNumber(quote.matchedQuantity, selected.unit ? ' ' + selected.unit : '') : '—';
    const metrics = [
      { icon: 'coins', label: 'Clearing Price', value: marketNumber(quote.clearingPriceUsd, ' USD / unit') },
      { icon: 'chart', label: 'Best Bid', value: marketNumber(quote.bestBidUsd, ' USD / unit') },
      { icon: 'tag', label: 'Best Ask', value: marketNumber(quote.bestAskUsd, ' USD / unit') },
      { icon: 'boxes', label: 'Indicative Matched Qty', value: matchedText }
    ].map(function (metric) {
      const paths = {
        coins: '<circle cx="12" cy="7" r="4"></circle><path d="M8 7v3c0 2.2 8 2.2 8 0V7M5 12v3c0 2.2 8 2.2 8 0v-1M3 16v2c0 2.2 8 2.2 8 0v-2"></path>',
        chart: '<path d="M4 19V10h4v9M10 19V6h4v13M16 19V3h4v16M2 20h20"></path>',
        tag: '<path d="M3 12V5h7l11 11-6 6L3 12Z"></path><circle cx="7.5" cy="8.5" r="1.2"></circle>',
        boxes: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"></path><path d="m4 7.5 8 4.5 8-4.5M12 12v9"></path>'
      };
      return '<article class="omega-market-metric"><span class="omega-market-metric-icon"><svg viewBox="0 0 24 24" aria-hidden="true">' +
        paths[metric.icon] + '</svg></span><span><small>' + esc(metric.label) + '</small><strong>' +
        esc(metric.value) + '</strong></span></article>';
    }).join('');

    const buyOrders = orderRows(bids, 'buy', selected.unit || '');
    const sellOffers = orderRows(asks, 'sell', selected.unit || '');
    const availableOffers = offerRows(asks, selected.unit || '');
    const title = String(selected.name || selected.id);

    return '<section class="omega-market-dashboard" data-market-lane="' + esc(selectedMarketLane) + '">' +
      '<header class="omega-market-header" role="img" aria-label="Global Commodity Market · OMEGA World Economy">' +
        '<h1 class="omega-market-sr-only">Global Commodity Market — OMEGA World Economy</h1>' +
        '<button type="button" class="omega-market-close" data-action="close" aria-label="Close market dashboard">×</button></header>' +
      '<div class="omega-market-toolbar">' +
        '<div class="omega-market-lanes" role="tablist" aria-label="Commodity type">' +
          '<button type="button" role="tab" aria-selected="' + (selectedMarketLane === 'RAW_RESOURCE' ? 'true' : 'false') +
            '" class="omega-market-lane-tab is-raw' + (selectedMarketLane === 'RAW_RESOURCE' ? ' is-active' : '') +
            '" data-market-lane="RAW_RESOURCE"><span class="omega-market-lane-title">Raw Resources</span><small>Natural resources from the earth</small></button>' +
          '<button type="button" role="tab" aria-selected="' + (selectedMarketLane === 'FACTORY_PRODUCT' ? 'true' : 'false') +
            '" class="omega-market-lane-tab is-factory' + (selectedMarketLane === 'FACTORY_PRODUCT' ? ' is-active' : '') +
            '" data-market-lane="FACTORY_PRODUCT"><span class="omega-market-lane-title">Factory Products</span></button>' +
          '<button type="button" role="tab" aria-selected="' + (selectedMarketLane === 'FOOD_PRODUCT' ? 'true' : 'false') +
            '" class="omega-market-lane-tab is-food' + (selectedMarketLane === 'FOOD_PRODUCT' ? ' is-active' : '') +
            '" data-market-lane="FOOD_PRODUCT"><span class="omega-market-lane-title">Food Products</span></button>' +
        '</div>' +
        '<div class="omega-market-tools">' +
          (selectedMarketLane === 'FACTORY_PRODUCT' ? '<label class="omega-market-role-filter" aria-label="Factory product output type"><span>Product type</span><select data-market-product-role-filter>' +
            marketProductRoleOptions.map(function (item) { return '<option value="' + item.id + '"' + (selectedMarketProductRole === item.id ? ' selected' : '') + '>' + item.label + '</option>'; }).join('') +
          '</select></label>' : '') +
          '<label class="omega-market-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg>' +
            '<input id="omega-rescc-market-search" type="search" value="' + esc(selectedMarketSearch) + '" placeholder="Search commodity..." autocomplete="off" aria-label="Search commodity"></label>' +
          '<label class="omega-market-sort" aria-label="Sort commodities"><span>Sort</span><select id="omega-rescc-market-sort">' +
            '<option value="NAME"' + (selectedMarketSort === 'NAME' ? ' selected' : '') + '>Name</option>' +
            '<option value="BID_DESC"' + (selectedMarketSort === 'BID_DESC' ? ' selected' : '') + '>Best bid</option>' +
            '<option value="ASK_ASC"' + (selectedMarketSort === 'ASK_ASC' ? ' selected' : '') + '>Best ask</option>' +
          '</select></label>' +
          '<button type="button" class="omega-market-refresh" data-action="market-refresh" aria-label="Refresh market snapshot" title="Refresh market snapshot">↻</button>' +
        '</div>' +
      '</div>' +
      '<div class="omega-market-layout">' +
        '<aside class="omega-market-list-panel"><div class="omega-market-list-heading"><strong>Commodity Market</strong>' +
          '<span>' + marketNumber(products.length) + ' listed</span></div>' +
          '<div class="omega-market-product-list">' + rowHtml + '</div></aside>' +
        '<main class="omega-market-detail">' +
          '<section class="omega-market-product-hero ' + (selectedMarketLane === 'RAW_RESOURCE' ? 'is-raw' : selectedMarketLane === 'FOOD_PRODUCT' ? 'is-food' : 'is-factory') + '">' +
            productIcon(selected, true) +
            '<div class="omega-market-product-title"><h2>' + esc(title) + '</h2></div>' +
            '<span class="omega-market-market-status">' + esc(marketStatus) + '</span></section>' +
          '<section class="omega-market-metrics">' + metrics + '</section>' +
          '<section class="omega-market-order-grid">' +
            '<article class="omega-market-order-panel is-buy"><header><span class="omega-market-order-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.1 11.1a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 1.9-1.4L22 8H7"></path><circle cx="10" cy="20" r="1.5"></circle><circle cx="18" cy="20" r="1.5"></circle></svg></span><strong>Buy Orders</strong><span>' + marketNumber(bids.length) + '</span></header>' +
              '<div class="omega-market-order-columns"><span>Buyer</span><span>Quantity</span><span>Price</span></div><div class="omega-market-order-list">' + buyOrders + '</div></article>' +
            '<article class="omega-market-order-panel is-sell"><header><span class="omega-market-order-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V5h7l11 11-6 6L3 12Z"></path><circle cx="7.5" cy="8.5" r="1.2"></circle></svg></span><strong>Sell Offers</strong><span>' + marketNumber(asks.length) + '</span></header>' +
              '<div class="omega-market-order-columns"><span>Seller</span><span>Quantity</span><span>Price</span></div><div class="omega-market-order-list">' + sellOffers + '</div></article>' +
          '</section>' +
          '<section class="omega-market-offers" aria-label="Available seller offers"><header><strong>Available Offers</strong><span>' + marketNumber(asks.length) + ' verified listing(s)</span></header>' +
            '<div class="omega-market-offer-list">' + availableOffers + '</div>' +
            '<p>Offer actions are a presentation preview. No stock or payment is changed from this screen.</p></section>' +
          '<section class="omega-market-history"><header><strong>Price History</strong><span>Recorded clearing prices · USD</span></header>' +
            '<div class="omega-market-history-plot">' + historyChart(book.history) + '</div>' +
            '<div class="omega-market-history-foot"><span>' + (trendHistory.length ? marketNumber(trendHistory.length) + ' recorded points' : 'No historical clearing points') +
            '</span><span>Price discovery only · settlement is handled by Trade &amp; Finance</span></div></section>' +
          '<p class="omega-market-integrity-note">Orderbook matches are indicative price-discovery signals, not completed sales. Reference-only raw stock is excluded from Sell Offers. Stock reservation, transport, delivery and payment remain with the existing Trade and Finance systems.</p>' +
      (referenceLiquidityObserved ? '<p class="omega-market-integrity-note">Reference liquidity is informational price evidence only; it is not an executable sell offer.</p>' : '') +
        '</main>' +
      '</div></section>';
  }


  function panelMarketIntentions(country, feedback) {
    const world = state() || {};
    const tradeRoot = world.trade && typeof world.trade === 'object' ? world.trade : {};
    const simulation = world.simulation || {};
    const playerCountry = normaliseCountry(
      simulation.session && simulation.session.playerCountryId ||
      simulation.playerCountryId || world.playerCountryId || country || ''
    );
    const currentTurn = Number(simulation.turn ?? world.turn ?? world.simulationTurn) || 0;
    const registry = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge;
    const banking = g.OmegaGovernmentBanking || g.Omega && g.Omega.GovernmentBanking;
    const currencyCache = Object.create(null);

    function countryMeta(code) {
      const key = normaliseCountry(code);
      if (Object.prototype.hasOwnProperty.call(marketCountryMetaCache, key)) return marketCountryMetaCache[key];
      let row = null;
      try {
        const resolved = registry && typeof registry.resolveCountry === 'function'
          ? registry.resolveCountry(key) : null;
        row = resolved && (resolved.raw && (resolved.raw.raw || resolved.raw)) || resolved;
      } catch (_) {}
      const iso2 = String(row && (row.iso2 || row.code || row.countryCode) || '').trim().toUpperCase();
      let flag = '';
      if (/^[A-Z]{2}$/.test(iso2)) {
        flag = String.fromCodePoint(127397 + iso2.charCodeAt(0), 127397 + iso2.charCodeAt(1));
      }
      marketCountryMetaCache[key] = {
        code:key,
        name:String(row && (row.name || row.countryName || row.officialName || row.displayName) || key || 'Unknown country'),
        flag:flag
      };
      return marketCountryMetaCache[key];
    }
    function sellerCurrency(code) {
      const key = normaliseCountry(code);
      if (!key) return '';
      if (Object.prototype.hasOwnProperty.call(currencyCache, key)) return currencyCache[key];
      let profile = null;
      try {
        if (banking && typeof banking.getCentralBank === 'function') profile = banking.getCentralBank(key);
      } catch (_) {}
      const finance = world.finance && world.finance[key] || {};
      const economy = world.economy && world.economy[key] || {};
      const trade = tradeRoot[key] || {};
      const value = String(profile && profile.currencyCode ||
        finance.currencyCode || finance.currency_code ||
        trade.settlementCurrency || economy.currencyCode || economy.currency_code || '').trim().toUpperCase();
      currencyCache[key] = /^[A-Z]{3}$/.test(value) ? value : '';
      return currencyCache[key];
    }
    function formatIntentNumber(value) {
      const numeric = Number(value);
      return Number.isFinite(numeric)
        ? numeric.toLocaleString('en-US', { maximumFractionDigits:3 })
        : '—';
    }
    const bilateralCommitmentResourcesByCountry = Object.create(null);
    function hasBilateralCommitmentForResource(countryId, countryTrade, resourceId) {
      const key = normaliseCountry(countryId);
      let committed = bilateralCommitmentResourcesByCountry[key];
      if (!committed) {
        committed = new Set();
        const activeContractStatuses = new Set(['ACTIVE','AT_RISK','RATIFICATION_PENDING']);
        const openProposalStatuses = new Set([
          'PENDING','SENT','COUNTER','COUNTER_OFFERED','WAITING_DATA',
          'ACCEPT_PENDING_RATIFICATION','ACCEPTED'
        ]);
        const contracts = Array.isArray(countryTrade && countryTrade.bilateralContracts)
          ? countryTrade.bilateralContracts : [];
        contracts.forEach(function (row) {
          if (!row || !activeContractStatuses.has(String(row.status || '').trim().toUpperCase())) return;
          const resource = String(row.resourceId || '').trim().toUpperCase();
          if (resource) committed.add(resource);
        });
        const proposals = (Array.isArray(countryTrade && countryTrade.bilateralProposalOutbox)
          ? countryTrade.bilateralProposalOutbox : []).concat(
          Array.isArray(countryTrade && countryTrade.bilateralProposalInbox)
            ? countryTrade.bilateralProposalInbox : []);
        proposals.forEach(function (row) {
          if (!row || !openProposalStatuses.has(String(row.status || row.inboxStatus || '').trim().toUpperCase())) return;
          const resource = String(row.resourceId || '').trim().toUpperCase();
          if (resource) committed.add(resource);
        });
        bilateralCommitmentResourcesByCountry[key] = committed;
      }
      return committed.has(String(resourceId || '').trim().toUpperCase());
    }

    const byIntent = new Map();
    Object.keys(tradeRoot).forEach(function (rawCountryId) {
      const countryId = normaliseCountry(rawCountryId);
      if (!/^[A-Z]{3}$/.test(countryId) || countryId === playerCountry) return;
      const bucket = tradeRoot[rawCountryId];
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return;
      const checkpoint = bucket.autonomousNationalTradeDecision;
      if (!checkpoint || typeof checkpoint !== 'object' ||
          normaliseCountry(checkpoint.countryId || countryId) !== countryId) return;
      const plan = checkpoint.plan;
      if (!plan || !Array.isArray(plan.candidates)) return;
      const checkedTurn = Number(plan.createdTurn ?? checkpoint.lastProcessedTurn ?? checkpoint.updatedTurn);
      if (!Number.isFinite(checkedTurn)) return;
      plan.candidates.forEach(function (candidate) {
        if (!candidate || typeof candidate !== 'object') return;
        const publicationEvidence = candidate.evidence && typeof candidate.evidence === 'object'
          ? candidate.evidence : {};
        // The Market EOI feed contains only requests published from the bounded
        // national demand review. Structural sourcing candidates, agreements,
        // ongoing contracts and proposal records are deliberately excluded.
        if (String(candidate.source || '').trim().toUpperCase() !== 'NATIONAL_DEMAND_RUNTIME' ||
            publicationEvidence.publication !== 'READ_ONLY_NATIONAL_INTENT' ||
            candidate.contractPurpose || candidate.contractId || candidate.agreementId || candidate.proposalId) return;
        const direction = String(candidate.direction || '').trim().toUpperCase();
        const rawTargetCountryId = String(candidate.targetCountryId || '').trim();
        const targetCountryId = rawTargetCountryId ? normaliseCountry(rawTargetCountryId) : null;
        const resourceId = String(candidate.resourceId || '').trim();
        if (resourceId && hasBilateralCommitmentForResource(countryId, bucket, resourceId)) return;
        const quantity = Number(candidate.quantityPerDelivery);
        const savedUnitPrice = Number(candidate.unitPrice);
        const unitPrice = Number.isFinite(savedUnitPrice) && savedUnitPrice > 0 ? savedUnitPrice : null;
        if (!['IMPORT','EXPORT'].includes(direction) ||
            targetCountryId && (!/^[A-Z]{3}$/.test(targetCountryId) || targetCountryId === countryId) ||
            !resourceId || !Number.isFinite(quantity) || quantity <= 0) return;
        const row = {
          countryId:countryId,
          targetCountryId:targetCountryId,
          direction:direction,
          resourceId:resourceId,
          quantity:quantity,
          unitPrice:unitPrice,
          unit:String(candidate.unit || ''),
          priorityScore:Number(candidate.priorityScore) || 0,
          checkedTurn:checkedTurn,
          ageTurns:Math.max(0,currentTurn - checkedTurn)
        };
        const intentKey = [countryId,direction,resourceId,targetCountryId || 'OPEN'].join('|');
        const prior = byIntent.get(intentKey);
        // Keep each country/product/direction/destination as its own EOI line;
        // when duplicate candidates exist, retain the highest-ranked evidence.
        if (!prior || row.priorityScore > prior.priorityScore) byIntent.set(intentKey, row);
      });
    });

    const rows = Array.from(byIntent.values()).sort(function (a,b) {
      const aTargetsPlayer = a.targetCountryId === playerCountry ? 1 : 0;
      const bTargetsPlayer = b.targetCountryId === playerCountry ? 1 : 0;
      return bTargetsPlayer - aTargetsPlayer ||
        b.priorityScore - a.priorityScore ||
        a.countryId.localeCompare(b.countryId);
    });

    const countryFilter = selectedMarketIntentCountryFilter
      ? normaliseCountry(selectedMarketIntentCountryFilter) : '';
    const resourceFilter = String(selectedMarketIntentResourceFilter || '').trim();
    const directionFilter = String(selectedMarketIntentDirectionFilter || '').trim().toUpperCase();
    // A country filter intentionally shows both import requests and export offers.
    // With only a resource filter, users must explicitly choose Buy or Sell.
    const requiresDirection = !countryFilter && !!resourceFilter && !['BUY','SELL'].includes(directionFilter);
    const countryCodes = Array.from(new Set(countryList().map(normaliseCountry)
      .filter(code => /^[A-Z]{3}$/.test(code))));
    if (countryFilter && !countryCodes.includes(countryFilter)) countryCodes.push(countryFilter);
    countryCodes.sort();
    const countryOptions = countryCodes.map(function (code) {
      const meta = countryMeta(code);
      return '<option value="' + esc(code) + '"' + (countryFilter === code ? ' selected' : '') + '>' +
        esc((meta.flag ? meta.flag + ' ' : '') + meta.name + ' · ' + code) + '</option>';
    }).join('');
    const resourceIds = Array.from(new Set(rows.map(row => row.resourceId).filter(Boolean)));
    if (resourceFilter && !resourceIds.includes(resourceFilter)) resourceIds.push(resourceFilter);
    resourceIds.sort((a,b) => resourceName(a).localeCompare(resourceName(b)));
    const resourceOptions = resourceIds.map(function (resourceId) {
      return '<option value="' + esc(resourceId) + '"' +
        (resourceFilter === resourceId ? ' selected' : '') + '>' +
        esc(resourceName(resourceId)) + '</option>';
    }).join('');

    const filteredRows = requiresDirection ? [] : rows.filter(function (row) {
      if (countryFilter && row.countryId !== countryFilter) return false;
      if (resourceFilter && row.resourceId !== resourceFilter) return false;
      if (!countryFilter && directionFilter === 'BUY' && row.direction !== 'IMPORT') return false;
      if (!countryFilter && directionFilter === 'SELL' && row.direction !== 'EXPORT') return false;
      return true;
    });
    const matchingCountryCount = new Set(filteredRows.map(row => row.countryId)).size;
    const answerableStatementCount = playerCountry
      ? filteredRows.filter(row => !row.targetCountryId || row.targetCountryId === playerCountry).length
      : 0;
    const freshRows = filteredRows.filter(row => row.ageTurns <= 30).length;
    const cards = filteredRows.map(function (row) {
      const own = countryMeta(row.countryId);
      const wantsToBuy = row.direction === 'IMPORT';
      const canRespond = !!playerCountry && (!row.targetCountryId || row.targetCountryId === playerCountry);
      const resourceLabel = resourceName(row.resourceId);
      const sellerCountry = wantsToBuy ? (row.targetCountryId || playerCountry) : row.countryId;
      const seller = sellerCountry ? countryMeta(sellerCountry) : {code:'',name:'Seller not specified',flag:''};
      const currencyCode = sellerCurrency(sellerCountry);
      const unitPriceKnown = Number.isFinite(row.unitPrice) && row.unitPrice > 0;
      const totalAmount = unitPriceKnown ? row.quantity * row.unitPrice : null;
      const totalAmountLabel = totalAmount !== null && Number.isFinite(totalAmount)
        ? formatIntentNumber(totalAmount) + (currencyCode ? ' ' + currencyCode : '')
        : 'Open to negotiation';
      // One total amount is shown on the listing. The source unit quote remains
      // attached to the intent and is carried into the separate negotiation tab.
      const priceCanPrefill = unitPriceKnown && (!wantsToBuy || row.targetCountryId === playerCountry);
      return '<article class="omega-market-intent-row" data-intent-country="' + esc(row.countryId) + '"' +
        ' data-intent-resource="' + esc(row.resourceId) + '" data-intent-direction="' + esc(row.direction) + '"' +
        ' data-intent-target="' + esc(row.targetCountryId || '') + '">' +
        '<div class="omega-market-intent-country omega-market-intent-seller">' +
          '<span class="omega-market-intent-flag" aria-label="' + esc(seller.name) + '">' + esc(seller.flag || '◉') + '</span>' +
          '<span><strong>' + esc(seller.name) + '</strong><small>SELLER · ' + esc(seller.code || 'OPEN') + '</small></span>' +
        '</div>' +
        '<div class="omega-market-intent-product">' +
          '<strong>' + esc(resourceLabel) + '</strong>' +
          '<small class="omega-market-intent-badge ' + (wantsToBuy ? 'is-buy' : 'is-sell') + '">' +
            (wantsToBuy ? 'BUY REQUEST' : 'SELL OFFER') + '</small>' +
          '<small>EOI by ' + esc(own.name) + ' · turn ' + esc(row.checkedTurn) + '</small>' +
        '</div>' +
        '<div class="omega-market-intent-values">' +
          '<div><small>Quantity</small><strong>' + formatIntentNumber(row.quantity) +
            (row.unit ? ' ' + esc(row.unit) : '') + '</strong></div>' +
          '<div class="omega-market-intent-total"><small>Total amount</small><strong>' +
            esc(totalAmountLabel) + '</strong></div>' +
          '<div><small>Last review</small><strong>' + esc(row.ageTurns) + ' turn(s) ago</strong></div>' +
        '</div>' +
        (canRespond
          ? '<div class="omega-market-intent-actions"><button type="button" data-market-intent-response="true"' +
            ' data-market-intent-country="' + esc(row.countryId) + '"' +
            ' data-market-intent-direction="' + esc(row.direction) + '"' +
            ' data-market-intent-resource="' + esc(row.resourceId) + '"' +
            ' data-market-intent-product-name="' + esc(resourceLabel) + '"' +
            ' data-market-intent-quantity="' + esc(row.quantity) + '"' +
            ' data-market-intent-target="' + esc(row.targetCountryId || '') + '"' +
            ' data-market-intent-seller-country="' + esc(sellerCountry || '') + '"' +
            ' data-market-intent-seller-name="' + esc(seller.name) + '"' +
            ' data-market-intent-seller-flag="' + esc(seller.flag || '') + '"' +
            ' data-market-intent-seller-currency="' + esc(currencyCode) + '"' +
            ' data-market-intent-unit-price="' + esc(priceCanPrefill ? row.unitPrice : '') + '">Negotiate</button></div>'
          : '') +
      '</article>';
    }).join('');

    return '<section class="omega-market-intentions" data-market-intentions="true">' +
      '<header class="omega-market-intentions-heading"><div><span>WORLD ECONOMY · EXPRESSION OF INTEREST</span>' +
        '<h2>Country Trade EOI Requests</h2><p>Countries publish a request to import a needed product or export an available surplus.</p></div>' +
        '<span class="omega-market-intentions-turn">TURN ' + esc(currentTurn) + '</span></header>' +
      (feedback ? '<div class="omega-market-intent-feedback" role="status" aria-live="polite">' + esc(feedback) + '</div>' : '') +
      '<div class="omega-market-intent-filters" data-market-intent-filters="true">' +
        '<label><span>Country</span><select data-market-intent-filter="country" aria-label="Filter EOI requests by country">' +
          '<option value="">All countries</option>' + countryOptions + '</select></label>' +
        '<label><span>Resource</span><select data-market-intent-filter="resource" aria-label="Filter EOI requests by resource">' +
          '<option value="">All resources</option>' + resourceOptions + '</select></label>' +
        '<label><span>Request side</span><select data-market-intent-filter="direction" aria-label="Filter EOI requests by buying or selling"' +
          ((countryFilter || !resourceFilter) ? ' disabled' : '') + '>' +
          '<option value=""' + (!directionFilter ? ' selected' : '') + '>' +
            (countryFilter ? 'Both · country view' : !resourceFilter ? 'Select a resource first' : 'Choose Buy or Sell') + '</option>' +
          '<option value="BUY"' + (!countryFilter && directionFilter === 'BUY' ? ' selected' : '') + '>Buying requests</option>' +
          '<option value="SELL"' + (!countryFilter && directionFilter === 'SELL' ? ' selected' : '') + '>Selling offers</option>' +
        '</select></label>' +
        '<p class="omega-market-intent-filter-summary" data-market-intent-filter-summary="true">' +
          (requiresDirection
            ? 'Choose Buying or Selling to view requests for the selected resource.'
            : 'Showing ' + number(filteredRows.length) + ' matching public EOI request(s) across ' + number(matchingCountryCount) + ' country/countries.') +
        '</p>' +
      '</div>' +
      '<div class="omega-market-intent-metrics">' +
        '<article><small>Matching EOI requests</small><strong>' + number(filteredRows.length) + '</strong></article>' +
        '<article><small>Matching countries</small><strong>' + number(matchingCountryCount) + '</strong></article>' +
        '<article><small>Requests ready to negotiate</small><strong>' + number(answerableStatementCount) + '</strong></article>' +
        '<article><small>Reviewed within 30 turns</small><strong>' + number(freshRows) + '</strong></article>' +
      '</div>' +
      '<p class="omega-market-intentions-note">Only published national-demand requests appear here. Existing bilateral proposals, active supply contracts and structural sourcing plans are not Market EOI requests. A country filter shows both buying requests and selling offers; filtering by resource alone requires choosing Buying or Selling. Negotiate opens the bilateral form; no proposal, stock reservation, shipment or payment is created until you submit and the other country reviews it.</p>' +
      (requiresDirection
        ? '<div class="omega-market-intentions-empty" role="status">A resource is selected without a country. Choose Buying requests or Selling offers to display that resource.</div>'
        : cards || '<div class="omega-market-intentions-empty">No published EOI requests match these filters. Ongoing contracts and their deliveries are not shown in this Market feed.</div>') +
    '</section>';
  }

  function panelMarketIndustry(country) {
    const world = state() || {};
    const cid = activeCountry(country);
    const economy = world.economy && world.economy[cid] || {};
    const resource = world.resource && world.resource[cid] || {};
    const trade = world.trade && world.trade[cid] || {};
    const checkpoint = economy.npcIndustryRuntimeV1 || {};
    const aggregateMode = checkpoint.modelMode === 'AGGREGATE';
    const industrial = economy.industrialRuntime || {};
    const network = resource.industrialNetwork || {};
    const assets = Array.isArray(economy.productionAssets) ? economy.productionAssets : [];
    const projects = Array.isArray(network.projects) ? network.projects : [];
    const contracts = Array.isArray(trade.bilateralContracts) ? trade.bilateralContracts : [];
    const requests = Array.isArray(trade.importRequests) ? trade.importRequests : [];
    const offers = Array.isArray(trade.offerBook) ? trade.offerBook : [];
    const globalLedger = trade.globalTradeLedger || {};
    const settlements = Array.isArray(globalLedger.settlements) ? globalLedger.settlements : [];
    const inventory = resource.inventory && typeof resource.inventory === 'object' ? resource.inventory : {};
    const processed = resource.processedWarehouse && resource.processedWarehouse.availableByResource &&
      typeof resource.processedWarehouse.availableByResource === 'object'
      ? resource.processedWarehouse.availableByResource : {};
    const turn = Number((world.simulation && world.simulation.turn) ?? world.turn ?? world.simulationTurn) || 0;
    const fmt = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
      ? '—' : Number(value).toLocaleString('en-US', { maximumFractionDigits:3 });
    const qty = (value, unit) => fmt(value) + (unit ? ' ' + esc(unit) : '');
    const stock = id => {
      const key = Object.keys(inventory).find(value => String(value).toLowerCase() === String(id).toLowerCase());
      return key === undefined ? null : Number(inventory[key]);
    };
    const productName = id => {
      try { return resourceName(id); } catch (_) { return String(id || 'Unknown product'); }
    };
    const activeContracts = contracts.filter(row => row && ['ACTIVE','AT_RISK','RATIFICATION_PENDING'].includes(String(row.status || '').toUpperCase()));
    const activeProjects = projects.filter(row => row && String(row.projectType || '').toUpperCase() === 'FACTORY_CONSTRUCTION' &&
      ['UNDER_CONSTRUCTION','COMPLETED'].includes(String(row.status || '').toUpperCase()));
    const savedFactoryRows = Array.isArray(checkpoint.factoryRows) ? checkpoint.factoryRows : [];
    const factoryRows = savedFactoryRows.length ? savedFactoryRows : assets.slice(0,24).map(asset => {
      const capacity = Number(asset.capacityPerDay ?? asset.capacity ?? asset.productionCapacity ?? asset.throughput) || 0;
      const cycleDays = Math.max(1, Number(asset.cycleDays) || 1);
      const inputs = asset.inputCoefficients || asset.inputs || {};
      const outputs = asset.outputProfile || asset.outputs || {};
      return {
        factoryId:String(asset.id || asset.assetId || asset.projectId || ''),
        name:String(asset.name || asset.factoryType || asset.type || 'Factory'),
        factoryType:String(asset.factoryType || asset.type || 'UNKNOWN'),
        status:String(asset.status || 'UNKNOWN'),
        productionStatus:String(asset.productionHealth && asset.productionHealth.status || asset.status || 'NOT_RECORDED'),
        recipeId:asset.recipeId || null,
        inputs:Object.keys(inputs).map(resourceId => {
          const amount=stock(resourceId);
          const required=capacity*(Number(inputs[resourceId]) || 0)/cycleDays;
          return {resourceId,requiredPerDay:required,available:amount,shortagePerDay:amount===null?null:Math.max(0,required-amount)};
        }),
        outputs:Object.keys(outputs).map(resourceId => {
          const amount=stock(resourceId);
          return {resourceId,available:amount,outputPerDay:capacity*(Number(outputs[resourceId]) || 0)/cycleDays};
        }),
        ownerCompanyId:asset.ownerCompanyId || asset.ownerId || null,
        constructionProjectId:asset.constructionProjectId || null
      };
    });
    const decision = checkpoint.lastFactoryDecision || null;
    const production = checkpoint.lastProduction || null;
    const currentProductionRows = Array.isArray(industrial.productionLedger)
      ? industrial.productionLedger.filter(row => Number(row && row.turn) === turn).slice(-24) : [];
    const listedOffers = offers.filter(row => row && !['CANCELLED','EXPIRED','WITHDRAWN','FILLED'].includes(String(row.status || '').toUpperCase()))
      .slice(-12).reverse();
    const recentSettlements = settlements.filter(row => row && ['SETTLED','DELIVERY_SETTLED','PHYSICAL_TRANSFER_COMPLETED'].includes(String(row.status || '').toUpperCase()))
      .slice(-12).reverse();
    const projectRows = activeProjects.slice(-10).reverse().map(row =>
      '<tr><td><strong>' + esc(row.factoryType || 'Factory') + '</strong><small>' + esc(row.projectId || '') + '</small></td>' +
      '<td>' + esc(String(row.status || 'UNKNOWN').replace(/_/g,' ')) + '</td>' +
      '<td>' + fmt(Number(row.progressPct || 0) * 100) + '%</td>' +
      '<td>' + (row.remainingDays == null ? '—' : fmt(row.remainingDays) + ' days') + '</td></tr>'
    ).join('');
    const factoryCards = factoryRows.map(row => {
      const inputs = (Array.isArray(row.inputs) ? row.inputs : []).map(input =>
        '<div class="omega-industry-flow-row"><span>' + esc(productName(input.resourceId)) + '</span><span>' +
        (row.aggregate ? 'No per-factory stock check · ' : qty(input.available, '') + ' / ') + qty(input.requiredPerDay, '/day') +
        (row.aggregate ? ' <b class="omega-industry-status">aggregate requirement</b>' :
          (Number(input.shortagePerDay) > 1e-9 ? ' <b class="omega-industry-warning">Short ' + fmt(input.shortagePerDay) + '/day</b>' :
            ' <b class="omega-industry-good">Ready</b>')) + '</span></div>'
      ).join('');
      const outputs = (Array.isArray(row.outputs) ? row.outputs : []).map(output =>
        '<div class="omega-industry-flow-row"><span>' + esc(productName(output.resourceId)) + '</span><span>' +
        (row.aggregate ? 'stock not simulated · ' : qty(output.available, '') + ' stock · ') +
        qty(output.outputPerDay, '/day') + ' output</span></div>'
      ).join('');
      return '<article class="omega-industry-factory-card"><header><div><strong>' +
        esc(row.name || row.factoryType || 'Factory') + '</strong><small>' +
        esc(row.aggregate ? 'Aggregate type · ' + fmt(row.factoryCount || 0) + ' units · no per-factory execution' : (row.factoryId || '')) +
        '</small></div>' +
        '<span class="omega-industry-status">' + esc(String(row.productionStatus || row.status || 'UNKNOWN').replace(/_/g,' ')) + '</span></header>' +
        (inputs ? '<h4>Raw material inputs</h4>' + inputs : '') +
        (outputs ? '<h4>Factory output and stock</h4>' + outputs : '') +
        (row.constructionProjectId ? '<small>Project: ' + esc(row.constructionProjectId) + '</small>' : '') +
        '</article>';
    }).join('');
    const contractRows = activeContracts.slice(-10).reverse().map(row =>
      '<tr><td>' + esc(productName(row.resourceId)) + '</td><td>' + esc(row.partnerCountryId || row.sellerCountryId || row.buyerCountryId || '—') +
      '</td><td>' + esc(row.role || '—') + '</td><td>' + qty(row.quantityPerDelivery, '') + ' / ' +
      fmt(row.intervalDays) + 'd</td><td>' + esc(String(row.status || '').replace(/_/g,' ')) + '</td></tr>'
    ).join('');
    const requestRows = requests.filter(row => row && !['SETTLED','CANCELLED','REJECTED','EXPIRED'].includes(String(row.status || '').toUpperCase()))
      .slice(-8).reverse().map(row =>
        '<tr><td>' + esc(productName(row.resourceId)) + '</td><td>' + esc(row.sellerCountryId || row.targetCountryId || '—') +
        '</td><td>' + qty(row.remainingQuantity ?? row.quantity, '') + '</td><td>' +
        esc(String(row.status || 'UNKNOWN').replace(/_/g,' ')) + '</td></tr>'
      ).join('');
    const offerRows = listedOffers.map(row =>
      '<tr><td>' + esc(productName(row.resourceId)) + '</td><td>' + esc(row.countryId || row.sellerCountryId || cid) +
      '</td><td>' + qty(row.quantity, '') + '</td><td>' + esc(String(row.status || 'ACTIVE').replace(/_/g,' ')) +
      '</td><td>' + esc(row.source || '—') + '</td></tr>'
    ).join('');
    const settlementRows = recentSettlements.map(row =>
      '<tr><td>' + esc(productName(row.resourceId)) + '</td><td>' +
      esc(row.buyerCountryId || row.sellerCountryId || row.countryId || '—') + '</td><td>' +
      qty(row.quantity, '') + '</td><td>' + esc(String(row.status || 'SETTLED').replace(/_/g,' ')) + '</td></tr>'
    ).join('');
    const aggregateBalance = checkpoint.balanceByResource && typeof checkpoint.balanceByResource === 'object'
      ? checkpoint.balanceByResource : {};
    const aggregateBalanceRows = aggregateMode ? Object.values(aggregateBalance).slice(0, 28).map(row =>
      '<tr><td>' + esc(productName(row.resourceId)) + '</td><td>' +
      (row.productionPerDay == null ? '—' : qty(row.productionPerDay, row.unit || '')) + '</td><td>' +
      (row.overlapSafeDemandPerDay == null ? '—' : qty(row.overlapSafeDemandPerDay, row.unit || '')) + '</td><td>' +
      (row.balancePerDay == null ? '—' : qty(row.balancePerDay, row.unit || '')) + '</td><td>' +
      esc(String(row.status || 'UNKNOWN').replace(/_/g,' ')) + '</td></tr>'
    ).join('') : '';
    const utilityDemand = checkpoint.factoryUtilityDemandPerDay || {};
    const recordedUtilitySupply = checkpoint.recordedUtilitySupply || {};
    const recordedPowerGeneration = checkpoint.recordedPowerGeneration || {};
    const utilitySummary = aggregateMode
      ? '<p class="omega-market-activity-note">Factory electricity requirement: ' +
        qty(utilityDemand.electricityMWhPerDay, 'MWh/day') + ' · Recorded utility supply: ' +
        qty(recordedUtilitySupply.electricityMWhPerDay, 'MWh/day') + ' · Recorded generation: ' +
        qty(recordedPowerGeneration.generatedMwh, recordedPowerGeneration.unit || 'MWh') +
        ' · Supply is shown only when recorded; no power-plant output is invented.</p>'
      : '';
    const buildMaterials = decision && Array.isArray(decision.constructionMaterials) ? decision.constructionMaterials : [];
    const materialRows = buildMaterials.map(row =>
      '<div class="omega-industry-flow-row"><span>' + esc(productName(row.resourceId)) + '</span><span>' +
      fmt(row.available) + ' / ' + fmt(row.required) + ' ' + esc(row.unit || decision.constructionMaterialUnit || 'SIMULATION_RESOURCE_UNIT') +
      (Number(row.shortfall) > 1e-9 ? ' <b class="omega-industry-warning">Short ' + fmt(row.shortfall) + '</b>' :
        ' <b class="omega-industry-good">Ready</b>') + '</span></div>'
    ).join('');
    const buildStatus = decision ? String(decision.status || 'UNKNOWN').replace(/_/g,' ') : 'Not reviewed yet';
    const coverage = decision && decision.supplyCoverage !== undefined ? fmt(Number(decision.supplyCoverage) * 100) + '%' : '—';
    const auditCovered = production && (production.assetAuditCoveredRows ?? production.assetRowsInspected);
    const auditAvailable = production && production.assetRowsAvailable;
    const auditSummary = aggregateMode
      ? 'Aggregate calculation: all configured factory types were calculated from country-level counts and recipes. No individual NPC factory is inspected, executed or autonomously constructed.'
      : (auditAvailable !== null && auditAvailable !== undefined
        ? 'Factory roster audit: ' + fmt(auditCovered || 0) + ' / ' + fmt(auditAvailable) + ' rows covered' +
          (production.assetScanComplete ? ' · complete' : ' · incremental scan; construction review waits for full coverage')
        : 'Factory roster audit: not yet recorded');
    const constructionProcurementNote = aggregateMode
      ? '<p class="omega-market-activity-note">NPC industry runs as a cached national calculation. Individual factory cycles, autonomous factory construction and per-factory procurement are disabled. Player-owned manual factory production is unchanged.</p>'
      : (decision && decision.status === 'WAITING_FOR_CONSTRUCTION_MATERIALS'
        ? '<p class="omega-market-activity-note">Construction BOM shortfalls are added to the existing bounded NPC trade planner only when the national resource production profile is known. Unknown production remains on hold; no stock or import is fabricated.</p>'
        : '');
    const title = 'Industry and supply';
    return '<section class="omega-market-activity omega-market-industry" data-market-industry="true">' +
      '<header class="omega-market-activity-heading"><div><h2>' + title + '</h2><p>' +
      esc(cid) + ' · Turn ' + fmt(turn) + ' · Saved operational snapshot</p></div></header>' +
      '<div class="omega-market-activity-metrics">' +
      '<article><small>' + (aggregateMode ? 'Factory units modelled' : 'Registered factories') + '</small><strong>' +
        fmt(aggregateMode ? checkpoint.totalFactoryUnits : assets.length) + '</strong></article>' +
      '<article><small>Active contracts</small><strong>' + fmt(activeContracts.length) + '</strong></article>' +
      '<article><small>' + (aggregateMode ? 'Factory types calculated' : 'Factories visited this turn') + '</small><strong>' +
        fmt(aggregateMode ? checkpoint.factoryTypeCount : (production && production.factoriesVisited)) + '</strong></article>' +
      '<article><small>' + (aggregateMode ? 'Individual NPC cycles' : 'Produced this turn') + '</small><strong>' +
        (aggregateMode ? '0 · disabled' : fmt(production && production.factoriesExecuted)) + '</strong></article>' +
      '</div>' +
      '<p class="omega-market-activity-note">' + esc(auditSummary) + '</p>' +
      '<section><h3>Factory operations</h3>' +
      (factoryCards || '<p class="omega-market-activity-note">No saved NPC factory-operation snapshot for this country yet.</p>') +
      '</section>' +
      (aggregateMode
        ? '<section><h3>National production and consumption balance</h3>' +
          '<div class="omega-market-activity-table-wrap"><table><thead><tr><th>Product</th><th>Production / day</th><th>Demand / day</th><th>Balance / day</th><th>Status</th></tr></thead><tbody>' +
          (aggregateBalanceRows || '<tr><td colspan="5">No unit-comparable national balance is available.</td></tr>') +
          '</tbody></table></div>' + utilitySummary + '</section>'
        : '') +
      '<section><h3>Factory construction and commissioning</h3>' +
      '<div class="omega-market-activity-table-wrap"><table><thead><tr><th>Factory / project</th><th>Status</th><th>Progress</th><th>Remaining</th></tr></thead><tbody>' +
      (projectRows || '<tr><td colspan="4">No factory construction project is recorded.</td></tr>') +
      '</tbody></table></div></section>' +
      '<section><h3>Next factory decision</h3><p class="omega-market-activity-note">Decision: <strong>' +
      esc(buildStatus) + '</strong> · Existing supply coverage: ' + coverage +
      (decision && decision.reason ? ' · ' + esc(String(decision.reason).replace(/_/g,' ')) : '') +
      '</p>' + (materialRows ? '<h4>Construction material readiness</h4>' + materialRows : '') +
      (decision && decision.inputEvidence ? '<p class="omega-market-activity-note">Recipe input evidence: ' +
        esc(decision.inputEvidence.map(row => row.resourceId + ' — ' + row.status).join(' · ')) + '</p>' : '') +
      constructionProcurementNote +
      '</section>' +
      '<section><h3>Import requests</h3><div class="omega-market-activity-table-wrap"><table><thead><tr><th>Product</th><th>Supplier</th><th>Quantity</th><th>Status</th></tr></thead><tbody>' +
      (requestRows || '<tr><td colspan="4">No open import request is recorded.</td></tr>') +
      '</tbody></table></div></section>' +
      '<section><h3>Long-term supply contracts</h3><div class="omega-market-activity-table-wrap"><table><thead><tr><th>Resource</th><th>Partner</th><th>Role</th><th>Delivery</th><th>Status</th></tr></thead><tbody>' +
      (contractRows || '<tr><td colspan="5">No active import/export contract is recorded.</td></tr>') +
      '</tbody></table></div></section>' +
      '<section><h3>Global market offers</h3><div class="omega-market-activity-table-wrap"><table><thead><tr><th>Product</th><th>Seller</th><th>Quantity</th><th>Status</th><th>Source</th></tr></thead><tbody>' +
      (offerRows || '<tr><td colspan="5">No active offer is recorded for this country.</td></tr>') +
      '</tbody></table></div></section>' +
      '<section><h3>Recent settled trades</h3><div class="omega-market-activity-table-wrap"><table><thead><tr><th>Product</th><th>Partner</th><th>Quantity</th><th>Status</th></tr></thead><tbody>' +
      (settlementRows || '<tr><td colspan="4">No settled trade is recorded.</td></tr>') +
      '</tbody></table></div></section>' +
      '<p class="omega-market-activity-note">This view reads saved runtime records only. It does not run a market rebuild, reserve inventory, place orders, or move Treasury funds. Unknown records are not inferred.</p>' +
      '</section>';
  }


  function panelMarketNegotiation(country, feedback) {
    const world=state()||{},simulation=world.simulation||{};
    const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||world.playerCountryId||'';
    const playerCountry=playerRaw?normaliseCountry(playerRaw):'';
    const selectedIntentDraft=selectedMarketIntentDraft&&selectedMarketIntentDraft.targetCountryId&&
      selectedMarketIntentDraft.targetCountryId!==playerCountry?selectedMarketIntentDraft:null;
    const bilateral=g.OmegaBilateralTradeAgreementV1||g.Omega&&g.Omega.BilateralTradeAgreementV1;
    const market=g.OmegaGlobalMarket||g.Omega&&g.Omega.GlobalMarket;
    const others=countryList().filter(function(code){
      return /^[A-Z]{3}$/.test(code)&&code!==playerCountry&&code!=='GLOBAL'&&code!=='WORLD';
    });
    const selectedDraftDirection=selectedIntentDraft&&['IMPORT','EXPORT'].includes(String(selectedIntentDraft.direction||'').toUpperCase())
      ?String(selectedIntentDraft.direction).toUpperCase():'IMPORT';
    const expectedDraftSeller=selectedIntentDraft
      ?(selectedDraftDirection==='EXPORT'?playerCountry:selectedIntentDraft.targetCountryId):'';
    const draftSeller=selectedIntentDraft?normaliseCountry(selectedIntentDraft.sellerCountryId||expectedDraftSeller):'';
    const invalidIntentDraft=!!(selectedIntentDraft&&(
      !others.includes(selectedIntentDraft.targetCountryId)||(draftSeller&&draftSeller!==expectedDraftSeller)));
    const intentDraft=selectedIntentDraft&&!invalidIntentDraft?selectedIntentDraft:null;
    const draftDirection=intentDraft?selectedDraftDirection:'IMPORT';
    let productRows=[];
    try{productRows=market&&typeof market.productCatalog==='function'?market.productCatalog():[];}catch(_){productRows=[];}
    if(!Array.isArray(productRows))productRows=[];
    if(!productRows.length){
      productRows=resources(playerCountry).map(function(row){
        return Object.assign({},row,{id:row.id||row.resourceId,productType:'RAW_RESOURCE'});
      });
    }
    const seenProducts=new Set();
    const usableProducts=productRows.filter(function(row){
      const id=String(row&&(row.id||row.productId||row.resourceId)||'').trim();
      if(!id||seenProducts.has(id))return false;
      seenProducts.add(id);return true;
    });
    const targetOptions=others.map(function(code){
      return '<option value="'+esc(code)+'"'+(intentDraft&&code===intentDraft.targetCountryId?' selected':'')+'>'+esc(code)+'</option>';
    }).join('');
    const productOptions=usableProducts.map(function(row){
      const id=String(row.id||row.productId||row.resourceId||'');
      const type=String(row.productType||'COMMODITY').toUpperCase();
      const name=String(row.name||row.title||resourceName(id)||id);
      return '<option value="'+esc(id)+'"'+(intentDraft&&id===intentDraft.resourceId?' selected':'')+'>'+esc(name)+' · '+esc(type.replace(/_/g,' ').toLowerCase())+'</option>';
    }).join('');
    const canSubmit=!!(playerCountry&&!invalidIntentDraft&&
      bilateral&&typeof bilateral.syncMarket==='function'&&typeof bilateral.createProposal==='function'&&
      others.length&&usableProducts.length);
    const stateRows=playerCountry&&bilateral&&typeof bilateral.getProposals==='function'
      ?bilateral.getProposals(playerCountry):{outbox:[],inbox:[]};
    const proposals=(Array.isArray(stateRows&&stateRows.outbox)?stateRows.outbox:[])
      .concat(Array.isArray(stateRows&&stateRows.inbox)?stateRows.inbox:[])
      .slice(-12).reverse();
    const contracts=playerCountry&&bilateral&&typeof bilateral.getContracts==='function'
      ?bilateral.getContracts(playerCountry):[];
    const forex=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
    const banking=g.OmegaGovernmentBanking||g.Omega&&g.Omega.GovernmentBanking;
    const turnNow=Math.max(0,Number(simulation.turn||world.turn)||0);
    function centralBankInfo(code){
      try{return banking&&typeof banking.getCentralBank==='function'?banking.getCentralBank(code):null;}catch(_){return null;}
    }
    function currencyRate(code){
      const value=String(code||'').trim().toUpperCase();
      if(value==='USD')return 1;
      try{
        const rate=forex&&typeof forex.getRate==='function'?Number(forex.getRate(value,'SIMULATION')):NaN;
        return Number.isFinite(rate)&&rate>0?rate:null;
      }catch(_){return null;}
    }
    let currencyCatalog=[];
    try{currencyCatalog=forex&&typeof forex.getCurrencies==='function'?forex.getCurrencies():[];}catch(_){currencyCatalog=[];}
    if(!Array.isArray(currencyCatalog))currencyCatalog=[];
    function currencyOptions(selected){
      const rows=currencyCatalog.slice();
      return '<option value="">Select a supported currency</option>'+rows.sort((a,b)=>String(a.code||'').localeCompare(String(b.code||''))).map(row=>
        '<option value="'+esc(row.code)+'"'+(String(row.code).toUpperCase()===String(selected||'').toUpperCase()?' selected':'')+'>'+esc(row.code+' · '+(row.name||row.code))+'</option>'
      ).join('');
    }
    const defaultPartner=intentDraft&&others.includes(intentDraft.targetCountryId)?intentDraft.targetCountryId:(others[0]||'');
    const playerBank=centralBankInfo(playerCountry),partnerBank=centralBankInfo(defaultPartner);
    function observedCurrencyCode(code,profile){
      const id=normaliseCountry(code),finance=world.finance&&world.finance[id]||{},
        economy=world.economy&&world.economy[id]||{},trade=world.trade&&world.trade[id]||{};
      return String(profile&&profile.currencyCode||
        (intentDraft&&normaliseCountry(intentDraft.sellerCountryId)===id?intentDraft.sellerCurrency:'')||
        finance.currencyCode||finance.currency_code||trade.settlementCurrency||
        economy.currencyCode||economy.currency_code||'').trim().toUpperCase();
    }
    const playerCurrency=observedCurrencyCode(playerCountry,playerBank);
    const partnerCurrency=observedCurrencyCode(defaultPartner,partnerBank);
    const playerRate=playerBank&&Number(playerBank.exchangeRateLocalPerUsd)>0?Number(playerBank.exchangeRateLocalPerUsd):currencyRate(playerCurrency);
    const partnerRate=partnerBank&&Number(partnerBank.exchangeRateLocalPerUsd)>0?Number(partnerBank.exchangeRateLocalPerUsd):currencyRate(partnerCurrency);
    const tradeBuyer=draftDirection==='EXPORT'?defaultPartner:playerCountry;
    const tradeSeller=draftDirection==='EXPORT'?playerCountry:defaultPartner;
    const buyerCurrency=draftDirection==='EXPORT'?partnerCurrency:playerCurrency;
    const sellerCurrencyCode=draftDirection==='EXPORT'?playerCurrency:partnerCurrency;
    const buyerLiveRate=draftDirection==='EXPORT'?partnerRate:playerRate;
    const sellerLiveRate=draftDirection==='EXPORT'?playerRate:partnerRate;
    const currencyRows=playerCountry&&bilateral&&typeof bilateral.getCurrencyAgreements==='function'
      ?bilateral.getCurrencyAgreements(playerCountry):[];
    const activeCurrencyRows=(Array.isArray(currencyRows)?currencyRows:[]).filter(row=>{
      const effective=Number(row&&row.effectiveTurn),expires=Number(row&&row.expiresTurn);
      return row&&String(row.status||'').toUpperCase()==='ACTIVE'&&Number.isInteger(effective)&&
        Number.isInteger(expires)&&effective<=turnNow&&expires>=turnNow;
    });
    const proposalBoxes=playerCountry&&bilateral&&typeof bilateral.getCurrencyAgreementProposals==='function'
      ?bilateral.getCurrencyAgreementProposals(playerCountry):{inbox:[],outbox:[]};
    const currencyInbox=(proposalBoxes.inbox||[]).filter(row=>row&&String(row.status||'').toUpperCase()==='PENDING_COUNTERPARTY_ACCEPTANCE');
    const currencyOutbox=(proposalBoxes.outbox||[]).slice(-8).reverse();
    const currencyActiveMarkup=activeCurrencyRows.slice(-8).reverse().map(row=>{
      const partner=row.buyerCountryId===playerCountry?row.sellerCountryId:row.buyerCountryId;
      return '<article class="omega-market-currency-record"><div><strong>'+esc(partner)+' · '+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</strong><span class="is-active">ACTIVE</span></div>'+
        '<small>Buyer '+esc(row.buyerRateLocalPerUsd)+' / USD · Seller '+esc(row.sellerRateLocalPerUsd)+' / USD</small>'+
        '<small>Effective turn '+esc(row.effectiveTurn)+' · expires '+esc(row.expiresTurn)+' · '+esc(row.agreementId)+'</small></article>';
    }).join('')||'<p class="omega-market-negotiation-empty">No active local-currency agreement. USD remains the default.</p>';
    const currencyInboxMarkup=currencyInbox.slice(-8).reverse().map(row=>
      '<article class="omega-market-currency-record"><div><strong>'+esc(row.proposerCountryId)+' proposes '+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</strong><span>YOUR DECISION</span></div>'+
      '<small>Buyer rate '+esc(row.buyerRateLocalPerUsd)+' · Seller rate '+esc(row.sellerRateLocalPerUsd)+' · expiry turn '+esc(row.expiresTurn)+'</small>'+
      '<div class="omega-market-currency-actions"><button type="button" data-market-currency-action="accept" data-proposal-id="'+esc(row.proposalId)+'">Accept agreement</button>'+
      '<button type="button" class="is-secondary" data-market-currency-action="reject" data-proposal-id="'+esc(row.proposalId)+'">Decline</button></div></article>'
    ).join('')||'<p class="omega-market-negotiation-empty">No incoming currency agreement is waiting for your decision.</p>';
    const currencyOutboxMarkup=currencyOutbox.map(row=>
      '<article class="omega-market-currency-record"><div><strong>'+esc(row.buyerCountryId)+' / '+esc(row.sellerCountryId)+' · '+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</strong><span>'+esc(row.status||'UNKNOWN')+'</span></div>'+
      '<small>Proposal '+esc(row.proposalId)+' · partner decision '+(String(row.status||'').toUpperCase()==='PENDING_COUNTERPARTY_ACCEPTANCE'?'pending':'recorded')+'</small></article>'
    ).join('')||'<p class="omega-market-negotiation-empty">No outgoing currency proposals.</p>';
    const currencyTradeOptions=(target,direction)=>{
      const buyer=direction==='EXPORT'?target:playerCountry;
      const seller=direction==='EXPORT'?playerCountry:target;
      const relevant=activeCurrencyRows.filter(row=>normaliseCountry(row.buyerCountryId)===normaliseCountry(buyer)&&
        normaliseCountry(row.sellerCountryId)===normaliseCountry(seller));
      return '<option value="">USD · default international settlement</option>'+relevant.map(row=>
        '<option value="'+esc(row.agreementId)+'">'+esc(row.buyerCurrencyCode+' buyer / '+row.sellerCurrencyCode+' seller · active agreement')+'</option>'
      ).join('');
    };
    const activePairCurrency=activeCurrencyRows.find(row=>
      normaliseCountry(row.buyerCountryId)===normaliseCountry(tradeBuyer)&&
      normaliseCountry(row.sellerCountryId)===normaliseCountry(tradeSeller))||null;
    const activeBuyerCurrency=activePairCurrency?String(activePairCurrency.buyerCurrencyCode||buyerCurrency).toUpperCase():buyerCurrency;
    const activeSellerCurrency=activePairCurrency?String(activePairCurrency.sellerCurrencyCode||sellerCurrencyCode).toUpperCase():sellerCurrencyCode;
    const activeBuyerRate=activePairCurrency?Number(activePairCurrency.buyerRateLocalPerUsd):buyerLiveRate;
    const activeSellerRate=activePairCurrency?Number(activePairCurrency.sellerRateLocalPerUsd):sellerLiveRate;
    const negotiationQuantity=intentDraft&&Number.isFinite(Number(intentDraft.quantityPerDelivery))
      ?Number(intentDraft.quantityPerDelivery):null;
    const sellerReferenceUnitPrice=intentDraft&&Number.isFinite(Number(intentDraft.unitPrice))&&Number(intentDraft.unitPrice)>0
      ?Number(intentDraft.unitPrice):null;
    const sellerReferenceTotalPrice=sellerReferenceUnitPrice!==null&&negotiationQuantity!==null&&negotiationQuantity>0
      ?sellerReferenceUnitPrice*negotiationQuantity:null;
    const referenceUsdTotalPrice=sellerReferenceTotalPrice!==null&&Number.isFinite(Number(sellerLiveRate))&&Number(sellerLiveRate)>0
      ?sellerReferenceTotalPrice/Number(sellerLiveRate):null;
    const referenceDisplayPrice=referenceUsdTotalPrice;
    function formatNegotiationMoney(value,code){
      if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '—';
      const fmt=g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
        ?g.OmegaNumberFormat.compact(Number(value)):Number(value).toLocaleString('en-US',{maximumFractionDigits:2});
      return fmt+' '+String(code||'');
    }
    const currencyButtons=
      '<div class="omega-market-currency-picker" role="group" aria-label="Choose negotiation currency">'+
        '<button type="button" data-market-currency-mode="USD" aria-pressed="true" '+(Number.isFinite(Number(sellerLiveRate))&&Number(sellerLiveRate)>0?'':'disabled')+'>INTERNATIONAL · USD</button>'+
        '<button type="button" data-market-currency-mode="BUYER" aria-pressed="false" '+(activePairCurrency&&Number(activeBuyerRate)>0&&Number(activeSellerRate)>0?'':'disabled')+'>BUYER · '+esc(activeBuyerCurrency||'—')+'</button>'+
        '<button type="button" data-market-currency-mode="SELLER" aria-pressed="false" '+(activePairCurrency&&Number(activeBuyerRate)>0&&Number(activeSellerRate)>0?'':'disabled')+'>SELLER · '+esc(activeSellerCurrency||'—')+'</button>'+
      '</div>'+
      (!activePairCurrency?'<p class="omega-market-negotiation-note">Buyer and seller currencies unlock after both countries approve an active bilateral currency agreement.</p>':'');
    const initialReference=referenceDisplayPrice;
    const initialOffer=initialReference!==null?initialReference:'';
    const initialReferenceUnit=initialReference!==null&&negotiationQuantity>0?initialReference/negotiationQuantity:null;
    const currencyLabel='USD';
    const currencyForm='<form class="omega-market-currency-form" data-market-currency-form="true" data-player-country="'+esc(playerCountry)+'">'+
      '<header><span>COUNTRY-TO-COUNTRY CURRENCY DEAL</span><h3>Propose settlement in local currency</h3>'+
      '<p>Make this agreement with the partner country directly. Both governments must accept the same rates and terms before a trade can use it.</p></header>'+
      '<div class="omega-market-negotiation-grid">'+
      '<label>Partner country<select name="partnerCountryId" data-market-currency-partner required>'+targetOptions+'</select></label>'+
      '<label>Your role in the currency deal<select name="playerRole" data-market-currency-role><option value="BUYER">Player is the buyer</option><option value="SELLER">Player is the seller</option></select></label>'+
      '<label>Buyer currency<select name="buyerCurrencyCode" data-market-currency-buyer required>'+currencyOptions(playerCurrency)+'</select></label>'+
      '<label>Seller currency<select name="sellerCurrencyCode" data-market-currency-seller required>'+currencyOptions(partnerCurrency)+'</select></label>'+
      '<label>Buyer rate · local units per USD<input name="buyerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(playerRate===null?'':playerRate)+'" required></label>'+
      '<label>Seller rate · local units per USD<input name="sellerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(partnerRate===null?'':partnerRate)+'" required></label>'+
      '<label>Effective game turn<input name="effectiveTurn" type="number" min="'+esc(turnNow)+'" step="1" value="'+esc(turnNow)+'" required></label>'+
      '<label>Expiry game turn<input name="expiresTurn" type="number" min="'+esc(turnNow+1)+'" step="1" value="'+esc(turnNow+365)+'" required></label>'+
      '</div><p class="omega-market-negotiation-note">The rates are checked against the simulation FX reference and the bilateral agreement policy. No currency is created and no money moves when this proposal is sent.</p>'+
      '<button type="submit" '+(canSubmit&&bilateral&&typeof bilateral.proposeCurrencyAgreement==='function'&&currencyCatalog.length?'':'disabled')+'>Send currency terms to partner country</button></form>';
    const activeAndPendingCurrency='<section class="omega-market-currency-workspace"><header><span>TRADE &amp; COMMERCE · TWO-SIDED CONSENT</span><h3>Currency agreements</h3><p>Local-currency settlement belongs to the two trade partners, not the International Bank.</p></header>'+
      currencyForm+
      '<div class="omega-market-currency-columns"><section><h4>Incoming proposals · decide here</h4>'+currencyInboxMarkup+'</section>'+
      '<section><h4>Active currency agreements</h4>'+currencyActiveMarkup+'<h4>Outgoing proposals</h4>'+currencyOutboxMarkup+'</section></div></section>';
    const proposalMarkup=proposals.length?proposals.map(function(row){
      const partner=row.inboxStatus?row.requestorCountryId:row.targetCountryId;
      const status=row.inboxStatus||row.status||'UNKNOWN';
      return '<article class="omega-market-negotiation-record"><div><strong>'+esc(row.proposalId||'Proposal')+'</strong><span>'+esc(status)+'</span></div>'+
        '<small>'+esc(partner||'Counterparty not recorded')+' · '+esc(row.direction||'')+' · '+esc(row.resourceId||'Product unavailable')+'</small>'+
        '<small>'+esc(row.quantityPerDelivery||'—')+' per delivery @ '+esc(row.unitPrice||'—')+' · '+esc(row.priceModel||'FIXED')+'</small></article>';
    }).join(''):'<p class="omega-market-negotiation-empty">No bilateral proposals have been sent or received yet.</p>';
    const contractMarkup=Array.isArray(contracts)&&contracts.length?contracts.slice(-8).reverse().map(function(row){
      return '<article class="omega-market-negotiation-record"><div><strong>'+esc(row.agreementId||'Agreement')+'</strong><span>'+esc(row.status||'UNKNOWN')+'</span></div>'+
        '<small>'+esc(row.partnerCountryId||'Counterparty unavailable')+' · '+esc(row.role||'')+' · '+esc(row.resourceId||'Product unavailable')+'</small>'+
        '<small>'+esc(row.quantityPerDelivery||'—')+' per delivery · '+esc(row.intervalDays||'—')+' day interval</small></article>';
    }).join(''):'<p class="omega-market-negotiation-empty">No active bilateral agreement is recorded.</p>';
    const blockedReason=!playerCountry
      ?'Select a player country and start a game session before negotiating.'
      :!bilateral?'The bilateral agreement runtime is unavailable.'
      :!others.length?'No other country is currently available in the country registry.'
      :!usableProducts.length?'No tradeable commodity is registered in the current product catalog.'
      :'';
    const sellerSummary=intentDraft?
      '<section class="omega-market-negotiation-eoi"><div class="omega-market-negotiation-eoi-seller">'+
        '<span class="omega-market-negotiation-eoi-flag">'+esc(intentDraft.sellerFlag||'◉')+'</span>'+
        '<span><small>SELLER</small><strong>'+esc(intentDraft.sellerCountryName||intentDraft.sellerCountryId||tradeSeller)+'</strong>'+
        '<small>'+esc(intentDraft.sellerCountryId||tradeSeller)+'</small></span></div>'+
        '<div class="omega-market-negotiation-eoi-product"><small>PRODUCT</small><strong>'+esc(intentDraft.productName||resourceName(intentDraft.resourceId))+'</strong>'+
        '<small>'+esc(formatNegotiationMoney(intentDraft.quantityPerDelivery,'')+' per delivery')+'</small></div></section>'
      :'';
    const form='<form class="omega-market-negotiation-form" data-market-negotiation-form="true" data-player-country="'+esc(playerCountry)+'"'+
      ' data-market-currency-mode="USD" data-market-currency-code="USD"'+
      ' data-market-reference-seller-price="'+esc(sellerReferenceTotalPrice===null?'':sellerReferenceTotalPrice)+'"'+
      ' data-market-reference-seller-unit-price="'+esc(sellerReferenceUnitPrice===null?'':sellerReferenceUnitPrice)+'"'+
      ' data-market-reference-price="'+esc(referenceDisplayPrice===null?'':referenceDisplayPrice)+'"'+
      ' data-market-reference-unit-price="'+esc(initialReferenceUnit===null?'':initialReferenceUnit)+'"'+
      ' data-market-offer-ratio="1"'+
      ' data-market-quantity="'+esc(intentDraft?intentDraft.quantityPerDelivery:0)+'"'+
      ' data-market-seller-live-rate="'+esc(Number.isFinite(Number(sellerLiveRate))?sellerLiveRate:'')+'"'+
      ' data-market-buyer-agreement-rate="'+esc(activeBuyerRate||'')+'" data-market-seller-agreement-rate="'+esc(activeSellerRate||'')+'"'+
      ' data-market-buyer-currency="'+esc(activeBuyerCurrency)+'" data-market-seller-currency="'+esc(activeSellerCurrency)+'"'+
      ' data-market-agreement-id="'+esc(activePairCurrency&&activePairCurrency.agreementId||'')+'">'+
      '<header><span>NEW BILATERAL COMMITMENT</span><h3>Price negotiation</h3>'+
      '<p>Compare the seller quote with your counter-offer. The discount and total amount update while you edit.</p></header>'+
      sellerSummary+
      '<div class="omega-market-negotiation-grid">'+
      '<label>Partner country<select name="targetCountryId" required '+(intentDraft?'disabled':'')+'>'+targetOptions+'</select></label>'+
      '<label>Trade direction<select name="direction" required '+(intentDraft?'disabled':'')+'><option value="IMPORT"'+(draftDirection==='IMPORT'?' selected':'')+'>Import from partner</option><option value="EXPORT"'+(draftDirection==='EXPORT'?' selected':'')+'>Export to partner</option></select></label>'+
      '<label>Product<select name="resourceId" required '+(intentDraft?'disabled':'')+'>'+productOptions+'</select></label>'+
      '<label>Quantity per delivery<input name="quantityPerDelivery" type="number" min="0.000001" step="any" inputmode="decimal" required value="'+esc(intentDraft?intentDraft.quantityPerDelivery:'')+'" placeholder="Enter quantity"></label>'+
      '<div class="omega-market-negotiation-price-block"><label>Your total offer · per delivery<input name="totalOffer" data-market-price-input type="number" min="0.000001" step="any" inputmode="decimal" required value="'+esc(initialOffer)+'" placeholder="Enter your total offer"></label>'+
        '<span class="omega-market-negotiation-price-currency" data-market-price-currency>'+currencyLabel+'</span>'+
        '<small>Listed total amount: '+esc(sellerReferenceTotalPrice===null?'Not published':formatNegotiationMoney(referenceDisplayPrice,'USD'))+'</small></div>'+
      '<label class="omega-market-negotiation-discount">Price reduction (%)<input name="priceReductionPct" data-market-discount-input type="range" min="0" max="100" step="0.1" value="0" '+(referenceDisplayPrice===null?'disabled':'')+'>'+
        '<strong data-market-price-reduction-label>Reduction 0.00%</strong></label>'+
      '</div>'+
      '<div class="omega-market-currency-selection"><div><small>SETTLEMENT CURRENCY</small><strong>Choose the currency you want to trade in</strong></div>'+
        currencyButtons+
        '<select name="currencyAgreementId" data-market-currency-choice hidden>'+currencyTradeOptions(defaultPartner,draftDirection)+'</select>'+
        '<input type="hidden" name="currencyMode" value="USD">'+
      '</div>'+
      '<div class="omega-market-negotiation-price-summary">'+
        '<div><small>Reference total</small><strong data-market-price-reference-total>'+esc(formatNegotiationMoney(referenceDisplayPrice,'USD'))+'</strong></div>'+
        '<div><small>Your total offer</small><strong data-market-price-offer-total>'+esc(formatNegotiationMoney(referenceDisplayPrice,'USD'))+'</strong></div>'+
        '<div class="is-saving"><small>You save</small><strong data-market-price-savings>'+esc(formatNegotiationMoney(0,'USD'))+'</strong></div>'+
      '</div>'+
      '<div class="omega-market-negotiation-price-units"><span>Reference / unit <strong data-market-price-unit-reference>'+esc(formatNegotiationMoney(initialReferenceUnit,'USD'))+'</strong></span>'+
        '<span>Your offer / unit <strong data-market-price-unit-offer>'+esc(formatNegotiationMoney(initialReferenceUnit,'USD'))+'</strong></span>'+
        '<div class="omega-market-price-progress"><i data-market-price-progress style="width:0%"></i></div></div>'+
      '<div class="omega-market-negotiation-grid">'+
      '<label>Pricing model<select name="priceModel"><option value="FIXED">Fixed price</option><option value="MARKET_LINKED">Market linked</option></select></label>'+
      '<label>Agreement term<select name="durationMonths"><option value="12">12 months</option><option value="24">2 years</option><option value="60">5 years</option><option value="84">7 years</option><option value="120">10 years</option></select></label>'+
      '<label>Delivery interval<select name="intervalDays"><option value="30">Every 30 days</option><option value="90">Every 90 days</option><option value="180">Every 180 days</option><option value="365">Every 365 days</option></select></label>'+
      '<label>Quantity tolerance (%)<input name="quantityTolerancePct" type="number" min="0" max="50" step="0.1" value="5"></label>'+
      '</div>'+
      '<p class="omega-market-negotiation-note">USD is the international settlement option. Buyer and seller local currencies appear only when both countries have an active bilateral currency agreement. Local-currency offers are converted into the seller\'s contract price basis before validation.</p>'+
      '<p class="omega-market-negotiation-note">The bilateral runtime validates market evidence, supply, domestic demand, existing commitments, sanctions and payment capacity. Sending a proposal does not reserve stock or debit Treasury.</p>'+
      (invalidIntentDraft?'<p class="omega-market-negotiation-warning" role="status">This EOI no longer matches an available counterparty or seller identity. Reopen the EOI list and select it again.</p>':'')+
      (blockedReason?'<p class="omega-market-negotiation-warning" role="status">'+esc(blockedReason)+'</p>':'')+
      '<button type="submit" '+(canSubmit?'':'disabled')+'>Send price offer to seller</button></form>';
    return '<section class="omega-market-negotiation" data-market-negotiation="true">'+
      '<header class="omega-market-negotiation-heading"><div><span>TRADE &amp; COMMERCE · PLAYER COUNTRY '+esc(playerCountry)+'</span>'+
      '<h2>Negotiation workspace</h2><p>Seller, product, price, discount and currency terms are handled together on this tab.</p></div></header>'+
      (feedback?'<p class="omega-market-negotiation-feedback" role="status" aria-live="polite">'+esc(feedback)+'</p>':'')+
      form+
      activeAndPendingCurrency+
      '<section><h3>Recent proposals</h3><div class="omega-market-negotiation-records">'+proposalMarkup+'</div></section>'+
      '<section><h3>Active agreements</h3><div class="omega-market-negotiation-records">'+contractMarkup+'</div></section>'+
      '</section>';
  }

  function panelMarketTransactions(country) {
    const trade = g.OmegaGlobalTrade || g.Omega && g.Omega.GlobalTrade;
    if (!trade || typeof trade.getWorldActivity !== 'function')
      return '<section class="omega-market-activity"><div class="omega-market-empty">World trade activity runtime is unavailable.</div></section>';
    const activity = trade.getWorldActivity({ limit:249, perCountry:12 });
    const summary = activity?.summary || {};
    const rows = Array.isArray(activity?.records) ? activity.records : [];
    const countries = Array.isArray(activity?.countries) ? activity.countries : [];
    function countryName(code) {
      const key = String(code || '').trim().toUpperCase();
      try {
        const identity = (g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge)?.resolveCountry?.(key);
        const raw = identity?.raw?.raw || identity?.raw || identity || {};
        return String(raw.name || raw.countryName || raw.officialName || raw.displayName || key || 'Unknown');
      } catch (_) { return key || 'Unknown'; }
    }
    function activityNumber(value) {
      if (value === null || value === undefined || value === '') return '—';
      const numeric = Number(value);
      return Number.isFinite(numeric) ? numeric.toLocaleString('en-US', { maximumFractionDigits:2 }) : esc(value);
    }
    function cell(value) { return value === null || value === undefined || value === '' ? '—' : esc(value); }
    function policyText(policy) {
      if (!policy || typeof policy !== 'object') return 'Policy data not observed';
      const parts = [];
      if (policy.warState) parts.push('WAR');
      if (policy.sanctions) parts.push('SANCTIONS');
      if (policy.tradeAgreementActive) parts.push('Trade treaty active');
      else if (policy.relationObserved) parts.push('No active trade treaty');
      if (Number.isFinite(Number(policy.importTariffPct))) parts.push('Import tariff ' + Number(policy.importTariffPct).toFixed(1) + '%');
      if (policy.foreignPolicy) parts.push('Foreign: ' + policy.foreignPolicy);
      if (policy.tradePolicy) parts.push('Trade: ' + policy.tradePolicy);
      return parts.length ? parts.join(' · ') : 'No recorded policy constraints';
    }
    const countryRows = countries.map(function (row) {
      const last = row.lastActivity || 'No recorded trade action';
      const status = row.lastActivityTurn == null ? 'NO RECENT ACTIVITY' : 'TURN ' + row.lastActivityTurn;
      const policy = row.policy || {};
      const playerRelation = policy.relationScore == null ? 'Not observed' : Number(policy.relationScore * 100).toFixed(0) + '/100';
      const treaty = policy.tradeAgreementActive ? 'ACTIVE' : policy.relationObserved ? 'NONE' : '—';
      const conflict = policy.warState || policy.sanctions
        ? [policy.warState ? 'WAR' : '', policy.sanctions ? 'SANCTIONS' : ''].filter(Boolean).join(' / ')
        : 'No recorded conflict';
      return '<tr><td><strong>' + esc(countryName(row.countryId)) + '</strong><small>' + esc(row.countryId) + '</small></td>' +
        '<td>' + esc(String(row.settledRequestCount || 0)) + ' settled / ' + esc(String(row.pendingRequestCount || 0)) + ' pending</td>' +
        '<td>' + cell(playerRelation) + '</td><td>' + esc(treaty) + '</td><td>' + esc(conflict) + '</td>' +
        '<td>' + cell(policy.importTariffPct == null ? null : Number(policy.importTariffPct).toFixed(1) + '%') + '</td>' +
        '<td>' + cell(policy.foreignPolicy) + '</td><td>' + cell(policy.tradePolicy) + '</td>' +
        '<td>' + cell(last) + '</td><td>' + esc(status) + '</td></tr>';
    }).join('') || '<tr><td colspan="10">No country trade records are available.</td></tr>';
    const activityRows = rows.map(function (row) {
      const buyerName = countryName(row.buyerCountryId);
      const sellerName = countryName(row.sellerCountryId);
      const amount = row.totalValue == null ? '—' : activityNumber(row.totalValue) +
        (row.currency ? ' ' + esc(row.currency) : '');
      const quantity = row.quantity == null ? '—' : activityNumber(row.quantity);
      const reason = row.reason ? '<small>' + esc(row.reason) + '</small>' : '';
      return '<tr><td>' + esc(String(row.turn ?? '—')) + '</td><td><strong>' + esc(row.action || row.activityType) +
        '</strong><small>' + esc(row.status || 'UNKNOWN') + '</small></td><td>' + esc(buyerName) + '<small>' + esc(row.buyerCountryId || '') +
        '</small></td><td>' + esc(sellerName) + '<small>' + esc(row.sellerCountryId || '') +
        '</small></td><td>' + cell(row.resourceId) + '</td><td>' + quantity + '</td><td>' + amount + '</td><td>' +
        policyText(row.policy) + reason + '</td></tr>';
    }).join('') || '<tr><td colspan="8">No import requests, counterparty decisions or settled transactions have been recorded.</td></tr>';
    return '<section class="omega-market-activity">' +
      '<header class="omega-market-activity-heading"><div><h2>World market transactions</h2>' +
      '<p>Country requests, counterparty decisions and completed settlements. This is a read-only ledger view; prices and orders are not treated as completed trades.</p></div>' +
      '<button type="button" data-action="world-activity-refresh">Refresh activity</button></header>' +
      '<div class="omega-market-activity-metrics">' +
      '<article><small>Countries in registry</small><strong>' + activityNumber(summary.countryCount || 0) + '</strong></article>' +
      '<article><small>Countries with trade activity</small><strong>' + activityNumber(summary.countriesWithActivity || 0) + '</strong></article>' +
      '<article><small>Pending requests</small><strong>' + activityNumber(summary.pendingRequests || 0) + '</strong></article>' +
      '<article><small>Settled requests</small><strong>' + activityNumber(summary.settledRequests || 0) + '</strong></article></div>' +
      '<p class="omega-market-activity-note">Country status is read for up to 249 registered countries and 12 recent records per country. The country list includes every registered identity; the transaction feed shows the latest ' +
        activityNumber(summary.activityLimit || 249) + ' deduplicated actions. Opening this tab reads cached state only and never rebuilds the market or advances the simulation.</p>' +
      '<h3>Country participation and player-country policy</h3><div class="omega-market-activity-table-wrap omega-market-country-table"><table><thead><tr><th>Country</th><th>Settled / pending</th><th>Player relation</th><th>Trade treaty</th><th>War / sanctions</th><th>Import tariff</th><th>Foreign policy</th><th>Trade policy</th><th>Latest action</th><th>Last activity</th></tr></thead><tbody>' + countryRows +
      '</tbody></table></div><h3>Recent world transactions</h3>' +
      '<div class="omega-market-activity-table-wrap"><table><thead><tr><th>Turn</th><th>Action / status</th><th>Buyer</th><th>Seller</th><th>Commodity</th><th>Quantity</th><th>Recorded value</th><th>Policy constraints</th></tr></thead><tbody>' +
      activityRows + '</tbody></table></div></section>';
  }

  function panelPlayerSupplyLifeline(country) {
    const runtime = g.OmegaResourceNationalDemandRuntime || g.Omega && g.Omega.ResourceNationalDemandRuntime;
    const apiReady = !!(runtime && typeof runtime.getPlayerSupplyLifeline === 'function' &&
      typeof runtime.authorizePlayerSupplyLifeline === 'function');
    const current = apiReady ? runtime.getPlayerSupplyLifeline(country) : { accepted: false, status: 'UNAVAILABLE' };
    const policy = current && current.policy && typeof current.policy === 'object' ? current.policy : (current || {});
    const status = String(policy.status || current.status || 'UNAVAILABLE').toUpperCase();
    const resource = resourceBucket(country);
    const inventoryReady = !!(resource && resource.inventory && typeof resource.inventory === 'object');
    const playerEligible = status !== 'NOT_PLAYER_COUNTRY';
    const needsAuthorization = status === 'NOT_APPROVED' || status === 'EXPIRED';
    const canAuthorize = apiReady && needsAuthorization && playerEligible && inventoryReady;
    let actions = '';
    if (needsAuthorization) {
      actions = actionButton('authorize-player-supply-lifeline',
        status === 'EXPIRED' ? 'Renew 100-day automatic supply' : 'Authorize 100-day automatic supply',
        {}, !canAuthorize);
    }
    const term = Number.isFinite(Number(policy.termDays)) ? Number(policy.termDays) : 100;
    const elapsed = Number.isFinite(Number(policy.elapsedGameDays)) ? Number(policy.elapsedGameDays) : 0;
    const remaining = Number.isFinite(Number(policy.remainingGameDays))
      ? Math.max(0, Number(policy.remainingGameDays))
      : (status === 'NOT_APPROVED' ? term : null);
    const body = '<div class="omega-rescc-grid2">' +
      kv('Authorization term', term, 'game-days') +
      kv('Elapsed', elapsed, 'game-days') +
      kv('Remaining', remaining === null ? '—' : remaining, remaining === null ? '' : 'game-days') +
      kv('Automatic renewal', policy.automaticRenewal === true ? 'Enabled' : 'Disabled') +
      '</div><p class="omega-rescc-note">' +
      (status === 'ACTIVE'
        ? 'Automatic replenishment is authorized for this 100-day window. Review the warnings below and renew manually when the window expires.'
        : status === 'SCHEDULED'
          ? 'The authorization is saved and will start on the next eligible simulation turn.'
          : status === 'EXPIRED'
            ? 'The automatic replenishment window has expired. Existing inventory and already placed inbound shipments remain valid; no stock is removed by expiry.'
            : status === 'NOT_PLAYER_COUNTRY'
              ? 'Supply authorization is available only for the currently selected player country.'
              : status === 'UNAVAILABLE'
                ? 'The national demand runtime is not available in this session.'
                : !inventoryReady
                  ? 'The authoritative inventory has not loaded yet. Authorization stays disabled rather than inventing stock.'
                  : 'Authorize a 100-day window for stock-aware automatic replenishment. Approval is never renewed silently.') +
      '</p>';
    const alerts = Array.isArray(policy.alerts) ? policy.alerts.filter(function (a) {
      return a && a.status !== 'RESOLVED';
    }).slice(-5).reverse() : [];
    const alertBody = alerts.length
      ? '<h4 class="omega-rescc-section-title">Supply warnings</h4>' + alerts.map(function (a) {
          const detail = a.detail || {};
          const resourceId = detail.resourceId || detail.resource || '';
          const time = Number.isFinite(Number(a.remainingGameDays)) ? ' · ' + number(Number(a.remainingGameDays)) + ' days left' : '';
          return '<div class="omega-rescc-warning"><strong>' + esc(String(a.type || 'SUPPLY ALERT').replace(/_/g, ' ')) +
            '</strong>' + (resourceId ? ' · ' + esc(resourceName(resourceId)) : '') +
            time + '<div>' + esc(a.requiredAction || 'Review supply policy') + '</div></div>';
        }).join('')
      : '<p class="omega-rescc-note">No persisted supply warnings for this authorization.</p>';
    return card('100-day automatic supply', status, body + alertBody, actions);
  }
  function panelTrade(country) {
    const trade = g.OmegaGlobalTrade || g.Omega && g.Omega.GlobalTrade;
    const requests = Array.isArray(bucket('trade', country).importRequests) ? bucket('trade', country).importRequests : [];
    const ledger = bucket('trade', country).globalTradeLedger || {};
    const others = countryList().filter(function (c) { return c !== activeCountry(country); });
    const countries = others.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    const market = g.OmegaGlobalMarket || g.Omega && g.Omega.GlobalMarket;
    let productRows = [];
    try { productRows = market && typeof market.productCatalog === 'function' ? market.productCatalog() : []; } catch (_) { productRows = []; }
    if (!Array.isArray(productRows) || !productRows.length) {
      productRows = resources(country).map(function (r) { return Object.assign({}, r, { productType: 'RAW_RESOURCE' }); });
    }
    const optionRows = function (type, label) {
      return productRows.filter(function (row) { return row.productType === type; }).map(function (row) {
        return '<option value="' + esc(row.id || row.productId) + '">' + esc(row.name || row.id || row.productId) + ' · ' + esc(label) + '</option>';
      }).join('');
    };
    const rawOptions = optionRows('RAW_RESOURCE', 'Raw resource');
    const factoryOptions = optionRows('FACTORY_PRODUCT', 'Factory product');
    const resourceOpts = (rawOptions ? '<optgroup label="Raw resources">' + rawOptions + '</optgroup>' : '') +
      (factoryOptions ? '<optgroup label="Factory products">' + factoryOptions + '</optgroup>' : '');
    const form = '<form class="omega-rescc-form" data-search-item data-form="trade-request">' +
      '<h3>Create bilateral supply request</h3><div class="omega-rescc-formgrid">' +
      '<label>Seller country<select name="targetCountryId" required>' + countries + '</select></label>' +
      '<label>Commodity<select name="resourceId" required>' + resourceOpts + '</select></label>' +
      '<label>Quantity<input name="quantity" type="number" min="0.000001" step="any" required></label>' +
      '<label>Offered unit price<input name="unitPrice" type="number" min="0" step="any" required></label></div>' +
      '<p class="omega-rescc-note">Submitting records a request as SENT/OPEN. Choose either a raw resource or a factory product. Counterparty review, sanctions, stock, logistics and settlement rules determine what happens next.</p>' +
      '<button class="omega-rescc-button" type="submit"' + ((!trade || typeof trade.createRequest !== 'function' || !others.length || !resourceOpts) ? ' disabled' : '') +
      '>Submit supply request</button></form>';
    const bilateral = g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1;
    const bilateralState = bucket('trade', country) || {};
    const bilateralProposals = bilateral && typeof bilateral.getProposals === 'function'
      ? bilateral.getProposals(country) : { outbox: [], inbox: [] };
    const bilateralContracts = bilateral && typeof bilateral.getContracts === 'function' ? bilateral.getContracts(country) : [];
    const storedReports = bilateralState.bilateralMarketIntelligence && typeof bilateralState.bilateralMarketIntelligence === 'object'
      ? bilateralState.bilateralMarketIntelligence : {};
    const reportRows = Object.keys(storedReports).map(function (target) {
      const result = bilateral && typeof bilateral.getMarketReport === 'function' ? bilateral.getMarketReport(country, target) : null;
      const report = result && result.report;
      if (!report) return '';
      const needs = (report.importNeeds || []).slice(0, 3).map(function (row) {
        const price = row.expectedPrice && row.expectedPrice.status !== 'UNKNOWN'
          ? row.expectedPrice.status + ' · ' + number(row.expectedPrice.value, report.currency && report.currency.value || '') : 'Price unknown';
        return '<div class="omega-rescc-kv"><span>Import need · ' + esc(row.name || row.resourceId) + '</span><strong>' + esc(number(row.unmetDemand.value, row.unit || '')) + ' · ' + esc(price) + '</strong></div>';
      }).join('');
      const surpluses = (report.exportSurpluses || []).slice(0, 3).map(function (row) {
        const price = row.expectedPrice && row.expectedPrice.status !== 'UNKNOWN'
          ? row.expectedPrice.status + ' · ' + number(row.expectedPrice.value, report.currency && report.currency.value || '') : 'Price unknown';
        return '<div class="omega-rescc-kv"><span>Export surplus · ' + esc(row.name || row.resourceId) + '</span><strong>' + esc(number(row.exportableStock.value, row.unit || '')) + ' · ' + esc(price) + '</strong></div>';
      }).join('');
      const alternatives = report.alternativeMarkets || {};
      const alternativeCount = (alternatives.suppliersForImports || []).reduce(function (sum, row) { return sum + (row.alternatives || []).length; }, 0) +
        (alternatives.competingBuyersForExports || []).reduce(function (sum, row) { return sum + (row.alternatives || []).length; }, 0);
      return card('Market report · ' + target, result.status || report.freshnessStatus || 'UNKNOWN',
        '<div class="omega-rescc-kv"><span>Synced at (UTC)</span><strong>' + esc(report.generatedAt || 'UNKNOWN') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Simulation date / turn</span><strong>' + esc(report.simulationDate || 'UNKNOWN') + ' · ' + esc(report.generatedTurn) + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Data version / snapshot</span><strong>' + esc(report.dataVersion || 'UNKNOWN') + ' · ' + esc(report.snapshotId || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Evidence</span><strong>' + esc(report.evidenceCounts && (report.evidenceCounts.known || 0)) + ' known · ' + esc(report.evidenceCounts && (report.evidenceCounts.estimated || 0)) + ' estimated · ' + esc(report.evidenceCounts && (report.evidenceCounts.unknown || 0)) + ' unknown</strong></div>' +
        '<div class="omega-rescc-kv"><span>Counterparty payment capacity</span><strong>' + esc(report.paymentCapacity && report.paymentCapacity.value === 'NOT_DISCLOSED' ? 'Not publicly disclosed' : report.paymentCapacity && report.paymentCapacity.status || 'UNKNOWN') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Existing bilateral agreements</span><strong>' + esc(report.activeBilateralAgreementCount || 0) + '</strong></div>' +
        needs + surpluses + '<div class="omega-rescc-kv"><span>Alternative buyers / suppliers</span><strong>' + esc(alternativeCount) + '</strong></div>', '');
    }).join('');
    const proposalRows = (bilateralProposals.outbox || []).concat(bilateralProposals.inbox || []).slice(-20).reverse().map(function (row) {
      const review = row.review || row.decision || {};
      const displayStatus = row.inboxStatus || row.status || 'UNKNOWN';
      const counterparty = row.inboxStatus ? row.requestorCountryId : row.targetCountryId;
      const decisionFactors = review.decisionFactors || {};
      return card('Proposal · ' + esc(row.proposalId || '—'), displayStatus,
        '<div class="omega-rescc-kv"><span>Direction</span><strong>' + esc(row.direction || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Counterparty</span><strong>' + esc(counterparty || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Commodity / terms</span><strong>' + esc(row.resourceId || '—') + ' · ' + esc(row.quantityPerDelivery || '—') + ' @ ' + esc(row.unitPrice || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>AI decision</span><strong>' + esc(review.decision || 'PENDING') + '</strong></div>' +
        (decisionFactors.score !== undefined ? '<div class="omega-rescc-kv"><span>Decision score</span><strong>' + esc(decisionFactors.score) + '</strong></div>' : '') +
        (row.counterTerms ? '<div class="omega-rescc-kv"><span>Counteroffer</span><strong>' + esc(row.counterTerms.quantityPerDelivery || '—') + ' @ ' + esc(row.counterTerms.unitPrice || '—') + '</strong></div>' : ''),
        id(row.status) === 'COUNTER' ? actionButton('bilateral-accept-counter', 'Accept counteroffer', { 'proposal-id': row.proposalId }, false) : '');
    }).join('');
    const contractRows = bilateralContracts.slice(-20).reverse().map(function (row) {
      const consentedByPlayer = Array.isArray(row.terminationConsents) &&
        row.terminationConsents.map(function (value) { return String(value).toUpperCase(); }).includes(String(countryId).toUpperCase());
      const consentCount = Array.isArray(row.terminationConsents) ? row.terminationConsents.length : 0;
      return card('Agreement · ' + esc(row.agreementId || '—'), row.status || 'UNKNOWN',
        '<div class="omega-rescc-kv"><span>Partner / role</span><strong>' + esc(row.partnerCountryId || '—') + ' · ' + esc(row.role || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Commodity / delivery</span><strong>' + esc(row.resourceId || '—') + ' · ' + esc(row.quantityPerDelivery || '—') + ' / ' + esc(row.intervalDays || '—') + ' days</strong></div>' +
        '<div class="omega-rescc-kv"><span>Pricing / tolerance</span><strong>' + esc(row.priceModel || 'FIXED') + ' · ±' + esc(row.quantityTolerancePct || 0) + '%</strong></div>' +
        '<div class="omega-rescc-kv"><span>Payment</span><strong>' + esc(row.paymentSchedule || 'PER_DELIVERY_ON_SETTLEMENT') + ' · ' + esc(row.paymentCurrency || 'UNKNOWN') + ' / ' + esc(row.invoiceCurrency || row.currency || 'UNKNOWN') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Term / delivered</span><strong>' + esc(row.durationMonths || '—') + ' months · ' + esc(row.deliveredQuantity || 0) + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Next delivery / expiry</span><strong>' + esc(row.nextDeliveryTurn || '—') + ' / ' + esc(row.endTurn || '—') + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Mutual termination consent</span><strong>' + esc(consentCount) + ' / 2' + (consentedByPlayer ? ' · Your consent recorded' : '') + '</strong></div>' +
        '<div class="omega-rescc-actions">' +
        actionButton('bilateral-renew', 'Request renewal', { 'agreement-id': row.agreementId, 'duration-months': row.durationMonths || 12 }, false) +
        actionButton('bilateral-termination-consent', consentedByPlayer ? 'Revoke consent' : 'Approve mutual termination', { 'agreement-id': row.agreementId, 'consented': consentedByPlayer ? 'true' : 'false' }, false) +
        actionButton('bilateral-terminate', 'Terminate', { 'agreement-id': row.agreementId }, false) + '</div>', '');
    }).join('');
    const syncForm = '<form class="omega-rescc-form" data-search-item data-form="bilateral-market-sync">' +
      '<h3>Synchronize target-country market</h3><div class="omega-rescc-formgrid">' +
      '<label>Target country<select name="targetCountryId" required>' + countries + '</select></label></div>' +
      '<p class="omega-rescc-note">Runs an on-demand market analysis. It labels evidence as Known, Estimated or Unknown and reports demand, surplus, pricing, payment-capacity disclosure, existing agreements and alternative buyers or suppliers. Counterparty Treasury balances remain private.</p>' +
      '<button class="omega-rescc-button" type="submit"' + ((!bilateral || typeof bilateral.syncMarket !== 'function' || !others.length) ? ' disabled' : '') + '>Synchronize market</button></form>';
    const proposalForm = '<form class="omega-rescc-form" data-search-item data-form="bilateral-proposal">' +
      '<h3>Negotiate bilateral agreement</h3><div class="omega-rescc-formgrid">' +
      '<label>Target country<select name="targetCountryId" required>' + countries + '</select></label>' +
      '<label>Trade direction<select name="direction"><option value="IMPORT">Import from target</option><option value="EXPORT">Export to target</option></select></label>' +
      '<label>Product<select name="resourceId" required>' + resourceOpts + '</select></label>' +
      '<label>Quantity per delivery<input name="quantityPerDelivery" type="number" min="0.000001" step="any" required></label>' +
      '<label>Initial / offered unit price<input name="unitPrice" type="number" min="0.000001" step="any" required></label>' +
      '<label>Pricing model<select name="priceModel"><option value="FIXED">Fixed price</option><option value="MARKET_LINKED">Market-linked price</option></select></label>' +
      '<label>Market price adjustment (%)<input name="marketAdjustmentPct" type="number" min="-50" max="100" step="0.1" value="0"></label>' +
      '<label>Agreement term<select name="durationMonths"><option value="12">12 months</option><option value="24">2 years</option><option value="60">5 years</option><option value="84">7 years</option><option value="120">10 years</option></select></label>' +
      '<label>Delivery interval<select name="intervalDays"><option value="30">Every 30 days</option><option value="90">Every 90 days</option><option value="180">Every 180 days</option><option value="365">Every 365 days</option></select></label>' +
      '<label>Quantity tolerance (%)<input name="quantityTolerancePct" type="number" min="0" max="50" step="0.1" value="0"></label>' +
      '<label>Early termination penalty (%)<input name="terminationPenaltyPct" type="number" min="0" max="100" step="0.1" value="0"></label>' +
      '<label>Relationship penalty if breached (points)<input name="relationshipPenaltyPoints" type="number" min="0" max="100" step="1" value="5"></label></div>' +
      '<p class="omega-rescc-note">The system checks your own inventory, domestic requirements, current commitments, expected supply and buyer foreign-currency capacity before sending. Each delivery is paid through the existing Global Trade FX/Treasury settlement in the buyer settlement currency against the seller invoice currency. Deferred or advance-payment schedules are not supported in this version.</p>' +
      '<button class="omega-rescc-button" type="submit"' + ((!bilateral || typeof bilateral.createProposal !== 'function' || !others.length || !resourceOpts) ? ' disabled' : '') + '>Analyze and send proposal</button></form>';
    const bilateralBalanceRows = others.slice(0, 8).map(function (partner) {
      const balance = bilateral && typeof bilateral.getBilateralTradeBalance === 'function' ? bilateral.getBilateralTradeBalance(country, partner) : null;
      if (!balance || balance.status !== 'OBSERVED_SETTLEMENTS_ONLY' || !balance.settledTransactionCount) return '';
      return card('Trade with ' + partner, balance.tradePosition || 'UNKNOWN',
        '<div class="omega-rescc-kv"><span>Exports</span><strong>' + esc(number(balance.totalExportValue, balance.currency || '')) + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Imports</span><strong>' + esc(number(balance.totalImportValue, balance.currency || '')) + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Balance</span><strong>' + esc(number(balance.tradeBalance, balance.currency || '')) + '</strong></div>' +
        '<div class="omega-rescc-kv"><span>Settled transactions</span><strong>' + esc(balance.settledTransactionCount) + '</strong></div>', '');
    }).join('');
    return (trade && trade.diagnostics ? diagnosticCard('Global trade diagnostics', trade.diagnostics()) : empty('Global trade engine is not available.')) +
      panelPlayerSupplyLifeline(country) + form +
      '<h3 class="omega-rescc-section-title">Bilateral trade agreements</h3>' + syncForm + proposalForm +
      (reportRows || empty('No market intelligence reports.')) +
      '<h3 class="omega-rescc-section-title">Bilateral proposals</h3>' + (proposalRows || empty('No bilateral proposals recorded.')) +
      '<h3 class="omega-rescc-section-title">Active agreements and renewals</h3>' + (contractRows || empty('No bilateral agreements recorded.')) +
      '<h3 class="omega-rescc-section-title">Settled bilateral trade balance</h3>' + (bilateralBalanceRows || empty('No settled bilateral trade balance recorded.')) +
      '<h3 class="omega-rescc-section-title">Import requests and settlement status</h3>' + statusRows(requests) +
      '<h3 class="omega-rescc-section-title">Global trade ledger</h3>' + diagnosticCard('Ledger counters', {
        requests: Array.isArray(ledger.requests) ? ledger.requests.length : 0,
        decisions: Array.isArray(ledger.decisions) ? ledger.decisions.length : 0,
        settlements: Array.isArray(ledger.settlements) ? ledger.settlements.length : 0
      }) + statusRows(Array.isArray(ledger.settlements) ? ledger.settlements : []);
  }

  function panelProductionLine(country) {
    const selectedCountry = activeCountry(country);
    const r = resourceBucket(selectedCountry);
    const econ = bucket('economy', selectedCountry);
    const trade = bucket('trade', selectedCountry);
    const network = r.industrialNetwork && typeof r.industrialNetwork === 'object' ? r.industrialNetwork : {};
    const mines = Array.isArray(r.mines) ? r.mines : [];
    const mineLedger = Array.isArray(r.mineProductionLedger) ? r.mineProductionLedger : [];
    const batches = Array.isArray(r.batches) ? r.batches : [];
    const rawWarehouse = r.warehouse && typeof r.warehouse === 'object' ? r.warehouse : {};
    const processedWarehouse = r.processedWarehouse && typeof r.processedWarehouse === 'object' ? r.processedWarehouse : {};
    const rawStock = rawWarehouse.availableByResource && typeof rawWarehouse.availableByResource === 'object'
      ? rawWarehouse.availableByResource : {};
    const finishedStock = processedWarehouse.availableByResource && typeof processedWarehouse.availableByResource === 'object'
      ? processedWarehouse.availableByResource : {};
    const flows = Array.isArray(network.siteFlowLedger) ? network.siteFlowLedger : [];
    const shipments = Array.isArray(network.shipments) ? network.shipments : [];
    const factories = allFactories(selectedCountry);
    const cycles = network.factoryProductionCycles && typeof network.factoryProductionCycles === 'object'
      ? network.factoryProductionCycles
      : (econ.industrialRuntime && econ.industrialRuntime.factoryProductionCycles) || {};
    const activeCycles = Object.values(cycles).filter(function (row) {
      return row && ['IN_PROGRESS','RUNNING','PAUSED'].includes(String(row.status || '').toUpperCase());
    });
    const processedStages = ['PROCESSED','INTERMEDIATE','FINISHED','REFINED','OUTPUT'];
    const finishedBatches = batches.filter(function (row) {
      return row && processedStages.includes(String(row.stage || '').toUpperCase()) &&
        Number(row.remainingQuantity != null ? row.remainingQuantity : row.quantity) > 0;
    });
    const privateOwnerPattern = /PRIVATE|NON[\s_-]*GOVERNMENT|ENTERPRISE/i;
    const governmentOwnerPattern = /STATE|GOVERNMENT|PUBLIC|SOVEREIGN/i;
    function factoryOwnership(asset) {
      const labels = [asset && asset.ownerType, asset && asset.ownershipType,
        asset && asset.ownershipModel, asset && asset.ownerCategory].filter(Boolean).join(' ').toUpperCase();
      if (privateOwnerPattern.test(labels)) return 'PRIVATE';
      if (governmentOwnerPattern.test(labels)) return 'GOVERNMENT';
      const owner = String(asset && (asset.ownerCompanyId || asset.ownerId || asset.companyId) || '').trim().toUpperCase();
      if (/^(PRIVATE|ENTERPRISE|CORPORATE)[_-]/.test(owner)) return 'PRIVATE';
      if (/^(STATE|GOVERNMENT|PUBLIC|SOVEREIGN)[_-]/.test(owner)) return 'GOVERNMENT';
      return 'UNVERIFIED';
    }
    const privateFactories = factories.filter(function (asset) { return factoryOwnership(asset) === 'PRIVATE'; });
    const governmentFactories = factories.filter(function (asset) { return factoryOwnership(asset) === 'GOVERNMENT'; });
    const unverifiedFactories = factories.length - privateFactories.length - governmentFactories.length;
    const activeStatuses = new Set(['IN_TRANSIT','BLOCKED_ROUTE_BLOCKADE','BLOCKED_LEDGER_MISMATCH',
      'BLOCKED_BATCH_LEDGER_MISMATCH','BLOCKED_FACTORY_MISSING']);
    const activeShipments = shipments.filter(function (row) {
      return row && activeStatuses.has(String(row.status || '').toUpperCase());
    });
    const routeIds = new Set();
    flows.forEach(function (row) {
      [row && row.mineLogisticsRouteId, row && row.factoryRouteId, row && row.routeId,
        row && row.routeProfile && row.routeProfile.routeId].forEach(function (value) {
        if (value) routeIds.add(String(value));
      });
    });
    shipments.forEach(function (row) { if (row && row.routeId) routeIds.add(String(row.routeId)); });
    const offerBook = trade.offerBook;
    const offers = Array.isArray(offerBook) ? offerBook :
      (offerBook && typeof offerBook === 'object' ? Object.keys(offerBook).map(function (key) { return offerBook[key]; }) : []);
    const sales = Array.isArray(trade.domesticSales) ? trade.domesticSales : [];
    const market = g.OmegaGlobalMarket || (g.Omega && g.Omega.GlobalMarket) || null;
    const marketAvailable = !!(market && typeof market.productCatalog === 'function');
    const rawRows = Object.keys(rawStock).filter(function (id) { return Number(rawStock[id]) > 0; }).sort();
    const finishedRows = Object.keys(finishedStock).filter(function (id) { return Number(finishedStock[id]) > 0; }).sort();
    const mineActive = mines.filter(function (row) {
      return /ACTIVE|DEPLETING|OPERATING|RUNNING/.test(String(row.operationalStatus || row.status || '').toUpperCase());
    }).length;
    const currentTurn = Number(state().simulation && state().simulation.turn) || 1;
    const sim = state().simulation || {};
    const playerCountry = sim.session && sim.session.playerCountryId || sim.playerCountryId || state().playerCountryId || '';
    const playerScope = playerCountry ? normaliseCountry(playerCountry) : '';
    const scopeLabel = playerScope
      ? (playerScope === selectedCountry ? 'PLAYER COUNTRY · TURN-DRIVEN' : 'COUNTRY VIEW · PLAYER PIPELINE RUNS ONLY FOR ' + playerScope)
      : 'PLAYER COUNTRY NOT SELECTED';
    function manageButton(panel, label) {
      return '<button type="button" class="omega-rescc-button" data-panel="' + esc(panel) + '">' + esc(label) + '</button>';
    }
    const extractionRows = mineLedger.slice(-6).reverse().map(function (row) {
      return '<div class="omega-rescc-line"><span>' + esc(row.mineName || row.mineId || row.siteId || 'Mine') +
        '<small>' + esc(row.resourceId || 'Resource') + ' · ' + esc(row.batchId || 'Batch not recorded') + '</small></span>' +
        '<strong>' + number(row.quantity ?? row.producedQuantity) + '</strong><em>' + esc(row.status || 'RECORDED') + '</em></div>';
    }).join('') || empty('No committed mine-production receipt is recorded for this country.');
    const shipmentRows = shipments.slice(-6).reverse().map(function (row) {
      return '<div class="omega-rescc-line"><span>' + esc(row.shipmentId || row.routeId || 'Shipment') +
        '<small>' + esc(row.shipmentType || 'Transport') + ' · ' + esc(row.batchId || 'Batch not recorded') + '</small></span>' +
        '<strong>' + number(row.quantity) + '</strong><em>' + esc(row.status || 'STATUS NOT RECORDED') + '</em></div>';
    }).join('') || empty('No mine or factory shipment is recorded for this country.');
    const factoryRows = factories.slice(0, 12).map(function (asset) {
      const id = String(asset.id || asset.assetId || asset.factoryId || asset.projectId || 'FACTORY_ID_NOT_RECORDED');
      const cycle = cycles[id] || null;
      return '<div class="omega-rescc-line"><span>' + esc(id) +
        '<small>' + esc(asset.factoryType || asset.type || asset.facilityType || 'Factory type not recorded') +
        ' · ' + esc(factoryOwnership(asset)) + ' · ' + esc(asset.ownerCompanyId || asset.companyId || 'Owner not recorded') + '</small></span>' +
        '<strong>' + esc(asset.status || 'STATUS NOT RECORDED') + '</strong><em>' +
        esc(cycle && cycle.status || asset.lastProductionTurn || 'No active cycle') + '</em></div>';
    }).join('') || empty('No commissioned factory asset is recorded for this country.');
    const finishedRowsHtml = finishedBatches.slice(-6).reverse().map(function (row) {
      return '<div class="omega-rescc-line"><span>' + esc(row.resourceId || row.productId || 'Finished good') +
        '<small>' + esc(row.batchId || 'Batch not recorded') + ' · ' + esc(row.stage || 'OUTPUT') + '</small></span>' +
        '<strong>' + number(row.remainingQuantity != null ? row.remainingQuantity : row.quantity) + '</strong>' +
        '<em>' + esc(row.ownerCompanyId || row.companyId || 'Owner not recorded') + '</em></div>';
    }).join('') || empty('No finished-goods batch is recorded yet.');
    const marketHost = '<div id="omega-rescc-production-market" class="omega-rescc-market-host" style="display:none"></div>';
    const stageFlow = '<div class="omega-rescc-grid2">' +
      kv('Resource production', mines.length + ' mine records · ' + mineActive + ' active') +
      kv('Raw warehouse', rawRows.length + ' stocked resources') +
      kv('Routes', routeIds.size + ' known route identities') +
      kv('In-transit / blocked shipments', activeShipments.length) +
      kv('Government factories', governmentFactories.length) +
      kv('Non-government factories', privateFactories.length) +
      kv('Unverified factory ownership', unverifiedFactories) +
      kv('Running factory cycles', activeCycles.length) +
      kv('Finished-goods batches', finishedBatches.length) +
      kv('Processed warehouse', finishedRows.length + ' stocked products') +
      kv('Market offers', offers.length) +
      kv('Domestic sales records', sales.length) +
      '</div>';
    const stageCards =
      card('Resource production', mines.length ? mineActive + ' active / ' + mines.length + ' recorded' : 'NO MINE RECORDS',
        '<div class="omega-rescc-grid2">' + kv('Committed mine receipts', mineLedger.length) +
        kv('Current-turn mine receipts', mineLedger.filter(function (row) { return Number(row.turn) === currentTurn; }).length) + '</div>' +
        '<h4 class="omega-rescc-section-title">Latest resource output</h4>' + extractionRows,
        manageButton('extraction','Manage resource production')) +
      card('Raw-material warehouse', rawRows.length ? rawRows.length + ' stocked resources' : 'NO RAW STOCK RECORDED',
        '<div class="omega-rescc-grid2">' + kv('Warehouse ID', rawWarehouse.warehouseId || 'Not recorded') +
        kv('Tracked batches', batches.filter(function (row) { return !processedStages.includes(String(row.stage || '').toUpperCase()); }).length) + '</div>' +
        (rawRows.map(function (id) { return '<div class="omega-rescc-line"><span>' + esc(id) + '</span><strong>' + number(rawStock[id]) + '</strong><em>available</em></div>'; }).join('') ||
          empty('Raw warehouse availability has not been recorded.')),
        manageButton('inventory','Manage warehouses and stock')) +
      card('Routes and deliveries', routeIds.size + ' route identities · ' + activeShipments.length + ' active shipments',
        '<div class="omega-rescc-grid2">' + kv('Site logistics flows', flows.length) +
        kv('Recorded shipments', shipments.length) + '</div>' + shipmentRows,
        manageButton('logistics','Manage routes and shipments')) +
      card('Government factory production', governmentFactories.length + ' explicitly government-owned factories',
        '<div class="omega-rescc-grid2">' + kv('Running cycles', activeCycles.length) +
        kv('Production assets', governmentFactories.length) + '</div>' + factoryRows,
        manageButton('industrial','Manage government factories')) +
      card('Non-government factory production', privateFactories.length + ' explicitly private / enterprise-owned factories',
        '<div class="omega-rescc-grid2">' + kv('Private company factories', privateFactories.length) +
        kv('Finished batches with recorded company ownership', finishedBatches.filter(function (row) { return factoryOwnership(row) === 'PRIVATE'; }).length) + '</div>' +
        (privateFactories.map(function (asset) {
          return '<div class="omega-rescc-line"><span>' + esc(asset.id || asset.assetId || asset.factoryId || 'Private factory') +
            '<small>' + esc(asset.factoryType || asset.type || 'Factory type not recorded') + ' · ' +
            esc(asset.ownerCompanyId || asset.companyId || 'Company not recorded') + '</small></span>' +
            '<strong>' + esc(asset.status || 'STATUS NOT RECORDED') + '</strong><em>' +
            esc(cycles[String(asset.id || asset.assetId || asset.factoryId || '')]?.status || 'No active cycle') + '</em></div>';
        }).join('') || empty('No explicitly non-government factory asset is registered for this country.')),
        manageButton('industrial','Manage private-company factories')) +
      card('Finished goods and processing', finishedRows.length + ' processed products · ' + finishedBatches.length + ' output batches',
        '<div class="omega-rescc-grid2">' + kv('Processed warehouse ID', processedWarehouse.warehouseId || 'Not recorded') +
        kv('Processing cycles in progress', activeCycles.length) + '</div>' +
        (finishedRows.map(function (id) { return '<div class="omega-rescc-line"><span>' + esc(id) + '</span><strong>' +
          number(finishedStock[id]) + '</strong><em>stored</em></div>'; }).join('') || '') + finishedRowsHtml,
        manageButton('processing','Manage factory production')) +
      card('Market and trade', offers.length + ' recorded offers · ' + sales.length + ' domestic sales records',
        '<div class="omega-rescc-grid2">' + kv('Global market renderer', marketAvailable ? 'AVAILABLE' : 'NOT AVAILABLE') +
        kv('Settlement records', Array.isArray(trade.globalTradeLedger && trade.globalTradeLedger.settlements)
          ? trade.globalTradeLedger.settlements.length : 0) + '</div>' +
        '<div class="omega-rescc-muted">This view uses the same market runtime as Trade & Commerce. Market actions and prices are not simulated a second time.</div>',
        actionButton('open-production-market','Open Global Commodity Market',{},!marketAvailable) +
        manageButton('trade','Manage supply contracts'));
    return '<div class="omega-rescc-card omega-rescc-card--wide"><div class="omega-rescc-cardhead"><strong>Production line execution scope</strong><span class="omega-rescc-pill">TURN ' +
      esc(currentTurn) + '</span></div><div class="omega-rescc-cardbody"><div class="omega-rescc-grid2">' +
      kv('Selected country', selectedCountry) + kv('Simulation scope', scopeLabel) +
      kv('Production sequence', 'Mine → Raw warehouse → Route → Factory → Finished goods → Market') +
      kv('Private and government runtime', 'Shared inventory, shipment, production and settlement ledgers') +
      '</div><div class="omega-rescc-muted">The line advances on committed simulation turns for the selected player country. Viewing another country does not run its production systems.</div></div></div>' +
      '<div class="omega-rescc-grid2">' + stageCards + '</div>' +
      '<div class="omega-rescc-card omega-rescc-card--wide"><div class="omega-rescc-cardhead"><strong>End-to-end production state</strong><span class="omega-rescc-pill">' +
      (mineLedger.length || batches.length || shipments.length || factories.length ? 'LIVE RECORDS' : 'NO PRODUCTION RECORDS') +
      '</span></div><div class="omega-rescc-cardbody">' + stageFlow + '</div></div>' +
      marketHost;
  }

  function panelValue(country) {
    const fin = bucket('finance', country);
    const econ = bucket('economy', country);
    const t = bucket('trade', country);
    const r = resourceBucket(country);
    const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
    const fund = r.sovereignWealthFund || fin.sovereignWealthFund || fin.sovereign_wealth_fund || econ.sovereignWealthFund || econ.sovereign_wealth_fund || null;
    const tradeLedger = t.globalTradeLedger || {};
    const receipts = fin.treasuryLedger || fin.treasuryEntries || fin.ledger || [];
    const contributions = fund && Array.isArray(fund.contributions) ? fund.contributions : [];
    const swfForm = '<form class="omega-rescc-form" data-search-item data-form="swf-capitalise"><h3>Capitalise sovereign wealth fund</h3>' +
      '<p class="omega-rescc-note">This transfers native treasury units. No USD conversion or independent FX rate is assumed.</p>' +
      '<label>Contribution amount (native treasury units)<input name="amount" type="number" min="0.000001" step="any" required placeholder="Enter amount"></label>' +
      '<button class="omega-rescc-button" type="submit"' + (!(policy && typeof policy.capitalizeSovereignWealthFund === 'function') ? ' disabled' : '') + '>Debit treasury and capitalise fund</button></form>';
    return '<div class="omega-rescc-metrics"><div><span>Available treasury balance</span><strong>' + number(fin.available ?? fin.cash) +
      '</strong></div><div><span>Financial reserves</span><strong>' + number(fin.reserves) +
      '</strong></div><div><span>Currency</span><strong>' + esc(fin.currencyCode || t.settlementCurrency || 'Not recorded') + '</strong></div></div>' +
      card('Sovereign Wealth Fund state', fund ? 'RUNTIME RECORD FOUND' : 'NOT REGISTERED',
        fund ? '<pre class="omega-rescc-json">' + shortJson(fund) + '</pre>' :
          '<div class="omega-rescc-warning">No fund is capitalised yet. The form below uses an authoritative treasury debit and records a contribution only after that debit succeeds.</div>', '') +
      swfForm + '<h3 class="omega-rescc-section-title">Fund contribution ledger</h3>' + statusRows(contributions) +
      card('Recorded fiscal and trade activity', 'OBSERVED LEDGER COUNTS',
        '<div class="omega-rescc-grid2">' + kv('Treasury records', Array.isArray(receipts) ? receipts.length : null) +
        kv('Trade requests', Array.isArray(r.importRequests) ? r.importRequests.length : (Array.isArray(t.importRequests) ? t.importRequests.length : 0)) +
        kv('Settlements', Array.isArray(tradeLedger.settlements) ? tradeLedger.settlements.length : 0) +
        kv('Resource batches', Array.isArray(r.batches) ? r.batches.length : 0) + '</div>', '') +
      '<h3 class="omega-rescc-section-title">Treasury records</h3>' +
      (Array.isArray(receipts) ? statusRows(receipts) : empty('No treasury ledger array is exposed at the common state paths.')) +
      '<h3 class="omega-rescc-section-title">Recent settled trades</h3>' +
      statusRows(Array.isArray(tradeLedger.settlements) ? tradeLedger.settlements : []);
  }
  function panelCascade(country) {
    const r = resourceBucket(country);
    const shipments = Array.isArray(r.industrialNetwork && r.industrialNetwork.shipments) ? r.industrialNetwork.shipments : [];
    const hardening = g.OmegaResourceSystemHardening || g.Omega && g.Omega.ResourceSystemHardening;
    const form = '<form class="omega-rescc-form" data-search-item data-form="cascade">' +
      '<h3>Evaluate transport constraint scenario</h3><p class="omega-rescc-note">This is non-mutating. It reports active policy blockades separately from player-entered hypothetical multipliers.</p><div class="omega-rescc-formgrid">' +
      '<label>Destination country (optional ISO3)<input name="targetCountryId" type="text" maxlength="3" placeholder="e.g. SAU"></label>' +
      '<label>Resource ID<input name="resourceId" type="text" required value="crude_oil"></label>' +
      '<label>Transport mode<select name="transportMode"><option value="ship">Ship</option><option value="pipeline">Pipeline</option><option value="rail">Rail</option><option value="truck">Truck</option></select></label>' +
      '<label>Route ID (optional)<input name="routeId" type="text"></label>' +
      '<label>Factory ID (optional)<input name="factoryId" type="text"></label>' +
      '<label>Terrain multiplier<input name="terrainMultiplier" type="number" min="0.1" max="1" step="0.05" value="1"></label>' +
      '<label>Infrastructure multiplier<input name="infrastructureMultiplier" type="number" min="0.1" max="1" step="0.05" value="1"></label>' +
      '<label>War effect<select name="atWar"><option value="false">No observed war constraint</option><option value="true">Apply war multiplier</option></select></label>' +
      '<label>Sanctions effect<select name="sanctioned"><option value="false">No sanctions multiplier</option><option value="true">Apply sanctions multiplier</option></select></label>' +
      '<label>Border state<select name="borderOpen"><option value="true">Open</option><option value="false">Closed</option></select></label>' +
      '<label>Blockade state<select name="blockaded"><option value="false">Not blockaded</option><option value="true">Blockaded</option></select></label></div>' +
      '<button class="omega-rescc-button" type="submit"' + (!hardening || !hardening.logisticsConstraints ? ' disabled' : '') +
      '>Calculate constraint multipliers</button></form>';
    return (hardening && hardening.diagnostics ? diagnosticCard('Hardening runtime diagnostics', hardening.diagnostics()) : empty('Logistics hardening runtime is unavailable.')) +
      form + (lastCascade ? diagnosticCard('Last sandbox calculation (non-mutating)', lastCascade) : '') +
      '<h3 class="omega-rescc-section-title">Current shipment consequences</h3>' +
      (shipments.length ? statusRows(shipments) : empty('No shipment state is recorded for this country.'));
  }
  function panelCognitive(country) {
    const profile = engine() && engine().getCountryResourceProfile ? engine().getCountryResourceProfile(country) : null;
    const os = g.OmegaCognitiveOS || g.Omega && (g.Omega.CognitiveOS || g.Omega.Cognitive);
    const questions = [
      'Are the resource quantities based on observed or explicitly simulated values?',
      'Is a compatible production or extraction asset registered?',
      'Is there enough unreserved material for the proposed action?',
      'Are reserve and inventory units compatible?',
      'Is the expected transport path open?',
      'Are relevant sanctions or conflict constraints known?',
      'Is a seller price backed by a real offer or only a reference?',
      'Can the treasury afford the cost with an observed balance?',
      'Are technology prerequisites satisfied?',
      'Does the action preserve site and country identity?',
      'Is downstream factory capacity available?',
      'Is the consequence visible in an authoritative ledger?'
    ];
    const options = '<option value="">Select assessment</option><option value="proceed">Verified / proceed</option>' +
      '<option value="review">Uncertain / review</option><option value="block">Failed / block</option>';
    const form = '<form class="omega-rescc-form" data-search-item data-form="cognitive"><h3>12-question server AI decision gate</h3>' +
      '<p class="omega-rescc-note">Select exactly which action is being reviewed. Nuclear construction costs and timing come from the ruleset; SWF reviews are bound to the entered treasury amount. A valid server-side Gemini assessment is required, and each approval is limited to one matching action. If the API key, model, or response is unavailable, no verdict is recorded. These are simulation assumptions, not real-world measurements or guaranteed facts.</p>' +
      '<label class="omega-rescc-question"><span>Action under review</span><select name="operation" required><option value="">Select action</option><option value="POWER_PROJECT">Nuclear baseload construction (2.4 GW ruleset)</option><option value="SWF_CAPITALIZATION">Sovereign wealth fund capitalization</option></select></label>' +
      '<label class="omega-rescc-question"><span>SWF contribution amount (native treasury units; required only for SWF)</span><input type="number" name="requestedAmount" min="0.01" step="any" placeholder="Leave blank for nuclear construction" /></label>' +
      questions.map(function (q, i) {
        return '<label class="omega-rescc-question"><span>' + (i + 1) + '. ' + esc(q) + '</span>' +
          '<select name="q' + (i + 1) + '" required>' + options + '</select></label>';
      }).join('') + '<button class="omega-rescc-button" type="submit">Evaluate selected action with server AI</button></form>';
    const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
    const decisions = Array.isArray(resourceBucket(country).cognitiveDecisionLedger) ? resourceBucket(country).cognitiveDecisionLedger : [];
    return card('Cognitive runtime availability', policy && typeof policy.evaluateCognitiveGate === 'function' ? 'LOCAL POLICY PERSISTENCE READY' : (os ? 'COGNITIVE OBJECT FOUND; PERSISTENCE API UNAVAILABLE' : 'NO COGNITIVE GATE API CONFIRMED'),
      '<div class="omega-rescc-grid2">' + kv('Runtime object', os ? 'Available' : null) +
      kv('Policy decision persistence', policy && typeof policy.evaluateCognitiveGate === 'function' ? 'Available' : null) +
      kv('Profile record', profile && profile.identity && (profile.identity.name || profile.identity.officialName)) + '</div>' +
      '<p class="omega-rescc-note">A PROCEED verdict is bound to the selected operation and, for SWF, its exact amount. A new high-impact action requires a fresh AI assessment. Player answers alone cannot approve actions. REVIEW, BLOCK, expired, missing, mismatched, or failed assessments prevent the action.</p>', '') +
      form + '<h3 class="omega-rescc-section-title">Persisted strategic gate decisions</h3>' + statusRows(decisions);
  }
  function panelPower(country){
    const network=g.Omega&&g.Omega.ResourceIndustrialNetwork,r=resourceBucket(country);
    const energy=resources(country).filter(x=>/oil|gas|uranium|coal|power|energy|hydrogen/i.test(String(x.id)+' '+String(x.name)));
    const sites=siteRows(country).filter(site=>/oil|gas|uranium|coal|power|energy|hydrogen/i.test(String(site.resourceId||site.real&&site.real.resourceId||site.identity&&site.identity.resourceTypeId||'')+' '+String(site.siteName||site.name||'')));
    const profileCards=sites.slice(0,120).map(site=>{
      const src=site.sourceSiteRecord&&typeof site.sourceSiteRecord==='object'?site.sourceSiteRecord:{},q=site.quantitative||src.quantitative||{},prod=q.production||{},reserve=q.reserve||site.simulation&&site.simulation.reserve||{},rv=reserve&&typeof reserve==='object'?(reserve.quantity??reserve.value??reserve.amount):reserve;
      return card(site.siteName||site.name||site.siteId,'FILE-BACKED SITE PROFILE','<div class="omega-rescc-grid2">'+kv('Site ID',site.siteId)+kv('Commodity',site.resourceId||site.real&&site.real.resourceId||site.identity&&site.identity.resourceTypeId)+kv('Profile production rate',prod.rate??site.productionRate??site.dailyRate,prod.unit||site.unit?' '+(prod.unit||site.unit):'')+kv('Profile reserve',rv,reserve&&typeof reserve==='object'?reserve.unit||'':'')+kv('Source authority',site.sourceAuthority||src.sourceAuthority||src.dataAuthority||'NOT_RECORDED')+'</div><p class="omega-rescc-note">Profile data is not proof of current-turn production.</p>','');
    }).join('');
    const projects=Array.isArray(r.industrialNetwork&&r.industrialNetwork.projects)?r.industrialNetwork.projects:(Array.isArray(bucket('economy',country).projects)?bucket('economy',country).projects:[]);
    const contracts=Array.isArray(r.industrialNetwork&&r.industrialNetwork.technologyContracts)?r.industrialNetwork.technologyContracts:[];
    const research=Array.isArray(r.technologyResearchProjects)?r.technologyResearchProjects:[];
    const policy=g.OmegaResourceStrategicPolicyRuntime||g.Omega&&g.Omega.ResourceStrategicPolicyRuntime;
    const powerProjects=Array.isArray(r.powerProjects)?r.powerProjects:[];
    const powerAssets=Array.isArray(r.powerAssets)?r.powerAssets:[];
    const generation=r.powerGeneration||{};
    const generationLedger=Array.isArray(r.powerGenerationLedger)?r.powerGenerationLedger:[];
    const controls='<div class="omega-rescc-actions">'+
      actionButton('power-project','Start 2.4 GW nuclear baseload project',{'project-type':'NUCLEAR_BASELOAD'},!(policy&&typeof policy.startPowerProject==='function'))+
      actionButton('industry-tech','Start advanced gas-compression research',{'technology-id':'ADVANCED_GAS_COMPRESSION',mode:'RESEARCH'},!(network&&network.startTechnologyProject))+
      actionButton('industry-tech','Start enhanced oil-recovery research',{'technology-id':'ENHANCED_OIL_RECOVERY',mode:'RESEARCH'},!(network&&network.startTechnologyProject))+'</div>';
    return '<div class="omega-rescc-warning">Nuclear power is a simulated ruleset project, not measured plant capacity. Construction charges native treasury units (not a claimed USD conversion), advances by simulation turns, then generates only when fuel inventory and carbon quota checks allow it. Generation factors are scenario assumptions.</div>'+
      '<div class="omega-rescc-metrics"><div><span>Installed power capacity (MW)</span><strong>'+number(generation.installedCapacityMw)+'</strong></div><div><span>Generated energy this turn (MWh)</span><strong>'+number(generation.generatedMwh)+'</strong></div></div>'+
      controls+
      '<h3 class="omega-rescc-section-title">Power construction projects</h3>'+statusRows(powerProjects)+
      '<h3 class="omega-rescc-section-title">Commissioned power assets</h3>'+statusRows(powerAssets)+
      '<h3 class="omega-rescc-section-title">Power generation ledger</h3>'+statusRows(generationLedger)+
      '<h3 class="omega-rescc-section-title">Live energy commodity state</h3>'+
      (energy.map(x=>card(x.name||x.id,x.id,'<div class="omega-rescc-grid2">'+kv('Production/day',x.dailyProduction)+kv('Inventory',x.inventory)+kv('Reserve',x.reserve)+kv('Unit',x.unit)+'</div>','')).join('')||empty('No matching energy resource rows are recorded in live commodity state.'))+
      '<h3 class="omega-rescc-section-title">Energy site profiles from existing data files</h3>'+(profileCards||empty('No energy-related site profile is recorded for this country.'))+(sites.length>120?'<p class="omega-rescc-note">Showing 120 of '+sites.length+' profiles.</p>':'')+
      '<h3 class="omega-rescc-section-title">Energy and infrastructure project records</h3>'+statusRows(projects)+
      '<h3 class="omega-rescc-section-title">Industrial technology contracts</h3>'+statusRows(contracts)+
      '<h3 class="omega-rescc-section-title">Resource research runtime projects</h3>'+statusRows(research)+
      '<h3 class="omega-rescc-section-title">Current mine and power-related outputs</h3>'+statusRows(Array.isArray(r.mineProductionLedger)?r.mineProductionLedger:[]);
  }
  function panelEnvironment(country) {
    const network = g.Omega && g.Omega.ResourceIndustrialNetwork;
    const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
    const r = resourceBucket(country);
    const env = r.environment || r.environmental || bucket('economy', country).environment || {};
    const projects = Array.isArray(r.industrialNetwork && r.industrialNetwork.projects) ? r.industrialNetwork.projects :
      (Array.isArray(bucket('economy', country).projects) ? bucket('economy', country).projects : []);
    const technologyContracts = Array.isArray(r.industrialNetwork && r.industrialNetwork.technologyContracts) ? r.industrialNetwork.technologyContracts : [];
    const researchProjects = Array.isArray(r.technologyResearchProjects) ? r.technologyResearchProjects : [];
    const quota = r.carbonQuota || null;
    const carbonLedger = Array.isArray(r.carbonEmissionsLedger) ? r.carbonEmissionsLedger : [];
    const enforcementLedger = Array.isArray(r.carbonQuotaEnforcementLedger) ? r.carbonQuotaEnforcementLedger : [];
    const envLedger = Array.isArray(r.environmentalLedger) ? r.environmentalLedger : [];
    const quotaForm = '<form class="omega-rescc-form" data-search-item data-form="carbon-quota"><h3>Set carbon allowance</h3>' +
      '<p class="omega-rescc-note">Separate CO₂-equivalent accounting in tonnes. Factors are simulated gameplay assumptions, not measured national emissions.</p>' +
      '<div class="omega-rescc-formgrid"><label>Allowance (tonnes CO₂e)<input name="allowanceTonnesCo2e" type="number" min="0" step="any" required value="' + esc(quota && quota.allowanceTonnesCo2e != null ? quota.allowanceTonnesCo2e : '') + '" placeholder="Enter allowance"></label>' +
      '<label>Period (turns)<input name="periodTurns" type="number" min="1" step="1" required value="' + esc(quota && quota.periodTurns != null ? quota.periodTurns : 365) + '"></label></div>' +
      '<button class="omega-rescc-button" type="submit"' + (!(policy && typeof policy.setCarbonQuota === 'function') ? ' disabled' : '') + '>Save authoritative quota</button></form>';
    const emissionForm = '<form class="omega-rescc-form" data-search-item data-form="carbon-emission"><h3>Record explicit CO₂e scenario value</h3>' +
      '<p class="omega-rescc-note">This is a user-entered simulation record, not a sensor reading.</p><div class="omega-rescc-formgrid">' +
      '<label>Quantity (tonnes CO₂e)<input name="quantityTonnesCo2e" type="number" min="0.000001" step="any" required></label>' +
      '<label>Source label<input name="source" type="text" required placeholder="e.g. user-entered scenario"></label></div>' +
      '<button class="omega-rescc-button" type="submit"' + (!(policy && typeof policy.recordCarbonEmission === 'function') ? ' disabled' : '') + '>Record emission entry</button></form>';
    const remediationForm = '<form class="omega-rescc-form" data-search-item data-form="remediation"><h3>Fund site remediation</h3>' +
      '<p class="omega-rescc-note">Uses the authoritative treasury debit and environmental ledger. Amount is a site-index reduction, not tonnes of pollution removed.</p>' +
      '<div class="omega-rescc-formgrid"><label>Canonical site ID<input name="siteId" type="text" required placeholder="SITE_..."></label>' +
      '<label>Remediation amount (site index)<input name="amount" type="number" min="1" max="25" step="any" required value="1"></label></div>' +
      '<button class="omega-rescc-button" type="submit"' + (!(policy && typeof policy.remediateSite === 'function') ? ' disabled' : '') + '>Debit treasury and remediate</button></form>';
    const controls = '<div class="omega-rescc-actions">' +
      actionButton('industry-tech', 'Research water recycling', { 'technology-id': 'WATER_RECYCLING', mode: 'RESEARCH' }, !(network && network.startTechnologyProject)) +
      actionButton('industry-tech', 'Research tailings reprocessing', { 'technology-id': 'TAILINGS_REPROCESSING', mode: 'RESEARCH' }, !(network && network.startTechnologyProject)) + '</div>';
    return '<p class="omega-rescc-note">Environmental impact, emissions accounting, quotas and remediation are distinct state records. Emission factors are marked as simulated and are never presented as measured data.</p>' +
      card('Environmental runtime state', Object.keys(env).length ? 'STATE FOUND' : 'NO LEGACY ENVIRONMENT OBJECT',
        Object.keys(env).length ? '<pre class="omega-rescc-json">' + shortJson(env) + '</pre>' : empty('No legacy environment object is recorded; see authoritative environmental/carbon ledgers below.'), '') +
      card('Active carbon quota', quota ? String(quota.status || 'UNKNOWN') : 'NO ACTIVE QUOTA',
        '<div class="omega-rescc-grid2">' + kv('Quota ID', quota && quota.quotaId) + kv('Allowance (tonnes CO₂e)', quota && quota.allowanceTonnesCo2e) +
        kv('Period (turns)', quota && quota.periodTurns) + kv('Start turn', quota && quota.startTurn) + kv('Unit', quota && quota.unit) + '</div>', '') +
      quotaForm + emissionForm + remediationForm + controls +
      '<h3 class="omega-rescc-section-title">CO₂e emission ledger</h3>' + statusRows(carbonLedger) +
      '<h3 class="omega-rescc-section-title">Carbon quota enforcement violations and remediation follow-up</h3>' +
      (enforcementLedger.length ? statusRows(enforcementLedger) : empty('No quota violation has been recorded. Blocked attempts are kept separately from emissions actually committed.')) +
      '<h3 class="omega-rescc-section-title">Environmental impact and remediation ledger</h3>' + statusRows(envLedger) +
      '<h3 class="omega-rescc-section-title">Construction projects</h3>' + statusRows(projects) +
      '<h3 class="omega-rescc-section-title">Industrial technology contracts</h3>' + statusRows(technologyContracts) +
      '<h3 class="omega-rescc-section-title">Resource research runtime projects</h3>' + statusRows(researchProjects) +
      '<h3 class="omega-rescc-section-title">Tailings and by-product records</h3>' +
      statusRows(Array.isArray(r.byproducts) ? r.byproducts : (Array.isArray(r.tailings) ? r.tailings : []));
  }
  function panelContent(panel, country) {
    switch (panel) {
      case 'matrix': return panelMatrix(country);
      case 'production-line': return panelProductionLine(country);
      case 'ontology': return panelOntology(country);
      case 'reserves': return panelReserves(country);
      case 'deposits': return panelDeposits(country);
      case 'extraction': return panelExtraction(country);
      case 'processing': return panelProcessing(country);
      case 'inventory': return panelInventory(country);
      case 'logistics': return panelLogistics(country);
      case 'industrial': return panelIndustrial(country);
      case 'trade': return panelTrade(country);
      case 'value': return panelValue(country);
      case 'cascade': return panelCascade(country);
      case 'cognitive': return panelCognitive(country);
      case 'power': return panelPower(country);
      case 'environment': return panelEnvironment(country);
      default: return panelMatrix(country);
    }
  }
  function renderMarketDashboard(root, country, options) {
    options = options || {};
    if (!root || typeof root.addEventListener !== 'function') {
      return { ok:false, code:'MARKET_DASHBOARD_ROOT_REQUIRED' };
    }
    const selectedCountry = activeCountry(country || options.countryId || countryId);
    selectedMarketView = options.initialView === 'transactions' ? 'transactions' :
      options.initialView === 'commodities' ? 'commodities' : 'intentions';
    if (options.initialView === 'negotiate') selectedMarketView = 'negotiate';
    if (options.initialView === 'industry') selectedMarketView = 'industry';
    root.__omegaMarketDashboardOptions = {
      countryId: selectedCountry,
      onClose: typeof options.onClose === 'function' ? options.onClose : null
    };

    let marketIntentFeedback = '';
    function marketDailyPipelinePanelContent(countryCode) {
      const cid=activeCountry(countryCode),raw=g.__OMEGA_DAILY_PIPELINE_STATUS__;
      const snapshot=raw&&activeCountry(raw.countryId)===cid?raw:null;
      const domains=snapshot&&snapshot.domains&&typeof snapshot.domains==='object'?snapshot.domains:{};
      const stages=[
        ['resources','MINES / RAW STOCK'],
        ['industrial','FACTORY PRODUCTION'],
        ['food','FOOD SUPPLY'],
        ['treasury','TREASURY'],
        ['market','COMMODITY MARKET']
      ];
      const changed=String(snapshot?.lastChangedDomain||'').toLowerCase();
      const phaseStatus=String(snapshot?.phaseStatus||'').toUpperCase();
      const activeLabel=stages.find(row=>row[0]===changed);
      const cards=stages.map(row=>{
        const item=domains[row[0]]||{},status=String(item.status||'WAITING').toUpperCase();
        const active=status==='RUNNING'||(row[0]===changed&&phaseStatus==='RUNNING');
        const summary=String(item.summary||item.reason||(status==='WAITING'?'Waiting for this stage':'Status recorded'));
        const border=active?'rgba(49,205,255,.85)':status==='COMPLETED'?'rgba(58,210,157,.55)':'rgba(111,149,183,.28)';
        return '<article data-omega-daily-pipeline-stage="'+row[0]+'" data-status="'+esc(status)+'" style="flex:1 1 128px;min-width:0;padding:7px 9px;border:1px solid '+border+';border-radius:8px;background:'+(active?'rgba(11,65,91,.72)':'rgba(5,21,38,.58)')+'">'+
          '<small style="display:block;color:#8fb4ce;font-size:9px;letter-spacing:.06em">'+row[1]+'</small>'+
          '<strong style="display:block;margin:3px 0;color:'+(active?'#84e4ff':status==='COMPLETED'?'#8de4bd':'#d4e2ed')+';font-size:10px">'+status+'</strong>'+
          '<span style="display:block;color:#94aabd;font-size:9px;line-height:1.35">'+esc(summary)+'</span></article>';
      }).join('');
      const headline=snapshot?'DAY '+esc(snapshot.turn)+' · '+esc(cid):'WAITING FOR FIRST GAME DAY';
      const activity=phaseStatus==='RUNNING'&&activeLabel?'ACTIVE: '+activeLabel[1]:(snapshot?'LAST: '+String(activeLabel?.[1]||changed||'TURN UPDATE'):'AWAITING TURN');
      return '<header style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:7px"><strong style="color:#d9f3ff;font-size:10px;letter-spacing:.08em">LIVE DAILY EXECUTION</strong><span style="color:#8fdcff;font-size:9px;font-weight:800">'+headline+' · '+esc(activity)+'</span></header>'+
        '<div style="display:flex;flex-wrap:wrap;gap:6px">'+cards+'</div>';
    }
    function marketDailyPipelinePanelMarkup(countryCode) {
      return '<section data-omega-daily-pipeline data-country-id="'+esc(activeCountry(countryCode))+'" aria-live="polite" style="margin:8px 0 10px;padding:9px;border:1px solid rgba(71,158,205,.34);border-radius:10px;background:linear-gradient(135deg,rgba(7,30,51,.94),rgba(5,18,34,.9))">'+
        marketDailyPipelinePanelContent(countryCode)+'</section>';
    }
    function updateMarketDailyPipelineStatusPanel(root,countryCode) {
      const panel=root&&root.querySelector&&root.querySelector('[data-omega-daily-pipeline]');
      if(!panel)return false;
      panel.innerHTML=marketDailyPipelinePanelContent(countryCode);
      if(panel.setAttribute)panel.setAttribute('data-country-id',activeCountry(countryCode));
      return true;
    }
    function marketEventMatchesDashboardCountry(event,countryCode) {
      const detail=event&&event.detail&&typeof event.detail==='object'?event.detail:{};
      const payload=detail.payload&&typeof detail.payload==='object'?detail.payload:detail;
      const values=[detail.countryId,detail.countryCode,detail.playerCountryId,detail.sourceCountryId,
        detail.buyerCountryId,detail.sellerCountryId,detail.targetCountryId,detail.counterpartyCountryId,
        detail.destinationCountryId,payload.countryId,payload.countryCode,payload.playerCountryId,
        payload.sourceCountryId,payload.buyerCountryId,payload.sellerCountryId,payload.targetCountryId,
        payload.counterpartyCountryId,payload.destinationCountryId]
        .filter(value=>value!==undefined&&value!==null&&String(value).trim()!=='')
        .map(value=>activeCountry(value))
        .filter(value=>value&&value!=='GLOBAL'&&value!=='WORLD');
      return !values.length||values.includes(activeCountry(countryCode));
    }

    function renderEmbedded(updateMode) {
      const current = root.__omegaMarketDashboardOptions || {};
      const scopedCountry = activeCountry(current.countryId || selectedCountry);
      const embeddedCss =
        '.omega-rescc-market-embedded{width:100%!important;max-width:none!important;height:auto!important;max-height:none!important;min-height:0;min-width:0;box-sizing:border-box;display:block;overflow:visible!important;border:0;border-radius:0;box-shadow:none}' +
        '.omega-rescc-market-embedded>.omega-rescc-content{display:block;min-width:0;min-height:0;height:auto!important;flex:0 0 auto;overflow:visible!important;padding:0!important}' +
        '.omega-rescc-market-embedded .omega-market-dashboard{min-height:0;width:100%;padding:0 0 12px}' +
        '.omega-rescc-market-embedded .omega-market-header{margin:0}';
      const marketViewTabs = '<nav class="omega-market-view-tabs" aria-label="World market views">' +
        '<button type="button" data-market-view="intentions" aria-current="' + (selectedMarketView === 'intentions' ? 'page' : 'false') + '">Country Intentions</button>' +
        '<button type="button" data-market-view="commodities" aria-current="' + (selectedMarketView === 'commodities' ? 'page' : 'false') + '">Commodities</button>' +
        '<button type="button" data-market-view="transactions" aria-current="' + (selectedMarketView === 'transactions' ? 'page' : 'false') + '">Transactions</button>' +
        '<button type="button" data-market-view="negotiate" aria-current="' + (selectedMarketView === 'negotiate' ? 'page' : 'false') + '">Negotiation</button>' +
        '<button type="button" data-market-view="industry" aria-current="' + (selectedMarketView === 'industry' ? 'page' : 'false') + '">Industry</button></nav>';
      const marketBody = selectedMarketView === 'transactions'
        ? panelMarketTransactions(scopedCountry)
        : selectedMarketView === 'negotiate' ? panelMarketNegotiation(scopedCountry, marketIntentFeedback)
          : selectedMarketView === 'industry' ? panelMarketIndustry(scopedCountry)
            : selectedMarketView === 'intentions' ? panelMarketIntentions(scopedCountry, marketIntentFeedback)
              : panelMarket(scopedCountry);
      const activityCss = '.omega-market-view-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}' +
        '.omega-market-view-tabs button{min-height:36px;padding:7px 12px;border:1px solid #28516d;border-radius:8px;background:#0b2034;color:#d5edf8;font:inherit;font-size:11px;font-weight:800}' +
        '.omega-market-view-tabs button[aria-current="page"]{border-color:#22c9ff;background:#0b4260;color:#f0fbff}' +
        '.omega-market-activity{display:flex;flex-direction:column;gap:12px;min-width:0;color:#dbeafe}' +
        '.omega-market-activity-heading{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap}' +
        '.omega-market-activity-heading h2{margin:0;font-size:18px;color:#e0f7ff}.omega-market-activity-heading p,.omega-market-activity-note{color:#9fb8ca;font-size:11px;line-height:1.5;margin:5px 0}' +
        '.omega-market-activity-heading button{border:1px solid #27739a;border-radius:7px;background:#0b2d48;color:#e0f2fe;padding:8px 12px;font:inherit;font-weight:700}' +
        '.omega-market-activity-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}' +
        '.omega-market-activity-metrics article{border:1px solid #23445e;background:#0a1b2b;border-radius:8px;padding:10px;min-width:0}' +
        '.omega-market-activity-metrics small{display:block;color:#9fb8ca;font-size:10px}.omega-market-activity-metrics strong{display:block;color:#7dd3fc;font-size:18px;margin-top:4px}' +
        '.omega-market-activity h3{font-size:13px;color:#bae6fd;margin:10px 0 0}' +
        '.omega-market-activity-table-wrap{max-height:430px;overflow:auto;border:1px solid #203c54;border-radius:8px;background:#071522;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}' +
        '.omega-market-country-table{max-height:280px}' +
        '.omega-market-activity table{width:100%;border-collapse:collapse;min-width:850px;font-size:11px}' +
        '.omega-market-activity th,.omega-market-activity td{padding:8px;border-bottom:1px solid #1d3448;text-align:left;vertical-align:top;white-space:normal}' +
        '.omega-market-activity th{position:sticky;top:0;background:#102b42;color:#bae6fd;z-index:1}' +
        '.omega-market-activity td small{display:block;color:#8ba8bb;font-size:10px;margin-top:3px}' +
        '.omega-industry-factory-card{border:1px solid #25445c;background:#091b2a;border-radius:9px;padding:10px;margin:8px 0;min-width:0}' +
        '.omega-industry-factory-card>header{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap}' +
        '.omega-industry-factory-card>header strong{font-size:12px;color:#e0f2fe}.omega-industry-factory-card>header small{display:block;color:#8daec6;font-size:9px;margin-top:3px}' +
        '.omega-industry-factory-card h4,.omega-market-industry h4{font-size:10px;color:#9cc6dd;margin:9px 0 4px}' +
        '.omega-industry-flow-row{display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-top:1px solid #173247;font-size:10px;flex-wrap:wrap}' +
        '.omega-industry-flow-row>span:last-child{text-align:right;color:#c9e3f1}.omega-industry-warning{color:#fbbf24}.omega-industry-good{color:#86efac}' +
        '.omega-industry-status{font-size:9px;color:#a7f3d0;border:1px solid #28614f;border-radius:20px;padding:3px 7px}' +
        '.omega-market-industry section{min-width:0}' +
        '@media(max-width:600px){.omega-market-activity-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.omega-market-activity-heading{align-items:stretch}}' +
        '.omega-market-intentions{display:flex;flex-direction:column;gap:10px;min-width:0;color:#e2f3ff}' +
        '.omega-market-intentions-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:12px;border:1px solid #23618a;border-radius:10px;background:linear-gradient(135deg,#0a2945,#07172c)}' +
        '.omega-market-intentions-heading>div>span{font-size:9px;font-weight:800;letter-spacing:.12em;color:#62d9ff}.omega-market-intentions-heading h2{margin:4px 0;font-size:20px;color:#f1f9ff}.omega-market-intentions-heading p{margin:0;color:#9fc0d9;font-size:11px;line-height:1.45}' +
        '.omega-market-intentions-turn{padding:5px 8px;border:1px solid #25658a;border-radius:6px;color:#9edcff;font-size:10px;font-weight:800}' +
        '.omega-market-intent-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}.omega-market-intent-metrics article{min-width:0;padding:9px;border:1px solid #1c425e;border-radius:8px;background:#091a2b}.omega-market-intent-metrics small{display:block;color:#91b0c9;font-size:9px}.omega-market-intent-metrics strong{display:block;margin-top:3px;color:#dff6ff;font-size:17px;font-variant-numeric:tabular-nums}' +
        '.omega-market-intentions-note{margin:0;padding:8px 10px;border-left:2px solid #227da4;background:#071929;color:#8daec6;font-size:10px;line-height:1.5}' +
        '.omega-market-intent-filters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:10px;border:1px solid #234b66;border-radius:9px;background:linear-gradient(135deg,#0a2237,#071624)}.omega-market-intent-filters label{display:flex;flex-direction:column;gap:5px;min-width:0;color:#b8d8eb;font-size:10px;font-weight:800}.omega-market-intent-filters select{width:100%;min-width:0;min-height:38px;box-sizing:border-box;padding:8px;border:1px solid #315c78;border-radius:7px;background:#04121f;color:#e8f6ff;font:inherit;font-size:11px}.omega-market-intent-filters select:disabled{opacity:.6;cursor:not-allowed}.omega-market-intent-filter-summary{grid-column:1/-1;margin:0;color:#8faec4;font-size:10px;line-height:1.45}' +
        '.omega-market-intent-row{display:grid;grid-template-columns:minmax(125px,1fr) minmax(140px,1.1fr) minmax(0,2.6fr) auto;align-items:center;gap:9px;padding:10px;border:1px solid #22445f;border-radius:9px;background:linear-gradient(135deg,#0b2034,#071523)}' +
        '.omega-market-intent-country{display:flex;align-items:center;gap:8px;min-width:0}.omega-market-intent-country>span:nth-child(2){display:flex;flex-direction:column;min-width:0;flex:1}.omega-market-intent-country>span:nth-child(2)>strong{font-size:12px;color:#e7f5ff}.omega-market-intent-country>span:nth-child(2)>small{font-size:9px;color:#83a4bd}' +
        '.omega-market-intent-flag{font-size:19px}.omega-market-intent-badge{padding:4px 7px;border-radius:6px;font-size:9px;font-weight:850;white-space:nowrap}.omega-market-intent-badge.is-buy{color:#8bdcff;background:#103b5a;border:1px solid #28648b}.omega-market-intent-badge.is-sell{color:#9aebcc;background:#0d3b35;border:1px solid #22695a}' +
        '.omega-market-intent-statement{padding:10px 12px;border:1px solid #1a354b;border-radius:6px;background:#061321;color:#d9edfa;font-size:14px;font-weight:850;letter-spacing:.04em}' +
        '.omega-market-intent-values{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}.omega-market-intent-values>div{min-width:0;padding:7px;border:1px solid #1a354b;border-radius:6px;background:#061321}.omega-market-intent-values small{display:block;color:#7f9db4;font-size:9px;line-height:1.3}.omega-market-intent-values strong{display:block;margin-top:2px;color:#d9edfa;font-size:10px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}' +
        '.omega-market-intent-actions{display:flex;justify-content:flex-end}.omega-market-intent-actions button{min-height:34px;padding:7px 11px;border:1px solid #258d9f;border-radius:7px;background:linear-gradient(145deg,#0b5963,#0b3147);color:#e0fbff;font:inherit;font-size:10px;font-weight:800;cursor:pointer}.omega-market-intent-actions button:active{transform:translateY(1px)}' +
        '.omega-market-intent-feedback{padding:10px;border:1px solid #28768a;border-radius:8px;background:#082738;color:#c8f4ff;font-size:11px}.omega-market-intentions-empty{padding:20px;border:1px dashed #34546b;border-radius:9px;color:#9ab7ca;text-align:center;font-size:11px}' +
        '.omega-market-negotiation{display:flex;flex-direction:column;gap:12px;min-width:0;color:#e3f5ff}.omega-market-negotiation-heading{padding:12px;border:1px solid #276184;border-radius:10px;background:linear-gradient(135deg,#0b2945,#071626)}.omega-market-negotiation-heading span,.omega-market-negotiation-form header>span{font-size:9px;font-weight:850;letter-spacing:.1em;color:#6cddff}.omega-market-negotiation-heading h2{margin:4px 0;font-size:20px}.omega-market-negotiation-heading p,.omega-market-negotiation-form header p{margin:0;color:#9bb9ce;font-size:11px;line-height:1.5}.omega-market-negotiation-form{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid #28516d;border-radius:10px;background:#081a2b}.omega-market-negotiation-form h3{margin:3px 0 5px;color:#e5f7ff;font-size:16px}.omega-market-negotiation-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.omega-market-negotiation-grid label{display:flex;flex-direction:column;gap:4px;min-width:0;color:#b9d6e8;font-size:10px;font-weight:700}.omega-market-negotiation-grid input,.omega-market-negotiation-grid select{width:100%;min-width:0;min-height:38px;box-sizing:border-box;padding:8px;border:1px solid #31536d;border-radius:7px;background:#030d18;color:#ecf7ff;font:inherit;font-size:11px}.omega-market-negotiation-note{margin:0;color:#91afc4;font-size:10px;line-height:1.5}.omega-market-negotiation-warning,.omega-market-negotiation-feedback{margin:0;padding:9px;border:1px solid #8b6734;border-radius:7px;background:#261d11;color:#f4d9a9;font-size:10px;line-height:1.45}.omega-market-negotiation-feedback{border-color:#28768a;background:#082738;color:#c8f4ff}.omega-market-negotiation-form>button{min-height:40px;padding:8px 13px;border:1px solid #2aaba0;border-radius:8px;background:linear-gradient(145deg,#0d7169,#0d3c4f);color:#eafffb;font:inherit;font-size:11px;font-weight:850}.omega-market-negotiation-form>button:disabled{opacity:.45;cursor:not-allowed}.omega-market-negotiation>section{display:flex;flex-direction:column;gap:7px}.omega-market-negotiation>section h3{margin:0;color:#b9e8f8;font-size:13px}.omega-market-negotiation-records{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.omega-market-negotiation-record{min-width:0;padding:9px;border:1px solid #23445e;border-radius:8px;background:#071725;overflow-wrap:anywhere}.omega-market-negotiation-record>div{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}.omega-market-negotiation-record strong{color:#e0f5ff;font-size:10px}.omega-market-negotiation-record span{color:#8fe5ce;font-size:9px;font-weight:800}.omega-market-negotiation-record small{display:block;margin-top:4px;color:#9cb6c9;font-size:9px}.omega-market-negotiation-empty{padding:12px;border:1px dashed #34546b;border-radius:8px;color:#9ab7ca;text-align:center;font-size:10px}@media(max-width:600px){.omega-market-negotiation-grid,.omega-market-negotiation-records{grid-template-columns:1fr}}' +
        '@media(max-width:900px){.omega-market-intent-row{grid-template-columns:minmax(130px,1fr) minmax(0,1fr)}.omega-market-intent-values{grid-column:1/-1;grid-template-columns:repeat(4,minmax(0,1fr))}.omega-market-intent-actions{grid-column:1/-1}}' +
        '@media(max-width:600px){.omega-market-intent-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.omega-market-intent-filters{grid-template-columns:minmax(0,1fr)}.omega-market-intent-filter-summary{grid-column:auto}.omega-market-intent-row{grid-template-columns:minmax(0,1fr)}.omega-market-intent-values{grid-column:auto;grid-template-columns:repeat(2,minmax(0,1fr))}.omega-market-intent-country{flex-wrap:wrap}.omega-market-intent-badge{margin-left:28px}.omega-market-intent-actions{grid-column:auto}}';
      const rendered = '<style>' + css() + embeddedCss + activityCss + '</style>' +
        '<div class="omega-rescc-shell omega-rescc-shell--market omega-rescc-market-embedded" role="region" aria-label="Global Commodity Market">' +
        marketViewTabs + marketDailyPipelinePanelMarkup(scopedCountry) +
        '<main class="omega-rescc-content">' + marketBody + '</main></div>';
      if (updateMode === 'detail') {
        const detailStart = rendered.indexOf('<main class="omega-market-detail">');
        const detailBodyStart = detailStart >= 0 ? rendered.indexOf('>', detailStart) + 1 : -1;
        const detailEnd = detailBodyStart > 0 ? rendered.indexOf('</main>', detailBodyStart) : -1;
        const currentDetail = typeof root.querySelector === 'function' ? root.querySelector('.omega-market-detail') : null;
        if (currentDetail && detailBodyStart > 0 && detailEnd >= detailBodyStart) {
          currentDetail.innerHTML = rendered.slice(detailBodyStart, detailEnd);
          const productButtons = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('[data-market-product]') : [];
          Array.prototype.forEach.call(productButtons, function (button) {
            const selected = String(button.getAttribute('data-market-product') || '') === selectedMarketProductId;
            if (button.classList && typeof button.classList.toggle === 'function') button.classList.toggle('is-selected', selected);
            if (button.setAttribute) button.setAttribute('aria-pressed', selected ? 'true' : 'false');
          });
          return;
        }
      }
      root.innerHTML = rendered;
    }


    var marketRuntimeEvents = [
      'OMEGA_SIMULATION_TURN_COMMITTED', 'OMEGA_TRADE_SETTLEMENT_COMPLETED', 'OMEGA_TRADE_SETTLEMENT_FAILED',
      'OMEGA_TRADE_SETTLEMENT_WAITING_FOR_FUNDS', 'OMEGA_TRADE_REQUEST_CREATED', 'OMEGA_TRADE_REQUEST_ACCEPTED',
      'OMEGA_TRADE_REQUEST_REJECTED', 'OMEGA_TRADE_COUNTER_OFFERED', 'OMEGA_TRADE_SHIPMENT_CREATED',
      'OMEGA_TRADE_DIPLOMATIC_RELATION_ADJUSTED', 'OMEGA_RESOURCE_BATCH_CREATED',
      'OMEGA_RESOURCE_BUYER_ORDER_CREATED', 'OMEGA_RESOURCE_BUYER_ORDER_SETTLED',
      'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED', 'OMEGA_RESOURCE_INVENTORY_CHANGED',
      'OMEGA_RESOURCE_EXTRACTION_COMPLETED', 'OMEGA_RESOURCE_MINE_WAREHOUSE_RECEIPT_POSTED',
      'OMEGA_RESOURCE_DELIVERY_COMPLETED', 'OMEGA_RESOURCE_PROCESSING_COMPLETED',
      'OMEGA_RESOURCE_INVENTORY_RECONCILED', 'OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',
      'OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE', 'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED',
      'OMEGA_NPC_INDUSTRY_DECISION_UPDATED', 'OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED',
      'OMEGA_FACTORY_CAPACITY_CHANGED',
      'OMEGA_RESOURCE_ECONOMY_UPDATED', 'OMEGA_MARKET_PRICE_UPDATED',
      'OMEGA_DAILY_PIPELINE_STATUS_UPDATED',
      'OMEGA_FINANCE_STATE_UPDATED', 'OMEGA_GOVERNMENT_BANKING_TRADE_SETTLED'
    ];
    var marketRefreshTimer = null;
    var marketRefreshDisposed = false;
    var marketPendingEvents = Object.create(null);
    var marketRuntimeHandlers = [];
    function cleanupMarketDashboardRefresh() {
      if (marketRefreshDisposed) return false;
      marketRefreshDisposed = true;
      if (marketRefreshTimer !== null && typeof g.clearTimeout === 'function') {
        try { g.clearTimeout(marketRefreshTimer); } catch (_) {}
        marketRefreshTimer = null;
      }
      marketRuntimeHandlers.forEach(function (row) {
        try { if (typeof g.removeEventListener === 'function') g.removeEventListener(row.name, row.handler); } catch (_) {}
      });
      try { if (root.removeEventListener) root.removeEventListener('focusout', marketFocusOut); } catch (_) {}
      if (root.__omegaMarketDashboardRefreshCleanup === cleanupMarketDashboardRefresh) {
        delete root.__omegaMarketDashboardRefreshCleanup;
      }
      return true;
    }
    function flushMarketDashboardRefresh() {
      marketRefreshTimer = null;
      if (marketRefreshDisposed) return;
      if (root.isConnected === false) { cleanupMarketDashboardRefresh(); return; }
      if (g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__) {
        marketRefreshTimer = g.setTimeout(flushMarketDashboardRefresh, 350);
        return;
      }
      var active = g.document && g.document.activeElement;
      if (active && root.contains && root.contains(active) && active.matches &&
          active.matches('input:not([type="hidden"]), select, textarea, [contenteditable="true"]')) return;
      var pending = Object.keys(marketPendingEvents);
      marketPendingEvents = Object.create(null);
      if (pending.some(function (name) {
        return name.indexOf('OMEGA_TRADE_') === 0 ||
          name === 'OMEGA_RESOURCE_BUYER_ORDER_SETTLED' ||
          name === 'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED' ||
          name === 'OMEGA_FINANCE_STATE_UPDATED' ||
          name === 'OMEGA_GOVERNMENT_BANKING_TRADE_SETTLED';
      })) {
        var trade = g.OmegaGlobalTrade || (g.Omega && g.Omega.GlobalTrade);
        if (trade && typeof trade.getWorldActivity === 'function') {
          try { trade.getWorldActivity({ limit:249, perCountry:12, refresh:true }); } catch (_) {}
        }
      }
      // Render the latest authoritative market/settlement state; do not rebuild
      // the global market or create a second transaction ledger from the UI.
      renderEmbedded();
    }
    function scheduleMarketDashboardRefresh(name) {
      if (marketRefreshDisposed || !root.__omegaMarketDashboardOptions) return false;
      // The simulation runtime invokes this listener as an awaited participant.
      // Keep the pending refresh and let flushMarketDashboardRefresh wait for the
      // pipeline to finish; the bridge suppresses a second invocation afterwards.
      marketPendingEvents[name || 'OMEGA_MARKET_STATE_UPDATED'] = true;
      if (marketRefreshTimer === null) marketRefreshTimer = g.setTimeout(flushMarketDashboardRefresh, 180);
      return true;
    }
    function marketFocusOut() {
      if (Object.keys(marketPendingEvents).length && marketRefreshTimer === null) {
        marketRefreshTimer = g.setTimeout(flushMarketDashboardRefresh, 120);
      }
    }
    marketRuntimeEvents.forEach(function (name) {
      var handler = function (event) {
        if(name==='OMEGA_DAILY_PIPELINE_STATUS_UPDATED'){
          const scopedCountry=activeCountry((root.__omegaMarketDashboardOptions||{}).countryId||selectedCountry);
          if(!marketEventMatchesDashboardCountry(event,scopedCountry))return;
          updateMarketDailyPipelineStatusPanel(root,scopedCountry);
          return;
        }
        // The market dashboard also presents world-wide NPC trade activity. Keep
        // those country-scoped events flowing into the global view; only the
        // player's daily production-phase indicator is filtered to one country.
        scheduleMarketDashboardRefresh(name);
      };
      try {
        if (typeof g.addEventListener === 'function') {
          g.addEventListener(name, handler);
          marketRuntimeHandlers.push({ name:name, handler:handler });
        }
      } catch (_) {}
    });
    try { if (root.addEventListener) root.addEventListener('focusout', marketFocusOut); } catch (_) {}
    root.__omegaMarketDashboardRefreshCleanup = cleanupMarketDashboardRefresh;
    if (typeof options.onRegisterCleanup === 'function') {
      try { options.onRegisterCleanup(cleanupMarketDashboardRefresh); } catch (_) {}
    }

    if (!root.__omegaMarketDashboardBound) {
      root.addEventListener('click', function (event) {
        const target = event.target && event.target.closest ? event.target.closest('button') : null;
        if (!target || (typeof root.contains === 'function' && !root.contains(target))) return;
        if (target.hasAttribute('data-market-currency-mode')) {
          if (event.preventDefault) event.preventDefault();
          const form=target.closest&&target.closest('form[data-market-negotiation-form]');
          const mode=String(target.getAttribute('data-market-currency-mode')||'USD').toUpperCase();
          if(!form||!['USD','BUYER','SELLER'].includes(mode)||target.disabled)return;
          const sellerUnit=Number(form.getAttribute('data-market-reference-seller-unit-price'));
          const sellerLive=Number(form.getAttribute('data-market-seller-live-rate'));
          const buyerRate=Number(form.getAttribute('data-market-buyer-agreement-rate'));
          const sellerRate=Number(form.getAttribute('data-market-seller-agreement-rate'));
          const quantity=Number(form.elements.quantityPerDelivery&&form.elements.quantityPerDelivery.value);
          const previousMode=String(form.getAttribute('data-market-currency-mode')||'USD').toUpperCase();
          const currentOfferText=String(form.elements.totalOffer&&form.elements.totalOffer.value||'').trim();
          const currentOffer=Number(currentOfferText);
          const hasReference=Number.isFinite(sellerUnit)&&sellerUnit>0&&Number.isFinite(quantity)&&quantity>0;
          const sellerBaseTotal=hasReference?sellerUnit*quantity:null;
          const storedRatio=Number(form.getAttribute('data-market-offer-ratio'));
          const offerRatio=Number.isFinite(storedRatio)&&storedRatio>0?storedRatio:1;
          let reference=NaN,code='',agreementId='';
          if(mode==='USD'){
            code='USD';
            if(hasReference&&Number.isFinite(sellerLive)&&sellerLive>0)reference=sellerBaseTotal/sellerLive;
          }else if(mode==='BUYER'){
            code=String(form.getAttribute('data-market-buyer-currency')||'').toUpperCase();
            agreementId=String(form.getAttribute('data-market-agreement-id')||'');
            if(!agreementId||!Number.isFinite(buyerRate)||buyerRate<=0||!Number.isFinite(sellerRate)||sellerRate<=0)return;
            if(hasReference)reference=sellerBaseTotal*buyerRate/sellerRate;
          }else{
            code=String(form.getAttribute('data-market-seller-currency')||'').toUpperCase();
            agreementId=String(form.getAttribute('data-market-agreement-id')||'');
            if(!agreementId||!Number.isFinite(buyerRate)||buyerRate<=0||!Number.isFinite(sellerRate)||sellerRate<=0)return;
            if(hasReference)reference=sellerBaseTotal;
          }
          if(!code)return;
          if(hasReference&&(!Number.isFinite(reference)||reference<=0))return;
          let convertedOffer=null;
          if(!hasReference&&currentOfferText!==''&&Number.isFinite(currentOffer)&&currentOffer>0){
            let sellerCurrencyOffer=NaN;
            if(previousMode==='USD'){
              if(!Number.isFinite(sellerLive)||sellerLive<=0)return;
              sellerCurrencyOffer=currentOffer*sellerLive;
            }else if(previousMode==='BUYER'){
              if(!Number.isFinite(buyerRate)||buyerRate<=0||!Number.isFinite(sellerRate)||sellerRate<=0)return;
              sellerCurrencyOffer=currentOffer*sellerRate/buyerRate;
            }else if(previousMode==='SELLER')sellerCurrencyOffer=currentOffer;
            if(!Number.isFinite(sellerCurrencyOffer)||sellerCurrencyOffer<=0)return;
            convertedOffer=mode==='USD'
              ?sellerCurrencyOffer/sellerLive
              :mode==='BUYER'?sellerCurrencyOffer*buyerRate/sellerRate:sellerCurrencyOffer;
            if(!Number.isFinite(convertedOffer)||convertedOffer<=0)return;
          }
          form.setAttribute('data-market-currency-mode',mode);
          form.setAttribute('data-market-currency-code',code);
          form.setAttribute('data-market-quantity',String(Number.isFinite(quantity)&&quantity>0?quantity:0));
          if(hasReference){
            form.setAttribute('data-market-reference-seller-price',String(sellerBaseTotal));
            form.setAttribute('data-market-reference-price',String(reference));
            form.setAttribute('data-market-reference-unit-price',String(reference/quantity));
          }
          if(form.elements.currencyMode)form.elements.currencyMode.value=mode;
          if(form.elements.currencyAgreementId)form.elements.currencyAgreementId.value=agreementId;
          const nextOffer=hasReference?reference*offerRatio:convertedOffer;
          if(nextOffer!==null&&Number.isFinite(nextOffer)&&nextOffer>0&&form.elements.totalOffer)
            form.elements.totalOffer.value=String(Number(nextOffer.toFixed(8)));
          const suffix=form.querySelector('[data-market-price-currency]');if(suffix)suffix.textContent=code;
          Array.from(form.querySelectorAll('[data-market-currency-mode]')).forEach(button=>{
            button.setAttribute('aria-pressed',button===target?'true':'false');
          });
          const fmt=value=>(g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
            ?g.OmegaNumberFormat.compact(value):Number(value).toLocaleString('en-US',{maximumFractionDigits:2}))+' '+code;
          const setText=(selector,value)=>{const node=form.querySelector(selector);if(node)node.textContent=value;};
          const savingsCard=form.querySelector('.omega-market-negotiation-price-summary > div:last-child');
          if(hasReference){
            const totalOffer=reference*offerRatio,saved=reference-totalOffer,actualPct=saved/reference*100;
            setText('[data-market-price-unit-reference]',fmt(reference/quantity));
            setText('[data-market-price-unit-offer]',fmt(totalOffer/quantity));
            setText('[data-market-price-reference-total]',fmt(reference));
            setText('[data-market-price-offer-total]',fmt(totalOffer));
            setText('[data-market-price-savings]',fmt(Math.abs(saved)));
            setText('[data-market-price-reduction-label]',(saved>=0?'Reduction ':'Above quote ')+Math.abs(actualPct).toFixed(2)+'%');
            if(savingsCard){
              savingsCard.classList.toggle('is-saving',saved>=0);
              savingsCard.classList.toggle('is-over-quote',saved<0);
              const label=savingsCard.querySelector('small');if(label)label.textContent=saved>=0?'You save':'Above quote by';
            }
            const slider=form.elements.priceReductionPct;
            if(slider)slider.value=String(Math.max(0,Math.min(100,actualPct)));
            const bar=form.querySelector('[data-market-price-progress]');
            if(bar)bar.style.width=Math.max(0,Math.min(100,actualPct))+'%';
          }else{
            setText('[data-market-price-reference-total]','—');
            setText('[data-market-price-savings]','—');
            setText('[data-market-price-reduction-label]','No listed reference');
            setText('[data-market-price-offer-total]',convertedOffer!==null?fmt(convertedOffer):'—');
            setText('[data-market-price-unit-offer]',quantity>0&&convertedOffer!==null?fmt(convertedOffer/quantity):'—');
            if(savingsCard){
              savingsCard.classList.remove('is-saving','is-over-quote');
              const label=savingsCard.querySelector('small');if(label)label.textContent='You save';
            }
            const bar=form.querySelector('[data-market-price-progress]');if(bar)bar.style.width='0%';
          }
          return;
        }
                if (target.hasAttribute('data-market-currency-action')) {
          if (event.preventDefault) event.preventDefault();
          const action=target.getAttribute('data-market-currency-action');
          const proposalId=target.getAttribute('data-proposal-id');
          const current=state()||{},simulation=current.simulation||{};
          const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||current.playerCountryId||'';
          const player=playerRaw?normaliseCountry(playerRaw):'';
          const currencyApi=g.OmegaBilateralTradeAgreementV1||g.Omega&&g.Omega.BilateralTradeAgreementV1;
          let result=null;
          try{
            if(!currencyApi||!player||!proposalId)result={accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
            else if(action==='accept')result=currencyApi.acceptCurrencyAgreement(player,proposalId);
            else if(action==='reject')result=currencyApi.rejectCurrencyAgreement(player,proposalId,'PLAYER_DECLINED');
            else result={accepted:false,reason:'CURRENCY_ACTION_UNKNOWN'};
          }catch(error){result={accepted:false,reason:String(error&&error.message||error)};}
          marketIntentFeedback=result&&result.accepted===true
            ?(action==='accept'?'Currency agreement activated on both countries. New matching trade proposals can select this settlement.':'Currency agreement proposal declined. No money or currency balance changed.')
            :'Currency decision failed: '+String(result&&result.reason||'UNKNOWN_ERROR')+'.';
          selectedMarketView='negotiate';
          renderEmbedded();
          return;
        }
        if (target.hasAttribute('data-market-view')) {
          if (event.preventDefault) event.preventDefault();
          const nextView = target.getAttribute('data-market-view');
          if (nextView !== 'negotiate') selectedMarketIntentDraft = null;
          selectedMarketView = nextView === 'transactions' ? 'transactions' :
            nextView === 'commodities' ? 'commodities' :
            nextView === 'negotiate' ? 'negotiate' :
            nextView === 'industry' ? 'industry' : 'intentions';
          marketIntentFeedback = '';
          renderEmbedded();
          return;
        }
        if (target.hasAttribute('data-market-intent-response')) {
          if (event.preventDefault) event.preventDefault();
          const npcCountry = normaliseCountry(target.getAttribute('data-market-intent-country'));
          const intentDirection = String(target.getAttribute('data-market-intent-direction') || '').toUpperCase();
          const resourceId = String(target.getAttribute('data-market-intent-resource') || '').trim();
          const quantity = Number(target.getAttribute('data-market-intent-quantity'));
          const savedTarget = normaliseCountry(target.getAttribute('data-market-intent-target') || '');
          const savedSellerCountry = normaliseCountry(target.getAttribute('data-market-intent-seller-country') || '');
          const savedSellerName = String(target.getAttribute('data-market-intent-seller-name') || '');
          const savedSellerFlag = String(target.getAttribute('data-market-intent-seller-flag') || '');
          const savedSellerCurrency = String(target.getAttribute('data-market-intent-seller-currency') || '').toUpperCase();
          const savedProductName = String(target.getAttribute('data-market-intent-product-name') || resourceId);
          const savedUnitPrice = Number(target.getAttribute('data-market-intent-unit-price'));
          const currentState = state() || {};
          const simulation = currentState.simulation || {};
          const player = normaliseCountry(
            simulation.session && simulation.session.playerCountryId ||
            simulation.playerCountryId || currentState.playerCountryId ||
            activeCountry(selectedCountry)
          );
          if (!player || !npcCountry || npcCountry === player ||
              !['IMPORT','EXPORT'].includes(intentDirection) ||
              (savedTarget && savedTarget !== player) ||
              !resourceId || !Number.isFinite(quantity) || quantity <= 0) {
            marketIntentFeedback = savedTarget && savedTarget !== player
              ? 'This EOI is addressed to a different seller. No negotiation was opened.'
              : 'The country EOI is incomplete or no longer valid. No proposal was created.';
          } else {
            const priceCanPrefill = Number.isFinite(savedUnitPrice) && savedUnitPrice > 0 &&
              (intentDirection === 'EXPORT' || savedTarget === player);
            selectedMarketIntentDraft = {
              targetCountryId:npcCountry,
              direction:intentDirection === 'IMPORT' ? 'EXPORT' : 'IMPORT',
              resourceId:resourceId,
              productName:savedProductName,
              quantityPerDelivery:quantity,
              unitPrice:priceCanPrefill ? savedUnitPrice : null,
              sellerCountryId:savedSellerCountry || (intentDirection === 'EXPORT' ? npcCountry : player),
              sellerCountryName:savedSellerName,
              sellerFlag:savedSellerFlag,
              sellerCurrency:savedSellerCurrency
            };
            marketIntentFeedback = '';
            selectedMarketView = 'negotiate';
          }
          renderEmbedded();
          return;
        }
        if (target.hasAttribute('data-market-lane')) {
          if (event.preventDefault) event.preventDefault();
          const nextLane = target.getAttribute('data-market-lane');
          selectedMarketLane = nextLane === 'FACTORY_PRODUCT' || nextLane === 'FOOD_PRODUCT' ? nextLane : 'RAW_RESOURCE';
          selectedMarketProductRole = 'PRIMARY_OUTPUT';
          selectedMarketProductId = '';
          renderEmbedded();
          return;
        }
        if (target.hasAttribute('data-market-product')) {
          if (event.preventDefault) event.preventDefault();
          selectedMarketProductId = String(target.getAttribute('data-market-product') || '');
          renderEmbedded('detail');
          return;
        }
        const action = target.getAttribute('data-action');
        if (action === 'world-activity-refresh') {
          if (event.preventDefault) event.preventDefault();
          selectedMarketView = 'transactions';
          const trade = g.OmegaGlobalTrade || g.Omega && g.Omega.GlobalTrade;
          if (trade && typeof trade.getWorldActivity === 'function') trade.getWorldActivity({limit:80,perCountry:12,refresh:true});
          renderEmbedded();
          return;
        }
        if (action === 'market-refresh') {
          if (event.preventDefault) event.preventDefault();
          const market = g.OmegaGlobalMarket || g.Omega && g.Omega.GlobalMarket;
          if (market && typeof market.rebuild === 'function') {
            try { market.rebuild(); }
            catch (error) { console.error('[OMEGA Market] Snapshot refresh failed.', error); }
          }
          renderEmbedded();
          return;
        }
        if (action === 'close') {
          if (event.preventDefault) event.preventDefault();
          if (typeof root.__omegaMarketDashboardRefreshCleanup === 'function') root.__omegaMarketDashboardRefreshCleanup();
          const current = root.__omegaMarketDashboardOptions || {};
          if (typeof current.onClose === 'function') current.onClose();
          else root.innerHTML = '';
        }
      });
      root.addEventListener('submit', function (event) {
        const currencyForm=event&&event.target&&event.target.closest
          ?event.target.closest('form[data-market-currency-form]'):null;
        if(currencyForm&&root.contains(currencyForm)){
          if(event.preventDefault)event.preventDefault();
          function currencyValue(name){const field=currencyForm.elements&&currencyForm.elements[name];return field&&field.value!==undefined?String(field.value).trim():'';}
          const current=state()||{},simulation=current.simulation||{};
          const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||current.playerCountryId||'';
          const player=playerRaw?normaliseCountry(playerRaw):'';
          const partner=normaliseCountry(currencyValue('partnerCountryId'));
          const role=currencyValue('playerRole').toUpperCase();
          const buyer=role==='SELLER'?partner:player;
          const seller=role==='SELLER'?player:partner;
          const effectiveTurn=Number(currencyValue('effectiveTurn'));
          const expiresTurn=Number(currencyValue('expiresTurn'));
          const buyerRate=Number(currencyValue('buyerRateLocalPerUsd'));
          const sellerRate=Number(currencyValue('sellerRateLocalPerUsd'));
          const buyerCurrency=currencyValue('buyerCurrencyCode').toUpperCase();
          const sellerCurrency=currencyValue('sellerCurrencyCode').toUpperCase();
          const currentTurn=Math.max(0,Number(simulation.turn||current.turn)||0);
          const api=g.OmegaBilateralTradeAgreementV1||g.Omega&&g.Omega.BilateralTradeAgreementV1;
          if(!player||player!==normaliseCountry(currencyForm.getAttribute('data-player-country')||'')||
              !partner||partner===player||!['BUYER','SELLER'].includes(role)||
              !/^[A-Z]{3}$/.test(buyerCurrency)||!/^[A-Z]{3}$/.test(sellerCurrency)||
              !Number.isFinite(buyerRate)||buyerRate<=0||!Number.isFinite(sellerRate)||sellerRate<=0||
              !Number.isInteger(effectiveTurn)||!Number.isInteger(expiresTurn)||effectiveTurn<currentTurn||expiresTurn<=effectiveTurn){
            marketIntentFeedback='Currency proposal rejected: check the partner, currency codes, positive FX quotes and effective/expiry turns.';
          }else if(!api||typeof api.proposeCurrencyAgreement!=='function'){
            marketIntentFeedback='Currency proposal unavailable: the bilateral currency authority is not ready.';
          }else{
            try{
              const result=api.proposeCurrencyAgreement(player,{
                buyerCountryId:buyer,sellerCountryId:seller,
                buyerCurrencyCode:buyerCurrency,sellerCurrencyCode:sellerCurrency,
                buyerRateLocalPerUsd:buyerRate,sellerRateLocalPerUsd:sellerRate,
                effectiveTurn:effectiveTurn,expiresTurn:expiresTurn,
                rateReference:'PLAYER_NEGOTIATED_BILATERAL_QUOTE',
                paymentTerms:{method:'BANK_TRANSFER',timing:'PER_TRANSACTION',paymentDelayTurns:0}
              });
              marketIntentFeedback=result&&result.accepted===true
                ?'Currency proposal '+String(result.proposal&&result.proposal.proposalId||'')+' sent to '+partner+'. It is pending the other country’s consent; no funds moved.'
                :'Currency proposal not sent: '+String(result&&result.reason||'UNKNOWN_ERROR')+'.';
            }catch(error){marketIntentFeedback='Currency proposal failed safely: '+String(error&&error.message||error)+'.';}
          }
          selectedMarketView='negotiate';
          renderEmbedded();
          return;
        }
        const form=event&&event.target&&event.target.closest
          ?event.target.closest('form[data-market-negotiation-form]'):null;
        if(!form||!root.contains(form))return;
        if(event.preventDefault)event.preventDefault();
        function valueOf(name){
          const field=form.elements&&form.elements[name];
          return field&&field.value!==undefined?String(field.value).trim():'';
        }
        const current=state()||{},simulation=current.simulation||{};
        const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||current.playerCountryId||'';
        const player=playerRaw?normaliseCountry(playerRaw):'';
        const targetRaw=valueOf('targetCountryId');
        const target=targetRaw?normaliseCountry(targetRaw):'';
        const resourceId=valueOf('resourceId');
        const direction=valueOf('direction').toUpperCase();
        const quantity=Number(valueOf('quantityPerDelivery'));
        const enteredTotalOffer=Number(valueOf('totalOffer'));
        const currencyMode=String(form.getAttribute('data-market-currency-mode')||valueOf('currencyMode')||'USD').toUpperCase();
        const currencyAgreementId=valueOf('currencyAgreementId');
        const buyerAgreementRate=Number(form.getAttribute('data-market-buyer-agreement-rate'));
        const sellerAgreementRate=Number(form.getAttribute('data-market-seller-agreement-rate'));
        const sellerLiveRate=Number(form.getAttribute('data-market-seller-live-rate'));
        const sellerTotalOffer=currencyMode==='USD'
          ?enteredTotalOffer*sellerLiveRate
          :currencyMode==='BUYER'
            ?enteredTotalOffer*sellerAgreementRate/buyerAgreementRate
            :currencyMode==='SELLER'?enteredTotalOffer:NaN;
        const unitPrice=sellerTotalOffer/quantity;
        const durationMonths=Number(valueOf('durationMonths'));
        const intervalDays=Number(valueOf('intervalDays'));
        const priceModel=valueOf('priceModel').toUpperCase()==='MARKET_LINKED'?'MARKET_LINKED':'FIXED';
        const bilateral=g.OmegaBilateralTradeAgreementV1||g.Omega&&g.Omega.BilateralTradeAgreementV1;
        if(!player||!/^[A-Z]{3}$/.test(player)||player!==normaliseCountry(form.getAttribute('data-player-country')||'')){
          marketIntentFeedback='Proposal rejected: the active player country changed. Reopen the negotiation desk before submitting.';
        }else if(!['USD','BUYER','SELLER'].includes(currencyMode)){
          marketIntentFeedback='Proposal rejected: choose a supported settlement currency.';
        }else if(currencyMode==='USD'&&(!Number.isFinite(sellerLiveRate)||sellerLiveRate<=0)){
          marketIntentFeedback='Proposal rejected: the seller USD exchange rate is unavailable.';
        }else if(currencyMode!=='USD'&&(!currencyAgreementId||
            currencyAgreementId!==String(form.getAttribute('data-market-agreement-id')||'')||
            !Number.isFinite(buyerAgreementRate)||buyerAgreementRate<=0||
            !Number.isFinite(sellerAgreementRate)||sellerAgreementRate<=0)){
          marketIntentFeedback='Proposal rejected: the selected local currency requires a valid bilateral currency agreement.';
        }else if(!target||!/^[A-Z]{3}$/.test(target)||target===player||
            !resourceId||!['IMPORT','EXPORT'].includes(direction)||
            !Number.isFinite(quantity)||quantity<=0||!Number.isFinite(enteredTotalOffer)||enteredTotalOffer<=0||
            !Number.isFinite(sellerTotalOffer)||sellerTotalOffer<=0||!Number.isFinite(unitPrice)||unitPrice<=0||
            !Number.isFinite(durationMonths)||durationMonths<=0||!Number.isFinite(intervalDays)||intervalDays<=0){
          marketIntentFeedback='Proposal rejected: choose another country, a registered commodity, and positive quantity and price values.';
        }else if(!bilateral||typeof bilateral.syncMarket!=='function'||typeof bilateral.createProposal!=='function'){
          marketIntentFeedback='Proposal unavailable: the authoritative bilateral trade runtime is not ready.';
        }else{
          if(currencyMode!=='USD'){
            const buyerCountry=direction==='EXPORT'?target:player;
            const sellerCountry=direction==='EXPORT'?player:target;
            const agreements=typeof bilateral.getCurrencyAgreements==='function'?bilateral.getCurrencyAgreements(player):[];
            const currentTurnNow=Math.max(0,Number(simulation.turn||current.turn)||0);
            const agreement=Array.isArray(agreements)?agreements.find(row=>
              row&&String(row.agreementId||'')===currencyAgreementId&&String(row.status||'').toUpperCase()==='ACTIVE'&&
              normaliseCountry(row.buyerCountryId)===buyerCountry&&normaliseCountry(row.sellerCountryId)===sellerCountry&&
              Number.isInteger(Number(row.effectiveTurn))&&Number.isInteger(Number(row.expiresTurn))&&
              Number(row.effectiveTurn)<=currentTurnNow&&Number(row.expiresTurn)>=currentTurnNow&&
              Number(row.buyerRateLocalPerUsd)===buyerAgreementRate&&Number(row.sellerRateLocalPerUsd)===sellerAgreementRate):null;
            if(!agreement){
              marketIntentFeedback='Proposal rejected: the selected currency agreement is expired, inactive or belongs to another country pair.';
              selectedMarketView='negotiate';
              renderEmbedded();
              return;
            }
          }
          try{
            const syncResult=bilateral.syncMarket(player,target);
            const syncBody=syncResult&&syncResult.status==='APPLIED'&&syncResult.result?syncResult.result:syncResult;
            if(!syncBody||syncBody.accepted!==true){
              marketIntentFeedback='No proposal sent: market intelligence for '+target+' could not be verified ('+
                String(syncBody&&(syncBody.reason||syncBody.status)||'MARKET_SYNC_FAILED')+').';
            }else{
              const proposal=bilateral.createProposal(player, {
                targetCountryId:target,direction:direction,resourceId:resourceId,
                quantityPerDelivery:quantity,unitPrice:unitPrice,priceModel:priceModel,
                marketAdjustmentPct:0,durationMonths:durationMonths,intervalDays:intervalDays,
                paymentSchedule:'PER_DELIVERY_ON_SETTLEMENT',
                currencyAgreementId:valueOf('currencyAgreementId')||null,
                quantityTolerancePct:Math.max(0,Math.min(50,Number(valueOf('quantityTolerancePct'))||0)),
                terminationPenaltyPct:0,relationshipPenaltyPoints:5
              });
              marketIntentFeedback=proposal&&proposal.accepted===true
                ?'Proposal '+String(proposal.proposal&&proposal.proposal.proposalId||'')+
                  ' sent to '+target+'. It is awaiting counterparty review; no cargo or payment has moved.'
                :'Proposal not accepted: '+String(proposal&&(proposal.reason||proposal.status)||'BILATERAL_PROPOSAL_NOT_ACCEPTED')+
                  '. Inventory and Treasury remain unchanged.';
            }
          }catch(error){
            marketIntentFeedback='Proposal failed safely: '+String(error&&error.message||error)+'. No goods or payment were moved.';
          }
        }
        selectedMarketView='negotiate';
        renderEmbedded();
      });
      root.addEventListener('input', function (event) {
        const field = event.target;
        if (!field) return;
        const priceForm = field.closest && field.closest('form[data-market-negotiation-form]');
        if (priceForm && (field.name === 'totalOffer' || field.name === 'priceReductionPct' || field.name === 'quantityPerDelivery')) {
          const quantity=Number(priceForm.elements&&priceForm.elements.quantityPerDelivery&&priceForm.elements.quantityPerDelivery.value);
          const referenceUnit=Number(priceForm.getAttribute('data-market-reference-unit-price'));
          const previousReference=Number(priceForm.getAttribute('data-market-reference-price'));
          const reductionField=priceForm.elements&&priceForm.elements.priceReductionPct;
          const amountField=priceForm.elements&&priceForm.elements.totalOffer;
          if(Number.isFinite(referenceUnit)&&referenceUnit>0&&Number.isFinite(quantity)&&quantity>0&&amountField&&reductionField){
            const reference=referenceUnit*quantity;
            const amountText=String(amountField.value||'').trim();
            let offered=Number(amountField.value),ratio=Number(priceForm.getAttribute('data-market-offer-ratio'));
            if(field.name==='priceReductionPct'){
              const pct=Math.max(0,Math.min(100,Number(reductionField.value)||0));
              ratio=1-pct/100;
              offered=reference*ratio;
              amountField.value=String(Number(offered.toFixed(8)));
            }else if(field.name==='quantityPerDelivery'){
              if(amountText!==''&&Number.isFinite(offered)&&offered>0&&Number.isFinite(previousReference)&&previousReference>0)
                ratio=offered/previousReference;
              else if(!Number.isFinite(ratio)||ratio<=0)ratio=1;
              offered=reference*ratio;
              amountField.value=String(Number(offered.toFixed(8)));
            }else if(amountText!==''&&Number.isFinite(offered)&&offered>0){
              ratio=offered/reference;
              const impliedPct=(1-ratio)*100;
              reductionField.value=String(Math.max(0,Math.min(100,impliedPct)));
            }else{
              const code=String(priceForm.getAttribute('data-market-currency-code')||'USD');
              const setText=(selector,value)=>{const node=priceForm.querySelector(selector);if(node)node.textContent=value;};
              setText('[data-market-price-offer-total]','—');
              setText('[data-market-price-unit-offer]','—');
              setText('[data-market-price-reduction-label]','Enter a valid offer');
              return;
            }
            if(!Number.isFinite(ratio)||ratio<=0)return;
            priceForm.setAttribute('data-market-offer-ratio',String(ratio));
            priceForm.setAttribute('data-market-reference-price',String(reference));
            priceForm.setAttribute('data-market-quantity',String(quantity));
            const sellerUnit=Number(priceForm.getAttribute('data-market-reference-seller-unit-price'));
            if(Number.isFinite(sellerUnit)&&sellerUnit>0)
              priceForm.setAttribute('data-market-reference-seller-price',String(sellerUnit*quantity));
            const actualPct=(reference-offered)/reference*100;
            const saved=reference-offered;
            const code=String(priceForm.getAttribute('data-market-currency-code')||'USD');
            const fmt=value=>Number.isFinite(value)
              ?(g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
                ?g.OmegaNumberFormat.compact(value):value.toLocaleString('en-US',{maximumFractionDigits:2}))+' '+code:'—';
            const setText=(selector,value)=>{const node=priceForm.querySelector(selector);if(node)node.textContent=value;};
            setText('[data-market-price-reference-total]',fmt(reference));
            setText('[data-market-price-offer-total]',fmt(offered));
            setText('[data-market-price-savings]',fmt(Math.abs(saved)));
            setText('[data-market-price-reduction-label]',(actualPct>=0?'Reduction ':'Above quote ')+Math.abs(actualPct).toFixed(2)+'%');
            setText('[data-market-price-unit-reference]',fmt(reference/quantity));
            setText('[data-market-price-unit-offer]',fmt(offered/quantity));
            const savingsCard=priceForm.querySelector('.omega-market-negotiation-price-summary > div:last-child');
            if(savingsCard){
              savingsCard.classList.toggle('is-saving',saved>=0);
              savingsCard.classList.toggle('is-over-quote',saved<0);
              const label=savingsCard.querySelector('small');if(label)label.textContent=saved>=0?'You save':'Above quote by';
            }
            const bar=priceForm.querySelector('[data-market-price-progress]');
            if(bar)bar.style.width=Math.max(0,Math.min(100,actualPct))+'%';
          }else if(field.name==='totalOffer'&&Number.isFinite(quantity)&&quantity>0&&amountField){
            const code=String(priceForm.getAttribute('data-market-currency-code')||'USD');
            const amountText=String(amountField.value||'').trim();
            const offered=Number(amountText);
            const fmt=value=>Number.isFinite(value)
              ?(g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
                ?g.OmegaNumberFormat.compact(value):value.toLocaleString('en-US',{maximumFractionDigits:2}))+' '+code:'—';
            const node=priceForm.querySelector('[data-market-price-offer-total]');
            if(node)node.textContent=amountText!==''&&Number.isFinite(offered)&&offered>0?fmt(offered):'—';
            const unitNode=priceForm.querySelector('[data-market-price-unit-offer]');
            if(unitNode)unitNode.textContent=amountText!==''&&Number.isFinite(offered)&&offered>0?fmt(offered/quantity):'—';
            const referenceNode=priceForm.querySelector('[data-market-price-reference-total]');
            if(referenceNode)referenceNode.textContent='—';
            const savingsNode=priceForm.querySelector('[data-market-price-savings]');
            if(savingsNode)savingsNode.textContent='—';
            const reductionNode=priceForm.querySelector('[data-market-price-reduction-label]');
            if(reductionNode)reductionNode.textContent='No listed reference';
          }
          return;
        }
        if (field.id !== 'omega-rescc-market-search') return;
        selectedMarketSearch = String(field.value || '');
        const query = selectedMarketSearch.trim().toLowerCase();
        const rows = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('[data-market-search]') : [];
        Array.from(rows || []).forEach(function (node) {
          const haystack = String(node.getAttribute('data-market-search') || node.textContent || '').toLowerCase();
          node.style.display = !query || haystack.indexOf(query) >= 0 ? '' : 'none';
        });
      });
      root.addEventListener('change', function (event) {
        const field = event.target;
        if (!field) return;
        const intentFilter = field.getAttribute && field.getAttribute('data-market-intent-filter');
        if (intentFilter === 'country') {
          selectedMarketIntentCountryFilter = field.value ? normaliseCountry(field.value) : '';
          if (selectedMarketIntentCountryFilter) selectedMarketIntentDirectionFilter = '';
          renderEmbedded();
          return;
        }
        if (intentFilter === 'resource') {
          selectedMarketIntentResourceFilter = String(field.value || '').trim();
          if (!selectedMarketIntentResourceFilter) selectedMarketIntentDirectionFilter = '';
          renderEmbedded();
          return;
        }
        if (intentFilter === 'direction') {
          selectedMarketIntentDirectionFilter = String(field.value || '').trim().toUpperCase();
          renderEmbedded();
          return;
        }
        if(field.name==='targetCountryId'||field.name==='direction'){
          const form=field.closest&&field.closest('form[data-market-negotiation-form]');
          if(form){
            const select=form.querySelector('[data-market-currency-choice]');
            const previousMode=String(form.getAttribute('data-market-currency-mode')||'USD').toUpperCase();
            const previousBuyerRate=Number(form.getAttribute('data-market-buyer-agreement-rate'));
            const previousSellerRate=Number(form.getAttribute('data-market-seller-agreement-rate'));
            const previousSellerLive=Number(form.getAttribute('data-market-seller-live-rate'));
            const previousTotalOffer=Number(form.elements.totalOffer&&form.elements.totalOffer.value);
            const previousSellerOffer=Number.isFinite(previousTotalOffer)&&previousTotalOffer>0
              ?previousMode==='BUYER'?previousTotalOffer*previousSellerRate/previousBuyerRate:
                previousMode==='USD'?previousTotalOffer*previousSellerLive:previousTotalOffer:null;
            const partner=form.elements&&form.elements.targetCountryId?normaliseCountry(form.elements.targetCountryId.value):'';
            const direction=form.elements&&form.elements.direction?String(form.elements.direction.value).toUpperCase():'IMPORT';
            const current=state()||{},simulation=current.simulation||{};
            const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||current.playerCountryId||'';
            const player=playerRaw?normaliseCountry(playerRaw):'';
            const api=g.OmegaBilateralTradeAgreementV1||g.Omega&&g.Omega.BilateralTradeAgreementV1;
            const rows=player&&api&&typeof api.getCurrencyAgreements==='function'?api.getCurrencyAgreements(player):[];
            const currentTurnNow=Math.max(0,Number(simulation.turn||current.turn)||0);
            const buyer=direction==='EXPORT'?partner:player,seller=direction==='EXPORT'?player:partner;
            const relevant=(Array.isArray(rows)?rows:[]).filter(row=>{
              const effective=Number(row&&row.effectiveTurn),expires=Number(row&&row.expiresTurn);
              return row&&String(row.status||'').toUpperCase()==='ACTIVE'&&
                normaliseCountry(row.buyerCountryId)===buyer&&normaliseCountry(row.sellerCountryId)===seller&&
                Number.isInteger(effective)&&Number.isInteger(expires)&&effective<=currentTurnNow&&expires>=currentTurnNow;
            });
            const previous=select&&select.value;
            const activePair=relevant.find(row=>row&&row.agreementId&&String(row.agreementId)===String(previous||''))||
              relevant.find(row=>row&&row.agreementId)||null;
            const bank=g.OmegaGovernmentBanking||g.Omega&&g.Omega.GovernmentBanking;
            const forex=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
            const buyerInfo=bank&&typeof bank.getCentralBank==='function'?bank.getCentralBank(buyer):null;
            const sellerInfo=bank&&typeof bank.getCentralBank==='function'?bank.getCentralBank(seller):null;
            const buyerCode=String(activePair&&activePair.buyerCurrencyCode||buyerInfo&&buyerInfo.currencyCode||'').toUpperCase();
            const sellerCode=String(activePair&&activePair.sellerCurrencyCode||sellerInfo&&sellerInfo.currencyCode||'').toUpperCase();
            const readRate=(code,info)=>{
              const observed=Number(info&&info.exchangeRateLocalPerUsd);
              if(Number.isFinite(observed)&&observed>0)return observed;
              if(code==='USD')return 1;
              const rate=forex&&typeof forex.getRate==='function'?Number(forex.getRate(code,'SIMULATION')):NaN;
              return Number.isFinite(rate)&&rate>0?rate:null;
            };
            const buyerLive=readRate(buyerCode,buyerInfo),sellerLive=readRate(sellerCode,sellerInfo);
            const buyerAgreementRate=activePair?Number(activePair.buyerRateLocalPerUsd):buyerLive;
            const sellerAgreementRate=activePair?Number(activePair.sellerRateLocalPerUsd):sellerLive;
            if(select){
              select.innerHTML='<option value="">USD · default international settlement</option>'+relevant.map(row=>
                '<option value="'+esc(row.agreementId)+'">'+esc(row.buyerCurrencyCode+' buyer / '+row.sellerCurrencyCode+' seller · active agreement')+'</option>'
              ).join('');
              select.value=activePair?String(activePair.agreementId||''):'';
            }
            form.setAttribute('data-market-buyer-currency',buyerCode);
            form.setAttribute('data-market-seller-currency',sellerCode);
            form.setAttribute('data-market-buyer-agreement-rate',buyerAgreementRate||'');
            form.setAttribute('data-market-seller-agreement-rate',sellerAgreementRate||'');
            form.setAttribute('data-market-seller-live-rate',sellerLive||'');
            form.setAttribute('data-market-agreement-id',activePair&&activePair.agreementId||'');
            const buyerButton=form.querySelector('[data-market-currency-mode="BUYER"]');
            const sellerButton=form.querySelector('[data-market-currency-mode="SELLER"]');
            const usdButton=form.querySelector('[data-market-currency-mode="USD"]');
            if(buyerButton){buyerButton.textContent='BUYER · '+(buyerCode||'—');buyerButton.disabled=!(activePair&&buyerAgreementRate>0&&sellerAgreementRate>0);}
            if(sellerButton){sellerButton.textContent='SELLER · '+(sellerCode||'—');sellerButton.disabled=!(activePair&&buyerAgreementRate>0&&sellerAgreementRate>0);}
            if(usdButton)usdButton.disabled=!(sellerLive>0);
            if(form.getAttribute('data-market-currency-mode')!=='USD'){
              const sellerBase=Number(form.getAttribute('data-market-reference-seller-price'));
              const discount=Number(form.elements.priceReductionPct&&form.elements.priceReductionPct.value)||0;
              const hasReference=Number.isFinite(sellerBase)&&sellerBase>0;
              if(sellerLive>0&&(!hasReference||Number.isFinite(sellerBase/sellerLive))){
                const usdBase=hasReference?sellerBase/sellerLive:null;
                const usdOffer=previousSellerOffer===null?null:previousSellerOffer/sellerLive;
                form.setAttribute('data-market-currency-mode','USD');
                form.setAttribute('data-market-currency-code','USD');
                if(hasReference){
                  form.setAttribute('data-market-reference-price',String(usdBase));
                  const quantity=Number(form.getAttribute('data-market-quantity'))||0;
                  form.setAttribute('data-market-reference-unit-price',String(quantity>0?usdBase/quantity:''));
                }else{
                  form.removeAttribute('data-market-reference-price');
                  form.removeAttribute('data-market-reference-unit-price');
                }
                if(form.elements.currencyMode)form.elements.currencyMode.value='USD';
                if(select)select.value='';
                if(usdOffer!==null&&form.elements.totalOffer)
                  form.elements.totalOffer.value=String(Number(usdOffer.toFixed(8)));
                const suffix=form.querySelector('[data-market-price-currency]');if(suffix)suffix.textContent='USD';
                Array.from(form.querySelectorAll('[data-market-currency-mode]')).forEach(button=>
                  button.setAttribute('aria-pressed',button===usdButton?'true':'false'));
                const setText=(selector,value)=>{const node=form.querySelector(selector);if(node)node.textContent=value;};
                if(hasReference){
                  const total=usdBase,offer=total*(1-discount/100),quantity=Number(form.getAttribute('data-market-quantity'))||0;
                  if(form.elements.totalOffer)form.elements.totalOffer.value=String(Number(offer.toFixed(8)));
                  const fmt=value=>(g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
                    ?g.OmegaNumberFormat.compact(value):Number(value).toLocaleString('en-US',{maximumFractionDigits:2}))+' USD';
                  setText('[data-market-price-reference-total]',fmt(total));
                  setText('[data-market-price-offer-total]',fmt(offer));
                  setText('[data-market-price-savings]',fmt(total-offer));
                  setText('[data-market-price-unit-reference]',fmt(quantity>0?total/quantity:NaN));
                  setText('[data-market-price-unit-offer]',fmt(quantity>0?offer/quantity:NaN));
                  setText('[data-market-price-reduction-label]','Reduction '+discount.toFixed(2)+'%');
                }else{
                  setText('[data-market-price-reference-total]','—');
                  setText('[data-market-price-savings]','—');
                  setText('[data-market-price-reduction-label]','No listed reference');
                  setText('[data-market-price-offer-total]',usdOffer===null?'—':
                    (g.OmegaNumberFormat&&typeof g.OmegaNumberFormat.compact==='function'
                      ?g.OmegaNumberFormat.compact(usdOffer):usdOffer.toLocaleString('en-US',{maximumFractionDigits:2}))+' USD');
                }
              }
            }
          }
        }
        if(field.name==='buyerCurrencyCode'||field.name==='sellerCurrencyCode'){
          const form=field.closest&&field.closest('form[data-market-currency-form]');
          if(form){
            const code=String(field.value||'').trim().toUpperCase();
            const forex=g.OmegaForexMonetaryEngine||g.Omega&&g.Omega.ForexMonetaryEngine;
            const rate=code==='USD'?1:(forex&&typeof forex.getRate==='function'?Number(forex.getRate(code,'SIMULATION')):NaN);
            const rateField=form.elements[field.name==='buyerCurrencyCode'?'buyerRateLocalPerUsd':'sellerRateLocalPerUsd'];
            if(rateField)rateField.value=Number.isFinite(rate)&&rate>0?String(rate):'';
          }
        }
        if(field.hasAttribute&&field.hasAttribute('data-market-currency-partner')||field.hasAttribute&&field.hasAttribute('data-market-currency-role')){
          const form=field.closest&&field.closest('form[data-market-currency-form]');
          if(form){
            const current=state()||{},simulation=current.simulation||{};
            const playerRaw=simulation.session&&simulation.session.playerCountryId||simulation.playerCountryId||current.playerCountryId||'';
            const player=playerRaw?normaliseCountry(playerRaw):'';
            const partner=normaliseCountry(form.elements.partnerCountryId&&form.elements.partnerCountryId.value||'');
            const role=String(form.elements.playerRole&&form.elements.playerRole.value||'BUYER').toUpperCase();
            const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
            const bank=g.OmegaGovernmentBanking||g.Omega&&g.Omega.GovernmentBanking;
            const buyerInfo=bank&&bank.getCentralBank?bank.getCentralBank(buyer):null;
            const sellerInfo=bank&&bank.getCentralBank?bank.getCentralBank(seller):null;
            const buyerCurrency=form.elements.buyerCurrencyCode,sellerCurrency=form.elements.sellerCurrencyCode;
            const buyerRate=form.elements.buyerRateLocalPerUsd,sellerRate=form.elements.sellerRateLocalPerUsd;
            if(buyerCurrency&&buyerInfo&&buyerInfo.currencyCode&&Array.from(buyerCurrency.options).some(o=>o.value===buyerInfo.currencyCode))buyerCurrency.value=buyerInfo.currencyCode;
            if(sellerCurrency&&sellerInfo&&sellerInfo.currencyCode&&Array.from(sellerCurrency.options).some(o=>o.value===sellerInfo.currencyCode))sellerCurrency.value=sellerInfo.currencyCode;
            if(buyerRate&&buyerInfo&&Number(buyerInfo.exchangeRateLocalPerUsd)>0)buyerRate.value=buyerInfo.exchangeRateLocalPerUsd;
            if(sellerRate&&sellerInfo&&Number(sellerInfo.exchangeRateLocalPerUsd)>0)sellerRate.value=sellerInfo.exchangeRateLocalPerUsd;
          }
        }
        if (field.hasAttribute && field.hasAttribute('data-market-product-role-filter')) {
          const requested = String(field.value || 'PRIMARY_OUTPUT');
          selectedMarketProductRole = ['PRIMARY_OUTPUT','CO_PRODUCT','BY_PRODUCT'].indexOf(requested) >= 0 ? requested : 'PRIMARY_OUTPUT';
          selectedMarketProductId = '';
          renderEmbedded();
          return;
        }
        if (field.id !== 'omega-rescc-market-sort') return;
        selectedMarketSort = String(field.value || 'NAME');
        renderEmbedded();
      });
      root.__omegaMarketDashboardBound = true;
    }

    renderEmbedded();
    return { ok:true, countryId:selectedCountry, panel:'market' };
  }
  function css() {
    return '.omega-rescc-shell{width:96vw;max-width:1440px;height:92vh;max-height:980px;display:flex;flex-direction:column;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;touch-action:pan-y;background:#07111f;color:#e2e8f0;border:1px solid #1e7890;border-radius:14px;box-shadow:0 18px 64px #000b;font:13px/1.45 system-ui,sans-serif}' +
      '.omega-rescc-top{padding:13px 16px;background:#0b1b2c;border-bottom:1px solid #1e4560;display:flex;flex-direction:column;gap:10px;flex-shrink:0}' +
      '.omega-rescc-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}' +
      '.omega-rescc-heading h2{font-size:16px;margin:0;color:#67e8f9;letter-spacing:.03em}' +
      '.omega-rescc-headtools{display:flex;gap:7px;align-items:center;flex-wrap:wrap}' +
      '.omega-rescc-input,.omega-rescc-form input,.omega-rescc-form select,.omega-rescc-top select{background:#030b15;color:#f1f5f9;border:1px solid #334b60;border-radius:6px;padding:8px;min-width:0;font:inherit}' +
      '.omega-rescc-search{flex:1;min-width:160px}' +
      '.omega-rescc-nav{display:flex;align-items:center;gap:8px;min-width:0;padding:2px 0}' +
      '.omega-rescc-panel-label{flex:0 0 auto;color:#a8c3d3;font-size:11px;white-space:nowrap}' +
      '.omega-rescc-nav select{flex:1;min-width:0;max-width:100%;background:#030b15;color:#f1f5f9;border:1px solid #334b60;border-radius:6px;padding:8px;font:inherit}' +
      '.omega-rescc-status{padding:9px 16px;background:#0a1523;border-bottom:1px solid #21364b;color:#a5f3fc;font-size:12px;flex-shrink:0}' +
      '.omega-rescc-content{flex:0 0 auto;min-height:0;min-width:0;overflow:visible;padding:14px;display:flex;flex-direction:column;gap:10px}' +
      '.omega-rescc-note{display:none!important}' +
      '.omega-rescc-muted{color:#9fb3c8;font-size:12px;margin:0}' +
      '.omega-rescc-warning{border-left:3px solid #f59e0b;background:#251b0b;color:#fde68a;padding:9px 11px;border-radius:4px;font-size:12px;margin:7px 0}' +
      '.omega-rescc-factory-category{border:1px solid #263d51;background:#091827;border-radius:8px;padding:8px 10px;margin:7px 0}' +
      '.omega-rescc-factory-category>summary,.omega-rescc-factory-recipes>summary{cursor:pointer;color:#bae6fd;font-weight:650;padding:5px 2px}' +
      '.omega-rescc-factory-catalog-row{border-top:1px solid #1e3548;padding:10px 2px;display:flex;flex-direction:column;gap:7px;min-width:0}' +
      '.omega-rescc-factory-head{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;color:#e2e8f0}' +
      '.omega-rescc-factory-icon-wrap{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:0 0 38px;width:38px;height:38px;max-width:38px;max-height:38px;border-radius:7px;isolation:isolate}' +
      '.omega-rescc-factory-icon-wrap>.omega-factory-visual{width:34px;height:34px;max-width:34px;max-height:34px;display:inline-flex;align-items:center;justify-content:center}' +
      '.omega-rescc-factory-alert-lamp{position:absolute;right:-2px;top:-2px;display:block;width:8px;height:8px;border-radius:50%;pointer-events:none;z-index:3;background:transparent}' +
      '.omega-rescc-factory-icon-wrap--partial{outline:1px solid #eab308;box-shadow:0 0 4px #eab30877;border-radius:7px}' +
      '.omega-rescc-factory-icon-wrap--partial:before{content:"";position:absolute;inset:-2px;border-radius:8px;border:2px solid transparent;border-top-color:#fde047;border-bottom-color:#facc15;pointer-events:none;animation:omegaFactoryWarningSweep 1.25s linear infinite;box-shadow:0 0 8px #eab30888}' +
      '.omega-rescc-factory-icon-wrap--partial .omega-rescc-factory-alert-lamp{background:#facc15;box-shadow:0 0 7px #facc15;animation:omegaFactoryLampPulse 1.1s steps(2,end) infinite}' +
      '.omega-rescc-factory-icon-wrap--stopped{outline:1px solid #ef4444;box-shadow:0 0 5px #ef444477;border-radius:7px}' +
      '.omega-rescc-factory-icon-wrap--stopped:before{content:"";position:absolute;inset:-2px;border-radius:8px;border:2px solid #ef4444;box-shadow:0 0 10px #ef4444;pointer-events:none;animation:omegaFactoryStopPulse .8s steps(2,end) infinite}' +
      '.omega-rescc-factory-icon-wrap--stopped .omega-rescc-factory-alert-lamp{background:#ef4444;box-shadow:0 0 8px #ef4444;animation:omegaFactoryLampPulse .8s steps(2,end) infinite}' +
      '.omega-rescc-factory-icon-wrap--normal .omega-rescc-factory-alert-lamp{display:none}' +
      '@keyframes omegaFactoryWarningSweep{0%{border-left-color:transparent;border-right-color:#fde047;filter:brightness(.75)}50%{border-left-color:#facc15;border-right-color:transparent;filter:brightness(1.8)}100%{border-left-color:transparent;border-right-color:#fde047;filter:brightness(.75)}}' +
      '@keyframes omegaFactoryLampPulse{0%,100%{opacity:1}50%{opacity:.16}}' +
      '@keyframes omegaFactoryStopPulse{0%,100%{opacity:1;box-shadow:0 0 10px #ef4444}50%{opacity:.32;box-shadow:0 0 2px #ef4444}}' +
      '@media(prefers-reduced-motion:reduce){.omega-rescc-factory-icon-wrap--partial:before,.omega-rescc-factory-icon-wrap--partial .omega-rescc-factory-alert-lamp,.omega-rescc-factory-icon-wrap--stopped:before,.omega-rescc-factory-icon-wrap--stopped .omega-rescc-factory-alert-lamp{animation:none}}' +
      '.omega-rescc-factory-type{color:#93a9bc;font-size:10px;overflow-wrap:anywhere}' +
      '.omega-rescc-factory-recipes{background:#07111f;border-radius:6px;padding:6px 9px;overflow-wrap:anywhere}' +
      '.omega-rescc-factory-recipes ul{margin:6px 0;padding-left:18px}' +
      '.omega-rescc-factory-recipes li{padding:3px 0;color:#cbd5e1;font-size:11px}' +
      '.omega-rescc-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}' +
      '.omega-rescc-metrics>div{border:1px solid #263d51;background:#0a1a2b;border-radius:8px;padding:11px;display:flex;flex-direction:column;gap:3px;min-width:0}' +
      '.omega-rescc-metrics span{font-size:11px;color:#91a9bd}.omega-rescc-metrics strong{font-size:15px;color:#cffafe;overflow-wrap:anywhere}' +
      '.omega-rescc-card{border:1px solid #243e53;border-radius:9px;background:#0a1726;padding:11px;display:flex;flex-direction:column;gap:9px;min-width:0}' +
      '.omega-rescc-cardhead{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}.omega-rescc-cardhead strong{font-size:13px;color:#e2f6ff;overflow-wrap:anywhere}' +
      '.omega-rescc-pill{font-size:10px;color:#a5f3fc;border:1px solid #155e75;border-radius:20px;padding:2px 7px;white-space:nowrap;max-width:50%;overflow:hidden;text-overflow:ellipsis}' +
      '.omega-rescc-cardbody{display:flex;flex-direction:column;gap:6px;min-width:0}.omega-rescc-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px}' +
      '.omega-rescc-kv{display:flex;flex-direction:column;gap:2px;background:#06101c;border:1px solid #172a3b;padding:7px;border-radius:5px;min-width:0;overflow-wrap:anywhere}' +
      '.omega-rescc-kv span{color:#819aaf;font-size:10px}.omega-rescc-kv strong{color:#dcebf7;font-size:12px;font-weight:600;overflow-wrap:anywhere}' +
      '.omega-rescc-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:3px}' +
      '.omega-rescc-button{background:#0b4b63;color:#e0f2fe;border:1px solid #1686a7;border-radius:6px;padding:8px 10px;font:inherit;font-size:11px;font-weight:700;cursor:pointer}' +
      '.omega-rescc-button:disabled{opacity:.38;cursor:not-allowed}.omega-rescc-button:hover:not(:disabled){background:#0e7490}' +
      '.omega-rescc-empty{padding:18px;border:1px dashed #345065;border-radius:8px;color:#9eb3c7;text-align:center}' +
      '.omega-rescc-json{white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto;color:#cbd5e1;background:#030b15;border-radius:6px;padding:9px;margin:0;font-size:11px}' +
      '.omega-rescc-ledger-picker{display:flex;flex-direction:column;gap:7px;border:1px solid #24526c;background:linear-gradient(135deg,#0a1b2b,#07111f);border-radius:10px;padding:12px}' +
      '.omega-rescc-ledger-picker label{font-size:11px;color:#a8c3d3;font-weight:700}' +
      '.omega-rescc-ledger-picker select{width:100%;min-height:40px;background:#030b15;color:#f1f5f9;border:1px solid #1686a7;border-radius:7px;padding:10px;font:inherit}' +
      '.omega-rescc-ledger-intro{display:flex;align-items:center;gap:10px;border:1px solid #214c65;border-radius:10px;background:#091827;padding:12px}' +
      '.omega-rescc-ledger-icon{font-size:27px;line-height:1;flex:0 0 auto}' +
      '.omega-rescc-ledger-ident{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}' +
      '.omega-rescc-ledger-ident strong{font-size:14px;color:#e2f6ff;overflow-wrap:anywhere}' +
      '.omega-rescc-ledger-ident span{font-size:10px;color:#94a3b8}' +
      '.omega-rescc-ledger-status{border:1px solid #1d7a5b;color:#86efac;background:#052e25;border-radius:20px;padding:3px 7px;font-size:10px;font-weight:800;white-space:nowrap}' +
      '.omega-rescc-ledger-status.is-missing{border-color:#854d0e;color:#fcd34d;background:#422006}' +
      '.omega-rescc-ledger-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}' +
      '.omega-rescc-ledger-metric{display:grid;grid-template-columns:27px minmax(0,1fr);align-items:center;gap:8px;border:1px solid #1b3449;background:linear-gradient(135deg,#081523,#0a1b2c);border-radius:9px;padding:10px;min-width:0}' +
      '.omega-rescc-ledger-metric-icon{font-size:20px;text-align:center}' +
      '.omega-rescc-ledger-metric-copy{display:flex;flex-direction:column;gap:4px;min-width:0}' +
      '.omega-rescc-ledger-metric-copy span{font-size:10px;color:#819aaf}' +
      '.omega-rescc-ledger-metric-copy strong{font-size:13px;color:#e2f6ff;overflow-wrap:anywhere}' +
      '@media(max-width:420px){.omega-rescc-ledger-grid{grid-template-columns:1fr}.omega-rescc-ledger-intro{align-items:flex-start}.omega-rescc-ledger-status{white-space:normal}}' +
      '.omega-rescc-section-title{font-size:13px;color:#67e8f9;margin:8px 0 0}.omega-rescc-form{border:1px solid #25475f;border-radius:9px;padding:13px;display:flex;flex-direction:column;gap:10px;background:#081625}' +
      '.omega-rescc-form h3{font-size:13px;margin:0;color:#a5f3fc}.omega-rescc-formgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:9px}' +
      '.omega-rescc-form label,.omega-rescc-question{display:flex;flex-direction:column;gap:5px;color:#cbd5e1;font-size:11px;min-width:0}' +
      '.omega-rescc-question{border:1px solid #1b3245;border-radius:7px;padding:8px}.omega-rescc-question span{line-height:1.4}' +
      '.omega-rescc-inventory-table-wrap{width:100%;max-width:100%;overflow-x:auto;border:1px solid #20394f;border-radius:8px;background:#071421;-webkit-overflow-scrolling:touch}' +
      '.omega-rescc-inventory-table{width:100%;min-width:1120px;border-collapse:collapse;font-size:11px}' +
      '.omega-rescc-inventory-table th,.omega-rescc-inventory-table td{padding:8px 9px;border-bottom:1px solid #1d3549;text-align:left;vertical-align:middle;white-space:nowrap}' +
      '.omega-rescc-inventory-table th{position:sticky;top:0;background:#0c2032;color:#9ec7d9;font-size:10px;font-weight:750;z-index:1}' +
      '.omega-rescc-inventory-table tbody tr:nth-child(even){background:#091a29}' +
      '.omega-rescc-inventory-table tbody tr:hover{background:#0c2639}' +
      '.omega-rescc-inventory-resource{display:inline-flex;align-items:center;gap:8px;min-width:145px;white-space:normal}' +
      '.omega-rescc-inventory-resource>span{display:flex;flex-direction:column;gap:2px;min-width:0}' +
      '.omega-rescc-inventory-resource small{color:#819aaf;font-size:9px}' +
      '.omega-rescc-inventory-icon{display:inline-flex;width:25px;height:25px;flex:0 0 25px;object-fit:contain;align-items:center;justify-content:center}' +
      '.omega-rescc-inventory-icon--fallback{border:1px solid #28516d;border-radius:6px;background:#0a273d;color:#67e8f9;font-weight:800}' +
      '@media(max-width:600px){.omega-rescc-shell{width:100vw;height:100dvh;max-height:none;border-radius:0}.omega-rescc-heading h2{font-size:13px}.omega-rescc-top{padding:9px}.omega-rescc-content{padding:9px}.omega-rescc-headtools{width:100%}.omega-rescc-search{width:100%;flex-basis:100%}}' +
      '.omega-rescc-shell--market{width:99vw;max-width:1680px;height:96vh;max-height:1120px;overflow:hidden;border:1px solid #1679b9;border-radius:13px;background:#031027;box-shadow:0 0 0 1px rgba(29,179,255,.16),0 18px 68px rgba(0,0,0,.72),0 0 36px rgba(0,145,255,.15);font:14px/1.42 Inter,system-ui,-apple-system,sans-serif;color:#eaf5ff}' +
      '.omega-rescc-shell--market>.omega-rescc-top,.omega-rescc-shell--market>.omega-rescc-status{display:none!important}' +
      '.omega-rescc-shell--market>.omega-rescc-content{display:block;flex:1 1 auto;min-height:0;height:100%;overflow:auto;overscroll-behavior:contain;padding:0;background:radial-gradient(ellipse at 70% 5%,rgba(14,78,144,.17),transparent 42%),linear-gradient(180deg,#04152d,#020b1d 72%,#030e22);gap:0}' +
      '.omega-market-dashboard{display:flex;flex-direction:column;gap:10px;min-height:100%;padding:0 12px 12px;box-sizing:border-box;background:radial-gradient(ellipse at 50% 0%,rgba(14,93,163,.11),transparent 52%)}' +
      '.omega-market-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}' +
      '.omega-market-header{height:clamp(74px,7.4vw,112px);min-height:74px;position:relative;flex:0 0 auto;background:#03152e url(\"assets/omega-global-market/market-header.svg\") center/100% 100% no-repeat;border-bottom:1px solid rgba(0,183,255,.42);box-shadow:0 6px 22px rgba(0,0,0,.34);margin:0 -12px}' +
      '.omega-market-close{position:absolute;right:15px;top:12px;width:34px;height:34px;border:1px solid rgba(112,196,255,.42);border-radius:8px;background:rgba(2,20,44,.62);color:#c9edff;font-size:25px;line-height:1;cursor:pointer;opacity:.18;transition:opacity .18s ease}' +
      '.omega-market-header:hover .omega-market-close,.omega-market-close:focus-visible{opacity:1}' +
      '.omega-market-toolbar{display:grid;grid-template-columns:minmax(420px,1.12fr) minmax(300px,.88fr);gap:12px;align-items:center;padding:7px 2px 9px;border-bottom:1px solid rgba(45,144,218,.23)}' +
      '.omega-market-lanes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;min-width:0}' +
      '.omega-market-lane-tab{position:relative;isolation:isolate;min-width:0;min-height:67px;overflow:hidden;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:3px;padding:10px 15px 10px 18px;border:1px solid rgba(67,152,231,.55);border-radius:11px;background:#071d3b;color:#f1f8ff;text-align:left;cursor:pointer;box-shadow:inset 0 1px rgba(255,255,255,.07),0 5px 14px rgba(0,0,0,.22);transition:border-color .16s ease,box-shadow .16s ease,filter .16s ease}' +
      '.omega-market-lane-tab:before{content:\"\";position:absolute;z-index:-1;inset:0;background-position:center;background-size:cover;opacity:.68;filter:saturate(1.06)}' +
      '.omega-market-lane-tab.is-raw:before{background-image:linear-gradient(90deg,rgba(3,18,41,.12),rgba(3,18,41,.88) 70%),url(\"assets/omega-global-market/raw-mining.svg\")}' +
      '.omega-market-lane-tab.is-factory:before{background-image:linear-gradient(90deg,rgba(3,18,41,.12),rgba(3,18,41,.88) 70%),url(\"assets/omega-global-market/factory-refinery.svg\")}' +
      '.omega-market-lane-tab.is-active{border:1px solid #24d5ff;box-shadow:inset 0 0 0 1px rgba(67,217,255,.36),0 0 12px rgba(0,184,255,.48),0 6px 18px rgba(0,0,0,.32);filter:brightness(1.13)}' +
      '.omega-market-lane-title{font-size:clamp(14px,1.5vw,20px);font-weight:780;letter-spacing:.005em;text-shadow:0 2px 8px #000}' +
      '.omega-market-lane-tab small{font-size:10px;color:#b5d7f5;text-shadow:0 1px 4px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}' +
      '.omega-market-tools{display:flex;gap:8px;align-items:center;min-width:0}' +
      '.omega-market-search{display:flex;align-items:center;gap:9px;min-width:0;flex:1;height:44px;padding:0 12px;border:1px solid rgba(83,166,231,.55);border-radius:24px;background:linear-gradient(145deg,rgba(7,32,62,.97),rgba(3,17,39,.98));box-shadow:inset 0 1px rgba(255,255,255,.05),0 4px 12px rgba(0,0,0,.19)}' +
      '.omega-market-search svg{width:21px;height:21px;flex:0 0 21px;fill:none;stroke:#7bcaff;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round}' +
      '.omega-market-search input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:#eaf7ff;font:inherit;font-size:13px}' +
      '.omega-market-search input::placeholder{color:#8caaca}' +
      '.omega-market-sort{display:flex;align-items:center;gap:5px;height:42px;padding:0 8px;border:1px solid rgba(76,150,220,.45);border-radius:9px;background:linear-gradient(145deg,#09284c,#05162f);color:#9dcaf0;font-size:10px}' +
      '.omega-market-sort select{max-width:86px;border:0;outline:0;background:transparent;color:#d9edff;font:inherit;font-size:11px;cursor:pointer}' +
      '.omega-market-sort option{background:#06172d;color:#eaf5ff}' +
      '.omega-market-refresh{width:42px;height:42px;flex:0 0 42px;border:1px solid rgba(75,171,239,.58);border-radius:10px;background:linear-gradient(145deg,#0d3767,#071a39);color:#7bd9ff;font-size:25px;line-height:1;cursor:pointer;box-shadow:inset 0 1px rgba(255,255,255,.08),0 4px 12px rgba(0,0,0,.22)}' +
      '.omega-market-layout{display:grid;grid-template-columns:minmax(315px,.41fr) minmax(0,.59fr);gap:10px;min-height:590px;align-items:stretch}' +
      '.omega-market-list-panel,.omega-market-detail{min-width:0;min-height:0;border:1px solid rgba(48,139,211,.6);border-radius:12px;background:linear-gradient(155deg,rgba(7,27,55,.98),rgba(3,13,32,.99));box-shadow:inset 0 1px rgba(255,255,255,.055),0 8px 22px rgba(0,0,0,.3)}' +
      '.omega-market-list-panel{display:flex;flex-direction:column;overflow:hidden}' +
      '.omega-market-list-heading{height:45px;flex:0 0 45px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 13px;border-bottom:1px solid rgba(54,126,186,.37);background:linear-gradient(100deg,rgba(10,49,88,.9),rgba(5,24,50,.8));color:#ecf7ff}' +
      '.omega-market-list-heading strong{font-size:15px;letter-spacing:.01em}' +
      '.omega-market-list-heading span{font-size:10px;color:#8fc5ef}' +
      '.omega-market-product-list{display:flex;flex-direction:column;gap:5px;min-height:0;overflow:auto;padding:7px;scrollbar-color:#17619a #06182e;scrollbar-width:thin;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y}' +
      '.omega-market-product-row{display:grid;grid-template-columns:60px minmax(0,1fr) minmax(54px,88px) 15px;align-items:center;gap:9px;min-height:76px;width:100%;padding:8px 9px;border:1px solid rgba(74,126,174,.38);border-radius:9px;background:linear-gradient(145deg,rgba(8,31,60,.95),rgba(4,17,38,.98));color:#eff8ff;text-align:left;cursor:pointer;transition:background-color .12s ease;touch-action:pan-y;contain:layout style}' +
      '.omega-market-product-row:hover{border-color:rgba(55,190,255,.8);background:linear-gradient(145deg,rgba(11,46,85,.98),rgba(4,18,40,.99))}' +
      '.omega-market-product-row.is-selected{border:1px solid #25cfff;background:linear-gradient(105deg,rgba(7,64,111,.95),rgba(5,28,62,.99));box-shadow:inset 0 0 0 1px rgba(44,206,255,.26),0 0 12px rgba(0,172,255,.38)}' +
      '.omega-market-product-art{display:flex;align-items:center;justify-content:center;width:56px;height:56px;flex:0 0 56px;overflow:hidden;padding:4px;border:1px solid rgba(142,197,226,.82);border-radius:9px;background:linear-gradient(145deg,#e9f4fb,#9ebed1);box-shadow:inset 0 1px rgba(255,255,255,.9),0 0 12px rgba(16,186,255,.16)}' +
      '.omega-market-product-art img,.omega-market-product-art svg{display:block;width:100%;height:100%;object-fit:contain;shape-rendering:geometricPrecision;text-rendering:geometricPrecision}' +
      '.omega-market-product-art.is-large{width:78px;height:78px;flex-basis:78px;border-radius:12px;padding:5px}' +
      '.omega-market-product-copy{display:flex;flex-direction:column;gap:3px;min-width:0}' +
      '.omega-market-product-copy strong{font-size:clamp(14px,1.3vw,18px);line-height:1.24;white-space:normal;overflow-wrap:anywhere}' +
      '.omega-market-list-trend{display:flex;align-items:center;justify-content:center;min-width:0;height:31px;border-left:1px solid rgba(55,130,186,.24);padding-left:5px}' +
      '.omega-market-sparkline{width:100%;height:28px;overflow:visible}' +
      '.omega-market-no-trend{color:#6d9bbb;font-size:14px;text-align:center;width:100%}' +
      '.omega-market-row-chevron{color:#83cfff;font-size:31px;line-height:1;text-align:center}' +
      '.omega-market-detail{display:flex;flex-direction:column;gap:9px;padding:9px;overflow:hidden}' +
      '.omega-market-product-hero{position:relative;isolation:isolate;display:flex;align-items:center;gap:14px;min-height:122px;overflow:hidden;padding:12px 16px;border:1px solid rgba(54,178,241,.88);border-radius:10px;background-position:center;background-size:cover;box-shadow:inset 0 0 25px rgba(0,147,255,.16),0 0 12px rgba(0,146,255,.12)}' +
      '.omega-market-product-hero:before{content:\"\";position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,rgba(3,18,41,.45),rgba(3,17,38,.66) 48%,rgba(2,11,28,.95))}' +
      '.omega-market-product-hero.is-raw{background-image:url(\"assets/omega-global-market/raw-mining.svg\")}' +
      '.omega-market-product-hero.is-factory{background-image:url(\"assets/omega-global-market/factory-refinery.svg\")}' +
      '.omega-market-product-hero.is-food{background-image:url(\"assets/omega-global-market/food-products.svg\")}' +
      '.omega-market-product-title{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}' +
      '.omega-market-product-title h2{margin:0;color:#f5fbff;font-size:clamp(24px,2.3vw,34px);font-weight:800;line-height:1.06;text-shadow:0 2px 12px #000}' +
      '.omega-market-product-title>span{color:#a8d7ff;font-size:14px;font-weight:600;text-shadow:0 1px 5px #000}' +
      '.omega-market-product-title .omega-market-product-role{font-size:10px;color:#c7eaff;opacity:.88;overflow-wrap:anywhere}' +
      '.omega-market-market-status{align-self:flex-start;margin-left:auto;padding:5px 9px;border:1px solid rgba(91,197,255,.4);border-radius:6px;background:rgba(2,17,38,.72);color:#a8dcff;font-size:9px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;white-space:nowrap}' +
      '.omega-market-role-filter{display:flex;align-items:center;gap:6px;min-width:145px;height:42px;padding:0 10px;border:1px solid rgba(113,91,201,.62);border-radius:9px;background:linear-gradient(145deg,#221b49,#0b1733);color:#d8d0ff;font-size:10px;font-weight:750}' +
      '.omega-market-role-filter select{min-width:0;max-width:155px;border:0;outline:0;background:transparent;color:#fff;font:inherit;font-size:11px;cursor:pointer}' +
      '.omega-market-role-filter option{background:#11182f;color:#f4f1ff}' +
      '.omega-market-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}' +
      '.omega-market-metric{display:flex;align-items:center;gap:9px;min-width:0;min-height:70px;padding:9px;border:1px solid rgba(55,151,216,.66);border-radius:9px;background:linear-gradient(145deg,rgba(5,29,59,.98),rgba(2,15,34,.98));box-shadow:inset 0 1px rgba(255,255,255,.04),0 4px 12px rgba(0,0,0,.18)}' +
      '.omega-market-metric-icon{display:flex;align-items:center;justify-content:center;flex:0 0 36px;width:36px;height:36px;border-radius:8px;background:rgba(4,132,210,.2);color:#26c8ff;filter:drop-shadow(0 0 5px rgba(0,184,255,.3))}' +
      '.omega-market-metric-icon svg{width:27px;height:27px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.omega-market-metric>span:last-child{display:flex;flex-direction:column;gap:3px;min-width:0}' +
      '.omega-market-metric small{font-size:9px;color:#9ebfe0;line-height:1.2}' +
      '.omega-market-metric strong{font-size:clamp(12px,1.25vw,17px);color:#f0f8ff;line-height:1.2;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}' +
      '.omega-market-offers{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;border:1px solid rgba(69,166,210,.58);border-radius:10px;background:linear-gradient(145deg,rgba(6,31,55,.96),rgba(3,14,31,.99));box-shadow:inset 0 1px rgba(255,255,255,.05)}' +
      '.omega-market-offers>header{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.omega-market-offers>header strong{font-size:14px;color:#e8f6ff}' +
      '.omega-market-offers>header span{font-size:9px;color:#89b8d5}' +
      '.omega-market-offer-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}' +
      '.omega-market-offer-row{display:grid;grid-template-columns:26px minmax(0,1fr) auto auto;align-items:center;gap:7px;min-width:0;padding:9px;border:1px solid rgba(83,144,184,.38);border-radius:8px;background:linear-gradient(145deg,#0c2944,#07192e)}' +
      '.omega-market-offer-country{min-width:0;overflow-wrap:anywhere;color:#e9f5ff;font-size:11px}' +
      '.omega-market-offer-amount,.omega-market-offer-price{display:flex;flex-direction:column;gap:2px;min-width:0;text-align:right}' +
      '.omega-market-offer-amount small,.omega-market-offer-price small{font-size:8px;color:#83a9c6;text-transform:uppercase}' +
      '.omega-market-offer-amount strong,.omega-market-offer-price strong{font-size:10px;color:#d7efff;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}' +
      '.omega-market-offer-actions{grid-column:1/-1;display:flex;justify-content:flex-end;gap:6px;margin-top:2px}' +
      '.omega-market-offer-actions{grid-column:1/-1;color:#86a9c1;font-size:9px;text-align:right}' +
      '.omega-market-offers>p{margin:0;color:#7197b5;font-size:9px;line-height:1.4}' +
      '.omega-market-offer-empty{padding:14px;text-align:center;color:#82a6c3;font-size:10px}' +
      '.omega-market-order-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}' +
      '.omega-market-order-panel{min-width:0;overflow:hidden;border:1px solid rgba(55,153,224,.73);border-radius:10px;background:linear-gradient(150deg,rgba(3,23,49,.99),rgba(2,13,31,.99));box-shadow:inset 0 1px rgba(255,255,255,.04),0 5px 15px rgba(0,0,0,.2)}' +
      '.omega-market-order-panel.is-buy{border-color:rgba(45,165,245,.78);box-shadow:inset 0 0 18px rgba(0,116,255,.05),0 0 10px rgba(0,136,255,.1)}' +
      '.omega-market-order-panel.is-sell{border-color:rgba(33,205,153,.78);box-shadow:inset 0 0 18px rgba(0,186,132,.05),0 0 10px rgba(0,205,145,.1)}' +
      '.omega-market-order-panel>header{display:flex;align-items:center;gap:9px;min-height:43px;padding:7px 11px;background:linear-gradient(100deg,rgba(9,53,94,.93),rgba(4,29,57,.95));border-bottom:1px solid rgba(54,133,193,.31);color:#eef8ff}' +
      '.omega-market-order-panel.is-sell>header{background:linear-gradient(100deg,rgba(3,71,65,.85),rgba(3,42,52,.94));border-bottom-color:rgba(33,205,153,.25)}' +
      '.omega-market-order-panel>header strong{font-size:15px;flex:1}' +
      '.omega-market-order-panel>header>span:last-child{font-size:10px;color:#92c8ed}' +
      '.omega-market-order-icon{display:flex;align-items:center;justify-content:center;width:24px;height:24px;color:#49c9ff}' +
      '.omega-market-order-panel.is-sell .omega-market-order-icon{color:#48e1b0}' +
      '.omega-market-order-icon svg{width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.omega-market-order-columns,.omega-market-order-row{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(64px,.8fr) minmax(74px,.75fr);gap:5px;align-items:center;padding:7px 10px}' +
      '.omega-market-order-columns{background:rgba(2,14,31,.7);color:#7fb2d9;font-size:9px;font-weight:750;text-transform:uppercase;letter-spacing:.045em}' +
      '.omega-market-order-row{min-height:34px;border-top:1px solid rgba(39,87,126,.35);color:#e1f0ff;font-size:11px;font-variant-numeric:tabular-nums}' +
      '.omega-market-order-row:nth-child(even){background:rgba(12,39,70,.44)}' +
      '.omega-market-order-row strong{text-align:right;font-weight:650;white-space:normal;overflow-wrap:anywhere}' +
      '.omega-market-order-row .omega-market-order-price{color:#caeaff}' +
      '.omega-market-flag{font-size:18px;line-height:1.1;min-width:22px;grid-column:1;grid-row:1}' +
      '.omega-market-country{grid-column:1;grid-row:1;padding-left:27px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.omega-market-order-empty{display:flex;align-items:center;justify-content:center;min-height:87px;padding:10px;color:#87a9c8;font-size:11px;text-align:center}' +
      '.omega-market-history{min-width:0;border:1px solid rgba(53,137,202,.7);border-radius:10px;padding:9px 11px;background:linear-gradient(145deg,rgba(5,29,58,.98),rgba(3,15,35,.99));box-shadow:inset 0 1px rgba(255,255,255,.04),0 5px 15px rgba(0,0,0,.18)}' +
      '.omega-market-history>header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px}' +
      '.omega-market-history>header strong{font-size:15px;color:#eff8ff}' +
      '.omega-market-history>header span{font-size:9px;color:#8db8dc}' +
      '.omega-market-history-plot{height:104px;overflow:hidden;border:1px solid rgba(37,115,174,.48);border-radius:6px;background:repeating-linear-gradient(90deg,transparent 0,transparent calc(12.5% - 1px),rgba(27,89,139,.22) calc(12.5% - 1px),rgba(27,89,139,.22) 12.5%),linear-gradient(180deg,#061a34,#04142c)}' +
      '.omega-market-history-chart{display:block;width:100%;height:100%;overflow:visible}' +
      '.omega-market-history-empty{display:flex;align-items:center;justify-content:center;height:100%;padding:10px;color:#799bbd;font-size:11px;text-align:center}' +
      '.omega-market-history-foot{display:flex;justify-content:space-between;gap:8px;margin-top:6px;color:#789bbd;font-size:9px}' +
      '.omega-market-integrity-note{margin:0;padding:7px 9px;border-left:2px solid rgba(40,161,219,.65);background:rgba(6,27,51,.48);color:#7f9fbd;font-size:9px;line-height:1.45}' +
      '.omega-market-empty{margin:12px;padding:30px;border:1px dashed rgba(71,154,216,.55);border-radius:10px;color:#a9ccec;text-align:center}' +
      '@media(max-width:1120px){.omega-market-toolbar{grid-template-columns:1fr}.omega-market-tools{justify-content:stretch}.omega-market-search{flex:1}.omega-market-layout{grid-template-columns:minmax(285px,.38fr) minmax(0,.62fr)}.omega-market-product-row{grid-template-columns:46px minmax(0,1fr) 60px 12px;gap:6px}.omega-market-product-art{width:43px;height:43px;flex-basis:43px}.omega-market-product-art.is-large{width:68px;height:68px;flex-basis:68px}}' +
      '@media(max-width:880px){.omega-market-layout{grid-template-columns:1fr;min-height:0}.omega-market-list-panel{max-height:330px}.omega-market-product-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-content:start}.omega-market-product-row{min-height:62px}.omega-market-detail{overflow:visible}.omega-market-offer-list{grid-template-columns:1fr}.omega-rescc-shell--market>.omega-rescc-content{overflow:auto}}' +
      '@media(max-width:600px){.omega-rescc-shell--market{width:100vw;height:100dvh;max-height:none;border-radius:0;border-left:0;border-right:0}.omega-market-dashboard{padding:0 7px 8px;gap:7px}.omega-market-header{height:64px;min-height:64px;margin:0 -7px}.omega-market-toolbar{gap:7px;padding:6px 0}.omega-market-lanes{gap:4px}.omega-market-lane-tab{min-height:54px;padding:6px}.omega-market-lane-title{font-size:10px;line-height:1.2}.omega-market-tools{gap:5px;flex-wrap:wrap}.omega-market-role-filter{height:36px;min-width:0;flex:1}.omega-market-role-filter select{max-width:none;flex:1}.omega-market-search{height:39px;padding:0 8px;flex:1 1 100%}.omega-market-sort{height:38px}.omega-market-sort span{display:none}.omega-market-sort select{max-width:65px}.omega-market-refresh{width:37px;height:37px;flex-basis:37px}.omega-market-list-heading{height:37px;flex-basis:37px}.omega-market-product-list{grid-template-columns:1fr;max-height:245px}.omega-market-product-row{grid-template-columns:43px minmax(0,1fr) 55px 12px;min-height:56px;padding:5px}.omega-market-product-art{width:40px;height:40px;flex-basis:40px}.omega-market-product-art.is-large{width:52px;height:52px;flex-basis:52px}.omega-market-product-hero{min-height:82px;gap:8px;padding:8px}.omega-market-product-title h2{font-size:21px}.omega-market-market-status{font-size:8px;padding:3px 5px}.omega-market-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.omega-market-metric{min-height:57px;padding:6px;gap:6px}.omega-market-metric-icon{width:28px;height:28px;flex-basis:28px}.omega-market-metric-icon svg{width:21px;height:21px}.omega-market-order-grid{grid-template-columns:1fr;gap:7px}.omega-market-order-panel>header{min-height:37px}.omega-market-order-columns,.omega-market-order-row{padding:6px 8px}.omega-market-history-plot{height:84px}.omega-market-history-foot span:last-child{display:none}.omega-market-integrity-note{font-size:8px}}' +
      '@media(prefers-reduced-motion:reduce){.omega-market-lane-tab,.omega-market-product-row,.omega-market-close{transition:none}}'+

      '.omega-market-currency-workspace{margin:12px 0;padding:13px;border:1px solid #2d8293;border-radius:12px;background:linear-gradient(135deg,rgba(12,51,72,.94),rgba(10,38,54,.96));color:#e4f7ff}' +
      '.omega-market-currency-workspace>header{margin-bottom:10px}' +
      '.omega-market-currency-workspace>header>span,.omega-market-currency-form>header>span{display:block;color:#75d9e8;font-size:9px;font-weight:850;letter-spacing:.12em}' +
      '.omega-market-currency-workspace h3,.omega-market-currency-form h3{margin:3px 0;color:#f1fbff;font-size:15px}' +
      '.omega-market-currency-workspace h4{margin:8px 0;color:#9ee4ed;font-size:11px}' +
      '.omega-market-currency-workspace p,.omega-market-currency-form p{color:#b2ccd8;font-size:10px;line-height:1.45}' +
      '.omega-market-currency-form{padding:12px;border:1px solid rgba(110,209,220,.28);border-radius:10px;background:rgba(4,24,39,.62)}' +
      '.omega-market-currency-form header{margin-bottom:9px}' +
      '.omega-market-currency-form .omega-market-negotiation-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}' +
      '.omega-market-currency-form label{display:flex;flex-direction:column;gap:4px;color:#c5e0e8;font-size:10px;font-weight:700}' +
      '.omega-market-currency-form input,.omega-market-currency-form select{width:100%;min-width:0;min-height:34px;padding:7px 8px;border:1px solid #36758a;border-radius:7px;color:#f1fbff;background:#102e43;font-size:11px}' +
      '.omega-market-currency-form button,.omega-market-currency-actions button{margin-top:8px;padding:8px 12px;border:0;border-radius:7px;color:#082c3b;background:linear-gradient(110deg,#72e0d1,#74ccf2);font-size:10px;font-weight:850;cursor:pointer}' +
      '.omega-market-currency-form button:disabled{opacity:.45;cursor:not-allowed}' +
      '.omega-market-currency-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}' +
      '.omega-market-currency-record{margin:6px 0;padding:9px;border:1px solid rgba(101,187,206,.25);border-radius:8px;background:rgba(7,30,47,.68)}' +
      '.omega-market-currency-record>div:first-child{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}' +
      '.omega-market-currency-record strong{color:#e4f7ff;font-size:10px}' +
      '.omega-market-currency-record span{flex:0 0 auto;color:#87e4cd;font-size:8px;font-weight:850}' +
      '.omega-market-currency-record small{display:block;margin-top:4px;color:#aac5d4;font-size:9px;overflow-wrap:anywhere}' +
      '.omega-market-currency-actions{display:flex;gap:6px;flex-wrap:wrap}' +
      '.omega-market-currency-actions button.is-secondary{color:#d8edf5;border:1px solid #4a7086;background:#24445a}' +
      '@media(max-width:650px){.omega-market-currency-form .omega-market-negotiation-grid,.omega-market-currency-columns{grid-template-columns:1fr}}' +
      ''; 
  }
  function ensureModal() {
    if (!g.document) return null;
    let modal = g.document.getElementById('gsrsk-intelligence-modal');
    if (!modal) {
      modal = g.document.createElement('div');
      modal.id = 'gsrsk-intelligence-modal';
      modal.style.cssText = 'display:none;position:fixed;inset:0;width:100vw;height:100vh;background:rgba(2,7,15,.94);z-index:999999;justify-content:center;align-items:center;padding:8px;box-sizing:border-box';
      g.document.body.appendChild(modal);
    }
    if (!modal.__omegaResccBound) {
      modal.__omegaResccBound = true;
      modal.addEventListener('click', function (event) {
        const target = event.target && event.target.closest ? event.target.closest('button') : null;
        if (!target) return;
        if (target.hasAttribute('data-panel')) {
          event.preventDefault();
          openPanel(target.getAttribute('data-panel'));
          return;
        }
        // The embedded market owns its own controls; do not route its clicks to
        // the parent Resource Command Center action dispatcher.
        if (target.closest && target.closest('.omega-rescc-market-embedded')) return;
        const action = target.getAttribute('data-action');
        if (action === 'bilateral-accept-counter' || action === 'bilateral-renew' ||
            action === 'bilateral-terminate' || action === 'bilateral-termination-consent') {
          event.preventDefault();
          const bilateral = g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1;
          let result;
          if (action === 'bilateral-accept-counter') result = bilateral && bilateral.acceptCounteroffer ? bilateral.acceptCounteroffer(activeCountry(), target.getAttribute('data-proposal-id')) : { status: 'UNAVAILABLE' };
          else if (action === 'bilateral-renew') result = bilateral && bilateral.renewContract ? bilateral.renewContract(activeCountry(), target.getAttribute('data-agreement-id'), Number(target.getAttribute('data-duration-months') || 12)) : { status: 'UNAVAILABLE' };
          else if (action === 'bilateral-termination-consent') result = bilateral && bilateral.recordTerminationConsent ?
            bilateral.recordTerminationConsent(activeCountry(), target.getAttribute('data-agreement-id'), target.getAttribute('data-consented') !== 'true') : { status: 'UNAVAILABLE' };
          else result = bilateral && bilateral.terminateContract ? bilateral.terminateContract(activeCountry(), target.getAttribute('data-agreement-id'), 'PLAYER_REQUESTED_TERMINATION') : { status: 'UNAVAILABLE' };
          setOutcome('Bilateral agreement action', result);
          render(activeCountry(), 'trade');
          return;
        }
        if (!action) return;
        event.preventDefault();
        if (action === 'open-production-market') {
          const host = typeof modal.querySelector === 'function'
            ? modal.querySelector('#omega-rescc-production-market') : null;
          if (!host || typeof renderMarketDashboard !== 'function') {
            lastOutcome = 'Global Commodity Market · NOT AVAILABLE · Market host or renderer is unavailable';
            render(countryId, activePanel);
            return;
          }
          host.style.display = 'block';
          const opened = renderMarketDashboard(host, countryId, {
            onClose: function () { host.style.display = 'none'; host.innerHTML = ''; }
          });
          if (!opened || opened.ok !== true) {
            host.innerHTML = empty('The shared Global Commodity Market view could not be opened.');
          }
          return;
        }
        const progress = g.OmegaActionProgress;
        const simpleActions = ['close', 'refresh-panel', 'focus-map'];
        if (progress && typeof progress.run === 'function' && !simpleActions.includes(action)) {
          const label = String(action || 'resource command').replace(/[-_]+/g, ' ');
          progress.run('Resource command · ' + label, function () {
            return performAction(action, target);
          }, {
            detail: 'Preparing the resource command…',
            timeoutMs: 60000,
            successMessage: 'Command handler finished. Review its recorded result in this panel.',
            failureMessage: 'The resource command failed. Review its recorded result before retrying.'
          }).catch(function (error) {
            console.error('[OMEGA Resource Command Center] Action failed.', error);
          });
        } else {
          performAction(action, target);
        }
      });
      modal.addEventListener('input', function (event) {
        if (event.target && event.target.id === 'omega-rescc-search') applySearch(event.target.value);
      });
      modal.addEventListener('change', function (event) {
        if (event.target && event.target.id === 'omega-rescc-panel-select') {
          openPanel(event.target.value);
          return;
        }
        if (event.target && event.target.id === 'omega-rescc-resource-select') {
          selectedReserveResourceId = String(event.target.value || '');
          selectedReserveCountryId = activeCountry(countryId);
          lastOutcome = '';
          render(countryId, 'reserves');
          return;
        }
        if (event.target && event.target.id === 'omega-rescc-country') {
          countryId = activeCountry(event.target.value);
          lastOutcome = '';
          render();
        }
      });
      modal.addEventListener('submit', function (event) {
        const form = event.target && event.target.closest ? event.target.closest('form[data-form]') : null;
        if (!form) return;
        event.preventDefault();
        submitForm(form);
      });
    }
    return modal;
  }
  function applySearch(query) {
    const modal = g.document && g.document.getElementById('gsrsk-intelligence-modal');
    if (!modal) return;
    const q = String(query || '').trim().toLowerCase();
    Array.from(modal.querySelectorAll('[data-search-item]')).forEach(function (node) {
      node.style.display = !q || node.textContent.toLowerCase().indexOf(q) >= 0 ? '' : 'none';
    });
  }
  function panelId(value) {
    const raw = String(value || 'matrix').trim().toLowerCase();
    const id = ALIASES[raw] || raw;
    return PANELS.some(function (p) { return p.id === id; }) ? id : 'matrix';
  }
  let resourceDataWarmupAttempted = false, resourceDataWarmupPromise = null, resourceDataRefreshBound = false;
  let visibleRefreshTimer = null, resourceDataRefreshHandlers = [];
  function visibleModal() { return g.document && g.document.getElementById('gsrsk-intelligence-modal'); }
  function ensureVisiblePanelMinuteRefresh() {
    // Kept as a compatibility hook for existing render callers. Event-driven
    // refresh is the sole automatic path; never schedule a periodic full render.
    return false;
  }
  function refreshVisiblePanel() {
    if (g.Game && g.Game.Map && g.Game.Map.__omegaMapUiActive === true) return;
    const modal = visibleModal();
    if (!modal || !modal.style || modal.style.display === 'none') return;
    const shell = modal.querySelector ? modal.querySelector('.omega-rescc-shell') : null;
    const scrollTop = shell ? shell.scrollTop : 0, scrollLeft = shell ? shell.scrollLeft : 0;
    render(countryId, activePanel, modal);
    const currentShell = modal.querySelector ? modal.querySelector('.omega-rescc-shell') : null;
    if (currentShell) { currentShell.scrollTop = scrollTop; currentShell.scrollLeft = scrollLeft; }
  }
  function scheduleVisiblePanelRefresh() {
    if (g.Game && g.Game.Map && g.Game.Map.__omegaMapUiActive === true) return;
    const currentModal = visibleModal();
    if (!currentModal || !currentModal.style || currentModal.style.display === 'none') return;
    if (visibleRefreshTimer !== null) return;
    visibleRefreshTimer = g.setTimeout(function () {
      visibleRefreshTimer = null;
      refreshVisiblePanel();
    }, 250);
  }
  function ensureResourceDataReady(force) {
    if (resourceDataWarmupPromise) return resourceDataWarmupPromise;
    if (!force && resourceDataWarmupAttempted) return null;
    resourceDataWarmupAttempted = true;
    const e = engine(), endowment = g.Omega && g.Omega.ResourceEndowmentRuntime;
    const network = g.OmegaResourceIndustrialNetwork || (g.Omega && g.Omega.ResourceIndustrialNetwork);
    const needsEngine = !!(e && !e.isReady && typeof e.init === 'function');
    const needsEndowment = !!(e && e.isReady && endowment && typeof endowment.initialize === 'function' && !g.__omegaResourceEndowmentReady);
    // The industrial panel reads canonical factory profiles synchronously. Make
    // the shared catalog promise part of first-open readiness so the first render
    // cannot remain an empty shell while the network finishes its own boot fetch.
    const needsIndustrialCatalog = !!(network && typeof network.loadCatalog === 'function' &&
      !(g.OmegaResourceIndustrialCatalogData || g.Omega && g.Omega.ResourceIndustrialCatalogData));
    if (!needsEngine && !needsEndowment && !needsIndustrialCatalog) return null;
    resourceDataWarmupPromise = (async function () {
      if (needsIndustrialCatalog) { try { await network.loadCatalog(); } catch (_) {} }
      if (needsEngine) { try { await e.init(); } catch (_) {} }
      if (e && e.isReady && endowment && typeof endowment.initialize === 'function' && !g.__omegaResourceEndowmentReady) {
        try { await endowment.initialize(); } catch (_) {}
      }
    })().then(scheduleVisiblePanelRefresh).catch(scheduleVisiblePanelRefresh).finally(function () { resourceDataWarmupPromise = null; });
    return resourceDataWarmupPromise;
  }
  function bindResourceDataRefreshEvents() {
    if (resourceDataRefreshBound || typeof g.addEventListener !== 'function') return;
    resourceDataRefreshBound = true;
    const events = [
      'RESOURCE_STATE_UPDATED','OMEGA_RESOURCE_SITE_BINDING_READY','OMEGA_RESOURCE_INDUSTRIAL_NETWORK_READY','OMEGA_READY','OMEGA_GAME_SESSION_STARTED',
      'OMEGA_SIMULATION_TURN_COMMITTED','OMEGA_RESOURCE_EXTRACTION_COMPLETED','OMEGA_RESOURCE_BATCH_CREATED',
      'OMEGA_RESOURCE_INVENTORY_CHANGED','OMEGA_RESOURCE_PROCESSING_COMPLETED','OMEGA_RESOURCE_ECONOMY_UPDATED',
      'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED','OMEGA_TRADE_SETTLEMENT_COMPLETED',
      'OMEGA_RESOURCE_SUPPLY_ALERT_CREATED','OMEGA_COUNTRY_FACTORY_STARTING_BASELINE_READY',
      'OMEGA_COUNTRY_FACTORY_STARTING_BASELINE_INITIALIZED','OMEGA_COUNTRY_STARTING_FACTORY_ASSETS_REGISTERED'
    ];
    const warmupInvalidationEvents = new Set([
      'OMEGA_RESOURCE_SITE_BINDING_READY','OMEGA_RESOURCE_INDUSTRIAL_NETWORK_READY',
      'OMEGA_READY','OMEGA_GAME_SESSION_STARTED',
      'OMEGA_COUNTRY_FACTORY_STARTING_BASELINE_READY',
      'OMEGA_COUNTRY_FACTORY_STARTING_BASELINE_INITIALIZED',
      'OMEGA_COUNTRY_STARTING_FACTORY_ASSETS_REGISTERED'
    ]);
    const countryRosterInvalidationEvents = new Set(['OMEGA_READY','OMEGA_GAME_SESSION_STARTED']);
    events.forEach(function (name) {
      const handler = function () {
        if (countryRosterInvalidationEvents.has(name)) countryListCache = null;
        if (warmupInvalidationEvents.has(name)) {
          resourceDataWarmupAttempted = false; scheduleVisiblePanelRefresh();
          return;
        }
        // Turn, inventory and settlement events update the visible panel only.
        // They do not invalidate immutable catalog or country-roster readiness.
        scheduleVisiblePanelRefresh();
      };
      try {
        g.addEventListener(name, handler);
        resourceDataRefreshHandlers.push({ name:name, handler:handler });
      } catch (_) {}
    });
  }
  function unbindResourceDataRefreshEvents() {
    resourceDataRefreshHandlers.forEach(function (row) {
      try { if (g.removeEventListener) g.removeEventListener(row.name, row.handler); } catch (_) {}
    });
    resourceDataRefreshHandlers = [];
    resourceDataRefreshBound = false;
  }
  function render(country, panel, modalOverride) {
    const modal = modalOverride || ensureModal();
    if (!modal) return;
    countryId = activeCountry(country || countryId);
    activePanel = panelId(panel || activePanel);
    const options = countryList().map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === countryId ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    const navOptions = PANELS.map(function (p) {
      return '<option value="' + p.id + '"' + (p.id === activePanel ? ' selected' : '') + '>' +
        p.num + ' · ' + esc(p.title) + '</option>';
    }).join('');
    modal.innerHTML = '<style>' + css() + '</style><div class="omega-rescc-shell" role="dialog" aria-modal="true" aria-label="Resource Command Center">' +
      '<div class="omega-rescc-top"><div class="omega-rescc-heading"><h2>Resource Command Center</h2>' +
      '<div class="omega-rescc-headtools"><select id="omega-rescc-country" aria-label="Country scope">' + options + '</select>' +
      '<button type="button" class="omega-rescc-button" data-action="refresh-panel">Refresh</button>' +
      '<button type="button" class="omega-rescc-button" data-action="close">Close</button></div></div>' +
      '<div class="omega-rescc-headtools"><input id="omega-rescc-search" class="omega-rescc-input omega-rescc-search" type="search" placeholder="Search this section…" aria-label="Search current section"></div>' +
      '<nav class="omega-rescc-nav" aria-label="Resource section selector"><label class="omega-rescc-panel-label" for="omega-rescc-panel-select">Section</label><select id="omega-rescc-panel-select" aria-label="Resource section">' + navOptions + '</select></nav></div>' +
      (lastOutcome ? '<div id="omega-rescc-status" class="omega-rescc-status" role="status">' + esc(lastOutcome) + '</div>' : '') +
      '<main id="omega-rescc-content" class="omega-rescc-content"><h3 class="omega-rescc-section-title">' + esc(viewTitle(activePanel)) + '</h3>' +
      panelContent(activePanel, countryId) + '</main></div>';
    modal.style.display = 'flex';
    ensureVisiblePanelMinuteRefresh();
    bindResourceDataRefreshEvents();
    ensureResourceDataReady(false);
  }
  function openPanel(panel) { lastOutcome = ''; render(countryId, panel); }
  function close() {
    const modal = g.document && g.document.getElementById('gsrsk-intelligence-modal');
    if (modal) modal.style.display = 'none';
    unbindResourceDataRefreshEvents();
    if (visibleRefreshTimer !== null && typeof g.clearTimeout === 'function') g.clearTimeout(visibleRefreshTimer);
    visibleRefreshTimer = null;
  }
  function resultMessage(label, result) {
    const outer = result || {};
    const inner = outer.result && typeof outer.result === 'object' ? outer.result : outer;
    const status = String(inner.status || outer.status || (inner.accepted === false ? 'REJECTED' : 'RECORDED')).toUpperCase();
    const acceptedFalse = outer.status === 'APPLIED' && inner.accepted === false;
    const fail = acceptedFalse || ['FAILED', 'UNAVAILABLE', 'REJECTED', 'BLOCKED', 'ERROR'].indexOf(status) >= 0;
    const request = inner.request || inner.shipment || inner.project || inner.result || {};
    const reason = inner.reason || outer.reason || inner.blockReason || '';
    const id = request.requestId || request.shipmentId || request.projectId || inner.requestId || '';
    return label + ' · ' + (fail ? 'NOT COMPLETED' : 'Runtime response received') + ' · Status: ' + status +
      (id ? ' · ID: ' + id : '') + (reason ? ' · Reason: ' + reason : '');
  }
  function setOutcome(label, result) {
    lastOutcome = resultMessage(label, result);
    render(countryId, activePanel);
  }
  function uniqueRequestId(prefix, resourceId) {
    return prefix + '-' + activeCountry() + '-' + String(resourceId || 'ACTION').replace(/[^a-zA-Z0-9_-]/g, '_') + '-' + Date.now();
  }
  function dispatchResourceCommand(action, c, rid) {
    const defs = {
      survey: ['resource', 'OMEGA_RESOURCE_UI_SURVEY_REQUEST'],
      expansion: ['economy', 'OMEGA_RESOURCE_UI_FACTORY_CAPACITY_EXPANSION_REQUEST'],
      reserve: ['resource', 'OMEGA_RESOURCE_UI_RESERVE_BUFFER_REQUEST']
    };
    const def = defs[action];
    if (!def) return { status: 'FAILED', reason: 'UNSUPPORTED_RESOURCE_ACTION' };
    const adapter = g.OmegaResourceAuthoritativeAdapter;
    if (adapter && typeof adapter.install === 'function') adapter.install();
    const mesh = g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability;
    if (!mesh || typeof mesh.dispatchCommand !== 'function') return { status: 'UNAVAILABLE', reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    const prefix = action === 'survey' ? 'UI-SURVEY' : action === 'expansion' ? 'UI-CAPACITY' : 'UI-SPR';
    const id = uniqueRequestId(prefix, rid);
    return mesh.dispatchCommand(def[0], def[1], activeCountry(c), {
      resourceId: rid,
      requestId: id,
      correlationId: id,
      source: 'OMEGA_RESOURCE_COMMAND_CENTER_UI'
    }, { commandType: def[1], correlationId: id });
  }
  async function performAction(action, button) {
    const c = activeCountry();
    const d = button.dataset || {};
    let result;
    try {
      if (action === 'close') { close(); return; }
      if (action === 'refresh-panel') { resourceDataWarmupAttempted = false; render(c, activePanel); ensureResourceDataReady(true); return; }
      if (action === 'authorize-player-supply-lifeline') {
        const runtime = g.OmegaResourceNationalDemandRuntime || g.Omega && g.Omega.ResourceNationalDemandRuntime;
        if (!runtime || typeof runtime.authorizePlayerSupplyLifeline !== 'function')
          result = { status: 'UNAVAILABLE', reason: 'RESOURCE_NATIONAL_DEMAND_RUNTIME_UNAVAILABLE' };
        else result = runtime.authorizePlayerSupplyLifeline(c);
        setOutcome('100-day automatic supply policy', result);
        render(c, activePanel);
        return;
      }
      if (action === 'start-exploration' || action === 'approve-exploration-investment' || action === 'commission-exploration-site') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy) result = { status: 'UNAVAILABLE', reason: 'STRATEGIC_RESOURCE_POLICY_RUNTIME_UNAVAILABLE' };
        else if (action === 'start-exploration' && typeof policy.startExploration === 'function')
          result = policy.startExploration(c, { siteId: d['site-id'], projectId: uniqueRequestId('EXPLORE', d['site-id']) });
        else if (action === 'approve-exploration-investment' && typeof policy.approveInvestment === 'function')
          result = policy.approveInvestment(c, { projectId: d['project-id'] });
        else if (action === 'commission-exploration-site' && typeof policy.commissionSite === 'function')
          result = policy.commissionSite(c, { projectId: d['project-id'], siteId: d['site-id'] });
        else result = { status: 'UNAVAILABLE', reason: 'EXPLORATION_ACTION_API_UNAVAILABLE' };
        setOutcome('Exploration lifecycle action', result);
        render(c, activePanel);
        return;
      }
      if (action === 'power-project') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.startPowerProject !== 'function') result = { status: 'UNAVAILABLE', reason: 'POWER_PROJECT_RUNTIME_UNAVAILABLE' };
        else result = policy.startPowerProject(c, { projectId: uniqueRequestId('POWER', d['project-type'] || 'NUCLEAR_BASELOAD'), projectType: d['project-type'] || 'NUCLEAR_BASELOAD' });
        setOutcome('Nuclear baseload project', result);
        return;
      }
      if (action === 'survey' || action === 'expansion' || action === 'reserve') {
        result = dispatchResourceCommand(action, c, d.resourceId);
        setOutcome(action + ' request for ' + (d.resourceId || 'resource'), result);
        return;
      }
      if (action === 'focus-map') {
        const map = g.Game && g.Game.Map;
        if (map && typeof map.activateResourceMode === 'function') {
          map.activateResourceMode([d.resourceId]);
          setOutcome('Map focus', { status: 'APPLIED', result: { accepted: true, resourceId: d.resourceId } });
        } else if (map && typeof map.applyResourceMapFilter === 'function') {
          map.applyResourceMapFilter(d.resourceId);
          setOutcome('Map filter', { status: 'APPLIED', result: { accepted: true, resourceId: d.resourceId } });
        } else setOutcome('Map focus', { status: 'UNAVAILABLE', reason: 'RESOURCE_MAP_FILTER_API_UNAVAILABLE' });
        return;
      }
      if (action === 'fly-deposit') {
        const lat = Number(d.lat), lng = Number(d.lng);
        const map = g.Game && g.Game.Map;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !map) {
          setOutcome('Deposit map focus', { status: 'UNAVAILABLE', reason: 'VALID_COORDINATES_OR_MAP_REQUIRED' });
          return;
        }
        const leaf = map.map || map.leafletMap || map.instance;
        if (leaf && typeof leaf.flyTo === 'function') { leaf.flyTo([lat, lng], 6); result = { status: 'APPLIED' }; }
        else if (typeof map.flyTo === 'function') { map.flyTo([lat, lng], 6); result = { status: 'APPLIED' }; }
        else { setOutcome('Deposit map focus', { status: 'UNAVAILABLE', reason: 'MAP_FLYTO_API_UNAVAILABLE' }); return; }
        setOutcome('Deposit map focus for ' + (d.depositName || 'deposit'), result);
        return;
      }
      if (action === 'extract-site') {
        const net = g.Omega && g.Omega.ResourceIndustrialNetwork;
        if (!net || typeof net.executeSitePipeline !== 'function') result = { status: 'UNAVAILABLE', reason: 'SITE_PIPELINE_API_UNAVAILABLE' };
        else result = await net.executeSitePipeline({ countryId: c, siteId: d.siteId, resourceId: d.resourceId, quantity: Number(d.quantity) || 1 });
        setOutcome('Site pipeline ' + (d.siteId || ''), result);
        return;
      }
      if (action === 'process-factory') {
        const net = g.Omega && g.Omega.ResourceIndustrialNetwork;
        if (!net || typeof net.startFactoryProductionCycle !== 'function') result = { status: 'UNAVAILABLE', reason: 'FACTORY_CYCLE_API_UNAVAILABLE' };
        else result = net.startFactoryProductionCycle({ countryId: c, factoryId: d.factoryId, resourceId: d.resourceId, quantity: Number(d.quantity) || undefined });
        setOutcome('Factory cycle ' + (d.factoryId || ''), result);
        return;
      }
      if (action === 'plan-shipment') {
        const runtime = g.Omega && g.Omega.ResourceLogisticsRuntime;
        const ids = String(d.factoryIds || '').split(',').filter(Boolean);
        if (!runtime || typeof runtime.planFromFactoryInput !== 'function') result = { status: 'UNAVAILABLE', reason: 'LOGISTICS_PLAN_API_UNAVAILABLE' };
        else if (!ids.length) result = { status: 'BLOCKED', reason: 'NO_COMPATIBLE_FACTORY' };
        else result = runtime.planFromFactoryInput({
          countryId: c, warehouseId: d.warehouseId, batchId: d.batchId, resourceId: d.resourceId,
          quantity: Number(d.quantity) || 0, unit: d.unit || null, candidateFactoryIds: ids,
          sourceAuthority: 'OBSERVED_RESOURCE_BATCH'
        });
        setOutcome('Logistics plan for ' + (d.batchId || ''), result);
        return;
      }
      if (action === 'industry-tech') {
        const net = g.Omega && g.Omega.ResourceIndustrialNetwork;
        if (!net || typeof net.startTechnologyProject !== 'function') result = { status: 'UNAVAILABLE', reason: 'INDUSTRIAL_TECHNOLOGY_API_UNAVAILABLE' };
        else result = net.startTechnologyProject({ countryId: c, technologyId: d.technologyId, mode: d.mode || 'RESEARCH' });
        setOutcome('Technology project ' + (d.technologyId || ''), result);
        return;
      }
      if (action === 'refresh-market') {
        const market = g.OmegaGlobalMarket || g.Omega && g.Omega.GlobalMarket;
        if (!market || typeof market.rebuild !== 'function') result = { status: 'UNAVAILABLE', reason: 'GLOBAL_MARKET_REBUILD_API_UNAVAILABLE' };
        else result = { status: 'APPLIED', result: { accepted: true, resourceCount: Object.keys(market.rebuild() || {}).length } };
        setOutcome('Market snapshot rebuild', result);
        return;
      }
      setOutcome(action, { status: 'FAILED', reason: 'UNHANDLED_UI_ACTION' });
    } catch (error) {
      setOutcome(action, { status: 'FAILED', reason: String(error && error.message || error) });
    }
  }
  async function submitForm(form) {
    const data = new FormData(form);
    const kind = form.getAttribute('data-form');
    const c = activeCountry();
    let result;
    try {
      if (kind === 'logistics-fleet-site') {
        const targetSiteId = String(data.get('siteId') || '').trim();
        const warehouseId='WH-'+activeCountry(c)+'-RAW';
        if (targetSiteId!==warehouseId&&!siteRows(c).some(site => String(site.siteId) === targetSiteId)) {
          setOutcome('Transport fleet endpoint selection', { status: 'BLOCKED', reason: 'SITE_OR_WAREHOUSE_NOT_FOUND_IN_SELECTED_COUNTRY' });
          return;
        }
        selectedFleetSiteId = targetSiteId;
        lastOutcome = '';
        render(c, 'logistics');
        return;
      }
      if (kind === 'logistics-fleet-count') {
        const runtime = g.Omega && g.Omega.ResourceIndustrialNetwork;
        const profile = {};
        ['payloadTonnes','speedKmh','loadHours','unloadHours'].forEach(key => {
          const raw = data.get(key);
          if (raw !== null && String(raw).trim() !== '') profile[key] = Number(raw);
        });
        const fleetSiteId = String(data.get('siteId') || '');
        if (!runtime || typeof runtime.setTransportFleet !== 'function') result = { status: 'UNAVAILABLE', reason: 'TRANSPORT_FLEET_API_UNAVAILABLE' };
        else result = runtime.setTransportFleet({
          countryId: c, siteId: fleetSiteId, transportType: String(data.get('transportType') || ''),
          count: Number(data.get('count')), profile
        });
        delete fleetPreviewCache[c + '|' + fleetSiteId];
        delete fleetPreviewPending[c + '|' + fleetSiteId];
        setOutcome('Transport fleet ' + String(data.get('transportType') || ''), result);
        return;
      }
      if (kind === 'metrology') {
        const converted = convertUnits(data.get('value'), data.get('fromUnit'), data.get('toUnit'));
        if (converted.status !== 'APPLIED') {
          setOutcome('Metrology conversion', converted);
          return;
        }
        lastOutcome = 'Metrology conversion · ' + Number(converted.value).toLocaleString(undefined, { maximumFractionDigits: 10 }) +
          ' ' + converted.label + ' · Dimension: ' + converted.dimension + ' · ' + converted.source;
        render(countryId, activePanel);
        return;
      }
      if (kind === 'carbon-quota') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.setCarbonQuota !== 'function') result = { status: 'UNAVAILABLE', reason: 'CARBON_QUOTA_RUNTIME_UNAVAILABLE' };
        else result = policy.setCarbonQuota(c, {
          quotaId: uniqueRequestId('CARBON-QUOTA', 'tonnes-co2e'),
          allowanceTonnesCo2e: Number(data.get('allowanceTonnesCo2e')), periodTurns: Number(data.get('periodTurns'))
        });
        setOutcome('Carbon quota', result); return;
      }
      if (kind === 'carbon-emission') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.recordCarbonEmission !== 'function') result = { status: 'UNAVAILABLE', reason: 'CARBON_EMISSION_RUNTIME_UNAVAILABLE' };
        else result = policy.recordCarbonEmission(c, {
          transactionId: uniqueRequestId('CO2E', data.get('source')), quantity: Number(data.get('quantityTonnesCo2e')),
          unit: 'TONNES_CO2E', source: String(data.get('source') || 'USER_ENTERED_SCENARIO'),
          provenance: 'USER_ENTERED_SCENARIO_VALUE'
        });
        setOutcome('User-entered CO₂e scenario record', result); return;
      }
      if (kind === 'remediation') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.remediateSite !== 'function') result = { status: 'UNAVAILABLE', reason: 'REMEDIATION_RUNTIME_UNAVAILABLE' };
        else result = policy.remediateSite(c, { siteId: data.get('siteId'), amount: Number(data.get('amount')), transactionId: uniqueRequestId('REMEDIATION', data.get('siteId')) });
        setOutcome('Environmental remediation', result); return;
      }
      if (kind === 'swf-capitalise') {
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.capitalizeSovereignWealthFund !== 'function') result = { status: 'UNAVAILABLE', reason: 'SWF_CAPITALIZATION_RUNTIME_UNAVAILABLE' };
        else result = policy.capitalizeSovereignWealthFund(c, {
          transactionId: uniqueRequestId('SWF-CAPITAL', data.get('amount')), amount: Number(data.get('amount'))
        });
        setOutcome('Sovereign wealth fund capitalization', result);
        return;
      }
      if (kind === 'bilateral-market-sync') {
        const bilateral = g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1;
        result = bilateral && typeof bilateral.syncMarket === 'function'
          ? bilateral.syncMarket(c, data.get('targetCountryId'))
          : { status: 'UNAVAILABLE', reason: 'BILATERAL_MARKET_INTELLIGENCE_RUNTIME_UNAVAILABLE' };
        setOutcome('Bilateral market intelligence synchronization', result);
        render(c, 'trade');
        return;
      }
      if (kind === 'bilateral-proposal') {
        const bilateral = g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1;
        result = bilateral && typeof bilateral.createProposal === 'function'
          ? bilateral.createProposal(c, {
              targetCountryId: data.get('targetCountryId'), direction: data.get('direction'),
              resourceId: data.get('resourceId'), quantityPerDelivery: Number(data.get('quantityPerDelivery')),
              unitPrice: Number(data.get('unitPrice')), priceModel: data.get('priceModel'),
              marketAdjustmentPct: Number(data.get('marketAdjustmentPct')), durationMonths: Number(data.get('durationMonths')),
              intervalDays: Number(data.get('intervalDays')), quantityTolerancePct: Number(data.get('quantityTolerancePct')),
              terminationPenaltyPct: Number(data.get('terminationPenaltyPct')), relationshipPenaltyPoints: Number(data.get('relationshipPenaltyPoints'))
            })
          : { status: 'UNAVAILABLE', reason: 'BILATERAL_AGREEMENT_RUNTIME_UNAVAILABLE' };
        setOutcome('Bilateral trade proposal', result);
        render(c, 'trade');
        return;
      }
      if (kind === 'trade-request') {
        const trade = g.OmegaGlobalTrade || g.Omega && g.Omega.GlobalTrade;
        if (!trade || typeof trade.createRequest !== 'function') result = { status: 'UNAVAILABLE', reason: 'TRADE_REQUEST_CREATION_API_UNAVAILABLE' };
        else result = trade.createRequest(c, {
          requestId: uniqueRequestId('TRADE-UI', data.get('resourceId')),
          targetCountryId: data.get('targetCountryId'), resourceId: data.get('resourceId'),
          quantity: Number(data.get('quantity')), unitPrice: Number(data.get('unitPrice')),
          source: 'OMEGA_RESOURCE_COMMAND_CENTER_UI'
        });
        setOutcome('Bilateral supply request', result);
        return;
      }
      if (kind === 'factory-input-stock-target') {
        const runtime = g.OmegaResourceStartupBaseline || g.Omega && g.Omega.ResourceStartupBaseline;
        if (!runtime || typeof runtime.setFactoryInputCoverageDays !== 'function') {
          result = { status: 'UNAVAILABLE', reason: 'FACTORY_INPUT_STOCK_TARGET_API_UNAVAILABLE' };
        } else {
          result = await runtime.setFactoryInputCoverageDays(c, data.get('targetCoverageDays'));
        }
        setOutcome('Factory input current-stock target', result);
        return;
      }
      if (kind === 'factory-utility-project') {
        const net = g.Omega && g.Omega.ResourceIndustrialNetwork;
        if (!net || typeof net.startInfrastructureProject !== 'function') result = { status: 'UNAVAILABLE', reason: 'INDUSTRIAL_INFRASTRUCTURE_API_UNAVAILABLE' };
        else result = net.startInfrastructureProject({
          requestId: uniqueRequestId('FACTORY-UTILITY', data.get('infrastructureType')),
          countryId: c, infrastructureType: data.get('infrastructureType'),
          capacityPerDay: Number(data.get('capacityPerDay')), buildDays: Number(data.get('buildDays'))
        });
        setOutcome('Industrial utility infrastructure project', result);
        return;
      }
      if (kind === 'factory-project') {
        const net = g.Omega && g.Omega.ResourceIndustrialNetwork;
        if (!net || typeof net.startFactoryProject !== 'function') result = { status: 'UNAVAILABLE', reason: 'FACTORY_PROJECT_API_UNAVAILABLE' };
        else result = net.startFactoryProject({
          requestId: data.get('requestId') || uniqueRequestId('FACTORY-PROJECT', data.get('factoryType') || data.get('resourceId')),
          countryId: c, factoryType: data.get('factoryType') || undefined,
          recipeId: data.get('recipeId') || undefined,
          resourceId: data.get('resourceId') || undefined,
          cost: Number(data.get('cost')), capacityPerDay: Number(data.get('capacityPerDay')),
          buildDays: Number(data.get('buildDays')), buildMonths: Number(data.get('buildMonths'))
        });
        setOutcome('Factory construction project', result);
        return;
      }
      if (kind === 'cascade') {
        const hardening = g.OmegaResourceSystemHardening || g.Omega && g.Omega.ResourceSystemHardening;
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        const hypothetical = hardening && typeof hardening.logisticsConstraints === 'function'
          ? hardening.logisticsConstraints({
            terrainMultiplier: Number(data.get('terrainMultiplier')),
            infrastructureMultiplier: Number(data.get('infrastructureMultiplier')),
            atWar: data.get('atWar') === 'true',
            sanctioned: data.get('sanctioned') === 'true',
            borderOpen: data.get('borderOpen') === 'true',
            blockaded: data.get('blockaded') === 'true'
          }) : { status: 'UNAVAILABLE', reason: 'LOGISTICS_CONSTRAINT_API_UNAVAILABLE' };
        const target = String(data.get('targetCountryId') || '').trim().toUpperCase();
        const scope = { resourceId: String(data.get('resourceId') || '').trim(), transportMode: String(data.get('transportMode') || 'ship'),
          routeId: String(data.get('routeId') || '').trim() || null, factoryId: String(data.get('factoryId') || '').trim() || null };
        const routeChecks = [];
        if (policy && typeof policy.isRouteBlocked === 'function') {
          routeChecks.push({ countryId: c, ...policy.isRouteBlocked(c, scope) });
          if (target && target !== c) routeChecks.push({ countryId: target, ...policy.isRouteBlocked(target, scope) });
        }
        lastCascade = { hypotheticalConstraints: hypothetical,
          authoritativeRoutePolicy: { checked: routeChecks.length > 0, scope, status: routeChecks.some(x => x.blocked) ? 'BLOCKED' : (routeChecks.length ? 'NO_ACTIVE_BLOCKADE_FOUND' : 'UNAVAILABLE'),
            checks: routeChecks, mutatesGameplay: false } };
        result = { status: routeChecks.length || hypothetical.status !== 'UNAVAILABLE' ? 'APPLIED' : 'UNAVAILABLE',
          result: { accepted: routeChecks.length > 0 || hypothetical.status !== 'UNAVAILABLE', simulation: 'NON_MUTATING_SCENARIO', constraints: lastCascade } };
        setOutcome('Transport constraint and active policy screening', result);
        return;
      }
      if (kind === 'cognitive') {
        const vals = [];
        for (let i = 1; i <= 12; i++) vals.push(String(data.get('q' + i) || '').toLowerCase());
        const operation = String(data.get('operation') || '').toUpperCase();
        const projectType = operation === 'POWER_PROJECT' ? 'NUCLEAR_BASELOAD' : null;
        const requestedAmountText = String(data.get('requestedAmount') || '').trim();
        const requestedAmount = requestedAmountText === '' ? null : Number(requestedAmountText);
        if (vals.some(function (x) { return ['proceed', 'review', 'block'].indexOf(x) < 0; })) {
          setOutcome('Server AI decision', { status: 'BLOCKED', reason: 'ALL_12_QUESTIONS_REQUIRE_ANSWERS' });
          return;
        }
        if (['POWER_PROJECT', 'SWF_CAPITALIZATION'].indexOf(operation) < 0 ||
            (operation === 'SWF_CAPITALIZATION' && (!Number.isFinite(requestedAmount) || requestedAmount <= 0)) ||
            (operation === 'POWER_PROJECT' && requestedAmount !== null)) {
          setOutcome('Server AI decision', { status: 'BLOCKED', reason: 'DECISION_OPERATION_OR_AMOUNT_INVALID' });
          return;
        }
        const policy = g.OmegaResourceStrategicPolicyRuntime || g.Omega && g.Omega.ResourceStrategicPolicyRuntime;
        if (!policy || typeof policy.evaluateCognitiveGate !== 'function') {
          setOutcome('Server AI decision', { status: 'UNAVAILABLE', reason: 'COGNITIVE_CHECKLIST_RUNTIME_UNAVAILABLE' });
          return;
        }
        if (typeof g.fetch !== 'function') {
          setOutcome('Server AI decision', { status: 'UNAVAILABLE', reason: 'SERVER_AI_FETCH_UNAVAILABLE' });
          return;
        }
        const decisionId = uniqueRequestId('COGNITIVE-AI', 'screen');
        const reviewedGameState = aiCountrySnapshot(c);
        const reviewedGameStateJson = JSON.stringify(reviewedGameState);
        let response, body;
        try {
          response = await g.fetch('/api/resource-decision/ai-evaluate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ countryId: c, decisionId, operation, projectType, requestedAmount, answers: vals, gameState: reviewedGameState })
          });
          body = await response.json();
        } catch (error) {
          setOutcome('Server AI decision', { status: 'UNAVAILABLE', reason: 'SERVER_AI_REQUEST_FAILED', detail: String(error && error.message || error) });
          return;
        }
        const liveState = state() || {};
        const liveTurn = liveState.simulation && liveState.simulation.turn != null
          ? Number(liveState.simulation.turn)
          : (liveState.turn != null ? Number(liveState.turn) : (liveState.simulationTurn != null ? Number(liveState.simulationTurn) : null));
        const assessedTurn = body && body.context && body.context.simulationTurn != null ? Number(body.context.simulationTurn) : null;
        const amountMatches = body && body.context &&
          ((requestedAmount === null && body.context.requestedAmount == null) || Number(body.context.requestedAmount) === requestedAmount);
        const projectTypeMatches = body && body.context &&
          ((projectType === null && body.context.projectType == null) || body.context.projectType === projectType);
        const responseMatchesRequest = body && body.decisionId === decisionId && body.context &&
          body.context.countryId === c && body.context.operation === operation && projectTypeMatches &&
          body.assessment && body.assessment.operation === operation &&
          ((projectType === null && body.assessment.projectType == null) || body.assessment.projectType === projectType) &&
          amountMatches &&
          ((requestedAmount === null && body.assessment.requestedAmount == null) || Number(body.assessment.requestedAmount) === requestedAmount);
        const liveSnapshotMatches = JSON.stringify(aiCountrySnapshot(c)) === reviewedGameStateJson;
        const contextStillCurrent = assessedTurn !== null && liveTurn !== null &&
          assessedTurn === liveTurn && liveSnapshotMatches;
        if (!response.ok || !body || body.ok !== true || body.status !== 'COMPLETED' ||
            !responseMatchesRequest || !contextStillCurrent ||
            !body.assessment || body.assessment.aiGenerated !== true ||
            body.assessment.authority !== 'OMEGA_SERVER_RESOURCE_DECISION_AI') {
          setOutcome('Server AI decision', {
            status: 'UNAVAILABLE',
            reason: !responseMatchesRequest ? 'AI_RESPONSE_CONTEXT_OR_CORRELATION_MISMATCH' :
              (!contextStillCurrent ? 'SIMULATION_STATE_CHANGED_DURING_AI_REVIEW' :
                (body && body.error || body && body.message || 'SERVER_AI_VERDICT_UNAVAILABLE')),
            httpStatus: response.status,
            verdictRecorded: false
          });
          return;
        }
        result = policy.evaluateCognitiveGate(c, {
          decisionId,
          operation,
          projectType,
          requestedAmount,
          answers: vals,
          aiAssessment: body.assessment
        });
        setOutcome('Server AI decision', result);
        render(c, activePanel);
        return;
      }
      setOutcome('Form submit', { status: 'FAILED', reason: 'UNHANDLED_FORM' });
    } catch (error) {
      setOutcome(kind, { status: 'FAILED', reason: String(error && error.message || error) });
    }
  }
  function install() {
    bindResourceDataRefreshEvents();
    const e = engine();
    if (!e || e.__omegaResourceCommandCenterUIPatched === VERSION) return false;
    e.__omegaResourceCommandCenterUIPatched = VERSION;
    e.openModal = function (country, panel) { render(country, panel || 'matrix'); };
    e.renderModalContent = function (modal, country, panel) { render(country, panel || 'matrix', modal); };
    e.closeModal = close;
    const cabinet = g.OmegaCabinetUI;
    if (cabinet) {
      if (typeof cabinet.getResource16CardsHtml === 'function' && !cabinet.__omegaResccCardPatch) {
        const oldCards = cabinet.getResource16CardsHtml;
        cabinet.getResource16CardsHtml = function () {
          let html = oldCards.call(this);
          const routeCountry = activeCountry(this.activeCountry || countryId);
          const panelByPoint = {
            '01': 'matrix', '02': 'ontology', '03': 'reserves', '04': 'deposits',
            '05': 'extraction', '06': 'processing', '07': 'inventory', '08': 'logistics',
            '09': 'industrial', '10': 'trade', '11': 'value', '12': 'cascade',
            '13': 'cognitive', '14': 'power', '15': 'environment'
          };
          html = html.replace(/<div class="dept-card" style=[\s\S]*?(?=<div class="dept-card" style=|$)/g, function (block) {
            const point = block.match(/<span>(\d{2})\.\s/);
            if (!point || !panelByPoint[point[1]]) return block;
            const panel = panelByPoint[point[1]];
            return block.replace(/onclick="[^"]*"/, 'onclick="window.ResourceMinistryEngine.openModal(\'' + routeCountry + '\', \'' + panel + '\');"');
          });
          html = html.replace('18 Commodity Ontology Matrix', 'Commodity Ontology Matrix')
            .replace('593 geocoded global mining concessions, ore purities, and spatial reserve clusters.', 'Authoritative global deposit registry; missing values remain unavailable.')
            .replace('Upgrade Extraction & RRR ($800M)', 'Open Extraction & Depletion Console')
            .replace('Commission Smelter Complex ($1.2B)', 'Open Processing & Factory Console')
            .replace('Drawdown / Expand SPR Silos', 'Inspect Inventory / Request SPR Transfer')
            .replace('Negotiate Supply Agreements', 'Create Bilateral Supply Request')
            .replace('Capitalize National SWF', 'Open Treasury & SWF Console')
            .replace('Build 2.4GW Nuclear Baseload ($2.0B)', 'Open Power Systems Console')
            .replace('Deploy Green Infrastructure ($600M)', 'Open Environmental Controls')
            .replace('Power Grid & 2.4GW Baseload Mix', 'Power Systems & Energy Projects')
            .replace('2,400MW nuclear baseload, combined-cycle gas peakers, offshore wind, and black-start capability.', 'A simulated 2.4 GW project uses native treasury units, turn-based construction, available uranium inventory and carbon-quota checks. Output is scenario-derived, not observed plant data.')
            .replace('Cognitive Situation & 12-Question Gate', 'Cognitive Review & 12-Question Gate')
            .replace('Red-Team counterfactual critics, 10-dimensional health evaluations, and AI briefing generation.', 'The selected nuclear or SWF action is assessed by the server-side Gemini endpoint against a bounded country-state snapshot. Only a valid, scope-matched, current assessment can be persisted for a one-time approval. Missing AI configuration or a failed/stale response blocks approval.')
            .replace('Run AI Cognitive Decision Gate', 'Open 12-Question Decision Review')
            .replace('Tailings reprocessing, emissions cap-and-trade, industrial water recycling, and green transition.', 'Inspect tonnes-CO2e quota enforcement, emission provenance, by-product records and treasury-backed site-index remediation. Emission factors are simulated assumptions, not measured data.')
            .replace('Canonical conversion factors for MMBTU, BBL, Metric Tons and Murmur64 checksum validation.', 'Canonical mass, volume and energy conversion with physical-dimension checks.')
            .replace('Verified proven reserves, daily extraction mutation rates, and sovereign resource balance sheets.', 'Observed or explicitly simulated reserve balances, extraction records, and source-authority labels.')
            .replace('Block caving, open-cast stripping, and Reserve Replacement Ratio (RRR) optimization.', 'Site-specific extraction eligibility, reserve depletion, and survey/request status from the installed runtime.')
            .replace('Continuous clearing, order book matching, Brent/WTI arbitrage, and derivative hedging.', 'Observed order-book matching, reference-only quotes, and clearing history; no derivatives engine is assumed.')
            .replace('Long-term bilateral offtake agreements, Letters of Credit, import/export tariffs, and sanctions.', 'Bilateral import requests, counterparty review, observed relations and sanctions, and settlement ledger.')
            .replace('Resource rent capture, Sovereign Wealth Fund capitalization, and Dutch Disease mitigation.', 'Inspect native treasury balances and the ledger-backed sovereign-fund contribution history. No unsupported USD conversion is assumed.')
            .replace('Non-linear supply shock propagation, chokepoint blockades, and contingency war-gaming.', 'Non-mutating transport-constraint multipliers and current shipment exposure; no unverified consequence is applied.')
            .replace('Open Commodity Trading Desk', 'Inspect Commodity Market & Price Discovery')
            .replace('Open Power Systems Console', 'Inspect Energy Assets & Research Projects')
            .replace('Open Environmental Controls', 'Open Environmental & Carbon Controls')
            .replace('Cognitive Review & 12-Question Gate', 'Cognitive Risk-Screening Checklist')
            .replace('Open 12-Question Decision Review', 'Open 12-Question Screening Checklist')
            .replace('Carbon Quotas & Circular Remediation', 'Environmental Records & Circular Industry');
          return html;
        };
        cabinet.__omegaResccCardPatch = true;
      }
      cabinet.executeResource16Point = function (pointKey, directiveType) {
        const routes = { p01: 'matrix', p02: 'ontology', p03: 'reserves', p04: 'deposits', p05: 'extraction', p06: 'processing', p07: 'inventory', p08: 'logistics', p09: 'industrial', p10: 'trade', p11: 'value', p12: 'cascade', p13: 'cognitive', p14: 'power', p15: 'environment' };
        const route = routes[String(pointKey || '').toLowerCase()];
        if (route) { render(activeCountry(), route); return { status: 'OPENED_PANEL', panel: route }; }
        if (typeof cabinet.executeResourceDirective === 'function') {
          const result = cabinet.executeResourceDirective(directiveType);
          const outer = result || { status: 'UNAVAILABLE', reason: 'DIRECTIVE_RETURNED_NO_RESULT' };
          if (g.OmegaCognitiveOS && typeof g.OmegaCognitiveOS.learnFromExecution === 'function') {
            const inner = outer.result || outer;
            const accepted = outer.status === 'APPLIED' && inner.accepted !== false;
            if (accepted) g.OmegaCognitiveOS.learnFromExecution({ success: true, result: inner, notes: 'Resource action result was confirmed by its runtime.' }, pointKey);
          }
          return outer;
        }
        return { status: 'UNAVAILABLE', reason: 'RESOURCE_DIRECTIVE_RUNTIME_UNAVAILABLE' };
      };
      cabinet.executeResourceDirective = function (directiveType, resourceId) {
        const eNow = engine();
        if (!eNow || typeof eNow.executeDirective !== 'function') return { status: 'UNAVAILABLE', reason: 'RESOURCE_DIRECTIVE_RUNTIME_UNAVAILABLE' };
        const result = eNow.executeDirective(directiveType, resourceId);
        const outer = result || { status: 'UNAVAILABLE', reason: 'DIRECTIVE_RETURNED_NO_RESULT' };
        if (outer.status === 'FAILED' || outer.status === 'UNAVAILABLE' || outer.status === 'REJECTED') {
          if (g.showOmegaNotification) g.showOmegaNotification('RESOURCE ACTION NOT COMPLETED', String(outer.reason || outer.status), 'warning');
        }
        return outer;
      };
      cabinet.initLiveResourceGraph = function () {
        const canvas = g.document && g.document.getElementById('resource-live-canvas');
        if (!canvas || !canvas.getContext) return;
        if (g._resourceChartTimer) { g.clearInterval(g._resourceChartTimer); g._resourceChartTimer = null; }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width || 800;
        canvas.height = rect.height || 160;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#a5f3fc';
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText('AUTHORITATIVE TIME-SERIES NOT AVAILABLE', 16, 30);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '12px sans-serif';
        ctx.fillText('No synthetic random telemetry is shown. Use the resource panels for current observed/runtime values.', 16, 54);
      };
    }
    return true;
  }
  const API = Object.freeze({
    VERSION,
    install,
    renderMarketDashboard,
    openPanel: function (panel) { render(countryId, panel); },
    open: function (country, panel) { render(country, panel); },
    close,
    convertUnits,
    getState: function () { return { countryId: countryId, panel: activePanel, lastOutcome: lastOutcome }; }
  });
  g.Omega = g.Omega || {};
  g.Omega.ResourceCommandCenterUI = API;
  g.OmegaResourceCommandCenterUI = API;
  try { install(); } catch (e) { g.OmegaResourceCommandCenterUIError = String(e && e.message || e); }
})(typeof window !== 'undefined' ? window : globalThis);
