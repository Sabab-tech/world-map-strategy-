import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../omega_resource_endowment_runtime.js', import.meta.url), 'utf8');

function section(start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, 'missing source section: ' + start);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, 'missing section boundary: ' + end);
  return source.slice(from, to);
}

test('Resource Endowment boot initializes core datasets sequentially and yields between them', () => {
  const init = section('async function initialize(options={})', "// A country's resource extraction pass");
  const reserve = init.indexOf('await loadSimulationReserveData()');
  const yieldAfterReserve = init.indexOf('await yieldResourceInitializationToUi()', reserve);
  const catalog = init.indexOf('await loadCanonicalSiteCatalogData()', yieldAfterReserve);
  const yieldAfterCatalog = init.indexOf('await yieldResourceInitializationToUi()', catalog);
  assert.ok(reserve >= 0 && yieldAfterReserve > reserve && catalog > yieldAfterReserve && yieldAfterCatalog > catalog);
  assert.doesNotMatch(init, /Promise\.all\([^)]*load(?:ResearchEvidence|LosslessResourceReference|MasterResourceResearch)Data/);
  assert.match(init, /coreOnly=options\?\.coreOnly===true/);
});

test('research and lossless enrichment runs sequentially as a retryable supplemental stage', () => {
  const loader = section('async function loadSupplementalResourceData()', 'let supplementalResourceSchedulePromise');
  const lossless = loader.indexOf('await loadLosslessResourceReferenceData()');
  const yieldOne = loader.indexOf('await yieldResourceInitializationToUi()', lossless);
  const master = loader.indexOf('await loadMasterResourceResearchData()', yieldOne);
  const yieldTwo = loader.indexOf('await yieldResourceInitializationToUi()', master);
  const evidence = loader.indexOf('await loadResearchEvidenceData()', yieldTwo);
  assert.ok(lossless >= 0 && yieldOne > lossless && master > yieldOne && yieldTwo > master && evidence > yieldTwo);
  assert.match(loader, /supplementalResourceDataReport=report\.status==='READY'\?report:null/);
  assert.match(source, /catch\(e\)\{losslessReferenceMap=null/);
  assert.match(source, /catch\(e\)\{masterResearchMap=null/);
  assert.match(source, /catch\(e\)\{researchEvidenceMap=null/);
});

test('startup schedules one core initialization during idle time and supplemental work later', () => {
  const scheduler = section('function scheduleResourceInitialization()', 'let supplementalResourceDataPromise');
  assert.match(scheduler, /requestIdleCallback\(start,\{timeout:600\}\)/);
  assert.match(scheduler, /scheduleResourceTask\(start,650\)/);
  const supplemental = section('function scheduleResourceSupplementalData()', 'async function initialize(options={})');
  assert.match(supplemental, /requestIdleCallback\(start,\{timeout:5000\}\)/);
  assert.match(supplemental, /scheduleResourceTask\(start,2500\)/);
  assert.match(scheduler, /initialize\(\{coreOnly:true\}\)/);
});

test('site binding uses core data while production and turn extraction retain full readiness checks', () => {
  const startProduction = section('async function startCountryProduction', 'function extractAll()');
  assert.match(startProduction, /const initialized=await initialize\(\)/);
  const turnExtraction = section('function extractAll()', 'function onReady()');
  assert.match(turnExtraction, /const initialized=await initialize\(\)/);
  const bindingBootstrap = section('function onSiteBindingReady()', 'function diagnostics()');
  assert.match(bindingBootstrap, /initialize\(\{coreOnly:true\}\)/);
});

test('large legacy expansion downloads have bounded concurrency and preserve all six pack checks', () => {
  assert.match(source, /mapWithConcurrency\(LEGACY_GAMEPLAY_EXPANSION_FILES,2/);
  assert.match(source, /legacyGameplayExpansionLoadedParts===6/);
  assert.match(source, /legacyGameplayExpansionRows\.length===115/);
});

test('Resource Endowment data work starts only after Resource Ministry activation',()=>{
  const init=section('function init(){','function registerCanonicalSiteSimulationRecord');
  assert.match(init,/OMEGA_RESOURCE_MINISTRY_ACTIVATED/);
  assert.doesNotMatch(init,/addEventListener\?\.\('OMEGA_READY'/);
  assert.doesNotMatch(init,/if\(engine\(\)\?\.isReady\)void scheduleResourceInitialization\(\)/);
  const ready=section('function onReady(){','function publishBootstrapStatus');
  assert.match(ready,/if\(!resourceRuntimeActivated\)return/);
  assert.match(ready,/scheduleResourceInitialization\(\)/);
  assert.match(ready,/scheduleResourceSupplementalData\(\)/);
});


test('resource-site downloads share canonical JSON objects and begin during browser idle time', () => {
  const binding = read('omega_resource_gameplay_binding_v1.js');
  const identity = read('omega_country_semantic_bridge.js');
  const html = read('index.html');
  assert.match(identity, /OmegaSharedJsonAssetLoader/);
  assert.match(binding, /sharedCanonicalResourceUrl&&sharedJsonLoader&&typeof sharedJsonLoader\.load==='function'/,
    'only the canonical shared resources datasets may use parsed-object single-flight');
  assert.match(binding, /entry\.response\.json\(\)/,
    'other resource-site catalogs must retain sequential JSON parsing after fetch');
  assert.match(binding, /requestIdleCallback\(start,\{timeout:600\}\)/);
  assert.match(binding, /setTimeout\(start,0\)/);
  assert.ok(html.indexOf('omega_country_semantic_bridge.js') < html.indexOf('omega_resource_gameplay_binding_v1.js'),
    'the shared dataset loader must be installed before the resource-site consumer');
});
