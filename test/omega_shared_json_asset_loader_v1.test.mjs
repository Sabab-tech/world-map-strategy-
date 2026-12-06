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
  assert.equal(loader.VERSION,'1.1.0');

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

  const [policeA,policeB]=await Promise.all([
    loader.load('omega_home_ministry_country_police_baseline_v1.json'),
    loader.load('./omega_home_ministry_country_police_baseline_v1.json?v=omega-police-v1')
  ]);
  assert.strictEqual(policeA,policeB);
  assert.equal(calls.length,5,'Home Ministry baseline consumers must share one parsed dataset');

  const [reserveA,reserveB]=await Promise.all([
    loader.load('./resource_site_reserve_simulation_v1.json?v=123'),
    loader.load('resource_site_reserve_simulation_v1.json')
  ]);
  assert.strictEqual(reserveA,reserveB);
  assert.equal(calls.length,6,'behavior and endowment reserve consumers must share one request');

  assert.equal(loader.clear('./resources.json?v=changed'),true,
    'clearing a versioned resource URL must invalidate its canonical cache entry');
  const refreshed=await loader.load('resources.json');
  assert.notStrictEqual(refreshed,resourceA);
  assert.equal(calls.length,7,'an explicit service-worker update must allow one fresh fetch');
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

test('large canonical JSON assets are reconstructed from bounded worker result chunks',async()=>{
  const workers=[];
  const fixture={
    GSRSK_Master_CountryProfiles_v14:{
      description:'country profiles',
      countryProfiles:{
        BGD:{countryCode:'BGD',resourceRows:Array.from({length:12},(_,i)=>({id:'R'+i,value:'x'.repeat(800)}))},
        IND:{countryCode:'IND',resourceRows:Array.from({length:12},(_,i)=>({id:'I'+i,value:'y'.repeat(800)}))}
      }
    },
    runtimeDeposits:[{id:'mine-1',quantity:12},{id:'mine-2',quantity:34}]
  };
  class FakeWorker{
    constructor(url){this.url=String(url);this.message=null;workers.push(this);}
    postMessage(message){
      this.message=message;
      setImmediate(()=>{
        const id=message.id;
        this.onmessage({data:{id,ok:true,chunked:true,rootType:'object'}});
        this.onmessage({data:{id,ok:true,chunk:true,path:[
          {key:'GSRSK_Master_CountryProfiles_v14',containerType:'object'},
          {key:'countryProfiles',containerType:'object'},{key:'BGD'}
        ],value:fixture.GSRSK_Master_CountryProfiles_v14.countryProfiles.BGD}});
        this.onmessage({data:{id,ok:true,chunk:true,path:[
          {key:'GSRSK_Master_CountryProfiles_v14',containerType:'object'},
          {key:'countryProfiles',containerType:'object'},{key:'IND'}
        ],value:fixture.GSRSK_Master_CountryProfiles_v14.countryProfiles.IND}});
        this.onmessage({data:{id,ok:true,chunk:true,path:[
          {key:'GSRSK_Master_CountryProfiles_v14',containerType:'object'},{key:'description'}
        ],value:'country profiles'}});
        this.onmessage({data:{id,ok:true,chunk:true,path:[{key:'runtimeDeposits'}],value:fixture.runtimeDeposits}});
        this.onmessage({data:{id,ok:true,done:true}});
      });
    }
    terminate(){this.terminated=true;}
  }
  let mainThreadFetches=0;
  const sandbox={
    URL,Worker:FakeWorker,
    location:{href:'https://omega.test/game/index.html'},
    fetch:async()=>{mainThreadFetches++;throw new Error('large asset should be fetched by the worker');}
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  const result=await sandbox.OmegaSharedJsonAssetLoader.load('resources.json');
  assert.equal(JSON.stringify(result),JSON.stringify(fixture),'worker chunks must reconstruct the complete nested resource database');
  assert.equal(workers.length,1,'large assets should reuse one worker instance');
  assert.equal(mainThreadFetches,0,'the 4MB response body must not be materialized on the UI thread');
  assert.equal(workers[0].message.url,'https://omega.test/game/resources.json');
  assert.equal(workers[0].message.fetch,true);
  assert.ok(workers[0].url.endsWith('omega_shared_json_parse_worker_v1.js'));
});

test('the JSON worker splits large nested country datasets into bounded structured-clone messages',async()=>{
  const workerSource=fs.readFileSync(new URL('../omega_shared_json_parse_worker_v1.js',import.meta.url),'utf8');
  const fixture={countryProfiles:{}};
  for(let index=0;index<168;index++){
    fixture.countryProfiles['C'+index]={countryCode:'C'+index,rows:Array.from({length:18},(_,row)=>({id:'R'+row,value:'x'.repeat(900)}))};
  }
  const messages=[];
  const sandbox={
    self:{postMessage:message=>messages.push(message)},
    fetch:async()=>({ok:true,status:200,json:async()=>fixture})
  };
  vm.runInNewContext(workerSource,sandbox,{filename:'omega_shared_json_parse_worker_v1.js'});
  await sandbox.self.onmessage({data:{id:77,fetch:true,url:'https://omega.test/resources.json'}});
  assert.equal(messages[0].chunked,true);
  assert.equal(messages[0].rootType,'object');
  assert.equal(messages[messages.length-1].done,true);
  const chunks=messages.filter(message=>message.chunk===true);
  assert.equal(chunks.length,168,'the large countryProfiles object should be split into country-level packets');
  assert.ok(chunks.every(message=>JSON.stringify(message).length<48*1024),
    'each structured-clone result packet must remain below the 48KB main-thread budget');
});

test('worker fetch failures fall back to the existing main-thread JSON path',async()=>{
  class FailingWorker{
    constructor(){}
    postMessage(message){setImmediate(()=>this.onerror({message:'worker unavailable'}));}
    terminate(){}
  }
  let calls=0;
  const sandbox={
    URL,Worker:FailingWorker,
    location:{href:'https://omega.test/game/index.html'},
    fetch:async()=>{
      calls++;
      return{ok:true,status:200,json:async()=>({fallback:true})};
    }
  };
  sandbox.globalThis=sandbox;
  vm.runInNewContext(source,sandbox,{filename:'omega_shared_json_asset_loader_v1.js'});
  const result=await sandbox.OmegaSharedJsonAssetLoader.load('resources.json');
  assert.equal(result.fallback,true);
  assert.equal(calls,1);
});
