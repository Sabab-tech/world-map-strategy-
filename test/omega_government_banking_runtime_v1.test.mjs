import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const bankingSource = readFileSync('omega_government_banking_runtime_v1.js', 'utf8');
const rules = JSON.parse(readFileSync('government_banking_rules_v1.json', 'utf8'));
const countryRoster = JSON.parse(readFileSync('minister_country_roster_manifest_v1.json', 'utf8'));

function makeRuntime() {
  const profiles = [
    {
      name: 'Bangladesh', countryCode: 'BD', iso2: 'BD', iso3: 'BGD',
      economyKey: 'BANGLADESH', profileStatus: 'AVAILABLE',
      sourceValues: { currency_code: 'BDT', currency_name: 'Bangladeshi Taka' },
      indicators: { gdpCurrentUsd: 1_000_000_000, publicDebtUsd: 400_000_000,
        inflationRatePct: 8, gdpGrowthPct: 4, foreignExchangeReservesUsd: 30_000_000_000,
        tradeBalanceUsd: -2_000_000_000 }
    },
    {
      name: 'Nigeria', countryCode: 'NG', iso2: 'NG', iso3: 'NGA',
      economyKey: 'NIGERIA', profileStatus: 'AVAILABLE',
      sourceValues: { currency_code: 'NGN', currency_name: 'Nigerian naira' },
      indicators: { gdpCurrentUsd: 800_000_000, publicDebtUsd: 500_000_000,
        inflationRatePct: 20, gdpGrowthPct: 2, foreignExchangeReservesUsd: 10_000_000_000,
        tradeBalanceUsd: 1_000_000_000 }
    },
    {
      name: 'United States', countryCode: 'US', iso2: 'US', iso3: 'USA',
      economyKey: 'UNITED_STATES', profileStatus: 'AVAILABLE',
      sourceValues: { currency_code: 'USD', currency_name: 'United States dollar' },
      indicators: { gdpCurrentUsd: 20_000_000_000, publicDebtUsd: 10_000_000_000,
        inflationRatePct: 3, gdpGrowthPct: 2, foreignExchangeReservesUsd: 500_000_000_000,
        tradeBalanceUsd: -1_000_000_000 }
    }
  ];
  const state = {
    simulation: { turn: 1, playerCountryId: 'BGD' },
    economy: {
      BANGLADESH: { gdp: 1_000_000_000, debt: 400_000_000, inflation: 8, gdp_growth: 4,
        reserves: 30_000_000_000, trade_balance: -2_000_000_000 },
      NIGERIA: { gdp: 800_000_000, debt: 500_000_000, inflation: 20, gdp_growth: 2,
        reserves: 10_000_000_000, trade_balance: 1_000_000_000 },
      UNITED_STATES: { gdp: 20_000_000_000, debt: 10_000_000_000, inflation: 3, gdp_growth: 2,
        reserves: 500_000_000_000, trade_balance: -1_000_000_000 }
    },
    finance: {
      BGD: { available: 1_000, reserves: 100 },
      NGA: { available: 500, reserves: 100 },
      USA: { available: 10_000, reserves: 1_000 }
    }
  };
  const byId = new Map();
  for (const p of profiles) for (const key of [p.name, p.countryCode, p.iso2, p.iso3, p.economyKey]) byId.set(String(key).toUpperCase(), p);
  const finance = {
    VERSION: 'TEST_FINANCE',
    init: async () => ({ initialized: true }),
    getProfiles: () => profiles,
    getPlayerCountry: () => {
      const activeId = state.simulation && (state.simulation.session && state.simulation.session.playerCountryId || state.simulation.playerCountryId);
      return activeId ? byId.get(String(activeId).toUpperCase()) || profiles[0] : profiles[0];
    },
    resolveCountry: value => byId.get(String(value || '').toUpperCase()) || null,
    getFinanceState: value => {
      const p = finance.resolveCountry(value);
      const row = p && state.finance[p.iso3];
      return row ? { treasuryBalanceUsd: row.available, available: row.available,
        policy: { interestRateAnnualPct: 5 }, fiscalModel: { annualSpendingUsd: 0 },
        nationalReserve: { balanceUsd: 0 } } : null;
    },
    postBilateralLoanTransaction(input) {
      if(input.authorization!=='OMEGA_GOVERNMENT_BANKING')return{ok:false,code:'BILATERAL_FINANCE_AUTHORIZATION_REQUIRED'};
      const lender=finance.resolveCountry(input.lenderCountryId),borrower=finance.resolveCountry(input.borrowerCountryId);
      if(!lender||!borrower)return{ok:false,code:'COUNTRY_NOT_FOUND'};
      const lb=state.finance[lender.iso3],bb=state.finance[borrower.iso3];
      const le=state.economy[lender.economyKey],be=state.economy[borrower.economyKey];
      const operation=String(input.operation||'').toUpperCase(),principal=Number(input.principalUsd)||0,interest=Number(input.interestUsd)||0;
      const amount=Number(input.amountUsd)||0;
      if(operation==='DISBURSE'){
        if(!(principal>0)||lb.available-principal<Math.max(0,lb.available*0.1)-0.01)return{ok:false,code:'BILATERAL_LENDER_LIQUIDITY_BELOW_RESERVE'};
        lb.available-=principal;bb.available+=principal;be.debt+=principal;
      }else if(operation==='INTEREST_ACCRUAL'){
        if(!(interest>0))return{ok:false,code:'BILATERAL_FINANCE_AMOUNT_INVALID'};
        be.debt+=interest;
      }else if(operation==='REPAYMENT'){
        if(!(amount>0)||bb.available-amount<Math.max(0,bb.available*0.1)-0.01||amount>be.debt+0.01)
          return{ok:false,code:'BILATERAL_REPAYMENT_BALANCE_INVALID'};
        bb.available-=amount;lb.available+=amount;be.debt=Math.max(0,be.debt-amount);
      }else return{ok:false,code:'BILATERAL_FINANCE_OPERATION_INVALID'};
      return{ok:true,code:'BILATERAL_FINANCE_POSTED',transactionId:input.transactionId,amountUsd:amount};
    },
    applyAction(action) {
      const p = finance.resolveCountry(action.countryId);
      if (!p) return { ok: false, code: 'COUNTRY_NOT_FOUND' };
      if (p.countryCode !== 'BD') return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION' };
      const e = state.economy[p.economyKey], bucket = state.finance[p.iso3];
      const model = { treasuryBalanceUsd: bucket.available };
      const amount = Number(action.amountUsd);
      if (action.type === 'borrow') {
        if (!(amount > 0) || amount > e.gdp * 0.05) return { ok: false, code: 'LOAN_TRANSACTION_LIMIT' };
        e.debt += amount;
        bucket.available += amount;
        return { ok: true, code: 'BORROW_POSTED', transactionId: action.transactionId };
      }
      if (action.type === 'institution-interest-accrual') {
        if (action.authorization !== 'OMEGA_GOVERNMENT_BANKING' || !action.institutionId || !action.contractId)
          return { ok: false, code: 'INSTITUTION_INTEREST_AUTHORIZATION_REQUIRED' };
        if (!(amount > 0)) return { ok: false, code: 'INSTITUTION_INTEREST_AMOUNT_INVALID' };
        e.debt += amount;
        return { ok: true, code: 'INSTITUTION_INTEREST_ACCRUED', transactionId: action.transactionId };
      }
      if (action.type === 'institution-debt-service') {
        if (action.authorization !== 'OMEGA_GOVERNMENT_BANKING' || !action.institutionId || !action.contractId)
          return { ok: false, code: 'INSTITUTION_DEBT_SERVICE_AUTHORIZATION_REQUIRED' };
        const principal = Number(action.principalPaidUsd), interest = Number(action.interestPaidUsd);
        if (!(amount > 0) || principal < 0 || interest < 0 || Math.abs(principal + interest - amount) > 0.02)
          return { ok: false, code: 'INSTITUTION_DEBT_SERVICE_SPLIT_INVALID' };
        if (amount > bucket.available + 0.01 || principal > e.debt + 0.01)
          return { ok: false, code: 'INSTITUTION_DEBT_SERVICE_BALANCE_INVALID' };
        e.debt = Math.max(0, e.debt - amount);
        bucket.available = Math.max(0, bucket.available - amount);
        return { ok: true, code: 'INSTITUTION_DEBT_SERVICE_POSTED', transactionId: action.transactionId };
      }
      return { ok: false, code: 'UNKNOWN_FINANCE_ACTION' };
    }
  };
  const rates = { USD: 1, BDT: 100, NGN: 1_000 };
  const fx = {
    VERSION: 'TEST_FX',
    init: async () => ({ initialized: true }),
    getProfiles: () => profiles,
    getCurrencyCode: p => p && p.sourceValues && p.sourceValues.currency_code || null,
    getRate: code => rates[String(code || '').toUpperCase()] ?? null,
    getCurrencies: () => [
      { code: 'USD', name: 'United States dollar' },
      { code: 'BDT', name: 'Bangladeshi Taka' },
      { code: 'NGN', name: 'Nigerian naira' }
    ],
    getState: () => ({ simulationDay: Math.floor(state.simulation.turn / 24) }),
    getPolicy: () => ({ currencyRegime: 'FLOAT', moneySupplyGrowthPct: 4 })
  };
  const dispatchedEvents=[];
  const eventListeners=new Map();
  class TestCustomEvent {
    constructor(type,init={}){this.type=type;this.detail=init.detail||null;}
  }
  const context = vm.createContext({
    console,
    CustomEvent:TestCustomEvent,
    dispatchEvent(event){dispatchedEvents.push(event);return true;},
    addEventListener(type,listener){if(!eventListeners.has(type))eventListeners.set(type,[]);eventListeners.get(type).push(listener);},
    OmegaGlobalTrade: {
      resolveCurrencyAgreement(buyer, seller, agreementId) {
        if (agreementId !== 'TEST-BILATERAL-FX' || buyer !== 'BGD' || seller !== 'NGA') return null;
        return { agreementId, buyerCountryId: 'BGD', sellerCountryId: 'NGA',
          buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'NGN',
          buyerRateLocalPerUsd: 100, sellerRateLocalPerUsd: 1000,
          rateQuoteBasis: 'LOCAL_CURRENCY_PER_USD', status: 'ACTIVE',
          acceptedBy: ['BGD', 'NGA'], effectiveTurn: 1, expiresTurn: 365 };
      }
    },
    setTimeout,
    clearTimeout,
    fetchResilient: async url => String(url).includes('minister_country_roster_manifest_v1.json') ? countryRoster : rules
  });
  context.gameState = state;
  context.Game = { state };
  context.OmegaBilateralTradeAgreementV1 = context.OmegaGlobalTrade;
  context.OmegaFinanceMinistry = finance;
  context.OmegaForexMonetaryEngine = fx;
  vm.runInContext(bankingSource, context, { filename: 'omega_government_banking_runtime_v1.js' });
  return { context, state, profiles, finance, fx, dispatchedEvents, eventListeners,
    fire(type,detail={}){for(const listener of eventListeners.get(type)||[])listener({type,detail});},
    bank: context.OmegaGovernmentBanking };
}

