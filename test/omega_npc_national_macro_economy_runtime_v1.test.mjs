import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const runtimeSource = readFileSync('omega_npc_national_macro_economy_runtime_v1.js', 'utf8');
const transactionSource = readFileSync('omega_ministry_state_transaction.js', 'utf8');
const rules = JSON.parse(readFileSync('npc_national_macro_economy_rules_v1.json', 'utf8'));
const indexHtml = readFileSync('index.html', 'utf8');
const serverBootstrap = readFileSync('server_bootstrap.js', 'utf8');
const offlineShell = readFileSync('omega-offline-map-sw.js', 'utf8');

function createHarness(options = {}) {
  const state = options.state || {
    simulation: { turn: 3, session: { playerCountryId: 'AAA' } },
    economy: {
      AAA: { productionCapacity: 100, productionAssets: [] },
      BBB: { gdp: 2500000, gdp_growth: 3, inflation: 5, unemployment_rate: 7,
        financialTransmission: { producerCostIndex: 102, cpiIndex: 104 },
        productionCapacity: 275, productionAssets: [{ id: 'asset-1' }, { id: 'asset-2' }] },
      CCC: { productionCapacity: null, productionAssets: [] },
      DDD: { gdp: 900000, gdp_growth: 2, productionCapacity: 80, productionAssets: [] }
    },
    projects: {
      BBB: { registry: [{ status: 'UNDER_CONSTRUCTION' }, { status: 'COMPLETED' }, { status: 'BLOCKED' }] },
      CCC: { registry: [] }
    },
    resource: {
      BBB: {
        batches: [
          { batchId:'OUTPUT-IRON-1', resourceId:'iron_ore', quantity:10, unit:'TONNES' },
          { batchId:'OUTPUT-COTTON-1', resourceId:'cotton', quantity:500, unit:'KG' }
        ],
        finishedGoodsLedger: [
          { transactionId:'FACTORY-1', status:'AVAILABLE_TO_ECONOMY',
            createdBatchIds:['OUTPUT-IRON-1','OUTPUT-COTTON-1'], turn:3 }
        ]
      }
    },
    foreign: {
      BBB: {
        relations: {
          AAA: { overall:80, trade:90, trust:80, political:75, trade_agreement:true, war_state:false, sanctions:false },
          CCC: { overall:10, trade:5, trust:10, political:5, war_state:true, sanctions:true }
        },
        treaties: { AAA: { status:'ACTIVE', treatyType:'TRADE', activatedTurn:2 } },
        policy: { stance:'COOPERATIVE' }
      },
      DDD: {
        relations: {
          BBB: { overall:20, trade:30, trust:20, political:10,
            border_tension:65, military_threat:55, war_state:false, sanctions:false }
        }
      }
    },
    trade: {
      BBB: {
        importTariffPct:10,
        policy: { stance:'OPEN_MARKET' },
        importLedger:[{settlementId:'IMPORT-1',requestId:'IMPORT-1',resourceId:'iron_ore',quantity:2,totalValue:200,currency:'LCU',sourceCountryId:'AAA',turn:3}],
        exportLedger:[{settlementId:'EXPORT-1',requestId:'EXPORT-1',resourceId:'cotton',quantity:3,totalValue:300,currency:'LCU',buyerCountryId:'AAA',turn:3}],
        globalTradeLedger: { settlements: [
          { status: 'SETTLED', settlementId: 'SET-1' },
          { status: 'PENDING', settlementId: 'PENDING-1' },
          { status: 'SETTLED', settlementId: 'SET-2' }
        ] }
      }
    },
    finance: {
      BBB: { available: 4000, omegaFinance: { ledger: [{ action: 'EXPENSE' }, { action: 'EXPENSE_REFUND' }] } },
      DDD: { available: 900 }
    }
  };
  const profiles = options.rosterSize ? Array.from({ length: Math.max(2, Math.floor(options.rosterSize)) }, (_, index) => {
    const iso3 = 'X' + String.fromCharCode(65 + Math.floor(index / 26)) +
      String.fromCharCode(65 + (index % 26));
    return {
      iso3, countryCode: iso3.slice(1), name: 'Synthetic Country ' + (index + 1),
      economyKey: 'SYNTHETIC_' + iso3, profileStatus: 'OBSERVED_LOCAL_BASELINE',
      indicators: { gdpCurrentUsd: 1000000 + index * 1000, gdpGrowthPct: 2,
        inflationRatePct: 3, unemploymentRatePct: 5, grossCapitalFormationPctGdp: 20,
        exchangeRateLocalPerUsd: 1 },
      metricAvailability: { gdpCurrentUsd: true, gdpGrowthPct: true, inflationRatePct: true,
        unemploymentRatePct: true, grossCapitalFormationPctGdp: true, exchangeRateLocalPerUsd: true },
      provenance: { economicSource: 'SYNTHETIC_PERFORMANCE_FIXTURE' }
    };
  }) : [
    { iso3: 'AAA', countryCode: 'AA', name: 'Alpha', economyKey: 'ALPHA', profileStatus: 'OBSERVED_LOCAL_BASELINE',
      indicators: { gdpCurrentUsd: 1000000, gdpGrowthPct: 2 }, metricAvailability: { gdpCurrentUsd: true, gdpGrowthPct: true },
      provenance: { economicSource: 'economy.json' } },
    { iso3: 'BBB', countryCode: 'BB', name: 'Beta', economyKey: 'BETA', profileStatus: 'OBSERVED_LOCAL_BASELINE',
      indicators: { gdpCurrentUsd: 2500000, gdpGrowthPct: null, inflationRatePct:5,
        unemploymentRatePct:7, grossCapitalFormationPctGdp:25, exchangeRateLocalPerUsd:100 },
      metricAvailability: { gdpCurrentUsd:true, gdpGrowthPct:false, inflationRatePct:true,
        unemploymentRatePct:true, grossCapitalFormationPctGdp:true, exchangeRateLocalPerUsd:true },
      provenance: { economicSource: 'economy.json' } },
    { iso3: 'CCC', countryCode: 'CC', name: 'Gamma', economyKey: 'GAMMA', profileStatus: 'UNAVAILABLE',
      indicators: { gdpCurrentUsd: null, gdpGrowthPct: null }, metricAvailability: { gdpCurrentUsd: false, gdpGrowthPct: false },
      provenance: {} },
    { iso3: 'DDD', countryCode: 'DD', name: 'Delta', economyKey: 'DELTA', profileStatus: 'OBSERVED_LOCAL_BASELINE',
      indicators: { gdpCurrentUsd: 900000, gdpGrowthPct: 2, inflationRatePct: 3, unemploymentRatePct: 5 },
      metricAvailability: { gdpCurrentUsd: true, gdpGrowthPct: true, inflationRatePct: true, unemploymentRatePct: true },
      provenance: { economicSource: 'economy.json' } }
  ];;
  if (options.rosterSize) {
    const playerIso3 = profiles[0].iso3;
    state.simulation = { turn: 3, session: { playerCountryId: playerIso3 } };
    state.economy = Object.fromEntries(profiles.map((profile, index) => [profile.iso3, {
      gdp: profile.indicators.gdpCurrentUsd, gdp_growth: 2,
      productionCapacity: 100 + index, productionAssets: []
    }]));
    state.resource = Object.fromEntries(profiles.map(profile => [profile.iso3, {
      inventory: {}, batches: [], finishedGoodsLedger: []
    }]));
    state.projects = {};
    state.foreign = {};
    state.trade = {};
    state.finance = {};
  }
  const metadata = { baselineYear: 2015, economicBaselineSource: 'economy.json',
    provenance: { status: 'EXISTING_GAME_BASELINE_NOT_EXTERNALLY_REVALIDATED' } };
  const manifest = { schemaVersion: '1.0.0', scope: 'fixture roster resolved through canonical country identities',
    counts: { countryEntities: profiles.length },
    countries: Object.fromEntries(profiles.map(profile => [profile.iso3, {}])) };
  const fixtureRules = structuredClone(rules);
  fixtureRules.worldMacro.countryShiftDays = Math.max(1, Math.min(12, Math.floor(options.shiftDays ?? 1)));
  fixtureRules.worldMacro.maxPriorityCountriesPerTurn = Math.max(0, Math.min(32,
    Math.floor(options.maxPriorityCountriesPerTurn ?? 8)));
  const fixtureInputs = {
    metadata: {
      datasetId: 'OMEGA_NPC_NATIONAL_MACRO_ECONOMY_INPUTS_V1',
      schemaVersion: '1.0.0',
      sourceMode: 'TEST_FIXTURE',
      sourceRegistry: 'country_general_data_registry_v1.json',
      countryCount: profiles.length,
      metricIds: fixtureRules.baseline.metrics.map(rule => rule.id)
    },
    countries: Object.fromEntries(profiles.map(profile => [profile.iso3, {
      metrics: Object.fromEntries(fixtureRules.baseline.metrics.map(rule => {
        const raw = profile.indicators?.[rule.profileMetric];
        const value = typeof raw === 'number' && Number.isFinite(raw) &&
          profile.metricAvailability?.[rule.profileMetric] !== false ? raw : null;
        const isCurrentGdp = profile.iso3 === 'BBB' && rule.id === 'gdpCurrentUsd' && value !== null;
        const available = value !== null;
        return [rule.id, {
          value,
          year: available ? (isCurrentGdp ? 2024 : 2015) : null,
          sourceStatus: isCurrentGdp ? 'WORLD_BANK_API_OBSERVATION' :
            (available ? 'LEGACY_2015_BASELINE_NOT_EXTERNALLY_REVALIDATED' : 'NO_SOURCE_OBSERVATION'),
          sourceId: available ? (isCurrentGdp ? 'WORLD_BANK_WDI' : 'economy.json') : null,
          sourceName: available ? (isCurrentGdp ? 'World Bank Indicators API v2' : 'Legacy country economy profile') : null,
          method: available ? (isCurrentGdp ? 'SOURCE_OBSERVATION' : 'LEGACY_PROFILE_VALUE') : null,
          indicatorCode: null,
          sourceUrl: null,
          confidence: available ? (isCurrentGdp ? 0.92 : 0.46) : null,
          dataGap: available ? (isCurrentGdp ? null : 'LEGACY_SOURCE_NOT_REVALIDATED') : 'MISSING_OBSERVATION',
          note: available ? null : 'No source observation in the fixture.'
        }];
      }))
    }]))
  };
  const worldWeights = {
    industrialProductionCapacity:18, investmentCapitalFormation:14, internationalTradeExports:14,
    energyInfrastructure:12, workforceProductivity:10, fiscalDebtStability:10,
    inflationCurrencyStability:10, politicalSecurityStability:12
  };
  const worldProfiles = {
    metadata: {
      datasetId: 'OMEGA_WORLD_MACRO_COUNTRY_PROFILES_V1',
      schemaVersion: '1.0.0',
      modelVersion: 'OMEGA_WORLD_MACRO_MODEL_V1',
      referenceYear: 2025,
      maxObservationAgeYears: 5,
      countryCount: profiles.length,
      weights: worldWeights,
      countryCoverage: { withGrowthBaseline: 3, withGdp: 3 },
      indicatorCoverage: {}
    },
    countries: Object.fromEntries(profiles.map(profile => {
      const playerIso3 = profiles[0]?.iso3 || 'AAA';
      const score = profile.iso3 === 'CCC' ? null :
        (profile.iso3 === 'AAA' || (options.rosterSize && profile.iso3 === playerIso3) ? 50 : 60);
      const indicators = Object.fromEntries(Object.entries(worldWeights).map(([id, weight]) => [id, {
        score,
        availability: score === null ? 'UNOBSERVED' : 'AVAILABLE',
        weight,
        availableComponentCount: score === null ? 0 : 1,
        expectedComponentCount: 1,
        coveragePct: score === null ? 0 : 100,
        components: [],
        missingComponents: score === null ? [{ metricId:id, reason:'SOURCE_VALUE_MISSING' }] : []
      }]));
      return [profile.iso3, {
        identity: {
          iso3:profile.iso3,
          iso2:profile.countryCode,
          name:profile.name,
          region:'Test Region',
          subregion:profile.iso3 === (profiles[0]?.iso3 || 'AAA') ? 'Player Region' : 'Conflict Region',
          borderingIso3:profile.iso3 === 'DDD' ? ['BBB'] : []
        },
        baseAnnualGrowthPct: options.rosterSize ? 2 : (profile.iso3 === 'BBB' ? 3 :
          (profile.iso3 === 'DDD' || profile.iso3 === 'AAA' ? 2 : null)),
        baseAnnualGrowthAvailability: profile.iso3 === 'CCC' ? 'UNOBSERVED' : 'AVAILABLE',
        baseAnnualGrowthSource: profile.iso3 === 'CCC' ? null : {
          year:2025,status:'WORLD_BANK_API_OBSERVATION',sourceId:'WORLD_BANK_WDI',sourceUrl:null
        },
        referenceMetrics: {
          gdpCurrentUsd:{value:profile.indicators.gdpCurrentUsd,year:2025,status:'WORLD_BANK_API_OBSERVATION'},
          inflationPct:{value:profile.indicators.inflationRatePct ?? null,year:2025,status:profile.indicators.inflationRatePct===undefined?'MISSING':'WORLD_BANK_API_OBSERVATION'},
          unemploymentRatePct:{value:profile.indicators.unemploymentRatePct ?? null,year:2025,status:profile.indicators.unemploymentRatePct===undefined?'MISSING':'WORLD_BANK_API_OBSERVATION'},
          publicDebtToGdpPct:{value:40,year:2025,status:'WORLD_BANK_API_OBSERVATION'},
          tradeBalanceToGdpPct:{value:0,year:2025,status:'DERIVED_SAME_YEAR_OBSERVATIONS'},
          fxReservesToGdpPct:{value:10,year:2025,status:'DERIVED_SAME_YEAR_OBSERVATIONS'}
        },
        indicators,
        tradeExposure:{exportsToGdpPct:10,tradeOpennessPctGdp:30,status:'AVAILABLE'},
        resourceEndowment:{status:'UNOBSERVED',resourceIds:[],groups:{}}
      }];
    }))
  };
  const financeApplications = [];
  const financeLastTurn = new Map();
  const npcConsumptionCalls = [];
  const npcIndustryCalls = [];
  const npcTradeIntentRefreshCalls = [];
  const publishedEvents = [];
  let npcConsumptionResultOverride = null;
  let commodityQuotePrice = 100;
  let generalDataCalls = 0;
  const countryGeneralDataApi = {
    getCountryRecord() { generalDataCalls += 1; return null; }
  };
  const countryHandlers = new Map();
  const finalizers = new Map();
  const commandHandlers = new Map();
  const commands = new Map();
  const events = [];
  const context = {
    console, Math, Number, String, Object, Array, Map, Set, Promise, JSON, WeakMap, Date,
    setTimeout(callback) { Promise.resolve().then(callback); return 0; },
    Game: { state },
    gameState: state,
    Omega: {
      Simulation: {
        world: { state }, clock: { turn:3, stepDurationMs:86400000 },
        getPlayerCountryId: () => state.simulation?.session?.playerCountryId || null,
        registerTurnFinalizer(id, handler, opts) {
          finalizers.set(id, { handler, opts });
          return () => finalizers.delete(id);
        }
      },
      WorldSimulationScheduler: {
        registerCountryHandler(id, handler, opts) {
          countryHandlers.set(id, { handler, opts });
          return () => countryHandlers.delete(id);
        }
      },
      MinistryInteroperability: {
        registerCommandHandler(type, owner, handler) {
          commandHandlers.set(type, { owner, handler });
          return { commandType: type, ownerMinistry: owner };
        },
        dispatchCommand(source, actionId, countryId, payload, options = {}) {
          const commandType = options.commandType || actionId;
          const commandId = options.commandId;
          const prior = commands.get(commandId);
          if (prior) return { ...prior, duplicate: true, idempotentReplay: true };
          const registered = commandHandlers.get(commandType);
          if (!registered) return { status: 'UNHANDLED', reason: 'HANDLER_MISSING' };
          const tx = context.Omega.MinistryStateTransaction.create(registered.owner, countryId,
            options.turn, commandId, state, { commandType });
          try {
            const result = registered.handler({ payload, commandId, commandType }, {
              countryId, simulationTurn: options.turn, stateTransaction: tx,
              emitEvent: (type, body) => events.push({ type, body })
            });
            let transaction = null;
            if (result?.accepted !== false) transaction = tx.commit();
            else tx.rollback();
            const output = { status: result?.accepted === false ? 'FAILED' : 'APPLIED', result, transaction };
            commands.set(commandId, output);
            return output;
          } catch (error) {
            tx.rollback();
            return { status: 'FAILED', reason: String(error?.message || error) };
          }
        }
      },
      CountryGeneralData: countryGeneralDataApi,
      GlobalMarket: {
        quote(productId) {
          return productId === 'crude_oil'
            ? { status:'CLEARED', clearingPriceUsd:commodityQuotePrice, settlementAuthority:'PRICE_DISCOVERY_ONLY' }
            : { status:'UNAVAILABLE', clearingPriceUsd:null };
        }
      }
    },
    OmegaFinanceMinistry: {
      init: async () => ({ initialized: true }),
      getProfiles: () => profiles,
      resolveCountry: id => profiles.find(profile => profile.iso3 === String(id).toUpperCase() ||
        profile.countryCode === String(id).toUpperCase() || profile.economyKey === String(id).toUpperCase()) || null,
      getProfileMetadata: () => metadata,
      applyNpcMacroGdp(countryId, options = {}) {
        const profile = profiles.find(row => row.iso3 === String(countryId).toUpperCase());
        if (!profile) return { ok:false, reason:'COUNTRY_NOT_FOUND', processed:0 };
        const turn = Number(options.turn || state.simulation.turn || 0);
        const economy = state.economy[profile.iso3] || state.economy[profile.economyKey] || null;
        const macro = economy?.npcMacroEconomy || null;
        const previousTurn = Number.isFinite(Number(macro?.financeGdpAppliedTurn))
          ? Number(macro.financeGdpAppliedTurn) : null;
        if (previousTurn !== null && turn <= previousTurn) {
          financeApplications.push({ countryId:profile.iso3, turn, duplicate:true, options });
          return { ok:true, processed:0, duplicate:true };
        }
        const growth = Number.isFinite(Number(macro?.annualGrowthRatePct))
          ? Number(macro.annualGrowthRatePct) : null;
        if (!economy || !Number.isFinite(Number(economy.gdp)) || growth === null) {
          financeApplications.push({ countryId:profile.iso3, turn, unavailable:true, options });
          return { ok:true, processed:0, unavailable:true };
        }
        const elapsedTurns = previousTurn === null ? 1 : Math.max(1, turn - previousTurn);
        const years = (Number(options.stepDurationMs || 86400000) * elapsedTurns) / 31536000000;
        const gdpBefore = economy.gdp;
        economy.gdp = gdpBefore * Math.pow(1 + growth / 100, years);
        economy.gdp_growth = growth;
        macro.financeGdpAppliedTurn = turn;
        macro.financeGdpAppliedAnnualRatePct = growth;
        financeApplications.push({ countryId:profile.iso3, turn, duplicate:false, elapsedTurns,
          gdpBefore, gdpAfter:economy.gdp, options });
        return { ok:true, processed:1, elapsedTurns, gdpBefore, gdpAfter:economy.gdp };
      },
      advanceCountry(countryId, options = {}) {
        const profile = profiles.find(row => row.iso3 === String(countryId).toUpperCase());
        if (!profile) return { ok:false, reason:'COUNTRY_NOT_FOUND', processed:0 };
        const turn = Number(options.turn || state.simulation.turn || 0);
        const previousTurn = financeLastTurn.get(profile.iso3);
        if (previousTurn !== undefined && turn <= previousTurn) {
          financeApplications.push({ countryId:profile.iso3, turn, duplicate:true, options });
          return { ok:true, processed:0, duplicate:true };
        }
        const elapsedTurns = previousTurn === undefined ? 1 : Math.max(1, turn - previousTurn);
        financeLastTurn.set(profile.iso3, turn);
        financeApplications.push({ countryId:profile.iso3, turn, duplicate:false, elapsedTurns, options });
        return { ok:true, processed:profile.profileStatus === 'UNAVAILABLE' ? 0 : 1,
          unavailable:profile.profileStatus === 'UNAVAILABLE', elapsedTurns };
      }
    },
    OmegaCanonicalIdentityRegistry: {
      resolveCountry(value) {
        const profile = profiles.find(row => [row.iso3, row.countryCode, row.economyKey, row.name]
          .some(alias => String(alias).toUpperCase() === String(value).toUpperCase()));
        return profile ? { id: profile.iso3, raw: { raw: profile } } : null;
      }
    },
    __OMEGA_NPC_MACRO_FIXTURES__: { manifest, rules: fixtureRules, inputs: fixtureInputs, worldProfiles },
    addEventListener() {}
  };
  // Production boot loads the aggregate industry runtime before the macro
  // finalizer. Macro-only tests use this explicit completed aggregate fixture;
  // tests for a missing runtime remove it and assert fail-closed behavior.
  const unobservedResourceEvidenceCountries = new Set(options.resourceEvidenceUnavailableCountries || []);
  context.Omega.AutonomousNpcIndustryRuntime = {
    processCountry: async (countryId, options = {}) => {
      npcIndustryCalls.push({ countryId, turn: options.turn, elapsedTurns: options.elapsedTurns,
        outputElapsedTurns: options.outputElapsedTurns });
      return { status: 'COMPLETED', countryId, turn: options.turn, modelMode: 'AGGREGATE' };
    }
  };
  context.Omega.ResourceNationalDemandRuntime = {
    processCountry: async (countryId, completedFactoryRows = [], options = {}) => {
      const turn = Number(state.simulation.turn || 0);
      npcConsumptionCalls.push({ countryId, turn, elapsedTurns: options.elapsedTurns,
        completedFactoryRowCount: Array.isArray(completedFactoryRows) ? completedFactoryRows.length : null,
        receivedPrecomputedIndustry: options?.precomputedNpcIndustryResult?.status === 'COMPLETED' });
      if (unobservedResourceEvidenceCountries.has(countryId) && !state.resource[countryId]) {
        return { status:'WAITING_FOR_EVIDENCE', countryId, turn,
          reason:'RESOURCE_STATE_NOT_OBSERVED', stateMutation:false };
      }
      const resource = state.resource[countryId] || (state.resource[countryId] = { inventory: {} });
      const report = npcConsumptionResultOverride
        ? JSON.parse(JSON.stringify(npcConsumptionResultOverride))
        : { status: 'WAITING_FOR_INVENTORY',
            consumedResourceCount: 0, resources: [],
            reason: 'TEST_COUNTRY_HAS_NO_OPENING_INVENTORY' };
      report.countryId = countryId;
      report.turn = turn;
      const byResource = {};
      (Array.isArray(report.resources) ? report.resources : []).forEach(row => {
        byResource[row.resourceId] = row;
      });
      resource.demandRuntime = {
        lastTurn: turn, status: report.status, publishStatus: report.publishStatus,
        byResource, lastSummary: { consumedResourceCount: report.consumedResourceCount || 0 }
      };
      return report;
    }
  };
  context.Omega.AutonomousNationalTradeDecisionV1 = {
    refreshPublicIntents(countryId, options = {}) {
      const row = { countryId, turn: options.turn, playerCountryId: options.playerCountryId || null,
        demandSnapshotProvided: !!options.demandSnapshot,
        demandSnapshotCountryId: options.demandSnapshot?.countryId || null,
        demandSnapshotTurn: options.demandSnapshot?.turn ?? null,
        demandSnapshotProfileCount: Array.isArray(options.demandSnapshot?.profiles)
          ? options.demandSnapshot.profiles.length : null };
      npcTradeIntentRefreshCalls.push(row);
      return { status:'REFRESHED', countryId, turn:options.turn, publicIntentCount:1 };
    }
  };
  context.OmegaResourceNationalDemandRuntime = context.Omega.ResourceNationalDemandRuntime;
  context.CustomEvent = class HarnessCustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail || null; }
  };
  context.dispatchEvent = event => {
    publishedEvents.push({
      type:event.type,
      detail:event.detail,
      tradeIntentRefreshCount:npcTradeIntentRefreshCalls.length
    });
    return true;
  };
  context.window = context;
  context.globalThis = context;
  vm.runInNewContext(transactionSource, context, { filename: 'omega_ministry_state_transaction.js' });
  vm.runInNewContext(runtimeSource, context, { filename: 'omega_npc_national_macro_economy_runtime_v1.js' });
  return { context, state, profiles, countryHandlers, finalizers, commandHandlers, commands, events,
    financeApplications, npcConsumptionCalls, npcIndustryCalls, npcTradeIntentRefreshCalls, publishedEvents,
    setNpcConsumptionResult(value) { npcConsumptionResultOverride = value; },
    setCommodityQuotePrice(value) { commodityQuotePrice = value; },
    get generalDataCalls() { return generalDataCalls; } };
}

