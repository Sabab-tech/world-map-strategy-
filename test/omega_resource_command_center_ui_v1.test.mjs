import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ui = fs.readFileSync('omega_resource_command_center_ui_v1.js', 'utf8');
const ministry = fs.readFileSync('ministry_engine.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
await import('../omega_resource_command_center_ui_v1.js');
const commandCenter = globalThis.OmegaResourceCommandCenterUI;

test('all fifteen Resource Ministry cards have a dedicated command-center panel', () => {
  for (const id of ['matrix','ontology','reserves','deposits','extraction','processing','inventory','logistics','industrial','trade','value','cascade','cognitive','power','environment']) {
    assert.match(ui, new RegExp("id: '" + id + "'"));
    assert.match(ui, new RegExp("case '" + id + "'"));
  }
  assert.match(ui, /data-search-item/);
  assert.match(ui, /omega-rescc-search/);
  assert.match(ui, /omega-rescc-country/);
});

test('legacy p05/p06/p14/p15 Resource cards route to panels instead of unsupported fake build successes', () => {
  assert.match(ui, /p05: 'extraction'/);
  assert.match(ui, /p06: 'processing'/);
  assert.match(ui, /p14: 'power'/);
  assert.match(ui, /p15: 'environment'/);
  assert.doesNotMatch(ui, /p10: 'market'/);
  assert.match(ui, /cabinet\.executeResource16Point = function/);
  assert.match(ui, /AUTHORITATIVE TIME-SERIES NOT AVAILABLE/);
  assert.doesNotMatch(ui, /Math\.random\(/);
  assert.ok(ministry.includes("executeResource16Point('p05', 'drill_oil')"));
  assert.ok(ministry.includes("executeResource16Point('p15', 'build_solar')"));
});

test('the resource command-center UI is loaded after the authoritative runtimes', () => {
  const uiTag = html.indexOf('omega_resource_command_center_ui_v1.js');
  assert.ok(uiTag >= 0, 'new UI bridge must be loaded');
  for (const name of ['omega_resource_authoritative_adapter.js','omega_resource_action_execution_runtime.js','omega_global_market_system.js','omega_global_trade_system.js','omega_resource_national_demand_runtime_v1.js']) {
    assert.ok(html.indexOf(name) >= 0 && html.indexOf(name) < uiTag, name + ' must load before the UI bridge');
  }
});

test('action feedback requires a real runtime result and records reference-only market liquidity', () => {
  assert.match(ui, /acceptedFalse/);
  assert.match(ui, /r\.industrialNetwork \|\| \{\}/);
  assert.match(ui, /NO_COMPATIBLE_FACTORY/);
  assert.match(ui, /ALL_12_QUESTIONS_REQUIRE_ANSWERS/);
});

test('each numbered legacy card maps explicitly to its intended panel, independent of active category filters', () => {
  const pointBlock = ui.slice(ui.indexOf('const panelByPoint = {'), ui.indexOf('};', ui.indexOf('const panelByPoint = {')) + 2);
  const mappings = [...pointBlock.matchAll(/'(\d{2})': '([a-z]+)'/g)].map((m) => [m[1], m[2]]);
  assert.equal(mappings.length, 15);
  assert.deepEqual(mappings, [
    ['01','matrix'],['02','ontology'],['03','reserves'],['04','deposits'],
    ['05','extraction'],['06','processing'],['07','inventory'],['08','logistics'],
    ['09','industrial'],['10','trade'],['11','value'],['12','cascade'],
    ['13','cognitive'],['14','power'],['15','environment']
  ]);
  assert.match(ui, /const routeCountry = activeCountry\(this\.activeCountry \|\| countryId\)/);
  assert.match(ui, /network\.candidateFactories\(country, resourceId\)/);
});

test('metrology converter handles matching dimensions and blocks dimension mismatches', () => {
  assert.ok(commandCenter && typeof commandCenter.convertUnits === 'function');
  assert.equal(commandCenter.convertUnits(1000, 'kg', 'metric_tonne').value, 1);
  assert.equal(commandCenter.convertUnits(1, 'bbl', 'litre').value, 158.987294928);
  assert.equal(commandCenter.convertUnits(1, 'mmbtu', 'gj').value, 1.05505585262);
  assert.equal(commandCenter.convertUnits(1, 'kg', 'gj').reason, 'UNIT_DIMENSION_MISMATCH');
  assert.equal(commandCenter.convertUnits('not-a-number', 'kg', 'lb').reason, 'FINITE_QUANTITY_REQUIRED');
});

test('actual industrial flow and technology project state paths are rendered', () => {
  assert.match(ui, /r\.industrialNetwork \|\| \{\}/);
  assert.match(ui, /industrialState\.siteFlowLedger/);
  assert.match(ui, /technology project contracts/i);
  assert.match(ui, /Resource research runtime projects/);
  assert.match(ui, /data-search-item data-form=/);
});


test('the 100-day supply policy is visible and preserves stock/shipment semantics', () => {
  assert.match(ui, /panelPlayerSupplyLifeline/);
  assert.match(ui, /authorize-player-supply-lifeline/);
  assert.match(ui, /Renew 100-day automatic supply/);
  assert.match(ui, /Existing inventory and already placed inbound shipments remain valid/);
  assert.match(ui, /OMEGA_RESOURCE_SUPPLY_ALERT_CREATED/);
});

test('inventory UI labels live balances as Current Stock and includes raw plus processed factory inputs', () => {
  const inventoryPanel = ui.slice(ui.indexOf('function panelInventory'), ui.indexOf('function panelLogistics'));
  assert.match(inventoryPanel, /Current Stock/);
  assert.match(inventoryPanel, /processedWarehouse/);
  assert.match(inventoryPanel, /factoryInputBaselineV1/);
  assert.match(inventoryPanel, /resourceMapValue\(inventory, id\)/);
  assert.match(inventoryPanel, /resourceMapValue\(processedWarehouse\.availableByResource/);
  assert.match(inventoryPanel, /omega-rescc-inventory-table/);
  assert.match(inventoryPanel, /Opening target · 100 days/);
  assert.match(inventoryPanel, /getCountryPrimaryResourceBaseline/);
  assert.match(inventoryPanel, /inventoryIcon/);
  assert.match(inventoryPanel, /assets\/omega-industrial-icons-v1\/resources/);
  assert.match(ui, /ensureVisiblePanelMinuteRefresh/);
  assert.match(ui, /function unbindResourceDataRefreshEvents\(\)/);
  assert.doesNotMatch(ui, /visibleMinuteRefreshTimer\s*=\s*g\.setInterval/);
  assert.doesNotMatch(inventoryPanel, /Stock days|Stock duration/i);
  assert.match(inventoryPanel, /Current stock is shown once from the country inventory ledger/);
  assert.match(ui, /Current stock is shown once from the country inventory ledger/);
  assert.doesNotMatch(inventoryPanel, /return card\(name, id/);
  assert.doesNotMatch(inventoryPanel, /const batchCards = batches\.map/);
  assert.doesNotMatch(ui, /ledgerMetric\('📅', 'Stock duration'/);
});

test('resource panels avoid navigation clutter, raw diagnostics, and pinned top content', () => {
  assert.ok(ui.includes('omega-rescc-panel-select'));
  assert.ok(ui.includes('overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain'));
  assert.ok(ui.includes("'.omega-rescc-content{flex:0 0 auto;min-height:0;min-width:0;overflow:visible;"));
  assert.ok(ui.includes("'.omega-rescc-note{display:none!important}'"));
  assert.ok(ui.includes("function diagnosticCard() { return ''; }"));
  assert.ok(ui.includes("(lastOutcome ? '<div id=\"omega-rescc-status\""));
  assert.equal(ui.includes("Panel: ' + viewTitle(activePanel)"), false);
});


test('industrial panel exposes real utility ledgers and a single-country utility infrastructure action', () => {
  assert.match(ui, /factoryUtilityDiagnostics\(country\)/);
  assert.match(ui, /Industrial utility balances/);
  assert.match(ui, /data-form="factory-utility-project"/);
  assert.match(ui, /startInfrastructureProject\(\{/);
  assert.match(ui, /Not recorded/);
  assert.match(ui, /Completed in-game utility projects|completed in-game utility projects/i);
});

test('inventory panel exposes a bounded editable factory-input stock target for the active player country', () => {
  const inventoryPanel = ui.slice(ui.indexOf('function panelInventory'), ui.indexOf('function panelLogistics'));
  assert.match(inventoryPanel, /data-form="factory-input-stock-target"/);
  assert.match(inventoryPanel, /name="targetCoverageDays"/);
  assert.match(inventoryPanel, /min="1" max="3650"/);
  assert.match(ui, /setFactoryInputCoverageDays\(c, data\.get\('targetCoverageDays'\)\)/);
  assert.match(ui, /canConfigureCoverage/);
});


test('Trade & Commerce hosts the full commodity market dashboard with separate lanes and permanent buy/sell panels', () => {
  const marketPanel = ui.slice(ui.indexOf('function panelMarket(country)'), ui.indexOf('function panelPlayerSupplyLifeline(country)'));
  assert.match(marketPanel, /market\.productCatalog\(\)/);
  assert.match(marketPanel, /selectedMarketLane/);
  assert.match(marketPanel, /RAW_RESOURCE/);
  assert.match(marketPanel, /FACTORY_PRODUCT/);
  assert.match(marketPanel, /Buy Orders/);
  assert.match(marketPanel, /Sell Offers/);
  assert.match(marketPanel, /omega-market-order-grid/);
  assert.match(marketPanel, /omega-market-history/);
  assert.match(marketPanel, /assets\/omega-global-market\/raw-mining\.svg/);
  assert.match(marketPanel, /assets\/omega-global-market\/factory-refinery\.svg/);
  assert.match(marketPanel, /assets\/omega-industrial-icons-v1\/resources/);
  assert.match(marketPanel, /assets\/omega-industrial-icons-v1\/factories/);
  assert.match(marketPanel, /referenceOnly !== true/);
  assert.doesNotMatch(marketPanel, /market\.rebuild\(/);
  assert.ok(ui.includes('function renderMarketDashboard(root, country, options)'));
  assert.ok(ui.includes('renderMarketDashboard,'));
  assert.equal(ui.includes("id: 'market', num:"), false);
  assert.equal(ui.includes("case 'market': return panelMarket(country)"), false);
  assert.match(ui, /omega-rescc-shell--market/);
  assert.match(ui, /data-market-lane/);
  assert.match(ui, /data-market-product/);
  assert.match(ui, /market-refresh/);
  assert.match(ui, /selectedMarketSort/);
  assert.match(ui, /function panelMarketTransactions\(country\)/);
  assert.match(ui, /getWorldActivity\(\{ limit:249, perCountry:12 \}\)/);
  assert.match(ui, /data-market-view="transactions"/);
  assert.match(ui, /World market transactions/);
  assert.match(ui, /omega-market-activity-table-wrap/);
  assert.ok(ui.includes('<th>Foreign policy</th><th>Trade policy</th>'));
  assert.ok(ui.includes('cell(policy.foreignPolicy)'));
  assert.ok(ui.includes('cell(policy.tradePolicy)'));
  assert.match(ui, /deduplicated actions/);
  assert.match(ui, /activityLimit \|\| 249/);
  assert.match(ui, /world-activity-refresh/);

  const intentionsPanel = ui.slice(ui.indexOf('function panelMarketIntentions(country, feedback)'),
    ui.indexOf('function panelMarketTransactions(country)'));
  assert.match(intentionsPanel, /autonomousNationalTradeDecision/);
  assert.match(intentionsPanel, /BUY REQUEST/);
  assert.match(intentionsPanel, /SELL OFFER/);
  assert.match(intentionsPanel, /byIntent\.set\(intentKey, row\)/);
  assert.match(intentionsPanel, /data-market-intent-response/);
  assert.match(intentionsPanel, /data-market-intent-quantity/);
  assert.match(intentionsPanel, /plan\.publicIntentsUpdatedTurn \?\? plan\.createdTurn/,
    'the EOI age must use the last national-intent refresh, not the contract-planner creation turn');
  assert.match(intentionsPanel, /Array\.isArray\(plan\.publicIntents\) \? plan\.publicIntents : plan\.candidates/,
    'the EOI screen must prefer the dedicated public-intent projection and retain legacy-save compatibility');
  assert.ok(intentionsPanel.includes('<small>Quantity</small>'));
  assert.ok(intentionsPanel.includes('<small>Total amount</small>'));
  assert.doesNotMatch(intentionsPanel, /Willing to pay · unit price|Asking price · unit price|Total offered per delivery|Total asking value per delivery/,
    'the listing row shows one total amount instead of duplicated price labels');
  assert.match(intentionsPanel, /omega-market-intent-seller/);
  assert.match(intentionsPanel, /omega-market-intent-product/);
  assert.match(intentionsPanel, /wantsToBuy \? playerCountry : row\.countryId/);
  assert.match(intentionsPanel, /data-market-intent-seller-flag/);
  assert.match(intentionsPanel, /data-market-intent-product-name/);
  assert.match(intentionsPanel, /formatIntentNumber\(row\.quantity\)/);
  assert.match(intentionsPanel, /data-market-intent-target/);
  assert.match(intentionsPanel, /data-market-intent-unit-price/);
  assert.match(intentionsPanel, /data-intent-resource/);
  assert.match(intentionsPanel, /Negotiate<\/button>/);
  assert.match(intentionsPanel, /sellerCurrency\(sellerCountry\)/);
  assert.match(intentionsPanel, /EXPRESSION OF INTEREST/);
  assert.match(intentionsPanel, /candidate\.source \|\| ''\)\.trim\(\)\.toUpperCase\(\) !== 'NATIONAL_DEMAND_RUNTIME'/);
  assert.match(intentionsPanel, /publicationEvidence\.publication !== 'READ_ONLY_NATIONAL_INTENT'/);
  assert.match(intentionsPanel, /candidate\.contractPurpose \|\| candidate\.contractId \|\| candidate\.agreementId \|\| candidate\.proposalId/);
  assert.match(intentionsPanel, /hasBilateralCommitmentForResource\(countryId, bucket, resourceId\)/);
  assert.match(intentionsPanel, /activeContractStatuses = new Set\(\['ACTIVE','AT_RISK','RATIFICATION_PENDING'\]\)/);
  assert.match(intentionsPanel, /bilateralContracts/);
  assert.match(intentionsPanel, /bilateralProposalOutbox/);
  assert.match(intentionsPanel, /bilateralProposalInbox/);
  assert.match(intentionsPanel, /data-market-intent-filter="country"/);
  assert.match(intentionsPanel, /data-market-intent-filter="resource"/);
  assert.match(intentionsPanel, /data-market-intent-filter="direction"/);
  assert.match(intentionsPanel, /requiresDirection/);
  assert.match(intentionsPanel, /\(countryFilter \|\| !resourceFilter\) \? ' disabled' : ''/);
  assert.match(intentionsPanel, /Select a resource first/);
  assert.match(intentionsPanel, /selectedMarketIntentCountryFilter/);
  assert.match(intentionsPanel, /selectedMarketIntentResourceFilter/);
  assert.match(intentionsPanel, /selectedMarketIntentDirectionFilter/);
  assert.match(ui, /intentFilter === 'country'/);
  assert.match(ui, /intentFilter === 'resource'/);
  assert.match(ui, /intentFilter === 'direction'/);
  assert.doesNotMatch(intentionsPanel, /market\.rebuild|evaluateDemand|suppliers\(/,
    'opening the EOI feed must read saved plans only');
  assert.doesNotMatch(intentionsPanel, /evaluateDemand|market\.rebuild|suppliers\(/,
    'opening the intent feed must read saved plans only and avoid expensive market/demand scans');
  const offerMarkup = ui.slice(ui.indexOf('function offerRows(rows, unit)'),
    ui.indexOf('function orderRows(rows, side, unit)'));
  assert.doesNotMatch(offerMarkup, /disabled|aria-disabled/);
  assert.match(offerMarkup, /Respond to national needs in Country Intentions/);
  assert.match(ui, /data-market-view="intentions"/);
  assert.match(ui, /OMEGA_NPC_WORLD_MACRO_REFRESH_READY/,
    'the mounted Trade dashboard must subscribe to the post-finalizer NPC EOI completion event');
  assert.match(ui, /marketPendingEvents\.OMEGA_NPC_WORLD_MACRO_REFRESH_READY[\s\S]*stepInProgress/,
    'the Trade dashboard must wait for the authoritative turn to finish before re-rendering NPC data');
  assert.match(ui, /selectedMarketView = options\.initialView === 'transactions' \? 'transactions'/);
  assert.match(ui, /createProposal\(player, \{/);
  assert.match(ui, /selectedMarketIntentDraft/);
  assert.match(ui, /intentDraft\?intentDraft\.quantityPerDelivery/);
  assert.match(ui, /Number\.isFinite\(Number\(intentDraft\.unitPrice\)\)/);
  assert.match(ui, /data-market-currency-mode="USD"/);
  assert.match(ui, /data-market-currency-mode="BUYER"/);
  assert.match(ui, /data-market-currency-mode="SELLER"/);
  assert.match(ui, /name="totalOffer"/);
  assert.match(ui, /name="priceReductionPct"/);
  assert.match(ui, /data-market-price-reference-total/);
  assert.match(ui, /data-market-price-savings/);
  assert.match(ui, /enteredTotalOffer\*sellerLiveRate/);
  assert.match(ui, /enteredTotalOffer\*sellerAgreementRate\/buyerAgreementRate/);
  assert.match(ui, /sellerTotalOffer\/quantity/);
  assert.match(ui, /data-market-price-reduction-label/);
  assert.match(ui, /if\(!hasReference&&Number\.isFinite\(currentOffer\)/);
  assert.match(ui, /previousSellerOffer/);
  assert.match(ui, /Number\.isFinite\(enteredTotalOffer\)/);
  const intentClickHandler = ui.slice(ui.indexOf("if (target.hasAttribute('data-market-intent-response'))"),
    ui.indexOf("if (target.hasAttribute('data-market-lane'))", ui.indexOf("if (target.hasAttribute('data-market-intent-response'))")));
  assert.match(intentClickHandler, /selectedMarketIntentDraft =/);
  assert.doesNotMatch(intentClickHandler, /syncMarket|createProposal|executableLocalPrice/,
    'opening an EOI must only prefill the negotiation form and must not send a proposal');
  assert.match(ui, /bilateral\.syncMarket\(player,target\)/,
    'the existing negotiation form remains the proposal submission authority');
  assert.match(ui, /const canSubmit=!!\(playerCountry&&\s*bilateral&&/);
  assert.doesNotMatch(ui, /This country view is read-only\. Return to your active player country to negotiate\./,
    'the global EOI desk must negotiate as the active player session even when a different country profile is currently viewed');
});


test('Trade & Commerce exposes a read-only NPC Industry view for factory, input, contract and market status', () => {
  for (const requiredText of [
    'function panelMarketIndustry(country)',
    'data-market-view="industry"',
    'panelMarketIndustry(scopedCountry)',
    'Industry and supply',
    'Raw material inputs',
    'Factory output and stock',
    'Construction material readiness',
    'Factory roster audit:',
    'SIMULATION_RESOURCE_UNIT',
    'Construction BOM shortfalls are added to the existing bounded NPC trade planner',
    'Import requests',
    'Long-term supply contracts',
    'Global market offers',
    'Recent settled trades'
  ]) assert.ok(ui.includes(requiredText), requiredText);
  const industryPanel = ui.slice(ui.indexOf('function panelMarketIndustry'), ui.indexOf('function panelMarketNegotiation'));
  for (const forbiddenCall of ['market.rebuild(', 'evaluateDemand(', 'publishStructuralSurplusOffers(', 'createRequest(']) {
    assert.equal(industryPanel.includes(forbiddenCall), false,
      'opening the Industry view must not call ' + forbiddenCall);
  }
  for (const requiredText of ['npcIndustryRuntimeV1','productionLedger','constructionMaterials'])
    assert.ok(industryPanel.includes(requiredText), requiredText);
});


test('global commodity market uses the user artwork in the offline shell cache', () => {
  const serviceWorker = fs.readFileSync('omega-offline-map-sw.js', 'utf8');
  const shellCacheMatch = serviceWorker.match(/CACHE_NAME = "omega-offline-atlas-shell-v([0-9]+)"/);
  assert.ok(shellCacheMatch && Number(shellCacheMatch[1]) >= 200,
    'Trade EOI post-finalizer refresh must ship through a new versioned shell cache');
  assert.match(serviceWorker, /"\.\/omega_npc_national_macro_economy_runtime_v1\.js"/,
    'the refreshed shell must install the NPC macro finalizer that publishes EOI refresh-ready');
  assert.match(serviceWorker, /"\.\/omega_resource_command_center_ui_v1\.js"/,
    'the refreshed shell must install the Trade dashboard subscriber');
  for (const asset of [
    'omega_autonomous_national_trade_decision_engine_v1.js',
    'omega_autonomous_national_trade_decision_rules_v1.json',
    'omega_autonomous_npc_industry_runtime_v1.js',
    'omega_autonomous_npc_industry_rules_v1.json',
    'assets/omega-global-market/market-header.svg',
    'assets/omega-global-market/raw-mining.svg',
    'assets/omega-global-market/factory-refinery.svg',
    'assets/omega-global-market/food-products.svg'
  ]) assert.ok(serviceWorker.includes('./' + asset), asset + ' must be available offline');
});
