import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const between = (source, startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, 'missing source marker: ' + startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, 'missing end marker: ' + endMarker);
  return source.slice(start, end);
};

test('Home Ministry turn work uses the player identity, not the browsed country list', () => {
  const source = read('omega_home_ministry_engine_v1.js');
  const turn = between(source, 'function onTurnCommitted(){', 'function processSelectedCountryTurn(event)');
  assert.match(turn, /const cid=playerCountry\(\)/);
  assert.doesNotMatch(turn, /simulationCountryIds\(\)/);
  assert.match(source, /function playerCountry\(\)[\s\S]*?return normalizeCountry\(raw\);/);
  assert.doesNotMatch(between(source, 'function playerCountry(){', 'function rootState()'), /currentActiveCountry|CountryIOS\.activeCountry|OmegaMinistryViewCountry|'USA'/);
});

test('Home Ministry budget panel does not invent USA when country identity is unavailable', () => {
  const source = read('omega_home_ministry_budget_ui_v2.js');
  const country = between(source, 'function country() {', 'function esc(');
  assert.doesNotMatch(country, /\|\|\s*'USA'/);
});

test('factory and resource-research background ticks are scoped to one player country', () => {
  const factory = read('omega_resource_industrial_network_v1.js');
  const factoryBoot = between(factory, 'function boot(){', "boot();");
  const factoryTurn = between(factoryBoot, "g.addEventListener('OMEGA_SIMULATION_TURN_COMMITTED'", "g.addEventListener('OMEGA_RESOURCE_EXTRACTION_COMPLETED'");
  assert.match(factoryTurn, /playerSimulationCountryId\(\)/);
  assert.doesNotMatch(factoryTurn, /runtimeCountryIds\(\)|for\s*\(const countryId of countries\)/);

  const research = read('omega_resource_research_runtime_v1.js');
  assert.match(research, /function processPlayerCountryForTurn\(\)/);
  assert.match(research, /g\.addEventListener\('OMEGA_SIMULATION_TURN_COMMITTED',processPlayerCountryForTurn\)/);
  assert.doesNotMatch(research, /g\.addEventListener\('OMEGA_SIMULATION_TURN_COMMITTED',\(\)=>processAll\(\)\)/);
});

