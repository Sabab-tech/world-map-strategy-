import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.Game={state:{
  simulation:{turn:1},
  finance:{BDG:{currencyCode:'USD'},SAU:{currencyCode:'USD'}},
  economy:{BDG:{currency_code:'USD',exchange_rate_usd:1},SAU:{currency_code:'USD',exchange_rate_usd:1}},
  resource:{BDG:{inventory:{crude_oil:0,steel:0},production:{crude_oil:0,steel:0},consumption:{crude_oil:0,steel:0}},
            SAU:{inventory:{crude_oil:5000,steel:100},production:{crude_oil:0,steel:0},consumption:{crude_oil:0,steel:0},
              processedWarehouse:{availableByResource:{steel:100},reservedByResource:{steel:10}}}},
  trade:{
    BDG:{importRequests:[
      {requestId:'BID-1',resourceId:'crude_oil',quantity:100,unitPrice:110,status:'SENT'},
      {requestId:'STEEL-BID-1',resourceId:'steel',quantity:30,unitPrice:120,status:'SENT'}
    ]},
    SAU:{offerBook:{
      crude_oil:{offerId:'ASK-1',resourceId:'crude_oil',quantity:100,unitPrice:90},
      steel:{offerId:'STEEL-ASK-1',resourceId:'steel',quantity:100,unitPrice:95,unit:'SIMULATION_RESOURCE_UNIT'}
    }}
  },
  foreign:{BDG:{relations:{SAU:{trade_agreement:true}}},SAU:{relations:{BDG:{trade_agreement:true}}}}
}};
globalThis.CustomEvent=globalThis.CustomEvent||class{constructor(type,init={}){this.type=String(type);this.detail=init.detail;}};
if(typeof globalThis.dispatchEvent!=='function'){const t=new EventTarget();globalThis.dispatchEvent=t.dispatchEvent.bind(t);globalThis.addEventListener=t.addEventListener.bind(t);globalThis.removeEventListener=t.removeEventListener.bind(t);}

await import('../omega_universal_entity_identity_engine.js');
await import('../omega_country_semantic_bridge.js');
const identity=globalThis.OmegaCanonicalIdentityRegistry||globalThis.OmegaCountrySemanticBridge;
await identity.init();
await import('../omega_ministry_registry.js');
await import('../omega_ministry_state_provider.js');
await import('../omega_ministry_information_policy.js');
await import('../omega_ministry_decision_framework.js');
await import('../omega_ministry_state_transaction.js');
await import('../omega_ministry_interoperability_system.js');
// Production boot loads the authoritative resource catalog before market discovery.
// This Node test supplies only the same checked-in JSON files, not invented prices.
const nativeFetch=globalThis.fetch;
globalThis.fetch=async function resourceCatalogTestFetch(input,init){
  const raw=String(typeof input==='string'?input:input?.url||input);
  const file=raw.split('?')[0];
  if(file==='resources.json'||file==='resources_2.json'){
    const data=JSON.parse(fs.readFileSync(new URL('../'+file,import.meta.url),'utf8'));
    return {ok:true,status:200,json:async()=>data};
  }
  if(typeof nativeFetch==='function')return nativeFetch(input,init);
  throw new Error('UNSUPPORTED_TEST_FETCH:'+file);
};
await import('../resource_ministry_engine.js');
await globalThis.ResourceMinistryEngine?._initializationPromise;
globalThis.fetch=nativeFetch;
assert.equal(globalThis.ResourceMinistryEngine?.isReady,true,JSON.stringify(globalThis.ResourceMinistryEngine?.getDataLoadReport?.()));
globalThis.OmegaResourceIndustrialCatalogData=JSON.parse(fs.readFileSync(new URL('../resource_industrial_catalog_v1.json',import.meta.url),'utf8'));
globalThis.OmegaResourceStrategicPolicyRules=JSON.parse(fs.readFileSync(new URL('../resource_strategic_policy_rules_v1.json',import.meta.url),'utf8'));
await import('../omega_resource_strategic_policy_runtime_v1.js');
await import('../omega_global_market_system.js');
const policy=globalThis.Omega?.ResourceStrategicPolicyRuntime||globalThis.OmegaResourceStrategicPolicyRuntime;
const policyDiagnostics=policy.diagnostics();
assert.equal(policyDiagnostics.handlersReady,true,JSON.stringify(policyDiagnostics));
assert.equal(policyDiagnostics.handlerErrors.length,0,JSON.stringify(policyDiagnostics.handlerErrors));
const embargo=policy.declareEmbargo('BDG',{targetCountryId:'SAU',resourceId:'crude_oil',direction:'IMPORT',policyId:'MARKET-EMBARGO-TEST'});
assert.equal(embargo.accepted,true,JSON.stringify(embargo));
const market=globalThis.OmegaGlobalMarket;
const blockedBooks=market.rebuild();
assert.equal(blockedBooks.crude_oil.clearing.status,'NO_CROSS');
assert.equal(blockedBooks.crude_oil.clearing.matchedQuantity,0);
assert.equal(market.suppliers('crude_oil',1,'BDG').some(x=>x.countryId==='SAU'),false,'an embargoed seller must not appear in eligible suppliers');
assert.equal(policy.liftEmbargo('BDG',{policyId:'MARKET-EMBARGO-TEST'}).accepted,true);
const blockade=policy.declareBlockade('BDG',{targetCountryId:'SAU',resourceId:'crude_oil',modes:['ship'],policyId:'MARKET-BLOCKADE-TEST'});
assert.equal(blockade.accepted,true,JSON.stringify(blockade));
const blockedByNavalBlockade=market.rebuild();
assert.equal(blockedByNavalBlockade.crude_oil.clearing.matchedQuantity,0);
assert.equal(blockedByNavalBlockade.crude_oil.clearing.blockedTradePairs.some(x=>x.reason==='RESOURCE_ROUTE_BLOCKADE_ACTIVE'),true);
assert.equal(market.suppliers('crude_oil',1,'BDG').some(x=>x.countryId==='SAU'),false,'a blockaded seller must not appear in eligible suppliers');
assert.equal(policy.liftBlockade('BDG',{policyId:'MARKET-BLOCKADE-TEST'}).accepted,true);
const domesticOnly=policy.setSupplyDirective('SAU',{directive:'DOMESTIC_ONLY',resourceId:'crude_oil',
  policyId:'MARKET-DOMESTIC-ONLY-TEST',reason:'Domestic supply shortage'});
assert.equal(domesticOnly.accepted,true,JSON.stringify(domesticOnly));
const stateRestrictedBooks=market.rebuild();
assert.equal(stateRestrictedBooks.crude_oil.clearing.matchedQuantity,0,
  'state domestic-only instruction must prevent an otherwise price-eligible cross-border market match');
assert.equal(stateRestrictedBooks.crude_oil.clearing.blockedTradePairs.some(x=>
  x.reason==='STATE_DIRECTIVE_DOMESTIC_ONLY'),true);
