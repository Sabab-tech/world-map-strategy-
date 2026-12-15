import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import '../omega_universal_entity_identity_engine.js';
await import('../omega_country_semantic_bridge.js');
const bridge=globalThis.OmegaCanonicalIdentityRegistry||globalThis.OmegaCountrySemanticBridge;
await bridge.init();
await import('../opponent_country_rules.js');
const opponent = globalThis.Omega?.OpponentCountryRules || globalThis.OmegaOpponentCountryRules;
assert.ok(opponent?.instance, 'Opponent country runtime must load');

const countries = JSON.parse(await fs.readFile(new URL('../countries.json', import.meta.url), 'utf8'));
assert.ok(Array.isArray(countries));
assert.equal(countries.length, 249);
const unique = new Set(countries.map(x => x.code));
assert.equal(unique.size, 249);
const coreCountryContext=JSON.parse(await fs.readFile(new URL('../resource_country_resource_context_index.json',import.meta.url),'utf8'));
assert.equal(coreCountryContext.countryCount,197);

const runtime = opponent.instance;
if(runtime.initPromise)await runtime.initPromise;
opponent.setDataset('coreCountries',coreCountryContext);
opponent.setDataset('countries',countries);
const playableRoster=await opponent.listCountryIds();
assert.equal(playableRoster.length,197,'runtime batch roster must exclude territory-only geography identities');

const calls = [];
let active = 0;
let maxActive = 0;
runtime.evaluate = async (countryId, turn) => {
  active++;
  maxActive = Math.max(maxActive, active);
  await new Promise(resolve => setTimeout(resolve, 1));
  calls.push({countryId, turn});
  active--;
  return {status:'COMPLETE', countryId, turn, decisions:[]};
};

const result = await runtime.evaluateAllCountries(2015, {
  excludePlayer:false,
  queue:false,
  concurrency:8,
  forceFull:true
});

assert.equal(result.status, 'COMPLETE');
assert.equal(result.totalCountries, 197);
assert.equal(result.selectedCountries, 197);
assert.equal(result.evaluated, 197);
assert.equal(result.failed, 0);
assert.equal(result.starvationFree, true);
assert.equal(result.concurrency, 8);
assert.equal(calls.length, 197);
assert.equal(new Set(calls.map(x => x.countryId)).size, 197);
assert.deepEqual([...calls.map(x=>x.countryId)].sort(),[...playableRoster].sort());
assert.ok(maxActive > 1);
assert.ok(maxActive <= 8);

console.log('OMEGA REAL COUNTRY BATCH TEST: PASS');
console.log('Geographic identities:', countries.length);
console.log('Playable core countries:', playableRoster.length);
console.log('Unique evaluated countries:', new Set(calls.map(x => x.countryId)).size);
console.log('Maximum concurrent country tasks:', maxActive);
console.log('Starvation-free same-tick batch:', result.starvationFree);
