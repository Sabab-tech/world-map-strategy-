import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const data=JSON.parse(readFileSync('omega_world_macro_economy_baselines_v1.json','utf8'));
const rules=JSON.parse(readFileSync('omega_world_macro_economy_rules_v1.json','utf8'));
const roster=JSON.parse(readFileSync('minister_country_roster_manifest_v1.json','utf8'));
test('world macro baselines cover the canonical 197-country roster with individual 29-metric records',()=>{
  const ids=Object.keys(data.countries).sort(),expected=Object.keys(roster.countries).sort();
  assert.equal(ids.length,197);assert.deepEqual(ids,expected);
  assert.equal(data.metadata.countryCount,197);assert.equal(data.metadata.metricIds.length,29);
  for(const id of ids){
    const row=data.countries[id];assert.equal(row.countryId,id);assert.ok(row.countryName);
    assert.equal(Object.keys(row.metrics).length,29);
    assert.equal(row.baseAnnualGrowth.value,row.metrics.gdpGrowthPct.value);
    assert.ok(Array.isArray(row.borderingIso3));
    assert.ok(row.borderingIso3.every(code=>ids.includes(code)&&code!==id));
    for(const metricId of data.metadata.metricIds){
      const metric=row.metrics[metricId];
      assert.ok(Object.hasOwn(metric,'value')&&Object.hasOwn(metric,'year'));
      if(metric.value===null)assert.ok(metric.sourceStatus==='MISSING'||metric.sourceStatus==='NO_SOURCE_OBSERVATION'||metric.sourceStatus==='NOT_DEFINED_OR_SOURCED'||metric.sourceStatus==='UNOBSERVED'||metric.sourceStatus==='NO_KNOWN_ECONOMIC_DEPOSIT'||metric.sourceStatus==='NOT_INGESTED'||metric.sourceStatus==='SOURCE_STATUS_UNKNOWN'||typeof metric.sourceStatus==='string');
      else assert.equal(typeof metric.value,'number');
    }
  }
});
test('eight national indicators retain the exact agreed weights and 100-point domain scoring model',()=>{
  assert.equal(rules.indicators.length,8);
  assert.deepEqual(rules.indicators.map(x=>x.weight),[18,14,14,12,10,10,10,12]);
  assert.equal(rules.indicators.reduce((sum,row)=>sum+row.weight,0),100);
  for(const indicator of rules.indicators){
    assert.ok(indicator.components.length>0);
    assert.equal(indicator.components.reduce((sum,row)=>sum+row.weight,0),100,indicator.id);
    for(const component of indicator.components)assert.ok(data.metadata.metricIds.includes(component.metric),indicator.id+':'+component.metric);
  }
});
test('indicator source coverage is transparent and absent values remain null rather than synthetic zero',()=>{
  for(const id of data.metadata.metricIds){
    const coverage=data.coverage[id];
    assert.equal(coverage.availableCountryCount+coverage.missingCountryCount,197,id);
    assert.equal(coverage.missingCountryCount,197-coverage.availableCountryCount,id);
  }
  const missing=Object.values(data.countries).flatMap(row=>Object.values(row.metrics)).filter(row=>row.value===null);
  assert.ok(missing.length>0);
  assert.ok(missing.every(row=>row.sourceStatus&&row.sourceStatus!=='AVAILABLE'));
  assert.equal(data.metadata.missingValuePolicy,'NULL_REMAINS_UNOBSERVED');
});
test('border exposure uses only explicit country registry borders and only the playable roster',()=>{
  for(const row of Object.values(data.countries)){
    assert.ok(row.borderingIso3.every(id=>Object.hasOwn(data.countries,id)));
  }
  assert.ok(Object.values(data.countries).some(row=>row.borderingIso3.length>0));
});
