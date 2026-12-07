/* OMEGA SHARED JSON ASSET LOADER v1
 * Starts before map/runtime scripts so every consumer can share one in-flight
 * request and one parsed immutable copy for canonical browser datasets.
 */
(function(g){
'use strict';
const VERSION='1.1.0';
const JSON_WORKER_THRESHOLD=192*1024;
const SCRIPT_URL=g.document&&g.document.currentScript&&g.document.currentScript.src||null;
let jsonWorker=null,jsonWorkerDisabled=false,jsonRequestId=0;
const jsonWorkerRequests=new Map();
if(g.OmegaSharedJsonAssetLoader?.VERSION===VERSION)return;
const state=g.__OMEGA_SHARED_JSON_ASSET_STATE__||
  (g.__OMEGA_SHARED_JSON_ASSET_STATE__={inflight:new Map(),values:new Map(),epochs:new Map()});
state.inflight=state.inflight||new Map();
state.values=state.values||new Map();
state.epochs=state.epochs||new Map();
const CANONICAL_SESSION_ASSET=/\/(?:countries|cities|population|economy|omega_home_ministry_country_police_baseline_v1|omega_home_ministry_police_capability_recommendations_v1|resources|resources_2|resource_site_reserve_simulation_v1|military_command_catalog_v1)\.json$/i;
const WORKER_FETCH_ASSET=/\/(?:cities|resources|resources_2|omega_home_ministry_country_police_baseline_v1|omega_home_ministry_police_capability_recommendations_v1|military_command_catalog_v1)\.json$/i;
function resolveUrl(path){
  try{return new URL(String(path),g.location?.href||'https://omega.local/');}
  catch(_){return null;}
}
function sharedKey(path){
  const url=resolveUrl(path);
  if(!url)return String(path).replace(/^\.\//,'');
  if(CANONICAL_SESSION_ASSET.test(url.pathname)){
    // These checked-in datasets are immutable for one browser session. Ignore
    // cache-busting query strings so versioned and unversioned callers coalesce.
    url.search='';url.hash='';
  }
  return url.href;
}
function workerUrl(){
  try{return new URL('omega_shared_json_parse_worker_v1.js',SCRIPT_URL||g.location?.href||'https://omega.local/').href;}
  catch(_){return null;}
}
function getJsonWorker(){
  if(jsonWorker||jsonWorkerDisabled||typeof g.Worker!=='function')return jsonWorker;
  const url=workerUrl();
  if(!url){jsonWorkerDisabled=true;return null;}
  try{
    const worker=new g.Worker(url);
    worker.onmessage=event=>{
      const message=event&&event.data||{},request=jsonWorkerRequests.get(message.id);
      if(!request)return;
      if(message.ok===true&&message.chunked===true){
        request.chunked=true;
        request.value=message.rootType==='array'?[]:{};
        return;
      }
      if(message.ok===true&&message.chunk===true){
        const path=Array.isArray(message.path)?message.path:[];
        let target=request.value;
        for(let index=0;index<path.length-1;index++){
          const segment=path[index],key=String(segment.key);
          if(!Object.prototype.hasOwnProperty.call(target,key)){
            Object.defineProperty(target,key,{value:segment.containerType==='array'?[]:{},enumerable:true,configurable:true,writable:true});
          }
          target=target[key];
        }
        if(path.length){
          const leaf=path[path.length-1];
          Object.defineProperty(target,String(leaf.key),{value:message.value,enumerable:true,configurable:true,writable:true});
        }else request.value=message.value;
        return;
      }
      if(message.ok===true&&message.done===true){
        jsonWorkerRequests.delete(message.id);
        request.resolve(request.value);
        return;
      }
      if(message.ok===true){
        jsonWorkerRequests.delete(message.id);
        request.resolve(message.value);
      }else{
        jsonWorkerRequests.delete(message.id);
        request.reject(new Error('OMEGA_JSON_WORKER_PARSE_FAILED:'+(message.error||'INVALID_JSON')));
      }
    };
    worker.onerror=event=>{
      jsonWorkerDisabled=true;
      const error=new Error('OMEGA_JSON_WORKER_UNAVAILABLE:'+(event&&event.message||'WORKER_ERROR'));
      const active=jsonWorker;
      jsonWorker=null;
      try{active&&active.terminate&&active.terminate();}catch(_){}
      for(const request of jsonWorkerRequests.values())request.reject(error);
      jsonWorkerRequests.clear();
    };
    jsonWorker=worker;
    return jsonWorker;
  }catch(_){
    jsonWorkerDisabled=true;
    return null;
  }
}
function fetchJsonInWorker(url){
  const worker=getJsonWorker();
  if(!worker)return Promise.reject(new Error('OMEGA_JSON_WORKER_UNAVAILABLE'));
  const id=++jsonRequestId;
  return new Promise((resolve,reject)=>{
    jsonWorkerRequests.set(id,{resolve,reject});
    try{worker.postMessage({id,url,fetch:true});}
    catch(error){jsonWorkerRequests.delete(id);reject(error);}
  });
}
function parseJsonInWorker(text){
  const worker=getJsonWorker();
  if(!worker)return Promise.reject(new Error('OMEGA_JSON_WORKER_UNAVAILABLE'));
  const id=++jsonRequestId;
  return new Promise((resolve,reject)=>{
    jsonWorkerRequests.set(id,{resolve,reject});
    try{worker.postMessage({id,text});}
    catch(error){jsonWorkerRequests.delete(id);reject(error);}
  });
}
async function parseResponse(response){
  if(typeof g.Worker!=='function'||!response||typeof response.text!=='function')return response.json();
  const source=await response.text();
  if(source.length<JSON_WORKER_THRESHOLD)return JSON.parse(source);
  try{return await parseJsonInWorker(source);}
  catch(_){return JSON.parse(source);}
}
async function load(path){
  const key=sharedKey(path);
  if(state.values.has(key))return state.values.get(key);
  const active=state.inflight.get(key);
  if(active)return active;
  if(typeof g.fetch!=='function')throw new Error('OMEGA_SHARED_JSON_FETCH_UNAVAILABLE:'+path);
  const epoch=state.epochs.get(key)||0;
  const operation=(async()=>{
    const url=resolveUrl(path);
    if(url&&WORKER_FETCH_ASSET.test(url.pathname)&&typeof g.Worker==='function'){
      try{return await fetchJsonInWorker(url.href);}
      catch(_){/* Keep the existing main-thread fetch/parse recovery path. */}
    }
    const response=await g.fetch(path,{cache:'no-store'});
    if(!response||!response.ok)throw new Error(String(path)+': HTTP '+String(response?.status??'FETCH_FAILED'));
    return parseResponse(response);
  })();
  state.inflight.set(key,operation);
  try{
    const value=await operation;
    if(CANONICAL_SESSION_ASSET.test((resolveUrl(key)||{pathname:key}).pathname)&&
       epoch===(state.epochs.get(key)||0))state.values.set(key,value);
    return value;
  }finally{
    if(state.inflight.get(key)===operation)state.inflight.delete(key);
  }
}
function clear(path){
  const key=sharedKey(path);
  const hadValue=state.values.delete(key),hadRequest=state.inflight.has(key);
  state.epochs.set(key,(state.epochs.get(key)||0)+1);
  state.inflight.delete(key);
  return hadValue||hadRequest;
}
g.OmegaSharedJsonAssetLoader=Object.freeze({VERSION,load,clear});
})(typeof window!=='undefined'?window:globalThis);