test('NPC macro runtime joins all profiles and registers one global turn finalizer, not a country rotation', async () => {
  const h = createHarness();
  const result = await h.context.Omega.NpcNationalMacroEconomy.init();
  assert.equal(result.ready, true);
  assert.equal(result.coreCountryCount, 4);
  assert.equal(result.baselineInputCountryCount, 4);
  assert.equal(result.worldProfileCountryCount, 4);
  assert.equal(result.worldFinalizerRegistered, true);
  assert.equal(result.baselineInputMetricIds.length, 10);
  assert.equal(result.baselineInputSourceRegistry, 'country_general_data_registry_v1.json');
  assert.equal(h.countryHandlers.size, 0, 'macro country evaluation must not use the bounded NPC decision rotation');
  assert.equal(h.finalizers.size, 1);
  const registration = [...h.finalizers.values()][0];
  assert.equal(registration.opts.priority, 60);
  assert.equal(h.commandHandlers.size, 1);
  assert.equal([...h.commandHandlers.values()][0].owner, 'economy');
});

test('197-country input bundle replaces the bounded lazy cache for all macro baseline metrics', async () => {
  const h = createHarness();
  const diagnostics = await h.context.Omega.NpcNationalMacroEconomy.init();
  assert.equal(diagnostics.baselineInputCountryCount, 4);
  assert.equal(diagnostics.baselineInputMetricIds.length, 10);
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  assert.equal(h.state.economy.BBB.npcMacroEconomy.baseline.metrics.gdpCurrentUsd.year, 2024);
  assert.equal(h.generalDataCalls, 0, 'the six-entry general-data cache must not be consulted for NPC macro baselines');
});

