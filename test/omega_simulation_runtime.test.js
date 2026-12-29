import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

function loadScript(path,sandbox){
  const source=fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
  vm.runInNewContext(source,sandbox,{filename:path});
}

function makeSandbox(){
  const state={
    population:{},
    economy:{},
    relations:{},
    simulation:{}
  };
  const events=[];
  const sandbox={
    console,
    Date,
    JSON,
    Object,
    Number,
    String,
    Math,
    Map,
    Set,
    WeakMap,
    Error,
    TypeError,
    Promise,
    localStorage:{
      data:new Map(),
      setItem(k,v){this.data.set(k,String(v));},
      getItem(k){return this.data.get(k)||null;}
    },
    CustomEvent:class CustomEvent{constructor(type,init={}){this.type=type;this.detail=init.detail;}},
    dispatchEvent(event){events.push(event);return true;},
    addEventListener(){},
    Game:{state,currentActiveCountry:'BANGLADESH'},
    gameState:{population:{BANGLADESH:{population_2015:170000000}},economy:{BANGLADESH:{gdp:200}}}
  };
  sandbox.window=sandbox;
  sandbox.globalThis=sandbox;
  sandbox.Omega={};
  return {sandbox,state,events};
}

test('canonical simulation authority owns the clock and ordered turn pipeline',async()=>{
  const {sandbox,state,events}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);

  let worldSteps=0;
  let ministrySteps=0;
  const commandCalls=[];

  const worldEngine={
    setAuthoritativeState(root){assert.equal(root,state);},
    async processSimulationTick(_dt,turn){
      await Promise.resolve();
      worldSteps+=1;
      assert.equal(turn,worldSteps);
      return {tick:turn,advanced:true};
    }
  };
  const interop={
    advanceTurn(turn){assert.equal(turn,worldSteps);},
    dispatchCommand(source,action,country,payload,options){
      commandCalls.push({source,action,country,payload,turn:options.turn});
      return {status:'APPLIED',commandId:options.commandId};
    },
    saveState(){return {saved:true};},
    loadState(){return true;}
  };

  sandbox.Omega.Simulation.configure({
    state,
    worldEngine,
    interoperability:interop,
    ministryPump:({turn})=>{
      ministrySteps+=1;
      assert.equal(turn,worldSteps);
      return {count:17};
    },
    ministryRuntime:{saveState(){return {saved:true};},loadState(){return true;}}
  });

  const session=sandbox.Omega.GameSession.createSession({playerCountryId:'BANGLADESH',startTurn:0});
  assert.equal(session.playerCountryId,'BANGLADESH');

  sandbox.Omega.GameSession.enqueueCommand({
    sourceMinistryId:'foreign',
    actionId:'TEST_ACTION',
    countryId:'BANGLADESH',
    payload:{x:1}
  });

  const result=await sandbox.Omega.GameSession.advance(2);
  assert.equal(result.turn,2);
  assert.equal(worldSteps,2);
  assert.equal(ministrySteps,2);
  assert.equal(commandCalls.length,1);
  assert.equal(commandCalls[0].turn,1);
  assert.equal(state.simulation.turn,2);
  assert.equal(state.simulation.worldStateRevision,2);
  assert.equal(sandbox.Omega.Simulation.diagnostics().authoritativeState.worldStateLinked,true);
});


test('turn participant failure stops the rest of the turn and preserves the first failure', async () => {
  const { sandbox, state } = makeSandbox();
  sandbox.console = Object.assign({}, console, { error() {} });
  loadScript('omega_simulation_runtime.js', sandbox);
  const sim = sandbox.Omega.Simulation;
  sim.configure({
    state,
    worldEngine: {
      setAuthoritativeState() {},
      processSimulationTick() { return { advanced: true }; }
    }
  });
  sim.createSession({ playerCountryId: 'BANGLADESH' });

  let downstreamCalls = 0;
  sim.registerTurnParticipant('test.day-four-failure', async () => {
    throw new Error('TEST_DAY_FOUR_FAILURE');
  }, { priority: 1 });
  sim.registerTurnParticipant('test.must-not-run-after-failure', async () => {
    downstreamCalls += 1;
  }, { priority: 2 });

  const result = await sim.advance(1);
  assert.equal(result.status, 'ERROR');
  assert.equal(sim.status, 'ERROR');
  assert.equal(downstreamCalls, 0,
    'a failed turn must not run later participants against partially updated state');
  assert.equal(sim.lastError,
    'TURN_PARTICIPANT_FAILED:test.day-four-failure:TEST_DAY_FOUR_FAILURE');
  assert.equal(state.simulation.session.failedParticipant, 'test.day-four-failure');
  const participantRows = sim.diagnostics().lastTurnParticipantResults;
  assert.equal(participantRows.length, 1);
  assert.equal(participantRows[0].id, 'test.day-four-failure');
  assert.equal(participantRows[0].status, 'FAILED');
});

test('diagnostics identify the awaited turn participant while its promise is pending',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation;
  sim.configure({state,worldEngine:{setAuthoritativeState(){},processSimulationTick(){return{advanced:true};}}});
  sim.createSession({playerCountryId:'BANGLADESH'});
  let release,notifyStarted;
  const started=new Promise(resolve=>{notifyStarted=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  sim.registerTurnParticipant('test.waiting-turn-participant',async()=>{
    notifyStarted();await gate;return{status:'COMPLETED'};
  },{priority:17});
  const pending=sim.advance(1);
  await started;
  const active=sim.diagnostics().activeTurnParticipant;
  assert.equal(active.id,'test.waiting-turn-participant');
  assert.equal(active.turn,1);
  assert.equal(active.priority,17);
  assert.ok(active.elapsedMs>=0);
  release();
  const result=await pending;
  assert.equal(result.turn,1);
  assert.equal(sim.diagnostics().activeTurnParticipant,null);
});

test('automatic real-time frames preserve a 15-second day-start cadence',async()=>{
  const {sandbox,state,events}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  sandbox.Omega.Simulation.configure({state,worldEngine:{setAuthoritativeState(){},processSimulationTick(){return {advanced:true};}}});
  const sim=sandbox.Omega.Simulation;
  sim.createSession({playerCountryId:'BANGLADESH'});
  sim.startSession({playerCountryId:'BANGLADESH'});

  const first=await sim.frame(15000);
  assert.equal(first.steps,1,'the first completed interval commits one in-game day');
  assert.equal(sim.clock.turn,1);
  assert.equal(sim.clock.accumulatorMs,0,'the following day starts its timer only after current work completes');
  const waiting=await sim.frame(14999);
  assert.equal(waiting.steps,0,'a second day cannot begin before its next 15-second start slot');
  assert.equal(sim.clock.accumulatorMs,14999);
  const second=await sim.frame(1);
  assert.equal(second.steps,1);
  assert.equal(sim.clock.turn,2);
  assert.equal(sim.clock.accumulatorMs,0);
  assert.equal(sim.clock.droppedScaledTimeMs,0);
  assert.equal(sim.diagnostics().timeDiscards.totalScaledMs,0);
  assert.equal(sim.diagnostics().timeDiscards.eventCount,0);
  assert.equal(events.filter(event=>event.type==='OMEGA_SIMULATION_TIME_DROPPED').length,0);
});

test('faster game speed preserves fractional calendar-day progress after a capped frame', async () => {
  const { sandbox, state } = makeSandbox();
  loadScript('omega_simulation_runtime.js', sandbox);
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine: { setAuthoritativeState() {}, processSimulationTick() { return { advanced:true }; } }
  });
  const sim = sandbox.Omega.Simulation;
  sim.createSession({ playerCountryId:'BANGLADESH' });
  sim.startSession({ playerCountryId:'BANGLADESH' });
  sim.clock.setSpeed(2);

  const frame = await sim.frame(8000);
  assert.equal(frame.steps, 1, 'a 2x frame with 16 seconds of scaled time commits one day only');
  assert.equal(sim.clock.turn, 1);
  assert.equal(sim.clock.accumulatorMs, 0, 'the following day starts fresh after the completed workload');
  assert.equal(sim.clock.droppedScaledTimeMs, 0, 'no complete extra day was skipped');
});
test('frame scheduler advances one calendar day per fifteen-second driver interval',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);

  let steps=0;
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine:{setAuthoritativeState(){},processSimulationTick(){steps+=1;return {advanced:true};}},
    interoperability:{advanceTurn(){},saveState(){return {};},loadState(){return true;}},
    ministryPump(){return null;}
  });

  sandbox.Omega.GameSession.createSession({playerCountryId:'BANGLADESH'});
  sandbox.Omega.GameSession.startSession();

  await sandbox.Omega.Simulation.frame(14999);
  assert.equal(steps,0);

  await sandbox.Omega.Simulation.frame(1);
  assert.equal(steps,1);
  assert.equal(sandbox.Omega.Simulation.clock.turn,1);
  assert.equal(sandbox.Omega.Simulation.clock.simulationTimeMs,86400000);

  await sandbox.Omega.Simulation.frame(15000);
  assert.equal(steps,2);
  assert.equal(sandbox.Omega.Simulation.clock.turn,2);
  assert.equal(sandbox.Omega.Simulation.clock.simulationTimeMs,172800000);
});

