import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

async function createRuntime() {
  const requests=[];
  const context = {
    console,
    fetch: async input => {
      requests.push(String(input));
      const relative = String(input).replace(/^\.\//, '');
      if(relative.startsWith('api/omega/country-domain/'))
        return {ok:false,status:404,json:async()=>({})};
      const body = read(relative);
      return { ok: true, status:200, json: async () => JSON.parse(body) };
    }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(read('omega_country_runtime_data_v1.js'), context, { filename: 'omega_country_runtime_data_v1.js' });
  const api = context.OmegaCountryRuntimeData;
  assert.ok(api, 'runtime data bridge must register a public API');
  assert.equal(await api.ready, true, 'country profile registry must initialize');
  return { api, context, requests };
}

test('all canonical country identities have an ISO-2-derived flag', async () => {
  const { api } = await createRuntime();
  const profiles = JSON.parse(read('economy_global_profiles_v1.json')).countries;
  assert.equal(api.diagnostics().profileCount, 249);
  assert.ok(api.diagnostics().flagCount >= 249, 'every canonical profile should have a derived flag');
  for (const row of profiles) {
    assert.equal(api.resolveCountry(row.countryCode)?.countryCode, row.countryCode, 'resolves ' + row.name);
    assert.ok(api.flagFor(row.countryCode), 'flag exists for ' + row.name);
  }
  assert.equal(api.flagFor('USA'), '🇺🇸');
  assert.equal(api.flagFor('United States of America'), '🇺🇸');
  assert.equal(api.flagFor('United Kingdom'), '🇬🇧');
  assert.equal(api.flagFor('Côte d’Ivoire'), '🇨🇮');
  assert.equal(api.flagFor('South Korea'), '🇰🇷');
});

test('playable country selector exposes exactly 197 identities while geography lookup preserves every source identity', async () => {
  const { api } = await createRuntime();
  assert.equal(api.listProfiles().length, 197);
  assert.equal(api.listPlayableProfiles().length, 197);
  assert.ok(api.listGeographicProfiles().length >= 249, 'geography identities remain preserved for map polygons and legacy lookup');
  assert.equal(api.isPlayableCountry('BGD'), true);
  assert.equal(api.isPlayableCountry('BD'), true);
  assert.equal(api.isPlayableCountry('XKX'), false);
  assert.equal(api.resolvePlayableCountry('XKX'), null);
  assert.equal(api.resolveCountry('XKX')?.countryCode, 'XK',
    'Kosovo remains resolvable for geography and legacy source records');
  assert.equal(api.diagnostics().playableCountryCount, 197);
  assert.ok(api.diagnostics().geographicIdentityCount >= 249);
});

test('country aliases resolve to the same canonical profile and source records', async () => {
  const { api } = await createRuntime();
  assert.equal(api.resolveCountry('USA')?.countryCode, 'US');
  assert.equal(api.resolveCountry('United States of America')?.countryCode, 'US');
  assert.equal(api.resolveCountry('North Korea')?.countryCode, 'KP');
  assert.equal(api.resolveCountry('Macau')?.countryCode, 'MO');
  assert.equal(api.resolveCountry('Democratic Republic of the Congo')?.countryCode, 'CD');
  assert.equal(api.resolveCountry('Kosovo')?.countryCode, 'XK');
  assert.equal(api.flagFor('Kosovo'), '🇽🇰');
  assert.equal(api.getCapital('Kosovo'), null, 'city records are lazy before country selection');
  await api.loadCountryData('Kosovo', ['cities','economy','population']);
  assert.equal(api.getCapital('Kosovo'), 'Pristina');
  assert.ok(api.getRecord('economy', 'Kosovo')?.gdp != null);
  assert.ok(api.getRecord('population', 'Kosovo')?.population_2015 != null);
  const bangladesh = api.getProfile('Bangladesh');
  assert.equal(bangladesh?.countryCode, 'BD');
  assert.equal(api.getRecord('economy', 'Bangladesh')?.gdp, bangladesh.sourceValues.gdp);
  assert.equal(api.getRecord('population', 'BGD')?.population_2015, bangladesh.populationValues.population_2015);
  await api.loadCountryData('Bangladesh', ['cities','economy','population']);
  assert.equal(api.getCapital('Bangladesh'), 'Dhaka');
  assert.ok(api.diagnostics().retainedCountryRecords <= api.diagnostics().countryRecordCacheLimit);
  api.releaseCountryData('Bangladesh');
  assert.equal(api.getCapital('Bangladesh'), null);
});

test('live runtime records override baseline values without losing unrelated source fields', async () => {
  const { api, context } = await createRuntime();
  const baseline = api.getRecord('economy', 'Bangladesh');
  context.Game = { state: { economy: { BANGLADESH: { gdp: 123456, runtimeOnlyField: 'live' } } } };
  const live = api.getRecord('economy', 'BD');
  const liveOnly = api.getLiveRecord('economy', 'BD');
  assert.equal(live.gdp, 123456);
  assert.equal(live.runtimeOnlyField, 'live');
  assert.equal(live.currency_code, baseline.currency_code);
  assert.equal(liveOnly.gdp, 123456, "live-only accessor returns the player's current economic record");
  assert.equal(liveOnly.runtimeOnlyField, 'live');
  assert.equal(liveOnly.currency_code, undefined, 'live-only accessor does not merge or duplicate baseline data');
  assert.equal(api.getLiveRecord('population', 'BD'), null, 'missing live domains remain missing');
});

test('unavailable observations stay unavailable instead of receiving generic fake data', async () => {
  const { api } = await createRuntime();
  const aland = api.getProfile('AX');
  assert.equal(aland?.profileStatus, 'UNAVAILABLE');
  assert.equal(api.getRecord('economy', 'AX'), null);
  assert.equal(api.getRecord('population', 'Åland Islands'), null);
  assert.equal(api.getCapital('Åland Islands'), null);
});

test('country selection UI uses the shared bridge and removes hardcoded cross-country fallback stats', () => {
  const html = read('index.html');
  const bridge = html.indexOf('<script src="omega_country_runtime_data_v1.js"');
  const map = html.indexOf('<script src="map-engine-1.js"');
  assert.ok(bridge >= 0 && map > bridge, 'bridge must load before the country selection controller');

  const mapEngine = read('map-engine-1.js');
  assert.match(mapEngine, /OmegaCountryRuntimeData/);
  assert.doesNotMatch(mapEngine, /\{\s*gdp:\s*500000000,\s*debt:\s*100000000\s*\}/);
  assert.doesNotMatch(mapEngine, /\{\s*population_2015:\s*50000000\s*\}/);
  assert.doesNotMatch(mapEngine, /innerText\s*=\s*`92%`/);
  assert.doesNotMatch(mapEngine, /innerText\s*=\s*`\+45 Allied`/);
  assert.doesNotMatch(mapEngine, /innerText\s*=\s*`PWR 82\.4`/);

  const countryIOS = read('country-ios.js');
  assert.match(countryIOS, /OmegaCountryRuntimeData/);
  assert.doesNotMatch(countryIOS, /Western \/ Transatlantic/i);
});

test('offline app shell caches runtime code but defers optional data files', () => {
  const sw = read('omega-offline-map-sw.js');
  assert.match(sw, /\.\/omega_country_runtime_data_v1\.js/);
  assert.match(sw, /\.\/omega_country_data_gateway_v1\.js/);
  for (const file of ['cities.json','economy.json','population.json','society.json','country_general_data_registry_v1.json','country_sector_profiles_v1.json','country_factory_input_inventory_baseline_v1.json']) {
    assert.equal(sw.includes('./' + file), false, file + ' must be lazy');
  }
  for (const file of ['country_factory_starting_baseline_v1.json','country_private_factory_starting_baseline_v1.json','resource_industrial_catalog_v1.json','resource_country_resource_context_index.json']) {
    assert.ok(sw.includes('./' + file), file + ' is required for first-launch offline factory management');
  }
  assert.match(sw, /function isCoreOfflineData\(url\)/);
  const shellVersion=Number(sw.match(/CACHE_NAME = "omega-offline-atlas-shell-v(\d+)"/)?.[1]||0);
  assert.ok(shellVersion>=98,'offline factory baselines must ship with the current versioned shell cache');
  const bridge=read('omega_country_runtime_data_v1.js');
  assert.match(bridge,/loadCountryData/);assert.match(bridge,/releaseCountryData/);
});

test('opponent runtime script is registered once',()=>{
  const html=read('index.html');
  assert.equal(html.split('<script src="opponent_country_rules.js" defer></script>').length-1,1);
});
test('concurrent country requests share one parsed source file',async()=>{
  const {api,requests}=await createRuntime();
  assert.deepEqual(requests,['./economy_global_profiles_v1.json','./minister_country_roster_manifest_v1.json'],
    'the economy profile cache and canonical 197-country Banking roster are each loaded once');
  const results=await Promise.all([api.loadCountryData('Bangladesh',['cities']),api.loadCountryData('Kosovo',['cities'])]);
  assert.equal(results[0].status,'READY');assert.equal(results[1].status,'READY');
  assert.equal(requests.filter(path=>path==='./cities.json').length,1);
  assert.equal(api.diagnostics().retainedCountryRecords,2);
});
test('strategic profile chapter is safely wired into the existing Country IOS', () => {
  const html = read('index.html');
  const countryIOS = read('country-ios.js');
  const bridge = read('omega_country_runtime_data_v1.js');
  assert.match(countryIOS, /renderChapter13_StrategicProfile/);
  assert.match(countryIOS, /getStrategicProfile/);
  assert.match(countryIOS, /case 13:/);
  assert.match(bridge, /getStrategicProfile/);
  assert.match(html, /STRATEGIC PROFILE/);
});


test('country drawer reads live observations first and then the shared general-data registry', () => {
  const mapEngine = read('map-engine-1.js');
  assert.match(mapEngine, /getLiveRecord\('economy', countryName\)/);
  assert.match(mapEngine, /getLiveRecord\('population', countryName\)/);
  assert.match(mapEngine, /generalMetrics\.populationTotal/);
  assert.match(mapEngine, /generalMetrics\.gdpCurrentUsd/);
  assert.match(mapEngine, /Source: live game state/);
});

test('city detail view never fabricates population by hub role', () => {
  const mapEngine = read('map-engine-2.js');
  assert.match(mapEngine, /OmegaCountryRuntimeData/);
  assert.match(mapEngine, /getCities\(countryName/);
  assert.match(mapEngine, /NOT RECORDED/);
  assert.doesNotMatch(mapEngine, /12\.8 Million|6\.5 Million|2\.4 Million/);
});


test('country switch and ministry launcher resolve a selected country before defaults', () => {
  const entry = read('omega_ministry_entry_v3.js');
  const redesign = read('omega_ui_system_redesign_v1.js');
  const map = read('map-engine-2.js');
  assert.match(entry, /CountryIOS && global\.CountryIOS\.activeCountry/);
  assert.match(entry, /OmegaMinistryViewCountry/);
  assert.doesNotMatch(entry, /global\.currentActiveCountry \|\| ['"]BANGLADESH['"]/);
  assert.match(redesign, /CountryIOS && global\.CountryIOS\.activeCountry/);
  assert.doesNotMatch(redesign, /OmegaMinistryViewCountry \|\| ['"]BANGLADESH['"]/);
  assert.match(map, /window\.CountryIOS\.activeCountry/);
  assert.doesNotMatch(map, /CountryIOS\.open\(Game\.currentActiveCountry \|\| ["']BANGLADESH["']/);
});

test('modified runtime, ministry and map scripts are syntactically valid', () => {
  for (const name of [
    'omega_country_runtime_data_v1.js',
    'ministry_engine.js',
    'map-engine-1.js',
    'map-engine-2.js',
    'omega_ministry_entry_v3.js',
    'omega_ui_system_redesign_v1.js'
  ]) {
    assert.doesNotThrow(() => new vm.Script(read(name), { filename: name }), name + ' must parse');
  }
});


test('live country record lookups reuse a bucket key while observing replaced live records', async () => {
  const { api, context } = await createRuntime();
  let bucketScans = 0;
  const rows = { BANGLADESH: { gdp: 123456 } };
  const bucket = new Proxy(rows, {
    ownKeys(target) {
      bucketScans += 1;
      return Reflect.ownKeys(target);
    }
  });
  context.Game = { state: { economy: bucket } };

  assert.equal(api.getLiveRecord('economy', 'BD')?.gdp, 123456);
  const firstLookupScans = bucketScans;
  assert.equal(firstLookupScans, 1, 'the first country lookup should build one normalized bucket lookup');
  bucket.BANGLADESH = { gdp: 987654 };
  assert.equal(api.getLiveRecord('economy', 'BD')?.gdp, 987654,
    'the cache must resolve the current row instead of retaining a stale data object');
  assert.equal(bucketScans, firstLookupScans,
    'repeated reads must use the remembered country key without enumerating every country again');
});