test('NPC aggregate factory output drives industrial growth when the finished-goods ledger is empty', async () => {
  const h = createHarness();
  h.state.resource.BBB = { finishedGoodsLedger: [], batches: [] };
  h.state.economy.BBB.npcIndustryRuntimeV1 = {
    schemaVersion: '2.0.0', modelMode: 'AGGREGATE', countryId: 'BBB',
    productionRows: {
      steel: { resourceId: 'steel', quantityPerDay: 100, unit: 'SIMULATION_RESOURCE_UNIT',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' },
      processed_food: { resourceId: 'processed_food', quantityPerDay: 300, unit: 'TONNES',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' }
    }
  };
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const first = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', {
    turn: 3, stepDurationMs: 86400000, state: h.state
  });
  assert.equal(first.status, 'CHECKPOINTED', JSON.stringify(first));
  const firstCheckpoint = h.state.economy.BBB.npcMacroEconomy;
  const firstEvidence = firstCheckpoint.liveActivity.industrialOutputByResourceUnit;
  assert.equal(firstEvidence.availability, 'AVAILABLE');
  assert.equal(firstEvidence.authority, 'NPC_AGGREGATE_FACTORY_CAPACITY_MODEL');
  assert.equal(firstEvidence.evidenceType, 'SIMULATED_AGGREGATE_CAPACITY_NOT_REALIZED_STOCK_OR_SETTLED_SALES');
  assert.equal(firstEvidence.value.rows['steel|SIMULATION_RESOURCE_UNIT'].quantity, 100);
  assert.equal(firstEvidence.value.rows['processed_food|TONNES'].quantity, 300);
  assert.equal(firstCheckpoint.progression.industrialOutputIndex, 100);

  h.state.simulation.turn = 4;
  h.state.economy.BBB.npcIndustryRuntimeV1.productionRows.steel.quantityPerDay = 200;
  h.state.economy.BBB.npcIndustryRuntimeV1.productionRows.processed_food.quantityPerDay = 600;
  const second = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', {
    turn: 4, stepDurationMs: 86400000, state: h.state
  });
  assert.equal(second.status, 'CHECKPOINTED', JSON.stringify(second));
  const progression = h.state.economy.BBB.npcMacroEconomy.progression;
  assert.equal(progression.industrialOutputGrowthPct, 18,
    'aggregate output growth is capped by the existing maximum annual industry growth rule');
  assert.equal(progression.industryContributionPp, 2.5,
    'aggregate industry growth contributes through the existing capped GDP-growth formula');
});

test('NPC aggregate output fills missing products while matching finished-goods ledger rows remain authoritative', async () => {
  const h = createHarness();
  h.state.resource.BBB = {
    finishedGoodsLedger: [{
      ledgerId: 'FG-STEEL-REAL-1', status: 'AVAILABLE',
      createdBatchIds: ['FG-STEEL-BATCH-1']
    }],
    batches: [{
      batchId: 'FG-STEEL-BATCH-1', resourceId: 'steel',
      quantity: 50, unit: 'TONNES', status: 'AVAILABLE'
    }]
  };
  h.state.economy.BBB.npcIndustryRuntimeV1 = {
    schemaVersion: '2.0.0', modelMode: 'AGGREGATE', countryId: 'BBB',
    productionRows: {
      steel: { resourceId: 'steel', quantityPerDay: 100, unit: 'TONNES',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' },
      processed_food: { resourceId: 'processed_food', quantityPerDay: 300, unit: 'TONNES',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' }
    }
  };
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const result = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', {
    turn: 3, stepDurationMs: 86400000, state: h.state
  });
  assert.equal(result.status, 'CHECKPOINTED', JSON.stringify(result));
  const evidence = h.state.economy.BBB.npcMacroEconomy.liveActivity.industrialOutputByResourceUnit;
  assert.equal(evidence.authority,
    'COUNTRY_FINISHED_GOODS_LEDGER_PLUS_NPC_AGGREGATE_FACTORY_CAPACITY_MODEL');
  assert.equal(evidence.evidenceType, 'OBSERVED_FINISHED_GOODS_PLUS_SIMULATED_AGGREGATE_CAPACITY');
  assert.equal(evidence.value.rows['steel|TONNES'].quantity, 50,
    'realized finished-goods quantity wins when the product/unit already exists');
  assert.equal(evidence.value.rows['processed_food|TONNES'].quantity, 300,
    'aggregate factory capacity fills a product/unit absent from the finished-goods ledger');
  assert.equal(evidence.value.aggregateCapacityRowsAdded, 1);
});

