import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../omega_ui_v2/module-loader.js', import.meta.url), 'utf8');

function createHarness() {
  const scripts = [];
  const ready = new Set();
  const timers = [];
  const document = {
    readyState:'loading',
    addEventListener() {},
    createElement(tag) {
      assert.equal(tag, 'script');
      return { setAttribute(name, value) { this[name] = value; } };
    },
    head: {
      appendChild(script) {
        scripts.push(script);
        script.parentNode = this;
      },
      removeChild(script) { script.parentNode = null; },
    },
  };
  const window = {
    document,
    setTimeout(callback, delay) {
      const timer = { callback, delay, cleared:false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) { if (timer) timer.cleared = true; },
  };
  vm.runInNewContext(source, { window, globalThis:window, Promise });
  const api = window.OmegaUIV2ModuleLoader;
  const loader = api.createLoader({
    document,
    baseUrl:'./',
    isReady(file) { return ready.has(file); },
  });
  return { api, loader, scripts, ready, timers };
}

function flushMicrotasks() {
  return Promise.resolve().then(() => Promise.resolve());
}

test('route manifests request only the presentation modules used by that screen', () => {
  const { api } = createHarness();
  const cases = [
    [{ route:'map' }, []],
    [{ route:'overview' }, []],
    [{ route:'government' }, ['omega_ui_v2/screens/government.js']],
    [{ route:'economy' }, ['omega_ui_v2/screens/economy.js']],
    [{ route:'industry' }, ['omega_ui_v2/screens/industry.js']],
    [{ route:'resources' }, ['omega_ui_v2/screens/resource-ministry.js']],
    [{ route:'mine-detail' }, ['omega_ui_v2/screens/resource-ministry.js','omega_ui_v2/screens/mine-detail.js']],
    [{ route:'home-affairs' }, ['omega_ui_v2/screens/home-affairs.js','omega_ui_v2/screens/police-fleet.js']],
    [{ route:'reports' }, ['omega_ui_v2/screens/reports.js']],
    [{ route:'autonomous-development' }, ['omega_ui_v2/screens/autonomous-development.js']],
    [{ route:'ministry-detail', ministryId:'production' }, ['omega_ui_v2/screens/industry.js']],
    [{ route:'ministry-detail', ministryId:'interior_security' }, ['omega_ui_v2/screens/home-affairs.js','omega_ui_v2/screens/police-fleet.js']],
    [{ route:'ministry-detail', ministryId:'energy_mining' }, ['omega_ui_v2/screens/resource-ministry.js']],
    [{ route:'ministry-detail', ministryId:'foreign_affairs' }, [
      'omega_ui_v2/screens/government.js',
      'omega_ui_v2/screens/ministry-detail.js',
    ]],
  ];
  for (const [context, expected] of cases) {
    assert.equal(api.modulesForContext(context).join('|'), expected.join('|'), JSON.stringify(context));
  }
});

test('module requests are coalesced and scripts execute sequentially in manifest order', async () => {
  const { loader, scripts, ready } = createHarness();
  const context = { route:'home-affairs' };
  const first = loader.loadForContext(context);
  const second = loader.loadForContext(context);
  await flushMicrotasks();

  assert.equal(scripts.length, 2, 'all required screen modules should begin downloading together');
  assert.equal(scripts[0].src, './omega_ui_v2/screens/home-affairs.js');
  assert.equal(scripts[1].src, './omega_ui_v2/screens/police-fleet.js');
  assert.equal(scripts[0].async, false, 'dynamic scripts must retain deterministic execution order');
  assert.equal(scripts[1].async, false, 'all dependent scripts must execute in manifest order');

  ready.add(scripts[0].__omegaLazyModule);
  scripts[0].onload();
  await flushMicrotasks();
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  const results = await Promise.all([first, second]);
  assert.deepEqual(Array.from(results[0]), [
    'omega_ui_v2/screens/home-affairs.js',
    'omega_ui_v2/screens/police-fleet.js',
  ]);
  assert.deepEqual(Array.from(results[1]), Array.from(results[0]));
  assert.equal(loader.isLoadedForContext(context), true);
  assert.equal(loader.diagnostics().loadedCount, 2);
});

test('generic ministry loading fetches only its render dependencies in parallel', async () => {
  const { loader,scripts,ready }=createHarness();
  const task=loader.loadForContext({route:'ministry-detail',ministryId:'foreign_affairs'});
  await flushMicrotasks();
  assert.deepEqual(scripts.map(script=>script.__omegaLazyModule),[
    'omega_ui_v2/screens/government.js',
    'omega_ui_v2/screens/ministry-detail.js'
  ]);
  assert.equal(scripts.length,2);
  assert.ok(scripts.every(script=>script.async===false),
    'parallel network requests must preserve deterministic script execution order');
  ready.add(scripts[0].__omegaLazyModule);
  scripts[0].onload();
  await flushMicrotasks();
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  const loaded=await task;
  assert.deepEqual(Array.from(loaded),[
    'omega_ui_v2/screens/government.js',
    'omega_ui_v2/screens/ministry-detail.js'
  ]);
  assert.equal(loader.diagnostics().loadedCount,2);
});

test('failed screen loads can be retried without keeping a rejected promise cached', async () => {
  const { loader, scripts, ready } = createHarness();
  const attempt = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 1);
  scripts[0].onerror();
  await assert.rejects(attempt, /UI_SCREEN_MODULE_LOAD_FAILED/);
  assert.equal(loader.diagnostics().inFlightCount, 0);
  assert.equal(loader.diagnostics().failureCount, 1);

  const retry = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 2);
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  await retry;
  assert.equal(loader.isLoadedForContext({ route:'reports' }), true);
});

test('screen module requests time out, clear their pending state and remain retryable', async () => {
  const { loader, scripts, ready, timers } = createHarness();
  const attempt = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 1);
  const timeout = timers.find(timer => timer.delay === 7000);
  assert.ok(timeout, 'a bounded seven-second request timer must be installed');
  timeout.callback();
  await assert.rejects(attempt, /UI_SCREEN_MODULE_LOAD_TIMEOUT/);
  assert.equal(loader.diagnostics().inFlightCount, 0);
  assert.equal(loader.diagnostics().failureCount, 1);
  assert.equal(scripts[0].parentNode, null, 'the timed-out script element must be detached');

  scripts[0].onerror();
  assert.equal(loader.diagnostics().failureCount, 1, 'a late error must not count twice');

  const retry = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 2);
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  await retry;
  assert.equal(loader.isLoadedForContext({ route:'reports' }), true);
});