assert.equal(market.suppliers('crude_oil',1,'BDG').some(x=>x.countryId==='SAU'),false,
  'state-restricted exports must not appear in the eligible supplier list');
assert.equal(policy.liftSupplyDirective('SAU',{policyId:'MARKET-DOMESTIC-ONLY-TEST'}).accepted,true);
const books=market.rebuild();
assert(books.crude_oil);
const crossBorderSteelBid=market.bestCrossBorderBid('SAU','steel');
assert.equal(crossBorderSteelBid.countryId,'BDG');
assert.equal(crossBorderSteelBid.priceUsd,120);
assert.equal(market.localPriceFromUsd('SAU',120),120);
const q=market.quote('crude_oil');
assert.equal(q.status,'CLEARED');
assert.equal(q.matchedQuantity,100);
assert.equal(q.clearingPriceUsd,100);
assert.equal(market.localPrice('BDG','crude_oil'),100);
assert.equal(books.crude_oil.clearing.productType,'RAW_RESOURCE');
const steelBook=books.steel;
assert.ok(steelBook,'factory output commodity must have its own market book');
assert.equal(steelBook.clearing.productType,'FACTORY_PRODUCT');
assert.equal(steelBook.clearing.productRole,'PRIMARY_OUTPUT');
assert.equal(steelBook.clearing.status,'CLEARED');
assert.equal(steelBook.clearing.matchedQuantity,30);
assert.equal(steelBook.clearing.settlementAuthority,'PRICE_DISCOVERY_ONLY');
assert.equal(steelBook.orders.asks.find(row=>!row.referenceOnly)?.productType,'FACTORY_PRODUCT');
assert.equal(market.describeProduct('crude_oil').productType,'RAW_RESOURCE');
assert.equal(market.describeProduct('steel').productType,'FACTORY_PRODUCT');
assert.equal(market.describeProduct('steel').productRole,'PRIMARY_OUTPUT');
assert.ok(market.productCatalog().some(row=>row.productType==='FACTORY_PRODUCT'&&row.id==='STEEL'),
  'the canonical factory recipe output catalog must expose factory products without adding new resource IDs');
const lanes=market.marketLanes();
assert.ok(lanes.rawResources.some(row=>row.id==='crude_oil'));
assert.ok(lanes.factoryProducts.some(row=>row.id==='STEEL'));
assert.equal(lanes.summary.activeFactoryProductCount,lanes.factoryProducts.length);

// NPC raw-resource surplus is published as a recurring offer with the exact source price provenance.
const npcSurplusPublication=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'crude_oil',productionPerDay:40,demandPerDay:10
}]);
assert.equal(npcSurplusPublication.accepted,true,JSON.stringify(npcSurplusPublication));
assert.equal(npcSurplusPublication.publishedOfferCount,1);
const npcOffer=globalThis.Game.state.trade.SAU.offerBook.find(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='crude_oil');
assert.ok(npcOffer,'NPC surplus must be stored in the same offer book used by the Global Market');
assert.equal(npcOffer.quantity,900,'30 tons/barrels per day are published as a 30-day recurring supply lot');
assert.equal(npcOffer.baselineUnitPriceUsd,95.3);
assert.equal(npcOffer.priceProvenance,'OBSERVED_BENCHMARK');
assert.equal(npcOffer.priceAuthority,'OBSERVED_MARKET_BENCHMARK');
assert.equal(npcOffer.referenceOnly,false);

// Contracted seller volume is removed before residual structural surplus is listed.
// 600 units over 30 days reserves 20/day from the 30/day surplus, leaving only
// 10/day (300 units) available to the general market.
globalThis.Game.state.trade.SAU.bilateralContracts=[{
  agreementId:'BTA-SAU-BDG-CRUDE-01',role:'SELLER',sellerCountryId:'SAU',
  partnerCountryId:'BDG',resourceId:'crude_oil',quantityPerDelivery:600,
  intervalDays:30,status:'ACTIVE'
}];
const residualSurplus=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'crude_oil',productionPerDay:40,demandPerDay:10
}]);
assert.equal(residualSurplus.publishedOfferCount,1);
const residualOffer=globalThis.Game.state.trade.SAU.offerBook.find(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='crude_oil');
assert.equal(residualOffer.quantity,300,
  'only the uncommitted 10 units/day may be published; 20 units/day are already under contract');

// When a contract reserves the complete 30/day surplus, the commodity must not
// appear again as an additional executable structural market offer.
globalThis.Game.state.trade.SAU.bilateralContracts[0].quantityPerDelivery=900;
const fullyCommittedSurplus=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'crude_oil',productionPerDay:40,demandPerDay:10
}]);
assert.equal(fullyCommittedSurplus.publishedOfferCount,0);
assert.equal(globalThis.Game.state.trade.SAU.offerBook.some(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='crude_oil'),false,
  'fully contracted export supply must not be listed again on the market');

// Restore the uncontracted baseline for the existing shared-market assertions.
globalThis.Game.state.trade.SAU.bilateralContracts=[];
market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'crude_oil',productionPerDay:40,demandPerDay:10
}]);
const npcOfferBooks=market.rebuild();
assert.ok(npcOfferBooks.crude_oil.orders.asks.some(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.countryId===npcOffer.countryId&&row.quantity===900),
  'Player market discovery must include the NPC country surplus listing: '+JSON.stringify({
    asks:npcOfferBooks.crude_oil.orders.asks,
    diagnostics:market.diagnostics(),
    stateOfferBook:globalThis.Game.state.trade.SAU.offerBook
  }));
const removedNpcSurplus=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'crude_oil',productionPerDay:10,demandPerDay:10
}]);
assert.equal(removedNpcSurplus.publishedOfferCount,0);
assert.equal(globalThis.Game.state.trade.SAU.offerBook.some(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='crude_oil'),false,
  'a country must withdraw its own stale surplus listing when its structural surplus disappears');
assert.equal(globalThis.Game.state.trade.SAU.offerBook.some(row=>row.offerId==='ASK-1'),true,
  'NPC offer refresh must preserve unrelated existing seller offers');

// Finished factory goods use the same shared order book and an existing settled-price reference.
globalThis.Game.state.simulation.session={playerCountryId:'BDG'};
globalThis.Game.state.trade.BDG.settlementPriceIndex={
  steel:{weightedAveragePriceUsd:125,sampleCount:12,lastSettlementId:'SETTLED-STEEL-12',
    lastSettlementTurn:1,windowSize:20}
};
const npcFactoryPublication=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'steel',productionPerDay:40,demandPerDay:10
}]);
assert.equal(npcFactoryPublication.accepted,true,JSON.stringify(npcFactoryPublication));
assert.equal(npcFactoryPublication.publishedOfferCount,1);
const npcFactoryOffer=globalThis.Game.state.trade.SAU.offerBook.find(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='steel');
assert.ok(npcFactoryOffer,'aggregate factory output must be published as a finished-good market offer');
assert.equal(npcFactoryOffer.quantity,900);
assert.equal(npcFactoryOffer.baselineUnitPriceUsd,125);
assert.equal(npcFactoryOffer.productType,'FACTORY_PRODUCT');
assert.equal(npcFactoryOffer.offerType,'RECURRING_FACTORY_PRODUCT_SUPPLY');
assert.equal(npcFactoryOffer.referenceOnly,false);
const npcFactoryBooks=market.rebuild();
assert.ok(npcFactoryBooks.steel.orders.asks.some(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.countryId===npcFactoryOffer.countryId&&row.quantity===900),
  "the player's shared market view must include aggregate NPC factory-product surplus: "+JSON.stringify({
    npcFactoryOffer, asks:npcFactoryBooks.steel.orders.asks,
    stateOfferBook:globalThis.Game.state.trade.SAU.offerBook,
    marketDiagnostics:market.diagnostics()
  }));