test('NPC macro checkpoint uses live country state and records only SETTLED trade ledger rows', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const result = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  assert.equal(result.status, 'CHECKPOINTED', JSON.stringify(result));
  const checkpoint = h.state.economy.BBB.npcMacroEconomy;
  assert.equal(checkpoint.countryId, 'BBB');
  assert.equal(checkpoint.baseline.metrics.gdpCurrentUsd.value, 2500000);
  assert.equal(checkpoint.baseline.metrics.gdpCurrentUsd.year, 2024);
  assert.equal(checkpoint.baseline.metrics.gdpCurrentUsd.authority, 'COUNTRY_GENERAL_DATA_WORLD_BANK_API_OBSERVATION');
  assert.equal(checkpoint.baseline.metrics.gdpGrowthPct.value, null);
  assert.equal(checkpoint.baseline.metrics.gdpGrowthPct.availability, 'UNAVAILABLE');
  assert.equal(checkpoint.liveActivity.recordedProductionCapacity.value, 275);
  assert.equal(checkpoint.liveActivity.recordedProductionAssetCount.value, 2);
  assert.equal(checkpoint.liveActivity.autonomousProjectStatusCounts.value.active, 1);
  assert.equal(checkpoint.liveActivity.autonomousProjectStatusCounts.value.completed, 1);
  assert.equal(checkpoint.liveActivity.settledInternationalTradeCount.value, 2);
  assert.equal(checkpoint.liveActivity.financeLedgerEntryCount.value, 2);
  assert.equal(checkpoint.liveActivity.treasuryBalanceAvailability.value, true);
  assert.equal(checkpoint.liveActivity.industrialOutputByResourceUnit.availability, 'AVAILABLE');
  assert.deepEqual(Object.keys(checkpoint.liveActivity.industrialOutputByResourceUnit.value.rows).sort(),
    ['cotton|KG','iron_ore|TONNES']);
  assert.equal(checkpoint.liveActivity.settledTradeActivity.value.importSettlementCount, 1);
  assert.equal(checkpoint.liveActivity.settledTradeActivity.value.exportSettlementCount, 1);
  assert.equal(checkpoint.liveActivity.diplomaticPolicyContext.value.playerTradeAgreement, true);
  assert.equal(checkpoint.liveActivity.diplomaticPolicyContext.value.activeTradeTreatyCount, 1);
  assert.equal(checkpoint.liveActivity.diplomaticPolicyContext.value.importTariffPct, 10);
  assert.equal(checkpoint.progression.status, 'PROGRESSION_CALIBRATED');
  assert.equal(checkpoint.progression.industrialOutputIndex, 100);
  assert.equal(checkpoint.progression.investmentBaselineGrossCapitalFormationPctGdp, 25);
  assert.ok(checkpoint.progression.gdpProjectionUsd > 0);
  assert.equal(Object.hasOwn(checkpoint, 'treasuryBalanceUsd'), false);
  assert.equal(Object.keys(checkpoint).some(key => /inventory|batches|shipment/i.test(key)), false);
});

test('the selected player and countries outside the 197-core source manifest are never NPC-processed', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  assert.equal((await h.context.Omega.NpcNationalMacroEconomy.processCountry('AAA', { turn: 3, state: h.state })).reason,
    'PLAYER_COUNTRY_REMAINS_PLAYER_CONTROLLED');
  assert.equal((await h.context.Omega.NpcNationalMacroEconomy.processCountry('ZZZ', { turn: 3, state: h.state })).reason,
    'COUNTRY_NOT_IN_CORE_GAME_ROSTER');
  assert.equal(h.state.economy.AAA.npcMacroEconomy, undefined);
  assert.equal(h.state.economy.ZZZ, undefined);
});

test('unavailable baseline fields remain null and no modelled value is invented', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('CCC', { turn: 3, state: h.state });
  const checkpoint = h.state.economy.CCC.npcMacroEconomy;
  assert.equal(checkpoint.baseline.metrics.gdpCurrentUsd.value, null);
  assert.equal(checkpoint.baseline.metrics.gdpCurrentUsd.availability, 'UNAVAILABLE');
  assert.equal(checkpoint.baseline.metrics.gdpGrowthPct.value, null);
  assert.equal(checkpoint.baseline.metrics.gdpGrowthPct.availability, 'UNAVAILABLE');
  assert.equal(checkpoint.progression.gdpProjectionUsd, null);
  assert.equal(checkpoint.progression.gdpGrowthProjectionPct, null);
  assert.equal(checkpoint.provenance.progressionStatus, checkpoint.progression.status);
});

test('same-turn replay is idempotent and a later turn persists deterministic deltas', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const first = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  const repeat = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  assert.equal(first.status, 'CHECKPOINTED');
  assert.equal(repeat.status, 'ALREADY_PROCESSED');
  assert.equal(h.state.economy.BBB.npcMacroEconomy.snapshots.length, 1);
  h.state.simulation.turn = 4;
  h.state.economy.BBB.productionCapacity = 300;
  const next = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 4, state: h.state });
  assert.equal(next.status, 'CHECKPOINTED');
  const checkpoint = h.state.economy.BBB.npcMacroEconomy;
  assert.equal(checkpoint.snapshots.length, 2);
  assert.equal(checkpoint.snapshots[1].deltasFromPrevious.recordedProductionCapacity.value, 25);
  assert.equal(checkpoint.lastProcessedTurn, 4);
});


test('NPC macro progression uses same-unit output, settled trade, investment and observed bilateral policy without mutating Finance accounts', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn:3, state:h.state, stepDurationMs:86400000 });
  const first = h.state.economy.BBB.npcMacroEconomy.progression;
  assert.equal(first.industrialOutputIndex, 100);
  assert.equal(first.evidenceAvailability.settledTrade, 'AVAILABLE');
  assert.equal(first.observedPolicy.playerTradeAgreement, true);
  assert.equal(first.observedPolicy.importTariffPct, 10);
  assert.equal(first.observedPolicy.tradeDisruptionCountryCount, 1,
    'a country at war and under sanctions is counted once in exposure');
  assert.equal(first.observedPolicy.activeTradePartnerCount, 1);
  assert.equal(first.observedPolicy.tradePolicy, 'OPEN_MARKET');
  assert.ok(first.policyEffects.tradePolicyFactor > 1);
  assert.ok(first.policyEffects.foreignPolicyFactor > 1);
  assert.ok(first.policyEffects.policyAccessMultiplier <= 1.25);
  assert.ok(first.gdpProjectionUsd > 0);
  assert.equal(first.investmentActivityIndex, 100);

  h.state.simulation.turn = 4;
  h.state.resource.BBB.batches.push({ batchId:'OUTPUT-IRON-2', resourceId:'iron_ore', quantity:2, unit:'TONNES' });
  h.state.resource.BBB.finishedGoodsLedger.push({
    transactionId:'FACTORY-2', status:'AVAILABLE_TO_ECONOMY', createdBatchIds:['OUTPUT-IRON-2'], turn:4
  });
  h.state.trade.BBB.importLedger.push({
    settlementId:'IMPORT-2', requestId:'IMPORT-2', resourceId:'iron_ore', quantity:1,
    totalValue:250, currency:'LCU', sourceCountryId:'AAA', turn:4
  });
  h.state.trade.BBB.exportLedger.push({
    settlementId:'EXPORT-2', requestId:'EXPORT-2', resourceId:'cotton', quantity:2,
    totalValue:400, currency:'LCU', buyerCountryId:'AAA', turn:4
  });
  h.state.projects.BBB.registry.push({ status:'COMPLETED' });
  h.state.economy.BBB.financialTransmission.producerCostIndex = 104;
  const result = await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', {
    turn:4, state:h.state, stepDurationMs:86400000
  });
  assert.equal(result.status, 'CHECKPOINTED');
  const next = h.state.economy.BBB.npcMacroEconomy.progression;
  assert.ok(next.industrialOutputGrowthPct > 0);
  assert.ok(next.industrialOutputGrowthPct <= 18);
  assert.ok(next.industrialOutputIndex > first.industrialOutputIndex);
  assert.ok(next.investmentActivityIndex > first.investmentActivityIndex);
  assert.ok(next.gdpProjectionUsd > first.gdpProjectionUsd);
  assert.ok(next.tradeGrowthContributionPp > first.tradeGrowthContributionPp,
    'newly SETTLED export value must improve the evidence-backed net-trade GDP contribution');
  assert.ok(next.inflationProjectionPct > next.inflationBaselinePct);
  assert.ok(next.unemploymentProjectionPct !== null);
  assert.equal(next.evidenceAvailability.industrialOutput, 'AVAILABLE');
  assert.equal(h.state.economy.BBB.gdp, 2500000,
    'NPC projection must not mutate Finance-owned nominal GDP');
  assert.equal(h.state.finance.BBB.available, 4000,
    'NPC progression must not create, debit or credit Treasury funds');
});

test('save/load round-trip retains checkpoint and prevents replaying a committed turn', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  const restoredState = JSON.parse(JSON.stringify(h.state));
  const restored = createHarness({ state: restoredState });
  await restored.context.Omega.NpcNationalMacroEconomy.init();
  assert.equal(restored.context.Omega.NpcNationalMacroEconomy.getSnapshot('BBB').lastProcessedTurn, 3);
  const repeat = await restored.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: restored.state });
  assert.equal(repeat.status, 'ALREADY_PROCESSED');
  assert.equal(restored.state.economy.BBB.npcMacroEconomy.snapshots.length, 1);
});

test('preloaded country observations override local baseline only with metric-level provenance', async () => {
  const h = createHarness();
  Object.assign(h.context.__OMEGA_NPC_MACRO_FIXTURES__.inputs.countries.BBB.metrics.gdpCurrentUsd, {
    value: 2800000,
    year: 2024,
    sourceStatus: 'WORLD_BANK_API_OBSERVATION',
    sourceId: 'WORLD_BANK_WDI',
    sourceName: 'World Bank API',
    method: null,
    sourceUrl: 'https://example.invalid/source',
    confidence: 0.9,
    dataGap: null,
    note: null
  });
  await h.context.Omega.NpcNationalMacroEconomy.init();
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  const metric = h.state.economy.BBB.npcMacroEconomy.baseline.metrics.gdpCurrentUsd;
  assert.equal(metric.value, 2800000);
  assert.equal(metric.year, 2024);
  assert.equal(metric.source, 'World Bank API');
  assert.match(metric.authority, /WORLD_BANK_API_OBSERVATION/);
  assert.equal(metric.sourceUrl, 'https://example.invalid/source');
  assert.equal(metric.method, null);
});

test('checkpoint deltas never aggregate different resource or physical units', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB', { turn: 3, state: h.state });
  const first = h.state.economy.BBB.npcMacroEconomy;
  assert.equal(Object.keys(first.liveActivity).some(key => /inventory|commodityTotal|resourceTotal/i.test(key)), false);
  assert.equal(first.liveActivity.recordedProductionCapacity.unit, null);
});


