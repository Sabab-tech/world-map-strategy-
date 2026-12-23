/* OMEGA WORLD SIMULATION SCHEDULER v1.0.0
 * One authoritative turn driver for player, active and global country work.
 * Existing country systems remain authoritative; no duplicate clock or economy.
 */
(function (g) {
  'use strict';
  const VERSION = '1.5.0';
  const LIMITS = Object.freeze({ MACRO_COUNTRIES_PER_TURN:8, ACTIVE_COUNTRIES_PER_TURN:4, CONSTRAINED_MACRO_COUNTRIES_PER_TURN:4, CONSTRAINED_ACTIVE_COUNTRIES_PER_TURN:2, MAX_COUNTRY_EVALUATIONS_PER_TURN:196, MAX_PLAYER_ACTION_LEDGER_ENTRIES:128, PLAYER_ACTION_TTL_TURNS:8, MAX_ACTIVE_COUNTRIES:48, ACTIVE_TTL_TURNS:30, MAX_EVENTS_PER_TURN:16, MAX_EVENT_QUEUE:256, MAX_SEEN_EVENT_IDS:512, MAX_QUEUED_DECISIONS_PER_COUNTRY:1, ROSTER_REFRESH_TURNS:30, COUNTRY_EVALUATIONS_PER_YIELD:2, COUNTRY_BATCH_BUDGET_MS:8, EVENT_BATCH_BUDGET_MS:6, MOBILE_TURN_BUDGET_MS:28, DESKTOP_TURN_BUDGET_MS:52 });
  if (g.Omega?.WorldSimulationScheduler?.VERSION === VERSION) return;
  const AI_BUDGET = Object.freeze({
    MOBILE_TARGET_FRACTION:0.45,DESKTOP_TARGET_FRACTION:0.55,
    MIN_EVALUATIONS_PER_TURN:1,COLD_START_COUNTRY_COST_MS:2,MIN_MEASURED_COUNTRY_COST_MS:0.5,EMA_ALPHA:0.25,SAMPLE_WINDOW:8,
    MOBILE_BLOCKING_PRESSURE_MS:8,DESKTOP_BLOCKING_PRESSURE_MS:14,LONG_TASK_PRESSURE_MS:50
  });
  const EVENT_PATTERN = /TRADE|DIPLOMAC|RELATION|FOREIGN|TREATY|WAR|SANCTION|EMBARGO|CONFLICT|BORDER|CRISIS|DISASTER|PROJECT|MILITARY|IMPORT|EXPORT|COVERT|ESPIONAGE|SABOTAGE|SETTLEMENT|PROPOSAL|NEGOTIAT|OFFER|LOAN|CREDIT|BANK|FINANCE|INVEST|ECONOMIC|FOREIGN_AID|ULTIMATUM|ATTACK|INVASION|MOBILIZATION|DEPLOYMENT/i;
  const ACTIVE_PROJECT_STATES = new Set(['UNDER_CONSTRUCTION','COMMISSIONING']);
  const ACTIVE_TRADE_STATES = new Set(['SENT','ACCEPTED','COUNTER_OFFERED','SETTLEMENT_PREPARING','PENDING_SETTLEMENT']);
  const PRIORITY = Object.freeze({WAR:100,ATTACK:98,INVASION:98,ULTIMATUM:97,CONFLICT:96,SANCTION:94,EMBARGO:94,CRISIS:90,TREATY:88,NEGOTIAT:86,DIPLOMAC:85,ALLIANCE:84,LOAN:82,CREDIT:81,BANK:80,FINANCE:80,FOREIGN_AID:80,PROPOSAL:78,OFFER:77,SETTLEMENT:75,TRADE:74,IMPORT:70,EXPORT:68,INVEST:66,MILITARY:64,RELATION:62,PROJECT:45,FOREIGN:40});
  const PLAYER_ACTION_EVENT_PATTERN = /WAR|SANCTION|EMBARGO|CONFLICT|ATTACK|INVASION|ULTIMATUM|MOBILIZATION|DEPLOYMENT|BORDER|TREATY|DIPLOMAC|ALLIANCE|NEGOTIAT|PROPOSAL|OFFER|LOAN|CREDIT|BANK|FINANCE|FOREIGN_AID|INVEST|TRADE|IMPORT|EXPORT|ECONOMIC/i;
  const eventQueue=[],seenEventIds=new Set(),seenOrder=[],eventHandlers=new Map(),countryHandlers=new Map();
  let eventStateOwner=null;
  let eventSequence=0,countryHandlerSequence=0,eventHandlerSequence=0,turnUnregister=null,ledgerUnsubscribe=null,installed=false,lastBatch=null,totalEvaluated=0,totalQueued=0,totalEvaluationErrors=0,totalYieldCount=0,eventOverflowCount=0,lastPlayerCountryId=null,cachedRoster=null,cachedRosterTurn=-1,rosterTask=null,inFlightTurn=null,inFlightTurnPromise=null,activeTask=null;
  const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
  const num=(v,fallback=0)=>{const n=Number(v);return Number.isFinite(n)?n:fallback;};
  const clone=(v,seen=new WeakMap())=>{if(v===null||typeof v!=='object')return v;if(seen.has(v))return seen.get(v);if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}const o={};seen.set(v,o);for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function')o[k]=clone(v[k],seen);return o;};
  const sim=()=>g.Omega?.Simulation||g.Omega?.SimulationRuntime||null;
  const state=()=>sim()?.world?.state||g.Game?.state||g.gameState||null;
  const turnOf=ctx=>Math.max(0,Math.floor(num(ctx?.turn??ctx?.event?.simulationTurn??state()?.simulation?.turn??sim()?.clock?.turn)));
  const clockNow=()=>{try{const n=Number(g.performance?.now?.());if(Number.isFinite(n))return n;}catch(_){}return Date.now();};
  const recordWorldSpan=(id,start,end,metadata)=>{
    const monitor=g.OmegaBootPerformanceMonitor;
    if(!monitor||typeof monitor.recordSpan!=='function')return null;
    try{return monitor.recordSpan('world-scheduler.'+id,start,end,metadata||{});}catch(_){return null;}
  };
  function constrainedDevice(){const nav=g.navigator||{},ua=String(nav.userAgent||'');return /Android|iPhone|iPad|Mobile/i.test(ua)||num(nav.deviceMemory,8)<=4||num(nav.hardwareConcurrency,8)<=4;}
  function yieldToBrowser(){
    totalYieldCount++;
    return new Promise(resolve=>{
      if(typeof g.requestIdleCallback==='function'){
        try{g.requestIdleCallback(()=>resolve(),{timeout:80});return;}catch(_){}
      }
      if(typeof g.setTimeout==='function'){g.setTimeout(resolve,0);return;}
      Promise.resolve().then(resolve);
    });
  }
  function countryId(value){
    let raw=value;if(isObject(raw))raw=raw.countryCode||raw.iso2||raw.iso3||raw.countryId||raw.code||raw.id||raw.name;
    if(raw==null||String(raw).trim()==='')return null;const source=String(raw).trim();
    try{const p=g.OmegaCountryRuntimeData?.resolveCountry?.(source);if(p?.countryCode)return String(p.countryCode).toUpperCase();}catch(_){}
    const bridge=g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge;
    try{const p=bridge?.resolveCountry?.(source);if(p?.countryCode)return String(p.countryCode).toUpperCase();if(p?.raw?.countryCode)return String(p.raw.countryCode).toUpperCase();if(p?.id&&/^[A-Z]{2}$/.test(String(p.id).toUpperCase()))return String(p.id).toUpperCase();}catch(_){}
    const key=source.toUpperCase();return/^[A-Z]{2,3}$/.test(key)?key:null;
  }
  async function roster(options={}){
    const turn=Math.max(0,Math.floor(num(options.turn??state()?.simulation?.turn)));
    const refresh=options.force===true||!cachedRoster||turn-cachedRosterTurn>=LIMITS.ROSTER_REFRESH_TURNS;
    if(!refresh)return cachedRoster.slice();
    if(rosterTask)return rosterTask;
    let task;
    task=(async()=>{
      const rules=g.Omega?.OpponentCountryRules||g.OmegaOpponentCountryRules;let values=[];
      if(typeof rules?.listCountryIds==='function')try{const rows=await rules.listCountryIds();if(Array.isArray(rows))values=rows;}catch(_){}
      // The production country runtime must prove it loaded the canonical 197-country manifest.
      // Lightweight injected test adapters may omit diagnostics, but production must never
      // fall back to geography/profile identities that include territories.
      if(typeof rules?.diagnostics==='function'){
        let authority=null;try{authority=rules.diagnostics()?.countryRoster||null;}catch(_){}
        if(!authority||authority.status!=='VALIDATED'||Number(authority.playableCoreCount)!==197)return[];
      }
      const ids=[...new Set(values.map(countryId).filter(Boolean))].sort();
      if(!ids.length)return[];
      if(typeof rules?.diagnostics==='function'&&ids.length!==197)return[];
      cachedRoster=ids;cachedRosterTurn=turn;
      return ids;
    })().finally(()=>{if(rosterTask===task)rosterTask=null});
    rosterTask=task;
    return task;
  }
  function restoreEventState(meta){
    if(eventStateOwner===meta)return;
    eventQueue.length=0;seenEventIds.clear();seenOrder.length=0;
    for(const event of Array.isArray(meta.pendingEvents)?meta.pendingEvents.slice(0,LIMITS.MAX_EVENT_QUEUE):[]){
      if(event&&event.eventId&&event.eventType)eventQueue.push(clone(event));
    }
    eventQueue.sort((a,b)=>num(b.priority,eventPriority(b.eventType))-num(a.priority,eventPriority(a.eventType))||num(a.sequence)-num(b.sequence));
    for(const raw of (Array.isArray(meta.seenEventIds)?meta.seenEventIds:[]).slice(-LIMITS.MAX_SEEN_EVENT_IDS)){
      const key=String(raw||'');if(key&&!seenEventIds.has(key)){seenEventIds.add(key);seenOrder.push(key);}
    }
    eventSequence=Math.max(num(meta.eventSequence),...eventQueue.map(row=>num(row.sequence)),0);
    eventOverflowCount=num(meta.eventStats?.overflowed);eventStateOwner=meta;
  }
  function persistEventState(meta){
    if(!isObject(meta))return;
    meta.pendingEvents=eventQueue.slice(-LIMITS.MAX_EVENT_QUEUE).map(row=>clone(row));
    meta.seenEventIds=seenOrder.slice(-LIMITS.MAX_SEEN_EVENT_IDS);
    meta.eventSequence=eventSequence;
    if(!isObject(meta.eventStats))meta.eventStats={processed:0,overflowed:0};
    meta.eventStats.overflowed=eventOverflowCount;
  }
  function ensureMeta(root){
    if(!isObject(root.simulation))root.simulation={};let m=root.simulation.worldSimulationScheduler;
    if(!isObject(m)||Number(m.schemaVersion)!==1){
      m={schemaVersion:1,macroCursor:0,rosterSignature:null,rosterCount:0,rosterRefreshedTurn:-1,
        bootstrapComplete:false,activeCountries:{},lastProcessedTurn:{},lastSuccessfulTurn:{},
        counters:{player:0,active:0,macro:0,skipped:0},pendingEvents:[],seenEventIds:[],eventSequence:0,
        playerActionLedger:[],playerActionSequence:0,eventStats:{processed:0,overflowed:0}};
      root.simulation.worldSimulationScheduler=m;
    }
    if(!isObject(m.activeCountries))m.activeCountries={};
    if(!isObject(m.lastProcessedTurn))m.lastProcessedTurn={};
    if(!isObject(m.lastSuccessfulTurn))m.lastSuccessfulTurn={};
    if(!isObject(m.counters))m.counters={player:0,active:0,macro:0,skipped:0};
    if(!Array.isArray(m.pendingEvents))m.pendingEvents=[];
    if(!Array.isArray(m.seenEventIds))m.seenEventIds=[];
    if(!Array.isArray(m.playerActionLedger))m.playerActionLedger=[];
    if(!Number.isFinite(Number(m.playerActionSequence)))m.playerActionSequence=0;
    if(!isObject(m.eventStats))m.eventStats={processed:0,overflowed:0};
    if(!isObject(m.evaluationPerformanceV1))m.evaluationPerformanceV1={schemaVersion:1,profiles:{}};
    if(!isObject(m.evaluationPerformanceV1.profiles))m.evaluationPerformanceV1.profiles={};
    restoreEventState(m);return m;
  }
  function currentPlayerCountry(root=state()){
    const simRuntime=sim();
    const candidates=[root?.simulation?.session?.playerCountryId,root?.simulation?.playerCountryId,
      root?.playerCountryId,simRuntime?.getPlayerCountryId?.(),
      g.Game?.playerCountryId,g.Game?.playerCountryCode,g.Game?.playerCountry,g.Game?.currentActiveCountry,
      g.CountryIOS?.activeCountry,g.OmegaCabinetUI?.activeCountry,g.currentActiveCountry,g.playerCountry,
      g.OMEGA_PLAYER_COUNTRY_ID];
    for(const raw of candidates){const id=countryId(raw);if(id)return id;}
    return null;
  }
  function classifyPlayerAction(actionType){
    const type=String(actionType||'').trim().toUpperCase();
    if(!type||!PLAYER_ACTION_EVENT_PATTERN.test(type))return null;
    if(/WAR|SANCTION|EMBARGO|CONFLICT|ATTACK|INVASION|ULTIMATUM|BLOCKADE|BORDER/.test(type))
      return{category:'SECURITY',priority:200};
    if(/MILITARY|DEFENSE|DEPLOYMENT|MOBILIZATION|FORCE_STRUCTURE|ARMED/.test(type))
      return{category:'MILITARY',priority:190};
    if(/DIPLOMAC|TREATY|ALLIANCE|NEGOTIAT|RELATION.*(REQUEST|OFFER|PROPOSAL)/.test(type))
      return{category:'DIPLOMACY',priority:185};
    if(/LOAN|CREDIT|BANK|FINANCE|DEBT|FOREIGN_AID|FINANCIAL_ASSISTANCE/.test(type))
      return{category:'FINANCE',priority:175};
    if(/TRADE|IMPORT|EXPORT|PROPOSAL|OFFER|CONTRACT/.test(type))
      return{category:'TRADE',priority:170};
    if(/INVEST|ECONOMIC|ECONOM|RESOURCE|ENERGY|INDUSTRY/.test(type))
      return{category:'ECONOMIC',priority:160};
    return{category:'FOREIGN_ACTION',priority:150};
  }
  function prunePlayerActionLedger(meta,turn,known){
    if(!Array.isArray(meta.playerActionLedger))meta.playerActionLedger=[];
    const rows=meta.playerActionLedger.filter(row=>{
      const target=countryId(row?.targetCountryId);
      if(!target||target===currentPlayerCountry())return false;
      if(known instanceof Set&&!known.has(target))return false;
      const expiry=num(row?.expiresAtTurn,-1);
      if(String(row?.status||'PENDING').toUpperCase()==='PENDING')return expiry>=turn;
      return turn-num(row?.resolvedAtTurn??row?.lastActivityTurn,turn)<=16;
    });
    meta.playerActionLedger=rows.slice(-LIMITS.MAX_PLAYER_ACTION_LEDGER_ENTRIES);
    return meta.playerActionLedger;
  }
  function recordPlayerAction(targetValue,actionType,options={}){
    const root=state();
    if(!isObject(root))return{status:'SKIPPED',reason:'WORLD_STATE_UNAVAILABLE'};
    const meta=ensureMeta(root),source=countryId(options.sourceCountryId||options.actorCountryId||options.countryId);
    const player=currentPlayerCountry(root),target=countryId(targetValue);
    if(!player||!source||source!==player)return{status:'BLOCKED',reason:'PLAYER_ACTION_SOURCE_NOT_PLAYER_CONTROLLED'};
    if(!target||target===player)return{status:'BLOCKED',reason:'PLAYER_ACTION_TARGET_INVALID'};
    if(cachedRoster&&cachedRoster.length&&!cachedRoster.includes(target))
      return{status:'BLOCKED',reason:'PLAYER_ACTION_TARGET_OUTSIDE_GAME_ROSTER',targetCountryId:target};
    const type=String(options.eventType||actionType||'').trim().toUpperCase();
    const classification=classifyPlayerAction(type);
    if(!classification)return{status:'IGNORED',reason:'PLAYER_ACTION_TYPE_NOT_PRIORITIZED',targetCountryId:target};
    const turn=Math.max(0,Math.floor(num(options.turn??root.simulation?.turn)));
    const ttlTurns=Math.max(1,Math.min(30,Math.floor(num(options.ttlTurns,LIMITS.PLAYER_ACTION_TTL_TURNS))));
    const baseActionId=String(options.actionId||options.eventId||options.correlationId||
      ('PLAYER-ACTION-'+turn+'-'+target+'-'+type)).trim();
    const actionId=baseActionId+'::'+target;
    const priority=Math.max(classification.priority,Math.min(200,num(options.priority,classification.priority)));
    let row=meta.playerActionLedger.find(item=>item.actionId===actionId);
    const wasExisting=!!row;
    if(!row){
      meta.playerActionSequence=Math.max(0,Math.floor(num(meta.playerActionSequence)))+1;
      row={actionId,targetCountryId:target,sourceCountryId:player,actionType:type,category:classification.category,
        priority,requestedTurn:turn,lastActivityTurn:turn,expiresAtTurn:turn+ttlTurns,status:'PENDING',
        sourceMinistryId:options.sourceMinistryId||null,eventId:options.eventId||null,
        correlationId:options.correlationId||null,sequence:meta.playerActionSequence};
      meta.playerActionLedger.push(row);
    }else{
      row.targetCountryId=target;row.sourceCountryId=player;row.actionType=type;row.category=classification.category;
      row.priority=Math.max(num(row.priority),priority);row.lastActivityTurn=turn;
      row.expiresAtTurn=Math.max(num(row.expiresAtTurn),turn+ttlTurns);row.status='PENDING';
      row.sourceMinistryId=options.sourceMinistryId||row.sourceMinistryId||null;
      row.eventId=options.eventId||row.eventId||null;row.correlationId=options.correlationId||row.correlationId||null;
    }
    if(meta.playerActionLedger.length>LIMITS.MAX_PLAYER_ACTION_LEDGER_ENTRIES){
      const removable=meta.playerActionLedger.findIndex(item=>String(item.status||'PENDING').toUpperCase()!=='PENDING');
      const dropIndex=removable>=0?removable:meta.playerActionLedger.reduce((lowest,item,index,all)=>
        num(item.priority)<num(all[lowest]?.priority)?index:lowest,0);
      if(meta.playerActionLedger[dropIndex]?.actionId!==actionId)meta.playerActionLedger.splice(dropIndex,1);
      else meta.playerActionLedger.splice(0,1);
    }
    const activated=activateCountry(target,{turn,reason:'PLAYER_ACTION_'+classification.category,priority,
      ttlTurns:Math.max(1,row.expiresAtTurn-turn)});
    try{(g.Omega?.OpponentCountryRules||g.OmegaOpponentCountryRules)?.markDirty?.(target,
      ['PLAYER_ACTION',classification.category,type],type);}catch(_){}
    return{status:wasExisting?'REFRESHED':'RECORDED',actionId,targetCountryId:target,sourceCountryId:player,
      category:classification.category,priority,expiresAtTurn:row.expiresAtTurn,activation:activated};
  }
  function resolvePlayerAction(actionId,outcome='COMPLETED'){
    const root=state();if(!isObject(root))return{status:'SKIPPED',reason:'WORLD_STATE_UNAVAILABLE'};
    const meta=ensureMeta(root),key=String(actionId||'').trim();
    if(!key)return{status:'SKIPPED',reason:'PLAYER_ACTION_ID_REQUIRED'};
    const turn=Math.max(0,Math.floor(num(root.simulation?.turn)));
    const rows=meta.playerActionLedger.filter(row=>row.actionId===key||row.actionId.startsWith(key+'::'));
    if(!rows.length)return{status:'NOT_FOUND',actionId:key};
    for(const row of rows){row.status=String(outcome||'COMPLETED').toUpperCase();row.resolvedAtTurn=turn;}
    for(const target of new Set(rows.map(row=>row.targetCountryId))){
      const hasPending=meta.playerActionLedger.some(row=>row.targetCountryId===target&&row.status==='PENDING'&&num(row.expiresAtTurn,-1)>=turn);
      const active=meta.activeCountries[target];
      if(!hasPending&&active&&String(active.reason||'').startsWith('PLAYER_ACTION_')){
        active.reason='PLAYER_ACTION_RESOLVED';active.priority=Math.min(num(active.priority),100);
        active.expiresAtTurn=Math.min(num(active.expiresAtTurn),turn+1);
      }
    }
    prunePlayerActionLedger(meta,turn);
    return{status:'RESOLVED',actionId:key,outcome:String(outcome||'COMPLETED').toUpperCase(),resolvedCount:rows.length};
  }
  function recordPlayerActionsFromEvent(event,root,meta,turn){
    const classification=classifyPlayerAction(event?.eventType);
    if(!classification)return[];
    const payload=event.payload||{},player=currentPlayerCountry(root);
    const actor=countryId(payload.actorCountryId||payload.initiatorCountryId||payload.requestorCountryId||
      payload.requesterCountryId||payload.senderCountryId||payload.countryId||payload.sourceCountryId);
    if(!player||actor!==player)return[];
    const targets=new Set();
    for(const field of ['targetCountryId','counterpartyCountryId','partnerCountryId','recipientCountryId','opponentCountryId',
      'destinationCountryId','toCountryId','attackerCountryId','defenderCountryId','aggressorCountryId','victimCountryId']){
      const id=countryId(payload[field]);if(id&&id!==player)targets.add(id);
    }
    if(payload.buyerCountryId&&payload.sellerCountryId){
      const buyer=countryId(payload.buyerCountryId),seller=countryId(payload.sellerCountryId);
      if(buyer===player&&seller&&seller!==player)targets.add(seller);
      if(seller===player&&buyer&&buyer!==player)targets.add(buyer);
    }
    for(const rawId of payload.affectedCountryIds||[]){const id=countryId(rawId);if(id&&id!==player)targets.add(id);}
    const actionId=payload.actionId||payload.proposalId||payload.negotiationId||payload.requestId||payload.loanApplicationId||
      payload.decisionId||event.correlationId||event.causationId||event.eventId;
    const recorded=[];
    for(const target of targets){
      const result=recordPlayerAction(target,event.eventType,{
        sourceCountryId:actor,eventType:event.eventType,actionId,
        eventId:event.eventId,correlationId:payload.correlationId||event.correlationId||null,
        sourceMinistryId:event.sourceMinistryId||null,turn,ttlTurns:payload.priorityTtlTurns
      });
      if(result.status==='RECORDED'||result.status==='REFRESHED')recorded.push(result);
    }
    if(recorded.length)event.priority=Math.max(num(event.priority),classification.priority);
    return recorded;
  }
  function eventPriority(type){const t=String(type||'').toUpperCase();for(const k of Object.keys(PRIORITY))if(t.includes(k))return PRIORITY[k];return 20;}
  function activateCountry(value,options={}){
    const id=countryId(value),root=state();if(!id)return{status:'SKIPPED',reason:'COUNTRY_ID_INVALID'};if(!root)return{status:'SKIPPED',reason:'WORLD_STATE_UNAVAILABLE'};
    const turn=Math.max(0,Math.floor(num(options.turn??root.simulation?.turn))),m=ensureMeta(root);
    if(id===(currentPlayerCountry(root)||lastPlayerCountryId))return{status:'SKIPPED',reason:'PLAYER_COUNTRY_USES_DETAILED_RUNTIME'};
    const old=m.activeCountries[id],priority=Math.max(0,Math.min(200,num(options.priority,eventPriority(options.reason)))),expiry=turn+Math.max(1,Math.min(120,Math.floor(num(options.ttlTurns,LIMITS.ACTIVE_TTL_TURNS))));
    if(old){old.reason=String(options.reason||old.reason||'ACTIVE_RELATION');old.priority=Math.max(num(old.priority),priority);old.expiresAtTurn=Math.max(num(old.expiresAtTurn),expiry);old.lastActivatedTurn=turn;return{status:'REFRESHED',countryId:id,expiresAtTurn:old.expiresAtTurn};}
    const rows=Object.entries(m.activeCountries);if(rows.length>=LIMITS.MAX_ACTIVE_COUNTRIES){rows.sort((a,b)=>num(a[1]?.priority)-num(b[1]?.priority)||num(a[1]?.expiresAtTurn)-num(b[1]?.expiresAtTurn)||num(a[1]?.lastActivatedTurn)-num(b[1]?.lastActivatedTurn)||a[0].localeCompare(b[0]));if(rows[0]&&num(rows[0][1]?.priority)>priority)return{status:'DROPPED',reason:'ACTIVE_COUNTRY_CAPACITY',countryId:id};if(rows[0])delete m.activeCountries[rows[0][0]];}
    m.activeCountries[id]={countryId:id,reason:String(options.reason||'ACTIVE_RELATION'),priority,activatedTurn:turn,lastActivatedTurn:turn,expiresAtTurn:expiry,lastProcessedTurn:null};return{status:'ACTIVATED',countryId:id,expiresAtTurn:expiry};
  }
  function deactivateCountry(value){const id=countryId(value),root=state();if(!id||!root)return false;const m=ensureMeta(root);if(!m.activeCountries[id])return false;delete m.activeCountries[id];return true;}
  function keyFor(root,cid){if(!isObject(root))return null;if(Object.prototype.hasOwnProperty.call(root,cid))return cid;return Object.keys(root).find(k=>String(k).toUpperCase()===cid)||null;}
  function busyReason(root,cid){
    const pk=keyFor(root.projects,cid),projects=pk&&Array.isArray(root.projects[pk]?.registry)?root.projects[pk].registry:[];
    if(projects.some(p=>p?.autonomy&&ACTIVE_PROJECT_STATES.has(String(p.status||'').toUpperCase())))return'ACTIVE_PROJECT';
    const mk=keyFor(root.military,cid),training=mk&&Array.isArray(root.military[mk]?.trainingQueue)?root.military[mk].trainingQueue:[];
    if(training.some(x=>String(x?.status||'').toUpperCase()==='IN_TRAINING'))return'MILITARY_TRAINING';
    const tk=keyFor(root.trade,cid),requests=tk&&Array.isArray(root.trade[tk]?.importRequests)?root.trade[tk].importRequests:[];
    if(requests.some(x=>ACTIVE_TRADE_STATES.has(String(x?.status||'').toUpperCase())))return'ACTIVE_TRADE';return null;
  }
  function bucket(root,cid){if(!isObject(root))return null;if(isObject(root[cid]))return root[cid];const k=keyFor(root,cid);return k?root[k]:null;}
  function bootstrap(root,turn,ids){
    const m=ensureMeta(root);if(m.bootstrapComplete)return;const known=new Set(ids);
    const scan=(source,test,reason,priority)=>{if(!isObject(source))return;for(const raw of Object.keys(source)){const cid=countryId(raw);if(cid&&known.has(cid)&&test(source[raw]))activateCountry(cid,{turn,reason,priority});}};
    scan(root.projects,row=>Array.isArray(row?.registry)&&row.registry.some(p=>p?.autonomy&&ACTIVE_PROJECT_STATES.has(String(p.status||'').toUpperCase())),'EXISTING_AUTONOMOUS_PROJECT',45);
    scan(root.military,row=>Array.isArray(row?.trainingQueue)&&row.trainingQueue.some(x=>String(x?.status||'').toUpperCase()==='IN_TRAINING'),'EXISTING_MILITARY_TRAINING',55);
    scan(root.trade,row=>Array.isArray(row?.importRequests)&&row.importRequests.some(x=>ACTIVE_TRADE_STATES.has(String(x?.status||'').toUpperCase())),'EXISTING_TRADE_REQUEST',65);
    const player=countryId(root.simulation?.session?.playerCountryId||root.playerCountryId),relations=bucket(root.foreign,player)?.relations||bucket(root.relations,player);
    if(isObject(relations))for(const[raw,row]of Object.entries(relations)){const cid=countryId(raw);if(!cid||!known.has(cid))continue;const war=row?.war_state===true||String(row?.status||'').toUpperCase()==='WAR',sanctions=row?.sanctions===true,agreement=row?.trade_agreement===true;if(war||sanctions||agreement)activateCountry(cid,{turn,reason:war?'PLAYER_WAR_RELATION':sanctions?'PLAYER_SANCTION_RELATION':'PLAYER_ACTIVE_TRADE_RELATION',priority:war?100:sanctions?90:65});}
    m.bootstrapComplete=true;m.bootstrapTurn=turn;
  }
  function compactEvent(raw){
    const detail=raw?.detail||raw||{},payload=detail?.payload||detail?.detail||detail||{};
    const type=String(detail?.eventType||raw?.type||payload?.eventType||'').trim().toUpperCase(),sequence=++eventSequence;
    const actor=countryId(detail?.actorCountryId||detail?.initiatorCountryId||detail?.countryId||
      raw?.countryId||payload?.actorCountryId||payload?.initiatorCountryId||payload?.countryId);
    const row={eventId:String(detail?.eventId||payload?.eventId||payload?.commandId||payload?.correlationId||('WSE-'+sequence)),
      eventType:type,simulationTurn:num(detail?.simulationTurn??payload?.simulationTurn??state()?.simulation?.turn),
      priority:eventPriority(type),sequence,sourceMinistryId:detail?.sourceMinistryId||raw?.sourceMinistryId||null,
      correlationId:detail?.correlationId||payload?.correlationId||null,payload:{}};
    for(const key of ['countryId','sourceCountryId','destinationCountryId','targetCountryId','buyerCountryId','sellerCountryId',
      'actorCountryId','initiatorCountryId','requestorCountryId','requesterCountryId','senderCountryId','counterpartyCountryId',
      'partnerCountryId','opponentCountryId','attackerCountryId','defenderCountryId','aggressorCountryId','victimCountryId',
      'fromCountryId','toCountryId','recipientCountryId','ownerCountryId','decisionId','actionId','requestId','proposalId',
      'negotiationId','loanApplicationId','projectId','treatyId','agreementId','status','reason','priorityTtlTurns'])
      if(payload?.[key]!==undefined)row.payload[key]=payload[key];
    if(actor)row.payload.actorCountryId=actor;
    if(Array.isArray(payload?.affectedCountryIds))row.payload.affectedCountryIds=payload.affectedCountryIds.slice(0,16);
    return row;
  }
  function rememberEvent(key){
    if(seenEventIds.has(key))return false;seenEventIds.add(key);seenOrder.push(key);
    if(seenOrder.length>LIMITS.MAX_SEEN_EVENT_IDS){const old=seenOrder.shift();seenEventIds.delete(old);}
    return true;
  }
  function enqueueEvent(raw){
    const root=state(),meta=root?ensureMeta(root):null;
    const event=compactEvent(raw);
    if(!event.eventType||!EVENT_PATTERN.test(event.eventType)||event.eventType==='OMEGA_SIMULATION_TURN_COMMITTED')
      return{status:'IGNORED',reason:'EVENT_NOT_WORLD_ACTIVATING'};
    const key=event.eventType+'::'+event.eventId;
    if(seenEventIds.has(key))return{status:'DUPLICATE',eventId:event.eventId};
    const turn=Math.max(event.simulationTurn,num(root?.simulation?.turn));
    const playerActionTargets=recordPlayerActionsFromEvent(event,root,meta,turn);
    const ids=new Set();
    for(const field of ['countryId','sourceCountryId','destinationCountryId','targetCountryId','buyerCountryId','sellerCountryId',
      'actorCountryId','initiatorCountryId','requestorCountryId','requesterCountryId','senderCountryId','counterpartyCountryId',
      'partnerCountryId','opponentCountryId','attackerCountryId','defenderCountryId','aggressorCountryId','victimCountryId',
      'fromCountryId','toCountryId','recipientCountryId','ownerCountryId']){
      const cid=countryId(event.payload[field]);if(cid)ids.add(cid);
    }
    for(const rawId of event.payload.affectedCountryIds||[]){const cid=countryId(rawId);if(cid)ids.add(cid);}
    if(eventQueue.length>=LIMITS.MAX_EVENT_QUEUE){
      const lowest=eventQueue[eventQueue.length-1],lowestPriority=num(lowest?.priority,eventPriority(lowest?.eventType));
      if(lowestPriority>event.priority){eventOverflowCount++;if(meta)persistEventState(meta);return{status:'DROPPED',reason:'EVENT_QUEUE_PRIORITY_CAPACITY',eventId:event.eventId};}
      const lowestIndex=eventQueue.findIndex(row=>num(row?.priority,eventPriority(row?.eventType))===lowestPriority);
      if(lowestIndex>=0)eventQueue.splice(lowestIndex,1);
      eventOverflowCount++;
    }
    const insertAt=eventQueue.findIndex(row=>num(row?.priority,eventPriority(row?.eventType))<event.priority);
    if(insertAt<0)eventQueue.push(event);else eventQueue.splice(insertAt,0,event);
    rememberEvent(key);
    for(const cid of ids){
      activateCountry(cid,{turn,reason:event.eventType,priority:event.priority});
      if(cid!==currentPlayerCountry(root))try{(g.Omega?.OpponentCountryRules||g.OmegaOpponentCountryRules)?.markDirty?.(cid,
        playerActionTargets.some(row=>row.targetCountryId===cid)?['PLAYER_ACTION','WORLD_EVENT',event.eventType]:['WORLD_EVENT',event.eventType],event.eventType);}catch(_){}
    }
    if(meta)persistEventState(meta);
    return{status:'QUEUED',eventId:event.eventId,priority:event.priority,activatedCountryIds:[...ids]};
  }
  function registerCountryHandler(id,handler,options={}){
    const key=String(id||'').trim();if(!key||typeof handler!=='function')throw new Error('WORLD_SIM_COUNTRY_HANDLER_INVALID');
    const old=countryHandlers.get(key),entry={id:key,handler,tiers:new Set((Array.isArray(options.tiers)?options.tiers:['PLAYER','ACTIVE']).map(x=>String(x).toUpperCase())),priority:num(options.priority),sequence:old?.sequence??(++countryHandlerSequence)};
    countryHandlers.set(key,entry);return()=>{if(countryHandlers.get(key)===entry)countryHandlers.delete(key);};
  }
  function registerEventHandler(eventType,id,handler,options={}){
    const type=String(eventType||'').trim().toUpperCase(),key=String(id||'').trim();if(!type||!key||typeof handler!=='function')throw new Error('WORLD_SIM_EVENT_HANDLER_INVALID');
    const mapKey=type+'::'+key,old=eventHandlers.get(mapKey),entry={id:key,eventType:type,handler,priority:num(options.priority),sequence:old?.sequence??(++eventHandlerSequence)};
    eventHandlers.set(mapKey,entry);return()=>{if(eventHandlers.get(mapKey)===entry)eventHandlers.delete(mapKey);};
  }
  async function processEvents(ctx,meta){
    const done=[],startedAt=clockNow(),count=Math.min(eventQueue.length,LIMITS.MAX_EVENTS_PER_TURN);
    while(done.length<count&&(done.length===0||clockNow()-startedAt<LIMITS.EVENT_BATCH_BUDGET_MS)){
      const event=eventQueue.shift();if(!event)break;
      const handlers=[...eventHandlers.values()].filter(row=>row.eventType===event.eventType||row.eventType==='*')
        .sort((a,b)=>a.priority-b.priority||a.sequence-b.sequence);
      for(const handler of handlers)if(eventHandlers.get(handler.eventType+'::'+handler.id)===handler){
        const handlerStartedAt=clockNow();
        let status='COMPLETED',error=null;
        activeTask={kind:'EVENT_HANDLER',id:handler.id,eventType:event.eventType,turn:ctx.turn,startedAt:handlerStartedAt};
        try{await handler.handler(clone(event),ctx);}catch(e){totalEvaluationErrors++;status='FAILED';error=String(e?.message||e);}
        finally{activeTask=null;}
        const handlerEndedAt=clockNow();
        const metrics=recordWorldSpan('event.'+handler.eventType+'.'+handler.id,handlerStartedAt,handlerEndedAt,
          {turn:ctx.turn,eventType:event.eventType,status});
      }
      done.push({eventId:event.eventId,eventType:event.eventType,priority:event.priority});
      persistEventState(meta);
    }
    if(!isObject(meta.eventStats))meta.eventStats={processed:0,overflowed:0};
    meta.eventStats.processed=num(meta.eventStats.processed)+done.length;
    meta.eventStats.overflowed=eventOverflowCount;persistEventState(meta);return done;
  }
  async function runHandlers(cid,tier,ctx){
    const rows=[...countryHandlers.values()].filter(x=>x.tiers.has(tier)).sort((a,b)=>a.priority-b.priority||a.sequence-b.sequence),out=[];
    let sliceStartedAt=clockNow();
    for(const h of rows){
      if(countryHandlers.get(h.id)!==h)continue;
      const handlerStartedAt=clockNow();
      let result=null,status='COMPLETED',error=null;
      activeTask={kind:'COUNTRY_HANDLER',id:h.id,countryId:cid,tier,turn:ctx.turn,startedAt:handlerStartedAt};
      try{result=await h.handler(cid,{...ctx,countryId:cid,tier,state:state(),simulation:sim()});}
      catch(e){totalEvaluationErrors++;status='FAILED';error=String(e?.message||e);}
      finally{activeTask=null;}
      const handlerEndedAt=clockNow();
      const metrics=recordWorldSpan('handler.'+tier+'.'+h.id,handlerStartedAt,handlerEndedAt,
        {turn:ctx.turn,countryId:cid,tier,status});
      out.push({id:h.id,status,result:status==='COMPLETED'?result:null,
        durationMs:metrics?.durationMs??Number((handlerEndedAt-handlerStartedAt).toFixed(2)),
        mainThreadBlockingMs:Number.isFinite(metrics?.mainThreadBlockingMs)?metrics.mainThreadBlockingMs:null,
        longTaskCount:Number.isFinite(metrics?.longTaskCount)?metrics.longTaskCount:null,
        maxLongTaskMs:Number.isFinite(metrics?.maxLongTaskMs)?metrics.maxLongTaskMs:null,
        error});
      if(clockNow()-sliceStartedAt>=LIMITS.COUNTRY_BATCH_BUDGET_MS){await yieldToBrowser();sliceStartedAt=clockNow();}
    }
    return out;
  }
  function recordEvaluationSample(meta,profileName,tier,result,turn){
    const duration=Number(result?.durationMs);
    if(!Number.isFinite(duration)||duration<0)return;
    const root=meta.evaluationPerformanceV1;
    if(!isObject(root.profiles))root.profiles={};
    const profileKey=profileName==='CONSTRAINED'?'CONSTRAINED':'STANDARD';
    const previous=root.profiles[profileKey]||{};
    const samples=Array.isArray(previous.recentSamples)?previous.recentSamples.slice(-AI_BUDGET.SAMPLE_WINDOW+1):[];
    const blocking=Number(result?.mainThreadBlockingMs);
    const maxLongTask=Number(result?.maxLongTaskMs);
    const longTasks=Number(result?.longTaskCount);
    const sample={durationMs:Number(duration.toFixed(2)),
      mainThreadBlockingMs:Number.isFinite(blocking)&&blocking>=0?Number(blocking.toFixed(2)):null,
      longTaskCount:Number.isFinite(longTasks)&&longTasks>=0?longTasks:null,
      maxLongTaskMs:Number.isFinite(maxLongTask)&&maxLongTask>=0?Number(maxLongTask.toFixed(2)):null,
      tier:String(tier||'UNKNOWN'),turn:Math.max(0,Math.floor(num(turn)))};
    samples.push(sample);
    const alpha=AI_BUDGET.EMA_ALPHA,priorCount=Math.max(0,Math.floor(num(previous.sampleCount)));
    const averageDurationMs=priorCount>0
      ?num(previous.averageDurationMs)* (1-alpha)+duration*alpha:duration;
    const blockingSamples=samples.filter(row=>Number.isFinite(row.mainThreadBlockingMs));
    const longTaskSamples=samples.filter(row=>Number.isFinite(row.maxLongTaskMs));
    root.profiles[profileKey]={sampleCount:priorCount+1,averageDurationMs:Number(averageDurationMs.toFixed(2)),
      averageMainThreadBlockingMs:blockingSamples.length
        ?Number((blockingSamples.reduce((sum,row)=>sum+row.mainThreadBlockingMs,0)/blockingSamples.length).toFixed(2)):null,
      recentMaxLongTaskMs:longTaskSamples.length?Math.max(...longTaskSamples.map(row=>row.maxLongTaskMs)):0,
      lastDurationMs:sample.durationMs,lastMainThreadBlockingMs:sample.mainThreadBlockingMs,
      lastLongTaskCount:sample.longTaskCount,lastMaxLongTaskMs:sample.maxLongTaskMs,
      lastTier:sample.tier,lastSampleTurn:sample.turn,recentSamples:samples};
  }
  function combinedCountryWorkSample(handlers,result){
    const rows=(Array.isArray(handlers)?handlers:[]).concat([result||{}]);
    const durationMs=rows.reduce((total,row)=>total+Math.max(0,num(row?.durationMs)),0);
    const blocking=rows.map(row=>row?.mainThreadBlockingMs).filter(value=>typeof value==='number'&&Number.isFinite(value));
    const longTasks=rows.map(row=>row?.longTaskCount).filter(value=>typeof value==='number'&&Number.isFinite(value));
    const maxLongTasks=rows.map(row=>row?.maxLongTaskMs).filter(value=>typeof value==='number'&&Number.isFinite(value));
    return Object.assign({},result||{},{
      durationMs:Number(durationMs.toFixed(2)),
      mainThreadBlockingMs:blocking.length?Number(blocking.reduce((sum,value)=>sum+Math.max(0,value),0).toFixed(2)):null,
      longTaskCount:longTasks.length?longTasks.reduce((sum,value)=>sum+Math.max(0,value),0):null,
      maxLongTaskMs:maxLongTasks.length?Math.max(...maxLongTasks):null
    });
  }
  function adaptiveEvaluationLimits(meta,constrained,remainingTurnBudgetMs,activeCountryCapacity,macroCountryCapacity){
    const profileName=constrained?'CONSTRAINED':'STANDARD';
    const measured=meta.evaluationPerformanceV1?.profiles?.[profileName]||{};
    const baseActive=constrained?LIMITS.CONSTRAINED_ACTIVE_COUNTRIES_PER_TURN:LIMITS.ACTIVE_COUNTRIES_PER_TURN;
    const baseMacro=constrained?LIMITS.CONSTRAINED_MACRO_COUNTRIES_PER_TURN:LIMITS.MACRO_COUNTRIES_PER_TURN;
    const activeCapacity=Math.max(0,Math.min(baseActive,Math.floor(num(activeCountryCapacity))));
    const macroCapacity=Math.max(0,Math.min(LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN,Math.floor(num(macroCountryCapacity))));
    const totalCapacity=Math.min(LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN,activeCapacity+macroCapacity);
    const targetBudgetMs=Math.max(0,remainingTurnBudgetMs)*(constrained?AI_BUDGET.MOBILE_TARGET_FRACTION:AI_BUDGET.DESKTOP_TARGET_FRACTION);
    const sampleCount=Math.max(0,Math.floor(num(measured.sampleCount)));
    const averageDurationMs=Math.max(0,num(measured.averageDurationMs));
    const averageBlockingMs=Number.isFinite(Number(measured.averageMainThreadBlockingMs))
      ?Math.max(0,Number(measured.averageMainThreadBlockingMs)):0;
    const measuredCountryCostMs=Math.max(averageDurationMs,averageBlockingMs*1.5,AI_BUDGET.MIN_MEASURED_COUNTRY_COST_MS);
    const estimatedCountryCostMs=sampleCount>=2?measuredCountryCostMs:AI_BUDGET.COLD_START_COUNTRY_COST_MS;
    let evaluationLimit=0,reason='NO_REMAINING_TURN_BUDGET';
    if(targetBudgetMs>0&&totalCapacity>0){
      if(sampleCount>=2){
        evaluationLimit=Math.min(totalCapacity,Math.floor(targetBudgetMs/estimatedCountryCostMs));
        reason=evaluationLimit>baseActive+baseMacro?'MEASURED_COUNTRY_THROUGHPUT':'MEASURED_COUNTRY_WORK_BUDGET';
      }else{
        evaluationLimit=Math.min(totalCapacity,baseActive+baseMacro,Math.floor(targetBudgetMs/estimatedCountryCostMs));
        reason=evaluationLimit<baseActive+baseMacro?'COLD_START_BUDGET_GUARD':'COLD_START_BASELINE';
      }
      const blockingThreshold=constrained?AI_BUDGET.MOBILE_BLOCKING_PRESSURE_MS:AI_BUDGET.DESKTOP_BLOCKING_PRESSURE_MS;
      const longTaskPressure=num(measured.recentMaxLongTaskMs)>=AI_BUDGET.LONG_TASK_PRESSURE_MS;
      if(sampleCount>=2&&(averageBlockingMs>=blockingThreshold||longTaskPressure)){
        evaluationLimit=Math.min(evaluationLimit,constrained?2:4);
        reason='MAIN_THREAD_PRESSURE';
      }
    }
    evaluationLimit=Math.max(0,Math.min(totalCapacity,evaluationLimit));
    const activeLimit=Math.min(activeCapacity,evaluationLimit);
    const macroLimit=Math.min(macroCapacity,Math.max(0,evaluationLimit-activeLimit));
    return{profile:profileName,sampleCount,averageDurationMs:Number(averageDurationMs.toFixed(2)),
      averageMainThreadBlockingMs:averageBlockingMs?Number(averageBlockingMs.toFixed(2)):null,
      recentMaxLongTaskMs:num(measured.recentMaxLongTaskMs),remainingTurnBudgetMs:Number(Math.max(0,remainingTurnBudgetMs).toFixed(2)),
      targetBudgetMs:Number(targetBudgetMs.toFixed(2)),estimatedEvaluationCostMs:Number(estimatedCountryCostMs.toFixed(2)),
      evaluationLimit:activeLimit+macroLimit,activeLimit,macroLimit,
      activeCapacity,macroCapacity,totalCountryCapacity:totalCapacity,
      baseActiveLimit:baseActive,baseMacroLimit:baseMacro,maximumCountryEvaluations:LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN,reason};
  }
  async function evaluateOpponent(cid,turn,tier){
    const rules=g.Omega?.OpponentCountryRules||g.OmegaOpponentCountryRules;if(typeof rules?.evaluateCountry!=='function')return{status:'SKIPPED',reason:'OPPONENT_RULES_UNAVAILABLE'};
    const startedAt=clockNow();
    activeTask={kind:'OPPONENT_EVALUATION',countryId:cid,tier,turn,startedAt};
    try{const result=await rules.evaluateCountry(cid,turn);let queued=0;
      if(result?.status==='COMPLETE'&&typeof rules.queueDecision==='function'){const decisions=(Array.isArray(result.decisions)?result.decisions:[]).filter(row=>{const a=row?.selected?.action||row?.selectedActions?.[0];return!!a&&String(a).toUpperCase()!=='HOLD';}).sort((a,b)=>num(b?.priorityScore??b?.priority)-num(a?.priorityScore??a?.priority)||String(a?.decisionId||'').localeCompare(String(b?.decisionId||'')));
        for(const d of decisions.slice(0,LIMITS.MAX_QUEUED_DECISIONS_PER_COUNTRY))if(rules.queueDecision(d,turn))queued++;}
      const endedAt=clockNow();
      const metrics=recordWorldSpan('npc-evaluation.'+tier,startedAt,endedAt,{turn,countryId:cid,tier,status:result?.status||'UNKNOWN'});
      return{status:result?.status||'UNKNOWN',countryId:cid,tier,queued,decisionCount:result?.decisions?.length||0,
        durationMs:metrics?.durationMs??Number((endedAt-startedAt).toFixed(2)),
        mainThreadBlockingMs:Number.isFinite(metrics?.mainThreadBlockingMs)?metrics.mainThreadBlockingMs:null,
        longTaskCount:Number.isFinite(metrics?.longTaskCount)?metrics.longTaskCount:null,
        maxLongTaskMs:Number.isFinite(metrics?.maxLongTaskMs)?metrics.maxLongTaskMs:null};
    }catch(e){totalEvaluationErrors++;const endedAt=clockNow();
      const metrics=recordWorldSpan('npc-evaluation.'+tier,startedAt,endedAt,{turn,countryId:cid,tier,status:'ERROR'});
      return{status:'ERROR',countryId:cid,tier,error:String(e?.message||e),
        durationMs:metrics?.durationMs??Number((endedAt-startedAt).toFixed(2)),
        mainThreadBlockingMs:Number.isFinite(metrics?.mainThreadBlockingMs)?metrics.mainThreadBlockingMs:null};
    }finally{activeTask=null;}
  }
  function selectActive(meta,turn,player){
    const rows=[];for(const[cid,row]of Object.entries(meta.activeCountries)){
      if(cid===player){delete meta.activeCountries[cid];continue;}
      if(num(row?.expiresAtTurn,-1)<turn){delete meta.activeCountries[cid];continue;}
      if(num(meta.lastProcessedTurn[cid],-1)===turn)continue;
      rows.push({id:cid,row});
    }
    rows.sort((a,b)=>num(b.row?.priority)-num(a.row?.priority)||num(a.row?.lastProcessedTurn,-1)-num(b.row?.lastProcessedTurn,-1)||num(a.row?.lastActivatedTurn)-num(b.row?.lastActivatedTurn)||a.id.localeCompare(b.id));
    return rows.slice(0,LIMITS.ACTIVE_COUNTRIES_PER_TURN);
  }
  function selectMacro(ids,meta,turn,player,limit=LIMITS.MACRO_COUNTRIES_PER_TURN,activeCountryIds){
    if(!ids.length)return{selected:[],nextCursor:0,cursorAfterSelected:[]};
    const active=new Set(Array.isArray(activeCountryIds)?activeCountryIds:Object.keys(meta.activeCountries));
    let cursor=Math.max(0,Math.floor(num(meta.macroCursor)))%ids.length,scanned=0;
    const selected=[],cursorAfterSelected=[],selectedSet=new Set(active);
    const priorityByCountry=new Map();
    for(const[cid,row]of Object.entries(meta.activeCountries)){
      if(cid===player||selectedSet.has(cid)||num(row?.expiresAtTurn,-1)<turn||num(meta.lastProcessedTurn[cid],-1)===turn)continue;
      priorityByCountry.set(cid,{id:cid,priority:num(row?.priority),lastProcessedTurn:num(row?.lastProcessedTurn,-1),
        lastActivityTurn:num(row?.lastActivatedTurn),reason:row?.reason||'ACTIVE_COUNTRY'});
    }
    for(const action of meta.playerActionLedger||[]){
      const cid=countryId(action?.targetCountryId);
      if(!cid||cid===player||selectedSet.has(cid)||String(action?.status||'PENDING').toUpperCase()!=='PENDING'||
        num(action?.expiresAtTurn,-1)<turn||num(meta.lastProcessedTurn[cid],-1)===turn)continue;
      const old=priorityByCountry.get(cid);
      if(!old||num(action.priority)>old.priority)priorityByCountry.set(cid,{id:cid,priority:num(action.priority),
        lastProcessedTurn:num(meta.lastProcessedTurn[cid],-1),lastActivityTurn:num(action.lastActivityTurn),
        reason:'PLAYER_ACTION_'+String(action.category||'FOREIGN_ACTION')});
    }
    const prioritized=[...priorityByCountry.values()].sort((a,b)=>
      b.priority-a.priority||a.lastProcessedTurn-b.lastProcessedTurn||a.lastActivityTurn-b.lastActivityTurn||a.id.localeCompare(b.id));
    for(const row of prioritized){
      if(selected.length>=limit)break;
      if(!ids.includes(row.id))continue;
      selected.push(row.id);selectedSet.add(row.id);cursorAfterSelected.push(cursor);
    }
    while(scanned<ids.length&&selected.length<limit){
      const cid=ids[cursor];scanned++;cursor=(cursor+1)%ids.length;
      if(cid===player||selectedSet.has(cid)||num(meta.lastProcessedTurn[cid],-1)===turn)continue;
      selected.push(cid);selectedSet.add(cid);cursorAfterSelected.push(cursor);
    }
    return{selected,nextCursor:cursor,cursorAfterSelected};
  }
  async function processTurnInternal(ctx={}){
    const root=state();if(!isObject(root))return{status:'SKIPPED',reason:'WORLD_STATE_UNAVAILABLE'};
    const turn=turnOf(ctx),meta=ensureMeta(root),turnStartedAt=clockNow(),constrained=constrainedDevice();
    const turnBudgetMs=constrained?LIMITS.MOBILE_TURN_BUDGET_MS:LIMITS.DESKTOP_TURN_BUDGET_MS;
    if(num(meta.lastProcessedTurn.__SCHEDULER__,-1)===turn)return{status:'ALREADY_PROCESSED',turn,evaluated:0};
    let ids=await roster({turn});if(!ids.length)return{status:'WAITING',reason:'COUNTRY_ROSTER_UNAVAILABLE',turn,evaluated:0};
    const signature=ids.join('|');
    if(meta.rosterSignature!==signature){
      meta.rosterSignature=signature;meta.rosterCount=ids.length;
      meta.macroCursor=Math.max(0,Math.floor(num(meta.macroCursor)))%ids.length;meta.rosterRefreshedTurn=turn;
    }else if(turn-num(meta.rosterRefreshedTurn,turn)>=LIMITS.ROSTER_REFRESH_TURNS){
      ids=await roster();meta.rosterSignature=ids.join('|');meta.rosterCount=ids.length;
      meta.macroCursor=Math.max(0,Math.floor(num(meta.macroCursor)))%Math.max(1,ids.length);meta.rosterRefreshedTurn=turn;
    }
    const known=new Set(ids),candidates=[root.simulation?.session?.playerCountryId,ctx.playerCountryId,ctx.countryId,root.playerCountryId,sim()?.getPlayerCountryId?.()];
    let player=null;for(const raw of candidates){const id=countryId(raw);if(id&&known.has(id)){player=id;break;}}
    lastPlayerCountryId=player;
    if(!player)return{status:'WAITING',reason:'PLAYER_COUNTRY_REQUIRED',turn,rosterCount:ids.length,evaluated:0};
    for(const id of Object.keys(meta.activeCountries))if(!known.has(id))delete meta.activeCountries[id];
    bootstrap(root,turn,ids);
    prunePlayerActionLedger(meta,turn,known);
    for(const action of meta.playerActionLedger){
      if(String(action.status||'PENDING').toUpperCase()!=='PENDING'||num(action.expiresAtTurn,-1)<turn)continue;
      const remainingTurns=Math.max(1,num(action.expiresAtTurn)-turn);
      activateCountry(action.targetCountryId,{turn,reason:'PLAYER_ACTION_'+String(action.category||'FOREIGN_ACTION'),
        priority:num(action.priority,150),ttlTurns:remainingTurns});
    }
    const base={turn,day:turn+1,playerCountryId:player,simulationDate:ctx.simulationDate||null,
      stepDurationMs:ctx.stepDurationMs||sim()?.clock?.stepDurationMs||null};
    const events=await processEvents(base,meta),playerHandlers=await runHandlers(player,'PLAYER',base);
    meta.lastProcessedTurn[player]=turn;meta.lastSuccessfulTurn[player]=turn;meta.counters.player=num(meta.counters.player)+1;
    const activeCandidates=selectActive(meta,turn,player);
    const macroCountryCapacity=Math.max(0,Math.min(LIMITS.MAX_COUNTRY_EVALUATIONS_PER_TURN,ids.length-1));
    const remainingTurnBudgetMs=Math.max(0,turnBudgetMs-(clockNow()-turnStartedAt));
    const adaptiveLimits=adaptiveEvaluationLimits(meta,constrained,remainingTurnBudgetMs,activeCandidates.length,macroCountryCapacity);
    const activeLimit=adaptiveLimits.activeLimit;
    const active=activeCandidates.slice(0,activeLimit),activeResults=[];let budgetExhausted=false;
    let estimatedCountryWorkCostMs=adaptiveLimits.estimatedEvaluationCostMs;
    const refreshCountryWorkCostEstimate=()=>{
      const latest=meta.evaluationPerformanceV1?.profiles?.[adaptiveLimits.profile]||{};
      const duration=Math.max(0,num(latest.averageDurationMs));
      const blocking=Number.isFinite(Number(latest.averageMainThreadBlockingMs))
        ?Math.max(0,Number(latest.averageMainThreadBlockingMs)):0;
      if(num(latest.sampleCount)>=1)estimatedCountryWorkCostMs=Math.max(duration,blocking*1.5,AI_BUDGET.MIN_MEASURED_COUNTRY_COST_MS);
    };
    const hasCountryWorkBudget=()=>clockNow()-turnStartedAt<turnBudgetMs&&
      clockNow()-turnStartedAt+estimatedCountryWorkCostMs<=turnBudgetMs;
    let evaluationsSinceYield=0,sliceStartedAt=clockNow();
    const yieldWithinBudget=async()=>{
      evaluationsSinceYield++;
      if(evaluationsSinceYield>=(constrained?1:LIMITS.COUNTRY_EVALUATIONS_PER_YIELD)||
        clockNow()-sliceStartedAt>=LIMITS.COUNTRY_BATCH_BUDGET_MS){
        evaluationsSinceYield=0;await yieldToBrowser();sliceStartedAt=clockNow();
      }
    };
    for(const item of active){
      if(!hasCountryWorkBudget()){budgetExhausted=true;break;}
      const handlers=await runHandlers(item.id,'ACTIVE',base),result=await evaluateOpponent(item.id,turn,'ACTIVE');
      recordEvaluationSample(meta,adaptiveLimits.profile,'ACTIVE',combinedCountryWorkSample(handlers,result),turn);
      refreshCountryWorkCostEstimate();
      activeResults.push({countryId:item.id,handlers,result});
      item.row.lastProcessedTurn=turn;item.row.lastEvaluationStatus=result.status;meta.lastProcessedTurn[item.id]=turn;
      if(result.status==='COMPLETE')meta.lastSuccessfulTurn[item.id]=turn;
      if(busyReason(root,item.id))item.row.expiresAtTurn=Math.max(num(item.row.expiresAtTurn),turn+LIMITS.ACTIVE_TTL_TURNS);
      await yieldWithinBudget();
    }
    meta.counters.active=num(meta.counters.active)+activeResults.length;
    const macroLimit=adaptiveLimits.macroLimit;
    const macro=selectMacro(ids,meta,turn,player,macroLimit,active.map(item=>item.id)),macroResults=[];
    if(!macro.selected.length)meta.macroCursor=macro.nextCursor;
    for(let index=0;index<macro.selected.length;index++){
      if(!hasCountryWorkBudget()){budgetExhausted=true;break;}
      const id=macro.selected[index],handlers=await runHandlers(id,'MACRO',base),result=await evaluateOpponent(id,turn,'MACRO');
      recordEvaluationSample(meta,adaptiveLimits.profile,'MACRO',combinedCountryWorkSample(handlers,result),turn);
      refreshCountryWorkCostEstimate();
      macroResults.push({countryId:id,handlers,result});
      meta.lastProcessedTurn[id]=turn;if(result.status==='COMPLETE')meta.lastSuccessfulTurn[id]=turn;
      meta.macroCursor=macro.cursorAfterSelected[index]??macro.nextCursor;
      await yieldWithinBudget();
    }
    if(macroResults.length===macro.selected.length&&!macro.selected.length)meta.macroCursor=macro.nextCursor;
    meta.counters.macro=num(meta.counters.macro)+macroResults.length;meta.lastProcessedTurn.__SCHEDULER__=turn;
    totalEvaluated+=activeResults.length+macroResults.length;
    totalQueued+=activeResults.reduce((sum,row)=>sum+num(row.result?.queued),0)+macroResults.reduce((sum,row)=>sum+num(row.result?.queued),0);
    persistEventState(meta);
    lastBatch={turn,playerCountryId:player,rosterCount:ids.length,activeCountryIds:activeResults.map(row=>row.countryId),
      macroCountryIds:macroResults.map(row=>row.countryId),eventCount:events.length,pendingEvents:eventQueue.length,
      errors:activeResults.concat(macroResults).filter(row=>row.result?.status==='ERROR').length,
      budgetMs:turnBudgetMs,elapsedMs:Number((clockNow()-turnStartedAt).toFixed(2)),budgetExhausted,
      deviceProfile:constrained?'CONSTRAINED':'STANDARD',adaptiveLimits:clone(adaptiveLimits)};
    return{status:'COMPLETED',turn,playerCountryId:player,rosterCount:ids.length,
      player:{countryId:player,handlers:playerHandlers.length},
      active:{selected:activeResults.length,results:activeResults},
      macro:{selected:macroResults.length,results:macroResults,cursor:meta.macroCursor},
      events:{processed:events.length,pending:eventQueue.length},
      budget:{profile:constrained?'CONSTRAINED':'STANDARD',budgetMs:turnBudgetMs,elapsedMs:lastBatch.elapsedMs,exhausted:budgetExhausted,
        adaptiveLimits:clone(adaptiveLimits)},
      limits:clone(LIMITS)};
  }
  // Serialize the authoritative turn pipeline. Repeated calls for the same
  // turn share one promise; a later turn waits until the current turn commits.
  // This prevents concurrent clock/event callbacks from running economy and
  // ministry handlers twice before lastProcessedTurn is persisted.
  function processTurn(ctx={}){
    const requestedTurn=turnOf(ctx);
    if(inFlightTurnPromise){
      if(inFlightTurn===requestedTurn)return inFlightTurnPromise;
      const previous=inFlightTurnPromise;
      return previous.then(()=>processTurn(ctx),()=>processTurn(ctx));
    }
    const task=processTurnInternal(ctx);
    const tracked=task.finally(()=>{
      if(inFlightTurnPromise===tracked){
        inFlightTurnPromise=null;
        inFlightTurn=null;
      }
    });
    inFlightTurn=requestedTurn;
    inFlightTurnPromise=tracked;
    return tracked;
  }
  async function install(){
    if(installed)return true;const runtime=sim();if(!runtime||typeof runtime.registerTurnParticipant!=='function')return false;
    turnUnregister=runtime.registerTurnParticipant('omega.world-simulation.scheduler.v1',(_event,context)=>processTurn(context||{}),{priority:9000});
    if(runtime.events?.subscribe)ledgerUnsubscribe=runtime.events.subscribe('*',event=>enqueueEvent(event));installed=true;return true;
  }
  function diagnostics(){
    const root=state(),m=root?ensureMeta(root):{};
    const actionRows=Array.isArray(m.playerActionLedger)?m.playerActionLedger:[];
    const nowTurn=turnOf({});
    const pendingActions=actionRows.filter(row=>String(row?.status||'PENDING').toUpperCase()==='PENDING'&&num(row?.expiresAtTurn,-1)>=nowTurn);
    const priorityTargets=[...new Set(pendingActions.sort((a,b)=>num(b.priority)-num(a.priority)).map(row=>row.targetCountryId))].slice(0,32);
    return{version:VERSION,installed,engineIntegrated:true,
      tiers:{player:'DETAILED_EXISTING_RUNTIME',active:'EVENT_AND_WORKLOAD_DRIVEN',macro:'ADAPTIVE_BUDGETED_ROUND_ROBIN',playerActionTargets:'PLAYER_ACTION_LEDGER_FIRST'},
      rosterCount:num(m.rosterCount),activeCountryCount:isObject(m.activeCountries)?Object.keys(m.activeCountries).length:0,
      limits:clone(LIMITS),lastPlayerCountryId,lastTurn:lastBatch?.turn??null,lastBatch:clone(lastBatch),
      totalEvaluated,totalQueued,totalEvaluationErrors,totalYieldCount,pendingEvents:eventQueue.length,eventOverflowCount,
      persistedEventCount:Array.isArray(m.pendingEvents)?m.pendingEvents.length:0,
      playerActionLedger:{entryCount:actionRows.length,pendingCount:pendingActions.length,priorityTargetCountryIds:priorityTargets,
        entries:pendingActions.slice().sort((a,b)=>num(b.priority)-num(a.priority)).slice(0,32).map(row=>clone(row))},
      seenEventIdCount:seenEventIds.size,processing:!!inFlightTurnPromise,inFlightTurn,
      deviceProfile:constrainedDevice()?'CONSTRAINED':'STANDARD',
      evaluationPerformance:clone(m.evaluationPerformanceV1||{schemaVersion:1,profiles:{}}),
      registeredCountryHandlers:countryHandlers.size,registeredEventHandlers:eventHandlers.size,
      activeTask:activeTask?{...activeTask,elapsedMs:Number(Math.max(0,clockNow()-activeTask.startedAt).toFixed(2))}:null,
      domainTimings:g.OmegaBootPerformanceMonitor?.getSpanDiagnostics?.('world-scheduler.')||[],
      browserPerformance:g.OmegaBootPerformanceMonitor?.snapshot?.()||null};
  }
  const API=Object.freeze({VERSION,LIMITS,engineIntegrated:true,install,processTurn,activateCountry,deactivateCountry,
    enqueueEvent,queueEvent:enqueueEvent,recordPlayerAction,resolvePlayerAction,registerCountryHandler,
    registerEventHandler,diagnostics,getCountryRoster:roster,dispose(){try{turnUnregister?.();}catch(_){}try{ledgerUnsubscribe?.();}catch(_){}turnUnregister=null;ledgerUnsubscribe=null;installed=false;return true;}});
  g.Omega=g.Omega||{};g.Omega.WorldSimulationScheduler=API;g.OmegaWorldSimulationScheduler=API;
  try{void install();}catch(e){g.OmegaWorldSimulationSchedulerError=String(e?.message||e);}
  if(typeof g.addEventListener==='function')g.addEventListener('OMEGA_READY',()=>{void install();});
})(typeof window!=='undefined'?window:globalThis);
