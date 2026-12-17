import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('world map startup loader is a minimal transparent progress line', () => {
  const html = read('index.html');
  const css = read('omega_world_map_compact_controls_v1.css');
  const loaderStart = html.indexOf('id="omega-map-load-overlay"');
  assert.ok(loaderStart >= 0, 'the existing map loader remains mounted');
  for (const hook of [
    'id="omega-map-load-status"',
    'id="omega-map-load-progress"',
    'id="omega-map-load-percent"',
    'id="omega-map-load-retry"'
  ]) assert.ok(html.includes(hook), 'the existing loader contract must remain: ' + hook);
  assert.match(css, /\.omega-map-load-card\s*\{[\s\S]*background:\s*transparent\s*!important/);
  assert.match(css, /\.omega-map-load-card h1,[\s\S]*display:\s*none\s*!important/);
  assert.match(css, /\.omega-map-load-track\s*\{[\s\S]*height:\s*2px\s*!important/);
  assert.match(css, /\.omega-map-load-footer strong[\s\S]*font:\s*800 8px/);
  assert.match(css, /data-state="error"/);
  assert.match(css, /#omega-map-load-retry[\s\S]*pointer-events:\s*auto\s*!important/);
  assert.match(css, /\.omega-map-load-overlay\[data-state="complete"\]\s*\{\s*display:\s*none\s*!important/);

});

test('world time HUD is a slim map-edge rail with a 2px clock progress line', () => {
  const html = read('index.html');
  const css = read('omega_world_map_compact_controls_v1.css');
  assert.ok(html.includes('id="omega-global-time-hud"'));
  assert.ok(html.includes('data-omega-action="toggle"'));
  assert.ok(html.includes('data-omega-speed="1"'));
  assert.ok(html.includes('data-omega-action="step-day"'));
  assert.ok(html.includes('data-omega-action="advance-days"'));
  assert.match(css, /body:not\(\.omega-ui-v2-cabinet-active\) #omega-global-time-hud/);
  assert.match(css, /top:\s*calc\(env\(safe-area-inset-top, 0px\) \+ 6px\)/);
  assert.match(css, /\.ogth-clock-progress-row\s*\{[\s\S]*height:\s*2px\s*!important/);
  assert.match(css, /\.ogth-clock-progress-title\s*\{[\s\S]*display:\s*none\s*!important/);
  assert.match(css, /\.ogth-clock-progress\s*\{[\s\S]*max-width:\s*none\s*!important/);
  assert.match(css, /\.ogth-clock-progress\s*\{[\s\S]*height:\s*2px\s*!important/);
  assert.match(css, /\.ogth-advanced:not\(\[open\]\) > \.ogth-advanced-content/);
});

test('world command navigation renders vector SVG icons and retains delegated route actions', () => {
  const dock = read('omega_ui_v2/world-command-dock.js');
  for (const icon of ['globe', 'layout-dashboard', 'landmark', 'wallet', 'bank', 'grid']) {
    assert.ok(dock.includes(icon), 'missing vector destination icon: ' + icon);
  }
  assert.match(dock, /function iconSvg\(name\)/);
  assert.match(dock, /<svg class="omega-atlas-command-svg"/);
  assert.match(dock, /data-omega-atlas-route=/);
  assert.match(dock, /t\.closest\('\[data-omega-atlas-route\]'\)/);
  assert.match(dock, /launch\(b\.getAttribute\('data-omega-atlas-route'\)\)/);
  assert.doesNotMatch(dock, /icon:'[◎⌂▦₳☷]'/);
});


test('International Banking is a direct global destination and reuses the canonical Finance route', () => {
  const dock = read('omega_ui_v2/world-command-dock.js');
  const navigation = read('omega_ui_v2/navigation-registry.js');
  const app = read('omega_ui_v2/app.js');
  const integration = read('omega_ui_v2/integration.js');
  const baseCss = read('omega_ui_v2/omega-ui-v2.css');
  const unifiedCss = read('omega_ui_unified_visual_system_v1.css');
  const compactCss = read('omega_world_map_compact_controls_v1.css');
  const serviceWorker = read('omega-offline-map-sw.js');

  assert.ok(dock.includes("id:'banking',label:'Banking',icon:'bank',aria:'Open International Banking'"));
  assert.ok(dock.includes("bank:'<path d=\"M3 9h18L12 4 3 9Z\""));
  assert.ok(navigation.includes("id: 'banking', label: 'Banking', icon: 'landmark'"));
  assert.ok(integration.includes("if(route==='banking')"));
  assert.ok(integration.includes("initialMinistryId:'central_bank',initialSection:'banking'"));
  assert.ok(app.includes("['banking','International Banking']"));
  assert.ok(app.includes("route === 'banking') return openInternationalBanking(root, deferRender)"));
  assert.ok(baseCss.includes("grid-template-columns:repeat(6,minmax(0,1fr))"));
  assert.ok(unifiedCss.includes("grid-template-columns: repeat(6, minmax(0, 1fr)) !important"));
  assert.ok(compactCss.includes("grid-template-columns: repeat(6, minmax(0, 1fr)) !important"));
  assert.match(serviceWorker,/const CACHE_NAME = "omega-offline-atlas-shell-v[0-9]+";/);
});


test('compact map presentation loads last and is included in the versioned offline app shell', () => {
  const html = read('index.html');
  const serviceWorker = read('omega-offline-map-sw.js');
  const manualIndex = html.indexOf('href="omega_manual_time_controls_v1.css"');
  const compactIndex = html.indexOf('href="omega_world_map_compact_controls_v1.css"');
  assert.ok(manualIndex >= 0 && compactIndex > manualIndex,
    'compact map styles must override the legacy manual time HUD rules');
  assert.ok(serviceWorker.includes('"./omega_world_map_compact_controls_v1.css"'),
    'the new stylesheet must be pre-cached for offline relaunch');
  const currentShellCache = (serviceWorker.match(/CACHE_NAME = "([^"]+)";/) || [])[1];
  assert.ok(currentShellCache, 'service worker must declare the current versioned app-shell cache');
  assert.ok(serviceWorker.includes('"./omega_world_map_compact_controls_v1.css"'),
    'the compact controls stylesheet must be part of the current cache generation');
});