test('one authoritative world pass evaluates every non-player country and Finance applies GDP once', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  assert.ok(finalizer, 'one global macro finalizer must be registered');
  const result = await finalizer.handler({
    turn:3, stepDurationMs:86400000, state:h.state
  });
  assert.equal(result.status, 'COMPLETED', JSON.stringify(result));
  assert.equal(result.countryCount, 4);
  assert.equal(result.skippedPlayerCountry, 1);
  assert.equal(result.processedCountries, 3);
  assert.equal(result.failedCountries, 0);
  assert.equal(h.financeApplications.length, 3);
  assert.deepEqual(h.financeApplications.map(row => row.countryId).sort(), ['BBB','CCC','DDD']);
  assert.equal(h.state.economy.AAA.npcMacroEconomy, undefined);
  const beta = h.state.economy.BBB.npcMacroEconomy;
  const gamma = h.state.economy.CCC.npcMacroEconomy;
  const delta = h.state.economy.DDD.npcMacroEconomy;
  assert.equal(beta.countryId, 'BBB');
  assert.equal(beta.weightedEconomicScore, 60);
  assert.equal(beta.indexGrowthAdjustmentPp, 0.5);
  assert.equal(beta.annualGrowthRatePct, -0.3,
    'source baseline + index modifier + war, sanctions and observed border tension should produce one annual growth rate');
  assert.equal(beta.authority, 'MACRO_RESULT_ONLY_FINANCE_MINISTRY_OWNS_ACTUAL_GDP');
  assert.equal(gamma.baseAnnualGrowthPct, 1,
    'a country with no growth observation receives only a bounded gameplay baseline, not a fabricated factual indicator');
  assert.equal(gamma.baseAnnualGrowthAvailability, 'SIMULATION_ESTIMATE');
  assert.equal(gamma.baseAnnualGrowthSource.status, 'SIMULATION_ONLY_NEUTRAL_FALLBACK');
  assert.ok(Number.isFinite(gamma.annualGrowthRatePct),
    'the missing-observation country must still receive an executable simulation growth rate');
  assert.equal(delta.eventGrowthAdjustmentPp, -1.35,
    'a neighbouring non-belligerent receives war/sanctions spillover plus its direct observed border-crisis exposure');
  const tension = h.state.simulation.worldMacroEconomyV1.activeEvents['REGIONAL_TENSION:BBB:DDD'];
  assert.equal(tension.eventType, 'BORDER_CRISIS_RISK');
  assert.equal(tension.thresholdBand, '50-69');
  assert.equal(tension.militaryConflictEligible, false,
    'border tension without both political pressure and military support must not be elevated to military-conflict risk');
  assert.equal(h.state.foreign.DDD.relations.BBB.war_state, false,
    'risk classification must never declare a war or mutate the authoritative bilateral relation');
  assert.equal(beta.levelShock.applied, false,
    'the macro runtime must not invent physical damage or repeat GDP level deductions');
  assert.notEqual(h.state.economy.BBB.gdp, 2500000,
    'the Finance GDP-only adapter must apply the annual macro rate once');
  assert.equal(beta.financeGdpAppliedTurn, 3);
  assert.equal(h.state.finance.BBB.available, 4000,
    'NPC GDP progression must not accrue Treasury revenue or spend the Treasury balance');
  assert.equal(h.context.Omega.NpcNationalMacroEconomy.getSnapshot('BBB').lastProcessedTurn, 3);
  assert.equal(h.context.Omega.NpcNationalMacroEconomy.getWorldOverview().lastProcessedTurn, 3);
});

test('NPC population consumption runs once per country turn through the existing resource demand runtime', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  assert.ok(finalizer, 'one global macro finalizer must be registered');

  const first = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(first.status, 'COMPLETED', JSON.stringify(first));
  assert.equal(h.npcConsumptionCalls.length, 3);
  assert.deepEqual(h.npcConsumptionCalls.map(row => row.countryId).sort(), ['BBB','CCC','DDD']);
  assert.equal(h.npcIndustryCalls.length, 3,
    'macro must calculate aggregate industry exactly once per NPC country before national demand');
  assert.ok(h.npcConsumptionCalls.every(row => row.completedFactoryRowCount === 0),
    'NPC demand consumes aggregate population and input rates, not player factory rows');
  assert.ok(h.npcConsumptionCalls.every(row => row.receivedPrecomputedIndustry),
    'National Demand must reuse the current macro pass industry result instead of processing industry again');

  const sameTurnReplay = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(sameTurnReplay.status, 'DUPLICATE');
  assert.equal(h.npcConsumptionCalls.length, 3,
    'a same-turn world replay must not debit the same NPC population demand twice');
  assert.equal(h.npcIndustryCalls.length, 3,
    'a same-turn replay must not repeat aggregate industry output accrual or development');

  h.state.simulation.turn = 4;
  const nextTurn = await finalizer.handler({ turn:4, stepDurationMs:86400000, state:h.state });
  assert.equal(nextTurn.status, 'COMPLETED', JSON.stringify(nextTurn));
  assert.equal(h.npcConsumptionCalls.length, 6,
    'each NPC must receive one new national consumption pass on the next simulation turn');
  assert.equal(h.npcConsumptionCalls.filter(row => row.turn === 4).length, 3);
  assert.equal(h.npcIndustryCalls.length, 6,
    'each NPC must calculate aggregate industry once on the next game day');
  assert.equal(h.npcIndustryCalls.filter(row => row.turn === 4).length, 3);
  const perf = h.context.Omega.NpcNationalMacroEconomy.diagnostics().worldPassLastPerformance;
  assert.equal(perf.worldProfileMetricCacheSize, 4);
  assert.equal(perf.worldProfileMetricCalculations, 4,
    'static country indicators are calculated once at initialization, not once per turn');
  assert.ok(perf.countryRecordIndexHits > 0,
    'country state lookups should reuse their domain indexes');
});

test('world macro completes aggregate industry when an NPC has no observed Resource state without fabricating demand or stock',async()=>{
  const h=createHarness({resourceEvidenceUnavailableCountries:['DDD']});
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer=h.finalizers.get('omega.world-macro-economy.v1');
  assert.ok(finalizer);
  const result=await finalizer.handler({turn:3,stepDurationMs:86400000,state:h.state});
  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(result.failedCountries,0);
  assert.equal(result.processedCountries,3);
  const deltaSnapshot=h.context.Omega.NpcNationalMacroEconomy.getSnapshot('DDD');
  const persistedDeltaRows=Object.entries(h.state.economy).filter(([,row])=>
    row?.npcMacroEconomy?.countryId==='DDD');
  assert.ok(deltaSnapshot, 'the macro checkpoint must be readable through its canonical snapshot API: '+JSON.stringify({result,economyKeys:Object.keys(h.state.economy),economyRows:Object.fromEntries(Object.entries(h.state.economy).map(([key,row])=>[key,Object.keys(row||{})]))}));
  assert.equal(deltaSnapshot.lastProcessedTurn,3,
    'the evidence-backed macro checkpoint may progress independently of an unavailable Resource ledger');
  assert.equal(persistedDeltaRows.length,1,
    'the authoritative Finance/economy state must contain exactly one canonical DDD checkpoint');
  assert.equal(h.state.finance.DDD.available,900,
    'the NPC macro update must not change Treasury');
  assert.equal(h.state.resource.DDD,undefined,
    'unobserved Resource state must not be replaced by a synthetic empty inventory');
  const call=h.npcConsumptionCalls.find(row=>row.countryId==='DDD');
  assert.ok(call,'the existing national-demand adapter must report the resource evidence gap');
  assert.equal(h.npcTradeIntentRefreshCalls.some(row=>row.countryId==='DDD'),false,
    'no public trade intent may be generated without observed national resource demand');
  assert.equal(h.npcIndustryCalls.filter(row=>row.countryId==='DDD').length,1,
    'aggregate industry is processed once even when Resource evidence is unavailable');
});

test('NPC inventory debit failures stop the world day and remain failures on a same-turn retry', async () => {
  const h = createHarness();
  h.setNpcConsumptionResult({
    status: 'ACTIVE', publishStatus: 'APPLIED', consumedResourceCount: 0,
    resources: [{ resourceId: 'steel', consumeStatus: 'INVENTORY_VERSION_CONFLICT' }]
  });
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const first = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(first.status, 'PARTIAL');
  assert.equal(first.failedCountries, 3);
  assert.equal(first.failures.every(row =>
    row.reason === 'NPC_AGGREGATE_INDUSTRY_BLOCKED:NPC_INVENTORY_CONSUMPTION_DEBIT_FAILED'), true);
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, null,
    'a failed NPC inventory debit must prevent the global simulation day from committing');

  const callsBeforeRetry = h.npcConsumptionCalls.length;
  const industryCallsBeforeRetry = h.npcIndustryCalls.length;
  const retry = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(retry.status, 'PARTIAL');
  assert.equal(retry.failedCountries, 3);
  assert.equal(h.npcConsumptionCalls.length, callsBeforeRetry,
    'a persisted same-turn failed debit is reported, not executed again');
  assert.equal(h.npcIndustryCalls.length, industryCallsBeforeRetry,
    'retrying an existing failed demand checkpoint must not repeat industry processing');
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, null);
});

test('world finalizer fails closed and does not commit a day when aggregate industry runtime is unavailable', async () => {
  const h = createHarness();
  delete h.context.Omega.AutonomousNpcIndustryRuntime;
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const result = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.failedCountries, 3);
  assert.deepEqual(Array.from(result.failures, row => row.countryId).sort(), ['BBB','CCC','DDD']);
  assert.ok(result.failures.every(row => row.reason ===
    'NPC_AGGREGATE_INDUSTRY_BLOCKED:NPC_INDUSTRY_RUNTIME_NOT_READY'));
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, null,
    'the global day must remain uncommitted until every NPC aggregate result is available');
});

test('global macro pass defers when the authoritative player country cannot be resolved', async () => {
  const h = createHarness();
  h.state.simulation.session.playerCountryId = null;
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const result = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(result.status, 'DEFERRED');
  assert.equal(result.reason, 'PLAYER_COUNTRY_ID_UNAVAILABLE');
  assert.equal(h.financeApplications.length, 0,
    'macro pass must not accidentally treat the unresolved player country as an NPC');
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, null);
});

test('Finance failure on first macro day preserves its prior applied turn and catches up next day', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finance = h.context.OmegaFinanceMinistry;
  const apply = finance.applyNpcMacroGdp.bind(finance);
  let failFirstBetaApplication = true;
  finance.applyNpcMacroGdp = (countryId, options = {}) => {
    if (countryId === 'BBB' && options.turn === 3 && failFirstBetaApplication) {
      failFirstBetaApplication = false;
      return { ok:false, reason:'TEMPORARY_FINANCE_FAILURE', processed:0 };
    }
    return apply(countryId, options);
  };
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const first = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(first.status, 'PARTIAL');
  assert.equal(h.state.economy.BBB.npcMacroEconomy.financeGdpAppliedTurn, 2,
    'the first uncommitted GDP day remains the Finance catch-up anchor');
  assert.equal(h.state.economy.BBB.gdp, 2500000,
    'failed NPC GDP application must not mutate GDP');
  h.state.simulation.turn = 4;
  const second = await finalizer.handler({ turn:4, stepDurationMs:86400000, state:h.state });
  assert.equal(second.status, 'COMPLETED');
  const betaApplication = h.financeApplications.find(row => row.countryId === 'BBB' && row.turn === 4);
  assert.ok(betaApplication);
  assert.equal(betaApplication.elapsedTurns, 2,
    'Finance must apply the two elapsed game days from the last successful GDP checkpoint');
  assert.equal(h.state.economy.BBB.npcMacroEconomy.financeGdpAppliedTurn, 4);
});