test('banking seeds USD clearing balances only from the existing Finance Treasury', async () => {
  const r = makeRuntime();
  const ready = await r.bank.init();
  assert.equal(ready.initialized, true);
  const account = r.bank.getCountryAccount('BGD');
  assert.equal(account.treasuryBalanceUsd, 1_000);
  assert.equal(account.homeCurrencyCode, 'BDT');
  assert.equal(account.accounts.find(x => x.currencyCode === 'USD').balance, 1_000);
  assert.equal(account.accounts.find(x => x.currencyCode === 'BDT').balance, 0);
  assert.equal(account.openingSource, 'FINANCE_TREASURY_MIRROR');
});

test('domestic FX conversion conserves portfolio value apart from its explicit fee', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const before = r.bank.getCountryAccount('BGD');
  const result = r.bank.convert({ countryId: 'BGD', amount: 100, fromCode: 'USD', toCode: 'BDT', idempotencyKey: 'BD-CONVERT-1' });
  assert.equal(result.ok, true);
  assert.equal(result.route, 'DIRECT_USD');
  assert.equal(result.amountTarget, 9_985);
  const after = r.bank.getCountryAccount('BGD');
  assert.equal(after.accounts.find(x => x.currencyCode === 'USD').balance, 900);
  assert.equal(after.accounts.find(x => x.currencyCode === 'BDT').balance, 9_985);
  assert.ok(Math.abs(after.treasuryBalanceUsd - (before.treasuryBalanceUsd - 0.15)) < 1e-7);
  assert.ok(Math.abs(after.accountPortfolioUsd - after.treasuryBalanceUsd) < 0.01);
});

test('BDT to NGN transfer settles through USD once and duplicate keys do not debit twice', async () => {
  const r = makeRuntime();
  await r.bank.init();
  r.bank.convert({ countryId: 'BGD', amount: 100, fromCode: 'USD', toCode: 'BDT', idempotencyKey: 'BD-FUND-1' });
  const beforeBuyer = r.bank.getCountryAccount('BGD').treasuryBalanceUsd;
  const beforeSeller = r.bank.getCountryAccount('NGA').treasuryBalanceUsd;
  const input = {
    sourceCountryId: 'BGD', destinationCountryId: 'NGA',
    fromCurrencyCode: 'BDT', toCurrencyCode: 'NGN',
    amount: 5_000, idempotencyKey: 'BD-NG-TRANSFER-1', reference: 'test import'
  };
  const first = r.bank.transfer(input);
  assert.equal(first.ok, true);
  assert.equal(first.transaction.status, 'SETTLED');
  assert.equal(first.transaction.settlementRoute, 'SOURCE_TO_USD_TO_TARGET');
  assert.equal(first.transaction.amountTarget, 49_925);
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').treasuryBalanceUsd - (beforeBuyer - 50)) < 1e-7);
  assert.ok(Math.abs(r.bank.getCountryAccount('NGA').treasuryBalanceUsd - (beforeSeller + 49.925)) < 1e-7);
  const second = r.bank.transfer(input);
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  const changedPayload = r.bank.transfer({ ...input, amount: 4_000 });
  assert.equal(changedPayload.ok, false);
  assert.equal(changedPayload.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').treasuryBalanceUsd - (beforeBuyer - 50)) < 1e-7);
  assert.ok(Math.abs(r.bank.getCountryAccount('NGA').treasuryBalanceUsd - (beforeSeller + 49.925)) < 1e-7);
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').accountPortfolioUsd - r.bank.getCountryAccount('BGD').treasuryBalanceUsd) < 0.01);
  assert.ok(Math.abs(r.bank.getCountryAccount('NGA').accountPortfolioUsd - r.bank.getCountryAccount('NGA').treasuryBalanceUsd) < 0.01);
});

test('a failed FX quote cannot create a conversion by guessing a missing rate', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const result = r.bank.transfer({
    sourceCountryId: 'BGD', destinationCountryId: 'NGA',
    fromCurrencyCode: 'BDT', toCurrencyCode: 'ZZZ',
    amount: 10, idempotencyKey: 'MISSING-RATE'
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'FX_RATE_UNAVAILABLE');
  assert.equal((r.bank.getState().ledger || []).length, 0);
});

test('non-USD international settlement is rejected without mutual currency agreement', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const result = r.bank.prepareTradeSettlement({
    authorization: 'OMEGA_GLOBAL_TRADE', settlementId: 'NO-BILATERAL-1', requestId: 'REQ-NO-BILATERAL',
    buyerCountryId: 'BGD', sellerCountryId: 'NGA', resourceId: 'iron_ore',
    buyerCurrency: 'BDT', sellerCurrency: 'NGN', buyerTotal: 10_000, sellerTotal: 100_000,
    paymentDelayTurns: 0
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'USD_DEFAULT_REQUIRES_BILATERAL_CURRENCY_AGREEMENT');
  assert.equal(r.bank.getState().ledger.filter(row => row.transactionId === 'NO-BILATERAL-1').length, 0);
});

test('International Banking exposes bilateral currency proposal, counterparty acceptance and active agreement records', () => {
  assert.match(bankingSource, /data-gbank-action="currency-proposal"/);
  assert.match(bankingSource, /data-gbank-action="currency-accept"/);
  assert.match(bankingSource, /data-gbank-action="currency-reject"/);
  assert.match(bankingSource, /rejectCurrencyAgreement\(/);
  assert.match(bankingSource, /data-gbank-currency-inbox/);
  assert.match(bankingSource, /data-gbank-currency-active-rows/);
  assert.match(bankingSource, /proposeCurrencyAgreement\(/);
  assert.match(bankingSource, /acceptCurrencyAgreement\(/);
  assert.match(bankingSource, /paymentDelayTurns/);
  assert.match(bankingSource, /BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE/);
  assert.doesNotMatch(bankingSource, /<option value="NETTING">/,
    'UI must not offer a payment rail that the authoritative settlement runtime cannot execute');
});

test('trade two-phase clearing debits buyer gross, returns tariff, credits seller, and is idempotent', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const quote = r.bank.prepareTradeSettlement({
    authorization: 'OMEGA_GLOBAL_TRADE', settlementId: 'TRADE-BDT-NGN-1', requestId: 'REQ-1',
    buyerCountryId: 'BGD', sellerCountryId: 'NGA', resourceId: 'iron_ore',
    buyerCurrency: 'BDT', sellerCurrency: 'NGN', buyerTotal: 10_000, sellerTotal: 100_000,
    currencyAgreementId: 'TEST-BILATERAL-FX', buyerRateLocalPerUsd: 100, sellerRateLocalPerUsd: 1000,
    paymentDelayTurns: 0, importTariffPct: 2.5
  });
  assert.equal(quote.ok, true);
  assert.equal(quote.buyerDebitUsd, 102.5);
  assert.equal(quote.sellerCreditUsd, 100);
  assert.equal(quote.tariffUsd, 2.5);
  assert.equal(r.bank.getReservedTreasuryUsd('BGD'), 102.5);

  // Simulate the authoritative Finance Runtime debit/credit actions:
  // Buyer: -102.50 gross +2.50 tariff, seller: +100.00 in USD.
  r.state.finance.BGD.available = 897.5;
  r.state.finance.BGD.available += 2.5;
  r.state.finance.NGA.available += 100;
  const result = r.bank.commitTradeSettlement({
    settlementId: 'TRADE-BDT-NGN-1',
    requestId: 'REQ-1',
    batchTransfers: [{ sourceBatchId: 'ORE-BATCH-1', sourceBatchIds: ['ORE-BATCH-1'], resourceId: 'iron_ore', quantity: 10, stage: 'RAW_EXTRACTED' }],
    createdBatchIds: ['TRADE:ORE-BATCH-1']
  });
  assert.equal(result.ok, true);
  assert.equal(result.transaction.status, 'SETTLED');
  assert.equal(result.transaction.batchTransfers.length, 1);
  assert.equal(result.transaction.createdBatchIds[0], 'TRADE:ORE-BATCH-1');
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').treasuryBalanceUsd - 900) < 1e-7);
  assert.ok(Math.abs(r.bank.getCountryAccount('NGA').treasuryBalanceUsd - 600) < 1e-7);
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').accountPortfolioUsd - 900) < 0.01);
  assert.ok(Math.abs(r.bank.getCountryAccount('NGA').accountPortfolioUsd - 600) < 0.01);
  assert.equal(r.bank.commitTradeSettlement({ settlementId: 'TRADE-BDT-NGN-1' }).duplicate, true);
  const changedQuote = r.bank.prepareTradeSettlement({
    authorization: 'OMEGA_GLOBAL_TRADE', settlementId: 'TRADE-BDT-NGN-1', requestId: 'REQ-1',
    buyerCountryId: 'BGD', sellerCountryId: 'NGA', resourceId: 'iron_ore',
    buyerCurrency: 'BDT', sellerCurrency: 'NGN', buyerTotal: 10_000, sellerTotal: 120_000,
    currencyAgreementId: 'TEST-BILATERAL-FX', buyerRateLocalPerUsd: 100, sellerRateLocalPerUsd: 1000,
    paymentDelayTurns: 0, importTariffPct: 2.5
  });
  assert.equal(changedQuote.ok, false);
  assert.equal(changedQuote.code, 'SETTLEMENT_ID_PAYLOAD_MISMATCH');
  assert.equal(r.bank.getState().ledger.filter(x => x.transactionId === 'TRADE-BDT-NGN-1' && x.status === 'SETTLED').length, 1);
});

test('delayed bank transfer reserves money until its due turn and releases the exact hold', async () => {
  const r = makeRuntime();
  await r.bank.init();
  r.bank.convert({ countryId: 'BGD', amount: 100, fromCode: 'USD', toCode: 'BDT', idempotencyKey: 'BD-FUND-DELAY' });
  const policy = r.bank.getCountryPolicy('BGD');
  const update = r.bank.updateTradePolicy({
    countryId: 'BGD',
    importTariffPct: policy.importTariffPct,
    defaultPaymentDelayTurns: 2,
    correspondentLimitUsd: policy.correspondentLimitUsd,
    dailyTransferLimitUsd: policy.dailyTransferLimitUsd,
    counterpartyRiskTolerancePct: policy.counterpartyRiskTolerancePct
  });
  assert.equal(update.ok, true);
  const payment = r.bank.transfer({
    sourceCountryId: 'BGD', destinationCountryId: 'NGA',
    fromCurrencyCode: 'BDT', toCurrencyCode: 'NGN', amount: 100,
    idempotencyKey: 'DELAYED-PAYMENT-1', reference: 'delayed test'
  });
  assert.equal(payment.ok, true);
  assert.equal(payment.pending, true);
  assert.equal(r.bank.getReservedTreasuryUsd('BGD'), 1);
  assert.ok(Math.abs(r.bank.getCountryAccount('BGD').availableTreasuryUsd - 998.85) < 1e-7);
  r.state.simulation.turn = payment.dueTurn;
  const settled = r.bank.processPendingTransfers();
  assert.equal(settled.length, 1);
  assert.equal(settled[0].ok, true);
  assert.equal(r.bank.getReservedTreasuryUsd('BGD'), 0);
  assert.equal(r.bank.getState().ledger.find(x => x.transactionId === 'DELAYED-PAYMENT-1').status, 'SETTLED');
});

test('a cancelled trade settlement ID cannot be reused for fresh debits', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const input = {
    authorization: 'OMEGA_GLOBAL_TRADE', settlementId: 'FINALIZED-TRADE-1',
    requestId: 'REQ-FINALIZED-1', buyerCountryId: 'BGD', sellerCountryId: 'NGA',
    resourceId: 'iron_ore', buyerCurrency: 'BDT', sellerCurrency: 'NGN',
    buyerTotal: 10000, sellerTotal: 100000, currencyAgreementId: 'TEST-BILATERAL-FX',
    buyerRateLocalPerUsd: 100, sellerRateLocalPerUsd: 1000, paymentDelayTurns: 0, importTariffPct: 2.5
  };
  const quote = r.bank.prepareTradeSettlement(input);
  assert.equal(quote.ok, true);
  assert.equal(r.bank.cancelTradeSettlement('FINALIZED-TRADE-1', 'TEST_ROLLBACK').ok, true);
  const retry = r.bank.prepareTradeSettlement(input);
  assert.equal(retry.ok, false);
  assert.equal(retry.code, 'SETTLEMENT_ID_FINALIZED');
  assert.equal(r.bank.getState().ledger.filter(x => x.transactionId === 'FINALIZED-TRADE-1' && x.status === 'SETTLED').length, 0);
});

test('World Bank liquidity funding requires consent token, protects lender reserves, and settles interest exactly once', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const funding = r.bank.fundWorldBankLiquidity;
  assert.equal(typeof funding, 'function');
  const denied = funding({ action: 'DRAW', countryId: 'NG', contractId: 'WBF-NGA-A', amountUsd: 20, minimumReserveUsd: 100 });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'INSTITUTION_AUTHORIZATION_REQUIRED');

  const before = r.state.finance.NGA.available;
  const reserveRejected = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'DRAW', countryId: 'NG',
    contractId: 'WBF-NGA-A', amountUsd: 100, minimumReserveUsd: 450
  });
  assert.equal(reserveRejected.ok, false);
  assert.equal(reserveRejected.code, 'LENDER_RESERVE_GUARD');
  assert.equal(r.state.finance.NGA.available, before);

  const draw = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'DRAW', countryId: 'NG',
    contractId: 'WBF-NGA-A', amountUsd: 20, minimumReserveUsd: 400,
    annualInterestRatePct: 3.5, termYears: 5
  });
  assert.equal(draw.ok, true);
  assert.equal(r.state.finance.NGA.available, before - 20);
  assert.equal(draw.claim.outstandingPrincipalUsd, 20);
  const duplicateDraw = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'DRAW', countryId: 'NG',
    contractId: 'WBF-NGA-A', amountUsd: 20, minimumReserveUsd: 400,
    annualInterestRatePct: 3.5, termYears: 5
  });
  assert.equal(duplicateDraw.ok, true);
  assert.equal(duplicateDraw.duplicate, true);

  const accrued = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'ACCRUE', countryId: 'NG',
    contractId: 'WBF-NGA-A', accrualId: 'WBF-NGA-A:TURN:2', amountUsd: 5
  });
  assert.equal(accrued.ok, true);
  const accruedDuplicate = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'ACCRUE', countryId: 'NG',
    contractId: 'WBF-NGA-A', accrualId: 'WBF-NGA-A:TURN:2', amountUsd: 5
  });
  assert.equal(accruedDuplicate.ok, true);
  assert.equal(accruedDuplicate.duplicate, true);
  assert.equal(accruedDuplicate.claim.accruedInterestUsd, 5);

  const repayment = funding({
    authorization: 'OMEGA_WORLD_BANK_LENDING', action: 'REPAY', countryId: 'NG',
    contractId: 'WBF-NGA-A', amountUsd: 25, principalPaidUsd: 20, interestPaidUsd: 5
  });
  assert.equal(repayment.ok, true);
  assert.equal(r.state.finance.NGA.available, before + 5);
  assert.equal(repayment.claim.status, 'REPAID');
  assert.equal(repayment.claim.outstandingPrincipalUsd, 0);
});


