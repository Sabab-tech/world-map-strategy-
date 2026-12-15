import assert from 'node:assert/strict';

const scheduled = new Map();
globalThis.Omega = globalThis.Omega || {};
globalThis.Omega.WorldSimulationScheduler = {
  registerCountryHandler(id, handler, options = {}) {
    scheduled.set(id, { handler, options });
    return () => scheduled.delete(id);
  }
};
globalThis.Game = {state:{
  simulation:{turn:10,session:{playerCountryId:'USA'}},
  economy:{
    BGD:{gdp:10000000,gdp_growth:3.2,debt:5000000,inflation:4.1,unemployment:5.2,
      taxRevenue:700000,taxRate:12,imports:900000,exports:1200000,trade_balance:300000,
      productionAssets:[{id:'BGD-FACTORY-1',status:'OPERATIONAL',capacity:500}]},
    USA:{gdp:50000000,debt:10000000,inflation:2.1,productionAssets:[
      {id:'USA-FACTORY-1',factoryType:'STEEL',status:'OPERATIONAL',capacity:900,productionStatus:'RUNNING'}
    ]}
  },
  finance:{
    BGD:{available:1000000,reserves:2000000,foreignCurrency:750000,taxRevenue:700000,revenue:900000,expenditure:850000},
    USA:{available:1000000,reserves:5000000,foreignCurrency:4500000}
  },
  resource:{
    BGD:{inventory:{steel:1000},production:{steel:100},consumption:{steel:150},reserves:{steel:500},
      mineStates:[{mineId:'BGD-MINE-1',status:'OPERATIONAL'}]},
    USA:{inventory:{steel:2000},production:{steel:300},consumption:{steel:250},reserves:{steel:1000},
      mineStates:[{mineId:'USA-MINE-1',status:'OPERATIONAL'}]}
  },
  military:{
    BGD:{forceStructure:{personnel:12000,units:30},readiness:68,mobilizationReadiness:55,logistics:{readiness:70}},
    USA:{forceStructure:{personnel:80000,units:200},readiness:85,mobilizationReadiness:80}
  },
  foreign:{
    BGD:{relations:{USA:{overall:20,trust:15,trade:40,political:25,war_state:false,sanctions:false}},treaties:{},negotiations:{}},
    USA:{relations:{BGD:{overall:20,trust:15,trade:40,political:25,war_state:false,sanctions:false}},treaties:{},negotiations:{}}
  },
  intelligence:{
    BGD:{state:{espionage:{capability:100},counterIntelligence:{efficiency:30}},opponentBeliefs:{}},
    USA:{state:{espionage:{capability:50},counterIntelligence:{efficiency:0}},opponentBeliefs:{}}
  }
}};
globalThis.CustomEvent = globalThis.CustomEvent || class CustomEvent {
  constructor(type, init = {}) { this.type = String(type); this.detail = init.detail; }
};
if (typeof globalThis.dispatchEvent !== 'function') {
  const target = new EventTarget();
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
}
await import('../omega_universal_entity_identity_engine.js');
await import('../omega_country_semantic_bridge.js');
const identity = globalThis.OmegaCanonicalIdentityRegistry || globalThis.OmegaCountrySemanticBridge;
await identity.init();
await import('../omega_ministry_registry.js');
await import('../omega_ministry_state_provider.js');
await import('../omega_ministry_information_policy.js');
await import('../omega_ministry_decision_framework.js');
await import('../omega_ministry_state_transaction.js');
await import('../omega_ministry_interoperability_system.js');
await import('../omega_opponent_autonomy_system.js');
await import('../omega_country_decision_analysis_runtime_v1.js');
await import('../omega_opponent_covert_operations_v1.js');

const analysis = globalThis.OmegaCountryDecisionAnalysis;
const autonomy = globalThis.OmegaOpponentAutonomy;
const covert = globalThis.OmegaOpponentCovertOperations;
const mesh = globalThis.Omega.MinistryInteroperability;
assert.ok(analysis);
assert.ok(covert);
assert.equal(covert.diagnostics().handlersInstalled, true, JSON.stringify(covert.diagnostics()));
assert.equal(covert.diagnostics().schedulerRegistered, true);
assert.deepEqual(scheduled.get('omega.opponent-covert-disruption-lifecycle').options.tiers,['PLAYER','ACTIVE','MACRO']);

const npc = analysis.analyzeCountry('BGD');
assert.equal(npc.status,'COMPLETE');
assert.equal(npc.isPlayerCountry,false);
assert.equal(npc.domains.economy.gdp.value,10000000);
assert.equal(npc.domains.economy.gdp.observationTurn,10);
assert.equal(npc.domains.economy.gdp.confidence,'HIGH_RUNTIME_OBSERVATION');
assert.equal(npc.domains.economy.debt.value,5000000);
assert.equal(npc.domains.economy.debtToGdp.value,0.5);
assert.equal(npc.domains.economy.taxRevenue.value,700000);
assert.equal(npc.domains.economy.foreignCurrency.value,750000);
assert.equal(npc.domains.industry.factoryCount,1);
assert.equal(npc.domains.resources.mineCount,1);
assert.equal(npc.domains.resources.flows.find(x=>x.resourceId==='steel').balance,-50);
assert.equal(npc.domains.military.personnel.value,12000);
assert.equal(npc.domains.diplomacy.relationCount,1);
assert.equal(npc.decisionAuthority,'NPC_AUTONOMY');

