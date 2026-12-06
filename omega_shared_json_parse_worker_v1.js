/* OMEGA shared JSON parser worker.
 * Fetch and parse large canonical datasets away from the UI thread. The main
 * loader retains authority for cache ownership, validation, and publication.
 */
'use strict';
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
    self.postMessage({id:id,ok:true,value:value});
  }catch(error){
    self.postMessage({id:id,ok:false,error:String(error&&error.message||error||'INVALID_JSON')});
  }
};