const removedFactorySurplus=market.publishStructuralSurplusOffers('SAU',[{
  resourceId:'steel',productionPerDay:10,demandPerDay:10
}]);
assert.equal(removedFactorySurplus.publishedOfferCount,0);
assert.equal(globalThis.Game.state.trade.SAU.offerBook.some(row=>
  row.source==='OMEGA_STRUCTURAL_RESOURCE_SURPLUS'&&row.resourceId==='steel'),false,
  'finished-good listings must be withdrawn when structural surplus disappears');
globalThis.Game.state.simulation.session={playerCountryId:'BDG'};

// Private company supply must be attributed to exact owner batches and available warehouse stock.
globalThis.OmegaPrivateEnterpriseLifecycleV1={
  companyIds:['AURORA_INDUSTRIAL_GROUP','MERIDIAN_ENGINEERING_GROUP'],
  companyNames:{AURORA_INDUSTRIAL_GROUP:'Aurora Industrial Group',
    MERIDIAN_ENGINEERING_GROUP:'Meridian Engineering Group'}
};
globalThis.Game.state.resource.SAU.batches=[{
  batchId:'SAU-PRIVATE-CRUDE-MARKET-1',resourceId:'crude_oil',quantity:150,remainingQuantity:150,
  stage:'RAW_EXTRACTED',status:'AVAILABLE',ownerCompanyId:'AURORA_INDUSTRIAL_GROUP',
  operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',ownerAttributionStatus:'EXPLICIT_ASSET_OWNER',
  sourceFactoryId:'SAU-PRIVATE-OIL-FAC-1'
},{
  batchId:'SAU-UNKNOWN-CRUDE-MARKET-1',resourceId:'crude_oil',quantity:900,remainingQuantity:900,
  stage:'RAW_EXTRACTED',status:'AVAILABLE',ownerCompanyId:'MERIDIAN_ENGINEERING_GROUP',
  operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',ownerAttributionStatus:'UNKNOWN_SOURCE',
  sourceFactoryId:'SAU-UNKNOWN-OIL-FAC'
}];
globalThis.Game.state.resource.SAU.inventoryLots={
  'SAU-PRIVATE-CRUDE-MARKET-1':{batchId:'SAU-PRIVATE-CRUDE-MARKET-1',resourceId:'crude_oil',
    quantity:150,remainingQuantity:150,status:'AVAILABLE'},
  'SAU-UNKNOWN-CRUDE-MARKET-1':{batchId:'SAU-UNKNOWN-CRUDE-MARKET-1',resourceId:'crude_oil',
    quantity:900,remainingQuantity:900,status:'AVAILABLE'}
};
globalThis.Game.state.resource.SAU.warehouse={
  availableByResource:{crude_oil:150},reservedByResource:{crude_oil:10}
};
globalThis.Game.state.resource.SAU.processedWarehouse={availableByResource:{},reservedByResource:{}};
globalThis.Game.state.economy.SAU={
  privateEnterpriseLifecycle:{companyStatuses:{AURORA_INDUSTRIAL_GROUP:'ACTIVE',
    MERIDIAN_ENGINEERING_GROUP:'ACTIVE'}}
};
const exactPrivateSupplier=market.privateCompanySuppliers('crude_oil',100,'BDG',
  'AURORA_INDUSTRIAL_GROUP','SAU');
assert.equal(exactPrivateSupplier.length,1);
assert.equal(exactPrivateSupplier[0].companyId,'AURORA_INDUSTRIAL_GROUP');
assert.equal(exactPrivateSupplier[0].available,140,'reserved warehouse stock must not be offerable');
assert.deepEqual(exactPrivateSupplier[0].sourceBatchIds,['SAU-PRIVATE-CRUDE-MARKET-1']);
assert.deepEqual(exactPrivateSupplier[0].sourceFactoryIds,['SAU-PRIVATE-OIL-FAC-1']);
assert.equal(market.privateCompanySuppliers('crude_oil',145,'BDG','AURORA_INDUSTRIAL_GROUP','SAU').length,0,
  'a private supplier cannot offer more than its verified available quantity');
globalThis.Game.state.resource.SAU.industrialNetwork={shipments:[{
  shipmentId:'IN-TRANSIT-PRIVATE-1',batchId:'SAU-PRIVATE-CRUDE-MARKET-1',
  resourceId:'crude_oil',quantity:20,status:'IN_TRANSIT'
}]};
assert.equal(market.privateCompanySuppliers('crude_oil',131,'BDG','AURORA_INDUSTRIAL_GROUP','SAU').length,0,
  'stock already in transit cannot be promised again');
globalThis.Game.state.resource.SAU.industrialNetwork.shipments=[];
globalThis.Game.state.economy.SAU.privateEnterpriseLifecycle.companyStatuses.AURORA_INDUSTRIAL_GROUP='CLOSED';
assert.equal(market.privateCompanySuppliers('crude_oil',1,'BDG','AURORA_INDUSTRIAL_GROUP','SAU').length,0,
  'closed companies cannot publish supplier stock');
globalThis.Game.state.economy.SAU.privateEnterpriseLifecycle.companyStatuses.AURORA_INDUSTRIAL_GROUP='ACTIVE';
// Multiple private owners share one aggregate warehouse ceiling; the same free stock
// cannot be advertised independently by each company.
globalThis.Game.state.resource.SAU.batches.push({
  batchId:'SAU-MERIDIAN-CRUDE-MARKET-2',resourceId:'crude_oil',
  quantity:100,remainingQuantity:100,stage:'RAW_EXTRACTED',status:'AVAILABLE',
  ownerCompanyId:'MERIDIAN_ENGINEERING_GROUP',operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',
  ownerAttributionStatus:'EXPLICIT_ASSET_OWNER',sourceFactoryId:'SAU-MERIDIAN-OIL-FAC-2'
});
globalThis.Game.state.resource.SAU.inventoryLots['SAU-MERIDIAN-CRUDE-MARKET-2']={
  batchId:'SAU-MERIDIAN-CRUDE-MARKET-2',resourceId:'crude_oil',
  quantity:100,remainingQuantity:100,status:'AVAILABLE'
};
globalThis.Game.state.resource.SAU.warehouse.availableByResource.crude_oil=150;
globalThis.Game.state.resource.SAU.warehouse.reservedByResource.crude_oil=0;
const allPrivateSuppliers=market.privateCompanySuppliers('crude_oil',1,'BDG',null,'SAU');
assert.equal(allPrivateSuppliers.length,2);
assert.equal(allPrivateSuppliers.reduce((sum,row)=>sum+Math.round(row.available*1e6),0),150000000,
  'all private suppliers together must not exceed the 150-unit warehouse free balance');
