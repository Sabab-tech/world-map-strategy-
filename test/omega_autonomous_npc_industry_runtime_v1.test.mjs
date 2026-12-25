import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const baselineData = JSON.parse(readFileSync('country_factory_starting_baseline_v1.json', 'utf8'));
const catalogData = JSON.parse(readFileSync('resource_industrial_catalog_v1.json', 'utf8'));
const economyRules = JSON.parse(readFileSync('resource_economy_rules.json', 'utf8'));
const industrialDevelopmentRules = JSON.parse(readFileSync('omega_autonomous_npc_industry_rules_v1.json', 'utf8'));
const engineSource = readFileSync('omega_autonomous_npc_industry_runtime_v1.js', 'utf8');
const countryIds = Object.keys(baselineData.countries || {}).sort();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createHarness(options = {}) {
  const playerCountryId = options.playerCountryId || 'USA';
  const state = {
    simulation: { turn: 1, date: options.date || '2026-01-01T00:00:00.000Z', session: { playerCountryId } },
    economy: {},
    resource: {},
    population: {},
    transport: {},
    finance: {}
  };
  const callStats = {
    productionCalls: 0,
    projectAdvanceCalls: 0,
    buildProposalCalls: 0,
    baselineLoads: 0,
    catalogLoads: 0,
    commandCommits: 0,
    aggregateOutputAccrualCalls: 0,
    aggregateOutputPayloads: []
  };
  const commandHandlers = new Map();
  const listeners = new Map();

  function addCountry(countryId, population = 2000000) {
    const economy = {};
    Object.defineProperty(economy, 'productionAssets', {
      enumerable: true,
      configurable: false,
      get() {
        throw new Error('NPC_AGGREGATE_MUST_NOT_INSPECT_PRODUCTION_ASSETS:' + countryId);
      }
    });
    state.economy[countryId] = economy;
    state.population[countryId] = { totalPopulation: population };
    state.resource[countryId] = { inventoryUnits: {}, inventory: {}, production: {} };
    state.transport[countryId] = { infrastructure: { utilitySupply: {
      electricityMWhPerDay: 0, waterM3PerDay: 0, status: 'NOT_RECORDED'
    } } };
  }

  const baselineApi = {
    VERSION: '1.0.0',
    async init() {
      callStats.baselineLoads++;
      return { status: 'READY', countryCount: countryIds.length };
    },
    getCountryBaseline(countryId) {
      const row = baselineData.countries[countryId];
      return row ? clone(row) : null;
    }
  };
  const industrialNetwork = {
    catalog: catalogData,
    async loadCatalog() {
      callStats.catalogLoads++;
      context.OmegaResourceIndustrialCatalogData = catalogData;
      context.Omega.ResourceIndustrialCatalogData = catalogData;
      return {
        status: 'READY', count: Object.keys(catalogData.factoryProfiles || {}).length,
        catalog: clone(catalogData)
      };
    },
    advanceProjects() {
      callStats.projectAdvanceCalls++;
      throw new Error('NPC_AGGREGATE_MUST_NOT_ADVANCE_FACTORY_PROJECTS');
    }
  };
  const investment = {
    submitProposal() {
      callStats.buildProposalCalls++;
      throw new Error('NPC_AGGREGATE_MUST_NOT_SUBMIT_FACTORY_BUILD_PROPOSALS');
    }
  };
  const resourceEconomy = {
    processCountryWithOptions() {
      callStats.productionCalls++;
      throw new Error('NPC_AGGREGATE_MUST_NOT_EXECUTE_INDIVIDUAL_FACTORIES');
    }
  };
  const interoperability = {
    registerCommandHandler(type, owner, handler) {
      assert.equal(owner, 'economy');
      commandHandlers.set(type, handler);
      return true;
    },
    dispatchCommand(owner, type, countryId, payload, options = {}) {
      if (owner === 'resource' && type === 'OMEGA_RESOURCE_ECON_ACCRUE_NPC_AGGREGATE_OUTPUT') {
        callStats.aggregateOutputAccrualCalls++;
        callStats.aggregateOutputPayloads.push(clone(payload));
        const resource = state.resource[countryId] || (state.resource[countryId] = {});
        const previous = resource.npcAggregateOutputRuntime || {};
        if (Number(previous.lastAccruedTurn) >= Number(payload.toTurn)) {
          return { status: 'APPLIED', result: { accepted: true, duplicate: true,
            countryId, turn: payload.toTurn, outputResourceCount: 0, totalOutputQuantity: 0 } };
        }
        resource.npcAggregateOutputRuntime = {
          lastAccruedTurn: payload.toTurn,
          inputFingerprint: payload.inputFingerprint
        };
        return { status: 'APPLIED', result: { accepted: true, duplicate: false,
          status: 'NO_REALIZED_OUTPUT', countryId, turn: payload.toTurn,
          groupCount: payload.groups.length, outputResourceCount: 0, totalOutputQuantity: 0 } };
      }
      assert.equal(owner, 'economy');
      const handler = commandHandlers.get(type);
      if (!handler) return { status: 'UNAVAILABLE', reason: 'TEST_COMMAND_HANDLER_MISSING' };
      const country = state.economy[countryId] || (state.economy[countryId] = {});
      const transaction = {
        get(path) {
          if (path === 'economy.npcIndustryRuntimeV1') return country.npcIndustryRuntimeV1;
          if (path === 'economy.npcIndustrialDevelopmentV1') return country.npcIndustrialDevelopmentV1;
          if (path === 'economy.npcFactoryCounts') return country.npcFactoryCounts;
          if (path === 'economy.npcIndustryInputRevision') return country.npcIndustryInputRevision;
          throw new Error('UNEXPECTED_TEST_STATE_TRANSACTION_GET:' + path);
        },
        set(path, value) {
          if (path === 'economy.npcIndustryRuntimeV1') country.npcIndustryRuntimeV1 = clone(value);
          else if (path === 'economy.npcIndustrialDevelopmentV1') country.npcIndustrialDevelopmentV1 = clone(value);
          else if (path === 'economy.npcFactoryCounts') country.npcFactoryCounts = clone(value);
          else if (path === 'economy.npcIndustryInputRevision') country.npcIndustryInputRevision = value;
          else throw new Error('UNEXPECTED_TEST_STATE_TRANSACTION_SET:' + path);
        }
      };
      const result = handler({ countryId, payload }, { countryId, stateTransaction: transaction });
      if (result && result.accepted === true) {
        callStats.commandCommits += result.noStateChangeAccepted ? 0 : 1;
        return { status: 'APPLIED', result };
      }
      return { status: 'REJECTED', result };
    },
    emitEvent() { return { status: 'EMITTED' }; }
  };

  countryIds.forEach(countryId => addCountry(countryId, 1000000));
  if (options.country) {
    addCountry(options.country, options.population || 2000000);
    if (options.financeAvailable !== undefined)
      state.finance[options.country] = { available: options.financeAvailable };
  }

  const context = {
    console,
    Game: { state },
    gameState: state,
    OmegaCountryFactoryStartingBaselineV1: baselineApi,
    OmegaResourceIndustrialCatalogData: catalogData,
    OmegaResourceIndustrialNetwork: industrialNetwork,
    OmegaResourceEconomy: resourceEconomy,
    OmegaGovernmentInvestmentRuntimeV1: investment,
    __OmegaResourceEconomyRules: economyRules,
    OmegaMinistryInteroperability: interoperability,
    async fetch(url) {
      if (String(url).includes('resource_industrial_catalog_v1.json')) {
        return { ok: true, async json() { return clone(catalogData); } };
      }
      if (String(url).includes('omega_autonomous_npc_industry_rules_v1.json')) {
        return { ok: true, async json() { return clone(industrialDevelopmentRules); } };
      }
      throw new Error('UNEXPECTED_AGGREGATE_SOURCE_FETCH:' + url);
    },
    addEventListener(type, listener) {
      const rows = listeners.get(type) || [];
      rows.push(listener);
      listeners.set(type, rows);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event && event.type) || []) listener(event);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    }
  };
  context.Omega = {
    MinistryInteroperability: interoperability,
    CountryFactoryStartingBaselineV1: baselineApi,
    ResourceIndustrialCatalogData: catalogData,
    ResourceIndustrialNetwork: industrialNetwork,
    ResourceEconomy: resourceEconomy,
    GovernmentInvestmentRuntimeV1: investment,
    GlobalMarket: options.marketApi || null,
    Simulation: {
      world: { state },
      clock: { turn: 1, stepDurationMs: 86400000,
        simulationDate() { return state.simulation.date; } },
      getPlayerCountryId() { return state.simulation.session.playerCountryId; }
    }
  };
  context.globalThis = context;
  vm.runInNewContext(engineSource, context, {
    filename: 'omega_autonomous_npc_industry_runtime_v1.js'
  });
  // Reassert authoritative test inputs after the VM bootstraps its namespace.
  context.OmegaResourceIndustrialCatalogData = catalogData;
  context.Omega.ResourceIndustrialCatalogData = catalogData;
  context.OmegaResourceIndustrialNetwork = industrialNetwork;
  context.Omega.ResourceIndustrialNetwork = industrialNetwork;
  return { context, state, callStats, countryIds, addCountry };
}

