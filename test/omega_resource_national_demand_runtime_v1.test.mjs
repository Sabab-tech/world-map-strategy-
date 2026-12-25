import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const demandRules = JSON.parse(readFileSync('resource_economy_rules.json', 'utf8')).demand;

function createRuntimeContext(options = {}) {
  const inventory = options.inventory === undefined ? { iron_ore: 100 } : options.inventory;
  const resourceState = {
    inventory,
    consumption: options.consumption === undefined ? { iron_ore: 10 } : options.consumption,
    production: options.production || {},
    batches: [],
    strategicReserve: { availableByResource: { iron_ore: 20 } },
    mines: []
  };
  const worldState = {
    simulation: { turn: 1, session: { playerCountryId: options.playerCountryId || 'BGD' } },
    resource: { BGD: resourceState },
    population: { BGD: { totalPopulation: 1000000 } },
    economy: { BGD: { gdp: 1000000000, productionAssets: [] } },
    military: { BGD: { forceStructure: { personnel: 10000 } } },
    finance: { BGD: { available: 1000000000 } },
    trade: { BGD: { marketPrice: { iron_ore: 10 }, importRequests: [] } },
    foreign: { BGD: { relations: {} } }
  };
  const calls = [];
  const datasetLoads = [];
  const listeners = new Map();
  const financialTransmissionCalls = { household: 0, importCost: 0, producerCost: 0 };
  let uiYieldCount = 0;
  const interoperability = {
    dispatchCommand(owner, type, countryId, payload) {
      calls.push({ owner, type, countryId, payload });
      const country = worldState.resource[countryId];
      if (type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH') {
        const inv = country.inventory;
        const consumptions = Array.isArray(payload.consumptions) ? payload.consumptions : [];
        const items = consumptions.map(item => {
          const key = inv && Object.keys(inv).find(k => k.toLowerCase() === String(item.resourceId).toLowerCase());
          const amount = key ? Number(inv[key]) : 0;
          if (amount < item.quantity) return {
            accepted: false, resourceId: item.resourceId, reason: 'RESOURCE_INVENTORY_INSUFFICIENT'
          };
          inv[key] = amount - item.quantity;
          return { accepted: true, resourceId: item.resourceId, quantity: item.quantity };
        });
        const acceptedCount = items.filter(item => item.accepted).length;
        return {
          status: acceptedCount ? 'APPLIED' : 'FAILED',
          result: {
            accepted: acceptedCount > 0, acceptedCount, rejectedCount: items.length - acceptedCount, items
          }
        };
      }
      if (type === 'OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME') {
        if (payload.consumption && Object.keys(payload.consumption).length) {
          country.consumption = { ...(country.consumption || {}), ...payload.consumption };
        }
        country.demandRuntime = payload.demandRuntime;
        return { status: 'APPLIED', result: { accepted: true } };
      }
      return { status: 'UNAVAILABLE', reason: 'TEST_HANDLER_NOT_REGISTERED' };
    }
  };
  const context = {
    console,
    Game: { state: worldState },
    gameState: worldState,
    __OmegaResourceEconomyRules: { demand: structuredClone(demandRules) },
    OmegaMinistryInteroperability: interoperability,
    Omega: {
      MinistryInteroperability: interoperability,
      Simulation: {
        clock: { turn: 1, stepDurationMs: 86400000 },
        getPlayerCountryId() { return worldState.simulation.session.playerCountryId; }
      }
    },
    OmegaCanonicalIdentityRegistry: {
      resolveCountry(value) {
        const key = String(value || '').toUpperCase();
        if (key === 'BANGLADESH') return { id: 'BGD' };
        return { id: key };
      }
    },
    asyncFetchData: null,
    setTimeout: callback => { uiYieldCount++; setImmediate(callback); },
    fetch: async path => {
      datasetLoads.push(String(path));
      return {
      ok: true,
      async json() {
        if (String(path).includes('population.json')) return { BGD: { population_2015: 1000000 } };
        if (String(path).includes('economy.json')) return { BGD: { gdp: 1000000000 } };
        throw new Error('UNEXPECTED_TEST_DATASET:' + path);
      }
    }; },
    addEventListener(type, listener) {
      const rows = listeners.get(type) || [];
      rows.push(listener);
      listeners.set(type, rows);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event?.type) || []) listener(event);
      return true;
    },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } }
  };
  if (options.financialTransmission) {
    const cfg = options.financialTransmission;
    context.OmegaEconomicTransmissionRuntime = {
      getHouseholdPurchasingPowerMultiplier: () => { financialTransmissionCalls.household++; return cfg.household ?? 1; },
      getImportCostMultiplier: () => { financialTransmissionCalls.importCost++; return cfg.importCost ?? 1; },
      getProducerCostMultiplier: () => { financialTransmissionCalls.producerCost++; return cfg.producerCost ?? 1; }
    };
  }
  context.globalThis = context;
  vm.runInNewContext(readFileSync('omega_resource_national_demand_runtime_v1.js', 'utf8'), context, {
    filename: 'omega_resource_national_demand_runtime_v1.js'
  });
  return { context, worldState, calls, datasetLoads, financialTransmissionCalls,
    get uiYieldCount() { return uiYieldCount; } };
}

