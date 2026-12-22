import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const offlineShellCacheVersion = (source) => Number(source.match(/CACHE_NAME = "omega-offline-atlas-shell-v([0-9]+)"/)?.[1] || 0);

test('new UI loads its application-shell and SVG icon stylesheets while retired layout CSS remains inactive', () => {
  const html = read('index.html');
  const linkedStylesheets = [...html.matchAll(/<link\b(?=[^>]*rel=["']stylesheet["'])[^>]*href=["']([^"']+\.css)["'][^>]*>/gi)].map((m) => m[1]);
  assert.ok(linkedStylesheets.includes('leaflet.css'));
  assert.ok(linkedStylesheets.includes('style.css'));
  assert.ok(linkedStylesheets.includes('offline-hybrid-map.css'));
  assert.ok(linkedStylesheets.includes('omega_ui_v2/omega-ui-v2.css'));
  assert.ok(linkedStylesheets.includes('omega_icon_system_v1.css'), 'SVG icon sizing and sprite presentation must be active');
  for (const oldCss of ['omega_ui_interaction_fix_v2.css','omega_ui_visual_system_v1.css','omega_ui_system_redesign_v1.css','omega_ui_photo_asset_system_v1.css','omega_ui_button_system_v1.css']) {
    assert.equal(linkedStylesheets.includes(oldCss), false, oldCss + ' must not load from index.html');
    assert.ok(fs.existsSync(path.join(root, oldCss)), oldCss + ' must remain on disk');
  }
});

test('visual system uses stable surfaces and low-overhead rendering', () => {
  const css = read('omega_ui_visual_system_v1.css');
  for (const token of ['--ui-bg:', '--ui-surface:', '--ui-border:', '--ui-text:', '--ui-accent:']) {
    assert.ok(css.includes(token), `missing design token ${token}`);
  }
  assert.match(css, /backdrop-filter:none!important/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /\.res-chip-item\.selected/);
  assert.doesNotMatch(css, /\.res-chip-item:has\(/, 'must work on older Android WebView');
  assert.match(css, /#resource-filter-box\.hidden\{display:none!important;\}/);
});

test('resource selector uses consistent non-emoji symbols and selected-state classes', () => {
  const js = read('map-engine-2.js');
  const catalog = js.match(/Game\.Map\.resourceCatalog = \[([\s\S]*?)\n\];/);
  assert.ok(catalog, 'resource catalog must exist');
  const ids = [...catalog[1].matchAll(/id: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(ids.length, 20, 'all 20 resource filter categories must remain available');
  assert.equal(new Set(ids).size, ids.length, 'resource IDs must be unique');
  assert.match(catalog[1], /icon: 'Fe'/);
  assert.match(catalog[1], /icon: 'Au'/);
  assert.match(catalog[1], /icon: 'Si'/);
  assert.doesNotMatch(catalog[1], /icon: '[^']*[\u{1F000}-\u{1FAFF}]/u, 'catalog icons should use consistent text glyphs');
  assert.match(js, /class="omega-resource-glyph" data-resource="\$\{item\.id\}"/);
  assert.match(js, /class="omega-resource-glyph omega-resource-glyph--map"/);
  assert.match(js, /parentEl\.classList\.add\('selected'\)/);
  assert.match(js, /parentEl\.classList\.remove\('selected'\)/);
});

test('country-scoped city layer remains gated by country selection', () => {
  const js = read('map-engine-2.js');
  const start = js.indexOf('renderCountryHubs() {');
  assert.ok(start >= 0);
  const body = js.slice(start, js.indexOf('\n    },', start));
  assert.match(body, /const countryName = Game\.currentActiveCountry;/);
  assert.match(body, /if \(!countryName\) return/);
  assert.match(body, /registry\[countryId\]/);
  assert.match(body, /countryRuntime\.getCities\(countryName\)/);
  assert.match(body, /this\.resourceState && this\.resourceState\.enabled/);
  assert.match(js, /normalizedScope === 'WORLD'/);
  assert.match(js, /SELECT A COUNTRY FOR NATION SCOPE/);
  assert.match(js, /if \(scope === 'NATION' && !activeCountryRaw\)/);
  assert.doesNotMatch(js, /activeCountryNorm = normCountry\([^;]*'BANGLADESH'/);
});


test('health ministry logo fills the existing icon box, including already-mounted images', () => {
  const js = read('health-ministry-logo.js');
  assert.match(js, /objectFit:'fill'/);
  assert.match(js, /if \(existingImg\) \{/);
  assert.match(js, /width:'100%', height:'100%', minWidth:'0', minHeight:'0'/);
  assert.match(js, /maxWidth:'100%', maxHeight:'100%', objectFit:'fill'/);
  assert.match(js, /element\.replaceChildren\(makeLogo\(\)\)/);
});


test('button design has consistent tactical surfaces, clear states, and mobile-safe targets', () => {
  const css = read('omega_ui_visual_system_v1.css');
  for (const token of ['--ui-btn-bg:', '--ui-btn-border:', '--ui-btn-radius:', '--ui-btn-primary:']) {
    assert.ok(css.includes(token), `missing button design token ${token}`);
  }
  assert.match(css, /#ui-engine-root \.speed-controls \.speed-btn\.active/);
  assert.match(css, /#ui-engine-root \.icon-btn > \.omega-ui-icon/);
  assert.match(css, /min-height:36px!important/);
  assert.match(css, /\.access-card:focus-visible/);
  assert.match(css, /\.c-ministry-btn:focus-visible/);
  assert.match(css, /@media\(hover:hover\) and \(pointer:fine\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /#btn-ministry-dock:active:not\(:disabled\)/);
});

test('button polish preserves the low-end Android no-transition policy on touch devices', () => {
  const css = read('omega_ui_visual_system_v1.css');
  assert.match(css, /@media\(pointer:coarse\)/);
  assert.match(css, /#ui-engine-root \.icon-btn/);
  assert.match(css, /#resource-filter-box button,#omega-individual-resource-panel button,[\s\S]*?transition:none!important/);
});


test('parchment ministry cards omit efficiency badges and health logo fills only its own card', () => {
  const engine = read('ministry_engine.js');
  const css = read('style.css');
  const renderStart = engine.indexOf('data-ministry-id="${m.id}"');
  const renderEnd = engine.indexOf('this.initViewportScrollHandlers();', renderStart);
  assert.ok(renderStart >= 0 && renderEnd > renderStart, 'ministry card renderer must exist');
  assert.doesNotMatch(engine.slice(renderStart, renderEnd), /% EFF/, 'efficiency badge must not render on ministry cards');
  assert.match(css, /\.parchment-card-btn\[data-ministry-id="health_welfare"\] \.parchment-icon-box\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*width:\s*100%;[^}]*height:\s*100%/s);
  assert.match(css, /\.parchment-card-btn\[data-ministry-id="health_welfare"\] \.parchment-icon-box img\s*\{[^}]*object-fit:\s*fill/s);
});


test('unified visual system is the final offline-cached visual authority for the whole application', () => {
  const html = read('index.html');
  const css = read('omega_ui_unified_visual_system_v1.css');
  const serviceWorker = read('omega-offline-map-sw.js');
  const styleIndex = html.indexOf('href="omega_ui_unified_visual_system_v1.css"');
  const iconIndex = html.indexOf('href="omega_icon_system_v1.css"');
  assert.ok(styleIndex > iconIndex && iconIndex >= 0, 'the unified visual layer must load after every existing application stylesheet');
  assert.ok(serviceWorker.includes('"./omega_ui_unified_visual_system_v1.css"'), 'the unified visual layer must be available offline');
  assert.ok(offlineShellCacheVersion(serviceWorker) >= 109, 'the offline shell cache must include the current market runtime');
  for (const token of [
    '--omega-ui-bg:', '--omega-ui-surface:', '--omega-ui-border:',
    '--omega-ui-text:', '--omega-ui-accent:', '--omega-ui-control-height:',
    '--omega-ui-icon-size:', '--omega-ui-font:'
  ]) assert.ok(css.includes(token), 'missing unified token: ' + token);
  for (const selector of [
    'button {', 'button.btn-primary', 'button.btn-danger',
    '.omega-v2-nav-button', '.icon-btn', '#omega-atlas-command-dock',
    '#omega-individual-resource-panel .omega-site-actions', 'position: sticky !important',
    '.omega-atlas-command-button', 'input:not([type="checkbox"])',
    'button:focus-visible', 'button:disabled',
    '@media (max-width: 600px)', '@media (pointer: coarse)',
    '@media (prefers-reduced-motion: reduce)'
  ]) assert.ok(css.includes(selector), 'missing shared UI contract: ' + selector);
  assert.equal(css.includes('@import url('), false, 'the core design cannot depend on remote stylesheets');
  assert.equal(css.includes(':has('), false, 'the stylesheet must remain compatible with older Android WebView');
  assert.equal(html.includes('src="omega_ui_button_system_v1.js"'), false, 'the visual contract must not add a document-wide mutation observer');
});


test('Atlas Command refinement establishes compact typography, layered surfaces and responsive control hierarchy', () => {
  const css = read('omega_ui_unified_visual_system_v1.css');
  const serviceWorker = read('omega-offline-map-sw.js');
  assert.match(css, /--omega-atlas-title-size:\s*clamp\(19px,\s*3\.4vw,\s*24px\)/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-title/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-section-title/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-card/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-kpi/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-button--primary/);
  assert.match(css, /\.omega-v2-screen \.omega-v2-button--accent/);
  assert.match(css, /#omega-atlas-command-dock \.omega-atlas-command-button\[aria-current="page"\]/);
  assert.match(css, /#top-status-bar/);
  assert.match(css, /#omega-global-time-hud/);
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.match(css, /@media \(orientation: landscape\) and \(max-height: 500px\)/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.ok(offlineShellCacheVersion(serviceWorker) >= 109, 'the offline shell cache must include the current market runtime');
  assert.ok(serviceWorker.includes('"./omega_ui_unified_visual_system_v1.css"'), 'the refined design layer remains in the offline shell');
});

test('Central Bank page uses compact economic KPI cards and places International Banking at the top',()=>{
  const markup=read('omega_ui_v2/screens/ministry-detail.js');
  const css=read('omega_ui_unified_visual_system_v1.css');
  const centralStart=markup.indexOf('function centralBankOverviewMarkup(country)');
  const centralEnd=markup.indexOf('function taxRevenueMarkup(country)',centralStart);
  assert.ok(centralStart>=0&&centralEnd>centralStart);
  const central=markup.slice(centralStart,centralEnd);
  const metricConfigStart=markup.indexOf('var CENTRAL_BANK_ANALYTIC_METRICS');
  const metricConfig=metricConfigStart>=0?markup.slice(metricConfigStart,centralStart):'';
  const centralContent=metricConfig+central;
  for(const label of ['GDP','GDP growth','Inflation','Foreign-exchange reserves','Reserves / GDP',
    'Domestic money stock','Money-supply growth policy','Public debt / GDP']) {
    assert.ok(centralContent.includes(label),'missing Central Bank KPI: '+label);
  }
  assert.match(central,/তথ্য অনুপস্থিত/);
  assert.doesNotMatch(central,/M2 \/ currency-in-circulation ledger is not recorded/,
    'the KPI cards should not repeat verbose missing-ledger warnings');
  const authority=markup.indexOf('MONETARY AUTHORITY');
  const shortcut=markup.indexOf('data-omega-v2-open-international-banking="true"',authority);
  assert.ok(shortcut>authority&&shortcut-authority<500,
    'International Banking must be next to the Central Bank heading, not below the dashboard');
  assert.match(markup.slice(authority-250,shortcut+200),/omega-v2-central-bank-quick-actions/);
  assert.match(css,/\.omega-v2-central-bank-kpis/);
  assert.match(css,/\.omega-v2-central-bank-kpi-value/);
});

test('selected Banking controls retain readable dark text on a contrasting selected surface',()=>{
  const css=read('omega_ui_unified_visual_system_v1.css');
  assert.match(css,/button\[aria-pressed="true"\]/);
  assert.match(css,/button\[aria-selected="true"\]/);
  assert.match(css,/\.ib2-nav-btn\.is-active/);
  assert.match(css,/color:#17283a !important;/);
  assert.match(css,/background:#dfc98f !important;/);
});


test('Central Bank Economic Pulse binds colorful KPI cards to annual reference and live monthly charts',()=>{
  const markup=read('omega_ui_v2/screens/ministry-detail.js');
  const runtime=read('omega_government_banking_runtime_v1.js');
  const css=read('omega_ui_unified_visual_system_v1.css');
  const serviceWorker=read('omega-offline-map-sw.js');
  for(const key of ['gdpUsd','gdpGrowthPct','inflationPct','unemploymentPct','reservesUsd','reservesToGdpPct',
    'domesticMoneySupplyUsd','moneySupplyGrowthPct','moneySupplyGrowthPolicyPct','debtToGdpPct','exchangeRateLocalPerUsd',
    'fiscalBalanceToGdpPct','currentAccountUsd','exportsUsd','importsUsd','investmentUsd',
    'fdiNetInflowsUsd','externalDebtUsd','externalDebtServiceUsd','taxRevenuePctGdp',
    'manufacturingPctGdp','grossSavingsPctGdp']) {
    assert.ok(markup.includes("key:'"+key+"'"),'Central Bank should expose a selectable '+key+' indicator');
    assert.ok(runtime.includes("'"+key+"'"),'the persisted history should track '+key);
  }
  assert.match(markup,/data-omega-cb-metric=/);
  assert.match(markup,/data-omega-cb-analytics-panel/);
  assert.match(markup,/data-omega-cb-selected/);
  assert.match(markup,/centralBankChartSvg\(history,metric\)/);
  assert.match(markup,/centralBankMetricTrend\(history,metric\)/);
  assert.match(markup,/getCentralBankAnalytics\(record\.countryCode/);
  assert.match(markup,/captureCentralBankAnalyticsSnapshot\(record\.countryCode/);
  assert.match(runtime,/captureCentralBankAnalyticsSnapshot:recordCentralBankAnalyticsSnapshot/);
  assert.match(markup,/Month-on-month move/);
  assert.match(markup,/TREND/);
  assert.match(markup,/Unstable across recent months/);
  assert.match(markup,/Change since last record/);
  assert.match(markup,/ECONOMIC STATUS/);
  assert.doesNotMatch(markup,/not a real-world credit rating|Live monthly observations are captured|Central-bank roster:/i,
    'the player-facing Central Bank view must not be padded with implementation disclaimers');
  assert.match(markup,/centralBankMetricDisplay\(record,analytics,metric\)/,
    'indicator cards should fall back to published annual history when live data is unavailable');
  assert.match(markup,/centralBankReferenceMetricPoints\(analytics, metric\.key\)/,
    'annual source values must feed the reference graph');
  assert.match(markup,/Annual data unavailable/);
  assert.match(markup,/pickNumber\(point\.values\[key\]\) === null/,
    'missing observations must be skipped rather than charted as zero');
  assert.match(markup,/OMEGA_LIVE_GAME_STATE\(\?:_DERIVED\)\?/,
    'annual reference rows from older saves must not enter the monthly game chart');
  assert.match(markup,/key === 'moneySupplyGrowthPct'.*OMEGA_LIVE_GAME_STATE_DERIVED/,
    'legacy policy-target snapshots must not appear as realized money-supply growth');
  assert.match(markup,/centralBankMetricDisplay\(record,analytics,metric\)/,
    'card values should resolve current game, saved monthly, then annual reference observations');
  assert.match(markup,/centralBankReferenceTrend\(analytics, metric\)/,
    'the chart trend must use annual observations when no live monthly series exists');
  assert.match(markup,/annualLatest\.values\[metric\.key\]/,
    'annual chart headline value must match the final annual plotted point');
  assert.match(markup,/key === 'moneySupplyGrowthPolicyPct'.*SIMULATION_MONETARY_POLICY/);
  assert.match(markup,/button\.setAttribute\('aria-pressed'/);
  assert.match(markup,/existingOverview\.replaceWith\(replacementNode\)/);
  assert.match(markup,/selectedMetric = selectedButton/);
  assert.match(markup,/OMEGA_WORLD_BANK_LENDING_UPDATED/);
  assert.match(markup,/centralBankReferenceChartSvg\(analytics,metric\)/);
  assert.match(markup,/ANNUAL ECONOMIC HISTORY/);
  assert.match(markup,/omega-v2-central-bank-chart-frame/);
  assert.match(markup,/LIVE GAME HISTORY/);
  assert.match(markup,/data-omega-cb-modal/,'the chart window should be mounted as an overlay');
  assert.match(markup,/role="dialog" aria-modal="true"/,'the chart overlay should be a centered dialog');
  assert.match(markup,/data-omega-cb-modal-close/,'the overlay must expose a visible close control');
  assert.match(markup,/data-omega-cb-modal-backdrop/,'the overlay can close through its backdrop');
  assert.match(markup,/openCentralBankChartModal\(root,analyticsRecord,analyticsHistory,analyticsKey\)/,
    'tapping any KPI must open the matching chart in the modal');
  assert.match(markup,/closeCentralBankChartModal\(root\)/,'the close control must dismiss the modal');
  assert.match(markup,/event\.key !== 'Escape'/,'Escape should close the open chart');
  assert.match(markup,/centralBankSingleObservationChartSvg\(latest,metric,source\)/,
    'one available source-backed observation should still be plotted as a real value');
  assert.match(markup,/centralBankSparklineMarkup\(history, metric, analytics, displayed\)/,
    'a source-backed one-point baseline must appear on the KPI card even before history downloads');
  assert.match(markup,/data-spark-state="single-baseline"/,
    'a single source-backed baseline must have a visible bar and marker without claiming a trend');
  assert.match(markup,/data-spark-state=.*series/);
  assert.match(markup,/centralBankEconomicDiagnosis\(record,analytics\)/,
    'economic status must combine related macro indicators instead of only four isolated thresholds');
  assert.match(markup,/manufacturing value added/);
  assert.match(markup,/current account/);
  assert.match(markup,/same-period goods-trade balance/);
  assert.match(markup,/OMEGA_WORLD_BANK_HISTORICAL_DATA_UPDATED/,
    'the overview must refresh after the historical World Bank series has been loaded');
  assert.match(markup,/var bars = coords\.map/,
    'monthly charts must render one visible column for every recorded observation');
  assert.match(markup,/var bars = points\.map/,
    'annual reference charts must render year-by-year columns');
  assert.match(markup,/data-chart-data-state=/,
    'a chart with no actual data must render an explicit empty state instead of empty axes');
  const fxRuntime=read('omega_forex_monetary_engine_v1.js');
  assert.match(fxRuntime,/getCurrencyStrengthBoard: getCurrencyStrengthBoard/);
  assert.match(fxRuntime,/const interventionMarkup = playerCode === 'USD'/);
  assert.match(fxRuntime,/USD strength ranking moves against the global currency basket/);
  assert.match(fxRuntime,/WEAKEN_CURRENCY/);
  const worldBankRuntime=read('omega_world_bank_lending_runtime_v1.js');
  assert.match(worldBankRuntime,/fetchCountryEconomicHistory/);
  assert.match(worldBankRuntime,/WORLD_BANK_WDI_V2_HISTORICAL/);
  assert.match(worldBankRuntime,/HISTORICAL_INDICATORS\.slice\(offset, offset \+ 5\)/);
  assert.match(worldBankRuntime,/fallbackRecords\.push\.apply/);

  assert.match(runtime,/recordCentralBankAnalyticsSnapshot/);
  assert.match(runtime,/MAX_CENTRAL_BANK_ANALYTICS_POINTS = 180/);
  assert.match(runtime,/Math\.floor\(elapsedDays \/ 30\)/);
  assert.match(runtime,/OMEGA_SIMULATION_TURN_COMMITTED/);
  for(const selector of ['.omega-v2-central-bank-kpi.is-active',
    '.omega-v2-central-bank-kpi-change[data-tone="up"]',
    '.omega-v2-central-bank-analytics','.omega-v2-central-bank-chart-svg',
    '.omega-v2-central-bank-signal-grid','@media (max-width:560px)',
    '@media (prefers-reduced-motion:reduce)']) assert.ok(css.includes(selector),'missing analytics UI contract: '+selector);
  assert.ok(css.includes('.omega-v2-central-bank-reference-history'));
  assert.ok(css.includes('.omega-v2-central-bank-chart-frame'));
  assert.ok(css.includes('.omega-v2-central-bank-modal:not([hidden])'));
  assert.ok(css.includes('.omega-v2-central-bank-modal-close'));
  assert.ok(css.includes('body.omega-v2-central-bank-modal-open'));
  assert.ok(css.includes('grid-template-columns:repeat(4,minmax(0,1fr))'));
  assert.ok(css.includes('.omega-v2-central-bank-indicator-intro'));
  assert.ok(css.includes('grid-template-columns:repeat(4,minmax(0,1fr))'));
  assert.doesNotMatch(markup,/Missing data is not plotted as zero|game emulation|real-world credit rating/i);
  assert.match(runtime,/Reference and baseline facts belong on the separate annual timeline/);
  assert.ok(css.includes('.omega-v2-central-bank-history-legend'));
    assert.ok(css.includes('.omega-v2-ministry-detail button.omega-v2-central-bank-kpi[aria-pressed="true"]'),
    'Central Bank selection must override the generic gold active-button theme');
  assert.ok(offlineShellCacheVersion(serviceWorker)>=192,
    'installed clients must fetch the Central Bank analytics renderer and styles');
});
