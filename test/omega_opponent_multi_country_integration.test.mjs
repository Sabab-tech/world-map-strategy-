import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

globalThis.Game={state:{simulation:{turn:1},finance:{},economy:{},population:{},resource:{},cities:{},projects:{},military:{},foreign:{},trade:{},cabinet:{},intelligence:{}}};
globalThis.CustomEvent=globalThis.CustomEvent||class{constructor(type,init={}){this.type=String(type);this.detail=init.detail;}};
if(typeof globalThis.dispatchEvent!=='function'){const t=new EventTarget();globalThis.dispatchEvent=t.dispatchEvent.bind(t);globalThis.addEventListener=t.addEventListener.bind(t);}

await import('../omega_universal_entity_identity_engine.js');
await import('../omega_country_semantic_bridge.js');
const bridge=globalThis.OmegaCanonicalIdentityRegistry||globalThis.OmegaCountrySemanticBridge;
await bridge.init();
await import('../omega_resource_semantic_bridge.js');
await import('../resource_ministry_engine.js');
await import('../omega_ministry_registry.js');
await import('../omega_ministry_state_provider.js');
await import('../omega_ministry_information_policy.js');
await import('../omega_ministry_decision_framework.js');
await import('../omega_ministry_state_transaction.js');
await import('../omega_ministry_interoperability_system.js');
await import('../omega_simulation_runtime.js');
await import('../omega_opponent_deep_memory_system.js');
await import('../omega_opponent_intelligence_evolution_system.js');
await import('../omega_opponent_adaptive_strategy_system.js');
await import('../opponent_country_rules.js');
await import('../omega_opponent_autonomy_system.js');
await import('../omega_global_trade_system.js');
await import('../omega_opponent_treaty_lifecycle_system.js');
await import('../omega_opponent_second_order_consequence_system.js');

const rules=globalThis.Omega.OpponentCountryRules;
const coreCountryContext=JSON.parse(await fs.readFile(new URL('../resource_country_resource_context_index.json',import.meta.url),'utf8'));
if(rules.instance.initPromise)await rules.instance.initPromise;
rules.setDataset('coreCountries',coreCountryContext);
rules.setDataset('countries',bridge.getDataset('countries.json'));
await rules.initialize({force:true,fetchCountries:false});
const roster=await rules.listCountryIds();
assert.equal(roster.length,197,'full NPC batch roster must be the 197 playable core countries');
const batch=await rules.evaluateAllCountries(1,{excludePlayer:false,queue:true,concurrency:8});
assert.equal(batch.selectedCountries,batch.totalCountries);
assert.equal(batch.totalCountries,roster.length,'the real engine must use its complete canonical country roster');
assert.equal(batch.status,'COMPLETE',JSON.stringify(batch.failedCountryIds));
assert.equal(batch.failed,0,'no country evaluation may fail silently');
assert.equal(batch.skipped,0,'every country in a fresh full-world tick must receive an evaluation');
assert.equal(batch.evaluated,batch.totalCountries,'every country must complete an AI/economy evaluation');
assert.equal(new Set(batch.evaluatedCountryIds).size,batch.totalCountries,
  'the full-world batch must evaluate each country exactly once');
assert.deepEqual([...batch.evaluatedCountryIds].sort(),[...roster].sort(),
  'evaluated country IDs must match the complete engine roster');
assert.equal(batch.dispatchMode,'SAME_TICK_COOPERATIVE_CONCURRENT');
const sim=globalThis.Omega.Simulation;
const step=await sim.advance(1);
assert.equal(step.steps,1);
assert.equal(globalThis.OmegaOpponentAutonomy.diagnostics().queueBridgeInstalled,true);
console.log('OMEGA REAL MULTI-COUNTRY OPPONENT TEST PASSED');