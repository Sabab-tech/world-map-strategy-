import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import '../omega_ui_v2/screens/economy.js';
import '../omega_ui_v2/screens/ministry-detail.js';

function installCountryRuntime() {
  globalThis.OmegaCountryRuntimeData = {
    resolveCountry(value) {
      const code = String(value || '').trim().toUpperCase();
      const profiles = {
        BGD:{ iso3:'BGD', countryCode:'BD', name:'Bangladesh', economyKey:'BANGLADESH' },
        IND:{ iso3:'IND', countryCode:'IN', name:'India' },
        CHN:{ iso3:'CHN', countryCode:'CN', name:'China' },
        USA:{ iso3:'USA', countryCode:'US', name:'United States' }
      };
      return profiles[code] || (code === 'BANGLADESH' || code === 'BD' ? profiles.BGD : null);
    },
    flagFor(value) {
      const profile = this.resolveCountry(value);
      return profile ? ({ BD:'🇧🇩', IN:'🇮🇳', CN:'🇨🇳', US:'🇺🇸' })[profile.countryCode] || null : null;
    }
  };
}
function installEconomyFixture() {
  installCountryRuntime();
  globalThis.Game = { state:{
    simulation:{ turn:42 },
    finance:{ BGD:{ available:250000, reserves:125000, currencyCode:'BDT', ledger:[],
      tradeSettlementHistory:[
        { settlementId:'SET-IMPORT-1', type:'DEBIT', amount:10000, currency:'BDT' },
        { settlementId:'SET-EXPORT-1', type:'CREDIT', amount:5000, currency:'BDT' },
        { settlementId:'SET-IMPORT-KOR', type:'DEBIT', amount:8200/120, currency:'USD' },
        { settlementId:'SET-EXPORT-KOR', type:'CREDIT', amount:4500/120, currency:'USD' }
      ] } },
    economy:{ BGD:{ currencyCode:'BDT' } },
    governmentBanking:{
      ledger:[
        { transactionId:'SET-IMPORT-KOR', type:'TRADE_SETTLEMENT', status:'SETTLED',
          buyerCountryCode:'BGD', sellerCountryCode:'KOR', buyerDebitUsd:8200/120,
          sellerCreditUsd:8000/120, tariffUsd:200/120, source:'GOVERNMENT_BANKING' },
        { transactionId:'SET-EXPORT-KOR', type:'TRADE_SETTLEMENT', status:'SETTLED',
          buyerCountryCode:'KOR', sellerCountryCode:'BGD', buyerDebitUsd:4625/120,
          sellerCreditUsd:4500/120, tariffUsd:125/120, source:'GOVERNMENT_BANKING' }
      ],
      accountsByCountry:{
        BGD:{ homeCurrencyCode:'BDT', accounts:{
          BDT:{ currencyCode:'BDT', currencyName:'Bangladeshi Taka', balance:450000, source:'GAME_LEDGER', lastUpdatedTurn:41 },
          USD:{ currencyCode:'USD', currencyName:'US Dollar', balance:1250, source:'GAME_LEDGER', lastUpdatedTurn:40 }
        }, ledger:[
          { transactionId:'SET-IMPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'TRADE_PAYMENT',
            direction:'DEBIT', currencyCode:'USD', amount:8200/120, amountUsd:8200/120 },
          { transactionId:'SET-IMPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'IMPORT_TARIFF_REVENUE',
            direction:'CREDIT', currencyCode:'BDT', amount:200, amountUsd:200/120 },
          { transactionId:'SET-EXPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'TRADE_RECEIPT',
            direction:'CREDIT', currencyCode:'BDT', amount:4500, amountUsd:4500/120 }
        ] },
        KOR:{ homeCurrencyCode:'KRW', accounts:{}, ledger:[
          { transactionId:'SET-IMPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'TRADE_RECEIPT',
            direction:'CREDIT', currencyCode:'KRW', amount:80, amountUsd:8000/120 },
          { transactionId:'SET-EXPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'TRADE_PAYMENT',
            direction:'DEBIT', currencyCode:'USD', amount:4625/120, amountUsd:4625/120 },
          { transactionId:'SET-EXPORT-KOR', authority:'OMEGA_GLOBAL_TRADE', type:'IMPORT_TARIFF_REVENUE',
            direction:'CREDIT', currencyCode:'USD', amount:125/120, amountUsd:125/120 }
        ] }
      }
    },
    trade:{ BGD:{ globalTradeLedger:{ settlements:[
      { settlementId:'SET-IMPORT-1', status:'SETTLED', buyerCountryId:'BGD', sellerCountryId:'IND', buyerValue:10000, buyerCurrency:'BDT', resourceId:'coal', turn:40 },
      { settlementId:'SET-IMPORT-1', status:'SETTLED', buyerCountryId:'BGD', sellerCountryId:'IND', buyerValue:10000, buyerCurrency:'BDT', resourceId:'coal', turn:40 },
      { settlementId:'SET-EXPORT-1', status:'SETTLED', buyerCountryId:'CHN', sellerCountryId:'BGD', sellerValue:5000, sellerCurrency:'BDT', resourceId:'steel', turn:41 },
      { settlementId:'SET-IMPORT-KOR', status:'SETTLED', buyerCountryId:'BGD', sellerCountryId:'KOR', buyerValue:8000, buyerCurrency:'BDT', buyerCompanyId:'BIZ-BGD-01', settlementAuthority:'GOVERNMENT_BANKING', resourceId:'machinery', turn:41 },
      { settlementId:'SET-EXPORT-KOR', status:'SETTLED', buyerCountryId:'KOR', sellerCountryId:'BGD', sellerValue:4500, sellerCurrency:'BDT', resourceId:'textiles', turn:42 },
      { settlementId:'SET-PENDING', status:'ACCEPTED', buyerCountryId:'BGD', sellerCountryId:'USA', buyerValue:90000, buyerCurrency:'BDT', resourceId:'oil' }
    ] } } }
  } };
  globalThis.OmegaForexMonetaryEngine = {
    getRate(code, source) {
      assert.equal(source,'SIMULATION');
      return String(code).toUpperCase() === 'BDT' ? 120
        : String(code).toUpperCase() === 'USD' ? 1 : null;
    }
  };
  globalThis.OmegaCountryDataGateway = {
    getSnapshotForView(country) {
      assert.equal(country,'BGD');
      return {
        fields:{
          reserves:{ status:'AVAILABLE', value:5000000, unit:'USD', year:2025, sourceName:'FX reserve baseline' },
          tradeBalance:{ status:'AVAILABLE', value:-500000, unit:'USD', year:2025, sourceName:'National accounts baseline' },
          gdp:{ status:'AVAILABLE', value:450000000000, unit:'USD', year:2025, sourceName:'GDP baseline' },
          gdpGrowth:{ status:'AVAILABLE', value:5.2, unit:'%', year:2025, sourceName:'GDP baseline' },
          inflation:{ status:'AVAILABLE', value:7.1, unit:'%', year:2025, sourceName:'CPI baseline' },
          debt:{ status:'AVAILABLE', value:170000000000, unit:'USD', year:2025, sourceName:'Debt baseline' },
          debtToGdpPct:{ status:'AVAILABLE', value:37.8, unit:'%', year:2025, sourceName:'Debt baseline' }
        },
        raw:{
          countryGeneralRecord:{
            datasetId:'COUNTRY_ECONOMIC_BASELINE',
            metrics:{ foreignDirectInvestmentUsd:1200000000, importDependencyPct:28, exportDependencyPct:21 },
            metricMetadata:{
              foreignDirectInvestmentUsd:{ unit:'USD', year:2025, sourceName:'FDI baseline' },
              importDependencyPct:{ unit:'%', year:2025, sourceName:'Import profile' },
              exportDependencyPct:{ unit:'%', year:2025, sourceName:'Export profile' }
            }
          },
          economy:{}
        }
      };
    }
  };
}
function cleanGlobals() {
  [
    'Game','gameState','Omega','OmegaCountryRuntimeData','OmegaMinistryViewCountry',
    'OmegaForexMonetaryEngine','OmegaCountryDataGateway','OmegaBilateralTradeAgreementV1',
    'OmegaUIV2Government','OmegaUIV2MinistryVisualRegistry','OmegaBlackMarketUI',
    'OmegaResourceCommandCenterUI'
  ].forEach(key => { delete globalThis[key]; });
}