test('canonical central-bank register covers exactly 197 ISO3 countries and preserves missing-data states', async () => {
  const r = makeRuntime();
  const ready = await r.bank.init();
  assert.equal(ready.centralBankRegistryReady, true);
  assert.equal(ready.centralBankRosterCount, 197);
  const rows = r.bank.getCentralBanks();
  assert.equal(rows.length, 197);
  assert.equal(r.bank.getCentralBank('BGD').countryName, 'Bangladesh');
  assert.equal(r.bank.getCentralBank('BD').countryCode, 'BGD');
  assert.equal(r.bank.getCentralBank('ZWE').countryName, 'Zimbabwe');
  assert.equal(r.bank.getCentralBank('AFG').dataStatus, 'তথ্য অনুপস্থিত');
  assert.equal(r.bank.getCentralBank('AFG').exchangeRateLocalPerUsd, null);
  assert.equal(r.bank.getCentralBank('AFG').reservesUsd, null);
  assert.equal(rows.filter(row => row.currencyCode === 'EUR').every(row => row.monetaryPolicyAuthority.includes('European Central Bank')), true);
});

test('institution applications, approvals and disbursement use one Finance Treasury and national debt', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const beforeDebt = r.state.economy.BANGLADESH.debt;
  const beforeCash = r.state.finance.BGD.available;
  const request = {
    countryId: 'BGD', institutionId: 'ADB', programId: 'INFRASTRUCTURE',
    amountUsd: 5_000_000, termYears: 5, graceYears: 1,
    requestId: 'ADB-BGD-APPLICATION-1'
  };
  const application = r.bank.requestInstitutionFinance(request);
  assert.equal(application.ok, true);
  assert.equal(application.application.status, 'APPROVED_PENDING_ACCEPTANCE');
  assert.equal(application.application.routedToCountryCount, 196);
  const inboxEvents=r.dispatchedEvents.filter(event=>event.type==='OMEGA_IB_COUNTRY_INBOX_BATCH_UPDATED');
  assert.equal(inboxEvents.length,1,'one batch notification is emitted instead of 196 global events');
  assert.equal(inboxEvents[0].detail.recipientCount,196);
  assert.equal(inboxEvents[0].detail.recipientCountryCodes.length,196);
  const storedNetwork=r.state.governmentBanking.institutionNetwork;
  assert.equal(storedNetwork.notificationQueue.length,1,
    'a broadcast should be stored once instead of copied into 196 country arrays');
  assert.equal(Object.keys(storedNetwork.inboxByCountry).length,0,
    'country inbox copies should be created only for direct bilateral messages');
  const bankInbox = r.bank.getCountryInbox('NGA');
  assert.equal(bankInbox.length, 1);
  assert.equal(bankInbox[0].requestId, request.requestId);
  assert.equal(bankInbox[0].borrowerCountryCode, 'BGD');
  assert.equal(bankInbox[0].recipientCountryCode, 'NGA');
  assert.equal(Object.keys(storedNetwork.inboxByCountry).length,0,
    'reading a broadcast inbox must not persist another duplicate message');
  assert.equal(r.bank.getCountryInbox('BGD').length, 0,
    'the borrower must not receive its own request as an inbound loan-seeking notification');
  const duplicate = r.bank.requestInstitutionFinance(request);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  const changed = r.bank.requestInstitutionFinance({ ...request, amountUsd: 4_000_000 });
  assert.equal(changed.ok, false);
  assert.equal(changed.code, 'INSTITUTION_IDEMPOTENCY_CONFLICT');
  assert.equal(r.state.finance.BGD.available, beforeCash, 'application approval must not disburse before acceptance');

  const accepted = r.bank.acceptInstitutionOffer({ requestId: request.requestId });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.code, 'INSTITUTION_FINANCE_DISBURSED');
  assert.equal(r.state.economy.BANGLADESH.debt, beforeDebt + 5_000_000);
  assert.equal(r.state.finance.BGD.available, beforeCash + 5_000_000);
  const repeated = r.bank.acceptInstitutionOffer({ requestId: request.requestId });
  assert.equal(repeated.ok, true);
  assert.equal(repeated.duplicate, true);
  assert.equal(r.bank.getInstitutionNetwork().activeContracts, 1);
});

