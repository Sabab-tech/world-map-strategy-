import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root=new URL('..',import.meta.url);
const read=n=>JSON.parse(fs.readFileSync(new URL(n,root),'utf8'));
const source=fs.readFileSync(new URL('../omega_semantic_runtime_v32.js',import.meta.url),'utf8');
const countryBridge=fs.readFileSync(new URL('../omega_country_semantic_bridge.js',import.meta.url),'utf8');
const resourceBridge=fs.readFileSync(new URL('../omega_resource_semantic_bridge.js',import.meta.url),'utf8');
const files=new Map(['offline_language_vocabulary.json','offline_semantic_knowledge.json','countries.json','ministers.json','resource_ontology.json','resources.json','relation_generation_engine.json'].map(n=>['/'+n,read(n)]));
const listeners=new Map();
const resourceSourceFiles=new Set(['countries.json','resource_ontology.json','resources.json','relation_generation_engine.json']);
const resourceSourceObjects=new WeakSet();
for(const [path,root] of files){
  if(!resourceSourceFiles.has(path.slice(1)))continue;
  const stack=[root];
  while(stack.length){
    const value=stack.pop();
    if(!value||typeof value!=='object'||resourceSourceObjects.has(value))continue;
    resourceSourceObjects.add(value);
    if(Array.isArray(value))stack.push(...value);
    else stack.push(...Object.values(value));
  }
}
let sourceDatasetDeepCloneCount=0;
const jsonFacade={
  parse:JSON.parse,
  stringify(value,...args){
    if(resourceSourceObjects.has(value))sourceDatasetDeepCloneCount++;
    return JSON.stringify(value,...args);
  }
};
const sandbox={console,Date,JSON:jsonFacade,Object,Number,String,RegExp,Map,Set,Array,Math,Promise,URL,Intl,setTimeout,clearTimeout,setInterval:()=>1,clearInterval:()=>{},localStorage:{d:new Map(),getItem(k){return this.d.get(k)||null},setItem(k,v){this.d.set(k,String(v))}},fetch:async p=>{const key=new URL(String(p),'https://omega.local/').pathname;return{ok:true,json:async()=>files.get(key)}},dispatchEvent(e){for(const f of listeners.get(e.type)||[])f(e);return true},addEventListener(t,f){const s=listeners.get(t)||new Set();s.add(f);listeners.set(t,s)},CustomEvent:class{constructor(type,o={}){this.type=type;this.detail=o.detail}},Game:{state:{countryId:'BD',playerCountryId:'BD'}}};
sandbox.globalThis=sandbox;
vm.runInNewContext(source,sandbox,{filename:'omega_semantic_runtime_v32.js'});
vm.runInNewContext(countryBridge,sandbox,{filename:'omega_country_semantic_bridge.js'});
await new Promise(r=>setTimeout(r,20));
await sandbox.OmegaCountrySemanticBridge.init();
sourceDatasetDeepCloneCount=0;
const canonicalRegistry=sandbox.OmegaCanonicalIdentityRegistry;const originalExportData=canonicalRegistry.exportData;let fullRosterExports=0;canonicalRegistry.exportData=function(...args){fullRosterExports++;return originalExportData.apply(this,args);};
vm.runInNewContext(resourceBridge,sandbox,{filename:'omega_resource_semantic_bridge.js'});
const resourceInitStarted=Date.now();while(!sandbox.OmegaResourceSemanticBridge?.diagnostics?.().ready&&Date.now()-resourceInitStarted<15000)await new Promise(r=>setTimeout(r,10));
sandbox.OmegaResourceSemanticBridge.install();
assert.equal(sandbox.OmegaResourceSemanticBridge.VERSION,'4.1.4-PRODUCTION','the optimized resource semantic bridge version must be active');
assert.equal(fullRosterExports,0,'resource bridge initialization and country lookups must not export and clone the entire country/city registry');
assert.equal(sourceDatasetDeepCloneCount,0,'resource bridge initialization must retain source dataset records by reference instead of JSON-deep-cloning each country profile/resource record or whole source dataset');
const api=sandbox.OmegaSemanticRuntimeV32;assert.ok(api);assert.equal(api.diagnostics().ready,true);assert.ok(api.diagnostics().resources>=Object.keys(read('resource_ontology.json').COMMODITY_ONTOLOGIES||{}).length);
const countryDiag=sandbox.OmegaCountrySemanticBridge.diagnostics();assert.equal(countryDiag.ready,true);assert.ok(Number(countryDiag.countryCount??countryDiag.countries)>=195,`canonical country bridge has only ${countryDiag.countryCount??countryDiag.countries}`);
assert.equal(sandbox.OmegaAIIntegrity.parse('oil').entities.resource.id,'CRUDE_OIL','canonical crude-oil aliases from semantic knowledge must resolve');
const resourceDiag=sandbox.OmegaResourceSemanticBridge.diagnostics();assert.equal(resourceDiag.ready,true);assert.ok(resourceDiag.resources>=5);assert.ok(resourceDiag.countries>=195,`resource bridge must incrementally retain the complete canonical country roster; found ${resourceDiag.countries}`);assert.ok(sandbox.OmegaResourceSemanticBridge.resolveCountry('Bangladesh')?.raw?.mapData,'canonical country map data must remain attached after profile/resource imports');
let p=sandbox.OmegaAIIntegrity.parse('How old are you?',{ministerId:'Finance_1',countryId:'BD',ministryId:'Finance'});assert.equal(p.question.type,'how_old');assert.equal(p.operation,'ATTRIBUTE');assert.equal(p.attribute.name,'age');assert.equal(p.entities.minister.id,'Finance_1');
p=sandbox.OmegaAIIntegrity.parse('How many mines are in Germany?');assert.equal(p.question.type,'how_many');assert.equal(p.operation,'COUNT');assert.equal(p.entities.country.id,'DEU');
p=sandbox.OmegaAIIntegrity.parse('Where are the oil mines in Germany?');assert.equal(p.question.type,'where');assert.equal(p.operation,'LOCATE');assert.equal(p.entities.country.id,'DEU');assert.equal(p.entities.resource.id,'CRUDE_OIL');
p=sandbox.OmegaAIIntegrity.parse('বাংলাদেশে কয়টি লোহার খনি আছে?');assert.equal(p.question.type,'how_many');assert.equal(p.entities.country.id,'BGD');assert.equal(p.entities.resource.id,'IRON_ORE');
p=sandbox.OmegaAIIntegrity.parse('How many mines are in Atlantis?');assert.equal(p.entities.country.id,null);assert.equal(p.executable,false);
console.log('OMEGA semantic runtime V3.2 + country/resource bridges regression tests: PASS');
