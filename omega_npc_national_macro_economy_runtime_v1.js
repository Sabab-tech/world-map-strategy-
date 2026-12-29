/* OMEGA NPC NATIONAL MACRO-ECONOMY RUNTIME v1.2.0
 * Evidence-calibrated NPC progression. All country writes remain inside the existing
 * Finance-owned country checkpoint; no parallel national accounts or per-frame work.
 */
(function (g) {
  'use strict';

  const VERSION = '1.2.0';
  const HANDLER_ID = 'omega.npc-national-macro-economy.v1';
  const RULES_URL = 'npc_national_macro_economy_rules_v1.json';
  const INPUTS_URL = 'npc_national_macro_economy_inputs_v1.json';
  const WORLD_PROFILES_URL = 'omega_world_macro_country_profiles_v1.json';
  const WORLD_FINALIZER_ID = 'omega.world-macro-economy.v1';
  const WORLD_STATE_KEY = 'worldMacroEconomyV1';
  const countryRecordIndexCache = new WeakMap();
  const runtime = {
    initialized: false,
    initPromise: null,
    ready: false,
    error: null,
    rules: null,
    manifest: null,
    profileMetadata: null,
    baselineInputsByIso3: new Map(),
    baselineInputMetadata: null,
    profilesByIso3: new Map(),
    coreCountryIds: new Set(),
    worldProfilesByIso3: new Map(),
    worldProfileMetricsByIso3: new Map(),
    worldProfileMetricCalculations: 0,
    worldProfileMetadata: null,
    countryRecordIndexBuilds: 0,
    countryRecordIndexHits: 0,
    worldPassLastPerformance: null,
    unregisterCountryHandler: null,
    unregisterWorldFinalizer: null,
    commandHandlerRegistered: false,
    worldPassProcessedCountries: 0,
    worldPassFailedCountries: 0,
    worldPassLastTurn: null,
    worldPassLastResult: null,
    processedCountries: 0,
    skippedCountries: 0,
    deferredCountries: 0,
    failedCountries: 0,
    lastProcessedTurn: null,
    macroProgressedCountries: 0,
    lastProgressionTurn: null,
    lastProgressionStatus: null
  };

  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const finite = value => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
  };
  const clamp = (value, minimum = 0, maximum = 100) =>
    Math.max(minimum, Math.min(maximum, value));
  const nowMs = () => {
    try {
      const value = Number(g.performance?.now?.());
      if (Number.isFinite(value)) return value;
    } catch (_) {}
    return Date.now();
  };
  const clone = (value, seen = new WeakMap()) => {
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    if (Array.isArray(value)) {
      const out = [];
      seen.set(value, out);
      for (const item of value) out.push(clone(item, seen));
      return out;
    }
    const out = {};
    seen.set(value, out);
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor') continue;
      const item = value[key];
      if (item !== undefined && typeof item !== 'function') out[key] = clone(item, seen);
    }
    return out;
  };
  const stable = value => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  };
  const fingerprint = value => {
    const input = stable(value);
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return ('00000000' + (hash >>> 0).toString(16)).slice(-8);
  };
  const rootState = context => context?.state || g.Omega?.Simulation?.world?.state || g.Game?.state || g.gameState || null;
  const currentTurn = context => Math.max(0, Math.floor(finite(
    context?.turn ?? context?.simulationTurn ?? context?.event?.simulationTurn ??
    rootState(context)?.simulation?.turn ?? g.Omega?.Simulation?.clock?.turn
  ) ?? 0));

  function canonicalIso3(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const finance = g.OmegaFinanceMinistry || g.Omega?.FinanceMinistry;
    try {
      const profile = finance?.resolveCountry?.(raw);
      const iso3 = String(profile?.iso3 || '').trim().toUpperCase();
      if (iso3) return iso3;
    } catch (_) {}
    const bridge = g.OmegaCanonicalIdentityRegistry || g.OmegaCountrySemanticBridge || g.Omega?.CanonicalIdentity;
    try {
      const resolved = bridge?.resolveCountry?.(raw);
      const row = resolved?.raw?.raw || resolved?.raw || {};
      const iso3 = String(row.iso3 || row.iso3Code || resolved?.iso3 || '').trim().toUpperCase();
      if (iso3) return iso3;
      if (/^[A-Z]{3}$/.test(String(resolved?.id || '').toUpperCase())) return String(resolved.id).toUpperCase();
    } catch (_) {}
    return /^[A-Z]{3}$/.test(raw.toUpperCase()) ? raw.toUpperCase() : null;
  }

  function findProfile(countryValue) {
    const iso3 = canonicalIso3(countryValue);
    return iso3 ? runtime.profilesByIso3.get(iso3) || null : null;
  }

  function isPlayerCountry(countryId, root) {
    const sim = g.Omega?.Simulation;
    const candidates = [
      root?.simulation?.session?.playerCountryId,
      root?.simulation?.playerCountryId,
      root?.playerCountryId,
      sim?.getPlayerCountryId?.()
    ];
    for (const candidate of candidates) {
      const resolved = canonicalIso3(candidate);
      if (resolved && resolved === countryId) return true;
    }
    return false;
  }

  async function fetchJson(path) {
    const fetcher = typeof g.fetchResilient === 'function' ? g.fetchResilient : g.fetch;
    if (typeof fetcher !== 'function') throw new Error('NPC_MACRO_FETCH_UNAVAILABLE');
    const result = await fetcher(path);
    if (isObject(result) && (result.ok === true || typeof result.json === 'function')) {
      if (result.ok === false) throw new Error('NPC_MACRO_HTTP_' + String(result.status || 'ERROR'));
      return result.json();
    }
    if (isObject(result)) return result;
    throw new Error('NPC_MACRO_JSON_RESPONSE_INVALID:' + path);
  }

  async function loadInputs() {
    const fixtures = g.__OMEGA_NPC_MACRO_FIXTURES__ || null;
    const rules = fixtures?.rules || await fetchJson(RULES_URL);
    const manifestPath = rules?.roster?.manifestPath;
    if (typeof manifestPath !== 'string' || !manifestPath.trim()) throw new Error('NPC_MACRO_ROSTER_MANIFEST_PATH_MISSING');
    const manifest = fixtures?.manifest || await fetchJson(manifestPath);
    if (!isObject(manifest?.countries) || !isObject(rules?.persistence) || typeof rules.persistence.commandType !== 'string' || !rules.persistence.commandType.trim() || typeof rules.persistence.ownerMinistry !== 'string' || !rules.persistence.ownerMinistry.trim() || !Array.isArray(rules?.baseline?.metrics) || !Array.isArray(rules?.liveSignals)) {
      throw new Error('NPC_MACRO_REGISTRY_OR_RULES_INVALID');
    }
    const coreIds = Object.keys(manifest.countries).map(value => String(value).trim().toUpperCase()).filter(Boolean).sort();
    const declaredCount = finite(manifest.counts?.countryEntities);
    const expectedCoreCountryCount = fixtures ? coreIds.length : 197;
    if (!coreIds.length || coreIds.length !== expectedCoreCountryCount ||
        declaredCount !== coreIds.length || new Set(coreIds).size !== coreIds.length) {
      throw new Error('NPC_MACRO_CORE_ROSTER_COUNT_MISMATCH');
    }

    const inputsPath = String(rules.baseline.inputsPath || INPUTS_URL);
    const inputs = fixtures?.inputs || await fetchJson(inputsPath);
    const requiredMetricIds = rules.baseline.metrics.map(row => String(row?.id || '').trim());
    const inputMetricIds = Array.isArray(inputs?.metadata?.metricIds) ? inputs.metadata.metricIds.map(String) : [];
    const inputCountryIds = isObject(inputs?.countries)
      ? Object.keys(inputs.countries).map(value => String(value).trim().toUpperCase()).sort()
      : [];
    if (!isObject(inputs?.metadata) || inputs.metadata.datasetId !== 'OMEGA_NPC_NATIONAL_MACRO_ECONOMY_INPUTS_V1' ||
        Number(inputs.metadata.countryCount) !== coreIds.length ||
        stable(inputMetricIds) !== stable(requiredMetricIds) ||
        stable(inputCountryIds) !== stable(coreIds)) {
      throw new Error('NPC_MACRO_INPUT_BUNDLE_ROSTER_OR_SCHEMA_MISMATCH');
    }
    const baselineInputsByIso3 = new Map();
    for (const iso3 of coreIds) {
      const country = inputs.countries[iso3];
      if (!isObject(country?.metrics) || stable(Object.keys(country.metrics).sort()) !== stable(requiredMetricIds.slice().sort())) {
        throw new Error('NPC_MACRO_INPUT_COUNTRY_METRICS_INVALID:' + iso3);
      }
      for (const metricId of requiredMetricIds) {
        const metric = country.metrics[metricId];
        if (!isObject(metric) || (metric.value !== null && finite(metric.value) === null) ||
            (metric.year !== null && finite(metric.year) === null)) {
          throw new Error('NPC_MACRO_INPUT_METRIC_RECORD_INVALID:' + iso3 + ':' + metricId);
        }
      }
      baselineInputsByIso3.set(iso3, country);
    }

    const worldProfiles = fixtures?.worldProfiles || await fetchJson(WORLD_PROFILES_URL);
    const worldProfileIds = isObject(worldProfiles?.countries)
      ? Object.keys(worldProfiles.countries).map(value => String(value).trim().toUpperCase()).sort()
      : [];
    const worldWeights = worldProfiles?.metadata?.weights;
    const worldWeightTotal = isObject(worldWeights)
      ? Object.values(worldWeights).reduce((sum, value) => sum + (finite(value) ?? 0), 0)
      : 0;
    const requiredWorldIndicators = [
      'industrialProductionCapacity', 'investmentCapitalFormation', 'internationalTradeExports',
      'energyInfrastructure', 'workforceProductivity', 'fiscalDebtStability',
      'inflationCurrencyStability', 'politicalSecurityStability'
    ];
    if (!isObject(worldProfiles?.metadata) ||
        worldProfiles.metadata.datasetId !== 'OMEGA_WORLD_MACRO_COUNTRY_PROFILES_V1' ||
        Number(worldProfiles.metadata.countryCount) !== coreIds.length ||
        stable(worldProfileIds) !== stable(coreIds) ||
        Math.abs(worldWeightTotal - 100) > 1e-8 ||
        stable(Object.keys(worldWeights || {}).sort()) !== stable(requiredWorldIndicators.slice().sort())) {
      throw new Error('NPC_MACRO_WORLD_PROFILE_ROSTER_OR_WEIGHT_SCHEMA_MISMATCH');
    }
    const worldProfilesByIso3 = new Map();
    for (const iso3 of coreIds) {
      const country = worldProfiles.countries[iso3];
      if (!isObject(country) || !isObject(country.indicators) ||
          stable(Object.keys(country.indicators).sort()) !== stable(requiredWorldIndicators.slice().sort())) {
        throw new Error('NPC_MACRO_WORLD_PROFILE_COUNTRY_INDICATORS_INVALID:' + iso3);
      }
      for (const indicatorId of requiredWorldIndicators) {
        const indicator = country.indicators[indicatorId];
        const score = indicator?.score;
        if (!isObject(indicator) || finite(indicator.weight) !== finite(worldWeights[indicatorId]) ||
            (score !== null && (finite(score) === null || finite(score) < 0 || finite(score) > 100)) ||
            (score === null && indicator.availability !== 'UNOBSERVED') ||
            (score !== null && !['AVAILABLE', 'ESTIMATED'].includes(indicator.availability))) {
          throw new Error('NPC_MACRO_WORLD_PROFILE_INDICATOR_INVALID:' + iso3 + ':' + indicatorId);
        }
      }
      if (country.baseAnnualGrowthPct !== null && finite(country.baseAnnualGrowthPct) === null) {
        throw new Error('NPC_MACRO_WORLD_PROFILE_GROWTH_INVALID:' + iso3);
      }
      worldProfilesByIso3.set(iso3, country);
    }

    const finance = g.OmegaFinanceMinistry || g.Omega?.FinanceMinistry;
    if (!finance || typeof finance.getProfiles !== 'function' || typeof finance.resolveCountry !== 'function' ||
        typeof finance.getProfileMetadata !== 'function') throw new Error('NPC_MACRO_FINANCE_PROFILE_API_UNAVAILABLE');
    if (typeof finance.init === 'function') await finance.init();
    const profiles = finance.getProfiles();
    if (!Array.isArray(profiles)) throw new Error('NPC_MACRO_FINANCE_PROFILES_UNAVAILABLE');
    runtime.profilesByIso3 = new Map();
    for (const profile of profiles) {
      const iso3 = String(profile?.iso3 || '').trim().toUpperCase();
      if (iso3) runtime.profilesByIso3.set(iso3, profile);
    }
    const unresolved = coreIds.filter(iso3 => {
      const profile = finance.resolveCountry(iso3) || runtime.profilesByIso3.get(iso3);
      return !profile || String(profile.iso3 || '').trim().toUpperCase() !== iso3;
    });
    if (unresolved.length) throw new Error('NPC_MACRO_CORE_ROSTER_PROFILE_JOIN_FAILED:' + unresolved.length);
    runtime.profileMetadata = finance.getProfileMetadata();
    if (!isObject(runtime.profileMetadata)) throw new Error('NPC_MACRO_PROFILE_METADATA_UNAVAILABLE');
    runtime.baselineInputsByIso3 = baselineInputsByIso3;
    runtime.baselineInputMetadata = {
      datasetId: inputs.metadata.datasetId,
      schemaVersion: inputs.metadata.schemaVersion || null,
      sourceMode: inputs.metadata.sourceMode || null,
      sourceRegistry: inputs.metadata.sourceRegistry || null,
      sourceRegistryGeneratedAt: inputs.metadata.sourceRegistryGeneratedAt || null,
      generatedAt: inputs.metadata.generatedAt || null,
      countryCount: inputs.metadata.countryCount,
      metricIds: clone(inputMetricIds),
      coverage: clone(inputs.coverage || {})
    };
    runtime.coreCountryIds = new Set(coreIds);
    runtime.worldProfilesByIso3 = worldProfilesByIso3;
    runtime.worldProfileMetricsByIso3 = new Map();
    for (const iso3 of coreIds) {
      const profile = worldProfilesByIso3.get(iso3);
      const score = weightedEconomicScore(profile);
      const risk = economicRisk(profile, score);
      runtime.worldProfileMetricsByIso3.set(iso3, { profile, score, risk });
      runtime.worldProfileMetricCalculations += 1;
    }
    runtime.worldProfileMetadata = {
      datasetId: worldProfiles.metadata.datasetId,
      modelVersion: worldProfiles.metadata.modelVersion || null,
      referenceYear: finite(worldProfiles.metadata.referenceYear),
      maxObservationAgeYears: finite(worldProfiles.metadata.maxObservationAgeYears),
      countryCount: worldProfiles.metadata.countryCount,
      weights: clone(worldWeights),
      countryCoverage: clone(worldProfiles.metadata.countryCoverage || {}),
      indicatorCoverage: clone(worldProfiles.metadata.indicatorCoverage || {}),
      sourceRegistry: worldProfiles.metadata.sourceRegistry || null,
      sourceRegistryGeneratedAt: worldProfiles.metadata.sourceRegistryGeneratedAt || null,
      scoreMethod: worldProfiles.metadata.scoreMethod || null,
      missingValuePolicy: worldProfiles.metadata.missingValuePolicy || null
    };
    runtime.manifest = manifest;
    runtime.rules = rules;
  }

  function normalizedKey(value) {
    return String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function countryAliases(profile, countryId) {
    return new Set([
      countryId, profile?.iso3, profile?.countryCode, profile?.economyKey,
      profile?.populationKey, profile?.name, profile?.officialName
    ].filter(Boolean).map(normalizedKey));
  }

  function countryRecord(root, domain, profile, countryId) {
    const section = root?.[domain];
    if (!isObject(section)) return null;
    const aliases = countryAliases(profile, countryId);
    let domainIndexes = countryRecordIndexCache.get(root);
    if (!domainIndexes) {
      domainIndexes = new Map();
      countryRecordIndexCache.set(root, domainIndexes);
    }
    let index = domainIndexes.get(domain);
    if (!index || index.section !== section) {
      const byNormalizedKey = new Map();
      const keys = Object.keys(section);
      keys.forEach((key, order) => {
        const normalized = normalizedKey(key);
        let rows = byNormalizedKey.get(normalized);
        if (!rows) {
          rows = [];
          byNormalizedKey.set(normalized, rows);
        }
        rows.push({ key, order });
      });
      index = { section, byNormalizedKey, byCountryId: new Map(), nextOrder: keys.length };
      domainIndexes.set(domain, index);
      runtime.countryRecordIndexBuilds += 1;
    }
    const cacheKey = String(countryId || '').trim().toUpperCase();
    const cachedKey = index.byCountryId.get(cacheKey);
    if (cachedKey && isObject(section[cachedKey])) {
      runtime.countryRecordIndexHits += 1;
      return section[cachedKey];
    }

    let match = null;
    let matchOrder = Number.POSITIVE_INFINITY;
    for (const alias of aliases) {
      const rows = index.byNormalizedKey.get(alias) || [];
      for (const row of rows) {
        if (row.order < matchOrder && isObject(section[row.key])) {
          match = row;
          matchOrder = row.order;
        }
      }
    }
    if (match) {
      index.byCountryId.set(cacheKey, match.key);
      runtime.countryRecordIndexHits += 1;
      return section[match.key];
    }

    // A miss may mean a country bucket was added after the index was built.
    // Preserve the legacy insertion-order lookup and add that new key for later turns.
    for (const [key, value] of Object.entries(section)) {
      if (!aliases.has(normalizedKey(key)) || !isObject(value)) continue;
      let rows = index.byNormalizedKey.get(normalizedKey(key));
      if (!rows) {
        rows = [];
        index.byNormalizedKey.set(normalizedKey(key), rows);
      }
      rows.push({ key, order: index.nextOrder++ });
      index.byCountryId.set(cacheKey, key);
      return value;
    }
    return null;
  }

  function readPath(root, profile, countryId, path) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (parts.length < 2) return undefined;
    const record = countryRecord(root, parts[0], profile, countryId);
    if (!record) return undefined;
    let value = record;
    for (const part of parts.slice(1)) {
      if (value == null || !Object.prototype.hasOwnProperty.call(Object(value), part)) return undefined;
      value = value[part];
    }
    return value;
  }

  function metricRecord(value, metadata, fallback) {
    const numericValue = finite(value);
    if (numericValue === null) {
      return {
        value: null,
        availability: fallback === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'UNOBSERVED',
        unit: metadata.unit || null,
        currency: metadata.currency || null,
        authority: metadata.authority || (fallback === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'UNOBSERVED'),
        source: metadata.source || null,
        sourceUrl: metadata.sourceUrl || null,
        method: metadata.method || null,
        sourceStatus: metadata.sourceStatus || null,
        freshness: finite(metadata.freshness),
        year: metadata.year ?? null,
        confidence: finite(metadata.confidence),
        note: metadata.note || null
      };
    }
    return {
      value: numericValue,
      availability: 'AVAILABLE',
      unit: metadata.unit || null,
      currency: metadata.currency || null,
      authority: metadata.authority || 'SOURCE_OBSERVATION',
      source: metadata.source || null,
      sourceUrl: metadata.sourceUrl || null,
      method: metadata.method || null,
      sourceStatus: metadata.sourceStatus || null,
      freshness: finite(metadata.freshness),
      year: metadata.year ?? null,
      confidence: finite(metadata.confidence),
      note: metadata.note || null
    };
  }

  function buildBaseline(countryId, profile) {
    const rules = runtime.rules.baseline;
    const countryInputs = runtime.baselineInputsByIso3.get(countryId);
    if (!countryInputs || !isObject(countryInputs.metrics)) throw new Error('NPC_MACRO_COUNTRY_INPUTS_NOT_LOADED:' + countryId);
    const metrics = {};
    for (const rule of rules.metrics) {
      const input = countryInputs.metrics[rule.id];
      const value = finite(input?.value);
      const sourceStatus = input?.sourceStatus || (value === null ? 'MISSING' : 'SOURCE_STATUS_UNKNOWN');
      const meta = {
        unit: rule.unit,
        currency: rule.currency || null,
        authority: 'COUNTRY_GENERAL_DATA_' + String(sourceStatus).toUpperCase(),
        source: input?.sourceName || input?.sourceId || runtime.baselineInputMetadata?.sourceRegistry || null,
        sourceUrl: input?.sourceUrl || null,
        method: input?.method || null,
        sourceStatus,
        freshness: finite(input?.freshness),
        year: input?.year ?? null,
        confidence: finite(input?.confidence),
        note: input?.dataGap || input?.note || null
      };
      let fallback = 'UNOBSERVED';
      if (profile?.metricAvailability?.[rule.profileMetric] === false || profile?.profileStatus === 'UNAVAILABLE') {
        fallback = 'UNAVAILABLE';
      }
      metrics[rule.id] = metricRecord(value, meta, fallback);
    }
    return {
      baselineYear: runtime.profileMetadata?.baselineYear ?? null,
      registry: runtime.baselineInputMetadata?.sourceRegistry || rules.source || null,
      profileStatus: profile?.profileStatus || 'UNOBSERVED',
      provenance: clone(profile?.provenance || {}),
      metrics
    };
  }

  function readLiveSignal(root, profile, countryId, rule) {
    const raw = readPath(root, profile, countryId, rule.path);
    const missing = raw === undefined || raw === null;
    let value = null;
    let availability = missing ? 'UNOBSERVED' : 'AVAILABLE';
    if (!missing) {
      if (rule.type === 'number') value = finite(raw);
      else if (rule.type === 'presence') value = finite(raw) !== null;
      else if (rule.type === 'array-count') value = Array.isArray(raw) ? raw.length : null;
      else if (rule.type === 'settled-record-count') {
        value = Array.isArray(raw) ? raw.filter(row => String(row?.status || '').toUpperCase() === String(rule.requiredStatus || 'SETTLED').toUpperCase()).length : null;
      } else if (rule.type === 'status-counts') {
        if (Array.isArray(raw)) {
          value = {};
          for (const [group, statuses] of Object.entries(rule.statusGroups || {})) {
            const accepted = new Set((Array.isArray(statuses) ? statuses : []).map(item => String(item).toUpperCase()));
            value[group] = raw.filter(row => accepted.has(String(row?.status || '').toUpperCase())).length;
          }
        }
      }
      if (value === null) availability = 'UNOBSERVED';
    }
    return {
      value,
      availability,
      unit: rule.unit || null,
      authority: rule.authority || 'COUNTRY_RUNTIME_STATE',
      source: rule.path,
      meaning: rule.meaning || null
    };
  }

  function buildForeignInvestmentEvidence(root, profile, countryId, baseline, previousTurn, currentTurnValue) {
    const finance = countryRecord(root, 'finance', profile, countryId);
    const economy = countryRecord(root, 'economy', profile, countryId);
    const ledger = Array.isArray(finance?.omegaFinance?.foreignInvestmentLedger) ? finance.omegaFinance.foreignInvestmentLedger : null;
    const assets = Array.isArray(economy?.productionAssets) ? economy.productionAssets : null;
    if (!ledger || !assets) return {
      value: null, availability: 'UNOBSERVED', unit: 'USD_AND_FACTORY_EMPLOYMENT_COUNTS',
      authority: 'COUNTRY_FINANCE_FDI_LEDGER_AND_SHARED_PRODUCTION_ASSET_POOL',
      source: 'finance.omegaFinance.foreignInvestmentLedger+economy.productionAssets',
      note: 'Both the settled host-country FDI ledger and shared production asset pool are required.'
    };
    const fx = currencyAndFx(profile, baseline);
    const settled = ledger.filter(row => String(row?.status || '').toUpperCase() === 'SETTLED' &&
      finite(row?.turn) !== null && finite(row.turn) > previousTurn && finite(row.turn) <= currentTurnValue);
    const receiptsUsd = settled.reduce((sum, row) => sum + Math.max(0, finite(row?.amountUsd) ?? 0), 0);
    const catalog = g.OmegaResourceIndustrialCatalogData || g.Omega?.ResourceIndustrialCatalogData || {};
    const profiles = catalog.factoryProfiles || {};
    const foreignFunded = assets.filter(asset => Array.isArray(asset?.foreignInvestmentSources) &&
      asset.foreignInvestmentSources.some(source => finite(source?.amount) > 0));
    const active = foreignFunded.filter(asset => String(asset?.status || '').toUpperCase() === 'OPERATIONAL' && asset?.productionEnabled !== false);
    const jobs = asset => {
      const factoryProfile = profiles[String(asset?.factoryType || asset?.type || '').toUpperCase()] || {};
      return {
        supported: Math.max(0, Math.floor(finite(asset?.employment?.jobsSupported) ?? finite(factoryProfile.employment?.jobsPerFactory) ?? 0)),
        filled: Math.max(0, Math.floor(finite(asset?.employment?.jobsFilled) ?? 0))
      };
    };
    const jobTotals = active.reduce((sum, asset) => { const value = jobs(asset); sum.supported += value.supported; sum.filled += value.filled; return sum; }, { supported: 0, filled: 0 });
    const newlyCommissioned = foreignFunded.filter(asset => {
      const at = finite(asset?.foreignInvestmentCommissionedTurn);
      return at !== null && at > previousTurn && at <= currentTurnValue;
    });
    const capexLocal = newlyCommissioned.reduce((sum, asset) => sum + Math.max(0, finite(asset?.foreignInvestmentCapexAmount) ?? 0), 0);
    const capexCurrency = newlyCommissioned.map(asset => String(asset?.foreignInvestmentCurrency || '').trim().toUpperCase()).filter(Boolean);
    const capexCompatible = !capexCurrency.length || capexCurrency.every(code => code === fx.currencyCode);
    const capexUsd = fx.localPerUsd !== null && capexCompatible ? capexLocal / fx.localPerUsd : null;
    return {
      value: {
        settledForeignInvestmentReceiptUsd: Number(receiptsUsd.toFixed(4)),
        settledForeignInvestmentCount: settled.length,
        foreignFundedFactoryCount: foreignFunded.length,
        activeForeignFundedFactoryCount: active.length,
        newlyCommissionedForeignFundedFactoryCount: newlyCommissioned.length,
        newlyCommissionedForeignInvestmentCapexUsd: capexUsd === null ? null : Number(capexUsd.toFixed(4)),
        foreignFundedJobsSupported: jobTotals.supported,
        foreignFundedJobsFilled: jobTotals.filled,
        currencyCode: fx.currencyCode,
        fxLocalPerUsd: fx.localPerUsd
      },
      availability: 'AVAILABLE', unit: 'USD_AND_FACTORY_EMPLOYMENT_COUNTS',
      authority: 'SETTLED_CROSS_BORDER_FINANCE_LEDGER_AND_PRIVATE_FACTORIES_IN_SHARED_PRODUCTION_POOL',
      source: 'finance.omegaFinance.foreignInvestmentLedger+economy.productionAssets',
      note: 'Only settled FDI receipts and operational FDI-funded assets in the canonical country factory pool are counted; job counts use the existing simulated factory-employment reconciliation.'
    };
  }

  function buildLiveActivity(root, profile, countryId, baseline, previousTurn, currentTurnValue) {
    const live = {};
    for (const rule of runtime.rules.liveSignals) live[rule.id] = readLiveSignal(root, profile, countryId, rule);
    live.industrialOutputByResourceUnit = buildIndustrialOutputEvidence(root, profile, countryId);
    live.settledTradeActivity = buildSettledTradeEvidence(root, profile, countryId, baseline, previousTurn, currentTurnValue);
    live.foreignInvestmentEvidence = buildForeignInvestmentEvidence(root, profile, countryId, baseline, previousTurn, currentTurnValue);
    live.diplomaticPolicyContext = buildDiplomacyEvidence(root, profile, countryId);
    return live;
  }

  function buildDeltas(previous, current) {
    const deltas = {};
    if (!isObject(previous) || !isObject(current)) return deltas;
    for (const [key, next] of Object.entries(current)) {
      const prior = previous[key];
      if (!prior || prior.availability !== 'AVAILABLE' || next?.availability !== 'AVAILABLE') continue;
      if (prior.unit !== next.unit) continue;
      const before = finite(prior.value), after = finite(next.value);
      if (before !== null && after !== null) deltas[key] = { value: after - before, unit: next.unit || null, authority: 'TURN_TO_TURN_SOURCE_SIGNAL_DELTA' };
    }
    return deltas;
  }


  function currencyAndFx(profile, baseline) {
    const forex = g.OmegaForexMonetaryEngine || g.Omega?.ForexMonetaryEngine;
    let currency = null, localPerUsd = null;
    try { currency = forex?.getCurrencyCode?.(profile) || profile?.currencyCode || profile?.currency || null; } catch (_) {}
    const currencyCode = String(currency || '').trim().toUpperCase() || null;
    if (currencyCode === 'USD') localPerUsd = 1;
    if (localPerUsd === null && currencyCode) {
      try { localPerUsd = finite(forex?.getRate?.(currencyCode, 'SIMULATION')); } catch (_) {}
    }
    if (localPerUsd === null) localPerUsd = finite(baseline?.metrics?.exchangeRateLocalPerUsd?.value);
    return { currencyCode, localPerUsd: localPerUsd !== null && localPerUsd > 0 ? localPerUsd : null };
  }

  function buildIndustrialOutputEvidence(root, profile, countryId) {
    const resource = countryRecord(root, 'resource', profile, countryId);
    const economy = countryRecord(root, 'economy', profile, countryId);
    const ledger = Array.isArray(resource?.finishedGoodsLedger) ? resource.finishedGoodsLedger : null;
    const batches = Array.isArray(resource?.batches) ? resource.batches.slice(-4096) : [];
    const aggregate = economy?.npcIndustryRuntimeV1;
    function aggregateCapacityEvidence() {
      if (aggregate?.schemaVersion !== '2.0.0' || aggregate?.modelMode !== 'AGGREGATE' ||
          String(aggregate.countryId || '').toUpperCase() !== String(countryId || '').toUpperCase()) return null;
      const productionRows = isObject(aggregate.productionRows) ? aggregate.productionRows : {};
      const rows = {};
      for (const [key, row] of Object.entries(productionRows)) {
        const resourceId = String(row?.resourceId || key).trim().toLowerCase();
        const unit = String(row?.unit || '').trim();
        const quantity = finite(row?.quantityPerDay);
        if (!resourceId || !unit || quantity === null || quantity <= 0) continue;
        const rowKey = resourceId + '|' + unit;
        if (!rows[rowKey]) rows[rowKey] = { resourceId, unit, quantity: 0, batchCount: 0 };
        rows[rowKey].quantity += quantity;
        rows[rowKey].batchCount += 1;
      }
      if (!Object.keys(rows).length) return null;
      return {
        value: { rows, sourceRecordCount: Object.keys(productionRows).length,
          sampledRecordCount: Object.keys(productionRows).length, sampledBatchCount: 0 },
        availability: 'AVAILABLE', unit: 'RESOURCE_ID_AND_DECLARED_UNIT_PER_DAY',
        authority: 'NPC_AGGREGATE_FACTORY_CAPACITY_MODEL',
        source: 'economy.npcIndustryRuntimeV1.productionRows',
        evidenceType: 'SIMULATED_AGGREGATE_CAPACITY_NOT_REALIZED_STOCK_OR_SETTLED_SALES',
        note: 'Country-level recipe arithmetic provides per-day factory output for simulation growth. These quantities are not warehouse stock, observed real-world production or settled sales.'
      };
    }
    const byId = new Map();
    for (const row of batches.slice(-8192)) {
      const batchId = String(row?.batchId || '').trim();
      if (batchId) byId.set(batchId, row);
    }
    const rows = {};
    const seen = new Set();
    for (const record of (ledger || []).slice(-256)) {
      const status = String(record?.status || '').toUpperCase();
      if (!['AVAILABLE_TO_ECONOMY', 'AVAILABLE', 'COMPLETED'].includes(status)) continue;
      const batchIds = Array.isArray(record?.createdBatchIds) ? record.createdBatchIds : [];
      for (const batchIdValue of batchIds) {
        const batchId = String(batchIdValue || '').trim();
        if (!batchId || seen.has(batchId)) continue;
        seen.add(batchId);
        const batch = byId.get(batchId);
        if (!batch) continue;
        const resourceId = String(batch.resourceId || batch.materialIdentity || '').trim().toLowerCase();
        const unit = String(batch.unit || '').trim();
        const quantity = finite(batch.quantity);
        if (!resourceId || !unit || quantity === null || quantity <= 0) continue;
        const key = resourceId + '|' + unit;
        if (!rows[key]) rows[key] = { resourceId, unit, quantity: 0, batchCount: 0 };
        rows[key].quantity += quantity;
        rows[key].batchCount += 1;
      }
    }
    const actualLedgerRowCount = Object.keys(rows).length;
    const aggregateEvidence = aggregateCapacityEvidence();
    if (aggregateEvidence) {
      var aggregateRowsAdded = 0;
      for (const [key, aggregateRow] of Object.entries(aggregateEvidence.value.rows || {})) {
        // A realized finished-goods row wins for the same product and declared
        // unit. Aggregate capacity fills only products absent from that ledger.
        if (rows[key]) continue;
        rows[key] = clone(aggregateRow);
        aggregateRowsAdded++;
      }
      if (actualLedgerRowCount === 0) return aggregateEvidence;
      if (aggregateRowsAdded > 0) return {
        value: { rows, sourceRecordCount: ledger.length,
          sampledRecordCount: Math.min(ledger.length, 256),
          sampledBatchCount: batches.length, aggregateCapacityRowsAdded: aggregateRowsAdded },
        availability: 'AVAILABLE', unit: 'RESOURCE_ID_AND_DECLARED_UNIT',
        authority: 'COUNTRY_FINISHED_GOODS_LEDGER_PLUS_NPC_AGGREGATE_FACTORY_CAPACITY_MODEL',
        source: 'resource.finishedGoodsLedger+economy.npcIndustryRuntimeV1.productionRows',
        evidenceType: 'OBSERVED_FINISHED_GOODS_PLUS_SIMULATED_AGGREGATE_CAPACITY',
        note: 'Realized finished-goods batches are retained for matching product/unit rows; the aggregate recipe model fills only missing product/unit rows. Aggregate quantities are capacity estimates, not stock or settled sales. Unlike commodities and units are never summed.'
      };
    }
    if (actualLedgerRowCount > 0) return {
      value: { rows, sourceRecordCount: ledger.length, sampledRecordCount: Math.min(ledger.length, 256), sampledBatchCount: batches.length },
      availability: 'AVAILABLE', unit: 'RESOURCE_ID_AND_DECLARED_UNIT',
      authority: 'COUNTRY_FINISHED_GOODS_LEDGER', source: 'resource.finishedGoodsLedger',
      note: 'Quantities remain separated by canonical resource identity and declared unit; no unlike commodities are summed.'
    };
    if (!ledger) return {
      value: null, availability: 'UNOBSERVED', unit: 'RESOURCE_ID_AND_DECLARED_UNIT',
      authority: 'COUNTRY_FINISHED_GOODS_LEDGER', source: 'resource.finishedGoodsLedger',
      note: 'No authoritative finished-goods ledger or usable NPC aggregate factory output is registered for this country.'
    };
    return {
      value: { rows: {}, sourceRecordCount: ledger.length, sampledRecordCount: Math.min(ledger.length, 256), sampledBatchCount: batches.length },
      availability: 'UNOBSERVED', unit: 'RESOURCE_ID_AND_DECLARED_UNIT',
      authority: 'COUNTRY_FINISHED_GOODS_LEDGER', source: 'resource.finishedGoodsLedger',
      note: 'The finished-goods ledger has no available batches and no usable aggregate factory output is present.'
    };
  }

  function buildSettledTradeEvidence(root, profile, countryId, baseline, previousTurn, turn) {
    const trade = countryRecord(root, 'trade', profile, countryId);
    const imports = Array.isArray(trade?.importLedger) ? trade.importLedger : null;
    const exports = Array.isArray(trade?.exportLedger) ? trade.exportLedger : null;
    if (!imports || !exports) return {
      value: null, availability: 'UNOBSERVED', unit: 'USD_PER_CHECKPOINT_INTERVAL',
      authority: 'GLOBAL_TRADE_SETTLEMENT_LEDGER', source: 'trade.importLedger+trade.exportLedger',
      note: 'Settled import/export value ledgers are not both available.'
    };
    const fx = currencyAndFx(profile, baseline);
    if (fx.localPerUsd === null) return {
      value: null, availability: 'UNOBSERVED', unit: 'USD_PER_CHECKPOINT_INTERVAL',
      authority: 'GLOBAL_TRADE_SETTLEMENT_LEDGER_WITHOUT_FX', source: 'trade.importLedger+trade.exportLedger',
      note: 'Settled values are recorded but no usable country currency-to-USD rate is available.'
    };
    const inPeriod = rows => rows.filter(row => {
      const rowTurn = finite(row?.turn);
      return rowTurn !== null && rowTurn > previousTurn && rowTurn <= turn;
    });
    const importRows = inPeriod(imports), exportRows = inPeriod(exports);
    const sum = rows => {
      let value = 0, count = 0, currency = null, valid = true;
      for (const row of rows) {
        const amount = finite(row?.totalValue);
        if (amount === null || amount < 0) { valid = false; continue; }
        const code = String(row?.currency || fx.currencyCode || '').trim().toUpperCase() || null;
        if (currency && code && currency !== code) valid = false;
        currency = currency || code;
        value += amount;
        count += 1;
      }
      return { value, count, currency, valid };
    };
    const imported = sum(importRows), exported = sum(exportRows);
    if (!imported.valid || !exported.valid ||
        (imported.currency && exported.currency && imported.currency !== exported.currency)) return {
      value: null, availability: 'UNOBSERVED', unit: 'USD_PER_CHECKPOINT_INTERVAL',
      authority: 'GLOBAL_TRADE_SETTLEMENT_LEDGER_CURRENCY_MISMATCH',
      source: 'trade.importLedger+trade.exportLedger',
      note: 'Mixed or invalid native currency amounts were excluded from macro aggregation.'
    };
    const importUsd = imported.value / fx.localPerUsd;
    const exportUsd = exported.value / fx.localPerUsd;
    return {
      value: {
        importValueUsd: Number(importUsd.toFixed(4)),
        exportValueUsd: Number(exportUsd.toFixed(4)),
        netTradeValueUsd: Number((exportUsd - importUsd).toFixed(4)),
        grossTradeValueUsd: Number((exportUsd + importUsd).toFixed(4)),
        importSettlementCount: imported.count,
        exportSettlementCount: exported.count,
        currencyCode: fx.currencyCode || imported.currency || exported.currency || null,
        localPerUsd: fx.localPerUsd
      },
      availability: 'AVAILABLE', unit: 'USD_PER_CHECKPOINT_INTERVAL',
      authority: 'SETTLED_TRADE_LEDGER_USD_NORMALIZED',
      source: 'trade.importLedger+trade.exportLedger',
      note: 'Only completed import/export settlement ledger values in one known country currency are normalized; order-book matches and pending requests are excluded.'
    };
  }

  function playerCountryId(root) {
    const candidates = [
      root?.simulation?.session?.playerCountryId,
      root?.simulation?.playerCountryId,
      g.Omega?.Simulation?.getPlayerCountryId?.()
    ];
    for (const value of candidates) {
      const resolved = canonicalIso3(value);
      if (resolved) return resolved;
    }
    return null;
  }

  function buildDiplomacyEvidence(root, profile, countryId) {
    const foreign = countryRecord(root, 'foreign', profile, countryId);
    const trade = countryRecord(root, 'trade', profile, countryId);
    const relations = isObject(foreign?.relations) ? foreign.relations : null;
    const treaties = isObject(foreign?.treaties) ? foreign.treaties : {};
    if (!relations) return {
      value: null, availability: 'UNOBSERVED', unit: 'BILATERAL_POLICY_SNAPSHOT',
      authority: 'FOREIGN_MINISTRY_STATE', source: 'foreign.relations+foreign.treaties',
      note: 'No country-owned foreign-relations register is available.'
    };
    const relationRows = Object.entries(relations).filter(([, row]) => isObject(row));
    const treatyRows = Object.entries(treaties).filter(([, row]) => isObject(row));
    const activeTreaties = treatyRows.filter(([, row]) =>
      /SIGNED|RATIFIED|ACTIVE|IMPLEMENTED/.test(String(row.status || row.stage || '').toUpperCase()));
    const warRows = relationRows.filter(([, row]) => row.war_state === true);
    const sanctionRows = relationRows.filter(([, row]) => row.sanctions === true);
    const disruptionRows = relationRows.filter(([, row]) => row.war_state === true || row.sanctions === true);
    const tradeAgreements = relationRows.filter(([, row]) => row.trade_agreement === true);
    const tradeTreaties = activeTreaties.filter(([, row]) =>
      /TRADE|ECONOMY|COMMERCE|SUPPLY|ENERGY|RESOURCE|CUSTOMS|MARKET|INVESTMENT/.test(
        String(row.treatyType || '') + ' ' + JSON.stringify(row.terms || {})
      ));
    const tradePartnerIds = new Set();
    for (const [partnerId] of tradeAgreements) tradePartnerIds.add(canonicalIso3(partnerId) || partnerId);
    for (const [partnerId] of tradeTreaties) tradePartnerIds.add(canonicalIso3(partnerId) || partnerId);
    const playerId = playerCountryId(root);
    const playerRelation = playerId ? (relations[playerId] ||
      relationRows.find(([key]) => canonicalIso3(key) === playerId)?.[1] || null) : null;
    const playerTreaty = playerId ? (treaties[playerId] ||
      treatyRows.find(([key]) => canonicalIso3(key) === playerId)?.[1] || null) : null;
    const bank = g.OmegaGovernmentBanking || g.Omega?.GovernmentBanking;
    let importTariffPct = finite(trade?.importTariffPct ?? trade?.policy?.importTariffPct ?? trade?.tradePolicy?.importTariffPct);
    try {
      const bankPolicy = bank?.getCountryPolicy?.(countryId);
      if (finite(bankPolicy?.importTariffPct) !== null) importTariffPct = finite(bankPolicy.importTariffPct);
    } catch (_) {}
    const foreignPolicy = foreign?.policy || foreign?.foreignPolicy || null;
    const tradePolicy = trade?.policy || trade?.tradePolicy || null;
    return {
      value: {
        observedRelationCount: relationRows.length,
        activeTreatyCount: activeTreaties.length,
        activeTradeTreatyCount: tradeTreaties.length,
        activeTradePartnerCount: tradePartnerIds.size,
        explicitTradeAgreementCount: tradeAgreements.length,
        warCountryCount: warRows.length,
        sanctionedCountryCount: sanctionRows.length,
        tradeDisruptionCountryCount: disruptionRows.length,
        playerCountryId: playerId,
        playerRelationObserved: !!playerRelation,
        playerRelationScore: finite(playerRelation?.overall ?? playerRelation?.trade ?? playerRelation?.trust),
        playerTradeAgreement: playerRelation?.trade_agreement === true ||
          !!playerTreaty && /SIGNED|RATIFIED|ACTIVE|IMPLEMENTED/.test(String(playerTreaty.status || playerTreaty.stage || '').toUpperCase()),
        playerWarState: playerRelation?.war_state === true,
        playerSanctions: playerRelation?.sanctions === true,
        importTariffPct,
        foreignPolicy: typeof foreignPolicy === 'string' ? foreignPolicy : (foreignPolicy?.stance || foreignPolicy?.type || null),
        tradePolicy: typeof tradePolicy === 'string' ? tradePolicy : (tradePolicy?.stance || tradePolicy?.mode || null)
      },
      availability: 'AVAILABLE', unit: 'BILATERAL_POLICY_SNAPSHOT',
      authority: 'FOREIGN_AND_TRADE_MINISTRY_STATE',
      source: 'foreign.relations+foreign.treaties+trade.policy',
      note: 'Only this country’s observed relations, treaty records and recorded trade policy are used; missing policy fields remain null.'
    };
  }

  function liveValue(live, key) {
    const row = live?.[key];
    return row?.availability === 'AVAILABLE' ? row.value : null;
  }

  function deriveProgression(baseline, live, previous, turn, stepDurationMs, fallbackLastProcessedTurn) {
    const rules = runtime.rules.progression || {};
    const priorLive = previous?.liveActivity || {};
    const priorProgression = previous?.progression || null;
    const elapsedAnchorTurn = finite(previous?.lastProcessedTurn) ??
      finite(fallbackLastProcessedTurn) ?? (turn - 1);
    const elapsedTurns = Math.max(1, turn - elapsedAnchorTurn);
    const durationMs = Math.max(0, finite(stepDurationMs) ?? finite(rules.simulationTurnDurationMs) ?? 86400000) * elapsedTurns;
    const years = durationMs / (finite(rules.annualizationMs) ?? 31536000000);
    const maxAnnualGrowth = Math.max(0.1, finite(rules.maxAnnualIndustryGrowthPct) ?? 18);
    const maxGrowthPp = Math.max(0.1, finite(rules.maxGrowthContributionPp) ?? 2.5);
    const metric = key => finite(baseline?.metrics?.[key]?.value);
    const currentMetric = key => liveValue(live, key);
    const baseGdp = currentMetric('currentNominalGdpUsd') ?? metric('gdpCurrentUsd');
    const baseGrowth = currentMetric('currentGdpGrowthPct') ?? metric('gdpGrowthPct');
    const baseInflation = currentMetric('currentInflationPct') ?? metric('inflationRatePct');
    const baseUnemployment = currentMetric('currentUnemploymentPct') ?? metric('unemploymentRatePct');
    const tradeEvidence = live?.settledTradeActivity?.availability === 'AVAILABLE' ? live.settledTradeActivity.value : null;
    const diplomacy = live?.diplomaticPolicyContext?.availability === 'AVAILABLE' ? live.diplomaticPolicyContext.value : null;
    const policyEffects = runtime.rules.policyEffects || {};
    const policyToken = value => String(value || '').trim().toUpperCase().replace(/\s+/g, '_').replace(/-/g, '_');
    const policyFactor = (table, value) => {
      const raw = value ? finite(table?.[policyToken(value)]) : null;
      return raw !== null && raw > 0 ? raw : 1;
    };
    const tradePolicyFactor = policyFactor(policyEffects.tradePolicyFactors, diplomacy?.tradePolicy);
    const foreignPolicyFactor = policyFactor(policyEffects.foreignPolicyFactors, diplomacy?.foreignPolicy);
    const relationRaw = finite(diplomacy?.playerRelationScore);
    const relationNormalized = relationRaw === null ? null : (relationRaw > 1 ? relationRaw / 100 : relationRaw);
    const playerRelationFactor = relationNormalized === null ? 1 :
      Math.max(finite(policyEffects.minimumPlayerRelationFactor) ?? 0.85,
        Math.min(finite(policyEffects.maximumPlayerRelationFactor) ?? 1.15,
          (finite(policyEffects.playerRelationFactorBase) ?? 0.85) +
          relationNormalized * (finite(policyEffects.playerRelationFactorRange) ?? 0.30)));
    const policyAccessMultiplier = Math.max(finite(policyEffects.minimumCombinedFactor) ?? 0.60,
      Math.min(finite(policyEffects.maximumCombinedFactor) ?? 1.25,
        tradePolicyFactor * foreignPolicyFactor * playerRelationFactor));
    const projects = live?.autonomousProjectStatusCounts?.value || null;
    const priorProjects = priorLive?.autonomousProjectStatusCounts?.value || null;
    const projectDelta = projects && priorProjects
      ? Math.max(0, (finite(projects.completed) || 0) - (finite(priorProjects.completed) || 0)) : 0;
    const outputNow = live?.industrialOutputByResourceUnit?.availability === 'AVAILABLE'
      ? live.industrialOutputByResourceUnit.value?.rows || {} : null;
    const outputPrior = priorLive?.industrialOutputByResourceUnit?.availability === 'AVAILABLE'
      ? priorLive.industrialOutputByResourceUnit.value?.rows || {} : null;
    let outputGrowthRates = [];
    if (outputNow && outputPrior && years > 0) {
      for (const [key, row] of Object.entries(outputNow)) {
        const prior = outputPrior[key];
        const before = finite(prior?.quantity), after = finite(row?.quantity);
        if (!prior || prior.unit !== row.unit || before === null || after === null || before <= 0 || after <= 0) continue;
        const annualized = (Math.log(after / before) / years) * 100;
        if (Number.isFinite(annualized)) outputGrowthRates.push(Math.max(-maxAnnualGrowth, Math.min(maxAnnualGrowth, annualized)));
      }
    }
    const industrialOutputGrowthPct = outputGrowthRates.length
      ? outputGrowthRates.reduce((sum, value) => sum + value, 0) / outputGrowthRates.length : null;
    const industrySensitivity = finite(rules.industryGrowthSensitivity) ?? 0.20;
    const industryContributionPp = industrialOutputGrowthPct === null ? null :
      Math.max(-maxGrowthPp, Math.min(maxGrowthPp, industrialOutputGrowthPct * industrySensitivity));
    const tradeSensitivity = finite(rules.tradeBalanceToGdpSensitivity) ?? 0.08;
    let tradeContributionPp = null, tradeBalanceToGdpPct = null;
    if (tradeEvidence && baseGdp !== null && baseGdp > 0 && years > 0) {
      tradeBalanceToGdpPct = (finite(tradeEvidence.netTradeValueUsd) || 0) / (baseGdp * years) * 100;
      const treatyBoost = diplomacy
        ? 1 + Math.min(1, (finite(diplomacy.activeTradePartnerCount) ??
          finite(diplomacy.activeTradeTreatyCount) ?? 0) /
          Math.max(1, diplomacy.observedRelationCount)) *
          (finite(rules.treatyTradeAccessSensitivity) ?? 0.15) : 1;
      const disruption = diplomacy
        ? Math.max(0, 1 - (finite(diplomacy.tradeDisruptionCountryCount) ??
          (diplomacy.warCountryCount + diplomacy.sanctionedCountryCount)) *
          (finite(rules.tradeDisruptionPerCountry) ?? 0.12)) : 1;
      tradeContributionPp = Math.max(-maxGrowthPp, Math.min(maxGrowthPp,
        tradeBalanceToGdpPct * tradeSensitivity * treatyBoost * disruption * policyAccessMultiplier));
    }
    const grossCapitalFormationPctGdp = metric('grossCapitalFormationPctGdp');
    const foreignInvestment = live?.foreignInvestmentEvidence?.availability === 'AVAILABLE' ? live.foreignInvestmentEvidence.value : null;
    const foreignFactoryDelta = Math.max(0, finite(foreignInvestment?.newlyCommissionedForeignFundedFactoryCount) ?? 0);
    const investmentIndexPrior = finite(priorProgression?.investmentActivityIndex);
    const projectIndexStep = finite(rules.investmentIndexPointsPerCompletedProject) ?? 0.8;
    const maxInvestmentIndex = finite(rules.maximumInvestmentActivityIndex) ?? 250;
    const foreignInvestmentIndexStep = finite(rules.foreignInvestmentIndexPointsPerCommissionedFactory) ?? projectIndexStep;
    const allInvestmentSteps = projectDelta + foreignFactoryDelta;
    const investmentIndexChange = projectDelta * projectIndexStep + foreignFactoryDelta * foreignInvestmentIndexStep;
    const investmentActivityIndex = grossCapitalFormationPctGdp !== null
      ? Math.min(maxInvestmentIndex, (investmentIndexPrior ?? 100) + investmentIndexChange)
      : (projects || foreignInvestment ? Math.min(maxInvestmentIndex, (investmentIndexPrior ?? 100) + investmentIndexChange) : null);
    const investmentStatus = grossCapitalFormationPctGdp !== null
      ? (allInvestmentSteps ? 'SOURCE_BASELINE_PLUS_RECORDED_PROJECT_AND_FOREIGN_INVESTMENT_ACTIVITY' : 'SOURCE_BASELINE_ONLY')
      : (allInvestmentSteps ? 'PROJECT_AND_FDI_FACTORY_COUNT_PROXY_ONLY_NO_MONETARY_CAPEX' : 'UNOBSERVED');
    const domesticInvestmentContributionPp = grossCapitalFormationPctGdp !== null && projectDelta > 0 && years > 0
      ? Math.min(maxGrowthPp, projectDelta * (finite(rules.investmentGrowthPpPerCompletedProject) ?? 0.04) / years)
      : null;
    const foreignInvestmentCapexUsd = finite(foreignInvestment?.newlyCommissionedForeignInvestmentCapexUsd);
    const foreignInvestmentContributionPp = foreignInvestmentCapexUsd !== null && baseGdp !== null && baseGdp > 0
      ? Math.min(maxGrowthPp, Math.max(0, foreignInvestmentCapexUsd / baseGdp *
        (finite(rules.foreignInvestmentGrowthSensitivity) ?? 0.12)))
      : (foreignFactoryDelta > 0 && years > 0
        ? Math.min(maxGrowthPp, foreignFactoryDelta * (finite(rules.foreignInvestmentGrowthPpPerCommissionedFactory) ?? 0.04) / years)
        : null);
    const investmentParts = [domesticInvestmentContributionPp, foreignInvestmentContributionPp].filter(value => value !== null);
    const investmentContributionPp = investmentParts.length
      ? Math.max(0, Math.min(maxGrowthPp, investmentParts.reduce((sum, value) => sum + value, 0))) : null;
    const tariffPct = finite(diplomacy?.importTariffPct);
    const tariffInflationPp = tariffPct === null ? null :
      Math.max(0, Math.min(finite(rules.maximumTariffInflationPp) ?? 2, tariffPct * (finite(rules.tariffInflationSensitivity) ?? 0.025)));
    const warExposure = diplomacy ? (finite(diplomacy.tradeDisruptionCountryCount) ??
      (diplomacy.warCountryCount + diplomacy.sanctionedCountryCount)) : null;
    const warInflationPp = warExposure === null ? null :
      Math.min(finite(rules.maximumWarInflationPp) ?? 1.5, warExposure * (finite(rules.warInflationPpPerCountry) ?? 0.08));
    const producerNow = currentMetric('producerCostIndex');
    const producerBefore = finite(priorLive?.producerCostIndex?.value);
    const producerCostGrowthPct = producerNow !== null && producerBefore !== null && producerBefore > 0 && years > 0
      ? (Math.log(producerNow / producerBefore) / years) * 100 : null;
    const producerCostInflationPp = producerCostGrowthPct === null ? null :
      Math.max(-1, Math.min(3, producerCostGrowthPct * (finite(rules.producerCostInflationSensitivity) ?? 0.25)));
    const baseGrowthParts = [industryContributionPp, tradeContributionPp, investmentContributionPp].filter(value => value !== null);
    const totalGrowthContributionPp = baseGrowthParts.length
      ? Math.max(-maxGrowthPp, Math.min(maxGrowthPp, baseGrowthParts.reduce((sum, value) => sum + value, 0))) : null;
    const projectedGrowth = baseGrowth === null ? null : Math.max(
      finite(rules.minimumProjectedGrowthPct) ?? -25,
      Math.min(finite(rules.maximumProjectedGrowthPct) ?? 25, baseGrowth + (totalGrowthContributionPp || 0))
    );
    const gdpProjectionUsd = baseGdp === null || baseGdp <= 0 || projectedGrowth === null
      ? null : baseGdp * Math.pow(Math.max(0.01, 1 + projectedGrowth / 100), years);
    const outputIndexPrior = finite(priorProgression?.industrialOutputIndex);
    const industrialOutputIndex = outputNow && Object.keys(outputNow).length
      ? (outputIndexPrior === null ? 100 : industrialOutputGrowthPct === null ? outputIndexPrior :
        outputIndexPrior * Math.pow(Math.max(0.01, 1 + industrialOutputGrowthPct / 100), years))
      : null;
    const inflParts = [tariffInflationPp, warInflationPp, producerCostInflationPp].filter(value => value !== null);
    const inflationContributionPp = inflParts.length
      ? Math.max(-3, Math.min(4, inflParts.reduce((sum, value) => sum + value, 0))) : null;
    const inflationProjectionPct = baseInflation === null ? null :
      Math.max(0, Math.min(finite(rules.maximumProjectedInflationPct) ?? 100,
        baseInflation + (inflationContributionPp || 0)));
    const unemploymentSensitivity = finite(rules.unemploymentGrowthSensitivity) ?? 0.12;
    const unemploymentChangePp = baseUnemployment === null || projectedGrowth === null || baseGrowth === null
      ? null : Math.max(-finite(rules.maximumAnnualUnemploymentChangePp) || -2,
        Math.min(finite(rules.maximumAnnualUnemploymentChangePp) || 2,
          -(projectedGrowth - baseGrowth) * unemploymentSensitivity * years));
    const unemploymentProjectionPct = baseUnemployment === null ? null :
      Math.max(0, Math.min(100, baseUnemployment + (unemploymentChangePp || 0)));
    const status = baseGdp !== null && baseGrowth !== null ? 'PROGRESSION_CALIBRATED' :
      (industrialOutputGrowthPct !== null || tradeContributionPp !== null || foreignInvestmentContributionPp !== null ? 'PARTIAL_EVIDENCE_MODEL' : 'BASELINE_ONLY_OR_UNOBSERVED');
    return {
      status, modelVersion: String(runtime.rules.modelVersion || VERSION),
      interval: { fromTurn: finite(previous?.lastProcessedTurn) ?? Math.max(0, turn - 1), toTurn: turn, elapsedTurns, elapsedYears: years },
      gdpBaselineUsd: baseGdp, gdpProjectionUsd, gdpGrowthBaselinePct: baseGrowth, gdpGrowthProjectionPct: projectedGrowth,
      totalGrowthContributionPp, industryContributionPp,
      industrialOutputGrowthPct, industrialOutputIndex,
      tradeBalanceToGdpAnnualizedPct: tradeBalanceToGdpPct, tradeGrowthContributionPp: tradeContributionPp,
      investmentBaselineGrossCapitalFormationPctGdp: grossCapitalFormationPctGdp,
      investmentActivityIndex, investmentProgressionStatus: investmentStatus,
      foreignInvestmentGrowthContributionPp: foreignInvestmentContributionPp,
      foreignInvestmentEvidence: foreignInvestment ? clone(foreignInvestment) : null,
      inflationBaselinePct: baseInflation, inflationProjectionPct, inflationContributionPp,
      unemploymentBaselinePct: baseUnemployment, unemploymentProjectionPct, unemploymentChangePp,
      observedPolicy: diplomacy ? clone(diplomacy) : null,
      policyEffects: {
        tradePolicyFactor, foreignPolicyFactor, playerRelationFactor, policyAccessMultiplier,
        authority: 'GLOBAL_RULESET_POLICY_MULTIPLIERS_APPLIED_TO_OBSERVED_COUNTRY_POLICY'
      },
      evidenceAvailability: {
        gdp: baseGdp === null ? 'UNOBSERVED' : 'AVAILABLE',
        gdpGrowth: baseGrowth === null ? 'UNOBSERVED' : 'AVAILABLE',
        industrialOutput: outputNow === null ? 'UNOBSERVED' : 'AVAILABLE',
        settledTrade: tradeEvidence ? 'AVAILABLE' : 'UNOBSERVED',
        grossCapitalFormation: grossCapitalFormationPctGdp === null ? 'UNOBSERVED' : 'AVAILABLE',
        foreignInvestment: foreignInvestment ? 'AVAILABLE' : 'UNOBSERVED',
        inflation: baseInflation === null ? 'UNOBSERVED' : 'AVAILABLE',
        unemployment: baseUnemployment === null ? 'UNOBSERVED' : 'AVAILABLE'
      },
      authority: 'EVIDENCE_BACKED_MODELLED_PROJECTION_NOT_OFFICIAL_NATIONAL_ACCOUNTS'
    };
  }

  function deriveAutonomousEconomicDecisions(root, profile, countryId, baseline, liveActivity, progression, turn) {
    const resource = countryRecord(root, 'resource', profile, countryId) || {};
    const finance = countryRecord(root, 'finance', profile, countryId) || {};
    const economy = countryRecord(root, 'economy', profile, countryId) || {};
    const diplomacy = liveActivity?.diplomaticPolicyContext?.availability === 'AVAILABLE' ? liveActivity.diplomaticPolicyContext.value : null;
    const outputRows = liveActivity?.industrialOutputByResourceUnit?.availability === 'AVAILABLE'
      ? (liveActivity.industrialOutputByResourceUnit.value?.rows || {}) : {};
    const infl = finite(progression?.inflationProjectionPct ?? progression?.inflationBaselinePct);
    const growth = finite(progression?.gdpGrowthProjectionPct ?? progression?.gdpGrowthBaselinePct);
    const unemp = finite(progression?.unemploymentProjectionPct ?? progression?.unemploymentBaselinePct);
    const netTrade = finite(liveActivity?.settledTradeActivity?.value?.netTradeValueUsd);
    const treasuryAvail = finite(finance?.available ?? finance?.omegaFinance?.treasuryBalanceUsd);

    let fiscalStance = 'UNOBSERVED';
    if (infl !== null || growth !== null || unemp !== null) {
      if (infl !== null && infl > 8) fiscalStance = 'INFLATION_CONTAINMENT_TIGHTENING';
      else if ((growth !== null && growth < 1.5) || (unemp !== null && unemp > 8)) fiscalStance = 'COUNTER_CYCLICAL_INVESTMENT_STIMULUS';
      else fiscalStance = 'BALANCED_EXPANSION';
    }

    const tariffCurrent = finite(diplomacy?.importTariffPct);
    let recommendedTariffPct = null;
    if (tariffCurrent !== null) {
      const delta = fiscalStance === 'INFLATION_CONTAINMENT_TIGHTENING' ? -2 :
        (netTrade !== null && netTrade < 0 ? 1.5 : 0);
      recommendedTariffPct = Number(Math.max(0, Math.min(35, tariffCurrent + delta)).toFixed(2));
    }

    const productionDirectives = [];
    const tradeDirectives = [];
    const demandApi = g.OmegaResourceNationalDemandRuntime || g.Omega?.ResourceNationalDemandRuntime;
    let demandEval = null;
    try {
      if (demandApi && typeof demandApi.evaluateDemand === 'function') {
        demandEval = demandApi.evaluateDemand(countryId);
      }
    } catch (_) {}

    const demandRows = Array.isArray(demandEval?.profiles) ? demandEval.profiles : [];
    for (const row of demandRows) {
      if (!row?.resourceId) continue;
      const deficit = finite(row.deficit ?? row.unmetDemand);
      const surplus = finite(row.surplus);
      if (deficit !== null && deficit > 1e-6 && tradeDirectives.length < 5) {
        tradeDirectives.push({
          action: 'IMPORT_DEFICIT_COVERAGE',
          resourceId: row.resourceId,
          targetQuantity: Number(deficit.toFixed(4)),
          reason: 'DOMESTIC_DEMAND_DEFICIT_OBSERVED'
        });
        if (productionDirectives.length < 5) {
          productionDirectives.push({
            action: 'EXPAND_DOMESTIC_CAPACITY',
            resourceId: row.resourceId,
            targetAnnualGap: Number(deficit.toFixed(4)),
            reason: 'REDUCE_STRUCTURAL_IMPORT_DEPENDENCY'
          });
        }
      } else if (surplus !== null && surplus > 1e-6 && tradeDirectives.length < 5) {
        tradeDirectives.push({
          action: 'EXPORT_VERIFIED_SURPLUS',
          resourceId: row.resourceId,
          targetQuantity: Number((surplus * 0.25).toFixed(4)),
          reason: 'VERIFIED_SURPLUS_WITH_FOREIGN_MARKET_ELIGIBILITY'
        });
      }
    }

    const activeOutputKeys = Object.keys(outputRows);
    if (!productionDirectives.length && activeOutputKeys.length && treasuryAvail !== null && treasuryAvail > 0) {
      const topOut = outputRows[activeOutputKeys[0]];
      productionDirectives.push({
        action: 'MAINTAIN_OR_SCALE_FACTORY_UTILIZATION',
        resourceId: topOut.resourceId,
        observedOutput: topOut.quantity,
        unit: topOut.unit,
        reason: 'ACTIVE_INDUSTRIAL_OUTPUT_OBSERVED'
      });
    }

    const cap = finite(economy?.productionCapacity);
    const completedProjects = finite(liveActivity?.autonomousProjectStatusCounts?.value?.completed) ?? 0;
    const investmentBudgetRatio = fiscalStance === 'COUNTER_CYCLICAL_INVESTMENT_STIMULUS' ? 0.14 :
      (fiscalStance === 'INFLATION_CONTAINMENT_TIGHTENING' ? 0.06 : 0.10);

    return {
      status: (fiscalStance !== 'UNOBSERVED' || productionDirectives.length || tradeDirectives.length) ? 'PLANNED' : 'UNOBSERVED',
      turn,
      countryId,
      fiscalStance,
      targetPublicInvestmentShare: treasuryAvail !== null ? investmentBudgetRatio : null,
      observedProductionCapacity: cap,
      completedProjectsCount: completedProjects,
      recommendedTariffPct,
      productionDirectives: productionDirectives.slice(0, 5),
      tradeDirectives: tradeDirectives.slice(0, 5),
      autonomousExecutionMode: 'NON_MUTATING_CHECKPOINT_RECOMMENDATION_UNLESS_EXPLICITLY_DISPATCHED',
      authority: 'EVIDENCE_BACKED_NPC_AUTONOMOUS_POLICY_PLAN'
    };
  }

  function evaluateAutonomousActions(countryValue, context = {}) {
    const countryId = canonicalIso3(countryValue);
    if (!countryId) return { status: 'SKIPPED', reason: 'COUNTRY_ID_INVALID' };
    const root = rootState(context);
    if (!isObject(root)) return { status: 'DEFERRED', reason: 'AUTHORITATIVE_WORLD_STATE_UNAVAILABLE', countryId };
    if (isPlayerCountry(countryId, root)) return { status: 'SKIPPED', reason: 'PLAYER_COUNTRY_REMAINS_PLAYER_CONTROLLED', countryId };
    const profile = findProfile(countryId);
    if (!profile) return { status: 'DEFERRED', reason: 'COUNTRY_FINANCE_PROFILE_UNAVAILABLE', countryId };
    if (!runtime.ready) return { status: 'DEFERRED', reason: 'NPC_MACRO_RUNTIME_NOT_READY', countryId };
    const turn = currentTurn(context);
    const previous = readPath(root, profile, countryId, runtime.rules.persistence.statePath);
    const baseline = buildBaseline(countryId, profile);
    const previousTurn = finite(previous?.lastProcessedTurn) ?? Math.max(0, turn - 1);
    const liveActivity = buildLiveActivity(root, profile, countryId, baseline, previousTurn, turn);
    const progression = deriveProgression(baseline, liveActivity, previous, turn, context.stepDurationMs);
    return deriveAutonomousEconomicDecisions(root, profile, countryId, baseline, liveActivity, progression, turn);
  }

  function applyAutonomousEconomicDecisions(countryValue, options = {}) {
    const plan = evaluateAutonomousActions(countryValue, options);
    if (!plan || plan.status !== 'PLANNED') return plan;
    if (options.execute !== true) return Object.assign({}, plan, { executed: false, dispatchedActions: [] });
    const tradeApi = g.OmegaGlobalTrade || g.Omega?.GlobalTrade;
    const dispatchedActions = [];
    if (tradeApi && typeof tradeApi.createRequest === 'function') {
      for (const dir of plan.tradeDirectives || []) {
        if (dir.action !== 'IMPORT_DEFICIT_COVERAGE' || !dir.targetQuantity || !dir.targetCountryId) continue;
        try {
          const res = tradeApi.createRequest(plan.countryId, {
            resourceId: dir.resourceId,
            quantity: dir.targetQuantity,
            targetCountryId: dir.targetCountryId,
            source: 'NPC_AUTONOMOUS_MACRO_DECISION'
          });
          dispatchedActions.push({ action: dir.action, resourceId: dir.resourceId, result: res });
        } catch (_) {}
      }
    }
    return Object.assign({}, plan, { executed: true, dispatchedActions });
  }

  function checkpointHandler(command, context) {
    const payload = command?.payload || {};
    const countryId = canonicalIso3(context?.countryId || payload.countryId);
    const checkpoint = payload.checkpoint;
    if (!countryId || !runtime.coreCountryIds.has(countryId) || !isObject(checkpoint) || checkpoint.countryId !== countryId) {
      return { accepted: false, reason: 'NPC_MACRO_CHECKPOINT_COUNTRY_OR_PAYLOAD_INVALID' };
    }
    const current = context.stateTransaction.get(runtime.rules.persistence.statePath);
    if (isObject(current) && finite(current.lastProcessedTurn) !== null && current.lastProcessedTurn >= checkpoint.lastProcessedTurn) {
      return { accepted: true, duplicate: true, noStateChangeAccepted: true, reason: 'COUNTRY_TURN_ALREADY_CHECKPOINTED' };
    }
    context.stateTransaction.set(runtime.rules.persistence.statePath, checkpoint);
    return { accepted: true, stateMutationAuthority: 'OMEGA_MINISTRY_STATE_TRANSACTION', countryId, lastProcessedTurn: checkpoint.lastProcessedTurn };
  }

  function registerIntegrations() {
    const interop = g.Omega?.MinistryInteroperability || g.OmegaMinistryInteroperability || null;
    const simulation = g.Omega?.Simulation || g.Omega?.SimulationRuntime || null;
    if (!interop || typeof interop.registerCommandHandler !== 'function' ||
        typeof interop.dispatchCommand !== 'function') {
      throw new Error('NPC_MACRO_MINISTRY_INTEROPERABILITY_UNAVAILABLE');
    }
    if (!simulation || typeof simulation.registerTurnFinalizer !== 'function') {
      throw new Error('NPC_MACRO_AUTHORITATIVE_TURN_FINALIZER_UNAVAILABLE');
    }
    if (!runtime.commandHandlerRegistered) {
      interop.registerCommandHandler(runtime.rules.persistence.commandType, runtime.rules.persistence.ownerMinistry, checkpointHandler);
      runtime.commandHandlerRegistered = true;
    }
    if (!runtime.unregisterWorldFinalizer) {
      runtime.unregisterWorldFinalizer = simulation.registerTurnFinalizer(
        WORLD_FINALIZER_ID,
        processWorldTurn,
        { priority: finite(runtime.rules.worldMacro?.finalizerPriority) ?? 60 }
      );
    }
  }

  async function processCountry(countryValue, context = {}) {
    if (!runtime.ready) {
      runtime.deferredCountries += 1;
      return { status: 'DEFERRED', reason: 'NPC_MACRO_RUNTIME_NOT_READY' };
    }
    const countryId = canonicalIso3(countryValue);
    if (!countryId || !runtime.coreCountryIds.has(countryId)) {
      runtime.skippedCountries += 1;
      return { status: 'SKIPPED', reason: 'COUNTRY_NOT_IN_CORE_GAME_ROSTER' };
    }
    const root = rootState(context);
    if (!isObject(root)) {
      runtime.deferredCountries += 1;
      return { status: 'DEFERRED', reason: 'AUTHORITATIVE_WORLD_STATE_UNAVAILABLE', countryId };
    }
    if (isPlayerCountry(countryId, root)) {
      runtime.skippedCountries += 1;
      return { status: 'SKIPPED', reason: 'PLAYER_COUNTRY_REMAINS_PLAYER_CONTROLLED', countryId };
    }
    const profile = findProfile(countryId);
    if (!profile) {
      runtime.deferredCountries += 1;
      return { status: 'DEFERRED', reason: 'COUNTRY_FINANCE_PROFILE_UNAVAILABLE', countryId };
    }
    const turn = currentTurn(context);
    const previous = readPath(root, profile, countryId, runtime.rules.persistence.statePath);
    if (isObject(previous) && finite(previous.lastProcessedTurn) !== null && previous.lastProcessedTurn >= turn) {
      return { status: 'ALREADY_PROCESSED', countryId, turn, fingerprint: previous.sourceFingerprint || null };
    }

    const baseline = buildBaseline(countryId, profile);
    const previousTurn = finite(previous?.lastProcessedTurn) ?? Math.max(0, turn - 1);
    const liveActivity = buildLiveActivity(root, profile, countryId, baseline, previousTurn, turn);
    const progression = deriveProgression(baseline, liveActivity, previous, turn, context.stepDurationMs);
    const autonomousPolicyPlan = deriveAutonomousEconomicDecisions(root, profile, countryId, baseline, liveActivity, progression, turn);
    const baselineFingerprint = fingerprint(baseline);
    const sourceFingerprint = fingerprint({ baseline, liveActivity, progression, autonomousPolicyPlan, modelVersion: runtime.rules.modelVersion });
    const history = Array.isArray(previous?.snapshots) ? previous.snapshots.slice() : [];
    const previousSnapshot = history.length ? history[history.length - 1] : null;
    const snapshot = {
      turn,
      sourceFingerprint,
      liveActivity: clone(liveActivity),
      progression: clone(progression),
      autonomousPolicyPlan: clone(autonomousPolicyPlan),
      deltasFromPrevious: buildDeltas(previousSnapshot?.liveActivity, liveActivity)
    };
    const historyLimit = Math.max(1, Math.floor(finite(runtime.rules.persistence.historyLimit) ?? 24));
    history.push(snapshot);
    const checkpoint = {
      schemaVersion: finite(runtime.rules.schemaVersion) ?? 1,
      modelVersion: String(runtime.rules.modelVersion || VERSION),
      countryId,
      lastProcessedTurn: turn,
      sourceFingerprint,
      baselineFingerprint,
      baseline,
      liveActivity,
      progression,
      autonomousPolicyPlan,
      snapshots: history.slice(-historyLimit),
      provenance: {
        rosterManifest: runtime.rules.roster.manifestPath,
        rosterScope: runtime.manifest.scope || null,
        baselineRegistry: runtime.rules.baseline?.source || null,
        baselineMetadata: clone(runtime.profileMetadata?.provenance || {}),
        lastCheckpointAuthority: 'OMEGA_NPC_NATIONAL_MACRO_ECONOMY_RUNTIME',
        progressionStatus: progression.status,
        progressionAuthority: progression.authority,
        progressionModelVersion: progression.modelVersion
      }
    };
    const interop = g.Omega?.MinistryInteroperability || g.OmegaMinistryInteroperability;
    const commandId = 'NPC-MACRO-CHECKPOINT-' + countryId + '-T' + turn;
    const ownerMinistry = runtime.rules.persistence.ownerMinistry;
    const commandType = runtime.rules.persistence.commandType;
    const result = interop.dispatchCommand(ownerMinistry, commandType, countryId, { countryId, checkpoint }, {
      turn,
      commandId,
      commandType,
      ownerMinistry,
      correlationId: commandId,
      provenance: { source: HANDLER_ID, modelVersion: runtime.rules.modelVersion }
    });
    if (result?.status !== 'APPLIED') {
      runtime.failedCountries += 1;
      return { status: 'FAILED', reason: result?.reason || result?.result?.reason || result?.status || 'NPC_MACRO_CHECKPOINT_COMMIT_FAILED', countryId, turn };
    }
    runtime.processedCountries += 1;
    runtime.macroProgressedCountries += progression.status === 'PROGRESSION_CALIBRATED' || progression.status === 'PARTIAL_EVIDENCE_MODEL' ? 1 : 0;
    runtime.lastProcessedTurn = turn;
    runtime.lastProgressionTurn = turn;
    runtime.lastProgressionStatus = progression.status;
    return { status: 'CHECKPOINTED', countryId, turn, sourceFingerprint, baselineMetricCount: Object.keys(baseline.metrics).length, liveSignalCount: Object.keys(liveActivity).length, progressionStatus: progression.status, commandId };
  }


  function getWorldMacroState(root, create = true) {
    if (!isObject(root)) return null;
    if (!isObject(root.simulation)) {
      if (!create) return null;
      root.simulation = {};
    }
    let state = root.simulation[WORLD_STATE_KEY];
    if (!isObject(state)) {
      if (!create) return null;
      state = {
        schemaVersion: 1,
        modelVersion: 'OMEGA_WORLD_MACRO_MODEL_V2',
        lastProcessedTurn: null,
        activeEvents: {},
        eventHistory: [],
        seenEventIds: [],
        commodityPriceBaselines: {},
        commodityIndices: {},
        commodityEvents: [],
        countrySchedule: { schemaVersion: 1, cycleDays: 12, rosterSignature: null, initialTurn: null, countries: {} },
        lastResult: null
      };
      root.simulation[WORLD_STATE_KEY] = state;
    }
    if (!isObject(state.activeEvents)) state.activeEvents = {};
    if (!Array.isArray(state.eventHistory)) state.eventHistory = [];
    if (!Array.isArray(state.seenEventIds)) state.seenEventIds = [];
    if (!isObject(state.commodityPriceBaselines)) state.commodityPriceBaselines = {};
    if (!isObject(state.commodityIndices)) state.commodityIndices = {};
    if (!Array.isArray(state.commodityEvents)) state.commodityEvents = [];
    if (!isObject(state.countrySchedule)) state.countrySchedule = {
      schemaVersion: 1, cycleDays: 12, rosterSignature: null, initialTurn: null, countries: {}
    };
    if (!isObject(state.countrySchedule.countries)) state.countrySchedule.countries = {};
    return state;
  }

  function weightedEconomicScore(countryProfile) {
    const indicators = countryProfile?.indicators || {};
    let total = 0, scoredWeight = 0, observedWeight = 0;
    const coverage = {};
    for (const [indicatorId, row] of Object.entries(indicators)) {
      const availability = row?.availability;
      const scoreUsable = availability === 'AVAILABLE';
      const score = scoreUsable ? finite(row.score) : null;
      const weight = Math.max(0, finite(row?.weight) ?? 0);
      const observedCoveragePct = clamp(finite(row?.coveragePct) ??
        (availability === 'AVAILABLE' ? 100 : 0), 0, 100);
      coverage[indicatorId] = {
        score,
        weight,
        availability: availability === 'ESTIMATED' ? 'ESTIMATED' : (score === null ? 'UNOBSERVED' : 'AVAILABLE'),
        availableComponentCount: finite(row?.availableComponentCount) ?? 0,
        estimatedComponentCount: finite(row?.estimatedComponentCount) ?? 0,
        expectedComponentCount: finite(row?.expectedComponentCount) ?? 0,
        coveragePct: observedCoveragePct,
        estimation: row?.estimation ? clone(row.estimation) : null
      };
      if (score === null || weight <= 0) continue;
      total += score * weight;
      scoredWeight += weight;
      observedWeight += weight * observedCoveragePct / 100;
    }
    return {
      score: scoredWeight > 0 ? Number((total / scoredWeight).toFixed(4)) : null,
      availableWeight: Number(scoredWeight.toFixed(4)),
      expectedWeight: 100,
      coveragePct: Number(observedWeight.toFixed(2)),
      indicators: coverage
    };
  }

  function readWorldReference(countryProfile, metricId) {
    const row = countryProfile?.referenceMetrics?.[metricId];
    if (!isObject(row) || row.availability === 'UNOBSERVED') return null;
    return finite(row.value);
  }

  function economicRisk(countryProfile, scoreResult) {
    const parts = [];
    const add = (metricId, value, weight, transform) => {
      const number = finite(value);
      if (number === null) return;
      parts.push({ metricId, risk: Number(clamp(transform(number)).toFixed(4)), weight });
    };
    add('inflationPct', readWorldReference(countryProfile, 'inflationPct'), 20,
      value => Math.abs(value - 2.5) / 30 * 100);
    add('publicDebtToGdpPct', readWorldReference(countryProfile, 'publicDebtToGdpPct'), 25,
      value => value / 150 * 100);
    add('unemploymentRatePct', readWorldReference(countryProfile, 'unemploymentRatePct'), 15,
      value => value / 25 * 100);
    add('fxReservesToGdpPct', readWorldReference(countryProfile, 'fxReservesToGdpPct'), 15,
      value => 100 - value * 5);
    add('tradeBalanceToGdpPct', readWorldReference(countryProfile, 'tradeBalanceToGdpPct'), 10,
      value => Math.max(0, -value) / 20 * 100);
    const politicalScore = finite(scoreResult?.indicators?.politicalSecurityStability?.score);
    if (politicalScore !== null) parts.push({
      metricId: 'politicalSecurityStability', risk: 100 - politicalScore, weight: 15
    });
    const totalWeight = parts.reduce((sum, item) => sum + item.weight, 0);
    const riskScore = totalWeight > 0
      ? Number((parts.reduce((sum, item) => sum + item.risk * item.weight, 0) / totalWeight).toFixed(2))
      : null;
    const level = riskScore === null ? 'UNOBSERVED' :
      riskScore >= 80 ? 'CRITICAL' :
        riskScore >= 60 ? 'HIGH' :
          riskScore >= 40 ? 'MODERATE' :
            riskScore >= 20 ? 'LOW' : 'VERY_LOW';
    return {
      score: riskScore,
      availableWeight: totalWeight,
      expectedWeight: 100,
      coveragePct: Number(totalWeight.toFixed(2)),
      components: parts,
      level
    };
  }

  function getWorldProfileMetrics(countryId, countryProfile) {
    const cached = runtime.worldProfileMetricsByIso3.get(countryId);
    if (cached && cached.profile === countryProfile) return cached;
    const score = weightedEconomicScore(countryProfile);
    const risk = economicRisk(countryProfile, score);
    const metrics = { profile: countryProfile, score, risk };
    runtime.worldProfileMetricsByIso3.set(countryId, metrics);
    runtime.worldProfileMetricCalculations += 1;
    return metrics;
  }

  function marketCommodityDefinitions() {
    return {
      crudeOil: ['crude_oil'],
      naturalGas: ['natural_gas'],
      food: ['rice', 'wheat', 'corn'],
      industrialMetals: ['copper', 'iron_ore', 'bauxite', 'steel'],
      fertilizers: ['phosphate', 'potash'],
      criticalIndustrialInputs: ['lithium', 'cobalt', 'rare_earth', 'nickel']
    };
  }

  function updateCommodityIndices(worldState, turn) {
    const market = g.OmegaGlobalMarket || g.Omega?.GlobalMarket || null;
    const definitions = marketCommodityDefinitions();
    const previous = worldState.commodityIndices || {};
    const next = {};
    let observedProductCount = 0;
    for (const [groupId, productIds] of Object.entries(definitions)) {
      const products = [];
      for (const productId of productIds) {
        let quote = null;
        try { quote = market?.quote?.(productId) || null; } catch (_) {}
        const price = quote?.status === 'CLEARED' ? finite(quote.clearingPriceUsd) : null;
        if (price === null || price <= 0) continue;
        observedProductCount += 1;
        if (!finite(worldState.commodityPriceBaselines[productId]) ||
            finite(worldState.commodityPriceBaselines[productId]) <= 0) {
          worldState.commodityPriceBaselines[productId] = price;
        }
        const baseline = finite(worldState.commodityPriceBaselines[productId]);
        if (baseline === null || baseline <= 0) continue;
        products.push({
          productId,
          priceUsd: Number(price.toFixed(8)),
          baselinePriceUsd: Number(baseline.toFixed(8)),
          index: Number((price / baseline * 100).toFixed(4)),
          quoteStatus: quote.status,
          settlementAuthority: quote.settlementAuthority || 'PRICE_DISCOVERY_ONLY'
        });
      }
      const index = products.length
        ? Number((products.reduce((sum, row) => sum + row.index, 0) / products.length).toFixed(4))
        : null;
      const priorIndex = finite(previous[groupId]?.index);
      const changePct = index !== null && priorIndex !== null && priorIndex > 0
        ? Number(((index / priorIndex - 1) * 100).toFixed(4)) : null;
      next[groupId] = {
        index,
        changePct,
        status: index === null ? 'UNOBSERVED' : 'OBSERVED_ORDERBOOK_CLEARED_QUOTES',
        productCount: products.length,
        products,
        turn
      };
      if (index !== null && changePct !== null && Math.abs(changePct) >= 5) {
        const direction = changePct > 0 ? 'UP' : 'DOWN';
        const eventId = 'GLOBAL-COMMODITY-' + groupId.toUpperCase() + '-' + direction + '-T' + turn;
        if (!worldState.seenEventIds.includes(eventId)) {
          worldState.commodityEvents.push({
            eventId,
            eventType: 'GLOBAL_COMMODITY_PRICE_SHOCK',
            groupId,
            direction,
            changePct,
            index,
            startTurn: turn,
            expiresAtTurn: turn + 7,
            status: 'ACTIVE',
            affectedCountryIds: [],
            countryExposureStatus: 'UNOBSERVED_NO_VERIFIED_COMMODITY_LEVEL_IMPORT_EXPORT_SHARES'
          });
          worldState.seenEventIds.push(eventId);
        }
      }
    }
    worldState.commodityIndices = next;
    worldState.commodityEvents = worldState.commodityEvents
      .filter(row => row && row.status === 'ACTIVE' && finite(row.expiresAtTurn) >= turn)
      .slice(-64);
    worldState.seenEventIds = worldState.seenEventIds.slice(-512);
    return {
      groupCount: Object.keys(definitions).length,
      observedGroupCount: Object.values(next).filter(row => row.status === 'OBSERVED_ORDERBOOK_CLEARED_QUOTES').length,
      observedProductCount,
      commodityEvents: worldState.commodityEvents.length
    };
  }

  function relationshipTension(relation) {
    if (!isObject(relation)) return null;
    if (relation.war_state === true || String(relation.status || '').toUpperCase() === 'WAR') {
      return {
        score:100, relationshipStrength:0, politicalPressure:true, militarySupport:true,
        borderTension:finite(relation.border_tension), militaryThreat:finite(relation.military_threat),
        activeEscalationSignals:['WAR_STATE']
      };
    }
    if (relation.sanctions === true || relation.embargo === true) {
      return {
        score:75, relationshipStrength:0, politicalPressure:true, militarySupport:false,
        borderTension:finite(relation.border_tension), militaryThreat:finite(relation.military_threat),
        activeEscalationSignals:['SANCTIONS_OR_EMBARGO']
      };
    }
    const normalized = value => {
      const n = finite(value);
      if (n === null) return null;
      return clamp(n > 1 ? n / 100 : n, 0, 1);
    };
    const relationshipParts = [
      ['overall',0.35], ['trust',0.20], ['trade',0.35], ['political',0.10]
    ].map(([key,weight]) => ({ key, value:normalized(relation[key]), weight }))
      .filter(row => row.value !== null);
    if (!relationshipParts.length &&
        finite(relation.border_tension) === null &&
        finite(relation.military_threat) === null) return null;
    const totalRelationshipWeight = relationshipParts.reduce((sum,row)=>sum+row.weight,0);
    const relationshipStrength = totalRelationshipWeight > 0
      ? relationshipParts.reduce((sum,row)=>sum+row.value*row.weight,0)/totalRelationshipWeight
      : null;
    const border = normalized(relation.border_tension);
    const militaryThreat = normalized(relation.military_threat);
    const tensionParts = [];
    if (relationshipStrength !== null) tensionParts.push({value:1-relationshipStrength,weight:0.45});
    if (border !== null) tensionParts.push({value:border,weight:0.35});
    if (militaryThreat !== null) tensionParts.push({value:militaryThreat,weight:0.20});
    const totalWeight = tensionParts.reduce((sum,row)=>sum+row.weight,0);
    if (!totalWeight) return null;
    const modifiers = Array.isArray(relation.active_modifiers) ? relation.active_modifiers : [];
    const activeEscalationSignals = modifiers.map(row => String(row?.type || '').toUpperCase())
      .filter(type => /BORDER|DISPUTE|MOBIL|DEPLOY|ESCALAT|THREAT/.test(type)).slice(0,8);
    const modifierPressure = Math.min(10, activeEscalationSignals.length * 2.5);
    const score = Number(clamp(
      tensionParts.reduce((sum,row)=>sum+row.value*row.weight,0)/totalWeight*100 + modifierPressure,
      0,100
    ).toFixed(4));
    const political = normalized(relation.political);
    const politicalPressure = political !== null && political <= 0.25;
    const militarySupport = (militaryThreat !== null && militaryThreat >= 0.70) ||
      activeEscalationSignals.some(type => /MOBIL|DEPLOY/.test(type));
    return {
      score,
      relationshipStrength: relationshipStrength === null ? null : Number((relationshipStrength*100).toFixed(4)),
      politicalPressure,
      militarySupport,
      borderTension: finite(relation.border_tension),
      militaryThreat: finite(relation.military_threat),
      activeEscalationSignals
    };
  }

  function tensionEventType(tension) {
    if (tension.score >= 85 && tension.politicalPressure && tension.militarySupport) return 'MILITARY_CONFLICT_RISK';
    if (tension.score >= 85) return 'SEVERE_REGIONAL_TENSION';
    if (tension.score >= 70) return 'REGIONAL_CONFLICT_RISK';
    if (tension.score >= 50) return 'BORDER_CRISIS_RISK';
    if (tension.score >= 30) return 'DIPLOMATIC_TENSION';
    return null;
  }

  function relationEvents(root) {
    const candidates = new Map();
    const bilateralRows = new Map();
    const foreign = isObject(root?.foreign) ? root.foreign : {};
    for (const [rawCountryId, countryState] of Object.entries(foreign)) {
      const countryId = canonicalIso3(rawCountryId);
      if (!countryId || !runtime.coreCountryIds.has(countryId)) continue;
      const relations = isObject(countryState?.relations) ? countryState.relations : {};
      for (const [rawOtherId, relation] of Object.entries(relations)) {
        if (!isObject(relation)) continue;
        const otherId = canonicalIso3(rawOtherId);
        if (!otherId || otherId === countryId || !runtime.coreCountryIds.has(otherId)) continue;
        const pair = [countryId, otherId].sort();
        for (const [flag, eventType, severity] of [
          ['war_state', 'REGIONAL_WAR', 90],
          ['sanctions', 'BILATERAL_SANCTIONS', 58]
        ]) {
          if (relation[flag] !== true) continue;
          const eventKey = eventType + ':' + pair.join(':');
          if (!candidates.has(eventKey)) candidates.set(eventKey, {
            eventKey,
            eventType,
            sourceCountryIds: pair,
            severity,
            source: 'OBSERVED_FOREIGN_RELATION_STATE',
            tradeAgreementObserved: relation.trade_agreement === true
          });
        }
        if (relation.war_state === true || relation.sanctions === true ||
            relation.embargo === true || String(relation.status || '').toUpperCase() === 'WAR') continue;
        const tension = relationshipTension(relation);
        if (!tension || tension.score < 30) continue;
        const eventKey = 'REGIONAL_TENSION:' + pair.join(':');
        const eventType = tensionEventType(tension);
        const prior = bilateralRows.get(eventKey);
        if (!prior || tension.score > prior.regionalTensionScore) {
          bilateralRows.set(eventKey, {
            eventKey,
            eventType,
            sourceCountryIds: pair,
            severity: tension.score,
            regionalTensionScore: tension.score,
            thresholdBand: tension.score >= 85 ? '85-100' :
              tension.score >= 70 ? '70-84' : tension.score >= 50 ? '50-69' : '30-49',
            politicalEscalationObserved: tension.politicalPressure,
            militaryEscalationObserved: tension.militarySupport,
            militaryConflictEligible: eventType === 'MILITARY_CONFLICT_RISK',
            relationshipStrength: tension.relationshipStrength,
            borderTension: tension.borderTension,
            militaryThreat: tension.militaryThreat,
            activeEscalationSignals: tension.activeEscalationSignals,
            source: 'OBSERVED_BILATERAL_RELATIONS_SCORE'
          });
        }
      }
    }
    for (const [eventKey, event] of bilateralRows.entries()) candidates.set(eventKey,event);
    return candidates;
  }

  function candidateEvents(root, turn, profilesById) {
    const candidates = relationEvents(root);
    for (const countryId of runtime.coreCountryIds) {
      const countryProfile = profilesById.get(countryId);
      if (!countryProfile) continue;
      const { score, risk } = getWorldProfileMetrics(countryId, countryProfile);
      const political = finite(score.indicators?.politicalSecurityStability?.score);
      if (risk.score !== null && risk.score >= 80) {
        const eventKey = 'ECONOMIC_STRESS:' + countryId;
        candidates.set(eventKey, {
          eventKey, eventType: 'NATIONAL_ECONOMIC_STRESS', countryId,
          sourceCountryIds: [countryId], severity: 82,
          source: 'COUNTRY_MACRO_RISK_THRESHOLD'
        });
      }
      if (political !== null && political < 20) {
        const eventKey = 'DOMESTIC_POLITICAL_INSTABILITY:' + countryId;
        candidates.set(eventKey, {
          eventKey, eventType: 'DOMESTIC_POLITICAL_INSTABILITY', countryId,
          sourceCountryIds: [countryId], severity: 78,
          source: 'COUNTRY_POLITICAL_STABILITY_INDICATOR'
        });
      }
    }
    return candidates;
  }

  function reconcileWorldEvents(worldState, candidates, turn) {
    const previous = worldState.activeEvents || {};
    const next = {};
    for (const [eventKey, candidate] of candidates.entries()) {
      const prior = previous[eventKey];
      next[eventKey] = prior && prior.status === 'ACTIVE'
        ? Object.assign({}, prior, {
            lastSeenTurn: turn,
            durationTurns: Math.max(1, turn - prior.startTurn + 1),
            severity: finite(candidate.severity) ?? prior.severity,
            regionalTensionScore: finite(candidate.regionalTensionScore) ?? prior.regionalTensionScore,
            thresholdBand: candidate.thresholdBand || prior.thresholdBand,
            politicalEscalationObserved: candidate.politicalEscalationObserved ?? prior.politicalEscalationObserved,
            militaryEscalationObserved: candidate.militaryEscalationObserved ?? prior.militaryEscalationObserved,
            militaryConflictEligible: candidate.militaryConflictEligible ?? prior.militaryConflictEligible,
            activeEscalationSignals: candidate.activeEscalationSignals || prior.activeEscalationSignals
          })
        : {
            eventId: 'OMEGA-WORLD-EVENT-' + eventKey.replace(/[^A-Z0-9]+/gi, '-') + '-T' + turn,
            eventKey,
            eventType: candidate.eventType,
            sourceCountryIds: clone(candidate.sourceCountryIds || []),
            countryId: candidate.countryId || null,
            severity: finite(candidate.severity) ?? 50,
            regionalTensionScore: finite(candidate.regionalTensionScore),
            thresholdBand: candidate.thresholdBand || null,
            politicalEscalationObserved: candidate.politicalEscalationObserved ?? false,
            militaryEscalationObserved: candidate.militaryEscalationObserved ?? false,
            militaryConflictEligible: candidate.militaryConflictEligible ?? false,
            relationshipStrength: finite(candidate.relationshipStrength),
            borderTension: finite(candidate.borderTension),
            militaryThreat: finite(candidate.militaryThreat),
            activeEscalationSignals: clone(candidate.activeEscalationSignals || []),
            source: candidate.source || 'OBSERVED_WORLD_STATE',
            startTurn: turn,
            lastSeenTurn: turn,
            durationTurns: 1,
            status: 'ACTIVE',
            createdTurn: turn,
            updatedTurn: turn,
            levelShockApplied: false,
            levelShockAuthority: 'NO_VERIFIED_PHYSICAL_DAMAGE_SIGNAL'
          };
      next[eventKey].updatedTurn = turn;
    }
    for (const [eventKey, event] of Object.entries(previous)) {
      if (event?.status !== 'ACTIVE' || Object.prototype.hasOwnProperty.call(next, eventKey)) continue;
      const ended = Object.assign({}, event, {
        status: 'ENDED',
        endedTurn: turn,
        recoveryUntilTurn: event.eventType === 'REGIONAL_WAR' ? turn + 30 : null,
        updatedTurn: turn
      });
      worldState.eventHistory.push(ended);
    }
    worldState.eventHistory = worldState.eventHistory.slice(-256);
    worldState.activeEvents = next;
    return Object.values(next);
  }

  function hasObservedTradeLink(root, countryId, partnerId) {
    const own = countryRecord(root, 'foreign', findProfile(countryId), countryId);
    const relations = isObject(own?.relations) ? own.relations : {};
    const row = relations[partnerId] ||
      Object.entries(relations).find(([key]) => canonicalIso3(key) === partnerId)?.[1] || null;
    return row?.trade_agreement === true;
  }

  function isAdjacentTo(countryProfile, partyId) {
    const borders = Array.isArray(countryProfile?.identity?.borderingIso3)
      ? countryProfile.identity.borderingIso3.map(canonicalIso3).filter(Boolean) : [];
    return borders.includes(partyId);
  }

  function countryEventAdjustment(countryId, countryProfile, worldState, turn, root) {
    let adjustment = 0;
    const subregion = String(countryProfile?.identity?.subregion || '').trim().toLowerCase();
    const active = Object.values(worldState.activeEvents || {});
    for (const event of active) {
      if (!event || event.status !== 'ACTIVE') continue;
      const parties = Array.isArray(event.sourceCountryIds) ? event.sourceCountryIds : [];
      if (event.eventType === 'REGIONAL_WAR' || event.eventType === 'BILATERAL_SANCTIONS') {
        if (parties.includes(countryId)) {
          adjustment -= event.eventType === 'REGIONAL_WAR' ? 2.2 : 1.35;
          continue;
        }
        const directProfile = parties.map(id => runtime.worldProfilesByIso3.get(id)).filter(Boolean);
        const neighbor = directProfile.some(profile => isAdjacentTo(countryProfile, profile.identity?.iso3) ||
          isAdjacentTo(profile, countryId));
        const sameSubregion = !!subregion && directProfile.some(profile =>
          String(profile.identity?.subregion || '').trim().toLowerCase() === subregion);
        const tradeExposure = parties.some(id => hasObservedTradeLink(root, countryId, id));
        if (neighbor) adjustment -= event.eventType === 'REGIONAL_WAR' ? 0.75 : 0.35;
        else if (sameSubregion) adjustment -= event.eventType === 'REGIONAL_WAR' ? 0.45 : 0.25;
        if (tradeExposure) adjustment -= 0.4;
      } else if ([
        'DIPLOMATIC_TENSION','BORDER_CRISIS_RISK','REGIONAL_CONFLICT_RISK',
        'SEVERE_REGIONAL_TENSION','MILITARY_CONFLICT_RISK'
      ].includes(event.eventType)) {
        const directTension = parties.includes(countryId);
        const tensionProfiles = parties.map(id => runtime.worldProfilesByIso3.get(id)).filter(Boolean);
        const neighboringTension = tensionProfiles.some(profile =>
          isAdjacentTo(countryProfile, profile.identity?.iso3) || isAdjacentTo(profile, countryId));
        const sameSubregionTension = !!subregion && tensionProfiles.some(profile =>
          String(profile.identity?.subregion || '').trim().toLowerCase() === subregion);
        const eventTradeLink = parties.some(id => hasObservedTradeLink(root, countryId, id));
        if (directTension) {
          adjustment -= event.eventType === 'DIPLOMATIC_TENSION' ? 0.10 :
            event.eventType === 'BORDER_CRISIS_RISK' ? 0.25 :
            event.eventType === 'REGIONAL_CONFLICT_RISK' ? 0.40 :
            event.eventType === 'MILITARY_CONFLICT_RISK' ? 0.65 : 0.45;
        } else if (neighboringTension) {
          adjustment -= event.eventType === 'DIPLOMATIC_TENSION' ? 0.03 :
            event.eventType === 'BORDER_CRISIS_RISK' ? 0.08 : 0.15;
        } else if (sameSubregionTension) {
          adjustment -= event.eventType === 'DIPLOMATIC_TENSION' ? 0.02 : 0.06;
        }
        if (eventTradeLink) adjustment -= 0.08;
      } else if (event.eventType === 'NATIONAL_ECONOMIC_STRESS' && event.countryId === countryId) {
        adjustment -= 0.65;
      } else if (event.eventType === 'DOMESTIC_POLITICAL_INSTABILITY' && event.countryId === countryId) {
        adjustment -= 0.85;
      }
    }
    for (const event of worldState.eventHistory || []) {
      if (event?.eventType !== 'REGIONAL_WAR' || event.status !== 'ENDED' ||
          !Array.isArray(event.sourceCountryIds) || !event.sourceCountryIds.includes(countryId)) continue;
      const recoveryUntil = finite(event.recoveryUntilTurn);
      const endedTurn = finite(event.endedTurn);
      if (recoveryUntil === null || endedTurn === null || turn > recoveryUntil) continue;
      const remaining = Math.max(0, recoveryUntil - turn);
      adjustment += 0.75 * (remaining / 30);
    }
    return Number(clamp(adjustment, -6, 1.5).toFixed(4));
  }

  function growthRatePeriods(annualGrowthRatePct) {
    const annual = finite(annualGrowthRatePct);
    if (annual === null || annual <= -100) return {
      dailyGrowthRatePct: null,
      monthlyGrowthRatePct: null,
      annualGrowthRatePct: annual
    };
    const factor = 1 + annual / 100;
    return {
      dailyGrowthRatePct: Number(((Math.pow(factor, 1 / 365) - 1) * 100).toFixed(8)),
      monthlyGrowthRatePct: Number(((Math.pow(factor, 30.4375 / 365) - 1) * 100).toFixed(8)),
      annualGrowthRatePct: Number(annual.toFixed(8)),
      derivation: 'DAILY_AND_MONTHLY_DERIVED_FROM_ONE_EFFECTIVE_ANNUAL_RATE',
      daysPerYear: 365,
      averageDaysPerMonth: 30.4375
    };
  }

  function dispatchWorldCheckpoint(countryId, checkpoint, turn) {
    const interop = g.Omega?.MinistryInteroperability || g.OmegaMinistryInteroperability;
    const commandType = runtime.rules.persistence.commandType;
    const ownerMinistry = runtime.rules.persistence.ownerMinistry;
    const commandId = 'NPC-MACRO-CHECKPOINT-' + countryId + '-T' + turn;
    const result = interop.dispatchCommand(ownerMinistry, commandType, countryId,
      { countryId, checkpoint }, {
        turn, commandId, commandType, ownerMinistry,
        correlationId: commandId,
        provenance: { source: WORLD_FINALIZER_ID, modelVersion: checkpoint.modelVersion }
      });
    return { result, commandId };
  }

  function npcPublicTradeDemandSnapshot(countryId, turn, demandResult) {
    if (!isObject(demandResult)) return null;
    const rows = Array.isArray(demandResult.resources)
      ? demandResult.resources
      : (isObject(demandResult.byResource) ? Object.values(demandResult.byResource) : null);
    if (!rows) return null;
    return {
      countryId,
      turn,
      status: String(demandResult.status || '').toUpperCase() === 'ACTIVE' ? 'ACTIVE' : 'PARTIAL',
      profiles: rows,
      mode: 'POST_COMMIT_NATIONAL_DEMAND',
      stateMutation: false
    };
  }

  function refreshNpcPublicTradeIntents(countryId, context, turn, demandResult) {
    const trade = g.Omega?.AutonomousNationalTradeDecisionV1 || g.OmegaAutonomousNationalTradeDecisionV1;
    if (!trade || typeof trade.refreshPublicIntents !== 'function') {
      return { status:'UNAVAILABLE', reason:'AUTONOMOUS_NATIONAL_TRADE_RUNTIME_NOT_READY' };
    }
    try {
      return trade.refreshPublicIntents(countryId, {
        turn,
        playerCountryId:context?.playerCountryId || null,
        demandSnapshot:npcPublicTradeDemandSnapshot(countryId, turn, demandResult)
      });
    } catch (error) {
      return { status:'FAILED', reason:String(error?.message || error) };
    }
  }

  async function processNpcIndustryCountry(countryId, context, turn, previousMacroCheckpoint) {
    const industry = g.Omega?.AutonomousNpcIndustryRuntime || g.OmegaAutonomousNpcIndustryRuntime;
    if (!industry || typeof industry.processCountry !== 'function') {
      return { status: 'DEFERRED', reason: 'NPC_INDUSTRY_RUNTIME_NOT_READY' };
    }
    const demand = g.OmegaResourceNationalDemandRuntime || g.Omega?.ResourceNationalDemandRuntime;
    if (!demand || typeof demand.processCountry !== 'function') {
      return { status: 'FAILED', countryId, turn, stage: 'NPC_POPULATION_CONSUMPTION',
        reason: 'NPC_NATIONAL_CONSUMPTION_RUNTIME_NOT_READY' };
    }

    const root = rootState(context);
    const profile = findProfile(countryId);
    const resource = profile ? countryRecord(root, 'resource', profile, countryId) : null;
    const savedDemand = resource && isObject(resource.demandRuntime) ? resource.demandRuntime : null;
    const savedDemandTurn = finite(savedDemand && savedDemand.lastTurn);
    const savedOutput = resource && isObject(resource.npcAggregateOutputRuntime)
      ? resource.npcAggregateOutputRuntime : null;
    const savedOutputTurn = finite(savedOutput && savedOutput.lastAccruedTurn);
    if (savedDemandTurn !== null && savedDemandTurn >= turn) {
      // Read the authoritative daily demand checkpoint before invoking industry.
      // A same-turn retry must neither repeat development/output accrual nor debit demand twice.
      const priorRows = Object.values(isObject(savedDemand.byResource) ? savedDemand.byResource : {});
      const priorFailures = priorRows.filter(row => row && row.consumeStatus &&
        !['APPLIED', 'NO_DEBIT_REQUIRED', 'UNKNOWN_INVENTORY'].includes(String(row.consumeStatus).toUpperCase()));
      const industryReplay = {
        status: 'ALREADY_PROCESSED',
        countryId,
        turn,
        reason: 'NPC_INDUSTRY_ALREADY_PROCESSED_FOR_DEMAND_TURN'
      };
      if ((savedDemand.publishStatus && savedDemand.publishStatus !== 'APPLIED') || priorFailures.length) {
        return {
          status: 'FAILED', countryId, turn, stage: 'NPC_POPULATION_CONSUMPTION',
          reason: priorFailures.length ? 'NPC_INVENTORY_CONSUMPTION_DEBIT_FAILED' : 'NPC_DEMAND_CHECKPOINT_PUBLISH_FAILED',
          failedConsumptionRows: clone(priorFailures.slice(0, 16)),
          industry: industryReplay, consumption: clone(savedDemand)
        };
      }
      const tradeIntents = refreshNpcPublicTradeIntents(countryId, context, turn, savedDemand);
      return {
        status: 'COMPLETED', countryId, turn, industry: industryReplay,
        consumption: { status: 'ALREADY_APPLIED_THIS_TURN', lastTurn: savedDemandTurn,
          consumedResourceCount: finite(savedDemand.lastSummary && savedDemand.lastSummary.consumedResourceCount) || 0 },
        tradeIntents
      };
    }

    // National demand owns its own catch-up cursor. A newer macro checkpoint
    // must never move this cursor forward when a demand debit did not commit.
    const demandAnchorTurn = savedDemandTurn !== null
      ? savedDemandTurn
      : (finite(context?.countryInitialAnchorTurn) ?? (turn - 1));
    const elapsedTurns = Math.max(1, Math.floor(turn - demandAnchorTurn));
    // Factory output and national demand own separate authoritative cursors.
    // A successful demand pass must not advance a failed/missing output cursor.
    const outputAnchorTurn = savedOutputTurn !== null
      ? savedOutputTurn
      : (finite(context?.countryInitialAnchorTurn) ?? (turn - 1));
    const outputElapsedTurns = Math.max(1, Math.floor(turn - outputAnchorTurn));

    let industryResult;
    try {
      industryResult = await industry.processCountry(countryId, {
        turn,
        playerCountryId: context?.playerCountryId || null,
        elapsedTurns,
        outputElapsedTurns,
        stepDurationMs: context?.stepDurationMs
      });
    } catch (error) {
      return { status: 'FAILED', reason: String(error?.message || error), stage: 'NPC_AGGREGATE_INDUSTRY' };
    }
    if (!industryResult || ['FAILED', 'DEFERRED', 'SKIPPED'].includes(
      String(industryResult.status || '').toUpperCase())) return industryResult || {
      status: 'FAILED', reason: 'NPC_AGGREGATE_INDUSTRY_RESULT_MISSING'
    };

    let consumption;
    try {
      // Pass the already calculated aggregate snapshot into National Demand. This
      // keeps its public fallback path intact while avoiding a second industry pass.
      consumption = await demand.processCountry(countryId, [], {
        precomputedNpcIndustryResult: industryResult,
        elapsedTurns
      });
    } catch (error) {
      return { status: 'FAILED', countryId, turn, stage: 'NPC_POPULATION_CONSUMPTION',
        reason: String(error?.message || error), industry: industryResult };
    }
    const consumptionStatus = String(consumption && consumption.status || '').toUpperCase();
    // NPC countries with no authoritative Resource state have no observable stock,
    // household consumption ledger or import book to debit. Preserve that evidence
    // gap explicitly, while allowing the already-reconciled aggregate Industry and
    // macro/GDP work to complete. Never synthesize inventory, consumption or EOI.
    if (consumptionStatus === 'WAITING_FOR_EVIDENCE' &&
        String(consumption?.reason || '') === 'RESOURCE_STATE_NOT_OBSERVED') {
      return {
        status: 'COMPLETED', countryId, turn, industry: industryResult,
        consumption: {
          status: 'UNOBSERVED', reason: 'RESOURCE_STATE_NOT_OBSERVED',
          authority: 'EXISTING_RESOURCE_STATE_ONLY', stateMutation: false,
          demandDebitCount: 0, procurementPublication: 'NOT_PUBLISHED'
        },
        tradeIntents: { status: 'SKIPPED', reason: 'RESOURCE_DEMAND_UNOBSERVED' }
      };
    }
    if (!consumption || !['ACTIVE', 'WAITING_FOR_INVENTORY'].includes(consumptionStatus) ||
        (consumption.publishStatus && consumption.publishStatus !== 'APPLIED')) {
      return {
        status: 'FAILED', countryId, turn, stage: 'NPC_POPULATION_CONSUMPTION',
        reason: 'NPC_NATIONAL_CONSUMPTION_BLOCKED:' + String(consumption &&
          (consumption.reason || consumption.publishStatus || consumption.status) || 'NO_RESULT'),
        industry: industryResult, consumption: consumption || null
      };
    }
    const failedConsumptionRows = (Array.isArray(consumption.resources) ? consumption.resources : [])
      .filter(row => row && row.consumeStatus &&
        !['APPLIED', 'NO_DEBIT_REQUIRED', 'UNKNOWN_INVENTORY'].includes(String(row.consumeStatus).toUpperCase()));
    if (failedConsumptionRows.length) {
      return {
        status: 'FAILED', countryId, turn, stage: 'NPC_POPULATION_CONSUMPTION',
        reason: 'NPC_INVENTORY_CONSUMPTION_DEBIT_FAILED',
        failedConsumptionRows: clone(failedConsumptionRows.slice(0, 16)),
        industry: industryResult, consumption
      };
    }
    // Public Market EOI publication is read-only and runs after the country's
    // authoritative aggregate output and national-demand checkpoints have committed.
    // It does not create a bilateral proposal, reserve stock or advance the planner's
    // contract-decision cooldown/cursor.
    const tradeIntents = refreshNpcPublicTradeIntents(countryId, context, turn, consumption);
    return {
      status: 'COMPLETED', countryId, turn, industry: industryResult,
      consumption: consumption,
      consumptionStatus: consumptionStatus || 'UNKNOWN',
      tradeIntents
    };
  }

  async function processWorldCountry(countryId, context, worldState, eventSummary) {
    const countryProfile = runtime.worldProfilesByIso3.get(countryId);
    const financeProfile = findProfile(countryId);
    if (!countryProfile || !financeProfile) return { status: 'DEFERRED', countryId, reason: 'COUNTRY_PROFILE_JOIN_UNAVAILABLE' };
    const root = rootState(context);
    const previous = readPath(root, financeProfile, countryId, runtime.rules.persistence.statePath);
    const turn = currentTurn(context);
    if (isObject(previous) && finite(previous.lastProcessedTurn) !== null && previous.lastProcessedTurn >= turn) {
      const finance = g.OmegaFinanceMinistry || g.Omega?.FinanceMinistry;
      const replay = finance?.applyNpcMacroGdp?.(countryId, {
        turn,
        stepDurationMs: context.stepDurationMs,
        playerCountryId: context.playerCountryId
      });
      const industry = await processNpcIndustryCountry(countryId, context, turn, previous);
      if (industry && ['FAILED', 'DEFERRED'].includes(String(industry.status || '').toUpperCase())) {
        return {
          status: 'FAILED', countryId, turn,
          reason: 'NPC_AGGREGATE_INDUSTRY_BLOCKED:' + String(industry.reason || industry.status),
          stage: industry.stage || 'NPC_AGGREGATE_INDUSTRY',
          finance: replay || null, industry
        };
      }
      return { status: 'ALREADY_CHECKPOINTED', countryId, turn, finance: replay || null, industry };
    }
    const { score, risk } = getWorldProfileMetrics(countryId, countryProfile);
    const baseFromDataset = finite(countryProfile.baseAnnualGrowthPct);
    const priorBase = finite(previous?.baseAnnualGrowthPct);
    const economy = countryRecord(root, 'economy', financeProfile, countryId) || {};
    const liveGrowth = finite(economy.gdp_growth);
    const observedBaseGrowth = priorBase ?? baseFromDataset ?? liveGrowth;
    const growthFallbackUsed = observedBaseGrowth === null;
    // Gameplay-only fallback: stale or missing real-world growth observations must
    // not freeze an NPC economy. Keep it explicitly labelled and separate from
    // source-backed country profiles and factual baseline metrics.
    const fallbackBaseGrowth = growthFallbackUsed
      ? Number(clamp(1 + (score.score === null ? 0 : (score.score - 50) * 0.02), 0.25, 2).toFixed(6))
      : null;
    const baseGrowth = observedBaseGrowth ?? fallbackBaseGrowth;
    const indexAdjustment = score.score === null ? 0 : 2.5 * ((score.score - 50) / 50);
    const eventAdjustment = countryEventAdjustment(countryId, countryProfile, worldState, turn, root);
    const annualGrowth = baseGrowth === null ? null :
      Number(clamp(baseGrowth + indexAdjustment + eventAdjustment, -25, 25).toFixed(6));
    const worldGdp = finite(countryProfile.referenceMetrics?.gdpCurrentUsd?.value);
    const financeGdp = finite(financeProfile.indicators?.gdpCurrentUsd);
    const economyGdp = finite(economy.gdp);
    const baselineGdpMetric = runtime.baselineInputsByIso3.get(countryId)?.metrics?.gdpCurrentUsd || null;
    const inputGdp = finite(baselineGdpMetric?.value);
    const simulationGdpBaselineUsd = [
      economyGdp, worldGdp, financeGdp, inputGdp
    ].find(value => value !== null && value > 0) ?? null;
    const simulationGdpBaselineSource = economyGdp !== null && economyGdp > 0
      ? { status: 'LIVE_COUNTRY_ECONOMY' }
      : (worldGdp !== null && worldGdp > 0
        ? { status: 'WORLD_MACRO_REFERENCE_PROFILE' }
        : (financeGdp !== null && financeGdp > 0
          ? { status: 'FINANCE_COUNTRY_PROFILE' }
          : (inputGdp !== null && inputGdp > 0
            ? {
              status: 'SIMULATION_ONLY_HISTORICAL_SOURCE_SEED',
              sourceId: baselineGdpMetric?.sourceId || baselineGdpMetric?.sourceName || null,
              observationYear: finite(baselineGdpMetric?.year),
              confidence: finite(baselineGdpMetric?.confidence),
              dataGap: baselineGdpMetric?.dataGap || null
            }
            : null)));
    const growthRates = growthRatePeriods(annualGrowth);
    const previousHistory = Array.isArray(previous?.history) ? previous.history.slice() : [];
    const checkpoint = {
      schemaVersion: 2,
      modelVersion: 'OMEGA_WORLD_MACRO_MODEL_V2',
      countryId,
      lastProcessedTurn: turn,
      baseAnnualGrowthPct: baseGrowth === null ? null : Number(baseGrowth.toFixed(6)),
      baseAnnualGrowthAvailability: priorBase !== null
        ? (previous?.baseAnnualGrowthAvailability || 'AVAILABLE')
        : (baseFromDataset !== null || liveGrowth !== null ? 'AVAILABLE' : 'SIMULATION_ESTIMATE'),
      baseAnnualGrowthSource: priorBase !== null ? previous?.baseAnnualGrowthSource :
        (baseFromDataset !== null ? countryProfile.baseAnnualGrowthSource :
          (liveGrowth !== null
            ? { status: 'EXISTING_FINANCE_RUNTIME_VALUE', sourceId: 'OMEGA_FINANCE_MINISTRY' }
            : (growthFallbackUsed
              ? {
                status: 'SIMULATION_ONLY_NEUTRAL_FALLBACK',
                sourceId: 'OMEGA_NPC_GROWTH_FALLBACK_V1',
                method: 'BOUNDED_WEIGHTED_SCORE_BASELINE_0_25_TO_2_PCT',
                confidence: 0.2
              }
              : null))),
      simulationGdpBaselineUsd,
      simulationGdpBaselineSource,
      weightedEconomicScore: score.score,
      indicatorWeightAvailable: score.availableWeight,
      indicatorCoveragePct: score.coveragePct,
      indicatorScores: clone(score.indicators),
      indexGrowthAdjustmentPp: Number(indexAdjustment.toFixed(6)),
      eventGrowthAdjustmentPp: eventAdjustment,
      annualGrowthRatePct: annualGrowth,
      dailyGrowthRatePct: growthRates.dailyGrowthRatePct,
      monthlyGrowthRatePct: growthRates.monthlyGrowthRatePct,
      growthRates,
      economicRiskScore: risk.score,
      economicRiskLevel: risk.level,
      economicRiskCoveragePct: risk.coveragePct,
      economicRiskComponents: clone(risk.components),
      activeEventIds: eventSummary.activeEvents
        .filter(event => (event.sourceCountryIds || []).includes(countryId) || event.countryId === countryId)
        .map(event => event.eventId),
      activeWorldEventCount: eventSummary.activeEvents.length,
      commodityExposure: {
        status: 'UNOBSERVED',
        reason: 'NO_VERIFIED_COMMODITY_LEVEL_IMPORT_EXPORT_DEPENDENCY',
        countryGroupExposure: {}
      },
      financeGdpAppliedTurn: finite(previous?.financeGdpAppliedTurn) ??
        finite(previous?.lastProcessedTurn) ??
        (finite(context.countryInitialAnchorTurn) ?? Math.max(0, turn - 1)),
      appliedTurn: turn,
      lastCheckpointAuthority: 'OMEGA_NPC_NATIONAL_MACRO_ECONOMY_WORLD_FINALIZER',
      authority: 'MACRO_RESULT_ONLY_FINANCE_MINISTRY_OWNS_ACTUAL_GDP',
      levelShock: { applied: false, reason: 'NO_VERIFIED_PHYSICAL_DAMAGE_SIGNAL' },
      referenceMetrics: clone(countryProfile.referenceMetrics || {}),
      tradeExposure: clone(countryProfile.tradeExposure || {}),
      resourceEndowment: clone(countryProfile.resourceEndowment || {}),
      eventState: {
        status: eventAdjustment === 0 ? 'NO_ACTIVE_GROWTH_MODIFIER' : 'ACTIVE_ANNUAL_GROWTH_MODIFIER',
        durationPolicy: 'ANNUAL_GROWTH_MODIFIER_NOT_REPEATED_DAILY_GDP_DEDUCTION'
      },
      history: previousHistory.concat([{
        turn,
        weightedEconomicScore: score.score,
        annualGrowthRatePct: annualGrowth,
        indexGrowthAdjustmentPp: Number(indexAdjustment.toFixed(6)),
        eventGrowthAdjustmentPp: eventAdjustment,
        economicRiskScore: risk.score,
        activeEventIds: []
      }]).slice(-40)
    };
    const committed = dispatchWorldCheckpoint(countryId, checkpoint, turn);
    if (committed.result?.status !== 'APPLIED') {
      return {
        status: 'FAILED',
        countryId,
        turn,
        reason: committed.result?.reason || committed.result?.result?.reason || committed.result?.status || 'NPC_MACRO_CHECKPOINT_COMMIT_FAILED',
        commandId: committed.commandId
      };
    }
    const finance = g.OmegaFinanceMinistry || g.Omega?.FinanceMinistry;
    if (!finance || typeof finance.applyNpcMacroGdp !== 'function') {
      return { status: 'FAILED', countryId, turn, reason: 'FINANCE_NPC_MACRO_GDP_ADAPTER_UNAVAILABLE', commandId: committed.commandId };
    }
    let financeResult = null;
    try {
      financeResult = finance.applyNpcMacroGdp(countryId, {
        turn,
        stepDurationMs: context.stepDurationMs,
        playerCountryId: context.playerCountryId
      });
    } catch (error) {
      return { status: 'FAILED', countryId, turn, reason: 'FINANCE_MACRO_APPLICATION_FAILED:' + String(error?.message || error), commandId: committed.commandId };
    }
    if (financeResult?.ok === false) {
      return { status: 'FAILED', countryId, turn, reason: financeResult.reason || 'FINANCE_MACRO_APPLICATION_REJECTED', commandId: committed.commandId, finance: financeResult };
    }
    const industry = await processNpcIndustryCountry(countryId, context, turn, previous);
    if (industry && ['FAILED', 'DEFERRED'].includes(String(industry.status || '').toUpperCase())) {
      return {
        status: 'FAILED', countryId, turn,
        reason: 'NPC_AGGREGATE_INDUSTRY_BLOCKED:' + String(industry.reason || industry.status),
        stage: industry.stage || 'NPC_AGGREGATE_INDUSTRY',
        checkpointCommandId: committed.commandId,
        finance: financeResult, industry
      };
    }
    return {
      status: 'COMPLETED',
      countryId,
      turn,
      checkpointCommandId: committed.commandId,
      annualGrowthRatePct: annualGrowth,
      economicRiskScore: risk.score,
      finance: financeResult,
      industry
    };
  }

  function constrainedWorldMacroDevice() {
    const nav = g.navigator || {};
    const userAgent = String(nav.userAgent || '');
    const memory = finite(nav.deviceMemory);
    const threads = finite(nav.hardwareConcurrency);
    return /Android|iPhone|iPad|Mobile/i.test(userAgent) ||
      (memory !== null && memory <= 4) ||
      (threads !== null && threads <= 4);
  }

  function worldSchedulerCountryUsage(config, constrained, turn) {
    const fallbackCapacity = Math.max(0, Math.floor(finite(constrained
      ? config.worldSchedulerMaxCountriesPerTurnMobile
      : config.worldSchedulerMaxCountriesPerTurnStandard) ?? (constrained ? 4 : 7)));
    const scheduler = g.Omega?.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
    const requestedTurn = Math.floor(finite(turn) ?? -1);
    try {
      const snapshot = scheduler?.diagnostics?.();
      const batch = snapshot?.lastBatch;
      if (batch && Math.floor(finite(batch.turn) ?? -2) === requestedTurn &&
          (Array.isArray(batch.activeCountryIds) || Array.isArray(batch.macroCountryIds))) {
        const ids = []
          .concat(Array.isArray(batch.activeCountryIds) ? batch.activeCountryIds : [])
          .concat(Array.isArray(batch.macroCountryIds) ? batch.macroCountryIds : [])
          .map(value => String(value || '').trim().toUpperCase())
          .filter(Boolean);
        return {
          countryCount: new Set(ids).size,
          source: 'CURRENT_TURN_SCHEDULER_DIAGNOSTICS'
        };
      }
    } catch (_) {
      // A missing/old scheduler diagnostic must never grant extra main-thread work.
    }
    return {
      countryCount: fallbackCapacity,
      source: 'RESERVED_SCHEDULER_CAPACITY'
    };
  }

  function worldMacroPassLimits(npcCount, root, turn) {
    const config = runtime.rules?.worldMacro || {};
    const constrained = constrainedWorldMacroDevice();
    const profile = constrained ? 'CONSTRAINED' : 'STANDARD';
    const configuredMacroCapacity = Math.max(0, Math.min(32, Math.floor(
      finite(constrained ? config.maxCountriesPerTurnMobile : config.maxCountriesPerTurnStandard) ??
      (constrained ? 4 : 12))));
    const maxCombinedCountriesPerTurn = Math.max(1, Math.min(32, Math.floor(
      finite(constrained ? config.maxCombinedCountriesPerTurnMobile : config.maxCombinedCountriesPerTurnStandard) ??
      (constrained ? 8 : 19))));
    const schedulerUsage = worldSchedulerCountryUsage(config, constrained, turn);
    const remainingCombinedCapacity = Math.max(0,
      maxCombinedCountriesPerTurn - schedulerUsage.countryCount);
    const maxCountriesPerTurn = Math.min(configuredMacroCapacity, remainingCombinedCapacity);
    const profilePriorityLimit = finite(constrained
      ? config.maxPriorityCountriesPerTurnMobile : config.maxPriorityCountriesPerTurnStandard);
    const configuredPriorityLimit = finite(config.maxPriorityCountriesPerTurn);
    const defaultPriorityLimit = constrained ? 1 : 8;
    const plannedPriorityCapacity = Math.max(0, Math.min(configuredMacroCapacity, Math.floor(
      Math.min(profilePriorityLimit ?? defaultPriorityLimit,
        configuredPriorityLimit ?? profilePriorityLimit ?? defaultPriorityLimit))));
    const maxPriorityCountriesPerTurn = maxCountriesPerTurn > 0
      ? Math.max(0, Math.min(maxCountriesPerTurn, plannedPriorityCapacity)) : 0;
    const regularCountryCapacity = Math.max(0,
      maxCountriesPerTurn - maxPriorityCountriesPerTurn);
    const plannedRegularCapacity = Math.max(1,
      configuredMacroCapacity - plannedPriorityCapacity);
    const configuredCycleDays = Math.max(1, Math.min(365,
      Math.floor(finite(config.countryShiftDays) ?? 12)));
    const count = Math.max(1, Math.floor(finite(npcCount) ?? Math.max(1, runtime.coreCountryIds.size - 1)));
    // Cadence is based on the reserved finalizer share, not a transient adaptive
    // scheduler sample. Deferred countries remain due and catch up on later turns.
    const cycleDays = Math.max(configuredCycleDays, Math.ceil(count / plannedRegularCapacity));
    return {
      constrained, deviceProfile: profile, maxCountriesPerTurn,
      maxPriorityCountriesPerTurn, regularCountryCapacity, cycleDays,
      maxCombinedCountriesPerTurn,
      schedulerCountriesUsed: schedulerUsage.countryCount,
      schedulerBudgetSource: schedulerUsage.source,
      remainingCombinedCapacity
    };
  }

  function worldMacroShiftDays() {
    return worldMacroPassLimits(Math.max(1, runtime.coreCountryIds.size - 1)).cycleDays;
  }

  function ensureWorldCountrySchedule(worldState, turn, playerId, root) {
    const coreIds = Array.from(runtime.coreCountryIds);
    const npcIds = coreIds.filter(countryId => countryId !== playerId);
    const npcOrder = new Map(npcIds.map((countryId, index) => [countryId, index]));
    const passLimits = worldMacroPassLimits(npcIds.length, root, turn);
    const cycleDays = passLimits.cycleDays;
    const rosterSignature = npcIds.join('|');
    const prior = isObject(worldState.countrySchedule) ? worldState.countrySchedule : {};
    const priorCountries = isObject(prior.countries) ? prior.countries : {};
    const cycleChanged = finite(prior.cycleDays) !== cycleDays;
    const scheduleInitialTurn = finite(prior.initialTurn) ?? turn;
    const nextCountries = {};

    coreIds.forEach(countryId => {
      const saved = isObject(priorCountries[countryId]) ? priorCountries[countryId] : {};
      const savedShift = finite(saved.shift);
      const defaultIndex = npcOrder.has(countryId) ? npcOrder.get(countryId) : npcIds.length;
      const shift = !cycleChanged && savedShift !== null && savedShift >= 0 && savedShift < cycleDays
        ? Math.floor(savedShift) : defaultIndex % cycleDays;
      let nextDueTurn = finite(saved.nextDueTurn);
      if (cycleChanged || nextDueTurn === null) {
        if (cycleChanged && nextDueTurn !== null && nextDueTurn <= turn) {
          // A device-profile/cadence migration must not push overdue countries
          // back into the future. Keep their work due under the new hard budget.
          nextDueTurn = turn;
        } else {
          const phase = ((shift - (turn % cycleDays)) + cycleDays) % cycleDays;
          nextDueTurn = turn + phase;
        }
      }
      nextCountries[countryId] = {
        countryId,
        shift,
        nextDueTurn: Math.floor(nextDueTurn),
        initialAnchorTurn: finite(saved.initialAnchorTurn) ?? (scheduleInitialTurn - 1),
        lastProcessedTurn: finite(saved.lastProcessedTurn),
        lastScheduledTurn: finite(saved.lastScheduledTurn),
        lastPriorityTurn: finite(saved.lastPriorityTurn),
        retryAtTurn: finite(saved.retryAtTurn),
        lastStatus: saved.lastStatus || null,
        lastFailure: saved.lastFailure ? String(saved.lastFailure).slice(0, 180) : null
      };
    });

    const schedule = {
      schemaVersion: 1,
      cycleDays,
      rosterSignature,
      initialTurn: scheduleInitialTurn,
      lastRunTurn: finite(prior.lastRunTurn),
      countries: nextCountries
    };
    worldState.countrySchedule = schedule;
    return {
      schedule, npcIds, ...passLimits, cycleDays, shiftIndex: turn % cycleDays
    };
  }

  function worldMacroPriorityMap(root, playerId, turn, activeEvents, npcIds) {
    const priorities = new Map();
    const add = (value, priority, reason) => {
      const countryId = canonicalIso3(value);
      if (!countryId || countryId === playerId || !runtime.coreCountryIds.has(countryId)) return;
      const score = Math.max(0, Math.min(100, finite(priority) ?? 0));
      const current = priorities.get(countryId);
      if (!current || score > current.priority) {
        priorities.set(countryId, { countryId, priority: score, reason: String(reason || 'WORLD_ACTIVITY') });
      }
    };

    const schedulerActive = root?.simulation?.worldSimulationScheduler?.activeCountries;
    if (isObject(schedulerActive)) {
      for (const [rawId, row] of Object.entries(schedulerActive)) {
        if (!isObject(row) || finite(row.expiresAtTurn) !== null && finite(row.expiresAtTurn) < turn) continue;
        add(rawId, finite(row.priority) ?? 20, row.reason || 'WORLD_SCHEDULER_ACTIVE_COUNTRY');
      }
    }

    const playerProfile = findProfile(playerId);
    const playerForeign = playerProfile
      ? (countryRecord(root, 'foreign', playerProfile, playerId) ||
        countryRecord(root, 'relations', playerProfile, playerId))
      : null;
    const playerRelations = isObject(playerForeign?.relations)
      ? playerForeign.relations
      : (isObject(playerForeign) ? playerForeign : {});
    const applyRelation = (rawId, relation, source) => {
      if (!isObject(relation)) return;
      const status = String(relation.status || relation.relationshipStatus ||
        relation.relationship || relation.relation || '').trim().toUpperCase();
      const relationType = String(relation.relationshipType || relation.friendshipStatus ||
        relation.type || '').trim().toUpperCase();
      const score = finite(relation.overall ?? relation.relationScore ??
        relation.relation_score ?? relation.score ?? relation.friendshipScore);
      if (relation.war_state === true || status === 'WAR' || status.includes('CONFLICT')) {
        add(rawId, 100, source + '_WAR');
      } else if (relation.sanctions === true || status.includes('SANCTION')) {
        add(rawId, 95, source + '_SANCTIONS');
      } else if (relation.activeCrisis === true || status.includes('CRISIS')) {
        add(rawId, 90, source + '_CRISIS');
      } else if (relation.trade_agreement === true || relation.alliance === true ||
          relation.mutualDefense === true || status.includes('ALLIANCE') || status.includes('TREATY')) {
        add(rawId, 82, source + '_AGREEMENT');
      } else if (relation.friend === true || relation.isFriend === true || relation.friendship === true ||
          status.includes('FRIEND') || status.includes('ALLY') ||
          relationType.includes('FRIEND') || relationType.includes('ALLY') ||
          score !== null && score >= 70) {
        add(rawId, 65, source + '_FRIEND');
      }
    };
    for (const [rawId, relation] of Object.entries(playerRelations)) {
      applyRelation(rawId, relation, 'PLAYER_RELATION');
    }

    const playerTrade = playerProfile ? countryRecord(root, 'trade', playerProfile, playerId) : null;
    const terminalTradeStatuses = new Set(['CANCELLED', 'REJECTED', 'EXPIRED', 'SETTLED', 'COMPLETED', 'CLOSED']);
    for (const sectionName of ['importRequests', 'exportRequests', 'bilateralContracts',
      'bilateralProposalOutbox', 'bilateralProposalInbox']) {
      const rows = Array.isArray(playerTrade?.[sectionName]) ? playerTrade[sectionName] : [];
      for (const row of rows) {
        if (!isObject(row) || terminalTradeStatuses.has(
          String(row.status || row.inboxStatus || '').trim().toUpperCase())) continue;
        for (const field of ['partnerCountryId', 'targetCountryId', 'counterpartyCountryId',
          'buyerCountryId', 'sellerCountryId', 'sourceCountryId', 'destinationCountryId']) {
          if (row[field]) add(row[field], 78, 'PLAYER_ACTIVE_TRADE');
        }
      }
    }

    const eventPriority = event => {
      const type = String(event?.eventType || '').toUpperCase();
      if (type.includes('WAR')) return 100;
      if (type.includes('CONFLICT') || type.includes('BORDER')) return 96;
      if (type.includes('SANCTION')) return 95;
      if (type.includes('CRISIS') || type.includes('DISASTER')) return 90;
      if (type.includes('TREATY') || type.includes('SETTLEMENT')) return 82;
      return 75;
    };
    for (const event of Array.isArray(activeEvents) ? activeEvents : []) {
      const priority = eventPriority(event);
      for (const rawId of [
        event?.countryId, event?.sourceCountryId, event?.targetCountryId,
        event?.actorCountryId, event?.counterpartyCountryId,
        ...(Array.isArray(event?.sourceCountryIds) ? event.sourceCountryIds : []),
        ...(Array.isArray(event?.affectedCountryIds) ? event.affectedCountryIds : [])
      ]) if (rawId) add(rawId, priority, 'ACTIVE_' + String(event.eventType || 'WORLD_EVENT'));
    }

    let simulationDate = root?.simulation?.date || root?.simulation?.simulationDate || null;
    try {
      if (simulationDate) simulationDate = new Date(simulationDate).toISOString().slice(0, 10);
    } catch (_) { simulationDate = null; }
    const currentMonth = simulationDate ? simulationDate.slice(0, 7) : null;
    for (const countryId of npcIds) {
      const profile = findProfile(countryId);
      if (!profile) continue;
      const foreign = countryRecord(root, 'foreign', profile, countryId);
      const relations = isObject(foreign?.relations) ? foreign.relations : {};
      for (const relation of Object.values(relations)) {
        if (!isObject(relation)) continue;
        const relationStatus = String(relation.status || '').toUpperCase();
        if (relation.war_state === true || relationStatus === 'WAR' || relationStatus.includes('CONFLICT')) {
          add(countryId, 100, 'COUNTRY_ACTIVE_WAR');
          break;
        }
        if (relation.sanctions === true || relationStatus.includes('SANCTION')) {
          add(countryId, 95, 'COUNTRY_ACTIVE_SANCTIONS');
        }
      }

      const military = countryRecord(root, 'military', profile, countryId) || {};
      if (military.activeConflict === true || military.activeWar === true ||
          String(military.conflictStatus || military.warStatus || '').toUpperCase() === 'ACTIVE') {
        add(countryId, 96, 'COUNTRY_ACTIVE_CONFLICT');
      }
      const trainingQueue = Array.isArray(military.trainingQueue) ? military.trainingQueue : [];
      if (trainingQueue.some(row => row && ['IN_TRAINING', 'ACTIVE', 'READY'].includes(
        String(row.status || '').toUpperCase()))) {
        add(countryId, 68, 'COUNTRY_ACTIVE_MILITARY_TRAINING');
      }

      const projects = countryRecord(root, 'projects', profile, countryId) || {};
      const projectRows = Array.isArray(projects.registry) ? projects.registry : [];
      const activeProjectRows = projectRows.filter(row => row && row.autonomy === true &&
        ['REQUESTED', 'APPROVED', 'UNDER_CONSTRUCTION', 'COMMISSIONING', 'IN_PROGRESS'].includes(
          String(row.status || '').toUpperCase()));
      if (activeProjectRows.some(row => simulationDate && row.dueDate &&
          String(row.dueDate).slice(0, 10) <= simulationDate)) {
        add(countryId, 96, 'COUNTRY_AUTONOMOUS_PROJECT_DUE');
      } else if (activeProjectRows.length) {
        add(countryId, 68, 'COUNTRY_ACTIVE_AUTONOMOUS_PROJECT');
      }

      const economy = countryRecord(root, 'economy', profile, countryId) || {};
      if (economy.activeCrisis === true || economy.economicCrisis === true ||
          String(economy.crisisStatus || '').toUpperCase() === 'ACTIVE') {
        add(countryId, 90, 'COUNTRY_ECONOMIC_CRISIS');
      }

      const development = isObject(economy.npcIndustrialDevelopmentV1)
        ? economy.npcIndustrialDevelopmentV1 : null;
      if (development) {
        const queue = Array.isArray(development.constructionQueue) ? development.constructionQueue : [];
        if (simulationDate && queue.some(row => row && row.dueDate &&
            String(row.dueDate).slice(0, 10) <= simulationDate)) {
          add(countryId, 100, 'NPC_FACTORY_CONSTRUCTION_DUE');
        } else if (currentMonth && !queue.length &&
            String(development.lastEvaluationMonth || '') !== currentMonth) {
          add(countryId, 62, 'NPC_INDUSTRIAL_MONTHLY_REVIEW');
        }
      }
    }
    return priorities;
  }

  function selectWorldMacroBatch(root, worldState, turn, playerId, activeEvents) {
    const state = ensureWorldCountrySchedule(worldState, turn, playerId, root);
    const priorities = worldMacroPriorityMap(root, playerId, turn, activeEvents, state.npcIds);
    const dueIds = state.npcIds.filter(countryId => {
      const row = state.schedule.countries[countryId];
      // A country deferred by the hard per-turn budget stays due even after its
      // original shift day. Never drop yesterday's unfinished macro work.
      return row && (row.retryAtTurn !== null && row.retryAtTurn <= turn ||
        row.nextDueTurn <= turn);
    });
    const prioritySpacing = priority => priority >= 90 ? 1 : (priority >= 75 ? 2 : 4);
    const priorityCandidates = Array.from(priorities.values()).filter(item => {
      const row = state.schedule.countries[item.countryId];
      if (!row) return false;
      const lastPriorityTurn = row.lastPriorityTurn;
      return lastPriorityTurn === null || turn - lastPriorityTurn >= prioritySpacing(item.priority);
    });
    priorityCandidates.sort((a, b) =>
      b.priority - a.priority ||
      (state.schedule.countries[a.countryId].lastPriorityTurn ?? -1) -
        (state.schedule.countries[b.countryId].lastPriorityTurn ?? -1) ||
      (state.schedule.countries[a.countryId].nextDueTurn ?? turn) -
        (state.schedule.countries[b.countryId].nextDueTurn ?? turn) ||
      a.countryId.localeCompare(b.countryId));
    const maxPriority = state.maxPriorityCountriesPerTurn;
    const priorityIds = priorityCandidates.slice(0, maxPriority).map(row => row.countryId);
    const prioritySet = new Set(priorityIds);
    const selectedIds = priorityIds.concat(
      dueIds.filter(countryId => !prioritySet.has(countryId))
    ).slice(0, state.maxCountriesPerTurn);
    const dueSet = new Set(dueIds);
    const selectedScheduledIds = selectedIds.filter(countryId => dueSet.has(countryId));
    return {
      ...state, priorities, dueIds, priorityIds, prioritySet, selectedIds, selectedScheduledIds,
      scheduledIds: dueIds.slice(),
      retryIds: dueIds.filter(countryId => {
        const row = state.schedule.countries[countryId];
        return row && row.retryAtTurn !== null && row.retryAtTurn <= turn;
      })
    };
  }

  function recordWorldMacroCountryResult(scheduleRow, turn, cycleDays, succeeded, result, prioritySelected) {
    if (!scheduleRow) return;
    if (succeeded) {
      scheduleRow.lastProcessedTurn = turn;
      scheduleRow.lastStatus = String(result?.status || 'COMPLETED');
      scheduleRow.lastFailure = null;
      scheduleRow.retryAtTurn = null;
      if (scheduleRow.nextDueTurn <= turn) {
        do { scheduleRow.nextDueTurn += cycleDays; } while (scheduleRow.nextDueTurn <= turn);
        scheduleRow.lastScheduledTurn = turn;
      }
      if (prioritySelected) scheduleRow.lastPriorityTurn = turn;
    } else {
      scheduleRow.lastStatus = String(result?.status || 'FAILED');
      scheduleRow.lastFailure = String(result?.reason || 'NPC_MACRO_COUNTRY_PROCESSING_FAILED').slice(0, 180);
      scheduleRow.retryAtTurn = turn + 1;
    }
  }

  async function processWorldTurn(context = {}) {
    if (!runtime.ready) {
      runtime.deferredCountries += 1;
      return { status: 'DEFERRED', reason: 'NPC_WORLD_MACRO_RUNTIME_NOT_READY' };
    }
    const root = rootState(context);
    if (!isObject(root)) return { status: 'DEFERRED', reason: 'AUTHORITATIVE_WORLD_STATE_UNAVAILABLE' };
    const turn = currentTurn(context);
    const worldState = getWorldMacroState(root, true);
    const persistedTurn = finite(worldState.lastProcessedTurn);
    if ((persistedTurn !== null && persistedTurn >= turn) ||
        (persistedTurn === null && finite(runtime.worldPassLastTurn) === turn)) {
      return Object.assign({}, clone(worldState.lastResult || runtime.worldPassLastResult || {}),
        { status: 'DUPLICATE', turn });
    }
    const playerId = playerCountryId(root);
    if (!playerId || !runtime.coreCountryIds.has(playerId)) {
      return {
        status: 'DEFERRED',
        reason: 'PLAYER_COUNTRY_ID_UNAVAILABLE',
        turn,
        playerCountryId: playerId
      };
    }
    const contextForTurn = Object.assign({}, context, {
      turn,
      stepDurationMs: Math.max(1, finite(context.stepDurationMs) ??
        finite(g.Omega?.Simulation?.clock?.stepDurationMs) ??
        finite(runtime.rules.progression?.simulationTurnDurationMs) ?? 86400000),
      playerCountryId: playerId
    });
    const worldPassStartedAt = nowMs();
    let countryWorkMs = 0;
    let maxCountryMs = 0;
    let yieldCount = 0;
    const configuredCountriesPerYield = Math.max(1, Math.floor(
      finite(runtime.rules?.worldMacro?.cooperativeYieldEveryCountries) ?? 4));
    const countriesPerYield = Math.max(1, Math.min(
      constrainedWorldMacroDevice() ? 2 : 4, configuredCountriesPerYield));
    let sliceStartedAt = worldPassStartedAt;
    const commoditySummary = updateCommodityIndices(worldState, turn);
    const candidates = candidateEvents(root, turn, runtime.worldProfilesByIso3);
    const activeEvents = reconcileWorldEvents(worldState, candidates, turn)
      .concat(worldState.commodityEvents.filter(event => event.status === 'ACTIVE'));
    const batch = selectWorldMacroBatch(root, worldState, turn, playerId, activeEvents);
    const contextForCountry = Object.assign({}, contextForTurn, {
      countryInitialAnchorTurn: null
    });
    const results = {
      processed: 0, failed: 0, unavailable: 0,
      tradeIntentRefreshes: 0, tradeIntentRowsPublished: 0,
      tradeIntentAlreadyCurrent: 0, tradeIntentRefreshFailures: 0,
      tradeIntentRefreshUnavailable: 0,
      skippedPlayer: playerId ? 1 : 0
    };
    const failures = [];
    let iteration = 0;
    for (const countryId of batch.selectedIds) {
      const scheduleRow = batch.schedule.countries[countryId];
      const countryContext = Object.assign({}, contextForCountry, {
        countryInitialAnchorTurn: scheduleRow?.initialAnchorTurn ?? (turn - 1),
        elapsedTurns: Math.max(1, turn - (finite(scheduleRow?.lastProcessedTurn) ??
          finite(scheduleRow?.initialAnchorTurn) ?? (turn - 1)))
      });
      const countryStartedAt = nowMs();
      let countryResult = null;
      try {
        countryResult = await processWorldCountry(countryId, countryContext, worldState, { activeEvents });
        if (countryResult.status === 'COMPLETED' || countryResult.status === 'ALREADY_CHECKPOINTED') {
          results.processed += 1;
          if (countryResult.finance?.unavailable) results.unavailable += 1;
          const tradeIntentResult = countryResult.industry?.tradeIntents;
          const tradeIntentStatus = String(tradeIntentResult?.status || '').toUpperCase();
          if (tradeIntentStatus === 'REFRESHED') {
            results.tradeIntentRefreshes += 1;
            results.tradeIntentRowsPublished += Math.max(0, Math.floor(
              finite(tradeIntentResult.publicIntentCount) ?? 0));
          } else if (tradeIntentStatus === 'ALREADY_CURRENT') {
            results.tradeIntentAlreadyCurrent += 1;
          } else if (tradeIntentStatus === 'UNAVAILABLE') {
            results.tradeIntentRefreshUnavailable += 1;
          } else {
            results.tradeIntentRefreshFailures += 1;
          }
          runtime.worldPassProcessedCountries += countryResult.status === 'COMPLETED' ? 1 : 0;
          recordWorldMacroCountryResult(scheduleRow, turn, batch.cycleDays, true,
            countryResult, batch.prioritySet.has(countryId));
        } else {
          results.failed += 1;
          runtime.worldPassFailedCountries += 1;
          failures.push({ countryId, status: countryResult.status, reason: countryResult.reason || null });
          recordWorldMacroCountryResult(scheduleRow, turn, batch.cycleDays, false, countryResult,
            batch.prioritySet.has(countryId));
        }
      } catch (error) {
        results.failed += 1;
        runtime.worldPassFailedCountries += 1;
        const failure = { status: 'FAILED', countryId, reason: String(error?.message || error) };
        failures.push(failure);
        recordWorldMacroCountryResult(scheduleRow, turn, batch.cycleDays, false, failure,
          batch.prioritySet.has(countryId));
      }
      const countryDurationMs = Math.max(0, nowMs() - countryStartedAt);
      countryWorkMs += countryDurationMs;
      maxCountryMs = Math.max(maxCountryMs, countryDurationMs);
      iteration += 1;
      if (typeof g.setTimeout === 'function' &&
          (iteration % countriesPerYield === 0 || nowMs() - sliceStartedAt >= 8)) {
        await new Promise(resolve => g.setTimeout(resolve, 0));
        yieldCount += 1;
        sliceStartedAt = nowMs();
      }
    }
    const complete = results.failed === 0 && results.processed === batch.selectedIds.length;
    const worldPassDurationMs = Math.max(0, nowMs() - worldPassStartedAt);
    const remainingDueCountries = batch.npcIds.filter(countryId => {
      const row = batch.schedule.countries[countryId];
      return row && (row.retryAtTurn !== null && row.retryAtTurn <= turn ||
        row.nextDueTurn <= turn);
    }).length;
    const performanceMetrics = {
      durationMs: Number(worldPassDurationMs.toFixed(2)),
      countryWorkMs: Number(countryWorkMs.toFixed(2)),
      maxCountryMs: Number(maxCountryMs.toFixed(2)),
      countriesProcessed: iteration,
      yields: yieldCount,
      targetCountriesPerSlice: countriesPerYield,
      countryShiftDays: batch.cycleDays,
      currentShiftIndex: batch.shiftIndex,
      deviceProfile: batch.deviceProfile,
      maxCountriesPerTurn: batch.maxCountriesPerTurn,
      maxPriorityCountriesPerTurn: batch.maxPriorityCountriesPerTurn,
      maxCombinedCountriesPerTurn: batch.maxCombinedCountriesPerTurn,
      schedulerCountriesUsed: batch.schedulerCountriesUsed,
      schedulerBudgetSource: batch.schedulerBudgetSource,
      combinedCountriesProcessed: batch.schedulerCountriesUsed + results.processed,
      combinedBudgetExceeded: batch.schedulerCountriesUsed + results.processed > batch.maxCombinedCountriesPerTurn,
      regularCountryCapacity: batch.regularCountryCapacity,
      selectedCountries: batch.selectedIds.length,
      selectedScheduledCountries: batch.selectedScheduledIds.length,
      overdueCountries: batch.dueIds.length,
      scheduledCountries: batch.scheduledIds.length,
      priorityCountries: batch.priorityIds.length,
      priorityOnlyCountries: batch.priorityIds.filter(countryId => !batch.dueIds.includes(countryId)).length,
      retryCountries: batch.retryIds.length,
      remainingDueCountries,
      publicTradeIntentRefreshes: results.tradeIntentRefreshes,
      publicTradeIntentRowsPublished: results.tradeIntentRowsPublished,
      publicTradeIntentAlreadyCurrent: results.tradeIntentAlreadyCurrent,
      publicTradeIntentRefreshFailures: results.tradeIntentRefreshFailures,
      publicTradeIntentRefreshUnavailable: results.tradeIntentRefreshUnavailable,
      countryRecordIndexBuilds: runtime.countryRecordIndexBuilds,
      countryRecordIndexHits: runtime.countryRecordIndexHits,
      worldProfileMetricCalculations: runtime.worldProfileMetricCalculations,
      worldProfileMetricCacheSize: runtime.worldProfileMetricsByIso3.size
    };
    runtime.worldPassLastPerformance = performanceMetrics;
    const summary = {
      status: complete ? 'COMPLETED' : 'PARTIAL',
      turn,
      countryCount: runtime.coreCountryIds.size,
      totalNpcCountries: batch.npcIds.length,
      processedCountries: results.processed,
      failedCountries: results.failed,
      unavailableGdpCountries: results.unavailable,
      playerCountryId: playerId,
      skippedPlayerCountry: results.skippedPlayer,
      countryShiftDays: batch.cycleDays,
      currentShiftIndex: batch.shiftIndex,
      deviceProfile: batch.deviceProfile,
      maxCountriesPerTurn: batch.maxCountriesPerTurn,
      maxPriorityCountriesPerTurn: batch.maxPriorityCountriesPerTurn,
      maxCombinedCountriesPerTurn: batch.maxCombinedCountriesPerTurn,
      schedulerCountriesUsed: batch.schedulerCountriesUsed,
      schedulerBudgetSource: batch.schedulerBudgetSource,
      combinedCountriesProcessed: batch.schedulerCountriesUsed + results.processed,
      selectedCountries: batch.selectedIds.length,
      selectedScheduledCountries: batch.selectedScheduledIds.length,
      scheduledCountries: batch.scheduledIds.length,
      priorityCountries: batch.priorityIds.length,
      priorityOnlyCountries: performanceMetrics.priorityOnlyCountries,
      retriedCountries: batch.retryIds.length,
      remainingDueCountries,
      tradeIntents: {
        refreshedCountries: results.tradeIntentRefreshes,
        rowsPublished: results.tradeIntentRowsPublished,
        alreadyCurrentCountries: results.tradeIntentAlreadyCurrent,
        refreshFailures: results.tradeIntentRefreshFailures,
        refreshUnavailableCountries: results.tradeIntentRefreshUnavailable
      },
      weightedIndicatorCoverage: clone(runtime.worldProfileMetadata?.indicatorCoverage || {}),
      eventCount: activeEvents.length,
      commoditySummary,
      performance: performanceMetrics,
      failures: failures.slice(0, 32)
    };
    const persistedWorldState = getWorldMacroState(root, true);
    if (persistedWorldState !== worldState) Object.assign(persistedWorldState, clone(worldState));
    if (complete) {
      persistedWorldState.lastProcessedTurn = turn;
      runtime.worldPassLastTurn = turn;
      runtime.lastProcessedTurn = turn;
    }
    if (isObject(persistedWorldState.countrySchedule)) {
      persistedWorldState.countrySchedule.lastRunTurn = turn;
    }
    persistedWorldState.lastResult = clone(summary);
    runtime.worldPassLastResult = clone(summary);
    runtime.worldPassFailedCountries = results.failed;
    // This is intentionally published by the world-macro finalizer, after every
    // processed country's industry, demand and public EOI checkpoint has settled.
    // The Trade dashboard uses this post-finalizer signal instead of treating the
    // earlier simulation-turn commit as proof that NPC EOI data is already ready.
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function') {
        g.dispatchEvent(new g.CustomEvent('OMEGA_NPC_WORLD_MACRO_REFRESH_READY', {
          detail: {
            schemaVersion: 1,
            source: 'OMEGA_NPC_NATIONAL_MACRO_ECONOMY_RUNTIME_V1',
            turn: summary.turn,
            status: summary.status,
            playerCountryId: summary.playerCountryId,
            totalNpcCountries: summary.totalNpcCountries,
            processedCountries: summary.processedCountries,
            failedCountries: summary.failedCountries,
            tradeIntents: clone(summary.tradeIntents),
            performance: {
              durationMs: summary.performance.durationMs,
              countriesProcessed: summary.performance.countriesProcessed,
              currentShiftIndex: summary.performance.currentShiftIndex,
              deviceProfile: summary.performance.deviceProfile,
              maxCountriesPerTurn: summary.performance.maxCountriesPerTurn,
              maxPriorityCountriesPerTurn: summary.performance.maxPriorityCountriesPerTurn,
              selectedCountries: summary.performance.selectedCountries,
              scheduledCountries: summary.performance.scheduledCountries,
              priorityCountries: summary.performance.priorityCountries,
              remainingDueCountries: summary.performance.remainingDueCountries
            }
          }
        }));
      }
    } catch (_) {
      // Notification is a UI integration only; a subscriber failure must never
      // roll back or fail the authoritative NPC macro checkpoint.
    }
    return summary;
  }

  async function init() {
    if (runtime.ready) return diagnostics();
    if (runtime.initPromise) return runtime.initPromise;
    runtime.initPromise = (async () => {
      await loadInputs();
      registerIntegrations();
      runtime.initialized = true;
      runtime.ready = true;
      runtime.error = null;
      return diagnostics();
    })();
    try {
      return await runtime.initPromise;
    } catch (error) {
      runtime.error = String(error?.message || error);
      runtime.initialized = false;
      runtime.ready = false;
      runtime.initPromise = null;
      throw error;
    }
  }

  function getSnapshot(countryValue) {
    const countryId = canonicalIso3(countryValue);
    if (!countryId || !runtime.coreCountryIds.has(countryId)) return null;
    const root = rootState();
    const profile = findProfile(countryId);
    if (!root || !profile) return null;
    const value = readPath(root, profile, countryId, runtime.rules?.persistence?.statePath || 'economy.npcMacroEconomy');
    return isObject(value) ? clone(value) : null;
  }

  function getCountryMacroProfile(countryValue) {
    const countryId = canonicalIso3(countryValue);
    if (!countryId || !runtime.coreCountryIds.has(countryId)) return null;
    const profile = runtime.worldProfilesByIso3.get(countryId);
    if (!profile) return null;
    const { score, risk } = getWorldProfileMetrics(countryId, profile);
    return {
      countryId,
      identity: clone(profile.identity || {}),
      baseAnnualGrowthPct: profile.baseAnnualGrowthPct,
      baseAnnualGrowthAvailability: profile.baseAnnualGrowthAvailability,
      weightedEconomicScore: score.score,
      indicatorWeightAvailable: score.availableWeight,
      indicatorCoveragePct: score.coveragePct,
      indicators: clone(score.indicators),
      economicRiskScore: risk.score,
      economicRiskLevel: risk.level,
      economicRiskCoveragePct: risk.coveragePct,
      referenceMetrics: clone(profile.referenceMetrics || {}),
      tradeExposure: clone(profile.tradeExposure || {}),
      resourceEndowment: clone(profile.resourceEndowment || {}),
      checkpoint: getSnapshot(countryId)
    };
  }

  function getWorldOverview() {
    const root = rootState();
    const worldState = getWorldMacroState(root, false);
    return {
      metadata: clone(runtime.worldProfileMetadata),
      diagnostics: diagnostics(),
      lastResult: clone(worldState?.lastResult || runtime.worldPassLastResult),
      lastProcessedTurn: finite(worldState?.lastProcessedTurn) ?? runtime.worldPassLastTurn,
      activeEvents: clone(Object.values(worldState?.activeEvents || {})),
      commodityIndices: clone(worldState?.commodityIndices || {}),
      commodityEvents: clone(worldState?.commodityEvents || [])
    };
  }

  function diagnostics() {
    return {
      version: VERSION,
      initialized: runtime.initialized,
      ready: runtime.ready,
      error: runtime.error,
      coreCountryCount: runtime.coreCountryIds.size,
      resolvedProfileCount: runtime.profilesByIso3.size,
      worldProfileCountryCount: runtime.worldProfilesByIso3.size,
      worldProfileMetadata: clone(runtime.worldProfileMetadata),
      worldFinalizerRegistered: typeof runtime.unregisterWorldFinalizer === 'function',
      worldPassLastTurn: runtime.worldPassLastTurn,
      worldPassLastResult: clone(runtime.worldPassLastResult),
      worldPassLastPerformance: clone(runtime.worldPassLastPerformance),
      worldProfileMetricCalculations: runtime.worldProfileMetricCalculations,
      worldProfileMetricCacheSize: runtime.worldProfileMetricsByIso3.size,
      countryRecordIndexBuilds: runtime.countryRecordIndexBuilds,
      countryRecordIndexHits: runtime.countryRecordIndexHits,
      manifestSchemaVersion: runtime.manifest?.schemaVersion || null,
      modelVersion: runtime.rules?.modelVersion || null,
      profileBaselineYear: runtime.profileMetadata?.baselineYear ?? null,
      baselineInputCountryCount: runtime.baselineInputsByIso3.size,
      baselineInputMetricIds: clone(runtime.baselineInputMetadata?.metricIds || []),
      baselineInputSourceRegistry: runtime.baselineInputMetadata?.sourceRegistry || null,
      baselineInputSourceMode: runtime.baselineInputMetadata?.sourceMode || null,
      baselineInputGeneratedAt: runtime.baselineInputMetadata?.generatedAt || null,
      baselineInputCoverage: clone(runtime.baselineInputMetadata?.coverage || {}),
      commandHandlerRegistered: runtime.commandHandlerRegistered,
      schedulerHandlerRegistered: typeof runtime.unregisterCountryHandler === 'function',
      schedulerTiers: [],
      processedCountries: runtime.processedCountries,
      skippedCountries: runtime.skippedCountries,
      deferredCountries: runtime.deferredCountries,
      failedCountries: runtime.failedCountries,
      lastProcessedTurn: runtime.lastProcessedTurn,
      macroProgressedCountries: runtime.macroProgressedCountries,
      lastProgressionTurn: runtime.lastProgressionTurn,
      lastProgressionStatus: runtime.lastProgressionStatus,
      progressionModelVersion: runtime.rules?.modelVersion || null,
      progressionMode: 'TWELVE_DAY_STAGGERED_COUNTRY_MACRO_SHIFTS',
      countryShiftDays: worldMacroShiftDays(),
      passLimits: worldMacroPassLimits(Math.max(1, runtime.coreCountryIds.size - 1))
    };
  }

  const API = Object.freeze({ VERSION, init, processCountry, processWorldTurn, getSnapshot,
    getProgression: countryValue => getSnapshot(countryValue)?.progression || null,
    getCountryMacroProfile, getWorldOverview, evaluateAutonomousActions,
    applyAutonomousEconomicDecisions, diagnostics });
  g.Omega = g.Omega || {};
  g.Omega.NpcNationalMacroEconomy = API;
  g.OmegaNpcNationalMacroEconomy = API;

  if (typeof g.addEventListener === 'function') {
    g.addEventListener('OMEGA_READY', () => { init().catch(error => { runtime.error = String(error?.message || error); }); });
    g.addEventListener('load', () => { init().catch(error => { runtime.error = String(error?.message || error); }); }, { once: true });
  }
  if (g.document && (g.document.readyState === 'complete' || g.document.readyState === 'interactive')) {
    Promise.resolve().then(() => init().catch(error => { runtime.error = String(error?.message || error); }));
  }
})(typeof window !== 'undefined' ? window : globalThis);