test('Economy Overview keeps Treasury cash, domestic currency and FX reserves separate', () => {
  cleanGlobals();
  installEconomyFixture();
  const model = globalThis.OmegaUIV2Economy.buildViewModel({ countryId:'BD' });

  assert.equal(model.countryId,'BGD');
  assert.equal(model.treasuryCash,250000, 'Finance available is USD Treasury cash');
  assert.equal(model.treasuryReserves,125000, 'the Finance reserve bucket remains separate');
  assert.equal(model.currencyCode,'BDT');
  assert.equal(model.domesticCurrencyBalance,450000);
  assert.equal(model.foreignAccounts.length,1);
  assert.equal(model.foreignAccounts[0].currencyCode,'USD');
  assert.equal(model.foreignAccountsUsd,1250);
  assert.equal(model.foreignExchangeReserves.value,5000000);
  assert.equal(model.foreignExchangeReserves.unit,'USD');
  assert.equal(model.foreignDirectInvestment.value,1200000000);
  assert.equal(model.importDependency.value,28);
  assert.equal(model.exportDependency.value,21);
  assert.equal(model.imports.value,18000, 'duplicate settlement IDs are counted once');
  assert.equal(model.exports.value,9500);
  assert.equal(model.tradeBalance.value,-8500, 'live settled trade is calculated from local-currency ledger rows');
  assert.equal(model.tradePosition,'Trade deficit');
  assert.equal(model.importPartner.countryId,'IND');
  assert.equal(model.exportPartner.countryId,'CHN');
  assert.equal(model.tradePartner.countryId,'KOR', 'largest overall partner combines settled import and export value');
  assert.equal(model.tradePartner.value,12500);
  assert.equal(model.tradeDependencyProfile.label,'Import-dependent');
  assert.equal(model.tradeReconciliation.matched,4, 'settled trade rows reconcile against the same-ID Treasury posting');
  assert.equal(model.tradeReconciliation.missing,0);

  const root = { classList:{ add(){} }, addEventListener(){}, contains(){ return true; } };
  const rendered = globalThis.OmegaUIV2Economy.render(root,{ countryId:'BGD' });
  assert.equal(rendered.ok,true);
  assert.match(root.innerHTML,/data-omega-economy-v3="true"/);
  assert.match(root.innerHTML,/NATIONAL ECONOMY/);
  assert.match(root.innerHTML,/AVAILABLE GOVERNMENT TREASURY/);
  assert.match(root.innerHTML,/Domestic currency · BDT/);
  assert.match(root.innerHTML,/Foreign currency accounts/);
  assert.match(root.innerHTML,/Foreign-exchange reserves/);
  assert.match(root.innerHTML,/Trade dependency profile/);
  assert.match(root.innerHTML,/Largest import partner/);
  assert.match(root.innerHTML,/Largest export partner/);
  assert.match(root.innerHTML,/Largest overall trade partner/);
  assert.match(root.innerHTML,/FOREIGN DIRECT INVESTMENT/);
  assert.match(root.innerHTML,/TRADE & COMMERCE MINISTRY/);
  assert.match(root.innerHTML,/data-omega-v2-open-economic-ministry="trade"/,
    'Economy keeps one visible route to the existing Trade & Commerce ministry');
  assert.match(root.innerHTML,/omega-economy-v3-icon-svg--3d/,
    'the redesigned overview uses inline SVG icons');
  assert.doesNotMatch(root.innerHTML,/data-omega-v2-open-trade-section|data-omega-v2-market-tab|omega-economy-action-card/,
    'market, black-market, transaction and settlement action controls are not duplicated in Economy');
  assert.doesNotMatch(root.innerHTML,/<canvas|recharts|sparkline|data-omega-v2-economy-tab/i,
    'the overview does not mount graph/chart UI or legacy Economy tabs');
  assert.match(root.innerHTML,/No baseline/, 'no historical percent change is invented');

  const serviceWorker = readFileSync(new URL('../omega-offline-map-sw.js',import.meta.url),'utf8');
  const visualCss = readFileSync(new URL('../omega_ui_v2/ministry-visual-refresh.css',import.meta.url),'utf8');
  const shellVersion = Number(serviceWorker.match(/CACHE_NAME = "omega-offline-atlas-shell-v([0-9]+)"/)?.[1] || 0);
  assert.ok(shellVersion > 137,
    'the offline shell version must advance beyond the currently installed v137 shell');
  assert.match(serviceWorker,/\.\/omega_ui_v2\/screens\/economy\.js/);
  assert.match(serviceWorker,/\.\/omega_ui_v2\/ministry-visual-refresh\.css/);
  assert.match(visualCss,/\.omega-economy-v3-metric-label\s*\{[^}]*font-size:\s*10px/s,
    'Economy metric labels must remain readable on mobile');
});