test('save and load restores the canonical session without creating a second state root',async()=>{
  const {sandbox,state,events}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);

  let steps=0;
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine:{setAuthoritativeState(){},processSimulationTick(){steps+=1;return {advanced:true};}},
    interoperability:{advanceTurn(){},saveState(){return {ledger:steps};},loadState(snapshot){assert.deepEqual(snapshot,{ledger:steps});return true;}},
    ministryPump(){return null;}
  });

  sandbox.Omega.GameSession.createSession({playerCountryId:'BANGLADESH'});
  await sandbox.Omega.GameSession.advance(3);
  const saved=sandbox.Omega.GameSession.saveState();
  assert.equal(saved.clock.turn,3);
  assert.equal(saved.worldState.simulation.turn,3);

  state.simulation.turn=999;
  sandbox.Omega.GameSession.loadState(saved);
  const restoredEvent=events.find(event=>event.type==='OMEGA_GAME_STATE_LOAD_COMPLETED');
  assert.ok(restoredEvent,'loading the canonical snapshot must notify derived runtime caches after restoration');
  assert.equal(restoredEvent.detail.restored,true);
  assert.equal(restoredEvent.detail.turn,3);
  assert.equal(restoredEvent.detail.integrity,'VERIFIED');

  assert.equal(state.simulation.turn,3);
  assert.equal(sandbox.Omega.GameSession.clock.turn,3);
  assert.equal(sandbox.Omega.GameSession.diagnostics().authoritativeState.worldStateLinked,true);
  assert.equal(saved.checksum?.length,8,'new saves must carry a deterministic integrity checksum');
  assert.equal(sandbox.Omega.GameSession.diagnostics().lastLoadIntegrity,'VERIFIED');
});

test('slow in-flight frames retain only cadence progress and drop missed start slots',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  let engineSteps=0,releaseFirstTurn,notifyTurnStarted;
  const firstTurnGate=new Promise(resolve=>{releaseFirstTurn=resolve;});
  const turnStarted=new Promise(resolve=>{notifyTurnStarted=resolve;});
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine:{
      setAuthoritativeState(){},
      processSimulationTick(){engineSteps+=1;return {advanced:true};}
    },
    interoperability:{advanceTurn(){},saveState(){return {};},loadState(){return true;}},
    ministryPump:async()=>{
      if(engineSteps===1){notifyTurnStarted();await firstTurnGate;}
      return null;
    }
  });
  sandbox.Omega.GameSession.createSession({playerCountryId:'BANGLADESH'});
  sandbox.Omega.GameSession.startSession({playerCountryId:'BANGLADESH'});
  const activeFrame=sandbox.Omega.Simulation.frame(15000);
  await turnStarted;
  for(let i=0;i<5;i++){
    const pending=sandbox.Omega.Simulation.frame(5000);
    assert.equal((await pending).busy,true,'overlapping frames must never start a second turn');
  }
  assert.equal(sandbox.Omega.Simulation.pendingRealDeltaMs,0);
  assert.equal(sandbox.Omega.Simulation.clock.accumulatorMs,10000,
    '25 seconds of work advances the authoritative clock by the next slot 10-second remainder');
  releaseFirstTurn();
  await activeFrame;
  assert.equal(sandbox.Omega.Simulation.pendingRealDeltaMs,0);
  assert.equal(sandbox.Omega.Simulation.clock.accumulatorMs,10000,
    'the cadence remainder must survive the end of the active day');
  assert.equal(sandbox.Omega.Simulation.clock.droppedScaledTimeMs,15000,
    'one missed wall-clock slot is recorded rather than replayed as another game day');
  const premature=await sandbox.Omega.Simulation.frame(4999);
  assert.equal(premature.steps,0,'the next day still waits for the remaining five seconds');
  assert.equal(sandbox.Omega.Simulation.clock.accumulatorMs,14999);
  assert.equal(sandbox.Omega.Simulation.clock.turn,1);
  const resumed=await sandbox.Omega.Simulation.frame(1);
  assert.equal(resumed.steps,1);
  assert.equal(sandbox.Omega.Simulation.clock.turn,2);
  assert.equal(sandbox.Omega.Simulation.clock.accumulatorMs,0);
  assert.equal(sandbox.Omega.Simulation.pendingRealDeltaMs,0);
  assert.equal(engineSteps,2,'each completed post-work interval must commit exactly one day');
  const idle=await sandbox.Omega.Simulation.frame(0);
  assert.equal(idle.steps,0,'the next day must not replay after its timer was consumed');
  assert.equal(sandbox.Omega.Simulation.clock.turn,2);
});

console.log('OMEGA SIMULATION AUTHORITY TESTS: PASS');

test('save checksum and resource ownership integrity reject corruption before changing live state',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={
    BGD:{inventory:{coal:50},batches:[{batchId:'SAVE-BATCH-1',countryId:'BGD',ownerCountryCode:'BGD',resourceId:'coal',quantity:50,remainingQuantity:50,stage:'RAW_EXTRACTED'}]}
  };
  const saved=runtime.saveState();
  assert.equal(typeof saved.checksum,'string');
  const tampered=JSON.parse(JSON.stringify(saved));
  tampered.worldState.resource.BGD.inventory.coal=999;
  assert.throws(()=>runtime.loadState(tampered),/SIMULATION_SAVE_CHECKSUM_MISMATCH/);
  assert.equal(state.resource.BGD.inventory.coal,50,'checksum failure must not partially restore world state');

  state.resource.BGD.batches[0].ownerCountryCode='SAU';
  const semanticallyInvalid=runtime.saveState();
  state.resource.BGD.batches[0].ownerCountryCode='BGD';
  const before=JSON.stringify(state);
  assert.throws(()=>runtime.loadState(semanticallyInvalid),/SIMULATION_SAVE_STATE_INTEGRITY_FAILED/);
  assert.equal(JSON.stringify(state),before,'semantic integrity failure must be rejected before mutating live state');
});

