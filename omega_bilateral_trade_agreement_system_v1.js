/* OMEGA BILATERAL TRADE AGREEMENT SYSTEM v1.0.0
 * Separate negotiated-trade channel beside Open Market.
 * Uses existing country state, ministry transactions, Global Market,
 * Global Trade, Foreign Affairs/Treaty and bounded country scheduler.
 * Unknown evidence remains unknown; no resource identity or market fact is invented.
 */
(function (g) {
  'use strict';

  var VERSION = '1.0.0';
  if (g.OmegaBilateralTradeAgreementV1 && g.OmegaBilateralTradeAgreementV1.VERSION === VERSION) return;

  var MAX_PRODUCTS = 128;
  var MAX_PROPOSALS = 128;
  var MAX_REVIEWS_PER_COUNTRY_TURN = 2;
  var MAX_CONTRACTS_PER_COUNTRY_TURN = 24;
  var MAX_REPORT_AGE_TURNS = 30;
  var DURATION_MONTHS = Object.freeze([12, 24, 36, 48, 60, 72, 84, 96, 108, 120]);
  var playableCountryRosterCache = null;
  var processedTurns = new Set();
  var unregisterScheduler = null;
  var installed = { ready: false, registered: 0, total: 11, errors: [] };

  function clone(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    seen = seen || [];
    for (var i = 0; i < seen.length; i++) if (seen[i][0] === value) return seen[i][1];
    var out = Array.isArray(value) ? [] : {};
    seen.push([value, out]);
    Object.keys(value).forEach(function (key) {
      if (key === '__proto__' || key === 'constructor' || typeof value[key] === 'function' || value[key] === undefined) return;
      out[key] = clone(value[key], seen);
    });
    return out;
  }
  function num(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    if (value && typeof value === 'object') {
      var candidate = value.availableQuantity ?? value.remainingQuantity ?? value.quantity ?? value.value ?? value.amount;
      if (candidate !== value) return num(candidate);
    }
    return null;
  }
  function id(value) { return String(value == null ? '' : value).trim().toUpperCase(); }
  function token(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function clamp(value, min, max) {
    var x = num(value);
    return x === null ? null : Math.max(min, Math.min(max, x));
  }
  function state() { return g.Game && g.Game.state ? g.Game.state : (g.gameState || {}); }
  function canonical(value) {
    var raw = value && typeof value === 'object'
      ? (value.iso3 || value.iso3Code || value.countryCode || value.countryId || value.code || value.id || value.name)
      : value;
    var direct = id(raw);
    if (/^[A-Z]{3}$/.test(direct)) return direct;
    var registry = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge || g.Omega && g.Omega.CanonicalIdentity;
    try {
      var resolved = registry && typeof registry.resolveCountry === 'function' ? registry.resolveCountry(raw) : null;
      var source = resolved && resolved.raw && resolved.raw.raw || resolved && resolved.raw || resolved || {};
      var iso = source.iso3 || source.iso3Code || resolved && (resolved.iso3 || resolved.iso3Code);
      if (iso && /^[A-Z]{3}$/.test(id(iso))) return id(iso);
      if (resolved && /^[A-Z]{3}$/.test(id(resolved.id))) return id(resolved.id);
    } catch (_) {}
    return direct;
  }
  function turn() {
    var s = state();
    var value = num(s.simulation && s.simulation.turn);
    if (value === null) value = num(s.turn);
    if (value === null) value = num(s.simulationTurn);
    if (value === null) value = num(g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock && g.Omega.Simulation.clock.turn);
    return value === null ? 0 : value;
  }
  function playerCountryId() {
    var s = state(), simulation = g.Omega && g.Omega.Simulation;
    var candidates = [
      s.simulation && s.simulation.session && s.simulation.session.playerCountryId,
      s.simulation && s.simulation.session && s.simulation.session.playerCountryCode,
      s.simulation && s.simulation.gameSession && s.simulation.gameSession.playerCountryId,
      s.simulation && s.simulation.gameSession && s.simulation.gameSession.playerCountryCode,
      s.simulation && s.simulation.playerCountryId,
      s.session && s.session.playerCountryId,
      s.session && s.session.playerCountryCode,
      s.session && s.session.gameSession && s.session.gameSession.playerCountryId,
      s.playerCountryId
    ];
    try {
      if (simulation && typeof simulation.getPlayerCountryId === 'function')
        candidates.push(simulation.getPlayerCountryId());
    } catch (_) {}
    candidates.push(simulation && simulation.session && simulation.session.playerCountryId);
    candidates.push(simulation && simulation.session && simulation.session.playerCountryCode);
    candidates.push(simulation && simulation.gameSession && simulation.gameSession.playerCountryId);
    candidates.push(simulation && simulation.gameSession && simulation.gameSession.playerCountryCode);
    candidates.push(simulation && simulation.playerCountryId);
    for (var i = 0; i < candidates.length; i++) {
      var candidate = canonical(candidates[i]);
      if (/^[A-Z]{3}$/.test(candidate)) return candidate;
    }
    return null;
  }
  function isPlayerPriorityProposal(target, proposal) {
    var player = playerCountryId();
    return !!player && canonical(target) !== player &&
      canonical(proposal && proposal.requestorCountryId) === player;
  }
  function simulationDate() {
    var s = state(), clock = g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock;
    var raw = clock && (clock.simulationDate || clock.date) || s.simulation && (s.simulation.date || s.simulation.simulationDate);
    if (!raw) return null;
    var date = raw instanceof Date ? new Date(raw.getTime()) : new Date(String(raw));
    return Number.isFinite(date.getTime()) ? date : null;
  }
  // OMEGA advances one calendar day per committed turn. stepDurationMs is wall-clock pacing, not game-time length.
  function turnDays() { return 1; }
  function monthsToTurns(months) {
    var start = simulationDate();
    if (!start) return Math.max(1, Math.ceil(months * 30));
    var startDay = start.getUTCDate();
    var targetMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
    var lastDay = new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)).getUTCDate();
    targetMonth.setUTCDate(Math.min(startDay, lastDay));
    return Math.max(1, Math.ceil((targetMonth.getTime() - start.getTime()) / 86400000));
  }
  function intervalToTurns(days) { return Math.max(1, Math.ceil(days)); }
  function bucket(country, domain) {
    var root = state()[domain], cid = canonical(country);
    if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
    if (root[cid] && typeof root[cid] === 'object') return root[cid];
    var keys = Object.keys(root);
    for (var i = 0; i < keys.length; i++) if (canonical(keys[i]) === cid) return root[keys[i]];
    return null;
  }
  function deep(root, path) {
    var parts = String(path || '').split('.');
    var cursor = root;
    for (var i = 0; i < parts.length; i++) {
      if (cursor == null || !Object.prototype.hasOwnProperty.call(Object(cursor), parts[i])) return undefined;
      cursor = cursor[parts[i]];
    }
    return cursor;
  }
  function mapEntry(map, key) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return { found: false, value: null };
    if (Object.prototype.hasOwnProperty.call(map, key)) return { found: true, value: map[key] };
    var wanted = token(key);
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wanted) return { found: true, value: map[keys[i]] };
    return { found: false, value: null };
  }
  function evidence(value, status, source, detail) {
    return { value: value === undefined ? null : value, status: status || 'UNKNOWN', source: source || null, detail: detail || null };
  }
  function hash(value) {
    var text = typeof value === 'string' ? value : JSON.stringify(value);
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ('00000000' + (h >>> 0).toString(16)).slice(-8);
  }
  function globalTrade() { return g.OmegaGlobalTrade || g.Omega && g.Omega.GlobalTrade || null; }
  function globalMarket() { return g.OmegaGlobalMarket || g.Omega && g.Omega.GlobalMarket || null; }
  function interop() { return g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability || null; }
  function countryIds() {
    if (playableCountryRosterCache) return playableCountryRosterCache.slice();
    var runtime = g.OmegaCountryRuntimeData || g.Omega && g.Omega.CountryRuntimeData;
    try {
      var profiles = runtime && (runtime.listPlayableProfiles ? runtime.listPlayableProfiles() :
        runtime.listProfiles ? runtime.listProfiles() : []);
      if (Array.isArray(profiles) && profiles.length === 197) {
        var runtimeIds = profiles.map(function (row) { return canonical(row && (row.iso3 || row.countryCode)); });
        if (runtimeIds.every(function (code) { return /^[A-Z]{3}$/.test(code); }) &&
            new Set(runtimeIds).size === 197) {
          playableCountryRosterCache = runtimeIds.sort();
          return playableCountryRosterCache.slice();
        }
      }
    } catch (_) {}
    var pool = g.OmegaMinisterIdentityPool || g.Omega && g.Omega.MinisterIdentityPool;
    try {
      var poolIds = pool && typeof pool.getPlayableCountryIds === 'function' ? pool.getPlayableCountryIds() : [];
      if (Array.isArray(poolIds) && poolIds.length === 197) {
        var normalizedPool = poolIds.map(canonical);
        if (normalizedPool.every(function (code) { return /^[A-Z]{3}$/.test(code); }) &&
            new Set(normalizedPool).size === 197) {
          playableCountryRosterCache = normalizedPool.sort();
          return playableCountryRosterCache.slice();
        }
      }
    } catch (_) {}
    var rules = g.OmegaOpponentCountryRules || g.Omega && g.Omega.OpponentCountryRules;
    try {
      var manifest = rules && typeof rules.getCountryRosterManifest === 'function' ? rules.getCountryRosterManifest() : null;
      var countries = manifest && manifest.countries;
      if (Number(manifest && manifest.counts && manifest.counts.countryEntities) === 197 &&
          countries && Object.keys(countries).length === 197) {
        var manifestIds = Object.keys(countries).map(canonical);
        if (manifestIds.every(function (code) { return /^[A-Z]{3}$/.test(code); }) &&
            new Set(manifestIds).size === 197) {
          playableCountryRosterCache = manifestIds.sort();
          return playableCountryRosterCache.slice();
        }
      }
    } catch (_) {}
    return [];
  }
  function isPlayableCountry(value) {
    var code = canonical(value), roster = countryIds();
    return !!roster.length && roster.indexOf(code) >= 0;
  }
  function dispatch(owner, type, country, payload) {
    var mesh = interop(), cid = canonical(country);
    if (!mesh || typeof mesh.dispatchCommand !== 'function') return { status: 'UNAVAILABLE', reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    try {
      var correlation = payload && (payload.requestId || payload.proposalId || payload.agreementId || payload.snapshotId) || type + '-' + cid + '-' + turn();
      return mesh.dispatchCommand(owner, type, cid, clone(payload || {}), {
        turn: turn(), commandType: type, correlationId: String(correlation)
      });
    } catch (error) {
      return { status: 'FAILED', reason: String(error && error.message || error) };
    }
  }
  function unwrap(result) {
    if (result && result.status === 'APPLIED' && result.result) return result.result;
    return result;
  }
  function succeeded(result) {
    return !!result && (result.status === 'APPLIED' || result.accepted === true) &&
      !(result.result && result.result.accepted === false) && result.accepted !== false;
  }
  function tradeCurrency(country) {
    var trade = globalTrade();
    try { if (trade && typeof trade.currencyOf === 'function') return trade.currencyOf(canonical(country)); } catch (_) {}
    var finance = bucket(country, 'finance') || {};
    var code = finance.currencyCode || finance.settlementCurrency || deep(bucket(country, 'trade') || {}, 'settlementCurrency');
    return code ? id(code) : null;
  }
  function relationFor(a, b) {
    var aa = bucket(a, 'foreign') || {}, bb = bucket(b, 'foreign') || {};
    var first = mapEntry(aa.relations, canonical(b));
    var relation = first.found ? clone(first.value) : clone(mapEntry(bb.relations, canonical(a)).value);
    if (!relation || typeof relation !== 'object') return null;
    var adjustment = mapEntry(aa.relationAdjustments, canonical(b));
    var adjustments = adjustment.found && Array.isArray(adjustment.value) ? adjustment.value : [];
    var delta = adjustments.reduce(function (sum, row) { return sum + (num(row && row.delta) || 0); }, 0);
    if (delta) ['overall', 'trade', 'trust', 'political'].forEach(function (key) {
      var value = num(relation[key]);
      if (value !== null) relation[key] = clamp(value + delta, 0, 100);
    });
    return relation;
  }
  function relationScore(relation) {
    var trade = globalTrade();
    try { if (trade && typeof trade.relationScore === 'function') return trade.relationScore(relation); } catch (_) {}
    if (!relation || typeof relation !== 'object') return null;
    if (relation.war_state === true || relation.sanctions === true) return 0;
    var values = [['overall', 0.35], ['trade', 0.35], ['trust', 0.2], ['political', 0.1]]
      .map(function (entry) {
        var value = num(relation[entry[0]]);
        if (value === null) return null;
        return [value > 1 ? value / 100 : value, entry[1]];
      }).filter(Boolean);
    if (!values.length) return null;
    var weight = values.reduce(function (sum, row) { return sum + row[1]; }, 0);
    return clamp(values.reduce(function (sum, row) { return sum + row[0] * row[1]; }, 0) / weight, 0, 1);
  }
  function structuralRouteAllowed(buyer, seller, resourceId, quantity) {
    var policy = g.Omega && g.Omega.ResourceStrategicPolicyRuntime || g.OmegaResourceStrategicPolicyRuntime;
    if (!policy) return true;
    var embargo = null, buyerRoute = null, sellerRoute = null, directive = null;
    try { embargo = policy.isResourceEmbargoed && policy.isResourceEmbargoed(buyer, seller, resourceId); } catch (_) {}
    try { buyerRoute = policy.isRouteBlocked && policy.isRouteBlocked(buyer, { resourceId: resourceId, transportMode: 'ship' }); } catch (_) {}
    try { sellerRoute = policy.isRouteBlocked && policy.isRouteBlocked(seller, { resourceId: resourceId, transportMode: 'ship' }); } catch (_) {}
    try { directive = policy.evaluateExportDirective && policy.evaluateExportDirective(seller, buyer, resourceId,
      quantity, null, { [resourceId]: quantity }); } catch (_) {}
    return !(embargo && embargo.blocked || buyerRoute && buyerRoute.blocked ||
      sellerRoute && sellerRoute.blocked || directive && directive.allowed === false);
  }
  function getProductDemand(country, resourceId) {
    var resource = bucket(country, 'resource') || {};
    var runtime = resource.demandRuntime || {};
    var found = mapEntry(runtime.byResource, resourceId);
    if (found.found && found.value && typeof found.value === 'object') return found.value;
    if (Array.isArray(runtime.resources)) {
      var row = runtime.resources.find(function (item) { return token(item && (item.resourceId || item.id)) === token(resourceId); });
      if (row) return row;
    }
    return null;
  }
  function readProduct(country, product) {
    var resourceId = String(product && (product.id || product.productId) || '').trim();
    var resource = bucket(country, 'resource') || {};
    var inventory = resource.inventory || {};
    var processed = resource.processedWarehouse || {};
    var inventoryValue = mapEntry(inventory, resourceId);
    var processedValue = mapEntry(processed.availableByResource || {}, resourceId);
    var stock = inventoryValue.found ? num(inventoryValue.value) : processedValue.found ? num(processedValue.value) : null;
    var stockSource = inventoryValue.found ? 'resource.inventory' : processedValue.found ? 'resource.processedWarehouse.availableByResource' : null;
    var reserveMap = resource.reserves || resource.strategicReserve && resource.strategicReserve.availableByResource || null;
    var reserveValue = mapEntry(reserveMap, resourceId);
    var reserve = reserveValue.found ? num(reserveValue.value) : reserveMap && typeof reserveMap === 'object' ? 0 : null;
    var reserveSource = reserveValue.found ? 'resource.reserves' : reserve !== null ? 'explicit reserve map; product key absent' : null;
    var productionEntry = mapEntry(resource.production || {}, resourceId);
    var production = productionEntry.found ? num(productionEntry.value) : null;
    var demand = getProductDemand(country, resourceId);
    var demandPerDay = num(demand && (demand.consumerDemandPerDay ?? demand.demandPerDay ?? demand.demand));
    var unmetDemand = num(demand && demand.unmetDemand);
    var pendingImport = num(demand && demand.pendingImportQuantity);
    var coverageDays = num(demand && (demand.stockCoverageDays ?? demand.stockCoverageTurns));
    var quote = null, marketPrice = null, priceStatus = 'UNKNOWN', priceSource = null;
    var market = globalMarket();
    try {
      if (market && typeof market.quote === 'function') quote = market.quote(resourceId);
      if (market && typeof market.localPrice === 'function') marketPrice = num(market.localPrice(country, resourceId));
    } catch (_) {}
    if (quote && String(quote.status || '').toUpperCase() === 'CLEARED' && marketPrice !== null) {
      priceStatus = 'KNOWN';
      priceSource = 'OMEGA_GLOBAL_MARKET_CLEARED_QUOTE';
    } else if (marketPrice !== null || quote && num(quote.referencePrice) !== null) {
      priceStatus = 'ESTIMATED';
      priceSource = 'OMEGA_GLOBAL_MARKET_REFERENCE_ONLY';
    }
    return {
      resourceId: resourceId,
      name: String(product && (product.name || product.label) || resourceId),
      productType: String(product && product.productType || 'UNCLASSIFIED'),
      unit: product && product.unit || null,
      stock: evidence(stock, stock === null ? 'UNKNOWN' : 'KNOWN', stockSource),
      reserve: evidence(reserve, reserve === null ? 'UNKNOWN' : 'KNOWN', reserveSource),
      production: evidence(production, production === null ? 'UNKNOWN' : 'KNOWN', productionEntry.found ? 'resource.production' : null),
      demandPerDay: evidence(demandPerDay, demandPerDay === null ? 'UNKNOWN' : 'KNOWN', demand ? 'resource.demandRuntime.byResource' : null),
      unmetDemand: evidence(unmetDemand, unmetDemand === null ? 'UNKNOWN' : 'KNOWN', demand ? 'resource.demandRuntime.byResource.unmetDemand' : null),
      pendingImportQuantity: evidence(pendingImport, pendingImport === null ? 'UNKNOWN' : 'KNOWN', demand ? 'resource.demandRuntime.byResource.pendingImportQuantity' : null),
      stockCoverageDays: evidence(coverageDays, coverageDays === null ? 'UNKNOWN' : 'KNOWN', demand ? 'resource.demandRuntime.byResource.stockCoverageDays' : null),
      exportableStock: evidence(stock === null || reserve === null ? null : Math.max(0, stock - reserve),
        stock === null || reserve === null ? 'UNKNOWN' : 'KNOWN', stockSource && reserveSource ? stockSource + ' minus ' + reserveSource : null),
      expectedPrice: evidence(marketPrice, priceStatus, priceSource, quote && quote.status || null),
      marketQuoteStatus: quote && quote.status || 'UNKNOWN',
      demandEvidenceStatus: demand ? 'OBSERVED' : 'UNKNOWN'
    };
  }
  function productCatalog() {
    var market = globalMarket(), rows = [];
    try { rows = market && typeof market.productCatalog === 'function' ? market.productCatalog() : []; } catch (_) {}
    if (!Array.isArray(rows)) return [];
    return rows.filter(function (row) {
      return row && typeof row === 'object' && row.id && ['RAW_RESOURCE', 'FACTORY_PRODUCT'].includes(String(row.productType || '').toUpperCase());
    }).slice(0, MAX_PRODUCTS).map(function (row) { return clone(row); });
  }
  function readFinance(country) {
    var finance = bucket(country, 'finance') || {};
    var grossAvailable = num(finance.available);
    var reserves = num(finance.reserves);
    var player = playerCountryId();
    var reserveState = finance.omegaFinance && finance.omegaFinance.nationalReserve;
    var reserveBalance = reserveState ? num(reserveState.balanceUsd) : null;
    var isNpcCounterparty = !!player && canonical(country) !== player;
    var nationalReserve = isNpcCounterparty ? Math.max(0, reserveBalance || 0) : 0;
    var reserveEvidenceKnown = !isNpcCounterparty || (reserveState && reserveBalance !== null);
    var protectedReserve = grossAvailable === null ? null : Math.min(grossAvailable, nationalReserve);
    var spendable = grossAvailable === null ? null : Math.max(0, grossAvailable - (protectedReserve || 0));
    return {
      available: evidence(spendable, spendable === null ? 'UNKNOWN' : 'KNOWN',
        spendable === null ? null : nationalReserve > 0 ? 'finance.available less NPC national Treasury reserve' : 'finance.available'),
      grossAvailable: evidence(grossAvailable, grossAvailable === null ? 'UNKNOWN' : 'KNOWN',
        grossAvailable === null ? null : 'finance.available'),
      nationalReserve: evidence(protectedReserve, protectedReserve === null || !reserveEvidenceKnown ? 'UNKNOWN' : 'KNOWN',
        protectedReserve === null || !reserveEvidenceKnown ? null : 'finance.omegaFinance.nationalReserve.balanceUsd'),
      nationalReserveStatus: !isNpcCounterparty ? 'NOT_APPLICABLE' : reserveEvidenceKnown ? 'KNOWN' : 'UNKNOWN',
      reserves: evidence(reserves, reserves === null ? 'UNKNOWN' : 'KNOWN', reserves === null ? null : 'finance.reserves'),
      currency: evidence(tradeCurrency(country), tradeCurrency(country) ? 'KNOWN' : 'UNKNOWN', tradeCurrency(country) ? 'finance.currencyCode / GlobalTrade.currencyOf' : null)
    };
  }
  function requestIdList(country) {
    var trade = bucket(country, 'trade') || {};
    return Array.isArray(trade.importRequests) ? trade.importRequests : [];
  }
  function contractList(country) {
    var trade = bucket(country, 'trade') || {};
    return Array.isArray(trade.bilateralContracts) ? trade.bilateralContracts : [];
  }
  function sourceFingerprint(country, partner, productIds) {
    var products = productIds.map(function (rid) {
      var row = readProduct(country, { id: rid });
      return [rid, row.stock.value, row.reserve.value, row.production.value, row.demandPerDay.value,
        row.unmetDemand.value, row.pendingImportQuantity.value, row.expectedPrice.value, row.marketQuoteStatus];
    });
    var foreign = bucket(country, 'foreign') || {};
    var relations = mapEntry(foreign.relations, partner).value || null;
    var treaties = mapEntry(foreign.treaties, partner).value || null;
    var relationAdjustments = mapEntry(foreign.relationAdjustments, partner).value || null;
    var finance = readFinance(country);
    var tradeBucket = bucket(country, 'trade') || {};
    var requests = requestIdList(country).slice(-MAX_PROPOSALS).map(function (row) {
      return [row.requestId, row.resourceId, row.quantity, row.status, row.stage, row.targetCountryId];
    });
    var contracts = contractList(country)
      .map(function (row) { return [row.agreementId, canonical(row.partnerCountryId), row.status,
        row.quantityPerDelivery, row.nextDeliveryTurn, row.deliveredQuantity, row.currentRequestId]; });
    return hash({ products: products, relations: relations, treaties: treaties, relationAdjustments: relationAdjustments, finance: finance,
      requests: requests, contracts: contracts, tradePolicy: tradeBucket.policy || tradeBucket.tradePolicy || null });
  }
  function alternativeMarketReport(player, target, products, importNeeds, exportSurpluses) {
    var market = globalMarket(), output = { suppliersForImports: [], competingBuyersForExports: [] };
    if (!market) return { status: 'UNKNOWN', reason: 'GLOBAL_MARKET_RUNTIME_UNAVAILABLE', suppliersForImports: [], competingBuyersForExports: [] };
    importNeeds.slice(0, 8).forEach(function (need) {
      var rid = need.resourceId, quantity = num(need.unmetDemand.value) || num(need.demandPerDay.value) || 0, suppliers = [];
      try { suppliers = typeof market.suppliers === 'function' ? market.suppliers(rid, quantity, target) : []; } catch (_) {}
      var rows = (Array.isArray(suppliers) ? suppliers : []).filter(function (row) {
        return row && canonical(row.countryId) !== canonical(player) && canonical(row.countryId) !== canonical(target);
      }).map(function (row) {
        var price = null;
        try { price = typeof market.localPrice === 'function' ? num(market.localPrice(row.countryId, rid)) : null; } catch (_) {}
        return { countryId: canonical(row.countryId), availableQuantity: num(row.available),
          expectedUnitPrice: price, currency: tradeCurrency(row.countryId),
          priceStatus: price === null ? 'UNKNOWN' : row.marketQuote && row.marketQuote.status === 'CLEARED' ? 'KNOWN' : 'ESTIMATED',
          relationshipObserved: row.relationObserved === true };
      }).sort(function (a, b) {
        if (a.expectedUnitPrice === null) return 1;
        if (b.expectedUnitPrice === null) return -1;
        return a.expectedUnitPrice - b.expectedUnitPrice;
      }).slice(0, 5);
      output.suppliersForImports.push({ resourceId: rid, requestedQuantity: quantity, status: rows.length ? 'OBSERVED' : 'UNKNOWN', alternatives: rows });
    });
    var ids = countryIds();
    exportSurpluses.slice(0, 8).forEach(function (surplus) {
      var rid = surplus.resourceId, candidates = [];
      ids.forEach(function (countryId) {
        if (countryId === canonical(player) || countryId === canonical(target)) return;
        var demand = getProductDemand(countryId, rid), unmet = num(demand && demand.unmetDemand),
          daily = num(demand && (demand.consumerDemandPerDay ?? demand.demandPerDay ?? demand.demand));
        var pending = requestIdList(countryId).filter(function (row) {
          return canonical(row.targetCountryId || row.sellerCountryId) === canonical(target) &&
            token(row.resourceId) === token(rid) && ['SENT','COUNTER_OFFERED','ACCEPTED','SETTLEMENT_PREPARING','PENDING_SETTLEMENT'].indexOf(id(row.status)) >= 0;
        });
        if ((unmet === null || unmet <= 0) && (daily === null || daily <= 0) && !pending.length) return;
        // Expose only a potential buyer country. Exact national demand and
        // pending bid terms are private commercial intelligence and stay inside
        // the country AI rather than its player-facing market report.
        candidates.push({ countryId: countryId, status: 'POTENTIAL_BUYER',
          demandEvidenceStatus: unmet === null && daily === null ? 'UNKNOWN' : 'NOT_DISCLOSED',
          competingBidDisclosure: 'PRIVATE' });
      });
      output.competingBuyersForExports.push({ resourceId: rid, status: candidates.length ? 'OBSERVED' : 'UNKNOWN', alternatives: candidates.slice(0, 8) });
    });
    return output;
  }
  function alternativeMarketSourceFingerprint(player, target, importNeeds, exportSurpluses) {
    var market = globalMarket(), suppliers = [], competingBuyerSources = [];
    importNeeds.slice(0, 8).forEach(function (need) {
      var rid = need.resourceId, quantity = num(need.unmetDemand.value) || num(need.demandPerDay.value) || 0, rows = [];
      try { rows = market && typeof market.suppliers === 'function' ? market.suppliers(rid, quantity, target) : []; } catch (_) {}
      var observed = (Array.isArray(rows) ? rows : []).filter(function (row) {
        return row && canonical(row.countryId) !== canonical(player) && canonical(row.countryId) !== canonical(target);
      }).map(function (row) {
        var price = null;
        try { price = market && typeof market.localPrice === 'function' ? num(market.localPrice(row.countryId, rid)) : null; } catch (_) {}
        return [canonical(row.countryId), num(row.available), price, row.marketQuote && row.marketQuote.status || null,
          row.relationObserved === true];
      }).sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
      suppliers.push([rid, quantity, observed]);
    });
    var ids = countryIds();
    exportSurpluses.slice(0, 8).forEach(function (surplus) {
      var rid = surplus.resourceId;
      ids.forEach(function (countryId) {
        if (countryId === canonical(player) || countryId === canonical(target)) return;
        var demand = getProductDemand(countryId, rid);
        var unmet = num(demand && demand.unmetDemand);
        var daily = num(demand && (demand.consumerDemandPerDay ?? demand.demandPerDay ?? demand.demand));
        var requests = requestIdList(countryId).filter(function (row) {
          return canonical(row.targetCountryId || row.sellerCountryId) === canonical(target) &&
            token(row.resourceId) === token(rid) &&
            ['SENT','COUNTER_OFFERED','ACCEPTED','SETTLEMENT_PREPARING','PENDING_SETTLEMENT'].indexOf(id(row.status)) >= 0;
        }).map(function (row) {
          return [row.requestId || null, num(row.quantity), num(row.unitPrice), id(row.status), num(row.createdTurn)];
        }).sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])); });
        if ((unmet === null || unmet <= 0) && (daily === null || daily <= 0) && !requests.length) return;
        // This digest captures private demand and offer changes without
        // returning those values or individual bids in the player-facing report.
        competingBuyerSources.push([rid, countryId, unmet, daily, requests]);
      });
    });
    return hash({ suppliers: suppliers, competingBuyerSources: competingBuyerSources });
  }

  function buildReport(playerCountry, targetCountry) {
    var player = canonical(playerCountry), target = canonical(targetCountry), catalog = productCatalog();
    if (!player || !target || player === target) return { accepted: false, reason: 'BILATERAL_MARKET_SCOPE_INVALID' };
    if (!catalog.length) return { accepted: false, reason: 'CANONICAL_MARKET_PRODUCT_CATALOG_UNAVAILABLE' };
    var rows = catalog.map(function (product) {
      var row = readProduct(target, product);
      var commitments = activeContractCommitment(target, row.resourceId, intervalToTurns(30));
      var accepted = totalAcceptedTradeRequests(target, row.resourceId);
      var demandPerDay = row.demandPerDay.status === 'KNOWN' ? row.demandPerDay.value : null;
      var stock = row.stock.value, reserve = row.reserve.value;
      var exportable = stock === null || reserve === null || demandPerDay === null ? null :
        Math.max(0, stock - reserve - commitments - accepted.quantity - demandPerDay * 30);
      row.contractCommitment = evidence(commitments, 'KNOWN', 'trade.bilateralContracts');
      row.acceptedPendingRequests = evidence(accepted.quantity, 'KNOWN', 'trade.importRequests');
      row.exportableStock = evidence(exportable, exportable === null ? 'UNKNOWN' : 'KNOWN',
        exportable === null ? null : 'inventory minus reserve, domestic 30-day demand, accepted requests and due agreements');
      return row;
    });
    var foreign = bucket(target, 'foreign') || {};
    var relation = mapEntry(foreign.relations, player).value || mapEntry((bucket(player, 'foreign') || {}).relations, target).value || null;
    var treaty = mapEntry(foreign.treaties, player).value || null;
    var targetAgreements = contractList(target);
    var agreements = targetAgreements.filter(function (row) { return canonical(row.partnerCountryId) === player; });
    var imports = requestIdList(target).filter(function (row) {
      return ['SENT', 'COUNTER_OFFERED', 'ACCEPTED', 'SETTLEMENT_PREPARING', 'PENDING_SETTLEMENT'].includes(id(row.status));
    });
    var needs = rows.filter(function (row) { return row.unmetDemand.status === 'KNOWN' && row.unmetDemand.value > 0; })
      .sort(function (a, b) { return b.unmetDemand.value - a.unmetDemand.value; }).slice(0, 12);
    var surpluses = rows.filter(function (row) { return row.exportableStock.status === 'KNOWN' && row.exportableStock.value > 0; })
      .sort(function (a, b) { return b.exportableStock.value - a.exportableStock.value; }).slice(0, 12);
    var alternatives = alternativeMarketReport(player, target, rows, needs, surpluses);
    var alternativesVersion = alternativeMarketSourceFingerprint(player, target, needs, surpluses);
    var counts = { known: 0, estimated: 0, unknown: 0 };
    rows.forEach(function (row) {
      [row.stock, row.reserve, row.production, row.demandPerDay, row.unmetDemand, row.expectedPrice].forEach(function (item) {
        counts[String(item.status || 'UNKNOWN').toLowerCase()] = (counts[String(item.status || 'UNKNOWN').toLowerCase()] || 0) + 1;
      });
    });
    var generated = turn();
    var syncedAt = new Date();
    var simulatedAt = simulationDate();
    var sourceVersion = sourceFingerprint(target, player, rows.map(function (r) { return r.resourceId; }));
    var dataVersion = hash([VERSION, sourceVersion, alternativesVersion]);
    var report = {
      schemaVersion: VERSION,
      dataVersion: dataVersion,
      snapshotId: 'BILAT-MKT-' + player + '-' + target + '-' + generated + '-' + hash(rows.map(function (r) { return [r.resourceId, r.stock.value, r.unmetDemand.value, r.expectedPrice.value]; })),
      playerCountryId: player,
      targetCountryId: target,
      generatedAt: syncedAt.toISOString(),
      simulationDate: simulatedAt ? simulatedAt.toISOString() : null,
      generatedTurn: generated,
      maxAgeTurns: MAX_REPORT_AGE_TURNS,
      freshnessStatus: 'CURRENT',
      currency: readFinance(target).currency,
      // Treasury balances are private. The counterpart receives an explicit
      // disclosure state; the negotiating AI still evaluates the exact value
      // internally through readFinance()/reservedBuyerCurrency().
      availableForeignCurrency: evidence(null, 'UNKNOWN', null, 'COUNTERPARTY_TREASURY_NOT_PUBLIC'),
      paymentCapacity: evidence('NOT_DISCLOSED', 'UNKNOWN', null, 'Counterparty Treasury balances are not public intelligence'),
      relationship: evidence(relation ? relationScore(relation) : null, relation ? 'KNOWN' : 'UNKNOWN', relation ? 'foreign.relations' : null),
      diplomaticStatus: evidence(relation ? { war: relation.war_state === true, sanctions: relation.sanctions === true,
        tradeAgreement: relation.trade_agreement === true } : null, relation ? 'KNOWN' : 'UNKNOWN', relation ? 'foreign.relations' : null),
      existingTreaty: evidence(treaty ? { status: treaty.status || treaty.stage || 'UNKNOWN', treatyType: treaty.treatyType || null } : null,
        treaty ? 'KNOWN' : 'UNKNOWN', treaty ? 'foreign.treaties' : null),
      activeBilateralAgreementCount: targetAgreements.filter(function (row) { return id(row.status) === 'ACTIVE'; }).length,
      agreementsWithPlayerCount: agreements.filter(function (row) { return id(row.status) === 'ACTIVE'; }).length,
      pendingImportRequestCount: imports.length,
      catalogProductCount: rows.length,
      evidenceCounts: counts,
      importNeeds: needs,
      exportSurpluses: surpluses,
      products: rows,
      alternativeMarkets: alternatives,
      productIds: rows.map(function (row) { return row.resourceId; }),
      sourceFingerprint: sourceFingerprint(target, player, rows.map(function (row) { return row.resourceId; })),
      alternativeMarketFingerprint: alternativesVersion
    };
    return { accepted: true, report: report };
  }
  function currentReport(playerCountry, targetCountry, verifyAlternatives) {
    var player = canonical(playerCountry), target = canonical(targetCountry);
    var stored = mapEntry((bucket(player, 'trade') || {}).bilateralMarketIntelligence || {}, target);
    if (!stored.found || !stored.value) return { status: 'NOT_SYNCED', report: null, reason: 'MARKET_INTELLIGENCE_SYNC_REQUIRED' };
    var report = clone(stored.value);
    var age = turn() - num(report.generatedTurn);
    var fingerprint = sourceFingerprint(target, player, Array.isArray(report.productIds) ? report.productIds : []);
    var alternativeFingerprint = null;
    if (verifyAlternatives === true) {
      alternativeFingerprint = alternativeMarketSourceFingerprint(player, target,
        report.importNeeds || [], report.exportSurpluses || []);
    }
    var stale = age > (num(report.maxAgeTurns) || MAX_REPORT_AGE_TURNS) || fingerprint !== report.sourceFingerprint ||
      verifyAlternatives === true && alternativeFingerprint !== report.alternativeMarketFingerprint;
    report.ageTurns = age;
    report.freshnessStatus = stale ? 'STALE' : 'CURRENT';
    report.staleReason = stale ? (age > (num(report.maxAgeTurns) || MAX_REPORT_AGE_TURNS) ? 'MAX_REPORT_AGE_EXCEEDED' : fingerprint !== report.sourceFingerprint ? 'SOURCE_DATA_CHANGED' : 'ALTERNATIVE_MARKET_DATA_CHANGED') : null;
    return { status: report.freshnessStatus, report: report, reason: report.staleReason };
  }
  function syncMarket(playerCountry, targetCountry) {
    var player = canonical(playerCountry), target = canonical(targetCountry);
    if (!player || !target || player === target) return { accepted: false, reason: 'BILATERAL_MARKET_SCOPE_INVALID' };
    var raw = dispatch('trade', 'OMEGA_BILATERAL_SYNC_MARKET', player, { targetCountryId: target, requestedTurn: turn() });
    return unwrap(raw);
  }
  function getMarketReport(playerCountry, targetCountry) {
    return currentReport(playerCountry, targetCountry);
  }
  function recordArray(root, key) { return Array.isArray(root && root[key]) ? clone(root[key]) : []; }
  function totalAcceptedTradeRequests(sellerCountry, resourceId) {
    var total = 0, count = 0;
    var ids = countryIds();
    ids.forEach(function (buyer) {
      requestIdList(buyer).forEach(function (row) {
        if (canonical(row && (row.targetCountryId || row.sellerCountryId)) !== canonical(sellerCountry) ||
            token(row && row.resourceId) !== token(resourceId) ||
            !['SENT', 'COUNTER_OFFERED', 'ACCEPTED', 'SETTLEMENT_PREPARING', 'PENDING_SETTLEMENT', 'IN_TRANSIT'].includes(id(row && row.status))) return;
        total += Math.max(0, num(row.quantity) || 0);
        count++;
      });
    });
    return { quantity: total, count: count };
  }
  function activeContractCommitment(sellerCountry, resourceId, intervalTurns) {
    return contractList(sellerCountry).filter(function (row) {
      return canonical(row.sellerCountryId) === canonical(sellerCountry) &&
        token(row.resourceId) === token(resourceId) && id(row.status) === 'ACTIVE' &&
        num(row.nextDeliveryTurn) !== null && row.nextDeliveryTurn <= turn() + intervalTurns &&
        !row.currentRequestId;
    }).reduce(function (sum, row) { return sum + Math.max(0, num(row.quantityPerDelivery) || 0); }, 0);
  }
  function marketPriceFor(sellerCountry, resourceId) {
    var product = readProduct(sellerCountry, { id: resourceId });
    return product.expectedPrice && product.expectedPrice.status === 'KNOWN' ? num(product.expectedPrice.value) : null;
  }
  function settlementValues(buyer, seller, quantity, unitPrice, request) {
    var trade = globalTrade();
    try {
      if (trade && typeof trade.settlementValues === 'function') return trade.settlementValues(buyer, seller, quantity, unitPrice, request || {});
    } catch (_) {}
    return { buyerValue: null, sellerValue: null, fx: null, reason: 'USD_OR_BILATERAL_SETTLEMENT_AUTHORITY_UNAVAILABLE' };
  }
  function reservedBuyerCurrency(buyerCountry, intervalTurns) {
    var buyer = canonical(buyerCountry), total = 0, requestCount = 0, agreementCount = 0, unknownReasons = [], requestIds = new Set();
    var pendingStatuses = ['SENT', 'COUNTER_OFFERED', 'ACCEPTED', 'SETTLEMENT_PREPARING', 'PENDING_SETTLEMENT', 'IN_TRANSIT'];
    requestIdList(buyer).forEach(function (request) {
      if (!request || !pendingStatuses.includes(id(request.status))) return;
      var requestId = String(request.requestId || '');
      if (requestId) requestIds.add(requestId);
      var seller = canonical(request.targetCountryId || request.sellerCountryId), quantity = num(request.quantityApproved ?? request.quantity),
        price = num(request.unitPrice ?? (request.lastCounterpartyDecision && request.lastCounterpartyDecision.unitPrice));
      if (!seller || quantity === null || price === null) { unknownReasons.push('PENDING_IMPORT_REQUEST_TERMS_UNKNOWN'); return; }
      var values = settlementValues(buyer, seller, quantity, price, request), amount = num(values && values.buyerValue);
      if (amount === null) unknownReasons.push('PENDING_IMPORT_REQUEST_FX_UNKNOWN');
      else { total += amount; requestCount++; }
    });
    contractList(buyer).forEach(function (contract) {
      if (!contract || id(contract.role) !== 'BUYER' || !['ACTIVE', 'AT_RISK'].includes(id(contract.status)) ||
          num(contract.nextDeliveryTurn) === null ||
          num(contract.nextDeliveryTurn) > turn() + Math.max(1, num(intervalTurns) || 1)) return;
      if (contract.currentRequestId) {
        if (!requestIds.has(String(contract.currentRequestId))) unknownReasons.push('BILATERAL_CURRENT_DELIVERY_REQUEST_MISSING');
        return;
      }
      var seller = canonical(contract.sellerCountryId || contract.partnerCountryId);
      if (!seller || !contract.resourceId) { unknownReasons.push('BILATERAL_BUYER_CONTRACT_TERMS_UNKNOWN'); return; }
      var price = num(contract.unitPrice);
      if (id(contract.priceModel || 'FIXED') === 'MARKET_LINKED') {
        var marketPrice = readProduct(seller, { id: contract.resourceId }).expectedPrice;
        price = marketPrice && marketPrice.status === 'KNOWN' && num(marketPrice.value) !== null
          ? Number((num(marketPrice.value) * (1 + (num(contract.marketAdjustmentPct) || 0) / 100)).toFixed(8)) : null;
      }
      var quantity = num(contract.quantityPerDelivery);
      if (quantity === null || price === null) { unknownReasons.push('BILATERAL_BUYER_CONTRACT_FX_UNKNOWN'); return; }
      var values = settlementValues(buyer, seller, quantity, price, contract), amount = num(values && values.buyerValue);
      if (amount === null) unknownReasons.push('BILATERAL_BUYER_CONTRACT_FX_UNKNOWN');
      else { total += amount; agreementCount++; }
    });
    return { status: unknownReasons.length ? 'UNKNOWN' : 'KNOWN', amount: unknownReasons.length ? null : total,
      requestCount: requestCount, agreementCount: agreementCount, reasons: unknownReasons };
  }

  function previewProposal(playerCountry, payload) {
    var player = canonical(playerCountry), p = payload || {}, target = canonical(p.targetCountryId);
    var direction = id(p.direction || 'IMPORT');
    var resourceId = String(p.resourceId || '').trim();
    var quantity = num(p.quantityPerDelivery ?? p.quantity);
    var unitPrice = num(p.unitPrice);
    var durationMonths = num(p.durationMonths);
    var intervalDays = num(p.intervalDays ?? 30);
    if (!player || !target || player === target || !resourceId || !['IMPORT', 'EXPORT'].includes(direction))
      return { status: 'INVALID', canSend: false, reason: 'PROPOSAL_IDENTITY_OR_DIRECTION_INVALID' };
    if (quantity === null || quantity <= 0 || unitPrice === null || unitPrice <= 0)
      return { status: 'INVALID', canSend: false, reason: 'QUANTITY_AND_UNIT_PRICE_MUST_BE_POSITIVE' };
    if (DURATION_MONTHS.indexOf(durationMonths) < 0)
      return { status: 'INVALID', canSend: false, reason: 'UNSUPPORTED_AGREEMENT_DURATION' };
    if (intervalDays === null || intervalDays < 1 || intervalDays > 365)
      return { status: 'INVALID', canSend: false, reason: 'DELIVERY_INTERVAL_OUT_OF_RANGE' };
    var paymentSchedule = id(p.paymentSchedule || 'PER_DELIVERY_ON_SETTLEMENT');
    if (paymentSchedule !== 'PER_DELIVERY_ON_SETTLEMENT')
      return { status: 'INVALID', canSend: false, reason: 'UNSUPPORTED_PAYMENT_SCHEDULE' };
    if (!['FIXED', 'MARKET_LINKED'].includes(id(p.priceModel || 'FIXED')))
      return { status: 'INVALID', canSend: false, reason: 'UNSUPPORTED_AGREEMENT_PRICE_MODEL' };
    var seller = direction === 'EXPORT' ? player : target;
    var buyer = direction === 'IMPORT' ? player : target;
    var structuralResourceContract = id(p.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY';
    var structuralBaselineUnitPriceUsd = null;
    if (structuralResourceContract) {
      var productAuthority = globalMarket(), productRecord = null;
      try { productRecord = productAuthority && productAuthority.describeProduct ? productAuthority.describeProduct(resourceId) : null; } catch (_) {}
      if (!productRecord || id(productRecord.productType) !== 'RAW_RESOURCE')
        return { status: 'INVALID', canSend: false, reason: 'STRUCTURAL_SUPPLY_REQUIRES_REGISTERED_RAW_RESOURCE' };
      var baselineEvidence = null, sellerLocalBaseline = null;
      try { baselineEvidence = productAuthority.baselinePrice(resourceId); } catch (_) {}
      try { sellerLocalBaseline = baselineEvidence && baselineEvidence.status === 'KNOWN' && baselineEvidence.numeraire === 'USD'
        ? productAuthority.localPriceFromUsd(seller, baselineEvidence.price) : null; } catch (_) {}
      structuralBaselineUnitPriceUsd = num(p.baselineUnitPriceUsd);
      if (structuralBaselineUnitPriceUsd === null || !baselineEvidence || baselineEvidence.status !== 'KNOWN' ||
          Math.abs(structuralBaselineUnitPriceUsd - num(baselineEvidence.price)) > 1e-8 ||
          num(sellerLocalBaseline) === null || Math.abs(unitPrice - num(sellerLocalBaseline)) > Math.max(1e-8, Math.abs(num(sellerLocalBaseline)) * 1e-8))
        return { status: 'INVALID', canSend: false, reason: 'STRUCTURAL_SUPPLY_PRICE_MUST_MATCH_GLOBAL_BASELINE_IN_SELLER_CURRENCY' };
      if (!structuralRouteAllowed(buyer, seller, resourceId, quantity))
        return { status: 'INFEASIBLE', canSend: false, reason: 'STRUCTURAL_RESOURCE_TRADE_ROUTE_OR_EXPORT_RESTRICTED' };
    }
    var snapshot = structuralResourceContract ? { status: 'CURRENT', report: { snapshotId: 'BASELINE_STRUCTURAL_RESOURCE' } } : currentReport(player, target, true);
    if (snapshot.status !== 'CURRENT') return { status: snapshot.status, canSend: false, reason: snapshot.reason };
    var intervalTurns = intervalToTurns(intervalDays);
    var supply = readProduct(seller, { id: resourceId });
    var finance = readFinance(buyer);
    var commitments = activeContractCommitment(seller, resourceId, intervalTurns);
    var accepted = totalAcceptedTradeRequests(seller, resourceId);
    var domesticDaily = supply.demandPerDay.status === 'KNOWN' ? supply.demandPerDay.value : null;
    var domesticBuffer = domesticDaily === null ? null : domesticDaily * intervalDays;
    var stock = supply.stock.value, reserve = supply.reserve.value;
    var productionDaily = supply.production.status === 'KNOWN' ? supply.production.value : null;
    var projectedNetSupply = structuralResourceContract && productionDaily !== null && domesticDaily !== null
      ? (productionDaily - domesticDaily) * intervalDays : null;
    var exportable = stock === null || reserve === null || domesticBuffer === null ||
      structuralResourceContract && projectedNetSupply === null
      ? null : Math.max(0, stock - reserve - commitments - accepted.quantity +
        (structuralResourceContract ? projectedNetSupply : -domesticBuffer));
    var quotePrice = structuralResourceContract ? null : marketPriceFor(seller, resourceId);
    var priceModel = id(p.priceModel || 'FIXED');
    var marketAdjustmentPct = clamp(p.marketAdjustmentPct ?? 0, -50, 100);
    var clearedPrice = structuralResourceContract ? null : supply.expectedPrice.status === 'KNOWN' ? supply.expectedPrice.value : null;
    var priceForAgreement = priceModel === 'MARKET_LINKED' && clearedPrice !== null
      ? Number((clearedPrice * (1 + (marketAdjustmentPct || 0) / 100)).toFixed(8)) : unitPrice;
    var values = settlementValues(buyer, seller, quantity, priceForAgreement, { currencyAgreementId: p.currencyAgreementId || null });
    var buyerAmount = num(values && values.buyerValue);
    var currencyCommitments = reservedBuyerCurrency(buyer, intervalTurns);
    var grossAvailableMoney = finance.grossAvailable.value;
    var spendableAvailableMoney = finance.available.value;
    var availableMoney = spendableAvailableMoney === null || currencyCommitments.status !== 'KNOWN' ? null :
      Math.max(0, spendableAvailableMoney - currencyCommitments.amount);
    var issues = [];
    if (stock === null) issues.push('SELLER_STOCK_UNKNOWN');
    if (reserve === null) issues.push('SELLER_RESERVE_UNKNOWN');
    if (domesticBuffer === null) issues.push('DOMESTIC_DEMAND_UNKNOWN');
    if (finance.available.status !== 'KNOWN') issues.push('BUYER_AVAILABLE_FOREIGN_CURRENCY_UNKNOWN');
    if (currencyCommitments.status !== 'KNOWN') issues.push('BUYER_FOREIGN_CURRENCY_COMMITMENTS_UNKNOWN');
    if (buyerAmount === null) issues.push('FX_SETTLEMENT_VALUE_UNKNOWN');
    if (!structuralResourceContract && quotePrice === null) issues.push('MARKET_PRICE_UNKNOWN');
    if (priceModel === 'MARKET_LINKED' && clearedPrice === null) issues.push('MARKET_LINKED_PRICE_NOT_CLEARED');
    var supplyOK = exportable !== null && exportable + 1e-8 >= quantity;
    var fundsOK = buyerAmount !== null && availableMoney !== null && availableMoney + 1e-8 >= buyerAmount;
    var hardUnknown = stock === null || reserve === null || finance.available.status !== 'KNOWN' || currencyCommitments.status !== 'KNOWN' ||
      buyerAmount === null || priceModel === 'MARKET_LINKED' && clearedPrice === null;
    var status = hardUnknown || domesticBuffer === null ? 'CONDITIONAL' : supplyOK && fundsOK ? 'FEASIBLE' : 'INFEASIBLE';
    var canSend = status === 'FEASIBLE' || status === 'CONDITIONAL' && p.acceptUnknownRisk === true && supplyOK && fundsOK;
    return {
      status: status, canSend: canSend, reason: status === 'FEASIBLE' ? 'CURRENT_STOCK_AND_PAYMENT_CAPACITY_OBSERVED' :
        status === 'INFEASIBLE' ? (!supplyOK ? 'EXPORTABLE_SUPPLY_INSUFFICIENT' : 'BUYER_FOREIGN_CURRENCY_INSUFFICIENT') : 'SOME_REQUIRED_EVIDENCE_UNKNOWN',
      direction: direction, buyerCountryId: buyer, sellerCountryId: seller, targetCountryId: target,
      resourceId: resourceId, quantityPerDelivery: quantity, unitPrice: priceForAgreement,
      baselineUnitPriceUsd: structuralBaselineUnitPriceUsd,
      priceModel: priceModel, marketAdjustmentPct: marketAdjustmentPct,
      indicativeUnitPrice: unitPrice, priceCurrency: tradeCurrency(seller), expectedMarketPrice: quotePrice,
      sellerStock: stock, sellerReserve: reserve, commitments: commitments, acceptedPendingRequests: accepted.quantity,
      domesticRequirementPerInterval: domesticBuffer, exportableSupply: exportable,
      // Exact buyer liquidity is shown only to the buyer country itself. A
      // seller receives feasibility and an outcome, never the buyer Treasury.
      buyerAvailableForeignCurrency: buyer === player ? availableMoney : null,
      buyerGrossAvailableForeignCurrency: buyer === player ? grossAvailableMoney : null,
      buyerReservedForeignCurrency: buyer === player ? currencyCommitments.amount : null,
      buyerCurrencyCommitments: buyer === player ? currencyCommitments : {
        status: 'PRIVATE', amount: null, requestCount: null, agreementCount: null, reasons: []
      },
      buyerCurrency: values.buyerCurrency || 'USD', buyerSettlementAmount: buyerAmount,
      invoiceCurrency: values.sellerCurrency || 'USD', paymentCurrency: values.buyerCurrency || 'USD',
      currencyAgreementId: values.currencyAgreementId || null, settlementMode: values.settlementMode || 'USD_DEFAULT',
      buyerRateLocalPerUsd: values.buyerRateLocalPerUsd || 1, sellerRateLocalPerUsd: values.sellerRateLocalPerUsd || 1,
      paymentSchedule: paymentSchedule,
      fx: num(values && values.fx), durationMonths: durationMonths, durationTurns: monthsToTurns(durationMonths),
      intervalDays: intervalDays, intervalTurns: intervalTurns, quantityTolerancePct: clamp(p.quantityTolerancePct ?? 0, 0, 50),
      terminationPenaltyPct: clamp(p.terminationPenaltyPct ?? 0, 0, 100),
      relationshipPenaltyPoints: clamp(p.relationshipPenaltyPoints ?? 5, 0, 100), evidenceIssues: issues,
      marketSnapshotId: snapshot.report.snapshotId
    };
  }
  function proposalId(country, target, resourceId, input) {
    return 'BTP-' + canonical(country) + '-' + canonical(target) + '-' + turn() + '-' +
      hash([resourceId, input.direction, input.quantityPerDelivery, input.unitPrice, input.durationMonths, input.intervalDays]);
  }
  function createProposal(playerCountry, payload) {
    var player = canonical(playerCountry), p = clone(payload || {}), target = canonical(p.targetCountryId);
    if (!isPlayableCountry(player) || !isPlayableCountry(target))
      return { accepted: false, reason: 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST' };
    var preview = previewProposal(player, p);
    if (!preview.canSend) return { accepted: false, reason: preview.reason, feasibility: preview };
    var pid = String(p.proposalId || proposalId(player, target, p.resourceId, p)).trim();
    var proposal = {
      schemaVersion: VERSION, proposalId: pid, requestorCountryId: player, targetCountryId: target,
      direction: preview.direction, buyerCountryId: preview.buyerCountryId, sellerCountryId: preview.sellerCountryId,
      resourceId: preview.resourceId, quantityPerDelivery: preview.quantityPerDelivery, unitPrice: preview.unitPrice,
      currency: preview.priceCurrency, invoiceCurrency: preview.invoiceCurrency,
      currencyAgreementId: preview.currencyAgreementId || null, settlementMode: preview.settlementMode,
      buyerRateLocalPerUsd: preview.buyerRateLocalPerUsd, sellerRateLocalPerUsd: preview.sellerRateLocalPerUsd,
      paymentCurrency: preview.paymentCurrency, paymentSchedule: preview.paymentSchedule,
      priceModel: preview.priceModel, marketAdjustmentPct: preview.marketAdjustmentPct,
      durationMonths: preview.durationMonths, durationTurns: preview.durationTurns,
      intervalDays: preview.intervalDays, intervalTurns: preview.intervalTurns,
      quantityTolerancePct: preview.quantityTolerancePct, terminationPenaltyPct: preview.terminationPenaltyPct,
      relationshipPenaltyPoints: preview.relationshipPenaltyPoints,
      previousAgreementId: String(p.previousAgreementId || '') || null,
      contractPurpose: id(p.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY' ? 'STRUCTURAL_RESOURCE_SUPPLY' : null,
      pricingPolicy: id(p.pricingPolicy || '') || null,
      baselineUnitPriceUsd: preview.baselineUnitPriceUsd,
      createdTurn: turn(), status: 'SENT', stage: 'OPEN', feasibility: clone(preview),
      marketSnapshotId: preview.marketSnapshotId, decision: null, counterTerms: null
    };
    var created = unwrap(dispatch('trade', 'OMEGA_BILATERAL_CREATE_PROPOSAL', player, { proposal: proposal }));
    if (!created || created.accepted !== true) return { accepted: false, reason: created && created.reason || 'PROPOSAL_PERSISTENCE_FAILED', detail: created };
    var received = unwrap(dispatch('trade', 'OMEGA_BILATERAL_RECEIVE_PROPOSAL', target, { proposal: proposal }));
    if (!received || received.accepted !== true) {
      return { accepted: false, partial: true, reason: received && received.reason || 'COUNTERPARTY_INBOX_WRITE_FAILED',
        proposal: proposal, senderPersisted: true };
    }
    emit('OMEGA_BILATERAL_TRADE_PROPOSAL_SENT', player, { proposalId: pid, targetCountryId: target, direction: proposal.direction });
    return { accepted: true, status: 'SENT', proposal: proposal, feasibility: preview };
  }
  function evaluateProposalCore(country, proposal) {
    var target = canonical(country), buyer = canonical(proposal.buyerCountryId), seller = canonical(proposal.sellerCountryId);
    var resourceId = String(proposal.resourceId || ''), quantity = num(proposal.quantityPerDelivery), price = num(proposal.unitPrice);
    var relation = relationFor(target, canonical(proposal.requestorCountryId));
    var rel = relationScore(relation);
    var structuralResourceContract = id(proposal.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY';
    var playerPriorityApplied = isPlayerPriorityProposal(target, proposal);
    var result = { proposalId: proposal.proposalId, decision: 'WAITING_DATA', reason: null, confidence: 0.45,
      decisionFactors: {
        proposalTerms: { resourceId: resourceId || null, quantityPerDelivery: quantity, unitPrice: price },
        relationshipScore: rel, relationshipStatus: rel === null ? 'UNKNOWN' : 'KNOWN',
        tradeRestrictions: { status: relation ? 'KNOWN' : 'UNKNOWN',
          warState: relation ? relation.war_state === true : null, sanctions: relation ? relation.sanctions === true : null }
      }, terms: null, evaluatedTurn: turn(),
      reviewPriority: playerPriorityApplied ? 'PLAYER_COUNTRY_FIRST' : 'STANDARD',
      playerCountryPriorityApplied: playerPriorityApplied };
    if (!target || !buyer || !seller || !resourceId || quantity === null || price === null) {
      result.reason = 'PROPOSAL_TERMS_INCOMPLETE'; return result;
    }
    if (structuralResourceContract) {
      var structuralMarket = globalMarket(), structuralProduct = null, structuralBaseline = null, sellerLocalBaseline = null;
      try { structuralProduct = structuralMarket?.describeProduct?.(resourceId) || null; } catch (_) {}
      try { structuralBaseline = structuralMarket?.baselinePrice?.(resourceId) || null; } catch (_) {}
      try { sellerLocalBaseline = structuralBaseline && structuralBaseline.status === 'KNOWN' && structuralBaseline.numeraire === 'USD'
        ? structuralMarket.localPriceFromUsd(seller, structuralBaseline.price) : null; } catch (_) {}
      if (!structuralProduct || id(structuralProduct.productType) !== 'RAW_RESOURCE') {
        result.decision = 'REJECT'; result.reason = 'STRUCTURAL_SUPPLY_REQUIRES_REGISTERED_RAW_RESOURCE';
        result.confidence = 1; return result;
      }
      if (!structuralBaseline || structuralBaseline.status !== 'KNOWN' ||
          num(proposal.baselineUnitPriceUsd) === null || Math.abs(num(proposal.baselineUnitPriceUsd) - num(structuralBaseline.price)) > 1e-8 ||
          num(sellerLocalBaseline) === null || Math.abs(price - num(sellerLocalBaseline)) > Math.max(1e-8, Math.abs(num(sellerLocalBaseline)) * 1e-8)) {
        result.decision = 'REJECT'; result.reason = 'STRUCTURAL_SUPPLY_PRICE_MUST_MATCH_GLOBAL_BASELINE_IN_SELLER_CURRENCY';
        result.confidence = 1; return result;
      }
    }
    if (structuralResourceContract && (!relation || rel === null)) {
      result.reason = 'STRUCTURAL_SUPPLY_RELATIONSHIP_UNKNOWN'; return result;
    }
    if (structuralResourceContract && rel < 0.6) {
      result.decision = 'REJECT'; result.reason = 'STRUCTURAL_SUPPLY_RELATIONSHIP_BELOW_GOOD_THRESHOLD';
      result.confidence = 1; return result;
    }
    if (structuralResourceContract && !structuralRouteAllowed(buyer, seller, resourceId, quantity)) {
      result.decision = 'REJECT'; result.reason = 'STRUCTURAL_RESOURCE_TRADE_ROUTE_OR_EXPORT_RESTRICTED';
      result.confidence = 1; return result;
    }
    if (relation && (relation.war_state === true || relation.sanctions === true || relation.tradeEmbargo === true)) {
      result.decision = 'REJECT'; result.reason = relation.war_state === true ? 'WAR_STATE_PROHIBITED' : 'SANCTIONS_PROHIBIT_TRADE';
      result.confidence = 1; return result;
    }
    var supplier = readProduct(seller, { id: resourceId });
    var buyerFinance = readFinance(buyer);
    var marketPrice = structuralResourceContract ? null : marketPriceFor(seller, resourceId);
    var obligations = activeContractCommitment(seller, resourceId, num(proposal.intervalTurns) || 1);
    var accepted = totalAcceptedTradeRequests(seller, resourceId);
    var dailyDemand = supplier.demandPerDay.status === 'KNOWN' ? supplier.demandPerDay.value : null;
    var domesticBuffer = dailyDemand === null ? null : dailyDemand * (num(proposal.intervalDays) || 30);
    var productionDaily = supplier.production.status === 'KNOWN' ? supplier.production.value : null;
    var projectedNetSupply = structuralResourceContract && productionDaily !== null && dailyDemand !== null
      ? (productionDaily - dailyDemand) * (num(proposal.intervalDays) || 30) : null;
    var available = supplier.stock.value === null || supplier.reserve.value === null || domesticBuffer === null ||
      structuralResourceContract && projectedNetSupply === null
      ? null : Math.max(0, supplier.stock.value - supplier.reserve.value - obligations - accepted.quantity +
        (structuralResourceContract ? projectedNetSupply : -domesticBuffer));
    var settlement = settlementValues(buyer, seller, quantity, price, proposal);
    var buyerCost = num(settlement && settlement.buyerValue);
    var currencyCommitments = reservedBuyerCurrency(buyer, num(proposal.intervalTurns) || 1);
    var grossFunds = buyerFinance.grossAvailable.value;
    var spendableFunds = buyerFinance.available.value;
    var funds = grossFunds === null || spendableFunds === null || currencyCommitments.status !== 'KNOWN'
      ? null : Math.max(0, spendableFunds - currencyCommitments.amount);
    var sellerActiveContracts = contractList(seller).filter(function (row) {
      return canonical(row.sellerCountryId) === seller && token(row.resourceId) === token(resourceId) && id(row.status) === 'ACTIVE';
    });
    Object.assign(result.decisionFactors, {
      exportableSupply: available, sellerStock: supplier.stock.value, sellerStrategicReserve: supplier.reserve.value,
      sellerDemandPerDay: dailyDemand, sellerDomesticBuffer: domesticBuffer,
      sellerActiveContractCommitments: obligations, sellerActiveContractCount: sellerActiveContracts.length,
      acceptedCompetingRequestQuantity: accepted.quantity, acceptedCompetingRequestCount: accepted.count,
      buyerAvailableForeignCurrency: funds, buyerGrossAvailableForeignCurrency: grossFunds,
      buyerReservedForeignCurrency: currencyCommitments.amount, buyerNationalReserveUsd: buyerFinance.nationalReserve.value,
      buyerCurrencyCommitments: currencyCommitments, buyerSettlementCost: buyerCost,
      observedSellerMarketPrice: marketPrice, buyerCurrencyCode: buyerFinance.currency.value,
      relationshipScore: rel, relationshipStatus: rel === null ? 'UNKNOWN' : 'KNOWN'
    });
    if (available === null || funds === null || buyerCost === null) {
      result.reason = available === null ? 'SELLER_EXPORTABLE_STOCK_OR_DOMESTIC_BUFFER_UNKNOWN' :
        funds === null ? currencyCommitments.status !== 'KNOWN' ? 'BUYER_FOREIGN_CURRENCY_COMMITMENTS_UNKNOWN' : 'BUYER_AVAILABLE_FOREIGN_CURRENCY_UNKNOWN' : 'CROSS_CURRENCY_SETTLEMENT_UNKNOWN';
      return result;
    }
    if (quantity <= 0 || price <= 0) { result.decision = 'REJECT'; result.reason = 'NON_POSITIVE_TRADE_TERMS'; return result; }
    var proposedQuantity = quantity, proposedPrice = price, adjustments = [];
    if (id(proposal.priceModel || 'FIXED') === 'MARKET_LINKED') {
      var linkedPriceEvidence = supplier.expectedPrice;
      if (!linkedPriceEvidence || linkedPriceEvidence.status !== 'KNOWN' || num(linkedPriceEvidence.value) === null)
        return Object.assign(result, { reason: 'MARKET_LINKED_PRICE_NOT_CLEARED' });
      proposedPrice = Number((num(linkedPriceEvidence.value) * (1 + (num(proposal.marketAdjustmentPct) || 0) / 100)).toFixed(8));
    }
    if (available + 1e-8 < proposedQuantity) {
      if (available <= 0) { result.decision = 'REJECT'; result.reason = 'NO_EXPORTABLE_STOCK_AFTER_DOMESTIC_AND_CONTRACT_COMMITMENTS'; return result; }
      proposedQuantity = Math.min(proposedQuantity, available);
      adjustments.push('QUANTITY_REDUCED_TO_EXPORTABLE_STOCK');
    }
    var values = settlementValues(buyer, seller, proposedQuantity, proposedPrice, proposal);
    var neededFunds = num(values && values.buyerValue);
    if (neededFunds !== null && funds + 1e-8 < neededFunds) {
      var affordable = neededFunds > 0 ? proposedQuantity * funds / neededFunds : 0;
      if (affordable <= 1e-8) { result.decision = 'REJECT'; result.reason = 'BUYER_CANNOT_FINANCE_ANY_DELIVERY'; return result; }
      proposedQuantity = Math.min(proposedQuantity, affordable);
      adjustments.push('QUANTITY_REDUCED_TO_AVAILABLE_FOREIGN_CURRENCY');
    }
    if (!structuralResourceContract && marketPrice !== null && target === seller && proposedPrice < marketPrice * 0.95) {
      proposedPrice = marketPrice;
      adjustments.push('SELLER_COUNTERED_TO_OBSERVED_MARKET_FLOOR');
    } else if (!structuralResourceContract && marketPrice !== null && target === buyer && proposedPrice > marketPrice * 1.05) {
      proposedPrice = marketPrice;
      adjustments.push('BUYER_COUNTERED_TO_OBSERVED_SELLER_MARKET_LEVEL');
    }
    var buyerDemand = getProductDemand(buyer, resourceId);
    var targetDemand = getProductDemand(target, resourceId);
    var unmet = num(buyerDemand && buyerDemand.unmetDemand);
    var daily = num(buyerDemand && (buyerDemand.consumerDemandPerDay ?? buyerDemand.demandPerDay));
    var demandNeed = unmet !== null && unmet > 0 ? unmet : daily !== null ? daily * (num(proposal.intervalDays) || 30) : null;
    var demandScore = demandNeed === null ? 0.5 : clamp(demandNeed / Math.max(quantity, 1e-9), 0, 1);
    var supplyScore = clamp(available / Math.max(quantity, 1e-9), 0, 1);
    var scoredSettlement = settlementValues(buyer, seller, proposedQuantity, proposedPrice, proposal);
    buyerCost = num(scoredSettlement && scoredSettlement.buyerValue);
    var liquidityScore = buyerCost === null ? 0 : clamp(funds / Math.max(buyerCost, 1e-9), 0, 1);
    var priceScore = structuralResourceContract ? 1 : marketPrice === null ? 0.5 : target === buyer
      ? clamp(marketPrice / Math.max(proposedPrice, 1e-9), 0, 1)
      : clamp(proposedPrice / Math.max(marketPrice, 1e-9), 0, 1);
    var relationshipScore = rel === null ? 0.5 : rel;
    var partnerContracts = contractList(target).filter(function (row) { return canonical(row.partnerCountryId) === canonical(proposal.requestorCountryId); });
    var historyCompleted = partnerContracts.reduce(function (sum, row) { return sum + (num(row.completedDeliveries) || 0); }, 0);
    var historyFailed = partnerContracts.reduce(function (sum, row) { return sum + (num(row.failedDeliveries) || 0); }, 0);
    var reliabilityScore = historyCompleted + historyFailed > 0 ? clamp(historyCompleted / (historyCompleted + historyFailed), 0, 1) : 0.5;
    var relationshipHistoryScore = clamp(0.70 * relationshipScore + 0.30 * reliabilityScore + Math.min(partnerContracts.length, 5) * 0.02, 0, 1);
    var bilateralBalance = tradeBalance(target, canonical(proposal.requestorCountryId));
    var bilateralBalanceScore = 0.5;
    if (bilateralBalance && bilateralBalance.settledTransactionCount > 0) {
      if (target === buyer) bilateralBalanceScore = bilateralBalance.tradeBalance >= 0 ? 0.65 : 0.35;
      else bilateralBalanceScore = bilateralBalance.tradeBalance <= 0 ? 0.70 : 0.40;
    }
    var strategicScore = demandScore;
    var totalScore = structuralResourceContract
      ? 0.25 * supplyScore + 0.25 * liquidityScore + 0.25 * relationshipScore +
        0.10 * reliabilityScore + 0.10 * strategicScore + 0.05 * bilateralBalanceScore
      : 0.20 * supplyScore + 0.20 * liquidityScore + 0.20 * priceScore +
        0.15 * strategicScore + 0.10 * relationshipHistoryScore + 0.10 * bilateralBalanceScore + 0.05 * reliabilityScore;
    var alternativeEvidence = { status: 'UNKNOWN', betterSupplierCount: 0, competingBuyerCount: 0, bestAlternativePrice: null };
    if (!structuralResourceContract) {

    if (target === buyer) {
      var supplierOptions = null;
      try { supplierOptions = globalMarket()?.suppliers?.(resourceId, proposedQuantity, buyer) || null; } catch (_) {}
      if (Array.isArray(supplierOptions)) {
        var priceOptions = supplierOptions.filter(function (row) { return row && canonical(row.countryId) !== canonical(seller); })
          .map(function (row) {
            var value = null, buyerCost = null;
            try { value = num(globalMarket()?.localPrice?.(row.countryId, resourceId)); } catch (_) {}
            if (value !== null) {
              var converted = settlementValues(buyer, row.countryId, 1, value);
              buyerCost = num(converted && converted.buyerValue);
            }
            return { countryId: canonical(row.countryId), available: num(row.available), price: value,
              currency: tradeCurrency(row.countryId), buyerCost: buyerCost, buyerCurrency: tradeCurrency(buyer) };
          }).filter(function (row) { return row.price !== null && row.buyerCost !== null &&
            row.available !== null && row.available >= proposedQuantity; })
          .sort(function (a, b) { return a.buyerCost - b.buyerCost; });
        var proposalBuyerUnitCost = num(settlementValues(buyer, seller, 1, proposedPrice).buyerValue);
        alternativeEvidence = { status: priceOptions.length ? 'OBSERVED' : 'UNKNOWN',
          betterSupplierCount: proposalBuyerUnitCost === null ? 0 : priceOptions.filter(function (row) { return row.buyerCost < proposalBuyerUnitCost; }).length,
          competingBuyerCount: 0, bestAlternativePrice: priceOptions.length ? priceOptions[0].price : null,
          bestAlternativeBuyerCost: priceOptions.length ? priceOptions[0].buyerCost : null,
          buyerCostCurrency: tradeCurrency(buyer), suppliers: priceOptions.slice(0, 5) };
      }
    } else {
      var competing = [];
      countryIds().forEach(function (candidate) {
        if (candidate === canonical(target) || candidate === canonical(buyer)) return;
        var demand = getProductDemand(candidate, resourceId), pending = requestIdList(candidate).filter(function (row) {
          return canonical(row.targetCountryId || row.sellerCountryId) === canonical(seller) && token(row.resourceId) === token(resourceId) &&
            ['SENT','COUNTER_OFFERED','ACCEPTED','SETTLEMENT_PREPARING','PENDING_SETTLEMENT'].indexOf(id(row.status)) >= 0;
        });
        var unmetCandidate = num(demand && demand.unmetDemand);
        if (pending.length || unmetCandidate !== null && unmetCandidate > 0)
          competing.push({ countryId: candidate, unmetDemand: unmetCandidate, requests: pending.map(function (row) { return { quantity: num(row.quantity), unitPrice: num(row.unitPrice) }; }) });
      });
      var alternativeBuyerPrices = competing.reduce(function (values, row) {
        return values.concat((row.requests || []).map(function (request) { return num(request.unitPrice); }).filter(function (value) { return value !== null; }));
      }, []);
      alternativeEvidence = { status: competing.length ? 'OBSERVED' : 'UNKNOWN', betterSupplierCount: 0, competingBuyerCount: competing.length,
        bestAlternativePrice: null, bestAlternativeBuyerPrice: alternativeBuyerPrices.length ? Math.max.apply(null, alternativeBuyerPrices) : null, buyers: competing.slice(0, 8) };
    }
    if (target === buyer && alternativeEvidence.bestAlternativeBuyerCost !== null) {
      var currentBuyerUnitCost = num(settlementValues(buyer, seller, 1, proposedPrice).buyerValue);
      var sellerUnitFx = num(settlementValues(buyer, seller, 1, 1).buyerValue);
      if (currentBuyerUnitCost !== null && sellerUnitFx !== null && sellerUnitFx > 0 &&
          alternativeEvidence.bestAlternativeBuyerCost < currentBuyerUnitCost * 0.95) {
        proposedPrice = alternativeEvidence.bestAlternativeBuyerCost / sellerUnitFx;
        adjustments.push('COUNTERED_TO_BETTER_OBSERVED_ALTERNATIVE_SUPPLIER_PRICE');
        settlement = settlementValues(buyer, seller, proposedQuantity, proposedPrice);
        buyerCost = num(settlement && settlement.buyerValue);
      }
    }
    if (target === seller && alternativeEvidence.bestAlternativeBuyerPrice !== null && alternativeEvidence.bestAlternativeBuyerPrice > proposedPrice * 1.15) {
      result.decisionFactors = Object.assign(result.decisionFactors, { exportableSupply: available, buyerAvailableForeignCurrency: funds, buyerSettlementCost: buyerCost,
        observedSellerMarketPrice: marketPrice, buyerDemandPerInterval: demandNeed, alternativeMarketEvidence: alternativeEvidence,
        relationshipScore: rel, score: Number(totalScore.toFixed(4)), scoreBasis: 'DETERMINISTIC_MULTI_FACTOR' });
      result.decision = 'REJECT'; result.reason = 'BETTER_COMPETING_BUYER_OFFER_AVAILABLE'; result.confidence = 0.8;
      return result;
    }
    }
    result.decisionFactors = Object.assign(result.decisionFactors, {
      exportableSupply: available, buyerAvailableForeignCurrency: funds, buyerGrossAvailableForeignCurrency: grossFunds,
      buyerReservedForeignCurrency: currencyCommitments.amount, buyerNationalReserveUsd: buyerFinance.nationalReserve.value,
      buyerCurrencyCommitments: currencyCommitments, buyerSettlementCost: buyerCost,
      observedSellerMarketPrice: marketPrice, buyerDemandPerInterval: demandNeed,
      alternativeMarketEvidence: alternativeEvidence, relationshipScore: rel,
      existingPartnerAgreementCount: partnerContracts.length, partnerDeliveryReliability: reliabilityScore,
      relationshipHistoryScore: relationshipHistoryScore, bilateralTradeBalance: bilateralBalance, bilateralBalanceScore: bilateralBalanceScore,
      weights: { supply: 0.20, liquidity: 0.20, price: 0.20, buyerDemand: 0.15, relationshipHistory: 0.10, bilateralTradeBalance: 0.10, deliveryReliability: 0.05 },
      score: Number(totalScore.toFixed(4)), scoreBasis: 'DETERMINISTIC_MULTI_FACTOR_WITH_HISTORY_AND_BILATERAL_BALANCE',
      targetDomesticBalance: num(targetDemand && (targetDemand.domesticBalance ?? targetDemand.domesticBalanceQuantity ?? targetDemand.domesticSurplus)),
      targetDemandEvidence: targetDemand ? 'resource.demandRuntime.byResource' : null
    });
    if (adjustments.length) {
      result.decision = 'COUNTER';
      result.reason = adjustments.join(';');
      result.terms = Object.assign({}, proposal, { quantityPerDelivery: proposedQuantity, unitPrice: proposedPrice });
      result.confidence = 0.9;
      return result;
    }
    if (demandNeed !== null && demandNeed <= 0) {
      result.decision = 'REJECT'; result.reason = 'NO_OBSERVED_BUYER_DEMAND'; result.confidence = 0.8; return result;
    }
    if (totalScore >= 0.55) {
      result.decision = 'ACCEPT'; result.reason = 'COMMERCIAL_AND_ECONOMIC_TERMS_ACCEPTABLE'; result.terms = clone(proposal);
      result.confidence = marketPrice === null || demandNeed === null || rel === null ? 0.7 : 0.9;
    } else if (totalScore >= 0.35) {
      result.decision = 'COUNTER'; result.reason = 'ECONOMIC_RISK_REQUIRES_REVISED_TERMS';
      result.terms = Object.assign({}, proposal, { quantityPerDelivery: proposedQuantity, unitPrice: marketPrice || proposedPrice });
      result.confidence = 0.65;
    } else {
      result.decision = 'REJECT'; result.reason = 'EXPECTED_ECONOMIC_RETURN_BELOW_ACCEPTANCE_THRESHOLD';
      result.confidence = 0.8;
    }
    return result;
  }
  function evidenceValue(value, source) {
    if (value === null || value === undefined || !Number.isFinite(Number(value)))
      return { status: 'UNKNOWN', value: null, source: null };
    return { status: 'KNOWN', value: Number(value), source: source || null };
  }
  function countryInvestmentEvidence(country) {
    var finance = bucket(country, 'finance') || {};
    var root = finance.omegaFinance && finance.omegaFinance.governmentInvestmentV1;
    if (!root || !Array.isArray(root.proposals) || !Array.isArray(root.fundingRequests) ||
        !Array.isArray(root.investments) || !Array.isArray(root.loans)) {
      return { status: 'UNKNOWN', value: null, source: null };
    }
    var terminal = ['REJECTED', 'DECLINED', 'CANCELLED', 'COMPLETED', 'SETTLED', 'REFUNDED'];
    var openProposals = root.proposals.filter(function (row) {
      return row && !terminal.includes(id(row.status));
    });
    var openFundingRequests = root.fundingRequests.filter(function (row) {
      return row && !terminal.includes(id(row.status));
    });
    var activeLoans = root.loans.filter(function (row) {
      return row && !['REPAID', 'CANCELLED', 'CLOSED'].includes(id(row.status)) &&
        (num(row.principalOutstandingUsd ?? row.outstandingPrincipalUsd) || 0) > 0.01;
    });
    var projects = bucket(country, 'resource');
    projects = projects && projects.industrialNetwork && projects.industrialNetwork.projects;
    var activeProjects = Array.isArray(projects) ? projects.filter(function (row) {
      return row && !['COMPLETED', 'CANCELLED', 'ABANDONED', 'REJECTED'].includes(id(row.status));
    }) : null;
    return {
      status: 'KNOWN',
      value: {
        openProposalCount: openProposals.length,
        openProposalAmountUsd: Number(openProposals.reduce(function (sum, row) {
          return sum + Math.max(0, num(row.amountUsd) || 0);
        }, 0).toFixed(2)),
        openFundingRequestCount: openFundingRequests.length,
        openFundingRequestAmountUsd: Number(openFundingRequests.reduce(function (sum, row) {
          return sum + Math.max(0, num(row.amountUsd) || 0);
        }, 0).toFixed(2)),
        activeInvestmentPositionCount: root.investments.length,
        activeProjectCount: activeProjects === null ? null : activeProjects.length,
        activeGovernmentLoanCount: activeLoans.length,
        outstandingGovernmentLoanPrincipalUsd: Number(activeLoans.reduce(function (sum, row) {
          return sum + Math.max(0, num(row.principalOutstandingUsd ?? row.outstandingPrincipalUsd) || 0);
        }, 0).toFixed(2))
      },
      source: 'finance.omegaFinance.governmentInvestmentV1 plus resource.industrialNetwork.projects'
    };
  }
  function worldBankDebtEvidence(country) {
    var banking = state().governmentBanking || {};
    var bank = banking.worldBankLending;
    if (!bank || !bank.loansByCountry || typeof bank.loansByCountry !== 'object' || Array.isArray(bank.loansByCountry) ||
        !bank.insolvencyByCountry || typeof bank.insolvencyByCountry !== 'object' || Array.isArray(bank.insolvencyByCountry) ||
        !Array.isArray(bank.restructuringProposals)) return { status: 'UNKNOWN', value: null, source: null };
    var loanEntry = mapEntry(bank.loansByCountry, country);
    var loans = loanEntry.found && Array.isArray(loanEntry.value) ? loanEntry.value : [];
    if (loanEntry.found && !Array.isArray(loanEntry.value)) return { status: 'UNKNOWN', value: null, source: null };
    var active = loans.filter(function (row) {
      return row && !['REPAID', 'CANCELLED', 'CLOSED'].includes(id(row.status)) &&
        ((num(row.outstandingPrincipalUsd) || 0) > 0.01 ||
          (num(row.accruedInterestUsd) || 0) > 0.01 || (num(row.arrearsUsd) || 0) > 0.01);
    });
    var insolvency = mapEntry(bank.insolvencyByCountry, country);
    var workouts = bank.restructuringProposals.filter(function (row) {
      return row && canonical(row.countryCode || row.countryId) === canonical(country);
    });
    return {
      status: 'KNOWN',
      value: {
        activeLoanCount: active.length,
        outstandingPrincipalUsd: Number(active.reduce(function (sum, row) {
          return sum + Math.max(0, num(row.outstandingPrincipalUsd) || 0);
        }, 0).toFixed(2)),
        accruedInterestAndArrearsUsd: Number(active.reduce(function (sum, row) {
          return sum + Math.max(0, num(row.accruedInterestUsd) || 0) +
            Math.max(0, num(row.arrearsUsd) || 0);
        }, 0).toFixed(2)),
        insolvencyStatus: insolvency.found && insolvency.value ? id(insolvency.value.status) : 'NONE_RECORDED',
        restructuringProposalCount: workouts.length,
        latestRestructuringStatus: workouts.length ? id(workouts[workouts.length - 1].status) : 'NONE_RECORDED'
      },
      source: 'governmentBanking.worldBankLending.loansByCountry, insolvencyByCountry and restructuringProposals'
    };
  }
  function finalizeProposalReview(country, proposal, review) {
    var result = clone(review || {});
    var factors = result.decisionFactors && typeof result.decisionFactors === 'object' ? result.decisionFactors : {};
    var target = canonical(country), buyer = canonical(proposal && proposal.buyerCountryId),
      seller = canonical(proposal && proposal.sellerCountryId), resourceId = String(proposal && proposal.resourceId || '');
    var targetDemand = target && resourceId ? getProductDemand(target, resourceId) : null;
    var industrialRaw = targetDemand ? (targetDemand.factoryDemandPerDay ??
      targetDemand.industrialDemandPerDay ?? targetDemand.factoryInputDemandPerDay ??
      (targetDemand.byIndustry && targetDemand.byIndustry.factory)) : null;
    var industrialDemand = num(industrialRaw);
    var domesticBalance = num(factors.targetDomesticBalance ?? (targetDemand &&
      (targetDemand.domesticBalance ?? targetDemand.domesticBalanceQuantity ?? targetDemand.domesticSurplus)));
    var criticality = targetDemand && (targetDemand.isCriticalImport ?? targetDemand.criticalImport ??
      targetDemand.isCritical ?? targetDemand.criticality);
    var criticalKnown = typeof criticality === 'boolean' || typeof criticality === 'string' ||
      (criticality !== null && criticality !== undefined && Number.isFinite(Number(criticality)));
    var alternative = factors.alternativeMarketEvidence;
    var financeCountry = buyer ? bucket(buyer, 'finance') || {} : {};
    var reserveState = financeCountry.omegaFinance && financeCountry.omegaFinance.nationalReserve;
    var reserveStatus = buyer ? (readFinance(buyer).nationalReserveStatus || 'UNKNOWN') : 'UNKNOWN';
    var reserveValue = num(factors.buyerNationalReserveUsd);
    var commitmentsKnown = num(factors.sellerActiveContractCommitments) !== null ||
      num(factors.sellerActiveContractCount) !== null;
    var competitorCount = num(factors.acceptedCompetingRequestCount);
    var competitorQuantity = num(factors.acceptedCompetingRequestQuantity);
    var relationshipScore = num(factors.relationshipScore);
    var reliabilityScore = num(factors.partnerDeliveryReliability);
    var parties = Array.from(new Set([buyer, seller].filter(Boolean)));
    var investmentSnapshots = parties.map(function (countryId) {
      return { countryId: countryId, evidence: countryInvestmentEvidence(countryId) };
    });
    var investmentKnownCount = investmentSnapshots.filter(function (row) {
      return row.evidence.status === 'KNOWN';
    }).length;
    var investmentStatus = investmentKnownCount === parties.length && parties.length
      ? 'KNOWN' : investmentKnownCount ? 'PARTIAL' : 'UNKNOWN';
    var worldBankSnapshots = parties.map(function (countryId) {
      return { countryId: countryId, evidence: worldBankDebtEvidence(countryId) };
    });
    var worldBankKnownCount = worldBankSnapshots.filter(function (row) {
      return row.evidence.status === 'KNOWN';
    }).length;
    var worldBankStatus = worldBankKnownCount === parties.length && parties.length
      ? 'KNOWN' : worldBankKnownCount ? 'PARTIAL' : 'UNKNOWN';
    var supplierRows = alternative && Array.isArray(alternative.suppliers) ? alternative.suppliers : [];
    var distinctSupplierIds = Array.from(new Set(supplierRows.map(function (row) {
      return canonical(row && row.countryId);
    }).filter(Boolean)));
    var diversificationStatus = id(alternative && alternative.status) === 'OBSERVED' &&
      distinctSupplierIds.length ? 'KNOWN' : 'UNKNOWN';
    var diversificationValue = diversificationStatus === 'KNOWN' ? {
      observedAlternativeSupplierCount: distinctSupplierIds.length,
      observedAlternativeSuppliers: distinctSupplierIds,
      currentImportSupplierShareHhi: null,
      currentImportSupplierShareStatus: 'UNKNOWN'
    } : null;
    var alternativePriceStatus = id(alternative && alternative.status) === 'OBSERVED' &&
      (num(alternative.bestAlternativePrice) !== null ||
        num(alternative.bestAlternativeBuyerPrice) !== null ||
        num(alternative.bestAlternativeBuyerCost) !== null) ? 'KNOWN' : 'UNKNOWN';
    var reasoningFactors = {
      domesticBalance: evidenceValue(domesticBalance, 'resource.demandRuntime.byResource.domesticBalance'),
      factoryIndustrialDemand: evidenceValue(industrialDemand, 'resource.demandRuntime.byResource explicit factory/industrial demand'),
      exportCapacity: evidenceValue(factors.exportableSupply, 'resource.inventory minus domestic buffer and contract commitments'),
      existingContracts: commitmentsKnown
        ? { status: 'KNOWN', value: { activeContractCommitment: num(factors.sellerActiveContractCommitments),
            activeContractCount: num(factors.sellerActiveContractCount), partnerAgreementCount: num(factors.existingPartnerAgreementCount) },
            source: 'trade.bilateralContracts' }
        : { status: 'UNKNOWN', value: null, source: null },
      lendingInvestmentMegaprojectCommitments: {
        status: investmentStatus,
        value: investmentKnownCount ? investmentSnapshots : null,
        source: investmentKnownCount ? 'Finance-owned Government Investment and project state for buyer/seller countries' : null
      },
      reserveRebuilding: reserveStatus === 'KNOWN' && reserveState
        ? { status: 'KNOWN', value: {
            balanceUsd: reserveValue,
            coverageDays: num(reserveState.coverageDays),
            targetCoverageDays: num(reserveState.targetCoverageDays),
            reserveGapUsd: num(reserveState.reserveGapUsd),
            currentPeriodContributionUsd: num(reserveState.currentPeriodContributionUsd),
            lastContributionUsd: num(reserveState.lastContributionUsd),
            contributionTier: reserveState.selectedTier || null,
            reserveStatus: reserveState.status || null,
            rebuilding: (num(reserveState.reserveGapUsd) || 0) > 0
          }, source: 'finance.omegaFinance.nationalReserve' }
        : reserveStatus === 'NOT_APPLICABLE'
          ? { status: 'NOT_APPLICABLE', value: null, source: 'PLAYER_COUNTRY_HAS_NO_AUTOMATIC_NPC_RESERVE' }
          : { status: 'UNKNOWN', value: null, source: null },
      debtRestructuring: {
        status: worldBankStatus,
        value: worldBankKnownCount ? worldBankSnapshots : null,
        source: worldBankKnownCount ? 'governmentBanking.worldBankLending country loan and restructuring records' : null
      },
      diversification: {
        status: diversificationStatus, value: diversificationValue,
        source: diversificationStatus === 'KNOWN' ? 'OMEGA_GLOBAL_MARKET observed alternative suppliers' : null
      },
      criticalImports: criticalKnown
        ? { status: 'KNOWN', value: criticality, source: 'resource.demandRuntime.byResource criticality field' }
        : { status: 'UNKNOWN', value: null, source: null },
      competingRequests: competitorCount !== null || competitorQuantity !== null
        ? { status: 'KNOWN', value: { acceptedRequestCount: competitorCount, acceptedQuantity: competitorQuantity },
            source: 'bilateral commitments and pending trade requests' }
        : { status: 'UNKNOWN', value: null, source: null },
      priceAlternatives: alternativePriceStatus === 'KNOWN'
        ? { status: 'KNOWN', value: clone(alternative), source: 'Global Market observed supplier/competing-buyer prices' }
        : { status: 'UNKNOWN', value: null, source: null },
      fxLiquidity: num(factors.buyerAvailableForeignCurrency) !== null &&
        factors.buyerCurrencyCommitments && id(factors.buyerCurrencyCommitments.status) === 'KNOWN'
        ? { status: 'KNOWN', value: { spendableForeignCurrency: num(factors.buyerAvailableForeignCurrency),
            grossForeignCurrency: num(factors.buyerGrossAvailableForeignCurrency),
            reservedCommitments: num(factors.buyerReservedForeignCurrency), settlementCost: num(factors.buyerSettlementCost) },
            source: 'Finance spendable Treasury and Global Trade FX settlement' }
        : { status: 'UNKNOWN', value: null, source: null },
      relationshipReliability: relationshipScore !== null || reliabilityScore !== null
        ? { status: 'KNOWN', value: { relationshipScore: relationshipScore, deliveryReliability: reliabilityScore },
            source: 'Foreign Affairs relationship and bilateral delivery history' }
        : { status: 'UNKNOWN', value: null, source: null }
    };
    var missingData = Object.keys(reasoningFactors).filter(function (key) {
      return !['KNOWN', 'NOT_APPLICABLE'].includes(reasoningFactors[key].status);
    });
    var decision = id(result.decision || 'WAITING_DATA');
    var outcomeMap = { ACCEPT: 'ACCEPT', REJECT: 'REJECT', COUNTER: 'COUNTEROFFER',
      COUNTEROFFER: 'COUNTEROFFER', WAITING_DATA: 'MORE_INFORMATION', MORE_INFORMATION: 'MORE_INFORMATION' };
    var outcome = outcomeMap[decision] || 'MORE_INFORMATION';
    var reasonCode = String(result.reason || (decision === 'ACCEPT' ? 'COMMERCIAL_AND_ECONOMIC_TERMS_ACCEPTABLE' :
      decision === 'REJECT' ? 'COMMERCIAL_REVIEW_REJECTED' : decision === 'COUNTER' ? 'REVISED_TERMS_REQUIRED' : 'REQUIRED_EVIDENCE_UNKNOWN'));
    var explanations = {
      WAR_STATE_PROHIBITED: 'Trade cannot proceed while the countries are at war.',
      SANCTIONS_PROHIBIT_TRADE: 'Current sanctions prohibit this trade.',
      PROPOSAL_TERMS_INCOMPLETE: 'The proposal is missing required commercial terms.',
      SELLER_EXPORTABLE_STOCK_OR_DOMESTIC_BUFFER_UNKNOWN: 'Seller exportable stock or its domestic buffer is not verified.',
      BUYER_FOREIGN_CURRENCY_COMMITMENTS_UNKNOWN: 'Buyer foreign-currency commitments are not fully known.',
      BUYER_AVAILABLE_FOREIGN_CURRENCY_UNKNOWN: 'Buyer spendable foreign-currency balance is not verified.',
      CROSS_CURRENCY_SETTLEMENT_UNKNOWN: 'The cross-currency settlement amount cannot be verified.',
      NON_POSITIVE_TRADE_TERMS: 'Proposed quantity and unit price must both be positive.',
      NO_EXPORTABLE_STOCK_AFTER_DOMESTIC_AND_CONTRACT_COMMITMENTS: 'No exportable stock remains after domestic needs and existing commitments.',
      BUYER_CANNOT_FINANCE_ANY_DELIVERY: 'The buyer cannot finance a delivery using spendable funds.',
      BETTER_COMPETING_BUYER_OFFER_AVAILABLE: 'A better competing buyer offer is already available.',
      NO_OBSERVED_BUYER_DEMAND: 'No buyer demand is currently observed.',
      ECONOMIC_RISK_REQUIRES_REVISED_TERMS: 'Commercial risk requires revised terms.',
      EXPECTED_ECONOMIC_RETURN_BELOW_ACCEPTANCE_THRESHOLD: 'Expected commercial return is below the acceptance threshold.'
    };
    result.decisionContractVersion = '1.0.0';
    result.outcome = outcome;
    result.reasonCode = reasonCode;
    result.explanation = explanations[reasonCode] || reasonCode.replace(/_/g, ' ').replace(/;/g, '; ').toLowerCase();
    result.reasoningFactors = reasoningFactors;
    result.missingData = missingData;
    result.evidenceProvenance = {};
    Object.keys(reasoningFactors).forEach(function (key) {
      result.evidenceProvenance[key] = reasoningFactors[key].source || reasoningFactors[key].status;
    });
    result.evidenceSnapshot = {
      schemaVersion: 1, evaluatedCountryId: target, buyerCountryId: buyer, sellerCountryId: seller,
      evaluatedTurn: num(result.evaluatedTurn) ?? turn(), decision: result.decision, outcome: outcome,
      decisionFactors: clone(factors), reasoningFactors: clone(reasoningFactors), missingData: missingData.slice()
    };
    result.confidence = clamp(result.confidence, 0, 1) ?? 0.45;
    return result;
  }
  function evaluateProposal(country, proposal) {
    return finalizeProposalReview(country, proposal, evaluateProposalCore(country, proposal));
  }
  function publicReviewForCountry(review, viewerCountry, proposal) {
    var safe = clone(review || {});
    var viewer = canonical(viewerCountry), buyer = canonical(proposal && proposal.buyerCountryId);
    if (buyer && viewer && buyer !== viewer) {
      var factors = safe.decisionFactors && typeof safe.decisionFactors === 'object' ? safe.decisionFactors : {};
      ['buyerAvailableForeignCurrency', 'buyerGrossAvailableForeignCurrency',
        'buyerReservedForeignCurrency', 'buyerNationalReserveUsd'].forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(factors, key)) factors[key] = null;
      });
      if (Object.prototype.hasOwnProperty.call(factors, 'buyerCurrencyCommitments'))
        factors.buyerCurrencyCommitments = { status: 'PRIVATE', amount: null };
      safe.decisionFactors = factors;
      if (safe.reasoningFactors) {
        ['reserveRebuilding', 'fxLiquidity', 'lendingInvestmentMegaprojectCommitments', 'debtRestructuring'].forEach(function (key) {
          if (safe.reasoningFactors[key]) safe.reasoningFactors[key] = { status: 'PRIVATE', value: null, source: null };
        });
      }
      safe.privateEvidence = safe.privateEvidence || {};
      safe.privateEvidence.buyerTreasury = 'NOT_DISCLOSED_TO_COUNTERPARTY';
    }
    // Keep the evaluated country's competing offers and demand private.
    // A seller must not learn a buyer's alternative supplier quotations, while
    // a buyer must not learn a seller's competing buyer identities or bids.
    // Redact by the viewer's contractual role, rather than relying on which
    // side happened to be the evaluator. This also creates explicit empty
    // arrays when the private market source has no observations.
    var evaluator = canonical(proposal && proposal.targetCountryId);
    var seller = canonical(proposal && proposal.sellerCountryId);
    if (evaluator && viewer && evaluator !== viewer && safe.decisionFactors &&
        safe.decisionFactors.alternativeMarketEvidence) {
      var alternatives = safe.decisionFactors.alternativeMarketEvidence;
      if (viewer === seller) {
        alternatives.suppliers = [];
        alternatives.bestAlternativePrice = null;
        alternatives.bestAlternativeBuyerCost = null;
        alternatives.buyerCostCurrency = null;
        alternatives.competingSupplierQuoteDisclosure = 'PRIVATE';
        safe.decisionFactors.buyerDemandPerInterval = null;
      } else if (viewer === buyer) {
        alternatives.buyers = [];
        alternatives.bestAlternativeBuyerPrice = null;
        alternatives.competingBuyerBidDisclosure = 'PRIVATE';
      }
    }
    if (evaluator && viewer && evaluator !== viewer && safe.reasoningFactors) {
      ['competingRequests', 'priceAlternatives', 'diversification',
        'lendingInvestmentMegaprojectCommitments', 'debtRestructuring', 'reserveRebuilding', 'fxLiquidity'].forEach(function (key) {
        if (safe.reasoningFactors[key]) safe.reasoningFactors[key] = { status: 'PRIVATE', value: null, source: null };
      });
    }
    safe.evidenceSnapshot = Object.assign({}, safe.evidenceSnapshot || {}, {
      decisionFactors: clone(safe.decisionFactors || {}),
      reasoningFactors: clone(safe.reasoningFactors || {}),
      missingData: Array.isArray(safe.missingData) ? safe.missingData.slice() : []
    });
    return safe;
  }
  function publicEvaluateProposal(country, proposal) {
    // Public callers are the proposing country; never treat the target AI's
    // private treasury as evidence that should be returned to the proposer.
    var requester = proposal && proposal.requestorCountryId || country;
    return publicReviewForCountry(evaluateProposal(country, proposal), requester, proposal);
  }

  function upsertProposalHandler(kind) {
    return function (cmd, ctx) {
      var p = cmd && cmd.payload || {}, proposal = clone(p.proposal || {});
      if (!proposal.proposalId || !canonical(proposal.requestorCountryId) || !canonical(proposal.targetCountryId))
        return { accepted: false, reason: 'BILATERAL_PROPOSAL_IDENTITY_INVALID' };
      var key = kind === 'inbox' ? 'trade.bilateralProposalInbox' : 'trade.bilateralProposalOutbox';
      var prior = ctx.stateTransaction.get(key), rows = Array.isArray(prior) ? clone(prior) : [];
      var existing = rows.find(function (row) { return String(row.proposalId) === String(proposal.proposalId); });
      if (existing) {
        var same = hash([existing.requestorCountryId, existing.targetCountryId, existing.resourceId,
          existing.quantityPerDelivery, existing.unitPrice, existing.durationMonths]) ===
          hash([proposal.requestorCountryId, proposal.targetCountryId, proposal.resourceId,
            proposal.quantityPerDelivery, proposal.unitPrice, proposal.durationMonths]);
        return same ? { accepted: true, duplicate: true, proposal: clone(existing) } :
          { accepted: false, reason: 'BILATERAL_PROPOSAL_ID_COLLISION' };
      }
      if (kind === 'inbox' && canonical(ctx.countryId) !== canonical(proposal.targetCountryId))
        return { accepted: false, reason: 'BILATERAL_PROPOSAL_RECIPIENT_MISMATCH' };
      if (kind === 'outbox' && canonical(ctx.countryId) !== canonical(proposal.requestorCountryId))
        return { accepted: false, reason: 'BILATERAL_PROPOSAL_SENDER_MISMATCH' };
      rows.push(kind === 'inbox' ? Object.assign({}, proposal, { inboxStatus: 'PENDING' }) : proposal);
      ctx.stateTransaction.set(key, rows.slice(-MAX_PROPOSALS));
      return { accepted: true, proposalId: proposal.proposalId };
    };
  }
  function syncHandler(cmd, ctx) {
    var target = canonical(cmd && cmd.payload && cmd.payload.targetCountryId), player = canonical(ctx.countryId);
    var built = buildReport(player, target);
    if (!built.accepted) return built;
    var current = ctx.stateTransaction.get('trade.bilateralMarketIntelligence');
    var next = current && typeof current === 'object' ? clone(current) : {};
    next[target] = built.report;
    ctx.stateTransaction.set('trade.bilateralMarketIntelligence', next);
    return { accepted: true, report: clone(built.report) };
  }
  function reviewRecordHandler(cmd, ctx) {
    var p = cmd && cmd.payload || {}, prior = ctx.stateTransaction.get('trade.bilateralProposalInbox');
    var rows = Array.isArray(prior) ? clone(prior) : [];
    var index = rows.findIndex(function (row) { return String(row.proposalId) === String(p.proposalId); });
    if (index < 0) return { accepted: false, reason: 'BILATERAL_INBOX_PROPOSAL_NOT_FOUND' };
    rows[index].review = clone(p.review || {});
    rows[index].inboxStatus = String(p.inboxStatus || (p.review && p.review.decision === 'WAITING_DATA' ? 'PENDING' : p.review && p.review.decision) || 'PENDING');
    rows[index].lastReviewedTurn = turn();
    ctx.stateTransaction.set('trade.bilateralProposalInbox', rows);
    return { accepted: true, proposalId: p.proposalId };
  }
  function applyResponseHandler(cmd, ctx) {
    var p = cmd && cmd.payload || {}, prior = ctx.stateTransaction.get('trade.bilateralProposalOutbox');
    var rows = Array.isArray(prior) ? clone(prior) : [];
    var index = rows.findIndex(function (row) { return String(row.proposalId) === String(p.proposalId); });
    if (index < 0) return { accepted: false, reason: 'BILATERAL_OUTBOX_PROPOSAL_NOT_FOUND' };
    rows[index].decision = clone(p.review || {});
    rows[index].status = String(p.review && p.review.decision || 'WAITING_DATA');
    rows[index].counterTerms = p.review && p.review.decision === 'COUNTER' ? clone(p.review.terms || {}) : null;
    rows[index].lastResponseTurn = turn();
    ctx.stateTransaction.set('trade.bilateralProposalOutbox', rows);
    return { accepted: true, proposal: clone(rows[index]) };
  }
  function putContractHandler(cmd, ctx) {
    var p = cmd && cmd.payload || {}, contract = clone(p.contract || {});
    if (!contract.agreementId || !canonical(contract.partnerCountryId) || !canonical(ctx.countryId))
      return { accepted: false, reason: 'BILATERAL_CONTRACT_IDENTITY_INVALID' };
    var prior = ctx.stateTransaction.get('trade.bilateralContracts'), rows = Array.isArray(prior) ? clone(prior) : [];
    var index = rows.findIndex(function (row) { return String(row.agreementId) === String(contract.agreementId); });
    if (index >= 0) {
      var old = rows[index];
      if (old.proposalId !== contract.proposalId || old.resourceId !== contract.resourceId ||
          old.quantityPerDelivery !== contract.quantityPerDelivery || old.unitPrice !== contract.unitPrice)
        return { accepted: false, reason: 'BILATERAL_CONTRACT_ID_COLLISION' };
      rows[index] = Object.assign({}, old, contract);
    } else rows.push(contract);
    ctx.stateTransaction.set('trade.bilateralContracts', rows.slice(-MAX_PROPOSALS));
    return { accepted: true, contract: clone(contract), duplicate: index >= 0 };
  }
  function updateContractHandler(cmd, ctx) {
    var p = cmd && cmd.payload || {}, rows = recordArray({ rows: ctx.stateTransaction.get('trade.bilateralContracts') }, 'rows');
    var index = rows.findIndex(function (row) { return String(row.agreementId) === String(p.agreementId); });
    if (index < 0) return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_FOUND' };
    rows[index] = Object.assign({}, rows[index], clone(p.patch || {}), { updatedTurn: turn() });
    ctx.stateTransaction.set('trade.bilateralContracts', rows);
    return { accepted: true, contract: clone(rows[index]) };
  }
  function relationAdjustmentHandler(cmd, ctx) {
    var p = cmd && cmd.payload || {}, target = canonical(p.targetCountryId);
    if (!target) return { accepted: false, reason: 'RELATION_ADJUSTMENT_TARGET_REQUIRED' };
    var prior = ctx.stateTransaction.get('foreign.relationAdjustments');
    var map = prior && typeof prior === 'object' ? clone(prior) : {};
    var existing = Array.isArray(map[target]) ? map[target] : [];
    var adjustmentId = String(p.adjustmentId || '');
    if (existing.some(function (row) { return String(row.adjustmentId || '') === adjustmentId; }))
      return { accepted: true, duplicate: true };
    existing.push({ adjustmentId: adjustmentId, delta: num(p.delta), reason: p.reason || 'BILATERAL_TRADE_BREACH', turn: turn() });
    map[target] = existing.slice(-128);
    ctx.stateTransaction.set('foreign.relationAdjustments', map);
    return { accepted: true, targetCountryId: target, delta: num(p.delta) };
  }
  function recordPenaltyClaim(country, claim) {
    var raw = dispatch('trade', 'OMEGA_BILATERAL_RECORD_PENALTY_CLAIM', country, { claim: claim });
    return unwrap(raw);
  }
  function penaltyClaimHandler(cmd, ctx) {
    var claim = clone(cmd && cmd.payload && cmd.payload.claim || {});
    if (!claim.claimId || !claim.agreementId) return { accepted: false, reason: 'BILATERAL_PENALTY_CLAIM_ID_REQUIRED' };
    var prior = ctx.stateTransaction.get('trade.bilateralPenaltyClaims');
    var rows = Array.isArray(prior) ? clone(prior) : [];
    var found = rows.find(function (row) { return String(row.claimId) === String(claim.claimId); });
    if (found) return { accepted: true, duplicate: true, claim: clone(found) };
    rows.push(claim);
    ctx.stateTransaction.set('trade.bilateralPenaltyClaims', rows.slice(-MAX_PROPOSALS));
    return { accepted: true, claim: claim };
  }
  function putCurrencyProposalHandler(cmd, ctx) {
    var payload = cmd && cmd.payload || {}, proposal = clone(payload.proposal || {});
    var box = id(payload.box || 'INBOX') === 'OUTBOX' ? 'OUTBOX' : 'INBOX';
    var buyer = canonical(proposal.buyerCountryId), seller = canonical(proposal.sellerCountryId);
    var proposer = canonical(proposal.proposerCountryId), requiredFrom = canonical(proposal.acceptanceRequiredFrom);
    var expectedCounterparty = proposer === buyer ? seller : proposer === seller ? buyer : null;
    if (!proposal.proposalId || !proposal.agreementId || !buyer || !seller || buyer === seller ||
        !isPlayableCountry(buyer) || !isPlayableCountry(seller) ||
        !proposer || !isPlayableCountry(proposer) || !expectedCounterparty || requiredFrom !== expectedCounterparty ||
        !['PENDING_COUNTERPARTY_ACCEPTANCE','ACCEPTED','REJECTED'].includes(id(proposal.status)))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PROPOSAL_INVALID' };
    var commandCountry = canonical(ctx && ctx.countryId);
    var expectedBox = commandCountry === proposer ? 'OUTBOX' : commandCountry === expectedCounterparty ? 'INBOX' : null;
    if (box !== expectedBox)
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PROPOSAL_OWNER_OR_BOX_MISMATCH' };
    var path = box === 'OUTBOX' ? 'trade.bilateralCurrencyAgreementOutbox' : 'trade.bilateralCurrencyAgreementInbox';
    var prior = ctx.stateTransaction.get(path), rows = Array.isArray(prior) ? clone(prior) : [];
    var index = rows.findIndex(function (row) { return String(row.proposalId) === String(proposal.proposalId); });
    if (index >= 0) {
      var existing = rows[index];
      if (String(existing.agreementId) !== String(proposal.agreementId) ||
          canonical(existing.buyerCountryId) !== canonical(proposal.buyerCountryId) ||
          canonical(existing.sellerCountryId) !== canonical(proposal.sellerCountryId))
        return { accepted: false, reason: 'BILATERAL_CURRENCY_PROPOSAL_ID_COLLISION' };
      rows[index] = Object.assign({}, existing, proposal);
    } else rows.push(proposal);
    ctx.stateTransaction.set(path, rows.slice(-MAX_PROPOSALS));
    return { accepted: true, proposal: clone(proposal), box: box };
  }
  function putCurrencyAgreementHandler(cmd, ctx) {
    var agreement = clone(cmd && cmd.payload && cmd.payload.agreement || {});
    var buyer = canonical(agreement.buyerCountryId), seller = canonical(agreement.sellerCountryId);
    if (!agreement.agreementId || !buyer || !seller || buyer === seller ||
        !isPlayableCountry(buyer) || !isPlayableCountry(seller) ||
        !Array.isArray(agreement.acceptedBy) || !agreement.acceptedBy.includes(buyer) ||
        !agreement.acceptedBy.includes(seller) ||
        !['RATIFICATION_PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED'].includes(id(agreement.status)))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_AGREEMENT_INVALID' };
    if (!/^[A-Z]{3}$/.test(id(agreement.buyerCurrencyCode)) ||
        !/^[A-Z]{3}$/.test(id(agreement.sellerCurrencyCode)) ||
        num(agreement.buyerRateLocalPerUsd) === null || num(agreement.buyerRateLocalPerUsd) <= 0 ||
        num(agreement.sellerRateLocalPerUsd) === null || num(agreement.sellerRateLocalPerUsd) <= 0 ||
        num(agreement.effectiveTurn) === null || num(agreement.expiresTurn) === null ||
        num(agreement.expiresTurn) < num(agreement.effectiveTurn))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_TERMS_INVALID' };
    var paymentTerms = agreement.paymentTerms || {};
    var paymentDelay = num(paymentTerms.paymentDelayTurns ?? 0);
    if (id(paymentTerms.method || 'BANK_TRANSFER') !== 'BANK_TRANSFER' ||
        id(paymentTerms.timing || 'PER_TRANSACTION') !== 'PER_TRANSACTION' ||
        paymentDelay === null || !Number.isInteger(paymentDelay) || paymentDelay < 0 || paymentDelay > 365)
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PAYMENT_TERMS_UNSUPPORTED' };
    var country = canonical(ctx && ctx.countryId);
    var outbox = ctx.stateTransaction.get('trade.bilateralCurrencyAgreementOutbox');
    var inbox = ctx.stateTransaction.get('trade.bilateralCurrencyAgreementInbox');
    var proposalRows = (Array.isArray(outbox) ? outbox : []).concat(Array.isArray(inbox) ? inbox : []);
    var proposal = proposalRows.find(function (row) {
      return String(row.agreementId) === String(agreement.agreementId) &&
        String(row.proposalId) === String(agreement.proposalId);
    });
    if (!proposal || id(proposal.status) !== 'PENDING_COUNTERPARTY_ACCEPTANCE' ||
        canonical(proposal.buyerCountryId) !== buyer || canonical(proposal.sellerCountryId) !== seller ||
        canonical(proposal.proposerCountryId) !== canonical(agreement.proposerCountryId) ||
        canonical(proposal.acceptanceRequiredFrom) !== canonical(agreement.acceptanceRequiredFrom) ||
        hash(proposal.paymentTerms || {}) !== hash(agreement.paymentTerms || {}))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PENDING_PROPOSAL_MIRROR_REQUIRED' };
    if (id(agreement.status) === 'RATIFICATION_PENDING' &&
        (canonical(agreement.lastAcceptedBy) !== canonical(proposal.acceptanceRequiredFrom) ||
         !Array.isArray(agreement.acceptedBy) || !agreement.acceptedBy.includes(buyer) ||
         !agreement.acceptedBy.includes(seller)))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_COUNTERPARTY_ACCEPTANCE_REQUIRED' };
    var prior = ctx.stateTransaction.get('trade.bilateralCurrencyAgreements');
    var rows = Array.isArray(prior) ? clone(prior) : [];
    var index = rows.findIndex(function (row) { return String(row.agreementId) === String(agreement.agreementId); });
    if (id(agreement.status) === 'ACTIVE' &&
        (index < 0 || id(rows[index].status) !== 'RATIFICATION_PENDING' ||
         canonical(rows[index].lastAcceptedBy) !== canonical(proposal.acceptanceRequiredFrom)))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_ACTIVE_REQUIRES_TWO_SIDED_PENDING_RATIFICATION' };
    if (index >= 0) {
      var current = rows[index];
      var immutable = ['buyerCountryId','sellerCountryId','buyerCurrencyCode','sellerCurrencyCode',
        'buyerRateLocalPerUsd','sellerRateLocalPerUsd','effectiveTurn','expiresTurn','rateQuoteBasis'];
      if (immutable.some(function (key) { return String(current[key]) !== String(agreement[key]); }))
        return { accepted: false, reason: 'BILATERAL_CURRENCY_TERMS_IMMUTABLE' };
      if (hash(current.paymentTerms || {}) !== hash(agreement.paymentTerms || {}))
        return { accepted: false, reason: 'BILATERAL_CURRENCY_PAYMENT_TERMS_IMMUTABLE' };
      rows[index] = Object.assign({}, current, agreement);
    } else rows.push(agreement);
    ctx.stateTransaction.set('trade.bilateralCurrencyAgreements', rows.slice(-MAX_PROPOSALS));
    return { accepted: true, agreement: clone(agreement) };
  }
  function currencyCodeAvailable(code) {
    var value = id(code);
    if (!/^[A-Z]{3}$/.test(value)) return false;
    if (value === 'USD') return true;
    var fx = g.OmegaForexMonetaryEngine || g.Omega && g.Omega.ForexMonetaryEngine;
    if (!fx || typeof fx.getRate !== 'function') return false;
    var rate = num(fx.getRate(value, 'SIMULATION'));
    return rate !== null && rate > 0;
  }
  function getCurrencyAgreements(country) {
    var trade = bucket(canonical(country), 'trade') || {};
    return recordArray(trade, 'bilateralCurrencyAgreements');
  }
  function getCurrencyAgreementProposals(country) {
    var trade = bucket(canonical(country), 'trade') || {};
    return { outbox: recordArray(trade, 'bilateralCurrencyAgreementOutbox'),
      inbox: recordArray(trade, 'bilateralCurrencyAgreementInbox') };
  }
  function proposeCurrencyAgreement(proposerCountry, terms) {
    var proposer = canonical(proposerCountry), input = clone(terms || {});
    var buyer = canonical(input.buyerCountryId), seller = canonical(input.sellerCountryId);
    var buyerCode = id(input.buyerCurrencyCode), sellerCode = id(input.sellerCurrencyCode);
    var buyerRate = num(input.buyerRateLocalPerUsd), sellerRate = num(input.sellerRateLocalPerUsd);
    var paymentTerms = clone(input.paymentTerms || { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: 0 });
    var paymentDelayTurns = num(paymentTerms.paymentDelayTurns ?? 0);
    var effectiveTurn = num(input.effectiveTurn) ?? turn(), expiresTurn = num(input.expiresTurn);
    if (!buyer || !seller || buyer === seller || ![buyer, seller].includes(proposer))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PARTIES_INVALID' };
    if (![buyer, seller, proposer].every(isPlayableCountry))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_COUNTRY_NOT_IN_197_MANIFEST' };
    if (!currencyCodeAvailable(buyerCode) || !currencyCodeAvailable(sellerCode))
      return { accepted: false, reason: 'BILATERAL_CURRENCY_CODE_NOT_IN_FOREX_MARKET',
        buyerCode: buyerCode, sellerCode: sellerCode };
    if (buyerRate === null || buyerRate <= 0 || sellerRate === null || sellerRate <= 0 ||
        !Number.isInteger(effectiveTurn) || expiresTurn === null || !Number.isInteger(expiresTurn) ||
        effectiveTurn < turn() || expiresTurn <= effectiveTurn)
      return { accepted: false, reason: 'BILATERAL_CURRENCY_RATE_OR_TERM_INVALID' };
    if (id(paymentTerms.method || 'BANK_TRANSFER') !== 'BANK_TRANSFER' ||
        id(paymentTerms.timing || 'PER_TRANSACTION') !== 'PER_TRANSACTION' ||
        paymentDelayTurns === null || !Number.isInteger(paymentDelayTurns) || paymentDelayTurns < 0 || paymentDelayTurns > 365)
      return { accepted: false, reason: 'BILATERAL_CURRENCY_PAYMENT_TERMS_UNSUPPORTED' };
    paymentTerms = Object.assign({}, paymentTerms, { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: paymentDelayTurns });
    var agreementId = 'BCA-' + buyer + '-' + seller + '-' + turn() + '-' +
      hash([proposer, buyerCode, sellerCode, buyerRate, sellerRate, effectiveTurn, expiresTurn]);
    var proposalId = 'BCP-' + agreementId;
    var proposal = {
      schemaVersion: VERSION, proposalId: proposalId, agreementId: agreementId,
      proposerCountryId: proposer, buyerCountryId: buyer, sellerCountryId: seller,
      buyerCurrencyCode: buyerCode, sellerCurrencyCode: sellerCode,
      settlementMode: buyerCode === sellerCode ? 'COMMON_SETTLEMENT_CURRENCY' : 'RECIPROCAL_LOCAL_CURRENCIES',
      buyerRateLocalPerUsd: buyerRate, sellerRateLocalPerUsd: sellerRate,
      rateQuoteBasis: 'LOCAL_CURRENCY_PER_USD',
      rateReference: String(input.rateReference || 'MUTUALLY_ACCEPTED_BILATERAL_QUOTE'),
      rateReferenceTurn: num(input.rateReferenceTurn) ?? turn(),
      effectiveTurn: effectiveTurn, expiresTurn: expiresTurn,
      paymentTerms: clone(paymentTerms),
      acceptedBy: [proposer], status: 'PENDING_COUNTERPARTY_ACCEPTANCE',
      createdTurn: turn(), updatedTurn: turn(),
      acceptanceRequiredFrom: proposer === buyer ? seller : buyer
    };
    var target = proposer === buyer ? seller : buyer;
    var outbox = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', proposer,
      { box: 'OUTBOX', proposal: proposal }));
    if (!outbox || outbox.accepted !== true)
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_OUTBOX_WRITE_FAILED', detail: outbox };
    var inbox = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', target,
      { box: 'INBOX', proposal: proposal }));
    if (!inbox || inbox.accepted !== true)
      return { accepted: false, status: 'DELIVERY_PENDING', reason: 'CURRENCY_PROPOSAL_COUNTERPARTY_INBOX_WRITE_FAILED',
        proposalId: proposalId, outbox: outbox, inbox: inbox };
    emit('OMEGA_BILATERAL_CURRENCY_AGREEMENT_PROPOSED', proposer,
      { proposalId: proposalId, agreementId: agreementId, targetCountryId: target });
    return { accepted: true, status: proposal.status, proposal: proposal };
  }
  function acceptCurrencyAgreement(country, proposalIdValue) {
    var accepter = canonical(country), proposals = getCurrencyAgreementProposals(accepter);
    if (!isPlayableCountry(accepter)) return { accepted: false, reason: 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST' };
    var proposal = proposals.inbox.find(function (row) { return String(row.proposalId) === String(proposalIdValue); });
    if (!proposal) return { accepted: false, reason: 'CURRENCY_PROPOSAL_NOT_FOUND_IN_COUNTERPARTY_INBOX' };
    if (id(proposal.status) !== 'PENDING_COUNTERPARTY_ACCEPTANCE')
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_NOT_PENDING', status: proposal.status };
    var proposer = canonical(proposal.proposerCountryId), buyer = canonical(proposal.buyerCountryId), seller = canonical(proposal.sellerCountryId);
    if (!proposer || ![buyer, seller].includes(accepter) || accepter === proposer ||
        canonical(proposal.acceptanceRequiredFrom) !== accepter)
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_ACCEPTANCE_PARTY_MISMATCH' };
    if (![proposer, buyer, seller, accepter].every(isPlayableCountry))
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_COUNTRY_NOT_IN_197_MANIFEST' };
    if (turn() > num(proposal.expiresTurn))
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_EXPIRED' };
    var proposerOutbox = getCurrencyAgreementProposals(proposer).outbox.find(function (row) {
      return String(row.proposalId) === String(proposal.proposalId);
    });
    if (!proposerOutbox || hash(proposerOutbox) !== hash(proposal))
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_MIRROR_MISMATCH' };
    var acceptedBy = [buyer, seller].sort();
    var pending = Object.assign({}, clone(proposal), {
      status: 'RATIFICATION_PENDING', acceptedBy: acceptedBy,
      acceptedTurn: turn(), lastAcceptedBy: accepter, updatedTurn: turn()
    });
    var buyerPending = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', buyer, { agreement: pending }));
    if (!buyerPending || buyerPending.accepted !== true)
      return { accepted: false, reason: 'BUYER_CURRENCY_AGREEMENT_PERSISTENCE_FAILED', detail: buyerPending };
    var sellerPending = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', seller, { agreement: pending }));
    if (!sellerPending || sellerPending.accepted !== true)
      return { accepted: false, status: 'RATIFICATION_PENDING', reason: 'SELLER_CURRENCY_AGREEMENT_PERSISTENCE_FAILED',
        agreementId: pending.agreementId, detail: sellerPending };
    var active = Object.assign({}, pending, { status: 'ACTIVE', activatedTurn: turn(), updatedTurn: turn() });
    var buyerActive = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', buyer, { agreement: active }));
    if (!buyerActive || buyerActive.accepted !== true)
      return { accepted: false, status: 'RATIFICATION_PENDING', reason: 'BUYER_CURRENCY_AGREEMENT_ACTIVATION_PENDING', detail: buyerActive };
    var sellerActive = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', seller, { agreement: active }));
    if (!sellerActive || sellerActive.accepted !== true)
      return { accepted: false, status: 'RATIFICATION_PENDING', reason: 'SELLER_CURRENCY_AGREEMENT_ACTIVATION_PENDING', detail: sellerActive };
    var acceptedProposal = Object.assign({}, proposal, {
      status: 'ACCEPTED', acceptedBy: acceptedBy, acceptedTurn: turn(), updatedTurn: turn()
    });
    unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', proposer,
      { box: 'OUTBOX', proposal: acceptedProposal }));
    unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', accepter,
      { box: 'INBOX', proposal: acceptedProposal }));
    emit('OMEGA_BILATERAL_CURRENCY_AGREEMENT_ACTIVATED', accepter,
      { agreementId: active.agreementId, partnerCountryId: proposer,
        buyerCurrencyCode: active.buyerCurrencyCode, sellerCurrencyCode: active.sellerCurrencyCode,
        effectiveTurn: active.effectiveTurn, expiresTurn: active.expiresTurn });
    return { accepted: true, status: 'ACTIVE', agreement: active };
  }
  function resolveCurrencyAgreement(buyerCountry, sellerCountry, agreementIdValue) {
    var buyer = canonical(buyerCountry), seller = canonical(sellerCountry);
    if (!buyer || !seller || buyer === seller || !isPlayableCountry(buyer) || !isPlayableCountry(seller)) return null;
    var buyerRows = getCurrencyAgreements(buyer), sellerRows = getCurrencyAgreements(seller);
    var candidates = buyerRows.filter(function (row) {
      return (!agreementIdValue || String(row.agreementId) === String(agreementIdValue)) &&
        canonical(row.buyerCountryId) === buyer && canonical(row.sellerCountryId) === seller &&
        id(row.status) === 'ACTIVE' && Array.isArray(row.acceptedBy) &&
        row.acceptedBy.includes(buyer) && row.acceptedBy.includes(seller) &&
        turn() >= num(row.effectiveTurn) && turn() <= num(row.expiresTurn);
    }).filter(function (row) {
      var mirror = sellerRows.find(function (other) { return String(other.agreementId) === String(row.agreementId); });
      if (!mirror || id(mirror.status) !== 'ACTIVE') return false;
      var keys = ['agreementId','buyerCountryId','sellerCountryId','buyerCurrencyCode','sellerCurrencyCode',
        'buyerRateLocalPerUsd','sellerRateLocalPerUsd','effectiveTurn','expiresTurn','rateQuoteBasis'];
      return keys.every(function (key) { return String(mirror[key]) === String(row[key]); }) &&
        hash(mirror.paymentTerms || {}) === hash(row.paymentTerms || {});
    }).sort(function (a, b) {
      return num(b.effectiveTurn) - num(a.effectiveTurn) || num(b.createdTurn) - num(a.createdTurn);
    });
    return candidates.length ? clone(candidates[0]) : null;
  }
  function currentLocalPerUsd(currencyCode) {
    var code = id(currencyCode);
    if (!code) return null;
    if (code === 'USD') return 1;
    var fx = g.OmegaForexMonetaryEngine || g.Omega && g.Omega.ForexMonetaryEngine;
    if (!fx || typeof fx.getRate !== 'function') return null;
    var rate = num(fx.getRate(code, 'SIMULATION'));
    return rate !== null && rate > 0 ? rate : null;
  }
  function rejectCurrencyAgreement(country, proposalIdValue, reason) {
    var reviewer = canonical(country), inbox = getCurrencyAgreementProposals(reviewer);
    if (!isPlayableCountry(reviewer)) return { accepted: false, reason: 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST' };
    var proposal = inbox.inbox.find(function (row) {
      return String(row.proposalId) === String(proposalIdValue);
    });
    if (!proposal || id(proposal.status) !== 'PENDING_COUNTERPARTY_ACCEPTANCE')
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_NOT_PENDING' };
    var proposerCountry = canonical(proposal.proposerCountryId), buyerCountry = canonical(proposal.buyerCountryId), sellerCountry = canonical(proposal.sellerCountryId);
    if (proposerCountry === reviewer || ![proposerCountry, buyerCountry, sellerCountry, reviewer].every(isPlayableCountry) ||
        ![buyerCountry, sellerCountry].includes(reviewer) || canonical(proposal.acceptanceRequiredFrom) !== reviewer ||
        proposerCountry !== buyerCountry && proposerCountry !== sellerCountry)
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_REJECTION_PARTY_MISMATCH' };
    var proposer = canonical(proposal.proposerCountryId);
    var rejected = Object.assign({}, clone(proposal), {
      status: 'REJECTED', rejectionReason: String(reason || 'COUNTERPARTY_DECLINED'),
      reviewedBy: reviewer, reviewedTurn: turn(), updatedTurn: turn()
    });
    var outbox = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', proposer,
      { box: 'OUTBOX', proposal: rejected }));
    if (!outbox || outbox.accepted !== true)
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_REJECTION_OUTBOX_WRITE_FAILED', detail: outbox };
    var savedInbox = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', reviewer,
      { box: 'INBOX', proposal: rejected }));
    if (!savedInbox || savedInbox.accepted !== true)
      return { accepted: false, reason: 'CURRENCY_PROPOSAL_REJECTION_INBOX_WRITE_FAILED', detail: savedInbox };
    emit('OMEGA_BILATERAL_CURRENCY_AGREEMENT_REJECTED', reviewer, {
      proposalId: proposal.proposalId, agreementId: proposal.agreementId,
      partnerCountryId: proposer, reason: rejected.rejectionReason
    });
    return { accepted: true, status: 'REJECTED', proposal: rejected };
  }
  function evaluateCurrencyAgreementProposal(country, proposal) {
    var reviewer = canonical(country), proposer = canonical(proposal && proposal.proposerCountryId);
    var buyer = canonical(proposal && proposal.buyerCountryId), seller = canonical(proposal && proposal.sellerCountryId);
    if (!reviewer || !proposal || !proposer || buyer === seller || ![buyer, seller].includes(reviewer) ||
        proposer === reviewer || ![proposer, buyer, seller, reviewer].every(isPlayableCountry) ||
        ![buyer, seller].includes(proposer) || canonical(proposal.acceptanceRequiredFrom) !== reviewer)
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_PARTY_MISMATCH' };
    if (num(proposal.expiresTurn) === null || turn() > num(proposal.expiresTurn))
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_EXPIRED' };
    if (num(proposal.effectiveTurn) === null || num(proposal.effectiveTurn) < (num(proposal.createdTurn) ?? turn()) ||
        num(proposal.expiresTurn) <= num(proposal.effectiveTurn) || turn() > num(proposal.expiresTurn))
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_EFFECTIVE_TERM_INVALID' };
    var buyerCode = id(proposal.buyerCurrencyCode), sellerCode = id(proposal.sellerCurrencyCode);
    if (!currencyCodeAvailable(buyerCode) || !currencyCodeAvailable(sellerCode))
      return { decision: 'WAITING_DATA', reason: 'CURRENCY_PROPOSAL_FX_CURRENCY_UNAVAILABLE' };
    var buyerMarketRate = currentLocalPerUsd(buyerCode), sellerMarketRate = currentLocalPerUsd(sellerCode);
    var buyerQuote = num(proposal.buyerRateLocalPerUsd), sellerQuote = num(proposal.sellerRateLocalPerUsd);
    if (buyerMarketRate === null || sellerMarketRate === null || buyerQuote === null || sellerQuote === null)
      return { decision: 'WAITING_DATA', reason: 'CURRENCY_PROPOSAL_FX_RATE_UNOBSERVED' };
    if (buyerQuote <= 0 || sellerQuote <= 0)
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_FX_RATE_INVALID' };
    var buyerDrift = Math.abs(buyerQuote / buyerMarketRate - 1);
    var sellerDrift = Math.abs(sellerQuote / sellerMarketRate - 1);
    var maximumDrift = Math.max(buyerDrift, sellerDrift);
    var relationship = relationFor(reviewer, proposer);
    if (relationship && (relationship.war_state === true || relationship.sanctions === true))
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_BLOCKED_BY_WAR_OR_SANCTIONS',
        maximumFxDriftPct: maximumDrift * 100 };
    var trust = relationScore(relationship);
    if (maximumDrift > 0.12)
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_FX_QUOTE_OUTSIDE_12_PERCENT_MARKET_BAND',
        maximumFxDriftPct: maximumDrift * 100, relationshipScore: trust };
    if (trust !== null && trust < 0.35)
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_COUNTERPARTY_TRUST_TOO_LOW',
        maximumFxDriftPct: maximumDrift * 100, relationshipScore: trust };
    if (trust === null && maximumDrift > 0.02)
      return { decision: 'WAITING_DATA', reason: 'CURRENCY_PROPOSAL_RELATIONSHIP_EVIDENCE_UNAVAILABLE',
        maximumFxDriftPct: maximumDrift * 100 };
    if (maximumDrift > 0.05 && (trust === null || trust < 0.65))
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_FX_DRIFT_REQUIRES_STRONG_BILATERAL_TRUST',
        maximumFxDriftPct: maximumDrift * 100, relationshipScore: trust };
    var terms = proposal.paymentTerms || {};
    if (id(terms.method || 'BANK_TRANSFER') !== 'BANK_TRANSFER' ||
        id(terms.timing || 'PER_TRANSACTION') !== 'PER_TRANSACTION' ||
        num(terms.paymentDelayTurns ?? 0) === null || !Number.isInteger(num(terms.paymentDelayTurns ?? 0)) ||
        num(terms.paymentDelayTurns ?? 0) < 0 || num(terms.paymentDelayTurns ?? 0) > 365)
      return { decision: 'REJECT', reason: 'CURRENCY_PROPOSAL_PAYMENT_TERMS_UNSUPPORTED' };
    return {
      decision: 'ACCEPT', reason: 'MARKET_FX_AND_BILATERAL_RELATIONSHIP_WITHIN_ACCEPTANCE_POLICY',
      maximumFxDriftPct: maximumDrift * 100, buyerFxDriftPct: buyerDrift * 100,
      sellerFxDriftPct: sellerDrift * 100, relationshipScore: trust,
      reviewedTurn: turn(), policy: 'NPC_CURRENCY_AGREEMENT_REVIEW_V1'
    };
  }
  function processCurrencyAgreementInbox(country) {
    var reviewer = canonical(country), player = playerCountryId();
    if (!reviewer) return [];
    var rows = getCurrencyAgreementProposals(reviewer).inbox;
    var eligible = rows.filter(function (row) {
      return id(row.status) === 'PENDING_COUNTERPARTY_ACCEPTANCE' &&
        num(row.createdTurn) !== null && num(row.createdTurn) < turn();
    }).sort(function (a, b) {
      return num(a.createdTurn) - num(b.createdTurn) || String(a.proposalId).localeCompare(String(b.proposalId));
    });
    if (player && reviewer === player) return eligible.map(function (row) {
      return { proposalId: row.proposalId, status: 'PLAYER_DECISION_REQUIRED' };
    });
    if (!eligible.length) return [];
    var proposal = eligible[0], decision = evaluateCurrencyAgreementProposal(reviewer, proposal);
    if (decision.decision === 'WAITING_DATA')
      return [{ proposalId: proposal.proposalId, status: 'WAITING_DATA', reason: decision.reason }];
    if (decision.decision === 'REJECT') {
      var rejected = rejectCurrencyAgreement(reviewer, proposal.proposalId, decision.reason);
      return [{ proposalId: proposal.proposalId, status: rejected.accepted ? 'REJECTED' : 'FAILED',
        reason: decision.reason, result: rejected }];
    }
    var accepted = acceptCurrencyAgreement(reviewer, proposal.proposalId);
    return [{ proposalId: proposal.proposalId, status: accepted.accepted ? 'ACTIVE' : 'FAILED',
      reason: decision.reason, decision: decision, result: accepted }];
  }
  function activateContract(proposal, acceptedTerms) {
    var terms = Object.assign({}, clone(proposal), clone(acceptedTerms || {}));
    var seller = canonical(proposal.sellerCountryId), buyer = canonical(proposal.buyerCountryId);
    var durationMonths = num(terms.durationMonths), intervalDays = num(terms.intervalDays);
    var paymentSchedule = id(terms.paymentSchedule || 'PER_DELIVERY_ON_SETTLEMENT');
    var currencyAgreement = terms.currencyAgreementId ? resolveCurrencyAgreement(buyer, seller, terms.currencyAgreementId) : null;
    var paymentDelayTurns = currencyAgreement
      ? num(currencyAgreement.paymentTerms?.paymentDelayTurns ?? 0)
      : (num(terms.paymentDelayTurns) ?? 0);
    if (terms.currencyAgreementId && !currencyAgreement)
      return { accepted: false, reason: 'BILATERAL_CURRENCY_AGREEMENT_NOT_ACTIVE' };
    if (!seller || !buyer || seller === buyer || DURATION_MONTHS.indexOf(durationMonths) < 0 ||
        !num(terms.quantityPerDelivery) || num(terms.quantityPerDelivery) <= 0 ||
        !num(terms.unitPrice) || num(terms.unitPrice) <= 0 || intervalDays === null || intervalDays <= 0)
      return { accepted: false, reason: 'BILATERAL_CONTRACT_TERMS_INVALID' };
    if (paymentSchedule !== 'PER_DELIVERY_ON_SETTLEMENT')
      return { accepted: false, reason: 'UNSUPPORTED_PAYMENT_SCHEDULE' };
    if (paymentDelayTurns === null || !Number.isInteger(paymentDelayTurns) || paymentDelayTurns < 0 || paymentDelayTurns > 365)
      return { accepted: false, reason: 'BILATERAL_PAYMENT_DELAY_INVALID' };
    var agreementId = 'BTA-' + seller + '-' + buyer + '-' + (num(proposal.createdTurn) ?? turn()) + '-' + hash([proposal.proposalId, terms.resourceId]);
    var previousAgreementId = String(proposal.previousAgreementId || '').trim();
    var previousBuyerContract = null, previousSellerContract = null, previousRenewalError = null;
    if (previousAgreementId) {
      previousBuyerContract = contractList(buyer).find(function (row) { return String(row.agreementId) === previousAgreementId; }) || null;
      previousSellerContract = contractList(seller).find(function (row) { return String(row.agreementId) === previousAgreementId; }) || null;
      if (!previousBuyerContract || !previousSellerContract ||
          canonical(previousBuyerContract.partnerCountryId) !== seller || canonical(previousSellerContract.partnerCountryId) !== buyer ||
          token(previousBuyerContract.resourceId) !== token(terms.resourceId) || token(previousSellerContract.resourceId) !== token(terms.resourceId)) {
        return { accepted: false, reason: 'PREVIOUS_AGREEMENT_MIRROR_OR_PRODUCT_MISMATCH' };
      }
      [previousBuyerContract, previousSellerContract].forEach(function (row) {
        var status = id(row.status);
        if (row.currentRequestId) previousRenewalError = 'RENEWAL_BLOCKED_BY_PENDING_DELIVERY';
        else if (!['ACTIVE', 'AT_RISK', 'COMPLETED', 'EXPIRED'].includes(status) &&
            !(status === 'RENEWED' && String(row.supersededByAgreementId || '') === agreementId))
          previousRenewalError = 'PREVIOUS_AGREEMENT_NOT_RENEWABLE';
      });
      if (previousRenewalError) return { accepted: false, reason: previousRenewalError };
    }
    var durationTurns = monthsToTurns(durationMonths), intervalTurns = intervalToTurns(intervalDays);
    var deliveries = Math.max(1, Math.floor(durationTurns / intervalTurns));
    var contract = {
      schemaVersion: VERSION, agreementId: agreementId, proposalId: proposal.proposalId,
      buyerCountryId: buyer, sellerCountryId: seller,
      partnerCountryId: null, role: null,
      resourceId: String(terms.resourceId), quantityPerDelivery: num(terms.quantityPerDelivery),
      quantityTolerancePct: clamp(terms.quantityTolerancePct ?? 0, 0, 50),
      unitPrice: num(terms.unitPrice), currency: tradeCurrency(seller),
      invoiceCurrency: currencyAgreement ? id(currencyAgreement.sellerCurrencyCode) : 'USD',
      paymentCurrency: currencyAgreement ? id(currencyAgreement.buyerCurrencyCode) : 'USD',
      settlementCurrency: currencyAgreement && currencyAgreement.buyerCurrencyCode === currencyAgreement.sellerCurrencyCode
        ? id(currencyAgreement.buyerCurrencyCode) : (currencyAgreement ? 'BILATERAL' : 'USD'),
      currencyAgreementId: String(currencyAgreement?.agreementId || ''),
      settlementMode: currencyAgreement ? currencyAgreement.settlementMode : 'USD_DEFAULT',
      paymentDelayTurns: paymentDelayTurns,
      paymentTerms: currencyAgreement ? clone(currencyAgreement.paymentTerms || {}) : { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: paymentDelayTurns },
      buyerCurrencyCode: currencyAgreement ? id(currencyAgreement.buyerCurrencyCode) : 'USD',
      sellerCurrencyCode: currencyAgreement ? id(currencyAgreement.sellerCurrencyCode) : 'USD',
      buyerRateLocalPerUsd: currencyAgreement ? num(currencyAgreement.buyerRateLocalPerUsd) : 1,
      sellerRateLocalPerUsd: currencyAgreement ? num(currencyAgreement.sellerRateLocalPerUsd) : 1,
      paymentSchedule: paymentSchedule,
      paymentTiming: 'AT_EACH_DELIVERY_SETTLEMENT',
      contractPurpose: id(terms.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY' ? 'STRUCTURAL_RESOURCE_SUPPLY' : null,
      pricingPolicy: id(terms.pricingPolicy || '') || null,
      baselineUnitPriceUsd: num(proposal.baselineUnitPriceUsd),
      priceModel: id(terms.priceModel || 'FIXED'), marketAdjustmentPct: clamp(terms.marketAdjustmentPct ?? 0, -50, 100),
      priceHistory: [{ turn: turn(), unitPrice: num(terms.unitPrice), model: id(terms.priceModel || 'FIXED') }],
      durationMonths: durationMonths, durationTurns: durationTurns,
      intervalDays: intervalDays, intervalTurns: intervalTurns,
      terminationPenaltyPct: clamp(terms.terminationPenaltyPct ?? 0, 0, 100),
      relationshipPenaltyPoints: clamp(terms.relationshipPenaltyPoints, 0, 100),
      startTurn: turn(), endTurn: turn() + durationTurns,
      nextDeliveryTurn: turn() + intervalTurns,
      plannedDeliveryCount: deliveries, deliveredQuantity: 0, completedDeliveries: 0,
      currentRequestId: null, currentRequestUnitPrice: null, failedDeliveries: 0, deliveries: [],
      status: 'ACTIVE', renewalStatus: 'NOT_DUE', createdTurn: turn(), updatedTurn: turn(),
      termsProvenance: { source: 'BILATERAL_MUTUAL_ACCEPTANCE', proposalId: proposal.proposalId }
    };
    var treatyTerms = Object.assign({}, contract, { treatyType: 'BILATERAL_TRADE_AGREEMENT' });
    var mesh = interop();
    if (!mesh || typeof mesh.dispatchCommand !== 'function')
      return { accepted: false, reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    var buyerTreaty = dispatch('foreign', 'OMEGA_TREATY_ACTIVATE', buyer, {
      negotiationId: proposal.proposalId, targetCountryId: seller, terms: treatyTerms, treatyType: 'BILATERAL_TRADE_AGREEMENT'
    });
    var sellerTreaty = dispatch('foreign', 'OMEGA_TREATY_ACTIVATE', seller, {
      negotiationId: proposal.proposalId, targetCountryId: buyer, terms: treatyTerms, treatyType: 'BILATERAL_TRADE_AGREEMENT'
    });
    if (!succeeded(buyerTreaty) || !succeeded(sellerTreaty))
      return { accepted: false, status: 'RATIFICATION_PENDING', reason: 'BILATERAL_TREATY_TWO_SIDED_RATIFICATION_INCOMPLETE',
        buyerStatus: buyerTreaty && buyerTreaty.status, sellerStatus: sellerTreaty && sellerTreaty.status };
    var buyerContract = Object.assign({}, contract, { partnerCountryId: seller, role: 'BUYER' });
    var sellerContract = Object.assign({}, contract, { partnerCountryId: buyer, role: 'SELLER' });
    var buyerSaved = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CONTRACT', buyer, { contract: buyerContract }));
    var sellerSaved = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CONTRACT', seller, { contract: sellerContract }));
    if (!buyerSaved || buyerSaved.accepted !== true || !sellerSaved || sellerSaved.accepted !== true)
      return { accepted: false, status: 'CONTRACT_REPLICATION_PENDING', reason: 'BILATERAL_CONTRACT_TWO_SIDED_PERSISTENCE_INCOMPLETE',
        buyer: buyerSaved, seller: sellerSaved, agreementId: agreementId };
    if (previousAgreementId) {
      var renewalPatch = { status: 'RENEWED', renewalStatus: 'RENEWED', renewedTurn: turn(),
        endTurn: turn(), nextDeliveryTurn: null, supersededByAgreementId: agreementId };
      var priorBuyerUpdated = unwrap(dispatch('trade', 'OMEGA_BILATERAL_UPDATE_CONTRACT', buyer,
        { agreementId: previousAgreementId, patch: renewalPatch }));
      var priorSellerUpdated = unwrap(dispatch('trade', 'OMEGA_BILATERAL_UPDATE_CONTRACT', seller,
        { agreementId: previousAgreementId, patch: renewalPatch }));
      if (!priorBuyerUpdated || priorBuyerUpdated.accepted !== true || !priorSellerUpdated || priorSellerUpdated.accepted !== true)
        return { accepted: false, status: 'RENEWAL_FINALIZATION_PENDING', reason: 'PREVIOUS_AGREEMENT_NOT_SUPERSEDED_ON_BOTH_SIDES',
          agreementId: agreementId, previousAgreementId: previousAgreementId, buyer: priorBuyerUpdated, seller: priorSellerUpdated };
    }
    emit('OMEGA_BILATERAL_TRADE_AGREEMENT_ACTIVATED', buyer, { agreementId: agreementId, sellerCountryId: seller, proposalId: proposal.proposalId });
    emit('OMEGA_BILATERAL_TRADE_AGREEMENT_ACTIVATED', seller, { agreementId: agreementId, buyerCountryId: buyer, proposalId: proposal.proposalId });
    return { accepted: true, status: 'ACTIVE', contract: contract };
  }
  function emit(type, country, detail) {
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function')
        g.dispatchEvent(new g.CustomEvent(type, { detail: Object.assign({ countryId: canonical(country), simulationTurn: turn() }, clone(detail || {})) }));
    } catch (_) {}
  }
  function updateContract(country, agreementId, patch) {
    return unwrap(dispatch('trade', 'OMEGA_BILATERAL_UPDATE_CONTRACT', country, { agreementId: agreementId, patch: patch }));
  }
  function mirrorContract(country, partner, agreementId, patch) {
    updateContract(country, agreementId, patch);
    updateContract(partner, agreementId, patch);
  }
  function recordTerminationConsent(country, agreementId, agreed) {
    var c = canonical(country), contract = contractList(c).find(function (row) {
      return String(row.agreementId) === String(agreementId);
    });
    if (!contract) return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_FOUND' };
    if (!['ACTIVE', 'AT_RISK', 'RATIFICATION_PENDING'].includes(id(contract.status)))
      return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_ACTIVE' };
    if (contract.currentRequestId)
      return { accepted: false, reason: 'TERMINATION_BLOCKED_BY_PENDING_DELIVERY',
        agreementId: contract.agreementId, requestId: contract.currentRequestId };
    var partner = canonical(contract.partnerCountryId);
    if (!partner || c !== canonical(contract.buyerCountryId) && c !== canonical(contract.sellerCountryId))
      return { accepted: false, reason: 'TERMINATION_CONSENT_PARTY_MISMATCH' };
    var consents = Array.isArray(contract.terminationConsents) ?
      contract.terminationConsents.map(canonical).filter(Boolean) : [];
    consents = consents.filter(function (countryId) { return countryId !== c; });
    if (agreed === true) consents.push(c);
    consents = Array.from(new Set(consents)).sort();
    var patch = { terminationConsents: consents, terminationConsentTurn: turn() };
    // Consent is bilateral state: persist the same consent set to both country
    // mirrors so the second party can observe the first party's approval.
    var ownSaved = updateContract(c, contract.agreementId, patch);
    if (!ownSaved || ownSaved.accepted !== true)
      return { accepted: false, reason: 'TERMINATION_CONSENT_PERSISTENCE_FAILED', detail: ownSaved };
    var partnerSaved = updateContract(partner, contract.agreementId, patch);
    if (!partnerSaved || partnerSaved.accepted !== true) {
      var previousConsents = Array.isArray(contract.terminationConsents) ?
        contract.terminationConsents.map(canonical).filter(Boolean) : [];
      updateContract(c, contract.agreementId, {
        terminationConsents: previousConsents,
        terminationConsentTurn: num(contract.terminationConsentTurn)
      });
      return { accepted: false, reason: 'PARTNER_TERMINATION_CONSENT_PERSISTENCE_FAILED', detail: partnerSaved };
    }
    return { accepted: true, status: consents.indexOf(partner) >= 0 ? 'MUTUALLY_APPROVED' : agreed ? 'WAITING_FOR_PARTNER_CONSENT' : 'CONSENT_REVOKED',
      agreementId: contract.agreementId, consentedBy: consents };
  }
  function findImportRequest(country, requestId) {
    return requestIdList(country).find(function (row) { return String(row.requestId) === String(requestId); }) || null;
  }
  function automaticRenewalEligibility(country, contract) {
    var buyer = canonical(country), seller = canonical(contract.sellerCountryId || contract.partnerCountryId);
    var relationship = relationFor(buyer, seller), score = relationScore(relationship);
    if (!relationship || score === null) return { allowed: false, reason: 'RENEWAL_RELATIONSHIP_UNKNOWN' };
    if (relationship.war_state === true || relationship.sanctions === true || relationship.tradeEmbargo === true)
      return { allowed: false, reason: 'RENEWAL_TRADE_RESTRICTED' };
    if (score < 0.6) return { allowed: false, reason: 'RENEWAL_RELATIONSHIP_NOT_GOOD' };
    var market = globalMarket(), baseline = null;
    try { baseline = market && typeof market.baselinePrice === 'function' ? market.baselinePrice(contract.resourceId) : null; } catch (_) {}
    if (!baseline || baseline.status !== 'KNOWN' || baseline.numeraire !== 'USD' || num(baseline.price) === null)
      return { allowed: false, reason: 'RENEWAL_BASELINE_PRICE_UNKNOWN' };
    var previousBaselineUsd = num(contract.baselineUnitPriceUsd);
    if (previousBaselineUsd === null || num(baseline.price) > previousBaselineUsd + 1e-8)
      return { allowed: false, reason: previousBaselineUsd === null ? 'RENEWAL_PREVIOUS_BASELINE_PRICE_UNKNOWN' : 'RENEWAL_BASELINE_PRICE_INCREASED' };
    var marketLocalPrice = null;
    try { marketLocalPrice = market.localPriceFromUsd(seller, baseline.price); } catch (_) {}
    if (num(marketLocalPrice) === null || num(marketLocalPrice) <= 0)
      return { allowed: false, reason: 'RENEWAL_SELLER_CURRENCY_CONVERSION_UNKNOWN' };
    var supplier = readProduct(seller, { id: contract.resourceId });
    var production = supplier.production.status === 'KNOWN' ? num(supplier.production.value) : null;
    var demand = supplier.demandPerDay.status === 'KNOWN' ? num(supplier.demandPerDay.value) : null;
    var intervalDays = Math.max(1, num(contract.intervalDays) || 30);
    var contractedDaily = (num(contract.quantityPerDelivery) || 0) / intervalDays;
    if (production === null || demand === null || production - demand + 1e-8 < contractedDaily)
      return { allowed: false, reason: 'RENEWAL_SUPPLIER_SURPLUS_INSUFFICIENT' };
    var finance = readFinance(buyer), commitments = reservedBuyerCurrency(buyer, num(contract.intervalTurns) || 1);
    var settlement = settlementValues(buyer, seller, num(contract.quantityPerDelivery), num(marketLocalPrice), contract);
    var buyerAmount = num(settlement && settlement.buyerValue);
    if (finance.available.status !== 'KNOWN' || commitments.status !== 'KNOWN' || buyerAmount === null)
      return { allowed: false, reason: 'RENEWAL_BUYER_LIQUIDITY_UNKNOWN' };
    if (finance.available.value - commitments.amount + 1e-8 < buyerAmount)
      return { allowed: false, reason: 'RENEWAL_BUYER_LIQUIDITY_INSUFFICIENT' };
    return { allowed: true, baselinePrice: num(baseline.price), baselineUnitPrice: num(marketLocalPrice), relationshipScore: score };
  }
  function processContract(country, contract) {
    var c = canonical(country), partner = canonical(contract.partnerCountryId), role = id(contract.role);
    if (!isPlayableCountry(c) || !isPlayableCountry(partner))
      return { status: 'SKIPPED', reason: 'CONTRACT_PARTY_NOT_IN_197_COUNTRY_MANIFEST' };
    if (id(contract.status) === 'AT_RISK') {
      var retryTurn = num(contract.retryEligibleTurn);
      if (retryTurn === null || turn() < retryTurn) return { status: 'AT_RISK', retryEligibleTurn: retryTurn };
      var resumedPatch = { status: 'ACTIVE', nextDeliveryTurn: Math.min(num(contract.nextDeliveryTurn) || retryTurn, retryTurn), retryEligibleTurn: null };
      mirrorContract(c, partner, contract.agreementId, resumedPatch);
      contract = Object.assign({}, contract, resumedPatch);
    }
    if (id(contract.status) !== 'ACTIVE') return { status: 'SKIPPED' };
    if (role === 'BUYER' && contract.currentRequestId) {
      var request = findImportRequest(c, contract.currentRequestId);
      if (!request) return { status: 'WAITING', reason: 'CONTRACT_DELIVERY_REQUEST_NOT_FOUND' };
      var sellerMirror = contractList(partner).find(function (row) { return String(row.agreementId) === String(contract.agreementId); });
      if (!sellerMirror) {
        var partnerTreaty = mapEntry((bucket(partner, 'foreign') || {}).treaties || {}, c).value;
        if (!partnerTreaty || !['ACTIVE', 'IMPLEMENTED'].includes(id(partnerTreaty.status || partnerTreaty.stage)))
          return { status: 'BLOCKED', reason: 'SELLER_AGREEMENT_OR_TREATY_MIRROR_MISSING' };
        var sellerCopy = Object.assign({}, clone(contract), { partnerCountryId: c, role: 'SELLER' });
        var restored = unwrap(dispatch('trade', 'OMEGA_BILATERAL_PUT_CONTRACT', partner, { contract: sellerCopy }));
        if (!restored || restored.accepted !== true) return { status: 'WAITING', reason: 'SELLER_CONTRACT_MIRROR_RECOVERY_FAILED', detail: restored };
        sellerMirror = sellerCopy;
      }
      if (id(sellerMirror.status) !== 'ACTIVE' ||
          sellerMirror.currentRequestId && String(sellerMirror.currentRequestId) !== String(request.requestId))
        return { status: 'BLOCKED', reason: 'BUYER_SELLER_CONTRACT_STATE_MISMATCH' };
      var reservedRequestPrice = num(contract.currentRequestUnitPrice);
      if (reservedRequestPrice === null) {
        reservedRequestPrice = id(contract.priceModel || 'FIXED') === 'FIXED'
          ? num(contract.unitPrice) : null;
        if (reservedRequestPrice === null || reservedRequestPrice <= 0)
          return { status: 'BLOCKED', reason: 'CONTRACT_DELIVERY_PRICE_UNKNOWN' };
        var buyerPriceMirror = unwrap(dispatch('trade', 'OMEGA_BILATERAL_UPDATE_CONTRACT', c, {
          agreementId: contract.agreementId, patch: { currentRequestUnitPrice: reservedRequestPrice }
        }));
        if (!buyerPriceMirror || buyerPriceMirror.accepted !== true)
          return { status: 'WAITING', reason: 'BUYER_DELIVERY_PRICE_MIRROR_RECOVERY_FAILED' };
        contract = Object.assign({}, contract, { currentRequestUnitPrice: reservedRequestPrice });
      }
      if (!sellerMirror.currentRequestId || num(sellerMirror.currentRequestUnitPrice) === null) {
        var sellerRequestMirror = unwrap(dispatch('trade', 'OMEGA_BILATERAL_UPDATE_CONTRACT', partner, {
          agreementId: contract.agreementId, patch: { currentRequestId: request.requestId,
            currentRequestUnitPrice: reservedRequestPrice,
            lastRequestTurn: contract.lastRequestTurn || turn() }
        }));
        if (!sellerRequestMirror || sellerRequestMirror.accepted !== true)
          return { status: 'WAITING', reason: 'SELLER_DELIVERY_REQUEST_MIRROR_RECOVERY_FAILED' };
      }
      if (id(request.status) === 'SETTLED' && !contract.deliveries.some(function (row) { return row.requestId === request.requestId; })) {
        var actualQuantity = num(request.quantity) || 0;
        var tolerancePct = clamp(contract.quantityTolerancePct ?? 0, 0, 50) || 0;
        var minimumQuantity = (num(contract.quantityPerDelivery) || 0) * (1 - tolerancePct / 100);
        var maximumQuantity = (num(contract.quantityPerDelivery) || 0) * (1 + tolerancePct / 100);
        var withinTolerance = actualQuantity + 1e-8 >= minimumQuantity && actualQuantity <= maximumQuantity + 1e-8;
        var delivery = { requestId: request.requestId, settlementId: request.settlementId || null,
          quantity: actualQuantity, minAllowedQuantity: minimumQuantity, maxAllowedQuantity: maximumQuantity,
          withinTolerance: withinTolerance, unitPrice: num(request.unitPrice),
          settledTurn: num(request.settledTurn ?? request.turn) ?? turn(),
          resourceId: contract.resourceId, status: withinTolerance ? 'SETTLED' : 'SETTLED_OUTSIDE_TOLERANCE' };
        var nextDue = (num(contract.nextDeliveryTurn) || turn()) + (num(contract.intervalTurns) || 1);
        var completed = (num(contract.completedDeliveries) || 0) + 1;
        var priceHistory = (contract.priceHistory || []).concat([{ turn: delivery.settledTurn, unitPrice: delivery.unitPrice, requestId: delivery.requestId }]).slice(-128);
        var patch = { deliveries: (contract.deliveries || []).concat([delivery]).slice(-128),
          deliveredQuantity: (num(contract.deliveredQuantity) || 0) + delivery.quantity,
          completedDeliveries: completed, currentRequestId: null, currentRequestUnitPrice: null,
          nextDeliveryTurn: nextDue, priceHistory: priceHistory,
          lastDeliveryTurn: delivery.settledTurn, lastDeliveryStatus: delivery.status,
          lastToleranceResult: { withinTolerance: withinTolerance, minimumQuantity: minimumQuantity, maximumQuantity: maximumQuantity, actualQuantity: actualQuantity } };
        if (!withinTolerance) {
          patch.status = 'AT_RISK'; patch.retryEligibleTurn = nextDue;
          patch.lastFailureReason = 'DELIVERY_OUTSIDE_AGREED_QUANTITY_TOLERANCE';
        } else if (completed >= num(contract.plannedDeliveryCount)) patch.status = 'COMPLETED';
        mirrorContract(c, partner, contract.agreementId, patch);
        return { status: 'DELIVERY_SETTLED', requestId: request.requestId, agreementId: contract.agreementId };
      }
      if (['REJECTED', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(id(request.status))) {
        mirrorContract(c, partner, contract.agreementId, { currentRequestId: null, currentRequestUnitPrice: null, status: 'AT_RISK',
          failedDeliveries: (num(contract.failedDeliveries) || 0) + 1,
          lastDeliveryStatus: id(request.status), lastFailureReason: request.reason || request.stage || request.status,
          retryEligibleTurn: turn() + (num(contract.intervalTurns) || 1) });
        return { status: 'DELIVERY_FAILED', agreementId: contract.agreementId };
      }
      return { status: 'DELIVERY_PENDING', requestId: request.requestId };
    }
    if (turn() > num(contract.endTurn)) {
      mirrorContract(c, partner, contract.agreementId, { status: 'EXPIRED', expiredTurn: turn() });
      return { status: 'EXPIRED', agreementId: contract.agreementId };
    }
    if (turn() >= num(contract.endTurn) - (num(contract.intervalTurns) || 1) && contract.renewalStatus !== 'DUE') {
      mirrorContract(c, partner, contract.agreementId, { renewalStatus: 'DUE', renewalReviewTurn: turn() });
      emit('OMEGA_BILATERAL_TRADE_RENEWAL_DUE', c, { agreementId: contract.agreementId, partnerCountryId: partner, endTurn: contract.endTurn });
    }
    if (role === 'BUYER' && id(contract.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY' &&
        ['DUE', 'NOT_ELIGIBLE'].includes(id(contract.renewalStatus)) && !contract.renewalProposalId &&
        turn() >= (num(contract.renewalRetryTurn) || 0)) {
      var eligibility = automaticRenewalEligibility(c, contract);
      if (eligibility.allowed) {
        var renewed = renewContract(c, contract.agreementId, num(contract.durationMonths) || 36);
        if (renewed && renewed.accepted === true) {
          mirrorContract(c, partner, contract.agreementId, { renewalStatus: 'PROPOSED',
            renewalProposalId: renewed.proposal && renewed.proposal.proposalId || null,
            renewalProposedTurn: turn(), renewalBaselinePrice: eligibility.baselinePrice });
          return { status: 'RENEWAL_PROPOSED', agreementId: contract.agreementId,
            proposalId: renewed.proposal && renewed.proposal.proposalId || null };
        }
        mirrorContract(c, partner, contract.agreementId, { renewalStatus: 'DUE',
          renewalRetryTurn: turn() + Math.max(1, num(contract.intervalTurns) || 1),
          renewalLastFailureReason: renewed && renewed.reason || 'AUTOMATIC_RENEWAL_PROPOSAL_FAILED' });
        return { status: 'RENEWAL_RETRY_SCHEDULED', reason: renewed && renewed.reason || 'AUTOMATIC_RENEWAL_PROPOSAL_FAILED' };
      }
      mirrorContract(c, partner, contract.agreementId, { renewalStatus: 'NOT_ELIGIBLE',
        renewalLastFailureReason: eligibility.reason, renewalReviewedTurn: turn(),
        renewalRetryTurn: turn() + Math.max(1, num(contract.intervalTurns) || 1) });
      return { status: 'RENEWAL_NOT_ELIGIBLE', reason: eligibility.reason };
    }
    if (role !== 'BUYER') return { status: 'MONITORING' };
    if (turn() < (num(contract.retryEligibleTurn) || num(contract.nextDeliveryTurn) || 0)) return { status: 'NOT_DUE' };
    var trade = globalTrade();
    if (!trade || typeof trade.createRequest !== 'function') return { status: 'BLOCKED', reason: 'GLOBAL_TRADE_SETTLEMENT_AUTHORITY_UNAVAILABLE' };
    var sequence = (num(contract.completedDeliveries) || 0) + (num(contract.failedDeliveries) || 0) + 1;
    var requestId = String(contract.agreementId) + '-DELIVERY-' + String(sequence).padStart(4, '0');
    var deliveryUnitPrice = num(contract.unitPrice);
    if (id(contract.priceModel || 'FIXED') === 'MARKET_LINKED') {
      var linkedPrice = readProduct(contract.sellerCountryId, { id: contract.resourceId }).expectedPrice;
      if (!linkedPrice || linkedPrice.status !== 'KNOWN' || num(linkedPrice.value) === null)
        return { status: 'BLOCKED', reason: 'MARKET_LINKED_PRICE_NOT_CLEARED' };
      deliveryUnitPrice = Number((num(linkedPrice.value) * (1 + (num(contract.marketAdjustmentPct) || 0) / 100)).toFixed(8));
    }
    // Global Trade may review/authorize the request synchronously inside
    // createRequest(). Reserve the exact request ID on both contract mirrors
    // first, so seller-side BTA authorization can verify it atomically.
    var requestReservation = { currentRequestId: requestId, currentRequestUnitPrice: deliveryUnitPrice, lastDeliveryStatus: 'REQUESTING',
      lastRequestTurn: turn(), retryEligibleTurn: null, status: 'ACTIVE' };
    var buyerReservation = updateContract(c, contract.agreementId, requestReservation);
    if (!buyerReservation || buyerReservation.accepted !== true)
      return { status: 'WAITING', reason: 'BUYER_CONTRACT_DELIVERY_RESERVATION_FAILED', detail: buyerReservation };
    var sellerReservation = updateContract(partner, contract.agreementId, requestReservation);
    if (!sellerReservation || sellerReservation.accepted !== true) {
      updateContract(c, contract.agreementId, { currentRequestId: null, currentRequestUnitPrice: null, status: 'AT_RISK',
        lastFailureReason: 'SELLER_CONTRACT_DELIVERY_RESERVATION_FAILED',
        retryEligibleTurn: turn() + (num(contract.intervalTurns) || 1) });
      return { status: 'WAITING', reason: 'SELLER_CONTRACT_DELIVERY_RESERVATION_FAILED', detail: sellerReservation };
    }
    var created;
    try {
      created = trade.createRequest(c, {
        requestId: requestId, targetCountryId: contract.sellerCountryId, resourceId: contract.resourceId,
        quantity: contract.quantityPerDelivery, unitPrice: deliveryUnitPrice, currency: contract.currency,
        currencyAgreementId: contract.currencyAgreementId || undefined,
        paymentDelayTurns: num(contract.paymentDelayTurns) ?? 0,
        governmentContractId: contract.agreementId, source: 'OMEGA_BILATERAL_TRADE_AGREEMENT'
      });
    } catch (error) {
      created = { accepted: false, reason: String(error && error.message || error) };
    }
    if (!created || created.accepted !== true) {
      mirrorContract(c, partner, contract.agreementId, { currentRequestId: null, currentRequestUnitPrice: null, status: 'AT_RISK',
        lastFailureReason: created && created.reason || 'TRADE_REQUEST_CREATE_FAILED',
        failedDeliveries: (num(contract.failedDeliveries) || 0) + 1, retryEligibleTurn: turn() + (num(contract.intervalTurns) || 1) });
      return { status: 'DELIVERY_REQUEST_FAILED', reason: created && created.reason || 'TRADE_REQUEST_CREATE_FAILED' };
    }
    mirrorContract(c, partner, contract.agreementId, { lastDeliveryStatus: 'REQUESTED',
      lastRequestTurn: turn(), retryEligibleTurn: null, status: 'ACTIVE' });
    return { status: 'DELIVERY_REQUESTED', agreementId: contract.agreementId, requestId: requestId };
  }
  function processInbox(country) {
    var c = canonical(country), rows = recordArray(bucket(c, 'trade'), 'bilateralProposalInbox');
    var player = playerCountryId();
    var eligible = rows.map(function (row, index) { return { proposal: row, index: index }; })
      .filter(function (entry) {
        var row = entry.proposal;
        return isPlayableCountry(c) && isPlayableCountry(row.requestorCountryId) &&
          isPlayableCountry(row.targetCountryId) && isPlayableCountry(row.buyerCountryId) && isPlayableCountry(row.sellerCountryId) &&
          ['PENDING', 'WAITING_DATA', 'ACCEPT_PENDING_RATIFICATION'].includes(id(row.inboxStatus)) &&
          num(row.createdTurn) !== null && num(row.createdTurn) < turn();
      })
      .sort(function (a, b) {
        return num(a.proposal.createdTurn) - num(b.proposal.createdTurn) || a.index - b.index;
      });
    var playerQueue = [], npcQueue = [];
    eligible.forEach(function (entry) {
      var isPlayerRequest = !!player && c !== player && canonical(entry.proposal.requestorCountryId) === player;
      (isPlayerRequest ? playerQueue : npcQueue).push(entry);
    });
    var selected = [];
    if (playerQueue.length) selected.push(playerQueue.shift());
    if (npcQueue.length && selected.length < MAX_REVIEWS_PER_COUNTRY_TURN) selected.push(npcQueue.shift());
    while (selected.length < MAX_REVIEWS_PER_COUNTRY_TURN && (playerQueue.length || npcQueue.length)) {
      if (npcQueue.length) selected.push(npcQueue.shift());
      else selected.push(playerQueue.shift());
    }
    var pending = selected.map(function (entry) { return entry.proposal; });
    var results = [];
    pending.forEach(function (proposal) {
      var recovering = id(proposal.inboxStatus) === 'ACCEPT_PENDING_RATIFICATION' && proposal.review && proposal.review.decision === 'ACCEPT';
      var review = recovering ? finalizeProposalReview(c, proposal, proposal.review) : evaluateProposal(c, proposal);
      review.reviewWaitTurns = Math.max(0, turn() - (num(proposal.createdTurn) || turn()));
      review.reviewQueuePolicy = 'PLAYER_FIRST_WITH_ONE_NPC_SLOT_WHEN_BOTH_QUEUES_WAIT';
      var inboxStatus = review.decision === 'WAITING_DATA' ? 'PENDING' : recovering ? 'ACCEPT_PENDING_RATIFICATION' : review.decision;
      var recorded = unwrap(dispatch('trade', 'OMEGA_BILATERAL_RECORD_REVIEW', c, {
        proposalId: proposal.proposalId, review: review, inboxStatus: inboxStatus
      }));
      if (!recorded || recorded.accepted !== true) {
        results.push({ proposalId: proposal.proposalId, status: 'FAILED', reason: recorded && recorded.reason || 'COUNTERPARTY_REVIEW_WRITE_FAILED' });
        return;
      }
      var proposerReview = publicReviewForCountry(review, proposal.requestorCountryId, proposal);
      var applied = unwrap(dispatch('trade', 'OMEGA_BILATERAL_APPLY_RESPONSE', proposal.requestorCountryId, {
        proposalId: proposal.proposalId, review: proposerReview
      }));
      if (!applied || applied.accepted !== true) {
        if (review.decision === 'ACCEPT') dispatch('trade', 'OMEGA_BILATERAL_RECORD_REVIEW', c, {
          proposalId: proposal.proposalId, review: review, inboxStatus: 'ACCEPT_PENDING_RATIFICATION'
        });
        results.push({ proposalId: proposal.proposalId, status: 'FAILED', reason: applied && applied.reason || 'PROPOSER_RESPONSE_WRITE_FAILED' });
        return;
      }
      if (review.decision === 'ACCEPT') {
        var activated = activateContract(proposal, review.terms);
        dispatch('trade', 'OMEGA_BILATERAL_RECORD_REVIEW', c, {
          proposalId: proposal.proposalId, review: review,
          inboxStatus: activated.accepted ? 'ACTIVE' : 'ACCEPT_PENDING_RATIFICATION'
        });
        results.push({ proposalId: proposal.proposalId, status: activated.status || 'ACCEPTED', activation: activated });
      } else results.push({ proposalId: proposal.proposalId, status: review.decision, reason: review.reason, terms: review.terms || null });
    });
    return results;
  }
  function processCountry(country) {
    var c = canonical(country);
    if (!c) return { status: 'SKIPPED', reason: 'BILATERAL_COUNTRY_ID_REQUIRED' };
    var roster = countryIds();
    if (!roster.length) return { status: 'WAITING_FOR_COUNTRY_ROSTER', reason: 'CANONICAL_197_COUNTRY_MANIFEST_NOT_READY' };
    if (roster.indexOf(c) < 0) return { status: 'SKIPPED', reason: 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST', countryId: c };
    var tokenKey = c + ':' + turn();
    if (processedTurns.has(tokenKey)) return { status: 'ALREADY_PROCESSED', countryId: c, turn: turn(), processed: 0 };
    processedTurns.add(tokenKey);
    if (processedTurns.size > 512) processedTurns.delete(processedTurns.values().next().value);
    var proposals = processInbox(c);
    var currencyAgreements = processCurrencyAgreementInbox(c);
    var contracts = contractList(c).filter(function (row) { return isPlayableCountry(row.partnerCountryId); })
      .slice(0, MAX_CONTRACTS_PER_COUNTRY_TURN);
    var contractResults = [];
    contracts.forEach(function (contract) { contractResults.push(processContract(c, contract)); });
    return { status: 'COMPLETED', countryId: c, turn: turn(), proposals: proposals,
      currencyAgreements: currencyAgreements, contracts: contractResults, automaticWorldRosterScan: false };
  }
  function acceptCounteroffer(country, proposalIdValue) {
    var c = canonical(country), rows = recordArray(bucket(c, 'trade'), 'bilateralProposalOutbox');
    var proposal = rows.find(function (row) { return String(row.proposalId) === String(proposalIdValue); });
    if (!proposal || id(proposal.status) !== 'COUNTER') return { accepted: false, reason: 'COUNTEROFFER_NOT_FOUND' };
    var terms = clone(proposal.counterTerms || {});
    var structuralResourceCounter = id(proposal.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY';
    var report = structuralResourceCounter ? { status: 'CURRENT', report: { snapshotId: 'BASELINE_STRUCTURAL_RESOURCE' } } : currentReport(c, proposal.targetCountryId);
    if (!structuralResourceCounter && report.status !== 'CURRENT') return { accepted: false, reason: 'MARKET_INTELLIGENCE_STALE', detail: report };
    var updated = Object.assign({}, proposal, terms, { marketSnapshotId: report.report && report.report.snapshotId || 'BASELINE_STRUCTURAL_RESOURCE' });
    var preview = previewProposal(c, Object.assign({}, updated, { direction: updated.direction }));
    if (!preview.canSend) return { accepted: false, reason: preview.reason, feasibility: preview };
    var activated = activateContract(updated, terms);
    if (activated.accepted) {
      var acceptedReview = { decision: 'ACCEPTED_COUNTER', terms: terms, acceptedTurn: turn() };
      dispatch('trade', 'OMEGA_BILATERAL_APPLY_RESPONSE', c, { proposalId: proposalIdValue, review: acceptedReview });
      dispatch('trade', 'OMEGA_BILATERAL_RECORD_REVIEW', proposal.targetCountryId, { proposalId: proposalIdValue, review: acceptedReview });
    }
    return activated;
  }
  function renewContract(country, agreementId, durationMonths) {
    var c = canonical(country), rows = contractList(c);
    var contract = rows.find(function (row) { return String(row.agreementId) === String(agreementId); });
    if (!contract) return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_FOUND' };
    var partner = canonical(contract.partnerCountryId);
    if (!isPlayableCountry(c) || !isPlayableCountry(partner))
      return { accepted: false, reason: 'CONTRACT_PARTY_NOT_IN_197_COUNTRY_MANIFEST' };
    if (contract.currentRequestId) return { accepted: false, reason: 'RENEWAL_BLOCKED_BY_PENDING_DELIVERY' };
    if (!['ACTIVE', 'AT_RISK', 'COMPLETED', 'EXPIRED'].includes(id(contract.status)))
      return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_RENEWABLE' };
    var direction = id(contract.role) === 'BUYER' ? 'IMPORT' : 'EXPORT';
    var structuralResourceContract = id(contract.contractPurpose) === 'STRUCTURAL_RESOURCE_SUPPLY';
    var renewalUnitPrice = num(contract.unitPrice);
    if (structuralResourceContract) {
      var market = globalMarket(), baseline = null;
      try { baseline = market && typeof market.baselinePrice === 'function' ? market.baselinePrice(contract.resourceId) : null; } catch (_) {}
      if (!baseline || baseline.status !== 'KNOWN' || baseline.numeraire !== 'USD' || num(baseline.price) === null)
        return { accepted: false, reason: 'RENEWAL_BASELINE_PRICE_UNKNOWN' };
      var previousBaselineUsd = num(contract.baselineUnitPriceUsd);
      if (previousBaselineUsd === null || num(baseline.price) > previousBaselineUsd + 1e-8)
        return { accepted: false, reason: previousBaselineUsd === null ? 'RENEWAL_PREVIOUS_BASELINE_PRICE_UNKNOWN' : 'RENEWAL_BASELINE_PRICE_INCREASED' };
      try { renewalUnitPrice = market.localPriceFromUsd(partner, baseline.price); } catch (_) { renewalUnitPrice = null; }
      if (num(renewalUnitPrice) === null || num(renewalUnitPrice) <= 0)
        return { accepted: false, reason: 'RENEWAL_SELLER_CURRENCY_CONVERSION_UNKNOWN' };
      renewalUnitPrice = num(renewalUnitPrice);
    }
    var report = structuralResourceContract ? { status: 'CURRENT' } : currentReport(c, partner, true);
    if (!structuralResourceContract && report.status !== 'CURRENT') {
      var synced = syncMarket(c, partner);
      if (!synced || synced.accepted !== true) return { accepted: false, reason: 'RENEWAL_MARKET_SYNC_FAILED', detail: synced };
    }
    return createProposal(c, {
      targetCountryId: partner, direction: direction, resourceId: contract.resourceId,
      quantityPerDelivery: contract.quantityPerDelivery, unitPrice: renewalUnitPrice,
      baselineUnitPriceUsd: structuralResourceContract ? num(baseline.price) : null,
      priceModel: structuralResourceContract ? 'FIXED' : (contract.priceModel || 'FIXED'),
      contractPurpose: structuralResourceContract ? 'STRUCTURAL_RESOURCE_SUPPLY' : contract.contractPurpose || null,
      pricingPolicy: structuralResourceContract ? 'FIXED_GLOBAL_BASELINE' : contract.pricingPolicy || null,
      marketAdjustmentPct: structuralResourceContract ? 0 : (contract.marketAdjustmentPct || 0),
      durationMonths: durationMonths, intervalDays: contract.intervalDays,
      quantityTolerancePct: contract.quantityTolerancePct, terminationPenaltyPct: contract.terminationPenaltyPct,
      relationshipPenaltyPoints: contract.relationshipPenaltyPoints, previousAgreementId: contract.agreementId
    });
  }
  function terminateContract(country, agreementId, reason, options) {
    var c = canonical(country), opts = options || {};
    if (!isPlayableCountry(c)) return { accepted: false, reason: 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST' };
    var rows = contractList(c), contract = rows.find(function (row) { return String(row.agreementId) === String(agreementId); });
    if (!contract) return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_FOUND' };
    if (['TERMINATED', 'EXPIRED', 'RENEWED'].includes(id(contract.status)))
      return { accepted: true, duplicate: true, status: contract.status };
    if (!['ACTIVE', 'AT_RISK', 'RATIFICATION_PENDING'].includes(id(contract.status)))
      return { accepted: false, reason: 'BILATERAL_CONTRACT_NOT_ACTIVE' };
    if (contract.currentRequestId)
      return { accepted: false, reason: 'TERMINATION_BLOCKED_BY_PENDING_DELIVERY',
        agreementId: contract.agreementId, requestId: contract.currentRequestId };
    var partner = canonical(contract.partnerCountryId), buyer = canonical(contract.buyerCountryId), seller = canonical(contract.sellerCountryId);
    if (!isPlayableCountry(contract.partnerCountryId) || !isPlayableCountry(contract.buyerCountryId) || !isPlayableCountry(contract.sellerCountryId))
      return { accepted: false, reason: 'CONTRACT_PARTY_NOT_IN_197_COUNTRY_MANIFEST' };
    var remainingDeliveries = Math.max(0, (num(contract.plannedDeliveryCount) || 0) - (num(contract.completedDeliveries) || 0));
    var pct = num(contract.terminationPenaltyPct) || 0;
    var penaltyBase = remainingDeliveries * (num(contract.quantityPerDelivery) || 0) * (num(contract.unitPrice) || 0) * pct / 100;
    var relationship = relationFor(c, partner) || {};
    var verifiedForceMajeure = relationship.war_state === true || relationship.sanctions === true;
    if (opts.forceMajeure === true && !verifiedForceMajeure)
      return { accepted: false, reason: 'FORCE_MAJEURE_EVIDENCE_NOT_VERIFIED' };
    var consents = Array.isArray(contract.terminationConsents) ? contract.terminationConsents.map(canonical) : [];
    var mutual = opts.mutualAgreement === true && consents.indexOf(c) >= 0 && consents.indexOf(partner) >= 0;
    if (opts.mutualAgreement === true && !mutual)
      return { accepted: false, reason: 'MUTUAL_TERMINATION_REQUIRES_BOTH_PARTY_APPROVALS',
        agreementId: contract.agreementId, consentedBy: consents };
    var forceMajeure = opts.forceMajeure === true && verifiedForceMajeure;
    var penalty = { status: 'WAIVED', amount: 0, reason: forceMajeure ? 'VERIFIED_FORCE_MAJEURE' : mutual ? 'MUTUAL_TERMINATION' : 'NO_PENALTY_CLAUSE' };
    if (!forceMajeure && !mutual && penaltyBase > 0) {
      var trade = globalTrade(), values = settlementValues(buyer, seller, 1, penaltyBase, contract);
      var breakerIsSeller = c === seller;
      var debtor = c, creditor = partner;
      var debtorAmount = breakerIsSeller ? num(values.sellerValue) : num(values.buyerValue);
      var creditorAmount = breakerIsSeller ? num(values.buyerValue) : num(values.sellerValue);
      var claimId = 'BILAT-PENALTY-' + contract.agreementId;
      if (trade && num(debtorAmount) !== null && num(creditorAmount) !== null) {
        var debit = dispatch('finance', 'OMEGA_TRADE_FINANCE_DEBIT', debtor, {
          amount: debtorAmount, settlementId: claimId + '-DEBIT', reason: 'BILATERAL_AGREEMENT_EARLY_TERMINATION'
        });
        if (succeeded(debit)) {
          var credit = dispatch('finance', 'OMEGA_TRADE_FINANCE_CREDIT', creditor, {
            amount: creditorAmount, settlementId: claimId + '-CREDIT', reason: 'BILATERAL_AGREEMENT_TERMINATION_PENALTY'
          });
          if (succeeded(credit)) penalty = { status: 'PAID', claimId: claimId, amount: penaltyBase,
            debtorAmount: debtorAmount, creditorAmount: creditorAmount };
          else {
            dispatch('finance', 'OMEGA_TRADE_FINANCE_CREDIT', debtor, {
              amount: debtorAmount, settlementId: claimId + '-COMPENSATION', reason: 'BILATERAL_PENALTY_CREDIT_FAILED_REFUND'
            });
            penalty = { status: 'PENDING', claimId: claimId, reason: 'CREDITOR_PENALTY_CREDIT_FAILED' };
          }
        } else penalty = { status: 'PENDING', claimId: claimId, reason: debit && debit.reason || 'DEBTOR_PENALTY_DEBIT_FAILED' };
      } else penalty = { status: 'PENDING', claimId: claimId, reason: 'PENALTY_FX_OR_TREASURY_AUTHORITY_UNKNOWN' };
      recordPenaltyClaim(creditor, { claimId: claimId, agreementId: contract.agreementId, debtorCountryId: debtor,
        creditorCountryId: creditor, amount: penaltyBase, currency: contract.currency, status: penalty.status, createdTurn: turn() });
    }
    var patch = { status: 'TERMINATED', terminationTurn: turn(), terminationReason: reason || 'PARTY_TERMINATED',
      terminationAuthority: c, penaltyOutcome: penalty, forceMajeure: forceMajeure, mutualAgreement: mutual };
    mirrorContract(c, partner, contract.agreementId, patch);
    var relationPenalty = num(contract.relationshipPenaltyPoints);
    if (!forceMajeure && !mutual && relationPenalty !== null && relationPenalty > 0) {
      dispatch('foreign', 'OMEGA_BILATERAL_RELATION_ADJUSTMENT', c, {
        targetCountryId: partner, adjustmentId: 'BILAT-BREACH-' + contract.agreementId,
        delta: -relationPenalty, reason: 'BILATERAL_TRADE_AGREEMENT_BREACH'
      });
      dispatch('foreign', 'OMEGA_BILATERAL_RELATION_ADJUSTMENT', partner, {
        targetCountryId: c, adjustmentId: 'BILAT-BREACH-' + contract.agreementId,
        delta: -relationPenalty, reason: 'BILATERAL_TRADE_AGREEMENT_BREACH'
      });
    }
    dispatch('foreign', 'OMEGA_TREATY_TERMINATE', c, { targetCountryId: partner });
    dispatch('foreign', 'OMEGA_TREATY_TERMINATE', partner, { targetCountryId: c });
    emit('OMEGA_BILATERAL_TRADE_AGREEMENT_TERMINATED', c, { agreementId: contract.agreementId, partnerCountryId: partner, penalty: penalty });
    return { accepted: true, status: 'TERMINATED', agreementId: contract.agreementId, penalty: penalty };
  }
  function tradeBalance(country, partner, productId) {
    var c = canonical(country), p = canonical(partner);
    if (!c || !p || c === p) return { status: 'INVALID', countryId: c, partnerCountryId: p };
    var ledgers = [bucket(c, 'trade'), bucket(p, 'trade')], unique = new Map();
    ledgers.forEach(function (trade) {
      var rows = trade && trade.globalTradeLedger && trade.globalTradeLedger.settlements;
      (Array.isArray(rows) ? rows : []).forEach(function (row) {
        if (!row || id(row.status) !== 'SETTLED' || !row.settlementId) return;
        if (productId && token(row.resourceId) !== token(productId)) return;
        if (canonical(row.buyerCountryId) !== c && canonical(row.sellerCountryId) !== c) return;
        if (canonical(row.buyerCountryId) !== p && canonical(row.sellerCountryId) !== p) return;
        var key = String(row.settlementId);
        if (!unique.has(key)) unique.set(key, clone(row));
      });
    });
    var exports = 0, imports = 0, rows = [], years = {};
    unique.forEach(function (row) {
      var value = canonical(row.sellerCountryId) === c ? num(row.sellerValue) :
        canonical(row.buyerCountryId) === c ? num(row.buyerValue) : null;
      if (value === null) return;
      if (canonical(row.sellerCountryId) === c) exports += value;
      else if (canonical(row.buyerCountryId) === c) imports += value;
      var settledTurn = num(row.turn) === null ? turn() : num(row.turn);
      var currentDate = simulationDate();
      var settlementDate = currentDate ? new Date(currentDate.getTime() - Math.max(0, turn() - settledTurn) * 86400000) : null;
      var year = settlementDate && Number.isFinite(settlementDate.getTime()) ? settlementDate.getUTCFullYear() : Math.floor(settledTurn / 365) + 1;
      if (!years[year]) years[year] = { year: year, exports: 0, imports: 0, balance: 0, currency: tradeCurrency(c), yearBasis: settlementDate ? 'SIMULATION_CALENDAR_YEAR' : '365_DAY_SIMULATION_YEAR_FALLBACK' };
      if (canonical(row.sellerCountryId) === c) years[year].exports += value;
      else years[year].imports += value;
      rows.push({ settlementId: row.settlementId, requestId: row.requestId || null, resourceId: row.resourceId,
        quantity: num(row.quantity), turn: num(row.turn), direction: canonical(row.sellerCountryId) === c ? 'EXPORT' : 'IMPORT',
        value: value, currency: canonical(row.sellerCountryId) === c ? row.sellerCurrency || row.currency : row.buyerCurrency || row.currency });
    });
    var byYear = Object.keys(years).map(function (key) {
      var row = years[key]; return Object.assign({}, row, { balance: row.exports - row.imports });
    }).sort(function (a, b) { return a.year - b.year; });
    var contracts = contractList(c).filter(function (row) {
      return canonical(row.partnerCountryId) === p && ['ACTIVE', 'AT_RISK', 'RATIFICATION_PENDING'].includes(id(row.status));
    });
    var outstanding = contracts.reduce(function (sum, row) {
      var remaining = Math.max(0, (num(row.plannedDeliveryCount) || 0) - (num(row.completedDeliveries) || 0));
      return sum + remaining * (num(row.quantityPerDelivery) || 0);
    }, 0);
    return {
      status: 'OBSERVED_SETTLEMENTS_ONLY', countryId: c, partnerCountryId: p, currency: tradeCurrency(c),
      totalExportValue: exports, totalImportValue: imports, tradeBalance: exports - imports,
      tradePosition: exports > imports ? 'SURPLUS' : exports < imports ? 'DEFICIT' : 'BALANCED',
      settledTransactionCount: rows.length, settledRows: rows, annual: byYear,
      outstandingContractQuantity: outstanding,
      inTransitStatus: 'NOT_INFERRED_FROM_SETTLEMENT_LEDGER',
      source: 'DEDUPLICATED trade.globalTradeLedger.settlements; SETTLED ONLY'
    };
  }
  function globalTradeBalance(country) {
    var c = canonical(country), partners = new Map();
    if (!c) return { status: 'INVALID' };
    var own = bucket(c, 'trade'), rows = own && own.globalTradeLedger && own.globalTradeLedger.settlements;
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || id(row.status) !== 'SETTLED') return;
      var partner = canonical(row.sellerCountryId) === c ? canonical(row.buyerCountryId) : canonical(row.sellerCountryId);
      if (!partner) return;
      var balance = tradeBalance(c, partner);
      partners.set(partner, balance);
    });
    var exportValue = 0, importValue = 0;
    partners.forEach(function (row) { exportValue += row.totalExportValue; importValue += row.totalImportValue; });
    return { status: 'OBSERVED_SETTLEMENTS_ONLY', countryId: c, currency: tradeCurrency(c),
      totalExportValue: exportValue, totalImportValue: importValue, tradeBalance: exportValue - importValue,
      partnerCount: partners.size, partners: Array.from(partners.values()) };
  }
  function diagnostics() {
    var scheduler = g.Omega && g.Omega.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
    return { version: VERSION, handlersInstalled: installed.ready, handlersRegistered: installed.registered,
      handlerCount: installed.total, errors: clone(installed.errors), schedulerRegistered: typeof unregisterScheduler === 'function',
      scheduledTiers: ['PLAYER', 'ACTIVE', 'MACRO'], schedulerPriority: 70,
      onDemandMarketSync: true, maximumSnapshotAgeTurns: MAX_REPORT_AGE_TURNS,
      productCatalogAuthority: 'OMEGA_GLOBAL_MARKET.productCatalog', worldRosterScansOnTurn: false,
      schedulerAvailable: !!(scheduler && typeof scheduler.registerCountryHandler === 'function') };
  }
  function install() {
    var mesh = interop();
    if (!mesh || typeof mesh.registerCommandHandler !== 'function') {
      installed = { ready: false, registered: 0, total: 9, errors: ['MINISTRY_COMMAND_REGISTRY_UNAVAILABLE'] };
      return false;
    }
    var definitions = [
      ['OMEGA_BILATERAL_SYNC_MARKET', 'trade', syncHandler],
      ['OMEGA_BILATERAL_CREATE_PROPOSAL', 'trade', upsertProposalHandler('outbox')],
      ['OMEGA_BILATERAL_RECEIVE_PROPOSAL', 'trade', upsertProposalHandler('inbox')],
      ['OMEGA_BILATERAL_RECORD_REVIEW', 'trade', reviewRecordHandler],
      ['OMEGA_BILATERAL_APPLY_RESPONSE', 'trade', applyResponseHandler],
      ['OMEGA_BILATERAL_PUT_CONTRACT', 'trade', putContractHandler],
      ['OMEGA_BILATERAL_UPDATE_CONTRACT', 'trade', updateContractHandler],
      ['OMEGA_BILATERAL_RECORD_PENALTY_CLAIM', 'trade', penaltyClaimHandler],
      ['OMEGA_BILATERAL_PUT_CURRENCY_PROPOSAL', 'trade', putCurrencyProposalHandler],
      ['OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', 'trade', putCurrencyAgreementHandler],
      ['OMEGA_BILATERAL_RELATION_ADJUSTMENT', 'foreign', relationAdjustmentHandler]
    ];
    var report = { ready: false, registered: 0, total: definitions.length, errors: [] };
    definitions.forEach(function (row) {
      try {
        mesh.registerAction && mesh.registerAction(row[0], { actionId: row[0], stateOwnerMinistry: row[1], authority: 'OMEGA_BILATERAL_TRADE_AGREEMENT_V1' });
      } catch (_) {}
      try { mesh.registerCommandHandler(row[0], row[1], row[2]); report.registered++; }
      catch (error) { report.errors.push({ type: row[0], reason: String(error && error.message || error) }); }
    });
    installed = report;
    return report.ready = report.registered === report.total;
  }
  function installScheduler() {
    var scheduler = g.Omega && g.Omega.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
    if (!scheduler || typeof scheduler.registerCountryHandler !== 'function') return false;
    if (unregisterScheduler) return true;
    unregisterScheduler = scheduler.registerCountryHandler('omega.bilateral-trade-agreement.country-runtime', processCountry,
      { tiers: ['PLAYER', 'ACTIVE', 'MACRO'], priority: 70 });
    return typeof unregisterScheduler === 'function';
  }
  function init() {
    install();
    installScheduler();
    if (!g.__omegaBilateralTradeAgreementHook) {
      g.__omegaBilateralTradeAgreementHook = true;
      g.addEventListener && g.addEventListener('OMEGA_READY', function () { install(); installScheduler(); });
      g.addEventListener && g.addEventListener('OMEGA_GAME_SESSION_STARTED', function () { install(); installScheduler(); });
    }
    return diagnostics();
  }

  var API = Object.freeze({
    VERSION: VERSION,
    diagnostics: diagnostics,
    listPlayableCountryIds: countryIds,
    isPlayableCountry: isPlayableCountry,
    syncMarket: syncMarket,
    getMarketReport: getMarketReport,
    previewProposal: previewProposal,
    createProposal: createProposal,
    acceptCounteroffer: acceptCounteroffer,
    renewContract: renewContract,
    terminateContract: terminateContract,
    recordTerminationConsent: recordTerminationConsent,
    processCountry: processCountry,
    evaluateProposal: publicEvaluateProposal,
    getProposals: function (country) {
      var trade = bucket(country, 'trade') || {};
      return { outbox: recordArray(trade, 'bilateralProposalOutbox'), inbox: recordArray(trade, 'bilateralProposalInbox') };
    },
    getContracts: function (country) { return recordArray(bucket(country, 'trade'), 'bilateralContracts'); },
    proposeCurrencyAgreement: proposeCurrencyAgreement,
    acceptCurrencyAgreement: acceptCurrencyAgreement,
    rejectCurrencyAgreement: rejectCurrencyAgreement,
    evaluateCurrencyAgreementProposal: evaluateCurrencyAgreementProposal,
    processCurrencyAgreementInbox: processCurrencyAgreementInbox,
    resolveCurrencyAgreement: resolveCurrencyAgreement,
    getCurrencyAgreements: getCurrencyAgreements,
    getCurrencyAgreementProposals: getCurrencyAgreementProposals,
    getBilateralTradeBalance: tradeBalance,
    getGlobalTradeBalance: globalTradeBalance
  });
  g.Omega = g.Omega || {};
  g.Omega.BilateralTradeAgreementV1 = API;
  g.OmegaBilateralTradeAgreementV1 = API;
  try { init(); } catch (error) { g.OmegaBilateralTradeAgreementV1Error = String(error && error.message || error); }
})(typeof window !== 'undefined' ? window : globalThis);