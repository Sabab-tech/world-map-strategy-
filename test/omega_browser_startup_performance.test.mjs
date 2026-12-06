import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = process.cwd();
const ARTIFACT_DIR = process.env.OMEGA_BROWSER_TEST_ARTIFACT_DIR ||
  path.join(ROOT, '.omega-browser-startup-artifacts');
const BOOT_TIMEOUT_MS = 120000;
const MAP_READY_TIMEOUT_MS = 60000;

function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
    '.ico': 'image/x-icon', '.wasm': 'application/wasm'
  })[ext] || 'application/octet-stream';
}

async function startStaticOrigin() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname);
      const requested = pathname === '/' ? '/index.html' : pathname;
      const absolute = path.resolve(ROOT, '.' + requested);
      if (absolute !== ROOT && !absolute.startsWith(ROOT + path.sep)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      const bytes = await readFile(absolute);
      response.writeHead(200, {
        'content-type': contentType(absolute),
        'content-length': String(bytes.byteLength),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      response.end(bytes);
    } catch (error) {
      response.writeHead(error?.code === 'ENOENT' ? 404 : 500, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store'
      });
      response.end(error?.code === 'ENOENT' ? 'Not found' : String(error?.message || error));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { server, origin: 'http://127.0.0.1:' + server.address().port };
}

async function saveArtifact(name, value) {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await writeFile(path.join(ARTIFACT_DIR, name),
    JSON.stringify(value, null, 2) + '\n');
}

test('fresh Chromium run reaches OMEGA_READY and records the startup stall source', {
  timeout: 210000
}, async () => {
  const host = await startStaticOrigin();
  let browser = null;
  let page = null;
  const requestFailures = [];
  const badResponses = [];
  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking']
    });
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 1000 },
      locale: 'en-US'
    });
    page = await context.newPage();
    let cdp = null;
    let cpuProfile = null;
    try {
      cdp = await context.newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', {interval:1000});
      await cdp.send('Profiler.start');
    } catch (error) {
      cdp = null;
      consoleErrors.push('CDP_CPU_PROFILER_UNAVAILABLE:' + String(error?.message || error));
    }

    await page.addInitScript(() => {
      const profile = window.__OMEGA_STARTUP_PROFILE__ = {
        startedAt: performance.now(),
        markers: {},
        longTasks: [],
        longAnimationFrames: [],
        scheduledCallbacks: [],
        schedulerOverrides: [],
        resourceErrors: [],
        runtimeErrors: [],
        rejections: [],
        mapProgress: []
      };
      let callbackSequence = 0;
      function instrumentScheduler(name, kind) {
        const nativeOriginal = window[name];
        if (typeof nativeOriginal !== 'function') return;
        let implementation = nativeOriginal;
        let inWrapperCall = false;
        const instrumented = function () {
          // Some runtime modules wrap an existing timer and then call that
          // captured original. Break that nested delegation at the native layer.
          if (inWrapperCall) return Reflect.apply(nativeOriginal, this, arguments);
          const scheduleArgs = Array.prototype.slice.call(arguments);
          const callback = scheduleArgs[0];
          if (typeof callback !== 'function') return Reflect.apply(implementation, this, scheduleArgs);
          const id = ++callbackSequence;
          const scheduledAt = performance.now();
          const registrationStack = String(new Error('OMEGA_CALLBACK_REGISTERED').stack || '').slice(0, 2600);
          const timing = scheduleArgs[1];
          const wrapped = function () {
            const startedAt = performance.now();
            const record = {
              id, kind, callbackName: String(callback.name || '(anonymous)'),
              scheduledAt: Number(scheduledAt.toFixed(2)),
              startedAt: Number(startedAt.toFixed(2)),
              delayOrOptions: typeof timing === 'number' ? timing :
                (timing && typeof timing === 'object' ? { timeout: Number(timing.timeout || 0) } : null),
              registrationStack, durationMs: 0
            };
            try {
              return Reflect.apply(callback, this, arguments);
            } finally {
              record.durationMs = Number((performance.now() - startedAt).toFixed(2));
              profile.scheduledCallbacks.push(record);
              if (profile.scheduledCallbacks.length > 2500) profile.scheduledCallbacks.shift();
            }
          };
          scheduleArgs[0] = wrapped;
          inWrapperCall = true;
          try {
            return Reflect.apply(implementation, this, scheduleArgs);
          } finally {
            inWrapperCall = false;
          }
        };
        try {
          Object.defineProperty(window, name, {
            configurable: true, enumerable: true,
            get: function () { return instrumented; },
            set: function (next) {
              if (typeof next !== 'function' || next === instrumented) return;
              profile.schedulerOverrides.push({
                kind: kind, assignedFunctionName: String(next.name || '(anonymous)'),
                registrationStack: String(new Error('OMEGA_SCHEDULER_REPLACED').stack || '').slice(0, 1800)
              });
              implementation = next;
            }
          });
        } catch (_) {
          try { window[name] = instrumented; } catch (_) {}
        }
      }
      instrumentScheduler('setTimeout', 'setTimeout');
      instrumentScheduler('setInterval', 'setInterval');
      instrumentScheduler('requestIdleCallback', 'requestIdleCallback');
      const mark = name => {
        if (profile.markers[name] == null) profile.markers[name] = performance.now();
      };
      document.addEventListener('DOMContentLoaded', () => mark('domContentLoaded'), { once: true });
      window.addEventListener('load', () => mark('load'), { once: true });
      window.addEventListener('OMEGA_READY', () => mark('omegaReady'), { once: true });
      window.addEventListener('error', event => {
        if (event && event.target && event.target !== window) {
          profile.resourceErrors.push({
            tag: event.target.tagName || null,
            url: event.target.src || event.target.href || null,
            at: performance.now()
          });
          return;
        }
        profile.runtimeErrors.push({
          message: String(event?.message || 'UNKNOWN_RUNTIME_ERROR'),
          filename: String(event?.filename || ''),
          line: Number(event?.lineno || 0),
          at: performance.now()
        });
      }, true);
      window.addEventListener('unhandledrejection', event => {
        profile.rejections.push({
          reason: String(event?.reason?.stack || event?.reason?.message || event?.reason || 'UNKNOWN_REJECTION'),
          at: performance.now()
        });
      });
      const captureMapProgress = () => {
        const overlay = document.getElementById('omega-map-load-overlay');
        if (!overlay) return;
        const row = {
          at:Number(performance.now().toFixed(2)),
          percentage:String(document.getElementById('omega-map-load-percent')?.textContent || ''),
          state:String(overlay.getAttribute('data-state') || ''),
          message:String(document.getElementById('omega-map-load-status')?.textContent || '')
        };
        const previous = profile.mapProgress[profile.mapProgress.length - 1];
        if (!previous || previous.percentage !== row.percentage ||
            previous.state !== row.state || previous.message !== row.message) {
          profile.mapProgress.push(row);
        }
      };
      const mapRootObserver = new MutationObserver(() => {
        const overlay = document.getElementById('omega-map-load-overlay');
        if (!overlay || overlay.__omegaStartupProfilerObserved) return;
        overlay.__omegaStartupProfilerObserved = true;
        const observer = new MutationObserver(captureMapProgress);
        observer.observe(overlay, {
          subtree:true, childList:true, characterData:true, attributes:true,
          attributeFilter:['style','aria-valuenow','aria-busy','data-state','class']
        });
        captureMapProgress();
      });
      if (document.documentElement) {
        mapRootObserver.observe(document.documentElement, {childList:true,subtree:true});
      }
      document.addEventListener('DOMContentLoaded', captureMapProgress, {once:true});
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            profile.longTasks.push({
              startTime: Number(entry.startTime.toFixed(2)),
              duration: Number(entry.duration.toFixed(2)),
              name: String(entry.name || ''),
              attribution: Array.from(entry.attribution || []).slice(0, 8).map(row => ({
                name: String(row.name || ''),
                containerType: String(row.containerType || ''),
                containerName: String(row.containerName || ''),
                containerId: String(row.containerId || ''),
                containerSrc: String(row.containerSrc || '')
              }))
            });
          }
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch (_) {}
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            profile.longAnimationFrames.push({
              startTime: Number(entry.startTime.toFixed(2)),
              duration: Number(entry.duration.toFixed(2)),
              blockingDuration: Number(entry.blockingDuration || 0),
              scripts: Array.from(entry.scripts || []).slice(0, 20).map(script => ({
                invoker: String(script.invoker || ''),
                invokerType: String(script.invokerType || ''),
                sourceURL: String(script.sourceURL || ''),
                sourceFunctionName: String(script.sourceFunctionName || ''),
                duration: Number(script.duration || 0),
                executionStart: Number(script.executionStart || 0),
                forcedStyleAndLayoutDuration: Number(script.forcedStyleAndLayoutDuration || 0),
                pauseDuration: Number(script.pauseDuration || 0)
              }))
            });
          }
        });
        observer.observe({ type: 'long-animation-frame', buffered: true });
      } catch (_) {}
    });

    page.on('requestfailed', request => {
      requestFailures.push({
        url: request.url(),
        method: request.method(),
        error: request.failure()?.errorText || 'REQUEST_FAILED'
      });
    });
    page.on('response', response => {
      if (response.status() >= 400) {
        badResponses.push({
          url: response.url(),
          status: response.status(),
          statusText: response.statusText()
        });
      }
    });
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 1200));
    });
    page.on('pageerror', error => pageErrors.push(String(error?.stack || error).slice(0, 3000)));
    page.on('crash', () => pageErrors.push('CHROMIUM_PAGE_CRASHED'));

    // Keep this run focused on the local browser app shell. Record any remote
    // dependency, then block it so an unrelated third-party outage cannot hide
    // the local boot result.
    await page.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(host.origin + '/') || url === host.origin) {
        await route.continue();
        return;
      }
      externalRequests.push(url);
      await route.abort('blockedbyclient');
    });

    let navigationError = null;
    try {
      // 'commit' returns as soon as HTML arrives. Waiting for load here would
      // conceal the very deferred-script stall this test is meant to measure.
      await page.goto(host.origin + '/', { waitUntil: 'commit', timeout: 30000 });
    } catch (error) {
      navigationError = String(error?.message || error);
    }

    let bootState = null;
    let bootWaitError = null;
    if (!navigationError) {
      try {
        bootState = await page.waitForFunction(() => {
          const state = String(window.__OMEGA_DIAG__?.state || '').toUpperCase();
          return state === 'RUNNING' || state === 'FAILED';
        }, null, { timeout: BOOT_TIMEOUT_MS }).then(handle => handle.evaluate(() =>
          String(window.__OMEGA_DIAG__?.state || 'UNKNOWN')));
      } catch (error) {
        bootWaitError = String(error?.message || error);
      }
    }

    let mapResult = null;
    let mapWaitError = null;
    if (bootState === 'RUNNING' && page && !page.isClosed()) {
      try {
        mapResult = await page.waitForFunction(() => {
          const game = window.Game;
          const overlay = document.getElementById('omega-map-load-overlay');
          const overlayState = String(overlay?.getAttribute('data-state') || '').toLowerCase();
          const snapshot = {
            progress: Number(game?.Map?.__omegaMapLoadingProgress || 0),
            message: String(document.getElementById('omega-map-load-status')?.textContent || ''),
            overlayState,
            featureCount: Array.isArray(game?.Map?.countryGeoJSON?.features)
              ? game.Map.countryGeoJSON.features.length : 0
          };
          if (game?.__omegaGeoJSONRenderComplete === true && game.geojsonLayer) {
            return { status:'READY', completedAt:performance.now(), ...snapshot };
          }
          if (overlayState === 'error') {
            return { status:'FAILED', completedAt:performance.now(), ...snapshot };
          }
          return false;
        }, null, { timeout: MAP_READY_TIMEOUT_MS }).then(handle => handle.jsonValue());
      } catch (error) {
        mapWaitError = String(error?.message || error);
      }
    }

    if (cdp) {
      try {
        const stopped = await cdp.send('Profiler.stop');
        const rawProfile = stopped?.profile || null;
        if (rawProfile) {
          const counts = new Map();
          for (const sample of rawProfile.samples || []) counts.set(sample, (counts.get(sample) || 0) + 1);
          const aggregates = new Map();
          for (const node of rawProfile.nodes || []) {
            const frame = node.callFrame || {};
            const samples = counts.get(node.id) || Number(node.hitCount || 0);
            if (!samples) continue;
            const key = [frame.url || '', frame.lineNumber || 0, frame.columnNumber || 0,
              frame.functionName || '(anonymous)'].join('|');
            const row = aggregates.get(key) || {
              url:String(frame.url || ''),
              functionName:String(frame.functionName || '(anonymous)'),
              lineNumber:Number(frame.lineNumber || 0),
              columnNumber:Number(frame.columnNumber || 0),
              samples:0
            };
            row.samples += samples;
            aggregates.set(key, row);
          }
          const totalSampledMs = (rawProfile.timeDeltas || []).reduce((sum, value) => sum + value, 0) / 1000;
          cpuProfile = {
            sampleIntervalUs:1000,
            sampleCount:(rawProfile.samples || []).length,
            totalSampledCpuMs:Number(totalSampledMs.toFixed(2)),
            topFunctions:[...aggregates.values()].sort((a,b)=>b.samples-a.samples).slice(0,40)
              .map(row=>({...row,cpuSamplePercent:Number((row.samples/Math.max(1,(rawProfile.samples || []).length)*100).toFixed(2))}))
          };
        }
      } catch (error) {
        cpuProfile = {error:String(error?.message || error)};
      }
      await cdp.detach().catch(()=>{});
      cdp = null;
    }

    let report = {
      generatedAt: new Date().toISOString(),
      origin: host.origin,
      browser: 'Chromium',
      navigationError,
      bootWaitError,
      bootState,
      mapResult,
      mapWaitError,
      cpuProfile,
      requestFailures,
      badResponses,
      consoleErrors: consoleErrors.slice(0, 100),
      pageErrors: pageErrors.slice(0, 100),
      externalRequests: [...new Set(externalRequests)].slice(0, 100),
      profile: null
    };

    if (page && !page.isClosed()) {
      try {
        report.profile = await page.evaluate(mapResult => {
          const profile = window.__OMEGA_STARTUP_PROFILE__ || {};
          const navigation = performance.getEntriesByType('navigation')[0];
          const resources = performance.getEntriesByType('resource').map(entry => ({
            name: entry.name,
            initiatorType: entry.initiatorType,
            startTime: Number(entry.startTime.toFixed(2)),
            duration: Number(entry.duration.toFixed(2)),
            transferSize: Number(entry.transferSize || 0),
            decodedBodySize: Number(entry.decodedBodySize || 0)
          }));
          const slowest = rows => rows.slice().sort((a, b) => b.duration - a.duration);
          const scriptResources = resources.filter(row =>
            row.initiatorType === 'script' || /\.m?js(?:[?#]|$)/i.test(row.name));
          return {
            userAgent: navigator.userAgent,
            hardwareConcurrency: navigator.hardwareConcurrency || null,
            deviceMemoryGb: navigator.deviceMemory || null,
            readyState: document.readyState,
            markers: profile.markers || {},
            map: {
              geometryReady: window.Game?.__omegaGeoJSONRenderComplete === true,
              featureCount: Array.isArray(window.Game?.Map?.countryGeoJSON?.features)
                ? window.Game.Map.countryGeoJSON.features.length : 0,
              renderErrors: (window.Game?.__omegaGeoJSONRenderErrors || []).slice(0, 25),
              renderPaused: window.Game?.__omegaGeoJSONRenderPaused === true,
              overlay: (function () {
                const el = document.getElementById('omega-map-load-overlay');
                return el ? {
                  state: el.getAttribute('data-state'),
                  ariaBusy: el.getAttribute('aria-busy'),
                  hidden: el.classList.contains('is-hidden'),
                  progress: document.getElementById('omega-map-load-percent')?.textContent || null,
                  message: document.getElementById('omega-map-load-status')?.textContent || null
                } : null;
              })(),
              dataLoader: {
                assetsLoadComplete: window.Game?.DataLoader?.__assetsLoadComplete === true,
                assetsLoadingProgress: Number(window.Game?.DataLoader?.__assetsLoadingProgress || 0),
                assetsLoadingMessage: String(window.Game?.DataLoader?.__assetsLoadingMessage || ''),
                assetsLoadResult: window.Game?.DataLoader?.__assetsLoadResult || null,
                worldLoadPending: !!window.Game?.DataLoader?.__worldLoadPromise
              }
            },
            intervals: {
              htmlToDomContentLoadedMs: profile.markers?.domContentLoaded ?? null,
              domContentLoadedToLoadMs:
                profile.markers?.load != null && profile.markers?.domContentLoaded != null
                  ? Number((profile.markers.load - profile.markers.domContentLoaded).toFixed(2)) : null,
              loadToOmegaReadyMs:
                profile.markers?.omegaReady != null && profile.markers?.load != null
                  ? Number((profile.markers.omegaReady - profile.markers.load).toFixed(2)) : null,
              htmlToOmegaReadyMs: profile.markers?.omegaReady ?? null,
              loadToMapGeometryReadyMs:
                mapResult?.completedAt != null && profile.markers?.load != null
                  ? Number((mapResult.completedAt - profile.markers.load).toFixed(2)) : null,
              htmlToMapGeometryReadyMs: mapResult?.completedAt ?? null
            },
            navigation: navigation ? {
              responseStart: Number(navigation.responseStart.toFixed(2)),
              domInteractive: Number(navigation.domInteractive.toFixed(2)),
              domContentLoadedEventEnd: Number(navigation.domContentLoadedEventEnd.toFixed(2)),
              loadEventEnd: Number(navigation.loadEventEnd.toFixed(2)),
              transferSize: Number(navigation.transferSize || 0)
            } : null,
            counts: {
              scriptResources: scriptResources.length,
              allResources: resources.length,
              longTasks: (profile.longTasks || []).length,
              longAnimationFrames: (profile.longAnimationFrames || []).length,
              scheduledCallbacks: (profile.scheduledCallbacks || []).length,
              schedulerOverrides: (profile.schedulerOverrides || []).length,
              resourceErrors: (profile.resourceErrors || []).length,
              runtimeErrors: (profile.runtimeErrors || []).length,
              unhandledRejections: (profile.rejections || []).length,
              mapProgressEvents:(profile.mapProgress || []).length
            },
            slowestScripts: slowest(scriptResources).slice(0, 25),
            slowestResources: slowest(resources).slice(0, 25),
             keyStartupResources: resources.filter(row =>
               /(?:^|\/)(?:world|countries|cities|population|economy|relations|ministers|relation_generation_engine|resources|resource_site_[^/]+)\.json(?:[?#]|$)/i.test(row.name))
               .sort((a,b)=>b.duration-a.duration).slice(0,80),
             canonicalAssetRequestCounts: resources.reduce((counts,row)=>{
               let pathname='';
               try{pathname=new URL(row.name).pathname;}catch(_){} 
               const asset=pathname.match(/\/(countries|cities|population|economy|omega_home_ministry_country_police_baseline_v1|resources|resources_2|resource_site_reserve_simulation_v1)\.json$/i)?.[1]?.toLowerCase();
               if(asset)counts[asset]=(counts[asset]||0)+1;
               return counts;
             },{}),
            longestAnimationFrames: slowest(profile.longAnimationFrames || []).slice(0, 15),
            slowScheduledCallbacks: (profile.scheduledCallbacks || [])
              .filter(row => row.durationMs >= 8)
              .sort((a,b) => b.durationMs - a.durationMs).slice(0, 60),
            schedulerOverrides: (profile.schedulerOverrides || []).slice(0, 80),
            resourceErrors: (profile.resourceErrors || []).slice(0, 100),
            runtimeErrors: (profile.runtimeErrors || []).slice(0, 100),
            unhandledRejections: (profile.rejections || []).slice(0, 100),
            mapProgressTrace:(profile.mapProgress || []).slice(0,100),
            bootTimeline: (window.__OMEGA_DIAG__?.boot?.timeline || []).slice(-100),
            bootErrors: (window.__OMEGA_DIAG__?.errors || []).slice(-100)
          };
        }, mapResult);
      } catch (error) {
        report.profileReadError = String(error?.message || error);
      }
      try {
        await mkdir(ARTIFACT_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(ARTIFACT_DIR, 'omega-browser-startup.png'),
          fullPage: false,
          timeout: 10000
        });
      } catch (error) {
        report.screenshotError = String(error?.message || error);
      }
    }

    await saveArtifact('omega-browser-startup-report.json', report);
    console.log('[OMEGA_BROWSER_STARTUP_PROFILE]' + JSON.stringify(report));

    assert.equal(navigationError, null,
      'Chromium could not commit the local app HTML: ' + String(navigationError));
    assert.equal(bootState, 'RUNNING',
      'The game did not reach OMEGA_READY within ' + BOOT_TIMEOUT_MS +
      'ms. Inspect omega-browser-startup-report.json for the last boot marker, slow assets and long tasks.');
    assert.equal(mapResult?.status, 'READY',
      'The map geometry did not finish rendering within ' + MAP_READY_TIMEOUT_MS +
      'ms after OMEGA_READY. Inspect the map loader state, render errors and long-frame attribution.');
    assert.ok((report.profile?.counts?.scriptResources || 0) > 0,
      'The browser did not load any local runtime scripts.');
     for (const asset of ['countries','cities','population','economy','omega_home_ministry_country_police_baseline_v1','resources','resource_site_reserve_simulation_v1']) {
       const count=report.profile?.canonicalAssetRequestCounts?.[asset]||0;
       assert.ok(count<=1, asset+'.json was requested '+count+' times; expected at most one browser request per session.');
     }
    assert.equal(report.profile?.bootErrors?.length || 0, 0,
      'The application recorded a boot error. Inspect the startup report.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    await new Promise(resolve => host.server.close(resolve));
  }
});