test('legacy save snapshots remain loadable but are explicitly marked unverified',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.simulation.turn=17;
  const snapshot=runtime.saveState();
  delete snapshot.checksum;
  state.simulation.turn=20;
  runtime.loadState(snapshot);
  assert.equal(state.simulation.turn,17);
  assert.equal(runtime.diagnostics().lastLoadIntegrity,'LEGACY_UNVERIFIED');
});


test('resume repairs a missing player-country identity without replacing a valid saved country',()=>{
  const {sandbox,state}=makeSandbox();
  sandbox.Game.currentActiveCountry=null;
  sandbox.Game.playerCountryId=null;
  sandbox.Game.playerCountryCode=null;
  sandbox.CountryIOS={activeCountry:null};
  sandbox.currentPlayerCountry=null;
  sandbox.OMEGA_PLAYER_COUNTRY_ID=null;
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation;
  sim.configure({state});

  state.simulation.session={
    sessionId:'LEGACY-PAUSED-WITHOUT-COUNTRY',
    status:'PAUSED',
    playerCountryId:null
  };
  sim.status='PAUSED';
  sim.clock.pause();
  assert.throws(()=>sim.resumeSession(),/PLAYER_COUNTRY_REQUIRED/,
    'resume must remain blocked when no authoritative player identity exists');

  sim.resumeSession({playerCountryId:'BANGLADESH'});
  assert.equal(state.simulation.session.playerCountryId,'BANGLADESH',
    'the selected player country supplied by Lifecycle must repair a legacy paused session');
  assert.equal(state.simulation.session.status,'RUNNING');
  assert.equal(sim.status,'RUNNING');

  sim.pauseSession();
  state.simulation.session.playerCountryId='USA';
  sim.resumeSession({playerCountryId:'BANGLADESH'});
  assert.equal(state.simulation.session.playerCountryId,'USA',
    'a valid saved session identity must not be overwritten by a selected/viewed country');

  const fallbackHarness=makeSandbox();
  fallbackHarness.sandbox.Game.currentActiveCountry='BANGLADESH';
  loadScript('omega_simulation_runtime.js',fallbackHarness.sandbox);
  const fallbackSim=fallbackHarness.sandbox.Omega.Simulation;
  fallbackSim.configure({state:fallbackHarness.state});
  fallbackHarness.state.simulation.session={
    sessionId:'LEGACY-PAUSED-RESOLVABLE',
    status:'PAUSED',
    playerCountryId:null
  };
  fallbackSim.status='PAUSED';
  fallbackSim.clock.pause();
  fallbackSim.resumeSession();
  assert.equal(fallbackHarness.state.simulation.session.playerCountryId,'BANGLADESH',
    'legacy callers without options must still resolve the authoritative selected player country');
});

test('game lifecycle passes the resolved player country into paused-session resume',()=>{
  const lifecycle=fs.readFileSync(new URL('../omega_game_lifecycle_runtime_v1.js',import.meta.url),'utf8');
  assert.match(lifecycle,/sim\.resumeSession\(\{\s*playerCountryId:\s*country\s*\}\)/,
    'Lifecycle must forward its already-resolved player identity instead of resuming an identity-less session');
});

test('legacy sessions without an ID are migrated before daily economy execution',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation;
  sim.configure({state});
  state.simulation.turn=17;
  state.simulation.session={
    playerCountryId:'BANGLADESH',
    status:'PAUSED',
    createdTurn:2,
    lastCommittedTurn:17
  };
  const snapshot=sim.saveState();
  delete snapshot.worldState.simulation.session.sessionId;
  delete snapshot.checksum;
  state.simulation.session={playerCountryId:'BANGLADESH',status:'STOPPED'};
  sim.loadState(snapshot);
  const restored=state.simulation.session;
  assert.equal(restored.playerCountryId,'BANGLADESH',
    'legacy migration must preserve the saved player country');
  assert.equal(restored.sessionId,'OMEGA-SESSION-18',
    'the legacy session ID must be stable and anchored to the restored day');
  assert.equal(restored.status,'PAUSED',
    'session migration must not change the saved pause state');
  assert.equal(sim.saveState().worldState.simulation.session.sessionId,'OMEGA-SESSION-18',
    'the migrated ID must be part of the next canonical save');

  sim.resumeSession();
  assert.equal(state.simulation.session.sessionId,'OMEGA-SESSION-18');
  assert.equal(state.simulation.session.playerCountryId,'BANGLADESH');
  assert.equal(state.simulation.session.status,'RUNNING');
});

test('authoritative world-engine saves do not duplicate root-owned market and country state',()=>{
  const {sandbox,state}=makeSandbox();
  state.worldEcosystem={
    countryProfiles:{BGD:{countryId:'BGD',population:170000000}},
    market:{coal:{price:100}},
    causalEventLog:[{eventId:'EVT-1'}],
    causalLogCounter:2
  };
  loadScript('world_ecosystem_engine.js',sandbox);
  const engine=sandbox.WorldEcosystemEngine;
  engine.setAuthoritativeState(state);

  const legacy=engine.exportSaveState();
  assert.equal(legacy.stateRegistry.BGD.countryId,'BGD');
  assert.equal(legacy.globalMarket.coal.price,100);
  assert.equal(legacy.causalEventLog.length,1);

  const authoritative=engine.exportSaveState({authoritativeState:true});
  assert.equal(Object.hasOwn(authoritative,'stateRegistry'),false);
  assert.equal(Object.hasOwn(authoritative,'globalMarket'),false);
  assert.equal(Object.hasOwn(authoritative,'causalEventLog'),false);
  assert.equal(authoritative.currentSimulationTick,0);
});

test('compact autosave snapshots retain gameplay state and deterministic integrity checks',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={BGD:{inventory:{coal:50},batches:[{
    batchId:'SAVE-BATCH-COMPACT',countryId:'BGD',ownerCountryCode:'BGD',
    resourceId:'coal',quantity:50,remainingQuantity:50,stage:'RAW_EXTRACTED'
  }]}};

  const full=runtime.saveState();
  const compact=runtime.saveState({includeDiagnostics:false});
  assert.equal(Object.hasOwn(full,'diagnostics'),true);
  assert.equal(Object.hasOwn(compact,'diagnostics'),false);
  assert.equal(compact.worldState.resource.BGD.inventory.coal,50);
  assert.match(compact.checksum,/^[0-9a-f]{8}$/);
  assert.equal(runtime.loadState(compact).lastLoadIntegrity,'VERIFIED');
  assert.equal(runtime.world.state.resource.BGD.inventory.coal,50);
});

test('durable save slots checksum the canonical serialized world without a second JSON traversal',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={BGD:{inventory:{coal:50},batches:[{
    batchId:'SAVE-BATCH-SINGLE-PASS',countryId:'BGD',ownerCountryCode:'BGD',
    resourceId:'coal',quantity:50,remainingQuantity:50,stage:'RAW_EXTRACTED'
  }]}};

  const result=await runtime.saveSlot('single-pass-save');
  assert.equal(result.ok,true);
  assert.equal(result.storage,'LOCAL_STORAGE_FALLBACK');
  const serialized=sandbox.localStorage.getItem(result.key);
  assert.equal(typeof serialized,'string');
  const snapshot=JSON.parse(serialized);
  assert.match(snapshot.checksum,/^[0-9a-f]{8}$/);
  assert.equal(snapshot.checksum,runtime.saveState({includeDiagnostics:false}).checksum,
    'saveSlot checksum must match the public deterministic saveState checksum');
  assert.equal(snapshot.worldState.resource.BGD.inventory.coal,50);

  state.resource.BGD.inventory.coal=999;
  assert.equal((await runtime.loadSlot('single-pass-save')).lastLoadIntegrity,'VERIFIED');
  assert.equal(runtime.world.state,state,'loadSlot must preserve the single authoritative Game.state root');
  assert.equal(state.resource.BGD.inventory.coal,50,
    'single-pass serialized saves must restore the authoritative world state');
});