assert.equal(allPrivateSuppliers.find(row=>row.companyId==='AURORA_INDUSTRIAL_GROUP').available,90);
assert.equal(allPrivateSuppliers.find(row=>row.companyId==='MERIDIAN_ENGINEERING_GROUP').available,60);

// Removing the actual seller offer leaves only inventory-derived reference liquidity.
// It must inform the quote but must not count as an executable market trade.
globalThis.Game.state.trade.SAU.offerBook={};
const referenceOnlyBooks=market.rebuild();
const referenceOnly=referenceOnlyBooks.crude_oil.clearing;
assert(referenceOnly.microstructure.referenceAskCount>0,'inventory-derived reference liquidity should remain visible');
assert.equal(referenceOnly.matchedQuantity,0,'reference-only ask must never fill a buyer order');
assert.equal(referenceOnly.clearingPriceUsd,null,'reference-only liquidity must not publish an executed clearing price');
assert.notEqual(referenceOnly.status,'CLEARED');
assert.equal(referenceOnly.priceDiscovery,'REFERENCE_ONLY','a reference quote is not a negotiation range with an executable ask');
assert.equal(referenceOnly.bestAskUsd,null,'reference ask must not be presented as executable best ask');
assert.equal(referenceOnly.askDepth,0);
assert.equal(referenceOnly.referenceAskDepth>0,true);
assert.equal(referenceOnly.matches.some(x=>x.referenceLiquidity),false);
// A player may publish an explicit seller ask for a canonical factory product.
 // The quote is executable game-market intent, not a claim about an observed real-world price.
 globalThis.Game.state.simulation.session={playerCountryId:'BDG'};
 const sellerAsk=market.setSellerAskingPrice('BDG','steel',111.5,{requestId:'PLAYER-ASK-STEEL-001'});
 assert.equal(sellerAsk.accepted,true,JSON.stringify(sellerAsk));
 assert.equal(sellerAsk.authority,'PLAYER_AUTHORIZED_SELLER_ASK');
 assert.equal(globalThis.Game.state.trade.BDG.marketPriceMeta.steel.priceProvenance,'PLAYER_AUTHORIZED');
 assert.equal(sellerAsk.executable,true);
 assert.equal(globalThis.Game.state.trade.BDG.marketPrice.steel,111.5);
 assert.equal(globalThis.Game.state.trade.BDG.marketPriceMeta.steel.authority,'PLAYER_AUTHORIZED_SELLER_ASK');
 const repeatedSellerAsk=market.setSellerAskingPrice('BDG','steel',111.5,{requestId:'PLAYER-ASK-STEEL-001'});
 assert.equal(repeatedSellerAsk.accepted,true,JSON.stringify(repeatedSellerAsk));
 assert.equal(repeatedSellerAsk.duplicate,true,'identical seller ask retries must be idempotent');
 const wrongCountryAsk=market.setSellerAskingPrice('SAU','steel',110,{requestId:'PLAYER-ASK-STEEL-FOREIGN'});
 assert.equal(wrongCountryAsk.accepted,false);
 assert.equal(wrongCountryAsk.reason,'PLAYER_COUNTRY_SCOPE_VIOLATION',
   'a player cannot publish a seller ask into another country state');

// Canonical Forex simulation rates are the authoritative fallback when legacy
// Finance exchange_rate_usd fields are absent. Both sides must remain executable.
// Deliberately omit per-country Finance currency snapshots. The canonical
// Forex profile registry remains the authority for both currency identity and rate.
// Remove the legacy misspelled buyer identity before this focused FX test.
// The earlier policy scenarios intentionally retain their original fixture keys.
for(const domain of ['finance','economy','resource','trade','foreign']){
  if(globalThis.Game.state[domain])delete globalThis.Game.state[domain].BDG;
}
globalThis.Game.state.finance.BGD={};
globalThis.Game.state.finance.SAU={};
globalThis.Game.state.economy.BGD={};
globalThis.Game.state.economy.SAU={};
globalThis.Game.state.trade.BGD={importRequests:[]};
globalThis.Game.state.trade.SAU=globalThis.Game.state.trade.SAU||{offerBook:[]};
globalThis.OmegaForexMonetaryEngine={
  getCountryQuotes(mode){
    assert.equal(mode,'SIMULATION');
    return[
      {countryCode:'BD',iso3:'BGD',currencyCode:'BDT',localPerUsd:77},
      {countryCode:'SA',iso3:'SAU',currencyCode:'SAR',localPerUsd:3.75}
    ];
  },
  getProfiles(){return[
    {countryCode:'BD',iso3:'BGD',currencyCode:'BDT'},
    {countryCode:'SA',iso3:'SAU',currencyCode:'SAR'}
  ];},
  getCurrencyCode(profile){return profile.currencyCode;},
  getRate(code,mode){
    assert.equal(mode,'SIMULATION');
    return ({BDT:77,SAR:3.75,USD:1})[String(code||'').toUpperCase()]??null;
  }
};
globalThis.Game.state.trade.BGD.importRequests=[{
  requestId:'FOREX-RATE-FALLBACK-BID',resourceId:'crude_oil',
  quantity:100,unitPrice:2566.666667,status:'SENT'
}];
globalThis.Game.state.trade.SAU.offerBook=[{
  offerId:'FOREX-RATE-FALLBACK-ASK',resourceId:'crude_oil',
  quantity:500,unitPrice:100,status:'ACTIVE'
}];
const forexFallbackBooks=market.rebuild();
const forexFallbackQuote=market.quote('crude_oil');
assert.equal(forexFallbackBooks.crude_oil.orders.bids[0]?.priceUsd,33.33333333766234,JSON.stringify({
  countryIds:Object.keys(globalThis.Game.state.trade),
  buyerRequests:globalThis.Game.state.trade.BGD?.importRequests,
  financeKeys:Object.keys(globalThis.Game.state.finance||{}),
  buyerFinance:globalThis.Game.state.finance?.BDG,
  forexQuotes:globalThis.OmegaForexMonetaryEngine.getCountryQuotes('SIMULATION'),
  marketOrders:forexFallbackBooks.crude_oil?.orders||null
}));
assert.equal(forexFallbackBooks.crude_oil.orders.asks.find(row=>!row.referenceOnly)?.priceUsd,100/3.75);
assert.equal(forexFallbackQuote.status,'CLEARED',JSON.stringify({forexFallbackBooks,forexFallbackQuote}));
assert.equal(forexFallbackQuote.matchedQuantity,100);
assert.equal(forexFallbackQuote.matches.some(row=>row.buyerCountryId==='BD'&&row.sellerCountryId==='SA'&&row.quantity===100),true);
delete globalThis.OmegaForexMonetaryEngine;