test('NPC industry calculates every factory type as a single cached country aggregate', async () => {
  assert.equal(Object.keys(catalogData.factoryProfiles || {}).length, 21,
    'the checked-in industrial catalog must expose all 21 aggregate factory types');
  const harness = createHarness({ playerCountryId: 'USA', country: 'BGD', population: 2000000 });
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', 'aggregate source preparation must be ready: ' + JSON.stringify(prepared));
  const result = await api.processCountry('BGD', {
    turn: 1, playerCountryId: 'USA', elapsedTurns: 3, outputElapsedTurns: 7, stepDurationMs: 86400000
  });
  assert.equal(result.status, 'COMPLETED');
  assert.equal(harness.callStats.aggregateOutputPayloads[0].elapsedTurns, 7);
  assert.equal(harness.callStats.aggregateOutputPayloads[0].elapsedDays, 7,
    'the industry runtime must forward the scheduler catch-up interval to the resource ledger');
  assert.equal(result.outputAccrual.accepted, true);
  assert.equal(harness.callStats.aggregateOutputAccrualCalls, 1,
    'one country-level physical stock accrual command must run after the aggregate checkpoint');
  assert.ok(harness.callStats.aggregateOutputPayloads[0].groups.length > 0,
    'the stock accrual command must receive aggregated product groups rather than individual factory rows');

  const snapshot = harness.state.economy.BGD.npcIndustryRuntimeV1;
  assert.equal(snapshot.schemaVersion, '2.0.0');
  assert.equal(snapshot.modelMode, 'AGGREGATE');
  assert.equal(snapshot.totalFactoryUnits, baselineData.countries.BGD.totalStartingFactoryUnits);
  assert.equal(snapshot.factoryTypeCount, 21);
  assert.equal(snapshot.factoryRows.length, 21);

  const foodProfile = catalogData.factoryProfiles.FOOD_PROCESSING_COLD_CHAIN;
  const foodRecipe = catalogData.downstreamFactoryRecipes[foodProfile.defaultRecipeId];
  const foodCount = baselineData.countries.BGD.factoryCounts.FOOD_PROCESSING_COLD_CHAIN;
  const expectedFoodOutput = foodCount * foodProfile.defaultCapacityPerDay /
    foodRecipe.cycleDays * foodRecipe.outputs.PROCESSED_FOOD;
  assert.equal(snapshot.productionRows.processed_food.quantityPerDay, expectedFoodOutput);
  assert.equal(snapshot.productionPerDay.processed_food, expectedFoodOutput);

  const textileProfile = catalogData.factoryProfiles.TEXTILE_GARMENT_MILL;
  const textileRecipe = catalogData.downstreamFactoryRecipes[textileProfile.defaultRecipeId];
  const textileCount = baselineData.countries.BGD.factoryCounts.TEXTILE_GARMENT_MILL;
  const expectedGarmentOutput = textileCount * textileProfile.defaultCapacityPerDay /
    textileRecipe.cycleDays * textileRecipe.outputs.READYMADE_GARMENTS;
  assert.equal(snapshot.productionRows.readymade_garments.quantityPerDay, expectedGarmentOutput);
  assert.equal(snapshot.productionPerDay.readymade_garments, expectedGarmentOutput);

  assert.equal(snapshot.populationConsumptionPerDay.processed_food, 360,
    'two million people × 180 units per million people = 360 units/day');
  assert.equal(snapshot.balanceByResource.processed_food.balancePerDay, expectedFoodOutput - 360);
  assert.equal(snapshot.balanceByResource.processed_food.status, 'SURPLUS');

  const steel = snapshot.productionRows.steel;
  assert.ok(steel && steel.quantityPerDay > 0,
    'factory output remains calculated even when there is no household demand profile');
  assert.equal(steel.tradeComparable, true,
    'factory-to-factory outputs and inputs share the recipe-declared SIMULATION_RESOURCE_UNIT');
  assert.equal(steel.unit, 'SIMULATION_RESOURCE_UNIT');

  const universal = snapshot.factoryRows.find(row =>
    row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT');
  assert.equal(universal.factoryCount, 10);
  assert.equal(universal.status, 'WAITING_FOR_RAW_INPUT_SUPPLY',
    'the universal plant has 42 registered resource-specific processing rules and waits only for observed feed');
  assert.equal(universal.outputs.length, 0);
  assert.equal(universal.processingRouteCount, 42);
  assert.equal(snapshot.unmappedFactoryTypes.some(row =>
    row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT'), false);

  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
  assert.equal(harness.callStats.buildProposalCalls, 0);
  assert.equal(api.diagnostics().factoryAssetRowsInspected, 0);
  assert.equal(api.diagnostics().factoryProductionExecutions, 0);
  assert.equal(api.diagnostics().autonomousBuildProposals, 0);
});

test('universal material processing allocates one shared capacity budget across observed raw-resource feed', async () => {
  const harness = createHarness({ playerCountryId: 'USA', country: 'ESH', population: 1000000 });
  harness.state.resource.ESH.production = { phosphate: 1000 };
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));
  const result = await api.processCountry('ESH', { turn: 1, playerCountryId: 'USA' });
  assert.equal(result.status, 'COMPLETED', JSON.stringify(result));
  const snapshot = harness.state.economy.ESH.npcIndustryRuntimeV1;
  const universal = snapshot.factoryRows.find(row =>
    row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT');
  assert.equal(universal.factoryCount, 30);
  assert.equal(universal.status, 'AGGREGATED');
  assert.equal(universal.processingRouteCount, 42);
  assert.ok(universal.inputs.some(row => row.resourceId === 'phosphate' &&
    Math.abs(row.requiredPerDay - 1000) < 1e-8));
  assert.ok(universal.outputs.some(row => row.resourceId === 'PHOSPHATE_CONCENTRATE' &&
    Math.abs(row.outputPerDay - 720) < 1e-8));
  assert.ok(universal.outputs.some(row => row.resourceId === 'TAILINGS' &&
    Math.abs(row.outputPerDay - 280) < 1e-8));
  assert.equal(snapshot.factoryInputNeedPerDay.phosphate, 1000);
  assert.equal(snapshot.balanceByResource.phosphate.productionPerDay, 1000);
  assert.equal(snapshot.balanceByResource.phosphate.productionEvidenceStatus,
    'OBSERVED_NATIONAL_RESOURCE_PRODUCTION');
  assert.equal(snapshot.balanceByResource.phosphate.balancePerDay, 0);
  assert.equal(snapshot.unmappedFactoryTypes.some(row =>
    row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT'), false);
  assert.equal(api.diagnostics().factoryAssetRowsInspected, 0);
  assert.equal(api.diagnostics().factoryProductionExecutions, 0);
  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
  harness.state.simulation.turn = 2;
  const unchanged = await api.processCountry('ESH', { turn: 2, playerCountryId: 'USA' });
  assert.equal(unchanged.status, 'CACHED',
    'unchanged raw output should reuse the same aggregate calculation on the next turn');

  harness.state.resource.ESH.production.phosphate = 2000;
  const recalculated = await api.processCountry('ESH', { turn: 2, playerCountryId: 'USA' });
  assert.equal(recalculated.status, 'COMPLETED',
    'a changed observed raw-output rate must invalidate the aggregate cache');
  const updated = harness.state.economy.ESH.npcIndustryRuntimeV1;
  assert.equal(updated.productionRows.phosphate_concentrate.quantityPerDay, 1440);
  assert.equal(updated.factoryInputNeedPerDay.phosphate, 2000);
  assert.equal(api.diagnostics().calculations, 2);
  assert.equal(api.diagnostics().cacheHits, 1);
  assert.equal(harness.callStats.buildProposalCalls, 0);
});

test('unchanged inputs reuse the persisted aggregate; input revision and population changes recalculate once', async () => {
  const harness = createHarness({ playerCountryId: 'USA', country: 'BGD', population: 2000000 });
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));
  const first = await api.processCountry('BGD', { turn: 10, playerCountryId: 'USA' });
  assert.equal(first.status, 'COMPLETED');
  const initialCalculations = api.diagnostics().calculations;
  const initialFood = harness.state.economy.BGD.npcIndustryRuntimeV1.populationConsumptionPerDay.processed_food;

  harness.state.simulation.turn = 11;
  const cached = await api.processCountry('BGD', { turn: 11, playerCountryId: 'USA' });
  assert.equal(cached.status, 'CACHED');
  assert.equal(api.diagnostics().calculations, initialCalculations);
  assert.equal(api.diagnostics().cacheHits, 1);

  harness.state.population.BGD.totalPopulation = 3000000;
  const recalculatedPopulation = await api.processCountry('BGD', { turn: 11, playerCountryId: 'USA' });
  assert.equal(recalculatedPopulation.status, 'COMPLETED');
  const afterPopulation = harness.state.economy.BGD.npcIndustryRuntimeV1.populationConsumptionPerDay.processed_food;
  assert.equal(afterPopulation, initialFood * 1.5);

  harness.state.economy.BGD.npcIndustryInputRevision = 1;
  const recalculatedRevision = await api.processCountry('BGD', { turn: 11, playerCountryId: 'USA' });
  assert.equal(recalculatedRevision.status, 'COMPLETED');

  harness.state.simulation.turn = 12;
  harness.context.dispatchEvent(new harness.context.CustomEvent('OMEGA_FACTORY_CAPACITY_CHANGED', {
    detail: { countryId: 'BGD' }
  }));
  const recalculatedEvent = await api.processCountry('BGD', { turn: 12, playerCountryId: 'USA' });
  assert.equal(recalculatedEvent.status, 'COMPLETED');
  assert.equal(api.diagnostics().calculations, initialCalculations + 3);
});

test('player country is excluded and manual production APIs are never called by NPC aggregate runtime', async () => {
  const harness = createHarness({ playerCountryId: 'BGD', country: 'BGD', population: 2000000 });
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const result = await api.processCountry('BGD', { turn: 1, playerCountryId: 'BGD' });
  assert.equal(result.status, 'SKIPPED');
  assert.equal(result.reason, 'PLAYER_MANUAL_FACTORY_RUNTIME_PRESERVED');
  assert.equal(harness.state.economy.BGD.npcIndustryRuntimeV1, undefined);
  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
  assert.equal(harness.callStats.buildProposalCalls, 0);
});

test('observed NPC raw-resource output is persisted for the shared market without inventing household demand', async () => {
  const harness = createHarness({ playerCountryId: 'USA', country: 'BGD', population: 2000000 });
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));
  harness.state.resource.BGD.production.gypsum = 17;
  const result = await api.processCountry('BGD', { turn: 1, playerCountryId: 'USA' });
  assert.equal(result.status, 'COMPLETED');
  const aggregate = harness.state.economy.BGD.npcIndustryRuntimeV1;
  assert.equal(aggregate.rawProductionRows.gypsum.quantityPerDay, 17);
  assert.equal(aggregate.rawProductionRows.gypsum.unit, 'TONNES');
  assert.equal(aggregate.populationConsumptionRows.gypsum.status, 'NOT_APPLICABLE_TO_POPULATION');
  assert.equal(aggregate.populationConsumptionPerDay.gypsum, null,
    'an uncalibrated resource must not receive an invented household consumption rate');
});