test('world finalizer is idempotent per turn and event end transitions into recovery without replaying shocks', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const first = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, 3,
    'the completed global turn marker must be persisted on the authoritative simulation state');
  const calls = h.financeApplications.length;
  const replay = await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  assert.equal(first.status, 'COMPLETED');
  assert.equal(replay.status, 'DUPLICATE');
  assert.equal(h.financeApplications.length, calls,
    'a replay of the same committed game day must not apply Finance a second time');
  h.state.foreign.BBB.relations.CCC.war_state = false;
  h.state.foreign.BBB.relations.CCC.sanctions = false;
  h.state.simulation.turn = 4;
  const next = await finalizer.handler({ turn:4, stepDurationMs:86400000, state:h.state });
  assert.equal(next.status, 'COMPLETED');
  const state = h.state.simulation.worldMacroEconomyV1;
  assert.equal(state.activeEvents['REGIONAL_WAR:BBB:CCC'], undefined);
  assert.ok(state.eventHistory.some(event => event.eventType === 'REGIONAL_WAR' &&
    event.status === 'ENDED' && event.recoveryUntilTurn === 34));
  assert.ok(h.state.economy.BBB.npcMacroEconomy.eventGrowthAdjustmentPp > 0,
    'post-war reconstruction is a temporary annual modifier, not an immediate GDP level grant');
});

test('commodity market indices use cleared prices and keep country dependency unobserved without trade evidence', async () => {
  const h = createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  await finalizer.handler({ turn:3, stepDurationMs:86400000, state:h.state });
  const macro = h.state.simulation.worldMacroEconomyV1;
  assert.equal(macro.commodityIndices.crudeOil.index, 100);
  h.setCommodityQuotePrice(110);
  h.state.simulation.turn = 4;
  await finalizer.handler({ turn:4, stepDurationMs:86400000, state:h.state });
  assert.equal(macro.commodityIndices.crudeOil.index, 110);
  assert.ok(macro.commodityEvents.some(event => event.eventType === 'GLOBAL_COMMODITY_PRICE_SHOCK' &&
    event.groupId === 'crudeOil' && event.direction === 'UP'));
  assert.equal(h.state.economy.BBB.npcMacroEconomy.commodityExposure.status, 'UNOBSERVED',
    'recorded resource endowment or an orderbook price alone does not establish net import/export dependency');
});

test('country indicator weights renormalize over observed values and never turn UNOBSERVED into zero', async () => {
  const h = createHarness();
  const source = h.context.__OMEGA_NPC_MACRO_FIXTURES__.worldProfiles.countries.BBB;
  source.indicators.inflationCurrencyStability.score = null;
  source.indicators.inflationCurrencyStability.availability = 'UNOBSERVED';
  const api = h.context.Omega.NpcNationalMacroEconomy;
  await api.init();
  const result = api.getCountryMacroProfile('BBB');
  assert.equal(result.weightedEconomicScore, 60);
  assert.equal(result.indicatorWeightAvailable, 90);
  assert.equal(result.indicatorCoveragePct, 90);
  assert.equal(result.indicators.inflationCurrencyStability.score, null);
  assert.equal(result.indicators.inflationCurrencyStability.availability, 'UNOBSERVED');
  assert.equal(result.indicators.inflationCurrencyStability.weight, 10);
});

test('estimated peer values remain visible but never affect weighted GDP growth inputs', async () => {
  const estimatedHarness = createHarness();
  const estimatedSource = estimatedHarness.context.__OMEGA_NPC_MACRO_FIXTURES__.worldProfiles.countries.BBB;
  estimatedSource.indicators.inflationCurrencyStability.score = 45;
  estimatedSource.indicators.inflationCurrencyStability.availability = 'ESTIMATED';
  estimatedSource.indicators.inflationCurrencyStability.availableComponentCount = 0;
  estimatedSource.indicators.inflationCurrencyStability.estimatedComponentCount = 1;
  estimatedSource.indicators.inflationCurrencyStability.coveragePct = 0;
  estimatedSource.indicators.inflationCurrencyStability.estimation = {
    method: 'OBSERVED_PEER_GROUP_ARITHMETIC_MEAN',
    peerScope: 'WORLD_BANK_REGION_AND_INCOME_GROUP',
    peerCountryCount: 5,
    observedCountryCount: 120
  };
  const baselineHarness = createHarness();
  const baselineSource = baselineHarness.context.__OMEGA_NPC_MACRO_FIXTURES__.worldProfiles.countries.BBB;
  baselineSource.indicators.inflationCurrencyStability.score = null;
  baselineSource.indicators.inflationCurrencyStability.availability = 'UNOBSERVED';
  baselineSource.indicators.inflationCurrencyStability.availableComponentCount = 0;
  baselineSource.indicators.inflationCurrencyStability.estimatedComponentCount = 0;
  baselineSource.indicators.inflationCurrencyStability.coveragePct = 0;
  baselineSource.indicators.inflationCurrencyStability.estimation = null;
  const estimatedApi = estimatedHarness.context.Omega.NpcNationalMacroEconomy;
  const baselineApi = baselineHarness.context.Omega.NpcNationalMacroEconomy;
  await Promise.all([estimatedApi.init(), baselineApi.init()]);
  const estimatedResult = estimatedApi.getCountryMacroProfile('BBB');
  const baselineResult = baselineApi.getCountryMacroProfile('BBB');
  assert.equal(estimatedResult.weightedEconomicScore, baselineResult.weightedEconomicScore);
  assert.equal(estimatedResult.indicatorWeightAvailable, baselineResult.indicatorWeightAvailable);
  assert.equal(estimatedResult.indicatorCoveragePct, baselineResult.indicatorCoveragePct);
  assert.ok(estimatedResult.indicatorWeightAvailable < 100);
  assert.equal(estimatedResult.indicators.inflationCurrencyStability.score, null);
  assert.equal(estimatedResult.indicators.inflationCurrencyStability.availability, 'ESTIMATED');
  assert.equal(estimatedResult.indicators.inflationCurrencyStability.estimatedComponentCount, 1);
  assert.equal(estimatedResult.indicators.inflationCurrencyStability.estimation.peerCountryCount, 5);
});