test('demand formula combines population, income, industry and military elasticities with bounded output', () => {
  const { context } = createRuntimeContext();
  const formula = context.OmegaResourceNationalDemandRuntime.calculateDemand({
    config: {
      defaultElasticities: { population: 0.5, gdpPerCapita: 0.5, industry: 0.5, military: 0.5, price: 0 },
      minContextRatio: 0.25, maxContextRatio: 4, minFactor: 0.2, maxFactor: 5
    },
    profile: {},
    baselineRate: 100,
    reference: { population: 1000000, gdpPerCapita: 10000, industry: 100, militaryPersonnel: 1000 },
    current: { population: 2000000, gdpPerCapita: 20000, industry: 200, militaryPersonnel: 2000 },
    currentPrice: null, referencePrice: null, priceSource: null, policyMultiplier: 1, warActive: false
  });
  assert.ok(Math.abs(formula.demand - 400) < 1e-8);
  assert.ok(Math.abs(formula.totalFactor - 4) < 1e-10, 'floating-point multiplication stays within numeric tolerance');
  assert.equal(formula.factors.population.available, true);
  assert.equal(formula.factors.price.multiplier, 1);
});

test('daily demand reuses country-level financial transmission once and yields between resource groups', async () => {
  const resourceIds = Object.keys(demandRules.resourceProfiles).slice(0, 8);
  assert.ok(resourceIds.length >= 5, 'fixture must contain enough configured resource profiles to exercise UI slicing');
  const fixture = createRuntimeContext({
    financialTransmission: { household: 0.9, importCost: 1.1, producerCost: 1.2 }
  });
  const { context, worldState, datasetLoads, financialTransmissionCalls } = fixture;
  let deterministicNow = 0;
  context.performance = { now: () => { deterministicNow += 5; return deterministicNow; } };
  const profiles = {};
  const inventory = {};
  const consumption = {};
  resourceIds.forEach(resourceId => {
    profiles[resourceId] = { ...structuredClone(demandRules.resourceProfiles[resourceId]), basePerMillionPopulation: 10 };
    inventory[resourceId] = 1000;
    consumption[resourceId] = 10;
  });
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = profiles;
  worldState.resource.BGD.inventory = inventory;
  worldState.resource.BGD.consumption = consumption;

  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepareCountry('BGD');
  assert.deepEqual(datasetLoads, [], 'live population and GDP metrics avoid loading static world fallback datasets');
  const report = await runtime.processCountry('BGD', []);
  assert.equal(report.status, 'ACTIVE');
  assert.equal(report.resourceCount, resourceIds.length);
  assert.deepEqual(financialTransmissionCalls, { household: 1, importCost: 1, producerCost: 1 },
    'each country/day financial multiplier is read once, not once per resource');
  assert.ok(fixture.uiYieldCount >= 1,
    'the main thread receives a browser task opportunity between resource slices');
  const batchCalls = fixture.calls.filter(call => call.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH');
  assert.equal(batchCalls.length, 1, 'eight resource debits share one bounded authoritative transaction');
  assert.ok(batchCalls.every(call => String(call.payload.transactionId).startsWith('NAT-CONSUME-BATCH-V2-')),
    'the consolidated batch uses a new idempotency namespace and cannot collide with legacy four-row commands');
  assert.ok(batchCalls.every(call => call.payload.consumptions.length <= 64),
    'the daily demand pass uses one bounded transaction within the inventory runtime limit');
  assert.ok(worldState.resource.BGD.demandRuntime.byResource[resourceIds[0]],
    'indexed resource profiles preserve the expected resource summary');
  assert.ok(report.resources.length >= 5);
});

test('production-based demand is explicitly marked as estimated, and missing share rules do not fall back to a hard-coded coefficient', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { gypsum: 100 },
    consumption: {},
    production: { gypsum: 100 }
  });
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    gypsum: structuredClone(demandRules.resourceProfiles.gypsum)
  };
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  await runtime.processCountry('BGD', []);
  const estimated = worldState.resource.BGD.demandRuntime.byResource.gypsum;
  assert.equal(estimated.baselineRate, 15);
  assert.equal(estimated.baselineSource, 'ESTIMATED_PRODUCTION_DOMESTIC_SHARE');
  assert.equal(estimated.baselineProvenance, 'SIMULATED_ESTIMATE');
  assert.equal(estimated.baselineEvidenceSource, 'OBSERVED_RESOURCE_PRODUCTION');
  assert.equal(estimated.baselineDomesticUseShare, 0.15);
  assert.equal(estimated.baselineDomesticUseShareSource, 'RULE_DEFAULT_SIMULATED');

  // Without a profile coefficient, domestic-use share, or configured default, production by
  // itself is not misrepresented as measured national demand.
  const second = createRuntimeContext({
    inventory: { gypsum: 100 },
    consumption: {},
    production: { gypsum: 100 }
  });
  second.context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    gypsum: structuredClone(demandRules.resourceProfiles.gypsum)
  };
  delete second.context.__OmegaResourceEconomyRules.demand.defaultDomesticUseShare;
  await second.context.OmegaResourceNationalDemandRuntime.prepare();
  const unknownReport = await second.context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  const unknown = unknownReport.resources.find(row => row.resourceId === 'gypsum');
  assert.equal(unknown.status, 'UNKNOWN');
  assert.equal(unknown.demand, null);
});

