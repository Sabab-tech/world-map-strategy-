/* OMEGA GLOBAL FINANCE MINISTRY + MACROECONOMIC RUNTIME v1.4.0 */
(function(global){
  'use strict';
  if(global.OmegaFinanceMinistry&&global.OmegaFinanceMinistry.VERSION==='1.4.0')return;
  const VERSION='1.4.0', YEAR_MS=31536000000, DAY_MS=86400000;
  const BASE_RULES={annualizationMs:YEAR_MS,simulationTurnDurationMs:DAY_MS,startingTreasuryPercentOfGDP:2,
    defaultTaxRatePct:18,defaultPolicyInterestRatePct:3,defaultDeficitPercentOfGDPWhenUnobserved:3,
    minimumTaxRatePct:0,maximumTaxRatePct:60,minimumPolicyInterestRatePct:0,maximumPolicyInterestRatePct:40,
    maximumBorrowTransactionPercentOfGDP:5,maximumDebtToGDPForNewBorrowingPct:300,maximumLedgerEntries:500,
    maximumFiscalPeriodHistory:12,maximumFiscalTransactionIds:2048,
    influenceWeights:{gdp:.55,population:.20,foreignExchangeReserves:.15,tradeBalanceToGDP:.10},
    fiscalRiskBounds:{debtToGDPPercent:300,inflationPercent:25,unemploymentPercent:35,deficitToGDPPercent:20},
    automaticNationalReserve:{enabledForNpcCountries:true,policyVersion:2,requiresReconciledFiscalPeriod:true,
      targetCoverageDays:{normal:90,highRisk:120,unknown:120},highRiskIndexThreshold:60,
      coverageTiers:[{id:'BELOW_30_DAYS',maxCoverageDaysExclusive:30,contributionPctOfOperatingSurplus:50},
        {id:'DAYS_30_TO_59',maxCoverageDaysExclusive:60,contributionPctOfOperatingSurplus:40},
        {id:'DAYS_60_TO_89',maxCoverageDaysExclusive:90,contributionPctOfOperatingSurplus:25},
        {id:'DAYS_90_TO_119',maxCoverageDaysExclusive:120,contributionPctOfOperatingSurplus:10},
        {id:'AT_OR_ABOVE_120_DAYS',maxCoverageDaysExclusive:null,contributionPctOfOperatingSurplus:0}]}};
  let DEPARTMENTS=[
    ['cabinet','Executive Cabinet'],['defense','Defense'],['military','Military'],['interior','Home / Interior'],
    ['health','Health'],['education','Education'],['resource','Resources'],['transport','Transport'],['technology','Technology'],
    ['projects','Government Projects'],['foreign','Foreign Affairs'],['trade','Trade'],['economy','Economy'],
    ['statistics','Statistics'],['culture','Culture'],['finance','Finance']
  ];
  let sectorRegistry={schemaVersion:'0.0.0',budgetSectors:[],economicSectors:[],revenueStreams:[]};
  let profiles=[],byCountryId=new Map(),profileDatasetMetadata=null,rules=JSON.parse(JSON.stringify(BASE_RULES)),initialized=false,initPromise=null;
  let selectedCountryCode=null,uiHooksAttached=false,uiContainer=null,activeTab='menu';
  let unregisterSchedulerHandler=null;
  let simulationEventUnsubscribe=null,pendingGameSessionCreatedEvent=null,trustedNewGameSession=null;
  const pristineFinanceModels=new WeakSet();
  let cachedRootState=null,cachedRootEconomy=null;
  const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
  const own=(o,k)=>!!o&&Object.prototype.hasOwnProperty.call(o,k);
  function finite(v){if(typeof v==='number'&&Number.isFinite(v))return v;if(typeof v==='string'&&v.trim()!==''&&Number.isFinite(Number(v)))return Number(v);return null;}
  function clamp(v,min,max){return Math.max(min,Math.min(max,v));}
  function clone(v){if(v===undefined)return undefined;try{return JSON.parse(JSON.stringify(v));}catch(_){return v;}}
  function norm(v){return String(v==null?'':v).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,' AND ').replace(/[^A-Z0-9]+/g,'_').replace(/^_|_$/g,'');}
  function escapeHTML(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
  function fmtMoney(v){
    const n=finite(v);if(n===null)return 'N/A';
    const format=global.OmegaNumberFormat;
    if(format&&typeof format.money==='function')return format.money(n,{unavailable:'N/A'});
    const abs=Math.abs(n);
    const scale=abs>=1e12?{value:1e12,label:'trillion'}:abs>=1e9?{value:1e9,label:'billion'}:abs>=1e6?{value:1e6,label:'million'}:abs>=1e3?{value:1e3,label:'thousand'}:null;
    if(scale){let amount;try{amount=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(abs/scale.value);}catch(_){amount=(abs/scale.value).toFixed(2).replace(/\\.?0+$/,'');}return(n<0?'-':'')+'$'+amount+' '+scale.label;}
    try{return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);}
    catch(_){return(n<0?'-':'')+'$'+Math.abs(n).toLocaleString('en-US',{maximumFractionDigits:0});}
  }
  function fmtNumber(v,digits){
    const n=finite(v);if(n===null)return 'N/A';
    const format=global.OmegaNumberFormat;
    return format&&typeof format.compact==='function'?format.compact(n,{maximumFractionDigits:digits===undefined?2:digits}):n.toLocaleString('en-US',{maximumFractionDigits:digits===undefined?2:digits});
  }
  function fmtPct(v){const n=finite(v);return n===null?'N/A':n.toFixed(2)+'%';}
  function ensureObject(parent,key){if(!isObject(parent[key]))parent[key]={};return parent[key];}
  function financeBucketFor(state,profile,create){
    if(!isObject(state)||!profile)return null;
    const finance=isObject(state.finance)?state.finance:(create?ensureObject(state,'finance'):null);
    if(!finance)return null;
    const keys=[profile.iso3,profile.countryCode,profile.economyKey,norm(profile.name)].filter(Boolean).map(String);
    for(const key of keys)if(isObject(finance[key]))return finance[key];
    if(!create)return null;
    return ensureObject(finance,profile.iso3||profile.countryCode);
  }
  function observedFinanceCash(profile,root){
    const candidates=[root,...stateCandidates().filter(s=>s!==root)];
    for(const state of candidates){
      const cash=finite(financeBucketFor(state,profile,false)?.available);
      if(cash!==null)return Math.max(0,cash);
    }
    return null;
  }
  function reconcileExternalTreasury(profile,model,root,turnNumber=currentTurn(),stepDurationMs){
    if(!profile||!model)return false;
    root=root||rootState();
    if(!ensureFiscalPeriodForTurn(profile,model,finite(turnNumber)??currentTurn(),stepDurationMs))return false;
    const available=finite(financeBucketFor(root,profile,false)?.available);
    const last=finite(model.lastSyncedTreasuryBalanceUsd);
    if(available===null||last===null||Math.abs(available-last)<=0.0001)return false;
    const delta=available-last;
    model.treasuryBalanceUsd=Math.max(0,available);
    model.treasurySource='EXISTING_RUNTIME_FINANCE_AVAILABLE';
    if(Math.abs(delta)>0.01){
      const incoming=delta>0;
      const absAmount=Math.abs(delta);
      model.cumulativeExternalInflowUsd=(finite(model.cumulativeExternalInflowUsd)||0)+(incoming?absAmount:0);
      model.cumulativeExternalOutflowUsd=(finite(model.cumulativeExternalOutflowUsd)||0)+(incoming?0:absAmount);
      model.currentYearExternalInflowUsd=(finite(model.currentYearExternalInflowUsd)||0)+(incoming?absAmount:0);
      model.currentYearExternalOutflowUsd=(finite(model.currentYearExternalOutflowUsd)||0)+(incoming?0:absAmount);
      if(!Array.isArray(model.ledger))model.ledger=[];
      model.ledger.push({turn:finite(turnNumber)??currentTurn(),countryCode:profile.countryCode,department:'external-runtime',
        action:incoming?'EXTERNAL_TREASURY_CREDIT':'EXTERNAL_TREASURY_DEBIT',category:'unclassified_external_cashflow',
        amountUsd:absAmount,balanceAfterUsd:available,source:'EXISTING_GAME_SUBSYSTEM',description:incoming?'Cash received from another game subsystem':'Cash spent by another game subsystem'});
      model.ledger=model.ledger.slice(-Number(rules.maximumLedgerEntries||500));
    }
    model.lastSyncedTreasuryBalanceUsd=available;
    return true;
  }
  function stateCandidates(){
    const raw=[global.Omega&&global.Omega.Simulation&&global.Omega.Simulation.world&&global.Omega.Simulation.world.state,
      global.Omega&&global.Omega.World&&global.Omega.World.state,global.Game&&global.Game.state,global.gameState];
    const out=[];for(const s of raw)if(isObject(s)&&!out.includes(s))out.push(s);return out;
  }
  function rootState(){
    const candidates=stateCandidates();
    if(cachedRootState){
      const cachedIndex=candidates.indexOf(cachedRootState);
      if(cachedIndex>=0&&isObject(cachedRootState.economy)&&cachedRootState.economy===cachedRootEconomy){
        for(let index=0;index<cachedIndex;index++){
          const candidate=candidates[index];
          if(isObject(candidate.economy)&&Object.keys(candidate.economy).length>0){
            cachedRootState=candidate;cachedRootEconomy=candidate.economy;return candidate;
          }
        }
        return cachedRootState;
      }
    }
    const primary=candidates.find(s=>isObject(s.economy)&&Object.keys(s.economy).length>0);
    let root=primary||candidates[0]||null;
    if(!root){global.gameState=global.gameState||{economy:{},population:{},finance:{},simulation:{turn:0}};root=global.gameState;}
    cachedRootState=root;cachedRootEconomy=isObject(root.economy)?root.economy:null;
    return root;
  }
  async function fetchJSON(path){
    if(typeof global.fetchResilient==='function'){const d=await global.fetchResilient(path);if(d&&typeof d==='object')return d;}
    if(typeof global.fetch!=='function')throw new Error('FETCH_UNAVAILABLE:'+path);
    const response=await global.fetch(path+'?v='+encodeURIComponent(VERSION));
    if(!response||response.ok===false)throw new Error('DATA_FETCH_FAILED:'+path);return response.json();
  }
  function indexProfiles(){
    byCountryId=new Map();for(const p of profiles){
      const keys=[p.countryCode,p.iso3,p.numericCode,p.name,p.economyKey,norm(p.name),norm(p.economyKey)].filter(Boolean);
      for(const k of keys){byCountryId.set(String(k).toUpperCase(),p);byCountryId.set(norm(k),p);}
    }
  }
  function resolveProfile(value){
    if(value&&typeof value==='object')value=value.iso3||value.countryCode||value.code||value.id||value.name;
    const raw=String(value==null?'':value).trim();if(!raw)return null;
    return byCountryId.get(raw.toUpperCase())||byCountryId.get(norm(raw))||null;
  }
  function playerCountryProfile(){
    const sim=global.Omega&&global.Omega.Simulation,root=rootState();let value=null;
    try{if(typeof sim?.getPlayerCountryId==='function')value=sim.getPlayerCountryId();}catch(_){}
    value=value||root?.simulation?.session?.playerCountryId||root?.simulation?.playerCountryId||
      global.CountryIOS?.activeCountry||global.Game?.currentActiveCountry||global.currentActiveCountry||'USA';
    return resolveProfile(value)||resolveProfile('USA')||profiles[0]||null;
  }
  function activeSessionFromState(root){
    return root?.simulation?.session||root?.simulation?.gameSession||null;
  }
  function normalizeSessionCreatedPayload(event){
    let payload=event&&event.detail!==undefined?event.detail:
      (event&&event.payload!==undefined?event.payload:event||{});
    if(payload&&payload.payload&&!payload.session&&payload.payload.session)payload=payload.payload;
    const session=isObject(payload?.session)?payload.session:(isObject(payload)?payload:null);
    return session?clone(session):null;
  }
  function trustedSessionRecord(session,evidence){
    if(!isObject(session))return null;
    const sessionId=String(session.sessionId||'').trim();
    const profile=resolveProfile(session.playerCountryId);
    const root=rootState(),activeAtCreation=evidence?.active||activeSessionFromState(root);
    const activeNow=activeSessionFromState(root);
    const createdTurn=finite(session.createdTurn);
    const activeCreatedTurn=finite(activeAtCreation?.createdTurn);
    const committedTurn=finite(activeAtCreation?.lastCommittedTurn)??finite(evidence?.runtimeTurn);
    const runtimeTurn=finite(root?.simulation?.turn);
    const nowStatus=String(activeNow?.status||'').toUpperCase();
    if(!sessionId||!profile||!activeAtCreation||!activeNow||
      String(session.status||'').toUpperCase()!=='READY'||
      String(activeAtCreation.status||'').toUpperCase()!=='READY'||
      !['READY','RUNNING','PAUSED'].includes(nowStatus)||
      String(activeAtCreation.sessionId||'')!==sessionId||
      String(activeNow.sessionId||'')!==sessionId||
      resolveProfile(activeAtCreation.playerCountryId)?.countryCode!==profile.countryCode||
      resolveProfile(activeNow.playerCountryId)?.countryCode!==profile.countryCode||
      createdTurn===null||createdTurn<0||createdTurn>1||
      activeCreatedTurn!==createdTurn||
      createdTurn!==activeCreatedTurn||finite(activeNow.createdTurn)!==createdTurn||
      committedTurn!==createdTurn||
      (runtimeTurn!==null&&runtimeTurn>committedTurn)||
      getPlayerCode()!==profile.countryCode)return null;
    return{sessionId,countryCode:profile.countryCode,createdTurn,committedTurn};
  }
  function trustedSessionMatchesProfile(profile,root){
    const trusted=trustedNewGameSession;
    if(!trusted||trusted.createdTurn>1||!profile||trusted.countryCode!==profile.countryCode)return false;
    const state=root||rootState(),active=activeSessionFromState(state);
    const runtimeTurn=finite(state?.simulation?.turn);
    const activeCommittedTurn=finite(active?.lastCommittedTurn);
    return !!active&&String(active.sessionId||'')===trusted.sessionId&&
      resolveProfile(active.playerCountryId)?.countryCode===trusted.countryCode&&
      finite(active.createdTurn)===trusted.createdTurn&&
      ['READY','RUNNING','PAUSED'].includes(String(active.status||'').toUpperCase())&&
      (activeCommittedTurn===null||activeCommittedTurn<=trusted.committedTurn)&&
      (runtimeTurn===null||runtimeTurn<=trusted.committedTurn);
  }
  function canCapturePristineOpening(model,profile,root){
    if(!model||!pristineFinanceModels.has(model))return false;
    const account=model.fiscalPeriodAccount;
    if(account&&account.openingBalanceSource!=='LEGACY_OPENING_NOT_RECORDED')return false;
    if(finite(model.lastProcessedTurn)!==null||finite(model.revision)!==0||
      (Array.isArray(model.ledger)&&model.ledger.length>0)||
      (Array.isArray(model.fiscalPeriodHistory)&&model.fiscalPeriodHistory.length>0))return false;
    const flowKeys=['currentYearTaxRevenueUsd','currentYearSpendingUsd','currentYearBorrowingUsd',
      'currentYearInterestUsd','currentYearDebtPrincipalRepaymentUsd',
      'currentYearExternalInflowUsd','currentYearExternalOutflowUsd'];
    if(flowKeys.some(key=>Math.abs(finite(model[key])||0)>0.0001))return false;
    const treasury=finite(model.treasuryBalanceUsd),last=finite(model.lastSyncedTreasuryBalanceUsd);
    const available=finite(financeBucketFor(root,profile,false)?.available);
    return treasury!==null&&last!==null&&Math.abs(treasury-last)<=0.0001&&
      (available===null||Math.abs(available-last)<=0.0001);
  }
  function acceptGameSessionCreated(event,evidence){
    const session=normalizeSessionCreatedPayload(event);
    if(!session)return false;
    const root=rootState();
    const snapshot=evidence||{
      active:clone(activeSessionFromState(root)),
      runtimeTurn:finite(root?.simulation?.turn)
    };
    if(!profiles.length||!byCountryId.size){
      pendingGameSessionCreatedEvent={session:clone(session),evidence:snapshot};
      return false;
    }
    const record=trustedSessionRecord(session,snapshot);
    if(!record)return false;
    trustedNewGameSession=record;
    if(!initialized)return true;
    const profile=resolveProfile(record.countryCode);
    const model=profile?ensureFinanceState(profile,root):null;
    if(!canCapturePristineOpening(model,profile,root)||!trustedSessionMatchesProfile(profile,root))return false;
    const periodIndex=Math.max(0,Math.floor(finite(model.fiscalYearIndex)||0));
    beginFiscalPeriodAccount(model,periodIndex,record.createdTurn,model.treasuryBalanceUsd,
      String(model.treasurySource||'NEW_GAME_FINANCE_OPENING'),fiscalOpeningQuality(model),
      'COMPLETE_FROM_PERIOD_START');
    pristineFinanceModels.delete(model);
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:profile.countryCode,
      action:'TRUSTED_NEW_GAME_FISCAL_OPENING',turn:record.createdTurn,revision:model.revision});
    return true;
  }
  function attachSimulationEventBus(){
    if(typeof global.addEventListener==='function'){
      global.addEventListener('OMEGA_GAME_SESSION_CREATED',acceptGameSessionCreated);
    }
    const runtime=global.Omega&&(global.Omega.SimulationRuntime||global.Omega.Simulation);
    const ledger=runtime&&runtime.events;
    if(!simulationEventUnsubscribe&&ledger&&typeof ledger.subscribe==='function'){
      try{
        simulationEventUnsubscribe=ledger.subscribe('OMEGA_GAME_SESSION_CREATED',row=>
          acceptGameSessionCreated(row&&row.payload!==undefined?row.payload:row));
      }catch(_){simulationEventUnsubscribe=null;}
    }
  }
  function viewedCountryProfile(){
    const contextual=resolveProfile(global.OmegaMinistryViewCountry);
    if(contextual){selectedCountryCode=contextual.countryCode;return contextual;}
    return resolveProfile(selectedCountryCode)||playerCountryProfile();
  }
  function isPlayable(p){return !!p&&p.profileStatus!=='UNAVAILABLE'&&finite(p.indicators?.gdpCurrentUsd)>0;}
  function currentTurn(){
    const s=rootState(),vals=[s?.simulation?.turn,s?.simulation?.currentTurn,s?.turn,global.Omega?.Simulation?.clock?.turn];
    for(const v of vals){const n=finite(v);if(n!==null)return n;}return 0;
  }
  function getEconomyRecord(p){
    if(!p||!p.economyKey)return null;
    for(const s of stateCandidates()){const e=s?.economy?.[p.economyKey];if(isObject(e))return e;}
    return isObject(p.sourceValues)?p.sourceValues:null;
  }
  function modelProfileIndicators(p,e){
    const base=p?.indicators||{};e=e||p?.sourceValues||{};
    const gdp=finite(e.gdp)??finite(base.gdpCurrentUsd),growth=finite(e.gdp_growth)??finite(base.gdpGrowthPct);
    const inflation=finite(e.inflation)??finite(base.inflationRatePct),unemployment=finite(e.unemployment_rate)??finite(base.unemploymentRatePct);
    const debt=finite(e.debt)??finite(base.publicDebtUsd),balance=finite(e.budget_balance)??finite(base.governmentBudgetBalanceUsd);
    const trade=finite(e.trade_balance)??finite(base.tradeBalanceUsd),reserves=finite(e.reserves)??finite(base.foreignExchangeReservesUsd);
    const pop=finite(p?.populationValues?.population_2015)??finite(base.population2015);
    const pct=(a,b)=>a!==null&&b!==null&&b>0?Number((a/b*100).toFixed(4)):null;
    const per=(a,b)=>a!==null&&b!==null&&b>0?Number((a/b).toFixed(2)):null;
    return {gdpCurrentUsd:gdp,gdpGrowthPct:growth,inflationRatePct:inflation,unemploymentRatePct:unemployment,
      governmentBudgetBalanceUsd:balance,publicDebtUsd:debt,tradeBalanceUsd:trade,foreignExchangeReservesUsd:reserves,
      exchangeRateLocalPerUsd:finite(e.exchange_rate_usd)??finite(base.exchangeRateLocalPerUsd),population2015:pop,
      gdpPerCapitaUsd:per(gdp,pop),publicDebtToGdpPct:pct(debt,gdp),budgetBalanceToGdpPct:pct(balance,gdp),
      tradeBalanceToGdpPct:pct(trade,gdp),reservesToGdpPct:pct(reserves,gdp),debtPerCapitaUsd:per(debt,pop),
      policyInterestRatePct:null,taxRevenueUsd:null,governmentRevenueUsd:null,governmentExpenditureUsd:null,
      exportsUsd:null,importsUsd:null,currentAccountBalanceUsd:null,currentAccountToGdpPct:null};
  }
  function budgetSectorById(id){return (sectorRegistry.budgetSectors||[]).find(s=>s.id===String(id))||null;}
  function initializeSectorAllocations(model){
    if(!model)return;
    if(!isObject(model.allocations))model.allocations={};
    const sectors=Array.isArray(sectorRegistry.budgetSectors)?sectorRegistry.budgetSectors:[];
    if(!sectors.length)return;
    const envelope=Math.max(0,finite(model.fiscalModel?.annualSpendingUsd)??0);
    let present=[];
    for(const s of sectors){
      const a=model.allocations[s.id];
      if(!isObject(a))continue;
      let share=finite(a.sharePct);
      if(share===null){
        const oldBudget=finite(a.budgetUsd);
        share=envelope>0&&oldBudget!==null?Math.max(0,oldBudget/envelope*100):Number(s.defaultSharePct)||0;
        a.sharePct=share;
      }
      a.department=s.id;
      a.spentUsd=Math.max(0,finite(a.spentUsd)||0);
      present.push({id:s.id,sharePct:Math.max(0,share),priorBudget:finite(a.budgetUsd)});
    }
    const presentIds=new Set(present.map(x=>x.id));
    const currentShare=present.reduce((n,x)=>n+x.sharePct,0);
    const missing=sectors.filter(s=>!presentIds.has(s.id));
    const defaultTotal=missing.reduce((n,s)=>n+(Number(s.defaultSharePct)||0),0);
    const unassigned=Math.max(0,100-currentShare);
    for(const s of missing){
      const share=defaultTotal>0?unassigned*(Number(s.defaultSharePct)||0)/defaultTotal:0;
      model.allocations[s.id]={department:s.id,sharePct:share,budgetUsd:envelope*share/100,spentUsd:0,
        remainingUsd:envelope*share/100,updatedTurn:currentTurn(),source:'OMEGA_DEFAULT_BUDGET_PLAN'};
    }
    for(const s of sectors){
      const a=model.allocations[s.id];
      if(!isObject(a))continue;
      const share=Math.max(0,finite(a.sharePct)||0);
      a.sharePct=share;
      a.budgetUsd=Math.max(0,envelope*share/100);
      a.remainingUsd=Math.max(0,a.budgetUsd-(finite(a.spentUsd)||0));
    }
    if(finite(model.minimumReserveTargetUsd)===null)model.minimumReserveTargetUsd=0;
  }
  function budgetTotals(model){
    const rows=(sectorRegistry.budgetSectors||[]).map(s=>{
      const a=model?.allocations?.[s.id]||{};
      return {id:s.id,name:s.name,icon:s.icon,sharePct:Math.max(0,finite(a.sharePct)||0),
        budgetUsd:Math.max(0,finite(a.budgetUsd)||0),spentUsd:Math.max(0,finite(a.spentUsd)||0),
        remainingUsd:Math.max(0,finite(a.remainingUsd)||0),defaultSharePct:Number(s.defaultSharePct)||0,
        description:s.description,updatedTurn:a.updatedTurn??null};
    });
    const totalSharePct=rows.reduce((n,x)=>n+x.sharePct,0);
    const envelope=Math.max(0,finite(model?.fiscalModel?.annualSpendingUsd)||0);
    const totalAllocatedUsd=rows.reduce((n,x)=>n+x.budgetUsd,0);
    const totalSpentUsd=rows.reduce((n,x)=>n+x.spentUsd,0);
    return {rows,envelopeUsd:envelope,totalSharePct,unallocatedSharePct:Math.max(0,100-totalSharePct),
      overAllocatedSharePct:Math.max(0,totalSharePct-100),totalAllocatedUsd,totalSpentUsd,
      totalRemainingUsd:rows.reduce((n,x)=>n+x.remainingUsd,0),unallocatedBudgetUsd:Math.max(0,envelope-totalAllocatedUsd)};
  }
  function revenueState(p,model,metrics,root){
    root=root||rootState();
    const fb=financeBucketFor(root,p,false)||{};
    const resourceFiscal=isObject(fb.resourceFiscal)?fb.resourceFiscal:{};
    const cumulativeFiscal=isObject(resourceFiscal.cumulative)?resourceFiscal.cumulative:{};
    const currentFiscal=isObject(resourceFiscal.thisTurn)?resourceFiscal.thisTurn:{};
    const recordedRevenue=finite(fb.revenue);
    const recordedTax=finite(fb.taxRevenue);
    const recordedResourceCurrent=finite(fb.resourceBudgetContributionThisTurn)??finite(currentFiscal.total);
    const recordedResourceCumulative=finite(fb.resourceBudgetContribution)??finite(cumulativeFiscal.total);
    const resourceCumulativeSafe=recordedResourceCumulative===null?null:Math.max(0,recordedResourceCumulative);
    const nonTax=recordedRevenue!==null&&recordedTax!==null?
      Math.max(0,recordedRevenue-recordedTax-(resourceCumulativeSafe??0)):null;
    const extraCandidates=[
      ['tradeDuties','Trade duties and customs',[fb.tradeTariffRevenue,fb.customsRevenue,fb.tradeDutyRevenue]],
      ['stateEnterprise','State-owned enterprise dividends',[fb.stateEnterpriseRevenue,fb.dividendsReceived]],
      ['fees','Licences, fees and service charges',[fb.serviceFeeRevenue,fb.licenceRevenue]],
      ['foreignTransfers','Grants and external transfers',[fb.externalTransfers,fb.grantsReceived,fb.foreignAidRevenue]]
    ];
    const rows=[
      {id:'tax',name:'Modeled public tax receipts',type:'MODELED',amountUsd:finite(model?.fiscalModel?.annualRevenueUsd),basis:'Annual projection',available:finite(model?.fiscalModel?.annualRevenueUsd)!==null},
      {id:'resourceCurrent',name:'Recorded resource receipts this turn',type:'RECORDED_RUNTIME',amountUsd:recordedResourceCurrent,basis:'Current simulation turn',available:recordedResourceCurrent!==null},
      {id:'resourceCumulative',name:'Recorded resource receipts cumulative',type:'RECORDED_RUNTIME',amountUsd:resourceCumulativeSafe,basis:'Runtime cumulative total',available:resourceCumulativeSafe!==null},
      {id:'recordedTax',name:'Tax receipts recorded to date',type:'RECORDED_RUNTIME',amountUsd:recordedTax,basis:'finance.taxRevenue',available:recordedTax!==null},
      {id:'recordedRevenue',name:'All recorded government revenue',type:'RECORDED_RUNTIME',amountUsd:recordedRevenue,basis:'finance.revenue',available:recordedRevenue!==null},
      {id:'otherRecorded',name:'Other recorded non-tax revenue',type:'RECORDED_RUNTIME',amountUsd:nonTax,basis:'Recorded total less tax and resource receipts',available:nonTax!==null},
      ...extraCandidates.map(([id,name,candidates])=>{
        const found=candidates.map(finite).find(v=>v!==null)??null;
        return {id,name,type:'RECORDED_RUNTIME',amountUsd:found,basis:'Existing runtime field only',available:found!==null};
      })
    ];
    const industries=(sectorRegistry.economicSectors||[]).map(s=>{
      const output=finite(metrics?.gdpCurrentUsd)===null?null:metrics.gdpCurrentUsd*(Number(s.outputSharePct)||0)/100;
      const tax=finite(model?.fiscalModel?.annualRevenueUsd)===null?null:model.fiscalModel.annualRevenueUsd*(Number(s.taxReceiptSharePct)||0)/100;
      return {id:s.id,name:s.name,icon:s.icon,budgetSectorId:s.budgetSectorId||null,
        outputSharePct:Number(s.outputSharePct)||0,taxReceiptSharePct:Number(s.taxReceiptSharePct)||0,
        estimatedOutputUsd:output,projectedTaxReceiptUsd:tax,
        collectedTaxReceiptsUsd:Math.max(0,finite(model?.currentYearSectorReceiptsUsd?.[s.id])||0),type:'MODELED_ESTIMATE'};
    });
    return {rows,industries,recordedRevenueUsd:recordedRevenue,recordedTaxRevenueUsd:recordedTax,
      recordedResourceCurrentUsd:recordedResourceCurrent,recordedResourceCumulativeUsd:resourceCumulativeSafe,
      modelRevenueUsd:finite(model?.fiscalModel?.annualRevenueUsd),modelTaxTakePct:finite(model?.policy?.taxRatePct)};
  }
  function actualCashflow(model){
    return (finite(model?.currentYearTaxRevenueUsd)||0)+(finite(model?.currentYearBorrowingUsd)||0)
      +(finite(model?.currentYearExternalInflowUsd)||0)
      -(finite(model?.currentYearSpendingUsd)||0)-(finite(model?.currentYearExternalOutflowUsd)||0)
      -(finite(model?.currentYearInterestUsd)||0)-(finite(model?.currentYearDebtPrincipalRepaymentUsd)||0);
  }
  function fiscalFlowComponents(model){
    return{
      taxRevenueUsd:Math.max(0,finite(model?.currentYearTaxRevenueUsd)||0),
      borrowingProceedsUsd:Math.max(0,finite(model?.currentYearBorrowingUsd)||0),
      externalCreditsUsd:Math.max(0,finite(model?.currentYearExternalInflowUsd)||0),
      governmentSpendingUsd:Math.max(0,finite(model?.currentYearSpendingUsd)||0),
      interestPaidUsd:Math.max(0,finite(model?.currentYearInterestUsd)||0),
      principalRepaymentUsd:Math.max(0,finite(model?.currentYearDebtPrincipalRepaymentUsd)||0),
      externalDebitsUsd:Math.max(0,finite(model?.currentYearExternalOutflowUsd)||0)
    };
  }
  function updateFiscalPeriodAccount(model,turn=currentTurn()){
    if(!isObject(model?.fiscalPeriodAccount))return null;
    const account=model.fiscalPeriodAccount,flows=fiscalFlowComponents(model);
    const inflows=flows.taxRevenueUsd+flows.borrowingProceedsUsd+flows.externalCreditsUsd;
    const outflows=flows.governmentSpendingUsd+flows.interestPaidUsd+flows.principalRepaymentUsd+flows.externalDebitsUsd;
    const opening=finite(account.openingBalanceUsd),closing=finite(model.treasuryBalanceUsd);
    const complete=account.flowCoverage==='COMPLETE_FROM_PERIOD_START'&&opening!==null&&closing!==null;
    const expected=complete?opening+inflows-outflows:null;
    const variance=complete?closing-expected:null;
    const tolerance=Math.max(0.01,Math.max(Math.abs(closing||0),Math.abs(expected||0))*1e-8);
    const reconciled=complete&&Math.abs(variance)<=tolerance;
    account.periodLabel=String(Number(rules.baselineYear||2015)+(finite(account.periodIndex)||0));
    account.currency='USD';
    account.flowComponents=flows;
    account.totalInflowsUsd=inflows;
    account.totalOutflowsUsd=outflows;
    account.closingBalanceUsd=closing;
    account.closingBalanceSource=String(model.treasurySource||'FINANCE_MINISTRY_RUNTIME');
    account.expectedClosingBalanceUsd=expected;
    account.varianceUsd=variance;
    account.updatedTurn=turn;
    account.reconciliationStatus=!complete?'PARTIAL':(reconciled?
      (account.openingBalanceQuality==='MODELLED'?'MODELLED_RECONCILED':'GAME_STATE_RECONCILED'):'UNRECONCILED');
    account.status=account.reconciliationStatus;
    return account;
  }
  function financeCalendarDateForTurn(turnNumber,stepMs,root){
    const clock=global.Omega?.Simulation?.clock||{};
    const dt=Math.max(1,finite(stepMs)??finite(clock.stepDurationMs)??Number(rules.simulationTurnDurationMs||DAY_MS));
    let start=finite(clock.startEpochMs);
    if(start===null){
      const observed=Date.parse(root?.simulation?.date||'');
      const observedTurn=Math.max(0,Math.floor(finite(root?.simulation?.turn)??currentTurn()));
      if(Number.isFinite(observed))start=observed-Math.max(0,observedTurn-1)*dt;
    }
    if(start===null)start=Date.UTC(Number(rules.baselineYear||2015),0,1);
    return new Date(start+Math.max(0,Math.floor(finite(turnNumber)||0)-1)*dt);
  }
  function financeMonthKey(date){
    return String(date.getUTCFullYear())+'-'+String(date.getUTCMonth()+1).padStart(2,'0');
  }
  function financeMonthOrdinal(date){return date.getUTCFullYear()*12+date.getUTCMonth();}
  function newMonthlyFiscalAccount(profile,date,turnNumber,openingBalance,openingSource,coverage){
    const year=date.getUTCFullYear(),month=date.getUTCMonth()+1;
    return{
      periodKey:financeMonthKey(date),year,month,periodLabel:date.toLocaleString('en-US',{month:'long',timeZone:'UTC'})+' '+year,
      startDate:date.toISOString().slice(0,10),lastProcessedDate:null,startTurn:turnNumber,
      lastProcessedTurn:turnNumber-1,processedTurns:0,processedDateKeys:[],gapTurns:0,
      openingBalanceUsd:finite(openingBalance),openingBalanceSource:String(openingSource||'OBSERVED_FINANCE_RUNTIME_BALANCE'),
      closingBalanceUsd:finite(openingBalance),taxRevenueUsd:0,interestPaidUsd:0,
      ledgerTransactionCount:0,ledgerTransactionIds:[],calendarCoverageStatus:String(coverage||'PARTIAL_FROM_FIRST_RECORDED_TURN'),
      countryCode:profile.countryCode,updatedTurn:turnNumber-1
    };
  }
  function pushMonthlyFiscalHistory(store,row){
    store.history=Array.isArray(store.history)?store.history:[];
    store.history.push(row);
    const limit=Math.max(12,Math.floor(finite(rules.maximumMonthlyFiscalCloseHistory)||60));
    if(store.history.length>limit)store.history.splice(0,store.history.length-limit);
    store.lastClosedPeriodKey=row.periodKey;
    store.revision=(finite(store.revision)||0)+1;
  }
  function closeMonthlyFiscalAccount(model,profile,account,closingBalance,closingTurn){
    if(!isObject(account))return null;
    const year=Number(account.year),month=Number(account.month),daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
    const lastDate=account.lastProcessedDate?new Date(account.lastProcessedDate+'T00:00:00.000Z'):null;
    const dates=Array.isArray(account.processedDateKeys)?account.processedDateKeys:[];
    const fullCalendarMonth=account.startDate===String(year)+'-'+String(month).padStart(2,'0')+'-01'&&
      !!lastDate&&lastDate.getUTCDate()===daysInMonth&&dates.length===daysInMonth&&
      Math.max(0,Math.floor(finite(account.gapTurns)||0))===0;
    const startTurn=Math.max(0,Math.floor(finite(account.startTurn)||0));
    const endTurn=Math.max(startTurn-1,Math.floor(finite(account.lastProcessedTurn)??closingTurn??startTurn-1));
    const ledger=Array.isArray(model.ledger)?model.ledger:[];
    const entries=ledger.filter(row=>Number.isFinite(Number(row?.turn))&&Number(row.turn)>=startTurn&&Number(row.turn)<=endTurn);
    const ledgerIds=entries.map(row=>String(row.transactionId||'')).filter(Boolean).slice(-100);
    const oldestRetainedTurn=ledger.length?finite(ledger[0]?.turn):null;
    const ledgerCoverage=entries.length===0?'NO_POSTED_LEDGER_ENTRIES_OBSERVED':
      oldestRetainedTurn!==null&&oldestRetainedTurn<=startTurn?'RETAINED_WINDOW_INCLUDES_PERIOD_START':'POSSIBLY_TRUNCATED_LEDGER_WINDOW';
    return{
      schemaVersion:1,periodKey:account.periodKey,year,month,periodLabel:account.periodLabel,
      startDate:account.startDate,endDate:account.lastProcessedDate||null,startTurn,endTurn,
      processedTurns:Math.max(0,Math.floor(finite(account.processedTurns)||0)),
      processedCalendarDays:dates.length,gapTurns:Math.max(0,Math.floor(finite(account.gapTurns)||0)),
      openingBalanceUsd:finite(account.openingBalanceUsd),closingBalanceUsd:finite(closingBalance),
      netTreasuryChangeUsd:finite(account.openingBalanceUsd)!==null&&finite(closingBalance)!==null?
        Number((closingBalance-account.openingBalanceUsd).toFixed(2)):null,
      taxRevenueUsd:Number((finite(account.taxRevenueUsd)||0).toFixed(2)),
      interestPaidUsd:Number((finite(account.interestPaidUsd)||0).toFixed(2)),
      ledgerTransactionCount:entries.length,ledgerTransactionIds:ledgerIds,ledgerCoverage,
      status:fullCalendarMonth?'CLOSED':'PARTIAL',
      calendarCoverageStatus:fullCalendarMonth?'FULL_CALENDAR_MONTH':'INCOMPLETE_CALENDAR_COVERAGE',
      reconciliationStatus:'OBSERVED_ONLY_NO_TREASURY_REPOST',
      treasuryPosting:false,
      authority:'OMEGA_FINANCE_MINISTRY_RUNTIME',
      source:'CALENDAR_MONTH_BOUNDARY'
    };
  }
  function prepareMonthlyFiscalPeriod(model,profile,turnNumber,stepMs,root){
    if(!isObject(model.monthlyFiscalCloseV1)){
      model.monthlyFiscalCloseV1={schemaVersion:1,history:[],current:null,lastClosedPeriodKey:null,revision:0};
    }
    const store=model.monthlyFiscalCloseV1;
    if(!Array.isArray(store.history))store.history=[];
    const date=financeCalendarDateForTurn(turnNumber,stepMs,root),key=financeMonthKey(date);
    if(!isObject(store.current)){
      store.current=newMonthlyFiscalAccount(profile,date,turnNumber,model.treasuryBalanceUsd,
        model.treasurySource,'PARTIAL_FROM_FIRST_RECORDED_TURN');
      return store.current;
    }
    if(store.current.periodKey!==key){
      const previous=store.current;
      const skipped=Math.max(0,Math.floor(finite(turnNumber)||0)-1-Math.floor(finite(previous.lastProcessedTurn)||0));
      if(skipped>0)previous.gapTurns=(finite(previous.gapTurns)||0)+skipped;
      const closed=closeMonthlyFiscalAccount(model,profile,previous,model.treasuryBalanceUsd,turnNumber-1);
      if(closed)pushMonthlyFiscalHistory(store,closed);
      const previousDate=new Date(Date.UTC(Number(previous.year),Number(previous.month)-1,1));
      const difference=Math.max(1,financeMonthOrdinal(date)-financeMonthOrdinal(previousDate));
      for(let offset=1;offset<difference;offset++){
        const missingDate=new Date(Date.UTC(Number(previous.year),Number(previous.month)-1+offset,1));
        const missingKey=financeMonthKey(missingDate);
        pushMonthlyFiscalHistory(store,{
          schemaVersion:1,periodKey:missingKey,year:missingDate.getUTCFullYear(),month:missingDate.getUTCMonth()+1,
          periodLabel:missingDate.toLocaleString('en-US',{month:'long',timeZone:'UTC'})+' '+missingDate.getUTCFullYear(),
          startDate:missingKey+'-01',endDate:null,startTurn:null,endTurn:null,processedTurns:0,
          processedCalendarDays:0,gapTurns:0,openingBalanceUsd:null,closingBalanceUsd:null,
          netTreasuryChangeUsd:null,taxRevenueUsd:null,interestPaidUsd:null,ledgerTransactionCount:0,
          ledgerTransactionIds:[],ledgerCoverage:'NO_FINANCE_TURNS_OBSERVED',status:'GAP',
          calendarCoverageStatus:'NO_FINANCE_TURNS_OBSERVED',reconciliationStatus:'UNOBSERVED_PERIOD',
          treasuryPosting:false,authority:'OMEGA_FINANCE_MINISTRY_RUNTIME',source:'MISSED_CALENDAR_MONTH'
        });
      }
      store.current=newMonthlyFiscalAccount(profile,date,turnNumber,model.treasuryBalanceUsd,
        'OBSERVED_AT_CALENDAR_PERIOD_ENTRY',difference>1?'NEW_PERIOD_AFTER_GAP':'PARTIAL_FROM_PERIOD_ENTRY');
    }
    const current=store.current;
    const lastTurn=Math.floor(finite(current.lastProcessedTurn)||0);
    if(turnNumber>lastTurn+1){
      current.gapTurns=(finite(current.gapTurns)||0)+(turnNumber-lastTurn-1);
      current.calendarCoverageStatus='GAP_DETECTED';
    }
    return current;
  }
  function recordMonthlyFiscalTurn(model,turnNumber,stepMs,income,interest,root){
    const store=model.monthlyFiscalCloseV1,current=store?.current;
    if(!isObject(current)||turnNumber<=Math.floor(finite(current.lastProcessedTurn)||0))return false;
    const date=financeCalendarDateForTurn(turnNumber,stepMs,root);
    const dateKey=date.toISOString().slice(0,10);
    current.processedTurns=Math.max(0,Math.floor(finite(current.processedTurns)||0))+1;
    current.processedDateKeys=Array.isArray(current.processedDateKeys)?current.processedDateKeys:[];
    if(!current.processedDateKeys.includes(dateKey))current.processedDateKeys.push(dateKey);
    current.lastProcessedDate=dateKey;current.lastProcessedTurn=turnNumber;
    current.taxRevenueUsd=(finite(current.taxRevenueUsd)||0)+(finite(income)||0);
    current.interestPaidUsd=(finite(current.interestPaidUsd)||0)+(finite(interest)||0);
    current.closingBalanceUsd=finite(model.treasuryBalanceUsd);
    current.updatedTurn=turnNumber;
    current.periodKey=financeMonthKey(date);
    return true;
  }
  function automaticNationalReserveRisk(profile) {
    const metrics = modelProfileIndicators(profile, getEconomyRecord(profile) || {});
    const bounds = rules.fiscalRiskBounds || {};
    const checks = [
      { id: 'DEBT_TO_GDP', key: 'publicDebtToGdpPct', limit: Number(bounds.debtToGDPPercent || 300), weight: 0.40, transform: function (value) { return value; } },
      { id: 'INFLATION', key: 'inflationRatePct', limit: Number(bounds.inflationPercent || 25), weight: 0.25, transform: function (value) { return Math.max(0, value); } },
      { id: 'UNEMPLOYMENT', key: 'unemploymentRatePct', limit: Number(bounds.unemploymentPercent || 35), weight: 0.20, transform: function (value) { return Math.max(0, value); } },
      { id: 'DEFICIT_TO_GDP', key: 'budgetBalanceToGdpPct', limit: Number(bounds.deficitToGDPPercent || 20), weight: 0.15, transform: function (value) { return Math.max(0, -value); } }
    ];
    const evidence = checks.map(function (item) {
      const raw = finite(metrics[item.key]);
      const value = raw === null ? null : item.transform(raw);
      return { id: item.id, status: value === null ? 'UNKNOWN' : 'KNOWN',
        value: value, limit: item.limit, weight: item.weight,
        source: value === null ? null : 'FINANCE_COUNTRY_INDICATORS.' + item.key };
    });
    const known = evidence.filter(function (item) { return item.status === 'KNOWN'; });
    const totalWeight = known.reduce(function (sum, item) { return sum + item.weight; }, 0);
    const index = totalWeight > 0 ? Number((known.reduce(function (sum, item) {
      return sum + Math.max(0, Math.min(100, item.value / item.limit * 100)) * item.weight;
    }, 0) / totalWeight).toFixed(2)) : null;
    const complete = known.length === checks.length;
    const threshold = Math.max(0, Math.min(100, finite(rules.automaticNationalReserve?.highRiskIndexThreshold) ?? 60));
    const status = index !== null && index >= threshold ? 'HIGH' : complete ? 'NORMAL' : 'UNKNOWN';
    return { status: status, index: index, complete: complete, threshold: threshold, evidence: evidence };
  }
  function reserveCoverageTier(coverageDays) {
    const tiers = rules.automaticNationalReserve?.coverageTiers;
    if (!Array.isArray(tiers) || !tiers.length || coverageDays === null) return null;
    for (const tier of tiers) {
      const upper = finite(tier.maxCoverageDaysExclusive);
      if (upper === null || coverageDays < upper)
        return { id: String(tier.id || 'UNSPECIFIED'),
          ratePct: Math.max(0, Math.min(100, finite(tier.contributionPctOfOperatingSurplus) ?? 0)) };
    }
    return null;
  }
  function ensureAutomaticNationalReserve(profile, model) {
    const policy = rules.automaticNationalReserve || {};
    if (!profile || !model || policy.enabledForNpcCountries !== true ||
        String(profile.countryCode || '').toUpperCase() === String(getPlayerCode() || '').toUpperCase()) return null;
    if (!isObject(model.nationalReserve)) {
      model.nationalReserve = {
        schemaVersion: 2, policyVersion: 2, currency: 'USD', balanceUsd: 0, periodOpeningBalanceUsd: 0,
        currentPeriodContributionUsd: 0, lifetimeContributionsUsd: 0, lifetimeReleasesUsd: 0,
        lifetimeShortfallsUsd: 0, operatingSurplusWatermarkUsd: 0,
        sourceAuthority: 'OMEGA_FINANCE_MINISTRY', status: 'AWAITING_RECONCILED_FISCAL_PERIOD'
      };
    }
    const reserve = model.nationalReserve;
    for (const key of ['balanceUsd', 'periodOpeningBalanceUsd', 'currentPeriodContributionUsd',
      'lifetimeContributionsUsd', 'lifetimeReleasesUsd', 'lifetimeShortfallsUsd']) {
      reserve[key] = Math.max(0, finite(reserve[key]) || 0);
    }
    reserve.schemaVersion = 2;
    reserve.policyVersion = 2;
    reserve.currency = 'USD';
    reserve.sourceAuthority = 'OMEGA_FINANCE_MINISTRY';
    if (finite(reserve.periodIndex) === null)
      reserve.periodIndex = Math.max(0, Math.floor(finite(model.fiscalYearIndex) || 0));
    // Preserve prior fixed-rate progress; migration must not reset balances or rebook old surplus.
    if (finite(reserve.operatingSurplusWatermarkUsd) === null)
      reserve.operatingSurplusWatermarkUsd = Math.max(0, finite(reserve.operatingSurplusUsd) || 0);
    if (finite(reserve.lastContributionUsd) === null) reserve.lastContributionUsd = 0;
    if (finite(reserve.lastReleaseUsd) === null) reserve.lastReleaseUsd = 0;
    if (finite(reserve.lastShortfallUsd) === null) reserve.lastShortfallUsd = 0;
    return reserve;
  }
  function updateAutomaticNationalReserve(profile, model, turnNumber = currentTurn()) {
    const policy = rules.automaticNationalReserve || {};
    const reserve = ensureAutomaticNationalReserve(profile, model);
    if (!reserve) return null;
    const cash = Math.max(0, finite(model.treasuryBalanceUsd) || 0);
    let balance = Math.max(0, finite(reserve.balanceUsd) || 0);
    reserve.lastContributionUsd = 0;
    if (balance > cash) {
      const shortfall = balance - cash;
      balance = cash;
      reserve.lifetimeShortfallsUsd = Number((reserve.lifetimeShortfallsUsd + shortfall).toFixed(2));
      reserve.lastShortfallUsd = Number(shortfall.toFixed(2));
      reserve.lastShortfallTurn = turnNumber;
      reserve.lastShortfallReason = 'EXTERNAL_TREASURY_CASH_FELL_BELOW_PROTECTED_RESERVE';
      if (reserve.periodOpeningBalanceUsd > cash) reserve.periodOpeningBalanceUsd = cash;
    }
    reserve.balanceUsd = Number(balance.toFixed(2));
    reserve.currentPeriodContributionUsd = Number(Math.max(0, reserve.balanceUsd -
      Math.min(Math.max(0, finite(reserve.periodOpeningBalanceUsd) || 0), reserve.balanceUsd)).toFixed(2));
    const account = model.fiscalPeriodAccount;
    const allowedStatuses = ['GAME_STATE_RECONCILED', 'MODELLED_RECONCILED'];
    if (policy.requiresReconciledFiscalPeriod !== false &&
        (!account || account.flowCoverage !== 'COMPLETE_FROM_PERIOD_START' ||
          !allowedStatuses.includes(String(account.reconciliationStatus || account.status || '').toUpperCase()))) {
      reserve.status = 'WAITING_FOR_RECONCILED_FISCAL_PERIOD';
      reserve.lastCalculatedTurn = turnNumber;
      reserve.availableForGeneralSpendingUsd = Number(Math.max(0, cash - reserve.balanceUsd).toFixed(2));
      reserve.coverageDays = null;
      reserve.coverageStatus = 'UNKNOWN';
      reserve.selectedTier = 'UNKNOWN_UNRECONCILED_FISCAL_PERIOD';
      reserve.selectedTierRatePct = null;
      reserve.targetCoverageDays = null;
      reserve.targetReserveUsd = null;
      reserve.reserveGapUsd = null;
      reserve.fiscalRiskStatus = 'UNKNOWN';
      reserve.fiscalRiskIndex = null;
      reserve.fiscalRiskEvidence = [];
      reserve.lastContributionReason = 'FISCAL_PERIOD_NOT_RECONCILED';
      return reserve;
    }
    if (account && finite(account.periodIndex) !== null && finite(reserve.periodIndex) !== finite(account.periodIndex)) {
      reserve.periodOpeningBalanceUsd = Math.max(0, finite(reserve.balanceUsd) || 0);
      reserve.currentPeriodContributionUsd = 0;
      reserve.operatingSurplusWatermarkUsd = 0;
      reserve.periodIndex = finite(account.periodIndex);
    }
    const annualSpending = finite(model.fiscalModel?.annualSpendingUsd);
    const dailySpending = annualSpending !== null && annualSpending > 0 ? annualSpending / 365 : null;
    const risk = automaticNationalReserveRisk(profile);
    const targets = policy.targetCoverageDays || {};
    const riskTargetStatus = risk.status === 'NORMAL' ? 'normal' : risk.status === 'HIGH' ? 'highRisk' : 'unknown';
    const targetDays = Math.max(0, finite(targets[riskTargetStatus]) ?? (riskTargetStatus === 'normal' ? 90 : 120));
    reserve.fiscalRiskStatus = risk.status;
    reserve.fiscalRiskIndex = risk.index;
    reserve.fiscalRiskEvidence = clone(risk.evidence);
    reserve.targetCoverageDays = targetDays;
    reserve.riskTargetReason = risk.status === 'NORMAL' ? 'NORMAL_FISCAL_RISK_TARGET' :
      risk.status === 'HIGH' ? 'HIGH_FISCAL_RISK_TARGET' : 'UNKNOWN_RISK_USES_CONSERVATIVE_TARGET';
    const accountFlows = account && isObject(account.flowComponents) ? account.flowComponents : fiscalFlowComponents(model);
    const operatingSurplus = Math.max(0, finite(accountFlows.taxRevenueUsd) || 0) +
      Math.max(0, finite(accountFlows.externalCreditsUsd) || 0) -
      Math.max(0, finite(accountFlows.governmentSpendingUsd) || 0) -
      Math.max(0, finite(accountFlows.externalDebitsUsd) || 0) -
      Math.max(0, finite(accountFlows.interestPaidUsd) || 0) -
      Math.max(0, finite(accountFlows.principalRepaymentUsd) || 0);
    reserve.operatingSurplusUsd = Number(operatingSurplus.toFixed(2));
    reserve.surplusBasis = 'TAX_AND_EXTERNAL_CASH_INFLOWS_MINUS_GOVERNMENT_SPENDING_EXTERNAL_DEBITS_INTEREST_AND_PRINCIPAL_REPAYMENT';
    reserve.borrowingProceedsExcluded = true;
    if (dailySpending === null) {
      reserve.status = 'WAITING_FOR_ANNUAL_SPENDING_BASELINE';
      reserve.coverageDays = null;
      reserve.coverageStatus = 'UNKNOWN';
      reserve.selectedTier = 'UNKNOWN_SPENDING_BASELINE';
      reserve.selectedTierRatePct = null;
      reserve.targetReserveUsd = null;
      reserve.reserveGapUsd = null;
      reserve.lastContributionReason = 'ANNUAL_SPENDING_BASELINE_UNKNOWN_OR_ZERO';
      reserve.availableForGeneralSpendingUsd = Number(Math.max(0, cash - reserve.balanceUsd).toFixed(2));
      reserve.lastCalculatedTurn = turnNumber;
      return reserve;
    }
    const coverageBeforeContribution = reserve.balanceUsd / dailySpending;
    const tier = reserveCoverageTier(coverageBeforeContribution);
    const targetReserve = dailySpending * targetDays;
    const gap = Math.max(0, targetReserve - reserve.balanceUsd);
    const priorWatermark = Math.max(0, finite(reserve.operatingSurplusWatermarkUsd) || 0);
    const newSurplus = Math.max(0, operatingSurplus - priorWatermark);
    if (tier && newSurplus > 0 && gap > 0) {
      const proposedContribution = newSurplus * tier.ratePct / 100;
      const contribution = Math.min(proposedContribution, gap, Math.max(0, cash - reserve.balanceUsd));
      reserve.balanceUsd = Number((reserve.balanceUsd + contribution).toFixed(2));
      reserve.lastContributionUsd = Number(contribution.toFixed(2));
      reserve.currentPeriodContributionUsd = Number(Math.max(0, reserve.balanceUsd -
        Math.min(Math.max(0, finite(reserve.periodOpeningBalanceUsd) || 0), reserve.balanceUsd)).toFixed(2));
      reserve.lifetimeContributionsUsd = Number((reserve.lifetimeContributionsUsd + contribution).toFixed(2));
    }
    reserve.operatingSurplusWatermarkUsd = Math.max(priorWatermark, operatingSurplus);
    reserve.coverageDays = Number((reserve.balanceUsd / dailySpending).toFixed(2));
    reserve.coverageStatus = 'KNOWN';
    reserve.selectedTier = tier ? tier.id : 'UNKNOWN_COVERAGE_TIER';
    reserve.selectedTierRatePct = tier ? tier.ratePct : null;
    reserve.contributionPctOfOperatingSurplus = tier ? tier.ratePct : null;
    reserve.targetReserveUsd = Number(targetReserve.toFixed(2));
    reserve.reserveGapUsd = Number(Math.max(0, targetReserve - reserve.balanceUsd).toFixed(2));
    reserve.targetCurrentPeriodContributionUsd = Number((newSurplus * (tier ? tier.ratePct : 0) / 100).toFixed(2));
    reserve.lastContributionReason = reserve.lastContributionUsd > 0 ? 'COVERAGE_TIER_SURPLUS_CONTRIBUTION' :
      reserve.reserveGapUsd <= 0 ? 'TARGET_COVERAGE_REACHED' :
      newSurplus <= 0 ? 'NO_NEW_RECONCILED_OPERATING_SURPLUS' : 'CONTRIBUTION_NOT_APPLIED';
    reserve.lastCalculatedTurn = turnNumber;
    reserve.lastAdjustmentUsd = reserve.lastContributionUsd;
    reserve.status = reserve.balanceUsd > 0 ? 'FUNDED' :
      operatingSurplus > 0 ? 'CONTRIBUTION_ROUNDED_TO_ZERO' : 'NO_POSITIVE_OPERATING_SURPLUS';
    reserve.availableForGeneralSpendingUsd = Number(Math.max(0, cash - reserve.balanceUsd).toFixed(2));
    return reserve;
  }
  function beginFiscalPeriodAccount(model,periodIndex,turn,openingCash,openingSource,openingQuality,flowCoverage){
    model.fiscalPeriodAccount={
      schemaVersion:1,periodIndex,periodLabel:String(Number(rules.baselineYear||2015)+periodIndex),currency:'USD',
      openingTurn:turn,openingBalanceUsd:finite(openingCash),openingBalanceSource:openingSource,
      openingBalanceQuality:openingQuality,flowCoverage,
      sourceAuthority:'OMEGA_FINANCE_MINISTRY_RUNTIME',updatedTurn:turn
    };
    return updateFiscalPeriodAccount(model,turn);
  }
  function archiveFiscalPeriodAccount(model,turn){
    const account=updateFiscalPeriodAccount(model,turn);
    if(!account)return null;
    if(!Array.isArray(model.fiscalPeriodHistory))model.fiscalPeriodHistory=[];
    model.fiscalPeriodHistory.push({...clone(account),closedTurn:turn});
    const maximum=Math.max(1,Math.min(12,Math.floor(finite(rules.maximumFiscalPeriodHistory)??12)));
    model.fiscalPeriodHistory=model.fiscalPeriodHistory.slice(-maximum);
    return account;
  }
  function fiscalOpeningQuality(model){
    return /ESTIMATE|MODELLED/i.test(String(model?.treasurySource||''))?'MODELLED':'GAME_STATE';
  }
  function fiscalYearIndexFor(turn,stepMs){
    const n=Math.max(0,finite(turn)||0);
    const runtimeStepMs=finite(global.Omega?.Simulation?.clock?.stepDurationMs);
    const dt=Math.max(1,finite(stepMs)??runtimeStepMs??Number(rules.simulationTurnDurationMs||DAY_MS));
    return Math.floor(n*dt/Number(rules.annualizationMs||YEAR_MS));
  }
  function ensureFiscalPeriodForTurn(profile,model,turnNumber=currentTurn(),stepDurationMs){
    if(!profile||!model)return true;
    const nextYearIndex=fiscalYearIndexFor(turnNumber,stepDurationMs);
    const priorFiscalYearIndex=Math.max(0,Math.floor(finite(model.fiscalYearIndex)||0));
    if(nextYearIndex<=priorFiscalYearIndex)return true;
    const lastProcessedTurn=finite(model.lastProcessedTurn);
    if(lastProcessedTurn!==null&&turnNumber<=lastProcessedTurn){
      const account=model.fiscalPeriodAccount;
      if(isObject(account)){
        account.flowCoverage='INCOMPLETE_GAP';
        account.reconciliationStatus='PARTIAL';
        account.status='PARTIAL';
        account.periodGapDetected=true;
        account.updatedTurn=turnNumber;
      }
      return false;
    }
    archiveFiscalPeriodAccount(model,turnNumber);
    model.fiscalYearIndex=nextYearIndex;
    const missedPeriods=Math.max(0,nextYearIndex-priorFiscalYearIndex-1);
    model.currentYearTaxRevenueUsd=0;model.currentYearSpendingUsd=0;model.currentYearBorrowingUsd=0;
    model.currentYearInterestUsd=0;model.currentYearDebtPrincipalRepaymentUsd=0;
    model.currentYearExternalInflowUsd=0;model.currentYearExternalOutflowUsd=0;
    var nationalReserve = ensureAutomaticNationalReserve(profile, model);
    if (nationalReserve) {
      nationalReserve.periodOpeningBalanceUsd = Math.max(0, finite(nationalReserve.balanceUsd) || 0);
      nationalReserve.currentPeriodContributionUsd = 0;
      nationalReserve.operatingSurplusWatermarkUsd = 0;
      nationalReserve.periodIndex = nextYearIndex;
    }
    model.currentYearSectorReceiptsUsd={};
    for(const sector of sectorRegistry.economicSectors||[])model.currentYearSectorReceiptsUsd[sector.id]=0;
    for(const sector of sectorRegistry.budgetSectors||[]){
      const allocation=model.allocations?.[sector.id];
      if(!isObject(allocation))continue;
      allocation.spentUsd=0;
      allocation.remainingUsd=Math.max(0,finite(allocation.budgetUsd)||0);
      allocation.updatedTurn=turnNumber;
    }
    beginFiscalPeriodAccount(model,nextYearIndex,turnNumber,model.treasuryBalanceUsd,
      'PREVIOUS_PERIOD_FINANCE_CLOSING',fiscalOpeningQuality(model),
      missedPeriods>0?'INCOMPLETE_GAP':'COMPLETE_FROM_PERIOD_START');
    postLedger(model,profile,{turn:turnNumber,department:'finance',action:'FISCAL_YEAR_ROLLOVER',
      category:'fiscal_year',amountUsd:0,
      description:'New modeled fiscal year: '+(Number(rules.baselineYear||2015)+nextYearIndex)});
    return true;
  }
  function ensureFinanceState(p,root){
    if(!p)return null;root=root||rootState();const bucket=financeBucketFor(root,p,true);if(!bucket)return null;
    const id=p.iso3||p.countryCode;
    const model=ensureObject(bucket,'omegaFinance');
    const hadPersistedFinanceState=!!model.version||finite(model.initializedTurn)!==null||
      finite(model.lastProcessedTurn)!==null||Array.isArray(model.ledger)||finite(model.treasuryBalanceUsd)!==null;
    if(!hadPersistedFinanceState)pristineFinanceModels.add(model);
    const e=getEconomyRecord(p)||{},gdp=finite(e.gdp)??finite(p.indicators?.gdpCurrentUsd),existingCash=observedFinanceCash(p,root);
    if(model.version!==VERSION){
      model.version=VERSION;model.countryCode=id;model.countryName=p.name;
      model.status=gdp!==null&&gdp>0?'ACTIVE':'DATA_UNAVAILABLE';model.initializedTurn=finite(model.initializedTurn)??currentTurn();model.lastProcessedTurn=finite(model.lastProcessedTurn);
      model.treasuryBalanceUsd=model.treasuryBalanceUsd!==undefined?finite(model.treasuryBalanceUsd):Math.max(0,existingCash??finite(e.treasury)??(gdp>0?gdp*Number(rules.startingTreasuryPercentOfGDP||2)/100:0));
      if(model.treasuryBalanceUsd===null)model.treasuryBalanceUsd=0;
      model.treasurySource=existingCash!==null?'EXISTING_RUNTIME_FINANCE_AVAILABLE':(finite(e.treasury)!==null?'EXISTING_RUNTIME_TREASURY':'GAME_RULE_ESTIMATE');
      model.policy=isObject(model.policy)?model.policy:{};
      if(finite(model.policy.taxRatePct)===null)model.policy.taxRatePct=Number(rules.defaultTaxRatePct||18);
      if(finite(model.policy.interestRateAnnualPct)===null)model.policy.interestRateAnnualPct=Number(rules.defaultPolicyInterestRatePct||3);
      if(!model.policy.taxRateSource)model.policy.taxRateSource='GAME_MODEL_DEFAULT_NOT_OBSERVED';
      if(!model.policy.interestRateSource)model.policy.interestRateSource='GAME_MODEL_DEFAULT_NOT_OBSERVED';
      model.fiscalModel=isObject(model.fiscalModel)?model.fiscalModel:{};
      const revenue=gdp>0?gdp*model.policy.taxRatePct/100:0;
      const observedBalance=finite(e.budget_balance)??finite(p.indicators?.governmentBudgetBalanceUsd);
      const balance=observedBalance!==null?observedBalance:-(gdp>0?gdp*Number(rules.defaultDeficitPercentOfGDPWhenUnobserved||3)/100:0);
      const spending=gdp>0?Math.max(0,revenue-balance):0;
      if(finite(model.fiscalModel.annualRevenueUsd)===null)model.fiscalModel.annualRevenueUsd=revenue;
      if(finite(model.fiscalModel.annualSpendingUsd)===null)model.fiscalModel.annualSpendingUsd=spending;
      if(finite(model.fiscalModel.spendingToGdpPct)===null)model.fiscalModel.spendingToGdpPct=gdp>0?model.fiscalModel.annualSpendingUsd/gdp*100:0;
      if(finite(model.fiscalModel.annualBudgetBalanceUsd)===null)model.fiscalModel.annualBudgetBalanceUsd=model.fiscalModel.annualRevenueUsd-model.fiscalModel.annualSpendingUsd;
      model.fiscalModel.balanceBaselineSource=observedBalance!==null?'EXISTING_GAME_DATASET':'GAME_RULE_ESTIMATE';
      for(const k of ['cumulativeRevenueUsd','cumulativeSpendingUsd','cumulativeInterestUsd','cumulativeBorrowingUsd',
        'cumulativeExternalInflowUsd','cumulativeExternalOutflowUsd','currentYearTaxRevenueUsd','currentYearSpendingUsd',
        'currentYearBorrowingUsd','currentYearInterestUsd','currentYearDebtPrincipalRepaymentUsd','currentYearExternalInflowUsd','currentYearExternalOutflowUsd'])if(finite(model[k])===null)model[k]=0;
      model.fiscalYearIndex=finite(model.fiscalYearIndex)??fiscalYearIndexFor(currentTurn());
      model.priceIndex=finite(model.priceIndex)??100;model.allocations=isObject(model.allocations)?model.allocations:{};
      if(!Array.isArray(model.ledger))model.ledger=[];model.revision=finite(model.revision)??0;
    }else{
      model.policy=isObject(model.policy)?model.policy:{taxRatePct:Number(rules.defaultTaxRatePct||18),interestRateAnnualPct:Number(rules.defaultPolicyInterestRatePct||3)};
      model.fiscalModel=isObject(model.fiscalModel)?model.fiscalModel:{};
      model.allocations=isObject(model.allocations)?model.allocations:{};
      if(!Array.isArray(model.ledger))model.ledger=[];
    }
    if(finite(model.lastSyncedTreasuryBalanceUsd)===null)model.lastSyncedTreasuryBalanceUsd=finite(model.treasuryBalanceUsd)??0;
    for(const k of ['cumulativeExternalInflowUsd','cumulativeExternalOutflowUsd','currentYearTaxRevenueUsd','currentYearSpendingUsd',
      'currentYearBorrowingUsd','currentYearInterestUsd','currentYearExternalInflowUsd','currentYearExternalOutflowUsd'])if(finite(model[k])===null)model[k]=0;
    if(finite(model.fiscalYearIndex)===null)model.fiscalYearIndex=fiscalYearIndexFor(currentTurn());
    if(!Array.isArray(model.fiscalPeriodHistory))model.fiscalPeriodHistory=[];
    if(!isObject(model.fiscalPeriodAccount)){
      const periodIndex=Math.max(0,Math.floor(finite(model.fiscalYearIndex)||0));
      if(!hadPersistedFinanceState&&trustedSessionMatchesProfile(p,root)&&
        trustedNewGameSession&&trustedNewGameSession.createdTurn<=trustedNewGameSession.committedTurn){
        beginFiscalPeriodAccount(model,periodIndex,trustedNewGameSession.createdTurn,model.treasuryBalanceUsd,
          String(model.treasurySource||'NEW_GAME_FINANCE_OPENING'),
          fiscalOpeningQuality(model),'COMPLETE_FROM_PERIOD_START');
        pristineFinanceModels.delete(model);
      }else{
        beginFiscalPeriodAccount(model,periodIndex,currentTurn(),null,
          'LEGACY_OPENING_NOT_RECORDED','UNOBSERVED','INCOMPLETE_LEGACY');
      }
    }else updateFiscalPeriodAccount(model,currentTurn());
    if(!isObject(model.currentYearSectorReceiptsUsd))model.currentYearSectorReceiptsUsd={};
    for(const s of sectorRegistry.economicSectors||[])if(finite(model.currentYearSectorReceiptsUsd[s.id])===null)model.currentYearSectorReceiptsUsd[s.id]=0;
    initializeSectorAllocations(model);
    ensureAutomaticNationalReserve(p, model);
    return model;
  }
  function ensureStateInitialized(){
    const root=rootState();ensureObject(root,'economy');ensureObject(root,'finance');
    for(const p of profiles)if(p.economyKey&&isObject(p.sourceValues)&&!isObject(root.economy[p.economyKey]))root.economy[p.economyKey]=clone(p.sourceValues);
    for(const p of profiles)ensureFinanceState(p,root);syncAllStates();return root;
  }
  function totalReserved(model,exceptDepartment){
    let total=0;for(const [dept,a] of Object.entries(model?.allocations||{})){
      if(dept===exceptDepartment||!isObject(a))continue;total+=Math.max(0,finite(a.remainingUsd)??0);
    }return total;
  }
  function currentMetrics(p,root){
    root=root||rootState();const e=getEconomyRecord(p)||{},m=modelProfileIndicators(p,e),fm=ensureFinanceState(p,root);
    if(fm&&reconcileExternalTreasury(p,fm,root))syncEconomyRecord(p,fm,root);
    m.treasuryBalanceUsd=fm?finite(fm.treasuryBalanceUsd):null;
    m.availableTreasuryUsd=fm?Math.max(0,finite(fm.treasuryBalanceUsd)??0):null;
    m.taxRatePct=fm?finite(fm.policy?.taxRatePct):null;m.policyInterestRatePct=fm?finite(fm.policy?.interestRateAnnualPct):null;
    m.annualRevenueUsd=fm?finite(fm.fiscalModel?.annualRevenueUsd):null;
    m.annualSpendingUsd=fm?finite(fm.fiscalModel?.annualSpendingUsd):null;
    m.currentBudgetBalanceUsd=fm?finite(fm.fiscalModel?.annualBudgetBalanceUsd):m.governmentBudgetBalanceUsd;
    m.priceIndex=fm?finite(fm.priceIndex):null;m.actualCashflowUsd=fm?actualCashflow(fm):null;return m;
  }
  function percentileMap(rows,key,transform){
    const vals=[];for(const r of rows){const v=finite(r.metrics[key]);if(v!==null)vals.push({code:r.profile.countryCode,value:transform?transform(v):v});}
    vals.sort((a,b)=>a.value-b.value);const out=new Map();let i=0;
    while(i<vals.length){let j=i+1;while(j<vals.length&&vals[j].value===vals[i].value)j++;
      const score=vals.length<2?100:Number((((i+j-1)/2)/(vals.length-1)*100).toFixed(2));
      for(let k=i;k<j;k++)out.set(vals[k].code,score);i=j;}return out;
  }
  function worldSnapshot(){
    const root=rootState(),rows=profiles.map(p=>({profile:p,metrics:currentMetrics(p,root)}));
    const gdp=percentileMap(rows,'gdpCurrentUsd'),population=percentileMap(rows,'population2015'),
      reserves=percentileMap(rows,'foreignExchangeReservesUsd'),trade=percentileMap(rows,'tradeBalanceToGdpPct');
    const ranked=rows.filter(r=>finite(r.metrics.gdpCurrentUsd)!==null)
      .sort((a,b)=>b.metrics.gdpCurrentUsd-a.metrics.gdpCurrentUsd||a.profile.name.localeCompare(b.profile.name));
    const rank=new Map(ranked.map((r,i)=>[r.profile.countryCode,i+1])),byCode=new Map();
    for(const row of rows){
      const p=row.profile,m=row.metrics,factors=[];
      if(finite(m.gdpCurrentUsd)!==null&&gdp.has(p.countryCode))factors.push([gdp.get(p.countryCode),Number(rules.influenceWeights?.gdp??.55)]);
      if(population.has(p.countryCode))factors.push([population.get(p.countryCode),Number(rules.influenceWeights?.population??.20)]);
      if(reserves.has(p.countryCode))factors.push([reserves.get(p.countryCode),Number(rules.influenceWeights?.foreignExchangeReserves??.15)]);
      if(trade.has(p.countryCode))factors.push([trade.get(p.countryCode),Number(rules.influenceWeights?.tradeBalanceToGDP??.10)]);
      const ws=factors.reduce((s,x)=>s+x[1],0);
      m.economicInfluenceIndex=finite(m.gdpCurrentUsd)!==null&&ws>0?Number((factors.reduce((s,x)=>s+x[0]*x[1],0)/ws).toFixed(2)):null;
      const risk=[];
      if(finite(m.publicDebtToGdpPct)!==null)risk.push([clamp(m.publicDebtToGdpPct/Number(rules.fiscalRiskBounds?.debtToGDPPercent||300)*100,0,100),.40]);
      if(finite(m.inflationRatePct)!==null)risk.push([clamp(Math.max(0,m.inflationRatePct)/Number(rules.fiscalRiskBounds?.inflationPercent||25)*100,0,100),.25]);
      if(finite(m.unemploymentRatePct)!==null)risk.push([clamp(Math.max(0,m.unemploymentRatePct)/Number(rules.fiscalRiskBounds?.unemploymentPercent||35)*100,0,100),.20]);
      if(finite(m.budgetBalanceToGdpPct)!==null)risk.push([clamp(Math.max(0,-m.budgetBalanceToGdpPct)/Number(rules.fiscalRiskBounds?.deficitToGDPPercent||20)*100,0,100),.15]);
      const rw=risk.reduce((s,x)=>s+x[1],0);
      m.fiscalRiskIndex=rw?Number((risk.reduce((s,x)=>s+x[0]*x[1],0)/rw).toFixed(2)):null;
      m.fiscalHealthIndex=m.fiscalRiskIndex===null?null:Number((100-m.fiscalRiskIndex).toFixed(2));
      m.gdpWorldRank=rank.get(p.countryCode)??null;m.sourceStatus=p.profileStatus;byCode.set(p.countryCode,m);
    }
    return {byCode,rows:rows.map(r=>({profile:r.profile,metrics:byCode.get(r.profile.countryCode)}))};
  }
  function safeDispatch(type,detail){try{if(typeof global.dispatchEvent==='function'&&typeof global.CustomEvent==='function')global.dispatchEvent(new global.CustomEvent(type,{detail:clone(detail)}));}catch(_){}}
  function syncEconomyRecord(p,model,root){
    root=root||rootState();
    reconcileExternalTreasury(p,model,root);
    updateFiscalPeriodAccount(model,currentTurn());
    const previousSync=finite(model?.lastSyncedTreasuryBalanceUsd);
    const cash=Math.max(0,finite(model?.treasuryBalanceUsd)??0);
    const e=root.economy?.[p.economyKey]||null;
    const debt=finite(e?.debt)??finite(p.indicators?.publicDebtUsd);
    const gdp=finite(e?.gdp)??finite(p.indicators?.gdpCurrentUsd);
    const balance=finite(model?.fiscalModel?.annualBudgetBalanceUsd);
    if(e){
      e.treasury=cash;
      if(debt!==null)e.debt=debt;
      if(gdp!==null)e.gdp=gdp;
      if(balance!==null)e.budget_balance=balance;
      if(finite(model?.fiscalModel?.annualRevenueUsd)!==null)e.revenue=model.fiscalModel.annualRevenueUsd;
      if(finite(model?.fiscalModel?.annualSpendingUsd)!==null)e.expenditure=model.fiscalModel.annualSpendingUsd;
      if(finite(model?.policy?.interestRateAnnualPct)!==null)e.policy_interest_rate_model_pct=model.policy.interestRateAnnualPct;
    }
    const candidates=stateCandidates();
    for(const s of candidates){
      if(s!==root&&p.economyKey&&isObject(s.economy?.[p.economyKey])){
        const other=s.economy[p.economyKey];
        other.treasury=cash;
        if(debt!==null)other.debt=debt;
        if(gdp!==null)other.gdp=gdp;
        if(balance!==null)other.budget_balance=balance;
        if(finite(model?.fiscalModel?.annualRevenueUsd)!==null)other.revenue=model.fiscalModel.annualRevenueUsd;
        if(finite(model?.fiscalModel?.annualSpendingUsd)!==null)other.expenditure=model.fiscalModel.annualSpendingUsd;
        if(finite(model?.policy?.interestRateAnnualPct)!==null)other.policy_interest_rate_model_pct=model.policy.interestRateAnnualPct;
      }
      const fb=financeBucketFor(s,p,true);
      if(!fb)continue;
      if(s===root)fb.available=cash;
      else{
        const current=finite(fb.available);
        if(current===null||previousSync===null||Math.abs(current-previousSync)<=0.0001)fb.available=cash;
      }
      if(!own(fb,'ministryAllocations'))fb.ministryAllocations={};
      if(isObject(fb.ministryAllocations)){
        for(const [dept,a] of Object.entries(model?.allocations||{})){
          if(!own(fb.ministryAllocations,dept)||fb.ministryAllocations[dept]?.source==='OMEGA_FINANCE_MINISTRY')
            fb.ministryAllocations[dept]={allocatedUsd:a.budgetUsd,spentUsd:a.spentUsd,remainingUsd:a.remainingUsd,source:'OMEGA_FINANCE_MINISTRY'};
        }
      }
    }
    model.lastSyncedTreasuryBalanceUsd=cash;
    for(const s of candidates){if(s!==root){const fb=financeBucketFor(s,p,false);if(fb)fb.omegaFinance=clone(model);}}
  }
  function syncAllStates(){
    const root=rootState();
    for(const p of profiles)syncEconomyRecord(p,ensureFinanceState(p,root),root);
  }
  function getPlayerCode(){return playerCountryProfile()?.countryCode||null;}
  function buildSectorJournalV1(profile,row){
    const contract=rules.sectorJournalV1,action=String(row?.action||'').trim().toUpperCase();
    const rule=contract?.transactionRules?.[action],transactionId=String(row?.transactionId||'').trim();
    if(!isObject(rule)||!transactionId)return null;
    const countryCode=String(profile?.countryCode||row?.countryCode||'').trim().toUpperCase();
    const countryId=String(profile?.iso3||row?.countryId||countryCode).trim().toUpperCase();
    const currency=String(rule.currency||contract.currency||rules.currency||'USD').trim().toUpperCase();
    if(!countryCode||currency!=='USD')return null;
    const amountMinor=(value,absolute)=>{
      const raw=finite(value);if(raw===null)return null;
      const amount=absolute?Math.abs(raw):raw;
      if(amount<0)return null;
      const minor=Math.round(amount*100);
      if(!Number.isSafeInteger(minor)||Math.abs(amount-minor/100)>1e-7)return null;
      return minor;
    };
    const accountId=(template)=>{
      const value=String(template||'').trim();
      if(!value)return '';
      return value.replace(/\{([^}]+)\}/g,(match,key)=>{
        const token=String(row?.[key]??'unclassified').trim().toLowerCase()
          .replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'');
        return token||'unclassified';
      });
    };
    const lines=[];
    const addLine=(account,side,minor)=>{
      if(!account||!Number.isSafeInteger(minor)||minor<=0)return false;
      lines.push({lineId:transactionId+':L'+(lines.length+1),lineNumber:lines.length+1,
        accountId:account,side,amountMinor:minor,amountUsd:Number((minor/100).toFixed(2)),
        currency,countryId,countryCode,turn:finite(row.turn)??currentTurn(),
        fiscalYearIndex:Math.max(0,Math.floor(finite(row.fiscalYearIndex)||0)),
        sourceTransactionId:transactionId});
      return true;
    };
    if(String(rule.type||'').toUpperCase()==='PAIR'){
      const minor=amountMinor(row[rule.amountField||'amountUsd'],rule.absoluteValue===true);
      if(minor===null||minor<=0)return {schemaVersion:contract.schemaVersion||1,status:'UNAVAILABLE',
        reason:'SOURCE_AMOUNT_MISSING_OR_NOT_CENT_EXACT',sourceTransactionId:transactionId};
      const category=String(row?.[rule.categoryField||'category']||'').trim().toLowerCase();
      const debitTemplate=rule.debitAccountByCategory?.[category]||rule.debitAccount;
      const creditTemplate=rule.creditAccountByCategory?.[category]||rule.creditAccount;
      if(!addLine(accountId(debitTemplate),'DEBIT',minor)||
         !addLine(accountId(creditTemplate),'CREDIT',minor))return null;
    }else if(String(rule.type||'').toUpperCase()==='SPLIT_DEBIT'){
      const total=amountMinor(row[rule.totalAmountField||'amountUsd'],false);
      if(total===null||total<=0)return {schemaVersion:contract.schemaVersion||1,status:'UNAVAILABLE',
        reason:'SOURCE_TOTAL_MISSING_OR_NOT_CENT_EXACT',sourceTransactionId:transactionId};
      if(!Array.isArray(rule.debitComponents))return null;
      let debitTotal=0;
      for(const component of rule.debitComponents){
        const minor=amountMinor(row[component.amountField],false);
        if(minor===null)return {schemaVersion:contract.schemaVersion||1,status:'UNAVAILABLE',
          reason:'SOURCE_SPLIT_AMOUNT_MISSING_OR_NOT_CENT_EXACT',sourceTransactionId:transactionId};
        if(minor===0)continue;
        if(!addLine(accountId(component.accountId),'DEBIT',minor))return null;
        debitTotal+=minor;
      }
      if(debitTotal!==total)return {schemaVersion:contract.schemaVersion||1,status:'UNAVAILABLE',
        reason:'SOURCE_SPLIT_DOES_NOT_BALANCE_TO_CASH_MOVEMENT',sourceTransactionId:transactionId,
        debitTotalMinor:debitTotal,creditTotalMinor:total};
      if(!addLine(accountId(rule.creditAccount),'CREDIT',total))return null;
    }else return null;
    const debitTotalMinor=lines.filter(line=>line.side==='DEBIT').reduce((sum,line)=>sum+line.amountMinor,0);
    const creditTotalMinor=lines.filter(line=>line.side==='CREDIT').reduce((sum,line)=>sum+line.amountMinor,0);
    if(debitTotalMinor<=0||debitTotalMinor!==creditTotalMinor)return {
      schemaVersion:contract.schemaVersion||1,status:'UNAVAILABLE',
      reason:'DOUBLE_ENTRY_TOTALS_DO_NOT_BALANCE',sourceTransactionId:transactionId,
      debitTotalMinor,creditTotalMinor
    };
    return {schemaVersion:contract.schemaVersion||1,status:'POSTED',sectorId:rule.sectorId||'government',
      sourceAuthority:'OMEGA_FINANCE_MINISTRY',sourceTransactionId:transactionId,
      sourceTransactionType:action,correlationId:String(row.transferId||row.settlementId||transactionId),
      referenceTransactionId:row.referenceTransactionId||null,
      countryId,countryCode,currency,turn:finite(row.turn)??currentTurn(),
      fiscalYearIndex:Math.max(0,Math.floor(finite(row.fiscalYearIndex)||0)),
      periodId:'GAME_FISCAL_YEAR_'+String(Math.max(0,Math.floor(finite(row.fiscalYearIndex)||0))),
      accountingBasis:rule.accountingBasis||'RECORDED_GAME_TRANSACTION',
      provenance:rule.provenance||'RECORDED_GAME_RUNTIME',
      counterEntryComplete:true,debitTotalMinor,creditTotalMinor,lines};
  }
  function postLedger(model,profile,entry){
    model.ledger=Array.isArray(model.ledger)?model.ledger:[];
    const row=Object.assign({turn:currentTurn(),countryCode:profile.countryCode,
      balanceAfterUsd:finite(model.treasuryBalanceUsd)||0,fiscalYearIndex:Math.max(0,Math.floor(finite(model.fiscalYearIndex)||0))},entry);
    if(!row.transactionId)row.transactionId='FIN-'+profile.countryCode+'-'+currentTurn()+'-'+String((finite(model.revision)||0)+1)+'-'+String(model.ledger.length+1);
    const sectorJournal=buildSectorJournalV1(profile,row);
    if(sectorJournal)row.sectorJournalV1=sectorJournal;
    model.ledger.push(row);
    model.ledger=model.ledger.slice(-Number(rules.maximumLedgerEntries||500));
    return clone(row);
  }
  function canonicalFinanceActionType(type){
    if(type==='take-loan')return 'borrow';
    if(type==='transfer-allocation')return 'transfer-budget';
    if(type==='spend'||type==='pay-expense')return 'spend-budget';
    return type;
  }
  function financeActionIdempotencyKey(action){
    return String(action?.transactionId||action?.idempotencyKey||action?.requestId||'').trim().slice(0,160);
  }
  function financeActionFingerprint(type,action){
    const canonical=canonicalFinanceActionType(type);
    const amount=finite(action?.amountUsd??action?.amount);
    const payload={type:canonical,amountUsd:amount};
    if(canonical==='spend-budget'){
      payload.department=String(action?.department||action?.ministryId||'').toLowerCase().replace(/[\s-]+/g,'_');
      payload.category=String(action?.spendType||action?.category||'general').toLowerCase();
    }else if(canonical==='transfer-budget'){
      payload.sourceDepartment=String(action?.sourceDepartment||action?.fromDepartment||'').toLowerCase().replace(/[\s-]+/g,'_');
      payload.targetDepartment=String(action?.targetDepartment||action?.toDepartment||'').toLowerCase().replace(/[\s-]+/g,'_');
    }else if(canonical==='world-bank-debt-service'||canonical==='institution-debt-service'||canonical==='institution-interest-accrual'){
      payload.principalPaidUsd=finite(action?.principalPaidUsd);
      payload.interestPaidUsd=finite(action?.interestPaidUsd);
      payload.authorization=String(action?.authorization||'');
      if(canonical==='institution-debt-service'||canonical==='institution-interest-accrual'){
        payload.institutionId=String(action?.institutionId||'');
        payload.contractId=String(action?.contractId||'');
      }
    }
    return JSON.stringify(payload);
  }
  function ensureFiscalTransactionIndex(model){
    const periodIndex=Math.max(0,Math.floor(finite(model?.fiscalYearIndex)||0));
    let index=model?.fiscalTransactionIndex;
    if(!isObject(index)||Math.floor(finite(index.periodIndex)??-1)!==periodIndex||
      !Array.isArray(index.order)||!isObject(index.records)){
      index={schemaVersion:1,periodIndex,order:[],records:{}};
      model.fiscalTransactionIndex=index;
    }
    return index;
  }
  function lookupFiscalTransaction(model,key){
    if(!key)return null;
    const index=ensureFiscalTransactionIndex(model),storageKey='$'+key;
    return own(index.records,storageKey)?index.records[storageKey]:null;
  }
  function rememberFiscalTransaction(model,key,fingerprint,entry,action,result){
    if(!key)return;
    const index=ensureFiscalTransactionIndex(model),storageKey='$'+key;
    if(!own(index.records,storageKey))index.order.push(storageKey);
    index.records[storageKey]={
      fingerprint,action:canonicalFinanceActionType(String(action?.type||'').toLowerCase().replace(/_/g,'-')),
      transactionId:entry?.transactionId||result?.transactionId||null,
      transferId:entry?.transferId||result?.transferId||null,
      amountUsd:finite(entry?.amountUsd??action?.amountUsd??action?.amount),
      sourceDepartment:entry?.department||String(action?.sourceDepartment||action?.fromDepartment||''),
      targetDepartment:entry?.counterpartyDepartment||String(action?.targetDepartment||action?.toDepartment||''),
      fiscalYearIndex:index.periodIndex,turn:currentTurn()
    };
    const limit=Math.max(128,Math.floor(finite(rules.maximumFiscalTransactionIds)??2048));
    while(index.order.length>limit){
      const expired=index.order.shift();
      if(expired!==storageKey)delete index.records[expired];
    }
  }
  function isFiscalCashAction(type){
    return ['borrow','take-loan','transfer-budget','transfer-allocation','spend-budget','spend','pay-expense',
      'repay-debt','world-bank-debt-service','institution-debt-service','institution-interest-accrual'].includes(type);
  }
  function applyAction(action){
    action=isObject(action)?action:{};
    const type=String(action.type||'').toLowerCase().replace(/_/g,'-');
    const p=resolveProfile(action.countryId||action.countryCode||selectedCountryCode)||playerCountryProfile();
    if(!p)return {ok:false,code:'COUNTRY_NOT_FOUND',message:'Country profile is not available.'};
    const actionDepartment=String(action.department||'').toLowerCase().replace(/[\s-]+/g,'_');
    const actionDescription=String(action.description||'');
    const approvedSimulationExpense=(actionDepartment==='interior'&&actionDescription.startsWith('OMEGA_HOME_BUDGET:'))||
      (actionDepartment==='defense'&&actionDescription.startsWith('OMEGA_MILITARY_BUDGET:'))||
      (actionDepartment==='emergency_reserve'&&String(action.spendType||action.category||'').toLowerCase()==='emergency'&&
        actionDescription.startsWith('OMEGA_EMERGENCY_RESERVE:'));
    const simulationAuthorized=action.__omegaSimulationPipelineAuthority===true&&
      global.__OMEGA_SIMULATION_PIPELINE_ACTIVE__===true&&
      !!(global.Omega&&global.Omega.Simulation&&global.Omega.Simulation.stepInProgress)&&
      type==='spend-budget'&&approvedSimulationExpense;
    if(simulationAuthorized&&type!=='spend-budget')return{ok:false,code:'SIMULATION_ACTION_NOT_ALLOWED'};
    if(p.countryCode!==getPlayerCode()&&!simulationAuthorized)return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION',message:'Finance commands are restricted to the active player country.'};
    if(!isPlayable(p))return {ok:false,code:'ECONOMIC_BASELINE_UNAVAILABLE',message:'No GDP baseline exists. Fiscal actions are disabled rather than fabricated.'};
    const root=rootState(),fm=ensureFinanceState(p,root);
    reconcileExternalTreasury(p,fm,root);
    updateFiscalPeriodAccount(fm,currentTurn());
    updateAutomaticNationalReserve(p,fm,currentTurn());
    const e=root.economy?.[p.economyKey]||getEconomyRecord(p);
    if(!e)return {ok:false,code:'ECONOMY_STATE_UNAVAILABLE',message:'Authoritative economy state is unavailable.'};
    const canonicalType=canonicalFinanceActionType(type);
    const idempotencyKey=isFiscalCashAction(type)?financeActionIdempotencyKey(action):'';
    const idempotencyFingerprint=idempotencyKey?financeActionFingerprint(type,action):null;
    if(idempotencyKey){
      const prior=lookupFiscalTransaction(fm,idempotencyKey);
      if(prior){
        if(prior.fingerprint!==idempotencyFingerprint){
          updateFiscalPeriodAccount(fm,currentTurn());
          syncEconomyRecord(p,fm,root);
          return{ok:false,code:canonicalType==='transfer-budget'?'BUDGET_TRANSFER_IDEMPOTENCY_CONFLICT':'FINANCE_TRANSACTION_IDEMPOTENCY_CONFLICT',
            message:'This Finance transaction ID was already used for a different country-period cash action. No second transaction was posted.',
            countryCode:p.countryCode,fiscalYearIndex:prior.fiscalYearIndex};
        }
        updateFiscalPeriodAccount(fm,currentTurn());
        syncEconomyRecord(p,fm,root);
        return{ok:true,duplicate:true,
          code:canonicalType==='transfer-budget'?'BUDGET_TRANSFER_ALREADY_POSTED':'FINANCE_TRANSACTION_ALREADY_POSTED',
          message:'This Finance transaction ID was already posted in the current fiscal period; no cash or fiscal flow was applied again.',
          transactionId:prior.transactionId,transferId:prior.transferId,amountUsd:prior.amountUsd,
          sourceDepartment:prior.sourceDepartment,targetDepartment:prior.targetDepartment,
          treasuryCashMoved:canonicalType==='transfer-budget'?false:undefined,
          countryCode:p.countryCode,treasuryBalanceUsd:fm.treasuryBalanceUsd,revision:fm.revision};
      }
    }
    let amount=finite(action.amountUsd??action.amount),result=null;
    if(type==='set-tax-rate'||type==='tax-rate'){
      const value=finite(action.value??action.ratePct);
      if(value===null||value<Number(rules.minimumTaxRatePct??0)||value>Number(rules.maximumTaxRatePct??60))
        return {ok:false,code:'TAX_RATE_OUT_OF_RANGE',message:'Tax take must remain within the configured game-rule limits.'};
      fm.policy.taxRatePct=value;fm.policy.taxRateSource='PLAYER_POLICY';fm.policy.revision=(finite(fm.policy.revision)||0)+1;
      recalculateFiscal(p,fm,e);initializeSectorAllocations(fm);fm.revision+=1;
      postLedger(fm,p,{department:'finance',action:'TAX_POLICY_CHANGED',category:'tax_take_pct_gdp',amountUsd:0,description:'New tax take: '+value+'% of GDP'});
      result={ok:true,code:'TAX_RATE_UPDATED',message:'Tax policy updated. Its revenue is a modeled projection.'};
    }else if(type==='set-interest-rate'||type==='interest-rate'){
      const value=finite(action.value??action.ratePct);
      if(value===null||value<Number(rules.minimumPolicyInterestRatePct??0)||value>Number(rules.maximumPolicyInterestRatePct??40))
        return {ok:false,code:'POLICY_RATE_OUT_OF_RANGE',message:'Policy interest rate is outside the configured limits.'};
      fm.policy.interestRateAnnualPct=value;fm.policy.interestRateSource='PLAYER_POLICY';fm.policy.revision=(finite(fm.policy.revision)||0)+1;
      fm.revision+=1;
      postLedger(fm,p,{department:'finance',action:'POLICY_RATE_CHANGED',category:'annual_interest_rate',amountUsd:0,description:'New modeled policy rate: '+value+'%'});
      result={ok:true,code:'POLICY_RATE_UPDATED',message:'Modeled policy interest rate updated. Future debt-interest accrual will use it.'};
    }else if(type==='set-reserve-target'){
      const value=finite(action.value??action.sharePct);
      if(value===null||value<0||value>60)return {ok:false,code:'RESERVE_TARGET_OUT_OF_RANGE',message:'Reserve target must be between 0% and 60% of the annual spending plan.'};
      fm.policy.minimumReservePctOfAnnualSpending=value;fm.policy.minimumReserveSource='PLAYER_POLICY';fm.revision+=1;
      postLedger(fm,p,{department:'finance',action:'RESERVE_POLICY_CHANGED',category:'cash_reserve_target',amountUsd:0,description:'Minimum treasury reserve target: '+value+'% of annual budget'});
      result={ok:true,code:'RESERVE_POLICY_UPDATED',message:'Minimum treasury reserve policy updated.'};
    }else if(type==='set-sector-share'){
      const dep=String(action.sectorId||action.department||'').toLowerCase(),sector=budgetSectorById(dep);
      const share=finite(action.sharePct??action.value);
      if(!sector)return {ok:false,code:'BUDGET_SECTOR_INVALID',message:'Select a valid budget sector.'};
      if(share===null||share<0||share>100)return {ok:false,code:'BUDGET_SHARE_OUT_OF_RANGE',message:'Sector share must be between 0% and 100%.'};
      const otherShare=(sectorRegistry.budgetSectors||[]).filter(s=>s.id!==dep)
        .reduce((sum,s)=>sum+Math.max(0,finite(fm.allocations?.[s.id]?.sharePct)||0),0);
      if(otherShare+share>100.00001)return {ok:false,code:'BUDGET_SHARES_EXCEED_100',message:'Total sector allocations cannot exceed 100%. Reduce another sector first.'};
      const envelope=Math.max(0,finite(fm.fiscalModel.annualSpendingUsd)||0);
      const budget=envelope*share/100,prior=fm.allocations[dep]||{spentUsd:0};
      const spent=Math.max(0,finite(prior.spentUsd)||0);
      if(budget+0.01<spent)return {ok:false,code:'ALLOCATION_BELOW_SPENT',message:'New annual allocation cannot be below money already spent in this fiscal year.'};
      fm.allocations[dep]=Object.assign({},prior,{department:dep,sharePct:share,budgetUsd:budget,spentUsd:spent,remainingUsd:Math.max(0,budget-spent),updatedTurn:currentTurn(),source:'PLAYER_BUDGET_DISTRIBUTION'});
      fm.revision+=1;
      postLedger(fm,p,{department:dep,action:'BUDGET_SHARE_CHANGED',category:'annual_budget_share',amountUsd:budget,description:'New share: '+share+'%; annual ceiling: '+Math.round(budget)});
      result={ok:true,code:'BUDGET_SHARE_UPDATED',message:sector.name+' set to '+share+'% of the annual budget plan.'};
    }else if(type==='set-allocation'||type==='allocate-budget'){
      const dep=String(action.department||action.ministryId||'').toLowerCase(),sector=budgetSectorById(dep);
      if(!DEPARTMENTS.some(x=>x[0]===dep))return {ok:false,code:'MINISTRY_INVALID',message:'Choose a supported government department or budget sector.'};
      if(amount===null||amount<=0)return {ok:false,code:'ALLOCATION_AMOUNT_INVALID',message:'Allocation must be greater than zero.'};
      const prior=isObject(fm.allocations[dep])?fm.allocations[dep]:{budgetUsd:0,spentUsd:0,remainingUsd:0};
      if(amount<(finite(prior.spentUsd)||0))return {ok:false,code:'ALLOCATION_BELOW_SPENT',message:'The new allocation cannot be below money already spent.'};
      if(sector){
        const envelope=Math.max(0,finite(fm.fiscalModel.annualSpendingUsd)||0);
        if(envelope<=0)return {ok:false,code:'BUDGET_ENVELOPE_UNAVAILABLE',message:'The annual expenditure plan is unavailable.'};
        const share=amount/envelope*100;
        const otherShare=(sectorRegistry.budgetSectors||[]).filter(s=>s.id!==dep).reduce((sum,s)=>sum+(finite(fm.allocations?.[s.id]?.sharePct)||0),0);
        if(otherShare+share>100.00001)return {ok:false,code:'BUDGET_SHARES_EXCEED_100',message:'Total sector budgets cannot exceed the annual expenditure plan.'};
        fm.allocations[dep]=Object.assign({},prior,{department:dep,sharePct:share,budgetUsd:amount,spentUsd:finite(prior.spentUsd)||0,
          remainingUsd:amount-(finite(prior.spentUsd)||0),updatedTurn:currentTurn(),source:'PLAYER_BUDGET_DISTRIBUTION'});
      }else{
        const cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
        if(amount>cash)return {ok:false,code:'INSUFFICIENT_TREASURY',message:'Legacy ministry ceiling cannot exceed the current treasury balance.'};
        fm.allocations[dep]={department:dep,budgetUsd:amount,spentUsd:finite(prior.spentUsd)||0,
          remainingUsd:amount-(finite(prior.spentUsd)||0),updatedTurn:currentTurn(),source:'PLAYER_ALLOCATION'};
      }
      fm.revision+=1;result={ok:true,code:'BUDGET_ALLOCATED',message:'Annual budget ceiling updated; this action does not spend cash.'};
    }else if(type==='transfer-budget'||type==='transfer-allocation'){
      const from=String(action.sourceDepartment||action.fromDepartment||'').toLowerCase().replace(/[\s-]+/g,'_');
      const to=String(action.targetDepartment||action.toDepartment||'').toLowerCase().replace(/[\s-]+/g,'_');
      if(!from||!to||!budgetSectorById(from)||!budgetSectorById(to))
        return {ok:false,code:'BUDGET_TRANSFER_SECTOR_INVALID',message:'Choose two valid budgeted ministries in this country.'};
      if(from===to)return {ok:false,code:'BUDGET_TRANSFER_SAME_MINISTRY',message:'Source and destination ministries must be different.'};
      if(amount===null||amount<=0)return {ok:false,code:'BUDGET_TRANSFER_AMOUNT_INVALID',message:'Transfer amount must be greater than zero.'};
      const moved=Math.round(amount*100)/100;
      if(!Number.isFinite(moved)||moved<=0)return {ok:false,code:'BUDGET_TRANSFER_AMOUNT_INVALID',message:'Transfer must be at least one cent.'};
      const idempotencyKey=String(action.idempotencyKey||action.requestId||'').trim().slice(0,160);
      if(idempotencyKey){
        const prior=fm.ledger.find(row=>row&&row.action==='BUDGET_TRANSFER_OUT'&&row.idempotencyKey===idempotencyKey);
        if(prior){
          const sameRequest=String(prior.department||'')===from&&String(prior.counterpartyDepartment||'')===to&&Math.abs((finite(prior.amountUsd)||0)-moved)<0.001;
          if(!sameRequest)return {ok:false,code:'BUDGET_TRANSFER_IDEMPOTENCY_CONFLICT',message:'This request key was already used for a different transfer. No funds were changed.'};
          return {ok:true,duplicate:true,code:'BUDGET_TRANSFER_ALREADY_POSTED',message:'This transfer request was already posted; the original transaction is returned without applying it again.',transferId:prior.transferId,sourceDepartment:from,targetDepartment:to,amountUsd:moved,treasuryCashMoved:false};
        }
      }
      const source=fm.allocations[from],target=fm.allocations[to];
      if(!isObject(source)||!isObject(target))return {ok:false,code:'BUDGET_TRANSFER_ALLOCATION_MISSING',message:'Both ministries need an existing national budget allocation before money can be reallocated.'};
      const sourceBudget=Math.max(0,finite(source.budgetUsd)||0),sourceSpent=Math.max(0,finite(source.spentUsd)||0);
      const sourceRemaining=Math.max(0,finite(source.remainingUsd)??(sourceBudget-sourceSpent));
      if(moved>sourceRemaining+0.0001)return {ok:false,code:'BUDGET_TRANSFER_EXCEEDS_REMAINING',message:'Transfer exceeds the source ministry’s unspent allocation. No funds were moved.'};
      const targetBudget=Math.max(0,finite(target.budgetUsd)||0),targetSpent=Math.max(0,finite(target.spentUsd)||0);
      const envelope=Math.max(0,finite(fm.fiscalModel.annualSpendingUsd)||0);
      if(envelope<=0)return {ok:false,code:'BUDGET_ENVELOPE_UNAVAILABLE',message:'The national annual budget envelope is unavailable.'};
      const sourceNext=sourceBudget-moved,targetNext=targetBudget+moved;
      if(sourceNext+0.0001<sourceSpent)return {ok:false,code:'BUDGET_TRANSFER_BELOW_ALREADY_SPENT',message:'The source allocation cannot be reduced below its recorded spending.'};
      source.budgetUsd=sourceNext;source.remainingUsd=Math.max(0,sourceNext-sourceSpent);
      source.sharePct=sourceNext/envelope*100;source.updatedTurn=currentTurn();source.source='INTER_MINISTRY_TRANSFER';
      target.budgetUsd=targetNext;target.remainingUsd=Math.max(0,targetNext-targetSpent);
      target.sharePct=targetNext/envelope*100;target.updatedTurn=currentTurn();target.source='INTER_MINISTRY_TRANSFER';
      const transferId='BUDGET-XFER-'+p.countryCode+'-'+currentTurn()+'-'+(Number(fm.revision)||0);
      const note=String(action.description||('Budget reallocation: '+from+' to '+to)).slice(0,160);
      postLedger(fm,p,{department:from,action:'BUDGET_TRANSFER_OUT',category:'inter_ministry_budget_transfer',amountUsd:moved,transferId,idempotencyKey:idempotencyKey||null,counterpartyDepartment:to,description:note});
      postLedger(fm,p,{department:to,action:'BUDGET_TRANSFER_IN',category:'inter_ministry_budget_transfer',amountUsd:moved,transferId,idempotencyKey:idempotencyKey||null,counterpartyDepartment:from,description:note});
      fm.revision+=1;
      result={ok:true,code:'BUDGET_TRANSFER_POSTED',message:'Budget allocation transferred within '+p.name+'. National treasury cash is unchanged until the receiving ministry executes a funded expense.',transferId,sourceDepartment:from,targetDepartment:to,amountUsd:moved,treasuryCashMoved:false};
    }else if(type==='spend-budget'||type==='spend'||type==='pay-expense'){
      const dep=String(action.department||action.ministryId||'').toLowerCase(),category=String(action.spendType||action.category||'general').toLowerCase();
      const validTypes=['salary','purchase','maintenance','general','investment','emergency','debt_service'];
      const allocation=fm.allocations[dep];
      if(!DEPARTMENTS.some(x=>x[0]===dep))return {ok:false,code:'MINISTRY_INVALID',message:'Choose a supported government sector.'};
      if(!validTypes.includes(category))return {ok:false,code:'EXPENSE_CATEGORY_INVALID',message:'Choose salary, purchase, maintenance, general, investment, emergency or debt service.'};
      if(category==='emergency'&&dep!=='emergency_reserve')return {ok:false,code:'EMERGENCY_SECTOR_REQUIRED',message:'Emergency spending must use the Emergency & Strategic Reserve sector.'};
      if(category==='debt_service'&&dep!=='debt_service')return {ok:false,code:'DEBT_SERVICE_SECTOR_REQUIRED',message:'Debt-service spending must use the Debt Service & Financial Stability sector.'};
      if(amount===null||amount<=0)return {ok:false,code:'EXPENSE_AMOUNT_INVALID',message:'Expense amount must be greater than zero.'};
      if(!isObject(allocation))return {ok:false,code:'BUDGET_ALLOCATION_REQUIRED',message:'This sector has no budget allocation. Distribute the budget before spending.'};
      if(amount>(finite(allocation.remainingUsd)||0))return {ok:false,code:'ALLOCATION_LIMIT_EXCEEDED',message:'Expense exceeds this sector’s remaining fiscal-year allocation.'};
      const cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
      if(amount>cash)return {ok:false,code:'INSUFFICIENT_TREASURY',message:'Insufficient treasury balance; expense rejected.'};
      const reservePct=Math.max(0,finite(fm.policy.minimumReservePctOfAnnualSpending)||0);
      const manualReserveFloor=Math.max(0,finite(fm.fiscalModel.annualSpendingUsd)||0)*reservePct/100;
      const nationalReserveFloor=p.countryCode!==getPlayerCode()
        ? Math.max(0,finite(fm.nationalReserve?.balanceUsd)||0) : 0;
      const reserveFloor=Math.max(manualReserveFloor,nationalReserveFloor);
      if(category!=='emergency'&&category!=='debt_service'&&cash-amount+0.01<reserveFloor)
        return {ok:false,code:'MINIMUM_RESERVE_FLOOR',message:'This expense would breach the configured minimum treasury reserve. Use the emergency category only for an authorized emergency.'};
      allocation.spentUsd=(finite(allocation.spentUsd)||0)+amount;
      allocation.remainingUsd=Math.max(0,(finite(allocation.budgetUsd)||0)-allocation.spentUsd);
      fm.treasuryBalanceUsd=cash-amount;
      if ((category==='emergency'||category==='debt_service') && p.countryCode!==getPlayerCode() &&
          isObject(fm.nationalReserve) && finite(fm.nationalReserve.balanceUsd)!==null &&
          fm.nationalReserve.balanceUsd>fm.treasuryBalanceUsd) {
        const reserveRelease=fm.nationalReserve.balanceUsd-fm.treasuryBalanceUsd;
        fm.nationalReserve.balanceUsd=Math.max(0,fm.treasuryBalanceUsd);
        fm.nationalReserve.lifetimeReleasesUsd=Number(((finite(fm.nationalReserve.lifetimeReleasesUsd)||0)+reserveRelease).toFixed(2));
        if ((finite(fm.nationalReserve.periodOpeningBalanceUsd)||0)>fm.nationalReserve.balanceUsd)
          fm.nationalReserve.periodOpeningBalanceUsd=fm.nationalReserve.balanceUsd;
        fm.nationalReserve.currentPeriodContributionUsd=Number(Math.max(0,
          fm.nationalReserve.balanceUsd-(finite(fm.nationalReserve.periodOpeningBalanceUsd)||0)).toFixed(2));
        fm.nationalReserve.lastReleaseUsd=Number(reserveRelease.toFixed(2));
        fm.nationalReserve.lastReleaseTurn=currentTurn();
        fm.nationalReserve.lastReleaseReason='AUTHORIZED_EMERGENCY_OR_DEBT_SERVICE';
        fm.nationalReserve.availableForGeneralSpendingUsd=0;
      }
      fm.cumulativeSpendingUsd=(finite(fm.cumulativeSpendingUsd)||0)+amount;
      fm.currentYearSpendingUsd=(finite(fm.currentYearSpendingUsd)||0)+amount;
      const fb=financeBucketFor(root,p,true);
      fb.spending=(finite(fb.spending)||0)+amount;
      fb.operatingExpenditure=(finite(fb.operatingExpenditure)||0)+amount;
      if(category==='purchase'||category==='investment')fb.capitalExpenditure=(finite(fb.capitalExpenditure)||0)+amount;
      const expenseEntry=postLedger(fm,p,{department:dep,action:'EXPENSE',category,amountUsd:amount,description:String(action.description||'').slice(0,160)});
      fm.revision+=1;result={ok:true,code:'EXPENSE_POSTED',transactionId:expenseEntry.transactionId,message:'Expense posted, charged to the sector ceiling and deducted from available treasury.'};
    }else if(type==='rollback-home-ministry-expense'){
      const transactionId=String(action.transactionId||'').trim();
      const original=fm.ledger.find(row=>row&&String(row.transactionId||'')===transactionId);
      const originalDepartment=String(original&&original.department||''),originalDescription=String(original&&original.description||'');
      const homeExpense=originalDepartment==='interior'&&originalDescription.startsWith('OMEGA_HOME_BUDGET:');
      const militaryExpense=originalDepartment==='defense'&&originalDescription.startsWith('OMEGA_MILITARY_BUDGET:');
      if(!original||original.action!=='EXPENSE'||(!homeExpense&&!militaryExpense))
        return{ok:false,code:'MINISTRY_EXPENSE_ROLLBACK_REFERENCE_INVALID',message:'Only an identifiable Home or Defense Ministry expense can be reversed.'};
      if(original.reversedBy)return{ok:false,code:'HOME_EXPENSE_ALREADY_REVERSED',message:'This expense has already been reversed.'};
      if(Math.floor(finite(original.fiscalYearIndex)||0)!==Math.floor(finite(fm.fiscalYearIndex)||0))
        return{ok:false,code:'HOME_EXPENSE_ROLLBACK_FISCAL_YEAR_MISMATCH',message:'A prior fiscal-year expense cannot be reversed by this rollback.'};
      const allocation=fm.allocations?.[originalDepartment],refund=finite(original.amountUsd);
      if(!isObject(allocation)||refund===null||refund<=0||Math.max(0,finite(allocation.spentUsd)||0)+0.01<refund)
        return{ok:false,code:'HOME_EXPENSE_ROLLBACK_LEDGER_MISMATCH',message:'Finance ledger and ministry allocation do not permit a safe rollback.'};
      original.reversedBy='ROLLBACK-'+String((finite(fm.revision)||0)+1)+'-'+currentTurn();
      allocation.spentUsd=Math.max(0,(finite(allocation.spentUsd)||0)-refund);
      allocation.remainingUsd=Math.max(0,(finite(allocation.budgetUsd)||0)-allocation.spentUsd);
      fm.treasuryBalanceUsd=Math.max(0,(finite(fm.treasuryBalanceUsd)||0)+refund);
      fm.currentYearSpendingUsd=Math.max(0,(finite(fm.currentYearSpendingUsd)||0)-refund);
      fm.cumulativeSpendingUsd=Math.max(0,(finite(fm.cumulativeSpendingUsd)||0)-refund);
      const fb=financeBucketFor(root,p,true);
      fb.spending=Math.max(0,(finite(fb.spending)||0)-refund);
      if(['purchase','investment'].includes(String(original.category||'')))fb.capitalExpenditure=Math.max(0,(finite(fb.capitalExpenditure)||0)-refund);
      else fb.operatingExpenditure=Math.max(0,(finite(fb.operatingExpenditure)||0)-refund);
      const reversal=postLedger(fm,p,{department:originalDepartment,action:'EXPENSE_ROLLBACK',category:original.category,
        amountUsd:-refund,description:'OMEGA_HOME_BUDGET_ROLLBACK:'+transactionId,referenceTransactionId:transactionId});
      fm.revision+=1;
      result={ok:true,code:'HOME_EXPENSE_ROLLED_BACK',transactionId:reversal.transactionId,reversedTransactionId:transactionId,
        message:'The Home Ministry expense and its Finance allocation were rolled back.'};
    }else if(type==='borrow'||type==='take-loan'){
      if(amount===null||amount<=0)return {ok:false,code:'LOAN_AMOUNT_INVALID',message:'Loan principal must be greater than zero.'};
      const gdp=finite(e.gdp)||0,debt=Math.max(0,finite(e.debt)||0);
      if(amount>gdp*Number(rules.maximumBorrowTransactionPercentOfGDP??5)/100)return {ok:false,code:'LOAN_TRANSACTION_LIMIT',message:'Loan exceeds the configured per-transaction GDP limit.'};
      if(debt+amount>gdp*Number(rules.maximumDebtToGDPForNewBorrowingPct??300)/100)return {ok:false,code:'DEBT_CEILING_REACHED',message:'Loan rejected by the modeled debt-to-GDP ceiling.'};
      e.debt=debt+amount;fm.treasuryBalanceUsd=(finite(fm.treasuryBalanceUsd)||0)+amount;
      fm.cumulativeBorrowingUsd=(finite(fm.cumulativeBorrowingUsd)||0)+amount;
      fm.currentYearBorrowingUsd=(finite(fm.currentYearBorrowingUsd)||0)+amount;
      const fb=financeBucketFor(root,p,true);fb.borrowingProceeds=(finite(fb.borrowingProceeds)||0)+amount;
      postLedger(fm,p,{department:'finance',action:'BORROW',category:'sovereign_debt',amountUsd:amount,description:String(action.description||'Sovereign borrowing').slice(0,160)});
      fm.revision+=1;result={ok:true,code:'BORROW_POSTED',message:'Loan posted to treasury and national debt. Interest accrues in future simulation turns.'};
    }else if(type==='repay-debt'){
      const debt=Math.max(0,finite(e.debt)||0),cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
      if(amount===null||amount<=0)return {ok:false,code:'REPAY_AMOUNT_INVALID',message:'Debt repayment must be greater than zero.'};
      if(amount>cash)return {ok:false,code:'INSUFFICIENT_TREASURY',message:'Insufficient treasury balance for this repayment.'};
      if(amount>debt)return {ok:false,code:'REPAY_EXCEEDS_DEBT',message:'Repayment cannot exceed outstanding public debt.'};
      const worldBankApi=global.OmegaWorldBankLending||(global.Omega&&global.Omega.WorldBankLending);
      try {
        if(worldBankApi&&typeof worldBankApi.applyManualRepayment==='function'&&worldBankApi.diagnostics?.().initialized){
          const linked=worldBankApi.applyManualRepayment(p.countryCode,amount);
          if(!linked||linked.ok!==true)return{ok:false,code:'WORLD_BANK_REPAYMENT_SYNC_FAILED',message:'The World Bank contract ledger could not reconcile this principal payment.',detail:linked||null};
        }
      } catch(error) { return{ok:false,code:'WORLD_BANK_REPAYMENT_SYNC_FAILED',message:String(error?.message||error)}; }
      e.debt=debt-amount;fm.treasuryBalanceUsd=cash-amount;
      fm.cumulativeDebtRepaymentUsd=(finite(fm.cumulativeDebtRepaymentUsd)||0)+amount;
      fm.currentYearDebtPrincipalRepaymentUsd=(finite(fm.currentYearDebtPrincipalRepaymentUsd)||0)+amount;
      const fb=financeBucketFor(root,p,true);fb.debtRepayments=(finite(fb.debtRepayments)||0)+amount;
      postLedger(fm,p,{department:'finance',action:'DEBT_REPAYMENT',category:'sovereign_debt',amountUsd:amount,description:String(action.description||'Principal repayment').slice(0,160)});
      fm.revision+=1;result={ok:true,code:'DEBT_REPAID',message:'Principal repaid; treasury, public debt and matching World Bank principal were updated.'};
    }else if(type==='world-bank-debt-service'){
      if(action.authorization!=='OMEGA_WORLD_BANK_LENDING')
        return{ok:false,code:'WORLD_BANK_AUTHORIZATION_REQUIRED',message:'Only the World Bank lending runtime can post contract debt service.'};
      const principalPaid=finite(action.principalPaidUsd),interestPaid=finite(action.interestPaidUsd);
      const debt=Math.max(0,finite(e.debt)||0),cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
      if(amount===null||amount<=0||principalPaid===null||interestPaid===null||principalPaid<0||interestPaid<0||Math.abs(principalPaid+interestPaid-amount)>0.02)
        return{ok:false,code:'WORLD_BANK_DEBT_SERVICE_SPLIT_INVALID',message:'Principal and interest must sum to the authorized settlement amount.'};
      if(amount>cash+0.01)return{ok:false,code:'INSUFFICIENT_TREASURY',message:'Treasury cannot cover scheduled World Bank debt service.'};
      if(principalPaid>debt+0.01)return{ok:false,code:'REPAY_EXCEEDS_DEBT',message:'World Bank principal repayment exceeds outstanding public debt.'};
      e.debt=Math.max(0,debt-amount);fm.treasuryBalanceUsd=Math.max(0,cash-amount);
      fm.cumulativeDebtRepaymentUsd=(finite(fm.cumulativeDebtRepaymentUsd)||0)+principalPaid;
      fm.currentYearDebtPrincipalRepaymentUsd=(finite(fm.currentYearDebtPrincipalRepaymentUsd)||0)+principalPaid;
      fm.cumulativeInterestUsd=(finite(fm.cumulativeInterestUsd)||0)+interestPaid;
      fm.currentYearInterestUsd=(finite(fm.currentYearInterestUsd)||0)+interestPaid;
      const wbFinanceBucket=financeBucketFor(root,p,true);
      wbFinanceBucket.debtRepayments=(finite(wbFinanceBucket.debtRepayments)||0)+principalPaid;
      postLedger(fm,p,{department:'finance',action:'WORLD_BANK_DEBT_SERVICE',category:'sovereign_debt',
        amountUsd:amount,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
        description:String(action.description||'World Bank scheduled principal and interest repayment').slice(0,160)});
      fm.revision+=1;result={ok:true,code:'WORLD_BANK_DEBT_SERVICE_POSTED',message:'World Bank principal and interest were settled against Treasury and public debt.'};
    }else if(type==='institution-interest-accrual'){
      const institutionId=String(action.institutionId||'').trim().toUpperCase();
      const contractId=String(action.contractId||'').trim();
      if(action.authorization!=='OMEGA_GOVERNMENT_BANKING'||!institutionId||!contractId)
        return{ok:false,code:'INSTITUTION_INTEREST_AUTHORIZATION_REQUIRED',message:'Only the unified Banking engine can accrue linked institutional contract interest.'};
      if(amount===null||amount<=0)return{ok:false,code:'INSTITUTION_INTEREST_AMOUNT_INVALID'};
      e.debt=Math.max(0,finite(e.debt)||0)+amount;
      fm.cumulativeInterestUsd=(finite(fm.cumulativeInterestUsd)||0)+amount;
      fm.currentYearInterestUsd=(finite(fm.currentYearInterestUsd)||0)+amount;
      const accrualEntry=postLedger(fm,p,{department:'finance',action:'INSTITUTION_INTEREST_ACCRUAL',
        category:'institutional_sovereign_debt',institutionId,contractId,amountUsd:amount,
        description:String(action.description||('Accrued contract interest: '+institutionId)).slice(0,160)});
      fm.revision+=1;result={ok:true,code:'INSTITUTION_INTEREST_ACCRUED',transactionId:accrualEntry.transactionId,
        message:'Institutional interest was added once to the existing sovereign debt ledger.'};
    }else if(type==='institution-debt-service'){
      const institutionId=String(action.institutionId||'').trim().toUpperCase();
      const contractId=String(action.contractId||'').trim();
      if(action.authorization!=='OMEGA_GOVERNMENT_BANKING'||!institutionId||!contractId)
        return{ok:false,code:'INSTITUTION_DEBT_SERVICE_AUTHORIZATION_REQUIRED',message:'Only the unified Government Banking institution network can post a linked institution contract payment.'};
      const principalPaid=finite(action.principalPaidUsd),interestPaid=finite(action.interestPaidUsd);
      const debt=Math.max(0,finite(e.debt)||0),cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
      if(amount===null||amount<=0||principalPaid===null||interestPaid===null||principalPaid<0||interestPaid<0||Math.abs(principalPaid+interestPaid-amount)>0.02)
        return{ok:false,code:'INSTITUTION_DEBT_SERVICE_SPLIT_INVALID',message:'Principal and interest must sum to the authorized institution payment.'};
      if(amount>cash+0.01)return{ok:false,code:'INSUFFICIENT_TREASURY',message:'Treasury cannot cover the institution contract payment.'};
      if(principalPaid>debt+0.01)return{ok:false,code:'REPAY_EXCEEDS_DEBT',message:'Institution principal repayment exceeds outstanding public debt.'};
      e.debt=Math.max(0,debt-amount);fm.treasuryBalanceUsd=Math.max(0,cash-amount);
      fm.cumulativeDebtRepaymentUsd=(finite(fm.cumulativeDebtRepaymentUsd)||0)+principalPaid;
      fm.currentYearDebtPrincipalRepaymentUsd=(finite(fm.currentYearDebtPrincipalRepaymentUsd)||0)+principalPaid;
      fm.cumulativeInterestUsd=(finite(fm.cumulativeInterestUsd)||0)+interestPaid;
      fm.currentYearInterestUsd=(finite(fm.currentYearInterestUsd)||0)+interestPaid;
      const institutionFinanceBucket=financeBucketFor(root,p,true);
      institutionFinanceBucket.debtRepayments=(finite(institutionFinanceBucket.debtRepayments)||0)+principalPaid;
      const entry=postLedger(fm,p,{department:'finance',action:'INSTITUTION_DEBT_SERVICE',category:'institutional_sovereign_debt',
        institutionId,contractId,amountUsd:amount,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
        description:String(action.description||('Institution contract payment: '+institutionId)).slice(0,160)});
      fm.revision+=1;result={ok:true,code:'INSTITUTION_DEBT_SERVICE_POSTED',transactionId:entry.transactionId,
        message:'Institution principal and interest were settled against the existing Finance Treasury and national debt.'};
    }else return {ok:false,code:'UNKNOWN_FINANCE_ACTION',message:'Unknown Finance Ministry command.'};
    fm.ledger=fm.ledger.slice(-Number(rules.maximumLedgerEntries||500));
    if(result?.ok&&idempotencyKey){
      const periodIndex=Math.max(0,Math.floor(finite(fm.fiscalYearIndex)||0));
      let postedEntry=null;
      if(result.transferId){
        const last=fm.ledger.length-1;
        const transferRows=[fm.ledger[last-1],fm.ledger[last]].filter(row=>row&&row.transferId===result.transferId);
        for(const row of transferRows){row.idempotencyKey=idempotencyKey;row.idempotencyFingerprint=idempotencyFingerprint;}
        postedEntry=transferRows.find(row=>row.action==='BUDGET_TRANSFER_OUT')||transferRows[0]||null;
      }else{
        postedEntry=fm.ledger[fm.ledger.length-1]||null;
        if(postedEntry){postedEntry.idempotencyKey=idempotencyKey;postedEntry.idempotencyFingerprint=idempotencyFingerprint;}
      }
      if(postedEntry&&Math.floor(finite(postedEntry.fiscalYearIndex)??periodIndex)===periodIndex){
        if(!result.transactionId&&postedEntry.transactionId)result.transactionId=postedEntry.transactionId;
        rememberFiscalTransaction(fm,idempotencyKey,idempotencyFingerprint,postedEntry,action,result);
      }
    }
    updateFiscalPeriodAccount(fm,currentTurn());
    syncEconomyRecord(p,fm,root);
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:p.countryCode,action:type,turn:currentTurn(),revision:fm.revision});
    return Object.assign(result,{countryCode:p.countryCode,treasuryBalanceUsd:fm.treasuryBalanceUsd,revision:fm.revision});
  }
  function postBilateralLoanTransaction(input){
    input=isObject(input)?input:{};
    if(input.authorization!=='OMEGA_GOVERNMENT_BANKING')
      return{ok:false,code:'BILATERAL_FINANCE_AUTHORIZATION_REQUIRED'};
    const operation=String(input.operation||'').trim().toUpperCase();
    if(!['DISBURSE','INTEREST_ACCRUAL','REPAYMENT'].includes(operation))
      return{ok:false,code:'BILATERAL_FINANCE_OPERATION_INVALID'};
    const lender=resolveProfile(input.lenderCountryId||input.lenderCountryCode);
    const borrower=resolveProfile(input.borrowerCountryId||input.borrowerCountryCode);
    if(!lender||!borrower)return{ok:false,code:'BILATERAL_FINANCE_COUNTRY_NOT_FOUND'};
    if(lender.countryCode===borrower.countryCode)
      return{ok:false,code:'BILATERAL_FINANCE_SAME_COUNTRY'};
    if(!isPlayable(lender)||!isPlayable(borrower))
      return{ok:false,code:'BILATERAL_FINANCE_ECONOMIC_BASELINE_UNAVAILABLE'};
    const contractId=String(input.contractId||'').trim();
    const transactionId=String(input.transactionId||'').trim().slice(0,160);
    if(!contractId||!transactionId)return{ok:false,code:'BILATERAL_FINANCE_REFERENCE_REQUIRED'};
    const amount=finite(input.amountUsd);
    const principal=finite(input.principalUsd);
    const interest=finite(input.interestUsd);
    if(amount===null||amount<=0||principal===null||interest===null||principal<0||interest<0)
      return{ok:false,code:'BILATERAL_FINANCE_AMOUNT_INVALID'};
    if(operation==='DISBURSE'&&(principal<=0||interest!==0||Math.abs(amount-principal)>0.02))
      return{ok:false,code:'BILATERAL_FINANCE_DISBURSEMENT_SPLIT_INVALID'};
    if(operation==='INTEREST_ACCRUAL'&&(principal!==0||interest<=0||Math.abs(amount-interest)>0.02))
      return{ok:false,code:'BILATERAL_FINANCE_ACCRUAL_SPLIT_INVALID'};
    if(operation==='REPAYMENT'&&(principal+interest<=0||Math.abs(amount-principal-interest)>0.02))
      return{ok:false,code:'BILATERAL_FINANCE_REPAYMENT_SPLIT_INVALID'};
    const root=rootState();
    const banking=ensureObject(root,'governmentBanking');
    const network=ensureObject(banking,'institutionNetwork');
    const postings=ensureObject(network,'bilateralFinancePostings');
    const fingerprint=JSON.stringify({operation,lender:lender.countryCode,borrower:borrower.countryCode,
      contractId,amountUsd:Math.round(amount*100)/100,principalUsd:Math.round(principal*100)/100,
      interestUsd:Math.round(interest*100)/100});
    const prior=postings[transactionId];
    if(prior){
      if(prior.fingerprint!==fingerprint)
        return{ok:false,code:'BILATERAL_FINANCE_IDEMPOTENCY_CONFLICT',transactionId};
      return Object.assign({},clone(prior.result||{}),{ok:true,duplicate:true,code:'BILATERAL_FINANCE_ALREADY_POSTED'});
    }
    const lenderModel=ensureFinanceState(lender,root),borrowerModel=ensureFinanceState(borrower,root);
    reconcileExternalTreasury(lender,lenderModel,root);
    reconcileExternalTreasury(borrower,borrowerModel,root);
    updateFiscalPeriodAccount(lenderModel,currentTurn());
    updateFiscalPeriodAccount(borrowerModel,currentTurn());
    const lenderEconomy=root.economy?.[lender.economyKey]||getEconomyRecord(lender);
    const borrowerEconomy=root.economy?.[borrower.economyKey]||getEconomyRecord(borrower);
    if(!isObject(lenderEconomy)||!isObject(borrowerEconomy))
      return{ok:false,code:'BILATERAL_FINANCE_ECONOMY_STATE_UNAVAILABLE'};
    const lenderCash=Math.max(0,finite(lenderModel.treasuryBalanceUsd)||0);
    const borrowerCash=Math.max(0,finite(borrowerModel.treasuryBalanceUsd)||0);
    const lenderReserve=Math.max(0,finite(lenderModel.nationalReserve?.balanceUsd)||0,lenderCash*0.10);
    const borrowerReserve=Math.max(0,finite(borrowerModel.nationalReserve?.balanceUsd)||0,borrowerCash*0.10);
    let result=null;
    if(operation==='DISBURSE'){
      if(lenderCash-principal<lenderReserve-0.01)
        return{ok:false,code:'BILATERAL_LENDER_LIQUIDITY_BELOW_RESERVE',availableUsd:Math.max(0,lenderCash-lenderReserve),requiredUsd:principal};
      lenderModel.treasuryBalanceUsd=lenderCash-principal;
      borrowerModel.treasuryBalanceUsd=borrowerCash+principal;
      borrowerEconomy.debt=Math.max(0,finite(borrowerEconomy.debt)||0)+principal;
      borrowerModel.cumulativeBorrowingUsd=(finite(borrowerModel.cumulativeBorrowingUsd)||0)+principal;
      borrowerModel.currentYearBorrowingUsd=(finite(borrowerModel.currentYearBorrowingUsd)||0)+principal;
      borrowerModel.sovereignLoanLiabilitiesUsd=(finite(borrowerModel.sovereignLoanLiabilitiesUsd)||0)+principal;
      lenderModel.sovereignLoanAssetsUsd=(finite(lenderModel.sovereignLoanAssetsUsd)||0)+principal;
      postLedger(borrowerModel,borrower,{department:'finance',action:'INTERNATIONAL_BILATERAL_LOAN_DISBURSED',
        category:'sovereign_bilateral_debt',amountUsd:principal,contractId,lenderCountryCode:lender.countryCode,
        lenderCountryName:lender.name,counterpartyCountryCode:lender.countryCode,transactionId,
        description:'Cross-border sovereign loan proceeds credited to Treasury'});
      postLedger(lenderModel,lender,{department:'finance',action:'INTERNATIONAL_BILATERAL_LOAN_ASSET_ORIGINATED',
        category:'sovereign_bilateral_loan_asset',amountUsd:principal,contractId,borrowerCountryCode:borrower.countryCode,
        borrowerCountryName:borrower.name,counterpartyCountryCode:borrower.countryCode,transactionId,
        description:'Sovereign loan asset funded from lender Treasury'});
      result={ok:true,code:'BILATERAL_LOAN_DISBURSED',transactionId,amountUsd:principal,
        lenderTreasuryBalanceUsd:lenderModel.treasuryBalanceUsd,borrowerTreasuryBalanceUsd:borrowerModel.treasuryBalanceUsd};
    }else if(operation==='INTEREST_ACCRUAL'){
      borrowerEconomy.debt=Math.max(0,finite(borrowerEconomy.debt)||0)+interest;
      borrowerModel.cumulativeInterestUsd=(finite(borrowerModel.cumulativeInterestUsd)||0)+interest;
      borrowerModel.currentYearInterestUsd=(finite(borrowerModel.currentYearInterestUsd)||0)+interest;
      borrowerModel.sovereignLoanLiabilitiesUsd=(finite(borrowerModel.sovereignLoanLiabilitiesUsd)||0)+interest;
      lenderModel.sovereignLoanInterestReceivableUsd=(finite(lenderModel.sovereignLoanInterestReceivableUsd)||0)+interest;
      postLedger(borrowerModel,borrower,{department:'finance',action:'INTERNATIONAL_BILATERAL_INTEREST_ACCRUAL',
        category:'sovereign_bilateral_debt',amountUsd:interest,contractId,lenderCountryCode:lender.countryCode,
        counterpartyCountryCode:lender.countryCode,transactionId,
        description:'Daily interest accrued on bilateral sovereign loan'});
      postLedger(lenderModel,lender,{department:'finance',action:'INTERNATIONAL_BILATERAL_INTEREST_RECEIVABLE',
        category:'sovereign_bilateral_loan_asset',amountUsd:interest,contractId,borrowerCountryCode:borrower.countryCode,
        counterpartyCountryCode:borrower.countryCode,transactionId,
        description:'Bilateral sovereign loan interest receivable accrued'});
      result={ok:true,code:'BILATERAL_INTEREST_ACCRUED',transactionId,amountUsd:interest};
    }else{
      const total=principal+interest;
      if(borrowerCash-total<borrowerReserve-0.01)
        return{ok:false,code:'BILATERAL_BORROWER_LIQUIDITY_BELOW_RESERVE',
          availableUsd:Math.max(0,borrowerCash-borrowerReserve),requiredUsd:total};
      const debt=Math.max(0,finite(borrowerEconomy.debt)||0);
      if(total>debt+0.02)
        return{ok:false,code:'BILATERAL_REPAYMENT_EXCEEDS_RECORDED_DEBT',debtUsd:debt,repaymentUsd:total};
      borrowerModel.treasuryBalanceUsd=borrowerCash-total;
      lenderModel.treasuryBalanceUsd=lenderCash+total;
      borrowerEconomy.debt=Math.max(0,debt-total);
      borrowerModel.cumulativeDebtRepaymentUsd=(finite(borrowerModel.cumulativeDebtRepaymentUsd)||0)+principal;
      borrowerModel.currentYearDebtPrincipalRepaymentUsd=(finite(borrowerModel.currentYearDebtPrincipalRepaymentUsd)||0)+principal;
      borrowerModel.cumulativeInterestUsd=(finite(borrowerModel.cumulativeInterestUsd)||0)+interest;
      borrowerModel.currentYearInterestUsd=(finite(borrowerModel.currentYearInterestUsd)||0)+interest;
      borrowerModel.sovereignLoanLiabilitiesUsd=Math.max(0,(finite(borrowerModel.sovereignLoanLiabilitiesUsd)||0)-total);
      lenderModel.sovereignLoanAssetsUsd=Math.max(0,(finite(lenderModel.sovereignLoanAssetsUsd)||0)-principal);
      lenderModel.sovereignLoanInterestReceivableUsd=Math.max(0,(finite(lenderModel.sovereignLoanInterestReceivableUsd)||0)-interest);
      lenderModel.sovereignLoanInterestIncomeUsd=(finite(lenderModel.sovereignLoanInterestIncomeUsd)||0)+interest;
      postLedger(borrowerModel,borrower,{department:'finance',action:'INTERNATIONAL_BILATERAL_LOAN_REPAYMENT',
        category:'sovereign_bilateral_debt',amountUsd:total,principalPaidUsd:principal,interestPaidUsd:interest,
        contractId,lenderCountryCode:lender.countryCode,counterpartyCountryCode:lender.countryCode,transactionId,
        description:'Bilateral sovereign loan principal and interest paid'});
      postLedger(lenderModel,lender,{department:'finance',action:'INTERNATIONAL_BILATERAL_LOAN_RECEIPT',
        category:'sovereign_bilateral_loan_asset',amountUsd:total,principalReceivedUsd:principal,
        interestReceivedUsd:interest,contractId,borrowerCountryCode:borrower.countryCode,
        counterpartyCountryCode:borrower.countryCode,transactionId,
        description:'Bilateral sovereign loan principal and interest received'});
      result={ok:true,code:'BILATERAL_REPAYMENT_POSTED',transactionId,amountUsd:total,principalPaidUsd:principal,
        interestPaidUsd:interest,lenderTreasuryBalanceUsd:lenderModel.treasuryBalanceUsd,
        borrowerTreasuryBalanceUsd:borrowerModel.treasuryBalanceUsd};
    }
    lenderModel.revision=(finite(lenderModel.revision)||0)+1;
    borrowerModel.revision=(finite(borrowerModel.revision)||0)+1;
    lenderModel.lastSyncedTreasuryBalanceUsd=lenderModel.treasuryBalanceUsd;
    borrowerModel.lastSyncedTreasuryBalanceUsd=borrowerModel.treasuryBalanceUsd;
    updateFiscalPeriodAccount(lenderModel,currentTurn());
    updateFiscalPeriodAccount(borrowerModel,currentTurn());
    syncEconomyRecord(lender,lenderModel,root);
    syncEconomyRecord(borrower,borrowerModel,root);
    postings[transactionId]={fingerprint,result:clone(result),turn:currentTurn(),
      lenderCountryCode:lender.countryCode,borrowerCountryCode:borrower.countryCode,contractId};
    const limit=20000,keys=Object.keys(postings);
    if(keys.length>limit)for(const old of keys.slice(0,keys.length-limit))delete postings[old];
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:lender.countryCode,action:'bilateral-loan',turn:currentTurn(),revision:lenderModel.revision});
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:borrower.countryCode,action:'bilateral-loan',turn:currentTurn(),revision:borrowerModel.revision});
    return result;
  }
  function recalculateFiscal(p,fm,e){
    const gdp=finite(e?.gdp)??finite(p.indicators?.gdpCurrentUsd);if(gdp===null||gdp<=0)return;
    fm.fiscalModel.annualRevenueUsd=gdp*(finite(fm.policy?.taxRatePct)??Number(rules.defaultTaxRatePct||18))/100;
    fm.fiscalModel.annualSpendingUsd=gdp*(finite(fm.fiscalModel.spendingToGdpPct)??0)/100;
    fm.fiscalModel.annualBudgetBalanceUsd=fm.fiscalModel.annualRevenueUsd-fm.fiscalModel.annualSpendingUsd;
    initializeSectorAllocations(fm);
  }
  function advanceFinanceProfile(p,root,turnNumber,dt,years,newYearIndex){
    if(!isPlayable(p))return{processed:0,unavailable:true,duplicate:false,externalTreasuryChanged:false};
    const fm=ensureFinanceState(p,root);
    const previousFinanceTurn=finite(fm.lastProcessedTurn);
    const financeAnchorTurn=previousFinanceTurn!==null?previousFinanceTurn:finite(fm.initializedTurn);
    const elapsedTurns=Math.max(1,turnNumber-(financeAnchorTurn!==null?financeAnchorTurn:turnNumber-1));
    const progressionYears=years*elapsedTurns;
    const alreadyProcessed=previousFinanceTurn!==null&&turnNumber<=previousFinanceTurn;
    if(alreadyProcessed){
      const externalTreasuryChanged=reconcileExternalTreasury(p,fm,root,turnNumber,dt);
      if(externalTreasuryChanged){
        updateFiscalPeriodAccount(fm,turnNumber);
        updateAutomaticNationalReserve(p,fm,turnNumber);
        syncEconomyRecord(p,fm,root);
      }
      return{processed:0,unavailable:false,duplicate:true,externalTreasuryChanged};
    }
    const e=root.economy?.[p.economyKey]||getEconomyRecord(p);
    if(!isObject(e)){
      const externalTreasuryChanged=reconcileExternalTreasury(p,fm,root,turnNumber,dt);
      if(externalTreasuryChanged){
        updateFiscalPeriodAccount(fm,turnNumber);
        updateAutomaticNationalReserve(p,fm,turnNumber);
        syncEconomyRecord(p,fm,root);
      }
      return{processed:0,unavailable:true,duplicate:false,externalTreasuryChanged};
    }
    const externalTreasuryChanged=reconcileExternalTreasury(p,fm,root,turnNumber,dt);
    const gdpBefore=finite(e.gdp)??finite(p.indicators?.gdpCurrentUsd);
    if(gdpBefore===null||gdpBefore<=0)return{processed:0,unavailable:true,duplicate:false,externalTreasuryChanged};
    prepareMonthlyFiscalPeriod(fm,p,turnNumber,dt,root);
    const macroGrowth=String(p.countryCode||'').toUpperCase()!==String(getPlayerCode()||'').toUpperCase()
      ?finite(e.npcMacroEconomy?.annualGrowthRatePct):null;
    const growth=clamp(macroGrowth??finite(e.gdp_growth)??finite(p.indicators?.gdpGrowthPct)??0,-99,100);
    const gdpAfter=Math.max(0,gdpBefore*Math.pow(1+growth/100,progressionYears));e.gdp=gdpAfter;
    e.gdp_growth=Number(growth.toFixed(6));
    const debtBefore=Math.max(0,finite(e.debt)??finite(p.indicators?.publicDebtUsd)??0);
    const rate=clamp(finite(fm.policy?.interestRateAnnualPct)??Number(rules.defaultPolicyInterestRatePct||3),0,100);
    // World Bank contract principal/interest are handled by the separate loan ledger.
    // Do not apply the general policy rate to the same principal a second time.
    let worldBankBalance=0,worldBankInterest=0,institutionBalance=0;
    const worldBankApi=global.OmegaWorldBankLending||(global.Omega&&global.Omega.WorldBankLending);
    try{
      const state=worldBankApi&&typeof worldBankApi.diagnostics==='function'?worldBankApi.diagnostics():null;
      if(state?.initialized&&typeof worldBankApi.getOutstandingBalance==='function'&&typeof worldBankApi.accrueInterest==='function'){
        worldBankBalance=Math.min(debtBefore,Math.max(0,finite(worldBankApi.getOutstandingBalance(p.countryCode))||0));
        worldBankInterest=Math.max(0,finite(worldBankApi.accrueInterest(p.countryCode,progressionYears,turnNumber))||0);
      }
    }catch(_){}
    const governmentBanking=global.OmegaGovernmentBanking||(global.Omega&&global.Omega.GovernmentBanking);
    try{
      const state=governmentBanking&&typeof governmentBanking.diagnostics==='function'?governmentBanking.diagnostics():null;
      if(state?.initialized&&typeof governmentBanking.getInstitutionOutstandingBalance==='function')
        institutionBalance=Math.min(Math.max(0,debtBefore-worldBankBalance),
          Math.max(0,finite(governmentBanking.getInstitutionOutstandingBalance(p.countryCode))||0));
    }catch(_){}
    const nonWorldBankDebt=Math.max(0,debtBefore-worldBankBalance-institutionBalance);
    const interest=nonWorldBankDebt*(Math.pow(1+rate/100,progressionYears)-1);
    const debtAfter=debtBefore+interest+worldBankInterest;
    recalculateFiscal(p,fm,e);
    const income=(finite(fm.fiscalModel.annualRevenueUsd)||0)*progressionYears;
    fm.treasuryBalanceUsd=Math.max(0,(finite(fm.treasuryBalanceUsd)||0)+income-interest);
    recordMonthlyFiscalTurn(fm,turnNumber,dt,income,interest,root);
    fm.cumulativeRevenueUsd=(finite(fm.cumulativeRevenueUsd)||0)+income;
    fm.cumulativeInterestUsd=(finite(fm.cumulativeInterestUsd)||0)+interest;
    fm.currentYearTaxRevenueUsd=(finite(fm.currentYearTaxRevenueUsd)||0)+income;
    fm.currentYearInterestUsd=(finite(fm.currentYearInterestUsd)||0)+interest;
    if(!isObject(fm.currentYearSectorReceiptsUsd))fm.currentYearSectorReceiptsUsd={};
    for(const sector of sectorRegistry.economicSectors||[]){
      const receipt=income*(Number(sector.taxReceiptSharePct)||0)/100;
      fm.currentYearSectorReceiptsUsd[sector.id]=(finite(fm.currentYearSectorReceiptsUsd[sector.id])||0)+receipt;
    }
    const fb=financeBucketFor(root,p,true);
    fb.taxRevenue=(finite(fb.taxRevenue)||0)+income;
    fb.revenue=(finite(fb.revenue)||0)+income;
    const inflation=finite(e.inflation)??finite(p.indicators?.inflationRatePct)??0;
    fm.priceIndex=(finite(fm.priceIndex)||100)*Math.pow(Math.max(.0001,1+inflation/100),progressionYears);
    fm.lastProcessedTurn=turnNumber;fm.revision=(finite(fm.revision)||0)+1;
    updateFiscalPeriodAccount(fm,turnNumber);
    updateAutomaticNationalReserve(p,fm,turnNumber);
    e.debt=debtAfter;e.budget_balance=fm.fiscalModel.annualBudgetBalanceUsd;
    e.revenue=finite(fb.revenue)??fm.fiscalModel.annualRevenueUsd;
    e.expenditure=finite(fb.spending)??fm.fiscalModel.annualSpendingUsd;
    syncEconomyRecord(p,fm,root);
    return{processed:1,unavailable:false,duplicate:false,externalTreasuryChanged,revision:fm.revision,
      elapsedTurns,progressionYears,appliedGrowthRatePct:growth};
  }
  function advanceCountry(countryValue,context={}){
    if(!initialized)return{ok:false,reason:'NOT_INITIALIZED',processed:0};
    const p=resolveProfile(countryValue);
    if(!p)return{ok:false,reason:'COUNTRY_NOT_FOUND',processed:0,countryId:countryValue||null};
    const turnNumber=finite(context.turn)??currentTurn()+1;
    const dt=Math.max(0,finite(context.stepDurationMs)??Number(rules.simulationTurnDurationMs||DAY_MS));
    const years=dt/Number(rules.annualizationMs||YEAR_MS);
    if(years<=0)return{ok:true,turn:turnNumber,processed:0,countryCode:p.countryCode};
    const tier=String(context.tier||'').toUpperCase();
    if(tier){
      const schedulerPlayer=resolveProfile(context.playerCountryId)||playerCountryProfile();
      if(schedulerPlayer&&tier==='PLAYER'&&p.countryCode!==schedulerPlayer.countryCode)
        return{ok:true,turn:turnNumber,processed:0,skipped:true,reason:'PLAYER_TIER_COUNTRY_MISMATCH',countryCode:p.countryCode};
      if(schedulerPlayer&&tier!=='PLAYER'&&p.countryCode===schedulerPlayer.countryCode)
        return{ok:true,turn:turnNumber,processed:0,skipped:true,reason:'PLAYER_COUNTRY_OUTSIDE_NPC_TIERS',countryCode:p.countryCode};
    }
    const root=rootState(),newYearIndex=fiscalYearIndexFor(turnNumber,dt);
    const row=advanceFinanceProfile(p,root,turnNumber,dt,years,newYearIndex);
    if(row.processed||row.externalTreasuryChanged){
      safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:p.countryCode,turn:turnNumber,processed:row.processed,
        revision:row.revision??finite(ensureFinanceState(p,root)?.revision)??null});
    }
    if(p.countryCode===getPlayerCode())refreshVisibleMetrics();
    return{ok:true,turn:turnNumber,processed:row.processed,unavailable:row.unavailable,duplicate:row.duplicate,
      elapsedTurns:row.elapsedTurns??null,progressionYears:row.progressionYears??null,
      appliedGrowthRatePct:row.appliedGrowthRatePct??null,
      externalTreasuryChanged:row.externalTreasuryChanged,countryCode:p.countryCode};
  }
  // NPC countries receive a macro-only GDP application from the world finalizer.
  // This deliberately does not initialise or advance NPC Treasury, debt, tax, reserve,
  // banking, or monthly fiscal accounts.
  function applyNpcMacroGdp(countryValue,context={}){
    if(!initialized)return{ok:false,reason:'NOT_INITIALIZED',processed:0};
    const p=resolveProfile(countryValue);
    if(!p)return{ok:false,reason:'COUNTRY_NOT_FOUND',processed:0,countryId:countryValue||null};
    if(p.countryCode===getPlayerCode())
      return{ok:true,processed:0,skipped:true,reason:'PLAYER_COUNTRY_REMAINS_FULL_FINANCE_CONTROLLED',countryCode:p.countryCode};
    const root=rootState();
    const e=root?.economy?.[p.economyKey]||getEconomyRecord(p);
    if(!isObject(e))return{ok:true,processed:0,unavailable:true,reason:'COUNTRY_ECONOMY_RECORD_UNAVAILABLE',countryCode:p.countryCode};
    const macro=isObject(e.npcMacroEconomy)?e.npcMacroEconomy:null;
    const turnNumber=finite(context.turn)??currentTurn()+1;
    if(!macro)return{ok:true,processed:0,unavailable:true,reason:'NPC_MACRO_CHECKPOINT_UNAVAILABLE',countryCode:p.countryCode};
    const lastAppliedTurn=finite(macro.financeGdpAppliedTurn);
    if(lastAppliedTurn!==null&&turnNumber<=lastAppliedTurn)
      return{ok:true,processed:0,duplicate:true,countryCode:p.countryCode,lastAppliedTurn};
    const annualGrowth=finite(macro.annualGrowthRatePct);
    if(annualGrowth===null)
      return{ok:true,processed:0,unavailable:true,reason:'NPC_MACRO_ANNUAL_GROWTH_UNOBSERVED',countryCode:p.countryCode};
    const gdpBefore=finite(e.gdp)??finite(macro.simulationGdpBaselineUsd)??finite(p.indicators?.gdpCurrentUsd);
    if(gdpBefore===null||gdpBefore<=0)
      return{ok:true,processed:0,unavailable:true,reason:'COUNTRY_GDP_UNAVAILABLE',countryCode:p.countryCode};
    const dt=Math.max(0,finite(context.stepDurationMs)??finite(global.Omega?.Simulation?.clock?.stepDurationMs)??Number(rules.simulationTurnDurationMs||DAY_MS));
    const anchorTurn=lastAppliedTurn??Math.max(0,turnNumber-1);
    const elapsedTurns=Math.max(1,turnNumber-anchorTurn);
    const annualizationMs=Math.max(1,finite(rules.annualizationMs)??YEAR_MS);
    const elapsedYears=(dt*elapsedTurns)/annualizationMs;
    if(elapsedYears<=0)return{ok:true,processed:0,countryCode:p.countryCode,elapsedTurns};
    const baseGrowth=clamp(annualGrowth,-99,100);
    // A freshly committed NPC macro checkpoint contains the bounded, evidence-backed
    // industry + net-trade + investment contribution for this exact turn. Apply that
    // contribution to actual NPC GDP once, while any missed earlier turns catch up at
    // the base macro rate. This keeps a one-day export/import settlement from being
    // replayed across a multi-day Finance catch-up interval.
    const progression=isObject(macro.progression)?macro.progression:null;
    const progressionTurn=finite(progression?.interval?.toTurn);
    const observedContribution=progressionTurn===turnNumber
      ?finite(progression.totalGrowthContributionPp):null;
    const effectiveGrowth=clamp(baseGrowth+(observedContribution??0),-99,100);
    const contributionPp=Number((effectiveGrowth-baseGrowth).toFixed(6));
    const currentTurnYears=observedContribution===null?0:Math.min(elapsedYears,dt/annualizationMs);
    const earlierYears=Math.max(0,elapsedYears-currentTurnYears);
    const gdpAfter=Math.max(0,
      gdpBefore*Math.pow(1+baseGrowth/100,earlierYears)*
      Math.pow(1+effectiveGrowth/100,currentTurnYears));
    e.gdp=gdpAfter;
    e.gdp_growth=Number(effectiveGrowth.toFixed(6));
    macro.financeGdpAppliedTurn=turnNumber;
    macro.financeGdpAppliedBaseAnnualRatePct=Number(baseGrowth.toFixed(6));
    macro.financeGdpAppliedContributionPp=contributionPp;
    macro.financeGdpAppliedTradeGrowthContributionPp=finite(progression?.tradeGrowthContributionPp);
    macro.financeGdpAppliedAnnualRatePct=Number(effectiveGrowth.toFixed(6));
    macro.financeGdpAppliedYears=Number(elapsedYears.toFixed(12));
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{
      countryCode:p.countryCode,turn:turnNumber,action:'NPC_MACRO_GDP_ONLY',
      gdpBefore,gdpAfter,annualGrowthRatePct:effectiveGrowth,
      baseAnnualGrowthRatePct:baseGrowth,growthContributionPp:contributionPp,
      tradeGrowthContributionPp:finite(progression?.tradeGrowthContributionPp),elapsedTurns
    });
    return{
      ok:true,processed:1,unavailable:false,duplicate:false,countryCode:p.countryCode,
      turn:turnNumber,gdpBefore,gdpAfter,baseAnnualGrowthRatePct:baseGrowth,
      appliedGrowthContributionPp:contributionPp,
      appliedTradeGrowthContributionPp:finite(progression?.tradeGrowthContributionPp),
      appliedGrowthRatePct:effectiveGrowth,
      elapsedTurns,progressionYears:elapsedYears,authority:'OMEGA_FINANCE_MINISTRY_GDP_ONLY'
    };
  }

  // Explicit whole-roster compatibility API for maintenance and existing offline tests.
  // Normal committed turns use the bounded country scheduler handler below.
  function advanceTurn(turn,stepDurationMs){
    if(!initialized)return {ok:false,reason:'NOT_INITIALIZED',processed:0};
    const turnNumber=finite(turn)??currentTurn()+1;
    const dt=Math.max(0,finite(stepDurationMs)??Number(rules.simulationTurnDurationMs||DAY_MS));
    const years=dt/Number(rules.annualizationMs||YEAR_MS);if(years<=0)return {ok:true,turn:turnNumber,processed:0};
    const root=rootState();let processed=0,unavailable=0;
    const newYearIndex=fiscalYearIndexFor(turnNumber,dt);
    for(const p of profiles){
      const row=advanceFinanceProfile(p,root,turnNumber,dt,years,newYearIndex);
      processed+=row.processed;unavailable+=row.unavailable?1:0;
    }
    safeDispatch('OMEGA_FINANCE_STATE_UPDATED',{countryCode:getPlayerCode(),turn:turnNumber,processed,unavailable,revision:VERSION});
    refreshVisibleMetrics();return {ok:true,turn:turnNumber,processed,unavailable};
  }
  function registerSchedulerHandler(){
    const scheduler=global.Omega&&global.Omega.WorldSimulationScheduler||global.OmegaWorldSimulationScheduler||null;
    if(typeof scheduler?.registerCountryHandler!=='function')return false;
    if(unregisterSchedulerHandler)return true;
    unregisterSchedulerHandler=scheduler.registerCountryHandler('omega-finance-ministry',advanceCountry,
      {tiers:['PLAYER'],priority:15});
    return typeof unregisterSchedulerHandler==='function';
  }
  function departmentOptions(selected){
    const options=(sectorRegistry.budgetSectors&&sectorRegistry.budgetSectors.length)?sectorRegistry.budgetSectors.map(s=>[s.id,s.name]):DEPARTMENTS;
    return options.map(d=>'<option value="'+escapeHTML(d[0])+'"'+(d[0]===selected?' selected':'')+'>'+escapeHTML(d[1])+'</option>').join('');
  }
  function metricCard(label,value,key,sub){return '<article class="ofm-kpi"><div class="ofm-kpi-label">'+escapeHTML(label)+'</div><div class="ofm-kpi-value"'+(key?' data-ofm-live="'+escapeHTML(key)+'"':'')+'>'+escapeHTML(value)+'</div><div class="ofm-kpi-sub">'+escapeHTML(sub||'')+'</div></article>';}
  function renderCountryOptions(){return profiles.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>'<option value="'+escapeHTML(p.countryCode)+'"'+(selectedCountryCode===p.countryCode?' selected':'')+'>'+escapeHTML(p.name)+' ('+escapeHTML(p.iso3)+')'+(p.profileStatus==='UNAVAILABLE'?' · DATA N/A':'')+'</option>').join('');}
  function renderAllocationRows(fm){
    const keys=Object.keys(fm?.allocations||{});if(!keys.length)return '<tr><td colspan="5" class="ofm-empty">No department budgets allocated.</td></tr>';
    return keys.sort().map(key=>{const a=fm.allocations[key],d=DEPARTMENTS.find(x=>x[0]===key);
      return '<tr><td>'+escapeHTML(d?d[1]:key)+'</td><td>'+fmtMoney(a.budgetUsd)+'</td><td>'+fmtMoney(a.spentUsd)+'</td><td>'+fmtMoney(a.remainingUsd)+'</td><td>'+escapeHTML(String(a.updatedTurn??'—'))+'</td></tr>';}).join('');
  }
  function renderLedgerRows(fm){
    const rows=(fm?.ledger||[]).slice(-12).reverse();if(!rows.length)return '<tr><td colspan="5" class="ofm-empty">No transactions recorded.</td></tr>';
    return rows.map(x=>'<tr><td>'+escapeHTML(String(x.turn??'—'))+'</td><td>'+escapeHTML(String(x.action||''))+'</td><td>'+escapeHTML(String(x.department||''))+'</td><td>'+fmtMoney(x.amountUsd)+'</td><td>'+escapeHTML(String(x.category||x.description||''))+'</td></tr>').join('');
  }
  function topCountryRows(rows,count){return rows.filter(r=>finite(r.metrics.gdpCurrentUsd)!==null).sort((a,b)=>b.metrics.gdpCurrentUsd-a.metrics.gdpCurrentUsd).slice(0,count);}
  function renderTopRows(rows){const hits=topCountryRows(rows,12);if(!hits.length)return '<tr><td colspan="4" class="ofm-empty">GDP data unavailable.</td></tr>';
    return hits.map((r,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHTML(r.profile.name)+'</td><td>'+fmtMoney(r.metrics.gdpCurrentUsd)+'</td><td>'+fmtNumber(r.metrics.economicInfluenceIndex,1)+'</td></tr>').join('');}
  function renderFullWorldTable(rows){
    const sorted=rows.slice().sort((a,b)=>{const x=finite(a.metrics.gdpCurrentUsd),y=finite(b.metrics.gdpCurrentUsd);if(x===null&&y!==null)return 1;if(y===null&&x!==null)return -1;return (y||0)-(x||0)||a.profile.name.localeCompare(b.profile.name);});
    return '<div class="ofm-table-scroll"><table class="ofm-table"><thead><tr><th>GDP rank</th><th>Country / area</th><th>GDP (USD)</th><th>Growth</th><th>Inflation</th><th>Unemployment</th><th>Debt / GDP</th><th>Budget balance</th><th>Trade balance</th><th>FX reserves</th><th>Economic influence</th><th>Fiscal risk</th><th>Data status</th></tr></thead><tbody>'+
      sorted.map(r=>'<tr><td>'+escapeHTML(r.metrics.gdpWorldRank??'—')+'</td><td>'+escapeHTML(r.profile.name)+'</td><td>'+fmtMoney(r.metrics.gdpCurrentUsd)+'</td><td>'+fmtPct(r.metrics.gdpGrowthPct)+'</td><td>'+fmtPct(r.metrics.inflationRatePct)+'</td><td>'+fmtPct(r.metrics.unemploymentRatePct)+'</td><td>'+fmtPct(r.metrics.publicDebtToGdpPct)+'</td><td>'+fmtMoney(r.metrics.currentBudgetBalanceUsd??r.metrics.governmentBudgetBalanceUsd)+'</td><td>'+fmtMoney(r.metrics.tradeBalanceUsd)+'</td><td>'+fmtMoney(r.metrics.foreignExchangeReservesUsd)+'</td><td>'+fmtNumber(r.metrics.economicInfluenceIndex,1)+'</td><td>'+fmtNumber(r.metrics.fiscalRiskIndex,1)+'</td><td>'+escapeHTML(r.profile.profileStatus)+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function budgetRows(fm){
    return budgetTotals(fm).rows;
  }
  function renderBudgetBarRows(fm,limit,showAmounts){
    const rows=budgetRows(fm).slice().sort((a,b)=>b.sharePct-a.sharePct).slice(0,limit||8);
    const max=Math.max(1,...rows.map(r=>r.sharePct));
    const showMoney=showAmounts!==false;
    return '<div class="ofm-sector-bars">'+rows.map(r=>'<div class="ofm-sector-bar-row"><div class="ofm-sector-bar-meta"><span class="ofm-sector-glyph">'+escapeHTML(r.icon)+'</span><span class="ofm-sector-bar-name">'+escapeHTML(r.name)+'</span><strong>'+fmtPct(r.sharePct)+'</strong></div><div class="ofm-bar-track"><span style="width:'+clamp(r.sharePct/max*100,0,100)+'%"></span></div><div class="ofm-sector-bar-money">'+(showMoney?fmtMoney(r.budgetUsd):fmtPct(r.sharePct))+'</div></div>').join('')+'</div>';
  }
  function renderBudgetTable(fm,editable){
    const rows=budgetRows(fm);
    return '<div class="ofm-table-scroll"><table class="ofm-table ofm-budget-table"><thead><tr><th>Sector</th><th>Share of plan</th><th>Annual ceiling</th><th>Spent this year</th><th>Remaining</th><th>Budget action</th></tr></thead><tbody>'+
      rows.map(r=>'<tr><td><span class="ofm-sector-cell"><span class="ofm-sector-glyph">'+escapeHTML(r.icon)+'</span><span><strong>'+escapeHTML(r.name)+'</strong><small>'+escapeHTML(r.description||'')+'</small></span></span></td>'+
        '<td>'+ (editable?'<form class="ofm-share-form" data-ofm-action="set-sector-share"><input type="hidden" name="sectorId" value="'+escapeHTML(r.id)+'"><input aria-label="'+escapeHTML(r.name)+' budget share percentage" name="sharePct" type="number" min="0" max="100" step="0.1" value="'+escapeHTML(String(Number(r.sharePct.toFixed(2))) )+'" required><span>%</span><button type="submit">Apply</button></form>':fmtPct(r.sharePct))+'</td>'+
        '<td>'+fmtMoney(r.budgetUsd)+'</td><td>'+fmtMoney(r.spentUsd)+'</td><td>'+fmtMoney(r.remainingUsd)+'</td>'+
        '<td>'+(editable?'<form class="ofm-share-form ofm-amount-form" data-ofm-action="set-allocation"><input type="hidden" name="department" value="'+escapeHTML(r.id)+'"><input aria-label="'+escapeHTML(r.name)+' annual budget amount" name="amountUsd" type="number" min="0" step="1" value="'+escapeHTML(String(Math.round(r.budgetUsd)))+'" required><button type="submit">Set amount</button></form>':'READ ONLY')+'</td></tr>').join('')+
      '</tbody></table></div>';
  }
  function renderBudgetTab(p,m,fm,editable){
    const totals=budgetTotals(fm);
    let out='<section class="ofm-section"><div class="ofm-section-heading"><h3>Annual distribution plan</h3><span>Share total must stay at or below 100%</span></div>'+
      '<div class="ofm-kpi-grid ofm-kpi-grid-three">'+
      metricCard('Annual spending plan',fmtMoney(totals.envelopeUsd),null,'Modeled government expenditure ceiling')+
      metricCard('Allocated sectors',fmtPct(totals.totalSharePct),null,fmtMoney(totals.totalAllocatedUsd)+' distributed')+
      metricCard('Undistributed',fmtPct(totals.unallocatedSharePct),null,fmtMoney(totals.unallocatedBudgetUsd)+' unassigned')+'</div>';
    if(totals.overAllocatedSharePct>0.01)out+='<div class="ofm-warning">Existing allocations exceed the planned envelope by '+fmtPct(totals.overAllocatedSharePct)+'. Reduce one or more sectors before increasing another.</div>';
    out+='<p class="ofm-data-note">Change one sector and apply it. Sector shares are validated mathematically; raising one share may require lowering another first. Spending is recorded only after you submit a funded expense.</p>';
    out+=renderBudgetTable(fm,editable)+'</section>';
    if(editable){
      const transferOptions=selected=>(sectorRegistry.budgetSectors||[]).map(s=>'<option value="'+escapeHTML(s.id)+'"'+(s.id===selected?' selected':'')+'>'+escapeHTML((s.icon?s.icon+' · ':'')+s.name)+'</option>').join('');
      out+='<section class="ofm-section ofm-transfer-section"><div class="ofm-section-heading"><h3>Ministry-to-ministry budget transfer</h3><span>Country-scoped · ledger-backed</span></div>'+
        '<p class="ofm-data-note">Active government: <strong>'+escapeHTML(p.name)+' ('+escapeHTML(p.iso3)+')</strong>. Transfer an existing unspent allocation between ministries of this country. Paired ledger entries record both sides; national treasury cash remains unchanged until an expense is executed.</p>'+
        '<form class="ofm-form ofm-form-wide" data-ofm-action="transfer-budget">'+
        '<input type="hidden" name="idempotencyKey" value="'+escapeHTML('BUDGET-XFER-REQUEST-'+p.countryCode+'-'+currentTurn()+'-'+(Number(fm.revision)||0))+'">'+
        '<label>Source ministry<select name="sourceDepartment">'+transferOptions("defense")+'</select></label>'+
        '<label>Receiving ministry<select name="targetDepartment">'+transferOptions("interior")+'</select></label>'+
        '<label>Amount (USD)<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="e.g. 250000" required></label>'+
        '<label>Purpose / audit note<input name="description" type="text" maxlength="160" placeholder="Emergency fleet maintenance" required></label>'+
        '<button type="submit" class="ofm-transfer-button">Transfer ministry allocation</button></form></section>';
      out+='<section class="ofm-section"><div class="ofm-section-heading"><h3>Execute a funded expense</h3><span>Sector allocation and treasury balance are both checked</span></div>'+
        '<form class="ofm-form ofm-form-wide" data-ofm-action="spend-budget"><label>Sector<select name="department">'+departmentOptions('defense')+'</select></label>'+
        '<label>Expense type<select name="spendType"><option value="salary">Salary / payroll</option><option value="purchase">Procurement</option><option value="maintenance">Repair / maintenance</option><option value="investment">Capital investment</option><option value="general">General operations</option><option value="debt_service">Debt service</option><option value="emergency">Authorized emergency</option></select></label>'+
        '<label>Amount (USD)<input name="amountUsd" type="number" min="1" step="1" placeholder="e.g. 3000000" required></label>'+
        '<label>Purpose / transaction note<input name="description" type="text" maxlength="160" placeholder="Payroll, vehicles, equipment, repairs..." required></label>'+
        '<button type="submit">Execute & post expense</button></form></section>';
    }
    return out;
  }
  function renderRevenueTable(p,m,fm,root){
    const r=revenueState(p,fm,m,root);
    const rows=r.rows.map(x=>'<tr><td><strong>'+escapeHTML(x.name)+'</strong><small>'+escapeHTML(x.basis||'')+'</small></td><td><span class="ofm-data-status '+(x.type==='MODELED'?'is-modeled':(x.available?'is-recorded':'is-unavailable'))+'">'+escapeHTML(x.type==='MODELED'?'MODELLED':(x.available?'RECORDED':'NOT AVAILABLE'))+'</span></td><td>'+fmtMoney(x.amountUsd)+'</td></tr>').join('');
    return {snapshot:r,html:'<div class="ofm-table-scroll"><table class="ofm-table"><thead><tr><th>Revenue stream</th><th>Evidence type</th><th>Amount / projection</th></tr></thead><tbody>'+rows+'</tbody></table></div>'};
  }
  function renderOverviewRevenueSummary(p,m,fm,root){
    const data=revenueState(p,fm,m,root),rows=Array.isArray(data.industries)?data.industries:[];
    const body=rows.map(row=>'<tr><td><strong>'+escapeHTML(row.name)+'</strong></td>'+
      '<td>'+fmtMoney(row.projectedTaxReceiptUsd)+'</td><td>'+fmtMoney(row.collectedTaxReceiptsUsd)+'</td></tr>').join('')||
      '<tr><td colspan="3" class="ofm-empty">No sector revenue evidence is available.</td></tr>';
    return '<section class="ofm-section"><div class="ofm-section-heading"><h3>Public revenue by sector</h3>'+
      '<span>Current fiscal-year receipts and annual game-model projection</span></div>'+
      '<div class="ofm-table-scroll"><table class="ofm-table"><thead><tr><th>Economic sector</th>'+
      '<th>Projected annual public receipts</th><th>Collected this fiscal year</th></tr></thead><tbody>'+body+'</tbody></table></div>'+
      '<p class="ofm-data-note">Receipts are game-model allocations based on the configured sector mix. Missing inputs remain N/A; these figures are not claimed as observed real-world tax records.</p></section>';
  }
  function renderEconomicSectorTable(p,m,fm,root){
    const data=revenueState(p,fm,m,root),rows=data.industries;
    return '<div class="ofm-table-scroll"><table class="ofm-table ofm-budget-table ofm-industry-ledger"><thead><tr><th>Industry / sector</th><th>GDP mix</th><th>Estimated output</th><th>Receipt mix</th><th>Projected public receipts / year</th><th>Collected this FY</th><th>Budget sector</th><th>Annual budget</th><th>Spent</th><th>Remaining</th></tr></thead><tbody>'+
      rows.map(r=>{
        const plan=r.budgetSectorId?fm?.allocations?.[r.budgetSectorId]:null;
        const sector=r.budgetSectorId?budgetSectorById(r.budgetSectorId):null;
        return '<tr><td><span class="ofm-sector-cell"><span class="ofm-sector-glyph">'+escapeHTML(r.icon)+'</span><span><strong>'+escapeHTML(r.name)+'</strong><small>Game-model output; simulated receipt accrual</small></span></span></td>'+
          '<td>'+fmtPct(r.outputSharePct)+'</td><td>'+fmtMoney(r.estimatedOutputUsd)+'</td><td>'+fmtPct(r.taxReceiptSharePct)+'</td><td>'+fmtMoney(r.projectedTaxReceiptUsd)+'</td><td>'+fmtMoney(r.collectedTaxReceiptsUsd)+'</td>'+
          '<td>'+escapeHTML(sector?.name||'No linked budget sector')+'</td><td>'+fmtMoney(plan?plan.budgetUsd:null)+'</td><td>'+fmtMoney(plan?plan.spentUsd:null)+'</td><td>'+fmtMoney(plan?plan.remainingUsd:null)+'</td></tr>';
      }).join('')+
      '</tbody></table></div><p class="ofm-data-note">Output and annual public-receipt forecasts are game-model estimates. “Collected this FY” is modeled tax revenue accrued by simulation time, split by the configured receipt mix. Budget and spending columns are live Finance plan values; none of these are portrayed as observed national industrial accounts.</p>';
  }
  function renderOverviewTab(p,m,fm,rows,editable,root){
    const totals=budgetTotals(fm);
    const planStatus=totals.overAllocatedSharePct>0.01?'OVER-ALLOCATED':
      (totals.unallocatedSharePct>0.01?'UNDER-ALLOCATED':'FULLY ALLOCATED');
    const reservePct=Math.max(0,finite(fm.policy?.minimumReservePctOfAnnualSpending)||0);
    let out='<section class="ofm-kpi-grid ofm-kpi-grid-four">'+
      metricCard('Budget plan status',planStatus,null,totals.overAllocatedSharePct>0.01?'Reduce sector shares before increasing another':(totals.unallocatedSharePct>0.01?'Some annual budget share remains unassigned':'All planned shares fit within 100%'))+
      metricCard('Share distributed',fmtPct(totals.totalSharePct),null,'Percentage of the annual expenditure plan')+
      metricCard('Fiscal risk index',fmtNumber(m.fiscalRiskIndex,1),null,'Higher means higher modeled fiscal risk')+
      metricCard('GDP growth',fmtPct(m.gdpGrowthPct),null,'Country economic reference indicator')+
      '</section>';
    out+='<section class="ofm-section"><div class="ofm-section-heading"><h3>Budget distribution at a glance</h3><span>'+fmtPct(totals.totalSharePct)+' of plan distributed</span></div>'+
      renderBudgetBarRows(fm,8,false)+
      '</section>';
    out+=renderOverviewRevenueSummary(p,m,fm,root);
    out+='<section class="ofm-section"><div class="ofm-section-heading"><h3>Fiscal control checks</h3><span>Budget control and source coverage</span></div>'+
      '<div class="ofm-indicator-grid">'+
      '<div class="ofm-indicator"><span>Annual fiscal model</span><strong>'+(finite(fm.fiscalModel?.annualSpendingUsd)!==null&&finite(fm.fiscalModel?.annualRevenueUsd)!==null?'ACTIVE':'UNAVAILABLE')+'</strong></div>'+
      '<div class="ofm-indicator"><span>Minimum reserve rule</span><strong>'+fmtPct(reservePct)+' of annual spending plan</strong></div>'+
      '<div class="ofm-indicator"><span>Financial action scope</span><strong>'+(editable?'PLAYER COUNTRY CONTROL':'READ ONLY')+'</strong></div>'+
      '<div class="ofm-indicator"><span>Recorded receipt coverage</span><strong>'+(finite(financeBucketFor(root,p,false)?.taxRevenue)!==null?'TAX RECEIPTS RECORDED':'WAITING FOR RECORDED RECEIPTS')+'</strong></div>'+
      '</div><p class="ofm-data-note">Cash balances, debt service and detailed spending transactions remain in their dedicated Finance sections.</p></section>';
    if(!editable)out+='<div class="ofm-readonly">READ-ONLY country profile. Finance actions can only be executed for the country selected as the active player in the game.</div>';
    if(p.profileStatus==='UNAVAILABLE')out+='<div class="ofm-warning">GDP baseline unavailable for this country. Financial controls remain disabled.</div>';
    return out;
  }
  function renderIncomeTab(p,m,fm,editable,root){
    const r=revenueState(p,fm,m,root);
    return '<section class="ofm-section"><div class="ofm-section-heading"><h3>Industry output & tax contribution</h3><span>Computed using the current in-game GDP</span></div>'+
      renderEconomicSectorTable(p,m,fm,root)+'</section>'+
      '<section class="ofm-section"><div class="ofm-section-heading"><h3>Revenue sources</h3><span>Source-aware accounting</span></div>'+
      renderRevenueTable(p,m,fm,root).html+
      '<p class="ofm-data-note">“NOT AVAILABLE” means no matching live game field exists. No default figure is fabricated for customs, state-owned enterprise dividends, fees or foreign transfers. Tax-rate policy is managed by the separate Tax &amp; Revenue Ministry.</p></section>';
  }
  function renderTreasuryTab(p,m,fm,editable,root){
    const fb=financeBucketFor(root,p,false)||{},cash=Math.max(0,finite(fm.treasuryBalanceUsd)||0);
    const debt=Math.max(0,finite(m.publicDebtUsd)||0),rate=finite(fm.policy.interestRateAnnualPct)||0;
    const reserves=finite(fb.reserves),reservePct=Math.max(0,finite(fm.policy.minimumReservePctOfAnnualSpending)||0);
    const minimum= Math.max(0,finite(fm.fiscalModel.annualSpendingUsd)||0)*reservePct/100;
    let out='<section class="ofm-kpi-grid ofm-kpi-grid-four">'+
      metricCard('Treasury cash',fmtMoney(cash),null,'finance.available synchronised with Finance runtime')+
      metricCard('Recorded foreign reserves',fmtMoney(reserves),null,'N/A when no reserve field exists')+
      metricCard('Public debt',fmtMoney(debt),null,'Current game-state principal')+
      metricCard('Estimated annual interest',fmtMoney(debt*rate/100),null,'Debt × modeled policy interest rate')+
      '</section><section class="ofm-section"><div class="ofm-section-heading"><h3>Cash safety policy</h3><span>Optional minimum treasury floor</span></div>'+
      '<div class="ofm-indicator-grid"><div class="ofm-indicator"><span>Minimum reserve policy</span><strong>'+fmtPct(reservePct)+'</strong></div>'+
      '<div class="ofm-indicator"><span>Reserve floor amount</span><strong>'+fmtMoney(minimum)+'</strong></div>'+
      '<div class="ofm-indicator"><span>Debt / GDP</span><strong>'+fmtPct(m.publicDebtToGdpPct)+'</strong></div></div>'+
      (editable?'<form class="ofm-form ofm-form-wide" data-ofm-action="set-reserve-target"><label>Minimum Treasury reserve (% of annual plan)<input type="number" name="value" min="0" max="60" step="0.5" value="'+escapeHTML(String(reservePct))+'" required></label><p>Ordinary expenses that breach this target are rejected; authorized emergency and debt-service payments can bypass the floor.</p><button type="submit">Apply reserve target</button></form>':'')+'</section>';
    if(editable){
      out+='<section class="ofm-section"><div class="ofm-section-heading"><h3>Borrowing and repayment</h3><span>Debt caps and cash checks are enforced in runtime</span></div><div class="ofm-action-grid">'+
        '<form class="ofm-form" data-ofm-action="borrow"><h4>Issue sovereign loan</h4><label>Principal (USD)<input type="number" name="amountUsd" min="1" step="1" placeholder="500000000" required></label><label>Purpose<input type="text" name="description" maxlength="160" placeholder="Infrastructure / emergency finance" required></label><button type="submit">Issue loan</button><p>Limit: '+fmtPct(Number(rules.maximumBorrowTransactionPercentOfGDP??5))+' of GDP per transaction; modeled total debt cap applies.</p></form>'+
        '<form class="ofm-form" data-ofm-action="repay-debt"><h4>Repay debt principal</h4><label>Principal payment (USD)<input type="number" name="amountUsd" min="1" step="1" placeholder="10000000" required></label><label>Purpose<input type="text" name="description" maxlength="160" placeholder="Scheduled principal repayment" required></label><button type="submit">Repay principal</button><p>Payment reduces both debt outstanding and Treasury cash by the same amount.</p></form></div>'+
        '<form class="ofm-form ofm-form-wide" data-ofm-action="set-interest-rate"><label>Modeled policy interest rate (% per year)<input type="number" name="value" min="'+Number(rules.minimumPolicyInterestRatePct??0)+'" max="'+Number(rules.maximumPolicyInterestRatePct??40)+'" step="0.1" value="'+escapeHTML(String(rate))+'" required></label><p>Changes future debt-interest accrual; it is a game policy rate, not a verified real-world central-bank rate.</p><button type="submit">Apply policy rate</button></form></section>';
    }
    return out;
  }
  function renderMonthlyFiscalCloseSection(fm){
    const state=isObject(fm?.monthlyFiscalCloseV1)?fm.monthlyFiscalCloseV1:{};
    const current=state.current||null,history=Array.isArray(state.history)?state.history.slice(-12).reverse():[];
    const rowHtml=(row,isOpen)=>'<tr><td>'+escapeHTML(row.periodLabel||row.periodKey||'—')+'</td>'+
      '<td>'+escapeHTML(row.status|| (isOpen?'OPEN':'—'))+'</td>'+
      '<td>'+escapeHTML(String(row.processedCalendarDays??row.processedTurns??0))+'</td>'+
      '<td>'+escapeHTML(fmtMoney(row.taxRevenueUsd))+'</td><td>'+escapeHTML(fmtMoney(row.interestPaidUsd))+'</td>'+
      '<td>'+escapeHTML(fmtMoney(row.openingBalanceUsd))+'</td><td>'+escapeHTML(fmtMoney(row.closingBalanceUsd))+'</td></tr>';
    const rows=(current?[rowHtml(current,true)]:[]).concat(history.map(row=>rowHtml(row,false))).join('')||
      '<tr><td colspan="7" class="ofm-empty">No monthly period has been processed yet.</td></tr>';
    return '<section class="ofm-section"><div class="ofm-section-heading"><h3>Calendar-month fiscal close</h3>'+
      '<span>Persisted monthly snapshots · no duplicate Treasury posting</span></div>'+
      '<div class="ofm-table-scroll"><table class="ofm-table"><thead><tr><th>Period</th><th>Status</th><th>Days</th>'+
      '<th>Tax revenue</th><th>Interest</th><th>Opening Treasury</th><th>Closing Treasury</th></tr></thead><tbody>'+rows+
      '</tbody></table></div><p class="ofm-data-note">Monthly closes aggregate recorded Finance runtime values. Treasury remains authoritative in the existing Finance ledger; monthly close records are read-only and never post cash a second time. GAP/PARTIAL periods indicate missing or incomplete turn coverage.</p></section>';
  }
  function renderReportsTab(p,m,fm,rows,editable,root){
    const cells=[
      ['GDP (current baseline)',fmtMoney(m.gdpCurrentUsd)],['Annual GDP growth',fmtPct(m.gdpGrowthPct)],
      ['Inflation',fmtPct(m.inflationRatePct)],['Unemployment',fmtPct(m.unemploymentRatePct)],
      ['GDP per capita',fmtMoney(m.gdpPerCapitaUsd)],['Public debt / GDP',fmtPct(m.publicDebtToGdpPct)],
      ['Budget balance / GDP',fmtPct(m.budgetBalanceToGdpPct)],['Trade balance / GDP',fmtPct(m.tradeBalanceToGdpPct)],
      ['Foreign-exchange reserves',fmtMoney(m.foreignExchangeReservesUsd)],['FX reserves / GDP',fmtPct(m.reservesToGdpPct)],
      ['Economic influence index',fmtNumber(m.economicInfluenceIndex,1)],['Fiscal risk index',fmtNumber(m.fiscalRiskIndex,1)],
      ['Fiscal health index',fmtNumber(m.fiscalHealthIndex,1)],['GDP world rank',m.gdpWorldRank===null?'N/A':'#'+m.gdpWorldRank],
      ['Modeled price index',fmtNumber(fm.priceIndex,3)],['Fiscal year',String(Number(rules.baselineYear||2015)+(finite(fm.fiscalYearIndex)||0))]
    ];
    return '<section class="ofm-section"><div class="ofm-section-heading"><h3>Country economic indicators</h3><span>Baseline data and runtime estimates are separated</span></div><div class="ofm-indicator-grid">'+
      cells.map(x=>'<div class="ofm-indicator"><span>'+escapeHTML(x[0])+'</span><strong>'+escapeHTML(x[1])+'</strong></div>').join('')+
      '</div><p class="ofm-data-note">The baseline dataset is a game reference, not a live market feed. Derived and custom indices are labelled accordingly.</p></section>'+renderMonthlyFiscalCloseSection(fm)+
      '<section class="ofm-section"><div class="ofm-section-heading"><h3>Financial transaction ledger</h3><span>Most recent 20 transactions</span></div>'+
      '<div class="ofm-table-scroll"><table class="ofm-table"><thead><tr><th>Turn</th><th>Action</th><th>Sector / owner</th><th>Amount</th><th>Category / note</th></tr></thead><tbody>'+renderLedgerRows(fm)+'</tbody></table></div></section>'+
      '<details class="ofm-section ofm-world-register" id="ofm-world-register"><summary>GLOBAL ECONOMIC REGISTER · '+profiles.length+' COUNTRY / AREA PROFILES</summary>'+
      '<p class="ofm-data-note">Expand only when needed; the full table is built on demand to protect low-end mobile performance. Missing values remain N/A.</p>'+
      '<div id="ofm-world-register-content"><span class="ofm-empty">Expand to load country rows.</span></div></details>';
  }
  function dashboardHTML(p,m,fm,rows,notice,root){
    const player=playerCountryProfile(),isPlayer=!!player&&player.countryCode===p.countryCode,editable=isPlayer&&isPlayable(p);
    const totals=budgetTotals(fm);
    const tabs=[
      {id:'overview',glyph:'◫',label:'Overview',sub:'Fiscal snapshot'},
      {id:'budget',glyph:'⊞',label:'Budget sectors',sub:'Distribute & spend'},
      {id:'income',glyph:'↗',label:'Income & industry',sub:'Output and receipts'},
      {id:'treasury',glyph:'◇',label:'Treasury & debt',sub:'Cash and borrowing'},
      {id:'reports',glyph:'≡',label:'Reports',sub:'Indicators & ledger'},
      {id:'macro',glyph:'MS',label:'Macro Stability',sub:'Growth, inflation & jobs'},
      {id:'analytics',glyph:'∿',label:'Analytics & graphs',sub:'30-day model & raw data'},
      {id:'investment',glyph:'↔',label:'Government investment',sub:'Domestic capital & public projects'}
    ];
    let out='<div class="ofm-dashboard" data-ofm-root><div class="ofm-hero"><div><div class="ofm-eyebrow">OMEGA / SOVEREIGN FISCAL CONTROL</div><h2>Finance Ministry</h2><p>Budget distribution, state income, recorded Treasury flows and controlled public spending.</p></div><div class="ofm-status">'+escapeHTML(isPlayable(p)?'RUNTIME MODEL ACTIVE':'BASELINE UNAVAILABLE')+'</div></div>';
    out+='<div class="ofm-toolbar"><label for="ofm-country-select">Country profile</label><select id="ofm-country-select">'+renderCountryOptions()+'</select><span class="ofm-baseline">Game baseline '+Number(rules.baselineYear||2015)+' · USD reference</span></div>';
    if(notice)out+='<div class="ofm-notice '+(notice.ok?'is-ok':'is-error')+'" role="status">'+escapeHTML(notice.message||'')+'</div>';
    if(!isPlayer)out+='<div class="ofm-readonly">READ-ONLY PROFILE. Finance actions are restricted to the active player country ('+escapeHTML(player?.name||'not selected')+').</div>';
    if(p.profileStatus==='UNAVAILABLE')out+='<div class="ofm-warning">No GDP baseline is available for this country/area. Missing financial data remain N/A and fiscal commands are disabled.</div>';
    if(activeTab==='menu'){
      out+='<nav class="ofm-icon-nav" aria-label="Finance Ministry sections">'+tabs.map(t=>'<button type="button" class="ofm-icon-tab" data-ofm-tab="'+escapeHTML(t.id)+'"><span class="ofm-icon-glyph">'+escapeHTML(t.glyph)+'</span><strong>'+escapeHTML(t.label)+'</strong><small>'+escapeHTML(t.sub)+'</small></button>').join('')+'</nav>';
      out+='<p class="ofm-data-note">Select a Finance section. The section menu closes when a page opens.</p>';
    }else{
      out+='<div class="ofm-page-toolbar"><button type="button" class="ofm-back-to-sections" data-ofm-back-to-sections>← All Finance sections</button><span>'+escapeHTML(tabs.find(t=>t.id===activeTab)?.label||'Finance')+'</span></div>';
    }
    out+='<div class="ofm-tab-content" data-ofm-active-tab="'+escapeHTML(activeTab)+'">';
    if(activeTab==='menu')out+='<section class="ofm-section ofm-menu-empty"><h3>Finance &amp; Treasury</h3><p>Choose Overview, Budget, Income, Treasury, Reports or a Finance analysis section above.</p></section>';
    else if(activeTab==='budget')out+=renderBudgetTab(p,m,fm,editable);
    else if(activeTab==='income')out+=renderIncomeTab(p,m,fm,editable,root);
    else if(activeTab==='treasury')out+=renderTreasuryTab(p,m,fm,editable,root);
    else if(activeTab==='reports')out+=renderReportsTab(p,m,fm,rows,editable,root);
    else if(activeTab==='macro')out+='<section class="ofm-section"><div class="ofm-section-heading"><h3>Macroeconomic Stability</h3><span>Policy stance, stability indicators and automatic stabilizers</span></div><p class="ofm-data-note">This panel combines the available baseline with modeled policies for growth, spending, inflation, debt and employment. It is a game model, not a credit rating or a real-world forecast. Missing baseline observations remain unavailable.</p><div data-omss-container></div></section>';
    else if(activeTab==='analytics')out+='<section class="ofm-section"><div data-ofa-container></div></section>';
    else if(activeTab==='investment')out+=global.OmegaGovernmentInvestmentUIV1&&typeof global.OmegaGovernmentInvestmentUIV1.render==='function'?global.OmegaGovernmentInvestmentUIV1.render(p.iso3||p.countryCode,editable,notice):'<section class="ofm-section"><p class="ofm-warning">Government Investment interface is unavailable.</p></section>';
    else out+=renderOverviewTab(p,m,fm,rows,editable,root);
    out+='</div><footer class="ofm-footer"><span>Country state: '+escapeHTML(p.countryCode)+' / '+escapeHTML(p.iso3)+'</span><span>Turn '+escapeHTML(String(currentTurn()))+'</span><span>Budget plan is not cash already spent.</span></footer></div>';
    return out;
  }
  function renderDashboard(ministryId,notice){
    const p=viewedCountryProfile();if(!p)return false;
    const embeddedHost=uiContainer&&uiContainer.__omegaFinanceEmbeddedHost===true&&uiContainer.isConnected!==false?uiContainer:null;
    if(uiContainer&&uiContainer.__omegaFinanceEmbeddedHost===true&&!embeddedHost)uiContainer=null;
    const modal=global.document?.getElementById?.('ministry-dashboard-view');
    const content=embeddedHost||(global.document?.getElementById?.('ministry-dashboard-content'));
    if(!content)return false;
    const root=rootState(),fm=ensureFinanceState(p,root),snap=worldSnapshot(),m=snap.byCode.get(p.countryCode)||currentMetrics(p,root);
    if(!embeddedHost&&modal){modal.className='omega-modal theme-finance';modal.style.display='flex';}
    if(!embeddedHost){
      const crumb=global.document?.getElementById?.('dash-crumb-title'),status=global.document?.getElementById?.('dash-layer-status');
      if(crumb)crumb.textContent='WORLD / '+p.name+' / FINANCE MINISTRY';
      if(status)status.textContent='FINANCE & TREASURY CONTROL ROOM';
      if(global.OmegaCabinetUI)global.OmegaCabinetUI.currentDashboardMinistryId='treasury_finance';
    }
    content.innerHTML=dashboardHTML(p,m,fm,snap.rows,notice,root);uiContainer=content;
    if(activeTab==='macro'){
      const macro=global.OmegaMacroStabilityEngine||(global.Omega&&global.Omega.MacroStability);
      if(macro&&typeof macro.init==='function')Promise.resolve(macro.init()).catch(error=>console.warn('[OMEGA MACRO INIT]',error));
    }
    const investmentForm=content.querySelector?.('[data-gov-invest-form]');
    if(investmentForm&&global.OmegaGovernmentInvestmentUIV1&&typeof global.OmegaGovernmentInvestmentUIV1.refreshForm==='function')
      global.OmegaGovernmentInvestmentUIV1.refreshForm(investmentForm,getPlayerCode());
    bindDashboardEvents(content);return true;
  }
  function bindDashboardEvents(content){
    if(!content||content.__omegaFinanceBound)return;content.__omegaFinanceBound=true;
    content.addEventListener('click',async function(event){
      const back=event.target?.closest?.('[data-ofm-back-to-sections]');
      if(back){activeTab='menu';renderDashboard('finance');return;}
      const tab=event.target?.closest?.('[data-ofm-tab]');
      if(tab){
        const id=String(tab.getAttribute('data-ofm-tab')||'overview');
        if(['overview','budget','income','treasury','reports','macro','analytics','investment'].includes(id)){
          activeTab=id;renderDashboard('finance');return;
        }
      }
      const investmentAction=event.target?.closest?.('[data-gov-invest-action]');
      if(investmentAction){
        event.preventDefault();
        if(selectedCountryCode!==getPlayerCode()){
          renderDashboard('finance',{ok:false,message:'Government investment actions are restricted to the active player country.'});
          return;
        }
        const ui=global.OmegaGovernmentInvestmentUIV1;
        if(!ui||typeof ui.decide!=='function'){
          renderDashboard('finance',{ok:false,message:'Government Investment interface is unavailable.'});return;
        }
        investmentAction.disabled=true;
        const action=String(investmentAction.getAttribute('data-gov-invest-action')||'');
        const proposalId=String(investmentAction.getAttribute('data-proposal-id')||'');
        try{
          const result=await ui.decide(action,proposalId,selectedCountryCode);
          const ok=['PROJECT_STARTED','DECLINED','REFUNDED','DISTRIBUTED'].includes(result?.status);
          const message=ok?(action==='accept'?'Foreign government proposal approved and funded.':action==='decline'?'Foreign government proposal declined.':'Unused investment funds returned.') :
            'Government investment action: '+String(result?.status||'FAILED')+' — '+String(result?.reason||result?.stage||'review the proposal and Treasury status');
          renderDashboard('finance',{ok,message});
        }catch(error){renderDashboard('finance',{ok:false,message:'Government investment action failed: '+String(error?.message||error)});}
        return;
      }
      const summary=event.target?.closest?.('#ofm-world-register > summary');
      if(summary){setTimeout(function(){const details=content.querySelector?.('#ofm-world-register');const holder=content.querySelector?.('#ofm-world-register-content');if(details&&details.open&&holder&&holder.dataset.loaded!=='true'){holder.innerHTML=renderFullWorldTable(worldSnapshot().rows);holder.dataset.loaded='true';}},0);}
    });
    content.addEventListener('input',function(event){
      const investmentForm=event.target?.closest?.('[data-gov-invest-form]');
      const ui=global.OmegaGovernmentInvestmentUIV1;
      const liveControls='[data-gov-amount-slider],[name="amount"],[data-gov-share-slider],[name="equitySharePct"],[data-gov-interest-slider],[name="interestPct"],[name="durationYears"],[name="gracePeriodYears"]';
      if(investmentForm&&event.target?.matches?.(liveControls)&&ui&&typeof ui.refreshForm==='function')
        ui.refreshForm(investmentForm,getPlayerCode(),event.target);
    });
    content.addEventListener('change',function(event){
      if(event.target&&event.target.id==='ofm-country-select'){
        selectedCountryCode=event.target.value;
        global.OmegaMinistryViewCountry=selectedCountryCode;
        if(global.OmegaCabinetUI)global.OmegaCabinetUI.activeCountry=selectedCountryCode;
        renderDashboard('finance');
        return;
      }
      const investmentForm=event.target?.closest?.('[data-gov-invest-form]');
      if(investmentForm&&global.OmegaGovernmentInvestmentUIV1&&typeof global.OmegaGovernmentInvestmentUIV1.refreshForm==='function')
        global.OmegaGovernmentInvestmentUIV1.refreshForm(investmentForm,getPlayerCode());
    });
    content.addEventListener('submit',async function(event){
      const form=event.target;
      const governmentForm=form?.closest?.('[data-gov-invest-form]');
      if(governmentForm){
        event.preventDefault();
        if(selectedCountryCode!==getPlayerCode()){
          renderDashboard('finance',{ok:false,message:'Government investment actions are restricted to the active player country.'});return;
        }
        const ui=global.OmegaGovernmentInvestmentUIV1;
        if(!ui||typeof ui.submit!=='function'){
          renderDashboard('finance',{ok:false,message:'Government Investment interface is unavailable.'});return;
        }
        const button=governmentForm.querySelector('[data-gov-submit]');
        if(button)button.disabled=true;
        governmentForm.setAttribute('aria-busy','true');
        try{
          const response=await ui.submit(governmentForm,getPlayerCode());
          const status=String(response?.status||'FAILED');
          const ok=['PROJECT_STARTED','PENDING_HOST_APPROVAL','PENDING_HOST_REVIEW'].includes(status);
          const detail=response?.reason||response?.stage||response?.hostDecision?.reason||'';
          const message=ok?'Government investment proposal: '+status.replace(/_/g,' ').toLowerCase()+'.'+(detail?' '+detail:'') :
            'Government investment blocked: '+status.replace(/_/g,' ').toLowerCase()+'. '+detail;
          renderDashboard('finance',{ok,message});
        }catch(error){renderDashboard('finance',{ok:false,message:'Government investment proposal failed: '+String(error?.message||error)});}
        return;
      }
      const action=form?.getAttribute?.('data-ofm-action');if(!action)return;
      event.preventDefault();const payload={type:action,countryId:selectedCountryCode||getPlayerCode()};
      for(const el of Array.from(form.elements||[]))if(el.name)payload[el.name]=el.value;
      if(payload.amountUsd!==undefined)payload.amountUsd=finite(payload.amountUsd);
      if(payload.value!==undefined)payload.value=finite(payload.value);
      if(payload.sharePct!==undefined)payload.sharePct=finite(payload.sharePct);
      renderDashboard('finance',applyAction(payload));
    });
  }
  function refreshVisibleMetrics(){
    if (global.Game && global.Game.Map && global.Game.Map.__omegaMapUiActive === true) return;
    const content=uiContainer||global.document?.getElementById?.('ministry-dashboard-content');if(!content||!content.querySelectorAll)return;
    const p=viewedCountryProfile();if(!p)return;const m=worldSnapshot().byCode.get(p.countryCode);if(!m)return;
    const vals={gdpCurrentUsd:fmtMoney(m.gdpCurrentUsd),gdpGrowthPct:fmtPct(m.gdpGrowthPct),inflationRatePct:fmtPct(m.inflationRatePct),
      publicDebtToGdpPct:fmtPct(m.publicDebtToGdpPct),economicInfluenceIndex:fmtNumber(m.economicInfluenceIndex,1),
      fiscalRiskIndex:fmtNumber(m.fiscalRiskIndex,1),treasuryBalanceUsd:fmtMoney(m.treasuryBalanceUsd),availableTreasuryUsd:fmtMoney(m.availableTreasuryUsd)};
    for(const n of content.querySelectorAll('[data-ofm-live]')){const k=n.getAttribute('data-ofm-live');if(own(vals,k))n.textContent=vals[k];}
  }
  function isFinanceMinistryId(id){return ['finance','treasury_finance','finance_ministry','ministry_of_finance'].includes(String(id||'').toLowerCase().replace(/[\s-]+/g,'_'));}
  function attachUiBridge(){
    if(uiHooksAttached)return;uiHooksAttached=true;
    global.addEventListener?.('OMEGA_READY',function(){if(!initialized)init().catch(error=>console.error('[OMEGA FINANCE INIT]',error));});
    global.addEventListener?.('OMEGA_GOVERNMENT_INVESTMENT_RUNTIME_READY',function(){if(activeTab==='investment')renderDashboard('finance');});
    global.addEventListener?.('MINISTRY_SELECTED',function(event){const d=event?.detail||{};const id=d.ministryId||d.id||d.ministry;if(isFinanceMinistryId(id))renderDashboard(id);});
    global.document?.addEventListener?.('click',function(event){
      const target=event.target?.closest?.('[data-ministry-id],[data-ministry]');if(!target)return;
      const id=target.getAttribute('data-ministry-id')||target.getAttribute('data-ministry');if(!isFinanceMinistryId(id))return;
      setTimeout(function(){renderDashboard(id);},0);
    },true);
    const cabinet=global.OmegaCabinetUI;
    if(cabinet&&typeof cabinet.renderMinistryDashboard==='function'&&!cabinet.renderMinistryDashboard.__omegaFinanceWrapped){
      const original=cabinet.renderMinistryDashboard;
      const wrapped=function(id){if(isFinanceMinistryId(id))return renderDashboard(id);return original.apply(this,arguments);};
      wrapped.__omegaFinanceWrapped=true;cabinet.renderMinistryDashboard=wrapped;
    }
  }
  async function init(){
    if(initialized)return diagnostics();if(initPromise)return initPromise;
    initPromise=(async function(){
      const data=await fetchJSON('economy_global_profiles_v1.json');
      if(!Array.isArray(data?.countries)||!data.countries.length)throw new Error('ECONOMIC_PROFILE_REGISTRY_INVALID');
      profiles=data.countries;
      profileDatasetMetadata=clone(data.metadata||{});
      const loadedRules=await fetchJSON('finance_runtime_rules_v1.json').catch(()=>null);
      if(isObject(loadedRules))rules=Object.assign({},JSON.parse(JSON.stringify(BASE_RULES)),loadedRules);
      const loadedSectors=await fetchJSON('finance_sector_registry_v1.json').catch(()=>null);
      if(isObject(loadedSectors)&&Array.isArray(loadedSectors.budgetSectors)&&Array.isArray(loadedSectors.economicSectors)){
        sectorRegistry=loadedSectors;
        DEPARTMENTS=[...DEPARTMENTS.filter(d=>!sectorRegistry.budgetSectors.some(s=>s.id===d[0])),
          ...sectorRegistry.budgetSectors.map(s=>[s.id,s.name])];
      }
      indexProfiles();
      if(pendingGameSessionCreatedEvent){
        const pending=pendingGameSessionCreatedEvent;pendingGameSessionCreatedEvent=null;
        acceptGameSessionCreated({detail:{session:pending.session}},pending.evidence);
      }
      const player=playerCountryProfile();
      const contextual=resolveProfile(global.OmegaMinistryViewCountry);
      selectedCountryCode=(contextual&&contextual.countryCode)||selectedCountryCode||(player&&player.countryCode)||'US';
      ensureStateInitialized();initialized=true;attachUiBridge();registerSchedulerHandler();
      global.Omega=global.Omega||{};global.Omega.FinanceMinistry=api;global.OMEGA_FINANCE_DIAGNOSTICS=diagnostics;
      safeDispatch('OMEGA_FINANCE_RUNTIME_READY',diagnostics());return diagnostics();
    })();
    try{return await initPromise;}finally{if(!initialized)initPromise=null;}
  }
  function diagnostics(){const root=rootState();return {version:VERSION,initialized,profileCount:profiles.length,
    economicProfiles:profiles.filter(p=>!!p.sourceValues).length,profilesWithGDP:profiles.filter(p=>finite(p.indicators?.gdpCurrentUsd)!==null).length,
    dataUnavailable:profiles.filter(p=>p.profileStatus==='UNAVAILABLE').length,playerCountryCode:getPlayerCode(),simulationTurn:currentTurn(),
    activeCountryCode:selectedCountryCode,schedulerHandlerRegistered:typeof unregisterSchedulerHandler==='function',hasAuthoritativeEconomy:isObject(root.economy),hasFinanceState:isObject(root.finance),
    transactionTypes:['set-tax-rate','set-interest-rate','set-allocation','transfer-budget','spend-budget','borrow'],
    monthlyFiscalClose:{enabled:true,authority:'READ_ONLY_CALENDAR_MONTH_AGGREGATION',history:finite(rules.maximumMonthlyFiscalCloseHistory)||60},
    automaticNationalReserve:clone(rules.automaticNationalReserve||{})};}
  function applySimulationAction(action){
    const type=String(action&&action.type||'').toLowerCase().replace(/_/g,'-');
    const department=String(action&&action.department||'').toLowerCase().replace(/[\s-]+/g,'_');
    const description=String(action&&action.description||'');
    const inTurn=global.__OMEGA_SIMULATION_PIPELINE_ACTIVE__===true&&
      !!(global.Omega&&global.Omega.Simulation&&global.Omega.Simulation.stepInProgress);
    if(!inTurn)return{ok:false,code:'SIMULATION_TURN_AUTHORITY_REQUIRED'};
    if(type!=='spend-budget')return{ok:false,code:'SIMULATION_ACTION_NOT_ALLOWED'};
    const category=String(action&&(action.spendType||action.category)||'').toLowerCase();
    const homeExpense=department==='interior'&&description.startsWith('OMEGA_HOME_BUDGET:');
    const militaryExpense=department==='defense'&&description.startsWith('OMEGA_MILITARY_BUDGET:');
    const emergencyReserveExpense=department==='emergency_reserve'&&category==='emergency'&&
      description.startsWith('OMEGA_EMERGENCY_RESERVE:');
    if(!homeExpense&&!militaryExpense&&!emergencyReserveExpense)
      return{ok:false,code:'SIMULATION_EXPENSE_AUTHORITY_NOT_ALLOWED'};
    return applyAction(Object.assign({},action,{__omegaSimulationPipelineAuthority:true}));
  }
  async function renderToHost(host,countryValue){
    if(!host||typeof host.innerHTML==='undefined')return{ok:false,code:'FINANCE_HOST_REQUIRED'};
    try{if(!initialized)await init();}
    catch(error){return{ok:false,code:'FINANCE_INIT_FAILED',message:String(error&&error.message||error)};}
    if(host.isConnected===false)return{ok:false,code:'FINANCE_HOST_DETACHED'};
    const profile=resolveProfile(countryValue)||viewedCountryProfile();
    if(!profile)return{ok:false,code:'FINANCE_COUNTRY_NOT_FOUND'};
    // Treasury & Finance opens its own section menu. Banking is owned by Central Bank.
    activeTab='menu';
    selectedCountryCode=profile.countryCode;
    global.OmegaMinistryViewCountry=profile.iso3||profile.countryCode;
    host.__omegaFinanceEmbeddedHost=true;
    uiContainer=host;
    const rendered=renderDashboard('finance');
    if(!rendered)return{ok:false,code:'FINANCE_DASHBOARD_RENDER_FAILED'};
    return{ok:true,countryCode:profile.iso3||profile.countryCode,activeTab};
  }
  function getSectorJournal(countryValue){
    const profile=resolveProfile(countryValue)||playerCountryProfile();
    if(!profile)return null;
    const root=rootState(),bucket=financeBucketFor(root,profile,false);
    const model=bucket&&isObject(bucket.omegaFinance)?bucket.omegaFinance:null;
    const ledger=Array.isArray(model?.ledger)?model.ledger:[];
    const transactions=[];
    for(const row of ledger){
      if(!isObject(row?.sectorJournalV1))continue;
      transactions.push({sourceTransactionId:row.transactionId||null,sourceTransactionType:row.action||row.type||null,
        journal:clone(row.sectorJournalV1)});
    }
    const contract=rules.sectorJournalV1||{};
    return {schemaVersion:contract.schemaVersion||1,countryId:profile.iso3||profile.countryCode,countryCode:profile.countryCode,sectorId:'government',
      sourceAuthority:'OMEGA_FINANCE_MINISTRY',currency:contract.currency||'USD',
      status:'PARTIAL',complete:false,coverage:'BOUNDED_FINANCE_LEDGER_WINDOW',
      sourceLedgerWindow:{retainedEntries:ledger.length,maximumEntries:Number(rules.maximumLedgerEntries||500),complete:false},
      journalTransactionCount:transactions.filter(row=>row.journal.status==='POSTED').length,
      transactions,excludedFlowClasses:clone(contract.excludedFlowClasses||[])};
  }
  const api={VERSION,init,diagnostics,renderToHost,resolveCountry:resolveProfile,getProfiles:()=>profiles.slice(),getProfileMetadata:()=>clone(profileDatasetMetadata),getPlayerCountry:playerCountryProfile,
     applySimulationAction,
    getIndicators:function(v){const p=resolveProfile(v)||playerCountryProfile();return p?worldSnapshot().byCode.get(p.countryCode)||null:null;},
    getFinanceState:function(v){const p=resolveProfile(v)||playerCountryProfile();if(!p)return null;const root=rootState(),fm=ensureFinanceState(p,root);if(reconcileExternalTreasury(p,fm,root)){
      updateFiscalPeriodAccount(fm,currentTurn());
      updateAutomaticNationalReserve(p,fm,currentTurn());
      syncEconomyRecord(p,fm,root);
    }return clone(fm);},
    postBilateralLoanTransaction,
    getSectorJournal,
    getMonthlyFiscalClose:function(v){const p=resolveProfile(v)||playerCountryProfile();if(!p)return null;
      const fm=ensureFinanceState(p,rootState());return clone(fm.monthlyFiscalCloseV1||{schemaVersion:1,history:[],current:null,lastClosedPeriodKey:null,revision:0});},
    selectCountry:function(v){
      const p=resolveProfile(v);if(!p)return {ok:false,code:'COUNTRY_NOT_FOUND'};
      selectedCountryCode=p.countryCode;global.OmegaMinistryViewCountry=p.countryCode;
      if(global.OmegaCabinetUI)global.OmegaCabinetUI.activeCountry=p.countryCode;
      renderDashboard('finance');return {ok:true,countryCode:p.countryCode};
    },
    selectTab:function(v,options){const tab=String(v||'menu');if(!['menu','overview','budget','income','treasury','reports','macro','analytics','investment'].includes(tab))return {ok:false,code:'FINANCE_TAB_INVALID'};activeTab=tab;if(!(options&&options.render===false))renderDashboard('finance');return {ok:true,tab};},
    getBudgetSnapshot:function(v){const p=resolveProfile(v)||playerCountryProfile();if(!p)return null;const fm=ensureFinanceState(p,rootState());return {countryCode:p.countryCode,...budgetTotals(fm)};},
    getRevenueSnapshot:function(v){const p=resolveProfile(v)||playerCountryProfile();if(!p)return null;const fm=ensureFinanceState(p,rootState()),m=worldSnapshot().byCode.get(p.countryCode)||currentMetrics(p);return revenueState(p,fm,m,rootState());},
    applyAction,advanceCountry,applyNpcMacroGdp,advanceTurn,renderDashboard,isFinanceMinistryId};
  global.OmegaFinanceMinistry=api;
  attachSimulationEventBus();
  if(global.document){
    global.addEventListener?.('load',function(){init().catch(error=>console.error('[OMEGA FINANCE INIT]',error));},{once:true});
    global.addEventListener?.('OMEGA_READY',function(){init().catch(error=>console.error('[OMEGA FINANCE INIT]',error));},{once:true});
    if(global.document.readyState==='complete'||global.document.readyState==='interactive')Promise.resolve().then(()=>init().catch(()=>{}));
    else global.document.addEventListener?.('DOMContentLoaded',function(){init().catch(()=>{});},{once:true});
  }
})(typeof window!=='undefined'?window:globalThis);