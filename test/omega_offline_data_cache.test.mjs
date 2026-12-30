import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../omega-offline-map-sw.js',import.meta.url),'utf8');
const shellCacheName=(source.match(/const CACHE_NAME = "([^"]+)";/)||[])[1];
assert.ok(shellCacheName,'the service worker must declare its current app-shell cache namespace');

function createCacheHarness(){
  const listeners=new Map(),cacheStores=new Map(),networkRequests=[];
  let offline=false,deleted=false,serverError=false,stalled=false,payload={revision:1};
  let missingShellAsset=null,skipWaitingCalled=false;
  let clockNow=Date.now();
  class TestDate extends Date{static now(){return clockNow;}}
  const appUrl='https://omega.test/game/omega-offline-map-sw.js';
  const origin='https://omega.test';
  class MemoryCache{
    constructor(){this.entries=new Map();}
    key(request){return new URL(typeof request==='string'?request:request.url,appUrl).href;}
    async put(request,response){this.entries.set(this.key(request),response.clone());}
    async match(request){const response=this.entries.get(this.key(request));return response?response.clone():undefined;}
    async delete(request){return this.entries.delete(this.key(request));}
  }
  const caches={
    async open(name){if(!cacheStores.has(name))cacheStores.set(name,new MemoryCache());return cacheStores.get(name);},
    async keys(){return[...cacheStores.keys()];},
    async delete(name){return cacheStores.delete(name);}
  };
  const self={
    location:{href:appUrl,origin},
    clients:{async claim(){}},
    addEventListener(type,handler){listeners.set(type,handler);},
    async skipWaiting(){skipWaitingCalled=true;}
  };
  async function fetchImpl(input,options={}){
    const href=typeof input==='string'?input:input.url;
    const url=new URL(href,appUrl);networkRequests.push({url:url.href,cache:options.cache||null});
    if(missingShellAsset&&url.pathname.endsWith('/'+missingShellAsset))
      return new Response('missing shell asset',{status:503});
    if(url.pathname.endsWith('/resource-large.json')){
      if(offline)throw new Error('NETWORK_OFFLINE');
      return new Response('asset',{status:200,headers:{'Content-Type':'application/json','Content-Length':String(12*1024*1024+1)}});
    }
    if(url.pathname.endsWith('/api/omega/country-general-data/BD')){
      if(stalled)return new Promise((resolve,reject)=>{
        if(options.signal?.aborted)return reject(new Error('NETWORK_TIMEOUT'));
        options.signal?.addEventListener('abort',()=>reject(new Error('NETWORK_TIMEOUT')),{once:true});
      });
      if(offline)throw new Error('NETWORK_OFFLINE');
      if(deleted)return new Response('missing',{status:404});
      if(serverError)return new Response('temporarily unavailable',{status:503});
      return new Response(JSON.stringify(payload),{status:200,headers:{'Content-Type':'application/json'}});
    }
    if(offline)throw new Error('NETWORK_OFFLINE');
    if(url.pathname.endsWith('/index.html'))return new Response('<html><head></head><body><script src="./boot.js"></script></body></html>',{status:200,headers:{'Content-Type':'text/html'}});
    if(url.pathname.endsWith('/manifest.json'))return new Response(JSON.stringify({factories:[],resources:[],transportVariants:[]}),{status:200,headers:{'Content-Type':'application/json'}});
    return new Response('asset',{status:200,headers:{'Content-Type':'application/javascript'}});
  }
  const sandbox={self,caches,fetch:fetchImpl,URL,Request,Response,Headers,AbortController,setTimeout,clearTimeout,Promise,Map,Set,Array,Object,Number,String,Math,Date:TestDate,RegExp};
  vm.runInNewContext(source,sandbox,{filename:'omega-offline-map-sw.js'});
  async function install(){
    let pending;
    listeners.get('install')({waitUntil(promise){pending=promise;}});
    await pending;
  }
  async function activate(){
    let pending;
    listeners.get('activate')({waitUntil(promise){pending=promise;}});
    await pending;
  }
  async function request(url,options={}){
    let pending;
    const waits=[];
    listeners.get('fetch')({request:new Request(url),respondWith(promise){pending=promise;},waitUntil(promise){waits.push(promise);}});
    const response=await pending;
    const background=Promise.all(waits);
    if(options.waitForBackground!==false)await background;
    return options.waitForBackground===false?{response,background}:response;
  }
  return{
    install,activate,request,networkRequests,cacheStores,
    setOffline(value){offline=value;},
    setDeleted(value){deleted=value;},
    setServerError(value){serverError=value;},
    setStalled(value){stalled=value;},
    setPayload(value){payload=value;},
    setMissingShellAsset(value){missingShellAsset=value;},
    didSkipWaiting(){return skipWaitingCalled;},
    async seedPreviousShell(){
      const previous=await caches.open('omega-offline-atlas-shell-v176');
      await previous.put('https://omega.test/game/omega_resource_command_center_ui_v1.js',new Response('stale Trade & Commerce UI'));
      await previous.put('https://omega.test/game/omega_ui_v2/screens/ministry-detail.js',new Response('stale ministry screen'));
    },
    advanceTime(ms){clockNow+=ms;}
  };
}