test('country demand is updated once per turn, factory inputs are not double-charged, and protected stock is not consumed', async () => {
  const { context, worldState, calls } = createRuntimeContext();
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();

  const first = await runtime.processCountry('BGD', [{ inputQuantities: { iron_ore: 2 } }]);
  const stockAfterFirst = worldState.resource.BGD.inventory.iron_ore;
  assert.equal(first.status, 'ACTIVE');
  assert.equal(worldState.resource.BGD.consumption.iron_ore, 10);
  assert.equal(stockAfterFirst, 92, '8 units beyond the 2 factory-input units are consumed from unprotected stock');
  const firstDemand = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(firstDemand.demand, 10);
  assert.equal(firstDemand.factoryConsumption, 2);
  assert.equal(firstDemand.nationalConsumption, 8);
  assert.equal(firstDemand.unmetDemand, 0);
  assert.equal(firstDemand.protectedStock, 20);
  assert.equal(firstDemand.demandThisTurn, 10);
  assert.ok(calls.some(x => x.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH' &&
    x.payload.consumptions.some(item => item.resourceId === 'iron_ore')),
    'national demand must debit through the authoritative batch command');

  const callsBeforeReplay = calls.filter(x => x.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH').length;
  const replay = await runtime.processCountry('BGD', [{ inputQuantities: { iron_ore: 2 } }]);
  assert.equal(replay.cached, true, 'a repeated call in the same turn returns the persisted decision rather than consuming again');
  assert.equal(worldState.resource.BGD.inventory.iron_ore, stockAfterFirst);
  assert.equal(calls.filter(x => x.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH').length, callsBeforeReplay);

  worldState.simulation.turn = 2;
  const second = await runtime.processCountry('BGD', [{ inputQuantities: { iron_ore: 2 } }]);
  const secondDemand = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(secondDemand.demand, 10, 'uses the pinned baseline, not last turn demand, so values do not compound');
  assert.equal(secondDemand.nationalConsumption, 8);
  assert.equal(second.turn, 2);
  assert.equal(worldState.resource.BGD.demandRuntime.history.length, 2);
  assert.equal(worldState.resource.BGD.demandRuntime.publishStatus, 'APPLIED');
});


test('elapsed national-demand checkpoints debit all skipped Game Days once and do not replay on same-turn retry', async () => {
  const { context, worldState, calls } = createRuntimeContext({
    inventory: { iron_ore: 1000 },
    consumption: { iron_ore: 10 }
  });
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();

  const first = await runtime.processCountry('BGD', [], { elapsedTurns: 5 });
  assert.equal(first.status, 'ACTIVE');
  assert.equal(first.elapsedGameTurns, 5);
  assert.equal(first.elapsedGameDays, 5);
  const firstDemand = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(firstDemand.demandPerDay, 10);
  assert.equal(firstDemand.demandThisTurn, 50);
  assert.equal(firstDemand.nationalConsumption, 50);
  assert.equal(worldState.resource.BGD.inventory.iron_ore, 950);

  const debitCalls = calls.filter(row => row.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH').length;
  const replay = await runtime.processCountry('BGD', [], { elapsedTurns: 12 });
  assert.equal(replay.cached, true, 'same-turn retry returns the durable demand checkpoint');
  assert.equal(worldState.resource.BGD.inventory.iron_ore, 950);
  assert.equal(calls.filter(row => row.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH').length, debitCalls);

  worldState.simulation.turn = first.turn + 12;
  const catchup = await runtime.processCountry('BGD', []);
  assert.equal(catchup.elapsedGameTurns, 12,
    'the next pass derives elapsed days from the saved demand cursor rather than the macro scheduler');
  assert.equal(catchup.elapsedGameDays, 12);
  const secondDemand = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(secondDemand.demandThisTurn, 120);
  assert.equal(secondDemand.nationalConsumption, 120);
  assert.equal(worldState.resource.BGD.inventory.iron_ore, 830);
  assert.equal(worldState.resource.BGD.demandRuntime.history.length, 2);
});

test('hourly simulation steps debit only one twenty-fourth of a daily consumer demand rate', async () => {
  const { context, worldState } = createRuntimeContext({ inventory: { iron_ore: 100 }, consumption: { iron_ore: 10 } });
  context.Omega.Simulation.clock.stepDurationMs = 3600000;
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const report = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.iron_ore;

  assert.equal(report.status, 'ACTIVE');
  assert.equal(row.demandPerDay, 10);
  assert.ok(Math.abs(row.demandThisTurn - (10 / 24)) < 1e-10);
  assert.ok(Math.abs(row.nationalConsumption - (10 / 24)) < 1e-10);
  assert.ok(Math.abs(worldState.resource.BGD.inventory.iron_ore - (100 - 10 / 24)) < 1e-10);
  assert.ok(Math.abs(worldState.resource.BGD.consumption.iron_ore - 10) < 1e-10,
    'existing stockpile and buffer code continues to read the stable daily rate');
  assert.ok(Math.abs(row.stockCoverageDays - ((100 - 10 / 24 - 20) / 10)) < 1e-10);
});

test('missing inventory remains unknown and never fabricates a debit', async () => {
  const { context, worldState, calls } = createRuntimeContext({ inventory: undefined });
  worldState.resource.BGD.inventory = undefined;
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const report = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  assert.equal(report.status, 'WAITING_FOR_INVENTORY');
  assert.ok(report.resources.some(row => row.resourceId === 'iron_ore' && row.status === 'WAITING_FOR_INVENTORY'));
  assert.equal(calls.some(row => row.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH'), false);
});

test('a finite inventory shortfall is recorded as unmet demand rather than negative inventory', async () => {
  const { context, worldState } = createRuntimeContext({ inventory: { iron_ore: 5 }, consumption: { iron_ore: 10 } });
  worldState.resource.BGD.strategicReserve.availableByResource.iron_ore = 0;
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const report = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(worldState.resource.BGD.inventory.iron_ore, 0);
  assert.equal(row.demand, 10);
  assert.equal(row.nationalConsumption, 5);
  assert.equal(row.unmetDemand, 5);
  assert.equal(row.status, 'SHORTAGE');
  assert.equal(report.shortages > 0, true);
});

test('settled import stock clears a prior shortage and restores target coverage on the next NPC day', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { iron_ore: 5 }, consumption: { iron_ore: 10 }
  });
  worldState.resource.BGD.strategicReserve.availableByResource.iron_ore = 0;
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();

  const firstDay = await runtime.processCountry('BGD', []);
  const shortage = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(firstDay.status, 'ACTIVE');
  assert.equal(shortage.unmetDemand, 5);
  assert.equal(shortage.status, 'SHORTAGE');

  // A successful international settlement credits physical buyer inventory
  // before the settlement-completed event invalidates its read-only demand snapshot.
  const cachedBeforeImport = runtime.evaluateDemand('BGD');
  assert.equal(cachedBeforeImport.profiles.find(row => row.resourceId === 'iron_ore').availableStock, 0);
  worldState.resource.BGD.inventory.iron_ore += 310;
  context.dispatchEvent(new context.CustomEvent('OMEGA_TRADE_SETTLEMENT_COMPLETED', {
    detail: { countryId: 'BGD', resourceId: 'iron_ore', quantity: 310, settlementId: 'IMPORT-IRON-310' }
  }));

  const afterImport = runtime.evaluateDemand('BGD');
  const importedIron = afterImport.profiles.find(row => row.resourceId === 'iron_ore');
  assert.equal(afterImport.cached, undefined,
    'the settled-import event must invalidate the stale same-turn demand snapshot');
  assert.equal(importedIron.availableStock, 310);

  worldState.simulation.turn = 2;
  context.Omega.Simulation.clock.turn = 2;
  const secondDay = await runtime.processCountry('BGD', []);
  const stable = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(secondDay.status, 'ACTIVE');
  assert.equal(stable.nationalConsumption, 10);
  assert.equal(stable.unmetDemand, 0);
  assert.equal(stable.inventoryAfter, 300);
  assert.equal(stable.stockCoverageDays, 30);
  assert.equal(stable.status, 'BALANCED',
    'the import must remove the unmet-demand state and restore the full 30-day stock target');
});


test('daily demand remains stable over 365 turns and keeps bounded history without inventory underflow', async () => {
  const { context, worldState } = createRuntimeContext({ inventory: { iron_ore: 10000 }, consumption: { iron_ore: 10 } });
  // This regression asserts one commodity over 365 turns; keep its fixture focused so that
  // the runtime does not copy unrelated 41-resource history rows hundreds of times.
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    iron_ore: structuredClone(demandRules.resourceProfiles.iron_ore)
  };
  context.Omega.Simulation.clock.stepDurationMs = 86400000;
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();

  for (let day = 1; day <= 365; day++) {
    worldState.simulation.turn = day;
    const report = await runtime.processCountry('BGD', []);
    assert.equal(report.status, 'ACTIVE');
    assert.equal(worldState.resource.BGD.demandRuntime.byResource.iron_ore.demandPerDay, 10);
    assert.equal(worldState.resource.BGD.consumption.iron_ore, 10);
    assert.ok(worldState.resource.BGD.inventory.iron_ore >= 0);
  }

  const persisted = worldState.resource.BGD.demandRuntime;
  assert.equal(persisted.history.length, 128, 'long-run demand history is bounded by the configured retention');
  assert.equal(persisted.lastTurn, 365);
  assert.equal(worldState.resource.BGD.inventory.iron_ore, 6350);
});

test('opponent procurement is evidence-routed, rate-limited, and never auto-issued for the player country by default', async () => {
  const { context, worldState } = createRuntimeContext({
    playerCountryId: 'USA', inventory: {}, consumption: {}
  });
  const stockUnitByRateUnit = demandRules.stockUnitByRateUnit || {};
  const populationConsumptionPerDay = {};
  const populationConsumptionUnits = {};
  Object.entries(demandRules.resourceProfiles || {}).forEach(([resourceId, profile]) => {
    const key = resourceId.normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const rate = Number(profile.basePerMillionPopulation);
    populationConsumptionPerDay[key] = Number.isFinite(rate) && rate >= 0 ? rate : null;
    populationConsumptionUnits[key] = stockUnitByRateUnit[profile.unit] || null;
  });
  worldState.economy.BGD.npcIndustryRuntimeV1 = {
    schemaVersion: '2.0.0', modelMode: 'AGGREGATE', countryId: 'BGD',
    inputFingerprint: 'NPC-PROCUREMENT-TEST-FIXTURE',
    population: { value: 1000000, status: 'LIVE_RUNTIME', source: 'TEST_FIXTURE' },
    productionPerDay: {}, productionRows: {},
    factoryInputNeedPerDay: {}, factoryInputSourcesByResource: {}, factoryInputRows: {},
    populationConsumptionPerDay, populationConsumptionUnits, populationConsumptionRows: {},
    balanceByResource: {}
  };
  context.Omega.AutonomousNpcIndustryRuntime = {
    async processCountry(countryId, options = {}) {
      return { status: 'CACHED', countryId, turn: options.turn, modelMode: 'AGGREGATE' };
    }
  };
  const decisions = [];
  context.OmegaOpponentAutonomy = {
    routeDecision(decision, turn) {
      decisions.push({ decision, turn });
      return { status: 'READY_TO_QUEUE', command: { commandId: 'QUEUED-' + decision.decisionId },
        route: { selectedAction: 'IMPORT' } };
    }
  };
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const opponentReport = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  assert.equal(decisions.length, 2, 'the per-country per-turn procurement cap is obeyed');
  assert.ok(decisions.every(x => x.decision.countryId === 'BGD'));
  assert.ok(decisions.every(x => x.decision.runtimeMeasurement.gap > 0));
  assert.equal(opponentReport.procurement.length, 2);
  assert.ok(opponentReport.procurement.every(x => x.status === 'QUEUED'));

  worldState.simulation.turn = 2;
  worldState.simulation.session.playerCountryId = 'BGD';
  const before = decisions.length;
  const playerReport = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  assert.equal(decisions.length, before, 'player-country automatic procurement is disabled by default');
  assert.equal(playerReport.procurement.length, 0);
});


test('active recipe inputs create forecast demand before the first factory cycle without double-debiting inventory', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { gypsum: 100 },
    consumption: {},
    production: {}
  });
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    gypsum: structuredClone(demandRules.resourceProfiles.gypsum)
  };
  context.__OmegaResourceEconomyRules.demand.stockUnitByRateUnit = {
    METRIC_TONS_PER_DAY: 'TONNES'
  };
  context.OmegaResourceIndustrialCatalogData = JSON.parse(readFileSync('resource_industrial_catalog_v1.json', 'utf8'));
  worldState.resource.BGD.inventoryUnits = { gypsum: 'TONNES' };
  worldState.economy.BGD.productionAssets = [{
    id: 'FAC-GYPSUM-ACTIVE-01',
    countryId: 'BGD',
    factoryType: 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    status: 'OPERATIONAL',
    capacityPerDay: 40,
    cycleDays: 1,
    inputCoefficients: { gypsum: 0.25 },
    inputUnit: 'SIMULATION_RESOURCE_UNIT',
    inputInventory: {},
    inputBatchLots: [],
    productionHealth: { status: 'STOPPED', reason: 'NO_FACTORY_INPUTS' }
  }];

  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  const report = await runtime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.gypsum;
  assert.equal(report.status, 'ACTIVE');
  assert.equal(row.baselineSource, 'ACTIVE_FACTORY_INPUT_REQUIREMENT_PROXY');
  assert.equal(row.baselineRate, 10);
  assert.equal(row.activeFactoryInputDemandPerDay, 10);
  assert.equal(row.demandPerDay, 10);
  assert.equal(row.consumerDemandPerDay, 0,
    'an active factory-only signal must not be reclassified as household consumption');
  assert.equal(row.nationalConsumption, 0,
    'a waiting factory forecast must not debit stock before an authoritative factory cycle consumes inputs');
  assert.equal(worldState.resource.BGD.inventory.gypsum, 100,
    'opening stock remains unchanged until an authoritative factory cycle or consumer debit commits');
  assert.equal(row.stockCoverageDays, 10);
  assert.equal(row.activeFactoryInputDemandSources[0].factoryId, 'FAC-GYPSUM-ACTIVE-01');
  assert.equal(row.activeFactoryInputDemandIsSimulationOnly, true,
    'physical-to-simulation input normalization is disclosed as a gameplay-only bridge');
});

