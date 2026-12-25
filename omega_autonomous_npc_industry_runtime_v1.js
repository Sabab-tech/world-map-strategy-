/* OMEGA NPC AGGREGATE INDUSTRY RUNTIME v2.0.0
 * Country-level production projection plus bounded monthly NPC factory development.
 * No per-factory NPC assets, individual cycles, construction simulation or scheduler are added.
 * Player-owned manual factory production remains in the Resource Economy runtime.
 */
(function (g) {
  'use strict';

  var VERSION = '2.0.0';
  var HANDLER_ID = 'omega.autonomous-npc-industry.aggregate-country-runtime';
  var COMMAND_TYPE = 'OMEGA_AUTONOMOUS_NPC_INDUSTRY_CHECKPOINT';
  var activeRules = null;
  var activeCatalog = null;
  var activeDevelopmentRules = null;
  var preparedModelFingerprint = null;
  var factoryOutputUnitIndex = Object.create(null);
  var factoryOutputIndexCatalog = null;
  var preparePromise = null;
  var prepareStatus = 'NOT_READY';
  var inFlight = new Map();
  var dirtyByCountry = Object.create(null);
  var globalDirtyRevision = 0;
  var stats = {
    calculations: 0, cacheHits: 0, skippedPlayer: 0, deferred: 0,
    checkpointFailures: 0, errors: 0, factoryAssetRowsInspected: 0,
    factoryProductionExecutions: 0, autonomousBuildProposals: 0,
    aggregateOutputAccruals: 0, aggregateOutputAccrualFailures: 0,
    aggregateOutputRowsAccrued: 0,
    lastCountryId: null, lastTurn: null, lastResult: null
  };

  var INVALIDATION_EVENTS = [
    'OMEGA_FACTORY_CAPACITY_CHANGED',
    'OMEGA_FACTORY_ASSET_CREATED',
    'OMEGA_FACTORY_ASSET_REMOVED',
    'OMEGA_FACTORY_ASSET_UPDATED',
    'OMEGA_FACTORY_PRODUCTION_PROFILE_CHANGED',
    'OMEGA_RESOURCE_INDUSTRIAL_CATALOG_UPDATED',
    'OMEGA_COUNTRY_FACTORY_BASELINE_UPDATED',
    'OMEGA_POPULATION_UPDATED',
    'OMEGA_POPULATION_CHANGED',
    'OMEGA_NPC_INDUSTRY_INPUTS_CHANGED',
    'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RULES_UPDATED'
  ];

  function object(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }
  function record(value) {
    return object(value) ? value : {};
  }
  function finite(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
  }
  function nonNegative(value) {
    var number = finite(value);
    return number === null ? null : Math.max(0, number);
  }
  function id(value) { return String(value == null ? '' : value).trim().toUpperCase(); }
  function token(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function clone(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    seen = seen || [];
    for (var i = 0; i < seen.length; i++) if (seen[i][0] === value) return seen[i][1];
    var output = Array.isArray(value) ? [] : {};
    seen.push([value, output]);
    Object.keys(value).forEach(function (key) {
      if (key === '__proto__' || key === 'constructor' || typeof value[key] === 'function' || value[key] === undefined) return;
      output[key] = clone(value[key], seen);
    });
    return output;
  }
  function stable(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).filter(function (key) {
      return key !== '__proto__' && key !== 'constructor' && typeof value[key] !== 'function' && value[key] !== undefined;
    }).sort().map(function (key) { return JSON.stringify(key) + ':' + stable(value[key]); }).join(',') + '}';
  }
  function fingerprint(value) {
    var source = stable(value), hash = 2166136261;
    for (var i = 0; i < source.length; i++) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  function rootState() {
    return g.Omega && g.Omega.Simulation && g.Omega.Simulation.world && g.Omega.Simulation.world.state ||
      g.Game && g.Game.state || g.gameState || {};
  }
  function currentTurn(context) {
    var state = rootState();
    var value = finite(context && (context.turn != null ? context.turn : context.simulationTurn));
    if (value === null) value = finite(state.simulation && state.simulation.turn);
    if (value === null) value = finite(state.turn);
    if (value === null) value = finite(g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock &&
      g.Omega.Simulation.clock.turn);
    return value === null ? 0 : Math.max(0, Math.floor(value));
  }
  function canonicalCountry(value) {
    var raw = id(value && typeof value === 'object'
      ? (value.iso3 || value.iso3Code || value.countryId || value.countryCode || value.code || value.id || value.name)
      : value);
    if (/^[A-Z]{3}$/.test(raw)) return raw;
    var bridges = [
      g.OmegaCountryRuntimeData || g.Omega && g.Omega.CountryRuntimeData,
      g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge ||
        g.Omega && g.Omega.CanonicalIdentity
    ];
    for (var i = 0; i < bridges.length; i++) {
      try {
        var bridge = bridges[i];
        var profile = bridge && typeof bridge.getProfile === 'function' ? bridge.getProfile(value) : null;
        var candidate = id(profile && (profile.iso3 || profile.iso3Code));
        if (/^[A-Z]{3}$/.test(candidate)) return candidate;
        var resolved = bridge && typeof bridge.resolveCountry === 'function' ? bridge.resolveCountry(value) : null;
        var row = resolved && resolved.raw && (resolved.raw.raw || resolved.raw) || resolved || {};
        candidate = id(row.iso3 || row.iso3Code || resolved && (resolved.iso3 || resolved.iso3Code));
        if (/^[A-Z]{3}$/.test(candidate)) return candidate;
      } catch (_) {}
    }
    return raw;
  }
  function playerCountryId(context) {
    var state = rootState(), simulation = g.Omega && g.Omega.Simulation;
    var values = [
      context && context.playerCountryId,
      state.simulation && state.simulation.session && state.simulation.session.playerCountryId,
      state.simulation && state.simulation.playerCountryId,
      state.playerCountryId,
      simulation && typeof simulation.getPlayerCountryId === 'function' ? simulation.getPlayerCountryId() : null
    ];
    for (var i = 0; i < values.length; i++) {
      var country = canonicalCountry(values[i]);
      if (/^[A-Z]{3}$/.test(country)) return country;
    }
    return null;
  }
  function countryBucket(domain, countryId) {
    var rows = rootState()[domain], wanted = canonicalCountry(countryId);
    if (!object(rows)) return {};
    if (object(rows[wanted])) return rows[wanted];
    var keys = Object.keys(rows);
    for (var i = 0; i < keys.length; i++) {
      if (canonicalCountry(keys[i]) === wanted && object(rows[keys[i]])) return rows[keys[i]];
    }
    return {};
  }
  function firstFinite(values) {
    for (var i = 0; i < values.length; i++) {
      var value = finite(values[i]);
      if (value !== null && value > 0) return value;
    }
    return null;
  }
  function populationEvidence(countryId) {
    var state = rootState(), population = countryBucket('population', countryId);
    var economy = countryBucket('economy', countryId);
    var live = firstFinite([
      population.totalPopulation, population.currentPopulation, population.population, population.total,
      economy.totalPopulation, economy.population,
      economy.demographics && economy.demographics.totalPopulation
    ]);
    if (live !== null) return {
      value: live, status: 'LIVE_RUNTIME', source: 'GAME_STATE',
      observationYear: finite(population.observationYear || population.year || economy.populationObservationYear)
    };
    var api = g.OmegaCountryGeneralDataRuntime || g.Omega && g.Omega.CountryGeneralData;
    try {
      var record = api && typeof api.getCountryRecord === 'function' ? api.getCountryRecord(countryId) : null;
      var metrics = record && record.metrics || {};
      var metadata = record && record.metricMetadata || {};
      var current = finite(metrics.populationTotal);
      var currentMeta = metadata.populationTotal || {};
      if (current !== null && current > 0) return {
        value: current,
        status: String(currentMeta.status || '').indexOf('PROJECTED') >= 0 ? 'ESTIMATED' : 'OBSERVED_OR_RECORDED',
        source: currentMeta.sourceId || currentMeta.sourceName || 'COUNTRY_GENERAL_DATA_REGISTRY',
        observationYear: finite(currentMeta.year)
      };
      var old = finite(metrics.population2015);
      var oldMeta = metadata.population2015 || {};
      if (old !== null && old > 0) return {
        value: old, status: 'STALE_BASELINE',
        source: oldMeta.sourceId || 'HISTORICAL_POPULATION_BASELINE',
        observationYear: finite(oldMeta.year) || 2015
      };
    } catch (_) {}
    return { value: null, status: 'UNKNOWN', source: null, observationYear: null };
  }
  function findByToken(map, wanted) {
    if (!object(map)) return null;
    if (Object.prototype.hasOwnProperty.call(map, wanted)) return wanted;
    var wantedToken = token(wanted), keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wantedToken) return keys[i];
    return null;
  }
  function findProfile(resourceId, rules) {
    var demand = rules && rules.demand || {};
    var raw = record(demand.resourceProfiles);
    var finalRows = record(rules && rules.finalProductProfiles);
    var key = findByToken(raw, resourceId);
    if (key !== null) return { id: key, profile: raw[key], kind: 'RESOURCE_DEMAND' };
    key = findByToken(finalRows, resourceId);
    return key === null ? null : { id: key, profile: finalRows[key], kind: 'FINAL_PRODUCT_DEMAND' };
  }
  function getRateResourceProfileMap(rules) {
    var all = {};
    var raw = record(rules && rules.demand && rules.demand.resourceProfiles);
    var finalRows = record(rules && rules.finalProductProfiles);
    Object.keys(raw).forEach(function (key) { all[token(key)] = { id: key, profile: raw[key], kind: 'RESOURCE_DEMAND' }; });
    Object.keys(finalRows).forEach(function (key) {
      if (!all[token(key)]) all[token(key)] = { id: key, profile: finalRows[key], kind: 'FINAL_PRODUCT_DEMAND' };
    });
    return all;
  }
  async function loadRules() {
    if (object(g.__OmegaResourceEconomyRules) &&
        object(g.__OmegaResourceEconomyRules.demand) &&
        object(g.__OmegaResourceEconomyRules.demand.resourceProfiles)) return g.__OmegaResourceEconomyRules;
    if (object(g.__OMEGA_RESOURCE_ECONOMY_RULES) &&
        object(g.__OMEGA_RESOURCE_ECONOMY_RULES.demand) &&
        object(g.__OMEGA_RESOURCE_ECONOMY_RULES.demand.resourceProfiles)) return g.__OMEGA_RESOURCE_ECONOMY_RULES;
    if (typeof g.fetch !== 'function') throw new Error('RESOURCE_ECONOMY_RULES_UNAVAILABLE');
    var response = await g.fetch('./resource_economy_rules.json', { cache: 'force-cache' });
    if (!response || !response.ok) throw new Error('RESOURCE_ECONOMY_RULES_FETCH_FAILED');
    var data = await response.json();
    if (!object(data) || !object(data.demand) || !object(data.demand.resourceProfiles)) {
      throw new Error('RESOURCE_ECONOMY_RULES_SCHEMA_INVALID');
    }
    g.__OmegaResourceEconomyRules = data;
    return data;
  }
  async function loadDevelopmentRules() {
    var cached = g.__OmegaAutonomousNpcIndustryRules || g.OmegaAutonomousNpcIndustryRules ||
      (g.Omega && g.Omega.AutonomousNpcIndustryRules);
    if (object(cached) && object(cached.npcIndustrialDevelopment)) return cached;
    if (typeof g.fetch !== 'function') return { npcIndustrialDevelopment: { enabled: false } };
    try {
      var response = await g.fetch('./omega_autonomous_npc_industry_rules_v1.json', { cache: 'force-cache' });
      if (!response || !response.ok) throw new Error('NPC_INDUSTRIAL_DEVELOPMENT_RULES_FETCH_FAILED');
      var data = await response.json();
      if (!object(data) || !object(data.npcIndustrialDevelopment)) {
        throw new Error('NPC_INDUSTRIAL_DEVELOPMENT_RULES_SCHEMA_INVALID');
      }
      g.__OmegaAutonomousNpcIndustryRules = data;
      g.Omega = g.Omega || {};
      g.Omega.AutonomousNpcIndustryRules = data;
      return data;
    } catch (_) {
      return { npcIndustrialDevelopment: { enabled: false } };
    }
  }
  function baselineApi() {
    return g.OmegaCountryFactoryStartingBaselineV1 ||
      g.Omega && g.Omega.CountryFactoryStartingBaselineV1 || null;
  }
  function industrialNetwork() {
    return g.OmegaResourceIndustrialNetwork || g.Omega && g.Omega.ResourceIndustrialNetwork || null;
  }
  async function prepare(sources) {
    if (activeRules && activeCatalog && activeDevelopmentRules) return { status: 'READY' };
    sources = object(sources) ? sources : {};
    if (preparePromise) return preparePromise;
    prepareStatus = 'LOADING';
    preparePromise = Promise.resolve().then(async function () {
      var baseline = baselineApi();
      if (!baseline || typeof baseline.init !== 'function' ||
          typeof baseline.getCountryBaseline !== 'function') {
        throw new Error('COUNTRY_FACTORY_STARTING_BASELINE_RUNTIME_NOT_READY');
      }
      var baselineReport = await baseline.init();
      if (!baselineReport || baselineReport.status !== 'READY') {
        throw new Error('COUNTRY_FACTORY_STARTING_BASELINE_BLOCKED:' +
          String(baselineReport && baselineReport.reason || baselineReport && baselineReport.status || 'UNKNOWN'));
      }
      var network = industrialNetwork();
      function profileMap(candidate) {
        var profiles = candidate && typeof candidate === 'object' ? candidate.factoryProfiles : null;
        return profiles && typeof profiles === 'object' && !Array.isArray(profiles) ? profiles : {};
      }
      function profileCount(candidate) { return Object.keys(profileMap(candidate)).length; }
      // Source objects may be supplied by a different JavaScript realm (tests,
      // WebView bridges, embedded runtimes). Validate their data shape directly
      // rather than depending on realm-local object helpers.
      var injectedCatalog = sources.catalog && typeof sources.catalog === 'object' &&
        profileCount(sources.catalog) > 0 ? sources.catalog : null;
      var injectedRules = sources.rules && typeof sources.rules === 'object' &&
        sources.rules.demand && typeof sources.rules.demand === 'object' &&
        sources.rules.demand.resourceProfiles && typeof sources.rules.demand.resourceProfiles === 'object'
        ? sources.rules : null;
      var rootCatalog = g.OmegaResourceIndustrialCatalogData || null;
      var nestedCatalog = g.Omega && g.Omega.ResourceIndustrialCatalogData || null;
      var networkCatalog = network && network.catalog || null;
      var catalog = injectedCatalog ||
        (profileCount(networkCatalog) > 0 ? networkCatalog :
          (profileCount(rootCatalog) > 0 ? rootCatalog :
            (profileCount(nestedCatalog) > 0 ? nestedCatalog : networkCatalog || rootCatalog || nestedCatalog)));
      var factoryProfileCount = profileCount(catalog);
      var initialFactoryProfileCount = factoryProfileCount;
      var catalogReport = null;
      var returnedFactoryProfileCount = null;
      if (factoryProfileCount === 0 && network && typeof network.loadCatalog === 'function') {
        catalogReport = await network.loadCatalog();
        var returnedCatalog = catalogReport && catalogReport.catalog ||
          (network && network.catalog ? network.catalog : null);
        returnedFactoryProfileCount = profileCount(returnedCatalog);
        rootCatalog = g.OmegaResourceIndustrialCatalogData || rootCatalog;
        nestedCatalog = g.Omega && g.Omega.ResourceIndustrialCatalogData || nestedCatalog;
        var rootFactoryProfileCount = profileCount(rootCatalog);
        var nestedFactoryProfileCount = profileCount(nestedCatalog);
        catalog = returnedFactoryProfileCount > 0 ? returnedCatalog :
          (rootFactoryProfileCount > 0 ? rootCatalog :
            (nestedFactoryProfileCount > 0 ? nestedCatalog : catalog));
        factoryProfileCount = profileCount(catalog);
        if (!catalogReport || catalogReport.status !== 'READY') {
          throw new Error('INDUSTRIAL_CATALOG_BLOCKED:' +
            String(catalogReport && catalogReport.reason || catalogReport && catalogReport.status || 'UNKNOWN'));
        }
      }
      // A loader may report READY while its global catalog namespace is still
      // being reconciled. Read the canonical catalog once as a bounded fallback;
      // normal boot uses the already-loaded in-memory reference and never refetches.
      if (factoryProfileCount === 0 && typeof g.fetch === 'function') {
        var fallbackResponse = await g.fetch('./resource_industrial_catalog_v1.json', { cache: 'force-cache' });
        if (fallbackResponse && fallbackResponse.ok) {
          var fallbackCatalog = await fallbackResponse.json();
          var fallbackCount = profileCount(fallbackCatalog);
          if (fallbackCount > 0) {
            catalog = fallbackCatalog;
            factoryProfileCount = fallbackCount;
            g.OmegaResourceIndustrialCatalogData = fallbackCatalog;
            g.Omega = g.Omega || {};
            g.Omega.ResourceIndustrialCatalogData = fallbackCatalog;
          }
        }
      }
      if (!catalog) throw new Error('INDUSTRIAL_CATALOG_NOT_AVAILABLE');
      var rules = injectedRules || await loadRules();
      var developmentRules = await loadDevelopmentRules();
      if (factoryProfileCount === 0) {
        throw new Error('INDUSTRIAL_FACTORY_PROFILE_CATALOG_EMPTY:' +
          'initial=' + initialFactoryProfileCount +
          ';loader=' + typeof (network && network.loadCatalog) +
          ';loaderStatus=' + String(catalogReport && catalogReport.status || 'NOT_CALLED') +
          ';returned=' + String(returnedFactoryProfileCount) +
          ';root=' + String(profileCount(g.OmegaResourceIndustrialCatalogData || null)) +
          ';nested=' + String(profileCount(g.Omega && g.Omega.ResourceIndustrialCatalogData || null)) +
          ';catalogKeys=' + Object.keys(catalog).join(','));
      }
      activeCatalog = catalog;
      activeRules = rules;
      activeDevelopmentRules = developmentRules;
      rebuildFactoryOutputUnitIndex(catalog);
      preparedModelFingerprint = fingerprint({
        demandProfiles: activeRules.demand && activeRules.demand.resourceProfiles || {},
        finalProductProfiles: activeRules.finalProductProfiles || {},
        stockUnitByRateUnit: activeRules.demand && activeRules.demand.stockUnitByRateUnit || {},
        factoryProfiles: activeCatalog.factoryProfiles || {},
        factoryRecipes: activeCatalog.downstreamFactoryRecipes || {},
        resourceProcessingRules: activeCatalog.processingRules || {},
        npcIndustrialDevelopment: activeDevelopmentRules && activeDevelopmentRules.npcIndustrialDevelopment || {}
      });
      prepareStatus = 'READY';
      return { status: 'READY', baseline: baselineReport, catalogVersion: catalog.version || catalog.schemaVersion || null };
    }).catch(function (error) {
      prepareStatus = 'BLOCKED';
      activeRules = null;
      activeCatalog = null;
      activeDevelopmentRules = null;
      preparedModelFingerprint = null;
      return { status: 'BLOCKED', reason: String(error && error.message || error) };
    }).finally(function () {
      preparePromise = null;
    });
    return preparePromise;
  }
  function rebuildFactoryOutputUnitIndex(catalog) {
    // Rebuild once per source preparation, even when the catalog object is
    // mutated in place by a hot reload or save-data migration.
    var next = Object.create(null);
    [record(catalog && catalog.processingRules), record(catalog && catalog.downstreamFactoryRecipes)]
      .forEach(function (recipes) {
        Object.keys(recipes).forEach(function (key) {
          var recipe = recipes[key] || {};
          Object.keys(record(recipe.outputs)).forEach(function (resourceId) {
            var normalized = token(resourceId);
            if (normalized) next[normalized] = true;
          });
        });
      });
    factoryOutputUnitIndex = next;
    factoryOutputIndexCatalog = catalog;
  }
  function conversionFactor(resource, resourceId, targetUnit, rules, catalog) {
    var profileHit = findProfile(resourceId, rules);
    var profile = profileHit && object(profileHit.profile) ? profileHit.profile : null;
    var demand = rules.demand || {};
    var unitMap = record(demand.stockUnitByRateUnit);
    var profileUnit = String(profile && profile.unit || '').trim();
    var mappedKey = profileUnit ? findByToken(unitMap, profileUnit) : null;
    var expectedStockUnit = mappedKey === null ? null : String(unitMap[mappedKey] || '').trim();
    var liveUnits = record(resource && resource.inventoryUnits);
    var liveKey = findByToken(liveUnits, resourceId);
    var liveStockUnit = liveKey === null ? null : String(liveUnits[liveKey] || '').trim();
    if (liveStockUnit && expectedStockUnit && token(liveStockUnit) !== token(expectedStockUnit)) {
      return { factor: null, stockUnit: liveStockUnit, status: 'INVENTORY_UNIT_CONFLICT' };
    }
    var stockUnit = liveStockUnit || expectedStockUnit;
    if (!profile && !liveStockUnit && token(targetUnit) === 'simulation_resource_unit' &&
        factoryOutputUnitIndex[token(resourceId)]) {
      var rawRows = g.ResourceMinistryEngine && g.ResourceMinistryEngine.resourceTypes;
      var isCanonicalRawResource = Array.isArray(rawRows) && rawRows.some(function (row) {
        return token(row && (row.id || row.resourceId)) === token(resourceId);
      });
      if (!isCanonicalRawResource) {
        return { factor: 1, stockUnit: targetUnit, status: 'DECLARED_FACTORY_SIMULATION_UNIT' };
      }
    }
    if (!profile && !liveStockUnit) return {
      factor: null, stockUnit: null, status: 'DEMAND_AND_INVENTORY_UNIT_UNAVAILABLE'
    };
    if (!stockUnit) return { factor: null, stockUnit: null, status: 'STOCK_UNIT_NOT_DECLARED' };
    if (token(stockUnit) === token(targetUnit)) return { factor: 1, stockUnit: stockUnit, status: 'DECLARED_UNIT_MATCH' };
    var policy = record(catalog.factoryCatalogPolicy);
    var normalization = record(policy.unitNormalization);
    var sourceUnits = record(normalization.sourceUnits);
    var bridgeKey = findByToken(sourceUnits, stockUnit);
    var bridge = bridgeKey === null ? null : sourceUnits[bridgeKey];
    if (!object(bridge) || token(bridge.targetUnit) !== token(targetUnit) ||
        finite(bridge.factor) === null || finite(bridge.factor) <= 0) {
      return { factor: null, stockUnit: stockUnit, status: 'UNIT_BRIDGE_UNAVAILABLE' };
    }
    return { factor: finite(bridge.factor), stockUnit: stockUnit, status: 'SIMULATION_UNIT_BRIDGE' };
  }
  function addRate(map, unitMap, resourceId, quantity, unit) {
    var key = token(resourceId);
    if (!key || !Number.isFinite(quantity) || quantity < 0) return false;
    var existingUnit = unitMap[key];
    if (existingUnit && token(existingUnit) !== token(unit)) return false;
    unitMap[key] = unit || existingUnit || null;
    map[key] = (finite(map[key]) || 0) + quantity;
    return true;
  }
  function buildCounts(countryId, baseline, economy) {
    var counts = clone(baseline && baseline.factoryCounts || {});
    var overrides = object(economy && economy.npcFactoryCounts) ? economy.npcFactoryCounts :
      (object(economy && economy.npcIndustryFactoryCounts) ? economy.npcIndustryFactoryCounts : null);
    if (overrides) Object.keys(overrides).forEach(function (type) {
      if (!Object.prototype.hasOwnProperty.call(counts, type)) return;
      var value = finite(overrides[type]);
      if (value !== null && value >= 0) counts[type] = Math.floor(value);
    });
    return counts;
  }
  function computeAggregate(countryId, turn, baseline, rules, catalog) {
    var economy = countryBucket('economy', countryId);
    var resource = countryBucket('resource', countryId);
    var population = populationEvidence(countryId);
    var counts = buildCounts(countryId, baseline, economy);
    var profileMap = record(catalog.factoryProfiles);
    var recipes = record(catalog.downstreamFactoryRecipes);
    var resourceRateProfiles = getRateResourceProfileMap(rules);
    var stockUnitsByRateUnit = record(rules.demand && rules.demand.stockUnitByRateUnit);
    var processingRules = record(catalog.processingRules);
    var processingRulesByFactory = Object.create(null);
    Object.keys(processingRules).sort().forEach(function (ruleId) {
      var rule = processingRules[ruleId] || {};
      var factoryType = id(rule.factoryType);
      if (!factoryType) return;
      var list = processingRulesByFactory[factoryType] || (processingRulesByFactory[factoryType] = []);
      list.push({ ruleId: ruleId, rule: rule });
    });
    var rawProduction = record(resource.production || resource.dailyProduction);
    var rawProductionUnits = record(resource.productionUnits);
    var rawInventoryUnits = record(resource.inventoryUnits);
    var rawProductionRows = {};
    Object.keys(rawProduction).sort().slice(0, 192).forEach(function (resourceId) {
      var quantity = finite(rawProduction[resourceId]);
      if (quantity === null || quantity < 0) return;
      var unitKey = findByToken(rawProductionUnits, resourceId);
      var unit = unitKey === null ? null : String(rawProductionUnits[unitKey] || '').trim();
      if (!unit) {
        unitKey = findByToken(rawInventoryUnits, resourceId);
        unit = unitKey === null ? null : String(rawInventoryUnits[unitKey] || '').trim();
      }
      if (!unit) {
        var rateHit = resourceRateProfiles[token(resourceId)];
        var mappedUnitKey = rateHit ? findByToken(stockUnitsByRateUnit, rateHit.profile && rateHit.profile.unit || '') : null;
        unit = mappedUnitKey === null ? null : String(stockUnitsByRateUnit[mappedUnitKey] || '').trim();
      }
      rawProductionRows[token(resourceId)] = {
        resourceId: resourceId, quantityPerDay: quantity, unit: unit || null,
        tradeComparable: !!unit, status: unit ? 'OBSERVED_NATIONAL_RESOURCE_PRODUCTION' : 'RAW_PRODUCTION_UNIT_UNKNOWN'
      };
    });
    var production = {}, productionUnits = {}, productionRows = {}, inputNeed = {},
      inputUnits = {}, inputRows = {}, inputSources = {}, populationConsumption = {},
      populationConsumptionUnits = {}, populationRows = {}, balance = {};
    var factoryRows = [], unmappedFactoryTypes = [], totalFactoryUnits = 0;
    var utilityDemand = { electricityMWhPerDay: 0, waterM3PerDay: 0, factoryTypeCount: 0 };
    var mappedFactoryTypes = 0;
    var typeIds = Object.keys(profileMap).sort(function (left, right) {
      var leftDynamic = !String(profileMap[left] && profileMap[left].defaultRecipeId || '').trim() &&
        (processingRulesByFactory[left] || []).length > 0 ? 1 : 0;
      var rightDynamic = !String(profileMap[right] && profileMap[right].defaultRecipeId || '').trim() &&
        (processingRulesByFactory[right] || []).length > 0 ? 1 : 0;
      return leftDynamic - rightDynamic || left.localeCompare(right);
    });

    typeIds.forEach(function (factoryType) {
      var count = Math.max(0, Math.floor(finite(counts[factoryType]) || 0));
      totalFactoryUnits += count;
      var profile = profileMap[factoryType] || {};
      var recipeIds = Array.isArray(profile.recipeIds) ? profile.recipeIds : [];
      var recipeId = String(profile.defaultRecipeId || recipeIds[0] || '').trim();
      var recipe = recipeId ? recipes[recipeId] : null;
      var capacity = finite(profile.defaultCapacityPerDay);
      var cycleDays = finite(recipe && recipe.cycleDays);
      if (cycleDays === null || cycleDays <= 0) cycleDays = 1;
      var row = {
        factoryId: 'AGGREGATE:' + factoryType,
        name: String(profile.name || factoryType) + ' × ' + count,
        factoryType: factoryType,
        factoryCount: count,
        aggregate: true,
        status: count > 0 && recipe ? 'AGGREGATED' : (count > 0 ? 'RECIPE_UNMAPPED' : 'NO_STARTING_FACTORY_UNITS'),
        productionStatus: count > 0 && recipe ? 'AGGREGATED' : (count > 0 ? 'RECIPE_UNMAPPED' : 'NO_STARTING_FACTORY_UNITS'),
        recipeId: recipeId || null,
        capacityPerDay: capacity,
        cycleDays: cycleDays,
        inputs: [],
        outputs: [],
        ownerCompanyId: null,
        constructionProjectId: null
      };
      var utilities = record(profile.utilities);
      if (count > 0) {
        utilityDemand.electricityMWhPerDay += count * Math.max(0, finite(utilities.electricityMWhPerDay) || 0);
        utilityDemand.waterM3PerDay += count * Math.max(0, finite(utilities.waterM3PerDay) || 0);
        utilityDemand.factoryTypeCount++;
      }
      if (!count) {
        factoryRows.push(row);
        return;
      }
      var dynamicRules = !object(recipe) ? (processingRulesByFactory[factoryType] || []) : [];
      if (capacity === null || capacity <= 0 || (!object(recipe) && !dynamicRules.length)) {
        unmappedFactoryTypes.push({
          factoryType: factoryType, factoryCount: count,
          status: capacity === null || capacity <= 0 ? 'CAPACITY_UNAVAILABLE' : 'DEFAULT_RECIPE_AND_PROCESSING_RULES_UNAVAILABLE'
        });
        factoryRows.push(row);
        return;
      }
      mappedFactoryTypes++;
      if (!object(recipe) && dynamicRules.length) {
        // One shared capacity budget is spread across the resource-specific
        // processing rules. The model reads only existing national raw-output
        // rates; it never invents a mine, a factory asset or raw input supply.
        var capacityBudget = count * capacity;
        var routes = [];
        dynamicRules.forEach(function (entry) {
          var rule = entry.rule || {};
          var ruleInputs = record(rule.inputs), ruleOutputs = record(rule.outputs);
          var inputIds = Object.keys(ruleInputs).sort();
          if (!inputIds.length || !Object.keys(ruleOutputs).length) return;
          var routeDays = finite(rule.cycleDays);
          if (routeDays === null || routeDays <= 0) routeDays = 1;
          var inputEvidence = [], routeCapacity = Infinity, validRoute = true;
          inputIds.forEach(function (resourceId) {
            var coefficient = finite(ruleInputs[resourceId]);
            if (coefficient === null || coefficient <= 0) { validRoute = false; return; }
            var conversion = conversionFactor(resource, resourceId,
              rule.inputUnit || profile.inputUnit || 'SIMULATION_RESOURCE_UNIT', rules, catalog);
            if (conversion.factor === null || !conversion.stockUnit) { validRoute = false; return; }
            var productionKey = findByToken(rawProduction, resourceId);
            var supplied = productionKey === null ? null : finite(rawProduction[productionKey]);
            if (supplied === null || supplied <= 0) { validRoute = false; return; }
            var declaredProductionUnitKey = findByToken(rawProductionUnits, resourceId);
            var declaredProductionUnit = declaredProductionUnitKey === null ? null :
              String(rawProductionUnits[declaredProductionUnitKey] || '').trim();
            if (!declaredProductionUnit) {
              var declaredInventoryUnitKey = findByToken(rawInventoryUnits, resourceId);
              declaredProductionUnit = declaredInventoryUnitKey === null ? conversion.stockUnit :
                String(rawInventoryUnits[declaredInventoryUnitKey] || '').trim();
            }
            if (!declaredProductionUnit || token(declaredProductionUnit) !== token(conversion.stockUnit)) {
              validRoute = false; return;
            }
            var alreadyRequiredKey = findByToken(inputNeed, resourceId);
            var alreadyRequired = alreadyRequiredKey === null ? null : finite(inputNeed[alreadyRequiredKey]);
            var availableStockPerDay = Math.max(0, supplied - (alreadyRequired === null ? 0 : alreadyRequired));
            var availableRecipeUnitsPerDay = availableStockPerDay * conversion.factor / coefficient;
            if (!(availableRecipeUnitsPerDay > 1e-9)) { validRoute = false; return; }
            routeCapacity = Math.min(routeCapacity, availableRecipeUnitsPerDay);
            inputEvidence.push({
              resourceId: resourceId, coefficient: coefficient, conversion: conversion
            });
          });
          if (!validRoute || !Number.isFinite(routeCapacity) || routeCapacity <= 1e-9) return;
          routes.push({
            ruleId: entry.ruleId, rule: rule, inputs: inputEvidence, outputs: ruleOutputs,
            cycleDays: routeDays, availableRecipeUnitsPerDay: routeCapacity,
            capacityWeight: routeCapacity * routeDays
          });
        });
        var totalCapacityWeight = routes.reduce(function (sum, route) {
          return sum + route.capacityWeight;
        }, 0);
        routes.forEach(function (route) {
          var share = totalCapacityWeight > 0 ? route.capacityWeight / totalCapacityWeight : 0;
          var allocatedCapacity = capacityBudget * share / route.cycleDays;
          var dailyUnits = Math.min(route.availableRecipeUnitsPerDay, allocatedCapacity);
          if (!(dailyUnits > 1e-9)) return;
          route.inputs.forEach(function (input) {
            var quantity = dailyUnits * input.coefficient / input.conversion.factor;
            if (!addRate(inputNeed, inputUnits, input.resourceId, quantity, input.conversion.stockUnit)) return;
            var key = token(input.resourceId), sourceRows = inputSources[key] || (inputSources[key] = []);
            sourceRows.push({ factoryType: factoryType, factoryCount: count, quantityPerDay: quantity,
              unit: input.conversion.stockUnit, source: 'PROCESSING_RULE:' + route.ruleId });
            row.inputs.push({ resourceId: input.resourceId, requiredPerDay: quantity,
              unit: input.conversion.stockUnit, status: 'CALCULATED_FROM_OBSERVED_RAW_SUPPLY',
              tradeComparable: true });
          });
          Object.keys(route.outputs).sort().forEach(function (resourceId) {
            var coefficient = finite(route.outputs[resourceId]);
            if (coefficient === null || coefficient <= 0) return;
            var targetUnit = route.rule.outputUnit || profile.outputUnit || 'SIMULATION_RESOURCE_UNIT';
            var conversion = conversionFactor(resource, resourceId, targetUnit, rules, catalog);
            var recipeQuantity = dailyUnits * coefficient;
            var quantity = conversion.factor === null ? recipeQuantity : recipeQuantity / conversion.factor;
            var key = token(resourceId);
            if (conversion.factor !== null) {
              if (addRate(production, productionUnits, resourceId, quantity, conversion.stockUnit)) {
                productionRows[key] = {
                  resourceId: resourceId, quantityPerDay: production[key], unit: conversion.stockUnit,
                  tradeComparable: true, status: 'CALCULATED_FROM_OBSERVED_RAW_INPUT'
                };
              } else {
                productionRows[key] = {
                  resourceId: resourceId, quantityPerDay: null, unit: null,
                  tradeComparable: false, status: 'OUTPUT_UNIT_CONFLICT'
                };
              }
            } else {
              productionRows[key] = {
                resourceId: resourceId, quantityPerDay: recipeQuantity, unit: targetUnit,
                tradeComparable: false, status: conversion.status
              };
            }
            row.outputs.push({
              resourceId: resourceId, available: null, outputPerDay: quantity,
              unit: conversion.factor === null ? targetUnit : conversion.stockUnit,
              status: conversion.factor === null ? conversion.status : 'CALCULATED_FROM_OBSERVED_RAW_INPUT',
              tradeComparable: conversion.factor !== null
            });
          });
        });
        row.recipeId = 'RESOURCE_PROCESSING_RULE_SET';
        row.processingRouteCount = dynamicRules.length;
        row.status = row.outputs.length ? 'AGGREGATED' : 'WAITING_FOR_RAW_INPUT_SUPPLY';
        row.productionStatus = row.status;
        row.cycleDays = null;
        factoryRows.push(row);
        return;
      }
      var dailyUnits = count * capacity / cycleDays;
      var inputs = record(recipe.inputs);
      var outputs = record(recipe.outputs);
      Object.keys(inputs).sort().forEach(function (resourceId) {
        var coefficient = finite(inputs[resourceId]);
        if (coefficient === null || coefficient <= 0) return;
        var targetUnit = recipe.inputUnit || profile.inputUnit || 'SIMULATION_RESOURCE_UNIT';
        var conversion = conversionFactor(resource, resourceId, targetUnit, rules, catalog);
        var recipeQuantity = dailyUnits * coefficient;
        var quantity = conversion.factor === null ? null : recipeQuantity / conversion.factor;
        var key = token(resourceId);
        if (quantity !== null) {
          if (addRate(inputNeed, inputUnits, resourceId, quantity, conversion.stockUnit)) {
            var sourceRows = inputSources[key] || (inputSources[key] = []);
            sourceRows.push({ factoryType: factoryType, factoryCount: count, quantityPerDay: quantity,
              unit: conversion.stockUnit, source: recipeId });
          }
        } else {
          inputRows[key] = inputRows[key] || {
            resourceId: resourceId, quantityPerDay: recipeQuantity, unit: targetUnit,
            status: conversion.status, tradeComparable: false, factoryTypes: []
          };
          inputRows[key].factoryTypes.push(factoryType);
        }
        row.inputs.push({
          resourceId: resourceId, requiredPerDay: quantity === null ? recipeQuantity : quantity,
          unit: quantity === null ? targetUnit : conversion.stockUnit,
          status: quantity === null ? conversion.status : 'CALCULATED',
          tradeComparable: quantity !== null
        });
      });
      Object.keys(outputs).sort().forEach(function (resourceId) {
        var coefficient = finite(outputs[resourceId]);
        if (coefficient === null || coefficient <= 0) return;
        var targetUnit = recipe.outputUnit || profile.outputUnit || 'SIMULATION_RESOURCE_UNIT';
        var conversion = conversionFactor(resource, resourceId, targetUnit, rules, catalog);
        var recipeQuantity = dailyUnits * coefficient;
        var quantity = conversion.factor === null ? recipeQuantity : recipeQuantity / conversion.factor;
        var key = token(resourceId);
        if (conversion.factor !== null) {
          if (addRate(production, productionUnits, resourceId, quantity, conversion.stockUnit)) {
            productionRows[key] = {
              resourceId: resourceId, quantityPerDay: production[key], unit: conversion.stockUnit,
              tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT'
            };
          } else {
            productionRows[key] = {
              resourceId: resourceId, quantityPerDay: null, unit: null,
              tradeComparable: false, status: 'OUTPUT_UNIT_CONFLICT'
            };
          }
        } else {
          productionRows[key] = {
            resourceId: resourceId, quantityPerDay: recipeQuantity, unit: targetUnit,
            tradeComparable: false, status: conversion.status
          };
        }
        row.outputs.push({
          resourceId: resourceId, available: null, outputPerDay: quantity,
          unit: conversion.factor === null ? targetUnit : conversion.stockUnit,
          status: conversion.factor === null ? conversion.status : 'CALCULATED',
          tradeComparable: conversion.factor !== null
        });
      });
      factoryRows.push(row);
    });

    Object.keys(inputNeed).forEach(function (key) {
      inputRows[key] = {
        resourceId: (inputSources[key] && inputSources[key][0] && inputSources[key][0].resourceId) || key,
        quantityPerDay: inputNeed[key],
        unit: inputUnits[key],
        status: 'CALCULATED',
        sources: clone(inputSources[key] || [])
      };
    });

    var rateRows = Object.keys(resourceRateProfiles).sort().map(function (key) {
      var hit = resourceRateProfiles[key], profile = hit.profile || {};
      var perMillion = finite(profile.basePerMillionPopulation);
      var populationDemandMode = String(profile.populationDemandMode || '').toUpperCase();
      var populationNotApplicable = populationDemandMode === 'FACTORY_INPUTS_ONLY';
      var quantity = populationNotApplicable || population.value === null || perMillion === null || perMillion < 0
        ? null : population.value * perMillion / 1000000;
      var unitKey = findByToken(stockUnitsByRateUnit, profile.unit || '');
      var stockUnit = unitKey === null ? null : stockUnitsByRateUnit[unitKey];
      var row = {
        resourceId: hit.id, ratePerMillionPerDay: perMillion,
        population: population.value, quantityPerDay: quantity,
        rateUnit: profile.unit || null, unit: stockUnit || null,
        status: populationNotApplicable ? 'NOT_APPLICABLE_TO_POPULATION' :
          (quantity === null ? (perMillion === null ? 'RATE_NOT_CALIBRATED' : 'POPULATION_UNKNOWN') : 'CALCULATED'),
        source: hit.kind === 'RESOURCE_DEMAND' ? 'resource_economy_rules.json:demand.resourceProfiles' :
          'resource_economy_rules.json:finalProductProfiles'
      };
      populationRows[key] = row;
      populationConsumption[key] = quantity;
      populationConsumptionUnits[key] = stockUnit;
    });

    var allKeys = Object.create(null);
    [productionRows, rawProductionRows, inputRows, populationRows].forEach(function (map) {
      Object.keys(map).forEach(function (key) { allKeys[key] = true; });
    });
    Object.keys(allKeys).sort().forEach(function (key) {
      var p = productionRows[key], raw = rawProductionRows[key], input = inputRows[key], people = populationRows[key];
      var pValue = p && p.tradeComparable !== false ? finite(p.quantityPerDay) :
        (raw && raw.tradeComparable !== false ? finite(raw.quantityPerDay) : null);
      var productionUnit = p && p.tradeComparable !== false ? p.unit :
        (raw && raw.tradeComparable !== false ? raw.unit : null);
      var iValue = input && input.tradeComparable !== false ? finite(input.quantityPerDay) : null;
      var cValue = people && finite(people.quantityPerDay);
      var knownUnits = [productionUnit,
        input && input.tradeComparable !== false ? input.unit : null, people && people.unit].filter(Boolean);
      var unitConflict = knownUnits.some(function (unit, index) {
        return index > 0 && token(unit) !== token(knownUnits[0]);
      });
      var totalDemand = iValue === null && cValue === null ? null :
        (iValue === null ? cValue : (cValue === null ? iValue : Math.max(iValue, cValue)));
      var net = pValue === null || totalDemand === null || unitConflict ? null : pValue - totalDemand;
      balance[key] = {
        resourceId: (p && p.resourceId) || (raw && raw.resourceId) || (input && input.resourceId) || (people && people.resourceId) || key,
        productionPerDay: pValue, productionEvidenceStatus: p && p.status || raw && raw.status || 'UNKNOWN',
        populationConsumptionPerDay: cValue,
        factoryInputNeedPerDay: iValue, overlapSafeDemandPerDay: totalDemand,
        balancePerDay: net, unit: productionUnit || (input && input.unit) || (people && people.unit) || null,
        status: unitConflict ? 'UNIT_CONFLICT' : (net === null ? 'INCOMPLETE_EVIDENCE' :
          (net > 1e-9 ? 'SURPLUS' : (net < -1e-9 ? 'DEFICIT' : 'BALANCED'))),
        demandOverlapPolicy: 'MAX_POPULATION_AND_FACTORY_INPUT_NOT_SUM'
      };
    });

    var powerGeneration = record(resource.powerGeneration);
    var transport = countryBucket('transport', countryId);
    var utilitySupply = record(transport.infrastructure && transport.infrastructure.utilitySupply);
    return {
      schemaVersion: VERSION, modelMode: 'AGGREGATE', countryId: countryId,
      lastProcessedTurn: turn, lastCalculatedTurn: turn,
      inputFingerprint: null, inputRevision: Math.max(0, Number(dirtyByCountry[countryId] || 0)),
      population: population, factoryCountByType: counts, totalFactoryUnits: totalFactoryUnits,
      factoryTypeCount: typeIds.length, mappedFactoryTypeCount: mappedFactoryTypes,
      unmappedFactoryTypes: unmappedFactoryTypes,
      productionPerDay: production, productionUnits: productionUnits, productionRows: productionRows,
      rawProductionRows: rawProductionRows,
      factoryInputNeedPerDay: inputNeed, factoryInputUnits: inputUnits,
      factoryInputRows: inputRows, factoryInputSourcesByResource: inputSources,
      populationConsumptionPerDay: populationConsumption,
      populationConsumptionUnits: populationConsumptionUnits, populationConsumptionRows: populationRows,
      balanceByResource: balance, factoryUtilityDemandPerDay: utilityDemand,
      recordedUtilitySupply: {
        electricityMWhPerDay: finite(utilitySupply.electricityMWhPerDay),
        waterM3PerDay: finite(utilitySupply.waterM3PerDay),
        status: utilitySupply.status || 'NOT_RECORDED',
        authority: utilitySupply.authority || null
      },
      recordedPowerGeneration: {
        generatedMwh: finite(powerGeneration.generatedMwh),
        installedCapacityMw: finite(powerGeneration.installedCapacityMw),
        unit: powerGeneration.unit || null,
        turn: finite(powerGeneration.turn),
        status: finite(powerGeneration.generatedMwh) === null ? 'NOT_RECORDED' : 'RECORDED_RUNTIME'
      },
      factoryRows: factoryRows,
      lastFactoryDecision: null,
      lastProduction: {
        mode: 'AGGREGATE', turn: turn, factoriesVisited: totalFactoryUnits,
        factoriesExecuted: 0, factoriesBlocked: 0,
        factoryTypesCalculated: typeIds.length, factoryTypesMapped: mappedFactoryTypes,
        factoryAssetRowsInspected: 0, factoryCycleExecutions: 0,
        productRowsCalculated: Object.keys(productionRows).filter(function (key) {
          return finite(productionRows[key].quantityPerDay) !== null;
        }).length,
        productionPerDay: clone(production), status: 'AGGREGATE_CALCULATED'
      },
      history: [], updatedTurn: turn,
      authority: 'OMEGA_NPC_AGGREGATE_INDUSTRY_RUNTIME_V2',
      simulationOnlyFactoryBaseline: true,
      realWorldFactoryCensus: false
    };
  }
  function buildInputSignature(countryId, baseline, turn) {
    var economy = countryBucket('economy', countryId);
    var resource = countryBucket('resource', countryId);
    var population = populationEvidence(countryId);
    var counts = buildCounts(countryId, baseline, economy);
    return fingerprint({
      version: VERSION,
      baselineVersion: baselineApi() && baselineApi().VERSION || null,
      catalogVersion: activeCatalog && (activeCatalog.version || activeCatalog.schemaVersion) || null,
      demandRuleVersion: activeRules && activeRules.demand && activeRules.demand.ruleVersion || null,
      population: population.value,
      populationStatus: population.status,
      populationSource: population.source,
      populationObservationYear: population.observationYear,
      factoryCounts: counts,
      economyRevision: finite(economy.npcIndustryInputRevision) || 0,
      resourceRevision: finite(resource.npcIndustryInputRevision) || 0,
      inventoryUnits: object(resource.inventoryUnits) || {},
      rawProduction: object(resource.production) && Object.keys(resource.production).length
        ? resource.production : (object(resource.dailyProduction) || {}),
      rawProductionUnits: object(resource.productionUnits) || {},
      modelInputFingerprint: preparedModelFingerprint,
      dirtyRevision: Number(dirtyByCountry[countryId] || 0),
      globalDirtyRevision: globalDirtyRevision
    });
  }
  function checkpoint(countryId) {
    var economy = countryBucket('economy', countryId);
    var saved = economy.npcIndustryRuntimeV1;
    if (!object(saved) || saved.schemaVersion !== VERSION ||
        canonicalCountry(saved.countryId) !== canonicalCountry(countryId)) return null;
    return saved;
  }
  function checkpointHandler(command, context) {
    var payload = command && command.payload || {};
    var countryId = canonicalCountry(context && context.countryId || payload.countryId);
    var next = payload.checkpoint;
    if (!/^[A-Z]{3}$/.test(countryId) || !object(next) ||
        canonicalCountry(next.countryId) !== countryId || next.schemaVersion !== VERSION ||
        typeof next.inputFingerprint !== 'string' || !next.inputFingerprint) {
      return { accepted: false, reason: 'NPC_AGGREGATE_INDUSTRY_CHECKPOINT_INVALID' };
    }
    var current = context.stateTransaction.get('economy.npcIndustryRuntimeV1');
    if (object(current) && current.schemaVersion === VERSION &&
        current.inputFingerprint === next.inputFingerprint) {
      return { accepted: true, duplicate: true, noStateChangeAccepted: true };
    }
    if (object(current) && finite(current.revision) !== null &&
        finite(next.revision) !== null && current.revision > next.revision) {
      return { accepted: false, reason: 'NPC_AGGREGATE_INDUSTRY_REVISION_STALE' };
    }
    context.stateTransaction.set('economy.npcIndustryRuntimeV1', clone(next));
    return { accepted: true, countryId: countryId, revision: next.revision,
      inputFingerprint: next.inputFingerprint,
      stateMutationAuthority: 'OMEGA_MINISTRY_STATE_TRANSACTION' };
  }
  function persist(countryId, next, turn) {
    var mesh = g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability;
    if (!mesh || typeof mesh.dispatchCommand !== 'function') {
      stats.checkpointFailures++;
      return { accepted: false, reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    }
    next.countryId = countryId;
    next.lastProcessedTurn = turn;
    next.updatedTurn = turn;
    next.revision = (finite(next.revision) || 0) + 1;
    try {
      var result = mesh.dispatchCommand('economy', COMMAND_TYPE, countryId, { checkpoint: clone(next) }, {
        turn: turn, commandType: COMMAND_TYPE,
        commandId: COMMAND_TYPE + ':' + countryId + ':' + next.revision + ':' + next.inputFingerprint,
        correlationId: COMMAND_TYPE + ':' + countryId + ':' + turn
      });
      var body = result && result.status === 'APPLIED' && result.result ? result.result : result;
      if (!body || body.accepted !== true) {
        stats.checkpointFailures++;
        return { accepted: false, reason: body && body.reason || result && result.status || 'NPC_AGGREGATE_INDUSTRY_PERSIST_FAILED' };
      }
      return { accepted: true, revision: next.revision };
    } catch (error) {
      stats.checkpointFailures++;
      return { accepted: false, reason: String(error && error.message || error) };
    }
  }
  function emitUpdated(countryId, checkpoint) {
    try {
      var mesh = g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability;
      if (mesh && typeof mesh.emitEvent === 'function') {
        mesh.emitEvent('OMEGA_NPC_AGGREGATE_INDUSTRY_UPDATED', countryId, HANDLER_ID, {
          countryId: countryId, inputFingerprint: checkpoint.inputFingerprint,
          lastCalculatedTurn: checkpoint.lastCalculatedTurn,
          productionResourceCount: Object.keys(checkpoint.productionPerDay || {}).length
        }, { turn: checkpoint.lastCalculatedTurn, correlationId: 'NPC-AGGREGATE-INDUSTRY:' + countryId });
      } else if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
        g.dispatchEvent(new g.CustomEvent('OMEGA_NPC_AGGREGATE_INDUSTRY_UPDATED', {
          detail: { countryId: countryId, lastCalculatedTurn: checkpoint.lastCalculatedTurn }
        }));
      }
    } catch (_) {}
  }
  function accrueAggregateOutput(countryId, checkpoint, turn, context) {
    var mesh=g.Omega&&g.Omega.MinistryInteroperability||g.OmegaMinistryInteroperability;
    if(!mesh||typeof mesh.dispatchCommand!=='function'){
      stats.aggregateOutputAccrualFailures++;
      return{accepted:false,status:'UNAVAILABLE',reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    }
    var balance=record(checkpoint&&checkpoint.balanceByResource),requirements={};
    Object.keys(balance).forEach(function(key){
      var row=balance[key]||{},factoryNeed=finite(row.factoryInputNeedPerDay),
        totalNeed=finite(row.overlapSafeDemandPerDay);
      if(factoryNeed===null||factoryNeed<=0)return;
      requirements[String(row.resourceId||key)]={
        quantityPerDay:totalNeed!==null&&totalNeed>0?Math.max(factoryNeed,totalNeed):factoryNeed,
        unit:row.unit||null,status:row.status||'INCOMPLETE_EVIDENCE'
      };
    });
    var sourceRows=Array.isArray(checkpoint&&checkpoint.factoryRows)?checkpoint.factoryRows:[],
      groups=[];
    sourceRows.forEach(function(row){
      if(!object(row)||String(row.status||row.productionStatus||'').toUpperCase()!=='AGGREGATED')return;
      var factoryCount=Math.max(0,Math.floor(finite(row.factoryCount)||0));
      var outputs=Array.isArray(row.outputs)?row.outputs:[],inputs=Array.isArray(row.inputs)?row.inputs:[];
      if(factoryCount<=0||!outputs.length)return;
      groups.push({
        factoryType:String(row.factoryType||'UNKNOWN_FACTORY_TYPE'),
        factoryCount:factoryCount,status:String(row.status||row.productionStatus||''),
        processingRouteCount:Math.max(0,Math.floor(finite(row.processingRouteCount)||0)),
        inputs:inputs.map(function(input){return{
          resourceId:input.resourceId,requiredPerDay:input.requiredPerDay,
          unit:input.unit,status:input.status,tradeComparable:input.tradeComparable
        };}),
        outputs:outputs.map(function(output){return{
          resourceId:output.resourceId,outputPerDay:output.outputPerDay,
          unit:output.unit,status:output.status,tradeComparable:output.tradeComparable
        };})
      });
    });
    var stepDurationMs=Math.max(1,finite(context&&context.stepDurationMs)||
      finite(g.Omega&&g.Omega.Simulation&&g.Omega.Simulation.clock&&g.Omega.Simulation.clock.stepDurationMs)||86400000);
    var elapsedTurns=Math.max(1,Math.floor(
      finite(context&&context.outputElapsedTurns)??finite(context&&context.elapsedTurns)??1));
    var elapsedDays=elapsedTurns*stepDurationMs/86400000;
    var payload={
      sourceAuthority:HANDLER_ID==='omega.autonomous-npc-industry.aggregate-country-runtime'
        ?'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2':HANDLER_ID,
      schemaVersion:'1.0.0',inputFingerprint:String(checkpoint.inputFingerprint||''),
      toTurn:turn,elapsedTurns:elapsedTurns,elapsedDays:Number(elapsedDays.toFixed(9)),
      groups:groups,inputRequirements:requirements
    };
    var commandId='NPC-AGGREGATE-OUTPUT:'+countryId+':'+turn+':'+payload.inputFingerprint;
    try{
      var dispatched=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_ACCRUE_NPC_AGGREGATE_OUTPUT',
        countryId,payload,{
          turn:turn,commandType:'OMEGA_RESOURCE_ECON_ACCRUE_NPC_AGGREGATE_OUTPUT',
          commandId:commandId,correlationId:commandId,
          provenance:{source:HANDLER_ID,modelMode:'AGGREGATE'}
        });
      var body=dispatched&&dispatched.status==='APPLIED'&&dispatched.result
        ?dispatched.result:dispatched&&dispatched.result?dispatched.result:dispatched;
      if(!body||body.accepted!==true){
        stats.aggregateOutputAccrualFailures++;
        return{accepted:false,status:dispatched&&dispatched.status||'FAILED',
          reason:body&&body.reason||dispatched&&dispatched.reason||'NPC_AGGREGATE_OUTPUT_ACCRUAL_FAILED'};
      }
      if(!body.duplicate){
        stats.aggregateOutputAccruals++;
        stats.aggregateOutputRowsAccrued+=Math.max(0,finite(body.outputResourceCount)||0);
      }
      return{accepted:true,status:body.status||'ACCRUED',
        duplicate:!!body.duplicate,outputResourceCount:Math.max(0,finite(body.outputResourceCount)||0),
        totalOutputQuantity:finite(body.totalOutputQuantity)||0,
        transactionId:body.transactionId||null,reason:body.reason||null};
    }catch(error){
      stats.aggregateOutputAccrualFailures++;
      return{accepted:false,status:'FAILED',reason:String(error&&error.message||error)};
    }
  }

  var DEVELOPMENT_COMMAND_TYPE = 'OMEGA_NPC_INDUSTRIAL_DEVELOPMENT_CHECKPOINT';
  var DEVELOPMENT_SCHEMA_VERSION = '1.0.0';
  var commandHandlersInstalled = false;
  var developmentStats = { decisions: 0, buildsQueued: 0, buildsCompleted: 0, factoryUnitsQueued: 0, factoryUnitsCompleted: 0, blocked: 0, checkpointFailures: 0 };
  function developmentCheckpoint(countryId) {
    var saved = countryBucket('economy', countryId).npcIndustrialDevelopmentV1;
    if (!object(saved) || saved.schemaVersion !== DEVELOPMENT_SCHEMA_VERSION ||
        canonicalCountry(saved.countryId) !== canonicalCountry(countryId)) return null;
    return saved;
  }
  function simulationDate(context) {
    var state = rootState(), clock = g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock;
    var raw = state.simulation && (state.simulation.date || state.simulation.simulationDate);
    if (!raw && clock && typeof clock.simulationDate === 'function') {
      try { raw = clock.simulationDate(); } catch (_) {}
    }
    if (!raw && context && context.date) raw = context.date;
    var parsed = raw ? new Date(raw) : null;
    if (!parsed || !Number.isFinite(parsed.getTime())) return null;
    return parsed.toISOString().slice(0, 10);
  }
  function monthKey(date) { return date ? String(date).slice(0, 7) : null; }
  function addOneCalendarMonth(date) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!match) return null;
    var year = Number(match[1]), month = Number(match[2]) - 1, day = Number(match[3]);
    var targetMonthIndex = month + 1, targetYear = year + Math.floor(targetMonthIndex / 12);
    targetMonthIndex %= 12;
    var lastDay = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, targetMonthIndex, Math.min(day, lastDay))).toISOString().slice(0, 10);
  }
  function developmentHandler(command, context) {
    var payload = command && command.payload || {};
    var countryId = canonicalCountry(context && context.countryId || payload.countryId);
    var next = payload.checkpoint;
    if (!/^[A-Z]{3}$/.test(countryId) || !object(next) ||
        canonicalCountry(next.countryId) !== countryId ||
        next.schemaVersion !== DEVELOPMENT_SCHEMA_VERSION ||
        !Array.isArray(next.constructionQueue) || next.constructionQueue.length > 64 ||
        !Array.isArray(next.history) || next.history.length > 12) {
      return { accepted: false, reason: 'NPC_INDUSTRIAL_DEVELOPMENT_CHECKPOINT_INVALID' };
    }
    var current = context.stateTransaction.get('economy.npcIndustrialDevelopmentV1');
    var currentRevision = object(current) ? Math.max(0, Math.floor(finite(current.revision) || 0)) : 0;
    if (Math.floor(finite(next.revision) || 0) !== currentRevision + 1) {
      return { accepted: false, reason: 'NPC_INDUSTRIAL_DEVELOPMENT_REVISION_CONFLICT' };
    }
    var updates = Array.isArray(payload.factoryCountUpdates) ? payload.factoryCountUpdates :
      (payload.factoryCountUpdate ? [payload.factoryCountUpdate] : []);
    if (updates.length) {
      var oldCounts = context.stateTransaction.get('economy.npcFactoryCounts');
      var nextCounts = object(oldCounts) ? clone(oldCounts) : {};
      var seenTypes = Object.create(null);
      for (var updateIndex = 0; updateIndex < updates.length; updateIndex++) {
        var update = updates[updateIndex] || {};
        var type = String(update.factoryType || '').trim();
        var count = finite(update.count);
        var profile = record(activeCatalog && activeCatalog.factoryProfiles)[type];
        var recipe = profile && record(activeCatalog && activeCatalog.downstreamFactoryRecipes)[profile.defaultRecipeId];
        if (!profile || !recipe || !type || seenTypes[type] || count === null ||
            count < 0 || count > 100000 || Math.floor(count) !== count) {
          return { accepted: false, reason: 'NPC_INDUSTRIAL_FACTORY_COUNT_UPDATE_INVALID' };
        }
        seenTypes[type] = true;
        if (Object.prototype.hasOwnProperty.call(nextCounts, type) &&
            count < Math.floor(finite(nextCounts[type]) || 0)) {
          return { accepted: false, reason: 'NPC_INDUSTRIAL_FACTORY_COUNT_UPDATE_STALE' };
        }
        nextCounts[type] = count;
      }
      context.stateTransaction.set('economy.npcFactoryCounts', nextCounts);
      var priorInputRevision = finite(context.stateTransaction.get('economy.npcIndustryInputRevision')) || 0;
      context.stateTransaction.set('economy.npcIndustryInputRevision', priorInputRevision + 1);
    }
    context.stateTransaction.set('economy.npcIndustrialDevelopmentV1', clone(next));
    return { accepted: true, countryId: countryId, revision: next.revision,
      completedFactoryTypes: updates.map(function (row) { return row && row.factoryType || null; }).filter(Boolean),
      stateMutationAuthority: 'OMEGA_MINISTRY_STATE_TRANSACTION' };
  }
  function persistDevelopment(countryId, checkpoint, turn, factoryCountUpdates) {
    var mesh = g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability;
    if (!mesh || typeof mesh.dispatchCommand !== 'function' || !install()) {
      developmentStats.checkpointFailures++;
      return { accepted: false, reason: 'NPC_INDUSTRIAL_DEVELOPMENT_INTEROPERABILITY_UNAVAILABLE' };
    }
    var next = clone(checkpoint);
    next.countryId = countryId;
    next.revision = Math.max(0, Math.floor(finite(next.revision) || 0)) + 1;
    next.updatedTurn = turn;
    var commandId = DEVELOPMENT_COMMAND_TYPE + ':' + countryId + ':' + next.revision;
    try {
      var result = mesh.dispatchCommand('economy', DEVELOPMENT_COMMAND_TYPE, countryId,
        { countryId: countryId, checkpoint: next,
          factoryCountUpdates: Array.isArray(factoryCountUpdates) ? factoryCountUpdates :
            (factoryCountUpdates ? [factoryCountUpdates] : []) }, {
          turn: turn, commandType: DEVELOPMENT_COMMAND_TYPE,
          commandId: commandId, correlationId: commandId,
          provenance: { source: HANDLER_ID, modelMode: 'MONTHLY_AGGREGATE_DEVELOPMENT' }
        });
      var body = result && result.status === 'APPLIED' && result.result ? result.result : result;
      if (!body || body.accepted !== true) {
        developmentStats.checkpointFailures++;
        return { accepted: false, reason: body && body.reason || result && result.status ||
          'NPC_INDUSTRIAL_DEVELOPMENT_CHECKPOINT_FAILED' };
      }
      return { accepted: true, revision: next.revision, checkpoint: next };
    } catch (error) {
      developmentStats.checkpointFailures++;
      return { accepted: false, reason: String(error && error.message || error) };
    }
  }
  function mapRowByResource(map, resourceId) {
    var source = record(map), wanted = token(resourceId), keys = Object.keys(source);
    for (var i = 0; i < keys.length; i++) {
      var row = source[keys[i]];
      if (token(row && row.resourceId || keys[i]) === wanted) return row;
    }
    return null;
  }
  function inspectMarket(countryId, resourceId, cache) {
    var key = token(resourceId);
    if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key];
    var market = g.Omega && g.Omega.GlobalMarket || g.OmegaGlobalMarket;
    if (!market || typeof market.inspectCommodityEvidence !== 'function') {
      cache[key] = null;
      return null;
    }
    try {
      var evidence = market.inspectCommodityEvidence(countryId, resourceId);
      cache[key] = object(evidence) ? evidence : null;
    } catch (_) { cache[key] = null; }
    return cache[key];
  }
  function demandEvidence(countryId, resourceId, aggregate, resource, cache) {
    var balance = mapRowByResource(aggregate && aggregate.balanceByResource, resourceId);
    var rowDeficit = balance && finite(balance.balancePerDay) !== null
      ? Math.max(0, -finite(balance.balancePerDay)) : 0;
    var evidence = inspectMarket(countryId, resourceId, cache);
    var marketNeed = evidence ? Math.max(
      Math.max(0, finite(evidence.unmetDomesticDemand30Day) || 0) / 30,
      Math.max(0, finite(evidence.domesticBuyerOrderDepth) || 0) / 30,
      Math.max(0, finite(evidence.globalUnmatchedBuyOrderDepth) || 0)
    ) : 0;
    var demand = Math.max(rowDeficit, marketNeed);
    return demand > 1e-9 ? {
      resourceId: resourceId, demandPerDay: Number(demand.toFixed(6)),
      domesticDeficitPerDay: Number(rowDeficit.toFixed(6)),
      domesticBuyerEvidence: evidence && (evidence.unmetDomesticDemand30Day > 0 ||
        evidence.domesticBuyerOrderDepth > 0) ? 'OBSERVED' : 'NOT_OBSERVED',
      internationalBuyerEvidence: evidence && finite(evidence.globalUnmatchedBuyOrderDepth) > 0
        ? 'OBSERVED' : 'NOT_OBSERVED'
    } : null;
  }
  function inputSupplyEvidence(countryId, resourceId, requiredPerDay, expectedUnit,
      aggregate, resource, rules, catalog, cache, reservations) {
    var balance = mapRowByResource(aggregate && aggregate.balanceByResource, resourceId);
    var evidence = inspectMarket(countryId, resourceId, cache);
    var availablePerDay = balance ? finite(balance.balancePerDay) : null;
    var unit = balance && String(balance.unit || '').trim();
    var conversion = conversionFactor(resource, resourceId, expectedUnit, rules, catalog);
    var requiredStockPerDay = conversion && finite(conversion.factor) > 0
      ? requiredPerDay / conversion.factor : null;
    if (requiredStockPerDay === null) return null;
    var reserved = record(record(reservations)[token(resourceId)]);
    var reservedDaily = Math.max(0, finite(reserved.daily) || 0);
    var reservedStock = Math.max(0, finite(reserved.stock) || 0);
    var reservedMarket = Math.max(0, finite(reserved.market) || 0);
    var unitMatches = !!(unit && conversion && conversion.stockUnit &&
      token(unit) === token(conversion.stockUnit));
    if (unitMatches && availablePerDay !== null &&
        availablePerDay + 1e-9 >= requiredStockPerDay + reservedDaily) {
      return { resourceId: resourceId, requiredPerDay: Number(requiredStockPerDay.toFixed(6)),
        unit: unit, source: 'DOMESTIC_DAILY_SURPLUS', status: 'AVAILABLE',
        reservationMode: 'DAILY_SURPLUS' };
    }
    var localStock = evidence && finite(evidence.domesticUncommittedAvailable);
    var stockCoverageDays = Math.max(1, finite(record(activeDevelopmentRules &&
      activeDevelopmentRules.npcIndustrialDevelopment).minimumInputSupplyCoverageDays) || 30);
    var stockNeed = requiredStockPerDay * stockCoverageDays;
    if (localStock !== null && localStock + 1e-9 >= stockNeed + reservedStock) {
      return { resourceId: resourceId, requiredPerDay: Number(requiredStockPerDay.toFixed(6)),
        unit: unit || conversion.stockUnit || expectedUnit,
        source: 'DOMESTIC_WAREHOUSE_STOCK', status: 'AVAILABLE',
        evidencedCoverageDays: stockCoverageDays, reservationMode: 'WAREHOUSE_STOCK' };
    }
    var supplierRows = Array.isArray(evidence && evidence.crossBorderSuppliers)
      ? evidence.crossBorderSuppliers : [];
    var supplierCount = Math.max(0, Math.floor(finite(evidence && evidence.crossBorderSupplierCount) || 0));
    var supplierAvailable = supplierRows.reduce(function (sum, row) {
      return sum + Math.max(0, finite(row && row.available) || 0);
    }, 0);
    var sellDepth = Math.max(0, finite(evidence && evidence.globalUnmatchedSellOfferDepth) || 0);
    var coverageDays = Math.max(1, finite(record(activeDevelopmentRules &&
      activeDevelopmentRules.npcIndustrialDevelopment).minimumInputSupplyCoverageDays) || 30);
    var requiredCoverage = requiredStockPerDay * coverageDays;
    var marketAvailable = Math.max(supplierCount > 0 ? supplierAvailable : 0, sellDepth);
    if (marketAvailable + 1e-9 >= requiredCoverage + reservedMarket) {
      return { resourceId: resourceId, requiredPerDay: Number(requiredStockPerDay.toFixed(6)),
        unit: unit || conversion.stockUnit || expectedUnit,
        source: 'EXISTING_WORLD_MARKET_SUPPLIER', status: 'SUPPLIER_EVIDENCE_AVAILABLE',
        supplierCount: supplierCount, evidencedCoverageDays: coverageDays,
        reservationMode: 'WORLD_MARKET_SUPPLY' };
    }
    return null;
  }
  function reserveInputSupply(reservations, supply) {
    var key = token(supply && supply.resourceId);
    if (!key) return;
    var row = reservations[key] || (reservations[key] = { daily: 0, stock: 0, market: 0 });
    var amount = Math.max(0, finite(supply && supply.requiredPerDay) || 0);
    var days = Math.max(1, finite(supply && supply.evidencedCoverageDays) || 30);
    if (supply.reservationMode === 'DAILY_SURPLUS') row.daily += amount;
    else if (supply.reservationMode === 'WAREHOUSE_STOCK') row.stock += amount * days;
    else if (supply.reservationMode === 'WORLD_MARKET_SUPPLY') row.market += amount * days;
  }
  function economicCapacity(countryId, constructionCost) {
    var finance = countryBucket('finance', countryId);
    var treasury = finite(finance.available);
    if (treasury !== null) return {
      eligible: treasury >= constructionCost, basis: 'RECORDED_TREASURY',
      available: treasury, required: constructionCost
    };
    var economy = countryBucket('economy', countryId);
    var gdp = firstFinite([economy.gdp, economy.gdpCurrentUsd, economy.gdpUsd]);
    if (gdp !== null) {
      var monthlyCapacity = gdp / 12;
      return { eligible: monthlyCapacity >= constructionCost, basis: 'MONTHLY_GDP_CAPACITY_PROXY',
        available: monthlyCapacity, required: constructionCost };
    }
    return { eligible: false, basis: 'ECONOMIC_CAPACITY_UNOBSERVED',
      available: null, required: constructionCost };
  }
  function evaluateIndustrialDevelopment(countryId, aggregate, baseline, turn, date) {
    var rules = record(activeDevelopmentRules && activeDevelopmentRules.npcIndustrialDevelopment);
    if (rules.enabled !== true) return { status: 'DISABLED' };
    var key = monthKey(date);
    if (!key) return { status: 'WAITING_FOR_GAME_DATE' };
    var previous = developmentCheckpoint(countryId);
    var current = previous || {
      schemaVersion: DEVELOPMENT_SCHEMA_VERSION, countryId: countryId, revision: 0,
      lastEvaluationMonth: null, constructionQueue: [], history: [], lastDecision: null
    };
    if (current.lastEvaluationMonth === key) return {
      status: current.constructionQueue.length ? 'CONSTRUCTION_PENDING' : 'ALREADY_EVALUATED',
      month: key, pending: current.constructionQueue[0] || null
    };
    // A pending batch pauses this country's next decision without consuming the
    // new calendar month. Once the one-month batch is commissioned, the country
    // may make its next independent monthly decision immediately.
    if (current.constructionQueue.length) return {
      status: 'CONSTRUCTION_PENDING', month: key, pending: current.constructionQueue[0] || null
    };

    var profileMap = record(activeCatalog && activeCatalog.factoryProfiles);
    var recipes = record(activeCatalog && activeCatalog.downstreamFactoryRecipes);
    var economy = countryBucket('economy', countryId);
    var resource = countryBucket('resource', countryId);
    var counts = buildCounts(countryId, baseline, economy);
    var bounds = record(rules.bounds);
    var maximumFactoriesPerType = Math.max(1, Math.floor(finite(bounds.maximumFactoriesPerType) || 1000));
    var maximumFactoryTypesPerBatch = Math.max(1,
      Math.floor(finite(bounds.maximumFactoryTypesPerConstructionBatch) || 21));
    var marketCache = Object.create(null), candidates = [];
    Object.keys(profileMap).sort().forEach(function (factoryType) {
      var profile = profileMap[factoryType] || {};
      var recipeId = String(profile.defaultRecipeId || (Array.isArray(profile.recipeIds) ? profile.recipeIds[0] : '') || '').trim();
      var recipe = recipeId ? recipes[recipeId] : null;
      var count = Math.max(0, Math.floor(finite(counts[factoryType]) || 0));
      var capacity = finite(profile.defaultCapacityPerDay);
      var constructionCost = finite(profile.constructionCost);
      var cycleDays = finite(recipe && recipe.cycleDays);
      if (!recipe || !object(recipe.inputs) || !object(recipe.outputs) ||
          capacity === null || capacity <= 0 || constructionCost === null || constructionCost <= 0 ||
          cycleDays === null || cycleDays <= 0 || count >= maximumFactoriesPerType) return;

      var outputPerFactoryDay = capacity / cycleDays;
      var outputIds = Object.keys(recipe.outputs).sort();
      var primary = recipe.presentation && Array.isArray(recipe.presentation.primaryOutputs)
        ? recipe.presentation.primaryOutputs.filter(function (rid) {
          return Object.prototype.hasOwnProperty.call(recipe.outputs, rid);
        }) : outputIds;
      if (!primary.length) primary = outputIds;
      var demandRows = [];
      var requiredFactoryUnits = 1;
      primary.forEach(function (resourceId) {
        var coefficient = finite(recipe.outputs[resourceId]);
        if (coefficient === null || coefficient <= 0) return;
        var demand = demandEvidence(countryId, resourceId, aggregate, resource, marketCache);
        if (!demand) return;
        var outputPerDay = outputPerFactoryDay * coefficient;
        if (!(outputPerDay > 0)) return;
        demand.outputPerDay = Number(outputPerDay.toFixed(6));
        demand.factoryUnitsRequired = Math.max(1, Math.ceil(demand.demandPerDay / outputPerDay - 1e-9));
        requiredFactoryUnits = Math.max(requiredFactoryUnits, demand.factoryUnitsRequired);
        demandRows.push(demand);
      });
      if (!demandRows.length) return;
      requiredFactoryUnits = Math.min(requiredFactoryUnits, maximumFactoriesPerType - count);
      if (requiredFactoryUnits < 1) return;
      var demandScore = demandRows.reduce(function (sum, row) { return sum + row.demandPerDay; }, 0);
      candidates.push({
        factoryType: factoryType, factoryName: String(profile.name || factoryType),
        recipeId: recipeId, currentFactoryCount: count, constructionCost: constructionCost,
        ratedCapacityPerDay: capacity, cycleDays: cycleDays,
        demandRows: demandRows, requiredFactoryUnits: requiredFactoryUnits,
        recipeInputs: clone(recipe.inputs), inputUnit: String(recipe.inputUnit || profile.inputUnit || 'SIMULATION_RESOURCE_UNIT'),
        utilities: clone(record(profile.utilities)),
        demandScore: Number(demandScore.toFixed(6)),
        decisionBasis: 'OBSERVED_OUTPUT_GAP_DIVIDED_BY_PER_FACTORY_DAILY_OUTPUT'
      });
    });
    candidates.sort(function (a, b) {
      return b.demandScore - a.demandScore || b.requiredFactoryUnits - a.requiredFactoryUnits ||
        a.constructionCost - b.constructionCost || a.factoryType.localeCompare(b.factoryType);
    });

    var budget = economicCapacity(countryId, 0);
    var budgetRemaining = budget.eligible ? Math.max(0, finite(budget.available) || 0) : 0;
    var transport = countryBucket('transport', countryId);
    var utilityState = record(record(transport.infrastructure).utilitySupply);
    var utilityStatus = String(utilityState.status || '').toUpperCase();
    var utilityRecorded = ['OBSERVED', 'AVAILABLE', 'OPERATIONAL', 'VERIFIED'].indexOf(utilityStatus) >= 0;
    var existingDemand = record(aggregate && aggregate.factoryUtilityDemandPerDay);
    var plannedUtility = { electricityMWhPerDay: 0, waterM3PerDay: 0 };
    var inputReservations = Object.create(null);
    var selectedBuilds = [];
    var totalFactoryUnits = 0;

    candidates.forEach(function (candidate) {
      if (!budget.eligible || selectedBuilds.length >= maximumFactoryTypesPerBatch) return;
      var quantity = Math.max(1, Math.floor(candidate.requiredFactoryUnits || 1));
      var totalCost = candidate.constructionCost * quantity;
      if (!Number.isFinite(totalCost) || totalCost <= 0 || budgetRemaining + 1e-9 < totalCost) return;

      var requiredPower = Math.max(0, finite(candidate.utilities.electricityMWhPerDay) || 0) * quantity;
      var requiredWater = Math.max(0, finite(candidate.utilities.waterM3PerDay) || 0) * quantity;
      if (utilityRecorded) {
        var power = finite(utilityState.electricityMWhPerDay);
        var water = finite(utilityState.waterM3PerDay);
        if ((power !== null && power + 1e-9 <
            (finite(existingDemand.electricityMWhPerDay) || 0) +
            plannedUtility.electricityMWhPerDay + requiredPower) ||
            (water !== null && water + 1e-9 <
            (finite(existingDemand.waterM3PerDay) || 0) +
            plannedUtility.waterM3PerDay + requiredWater)) return;
      }

      var inputPlan = [], inputOk = true;
      Object.keys(candidate.recipeInputs).sort().forEach(function (resourceId) {
        var coefficient = finite(candidate.recipeInputs[resourceId]);
        if (coefficient === null || coefficient <= 0) { inputOk = false; return; }
        var requiredPerDay = candidate.ratedCapacityPerDay / candidate.cycleDays *
          coefficient * quantity;
        var supply = inputSupplyEvidence(countryId, resourceId, requiredPerDay,
          candidate.inputUnit, aggregate, resource, activeRules, activeCatalog,
          marketCache, inputReservations);
        if (!supply) inputOk = false;
        else inputPlan.push(supply);
      });
      if (!inputOk || inputPlan.length !== Object.keys(candidate.recipeInputs).length) return;

      inputPlan.forEach(function (supply) { reserveInputSupply(inputReservations, supply); });
      plannedUtility.electricityMWhPerDay += requiredPower;
      plannedUtility.waterM3PerDay += requiredWater;
      budgetRemaining -= totalCost;
      var selected = Object.assign({}, candidate, {
        quantity: quantity,
        totalConstructionCost: totalCost,
        inputSupplyPlan: inputPlan,
        economicCapacity: Object.assign({}, budget, { required: totalCost,
          remainingAfterDecision: budgetRemaining })
      });
      selectedBuilds.push(selected);
      totalFactoryUnits += quantity;
    });

    var next = clone(current);
    next.lastEvaluationMonth = key;
    var dueDate = selectedBuilds.length ? addOneCalendarMonth(date) : null;
    if (selectedBuilds.length && !dueDate) return { status: 'WAITING_FOR_GAME_DATE' };
    next.lastDecision = selectedBuilds.length ? {
      month: key, status: 'BUILD_QUEUED',
      factoryType: selectedBuilds[0].factoryType,
      factoryTypes: selectedBuilds.map(function (row) { return row.factoryType; }),
      factoryUnits: totalFactoryUnits,
      demandScore: selectedBuilds.reduce(function (sum, row) { return sum + row.demandScore; }, 0)
    } : { month: key, status: 'NO_ELIGIBLE_FACTORY',
      reason: 'NO_FACTORY_PASSED_DEMAND_ECONOMIC_INPUT_SUPPLY_AND_UTILITY_GATES' };
    if (!selectedBuilds.length) developmentStats.blocked++;
    if (selectedBuilds.length) {
      next.constructionQueue = selectedBuilds.map(function (selected) {
        return {
          constructionId: 'NPC-INDUSTRY-' + countryId + '-' + key + '-' + selected.factoryType,
          countryId: countryId, factoryType: selected.factoryType, factoryName: selected.factoryName,
          recipeId: selected.recipeId, quantity: selected.quantity,
          decidedDate: date, dueDate: dueDate,
          status: 'CONSTRUCTION_PENDING', completionDelay: 'ONE_IN_GAME_CALENDAR_MONTH',
          constructionCostCheck: selected.economicCapacity,
          totalConstructionCost: selected.totalConstructionCost,
          demandEvidence: selected.demandRows,
          inputSupplyPlan: selected.inputSupplyPlan,
          ratedCapacityPerDay: selected.ratedCapacityPerDay,
          sourceAuthority: HANDLER_ID
        };
      });
      next.history = next.history.concat([{
        month: key, status: 'BUILD_QUEUED',
        constructionIds: next.constructionQueue.map(function (row) { return row.constructionId; }),
        builds: selectedBuilds.map(function (row) {
          return { factoryType: row.factoryType, quantity: row.quantity };
        }),
        factoryUnits: totalFactoryUnits, decidedDate: date, dueDate: dueDate
      }]).slice(-12);
    } else {
      next.constructionQueue = [];
      next.history = next.history.concat([{
        month: key, status: 'NO_ELIGIBLE_FACTORY', decidedDate: date
      }]).slice(-12);
    }
    var saved = persistDevelopment(countryId, next, turn, null);
    if (!saved.accepted) return { status: 'FAILED', reason: saved.reason };
    developmentStats.decisions++;
    if (selectedBuilds.length) {
      developmentStats.buildsQueued++;
      developmentStats.factoryUnitsQueued += totalFactoryUnits;
    }
    return { status: selectedBuilds.length ? 'BUILD_QUEUED' : 'NO_ELIGIBLE_FACTORY',
      month: key, selectedFactoryType: selectedBuilds[0] && selectedBuilds[0].factoryType || null,
      selectedFactoryTypes: selectedBuilds.map(function (row) { return row.factoryType; }),
      factoryUnitsQueued: totalFactoryUnits,
      queuedFactoryTypeCount: selectedBuilds.length,
      dueDate: dueDate, candidateCount: candidates.length };
  }
  function completeDueConstruction(countryId, baseline, turn, date) {
    var saved = developmentCheckpoint(countryId);
    if (!saved || !saved.constructionQueue.length || !date) return null;
    var due = saved.constructionQueue.filter(function (row) {
      return String(row && row.dueDate || '') <= date;
    });
    if (!due.length) return null;
    var economy = countryBucket('economy', countryId);
    var counts = buildCounts(countryId, baseline, economy);
    var bounds = record(record(activeDevelopmentRules && activeDevelopmentRules.npcIndustrialDevelopment).bounds);
    var maximumFactoriesPerType = Math.max(1, Math.floor(finite(bounds.maximumFactoriesPerType) || 1000));
    var countUpdates = [], completedRows = [], factoryUnitsAdded = 0;
    for (var i = 0; i < due.length; i++) {
      var pending = due[i] || {};
      var factoryType = String(pending.factoryType || '').trim();
      var quantity = Math.max(1, Math.floor(finite(pending.quantity) || 1));
      var currentCount = Math.max(0, Math.floor(finite(counts[factoryType]) || 0));
      var nextCount = currentCount + quantity;
      if (!factoryType || nextCount > maximumFactoriesPerType) {
        return { status: 'FAILED', reason: 'NPC_INDUSTRIAL_FACTORY_COUNT_LIMIT_REACHED',
          factoryType: factoryType, currentCount: currentCount, quantity: quantity,
          maximumFactoriesPerType: maximumFactoriesPerType };
      }
      countUpdates.push({ factoryType: factoryType, count: nextCount });
      completedRows.push({
        constructionId: pending.constructionId, factoryType: factoryType,
        quantity: quantity, factoryCount: nextCount,
        completedDate: date, completedTurn: turn, status: 'COMPLETED'
      });
      factoryUnitsAdded += quantity;
    }
    var next = clone(saved);
    next.constructionQueue = saved.constructionQueue.filter(function (row) {
      return String(row && row.dueDate || '') > date;
    });
    next.lastCompletedConstructions = completedRows;
    next.lastCompletedConstruction = completedRows[completedRows.length - 1];
    next.history = next.history.concat(completedRows.map(function (row) {
      return {
        month: monthKey(date), status: 'COMPLETED', constructionId: row.constructionId,
        factoryType: row.factoryType, quantity: row.quantity,
        completedDate: date, completedTurn: turn
      };
    })).slice(-12);
    var commit = persistDevelopment(countryId, next, turn, countUpdates);
    if (!commit.accepted) return { status: 'FAILED', reason: commit.reason };
    developmentStats.buildsCompleted += completedRows.length;
    developmentStats.factoryUnitsCompleted += factoryUnitsAdded;
    return {
      status: 'COMPLETED',
      factoryType: completedRows[0].factoryType,
      completedFactoryTypes: completedRows.map(function (row) {
        return { factoryType: row.factoryType, quantity: row.quantity, factoryCount: row.factoryCount };
      }),
      factoryUnitsAdded: factoryUnitsAdded,
      completedDate: date,
      factoryCount: completedRows[0].factoryCount
    };
  }

  function processCountry(countryValue, context) {
    var countryId = canonicalCountry(countryValue);
    var turn = currentTurn(context);
    if (!/^[A-Z]{3}$/.test(countryId)) return Promise.resolve({
      status: 'SKIPPED', reason: 'NPC_AGGREGATE_COUNTRY_ID_INVALID'
    });
    var player = playerCountryId(context);
    if (!player) {
      stats.deferred++;
      return Promise.resolve({ status: 'DEFERRED', countryId: countryId, turn: turn,
        reason: 'PLAYER_COUNTRY_ID_UNAVAILABLE' });
    }
    if (countryId === player) {
      stats.skippedPlayer++;
      return Promise.resolve({ status: 'SKIPPED', countryId: countryId, turn: turn,
        reason: 'PLAYER_MANUAL_FACTORY_RUNTIME_PRESERVED' });
    }
    if (inFlight.has(countryId)) return inFlight.get(countryId);
    var task = (async function () {
      var readiness = await prepare();
      if (!readiness || readiness.status !== 'READY') {
        stats.deferred++;
        stats.lastResult = 'DEFERRED';
        return { status: 'DEFERRED', countryId: countryId, turn: turn,
          stage: 'SOURCE_PREPARATION', reason: readiness && readiness.reason || 'NPC_AGGREGATE_SOURCES_NOT_READY' };
      }
      var baseline = baselineApi().getCountryBaseline(countryId);
      if (!object(baseline) || !object(baseline.factoryCounts)) {
        stats.deferred++;
        stats.lastResult = 'DEFERRED';
        return { status: 'DEFERRED', countryId: countryId, turn: turn,
          stage: 'COUNTRY_FACTORY_BASELINE', reason: 'COUNTRY_FACTORY_BASELINE_ROW_UNAVAILABLE' };
      }
      install();
      var date = simulationDate(context);
      var constructionCompletion = completeDueConstruction(countryId, baseline, turn, date);
      var signature = buildInputSignature(countryId, baseline, turn);
      var saved = checkpoint(countryId);
      if (saved && saved.inputFingerprint === signature) {
        var cachedOutput=accrueAggregateOutput(countryId,saved,turn,context);
        var cachedDevelopment=evaluateIndustrialDevelopment(countryId,saved,baseline,turn,date);
        stats.cacheHits++;
        stats.lastCountryId = countryId;
        stats.lastTurn = turn;
        stats.lastResult = 'CACHED';
        return { status: 'CACHED', countryId: countryId, turn: turn,
          lastCalculatedTurn: saved.lastCalculatedTurn, inputFingerprint: signature,
          totalFactoryUnits: saved.totalFactoryUnits, factoryTypesCalculated: saved.factoryTypeCount,
          outputAccrual:cachedOutput, development:cachedDevelopment,
          constructionCompletion:constructionCompletion };
      }
      var next = computeAggregate(countryId, turn, baseline, activeRules, activeCatalog);
      next.inputFingerprint = signature;
      next.inputRevision = Number(dirtyByCountry[countryId] || 0);
      next.globalInputRevision = globalDirtyRevision;
      next.revision = (finite(saved && saved.revision) || 0);
      var committed = persist(countryId, next, turn);
      if (!committed.accepted) {
        stats.lastResult = 'FAILED';
        return { status: 'FAILED', countryId: countryId, turn: turn,
          stage: 'CHECKPOINT_PERSISTENCE', reason: committed.reason };
      }
      stats.calculations++;
      stats.lastCountryId = countryId;
      stats.lastTurn = turn;
      stats.lastResult = 'COMPLETED';
      emitUpdated(countryId, next);
      var outputAccrual=accrueAggregateOutput(countryId,next,turn,context);
      var development=evaluateIndustrialDevelopment(countryId,next,baseline,turn,date);
      return {
        status: 'COMPLETED', countryId: countryId, turn: turn,
        lastCalculatedTurn: turn, inputFingerprint: signature,
        totalFactoryUnits: next.totalFactoryUnits,
        factoryTypesCalculated: next.factoryTypeCount,
        productsCalculated: next.lastProduction.productRowsCalculated,
        unmappedFactoryTypes: clone(next.unmappedFactoryTypes),
        outputAccrual:outputAccrual, development:development,
        constructionCompletion:constructionCompletion,
        checkpoint: committed
      };
    })().catch(function (error) {
      stats.errors++;
      stats.lastResult = 'FAILED';
      return { status: 'FAILED', countryId: countryId, turn: turn,
        stage: 'AGGREGATE_CALCULATION', reason: String(error && error.message || error) };
    }).finally(function () {
      inFlight.delete(countryId);
    });
    inFlight.set(countryId, task);
    return task;
  }
  function handleInvalidation(event) {
    var detail = event && event.detail || {};
    var countryId = canonicalCountry(detail.countryId || detail.iso3 || detail.countryCode);
    if (/^[A-Z]{3}$/.test(countryId)) dirtyByCountry[countryId] = (dirtyByCountry[countryId] || 0) + 1;
    else globalDirtyRevision++;
  }
  INVALIDATION_EVENTS.forEach(function (eventName) {
    try { if (typeof g.addEventListener === 'function') g.addEventListener(eventName, handleInvalidation); } catch (_) {}
  });
  try {
    if (typeof g.addEventListener === 'function') {
      g.addEventListener('OMEGA_RESOURCE_INDUSTRIAL_CATALOG_UPDATED', function () {
        activeCatalog = null;
        activeRules = null;
        activeDevelopmentRules = null;
        preparedModelFingerprint = null;
        void prepare();
      });
      g.addEventListener('OMEGA_RESOURCE_ECONOMY_RULES_UPDATED', function () {
        activeRules = null;
        preparedModelFingerprint = null;
        void prepare();
      });
      g.addEventListener('OMEGA_COUNTRY_FACTORY_STARTING_BASELINE_READY', function () {
        if (!activeRules || !activeCatalog) void prepare();
      });
      g.addEventListener('OMEGA_RESOURCE_INDUSTRIAL_NETWORK_READY', function () {
        if (!activeRules || !activeCatalog) void prepare();
      });
    }
  } catch (_) {}

  function install() {
    if (commandHandlersInstalled) return true;
    var mesh = g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability;
    if (!mesh || typeof mesh.registerCommandHandler !== 'function') return false;
    try {
      mesh.registerCommandHandler(COMMAND_TYPE, 'economy', checkpointHandler);
      mesh.registerCommandHandler(DEVELOPMENT_COMMAND_TYPE, 'economy', developmentHandler);
      commandHandlersInstalled = true;
      return true;
    } catch (_) { return false; }
  }
  function diagnostics() {
    return {
      version: VERSION, mode: 'AGGREGATE', prepareStatus: prepareStatus,
      calculations: stats.calculations, cacheHits: stats.cacheHits,
      factoryAssetRowsInspected: stats.factoryAssetRowsInspected,
      factoryProductionExecutions: stats.factoryProductionExecutions,
      autonomousBuildProposals: stats.autonomousBuildProposals,
      aggregateOutputAccruals:stats.aggregateOutputAccruals,
      aggregateOutputAccrualFailures:stats.aggregateOutputAccrualFailures,
      aggregateOutputRowsAccrued:stats.aggregateOutputRowsAccrued,
      industrialDevelopment: {
        decisions: developmentStats.decisions, buildsQueued: developmentStats.buildsQueued,
        buildsCompleted: developmentStats.buildsCompleted,
        factoryUnitsQueued: developmentStats.factoryUnitsQueued,
        factoryUnitsCompleted: developmentStats.factoryUnitsCompleted, blocked: developmentStats.blocked,
        checkpointFailures: developmentStats.checkpointFailures
      },
      checkpointFailures: stats.checkpointFailures, errors: stats.errors,
      lastCountryId: stats.lastCountryId, lastTurn: stats.lastTurn, lastResult: stats.lastResult,
      invalidationCountries: Object.keys(dirtyByCountry).length,
      globalDirtyRevision: globalDirtyRevision,
      playerManualFactoryPathPreserved: true
    };
  }
  var API = Object.freeze({
    VERSION: VERSION,
    MODE: 'AGGREGATE',
    init: function () { install(); return prepare(); },
    prepare: prepare,
    processCountry: processCountry,
    getSnapshot: function (countryValue) { return clone(checkpoint(canonicalCountry(countryValue))); },
    diagnostics: diagnostics,
    invalidateCountry: function (countryValue) {
      var countryId = canonicalCountry(countryValue);
      if (!/^[A-Z]{3}$/.test(countryId)) return false;
      dirtyByCountry[countryId] = (dirtyByCountry[countryId] || 0) + 1;
      return true;
    }
  });

  g.OmegaAutonomousNpcIndustryRuntime = API;
  g.Omega = g.Omega || {};
  g.Omega.AutonomousNpcIndustryRuntime = API;
  install();
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof globalThis !== 'undefined' ? globalThis : window);