test('institution repayments update Finance debt and Treasury once, with player-country isolation', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const requestId = 'ADB-BGD-REPAYMENT-1';
  const accepted = r.bank.requestInstitutionFinance({
    countryId: 'BGD', institutionId: 'ADB', programId: 'INFRASTRUCTURE',
    amountUsd: 5_000_000, termYears: 5, graceYears: 1, requestId
  });
  assert.equal(accepted.ok, true);
  const issue = r.bank.acceptInstitutionOffer({ requestId });
  assert.equal(issue.ok, true);
  const contract = issue.contract;
  const cashBefore = r.state.finance.BGD.available;
  const debtBefore = r.state.economy.BANGLADESH.debt;
  const payment = r.bank.repayInstitutionFinance({ contractId: contract.contractId, amountUsd: 1_000_000 });
  assert.equal(payment.ok, true);
  assert.equal(payment.code, 'INSTITUTION_REPAYMENT_POSTED');
  assert.equal(payment.contract.totalPrincipalPaidUsd, 1_000_000);
  assert.equal(r.state.finance.BGD.available, cashBefore - 1_000_000);
  assert.equal(r.state.economy.BANGLADESH.debt, debtBefore - 1_000_000);
  const network = r.bank.getInstitutionNetwork();
  assert.equal(network.activeContracts, 1);
  assert.equal(network.outstandingPrincipalUsd, 4_000_000);
  r.state.simulation.playerCountryId = 'USA';
  const denied = r.bank.repayInstitutionFinance({ contractId: contract.contractId, amountUsd: 1 });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'PLAYER_COUNTRY_SCOPE_VIOLATION');
});

test('institution contract scheduler advances only once per committed turn and never processes another country', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const requestId = 'ADB-BGD-TURN-1';
  const application = r.bank.requestInstitutionFinance({
    countryId: 'BGD', institutionId: 'ADB', programId: 'INFRASTRUCTURE',
    amountUsd: 5_000_000, termYears: 5, graceYears: 1, requestId
  });
  assert.equal(application.ok, true);
  const issued = r.bank.acceptInstitutionOffer({ requestId });
  assert.equal(issued.ok, true);
  const debtBefore = r.state.economy.BANGLADESH.debt;
  const event = { detail: { turn: 2, stepDurationMs: 86400000 } };
  const first = r.bank.processInstitutionContracts(event);
  assert.equal(first.ok, true);
  assert.equal(first.processed, 1);
  assert.ok(first.interestAccruedUsd > 0);
  const accrued = r.bank.getInstitutionNetwork().contracts[0].accruedInterestUsd;
  assert.ok(Math.abs(r.state.economy.BANGLADESH.debt - (debtBefore + accrued)) < 0.01,
    'contract interest must be posted into the authoritative national debt once');
  const replay = r.bank.processInstitutionContracts(event);
  assert.equal(replay.ok, true);
  assert.equal(replay.cached, true);
  assert.equal(replay.processed, 0);
  assert.equal(r.bank.getInstitutionNetwork().contracts[0].accruedInterestUsd, accrued);
  assert.equal(r.state.economy.BANGLADESH.debt, debtBefore + accrued,
    'replayed turns must not post duplicate institutional interest');
});


test('autonomous NPC loan requests enter only other countries private inboxes and never the active player inbox', async () => {
  const r = makeRuntime();
  await r.bank.init();
  r.context.OmegaWorldBankLending = {
    diagnostics: () => ({ initialized: true, referenceUpdatedAt: '2026-12-01' }),
    getCountryFacts: code => code === 'AFG' ? {
      economicDataAvailable: true, dataConfidencePct: 90,
      gdpUsd: 10_000_000_000, reservesUsd: 200_000_000,
      reservesToGdpPct: 2, fiscalBalanceToGdpPct: -8,
      gdpGrowthPct: -2, debtToGdpPct: 150, inflationPct: 25,
      dataSources: { gdpUsd: { source: 'WORLD_BANK_WDI_V2', year: 2024 } }
    } : null
  };
  const result = r.bank.processAutonomousLoanNeeds({ detail: { turn: 5 } });
  assert.equal(result.ok, true);
  assert.equal(result.created, 1);
  assert.equal(result.playerNotifications, 0);
  const afghanistanRequest = r.bank.getCountryInbox('NGA').find(row => row.borrowerCountryCode === 'AFG');
  assert.ok(afghanistanRequest, 'Nigeria inbox should receive Afghanistan’s private financing request');
  assert.equal(r.bank.getCountryInbox('BGD').some(row => row.borrowerCountryCode === 'AFG'), false,
    'the active player must not see another country’s loan-seeking alert');
  assert.equal(r.bank.getInstitutionNetwork().applications.some(row => row.source === 'NPC_AUTONOMOUS_LOAN_NEED'), false,
    'NPC applications must not leak into the player-only application queue');
});

test('country-to-country sovereign loan requires lender offer and borrower acceptance, then settles both treasuries',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,purpose:'infrastructure',requestId:'TEST-CBL-BGD-NGA'});
  assert.equal(request.ok,true);
  assert.equal(request.request.status,'REQUESTED');
  assert.equal(r.bank.getCountryInbox('NGA').some(row=>row.requestId==='TEST-CBL-BGD-NGA'),true);

  r.state.simulation.playerCountryId='NGA';
  const offer=r.bank.respondToCountryLoanRequest({requestId:'TEST-CBL-BGD-NGA',decision:'OFFER',
    amountUsd:100,annualInterestRatePct:5,termYears:5,graceYears:0});
  assert.equal(offer.ok,true,JSON.stringify(offer));
  assert.equal(offer.request.status,'OFFERED');
  assert.equal(r.state.finance.NGA.available,500,'an offer must not move lender cash');
  assert.equal(r.state.finance.BGD.available,1000,'an offer must not credit the borrower');

  r.state.simulation.playerCountryId='BGD';
  const accepted=r.bank.acceptCountryLoanOffer({requestId:'TEST-CBL-BGD-NGA'});
  assert.equal(accepted.ok,true,JSON.stringify(accepted));
  assert.equal(accepted.contract.status,'ACTIVE');
  assert.equal(r.state.finance.NGA.available,400);
  assert.equal(r.state.finance.BGD.available,1100);
  assert.equal(r.state.economy.BANGLADESH.debt,400000100);
  assert.equal(r.bank.getInstitutionOutstandingBalance('BGD'),100,
    'Finance policy-rate accrual must exclude the bilateral contract principal');
  r.state.simulation.turn=2;
  const serviced=r.bank.processBilateralCountryLoanContracts({detail:{simulationTurn:2,stepDurationMs:86400000}});
  assert.equal(serviced.ok,true,JSON.stringify(serviced));
  const contractAfterInterest=r.bank.getCountryBilateralLoans('BGD').contracts[0];
  assert.ok(contractAfterInterest.accruedInterestUsd>0);
  assert.ok(Math.abs(r.bank.getInstitutionOutstandingBalance('BGD')-
    (contractAfterInterest.outstandingPrincipalUsd+contractAfterInterest.accruedInterestUsd))<0.000001,
    'bilateral principal and separately accrued interest stay excluded from general Finance policy interest');
  const repaid=r.bank.repayCountryLoan({contractId:accepted.contract.contractId,
    amountUsd:contractAfterInterest.outstandingPrincipalUsd+contractAfterInterest.accruedInterestUsd,
    transactionId:'TEST-CBL-BGD-NGA-REPAY'});
  assert.equal(repaid.ok,true,JSON.stringify(repaid));
  assert.equal(repaid.contract.status,'REPAID');
  assert.ok(Math.abs(r.state.finance.NGA.available-500.01369863013696)<0.00001);
  assert.ok(Math.abs(r.state.finance.BGD.available-999.986301369863)<0.00001);
  assert.equal(r.state.economy.BANGLADESH.debt,400000000);
  assert.equal(r.bank.getInstitutionOutstandingBalance('BGD'),0);
  const duplicate=r.bank.acceptCountryLoanOffer({requestId:'TEST-CBL-BGD-NGA'});
  assert.equal(duplicate.ok,false,'disbursed requests cannot be accepted twice');
});

test('NPC bilateral terms stay in the deterministic 3–7% band for NPC-to-NPC loans',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,purpose:'infrastructure',requestId:'NPC-BAND-BGD-NGA'});
  assert.equal(request.ok,true);
  r.state.simulation.playerCountryId='USA';
  const first=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:5}});
  assert.equal(first.ok,true);
  assert.equal(first.accepted,1);
  const data=r.bank.getCountryBilateralLoans('BGD');
  assert.equal(data.contracts.length,1);
  assert.ok(data.contracts[0].annualInterestRatePct>=3&&data.contracts[0].annualInterestRatePct<=7);
  const quote=data.contracts[0].annualInterestRatePct;
  assert.equal(r.state.finance.NGA.available,400);
  assert.equal(r.state.finance.BGD.available,1100);
  r.state.simulation.turn=10;
  const replay=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:10}});
  assert.equal(replay.ok,true);
  assert.equal(r.bank.getCountryBilateralLoans('BGD').contracts[0].annualInterestRatePct,quote);
});

