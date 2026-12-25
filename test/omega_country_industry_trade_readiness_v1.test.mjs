import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../omega_country_industry_trade_readiness_v1.js';
const root=process.cwd(),read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
test('readiness profile shards cover the canonical 197 country IDs',()=>{
 const index=read('country_industry_trade_readiness_index_v1.json'),trade=read('country_trade_intelligence_index_v1.json');
 assert.equal(index.countryCount,197);assert.deepEqual(Object.keys(index.countries).sort(),Object.keys(trade.countries).sort());
 const shards=new Map();
 for(const row of Object.values(index.countries)){assert.match(row.profilePath,/^data\/country-industry-trade-readiness\/part-\d{2}\.json$/);assert.equal(row.profileKey,row.countryId);
  if(!shards.has(row.profilePath))shards.set(row.profilePath,read(row.profilePath));const profile=shards.get(row.profilePath).countries[row.profileKey];assert.equal(profile.countryId,row.countryId);}
});
test('all country profiles include 21 factory types and input/output records',()=>{
 const index=read('country_industry_trade_readiness_index_v1.json'),shards=new Map();
 for(const row of Object.values(index.countries)){if(!shards.has(row.profilePath))shards.set(row.profilePath,read(row.profilePath));const p=shards.get(row.profilePath).countries[row.countryId];
  assert.equal(p.factoryNetwork.factories.length,21,row.countryId);assert.ok(Array.isArray(p.inputRequirements));assert.ok(Array.isArray(p.factoryOutputCapacity));
  for(const output of p.factoryOutputCapacity)assert.ok((output.capacityBasis||[]).every(x=>['OBSERVED_PER_CYCLE_CAPACITY','CATALOG_DEFAULT_CAPACITY_PER_DAY'].includes(x)),row.countryId+':'+output.productId+' capacity basis');
  for(const input of p.inputRequirements)assert.ok(['ESTIMATED_IMPORT_GAP','DOMESTIC_CAPACITY_SURPLUS','CAPACITY_BALANCED','UPSTREAM_SUPPLY_NOT_QUANTIFIED','RAW_MATERIAL_UPSTREAM_SUPPLY_NOT_QUANTIFIED','PRODUCT_CROSSWALK_NOT_AVAILABLE'].includes(input.balanceStatus),row.countryId+':'+input.productId);}
});
test('Bangladesh textiles map to input shortages while unknown cotton supply remains unknown',()=>{
 const i=read('country_industry_trade_readiness_index_v1.json'),p=read(i.countries.BGD.profilePath).countries.BGD;
 const factory=id=>p.factoryNetwork.factories.find(x=>x.factoryType===id);
 assert.equal(factory('TEXTILE_GARMENT_MILL').totalUnits,62);
 assert.equal(factory('INDUSTRIAL_CHEMICALS_GAS_PLANT').totalUnits,0);
 assert.equal(factory('PETROCHEMICAL_POLYMER_PLANT').totalUnits,0);
 const c=p.inputRequirements.find(x=>x.productId==='industrial_chemicals'),r=p.inputRequirements.find(x=>x.productId==='polymer_resin'),cotton=p.inputRequirements.find(x=>x.productId==='cotton_fibre');
 assert.equal(c.balanceStatus,'ESTIMATED_IMPORT_GAP');assert.ok(c.estimatedImportGapPerDay>0);
 assert.equal(r.balanceStatus,'ESTIMATED_IMPORT_GAP');assert.ok(r.estimatedImportGapPerDay>0);
 assert.equal(cotton.balanceStatus,'UPSTREAM_SUPPLY_NOT_QUANTIFIED');assert.equal(cotton.estimatedImportGapPerDay,null);
 assert.ok(c.supplierCandidates.some(x=>x.countryId==='CHN'));assert.ok(r.supplierCandidates.some(x=>x.countryId==='SAU'));
});
test('industrial input customs map adds cotton, wool, grains and vegetable oil without additive composites',()=>{
 const m=read('country_trade_intelligence_mapping_v1.json');assert.equal(m.resourceProducts.length,41);assert.equal(m.factoryProfiles.length,21);assert.equal(m.industrialInputProducts.length,4);
 const rows=Object.fromEntries(m.industrialInputProducts.map(x=>[x.productId,x]));for(const id of ['cotton_fibre','wool_fibre','grain','vegetable_oil'])assert.ok(rows[id]);
 assert.equal(rows.grain.nonAdditive,true);assert.equal(rows.vegetable_oil.nonAdditive,true);
});
test('supplier and buyer references stay inside the 197-country roster',()=>{
 const index=read('country_industry_trade_readiness_index_v1.json'),roster=new Set(Object.keys(index.countries)),shards=new Map();
 for(const row of Object.values(index.countries)){if(!shards.has(row.profilePath))shards.set(row.profilePath,read(row.profilePath));const p=shards.get(row.profilePath).countries[row.countryId];
  for(const input of p.inputRequirements)for(const s of input.supplierCandidates||[]){assert.ok(roster.has(s.countryId));assert.notEqual(s.countryId,p.countryId);}
  for(const output of p.factoryOutputCapacity)for(const b of output.potentialBuyerCountries||[]){assert.ok(roster.has(b.countryId));assert.notEqual(b.countryId,p.countryId);}}
});
test('country readiness shards are excluded from generic Deep Core JSON indexing',()=>{
 const scanner=fs.readFileSync(path.join(root,'offline_query_engine.js'),'utf8');
 assert.equal((scanner.match(/'country-industry-trade-readiness'/g)||[]).length,2);
});
test('automatic proposals are restricted to the active player country',async()=>{
 globalThis.Game={state:{simulation:{session:{playerCountryId:'BGD'}}}};let created=0;globalThis.OmegaBilateralTradeAgreementV1={createProposal(){created++;return{accepted:true};}};
 const api=globalThis.OmegaCountryIndustryTradeReadinessV1;assert.equal(api.isPlayerCountry('BGD'),true);assert.equal(api.isPlayerCountry('CHN'),false);
 const result=await api.createAutomaticContracts('CHN',{maxOffers:8});assert.equal(result.status,'PLAYER_COUNTRY_ONLY');assert.equal(result.createdCount,0);assert.equal(created,0);
 delete globalThis.Game;delete globalThis.OmegaBilateralTradeAgreementV1;
});

test('Android asset sync packages the readiness shards and verifies them before APK build',()=>{
 const gradle=fs.readFileSync(path.join(root,'android/app/build.gradle'),'utf8');
 assert.match(gradle,/include ['"]data\/country-industry-trade-readiness\/\*\*['"]/);
 assert.match(gradle,/tasks\.register\(['"]verifyOmegaCountryIndustryTradeReadinessAssets['"]/);
 assert.match(gradle,/dependsOn\(tasks\.named\(['"]verifyOmegaCountryIndustryTradeReadinessAssets['"]\)\)/);
 const index=read('country_industry_trade_readiness_index_v1.json');
 const shardPaths=new Set(Object.values(index.countries).map(row=>row.profilePath));
 assert.equal(shardPaths.size,8,'the current 197-country dataset should remain split across eight shards');
 for(const shardPath of shardPaths){
  assert.match(shardPath,/^data\/country-industry-trade-readiness\/part-\d{2}\.json$/);
  assert.ok(fs.statSync(path.join(root,shardPath)).isFile(),shardPath);
 }
});