test('resource economy and mine/action pipelines never call world-wide processing on the turn event', () => {
  const economy = read('omega_resource_economy_runtime_v2.js');
  const runTurnCore = between(economy, 'function runTurnCore(cid){', 'var resourceTurnPromises=');
  assert.match(runTurnCore, /runDailyWorkloadPlan\(cid,endowment,industrial\)/,
    'the single-country turn path must use the universal checkpointed workload planner');
  const resourcePhase = between(economy, 'async function runCheckpointedResourceExtraction(countryId,endowment,options={}){', 'function dailyWorkloadProgress(');
  assert.match(resourcePhase, /endowment\.startCountryProduction\(cid,null,\{[\s\S]*?productionPeriodTurn:periodTurn,productionPeriodId:periodId/,
    'resource catch-up must retain the canonical country extraction entry point and pass the daily period identity');
  assert.match(resourcePhase, /!session\.playerCountryId\|\|canonical\(session\.playerCountryId\)!==cid/,
    'checkpoint scope must remain bound to the active player country');
  assert.match(resourcePhase, /endowment\.startCountryProduction\(cid,null,\{skipHydrationIfReady:true(?:,coreOnly:true)?\}\)/,
    'legacy runtime fallback must remain available when checkpoint APIs are absent');
  assert.match(resourcePhase, /endowment\.extractCountry\(cid\)/, 'legacy endowment fallback remains available when checkpoint APIs are absent');
  assert.doesNotMatch(runTurnCore, /extractAll\(\)|countries\(\)\.forEach|GlobalTrade\.processAll/);
  const runTurn = between(economy, 'function runTurn(){', 'var resourceUiRefreshPending=false;');
  assert.match(runTurn, /playerSimulationCountryId\(\)/);
  const turnHandler = between(economy, 'function runResourceEconomyTurnParticipant(){', 'function installResourceEconomyTurnParticipant(){');
  assert.match(turnHandler, /playerSimulationCountryId\(\)/);
  const turnRegistration = between(economy, 'function installResourceEconomyTurnParticipant(){', 'function boot(){');
  assert.match(turnRegistration, /registerSubsystem\|\|simulation\.registerTurnParticipant/);
  assert.match(turnRegistration, /omega\.resource-economy\.player-country/);

  const actions = read('omega_resource_action_execution_runtime.js');
  assert.match(actions, /function onTurn\(\)\{const countryId=playerSimulationCountryId\(\);if\(countryId\)return processCountry\(countryId\)/);
  assert.match(actions, /g\.addEventListener\('OMEGA_SIMULATION_TURN_COMMITTED',onTurn\)/);

  const policy = read('omega_resource_strategic_policy_runtime_v1.js');
  const turnIndex = policy.indexOf("g.addEventListener('OMEGA_SIMULATION_TURN_COMMITTED'");
  assert.notEqual(turnIndex, -1);
  const policyTurn = policy.slice(turnIndex, policy.indexOf('\n }', turnIndex));
  assert.match(policyTurn, /playerSimulationCountryId\(\)/);
  assert.match(policyTurn, /processPowerCountry\(selected\)/);
  assert.doesNotMatch(policyTurn, /for\s*\(const c of countryIds\(\)\)/);
});

test('checkpointed industrial results survive catch-up and never invoke the legacy factory runner twice', () => {
  const economy = read('omega_resource_economy_runtime_v2.js');
  const workload = between(economy, 'async function runDailyWorkloadPlan', 'function runTurnCore');
  assert.ok(workload.includes('var domainResults={resources:null,industrial:null,food:null}'));
  assert.ok(workload.includes('rememberDomainResults(report)'));
  assert.ok(workload.includes('rememberDomainResults(next)'));
  assert.ok(workload.includes('domainResults:domainResults'));
  assert.ok(workload.includes('industrialHandled:resourcesReady&&industrialReady'));
  assert.ok(workload.includes('foodHandled:foodReady'));

  const summary = between(economy, 'function productionSummaryFromIndustrialResult', 'function finalizeCountryProcessing');
  assert.ok(summary.includes("result&&result.production&&typeof result.production==='object'"),
    'the checkpointed runner must expose its nested factory records to finalization');

  const finalizer = between(economy, 'async function processCountryForTurn', 'var worldMineStatsCache');
  assert.ok(finalizer.includes('else if(industrialCheckpointed)'),
    'an enabled checkpointed industrial domain must suppress a second legacy factory pass');
  assert.ok(finalizer.includes('executeFactoriesCooperatively'));

  const runTurnCore = between(economy, 'function runTurnCore(cid){', 'var resourceTurnPromises=');
  assert.ok(runTurnCore.includes('processCountryForTurn(cid,industrialResult,industrialCheckpointed)'));
});
test('global market and trade background handlers do not write or tick every country', () => {
  const market = read('omega_global_market_system.js');
  const marketTurn = between(market, 'function onTurn(){', 'function diagnostics(){');
  assert.match(marketTurn, /playerSimulationCountryId\(\)/);
  assert.match(marketTurn, /rebuildCountry\(selected\)/);
  assert.doesNotMatch(marketTurn, /for\s*\(const c of countries\(\)\)/);

  const trade = read('omega_global_trade_system.js');
  assert.match(trade, /function onTurn\(\)\{return processPlayerCountryTurn\(\);\}/);
  assert.match(trade, /function processPlayerCountryTurn\(\)/);
});

test('country selection after catalog readiness retries only when a player country exists', () => {
  const source = read('omega_resource_endowment_runtime.js');
  const ready = between(source, 'function onReady(){', 'function publishBootstrapStatus(');
  assert.ok(ready.includes("last?.status==='WAITING_FOR_PLAYER_COUNTRY'&&!!playerSimulationCountryId()"));
  assert.match(ready, /waitingCountrySelected/);
});

test('request events and mine-commission callbacks cannot trigger work for a foreign country', () => {
  const actions = read('omega_resource_action_execution_runtime.js');
  const actionEvent = between(actions, 'function onEvent(e){', 'function onTurn(){');
  assert.match(actionEvent, /const selected=playerSimulationCountryId\(\)/);
  assert.match(actionEvent, /if\(!selected\)return \{status:'SKIPPED',reason:'PLAYER_COUNTRY_NOT_SELECTED'\}/);
  assert.match(actionEvent, /if\(!cid\|\|cid!==selected\)return \{status:'SKIPPED',reason:'PLAYER_COUNTRY_SCOPE_VIOLATION'/);
  assert.match(actionEvent, /return processCountry\(selected\)/);
  assert.doesNotMatch(actionEvent, /if\(c\)processCountry\(c\)/);

  const endowment = read('omega_resource_endowment_runtime.js');
  const mineCommission = between(endowment, 'function onMineCommissioned(evt){', 'async function loadCanonicalSiteCatalogData(){');
  assert.match(mineCommission, /const selectedCountryId=playerSimulationCountryId\(\)/);
  assert.match(mineCommission, /if\(!selectedCountryId\)/);
  assert.match(mineCommission, /if\(country!==selectedCountryId\)/);
  assert.ok(mineCommission.indexOf('if(country!==selectedCountryId)') < mineCommission.indexOf('hydrateCountry(country)'),
    'foreign mine commission events must be rejected before country hydration');
});

test('mine extraction is not automatically ticked for every country at startup or turn commit', () => {
  const source = read('omega_resource_endowment_runtime.js');
  assert.match(source, /function playerSimulationCountryId\(\)/, 'endowment scope must resolve the authoritative player country');
  const bootstrap = between(source, 'function onSiteBindingReady(){', 'function diagnostics(){');
  assert.match(bootstrap, /const selectedCountryId=playerSimulationCountryId\(\)/);
  assert.match(bootstrap, /PRODUCTION_TICK_DEFERRED_TO_PLAYER_COUNTRY_TURN/);
  assert.match(bootstrap, /const hydrationCountryIds=activeCountrySites\.length\?\[selectedCountryId\]:\[\]/);
  assert.match(bootstrap, /const countryState=resourceBucketForCountry\(selectedCountryId\)/);
  assert.match(bootstrap, /outputsBySite=new Map\(\),outputsByOccurrence=new Map\(\)/);
  assert.match(bootstrap, /for\(const site of activeCountrySites\)/);
  assert.doesNotMatch(bootstrap, /Object\.keys\(bindingSync\.executionSiteIdsByCountry\|\|\{\}\)/);
  assert.doesNotMatch(bootstrap, /await extractAll\(\)|startCountryProduction\(countryId,siteIds\)/);
  assert.doesNotMatch(source, /function onTurn\(\)\{return extractAll\(\);\}/);
  assert.doesNotMatch(source, /addEventListener\?\.\('OMEGA_SIMULATION_TURN_COMMITTED',onTurn\)/);
  assert.match(source, /function extractAll\(\)/,
    'the explicit batch API can remain available without being wired to automatic background ticks');
});