test('Economy ministry gateway opens the existing Trade & Commerce ministry', () => {
  cleanGlobals();
  installEconomyFixture();
  let clickHandler = null;
  let openedMinistry = null;
  const root = {
    classList:{ add(){} },
    addEventListener(type, handler) { if (type === 'click') clickHandler = handler; },
    contains() { return true; },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2Economy.render(root,{
    countryId:'BGD',
    onOpenMinistry(id) { openedMinistry = id; }
  });
  assert.equal(result.ok,true);
  assert.equal(typeof clickHandler,'function');
  const ministryButton = {
    disabled:false,
    getAttribute(name) {
      return name === 'data-omega-v2-open-economic-ministry' ? 'trade' : null;
    }
  };
  clickHandler({ target:{
    closest(selector) {
      if (selector === '[data-omega-v2-open-economic-ministry]') return ministryButton;
      return null;
    }
  } });
  assert.equal(openedMinistry,'trade',
    'the gateway must use the app’s canonical ministry navigation callback');
});

test('trend display reports a percentage only when two actual historical points exist', () => {
  const down = globalThis.OmegaUIV2Economy.trendFor('treasuryCash',[
    { historyByMetric:{ treasuryCash:[100,90] } }
  ]);
  assert.equal(down.status,'DOWN');
  assert.equal(down.changePct,-10);

  const up = globalThis.OmegaUIV2Economy.trendFor('reserves',[
    { metricHistory:{ reserves:[200,250] } }
  ]);
  assert.equal(up.status,'UP');
  assert.equal(up.changePct,25);

  const unknown = globalThis.OmegaUIV2Economy.trendFor('treasuryCash',[{}]);
  assert.equal(unknown.status,'NO_BASELINE');
  assert.equal(unknown.changePct,null);
});

test('Trade Report lists every settled partner and reconciles each transaction with Finance cash history', () => {
  cleanGlobals();
  installEconomyFixture();
  const model = globalThis.OmegaUIV2MinistryDetail.buildTradeReportModel('BGD');
  assert.equal(model.countryId,'BGD');
  assert.equal(model.settlementCount,4, 'duplicate settlement IDs and pending offers are excluded');
  assert.deepEqual(model.partners.map(row => row.countryId),['KOR','IND','CHN']);
  assert.equal(model.partners[0].importCount,1);
  assert.equal(model.partners[0].exportCount,1);
  assert.equal(model.partners[0].importsText,'BDT 8,000.00');
  assert.equal(model.reconciliation.matched,4);
  assert.equal(model.reconciliation.mismatched,0);
  assert.equal(model.reconciliation.missing,0);
  assert.equal(model.reconciliation.privateCompany,0, 'one company identifier alone does not mean the payment used a private wallet');
  assert.equal(model.reconciliation.bankMatched,2, 'Government Banking import and export settlements reconcile by the same transaction ID');
  assert.equal(model.reconciliation.bankMismatched,0);
  assert.equal(model.reconciliation.bankMissing,0);
  assert.equal(model.reconciliation.bankNotUsed,2);
  assert.equal(model.settlements.find(row => row.settlementId === 'SET-IMPORT-KOR').bankPostingStatus,'MATCHED');
  assert.equal(model.products.length,4);
  assert.ok(model.settlements.every(row => row.cashPostingStatus === 'MATCHED'));

  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }]; }
  };
  const root = {
    classList:{ add(){} }, addEventListener(){}, contains(){ return true; },
    querySelector(){ return null; }, innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'trade', countryId:'BGD', section:'reports'
  });
  assert.equal(result.ok,true);
  assert.equal(result.section,'reports');
  assert.equal(result.tradeReportMounted,true);
  assert.match(root.innerHTML,/National Trade Report/);
  assert.match(root.innerHTML,/data-omega-trade-report-country="BGD"/);
  assert.match(root.innerHTML,/data-omega-trade-report-body/);
  assert.match(root.innerHTML,/Trade<br>Reports/);
});

