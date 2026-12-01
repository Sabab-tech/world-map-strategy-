import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const readText = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const readJson = (file) => JSON.parse(readText(file));

test('UnifiedGameClockScheduler decouples poll intervals, coalesces UI renders, skips when hidden, and cancels cleanly', async () => {
  const rafQueue = [];
  let nextRafId = 1;
  const doc = { hidden: false, visibilityState: 'visible' };
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Map,
    Set,
    WeakMap,
    Promise,
    Error,
    document: doc,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafQueue.push({ id, fn });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((x) => x.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    Game: { state: { simulation: { session: { playerCountryId: 'USA' } } } },
    performance: { now: () => Date.now() },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readText('omega_simulation_runtime.js'), sandbox);

  const sim = sandbox.Omega.Simulation;
  assert.ok(sim.scheduler, 'SimulationCoordinator must expose UnifiedGameClockScheduler as sim.scheduler');
  assert.equal(typeof sandbox.Omega.GameClockScheduler, 'function');

  // Paused/ready slows poll interval cleanly.
  assert.ok(sim.scheduler.recommendedPollIntervalMs(500) >= 1000);

  // Running speeds up poll responsiveness appropriately.
  sim.startSession({ playerCountryId: 'USA' });
  sim.clock.setSpeed(4);
  assert.ok(sim.scheduler.recommendedPollIntervalMs(500) <= 200);

  // Hidden skips scheduling and uses long background interval.
  doc.hidden = true;
  doc.visibilityState = 'hidden';
  assert.ok(sim.scheduler.recommendedPollIntervalMs(500) >= 2500);
  let hiddenCalls = 0;
  assert.equal(sim.scheduler.scheduleUiRender('hud', () => { hiddenCalls += 1; }), false);
  assert.equal(hiddenCalls, 0);

  // Visible coalesces repeated same-key UI render requests into a single rAF flush.
  doc.hidden = false;
  doc.visibilityState = 'visible';
  let renderCount = 0;
  assert.equal(sim.scheduler.scheduleUiRender('hud', () => { renderCount += 1; }), true);
  assert.equal(sim.scheduler.scheduleUiRender('hud', () => { renderCount += 1; }), true);
  assert.equal(sim.scheduler.scheduleUiRender('hud', () => { renderCount += 1; }), true);
  assert.equal(rafQueue.length, 1);
  rafQueue.shift().fn();
  assert.equal(renderCount, 1);
  assert.equal(sim.scheduler.diagnostics().coalescedCount, 2);

  // Pause cancels pending queued UI renders.
  let cancelledCalls = 0;
  sim.scheduler.scheduleUiRender('hud', () => { cancelledCalls += 1; });
  assert.equal(rafQueue.length, 1);
  sim.pauseSession();
  assert.equal(rafQueue.length, 0);
  assert.equal(cancelledCalls, 0);

  // Debounced UI renders coalesce bursts and fire once after delay.
  let debouncedCount = 0;
  sim.scheduler.scheduleDebouncedUiRender('industry', () => { debouncedCount += 1; }, 20);
  sim.scheduler.scheduleDebouncedUiRender('industry', () => { debouncedCount += 1; }, 20);
  await new Promise((r) => setTimeout(r, 45));
  while (rafQueue.length) rafQueue.shift().fn();
  assert.equal(debouncedCount, 1);
});