// Company market research is an information request, not a fabricated buy order.
// It must be accepted even when the requested resource has no current executable quote.
const requestsBefore=globalThis.Game.state.trade.BGD.importRequests.length;
const ironQuoteWithoutOrders=market.quote('iron_ore');
assert.notEqual(ironQuoteWithoutOrders.status,'CLEARED',
  'this scenario deliberately has no current executable iron-ore market clearing');
const companyResearchPayload={
  requestId:'COMPANY-RESEARCH-NO-MARKET-DATA-001',
  companyId:'AURORA_INDUSTRIAL_GROUP',
  companyName:'Aurora Industrial Group',
  factoryType:'STEEL_WORKS',
  factoryCount:1,
  outputResources:['steel'],
  inputResources:['iron_ore'],
  outputRequirements:[{
    resourceId:'steel',projectedProduction30Day:900,
    unmetDomesticDemand30Day:null,globalUnmatchedBuyOrderDepth:null,
    globalUnmatchedSellOfferDepth:null,
    domesticDemandEvidenceStatus:'UNOBSERVED',
    internationalMarketEvidenceStatus:'UNOBSERVED_OR_STALE'
  }],
  inputRequirements:[{
    resourceId:'iron_ore',requiredQuantity30Day:120,
    domesticUncommittedAvailable:20,expectedImportQuantity:100,
    matchedRawMaterialExportsFromCountry:null,
    demandEvidenceStatus:'UNOBSERVED',
    internationalMarketEvidenceStatus:'UNOBSERVED_OR_STALE',
    sourcingDecision:'DOMESTIC_PLUS_IMPORTED_INPUTS'
  }],
  plannedDailyCapacity:30,
  marketScopes:['DOMESTIC','INTERNATIONAL'],
  analysisHorizonDays:30,
  requestPurpose:'Assess demand, domestic input sourcing and international opportunity.'
};
const researchSubmission=market.requestCompanyResearch('BGD',companyResearchPayload);
assert.equal(researchSubmission.accepted,true,JSON.stringify(researchSubmission));
assert.equal(researchSubmission.request.status,'QUEUED');
assert.equal(researchSubmission.request.responseStatus,'AWAITING_MARKET_EVIDENCE');
assert.equal(researchSubmission.request.marketScopes.includes('DOMESTIC'),true);
assert.equal(researchSubmission.request.marketScopes.includes('INTERNATIONAL'),true);
assert.equal(researchSubmission.request.inputRequirements[0].requiredQuantity30Day,120);
assert.equal(researchSubmission.request.inputRequirements[0].expectedImportQuantity,100);
assert.equal(researchSubmission.request.outputRequirements[0].projectedProduction30Day,900);
assert.equal(researchSubmission.request.outputRequirements[0].unmetDomesticDemand30Day,null,
  'unknown demand must survive queue normalization without becoming zero');
assert.equal(globalThis.Game.state.trade.BGD.importRequests.length,requestsBefore,
  'research submission must not create an import trade order');
const repeatedResearchSubmission=market.requestCompanyResearch('BGD',companyResearchPayload);
assert.equal(repeatedResearchSubmission.accepted,true,JSON.stringify(repeatedResearchSubmission));
assert.equal(repeatedResearchSubmission.duplicate,true,'the same research request must be idempotent');
assert.equal(market.getCompanyResearchRequests('BGD','AURORA_INDUSTRIAL_GROUP').length,1);
assert.equal(globalThis.Game.state.trade.BGD.importRequests.length,requestsBefore);


// Exercise bounded preparation with a small real-country roster beyond the two
// transaction examples above; these rows carry no orders or stock and cannot affect clearing.
for(const countryId of ['USA','CHN','IND','JPN','GBR','DEU','FRA','BRA']){
  globalThis.Game.state.resource[countryId] ||= {};
  globalThis.Game.state.trade[countryId] ||= {};
}
// This legacy stock-only NPC identity must not be promoted into daily live market
// discovery: the country has no current posted trade order and is not being simulated.
const nonPlayerOnlyResourceId='NPC_STOCK_ONLY_NOT_LIVE';
globalThis.Game.state.resource.SAU.inventory[nonPlayerOnlyResourceId]=321;
const refreshTurn=Number(globalThis.Game.state.simulation.turn||0)+1;
globalThis.Game.state.simulation.turn=refreshTurn;
const refreshPlayerCountryId=identity.resolveCountry('BGD')?.id||'BGD';
globalThis.Game.state.simulation.session={playerCountryId:refreshPlayerCountryId};
const nativeMarketSetTimeout=globalThis.setTimeout;
const marketPerformance=globalThis.performance;
const originalMarketPerformanceNow=Object.getOwnPropertyDescriptor(marketPerformance,'now');
let marketPerformanceNow=0,marketRefreshYieldCount=0;
try{
  Object.defineProperty(marketPerformance,'now',{configurable:true,value:()=>++marketPerformanceNow});
}catch(_){}
globalThis.setTimeout=function marketRefreshYieldProbe(callback,delay,...args){
  if(Number(delay)===0)marketRefreshYieldCount++;
  return nativeMarketSetTimeout(callback,delay,...args);
};
let countryRefresh;
try{
  const pendingRefresh=market.rebuildCountry(refreshPlayerCountryId);
  assert.equal(typeof pendingRefresh?.then,'function',
    'the committed-day market refresh must be asynchronous and yield instead of blocking all ministries');
  countryRefresh=await pendingRefresh;
}finally{
  globalThis.setTimeout=nativeMarketSetTimeout;
  try{
    if(originalMarketPerformanceNow)Object.defineProperty(marketPerformance,'now',originalMarketPerformanceNow);
    else delete marketPerformance.now;
  }catch(_){}
}
assert.equal(countryRefresh.status,'COMPLETED',JSON.stringify(countryRefresh));
assert.equal(countryRefresh.turn,refreshTurn);
assert.ok(countryRefresh.refresh?.countryCount>=2,JSON.stringify(countryRefresh.refresh));
assert.ok(countryRefresh.refresh?.resourceCount>0,JSON.stringify(countryRefresh.refresh));
assert.ok(countryRefresh.refresh?.yieldCount>0,JSON.stringify(countryRefresh.refresh));
assert.ok(countryRefresh.refresh?.snapshotYieldCount>0,
  'canonical country/domain snapshot preparation must yield before order-book collection');
assert.equal(countryRefresh.refresh?.resourceDiscoveryCountryCount,1,
  'daily resource discovery must touch only the selected country plus the canonical catalog');
assert.equal(countryRefresh.refresh?.marketScope,'PLAYER_COUNTRY_STOCK_PLUS_GLOBAL_ORDERS');
assert.equal(countryRefresh.refresh?.stockCountriesScanned,1,
  'daily indicative stock scanning must be limited to the selected player country');
assert.equal(countryRefresh.refresh?.nonPlayerStockCountriesSkipped,countryRefresh.refresh?.countryCount-1,
  'all non-player baseline stock buckets must be skipped while their posted trade orders remain indexed');