test('government-bank settlement is not reported matched when account cash movements are missing or differ', () => {
  cleanGlobals();
  installEconomyFixture();
  const state = globalThis.Game.state;
  state.governmentBanking.accountsByCountry.KOR.ledger[0].amountUsd = 1;
  const mismatch = globalThis.OmegaUIV2MinistryDetail.buildTradeReportModel('BGD');
  const row = mismatch.settlements.find(item => item.settlementId === 'SET-IMPORT-KOR');
  assert.equal(row.bankPostingStatus,'AMOUNT_OR_DIRECTION_MISMATCH');
  assert.equal(mismatch.reconciliation.bankMismatched,1);
  assert.equal(mismatch.reconciliation.bankMatched,1, 'the separate export settlement remains matched');

  delete state.governmentBanking.accountsByCountry.KOR.ledger[0];
  const missing = globalThis.OmegaUIV2MinistryDetail.buildTradeReportModel('BGD');
  const missingRow = missing.settlements.find(item => item.settlementId === 'SET-IMPORT-KOR');
  assert.equal(missingRow.bankPostingStatus,'MISSING_ACCOUNT_MOVEMENT');
  assert.equal(missing.reconciliation.bankMissing,1);
});

test('one-sided settled trade does not fall back to stale macro trade balance', () => {
  cleanGlobals();
  installEconomyFixture();
  globalThis.Game.state.trade.BGD.globalTradeLedger.settlements = [
    { settlementId:'ONLY-IMPORT', status:'SETTLED', buyerCountryId:'BGD', sellerCountryId:'IND',
      buyerValue:10000, buyerCurrency:'BDT', resourceId:'coal', turn:42 }
  ];
  globalThis.Game.state.finance.BGD.tradeSettlementHistory = [
    { settlementId:'ONLY-IMPORT', type:'DEBIT', amount:10000, currency:'BDT' }
  ];
  const model = globalThis.OmegaUIV2Economy.buildViewModel({ countryId:'BGD' });
  assert.equal(model.imports.value,10000);
  assert.equal(model.exports.value,0);
  assert.equal(model.tradeBalance.value,-10000);
  assert.equal(model.tradeBalance.unit,'BDT');
  assert.equal(model.tradeBalance.source,'Settled trade ledger · recorded settlement scope only');
});

