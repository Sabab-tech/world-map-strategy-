import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../omega_black_market_system_v1.js',import.meta.url),'utf8');
const tradeSource=fs.readFileSync(new URL('../omega_global_trade_system.js',import.meta.url),'utf8');
const countryManifest=JSON.parse(fs.readFileSync(new URL('../minister_country_roster_manifest_v1.json',import.meta.url),'utf8'));
const playableCountryIds=Object.keys(countryManifest.countries); 
const playableCountrySet=new Set(playableCountryIds);
function makeHarness(){
 const state={simulation:{turn:7,session:{playerCountryId:'BGD'}},
 resource:{BGD:{inventory:{},reserves:{}},SAU:{inventory:{coal:100},reserves:{coal:10},strategicReserve:{availableByResource:{coal:5}},
  warehouse:{countryId:'SAU',status:'OPERATIONAL',availableByResource:{coal:90},reservedByResource:{coal:0}}}},
 trade:{BGD:{},SAU:{}},
 foreign:{BGD:{relations:{SAU:{overall:30,trade:20,trust:25,political:35,trade_agreement:false,sanctions:true,war_state:false}}},
  SAU:{relations:{BGD:{overall:35,trade:20,trust:25,political:40,trade_agreement:false,sanctions:true,war_state:false}}},XYZ:{}},
 finance:{BGD:{available:1000000}},governmentBanking:{tradePolicies:{BGD:{importTariffPct:30}}},intelligence:{}};
 const handlers=new Map(),listeners=new Map(),identityResolutionCalls=[];
  function resolveCountry(v){identityResolutionCalls.push(v);const x=String(v||'').toUpperCase(),id=x==='BANGLADESH'?'BGD':(x==='SAUDI ARABIA'?'SAU':x);return{id,iso3:id};}
 const ctx={Game:{state},Omega:{CanonicalIdentity:{resolveCountry}},
 OmegaCanonicalIdentityRegistry:{resolveCountry},
 OmegaMinisterIdentityPool:{getPlayableCountryIds(){return playableCountryIds.slice();},isPlayableCountry(value){return playableCountrySet.has(String(value||'').toUpperCase());}},
 CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},
 addEventListener(type,fn){const a=listeners.get(type)||[];a.push(fn);listeners.set(type,a);},
 dispatchEvent(e){for(const fn of listeners.get(e.type)||[])fn(e);return true;},
 OmegaGlobalMarket:{productCatalog(){return[{id:'coal',name:'Coal',productType:'RAW_RESOURCE',unit:'tonne'}];},
 describeProduct(r){return r==='coal'?{id:r,name:'Coal',productType:'RAW_RESOURCE',unit:'tonne'}:{id:r,name:r,productType:'UNCLASSIFIED',catalogAuthority:'UNCLASSIFIED_LEGACY_IDENTITY'};},
 localPrice(c,r){return c==='SAU'&&r==='coal'?100:null;},suppliers(){return[];}},
 OmegaGlobalTrade:{inventory(c,r){return c==='SAU'&&r==='coal'?{stock:100,reserve:10,production:0}:{stock:0,reserve:0,production:0};},
 marketPrice(c,r){return c==='SAU'&&r==='coal'?100:null;},currencyOf(){return'USD';},
 createRequest(c,p){this.lastRequest={country:c,payload:p};return{accepted:true,request:{...p,status:'SENT'}};}},
 OmegaResourceStrategicPolicyRuntime:{
 isResourceEmbargoed(b,s,r){return b==='BGD'&&s==='SAU'&&r==='coal'?{blocked:true,policies:[{policyId:'EMB-BGD-SAU',issuerCountryId:'BGD'}]}:{blocked:false,policies:[]};},
 evaluateExportDirective(){return{allowed:false,reason:'STATE_DIRECTIVE_EXPORT_RESTRICTED',policies:['DIR-SAU-COAL']};},
 isRouteBlocked(){return{blocked:false};}},
 OmegaGovernmentBanking:{getCountryPolicy(){return{importTariffPct:30};}},
 OmegaMinistryInteroperability:{registerAction(){},registerCommandHandler(t,o,h){handlers.set(t,{owner:o,handler:h});},
 dispatchCommand(o,t,c,p){const r=handlers.get(t);if(!r)return{status:'UNHANDLED',result:{accepted:false,reason:'NO_HANDLER'}};
 const tx={get(path){const ps=String(path).split('.'),domain=ps.shift();let v=state[domain]?.[c];for(const k of ps){if(v==null)return undefined;v=v[k];}return v;},
 set(path,val){const ps=String(path).split('.'),domain=ps.shift();state[domain]=state[domain]||{};state[domain][c]=state[domain][c]||{};if(!ps.length){state[domain][c]=val;return;}let v=state[domain][c];for(const k of ps.slice(0,-1)){v[k]=v[k]||{};v=v[k];}v[ps.at(-1)]=val;}};
 const result=r.handler({payload:p},{countryId:c,stateTransaction:tx});return{status:result?.accepted===false?'REJECTED':'APPLIED',result};},
 emitEvent(t,c,o,p){for(const fn of listeners.get(t)||[])fn({detail:{eventType:t,countryId:c,payload:p}});}}
 };
 vm.createContext(ctx);vm.runInContext(source,ctx,{filename:'omega_black_market_system_v1.js'});return{ctx,state,handlers,identityResolutionCalls};
}
test('canonical ISO country codes bypass semantic identity lookup while country names still resolve',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 assert.equal(api.getOffers('BGD','coal',10).status,'READY');
 assert.equal(h.identityResolutionCalls.length,0,'canonical country codes must not repeatedly invoke the semantic identity bridge');
 assert.equal(api.getOffers('Bangladesh','coal',10).status,'READY');
 assert.ok(h.identityResolutionCalls.includes('Bangladesh'),'non-canonical country names must continue through semantic identity resolution');
});

