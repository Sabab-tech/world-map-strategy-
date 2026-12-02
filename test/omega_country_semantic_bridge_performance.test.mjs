import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const readText = path => fs.readFileSync(new URL(path, root), 'utf8');

test('country identity lookup keeps all 197 countries and avoids repeated alias-wide matching', async () => {
  const countries = JSON.parse(readText('countries.json'));
  assert.equal(countries.length, 197, 'the canonical game roster must remain exactly 197 countries');

  const files = {
    'countries.json': countries,
    'cities.json': [],
    'resources.json': { authority: 'CANONICAL_RESOURCES_FIXTURE', records: [] },
    'resources_2.json': { authority: 'SECONDARY_RESOURCES_FIXTURE', records: [] },
    'resource_ontology.json': {},
    'relation_generation_engine.json': {},
    'economy.json': {},
    'population.json': {}
  };
  const fetchCounts = new Map();
  const sandbox = {
    console,
    Date,
    JSON,
    Object,
    Number,
    String,
    RegExp,
    Map,
    Set,
    Array,
    Math,
    Promise,
    URL,
    Intl,
    location: { href: 'https://omega.test/app/index.html' },
    fetch: async path => {
      const name = new URL(String(path), sandbox.location.href).pathname.split('/').pop();
      fetchCounts.set(name, (fetchCounts.get(name) || 0) + 1);
      if (!(name in files)) return { ok: false, status: 404, json: async () => null };
      return { ok: true, status: 200, json: async () => files[name] };
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readText('omega_country_semantic_bridge.js'), sandbox, {
    filename: 'omega_country_semantic_bridge.js'
  });

  const bridge = sandbox.OmegaCanonicalIdentityRegistry;
  assert.ok(bridge, 'canonical country bridge must install');
  assert.equal(await bridge.init(), true);
  const diagnostics = bridge.diagnostics();
  assert.equal(diagnostics.ready, true);
  assert.equal(diagnostics.countryCount, 197);
  assert.equal(diagnostics.canonicalRosterCount, 197);
  assert.equal(diagnostics.complete, true);

  const germany = countries.find(row => String(row.name).toLowerCase() === 'germany');
  assert.ok(germany, 'the fixture must contain Germany');
  const resolved = bridge.resolveCountry('What is the capital of Germany?');
  assert.equal(resolved?.id, String(germany.code).toUpperCase());

  for (const row of countries) {
    const expected = String(row.code).toUpperCase();
    assert.equal(bridge.resolveCountry(row.name)?.id, expected,
      'canonical country name must retain its identity: ' + row.name);
    assert.equal(bridge.resolveCountry(row.code)?.id, expected,
      'canonical country code must retain its identity: ' + row.code);
  }

  const resourcesFromBridge = bridge.getDataset('resources.json');
  const resourcesFromConsumer = await sandbox.OmegaSharedJsonAssetLoader.load('./resources.json');
  assert.strictEqual(resourcesFromConsumer, resourcesFromBridge,
    'the resource consumer must receive the same parsed canonical resource object');

  sandbox.addEventListener = () => {};
  vm.runInNewContext(readText('opponent_country_rules.js'), sandbox, {
    filename: 'opponent_country_rules.js'
  });
  await sandbox.Omega.OpponentCountryRules.instance.gw.load('resources', { copy: false });
  assert.equal(fetchCounts.get('resources.json'), 1,
    'the opponent country gateway must reuse the shared resource object without another fetch');
  assert.equal(fetchCounts.get('countries.json'), 1,
    'countries.json must be fetched once for the canonical 197-country registry');

  files['resources.json'] = { authority: 'UPDATED_CANONICAL_RESOURCES', records: [] };
  assert.equal(sandbox.OmegaSharedJsonAssetLoader.clear('resources.json'), true,
    'service-worker data updates must invalidate shared parsed objects');
  const refreshedResources = await sandbox.OmegaSharedJsonAssetLoader.load('resources.json');
  assert.equal(refreshedResources.authority, 'UPDATED_CANONICAL_RESOURCES');
  assert.equal(fetchCounts.get('resources.json'), 2,
    'an explicit data update must permit exactly one fresh resource fetch');

  const source = readText('omega_country_semantic_bridge.js');
  const opponentRules = readText('opponent_country_rules.js');
  assert.match(opponentRules, /OmegaSharedJsonAssetLoader/,
    'the opponent country dataset gateway must reuse parsed canonical resources too');
  assert.match(source, /countryAliasFirstTokenIndex/,
    'country matching must use a token-to-alias candidate index');
  assert.match(source, /rankMatches\(q,state\.countryAliases,null,state\.countryAliasFirstTokenIndex\)/);
});