test('Trade Settlement reads only selected-country bilateral commitments and keeps totals currency-safe', () => {
  cleanGlobals();
  installCountryRuntime();
  globalThis.Game = { state:{ simulation:{turn:42}, trade:{
    BGD:{ bilateralContracts:[
      {
        agreementId:'BGD-IND-IMPORT-01', partnerCountryId:'IND', buyerCountryId:'BGD', sellerCountryId:'IND',
        role:'BUYER', resourceId:'crude_oil', status:'ACTIVE', quantityPerDelivery:100,
        unitPrice:50, currency:'BDT', priceModel:'FIXED', plannedDeliveryCount:12,
        completedDeliveries:4, nextDeliveryTurn:45, startTurn:10, durationTurns:100, intervalDays:30
      },
      {
        agreementId:'BGD-CHN-EXPORT-01', partnerCountryId:'CHN', buyerCountryId:'CHN', sellerCountryId:'BGD',
        role:'SELLER', resourceId:'steel', status:'AT_RISK', quantityPerDelivery:5,
        unitPrice:200, currency:'BDT', priceModel:'MARKET_LINKED', plannedDeliveryCount:8,
        completedDeliveries:6, nextDeliveryTurn:48, startTurn:20, durationTurns:80, intervalDays:15
      },
      {
        agreementId:'BGD-USA-CLOSED', partnerCountryId:'USA', buyerCountryId:'BGD', sellerCountryId:'USA',
        role:'BUYER', resourceId:'wheat', status:'TERMINATED', quantityPerDelivery:10,
        unitPrice:3, currency:'BDT', plannedDeliveryCount:10, completedDeliveries:0
      }
    ] },
    USA:{ bilateralContracts:[{
      agreementId:'USA-IND-PRIVATE', partnerCountryId:'IND', role:'BUYER', status:'ACTIVE',
      resourceId:'gold', quantityPerDelivery:1, unitPrice:500, plannedDeliveryCount:50
    }] }
  } } };
  const requestedCountries = [];
  globalThis.OmegaBilateralTradeAgreementV1 = {
    getContracts(country) {
      requestedCountries.push(country);
      const row = globalThis.Game.state.trade[country];
      return row && Array.isArray(row.bilateralContracts) ? row.bilateralContracts : [];
    }
  };

  const model = globalThis.OmegaUIV2MinistryDetail.buildTradeSettlementModel('BGD');
  assert.deepEqual(requestedCountries,['BGD'], 'the UI must not scan other countries');
  assert.equal(model.turn,42);
  assert.equal(model.importCount,1);
  assert.equal(model.exportCount,1);
  assert.equal(model.activeCount,2, 'legacy count remains available for compatibility');
  assert.equal(model.openCount,2, 'settlement view exposes the number of open commitments');
  assert.equal(model.imports[0].partnerCountryId,'IND');
  assert.equal(model.imports[0].totalValue,60000);
  assert.equal(model.imports[0].remainingValue,40000);
  assert.equal(model.imports[0].remainingTurns,68);
  assert.equal(model.exports[0].partnerCountryId,'CHN');
  assert.equal(model.exports[0].totalValue,null, 'market-linked terms do not get a fabricated fixed total');
  assert.equal(model.exports[0].remainingValue,null);
  assert.equal(model.importTotalByCurrency[0].value,60000);
  assert.deepEqual(model.exportTotalByCurrency,[]);
});

test('Trade Settlement formats large currency values with M, B and T without changing stored totals', () => {
  cleanGlobals();
  installCountryRuntime();
  globalThis.Game = { state:{ simulation:{turn:42}, trade:{ BGD:{ bilateralContracts:[
    {agreementId:'BGD-IND-BILLION',partnerCountryId:'IND',buyerCountryId:'BGD',sellerCountryId:'IND',
      role:'BUYER',resourceId:'crude_oil',status:'ACTIVE',quantityPerDelivery:1,
      unitPrice:250000000,currency:'BDT',priceModel:'FIXED',plannedDeliveryCount:8,
      completedDeliveries:2,nextDeliveryTurn:45,startTurn:10,durationTurns:100}
  ] } } } };
  globalThis.OmegaBilateralTradeAgreementV1 = {
    getContracts(country) { return country === 'BGD' ? globalThis.Game.state.trade.BGD.bilateralContracts : []; }
  };
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{id:'trade',title:'Trade & Commerce',ministerName:'Test Minister'}]; }
  };
  const model = globalThis.OmegaUIV2MinistryDetail.buildTradeSettlementModel('BGD');
  assert.equal(model.imports[0].remainingValue,1500000000,
    'compact display must not mutate or round the underlying agreement total');
  const root = {classList:{add(){}},addEventListener(){},contains(){return true;},innerHTML:''};
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{ministryId:'trade',countryId:'BGD',section:'settlement'});
  assert.equal(result.ok,true);
  assert.match(root.innerHTML,/BDT 1\.5B/);
});