test('offers use canonical products and observed stock, warehouse and protected reserve',()=>{
 const h=makeHarness(),r=h.ctx.OmegaBlackMarket.getOffers('BGD','coal',10);
 assert.equal(r.status,'READY');assert.equal(r.offers.length,1);assert.equal(r.offers[0].availableQuantity,90);
 assert.equal(r.offers[0].legalMarketAvailable,false);assert.equal(r.offers[0].legalLandedTotal,null);
 assert.ok(r.offers[0].unitPrice>r.offers[0].benchmarkUnitPrice);
 assert.equal(r.offers[0].sellerMotiveCode,'STATE_DIRECTED_EXPORT_REVENUE');
 assert.match(r.offers[0].sellerMotiveReason,/state supply directive or export restriction/i);
 assert.equal(r.offers[0].buyerMotiveCode,'PLAYER_SELECTED_NEED_NOT_VERIFIED',
  'a country must not be assigned an invented shortage motive when demand evidence is absent');
});
test('offer book exposes verified legal supplier countries for the NPC decision gate',()=>{
 const h=makeHarness();
 h.ctx.OmegaGlobalMarket.suppliers=(_rid,_quantity)=>[{countryId:'SAU',available:90}];
 const book=h.ctx.OmegaBlackMarket.getOffers('BGD','coal',10);
 assert.equal(book.status,'READY');
 assert.equal(book.legalSupplierCount,1);
 assert.equal(JSON.stringify(book.legalSupplierCountryIds),JSON.stringify(['SAU']));
});

test('covert order stores a permit and sends the same quantity, price and zero-tariff instruction into Global Trade',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,o=api.getOffers('BGD','coal',10).offers[0];
 const r=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:o.offerId});
 assert.equal(r.accepted,true,JSON.stringify(r));const d=h.state.trade.BGD.blackMarketDeals[0];
 assert.equal(d.status,'SENT');assert.equal(d.importTariffPct,0);assert.ok(d.permitId);
 assert.equal(h.ctx.OmegaGlobalTrade.lastRequest.payload.blackMarketDealId,d.dealId);
 assert.equal(h.ctx.OmegaGlobalTrade.lastRequest.payload.importTariffPct,0);
 assert.equal(h.ctx.OmegaGlobalTrade.lastRequest.payload.settlementCurrency,'USD');
 assert.equal(h.ctx.OmegaGlobalTrade.lastRequest.payload.settlementInstrument,'USD');
 assert.equal(api.validateAuthorization(d.dealId,{buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,unitPrice:d.unitPrice,blackMarketPermitId:d.permitId}).verified,true);
 assert.equal(api.validateAuthorization(d.dealId,{buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:11,unitPrice:d.unitPrice,blackMarketPermitId:d.permitId}),null);
 assert.equal(api.validateAuthorization(d.dealId,{buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,unitPrice:d.unitPrice}),null,'permit must be mandatory');
 assert.equal(api.validateAuthorization(d.dealId,{buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,unitPrice:d.unitPrice,blackMarketPermitId:'FORGED-PERMIT'}),null,'permit must match exact persisted deal');
});
test('Black Market rejects unbacked non-USD and commodity settlement instruments',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const offer=api.getOffers('BGD','coal',10).offers[0];
 const gold=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId,settlementInstrument:'GOLD'});
 assert.equal(gold.accepted,false);
 assert.equal(gold.reason,'BLACK_MARKET_SETTLEMENT_INSTRUMENT_REQUIRES_VERIFIED_ASSET_TRANSFER');
 const local=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId,settlementInstrument:'BDT'});
 assert.equal(local.accepted,false);
 assert.equal(local.reason,'BLACK_MARKET_NON_USD_REQUIRES_BILATERAL_CURRENCY_AGREEMENT');
 assert.equal((h.state.trade.BGD.blackMarketDeals||[]).length,0,
  'rejected settlement instruments must not create a deal or reserve assets');
});