test('all 196 NPC countries complete their first aggregate calculation and reuse it for 100 turns', async () => {
  assert.equal(countryIds.length, 197, 'approved gameplay roster must contain 197 countries');
  const harness = createHarness({ playerCountryId: 'USA' });
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));
  for (let turn = 1; turn <= 100; turn++) {
    harness.state.simulation.turn = turn;
    for (const countryId of harness.countryIds) {
      if (countryId === 'USA') continue;
      const result = await api.processCountry(countryId, { turn, playerCountryId: 'USA' });
      assert.ok(result && !['FAILED', 'DEFERRED'].includes(result.status),
        'simulation blocked at turn ' + turn + ' country ' + countryId +
        ' stage ' + String(result && result.stage || 'AGGREGATE_RUNTIME') +
        ' reason ' + String(result && result.reason || result && result.status));
      assert.ok(['COMPLETED', 'CACHED'].includes(result.status),
        'unexpected status at turn ' + turn + ' country ' + countryId + ': ' + result.status);
      if (turn === 1) {
        const aggregate = harness.state.economy[countryId].npcIndustryRuntimeV1;
        assert.ok(aggregate, 'NPC checkpoint must be persisted for ' + countryId);
        assert.equal(aggregate.totalFactoryUnits, baselineData.countries[countryId].totalStartingFactoryUnits,
          'all baseline factory units must contribute to the country aggregate: ' + countryId);
        assert.equal(aggregate.factoryTypeCount, 21,
          'all canonical factory types must remain represented: ' + countryId);
        assert.equal((aggregate.unmappedFactoryTypes || []).length, 0,
          'every baseline factory type must have a default or resource-specific processing rule: ' + countryId);
        assert.ok(Object.keys(aggregate.populationConsumptionPerDay || {}).length >= 41,
          'population consumption must be calculated from the resource profiles: ' + countryId);
        const hasMappedFactory = Object.keys(aggregate.factoryCountByType || {}).some(type => {
          const profile = catalogData.factoryProfiles[type];
          return Number(aggregate.factoryCountByType[type] || 0) > 0 && profile &&
            profile.defaultRecipeId && catalogData.downstreamFactoryRecipes[profile.defaultRecipeId];
        });
        assert.equal(Object.keys(aggregate.productionRows || {}).length > 0, hasMappedFactory,
          'every country with a mapped factory must publish aggregate product output: ' + countryId);
      }
    }
  }
  assert.equal(api.diagnostics().calculations, 196,
    'each NPC country must calculate its aggregate exactly once across 100 turns');
  assert.equal(api.diagnostics().cacheHits, 196 * 99,
    'the following 99 turns must reuse the saved country aggregate');
  assert.equal(api.diagnostics().factoryAssetRowsInspected, 0);
  assert.equal(api.diagnostics().factoryProductionExecutions, 0);
  assert.equal(api.diagnostics().autonomousBuildProposals, 0);
  assert.equal(api.diagnostics().aggregateOutputAccruals, 196 * 100,
    'each NPC country must accrue one aggregate output checkpoint per game day');
  assert.equal(harness.callStats.aggregateOutputAccrualCalls, 196 * 100,
    'stock realization must remain one country-level command, never one command per factory');
  assert.equal(harness.callStats.aggregateOutputPayloads.length, 196 * 100);
  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
  assert.equal(harness.callStats.buildProposalCalls, 0);
});

