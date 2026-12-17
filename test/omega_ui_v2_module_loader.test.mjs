import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../omega_ui_v2/module-loader.js', import.meta.url), 'utf8');
const progressSource = readFileSync(new URL('../omega_action_progress_v1.js', import.meta.url), 'utf8');

function createHarness() {
  const scripts = [];
  const ready = new Set();
  const timers = [];
  const documentListeners = [];
  const document = {
    readyState:'loading',
    addEventListener(name, handler, options) { documentListeners.push({ name, handler, options }); },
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
  return { api, loader, scripts, ready, timers, documentListeners };
}

function flushMicrotasks() {
  return Promise.resolve().then(() => Promise.resolve());
}

test('route modules are not preloaded during idle startup before a destination is opened', () => {
  const { scripts, timers, documentListeners } = createHarness();
  assert.equal(scripts.length, 0, 'opening the application shell must not download ministry screens');
  assert.equal(timers.length, 0, 'idle startup must not schedule ministry preload work');
  assert.equal(documentListeners.length, 0, 'the module loader must not register a background warmup');
});

test('route module loader reports completed modules as numeric progress', async () => {
  const { loader, scripts, ready } = createHarness();
  const progress = [];
  const task = loader.loadForContext({ route:'home-affairs' }, (percent, file, completed, total) => {
    progress.push({ percent, file, completed, total });
  });
  await flushMicrotasks();
  assert.deepEqual(progress.map(row => row.percent), [0]);
  ready.add(scripts[0].__omegaLazyModule);
  scripts[0].onload();
  await flushMicrotasks();
  assert.deepEqual(progress.map(row => row.percent), [0, 33]);
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  await flushMicrotasks();
  assert.deepEqual(progress.map(row => row.percent), [0, 33, 67]);
  ready.add(scripts[2].__omegaLazyModule);
  scripts[2].onload();
  await task;
  assert.deepEqual(progress.map(row => row.percent), [0, 33, 67, 100]);
  assert.deepEqual(progress.slice(1).map(row => row.completed), [1, 2, 3]);
  assert.ok(progress.every(row => row.total === 3));
});

test('shared loading UI is centered and contains only a thin bar and percentage', () => {
  assert.match(progressSource, /position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center/);
  assert.match(progressSource, /height:3px/);
  assert.match(progressSource, /width:min\(240px,calc\(100vw - 64px\)\)/);
  assert.match(progressSource, /<span class="oap-value" data-oap-value>—%<\/span>/);
  assert.doesNotMatch(progressSource, /class="oap-title"|class="oap-detail"/);
});

test('route manifests defer photo support until a non-map screen is opened', () => {
  const { api } = createHarness();
  const photoLibrary = 'omega_ui_photo_asset_system_v1.js';
  const withPhotos = rows => rows.concat([photoLibrary]);
  const cases = [
    [{ route:'map' }, []],
    [{ route:'overview' }, [photoLibrary]],
    [{ route:'government' }, withPhotos(['omega_ui_v2/screens/economy.js','omega_ui_v2/screens/government.js'])],
    [{ route:'economy' }, withPhotos(['omega_ui_v2/screens/economy.js'])],
    [{ route:'industry' }, withPhotos(['omega_ui_v2/screens/industry.js'])],
    [{ route:'resources' }, withPhotos(['omega_ui_v2/screens/resource-ministry.js'])],
    [{ route:'mine-detail' }, withPhotos(['omega_ui_v2/screens/resource-ministry.js','omega_ui_v2/screens/mine-detail.js'])],
    [{ route:'home-affairs' }, withPhotos(['omega_ui_v2/screens/home-affairs.js','omega_ui_v2/screens/police-fleet.js'])],
    [{ route:'reports' }, withPhotos(['omega_ui_v2/screens/reports.js'])],
    [{ route:'autonomous-development' }, withPhotos(['omega_ui_v2/screens/autonomous-development.js'])],
    [{ route:'ministry-detail', ministryId:'production' }, withPhotos(['omega_ui_v2/screens/industry.js'])],
    [{ route:'ministry-detail', ministryId:'interior_security' }, withPhotos(['omega_ui_v2/screens/home-affairs.js','omega_ui_v2/screens/police-fleet.js'])],
    [{ route:'ministry-detail', ministryId:'energy_mining' }, withPhotos(['omega_ui_v2/screens/resource-ministry.js'])],
    [{ route:'ministry-detail', ministryId:'foreign_affairs' }, withPhotos([
      'omega_ui_v2/screens/government.js','omega_ui_v2/screens/ministry-detail.js',
    ])],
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

  assert.equal(scripts.length, 3, 'only this route plus its support module should download');
  assert.equal(scripts[0].src, './omega_ui_v2/screens/home-affairs.js');
  assert.equal(scripts[1].src, './omega_ui_v2/screens/police-fleet.js');
  assert.equal(scripts[2].src, './omega_ui_photo_asset_system_v1.js');
  assert.ok(scripts.every(script => script.async === false),
    'dynamic scripts must retain deterministic execution order');

  for (const script of scripts) {
    ready.add(script.__omegaLazyModule);
    script.onload();
    await flushMicrotasks();
  }
  const results = await Promise.all([first, second]);
  assert.deepEqual(Array.from(results[0]), [
    'omega_ui_v2/screens/home-affairs.js',
    'omega_ui_v2/screens/police-fleet.js',
    'omega_ui_photo_asset_system_v1.js',
  ]);
  assert.deepEqual(Array.from(results[1]), Array.from(results[0]));
  assert.equal(loader.isLoadedForContext(context), true);
  assert.equal(loader.diagnostics().loadedCount, 3);
});

test('generic ministry loading fetches only its render dependencies in parallel', async () => {
  const { loader,scripts,ready }=createHarness();
  const task=loader.loadForContext({route:'ministry-detail',ministryId:'foreign_affairs'});
  await flushMicrotasks();
  assert.deepEqual(scripts.map(script=>script.__omegaLazyModule),[
    'omega_ui_v2/screens/government.js',
    'omega_ui_v2/screens/ministry-detail.js',
    'omega_ui_photo_asset_system_v1.js'
  ]);
  assert.equal(scripts.length,3);
  assert.ok(scripts.every(script=>script.async===false),
    'parallel network requests must preserve deterministic script execution order');
  ready.add(scripts[0].__omegaLazyModule);
  scripts[0].onload();
  await flushMicrotasks();
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  await flushMicrotasks();
  ready.add(scripts[2].__omegaLazyModule);
  scripts[2].onload();
  const loaded=await task;
  assert.deepEqual(Array.from(loaded),[
    'omega_ui_v2/screens/government.js',
    'omega_ui_v2/screens/ministry-detail.js',
    'omega_ui_photo_asset_system_v1.js'
  ]);
  assert.equal(loader.diagnostics().loadedCount,3);
});

test('failed screen loads can be retried without keeping a rejected promise cached', async () => {
  const { loader, scripts, ready } = createHarness();
  const attempt = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 2);
  scripts[0].onerror();
  await assert.rejects(attempt, /UI_SCREEN_MODULE_LOAD_FAILED/);
  assert.equal(loader.diagnostics().failureCount, 1);

  const retry = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 3, 'the still-loading support script is reused on retry');
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  ready.add(scripts[2].__omegaLazyModule);
  scripts[2].onload();
  await retry;
  assert.equal(loader.isLoadedForContext({ route:'reports' }), true);
});

test('screen module requests time out, clear their pending state and remain retryable', async () => {
  const { loader, scripts, ready, timers } = createHarness();
  const attempt = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 2);
  const timeout = timers.find(timer => timer.delay === 7000);
  assert.ok(timeout, 'a bounded seven-second request timer must be installed');
  timeout.callback();
  await assert.rejects(attempt, /UI_SCREEN_MODULE_LOAD_TIMEOUT/);
  assert.equal(loader.diagnostics().failureCount, 1);
  assert.equal(scripts[0].parentNode, null, 'the timed-out script element must be detached');

  scripts[0].onerror();
  assert.equal(loader.diagnostics().failureCount, 1, 'a late error must not count twice');

  const retry = loader.loadForContext({ route:'reports' });
  await flushMicrotasks();
  assert.equal(scripts.length, 3);
  ready.add(scripts[1].__omegaLazyModule);
  scripts[1].onload();
  ready.add(scripts[2].__omegaLazyModule);
  scripts[2].onload();
  await retry;
  assert.equal(loader.isLoadedForContext({ route:'reports' }), true);
});
