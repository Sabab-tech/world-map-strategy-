import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

function createHarness(tab='factories') {
  const listeners = new Map();
  const removed = [];
  const timers = new Map();
  const cleanups = [];
  let nextTimer = 1;
  const sandbox = {
    console, Date, Math, Number, String, Object, Array, Set, Map, WeakMap, JSON, Promise, Intl,
    Game:{ state:{ simulation:{ turn:1 }, resource:{ BGD:{} }, economy:{ BGD:{} } } },
    addEventListener(type, callback) {
      const rows = listeners.get(type) || [];
      rows.push(callback);
      listeners.set(type, rows);
    },
    removeEventListener(type, callback) {
      removed.push({type, callback});
      const rows = listeners.get(type) || [];
      listeners.set(type, rows.filter(row => row !== callback));
    },
    setTimeout(callback, delay) {
      const id = nextTimer++;
      timers.set(id, {callback, delay});
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    dispatchEvent() { return true; }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(
    fs.readFileSync(new URL('../omega_ui_v2/screens/industry.js', import.meta.url), 'utf8'),
    sandbox,
    { filename:'omega_ui_v2/screens/industry.js' }
  );
  const root = {
    __omegaV2IndustryCountryId:'BGD',
    __omegaV2IndustryTab:tab,
    querySelector(selector) {
      return selector === '.omega-v2-industry-command, .omega-v2-factory-command' ? {} : null;
    }
  };
  const api = sandbox.OmegaUIV2Industry;
  const cleanup = api.bindRuntimeEvents(root, {
    countryId:'BGD',
    tab,
    onRegisterCleanup(callback) { cleanups.push(callback); }
  });
  return {api,root,listeners,removed,timers,cleanups,cleanup};
}

test('Industry runtime events are coalesced into one bounded in-place refresh', () => {
  const h = createHarness();
  assert.equal(h.root.__omegaV2IndustryEventsBound, true);
  const turnHandlers = h.listeners.get('OMEGA_SIMULATION_TURN_COMMITTED') || [];
  const extractionHandlers = h.listeners.get('OMEGA_RESOURCE_EXTRACTION_COMPLETED') || [];
  const turnRefreshHandler = turnHandlers.find(handler => handler.__omegaIndustryRuntimeRefreshHandler);
  const extractionRefreshHandler = extractionHandlers.find(handler => handler.__omegaIndustryRuntimeRefreshHandler);
  assert.equal(turnHandlers.filter(handler => handler.__omegaIndustryRuntimeRefreshHandler).length, 1);
  assert.equal(extractionRefreshHandler && extractionRefreshHandler.__omegaIndustryRuntimeRefreshHandler, true);

  turnRefreshHandler({detail:{countryId:'BGD'}});
  extractionRefreshHandler({detail:{countryId:'BGD'}});
  assert.equal(h.timers.size, 1, 'one screen refresh should cover a burst of turn and domain events');
  assert.equal(Array.from(h.timers.values())[0].delay, 180);
  assert.deepEqual(Object.keys(h.root.__omegaV2IndustryRefreshEvents).sort(), [
    'OMEGA_RESOURCE_EXTRACTION_COMPLETED',
    'OMEGA_SIMULATION_TURN_COMMITTED'
  ]);
});

test('Industry runtime listeners reject another country and are removed with screen cleanup', () => {
  const h = createHarness();
  const turnHandlers = h.listeners.get('OMEGA_SIMULATION_TURN_COMMITTED') || [];
  const handler = turnHandlers.find(row => row.__omegaIndustryRuntimeRefreshHandler);
  assert.equal(typeof handler, 'function');
  handler({detail:{countryId:'USA'}});
  assert.equal(h.timers.size, 0, 'events for another country must not refresh the player screen');

  handler({detail:{countryId:'BGD'}});
  assert.equal(h.timers.size, 1);
  h.cleanups[0]();
  assert.equal(h.timers.size, 0, 'screen cleanup cancels a queued refresh');
  assert.equal(h.root.__omegaV2IndustryEventsBound, false);
  assert.equal(h.root.__omegaV2IndustryRuntimeEventHandlers.length, 0);
  assert.ok(h.removed.length > 0);
  for (const rows of h.listeners.values()) {
    assert.equal(rows.some(row => row.__omegaIndustryRuntimeRefreshHandler), false,
      'only the new screen-scoped listeners should be removed');
  }
  const remainingTurnHandlers = h.listeners.get('OMEGA_SIMULATION_TURN_COMMITTED') || [];
  assert.equal(remainingTurnHandlers.length, 0,
    'the factory coverage listener must be removed with the Industry screen; no hidden UI work may remain');
  h.cleanup();
  assert.equal(h.removed.length, h.api.runtimeEventNames.length);
});

test('market price and factory completion refresh the mounted Production Lines tab', () => {
  const h=createHarness('production-lines');
  const expected=[
    'OMEGA_MARKET_PRICE_UPDATED',
    'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED',
    'OMEGA_RESOURCE_ECONOMY_UPDATED',
    'OMEGA_TRADE_SETTLEMENT_COMPLETED'
  ];
  for(const eventName of expected){
    const handler=(h.listeners.get(eventName)||[]).find(row=>row.__omegaIndustryRuntimeRefreshHandler);
    assert.equal(typeof handler,'function',eventName+' must be connected to the visible Industry screen');
    handler({detail:{countryId:'BGD'}});
  }
  assert.equal(h.timers.size,1,'market and factory changes must coalesce into one bounded UI refresh');
  assert.deepEqual(Object.keys(h.root.__omegaV2IndustryRefreshEvents).sort(),expected.slice().sort());
  h.cleanup();
});

test('Industry runtime updates do not route through navigation scheduling', () => {
  const h = createHarness();
  const source = fs.readFileSync(new URL('../omega_ui_v2/screens/industry.js', import.meta.url), 'utf8');
  assert.match(source, /function refreshIndustryRuntimeInPlace/);
  assert.ok(source.includes('var result = render(root, options);'));
  assert.ok(source.includes('bindIndustryRuntimeEvents(root, options)'));
  assert.doesNotMatch(source.slice(source.indexOf('function scheduleIndustryRuntimeRefresh'), source.indexOf('function bindIndustryRuntimeEvents')), /scheduleRender\(/);
  const eventBinder = source.slice(source.indexOf('function bindIndustryRuntimeEvents'), source.indexOf('function render(root, options)'));
  assert.match(eventBinder, /eventName === 'OMEGA_SIMULATION_TURN_COMMITTED'[\s\S]*?updateFactoryInputCoverageSnapshotV1\(event\)/,
    'derived factory coverage is calculated only by the active Industry screen');
  assert.equal(source.includes("g.addEventListener('OMEGA_SIMULATION_TURN_COMMITTED', updateFactoryInputCoverageSnapshotV1)"), false,
    'the application must not keep an always-on Industry coverage listener');
  assert.equal(typeof h.api.scheduleRuntimeRefresh, 'function');
});


test('Factory Types runtime summary reports actual output and operation blockers by type', () => {
  const h = createHarness('factories');
  const summarize = h.api.summarizeFactoryRuntimeByType;
  assert.equal(typeof summarize, 'function');
  const summary = summarize([
    {
      type:'STEEL_MILL', status:'OPERATIONAL',
      cycle:{status:'IN_PROGRESS',productionQuantity:120,cycleDays:2},
      raw:{status:'OPERATIONAL',productionHealth:{status:'RUNNING',actualOutputPerDay:60,outputUnit:'tonnes/day',outputResourceId:'STEEL'}}
    },
    {
      type:'STEEL_MILL', status:'OPERATIONAL',
      cycle:{status:'STOPPED'},
      raw:{status:'OPERATIONAL',productionHealth:{status:'STOPPED',reason:'FACTORY_INPUT_SHORTAGE'}}
    },
    {
      type:'TEXTILE_MILL', status:'OPERATIONAL',
      raw:{status:'OPERATIONAL',productionHealth:{status:'STOPPED',reason:'NO_FACTORY_INPUTS'}}
    }
  ]);
  assert.equal(summary.STEEL_MILL.total,2);
  assert.equal(summary.STEEL_MILL.running,1);
  assert.equal(summary.STEEL_MILL.stopped,1);
  assert.equal(summary.STEEL_MILL.unrecorded,0);
  assert.equal(summary.STEEL_MILL.outputRows.length,1);
  assert.equal(summary.STEEL_MILL.outputRows[0].productId,'STEEL');
  assert.equal(summary.STEEL_MILL.outputRows[0].valuePerDay,60);
  assert.equal(summary.STEEL_MILL.topBlocker,'FACTORY_INPUT_SHORTAGE');
  assert.equal(summary.TEXTILE_MILL.stopped,1);
  assert.equal(summary.TEXTILE_MILL.topBlocker,'NO_FACTORY_INPUTS');
  assert.equal(summary.STEEL_MILL.outputs,undefined);
});

test('Factory Types lightweight view reads active cycles without materializing the cycle list', () => {
  const source = fs.readFileSync(new URL('../omega_ui_v2/screens/industry.js', import.meta.url), 'utf8');
  assert.ok(source.includes("var cycles = (!optimizedFactoryRead || lightweightTypeView)"));
  assert.ok(source.includes("cycle:cycles[id] && typeof cycles[id] === 'object' ? cycles[id] : null"));
  assert.ok(source.includes("var cyclesList = lightweightTypeView ? [] : Object.keys(cycles)"));
  assert.ok(source.includes("factoryRuntimeByType: factoryRuntimeByType"));
  assert.ok(source.includes("data-factory-runtime-summary"));
});


test('Factory Types shows committed output for a completed cycle instead of treating READY as zero', () => {
  const h = createHarness('factories');
  const summary = h.api.summarizeFactoryRuntimeByType([
    {
      type:'STEEL_MILL', status:'OPERATIONAL',
      cycle:{status:'COMPLETED',cycleDays:2,actualProductionQuantity:200,outputQuantities:{STEEL:200}},
      raw:{status:'OPERATIONAL',productionHealth:{status:'READY',productionUnitsPerCycle:200,productivityPct:100}}
    }
  ]);
  assert.equal(summary.STEEL_MILL.completed,1);
  assert.equal(summary.STEEL_MILL.unrecorded,0);
  assert.equal(summary.STEEL_MILL.outputRows.length,1);
  assert.equal(summary.STEEL_MILL.outputRows[0].valuePerDay,100);
  assert.equal(summary.STEEL_MILL.outputRows[0].basis,'Committed output averaged across 2 game-day(s)');
});


test('Factory Types refresh immediately when a cycle starts or pauses', () => {
  const h=createHarness('factories');
  const expected=['OMEGA_FACTORY_PRODUCTION_CYCLE_STARTED','OMEGA_FACTORY_PRODUCTION_CYCLE_PAUSED'];
  for(const eventName of expected){
    const handler=(h.listeners.get(eventName)||[]).find(row=>row.__omegaIndustryRuntimeRefreshHandler);
    assert.equal(typeof handler,'function',eventName+' must refresh the visible Factory Types view');
    handler({detail:{countryId:'BGD'}});
  }
  assert.equal(h.timers.size,1,'cycle start/pause events must use one coalesced refresh');
  assert.deepEqual(Object.keys(h.root.__omegaV2IndustryRefreshEvents).sort(),expected.slice().sort());
  h.cleanup();
});


test('active factory cycle reports expected finished output, never the input throughput quantity', () => {
  const h = createHarness('factories');
  const summary = h.api.summarizeFactoryRuntimeByType([
    {
      type:'STEEL_MILL', status:'OPERATIONAL',
      cycle:{status:'IN_PROGRESS',cycleDays:2,productionQuantity:500,expectedOutputs:{STEEL:80}},
      raw:{status:'OPERATIONAL',productionHealth:{status:'RUNNING',productionUnitsPerCycle:500,outputUnit:'tonnes/day'}}
    }
  ]);
  assert.equal(summary.STEEL_MILL.running,1);
  assert.equal(summary.STEEL_MILL.outputRows.length,1);
  assert.equal(summary.STEEL_MILL.outputRows[0].productId,'STEEL');
  assert.equal(summary.STEEL_MILL.outputRows[0].valuePerDay,40);
  assert.equal(summary.STEEL_MILL.outputRows[0].basis,'Active cycle planned output rate across 2 game-day(s)');
});