test('player borrower can counter an NPC offer and receives a deterministic counter before accepting',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,purpose:'infrastructure',requestId:'PLAYER-COUNTER-BGD-NGA'});
  assert.equal(request.ok,true);
  const openingBorrowerCash=r.state.finance.BGD.available;
  const openingLenderCash=r.state.finance.NGA.available;
  const initial=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:5}});
  assert.equal(initial.ok,true);
  assert.equal(initial.offered,1);
  const offered=r.bank.getCountryBilateralLoans('BGD').offersReceived.find(row=>row.requestId==='PLAYER-COUNTER-BGD-NGA');
  assert.ok(offered);
  assert.ok(offered.annualInterestRatePct>=3&&offered.annualInterestRatePct<=7);
  const counter=r.bank.counterCountryLoanOffer({requestId:'PLAYER-COUNTER-BGD-NGA',
    amountUsd:90,annualInterestRatePct:2.5,termYears:6,graceYears:0});
  assert.equal(counter.ok,true,JSON.stringify(counter));
  assert.equal(counter.request.status,'COUNTERED');
  assert.equal(counter.request.counterTerms.annualInterestRatePct,2.5);
  assert.equal(r.state.finance.BGD.available,openingBorrowerCash);
  assert.equal(r.state.finance.NGA.available,openingLenderCash);
  r.state.simulation.turn=10;
  const reply=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:10}});
  assert.equal(reply.ok,true);
  const returned=r.bank.getCountryBilateralLoans('BGD').offersReceived.find(row=>row.requestId==='PLAYER-COUNTER-BGD-NGA');
  assert.ok(returned);
  assert.equal(returned.status,'OFFERED');
  assert.ok(returned.annualInterestRatePct>=3&&returned.annualInterestRatePct<=7);
  assert.ok(returned.annualInterestRatePct<offered.annualInterestRatePct,
    'NPC should counter a below-minimum player rate with a compromise rate');
  assert.ok(returned.termYears<=6,
    'NPC may shorten maturity to compensate for the lower negotiated rate');
  assert.equal(r.state.finance.BGD.available,openingBorrowerCash);
  assert.equal(r.state.finance.NGA.available,openingLenderCash);
  const accepted=r.bank.acceptCountryLoanOffer({requestId:'PLAYER-COUNTER-BGD-NGA'});
  assert.equal(accepted.ok,true,JSON.stringify(accepted));
  assert.equal(accepted.contract.status,'ACTIVE');
  assert.equal(r.state.finance.BGD.available,openingBorrowerCash+returned.offeredAmountUsd);
  assert.equal(r.state.finance.NGA.available,openingLenderCash-returned.offeredAmountUsd);
});

test('player loan applications carry a negotiated rate proposal and lender quote deadlines without moving Treasury funds',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const openingBorrower=r.state.finance.BGD.available;
  const openingLender=r.state.finance.NGA.available;
  const quote=r.bank.getCountryBilateralLoanQuote('BGD','NGA',5);
  assert.equal(quote.ok,true);
  assert.ok(quote.annualInterestRatePct>=3&&quote.annualInterestRatePct<=7);
  assert.equal(quote.responseReviewIntervalTurns,5);
  assert.equal(quote.requestExpiryTurns,30);
  assert.equal(r.bank.getCurrentTurn(),1);

  const proposal={borrowerCountryCode:'BGD',lenderCountryCode:'NGA',amountUsd:100,
    purpose:'infrastructure',annualInterestRatePct:4.25,termYears:5,graceYears:0,
    requestId:'PLAYER-INITIAL-PROPOSAL-BGD-NGA'};
  const sent=r.bank.requestCountryLoan(proposal);
  assert.equal(sent.ok,true,JSON.stringify(sent));
  assert.equal(sent.request.status,'COUNTERED');
  assert.equal(sent.request.counterTerms.amountUsd,100);
  assert.equal(sent.request.counterTerms.annualInterestRatePct,4.25);
  assert.equal(sent.request.counterTerms.termYears,5);
  assert.equal(sent.request.counterTerms.graceYears,0);
  assert.equal(sent.request.expiresTurn,31);
  assert.equal(r.bank.getCountryInbox('NGA').find(row=>row.requestId===proposal.requestId).requestStatus,'COUNTERED');
  assert.equal(r.state.finance.BGD.available,openingBorrower);
  assert.equal(r.state.finance.NGA.available,openingLender,
    'a submitted proposed rate and maturity must not disburse or reserve Treasury cash');

  const duplicate=r.bank.requestCountryLoan(proposal);
  assert.equal(duplicate.ok,true);
  assert.equal(duplicate.duplicate,true);
  const changed=r.bank.requestCountryLoan({...proposal,annualInterestRatePct:4.5});
  assert.equal(changed.ok,false);
  assert.equal(changed.code,'BILATERAL_REQUEST_IDEMPOTENCY_CONFLICT');

  const institution=r.bank.getInstitutions().find(row=>row.id==='ADB');
  assert.ok(institution&&institution.programs.length>0);
  const institutionalQuote=r.bank.getInstitutionLoanQuote('BGD','ADB',institution.programs[0].id);
  assert.equal(institutionalQuote.ok,true);
  assert.equal(institutionalQuote.institutionId,'ADB');
  assert.ok(Number.isFinite(institutionalQuote.annualInterestRatePct));
  assert.ok(Number.isFinite(institutionalQuote.amountLimitUsd));
});

test('every country exposes borrower, lender and bank-rate education without inventing bank balance sheets',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const policy=r.bank.getCountryLoanPolicy('BGD');
  assert.equal(policy.countryCode,'BGD');
  assert.equal(typeof policy.borrower.whenToBorrow,'string');
  assert.equal(typeof policy.borrower.whenToAvoid,'object');
  assert.equal(typeof policy.lender.whenToLend,'string');
  assert.equal(typeof policy.lender.whenToAvoid,'string');
  assert.equal(policy.negotiation.npcRateMinPct,3);
  assert.equal(policy.negotiation.npcRateMaxPct,7);
  assert.equal(policy.negotiation.playerNegotiationMinPct,2);
  assert.equal(policy.negotiation.playerNegotiationMaxPct,18);
  assert.equal(policy.bank.targetNetInterestSpreadMinPct,3);
  assert.equal(policy.bank.targetNetInterestSpreadMaxPct,5);
  assert.ok(['HEALTHY','THIN','WIDE'].includes(policy.bank.spreadStatus));
  assert.equal(policy.bank.balanceSheetStatus,'NO_VERIFIED_OPENING_COMMERCIAL_BANK_BALANCE_SHEET');
  const directory=r.bank.getDomesticBankingDirectory();
  assert.equal(directory.length,197);
  assert.ok(directory.every(row=>row.rateGuidance&&row.modeledRates&&row.balanceSheet));
});

test('international banking workspace renders loan application, country request, counter and policy controls',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,
    purpose:'infrastructure',requestId:'RENDER-CBL-BGD-NGA'});
  assert.equal(request.ok,true);
  const decision=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:5}});
  assert.equal(decision.ok,true);
  assert.equal(decision.offered,1);
  const host={innerHTML:'',setAttribute(name,value){this[name]=value;}};
  const rendered=await r.bank.renderInternationalBankingPanel(host);
  assert.equal(rendered.ok,true);
  assert.match(host.innerHTML,/data-gbank-action="institution-request"/);
  assert.match(host.innerHTML,/data-gbank-action="bilateral-request"/);
  assert.match(host.innerHTML,/data-gbank-action="bilateral-counter"/);
  assert.match(host.innerHTML,/data-gbank-action="bilateral-accept"/);
  assert.match(bankingSource,/data-gbank-action="bilateral-reject"/,
    "the lender decision form remains available whenever an incoming request is pending");
  assert.match(host.innerHTML,/data-gbank-action="transfer"/);
  assert.match(host.innerHTML,/data-gbank-action="currency-proposal"/);
  assert.match(host.innerHTML,/data-gbank-action="policy"/);
  assert.match(host.innerHTML,/data-gbank-policy-country/);
  assert.match(host.innerHTML,/data-gbank-view-tab="transfers"/);
  assert.match(host.innerHTML,/data-gbank-view-tab="currency"/);
  assert.match(host.innerHTML,/data-gbank-view-tab="international-finance"/);
  assert.match(host.innerHTML,/data-gbank-workspace-tab="institutions"/);
  assert.match(host.innerHTML,/data-gbank-workspace-tab="bilateral"/);
  assert.match(host.innerHTML,/data-gbank-workspace-tab="world-bank"/);
  assert.match(host.innerHTML,/data-gbank-bilateral-outbox-rows/);
  assert.match(host.innerHTML,/data-gbank-jump="gbank-sent-requests"/);
  assert.match(host.innerHTML,/name="annualInterestRatePct" type="number" min="2" max="18"/);
  assert.doesNotMatch(host.innerHTML,
    /\bgame\b|\bsimulation\b|\bsimulated\b|game-only|real-money|real-world|not real/i);
});


test('sent country-loan requests show lender offers and completed acceptance to the borrower',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,
    purpose:'infrastructure',requestId:'OUTBOX-BGD-NGA-STATUS'});
  assert.equal(request.ok,true);
  const host={innerHTML:'',setAttribute(name,value){this[name]=value;}};
  await r.bank.renderInternationalBankingPanel(host);
  assert.match(host.innerHTML,/Waiting for lender response/,
    'the request must be visible immediately after it is sent');
  const decision=r.bank.processAutonomousBilateralLoanDecisions({detail:{turn:5}});
  assert.equal(decision.ok,true);
  assert.equal(decision.offered,1);
  await r.bank.renderInternationalBankingPanel(host);
  assert.match(host.innerHTML,/Offer received · acceptance pending/,
    'an NPC lender offer must be visible in the sent request history');
  const accepted=r.bank.acceptCountryLoanOffer({requestId:'OUTBOX-BGD-NGA-STATUS'});
  assert.equal(accepted.ok,true);
  await r.bank.renderInternationalBankingPanel(host);
  assert.match(host.innerHTML,/Loan accepted · funds transferred/,
    'the sent request history must show when the borrower accepted and disbursement settled');
  assert.match(host.innerHTML,/data-gbank-bilateral-request-status="DISBURSED"/);
});

