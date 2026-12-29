import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT_DIR = process.env.OMEGA_BROWSER_TEST_ARTIFACT_DIR ||
  path.join(ROOT, '.omega-multi-day-browser-soak-artifacts');
const TARGET_DAYS = 8;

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
  await writeFile(path.join(ARTIFACT_DIR, name), JSON.stringify(value, null, 2) + '\n');
}

test('fresh Chromium session commits eight consecutive authoritative game days without freezing or crashing', {
  timeout: 360000
}, async () => {
  const host = await startStaticOrigin();
  let browser = null;
  let page = null;
  const pageErrors = [];
  const consoleErrors = [];
  const requestFailures = [];
  const report = {
    generatedAt: new Date().toISOString(),
    browser: 'Chromium',
    playerCountry: 'BGD',
    targetDays: TARGET_DAYS,
    setup: null,
    progression: null,
    pageErrors,
    consoleErrors,
    requestFailures
  };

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
    await page.addInitScript(() => {
      const telemetry = window.__OMEGA_MULTI_DAY_SOAK__ = {
        longTasks: [],
        longAnimationFrames: [],
        runtimeErrors: [],
        rejections: []
      };
      const retain = (target, value, limit = 1000) => {
        target.push(value);
        if (target.length > limit) target.splice(0, target.length - limit);
      };
      telemetry.committedTurnDiagnostics = [];
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) retain(telemetry.longTasks, {
            startTime: Number(entry.startTime) || 0,
            duration: Number(entry.duration) || 0,
            name: String(entry.name || '')
          });
        });
        observer.observe({ type: 'longtask', buffered: true });
      } catch (_) {}
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) retain(telemetry.longAnimationFrames, {
            startTime: Number(entry.startTime) || 0,
            duration: Number(entry.duration) || 0,
            blockingDuration: Number(entry.blockingDuration) || 0,
            scripts: Array.from(entry.scripts || []).slice(0, 8).map(script => ({
              sourceURL: String(script.sourceURL || ''),
              sourceFunctionName: String(script.sourceFunctionName || ''),
              duration: Number(script.duration) || 0
            }))
          });
        });
        observer.observe({ type: 'long-animation-frame', buffered: true });
      } catch (_) {}
      window.addEventListener('error', event => {
        if (event?.target && event.target !== window) return;
        retain(telemetry.runtimeErrors, {
          message: String(event?.message || 'UNKNOWN_RUNTIME_ERROR'),
          filename: String(event?.filename || ''),
          line: Number(event?.lineno || 0)
        });
      }, true);
      window.addEventListener('unhandledrejection', event => {
        retain(telemetry.rejections, {
          reason: String(event?.reason?.stack || event?.reason?.message || event?.reason || 'UNKNOWN_REJECTION')
        });
      });
    });
    page.on('pageerror', error => pageErrors.push(String(error?.stack || error).slice(0, 4000)));
    page.on('crash', () => pageErrors.push('CHROMIUM_PAGE_CRASHED'));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 2000));
    });
    page.on('requestfailed', request => requestFailures.push({
      url: request.url(),
      error: request.failure()?.errorText || 'REQUEST_FAILED'
    }));

    await page.goto(host.origin + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => {
      const g = window;
      return !!(g.Game?.state && g.Omega?.Simulation &&
        g.Omega?.WorldSimulationScheduler &&
        g.Omega?.ResourceIndustrialNetwork &&
        g.OmegaGlobalTrade && g.OmegaFinanceMinistry);
    }, null, { timeout: 240000 });

    await page.locator('#btn-quick-search').click();
    const searchInput = page.locator('#search-input');
    await searchInput.waitFor({ state: 'visible', timeout: 30000 });
    await searchInput.fill('Bangladesh');
    const countryResult = page.locator('#search-results-container .search-item')
      .filter({ hasText: 'Bangladesh' })
      .filter({ hasText: 'COUNTRY' })
      .first();
    await countryResult.waitFor({ state: 'visible', timeout: 45000 });
    await countryResult.click();
    await page.waitForFunction(() => {
      const g = window;
      const selected = String(g.OmegaMinistryViewCountry || '').trim().toUpperCase();
      const active = String(g.OmegaCabinetUI?.activeCountry || g.CountryIOS?.activeCountry || '').trim().toUpperCase();
      return selected === 'BGD' && active === 'BGD';
    }, null, { timeout: 60000 });

    const playControl = page.locator('[data-omega-action="toggle"]');
    await playControl.click();
    await page.waitForFunction(() => {
      const g = window, sim = g.Omega?.Simulation;
      const session = g.Game?.state?.simulation?.session;
      return !!(session?.sessionId &&
        String(session.playerCountryId || '').trim().toUpperCase() === 'BGD' &&
        String(session.status || '').toUpperCase() === 'RUNNING' &&
        sim?.getPlayerCountryId?.() === 'BGD' && sim?.world?.state === g.Game?.state);
    }, null, { timeout: 60000 });
    await playControl.click();
    await page.waitForFunction(() => {
      const session = window.Game?.state?.simulation?.session;
      const sim = window.Omega?.Simulation;
      return String(session?.status || '').toUpperCase() === 'PAUSED' &&
        sim?.status === 'PAUSED' && !sim?.frameInProgress;
    }, null, { timeout: 60000 });

    report.setup = await page.evaluate(() => {
      const g = window, sim = g.Omega?.Simulation;
      return {
        playerCountryId: sim?.getPlayerCountryId?.() || null,
        session: g.Game?.state?.simulation?.session || null,
        simulationStatus: sim?.status || null,
        clockTurn: Number(sim?.clock?.turn),
        worldTurn: Number(g.Game?.state?.simulation?.turn),
        stepCount: Number(sim?.stepCount),
        viewport: { width: innerWidth, height: innerHeight }
      };
    });
    assert.equal(report.setup.playerCountryId, 'BGD', JSON.stringify(report.setup));
    assert.equal(String(report.setup.session?.status || '').toUpperCase(), 'PAUSED',
      'The real UI must create a valid paused session before the multi-day run.');

    report.progression = await page.evaluate(async targetDays => {
      const g = window, sim = g.Omega?.Simulation;
      if (!sim || typeof sim.advance !== 'function') throw new Error('AUTHORITATIVE_SIMULATION_ADVANCE_UNAVAILABLE');
      const initialTurn = Number(sim.clock?.turn);
      const initialStepCount = Number(sim.stepCount);
      const initialHeapUsedBytes = Number(g.performance?.memory?.usedJSHeapSize) || null;
      const resourceEconomyProfiles = [];
      let latestResourceEconomyProfile = null;
      try {
        Object.defineProperty(g, '__OMEGA_RESOURCE_ECONOMY_LAST_TURN_PROFILE', {
          configurable: true,
          get() { return latestResourceEconomyProfile; },
          set(value) {
            if (latestResourceEconomyProfile) {
              const worldScheduler = g.Omega?.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
              const dailyScheduler = g.Omega?.DailyWorkloadScheduler || g.OmegaDailyWorkloadScheduler;
              let worldDiagnostics = null, dailyDiagnostics = null;
              try { worldDiagnostics = worldScheduler?.diagnostics?.() || null; } catch (_) {}
              try { dailyDiagnostics = dailyScheduler?.diagnostics?.() || null; } catch (_) {}
              latestResourceEconomyProfile.turnDiagnostics = {
                turn: Number(latestResourceEconomyProfile.turn) || 0,
                worldScheduler: worldDiagnostics ? {
                  lastBatch: worldDiagnostics.lastBatch || null,
                  activeTask: worldDiagnostics.activeTask || null
                } : null,
                dailyWorkloadScheduler: dailyDiagnostics?.lastPlan || null
              };
              resourceEconomyProfiles.push(latestResourceEconomyProfile);
            }
            latestResourceEconomyProfile = value;
          }
        });
        g.__OMEGA_RESOURCE_ECONOMY_PERF__ = true;
      } catch (_) {}
      const startedAt = performance.now();
      let result = null, advanceError = null;
      try {
        result = await sim.advance(targetDays, { yieldEvery: 1 });
      } catch (error) {
        advanceError = String(error?.stack || error?.message || error);
      }
      const elapsedMs = Math.max(0, performance.now() - startedAt);
      if (latestResourceEconomyProfile) {
        const worldScheduler = g.Omega?.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
        const dailyScheduler = g.Omega?.DailyWorkloadScheduler || g.OmegaDailyWorkloadScheduler;
        let worldDiagnostics = null, dailyDiagnostics = null;
        try { worldDiagnostics = worldScheduler?.diagnostics?.() || null; } catch (_) {}
        try { dailyDiagnostics = dailyScheduler?.diagnostics?.() || null; } catch (_) {}
        latestResourceEconomyProfile.turnDiagnostics = {
          turn: Number(latestResourceEconomyProfile.turn) || 0,
          worldScheduler: worldDiagnostics ? {
            lastBatch: worldDiagnostics.lastBatch || null,
            activeTask: worldDiagnostics.activeTask || null
          } : null,
          dailyWorkloadScheduler: dailyDiagnostics?.lastPlan || null
        };
        resourceEconomyProfiles.push(latestResourceEconomyProfile);
      }
      resourceEconomyProfiles.sort((a, b) => Number(a?.turn || 0) - Number(b?.turn || 0));
      const root = g.Game?.state || {};
      const session = root.simulation?.session || {};
      const diagnostics = typeof sim.diagnostics === 'function' ? sim.diagnostics() : {};
      const schedulerApi = g.Omega?.WorldSimulationScheduler || g.OmegaWorldSimulationScheduler;
      const macroApi = g.OmegaNpcNationalMacroEconomyRuntime ||
        g.Omega?.NpcNationalMacroEconomyRuntime || g.Omega?.NpcNationalMacroEconomy;
      let scheduler = null, npcMacro = null;
      try { scheduler = schedulerApi?.diagnostics?.() || null; } catch (error) {
        scheduler = { error: String(error?.message || error) };
      }
      try { npcMacro = macroApi?.diagnostics?.() || null; } catch (error) {
        npcMacro = { error: String(error?.message || error) };
      }
      const turns = (Array.isArray(diagnostics.recentTurnPerformance)
        ? diagnostics.recentTurnPerformance : []).filter(row =>
          Number(row?.turn) > initialTurn).map(row => ({
            turn: Number(row.turn),
            status: String(row.status || 'COMPLETED'),
            totalDurationMs: Number(row.totalDurationMs) || 0,
            workDurationMs: Number(row.workDurationMs) || 0,
            phases: row.phases || {},
            domains: Array.isArray(row.domains) ? row.domains : [],
            participants: Array.isArray(row.participants) ? row.participants : []
          }));
      const telemetry = g.__OMEGA_MULTI_DAY_SOAK__ || {};
      const max = (rows, key) => Math.max(0, ...(rows || []).map(row => Number(row?.[key]) || 0));
      return {
        targetDays,
        initialTurn,
        initialStepCount,
        elapsedMs: Number(elapsedMs.toFixed(2)),
        initialHeapUsedBytes,
        advanceError,
        advanceResult: result,
        finalClockTurn: Number(sim.clock?.turn),
        finalWorldTurn: Number(root.simulation?.turn),
        lastCommittedTurn: Number(session.lastCommittedTurn),
        sessionStatus: String(session.status || ''),
        simulationStatus: String(sim.status || ''),
        lastError: sim.lastError || null,
        stepCount: Number(sim.stepCount),
        frameInProgress: !!sim.frameInProgress,
        stepInProgress: !!sim.stepInProgress,
        manualAdvanceInProgress: !!sim.manualAdvanceInProgress,
        activeTurnParticipant: diagnostics.activeTurnParticipant || null,
        activeTurnFinalizer: diagnostics.activeTurnFinalizer || null,
        dayPerformance: diagnostics.dayPerformance || null,
        recentTurns: turns,
        resourceEconomyProfiles,
        scheduler: scheduler ? {
          lastTurn: scheduler.lastTurn ?? null,
          lastBatch: scheduler.lastBatch || null,
          totalEvaluationErrors: scheduler.totalEvaluationErrors ?? null,
          activeTask: scheduler.activeTask || null
        } : null,
        npcMacro: npcMacro ? {
          ready: npcMacro.ready ?? null,
          failedCountries: npcMacro.failedCountries ?? null,
          lastProgressionTurn: npcMacro.lastProgressionTurn ?? null,
          lastProgressionStatus: npcMacro.lastProgressionStatus ?? null,
          worldPassLastTurn: npcMacro.worldPassLastTurn ?? null,
          worldPassFailedCountries: npcMacro.worldPassFailedCountries ?? null
        } : null,
        telemetry: {
          longTaskCount: Array.isArray(telemetry.longTasks) ? telemetry.longTasks.length : 0,
          maxLongTaskMs: max(telemetry.longTasks, 'duration'),
          longAnimationFrameCount: Array.isArray(telemetry.longAnimationFrames)
            ? telemetry.longAnimationFrames.length : 0,
          maxLongAnimationFrameMs: max(telemetry.longAnimationFrames, 'duration'),
          maxBlockingDurationMs: max(telemetry.longAnimationFrames, 'blockingDuration'),
          runtimeErrors: telemetry.runtimeErrors || [],
          rejections: telemetry.rejections || [],
          heapUsedBytes: Number(g.performance?.memory?.usedJSHeapSize) || null,
          heapGrowthBytes: initialHeapUsedBytes === null
            ? null : Math.max(0, (Number(g.performance?.memory?.usedJSHeapSize) || initialHeapUsedBytes) - initialHeapUsedBytes),
          longTasks: [...(telemetry.longTasks || [])].sort((a,b)=>Number(b.duration||0)-Number(a.duration||0)).slice(0,30),
          longAnimationFrames: [...(telemetry.longAnimationFrames || [])].sort((a,b)=>Number(b.duration||0)-Number(a.duration||0)).slice(0,30)
        }
      };
    }, TARGET_DAYS);

    const run = report.progression;
    assert.equal(run.advanceError, null, 'The multi-day progression threw: ' + String(run.advanceError));
    assert.equal(Number(run.advanceResult?.steps), TARGET_DAYS,
      'The authoritative runtime stopped before all days completed: ' + JSON.stringify(run));
    assert.equal(Number(run.finalClockTurn), Number(run.initialTurn) + TARGET_DAYS,
      'The authoritative clock skipped or duplicated a committed day.');
    assert.equal(Number(run.finalWorldTurn), Number(run.finalClockTurn),
      'Game.state and the authoritative clock diverged.');
    assert.equal(Number(run.lastCommittedTurn), Number(run.finalClockTurn),
      'The saved session did not commit the final day.');
    assert.equal(run.simulationStatus, 'PAUSED',
      'The game must return to its prior paused state after the manual multi-day run.');
    assert.equal(run.sessionStatus, 'PAUSED',
      'The session and simulation status must remain synchronized.');
    assert.equal(run.lastError, null, 'The simulation recorded an error.');
    assert.equal(run.frameInProgress, false);
    assert.equal(run.stepInProgress, false);
    assert.equal(run.manualAdvanceInProgress, false);
    assert.equal(run.activeTurnParticipant, null, 'A participant remained stuck after the day completed.');
    assert.equal(run.activeTurnFinalizer, null, 'A finalizer remained stuck after the day completed.');
    assert.equal(run.recentTurns.length, TARGET_DAYS,
      'Expected one complete performance record per day: ' + JSON.stringify(run.recentTurns));
    assert.ok(run.recentTurns.every(row => row.status === 'COMPLETED'),
      'At least one committed day has a failed performance record.');
    assert.equal(run.dayPerformance?.completedDays >= TARGET_DAYS, true,
      'The daily performance ledger did not record every completed game day.');
    assert.equal(run.telemetry.runtimeErrors.length, 0,
      'The browser recorded an uncaught runtime error: ' + JSON.stringify(run.telemetry.runtimeErrors));
    assert.equal(run.telemetry.rejections.length, 0,
      'The browser recorded an unhandled rejection: ' + JSON.stringify(run.telemetry.rejections));
    assert.ok(run.telemetry.maxLongTaskMs <= 250,
      'A single browser Long Task exceeded the 250 ms responsiveness budget: ' + run.telemetry.maxLongTaskMs + ' ms');
    assert.ok(run.telemetry.maxBlockingDurationMs <= 250,
      'A browser frame exceeded the 250 ms blocking budget: ' + run.telemetry.maxBlockingDurationMs + ' ms');
    assert.ok(run.telemetry.heapUsedBytes === null || run.telemetry.heapUsedBytes <= 512 * 1024 * 1024,
      'JavaScript heap exceeded the 512 MiB browser safety budget: ' + run.telemetry.heapUsedBytes + ' bytes');
    assert.ok(run.dayPerformance?.maxWorkDurationMs <= 15000,
      'A single game day exceeded the 15-second authoritative cadence: ' + run.dayPerformance?.maxWorkDurationMs + ' ms');
    assert.ok(run.resourceEconomyProfiles.length >= TARGET_DAYS,
      'Expected per-day Resource Economy stage profiles: ' + run.resourceEconomyProfiles.length);
    const slowResourceStages = run.resourceEconomyProfiles.flatMap(profile =>
      (Array.isArray(profile?.phases) ? profile.phases : []).map(stage => ({
        turn: profile.turn, label: stage.label, durationMs: Number(stage.durationMs) || 0
      })).filter(stage => stage.durationMs > 250));
    assert.equal(slowResourceStages.length, 0,
      'Resource Economy stages exceeded 250 ms: ' + JSON.stringify(slowResourceStages));
    assert.equal(pageErrors.length, 0,
      'Chromium page errors or a renderer crash were recorded: ' + JSON.stringify(pageErrors));
  } finally {
    if (page && !page.isClosed()) {
      try {
        report.finalBrowserTelemetry = await page.evaluate(() => ({
          currentTurn: Number(window.Omega?.Simulation?.clock?.turn),
          simulationStatus: window.Omega?.Simulation?.status || null,
          sessionStatus: window.Game?.state?.simulation?.session?.status || null,
          pageTelemetry: window.__OMEGA_MULTI_DAY_SOAK__ || null
        }));
      } catch (error) {
        report.finalBrowserTelemetryError = String(error?.message || error);
      }
    }
    report.pageErrors = pageErrors;
    report.consoleErrors = consoleErrors.slice(0, 100);
    report.requestFailures = requestFailures.slice(0, 100);
    try { await saveArtifact('omega-multi-day-browser-soak.json', report); } catch (_) {}
    if (browser) await browser.close().catch(() => {});
    await new Promise(resolve => host.server.close(resolve));
  }
});
