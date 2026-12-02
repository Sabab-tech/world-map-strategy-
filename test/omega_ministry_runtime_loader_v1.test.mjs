import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('../omega_ministry_runtime_loader_v1.js',import.meta.url),'utf8');
function harness(){
 const scripts=[],calls=[];
 const window={
  Promise,setTimeout,clearTimeout,
  CustomEvent:class{constructor(type,init){this.type=type;this.detail=init&&init.detail;}},
  dispatchEvent(event){calls.push('event:'+event.type);},
  document:{
   createElement(tag){assert.equal(tag,'script');return{setAttribute(name,value){this[name]=value;}};},
   head:{appendChild(script){
    scripts.push(script);script.parentNode=this;
    queueMicrotask(function(){
     const file=script.src;
     if(file.includes('omega_home_ministry_engine_v1.js'))window.OmegaHomeMinistryEngine={init(){calls.push('home:init');},getState(){return{};}};
     else if(file.includes('omega_home_ministry_world_police_runtime_v1.js'))window.OmegaHomePoliceBaselineRuntime={init(){calls.push('police-baseline:init');return Promise.resolve({ready:true});}};
     else if(file.includes('omega_home_ministry_police_capability_runtime_v1.js'))window.OmegaHomePoliceCapabilityRuntime={init(){calls.push('police-capability:init');return Promise.resolve({ready:true});}};
     else if(file.includes('omega_home_ministry_training_materials_runtime_v1.js'))window.OmegaHomePoliceTrainingMaterialsRuntime={init(){calls.push('police-training:init');return Promise.resolve({ready:true});}};
     else if(file.includes('omega_battlefield_command_runtime_v1.js'))window.OmegaBattlefieldCommand={init(){calls.push('battlefield:init');return Promise.resolve({ready:true});}};
     else if(file.includes('omega_resource_gameplay_binding_v1.js'))window.OmegaResourceGameplayBindingV1={init(){calls.push('resource-binding:init');return Promise.resolve({status:'READY'});}};
     script.onload();
    });
   },removeChild(){}}
  },Omega:{}
 };
 vm.runInNewContext(source,{window,globalThis:window,Promise,setTimeout,clearTimeout});
 return{api:window.OmegaMinistryRuntimeLoader,window,scripts,calls};
}
test('Home Affairs loads modules only on route entry and reuses them on re-entry',async()=>{
 const {api,scripts,calls}=harness();
 assert.equal(api.isLoadedForContext({route:'map'}),true);assert.equal(scripts.length,0);
 const [first,second]=await Promise.all([api.loadForContext({route:'home-affairs'}),api.loadForContext({route:'home-affairs'})]);
 assert.equal(first.status,'READY');assert.equal(second.status,'READY');
 assert.deepEqual(scripts.map(row=>row.src),[
  'omega_home_ministry_engine_v1.js','omega_home_ministry_world_police_runtime_v1.js',
  'omega_home_ministry_police_capability_runtime_v1.js','omega_home_ministry_training_materials_runtime_v1.js',
  'omega_home_ministry_ui_v1.js','omega_home_ministry_police_operations_ui_v1.js','omega_home_ministry_budget_ui_v2.js'
 ]);
 for(const key of ['home:init','police-baseline:init','police-capability:init','police-training:init'])
  assert.equal(calls.filter(x=>x===key).length,1,key);
 await api.loadForContext({route:'home-affairs'});assert.equal(scripts.length,7);
});
test('Battlefield and Resource activate only when their routes are entered',async()=>{
 const {api,scripts,calls}=harness();
 await api.loadForContext({route:'map'});assert.equal(scripts.length,0);
 await api.loadForContext({route:'ministry-detail',ministryId:'defense'});
 await api.loadForContext({route:'resources'});
 assert.equal(calls.filter(x=>x==='battlefield:init').length,1);
 assert.equal(calls.filter(x=>x==='resource-binding:init').length,1);
 assert.ok(calls.includes('event:OMEGA_RESOURCE_MINISTRY_ACTIVATED'));
 assert.equal(scripts.length,2);
});
test('route-owned bundles are absent from the HTML shell and precede their route renderer',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const app=readFileSync(new URL('../omega_ui_v2/app.js',import.meta.url),'utf8');
 for(const file of [
  'omega_home_ministry_engine_v1.js','omega_home_ministry_training_materials_runtime_v1.js',
  'omega_home_ministry_ui_v1.js','omega_home_ministry_world_police_runtime_v1.js',
  'omega_home_ministry_police_operations_ui_v1.js','omega_home_ministry_police_capability_runtime_v1.js',
  'omega_home_ministry_budget_ui_v2.js','omega_battlefield_command_runtime_v1.js',
  'omega_resource_gameplay_binding_v1.js'
 ])assert.equal(html.includes('src="'+file+'"'),false,file);
 assert.match(html,/omega_ministry_runtime_loader_v1\.js/);
 assert.ok(app.indexOf('runtimeLoader.loadForContext(state)')<app.indexOf('screenLoader.loadForContext(state)'));
});