test('counter-offer API is restricted to the active borrower country',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const request=r.bank.requestCountryLoan({lenderCountryCode:'NGA',amountUsd:100,requestId:'COUNTER-SCOPE-BGD-NGA'});
  assert.equal(request.ok,true);
  r.state.simulation.playerCountryId='USA';
  const denied=r.bank.counterCountryLoanOffer({requestId:'COUNTER-SCOPE-BGD-NGA',amountUsd:100,
    annualInterestRatePct:5,termYears:5,graceYears:0});
  assert.equal(denied.ok,false);
  assert.equal(denied.code,'PLAYER_BORROWER_COUNTRY_SCOPE_VIOLATION');
});

test('Finance updates reconcile only the affected materialized country', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  for(const code of ['BGD','NGA','USA'])r.bank.getCountryAccount(code);
  const books=r.state.governmentBanking.accountsByCountry;
  assert.equal(books.BGD.lastReconciliationTurn,1);
  assert.equal(books.NGA.lastReconciliationTurn,1);
  assert.equal(books.USA.lastReconciliationTurn,1);
  r.state.simulation.turn=2;
  r.fire('OMEGA_FINANCE_STATE_UPDATED',{countryCode:'NGA',turn:2});
  assert.equal(books.NGA.lastReconciliationTurn,2,
    'the changed country account must be reconciled against its updated Finance Treasury');
  assert.equal(books.BGD.lastReconciliationTurn,1,
    'an unrelated player-country book must not be rescanned for an NPC update');
  assert.equal(books.USA.lastReconciliationTurn,1,
    'an unrelated country book must not be rescanned');
});

test('banking panel keeps heavy sections lazy and refreshes only requested sections',()=>{
  const refreshStart=bankingSource.indexOf('function refreshPanel(options)');
  const refreshEnd=bankingSource.indexOf('function installObserver()',refreshStart);
  assert.ok(refreshStart>=0&&refreshEnd>refreshStart);
  const refreshSource=bankingSource.slice(refreshStart,refreshEnd);
  assert.ok(refreshSource.includes('rankingDirectory && rankingDirectory.open'),
    'all-country ranking work must run only when the ranking directory is expanded');
  assert.ok(refreshSource.includes('centralRows && centralDirectory.open'),
    'the 197-country central-bank table must not be rebuilt while its directory is closed');
  assert.ok(refreshSource.includes("wants('accounts')"),
    'account rows are refreshed only when the account section is requested');
  assert.ok(refreshSource.includes("wants('institutions')"),
    'institution rows are refreshed only when the institution section is requested');
  assert.ok(refreshSource.includes('data-loaded-revision'),
    'expanded heavy sections retain section-specific data revision checkpoints');
  assert.ok(bankingSource.includes('data-gbank-ranking-directory'),
    'the international ranking table must have an explicit lazy-load boundary');
  assert.ok(bankingSource.includes('function reconcileKnownCountry(countryValue, options)'),
    'Finance state changes must use country-scoped reconciliation');
});


test('Finance events rebuild only the changed economic-board country row and keep turn-stable rows cached', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const factCalls=[];
  const factsByCountry={
    BGD:{gdpUsd:1000000000,debtUsd:400000000,debtToGdpPct:40,inflationPct:8,gdpGrowthPct:4,
      reservesUsd:30000000000,reservesToGdpPct:30,fiscalBalanceToGdpPct:-2,currentAccountToGdpPct:-1,
      reservesDataComparable:true,dataConfidencePct:90,simulationDataAvailable:true,economicDataAvailable:true,
      currencyCode:'BDT',fxRateLocalPerUsd:100,dataSources:{}},
    NGA:{gdpUsd:800000000,debtUsd:500000000,debtToGdpPct:62.5,inflationPct:20,gdpGrowthPct:2,
      reservesUsd:10000000000,reservesToGdpPct:12.5,fiscalBalanceToGdpPct:-3,currentAccountToGdpPct:1,
      reservesDataComparable:true,dataConfidencePct:90,simulationDataAvailable:true,economicDataAvailable:true,
      currencyCode:'NGN',fxRateLocalPerUsd:1000,dataSources:{}},
    USA:{gdpUsd:20000000000,debtUsd:10000000000,debtToGdpPct:50,inflationPct:3,gdpGrowthPct:2,
      reservesUsd:500000000000,reservesToGdpPct:25,fiscalBalanceToGdpPct:-4,currentAccountToGdpPct:-1,
      reservesDataComparable:true,dataConfidencePct:95,simulationDataAvailable:true,economicDataAvailable:true,
      currencyCode:'USD',fxRateLocalPerUsd:1,dataSources:{}}
  };
  r.context.OmegaWorldBankLending={
    diagnostics:()=>({referenceUpdatedAt:'2026-12-18',referenceStatus:'AVAILABLE'}),
    getCountryFacts(code){factCalls.push(code);return factsByCountry[code]||null;},
    getReferenceCountry(){return{data:{}};}
  };
  const first=r.bank.getInternationalBankingRankings();
  assert.equal(first.countryCount,197);
  assert.deepEqual(factCalls.sort(),['BGD','NGA','USA']);
  const afterFirst=r.bank.diagnostics();
  assert.equal(afterFirst.economicBoardCountryRowsRecomputed,197);
  factCalls.length=0;
  r.bank.getInternationalBankingRankings();
  assert.deepEqual(factCalls,[],'an unchanged ranking read must use its cached country rows');

  factsByCountry.NGA={...factsByCountry.NGA,debtToGdpPct:155,debtUsd:1240000000};
  r.state.simulation.turn=2;
  r.fire('OMEGA_FINANCE_STATE_UPDATED',{countryCode:'NGA',turn:2,action:'sovereign-debt-update'});
  const afterEvent=r.bank.diagnostics();
  assert.equal(afterEvent.bankingPanelDataRevision,afterFirst.bankingPanelDataRevision,
    'a country Finance event must not bump the shared/global banking data revision');
  assert.equal(afterEvent.economicBoardDirtyCountryCount,1,
    'only the named country is marked dirty');
  factCalls.length=0;
  const updated=r.bank.getInternationalBankingRankings();
  assert.deepEqual(factCalls,['NGA'],
    'rebuilding a ranking after one country change may reread only that country facts');
  assert.equal(updated.allCountries.find(row=>row.countryCode==='NGA').debtToGdpPct,155);
  assert.equal(r.bank.diagnostics().economicBoardCountryRowsRecomputed,198);

  r.state.simulation.turn=3;
  factCalls.length=0;
  r.bank.getInternationalBankingRankings();
  assert.deepEqual(factCalls,[],
    'the passage of a turn alone must not invalidate 197 unchanged country rows');

  factsByCountry.USA={...factsByCountry.USA,inflationPct:12};
  r.fire('OMEGA_MACRO_STABILITY_TURN_PROCESSED',{
    turn:4,processed:1,playerCountryCode:'BGD',updatedCountryCodes:['USA']
  });
  assert.equal(r.bank.diagnostics().economicBoardDirtyCountryCount,1,
    'macro scheduler output must dirty only its explicit updatedCountryCodes');
  factCalls.length=0;
  r.bank.getInternationalBankingRankings();
  assert.deepEqual(factCalls,['USA'],
    'macro stability updates must refresh only the country rows named by the event');
  r.fire('OMEGA_MACRO_STABILITY_STATE_UPDATED',{countryCode:'BGD',action:'set-controls'});
  assert.equal(r.bank.diagnostics().economicBoardDirtyCountryCount,1,
    'a macro policy action must dirty only its country even when the prior row set is clean');
});

