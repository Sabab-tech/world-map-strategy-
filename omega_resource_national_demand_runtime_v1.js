/* OMEGA NATIONAL RESOURCE DEMAND BRAIN v1.0.0
 * Rule-driven demand forecasting, inventory-constrained domestic consumption,
 * shortage memory and evidence-gated opponent procurement.
 *
 * Quantities stay in each resource's existing runtime-native unit. This is a
 * gameplay simulation model, not a claim that all global source datasets share
 * one physical unit or one empirical consumption series.
 */
(function (g) {
  'use strict';

  var VERSION = '1.0.0';
  if (g.OmegaResourceNationalDemandRuntime && g.OmegaResourceNationalDemandRuntime.VERSION === VERSION) return;

  var populationData = null;
  var economyData = null;
  var preparePromise = null;
  var prepared = false;
  var prepareErrors = [];

  function finite(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      var parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function token(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function id(value) { return String(value == null ? '' : value).trim().toUpperCase(); }
  function clone(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    seen = seen || [];
    for (var i = 0; i < seen.length; i++) if (seen[i][0] === value) return seen[i][1];
    var result = Array.isArray(value) ? [] : {};
    seen.push([value, result]);
    Object.keys(value).forEach(function (key) {
      if (key === '__proto__' || key === 'constructor' || typeof value[key] === 'function' || value[key] === undefined) return;
      result[key] = clone(value[key], seen);
    });
    return result;
  }
  function state() { return g.Game && g.Game.state ? g.Game.state : (g.gameState || {}); }
  function canonical(value) {
    var raw=value&&typeof value==='object'
      ?(value.iso3||value.iso3Code||value.countryCode||value.countryId||value.code||value.name||value.id||value.canonicalId)
      :value;
    var direct=id(raw);
    if(/^[A-Z]{3}$/.test(direct))return direct;
    var bridge = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge ||
      (g.Omega && g.Omega.CanonicalIdentity);
    try {
      var row = bridge && typeof bridge.resolveCountry === 'function' ? bridge.resolveCountry(raw) : null;
      var source=row&&row.raw&&row.raw.raw||row&&row.raw&&row.raw.datasets&&row.raw.datasets['countries.json']||row&&row.raw||row||{};
      var iso3=source.iso3||source.iso3Code||row&&row.iso3||row&&row.iso3Code||
        (String(source.countryCode||'').trim().length===3?source.countryCode:null)||
        (String(row&&row.countryCode||'').trim().length===3?row.countryCode:null)||
        (String(source.countryId||'').trim().length===3?source.countryId:null)||
        (String(row&&row.countryId||'').trim().length===3?row.countryId:null);
      if(iso3&&/^[A-Z]{3}$/.test(id(iso3)))return id(iso3);
      var engineCountry=g.ResourceMinistryEngine?.normalizeCountryCode?.(raw);
      if(engineCountry&&/^[A-Z]{3}$/.test(id(engineCountry)))return id(engineCountry);
      if(row&&/^[A-Z]{3}$/.test(id(row.id)))return id(row.id);
      if(row&&/^[A-Z]{3}$/.test(id(row.canonicalId)))return id(row.canonicalId);
    } catch (_) {}
    return direct;
  }
  function currentTurn() {
    var s = state();
    var turn = finite(s && s.simulation && s.simulation.turn);
    if (turn === null) turn = finite(s && s.turn);
    if (turn === null) turn = finite(s && s.simulationTurn);
    if (turn === null) turn = finite(g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock && g.Omega.Simulation.clock.turn);
    return turn === null ? 0 : turn;
  }
  var readOnlyDemandSnapshotCache = new Map();
  var readOnlyDemandSnapshotCacheTurn = null;
  var readOnlyDemandSnapshotCountryVersions = Object.create(null);
  var readOnlyDemandSnapshotGlobalVersion = 0;
  var readOnlyDemandSnapshotMetrics = { hits: 0, misses: 0, invalidations: 0, eventInvalidations: 0 };
  var MAX_READ_ONLY_DEMAND_SNAPSHOTS = 197;
  function demandSnapshotInputs(countryId) {
    var resource = bucket(countryId, 'resource'), trade = bucket(countryId, 'trade'),
      economy = bucket(countryId, 'economy');
    var player = playerCountryId();
    var playerAssets = player && canonical(countryId) === player && economy
      ? economy.productionAssets : null;
    return [
      resource, resource && resource.inventory, resource && resource.consumption,
      resource && resource.production, resource && resource.demandRuntime,
      resource && resource.strategicReserve,
      trade, trade && trade.importRequests, trade && trade.marketPrice, trade && trade.marketPriceMeta,
      economy, playerAssets,
      bucket(countryId, 'population'), bucket(countryId, 'military'), bucket(countryId, 'foreign'),
      rules(), g.OmegaEconomicTransmissionRuntime || (g.Omega && g.Omega.EconomicTransmission)
    ];
  }
  function sameDemandSnapshotInputs(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (var i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
  }
  function invalidateDemandSnapshot(countryId) {
    if (countryId) {
      var cid = canonical(countryId);
      if (!cid) return;
      readOnlyDemandSnapshotCountryVersions[cid] = (readOnlyDemandSnapshotCountryVersions[cid] || 0) + 1;
      readOnlyDemandSnapshotCache.delete(cid);
    } else {
      readOnlyDemandSnapshotGlobalVersion++;
      readOnlyDemandSnapshotCache.clear();
    }
    readOnlyDemandSnapshotMetrics.invalidations++;
  }
  var READ_ONLY_DEMAND_INVALIDATION_EVENTS = [
    'OMEGA_RESOURCE_INVENTORY_CHANGED','OMEGA_RESOURCE_INVENTORY_RECONCILED',
    'OMEGA_RESOURCE_ECONOMY_UPDATED','OMEGA_RESOURCE_NATIONAL_DEMAND_UPDATED',
    'OMEGA_RESOURCE_EXTRACTION_COMPLETED','OMEGA_RESOURCE_DELIVERY_COMPLETED',
    'OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE','OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE',
    'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED','OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED',
    'OMEGA_FACTORY_CAPACITY_CHANGED','OMEGA_INDUSTRIAL_PRODUCTION_COMPLETED',
    'OMEGA_TRADE_REQUEST_CREATED','OMEGA_TRADE_REQUEST_ACCEPTED','OMEGA_TRADE_REQUEST_REJECTED',
    'OMEGA_TRADE_SHIPMENT_CREATED','OMEGA_TRADE_SETTLEMENT_COMPLETED',
    'OMEGA_FOREX_RATE_UPDATED','OMEGA_FOREX_MARKET_UPDATED','OMEGA_FX_RATE_UPDATED',
    'OMEGA_ECONOMIC_TRANSMISSION_UPDATED','OMEGA_MACRO_ECONOMY_UPDATED',
    'OMEGA_WAR_STATUS_UPDATED','OMEGA_DIPLOMATIC_RELATION_UPDATED'
  ];
  function onDemandSnapshotInputChanged(event) {
    var detail = event && event.detail || {}, payload = detail.payload && typeof detail.payload === 'object' ? detail.payload : {};
    var ids = [detail.countryId, detail.playerCountryId, detail.sourceCountryId, detail.buyerCountryId,
      detail.sellerCountryId, payload.countryId, payload.playerCountryId, payload.sourceCountryId,
      payload.buyerCountryId, payload.sellerCountryId].filter(Boolean);
    var unique = Array.from(new Set(ids.map(canonical).filter(Boolean)));
    if (!unique.length) {
      invalidateDemandSnapshot(null);
      readOnlyDemandSnapshotMetrics.eventInvalidations++;
      return;
    }
    unique.forEach(invalidateDemandSnapshot);
    readOnlyDemandSnapshotMetrics.eventInvalidations++;
  }

  function simulationTurnDays() {
    var s = state(), clock = g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock;
    var milliseconds = finite(clock && clock.stepDurationMs);
    if (milliseconds === null) milliseconds = finite(s && s.simulation && s.simulation.stepDurationMs);
    if (milliseconds === null) milliseconds = finite(rules().defaultTurnDurationMs);
    // Match the endowment runtime's daily fallback when no authoritative clock exists.
    if (milliseconds === null || milliseconds <= 0) milliseconds = 86400000;
    return Math.max(1 / 86400000, milliseconds / 86400000);
  }
  function bucket(countryId, domain) {
    var root = state()[domain];
    if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
    var wanted = canonical(countryId);
    if (root[wanted] && typeof root[wanted] === 'object') return root[wanted];
    var keys = Object.keys(root);
    for (var i = 0; i < keys.length; i++) {
      if (canonical(keys[i]) === wanted) return root[keys[i]];
    }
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
  function object(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : null; }
  function numericAt(root, paths) {
    for (var i = 0; i < paths.length; i++) {
      var value = finite(deep(root, paths[i]));
      if (value !== null && value >= 0) return { value: value, path: paths[i] };
    }
    return { value: null, path: null };
  }
  function resourceValue(map, resourceId) {
    var rows = object(map);
    if (!rows) return null;
    if (Object.prototype.hasOwnProperty.call(rows, resourceId)) return finite(rows[resourceId]);
    var wanted = token(resourceId);
    var keys = Object.keys(rows);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wanted) return finite(rows[keys[i]]);
    return null;
  }
  function resourceKey(map, resourceId) {
    var rows = object(map);
    if (!rows) return null;
    if (Object.prototype.hasOwnProperty.call(rows, resourceId)) return resourceId;
    var wanted = token(resourceId);
    var keys = Object.keys(rows);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wanted) return keys[i];
    return null;
  }
  function tokenIndex(map) {
    var rows = object(map) || {};
    var normalized = Object.create(null);
    Object.keys(rows).forEach(function (key) {
      var normalizedKey = token(key);
      if (normalizedKey && !Object.prototype.hasOwnProperty.call(normalized, normalizedKey)) {
        normalized[normalizedKey] = key;
      }
    });
    var lookups = 0;
    function key(resourceId) {
      lookups++;
      if (Object.prototype.hasOwnProperty.call(rows, resourceId)) return resourceId;
      var matched = normalized[token(resourceId)];
      return matched === undefined ? null : matched;
    }
    return {
      key: key,
      get: function (resourceId) {
        var matched = key(resourceId);
        return matched === null ? null : rows[matched];
      },
      value: function (resourceId) {
        var matched = key(resourceId);
        return matched === null ? null : finite(rows[matched]);
      },
      // Demand processing can replace the authoritative inventory object after
      // each accepted debit, but its resource-key shape is immutable during this pass.
      rebind: function (nextMap) {
        rows = object(nextMap) || {};
        return this;
      },
      lookups: function () { return lookups; },
      rows: rows
    };
  }
  function yieldToUi() {
    return new Promise(function (resolve) {
      // Yield a task without waiting for a whole additional animation frame.
      // The browser can paint/respond between tasks, while this avoids the
      // frame-cadence wall-time tax seen when many resources are processed.
      if (typeof g.scheduler === 'object' && typeof g.scheduler.yield === 'function') {
        try {
          g.scheduler.yield().then(resolve, resolve);
          return;
        } catch (_) {}
      }
      if (typeof g.requestAnimationFrame === 'function') {
        g.requestAnimationFrame(function () { resolve(); });
        return;
      }
      if (typeof g.setTimeout === 'function') {
        g.setTimeout(resolve, 0);
        return;
      }
      Promise.resolve().then(resolve);
    });
  }
  function rules() {
    var all = g.__OmegaResourceEconomyRules || {};
    return object(all.demand) || { enabled: false, resourceProfiles: {} };
  }
  function profiles() { return object(rules().resourceProfiles) || {}; }
  function profileFor(resourceId, lookup) {
    if (lookup) return lookup.get(resourceId) || null;
    var all = profiles(), wanted = token(resourceId), keys = Object.keys(all);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wanted) return all[keys[i]];
    return null;
  }
  function datasetRecord(dataset, countryId) {
    if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset)) return null;
    var keys = Object.keys(dataset), wanted = canonical(countryId);
    for (var i = 0; i < keys.length; i++) {
      if (canonical(keys[i]) === wanted) return { record: dataset[keys[i]], sourceKey: keys[i] };
    }
    return null;
  }
  function loadDataset(path) {
    var shared = g.OmegaSharedJsonAssetLoader;
    if (shared && typeof shared.load === 'function') return shared.load(path);
    if (typeof g.fetch !== 'function') return Promise.reject(new Error('FETCH_UNAVAILABLE'));
    return g.fetch(path, { cache: 'no-store' }).then(function (response) {
      if (!response || !response.ok) throw new Error('DATASET_NOT_AVAILABLE:' + path);
      return response.json();
    });
  }
  function prepareCountry(countryId) {
    if (prepared) return Promise.resolve(diagnostics());
    var cid = canonical(countryId);
    if (!cid) return Promise.resolve(diagnostics());
    // Static world datasets are a fallback, not mandatory when the active
    // country's authoritative population and GDP are already present in state.
    var population = populationMetric(cid);
    var gdp = gdpMetric(cid, population);
    if (population.value !== null && population.value > 0 &&
        gdp.value !== null && gdp.value > 0) {
      return Promise.resolve(diagnostics());
    }
    return prepare();
  }
  function prepare() {
    if (prepared) return Promise.resolve(diagnostics());
    if (preparePromise) return preparePromise;
    preparePromise = Promise.all([
      loadDataset('./population.json').then(function (data) { populationData = data; }).catch(function (error) {
        prepareErrors.push({ dataset: 'population.json', reason: String(error && error.message || error) });
      }),
      loadDataset('./economy.json').then(function (data) { economyData = data; }).catch(function (error) {
        prepareErrors.push({ dataset: 'economy.json', reason: String(error && error.message || error) });
      })
    ]).then(function () {
      prepared = true;
      return diagnostics();
    }).catch(function (error) {
      prepareErrors.push({ dataset: 'PREPARE', reason: String(error && error.message || error) });
      prepared = true;
      return diagnostics();
    });
    return preparePromise;
  }

  function populationMetric(countryId) {
    var runtime = bucket(countryId, 'population');
    var hit = numericAt(runtime, [
      'totalPopulation', 'population', 'total', 'populationTotal', 'currentPopulation',
      'demographics.totalPopulation', 'demographics.population'
    ]);
    if (hit.value !== null && hit.value > 0) return { value: hit.value, source: 'RUNTIME_STATE:' + hit.path };
    var economy = bucket(countryId, 'economy');
    hit = numericAt(economy, ['population', 'totalPopulation', 'demographics.population']);
    if (hit.value !== null && hit.value > 0) return { value: hit.value, source: 'RUNTIME_STATE:ECONOMY.' + hit.path };
    var row = datasetRecord(populationData, countryId);
    if (row) {
      hit = numericAt(row.record, ['population_current', 'population', 'population_2015', 'total_population']);
      if (hit.value !== null && hit.value > 0) return { value: hit.value, source: 'STATIC_DATASET:population.json:' + row.sourceKey + '.' + hit.path };
    }
    return { value: null, source: null };
  }
  function gdpMetric(countryId, population) {
    var economy = bucket(countryId, 'economy');
    var hit = numericAt(economy, ['gdp', 'GDP', 'gdpUsd', 'gdpCurrentUsd', 'nominalGdp']);
    if (hit.value !== null && hit.value > 0 && population.value !== null && population.value > 0) {
      return { value: hit.value / population.value, source: 'RUNTIME_STATE:economy.' + hit.path + '/population' };
    }
    var row = datasetRecord(economyData, countryId);
    if (row) {
      hit = numericAt(row.record, ['gdp', 'GDP', 'gdp_usd', 'gdp_current_usd']);
      if (hit.value !== null && hit.value > 0 && population.value !== null && population.value > 0) {
        return { value: hit.value / population.value, source: 'STATIC_DATASET:economy.json:' + row.sourceKey + '.' + hit.path + '/population' };
      }
    }
    return { value: null, source: null };
  }
  function industryMetric(countryId) {
    var economy = bucket(countryId, 'economy') || {};
    var assets = Array.isArray(economy.productionAssets) ? economy.productionAssets : [];
    var capacity = 0, observedAssets = 0;
    assets.forEach(function (asset) {
      if (!asset || ['CLOSED', 'DECOMMISSIONED', 'OFFLINE', 'DESTROYED'].indexOf(id(asset.status)) >= 0) return;
      var value = finite(asset.capacity != null ? asset.capacity :
        (asset.productionCapacity != null ? asset.productionCapacity : asset.throughput));
      if (value !== null && value > 0) { capacity += value; observedAssets++; }
    });
    var hit = numericAt(economy, ['productionCapacity', 'industrialCapacity', 'industry.capacity', 'production', 'industrialOutput']);
    if (observedAssets > 0) return { value: capacity, source: 'RUNTIME_STATE:economy.productionAssets', count: observedAssets };
    if (hit.value !== null && hit.value > 0) return { value: hit.value, source: 'RUNTIME_STATE:economy.' + hit.path };
    return { value: null, source: null };
  }
  function militaryMetric(countryId) {
    var military = bucket(countryId, 'military') || {};
    var hit = numericAt(military, [
      'forceStructure.personnel', 'forceStructure.totalPersonnel', 'activePersonnel',
      'personnel', 'totalPersonnel', 'armedForces.personnel'
    ]);
    if (hit.value !== null) return { value: hit.value, source: 'RUNTIME_STATE:military.' + hit.path };
    var defense = bucket(countryId, 'defense') || {};
    hit = numericAt(defense, ['personnel', 'activePersonnel', 'forceStrength', 'activeStrength']);
    if (hit.value !== null) return { value: hit.value, source: 'RUNTIME_STATE:defense.' + hit.path };
    return { value: null, source: null };
  }
  function marketPrice(countryId, resourceId, trade, priceLookup) {
    var quote = priceLookup ? priceLookup.value(resourceId) :
      resourceValue(trade && (trade.marketPrice || trade.marketPrices), resourceId);
    if (quote !== null && quote > 0) return { value: quote, source: 'RUNTIME_STATE:trade.marketPrice' };
    var market = g.OmegaGlobalMarket || (g.Omega && g.Omega.GlobalMarket);
    try {
      quote = finite(market && typeof market.localPrice === 'function' ? market.localPrice(canonical(countryId), resourceId) : null);
      if (quote !== null && quote > 0) return { value: quote, source: 'OMEGA_GLOBAL_MARKET' };
    } catch (_) {}
    var engine = g.ResourceMinistryEngine || g.OmegaResourceMinistryEngine || (g.Omega && g.Omega.ResourceMinistryEngine);
    var types = engine && Array.isArray(engine.resourceTypes) ? engine.resourceTypes : [];
    for (var i = 0; i < types.length; i++) {
      if (token(types[i].id || types[i].resourceId || types[i].key) === token(resourceId)) {
        quote = finite(types[i].basePrice != null ? types[i].basePrice : (types[i].referencePrice != null ? types[i].referencePrice : types[i].marketPrice));
        if (quote !== null && quote > 0) return { value: quote, source: 'RESOURCE_CATALOG_REFERENCE_PRICE' };
      }
    }
    return { value: null, source: null };
  }
  function warActive(countryId) {
    var military = bucket(countryId, 'military') || {};
    var foreign = bucket(countryId, 'foreign') || {};
    var relation = bucket(countryId, 'relations') || {};
    if (military.warState === true || military.atWar === true || foreign.warState === true || foreign.atWar === true) return true;
    var relations = foreign.relations || relation;
    if (relations && typeof relations === 'object') {
      var keys = Object.keys(relations);
      for (var i = 0; i < keys.length; i++) {
        var row = relations[keys[i]];
        if (row && (row.war_state === true || row.warState === true || id(row.status) === 'WAR')) return true;
      }
    }
    return false;
  }
  function policyMultiplier(resource, resourceId, policyLookup) {
    var policy = object(resource.demandPolicy) || {};
    var perResource = object(policy.multipliers) || object(policy.resourceMultipliers) || {};
    var specific = policyLookup ? policyLookup.value(resourceId) : resourceValue(perResource, resourceId);
    var base = finite(policy.globalMultiplier != null ? policy.globalMultiplier : resource.demandPolicyMultiplier);
    if (base === null || base <= 0) base = 1;
    if (specific === null || specific <= 0) specific = 1;
    return clamp(base, 0.5, 2) * clamp(specific, 0.5, 2);
  }
  function factoryInputTotals(factoryRows) {
    var totals = {};
    (Array.isArray(factoryRows) ? factoryRows : []).forEach(function (row) {
      var inputs = object(row && row.inputQuantities) || {};
      Object.keys(inputs).forEach(function (resourceId) {
        var quantity = finite(inputs[resourceId]);
        if (quantity !== null && quantity > 0) totals[resourceId] = (totals[resourceId] || 0) + quantity;
      });
    });
    return totals;
  }
  function factoryInputUnitBridge(sourceUnit, targetUnit) {
    var source = String(sourceUnit || '').trim(), target = String(targetUnit || '').trim();
    if (!source || !target) return null;
    if (token(source) === token(target)) return { factor:1, sourceUnit:source, targetUnit:target };
    var catalog = g.OmegaResourceIndustrialCatalogData ||
      (g.Omega && g.Omega.ResourceIndustrialCatalogData) || null;
    var normalization = object(catalog && catalog.factoryCatalogPolicy &&
      catalog.factoryCatalogPolicy.unitNormalization) || {};
    var sourceUnits = object(normalization.sourceUnits) || {};
    var row = sourceUnits[source.toUpperCase()] || sourceUnits[token(source).toUpperCase()] || null;
    var factor = finite(row && row.factor);
    if (!row || row.simulationOnly !== true || token(row.targetUnit) !== token(target) ||
        factor === null || factor <= 0) return null;
    return { factor:factor, sourceUnit:source, targetUnit:target,
      authority:row.authority || normalization.authority || 'SIMULATION_ONLY_UNIT_NORMALIZATION',
      simulationOnly:true };
  }

  function activeFactoryInputDailyRates(factoryAssets, resource, profileLookup) {
    var rates = {}, sources = {}, units = object(resource && resource.inventoryUnits) || {};
    var stockUnitByRateUnit = object(rules().stockUnitByRateUnit) || {};
    var excluded = ['CLOSED', 'DECOMMISSIONED', 'BLOCKED', 'TECHNOLOGY_LOCKED',
      'UNDER_CONSTRUCTION', 'MAINTENANCE', 'CANCELLED', 'CANCELED', 'DESTROYED',
      'OFFLINE', 'PAUSED', 'SUSPENDED', 'FAILED'];
    (Array.isArray(factoryAssets) ? factoryAssets : []).forEach(function (asset) {
      if (!asset || excluded.indexOf(id(asset.status)) >= 0) return;
      var inputs = object(asset.inputCoefficients) || object(asset.inputs) || {};
      if (!Object.keys(inputs).length) return;
      var capacity = finite(asset.capacityPerDay);
      if (capacity === null || capacity <= 0) capacity = finite(asset.ratedCapacityPerDay);
      if (capacity === null || capacity <= 0) capacity = finite(asset.productionCapacity);
      if (capacity === null || capacity <= 0) capacity = finite(asset.capacity);
      if (capacity === null || capacity <= 0) return;
      var cycleDays = finite(asset.cycleDays);
      if (cycleDays === null || cycleDays <= 0) cycleDays = 1;
      var assetUnitMap = object(asset.inputUnits) || {};
      Object.keys(inputs).forEach(function (resourceId) {
        var coefficient = finite(inputs[resourceId]);
        if (coefficient === null || coefficient <= 0) return;
        var inventoryKey = resourceKey(units, resourceId);
        var recordedStockUnit = inventoryKey === null ? null : String(units[inventoryKey] || '').trim() || null;
        var profile = profileFor(resourceId, profileLookup) || {};
        var expectedStockUnit = stockUnitByRateUnit[String(profile.unit || '').trim()] || null;
        var sourceUnit = recordedStockUnit || expectedStockUnit;
        var assetUnitKey = resourceKey(assetUnitMap, resourceId);
        var targetUnit = (assetUnitKey === null ? null : String(assetUnitMap[assetUnitKey] || '').trim()) ||
          String(asset.inputUnit || asset.recipeInputUnit || '').trim() || null;
        if (!sourceUnit || !targetUnit) return;
        var bridge = factoryInputUnitBridge(sourceUnit, targetUnit);
        if (!bridge) return;
        var dailyRate = capacity * coefficient / cycleDays / bridge.factor;
        if (!(dailyRate > 0) || !Number.isFinite(dailyRate)) return;
        var key = resourceKey(rates, resourceId) || token(resourceId);
        rates[key] = (rates[key] || 0) + dailyRate;
        if (!sources[key]) sources[key] = [];
        sources[key].push({
          factoryId:String(asset.id || asset.factoryId || asset.factoryType || 'UNNAMED_FACTORY'),
          resourceId:token(resourceId), quantityPerDay:dailyRate,
          sourceUnit:sourceUnit, factoryInputUnit:targetUnit,
          unitBridgeAuthority:bridge.authority || 'IDENTICAL_DECLARED_UNIT',
          simulationOnlyUnitBridge:bridge.simulationOnly === true,
          source:'ACTIVE_FACTORY_RECIPE_CAPACITY'
        });
      });
    });
    return { rates:rates, sources:sources };
  }

  // NPCs consume the saved aggregate output/input rates. Player factories continue
  // to use live productionAssets and the existing manual production pipeline.
  function npcAggregateIndustrySnapshot(countryId) {
    var player = playerCountryId();
    if (!player || canonical(countryId) === player) return null;
    var economy = bucket(countryId, 'economy') || {};
    var saved = object(economy.npcIndustryRuntimeV1) ? economy.npcIndustryRuntimeV1 : null;
    return saved && saved.schemaVersion === '2.0.0' && saved.modelMode === 'AGGREGATE' ? saved : null;
  }
  function aggregateFactoryInputDemand(snapshot) {
    return {
      rates: object(snapshot && snapshot.factoryInputNeedPerDay) || {},
      sources: object(snapshot && snapshot.factoryInputSourcesByResource) || {}
    };
  }
  function mergeAggregateProduction(base, snapshot) {
    var merged = Object.assign({}, object(base) || {});
    var aggregate = object(snapshot && snapshot.productionPerDay) || {};
    Object.keys(aggregate).forEach(function (resourceId) {
      var quantity = finite(aggregate[resourceId]);
      if (quantity === null || quantity < 0) return;
      var existingKey = resourceKey(merged, resourceId);
      var key = existingKey === null ? resourceId : existingKey;
      merged[key] = (finite(merged[key]) || 0) + quantity;
    });
    return merged;
  }

  function protectedStockMap(resource) {
    var strategic = object(resource && resource.strategicReserve) || {};
    return strategic.availableByResource || strategic.protectedByResource || strategic.minimumByResource ||
      resource && (resource.protectedStockByResource || resource.minimumStockByResource) || {};
  }
  function protectedStock(resource, resourceId, protectedLookup) {
    var value = protectedLookup ? protectedLookup.value(resourceId) :
      resourceValue(protectedStockMap(resource), resourceId);
    return value !== null && value > 0 ? value : 0;
  }
  function isTerminalImportRequest(row) {
    var status = id(row && row.status), stage = id(row && row.stage);
    return ['SETTLED', 'DELIVERED', 'COMPLETED', 'FULFILLED', 'REJECTED', 'CANCELLED', 'CANCELED', 'FAILED', 'EXPIRED'].indexOf(status) >= 0 ||
      ['SETTLED', 'DELIVERED', 'COMPLETED', 'FULFILLED', 'CANCELLED', 'CANCELED', 'FAILED', 'EXPIRED'].indexOf(stage) >= 0;
  }
  function isConfirmedInboundImport(row) {
    if (!row || isTerminalImportRequest(row)) return false;
    var status = id(row.status), stage = id(row.stage);
    // Only already-approved supply commitments count toward forecast cover.
    // SENT/COUNTER_OFFERED requests are not yet dependable inbound goods.
    return ['ACCEPTED', 'SETTLEMENT_PREPARING', 'IN_TRANSIT', 'SHIPPED', 'DISPATCHED',
      'AWAITING_DELIVERY', 'CONFIRMED', 'CONTRACTED', 'LOADED'].indexOf(status) >= 0 ||
      ['COUNTERPARTY_ACCEPTED', 'COUNTER_OFFER_ACCEPTED', 'SETTLEMENT_PREPARING', 'IN_TRANSIT',
      'SHIPPED', 'DISPATCHED', 'AWAITING_DELIVERY', 'CONFIRMED', 'CONTRACTED', 'LOADED'].indexOf(stage) >= 0;
  }
  function pendingImports(countryId, resourceId, trade) {
    var rows = trade && Array.isArray(trade.importRequests) ? trade.importRequests : [];
    var pending = 0;
    rows.forEach(function (row) {
      if (!row || token(row.resourceId) !== token(resourceId) || !isConfirmedInboundImport(row)) return;
      var quantity = finite(row.remainingQuantity != null ? row.remainingQuantity : row.quantity);
      if (quantity !== null && quantity > 0) pending += quantity;
    });
    return pending;
  }
  function playerCountryId() {
    var s = state(), session = s.simulation && s.simulation.session || {};
    var player = object(s.player) || {}, playerCountry = object(player.country) || {};
    var simulation = g.Omega && g.Omega.Simulation;
    var simulationPlayer = null;
    try {
      simulationPlayer = simulation && typeof simulation.getPlayerCountryId === 'function'
        ? simulation.getPlayerCountryId() : null;
    } catch (_) {}
    var candidates = [
      session.playerCountryId, simulationPlayer,
      s.playerCountryId, s.playerCountryCode, s.sovereignCountryId, s.countryId,
      player.countryId, player.countryCode, playerCountry.iso3, playerCountry.countryId,
      playerCountry.id, playerCountry.code, playerCountry.name,
      g.Game && (g.Game.playerCountryId || g.Game.playerCountryCode),
      g.OMEGA_PLAYER_COUNTRY_ID
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (typeof candidates[i] === 'string' && candidates[i].trim()) return canonical(candidates[i]);
    }
    // Selected/active UI country is only a fallback, never preferred to a
    // stored sovereign identity. Procurement remains disabled if identity is unknown.
    var selected = [
      s.currentActiveCountry, g.Game && (g.Game.selectedCountryId || g.Game.activeCountry || g.Game.currentActiveCountry),
      g.currentActiveCountry, g.CountryIOS && g.CountryIOS.activeCountry,
      g.OmegaCabinetUI && g.OmegaCabinetUI.activeCountry
    ];
    for (var j = 0; j < selected.length; j++) {
      if (typeof selected[j] === 'string' && selected[j].trim()) return canonical(selected[j]);
    }
    return null;
  }
  function dispatch(owner, type, countryId, payload, commandId) {
    var mesh = g.OmegaMinistryInteroperability || (g.Omega && g.Omega.MinistryInteroperability);
    if (!mesh || typeof mesh.dispatchCommand !== 'function') return { status: 'UNAVAILABLE', reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    try {
      return mesh.dispatchCommand(owner, type, canonical(countryId), payload || {}, {
        turn: currentTurn(), commandType: type, commandId: commandId || undefined,
        correlationId: payload && (payload.correlationId || payload.decisionId || payload.transactionId) || null
      });
    } catch (error) {
      return { status: 'FAILED', reason: String(error && error.message || error) };
    }
  }
  function formulaFactor(value, reference, elasticity, config) {
    if (value === null || reference === null || value < 0) return { value: 1, available: false, ratio: null };
    var minRatio = finite(config.minContextRatio); if (minRatio === null || minRatio <= 0) minRatio = 0.25;
    var maxRatio = finite(config.maxContextRatio); if (maxRatio === null || maxRatio < minRatio) maxRatio = 4;
    var ratio;
    if (reference === 0) {
      if (value === 0) ratio = 1;
      else {
        var zeroScale = finite(config.zeroReferenceScale); if (zeroScale === null || zeroScale <= 0) zeroScale = 1;
        ratio = clamp(1 + value / zeroScale, minRatio, maxRatio);
      }
    } else ratio = clamp(value / reference, minRatio, maxRatio);
    return { value: Math.pow(ratio, Math.max(-2, Math.min(2, finite(elasticity) === null ? 0 : finite(elasticity)))), available: true, ratio: ratio };
  }
  function referenceContext(resource, countryId, runtime) {
    var prior = object(runtime.referenceContext);
    var pop = populationMetric(countryId), gdp = gdpMetric(countryId, pop), industry = industryMetric(countryId), military = militaryMetric(countryId);
    if (!prior) {
      prior = {
        population: pop.value, populationSource: pop.source,
        gdpPerCapita: gdp.value, gdpSource: gdp.source,
        industry: industry.value, industrySource: industry.source,
        militaryPersonnel: military.value, militarySource: military.source,
        createdTurn: currentTurn()
      };
    } else {
      // If a metric was initially unavailable, its first valid observation becomes
      // the reference. Re-base only once when a static fallback is replaced by live state.
      if ((prior.population == null || prior.populationSource == null) && pop.value !== null) {
        prior.population = pop.value; prior.populationSource = pop.source;
      }
      if ((prior.gdpPerCapita == null || prior.gdpSource == null) && gdp.value !== null) {
        prior.gdpPerCapita = gdp.value; prior.gdpSource = gdp.source;
      }
      if ((prior.industry == null || prior.industrySource == null) && industry.value !== null) {
        prior.industry = industry.value; prior.industrySource = industry.source;
      }
      if ((prior.militaryPersonnel == null || prior.militarySource == null) && military.value !== null) {
        prior.militaryPersonnel = military.value; prior.militarySource = military.source;
      }
      if (prior.populationSource && String(prior.populationSource).indexOf('STATIC_DATASET:') === 0 &&
          pop.source && String(pop.source).indexOf('RUNTIME_STATE:') === 0 && pop.value !== null) {
        prior.population = pop.value; prior.populationSource = pop.source;
      }
      if (prior.gdpSource && String(prior.gdpSource).indexOf('STATIC_DATASET:') === 0 &&
          gdp.source && String(gdp.source).indexOf('RUNTIME_STATE:') === 0 && gdp.value !== null) {
        prior.gdpPerCapita = gdp.value; prior.gdpSource = gdp.source;
      }
      if (prior.industrySource && String(prior.industrySource).indexOf('STATIC_DATASET:') === 0 &&
          industry.source && String(industry.source).indexOf('RUNTIME_STATE:') === 0 && industry.value !== null) {
        prior.industry = industry.value; prior.industrySource = industry.source;
      }
      if (prior.militarySource && String(prior.militarySource).indexOf('STATIC_DATASET:') === 0 &&
          military.source && String(military.source).indexOf('RUNTIME_STATE:') === 0 && military.value !== null) {
        prior.militaryPersonnel = military.value; prior.militarySource = military.source;
      }
    }
    return { reference: prior, current: { population: pop, gdpPerCapita: gdp, industry: industry, militaryPersonnel: military } };
  }

  function calculateDemand(input) {
    var config = input.config || {};
    var defaults = object(config.defaultElasticities) || {};
    var profile = object(input.profile) || {};
    var factors = {};
    var unknown = [];
    var population = formulaFactor(input.current.population, input.reference.population,
      profile.populationElasticity != null ? profile.populationElasticity : defaults.population, config);
    var gdp = formulaFactor(input.current.gdpPerCapita, input.reference.gdpPerCapita,
      profile.gdpPerCapitaElasticity != null ? profile.gdpPerCapitaElasticity : defaults.gdpPerCapita, config);
    var industry = formulaFactor(input.current.industry, input.reference.industry,
      profile.industryElasticity != null ? profile.industryElasticity : defaults.industry, config);
    var military = formulaFactor(input.current.militaryPersonnel, input.reference.militaryPersonnel,
      profile.militaryElasticity != null ? profile.militaryElasticity : defaults.military, config);
    var priceFactor = 1;
    if (input.currentPrice !== null && input.referencePrice !== null && input.currentPrice > 0 && input.referencePrice > 0) {
      var priceMin = finite(config.priceFactorMin); if (priceMin === null || priceMin <= 0) priceMin = 0.65;
      var priceMax = finite(config.priceFactorMax); if (priceMax === null || priceMax < priceMin) priceMax = 1.25;
      var pRatio = clamp(input.currentPrice / input.referencePrice, 0.1, 10);
      var elasticity = profile.priceElasticity != null ? finite(profile.priceElasticity) : finite(defaults.price);
      priceFactor = clamp(Math.pow(pRatio, -(elasticity === null ? 0 : elasticity)), priceMin, priceMax);
      factors.price = { ratio: pRatio, multiplier: priceFactor, source: input.priceSource || 'RUNTIME_PRICE' };
    } else {
      factors.price = { ratio: null, multiplier: 1, source: null };
      unknown.push('MARKET_PRICE');
    }
    function addFactor(name, row) {
      factors[name] = { ratio: row.ratio, multiplier: row.value, available: row.available };
      if (!row.available) unknown.push(name.toUpperCase());
    }
    addFactor('population', population);
    addFactor('gdpPerCapita', gdp);
    addFactor('industry', industry);
    addFactor('military', military);
    var policy = clamp(finite(input.policyMultiplier) === null ? 1 : finite(input.policyMultiplier), 0.25, 4);
    var wartime = input.warActive ? Math.max(1, finite(profile.wartimeMultiplier) === null ? finite(config.wartimeMultiplier) || 1.2 : finite(profile.wartimeMultiplier)) : 1;
    factors.policy = { multiplier: policy };
    factors.wartime = { multiplier: wartime, active: !!input.warActive };
    var factor = population.value * gdp.value * industry.value * military.value * priceFactor * policy * wartime;
    var minFactor = finite(config.minFactor); if (minFactor === null || minFactor <= 0) minFactor = 0.2;
    var maxFactor = finite(config.maxFactor); if (maxFactor === null || maxFactor < minFactor) maxFactor = 5;
    factor = clamp(factor, minFactor, maxFactor);
    return {
      demand: Math.max(0, input.baselineRate * factor),
      baselineRate: input.baselineRate,
      totalFactor: factor,
      factors: factors,
      unknownFactors: unknown,
      reference: clone(input.reference),
      current: {
        population: input.current.population,
        gdpPerCapita: input.current.gdpPerCapita,
        industry: input.current.industry,
        militaryPersonnel: input.current.militaryPersonnel
      }
    };
  }
  function baselineFor(resourceId, resource, profile, runtime, metrics, factoryInput, activeFactoryInput, lookupIndexes) {
    var map = object(runtime.baselineByResource) || {};
    var existing = map[resourceId];
    if (existing && finite(existing.rate) !== null && finite(existing.rate) >= 0) {
      var cached = clone(existing);
      // Preserve legacy rates, but disclose that the old source label omitted whether the
      // domestic-use share was observed, profile-derived, or supplied by a general default.
      if (cached.source === 'OBSERVED_PRODUCTION_DOMESTIC_SHARE' && !cached.provenance) {
        cached.legacySource = cached.source;
        cached.source = 'LEGACY_ESTIMATED_PRODUCTION_DOMESTIC_SHARE';
        cached.provenance = 'LEGACY_ESTIMATE_PROVENANCE_UNKNOWN';
      }
      return cached;
    }
    var consumption = object(resource.consumption) || {};
    var observed = lookupIndexes && lookupIndexes.consumption
      ? lookupIndexes.consumption.value(resourceId) : resourceValue(consumption, resourceId);
    if (observed !== null && observed > 0) {
      return { rate: observed, source: 'OBSERVED_RESOURCE_CONSUMPTION', provenance: 'OBSERVED', evidencePath: 'resource.consumption', createdTurn: currentTurn() };
    }
    var coefficient = finite(profile && profile.basePerMillionPopulation);
    if (coefficient !== null && coefficient > 0 && metrics.current.population.value !== null && metrics.current.population.value > 0) {
      return {
        rate: coefficient * metrics.current.population.value / 1000000,
        source: 'RULE_PROFILE_POPULATION_BASELINE_PER_DAY',
        provenance: 'RULE_PROFILE_ESTIMATE',
        coefficientSource: 'resource_economy_rules.json:demand.resourceProfiles.basePerMillionPopulation',
        createdTurn: currentTurn()
      };
    }
    var produced = lookupIndexes && lookupIndexes.production
      ? lookupIndexes.production.value(resourceId) : resourceValue(resource.production, resourceId);
    var domesticShare = finite(profile && profile.domesticUseShare);
    var domesticShareSource = domesticShare !== null ? 'RESOURCE_PROFILE' : null;
    if (domesticShare === null) {
      domesticShare = finite(rules().defaultDomesticUseShare);
      if (domesticShare !== null) domesticShareSource = 'RULE_DEFAULT_SIMULATED';
    }
    if (produced !== null && produced > 0 && domesticShare !== null) {
      var boundedDomesticShare = clamp(domesticShare, 0, 1);
      return {
        rate: produced * boundedDomesticShare,
        source: 'ESTIMATED_PRODUCTION_DOMESTIC_SHARE',
        provenance: 'SIMULATED_ESTIMATE',
        productionEvidenceSource: 'OBSERVED_RESOURCE_PRODUCTION',
        domesticUseShare: boundedDomesticShare,
        domesticUseShareSource: domesticShareSource,
        createdTurn: currentTurn()
      };
    }
    if (factoryInput > 0) {
      if (activeFactoryInput > 0 && activeFactoryInput >= factoryInput) {
        return {
          rate:activeFactoryInput, source:'ACTIVE_FACTORY_INPUT_REQUIREMENT_PROXY',
          provenance:'SIMULATED_FACTORY_RECIPE_CAPACITY',
          evidencePath:'economy.productionAssets.inputCoefficients', createdTurn:currentTurn()
        };
      }
      return { rate:factoryInput, source:'OBSERVED_FACTORY_INPUT_FLOOR_PER_DAY',
        provenance:'OBSERVED_FACTORY_INPUT_PROXY', evidencePath:'factory.recipe.inputRate', createdTurn:currentTurn() };
    }
    return null;
  }

  function playerSupplyLifelineConfig() {
    return object(rules().playerSupplyLifeline) || {};
  }
  function pushSupplyAlert(runtime, policy, countryId, type, alertKey, detail) {
    if (!policy || !policy.policyId) return null;
    if (!Array.isArray(policy.alerts)) policy.alerts = [];
    if (!Array.isArray(policy.alertedKeys)) policy.alertedKeys = [];
    if (policy.alertedKeys.indexOf(alertKey) >= 0) return null;
    var cfg = playerSupplyLifelineConfig();
    var alert = {
      alertId: String(policy.policyId) + ':' + String(alertKey),
      policyId: policy.policyId, countryId: canonical(countryId), type: type,
      turn: currentTurn(), elapsedGameDays: Math.max(0, finite(policy.elapsedGameDays) || 0),
      remainingGameDays: Math.max(0, finite(policy.remainingGameDays) || 0),
      status: 'OPEN',
      requiredAction: type === 'SUPPLY_WINDOW_EXPIRED' ? 'REAUTHORIZE_SUPPLY_POLICY'
        : (type === 'CONTRACT_WINDOW_EXPIRING' ? 'REVIEW_AND_REAUTHORIZE_SUPPLY_POLICY'
        : (type === 'LOW_STOCK_COVERAGE' ? 'REVIEW_REPLENISHMENT_AND_SUPPLY_RISK'
        : (type === 'DEMAND_RISING_STOCK_FALLING' ? 'REVIEW_DEMAND_AND_REPLENISHMENT'
        : 'REVIEW_IMPORT_FAILURE_AND_ALTERNATIVES'))),
      detail: clone(detail || {})
    };
    policy.alertedKeys.push(alertKey);
    policy.alerts.push(alert);
    var cap = Math.max(8, Math.floor(finite(cfg.maxPersistedAlerts) || 64));
    if (policy.alerts.length > cap) policy.alerts.splice(0, policy.alerts.length - cap);
    if (policy.alertedKeys.length > cap * 8) policy.alertedKeys.splice(0, policy.alertedKeys.length - cap * 8);
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
        g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_SUPPLY_ALERT_CREATED', { detail: clone(alert) }));
      }
    } catch (_) {}
    return alert;
  }
  function advancePlayerSupplyLifeline(runtime, countryId, turnDays) {
    var policy = object(runtime.playerSupplyLifeline);
    if (!policy || policy.approved !== true) return null;
    var cfg = playerSupplyLifelineConfig(), now = currentTurn();
    var termDays = Math.max(1, finite(policy.termDays) || finite(cfg.termDays) || 100);
    policy.termDays = termDays;
    policy.targetCoverageDays = Math.max(1, finite(policy.targetCoverageDays) || finite(cfg.targetCoverageDays) || 100);
    policy.automaticRenewal = false;
    if (!Array.isArray(policy.alerts)) policy.alerts = [];
    if (!Array.isArray(policy.alertedKeys)) policy.alertedKeys = [];
    if (policy.status === 'SCHEDULED' && now >= (finite(policy.startTurn) || now)) {
      policy.status = 'ACTIVE';
      policy.lastAdvancedTurn = now;
    } else if (policy.status === 'ACTIVE') {
      var last = finite(policy.lastAdvancedTurn);
      if (last === null) last = finite(policy.startTurn) === null ? now : finite(policy.startTurn);
      var elapsed = Math.max(0, finite(policy.elapsedGameDays) || 0);
      if (now > last) elapsed += (now - last) * Math.max(1 / 86400000, finite(turnDays) || 1);
      policy.elapsedGameDays = Math.min(termDays, elapsed);
      policy.lastAdvancedTurn = now;
      if (policy.elapsedGameDays >= termDays - 1e-9) {
        policy.elapsedGameDays = termDays;
        policy.status = 'EXPIRED';
      }
    }
    if (policy.status === 'SCHEDULED') {
      policy.elapsedGameDays = Math.max(0, finite(policy.elapsedGameDays) || 0);
      policy.remainingGameDays = termDays;
    } else {
      policy.elapsedGameDays = Math.max(0, finite(policy.elapsedGameDays) || 0);
      policy.remainingGameDays = Math.max(0, termDays - policy.elapsedGameDays);
      // Catch up missed warning thresholds after a skipped turn or save/load.
      var offsets = Array.isArray(cfg.expiryWarningDays) ? cfg.expiryWarningDays : [30, 14, 7];
      offsets.map(finite).filter(function (x) { return x !== null && x > 0; })
        .sort(function (a, b) { return b - a; }).forEach(function (offset) {
          if (policy.remainingGameDays <= offset + 1e-9) {
            pushSupplyAlert(runtime, policy, countryId, 'CONTRACT_WINDOW_EXPIRING', 'CONTRACT_WINDOW_EXPIRING:' + offset, {
              warningDays: offset, remainingGameDays: policy.remainingGameDays,
              crossedThresholdAtRemainingDays: offset,
              message: 'The automatic supply authorization is approaching expiry.'
            });
          }
        });
      if (policy.status === 'EXPIRED') {
        pushSupplyAlert(runtime, policy, countryId, 'SUPPLY_WINDOW_EXPIRED', 'SUPPLY_WINDOW_EXPIRED', {
          termDays: termDays,
          message: 'Automatic replenishment has ended; existing stock and inbound shipments remain valid.'
        });
      }
    }
    policy.updatedTurn = now;
    return policy;
  }
  function getPlayerSupplyLifeline(countryId) {
    var cid = canonical(countryId), player = playerCountryId();
    if (!cid || !player || cid !== player) return { accepted: false, status: 'NOT_PLAYER_COUNTRY', countryId: cid || null };
    var resource = bucket(cid, 'resource');
    var saved = resource && object(resource.demandRuntime);
    var policy = saved && object(saved.playerSupplyLifeline);
    return policy ? clone(policy) : { accepted: true, status: 'NOT_APPROVED', approved: false, countryId: cid };
  }
  function authorizePlayerSupplyLifeline(countryId) {
    var cid = canonical(countryId), player = playerCountryId(), cfg = playerSupplyLifelineConfig();
    if (!cid || !player || cid !== player) return { accepted: false, status: 'NOT_PLAYER_COUNTRY', reason: 'PLAYER_COUNTRY_ID_MISMATCH', countryId: cid || null };
    if (cfg.enabled !== true || cfg.requiresExplicitPlayerApproval !== true) return { accepted: false, status: 'DISABLED', reason: 'PLAYER_SUPPLY_LIFELINE_NOT_ENABLED' };
    var resource = bucket(cid, 'resource');
    if (!resource || !object(resource.inventory)) return { accepted: false, status: 'WAITING_FOR_INVENTORY', reason: 'AUTHORITATIVE_INVENTORY_REQUIRED' };
    var savedRuntime = object(resource.demandRuntime) || {};
    var current = object(savedRuntime.playerSupplyLifeline);
    if (current && current.approved === true && (current.status === 'ACTIVE' || current.status === 'SCHEDULED')) {
      return { accepted: true, duplicate: true, status: current.status, policy: clone(current) };
    }
    var runtime = clone(savedRuntime);
    if (!Array.isArray(runtime.playerSupplyLifelineHistory)) runtime.playerSupplyLifelineHistory = [];
    if (current) runtime.playerSupplyLifelineHistory.push(clone(current));
    if (runtime.playerSupplyLifelineHistory.length > 16) runtime.playerSupplyLifelineHistory.splice(0, runtime.playerSupplyLifelineHistory.length - 16);
    var alreadyProcessed = finite(runtime.lastTurn) === currentTurn();
    var startTurn = currentTurn() + (alreadyProcessed ? 1 : 0);
    var termDays = Math.max(1, finite(cfg.termDays) || 100);
    var policy = {
      policyId: 'PLAYER-SUPPLY-LIFELINE-' + cid + '-' + startTurn,
      countryId: cid, approved: true, approvedBy: 'PLAYER',
      status: startTurn > currentTurn() ? 'SCHEDULED' : 'ACTIVE',
      startTurn: startTurn, lastAdvancedTurn: startTurn,
      elapsedGameDays: 0, remainingGameDays: termDays, termDays: termDays,
      targetCoverageDays: Math.max(1, finite(cfg.targetCoverageDays) || 100),
      automaticRenewal: false, nextManualActionRequiredAtExpiry: true,
      approvedTurn: currentTurn(), alerts: [], alertedKeys: []
    };
    runtime.playerSupplyLifeline = policy;
    var saved = dispatch('resource', 'OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME', cid, {
      demandRuntime: runtime, correlationId: 'SUPPLY-LIFELINE-APPROVE-' + policy.policyId
    });
    if (!saved || saved.status !== 'APPLIED' || (saved.result && saved.result.accepted === false)) {
      return { accepted: false, status: saved && saved.status || 'UNKNOWN',
        reason: saved && saved.result && saved.result.reason || saved && saved.reason || 'SUPPLY_POLICY_PERSIST_FAILED' };
    }
    return { accepted: true, status: policy.status, policy: clone(policy) };
  }

  async function processCountry(countryId, completedFactoryRows, options = {}) {
    var demandPerfEnabled = g.__OMEGA_RESOURCE_ECON_PERF__ === true;
    function demandNow() {
      return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now() : Date.now();
    }
    var demandStartedAt = demandPerfEnabled ? demandNow() : 0;
    var demandPerf = demandPerfEnabled ? {
      countryId: canonical(countryId), turn: currentTurn(), resourceCount: 0,
      setupMs: 0, resourceLoopCpuMs: 0, resourceYieldMs: 0, resourceYieldCount: 0,
      inventoryDebitBatchCount: 0, batchTransactionMs: 0, totalBatchDebitMs: 0,
      maxResourceRowMs: 0, maxResourceRowId: null, unknownResourceRows: 0, postLoopMs: 0,
      resourcePhaseMs: { baseline: 0, marketPrice: 0, demandFormula: 0, inventoryDebit: 0, inventoryRefresh: 0, summary: 0 },
      inventoryDebitCount: 0,
      publicationMs: 0, procurementMs: 0, telemetryPublicationMs: 0
    } : null;
    var cfg = rules();
    if (cfg.enabled !== true) return { countryId: canonical(countryId), status: 'DISABLED', reason: 'DEMAND_RULES_DISABLED' };
    var cid = canonical(countryId), resource = bucket(cid, 'resource'), trade = bucket(cid, 'trade') || {};
    if (!resource || typeof resource !== 'object') {
      return { countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_EVIDENCE', reason: 'RESOURCE_STATE_NOT_OBSERVED' };
    }
    var currentPlayerCountry = playerCountryId();
    if (!currentPlayerCountry) {
      return { countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_PLAYER_COUNTRY',
        stage: 'COUNTRY_ROLE_RESOLUTION', reason: 'PLAYER_COUNTRY_ID_UNAVAILABLE' };
    }
    var npcIndustrySnapshot = null;
    if (cid !== currentPlayerCountry) {
      var industryResult = options && options.precomputedNpcIndustryResult || null;
      if (!industryResult) {
        var industryApi = g.Omega && g.Omega.AutonomousNpcIndustryRuntime || g.OmegaAutonomousNpcIndustryRuntime;
        if (!industryApi || typeof industryApi.processCountry !== 'function') {
          return { countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_NPC_AGGREGATE_INDUSTRY',
            stage: 'INDUSTRY_RUNTIME', reason: 'NPC_AGGREGATE_INDUSTRY_RUNTIME_UNAVAILABLE' };
        }
        industryResult = await industryApi.processCountry(cid, {
          turn: currentTurn(), playerCountryId: currentPlayerCountry
        });
      }
      if (!industryResult || industryResult.status === 'FAILED' || industryResult.status === 'DEFERRED') {
        return { countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_NPC_AGGREGATE_INDUSTRY',
          stage: industryResult && industryResult.stage || 'INDUSTRY_AGGREGATION',
          reason: industryResult && industryResult.reason || 'NPC_AGGREGATE_INDUSTRY_NOT_READY',
          industry: clone(industryResult || null) };
      }
      npcIndustrySnapshot = npcAggregateIndustrySnapshot(cid);
      if (!npcIndustrySnapshot) {
        return { countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_NPC_AGGREGATE_INDUSTRY',
          stage: 'INDUSTRY_CHECKPOINT', reason: 'NPC_AGGREGATE_INDUSTRY_CHECKPOINT_UNAVAILABLE' };
      }
    }
    var savedRuntime = object(resource.demandRuntime);
    if (savedRuntime && finite(savedRuntime.lastTurn) === currentTurn() && object(savedRuntime.lastSummary) &&
        object(savedRuntime.byResource) &&
        (!npcIndustrySnapshot || savedRuntime.npcIndustryInputFingerprint === npcIndustrySnapshot.inputFingerprint)) {
      var cachedRows = Object.keys(savedRuntime.byResource).map(function (key) { return clone(savedRuntime.byResource[key]); });
      return {
        countryId: cid, turn: currentTurn(), status: savedRuntime.status || 'ACTIVE',
        publishStatus: savedRuntime.publishStatus || null, resourceCount: cachedRows.length,
        modeled: finite(savedRuntime.lastSummary.modeled) || 0,
        unknown: finite(savedRuntime.lastSummary.unknown) || 0,
        shortages: finite(savedRuntime.lastSummary.shortages) || 0,
        consumedResourceCount: finite(savedRuntime.lastSummary.consumedResourceCount) || 0,
        procurement: (Array.isArray(savedRuntime.procurementDecisions) ? savedRuntime.procurementDecisions : []).filter(function (row) { return finite(row.turn) === currentTurn(); }).map(function (row) { return clone(row); }),
        resources: cachedRows, cached: true
      };
    }
    var inventory = object(resource.inventory);
    var runtime = clone(savedRuntime || {});
    var savedDemandTurn = finite(savedRuntime && savedRuntime.lastTurn);
    var elapsedTurns = savedDemandTurn !== null
      ? Math.max(1, currentTurn() > savedDemandTurn ? currentTurn() - savedDemandTurn : 1)
      : Math.max(1, Math.floor(finite(options && options.elapsedTurns) || 1));
    var turnDays = simulationTurnDays() * elapsedTurns;
    runtime.elapsedGameTurns = elapsedTurns;
    runtime.elapsedGameDays = turnDays;
    if (!object(runtime.baselineByResource)) runtime.baselineByResource = {};
    if (!Array.isArray(runtime.history)) runtime.history = [];
    if (!Array.isArray(runtime.procurementDecisions)) runtime.procurementDecisions = [];
    var priorByResource = clone(object(runtime.byResource) || {});
    var player = playerCountryId();
    var lifeline = advancePlayerSupplyLifeline(runtime, cid, turnDays);
    var playerSupplyWindowActive = !!(player === cid && lifeline && lifeline.approved === true && lifeline.status === 'ACTIVE');
    var playerSupplyTargetDays = playerSupplyWindowActive
      ? Math.max(1, finite(lifeline.targetCoverageDays) || finite(playerSupplyLifelineConfig().targetCoverageDays) || 100)
      : 0;
    var metrics = npcIndustrySnapshot
      ? { reference: {}, current: {} }
      : referenceContext(resource, cid, runtime);
    runtime.referenceContext = metrics.reference;
    var factoryInputs = factoryInputTotals(completedFactoryRows);
    var factoryInputDailyRates = {};
    Object.keys(factoryInputs).forEach(function (resourceId) {
      factoryInputDailyRates[resourceId] = factoryInputs[resourceId] / turnDays;
    });
    var factoryInputDailyRatesLookup = tokenIndex(factoryInputDailyRates);
    var nationalEconomy = bucket(cid, 'economy') || {};
    var profileMap = profiles();
    var profileLookup = tokenIndex(profileMap);
    var nationalProduction = mergeAggregateProduction(object(resource.production) || {}, npcIndustrySnapshot);
    var allConsumption = object(resource.consumption) || {};
    var factoryInputsLookup = tokenIndex(factoryInputs);
    var activeFactoryDemand = npcIndustrySnapshot
      ? aggregateFactoryInputDemand(npcIndustrySnapshot)
      : (currentPlayerCountry && cid !== currentPlayerCountry
        ? { rates: {}, sources: {} }
        : activeFactoryInputDailyRates(nationalEconomy.productionAssets, resource, profileLookup));
    var activeFactoryInputDailyRatesByResource = activeFactoryDemand.rates;
    var activeFactoryInputSourcesByResource = activeFactoryDemand.sources;
    var activeFactoryInputRatesLookup = tokenIndex(activeFactoryInputDailyRatesByResource);
    var consumptionLookup = tokenIndex(allConsumption);
    var productionLookup = tokenIndex(nationalProduction);
    var inventoryMap = object(resource.inventory);
    var inventoryLookup = tokenIndex(inventoryMap);
    var protectedMap = protectedStockMap(resource);
    var protectedLookup = tokenIndex(protectedMap);
    var tradePriceMap = trade.marketPrice || trade.marketPrices || {};
    var tradePriceLookup = tokenIndex(tradePriceMap);
    var policy = object(resource.demandPolicy) || {};
    var policyMap = object(policy.multipliers) || object(policy.resourceMultipliers) || {};
    var policyLookup = tokenIndex(policyMap);
    var transmission = g.OmegaEconomicTransmissionRuntime || (g.Omega && g.Omega.EconomicTransmission);
    var purchasingPowerMultiplier = 1, importCostMultiplier = 1, producerCostMultiplier = 1;
    if (!npcIndustrySnapshot) {
      try {
        if (transmission && typeof transmission.getHouseholdPurchasingPowerMultiplier === 'function') {
          var pp = finite(transmission.getHouseholdPurchasingPowerMultiplier(cid));
          if (pp !== null && pp > 0) purchasingPowerMultiplier = clamp(pp, 0.2, 1.5);
        }
        if (transmission && typeof transmission.getImportCostMultiplier === 'function') {
          var ic = finite(transmission.getImportCostMultiplier(cid));
          if (ic !== null && ic > 0) importCostMultiplier = clamp(ic, 0.4, 5);
        }
        if (transmission && typeof transmission.getProducerCostMultiplier === 'function') {
          var pc = finite(transmission.getProducerCostMultiplier(cid));
          if (pc !== null && pc > 0) producerCostMultiplier = clamp(pc, 0.5, 3);
        }
      } catch (_) {}
    }
    var dailyWarActive = npcIndustrySnapshot ? false : warActive(cid);
    var refPrices = object(runtime.referencePriceByResource) || {};
    runtime.referencePriceByResource = refPrices;
    var referencePriceLookup = tokenIndex(refPrices);
    var resourceIds = [], resourceIdSeen = Object.create(null);
    function addResourceIds(source) {
      Object.keys(object(source) || {}).forEach(function (rid) {
        var normalizedId = token(rid);
        if (!normalizedId || Object.prototype.hasOwnProperty.call(resourceIdSeen, normalizedId)) return;
        resourceIdSeen[normalizedId] = true;
        resourceIds.push(rid);
      });
    }
    addResourceIds(profileMap);
    addResourceIds(allConsumption);
    addResourceIds(factoryInputs);
    addResourceIds(activeFactoryInputDailyRatesByResource);
    addResourceIds(nationalProduction);
    if (npcIndustrySnapshot) addResourceIds(npcIndustrySnapshot.populationConsumptionPerDay);
    var outputConsumption = clone(allConsumption), outputConsumptionLookup = tokenIndex(outputConsumption);
    var summaries = [], pendingByResource = {}, pendingConsumeRows = [];
    var hasInventoryBook = !!inventory;
    var maxLedger = Math.max(1, Math.floor(finite(cfg.maxLedgerEntries) || 2048));
    var minCoverageDays = Math.max(0, finite(cfg.stockCoverageDays) || finite(cfg.stockCoverageTurns) || 3);
    var bufferDays = Math.max(0, finite(cfg.procurementBufferDays) || finite(cfg.procurementBufferTurns) || 2);
    var maxPurchaseDays = Math.max(bufferDays, finite(cfg.maxPurchaseCoverageDays) || finite(cfg.maxPurchaseCoverageTurns) || 6, playerSupplyTargetDays);
    var allowPlayerProcurement = !!(cfg.automaticProcurement && cfg.automaticProcurement.forPlayerCountry === true);
    var autoProcure = !!(cfg.automaticProcurement && cfg.automaticProcurement.enabled === true);
    var pendingRows = Array.isArray(trade.importRequests) ? trade.importRequests : [];
    var unresolvedImportRequestsByResource = {};
    pendingRows.forEach(function (row) {
      if (!row || !row.resourceId || isTerminalImportRequest(row)) return;
      var key = token(row.resourceId);
      var q = finite(row.remainingQuantity != null ? row.remainingQuantity : row.quantity);
      if (!(q > 0)) return;
      if (isConfirmedInboundImport(row)) {
        pendingByResource[key] = (pendingByResource[key] || 0) + q;
      } else {
        // Preserve the open request as a duplicate-order guard, but do not tell the
        // coverage planner that undecided/counter-offered goods will arrive.
        unresolvedImportRequestsByResource[key] = (unresolvedImportRequestsByResource[key] || 0) + 1;
      }
    });

    if (demandPerf) {
      demandPerf.resourceCount = resourceIds.length;
      demandPerf.setupMs = Number((demandNow() - demandStartedAt).toFixed(2));
    }
    var finalProductProfiles = object(g.__OmegaResourceEconomyRules && g.__OmegaResourceEconomyRules.finalProductProfiles) || {};
    var resourceSliceStartedAt = demandNow();
    for (var resourceIndex = 0; resourceIndex < resourceIds.length; resourceIndex++) {
      var resourceRowStartedAt = demandPerfEnabled ? demandNow() : 0;
      var rid = resourceIds[resourceIndex];
      var finalProductKey = resourceKey(finalProductProfiles, rid);
      var profile = profileFor(rid, profileLookup) ||
        (npcIndustrySnapshot && finalProductKey !== null ? finalProductProfiles[finalProductKey] : {}) || {};
      var aggregateUnit = npcIndustrySnapshot
        ? (npcIndustrySnapshot.populationConsumptionUnits && npcIndustrySnapshot.populationConsumptionUnits[token(rid)] ||
          npcIndustrySnapshot.productionRows && npcIndustrySnapshot.productionRows[token(rid)] &&
            npcIndustrySnapshot.productionRows[token(rid)].unit ||
          npcIndustrySnapshot.factoryInputRows && npcIndustrySnapshot.factoryInputRows[token(rid)] &&
            npcIndustrySnapshot.factoryInputRows[token(rid)].unit)
        : null;
      var inputQty = factoryInputsLookup.value(rid);
      if (inputQty === null) inputQty = 0;
      var inputDailyRate = factoryInputDailyRatesLookup
        ? factoryInputDailyRatesLookup.value(rid) : 0;
      if (inputDailyRate === null) inputDailyRate = 0;
      var activeFactoryInputDailyRate = activeFactoryInputRatesLookup.value(rid);
      if (activeFactoryInputDailyRate === null) activeFactoryInputDailyRate = 0;
      var combinedFactoryInputFloor = Math.max(inputDailyRate, activeFactoryInputDailyRate);
      var rowStageStartedAt = demandPerfEnabled ? demandNow() : 0;
      var npcPopulationRate = npcIndustrySnapshot
        ? resourceValue(npcIndustrySnapshot.populationConsumptionPerDay, rid) : null;
      var populationDemandRow = npcIndustrySnapshot &&
        object(npcIndustrySnapshot.populationConsumptionRows) &&
        npcIndustrySnapshot.populationConsumptionRows[token(rid)];
      if (npcIndustrySnapshot && npcPopulationRate === null && activeFactoryInputDailyRate <= 0) {
        var populationNotApplicable = populationDemandRow &&
          String(populationDemandRow.status || '').toUpperCase() === 'NOT_APPLICABLE_TO_POPULATION';
        summaries.push({
          resourceId: rid,
          status: populationNotApplicable ? 'NOT_APPLICABLE' : 'UNKNOWN',
          source: populationNotApplicable
            ? 'NPC_AGGREGATE_FACTORY_INPUT_ONLY_RESOURCE'
            : 'NPC_AGGREGATE_POPULATION_RATE_UNAVAILABLE',
          demand: null, consumption: null, demandPerDay: null, unmetDemand: null,
          productionPerDay: productionLookup.value(rid), inventoryObserved: hasInventoryBook,
          demandEvidenceStatus: populationNotApplicable ? 'NOT_APPLICABLE' : 'UNKNOWN'
        });
        continue;
      }
      var baseline = npcIndustrySnapshot
        ? {
          rate: npcPopulationRate,
          source: 'NPC_AGGREGATE_POPULATION_CONSUMPTION',
          provenance: 'SIMULATION_ONLY_PER_CAPITA_RATE',
          productionEvidenceSource: 'OMEGA_NPC_AGGREGATE_INDUSTRY_RUNTIME_V2'
        }
        : baselineFor(rid, resource, profile, runtime, metrics,
          combinedFactoryInputFloor, activeFactoryInputDailyRate,
          { consumption: consumptionLookup, production: productionLookup });
      if (demandPerf) demandPerf.resourcePhaseMs.baseline += demandNow() - rowStageStartedAt;
      if (!baseline) {
        summaries.push({
          resourceId: rid, status: 'UNKNOWN', source: 'NO_BASELINE_OR_REQUIRED_METRICS',
          demand: null, consumption: null, unmetDemand: null, inventoryObserved: hasInventoryBook
        });
        if (demandPerf) {
          var unknownRowMs = demandNow() - resourceRowStartedAt;
          demandPerf.resourceLoopCpuMs += unknownRowMs;
          if (unknownRowMs > demandPerf.maxResourceRowMs) {
            demandPerf.maxResourceRowMs = unknownRowMs;
            demandPerf.maxResourceRowId = rid;
          }
          demandPerf.unknownResourceRows++;
        }
        if (resourceIndex + 1 < resourceIds.length && demandNow() - resourceSliceStartedAt >= 32) {
          var unknownYieldStartedAt = demandPerfEnabled ? demandNow() : 0;
          await yieldToUi();
          if (demandPerf) {
            demandPerf.resourceYieldMs += demandNow() - unknownYieldStartedAt;
            demandPerf.resourceYieldCount++;
          }
          resourceSliceStartedAt = demandNow();
        }
        continue;
      }
      runtime.baselineByResource[rid] = clone(baseline);
      rowStageStartedAt = demandPerfEnabled ? demandNow() : 0;
      var currentPrice = { value: null, source: npcIndustrySnapshot ? 'NPC_AGGREGATE_FIXED_RATE' : null };
      var referencePrice = null;
      var factors;
      if (npcIndustrySnapshot) {
        factors = {
          demand: npcPopulationRate,
          unknownFactors: npcPopulationRate === null ? ['PER_CAPITA_CONSUMPTION_RATE_UNAVAILABLE'] : [],
          factors: { model: 'DIRECT_POPULATION_MULTIPLIER', population: npcIndustrySnapshot.population.value,
            perMillionPopulationRate: object(npcIndustrySnapshot.populationConsumptionRows[token(rid)])
              ? npcIndustrySnapshot.populationConsumptionRows[token(rid)].ratePerMillionPerDay : null }
        };
      } else {
        var rawCurrentPrice = marketPrice(cid, rid, trade, tradePriceLookup);
        currentPrice = {
          value: rawCurrentPrice.value === null ? null : rawCurrentPrice.value * importCostMultiplier,
          source: rawCurrentPrice.source
            ? rawCurrentPrice.source + (importCostMultiplier !== 1 ? ':FINANCIAL_TRANSMISSION_IMPORT_COST' : '')
            : null
        };
        if (referencePriceLookup.get(rid) == null && currentPrice.value !== null) {
          refPrices[rid] = currentPrice.value;
        }
        referencePrice = referencePriceLookup.value(rid);
        if (referencePrice === null && refPrices[rid] != null) referencePrice = finite(refPrices[rid]);
        if (demandPerf) demandPerf.resourcePhaseMs.marketPrice += demandNow() - rowStageStartedAt;
        rowStageStartedAt = demandPerfEnabled ? demandNow() : 0;
        factors = calculateDemand({
          config: cfg, profile: profile, baselineRate: baseline.rate,
          reference: metrics.reference, current: {
            population: metrics.current.population.value,
            gdpPerCapita: metrics.current.gdpPerCapita.value,
            industry: metrics.current.industry.value,
            militaryPersonnel: metrics.current.militaryPersonnel.value
          },
          currentPrice: currentPrice.value, referencePrice: referencePrice,
          priceSource: currentPrice.source,
          policyMultiplier: policyMultiplier(resource, rid, policyLookup), warActive: dailyWarActive
        });
      }
      if (demandPerf) demandPerf.resourcePhaseMs.demandFormula += demandNow() - rowStageStartedAt;
      // Resource demand falls with reduced real household purchasing power; higher import
      // costs also enter the existing price-elasticity formula above. Industry/producer
      // cost pressure is supplied to the strategy telemetry and trade unit-price runtime.
      var hasActiveFactoryInputSignal = activeFactoryInputDailyRate > 0;
      var factoryOnlyBaseline = baseline.source === 'ACTIVE_FACTORY_INPUT_REQUIREMENT_PROXY';
      var consumerDemanded = npcIndustrySnapshot
        ? (npcPopulationRate === null ? 0 : Math.max(0, npcPopulationRate))
        : (factoryOnlyBaseline ? 0 : Math.max(0, factors.demand) * purchasingPowerMultiplier);
      var factoryDemanded = Math.max(inputDailyRate, activeFactoryInputDailyRate);
      // Population demand and factory input demand may overlap. Reuse the
      // established max() rule; do not count the same resource twice.
      var demanded = npcIndustrySnapshot
        ? Math.max(consumerDemanded, factoryDemanded)
        : (hasActiveFactoryInputSignal
          ? Math.max(consumerDemanded, factoryDemanded)
          : Math.max(inputDailyRate, factors.demand) * purchasingPowerMultiplier);
      factors.factors.financialTransmission = {
        householdPurchasingPowerMultiplier: purchasingPowerMultiplier,
        importCostMultiplier: importCostMultiplier,
        producerCostMultiplier: producerCostMultiplier,
        source: transmission ? 'OMEGA_ECONOMIC_TRANSMISSION' : 'BASELINE_NO_TRANSMISSION'
      };
      factors.transmittedDemand = demanded;
      var demandThisTurn = demanded * turnDays;
      // Player factories debit their own recipe inputs during production.
      // NPC factories are aggregate math only, so this same national-demand
      // batch must also debit their aggregate factory-input requirement once.
      // The max(population, factory input) overlap rule above prevents double use.
      var consumerDemandThisTurn = (npcIndustrySnapshot
        ? demanded : (hasActiveFactoryInputSignal ? consumerDemanded : demanded)) * turnDays;
      var consumptionKey = outputConsumptionLookup.key(rid) || rid;
      outputConsumption[consumptionKey] = npcIndustrySnapshot
        ? demanded : (hasActiveFactoryInputSignal ? consumerDemanded : demanded);
      var stockValue = hasInventoryBook ? inventoryLookup.value(rid) : null;
      var stock = stockValue === null && hasInventoryBook ? 0 :
        (stockValue === null ? null : Math.max(0, stockValue));
      var protectedQty = stock === null ? null : Math.min(stock, protectedStock(resource, rid, protectedLookup));
      var spendable = stock === null ? null : Math.max(0, stock - protectedQty);
      var nonFactoryDemand = Math.max(0, consumerDemandThisTurn - inputQty);
      var consumeRequest = stock === null ? 0 : Math.min(nonFactoryDemand, spendable);
      var consumed = 0, pendingConsumeIndex = -1;
      var consumeStatus = stock === null ? 'UNKNOWN_INVENTORY' : (consumeRequest > 0 ? 'QUEUED_FOR_BATCH' : 'NO_DEBIT_REQUIRED');
      if (consumeRequest > 0) {
        var tx = 'NAT-CONSUME-' + currentTurn() + '-' + cid + '-' + token(rid);
        pendingConsumeIndex = pendingConsumeRows.length;
        pendingConsumeRows.push({
          request: {
            resourceId: rid, quantity: consumeRequest, reason: 'NATIONAL_DEMAND',
            decisionId: tx, transactionId: tx, correlationId: tx
          },
          summary: null,
          consumerDemandThisTurn: consumerDemandThisTurn,
          inputQty: inputQty,
          demanded: demanded,
          stock: stock
        });
        if (demandPerf) demandPerf.inventoryDebitCount++;
      }
      rowStageStartedAt = demandPerfEnabled ? demandNow() : 0;
      var currentResourceState = bucket(cid, 'resource') || resource;
      var currentInventory = object(currentResourceState.inventory);
      if (currentInventory !== inventoryMap) {
        inventoryMap = currentInventory;
        inventoryLookup.rebind(inventoryMap);
      }
      var currentProtectedMap = protectedStockMap(currentResourceState);
      if (currentProtectedMap !== protectedMap) {
        protectedMap = currentProtectedMap;
        protectedLookup.rebind(protectedMap);
      }
      var inventoryAfter = hasInventoryBook ? inventoryLookup.value(rid) : null;
      if (hasInventoryBook && inventoryAfter === null) inventoryAfter = 0;
      var fulfilled = stock === null ? null : Math.min(consumerDemandThisTurn, inputQty + consumed);
      var unmet = fulfilled === null ? null : Math.max(0, consumerDemandThisTurn - fulfilled);
      var remainingSpendable = inventoryAfter === null ? null : Math.max(0, inventoryAfter - protectedStock(currentResourceState, rid, protectedLookup));
      if (demandPerf) demandPerf.resourcePhaseMs.inventoryRefresh += demandNow() - rowStageStartedAt;
      rowStageStartedAt = demandPerfEnabled ? demandNow() : 0;
      var coverage = remainingSpendable === null ? null : (demanded > 0 ? remainingSpendable / demanded : null);
      var pending = pendingByResource[token(rid)] || 0;
      var coverageTarget = playerSupplyWindowActive
        ? playerSupplyTargetDays
        : Math.max(0, finite(profile.stockCoverageDays) === null
          ? (finite(profile.stockCoverageTurns) === null ? minCoverageDays : finite(profile.stockCoverageTurns))
          : finite(profile.stockCoverageDays));
      var lowStockCoverage = coverage !== null && demanded > 0 && coverage < coverageTarget;
      var shortagePressure = unmet !== null && consumerDemandThisTurn > 0 ? clamp(unmet / consumerDemandThisTurn, 0, 1) : 0;
      var coveragePressure = coverage !== null && coverageTarget > 0 ? clamp((coverageTarget - coverage) / coverageTarget, 0, 1) : 0;
      var score = Math.max(shortagePressure, lowStockCoverage ? coveragePressure : 0) * (finite(profile.priority) || 1);
      var summary = {
        resourceId: rid, unit: aggregateUnit || profile.unit || null,
        status: stock === null ? 'WAITING_FOR_INVENTORY' : (unmet > 1e-9 ? 'SHORTAGE' : (lowStockCoverage ? 'LOW_COVERAGE' : 'BALANCED')),
        baselineRate: baseline.rate, baselineSource: baseline.source,
        baselineProvenance: baseline.provenance || 'LEGACY_PROVENANCE_UNSPECIFIED',
        baselineEvidenceSource: baseline.productionEvidenceSource || baseline.evidencePath || baseline.coefficientSource || null,
        baselineDomesticUseShare: finite(baseline.domesticUseShare),
        baselineDomesticUseShareSource: baseline.domesticUseShareSource || null,
        demand:demanded, demandPerDay:demanded, demandThisTurn:demandThisTurn,
        consumerDemandPerDay:hasActiveFactoryInputSignal ? consumerDemanded : demanded,
        activeFactoryInputDemandPerDay:activeFactoryInputDailyRate,
        activeFactoryInputDemandSources:clone(activeFactoryInputSourcesByResource[token(rid)] ||
          activeFactoryInputSourcesByResource[rid] || []),
        activeFactoryInputDemandIsSimulationOnly:(activeFactoryInputSourcesByResource[token(rid)] ||
          activeFactoryInputSourcesByResource[rid] || []).some(function (row) { return row.simulationOnlyUnitBridge === true; }),
        completedFactoryInputRatePerDay:inputDailyRate,
        aggregateFactoryInputDemandPerDay:npcIndustrySnapshot ? factoryDemanded : null,
        factoryConsumption:npcIndustrySnapshot ? (factoryDemanded * turnDays) : inputQty,
        nationalConsumption:consumed,
        fulfilledDemand: fulfilled, unmetDemand: unmet,
        inventoryBefore: stock, inventoryAfter: inventoryAfter, protectedStock: protectedQty,
        spendableStockAfter: remainingSpendable, stockCoverageDays: coverage, stockCoverageTurns: coverage,
        stockCoverageTargetDays: coverageTarget, stockCoverageTargetTurns: coverageTarget,
        lowStockCoverage: lowStockCoverage, pendingImportQuantity: pending,
        unresolvedImportRequestCount: unresolvedImportRequestsByResource[token(rid)] || 0,
        priority: finite(profile.priority) || 1, procurementScore: score,
        consumeStatus: consumeStatus, price: currentPrice.value, turnDurationDays: turnDays,
        formula: factors
      };
      summaries.push(summary);
      if (pendingConsumeIndex >= 0) pendingConsumeRows[pendingConsumeIndex].summary = summary;
      if (demandPerf) {
        demandPerf.resourcePhaseMs.summary += demandNow() - rowStageStartedAt;
        var resourceRowMs = demandNow() - resourceRowStartedAt;
        demandPerf.resourceLoopCpuMs += resourceRowMs;
        if (resourceRowMs > demandPerf.maxResourceRowMs) {
          demandPerf.maxResourceRowMs = resourceRowMs;
          demandPerf.maxResourceRowId = rid;
        }
      }
      if (resourceIndex + 1 < resourceIds.length && demandNow() - resourceSliceStartedAt >= 32) {
        var yieldStartedAt = demandPerfEnabled ? demandNow() : 0;
        await yieldToUi();
        if (demandPerf) {
          demandPerf.resourceYieldMs += demandNow() - yieldStartedAt;
          demandPerf.resourceYieldCount++;
        }
        resourceSliceStartedAt = demandNow();
      }
    }

    var batchTransactionStartedAt = demandPerfEnabled ? demandNow() : 0;
    // Inventory runtime accepts up to 64 resource debits in one atomic command.
    // Consolidate the daily demand pass so growing batch/shipment indexes are built
    // once per country-day instead of once for every four resource rows.
    var consumeBatchSize = 64;
    for (var consumeOffset = 0, consumeBatchIndex = 0;
         consumeOffset < pendingConsumeRows.length;
         consumeOffset += consumeBatchSize, consumeBatchIndex++) {
      var consumeChunk = pendingConsumeRows.slice(consumeOffset, consumeOffset + consumeBatchSize);
      // The transaction shape changed from four-row batches to bounded 64-row batches.
      // Version the command identity to avoid colliding with an older persisted batch-0 payload.
      var batchId = 'NAT-CONSUME-BATCH-V2-' + currentTurn() + '-' + cid + '-' + consumeBatchIndex;
      var batchStartedAt = demandPerfEnabled ? demandNow() : 0;
      var batchDispatch = dispatch('resource', 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH', cid, {
        consumptions: consumeChunk.map(function (row) { return row.request; }),
        reason: 'NATIONAL_DEMAND', transactionId: batchId, correlationId: batchId
      }, batchId);
      var batchEndedAt = demandPerfEnabled ? demandNow() : 0;
      var batchItems = batchDispatch && batchDispatch.result && Array.isArray(batchDispatch.result.items)
        ? batchDispatch.result.items : [];
      if (demandPerf) {
        demandPerf.batchTransactionMs += batchEndedAt - batchStartedAt;
        demandPerf.inventoryDebitBatchCount++;
      }
      for (var consumeResultIndex = 0; consumeResultIndex < consumeChunk.length; consumeResultIndex++) {
        var pendingConsume = consumeChunk[consumeResultIndex];
        var itemResult = batchItems[consumeResultIndex] || {};
        var accepted = itemResult.accepted === true;
        var actualConsumed = accepted ? (finite(itemResult.quantity) || pendingConsume.request.quantity) : 0;
        var targetSummary = pendingConsume.summary;
        if (!targetSummary) continue;
        targetSummary.nationalConsumption = actualConsumed;
        targetSummary.consumeStatus = accepted ? 'APPLIED' :
          (itemResult.reason || batchDispatch && (batchDispatch.reason ||
            batchDispatch.result && batchDispatch.result.reason) || batchDispatch && batchDispatch.status || 'FAILED');
      }
      if (consumeOffset + consumeBatchSize < pendingConsumeRows.length) {
        var batchYieldStartedAt = demandPerfEnabled ? demandNow() : 0;
        await yieldToUi();
        if (demandPerf) {
          demandPerf.resourceYieldMs += demandNow() - batchYieldStartedAt;
          demandPerf.resourceYieldCount++;
        }
      }
    }
    var postBatchResourceState = bucket(cid, 'resource') || resource;
    var postBatchInventory = object(postBatchResourceState.inventory);
    if (hasInventoryBook && postBatchInventory && postBatchInventory !== inventoryMap) {
      inventoryMap = postBatchInventory;
      inventoryLookup.rebind(inventoryMap);
    }
    var postBatchProtected = protectedStockMap(postBatchResourceState);
    if (postBatchProtected !== protectedMap) {
      protectedMap = postBatchProtected;
      protectedLookup.rebind(protectedMap);
    }
    pendingConsumeRows.forEach(function (pendingConsume) {
      var summary = pendingConsume.summary;
      if (!summary) return;
      var rid = summary.resourceId;
      var inventoryAfterValue = hasInventoryBook ? inventoryLookup.value(rid) : null;
      if (hasInventoryBook && inventoryAfterValue === null) inventoryAfterValue = 0;
      var protectedAfter = pendingConsume.stock === null ? null :
        Math.min(inventoryAfterValue, protectedStock(postBatchResourceState, rid, protectedLookup));
      var remainingSpendable = inventoryAfterValue === null ? null :
        Math.max(0, inventoryAfterValue - (protectedAfter || 0));
      var fulfilled = pendingConsume.stock === null ? null :
        Math.min(pendingConsume.consumerDemandThisTurn,
          pendingConsume.inputQty + (finite(summary.nationalConsumption) || 0));
      var unmet = fulfilled === null ? null :
        Math.max(0, pendingConsume.consumerDemandThisTurn - fulfilled);
      var coverage = remainingSpendable === null ? null :
        (pendingConsume.demanded > 0 ? remainingSpendable / pendingConsume.demanded : null);
      var targetDays = finite(summary.stockCoverageTargetDays) || 0;
      var lowStockCoverage = coverage !== null && pendingConsume.demanded > 0 && coverage < targetDays;
      var shortagePressure = unmet !== null && pendingConsume.consumerDemandThisTurn > 0
        ? clamp(unmet / pendingConsume.consumerDemandThisTurn, 0, 1) : 0;
      var coveragePressure = coverage !== null && targetDays > 0
        ? clamp((targetDays - coverage) / targetDays, 0, 1) : 0;
      summary.fulfilledDemand = fulfilled;
      summary.unmetDemand = unmet;
      summary.inventoryAfter = inventoryAfterValue;
      summary.protectedStock = protectedAfter;
      summary.spendableStockAfter = remainingSpendable;
      summary.stockCoverageDays = coverage;
      summary.stockCoverageTurns = coverage;
      summary.lowStockCoverage = lowStockCoverage;
      summary.procurementScore = Math.max(shortagePressure, lowStockCoverage ? coveragePressure : 0) *
        (finite(summary.priority) || 1);
      summary.status = pendingConsume.stock === null ? 'WAITING_FOR_INVENTORY' :
        (unmet > 1e-9 ? 'SHORTAGE' : (lowStockCoverage ? 'LOW_COVERAGE' : 'BALANCED'));
    });
    if (demandPerf) {
      demandPerf.batchTransactionMs = Number(demandPerf.batchTransactionMs.toFixed(2));
      demandPerf.resourcePhaseMs.inventoryDebit = demandPerf.batchTransactionMs;
      demandPerf.totalBatchDebitMs = Number((demandNow() - batchTransactionStartedAt).toFixed(2));
    }
    var postLoopStartedAt = demandPerfEnabled ? demandNow() : 0;
    if (playerSupplyWindowActive) {
      var lifelineCfg = playerSupplyLifelineConfig();
      var lowStockWarningDays = Math.max(0, finite(lifelineCfg.lowStockWarningDays) || 30);
      var demandIncreaseThreshold = Math.max(0, finite(lifelineCfg.demandIncreaseAlertFraction) || 0.1);
      summaries.forEach(function (row) {
        if (row.stockCoverageDays !== null && row.stockCoverageDays <= lowStockWarningDays) {
          pushSupplyAlert(runtime, lifeline, cid, 'LOW_STOCK_COVERAGE', 'LOW_STOCK_COVERAGE:' + token(row.resourceId), {
            resourceId: row.resourceId, stockCoverageDays: row.stockCoverageDays, targetCoverageDays: playerSupplyTargetDays
          });
        }
        var prior = object(priorByResource[row.resourceId]);
        var priorDemand = prior && finite(prior.demandPerDay), priorStock = prior && finite(prior.inventoryAfter);
        var currentDemand = finite(row.demandPerDay), currentStock = finite(row.inventoryAfter);
        if (priorDemand !== null && priorDemand !== undefined && priorStock !== null && priorStock !== undefined &&
            currentDemand !== null && currentStock !== null &&
            currentDemand > priorDemand * (1 + demandIncreaseThreshold) && currentStock < priorStock) {
          pushSupplyAlert(runtime, lifeline, cid, 'DEMAND_RISING_STOCK_FALLING', 'DEMAND_RISING_STOCK_FALLING:' + token(row.resourceId), {
            resourceId: row.resourceId, previousDemandPerDay: priorDemand, currentDemandPerDay: currentDemand,
            previousInventory: priorStock, currentInventory: currentStock, thresholdFraction: demandIncreaseThreshold
          });
        }
      });
    }

    // The per-resource consumption rate and decision snapshot are written through
    // the existing resource-economy command authority, never as a parallel save file.
    var rowLimit = maxLedger;
    var maxHistoryTurns = Math.max(1, Math.floor(finite(cfg.maxHistoryTurns) || 128));
    runtime.lastTurn = currentTurn();
    runtime.npcIndustryInputFingerprint = npcIndustrySnapshot && npcIndustrySnapshot.inputFingerprint || null;
    runtime.status = hasInventoryBook ? 'ACTIVE' : 'WAITING_FOR_INVENTORY';
    runtime.resourceCount = summaries.length;
    runtime.byResource = {};
    summaries.forEach(function (row) { runtime.byResource[row.resourceId] = clone(row); });
    runtime.lastSummary = {
      turn: currentTurn(), status: runtime.status,
      elapsedGameTurns: elapsedTurns, elapsedGameDays: turnDays,
      modeled: summaries.filter(function (x) { return x.demand !== null; }).length,
      unknown: summaries.filter(function (x) { return x.status === 'UNKNOWN'; }).length,
      shortages: summaries.filter(function (x) { return x.unmetDemand !== null && x.unmetDemand > 1e-9; }).length,
      consumedResourceCount: summaries.filter(function (x) { return x.nationalConsumption > 0; }).length
    };
    runtime.history.push({
      turn: currentTurn(), status: runtime.status,
      resources: summaries.map(function (row) {
        return {
          resourceId: row.resourceId, status: row.status, demandPerDay: row.demandPerDay,
          demandThisTurn: row.demandThisTurn, nationalConsumption: row.nationalConsumption,
          unmetDemand: row.unmetDemand, inventoryAfter: row.inventoryAfter,
          stockCoverageDays: row.stockCoverageDays,
          totalFactor: row.formula && row.formula.totalFactor
        };
      }),
      summary: clone(runtime.lastSummary)
    });
    if (runtime.history.length > maxHistoryTurns) runtime.history.splice(0, runtime.history.length - maxHistoryTurns);

    if (demandPerf) demandPerf.postLoopMs = Number((demandNow() - postLoopStartedAt).toFixed(2));
    var publishStartedAt = demandPerfEnabled ? demandNow() : 0;
    var publish = dispatch('resource', 'OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME', cid, {
      consumption: outputConsumption, demandRuntime: runtime,
      correlationId: 'DEMAND-' + currentTurn() + '-' + cid
    });
    if (demandPerf) demandPerf.publicationMs = Number((demandNow() - publishStartedAt).toFixed(2));
    var publishStatus = publish && publish.status || 'UNKNOWN';
    if (!publish || publish.status !== 'APPLIED' || (publish.result && publish.result.accepted === false)) {
      runtime.publishStatus = publish && publish.result && publish.result.reason || publish && publish.reason || publishStatus;
    } else {
      runtime.publishStatus = 'APPLIED';
    }

    // Rank unmet critical needs and ask the existing autonomy orchestrator to route
    // at most N procurement decisions. It may wait for supplier/price/access evidence.
    var procurementStartedAt = demandPerfEnabled ? demandNow() : 0;
    var procurement = [];
    var canProcure = autoProcure && !!player &&
      (player !== cid || allowPlayerProcurement || playerSupplyWindowActive) &&
      hasInventoryBook && g.OmegaOpponentAutonomy && typeof g.OmegaOpponentAutonomy.routeDecision === 'function';
    if (canProcure) {
      summaries.forEach(function (row) {
        if (row.demandPerDay === null || row.demandPerDay <= 0 ||
            !((row.unmetDemand !== null && row.unmetDemand > 1e-9) || row.lowStockCoverage === true)) return;
        // Do not duplicate an undecided trade request. It is not counted as inbound
        // inventory; once accepted/rejected, the next tick reevaluates the coverage.
        if ((unresolvedImportRequestsByResource[token(row.resourceId)] || 0) > 0) return;
        var availablePending = pendingByResource[token(row.resourceId)] || 0;
        var targetDays = Math.max(bufferDays, finite(row.stockCoverageTargetDays) || finite(row.stockCoverageTargetTurns) || 0);
        var spendable = Math.max(0, row.spendableStockAfter || 0);
        var bufferTarget = Math.max(0, row.demandPerDay * targetDays - spendable - availablePending);
        var uncoveredDemand = Math.max(0, (row.unmetDemand || 0) - availablePending);
        var quantity = Math.max(uncoveredDemand, bufferTarget);
        quantity = Math.min(quantity, row.demandPerDay * maxPurchaseDays);
        if (!(quantity > 1e-9)) return;
        procurement.push({ row: row, quantity: quantity, score: row.procurementScore || 0 });
      });
      procurement.sort(function (a, b) { return b.score - a.score || token(a.row.resourceId).localeCompare(token(b.row.resourceId)); });
      var maxDecisions = playerSupplyWindowActive
        ? Math.max(1, Math.floor(finite(playerSupplyLifelineConfig().maxDecisionsPerTurn) || 4))
        : Math.max(0, Math.floor(finite(cfg.maxProcurementDecisionsPerCountryPerTurn) || 2));
      procurement = procurement.slice(0, maxDecisions);
      procurement = procurement.map(function (entry) {
        var decisionId = 'RESOURCE-NEED-' + currentTurn() + '-' + cid + '-' + token(entry.row.resourceId);
        var decision = {
          decisionId: decisionId, countryId: cid, scenarioId: 'RESOURCE_DEFICIT',
          supplyWindowId: playerSupplyWindowActive ? lifeline.policyId : null,
          supplyWindowTermDays: playerSupplyWindowActive ? lifeline.termDays : null,
          supplyWindowRemainingDays: playerSupplyWindowActive ? lifeline.remainingGameDays : null,
          supplyWindowTargetCoverageDays: playerSupplyWindowActive ? playerSupplyTargetDays : null,
          candidateActions: ['IMPORT', 'RESERVE_RELEASE', 'DOMESTIC_EXPANSION', 'SUBSTITUTION', 'EFFICIENCY', 'SUPPLIER_CHANGE'],
          goal: { priorityClass: entry.row.priority >= 8 ? 'PRESSURE' : 'OPPORTUNITY' },
          runtimeMeasurement: {
            resourceId: entry.row.resourceId, required: entry.row.demandThisTurn,
            requiredPerDay: entry.row.demandPerDay,
            available: Math.max(0, entry.row.spendableStockAfter || 0), gap: entry.row.unmetDemand,
            quantity: entry.quantity,
            selected: { action: 'IMPORT', quantity: entry.quantity },
            source: 'OMEGA_RESOURCE_NATIONAL_DEMAND_RUNTIME'
          }
        };
        try {
          var routed = g.OmegaOpponentAutonomy.routeDecision(decision, currentTurn());
          var queued = routed && routed.status === 'READY_TO_QUEUE' && !!routed.command;
          return {
            resourceId: entry.row.resourceId, decisionId: decisionId, quantity: entry.quantity,
            supplyWindowId: playerSupplyWindowActive ? lifeline.policyId : null,
            supplyWindowTermDays: playerSupplyWindowActive ? lifeline.termDays : null,
            status: queued ? 'QUEUED' : (routed && routed.status || 'WAITING_FOR_EVIDENCE'),
            selectedAction: routed && routed.route && routed.route.selectedAction || null,
            reason: queued ? null : (routed && routed.route && (routed.route.reason || routed.route.status) || 'AUTONOMY_DID_NOT_QUEUE'),
            turn: currentTurn()
          };
        } catch (error) {
          return { resourceId: entry.row.resourceId, decisionId: decisionId, quantity: entry.quantity,
            status: 'FAILED', reason: String(error && error.message || error), turn: currentTurn() };
        }
      });
      runtime.procurementDecisions = (runtime.procurementDecisions || []).concat(procurement).slice(-rowLimit);
      runtime.lastProcurementTurn = currentTurn();
      if (playerSupplyWindowActive && lifeline) {
        procurement.forEach(function (row) {
          if (row.status !== 'QUEUED') {
            pushSupplyAlert(runtime, lifeline, cid, 'PROCUREMENT_BLOCKED', 'PROCUREMENT_BLOCKED:' + token(row.resourceId) + ':' + token(row.reason || row.status), {
              resourceId: row.resourceId, procurementStatus: row.status, reason: row.reason || null
            });
          }
        });
      }
    }
    var telemetryPublicationStartedAt = demandPerfEnabled ? demandNow() : 0;
    var finalPublish = dispatch('resource', 'OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME', cid, {
      consumption: {}, demandRuntime: clone(runtime),
      correlationId: 'DEMAND-TELEMETRY-' + currentTurn() + '-' + cid
    });
    if (demandPerf) {
      demandPerf.telemetryPublicationMs = Number((demandNow() - telemetryPublicationStartedAt).toFixed(2));
      demandPerf.procurementMs = Number((demandNow() - procurementStartedAt).toFixed(2));
      demandPerf.totalMs = Number((demandNow() - demandStartedAt).toFixed(2));
      demandPerf.indexLookups = {
        profiles: profileLookup.lookups(), completedFactoryInputs: factoryInputsLookup.lookups(),
        factoryInputDailyRates: factoryInputDailyRatesLookup.lookups(),
        activeFactoryInputs: activeFactoryInputRatesLookup.lookups(), consumption: consumptionLookup.lookups(),
        production: productionLookup.lookups(), inventory: inventoryLookup.lookups(),
        protectedStock: protectedLookup.lookups(), tradePrices: tradePriceLookup.lookups(),
        policy: policyLookup.lookups(), referencePrices: referencePriceLookup.lookups()
      };
      try { console.info('[SAB34_PROGRESS] NATIONAL_DEMAND_DETAIL ' + JSON.stringify(demandPerf)); } catch (_) {}
    }
    if (finalPublish && finalPublish.status !== 'APPLIED') runtime.telemetryPublishStatus = finalPublish.reason || finalPublish.status;
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
        g.dispatchEvent(new g.CustomEvent('OMEGA_RESOURCE_NATIONAL_DEMAND_UPDATED', {
          detail: { countryId: cid, turn: currentTurn(), summary: clone(runtime.lastSummary) }
        }));
      }
    } catch (_) {}
    return {
      countryId: cid, turn: currentTurn(),
      status: runtime.status, publishStatus: runtime.publishStatus || publishStatus,
      elapsedGameTurns: elapsedTurns, elapsedGameDays: turnDays,
      resourceCount: summaries.length,
      modeled: runtime.lastSummary.modeled, unknown: runtime.lastSummary.unknown,
      shortages: runtime.lastSummary.shortages,
      consumedResourceCount: runtime.lastSummary.consumedResourceCount,
      procurement: clone(procurement), resources: clone(summaries)
    };
  }

  function finalProfiles() {
    var all = g.__OmegaResourceEconomyRules || {};
    var cfg = object(all.finalProductProfiles) || object(rules().finalProductProfiles);
    if (cfg && Object.keys(cfg).length) return cfg;
    return {};
  }

  function evaluateFinalProductDemand(countryId, options) {
    var cid = canonical(countryId), opts = options || {};
    var resource = bucket(cid, 'resource') || {};
    var trade = bucket(cid, 'trade') || {};
    var finance = bucket(cid, 'finance') || {};
    var profileMap = Object.assign({}, finalProfiles(), object(opts.profiles) || {});
    var productIds = Object.keys(profileMap);
    if (!productIds.length) {
      return { countryId: cid, turn: currentTurn(), status: 'NO_FINAL_PRODUCT_PROFILES', items: [] };
    }
    var runtime = object(resource.demandRuntime) || {};
    var metrics = referenceContext(resource, cid, runtime);
    var pop = metrics.current && metrics.current.population ? finite(metrics.current.population.value) : null;
    if (pop === null || pop <= 0) {
      return { countryId: cid, turn: currentTurn(), status: 'POPULATION_UNOBSERVED', items: [] };
    }
    var turnDays = simulationTurnDays();
    var inventory = object(resource.inventory) || {};
    var govTreasury = finite(finance.available) !== null ? finite(finance.available) : finite(finance.reserves);
    var transmission = g.OmegaEconomicTransmissionRuntime || (g.Omega && g.Omega.EconomicTransmission);
    var ppMult = 1;
    try {
      if (transmission && typeof transmission.getHouseholdPurchasingPowerMultiplier === 'function') {
        var pp = finite(transmission.getHouseholdPurchasingPowerMultiplier(cid));
        if (pp !== null && pp > 0) ppMult = clamp(pp, 0.2, 1.5);
      }
    } catch (_) {}
    var items = [];
    productIds.forEach(function (rid) {
      var prof = object(profileMap[rid]) || {};
      var coeff = finite(prof.basePerMillionPopulation);
      if (coeff === null || coeff <= 0) return;
      var baselineRate = coeff * pop / 1000000;
      var factors = calculateDemand({
        config: rules(),
        profile: prof,
        baselineRate: baselineRate,
        reference: metrics.reference,
        current: {
          population: pop,
          gdpPerCapita: metrics.current.gdpPerCapita.value,
          industry: metrics.current.industry.value,
          militaryPersonnel: metrics.current.militaryPersonnel.value
        },
        currentPrice: null,
        referencePrice: null,
        priceSource: null,
        policyMultiplier: policyMultiplier(resource, rid),
        warActive: warActive(cid)
      });
      var buyerType = String(prof.buyerType || 'HOUSEHOLD_RETAIL').toUpperCase();
      var demandPerDay = Math.max(0, finite(factors.demand) || 0) * (buyerType === 'HOUSEHOLD_RETAIL' ? ppMult : 1);
      var demandThisTurn = demandPerDay * turnDays;
      var stock = resourceValue(inventory, rid);
      if (stock === null) stock = 0;
      var budgetCap = buyerType === 'GOVERNMENT_PROCUREMENT' && prof.debitGovernmentTreasury === true
        ? (govTreasury !== null ? Math.max(0, govTreasury) : null)
        : (opts.householdBudget != null ? finite(opts.householdBudget) : null);
      items.push({
        resourceId: rid,
        buyerType: buyerType,
        unit: prof.unit || null,
        demandPerDay: demandPerDay,
        demandThisTurn: demandThisTurn,
        availableStock: stock,
        satisfiableByDomesticStock: Math.min(demandThisTurn, stock),
        unmetImportCandidate: Math.max(0, demandThisTurn - stock),
        debitGovernmentTreasury: prof.debitGovernmentTreasury === true,
        budgetAvailable: budgetCap,
        priority: finite(prof.priority) || 5
      });
    });
    return { countryId: cid, turn: currentTurn(), status: 'ACTIVE', items: items };
  }

  function submitConsumerBuyerOrders(countryId, options) {
    var cid = canonical(countryId), opts = options || {};
    var econApi = g.OmegaResourceEconomy || (g.Omega && g.Omega.ResourceEconomy);
    if (!econApi || typeof econApi.submitBuyerOrder !== 'function') {
      return { countryId: cid, turn: currentTurn(), status: 'RESOURCE_ECONOMY_UNAVAILABLE', submitted: [], settled: null };
    }
    var evalResult = evaluateFinalProductDemand(cid, opts);
    if (evalResult.status !== 'ACTIVE') {
      return { countryId: cid, turn: currentTurn(), status: evalResult.status, submitted: [], settled: null };
    }
    var submitted = [];
    evalResult.items.forEach(function (item) {
      if (!(item.demandThisTurn > 1e-9)) return;
      if (opts.onlyWhenDomesticStockAvailable === true && !(item.availableStock > 1e-9)) return;
      if (item.budgetAvailable !== null && item.budgetAvailable <= 0) return;
      var qty = opts.capToDomesticStock !== false && item.availableStock > 0
        ? Math.min(item.demandThisTurn, item.availableStock)
        : item.demandThisTurn;
      if (!(qty > 1e-9)) return;
      var res = econApi.submitBuyerOrder(cid, {
        orderId: 'FINAL-' + currentTurn() + '-' + cid + '-' + token(item.resourceId) + '-' + item.buyerType,
        buyerType: item.buyerType,
        buyerId: item.buyerType + '_' + cid,
        resourceId: item.resourceId,
        quantity: qty,
        budgetAvailable: item.budgetAvailable,
        debitGovernmentTreasury: item.debitGovernmentTreasury,
        source: 'OMEGA_RESOURCE_NATIONAL_DEMAND_FINAL_GOODS'
      });
      if (res && res.status === 'APPLIED' && res.result && res.result.accepted) {
        submitted.push(res.result.order);
      }
    });
    var settlement = null;
    if (opts.autoSettle !== false && typeof econApi.settleBuyerOrders === 'function' && submitted.length) {
      settlement = econApi.settleBuyerOrders(cid, opts);
    }
    return { countryId: cid, turn: currentTurn(), status: 'ACTIVE', evaluated: evalResult.items.length, submitted: submitted, settlement: settlement };
  }

  // Read-only per-country demand snapshot for bounded NPC planning.
  // Unlike processCountry(), this path never consumes inventory or publishes state.
  function evaluateDemand(countryId) {
    var cid = canonical(countryId), cfg = rules();
    if (!cid || !/^[A-Z]{3}$/.test(cid)) return {
      countryId: cid || null, turn: currentTurn(), status: 'SKIPPED',
      profiles: [], reason: 'COUNTRY_ID_INVALID', mode: 'READ_ONLY', stateMutation: false
    };
    if (cfg.enabled !== true) return {
      countryId: cid, turn: currentTurn(), status: 'DISABLED',
      profiles: [], reason: 'DEMAND_RULES_DISABLED', mode: 'READ_ONLY', stateMutation: false
    };
    var resource = bucket(cid, 'resource');
    if (!resource || typeof resource !== 'object') return {
      countryId: cid, turn: currentTurn(), status: 'WAITING_FOR_EVIDENCE',
      profiles: [], reason: 'RESOURCE_STATE_NOT_OBSERVED', mode: 'READ_ONLY', stateMutation: false
    };
    var cacheTurn = currentTurn();
    if (readOnlyDemandSnapshotCacheTurn !== cacheTurn) {
      readOnlyDemandSnapshotCache.clear();
      readOnlyDemandSnapshotCacheTurn = cacheTurn;
    }
    var cacheEconomy = bucket(cid, 'economy') || {};
    var cacheIndustry = object(cacheEconomy.npcIndustryRuntimeV1) ? cacheEconomy.npcIndustryRuntimeV1 : null;
    var cacheIndustryFingerprint = cacheIndustry && cacheIndustry.schemaVersion === '2.0.0'
      ? String(cacheIndustry.inputFingerprint || '') : '';
    var cacheVersion = (readOnlyDemandSnapshotCountryVersions[cid] || 0) + ':' +
      readOnlyDemandSnapshotGlobalVersion + ':' + cacheIndustryFingerprint;
    var cacheInputs = demandSnapshotInputs(cid);
    var cachedSnapshot = readOnlyDemandSnapshotCache.get(cid);
    if (cachedSnapshot && cachedSnapshot.turn === cacheTurn && cachedSnapshot.version === cacheVersion &&
        sameDemandSnapshotInputs(cachedSnapshot.inputs, cacheInputs)) {
      readOnlyDemandSnapshotMetrics.hits++;
      var cachedResult = clone(cachedSnapshot.result);
      cachedResult.cached = true;
      return cachedResult;
    }
    readOnlyDemandSnapshotMetrics.misses++;
    var priorRuntime = object(resource.demandRuntime) || {};
    var localRuntime = clone(priorRuntime);
    var npcIndustrySnapshot = npcAggregateIndustrySnapshot(cid);
    var currentPlayer = playerCountryId();
    var isNpcCountry = !!currentPlayer && cid !== currentPlayer;
    var metrics = npcIndustrySnapshot
      ? { reference: {}, current: {} }
      : referenceContext(resource, cid, localRuntime);
    var inventory = object(resource.inventory);
    var inventoryObserved = !!inventory;
    var trade = bucket(cid, 'trade') || {};
    var importRows = Array.isArray(trade.importRequests) ? trade.importRequests : [];
    var inboundByResource = {}, unresolvedByResource = {};
    importRows.forEach(function (row) {
      if (!row || !row.resourceId || isTerminalImportRequest(row)) return;
      var quantity = finite(row.remainingQuantity != null ? row.remainingQuantity : row.quantity);
      if (quantity === null || quantity <= 0) return;
      var key = token(row.resourceId);
      if (isConfirmedInboundImport(row)) inboundByResource[key] = (inboundByResource[key] || 0) + quantity;
      else unresolvedByResource[key] = (unresolvedByResource[key] || 0) + 1;
    });
    var economy = cacheEconomy;
    var finalProductProfiles = object(g.__OmegaResourceEconomyRules && g.__OmegaResourceEconomyRules.finalProductProfiles) || {};
    var activeFactoryDemand = npcIndustrySnapshot
      ? aggregateFactoryInputDemand(npcIndustrySnapshot)
      : (isNpcCountry || !currentPlayer ? { rates: {}, sources: {} } :
        activeFactoryInputDailyRates(economy.productionAssets, resource));
    var activeRates = activeFactoryDemand.rates || {};
    var activeSources = activeFactoryDemand.sources || {};
    var resourceIds = Object.keys(profiles());
    var consumption = object(resource.consumption) || {};
    var production = mergeAggregateProduction(object(resource.production) || {}, npcIndustrySnapshot);
    if (npcIndustrySnapshot) {
      Object.keys(object(npcIndustrySnapshot.populationConsumptionPerDay) || {}).forEach(function (resourceId) {
        if (!resourceIds.some(function (existing) { return token(existing) === token(resourceId); })) resourceIds.push(resourceId);
      });
    }
    [consumption, production, activeRates].forEach(function (map) {
      Object.keys(map).forEach(function (resourceId) {
        if (!resourceIds.some(function (existing) { return token(existing) === token(resourceId); })) resourceIds.push(resourceId);
      });
    });
    resourceIds = resourceIds.slice(0, 64);
    var turnDays = simulationTurnDays();
    if (turnDays === null || turnDays <= 0) turnDays = 1;
    var transmission = g.OmegaEconomicTransmissionRuntime || (g.Omega && g.Omega.EconomicTransmission);
    var purchasingPowerMultiplier = 1, importCostMultiplier = 1;
    if (!npcIndustrySnapshot) {
      try {
        if (transmission && typeof transmission.getHouseholdPurchasingPowerMultiplier === 'function') {
          var pp = finite(transmission.getHouseholdPurchasingPowerMultiplier(cid));
          if (pp !== null && pp > 0) purchasingPowerMultiplier = clamp(pp, 0.2, 1.5);
        }
        if (transmission && typeof transmission.getImportCostMultiplier === 'function') {
          var ic = finite(transmission.getImportCostMultiplier(cid));
          if (ic !== null && ic > 0) importCostMultiplier = clamp(ic, 0.4, 5);
        }
      } catch (_) {}
    }
    var coverageDays = Math.max(1, finite(cfg.autonomousTradeCoverageDays) ||
      finite(cfg.stockCoverageDays) || finite(cfg.stockCoverageTurns) || 30);
    var rows = [];
    resourceIds.forEach(function (resourceId) {
      var finalProductKey = resourceKey(finalProductProfiles, resourceId);
      var profile = profileFor(resourceId) ||
        (npcIndustrySnapshot && finalProductKey !== null ? finalProductProfiles[finalProductKey] : {}) || {};
      var aggregateUnit = npcIndustrySnapshot
        ? (npcIndustrySnapshot.populationConsumptionUnits && npcIndustrySnapshot.populationConsumptionUnits[token(resourceId)] ||
          npcIndustrySnapshot.productionRows && npcIndustrySnapshot.productionRows[token(resourceId)] &&
            npcIndustrySnapshot.productionRows[token(resourceId)].unit ||
          npcIndustrySnapshot.factoryInputRows && npcIndustrySnapshot.factoryInputRows[token(resourceId)] &&
            npcIndustrySnapshot.factoryInputRows[token(resourceId)].unit)
        : null;
      var activeRate = resourceValue(activeRates, resourceId);
      if (activeRate === null || activeRate < 0) activeRate = 0;
      var npcPopulationRate = npcIndustrySnapshot
        ? resourceValue(npcIndustrySnapshot.populationConsumptionPerDay, resourceId) : null;
      if (npcIndustrySnapshot && npcPopulationRate === null && activeRate <= 0) {
        rows.push({
          resourceId: resourceId, unit: aggregateUnit || profile.unit || null, status: inventoryObserved ? 'UNKNOWN' : 'WAITING_FOR_INVENTORY',
          demandPerDay: null, demandThisTurn: null, availableStock: inventoryObserved
            ? (resourceValue(inventory, resourceId) || 0) : null,
          spendableStockAfter: null, pendingImportQuantity: inboundByResource[token(resourceId)] || 0,
          unresolvedImportRequestCount: unresolvedByResource[token(resourceId)] || 0,
          stockCoverageTargetDays: coverageDays, procurementScore: null, priority: finite(profile.priority) || 1,
          unmetDemand: null, deficit: null, surplus: null, productionPerDay: resourceValue(production, resourceId),
          productionEvidenceStatus: resourceValue(production, resourceId) === null ? 'UNKNOWN' :
            (npcIndustrySnapshot.productionRows && npcIndustrySnapshot.productionRows[token(resourceId)]
              ? 'SIMULATED_AGGREGATE_FACTORY_CAPACITY' : 'OBSERVED'),
          domesticBalancePerDay: null, demandSource: 'PER_CAPITA_CONSUMPTION_RATE_UNAVAILABLE',
          demandProvenance: 'UNKNOWN', demandEvidenceStatus: 'UNKNOWN',
          inventoryObserved: inventoryObserved, unknownFactors: ['PER_CAPITA_CONSUMPTION_RATE_UNAVAILABLE']
        });
        return;
      }
      var baseline = npcIndustrySnapshot
        ? {
          rate: npcPopulationRate === null ? activeRate : npcPopulationRate,
          source: npcPopulationRate === null ? 'ACTIVE_FACTORY_INPUT_REQUIREMENT_PROXY' : 'NPC_AGGREGATE_POPULATION_CONSUMPTION',
          provenance: 'SIMULATION_ONLY_PER_CAPITA_RATE'
        }
        : baselineFor(resourceId, resource, profile, localRuntime, metrics, activeRate, activeRate);
      var rawStockValue = inventoryObserved ? resourceValue(inventory, resourceId) : null;
      var stockValue = !inventoryObserved ? null : (rawStockValue === null ? 0 : Math.max(0, rawStockValue));
      var protectedValue = stockValue === null ? null : Math.min(stockValue, protectedStock(resource, resourceId));
      var spendable = stockValue === null ? null : Math.max(0, stockValue - protectedValue);
      var inbound = inboundByResource[token(resourceId)] || 0;
      var unresolved = unresolvedByResource[token(resourceId)] || 0;
      var priority = finite(profile.priority);
      if (priority === null) priority = 1;
      if (!baseline || finite(baseline.rate) === null || finite(baseline.rate) < 0) {
        rows.push({
          resourceId: resourceId, unit: aggregateUnit || profile.unit || null, status: stockValue === null ? 'WAITING_FOR_INVENTORY' : 'UNKNOWN',
          demandPerDay: null, demandThisTurn: null, availableStock: stockValue, spendableStockAfter: spendable,
          pendingImportQuantity: inbound, unresolvedImportRequestCount: unresolved,
          stockCoverageTargetDays: coverageDays, procurementScore: null, priority: priority,
          unmetDemand: null, deficit: null, surplus: null,
          productionPerDay: resourceValue(production, resourceId),
          productionEvidenceStatus: resourceValue(production, resourceId) === null ? 'UNKNOWN' : 'OBSERVED',
          domesticBalancePerDay: null,
          demandSource: 'NO_BASELINE_OR_REQUIRED_METRICS', demandProvenance: 'UNKNOWN',
          demandEvidenceStatus: 'UNKNOWN', inventoryObserved: stockValue !== null,
          unknownFactors: ['DEMAND_BASELINE']
        });
        return;
      }
      var currentPrice = null;
      var factors;
      if (npcIndustrySnapshot) {
        factors = {
          demand: npcPopulationRate,
          unknownFactors: npcPopulationRate === null ? ['PER_CAPITA_CONSUMPTION_RATE_UNAVAILABLE'] : [],
          factors: { model: 'DIRECT_POPULATION_MULTIPLIER', population: npcIndustrySnapshot.population.value }
        };
      } else {
        var currentPriceRaw = marketPrice(cid, resourceId, trade);
        currentPrice = currentPriceRaw.value === null ? null : currentPriceRaw.value * importCostMultiplier;
        var referencePrices = object(localRuntime.referencePriceByResource) || {};
        var referencePrice = finite(referencePrices[resourceId]);
        if (referencePrice === null && currentPrice !== null) referencePrice = currentPrice;
        factors = calculateDemand({
          config: cfg, profile: profile, baselineRate: baseline.rate, reference: metrics.reference,
          current: {
            population: metrics.current.population.value,
            gdpPerCapita: metrics.current.gdpPerCapita.value,
            industry: metrics.current.industry.value,
            militaryPersonnel: metrics.current.militaryPersonnel.value
          },
          currentPrice: currentPrice, referencePrice: referencePrice, priceSource: currentPriceRaw.source,
          policyMultiplier: policyMultiplier(resource, resourceId), warActive: warActive(cid)
        });
      }
      var factoryOnlyBaseline = baseline.source === 'ACTIVE_FACTORY_INPUT_REQUIREMENT_PROXY';
      var consumerDemanded = npcIndustrySnapshot
        ? (factoryOnlyBaseline ? 0 : (npcPopulationRate === null ? 0 : npcPopulationRate))
        : (factoryOnlyBaseline ? 0 : Math.max(0, factors.demand) * purchasingPowerMultiplier);
      var dailyDemand = activeRate > 0 ? Math.max(consumerDemanded, activeRate) :
        Math.max(0, factors.demand) * purchasingPowerMultiplier;
      if (!Number.isFinite(dailyDemand) || dailyDemand < 0) dailyDemand = null;
      var demandThisTurn = dailyDemand === null ? null : dailyDemand * turnDays;
      var targetDays = Math.max(1, finite(profile.stockCoverageDays) || finite(profile.stockCoverageTurns) || coverageDays);
      var deficit = spendable === null || dailyDemand === null ? null :
        Math.max(0, dailyDemand * targetDays - spendable - inbound);
      var unmet = spendable === null || demandThisTurn === null ? null : Math.max(0, demandThisTurn - spendable);
      var surplus = spendable === null || dailyDemand === null ? null : Math.max(0, spendable - dailyDemand * coverageDays);
      var coverage = spendable === null || dailyDemand === null || dailyDemand <= 0 ? null : spendable / dailyDemand;
      var score = deficit === null ? null : clamp(deficit / Math.max(1, dailyDemand * targetDays), 0, 1) * priority;
      var status = stockValue === null ? 'WAITING_FOR_INVENTORY' :
        deficit !== null && deficit > 1e-8 ? 'SHORTAGE' :
        coverage !== null && coverage < targetDays ? 'LOW_COVERAGE' : 'BALANCED';
      var evidenceStatus = baseline.provenance === 'OBSERVED' || baseline.provenance === 'OBSERVED_FACTORY_INPUT_PROXY'
        ? 'OBSERVED' : (baseline.provenance ? 'MODELED' : 'UNKNOWN');
      rows.push({
        resourceId: resourceId, unit: aggregateUnit || profile.unit || null, status: status,
        demandPerDay: dailyDemand, demandThisTurn: demandThisTurn, availableStock: stockValue,
        spendableStockAfter: spendable, protectedStock: protectedValue,
        pendingImportQuantity: inbound, unresolvedImportRequestCount: unresolved,
        stockCoverageDays: coverage, stockCoverageTargetDays: targetDays,
        procurementScore: score, priority: priority, unmetDemand: unmet,
        deficit: deficit, surplus: surplus, demandSource: baseline.source || null,
        demandProvenance: baseline.provenance || 'UNKNOWN', demandEvidenceStatus: evidenceStatus,
        productionPerDay: resourceValue(production, resourceId),
        productionEvidenceStatus: resourceValue(production, resourceId) === null ? 'UNKNOWN' :
          (npcIndustrySnapshot && object(npcIndustrySnapshot.productionRows) &&
            object(npcIndustrySnapshot.productionRows[token(resourceId)]) ? 'SIMULATED_AGGREGATE_FACTORY_CAPACITY' : 'OBSERVED'),
        domesticBalancePerDay: resourceValue(production, resourceId) === null ? null : resourceValue(production, resourceId) - dailyDemand,
        baselineRate: baseline.rate, currentPrice: currentPrice, inventoryObserved: stockValue !== null,
        activeFactoryInputDemandPerDay: activeRate,
        activeFactoryInputDemandSources: clone(activeSources[token(resourceId)] || activeSources[resourceId] || []),
        unknownFactors: clone(factors.unknownFactors || [])
      });
    });
    rows.sort(function (a, b) {
      return (finite(b.procurementScore) || 0) - (finite(a.procurementScore) || 0) ||
        (finite(b.priority) || 0) - (finite(a.priority) || 0) ||
        token(a.resourceId).localeCompare(token(b.resourceId));
    });
    var result = {
      countryId: cid, turn: currentTurn(), status: inventoryObserved ? 'ACTIVE' : 'PARTIAL',
      profiles: rows, resourceCount: rows.length,
      evidenceAuthority: 'RESOURCE_MINISTRY_READ_ONLY_NATIONAL_DEMAND_SNAPSHOT',
      mode: 'READ_ONLY', stateMutation: false, targetStockCoverageDays: coverageDays,
      inventoryObserved: inventoryObserved,
      npcIndustryInputFingerprint: npcIndustrySnapshot && npcIndustrySnapshot.inputFingerprint || null
    };
    readOnlyDemandSnapshotCache.set(cid, {
      turn: cacheTurn, version: cacheVersion, inputs: cacheInputs, result: clone(result)
    });
    while (readOnlyDemandSnapshotCache.size > MAX_READ_ONLY_DEMAND_SNAPSHOTS) {
      var oldestCountry = readOnlyDemandSnapshotCache.keys().next().value;
      readOnlyDemandSnapshotCache.delete(oldestCountry);
    }
    return result;
  }

  function diagnostics() {
    var cfg = rules();
    return {
      version: VERSION, prepared: prepared,
      populationDatasetLoaded: !!populationData, economyDatasetLoaded: !!economyData,
      prepareErrors: clone(prepareErrors), rulesEnabled: cfg.enabled === true,
      configuredResourceProfiles: Object.keys(profiles()).length,
      configuredFinalProductProfiles: Object.keys(finalProfiles()).length,
      readOnlyDemandSnapshotCache: {
        entries: readOnlyDemandSnapshotCache.size, turn: readOnlyDemandSnapshotCacheTurn,
        hits: readOnlyDemandSnapshotMetrics.hits, misses: readOnlyDemandSnapshotMetrics.misses,
        invalidations: readOnlyDemandSnapshotMetrics.invalidations,
        eventInvalidations: readOnlyDemandSnapshotMetrics.eventInvalidations,
        maxEntries: MAX_READ_ONLY_DEMAND_SNAPSHOTS
      },
      lastTurn: currentTurn()
    };
  }

  READ_ONLY_DEMAND_INVALIDATION_EVENTS.forEach(function (eventName) {
    try { if (typeof g.addEventListener === 'function') g.addEventListener(eventName, onDemandSnapshotInputChanged); } catch (_) {}
  });

  var API = Object.freeze({
    VERSION: VERSION,
    prepare: prepare,
    prepareCountry: prepareCountry,
    processCountry: processCountry,
    calculateDemand: calculateDemand,
    evaluateDemand: evaluateDemand,
    evaluateFinalProductDemand: evaluateFinalProductDemand,
    submitConsumerBuyerOrders: submitConsumerBuyerOrders,
    authorizePlayerSupplyLifeline: authorizePlayerSupplyLifeline,
    getPlayerSupplyLifeline: getPlayerSupplyLifeline,
    diagnostics: diagnostics
  });
  g.Omega = g.Omega || {};
  g.Omega.ResourceNationalDemandRuntime = API;
  g.OmegaResourceNationalDemandRuntime = API;
})(typeof window !== 'undefined' ? window : globalThis);
