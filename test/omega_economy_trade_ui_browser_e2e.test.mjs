import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
  ['.mjs', 'application/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2']
]);

function startStaticServer() {
  const server = http.createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
      res.writeHead(405).end();
      return;
    }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname); }
    catch {
      res.writeHead(400).end();
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(ROOT, '.' + pathname);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(file, (statError, stat) => {
      if (statError || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME.get(path.extname(file).toLowerCase()) || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        server,
        origin: 'http://127.0.0.1:' + address.port,
        close: () => new Promise(done => {
          server.closeAllConnections?.();
          server.close(() => done());
        })
      });
    });
  });
}

test('real Chromium keeps all seven Trade & Commerce destinations available on every section', {
  timeout: 240000
}, async () => {
  const artifactDir = process.env.OMEGA_TRADE_UI_ARTIFACT_DIR || path.join(ROOT, 'test-results', 'omega-economy-trade-browser');
  fs.mkdirSync(artifactDir, { recursive: true });
  const server = await startStaticServer();
  let browser;
  const pageErrors = [];
  const consoleErrors = [];
  const result = { checks: [], pageErrors, consoleErrors, origin: server.origin };
  const check = (name, passed, detail) => {
    result.checks.push({ name, passed:!!passed, detail:detail || null });
    assert.ok(passed, name + (detail ? ': ' + detail : ''));
  };

  try {
    browser = await chromium.launch({
      headless:true,
      args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']
    });
    const context = await browser.newContext({
      viewport:{ width:1280, height:850 },
      serviceWorkers:'block'
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => pageErrors.push(String(error && error.stack || error)));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await page.route('**/*', route => {
      if (route.request().url().startsWith(server.origin)) return route.continue();
      return route.abort('blockedbyclient');
    });

    await page.goto(server.origin + '/', { waitUntil:'domcontentloaded', timeout:60000 });
    // Only the app shell and route integration are eager. Presentation modules
    // are intentionally loaded on demand by omega_ui_v2/module-loader.js.
    await page.waitForFunction(() =>
      !!window.OmegaUIV2App &&
      !!window.OmegaUIV2Integration &&
      typeof window.OmegaUIV2Integration.openRoute === 'function' &&
      !!window.OmegaUIV2ModuleLoader &&
      typeof window.OmegaUIV2ModuleLoader.loadForContext === 'function'
    , null, { timeout:30000 });

    const openedEconomy = await page.evaluate(() => {
      const country = 'BGD';
      window.OmegaMinistryViewCountry = country;
      if (window.OmegaCabinetUI) window.OmegaCabinetUI.activeCountry = country;
      if (window.CountryIOS) window.CountryIOS.activeCountry = country;
      if (window.Game) {
        window.Game.currentActiveCountry = country;
        window.Game.selectedCountryId = country;
      }
      return window.OmegaUIV2Integration.openRoute('economy');
    });
    check('production integration opens Economy', openedEconomy === true);
    await page.waitForFunction(() =>
      !!window.OmegaUIV2Economy &&
      typeof window.OmegaUIV2Economy.render === 'function',
    null, { timeout:30000 });
    const cabinet = page.locator('#cabinet-full-window');
    await cabinet.locator('[data-omega-v2-open-economic-ministry="trade"]').waitFor({ state:'visible', timeout:30000 });
    check('Economy renders the Trade & Commerce ministry gateway', await cabinet.locator('[data-omega-v2-open-economic-ministry="trade"]').count() === 1);

    const dashboard = cabinet.locator('[data-omega-economy-v3="true"]');
    await dashboard.waitFor({ state:'visible', timeout:30000 });
    check('Economy opens directly on the redesigned overview', await dashboard.count() === 1);
    const overviewText = await dashboard.innerText();
    check('Economy overview exposes national liquidity, trade, partners and investment',
      /Domestic currency/i.test(overviewText) &&
      /Foreign-exchange reserves/i.test(overviewText) &&
      /Total imports/i.test(overviewText) &&
      /Total exports/i.test(overviewText) &&
      /Largest import partner/i.test(overviewText) &&
      /Largest export partner/i.test(overviewText) &&
      /FOREIGN DIRECT INVESTMENT/i.test(overviewText));
    check('Economy overview has no chart or duplicate left-side section navigation',
      await dashboard.locator('canvas, svg.recharts-surface, [data-omega-v2-economy-tab], .omega-economy-v3-sidebar').count() === 0);
    check('Economy metric icons use the new dimensional SVG medallions',
      await dashboard.locator('.omega-economy-v3-icon-svg--3d').count() > 0);
    const readMetricFontEvidence = el => {
      const computed = window.getComputedStyle(el);
      const parent = el.parentElement;
      const matchingRule = '.omega-economy-v3 .omega-economy-v3-metric-head > .omega-economy-v3-metric-label';
      const loadedRules = [];
      const matchedRuleFontSizes = [];
      function visitRules(rules) {
        for (const rule of Array.from(rules || [])) {
          if (rule.cssRules) {
            const active = !rule.conditionText || window.matchMedia(rule.conditionText).matches;
            if (active) visitRules(rule.cssRules);
          } else if (rule.selectorText) {
            let selectorMatches = false;
            try { selectorMatches = el.matches(rule.selectorText); } catch (_) {}
            if (selectorMatches) {
              const fontSize = rule.style && rule.style.getPropertyValue('font-size');
              if (fontSize) matchedRuleFontSizes.push({
                selector:rule.selectorText,
                fontSize,
                important:rule.style.getPropertyPriority('font-size') === 'important'
              });
            }
            if (String(rule.cssText || '').includes('omega-economy-v3-metric-label')) loadedRules.push({
              selector:rule.selectorText,
              cssText:rule.cssText
            });
          }
        }
      }
      for (const sheet of Array.from(document.styleSheets)) {
        try { visitRules(sheet.cssRules || []); } catch (_) {}
      }
      // Some headless Chromium builds can return an empty computed-style value
      // for this detached presentation wrapper even though the metric declares an
      // explicit inline font size. Preserve that browser evidence as the final fallback.
      const computedProperty = computed.getPropertyValue('font-size') || computed.fontSize ||
        el.style.getPropertyValue('font-size') || '';
      const cssomFallback = matchedRuleFontSizes.length
        ? matchedRuleFontSizes[matchedRuleFontSizes.length - 1].fontSize : '';
      return {
        computedFontSize:computedProperty || null,
        matchedRuleFontSize:cssomFallback || null,
        matchedRuleFontSizes,
        inlineFontSize:el.style.fontSize || null,
        className:el.className || null,
        parentFontSize:parent ? window.getComputedStyle(parent).getPropertyValue('font-size') : null,
        rootFontSize:window.getComputedStyle(document.documentElement).getPropertyValue('font-size'),
        matchesReadabilityRule:el.matches(matchingRule),
        stylesheets:Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(link => ({
          href:link.getAttribute('href'), loaded:!!link.sheet
        })),
        loadedMetricRules:loadedRules
      };
    };
    const labelMetrics = await dashboard.locator('.omega-economy-v3-metric-label').first().evaluate(readMetricFontEvidence);
    const measuredLabelFontSize = Number.parseFloat(labelMetrics.computedFontSize || labelMetrics.matchedRuleFontSize || '');
    check('Economy metric labels meet the mobile readability floor',
      Number.isFinite(measuredLabelFontSize) && measuredLabelFontSize >= 9 &&
        labelMetrics.matchesReadabilityRule, JSON.stringify(labelMetrics));
    await page.setViewportSize({ width:360, height:800 });
    const mobileLabelMetrics = await dashboard.locator('.omega-economy-v3-metric-label').first().evaluate(readMetricFontEvidence);
    const mobileLabelFontSize = Number.parseFloat(mobileLabelMetrics.computedFontSize || mobileLabelMetrics.matchedRuleFontSize || '');
    check('Economy metric labels remain readable at 360px',
      Number.isFinite(mobileLabelFontSize) && mobileLabelFontSize >= 9 &&
        mobileLabelMetrics.matchesReadabilityRule, JSON.stringify(mobileLabelMetrics));
    const mobileWidth = await dashboard.evaluate(el => ({ client:el.clientWidth, scroll:el.scrollWidth }));
    check('Economy overview has no horizontal overflow at 360px',
      mobileWidth.scroll <= mobileWidth.client + 1, JSON.stringify(mobileWidth));
    await page.setViewportSize({ width:1280, height:850 });

    await cabinet.locator('[data-omega-v2-open-economic-ministry="trade"]').click();
    await page.waitForFunction(() =>
      !!window.OmegaUIV2Government &&
      typeof window.OmegaUIV2Government.render === 'function' &&
      !!window.OmegaUIV2MinistryDetail &&
      typeof window.OmegaUIV2MinistryDetail.render === 'function',
    null, { timeout:30000 });
    await page.waitForFunction(() => {
      const root = document.getElementById('cabinet-full-window');
      const main = root?.querySelector('[data-omega-v2-main]');
      return root?.getAttribute('data-omega-v2-route') === 'ministry-detail' &&
        root.__omegaUIV2State?.ministryId === 'trade' &&
        !!main?.querySelector('[data-omega-trade-overview="true"]');
    }, null, { timeout:30000 });
    const main = cabinet.locator('[data-omega-v2-main]');
    const tradeText = await main.innerText();
    check('Trade & Commerce overview is visible', /TRADE & COMMERCE/i.test(tradeText) && /National trade overview/i.test(tradeText));

    const seededIntent = await page.evaluate(() => {
      const state = (window.Game && window.Game.state) || window.gameState;
      if (!state) throw new Error('GAME_STATE_UNAVAILABLE_FOR_NATIONAL_INTENT_E2E');
      state.trade = state.trade && typeof state.trade === 'object' ? state.trade : {};
      const playerCountryId = String(
        state.simulation && state.simulation.session && state.simulation.session.playerCountryId ||
        state.simulation && state.simulation.playerCountryId || state.playerCountryId || ''
      ).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(playerCountryId)) throw new Error('PLAYER_COUNTRY_ID_UNAVAILABLE_FOR_NATIONAL_INTENT_E2E');
      const npcIds = ['CAN','MEX','AUS','JPN','ZAF'].filter(id => id !== playerCountryId).slice(0,2);
      const turn = Number(state.simulation && state.simulation.turn) || 1;
      state.trade[npcIds[0]] = Object.assign({}, state.trade[npcIds[0]] || {}, {
        autonomousNationalTradeDecision:{
          schemaVersion:'1.0.0',countryId:npcIds[0],revision:1,lastProcessedTurn:turn,phase:'PLAN',
          plan:{createdTurn:turn,candidates:[
            {direction:'EXPORT',targetCountryId:null,resourceId:'iron_ore',
              quantityPerDelivery:37,unitPrice:12,priorityScore:99,unit:'t',
              source:'NATIONAL_DEMAND_RUNTIME',evidence:{publication:'READ_ONLY_NATIONAL_INTENT'}},
            {direction:'EXPORT',targetCountryId:null,resourceId:'coal',
              quantityPerDelivery:19,unitPrice:8,priorityScore:98,unit:'t',
              source:'NATIONAL_DEMAND_RUNTIME',evidence:{publication:'READ_ONLY_NATIONAL_INTENT'}},
            {direction:'IMPORT',targetCountryId:playerCountryId,resourceId:'coal',
              quantityPerDelivery:11,unitPrice:7,priorityScore:97,unit:'t',
              source:'NATIONAL_DEMAND_RUNTIME',evidence:{publication:'READ_ONLY_NATIONAL_INTENT'}},
            {direction:'EXPORT',targetCountryId:null,resourceId:'copper_ore',
              quantityPerDelivery:90,unitPrice:99,priorityScore:100,unit:'t',
              source:'NATIONAL_DEMAND_RUNTIME',evidence:{publication:'READ_ONLY_NATIONAL_INTENT'}},
            {direction:'EXPORT',targetCountryId:null,resourceId:'nickel',
              quantityPerDelivery:90,unitPrice:99,priorityScore:100,unit:'t',
              source:'SUSTAINABLE_NATURAL_RESOURCE_PRODUCTION',
              contractPurpose:'STRUCTURAL_RESOURCE_SUPPLY',
              evidence:{rawResourceIdentity:'REGISTERED',supplierSurplus:'OBSERVED'}}
          ]}
        }
      });
      state.trade[npcIds[0]].bilateralContracts = [{
        contractId:'E2E-ACTIVE-COAL-COVERAGE',
        partnerCountryId:npcIds[1],
        resourceId:'copper_ore',
        status:'ACTIVE',
        role:'SELLER'
      }];
      state.trade[npcIds[1]] = Object.assign({}, state.trade[npcIds[1]] || {}, {
        autonomousNationalTradeDecision:{
          schemaVersion:'1.0.0',countryId:npcIds[1],revision:1,lastProcessedTurn:turn,phase:'PLAN',
          plan:{createdTurn:turn,candidates:[{
            direction:'IMPORT',targetCountryId:playerCountryId,resourceId:'aragonite',
            quantityPerDelivery:24,unitPrice:10,priorityScore:96,unit:'t',
            source:'NATIONAL_DEMAND_RUNTIME',evidence:{publication:'READ_ONLY_NATIONAL_INTENT'}
          }]}
        }
      });
      return {playerCountryId,npcIds};
    });

    const nav = page.locator('#cabinet-full-window [data-omega-v2-main] [data-omega-trade-command-nav]');
    const expectedRouteOrder = ['overview','commodities','settlement','reports','transactions','black-market','negotiate'];
    const navRouteOrder = () => nav.locator('.omega-trade-command-button').evaluateAll(buttons =>
      buttons.map(button => button.getAttribute('data-omega-trade-route')));
    const actionSelectors = [
      { name:'Commodity Market', route:'commodities', selector:'[data-omega-trade-route="commodities"]', section:'market', tab:'commodities', host:'[data-omega-v2-trade-market-host]', heading:'Market Commodities' },
      { name:'Black Market', route:'black-market', selector:'[data-omega-trade-route="black-market"]', section:'market', tab:'black-market', host:'[data-omega-v2-black-market-host]', heading:'Black Market' },
      { name:'Transactions', route:'transactions', selector:'[data-omega-trade-route="transactions"]', section:'market', tab:'transactions', host:'[data-omega-v2-trade-market-host]', heading:'Market Transactions' },
      { name:'Trade Settlement', route:'settlement', selector:'[data-omega-trade-route="settlement"]', section:'settlement', tab:null, host:'.omega-trade-settlement', heading:'Trade Settlement' },
      { name:'Trade Reports', route:'reports', selector:'[data-omega-trade-route="reports"]', section:'reports', tab:null, host:'[data-omega-trade-report-country]', heading:'National Trade Report' },
      { name:'Overview', route:'overview', selector:'[data-omega-trade-route="overview"]', section:'dashboard', tab:null, host:'[data-omega-trade-overview="true"]', heading:'National trade overview' },
      { name:'Bilateral Trade Negotiation', route:'negotiate', selector:'[data-omega-trade-route="negotiate"]', section:'market', tab:'negotiate', host:'[data-omega-v2-trade-market-host]', heading:'Negotiation workspace' }
    ];

    check('the seven upper navigation destinations appear in the requested fixed order',
      JSON.stringify(await navRouteOrder()) === JSON.stringify(expectedRouteOrder));
    check('the bottom TRADE OPERATIONS action block is removed',
      !/04 \/ TRADE OPERATIONS/.test(await main.innerText()));

    for (const action of actionSelectors) {
      const button = nav.locator(action.selector);
      await button.waitFor({ state:'visible', timeout:15000 });
      check(action.name + ' remains available in the persistent navigation', await button.count() === 1);
      await button.click();
      await page.waitForFunction(({ section, tab }) => {
        const currentMain = document.querySelector('#cabinet-full-window [data-omega-v2-main]');
        const options = currentMain?.__omegaV2MinistryDetailOptions;
        return options?.ministryId === 'trade' &&
          options?.section === section &&
          (tab === null || options?.marketTab === tab);
      }, { section:action.section, tab:action.tab }, { timeout:25000 });
      await nav.waitFor({ state:'visible', timeout:15000 });
      const actualRouteOrder = await navRouteOrder();
      check(action.name + ' keeps the same navigation and order',
        await nav.locator('.omega-trade-command-button').count() === 7 &&
        JSON.stringify(actualRouteOrder) === JSON.stringify(expectedRouteOrder),
        JSON.stringify(actualRouteOrder));
      check(action.name + ' is marked active', await nav.locator(action.selector).getAttribute('aria-current') === 'page');
      if (action.name === 'Overview') {
        check('Overview screen returns to the selected-country trade dashboard', (await main.innerText()).includes(action.heading));
      } else {
        await main.locator(action.host).waitFor({ state:'attached', timeout:15000 });
        check(action.name + ' opens its existing screen', await main.locator(action.host).count() > 0);
        check(action.name + ' shows its existing screen heading', (await main.innerText()).includes(action.heading));
        if (action.name === 'Commodity Market') {
          const intentions = main.locator('[data-market-intentions="true"]');
          await intentions.waitFor({state:'visible',timeout:15000});
          const intentText = await intentions.innerText();
          check('Commodity Market opens directly on saved country EOI requests',
            /Country Trade EOI Requests/i.test(intentText));
          check('only published EOI candidates are displayed; structural contract sourcing is excluded',
            /SELL OFFER/i.test(intentText) && /BUY REQUEST/i.test(intentText) &&
            await intentions.locator('.omega-market-intent-flag').count() === 4 &&
            await intentions.locator('[data-market-intent-response]').count() === 4 &&
            await intentions.locator('[data-intent-resource="copper_ore"]').count() === 0 &&
            await intentions.locator('[data-intent-resource="nickel"]').count() === 0);
          const postMacroRefresh = await page.evaluate(countryId => {
            const state = (window.Game && window.Game.state) || window.gameState;
            const checkpoint = state.trade?.[countryId]?.autonomousNationalTradeDecision;
            if (!checkpoint?.plan || !Array.isArray(checkpoint.plan.candidates)) {
              throw new Error('NPC_EOI_CHECKPOINT_UNAVAILABLE_FOR_REFRESH_E2E');
            }
            const nextTurn = (Number(state.simulation?.turn) || 0) + 1;
            checkpoint.plan.publicIntents = checkpoint.plan.candidates.map(row =>
              row.resourceId === 'coal' && row.direction === 'EXPORT'
                ? Object.assign({}, row, { quantityPerDelivery:20 }) : Object.assign({}, row));
            checkpoint.plan.publicIntentsUpdatedTurn = nextTurn;
            state.simulation.turn = nextTurn;
            window.dispatchEvent(new CustomEvent('OMEGA_NPC_WORLD_MACRO_REFRESH_READY', {
              detail:{turn:nextTurn,status:'COMPLETED',processedCountries:1,
                tradeIntents:{refreshedCountries:1,rowsPublished:4}}
            }));
            return {countryId,turn:nextTurn};
          }, seededIntent.npcIds[0]);
          await page.waitForFunction(({countryId,turn}) => {
            const panel = document.querySelector('[data-market-intentions="true"]');
            const turnLabel = panel?.querySelector('.omega-market-intentions-turn')?.textContent || '';
            const row = panel?.querySelector('[data-intent-country="' + countryId +
              '"][data-intent-resource="coal"][data-intent-direction="EXPORT"]');
            return turnLabel.includes('TURN ' + turn) && !!row && /20/.test(row.textContent || '');
          }, postMacroRefresh, {timeout:10000});
          check('open Country Intentions re-renders the new saved EOI after NPC macro completion',
            (await intentions.innerText()).includes('TURN ' + postMacroRefresh.turn) &&
            /20/.test(await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] +
              '"][data-intent-resource="coal"][data-intent-direction="EXPORT"]').innerText()));
          check('three independent filters are present and resource choices come only from public EOI rows',
            await intentions.locator('[data-market-intent-filter="country"]').count() === 1 &&
            await intentions.locator('[data-market-intent-filter="resource"]').count() === 1 &&
            await intentions.locator('[data-market-intent-filter="direction"]').count() === 1 &&
            await intentions.locator('[data-market-intent-filter="resource"] option[value="copper_ore"]').count() === 0 &&
            await intentions.locator('[data-market-intent-filter="resource"] option[value="nickel"]').count() === 0);
          const countryFilter = intentions.locator('[data-market-intent-filter="country"]');
          const resourceFilter = intentions.locator('[data-market-intent-filter="resource"]');
          const directionFilter = intentions.locator('[data-market-intent-filter="direction"]');
          check('request-side filter remains locked until a resource is chosen',
            await directionFilter.isDisabled());
          await countryFilter.selectOption(seededIntent.npcIds[0]);
          await page.waitForFunction(country => {
            const panel = document.querySelector('[data-market-intentions="true"]');
            return panel && panel.querySelectorAll('[data-market-intent-response]').length === 3 &&
              panel.querySelector('[data-market-intent-filter="direction"]')?.disabled === true;
          }, seededIntent.npcIds[0], {timeout:10000});
          const countryOnlyText = await intentions.innerText();
          check('country-only filter shows all the selected country requests, across products and both directions',
            await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"]').count() === 3 &&
            await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"] .omega-market-intent-badge.is-buy').count() === 1 &&
            await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"] .omega-market-intent-badge.is-sell').count() === 2 &&
            await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"][data-intent-resource="coal"] .omega-market-intent-product strong').count() === 2 &&
            await intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"][data-intent-resource="iron_ore"] .omega-market-intent-product strong').count() === 1);
          await resourceFilter.selectOption('coal');
          await page.waitForFunction(() => document.querySelectorAll(
            '[data-market-intentions="true"] [data-market-intent-response]').length === 2, null, {timeout:10000});
          const countryResourceText = await intentions.innerText();
          check('country plus resource filter retains both buy and sell requests for that resource',
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-buy').count() === 1 &&
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-sell').count() === 1 &&
            await intentions.locator('[data-market-intent-response]').count() === 2);
          await countryFilter.selectOption('');
          await page.waitForFunction(() => {
            const panel = document.querySelector('[data-market-intentions="true"]');
            return panel && panel.querySelectorAll('[data-market-intent-response]').length === 0 &&
              /Choose Buying requests or Selling offers/.test(panel.innerText);
          }, null, {timeout:10000});
          check('resource-only filter requires an explicit buy or sell direction',
            (await intentions.innerText()).includes('Choose Buying or Selling') &&
            await directionFilter.isEnabled());
          await directionFilter.selectOption('SELL');
          await page.waitForFunction(() => document.querySelectorAll(
            '[data-market-intentions="true"] [data-market-intent-response]').length === 1, null, {timeout:10000});
          check('resource-only plus Sell shows only offers for that selected resource',
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-sell').count() === 1 &&
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-buy').count() === 0);
          await directionFilter.selectOption('BUY');
          await page.waitForFunction(() => document.querySelectorAll(
            '[data-market-intentions="true"] [data-market-intent-response]').length === 1, null, {timeout:10000});
          check('resource-only plus Buy shows only requests to import that selected resource',
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-buy').count() === 1 &&
            await intentions.locator('[data-intent-resource="coal"] .omega-market-intent-badge.is-sell').count() === 0);
          await resourceFilter.selectOption('');
          await page.waitForFunction(() => {
            const panel = document.querySelector('[data-market-intentions="true"]');
            return panel && panel.querySelector('[data-market-intent-filter="direction"]')?.disabled === true &&
              panel.querySelectorAll('[data-market-intent-response]').length === 4;
          }, null, {timeout:10000});
          check('clearing the resource resets the side filter and locks it again',
            await directionFilter.isDisabled());
          await page.waitForFunction(() => document.querySelectorAll(
            '[data-market-intentions="true"] [data-market-intent-response]').length === 4, null, {timeout:10000});
          check('clearing filters restores the complete public EOI feed',
            await intentions.locator('[data-market-intent-response]').count() === 4);

          await page.evaluate(() => {
            const original = window.OmegaBilateralTradeAgreementV1 || window.Omega && window.Omega.BilateralTradeAgreementV1;
            window.__omegaOriginalBilateralIntentApi = original;
            window.__omegaIntentResponseCalls = [];
            const stub = Object.assign({}, original, {
              syncMarket(player, npc) {
                window.__omegaIntentResponseCalls.push({kind:'sync',player,npc});
                return {accepted:true,report:{status:'CURRENT'}};
              },
              createProposal(player,payload) {
                const proposalId='E2E-NATIONAL-INTENT-PROPOSAL-'+(window.__omegaIntentResponseCalls.filter(row=>row.kind==='proposal').length+1);
                window.__omegaIntentResponseCalls.push({kind:'proposal',player,payload,proposalId});
                return {accepted:true,proposal:{proposalId}};
              }
            });
            window.OmegaBilateralTradeAgreementV1 = stub;
            if (window.Omega) window.Omega.BilateralTradeAgreementV1 = stub;
          });
          const firstIntent = intentions.locator('[data-intent-country="' + seededIntent.npcIds[0] + '"][data-intent-resource="iron_ore"]');
          const firstIntentText = await firstIntent.innerText();
          check('NPC export EOI shows the NPC seller and one total amount (without a duplicate unit-price field)',
            firstIntentText.includes('37') && firstIntentText.includes('444') &&
            await firstIntent.locator('.omega-market-intent-flag').count() === 1 &&
            await firstIntent.locator('[data-market-intent-response]').getAttribute('data-market-intent-seller-country') === seededIntent.npcIds[0] &&
            await firstIntent.locator('.omega-market-intent-product strong').innerText() === 'Iron Ore');
          await firstIntent.locator('[data-market-intent-response]').click();
          const negotiation = main.locator('[data-market-negotiation="true"]');
          await negotiation.waitFor({state:'visible',timeout:15000});
          const firstForm = negotiation.locator('form[data-market-negotiation-form]');
          const currencyChoices = firstForm.locator('[data-market-currency-mode]');
          check('Negotiation exposes International, Buyer and Seller currency choices',
            await currencyChoices.count() === 3 &&
            await currencyChoices.nth(0).innerText().then(text => /USD/.test(text)) &&
            await currencyChoices.nth(1).innerText().then(text => /BUYER/.test(text)) &&
            await currencyChoices.nth(2).innerText().then(text => /SELLER/.test(text)));
          const firstDraft = await firstForm.evaluate(form => ({
            country:form.elements.targetCountryId.value,
            direction:form.elements.direction.value,
            product:form.elements.resourceId.value,
            quantity:form.elements.quantityPerDelivery.value,
            totalOffer:form.elements.totalOffer.value,
            sellerRate:Number(form.getAttribute('data-market-seller-live-rate'))
          }));
          const noCallsBeforeSubmit = await page.evaluate(() => window.__omegaIntentResponseCalls);
          check('Negotiate opens a seller-identified, prefilled import workspace without sending a proposal',
            firstDraft.country === seededIntent.npcIds[0] &&
            firstDraft.direction === 'IMPORT' &&
            firstDraft.product === 'iron_ore' &&
            Number(firstDraft.quantity) === 37 &&
            firstDraft.sellerRate > 0 &&
            Math.abs(Number(firstDraft.totalOffer) - 444 / firstDraft.sellerRate) < 0.001 &&
            noCallsBeforeSubmit.length === 0,
            JSON.stringify({draft:firstDraft,calls:noCallsBeforeSubmit}));
          const referenceTotalOffer = Number(firstDraft.totalOffer);
          await firstForm.locator('input[name="totalOffer"]').fill(String(referenceTotalOffer * 0.8));
          const directPriceReduction = await firstForm.locator('[data-market-price-reduction-label]').innerText();
          const directPriceSaving = await firstForm.locator('[data-market-price-savings]').innerText();
          check('typing a lower price calculates the reduced percentage and saved amount live',
            /Reduction 20\.00%/.test(directPriceReduction) && directPriceSaving.trim().length > 0,
            JSON.stringify({directPriceReduction,directPriceSaving}));
          await firstForm.locator('input[name="priceReductionPct"]').evaluate(input => {
            input.value='10';input.dispatchEvent(new Event('input',{bubbles:true}));
          });
          const sliderOffer = await firstForm.locator('input[name="totalOffer"]').inputValue();
          const sliderSaving = await firstForm.locator('[data-market-price-savings]').innerText();
          check('changing the percentage slider recalculates the player offer and savings',
            Math.abs(Number(sliderOffer)-referenceTotalOffer*0.9)<0.001 && sliderSaving.trim().length > 0,
            JSON.stringify({sliderOffer,sliderSaving}));
          const beforeExample = await firstForm.evaluate(form => ({
            quantity:form.elements.quantityPerDelivery.value,
            referenceUnit:form.getAttribute('data-market-reference-unit-price'),
            totalOffer:form.elements.totalOffer.value,
            reduction:form.elements.priceReductionPct.value
          }));
          await firstForm.evaluate(form => {
            form.elements.quantityPerDelivery.value='1';
            form.setAttribute('data-market-quantity','1');
            form.setAttribute('data-market-reference-unit-price','5800000');
            form.elements.totalOffer.value='5400000';
            form.elements.totalOffer.dispatchEvent(new Event('input',{bubbles:true}));
          });
          const exampleReduction = await firstForm.locator('[data-market-price-reduction-label]').innerText();
          const exampleSaving = await firstForm.locator('[data-market-price-savings]').innerText();
          check('5.8 million reduced to 5.4 million shows a 6.90% reduction and 400,000 saved',
            /Reduction 6\.90%/.test(exampleReduction) && /400/.test(exampleSaving),
            JSON.stringify({exampleReduction,exampleSaving}));
          await firstForm.evaluate((form,before) => {
            form.elements.quantityPerDelivery.value=before.quantity;
            form.elements.priceReductionPct.value=before.reduction;
            form.setAttribute('data-market-quantity',before.quantity);
            form.setAttribute('data-market-reference-unit-price',before.referenceUnit);
            form.elements.totalOffer.value=before.totalOffer;
            form.elements.totalOffer.dispatchEvent(new Event('input',{bubbles:true}));
          }, beforeExample);
          await firstForm.locator('input[name="totalOffer"]').fill('13');
          await firstForm.locator('button[type="submit"]').click();
          await page.waitForFunction(() => /E2E-NATIONAL-INTENT-PROPOSAL-1/.test(
            document.querySelector('[data-market-negotiation="true"]')?.innerText || ''
          ), null, {timeout:10000});
          const firstResponseCalls = await page.evaluate(() => window.__omegaIntentResponseCalls);
          const firstProposal = firstResponseCalls.find(row => row.kind === 'proposal');
          check('the import proposal is submitted only after the player enters the NPC seller price',
            !!firstProposal && firstProposal.player === seededIntent.playerCountryId &&
            firstProposal.payload.targetCountryId === seededIntent.npcIds[0] &&
            firstProposal.payload.direction === 'IMPORT' &&
            firstProposal.payload.resourceId === 'iron_ore' &&
            firstProposal.payload.quantityPerDelivery === 37 &&
            Math.abs(firstProposal.payload.unitPrice - (13 * firstDraft.sellerRate / 37)) < 0.001 &&
            firstResponseCalls.some(row => row.kind === 'sync'),
            JSON.stringify({player:seededIntent.playerCountryId,npc:seededIntent.npcIds[0],calls:firstResponseCalls}));

          await main.locator('[data-market-view="intentions"]').click();
          const refreshedIntentions = main.locator('[data-market-intentions="true"]');
          await refreshedIntentions.waitFor({state:'visible',timeout:15000});
          const secondIntent = refreshedIntentions.locator('[data-intent-country="' + seededIntent.npcIds[1] + '"][data-intent-resource="aragonite"]');
          const secondIntentText = await secondIntent.innerText();
          check('NPC import EOI shows the player as prospective seller, quantity and one total amount',
            secondIntentText.includes('24') && secondIntentText.includes('240') &&
            await secondIntent.locator('.omega-market-intent-total').count() === 1 &&
            await secondIntent.locator('[data-market-intent-response]').getAttribute('data-market-intent-seller-country') === seededIntent.playerCountryId);
          await secondIntent.locator('[data-market-intent-response]').click();
          const secondForm = main.locator('[data-market-negotiation="true"] form[data-market-negotiation-form]');
          await secondForm.waitFor({state:'visible',timeout:15000});
          const secondDraft = await secondForm.evaluate(form => ({
            country:form.elements.targetCountryId.value,
            direction:form.elements.direction.value,
            product:form.elements.resourceId.value,
            quantity:form.elements.quantityPerDelivery.value,
            totalOffer:form.elements.totalOffer.value,
            sellerRate:Number(form.getAttribute('data-market-seller-live-rate'))
          }));
          check('Negotiate opens a prefilled export form for an NPC import request',
            secondDraft.country === seededIntent.npcIds[1] &&
            secondDraft.direction === 'EXPORT' &&
            secondDraft.product === 'aragonite' &&
            Number(secondDraft.quantity) === 24 &&
            secondDraft.sellerRate > 0 &&
            Math.abs(Number(secondDraft.totalOffer) - 240 / secondDraft.sellerRate) < 0.001,
            JSON.stringify(secondDraft));
          await secondForm.locator('input[name="totalOffer"]').fill('11');
          await secondForm.locator('button[type="submit"]').click();
          await page.waitForFunction(() => /E2E-NATIONAL-INTENT-PROPOSAL-2/.test(
            document.querySelector('[data-market-negotiation="true"]')?.innerText || ''
          ), null, {timeout:10000});
          const allResponseCalls = await page.evaluate(() => window.__omegaIntentResponseCalls);
          const secondProposal = allResponseCalls.filter(row => row.kind === 'proposal')[1];
          check('the export proposal keeps the NPC buyer and the player-entered unit price',
            !!secondProposal && secondProposal.payload.targetCountryId === seededIntent.npcIds[1] &&
            secondProposal.payload.direction === 'EXPORT' &&
            secondProposal.payload.resourceId === 'aragonite' &&
            secondProposal.payload.quantityPerDelivery === 24 &&
            Math.abs(secondProposal.payload.unitPrice - (11 * secondDraft.sellerRate / 24)) < 0.001,
            JSON.stringify({player:seededIntent.playerCountryId,npc:seededIntent.npcIds[1],calls:allResponseCalls}));

          await page.evaluate(() => {
            const original = window.__omegaOriginalBilateralIntentApi;
            window.OmegaBilateralTradeAgreementV1 = original;
            if (window.Omega) window.Omega.BilateralTradeAgreementV1 = original;
          });
        }
      }
      if (action.name === 'Trade Settlement') {
        const importsTab = main.locator('[data-omega-v2-trade-settlement-tab="imports"]');
        const exportsTab = main.locator('[data-omega-v2-trade-settlement-tab="exports"]');
        check('Trade Settlement opens with Imports selected by default',
          await importsTab.getAttribute('aria-selected') === 'true' &&
          await exportsTab.getAttribute('aria-selected') === 'false');
        await exportsTab.click();
        await page.waitForFunction(() =>
          document.querySelector('#cabinet-full-window [data-omega-v2-main]')?.__omegaV2MinistryDetailOptions?.settlementTab === 'exports',
          null, { timeout:15000 });
        check('Export tab replaces the primary Import list instead of showing both at once',
          await exportsTab.getAttribute('aria-selected') === 'true' &&
          await main.locator('[data-omega-trade-primary-list="exports"]').count() === 1 &&
          await main.locator('[data-omega-trade-primary-list="imports"]').count() === 0);
        await importsTab.click();
        await page.waitForFunction(() =>
          document.querySelector('#cabinet-full-window [data-omega-v2-main]')?.__omegaV2MinistryDetailOptions?.settlementTab === 'imports',
          null, { timeout:15000 });
        check('player can return to Imports without leaving Trade Settlement',
          await importsTab.getAttribute('aria-selected') === 'true' &&
          await main.locator('[data-omega-trade-primary-list="imports"]').count() === 1);
      }
    }

    await page.setViewportSize({ width:360, height:800 });
    const navWidth = await nav.evaluate(el => ({ client:el.clientWidth, scroll:el.scrollWidth }));
    check('the seven-destination command deck fits a 360px mobile screen without horizontal overflow',
      navWidth.scroll <= navWidth.client + 1, JSON.stringify(navWidth));
    check('the command deck remains compact on mobile',
      Number.parseFloat(await nav.locator('.omega-trade-command-button').first().evaluate(el => getComputedStyle(el).minHeight)) <= 60);
    await page.setViewportSize({ width:1280, height:850 });

    result.ok = true;
    fs.writeFileSync(path.join(artifactDir, 'trade-navigation-result.json'), JSON.stringify(result, null, 2));
  } catch (error) {
    result.ok = false;
    result.failure = String(error && error.stack || error);
    try {
      if (browser) {
        const pages = browser.contexts().flatMap(item => item.pages());
        if (pages[0]) await pages[0].screenshot({ path:path.join(artifactDir, 'trade-navigation-failure.png'), fullPage:true });
      }
    } catch (_) {}
    fs.writeFileSync(path.join(artifactDir, 'trade-navigation-result.json'), JSON.stringify(result, null, 2));
    throw error;
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