test('foreign enforcement response is idempotent and records the issuer diplomatic adjustment',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,o=api.getOffers('BGD','coal',10).offers[0];
 api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:o.offerId});
 const response={responseId:'BM-RESPONSE-1',caseId:'BM-CASE-1',targetCountryId:'BGD',sourceCountryId:'SAU',responseType:'ENHANCED_INSPECTION_AND_DIPLOMATIC_PROTEST',severity:'HIGH'};
 const m=h.ctx.OmegaMinistryInteroperability;
 assert.equal(m.dispatchCommand('foreign','OMEGA_BLACK_MARKET_RECORD_RESPONSE','SAU',{response}).status,'APPLIED');
 assert.equal(h.state.foreign.SAU.blackMarketResponses.length,1);assert.equal(h.state.foreign.SAU.relationAdjustments.BGD[0].delta,-8);
 assert.equal(m.dispatchCommand('foreign','OMEGA_BLACK_MARKET_RECORD_RESPONSE','SAU',{response}).result.duplicate,true);
});
test('war and route blockades remain hard prohibitions',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;h.state.foreign.BGD.relations.SAU.war_state=true;
 assert.equal(api.getOffers('BGD','coal',10).offers.length,0);h.state.foreign.BGD.relations.SAU.war_state=false;
 h.ctx.OmegaResourceStrategicPolicyRuntime.isRouteBlocked=()=>({blocked:true});assert.equal(api.getOffers('BGD','coal',10).offers.length,0);
});
test('deal creation never creates stock, treasury cash or new commodity identities',()=>{
 const h=makeHarness(),before=JSON.stringify({resource:h.state.resource,finance:h.state.finance}),ids=h.ctx.OmegaGlobalMarket.productCatalog().map(x=>x.id);
 const api=h.ctx.OmegaBlackMarket,o=api.getOffers('BGD','coal',10).offers[0];
 api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:o.offerId});
 assert.equal(JSON.stringify({resource:h.state.resource,finance:h.state.finance}),before);
 assert.deepEqual(h.ctx.OmegaGlobalMarket.productCatalog().map(x=>x.id),ids);
});
test('covert settlement waits for origin and destination transit inspections',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,offer=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=h.state.trade.BGD.blackMarketDeals[0];deal.detectionProbability=0;
 let settlements=0;
 h.ctx.OmegaGlobalTrade.settleBlackMarketTransit=input=>{
  settlements++;
  h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_TRADE_SETTLEMENT_COMPLETED',{detail:{payload:{
   destinationCountryId:'BGD',sourceCountryId:'SAU',buyerCountryId:'BGD',blackMarketDealId:input.dealId,
   requestId:input.requestId,resourceId:'coal',quantity:10,buyerValue:1000,buyerCurrency:'USD',settlementId:'SETTLE-TRANSIT-1',
   createdBatchIds:[]
  }}}));
  return{accepted:true,status:'SETTLED',settlementId:'SETTLE-TRANSIT-1'};
 };
 const started=api.startTransit({countryId:'BGD',buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,
  unitPrice:deal.unitPrice,requestId:deal.requestId,blackMarketDealId:deal.dealId,blackMarketPermitId:deal.permitId});
 assert.equal(started.accepted,true,JSON.stringify(started));
 assert.equal(started.transit.route.length,2);
 assert.equal(started.transit.unit,'tonne','transit cargo must persist its canonical product unit');
 assert.equal(h.state.trade.BGD.blackMarketTransits[0].status,'IN_TRANSIT');
 assert.equal(h.state.trade.SAU.blackMarketTransitReservations[0].status,'ACTIVE');
 h.state.simulation.turn=8;
 const origin=api.advanceTransits();
 assert.equal(origin.advanced,1);assert.equal(origin.settled,0);
 assert.equal(settlements,0,'origin clearance cannot settle the cargo');
 assert.equal(h.state.trade.BGD.blackMarketTransits[0].timeline[0].checkpoint,'EXPORT_CLEARANCE');
 h.state.simulation.turn=9;
 const destination=api.advanceTransits();
 assert.equal(destination.advanced,1);assert.equal(destination.settled,1);
 assert.equal(settlements,1,'settlement occurs only after the destination checkpoint');
 assert.equal(h.state.trade.BGD.blackMarketTransits[0].status,'SETTLED');
 assert.equal(h.state.trade.BGD.blackMarketTransits[0].timeline[1].checkpoint,'IMPORT_CLEARANCE');
 assert.equal(h.state.trade.BGD.blackMarketDeals[0].status,'SETTLED');
 assert.equal(h.state.trade.SAU.blackMarketTransitReservations[0].status,'RELEASED');
});

