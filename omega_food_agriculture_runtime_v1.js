(function(g){
  'use strict';
  const VERSION='1.0.0',DAY_MS=86400000,YEAR_MS=365*DAY_MS,MAX_PERIODS=180;
  const DEFAULT_RULES={
    schemaVersion:1,unit:'TONNE',
    perCapitaDailyConsumptionTonnes:0.00075,
    openingStockCoverageDays:30,
    defaultLocalProductionCoveragePct:0.94,
    maxLedgerEntries:2400,
    crops:[
      {id:'cereals',label:'Cereals',sharePct:52},
      {id:'roots_tubers',label:'Roots & Tubers',sharePct:18},
      {id:'vegetables',label:'Vegetables',sharePct:15},
      {id:'pulses_oilseeds',label:'Pulses & Oilseeds',sharePct:10},
      {id:'other_food',label:'Other Food',sharePct:5}
    ],
    monthlyProductionFactors:[0.92,0.91,0.96,1.02,1.08,1.09,1.02,0.96,0.94,0.99,1.02,1.09]
  };
  const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
  const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
  const finite=v=>{const n=Number(v);return Number.isFinite(n)?n:null;};
  const nonNegative=v=>Math.max(0,finite(v)||0);
  const norm=v=>String(v??'').trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  const state=()=>g.Game?.state||g.gameState||g.Omega?.Simulation?.world?.state||{};
  const currentTurn=()=>Math.max(0,Math.floor(finite(state()?.simulation?.turn??g.Omega?.Simulation?.clock?.turn)??0));
  let populationData=null,rules=clone(DEFAULT_RULES),preparePromise=null,prepareErrors=[];
  function rootBucket(root,domain,countryId){
    const source=isObject(root?.[domain])?root[domain]:{};
    if(isObject(source[countryId]))return source[countryId];
    for(const key of Object.keys(source)){
      if(canonical(key)===countryId&&isObject(source[key]))return source[key];
    }
    return null;
  }
  function identityResolver(){
    return g.OmegaCanonicalIdentityRegistry||g.OmegaCountrySemanticBridge||g.Omega?.CountryIdentity||null;
  }
  function canonical(value){
    const raw=String(value??'').trim();
    if(/^[A-Za-z]{3}$/.test(raw))return raw.toUpperCase();
    const resolver=identityResolver();
    try{
      const hit=resolver?.resolveCountry?.(raw);
      const row=hit?.raw?.raw||hit?.raw||hit?.country||hit||{};
      const id=row.iso3||row.iso3Code||row.ISO_A3||row.iso_a3||row.countryCode3||hit?.iso3||hit?.iso3Code||hit?.id;
      if(/^[A-Za-z]{3}$/.test(String(id||'')))return String(id).toUpperCase();
    }catch(_){}
    return raw.toUpperCase();
  }
  function countryAliases(countryId){
    const aliases=new Set([norm(countryId)]);
    const resolver=identityResolver();
    try{
      const hit=resolver?.resolveCountry?.(countryId);
      const row=hit?.raw?.raw||hit?.raw||hit?.country||hit||{};
      for(const value of [hit?.name,hit?.countryName,hit?.displayName,row.name,row.countryName,row.officialName,
        row.commonName,row.nameEn,row.iso3,row.iso2,row.code,row.countryCode])if(value)aliases.add(norm(value));
    }catch(_){}
    const directory=g.OmegaCountryRuntimeData||g.OmegaCountryDataGateway;
    try{
      const hit=directory?.resolveCountry?.(countryId)||directory?.getCountry?.(countryId);
      for(const value of [hit?.name,hit?.countryName,hit?.officialName,hit?.iso3,hit?.code])if(value)aliases.add(norm(value));
    }catch(_){}
    return aliases;
  }
  function populationRecord(countryId){
    if(!isObject(populationData))return null;
    const aliases=countryAliases(countryId);
    for(const key of Object.keys(populationData)){
      if(aliases.has(norm(key))||canonical(key)===countryId){
        const row=populationData[key];
        if(isObject(row))return{key,record:row};
      }
    }
    const resolver=identityResolver();
    if(resolver?.resolveCountry){
      for(const key of Object.keys(populationData)){
        try{
          const hit=resolver.resolveCountry(key),row=hit?.raw?.raw||hit?.raw||hit?.country||hit||{};
          const code=String(row.iso3||row.iso3Code||row.ISO_A3||row.iso_a3||hit?.iso3||hit?.id||'').toUpperCase();
          if(code===countryId&&isObject(populationData[key]))return{key,record:populationData[key]};
        }catch(_){}
      }
    }
    return null;
  }
  function numericValue(source,keys){
    for(const key of keys){
      const value=String(key).split('.').reduce((v,k)=>v?.[k],source);
      const n=finite(value);
      if(n!==null&&n>0)return{value:n,path:key};
    }
    return{value:null,path:null};
  }
  async function fetchJson(path){
    const fetcher=g.fetchResilient||g.fetch;
    if(typeof fetcher!=='function')throw new Error('FOOD_DATA_FETCH_UNAVAILABLE:'+path);
    const response=await fetcher.call(g,path,{cache:'force-cache'});
    if(!response||response.ok===false)throw new Error('FOOD_DATA_HTTP_ERROR:'+path);
    return typeof response.json==='function'?response.json():response;
  }
  function prepare(){
    if(preparePromise)return preparePromise;
    preparePromise=(async function(){
      const jobs=[
        fetchJson('./population.json').then(data=>{if(isObject(data))populationData=data;else throw new Error('POPULATION_DATA_INVALID');})
          .catch(error=>prepareErrors.push({asset:'population.json',reason:String(error?.message||error)})),
        fetchJson('./food_agriculture_rules_v1.json').then(data=>{
          if(isObject(data))rules=Object.assign({},clone(DEFAULT_RULES),data);
          else throw new Error('FOOD_RULES_INVALID');
        }).catch(error=>prepareErrors.push({asset:'food_agriculture_rules_v1.json',reason:String(error?.message||error)}))
      ];
      await Promise.all(jobs);
      return diagnostics();
    })();
    return preparePromise;
  }
  function getPopulation(root,countryId,periodTurn,stepMs){
    const runtime=rootBucket(root,'population',countryId);
    const economy=rootBucket(root,'economy',countryId);
    const hit=numericValue(runtime,['totalPopulation','population','populationTotal','currentPopulation','population_2015','demographics.population']) ;
    const economyHit=numericValue(economy,['population','totalPopulation','demographics.population']);
    const dataset=populationRecord(countryId);
    let value=hit.value??economyHit.value??null,source=hit.value!==null?'RUNTIME_POPULATION.'+hit.path:
      economyHit.value!==null?'RUNTIME_ECONOMY.'+economyHit.path:null;
    let growthRate=0;
    if(value===null&&dataset){
      const base=numericValue(dataset.record,['population_current','population','population_2015','total_population']);
      value=base.value;
      source=value!==null?'POPULATION_DATASET:'+dataset.key+'.'+base.path:null;
      growthRate=finite(dataset.record.annual_growth_rate)??finite(dataset.record.population_growth_rate)??0;
    }else if(dataset){
      growthRate=finite(dataset.record.annual_growth_rate)??finite(dataset.record.population_growth_rate)??0;
    }
    if(value===null||value<=0)return{value:null,source:null,growthRatePct:null};
    const dt=Math.max(1,finite(stepMs)??finite(g.Omega?.Simulation?.clock?.stepDurationMs)??DAY_MS);
    const startEpoch=finite(g.Omega?.Simulation?.clock?.startEpochMs)??Date.UTC(2015,0,1);
    const elapsedYears=Math.max(0,(startEpoch+Math.max(0,periodTurn-1)*dt-Date.UTC(2015,0,1))/YEAR_MS);
    if(source&&source.startsWith('POPULATION_DATASET:')&&growthRate!==0){
      value=value*Math.pow(Math.max(0.0001,1+growthRate/100),elapsedYears);
    }
    return{value,source,growthRatePct:growthRate};
  }
  function monthDate(periodTurn,context){
    const clock=context?.simulation?.clock||g.Omega?.Simulation?.clock||{};
    const step=Math.max(1,finite(clock.stepDurationMs)??DAY_MS);
    const start=finite(clock.startEpochMs)??Date.UTC(2015,0,1);
    return new Date(start+Math.max(0,periodTurn-1)*step);
  }
  function ensureCountryModel(root,countryId){
    if(!isObject(root.food))root.food={};
    let country=root.food[countryId];
    if(!isObject(country)){
      country={countryId,version:1};
      root.food[countryId]=country;
    }
    if(!isObject(country.agricultureRuntimeV1)){
      country.agricultureRuntimeV1={
        schemaVersion:1,countryId,unit:'TONNE',inventoryTonnes:{},productionCapacityTonnesPerDay:{},
        inventoryInitialized:false,ledger:[],periodHistory:[],sessions:{},
        cumulative:{producedTonnes:0,consumedTonnes:0,shortageTonnes:0}
      };
    }
    const model=country.agricultureRuntimeV1;
    if(!isObject(model.inventoryTonnes))model.inventoryTonnes={};
    if(!isObject(model.productionCapacityTonnesPerDay))model.productionCapacityTonnesPerDay={};
    if(!Array.isArray(model.ledger))model.ledger=[];
    if(!Array.isArray(model.periodHistory))model.periodHistory=[];
    if(!isObject(model.sessions))model.sessions={};
    if(!isObject(model.cumulative))model.cumulative={producedTonnes:0,consumedTonnes:0,shortageTonnes:0};
    return model;
  }
  function ensureCheckpoint(model,sessionId,session,root,targetTurn){
    const key='(model,row){
    if(model.ledger.some(entry=>entry&&entry.transactionId===row.transactionId))return false;
    model.ledger.push(row);
    const limit=Math.max(128,Math.floor(finite(rules.maxLedgerEntries)||2400));
    if(model.ledger.length>limit)model.ledger.splice(0,model.ledger.length-limit);
    return true;
  }
  function appendPeriod(model,row){
    model.periodHistory.push(row);
    if(model.periodHistory.length>MAX_PERIODS)model.periodHistory.splice(0,model.periodHistory.length-MAX_PERIODS);
  }
  function getProgress(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||session.sessionId||'').trim();
    if(!countryId||!sessionId)return{lastProcessedTurn:0,status:'WAITING_FOR_SESSION_IDENTITY'};
    const target=Math.max(0,Math.floor(finite(context.targetTurn)??currentTurn()));
    const model=ensureCountryModel(root,countryId);
    const checkpoint=ensureCheckpoint(model,sessionId,session,root,target);
    return{lastProcessedTurn:Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0)),
      pendingDays:Math.max(0,target-Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0))),
      status:String(checkpoint.lastStatus||'READY'),
      detail:checkpoint.lastPeriod?clone(checkpoint.lastPeriod):null};
  }
  async function runCountryDay(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||'').trim(),periodTurn=Math.max(0,Math.floor(finite(context.periodTurn)||0));
    if(!countryId||!sessionId||canonical(session.playerCountryId)!==countryId||String(session.sessionId||'')!==sessionId)
      return{status:'FAILED',reason:'FOOD_ACTIVE_PLAYER_SESSION_IDENTITY_MISMATCH',countryId:countryId||null,periodTurn};
    if(periodTurn<1)return{status:'FAILED',reason:'FOOD_PERIOD_TURN_INVALID',periodTurn};
    await prepare();
    const model=ensureCountryModel(root,countryId),checkpoint=ensureCheckpoint(model,sessionId,session,root,periodTurn);
    if(periodTurn<=checkpoint.lastProcessedTurn)
      return{status:'COMPLETED',duplicate:true,periodTurn,lastProcessedTurn:checkpoint.lastProcessedTurn};
    if(periodTurn!==checkpoint.lastProcessedTurn+1)
      return{status:'FAILED',reason:'FOOD_PERIOD_GAP',expectedTurn:checkpoint.lastProcessedTurn+1,actualTurn:periodTurn};
    const clock=context.simulation?.clock||g.Omega?.Simulation?.clock||{};
    const dt=Math.max(1,finite(clock.stepDurationMs)??DAY_MS);
    const population=getPopulation(root,countryId,periodTurn,dt);
    const date=monthDate(periodTurn,context),periodDate=date.toISOString().slice(0,10);
    if(population.value===null){
      const period={turn:periodTurn,date:periodDate,status:'UNOBSERVED',reason:'POPULATION_EVIDENCE_UNAVAILABLE',
        population:null,demandTonnes:null,productionTonnes:null,consumedTonnes:null,shortageTonnes:null,inventoryTonnes:null,
        source:'NO_POPULATION_EVIDENCE'};
      checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus='UNOBSERVED';checkpoint.lastPeriod=period;
      checkpoint.unobservedPeriods=(finite(checkpoint.unobservedPeriods)||0)+1;
      appendPeriod(model,period);
      return{status:'COMPLETED',period,unobserved:true,processedPeriods:1};
    }
    const perCapita=Math.max(0,finite(rules.perCapitaDailyConsumptionTonnes)??DEFAULT_RULES.perCapitaDailyConsumptionTonnes);
    const dailyDemand=population.value*perCapita*(dt/DAY_MS);
    const cropRules=Array.isArray(rules.crops)&&rules.crops.length?rules.crops:DEFAULT_RULES.crops;
    const totalShare=cropRules.reduce((sum,row)=>sum+Math.max(0,finite(row.sharePct)||0),0)||100;
    const monthIndex=date.getUTCMonth();
    const seasonalRows=Array.isArray(rules.monthlyProductionFactors)?rules.monthlyProductionFactors:DEFAULT_RULES.monthlyProductionFactors;
    const seasonalFactor=Math.max(0,finite(seasonalRows[monthIndex])??1);
    const outputCoverage=Math.max(0,finite(rules.defaultLocalProductionCoveragePct)??0)/100;
    const openingCoverageDays=Math.max(0,finite(rules.openingStockCoverageDays)??0);
    if(!model.inventoryInitialized){
      for(const crop of cropRules){
        const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
        const opening=dailyDemand*openingCoverageDays*share;
        model.inventoryTonnes[crop.id]=opening;
        appendLedger(model,{transactionId:'FOOD-OPEN-'+countryId+'-'+crop.id,turn:periodTurn,periodDate,
          eventType:'OPENING_STOCK',cropId:crop.id,quantityTonnes:opening,balanceAfterTonnes:opening,
          provenance:'GAME_RULE_OPENING_COVERAGE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      }
      model.inventoryInitialized=true;
      model.openingStockSource='GAME_RULE_OPENING_COVERAGE';
    }
    const cropRows=[];
    let totalDemand=0,totalProduction=0,totalConsumed=0,totalShortage=0,totalInventory=0;
    for(const crop of cropRules){
      const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
      const cropDemand=dailyDemand*share;
      const configuredCapacity=finite(model.productionCapacityTonnesPerDay[crop.id]);
      const baseCapacity=configuredCapacity!==null&&configuredCapacity>=0?configuredCapacity:cropDemand*outputCoverage;
      const production=Math.max(0,baseCapacity*seasonalFactor*(dt/DAY_MS));
      const opening=Math.max(0,finite(model.inventoryTonnes[crop.id])||0);
      const available=opening+production;
      const consumed=Math.min(cropDemand,available);
      const shortage=Math.max(0,cropDemand-consumed);
      const closing=Math.max(0,available-consumed);
      model.inventoryTonnes[crop.id]=closing;
      appendLedger(model,{transactionId:'FOOD-PROD-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'AGRICULTURE_PRODUCTION',cropId:crop.id,quantityTonnes:production,
        balanceAfterTonnes:opening+production,provenance:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE',
        authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      appendLedger(model,{transactionId:'FOOD-CONS-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'POPULATION_CONSUMPTION',cropId:crop.id,quantityTonnes:consumed,
        balanceAfterTonnes:closing,provenance:'POPULATION_DEMAND_GAME_RULE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      if(shortage>1e-9)appendLedger(model,{transactionId:'FOOD-SHORT-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'FOOD_SHORTAGE',cropId:crop.id,quantityTonnes:shortage,
        balanceAfterTonnes:closing,provenance:'DEMAND_EXCEEDS_AVAILABLE_FOOD',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      cropRows.push({cropId:crop.id,label:crop.label||crop.id,sharePct:share*100,demandTonnes:cropDemand,
        productionTonnes:production,consumedTonnes:consumed,shortageTonnes:shortage,
        inventoryTonnes:closing,stockCoverageDays:cropDemand>0?closing/cropDemand:null,
        productionSource:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE'});
      totalDemand+=cropDemand;totalProduction+=production;totalConsumed+=consumed;totalShortage+=shortage;totalInventory+=closing;
    }
    model.cumulative.producedTonnes=nonNegative(model.cumulative.producedTonnes)+totalProduction;
    model.cumulative.consumedTonnes=nonNegative(model.cumulative.consumedTonnes)+totalConsumed;
    model.cumulative.shortageTonnes=nonNegative(model.cumulative.shortageTonnes)+totalShortage;
    model.lastProcessedTurn=periodTurn;
    const period={turn:periodTurn,date:periodDate,status:totalShortage>1e-8?'SHORTAGE':'BALANCED',
      population:population.value,populationSource:population.source,populationGrowthRatePct:population.growthRatePct,
      demandTonnes:totalDemand,productionTonnes:totalProduction,consumedTonnes:totalConsumed,
      shortageTonnes:totalShortage,inventoryTonnes:totalInventory,seasonalProductionFactor:seasonalFactor,
      cropRows,unit:'TONNE',demandSource:'POPULATION_X_FOOD_RULES',
      productionSource:'COUNTRY_CAPACITY_OR_GAME_RULE_BASELINE'};
    checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus=period.status;checkpoint.lastPeriod=clone(period);
    appendPeriod(model,period);
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_FOOD_AGRICULTURE_UPDATED',{detail:{countryId,period:clone(period)}}));
    }catch(_){}
    return{status:'COMPLETED',processedPeriods:1,period};
  }
  function getDashboard(countryValue){
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    if(!countryId)return null;
    const bucket=root?.food?.[countryId],model=bucket?.agricultureRuntimeV1;
    if(!isObject(model))return{countryId,status:'WAITING_FOR_FIRST_FOOD_PERIOD',unit:'TONNE',crops:[],history:[]};
    const latest=Array.isArray(model.periodHistory)?model.periodHistory[model.periodHistory.length-1]||null:null;
    const cropRows=Array.isArray(latest?.cropRows)?latest.cropRows.map(row=>Object.assign({},row,{
      inventoryTonnes:nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes),
      stockCoverageDays:finite(row.demandTonnes)>0?nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes)/
        (row.demandTonnes/Math.max(1,latest.turn===undefined?1:1)):null
    })):Object.keys(model.inventoryTonnes||{}).map(cropId=>({cropId,inventoryTonnes:nonNegative(model.inventoryTonnes[cropId])}));
    return{countryId,status:latest?.status||'READY',unit:'TONNE',lastProcessedTurn:
      Math.max(0,...Object.values(model.sessions||{}).map(x=>Math.floor(finite(x?.lastProcessedTurn)||0))),
      lastPeriod:clone(latest),crops:cropRows,ledgerCount:(model.ledger||[]).length,
      cumulative:clone(model.cumulative||{}),openingStockSource:model.openingStockSource||null,
      history:clone((model.periodHistory||[]).slice(-30))};
  }
  function escapeHTML(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderDashboard(countryValue){
    const content=g.document?.getElementById?.('ministry-dashboard-content');
    if(!content)return false;
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    const data=getDashboard(countryId);
    const rows=(data?.crops||[]).map(row=>'<tr><td>'+escapeHTML(row.label||row.cropId)+'</td>'+
      '<td>'+Number(row.productionTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.demandTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.inventoryTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.shortageTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td></tr>').join('');
    const period=data?.lastPeriod||{};
    const status=String(data?.status||'WAITING').replace(/_/g,' ');
    const html='<section class="omega-food-runtime" style="padding:20px;color:var(--text-primary,#fff);background:var(--panel-bg,rgba(9,18,32,.94));border-radius:16px">'+
      '<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><div><small>AGRICULTURE & FOOD · DAILY RUNTIME</small><h2 style="margin:6px 0">National Food Supply</h2><p style="opacity:.7;margin:0">Country '+escapeHTML(countryId)+' · Day '+escapeHTML(period.turn??'—')+' · '+escapeHTML(period.date||'No period recorded')+'</p></div>'+
      '<strong>'+escapeHTML(status)+'</strong></div>'+
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0">'+
      [['Daily Production',period.productionTonnes],['Population Demand',period.demandTonnes],['Food Stock',period.inventoryTonnes],['Daily Shortage',period.shortageTonnes]].map(([label,value])=>'<div style="padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:12px"><small>'+label+'</small><div style="font-size:20px;font-weight:700;margin-top:5px">'+(finite(value)===null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+' t')+'</div></div>').join('')+
      '</div><div style="overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Crop Group</th><th>Produced (t)</th><th>Demand (t)</th><th>Stock (t)</th><th>Shortage (t)</th></tr></thead><tbody>'+ (rows||'')+'</tbody></table></div>'+
      '<p style="opacity:.65;font-size:12px;margin-top:14px">Food inventory and daily flow are owned by the Food & Agriculture runtime. Values use the population record and the configured agricultural game rules; this ledger is separate from raw materials and factory warehouses.</p></section>';
    content.innerHTML=html;
    const modal=g.document.getElementById('ministry-dashboard-view');if(modal){modal.className='omega-modal theme-finance';modal.style.display='flex';}
    const crumb=g.document.getElementById('dash-crumb-title'),statusNode=g.document.getElementById('dash-layer-status');
    if(crumb)crumb.textContent='WORLD / '+countryId+' / AGRICULTURE & FOOD';
    if(statusNode)statusNode.textContent='AGRICULTURE & NATIONAL FOOD SECURITY';
    return true;
  }
  function isFoodMinistry(id){return String(id||'').toLowerCase().replace(/[\s-]+/g,'_')==='agriculture_food';}
  function attachUiBridge(){
    if(!g.__omegaFoodAgricultureUiHooks){
      g.__omegaFoodAgricultureUiHooks=true;
      g.addEventListener?.('MINISTRY_SELECTED',event=>{
        const d=event?.detail||{},id=d.ministryId||d.id||d.ministry;
        if(isFoodMinistry(id))renderDashboard(d.countryId||d.countryCode);
      });
      g.addEventListener?.('OMEGA_FOOD_AGRICULTURE_UPDATED',event=>{
        if(g.OmegaCabinetUI?.currentDashboardMinistryId==='agriculture_food')renderDashboard(event?.detail?.countryId);
      });
    }
    const cabinet=g.OmegaCabinetUI;
    if(cabinet&&typeof cabinet.renderMinistryDashboard==='function'&&!cabinet.renderMinistryDashboard.__omegaFoodWrapped){
      const original=cabinet.renderMinistryDashboard;
      const wrapped=function(id){
        if(isFoodMinistry(id)){cabinet.currentDashboardMinistryId='agriculture_food';return renderDashboard();}
        return original.apply(this,arguments);
      };
      wrapped.__omegaFoodWrapped=true;cabinet.renderMinistryDashboard=wrapped;
    }
  }
  function diagnostics(){
    const root=state(),countries=Object.keys(root?.food||{}).filter(id=>isObject(root.food[id]?.agricultureRuntimeV1));
    return{version:VERSION,ready:true,populationDatasetLoaded:!!populationData,prepareErrors:clone(prepareErrors),
      countryCount:countries.length,enabled:true,inventoryAuthority:'state.food[countryId].agricultureRuntimeV1.inventoryTonnes',
      ledgerAuthority:'state.food[countryId].agricultureRuntimeV1.ledger'};
  }
  const API=Object.freeze({VERSION,prepare,diagnostics,getProgress,runCountryDay,getDashboard,renderDashboard});
  g.Omega=g.Omega||{};
  g.Omega.FoodAgricultureRuntime=API;
  g.OmegaFoodAgricultureRuntime=API;
  attachUiBridge();
  g.addEventListener?.('OMEGA_READY',attachUiBridge);
  g.addEventListener?.('OMEGA_CABINET_UI_READY',attachUiBridge);
})(typeof window!=='undefined'?window:globalThis);
+String(sessionId);
    if(!isObject(model.sessions[key])){
      const created=finite(session?.createdTurn);
      const target=Math.max(0,Math.floor(finite(targetTurn)??currentTurn()));
      const createdTurn=created===null?null:Math.max(0,Math.floor(created));
      const baseline=createdTurn!==null&&target<=createdTurn+1?createdTurn:target;
      model.sessions[key]={sessionId:String(sessionId),lastProcessedTurn:baseline,createdTurn,
        lastStatus:baseline>0?'LEGACY_SAVE_BASELINE':'READY',lastPeriod:null,unobservedPeriods:0,
        baselineSource:baseline>0&&baseline!==Math.max(0,createdTurn||0)?'LEGACY_SAVE_MIGRATION':'SESSION_START'};
    }
    return model.sessions[key];
  }
  function appendLedger(model,row){
    if(model.ledger.some(entry=>entry&&entry.transactionId===row.transactionId))return false;
    model.ledger.push(row);
    const limit=Math.max(128,Math.floor(finite(rules.maxLedgerEntries)||2400));
    if(model.ledger.length>limit)model.ledger.splice(0,model.ledger.length-limit);
    return true;
  }
  function appendPeriod(model,row){
    model.periodHistory.push(row);
    if(model.periodHistory.length>MAX_PERIODS)model.periodHistory.splice(0,model.periodHistory.length-MAX_PERIODS);
  }
  function getProgress(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||session.sessionId||'').trim();
    if(!countryId||!sessionId)return{lastProcessedTurn:0,status:'WAITING_FOR_SESSION_IDENTITY'};
    const model=ensureCountryModel(root,countryId);
    const checkpoint=ensureCheckpoint(model,sessionId,session,root);
    const target=Math.max(0,Math.floor(finite(context.targetTurn)??currentTurn()));
    return{lastProcessedTurn:Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0)),
      pendingDays:Math.max(0,target-Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0))),
      status:String(checkpoint.lastStatus||'READY'),
      detail:checkpoint.lastPeriod?clone(checkpoint.lastPeriod):null};
  }
  async function runCountryDay(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||'').trim(),periodTurn=Math.max(0,Math.floor(finite(context.periodTurn)||0));
    if(!countryId||!sessionId||canonical(session.playerCountryId)!==countryId||String(session.sessionId||'')!==sessionId)
      return{status:'FAILED',reason:'FOOD_ACTIVE_PLAYER_SESSION_IDENTITY_MISMATCH',countryId:countryId||null,periodTurn};
    if(periodTurn<1)return{status:'FAILED',reason:'FOOD_PERIOD_TURN_INVALID',periodTurn};
    await prepare();
    const model=ensureCountryModel(root,countryId),checkpoint=ensureCheckpoint(model,sessionId,session,root);
    if(periodTurn<=checkpoint.lastProcessedTurn)
      return{status:'COMPLETED',duplicate:true,periodTurn,lastProcessedTurn:checkpoint.lastProcessedTurn};
    if(periodTurn!==checkpoint.lastProcessedTurn+1)
      return{status:'FAILED',reason:'FOOD_PERIOD_GAP',expectedTurn:checkpoint.lastProcessedTurn+1,actualTurn:periodTurn};
    const clock=context.simulation?.clock||g.Omega?.Simulation?.clock||{};
    const dt=Math.max(1,finite(clock.stepDurationMs)??DAY_MS);
    const population=getPopulation(root,countryId,periodTurn,dt);
    const date=monthDate(periodTurn,context),periodDate=date.toISOString().slice(0,10);
    if(population.value===null){
      const period={turn:periodTurn,date:periodDate,status:'UNOBSERVED',reason:'POPULATION_EVIDENCE_UNAVAILABLE',
        population:null,demandTonnes:null,productionTonnes:null,consumedTonnes:null,shortageTonnes:null,inventoryTonnes:null,
        source:'NO_POPULATION_EVIDENCE'};
      checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus='UNOBSERVED';checkpoint.lastPeriod=period;
      checkpoint.unobservedPeriods=(finite(checkpoint.unobservedPeriods)||0)+1;
      appendPeriod(model,period);
      return{status:'COMPLETED',period,unobserved:true,processedPeriods:1};
    }
    const perCapita=Math.max(0,finite(rules.perCapitaDailyConsumptionTonnes)??DEFAULT_RULES.perCapitaDailyConsumptionTonnes);
    const dailyDemand=population.value*perCapita*(dt/DAY_MS);
    const cropRules=Array.isArray(rules.crops)&&rules.crops.length?rules.crops:DEFAULT_RULES.crops;
    const totalShare=cropRules.reduce((sum,row)=>sum+Math.max(0,finite(row.sharePct)||0),0)||100;
    const monthIndex=date.getUTCMonth();
    const seasonalRows=Array.isArray(rules.monthlyProductionFactors)?rules.monthlyProductionFactors:DEFAULT_RULES.monthlyProductionFactors;
    const seasonalFactor=Math.max(0,finite(seasonalRows[monthIndex])??1);
    const outputCoverage=Math.max(0,finite(rules.defaultLocalProductionCoveragePct)??0)/100;
    const openingCoverageDays=Math.max(0,finite(rules.openingStockCoverageDays)??0);
    if(!model.inventoryInitialized){
      for(const crop of cropRules){
        const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
        const opening=dailyDemand*openingCoverageDays*share;
        model.inventoryTonnes[crop.id]=opening;
        appendLedger(model,{transactionId:'FOOD-OPEN-'+countryId+'-'+crop.id,turn:periodTurn,periodDate,
          eventType:'OPENING_STOCK',cropId:crop.id,quantityTonnes:opening,balanceAfterTonnes:opening,
          provenance:'GAME_RULE_OPENING_COVERAGE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      }
      model.inventoryInitialized=true;
      model.openingStockSource='GAME_RULE_OPENING_COVERAGE';
    }
    const cropRows=[];
    let totalDemand=0,totalProduction=0,totalConsumed=0,totalShortage=0,totalInventory=0;
    for(const crop of cropRules){
      const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
      const cropDemand=dailyDemand*share;
      const configuredCapacity=finite(model.productionCapacityTonnesPerDay[crop.id]);
      const baseCapacity=configuredCapacity!==null&&configuredCapacity>=0?configuredCapacity:cropDemand*outputCoverage;
      const production=Math.max(0,baseCapacity*seasonalFactor*(dt/DAY_MS));
      const opening=Math.max(0,finite(model.inventoryTonnes[crop.id])||0);
      const available=opening+production;
      const consumed=Math.min(cropDemand,available);
      const shortage=Math.max(0,cropDemand-consumed);
      const closing=Math.max(0,available-consumed);
      model.inventoryTonnes[crop.id]=closing;
      appendLedger(model,{transactionId:'FOOD-PROD-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'AGRICULTURE_PRODUCTION',cropId:crop.id,quantityTonnes:production,
        balanceAfterTonnes:opening+production,provenance:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE',
        authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      appendLedger(model,{transactionId:'FOOD-CONS-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'POPULATION_CONSUMPTION',cropId:crop.id,quantityTonnes:consumed,
        balanceAfterTonnes:closing,provenance:'POPULATION_DEMAND_GAME_RULE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      if(shortage>1e-9)appendLedger(model,{transactionId:'FOOD-SHORT-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'FOOD_SHORTAGE',cropId:crop.id,quantityTonnes:shortage,
        balanceAfterTonnes:closing,provenance:'DEMAND_EXCEEDS_AVAILABLE_FOOD',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      cropRows.push({cropId:crop.id,label:crop.label||crop.id,sharePct:share*100,demandTonnes:cropDemand,
        productionTonnes:production,consumedTonnes:consumed,shortageTonnes:shortage,
        inventoryTonnes:closing,stockCoverageDays:cropDemand>0?closing/cropDemand:null,
        productionSource:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE'});
      totalDemand+=cropDemand;totalProduction+=production;totalConsumed+=consumed;totalShortage+=shortage;totalInventory+=closing;
    }
    model.cumulative.producedTonnes=nonNegative(model.cumulative.producedTonnes)+totalProduction;
    model.cumulative.consumedTonnes=nonNegative(model.cumulative.consumedTonnes)+totalConsumed;
    model.cumulative.shortageTonnes=nonNegative(model.cumulative.shortageTonnes)+totalShortage;
    model.lastProcessedTurn=periodTurn;
    const period={turn:periodTurn,date:periodDate,status:totalShortage>1e-8?'SHORTAGE':'BALANCED',
      population:population.value,populationSource:population.source,populationGrowthRatePct:population.growthRatePct,
      demandTonnes:totalDemand,productionTonnes:totalProduction,consumedTonnes:totalConsumed,
      shortageTonnes:totalShortage,inventoryTonnes:totalInventory,seasonalProductionFactor:seasonalFactor,
      cropRows,unit:'TONNE',demandSource:'POPULATION_X_FOOD_RULES',
      productionSource:'COUNTRY_CAPACITY_OR_GAME_RULE_BASELINE'};
    checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus=period.status;checkpoint.lastPeriod=clone(period);
    appendPeriod(model,period);
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_FOOD_AGRICULTURE_UPDATED',{detail:{countryId,period:clone(period)}}));
    }catch(_){}
    return{status:'COMPLETED',processedPeriods:1,period};
  }
  function getDashboard(countryValue){
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    if(!countryId)return null;
    const bucket=root?.food?.[countryId],model=bucket?.agricultureRuntimeV1;
    if(!isObject(model))return{countryId,status:'WAITING_FOR_FIRST_FOOD_PERIOD',unit:'TONNE',crops:[],history:[]};
    const latest=Array.isArray(model.periodHistory)?model.periodHistory[model.periodHistory.length-1]||null:null;
    const cropRows=Array.isArray(latest?.cropRows)?latest.cropRows.map(row=>Object.assign({},row,{
      inventoryTonnes:nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes),
      stockCoverageDays:finite(row.demandTonnes)>0?nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes)/
        (row.demandTonnes/Math.max(1,latest.turn===undefined?1:1)):null
    })):Object.keys(model.inventoryTonnes||{}).map(cropId=>({cropId,inventoryTonnes:nonNegative(model.inventoryTonnes[cropId])}));
    return{countryId,status:latest?.status||'READY',unit:'TONNE',lastProcessedTurn:
      Math.max(0,...Object.values(model.sessions||{}).map(x=>Math.floor(finite(x?.lastProcessedTurn)||0))),
      lastPeriod:clone(latest),crops:cropRows,ledgerCount:(model.ledger||[]).length,
      cumulative:clone(model.cumulative||{}),openingStockSource:model.openingStockSource||null,
      history:clone((model.periodHistory||[]).slice(-30))};
  }
  function escapeHTML(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderDashboard(countryValue){
    const content=g.document?.getElementById?.('ministry-dashboard-content');
    if(!content)return false;
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    const data=getDashboard(countryId);
    const rows=(data?.crops||[]).map(row=>'<tr><td>'+escapeHTML(row.label||row.cropId)+'</td>'+
      '<td>'+Number(row.productionTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.demandTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.inventoryTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.shortageTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td></tr>').join('');
    const period=data?.lastPeriod||{};
    const status=String(data?.status||'WAITING').replace(/_/g,' ');
    const html='<section class="omega-food-runtime" style="padding:20px;color:var(--text-primary,#fff);background:var(--panel-bg,rgba(9,18,32,.94));border-radius:16px">'+
      '<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><div><small>AGRICULTURE & FOOD · DAILY RUNTIME</small><h2 style="margin:6px 0">National Food Supply</h2><p style="opacity:.7;margin:0">Country '+escapeHTML(countryId)+' · Day '+escapeHTML(period.turn??'—')+' · '+escapeHTML(period.date||'No period recorded')+'</p></div>'+
      '<strong>'+escapeHTML(status)+'</strong></div>'+
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0">'+
      [['Daily Production',period.productionTonnes],['Population Demand',period.demandTonnes],['Food Stock',period.inventoryTonnes],['Daily Shortage',period.shortageTonnes]].map(([label,value])=>'<div style="padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:12px"><small>'+label+'</small><div style="font-size:20px;font-weight:700;margin-top:5px">'+(finite(value)===null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+' t')+'</div></div>').join('')+
      '</div><div style="overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Crop Group</th><th>Produced (t)</th><th>Demand (t)</th><th>Stock (t)</th><th>Shortage (t)</th></tr></thead><tbody>'+ (rows||'')+'</tbody></table></div>'+
      '<p style="opacity:.65;font-size:12px;margin-top:14px">Food inventory and daily flow are owned by the Food & Agriculture runtime. Values use the population record and the configured agricultural game rules; this ledger is separate from raw materials and factory warehouses.</p></section>';
    content.innerHTML=html;
    const modal=g.document.getElementById('ministry-dashboard-view');if(modal){modal.className='omega-modal theme-finance';modal.style.display='flex';}
    const crumb=g.document.getElementById('dash-crumb-title'),statusNode=g.document.getElementById('dash-layer-status');
    if(crumb)crumb.textContent='WORLD / '+countryId+' / AGRICULTURE & FOOD';
    if(statusNode)statusNode.textContent='AGRICULTURE & NATIONAL FOOD SECURITY';
    return true;
  }
  function isFoodMinistry(id){return String(id||'').toLowerCase().replace(/[\s-]+/g,'_')==='agriculture_food';}
  function attachUiBridge(){
    if(g.__omegaFoodAgricultureUiHooks)return;
    g.__omegaFoodAgricultureUiHooks=true;
    g.addEventListener?.('MINISTRY_SELECTED',event=>{
      const d=event?.detail||{},id=d.ministryId||d.id||d.ministry;
      if(isFoodMinistry(id))renderDashboard(d.countryId||d.countryCode);
    });
    g.addEventListener?.('OMEGA_FOOD_AGRICULTURE_UPDATED',event=>{
      if(g.OmegaCabinetUI?.currentDashboardMinistryId==='agriculture_food')renderDashboard(event?.detail?.countryId);
    });
    const cabinet=g.OmegaCabinetUI;
    if(cabinet&&typeof cabinet.renderMinistryDashboard==='function'&&!cabinet.renderMinistryDashboard.__omegaFoodWrapped){
      const original=cabinet.renderMinistryDashboard;
      const wrapped=function(id){
        if(isFoodMinistry(id)){cabinet.currentDashboardMinistryId='agriculture_food';return renderDashboard();}
        return original.apply(this,arguments);
      };
      wrapped.__omegaFoodWrapped=true;cabinet.renderMinistryDashboard=wrapped;
    }
  }
  function diagnostics(){
    const root=state(),countries=Object.keys(root?.food||{}).filter(id=>isObject(root.food[id]?.agricultureRuntimeV1));
    return{version:VERSION,ready:true,populationDatasetLoaded:!!populationData,prepareErrors:clone(prepareErrors),
      countryCount:countries.length,enabled:true,inventoryAuthority:'state.food[countryId].agricultureRuntimeV1.inventoryTonnes',
      ledgerAuthority:'state.food[countryId].agricultureRuntimeV1.ledger'};
  }
  const API=Object.freeze({VERSION,prepare,diagnostics,getProgress,runCountryDay,getDashboard,renderDashboard});
  g.Omega=g.Omega||{};
  g.Omega.FoodAgricultureRuntime=API;
  g.OmegaFoodAgricultureRuntime=API;
  attachUiBridge();
})(typeof window!=='undefined'?window:globalThis);
+String(sessionId);
    if(!isObject(model.sessions[key])){
      const created=finite(session?.createdTurn);
      const target=Math.max(0,Math.floor(finite(targetTurn)??currentTurn()));
      const createdTurn=created===null?null:Math.max(0,Math.floor(created));
      const baseline=createdTurn!==null&&target<=createdTurn+1?createdTurn:target;
      model.sessions[key]={
        sessionId:String(sessionId),lastProcessedTurn:baseline,createdTurn,
        lastStatus:baseline>0?'LEGACY_SAVE_BASELINE':'READY',lastPeriod:null,unobservedPeriods:0,
        baselineSource:baseline>0&&baseline!==Math.max(0,createdTurn||0)?'LEGACY_SAVE_MIGRATION':'SESSION_START'
      };
    }
    return model.sessions[key];
  }
  function appendLedger(model,row){
    if(model.ledger.some(entry=>entry&&entry.transactionId===row.transactionId))return false;
    model.ledger.push(row);
    const limit=Math.max(128,Math.floor(finite(rules.maxLedgerEntries)||2400));
    if(model.ledger.length>limit)model.ledger.splice(0,model.ledger.length-limit);
    return true;
  }
  function appendPeriod(model,row){
    model.periodHistory.push(row);
    if(model.periodHistory.length>MAX_PERIODS)model.periodHistory.splice(0,model.periodHistory.length-MAX_PERIODS);
  }
  function getProgress(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||session.sessionId||'').trim();
    if(!countryId||!sessionId)return{lastProcessedTurn:0,status:'WAITING_FOR_SESSION_IDENTITY'};
    const target=Math.max(0,Math.floor(finite(context.targetTurn)??currentTurn()));
    const model=ensureCountryModel(root,countryId);
    const checkpoint=ensureCheckpoint(model,sessionId,session,root,target);
    return{lastProcessedTurn:Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0)),
      pendingDays:Math.max(0,target-Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0))),
      status:String(checkpoint.lastStatus||'READY'),
      detail:checkpoint.lastPeriod?clone(checkpoint.lastPeriod):null};
  }
  async function runCountryDay(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||'').trim(),periodTurn=Math.max(0,Math.floor(finite(context.periodTurn)||0));
    if(!countryId||!sessionId||canonical(session.playerCountryId)!==countryId||String(session.sessionId||'')!==sessionId)
      return{status:'FAILED',reason:'FOOD_ACTIVE_PLAYER_SESSION_IDENTITY_MISMATCH',countryId:countryId||null,periodTurn};
    if(periodTurn<1)return{status:'FAILED',reason:'FOOD_PERIOD_TURN_INVALID',periodTurn};
    await prepare();
    const model=ensureCountryModel(root,countryId),checkpoint=ensureCheckpoint(model,sessionId,session,root,periodTurn);
    if(periodTurn<=checkpoint.lastProcessedTurn)
      return{status:'COMPLETED',duplicate:true,periodTurn,lastProcessedTurn:checkpoint.lastProcessedTurn};
    if(periodTurn!==checkpoint.lastProcessedTurn+1)
      return{status:'FAILED',reason:'FOOD_PERIOD_GAP',expectedTurn:checkpoint.lastProcessedTurn+1,actualTurn:periodTurn};
    const clock=context.simulation?.clock||g.Omega?.Simulation?.clock||{};
    const dt=Math.max(1,finite(clock.stepDurationMs)??DAY_MS);
    const population=getPopulation(root,countryId,periodTurn,dt);
    const date=monthDate(periodTurn,context),periodDate=date.toISOString().slice(0,10);
    if(population.value===null){
      const period={turn:periodTurn,date:periodDate,status:'UNOBSERVED',reason:'POPULATION_EVIDENCE_UNAVAILABLE',
        population:null,demandTonnes:null,productionTonnes:null,consumedTonnes:null,shortageTonnes:null,inventoryTonnes:null,
        source:'NO_POPULATION_EVIDENCE'};
      checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus='UNOBSERVED';checkpoint.lastPeriod=period;
      checkpoint.unobservedPeriods=(finite(checkpoint.unobservedPeriods)||0)+1;
      appendPeriod(model,period);
      return{status:'COMPLETED',period,unobserved:true,processedPeriods:1};
    }
    const perCapita=Math.max(0,finite(rules.perCapitaDailyConsumptionTonnes)??DEFAULT_RULES.perCapitaDailyConsumptionTonnes);
    const dailyDemand=population.value*perCapita*(dt/DAY_MS);
    const cropRules=Array.isArray(rules.crops)&&rules.crops.length?rules.crops:DEFAULT_RULES.crops;
    const totalShare=cropRules.reduce((sum,row)=>sum+Math.max(0,finite(row.sharePct)||0),0)||100;
    const monthIndex=date.getUTCMonth();
    const seasonalRows=Array.isArray(rules.monthlyProductionFactors)?rules.monthlyProductionFactors:DEFAULT_RULES.monthlyProductionFactors;
    const seasonalFactor=Math.max(0,finite(seasonalRows[monthIndex])??1);
    const outputCoverage=Math.max(0,finite(rules.defaultLocalProductionCoveragePct)??0)/100;
    const openingCoverageDays=Math.max(0,finite(rules.openingStockCoverageDays)??0);
    if(!model.inventoryInitialized){
      for(const crop of cropRules){
        const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
        const opening=dailyDemand*openingCoverageDays*share;
        model.inventoryTonnes[crop.id]=opening;
        appendLedger(model,{transactionId:'FOOD-OPEN-'+countryId+'-'+crop.id,turn:periodTurn,periodDate,
          eventType:'OPENING_STOCK',cropId:crop.id,quantityTonnes:opening,balanceAfterTonnes:opening,
          provenance:'GAME_RULE_OPENING_COVERAGE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      }
      model.inventoryInitialized=true;
      model.openingStockSource='GAME_RULE_OPENING_COVERAGE';
    }
    const cropRows=[];
    let totalDemand=0,totalProduction=0,totalConsumed=0,totalShortage=0,totalInventory=0;
    for(const crop of cropRules){
      const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
      const cropDemand=dailyDemand*share;
      const configuredCapacity=finite(model.productionCapacityTonnesPerDay[crop.id]);
      const baseCapacity=configuredCapacity!==null&&configuredCapacity>=0?configuredCapacity:cropDemand*outputCoverage;
      const production=Math.max(0,baseCapacity*seasonalFactor*(dt/DAY_MS));
      const opening=Math.max(0,finite(model.inventoryTonnes[crop.id])||0);
      const available=opening+production;
      const consumed=Math.min(cropDemand,available);
      const shortage=Math.max(0,cropDemand-consumed);
      const closing=Math.max(0,available-consumed);
      model.inventoryTonnes[crop.id]=closing;
      appendLedger(model,{transactionId:'FOOD-PROD-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'AGRICULTURE_PRODUCTION',cropId:crop.id,quantityTonnes:production,
        balanceAfterTonnes:opening+production,provenance:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE',
        authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      appendLedger(model,{transactionId:'FOOD-CONS-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'POPULATION_CONSUMPTION',cropId:crop.id,quantityTonnes:consumed,
        balanceAfterTonnes:closing,provenance:'POPULATION_DEMAND_GAME_RULE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      if(shortage>1e-9)appendLedger(model,{transactionId:'FOOD-SHORT-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'FOOD_SHORTAGE',cropId:crop.id,quantityTonnes:shortage,
        balanceAfterTonnes:closing,provenance:'DEMAND_EXCEEDS_AVAILABLE_FOOD',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      cropRows.push({cropId:crop.id,label:crop.label||crop.id,sharePct:share*100,demandTonnes:cropDemand,
        productionTonnes:production,consumedTonnes:consumed,shortageTonnes:shortage,
        inventoryTonnes:closing,stockCoverageDays:cropDemand>0?closing/cropDemand:null,
        productionSource:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE'});
      totalDemand+=cropDemand;totalProduction+=production;totalConsumed+=consumed;totalShortage+=shortage;totalInventory+=closing;
    }
    model.cumulative.producedTonnes=nonNegative(model.cumulative.producedTonnes)+totalProduction;
    model.cumulative.consumedTonnes=nonNegative(model.cumulative.consumedTonnes)+totalConsumed;
    model.cumulative.shortageTonnes=nonNegative(model.cumulative.shortageTonnes)+totalShortage;
    model.lastProcessedTurn=periodTurn;
    const period={turn:periodTurn,date:periodDate,status:totalShortage>1e-8?'SHORTAGE':'BALANCED',
      population:population.value,populationSource:population.source,populationGrowthRatePct:population.growthRatePct,
      demandTonnes:totalDemand,productionTonnes:totalProduction,consumedTonnes:totalConsumed,
      shortageTonnes:totalShortage,inventoryTonnes:totalInventory,seasonalProductionFactor:seasonalFactor,
      cropRows,unit:'TONNE',demandSource:'POPULATION_X_FOOD_RULES',
      productionSource:'COUNTRY_CAPACITY_OR_GAME_RULE_BASELINE'};
    checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus=period.status;checkpoint.lastPeriod=clone(period);
    appendPeriod(model,period);
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_FOOD_AGRICULTURE_UPDATED',{detail:{countryId,period:clone(period)}}));
    }catch(_){}
    return{status:'COMPLETED',processedPeriods:1,period};
  }
  function getDashboard(countryValue){
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    if(!countryId)return null;
    const bucket=root?.food?.[countryId],model=bucket?.agricultureRuntimeV1;
    if(!isObject(model))return{countryId,status:'WAITING_FOR_FIRST_FOOD_PERIOD',unit:'TONNE',crops:[],history:[]};
    const latest=Array.isArray(model.periodHistory)?model.periodHistory[model.periodHistory.length-1]||null:null;
    const cropRows=Array.isArray(latest?.cropRows)?latest.cropRows.map(row=>Object.assign({},row,{
      inventoryTonnes:nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes),
      stockCoverageDays:finite(row.demandTonnes)>0?nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes)/
        (row.demandTonnes/Math.max(1,latest.turn===undefined?1:1)):null
    })):Object.keys(model.inventoryTonnes||{}).map(cropId=>({cropId,inventoryTonnes:nonNegative(model.inventoryTonnes[cropId])}));
    return{countryId,status:latest?.status||'READY',unit:'TONNE',lastProcessedTurn:
      Math.max(0,...Object.values(model.sessions||{}).map(x=>Math.floor(finite(x?.lastProcessedTurn)||0))),
      lastPeriod:clone(latest),crops:cropRows,ledgerCount:(model.ledger||[]).length,
      cumulative:clone(model.cumulative||{}),openingStockSource:model.openingStockSource||null,
      history:clone((model.periodHistory||[]).slice(-30))};
  }
  function escapeHTML(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderDashboard(countryValue){
    const content=g.document?.getElementById?.('ministry-dashboard-content');
    if(!content)return false;
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    const data=getDashboard(countryId);
    const rows=(data?.crops||[]).map(row=>'<tr><td>'+escapeHTML(row.label||row.cropId)+'</td>'+
      '<td>'+Number(row.productionTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.demandTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.inventoryTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.shortageTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td></tr>').join('');
    const period=data?.lastPeriod||{};
    const status=String(data?.status||'WAITING').replace(/_/g,' ');
    const html='<section class="omega-food-runtime" style="padding:20px;color:var(--text-primary,#fff);background:var(--panel-bg,rgba(9,18,32,.94));border-radius:16px">'+
      '<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><div><small>AGRICULTURE & FOOD · DAILY RUNTIME</small><h2 style="margin:6px 0">National Food Supply</h2><p style="opacity:.7;margin:0">Country '+escapeHTML(countryId)+' · Day '+escapeHTML(period.turn??'—')+' · '+escapeHTML(period.date||'No period recorded')+'</p></div>'+
      '<strong>'+escapeHTML(status)+'</strong></div>'+
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0">'+
      [['Daily Production',period.productionTonnes],['Population Demand',period.demandTonnes],['Food Stock',period.inventoryTonnes],['Daily Shortage',period.shortageTonnes]].map(([label,value])=>'<div style="padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:12px"><small>'+label+'</small><div style="font-size:20px;font-weight:700;margin-top:5px">'+(finite(value)===null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+' t')+'</div></div>').join('')+
      '</div><div style="overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Crop Group</th><th>Produced (t)</th><th>Demand (t)</th><th>Stock (t)</th><th>Shortage (t)</th></tr></thead><tbody>'+ (rows||'')+'</tbody></table></div>'+
      '<p style="opacity:.65;font-size:12px;margin-top:14px">Food inventory and daily flow are owned by the Food & Agriculture runtime. Values use the population record and the configured agricultural game rules; this ledger is separate from raw materials and factory warehouses.</p></section>';
    content.innerHTML=html;
    const modal=g.document.getElementById('ministry-dashboard-view');if(modal){modal.className='omega-modal theme-finance';modal.style.display='flex';}
    const crumb=g.document.getElementById('dash-crumb-title'),statusNode=g.document.getElementById('dash-layer-status');
    if(crumb)crumb.textContent='WORLD / '+countryId+' / AGRICULTURE & FOOD';
    if(statusNode)statusNode.textContent='AGRICULTURE & NATIONAL FOOD SECURITY';
    return true;
  }
  function isFoodMinistry(id){return String(id||'').toLowerCase().replace(/[\s-]+/g,'_')==='agriculture_food';}
  function attachUiBridge(){
    if(!g.__omegaFoodAgricultureUiHooks){
      g.__omegaFoodAgricultureUiHooks=true;
      g.addEventListener?.('MINISTRY_SELECTED',event=>{
        const d=event?.detail||{},id=d.ministryId||d.id||d.ministry;
        if(isFoodMinistry(id))renderDashboard(d.countryId||d.countryCode);
      });
      g.addEventListener?.('OMEGA_FOOD_AGRICULTURE_UPDATED',event=>{
        if(g.OmegaCabinetUI?.currentDashboardMinistryId==='agriculture_food')renderDashboard(event?.detail?.countryId);
      });
    }
    const cabinet=g.OmegaCabinetUI;
    if(cabinet&&typeof cabinet.renderMinistryDashboard==='function'&&!cabinet.renderMinistryDashboard.__omegaFoodWrapped){
      const original=cabinet.renderMinistryDashboard;
      const wrapped=function(id){
        if(isFoodMinistry(id)){cabinet.currentDashboardMinistryId='agriculture_food';return renderDashboard();}
        return original.apply(this,arguments);
      };
      wrapped.__omegaFoodWrapped=true;cabinet.renderMinistryDashboard=wrapped;
    }
  }
  function diagnostics(){
    const root=state(),countries=Object.keys(root?.food||{}).filter(id=>isObject(root.food[id]?.agricultureRuntimeV1));
    return{version:VERSION,ready:true,populationDatasetLoaded:!!populationData,prepareErrors:clone(prepareErrors),
      countryCount:countries.length,enabled:true,inventoryAuthority:'state.food[countryId].agricultureRuntimeV1.inventoryTonnes',
      ledgerAuthority:'state.food[countryId].agricultureRuntimeV1.ledger'};
  }
  const API=Object.freeze({VERSION,prepare,diagnostics,getProgress,runCountryDay,getDashboard,renderDashboard});
  g.Omega=g.Omega||{};
  g.Omega.FoodAgricultureRuntime=API;
  g.OmegaFoodAgricultureRuntime=API;
  attachUiBridge();
  g.addEventListener?.('OMEGA_READY',attachUiBridge);
  g.addEventListener?.('OMEGA_CABINET_UI_READY',attachUiBridge);
})(typeof window!=='undefined'?window:globalThis);
+String(sessionId);
    if(!isObject(model.sessions[key])){
      const created=finite(session?.createdTurn);
      const target=Math.max(0,Math.floor(finite(targetTurn)??currentTurn()));
      const createdTurn=created===null?null:Math.max(0,Math.floor(created));
      const baseline=createdTurn!==null&&target<=createdTurn+1?createdTurn:target;
      model.sessions[key]={sessionId:String(sessionId),lastProcessedTurn:baseline,createdTurn,
        lastStatus:baseline>0?'LEGACY_SAVE_BASELINE':'READY',lastPeriod:null,unobservedPeriods:0,
        baselineSource:baseline>0&&baseline!==Math.max(0,createdTurn||0)?'LEGACY_SAVE_MIGRATION':'SESSION_START'};
    }
    return model.sessions[key];
  }
  function appendLedger(model,row){
    if(model.ledger.some(entry=>entry&&entry.transactionId===row.transactionId))return false;
    model.ledger.push(row);
    const limit=Math.max(128,Math.floor(finite(rules.maxLedgerEntries)||2400));
    if(model.ledger.length>limit)model.ledger.splice(0,model.ledger.length-limit);
    return true;
  }
  function appendPeriod(model,row){
    model.periodHistory.push(row);
    if(model.periodHistory.length>MAX_PERIODS)model.periodHistory.splice(0,model.periodHistory.length-MAX_PERIODS);
  }
  function getProgress(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||session.sessionId||'').trim();
    if(!countryId||!sessionId)return{lastProcessedTurn:0,status:'WAITING_FOR_SESSION_IDENTITY'};
    const model=ensureCountryModel(root,countryId);
    const checkpoint=ensureCheckpoint(model,sessionId,session,root);
    const target=Math.max(0,Math.floor(finite(context.targetTurn)??currentTurn()));
    return{lastProcessedTurn:Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0)),
      pendingDays:Math.max(0,target-Math.max(0,Math.floor(finite(checkpoint.lastProcessedTurn)||0))),
      status:String(checkpoint.lastStatus||'READY'),
      detail:checkpoint.lastPeriod?clone(checkpoint.lastPeriod):null};
  }
  async function runCountryDay(context={}){
    const root=state(),countryId=canonical(context.countryId),session=root?.simulation?.session||{};
    const sessionId=String(context.sessionId||'').trim(),periodTurn=Math.max(0,Math.floor(finite(context.periodTurn)||0));
    if(!countryId||!sessionId||canonical(session.playerCountryId)!==countryId||String(session.sessionId||'')!==sessionId)
      return{status:'FAILED',reason:'FOOD_ACTIVE_PLAYER_SESSION_IDENTITY_MISMATCH',countryId:countryId||null,periodTurn};
    if(periodTurn<1)return{status:'FAILED',reason:'FOOD_PERIOD_TURN_INVALID',periodTurn};
    await prepare();
    const model=ensureCountryModel(root,countryId),checkpoint=ensureCheckpoint(model,sessionId,session,root);
    if(periodTurn<=checkpoint.lastProcessedTurn)
      return{status:'COMPLETED',duplicate:true,periodTurn,lastProcessedTurn:checkpoint.lastProcessedTurn};
    if(periodTurn!==checkpoint.lastProcessedTurn+1)
      return{status:'FAILED',reason:'FOOD_PERIOD_GAP',expectedTurn:checkpoint.lastProcessedTurn+1,actualTurn:periodTurn};
    const clock=context.simulation?.clock||g.Omega?.Simulation?.clock||{};
    const dt=Math.max(1,finite(clock.stepDurationMs)??DAY_MS);
    const population=getPopulation(root,countryId,periodTurn,dt);
    const date=monthDate(periodTurn,context),periodDate=date.toISOString().slice(0,10);
    if(population.value===null){
      const period={turn:periodTurn,date:periodDate,status:'UNOBSERVED',reason:'POPULATION_EVIDENCE_UNAVAILABLE',
        population:null,demandTonnes:null,productionTonnes:null,consumedTonnes:null,shortageTonnes:null,inventoryTonnes:null,
        source:'NO_POPULATION_EVIDENCE'};
      checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus='UNOBSERVED';checkpoint.lastPeriod=period;
      checkpoint.unobservedPeriods=(finite(checkpoint.unobservedPeriods)||0)+1;
      appendPeriod(model,period);
      return{status:'COMPLETED',period,unobserved:true,processedPeriods:1};
    }
    const perCapita=Math.max(0,finite(rules.perCapitaDailyConsumptionTonnes)??DEFAULT_RULES.perCapitaDailyConsumptionTonnes);
    const dailyDemand=population.value*perCapita*(dt/DAY_MS);
    const cropRules=Array.isArray(rules.crops)&&rules.crops.length?rules.crops:DEFAULT_RULES.crops;
    const totalShare=cropRules.reduce((sum,row)=>sum+Math.max(0,finite(row.sharePct)||0),0)||100;
    const monthIndex=date.getUTCMonth();
    const seasonalRows=Array.isArray(rules.monthlyProductionFactors)?rules.monthlyProductionFactors:DEFAULT_RULES.monthlyProductionFactors;
    const seasonalFactor=Math.max(0,finite(seasonalRows[monthIndex])??1);
    const outputCoverage=Math.max(0,finite(rules.defaultLocalProductionCoveragePct)??0)/100;
    const openingCoverageDays=Math.max(0,finite(rules.openingStockCoverageDays)??0);
    if(!model.inventoryInitialized){
      for(const crop of cropRules){
        const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
        const opening=dailyDemand*openingCoverageDays*share;
        model.inventoryTonnes[crop.id]=opening;
        appendLedger(model,{transactionId:'FOOD-OPEN-'+countryId+'-'+crop.id,turn:periodTurn,periodDate,
          eventType:'OPENING_STOCK',cropId:crop.id,quantityTonnes:opening,balanceAfterTonnes:opening,
          provenance:'GAME_RULE_OPENING_COVERAGE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      }
      model.inventoryInitialized=true;
      model.openingStockSource='GAME_RULE_OPENING_COVERAGE';
    }
    const cropRows=[];
    let totalDemand=0,totalProduction=0,totalConsumed=0,totalShortage=0,totalInventory=0;
    for(const crop of cropRules){
      const share=Math.max(0,finite(crop.sharePct)||0)/totalShare;
      const cropDemand=dailyDemand*share;
      const configuredCapacity=finite(model.productionCapacityTonnesPerDay[crop.id]);
      const baseCapacity=configuredCapacity!==null&&configuredCapacity>=0?configuredCapacity:cropDemand*outputCoverage;
      const production=Math.max(0,baseCapacity*seasonalFactor*(dt/DAY_MS));
      const opening=Math.max(0,finite(model.inventoryTonnes[crop.id])||0);
      const available=opening+production;
      const consumed=Math.min(cropDemand,available);
      const shortage=Math.max(0,cropDemand-consumed);
      const closing=Math.max(0,available-consumed);
      model.inventoryTonnes[crop.id]=closing;
      appendLedger(model,{transactionId:'FOOD-PROD-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'AGRICULTURE_PRODUCTION',cropId:crop.id,quantityTonnes:production,
        balanceAfterTonnes:opening+production,provenance:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE',
        authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      appendLedger(model,{transactionId:'FOOD-CONS-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'POPULATION_CONSUMPTION',cropId:crop.id,quantityTonnes:consumed,
        balanceAfterTonnes:closing,provenance:'POPULATION_DEMAND_GAME_RULE',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      if(shortage>1e-9)appendLedger(model,{transactionId:'FOOD-SHORT-'+countryId+'-'+sessionId+'-'+periodTurn+'-'+crop.id,
        turn:periodTurn,periodDate,eventType:'FOOD_SHORTAGE',cropId:crop.id,quantityTonnes:shortage,
        balanceAfterTonnes:closing,provenance:'DEMAND_EXCEEDS_AVAILABLE_FOOD',authority:'FOOD_AGRICULTURE_RUNTIME_V1'});
      cropRows.push({cropId:crop.id,label:crop.label||crop.id,sharePct:share*100,demandTonnes:cropDemand,
        productionTonnes:production,consumedTonnes:consumed,shortageTonnes:shortage,
        inventoryTonnes:closing,stockCoverageDays:cropDemand>0?closing/cropDemand:null,
        productionSource:configuredCapacity!==null?'COUNTRY_AGRICULTURE_CAPACITY':'GAME_RULE_CAPACITY_BASELINE'});
      totalDemand+=cropDemand;totalProduction+=production;totalConsumed+=consumed;totalShortage+=shortage;totalInventory+=closing;
    }
    model.cumulative.producedTonnes=nonNegative(model.cumulative.producedTonnes)+totalProduction;
    model.cumulative.consumedTonnes=nonNegative(model.cumulative.consumedTonnes)+totalConsumed;
    model.cumulative.shortageTonnes=nonNegative(model.cumulative.shortageTonnes)+totalShortage;
    model.lastProcessedTurn=periodTurn;
    const period={turn:periodTurn,date:periodDate,status:totalShortage>1e-8?'SHORTAGE':'BALANCED',
      population:population.value,populationSource:population.source,populationGrowthRatePct:population.growthRatePct,
      demandTonnes:totalDemand,productionTonnes:totalProduction,consumedTonnes:totalConsumed,
      shortageTonnes:totalShortage,inventoryTonnes:totalInventory,seasonalProductionFactor:seasonalFactor,
      cropRows,unit:'TONNE',demandSource:'POPULATION_X_FOOD_RULES',
      productionSource:'COUNTRY_CAPACITY_OR_GAME_RULE_BASELINE'};
    checkpoint.lastProcessedTurn=periodTurn;checkpoint.lastStatus=period.status;checkpoint.lastPeriod=clone(period);
    appendPeriod(model,period);
    try{
      if(typeof g.dispatchEvent==='function'&&typeof g.CustomEvent==='function')
        g.dispatchEvent(new g.CustomEvent('OMEGA_FOOD_AGRICULTURE_UPDATED',{detail:{countryId,period:clone(period)}}));
    }catch(_){}
    return{status:'COMPLETED',processedPeriods:1,period};
  }
  function getDashboard(countryValue){
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    if(!countryId)return null;
    const bucket=root?.food?.[countryId],model=bucket?.agricultureRuntimeV1;
    if(!isObject(model))return{countryId,status:'WAITING_FOR_FIRST_FOOD_PERIOD',unit:'TONNE',crops:[],history:[]};
    const latest=Array.isArray(model.periodHistory)?model.periodHistory[model.periodHistory.length-1]||null:null;
    const cropRows=Array.isArray(latest?.cropRows)?latest.cropRows.map(row=>Object.assign({},row,{
      inventoryTonnes:nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes),
      stockCoverageDays:finite(row.demandTonnes)>0?nonNegative(model.inventoryTonnes?.[row.cropId]??row.inventoryTonnes)/
        (row.demandTonnes/Math.max(1,latest.turn===undefined?1:1)):null
    })):Object.keys(model.inventoryTonnes||{}).map(cropId=>({cropId,inventoryTonnes:nonNegative(model.inventoryTonnes[cropId])}));
    return{countryId,status:latest?.status||'READY',unit:'TONNE',lastProcessedTurn:
      Math.max(0,...Object.values(model.sessions||{}).map(x=>Math.floor(finite(x?.lastProcessedTurn)||0))),
      lastPeriod:clone(latest),crops:cropRows,ledgerCount:(model.ledger||[]).length,
      cumulative:clone(model.cumulative||{}),openingStockSource:model.openingStockSource||null,
      history:clone((model.periodHistory||[]).slice(-30))};
  }
  function escapeHTML(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderDashboard(countryValue){
    const content=g.document?.getElementById?.('ministry-dashboard-content');
    if(!content)return false;
    const root=state(),countryId=canonical(countryValue||root?.simulation?.session?.playerCountryId);
    const data=getDashboard(countryId);
    const rows=(data?.crops||[]).map(row=>'<tr><td>'+escapeHTML(row.label||row.cropId)+'</td>'+
      '<td>'+Number(row.productionTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.demandTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.inventoryTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td>'+
      '<td>'+Number(row.shortageTonnes||0).toLocaleString('en-US',{maximumFractionDigits:2})+'</td></tr>').join('');
    const period=data?.lastPeriod||{};
    const status=String(data?.status||'WAITING').replace(/_/g,' ');
    const html='<section class="omega-food-runtime" style="padding:20px;color:var(--text-primary,#fff);background:var(--panel-bg,rgba(9,18,32,.94));border-radius:16px">'+
      '<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><div><small>AGRICULTURE & FOOD · DAILY RUNTIME</small><h2 style="margin:6px 0">National Food Supply</h2><p style="opacity:.7;margin:0">Country '+escapeHTML(countryId)+' · Day '+escapeHTML(period.turn??'—')+' · '+escapeHTML(period.date||'No period recorded')+'</p></div>'+
      '<strong>'+escapeHTML(status)+'</strong></div>'+
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0">'+
      [['Daily Production',period.productionTonnes],['Population Demand',period.demandTonnes],['Food Stock',period.inventoryTonnes],['Daily Shortage',period.shortageTonnes]].map(([label,value])=>'<div style="padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:12px"><small>'+label+'</small><div style="font-size:20px;font-weight:700;margin-top:5px">'+(finite(value)===null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2})+' t')+'</div></div>').join('')+
      '</div><div style="overflow:auto"><table style="width:100%;border-collapse:collapse"><thead><tr><th align="left">Crop Group</th><th>Produced (t)</th><th>Demand (t)</th><th>Stock (t)</th><th>Shortage (t)</th></tr></thead><tbody>'+ (rows||'')+'</tbody></table></div>'+
      '<p style="opacity:.65;font-size:12px;margin-top:14px">Food inventory and daily flow are owned by the Food & Agriculture runtime. Values use the population record and the configured agricultural game rules; this ledger is separate from raw materials and factory warehouses.</p></section>';
    content.innerHTML=html;
    const modal=g.document.getElementById('ministry-dashboard-view');if(modal){modal.className='omega-modal theme-finance';modal.style.display='flex';}
    const crumb=g.document.getElementById('dash-crumb-title'),statusNode=g.document.getElementById('dash-layer-status');
    if(crumb)crumb.textContent='WORLD / '+countryId+' / AGRICULTURE & FOOD';
    if(statusNode)statusNode.textContent='AGRICULTURE & NATIONAL FOOD SECURITY';
    return true;
  }
  function isFoodMinistry(id){return String(id||'').toLowerCase().replace(/[\s-]+/g,'_')==='agriculture_food';}
  function attachUiBridge(){
    if(g.__omegaFoodAgricultureUiHooks)return;
    g.__omegaFoodAgricultureUiHooks=true;
    g.addEventListener?.('MINISTRY_SELECTED',event=>{
      const d=event?.detail||{},id=d.ministryId||d.id||d.ministry;
      if(isFoodMinistry(id))renderDashboard(d.countryId||d.countryCode);
    });
    g.addEventListener?.('OMEGA_FOOD_AGRICULTURE_UPDATED',event=>{
      if(g.OmegaCabinetUI?.currentDashboardMinistryId==='agriculture_food')renderDashboard(event?.detail?.countryId);
    });
    const cabinet=g.OmegaCabinetUI;
    if(cabinet&&typeof cabinet.renderMinistryDashboard==='function'&&!cabinet.renderMinistryDashboard.__omegaFoodWrapped){
      const original=cabinet.renderMinistryDashboard;
      const wrapped=function(id){
        if(isFoodMinistry(id)){cabinet.currentDashboardMinistryId='agriculture_food';return renderDashboard();}
        return original.apply(this,arguments);
      };
      wrapped.__omegaFoodWrapped=true;cabinet.renderMinistryDashboard=wrapped;
    }
  }
  function diagnostics(){
    const root=state(),countries=Object.keys(root?.food||{}).filter(id=>isObject(root.food[id]?.agricultureRuntimeV1));
    return{version:VERSION,ready:true,populationDatasetLoaded:!!populationData,prepareErrors:clone(prepareErrors),
      countryCount:countries.length,enabled:true,inventoryAuthority:'state.food[countryId].agricultureRuntimeV1.inventoryTonnes',
      ledgerAuthority:'state.food[countryId].agricultureRuntimeV1.ledger'};
  }
  const API=Object.freeze({VERSION,prepare,diagnostics,getProgress,runCountryDay,getDashboard,renderDashboard});
  g.Omega=g.Omega||{};
  g.Omega.FoodAgricultureRuntime=API;
  g.OmegaFoodAgricultureRuntime=API;
  attachUiBridge();
})(typeof window!=='undefined'?window:globalThis);
