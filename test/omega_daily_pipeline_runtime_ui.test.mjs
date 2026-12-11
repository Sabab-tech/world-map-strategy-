import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('daily pipeline status identifies the exact country, domain and phase without adding another clock', () => {
  const runtime=read('omega_resource_economy_runtime_v2.js');
  assert.match(runtime,/lastChangedDomain:domain/);
  assert.match(runtime,/phaseStatus:String\(status\|\|'UNKNOWN'\)\.toUpperCase\(\)/);
  assert.match(runtime,/new g\.CustomEvent\('OMEGA_DAILY_PIPELINE_STATUS_UPDATED'/);
  const turnCore=runtime.slice(runtime.indexOf('function runTurnCore(cid)'),runtime.indexOf('var resourceTurnPromises'));
  assert.ok(turnCore.indexOf('runDailyWorkloadPlan(cid,endowment,industrial)')>0);
  assert.ok(turnCore.indexOf("publishDailyPipelineStatus(cid,'treasury','RUNNING'")>
    turnCore.indexOf('runDailyWorkloadPlan(cid,endowment,industrial)'));
  assert.ok(turnCore.indexOf("publishDailyPipelineStatus(cid,'market','RUNNING'")>
    turnCore.indexOf("publishDailyPipelineStatus(cid,'treasury','COMPLETED'"));
  assert.match(turnCore,/g\.OmegaGlobalMarket\.rebuildCountry\(cid\)/);
  assert.match(turnCore,/g\.OmegaGlobalTrade\.processCountry\(cid\)/);
});

test('Mining and factory screens update the stage indicator immediately and refresh only their own completed phase', () => {
  const resource=read('omega_ui_v2/screens/resource-ministry.js');
  assert.match(resource,/data-omega-daily-pipeline/);
  assert.match(resource,/OMEGA_DAILY_PIPELINE_STATUS_UPDATED/);
  assert.match(resource,/updateDailyPipelineStatusPanel\(root,root\.__omegaV2CurrentCountryKey\)/);
  assert.match(resource,/changed!=='resources'\|\|!\['COMPLETED','FAILED'\]\.includes\(phase\)/);
  assert.match(resource,/eventCountry && eventCountry !== key\(root\.__omegaV2CurrentCountryKey\)/);

  const industry=read('omega_ui_v2/screens/industry.js');
  assert.match(industry,/data-omega-daily-pipeline/);
  assert.match(industry,/OMEGA_DAILY_PIPELINE_STATUS_UPDATED/);
  assert.match(industry,/updateIndustryDailyPipelineStatusPanel\(root,selectedCountry\)/);
  assert.match(industry,/changed!=='industrial'\|\|!\['COMPLETED','FAILED'\]\.includes\(phase\)/);
  assert.match(industry,/sourceCountry && selectedCountry && sourceCountry !== selectedCountry/);
});

test('Market status stays live during the turn while expensive market rendering remains coalesced and country-scoped', () => {
  const market=read('omega_resource_command_center_ui_v1.js');
  assert.match(market,/data-omega-daily-pipeline/);
  assert.match(market,/OMEGA_DAILY_PIPELINE_STATUS_UPDATED/);
  assert.match(market,/marketEventMatchesDashboardCountry\(event,scopedCountry\)/);
  assert.match(market,/updateMarketDailyPipelineStatusPanel\(root,scopedCountry\)/);
  const marketHandlers=market.slice(market.indexOf('marketRuntimeEvents.forEach'),market.indexOf("try { if (root.addEventListener) root.addEventListener('focusout'"));
  assert.match(marketHandlers,/OMEGA_DAILY_PIPELINE_STATUS_UPDATED/);
  assert.match(marketHandlers,/scheduleMarketDashboardRefresh\(name\)/,
    'world-wide NPC trade activity must still refresh the shared market view');
  const statusHandler=market.slice(market.indexOf("if(name==='OMEGA_DAILY_PIPELINE_STATUS_UPDATED')"),
    market.indexOf('scheduleMarketDashboardRefresh(name);',market.indexOf("if(name==='OMEGA_DAILY_PIPELINE_STATUS_UPDATED')")));
  assert.match(statusHandler,/updateMarketDailyPipelineStatusPanel/);
  assert.doesNotMatch(statusHandler,/scheduleMarketDashboardRefresh/);
  const flush=market.slice(market.indexOf('function flushMarketDashboardRefresh'),market.indexOf('function scheduleMarketDashboardRefresh'));
  assert.match(flush,/__OMEGA_SIMULATION_PIPELINE_ACTIVE__/,
    'full market repaint must remain deferred until the state-changing turn participant releases the state');
});

test('NPC interactions remain on the existing bounded country scheduler', () => {
  const scheduler=read('omega_world_simulation_scheduler_v1.js');
  assert.match(scheduler,/CONSTRAINED_MACRO_COUNTRIES_PER_TURN:1/);
  assert.match(scheduler,/CONSTRAINED_ACTIVE_COUNTRIES_PER_TURN:1/);
  assert.match(scheduler,/registerCountryHandler/);
  assert.match(scheduler,/registerEventHandler/);
  assert.match(scheduler,/evaluateOpponent\(id,turn,'MACRO'\)/);
});