function addTextileInputUnits(harness, countryId = 'BGD') {
  const resources = harness.state.resource[countryId];
  for (const resourceId of [
    'cotton_fibre', 'wool_fibre', 'polymer_resin', 'industrial_chemicals', 'packaging_board'
  ]) resources.inventoryUnits[resourceId] = 'SIMULATION_RESOURCE_UNIT';
}

function textileMarketEvidence({ suppliers = true, buyerDemand = true, buyerDemandByCountry = {} } = {}) {
  const inputs = new Set([
    'cotton_fibre', 'wool_fibre', 'polymer_resin', 'industrial_chemicals', 'packaging_board'
  ]);
  return {
    inspectCommodityEvidence(countryId, resourceId) {
      const key = String(resourceId || '').toLowerCase();
      const isInput = inputs.has(key);
      return {
        resourceId: key,
        domesticUncommittedAvailable: null,
        unmetDomesticDemand30Day: 0,
        domesticBuyerOrderDepth: 0,
        globalUnmatchedBuyOrderDepth: key === 'readymade_garments' ?
          (Object.prototype.hasOwnProperty.call(buyerDemandByCountry, countryId)
            ? Math.max(0, Number(buyerDemandByCountry[countryId]) || 0)
            : (buyerDemand ? 900 : 0)) : 0,
        globalUnmatchedSellOfferDepth: suppliers && isInput ? 100000 : 0,
        crossBorderSupplierCount: suppliers && isInput ? 1 : 0,
        internationalMarketEvidenceStatus: suppliers && isInput ? 'OBSERVED_ORDER_BOOK_OR_SUPPLIERS' : 'UNOBSERVED'
      };
    }
  };
}