assert.equal(market.quote(nonPlayerOnlyResourceId).status,'UNAVAILABLE',
  'a stock-only NPC baseline identity must not be exposed as daily live market liquidity');
assert.ok(countryRefresh.refresh?.snapshotDurationMs>=0,JSON.stringify(countryRefresh.refresh));
assert.ok(countryRefresh.refresh?.resourceDiscoveryDurationMs>=0,JSON.stringify(countryRefresh.refresh));
assert.ok(marketRefreshYieldCount>0,'the market refresh must yield control to the browser between workload slices');
assert.equal(market.diagnostics().lastCountryRefresh?.scheduler,'COOPERATIVE_MAIN_THREAD_SLICES');
const committedBooks=globalThis.__OmegaMarketBooks;
// Add multiple commodity offer rows so the daily index visits each country offer book once.
globalThis.Game.state.trade=globalThis.Game.state.trade||{};
globalThis.Game.state.finance=globalThis.Game.state.finance||{};
globalThis.Game.state.economy=globalThis.Game.state.economy||{};
const loadTestCountryId=refreshPlayerCountryId;
const tradeCountryKey=Object.keys(globalThis.Game.state.trade).find(key=>
  Array.isArray(globalThis.Game.state.trade[key]?.companyMarketResearchRequests)&&
  globalThis.Game.state.trade[key].companyMarketResearchRequests.some(row=>String(row?.companyId||'').toUpperCase()==='AURORA_INDUSTRIAL_GROUP'))||
  Object.keys(globalThis.Game.state.trade).find(key=>identity.resolveCountry(key)?.id===refreshPlayerCountryId)||'BGD';
const tradeCountry=globalThis.Game.state.trade[tradeCountryKey]||
  (globalThis.Game.state.trade[tradeCountryKey]={});
const matchingFinanceKey=Object.keys(globalThis.Game.state.finance).find(key=>identity.resolveCountry(key)?.id===refreshPlayerCountryId)||tradeCountryKey;
const matchingEconomyKey=Object.keys(globalThis.Game.state.economy).find(key=>identity.resolveCountry(key)?.id===refreshPlayerCountryId)||tradeCountryKey;
globalThis.Game.state.finance[matchingFinanceKey]={
  ...(globalThis.Game.state.finance[matchingFinanceKey]||{}),currencyCode:'USD'
};
globalThis.Game.state.economy[matchingEconomyKey]={
  ...(globalThis.Game.state.economy[matchingEconomyKey]||{}),currency_code:'USD',exchange_rate_usd:1
};
const existing=tradeCountry.offerBook||{};
const priorRows=Array.isArray(existing)?existing.slice():Object.entries(existing).flatMap(([key,value])=>{
  if(Array.isArray(value))return value.map(row=>({...row,resourceId:row?.resourceId||key}));
  return value&&typeof value==='object'?[{...value,resourceId:value.resourceId||key}]:[];
});
const syntheticProductIds=Array.from({length:12},(_,index)=>'TURN_LOAD_TEST_'+String(index).padStart(2,'0'));
const sourceRows=syntheticProductIds.map((resourceId,index)=>({
  offerId:'INDEX-ONCE-'+loadTestCountryId+'-'+index,resourceId,quantity:100+index,
  unitPrice:10+index,priceAuthority:'PLAYER_AUTHORIZED_SELLER_ASK',
  priceProvenance:'PLAYER_AUTHORIZED',source:'TURN_INDEX_REGRESSION'
}));
tradeCountry.offerBook=priorRows.concat(sourceRows);
const expectedMarketOfferRows=Object.values(globalThis.Game.state.trade).reduce((total,country)=>{
  const offers=country?.offerBook;
  if(Array.isArray(offers))return total+offers.length;
  if(!offers||typeof offers!=='object')return total;
  return total+Object.values(offers).reduce((count,value)=>
    count+(Array.isArray(value)?value.length:(value&&typeof value==='object'?1:0)),0);
},0);
const secondRefreshTurn=refreshTurn+1;
globalThis.Game.state.simulation.turn=secondRefreshTurn;
const secondDayTask=market.rebuildCountry(refreshPlayerCountryId);
assert.equal(typeof secondDayTask?.then,'function');
assert.equal(market.rebuild(),committedBooks,
  'a synchronous ministry/UI market read must keep the last committed snapshot while a new day refresh is in flight');
const [secondDayRefresh,concurrentSecondDayRefresh]=await Promise.all([
  secondDayTask,market.rebuildCountry(refreshPlayerCountryId)
]);
assert.equal(secondDayRefresh.status,'COMPLETED',JSON.stringify(secondDayRefresh));
assert.equal(secondDayRefresh.turn,secondRefreshTurn);
assert.deepEqual(concurrentSecondDayRefresh,secondDayRefresh,
  'concurrent day refresh requests must share one committed market build');
assert.ok(secondDayRefresh.refresh?.yieldCount>0,JSON.stringify(secondDayRefresh.refresh));
assert.equal(secondDayRefresh.refresh?.resourceDiscoveryCountryCount,1);
assert.equal(secondDayRefresh.refresh?.stockCountriesScanned,1);
assert.equal(secondDayRefresh.refresh?.nonPlayerStockCountriesSkipped,secondDayRefresh.refresh?.countryCount-1);
assert.equal(secondDayRefresh.refresh?.countriesScanned,secondDayRefresh.refresh?.countryCount,
  'the cooperative index scans each country once for the whole global market');
assert.ok(secondDayRefresh.refresh?.orderRowCacheHits>0,
  'unchanged country order books reuse normalized bid/offer objects');
assert.ok(secondDayRefresh.refresh?.orderRowCacheBuilds>0,
  'changed country order-book references rebuild their normalized index');
assert.ok(secondDayRefresh.refresh?.offerRowsScanned<expectedMarketOfferRows,
  'unchanged seller offers are not rescanned or reconverted on every daily refresh');
assert.ok(secondDayRefresh.refresh?.indexedOrders>=syntheticProductIds.length,
  'offers for every discovered resource are retained in the one-pass index');
for(const productId of syntheticProductIds){
  assert.ok(market.quote(productId).bestAskUsd>0,'the index must preserve each distinct product ask: '+productId);
}
assert.equal((await market.rebuildCountry(refreshPlayerCountryId)).status,'ALREADY_UPDATED',
  'a committed day cannot rebuild or publish the same market twice');
assert.equal(market.getCompanyResearchRequests(refreshPlayerCountryId,'AURORA_INDUSTRIAL_GROUP')[0]?.status,'RESOLVED',
  'queued market research must still resolve after the cooperative refresh');

// Reconcile any country-key topology changes introduced during the preceding
// daily turn before measuring stable manual snapshot reuse.
market.rebuild();
const marketIndexBefore=market.diagnostics();
market.rebuild();
const marketIndexAfter=market.diagnostics();
assert.equal(marketIndexAfter.snapshotIndexCacheBuilds,marketIndexBefore.snapshotIndexCacheBuilds,
  'stable country/domain index sources must not trigger a complete country index rebuild');