test('Industrial network recovers unlinked extracted batches and re-binds missing factory destinations', async () => {
  const listeners = new Map();
  const state = {
    simulation: { turn: 2, date: '2015-01-03', session: { playerCountryId: 'USA' } },
    economy: {
      USA: {
        treasury: 1e9,
        currency: 'USD',
        productionAssets: [
          {
            id: 'FAC-OLD-DEAD',
            countryId: 'USA',
            factoryType: 'PETROLEUM_REFINERY',
            status: 'DECOMMISSIONED',
            capacityPerDay: 100,
            inputUnit: 'TONNES',
          },
          {
            id: 'FAC-REFINERY-LIVE',
            countryId: 'USA',
            factoryType: 'PETROLEUM_REFINERY',
            status: 'OPERATIONAL',
            capacityPerDay: 100,
            inputUnit: 'TONNES',
            inputInventory: {},
            inputBatchLots: [],
          },
        ],
      },
    },
    resource: {
      USA: {
        countryId: 'USA',
        inventory: { crude_oil: 40 },
        batches: [
          {
            batchId: 'EXT-BATCH-1',
            resourceId: 'crude_oil',
            materialIdentity: 'crude_oil',
            quantity: 40,
            remainingQuantity: 40,
            unit: 'TONNES',
            stage: 'RAW_INVENTORY',
            status: 'AVAILABLE_TO_FACTORY',
            countryId: 'USA',
            sourceSiteId: 'SITE-OIL-1',
            siteReferenceKey: 'SITE-OIL-1',
            occurrenceKey: 'OCC-OIL-1',
            extractionReference: { siteId: 'SITE-OIL-1', occurrenceKey: 'OCC-OIL-1' },
            warehouseId: 'WH-USA-RAW',
          },
        ],
        warehouse: {
          warehouseId: 'WH-USA-RAW',
          availableByResource: { crude_oil: 40 },
          reservedByResource: {},
          storedBatchIds: ['EXT-BATCH-1'],
        },
        industrialNetwork: { siteFlowLedger: [], shipments: [], reservations: {} },
      },
    },
  };

  const catalog = readJson('resource_industrial_catalog_v1.json');
  const countryProfiles = {
    USA: {
      countryCode: 'USA',
      deposits: [{ siteId: 'SITE-OIL-1', name: 'Permian', resourceId: 'crude_oil', occurrenceKey: 'OCC-OIL-1' }],
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Map,
    Set,
    WeakMap,
    Promise,
    Error,
    document: null,
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    Game: { state, currentActiveCountry: 'USA' },
    OmegaCountryIdentity: { resolveCountry: (x) => ({ id: String(x || '').toUpperCase() }) },
    OmegaResourceIndustrialCatalogData: catalog,
    ResourceMinistryEngine: {
      data: { profiles: countryProfiles },
      getState: (c) => state.resource[c],
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        authority: 'TEST',
        countryToPart: {},
        countryFramework: { countryIds: ['USA'] },
      }),
    }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readText('omega_resource_industrial_network_v1.js'), sandbox);

  const networkApi = sandbox.Omega.ResourceIndustrialNetwork;
  const result = await networkApi.runCountryTurn('USA');
  assert.equal(result.status, 'COMPLETED');

  const flows = state.resource.USA.industrialNetwork.siteFlowLedger;
  assert.equal(flows.length, 1, 'Unlinked extracted batch should be reconciled into siteFlowLedger');
  assert.equal(flows[0].factoryId, 'FAC-REFINERY-LIVE', 'Flow must bind to live operational refinery, not decommissioned plant');
  assert.ok(state.resource.USA.industrialNetwork.shipments.length >= 1, 'Recovered batch should dispatch a shipment to live refinery');
  assert.equal(state.resource.USA.industrialNetwork.shipments[0].factoryId, 'FAC-REFINERY-LIVE');
});

test('HUD controls support collapsible manual panel and dock cleanly during UI v2 cabinet mode', () => {
  const html = readText('index.html');
  const css = readText('omega_manual_time_controls_v1.css');
  assert.match(html, /data-omega-action="toggle-manual"/);
  assert.match(html, /id="omega-manual-controls-panel" class="ogth-manual-controls"/);
  assert.match(css, /#omega-global-time-hud \.ogth-manual-controls\s*\{[\s\S]*display:\s*none;/);
  assert.match(css, /#omega-global-time-hud\.ogth-manual-open \.ogth-manual-controls\s*\{[\s\S]*display:\s*flex;/);
  assert.match(css, /body\.omega-ui-v2-cabinet-active #omega-global-time-hud\s*\{[\s\S]*bottom:\s*calc\(/);
});