test('NPC industry queues the demand-sized factory quantity and commissions the whole batch one calendar month later', async () => {
  const harness = createHarness({
    playerCountryId: 'USA',
    country: 'BGD',
    population: 2000000,
    date: '2026-01-31T00:00:00.000Z',
    financeAvailable: 1000000,
    marketApi: textileMarketEvidence()
  });
  addTextileInputUnits(harness);
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));

  const baselineCount = baselineData.countries.BGD.factoryCounts.TEXTILE_GARMENT_MILL;
  const first = await api.processCountry('BGD', { turn: 1, playerCountryId: 'USA' });
  assert.equal(first.status, 'COMPLETED');
  const baselineGarmentRate = harness.state.economy.BGD.npcIndustryRuntimeV1
    .productionRows.readymade_garments?.quantityPerDay || 0;
  assert.equal(first.development.status, 'BUILD_QUEUED', JSON.stringify(first.development));
  assert.equal(first.development.selectedFactoryType, 'TEXTILE_GARMENT_MILL');
  assert.equal(first.development.factoryUnitsQueued, 11,
    '900 units/day of garment demand at 87.5 units/day per factory requires eleven units');
  assert.equal(first.development.queuedFactoryTypeCount, 1);
  assert.equal(harness.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue[0].quantity, 11);
  assert.equal(first.development.dueDate, '2026-02-28',
    'month-end construction dates must clamp to the final calendar day');
  assert.equal(harness.state.economy.BGD.npcFactoryCounts, undefined,
    'the factory must not exist during its one-month construction period');

  harness.state.simulation.turn = 2;
  const sameMonth = await api.processCountry('BGD', { turn: 2, playerCountryId: 'USA' });
  assert.equal(sameMonth.development.status, 'CONSTRUCTION_PENDING');
  assert.equal(harness.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue.length, 1,
    'a repeated country pass in the same month must not queue a duplicate factory');

  harness.state.simulation.turn = 29;
  harness.state.simulation.date = '2026-02-28T00:00:00.000Z';
  const commissioned = await api.processCountry('BGD', { turn: 29, playerCountryId: 'USA' });
  assert.equal(commissioned.constructionCompletion.status, 'COMPLETED',
    JSON.stringify(commissioned.constructionCompletion));
  assert.equal(commissioned.constructionCompletion.factoryType, 'TEXTILE_GARMENT_MILL');
  assert.equal(commissioned.constructionCompletion.factoryUnitsAdded, 11);
  assert.equal(harness.state.economy.BGD.npcFactoryCounts.TEXTILE_GARMENT_MILL, baselineCount + 11);
  assert.equal(harness.state.economy.BGD.npcIndustryInputRevision, 1,
    'factory completion must invalidate the saved aggregate factory-count snapshot');
  assert.equal(harness.state.economy.BGD.npcIndustrialDevelopmentV1.lastCompletedConstruction.completedDate,
    '2026-02-28');
  const completedAggregate = harness.state.economy.BGD.npcIndustryRuntimeV1;
  const completedTextile = completedAggregate.factoryRows.find(row =>
    row.factoryType === 'TEXTILE_GARMENT_MILL');
  assert.equal(completedTextile.factoryCount, baselineCount + 11,
    'the next aggregate pass must include the newly commissioned factory');
  assert.ok((completedAggregate.productionRows.readymade_garments?.quantityPerDay || 0) >
    baselineGarmentRate, 'the commissioned factory must increase its normal aggregate output');
  const lastOutputPayload = harness.callStats.aggregateOutputPayloads.at(-1);
  const realizedTextile = lastOutputPayload.groups.find(row =>
    row.factoryType === 'TEXTILE_GARMENT_MILL');
  assert.equal(realizedTextile.factoryCount, baselineCount + 11,
    'new products must enter the same existing aggregate warehouse realization path');
  assert.equal(harness.callStats.buildProposalCalls, 0);
  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
});