test('Trade Settlement renders without a domain data record and does not merge settled transactions', () => {
  cleanGlobals();
  installCountryRuntime();
  globalThis.Game = { state:{ simulation:{turn:10}, trade:{ BGD:{ bilateralContracts:[
    {
      agreementId:'BGD-IND-FIXED', partnerCountryId:'IND', role:'BUYER', buyerCountryId:'BGD', sellerCountryId:'IND',
      resourceId:'coal', status:'ACTIVE', quantityPerDelivery:10, unitPrice:20, currency:'BDT',
      plannedDeliveryCount:5, completedDeliveries:1, nextDeliveryTurn:12, startTurn:1, durationTurns:30, intervalDays:5
    },
    {
      agreementId:'BGD-CHN-EXPORT', partnerCountryId:'CHN', role:'SELLER', buyerCountryId:'CHN', sellerCountryId:'BGD',
      resourceId:'textiles', status:'ACTIVE', quantityPerDelivery:3, unitPrice:10, currency:'BDT',
      plannedDeliveryCount:2, completedDeliveries:0, nextDeliveryTurn:15, startTurn:2, durationTurns:40
    }
  ], globalTradeLedger:{ settlements:[
    { settlementId:'SETTLED-HISTORY-1', status:'SETTLED', buyerCountryId:'BGD', sellerCountryId:'IND', buyerValue:20, buyerCurrency:'BDT' }
  ] } } } } };
  globalThis.OmegaBilateralTradeAgreementV1 = {
    getContracts(country) { return country === 'BGD' ? globalThis.Game.state.trade.BGD.bilateralContracts : []; }
  };
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }]; }
  };
  globalThis.OmegaCountryDataGateway = { getDomainRecord(){ return { ok:false, record:null, reason:'NO_DOMAIN_RECORD' }; } };

  const root = {
    classList:{ add(){} },
    addEventListener(){},
    contains(){ return true; },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'trade', countryId:'BGD', section:'settlement'
  });
  assert.equal(result.ok,true);
  assert.equal(result.section,'settlement');
  assert.equal(result.domainRecordAvailable,false);
  assert.match(root.innerHTML,/Trade Settlement/);
  assert.match(root.innerHTML,/open agreement\(s\)/);
  assert.doesNotMatch(root.innerHTML,/active agreement\(s\)/);
  assert.match(root.innerHTML,/BGD-IND-FIXED/);
  assert.match(root.innerHTML,/AMOUNT/);
  assert.match(root.innerHTML,/COST/);
  assert.match(root.innerHTML,/VALIDITY/);
  assert.match(root.innerHTML,/🇮🇳/);
  assert.match(root.innerHTML,/SELLER/);
  assert.match(root.innerHTML,/data-omega-trade-primary-list="imports"/);
  assert.match(root.innerHTML,/data-omega-trade-country-agreements/);
  assert.match(root.innerHTML,/Bilateral agreements/);
  assert.match(root.innerHTML,/future commitments/);
  assert.match(root.innerHTML,/does not repeat or alter settled transaction history/);
  assert.match(root.innerHTML,/data-partner-country="IND"/);
  assert.match(root.innerHTML,/India/);
  assert.match(root.innerHTML,/🇨🇳/);
  assert.match(root.innerHTML,/data-partner-country="CHN"/);
  assert.match(root.innerHTML,/BGD-CHN-EXPORT/,
    'the country-specific China portfolio includes its export agreement even while Imports is selected');
  const primaryImportList = root.innerHTML.match(/<section class="omega-trade-agreement-ledger"[^]*?<\/section>/);
  assert.ok(primaryImportList);
  assert.match(primaryImportList[0],/BGD-IND-FIXED/);
  assert.doesNotMatch(primaryImportList[0],/BGD-CHN-EXPORT/,
    'the primary agreement list shows only the selected Import direction');
  assert.match(root.innerHTML,/VALIDITY/);
  assert.doesNotMatch(root.innerHTML,/SETTLED-HISTORY-1/,
    'agreement page must not reproduce the completed transaction ledger');

  const dashboard = {
    classList:{ add(){} }, addEventListener(){}, contains(){ return true; }, innerHTML:''
  };
  globalThis.OmegaUIV2MinistryDetail.render(dashboard,{ ministryId:'trade', countryId:'BGD', section:'dashboard' });
  assert.match(dashboard.innerHTML,/National trade overview/);
  assert.match(dashboard.innerHTML,/National liquidity/);
  assert.match(dashboard.innerHTML,/International trade position/);
  assert.match(dashboard.innerHTML,/Foreign-exchange reserves/);
  assert.match(dashboard.innerHTML,/Domestic currency balance/);
  assert.match(dashboard.innerHTML,/Largest import partner/);
  assert.match(dashboard.innerHTML,/Largest export partner/);
  assert.match(dashboard.innerHTML,/Foreign direct investment/);
  assert.match(dashboard.innerHTML,/data-omega-trade-command-nav/);
  assert.match(dashboard.innerHTML,/Commodity<br>Market/);
  assert.match(dashboard.innerHTML,/Black<br>Market/);
  assert.match(dashboard.innerHTML,/Transactions/);
  assert.match(dashboard.innerHTML,/Negotiate/);
  assert.match(dashboard.innerHTML,/Trade<br>Settlement/);
  assert.doesNotMatch(dashboard.innerHTML,/04 \/ TRADE OPERATIONS|omega-trade-action-card/,
    'all trade destinations are in the permanent upper navigation, not a duplicate bottom panel');
  assert.doesNotMatch(dashboard.innerHTML,/<canvas|recharts|sparkline|Economy &amp; finance|Resources &amp; Mining/i,
    'the trade ministry overview remains chart-free and does not add the unused left navigation');
  assert.match(dashboard.innerHTML,/data-omega-trade-overview="true"/);
  assert.match(dashboard.innerHTML,/data-omega-v2-ministry-section="market"/);
  assert.match(dashboard.innerHTML,/data-omega-v2-trade-market-tab="black-market"/);
  assert.match(dashboard.innerHTML,/data-omega-v2-trade-market-tab="negotiate"/);
  assert.match(dashboard.innerHTML,/data-omega-v2-ministry-section="settlement"/);
  assert.match(dashboard.innerHTML,/data-omega-v2-ministry-section="market" data-omega-v2-trade-market-tab="transactions"/);
});

