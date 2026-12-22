(function(root){
'use strict';
var INDEX_PATH='./country_industry_trade_readiness_index_v1.json',PROFILE_CACHE_LIMIT=5,SHARD_CACHE_LIMIT=3,MAX_OFFERS=8;
var indexPromise=null,indexData=null,profileCache=new Map(),shardCache=new Map(),profileLoads=new Map();
var diagnostics={ready:false,lastError:null,loadedCountryCount:0,loadedShardCount:0};
function txt(v){return String(v==null?'':v).trim();}
function id(v){return txt(v).toUpperCase();}
function num(v){if(v===null||v===undefined||v==='')return null;var n=Number(v);return Number.isFinite(n)?n:null;}
function norm(v){return txt(v).toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');}
function state(){return root.Game&&root.Game.state?root.Game.state:(root.gameState||{});}
function resolveCountry(value){
 var raw=value&&typeof value==='object'?(value.iso3||value.countryId||value.countryCode||value.code||value.name):value,c=id(raw);
 if(/^[A-Z]{3}$/.test(c))return c;
 var registry=root.OmegaCanonicalIdentityRegistry||root.OmegaCountrySemanticBridge||root.Omega&&root.Omega.CanonicalIdentity;
 try{var hit=registry&&registry.resolveCountry&&registry.resolveCountry(raw),out=id(hit&&(hit.iso3||hit.iso3Code||hit.id||hit.countryId));if(/^[A-Z]{3}$/.test(out))return out;}catch(_){}
 return c;
}
function playerCountryId(){var s=state(),session=s.simulation&&s.simulation.session||s.session||{};return resolveCountry(session.playerCountryId||session.countryId||s.playerCountryId);}
function isPlayerCountry(value){var c=resolveCountry(value),p=playerCountryId();return !!c&&!!p&&c===p;}
function loadIndex(){
 if(indexData)return Promise.resolve(indexData);if(indexPromise)return indexPromise;
 if(typeof root.fetch!=='function')return Promise.reject(new Error('FETCH_UNAVAILABLE'));
 indexPromise=root.fetch(INDEX_PATH,{cache:'force-cache'}).then(function(r){if(!r||!r.ok)throw new Error('READINESS_INDEX_FETCH_FAILED');return r.json();}).then(function(d){
  if(!d||d.countryCount!==197||!d.countries||Object.keys(d.countries).length!==197)throw new Error('READINESS_INDEX_INVALID');
  indexData=d;diagnostics.ready=true;return d;
 }).catch(function(e){indexPromise=null;diagnostics.lastError=String(e&&e.message||e);throw e;});return indexPromise;
}
function rememberProfile(c,p){profileCache.delete(c);profileCache.set(c,p);while(profileCache.size>PROFILE_CACHE_LIMIT)profileCache.delete(profileCache.keys().next().value);diagnostics.loadedCountryCount=profileCache.size;}
function loadShard(path){
 if(shardCache.has(path)){var cached=shardCache.get(path);shardCache.delete(path);shardCache.set(path,cached);return Promise.resolve(cached);}
 if(typeof root.fetch!=='function')return Promise.reject(new Error('FETCH_UNAVAILABLE'));
 return root.fetch('./'+path,{cache:'force-cache'}).then(function(r){if(!r||!r.ok)throw new Error('READINESS_SHARD_FETCH_FAILED');return r.json();}).then(function(d){
  if(!d||!d.countries||!Array.isArray(d.countryIds))throw new Error('READINESS_SHARD_INVALID');
  shardCache.set(path,d);while(shardCache.size>SHARD_CACHE_LIMIT)shardCache.delete(shardCache.keys().next().value);
  diagnostics.loadedShardCount=shardCache.size;return d;
 });
}
function attachHistory(profile){
 var tradeApi=root.OmegaCountryTradeIntelligenceV1;
 if(!tradeApi||typeof tradeApi.getCountryProfile!=='function')return Promise.resolve(profile);
 return tradeApi.getCountryProfile(profile.countryId).then(function(history){
  if(!history||history.status!=='AVAILABLE')return profile;
  profile.historicalTradeData={status:'AVAILABLE',referencePeriod:history.referencePeriod||null,coverage:history.coverage||null,
   summary:history.summary||null,partners:history.partners||[],regionalBlocs:history.regionalBlocs||[]};
  profile.inputRequirements.forEach(function(req){
   var scope=req.tradeScope==='RESOURCE'?'RESOURCE':req.tradeScope==='FOOD'?'FOOD':req.tradeScope==='INDUSTRIAL_INPUT'?'INDUSTRIAL_INPUT':req.tradeScope==='FACTORY_INPUT'?'FACTORY':null;
   var scopeId=norm(req.productId);
   if(scope==='FACTORY'){
    var types=profile.factoryNetwork.factories.filter(function(row){return(row.outputProductIds||[]).some(function(x){return norm(x)===scopeId;});}).map(function(x){return x.factoryType;});
    scopeId=norm(types[0]||req.productId);
   }
   var products=(history.products||[]).filter(function(p){return p.scope===scope&&norm(p.productId)===scopeId;}),partners=new Map();
   products.forEach(function(p){(p.partners||[]).forEach(function(partner){
    if(num(partner.averageImportsUsd)>0){var old=partners.get(partner.partnerCountryId);if(!old||num(partner.averageImportsUsd)>num(old.averageImportsUsd))
     partners.set(partner.partnerCountryId,{countryId:partner.partnerCountryId,countryName:partner.partnerName,evidence:'OBSERVED_HISTORICAL_IMPORT_SUPPLIER',averageImportsUsd:partner.averageImportsUsd,averageExportsUsd:partner.averageExportsUsd,observedYears:partner.observedYears||[]});}
   });});
   req.observedHistoricalSuppliers=[...partners.values()].sort(function(a,b){return(num(b.averageImportsUsd)||0)-(num(a.averageImportsUsd)||0);});
   if(req.observedHistoricalSuppliers.length){
    var map=new Map((req.supplierCandidates||[]).map(function(x){return[x.countryId,x];}));
    req.observedHistoricalSuppliers.forEach(function(x){map.set(x.countryId,Object.assign({},map.get(x.countryId)||{},x));});
    req.supplierCandidates=[...map.values()].sort(function(a,b){
     var ah=a.evidence==='OBSERVED_HISTORICAL_IMPORT_SUPPLIER'?1:0,bh=b.evidence==='OBSERVED_HISTORICAL_IMPORT_SUPPLIER'?1:0;
     return bh-ah||(num(b.score)||0)-(num(a.score)||0);
    }).slice(0,8);
   }
  });
  return profile;
 }).catch(function(){return profile;});
}
function loadProfile(value){
 return loadIndex().then(function(index){
  var c=resolveCountry(value);if(!c||!index.countries[c])return{status:'COUNTRY_NOT_FOUND',countryId:c||null};
  if(profileCache.has(c)){var old=profileCache.get(c);rememberProfile(c,old);return old;}
  if(profileLoads.has(c))return profileLoads.get(c);
  var row=index.countries[c],path=row.profilePath,key=row.profileKey||c;
  if(!/^data\/country-industry-trade-readiness\/part-\d{2}\.json$/.test(path)||key!==c)return{status:'PROFILE_PATH_INVALID',countryId:c};
  var task=loadShard(path).then(function(shard){
   var profile=shard.countries&&shard.countries[key];
   if(!profile||profile.countryId!==c||!Array.isArray(profile.inputRequirements)||!Array.isArray(profile.factoryNetwork&&profile.factoryNetwork.factories))
    throw new Error('COUNTRY_READINESS_PROFILE_INVALID:'+c);
   profile.status='AVAILABLE';return attachHistory(profile).then(function(out){rememberProfile(c,out);profileLoads.delete(c);return out;});
  }).catch(function(e){profileLoads.delete(c);diagnostics.lastError=String(e&&e.message||e);return{status:'DATA_UNAVAILABLE',countryId:c,error:diagnostics.lastError};});
  profileLoads.set(c,task);return task;
 });
}
function getCountryProfile(v){return loadProfile(v);}
function getIndex(){return loadIndex().then(function(x){return JSON.parse(JSON.stringify(x));});}
function getTradeHubs(){return loadIndex().then(function(x){return JSON.parse(JSON.stringify(x.tradeHubs||[]));});}
function getDiagnostics(){return Object.assign({},diagnostics,{countryCount:indexData?Object.keys(indexData.countries).length:0});}
function getContractOverview(v){
 var c=resolveCountry(v),api=root.OmegaBilateralTradeAgreementV1||root.Omega&&root.Omega.BilateralTradeAgreementV1;
 if(!c||!api)return{status:'UNAVAILABLE',countryId:c,contracts:[],proposals:{outbox:[],inbox:[]}};
 try{return{status:'AVAILABLE',countryId:c,contracts:api.getContracts(c)||[],proposals:api.getProposals(c)||{outbox:[],inbox:[]}};}
 catch(e){return{status:'ERROR',countryId:c,error:String(e&&e.message||e),contracts:[],proposals:{outbox:[],inbox:[]}};}
}
function productRow(rows,resourceId){return(rows||[]).find(function(x){return norm(x.resourceId||x.id)===norm(resourceId);})||null;}
function knownPositive(row){if(!row)return null;var value=num(row.value);return id(row.status)==='KNOWN'&&value!==null&&value>0?value:null;}
function marketApi(){return root.OmegaGlobalMarket||root.Omega&&root.Omega.GlobalMarket||null;}
function alreadyExists(api,country,partner,resourceId){
 var contracts=api.getContracts(country)||[];
 if(contracts.some(function(x){return norm(x.resourceId)===norm(resourceId)&&[x.partnerCountryId,x.sellerCountryId,x.buyerCountryId].map(id).includes(id(partner))&&['ACTIVE','AT_RISK','RATIFICATION_PENDING'].includes(id(x.status));}))return true;
 var rows=api.getProposals(country)||{},all=[...(rows.outbox||[]),...(rows.inbox||[])];
 return all.some(function(x){return norm(x.resourceId)===norm(resourceId)&&[x.targetCountryId,x.sellerCountryId,x.buyerCountryId,x.requestorCountryId].map(id).includes(id(partner))&&['SENT','COUNTER_OFFERED','ACCEPTED','WAITING_DATA'].includes(id(x.status));});
}
function currentMarketReport(api,buyer,supplier){
 var sync=api.syncMarket(buyer,supplier);if(!sync||sync.accepted!==true)return{status:'SYNC_FAILED'};
 var snapshot=api.getMarketReport(buyer,supplier);if(!snapshot||snapshot.status!=='CURRENT'||!snapshot.report)return{status:'REPORT_NOT_CURRENT'};
 return{status:'CURRENT',report:snapshot.report};
}
function createAutomaticContracts(value,options){
 options=options||{};var country=resolveCountry(value),player=playerCountryId();
 if(!country||!player||country!==player)return Promise.resolve({accepted:false,status:'PLAYER_COUNTRY_ONLY',countryId:country,created:[],skipped:[],createdCount:0});
 var api=root.OmegaBilateralTradeAgreementV1||root.Omega&&root.Omega.BilateralTradeAgreementV1;
 if(!api||typeof api.syncMarket!=='function'||typeof api.getMarketReport!=='function'||typeof api.previewProposal!=='function'||typeof api.createProposal!=='function')
  return Promise.resolve({accepted:false,status:'BILATERAL_ENGINE_UNAVAILABLE',countryId:country,created:[],skipped:[],createdCount:0});
 var maximum=Math.max(1,Math.min(MAX_OFFERS,Math.floor(num(options.maxOffers)||MAX_OFFERS))),direction=id(options.direction||'BOTH');
 if(!['BOTH','IMPORT','EXPORT'].includes(direction))direction='BOTH';
 return loadProfile(country).then(function(profile){
  if(!profile||profile.status!=='AVAILABLE')return{accepted:false,status:'COUNTRY_PROFILE_UNAVAILABLE',countryId:country,created:[],skipped:[],createdCount:0};
  var created=[],skipped=[],seen=new Set();
  function skip(reason,product,partner){skipped.push({reason:reason,productId:product||null,partnerCountryId:partner||null});}
  function submit(payload){
   if(created.length>=maximum)return;
   var key=[payload.direction,payload.targetCountryId,payload.resourceId].join('|');
   if(seen.has(key)||alreadyExists(api,country,payload.targetCountryId,payload.resourceId)){skip('EXISTING_OR_DUPLICATE_PROPOSAL',payload.resourceId,payload.targetCountryId);return;}
   seen.add(key);var preview=api.previewProposal(country,payload);
   if(!preview||preview.canSend!==true){skip(preview&&preview.reason||'PROPOSAL_NOT_FEASIBLE',payload.resourceId,payload.targetCountryId);return;}
   var result=api.createProposal(country,Object.assign({},payload,{proposalId:'AUTO-INDUSTRY-'+country+'-'+payload.targetCountryId+'-'+norm(payload.resourceId)+'-'+Date.now()}));
   if(result&&result.accepted===true)created.push({direction:payload.direction,partnerCountryId:payload.targetCountryId,resourceId:payload.resourceId,durationMonths:payload.durationMonths,proposalId:result.proposal&&result.proposal.proposalId||null,status:result.status||'SENT'});
   else skip(result&&result.reason||'PROPOSAL_CREATE_FAILED',payload.resourceId,payload.targetCountryId);
  }
  if(direction==='BOTH'||direction==='IMPORT'){
   var gaps=profile.inputRequirements.filter(function(x){return x.balanceStatus==='ESTIMATED_IMPORT_GAP'&&num(x.estimatedImportGapPerDay)>0;}).sort(function(a,b){return num(b.estimatedImportGapPerDay)-num(a.estimatedImportGapPerDay);});
   for(var i=0;i<gaps.length&&created.length<maximum;i++){
    var need=gaps[i],suppliers=(need.supplierCandidates||[]).filter(function(x){return x.evidence==='OBSERVED_HISTORICAL_IMPORT_SUPPLIER'||x.evidence==='FACTORY_OUTPUT_CAPACITY';})
      .sort(function(a,b){var ah=a.evidence==='OBSERVED_HISTORICAL_IMPORT_SUPPLIER'?1:0,bh=b.evidence==='OBSERVED_HISTORICAL_IMPORT_SUPPLIER'?1:0;return bh-ah||(num(b.score)||0)-(num(a.score)||0);});
    if(!suppliers.length){skip('NO_VERIFIED_SUPPLIER_CANDIDATE',need.productId,null);continue;}
    for(var j=0;j<suppliers.length&&created.length<maximum;j++){
     var createdBeforeSupplier=created.length;
     var supplier=suppliers[j],snapshot=currentMarketReport(api,country,supplier.countryId);
     if(snapshot.status!=='CURRENT'){skip(snapshot.status,need.productId,supplier.countryId);continue;}
     var item=productRow(snapshot.report.products,need.productId),price=knownPositive(item&&item.expectedPrice),stock=knownPositive(item&&item.exportableStock);
     if(price===null||stock===null){skip(price===null?'CLEARED_PRICE_UNAVAILABLE':'EXPORTABLE_STOCK_UNAVAILABLE',need.productId,supplier.countryId);continue;}
     var interval=30,quantity=Math.min(num(need.estimatedImportGapPerDay)*interval,stock);
     if(quantity<=0){skip('NO_IMPORT_QUANTITY_AVAILABLE',need.productId,supplier.countryId);continue;}
     var months=need.namespace==='RAW_RESOURCE'?60:need.namespace==='EXTERNAL_SECTOR_INPUT'?12:24;
     submit({targetCountryId:supplier.countryId,direction:'IMPORT',resourceId:need.productId,quantityPerDelivery:quantity,
      unitPrice:price,priceModel:'MARKET_LINKED',marketAdjustmentPct:0,durationMonths:months,intervalDays:interval,acceptUnknownRisk:false});
     if(created.length>createdBeforeSupplier)break;
    }
   }
  }
  var market=marketApi();
  if((direction==='BOTH'||direction==='EXPORT')&&market&&typeof market.quote==='function'&&typeof market.localPrice==='function'){
   var outputs=(profile.factoryOutputCapacity||[]).slice().sort(function(a,b){return(b.potentialBuyerCountries||[]).reduce((s,x)=>s+num(x.demandPerDay),0)-(a.potentialBuyerCountries||[]).reduce((s,x)=>s+num(x.demandPerDay),0);});
   for(var oi=0;oi<outputs.length&&created.length<maximum;oi++){
    var output=outputs[oi],buyers=output.potentialBuyerCountries||[],remainingOutputQuantity=num(output.capacityPerDay)*30;if(!buyers.length||remainingOutputQuantity<=0)continue;
    var quote=market.quote(output.productId),cleared=quote&&id(quote.status)==='CLEARED'?num(quote.clearingPriceUsd):null,local=num(market.localPrice(country,output.productId));
    if(cleared===null||cleared<=0||local===null||local<=0){skip('CLEARED_SELLER_PRICE_UNAVAILABLE',output.productId,null);continue;}
    for(var bi=0;bi<buyers.length&&created.length<maximum;bi++){
     var buyer=buyers[bi];if(isPlayerCountry(buyer.countryId)||alreadyExists(api,country,buyer.countryId,output.productId))continue;
     var snapshot=currentMarketReport(api,country,buyer.countryId);
     if(snapshot.status!=='CURRENT'){skip(snapshot.status,output.productId,buyer.countryId);continue;}
     var item=productRow(snapshot.report.products,output.productId),unmet=knownPositive(item&&item.unmetDemand),demand=unmet!==null?unmet:knownPositive(item&&item.demandPerDay);
     if(demand===null){skip('BUYER_DEMAND_UNAVAILABLE',output.productId,buyer.countryId);continue;}
     var quantity=Math.min(demand*30,remainingOutputQuantity);if(quantity<=0)continue;
     var createdBeforeBuyer=created.length;
     submit({targetCountryId:buyer.countryId,direction:'EXPORT',resourceId:output.productId,quantityPerDelivery:quantity,
      unitPrice:local,priceModel:'MARKET_LINKED',marketAdjustmentPct:0,durationMonths:60,intervalDays:30,acceptUnknownRisk:false});
     if(created.length>createdBeforeBuyer)remainingOutputQuantity=Math.max(0,remainingOutputQuantity-quantity);
    }
   }
  }
  return{accepted:created.length>0,status:created.length?'PROPOSALS_SENT':'NO_FEASIBLE_PROPOSALS',countryId:country,created:created,skipped:skipped,createdCount:created.length,maxOffers:maximum,note:'Offers become bilateral contracts only after the counterparty accepts.'};
 }).catch(function(e){return{accepted:false,status:'ERROR',countryId:country,error:String(e&&e.message||e),created:[],skipped:[],createdCount:0};});
}
function init(){return loadIndex().then(function(x){return{ready:true,countryCount:x.countryCount};}).catch(function(e){return{ready:false,error:String(e&&e.message||e)};});}
var API=Object.freeze({version:'1.0.0',init:init,getCountryProfile:getCountryProfile,getDiagnostics:getDiagnostics,getIndex:getIndex,getTradeHubs:getTradeHubs,isPlayerCountry:isPlayerCountry,getPlayerCountryId:playerCountryId,getContractOverview:getContractOverview,createAutomaticContracts:createAutomaticContracts});
root.OmegaCountryIndustryTradeReadinessV1=API;root.Omega=root.Omega||{};root.Omega.CountryIndustryTradeReadinessV1=API;
})(typeof window!=='undefined'?window:globalThis);