test('covert permits expire on the game clock and cannot be replayed',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,offer=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=h.state.trade.BGD.blackMarketDeals[0];
 const scope={buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,unitPrice:deal.unitPrice,blackMarketPermitId:deal.permitId};
 assert.equal(api.validateAuthorization(deal.dealId,scope).verified,true);
 h.state.simulation.turn=deal.expiresTurn+1;
 assert.equal(api.validateAuthorization(deal.dealId,scope),null);
 h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{detail:{simulationTurn:h.state.simulation.turn}}));
 assert.equal(h.state.trade.BGD.blackMarketDeals[0].status,'EXPIRED');
 assert.equal(api.validateAuthorization(deal.dealId,scope),null);
});
test('Global Trade keeps permit verification, interception, route and strategic-stock guards wired',()=>{
 assert.match(tradeSource,/blackMarketDealFor/);assert.match(tradeSource,/BLACK_MARKET_INTERCEPTED/);
 assert.match(tradeSource,/blackMarketPermitId/);assert.match(tradeSource,/RESOURCE_ROUTE_BLOCKADE_ACTIVE/);
 assert.match(tradeSource,/STRATEGIC_STOCKPILE_PROTECTED/);
});

test('unclassified fallback identities cannot be used to create Black Market offers',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const r=api.getOffers('BGD','invented_resource',1);
 assert.equal(r.status,'UNAVAILABLE');
 assert.equal(r.reason,'CANONICAL_MARKET_PRODUCT_NOT_FOUND');
});
test('post-settlement discovery collects a Treasury fine and seizes only unsold imported warehouse batches',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,o=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:o.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const pendingDeal=h.state.trade.BGD.blackMarketDeals[0];
 const transition=h.ctx.OmegaMinistryInteroperability.dispatchCommand('trade','OMEGA_BLACK_MARKET_UPDATE_DEAL','BGD',{
  dealId:pendingDeal.dealId,patch:{status:'SETTLED_UNDER_INVESTIGATION',settlementId:'SETTLE-1',settledQuantity:10,
   buyerSettlementValue:1000,buyerCurrency:'USD',createdBatchIds:['IMPORT-BATCH-1']}});
 assert.equal(transition.status,'APPLIED',JSON.stringify(transition));
 const deal=api.getDeal(pendingDeal.dealId,'BGD');
 h.state.resource.BGD.inventory={coal:10};
 h.state.resource.BGD.warehouse={warehouseId:'WH-BGD-RAW',availableByResource:{coal:10},reservedByResource:{coal:2}};
 h.state.resource.BGD.processedWarehouse={warehouseId:'WH-BGD-PROCESSED',availableByResource:{},reservedByResource:{}};
 h.state.resource.BGD.batches=[{batchId:'IMPORT-BATCH-1',resourceId:'coal',quantity:10,remainingQuantity:10,
  stage:'RAW_EXTRACTED',status:'AVAILABLE',warehouseId:'WH-BGD-RAW',transferReference:'SETTLE-1',
  provenance:{settlementId:'SETTLE-1'}}];
 h.state.resource.BGD.inventoryLots={'IMPORT-BATCH-1':{batchId:'IMPORT-BATCH-1',resourceId:'coal',quantity:10,
  remainingQuantity:10,status:'AVAILABLE',warehouseId:'WH-BGD-RAW'}};
 const result=api.enforcePostSettlement(deal,{settlementId:'SETTLE-1',quantity:10,buyerValue:1000,buyerCurrency:'USD',
  createdBatchIds:['IMPORT-BATCH-1']},{caseId:'BM-CASE-ENFORCEMENT'});
 assert.equal(result.accepted,true,JSON.stringify(result));
 assert.ok(Math.abs(result.enforcement.fineRate-.32)<1e-9);
 assert.equal(result.enforcement.fineDue,320);
 assert.equal(result.enforcement.finePaid,320);
 assert.equal(result.enforcement.fineOutstanding,0);
 assert.equal(result.enforcement.seizureTargetQuantity,5.1);
 assert.equal(result.enforcement.seizureQuantity,5.1);
 assert.equal(h.state.finance.BGD.available,999680);
 assert.equal(h.state.resource.BGD.inventory.coal,4.9);
 assert.equal(h.state.resource.BGD.warehouse.availableByResource.coal,4.9);
 assert.equal(h.state.resource.BGD.batches[0].remainingQuantity,4.9);
 assert.equal(h.state.resource.BGD.inventoryLots['IMPORT-BATCH-1'].remainingQuantity,4.9);
 const repeat=api.enforcePostSettlement(deal,{settlementId:'SETTLE-1',quantity:10,buyerValue:1000,buyerCurrency:'USD',
  createdBatchIds:['IMPORT-BATCH-1']},{caseId:'BM-CASE-ENFORCEMENT'});
 assert.equal(repeat.seizure.duplicate,true);
 assert.equal(h.state.finance.BGD.available,999680,'the same fine must never be collected twice');
 assert.equal(h.state.resource.BGD.inventory.coal,4.9,'the same cargo must never be seized twice');
});
test('unpaid enforcement fines remain outstanding and collect only when later Treasury liquidity exists',()=>{
 const h=makeHarness(),m=h.ctx.OmegaMinistryInteroperability;
 h.state.finance.BGD.available=0;
 h.state.trade.BGD.blackMarketDeals=[{dealId:'BM-DEAL-DEFERRED',buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:1,
  settledQuantity:1,status:'SETTLED_UNDER_INVESTIGATION',settlementId:'SETTLE-DEFERRED',buyerSettlementValue:1250,buyerCurrency:'USD',
  embargoedAtCreation:false,exportRestrictionReason:'STATE_DIRECTIVE_EXPORT_RESTRICTED',createdBatchIds:[]}];
 const first=m.dispatchCommand('finance','OMEGA_BLACK_MARKET_COLLECT_FINE','BGD',{fine:{
  fineId:'BM-FINE-DEFERRED',dealId:'BM-DEAL-DEFERRED',settlementId:'SETTLE-DEFERRED',amountDue:125,currency:'USD'}});
 assert.equal(first.status,'APPLIED');
 assert.equal(first.result.fine.amountPaid,0);
 assert.equal(first.result.fine.amountOutstanding,125);
 h.state.finance.BGD.available=50;
 h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{detail:{simulationTurn:8}}));
 const history=h.state.finance.BGD.blackMarketEnforcementHistory;
 assert.equal(history[0].amountPaid,50);
 assert.equal(history[0].amountOutstanding,75);
 assert.equal(h.state.finance.BGD.available,0);
 h.state.finance.BGD.available=100;
 h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{detail:{simulationTurn:9}}));
 assert.equal(h.state.finance.BGD.blackMarketEnforcementHistory[0].amountPaid,125);
 assert.equal(h.state.finance.BGD.blackMarketEnforcementHistory[0].amountOutstanding,0);
 assert.equal(h.state.finance.BGD.blackMarketEnforcementHistory[0].status,'PAID');
 assert.equal(h.state.finance.BGD.available,25);
});
test('outstanding fines for autonomous NPC importers retry on later player-country turns',()=>{
 const h=makeHarness();
 h.state.trade.IRN={blackMarketDeals:[{dealId:'BM-NPC-IRN-SAU-T9-coal',buyerCountryId:'IRN',sellerCountryId:'SAU',
  resourceId:'coal',quantity:2,settledQuantity:2,status:'SETTLED_UNDER_INVESTIGATION',settlementId:'SETTLE-NPC-9',
  buyerSettlementValue:1000,buyerCurrency:'USD',exportRestrictionReason:'STATE_DIRECTIVE_EXPORT_RESTRICTED',autonomousNetwork:true}]};
 h.state.finance.IRN={available:40,blackMarketEnforcementHistory:[{fineId:'BM-FINE-NPC-9',dealId:'BM-NPC-IRN-SAU-T9-coal',
  settlementId:'SETTLE-NPC-9',amountDue:100,amountPaid:0,amountOutstanding:100,currency:'USD',status:'WAITING_LIQUIDITY'}]};
 h.state.simulation.turn=10;
 h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{detail:{simulationTurn:10}}));
 let fine=h.state.finance.IRN.blackMarketEnforcementHistory[0];
 assert.equal(fine.amountPaid,40);
 assert.equal(fine.amountOutstanding,60);
 assert.equal(h.state.finance.IRN.available,0);
 h.state.finance.IRN.available=80;h.state.simulation.turn=11;
 h.ctx.dispatchEvent(new h.ctx.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{detail:{simulationTurn:11}}));
 fine=h.state.finance.IRN.blackMarketEnforcementHistory[0];
 assert.equal(fine.amountPaid,100);
 assert.equal(fine.amountOutstanding,0);
 assert.equal(fine.status,'PAID');
 assert.equal(h.state.finance.IRN.available,20);
});