test('active factory input demand is ignored when no declared unit bridge exists', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { gypsum: 100 },
    consumption: {},
    production: {}
  });
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    gypsum: structuredClone(demandRules.resourceProfiles.gypsum)
  };
  context.__OmegaResourceEconomyRules.demand.stockUnitByRateUnit = {
    METRIC_TONS_PER_DAY: 'TONNES'
  };
  context.OmegaResourceIndustrialCatalogData = JSON.parse(readFileSync('resource_industrial_catalog_v1.json', 'utf8'));
  worldState.resource.BGD.inventoryUnits = { gypsum: 'TONNES' };
  worldState.economy.BGD.productionAssets = [{
    id: 'FAC-GYPSUM-UNKNOWN-UNIT',
    factoryType: 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    status: 'OPERATIONAL',
    capacityPerDay: 40,
    cycleDays: 1,
    inputCoefficients: { gypsum: 0.25 },
    inputUnit: 'UNREGISTERED_CUSTOM_UNIT'
  }];

  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  await runtime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.gypsum;
  assert.equal(row.status, 'UNKNOWN',
    'unknown unit conversion cannot manufacture a demand rate');
  assert.equal(row.demandPerDay, undefined);
  assert.equal(worldState.resource.BGD.inventory.gypsum, 100);
});