test('banking refreshes are section-scoped and country updates patch only the matching directory row',()=>{
  const queueStart=bankingSource.indexOf('function queuePanelRefresh(sections, countryCode, globalRefresh)');
  const refreshStart=bankingSource.indexOf('function refreshPanel(options)');
  const refreshEnd=bankingSource.indexOf('function installObserver()',refreshStart);
  assert.ok(queueStart>=0&&refreshStart>queueStart&&refreshEnd>refreshStart);
  const refresh=bankingSource.slice(refreshStart,refreshEnd);
  assert.match(refresh,/wants\('accounts'\)/);
  assert.match(refresh,/wants\('ledger'\)/);
  assert.match(refresh,/wants\('institutions'\)/);
  assert.match(refresh,/refreshEconomicCountryRow\(panel, code/);
  assert.match(refresh,/refreshCentralBankCountryRow\(panel, code/);
  assert.ok(refresh.includes('updateEconomicCountryRankCells(panel, rankings)'),
    'country score changes update cached rank cells without rebuilding unchanged source rows');
  assert.ok(refresh.includes("wants('economicFx')"),
    'FX ticks update visible quote cells without rebuilding the economic table');
  assert.ok(refresh.includes("wants('centralBankFx')"),
    'FX ticks update central-bank quotes without reloading country identities');
  assert.match(bankingSource,/data-gbank-economic-donor-rank/);
  assert.match(bankingSource,/data-gbank-central-fx-rate/);
  assert.match(bankingSource,/data-gbank-economic-country=/);
  assert.match(bankingSource,/data-gbank-central-country=/);
  assert.match(bankingSource,/economicBoardRevision/);
  assert.match(bankingSource,/centralBankRevision/);
});


test('world-wide FX ticks and World Bank assessment summaries do not invalidate the 197-country economic evidence cache',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const before=r.bank.diagnostics();
  r.fire('OMEGA_FX_MARKET_UPDATED',{turn:2,currencyCount:30});
  const afterFx=r.bank.diagnostics();
  assert.equal(afterFx.bankingPanelDataRevision,before.bankingPanelDataRevision,
    'a currency-rate tick must not invalidate the shared economic board cache');
  assert.equal(afterFx.economicBoardRevision,before.economicBoardRevision,
    'FX-only movement must not trigger a full country-economic evidence rebuild');
  assert.equal(afterFx.economicBoardDirtyCountryCount,before.economicBoardDirtyCountryCount);
  r.fire('OMEGA_WORLD_BANK_ASSESSMENTS_UPDATED',{turn:2,countriesAssessed:197,materiallyChangedCountries:1});
  const afterAssessments=r.bank.diagnostics();
  assert.equal(afterAssessments.bankingPanelDataRevision,before.bankingPanelDataRevision,
    'an aggregate loan-assessment event must not invalidate economic evidence for every country');
  assert.equal(afterAssessments.economicBoardRevision,before.economicBoardRevision);
});


test('the economic board API materializes country rows in bounded pages before full ranking', async () => {
  const r = makeRuntime();
  await r.bank.init();
  const factCalls = [];
  const factsByCountry = {
    BGD: { gdpUsd: 1000000000, debtUsd: 400000000, debtToGdpPct: 40, inflationPct: 8,
      gdpGrowthPct: 4, reservesUsd: 30000000000, reservesToGdpPct: 30,
      fiscalBalanceToGdpPct: -2, currentAccountToGdpPct: -1, reservesDataComparable: true,
      dataConfidencePct: 90, simulationDataAvailable: true, economicDataAvailable: true,
      currencyCode: 'BDT', fxRateLocalPerUsd: 100, dataSources: {} },
    NGA: { gdpUsd: 800000000, debtUsd: 500000000, debtToGdpPct: 62.5, inflationPct: 20,
      gdpGrowthPct: 2, reservesUsd: 10000000000, reservesToGdpPct: 12.5,
      fiscalBalanceToGdpPct: -3, currentAccountToGdpPct: 1, reservesDataComparable: true,
      dataConfidencePct: 90, simulationDataAvailable: true, economicDataAvailable: true,
      currencyCode: 'NGN', fxRateLocalPerUsd: 1000, dataSources: {} },
    USA: { gdpUsd: 20000000000, debtUsd: 10000000000, debtToGdpPct: 50, inflationPct: 3,
      gdpGrowthPct: 2, reservesUsd: 500000000000, reservesToGdpPct: 25,
      fiscalBalanceToGdpPct: -4, currentAccountToGdpPct: -1, reservesDataComparable: true,
      dataConfidencePct: 95, simulationDataAvailable: true, economicDataAvailable: true,
      currencyCode: 'USD', fxRateLocalPerUsd: 1, dataSources: {} }
  };
  r.context.OmegaWorldBankLending = {
    diagnostics: () => ({ referenceUpdatedAt: '2026-12-18', referenceStatus: 'AVAILABLE' }),
    getCountryFacts(code) { factCalls.push(code); return factsByCountry[code] || null; },
    getReferenceCountry() { return { data: {} }; }
  };

  const first = r.bank.getCountryEconomicBoardPage(0, 10);
  assert.equal(first.totalCount, 197);
  assert.equal(first.rows.length, 10);
  assert.equal(first.processedCount, 10);
  assert.equal(first.pendingCount, 187);
  assert.ok(factCalls.length <= 10, 'the first page must not query more than its 10 country rows');

  const second = r.bank.getCountryEconomicBoardPage(10, 10);
  assert.equal(second.rows.length, 10);
  assert.equal(second.processedCount, 20);
  assert.equal(second.pendingCount, 177);
  assert.equal(r.bank.diagnostics().economicBoardCountryRowsRecomputed, 20);

  const complete = r.bank.getInternationalBankingRankings();
  assert.equal(complete.countryCount, 197);
  assert.equal(complete.allCountries.length, 197);
  assert.equal(r.bank.diagnostics().economicBoardCountryRowsRecomputed, 197);
});

test('sovereign loan pricing separates low-income and high-income borrowers and gates IMF concessional finance', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.profiles.find(row=>row.iso3==='BGD').indicators.population=200_000_000;
  r.profiles.find(row=>row.iso3==='NGA').indicators.population=200_000_000;
  r.profiles.find(row=>row.iso3==='USA').indicators.population=100_000;
  const lowIncome=r.bank.getCountryBilateralLoanQuote('BGD','NGA',5);
  const highIncome=r.bank.getCountryBilateralLoanQuote('USA','NGA',5);
  assert.equal(lowIncome.borrowerIncomeTier.tier,'LOW_INCOME');
  assert.equal(highIncome.borrowerIncomeTier.tier,'HIGH_INCOME');
  assert.equal(lowIncome.minimumRatePct,3);
  assert.equal(highIncome.minimumRatePct,5.5);
  assert.ok(highIncome.annualInterestRatePct>lowIncome.annualInterestRatePct,
    'a high-income borrower must not inherit the low-income concessional rate floor');

  const imf=r.bank.getInstitutions().find(row=>row.id==='IMF');
  assert.ok(imf.programs.some(row=>row.id==='PRGT_CONCESSIONAL'));
  const poorPrgt=r.bank.getInstitutionLoanQuote('BGD','IMF','PRGT_CONCESSIONAL',5);
  const richPrgt=r.bank.getInstitutionLoanQuote('USA','IMF','PRGT_CONCESSIONAL',5);
  assert.equal(poorPrgt.rateQuote.eligible,true);
  assert.equal(richPrgt.rateQuote.eligible,false);
  assert.equal(richPrgt.rateQuote.basis,'IMF_PRGT_LOW_INCOME_PROXY_NOT_ELIGIBLE');
});

test('Central Bank clearing records Treasury-to-lender routing once and blocks replay payload changes', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const input={transactionId:'CLEARING-ADB-BGD-001',borrowerCountryCode:'BGD',
    lenderType:'INSTITUTION',lenderId:'ADB',contractId:'ADB-BGD-CLEARING-1',
    amountUsd:125,principalPaidUsd:100,interestPaidUsd:25};
  const first=r.bank.recordCentralBankLoanSettlement(input);
  assert.equal(first.ok,true);
  assert.equal(first.settlement.status,'SETTLED');
  assert.deepEqual(Array.from(first.settlement.route, row=>row.from),
    ['NATIONAL_TREASURY','CENTRAL_BANK_DOMESTIC_CLEARING','OMEGA_INTERNATIONAL_CLEARING_HOUSE']);
  assert.equal(first.settlement.route[2].to,'INSTITUTION_SETTLEMENT_ACCOUNT');
  const duplicate=r.bank.recordCentralBankLoanSettlement(input);
  assert.equal(duplicate.ok,true);
  assert.equal(duplicate.duplicate,true);
  const conflict=r.bank.recordCentralBankLoanSettlement({...input,amountUsd:130,principalPaidUsd:105});
  assert.equal(conflict.ok,false);
  assert.equal(conflict.code,'CENTRAL_BANK_CLEARING_IDEMPOTENCY_CONFLICT');
  const ledger=r.bank.getCentralBankClearingLedger('BGD');
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].settlementId,first.settlement.settlementId);
  assert.equal(ledger[0].amountUsd,125,'duplicate calls must not create a second lender settlement');
});

test('Central Bank exposes country GDP, growth, inflation, FX reserves and only recorded money stock', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.state.economy.BANGLADESH.moneySupplyUsd=987_654_321;
  const row=r.bank.getCentralBank('BGD');
  assert.equal(row.gdpUsd,1_000_000_000);
  assert.equal(row.gdpGrowthPct,4);
  assert.equal(row.inflationPct,8);
  assert.equal(row.reservesUsd,30_000_000_000);
  assert.equal(row.domesticMoneySupplyUsd,987_654_321);
  assert.equal(row.moneySupplySource,'RECORDED_GAME_ECONOMY');
  assert.equal(row.moneySupplyGrowthPolicyPct,4);
  const noStock=r.bank.getCentralBank('NGA');
  assert.equal(noStock.domesticMoneySupplyUsd,null);
  assert.equal(noStock.moneySupplySource,'UNTRACKED');
});

test('Central Bank analytics persists live save observations by 30-day month without fabricating history', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  let history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.intervalDays,30);
  assert.equal(history.sampleCount,1,'an existing save begins with one truthful baseline snapshot');
  assert.equal(history.history[0].turn,1);
  assert.equal(history.history[0].values.gdpUsd,1_000_000_000);
  assert.equal(history.history[0].sources.gdpUsd.source,'OMEGA_LIVE_GAME_STATE');
  assert.equal(history.history[0].values.domesticMoneySupplyUsd,null,
    'an absent money-stock ledger must remain unavailable, never become zero');
  assert.equal(history.history[0].values.inflationPct,8);
  assert.equal(history.history[0].dayInMonth,1);

  r.state.simulation.turn=30;
  r.state.economy.BANGLADESH.gdp=1_100_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:30});
  history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.sampleCount,1,'the first 30 simulation days belong to the same month');
  assert.equal(history.history[0].dayInMonth,30);
  assert.equal(history.history[0].values.gdpUsd,1_100_000_000);

  r.state.simulation.turn=31;
  r.state.economy.BANGLADESH.gdp=1_250_000_000;
  r.state.economy.BANGLADESH.inflation=9.5;
  r.state.economy.BANGLADESH.reserves=35_000_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:31});
  history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.sampleCount,2);
  assert.equal(history.history[1].monthLabel,'M2');
  assert.equal(history.history[1].values.gdpUsd,1_250_000_000);
  assert.equal(history.history[1].values.inflationPct,9.5);
  assert.equal(history.history[1].values.reservesUsd,35_000_000_000);

  r.state.simulation.turn=32;
  r.state.economy.BANGLADESH.gdp=1_300_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:32});
  history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.sampleCount,2,'multiple captures in one 30-day period update one monthly point');
  assert.equal(history.history[1].turn,32);
  assert.equal(history.history[1].values.gdpUsd,1_300_000_000);

  r.state.simulation.turn=61;
  r.state.economy.BANGLADESH.gdp=1_400_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:61});
  history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.sampleCount,3);
  assert.equal(history.history[2].monthLabel,'M3');
  assert.equal(history.history[2].values.gdpUsd,1_400_000_000);

  assert.equal(r.bank.getCentralBankAnalytics('NGA').sampleCount,0,
    'NPC countries are not scanned or given fabricated snapshots unless explicitly viewed or updated');
  const selectedCountryCapture=r.bank.captureCentralBankAnalyticsSnapshot('NGA','CENTRAL_BANK_DASHBOARD_VIEWED');
  assert.equal(selectedCountryCapture.ok,true);
  assert.equal(r.bank.getCentralBankAnalytics('NGA').sampleCount,1,
    "opening a country's dashboard begins its history from that country's real current save values");
  assert.equal(r.bank.getCentralBankAnalytics('NGA').history[0].values.gdpUsd,800_000_000);

  r.state.simulation.turn=91;
  r.state.economy.NIGERIA.gdp=850_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:91,updatedCountryCodes:['NGA']});
  const selectedCountryHistory=r.bank.getCentralBankAnalytics('NGA');
  assert.equal(selectedCountryHistory.sampleCount,2);
  assert.equal(selectedCountryHistory.history[1].values.gdpUsd,850_000_000);
});