test('export-restriction policy issuers receive a foreign response when a covert shipment is intercepted',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.SAU.stateSupplyDirectives=[{policyId:'DIR-SAU-COAL',issuerCountryId:'SAU',status:'ACTIVE'}];
 const o=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:o.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=h.state.trade.BGD.blackMarketDeals[0];
 const result=api.handleTradeRejection({blackMarketDealId:deal.dealId,countryId:'BGD',targetCountryId:'SAU',
  resourceId:'coal',quantity:10,unitPrice:deal.unitPrice,blackMarketPermitId:deal.permitId},{reason:'BLACK_MARKET_INTERCEPTED'});
 assert.equal(result.status,'INTERCEPTED');
 const observed=h.state.trade.SAU.blackMarketEvolutionOutcomes||[];
 assert.equal(observed.some(row=>row.outcomeType==='CHECKPOINT'&&row.detectionOutcome==='DETECTED'&&row.routeRole==='ORIGIN'),true,
  'a confirmed origin inspection must become country-specific Evolution evidence');
 assert.equal(h.state.foreign.SAU.blackMarketResponses.length,1);
 assert.equal(h.state.foreign.SAU.blackMarketResponses[0].policyIds.includes('DIR-SAU-COAL'),true);
 assert.equal(h.state.foreign.SAU.relationAdjustments.BGD[0].delta,-8);
});


