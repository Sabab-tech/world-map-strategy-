/* OMEGA COUNTRY DECISION ANALYSIS RUNTIME v1.0.0
 * Shared, country-scoped strategic analysis for NPC decision making.
 * Reads authoritative game state only; unavailable values stay unavailable.
 * It never issues orders. The player-country decision boundary is enforced by autonomy.
 */
(function(g){
  'use strict';
  const VERSION='1.0.0',MAX_CACHE=128;
  const clone=(v,seen=new WeakMap())=>{
    if(v===null||typeof v!=='object')return v;
    if(seen.has(v))return seen.get(v);
    if(Array.isArray(v)){const a=[];seen.set(v,a);for(const x of v)a.push(clone(x,seen));return a;}
    const o={};seen.set(v,o);
    for(const k of Object.keys(v))if(k!=='__proto__'&&k!=='constructor'&&typeof v[k]!=='function'&&v[k]!==undefined)o[k]=clone(v[k],seen);
    return o;
  };
  const id=v=>String(v??'').trim().toUpperCase();
  const num=v=>{
    if(typeof v==='number'&&Number.isFinite(v))return v;
    if(typeof v==='string'&&v.trim()!==''&&Number.isFinite(Number(v)))return Number(v);
    if(v&&typeof v==='object')for(const k of ['value','current','total','amount','quantity','available','reserves','usd','personnel','efficiency','capacity','production','revenue','balance']){
      const n=num(v[k]);if(n!==null)return n;
    }
    return null;
  };
  const clamp=(v,a=0,b=1)=>{const n=num(v);return n===null?null:Math.max(a,Math.min(b,n));};
  const state=()=>g.Omega?.Simulation?.world?.state||g.Omega?.SimulationRuntime?.world?.state||g.Game?.state||g.gameState||{};
  const turn=()=>num(state()?.simulation?.turn??state()?.turn??state()?.simulationTurn??g.Omega?.Simulation?.clock?.turn)??0;
  const observationYear=()=>{const n=num(state()?.simulation?.year??state()?.simulation?.calendar?.year??state()?.gameYear??state()?.year);return n===null?null:Math.floor(n);};
  const identity=()=>g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||g.Omega?.CanonicalIdentity||null;
  function canonical(value){
    const raw=String(value??'').trim();if(!raw)return'';
    try{
      const hit=identity()?.resolveCountry?.(value);
      if(hit?.id){
        const record=hit.raw?.raw||hit.raw?.datasets?.['countries.json']||hit.raw?.['countries.json']||hit.raw||{};
        const iso3=record.iso3||record.iso3Code||record.iso3_code||hit.iso3||hit.iso3Code||hit.iso3_code;
        return id(iso3||hit.id);
      }
    }catch(_){}
    return id(raw);
  }
  function playerCountryId(){
    const s=state();
    for(const value of [g.Omega?.Simulation?.getPlayerCountryId?.(),s?.simulation?.session?.playerCountryId,s?.playerCountryId,s?.countryCode,s?.countryId]){
      const c=canonical(value);if(c)return c;
    }
    return'';
  }
  function bucket(domain,countryId){
    const root=state()?.[domain];if(!root||typeof root!=='object'||Array.isArray(root))return null;
    const c=canonical(countryId);
    if(Object.prototype.hasOwnProperty.call(root,c))return root[c];
    const key=Object.keys(root).find(k=>canonical(k)===c||id(k)===c);
    return key===undefined?null:root[key];
  }
  function nested(root,path){
    let value=root;
    for(const part of String(path||'').split('.')){
      if(value===null||value===undefined||!Object.prototype.hasOwnProperty.call(Object(value),part))return undefined;
      value=value[part];
    }
    return value;
  }
  function readFirst(countryId,paths){
    for(const path of paths){
      const parts=String(path).split('.'),domain=parts.shift(),b=bucket(domain,countryId);
      const value=nested(b,parts.join('.'));
      if(value!==undefined&&value!==null)return{value:clone(value),numeric:num(value),status:'AVAILABLE',
        source:'GAME_STATE:'+domain+'.'+canonical(countryId)+'.'+parts.join('.'),
        confidence:'HIGH_RUNTIME_OBSERVATION',observationTurn:turn(),observationYear:observationYear()};
    }
    return{value:null,numeric:null,status:'UNAVAILABLE',source:null,confidence:null,observationTurn:null,observationYear:null};
  }
  function metric(countryId,paths){return readFirst(countryId,paths);}
  function relationRows(countryId){
    const direct=bucket('foreign',countryId)?.relations;
    const fallback=bucket('relations',countryId);
    const rows=direct&&typeof direct==='object'?direct:(fallback&&typeof fallback==='object'?fallback:{});
    return rows&&!Array.isArray(rows)?rows:{};
  }
  function normalizedScore(value){
    const n=num(value);if(n===null)return null;
    return clamp(n>1?n/100:n,0,1);
  }
  function relationScore(row){
    if(!row)return null;
    const values=[row.overall,row.trust,row.trade,row.political].map(normalizedScore).filter(x=>x!==null);
    if(!values.length)return null;
    return values.reduce((a,b)=>a+b,0)/values.length;
  }
  function resourceSnapshot(countryId){
    let runtime=null;
    try{runtime=g.ResourceMinistryEngine?.getIntegratedResourceState?.(canonical(countryId))||null;}catch(_){}
    const local=bucket('resource',countryId)||{};
    const authoritative=runtime?.authoritativeRuntimeState===true;
    const inventory=authoritative?runtime.inventory:(local.inventory||null);
    const production=authoritative?runtime.production:(local.production||null);
    const consumption=authoritative?runtime.consumption:(local.consumption||null);
    const reserves=authoritative?runtime.reserves:(local.reserves||local.reservesByResource||null);
    const deposits=local.deposits||runtime?.deposits||null;
    const ids=new Set([...Object.keys(inventory||{}),...Object.keys(production||{}),...Object.keys(consumption||{}),...Object.keys(reserves||{})]);
    const flows=[];
    for(const resourceId of ids){
      const p=num(production?.[resourceId]),d=num(consumption?.[resourceId]),i=num(inventory?.[resourceId]),r=num(reserves?.[resourceId]);
      flows.push({resourceId,production:p,consumption:d,inventory:i,reserves:r,balance:p!==null&&d!==null?p-d:null,
        status:p!==null||d!==null||i!==null||r!==null?'AVAILABLE':'UNAVAILABLE'});
    }
    const mines=local.mineStates||local.mines||local.mineAssets||null;
    const mineRows=Array.isArray(mines)?mines:(mines&&typeof mines==='object'?Object.values(mines):null);
    const depositRows=Array.isArray(deposits)?deposits:(deposits&&typeof deposits==='object'?Object.values(deposits):null);
    return{
      availability:authoritative?'AVAILABLE':(Object.keys(local).length?'PARTIAL':'UNAVAILABLE'),
      source:authoritative?'RESOURCE_MINISTRY_RUNTIME':'GAME_STATE_RESOURCE',
      inventory:clone(inventory),production:clone(production),consumption:clone(consumption),reserves:clone(reserves),
      deposits:clone(deposits),mineCount:mineRows?mineRows.length:null,
      operationalMineCount:mineRows?mineRows.filter(x=>!['CLOSED','DEPLETED','DESTROYED','OFFLINE','DECOMMISSIONED'].includes(id(x?.status||x?.operationalStatus))).length:null,
      depositCount:depositRows?depositRows.length:null,
      observationTurn:turn(),observationYear:observationYear(),
      confidence:authoritative?'HIGH_RUNTIME_OBSERVATION':depositRows?'REFERENCE_CATALOG_ONLY':'UNAVAILABLE',
      flows
    };
  }
  function industrySnapshot(countryId){
    const economy=bucket('economy',countryId)||{},assets=Array.isArray(economy.productionAssets)?economy.productionAssets:null;
    if(!assets)return{status:'UNAVAILABLE',factoryCount:null,operationalFactoryCount:null,disruptedFactoryCount:null,capacity:null,
      observationTurn:null,observationYear:null,confidence:null,source:null,assets:[]};
    const operational=assets.filter(a=>a&&!['CLOSED','DECOMMISSIONED','DESTROYED','OFFLINE','MAINTENANCE','UNDER_CONSTRUCTION','BLOCKED'].includes(id(a.status||a.operationalStatus||'OPERATIONAL')));
    const disrupted=assets.filter(a=>a&&(id(a.status)==='MAINTENANCE'||a.covertDisruption?.active===true));
    const capacity=assets.reduce((sum,a)=>{
      if(!a||['CLOSED','DECOMMISSIONED','DESTROYED','OFFLINE','MAINTENANCE','UNDER_CONSTRUCTION','BLOCKED'].includes(id(a.status||a.operationalStatus||'OPERATIONAL')))return sum;
      const n=num(a.capacity??a.productionCapacity??a.throughput);return sum+(n!==null&&n>0?n:0);
    },0);
    return{status:'AVAILABLE',factoryCount:assets.length,operationalFactoryCount:operational.length,
      disruptedFactoryCount:disrupted.length,capacity,observationTurn:turn(),observationYear:observationYear(),
      confidence:'HIGH_RUNTIME_OBSERVATION',source:'GAME_STATE:economy.productionAssets',assets:assets.map(a=>({factoryId:a.id||a.assetId||a.projectId||null,
        status:a.status||a.operationalStatus||'OPERATIONAL',capacity:num(a.capacity??a.productionCapacity??a.throughput),
        productionStatus:a.productionStatus||null,covertDisruption:clone(a.covertDisruption||null)}))};
  }
  function intelligenceSnapshot(countryId){
    const intel=bucket('intelligence',countryId)||{},s=intel.state||{};
    return{
      espionageCapability:metric(countryId,['intelligence.state.espionage.capability','intelligence.state.espionage.efficiency',
        'intelligence.state.espionageCapability','intelligence.state.covertOperations.effectiveness','intelligence.espionageCapability']),
      counterIntelligenceEfficiency:metric(countryId,['intelligence.state.counterIntelligence.efficiency',
        'intelligence.state.counterIntelligenceEfficiency','intelligence.counterIntelligence.efficiency']),
      threatLevel:metric(countryId,['intelligence.threatLevel','intelligence.state.threatLevel','defense.threatLevel']),
      opponentBeliefCount:Object.keys(intel.opponentBeliefs||{}).length,
      recordedOperationCount:Array.isArray(intel.covertOperations)?intel.covertOperations.length:0,
      detectedOperationCount:Array.isArray(intel.detectedOperations)?intel.detectedOperations.length:0,
      sourceCount:Array.isArray(intel.sources)?intel.sources.length:Object.keys(intel.sources||{}).length,
      rawStateKeys:Object.keys(s)
    };
  }
  function sourceVersion(countryId){
    try{return String(g.Omega?.OpponentCountryRules?.getCountrySourceVersion?.(canonical(countryId))??'0');}catch(_){return'0';}
  }
  const cache=new Map();
  function remember(key,value){
    if(cache.has(key))cache.delete(key);
    cache.set(key,clone(value));
    while(cache.size>MAX_CACHE)cache.delete(cache.keys().next().value);
    return clone(value);
  }
  function analyzeCountry(countryValue,options={}){
    const countryId=canonical(countryValue);if(!countryId)return{status:'SKIPPED',reason:'COUNTRY_ID_REQUIRED'};
    const source=sourceVersion(countryId),now=turn(),key=countryId+'|'+now+'|'+source;
    if(options.force!==true&&cache.has(key))return clone(cache.get(key));
    const economy={
      gdp:metric(countryId,['economy.gdp','economy.gdpUsd','economy.nominalGdp']),
      gdpGrowth:metric(countryId,['economy.gdp_growth','economy.gdpGrowth','economy.realGdpGrowth']),
      debt:metric(countryId,['economy.debt','finance.debt']),
      inflation:metric(countryId,['economy.inflation','economy.inflationRate']),
      unemployment:metric(countryId,['economy.unemployment','economy.unemployment_rate','economy.unemploymentRate']),
      taxRevenue:metric(countryId,['finance.taxRevenue','finance.taxCollection.revenue','economy.taxRevenue']),
      taxRate:metric(countryId,['finance.taxRate','finance.taxPolicy.rate','economy.taxRate']),
      revenue:metric(countryId,['finance.revenue','finance.taxRevenue','economy.revenue']),
      expenditure:metric(countryId,['finance.expenditure','finance.spending','economy.expenditure']),
      liquidity:metric(countryId,['finance.available','finance.liquidity','finance.reserves']),
      foreignCurrency:metric(countryId,['finance.foreignCurrency','finance.foreignCurrencyReserves','finance.fxReserves','economy.reserves']),
      exchangeRate:metric(countryId,['finance.exchangeRate','finance.exchangeRateUsd','economy.exchange_rate_usd']),
      debtServicePressure:metric(countryId,['finance.debtServicePressure','finance.debtService']),
      tradeImports:metric(countryId,['trade.imports','trade.importLedger.total','economy.imports']),
      tradeExports:metric(countryId,['trade.exports','trade.exportLedger.total','economy.exports']),
      tradeBalance:metric(countryId,['trade.balance','trade.tradeBalance','economy.trade_balance'])
    };
    const gdp=num(economy.gdp.value),debt=num(economy.debt.value);
    economy.debtToGdp=gdp!==null&&gdp>0&&debt!==null?{value:debt/gdp,status:'AVAILABLE',source:'DERIVED:debt/gdp',
      confidence:'DERIVED_FROM_HIGH_CONFIDENCE_INPUTS',observationTurn:now,observationYear:observationYear()}:
      {value:null,status:'UNAVAILABLE',source:null,confidence:null,observationTurn:null,observationYear:null};
    const industry=industrySnapshot(countryId),resources=resourceSnapshot(countryId);
    const military={
      personnel:metric(countryId,['military.forceStructure.personnel','military.forceStructure.totalPersonnel','military.activePersonnel','defense.personnel','defense.forceStrength']),
      units:metric(countryId,['military.forceStructure.units','military.forceStructure.unitCount','military.units']),
      readiness:metric(countryId,['military.readiness','defense.readiness','military.forceReadiness']),
      mobilizationReadiness:metric(countryId,['military.mobilization.readiness','military.mobilizationReadiness','defense.mobilization.readiness']),
      logistics:metric(countryId,['military.logistics.readiness','military.logistics.supplyDays','defense.logistics.readiness']),
      recruitmentQueue:metric(countryId,['military.recruitmentQueue']),
      trainingQueue:metric(countryId,['military.trainingQueue']),
      equipmentInventory:metric(countryId,['military.equipmentInventory'])
    };
    const relationMap=relationRows(countryId),relations=Object.entries(relationMap).map(([target,row])=>({
      targetCountryId:canonical(target),overall:num(row?.overall),trust:num(row?.trust),trade:num(row?.trade),
      political:num(row?.political),warState:row?.war_state===true,sanctions:row?.sanctions===true,
      tradeAgreement:row?.trade_agreement===true,score:relationScore(row)
    })).filter(x=>x.targetCountryId&&x.targetCountryId!==countryId);
    const foreign=bucket('foreign',countryId)||{};
    const diplomacy={
      relationCount:relations.length,relations,
      activeTreatyCount:Object.values(foreign.treaties||{}).filter(x=>id(x?.status)==='ACTIVE').length,
      pendingNegotiationCount:Object.values(foreign.negotiations||{}).filter(x=>['REQUESTED','COUNTER_OFFERED','ACCEPTED'].includes(id(x?.status))).length,
      diplomaticIncidentCount:Array.isArray(foreign.diplomaticIncidents)?foreign.diplomaticIncidents.length:0,
      hostileRelations:relations.filter(x=>x.warState||x.sanctions||x.score!==null&&x.score<.3).length
    };
    const intelligence=intelligenceSnapshot(countryId);
    const indicators=[
      ...Object.entries(economy).filter(([,x])=>x&&typeof x==='object'&&'status'in x).map(([k,x])=>({domain:'economy',name:k,status:x.status,source:x.source})),
      ...Object.entries(military).filter(([,x])=>x&&typeof x==='object'&&'status'in x).map(([k,x])=>({domain:'military',name:k,status:x.status,source:x.source})),
      {domain:'industry',name:'productionAssets',status:industry.status,source:industry.source,
        confidence:industry.confidence,observationTurn:industry.observationTurn,observationYear:industry.observationYear},
      {domain:'resources',name:'resourceRuntime',status:resources.availability,source:resources.source,
        confidence:resources.confidence,observationTurn:resources.observationTurn,observationYear:resources.observationYear},
      {domain:'resources',name:'mineRegistry',status:resources.mineCount===null?'UNAVAILABLE':'AVAILABLE',
        source:'GAME_STATE:resource.mineStates',confidence:resources.mineCount===null?null:'HIGH_RUNTIME_OBSERVATION',
        observationTurn:now,observationYear:observationYear()},
      {domain:'diplomacy',name:'bilateralRelations',status:relations.length?'AVAILABLE':'UNAVAILABLE',source:'GAME_STATE:foreign.relations'},
      {domain:'intelligence',name:'espionageCapability',status:intelligence.espionageCapability.status,source:intelligence.espionageCapability.source},
      {domain:'intelligence',name:'counterIntelligenceEfficiency',status:intelligence.counterIntelligenceEfficiency.status,source:intelligence.counterIntelligenceEfficiency.source}
    ];
    for(const row of indicators){
      if(row.observationTurn===undefined)row.observationTurn=now;
      if(row.observationYear===undefined)row.observationYear=observationYear();
    }
    const available=indicators.filter(x=>x.status==='AVAILABLE').length,missing=indicators.filter(x=>x.status!=='AVAILABLE');
    const alerts=[];
    if(economy.debtToGdp.status==='AVAILABLE'&&economy.debtToGdp.value>=1)alerts.push({code:'HIGH_DEBT_TO_GDP',severity:'HIGH',value:economy.debtToGdp.value});
    if(economy.tradeImports.numeric!==null&&economy.tradeExports.numeric!==null&&economy.tradeImports.numeric>economy.tradeExports.numeric)
      alerts.push({code:'TRADE_DEFICIT',severity:'MEDIUM',value:economy.tradeImports.numeric-economy.tradeExports.numeric});
    if(industry.disruptedFactoryCount>0)alerts.push({code:'INDUSTRIAL_DISRUPTION',severity:'HIGH',count:industry.disruptedFactoryCount});
    if(military.readiness.numeric!==null&&military.readiness.numeric<40)alerts.push({code:'LOW_MILITARY_READINESS',severity:'MEDIUM',value:military.readiness.numeric});
    const resourceDeficits=resources.flows.filter(x=>x.balance!==null&&x.balance<0);
    if(resourceDeficits.length)alerts.push({code:'RESOURCE_CONSUMPTION_EXCEEDS_PRODUCTION',severity:'MEDIUM',resources:resourceDeficits.map(x=>x.resourceId)});
    const result={
      status:'COMPLETE',countryId,turn:now,sourceVersion:source,isPlayerCountry:countryId===playerCountryId(),
      domains:{economy,industry,resources,military,diplomacy,intelligence},
      dataQuality:{availableIndicators:available,totalIndicators:indicators.length,missingIndicators:missing.length,
        coverage:indicators.length?Number((available/indicators.length).toFixed(4)):0,indicators,missing},
      alerts,policy:'OBSERVED_STATE_ONLY_MISSING_DATA_REMAINS_UNAVAILABLE',
      decisionAuthority:countryId===playerCountryId()?'PLAYER_ONLY':'NPC_AUTONOMY'
    };
    return remember(key,result);
  }
  function selectTarget(countryValue,purpose='ESPIONAGE_COLLECT'){
    const countryId=canonical(countryValue),rows=relationRows(countryId),foreign=bucket('foreign',countryId)||{},beliefs=bucket('intelligence',countryId)?.opponentBeliefs||{};
    const treatyPurpose=id(purpose)==='TREATY_NEGOTIATION',candidates=[];
    for(const [rawTarget,relation] of Object.entries(rows)){
      const targetCountryId=canonical(rawTarget);if(!targetCountryId||targetCountryId===countryId)continue;
      const score=relationScore(relation),trust=normalizedScore(relation?.trust??relation?.overall);
      const war=relation?.war_state===true,sanctions=relation?.sanctions===true;
      if(treatyPurpose){
        if(war||sanctions||score===null)continue;
        if(id(foreign.treaties?.[targetCountryId]?.status)==='ACTIVE')continue;
        candidates.push({targetCountryId,score:score+.05*(trust??0),relation:clone(relation),reason:'OBSERVED_BILATERAL_RELATION'});
        continue;
      }
      const belief=beliefs[targetCountryId]||{},threat=normalizedScore(belief.beliefScore??belief.confidence);
      if(score===null&&!war&&!sanctions&&threat===null)continue;
      const hostility=war||sanctions?1:1-(score??.5),priority=hostility*.65+(threat??0)*.35;
      candidates.push({targetCountryId,score:priority,relation:clone(relation),reason:war?'WAR_STATE':sanctions?'SANCTIONS':'HOSTILITY_AND_INTELLIGENCE_BELIEF'});
    }
    candidates.sort((a,b)=>b.score-a.score||a.targetCountryId.localeCompare(b.targetCountryId));
    return candidates[0]||null;
  }
  const GAME_RULES=Object.freeze({ESPIONAGE_COLLECT:{cost:25000,durationTurns:0},SABOTAGE_FACTORY:{cost:125000,durationTurns:2}});
  function findCovertFactory(targetCountryId){
    const assets=industrySnapshot(targetCountryId).assets||[];
    const eligible=assets.filter(a=>a.factoryId&&!['CLOSED','DECOMMISSIONED','DESTROYED','OFFLINE','MAINTENANCE','UNDER_CONSTRUCTION','BLOCKED'].includes(id(a.status||'OPERATIONAL')));
    eligible.sort((a,b)=>(num(b.capacity)||0)-(num(a.capacity)||0)||String(a.factoryId).localeCompare(String(b.factoryId)));
    return eligible[0]||null;
  }
  function evaluateCovertAction(sourceValue,targetValue,actionValue){
    const sourceCountryId=canonical(sourceValue),targetCountryId=canonical(targetValue),action=id(actionValue);
    if(!sourceCountryId||!targetCountryId||sourceCountryId===targetCountryId)return{status:'BLOCKED',reason:'COVERT_COUNTRY_SCOPE_INVALID'};
    if(sourceCountryId===playerCountryId())return{status:'BLOCKED',reason:'PLAYER_COUNTRY_DECISIONS_RESERVED_FOR_PLAYER'};
    if(!['ESPIONAGE_COLLECT','SABOTAGE_FACTORY'].includes(action))return{status:'BLOCKED',reason:'COVERT_ACTION_UNSUPPORTED'};
    const own=intelligenceSnapshot(sourceCountryId),target=intelligenceSnapshot(targetCountryId);
    const skill=normalizedScore(own.espionageCapability.numeric),counter=normalizedScore(target.counterIntelligenceEfficiency.numeric);
    const relations=relationRows(sourceCountryId),relation=relations[targetCountryId]||relations[Object.keys(relations).find(k=>canonical(k)===targetCountryId)]||null;
    if(!relation)return{status:'WAIT_DATA',reason:'BILATERAL_RELATION_NOT_OBSERVED'};
    if(skill===null)return{status:'WAIT_DATA',reason:'OWN_ESPIONAGE_CAPABILITY_NOT_OBSERVED'};
    if(counter===null)return{status:'WAIT_DATA',reason:'TARGET_COUNTERINTELLIGENCE_NOT_OBSERVED'};
    const factory=action==='SABOTAGE_FACTORY'?findCovertFactory(targetCountryId):null;
    if(action==='SABOTAGE_FACTORY'&&!factory)return{status:'BLOCKED',reason:'TARGET_OPERATIONAL_FACTORY_NOT_OBSERVED'};
    const hostility=relation.war_state===true||relation.sanctions===true?1:1-(relationScore(relation)??.5);
    const successProbability=clamp(.55+(skill-counter)*.5+hostility*.08,.05,.95);
    const detectionRisk=clamp(.15+(counter-skill)*.55-hostility*.04,.05,.9),rule=GAME_RULES[action];
    return{status:'READY',action,sourceCountryId,targetCountryId,skill,counter,hostility,
      successProbability:Number(successProbability.toFixed(4)),detectionRisk:Number(detectionRisk.toFixed(4)),
      score:Number((successProbability*(1-detectionRisk*.45)).toFixed(4)),factoryId:factory?.factoryId||null,
      factoryCapacity:factory?.capacity??null,cost:rule.cost,durationTurns:rule.durationTurns,
      evidence:{ownEspionageCapability:own.espionageCapability.source,targetCounterIntelligence:target.counterIntelligenceEfficiency.source,
        bilateralRelationObserved:true,targetFactoryObserved:!!factory}
    };
  }
  function invalidateCountry(value){const c=canonical(value);for(const key of [...cache.keys()])if(key.startsWith(c+'|'))cache.delete(key);return true;}
  function invalidateAll(){cache.clear();return true;}
  function diagnostics(){return{version:VERSION,cachedCountryTurns:cache.size,maxCache:MAX_CACHE,cacheScope:'COUNTRY_TURN_SOURCE_VERSION',
    authoritativeStateOnly:true,playerCountryExcludedFromNpcDecisionAuthority:true,wholeWorldScans:0};}
  const API=Object.freeze({VERSION,GAME_RULES,canonicalCountry:canonical,playerCountryId,analyzeCountry,
    selectTarget,evaluateCovertAction,invalidateCountry,invalidateAll,diagnostics});
  g.Omega=g.Omega||{};g.Omega.CountryDecisionAnalysis=API;g.OmegaCountryDecisionAnalysis=API;
})(typeof window!=='undefined'?window:globalThis);