test('institutional loan servicing waits for a monthly due date and posts through Central Bank clearing', async()=>{
  const r=makeRuntime();
  await r.bank.init();
  const application=r.bank.requestInstitutionFinance({countryId:'BGD',institutionId:'ADB',
    programId:'INFRASTRUCTURE',amountUsd:5_000_000,termYears:5,graceYears:0,
    requestId:'ADB-BGD-MONTHLY-CLEARING'});
  assert.equal(application.ok,true);
  const issue=r.bank.acceptInstitutionOffer({requestId:'ADB-BGD-MONTHLY-CLEARING'});
  assert.equal(issue.ok,true);
  // The fixture's authoritative Finance Treasury balance is state.finance.BGD.available.
  r.state.finance.BGD.available=50_000_000;
  const cashBefore=r.state.finance.BGD.available;
  const daily=r.bank.processInstitutionContracts({detail:{turn:2,stepDurationMs:86400000}});
  assert.equal(daily.ok,true);
  assert.equal(r.bank.getCentralBankClearingLedger('BGD').length,0,
    'a one-day turn accrues interest but must not debit an instalment');
  r.state.simulation.turn=3;
  const monthly=r.bank.processInstitutionContracts({detail:{turn:3,stepDurationMs:29*86400000}});
  assert.equal(monthly.ok,true);
  assert.ok(monthly.repaymentsUsd>0);
  assert.ok(r.state.finance.BGD.available<cashBefore,'the authoritative Finance Treasury balance must be debited');
  const ledger=r.bank.getCentralBankClearingLedger('BGD');
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].lenderId,'ADB');
  assert.equal(ledger[0].status,'SETTLED');
  assert.ok(ledger[0].amountUsd>0);
});


test('Central Bank monthly charts exclude World Bank references while exposing expanded historical indicators',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.state.economy.NIGERIA = {};
  r.context.OmegaWorldBankLending = {
    diagnostics:()=>({initialized:true,referenceUpdatedAt:'2026-12-22'}),
    getCountryFacts:code=>code==='NGA'?{
      gdpUsd:900_000_000,gdpGrowthPct:3.1,inflationPct:18.4,
      unemploymentPct:9.2,reservesUsd:12_000_000_000,reservesToGdpPct:6.5,
      debtToGdpPct:42,fiscalBalanceToGdpPct:-3.4,
      currentAccountUsd:2_100_000_000,currentAccountToGdpPct:2.3,
      tradeData:{
        currentAccount:{value:2_100_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        exports:{value:85_000_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        imports:{value:71_000_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        investment:{value:19_000_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        fdiNetInflows:{value:3_500_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        externalDebt:{value:98_000_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        externalDebtService:{value:11_000_000_000,year:2024,source:'WORLD_BANK_WDI_V2'},
        taxRevenuePctGdp:{value:8.2,year:2024,source:'WORLD_BANK_WDI_V2'},
        manufacturingPctGdp:{value:13.5,year:2024,source:'WORLD_BANK_WDI_V2'},
        grossSavingsPctGdp:{value:21.4,year:2024,source:'WORLD_BANK_WDI_V2'}
      },
      dataSources:{
        gdpUsd:{source:'WORLD_BANK_WDI_V2',year:2024},
        gdpGrowthPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        inflationPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        unemploymentPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        reservesUsd:{source:'WORLD_BANK_WDI_V2',year:2024},
        reservesToGdpPct:{source:'WORLD_BANK_WDI_DERIVED',year:2024},
        debtToGdpPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        fiscalBalanceToGdpPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        currentAccountUsd:{source:'WORLD_BANK_WDI_V2',year:2024},
        currentAccountToGdpPct:{source:'WORLD_BANK_WDI_DERIVED',year:2024}
      }
    }:null
  };
  const record=r.bank.getCentralBank('NGA');
  assert.equal(record.exportsUsd,85_000_000_000);
  assert.equal(record.importsUsd,71_000_000_000);
  assert.equal(record.unemploymentPct,9.2);
  assert.equal(record.fiscalBalanceToGdpPct,-3.4);
  assert.equal(record.metricSources.exportsUsd.source,'WORLD_BANK_WDI_V2');
  assert.equal(record.metricSources.externalDebtUsd.year,2024);
  const capture=r.bank.captureCentralBankAnalyticsSnapshot('NGA','REFERENCE_ONLY_CHECK');
  assert.equal(capture.ok,true,'live FX/policy observations still allow a valid monthly record');
  const monthly=r.bank.getCentralBankAnalytics('NGA').history[0];
  assert.equal(monthly.values.gdpUsd,null,
    'a source-backed annual GDP observation must not be relabelled as a monthly game result');
  assert.equal(monthly.values.exportsUsd,null);
  assert.equal(monthly.sources.gdpUsd.source,'WORLD_BANK_WDI_V2');
  assert.equal(monthly.values.exchangeRateLocalPerUsd,1_000,
    'the simulation FX rate remains part of the in-game monthly history');
});


test('Central Bank export and import indicators use latest settled game trade and convert local currency to USD',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.state.trade = {
    BGD:{
      exportLedger:[
        {settlementId:'EXP-30D-1',turn:1,totalValue:50_000,currency:'BDT',status:'SETTLED'},
        {settlementId:'EXP-PENDING',turn:1,totalValue:99_000,currency:'BDT',status:'PENDING'},
        {settlementId:'EXP-OLD',turn:-40,totalValue:70_000,currency:'BDT',status:'SETTLED'}
      ],
      importLedger:[
        {settlementId:'IMP-30D-1',turn:1,totalValue:1_250,currency:'USD',status:'SETTLED'}
      ]
    }
  };
  const record=r.bank.getCentralBank('BGD',{includeTradeFlows:true});
  assert.equal(record.exportsUsd,500,
    '50,000 BDT must be converted using the simulated 100 BDT per USD quote');
  assert.equal(record.importsUsd,1_250);
  assert.equal(record.metricSources.exportsUsd.source,'OMEGA_LIVE_GAME_STATE_DERIVED');
  assert.equal(record.metricSources.importsUsd.source,'OMEGA_LIVE_GAME_STATE_DERIVED');
  const saved=r.bank.captureCentralBankAnalyticsSnapshot('BGD','SETTLED_TRADE_UPDATED');
  assert.equal(saved.ok,true);
  const monthly=r.bank.getCentralBankAnalytics('BGD').history[0];
  assert.equal(monthly.values.exportsUsd,500);
  assert.equal(monthly.values.importsUsd,1_250);
});


test('Central Bank derives realized money-supply growth from consecutive live monthly money-stock snapshots',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.state.economy.BANGLADESH.moneySupplyUsd=20_000_000_000;
  r.bank.captureCentralBankAnalyticsSnapshot('BGD','MONEY_STOCK_OPENING');
  let history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.history[0].values.moneySupplyGrowthPct,null,
    'one live stock observation is not enough to claim a growth rate');
  r.state.simulation.turn=31;
  r.state.economy.BANGLADESH.moneySupplyUsd=22_000_000_000;
  r.fire('OMEGA_SIMULATION_TURN_COMMITTED',{turn:31,updatedCountryCodes:['BGD']});
  history=r.bank.getCentralBankAnalytics('BGD');
  assert.equal(history.history[1].values.moneySupplyGrowthPct,10);
  assert.equal(history.history[1].sources.moneySupplyGrowthPct.source,'OMEGA_LIVE_GAME_STATE_DERIVED');
  assert.equal(history.history[1].values.moneySupplyGrowthPolicyPct,4,
    'the policy target remains a separate variable from realized money-stock growth');
});


test('Central Bank latest cards prefer current save macro values over older World Bank reference facts',async()=>{
  const r=makeRuntime();
  await r.bank.init();
  r.context.OmegaWorldBankLending = {
    diagnostics:()=>({initialized:true,referenceUpdatedAt:'2026-12-22'}),
    getCountryFacts:code=>code==='BGD'?{
      gdpUsd:700_000_000,debtToGdpPct:55,reservesUsd:20_000_000_000,
      inflationPct:4,gdpGrowthPct:2.5,
      dataSources:{
        gdpUsd:{source:'WORLD_BANK_WDI_V2',year:2024},
        debtToGdpPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        reservesUsd:{source:'WORLD_BANK_WDI_V2',year:2024},
        inflationPct:{source:'WORLD_BANK_WDI_V2',year:2024},
        gdpGrowthPct:{source:'WORLD_BANK_WDI_V2',year:2024}
      },
      tradeData:{}
    }:null
  };
  const current=r.bank.getCentralBank('BGD');
  assert.equal(current.gdpUsd,1_000_000_000);
  assert.equal(current.debtToGdpPct,40);
  assert.equal(current.reservesUsd,30_000_000_000);
  assert.equal(current.inflationPct,8);
  assert.equal(current.gdpGrowthPct,4);
  for(const key of ['gdpUsd','reservesUsd','inflationPct','gdpGrowthPct'])
    assert.equal(current.metricSources[key].source,'OMEGA_LIVE_GAME_STATE',
      key+' must identify the current save as the displayed latest source');
  assert.equal(current.metricSources.debtToGdpPct.source,'OMEGA_LIVE_GAME_STATE_DERIVED',
    'debtToGdpPct is calculated from the live GDP and debt values and must identify its derived provenance');
});