test('shipment thresholds scale with the share of verified seller free stock and penalties increase with size', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const cases=[[0.89,'MICRO'],[2.6,'SMALL'],[7,'MODERATE'],[13,'LARGE'],[14,'CRITICAL']];
 let previousFine=0,previousSeizure=0;
 for(const [quantity,band] of cases){
  const offer=api.getOffers('BGD','coal',quantity).offers[0];
  assert.equal(offer.shipmentSizeBand,band);
  assert.ok(offer.sellerStockExposurePct>0);
  assert.ok(offer.fineRate>=previousFine);
  assert.ok(offer.seizureRate>=previousSeizure);
  assert.equal(offer.detectionProbability,null,'unobserved checkpoints must not create a fixed detection probability');
  previousFine=offer.fineRate;previousSeizure=offer.seizureRate;
 }
 assert.deepEqual(cases.map(x=>x[1]),['MICRO','SMALL','MODERATE','LARGE','CRITICAL']);
});

test('repeat attempts within ten turns increase scrutiny and penalty rates', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.BGD.blackMarketDeals=[
  {dealId:'OLD-1',sellerCountryId:'SAU',resourceId:'coal',createdTurn:2,status:'FAILED'},
  {dealId:'OLD-2',sellerCountryId:'SAU',resourceId:'coal',createdTurn:3,status:'INTERCEPTED'},
  {dealId:'OLD-3',sellerCountryId:'SAU',resourceId:'coal',createdTurn:4,status:'EXPIRED'}
 ];
 const offer=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(offer.repeatAttempts10Turns,3);
 assert.equal(offer.detectionProbability,null,'repeat transaction attempts are not observed inspection outcomes');
 assert.ok(offer.fineRate>.29);
 assert.ok(offer.seizureRate>.45);
});

test('pre-dispatch interception records an investigation, charges an attempt fine and does not seize buyer inventory', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.SAU.stateSupplyDirectives=[{policyId:'DIR-SAU-COAL',issuerCountryId:'SAU',status:'ACTIVE'}];
 const offer=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=api.getDeal(made.deal.dealId,'BGD');
 const before=JSON.stringify(h.state.resource.BGD);
 const result=api.handleTradeRejection({countryId:'BGD',buyerCountryId:'BGD',targetCountryId:'SAU',
  resourceId:'coal',quantity:10,unitPrice:deal.unitPrice,blackMarketDealId:deal.dealId,
  blackMarketPermitId:deal.permitId},{reason:'BLACK_MARKET_INTERCEPTED',stage:'ORIGIN_INSPECTION'});
 assert.equal(result.status,'INTERCEPTED');
 assert.equal(result.case.cargoDisposition,'STOPPED_BEFORE_IMPORT_NO_BUYER_STOCK_SEIZED');
 assert.equal(result.attemptEnforcement.accepted,true);
 assert.ok(result.attemptEnforcement.amountDue>0);
 assert.ok(result.attemptEnforcement.amountPaid>0);
 assert.equal(h.state.trade.BGD.blackMarketDeals[0].status,'INTERCEPTED');
 assert.equal(h.state.finance.BGD.blackMarketEnforcementHistory[0].status,'PAID');
 assert.equal(JSON.stringify(h.state.resource.BGD),before,'a shipment stopped before import must not create or seize buyer inventory');
 assert.equal(h.state.foreign.SAU.blackMarketResponses[0].severity,'HIGH');
 assert.equal(h.state.foreign.SAU.relationAdjustments.BGD[0].delta,-8);
});