test('active factory demand remains unknown when national stock unit is not recorded', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { gypsum: 100 },
    consumption: {},
    production: {}
  });
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    gypsum: structuredClone(demandRules.resourceProfiles.gypsum)
  };
  context.__OmegaResourceEconomyRules.demand.stockUnitByRateUnit = {};
  context.OmegaResourceIndustrialCatalogData = JSON.parse(readFileSync('resource_industrial_catalog_v1.json', 'utf8'));
  worldState.resource.BGD.inventoryUnits = {};
  worldState.economy.BGD.productionAssets = [{
    id: 'FAC-GYPSUM-MISSING-STOCK-UNIT',
    factoryType: 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT',
    status: 'OPERATIONAL',
    capacityPerDay: 40,
    cycleDays: 1,
    inputCoefficients: { gypsum: 0.25 },
    inputUnit: 'SIMULATION_RESOURCE_UNIT'
  }];

  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  await runtime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.gypsum;
  assert.equal(row.status, 'UNKNOWN',
    'factory input unit cannot substitute for an unrecorded national stock unit');
  assert.equal(row.demandPerDay, undefined);
  assert.equal(worldState.resource.BGD.inventory.gypsum, 100,
    'missing unit evidence must not create demand or debit stock');
});

test('the canonical demand catalog covers exactly the existing 41 resource identities without inventing demand for four metadata-only resources', () => {
  const ids = Object.keys(demandRules.resourceProfiles).sort();
  assert.equal(ids.length, 41);
  for (const id of ['gypsum', 'niobium', 'ruby', 'limestone']) {
    assert.ok(demandRules.resourceProfiles[id], id + ' must already exist in the canonical resource identity sources');
    assert.equal(demandRules.resourceProfiles[id].basePerMillionPopulation, undefined,
      id + ' must remain unknown until an evidence-backed demand rate exists');
    assert.equal(demandRules.resourceProfiles[id].domesticUseShare, undefined,
      id + ' must not get an invented domestic-use estimate');
  }
});