assert.equal(marketIndexAfter.productIndexCacheBuilds,marketIndexBefore.productIndexCacheBuilds,
  'stable canonical raw/factory catalogs must reuse their product index');
assert.ok(marketIndexAfter.snapshotIndexCacheHits>marketIndexBefore.snapshotIndexCacheHits,
  'subsequent market refreshes must reuse the country/domain index');
assert.ok(marketIndexAfter.productIndexCacheHits>marketIndexBefore.productIndexCacheHits,
  'subsequent market refreshes must reuse the product catalog index');

// Snapshot cache hits must not enumerate the top-level country keys again each day.
// The first use of this new source builds its one-time index; later days reuse it by
// source identity while still reading the current mutable values inside each bucket.
const foreignDomain=globalThis.Game.state.foreign;
let foreignDomainKeyScans=0;
globalThis.Game.state.foreign=new Proxy(foreignDomain,{
  ownKeys(target){foreignDomainKeyScans++;return Reflect.ownKeys(target);}
});
const proxyWarmTurn=secondRefreshTurn+1;
globalThis.Game.state.simulation.turn=proxyWarmTurn;
const proxyWarm=await market.rebuildCountry(refreshPlayerCountryId);
assert.equal(proxyWarm.status,'COMPLETED',JSON.stringify(proxyWarm));
assert.ok(foreignDomainKeyScans>0,'a changed domain reference should build its structural index once');
foreignDomainKeyScans=0;
globalThis.Game.state.simulation.turn=proxyWarmTurn+1;
const proxyCacheHit=await market.rebuildCountry(refreshPlayerCountryId);
assert.equal(proxyCacheHit.status,'COMPLETED',JSON.stringify(proxyCacheHit));
assert.equal(foreignDomainKeyScans,0,
  'a stable domain source must not trigger a full country-key validation scan on the next game day');

// Real order, stock and factory mutations must invalidate the same-turn market
// projection once per coalesced event burst, then publish fresh executable prices.
const beforeBackgroundRefresh=market.diagnostics().backgroundRefresh;
const eventDrivenBidPrice=999999;
tradeCountry.importRequests=Array.isArray(tradeCountry.importRequests)?tradeCountry.importRequests:[];
tradeCountry.importRequests.push({
  requestId:'EVENT-DRIVEN-MARKET-BID-001',resourceId:'steel',quantity:25,
  unitPrice:eventDrivenBidPrice,status:'SENT'
});
let eventDrivenMarketUpdates=0;
const eventDrivenMarketUpdateDetails=[];
const countEventDrivenMarketUpdate=event=>{
  eventDrivenMarketUpdates+=1;
  eventDrivenMarketUpdateDetails.push(event?.detail||null);
};
globalThis.addEventListener('OMEGA_MARKET_PRICE_UPDATED',countEventDrivenMarketUpdate);
const eventDrivenInputs=[
  'OMEGA_TRADE_REQUEST_CREATED',
  'OMEGA_RESOURCE_INVENTORY_CHANGED',
  'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED'
];
for(const eventName of eventDrivenInputs){
  globalThis.dispatchEvent(new globalThis.CustomEvent(eventName,{detail:{countryId:refreshPlayerCountryId}}));
}
const eventDrivenTarget=beforeBackgroundRefresh.requestedRevision+eventDrivenInputs.length;
const eventDrivenDeadline=Date.now()+15000;
while(Date.now()<eventDrivenDeadline){
  const progress=market.diagnostics().backgroundRefresh;
  if(progress.completedRevision>=eventDrivenTarget&&!progress.inFlight&&!progress.scheduled)break;
  await new Promise(resolve=>globalThis.setTimeout(resolve,25));
}
globalThis.removeEventListener('OMEGA_MARKET_PRICE_UPDATED',countEventDrivenMarketUpdate);
const afterBackgroundRefresh=market.diagnostics().backgroundRefresh;
assert.equal(afterBackgroundRefresh.requestedRevision,eventDrivenTarget,JSON.stringify(afterBackgroundRefresh));
assert.equal(afterBackgroundRefresh.completedRevision,eventDrivenTarget,JSON.stringify(afterBackgroundRefresh));
for(const reason of eventDrivenInputs){
  assert.ok(afterBackgroundRefresh.lastReasons.includes(reason),
    'the coalesced refresh must retain the '+reason+' trigger');
}
assert.equal(afterBackgroundRefresh.lastError,null,JSON.stringify(afterBackgroundRefresh));
assert.equal(eventDrivenMarketUpdates,1,JSON.stringify({
  message:'one coalesced market-price publication should follow the order, stock and factory event burst',
  eventDrivenMarketUpdateDetails,
  diagnostics:globalThis.__omegaGlobalMarketEventDiagnostics||null,
  interopEvents:globalThis.Omega?.MinistryInteroperability?.diagnostics?.()||null
}));
assert.equal(market.quote('steel').bestBidUsd,eventDrivenBidPrice,
  'the same-day player order must affect the newly committed executable market quote');
assert.equal(market.diagnostics().refreshInFlight,false);
// A pending interaction refresh is covered by the normal daily market commit;
// it must not rebuild the same player market twice for one day.
const beforeTurnMarketRefresh=market.diagnostics().backgroundRefresh;
let turnMarketUpdates=0;
const countTurnMarketUpdate=event=>{
  if(event?.detail?.countryId===refreshPlayerCountryId)turnMarketUpdates+=1;
};
globalThis.addEventListener('OMEGA_MARKET_PRICE_UPDATED',countTurnMarketUpdate);
globalThis.Game.state.simulation.turn+=1;
globalThis.dispatchEvent(new globalThis.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',
  {detail:{countryId:refreshPlayerCountryId}}));
const coveredTurnRevision=beforeTurnMarketRefresh.requestedRevision+1;
globalThis.dispatchEvent(new globalThis.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',
  {detail:{countryId:refreshPlayerCountryId,simulationTurn:globalThis.Game.state.simulation.turn}}));
const turnRefreshDeadline=Date.now()+15000;
while(Date.now()<turnRefreshDeadline){
  const progress=market.diagnostics().backgroundRefresh;
  if(progress.completedRevision>=coveredTurnRevision&&!progress.inFlight&&!progress.scheduled)break;
  await new Promise(resolve=>globalThis.setTimeout(resolve,25));
}
await new Promise(resolve=>globalThis.setTimeout(resolve,250));
globalThis.removeEventListener('OMEGA_MARKET_PRICE_UPDATED',countTurnMarketUpdate);
const afterTurnMarketRefresh=market.diagnostics().backgroundRefresh;
assert.equal(afterTurnMarketRefresh.requestedRevision,coveredTurnRevision,JSON.stringify(afterTurnMarketRefresh));
assert.equal(afterTurnMarketRefresh.completedRevision,coveredTurnRevision,JSON.stringify(afterTurnMarketRefresh));
assert.ok(turnMarketUpdates<=1,
  'the daily committed market refresh must not publish a duplicate price event for an already-covered input refresh');
