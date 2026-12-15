/* OMEGA OPPONENT COVERT OPERATIONS v1.0.0
 * Abstract, deterministic in-game intelligence collection and temporary factory disruption.
 * All state changes pass through country-scoped MinistryInteroperability transactions.
 */
(function(g){
  'use strict';
  const VERSION='1.0.0',MAX=128;
  if(g.OmegaOpponentCovertOperations?.VERSION===VERSION)return;
  const clone=(v,seen=new WeakMap())=>{
    if(v===null||typeof v!=='object')return v;
    if(seen.has(v))return seen.get(v);
    if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}
    const o={};seen.set(v,o);for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function'&&v[k]!==undefined)o[k]=clone(v[k]);return o;
  };
  const id=v=>String(v??'').trim().toUpperCase();
  const num=v=>{const n=Number(v);return Number.isFinite(n)?n:null;};
  const state=()=>g.Omega?.Simulation?.world?.state||g.Omega?.SimulationRuntime?.world?.state||g.Game?.state||g.gameState||{};
  const turn=()=>num(state()?.simulation?.turn??state()?.turn??state()?.simulationTurn??g.Omega?.Simulation?.clock?.turn)??0;
  const analysis=()=>g.Omega?.CountryDecisionAnalysis||g.OmegaCountryDecisionAnalysis||null;
  const mesh=()=>g.Omega?.MinistryInteroperability||g.OmegaMinistryInteroperability||null;
  const canonical=v=>analysis()?.canonicalCountry?.(v)||id(v);
  const player=()=>canonical(analysis()?.playerCountryId?.()||state()?.simulation?.session?.playerCountryId||state()?.playerCountryId);
  const bucket=(domain,c)=>{
    const root=state()?.[domain];if(!root||typeof root!=='object')return null;
    if(root[canonical(c)]!==undefined)return root[canonical(c)];
    const k=Object.keys(root).find(x=>canonical(x)===canonical(c));return k===undefined?null:root[k];
  };
  function emit(type,c,payload={}){
    try{return mesh()?.emitEvent?.(type,canonical(c),'intelligence',{countryId:canonical(c),...clone(payload)},{turn:turn(),correlationId:payload.operationId||null});}catch(_){return null;}
  }
  function dispatch(owner,type,c,payload={}){
    const m=mesh();if(!m?.dispatchCommand)return{status:'UNAVAILABLE',reason:'MINISTRY_INTEROPERABILITY_UNAVAILABLE'};
    try{return m.dispatchCommand(owner,type,canonical(c),clone(payload),{turn:turn(),commandType:type,correlationId:payload.operationId||payload.decisionId||null});}
    catch(e){return{status:'FAILED',reason:String(e?.message||e)};}
  }
  function deterministicRoll(seed){
    let h=2166136261;
    for(const ch of String(seed||'')){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}
    return (h>>>0)/4294967296;
  }
  function recordHandler(cmd,ctx){
    const p=cmd?.payload||{},operationId=String(p.operationId||'').trim(),target=canonical(p.targetCountryId);
    if(!operationId||!target)return{accepted:false,reason:'COVERT_OPERATION_ID_AND_TARGET_REQUIRED'};
    const rows=Array.isArray(ctx.stateTransaction.get('intelligence.covertOperations'))?
      ctx.stateTransaction.get('intelligence.covertOperations'):[];
    if(rows.some(x=>x?.operationId===operationId))return{accepted:true,duplicate:true,operationId};
    const row={operationId,countryId:canonical(ctx.countryId),targetCountryId:target,action:id(p.action),
      outcome:id(p.outcome),simulationTurn:turn(),detected:p.detected===true,success:p.success===true,
      factoryId:p.factoryId||null,reason:p.reason||null,confidence:num(p.confidence),cost:num(p.cost),durationTurns:num(p.durationTurns)};
    ctx.stateTransaction.set('intelligence.covertOperations',rows.concat([row]).slice(-MAX));
    if(p.success===true&&p.action==='ESPIONAGE_COLLECT'&&p.report&&typeof p.report==='object'){
      const reports=ctx.stateTransaction.get('intelligence.covertReports');
      const next=reports&&typeof reports==='object'?clone(reports):{};
      next[target]={...clone(p.report),sourceCountryId:canonical(ctx.countryId),targetCountryId:target,
        acquiredTurn:turn(),operationId,confidence:num(p.confidence)};
      ctx.stateTransaction.set('intelligence.covertReports',next);
    }
    emit('OMEGA_COVERT_OPERATION_RECORDED',ctx.countryId,row);
    return{accepted:true,operation:row};
  }
  function detectHandler(cmd,ctx){
    const p=cmd?.payload||{},operationId=String(p.operationId||'').trim(),source=canonical(p.sourceCountryId);
    if(!operationId||!source)return{accepted:false,reason:'DETECTED_OPERATION_ID_AND_SOURCE_REQUIRED'};
    const rows=Array.isArray(ctx.stateTransaction.get('intelligence.detectedOperations'))?
      ctx.stateTransaction.get('intelligence.detectedOperations'):[];
    if(rows.some(x=>x?.operationId===operationId))return{accepted:true,duplicate:true,operationId};
    const row={operationId,sourceCountryId:source,targetCountryId:canonical(ctx.countryId),action:id(p.action),
      detectedTurn:turn(),incidentStatus:'RECORDED',diplomaticConsequence:'POTENTIAL'};
    ctx.stateTransaction.set('intelligence.detectedOperations',rows.concat([row]).slice(-MAX));
    emit('OMEGA_COVERT_OPERATION_DETECTED',ctx.countryId,row);
    return{accepted:true,incident:row};
  }
  function applyDisruptionHandler(cmd,ctx){
    const p=cmd?.payload||{},operationId=String(p.operationId||'').trim(),factoryId=String(p.factoryId||'').trim();
    if(!operationId||!factoryId)return{accepted:false,reason:'SABOTAGE_OPERATION_AND_FACTORY_REQUIRED'};
    const assets=ctx.stateTransaction.get('economy.productionAssets');
    if(!Array.isArray(assets))return{accepted:false,reason:'TARGET_FACTORY_REGISTRY_UNAVAILABLE'};
    const next=clone(assets),asset=next.find(x=>String(x?.id||x?.assetId||x?.projectId||'')===factoryId);
    if(!asset)return{accepted:false,reason:'TARGET_FACTORY_NOT_FOUND'};
    if(asset.covertDisruption?.operationId===operationId)return{accepted:true,duplicate:true,factoryId};
    const status=id(asset.status||asset.operationalStatus||'OPERATIONAL');
    if(['CLOSED','DECOMMISSIONED','DESTROYED','OFFLINE','MAINTENANCE','UNDER_CONSTRUCTION','BLOCKED'].includes(status))
      return{accepted:false,reason:'TARGET_FACTORY_NOT_OPERATIONAL',factoryStatus:status};
    const duration=Math.max(1,Math.min(8,Math.floor(num(p.durationTurns)||2)));
    asset.covertDisruption={operationId,sourceCountryId:canonical(p.sourceCountryId),startedTurn:turn(),
      expiresTurn:turn()+duration,active:true,severity:Math.max(.1,Math.min(.9,num(p.severity)||.45)),
      previousStatus:asset.status??null,previousOperationalStatus:asset.operationalStatus??null,
      previousProductionStatus:asset.productionStatus??null};
    asset.status='MAINTENANCE';
    asset.operationalStatus='DISRUPTED';
    asset.productionStatus='STOPPED';
    ctx.stateTransaction.set('economy.productionAssets',next);
    emit('OMEGA_COVERT_SABOTAGE_APPLIED',ctx.countryId,{operationId,sourceCountryId:canonical(p.sourceCountryId),factoryId,
      startedTurn:turn(),expiresTurn:turn()+duration});
    return{accepted:true,factoryId,operationId,status:'MAINTENANCE',expiresTurn:turn()+duration};
  }
  function restoreDisruptionHandler(cmd,ctx){
    const p=cmd?.payload||{},factoryId=String(p.factoryId||'');
    const assets=ctx.stateTransaction.get('economy.productionAssets');
    if(!Array.isArray(assets))return{accepted:false,reason:'TARGET_FACTORY_REGISTRY_UNAVAILABLE'};
    const next=clone(assets),asset=next.find(x=>String(x?.id||x?.assetId||x?.projectId||'')===factoryId);
    if(!asset?.covertDisruption)return{accepted:true,missing:true,factoryId};
    const d=asset.covertDisruption;
    if(String(d.operationId)!==String(p.operationId||''))return{accepted:false,reason:'COVERT_DISRUPTION_ID_MISMATCH'};
    if(num(d.expiresTurn)!==null&&turn()<num(d.expiresTurn))return{accepted:false,reason:'COVERT_DISRUPTION_NOT_EXPIRED'};
    if(id(asset.status)==='MAINTENANCE'&&id(asset.operationalStatus)==='DISRUPTED'){
      if(d.previousStatus===null||d.previousStatus===undefined)delete asset.status;else asset.status=d.previousStatus;
      if(d.previousOperationalStatus===null||d.previousOperationalStatus===undefined)delete asset.operationalStatus;
      else asset.operationalStatus=d.previousOperationalStatus;
      if(d.previousProductionStatus===null||d.previousProductionStatus===undefined)delete asset.productionStatus;
      else asset.productionStatus=d.previousProductionStatus;
    }
    asset.covertDisruption={...d,active:false,restoredTurn:turn()};
    ctx.stateTransaction.set('economy.productionAssets',next);
    emit('OMEGA_COVERT_SABOTAGE_EXPIRED',ctx.countryId,{operationId:d.operationId,factoryId,restoredTurn:turn()});
    return{accepted:true,factoryId,operationId:d.operationId,restored:true};
  }
  function incidentHandler(cmd,ctx){
    const p=cmd?.payload||{},source=canonical(p.sourceCountryId),operationId=String(p.operationId||'');
    if(!source||!operationId)return{accepted:false,reason:'DIPLOMATIC_INCIDENT_DETAILS_REQUIRED'};
    const rows=Array.isArray(ctx.stateTransaction.get('foreign.diplomaticIncidents'))?
      ctx.stateTransaction.get('foreign.diplomaticIncidents'):[];
    if(rows.some(x=>x?.operationId===operationId))return{accepted:true,duplicate:true,operationId};
    const row={type:'DETECTED_COVERT_OPERATION',sourceCountryId:source,targetCountryId:canonical(ctx.countryId),
      operationId,action:id(p.action),turn:turn(),status:'OPEN',evidenceConfidence:num(p.confidence)};
    ctx.stateTransaction.set('foreign.diplomaticIncidents',rows.concat([row]).slice(-MAX));
    emit('OMEGA_COVERT_DIPLOMATIC_INCIDENT',ctx.countryId,row);
    return{accepted:true,incident:row};
  }
  let installReport={ready:false,registered:0,total:5,errors:[]},unregisterScheduler=null;
  function install(){
    const m=mesh();if(!m?.registerCommandHandler)return false;
    try{if((!Array.isArray((m.instance||m).ids)||(m.instance||m).ids.length===0)&&m.configure)m.configure({});}catch(_){}
    const defs=[
      ['OMEGA_COVERT_OPERATION_RECORD','intelligence',recordHandler],
      ['OMEGA_COVERT_OPERATION_DETECT','intelligence',detectHandler],
      ['OMEGA_COVERT_FACTORY_DISRUPTION_APPLY','economy',applyDisruptionHandler],
      ['OMEGA_COVERT_FACTORY_DISRUPTION_RESTORE','economy',restoreDisruptionHandler],
      ['OMEGA_COVERT_DIPLOMATIC_INCIDENT','foreign',incidentHandler]
    ];
    const errors=[];let registered=0;
    for(const [type,owner,handler]of defs){
      try{m.registerAction?.(type,{actionId:type,stateOwnerMinistry:owner,authority:'OMEGA_OPPONENT_COVERT_OPERATIONS'});m.registerCommandHandler(type,owner,handler);registered++;}
      catch(e){errors.push({type,reason:String(e?.message||e)});}
    }
    installReport={ready:registered===defs.length,registered,total:defs.length,errors};
    const scheduler=g.Omega?.WorldSimulationScheduler||g.OmegaWorldSimulationScheduler;
    if(scheduler?.registerCountryHandler&&!unregisterScheduler){
      unregisterScheduler=scheduler.registerCountryHandler('omega.opponent-covert-disruption-lifecycle',processCountry,
        {tiers:['PLAYER','ACTIVE','MACRO'],priority:30});
    }
    return installReport.ready;
  }
  function processCountry(countryValue){
    const countryId=canonical(countryValue);if(!countryId)return{status:'SKIPPED',reason:'COUNTRY_ID_REQUIRED'};
    const country=bucket('economy',countryId),assets=Array.isArray(country?.productionAssets)?country.productionAssets:[];
    const expired=assets.filter(a=>a?.covertDisruption?.active===true&&num(a.covertDisruption.expiresTurn)!==null&&turn()>=num(a.covertDisruption.expiresTurn));
    let restored=0,failed=0;
    for(const asset of expired){
      const factoryId=String(asset?.id||asset?.assetId||asset?.projectId||'');
      const result=dispatch('economy','OMEGA_COVERT_FACTORY_DISRUPTION_RESTORE',countryId,{factoryId,operationId:asset.covertDisruption.operationId});
      if(result?.status==='APPLIED')restored++;else failed++;
    }
    return{status:'COMPLETED',countryId,expired:expired.length,restored,failed};
  }
  function reportFor(targetCountryId){
    const snapshot=analysis()?.analyzeCountry?.(targetCountryId);
    if(!snapshot||snapshot.status!=='COMPLETE')return null;
    const e=snapshot.domains.economy,i=snapshot.domains.industry,m=snapshot.domains.military,r=snapshot.domains.resources,d=snapshot.domains.diplomacy;
    return{
      observedTurn:snapshot.turn,
      economy:{gdp:e.gdp.value,gdpGrowth:e.gdpGrowth.value,debt:e.debt.value,foreignCurrency:e.foreignCurrency.value,
        taxRevenue:e.taxRevenue.value,tradeImports:e.tradeImports.value,tradeExports:e.tradeExports.value},
      industry:{factoryCount:i.factoryCount,operationalFactoryCount:i.operationalFactoryCount,capacity:i.capacity},
      military:{personnel:m.personnel.value,units:m.units.value,readiness:m.readiness.value,mobilizationReadiness:m.mobilizationReadiness.value},
      resources:{flows:clone(r.flows),mineCount:r.mineCount},
      diplomacy:{relationCount:d.relationCount,hostileRelations:d.hostileRelations},
      evidencePolicy:'IN_GAME_INTELLIGENCE_REPORT_OBSERVED_FIELDS_ONLY'
    };
  }
  function executeOperation(args={}){
    const source=canonical(args.countryId),target=canonical(args.targetCountryId),action=id(args.action);
    if(!source||!target||source===target)return{status:'FAILED',reason:'COVERT_COUNTRY_SCOPE_INVALID'};
    if(source===player())return{status:'BLOCKED',reason:'PLAYER_COUNTRY_DECISIONS_RESERVED_FOR_PLAYER'};
    const operationId=String(args.operationId||args.decisionId||('COVERT-'+turn()+'-'+source+'-'+target+'-'+action));
    const check=analysis()?.evaluateCovertAction?.(source,target,action);
    if(!check||check.status!=='READY')return{status:check?.status||'WAIT_DATA',reason:check?.reason||'COVERT_ANALYSIS_UNAVAILABLE',evaluation:check||null};
    const prior=Array.isArray(bucket('intelligence',source)?.covertOperations)?
      bucket('intelligence',source).covertOperations.find(x=>x?.operationId===operationId):null;
    if(prior)return{status:'APPLIED',duplicate:true,operation:clone(prior)};
    const success=deterministicRoll(operationId+'|SUCCESS|'+turn())<check.successProbability;
    const detected=deterministicRoll(operationId+'|DETECTION|'+turn())<check.detectionRisk;
    let effect=null;
    if(success&&action==='SABOTAGE_FACTORY'){
      effect=dispatch('economy','OMEGA_COVERT_FACTORY_DISRUPTION_APPLY',target,{
        operationId,sourceCountryId:source,factoryId:args.factoryId||check.factoryId,
        durationTurns:args.durationTurns||check.durationTurns,severity:args.severity||.45
      });
      if(effect?.status!=='APPLIED')return{status:'FAILED',reason:'SABOTAGE_EFFECT_REJECTED',detail:effect,evaluation:check};
    }
    const report=success&&action==='ESPIONAGE_COLLECT'?reportFor(target):null;
    const outcome=success?'SUCCESS':detected?'DETECTED':'FAILED';
    const record=dispatch('intelligence','OMEGA_COVERT_OPERATION_RECORD',source,{
      operationId,targetCountryId:target,action,outcome,success,detected,
      factoryId:success&&action==='SABOTAGE_FACTORY'?(args.factoryId||check.factoryId):null,
      reason:success?'OPERATION_COMPLETED':detected?'COUNTERINTELLIGENCE_EXPOSED':'OPERATION_UNSUCCESSFUL',
      confidence:check.score,cost:check.cost,durationTurns:check.durationTurns,report
    });
    if(record?.status!=='APPLIED')return{status:'FAILED',reason:'COVERT_OPERATION_LEDGER_REJECTED',detail:record,effect};
    let detection=null,diplomaticIncident=null;
    if(detected){
      detection=dispatch('intelligence','OMEGA_COVERT_OPERATION_DETECT',target,{operationId,sourceCountryId:source,action});
      diplomaticIncident=dispatch('foreign','OMEGA_COVERT_DIPLOMATIC_INCIDENT',target,{operationId,sourceCountryId:source,action,confidence:check.detectionRisk});
    }
    emit('OMEGA_COVERT_OPERATION_RESOLVED',source,{operationId,targetCountryId:target,action,outcome,success,detected,
      factoryId:success&&action==='SABOTAGE_FACTORY'?(args.factoryId||check.factoryId):null});
    return{status:'APPLIED',operationId,sourceCountryId:source,targetCountryId:target,action,outcome,success,detected,
      evaluation:check,effect:effect?.result||null,detection:detection?.result||null,diplomaticIncident:diplomaticIncident?.result||null};
  }
  function diagnostics(){
    return{version:VERSION,handlersInstalled:installReport.ready,handlerRegistration:clone(installReport),
      schedulerRegistered:typeof unregisterScheduler==='function',temporaryDisruption:true,deterministicResolution:true,
      playerCanBeTargeted:true,playerCountryCannotInitiate:true};
  }
  function init(){
    install();
    if(!g.__omegaOpponentCovertHooks){g.__omegaOpponentCovertHooks=true;
      g.addEventListener?.('OMEGA_READY',install);g.addEventListener?.('OMEGA_GAME_SESSION_STARTED',install);}
    return diagnostics();
  }
  const API=Object.freeze({VERSION,install,init,executeOperation,processCountry,diagnostics});
  g.Omega=g.Omega||{};g.Omega.OpponentCovertOperations=API;g.OmegaOpponentCovertOperations=API;
  try{init();}catch(e){g.OmegaOpponentCovertOperationsError=String(e?.message||e);}
})(typeof window!=='undefined'?window:globalThis);
