import test from 'node:test';
import assert from 'node:assert/strict';
import '../omega_ui_v2/screens/ministry-detail.js';

const api = globalThis.OmegaUIV2MinistryDetail;

function installState() {
  const prior = {
    Game: globalThis.Game,
    OmegaGovernmentBanking: globalThis.OmegaGovernmentBanking,
    OmegaCountryRuntimeData: globalThis.OmegaCountryRuntimeData
  };
  const bankingRows = {
    'SET-IMPORT-1': {
      status:'SETTLED',
      result:{
        transactionId:'SET-IMPORT-1',status:'SETTLED',buyerCountryCode:'BGD',sellerCountryCode:'CHN',
        buyerTotalLocal:100,buyerCurrencyCode:'BDT',buyerDebitUsd:1,sellerCreditUsd:1
      }
    },
    'SET-EXPORT-1': {
      status:'SETTLED',
      result:{
        transactionId:'SET-EXPORT-1',status:'SETTLED',buyerCountryCode:'IND',sellerCountryCode:'BGD',
        sellerTotalLocal:200,sellerCurrencyCode:'BDT',buyerDebitUsd:2,sellerCreditUsd:2
      }
    },
    'SET-MISSING-FINANCE': {
      status:'SETTLED',
      result:{
        transactionId:'SET-MISSING-FINANCE',status:'SETTLED',buyerCountryCode:'BGD',sellerCountryCode:'JPN',
        buyerTotalLocal:30,buyerCurrencyCode:'BDT',buyerDebitUsd:0.3,sellerCreditUsd:0.3
      }
    }
  };
  globalThis.Game = { state:{
    trade:{ BGD:{
      globalTradeLedger:{ settlements:[
        {settlementId:'SET-IMPORT-1',status:'SETTLED',buyerCountryId:'BGD',sellerCountryId:'CHN'},
        {settlementId:'SET-EXPORT-1',status:'SETTLED',buyerCountryId:'IND',sellerCountryId:'BGD'},
        {settlementId:'SET-MISSING-FINANCE',status:'SETTLED',buyerCountryId:'BGD',sellerCountryId:'JPN'},
        {settlementId:'PENDING-1',status:'PENDING',buyerCountryId:'BGD',sellerCountryId:'USA'}
      ]},
      importLedger:[
        {settlementId:'SET-IMPORT-1',status:'SETTLED',resourceId:'steel',quantity:10,totalValue:100,currency:'BDT',sourceCountryId:'CHN',sellerCountryId:'CHN',buyerCountryId:'BGD',turn:10},
        {settlementId:'SET-MISSING-FINANCE',status:'SETTLED',resourceId:'wheat',quantity:5,totalValue:30,currency:'BDT',sourceCountryId:'JPN',sellerCountryId:'JPN',buyerCountryId:'BGD',turn:12},
        {settlementId:'PENDING-1',status:'PENDING',resourceId:'coal',quantity:2,totalValue:999,currency:'BDT',sourceCountryId:'USA'}
      ],
      exportLedger:[
        {settlementId:'SET-EXPORT-1',status:'SETTLED',resourceId:'textile_fabric',quantity:4,totalValue:200,currency:'BDT',sellerCountryId:'BGD',buyerCountryId:'IND',turn:11}
      ],
      bilateralContracts:[{agreementId:'FUTURE-1',status:'ACTIVE',partnerCountryId:'CHN',resourceId:'steel'}]
    }},
    finance:{ BGD:{ tradeSettlementHistory:[
      {settlementId:'SET-IMPORT-1',type:'DEBIT',amount:1,countryId:'BGD'},
      {settlementId:'SET-EXPORT-1',type:'CREDIT',amount:2,countryId:'BGD'}
    ]}}
  }};
  globalThis.OmegaGovernmentBanking = {
    getTransaction(id) { return bankingRows[id] || null; }
  };
  return function restore() {
    if (prior.Game === undefined) delete globalThis.Game; else globalThis.Game = prior.Game;
    if (prior.OmegaGovernmentBanking === undefined) delete globalThis.OmegaGovernmentBanking;
    else globalThis.OmegaGovernmentBanking = prior.OmegaGovernmentBanking;
    if (prior.OmegaCountryRuntimeData === undefined) delete globalThis.OmegaCountryRuntimeData;
    else globalThis.OmegaCountryRuntimeData = prior.OmegaCountryRuntimeData;
  };
}