test('197-country NPC macro enforces a bounded per-device workload, preserves priority overrides, and catches up elapsed days over 100 game days', async () => {
  const h = createHarness({ rosterSize: 197, shiftDays: 12, maxPriorityCountriesPerTurn: 8 });
  const init = await h.context.Omega.NpcNationalMacroEconomy.init();
  const expectedCycleDays = Math.max(12, Math.ceil((197 - 1) /
    (rules.worldMacro.maxCountriesPerTurnStandard -
      rules.worldMacro.maxPriorityCountriesPerTurnStandard)));
  assert.equal(init.coreCountryCount, 197);
  assert.equal(init.worldProfileCountryCount, 197);
  assert.equal(h.context.Omega.NpcNationalMacroEconomy.diagnostics().worldProfileMetricCalculations, 197,
    'static country indicators are prepared once during initialization');

  const playerId = h.state.simulation.session?.playerCountryId || h.profiles[0].iso3;
  const npcOrder = h.profiles.map(profile => profile.iso3).sort()
    .filter(countryId => countryId !== playerId);
  const countryForShift = shift => npcOrder.find((countryId, index) => index % expectedCycleDays === shift);
  const friendCountry = countryForShift(expectedCycleDays - 1); // Last regular slot; early priority must not lose it.
  const tradeCountry = countryForShift(expectedCycleDays - 2);
  const warCountry = countryForShift(expectedCycleDays - 3);
  const activeCountry = countryForShift(expectedCycleDays - 4);
  h.state.foreign[playerId] = { relations: {
    [friendCountry]: { overall: 82, friend: true, status: 'FRIEND' }
  } };
  h.state.resource = h.state.resource || {};
  h.state.resource[friendCountry] = {
    demandRuntime: { lastTurn: -1, status: 'ACTIVE', publishStatus: 'APPLIED', byResource: {} },
    npcAggregateOutputRuntime: { lastAccruedTurn: -5, status: 'ACCRUED' }
  };
  h.state.trade[playerId] = {
    importRequests: [{ partnerCountryId: tradeCountry, status: 'PENDING', resourceId: 'iron_ore' }]
  };
  h.state.foreign[warCountry] = { relations: {
    [h.profiles[34].iso3]: { status: 'WAR', war_state: true }
  } };
  h.state.simulation.worldSimulationScheduler = {
    activeCountries: {
      [activeCountry]: { priority: 88, reason: 'PLAYER_RELATION_EVENT', expiresAtTurn: 0, lastActivatedTurn: 0 }
    }
  };

  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const dailyResults = [];
  let firstScheduledFriendSlotVerified = false;
  for (let turn = 0; turn < 100; turn += 1) {
    h.state.simulation.turn = turn;
    const result = await finalizer.handler({ turn, stepDurationMs: 86400000, state: h.state });
    const completionEvent = h.publishedEvents.at(-1);
    assert.equal(completionEvent?.type, 'OMEGA_NPC_WORLD_MACRO_REFRESH_READY',
      'the NPC macro finalizer must publish a distinct post-finalizer UI refresh event');
    assert.equal(completionEvent.detail.turn, turn);
    assert.equal(completionEvent.detail.status, result.status);
    assert.equal(completionEvent.detail.processedCountries, result.processedCountries);
    assert.equal(completionEvent.detail.tradeIntents.rowsPublished, result.tradeIntents.rowsPublished);
    assert.equal(completionEvent.tradeIntentRefreshCount,
      h.npcTradeIntentRefreshCalls.length,
      'the completion event is published only after every selected country EOI refresh has returned');
    assert.equal(h.npcTradeIntentRefreshCalls.filter(row => row.turn === turn).length,
      result.processedCountries,
      'completion is not announced before this turn’s country EOI refreshes have all run');
    if (turn === expectedCycleDays - 1) {
      const firstScheduledFriendRow = h.state.simulation.worldMacroEconomyV1.countrySchedule.countries[friendCountry];
      assert.equal(firstScheduledFriendRow.lastScheduledTurn, expectedCycleDays - 1,
        'the original staggered slot must still run after earlier priority passes');
      assert.equal(firstScheduledFriendRow.nextDueTurn, expectedCycleDays * 2 - 1,
        'the next regular pass remains one full effective cycle after its scheduled day');
      firstScheduledFriendSlotVerified = true;
    }
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.failures.slice(0, 3)));
    assert.equal(result.countryCount, 197);
    assert.equal(result.totalNpcCountries, 196);
    assert.equal(result.skippedPlayerCountry, 1);
    assert.equal(result.countryShiftDays, expectedCycleDays);
    assert.ok(result.performance.scheduledCountries >= 3 && result.performance.scheduledCountries <= 4,
      'the effective stagger assigns at most four regular NPC countries per standard-device day');
    assert.ok(result.processedCountries >= result.performance.scheduledCountries);
    assert.ok(result.processedCountries <= result.performance.maxCountriesPerTurn,
      'scheduled and priority work must share one hard total-country budget');
    assert.ok(result.performance.priorityCountries <= result.performance.maxPriorityCountriesPerTurn);
    assert.equal(result.performance.deviceProfile, 'STANDARD');
    assert.equal(result.performance.maxCountriesPerTurn, rules.worldMacro.maxCountriesPerTurnStandard);
    assert.equal(result.tradeIntents.refreshedCountries,result.processedCountries,
      'every processed NPC country must refresh its public Trade EOI during the same macro pass');
    assert.equal(result.tradeIntents.refreshFailures,0);
    assert.equal(result.tradeIntents.rowsPublished,result.processedCountries,
      'the synthetic demand fixture publishes one independently checked EOI row per processed country');
    assert.equal(result.performance.publicTradeIntentRefreshes,result.processedCountries);
    assert.ok(result.performance.yields >= Math.floor(result.processedCountries / 4),
      'large batches cooperatively yield at least every four country checkpoints');
    assert.equal(result.performance.worldProfileMetricCalculations, 197,
      'daily shifts reuse the 197 precomputed static profile scores and risks');
    dailyResults.push(result);
  }

  assert.equal(h.publishedEvents.filter(event => event.type === 'OMEGA_NPC_WORLD_MACRO_REFRESH_READY').length, 100,
    'one post-finalizer macro completion notification is published for every completed Game Day');
  const firstFiveDays = dailyResults.slice(0,5);
  const firstFiveCountries = firstFiveDays.reduce((sum,row)=>sum+row.processedCountries,0);
  const firstFiveEoiRefreshes = firstFiveDays.reduce((sum,row)=>sum+row.tradeIntents.refreshedCountries,0);
  assert.ok(firstFiveCountries >= 20 &&
    firstFiveCountries <= 5 * rules.worldMacro.maxCountriesPerTurnStandard,
    'the first five game days must cover at least five days of reserved regular work without exceeding the hard per-day country budget');
  assert.equal(firstFiveEoiRefreshes,firstFiveCountries,
    'each of those first-five-day NPC passes must publish or refresh its country Trade EOI in the same turn');

  const callCounts = new Map();
  for (const row of h.npcConsumptionCalls) callCounts.set(row.countryId, (callCounts.get(row.countryId) || 0) + 1);
  assert.equal(callCounts.size, 196, 'all 196 NPC countries must receive their scheduled passes');
  assert.ok(Array.from(callCounts.values()).every(count => count >= 2),
    'each country must complete both scheduled passes in the 100-day window');
  assert.equal(h.npcIndustryCalls.length, h.npcConsumptionCalls.length,
    'each demand pass receives exactly one matching aggregate-industry pass');
  assert.equal(h.npcTradeIntentRefreshCalls.length, h.npcConsumptionCalls.length,
    'every successfully completed NPC macro/demand pass must refresh its public Trade EOI without a separate full AI scheduler visit');
  assert.ok(h.npcTradeIntentRefreshCalls.every(row => row.playerCountryId === playerId),
    'the public Trade EOI refresh must retain the selected player-country boundary');
  assert.ok(h.npcTradeIntentRefreshCalls.every(row =>
    row.demandSnapshotProvided &&
    row.demandSnapshotCountryId === row.countryId &&
    row.demandSnapshotTurn === row.turn),
    'each NPC EOI refresh must reuse its committed same-country, same-turn demand rows');
  const friendTurnZeroIndustry = h.npcIndustryCalls.find(row =>
    row.countryId === friendCountry && row.turn === 0 &&
    row.elapsedTurns === 1 && row.outputElapsedTurns === 5);
  assert.ok(friendTurnZeroIndustry,
    'factory-output catch-up uses its own resource checkpoint even when the demand cursor is newer: ' +
    JSON.stringify({
      friendCountry,
      turnZeroIndustry: h.npcIndustryCalls.filter(row => row.turn === 0)
        .map(row => ({ countryId: row.countryId, elapsedTurns: row.elapsedTurns,
          outputElapsedTurns: row.outputElapsedTurns })),
      turnZeroProcessed: Object.values(h.state.simulation.worldMacroEconomyV1.countrySchedule.countries)
        .filter(row => row.lastProcessedTurn === 0).map(row => row.countryId)
    }));
  assert.ok(h.npcConsumptionCalls.every(row => row.receivedPrecomputedIndustry));
  assert.ok(h.npcConsumptionCalls.every(row => Number.isInteger(row.elapsedTurns) && row.elapsedTurns >= 1));

  for (const countryId of [friendCountry, tradeCountry, warCountry, activeCountry]) {
    assert.ok(h.npcConsumptionCalls.some(row => row.countryId === countryId && row.turn === 0),
      'player relations, active trade, war and scheduler-active countries are promoted ahead of their shift: ' + countryId);
  }
  const friendPasses = h.npcConsumptionCalls
    .filter(row => row.countryId === friendCountry)
    .sort((a, b) => a.turn - b.turn);
  const scheduledFriendTurn = expectedCycleDays - 1;
  const firstScheduledFriendPass = friendPasses.find(row => row.turn === scheduledFriendTurn);
  const priorFriendPass = friendPasses.filter(row => row.turn < scheduledFriendTurn).at(-1);
  assert.ok(firstScheduledFriendPass && priorFriendPass,
    'the friend-priority country must still receive its original staggered scheduled pass');
  assert.equal(firstScheduledFriendPass.elapsedTurns, scheduledFriendTurn - priorFriendPass.turn,
    'each catch-up interval starts at the last successful country pass, including earlier priority passes');

  const schedule = h.state.simulation.worldMacroEconomyV1.countrySchedule;
  assert.equal(firstScheduledFriendSlotVerified, true);
  assert.equal(schedule.countries[friendCountry].lastScheduledTurn,
    scheduledFriendTurn + expectedCycleDays,
    'the friend country completes the second effective stagger slot within the 100-day run');
  assert.equal(schedule.countries[friendCountry].nextDueTurn,
    scheduledFriendTurn + 2 * expectedCycleDays,
    'the next due day remains one effective stagger cycle after the second scheduled pass');
  const npcRows = Object.values(schedule.countries).filter(row => row.countryId !== playerId);
  assert.equal(npcRows.length, 196);
  assert.ok(npcRows.every(row => row.lastScheduledTurn !== null && row.nextDueTurn > 99),
    'each country keeps its stable 12-day shift cursor after completing its scheduled pass');
  assert.equal(h.state.simulation.worldMacroEconomyV1.lastProcessedTurn, 99);
  const diagnostics = h.context.Omega.NpcNationalMacroEconomy.diagnostics();
  assert.equal(diagnostics.worldProfileMetricCalculations, 197);
  assert.ok(diagnostics.countryRecordIndexHits > 0);
  assert.ok(Number.isFinite(diagnostics.worldPassLastPerformance.durationMs));
  assert.ok(Number.isFinite(diagnostics.worldPassLastPerformance.maxCountryMs));
});

test('NPC macro finalizer subtracts same-turn World Simulation Scheduler work from the combined daily budget', async () => {
  const h = createHarness({ rosterSize: 197, shiftDays: 12, maxPriorityCountriesPerTurn: 8 });
  await h.context.Omega.NpcNationalMacroEconomy.init();
  h.context.navigator = { userAgent: 'Android 17 Mobile', deviceMemory: 4, hardwareConcurrency: 8 };
  const npcIds = h.profiles.map(profile => profile.iso3)
    .filter(countryId => countryId !== h.state.simulation.session.playerCountryId);
  h.context.Omega.WorldSimulationScheduler = {
    diagnostics() {
      return { lastBatch: { turn: 3, activeCountryIds: npcIds.slice(0, 2),
        macroCountryIds: npcIds.slice(2, 6) } };
    }
  };
  h.state.simulation.turn = 3;
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');
  const result = await finalizer.handler({ turn: 3, stepDurationMs: 86400000, state: h.state });
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.performance.schedulerCountriesUsed, 6);
  assert.equal(result.performance.maxCombinedCountriesPerTurn, 8);
  assert.equal(result.performance.maxCountriesPerTurn, 2,
    'only the two remaining country slots can be consumed by the finalizer');
  assert.equal(result.performance.schedulerBudgetSource, 'CURRENT_TURN_SCHEDULER_DIAGNOSTICS');
  assert.equal(result.performance.combinedCountriesProcessed,
    result.performance.schedulerCountriesUsed + result.processedCountries);
  assert.ok(result.performance.combinedCountriesProcessed <= 8,
    'the two sequential schedulers cannot exceed the shared mobile per-day ceiling');
});

