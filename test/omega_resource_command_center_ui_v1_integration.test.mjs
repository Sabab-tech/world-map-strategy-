import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ui = fs.readFileSync('omega_resource_command_center_ui_v1.js', 'utf8');
const tradeMinistryUi = fs.readFileSync('omega_ui_v2/screens/ministry-detail.js', 'utf8');
const ministry = fs.readFileSync('ministry_engine.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const market = fs.readFileSync('omega_global_market_system.js', 'utf8');
const logistics = fs.readFileSync('omega_resource_logistics_runtime_v1.js', 'utf8');
const policyRuntime = fs.readFileSync('omega_resource_strategic_policy_runtime_v1.js', 'utf8');
const panelIds = ['matrix','production-line','ontology','reserves','deposits','extraction','processing','inventory','logistics','industrial','trade','value','cascade','cognitive','power','environment'];

test('all sixteen Resource Ministry panels are registered, selectable and safe to render', () => {
  for (const id of panelIds) {
    assert.match(ui, new RegExp("id: '" + id + "'"));
    assert.match(ui, new RegExp("case '" + id + "'"));
  }
  assert.match(ui, /data-search-item/);
  assert.match(ui, /omega-rescc-search/);
  assert.match(ui, /omega-rescc-country/);

  const nodes = new Map();
  class FakeElement {
    constructor() { this.id=''; this.style={}; this.dataset={}; this.innerHTML=''; this.listeners={}; this.value=''; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    appendChild(child) { if (child.id) nodes.set(child.id, child); }
    querySelectorAll() { return []; }
    setAttribute() {}
    getBoundingClientRect() { return { width: 900, height: 240 }; }
    getContext() { return { clearRect(){}, fillText(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, arc(){}, closePath(){} }; }
  }
  const body = new FakeElement();
  const document = {
    body,
    createElement() { return new FakeElement(); },
    getElementById(id) { return nodes.get(id) || null; }
  };
  const state = {
    simulation:{turn:1},
    playerCountryId:'BGD',
    resource:{BGD:{inventory:{},reserves:{},production:{},batches:[],inventoryLots:{},mineProductionLedger:[],warehouse:{availableByResource:{},reservedByResource:{}},processedWarehouse:{availableByResource:{}},strategicReserve:{availableByResource:{}},reserveBufferRequests:[],surveyRequests:[],surveyResults:[],capacityUpgradeRequests:[],logistics:{shipments:[]},industrialNetwork:{shipments:[],siteExecutions:[]}}},
    economy:{BGD:{projects:[],productionAssets:[]}},
    finance:{BGD:{available:1000,currencyCode:'USD',reserves:500}},
    trade:{BGD:{importRequests:[],globalTradeLedger:{requests:[],decisions:[],settlements:[]}}}
  };
  const resourceSummary={briefing:'',globalMetrics:{},resourcesList:[]};
  let countryRegistryReads = 0;
  const sandbox = {
    document,
    Game:{state,countryLookup:{BGD:{name:'Bangladesh'}}},
    OmegaCanonicalIdentityRegistry:{list(){countryRegistryReads++;return [{id:'BGD'}];}},
    ResourceMinistryEngine:{
      resourceTypes:[],
      getSummary(){ return resourceSummary; },
      getAuthoritativeResourceSummary(){ return resourceSummary; },
      getCountryResourceProfile(){ return {identity:{name:'Bangladesh',officialName:'Bangladesh'}}; },
      getDepositsForCountry(){ return []; },
      getIntegratedResourceState(){ return state.resource.BGD; },
      normalizeCountryCode(x){ return String(x||'BGD').toUpperCase(); }
    },
    OmegaCabinetUI:{getResource16CardsHtml(){return '<div class="test-cards"></div>';}},
    Omega:{
      ResourceIndustrialNetwork:{diagnostics(){return {};},gameplayPipelineDiagnostics(){return {};}},
      ResourceLogisticsRuntime:{diagnostics(){return {};}},
      GlobalMarket:{quote(){return {status:'UNAVAILABLE'};},rebuild(){return {};},diagnostics(){return {};}},
      GlobalTrade:{diagnostics(){return {};}}
    },
    OmegaGlobalMarket:{quote(){return {status:'UNAVAILABLE'};},rebuild(){return {};},diagnostics(){return {};}},
    OmegaGlobalTrade:{diagnostics(){return {};}},
    OmegaResourceSystemHardening:{logisticsConstraints(){return {}},diagnostics(){return {}}},
    OmegaResourceAuthoritativeAdapter:{install(){}},
    setInterval(){return 1;},clearInterval(){},console,Date,Math,JSON,Object,Array,String,Number,RegExp,Map,Set,WeakMap
  };
  sandbox.window=sandbox;
  sandbox.globalThis=sandbox;
  vm.runInNewContext(ui,sandbox,{filename:'omega_resource_command_center_ui_v1.js'});

  const api=sandbox.OmegaResourceCommandCenterUI;
  assert.ok(api,'resource command-center UI API must install');
  for (const panel of panelIds) {
    assert.doesNotThrow(()=>api.open('BGD',panel), 'panel must render: '+panel);
    assert.equal(api.getState().panel,panel,'the requested panel route must remain selected');
    assert.match(document.getElementById('gsrsk-intelligence-modal').innerHTML,/Resource Command Center/);
  }
  const clickRoutes = [
    ['p01','matrix'],['p02','ontology'],['p03','reserves'],['p04','deposits'],
    ['p05','extraction'],['p06','processing'],['p07','inventory'],['p08','logistics'],
    ['p09','industrial'],['p10','trade'],['p11','value'],['p12','cascade'],
    ['p13','cognitive'],['p14','power'],['p15','environment']
  ];
  for (const [point,panel] of clickRoutes) {
    const outcome=sandbox.OmegaCabinetUI.executeResource16Point(point,'legacy-directive-must-not-run');
    assert.equal(outcome.status,'OPENED_PANEL','card '+point+' must open a panel');
    assert.equal(outcome.panel,panel,'card '+point+' must open its corresponding panel');
    assert.equal(api.getState().panel,panel,'selected panel must match card '+point);
  }
  assert.match(document.getElementById('gsrsk-intelligence-modal').innerHTML,/Resource Command Center/);
  assert.equal(countryRegistryReads,1,
    'the country selector must enumerate the canonical roster once across repeated panel renders');
});

test('resource state events refresh the visible panel without restarting immutable data warmup', () => {
  assert.match(ui,/const warmupInvalidationEvents = new Set/);
  assert.match(ui,/if \(warmupInvalidationEvents\.has\(name\)\)/);
  assert.match(ui,/if \(countryRosterInvalidationEvents\.has\(name\)\) countryListCache = null/);
  const handlerStart = ui.indexOf('const warmupInvalidationEvents = new Set');
  const handlerEnd = ui.indexOf('function unbindResourceDataRefreshEvents',handlerStart);
  const handlers = ui.slice(handlerStart,handlerEnd);
  assert.doesNotMatch(handlers,/OMEGA_SIMULATION_TURN_COMMITTED[^\]]*resourceDataWarmupAttempted = false/,
    'ordinary turn commits must not invalidate startup warmup or trigger another catalog load');
  assert.match(handlers,/Turn, inventory and settlement events update the visible panel only/);
});

test('legacy card names disclose feature gaps instead of claiming unsupported actions', () => {
  assert.match(ui,/p01: 'matrix'/);
  assert.match(ui,/p02: 'ontology'/);
  assert.match(ui,/p03: 'reserves'/);
  assert.match(ui,/p04: 'deposits'/);
  assert.match(ui,/p05: 'extraction'/);
  assert.match(ui,/p06: 'processing'/);
  assert.match(ui,/p07: 'inventory'/);
  assert.match(ui,/p08: 'logistics'/);
  assert.match(ui,/p09: 'industrial'/);
  assert.match(ui,/p10: 'trade'/);
  assert.match(ui,/p11: 'value'/);
  assert.match(ui,/p12: 'cascade'/);
  assert.match(ui,/p13: 'cognitive'/);
  assert.match(ui,/p06: 'processing'/);
  assert.match(ui,/p14: 'power'/);
  assert.match(ui,/p15: 'environment'/);
  assert.doesNotMatch(ui,/p16: 'environment'/);
  assert.match(ui,/AUTHORITATIVE TIME-SERIES NOT AVAILABLE/);
  assert.doesNotMatch(ui,/Math\.random\(/);
  assert.ok(ministry.includes("executeResource16Point('p05', 'drill_oil')"));
  assert.ok(ministry.includes("executeResource16Point('p15', 'build_solar')"));
  assert.match(ui,/Open 12-Question Screening Checklist/);
  assert.match(ui,/Open Treasury & SWF Console/);
  assert.match(ui,/tonnes CO₂e/i);
  assert.match(ui,/simulated gameplay assumptions, not measured national emissions/i);
  assert.match(ui,/data-form="carbon-quota"/);
  assert.match(ui,/policy\.evaluateCognitiveGate\(c/);
  assert.match(ui,/policy\.startPowerProject/);
  assert.match(ui,/policy\.remediateSite/);
  assert.match(ui,/policy\.startExploration/);
  assert.match(ui,/policy\.approveInvestment/);
  assert.match(ui,/policy\.commissionSite/);
  assert.match(ui,/Authoritative exploration projects/);
  assert.match(ui,/policy\.startPowerProject/);
  assert.match(ui,/data-form="carbon-emission"/);
  assert.match(ui,/data-form="remediation"/);
  assert.match(ui,/Persisted strategic gate decisions/);
  assert.match(ui,/2\.4 GW nuclear baseload project/);
});

test('the UI bridge loads after its data-owning engines and static HUD has no fabricated balance examples', () => {
  const uiTag = html.indexOf('src="omega_resource_command_center_ui_v1.js"');
  assert.ok(uiTag >= 0, 'new UI bridge must be loaded');
  for (const name of ['ministry_engine.js','resource_ministry_engine.js','omega_resource_authoritative_adapter.js','omega_resource_action_execution_runtime.js','omega_global_market_system.js','omega_global_trade_system.js']) {
    assert.ok(html.indexOf('src="'+name+'"') >= 0 && html.indexOf('src="'+name+'"') < uiTag, name + ' must load before the UI bridge');
  }
  assert.doesNotMatch(html,/\$100M|850 PP|12\.4 GW|500K BBL|\+5K\/s|\+150\/s|60 FPS/,
    'static HUD indicators must not substitute invented starting values');
  assert.match(html,/dropdown-cash-val[^>]*>NOT OBSERVED/);
});

test('trade form submits through the authoritative request runtime and action feedback rejects unsupported commands', () => {
  assert.match(ui,/trade\.createRequest/);
  assert.match(ui,/acceptedFalse/);
  assert.match(ui,/referenceLiquidity === true/);
  assert.match(ui,/NO_COMPATIBLE_FACTORY/);
  assert.match(ui,/ALL_12_QUESTIONS_REQUIRE_ANSWERS/);
  assert.match(ui,/UNHANDLED_UI_ACTION/);
});


test('value, cascade, market and logistics controls use authoritative records without inventing transactions',()=>{
  assert.match(ui,/data-form="swf-capitalise"/);
  assert.match(ui,/policy\.capitalizeSovereignWealthFund/);
  assert.match(ui,/Fund contribution ledger/);
  assert.match(ui,/native treasury units/i);
  assert.match(ui,/A simulated 2\.4 GW project uses native treasury units/);
  assert.match(ui,/Emission factors are simulated assumptions, not measured data/);
  assert.match(ui,/authoritativeRoutePolicy/);
  assert.match(ui,/policy\.isRouteBlocked/);
  assert.match(ui,/mutatesGameplay: false/);
  assert.match(market,/if\(ask\.referenceOnly===true\)continue;/);
  assert.match(market,/referenceAskDepth/);
  assert.match(market,/bestAsk=asks\.find\(x=>x\.referenceOnly!==true\)/);
  assert.match(logistics,/RESOURCE_ROUTE_BLOCKADE_ACTIVE/);
  assert.match(logistics,/dispatchCommitted:false/);
  assert.match(logistics,/shipmentAuthority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1'/);
  assert.match(logistics,/ROUTE_PREVIEW_ONLY/);
  assert.doesNotMatch(logistics,/log\.shipments=shipments/);
  assert.match(policyRuntime,/function capitalizeSwfTx/);
  assert.match(policyRuntime,/SWF_TRANSACTION_ID_CONFLICT/);
});

test('cognitive gate uses the server AI endpoint and cannot persist a player-only approval', () => {
  assert.match(ui, /\/api\/resource-decision\/ai-evaluate/);
  assert.match(ui, /aiCountrySnapshot\(c\)/);
  assert.match(ui, /aiAssessment:\s*body\.assessment/);
  assert.match(ui, /verdictRecorded:\s*false/);
  assert.match(ui, /body\.assessment\.authority\s*!==\s*'OMEGA_SERVER_RESOURCE_DECISION_AI'/);
  assert.match(ui, /liveSnapshotMatches/);
  assert.match(ui, /SIMULATION_STATE_CHANGED_DURING_AI_REVIEW/);
  assert.doesNotMatch(ui, /A player-entered 12-question screening decision is persisted/);
  assert.match(policyRuntime, /AI_ASSESSMENT_REQUIRED/);
  assert.match(policyRuntime, /SERVER_AI_DECISION_REQUIRED/);
  assert.match(policyRuntime, /aiGenerated!==true/);
});

test('quota enforcement and remediation follow-up are visible to the player and included in AI context', () => {
  assert.match(ui, /carbonQuotaEnforcementLedger/);
  assert.match(ui, /Carbon quota enforcement violations and remediation follow-up/);
  assert.match(ui, /BLOCKED attempts are kept separately from emissions actually committed|Blocked attempts are kept separately from emissions actually committed/);
  assert.match(ui, /carbonQuotaEnforcementLedger:.*slice\(-12\)/);
  assert.match(fs.readFileSync(new URL('../omega_resource_ai_decision_service.js', import.meta.url), 'utf8'), /recentQuotaEnforcement/);
});


test('industrial panel refreshes its first open when the shared factory catalog finishes loading', async () => {
  const nodes = new Map();
  class FakeElement {
    constructor() { this.id=''; this.style={}; this.dataset={}; this.innerHTML=''; this.listeners={}; this.value=''; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    appendChild(child) { if (child.id) nodes.set(child.id, child); }
    querySelectorAll() { return []; }
    setAttribute() {}
    getBoundingClientRect() { return { width:900, height:240 }; }
  }
  const document = {
    body:new FakeElement(),
    createElement() { return new FakeElement(); },
    getElementById(id) { return nodes.get(id) || null; }
  };
  const catalog = {
    factoryCatalogPolicy:{categoryOrder:['METALS_AND_ALLOYS']},
    factoryProfiles:{
      STEEL_AND_ALLOY_WORKS:{
        name:'Steel and Alloy Works',
        category:'METALS_AND_ALLOYS',
        defaultCapacityPerDay:10,
        employment:{jobsPerFactory:100},
        recipeIds:[]
      }
    },
    downstreamFactoryRecipes:{},
    processingRules:{}
  };
  const state={
    simulation:{turn:1},
    playerCountryId:'USA',
    resource:{USA:{industrialNetwork:{projects:[],siteFlowLedger:[]}}},
    economy:{USA:{productionAssets:[]}}
  };
  let catalogLoaded=false;
  const network={
    diagnostics(){return{};},
    gameplayPipelineDiagnostics(){return{perCountry:[]};},
    factoryCatalogDiagnostics(){return{status:catalogLoaded?'READY':'LOADING'};},
    factoryUtilityDiagnostics(){return{status:'UNKNOWN'};},
    loadCatalog(){
      return new Promise(resolve=>setTimeout(()=>{
        catalogLoaded=true;
        sandbox.OmegaResourceIndustrialCatalogData=catalog;
        sandbox.Omega.ResourceIndustrialCatalogData=catalog;
        resolve({status:'READY'});
      },40));
    }
  };
  const sandbox={
    document,
    Game:{state,countryLookup:{USA:{name:'United States'}}},
    ResourceMinistryEngine:{isReady:true},
    Omega:{ResourceIndustrialNetwork:network},
    OmegaResourceIndustrialNetwork:network,
    setTimeout,clearTimeout,setInterval,clearInterval,
    console,Date,Math,JSON,Object,Array,String,Number,RegExp,Map,Set,WeakMap,Promise
  };
  sandbox.window=sandbox;
  sandbox.globalThis=sandbox;
  vm.runInNewContext(ui,sandbox,{filename:'omega_resource_command_center_ui_v1.js'});
  const api=sandbox.OmegaResourceCommandCenterUI;
  assert.ok(api,'the resource command-center UI must install');
  api.open('USA','industrial');
  const modal=document.getElementById('gsrsk-intelligence-modal');
  assert.ok(modal && modal.style.display==='flex');
  assert.doesNotMatch(modal.innerHTML,/<article class="omega-rescc-factory-catalog-row"/,
    'the initial synchronous shell may render while the canonical factory catalog is loading');
  await new Promise(resolve=>setTimeout(resolve,360));
  assert.equal(catalogLoaded,true);
  assert.match(modal.innerHTML,/<article class="omega-rescc-factory-catalog-row"/,
    'the same open panel must refresh when the shared factory catalog resolves');
  assert.match(modal.innerHTML,/Steel and Alloy Works/);
});


test('optional semantic bootstrap stays idle until explicitly requested', () => {
  const source = fs.readFileSync('resource_ministry_engine.js', 'utf8');
  const start = source.indexOf('async init()');
  const end = source.indexOf('bootstrapLegacySemanticGraph() {', start);
  assert.ok(start >= 0 && end > start, 'the Resource Ministry init implementation must exist');
  const init = source.slice(start, end);
  assert.ok(init.includes('this.isReady = true;'),
    'canonical resource data must become ready independently of the legacy graph');
  assert.ok(init.includes("status: 'NOT_REQUESTED'"),
    'normal game startup must leave the duplicate legacy graph unbuilt');
  assert.equal(init.includes('semanticEngine.bootstrap(semanticInput)'), false,
    'normal initialization must not execute the duplicate graph');
  const methodEnd = source.indexOf('_mergeRuntimeDeposits(rows, sourceDatasetId)', end);
  const lazyBootstrap = source.slice(end, methodEnd);
  assert.ok(lazyBootstrap.includes('semanticEngine.bootstrap(semanticInput)'),
    'the legacy graph remains available through an explicit method');
  assert.ok(lazyBootstrap.includes('requestIdleCallback(resolve, { timeout: 5000 })'),
    'an explicit graph request must yield to idle time where supported');
  assert.ok(lazyBootstrap.includes('GSRSK_MASTER_ENGINE_BOOTSTRAP_COMPLETE'),
    'dependent integrations can observe explicit bootstrap completion');
});


test('Trade & Commerce refreshes on new orders, factory output and market-price publication', () => {
  const start=ui.indexOf('var marketRuntimeEvents = [');
  const end=ui.indexOf('var marketRefreshTimer',start);
  assert.ok(start>=0&&end>start,'the shared market must own one scoped runtime refresh subscription');
  const events=ui.slice(start,end);
  for(const eventName of [
    'OMEGA_TRADE_REQUEST_CREATED','OMEGA_TRADE_COUNTER_OFFERED',
    'OMEGA_RESOURCE_BUYER_ORDER_CREATED','OMEGA_RESOURCE_INVENTORY_CHANGED',
    'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED','OMEGA_RESOURCE_ECONOMY_UPDATED',
    'OMEGA_MARKET_PRICE_UPDATED'
  ]) assert.ok(events.includes("'" + eventName + "'"),eventName+' must refresh the mounted market');
});

test('the Global Commodity Market is moved into the Trade & Commerce ministry', () => {
  assert.ok(ui.includes('function renderMarketDashboard(root, country, options)'));
  assert.ok(ui.includes('renderMarketDashboard,'));
  assert.equal(ui.includes("id: 'market', num:"), false);
  assert.equal(ui.includes("case 'market': return panelMarket(country)"), false);
  assert.ok(tradeMinistryUi.includes("market:'Global Commodity Market'"));
  assert.ok(tradeMinistryUi.includes('data-omega-v2-trade-market-host'));
  assert.ok(tradeMinistryUi.includes('renderMarketDashboard(marketHost, country'));
  assert.ok(tradeMinistryUi.includes("section === 'market'"));
  const moduleLoader = fs.readFileSync('omega_ui_v2/module-loader.js', 'utf8');
  const serviceWorker = fs.readFileSync('omega-offline-map-sw.js', 'utf8');
  assert.ok(html.indexOf('omega_resource_command_center_ui_v1.js') >= 0);
  assert.ok(html.indexOf('omega_resource_command_center_ui_v1.js') < html.indexOf('omega_ui_v2/module-loader.js'),
    'the shared market renderer must load before the route loader');
  assert.ok(moduleLoader.includes('omega_ui_v2/screens/ministry-detail.js'),
    'Trade & Commerce ministry detail must be registered for on-demand loading');
  assert.ok(moduleLoader.includes('OmegaUIV2MinistryDetail'));
  assert.ok(serviceWorker.includes('./omega_ui_v2/screens/ministry-detail.js'),
    'the Trade & Commerce renderer must remain available offline');
});

test('integrated Production Line panel unifies existing resource, factory, private enterprise, warehouse, route and market controls', () => {
  assert.match(ui, /function panelProductionLine\(country\)/);
  assert.match(ui, /case 'production-line': return panelProductionLine\(country\)/);
  assert.match(ui, /Resource production/);
  assert.match(ui, /Raw-material warehouse/);
  assert.match(ui, /Routes and deliveries/);
  assert.match(ui, /Government factory production/);
  assert.match(ui, /Non-government factory production/);
  assert.match(ui, /Finished goods and processing/);
  assert.match(ui, /Market and trade/);
  for (const panel of ['extraction','inventory','logistics','industrial','processing','trade']) {
    assert.match(ui, new RegExp("manageButton\\('" + panel + "'"),
      'the unified view must route management to the existing authoritative ' + panel + ' panel');
  }
  assert.match(ui, /open-production-market/);
  assert.match(ui, /renderMarketDashboard\(host, countryId/);
  assert.match(ui, /line advances on committed simulation turns for the selected player country/);
});


test('Trade & Commerce opens Country Intentions by default and preserves explicit commodities/transactions routes', () => {
  assert.match(ui, /selectedMarketView = options\.initialView === 'transactions' \? 'transactions' :/);
  assert.match(ui, /options\.initialView === 'commodities' \? 'commodities' : 'intentions'/);
  assert.match(ui, /data-market-view="intentions"/);
  assert.match(tradeMinistryUi, /initialView:marketTab === 'transactions' \? 'transactions' : marketTab === 'negotiate' \? 'negotiate' : 'intentions'/);
  assert.equal(tradeMinistryUi.includes('transactionViewButton.click()'), false,
    'the requested initial market view must be selected before the first render, not by a synthetic click');
});