test('Transactions shortcut mounts the existing Market Transactions view directly without cloning its ledger', () => {
  cleanGlobals();
  installCountryRuntime();
  globalThis.Game = { state:{ simulation:{turn:12}, trade:{ BGD:{} } } };
  let requestedInitialView = null;
  const marketHost = { textContent:'' };
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }]; }
  };
  globalThis.OmegaResourceCommandCenterUI = {
    renderMarketDashboard(host, country, options) {
      assert.equal(country,'BGD');
      assert.equal(host,marketHost);
      requestedInitialView = options && options.initialView;
      return { ok:true };
    }
  };
  const root = {
    classList:{ add(){} },
    addEventListener(){},
    contains(){ return true; },
    querySelector(selector) {
      return selector === '[data-omega-v2-trade-market-host]' ? marketHost : null;
    },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'trade', countryId:'BGD', section:'market', marketTab:'transactions'
  });
  assert.equal(result.ok,true);
  assert.equal(result.marketMounted,true);
  assert.equal(requestedInitialView,'transactions',
    'the transaction ledger is selected before the shared market UI renders');
  assert.match(root.innerHTML,/Market Transactions/);
  assert.match(root.innerHTML,/data-omega-v2-trade-market-tab="transactions"/);
});

test('Negotiate navigation mounts the existing bilateral proposal form directly', () => {
  cleanGlobals();
  installEconomyFixture();
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }]; }
  };
  let requestedInitialView = null;
  const marketHost = { textContent:'' };
  globalThis.OmegaResourceCommandCenterUI = {
    renderMarketDashboard(host, country, options) {
      assert.equal(host, marketHost);
      assert.equal(country, 'BGD');
      requestedInitialView = options.initialView;
      return { ok:true };
    }
  };
  const root = {
    classList:{ add(){} },
    addEventListener(){},
    contains(){ return true; },
    querySelector(selector) {
      return selector === '[data-omega-v2-trade-market-host]' ? marketHost : null;
    },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'trade', countryId:'BGD', section:'market', marketTab:'negotiate'
  });
  assert.equal(result.ok,true);
  assert.equal(result.marketMounted,true);
  assert.equal(requestedInitialView,'negotiate');
  assert.match(root.innerHTML,/Bilateral Trade Negotiation/);
  assert.match(root.innerHTML,/data-omega-v2-trade-market-tab="negotiate"/);
});