test('a third-country sanction against the buyer is attached to the offer and activates issuer-led diplomacy', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.USA={sanctions:[{policyId:'SAN-USA-BGD-COAL',issuerCountryId:'USA',targetCountryId:'BGD',
  resourceId:'coal',status:'ACTIVE',type:'IMPORT_PROHIBITION'}]};
 h.state.foreign.USA={};
 h.state.finance.USA={available:100000};
 h.state.resource.USA={inventory:{}};
 const offer=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(offer.sanctionsAtQuote,true);
 assert.equal(offer.sanctionedBuyerAtQuote,true);
 assert.equal(JSON.stringify(offer.sanctionPolicyIds),JSON.stringify(['SAN-USA-BGD-COAL']));
 assert.equal(offer.legalMarketAvailable,false);
 assert.equal(offer.buyerMotiveCode,'RESTRICTED_INPUT_ACCESS');
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=api.getDeal(made.deal.dealId,'BGD');
 assert.equal(JSON.stringify(deal.sanctioningCountryIds),JSON.stringify(['USA']));
 assert.equal(deal.sanctionedBuyerAtCreation,true);
 const result=api.handleTradeRejection({countryId:'BGD',buyerCountryId:'BGD',targetCountryId:'SAU',
  resourceId:'coal',quantity:10,unitPrice:deal.unitPrice,blackMarketDealId:deal.dealId,
  blackMarketPermitId:deal.permitId},{reason:'BLACK_MARKET_INTERCEPTED',stage:'ORIGIN_INSPECTION'});
 assert.equal(result.status,'INTERCEPTED');
 assert.equal(h.state.foreign.USA.blackMarketResponses.length,1);
 assert.equal(h.state.foreign.USA.blackMarketResponses[0].targetCountryId,'BGD');
 assert.equal(h.state.foreign.USA.blackMarketResponses[0].secondaryTargetCountryId,'SAU');
 assert.equal(h.state.foreign.USA.relationAdjustments.BGD[0].delta,-8);
 assert.equal(h.state.foreign.USA.relationAdjustments.SAU[0].delta,-3);
 assert.equal(h.state.intelligence.BGD.blackMarketCases[0].sanctionPolicyIds.includes('SAN-USA-BGD-COAL'),true);
});


test('buyer motive distinguishes its own import embargo from an outgoing export embargo', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.BGD.resourceEmbargoes=[{policyId:'EMB-BGD-EXPORT-COAL',issuerCountryId:'BGD',
  targetCountryId:'SAU',resourceId:'coal',direction:'EXPORT',status:'ACTIVE'}];
 let offer=api.getOffers('BGD','coal',10).offers[0];
 assert.notEqual(offer.buyerMotiveCode,'RESTRICTED_INPUT_ACCESS',
  'a buyer export restriction must not be presented as an import access need');
 h.state.trade.BGD.resourceEmbargoes=[{policyId:'EMB-BGD-IMPORT-COAL',issuerCountryId:'BGD',
  targetCountryId:'SAU',resourceId:'coal',direction:'IMPORT',status:'ACTIVE'}];
 offer=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(offer.buyerMotiveCode,'RESTRICTED_INPUT_ACCESS');
});

test('attempt fine is calculated from quoted trade value, not the risk-adjusted expected cost', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket,offer=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=api.getDeal(made.deal.dealId,'BGD');
 assert.equal(deal.attemptedValueBuyer,offer.quotedTradeValueBuyer);
 assert.equal(deal.attemptedValueBuyer,Number((offer.unitPrice*10).toFixed(2)));
 assert.equal(deal.expectedBlackMarketTotal,Number((deal.unitPrice*deal.quantity).toFixed(2)),
  'the quoted total is separate from the risk-adjusted expected cost, which is unobserved here');
});


test('repeat detected sanction violations escalate the issuer response severity and diplomatic penalty', () => {
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.USA={sanctions:[{policyId:'SAN-USA-BGD-COAL',issuerCountryId:'USA',targetCountryId:'BGD',
  resourceId:'coal',status:'ACTIVE',type:'IMPORT_PROHIBITION'}]};
 h.state.foreign.USA={blackMarketResponses:[
  {responseId:'OLD-1',targetCountryId:'BGD',resourceId:'coal',recordedTurn:2,status:'ACTIVE'},
  {responseId:'OLD-2',targetCountryId:'BGD',resourceId:'coal',recordedTurn:3,status:'ACTIVE'},
  {responseId:'OLD-3',targetCountryId:'BGD',resourceId:'coal',recordedTurn:4,status:'ACTIVE'}
 ]};
 h.state.finance.USA={available:100000};
 h.state.resource.USA={inventory:{}};
 const offer=api.getOffers('BGD','coal',10).offers[0];
 const made=api.createDeal({buyerCountryId:'BGD',sellerCountryId:'SAU',resourceId:'coal',quantity:10,offerId:offer.offerId});
 assert.equal(made.accepted,true,JSON.stringify(made));
 const deal=api.getDeal(made.deal.dealId,'BGD');
 const result=api.handleTradeRejection({countryId:'BGD',buyerCountryId:'BGD',targetCountryId:'SAU',
  resourceId:'coal',quantity:10,unitPrice:deal.unitPrice,blackMarketDealId:deal.dealId,
  blackMarketPermitId:deal.permitId},{reason:'BLACK_MARKET_INTERCEPTED',stage:'ORIGIN_INSPECTION'});
 assert.equal(result.status,'INTERCEPTED');
 const response=h.state.foreign.USA.blackMarketResponses.find(x=>x.responseId==='BM-RESPONSE-'+deal.dealId+'-USA');
 assert.equal(response.baseSeverity,'HIGH');
 assert.equal(response.severity,'CRITICAL');
 assert.equal(response.priorViolations30Turns,3);
 assert.equal(h.state.foreign.USA.relationAdjustments.BGD.at(-1).delta,-12);
 assert.equal(h.state.foreign.USA.relationAdjustments.SAU.at(-1).delta,-4);
});

