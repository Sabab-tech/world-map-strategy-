import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const countryManifest=JSON.parse(readFileSync(new URL('../minister_country_roster_manifest_v1.json',import.meta.url),'utf8'));
const playableCountryIds=Object.keys(countryManifest.countries);
const playableCountrySet=new Set(playableCountryIds);

globalThis.OmegaMinisterIdentityPool={
  getPlayableCountryIds(){return playableCountryIds.slice();},
  isPlayableCountry(value){return playableCountrySet.has(String(value||'').trim().toUpperCase());}
};
globalThis.Game={state:{
  simulation:{turn:1},
  cabinet:{BGD:{autonomyReservations:[]},SAU:{autonomyReservations:[]}},
  finance:{BGD:{available:200000,reserves:200000,currencyCode:'USD'},SAU:{available:100000,reserves:100000,currencyCode:'USD'}},
  resource:{BGD:{inventory:{crude_oil:0},production:{crude_oil:0},consumption:{crude_oil:1000},reserves:{crude_oil:0},tradeAvailability:{crude_oil:0}},
            SAU:{inventory:{crude_oil:5000},production:{crude_oil:0},consumption:{crude_oil:0},reserves:{crude_oil:1000},tradeAvailability:{crude_oil:5000}}},
  foreign:{BGD:{relations:{SAU:{overall:80,trade:85,trust:75,political:80,trade_agreement:true,sanctions:false,war_state:false}},treaties:{}},
          SAU:{relations:{BGD:{overall:80,trade:85,trust:75,political:80,trade_agreement:true,sanctions:false,war_state:false}},treaties:{}}},
  trade:{BGD:{marketPrice:{crude_oil:100},routeCapacity:{crude_oil:10000}},SAU:{marketPrice:{crude_oil:100},routeCapacity:{crude_oil:10000}}}
}};
globalThis.CustomEvent=globalThis.CustomEvent||class{constructor(type,init={}){this.type=String(type);this.detail=init.detail;}};
if(typeof globalThis.dispatchEvent!=='function'){const t=new EventTarget();globalThis.dispatchEvent=t.dispatchEvent.bind(t);globalThis.addEventListener=t.addEventListener.bind(t);}

await import('../omega_universal_entity_identity_engine.js');
await import('../omega_country_semantic_bridge.js');
const identity=globalThis.OmegaCanonicalIdentityRegistry||globalThis.OmegaCountrySemanticBridge;
await identity.init();
// The identity runtime initializes after the fixture; rebind the test-only roster authority afterwards.
globalThis.OmegaMinisterIdentityPool={
  getPlayableCountryIds(){return playableCountryIds.slice();},
  isPlayableCountry(value){return playableCountrySet.has(String(value||'').trim().toUpperCase());}
};
await import('../omega_ministry_registry.js');
await import('../omega_ministry_state_provider.js');
await import('../omega_ministry_information_policy.js');
await import('../omega_ministry_decision_framework.js');
await import('../omega_ministry_state_transaction.js');
await import('../omega_ministry_interoperability_system.js');
await import('../omega_opponent_deep_memory_system.js');
await import('../omega_opponent_adaptive_strategy_system.js');
await import('../omega_opponent_autonomy_system.js');
await import('../omega_global_trade_system.js');

const autonomy=globalThis.OmegaOpponentAutonomy;
const plan=autonomy.importPlan('BGD','crude_oil',1000);
assert(plan);
assert(plan.countryId==='BGD');
assert(plan.runtimeMeasurement?.selected?.action==='IMPORT');

const supplier=autonomy.chooseImportSupplier('BGD',{runtimeMeasurement:{resourceId:'crude_oil',selected:{quantity:1000}}});
assert.equal(supplier.countryId,'SAU');
assert.equal(supplier.supply,5000);
assert.equal(supplier.agreementObserved,true);

const sent=autonomy.dispatch('OMEGA_AUTO_RESOURCE_IMPORT_REQUEST','BGD',{
  requestId:'REQ-LIVE-1',targetCountryId:'SAU',resourceId:'crude_oil',quantity:1000,unitPrice:100,reservationId:'RES-REQ-1',decisionId:'REQ-DEC-1'
});
assert.equal(sent.status,'APPLIED');
assert.equal(globalThis.Game.state.trade.BGD.importRequests[0].status,'SENT');

const trade=globalThis.OmegaGlobalTrade;
const liveRequest=globalThis.Game.state.trade.BGD.importRequests[0];
console.log('REVIEW_DIAG', JSON.stringify(trade.reviewRequest(liveRequest), null, 2));
console.log('TRADE_SCOPE_DIAG', JSON.stringify({
  playableBGD: globalThis.OmegaMinisterIdentityPool?.isPlayableCountry?.('BGD'),
  playableSAU: globalThis.OmegaMinisterIdentityPool?.isPlayableCountry?.('SAU'),
  rosterCount: trade.getWorldActivity({refresh:true}).summary?.countryCount,
  stage: liveRequest.stage, status: liveRequest.status,
  processingLock: globalThis.__omegaGlobalTradeProcessing === true,
  requestCountryId: liveRequest.countryId, requestTargetCountryId: liveRequest.targetCountryId
}));
trade.processAll();
console.log('PROCESS_TRACE', JSON.stringify(globalThis.__OMEGA_LAST_TRADE_PROCESS_TRACE, null, 2));
const req=globalThis.Game.state.trade.BGD.importRequests[0];
assert.equal(req.status,'SETTLED');
assert.equal(globalThis.Game.state.resource.BGD.inventory.crude_oil,1000);
assert.equal(globalThis.Game.state.resource.SAU.inventory.crude_oil,4000);
assert.equal(globalThis.Game.state.finance.BGD.available,100000);
assert.equal(globalThis.Game.state.finance.SAU.available,200000);
console.log('OMEGA AUTONOMOUS RESOURCE REQUEST AND SETTLEMENT TEST PASSED');