test('large canonical save slots use gzip storage and restore the original world',async()=>{
  const {sandbox,state}=makeSandbox();
  Object.assign(sandbox,{
    Blob:globalThis.Blob,
    Response:globalThis.Response,
    ReadableStream:globalThis.ReadableStream,
    TextEncoder:globalThis.TextEncoder,
    CompressionStream:globalThis.CompressionStream,
    DecompressionStream:globalThis.DecompressionStream,
    btoa:globalThis.btoa,
    atob:globalThis.atob
  });
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={BGD:{inventory:{coal:50},batches:[],auditLog:'OMEGA-CANONICAL-SAVE-'.repeat(12000)}};

  const result=await runtime.saveSlot('compressed-save');
  assert.equal(result.ok,true);
  assert.equal(result.compression,'GZIP_BASE64');
  assert.ok(result.storedBytes<result.originalBytes,
    'gzip envelope must be smaller than the canonical plain JSON');
  const stored=sandbox.localStorage.getItem(result.key);
  assert.ok(stored.startsWith('OMEGA_SIM_SAVE_GZIP_V1:'));

  state.resource.BGD.inventory.coal=999;
  const restored=await runtime.loadSlot('compressed-save');
  assert.equal(restored.lastLoadIntegrity,'VERIFIED');
  assert.equal(state.resource.BGD.inventory.coal,50,
    'compressed saves must restore the same authoritative world state');
  assert.equal(state.resource.BGD.auditLog,'OMEGA-CANONICAL-SAVE-'.repeat(12000));
});