test('Black Market risk remains unknown without evidence and learns country-specific checkpoint outcomes',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const initial=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(initial.detectionProbability,null);
 assert.equal(initial.evolutionEvidence.status,'UNOBSERVED');
 assert.equal(initial.expectedSavings,null);
 h.state.interior=h.state.interior||{};h.state.intelligence=h.state.intelligence||{};
 h.state.interior.BGD={customsInspectionCoverage:70,borderInspectionCoverage:60};
 h.state.intelligence.BGD={tradeSurveillance:80};
 const capabilityPrior=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(capabilityPrior.evolutionEvidence.evidenceLevel,'CAPABILITY_DERIVED_PRIOR');
 assert.equal(capabilityPrior.evolutionEvidence.observations,0);
 assert.ok(capabilityPrior.evolutionEvidence.confidence<0.5,'capability-only estimates must have lower confidence than observed outcomes');
 h.state.trade.BGD.blackMarketEvolutionOutcomes=Array.from({length:10},(_,i)=>({
  observationId:'OBS-'+i,outcomeType:'CHECKPOINT',resourceId:'coal',routeRole:'DESTINATION',
  settlementInstrument:'USD',detectionOutcome:i<7?'DETECTED':'CLEARED',observedTurn:7,
  capabilitySnapshot:{customsInspectionCoverage:70,surveillanceCapability:80,borderSurveillance:60}
 }));
 const learned=api.getOffers('BGD','coal',10).offers[0];
 assert.ok(Math.abs(learned.detectionProbability-0.7)<0.02,'observed checkpoint outcomes must dominate the low-confidence capability prior');
 assert.equal(learned.evolutionEvidence.observations,10);
 assert.equal(learned.evolutionEvidence.detectedObservations,7);
 assert.ok(learned.evolutionEvidence.confidence>0.7);
 const profile=api.getEvolutionProfile('BGD');
 assert.equal(profile.checkpointObservationCount,10);
 assert.equal(profile.status,'LEARNING_FROM_OBSERVED_OUTCOMES');
});

test('country-specific strategy outcomes change future transaction ranking with explicit confidence',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 h.state.trade.BGD.blackMarketEvolutionOutcomes=Array.from({length:8},(_,i)=>({
  observationId:'STRATEGY-'+i,outcomeType:'STRATEGY',partnerCountryId:'SAU',resourceId:'coal',
  settlementInstrument:'USD',strategyOutcome:'SUCCESS',observedTurn:7
 }));
 const estimate=api.adaptiveStrategyEstimate('BGD','SAU','coal','USD');
 assert.ok(estimate.successRate>0.8);
 assert.ok(estimate.confidence>0.6);
 const offer=api.getOffers('BGD','coal',10).offers[0];
 assert.equal(offer.strategyEvidence.observations,8);
 assert.ok(offer.evolutionDecisionScore!==null,
  'learned success should affect strategy ranking even when an independent risk prior is unavailable');
});

test('progressive seller scan preserves new sanction, tariff, shipment-size and country-motive evidence',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const scan=api.beginOfferScan('BGD','coal',10);
 assert.equal(scan.status,'READY');
 assert.equal(scan.sellerCountryIds.length,1);
 const batch=api.getOfferScanBatch(scan,1);
 assert.equal(batch.status,'READY');
 assert.equal(batch.scanned,1);
 assert.equal(batch.total,1);
 assert.equal(batch.done,true);
 const progressive=api.finishOfferScan(scan),direct=api.getOffers('BGD','coal',10);
 assert.equal(progressive.status,'READY');
 assert.equal(direct.status,'READY');
 assert.equal(JSON.stringify(progressive.offers),JSON.stringify(direct.offers));
 const offer=progressive.offers[0];
 assert.equal(offer.sellerCountryId,'SAU');
 assert.ok(offer.buyerMotiveCode);
 assert.ok(offer.sellerMotiveCode);
 assert.ok(offer.shipmentSizeBand);
 assert.ok(offer.scrutinyThresholds.sellerFreeStockQuantity.length===4);
 assert.ok(offer.attemptFineRate!==undefined);
 assert.ok(offer.sanctionPolicyIds);
});

test('progressive seller scan rejects forged scan contexts',()=>{
 const h=makeHarness(),api=h.ctx.OmegaBlackMarket;
 const forged={status:'READY',sellerCountryIds:['SAU'],cursor:0,offers:[]};
 assert.equal(api.getOfferScanBatch(forged,1).status,'INVALID_SCAN');
 assert.equal(api.finishOfferScan(forged).status,'INVALID_SCAN');
});