test('100-day target counts confirmed inbound goods but not undecided trade requests', async () => {
  const { context, worldState } = createRuntimeContext({
    inventory: { iron_ore: 100 },
    consumption: { iron_ore: 10 }
  });
  const runtime = context.OmegaResourceNationalDemandRuntime;
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    iron_ore: structuredClone(demandRules.resourceProfiles.iron_ore)
  };
  context.Omega.Simulation.getPlayerCountryId = () => 'BGD';
  worldState.simulation.session.playerCountryId = 'BGD';
  worldState.trade.BGD.importRequests = [
    {
      requestId: 'WAITING-FOR-COUNTERPARTY',
      resourceId: 'iron_ore', quantity: 500,
      status: 'SENT', stage: 'COUNTERPARTY_DECISION_PENDING'
    },
    {
      requestId: 'CONFIRMED-IN-TRANSIT',
      resourceId: 'iron_ore', quantity: 25, remainingQuantity: 20,
      status: 'IN_TRANSIT', stage: 'SHIPPED'
    },
    {
      requestId: 'ALREADY-REJECTED',
      resourceId: 'iron_ore', quantity: 300,
      status: 'REJECTED', stage: 'COUNTERPARTY_REJECTED'
    }
  ];
  context.OmegaOpponentAutonomy = {
    routeDecision(decision) {
      return { status: 'READY_TO_QUEUE', command: { commandId: 'SUPPLY-' + decision.decisionId },
        route: { selectedAction: 'IMPORT' } };
    }
  };
  await runtime.prepare();
  const approved = runtime.authorizePlayerSupplyLifeline('BGD');
  assert.equal(approved.accepted, true);
  const report = await runtime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.iron_ore;

  assert.equal(row.stockCoverageTargetDays, 100);
  assert.equal(row.pendingImportQuantity, 20,
    'only the confirmed, remaining shipment quantity counts toward the 100-day coverage target');
  assert.equal(row.unresolvedImportRequestCount, 1,
    'the undecided order remains visible as unresolved but does not pretend to be inbound stock');
  assert.equal(report.procurement.length, 0,
    'an unresolved request suppresses duplicate ordering without inflating confirmed inbound coverage');
});

test('player 100-day supply lifeline needs explicit consent, targets 100 days, and expires without deleting inventory', async () => {
  const { context, worldState, calls } = createRuntimeContext({ inventory: { iron_ore: 100 }, consumption: { iron_ore: 10 } });
  const runtime = context.OmegaResourceNationalDemandRuntime;
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    iron_ore: structuredClone(demandRules.resourceProfiles.iron_ore)
  };
  context.Omega.Simulation.getPlayerCountryId = () => 'BGD';
  worldState.simulation.session.playerCountryId = 'BGD';
  worldState.trade.BGD.importRequests = [{
    requestId: 'ALREADY-IN-TRANSIT', resourceId: 'iron_ore',
    quantity: 25, remainingQuantity: 25, status: 'IN_TRANSIT', stage: 'SHIPPED'
  }];
  context.OmegaOpponentAutonomy = {
    routeDecision(decision) {
      return { status: 'READY_TO_QUEUE', command: { commandId: 'SUPPLY-' + decision.decisionId },
        route: { selectedAction: 'IMPORT' } };
    }
  };
  await runtime.prepare();

  const approved = runtime.authorizePlayerSupplyLifeline('BGD');
  assert.equal(approved.accepted, true);
  assert.equal(approved.status, 'ACTIVE');
  assert.equal(approved.policy.termDays, 100);
  assert.equal(approved.policy.automaticRenewal, false);

  const dayOne = await runtime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(dayOne.status, 'ACTIVE');
  assert.equal(row.stockCoverageTargetDays, 100);
  assert.ok(row.stockCoverageDays < 100);
  assert.ok(dayOne.procurement.length > 0, 'an active, explicitly authorized window may route existing import decisions');
  assert.ok(dayOne.procurement.every(x => x.quantity <= row.demandPerDay * 100 + 1e-8));
  assert.ok(dayOne.procurement.every(x => {
    const decision = worldState.resource.BGD.demandRuntime.procurementDecisions.find(d => d.decisionId === x.decisionId);
    return decision && decision.supplyWindowId === approved.policy.policyId;
  }));

  assert.equal(runtime.authorizePlayerSupplyLifeline('BGD').duplicate, true);
  const stockAfterFirstDay = worldState.resource.BGD.inventory.iron_ore;

  worldState.simulation.turn = 2;
  await runtime.processCountry('BGD', []);
  const dayTwoPolicy = runtime.getPlayerSupplyLifeline('BGD');
  assert.equal(dayTwoPolicy.alerts.filter(x => x.type === 'LOW_STOCK_COVERAGE').length, 1,
    'repeated low-stock observations must not duplicate the same alert');
  // Simulate the existing save/load serialization path for the runtime-owned policy and alerts.
  worldState.resource.BGD.demandRuntime = JSON.parse(JSON.stringify(worldState.resource.BGD.demandRuntime));

  worldState.simulation.turn = 101;
  const day101 = await runtime.processCountry('BGD', []);
  const policy = runtime.getPlayerSupplyLifeline('BGD');
  assert.equal(policy.status, 'EXPIRED');
  assert.equal(policy.elapsedGameDays, 100);
  assert.equal(day101.procurement.length, 0, 'expired policy must not create new automatic import decisions');
  assert.equal(day101.resources.find(x => x.resourceId === 'iron_ore').stockCoverageTargetDays, 3,
    'ordinary stock coverage returns after the supply window expires');
  assert.ok(worldState.resource.BGD.inventory.iron_ore >= 0);
  assert.ok(worldState.resource.BGD.inventory.iron_ore < stockAfterFirstDay,
    'actual modeled consumption, not expiry, is the only stock change in this test');
  assert.ok(policy.alerts.some(x => x.type === 'SUPPLY_WINDOW_EXPIRED'));
  assert.ok(policy.alerts.some(x => x.type === 'CONTRACT_WINDOW_EXPIRING'));
  assert.equal(worldState.trade.BGD.importRequests.length, 1,
    'expiry must not delete an already placed inbound request');
  assert.equal(worldState.trade.BGD.importRequests[0].requestId, 'ALREADY-IN-TRANSIT');
  assert.equal(worldState.trade.BGD.importRequests[0].stage, 'SHIPPED');
  assert.equal(calls.some(x => x.type === 'OMEGA_RESOURCE_ECON_PUBLISH_DEMAND_RUNTIME' &&
    x.payload.demandRuntime && x.payload.demandRuntime.playerSupplyLifeline &&
    x.payload.demandRuntime.playerSupplyLifeline.status === 'EXPIRED'), true);

  const renewed = runtime.authorizePlayerSupplyLifeline('BGD');
  assert.equal(renewed.accepted, true, 'the player can manually renew after expiry');
  assert.equal(renewed.status, 'SCHEDULED', 'renewal after processing a turn starts next turn');
  assert.notEqual(renewed.policy.policyId, policy.policyId);
  assert.equal(renewed.policy.termDays, 100);
  assert.equal(renewed.policy.automaticRenewal, false);
});