test('every ministry opens on its Overview before other sections are selected', () => {
  cleanGlobals();
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'education', title:'Education', ministerName:'Minister not recorded' }]; }
  };
  globalThis.OmegaCountryDataGateway = {
    getDomainRecord() { return { ok:false, record:null, reason:'NO_DOMAIN_RECORD' }; }
  };
  const root = {
    classList:{ add(){} },
    addEventListener(){},
    contains(){ return true; },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'education', countryId:'BGD'
  });
  assert.equal(result.ok,true);
  assert.equal(result.section,'dashboard');
  assert.match(root.innerHTML,/data-omega-v2-ministry-section="dashboard"[^>]*aria-pressed="true">Overview/);
  assert.match(root.innerHTML,/data-omega-v2-ministry-section="operations"/);
  assert.match(root.innerHTML,/data-omega-v2-ministry-section="assets"/);
  assert.match(root.innerHTML,/data-omega-v2-ministry-section="budget"/);
});


test('Trade & Commerce opens directly on a selected-country financial and trade overview', () => {
  cleanGlobals();
  installEconomyFixture();
  globalThis.OmegaUIV2Government = {
    getMinistryRows() {
      return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }];
    }
  };
  const root = {
    classList:{ add(){} },
    addEventListener(){},
    contains(){ return true; },
    innerHTML:''
  };
  const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
    ministryId:'trade', countryId:'BGD'
  });
  assert.equal(result.ok,true);
  assert.equal(result.section,'dashboard', 'the ministry opens on Overview by default');
  assert.match(root.innerHTML,/National trade overview/);
  assert.match(root.innerHTML,/Bangladesh/);
  assert.match(root.innerHTML,/Domestic currency balance/);
  assert.match(root.innerHTML,/Foreign currency accounts/);
  assert.match(root.innerHTML,/Foreign-exchange reserves/);
  assert.match(root.innerHTML,/Government Treasury cash/);
  assert.match(root.innerHTML,/Total imports/);
  assert.match(root.innerHTML,/Total exports/);
  assert.match(root.innerHTML,/Trade balance/);
  assert.match(root.innerHTML,/Foreign direct investment/);
  assert.match(root.innerHTML,/Import-dependent/);
  assert.match(root.innerHTML,/Largest import partner/);
  assert.match(root.innerHTML,/Largest export partner/);
  assert.match(root.innerHTML,/Commodity Market/);
  assert.match(root.innerHTML,/Black Market/);
  assert.match(root.innerHTML,/Transactions/);
  assert.match(root.innerHTML,/Trade Settlement/);
  assert.doesNotMatch(root.innerHTML,/<canvas|recharts|sparkline/i,
    'no charts or graph runtime are mounted in the ministry overview');
  assert.doesNotMatch(root.innerHTML,/Economy &amp; finance|Factories &amp; industry|Resources &amp; Mining/i,
    'the ministry overview does not add the unwanted left-side category navigation');
});


test('Trade & Commerce keeps all seven navigation destinations fixed across every section', () => {
  cleanGlobals();
  installEconomyFixture();
  globalThis.OmegaUIV2Government = {
    getMinistryRows() { return [{ id:'trade', title:'Trade & Commerce', ministerName:'Not recorded' }]; }
  };
  const root = {
    classList:{ add(){} }, addEventListener(){}, contains(){ return true; },
    querySelector(){ return null; }, innerHTML:''
  };
  const routes = [
    { section:'dashboard', label:'Overview' },
    { section:'market', marketTab:'commodities', label:'Commodity<br>Market' },
    { section:'settlement', label:'Trade<br>Settlement' },
    { section:'reports', label:'Trade<br>Reports' },
    { section:'market', marketTab:'transactions', label:'Transactions' },
    { section:'market', marketTab:'black-market', label:'Black<br>Market' },
    { section:'market', marketTab:'negotiate', label:'Negotiate' }
  ];
  const ordered = ['Overview','Commodity<br>Market','Trade<br>Settlement','Trade<br>Reports','Transactions','Black<br>Market','Negotiate'];
  routes.forEach(route => {
    const result = globalThis.OmegaUIV2MinistryDetail.render(root,{
      ministryId:'trade', countryId:'BGD', section:route.section, marketTab:route.marketTab
    });
    assert.equal(result.ok,true);
    assert.match(root.innerHTML,/data-omega-trade-command-nav/);
    assert.equal((root.innerHTML.match(/class="omega-trade-command-button/g) || []).length,7);
    const offsets = ordered.map(label => root.innerHTML.indexOf(label));
    assert.ok(offsets.every((offset,index) => offset >= 0 && (index === 0 || offset > offsets[index-1])),
      'all seven destinations remain in the same order');
    assert.match(root.innerHTML,/aria-current="page"/);
    if (route.marketTab === 'black-market') {
      assert.match(root.innerHTML,/data-omega-v2-black-market-host/);
      assert.doesNotMatch(root.innerHTML,/data-omega-v2-trade-market-host/,
        'Black Market keeps its dedicated runtime mount instead of the commodity-market host');
    }
    assert.doesNotMatch(root.innerHTML,/04 \/ TRADE OPERATIONS|omega-trade-action-card/);
  });
});