test('different NPC countries independently queue different factory quantities in the same month', async () => {
  const harness = createHarness({
    playerCountryId: 'USA',
    country: 'BGD',
    population: 2000000,
    date: '2026-01-01T00:00:00.000Z',
    financeAvailable: 1000000,
    marketApi: textileMarketEvidence({
      buyerDemandByCountry: { BGD: 900, ESH: 175 }
    })
  });
  harness.state.finance.ESH = { available: 1000000 };
  addTextileInputUnits(harness, 'BGD');
  addTextileInputUnits(harness, 'ESH');
  const api = harness.context.OmegaAutonomousNpcIndustryRuntime;
  const prepared = await api.prepare({ catalog: catalogData, rules: economyRules });
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared));

  const bangladesh = await api.processCountry('BGD', { turn: 1, playerCountryId: 'USA' });
  const eritrea = await api.processCountry('ESH', { turn: 1, playerCountryId: 'USA' });
  assert.equal(bangladesh.development.status, 'BUILD_QUEUED');
  assert.equal(eritrea.development.status, 'BUILD_QUEUED');
  assert.equal(bangladesh.development.factoryUnitsQueued, 11);
  assert.equal(eritrea.development.factoryUnitsQueued, 2,
    '175 units/day divided by 87.5 units/day per factory must queue two units');
  assert.equal(harness.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue[0].quantity, 11);
  assert.equal(harness.state.economy.ESH.npcIndustrialDevelopmentV1.constructionQueue[0].quantity, 2);
  assert.equal(harness.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue[0].dueDate, '2026-02-01');
  assert.equal(harness.state.economy.ESH.npcIndustrialDevelopmentV1.constructionQueue[0].dueDate, '2026-02-01');
  assert.equal(harness.state.economy.BGD.npcFactoryCounts, undefined);
  assert.equal(harness.state.economy.ESH.npcFactoryCounts, undefined);

  const player = await api.processCountry('USA', { turn: 1, playerCountryId: 'USA' });
  assert.equal(player.status, 'SKIPPED');
  assert.equal(player.reason, 'PLAYER_MANUAL_FACTORY_RUNTIME_PRESERVED');
  assert.equal(harness.state.economy.USA.npcIndustrialDevelopmentV1, undefined);
  assert.equal(harness.callStats.productionCalls, 0);
  assert.equal(harness.callStats.projectAdvanceCalls, 0);
  assert.equal(harness.callStats.buildProposalCalls, 0);
});