test('player lifeline approval is scoped to the active player country and scheduled after an already-processed turn', async () => {
  const { context, worldState } = createRuntimeContext({ playerCountryId: 'USA' });
  const runtime = context.OmegaResourceNationalDemandRuntime;
  context.__OmegaResourceEconomyRules.demand.resourceProfiles = {
    iron_ore: structuredClone(demandRules.resourceProfiles.iron_ore)
  };
  await runtime.prepare();
  assert.equal(runtime.authorizePlayerSupplyLifeline('BGD').accepted, false);
  context.Omega.Simulation.getPlayerCountryId = () => 'BGD';
  worldState.simulation.session.playerCountryId = 'BGD';
  await runtime.processCountry('BGD', []);
  const approved = runtime.authorizePlayerSupplyLifeline('BGD');
  assert.equal(approved.accepted, true);
  assert.equal(approved.status, 'SCHEDULED');
  worldState.simulation.turn = 2;
  await runtime.processCountry('BGD', []);
  assert.equal(runtime.getPlayerSupplyLifeline('BGD').status, 'ACTIVE');
});

test('NPC aggregate population and factory-input consumption debit inventory through the shared resource batch authority', async () => {
  const h = createRuntimeContext({ playerCountryId: 'BGD' });
  const npcResource = {
    inventory: { processed_food: 1000, steel: 50 },
    inventoryUnits: { processed_food: 'SIMULATION_RESOURCE_UNIT', steel: 'SIMULATION_RESOURCE_UNIT' },
    consumption: {}, production: {}, strategicReserve: { availableByResource: {} },
    demandRuntime: undefined
  };
  h.worldState.resource.USA = npcResource;
  h.worldState.population.USA = { totalPopulation: 1000000 };
  const npcEconomy = { gdp: 10000000000 };
  Object.defineProperty(npcEconomy, 'productionAssets', {
    enumerable: true, configurable: false,
    get() { throw new Error('NPC_CONSUMPTION_MUST_NOT_INSPECT_INDIVIDUAL_FACTORY_ASSETS'); }
  });
  npcEconomy.npcIndustryRuntimeV1 = {
    schemaVersion: '2.0.0', modelMode: 'AGGREGATE', countryId: 'USA',
    inputFingerprint: 'NPC-INDUSTRY-INPUT-1',
    population: { value: 1000000, status: 'LIVE_RUNTIME' },
    populationConsumptionPerDay: { processed_food: 180 },
    populationConsumptionUnits: { processed_food: 'SIMULATION_RESOURCE_UNIT' },
    populationConsumptionRows: {
      processed_food: { resourceId: 'processed_food', quantityPerDay: 180,
        unit: 'SIMULATION_RESOURCE_UNIT', ratePerMillionPerDay: 180, status: 'CALCULATED' }
    },
    factoryInputNeedPerDay: { steel: 10 },
    factoryInputUnits: { steel: 'SIMULATION_RESOURCE_UNIT' },
    factoryInputRows: {
      steel: { resourceId: 'steel', quantityPerDay: 10, unit: 'SIMULATION_RESOURCE_UNIT',
        status: 'CALCULATED' }
    },
    factoryInputSourcesByResource: { steel: [{ factoryType: 'STEEL_AND_ALLOY_WORKS',
      factoryCount: 1, quantityPerDay: 10, unit: 'SIMULATION_RESOURCE_UNIT', source: 'TEST-RECIPE' }] },
    productionPerDay: { processed_food: 0, steel: 0 },
    productionRows: {}
  };
  h.worldState.economy.USA = npcEconomy;
  h.context.Omega.AutonomousNpcIndustryRuntime = {
    async processCountry(countryId, options = {}) {
      assert.equal(countryId, 'USA');
      assert.equal(options.playerCountryId, 'BGD');
      return { status: 'CACHED', countryId, turn: options.turn, modelMode: 'AGGREGATE' };
    }
  };

  await h.context.OmegaResourceNationalDemandRuntime.prepare();
  const report = await h.context.OmegaResourceNationalDemandRuntime.processCountry('USA', []);
  assert.equal(report.status, 'ACTIVE', JSON.stringify(report));
  assert.equal(report.consumedResourceCount, 2);
  assert.equal(npcResource.inventory.processed_food, 820,
    'one million people consume 180 processed-food units from the NPC inventory');
  assert.equal(npcResource.inventory.steel, 40,
    'the aggregate factory recipe consumes 10 steel units without visiting individual factories');
  assert.equal(npcResource.consumption.processed_food, 180,
    'the published national consumption ledger retains household demand');
  assert.equal(npcResource.consumption.steel, 10,
    'the NPC consumption ledger also records aggregate factory input demand');
  assert.equal(npcResource.demandRuntime.npcIndustryInputFingerprint, 'NPC-INDUSTRY-INPUT-1');
  assert.equal(h.calls.filter(row => row.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH').length, 1,
    'daily NPC demand is committed through one bounded inventory batch');
  const debit = h.calls.find(row => row.type === 'OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH');
  assert.deepEqual(Array.from(debit.payload.consumptions, row => row.resourceId).sort(),
    ['processed_food', 'steel']);
});

test('evaluateDemand provides a read-only resource/stock snapshot for NPC trade planning', async () => {
  const { context, worldState, calls } = createRuntimeContext();
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  const before = structuredClone(worldState.resource.BGD);
  const result = runtime.evaluateDemand('BGD');
  assert.equal(result.status, 'ACTIVE');
  assert.equal(result.mode, 'READ_ONLY');
  assert.equal(result.stateMutation, false);
  assert.ok(result.profiles.length > 0);
  const iron = result.profiles.find(row => row.resourceId === 'iron_ore');
  assert.ok(iron);
  assert.ok(iron.demandPerDay > 0);
  assert.equal(iron.availableStock, 100);
  assert.equal(iron.spendableStockAfter, 80);
  assert.equal(iron.pendingImportQuantity, 0);
  assert.equal(iron.unresolvedImportRequestCount, 0);
  assert.ok(iron.deficit >= 0);
  assert.ok(iron.surplus >= 0);
  assert.deepEqual(worldState.resource.BGD, before,
    'read-only demand evaluation must not alter inventory, consumption, demand cache or history');
  assert.equal(calls.length, 0, 'read-only evaluation must not dispatch any Ministry command');
});

test('evaluateDemand preserves UNKNOWN inventory rather than interpreting it as an empty stock book', async () => {
  const { context, worldState, calls } = createRuntimeContext({ inventory: null });
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const result = context.OmegaResourceNationalDemandRuntime.evaluateDemand('BGD');
  const iron = result.profiles.find(row => row.resourceId === 'iron_ore');
  assert.equal(result.status, 'PARTIAL');
  assert.equal(iron.availableStock, null);
  assert.equal(iron.spendableStockAfter, null);
  assert.equal(iron.deficit, null);
  assert.equal(iron.surplus, null);
  assert.equal(iron.status, 'WAITING_FOR_INVENTORY');
  assert.equal(calls.length, 0);
  assert.equal(worldState.resource.BGD.demandRuntime, undefined);
});

test('evaluateDemand reuses one read-only snapshot per country/turn and invalidates on stock events', async () => {
  const { context, worldState, calls } = createRuntimeContext();
  const runtime = context.OmegaResourceNationalDemandRuntime;
  await runtime.prepare();
  const first = runtime.evaluateDemand('BGD');
  const second = runtime.evaluateDemand('BGD');
  assert.equal(first.cached, undefined);
  assert.equal(second.cached, true, 'a repeated NPC demand read in the same turn reuses the cached snapshot');
  assert.equal(runtime.diagnostics().readOnlyDemandSnapshotCache.hits, 1);
  assert.equal(calls.length, 0, 'the shared demand cache must not publish or mutate ministry state');

  // Preserve object identity to prove that the explicit country event invalidates
  // an in-place Inventory mutation, not merely a replacement of the inventory map.
  worldState.resource.BGD.inventory.iron_ore = 40;
  context.dispatchEvent(new context.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED', {
    detail: { countryId: 'BGD', resourceId: 'iron_ore' }
  }));
  const refreshed = runtime.evaluateDemand('BGD');
  const iron = refreshed.profiles.find(row => row.resourceId === 'iron_ore');
  assert.equal(refreshed.cached, undefined);
  assert.equal(iron.availableStock, 40);
  assert.equal(runtime.diagnostics().readOnlyDemandSnapshotCache.eventInvalidations, 1);
  assert.equal(calls.length, 0, 'event invalidation remains read-only');
});

