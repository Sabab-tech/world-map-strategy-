import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../omega_ui_v2/app.js';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('Country Overview renders the existing selected-country behaviour profile and decision priorities', () => {
  const previous = globalThis.OmegaCountryBehaviorEngine;
  const previousOmega = globalThis.Omega;
  globalThis.OmegaCountryBehaviorEngine = {
    getBehaviorProfile(countryId) {
      assert.equal(countryId, 'BGD');
      return {
        countryId: 'BGD',
        status: 'PARTIAL_EVIDENCE_PROFILE',
        archetype: 'TRADE-EXPOSED ECONOMY',
        evidence: { registeredMacroMetricCount: 4 },
        dimensions: {
          riskAppetite: { value: 0.71, confidence: 0.58, interpretation: 'Modelled fiscal room.' },
          tradeDependence: { value: null, confidence: 0, interpretation: 'No comparable trade evidence.' }
        },
        priorityStack: [
          { priority: 1, domain: 'ECONOMY', title: 'Protect fiscal room', basis: 'CURRENT_EVIDENCE' }
        ]
      };
    }
  };
  try {
    const markup = globalThis.OmegaUIV2CountryBehaviorPanelV1.renderMarkup('BGD');
    assert.match(markup, /TRADE-EXPOSED ECONOMY/);
    assert.match(markup, /71 \/ 100/);
    assert.match(markup, /Not recorded/);
    assert.match(markup, /Protect fiscal room/);
    assert.match(markup, /not factual claims about real-world government intentions/);
  } finally {
    if (previous === undefined) delete globalThis.OmegaCountryBehaviorEngine;
    else globalThis.OmegaCountryBehaviorEngine = previous;
    if (previousOmega === undefined) delete globalThis.Omega;
    else globalThis.Omega = previousOmega;
  }
});

test('UI v2 refreshes passive sections only after completed turns and live domain events', () => {
  const source = read('omega_ui_v2/app.js');
  for (const eventName of [
    'OMEGA_SIMULATION_TURN_COMMITTED',
    'OMEGA_TRADE_SETTLEMENT_COMPLETED',
    'OMEGA_RESOURCE_BUYER_ORDER_SETTLED',
    'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',
    'OMEGA_MARKET_PRICE_UPDATED',
    'OMEGA_AUTONOMY_DECISION_CREATED',
    'OMEGA_COUNTRY_BEHAVIOR_READY'
  ]) assert.ok(source.includes("'" + eventName + "'"), eventName + ' must trigger UI refresh');
  assert.match(source, /__OMEGA_SIMULATION_PIPELINE_ACTIVE__/);
  assert.match(source, /while.*participant pipeline|waits? until.*pipeline/i);
  const binding = source.slice(source.indexOf('function bindLiveRefreshEvents(root)'), source.indexOf('function unbindLiveRefreshEvents(root)'));
  assert.doesNotMatch(binding, /name === 'OMEGA_SIMULATION_TURN_COMMITTED'.*__OMEGA_SIMULATION_PIPELINE_ACTIVE__.*return/);
  assert.match(source, /bindLiveRefreshEvents\(root\)/);
  assert.match(source, /unbindLiveRefreshEvents\(root\)/);
  assert.match(source, /liveRefreshRouteIsOwned/);
  assert.match(source, /renderCurrentScreen\(root, current, true\)/);
  assert.match(source, /liveScreenHasFocusedEditor/);
  assert.match(source, /countryBehaviorPanelMarkup\(country\)/);
});

test('embedded market refreshes its read model on purchases, settlements and turn commits without rebuilding the market', () => {
  const source = read('omega_resource_command_center_ui_v1.js');
  for (const eventName of [
    'OMEGA_SIMULATION_TURN_COMMITTED',
    'OMEGA_TRADE_SETTLEMENT_COMPLETED',
    'OMEGA_RESOURCE_BUYER_ORDER_SETTLED',
    'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',
    'OMEGA_MARKET_PRICE_UPDATED'
  ]) assert.ok(source.includes("'" + eventName + "'"), eventName + ' must refresh the visible market');
  assert.match(source, /getWorldActivity\(\{ limit:249, perCountry:12, refresh:true \}\)/);
  assert.match(source, /renderEmbedded\(\)/);
  assert.match(source, /cleanupMarketDashboardRefresh/);
  const marketBinding = source.slice(source.indexOf('function scheduleMarketDashboardRefresh'), source.indexOf('function marketFocusOut'));
  assert.doesNotMatch(marketBinding, /name === 'OMEGA_SIMULATION_TURN_COMMITTED'.*__OMEGA_SIMULATION_PIPELINE_ACTIVE__.*return false/);
  assert.match(source, /options\.onRegisterCleanup/);
  assert.doesNotMatch(source.slice(source.indexOf('function flushMarketDashboardRefresh'), source.indexOf('if (!root.__omegaMarketDashboardBound)')),
    /market\.rebuild\(/, 'the UI must not rebuild the authoritative global market');
});

test('Executive Ministry and Country Overview share one evidence-backed behaviour panel', () => {
  const app = read('omega_ui_v2/app.js');
  const government = read('omega_ui_v2/screens/government.js');
  assert.match(app, /g\.OmegaUIV2CountryBehaviorPanelV1/);
  assert.match(government, /OmegaUIV2CountryBehaviorPanelV1\.renderMarkup\(countryId\)/);
  assert.match(government, /behaviorPanel \+/);
});
