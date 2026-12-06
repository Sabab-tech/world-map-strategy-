/* OMEGA shared JSON parser worker.
 * Large, immutable browser datasets are parsed off the UI thread. The main
 * loader keeps ownership of validation, caching, and state publication.
 */
'use strict';
self.onmessage=function(event){
  const message=event&&event.data||{};
  const id=message.id;
  try{
    const value=JSON.parse(String(message.text||''));
    self.postMessage({id:id,ok:true,value:value});
  }catch(error){
    self.postMessage({id:id,ok:false,error:String(error&&error.message||error||'INVALID_JSON')});
  }
};
