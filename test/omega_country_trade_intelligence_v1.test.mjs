import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../omega_country_trade_intelligence_v1.js';
const root = process.cwd();
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));

test('canonical trade scope contains exactly 197 playable country IDs', () => {
  const index = read('country_trade_intelligence_index_v1.json');
  const manifest = read('minister_country_roster_manifest_v1.json');
  assert.equal(Object.keys(index.countries).length, 197);
  assert.equal(Object.keys(manifest.countries).length, 197);
  assert.deepEqual(Object.keys(index.countries).sort(), Object.keys(manifest.countries).sort());
});
test('crosswalk includes 41 non-scenario raw resources and 21 factory profiles', () => {
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  assert.equal(mapping.resourceProducts.length, 41);
  assert.equal(mapping.factoryProfiles.length, 21);
  assert.equal(mapping.foodStaples.length, 10);
  assert.equal(mapping.resourceProducts.some(row => row.productId === 'aragonite'), false);
  assert.equal(mapping.factoryProfiles.some(row => row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT'), true);
});
test('every HS code is four or six digits', () => {
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const groups = [...mapping.resourceProducts, ...mapping.factoryProfiles, ...mapping.foodStaples];
  for (const group of groups) {
    assert.ok(Array.isArray(group.hsCodes));
    for (const code of group.hsCodes) assert.match(String(code), /^\d{4}(\d{2})?$/);
  }
});
test('major regional trade-bloc membership is reference-period scoped and within the 197-country roster', () => {
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const index = read('country_trade_intelligence_index_v1.json');
  const ids = new Set(Object.keys(index.countries));
  assert.equal(mapping.regionalBlocs.length, 10);
  const counts = Object.fromEntries(mapping.regionalBlocs.map(row => [row.id, row.memberCountryIds.length]));
  assert.equal(counts.EU, 27);
  assert.equal(counts.ASEAN, 10);
  assert.equal(counts.GCC, 6);
  assert.equal(counts.USMCA, 3);
  assert.equal(counts.RCEP, 15);
  assert.equal(counts.EFTA, 4);
  assert.equal(counts.MERCOSUR, 4);
  assert.equal(counts.SAARC, 8);
  assert.equal(counts.AU, 55);
  assert.equal(counts.AfCFTA, 54);
  assert.equal(mapping.regionalBlocs.find(row => row.id === 'ASEAN').memberCountryIds.includes('TLS'), false);
  for (const bloc of mapping.regionalBlocs) {
    for (const member of bloc.memberCountryIds) assert.equal(ids.has(member), true, bloc.id + ' includes non-roster member ' + member);
  }
});

test('country index separates missing source coverage from real imported records', () => {
  const index = read('country_trade_intelligence_index_v1.json');
  for (const row of Object.values(index.countries)) {
    assert.ok(['NOT_INGESTED','IN_PROGRESS','LOADED','NO_RETURNED_ROWS'].includes(row.status));
    assert.equal(Object.hasOwn(row, 'importsUsd'), false);
    assert.equal(Object.hasOwn(row, 'exportsUsd'), false);
    if (row.status === 'NOT_INGESTED') {
      assert.equal(row.recordCount, 0);
      assert.deepEqual(row.observedYears, []);
    }
    if (row.status === 'LOADED') assert.ok(row.recordCount > 0);
  }
});
test('resource and factory mapping overlaps are explicitly non-additive', () => {
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const universal = mapping.factoryProfiles.find(row => row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT');
  assert.equal(universal.notAdditiveWithRawResources, true);
  const titanium = mapping.resourceProducts.filter(row => row.sharedCodeGroup === 'SHARED_TITANIUM_ORES');
  assert.deepEqual(titanium.map(row => row.productId).sort(), ['ilmenite', 'rutile']);
});


test('a missing import or export side is not treated as zero when computing total partner trade', () => {
  const api = globalThis.OmegaCountryTradeIntelligenceV1;
  const index = read('country_trade_intelligence_index_v1.json');
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const profile = api.aggregateCountryRecord({
    countryId:'AFG',
    countryName:'Afghanistan',
    referencePeriod:{years:[2021,2022,2023]},
    source:{provider:'UN Comtrade'},
    coverage:{},
    observations:[{
      year:2023,
      partnerCountryId:'CHN',
      hsCode:'2701',
      flow:'IMPORT',
      tradeValueUsd:25,
      mappings:[{scope:'RESOURCE',productId:'coal',label:'Coal'}]
    }]
  },index,mapping);
  const china = profile.partners.find(row => row.partnerCountryId === 'CHN');
  assert.equal(china.averageImportsUsd,25);
  assert.equal(china.averageExportsUsd,null);
  assert.equal(china.averageTotalTradeUsd,null);
  assert.equal(china.averageTradeBalanceUsd,null);
});

test('country trade aggregation computes partner and product averages without zero-filling missing years', () => {
  const api = globalThis.OmegaCountryTradeIntelligenceV1;
  assert.ok(api && typeof api.aggregateCountryRecord === 'function');
  const index = read('country_trade_intelligence_index_v1.json');
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const coalMapping = [{ scope:'RESOURCE', productId:'coal', label:'Coal', mappingPrecision:'HS4' }];
  const observation = (year, partnerCountryId, flow, value, mapped = coalMapping) => ({
    year, partnerCountryId, hsCode:'2701', flow, tradeValueUsd:value, mappings:mapped
  });
  const record = {
    countryId:'BGD', countryName:'Bangladesh',
    referencePeriod:{years:[2021,2022,2023]},
    source:{provider:'UN Comtrade'},
    coverage:{observationCount:8},
    observations:[
      observation(2021,'WORLD','IMPORT',100),
      observation(2021,'WORLD','EXPORT',80),
      observation(2023,'WORLD','IMPORT',300),
      observation(2023,'WORLD','EXPORT',260),
      observation(2021,'CHN','IMPORT',40),
      observation(2021,'CHN','EXPORT',20),
      observation(2023,'CHN','IMPORT',100),
      observation(2023,'CHN','EXPORT',90),
      observation(2021,'IND','IMPORT',10),
      observation(2021,'IND','EXPORT',5),
      observation(2023,'IND','IMPORT',30),
      observation(2023,'IND','EXPORT',15),
      observation(2021,'PAK','IMPORT',20),
      observation(2021,'PAK','EXPORT',10),
      observation(2023,'PAK','IMPORT',40),
      observation(2023,'PAK','EXPORT',20)
    ]
  };
  const profile = api.aggregateCountryRecord(record,index,mapping);
  assert.equal(profile.summary.averageImportsUsd,200);
  assert.equal(profile.summary.averageExportsUsd,170);
  assert.equal(profile.summary.averageTradeBalanceUsd,-30);
  assert.deepEqual(profile.summary.observedYears,[2021,2023]);
  assert.equal(profile.summary.totalScope,'WORLD_REPORTED');
  const china = profile.partners.find(row => row.partnerCountryId === 'CHN');
  assert.equal(china.averageImportsUsd,70);
  assert.equal(china.averageExportsUsd,55);
  const coal = profile.products.find(row => row.scope === 'RESOURCE' && row.productId === 'coal');
  assert.equal(coal.averageImportsUsd,200);
  assert.equal(coal.averageExportsUsd,170);
  assert.equal(coal.partners.find(row => row.partnerCountryId === 'CHN').averageImportsUsd,70);
  const saarc = profile.regionalBlocs.find(row => row.blocId === 'SAARC');
  assert.equal(saarc.memberCountryCount,7);
  assert.equal(saarc.observedPartnerCountryCount,2);
  assert.equal(saarc.coverageStatus,'PARTIAL');
  assert.equal(saarc.averageImportsUsd,50);
  assert.equal(saarc.averageExportsUsd,25);
  const coalSaarc = coal.regionalBlocs.find(row => row.blocId === 'SAARC');
  assert.equal(coalSaarc.averageImportsUsd,50);
});

test('all-commodity bilateral totals rank partners without double-counting detailed commodity mappings', () => {
  const api = globalThis.OmegaCountryTradeIntelligenceV1;
  const index = read('country_trade_intelligence_index_v1.json');
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const record = {
    countryId:'BGD',
    countryName:'Bangladesh',
    referencePeriod:{years:[2023]},
    source:{provider:'UN Comtrade'},
    coverage:{publicBilateralTotalsStatus:'COMPLETE'},
    observations:[
      {year:2023,partnerCountryId:'WORLD',hsCode:'TOTAL',flow:'IMPORT',tradeValueUsd:100,netWeightKg:30000,mappings:[]},
      {year:2023,partnerCountryId:'WORLD',hsCode:'TOTAL',flow:'EXPORT',tradeValueUsd:60,netWeightKg:20000,mappings:[]},
      {year:2023,partnerCountryId:'CHN',hsCode:'TOTAL',flow:'IMPORT',tradeValueUsd:70,netWeightKg:12000,mappings:[]},
      {year:2023,partnerCountryId:'CHN',hsCode:'TOTAL',flow:'EXPORT',tradeValueUsd:30,netWeightKg:8000,mappings:[]},
      {year:2023,partnerCountryId:'CHN',hsCode:'2701',flow:'IMPORT',tradeValueUsd:20,netWeightKg:1000,
        mappings:[{scope:'RESOURCE',productId:'coal',label:'Coal'}]},
      {year:2023,partnerCountryId:'CHN',hsCode:'2701',flow:'EXPORT',tradeValueUsd:10,netWeightKg:500,
        mappings:[{scope:'RESOURCE',productId:'coal',label:'Coal'}]}
    ]
  };
  const profile = api.aggregateCountryRecord(record,index,mapping);
  assert.equal(profile.summary.averageImportsUsd,100);
  assert.equal(profile.summary.averageExportsUsd,60);
  assert.equal(profile.summary.averageTradeBalanceUsd,-40);
  assert.equal(profile.summary.averageImportsNetWeightKg,30000);
  assert.equal(profile.summary.averageExportsNetWeightKg,20000);
  const china = profile.partners.find(row => row.partnerCountryId === 'CHN');
  assert.equal(china.averageImportsUsd,70);
  assert.equal(china.averageExportsUsd,30);
  assert.equal(china.averageTotalTradeUsd,100);
  assert.equal(china.averageImportsNetWeightKg,12000);
  assert.equal(china.averageExportsNetWeightKg,8000);
  const coal = profile.products.find(row => row.scope === 'RESOURCE' && row.productId === 'coal');
  assert.equal(coal.averageImportsUsd,20);
  assert.equal(coal.averageExportsUsd,10);
  assert.equal(coal.averageImportsNetWeightKg,1000);
  assert.equal(coal.averageExportsNetWeightKg,500);
});
