import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const source = readFileSync('omega_ui_v2/screens/government.js', 'utf8');

test('the active Government Country Overview renders the eight-indicator macro result for its selected country', () => {
  const indicatorIds = [
    'industrialProductionCapacity',
    'investmentCapitalFormation',
    'internationalTradeExports',
    'energyInfrastructure',
    'workforceProductivity',
    'fiscalDebtStability',
    'inflationCurrencyStability',
    'politicalSecurityStability'
  ];
  const names = [
    'Industrial &amp; production capacity',
    'Investment &amp; capital formation',
    'International trade &amp; exports',
    'Energy &amp; infrastructure',
    'Workforce &amp; productivity',
    'Fiscal &amp; public debt stability',
    'Inflation &amp; currency stability',
    'Political &amp; security stability'
  ];
  const indicators = Object.fromEntries(indicatorIds.map((id, index) => [id, {
    score: 60 + index,
    availability: index === 5 ? 'ESTIMATED' : 'AVAILABLE',
    estimation: index === 5 ? { peerScope: 'WORLD_BANK_REGION_AND_INCOME_GROUP' } : null,
    weight: [18,14,14,12,10,10,10,12][index],
    coveragePct: index === 5 ? 0 : 100,
    availableComponentCount: index === 5 ? 0 : 1,
    expectedComponentCount: 1
  }]));
  const macroApi = {
    getCountryMacroProfile(countryId) {
      assert.equal(countryId, 'BGD');
      return {
        countryId: 'BGD',
        baseAnnualGrowthPct: 3.2,
        indicatorCoveragePct: 90,
        weightedEconomicScore: 64.25,
        referenceMetrics: {
          bankNonperformingLoansPct: { value: 5.4, year: 2025, sourceName: 'IMF Financial Soundness Indicators' },
          bankCapitalToAssetsPct: { value: 12.1, year: 2025, sourceName: 'IMF Financial Soundness Indicators' },
          bankLiquidReservesToAssetsPct: { value: 8.2, year: 2025, sourceName: 'IMF International Financial Statistics' }
        },
        economicRiskScore: 41.5,
        economicRiskLevel: 'MODERATE',
        indicators,
        checkpoint: {
          annualGrowthRatePct: 3.45,
          dailyGrowthRatePct: 0.0093,
          monthlyGrowthRatePct: 0.284,
          eventGrowthAdjustmentPp: -0.4,
          economicRiskScore: 41.5,
          economicRiskLevel: 'MODERATE',
          activeEventIds: ['EVENT-1'],
          levelShock: { applied: false },
          commodityExposure: { status: 'UNOBSERVED' }
        }
      };
    },
    getWorldOverview() {
      return {
        activeEvents: [{
          eventId: 'EVENT-1',
          eventType: 'REGIONAL_WAR',
          sourceCountryIds: ['BGD', 'IND'],
          severity: 90,
          status: 'ACTIVE'
        }],
        commodityIndices: {
          crudeOil: { index: 112.5, status: 'OBSERVED_ORDERBOOK_CLEARED_QUOTES' },
          food: { index: null, status: 'UNOBSERVED' }
        }
      };
    }
  };
  const context = {
    OmegaNpcNationalMacroEconomy: macroApi,
    OmegaUIV2Economy: { renderOverviewMarkup: () => '<section id="existing-national-snapshot"></section>' },
    Intl,
    console
  };
  context.window = context;
  vm.runInNewContext(source, context);
  const html = context.OmegaUIV2Government.renderExecutiveOverview('BGD', {}, []);

  assert.match(html, /existing-national-snapshot/);
  assert.match(html, /World macroeconomic outlook/);
  assert.match(html, /Applied annual growth/);
  assert.match(html, /\+3\.450%/);
  assert.match(html, /Daily growth/);
  assert.match(html, /Monthly growth/);
  assert.match(html, /Weighted economic score/);
  assert.match(html, /Economic risk/);
  for (const title of names) assert.ok(html.includes(title), title);
  assert.match(html, /65\.0 \/ 100/);
  assert.match(html, /Regional and income-group average/);
  assert.match(html, /Direct data coverage/);
  assert.match(html, /International banking indicators/);
  assert.match(html, /Nonperforming loans to total gross loans/);
  assert.match(html, /5\.40%/);
  assert.match(html, /12\.10%/);
  assert.match(html, /8\.20%/);
  assert.match(html, /IMF FSI \/ World Bank WDI/);
  assert.match(html, /IMF IFS \/ World Bank WDI/);
  assert.match(html, /2025/);
  assert.match(html, /REGIONAL WAR/);
  assert.match(html, /112\.50/);
  assert.match(html, /Country-level import\/export dependency is not verified/);
});

test('the macro overview is omitted safely when the macro runtime is unavailable', () => {
  const context = {
    OmegaUIV2Economy: { renderOverviewMarkup: () => '<section id="existing-national-snapshot"></section>' },
    Intl,
    console
  };
  context.window = context;
  vm.runInNewContext(source, context);
  const html = context.OmegaUIV2Government.renderExecutiveOverview('BGD', {}, []);
  assert.match(html, /existing-national-snapshot/);
  assert.doesNotMatch(html, /World macroeconomic outlook/);
});
