/* OMEGA shared JSON parser worker.
 * Large canonical datasets are fetched and parsed away from the UI thread.
 * Results are returned as small structured-clone messages so deserializing a
 * multi-megabyte country catalog cannot monopolize one browser frame.
 */
'use strict';
const MAX_RESULT_CHUNK_BYTES=48*1024;
function approximateSize(value){
  try{return JSON.stringify(value).length;}
  catch(_){return MAX_RESULT_CHUNK_BYTES+1;}
}
function defineOwn(target,key,value){
  Object.defineProperty(target,String(key),{value,enumerable:true,configurable:true,writable:true});
}
function postChunkedResult(id,value){
  const rootType=Array.isArray(value)?'array':'object';
  self.postMessage({id:id,ok:true,chunked:true,rootType:rootType});
  function walk(node,path){
    const keys=Object.keys(node||{});
    if(!keys.length){
      if(path.length)self.postMessage({id:id,ok:true,chunk:true,path:path,value:node});
      return;
    }
    for(const key of keys){
      const child=node[key],childPath=path.concat({key:key,
        containerType:Array.isArray(child)?'array':child&&typeof child==='object'?'object':null});
      if(child&&typeof child==='object'&&approximateSize(child)>MAX_RESULT_CHUNK_BYTES){
        walk(child,childPath);
      }else{
        // Emit one independently cloneable subtree per task. In particular,
        // split the large countryProfiles object into individual country rows.
        self.postMessage({id:id,ok:true,chunk:true,path:path.concat({key:key}),value:child});
      }
    }
  }
  walk(value,[]);
  self.postMessage({id:id,ok:true,done:true});
}
self.onmessage=async function(event){
  const message=event&&event.data||{};
  const id=message.id;
  try{
    let value;
    if(message.fetch===true&&message.url){
      const response=await fetch(String(message.url),{cache:'no-store'});
      if(!response||!response.ok)throw new Error('HTTP '+String(response&&response.status||'FETCH_FAILED'));
      value=await response.json();
    }else{
      value=JSON.parse(String(message.text||''));
    }
    if(value&&typeof value==='object')postChunkedResult(id,value);
    else self.postMessage({id:id,ok:true,value:value});
  }catch(error){
    self.postMessage({id:id,ok:false,error:String(error&&error.message||error||'INVALID_JSON')});
  }
};