test('economic transmission reduces resource demand when household purchasing power falls', async () => {
  const { context, worldState } = createRuntimeContext({
    financialTransmission: { household: 0.5, importCost: 1.8, producerCost: 1.4 }
  });
  await context.OmegaResourceNationalDemandRuntime.prepare();
  const report = await context.OmegaResourceNationalDemandRuntime.processCountry('BGD', []);
  const row = worldState.resource.BGD.demandRuntime.byResource.iron_ore;
  assert.equal(report.status, 'ACTIVE');
  assert.ok(Math.abs(row.demandPerDay - 5) < 1e-8,
    'household purchasing power should scale the realized daily consumption target');
  assert.equal(row.formula.factors.financialTransmission.householdPurchasingPowerMultiplier, 0.5);
  assert.equal(row.formula.factors.financialTransmission.importCostMultiplier, 1.8);
  assert.equal(row.formula.factors.financialTransmission.producerCostMultiplier, 1.4);
  assert.equal(row.formula.factors.financialTransmission.source, 'OMEGA_ECONOMIC_TRANSMISSION');
  assert.ok(row.demandThisTurn < 10, 'lower household purchasing power reduces demand over the current turn');
  assert.ok(row.nationalConsumption <= row.demandThisTurn,
    'actual stock debit must remain bounded by transmitted demand');
});
