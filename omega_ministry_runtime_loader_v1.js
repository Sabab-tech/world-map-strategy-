/* OMEGA route-activated ministry runtime loader.
 * Ministry-owned data/scripts load only when the matching route opens.
 * Loaded bundles are retained and reused on subsequent navigation.
 */
(function(g){
'use strict';
var FILES=Object.freeze({
 homeAffairs:[
  'omega_home_ministry_engine_v1.js','omega_home_ministry_world_police_runtime_v1.js',
  'omega_home_ministry_police_capability_runtime_v1.js','omega_home_ministry_training_materials_runtime_v1.js',
  'omega_home_ministry_ui_v1.js','omega_home_ministry_police_operations_ui_v1.js','omega_home_ministry_budget_ui_v2.js'
 ],
 battlefield:['omega_battlefield_command_runtime_v1.js'],
 resource:['omega_resource_gameplay_binding_v1.js']
});
var loadedGroups=Object.create(null),inFlightGroups=Object.create(null);
var loadedFiles=Object.create(null),inFlightFiles=Object.create(null),failures=[];
function groupForContext(context){
 context=context||{};
 var route=String(context.route||'map').trim().toLowerCase();
 var ministry=String(context.ministryId||'').trim().toLowerCase();
 if(route==='home-affairs'||ministry==='interior_security')return'homeAffairs';
 if(route==='resources'||route==='mine-detail'||ministry==='energy_mining')return'resource';
 if(ministry==='defense'||ministry==='military')return'battlefield';
 return null;
}
function loadFile(file){
 if(loadedFiles[file])return Promise.resolve(file);
 if(inFlightFiles[file])return inFlightFiles[file];
 var doc=g.document;
 if(!doc||typeof doc.createElement!=='function'||!doc.head||typeof doc.head.appendChild!=='function')
  return Promise.reject(new Error('OMEGA_ROUTE_RUNTIME_DOCUMENT_UNAVAILABLE:'+file));
 var script=doc.createElement('script');script.src=file;script.async=false;
 if(script.setAttribute)script.setAttribute('data-omega-route-runtime',file);
 var timer=null;
 var pending=new Promise(function(resolve,reject){
  var settled=false;
  function finish(error){
   if(settled)return;settled=true;
   if(timer!==null&&typeof g.clearTimeout==='function')g.clearTimeout(timer);
   delete inFlightFiles[file];
   if(error){
    failures.push({file:file,reason:String(error.message||error)});
    try{if(script.parentNode)script.parentNode.removeChild(script);}catch(_){}
    reject(error);return;
   }
   loadedFiles[file]=true;resolve(file);
  }
  script.onload=function(){finish(null);};
  script.onerror=function(){finish(new Error('OMEGA_ROUTE_RUNTIME_LOAD_FAILED:'+file));};
  if(typeof g.setTimeout==='function')timer=g.setTimeout(function(){finish(new Error('OMEGA_ROUTE_RUNTIME_LOAD_TIMEOUT:'+file));},25000);
 });
 inFlightFiles[file]=pending;
 try{doc.head.appendChild(script);}
 catch(error){delete inFlightFiles[file];if(timer!==null&&typeof g.clearTimeout==='function')g.clearTimeout(timer);return Promise.reject(error);}
 return pending;
}
function loadFiles(files){
 return(files||[]).reduce(function(chain,file){return chain.then(function(){return loadFile(file);});},Promise.resolve());
}
function dispatch(type,detail){
 try{if(g.dispatchEvent&&g.CustomEvent)g.dispatchEvent(new g.CustomEvent(type,{detail:detail||{}}));}catch(_){}
}
function settleAll(rows){
 return Promise.all((rows||[]).map(function(row){
  return Promise.resolve(row).then(function(value){return{status:'FULFILLED',value:value};},
   function(error){return{status:'REJECTED',reason:String(error&&error.message||error)};});
 }));
}
function activate(group){
 if(group==='homeAffairs'){
  var home=g.OmegaHomeMinistryEngine||(g.Omega&&g.Omega.HomeMinistry);
  if(!home||typeof home.getState!=='function')throw new Error('HOME_MINISTRY_ENGINE_UNAVAILABLE');
  try{if(typeof home.init==='function')home.init();}catch(_){}
  var jobs=[],baseline=g.OmegaHomePoliceBaselineRuntime;
  var capability=g.OmegaHomePoliceCapabilityRuntime,training=g.OmegaHomePoliceTrainingMaterialsRuntime;
  if(baseline&&typeof baseline.init==='function')jobs.push(baseline.init());
  if(capability&&typeof capability.init==='function')jobs.push(capability.init());
  if(training&&typeof training.init==='function')jobs.push(training.init());
  return settleAll(jobs).then(function(results){
   dispatch('OMEGA_HOME_MINISTRY_ACTIVATED',{results:results});
   return{status:'READY',group:group,initialization:results};
  });
 }
 if(group==='battlefield'){
  var military=g.OmegaBattlefieldCommand;
  if(!military||typeof military.init!=='function')throw new Error('BATTLEFIELD_RUNTIME_UNAVAILABLE');
  return Promise.resolve(military.init()).then(function(value){return{status:'READY',group:group,initialization:value||null};});
 }
 if(group==='resource'){
  var binding=g.OmegaResourceGameplayBindingV1;
  if(!binding||typeof binding.init!=='function')throw new Error('RESOURCE_SITE_BINDING_RUNTIME_UNAVAILABLE');
  return Promise.resolve(binding.init()).then(function(value){
   if(value&&value.status==='FAILED')throw new Error(value.reason||'RESOURCE_SITE_BINDING_INIT_FAILED');
   dispatch('OMEGA_RESOURCE_MINISTRY_ACTIVATED',{source:'UI_ROUTE',binding:value||null});
   return{status:'READY',group:group,initialization:value||null};
  });
 }
 return{status:'READY',group:group||null,skipped:true};
}
function loadGroup(group){
 if(!group)return Promise.resolve({status:'READY',group:null,skipped:true});
 if(loadedGroups[group])return Promise.resolve({status:'READY',group:group,reused:true});
 if(inFlightGroups[group])return inFlightGroups[group];
 var files=FILES[group];if(!files)return Promise.reject(new Error('OMEGA_ROUTE_RUNTIME_GROUP_UNKNOWN:'+group));
 var task=loadFiles(files).then(function(){return activate(group);}).then(function(value){
  loadedGroups[group]=true;return value;
 }).catch(function(error){failures.push({group:group,reason:String(error&&error.message||error)});throw error;})
 .then(function(value){
  if(inFlightGroups[group]===task)delete inFlightGroups[group];return value;
 },function(error){
  if(inFlightGroups[group]===task)delete inFlightGroups[group];throw error;
 });
 inFlightGroups[group]=task;return task;
}
function loadForContext(context){return loadGroup(groupForContext(context));}
function isLoadedForContext(context){var group=groupForContext(context);return !group||loadedGroups[group]===true;}
function diagnostics(){return{loadedGroups:Object.keys(loadedGroups),inFlightGroups:Object.keys(inFlightGroups),
 loadedFiles:Object.keys(loadedFiles),inFlightFiles:Object.keys(inFlightFiles),failedAttempts:failures.slice(-40)};}
var api=Object.freeze({version:'1.0.0',groupForContext:groupForContext,loadForContext:loadForContext,
 isLoadedForContext:isLoadedForContext,diagnostics:diagnostics});
g.OmegaMinistryRuntimeLoader=api;g.Omega=g.Omega||{};g.Omega.MinistryRuntimeLoader=api;
})(typeof window!=='undefined'?window:globalThis);