test('NPC industrial development fails closed when complete raw-input supply or financial capacity is missing', async () => {
  const noSupplier = createHarness({
    playerCountryId: 'USA',
    country: 'BGD',
    financeAvailable: 1000000,
    marketApi: textileMarketEvidence({ suppliers: false, buyerDemand: true })
  });
  addTextileInputUnits(noSupplier);
  const apiA = noSupplier.context.OmegaAutonomousNpcIndustryRuntime;
  await apiA.prepare({ catalog: catalogData, rules: economyRules });
  const blockedInputs = await apiA.processCountry('BGD', { turn: 1, playerCountryId: 'USA' });
  assert.equal(blockedInputs.development.status, 'NO_ELIGIBLE_FACTORY');
  assert.equal(noSupplier.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue.length, 0);

  const noCapital = createHarness({
    playerCountryId: 'USA',
    country: 'BGD',
    financeAvailable: 0,
    marketApi: textileMarketEvidence()
  });
  addTextileInputUnits(noCapital);
  const apiC = noCapital.context.OmegaAutonomousNpcIndustryRuntime;
  await apiC.prepare({ catalog: catalogData, rules: economyRules });
  const blockedCapital = await apiC.processCountry('BGD', { turn: 1, playerCountryId: 'USA' });
  assert.equal(blockedCapital.development.status, 'NO_ELIGIBLE_FACTORY');
  assert.equal(noCapital.state.economy.BGD.npcIndustrialDevelopmentV1.constructionQueue.length, 0);
});
