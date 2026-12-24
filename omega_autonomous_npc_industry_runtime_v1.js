/* OMEGA AUTONOMOUS NPC INDUSTRY RUNTIME v1.0.0
 * One bounded country pass called by the existing 197-country macro finalizer.
 * It reuses Resource Economy, Industrial Network, National Demand and Government
 * Investment authorities. It creates no scheduler, inventory, market or finance ledger.
 */
(function (g) {
  'use strict';

  var VERSION = '1.0.0';
  var HANDLER_ID = 'omega.autonomous-npc-industry.country-runtime';
  var COMMAND_TYPE = 'OMEGA_AUTONOMOUS_NPC_INDUSTRY_CHECKPOINT';
  var RULES_URL = './omega_autonomous_npc_industry_rules_v1.json';
  var activeRules = null;
  var rulesPromise = null;
  var rulesStatus = 'NOT_LOADED';
  var commandRegistered = false;
  var inFlight = new Map();
  var stats = {
    visits: 0, skipped: 0, deferred: 0, countriesProduced: 0,
    factoryCyclesExecuted: 0, factoryCyclesBlocked: 0,
    projectsAdvanced: 0, buildReviews: 0, buildProposals: 0,
    buildBlocked: 0, checkpointFailures: 0, errors: 0,
    lastCountryId: null, lastTurn: null, lastResult: null
  };

  var DEFAULT_RULES = Object.freeze({
    schemaVersion: VERSION,
    enabled: true,
    limits: {
      maxFactoriesPerCountryTurn: 2,
      maxFactoryAssetScanPerCountryTurn: 64,
      maxFactoryRowsForUi: 24,
      maxDemandRows: 32,
      maxRecipesToInspect: 64,
      maxHistory: 32
    },
    policy: {
      factoryReviewCooldownTurns: 90,
      factoryRetryCooldownTurns: 5,
      buildWhenTotalSupplyCoverageBelow: 0.65,
      minimumProductStockCoverageDays: 30,
      inputReadinessCoverageDays: 3,
      capexShareOfAvailableInvestmentBudget: 0.05,
      minimumGovernmentContributionUsd: 1000
    }
  });

  function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
  function finite(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      var parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }
  function nonNegative(value) {
    var parsed = finite(value);
    return parsed === null ? null : Math.max(0, parsed);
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
  function rootState() {
    return g.Omega && g.Omega.Simulation && g.Omega.Simulation.world && g.Omega.Simulation.world.state ||
      g.Game && g.Game.state || g.gameState || {};
  }
  function canonicalCountry(value) {
    var raw = id(value && typeof value === 'object'
      ? (value.iso3 || value.iso3Code || value.countryId || value.countryCode || value.code || value.id)
      : value);
    if (/^[A-Z]{3}$/.test(raw)) return raw;
    try {
      var runtime = g.OmegaCountryRuntimeData || g.Omega && g.Omega.CountryRuntimeData;
      var profile = runtime && typeof runtime.getProfile === 'function' ? runtime.getProfile(value) : null;
      var profileIso = id(profile && (profile.iso3 || profile.iso3Code));
      if (/^[A-Z]{3}$/.test(profileIso)) return profileIso;
      var bridge = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge ||
        g.Omega && g.Omega.CanonicalIdentity;
      var resolved = bridge && typeof bridge.resolveCountry === 'function' ? bridge.resolveCountry(value) : null;
      var row = resolved && resolved.raw && (resolved.raw.raw || resolved.raw) || resolved || {};
      var iso = id(row.iso3 || row.iso3Code || resolved && (resolved.iso3 || resolved.iso3Code));
      if (/^[A-Z]{3}$/.test(iso)) return iso;
    } catch (_) {}
    return raw;
  }
  function currentTurn(context) {
    var state = rootState(), value = finite(context && (context.turn ?? context.simulationTurn));
    if (value === null) value = finite(state.simulation && state.simulation.turn);
    if (value === null) value = finite(state.turn);
    if (value === null) value = finite(g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock && g.Omega.Simulation.clock.turn);
    return value === null ? 0 : Math.max(0, Math.floor(value));
  }
  function playerCountryId() {
    var state = rootState(), simulation = g.Omega && g.Omega.Simulation;
    var values = [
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
    var rows = rootState()[domain], cid = canonicalCountry(countryId);
    if (!object(rows)) return null;
    if (object(rows[cid])) return rows[cid];
    var keys = Object.keys(rows);
    for (var i = 0; i < keys.length; i++) {
      if (canonicalCountry(keys[i]) === cid && object(rows[keys[i]])) return rows[keys[i]];
    }
    return null;
  }
  function interop() {
    return g.Omega && g.Omega.MinistryInteroperability || g.OmegaMinistryInteroperability || null;
  }
  function resourceEconomy() {
    return g.Omega && g.Omega.ResourceEconomy || g.OmegaResourceEconomy || null;
  }
  function industrialNetwork() {
    return g.Omega && g.Omega.ResourceIndustrialNetwork || g.OmegaResourceIndustrialNetwork || null;
  }
  function nationalDemand() {
    return g.Omega && g.Omega.ResourceNationalDemandRuntime || g.OmegaResourceNationalDemandRuntime || null;
  }
  function governmentInvestment() {
    return g.Omega && g.Omega.GovernmentInvestmentRuntimeV1 || g.OmegaGovernmentInvestmentRuntimeV1 || null;
  }
  function emit(type, countryId, payload) {
    var mesh = interop(), cid = canonicalCountry(countryId);
    try {
      if (mesh && typeof mesh.emitEvent === 'function') {
        mesh.emitEvent(type, cid, 'autonomous-npc-industry', {
          countryId: cid, payload: clone(payload || {}), source: 'autonomous-npc-industry',
          simulationTurn: currentTurn()
        }, { turn: currentTurn(), correlationId: type + ':' + cid + ':' + currentTurn() });
        return;
      }
    } catch (_) {}
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
        g.dispatchEvent(new g.CustomEvent(type, {
          detail: { countryId: cid, payload: clone(payload || {}), simulationTurn: currentTurn() }
        }));
      }
    } catch (_) {}
  }
  function validRules(input) {
    var limits = input && input.limits || {}, policy = input && input.policy || {};
    return !!input && input.schemaVersion === VERSION && input.enabled === true &&
      finite(limits.maxFactoriesPerCountryTurn) >= 1 && finite(limits.maxFactoriesPerCountryTurn) <= 8 &&
      finite(limits.maxFactoryRowsForUi) >= 1 && finite(limits.maxFactoryRowsForUi) <= 64 &&
      finite(limits.maxDemandRows) >= 1 && finite(limits.maxDemandRows) <= 64 &&
      finite(limits.maxRecipesToInspect) >= 1 && finite(limits.maxRecipesToInspect) <= 128 &&
      finite(limits.maxHistory) >= 1 && finite(limits.maxHistory) <= 64 &&
      finite(policy.factoryReviewCooldownTurns) >= 1 &&
      finite(policy.factoryRetryCooldownTurns) >= 1 && finite(policy.factoryRetryCooldownTurns) <= 30 &&
      finite(policy.buildWhenTotalSupplyCoverageBelow) > 0 &&
      finite(policy.buildWhenTotalSupplyCoverageBelow) <= 1 &&
      finite(policy.minimumProductStockCoverageDays) >= 1 &&
      finite(policy.inputReadinessCoverageDays) >= 1 &&
      finite(policy.capexShareOfAvailableInvestmentBudget) > 0 &&
      finite(policy.capexShareOfAvailableInvestmentBudget) <= 0.10 &&
      finite(policy.minimumGovernmentContributionUsd) >= 1;
  }
  function prepare() {
    if (activeRules) return Promise.resolve({ status: 'READY', rules: activeRules });
    if (rulesPromise) return rulesPromise;
    var injected = g.__OMEGA_NPC_INDUSTRY_RULES;
    if (injected && validRules(injected)) {
      activeRules = clone(injected);
      rulesStatus = 'READY';
      return Promise.resolve({ status: 'READY', rules: activeRules, source: 'INJECTED_RULES' });
    }
    if (typeof g.fetch !== 'function') {
      rulesStatus = 'UNAVAILABLE';
      return Promise.resolve({ status: 'UNAVAILABLE', reason: 'NPC_INDUSTRY_RULES_FETCH_UNAVAILABLE' });
    }
    rulesStatus = 'LOADING';
    rulesPromise = g.fetch(RULES_URL, { cache: 'force-cache' })
      .then(function (response) {
        if (!response || !response.ok) throw new Error('NPC_INDUSTRY_RULES_NOT_AVAILABLE');
        return response.json();
      }).then(function (data) {
        if (!validRules(data)) throw new Error('NPC_INDUSTRY_RULES_INVALID');
        activeRules = clone(data);
        rulesStatus = 'READY';
        return { status: 'READY', rules: activeRules };
      }).catch(function (error) {
        rulesStatus = 'UNAVAILABLE';
        rulesPromise = null;
        return { status: 'UNAVAILABLE', reason: String(error && error.message || error) };
      });
    return rulesPromise;
  }
  function checkpoint(countryId) {
    var economy = countryBucket('economy', countryId) || {};
    var saved = economy.npcIndustryRuntimeV1;
    if (!object(saved) || saved.schemaVersion !== VERSION || canonicalCountry(saved.countryId) !== canonicalCountry(countryId)) {
      return {
        schemaVersion: VERSION, countryId: canonicalCountry(countryId),
        revision: 0, lastProcessedTurn: null, lastFactoryReviewTurn: null,
        factoryCursor: 0, factoryRows: [], lastProduction: null,
        lastFactoryDecision: null, history: [], updatedTurn: null
      };
    }
    var result = clone(saved);
    if (!Array.isArray(result.factoryRows)) result.factoryRows = [];
    if (!Array.isArray(result.history)) result.history = [];
    return result;
  }
  function checkpointHandler(command, context) {
    var payload = command && command.payload || {};
    var cid = canonicalCountry(context && context.countryId || payload.countryId);
    var next = payload.checkpoint;
    if (!/^[A-Z]{3}$/.test(cid) || !object(next) || canonicalCountry(next.countryId) !== cid ||
        next.schemaVersion !== VERSION || finite(next.lastProcessedTurn) === null) {
      return { accepted: false, reason: 'NPC_INDUSTRY_CHECKPOINT_COUNTRY_OR_PAYLOAD_INVALID' };
    }
    var current = context.stateTransaction.get('economy.npcIndustryRuntimeV1');
    if (object(current) && finite(current.lastProcessedTurn) !== null &&
        current.lastProcessedTurn >= next.lastProcessedTurn) {
      return { accepted: true, duplicate: true, noStateChangeAccepted: true };
    }
    context.stateTransaction.set('economy.npcIndustryRuntimeV1', clone(next));
    return { accepted: true, countryId: cid, lastProcessedTurn: next.lastProcessedTurn,
      revision: next.revision, stateMutationAuthority: 'OMEGA_MINISTRY_STATE_TRANSACTION' };
  }
  function persist(countryId, next, turn) {
    var mesh = interop();
    if (!mesh || typeof mesh.dispatchCommand !== 'function') {
      stats.checkpointFailures++;
      return { accepted: false, reason: 'MINISTRY_INTEROPERABILITY_UNAVAILABLE' };
    }
    next.countryId = canonicalCountry(countryId);
    next.lastProcessedTurn = turn;
    next.updatedTurn = turn;
    next.revision = (finite(next.revision) || 0) + 1;
    var result;
    try {
      result = mesh.dispatchCommand('economy', COMMAND_TYPE, countryId, { checkpoint: clone(next) }, {
        turn: turn, commandType: COMMAND_TYPE,
        commandId: COMMAND_TYPE + ':' + next.countryId + ':' + turn,
        correlationId: COMMAND_TYPE + ':' + next.countryId + ':' + turn
      });
    } catch (error) {
      stats.checkpointFailures++;
      return { accepted: false, reason: String(error && error.message || error) };
    }
    var body = result && result.status === 'APPLIED' && result.result ? result.result : result;
    if (!body || body.accepted !== true) {
      stats.checkpointFailures++;
      return { accepted: false, reason: body && body.reason || result && result.status || 'NPC_INDUSTRY_CHECKPOINT_REJECTED',
        detail: clone(body || result || null) };
    }
    return { accepted: true, revision: next.revision, lastProcessedTurn: turn };
  }
  function mapValue(map, resourceId) {
    if (!object(map)) return null;
    if (Object.prototype.hasOwnProperty.call(map, resourceId)) return finite(map[resourceId]);
    var wanted = token(resourceId), keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) if (token(keys[i]) === wanted) return finite(map[keys[i]]);
    return null;
  }
  function activeFactory(asset) {
    if (!object(asset) || asset.productionEnabled === false) return false;
    var status = id(asset.status || asset.productionStatus || 'OPERATIONAL');
    if (['UNDER_CONSTRUCTION','TECHNOLOGY_LOCKED','BLOCKED','DECOMMISSIONED','DESTROYED','STOPPED','CANCELLED'].indexOf(status) >= 0) return false;
    var capacity = finite(asset.capacityPerDay ?? asset.capacity ?? asset.productionCapacity ?? asset.throughput);
    var inputs = asset.inputCoefficients || asset.inputs || {};
    var outputs = asset.outputProfile || asset.outputs || {};
    return capacity !== null && capacity > 0 && object(inputs) && Object.keys(inputs).length > 0 &&
      object(outputs) && Object.keys(outputs).length > 0;
  }
  function emptyFactoryAssetAudit(assetCount, cursor) {
    return {
      assetCount: assetCount,
      lastCursor: cursor,
      coveredSpan: 0,
      outputRates: {},
      factorySignatures: {}
    };
  }
  function addFactoryAuditRows(countryId, audit, rows) {
    rows.forEach(function (row) {
      var asset = row && row.asset;
      if (!activeFactory(asset)) return;
      var factoryType = id(asset.factoryType || asset.type);
      var recipeId = String(asset.recipeId || '').trim();
      var signature = factoryType + '|' + recipeId;
      audit.factorySignatures[signature] = (finite(audit.factorySignatures[signature]) || 0) + 1;
      var outputMap = asset.outputProfile || asset.outputs || asset.recipe && asset.recipe.outputs || {};
      Object.keys(outputMap).forEach(function (resourceId) {
        var key = token(resourceId);
        var rate = outputRateForAsset(countryId, asset, key);
        if (rate > 0) audit.outputRates[key] = Number(((finite(audit.outputRates[key]) || 0) + rate).toFixed(8));
      });
    });
    return audit;
  }
  function createFactoryAssetWindow(countryId, saved) {
    var economy = countryBucket('economy', countryId) || {};
    var assets = Array.isArray(economy.productionAssets) ? economy.productionAssets : [];
    var scanLimit = Math.max(1, Math.floor(finite(activeRules.limits.maxFactoryAssetScanPerCountryTurn) || 64));
    var cursor = assets.length
      ? Math.max(0, Math.floor(finite(saved.factoryCursor) || 0)) % assets.length
      : 0;
    var inspectedCount = Math.min(assets.length, scanLimit);
    var rows = [];
    for (var i = 0; i < inspectedCount; i++) {
      var position = (cursor + i) % assets.length;
      rows.push({ asset: assets[position], position: position });
    }

    // Keep only compact aggregate evidence, not a second copy of every factory.
    // The rolling window advances with the production cursor and accumulates the
    // newly exposed tail rows until every asset has been inspected at least once.
    var prior = object(saved.factoryAssetAudit) &&
      Number(saved.factoryAssetAudit.assetCount) === assets.length
      ? clone(saved.factoryAssetAudit) : null;
    var completed = prior && object(prior.completed) &&
      Number(prior.completed.assetCount) === assets.length ? prior.completed : null;
    var pending = prior && object(prior.pending) &&
      Number(prior.pending.assetCount) === assets.length ? prior.pending : null;

    function startAudit() {
      var audit = emptyFactoryAssetAudit(assets.length, cursor);
      addFactoryAuditRows(countryId, audit, rows);
      audit.coveredSpan = inspectedCount;
      audit.lastCursor = cursor;
      return audit;
    }

    if (!pending || pending.coveredSpan >= assets.length) {
      pending = startAudit();
    } else if (assets.length > 0) {
      var previousCursor = Math.max(0, Math.floor(finite(pending.lastCursor) || 0)) % assets.length;
      var delta = (cursor - previousCursor + assets.length) % assets.length;
      if (delta > 0 && delta <= inspectedCount && pending.coveredSpan >= delta) {
        var remaining = Math.max(0, assets.length - pending.coveredSpan);
        var overlap = Math.max(0, inspectedCount - delta);
        var newCount = Math.min(delta, remaining, Math.max(0, inspectedCount - overlap));
        if (newCount > 0) {
          addFactoryAuditRows(countryId, pending, rows.slice(overlap, overlap + newCount));
          pending.coveredSpan += newCount;
        }
        pending.lastCursor = cursor;
      } else if (delta > 0) {
        // A cursor jump or changed list layout invalidates incomplete coverage.
        pending = startAudit();
      }
    }

    if (pending.coveredSpan >= assets.length) {
      completed = clone(pending);
      pending = startAudit();
    }
    saved.factoryAssetAudit = { assetCount: assets.length, pending: pending, completed: completed };
    return {
      rows: rows,
      assetCount: assets.length,
      inspectedCount: inspectedCount,
      scanLimit: scanLimit,
      cursor: cursor,
      auditCoveredRows: completed ? completed.coveredSpan : pending.coveredSpan,
      auditPendingRows: pending.coveredSpan,
      audit: completed,
      complete: !!completed && Number(completed.assetCount) === assets.length
    };
  }
  function selectFactories(countryId, saved, assetWindow) {
    var economy = countryBucket('economy', countryId) || {};
    var assets = Array.isArray(economy.productionAssets) ? economy.productionAssets : [];
    if (!assets.length) return { ids: [], indices: [], nextCursor: 0, scannedCount: 0,
      assetRowsInspected: 0, scanLimit: assetWindow && assetWindow.scanLimit || 64 };
    var maximum = Math.max(1, Math.floor(finite(activeRules.limits.maxFactoriesPerCountryTurn) || 2));
    var windowRows = Array.isArray(assetWindow && assetWindow.rows) ? assetWindow.rows : [];
    var ids = [], indices = [], scanned = 0;
    while (scanned < windowRows.length && ids.length < maximum) {
      var row = windowRows[scanned];
      var asset = row && row.asset;
      var position = row && row.position;
      scanned++;
      if (!activeFactory(asset)) continue;
      var factoryId = String(asset.id || asset.assetId || asset.projectId || '').trim();
      if (factoryId) { ids.push(factoryId); indices.push(position); }
    }
    var cursor = assetWindow && Number.isFinite(assetWindow.cursor) ? assetWindow.cursor : 0;
    return {
      ids: ids,
      indices: indices,
      nextCursor: assets.length ? (cursor + Math.max(1, scanned)) % assets.length : 0,
      scannedCount: scanned,
      assetRowsInspected: assetWindow && assetWindow.inspectedCount || 0,
      scanLimit: assetWindow && assetWindow.scanLimit || 64
    };
  }
  function activeContractDailyCoverage(countryId, resourceId) {
    var trade = countryBucket('trade', countryId) || {};
    var contracts = Array.isArray(trade.bilateralContracts) ? trade.bilateralContracts : [];
    var total = 0;
    contracts.forEach(function (row) {
      if (!row || id(row.role) !== 'BUYER' || token(row.resourceId) !== token(resourceId) ||
          ['ACTIVE','AT_RISK','RATIFICATION_PENDING'].indexOf(id(row.status)) < 0) return;
      var quantity = nonNegative(row.quantityPerDelivery), days = nonNegative(row.intervalDays);
      if (quantity === null || days === null || days <= 0) return;
      total += quantity / days;
    });
    return total;
  }
  function outputRateForAsset(countryId, asset, resourceId) {
    var outputMap = asset.outputProfile || asset.outputs || asset.recipe && asset.recipe.outputs || {};
    var coefficient = mapValue(outputMap, resourceId);
    if (coefficient === null) {
      var network = industrialNetwork();
      if (network && typeof network.factoryProductionRequirements === 'function') {
        try {
          var requirement = network.factoryProductionRequirements(asset.factoryType || asset.type, asset.recipeId || null);
          coefficient = requirement && requirement.status === 'READY'
            ? mapValue(requirement.outputsPerProductionUnit, resourceId) : null;
        } catch (_) { coefficient = null; }
      }
    }
    var capacity = finite(asset.capacityPerDay ?? asset.capacity ?? asset.productionCapacity ?? asset.throughput);
    var cycle = Math.max(1, finite(asset.cycleDays) || 1);
    return coefficient === null || capacity === null || capacity <= 0 ? 0 : capacity * coefficient / cycle;
  }
  function existingOutputRate(countryId, resourceId, audit) {
    var rates = object(audit && audit.outputRates) ? audit.outputRates : {};
    return Math.max(0, finite(mapValue(rates, resourceId)) || 0);
  }
  function inputSupplyEvidence(countryId, resource, demandMap, trade, requirements) {
    var rows = [], inputs = requirements.inputsPerProductionUnit || {}, capacity = finite(requirements.ratedCapacityPerDay) || 0;
    var cycle = Math.max(1, finite(requirements.processing && requirements.processing.cycleDays) || 1);
    var days = Math.max(1, finite(activeRules.policy.inputReadinessCoverageDays) || 3);
    Object.keys(inputs).forEach(function (rawId) {
      var resourceId = token(rawId), coefficient = finite(inputs[rawId]);
      if (!resourceId || coefficient === null || coefficient <= 0) return;
      var dailyNeed = capacity * coefficient / cycle;
      var inventory = mapValue(resource.inventory, resourceId);
      var row = mapValue(demandMap, resourceId);
      var profile = null;
      if (object(demandMap)) {
        var keys = Object.keys(demandMap);
        for (var i = 0; i < keys.length; i++) if (token(keys[i]) === resourceId) { profile = demandMap[keys[i]]; break; }
      }
      var production = nonNegative(profile && profile.productionPerDay);
      if (production === null) production = nonNegative(mapValue(resource.production || resource.dailyProduction, resourceId));
      var existingDemand = nonNegative(profile && profile.demandPerDay) || 0;
      var imports = activeContractDailyCoverage(countryId, resourceId);
      var stock = inventory === null ? 0 : Math.max(0, inventory);
      var known = stock > 1e-9 || production !== null || imports > 1e-9;
      var sustainableDaily = Math.max(0, (production || 0) - existingDemand + imports);
      var cover = stock + sustainableDaily * days;
      rows.push({
        resourceId: resourceId, dailyNeed: Number(dailyNeed.toFixed(6)),
        stock: Number(stock.toFixed(6)), domesticProductionPerDay: production,
        existingDemandPerDay: Number(existingDemand.toFixed(6)),
        activeImportCoveragePerDay: Number(imports.toFixed(6)),
        readinessQuantity: Number(cover.toFixed(6)),
        requiredReadinessQuantity: Number((dailyNeed * days).toFixed(6)),
        status: !known ? 'UNKNOWN' : (cover + 1e-6 >= dailyNeed * days ? 'READY' : 'SHORTAGE')
      });
    });
    return rows;
  }
  function finalDemandRows(countryId, resource, demandMap) {
    var byId = Object.create(null), result = [];
    if (object(demandMap)) {
      Object.keys(demandMap).forEach(function (key) {
        var row = demandMap[key];
        if (!object(row)) return;
        var resourceId = String(row.resourceId || key).trim();
        if (!resourceId) return;
        byId[token(resourceId)] = {
          resourceId: resourceId,
          demandPerDay: nonNegative(row.demandPerDay),
          stock: nonNegative(row.spendableStockAfter ?? row.availableStock) ?? mapValue(resource.inventory, resourceId) ?? 0,
          priority: finite(row.priority) ?? 5,
          source: 'NATIONAL_DEMAND_RUNTIME'
        };
      });
    }
    var demandApi = nationalDemand();
    if (demandApi && typeof demandApi.evaluateFinalProductDemand === 'function') {
      try {
        var final = demandApi.evaluateFinalProductDemand(countryId);
        (Array.isArray(final && final.items) ? final.items : []).forEach(function (row) {
          var resourceId = String(row && row.resourceId || '').trim();
          if (!resourceId) return;
          var key = token(resourceId);
          var existing = byId[key] || { resourceId: resourceId, demandPerDay: 0, stock: 0, priority: 5 };
          existing.demandPerDay = Math.max(nonNegative(existing.demandPerDay) || 0, nonNegative(row.demandPerDay) || 0);
          existing.stock = Math.max(nonNegative(existing.stock) || 0, nonNegative(row.availableStock) || 0);
          existing.priority = Math.max(finite(existing.priority) || 0, finite(row.priority) || 0);
          existing.source = existing.source === 'NATIONAL_DEMAND_RUNTIME' ? 'NATIONAL_AND_FINAL_PRODUCT_DEMAND' : 'FINAL_PRODUCT_DEMAND';
          byId[key] = existing;
        });
      } catch (_) {}
    }
    Object.keys(byId).forEach(function (key) { result.push(byId[key]); });
    result.sort(function (a, b) {
      var da = nonNegative(a.demandPerDay) || 0, db = nonNegative(b.demandPerDay) || 0;
      var ca = da > 0 ? (nonNegative(a.stock) || 0) / da : Number.POSITIVE_INFINITY;
      var cb = db > 0 ? (nonNegative(b.stock) || 0) / db : Number.POSITIVE_INFINITY;
      return ca - cb || (b.priority || 0) - (a.priority || 0) || token(a.resourceId).localeCompare(token(b.resourceId));
    });
    return result.slice(0, Math.max(1, Math.floor(finite(activeRules.limits.maxDemandRows) || 32)));
  }
  function chooseFactoryBuild(countryId, assetWindow) {
    var resource = countryBucket('resource', countryId) || {};
    var trade = countryBucket('trade', countryId) || {};
    var audit = assetWindow && assetWindow.audit;
    if (!assetWindow || assetWindow.complete !== true || !object(audit) ||
        Number(audit.assetCount) !== Number(assetWindow.assetCount)) {
      return {
        status: 'WAITING',
        reason: 'FACTORY_ASSET_AUDIT_INCOMPLETE',
        assetRowsInspected: assetWindow && assetWindow.inspectedCount || 0,
        assetRowsAvailable: assetWindow && assetWindow.assetCount !== undefined ? assetWindow.assetCount : null,
        assetAuditCoveredRows: assetWindow && assetWindow.auditCoveredRows || 0,
        assetScanLimit: assetWindow && assetWindow.scanLimit || null
      };
    }
    var network = industrialNetwork();
    var catalog = g.OmegaResourceIndustrialCatalogData || g.Omega && g.Omega.ResourceIndustrialCatalogData;
    if (!catalog || !object(catalog.factoryProfiles) || !object(catalog.downstreamFactoryRecipes) ||
        !network || typeof network.factoryProductionRequirements !== 'function' ||
        typeof network.factoryConstructionMaterialQuote !== 'function') {
      return { status: 'WAITING', reason: 'FACTORY_CATALOG_OR_INDUSTRIAL_NETWORK_UNAVAILABLE' };
    }
    var demandMap = resource.demandRuntime && resource.demandRuntime.byResource || {};
    var demandRows = finalDemandRows(countryId, resource, demandMap);
    if (!demandRows.length) return { status: 'WAITING', reason: 'NO_EVIDENCE_BACKED_PRODUCT_DEMAND' };
    var projects = Array.isArray(resource.industrialNetwork && resource.industrialNetwork.projects)
      ? resource.industrialNetwork.projects : [];
    var recipes = [], recipeLimit = Math.max(1, Math.floor(finite(activeRules.limits.maxRecipesToInspect) || 64));
    // Stop enumeration at the configured budget instead of allocating a full
    // Object.entries() array for a large industrial recipe catalog.
    for (var recipeKey in catalog.downstreamFactoryRecipes) {
      if (!Object.prototype.hasOwnProperty.call(catalog.downstreamFactoryRecipes, recipeKey)) continue;
      recipes.push([recipeKey, catalog.downstreamFactoryRecipes[recipeKey]]);
      if (recipes.length >= recipeLimit) break;
    }
    var candidates = [];
    for (var d = 0; d < demandRows.length; d++) {
      var demand = demandRows[d], resourceId = token(demand.resourceId);
      var demandPerDay = nonNegative(demand.demandPerDay);
      if (!resourceId || demandPerDay === null || demandPerDay <= 0) continue;
      var stock = nonNegative(demand.stock) || 0;
      var stockDays = stock / demandPerDay;
      if (stockDays >= (finite(activeRules.policy.minimumProductStockCoverageDays) || 30)) continue;
      var localDaily = existingOutputRate(countryId, resourceId, audit);
      var importDaily = activeContractDailyCoverage(countryId, resourceId);
      var supplyCoverage = (localDaily + importDaily) / demandPerDay;
      if (supplyCoverage >= (finite(activeRules.policy.buildWhenTotalSupplyCoverageBelow) || 0.65)) continue;
      for (var r = 0; r < recipes.length; r++) {
        var recipeId = String(recipes[r][0]), recipe = recipes[r][1] || {};
        var outputMap = recipe.outputs || {};
        if (mapValue(outputMap, resourceId) === null) continue;
        var factoryType = id(recipe.factoryType), profile = catalog.factoryProfiles[factoryType];
        if (!factoryType || !object(profile)) continue;
        var allowedRecipeIds = Array.isArray(profile.recipeIds) ? profile.recipeIds : [];
        if (allowedRecipeIds.length && allowedRecipeIds.indexOf(recipeId) < 0) continue;
        var signature = factoryType + '|' + recipeId;
        var duplicateAsset = (finite(audit.factorySignatures && audit.factorySignatures[signature]) || 0) > 0;
        var duplicateProject = projects.some(function (project) {
          return id(project && project.projectType) === 'FACTORY_CONSTRUCTION' &&
            id(project.factoryType) === factoryType && String(project.recipeId || '') === recipeId &&
            id(project.status) === 'UNDER_CONSTRUCTION';
        });
        if (duplicateAsset || duplicateProject) continue;
        var requirements = network.factoryProductionRequirements(factoryType, recipeId);
        if (!requirements || requirements.status !== 'READY') continue;
        var inputEvidence = inputSupplyEvidence(countryId, resource, demandMap, trade, requirements);
        if (inputEvidence.some(function (row) { return row.status !== 'READY'; })) {
          candidates.push({
            productId: resourceId, factoryType: factoryType, recipeId: recipeId,
            demandPerDay: demandPerDay, existingLocalOutputPerDay: localDaily,
            activeImportCoveragePerDay: importDaily, supplyCoverage: supplyCoverage,
            stockDays: Number(stockDays.toFixed(3)), inputEvidence: inputEvidence,
            status: 'WAITING_FOR_INPUT_SUPPLY', reason: 'FACTORY_INPUT_SUPPLY_NOT_READY'
          });
          continue;
        }
        var bom = network.factoryConstructionMaterialQuote(countryId, profile);
        var materials = Array.isArray(bom && bom.materials) ? bom.materials : [];
        var materialReady = bom && bom.status === 'QUOTED' && materials.every(function (row) { return row.sufficient === true; });
        var candidate = {
          productId: resourceId, factoryType: factoryType, factoryName: profile.name || factoryType,
          recipeId: recipeId, recipeName: recipe.name || recipeId,
          demandPerDay: Number(demandPerDay.toFixed(6)),
          existingLocalOutputPerDay: Number(localDaily.toFixed(6)),
          activeImportCoveragePerDay: Number(importDaily.toFixed(6)),
          supplyCoverage: Number(supplyCoverage.toFixed(6)),
          stockDays: Number(stockDays.toFixed(3)),
          proposedCapacityPerDay: requirements.ratedCapacityPerDay,
          expectedOutputPerDay: Number((requirements.ratedCapacityPerDay * (finite(outputMap[resourceId]) || 0) /
            Math.max(1, finite(requirements.processing && requirements.processing.cycleDays) || 1)).toFixed(6)),
          inputEvidence: inputEvidence,
          constructionMaterials: materials,
          constructionQuoteStatus: bom && bom.status || 'UNKNOWN',
          status: materialReady ? 'READY' : 'WAITING_FOR_CONSTRUCTION_MATERIALS',
          reason: materialReady ? null : 'FACTORY_CONSTRUCTION_BOM_NOT_READY',
          authority: 'CATALOG_RECIPE_AND_LIVE_COUNTRY_INVENTORY',
          simulationOnly: true
        };
        candidates.push(candidate);
      }
    }
    candidates.sort(function (a, b) {
      return (b.demandPerDay - b.existingLocalOutputPerDay - b.activeImportCoveragePerDay) -
        (a.demandPerDay - a.existingLocalOutputPerDay - a.activeImportCoveragePerDay) ||
        a.stockDays - b.stockDays || a.factoryType.localeCompare(b.factoryType);
    });
    return candidates[0] || { status: 'WAITING', reason: 'NO_FACTORY_RECIPE_MATCHES_OBSERVED_DEMAND' };
  }
  async function considerFactoryBuild(countryId, next, turn, assetWindow) {
    var previousDecision = next.lastFactoryDecision || {};
    var previousStatus = id(previousDecision.status);
    var needsSupplyRetry = [
      'WAITING_FOR_INPUT_SUPPLY',
      'WAITING_FOR_CONSTRUCTION_MATERIALS',
      'WAITING_FOR_FINANCE',
      'WAITING_FOR_FINANCE_RUNTIME'
    ].indexOf(previousStatus) >= 0;
    var cooldown = Math.max(1, Math.floor(needsSupplyRetry
      ? (finite(activeRules.policy.factoryRetryCooldownTurns) || 5)
      : (finite(activeRules.policy.factoryReviewCooldownTurns) || 90)));
    if (next.lastFactoryReviewTurn !== null && next.lastFactoryReviewTurn !== undefined &&
        turn - Number(next.lastFactoryReviewTurn) < cooldown) return { status: 'COOLDOWN',
          retryInTurns: cooldown - (turn - Number(next.lastFactoryReviewTurn)), previousDecision: previousStatus };
    stats.buildReviews++;
    var candidate = chooseFactoryBuild(countryId, assetWindow);
    // An incomplete bounded audit is not a completed policy review. Do not impose
    // the 90-turn cooldown while the remaining asset slices are still being scanned.
    if (candidate.reason !== 'FACTORY_ASSET_AUDIT_INCOMPLETE') next.lastFactoryReviewTurn = turn;
    if (candidate.status !== 'READY') {
      next.lastFactoryDecision = clone(candidate);
      if (candidate.status !== 'WAITING' && candidate.status !== 'READY') stats.buildBlocked++;
      return candidate;
    }
    var investment = governmentInvestment();
    if (!investment || typeof investment.getBudget !== 'function' ||
        typeof investment.submitProposal !== 'function' || !investment.AUTHORITY) {
      var unavailable = Object.assign({}, candidate, { status: 'WAITING_FOR_FINANCE_RUNTIME',
        reason: 'GOVERNMENT_INVESTMENT_RUNTIME_UNAVAILABLE' });
      next.lastFactoryDecision = clone(unavailable);
      return unavailable;
    }
    var budget;
    try { budget = investment.getBudget(countryId); }
    catch (error) { budget = { status: 'UNAVAILABLE', reason: String(error && error.message || error) }; }
    var available = nonNegative(budget && budget.availableInvestmentBudgetUsd);
    var maximum = nonNegative(budget && budget.maximumPerProjectUsd);
    if (!budget || budget.status !== 'READY' || available === null || maximum === null) {
      var blockedBudget = Object.assign({}, candidate, {
        status: 'WAITING_FOR_FINANCE', reason: budget && budget.reason || 'SOVEREIGN_INVESTMENT_BUDGET_NOT_READY',
        budgetStatus: budget && budget.status || 'UNAVAILABLE'
      });
      next.lastFactoryDecision = clone(blockedBudget);
      stats.buildBlocked++;
      return blockedBudget;
    }
    var share = Math.max(0, Math.min(0.10, finite(activeRules.policy.capexShareOfAvailableInvestmentBudget) || 0));
    var contribution = Math.floor(Math.min(maximum, available * share) * 100) / 100;
    var minimum = Math.max(1, finite(activeRules.policy.minimumGovernmentContributionUsd) || 1000);
    if (!(contribution >= minimum)) {
      var insufficient = Object.assign({}, candidate, {
        status: 'WAITING_FOR_FINANCE', reason: 'AVAILABLE_INVESTMENT_BUDGET_BELOW_FACTORY_POLICY_MINIMUM',
        availableInvestmentBudgetUsd: available, maximumPerProjectUsd: maximum,
        proposedGovernmentContributionUsd: contribution
      });
      next.lastFactoryDecision = clone(insufficient);
      stats.buildBlocked++;
      return insufficient;
    }
    var requestId = 'NPC-FACTORY:' + countryId + ':' + candidate.recipeId + ':' + turn;
    var proposal;
    try {
      proposal = await investment.submitProposal({
        investorCountryId: countryId, hostCountryId: countryId,
        actorType: 'NPC', __omegaNpcDecisionAuthority: investment.AUTHORITY,
        requestId: requestId, amountUsd: contribution,
        projectType: 'FACTORY', factoryType: candidate.factoryType,
        recipeId: candidate.recipeId, capacityPerDay: candidate.proposedCapacityPerDay,
        instrument: 'DOMESTIC_PUBLIC_CAPEX', durationYears: 0,
        projectDescription: 'Evidence-backed domestic factory capacity for a recorded product-demand gap.'
      });
    } catch (error) {
      proposal = { status: 'FAILED', reason: String(error && error.message || error) };
    }
    stats.buildProposals++;
    var status = id(proposal && proposal.status);
    var accepted = !!proposal && !['BLOCKED','FAILED','REJECTED','UNAVAILABLE'].includes(status) &&
      (proposal.accepted === true || proposal.project || proposal.proposal || status === 'PROJECT_STARTED' ||
        status === 'FUNDED' || status === 'PENDING_HOST_APPROVAL');
    var decision = Object.assign({}, candidate, {
      status: accepted ? 'PROJECT_SUBMITTED' : 'BUILD_PROPOSAL_BLOCKED',
      reason: accepted ? null : proposal && proposal.reason || proposal && proposal.status || 'GOVERNMENT_FACTORY_CAPEX_PROPOSAL_NOT_ACCEPTED',
      requestId: requestId,
      governmentContributionUsd: contribution,
      contributionPolicy: 'SIMULATED_SHARE_OF_AVAILABLE_INVESTMENT_BUDGET',
      budgetStatus: budget.status,
      investmentStatus: proposal && proposal.status || 'UNKNOWN',
      investmentId: proposal && (proposal.investmentId || proposal.transferId) || null,
      projectId: proposal && (proposal.projectId || proposal.proposal && proposal.proposal.projectId) || null
    });
    next.lastFactoryDecision = clone(decision);
    if (!accepted) stats.buildBlocked++;
    return decision;
  }
  function buildFactoryRows(countryId, productionResult, assetWindow) {
    var resource = countryBucket('resource', countryId) || {};
    var inspectedRows = Array.isArray(assetWindow && assetWindow.rows) ? assetWindow.rows : [];
    var assets = inspectedRows.map(function (row) { return row && row.asset; }).filter(Boolean);
    var inventory = object(resource.inventory) ? resource.inventory : {};
    var executedById = Object.create(null), blockedById = Object.create(null);
    (Array.isArray(productionResult && productionResult.executed) ? productionResult.executed : []).forEach(function (row) {
      executedById[String(row.facilityId || '')] = row;
    });
    (Array.isArray(productionResult && productionResult.blocked) ? productionResult.blocked : []).forEach(function (row) {
      blockedById[String(row.facilityId || '')] = row;
    });
    var rows = [];
    for (var i = 0; i < assets.length && rows.length < activeRules.limits.maxFactoryRowsForUi; i++) {
      var asset = assets[i], factoryId = String(asset && (asset.id || asset.assetId || asset.projectId) || '');
      if (!factoryId || !activeFactory(asset)) continue;
      var inputs = asset.inputCoefficients || asset.inputs || {};
      var inputRows = Object.keys(inputs).map(function (resourceId) {
        var required = Math.max(0, (finite(asset.capacityPerDay ?? asset.capacity ?? asset.productionCapacity ?? asset.throughput) || 0) *
          (finite(inputs[resourceId]) || 0) / Math.max(1, finite(asset.cycleDays) || 1));
        var available = Math.max(0, mapValue(inventory, resourceId) || 0);
        return { resourceId: token(resourceId), requiredPerDay: Number(required.toFixed(6)),
          available: Number(available.toFixed(6)), shortagePerDay: Number(Math.max(0, required - available).toFixed(6)) };
      });
      var outputs = Object.keys(asset.outputProfile || asset.outputs || {}).map(function (resourceId) {
        return { resourceId: token(resourceId), available: Math.max(0, mapValue(inventory, resourceId) || 0),
          outputPerDay: Number(outputRateForAsset(countryId, asset, resourceId).toFixed(6)) };
      });
      var executed = executedById[factoryId], blocked = blockedById[factoryId];
      rows.push({
        factoryId: factoryId, name: String(asset.name || asset.factoryName || asset.factoryType || 'Factory'),
        factoryType: String(asset.factoryType || asset.type || 'UNKNOWN'),
        recipeId: asset.recipeId || null, status: String(asset.status || 'OPERATIONAL'),
        productionStatus: executed ? 'PRODUCED' : (blocked ? 'WAITING_FOR_INPUTS_OR_RULES' : String(asset.productionHealth && asset.productionHealth.status || 'READY')),
        lastProductionTurn: finite(asset.lastProductionTurn), inputs: inputRows, outputs: outputs,
        ownerCompanyId: asset.ownerCompanyId || asset.ownerId || null,
        constructionProjectId: asset.constructionProjectId || null
      });
    }
    return rows;
  }
  async function processCountry(countryValue, context) {
    var cid = canonicalCountry(countryValue), turn = currentTurn(context);
    if (!/^[A-Z]{3}$/.test(cid)) return { status: 'SKIPPED', reason: 'NPC_INDUSTRY_COUNTRY_ID_INVALID' };
    var player = playerCountryId();
    if (!player) {
      stats.deferred++;
      return { status: 'DEFERRED', countryId: cid, turn: turn, reason: 'PLAYER_COUNTRY_ID_UNAVAILABLE' };
    }
    if (cid === player) {
      stats.skipped++;
      return { status: 'SKIPPED', countryId: cid, turn: turn, reason: 'PLAYER_COUNTRY_AUTOMATION_DISABLED' };
    }
    if (!activeRules) {
      stats.deferred++;
      if (rulesStatus === 'NOT_LOADED') prepare();
      return { status: 'DEFERRED', countryId: cid, turn: turn, reason: 'NPC_INDUSTRY_RULES_NOT_READY', rulesStatus: rulesStatus };
    }
    if (inFlight.has(cid)) return inFlight.get(cid);
    var saved = checkpoint(cid);
    if (finite(saved.lastProcessedTurn) !== null && finite(saved.lastProcessedTurn) >= turn) {
      return { status: 'ALREADY_PROCESSED', countryId: cid, turn: turn, lastDecision: clone(saved.lastFactoryDecision) };
    }
    var task = (async function () {
      stats.visits++;
      stats.lastCountryId = cid;
      stats.lastTurn = turn;
      var next = clone(saved);
      var network = industrialNetwork(), economyApi = resourceEconomy();
      var projectProgress = { status: 'UNAVAILABLE', completed: [] };
      if (network && typeof network.advanceProjects === 'function') {
        try {
          projectProgress = network.advanceProjects(cid);
          stats.projectsAdvanced += Array.isArray(projectProgress && projectProgress.completed) ? projectProgress.completed.length : 0;
        } catch (error) {
          projectProgress = { status: 'FAILED', reason: String(error && error.message || error) };
        }
      }
      var assetWindow = createFactoryAssetWindow(cid, next);
      var selected = selectFactories(cid, next, assetWindow);
      next.factoryCursor = selected.nextCursor;
      var productionResult = { assets: [], records: [], executed: [], blocked: [] };
      var pipelineResult = { status: 'UNAVAILABLE', reason: 'RESOURCE_ECONOMY_PROCESS_COUNTRY_API_UNAVAILABLE' };
      if (selected.ids.length && economyApi && typeof economyApi.processCountryWithOptions === 'function') {
        try {
          pipelineResult = await Promise.resolve(economyApi.processCountryWithOptions(cid, {
            factoryIds: selected.ids,
            factoryIndices: selected.indices,
            maxFactories: selected.ids.length,
            respectCycleDays: true
          }));
          var runtime = countryBucket('economy', cid) || {};
          var productionLedger = runtime.industrialRuntime && runtime.industrialRuntime.productionLedger;
          var rows = Array.isArray(productionLedger) ? productionLedger.filter(function (row) {
            return Number(row.turn) === turn && selected.ids.indexOf(String(row.facilityId || '')) >= 0;
          }) : [];
          productionResult.executed = rows;
          var blockedRows = runtime.industrialRuntime && runtime.industrialRuntime.blockedFacilities;
          productionResult.blocked = Array.isArray(blockedRows) ? blockedRows.filter(function (row) {
            return selected.ids.indexOf(String(row.facilityId || '')) >= 0;
          }) : [];
          productionResult.assets = selected.ids.slice();
          stats.factoryCyclesExecuted += productionResult.executed.length;
          stats.factoryCyclesBlocked += productionResult.blocked.length;
        } catch (error) {
          pipelineResult = { status: 'FAILED', reason: String(error && error.message || error) };
          stats.errors++;
        }
      }
      if (!selected.ids.length) pipelineResult = {
        status: 'SKIPPED', reason: 'NO_ELIGIBLE_FACTORY_IN_THIS_BOUNDED_SLICE'
      };
      var buildDecision = { status: 'NOT_REVIEWED', reason: 'FACTORY_BUILD_REVIEW_COOLDOWN' };
      try { buildDecision = await considerFactoryBuild(cid, next, turn, assetWindow); }
      catch (error) {
        buildDecision = { status: 'FAILED', reason: String(error && error.message || error) };
        stats.errors++;
      }
      next.factoryRows = buildFactoryRows(cid, productionResult, assetWindow);
      next.lastProduction = {
        status: pipelineResult && pipelineResult.status ||
          (pipelineResult && pipelineResult.factoriesBlocked > 0 ? 'DEGRADED' :
            (productionResult.executed.length ? 'COMPLETED' : 'NO_PRODUCTION')),
        turn: turn,
        factoriesVisited: selected.ids.length,
        factoriesExecuted: productionResult.executed.length,
        factoriesBlocked: productionResult.blocked.length,
        assetRowsInspected: assetWindow.inspectedCount,
        assetRowsAvailable: assetWindow.assetCount,
        assetScanComplete: assetWindow.complete,
        assetAuditCoveredRows: assetWindow.auditCoveredRows || 0,
        assetAuditPendingRows: assetWindow.auditPendingRows || 0,
        factoryIds: selected.ids.slice(),
        completedOutputRows: productionResult.executed.map(function (row) {
          return { factoryId: row.facilityId, outputs: clone(row.outputQuantities || {}), transactionId: row.transactionId || null };
        }).slice(0, activeRules.limits.maxFactoriesPerCountryTurn)
      };
      next.history.push({
        turn: turn, status: 'PROCESSED',
        projectsCompleted: Array.isArray(projectProgress && projectProgress.completed) ? projectProgress.completed.length : 0,
        factoriesVisited: selected.ids.length, factoriesExecuted: productionResult.executed.length,
        factoriesBlocked: productionResult.blocked.length,
        buildDecision: clone(buildDecision)
      });
      if (next.history.length > activeRules.limits.maxHistory)
        next.history.splice(0, next.history.length - activeRules.limits.maxHistory);
      var persisted = persist(cid, next, turn);
      if (!persisted.accepted) {
        stats.lastResult = 'CHECKPOINT_FAILED';
        return { status: 'FAILED', countryId: cid, turn: turn, reason: 'NPC_INDUSTRY_CHECKPOINT_PERSISTENCE_FAILED', detail: persisted };
      }
      if (buildDecision.status === 'PROJECT_SUBMITTED') stats.countriesProduced++;
      var result = {
        status: 'COMPLETED', countryId: cid, turn: turn,
        projectsCompleted: next.history[next.history.length - 1].projectsCompleted,
        factoriesVisited: selected.ids.length, factoriesExecuted: productionResult.executed.length,
        factoriesBlocked: productionResult.blocked.length,
        projectProgress: clone(projectProgress),
        production: clone(next.lastProduction),
        factoryDecision: clone(buildDecision),
        checkpoint: persisted
      };
      emit('OMEGA_NPC_INDUSTRY_DECISION_UPDATED', cid, result);
      stats.lastResult = 'COMPLETED';
      return result;
    })().catch(function (error) {
      stats.errors++;
      stats.lastResult = 'FAILED';
      return { status: 'FAILED', countryId: cid, turn: turn, reason: String(error && error.message || error) };
    }).finally(function () {
      if (inFlight.get(cid) === task) inFlight.delete(cid);
    });
    inFlight.set(cid, task);
    return task;
  }
  function diagnostics() {
    return {
      version: VERSION, rulesStatus: rulesStatus, rulesEnabled: !!activeRules,
      checkpointCommandRegistered: commandRegistered,
      playerCountryAutomation: false, schedulerHandlerRegistered: false,
      usesExistingNpcMacroFinalizer: true, usesExistingResourceEconomy: true,
      usesExistingIndustrialNetwork: true, usesExistingGovernmentInvestment: true,
      createsIndependentScheduler: false, createsIndependentInventory: false,
      factoryProductionBudgetPerCountryTurn: activeRules ? activeRules.limits.maxFactoriesPerCountryTurn : null,
      factoryBuildReviewCooldownTurns: activeRules ? activeRules.policy.factoryReviewCooldownTurns : null,
      inFlightCountryCount: inFlight.size, stats: clone(stats)
    };
  }
  function install() {
    var mesh = interop();
    if (!commandRegistered && mesh && typeof mesh.registerCommandHandler === 'function' &&
        typeof mesh.dispatchCommand === 'function') {
      try {
        if (typeof mesh.registerAction === 'function') mesh.registerAction(COMMAND_TYPE, {
          actionId: COMMAND_TYPE, stateOwnerMinistry: 'economy', authority: 'OMEGA_AUTONOMOUS_NPC_INDUSTRY_V1'
        });
      } catch (_) {}
      try {
        mesh.registerCommandHandler(COMMAND_TYPE, 'economy', checkpointHandler);
        commandRegistered = true;
      } catch (error) { stats.errors++; }
    }
    return diagnostics();
  }
  function init() {
    prepare();
    install();
    if (!g.__omegaAutonomousNpcIndustryHook && typeof g.addEventListener === 'function') {
      g.__omegaAutonomousNpcIndustryHook = true;
      g.addEventListener('OMEGA_READY', function () { prepare(); install(); });
      g.addEventListener('OMEGA_GAME_SESSION_STARTED', function () { prepare(); install(); });
    }
    return diagnostics();
  }
  var API = Object.freeze({
    VERSION: VERSION, HANDLER_ID: HANDLER_ID, COMMAND_TYPE: COMMAND_TYPE,
    init: init, prepare: prepare, processCountry: processCountry,
    getDecisionState: function (countryId) { return checkpoint(canonicalCountry(countryId)); },
    diagnostics: diagnostics
  });
  g.Omega = g.Omega || {};
  g.Omega.AutonomousNpcIndustryRuntime = API;
  g.OmegaAutonomousNpcIndustryRuntime = API;
  try { init(); } catch (error) { stats.errors++; g.OmegaAutonomousNpcIndustryRuntimeError = String(error && error.message || error); }
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