assert.equal(afterTurnMarketRefresh.scheduled,false);
assert.equal(afterTurnMarketRefresh.inFlight,false);
// Shared world supplier index: one initial build, then only the changed country/commodity row.
const supplierIndexBefore=market.diagnostics().supplierIndex;
assert.equal(supplierIndexBefore.initialized,true,'the first supplier query must initialize one shared index');
const supplierTestCountry={
  inventory:{copper:100},
  production:{copper:900},
  strategicReserve:{availableByResource:{copper:10}},
  industrialNetwork:{
    reservations:{'COPPER-RESERVATION-1':{resourceId:'copper',quantity:5,status:'RESERVED'}},
    shipments:[{shipmentId:'COPPER-SHIPMENT-1',resourceId:'copper',quantity:20,status:'IN_TRANSIT'}]
  }
};
globalThis.Game.state.resource.CAN=supplierTestCountry;
globalThis.dispatchEvent(new globalThis.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',{
  detail:{countryId:'CAN',resourceId:'copper'}
}));
const indexedCopper=market.suppliers('copper',1,null).find(row=>row.countryId==='CA');
assert.ok(indexedCopper,'an indexed live stock record must be available as a supplier: '+JSON.stringify({
  supplierIndex:market.diagnostics().supplierIndex,
  candidates:market.suppliers('copper',1,null),
  resourceCountryKeys:Object.keys(globalThis.Game.state.resource)
}));
assert.equal(indexedCopper.available,65,
  'fallback inventory stock must subtract strategic reserve, held reservations and in-transit commitments, never future production');
const supplierIndexAfterCopper=market.diagnostics().supplierIndex;
assert.equal(supplierIndexAfterCopper.builds,supplierIndexBefore.builds,
  'a country/product stock event must not rebuild the world supplier index');
assert.equal(supplierIndexAfterCopper.countriesScanned,supplierIndexBefore.countriesScanned,
  'a country/product stock event must not rescan the 197-country roster');
assert.ok(supplierIndexAfterCopper.resourceUpdates>supplierIndexBefore.resourceUpdates,
  'only the changed country/product supplier row is refreshed');
supplierTestCountry.inventory.copper=0;
globalThis.dispatchEvent(new globalThis.CustomEvent('OMEGA_RESOURCE_INVENTORY_CHANGED',{
  detail:{countryId:'CAN',resourceId:'copper'}
}));
assert.equal(market.suppliers('copper',1,null).some(row=>row.countryId==='CA'),false,
  'a supplier must disappear as soon as its only available stock is exhausted');

// Unit-aware reference pricing: raw prices are USD per canonical physical unit;
// a recipe quote remains explicitly estimated and cannot become an executable ask.
market.rebuild();
const crudeReference=market.quote('crude_oil');
assert.equal(crudeReference.referencePrice,95.3);
assert.equal(crudeReference.referenceNumeraire,'USD');
assert.equal(crudeReference.referencePriceProvenance,'OBSERVED_BENCHMARK');
assert.equal(crudeReference.referenceUnit,'barrels_per_day');
const goldReference=market.quote('gold');
assert.equal(goldReference.referencePrice,3821);
assert.equal(goldReference.referenceUnit,'troy_ounces');
const steelReference=market.quote('steel');
assert.ok(steelReference.referencePrice>0,'steel should receive a recipe-input-cost reference quote');
assert.equal(steelReference.referencePriceProvenance,'SIMULATION_ESTIMATE');
assert.notEqual(steelReference.status,'CLEARED',
  'a recipe estimate is a reference-only quote, not a completed market transaction');
assert.equal(typeof market.formatScaledMoneyUsd,'function');
assert.equal(market.formatScaledMoneyUsd(1500000000),'$1.50B');
assert.equal(market.formatScaledMoneyUsd(2500000),'$2.50M');
assert.equal(market.formatScaledQuantity(2500000000000,'metric_tons'),'2.50T metric_tons');

// Only completed settlements update the global weighted moving reference price.
const settledEventFor=(settlementId,unitPrice,quantity=10)=>new globalThis.CustomEvent('OMEGA_TRADE_SETTLEMENT_COMPLETED',{
  detail:{countryId:'BDG',payload:{
    settlementId,resourceId:'copper',quantity,totalValue:unitPrice*quantity,
    sellerCountryId:'CAN',sourceCountryId:'CAN',destinationCountryId:'BDG',
    sellerCurrency:'USD',transferType:'TRADE'
  }}
});
globalThis.dispatchEvent(settledEventFor('COPPER-SETTLED-PRICE-001',12000));
globalThis.dispatchEvent(settledEventFor('COPPER-SETTLED-PRICE-002',10000));
globalThis.dispatchEvent(settledEventFor('COPPER-SETTLED-PRICE-001',20000));
const copperSettledIndex=globalThis.Game.state.trade.BGD.settlementPriceIndex.copper;
assert.equal(copperSettledIndex.sampleCount,2,'settlement IDs must be idempotent');
assert.ok(Math.abs(copperSettledIndex.weightedAveragePriceUsd-10666.66666667)<1e-5,
  'linear recency weights 1 and 2 must produce the expected settlement-only WMA');
assert.equal(copperSettledIndex.method,'LINEAR_RECENCY_WEIGHTED_MOVING_AVERAGE');
assert.equal(globalThis.Game.state.trade.BGD.settlementPriceHistory.copper.length,2);
market.rebuild();
const copperWmaQuote=market.quote('copper');
assert.ok(Math.abs(copperWmaQuote.referencePrice-10666.66666667)<1e-5);
assert.equal(copperWmaQuote.referencePriceProvenance,'OBSERVED_SETTLEMENT_WMA');
assert.equal(copperWmaQuote.referenceSource,'COMPLETED_TRADE_SETTLEMENT_WMA');
assert.notEqual(copperWmaQuote.status,'CLEARED',
  'a completed-settlement weighted average is a reference price, not a new executable market fill');
assert.equal(market.diagnostics().settledPriceIndex.products,1);
assert.equal(market.diagnostics().settledPriceIndex.samples,2);

console.log('OMEGA GLOBAL MARKET CLEARING TEST PASSED');
const marketSource=fs.readFileSync(new URL('../omega_global_market_system.js',import.meta.url),'utf8');
const marketScheduleStart=marketSource.indexOf('function scheduleMarketRefresh(reason,event){');
const marketScheduleEnd=marketSource.indexOf('function runScheduledMarketRefresh(){',marketScheduleStart);
const marketSchedule=marketSource.slice(marketScheduleStart,marketScheduleEnd);
assert.ok(marketSchedule.indexOf('invalidateCountryTradeOrderRows')>=0&&
  marketSchedule.indexOf('invalidateCountryTradeOrderRows')<marketSchedule.indexOf("if(!selected||g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__===true)return false"),
  'daily-pipeline trade events must invalidate order rows before background refresh is suppressed');
assert.match(marketSource,/countryTradeOrderRowsGlobalVersion/);