test('Trade Ministry report reconciles trade settlement, bank transaction and Finance posting by settlement ID', () => {
  assert.ok(api && typeof api.buildCountryTradeReportSnapshot === 'function');
  const restore = installState();
  try {
    const report = api.buildCountryTradeReportSnapshot('BGD');
    assert.equal(report.settledCount,3);
    assert.equal(report.reconciledCount,2);
    assert.equal(report.unreconciledCount,1);
    assert.deepEqual(report.importsByCurrency,[{currency:'BDT',value:130}]);
    assert.deepEqual(report.exportsByCurrency,[{currency:'BDT',value:200}]);
    assert.equal(report.treasuryDebitUsd,1);
    assert.equal(report.treasuryCreditUsd,2);
    assert.equal(report.treasuryNetUsd,1);
    assert.equal(report.rows.find(row=>row.settlementId==='SET-IMPORT-1').status,'RECONCILED');
    assert.equal(report.rows.find(row=>row.settlementId==='SET-EXPORT-1').status,'RECONCILED');
    assert.equal(report.rows.find(row=>row.settlementId==='SET-MISSING-FINANCE').status,'FINANCE_POSTING_MISSING');
    assert.equal(report.rows.some(row=>row.settlementId==='PENDING-1'),false);
    assert.equal(report.contracts.length,1);
  } finally { restore(); }
});

test('Trade report renders every historical partner and keeps baseline history separate from game Treasury cash', () => {
  assert.ok(typeof api.renderCountryTradeReport === 'function');
  const restore = installState();
  try {
    const partners = Array.from({length:14},(_,i)=>({
      partnerCountryId:'P'+String(i).padStart(2,'0'),
      partnerName:'Partner '+i,
      averageImportsUsd:1000-i,
      averageExportsUsd:500-i,
      averageTradeBalanceUsd:-500,
      averageImportsNetWeightKg:50000-i*100,
      averageExportsNetWeightKg:25000-i*100,
      observedYears:[2021,2022,2023]
    }));
    const profile = {
      status:'AVAILABLE',
      summary:{averageImportsUsd:10000,averageExportsUsd:8000,averageTradeBalanceUsd:-2000,averageImportsNetWeightKg:300000,averageExportsNetWeightKg:210000},
      referencePeriod:{years:[2021,2022,2023]},
      coverage:{publicBilateralTotalsStatus:'COMPLETE',bilateralObservationCount:42},
      partners,
      annualTotals:[{year:2021,importsUsd:10000,exportsUsd:8000,importsNetWeightKg:300000,exportsNetWeightKg:210000,tradeBalanceUsd:-2000}],
      products:[]
    };
    const readiness = {
      status:'AVAILABLE',
      inputRequirements:[{
        productId:'industrial_chemicals',label:'Industrial Chemicals',stage:'INTERMEDIATE',
        demandPerDay:150,domesticProductionPerDay:25,estimatedImportGapPerDay:125,
        estimatedDomesticSurplusPerDay:0,balanceStatus:'ESTIMATED_IMPORT_GAP',
        observedHistoricalSuppliers:[{countryId:'CHN',countryName:'China',averageImportsUsd:250000}]
      }],
      factoryOutputCapacity:[{
        productId:'textile_fabric',label:'Textile Fabric',capacityPerDay:500,
        producerFactoryTypes:['TEXTILE_GARMENT_MILL'],
        potentialBuyerCountries:[{countryId:'IND',countryName:'India',demandPerDay:200}]
      }]
    };
    const snapshot = api.buildCountryTradeReportSnapshot('BGD');
    const html = api.renderCountryTradeReport('BGD',profile,snapshot,readiness);
    assert.match(html,/Partner 13/);
    assert.match(html,/These historical USD observations are not game cash movements/);
    assert.match(html,/Treasury cash credited/);
    assert.match(html,/FINANCE POSTING MISSING/);
    assert.match(html,/Import weight · tonnes/);
    assert.match(html,/Export weight · tonnes/);
    assert.match(html,/Import gap \/ day/);
    assert.match(html,/125 units \/ day/);
    assert.match(html,/Factory output and potential export capacity/);
    assert.match(html,/China · \$250,000\.00 historical/);
  } finally { restore(); }
});