test('offline install precaches the shell but not the large resource registry shards',async()=>{
  const h=createCacheHarness();await h.install();
  const requested=h.networkRequests.map(row=>new URL(row.url).pathname);
  assert.ok(requested.some(path=>path.endsWith('/index.html')));
  assert.ok(requested.some(path=>path.endsWith('/leaflet.js')));
  assert.ok(requested.some(path=>path.endsWith('/omega_game_lifecycle_runtime_v1.js')),
    'the updated clock lifecycle runtime must be pre-cached by the new shell revision');
  assert.ok(requested.some(path=>path.endsWith('/omega_global_market_system.js')),
    'company market research queue must be included in the offline app shell');
  assert.ok(requested.some(path=>path.endsWith('/omega_market_eoi_negotiation_v2.css')),
    'the new Market negotiation UI must be precached for offline use');
  assert.ok(requested.some(path=>path.endsWith('/omega_food_agriculture_runtime_v1.js')),
    'the Food & Agriculture runtime must be available offline');
  assert.ok(requested.some(path=>path.endsWith('/food_agriculture_rules_v1.json')),
    'the Food & Agriculture rules must be available offline');
  assert.ok(requested.some(path=>path.endsWith('/omega_autonomous_npc_industry_runtime_v1.js')),
    'the autonomous NPC industry runtime must be available offline');
  assert.ok(requested.some(path=>path.endsWith('/omega_autonomous_npc_industry_rules_v1.json')),
    'the autonomous NPC industry rules must be available offline');
  assert.ok(requested.some(path=>path.endsWith('/omega_json_parse_worker_v1.js')),
    'the worker used for large JSON parsing must be precached for offline startup');
  const commercialBaselineFiles = [
    'omega_global_commercial_baseline_v1.json',
    ...Array.from({ length: 9 }, (_, index) =>
      'omega_global_commercial_baseline_v1_part_' + String(index + 1).padStart(2, '0') + '.json')
  ];
  for (const file of commercialBaselineFiles) {
    assert.ok(requested.some(path => path.endsWith('/' + file)),
      file + ' must be pre-cached in the app shell');
  }
  assert.ok(h.cacheStores.has(shellCacheName),
    'the current app-shell revision must install so existing clients receive the latest clock runtime');
  assert.ok(!requested.some(path=>path.endsWith('/resource_site_master_registry_v1.json')));
  assert.ok(!requested.some(path=>/resource_site_logistics_routes_v1_part_\d+\.json$/.test(path)));
  assert.ok(!requested.some(path=>path.endsWith('/resource_site_country_expansion_v1.json')));
});

test('successful app-shell update retires the cached v176 UI scripts',async()=>{
  const h=createCacheHarness();
  await h.seedPreviousShell();
  await h.install();
  assert.ok(h.cacheStores.has(shellCacheName));
  await h.activate();
  assert.equal(h.cacheStores.has('omega-offline-atlas-shell-v176'),false,
    'activation must retire the previous v176 cache that can serve stale clock and Trade scripts');
});

test('a failed HTML fetch prevents activation and preserves the previous working shell',async()=>{
  const h=createCacheHarness();
  await h.seedPreviousShell();
  h.setMissingShellAsset('index.html');
  await assert.rejects(h.install(),/OMEGA_APP_SHELL_HTML_UNAVAILABLE/);
  assert.equal(h.didSkipWaiting(),false,'an unavailable app entry point must never activate');
  assert.ok(h.cacheStores.has('omega-offline-atlas-shell-v176'),
    'the previous working shell must remain available after a failed update');
});

test('a missing HTML-referenced boot script prevents activation and preserves the previous shell',async()=>{
  const h=createCacheHarness();
  await h.seedPreviousShell();
  h.setMissingShellAsset('boot.js');
  await assert.rejects(h.install(),/OMEGA_APP_SHELL_INCOMPLETE:boot\.js/);
  assert.equal(h.didSkipWaiting(),false,'an incomplete boot shell must not replace the active worker');
  assert.ok(h.cacheStores.has('omega-offline-atlas-shell-v176'),
    'a transient script fetch failure must not retire the previous shell');
});

