import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const exposure=JSON.parse(readFileSync('omega_world_macro_commodity_resource_exposure_v1.json','utf8'));
const roster=JSON.parse(readFileSync('minister_country_roster_manifest_v1.json','utf8'));
const groups=['CRUDE_OIL','NATURAL_GAS','FOOD_COMMODITIES','INDUSTRIAL_METALS','FERTILIZERS','CRITICAL_INPUTS'];
test('commodity resource exposure covers every playable country with one shared six-group schema',()=>{
  const ids=Object.keys(exposure.countries).sort(),expected=Object.keys(roster.countries).sort();
  assert.equal(ids.length,197);assert.deepEqual(ids,expected);assert.equal(exposure.metadata.countryCount,197);
  for(const id of ids){
    const row=exposure.countries[id];assert.equal(row.countryId,id);
    assert.deepEqual(Object.keys(row.groups).sort(),groups.slice().sort());
    for(const group of groups){
      const item=row.groups[group];assert.ok(Object.hasOwn(item,'producerPotentialScore'));
      assert.ok(item.sourceStatus);assert.equal(item.sourceId,'resource_country_resource_context_index.json');
      if(item.producerPotentialScore===null)assert.equal(item.sourceStatus,'UNOBSERVED');
      else {assert.ok(item.producerPotentialScore>=0&&item.producerPotentialScore<=100);assert.ok(item.evidenceCount>0);}
    }
  }
});
test('Saudi crude-oil endowment is a supply-potential signal, not fabricated export or import data',()=>{
  const oil=exposure.countries.SAU.groups.CRUDE_OIL;
  assert.equal(oil.producerPotentialScore,45);
  assert.equal(oil.sourceStatus,'OBSERVED_RESOURCE_ENDOWMENT');
  assert.deepEqual(oil.evidenceTokens,['crude_oil_reserves']);
  assert.equal(oil.interpretation,'QUALITATIVE_SUPPLY_POTENTIAL_NOT_CONFIRMED_EXPORTS');
  assert.equal(Object.hasOwn(oil,'exportUsd'),false);
  assert.equal(Object.hasOwn(oil,'importDependencyScore'),false);
});
test('per-group observed and unobserved counts reconcile exactly to the 197-country roster',()=>{
  for(const group of groups){
    const observed=Object.values(exposure.countries).filter(row=>row.groups[group].producerPotentialScore!==null).length;
    const unobserved=197-observed;
    assert.equal(exposure.coverage[group].observedCountries,observed);
    assert.equal(exposure.coverage[group].unobservedCountries,unobserved);
    assert.equal(observed+unobserved,197);
  }
  assert.equal(exposure.metadata.source,'resource_country_resource_context_index.json');
  assert.match(exposure.metadata.interpretation,/does not assert current exports, import dependence, or trade volume/);
});
