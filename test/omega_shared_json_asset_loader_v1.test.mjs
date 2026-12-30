import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source=fs.readFileSync(new URL('../omega_shared_json_asset_loader_v1.js',import.meta.url),'utf8');

test('canonical static JSON variants share one in-flight request and parsed session value',async()=>{
  const calls=[];
  const sandbox={
    URL,
    location:{href:'https://omega.test/game/index.html'},
    fetch:async path=>{
      calls.push(String(path));
      await new Promise(resolve=>setTimeout(resolve,5));
      const pathname=new URL(String(path),sandbox.location.href).pathname;
      return{ok:true,status:200,json:async()=>({pathname,loadedAt:calls.length})};
    }
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  const loader=sandbox.OmegaSharedJsonAssetLoader;
  assert.equal(loader.VERSION,'1.2.0');

  const [resourceA,resourceB,resourceC]=await Promise.all([
    loader.load('resources.json'),
    loader.load('./resources.json?v=runtime-'+Date.now()),
    loader.load('/game/resources.json')
  ]);
  assert.strictEqual(resourceA,resourceB);
  assert.strictEqual(resourceA,resourceC);
  assert.equal(calls.length,1,'versioned and unversioned resource paths must share one fetch');

  const resourceCached=await loader.load('resources.json?v=next-session-build');
  assert.strictEqual(resourceCached,resourceA);
  assert.equal(calls.length,1,'canonical resources stay cached during the browser session');

  const [countriesA,countriesB]=await Promise.all([
    loader.load('countries.json'),
    loader.load('./countries.json?v=omega-geography-v2')
  ]);
  assert.strictEqual(countriesA,countriesB);
  assert.equal(calls.length,2,'country roster consumers must share one request');

  const [populationA,populationB]=await Promise.all([
    loader.load('population.json'),
    loader.load('./population.json?v=omega-population-v1')
  ]);
  assert.strictEqual(populationA,populationB);
  assert.equal(calls.length,3,'population consumers must share one immutable parsed dataset');

  const [economyA,economyB]=await Promise.all([
    loader.load('economy.json'),
    loader.load('./economy.json?v=omega-economy-v1')
  ]);
  assert.strictEqual(economyA,economyB);
  assert.equal(calls.length,4,'economy consumers must share one immutable parsed dataset');

  const [societyA,societyB]=await Promise.all([
    loader.load('society.json'),
    loader.load('./society.json?v=omega-society-v1')
  ]);
  assert.strictEqual(societyA,societyB);
  assert.equal(calls.length,5,'country society records must share one immutable parsed dataset');

  const [policeA,policeB]=await Promise.all([
    loader.load('omega_home_ministry_country_police_baseline_v1.json'),
    loader.load('./omega_home_ministry_country_police_baseline_v1.json?v=omega-police-v1')
  ]);
  assert.strictEqual(policeA,policeB);
  assert.equal(calls.length,6,'Home Ministry baseline consumers must share one parsed dataset');

  const [reserveA,reserveB]=await Promise.all([
    loader.load('./resource_site_reserve_simulation_v1.json?v=123'),
    loader.load('resource_site_reserve_simulation_v1.json')
  ]);
  assert.strictEqual(reserveA,reserveB);
  assert.equal(calls.length,7,'behavior and endowment reserve consumers must share one request');

  assert.equal(loader.clear('./resources.json?v=changed'),true,
    'clearing a versioned resource URL must invalidate its canonical cache entry');
  const refreshed=await loader.load('resources.json');
  assert.notStrictEqual(refreshed,resourceA);
  assert.equal(calls.length,8,'an explicit service-worker update must allow one fresh fetch');
});

test('failed shared requests are not pinned and can be retried',async()=>{
  let calls=0;
  const sandbox={
    URL,
    location:{href:'https://omega.test/index.html'},
    fetch:async()=>{
      calls++;
      if(calls===1)throw new Error('temporary network failure');
      return{ok:true,status:200,json:async()=>({ok:true})};
    }
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  await assert.rejects(sandbox.OmegaSharedJsonAssetLoader.load('resources.json'),/temporary network failure/);
  const result=await sandbox.OmegaSharedJsonAssetLoader.load('resources.json');
  assert.equal(result.ok,true);
  assert.equal(calls,2);
});

test('read-only country API JSON is shared across country switches until explicit invalidation',async()=>{
  let calls=0;
  const sandbox={
    URL,location:{href:'https://omega.test/game/index.html'},
    fetch:async path=>{calls++;return{ok:true,status:200,json:async()=>({country:String(path).split('/').pop(),calls})};}
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  const loader=sandbox.OmegaSharedJsonAssetLoader;
  const path='/api/omega/country-domain/cities/BGD';
  const first=await loader.loadWith(path,async()=>{
    const response=await sandbox.fetch(path);return response.json();
  });
  const switched=await loader.loadWith('/api/omega/country-domain/cities/USA',async()=>{
    const response=await sandbox.fetch('/api/omega/country-domain/cities/USA');return response.json();
  });
  const returned=await loader.loadWith(path,async()=>{
    const response=await sandbox.fetch(path);return response.json();
  });
  assert.strictEqual(returned,first);
  assert.equal(switched.country,'USA');
  assert.equal(calls,2,'returning to a country reuses its parsed JSON response');
  assert.equal(loader.clear(path),true);
  const refreshed=await loader.loadWith(path,async()=>{
    const response=await sandbox.fetch(path);return response.json();
  });
  assert.notStrictEqual(refreshed,first);
  assert.equal(calls,3,'explicit data invalidation permits a fresh response');
});

test('legacy resilient JSON callers share the complete immutable country and economy dataset allowlist',()=>{
  const resilient=fs.readFileSync(new URL('../design-tokens.js',import.meta.url),'utf8');
  for(const file of [
    'countries','cities','population','economy','society','resources','resources_2',
    'economy_global_profiles_v1','minister_country_roster_manifest_v1',
    'country_general_data_registry_v1','country_sector_profiles_v1',
    'country_factory_starting_baseline_v1','country_private_factory_starting_baseline_v1',
    'resource_industrial_catalog_v1','resource_country_resource_context_index',
    'country_sector_profile_schema_v1','omega_home_ministry_country_police_baseline_v1',
    'resource_site_reserve_simulation_v1','omega_ui_photo_asset_catalog_v1'
  ])assert.ok(resilient.includes(file),'legacy consumers should share '+file+'.json');
  assert.match(resilient,/sharedJsonLoader\.load\(cleanName\)/);
});

test('large JSON text and buffers use the lazy worker parser when Worker is available',async()=>{
  const workerUrls=[];
  const messages=[];
  class FakeWorker {
    constructor(url){this.url=url;workerUrls.push(String(url));}
    postMessage(message){
      const value=typeof message.text==='string'?JSON.parse(message.text):
        JSON.parse(new TextDecoder('utf-8').decode(message.bytes));
      queueMicrotask(()=>this.onmessage({data:{id:message.id,value}}));
    }
    terminate(){}
  }
  const sandbox={
    URL,ArrayBuffer,TextDecoder,Worker:FakeWorker,
    location:{href:'https://omega.test/game/index.html'},
    document:{currentScript:{src:'https://omega.test/game/omega_shared_json_asset_loader_v1.js'}}
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  const loader=sandbox.OmegaSharedJsonAssetLoader;
  const text=JSON.stringify({label:'worker-text',payload:'x'.repeat(120000)});
  const parsed=await loader.parseJsonText(text,'large-test.json');
  assert.equal(parsed.label,'worker-text');
  assert.equal(parsed.payload.length,120000);
  const bytes=new TextEncoder().encode(JSON.stringify({label:'worker-bytes',rows:Array(20000).fill('row')})).buffer;
  const parsedBytes=await loader.parseJsonBuffer(bytes,'large-bytes.json');
  assert.equal(parsedBytes.label,'worker-bytes');
  assert.equal(parsedBytes.rows.length,20000);
  assert.equal(workerUrls.length,1,'the parser worker should be created lazily and reused');
  assert.equal(workerUrls[0],'https://omega.test/game/omega_json_parse_worker_v1.js');
});