test('mobile NPC macro finalizer caps priority + scheduled passes and preserves overdue work across profile migration', async () => {
  const h = createHarness({ rosterSize: 197, shiftDays: 12, maxPriorityCountriesPerTurn: 8 });
  const init = await h.context.Omega.NpcNationalMacroEconomy.init();
  assert.equal(init.coreCountryCount, 197);
  const playerId = h.state.simulation.session.playerCountryId;
  const npcIds = h.profiles.map(profile => profile.iso3).filter(countryId => countryId !== playerId);
  const priorityCountries = npcIds.slice(-2);
  h.state.simulation.worldSimulationScheduler = {
    activeCountries: Object.fromEntries(priorityCountries.map(countryId => [countryId, {
      priority: 90, reason: 'MOBILE_BUDGET_REGRESSION', expiresAtTurn: 20
    }]))
  };
  const finalizer = h.finalizers.get('omega.world-macro-economy.v1');

  // First create a standard-device schedule, then simulate an old cadence with
  // an overdue country before switching to Android's stricter profile.
  h.state.simulation.turn = 0;
  const standardResult = await finalizer.handler({ turn: 0, stepDurationMs: 86400000, state: h.state });
  assert.equal(standardResult.performance.deviceProfile, 'STANDARD');
  assert.equal(standardResult.performance.maxCountriesPerTurn, rules.worldMacro.maxCountriesPerTurnStandard);
  const schedule = h.state.simulation.worldMacroEconomyV1.countrySchedule;
  const overdueCountry = npcIds[0];
  assert.equal(schedule.countries[overdueCountry].lastProcessedTurn, 0,
    'the selected first-slot country must be committed before the migration fixture');
  schedule.cycleDays = 12;
  schedule.countries[overdueCountry].nextDueTurn = 0;
  h.context.navigator = { userAgent: 'Android 17 Mobile', deviceMemory: 4, hardwareConcurrency: 8 };

  for (let turn = 1; turn < 8; turn += 1) {
    h.state.simulation.turn = turn;
    const result = await finalizer.handler({ turn, stepDurationMs: 86400000, state: h.state });
    assert.equal(result.status, 'COMPLETED', JSON.stringify(result.failures.slice(0, 3)));
    assert.equal(result.performance.deviceProfile, 'CONSTRAINED');
    assert.equal(result.performance.maxCountriesPerTurn, rules.worldMacro.maxCountriesPerTurnMobile);
    assert.equal(result.performance.maxPriorityCountriesPerTurn, rules.worldMacro.maxPriorityCountriesPerTurnMobile);
    assert.ok(result.processedCountries <= 4,
      'priority and regular country passes must share the four-country mobile finalizer allocation');
    assert.ok(result.priorityCountries <= 1,
      'mobile priority work must not consume more than its reserved share of the finalizer allocation');
    assert.equal(result.priorityCountries, 1,
      'the highest-priority non-due country is selected within the shared mobile budget');
    assert.equal(result.performance.regularCountryCapacity, 3);
    assert.ok(result.performance.selectedScheduledCountries <= 3,
      'regular overdue work must fit in the three remaining mobile finalizer slots');
    assert.equal(result.performance.selectedCountries, result.processedCountries);
    assert.ok(result.countryShiftDays >= 66,
      'the mobile stagger must account for the three regular finalizer slots left after priority capacity');
    assert.ok(result.performance.yields >= Math.floor(result.processedCountries / 2),
      'mobile processing must yield at least every two completed country passes');
    if (turn === 1) {
      assert.equal(h.state.simulation.worldMacroEconomyV1.countrySchedule
        .countries[overdueCountry].lastProcessedTurn, 1,
        'the legacy overdue country must remain eligible after switching to the mobile cadence');
    }
  }
});
test('static shell, server bootstrap and offline cache load the same runtime/config',()=>{
  const staticIndex=indexHtml.indexOf('omega_npc_national_macro_economy_runtime_v1.js');
  const staticTrade=indexHtml.indexOf('omega_global_trade_system.js');
  const staticBilateral=indexHtml.indexOf('omega_bilateral_trade_agreement_system_v1.js');
  const staticAutonomousTrade=indexHtml.indexOf('omega_autonomous_national_trade_decision_engine_v1.js');
  const serverRuntime=serverBootstrap.indexOf("'omega_npc_national_macro_economy_runtime_v1.js'");
  const serverTrade=serverBootstrap.indexOf("'omega_global_trade_system.js'");
  const serverBilateral=serverBootstrap.indexOf("'omega_bilateral_trade_agreement_system_v1.js'");
  const serverAutonomousTrade=serverBootstrap.indexOf("'omega_autonomous_national_trade_decision_engine_v1.js'");
  assert.ok(staticRuntimeAfterTrade(staticIndex,staticTrade));
  assert.ok(staticBilateral>staticTrade,'browser boot must load Bilateral Trade after its Global Trade dependency');
  assert.ok(staticAutonomousTrade>staticBilateral,'browser boot must load the decision orchestrator after Bilateral Trade');
  assert.ok(serverRuntime>serverTrade);
  assert.ok(serverBilateral>serverTrade,'server boot must load the same Bilateral Trade runtime');
  assert.ok(serverAutonomousTrade>serverBilateral,'server boot must load the decision orchestrator after Bilateral Trade');
  const shellCacheMatch = offlineShell.match(/CACHE_NAME = "omega-offline-atlas-shell-v([0-9]+)"/);
  assert.ok(shellCacheMatch && Number(shellCacheMatch[1]) > 129,
    'the offline shell must include the current runtime generation');
  assert.match(offlineShell,/omega_bilateral_trade_agreement_system_v1\.js/);
  assert.match(offlineShell,/omega_autonomous_national_trade_decision_engine_v1\.js/);
  assert.match(offlineShell,/omega_autonomous_national_trade_decision_rules_v1\.json/);
  assert.match(indexHtml,/omega_national_accounts_runtime_v1\.js/);
  assert.match(serverBootstrap,/omega_national_accounts_runtime_v1\.js/);
  assert.match(offlineShell,/\.\/national_accounts_rules_v1\.json/);
  assert.match(offlineShell,/\.\/omega_national_accounts_runtime_v1\.js/);
  assert.match(offlineShell,/\.\/npc_national_macro_economy_rules_v1\.json/);
  assert.match(offlineShell,/\.\/omega_world_macro_country_profiles_v1\.json/);
  assert.match(offlineShell,/\.\/omega_npc_national_macro_economy_runtime_v1\.js/);
  assert.match(runtimeSource,/registerTurnFinalizer/);
  assert.doesNotMatch(runtimeSource,/registerCountryHandler\s*\(/);
  assert.doesNotMatch(runtimeSource,/setInterval|requestAnimationFrame|new Worker\s*\(/);
});
function staticRuntimeAfterTrade(runtimeIndex,tradeIndex){return runtimeIndex>tradeIndex&&runtimeIndex>=0&&tradeIndex>=0;}


test('NPC public Trade EOI reuses committed post-consumption demand rows with read-only fallback', () => {
  const macro = readFileSync('omega_npc_national_macro_economy_runtime_v1.js', 'utf8');
  const trade = readFileSync('omega_autonomous_national_trade_decision_engine_v1.js', 'utf8');
  const demand = readFileSync('omega_resource_national_demand_runtime_v1.js', 'utf8');
  assert.match(macro, /function npcPublicTradeDemandSnapshot\(/);
  assert.match(macro, /demandSnapshot:npcPublicTradeDemandSnapshot\(countryId, turn, demandResult\)/);
  assert.ok(macro.includes("refreshNpcPublicTradeIntents(countryId, context, turn, savedDemand)"),
    'same-turn replay must reuse the persisted demand checkpoint');
  assert.ok(macro.includes("refreshNpcPublicTradeIntents(countryId, context, turn, consumption)"),
    'fresh country pass must reuse the committed post-consumption rows');
  assert.match(trade, /context && context\.demandSnapshot/);
  assert.match(trade, /demandApi\.evaluateDemand\(countryId\)/);
  assert.match(trade, /plan\.publicIntentsUpdatedTurn/);
  assert.match(demand, /evaluateDemand:\s*evaluateDemand/);
  const start = demand.indexOf('function evaluateDemand(countryId)');
  const end = demand.indexOf('function diagnostics()', start);
  assert.ok(start >= 0 && end > start);
  const readOnly = demand.slice(start, end);
  assert.doesNotMatch(readOnly, /dispatch\(|dispatchCommand\(|stateTransaction\.set|\.inventory\s*=/);
  assert.match(readOnly, /mode:\s*'READ_ONLY'/);
  assert.match(readOnly, /stateMutation:\s*false/);
});

test('settled foreign investment contributes host-country investment, GDP progression and real shared-pool employment evidence',async()=>{
  const h=createHarness();
  await h.context.Omega.NpcNationalMacroEconomy.init();
  const firstResult=await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB',{turn:3,state:h.state,stepDurationMs:86400000});
  assert.equal(firstResult.status,'CHECKPOINTED',JSON.stringify(firstResult));
  h.state.simulation.turn=4;
  h.state.finance.BBB.omegaFinance.foreignInvestmentLedger=[{
    transferId:'FDI:AAA:BBB:AURORA_INDUSTRIAL_GROUP:MACRO-001',
    investorCountryId:'AAA',hostCountryId:'BBB',companyId:'AURORA_INDUSTRIAL_GROUP',
    amountUsd:250000,status:'SETTLED',turn:4,authority:'OMEGA_PRIVATE_CROSS_BORDER_INVESTMENT_RUNTIME_V1'
  }];
  h.state.economy.BBB.productionAssets.push({
    id:'FDI-FACTORY-BBB-001',factoryType:'STEEL_WORKS',status:'OPERATIONAL',productionEnabled:true,
    foreignInvestmentSources:[{transferId:'FDI:AAA:BBB:AURORA_INDUSTRIAL_GROUP:MACRO-001',
      investorCountryId:'AAA',investorCompanyId:'AURORA_INDUSTRIAL_GROUP',amount:50000}],
    foreignInvestmentCapexAmount:50000,foreignInvestmentCommissionedTurn:4,
    employment:{jobsSupported:120,jobsFilled:105}
  });
  const nextResult=await h.context.Omega.NpcNationalMacroEconomy.processCountry('BBB',{
    turn:4,state:h.state,stepDurationMs:86400000
  });
  assert.equal(nextResult.status,'CHECKPOINTED',JSON.stringify(nextResult));
  const checkpoint=h.state.economy.BBB.npcMacroEconomy;
  const evidence=checkpoint.liveActivity.foreignInvestmentEvidence;
  assert.equal(evidence.availability,'AVAILABLE');
  assert.equal(evidence.value.settledForeignInvestmentReceiptUsd,250000);
  assert.equal(evidence.value.settledForeignInvestmentCount,1);
  assert.equal(evidence.value.foreignFundedFactoryCount,1);
  assert.equal(evidence.value.activeForeignFundedFactoryCount,1);
  assert.equal(evidence.value.newlyCommissionedForeignFundedFactoryCount,1);
  assert.equal(evidence.value.foreignFundedJobsSupported,120);
  assert.equal(evidence.value.foreignFundedJobsFilled,105);
  assert.equal(evidence.value.newlyCommissionedForeignInvestmentCapexUsd,500);
  assert.equal(checkpoint.progression.evidenceAvailability.foreignInvestment,'AVAILABLE');
  assert.ok(checkpoint.progression.foreignInvestmentGrowthContributionPp>0);
  assert.ok(checkpoint.progression.investmentActivityIndex>100);
  assert.equal(h.state.economy.BBB.productionAssets.length,3,
    'FDI evidence reads the same country productionAssets pool used by government and domestic private factories');
});


test('NPC macro country finalizer delegates industry once per NPC country on fresh and replayed macro turns', () => {
  const source = readFileSync('omega_npc_national_macro_economy_runtime_v1.js', 'utf8');
  for (const requiredText of [
    'async function processNpcIndustryCountry(countryId, context, turn, previousMacroCheckpoint)',
    'industry.processCountry(countryId, {',
    'const industry = await processNpcIndustryCountry(countryId, context, turn, previous);',
    'finance: replay || null, industry',
    'finance: financeResult,',
    'industry'
  ]) assert.ok(source.includes(requiredText), requiredText);
  assert.ok(source.includes('skippedPlayer: playerId') || source.includes('skippedPlayer'));
});
