import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
test('country index contains no invented zero-valued trade totals', () => {
  const index = read('country_trade_intelligence_index_v1.json');
  for (const row of Object.values(index.countries)) {
    assert.equal(row.status, 'NOT_INGESTED');
    assert.equal(row.recordCount, 0);
    assert.deepEqual(row.observedYears, []);
    assert.equal(Object.hasOwn(row, 'importsUsd'), false);
    assert.equal(Object.hasOwn(row, 'exportsUsd'), false);
  }
});
test('resource and factory mapping overlaps are explicitly non-additive', () => {
  const mapping = read('country_trade_intelligence_mapping_v1.json');
  const universal = mapping.factoryProfiles.find(row => row.factoryType === 'UNIVERSAL_MATERIALS_ELEMENTS_PROCESSING_PLANT');
  assert.equal(universal.notAdditiveWithRawResources, true);
  const titanium = mapping.resourceProducts.filter(row => row.sharedCodeGroup === 'SHARED_TITANIUM_ORES');
  assert.deepEqual(titanium.map(row => row.productId).sort(), ['ilmenite', 'rutile']);
});
