import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = process.cwd();
const ARTIFACT_DIR = process.env.OMEGA_BROWSER_TEST_ARTIFACT_DIR || path.join(ROOT, '.omega-mine-market-treasury-artifacts');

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
  // Share in-flight reads and retain a bounded LRU of immutable checkout files.
  // This prevents duplicate browser requests from repeatedly reading large JSON/JS
  // assets from disk without allowing the test server cache to grow without limit.
  const MAX_STATIC_CACHE_BYTES = 64 * 1024 * 1024;
  const staticFileCache = new Map();
  let staticFileCacheBytes = 0;
  const readStaticFile = async absolute => {
    let entry = staticFileCache.get(absolute);
    if (entry) {
      staticFileCache.delete(absolute);
      staticFileCache.set(absolute, entry);
      return entry.promise;
    }
    entry = { promise: readFile(absolute), size: 0 };
    staticFileCache.set(absolute, entry);
    try {
      const bytes = await entry.promise;
      if (staticFileCache.get(absolute) !== entry) return bytes;
      if (bytes.length > MAX_STATIC_CACHE_BYTES) {
        staticFileCache.delete(absolute);
        return bytes;
      }
      entry.size = bytes.length;
      entry.promise = Promise.resolve(bytes);
      staticFileCacheBytes += entry.size;
      while (staticFileCacheBytes > MAX_STATIC_CACHE_BYTES && staticFileCache.size > 1) {
        const oldestKey = staticFileCache.keys().next().value;
        const oldest = staticFileCache.get(oldestKey);
        staticFileCache.delete(oldestKey);
        staticFileCacheBytes -= oldest?.size || 0;
      }
      return bytes;
    } catch (error) {
      if (staticFileCache.get(absolute) === entry) staticFileCache.delete(absolute);
      throw error;
    }
  };
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname);
      const requested = pathname === '/' ? '/index.html' : pathname;
      const absolute = path.resolve(ROOT, '.' + requested);
      if (absolute !== ROOT && !absolute.startsWith(ROOT + path.sep)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      const bytes = await readStaticFile(absolute);
      response.writeHead(200, {
        'content-type': contentType(absolute),
        'cache-control': 'private, max-age=3600, immutable',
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
  const address = server.address();
  return { server, origin: 'http://127.0.0.1:' + address.port };
}

async function saveArtifact(name, value) {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  await writeFile(path.join(ARTIFACT_DIR, name), JSON.stringify(value, null, 2) + '\n');
}

test('one fresh Chromium gameplay session completes mine extraction through factory production, market clearing and Treasury settlement', {
  timeout: 16 * 60 * 1000
}, async (t) => {
  const host = await startStaticOrigin();
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking']
  });
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US'
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const telemetry = { longTasks: [], longAnimationFrames: [], observers: [] };
    Object.defineProperty(window, '__omegaBrowserTurnTelemetry', {
      configurable:false, enumerable:false, value:telemetry
    });
    const retain = (target, entry, limit = 512) => {
      target.push(entry);
      if (target.length > limit) target.splice(0, target.length - limit);
    };
    for (const [type, target] of [
      ['longtask', telemetry.longTasks],
      ['long-animation-frame', telemetry.longAnimationFrames]
    ]) {
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            retain(target, {
              startTime: Number(entry.startTime) || 0,
              duration: Number(entry.duration) || 0,
              blockingDuration: Number(entry.blockingDuration) || 0,
              name: String(entry.name || ''),
              scripts: Array.isArray(entry.scripts) ? entry.scripts.slice(0, 8).map(script => ({
                sourceURL: String(script.sourceURL || ''),
                sourceFunctionName: String(script.sourceFunctionName || ''),
                invoker: String(script.invoker || ''),
                duration: Number(script.duration) || 0
              })) : []
            });
          }
        });
        observer.observe({ type, buffered:true });
        telemetry.observers.push(observer);
      } catch (_) {}
    }
  });
  const pageErrors = [];
  const consoleErrors = [];
  const stageTrace = [];
  const milestoneTrace = [];
  let setupSummaryForFailure = null;
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  page.on('crash', () => pageErrors.push('CHROMIUM_PAGE_CRASHED'));
  page.on('console', message => {
    const text = message.text();
    if (message.type() === 'error') consoleErrors.push(text);
    if (text.startsWith('[SAB34_PROGRESS] NATIONAL_DEMAND_DETAIL ')) {
      stageTrace.push(text.slice(0, 6000));
    } else if (text.startsWith('[OMEGA_MMT_E2E_STAGE]') || text.startsWith('[SAB34_PROGRESS] RESOURCE_ECONOMY_')) {
      stageTrace.push(text.slice(0, 1200));
    }
    if (/TEMPORARY_SINGLE_MINE_FACTORY_SCOPE_APPLIED|MINE_EXTRACTION_COMMITTED|PIPELINE_TURN_SNAPSHOT|FACTORY_PRODUCTION_WAIT_BEGIN|FACTORY_PRODUCTION_WAIT_END|FINAL_MARKET_REBUILD_AFTER_FINISHED_GOODS|TEMPORARY_PLAYER_COUNTRY_PIPELINE_SCOPE_RESTORED/.test(text))
      milestoneTrace.push(text.slice(0, 3500));
  });

  try {
    await page.goto(host.origin + '/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => {
      const g = window;
      return !!(g.Game?.state && g.Omega?.Simulation &&
        g.Omega?.ResourceIndustrialNetwork && g.Omega?.GlobalMarket &&
        g.OmegaGlobalTrade && g.OmegaResourceEndowmentRuntime &&
        g.OmegaCountryFactoryStartingBaselineV1 &&
        g.Omega?.IndividualResourceSiteBinding?.sites?.length);
    }, null, { timeout: 240000 });
    // A brand-new browser context has no saved player session. Select a country
    // through the map's real country search, then start/pause it through the visible
    // Play control. Never fabricate a session or seed stock/cash for the acceptance run.
    const playerBootstrap = await page.evaluate(async () => {
      const g = window;
      const finance = g.Omega?.FinanceMinistry || g.OmegaFinanceMinistry;
      const forex = g.OmegaForexMonetaryEngine;
      const bank = g.OmegaGovernmentBanking;
      const baseline = g.OmegaCountryFactoryStartingBaselineV1;
      const endowment = g.OmegaResourceEndowmentRuntime;
      const industrial = g.Omega?.ResourceIndustrialNetwork;
      const trade = g.OmegaGlobalTrade;
      if (!finance || !forex || !bank || !baseline || !endowment || !industrial || !trade)
        return { ok:false, reason:'PLAYER_BOOTSTRAP_REGISTRY_INCOMPLETE' };
      await finance.init();
      await forex.init();
      await bank.init();
      await industrial.loadCatalog();
      await endowment.initialize();
      if (typeof baseline.waitForPendingInitialization === 'function')
        await baseline.waitForPendingInitialization();

      const token = value => String(value ?? '').trim().toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const countryCode = row => String(row?.iso3 || row?.countryCode || row?.code || '').trim().toUpperCase();
      const bankBalance = country => {
        const row = bank.accountSummary(country);
        const amount = Number(row?.treasuryBalanceUsd ?? row?.availableTreasuryUsd);
        return Number.isFinite(amount) ? amount : null;
      };
      const profiles = finance.getProfiles() || [];
      const profileByCountry = new Map();
      profiles.forEach(profile => {
        const code = countryCode(profile);
        if (/^[A-Z]{3}$/.test(code)) profileByCountry.set(code, profile);
      });
      const currencyGroups = new Map();
      for (const [code] of profileByCountry) {
        const currency = trade.currencyOf(code);
        if (!currency) continue;
        if (!currencyGroups.has(currency)) currencyGroups.set(currency, []);
        currencyGroups.get(currency).push(code);
      }
      const sites = g.Omega?.IndividualResourceSiteBinding?.sites || [];
      const locations = Object.keys(g.Game?.locationsRegistry || {});
      const runtime = g.OmegaCountryRuntimeData;
      const candidates = [];
      for (const [seller, profile] of profileByCountry) {
        const factoryCounts = baseline.getCountryBaseline(seller)?.factoryCounts || {};
        if (!(Number(factoryCounts.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT || 0) > 0)) continue;
        const currency = trade.currencyOf(seller);
        const buyers = (currencyGroups.get(currency) || []).filter(code => code !== seller)
          .map(code => ({ code, treasury:bankBalance(code) }))
          .filter(row => row.treasury !== null && row.treasury > 100)
          .sort((a,b) => b.treasury-a.treasury);
        if (!buyers.length) continue;
        const mineSites = sites.filter(site => {
          if (String(site?.countryId || site?.identity?.countryIso3 || '').toUpperCase() !== seller) return false;
          return !!token(site?.real?.resourceId || site?.sourceSiteRecord?.resourceId ||
            site?.identity?.resourceTypeId || site?.sourceSiteRecord?.resourceTypeId);
        });
        if (!mineSites.length) continue;
        const matchingLocation = locations.find(key => {
          const identity = runtime?.resolveCountry?.(key);
          return String(identity?.iso3 || '').toUpperCase() === seller;
        });
        const countryName = String(profile.name || profile.officialName || matchingLocation || seller);
        const searchName = matchingLocation || countryName;
        candidates.push({ seller, profile, countryName, searchName, currency,
          mineSiteCount:mineSites.length, buyer:buyers[0].code });
      }
      candidates.sort((a,b) => b.mineSiteCount-a.mineSiteCount);
      const chosen = candidates.find(row => row.searchName) || null;
      if (!chosen) return {
        ok:false,reason:'NO_MAP_SELECTABLE_COUNTRY_WITH_MINE_FACTORY_AND_FUNDED_SAME_CURRENCY_BUYER',
        profileCount:profileByCountry.size,siteCount:sites.length,
        locationCount:locations.length
      };
      g.__omegaMineMarketTreasuryPlayerBootstrap = chosen;
      return { ok:true, seller:chosen.seller, countryName:chosen.countryName,
        searchName:chosen.searchName, buyer:chosen.buyer,
        mineSiteCount:chosen.mineSiteCount, currency:chosen.currency };
    });
    if (!playerBootstrap?.ok) throw new Error('CANONICAL_PLAYER_BOOTSTRAP_FAILED:' + JSON.stringify(playerBootstrap));

    await page.locator('#btn-quick-search').click();
    const searchInput = page.locator('#search-input');
    await searchInput.waitFor({ state:'visible', timeout:30000 });
    await searchInput.fill(playerBootstrap.searchName);
    const countryResult = page.locator('#search-results-container .search-item')
      .filter({ hasText:playerBootstrap.searchName })
      .filter({ hasText:'COUNTRY' }).first();

    await countryResult.waitFor({ state:'visible', timeout:30000 });
    await countryResult.click();
    await page.waitForFunction(seller => {
      const g = window;
      return String(g.OmegaMinistryViewCountry || '').trim().toUpperCase() === seller &&
        String(g.OmegaCabinetUI?.activeCountry || g.CountryIOS?.activeCountry || '').trim().toUpperCase() === seller;
    }, playerBootstrap.seller, { timeout:60000 });

    const playControl = page.locator('[data-omega-action="toggle"]');
    await playControl.click();
    await page.waitForFunction(seller => {
      const g = window, sim = g.Omega?.Simulation;
      const session = g.Game?.state?.simulation?.session;
      return !!(session?.sessionId &&
        String(session.playerCountryId || '').trim().toUpperCase() === seller &&
        String(session.status || '').toUpperCase() === 'RUNNING' &&
        sim?.getPlayerCountryId?.() === seller && sim?.world?.state === g.Game?.state);
    }, playerBootstrap.seller, { timeout:60000 });
    await playControl.click();
    await page.waitForFunction(seller => {
      const g = window, sim = g.Omega?.Simulation;
      const session = g.Game?.state?.simulation?.session;
      return !!(session?.sessionId &&
        String(session.playerCountryId || '').trim().toUpperCase() === seller &&
        String(session.status || '').toUpperCase() === 'PAUSED' &&
        sim?.getPlayerCountryId?.() === seller && sim?.world?.state === g.Game?.state);
    }, playerBootstrap.seller, { timeout:60000 });

    const prepared = await page.evaluate(async () => {
      const g = window;
      const fail = (stage, details) => {
        let diagnostic = '';
        if (details !== undefined) {
          try { diagnostic = ':' + JSON.stringify(details); }
          catch { diagnostic = ':DIAGNOSTICS_SERIALIZATION_FAILED'; }
        }
        const error = new Error('MINE_MARKET_TREASURY_E2E:' + stage + diagnostic);
        error.details = details;
        throw error;
      };
      const mark = (stage, details = {}) => {
        const entry = { stage, at: Date.now(), ...details };
        g.__omegaMineMarketTreasuryProgress = entry;
        console.info('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify(entry));
      };
      const waitStage = async (stage, task, timeoutMs = 120000) => {
        mark(stage + '_START');
        let timer = null;
        try {
          const work = Promise.resolve().then(() => typeof task === 'function' ? task() : task);
          const timeout = new Promise((resolve, reject) => {
            timer = g.setTimeout(() => reject(new Error(
              'MINE_MARKET_TREASURY_E2E:' + stage + '_TIMEOUT_AFTER_' + timeoutMs + 'MS'
            )), timeoutMs);
          });
          const value = await Promise.race([work, timeout]);
          mark(stage + '_COMPLETE');
          return value;
        } catch (error) {
          mark(stage + '_FAILED', { message: String(error?.message || error).slice(0, 500) });
          throw error;
        } finally {
          if (timer !== null) g.clearTimeout(timer);
        }
      };
      mark('SETUP_EVALUATE_ENTERED');
      g.__omegaMineMarketTreasuryMark = mark;
      const token = value => String(value ?? '').trim().toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const countryCode = row => String(row?.iso3 || row?.countryCode || row?.code || '').trim().toUpperCase();
      const bankBalance = country => {
        const row = g.OmegaGovernmentBanking.accountSummary(country);
        const amount = Number(row?.treasuryBalanceUsd ?? row?.availableTreasuryUsd);
        return Number.isFinite(amount) ? amount : null;
      };

      const simulation = g.Omega.Simulation;
      const finance = g.Omega.FinanceMinistry || g.OmegaFinanceMinistry;
      const forex = g.OmegaForexMonetaryEngine;
      const bank = g.OmegaGovernmentBanking;
      const baseline = g.OmegaCountryFactoryStartingBaselineV1;
      const endowment = g.OmegaResourceEndowmentRuntime;
      const industrial = g.Omega.ResourceIndustrialNetwork;
      const market = g.Omega.GlobalMarket;
      const trade = g.OmegaGlobalTrade;
      if (!finance || !forex || !bank || !baseline || !endowment || !industrial || !market || !trade)
        fail('RUNTIME_REGISTRY_INCOMPLETE');

      await waitStage('FINANCE_INIT', () => finance.init());
      await waitStage('FOREX_INIT', () => forex.init());
      await waitStage('BANK_INIT', () => bank.init());
      await waitStage('INDUSTRIAL_CATALOG_LOAD', () => industrial.loadCatalog());
      await waitStage('ENDOWMENT_INITIALIZE', () => endowment.initialize());
      if (typeof baseline.waitForPendingInitialization === 'function')
        await waitStage('BASELINE_INITIALIZATION_DRAIN', () => baseline.waitForPendingInitialization());

      const profiles = finance.getProfiles() || [];
      const sites = g.Omega.IndividualResourceSiteBinding.sites || [];
      const catalogDiag = industrial.factoryCatalogDiagnostics();
      const profileByCountry = new Map();
      for (const profile of profiles) {
        const code = countryCode(profile);
        if (/^[A-Z]{3}$/.test(code)) profileByCountry.set(code, profile);
      }

      const currencyGroups = new Map();
      for (const [code, profile] of profileByCountry) {
        const currency = trade.currencyOf(code);
        if (!currency) continue;
        if (!currencyGroups.has(currency)) currencyGroups.set(currency, []);
        currencyGroups.get(currency).push(code);
      }

      const candidateCountries = [];
      for (const [seller, profile] of profileByCountry) {
        const row = baseline.getCountryBaseline(seller);
        const factoryCounts = row?.factoryCounts || {};
        const stateFactoryCount = Number(factoryCounts.UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT || 0);
        if (!(stateFactoryCount > 0)) continue;
        const currency = trade.currencyOf(seller);
        const sameCurrencyBuyers = (currencyGroups.get(currency) || []).filter(code => code !== seller)
          .map(code => ({ code, treasury: bankBalance(code) }))
          .filter(item => item.treasury !== null && item.treasury > 100);
        if (!sameCurrencyBuyers.length) continue;
        const mineSites = sites.filter(site => {
          if (String(site?.countryId || site?.identity?.countryIso3 || '').toUpperCase() !== seller) return false;
          const rid = token(site?.real?.resourceId || site?.sourceSiteRecord?.resourceId ||
            site?.identity?.resourceTypeId || site?.sourceSiteRecord?.resourceTypeId);
          return !!rid;
        });
        if (mineSites.length) candidateCountries.push({
          seller, profile, currency, mineSites, stateFactoryCount,
          buyers: sameCurrencyBuyers.sort((a, b) => b.treasury - a.treasury)
        });
      }
      candidateCountries.sort((a, b) => b.mineSites.length - a.mineSites.length);
      mark('COUNTRY_CANDIDATES_READY', {
        profileCount: profileByCountry.size, siteCount: sites.length,
        candidateCount: candidateCountries.length,
        topCandidates: candidateCountries.slice(0, 8).map(row => ({ seller: row.seller, mineSiteCount: row.mineSites.length }))
      });
      if (!candidateCountries.length) fail('NO_COUNTRY_WITH_MINE_BASELINE_FACTORY_AND_FUNDED_SAME_CURRENCY_BUYER', {
        profileCount: profileByCountry.size, siteCount: sites.length, factoryCatalog: catalogDiag,
        currencyGroups: [...currencyGroups.entries()].map(([currency, rows]) => ({ currency, countries: rows.length }))
      });

      const existingSession = g.Game.state?.simulation?.session || null;
      const existingSessionUsable = !!(
        existingSession?.sessionId &&
        existingSession?.playerCountryId &&
        ['READY', 'RUNNING', 'PAUSED'].includes(String(existingSession.status || '').toUpperCase())
      );
      if (!existingSessionUsable) fail('CANONICAL_PLAYER_GAME_SESSION_NOT_AVAILABLE', {
        session: existingSession,
        playerCountryId: simulation.getPlayerCountryId?.() || null,
        lifecycleStatus: g.document.querySelector('[data-omega-save]')?.textContent || null
      });
      const seller = String(existingSession.playerCountryId).trim().toUpperCase();
      const canonicalPlayerCountry = String(simulation.getPlayerCountryId?.() || '').trim().toUpperCase();
      if (canonicalPlayerCountry !== seller)
        fail('CANONICAL_PLAYER_COUNTRY_IDENTITY_MISMATCH', {
          sessionCountry: seller, simulationCountry: canonicalPlayerCountry,
          sessionId: existingSession.sessionId
        });
      const chosenCountry = candidateCountries.find(row => row.seller === seller);
      if (!chosenCountry) fail('SAVED_PLAYER_COUNTRY_HAS_NO_MINE_FACTORY_AND_FUNDED_SAME_CURRENCY_BUYER', {
        seller, sessionId: existingSession.sessionId,
        eligibleCountryCodes: candidateCountries.map(row => row.seller),
        profileCount: profileByCountry.size, mineSiteCount: sites.length
      });
      const buyer = chosenCountry.buyers[0]?.code || null;
      if (!buyer) fail('SAVED_PLAYER_COUNTRY_HAS_NO_FUNDED_SAME_CURRENCY_BUYER', {
        seller, currency: chosenCountry.currency
      });
      const sessionId = String(existingSession.sessionId);
      let liveSession = existingSession;
      mark('CANONICAL_PLAYER_SESSION_SELECTED', {
        seller, buyer, sessionId, sessionStatus: existingSession.status,
        simulationCountry: canonicalPlayerCountry, source: 'GAME_LIFECYCLE'
      });
      const baselineResult = await waitStage('BASELINE_INITIALIZE_FOR_CANONICAL_SESSION', () => baseline.initializeForSession(liveSession));
      if (typeof baseline.waitForPendingInitialization === 'function')
        await waitStage('BASELINE_POST_INITIALIZATION_DRAIN', () => baseline.waitForPendingInitialization());
      const baselineMarker = g.Game.state?.simulation?.countryFactoryStartingBaselineV1 || null;
      const markerCountry = String(baselineMarker?.playerCountryId || '').trim().toUpperCase();
      const markerSessionId = String(baselineMarker?.sessionId || '').trim();
      if (markerCountry && markerCountry !== seller)
        fail('PLAYER_FACTORY_BASELINE_COUNTRY_DOES_NOT_MATCH_SAVED_PLAYER', {
          seller, baselineCountry: markerCountry, baselineSessionId: markerSessionId
        });
      if (markerSessionId && markerSessionId !== sessionId)
        fail('PLAYER_FACTORY_BASELINE_SESSION_DOES_NOT_MATCH_SAVED_PLAYER', {
          seller, sessionId, baselineSessionId: markerSessionId
        });

      const realPlayerSaveSlot = 'OMEGA-MINE-MARKET-REAL-PLAYER-' + seller;
      const playerSave = await waitStage('REAL_PLAYER_SAVE_WRITE', () => simulation.saveSlot(realPlayerSaveSlot));
      if (!playerSave?.ok) fail('REAL_PLAYER_SAVE_WRITE_FAILED', {
        realPlayerSaveSlot, playerSave, session: g.Game.state?.simulation?.session || null
      });
      const playerSaveRestore = await waitStage('REAL_PLAYER_SAVE_RESTORE', () => simulation.loadSlot(realPlayerSaveSlot));
      if (simulation.lastLoadIntegrity !== 'VERIFIED' ||
          playerSaveRestore?.authoritativeState?.worldStateLinked !== true)
        fail('REAL_PLAYER_SAVE_RESTORE_INTEGRITY_FAILED', {
          realPlayerSaveSlot, playerSave, playerSaveRestore,
          loadIntegrity: simulation.lastLoadIntegrity
        });
      liveSession = g.Game.state?.simulation?.session || null;
      if (!liveSession || String(liveSession.sessionId || '') !== sessionId ||
          String(liveSession.playerCountryId || '').trim().toUpperCase() !== seller ||
          String(simulation.getPlayerCountryId?.() || '').trim().toUpperCase() !== seller)
        fail('REAL_PLAYER_SAVE_RESTORE_CHANGED_PLAYER_IDENTITY', {
          expected: { seller, sessionId }, restoredSession: liveSession,
          simulationCountry: simulation.getPlayerCountryId?.() || null
        });
      const realPlayerSaveSummary = {
        slot: realPlayerSaveSlot, storage: playerSave.storage || null,
        saveTurn: playerSave.turn, loadIntegrity: simulation.lastLoadIntegrity,
        restoredSessionId: liveSession.sessionId, restoredPlayerCountryId: liveSession.playerCountryId
      };
      mark('REAL_PLAYER_SAVE_ROUND_TRIP_VERIFIED', realPlayerSaveSummary);
      const baselineRow = baseline.getCountryBaseline(seller);
      if (!baselineRow || baselineRow.countryId !== seller)
        fail('PLAYER_FACTORY_BASELINE_NOT_REGISTERED', { seller, baselineResult, diagnostics: baseline.diagnostics() });

      const baselineRuntimeRegistry = baseline.getCountryFactoryRegistry(seller);
      if (!baselineRuntimeRegistry || baselineRuntimeRegistry.runtimeStatus !== 'REGISTERED' ||
          baselineRuntimeRegistry.runtimeRegistered !== true) {
        fail('FRESH_PLAYER_COUNTRY_FACTORY_REGISTRY_NOT_ACTIVE', {
          seller,
          simulationSession: g.Game.state?.simulation?.session || null,
          baselineResult,
          baselineRuntimeRegistry,
          baselineDiagnostics: baseline.diagnostics(),
          baselineSource: baseline.getSourceStatus(),
          factoryRegistration: g.Game.state?.simulation?.countryFactoryStartingBaselineV1?.playerCountryFactoryRegistration || null,
          countryFactoryAssetCount: (g.Game.state?.economy?.[seller]?.productionAssets || []).length
        });
      }

      const sessionOrigin = 'CANONICAL_GAME_LIFECYCLE_SESSION';
      const autosaveFinalizerId = 'omega.game-lifecycle.autosave';
      const autosaveFinalizer = simulation.turnFinalizers?.get?.(autosaveFinalizerId);
      if (!autosaveFinalizer)
        fail('CANONICAL_LIFECYCLE_AUTOSAVE_FINALIZER_NOT_REGISTERED', {
          finalizers: simulation.finalizerDiagnostics?.() || []
        });
      mark('CANONICAL_AUTOSAVE_FINALIZER_RETAINED', { id: autosaveFinalizerId });

      const turnParticipants = simulation.participantDiagnostics?.() || [];
      const resourceEconomy = g.OmegaResourceEconomy || g.Omega?.ResourceEconomy;
      const globalTrade = g.OmegaGlobalTrade || g.Omega?.GlobalTrade;
      const privateLifecycle = g.OmegaPrivateEnterpriseLifecycleV1 || g.Omega?.PrivateEnterpriseLifecycleV1;
      const requiredResourceParticipantId = 'omega.resource-economy.player-country';
      const hasPlayerResourceParticipant = turnParticipants.some(row => row.id === requiredResourceParticipantId);
      if (!turnParticipants.length || !hasPlayerResourceParticipant ||
          typeof resourceEconomy?.runTurn !== 'function' ||
          typeof globalTrade?.processCountry !== 'function' ||
          typeof privateLifecycle?.getCountryDashboard !== 'function') {
        fail('RESOURCE_GAMEPLAY_TURN_PARTICIPANTS_NOT_READY', {
          participantCount: turnParticipants.length,
          participantIds: turnParticipants.map(row => row.id),
          requiredResourceParticipantId,
          hasPlayerResourceParticipant,
          resourceEconomyReady: typeof resourceEconomy?.runTurn === 'function',
          globalTradeReady: typeof globalTrade?.processCountry === 'function',
          privateLifecycleReady: typeof privateLifecycle?.getCountryDashboard === 'function'
        });
      }

      // The world-autonomy scheduler evaluates separate ACTIVE/MACRO countries and
      // is covered by its own world-simulation workflow. It is not part of this
      // player-country resource acceptance scenario. Keep the authoritative player
      // Resource Economy participant and all other registered gameplay participants.
      const worldSchedulerId = 'omega.world-simulation.scheduler.v1';
      const worldSchedulerEntry = simulation.turnParticipants?.get?.(worldSchedulerId) || null;
      if (worldSchedulerEntry) simulation.turnParticipants.delete(worldSchedulerId);
      g.__omegaMineMarketTreasuryExcludedWorldScheduler = worldSchedulerEntry;

      // This acceptance test advances the real ordered player-country economic turn:
      // mine extraction, industrial haul/receipts, factory processing, market/trade and
      // Treasury publication remain active. Only the separate world-autonomy scheduler,
      // global world tick, and 17-ministry pump are outside this test's scope. Save/load
      // is still tested explicitly below.
      g.__omegaMineMarketTreasuryAdvanceTurns = async turns => {
        const previousWorldEngine = simulation.worldEngine;
        const previousMinistryPump = simulation.ministryPump;
        const requestedTurns = Math.max(0, Math.floor(Number(turns) || 0));
        simulation.worldEngine = {
          setAuthoritativeState() {},
          processSimulationTick() {
            return {
              status: 'SKIPPED_TEST_SCOPE',
              authority: 'OMEGA_RESOURCE_BROWSER_E2E_SCOPE',
              countriesProcessed: 0,
              syntheticMutations: 0
            };
          }
        };
        simulation.ministryPump = null;
        const originalPhaseHandlers = new Map();
        const originalRunTurnFinalizers = simulation.runTurnFinalizers;
        const originalFinalizerHandlers = [];
        // This acceptance scenario validates the active Player Country's
        // Mine -> Warehouse -> Factory -> Market -> Treasury pipeline. The
        // global 196-NPC macro-economy finalizer is independently covered by
        // the Autonomous National Trade workflow's canonical 197-country,
        // 100-day run. Running that full world pass inside this player-only
        // fixture blocks a single turn for minutes, so defer only this
        // unrelated registered finalizer while this fixture is active.
        const worldMacroFinalizer = [...(simulation.turnFinalizers?.values?.() || [])]
          .find(entry => entry && entry.id === 'omega.world-macro-economy.v1');
        if (!worldMacroFinalizer || typeof worldMacroFinalizer.handler !== 'function') {
          throw new Error('PLAYER_RESOURCE_E2E_WORLD_MACRO_FINALIZER_NOT_REGISTERED');
        }
        const originalWorldMacroFinalizerHandler = worldMacroFinalizer.handler;
        worldMacroFinalizer.handler = async function (context) {
          mark('WORLD_MACRO_FINALIZER_DEFERRED_FOR_PLAYER_RESOURCE_E2E', {
            turn:context?.turn,
            finalizerId:worldMacroFinalizer.id,
            priority:worldMacroFinalizer.priority,
            reason:'FULL_197_COUNTRY_MACRO_PASS_VALIDATED_BY_AUTONOMOUS_NATIONAL_TRADE_WORKFLOW'
          });
          return {
            status:'DEFERRED_FOR_PLAYER_RESOURCE_E2E',
            reason:'WORLD_NPC_MACRO_VALIDATED_BY_SEPARATE_197_COUNTRY_100_DAY_WORKFLOW',
            countryCount:197
          };
        };
        for (const phaseName of ['PUBLISH','CHECKPOINT']) {
          const handler = simulation.phaseHandlers?.get?.(phaseName);
          if (typeof handler === 'function') {
            originalPhaseHandlers.set(phaseName, handler);
            simulation.phaseHandlers.set(phaseName, async function (context) {
              mark('TURN_PHASE_BEGIN', { turn:context?.turn, phase:phaseName });
              try {
                const value = await handler(context);
                mark('TURN_PHASE_COMPLETE', { turn:context?.turn, phase:phaseName });
                return value;
              } catch (error) {
                mark('TURN_PHASE_FAILED', { turn:context?.turn, phase:phaseName, error:String(error?.message||error) });
                throw error;
              }
            });
          }
        }
        simulation.runTurnFinalizers = async function (context, registeredAtTurnStart) {
          const entries = (registeredAtTurnStart || [...this.turnFinalizers.values()]).slice();
          for (const entry of entries) {
            const originalHandler = entry.handler;
            originalFinalizerHandlers.push([entry, originalHandler]);
            entry.handler = async function (finalizerContext) {
              mark('TURN_FINALIZER_BEGIN', { turn:finalizerContext?.turn, id:entry.id, priority:entry.priority });
              try {
                const value = await originalHandler.call(this, finalizerContext);
                mark('TURN_FINALIZER_COMPLETE', { turn:finalizerContext?.turn, id:entry.id });
                return value;
              } catch (error) {
                mark('TURN_FINALIZER_FAILED', { turn:finalizerContext?.turn, id:entry.id, error:String(error?.message||error) });
                throw error;
              }
            };
          }
          mark('TURN_FINALIZERS_BEGIN', { turn:context?.turn, ids:entries.map(entry=>entry.id) });
          try {
            const result = await originalRunTurnFinalizers.call(this, context, registeredAtTurnStart);
            mark('TURN_FINALIZERS_COMPLETE', { turn:context?.turn, results:result });
            return result;
          } finally {
            for (const [entry, handler] of originalFinalizerHandlers.splice(0)) entry.handler = handler;
          }
        };
        try {
          const result = await simulation.advance(requestedTurns);
          if (result?.status === 'ERROR' || result?.steps !== requestedTurns) {
            const lifecycleDiagnostics = g.Omega?.GameLifecycle?.getDiagnostics?.() || null;
            const failedSession = simulation.world?.state?.simulation?.session || null;
            const finalizerResults = (simulation.lastTurnFinalizerResults || []).slice(-12);
            const participantFailures = (simulation.lastTurnParticipantResults || [])
              .filter(row => String(row.status || '').toUpperCase() !== 'COMPLETED').slice(-12);
            throw new Error('RESOURCE_GAMEPLAY_TURN_ADVANCE_FAILED:' + JSON.stringify({
              requestedTurns,
              result: { turn: result?.turn ?? null, steps: result?.steps ?? null, status: result?.status ?? null },
              lastError: simulation.lastError || null,
              failedSession: failedSession ? {
                sessionId: failedSession.sessionId || null,
                playerCountryId: failedSession.playerCountryId || null,
                status: failedSession.status || null,
                failedFinalizer: failedSession.failedFinalizer || null,
                lastError: failedSession.lastError || null
              } : null,
              finalizerResults,
              participantFailures,
              lifecycleDiagnostics
            }).slice(0, 12000));
          }
          return result;
        } finally {
          simulation.worldEngine = previousWorldEngine;
          simulation.ministryPump = previousMinistryPump;
          for (const [phaseName, handler] of originalPhaseHandlers) simulation.phaseHandlers.set(phaseName, handler);
          simulation.runTurnFinalizers = originalRunTurnFinalizers;
          for (const [entry, handler] of originalFinalizerHandlers.splice(0)) entry.handler = handler;
          worldMacroFinalizer.handler = originalWorldMacroFinalizerHandler;
        }
      };

      const hydration = await waitStage('PLAYER_COUNTRY_ENDOWMENT_HYDRATION', () => endowment.hydrateCountry(seller));
      const routes = await waitStage('PLAYER_COUNTRY_LOGISTICS_ROUTE_LOAD', () => industrial.loadSiteLogisticsRoutes(seller));
      if (routes?.status && !['READY', 'COMPLETED', 'APPLIED', 'INITIALIZED', 'HYDRATED'].includes(String(routes.status).toUpperCase()))
        fail('MINE_LOGISTICS_ROUTE_REGISTRY_NOT_READY', { seller, routes });
      if (!(Number(catalogDiag?.processingRuleCount) > 0))
        fail('PROCESSING_RULE_CATALOG_EMPTY', catalogDiag);

      const mineCandidates = [];
      const rejectedSites = [];
      let previewAttemptCount = 0;
      for (const site of chosenCountry.mineSites) {
        mark('MINE_SITE_SCAN', {
          seller, siteIndex: chosenCountry.mineSites.indexOf(site) + 1,
          siteCount: chosenCountry.mineSites.length, siteId: site?.siteId || null,
          candidateCount: mineCandidates.length, previewAttemptCount
        });
        const resourceId = token(site?.real?.resourceId || site?.sourceSiteRecord?.resourceId ||
          site?.identity?.resourceTypeId || site?.sourceSiteRecord?.resourceTypeId);
        if (!resourceId) continue;
        const factories = industrial.candidateFactories(seller, resourceId, site.siteId);
        const compatibleFactories = [];
        for (const candidate of factories) {
          const asset = candidate.asset;
          const recipe = industrial.recipeFor(resourceId, asset);
          const inputs = Object.entries(recipe?.inputs || {});
          const allOutputs = Object.entries(recipe?.outputs || {})
            .map(([id, ratio]) => ({ id, ratio: Number(ratio) }))
            .filter(row => row.id && Number.isFinite(row.ratio) && row.ratio > 0);
          const industrialCatalog = g.OmegaResourceIndustrialCatalogData ||
            g.Omega?.ResourceIndustrialCatalogData || {};
          const catalogPresentation = (recipe?.recipeId &&
            industrialCatalog.downstreamFactoryRecipes?.[recipe.recipeId]?.presentation) ||
            industrialCatalog.processingRules?.[resourceId]?.presentation || {};
          const presentation = recipe?.presentation || catalogPresentation;
          const primaryAndCoProducts = [
            ...(Array.isArray(presentation?.primaryOutputs) ? presentation.primaryOutputs : []),
            ...(Array.isArray(presentation?.coProducts) ? presentation.coProducts : [])
          ].map(id => String(id));
          const byProducts = new Set((Array.isArray(presentation?.byProducts)
            ? presentation.byProducts : []).map(id => String(id)));
          const roleTaggedOutputs = primaryAndCoProducts.length
            ? allOutputs.filter(row => primaryAndCoProducts.includes(row.id))
            : (byProducts.size ? allOutputs.filter(row => !byProducts.has(row.id)) : allOutputs);
          const outputs = (roleTaggedOutputs.length ? roleTaggedOutputs : allOutputs)
            .sort((a, b) => b.ratio - a.ratio);
          if (inputs.length !== 1 || token(inputs[0][0]) !== resourceId || !outputs.length) continue;
          compatibleFactories.push({ asset, recipe, inputCoefficient: Number(inputs[0][1]), output: outputs[0] });
        }
        if (!compatibleFactories.length) continue;

        // Extraction approval and the mine-to-warehouse route are site/resource
        // properties. Previewing them once per candidate factory duplicated the
        // same work up to hundreds of times without changing the selected route.
        const plan = industrial.planExtraction({ countryId: seller, siteId: site.siteId, resourceId });
        if (plan?.status !== 'PLANNED' || !(Number(plan.approvedQuantity) > 0)) {
          rejectedSites.push({ siteId: site.siteId, resourceId, reason: plan?.reason || plan?.status || 'EXTRACTION_NOT_PLANNED' });
          continue;
        }
        previewAttemptCount += 1;
        const routePreview = await waitStage('SITE_TRANSPORT_PREVIEW_' + previewAttemptCount, () =>
          industrial.previewSiteTransport({
            countryId: seller, siteId: site.siteId,
            quantity: Number(plan.approvedQuantity), unit: plan.unit
          }), 60000);
        if (!['READY', 'SIMULATION_ONLY'].includes(String(routePreview?.status || '').toUpperCase())) {
          rejectedSites.push({ siteId: site.siteId, resourceId, reason: routePreview?.reason || routePreview?.status || 'ROUTE_NOT_READY' });
          continue;
        }

        for (const compatible of compatibleFactories) {
          const { asset, recipe, inputCoefficient, output } = compatible;
          mineCandidates.push({
            siteId: String(site.siteId),
            siteName: String(site.siteName || site.siteId),
            resourceId,
            factoryId: String(asset.id || asset.assetId || asset.projectId || ''),
            factoryType: String(asset.factoryType || asset.type || ''),
            factoryOwnerCompanyId: String(asset.ownerCompanyId || asset.ownerId || ''),
            recipeId: recipe.recipeId || null,
            recipeAuthority: recipe.recipeAuthority || null,
            cycleDays: Number(recipe.cycleDays) || 1,
            inputCoefficient,
            outputProductId: output.id,
            outputRatio: output.ratio,
            expectedOutput: Number(plan.approvedQuantity) * output.ratio,
            plan,
            routePreview
          });
        }
      }
      mineCandidates.sort((a, b) => b.expectedOutput - a.expectedOutput);
      mark('MINE_CANDIDATES_READY', {
        seller, candidateCount: mineCandidates.length, rejectedSiteCount: rejectedSites.length,
        previewAttemptCount, selectedSiteId: mineCandidates[0]?.siteId || null
      });
      if (!mineCandidates.length)
        fail('NO_REAL_MINE_SITE_HAS_A_LIVE_BASELINE_FACTORY_AND_EXECUTABLE_ROUTE', {
          seller, buyer, hydration, routes, rejectedSites: rejectedSites.slice(0, 40),
          siteCount: chosenCountry.mineSites.length, factoryCount: sellerFactoryAssets.length
        });

      const selected = mineCandidates[0];
      const resourceState = g.Game.state.resource?.[seller];
      if (!resourceState || !Array.isArray(resourceState.batches))
        fail('PLAYER_RESOURCE_LEDGER_NOT_READY', { seller, hydration });
      const beforeBatchIds = new Set(resourceState.batches.map(row => String(row?.batchId || '')).filter(Boolean));
      const turnBeforeExtraction = Number(g.Game.state.simulation?.turn ?? simulation.turn ?? 0);
      const endowmentOriginal = g.Omega?.ResourceEndowmentRuntime || g.OmegaResourceEndowmentRuntime;
      const interop = g.Omega?.MinistryInteroperability || g.OmegaMinistryInteroperability;
      const extractionLedgerAudit = [];
      const inspectExtractionLedger = (stage, countryId, batchId, command) => {
        const root = g.Game?.state;
        const simRoot = simulation.world?.state;
        const bucket = root?.resource?.[countryId] || null;
        const simBucket = simRoot?.resource?.[countryId] || null;
        const operation = command?.transaction?.operations?.find(row =>
          row?.path === 'resource.inventoryLots' && row?.op === 'SET') || null;
        return {
          stage, countryId, batchId,
          gameAndSimulationRootSame: root === simRoot,
          gameAndSimulationCountryBucketSame: bucket === simBucket,
          gameBucketOwnsInventoryLots: !!bucket && Object.prototype.hasOwnProperty.call(bucket, 'inventoryLots'),
          gameLotPresent: !!(batchId && bucket?.inventoryLots?.[batchId]),
          simulationLotPresent: !!(batchId && simBucket?.inventoryLots?.[batchId]),
          gameBatchPresent: !!(batchId && bucket?.batches?.some(row => String(row?.batchId || '') === batchId)),
          simulationBatchPresent: !!(batchId && simBucket?.batches?.some(row => String(row?.batchId || '') === batchId)),
          commandId: command?.commandId || null,
          commandStatus: command?.status || null,
          commandStateWriteCount: command?.stateWriteCount ?? null,
          transactionPaths: (command?.transaction?.operations || []).map(row => row.path),
          inventoryLotOperationIncludesBatch: !!operation &&
            !!operation.after && Object.prototype.hasOwnProperty.call(operation.after, batchId),
          inventoryLotOperationBatchCount: operation?.after ? Object.keys(operation.after).length : null
        };
      };
      const extractionAuditListener = event => {
        const detail = event?.detail || {};
        const countryId = String(detail.countryId || seller);
        const payload = detail.payload || detail;
        const batchId = String(payload?.batch?.batchId || payload?.batchId || '');
        if (!batchId) return;
        extractionLedgerAudit.push(inspectExtractionLedger(
          'CAPTURE_PHASE_BEFORE_EXTRACTION_EVENT_HANDLERS', countryId, batchId, null
        ));
        g.setTimeout(() => {
          extractionLedgerAudit.push(inspectExtractionLedger(
            'AFTER_EXTRACTION_EVENT_HANDLERS', countryId, batchId, null
          ));
        }, 0);
      };
      g.addEventListener('OMEGA_RESOURCE_EXTRACTION_COMPLETED', extractionAuditListener, true);
      const observedEndowment = endowmentOriginal && typeof endowmentOriginal.extractCountry === 'function'
        ? Object.assign({}, endowmentOriginal, {
            extractCountry: async function (countryId, occurrenceKeys) {
              const result = await endowmentOriginal.extractCountry(countryId, occurrenceKeys);
              const row = result?.result || result || {};
              const produced = (Array.isArray(row.records) ? row.records : [])
                .find(record => record?.producedBatch?.batchId) || null;
              const batchId = String(produced?.producedBatch?.batchId || '');
              const command = result?.commandId ? interop?.getCommand?.(result.commandId) : null;
              extractionLedgerAudit.push(inspectExtractionLedger(
                'AFTER_EXTRACTION_COMMAND_RETURN', String(countryId || seller), batchId, command
              ));
              return result;
            }
          })
        : endowmentOriginal;
      if (observedEndowment) {
        g.Omega.ResourceEndowmentRuntime = observedEndowment;
        g.OmegaResourceEndowmentRuntime = observedEndowment;
      }

      const uiBinding = g.Omega?.IndividualResourceSiteBinding;
      const uiSite = (Array.isArray(sites) ? sites : []).find(row => String(row?.siteId || '') === String(selected.siteId));
      if (!uiBinding || typeof uiBinding.refresh !== 'function' || !uiSite)
        fail('REAL_MAP_SITE_UI_BINDING_OR_SELECTED_SITE_MISSING', { siteId: selected.siteId });
      const coordinates = uiSite.coordinates || uiSite.location?.coordinates || {};
      const latitude = Number(coordinates.lat ?? coordinates.latitude);
      const longitude = Number(coordinates.lng ?? coordinates.lon ?? coordinates.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
        fail('REAL_MAP_SITE_COORDINATES_MISSING', { siteId: selected.siteId, coordinates });
      const mapApi = g.Game?.Map;
      const map = mapApi?.map || g.map;
      if (!mapApi || !map || typeof map.setView !== 'function')
        fail('REAL_MAP_UI_NOT_READY_FOR_SITE_ACTION', { mapApi: !!mapApi, map: !!map });
      if (typeof mapApi.setUiActive === 'function') mapApi.setUiActive(true);
      mapApi.__omegaMapUiActive = true;
      mapApi.resourceState = mapApi.resourceState || {};
      mapApi.resourceState.enabled = true;
      mapApi.resourceState.scope = 'NATION';
      mapApi.resourceState.selectedResources = new Set(['all']);
      const mapPreparationPlayerCountry = String(simulation.getPlayerCountryId?.() || '').trim().toUpperCase();
      if (mapPreparationPlayerCountry !== seller)
        fail('PLAYER_COUNTRY_CHANGED_DURING_MAP_PREPARATION', { seller, mapPreparationPlayerCountry, sessionId });
      map.invalidateSize?.({ pan: false });
      map.setView([latitude, longitude], Math.max(8, Number(map.getZoom?.() || 4)), { animate: false });
      g.__omegaMineMarketTreasurySiteSelectionEvents = [];
      const siteSelectionListener = event => g.__omegaMineMarketTreasurySiteSelectionEvents.push(event?.detail || {});
      g.addEventListener('OMEGA_RESOURCE_SITE_SELECTED', siteSelectionListener);
      g.__omegaMineMarketTreasuryUiContext = {
        seller, buyer, sessionId, currency: chosenCountry.currency,
        sessionStatus: liveSession?.status || null, sessionOrigin, realPlayerSave: realPlayerSaveSummary,
        turnParticipants: turnParticipants.map(row => Object.assign({}, row)),
        requiredResourceParticipantId, hasPlayerResourceParticipant,
        worldSchedulerId: worldSchedulerEntry ? worldSchedulerId : null,
        turnBeforeExtraction,
        baselineResult: { status: baselineResult?.status || null, activeAssetCount: baselineRuntimeRegistry?.liveProductionAssetsCreated || 0 },
        baselineRuntimeRegistry, hydrationStatus: hydration?.status || null,
        routeRegistryStatus: routes?.status || null, selected,
        beforeBatchIds: [...beforeBatchIds],
        extractionLedgerAudit, extractionAuditListener, endowmentOriginal,
        siteSelectionListener
      };
      await new Promise(resolve => g.requestAnimationFrame(() => g.requestAnimationFrame(resolve)));
      uiBinding.refresh();
      await new Promise(resolve => g.requestAnimationFrame(() => g.requestAnimationFrame(resolve)));
      mark('REAL_MAP_SITE_UI_PREPARED', { seller, siteId: selected.siteId, factoryId: selected.factoryId });
      return {
        seller, buyer, siteId: selected.siteId, siteName: selected.siteName,
        resourceId: selected.resourceId, factoryId: selected.factoryId,
        latitude, longitude, sessionId
      };
    });
    await page.waitForFunction(siteId => {
      return Array.from(document.querySelectorAll('.omega-individual-site-marker')).some(element =>
        element.querySelector('[data-omega-site-id]')?.getAttribute('data-omega-site-id') === siteId);
    }, prepared.siteId, { timeout: 120000 });
    const siteMarker = page.locator('.omega-individual-site-marker').filter({
      has: page.locator('[data-omega-site-id=' + JSON.stringify(prepared.siteId) + ']')
    }).first();
    await siteMarker.click({ timeout: 60000 });
    await page.waitForFunction(siteId => {
      const selector = document.getElementById('omega-individual-select');
      const events = window.__omegaMineMarketTreasurySiteSelectionEvents || [];
      return selector?.value === siteId && events.some(event => String(event.siteId || '') === siteId);
    }, prepared.siteId, { timeout: 45000 });
    await page.waitForFunction(({ factoryId, siteId }) => {
      const selector = document.getElementById('omega-individual-factory-select');
      return !!selector && !selector.disabled && selector.getAttribute('data-site-id') === siteId &&
        Array.from(selector.options || []).some(option => String(option.value) === factoryId);
    }, { factoryId: prepared.factoryId, siteId: prepared.siteId }, { timeout: 60000 });
    await page.locator('#omega-individual-factory-select').selectOption(prepared.factoryId);
    const uiFactorySelection = await page.locator('#omega-individual-factory-select').inputValue();
    assert.equal(uiFactorySelection, prepared.factoryId, 'the real map panel must retain the user-selected factory');
    await page.locator('#omega-individual-execute').click({ timeout: 60000 });
    await page.waitForFunction(siteId => {
      const run = window.__OMEGA_LAST_INDIVIDUAL_SITE_EXTRACTION__;
      return String(run?.siteId || '') === siteId && (!!run.result || run.status === 'FAILED');
    }, prepared.siteId, { timeout: 180000 });
    const setup = await page.evaluate(() => {
      const g = window, ctx = g.__omegaMineMarketTreasuryUiContext;
      if (!ctx) throw new Error('REAL_UI_EXTRACTION_CONTEXT_MISSING');
      const seller = ctx.seller, buyer = ctx.buyer, selected = ctx.selected;
      const currency = ctx.currency, sessionId = ctx.sessionId;
      const sessionStatus = ctx.sessionStatus, sessionOrigin = ctx.sessionOrigin;
      const realPlayerSave = ctx.realPlayerSave;
      const turnParticipants = ctx.turnParticipants;
      const requiredResourceParticipantId = ctx.requiredResourceParticipantId;
      const hasPlayerResourceParticipant = ctx.hasPlayerResourceParticipant;
      const worldSchedulerId = ctx.worldSchedulerId;
      const turnBeforeExtraction = ctx.turnBeforeExtraction;
      const baselineResult = ctx.baselineResult, baselineRuntimeRegistry = ctx.baselineRuntimeRegistry;
      const hydration = { status: ctx.hydrationStatus }, routes = { status: ctx.routeRegistryStatus };
      const chosenCountry = { currency }, beforeBatchIds = new Set(ctx.beforeBatchIds);
      const extractionLedgerAudit = ctx.extractionLedgerAudit;
      const resourceState = g.Game.state.resource?.[seller];
      const token = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const fail = (stage, details) => { throw new Error('MINE_MARKET_TREASURY_E2E:' + stage + ':' + JSON.stringify(details || {})); };
      const mark = g.__omegaMineMarketTreasuryMark;
      const pipelineRun = g.__OMEGA_LAST_INDIVIDUAL_SITE_EXTRACTION__;
      const pipelineStart = pipelineRun?.result || null;
      if (!pipelineStart || String(pipelineRun?.siteId || '') !== String(selected.siteId))
        fail('REAL_UI_MINE_ACTION_DID_NOT_RETURN_A_PIPELINE_RESULT', {
          pipelineRun, statusText: g.document.getElementById('omega-individual-status')?.textContent || ''
        });
      if (ctx.endowmentOriginal) {
        g.Omega.ResourceEndowmentRuntime = ctx.endowmentOriginal;
        g.OmegaResourceEndowmentRuntime = ctx.endowmentOriginal;
      }
      g.removeEventListener('OMEGA_RESOURCE_EXTRACTION_COMPLETED', ctx.extractionAuditListener, true);
      g.removeEventListener('OMEGA_RESOURCE_SITE_SELECTED', ctx.siteSelectionListener);
      g.__omegaMineMarketTreasuryExtractionLedgerAudit = extractionLedgerAudit;
      const afterExtraction = resourceState.batches.filter(row => {
        const id = String(row?.batchId || '');
        return id && !beforeBatchIds.has(id) && token(row?.resourceId || row?.materialIdentity) === selected.resourceId;
      });
      const network = resourceState.industrialNetwork || {};
      const flowRows = Array.isArray(network.siteFlowLedger) ? network.siteFlowLedger : [];
      const flow = flowRows.filter(row =>
        String(row?.siteId || row?.siteReferenceKey || '') === selected.siteId &&
        token(row?.resourceId) === selected.resourceId &&
        (Number(row?.createdTurn) >= turnBeforeExtraction || afterExtraction.some(batch => String(batch.batchId) === String(row.batchId))))
        .sort((a, b) => Number(b?.createdTurn || b?.lastUpdatedTurn || 0) - Number(a?.createdTurn || a?.lastUpdatedTurn || 0))[0];
      const originBatchId = String(
        pipelineStart?.batchId || pipelineStart?.extraction?.batchId ||
        pipelineStart?.batch?.batchId || pipelineStart?.mineBatch?.batchId ||
        flow?.batchId || afterExtraction[0]?.batchId || ''
      );
      const rawBatch = resourceState.batches.find(row => String(row?.batchId || '') === originBatchId);
      const originLot = resourceState.inventoryLots?.[originBatchId] || null;
      const rawBatchQuantity = Number(rawBatch?.remainingQuantity ?? rawBatch?.quantity);
      const originLotQuantity = Number(originLot?.remainingQuantity ?? originLot?.quantity);
      if (['BLOCKED', 'FAILED', 'WAITING_DEPENDENCIES'].includes(String(pipelineStart?.status || '').toUpperCase()))
        fail('MINE_TO_FACTORY_PIPELINE_REJECTED', { pipelineStart, selected: { ...selected, routePreview: undefined } });
      if (!originBatchId || !rawBatch || !(Number(rawBatch.remainingQuantity ?? rawBatch.quantity) > 0))
        fail('MINE_EXTRACTION_DID_NOT_CREATE_A_NEW_PHYSICAL_BATCH', {
          seller, selected: { ...selected, routePreview: undefined }, pipelineStart, afterExtraction, flow
        });
      if (!originLot || token(originLot.resourceId || originLot.materialIdentity) !== selected.resourceId ||
          !Number.isFinite(originLotQuantity) || originLotQuantity + 1e-6 < rawBatchQuantity)
        fail('MINE_EXTRACTION_BATCH_LOT_RECONCILIATION_FAILED', {
          seller, originBatchId, batch: { quantity: rawBatch.quantity, remainingQuantity: rawBatch.remainingQuantity,
            resourceId: rawBatch.resourceId, countryId: rawBatch.countryId },
          lot: originLot ? { quantity: originLot.quantity, remainingQuantity: originLot.remainingQuantity,
            resourceId: originLot.resourceId, countryId: originLot.countryId, recovery: originLot.lotRecovery || null } : null,
          extractionLedgerAudit
        });

      mark('MINE_EXTRACTION_COMMITTED', {
        seller, buyer, siteId: selected.siteId, resourceId: selected.resourceId,
        originBatchId, pipelineStatus: pipelineStart?.status || null
      });
      mark('EXTRACTION_INVENTORY_LOT_COMMIT_AUDIT', {
        batchId: originBatchId,
        audit: extractionLedgerAudit
      });
      return {
        seller, buyer, currency: chosenCountry.currency,
        sessionStatus,
        sessionOrigin,
        realPlayerSave,
        registeredTurnParticipantIds: turnParticipants.map(row => row.id),
        requiredResourceParticipantId,
        playerResourceParticipantRetained: hasPlayerResourceParticipant,
        excludedWorldSchedulerId: worldSchedulerId,
        turnBeforeExtraction,
        baselineResult: { status: baselineResult?.status || null, activeAssetCount: baselineRuntimeRegistry?.liveProductionAssetsCreated || 0 },
        hydrationStatus: hydration?.status || null,
        routeRegistryStatus: routes?.status || null,
        selected: {
          siteId: selected.siteId, siteName: selected.siteName, resourceId: selected.resourceId,
          factoryId: selected.factoryId, factoryType: selected.factoryType,
          factoryOwnerCompanyId: selected.factoryOwnerCompanyId, recipeId: selected.recipeId,
          recipeAuthority: selected.recipeAuthority, cycleDays: selected.cycleDays,
          outputProductId: selected.outputProductId, outputRatio: selected.outputRatio,
          expectedOutput: selected.expectedOutput, plan: selected.plan,
          routePreview: {
            status: selected.routePreview.status, routeId: selected.routePreview.routeId || null,
            legs: (selected.routePreview.legs || []).map(leg => ({
              mode: leg.mode || leg.transportMode, distanceKm: leg.distanceKm,
              fleetCount: leg.fleetCount, capacityPerDay: leg.capacityPerDay
            }))
          }
        },
        pipelineStartStatus: pipelineStart?.status || null,
        originBatchId,
        originQuantity: Number(rawBatch.remainingQuantity ?? rawBatch.quantity),
        originLotRecovered: originLot?.lotRecovery?.reason === 'MINE_LOGISTICS_SOURCE_LOT_RECONCILIATION',
        originLotQuantity,
        originUnit: rawBatch.unit || selected.plan.unit || null,
        initialFlowStageCount: Array.isArray(flow?.stages) ? flow.stages.length : 0
      };
    });
    setupSummaryForFailure = {
      seller: setup.seller, buyer: setup.buyer, sessionId: setup.sessionId,
      selected: setup.selected, originBatchId: setup.originBatchId,
      legacyTurnListeners: await page.evaluate(() =>
        (window.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__ || []).map(row => ({
          id: row.id, listenerName: row.listenerName,
          registrationScript: row.registrationScript || null,
          registrationStack: String(row.registrationStack || '').slice(0, 1800)
        }))
      ).catch(() => [])
    };

    const production = await page.evaluate(async (setup) => {
      const g = window;
      const mark = (stage, details = {}) => {
        const entry = { stage, at: Date.now(), ...details };
        g.__omegaMineMarketTreasuryProgress = entry;
        console.info('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify(entry));
      };
      const fail = (stage, details) => {
        let diagnostic = '';
        if (details !== undefined) {
          try { diagnostic = ':' + JSON.stringify(details); }
          catch { diagnostic = ':DIAGNOSTICS_SERIALIZATION_FAILED'; }
        }
        throw new Error('MINE_MARKET_TREASURY_E2E:' + stage + diagnostic);
      };
      const waitStage = async (stage, task, timeoutMs = 120000) => {
        mark(stage + '_START');
        let timer = null;
        try {
          const work = Promise.resolve().then(() => typeof task === 'function' ? task() : task);
          const timeout = new Promise((resolve, reject) => {
            timer = g.setTimeout(() => reject(new Error(
              'MINE_MARKET_TREASURY_E2E:' + stage + '_TIMEOUT_AFTER_' + timeoutMs + 'MS'
            )), timeoutMs);
          });
          const value = await Promise.race([work, timeout]);
          mark(stage + '_COMPLETE');
          return value;
        } catch (error) {
          mark(stage + '_FAILED', { message: String(error?.message || error).slice(0, 500) });
          throw error;
        } finally {
          if (timer !== null) g.clearTimeout(timer);
        }
      };
      const seller = setup.seller;
      const originBatchId = setup.originBatchId;
      const resource = g.Game.state.resource[seller];
      const simulation = g.Omega.Simulation;
      // Phase timers expose the slow player-country subsystem without changing
      // production logic or removing the Resource Economy turn runner.
      g.__OMEGA_RESOURCE_ECONOMY_PERF__ = true;
      g.__OMEGA_RESOURCE_ECON_PERF__ = true;
      const finishedStages = new Set(['PROCESSED', 'INTERMEDIATE', 'FINISHED', 'REFINED', 'OUTPUT']);
      const completeStatuses = new Set(['COMPLETED', 'FINISHED', 'PROCESSED', 'AVAILABLE', 'DELIVERED', 'RECEIVED', 'ARRIVED']);
      const originalGlobalMarket = g.Omega.GlobalMarket;
      const originalGlobalMarketAlias = g.OmegaGlobalMarket;
      let deferredMarketRebuildCount = 0;
      // Market index rebuild is a global 197-country projection and was taking
      // ~17 seconds on every no-change turn. It is not required to move a physical
      // shipment or factory cycle. Defer it while the real player-country resource
      // pipeline advances, then rebuild once after finished goods exist.
      const scopedGlobalMarket = Object.create(originalGlobalMarket);
      // The production market API is frozen; assignment to an inherited
      // non-writable method would silently leave the real 197-country rebuild in
      // place. Define an own test-only method explicitly.
      Object.defineProperty(scopedGlobalMarket, 'rebuildCountry', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: countryId => {
          deferredMarketRebuildCount += 1;
          return {
            status: 'DEFERRED_FOR_TEST_PIPELINE',
            countryId: String(countryId || seller),
            reason: 'NO_FINISHED_BATCH_REQUIRES_MARKET_REINDEX_YET'
          };
        }
      });
      g.Omega.GlobalMarket = scopedGlobalMarket;
      g.OmegaGlobalMarket = scopedGlobalMarket;
      if (g.OmegaGlobalMarket !== scopedGlobalMarket ||
          g.OmegaGlobalMarket.rebuildCountry !== scopedGlobalMarket.rebuildCountry) {
        throw new Error('TEST_ONLY_MARKET_REBUILD_DEFER_HOOK_NOT_INSTALLED');
      }
      g.__omegaMineMarketTreasuryDeferredMarketRebuilds = () => deferredMarketRebuildCount;
      const batchMap = () => new Map((resource.batches || []).map(row => [String(row?.batchId || ''), row]));
      const hasOrigin = (batch, target, map, seen = new Set()) => {
        const id = String(batch?.batchId || '');
        if (!id || seen.has(id)) return false;
        if (id === target) return true;
        seen.add(id);
        for (const parent of Array.isArray(batch?.sourceBatchIds) ? batch.sourceBatchIds : []) {
          if (String(parent) === target) return true;
          if (hasOrigin(map.get(String(parent)), target, map, seen)) return true;
        }
        return false;
      };
      const currentFlow = () => (resource.industrialNetwork?.siteFlowLedger || [])
        .filter(row => String(row?.batchId || '') === originBatchId).slice(-1)[0] || null;

      // Temporary acceptance-test scope: keep this real player session, real mine,
      // real commissioned factory and their actual batch lineage. Other USA mine,
      // factory and logistics rows are restored before save/load verification.
      const scopedSiteId = String(setup.selected.siteId);
      const scopedFactoryId = String(setup.selected.factoryId);
      const scopedResourceId = String(setup.selected.resourceId).toLowerCase();
      const network = resource.industrialNetwork || (resource.industrialNetwork = {});
      const economy = g.Game.state.economy?.[seller] || (g.Game.state.economy[seller] = {});
      const controllerEntry = Object.entries(resource.mineSiteControllers || {}).find(([key, row]) =>
        String(row?.siteReferenceKey || row?.siteId || key) === scopedSiteId) || null;
      const selectedOccurrenceKeys = new Set(
        Array.isArray(controllerEntry?.[1]?.linkedOccurrenceKeys) ? controllerEntry[1].linkedOccurrenceKeys.map(String) : []
      );
      for (const [key, row] of Object.entries(resource.mineStates || {})) {
        if (String(row?.siteReferenceKey || row?.siteId || row?.sourceSiteId || '') === scopedSiteId)
          selectedOccurrenceKeys.add(String(key));
      }
      const lineageBatchIds = new Set([originBatchId]);
      const scopedCollections = [];
      const addArrayScope = (owner, key, predicate) => {
        if (!owner || !Array.isArray(owner[key])) return;
        const original = owner[key];
        owner[key] = original.filter(predicate);
        scopedCollections.push({ owner, key, original, predicate, kind: 'array' });
      };
      const addMapScope = (owner, key, predicate) => {
        if (!owner || !owner[key] || typeof owner[key] !== 'object' || Array.isArray(owner[key])) return;
        const original = owner[key];
        owner[key] = Object.fromEntries(Object.entries(original).filter(([mapKey,row]) => predicate(mapKey,row)));
        scopedCollections.push({ owner, key, original, predicate, kind: 'map' });
      };
      const batchRelated = row => {
        const id = String(row?.batchId || row?.sourceBatchId || '');
        if (id && lineageBatchIds.has(id)) return true;
        const parents = [
          ...(Array.isArray(row?.sourceBatchIds) ? row.sourceBatchIds : []),
          ...(Array.isArray(row?.batchAllocations) ? row.batchAllocations.flatMap(x => [x?.batchId, x?.originatingBatchId]) : [])
        ].filter(Boolean).map(String);
        if (parents.some(parent => lineageBatchIds.has(parent))) {
          if (id) lineageBatchIds.add(id);
          return true;
        }
        return false;
      };
      const siteRelated = row =>
        String(row?.siteId || row?.siteReferenceKey || row?.sourceSiteId || '') === scopedSiteId ||
        selectedOccurrenceKeys.has(String(row?.occurrenceKey || row?.mineId || ''));
      const factoryRelated = row =>
        String(row?.factoryId || row?.assetId || row?.id || row?.projectId || '') === scopedFactoryId ||
        String(row?.destinationFactoryId || '') === scopedFactoryId;
      const originalBatches = Array.isArray(resource.batches) ? resource.batches : [];
      const unrelatedSiteBatchRows = originalBatches.filter(row => siteRelated(row) && !batchRelated(row));
      const excludedSiteBatchSummary = Object.values(unrelatedSiteBatchRows.reduce((groups, row) => {
        const resourceId = String(row?.resourceId || row?.materialIdentity || 'UNKNOWN');
        const stage = String(row?.stage || 'RAW').toUpperCase();
        const key = resourceId + '|' + stage;
        if (!groups[key]) groups[key] = { resourceId, stage, count: 0, remainingQuantity: 0 };
        groups[key].count += 1;
        groups[key].remainingQuantity += Math.max(0, Number(row?.remainingQuantity ?? row?.quantity) || 0);
        return groups[key];
      }, {})).sort((a, b) => b.remainingQuantity - a.remainingQuantity).slice(0, 12);
      let lineageChanged = true;
      while (lineageChanged) {
        lineageChanged = false;
        for (const row of originalBatches) {
          const id = String(row?.batchId || '');
          if (id && !lineageBatchIds.has(id) &&
              (Array.isArray(row?.sourceBatchIds) ? row.sourceBatchIds : []).some(parent => lineageBatchIds.has(String(parent)))) {
            lineageBatchIds.add(id);
            lineageChanged = true;
          }
        }
      }
      addArrayScope(economy, 'productionAssets', factoryRelated);
      addArrayScope(resource, 'mineSiteReferences', siteRelated);
      addMapScope(resource, 'mineSiteControllers', (key, row) =>
        String(row?.siteReferenceKey || row?.siteId || key) === scopedSiteId);
      addMapScope(resource, 'mineStates', key => selectedOccurrenceKeys.has(String(key)));
      addMapScope(resource, 'mineOutputs', key => selectedOccurrenceKeys.has(String(key)));
      addMapScope(resource, 'minePaths', key => String(key) === scopedSiteId || selectedOccurrenceKeys.has(String(key)));
      addArrayScope(resource, 'mines', siteRelated);
      addArrayScope(resource, 'mineAssets', siteRelated);
      addArrayScope(resource, 'mineProductionLedger', siteRelated);
      addArrayScope(resource, 'batches', row => batchRelated(row));
      addMapScope(resource, 'inventoryLots', (key, row) =>
        String(key) === originBatchId || batchRelated(row) || siteRelated(row) ||
        String(row?.resourceId || row?.materialIdentity || '').toLowerCase() === scopedResourceId);
      for (const warehouseName of ['warehouse', 'rawWarehouse']) {
        const warehouse = resource[warehouseName];
        if (!warehouse || typeof warehouse !== 'object') continue;
        addArrayScope(warehouse, 'receipts', row => batchRelated(row) || siteRelated(row));
        addArrayScope(warehouse, 'shipments', row => batchRelated(row) || siteRelated(row));
        addArrayScope(warehouse, 'lots', row => batchRelated(row) ||
          String(row?.resourceId || '').toLowerCase() === scopedResourceId);
      }
      addArrayScope(resource, 'warehouseReceiptLedger', row => batchRelated(row) || siteRelated(row));
      addArrayScope(network, 'shipments', row => batchRelated(row) || siteRelated(row) || factoryRelated(row));
      addArrayScope(network, 'deliveries', row => batchRelated(row) || siteRelated(row) || factoryRelated(row));
      addArrayScope(network, 'extractions', row => siteRelated(row) || batchRelated(row));
      addArrayScope(network, 'siteFlowLedger', row => siteRelated(row) || batchRelated(row));
      addArrayScope(network, 'projects', row => siteRelated(row) || factoryRelated(row));
      addArrayScope(network, 'factoryInputRequests', factoryRelated);
      addArrayScope(network, 'factoryInputTransfers', row => factoryRelated(row) || batchRelated(row));
      addArrayScope(network, 'factoryProductionCycleHistory', factoryRelated);
      addMapScope(network, 'siteLogisticsBySiteId', key => String(key) === scopedSiteId);
      addMapScope(network, 'transportFleetBySiteId', key =>
        String(key) === scopedSiteId || String(key) === 'WH-' + seller + '-RAW' ||
        String(key) === 'WH-' + seller + '-PROCESSED');
      addMapScope(network, 'factoryProductionCycles', key => String(key) === scopedFactoryId);
      addMapScope(network, 'factoryRuntime', key => String(key) === scopedFactoryId);
      addMapScope(network, 'reservations', (key, row) =>
        String(key).includes(originBatchId) || String(key).includes(scopedFactoryId) ||
        batchRelated(row) || siteRelated(row) || factoryRelated(row));
      const sellerTrade = g.Game.state.trade?.[seller];
      if (sellerTrade?.offerBook && !Array.isArray(sellerTrade.offerBook) && typeof sellerTrade.offerBook === 'object') {
        addMapScope(sellerTrade, 'offerBook', key =>
          String(key).toLowerCase() === String(setup.selected.outputProductId).toLowerCase());
      } else {
        addArrayScope(sellerTrade, 'offerBook', row =>
          String(row?.resourceId || '').toLowerCase() === String(setup.selected.outputProductId).toLowerCase());
      }
      const scopeCounts = {
        selectedSiteId: scopedSiteId, selectedFactoryId: scopedFactoryId,
        selectedOccurrenceCount: selectedOccurrenceKeys.size,
        selectedBatchLineageIds: [...lineageBatchIds],
        excludedUnrelatedSiteBatchCount: unrelatedSiteBatchRows.length,
        excludedUnrelatedSiteBatchSummary: excludedSiteBatchSummary,
        retainedFactoryCount: economy.productionAssets?.length || 0,
        retainedMineStateCount: Object.keys(resource.mineStates || {}).length,
        retainedOriginBatchPresent: (resource.batches || []).some(row => String(row?.batchId || '') === originBatchId),
        retainedOriginLotPresent: !!resource.inventoryLots?.[originBatchId],
        retainedShipmentCount: network.shipments?.length || 0,
        retainedSiteFlowCount: network.siteFlowLedger?.length || 0,
        scopedCollectionCount: scopedCollections.length
      };
      g.__omegaMineMarketTreasuryRestoreScope = () => {
        for (const entry of scopedCollections.reverse()) {
          const current = entry.owner[entry.key];
          if (entry.kind === 'array') {
            const scopedRows = Array.isArray(current) ? current : [];
            entry.owner[entry.key] = entry.original.filter(row => !entry.predicate(row)).concat(scopedRows);
          } else {
            const scopedRows = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
            entry.owner[entry.key] = Object.assign(
              Object.fromEntries(Object.entries(entry.original).filter(([key, row]) => !entry.predicate(key, row))),
              scopedRows
            );
          }
        }
        scopedCollections.length = 0;
        mark('TEMPORARY_PLAYER_COUNTRY_PIPELINE_SCOPE_RESTORED', {
          selectedSiteId: scopedSiteId, selectedFactoryId: scopedFactoryId
        });
        g.__omegaMineMarketTreasuryRestoreScope = null;
      };
      if (!scopeCounts.retainedOriginLotPresent)
        fail('TEMPORARY_PIPELINE_SCOPE_DROPPED_ORIGIN_INVENTORY_LOT', scopeCounts);
      g.__omegaMineMarketTreasuryScopeDetails = scopeCounts;
      mark('TEMPORARY_SINGLE_MINE_FACTORY_SCOPE_APPLIED', {
        ...scopeCounts,
        marketRebuildOverrideInstalled:
          g.OmegaGlobalMarket === scopedGlobalMarket &&
          g.OmegaGlobalMarket.rebuildCountry === scopedGlobalMarket.rebuildCountry
      });
      const snapshots = [];
      let finished = null;
      const participantHandlers = new Map();
      const legacyListenerRows = Array.isArray(g.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__)
        ? g.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__ : [];
      const globalMarketListenerIds = new Set(legacyListenerRows
        .filter(row => /omega_global_market_system\.js/i.test(String(row.registrationScript || '')))
        .map(row => String(row.id || '')).filter(Boolean));
      const globalMarketParticipantIds = new Set();
      let deferredGlobalMarketTurnCount = 0;
      g.__omegaMineMarketTreasuryParticipantTrace = [];
      for (const entry of simulation.turnParticipants?.values?.() || []) {
        if (!entry || typeof entry.handler !== 'function') continue;
        const original = entry.handler;
        participantHandlers.set(entry, original);
        if (globalMarketListenerIds.has(String(entry.id || ''))) {
          globalMarketParticipantIds.add(String(entry.id));
          entry.handler = async function () {
            deferredGlobalMarketTurnCount++;
            return { status: 'DEFERRED_BY_MINE_FACTORY_E2E',
              reason: 'GLOBAL_MARKET_REBUILT_AFTER_FINISHED_GOODS',
              turn: Number(g.Game.state.simulation?.turn || 0) + 1 };
          };
          continue;
        }
        entry.handler = async function (...args) {
          const startedAt = Date.now();
          const record = {
            id: entry.id,
            turn: Number(g.Game.state.simulation?.turn || 0) + 1,
            status: 'RUNNING',
            startedAt
          };
          g.__omegaMineMarketTreasuryParticipantTrace.push(record);
          mark('TURN_PARTICIPANT_START', { id: entry.id, turn: record.turn });
          try {
            const value = await original.apply(this, args);
            record.status = 'COMPLETED';
            record.durationMs = Date.now() - startedAt;
            mark('TURN_PARTICIPANT_COMPLETE', { id: entry.id, durationMs: record.durationMs });
            return value;
          } catch (error) {
            record.status = 'FAILED';
            record.durationMs = Date.now() - startedAt;
            record.error = String(error?.message || error).slice(0, 600);
            mark('TURN_PARTICIPANT_FAILED', { id: entry.id, durationMs: record.durationMs, message: record.error });
            throw error;
          }
        };
      }
      if (!globalMarketParticipantIds.size)
        fail('GLOBAL_MARKET_TURN_LISTENER_NOT_IDENTIFIED_FOR_SCOPED_E2E_WAIT', {
          listenerRows: legacyListenerRows.filter(row => /omega_global_market_system\.js/i.test(String(row.registrationScript || ''))),
          participantIds: [...participantHandlers.keys()].map(entry => entry.id)
        });
      mark('FACTORY_PRODUCTION_WAIT_BEGIN', {
        seller, originBatchId, participantIds: [...participantHandlers.keys()].map(entry => entry.id),
        deferredGlobalMarketParticipantIds: [...globalMarketParticipantIds],
        initialTurn: Number(g.Game.state.simulation?.turn || 0)
      });
      try {
      const turnTimings = [];
      for (let offset = 1; offset <= 64; offset++) {
        const turnStartedAt = Date.now();
        const turnStartedPerformance = performance.now();
        const participantTraceStart = (g.__omegaMineMarketTreasuryParticipantTrace || []).length;
        const heapBeforeBytes = Number(g.performance?.memory?.usedJSHeapSize) || null;
        mark('SIMULATION_TURN_START', { offset, turn: Number(g.Game.state.simulation?.turn || 0) + 1 });
        const turnResult = await Promise.race([
          g.__omegaMineMarketTreasuryAdvanceTurns(1),
          new Promise((resolve, reject) => g.setTimeout(() => reject(new Error(
            'SIMULATION_TURN_TIMEOUT:' + String(Number(g.Game.state.simulation?.turn || 0) + 1) +
            ':PARTICIPANTS=' + JSON.stringify([...participantHandlers.keys()].map(entry => entry.id)) +
            ':ACTIVE_PARTICIPANT=' + JSON.stringify(simulation.activeTurnParticipant || null) +
            ':ACTIVE_FINALIZER=' + JSON.stringify(simulation.activeTurnFinalizer || null) +
            ':FINALIZERS=' + JSON.stringify(simulation.finalizerDiagnostics?.() || []) +
            ':FINALIZER_RESULTS=' + JSON.stringify(simulation.lastTurnFinalizerResults || []) +
            ':LIFECYCLE=' + JSON.stringify(g.Omega?.GameLifecycle?.getDiagnostics?.() || null) +
            ':STEP_IN_PROGRESS=' + JSON.stringify(!!simulation.stepInProgress)
          )), 150000))
        ]);
        const turnCompletedAt = Date.now();
        const turnCompletedPerformance = performance.now();
        const turnDurationMs = Math.max(0, turnCompletedPerformance - turnStartedPerformance);
        const turn = Number(g.Game.state.simulation?.turn ?? simulation.turn ?? offset);
        // Let Chromium deliver observer records after the measured simulation step.
        await new Promise(resolve => setTimeout(resolve, 0));
        const telemetry = g.__omegaBrowserTurnTelemetry || {};
        const longTasks = (telemetry.longTasks || []).filter(row =>
          row.startTime >= turnStartedPerformance && row.startTime < turnCompletedPerformance);
        const longAnimationFrames = (telemetry.longAnimationFrames || []).filter(row =>
          row.startTime >= turnStartedPerformance && row.startTime < turnCompletedPerformance);
        const participantRows = (g.__omegaMineMarketTreasuryParticipantTrace || [])
          .slice(participantTraceStart)
          .map(row => ({
            id: String(row.id || ''),
            status: String(row.status || ''),
            durationMs: Number(row.durationMs) || 0
          }));
        const heapAfterBytes = Number(g.performance?.memory?.usedJSHeapSize) || null;
        const resourceProfile = g.__OMEGA_RESOURCE_ECONOMY_LAST_TURN_PROFILE || null;
        const resourceProfileMatchesTurn = Number(resourceProfile?.turn) === turn &&
          String(resourceProfile?.countryId || '').toUpperCase() === String(seller || '').toUpperCase();
        const resourceEconomyPhases = resourceProfileMatchesTurn && Array.isArray(resourceProfile.phases)
          ? resourceProfile.phases.map(row => ({
              label: String(row.label || ''),
              status: String(row.status || ''),
              durationMs: Number(row.durationMs) || 0
            }))
          : [];
        const turnTiming = {
          offset,
          turn,
          startedAt: turnStartedAt,
          completedAt: turnCompletedAt,
          durationMs: Number(turnDurationMs.toFixed(3)),
          longTaskCount: longTasks.length,
          longTaskDurationMs: Number(longTasks.reduce((sum, row) => sum + row.duration, 0).toFixed(3)),
          longAnimationFrameCount: longAnimationFrames.length,
          maxAnimationFrameMs: Number(Math.max(0, ...longAnimationFrames.map(row => row.duration)).toFixed(3)),
          maxAnimationFrameBlockingMs: Number(Math.max(0, ...longAnimationFrames.map(row => row.blockingDuration)).toFixed(3)),
          heapBeforeBytes,
          heapAfterBytes,
          heapDeltaBytes: heapBeforeBytes === null || heapAfterBytes === null ? null : heapAfterBytes - heapBeforeBytes,
          resourceEconomyTotalMs: resourceProfileMatchesTurn ? Number(resourceProfile.totalMs) || 0 : null,
          resourceEconomyPhases,
          participants: participantRows
        };
        turnTimings.push(turnTiming);
        mark('SIMULATION_TURN_COMPLETE', {
          offset, turn, status: turnResult?.status || null,
          durationMs: turnTiming.durationMs,
          longTaskCount: turnTiming.longTaskCount,
          maxAnimationFrameBlockingMs: turnTiming.maxAnimationFrameBlockingMs,
          participantCount: participantRows.length
        });
        const map = batchMap();
        const candidates = (resource.batches || []).filter(row =>
          finishedStages.has(String(row?.stage || '').toUpperCase()) &&
          hasOrigin(row, originBatchId, map) &&
          Number(row?.remainingQuantity ?? row?.quantity) > 1e-8);
        const chosen = candidates.find(row =>
          String(row.resourceId || row.materialIdentity) === setup.selected.outputProductId) || candidates[0] || null;
        const flow = currentFlow();
        const shipments = Array.isArray(resource.industrialNetwork?.shipments) ? resource.industrialNetwork.shipments : [];
        const relatedShipments = shipments.filter(row => String(row?.batchId || '') === originBatchId);
        const receipts = [
          ...(resource.warehouse?.receipts || []),
          ...(resource.rawWarehouse?.receipts || []),
          ...(resource.warehouseReceiptLedger || [])
        ];
        const receipt = receipts.find(row =>
          String(row?.batchId || '') === originBatchId &&
          completeStatuses.has(String(row?.status || 'RECEIVED').toUpperCase()));
        const sourceBatch = (resource.batches || []).find(row => String(row?.batchId || '') === originBatchId) || null;
        const sourceLot = resource.inventoryLots?.[originBatchId] || null;
        const selectedFactory = (g.Game.state.economy?.[seller]?.productionAssets || [])
          .find(row => String(row?.id || row?.assetId || row?.projectId || '') === setup.selected.factoryId) || null;
        const factoryCycle = resource.industrialNetwork?.factoryProductionCycles?.[setup.selected.factoryId] || null;
        const factoryEmployment = g.Game.state.economy?.[seller]?.factoryEmployment?.factories?.[setup.selected.factoryId] ||
          selectedFactory?.employment || null;
        const inputWarehouse = resource.warehouse || resource.rawWarehouse || {};
        const goldStockKey = Object.keys(selectedFactory?.inputInventory || {})
          .find(key => String(key).toLowerCase() === String(setup.selected.resourceId).toLowerCase()) || setup.selected.resourceId;
        const factoryDiagnostics = selectedFactory ? {
          factoryId: setup.selected.factoryId,
          status: selectedFactory.status || null,
          productionEnabled: selectedFactory.productionEnabled ?? null,
          recipeId: selectedFactory.recipeId || null,
          recipeMode: selectedFactory.recipeMode || null,
          inputCoefficients: selectedFactory.inputCoefficients || selectedFactory.inputs || null,
          productionHealth: selectedFactory.productionHealth || null,
          employment: factoryEmployment,
          employmentModel: (() => {
            const model = g.Game.state.economy?.[seller]?.factoryEmployment;
            return model ? {
              status: model.status || null,
              baselineUnemployedCount: model.baselineUnemployedCount ?? null,
              labourForce: model.labourForce ?? null,
              labourForceAuthority: model.labourForceAuthority || null,
              unemploymentSource: model.unemploymentSource || null,
              unemploymentRateAuthority: model.unemploymentRateAuthority || null,
              unemploymentRateSimulationOnly: model.unemploymentRateSimulationOnly === true,
              simulatedUnemploymentRatePct: model.simulatedUnemploymentRatePct ?? null,
              availableUnassignedLabourCount: model.availableUnassignedLabourCount ?? null,
              availableUnassignedLabourAuthority: model.availableUnassignedLabourAuthority || null,
              jobsSupported: model.jobsSupported ?? null,
              jobsFilled: model.jobsFilled ?? null,
              vacancies: model.vacancies ?? null,
              operationalFactoryCount: Object.keys(model.factories || {}).length,
              selectedFactory: model.factories?.[setup.selected.factoryId] || null
            } : null;
          })(),
          cycle: factoryCycle,
          inputInventory: selectedFactory.inputInventory || null,
          inputBatchLots: (selectedFactory.inputBatchLots || []).slice(-12).map(lot => ({
            batchId: lot.batchId || null,
            resourceId: lot.resourceId || null,
            quantity: lot.quantity ?? null,
            remainingQuantity: lot.remainingQuantity ?? null,
            status: lot.status || null,
            unit: lot.unit || null,
            cycleReservationId: lot.cycleReservationId || null,
            sourceBatchIds: lot.sourceBatchIds || null
          })),
          warehouseAvailable: inputWarehouse.availableByResource?.[goldStockKey] ?? null,
          warehouseReserved: inputWarehouse.reservedByResource?.[goldStockKey] ?? null,
          utilityDiagnostics: g.Omega.ResourceIndustrialNetwork?.factoryUtilityDiagnostics?.(seller) || null,
          inputShipments: shipments.filter(row => String(row.factoryId || '') === setup.selected.factoryId)
            .slice(-12).map(row => ({
              shipmentId: row.shipmentId || null,
              shipmentType: row.shipmentType || null,
              resourceId: row.resourceId || null,
              quantity: row.quantity ?? null,
              targetQuantity: row.targetQuantity ?? null,
              status: row.status || null,
              blockReason: row.blockReason || null,
              createdTurn: row.createdTurn ?? null,
              etaTurn: row.etaTurn ?? null
            }))
        } : null;
        const snapshot = {
          turn, simulationStatus: turnResult?.status || null,
          flowStatus: flow?.status || null,
          flowStages: (flow?.stages || []).map(row => String(row.stage) + ':' + String(row.status)),
          shipmentStages: relatedShipments.map(row => String(row.shipmentType) + ':' + String(row.status)),
          shipmentDetails: relatedShipments.map(row => ({
            shipmentId: row.shipmentId, shipmentType: row.shipmentType,
            status: row.status, blockReason: row.blockReason || null,
            deliveryStatus: row.deliveryStatus || null, quantity: row.quantity,
            lastDeliveryAttemptTurn: row.lastDeliveryAttemptTurn ?? null,
            deliveryAttemptCount: row.deliveryAttemptCount ?? null,
            deliveryRetryCount: row.deliveryRetryCount ?? null,
            deliveryLedgerSnapshot: row.deliveryLedgerSnapshot || null
          })),
          originBatchPresent: !!sourceBatch,
          originBatchResourceId: sourceBatch?.resourceId || sourceBatch?.materialIdentity || null,
          originBatchRemaining: Number(sourceBatch?.remainingQuantity ?? sourceBatch?.quantity) || 0,
          originLotPresent: !!sourceLot,
          originLotResourceId: sourceLot?.resourceId || sourceLot?.materialIdentity || null,
          originLotRemaining: Number(sourceLot?.remainingQuantity ?? sourceLot?.quantity) || 0,
          receiptId: receipt?.receiptId || null, finishedBatchId: chosen?.batchId || null,
          factoryDiagnostics,
          performance: turnTiming
        };
        snapshots.push(snapshot);
        g.__omegaMineMarketTreasuryTurnSnapshots = snapshots.slice(-24);
        mark('PIPELINE_TURN_SNAPSHOT', {
          ...snapshot,
          shipmentCount: relatedShipments.length,
          warehouseReceivedQuantity: Number(flow?.mineWarehouseReceivedQuantity) || 0,
          deferredMarketRebuildCount,
          factoryDiagnostics
        });
        if (turnResult?.status && ['FAILED', 'ERROR'].includes(String(turnResult.status).toUpperCase()))
          throw new Error('SIMULATION_TURN_FAILED:' + turn + ':' + JSON.stringify(turnResult).slice(0, 1200));

        const mineShipmentDelivered = relatedShipments.some(row =>
          String(row.shipmentType || '').toUpperCase().includes('MINE') &&
          String(row.shipmentType || '').toUpperCase().includes('WAREHOUSE') &&
          completeStatuses.has(String(row.status || '').toUpperCase()));
        const factoryShipmentDelivered = relatedShipments.some(row =>
          ['WAREHOUSE_TO_FACTORY', 'RAW_TO_FACTORY', 'FACTORY_INPUT'].includes(String(row.shipmentType || '').toUpperCase()) &&
          completeStatuses.has(String(row.status || '').toUpperCase()));
        if (chosen && receipt && mineShipmentDelivered && factoryShipmentDelivered) {
          finished = {
            batch: chosen, flow, receipt, shipments: relatedShipments, turn,
            snapshots: snapshots.slice(-18),
            turnTimings: turnTimings.slice()
          };
          break;
        }
        if (offset % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (!finished) {
        throw new Error('MINE_TO_FINISHED_GOODS_DID_NOT_COMPLETE:' + JSON.stringify({
          turn: Number(g.Game.state.simulation?.turn ?? simulation.turn ?? 0),
          flow: currentFlow(), snapshots: snapshots.slice(-20),
          mineShipments: (resource.industrialNetwork?.shipments || []).filter(row => String(row?.batchId || '') === originBatchId)
        }).slice(0, 10000));
      }
      } finally {
        for (const [entry, handler] of participantHandlers) entry.handler = handler;
        if (g.__omegaMineMarketTreasuryExcludedWorldScheduler &&
            !simulation.turnParticipants.has('omega.world-simulation.scheduler.v1')) {
          simulation.turnParticipants.set('omega.world-simulation.scheduler.v1',
            g.__omegaMineMarketTreasuryExcludedWorldScheduler);
        }
        g.Omega.GlobalMarket = originalGlobalMarket;
        g.OmegaGlobalMarket = originalGlobalMarketAlias || originalGlobalMarket;
        mark('FACTORY_PRODUCTION_WAIT_END', {
          finished: !!finished,
          turn: Number(g.Game.state.simulation?.turn || 0),
          deferredMarketRebuildCount,
          deferredGlobalMarketTurnCount
        });
      }
      if (finished) {
        await waitStage('FINAL_MARKET_REBUILD_AFTER_FINISHED_GOODS', () =>
          originalGlobalMarket.rebuildCountry(seller), 120000);
      }

      const output = finished.batch;
      const outputResourceId = String(output.resourceId || output.materialIdentity);
      const outputQuantity = Number(output.remainingQuantity ?? output.quantity);
      const factoryAssets = g.Game.state.economy?.[seller]?.productionAssets || [];
      const factory = factoryAssets.find(asset =>
        String(asset?.id || asset?.assetId || asset?.projectId) === setup.selected.factoryId);
      const inputLots = Array.isArray(factory?.inputBatchLots) ? factory.inputBatchLots : [];
      const relatedInputLots = inputLots.filter(lot =>
        String(lot?.batchId || '') === originBatchId ||
        (Array.isArray(lot?.sourceBatchIds) && lot.sourceBatchIds.map(String).includes(originBatchId)));
      const outputInventory = resource.inventory || {};
      const processedInventory = resource.processedWarehouse?.availableByResource || {};
      const inventoryValue = map => {
        const key = Object.keys(map).find(value => String(value).toLowerCase() === outputResourceId.toLowerCase());
        return key === undefined ? 0 : Math.max(0, Number(map[key]) || 0);
      };
      const inventoryQuantity = Math.min(inventoryValue(outputInventory), inventoryValue(processedInventory));
      if (!(outputQuantity > 0 && inventoryQuantity > 0))
        throw new Error('FINISHED_GOODS_NOT_POSTED_TO_PROCESSED_WAREHOUSE:' + JSON.stringify({
          output, outputInventory, processedInventory
        }).slice(0, 3500));
      if (!finished.flow || !(Number(finished.flow.mineWarehouseReceivedQuantity) > 0))
        throw new Error('MINE_RAW_WAREHOUSE_RECEIPT_LINEAGE_MISSING:' + JSON.stringify(finished.flow).slice(0, 3500));
      const processingStage = (finished.flow.stages || []).find(row =>
        String(row.stage || '').toUpperCase() === 'PROCESSING' &&
        completeStatuses.has(String(row.status || '').toUpperCase()));
      if (!processingStage)
        throw new Error('FACTORY_PROCESSING_COMPLETION_NOT_IN_MINE_FLOW:' + JSON.stringify(finished.flow.stages || []).slice(0, 3500));

      return {
        outputBatchId: String(output.batchId),
        outputResourceId,
        outputQuantity,
        outputUnit: output.unit || null,
        sourceBatchIds: Array.isArray(output.sourceBatchIds) ? output.sourceBatchIds.map(String) : [],
        originBatchId,
        factoryId: setup.selected.factoryId,
        factoryType: setup.selected.factoryType,
        factoryOwnerCompanyId: output.ownerCompanyId || factory?.ownerCompanyId || null,
        outputInventoryQuantity: inventoryValue(outputInventory),
        processedWarehouseQuantity: inventoryValue(processedInventory),
        processingStage: { stage: processingStage.stage, status: processingStage.status, turn: processingStage.turn || null },
        mineWarehouseReceipt: {
          receiptId: finished.receipt.receiptId, quantity: finished.receipt.quantity, status: finished.receipt.status
        },
        shipments: finished.shipments.map(row => ({
          shipmentId: row.shipmentId, shipmentType: row.shipmentType, status: row.status,
          quantity: row.quantity, warehouseId: row.warehouseId, factoryId: row.factoryId || null
        })),
        relatedInputLotCount: relatedInputLots.length,
        inputLotStatuses: relatedInputLots.map(row => row.status),
        turn: finished.turn,
        turnSnapshots: finished.snapshots,
        turnTimings: finished.turnTimings,
        turnTimingSummary: {
          measuredDays: finished.turnTimings.length,
          totalSimulationWallMs: Number(finished.turnTimings.reduce((sum, row) => sum + row.durationMs, 0).toFixed(3)),
          minDayMs: finished.turnTimings.length ? Math.min(...finished.turnTimings.map(row => row.durationMs)) : null,
          maxDayMs: finished.turnTimings.length ? Math.max(...finished.turnTimings.map(row => row.durationMs)) : null,
          averageDayMs: finished.turnTimings.length
            ? Number((finished.turnTimings.reduce((sum, row) => sum + row.durationMs, 0) / finished.turnTimings.length).toFixed(3))
            : null,
          longTaskCount: finished.turnTimings.reduce((sum, row) => sum + row.longTaskCount, 0),
          longTaskDurationMs: Number(finished.turnTimings.reduce((sum, row) => sum + row.longTaskDurationMs, 0).toFixed(3)),
          longAnimationFrameCount: finished.turnTimings.reduce((sum, row) => sum + row.longAnimationFrameCount, 0),
          maxAnimationFrameMs: Math.max(0, ...finished.turnTimings.map(row => row.maxAnimationFrameMs)),
          maxAnimationFrameBlockingMs: Math.max(0, ...finished.turnTimings.map(row => row.maxAnimationFrameBlockingMs))
        }
      };
    }, setup);

    const salePreparation = await page.evaluate(async ({ setup, production }) => {
      const g = window;
      const seller = setup.seller;
      const buyer = setup.buyer;
      const productId = production.outputResourceId;
      const resourceRoot = g.Game.state.resource || (g.Game.state.resource = {});
      const buyerResource = resourceRoot[buyer] || (resourceRoot[buyer] = {});
      buyerResource.inventory = buyerResource.inventory && typeof buyerResource.inventory === 'object'
        ? buyerResource.inventory : {};
      const normalize = value => String(value ?? '').trim().toLowerCase()
        .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const readStock = (country, id) => {
        const inventory = g.Game.state.resource?.[country]?.inventory || {};
        return Object.keys(inventory).filter(candidate => normalize(candidate) === normalize(id))
          .reduce((sum, key) => sum + Math.max(0, Number(inventory[key]) || 0), 0);
      };
      const openingKeys = Object.keys(buyerResource.inventory).filter(key => normalize(key) === normalize(productId));
      if (openingKeys.length > 1) throw new Error('BUYER_PRODUCT_STOCK_KEYS_AMBIGUOUS:' + openingKeys.join(','));
      if (!openingKeys.length) buyerResource.inventory[productId] = 0;
      const buyerOpeningStock = readStock(buyer, productId);
      if (buyerOpeningStock !== 0) throw new Error('BUYER_ALREADY_OWNS_FINISHED_GOODS:' + buyerOpeningStock);

      const relationRoot = g.Game.state.foreign || (g.Game.state.foreign = {});
      const buyerForeign = relationRoot[buyer] || (relationRoot[buyer] = {});
      buyerForeign.relations = buyerForeign.relations && typeof buyerForeign.relations === 'object'
        ? buyerForeign.relations : {};
      buyerForeign.relations[seller] = {
        overall: 95, trade: 95, trust: 95, political: 95,
        trade_agreement: true, war_state: false, sanctions: false,
        testPreconditionOnly: true
      };

      const bank = g.OmegaGovernmentBanking;
      const market = g.Omega.GlobalMarket;
      const trade = g.OmegaGlobalTrade;
      const rawOffers = () => {
        const value = g.Game.state.trade?.[seller]?.offerBook;
        if (Array.isArray(value)) return value;
        if (!value || typeof value !== 'object') return [];
        return Object.entries(value).flatMap(([resourceId, row]) => Array.isArray(row)
          ? row.map(item => ({ ...item, resourceId: item.resourceId || resourceId, countryId: item.countryId || seller }))
          : row && typeof row === 'object'
            ? [{ ...row, resourceId: row.resourceId || resourceId, countryId: row.countryId || seller }]
            : []);
      };
      const includesOrigin = offer => {
        const direct = Array.isArray(offer.sourceBatchIds) ? offer.sourceBatchIds.map(String) : [];
        const allocations = Array.isArray(offer.batchAllocations) ? offer.batchAllocations : [];
        const ids = allocations.flatMap(row => [
          row.batchId, row.originatingBatchId, ...(Array.isArray(row.sourceBatchIds) ? row.sourceBatchIds : [])
        ].filter(Boolean).map(String));
        return direct.includes(production.originBatchId) || direct.includes(production.outputBatchId) ||
          ids.includes(production.originBatchId) || ids.includes(production.outputBatchId);
      };

      let chosenOffer = null;
      for (let offset = 0; offset <= 28; offset++) {
        market.rebuild();
        const offers = rawOffers().filter(row =>
          normalize(row.resourceId) === normalize(productId) &&
          row.source === 'OMEGA_RESOURCE_ECON_AUTO_OFFER' &&
          Number(row.unitPrice ?? row.price) > 0 &&
          Number(row.quantity ?? row.available) >= 1 &&
          includesOrigin(row));
        offers.sort((a, b) => Number(b.quantity ?? b.available) - Number(a.quantity ?? a.available));
        if (offers.length) {
          chosenOffer = offers[0];
          break;
        }
        if (offset < 28) {
          const tick = await g.__omegaMineMarketTreasuryAdvanceTurns(1);
          if (tick?.status && ['FAILED', 'ERROR'].includes(String(tick.status).toUpperCase()))
            throw new Error('POST_PRODUCTION_MARKET_TURN_FAILED:' + JSON.stringify(tick).slice(0, 1000));
        }
      }
      if (!chosenOffer)
        throw new Error('FINISHED_BATCH_NEVER_ENTERED_EXECUTABLE_MARKET_OFFER_BOOK:' + JSON.stringify({
          productId, outputBatchId: production.outputBatchId, originBatchId: production.originBatchId,
          offers: rawOffers().filter(row => normalize(row.resourceId) === normalize(productId)),
          market: market.diagnostics()
        }).slice(0, 9000));

      const suggestedAsk = Number(chosenOffer.unitPrice ?? chosenOffer.price);
      if (!(suggestedAsk > 0)) throw new Error('MARKET_ORDER_PRICE_INVALID');
      const askResult = market.setSellerAskingPrice(seller, productId, suggestedAsk, {
        requestId: 'MMT-SELLER-ASK-' + seller + '-' + production.outputBatchId
      });
      if (!askResult?.accepted || askResult.authority !== 'PLAYER_AUTHORIZED_SELLER_ASK')
        throw new Error('PLAYER_SELLER_ASK_NOT_ACCEPTED:' + JSON.stringify(askResult));
      const economy = g.Omega?.ResourceEconomy || g.OmegaResourceEconomy;
      if (typeof economy?.publishMarketOffers !== 'function')
        throw new Error('ECONOMY_MARKET_OFFER_REPUBLISH_API_UNAVAILABLE');
      const offerPublication = economy.publishMarketOffers(seller);
      if (offerPublication?.status !== 'APPLIED' || offerPublication?.result?.accepted !== true)
        throw new Error('FACTORY_OUTPUT_OFFER_REPUBLICATION_FAILED:' + JSON.stringify(offerPublication));
      market.rebuild();
      const executableOffers = rawOffers().filter(row =>
        normalize(row.resourceId) === normalize(productId) &&
        row.source === 'OMEGA_RESOURCE_ECON_AUTO_OFFER' &&
        row.executableOffer === true && row.referenceOnly !== true &&
        row.priceProvenance === 'PLAYER_AUTHORIZED' &&
        row.priceAuthority === 'PLAYER_AUTHORIZED_SELLER_ASK' &&
        Number(row.unitPrice ?? row.price) > 0 &&
        Number(row.quantity ?? row.available) >= 1 &&
        includesOrigin(row));
      executableOffers.sort((a, b) => Number(b.quantity ?? b.available) - Number(a.quantity ?? a.available));
      if (!executableOffers.length)
        throw new Error('PLAYER_ASK_DID_NOT_CREATE_EXECUTABLE_FACTORY_OFFER:' + JSON.stringify({
          productId, seller, askResult, offerPublication,
          offers: rawOffers().filter(row => normalize(row.resourceId) === normalize(productId))
        }).slice(0, 7000));
      chosenOffer = executableOffers[0];
      const offerQuantity = Number(chosenOffer.quantity ?? chosenOffer.available);
      const quantity = Math.min(1, offerQuantity, production.outputQuantity);
      const unitPrice = Number(chosenOffer.unitPrice ?? chosenOffer.price);
      if (!(quantity > 0 && unitPrice > 0)) throw new Error('MARKET_ORDER_QUANTITY_OR_PRICE_INVALID');
      const sellerBeforeStock = readStock(seller, productId);
      const sellerResourceState = g.Game.state.resource?.[seller] || {};
      const sellerNetwork = sellerResourceState.industrialNetwork || {};
      const flowByBatch = new Map((sellerNetwork.siteFlowLedger || [])
        .filter(row => row?.batchId).map(row => [String(row.batchId), row]));
      const factoryInTransitByBatch = new Map();
      const activeFactoryShipmentStatuses = new Set([
        'IN_TRANSIT', 'BLOCKED_ROUTE_BLOCKADE', 'BLOCKED_LEDGER_MISMATCH',
        'BLOCKED_BATCH_LEDGER_MISMATCH', 'BLOCKED_FACTORY_MISSING'
      ]);
      (sellerNetwork.shipments || []).forEach(row => {
        const id = String(row?.batchId || '');
        if (!id || !activeFactoryShipmentStatuses.has(String(row.status || '')) ||
            !['RAW_TO_FACTORY', 'WAREHOUSE_TO_FACTORY'].includes(String(row.shipmentType || ''))) return;
        factoryInTransitByBatch.set(id, (factoryInTransitByBatch.get(id) || 0) + Math.max(0, Number(row.quantity) || 0));
      });
      const nonCentralStages = new Set([
        'FACTORY_INPUT', 'CONSUMED', 'TRANSFERRED_TO_FACTORY', 'SOLD', 'TRANSFERRED_OUT'
      ]);
      const tradeAvailableQuantity = batch => {
        const remaining = Math.max(0, Number(batch?.remainingQuantity ?? batch?.quantity) || 0);
        const flow = flowByBatch.get(String(batch?.batchId || ''));
        if (!flow || !(flow.mineLogisticsRouteId || flow.mineLogisticsStockDebited === true)) return remaining;
        const received = Math.max(0, Number(flow.mineWarehouseReceivedQuantity) || 0);
        const dispatched = Math.max(0, Number(flow.factoryDispatchedQuantity) || 0);
        const inTransit = Math.max(0, Number(factoryInTransitByBatch.get(String(batch.batchId)) || 0));
        const delivered = Math.max(0, dispatched - inTransit);
        const consumed = Math.max(0, Number(flow.mineWarehouseConsumedQuantity) || 0);
        const exported = Math.max(0, Number(flow.mineWarehouseExportedQuantity) || 0);
        return Math.min(remaining, Math.max(0, received - delivered - consumed - exported));
      };
      const sellerProductBatches = (sellerResourceState.batches || []).filter(row =>
        normalize(row?.resourceId || row?.materialIdentity) === normalize(productId) &&
        !nonCentralStages.has(String(row?.stage || '').toUpperCase()) &&
        tradeAvailableQuantity(row) > 1e-9);
      const sellerTrackedCentralQuantity = sellerProductBatches.reduce(
        (sum, row) => sum + tradeAvailableQuantity(row), 0
      );
      const sellerBatchInventoryAudit = {
        countryId: seller, resourceId: productId, inventory: sellerBeforeStock,
        inventoryKeys: Object.entries(sellerResourceState.inventory || {})
          .filter(([key]) => normalize(key) === normalize(productId))
          .map(([key, value]) => ({ key, quantity: Number(value) || 0 })),
        trackedCentralQuantity: sellerTrackedCentralQuantity,
        rawWarehouseQuantity: Object.entries(sellerResourceState.warehouse?.availableByResource || {})
          .filter(([key]) => normalize(key) === normalize(productId))
          .reduce((sum, [, value]) => sum + (Number(value) || 0), 0),
        processedWarehouseQuantity: Object.entries(sellerResourceState.processedWarehouse?.availableByResource || {})
          .filter(([key]) => normalize(key) === normalize(productId))
          .reduce((sum, [, value]) => sum + (Number(value) || 0), 0),
        rows: sellerProductBatches.slice(0, 20).map(row => ({
          batchId: row.batchId, stage: row.stage, status: row.status,
          remainingQuantity: Number(row.remainingQuantity ?? row.quantity) || 0,
          siteId: row.siteId || row.sourceSiteId || row.siteReferenceKey || null,
          sourceFactoryId: row.sourceFactoryId || row.factoryId || null,
          warehouseId: row.warehouseId || null,
          sourceBatchIds: (row.sourceBatchIds || []).slice(0, 6)
        }))
      };
      const warehouseBeforeStock = sellerBatchInventoryAudit.rawWarehouseQuantity + sellerBatchInventoryAudit.processedWarehouseQuantity;
      if (Math.abs(sellerTrackedCentralQuantity - sellerBeforeStock) > 1e-6 ||
          Math.abs(warehouseBeforeStock - sellerBeforeStock) > 1e-6)
        throw new Error('SELLER_STOCK_BATCH_WAREHOUSE_PRETRADE_MISMATCH:' + JSON.stringify(sellerBatchInventoryAudit));
      const buyerBeforeTreasury = bank.accountSummary(buyer);
      const sellerBeforeTreasury = bank.accountSummary(seller);
      const buyerBeforeUsd = Number(buyerBeforeTreasury?.treasuryBalanceUsd);
      const sellerBeforeUsd = Number(sellerBeforeTreasury?.treasuryBalanceUsd);
      if (!Number.isFinite(buyerBeforeUsd) || buyerBeforeUsd < unitPrice * quantity)
        throw new Error('BUYER_TREASURY_CANNOT_FUND_MARKET_ORDER:' + JSON.stringify(buyerBeforeTreasury));
      if (!Number.isFinite(sellerBeforeUsd)) throw new Error('SELLER_TREASURY_SNAPSHOT_UNAVAILABLE');


      g.__omegaMineMarketTreasurySaleContext = {
        seller, buyer, productId, quantity, unitPrice,
        chosenOffer: JSON.parse(JSON.stringify(chosenOffer)),
        sellerBatchInventoryAudit: JSON.parse(JSON.stringify(sellerBatchInventoryAudit)),
        buyerOpeningStock, sellerBeforeStock, buyerBeforeUsd, sellerBeforeUsd
      };
      return { seller, buyer, productId, quantity, unitPrice };
    }, { setup, production });
    const tradeUiOpened = await page.evaluate(buyer => {
      const ui = window.Omega?.ResourceCommandCenterUI || window.OmegaResourceCommandCenterUI;
      if (!ui || typeof ui.open !== 'function') return { ready: false, reason: 'RESOURCE_COMMAND_CENTER_UI_UNAVAILABLE' };
      ui.open(buyer, 'trade');
      return { ready: true, state: ui.getState?.() || null };
    }, salePreparation.buyer);
    assert.equal(tradeUiOpened.ready, true, JSON.stringify(tradeUiOpened));
    await page.waitForFunction(() => {
      const modal = document.getElementById('gsrsk-intelligence-modal');
      return !!modal && modal.style.display !== 'none' &&
        !!modal.querySelector('form[data-form="trade-request"]');
    }, null, { timeout: 60000 });
    const tradeForm = page.locator('#gsrsk-intelligence-modal form[data-form="trade-request"]');
    await tradeForm.locator('select[name="targetCountryId"]').selectOption(salePreparation.seller);
    await tradeForm.locator('select[name="resourceId"]').selectOption(salePreparation.productId);
    await tradeForm.locator('input[name="quantity"]').fill(String(salePreparation.quantity));
    await tradeForm.locator('input[name="unitPrice"]').fill(String(salePreparation.unitPrice));
    await tradeForm.locator('button[type="submit"]').click({ timeout: 45000 });
    await page.waitForFunction(({ seller, buyer, productId, quantity }) => {
      const rows = window.Game.state.trade?.[buyer]?.importRequests || [];
      return rows.some(row => row.source === 'OMEGA_RESOURCE_COMMAND_CENTER_UI' &&
        String(row.targetCountryId || '') === seller &&
        String(row.resourceId || '') === productId &&
        Math.abs(Number(row.quantity) - quantity) < 1e-8);
    }, { seller: salePreparation.seller, buyer: salePreparation.buyer,
      productId: salePreparation.productId, quantity: salePreparation.quantity }, { timeout: 45000 });
    const uiTradeOrder = await page.evaluate(({ seller, buyer, productId, quantity }) => {
      const rows = window.Game.state.trade?.[buyer]?.importRequests || [];
      const row = rows.filter(item => item.source === 'OMEGA_RESOURCE_COMMAND_CENTER_UI' &&
        String(item.targetCountryId || '') === seller &&
        String(item.resourceId || '') === productId &&
        Math.abs(Number(item.quantity) - quantity) < 1e-8).slice(-1)[0];
      return row ? { requestId: String(row.requestId || ''), status: String(row.status || ''),
        stage: String(row.stage || ''), source: String(row.source || ''),
        unitPrice: Number(row.unitPrice), quantity: Number(row.quantity) } : null;
    }, { seller: salePreparation.seller, buyer: salePreparation.buyer,
      productId: salePreparation.productId, quantity: salePreparation.quantity });
    assert.ok(uiTradeOrder?.requestId, 'the real trade form must persist a correlated buyer request');
    assert.equal(uiTradeOrder.source, 'OMEGA_RESOURCE_COMMAND_CENTER_UI');
    const sale = await page.evaluate(async ({ setup, production, uiTradeOrder }) => {
      const g = window, saleContext = g.__omegaMineMarketTreasurySaleContext;
      if (!saleContext) throw new Error('REAL_UI_MARKET_ORDER_CONTEXT_MISSING');
      const seller = saleContext.seller, buyer = saleContext.buyer;
      const productId = saleContext.productId, quantity = saleContext.quantity, unitPrice = saleContext.unitPrice;
      const chosenOffer = saleContext.chosenOffer;
      const offerQuantity = Number(chosenOffer?.quantity ?? chosenOffer?.available);
      const buyerOpeningStock = saleContext.buyerOpeningStock, sellerBeforeStock = saleContext.sellerBeforeStock;
      const buyerBeforeUsd = saleContext.buyerBeforeUsd, sellerBeforeUsd = saleContext.sellerBeforeUsd;
      const normalize = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const readStock = (country, id) => {
        const inventory = g.Game.state.resource?.[country]?.inventory || {};
        return Object.keys(inventory).filter(candidate => normalize(candidate) === normalize(id))
          .reduce((sum, key) => sum + Math.max(0, Number(inventory[key]) || 0), 0);
      };
      const bank = g.OmegaGovernmentBanking, market = g.Omega.GlobalMarket, trade = g.OmegaGlobalTrade;
      const uiRequest = (g.Game.state.trade?.[buyer]?.importRequests || [])
        .find(row => String(row.requestId || '') === String(uiTradeOrder.requestId));
      if (!uiRequest || uiRequest.source !== 'OMEGA_RESOURCE_COMMAND_CENTER_UI')
        throw new Error('REAL_UI_TRADE_REQUEST_NOT_IN_AUTHORITATIVE_LEDGER:' + JSON.stringify(uiRequest));
      const requestId = String(uiRequest.requestId);
      const settlementDiagnostics = { prepare: [], cancel: [], failures: [] };
      const settlementId = 'SET-' + buyer + '-' + seller + '-' + requestId.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 180);
      const originalPrepareTradeSettlement = bank.prepareTradeSettlement;
      const originalCancelTradeSettlement = bank.cancelTradeSettlement;
      const onTradeSettlementFailed = event => {
        const details = event?.detail || {};
        if (String(details.requestId || '') === requestId) settlementDiagnostics.failures.push({ type: event.type, details: JSON.parse(JSON.stringify(details)) });
      };
      g.addEventListener('OMEGA_TRADE_SETTLEMENT_FAILED', onTradeSettlementFailed);
      bank.prepareTradeSettlement = function (input) {
        const before = bank.getTransaction(settlementId);
        const result = originalPrepareTradeSettlement.call(bank, input);
        if (String(input?.requestId || '') === requestId) settlementDiagnostics.prepare.push({ before, result: JSON.parse(JSON.stringify(result)) });
        return result;
      };
      bank.cancelTradeSettlement = function (id, reason) {
        if (String(id || '') === settlementId) settlementDiagnostics.cancel.push({
          reason: String(reason || ''), before: bank.getTransaction(settlementId),
          pending: bank.getState()?.pendingTradeSettlements?.[settlementId] || null,
          inFlight: bank.getState()?.inFlightSettlements?.[settlementId] || null,
          settlementTraceAtCancel: JSON.parse(JSON.stringify(g.__OMEGA_SETTLEMENT_TRACE || {})),
          tradeProcessTraceAtCancel: JSON.parse(JSON.stringify(g.__OMEGA_LAST_TRADE_PROCESS_TRACE || {}))
        });
        const result = originalCancelTradeSettlement.call(bank, id, reason);
        if (String(id || '') === settlementId) settlementDiagnostics.cancel[settlementDiagnostics.cancel.length - 1].result = result;
        return result;
      };
      market.rebuild();
      const quote = market.quote(productId);
      if (String(quote?.status || '').toUpperCase() !== 'CLEARED' ||
          !(Number(quote?.matchedQuantity) > 0 || Number(quote?.clearingPriceUsd) > 0))
        throw new Error('REAL_MARKET_BID_DID_NOT_CLEAR_AGAINST_FACTORY_OFFER:' + JSON.stringify(quote).slice(0, 3500));

      const outputBatch = (g.Game.state.resource?.[seller]?.batches || [])
        .find(row => String(row.batchId) === production.outputBatchId);
      const outputBatchQuantityBefore = Number(outputBatch?.remainingQuantity ?? outputBatch?.quantity);
      if (!(outputBatchQuantityBefore + 1e-7 >= quantity))
        throw new Error('SELLER_OUTPUT_BATCH_CANNOT_BACK_MARKET_ORDER:' + outputBatchQuantityBefore);

      for (let attempt = 0; attempt < 3; attempt++) {
        trade.processAll();
        const requests = g.Game.state.trade?.[buyer]?.importRequests || [];
        const current = requests.find(row => String(row.requestId) === requestId);
        if (String(current?.status || '').toUpperCase() === 'SETTLED') break;
      }
      const request = (g.Game.state.trade?.[buyer]?.importRequests || [])
        .find(row => String(row.requestId) === requestId);
      if (String(request?.status || '').toUpperCase() !== 'SETTLED')
        throw new Error('MARKET_REQUEST_NOT_SETTLED:' + JSON.stringify({
          request, settlementId, settlementTrace: g.__OMEGA_SETTLEMENT_TRACE,
          settlementDiagnostics,
          bankTransaction: bank.getTransaction(settlementId),
          bankSettlementState: {
            pending: bank.getState()?.pendingTradeSettlements?.[settlementId] || null,
            inFlight: bank.getState()?.inFlightSettlements?.[settlementId] || null,
            idempotency: bank.getState()?.idempotency?.[settlementId] || null
          },
          buyerTreasury: bank.accountSummary(buyer), sellerTreasury: bank.accountSummary(seller)
        }).slice(0, 10000));

      const storedTransaction = bank.getTransaction(settlementId);
      const transaction = storedTransaction?.result || storedTransaction;
      if (!storedTransaction || String(storedTransaction.status || transaction?.status || '').toUpperCase() !== 'SETTLED')
        throw new Error('BANK_TREASURY_TRANSACTION_NOT_SETTLED:' + JSON.stringify(storedTransaction).slice(0, 3500));
      const buyerDebitUsd = Number(transaction.buyerDebitUsd);
      const sellerCreditUsd = Number(transaction.sellerCreditUsd);
      if (!(buyerDebitUsd > 0 && sellerCreditUsd > 0))
        throw new Error('BANK_TREASURY_DEBIT_CREDIT_MISSING:' + JSON.stringify(transaction).slice(0, 3500));

      const buyerAfterStock = readStock(buyer, productId);
      const sellerAfterStock = readStock(seller, productId);
      const buyerAfterTreasury = bank.accountSummary(buyer);
      const sellerAfterTreasury = bank.accountSummary(seller);
      const buyerAfterUsd = Number(buyerAfterTreasury?.treasuryBalanceUsd);
      const sellerAfterUsd = Number(sellerAfterTreasury?.treasuryBalanceUsd);
      const close = (actual, expected, label, tolerance = 0.05) => {
        if (!Number.isFinite(actual) || !Number.isFinite(expected) || Math.abs(actual - expected) > tolerance)
          throw new Error('LEDGER_RECONCILIATION_FAILED:' + label + ':actual=' + actual + ':expected=' + expected);
      };
      // Treasury receives import tariff revenue back after the gross buyer debit.
      // Therefore the buyer's net Treasury outflow equals seller credit, not gross debit.
      const buyerTariffRevenueUsd = Math.max(0, Number(transaction.tariffUsd) || 0);
      const buyerNetTreasuryDebitUsd = buyerDebitUsd - buyerTariffRevenueUsd;
      close(buyerNetTreasuryDebitUsd, sellerCreditUsd, 'BUYER_NET_PAYMENT_AFTER_IMPORT_TARIFF');
      close(buyerAfterUsd, buyerBeforeUsd - buyerNetTreasuryDebitUsd, 'BUYER_TREASURY_NET_DEBIT');

      const clearingRows = g.Game.state.finance?.[seller]?.resourceSettlementClearing || [];
      const companyClearing = clearingRows.find(row => String(row.settlementId || '') === settlementId);
      if (!companyClearing || !(Number(companyClearing.amount) > 0) ||
          String(companyClearing.companyId || '') !== String(production.factoryOwnerCompanyId || ''))
        throw new Error('SELLER_COMPANY_RECEIPT_NOT_RECONCILED_TO_TREASURY_CLEARING:' + JSON.stringify({
          settlementId, expectedCompany: production.factoryOwnerCompanyId, clearingRows: clearingRows.slice(-8)
        }).slice(0, 4000));

      // The seller's gross bank credit is subsequently cleared from sovereign Treasury
      // into the owning company wallet. Royalty/resource-tax receipts are credited back
      // to Treasury separately, so reconciling Treasury to gross seller credit alone is wrong.
      const fiscalRows = g.Game.state.finance?.[seller]?.resourceFiscalLedger || [];
      const fiscalReceipt = fiscalRows.find(row =>
        String(row.settlementId || '') === settlementId &&
        String(row.companyId || '') === String(production.factoryOwnerCompanyId || '') &&
        String(row.resourceId || '') === String(productId));
      if (!fiscalReceipt || !Number.isFinite(Number(fiscalReceipt.total)) || Number(fiscalReceipt.total) < 0)
        throw new Error('SELLER_EXPORT_FISCAL_RECEIPT_NOT_RECONCILED:' + JSON.stringify({
          settlementId, expectedCompany: production.factoryOwnerCompanyId, fiscalRows: fiscalRows.slice(-8)
        }).slice(0, 4000));
      if (String(fiscalReceipt.currency || '') !== 'USD' ||
          String(fiscalReceipt.sellerCurrency || '') !== String(transaction.sellerCurrencyCode || '') ||
          Math.abs(Number(fiscalReceipt.sellerTotalUsd) - sellerCreditUsd) > 0.05)
        throw new Error('SELLER_EXPORT_FISCAL_CURRENCY_NOT_RECONCILED:' + JSON.stringify({
          settlementId, sellerCurrency: transaction.sellerCurrencyCode,
          sellerCreditUsd, fiscalReceipt
        }).slice(0, 4000));
      close(Number(companyClearing.amount), sellerCreditUsd,
        'SELLER_COMPANY_CLEARING_USES_BANK_SETTLED_USD');


      const companyAccounts = g.Game.state.economy?.[seller]?.companyAccounts || {};
      const sellerCompany = companyAccounts[String(companyClearing.companyId)] || null;
      const companyCashFlowRows = Array.isArray(sellerCompany?.cashFlowEntries) ? sellerCompany.cashFlowEntries : [];
      const companySaleReceipt = companyCashFlowRows.find(row =>
        String(row.sourceId || '') === settlementId &&
        String(row.direction || '').toUpperCase() === 'CREDIT' &&
        String(row.category || '').toUpperCase() === 'SUPPLIER_SALE');
      if (!companySaleReceipt)
        throw new Error('SELLER_COMPANY_CASH_RECEIPT_MISSING:' + JSON.stringify({
          settlementId, companyId: companyClearing.companyId, companyCashFlowRows: companyCashFlowRows.slice(-8)
        }).slice(0, 4000));
      close(Number(companySaleReceipt.amount), Number(companyClearing.amount),
        'SELLER_COMPANY_CASH_RECEIPT_MATCHES_TREASURY_CLEARING');
      if (String(companySaleReceipt.currency || '') !== 'USD')
        throw new Error('SELLER_COMPANY_RECEIPT_CURRENCY_NOT_USD:' + JSON.stringify(companySaleReceipt));
      const companyWorkerCost = companyCashFlowRows.find(row =>
        String(row.sourceId || '') === settlementId &&
        String(row.direction || '').toUpperCase() === 'DEBIT' &&
        String(row.category || '').toUpperCase() === 'WORKER_INCOME');
      const companyTransportCost = companyCashFlowRows.find(row =>
        String(row.sourceId || '') === settlementId &&
        String(row.direction || '').toUpperCase() === 'DEBIT' &&
        String(row.category || '').toUpperCase() === 'TRANSPORT');
      if (!companyWorkerCost || !companyTransportCost ||
          String(companyWorkerCost.currency || '') !== 'USD' ||
          String(companyTransportCost.currency || '') !== 'USD')
        throw new Error('SELLER_COMPANY_OPERATING_ALLOCATIONS_NOT_USD:' + JSON.stringify({
          companyWorkerCost, companyTransportCost
        }).slice(0, 4000));
      close(Number(companySaleReceipt.amount), sellerCreditUsd,
        'SELLER_COMPANY_RECEIPT_MATCHES_BANK_USD_CREDIT');
      close(Number(companyWorkerCost.amount), sellerCreditUsd * 0.12,
        'SELLER_COMPANY_WORKER_ALLOCATION_USD');
      close(Number(companyTransportCost.amount), sellerCreditUsd * 0.05,
        'SELLER_COMPANY_TRANSPORT_ALLOCATION_USD');

      const sellerTreasuryExpectedUsd = sellerBeforeUsd + sellerCreditUsd -
        Number(companyClearing.amount) + Number(fiscalReceipt.total);
      close(sellerAfterUsd, sellerTreasuryExpectedUsd,
        'SELLER_TREASURY_AFTER_COMPANY_CLEARING_AND_EXPORT_FISCAL_RECEIPT');
      close(buyerAfterStock - buyerOpeningStock, quantity, 'BUYER_FINISHED_GOODS_RECEIPT', 1e-5);
      close(sellerBeforeStock - sellerAfterStock, quantity, 'SELLER_FINISHED_GOODS_DEBIT', 1e-5);

      const transactionTransfers = Array.isArray(transaction.batchTransfers) ? transaction.batchTransfers : [];
      const soldOutputBatch = transactionTransfers.some(row =>
        String(row.sourceBatchId || '') === production.outputBatchId ||
        (Array.isArray(row.sourceBatchIds) && row.sourceBatchIds.map(String).includes(production.outputBatchId)));
      const soldOriginBatch = transactionTransfers.some(row =>
        String(row.sourceBatchId || '') === production.originBatchId ||
        (Array.isArray(row.sourceBatchIds) && row.sourceBatchIds.map(String).includes(production.originBatchId)));
      if (!soldOutputBatch || !soldOriginBatch)
        throw new Error('TREASURY_TRANSACTION_LOST_MINE_TO_FACTORY_BATCH_LINEAGE:' + JSON.stringify({
          outputBatchId: production.outputBatchId, originBatchId: production.originBatchId,
          batchTransfers: transactionTransfers
        }).slice(0, 4500));

      const saleReport = {
        productId, quantity, unitPrice, offerId: chosenOffer.offerId, offerQuantity,
        offerSourceBatchIds: chosenOffer.sourceBatchIds || [],
        marketQuote: {
          status: quote.status, clearingPriceUsd: quote.clearingPriceUsd,
          matchedQuantity: quote.matchedQuantity, bestBidUsd: quote.bestBidUsd, bestAskUsd: quote.bestAskUsd
        },
        requestId, requestStatus: request.status, settlementId,
        treasuryTransaction: {
          transactionId: transaction.transactionId || transaction.id || settlementId,
          status: storedTransaction.status,
          buyerDebitUsd, buyerTariffRevenueUsd, buyerNetTreasuryDebitUsd, sellerCreditUsd,
          buyerTreasuryBeforeUsd: buyerBeforeUsd, buyerTreasuryAfterUsd: buyerAfterUsd,
          sellerTreasuryBeforeUsd: sellerBeforeUsd, sellerTreasuryAfterUsd: sellerAfterUsd
        },
        goodsLedger: {
          buyerBefore: buyerOpeningStock, buyerAfter: buyerAfterStock,
          sellerBefore: sellerBeforeStock, sellerAfter: sellerAfterStock,
          soldOutputBatchId: production.outputBatchId,
          transferredBatchCount: transactionTransfers.length,
          companyReceipt: companyClearing
        }
      };
      bank.prepareTradeSettlement = originalPrepareTradeSettlement;
      bank.cancelTradeSettlement = originalCancelTradeSettlement;
      g.removeEventListener('OMEGA_TRADE_SETTLEMENT_FAILED', onTradeSettlementFailed);
      g.__omegaMineMarketTreasuryRestoreScope?.();
      return saleReport;
    }, { setup, production, uiTradeOrder });

    const persistence = await page.evaluate(async ({ setup, production, sale }) => {
      const simulation = window.Omega.Simulation;
      const slot = 'OMEGA-MINE-MARKET-TREASURY-' + setup.seller + '-' + Date.now();
      console.log('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify({
        stage:'SAVE_SLOT_BEGIN',slot,turn:simulation.clock?.turn??null,
        seller:setup.seller,buyer:setup.buyer,settlementId:sale.settlementId
      }));
      const save = await simulation.saveSlot(slot);
      console.log('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify({
        stage:'SAVE_SLOT_COMPLETE',slot,saveStatus:save?.status||null,
        storage:save?.storage||null,compression:save?.compression||null,
        originalBytes:save?.originalBytes??null,storedBytes:save?.storedBytes??null
      }));
      if (!save || save.ok === false || String(save.status || '').toUpperCase() === 'FAILED')
        throw new Error('FULL_PIPELINE_SAVE_FAILED:' + JSON.stringify(save).slice(0, 1500));
      console.log('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify({stage:'LOAD_SLOT_BEGIN',slot}));
      const load = await simulation.loadSlot(slot);
      console.log('[OMEGA_MMT_E2E_STAGE]' + JSON.stringify({
        stage:'LOAD_SLOT_COMPLETE',slot,loadStatus:load?.status||null,
        loadIntegrity:simulation.lastLoadIntegrity||null
      }));
      if (!load || load.ok === false || String(load.status || '').toUpperCase() === 'FAILED')
        throw new Error('FULL_PIPELINE_LOAD_FAILED:' + JSON.stringify(load).slice(0, 1500));

      const stored = window.OmegaGovernmentBanking.getTransaction(sale.settlementId);
      const transaction = stored?.result || stored;
      const sellerResource = window.Game.state.resource?.[setup.seller];
      const buyerResource = window.Game.state.resource?.[setup.buyer];
      const savedOutput = (sellerResource?.batches || []).find(row => String(row.batchId) === production.outputBatchId);
      const savedOrigin = (sellerResource?.batches || []).find(row => String(row.batchId) === production.originBatchId);
      const buyerInventoryKey = Object.keys(buyerResource?.inventory || {}).find(key =>
        String(key).toLowerCase() === production.outputResourceId.toLowerCase());
      const buyerFinishedGoods = buyerInventoryKey === undefined ? 0 : Number(buyerResource.inventory[buyerInventoryKey]);
      if (String(stored?.status || transaction?.status || '').toUpperCase() !== 'SETTLED' ||
          !savedOutput || !savedOrigin || !(buyerFinishedGoods > 0))
        throw new Error('SAVE_LOAD_DID_NOT_RESTORE_THE_COMPLETED_PIPELINE:' + JSON.stringify({
          load, transaction: stored, savedOutput: !!savedOutput, savedOrigin: !!savedOrigin,
          buyerFinishedGoods
        }).slice(0, 3500));
      return {
        slot, saveStatus: save.status || 'COMPLETED', loadStatus: load.status || 'COMPLETED',
        loadIntegrity: simulation.lastLoadIntegrity || null,
        restoredSettlementStatus: stored.status || transaction.status,
        restoredMineBatchId: savedOrigin.batchId,
        restoredFinishedGoodsBatchId: savedOutput.batchId,
        restoredBuyerFinishedGoods: buyerFinishedGoods
      };
    }, { setup, production, sale });

    const finalizePhasePrefix = '[SAB34_PROGRESS] RESOURCE_ECONOMY_FINALIZE_PHASE ';
    const nationalDemandDetailPrefix = '[SAB34_PROGRESS] NATIONAL_DEMAND_DETAIL ';
    const nationalDemandDetails = stageTrace.flatMap((entry) => {
      if (!entry.startsWith(nationalDemandDetailPrefix)) return [];
      try {
        const row = JSON.parse(entry.slice(nationalDemandDetailPrefix.length));
        return [{
          countryId: String(row.countryId || ''),
          turn: Number(row.turn) || null,
          resourceCount: Number(row.resourceCount) || 0,
          setupMs: Number(row.setupMs) || 0,
          resourceLoopCpuMs: Number(row.resourceLoopCpuMs) || 0,
          resourceYieldMs: Number(row.resourceYieldMs) || 0,
          resourceYieldCount: Number(row.resourceYieldCount) || 0,
          inventoryDebitBatchCount: Number(row.inventoryDebitBatchCount) || 0,
          batchTransactionMs: Number(row.batchTransactionMs) || 0,
          totalBatchDebitMs: Number(row.totalBatchDebitMs) || 0,
          maxResourceRowMs: Number(row.maxResourceRowMs) || 0,
          maxResourceRowId: String(row.maxResourceRowId || ''),
          resourcePhaseMs: row.resourcePhaseMs || {},
          inventoryDebitCount: Number(row.inventoryDebitCount) || 0,
          unknownResourceRows: Number(row.unknownResourceRows) || 0,
          postLoopMs: Number(row.postLoopMs) || 0,
          publicationMs: Number(row.publicationMs) || 0,
          procurementMs: Number(row.procurementMs) || 0,
          telemetryPublicationMs: Number(row.telemetryPublicationMs) || 0,
          totalMs: Number(row.totalMs) || 0,
          indexLookups: row.indexLookups || {}
        }];
      } catch (_) { return []; }
    });
    const legacyTurnListeners = await page.evaluate(() =>
      (window.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__ || []).map(row => ({
        id: row.id, listenerName: row.listenerName,
        registrationScript: row.registrationScript || null,
        registrationStack: String(row.registrationStack || '').slice(0, 1800)
      }))
    ).catch(() => []);
    const finalizationPhases = stageTrace.flatMap((entry) => {
      if (!entry.startsWith(finalizePhasePrefix)) return [];
      try {
        const row = JSON.parse(entry.slice(finalizePhasePrefix.length));
        return [{
          turn: Number(row.turn) || null,
          countryId: String(row.countryId || ''),
          label: String(row.label || ''),
          status: String(row.status || ''),
          durationMs: Number(row.durationMs) || 0,
          error: row.error ? String(row.error) : null
        }];
      } catch (_) {
        return [];
      }
    });
    const turnTimingsWithFinalization = production.turnTimings.map((day) => ({
      ...day,
      finalizationPhases: finalizationPhases.filter((phase) =>
        phase.turn === Number(day.turn) &&
        phase.countryId.toUpperCase() === String(setup.seller).toUpperCase()
      )
    }));
    const report = {
      status: 'PASS',
      test: 'ONE_CHROMIUM_SESSION_MINE_FACTORY_MARKET_TREASURY',
      session: { id: setup.sessionId, seller: setup.seller, buyer: setup.buyer, currency: setup.currency },
      mine: {
        siteId: setup.selected.siteId, siteName: setup.selected.siteName,
        resourceId: setup.selected.resourceId, batchId: setup.originBatchId,
        quantity: setup.originQuantity, unit: setup.originUnit,
        pipelineStartStatus: setup.pipelineStartStatus
      },
      factory: {
        factoryId: production.factoryId, factoryType: production.factoryType,
        ownerCompanyId: production.factoryOwnerCompanyId,
        inputLots: production.relatedInputLotCount, outputBatchId: production.outputBatchId,
        outputResourceId: production.outputResourceId, outputQuantity: production.outputQuantity,
        processingStage: production.processingStage
      },
      logistics: { mineWarehouseReceipt: production.mineWarehouseReceipt, shipments: production.shipments },
      marketAndTreasury: sale,
      persistence,
      legacyTurnListeners,
      performance: {
        measurement: 'SIMULATION_ADVANCE_TURN_ONLY',
        note: 'Per-day wall time and Chromium long-task/long-animation-frame observations measured around each real advanceTurns(1) call; this pipeline run stops when the selected factory output is ready.',
        ...production.turnTimingSummary,
        nationalDemandDetails,
        nationalDemandDetailTotals: Object.values(nationalDemandDetails.reduce((totals, row) => {
          const key = 'all';
          const aggregate = totals[key] || (totals[key] = {
            resourceRows: 0, setupMs: 0, resourceLoopCpuMs: 0, resourceYieldMs: 0,
            resourceYieldCount: 0, inventoryDebitBatchCount: 0,
            batchTransactionMs: 0, totalBatchDebitMs: 0,
            maxResourceRowMs: 0, maxResourceRowId: '',
            inventoryDebitCount: 0, resourcePhaseMs: {
              baseline: 0, marketPrice: 0, demandFormula: 0,
              inventoryDebit: 0, inventoryRefresh: 0, summary: 0
            }, postLoopMs: 0,
            publicationMs: 0, procurementMs: 0, telemetryPublicationMs: 0, totalMs: 0
          });
          aggregate.resourceRows += row.resourceCount;
          aggregate.setupMs += row.setupMs;
          aggregate.resourceLoopCpuMs += row.resourceLoopCpuMs;
          aggregate.resourceYieldMs += row.resourceYieldMs;
          aggregate.resourceYieldCount += row.resourceYieldCount;
          aggregate.inventoryDebitBatchCount += row.inventoryDebitBatchCount;
          aggregate.batchTransactionMs += row.batchTransactionMs;
          aggregate.totalBatchDebitMs += row.totalBatchDebitMs;
          if (row.maxResourceRowMs > aggregate.maxResourceRowMs) {
            aggregate.maxResourceRowMs = row.maxResourceRowMs;
            aggregate.maxResourceRowId = row.maxResourceRowId;
          }
          aggregate.inventoryDebitCount += row.inventoryDebitCount;
          Object.keys(aggregate.resourcePhaseMs).forEach(key => {
            aggregate.resourcePhaseMs[key] += Number(row.resourcePhaseMs[key]) || 0;
          });
          aggregate.postLoopMs += row.postLoopMs;
          aggregate.publicationMs += row.publicationMs;
          aggregate.procurementMs += row.procurementMs;
          aggregate.telemetryPublicationMs += row.telemetryPublicationMs;
          aggregate.totalMs += row.totalMs;
          return totals;
        }, {})).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [
          key,
          typeof value === 'number' ? Number(value.toFixed(3)) :
            value && typeof value === 'object'
              ? Object.fromEntries(Object.entries(value).map(([nestedKey, nestedValue]) => [
                  nestedKey, typeof nestedValue === 'number' ? Number(nestedValue.toFixed(3)) : nestedValue
                ]))
              : value
        ]))),
        finalizationPhases,
        finalizationPhaseTotals: Object.values(finalizationPhases.reduce((totals, phase) => {
          const row = totals[phase.label] || (totals[phase.label] = {
            label: phase.label, totalDurationMs: 0, sampleCount: 0, maxDurationMs: 0
          });
          row.totalDurationMs += phase.durationMs;
          row.sampleCount += 1;
          row.maxDurationMs = Math.max(row.maxDurationMs, phase.durationMs);
          return totals;
        }, {})).map((row) => ({
          ...row,
          totalDurationMs: Number(row.totalDurationMs.toFixed(3)),
          averageDurationMs: Number((row.totalDurationMs / Math.max(1, row.sampleCount)).toFixed(3))
        })).sort((a, b) => b.totalDurationMs - a.totalDurationMs),
        turnTimings: turnTimingsWithFinalization
      }
    };
    await saveArtifact('omega-mine-factory-market-treasury-result.json', report);
    if (pageErrors.length) throw new Error('BROWSER_PAGE_ERRORS:' + pageErrors.slice(0, 8).join('\n'));
    t.diagnostic('Full pipeline completed in one Chromium context: ' + setup.seller + ' mine → ' +
      production.outputResourceId + ' → ' + setup.buyer + ' → Treasury.');
  } catch (error) {
    await page.evaluate(() => window.__omegaMineMarketTreasuryRestoreScope?.()).catch(() => {});
    const legacyTurnListeners = await page.evaluate(() =>
      Array.isArray(window.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__)
        ? window.__OMEGA_LEGACY_TURN_LISTENER_DIAGNOSTICS__.map(row => ({
            id: row.id, listenerName: row.listenerName,
            registrationScript: row.registrationScript || null,
            registrationStack: String(row.registrationStack || '').slice(0, 1800)
          }))
        : []
    ).catch(() => []);
    const participantTrace = await page.evaluate(() =>
      (window.__omegaMineMarketTreasuryParticipantTrace || []).slice(-160)
    ).catch(() => []);
    const resourceEconomyPhaseProfile = await page.evaluate(() =>
      window.__OMEGA_RESOURCE_ECONOMY_LAST_TURN_PROFILE || null
    ).catch(() => null);
    const diagnostic = {
      status: 'FAIL', error: String(error?.stack || error),
      details: error?.details || null, pageErrors,
      consoleErrors: consoleErrors.slice(-80),
      stageTrace: stageTrace.slice(-120),
      legacyTurnListeners,
      participantTrace,
      resourceEconomyPhaseProfile,
      setupSummary: setupSummaryForFailure,
      milestoneTrace: milestoneTrace.slice(-100),
      turnSnapshots: await page.evaluate(() =>
        window.__omegaMineMarketTreasuryTurnSnapshots || []
      ).catch(() => []),
      temporaryPipelineScope: await page.evaluate(() =>
        window.__omegaMineMarketTreasuryScopeDetails || null
      ).catch(() => null),
      extractionInventoryLotAudit: await page.evaluate(() =>
        window.__omegaMineMarketTreasuryExtractionLedgerAudit || []
      ).catch(() => []),
      deferredMarketRebuildCount: await page.evaluate(() =>
        window.__omegaMineMarketTreasuryDeferredMarketRebuilds?.() ?? null
      ).catch(() => null)
    };
    try {
      await mkdir(ARTIFACT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(ARTIFACT_DIR, 'omega-mine-factory-market-treasury-failure.png'),
        fullPage: true
      });
    } catch {}
    await saveArtifact('omega-mine-factory-market-treasury-failure.json', diagnostic).catch(() => {});
    throw error;
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await new Promise(resolve => host.server.close(resolve)).catch(() => {});
  }
});