test('large IndexedDB save slots retain gzip as Blob without base64 expansion',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  const database={
    objectStoreNames:{contains(){return true;}},
    close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          const request={};
          queueMicrotask(()=>{
            records.set(String(key),value);
            request.result=String(key);
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        },
        get(key){
          const request={};
          queueMicrotask(()=>{
            request.result=records.get(String(key))??null;
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={
    open(){
      const request={};
      queueMicrotask(()=>{
        request.result=database;
        request.onsuccess?.();
      });
      return request;
    }
  };
  Object.assign(sandbox,{
    Blob:globalThis.Blob,
    Response:globalThis.Response,
    ReadableStream:globalThis.ReadableStream,
    TextEncoder:globalThis.TextEncoder,
    CompressionStream:globalThis.CompressionStream,
    DecompressionStream:globalThis.DecompressionStream,
    btoa:globalThis.btoa,
    atob:globalThis.atob,
    setTimeout:(callback,delay)=>setTimeout(callback,delay)
  });
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  const audit=('OMEGA-IDB-BLOB-SAVE-বাংলা-😀-').repeat(12000);
  const geographicCountries=JSON.parse(await fs.promises.readFile(new URL('../countries.json',import.meta.url),'utf8'));
  const resourceCountryContext=JSON.parse(await fs.promises.readFile(new URL('../resource_country_resource_context_index.json',import.meta.url),'utf8'));
  assert.equal(resourceCountryContext.countryCount,197,'the core game roster must remain exactly 197 countries');
  const geographicByIso3=new Map(geographicCountries.map(row=>[String(row.iso3).toUpperCase(),row]));
  const canonicalCountries=Object.keys(resourceCountryContext.countries).map(iso3=>{
    const row=geographicByIso3.get(iso3);
    assert.ok(row,'every core-country identity must resolve to its existing geography: '+iso3);
    return row;
  });
  assert.equal(canonicalCountries.length,197);
  const countryProfiles=Object.fromEntries(canonicalCountries.map(row=>[String(row.iso3).toUpperCase(),{
    countryId:String(row.iso3).toUpperCase(),countryName:row.name,
    evidence:Array.from({length:24},(_,index)=>({
      period:index,summary:(String(row.name)+'|CANONICAL-COUNTRY-STATE|').repeat(6)
    }))
  }]));
  assert.equal(Object.keys(countryProfiles).length,197);
  state.worldEcosystem={countryProfiles};
  state.resource={BGD:{inventory:{coal:50},batches:[],auditLog:audit}};

  const result=await runtime.saveSlot('indexeddb-blob-save',{detachedSnapshot:true});
  assert.equal(result.ok,true);
  assert.ok(result.snapshotMs<2000,
    'detaching a full 197-country checkpoint must not add a multi-second main-thread snapshot pause');
  assert.equal(result.storage,'INDEXEDDB');
  assert.equal(result.compression,'GZIP_BLOB');
  assert.ok(result.storedBytes<result.originalBytes,
    'the IndexedDB gzip Blob must remain smaller than the canonical snapshot');
  assert.ok(result.snapshotMs>=0,'snapshot construction time must be reported');
  assert.ok(result.serializationMs>=0,'incremental serialization time must be reported');
  assert.ok(result.serializationYields>=2,'large 197-country saves must serialize in multiple bounded slices');
  assert.ok(result.compressionMs>=0,'compression time must be reported');
  assert.ok(result.persistenceMs>=0,'IndexedDB write time must be reported');

  const stored=records.get(result.key);
  assert.ok(stored instanceof globalThis.Blob,
    'IndexedDB must retain a structured-clone Blob, not a base64-expanded string');
  const prefix=await new globalThis.Response(stored.slice(0,'OMEGA_SIM_SAVE_GZIP_V1:'.length)).text();
  assert.equal(prefix,'OMEGA_SIM_SAVE_GZIP_V1:');

  state.resource.BGD.inventory.coal=999;
  const restored=await runtime.loadSlot('indexeddb-blob-save');
  assert.equal(restored.lastLoadIntegrity,'VERIFIED');
  assert.equal(state.resource.BGD.inventory.coal,50);
  assert.equal(state.resource.BGD.auditLog,audit);
  assert.equal(Object.keys(state.worldEcosystem.countryProfiles).length,197,
    'streamed save/load must preserve every canonical country profile');
  assert.equal(state.worldEcosystem.countryProfiles.BGD.countryName,
    canonicalCountries.find(row=>String(row.iso3).toUpperCase()==='BGD').name);
  assert.equal(runtime.world.state,state,
    'Blob-backed IndexedDB restore must preserve the authoritative Game.state root');
});

test('IndexedDB stores streamed plain Blob saves when compression streams are unavailable',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  const database={
    objectStoreNames:{contains(){return true;}},close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          const request={};
          queueMicrotask(()=>{
            records.set(String(key),value);request.result=String(key);
            request.onsuccess?.();transaction.oncomplete?.();
          });
          return request;
        },
        get(key){
          const request={};
          queueMicrotask(()=>{
            request.result=records.get(String(key))??null;
            request.onsuccess?.();transaction.oncomplete?.();
          });
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={open(){
    const request={};
    queueMicrotask(()=>{request.result=database;request.onsuccess?.();});
    return request;
  }};
  Object.assign(sandbox,{
    Blob:globalThis.Blob,Response:globalThis.Response,
    ReadableStream:globalThis.ReadableStream,TextEncoder:globalThis.TextEncoder,
    setTimeout:(callback,delay)=>setTimeout(callback,delay)
  });
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={BGD:{inventory:{coal:50},batches:[],saveMarker:'PLAIN-STREAMED-BLOB'}};
  const saved=await runtime.saveSlot('plain-streamed-blob',{detachedSnapshot:true});
  assert.equal(saved.ok,true);
  assert.equal(saved.storage,'INDEXEDDB');
  assert.equal(saved.compression,'NONE_BLOB');
  const stored=records.get(saved.key);
  assert.ok(stored instanceof globalThis.Blob);
  const raw=await stored.text();
  assert.ok(raw.includes('PLAIN-STREAMED-BLOB'));
  assert.ok(!raw.startsWith('OMEGA_SIM_SAVE_GZIP_V1:'));
  state.resource.BGD.inventory.coal=999;
  const restored=await runtime.loadSlot('plain-streamed-blob');
  assert.equal(restored.lastLoadIntegrity,'VERIFIED');
  assert.equal(state.resource.BGD.inventory.coal,50);
  assert.equal(state.resource.BGD.saveMarker,'PLAIN-STREAMED-BLOB');
});

test('IndexedDB saves fall back to a streamed plain Blob when gzip creation fails',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  const database={
    objectStoreNames:{contains(){return true;}},close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          const request={};
          queueMicrotask(()=>{
            records.set(String(key),value);request.result=String(key);
            request.onsuccess?.();transaction.oncomplete?.();
          });
          return request;
        },
        get(key){
          const request={};
          queueMicrotask(()=>{
            request.result=records.get(String(key))??null;
            request.onsuccess?.();transaction.oncomplete?.();
          });
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={open(){
    const request={};
    queueMicrotask(()=>{request.result=database;request.onsuccess?.();});
    return request;
  }};
  class FailingCompressionStream {
    constructor(){throw new Error('SIMULATED_GZIP_FAILURE');}
  }
  Object.assign(sandbox,{
    Blob:globalThis.Blob,Response:globalThis.Response,
    ReadableStream:globalThis.ReadableStream,TextEncoder:globalThis.TextEncoder,
    CompressionStream:FailingCompressionStream,
    DecompressionStream:globalThis.DecompressionStream,
    setTimeout:(callback,delay)=>setTimeout(callback,delay)
  });
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  const audit=('MOBILE-COMPRESSION-FALLBACK|').repeat(18000);
  state.resource={BGD:{inventory:{coal:50},auditLog:audit}};
  const saved=await runtime.saveSlot('gzip-failure-stream-fallback',{detachedSnapshot:true});
  assert.equal(saved.ok,true);
  assert.equal(saved.storage,'INDEXEDDB');
  assert.equal(saved.compression,'NONE_BLOB',
    'gzip failure must retry the same canonical state through a new plain JSON stream');
  assert.equal(saved.compressionMs,0,
    'the plain-Blob recovery path must not report a completed gzip operation');
  assert.ok(saved.serializationYields>=1,
    'the fallback must yield while serializing the large world snapshot');
  const stored=records.get(saved.key);
  assert.ok(stored instanceof globalThis.Blob,
    'the fallback must keep a structured-clone Blob instead of a large synchronous JSON string');
  const raw=await stored.text();
  assert.ok(raw.includes('MOBILE-COMPRESSION-FALLBACK|'));
  state.resource.BGD.inventory.coal=999;
  const restored=await runtime.loadSlot('gzip-failure-stream-fallback');
  assert.equal(restored.lastLoadIntegrity,'VERIFIED');
  assert.equal(state.resource.BGD.inventory.coal,50);
  assert.equal(state.resource.BGD.auditLog,audit);
});

test('legacy WebView save fallback yields during one-pass serialization',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  const database={
    objectStoreNames:{contains(){return true;}},
    close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          const request={};
          queueMicrotask(()=>{
            records.set(String(key),value);
            request.result=String(key);
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        },
        get(key){
          const request={};
          queueMicrotask(()=>{
            request.result=records.get(String(key))??null;
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={open(){
    const request={};
    queueMicrotask(()=>{request.result=database;request.onsuccess?.();});
    return request;
  }};
  sandbox.setTimeout=(callback,delay)=>setTimeout(callback,delay);
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  const audit=('LEGACY-WEBVIEW-COOPERATIVE-SAVE|').repeat(30000);
  state.resource={BGD:{inventory:{coal:50},auditLog:audit}};
  const result=await runtime.saveSlot('legacy-webview-save');
  assert.equal(result.ok,true);
  assert.equal(result.storage,'INDEXEDDB');
  assert.equal(result.compression,'NONE',
    'the compatibility path must retain plain JSON when stream/compression APIs are unavailable');
  assert.ok(result.serializationYields>=2,
    'large legacy-WebView saves must yield to the browser between bounded serialization slices');
  assert.ok(result.serializationMs>=0);
  const snapshot=JSON.parse(records.get(result.key));
  assert.equal(snapshot.worldState.resource.BGD.inventory.coal,50);
  assert.equal(snapshot.worldState.resource.BGD.auditLog,audit);
  assert.match(snapshot.checksum,/^[0-9a-f]{8}$/);
});

test('streamed saves release the day clock after serialization while IndexedDB is pending',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  let finishWrite=null,notifyWriteStarted;
  const writeStarted=new Promise(resolve=>{notifyWriteStarted=resolve;});
  const database={
    objectStoreNames:{contains(){return true;}},
    close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          records.set(String(key),value);
          const request={};
          Promise.resolve().then(()=>{
            request.result=String(key);
            request.onsuccess?.();
            notifyWriteStarted();
          });
          finishWrite=()=>transaction.oncomplete?.();
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={
    open(){
      const request={};
      Promise.resolve().then(()=>{
        request.result=database;
        request.onsuccess?.();
      });
      return request;
    }
  };
  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  runtime.configure({
    state,
    worldEngine:{
      setAuthoritativeState(){},
      processSimulationTick(){return {advanced:true};}
    }
  });
  runtime.createSession({playerCountryId:'BANGLADESH'});
  runtime.startSession({playerCountryId:'BANGLADESH'});
  state.resource={BGD:{inventory:{coal:50},batches:[]}};
  await runtime.step();
  assert.equal(runtime.clock.turn,1);

  const saving=runtime.saveSlot('streamed-turn-checkpoint');
  await writeStarted;
  assert.equal(runtime.saveBarrier,null,
    'the live-root save barrier must be released when the immutable serialized value reaches IndexedDB, not after the transaction completes');

  state.resource.BGD.inventory.coal=999;
  const nextTurn=await Promise.race([
    runtime.step().then(()=> 'COMPLETED'),
    new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),100))
  ]);
  assert.equal(nextTurn,'COMPLETED',
    'the next authoritative day must commit while IndexedDB persists the prior day');
  assert.equal(runtime.clock.turn,2);

  finishWrite();
  const result=await saving;
  assert.equal(result.turn,1,'save metadata must identify the committed checkpoint turn');
  const stored=records.get('omega.game.save.streamed-turn-checkpoint');
  const snapshot=JSON.parse(stored);
  assert.equal(snapshot.clock.turn,1);
  assert.equal(snapshot.worldState.resource.BGD.inventory.coal,50,
    'the serialized checkpoint must preserve the exact end-of-day value after the live world advances');
  assert.equal(state.resource.BGD.inventory.coal,999,
    'releasing the persistence barrier must not mutate or roll back live gameplay state');
});

test('concurrent IndexedDB saves to different slots do not supersede each other',async()=>{
  const {sandbox,state}=makeSandbox();
  const records=new Map();
  const database={
    objectStoreNames:{contains(){return true;}},
    close(){},
    transaction(){
      const transaction={};
      transaction.objectStore=()=>({
        put(value,key){
          const request={};
          queueMicrotask(()=>{
            records.set(String(key),value);
            request.result=String(key);
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        },
        get(key){
          const request={};
          queueMicrotask(()=>{
            request.result=records.get(String(key))??null;
            request.onsuccess?.();
            transaction.oncomplete?.();
          });
          return request;
        }
      });
      return transaction;
    }
  };
  sandbox.indexedDB={
    open(){
      const request={};
      queueMicrotask(()=>{
        request.result=database;
        request.onsuccess?.();
      });
      return request;
    }
  };

  let signalCompressionStarted;
  const compressionStarted=new Promise(resolve=>{signalCompressionStarted=resolve;});
  let releaseCompression;
  const compressionGate=new Promise(resolve=>{releaseCompression=resolve;});
  let heldFirstChunk=false;
  class ControlledCompressionStream{
    constructor(){
      return new globalThis.TransformStream({
        async transform(chunk,controller){
          if(!heldFirstChunk){
            heldFirstChunk=true;
            signalCompressionStarted();
            await compressionGate;
          }
          controller.enqueue(chunk);
        }
      });
    }
  }
  class PassThroughDecompressionStream{
    constructor(){return new globalThis.TransformStream();}
  }
  Object.assign(sandbox,{
    Blob:globalThis.Blob,
    Response:globalThis.Response,
    ReadableStream:globalThis.ReadableStream,
    TextEncoder:globalThis.TextEncoder,
    TransformStream:globalThis.TransformStream,
    CompressionStream:ControlledCompressionStream,
    DecompressionStream:PassThroughDecompressionStream
  });

  loadScript('omega_simulation_runtime.js',sandbox);
  const runtime=sandbox.Omega.Simulation;
  state.resource={BGD:{inventory:{coal:50},batches:[],saveMarker:'SHARED_WORLD_STATE'}};

  // Hold the first slot inside stream compression, then start another slot.
  // A process-wide sequence counter incorrectly superseded the first checkpoint.
  const mineSavePromise=runtime.saveSlot('mine-e2e-checkpoint');
  await compressionStarted;
  const defaultSavePromise=runtime.saveSlot('default');
  releaseCompression();

  const [mineSave,defaultSave]=await Promise.all([mineSavePromise,defaultSavePromise]);
  assert.equal(mineSave.ok,true);
  assert.equal(defaultSave.ok,true);
  assert.equal(mineSave.storage,'INDEXEDDB');
  assert.equal(defaultSave.storage,'INDEXEDDB');
  assert.equal(records.has(mineSave.key),true,
    'an unrelated default-slot write must not cancel the mine E2E checkpoint');
  assert.equal(records.has(defaultSave.key),true,
    'the default lifecycle save must also remain durable');

  state.resource.BGD.inventory.coal=999;
  await runtime.loadSlot('mine-e2e-checkpoint');
  assert.equal(state.resource.BGD.inventory.coal,50,
    'the named checkpoint must survive a later write to the default slot');
  await runtime.loadSlot('default');
  assert.equal(state.resource.BGD.inventory.coal,50,
    'the default checkpoint must remain independently loadable');
});

test('canonical save key ordering is cached and invalidated when object shape changes',()=>{
  const runtime=fs.readFileSync(new URL('../omega_simulation_runtime.js',import.meta.url),'utf8');
  assert.match(runtime,/const stableObjectKeyCache=new WeakMap\(\)/,
    'canonical key ordering must be cached by object identity without retaining dead world objects');
  assert.match(runtime,/cached\.rawLength===rawKeys\.length/,
    'the cached order must first verify the current enumerable key count');
  assert.match(runtime,/cached\.sourceKeys\[sourceIndex\+\+\]!==key/,
    'the cached order must be reused only when the exact insertion-order key shape is unchanged');
  assert.match(runtime,/const keys=current\.slice\(\)\.sort\(\)/,
    'a changed object shape must rebuild its canonical sorted key order');
  assert.match(runtime,/stableObjectKeys\(value\)/,
    'nested snapshot objects must use the cached canonical key order');
  assert.match(runtime,/stableObjectKeys\(snapshot\|\|\{\}\)/,
    'the save root must use the same canonical key-order cache');
  assert.match(runtime,/const stack=\[\{kind:'value',value,omitRootChecksum,isRoot\}\]/,
    'canonical JSON must use iterative traversal rather than recursive generator frames');
  assert.doesNotMatch(runtime,/yield\* stableJsonChunks\(value\[/,
    'array children must not recurse through one generator frame per value');
});

test('turn autosave uses the canonical IndexedDB slot and retains legacy recovery',()=>{
  const lifecycle=fs.readFileSync(new URL('../omega_game_lifecycle_runtime_v1.js',import.meta.url),'utf8');
  const runtime=fs.readFileSync(new URL('../omega_simulation_runtime.js',import.meta.url),'utf8');

  assert.match(lifecycle,/operation = sim\.saveSlot\(SLOT,\s*\{/,
    'the lifecycle must persist through the canonical Simulation save API');
  assert.match(lifecycle,/await sim\.loadSlot\(SLOT\)/,
    'the lifecycle must restore through the same canonical slot');
  assert.match(runtime,/async saveSlot\(slot='default',\s*options=/);
  assert.match(runtime,/const stored=encodeStoredSnapshot\(snapshot,\s*options\)/,
    'the canonical save API must stream the authoritative snapshot into a compressed-or-plain storage envelope');
  assert.match(runtime,/function\* saveSnapshotJsonChunks\(snapshot\)/,
    'the streaming serializer must emit canonical JSON in bounded chunks');
  assert.match(runtime,/hash=updateChecksumHash\(hash,chunk\)/,
    'the persisted checksum must be calculated from the exact chunks written');
  assert.match(runtime,/if\(this\.saveBarrier\)\{\s*await this\.saveBarrier;/,
    'the next game turn must wait while the authoritative save stream is being written');
  assert.match(runtime,/indexedDbSaveRequest\(global\.indexedDB,'put',key,stored\.value\)/,
    'the canonical save API must write its storage envelope to IndexedDB first');
  assert.match(runtime,/const decoded=await decodeStoredSave\(raw\)/,
    'the canonical save API must decode compressed slots while retaining plain JSON compatibility');
  assert.match(runtime,/LOCAL_STORAGE_FALLBACK/,
    'the canonical slot must retain a localStorage fallback when IndexedDB is unavailable');
  assert.match(lifecycle,/function readIndexedSave\(/,
    'old lifecycle IndexedDB saves remain available for migration');
  assert.match(lifecycle,/var local = parseLocalSave\(\)/,
    'legacy localStorage saves remain available when the canonical slot cannot be restored');
  assert.doesNotMatch(lifecycle,/function writeIndexedSave\(/,
    'the retired lifecycle database must not receive a duplicate write for each canonical save');
});

test('manual day batches use the full pipeline and restore the paused session state',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  let participantTurns=0;
  sandbox.Omega.Simulation.configure({state,worldEngine:{setAuthoritativeState(){},processSimulationTick(){return {advanced:true};}}});
  const sim=sandbox.Omega.Simulation;
  sim.createSession({playerCountryId:'BANGLADESH'});
  sim.registerTurnParticipant('test.manual-day-observer',async(_event,context)=>{participantTurns+=1;return {turn:context.turn};});
  sim.pauseSession();
  const result=await sim.advance(4,{yieldEvery:1});
  assert.equal(result.steps,4);
  assert.equal(result.turn,4);
  assert.equal(participantTurns,4,'manual advance must run every authoritative participant once per day');
  assert.equal(state.simulation.date,'2025-01-05T00:00:00.000Z');
  assert.equal(sim.status,'PAUSED','manual testing must not silently resume automatic time');
  assert.equal(sim.clock.paused,true);
  assert.equal(sim.clock.running,false);
  assert.equal(sim.manualAdvanceInProgress,false);
});

test('manual day advancement has no 365-day ceiling and rejects unsafe day counts',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  let participantTurns=0;
  sandbox.Omega.Simulation.configure({state,worldEngine:{setAuthoritativeState(){},processSimulationTick(){return {advanced:true};}}});
  const sim=sandbox.Omega.Simulation;
  sim.createSession({playerCountryId:'BANGLADESH'});
  sim.registerTurnParticipant('test.long-horizon-observer',async()=>{participantTurns+=1;});
  sim.pauseSession();

  const result=await sim.advance(400,{yieldEvery:4});
  assert.equal(result.status,'PAUSED');
  assert.equal(result.steps,400);
  assert.equal(result.plannedTurns,400);
  assert.equal(result.limited,false,'long manual runs must not be silently truncated');
  assert.equal(sim.clock.turn,400);
  assert.equal(participantTurns,400,'each day must execute the canonical participant exactly once');
  assert.equal(state.simulation.date,new Date(Date.UTC(2025,0,1)+400*86400000).toISOString());
  assert.equal(sim.manualAdvanceInProgress,false);

  const invalid=await sim.advance(Number.MAX_SAFE_INTEGER+1);
  assert.equal(invalid.status,'INVALID');
  assert.equal(invalid.reason,'SIMULATION_ADVANCE_TURNS_OUT_OF_RANGE');
  assert.equal(sim.clock.turn,400,'an invalid batch must never mutate the committed clock');
});

test('manual day batches can be cancelled after the current authoritative day commits',async()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  let release,notifyStarted;
  const gate=new Promise(resolve=>{release=resolve;});
  const started=new Promise(resolve=>{notifyStarted=resolve;});
  sandbox.Omega.Simulation.configure({state,worldEngine:{setAuthoritativeState(){},processSimulationTick(){return {advanced:true};}}});
  const sim=sandbox.Omega.Simulation;
  sim.createSession({playerCountryId:'BANGLADESH'});
  sim.pauseSession();
  sim.registerTurnParticipant('test.manual-cancellable',async()=>{notifyStarted();await gate;});
  const running=sim.advance(5);
  await started;
  assert.equal(sim.cancelAdvance(),true);
  release();
  const result=await running;
  assert.equal(result.steps,1,'cancellation must finish the in-flight day but not start another');
  assert.equal(result.cancelled,true);
  assert.equal(sim.clock.turn,1);
  assert.equal(sim.status,'PAUSED');
});

test('pausing during a slow turn discards pending real-time frames before resume', async () => {
  const { sandbox, state } = makeSandbox();
  loadScript('omega_simulation_runtime.js', sandbox);
  let release, notifyStarted;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { notifyStarted = resolve; });
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine: { setAuthoritativeState() {}, processSimulationTick() { return { advanced:true }; } },
    ministryPump: async () => { notifyStarted(); await gate; }
  });
  const sim = sandbox.Omega.Simulation;
  sim.createSession({ playerCountryId:'BANGLADESH' });
  sim.startSession({ playerCountryId:'BANGLADESH' });
  const inFlight = sim.frame(15000);
  await started;
  await sim.frame(5000);
  assert.equal(sim.clock.accumulatorMs, 5000,
    'active work contributes directly to the authoritative next cadence slot until Pause is requested');
  sim.pauseSession();
  assert.equal(sim.pendingRealDeltaMs, 0, 'pause must leave no elapsed time queued behind an active turn');
  assert.equal(sim.clock.accumulatorMs, 0, 'pause during active work must clear its in-flight cadence progress');
  release();
  await inFlight;
  assert.equal(sim.status, 'PAUSED');
  assert.equal(sim.clock.paused, true);
  sim.resumeSession();
  const resumed = await sim.frame(0);
  assert.equal(resumed.steps, 0, 'resume must not replay elapsed time collected before the pause');
  assert.equal(sim.clock.turn, 1);
});


test('manual batch respects an external pause when the prior session was running', async () => {
  const { sandbox, state } = makeSandbox();
  loadScript('omega_simulation_runtime.js', sandbox);
  let release, notifyStarted;
  const gate = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { notifyStarted = resolve; });
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine: { setAuthoritativeState() {}, processSimulationTick() { return { advanced:true }; } }
  });
  const sim = sandbox.Omega.Simulation;
  sim.createSession({ playerCountryId:'BANGLADESH' });
  sim.startSession({ playerCountryId:'BANGLADESH' });
  sim.registerTurnParticipant('test.running-manual-pause', async () => {
    notifyStarted();
    await gate;
  });
  const batch = sim.advance(3);
  await started;
  sim.pauseSession();
  release();
  const result = await batch;
  assert.equal(result.steps, 1);
  assert.equal(result.cancelled, true);
  assert.equal(sim.status, 'PAUSED', 'an external pause must not be overwritten by the pre-batch RUNNING state');
  assert.equal(sim.clock.paused, true);
});



test('economy phase checkpoint seeds a legacy baseline once without replaying old turns',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA',startTurn:27});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  const scope={domain:'resources',countryId:'USA',sessionId:session.sessionId};
  const seeded=checkpoints.seed({...scope,baselineTurn:27,source:'LEGACY_SAVE_MIGRATION'});
  assert.equal(seeded.status,'SEEDED');
  assert.equal(seeded.checkpoint.lastProcessedTurn,27);
  assert.equal(seeded.checkpoint.pendingElapsedDays,0);
  assert.equal(state.simulation.economyPhaseArchitectureV1.checkpoints[
    'resources|USA|'+encodeURIComponent(session.sessionId)
  ]?.baseline?.turn,27);
  assert.equal(checkpoints.seed({...scope,baselineTurn:27,source:'LEGACY_SAVE_MIGRATION'}).status,'ALREADY_SEEDED');
  assert.equal(checkpoints.seed({...scope,baselineTurn:12,source:'LEGACY_SAVE_MIGRATION'}).status,'ALREADY_INITIALIZED');
  const next=checkpoints.begin({...scope,executionId:'RES-USA-28',targetTurn:29});
  assert.equal(next.status,'STARTED');
  assert.equal(next.execution.fromTurn,28,'legacy turns before the seeded baseline must never be replayed');
  assert.equal(next.checkpoint.pendingElapsedDays,2);
});

test('economy phase checkpoints accumulate elapsed turns without skipping pending days',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA'});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  const scope={domain:'resources',countryId:'USA',sessionId:session.sessionId};
  const started=checkpoints.begin({...scope,executionId:'RES-USA-3',targetTurn:3});
  assert.equal(started.status,'STARTED');
  assert.equal(started.checkpoint.pendingElapsedDays,3);
  const partial=checkpoints.commit({...scope,executionId:'RES-USA-3',processedThroughTurn:2,
    processedDate:'2026-11-27',phase:'RESOURCE_RECONCILIATION',
    reconciliation:{status:'RECONCILED',evidenceId:'RESOURCE-LEDGER-2'}});
  assert.equal(partial.status,'COMMITTED');
  assert.equal(partial.checkpoint.lastProcessedTurn,2);
  assert.equal(partial.checkpoint.pendingElapsedDays,1);
  assert.equal(partial.checkpoint.status,'CATCHING_UP');
  const next=checkpoints.begin({...scope,executionId:'RES-USA-4',targetTurn:4});
  assert.equal(next.status,'STARTED');
  assert.equal(next.execution.fromTurn,3);
  assert.equal(next.execution.throughTurn,4);
  assert.equal(next.checkpoint.pendingElapsedDays,2);
  const complete=checkpoints.commit({...scope,executionId:'RES-USA-4',processedThroughTurn:4,
    processedDate:'2026-11-29',phase:'RESOURCE_RECONCILIATION',
    reconciliation:{status:'RECONCILED',evidenceId:'RESOURCE-LEDGER-4'}});
  assert.equal(complete.checkpoint.lastProcessedTurn,4);
  assert.equal(complete.checkpoint.pendingElapsedDays,0);
  assert.equal(complete.checkpoint.status,'READY');
  assert.equal(state.simulation.economyPhaseArchitectureV1.schemaVersion,1);
});

test('failed economy phase cannot advance and recovery requires reconciliation evidence',()=>{
  const {sandbox}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA'});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  const scope={domain:'industrial',countryId:'USA',sessionId:session.sessionId};
  assert.equal(checkpoints.begin({...scope,executionId:'IND-USA-2',targetTurn:2}).status,'STARTED');
  const failed=checkpoints.fail({...scope,executionId:'IND-USA-2',error:'WAREHOUSE_RECONCILIATION_FAILED'});
  assert.equal(failed.status,'FAILED');
  assert.equal(failed.checkpoint.lastProcessedTurn,0);
  assert.equal(failed.checkpoint.pendingElapsedDays,2);
  assert.equal(checkpoints.resume({...scope,executionId:'IND-USA-2'}).status,'RECONCILIATION_REQUIRED');
  const resumed=checkpoints.resume({...scope,executionId:'IND-USA-2',
    reconciliation:{status:'RECONCILED',evidenceId:'WAREHOUSE-REVIEW-2'}});
  assert.equal(resumed.status,'RESUMED');
  const committed=checkpoints.commit({...scope,executionId:'IND-USA-2',processedThroughTurn:2,
    phase:'INDUSTRIAL_RECONCILIATION',
    reconciliation:{status:'RECONCILED',evidenceId:'WAREHOUSE-LEDGER-2'}});
  assert.equal(committed.status,'COMMITTED');
  assert.equal(committed.checkpoint.lastProcessedTurn,2);
});

test('economy mutation journal suppresses duplicates and only retries after NOT_POSTED proof',()=>{
  const {sandbox}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA'});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  const scope={domain:'resources',countryId:'USA',sessionId:session.sessionId,
    executionId:'RES-USA-1',operationId:'MINE_ROYALTY_POST'};
  const generated=checkpoints.idempotencyKey(scope);
  assert.equal(generated.status,'OK');
  const mutation={...scope,key:generated.key};
  assert.equal(checkpoints.reserveMutation(mutation).status,'RESERVED');
  assert.equal(checkpoints.reserveMutation(mutation).status,'RECONCILIATION_REQUIRED');
  assert.equal(checkpoints.completeMutation({...mutation,evidence:{status:'POSTED',evidenceId:'TREASURY-LEDGER-1'}}).status,'POSTED');
  assert.equal(checkpoints.reserveMutation(mutation).status,'DUPLICATE');
  const second={...scope,operationId:'WAREHOUSE_CREDIT'};
  second.key=checkpoints.idempotencyKey(second).key;
  assert.equal(checkpoints.reserveMutation(second).status,'RESERVED');
  assert.equal(checkpoints.reconcileMutation({...second,evidence:{status:'NOT_POSTED',evidenceId:'WAREHOUSE-AUDIT-1'}}).status,'RETRYABLE');
  assert.equal(checkpoints.reserveMutation(second).status,'RETRY_ALLOWED');
  assert.equal(checkpoints.reserveMutation({...mutation,countryId:'CAN'}).reason,'PLAYER_SESSION_IDENTITY_MISMATCH');
});

test('economy phase checkpoints and mutation journal survive canonical save/load',()=>{
  const {sandbox,state}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA'});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  const scope={domain:'resources',countryId:'USA',sessionId:session.sessionId};
  checkpoints.begin({...scope,executionId:'SAVE-RECOVERY-1',targetTurn:5});
  const key=checkpoints.idempotencyKey({...scope,executionId:'SAVE-RECOVERY-1',operationId:'MINE_OUTPUT'}).key;
  checkpoints.reserveMutation({...scope,executionId:'SAVE-RECOVERY-1',operationId:'MINE_OUTPUT',key});
  const saved=sim.saveState();
  assert.equal(saved.worldState.simulation.economyPhaseArchitectureV1.checkpoints[
    'resources|USA|'+encodeURIComponent(session.sessionId)].status,'RUNNING');
  state.simulation.turn=99;
  sim.loadState(saved);
  const restored=checkpoints.get(scope);
  assert.equal(restored.checkpoint.status,'RUNNING');
  assert.equal(restored.checkpoint.pendingElapsedDays,5);
  assert.equal(checkpoints.reserveMutation({...scope,executionId:'SAVE-RECOVERY-1',operationId:'MINE_OUTPUT',key}).status,'RECONCILIATION_REQUIRED');
  assert.equal(sim.diagnostics().lastLoadIntegrity,'VERIFIED');
});

test('checkpoint foundation preserves player-country and active-session identity and keeps Food disabled',()=>{
  const {sandbox}=makeSandbox();
  loadScript('omega_simulation_runtime.js',sandbox);
  const sim=sandbox.Omega.Simulation,session=sim.createSession({playerCountryId:'USA'});
  const checkpoints=sandbox.Omega.EconomyPhaseCheckpoints;
  assert.equal(checkpoints.begin({domain:'resources',countryId:'CAN',sessionId:session.sessionId,
    executionId:'WRONG-COUNTRY',targetTurn:1}).reason,'PLAYER_SESSION_IDENTITY_MISMATCH');
  assert.equal(checkpoints.begin({domain:'resources',countryId:'USA',sessionId:'OLD-SESSION',
    executionId:'OLD-SESSION',targetTurn:1}).reason,'PLAYER_SESSION_IDENTITY_MISMATCH');
  assert.equal(checkpoints.begin({domain:'food',countryId:'USA',sessionId:session.sessionId,
    executionId:'FOOD-1',targetTurn:1}).reason,'DOMAIN_NOT_ENABLED');
});


test('simulation diagnostics measure each participant with bounded rolling samples',async()=>{
  const {sandbox,state}=makeSandbox();
  let now=100;
  sandbox.performance={now:()=>now};
  loadScript('omega_simulation_runtime.js',sandbox);
  sandbox.Omega.Simulation.configure({
    state,
    worldEngine:{setAuthoritativeState(){},processSimulationTick(){return{advanced:true};}}
  });
  const sim=sandbox.Omega.Simulation;
  sim.createSession({playerCountryId:'BANGLADESH'});
  let largePayloadReads=0;
  sim.registerTurnParticipant('test.timed-participant',async()=>{
    now+=12.5;
    const result={status:'COMPLETED',countryId:'BANGLADESH'};
    Object.defineProperty(result,'largePayload',{
      enumerable:true,
      get(){largePayloadReads+=1;return Array.from({length:2048},(_,index)=>({index}));}
    });
    return result;
  });
  const result=await sim.advance(1);
  assert.equal(result.steps,1);
  assert.equal(largePayloadReads,0,
    'participant diagnostics must not traverse/copy large result payloads already owned by authoritative ledgers');
  const diagnostics=sim.diagnostics();
  const timing=diagnostics.turnParticipants.find(row=>row.id==='test.timed-participant');
  assert.equal(timing.sampleCount,1);
  assert.equal(timing.rollingSampleCount,1);
  assert.equal(timing.lastDurationMs,12.5);
  assert.equal(timing.averageDurationMs,12.5);
  assert.equal(timing.maxDurationMs,12.5);
  assert.equal(timing.p95DurationMs,12.5);
  const participantResult=diagnostics.lastTurnParticipantResults.find(row=>row.id==='test.timed-participant');
  assert.equal(participantResult.durationMs,12.5);
  assert.deepEqual(JSON.parse(JSON.stringify(participantResult.result)),{
    status:'COMPLETED',countryId:'BANGLADESH'
  },'participant diagnostics should retain the stable scalar summary while omitting heavyweight payloads');
  assert.equal(state.simulation.participantTimings,undefined,
    'process-local timing samples must not create another durable save-state authority');
});
