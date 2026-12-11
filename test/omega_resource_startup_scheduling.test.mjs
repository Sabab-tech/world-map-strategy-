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
  assert.match(source, /async function compileCooperatively\(\)/,
    'identity and reserve compilation must yield separately instead of sharing one long post-map task');
  assert.match(init, /const compiled=await compileCooperatively\(\)/);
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

test('automatic daily extraction uses core readiness and leaves supplemental enrichment off the turn path', () => {
  const startProduction = section('async function startCountryProduction', 'function extractAll()');
  assert.match(startProduction, /initialize\(\{coreOnly:options\.coreOnly===true\}\)/);
  const turnExtraction = section('function extractAll()', 'function onReady()');
  assert.match(turnExtraction, /const initialized=await initialize\(\)/,
    'manual extract-all retains its full readiness contract');
  const bindingBootstrap = section('function onSiteBindingReady()', 'function diagnostics()');
  assert.match(bindingBootstrap, /initialize\(\{coreOnly:true\}\)/);
  const economy = read('omega_resource_economy_runtime_v2.js');
  const dailyExtraction = economy.slice(economy.indexOf('async function runCheckpointedResourceExtraction'),
    economy.indexOf('function seedDailyWorkloadCheckpointBaselines'));
  assert.match(dailyExtraction, /endowment\.initialize\(\{coreOnly:true\}\)/);
  assert.match(dailyExtraction, /skipHydrationIfReady:true,coreOnly:true/);
});


test('supplemental resource failures are cooled down and unchanged data does not invalidate runtime indexes', () => {
  const loader = section('async function loadSupplementalResourceData()', 'let supplementalResourceSchedulePromise');
  assert.match(source, /SUPPLEMENTAL_DATA_RETRY_MS=60000/);
  assert.match(loader, /supplementalResourceDataFailure&&Date\.now\(\)<supplementalResourceDataRetryAt/);
  assert.match(loader, /previousLosslessReferenceMap=losslessReferenceMap/);
  assert.match(loader, /previousMasterResearchMap=masterResearchMap/);
  assert.match(loader, /previousResearchEvidenceMap=researchEvidenceMap/);
  assert.match(loader, /if\(supplementalIndexesChanged\)/);
  assert.match(loader, /supplementalResourceDataRetryAt=Date\.now\(\)\+SUPPLEMENTAL_DATA_RETRY_MS/);
});

test('site binding sync avoids resource-mutation bootstrap and repeated whole-catalog scans', () => {
  const init = section('function init(){', 'function registerCanonicalSiteSimulationRecord');
  assert.doesNotMatch(init, /addEventListener\?\.\('RESOURCE_STATE_UPDATED',onReady\)/,
    'ordinary resource mutations must not re-run static binding bootstrap');

  const sync = section('async function syncBoundSiteRegistry(rows=[])', 'function onSiteBindingReady()');
  assert.match(sync, /dataSiteIndex=catalogData\?new Map\(\):null/);
  assert.match(sync, /processedRows%64===0\)await yieldResourceInitializationToUi\(\)/,
    'large site-binding reconciliation must yield during canonical registry merges');
  assert.match(sync, /mergeBoundSiteIntoCanonical\(input,syncContext\)/);
  assert.doesNotMatch(sync, /findIndex\(/,
    'the canonical site array must not be linearly searched for every incoming site');

  const normalize = section('function normalizeBoundSiteForRuntime(input={})', 'function mergeBoundSiteIntoCanonical(input={},syncContext=null)');
  assert.match(normalize, /const source=input&&typeof input==='object'\?input:\{\}/,
    'normalization must read the source row directly and detach retained fields only once at the field boundary');
  assert.doesNotMatch(normalize, /const source=clone\(input/,
    'normalization must not deep-clone the full canonical site tree before field normalization');
  const merge = section('function mergeBoundSiteIntoCanonical(input={},syncContext=null)', 'async function syncBoundSiteRegistry');
  assert.match(merge, /if\(syncContext\)syncContext\.indexesChanged=true/);
  assert.match(merge, /syncContext\?\.dataSiteIndex instanceof Map/);

  const bootstrap = section('function onSiteBindingReady()', 'function diagnostics()');
  assert.match(bootstrap, /outputsBySite=new Map\(\),outputsByOccurrence=new Map\(\)/);
  assert.match(bootstrap, /outputsBySite\.get\(siteId\)/);
  assert.match(bootstrap, /outputsByOccurrence\.get\(occurrenceKey\)/);
  assert.doesNotMatch(bootstrap, /Object\.values\([^\n]*mineOutputs[^\n]*\)\s*\.filter/,
    'each site must use prebuilt output indexes rather than scanning all mine outputs');
});


test('factory requisition planning indexes shipments and prior requests once per production pass', () => {
  const industrial = readFileSync(new URL('../omega_resource_industrial_network_v1.js', import.meta.url), 'utf8');
  const plannerStart = industrial.indexOf('function planFactoryInputRequests(');
  const plannerEnd = industrial.indexOf('function reconcileWarehouseFactoryInputShipmentReceipt(', plannerStart);
  assert.ok(plannerStart >= 0 && plannerEnd > plannerStart);
  const planner = industrial.slice(plannerStart, plannerEnd);
  assert.match(planner, /inboundByFactoryResource=new Map\(\)/);
  assert.match(planner, /requestIndexById=new Map\(\)/);
  assert.doesNotMatch(planner, /network\.shipments\.filter\(/,
    'inbound shipments must be scanned once, not once per factory/input pair');
  assert.doesNotMatch(planner, /factoryInputRequests\.findIndex\(/,
    'existing requisitions must be resolved through the per-pass request index');
  assert.match(planner, /availabilityIndex=createFactoryInputAvailabilityIndex\(cid\)/);
  assert.match(planner, /factoryInputWarehouseAvailability\(cid,rid,plan\.recipe,asset,availabilityIndex\)/);
  const availability = industrial.slice(industrial.indexOf('function factoryInputWarehouseAvailability('), plannerStart);
  assert.match(availability, /batchesByResource\?\.get\(rid\)/);
  assert.match(availability, /availabilityCache\?\.has\(cacheKey\)/);
});

test('large legacy expansion downloads have bounded concurrency and preserve all six pack checks', () => {
  assert.match(source, /mapWithConcurrency\(LEGACY_GAMEPLAY_EXPANSION_FILES,2/);
  assert.match(source, /legacyGameplayExpansionLoadedParts===6/);
  assert.match(source, /legacyGameplayExpansionRows\.length===115/);
});

test('background initialization is deferred from the immediate boot path', () => {
  const init = section('function init(){', 'function registerCanonicalSiteSimulationRecord');
  assert.match(init, /if\(engine\(\)\?\.isReady\)void scheduleResourceInitialization\(\)/);
  const ready = section('function onReady(){', 'function publishBootstrapStatus');
  assert.match(ready, /scheduleResourceInitialization\(\)/);
  assert.match(ready, /scheduleResourceSupplementalData\(\)/);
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