test('cached shell scripts do not trigger another background network request on every page load',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/boot.js';
  const before=h.networkRequests.filter(row=>row.url===url).length;
  assert.equal(before,1,'the shell script should have been fetched during installation');
  const response=await h.request(url);
  assert.equal(response.status,200);
  const after=h.networkRequests.filter(row=>row.url===url).length;
  assert.equal(after,before,'a cache hit for a JS asset must not spawn a second network request');
});

test('boot-critical world and country economy JSON remain available from the shell cache offline',async()=>{
  const h=createCacheHarness();await h.install();
  h.setOffline(true);
  for(const file of [
    'world.json',
    'economy_global_profiles_v1.json',
    'finance_runtime_rules_v1.json',
    'omega_global_market_system.js',
    'omega_global_commercial_baseline_v1.json',
    ...Array.from({ length: 9 }, (_, index) =>
      'omega_global_commercial_baseline_v1_part_' + String(index + 1).padStart(2, '0') + '.json')
  ]){
    const response=await h.request('https://omega.test/game/'+file);
    assert.equal(response.status,200,file+' must be served from the app shell cache');
  }
});

test('country data is refreshed online and only uses its last downloaded copy after network failure',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/api/omega/country-general-data/BD';
  let response=await h.request(url);
  assert.deepEqual(await response.json(),{revision:1});
  h.setPayload({revision:2});
  const requestsBeforeCooldown=h.networkRequests.filter(row=>row.url===url).length;
  response=await h.request(url);
  assert.deepEqual(await response.json(),{revision:1},'fresh cached data remains available during the refresh cooldown');
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1');
  assert.equal(h.networkRequests.filter(row=>row.url===url).length,requestsBeforeCooldown,
    're-reading a recently checked data URL must not start another network request');
  h.advanceTime(5*60*1000+1);
  response=await h.request(url);
  assert.deepEqual(await response.json(),{revision:1},'the current read still returns the cached copy while its due refresh completes');
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1');
  response=await h.request(url);
  assert.deepEqual(await response.json(),{revision:2},'the next read must use the refreshed exact-URL cache entry');
  h.setOffline(true);
  response=await h.request(url);
  assert.deepEqual(await response.json(),{revision:2});
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1');
});

test('server errors may use a marked stale copy while the server is temporarily unavailable',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/api/omega/country-general-data/BD';
  await h.request(url);
  h.advanceTime(5*60*1000+1);
  h.setServerError(true);
  const response=await h.request(url);
  assert.equal(response.status,200,'a transient server error should not prevent offline-capable data from being displayed');
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1','fallback data must be visibly marked stale');
  assert.deepEqual(await response.json(),{revision:1});
});

test('stalled country requests abort at the configured timeout and fall back to the last downloaded copy',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/api/omega/country-general-data/BD';
  await h.request(url);
  h.advanceTime(5*60*1000+1);
  h.setStalled(true);
  const started=Date.now();
  const pending=await h.request(url,{waitForBackground:false});
  const response=pending.response;
  const pageElapsed=Date.now()-started;
  assert.equal(response.status,200);
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1');
  assert.ok(pageElapsed<500,'a cached page response must not wait for the background network timeout');
  const backgroundStarted=Date.now();
  await pending.background;
  const refreshElapsed=Date.now()-backgroundStarted;
  assert.ok(refreshElapsed<2800,'a stalled background refresh must abort at its 2.2 second timeout');
});

test('deleted country data is removed rather than resurrected from an old offline cache',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/api/omega/country-general-data/BD';
  await h.request(url);
  h.advanceTime(5*60*1000+1);
  h.setDeleted(true);
  let response=await h.request(url);
  assert.equal(response.status,200,'the last downloaded copy can be served while a background deletion check completes');
  assert.equal(response.headers.get('X-OMEGA-OFFLINE-STALE'),'1');
  h.setOffline(true);
  response=await h.request(url);
  assert.equal(response.status,504,'a 404/410 refresh must remove the previous offline copy');
});

test('data larger than the configured per-file limit is not retained in the offline working set',async()=>{
  const h=createCacheHarness();await h.install();
  const url='https://omega.test/game/resource-large.json';
  h.setOffline(false);
  const response=await h.request(url);
  assert.equal(response.status,200);
  h.setOffline(true);
  const offlineResponse=await h.request(url);
  assert.equal(offlineResponse.status,504,'oversized JSON must not be retained for offline use');
});