const player = analysis.analyzeCountry('USA');
assert.equal(player.isPlayerCountry,true);
assert.equal(player.decisionAuthority,'PLAYER_ONLY');
assert.equal(analysis.evaluateCovertAction('USA','BGD','ESPIONAGE_COLLECT').reason,
  'PLAYER_COUNTRY_DECISIONS_RESERVED_FOR_PLAYER');
assert.equal(analysis.evaluateCovertAction('BGD','USA','SABOTAGE_FACTORY').status,'READY');

const sabotagePayment=autonomy.dispatch('OMEGA_AUTO_FINANCE_COMMIT','BGD',{
  amount:125000,decisionId:'SABOTAGE-TEST'
});
assert.equal(sabotagePayment.status,'APPLIED',JSON.stringify(sabotagePayment));
const sabotage = covert.executeOperation({
  countryId:'BGD',targetCountryId:'USA',action:'SABOTAGE_FACTORY',operationId:'SABOTAGE-TEST'
});
assert.equal(sabotage.status,'APPLIED',JSON.stringify(sabotage));
assert.equal(sabotage.success,true);
assert.equal(sabotage.detected,false);
assert.equal(globalThis.Game.state.economy.USA.productionAssets[0].status,'MAINTENANCE');
assert.equal(globalThis.Game.state.economy.USA.productionAssets[0].productionStatus,'STOPPED');
assert.equal(globalThis.Game.state.intelligence.BGD.covertOperations.length,1);
assert.equal(globalThis.Game.state.finance.BGD.available,875000,'NPC covert operations must pay the observed operation cost');

globalThis.Game.state.simulation.turn=11;
assert.equal(covert.processCountry('USA').restored,0,'temporary disruption must not expire early');
globalThis.Game.state.simulation.turn=12;
const expiry = covert.processCountry('USA');
assert.equal(expiry.restored,1,JSON.stringify(expiry));
assert.equal(globalThis.Game.state.economy.USA.productionAssets[0].status,'OPERATIONAL');
assert.equal(globalThis.Game.state.economy.USA.productionAssets[0].productionStatus,'RUNNING');
assert.equal(globalThis.Game.state.economy.USA.productionAssets[0].covertDisruption.active,false);

const espionagePayment=autonomy.dispatch('OMEGA_AUTO_FINANCE_COMMIT','BGD',{
  amount:25000,decisionId:'ESPIONAGE-TEST'
});
assert.equal(espionagePayment.status,'APPLIED',JSON.stringify(espionagePayment));
const espionage = covert.executeOperation({
  countryId:'BGD',targetCountryId:'USA',action:'ESPIONAGE_COLLECT',operationId:'ESPIONAGE-TEST'
});
assert.equal(espionage.status,'APPLIED',JSON.stringify(espionage));
assert.equal(espionage.success,true);
assert.equal(espionage.detected,false);
assert.equal(globalThis.Game.state.intelligence.BGD.covertReports.USA.economy.gdp,50000000);
assert.equal(globalThis.Game.state.intelligence.BGD.covertOperations.length,2);
assert.equal(globalThis.Game.state.finance.BGD.available,850000);

globalThis.Game.state.intelligence.SAU={state:{espionage:{capability:0}},opponentBeliefs:{}};
globalThis.Game.state.finance.SAU={available:1000000};
const exposedPayment=autonomy.dispatch('OMEGA_AUTO_FINANCE_COMMIT','SAU',{amount:25000,decisionId:'EXPOSED-OP-8'});
assert.equal(exposedPayment.status,'APPLIED',JSON.stringify(exposedPayment));
globalThis.Game.state.foreign.SAU={relations:{BGD:{overall:20,trust:15,trade:40,political:25,war_state:false,sanctions:false}}};
globalThis.Game.state.intelligence.BGD.state.counterIntelligence.efficiency=100;
const exposed=covert.executeOperation({
  countryId:'SAU',targetCountryId:'BGD',action:'ESPIONAGE_COLLECT',operationId:'EXPOSED-OP-8'
});
assert.equal(exposed.status,'APPLIED',JSON.stringify(exposed));
assert.equal(exposed.success,true);
assert.equal(exposed.detected,true);
assert.equal(globalThis.Game.state.intelligence.BGD.detectedOperations.length,1);
assert.equal(globalThis.Game.state.foreign.BGD.diplomaticIncidents.length,1);
assert.equal(globalThis.Game.state.foreign.BGD.diplomaticIncidents[0].sourceCountryId,'SAU');

const duplicate = covert.executeOperation({
  countryId:'BGD',targetCountryId:'USA',action:'ESPIONAGE_COLLECT',operationId:'ESPIONAGE-TEST'
});
assert.equal(duplicate.duplicate,true,'operation IDs must be idempotent');
const playerAction = covert.executeOperation({
  countryId:'USA',targetCountryId:'BGD',action:'ESPIONAGE_COLLECT',operationId:'PLAYER-ATTEMPT'
});
assert.equal(playerAction.status,'BLOCKED');
console.log('OMEGA COUNTRY DECISION ANALYSIS AND COVERT OPERATIONS TEST PASSED');
