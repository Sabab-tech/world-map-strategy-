import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const rules = JSON.parse(readFileSync('resource_economy_rules.json', 'utf8'));

function createHarness() {
  const state = {
    simulation: { turn: 7, session: { playerCountryId: 'USA' } },
    resource: {
      BGD: {
        inventory: { processed_food: 100000, readymade_garments: 100000 },
        inventoryUnits: { processed_food: 'TONNES', readymade_garments: 'UNITS' },
        consumption: {}, production: {},
        strategicReserve: { availableByResource: {} },
        batches: []
      }
    },
    trade: { BGD: { importRequests: [], marketPrice: {} } },
    economy: { BGD: {} },
    population: { BGD: { totalPopulation: 2000000 } },
    military: { BGD: { forceStructure: { personnel: 0 } } },
    foreign: { BGD: { relations: {} } }
  };
  let assetReads = 0;
  Object.defineProperty(state.economy.BGD, 'productionAssets', {
    enumerable: true,
    get() {
      assetReads++;
      throw new Error('NPC_DEMAND_MUST_NOT_READ_PRODUCTION_ASSETS');
    }
  });
  state.economy.BGD.npcIndustryRuntimeV1 = {
    schemaVersion: '2.0.0',
    modelMode: 'AGGREGATE',
    countryId: 'BGD',
    lastCalculatedTurn: 1,
    inputFingerprint: 'aggregate-fixture-v1',
    population: { value: 2000000, status: 'LIVE_RUNTIME', source: 'TEST', observationYear: null },
    productionPerDay: {
      processed_food: 5200,
      readymade_garments: 3500
    },
    productionRows: {
      processed_food: {
        resourceId: 'processed_food', quantityPerDay: 5200, unit: 'TONNES',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT'
      },
      readymade_garments: {
        resourceId: 'readymade_garments', quantityPerDay: 3500, unit: 'UNITS',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT'
      }
    },
    factoryInputNeedPerDay: {},
    factoryInputSourcesByResource: {},
    factoryInputRows: {},
    populationConsumptionPerDay: {
      processed_food: 360,
      readymade_garments: 240
    },
    populationConsumptionUnits: {
      processed_food: 'TONNES',
      readymade_garments: 'UNITS'
    },
    balanceByResource: {
      processed_food: {
        resourceId: 'processed_food', productionPerDay: 5200,
        overlapSafeDemandPerDay: 360, balancePerDay: 4840,
        unit: 'TONNES', status: 'SURPLUS'
      },
      readymade_garments: {
        resourceId: 'readymade_garments', productionPerDay: 3500,
        overlapSafeDemandPerDay: 240, balancePerDay: 3260,
        unit: 'UNITS', status: 'SURPLUS'
      }
    }
  };
  const context = {
    console,
    Game: { state },
    gameState: state,
    __OmegaResourceEconomyRules: rules,
    Omega: {
      Simulation: {
        world: { state },
        clock: { turn: 7, stepDurationMs: 86400000 },
        getPlayerCountryId() { return 'USA'; }
      }
    },
    addEventListener() {},
    setTimeout(callback) { setImmediate(callback); },
    globalThis: null
  };
  context.globalThis = context;
  vm.runInNewContext(readFileSync('omega_resource_national_demand_runtime_v1.js', 'utf8'), context, {
    filename: 'omega_resource_national_demand_runtime_v1.js'
  });
  return { context, state, get assetReads() { return assetReads; } };
}

test('NPC read-only demand uses cached aggregate output and population rates without opening factory assets', () => {
  const h = createHarness();
  const api = h.context.OmegaResourceNationalDemandRuntime;
  const result = api.evaluateDemand('BGD');
  assert.equal(result.status, 'ACTIVE');
  assert.equal(result.mode, 'READ_ONLY');
  assert.equal(result.stateMutation, false);
  assert.equal(result.npcIndustryInputFingerprint, 'aggregate-fixture-v1');

  const food = result.profiles.find(row => row.resourceId === 'processed_food');
  assert.ok(food, 'aggregate production products must appear in the demand snapshot');
  assert.equal(food.productionPerDay, 5200);
  assert.equal(food.demandPerDay, 360);
  assert.equal(food.domesticBalancePerDay, 4840);
  assert.equal(food.unit, 'TONNES');
  assert.equal(food.productionEvidenceStatus, 'SIMULATED_AGGREGATE_FACTORY_CAPACITY');

  const garments = result.profiles.find(row => row.resourceId === 'readymade_garments');
  assert.ok(garments, 'final-product consumption rows must appear even without raw resource profiles');
  assert.equal(garments.productionPerDay, 3500);
  assert.equal(garments.demandPerDay, 240);
  assert.equal(garments.domesticBalancePerDay, 3260);
  assert.equal(garments.unit, 'UNITS');

  assert.equal(h.assetReads, 0, 'NPC demand snapshot must not access productionAssets');
});

test('unchanged NPC read-only demand returns its saved in-turn snapshot', () => {
  const h = createHarness();
  const api = h.context.OmegaResourceNationalDemandRuntime;
  const first = api.evaluateDemand('BGD');
  const second = api.evaluateDemand('BGD');
  assert.equal(first.cached, undefined);
  assert.equal(second.cached, true);
  assert.equal(api.diagnostics().readOnlyDemandSnapshotCache.hits, 1);
  assert.equal(h.assetReads, 0);
});
