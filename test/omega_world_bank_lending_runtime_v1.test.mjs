import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const runtime = readFileSync('omega_world_bank_lending_runtime_v1.js', 'utf8');

test('World Bank form submissions coalesce event and form refreshes', () => {
  const start=runtime.indexOf("content.addEventListener('submit', async event => {");
  const end=runtime.indexOf("\n    });",start);
  assert.ok(start>=0&&end>start,'World Bank form submit handler must remain present');
  const handler=runtime.slice(start,end);
  assert.match(handler,/queueRender\(true\)/,
    'submitting a loan should schedule the same coalesced render used by ledger events');
  assert.doesNotMatch(handler,/renderPanel\(true\)/,
    'the form must not synchronously render a second full panel after the ledger event');
});

function makeRuntime() {
  const handlers = new Map();
  const fresh = new Date().toISOString();
  const profiles = [
    {
      name: 'Bangladesh', countryCode: 'BGD', iso3: 'BGD', iso2: 'BD', economyKey: 'BANGLADESH',
      profileStatus: 'ACTIVE',
      indicators: { gdpCurrentUsd: 100e9, publicDebtUsd: 45e9, gdpGrowthPct: 5, inflationRatePct: 4,
        unemploymentRatePct: 5, foreignExchangeReservesUsd: 20e9, governmentBudgetBalanceUsd: -1e9 },
      sourceValues: { gdp: 100e9, debt: 45e9, gdp_growth: 5, inflation: 4, reserves: 20e9, budget_balance: -1e9 },
      populationValues: { population_2015: 170e6 }
    },
    {
      name: 'United States', countryCode: 'USA', iso3: 'USA', iso2: 'US', economyKey: 'UNITED_STATES',
      profileStatus: 'ACTIVE',
      indicators: { gdpCurrentUsd: 25e12, publicDebtUsd: 30e12, gdpGrowthPct: 2, inflationRatePct: 3,
        foreignExchangeReservesUsd: 800e9, governmentBudgetBalanceUsd: -1e12 },
      sourceValues: { gdp: 25e12, debt: 30e12, gdp_growth: 2, inflation: 3, reserves: 800e9, budget_balance: -1e12 }
    },
    {
      name: 'Data Gap Territory', countryCode: 'DGT', iso3: 'DGT', iso2: 'DG', economyKey: 'DATA_GAP',
      profileStatus: 'UNAVAILABLE', indicators: { gdpCurrentUsd: null, publicDebtUsd: null },
      sourceValues: {}
    }
  ];
  const state = {
    economy: {
      BANGLADESH: { gdp: 100e9, debt: 45e9, gdp_growth: 5, inflation: 4, reserves: 20e9, budget_balance: -1e9 },
      UNITED_STATES: { gdp: 25e12, debt: 30e12, gdp_growth: 2, inflation: 3, reserves: 800e9, budget_balance: -1e12 },
      DATA_GAP: {}
    },
    finance: {
      BGD: { available: 1e9, omegaFinance: { treasuryBalanceUsd: 1e9, policy: { interestRateAnnualPct: 3 }, fiscalModel: { annualBudgetBalanceUsd: -1e9 } } },
      USA: { available: 5e12, omegaFinance: { treasuryBalanceUsd: 5e12, policy: { interestRateAnnualPct: 3 }, fiscalModel: { annualBudgetBalanceUsd: -1e12 } } },
      DGT: { available: 0, omegaFinance: { treasuryBalanceUsd: 0, policy: { interestRateAnnualPct: 3 }, fiscalModel: {} } }
    },
    population: { BANGLADESH: { populationCurrent: 170e6 } },
    simulation: { turn: 1, session: { playerCountryId: 'BGD' } },
    governmentBanking: {
      worldBankLending: {
        reference: {
          provider: 'WORLD_BANK_WDI_V2', status: 'LIVE', refreshedAt: fresh, countries: {
            BGD: {
              countryCode: 'BGD', iso3: 'BGD', iso2: 'BD',
              data: {
                gdpUsd: { value: 100e9, year: 2024 },
                gdpGrowthPct: { value: 5, year: 2024 },
                inflationPct: { value: 4, year: 2024 },
                unemploymentPct: { value: 5, year: 2024 },
                publicDebtPctGdp: { value: 45, year: 2024 },
                population: { value: 170e6, year: 2024 },
                reservesUsd: { value: 20e9, year: 2024 }
              },
              metadata: { incomeLevel: { id: 'LMC', value: 'Lower middle income' }, lendingType: { id: 'IDA', value: 'IDA' }, region: { id: 'SAS', value: 'South Asia' } }
            },
            USA: {
              countryCode: 'USA', iso3: 'USA', iso2: 'US',
              data: {
                gdpUsd: { value: 25e12, year: 2024 }, gdpGrowthPct: { value: 2, year: 2024 },
                inflationPct: { value: 3, year: 2024 }, publicDebtPctGdp: { value: 120, year: 2024 },
                reservesUsd: { value: 800e9, year: 2024 }
              },
              metadata: { incomeLevel: { id: 'HIC', value: 'High income' }, lendingType: { id: 'IBD', value: 'IBRD' }, region: { id: 'NAC', value: 'North America' } }
            },
            DGT: { countryCode: 'DGT', iso3: 'DGT', iso2: 'DG', data: {}, metadata: {} }
          },
          indicatorStatus: {}
        }
      }
    }
  };
  const byCode = new Map(profiles.flatMap(p => [[p.countryCode, p], [p.iso3, p], [p.iso2, p], [p.name, p]]));
  const finance = {
    init: async () => ({ initialized: true }),
    getProfiles: () => profiles,
    resolveCountry(value) {
      if (value && typeof value === 'object') value = value.countryCode || value.iso3 || value.iso2 || value.name;
      return byCode.get(String(value || '').toUpperCase()) || byCode.get(String(value || '')) || null;
    },
    getPlayerCountry: () => profiles[0],
    getIndicators(value) {
      const p = this.resolveCountry(value);
      return p ? p.indicators : null;
    },
    getFinanceState(value) {
      const p = this.resolveCountry(value);
      return p && state.finance[p.iso3] ? state.finance[p.iso3].omegaFinance : null;
    },
    applyAction(action) {
      const p = this.resolveCountry(action.countryId);
      if (!p) return { ok: false, code: 'COUNTRY_NOT_FOUND' };
      if (p.countryCode !== 'BGD') return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION' };
      const e = state.economy[p.economyKey];
      const bucket = state.finance[p.iso3];
      const model = bucket.omegaFinance;
      const amount = Number(action.amountUsd);
      if (action.type === 'borrow') {
        if (!(amount > 0) || amount > e.gdp * 0.05) return { ok: false, code: 'LOAN_TRANSACTION_LIMIT' };
        if (e.debt + amount > e.gdp * 3) return { ok: false, code: 'DEBT_CEILING_REACHED' };
        e.debt += amount;
        bucket.available += amount;
        model.treasuryBalanceUsd += amount;
        return { ok: true, code: 'BORROW_POSTED', treasuryBalanceUsd: bucket.available };
      }
      if (action.type === 'world-bank-debt-service') {
        if (action.authorization !== 'OMEGA_WORLD_BANK_LENDING') return { ok: false, code: 'WORLD_BANK_AUTHORIZATION_REQUIRED' };
        const principal = Number(action.principalPaidUsd), interest = Number(action.interestPaidUsd);
        const debt = Math.max(0, Number(e.debt) || 0), cash = Math.max(0, Number(model.treasuryBalanceUsd) || 0);
        if (!(amount > 0) || principal < 0 || interest < 0 || Math.abs(principal + interest - amount) > 0.02)
          return { ok: false, code: 'WORLD_BANK_DEBT_SERVICE_SPLIT_INVALID' };
        if (amount > cash + 0.01) return { ok: false, code: 'INSUFFICIENT_TREASURY' };
        if (principal > debt + 0.01) return { ok: false, code: 'REPAY_EXCEEDS_DEBT' };
        // The consolidated public-debt balance includes the full settlement amount: principal plus paid interest.
        e.debt = Math.max(0, debt - amount);
        model.treasuryBalanceUsd = cash - amount;
        bucket.available = model.treasuryBalanceUsd;
        model.cumulativeDebtRepaymentUsd = (Number(model.cumulativeDebtRepaymentUsd) || 0) + principal;
        model.currentYearDebtPrincipalRepaymentUsd = (Number(model.currentYearDebtPrincipalRepaymentUsd) || 0) + principal;
        model.cumulativeInterestUsd = (Number(model.cumulativeInterestUsd) || 0) + interest;
        model.currentYearInterestUsd = (Number(model.currentYearInterestUsd) || 0) + interest;
        return { ok: true, code: 'WORLD_BANK_DEBT_SERVICE_POSTED', treasuryBalanceUsd: model.treasuryBalanceUsd };
      }
      return { ok: false, code: 'UNKNOWN_FINANCE_ACTION' };
    }
  };
  const context = {
    console, Date, Math, Number, String, Object, Array, Map, Set, Promise, JSON, Intl,
    OmegaFinanceMinistry: finance,
    OmegaGovernmentBanking: {
      diagnostics: () => ({ initialized: true, centralBankRegistryReady: true }),
      routeFinancingRequest: () => ({ ok: true, recipientCount: 196, playerVisible: false })
    },
    Omega: { Simulation: { world: { state }, getPlayerCountryId: () => 'BGD' } },
    gameState: state,
    addEventListener(type, fn) {
      handlers.set(type, [...(handlers.get(type) || []), fn]);
    },
    dispatchEvent(event) {
      for (const fn of handlers.get(event.type) || []) fn(event);
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
    },
    fetch: async () => { throw new Error('network intentionally disabled by unit test'); }
  };
  context.window = context;
  context.globalThis = context;
  vm.runInNewContext(runtime, context, { filename: 'omega_world_bank_lending_runtime_v1.js' });
  return { context, state, finance, profiles };
}

test('country macro history fetches annual WDI observations without inventing missing values', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  let requestedUrl = '';
  context.fetch = async url => {
    requestedUrl = String(url);
    return {
      ok: true,
      json: async () => [{ page: 1, pages: 1, total: 10 }, [
        { countryiso3code:'BGD', date:'2018', indicator:{id:'NY.GDP.MKTP.CD'}, value:100 },
        { countryiso3code:'BGD', date:'2018', indicator:{id:'PA.NUS.FCRF'}, value:80 },
        { countryiso3code:'BGD', date:'2018', indicator:{id:'FM.LBL.BMNY.CN'}, value:8000 },
        { countryiso3code:'BGD', date:'2018', indicator:{id:'FI.RES.TOTL.CD'}, value:20 },
        { countryiso3code:'BGD', date:'2018', indicator:{id:'FP.CPI.TOTL.ZG'}, value:5 },
        { countryiso3code:'BGD', date:'2019', indicator:{id:'NY.GDP.MKTP.CD'}, value:110 },
        { countryiso3code:'BGD', date:'2019', indicator:{id:'PA.NUS.FCRF'}, value:90 },
        { countryiso3code:'BGD', date:'2019', indicator:{id:'FI.RES.TOTL.CD'}, value:22 },
        { countryiso3code:'BGD', date:'2019', indicator:{id:'FM.LBL.BMNY.CN'}, value:8800 },
        { countryiso3code:'BGD', date:'2019', indicator:{id:'FP.CPI.TOTL.ZG'}, value:6 },
        { countryiso3code:'BGD', date:'2020', indicator:{id:'NY.GDP.MKTP.CD'}, value:120 },
        { countryiso3code:'BGD', date:'2020', indicator:{id:'FM.LBL.BMNY.CN'}, value:9000 },
        { countryiso3code:'BGD', date:'2020', indicator:{id:'FI.RES.TOTL.CD'}, value:24 },
        { countryiso3code:'USA', date:'2019', indicator:{id:'NY.GDP.MKTP.CD'}, value:999 }
      ]]
    };
  };
  const refreshed = await api.fetchCountryEconomicHistory('BGD', true);
  assert.equal(refreshed.ok, true);
  assert.match(requestedUrl, /country\/BGD\/indicator\//);
  assert.match(requestedUrl, /date=2014:2025/);
  const history = api.getCountryEconomicHistory('BGD');
  assert.deepEqual(history.history.map(point => point.year), [2018, 2019, 2020]);
  assert.equal(history.history[0].values.gdpUsd, 100);
  assert.equal(history.history[1].values.gdpUsd, 110);
  assert.equal(history.history[0].values.domesticMoneySupplyUsd, 100);
  assert.equal(history.history[1].values.domesticMoneySupplyUsd, 8800 / 90);
  assert.equal(history.history[1].values.moneySupplyGrowthPct, 10);
  assert.equal(history.history[2].values.domesticMoneySupplyUsd, undefined,
    'local broad money is not converted when the same year has no official exchange-rate observation');
  assert.equal(history.history[2].values.moneySupplyGrowthPct, 2.2727);
  assert.equal(history.history[0].values.reservesToGdpPct, 20);
  assert.equal(history.history[1].values.reservesToGdpPct, 20);
  assert.equal(history.history[2].values.reservesToGdpPct, 20);
  assert.equal(history.history[0].sources.gdpUsd.source, 'WORLD_BANK_WDI_V2_HISTORICAL');
  assert.equal(state.governmentBanking.worldBankLending.reference.historicalByCountry.BGD.status, 'OK');
 });
 
 test('country macro history retries failed combined WDI requests as small indicator batches', async () => {
  const { context } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  let combinedCalls = 0;
  let individualCalls = 0;
  context.fetch = async url => {
    const match = String(url).match(/\/indicator\/([^?]+)/);
    assert.ok(match, 'history requests must include an indicator path');
    const requested = decodeURIComponent(match[1]);
    let rows = [];
    if (requested.includes(';')) {
      combinedCalls += 1;
      return { ok:false, status:400, json:async()=>[] };
    }
    individualCalls += 1;
    if (requested === 'NY.GDP.MKTP.CD') {
      rows = [
        { countryiso3code:'BGD', date:'2019', indicator:{id:requested}, value:302.6e9 },
        { countryiso3code:'BGD', date:'2020', indicator:{id:requested}, value:323.0e9 }
      ];
    } else if (requested === 'NY.GDP.MKTP.KD.ZG') {
      rows = [
        { countryiso3code:'BGD', date:'2019', indicator:{id:requested}, value:7.9 },
        { countryiso3code:'BGD', date:'2020', indicator:{id:requested}, value:3.4 }
      ];
    }
    return {
      ok:true,
      json:async()=>[{ page:1, pages:1, total:rows.length }, rows]
    };
  };
  const refreshed = await api.fetchCountryEconomicHistory('BGD', true);
  assert.equal(refreshed.ok, true);
  assert.equal(combinedCalls, 1);
  assert.ok(individualCalls >= 20, 'all indicators should be retried in small batches when the combined request fails');
  const history = api.getCountryEconomicHistory('BGD');
  assert.deepEqual(history.history.map(point => point.year), [2019, 2020]);
  assert.equal(history.history[0].values.gdpUsd, 302.6e9);
  assert.equal(history.history[1].values.gdpUsd, 323.0e9);
  assert.equal(history.history[0].values.gdpGrowthPct, 7.9);
  assert.equal(history.history[1].values.gdpGrowthPct, 3.4);
  assert.equal(history.history[1].sources.gdpUsd.source, 'WORLD_BANK_WDI_V2_HISTORICAL');
});

test('country assessments use source facts, lower confidence for missing fields and calculate separate country limits', async () => {
  const { context } = makeRuntime();
  const ready = await context.OmegaWorldBankLending.init();
  assert.equal(ready.initialized, true);
  assert.equal(ready.profileCount, 3);
  const bangladesh = context.OmegaWorldBankLending.assessCountry('BGD');
  assert.ok(bangladesh.score >= 72);
  assert.equal(bangladesh.program, 'CONCESSIONAL_SIM');
  assert.equal(bangladesh.debtToGdpPct, 45);
  assert.ok(bangladesh.maxLoanUsd > 0);
  assert.ok(bangladesh.maxLoanUsd <= 2.5e9);
  assert.equal(bangladesh.simulationDataAvailable, true);
  const originalScore = bangladesh.score;
  const originalLimit = bangladesh.maxLoanUsd;
  const state = context.gameState;
  state.governmentBanking.worldBankLending.reference.countries.BGD.data.gdpUsd.value = 9e15;
  state.governmentBanking.worldBankLending.reference.countries.BGD.data.publicDebtPctGdp.value = 999;
  state.governmentBanking.worldBankLending.reference.countries.USA.data.gdpUsd.value = 1;
  const afterReferenceMutation = context.OmegaWorldBankLending.assessCountry('BGD');
  assert.equal(afterReferenceMutation.score, originalScore, 'published reference observations must not affect game credit scoring');
  assert.equal(afterReferenceMutation.maxLoanUsd, originalLimit, 'published reference observations must not change the in-game credit limit');
  state.economy.BANGLADESH.gdp_growth = -10;
  state.economy.BANGLADESH.debt = 90e9;
  const afterGameMutation = context.OmegaWorldBankLending.assessCountry('BGD');
  assert.ok(afterGameMutation.score < originalScore, 'live game GDP growth and debt must change the credit score');
  assert.equal(context.OmegaWorldBankLending.resolveWorldBankCountry('USA', 'BD'), null,
    'conflicting ISO3/ISO2 identities must be rejected rather than routed to the wrong country');
  const unknown = context.OmegaWorldBankLending.assessCountry('DGT');
  assert.equal(unknown.decision, 'DATA_INSUFFICIENT');
  assert.equal(unknown.maxLoanUsd, 0);
  const report = context.OmegaWorldBankLending.evaluateAll();
  assert.equal(report.countriesAssessed, 3);
});

test('loan requests require active player, respect the assessed cap and are idempotent', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  let assessmentEvents=0;
  context.addEventListener('OMEGA_WORLD_BANK_ASSESSMENTS_UPDATED',()=>{assessmentEvents++;});
  const assessmentsBefore=api.getState().assessmentsByCountry;
  const unitedStatesAssessmentBefore=JSON.stringify(assessmentsBefore.USA);
  const bangladeshDebtRatioBefore=assessmentsBefore.BGD.debtToGdpPct;
  const beforeDebt = state.economy.BANGLADESH.debt;
  const beforeCapacity = api.getFacilitySnapshot().availableCapacityUsd;
  let routedRequest=null;
  context.OmegaGovernmentBanking = {
    diagnostics: () => ({ initialized: true, centralBankRegistryReady: true }),
    routeFinancingRequest(input) {
      routedRequest = input;
      return { ok:true, recipientCount:196, playerVisible:false };
    }
  };
  const first = api.requestLoan({ countryId: 'BGD', amountUsd: 500e6, purpose: 'infrastructure', requestId: 'test-application-1' });
  assert.equal(first.ok, true);
  assert.equal(first.loan.originalPrincipalUsd, 500e6);
  assert.equal(first.loan.status, 'ACTIVE');
  assert.equal(first.loan.settlementCurrencyCode, 'USD');
  assert.equal(first.loan.originalPrincipalCurrency, 500e6,
    'the multilateral World Bank facility records its authoritative USD settlement denomination');
  assert.equal(first.routedToCountryCount,196);
  const assessmentsAfterIssue=api.getState().assessmentsByCountry;
  assert.notEqual(assessmentsAfterIssue.BGD.debtToGdpPct,bangladeshDebtRatioBefore,
    'the borrower credit assessment must immediately reflect the newly issued debt');
  assert.equal(assessmentsAfterIssue.BGD.debtToGdpPct,api.assessCountry('BGD').debtToGdpPct,
    'the stored borrower assessment must match current Finance and debt state');
  assert.equal(JSON.stringify(assessmentsAfterIssue.USA),unitedStatesAssessmentBefore,
    'a single-country loan must not force a full foreign-country reassessment');
  assert.equal(assessmentEvents,0,
    'a single-country loan must not emit the global 197-country assessment refresh event');
  assert.equal(routedRequest.requestId,'test-application-1');
  assert.equal(routedRequest.institutionId,'WORLD_BANK');
  assert.equal(routedRequest.countryCode,'BGD');
  assert.equal(routedRequest.source,'PLAYER_WORLD_BANK_LOAN_APPLICATION');
  assert.equal(state.economy.BANGLADESH.debt, beforeDebt + 500e6);
  assert.ok(state.finance.BGD.available > 1e9);
  assert.equal(api.getFacilitySnapshot().availableCapacityUsd, beforeCapacity - 500e6);
  const localCurrencyAttempt = api.requestLoan({ countryId: 'BGD', amountUsd: 50e6, currencyCode: 'BDT',
    purpose: 'infrastructure', requestId: 'test-local-currency-loan' });
  assert.equal(localCurrencyAttempt.ok, false);
  assert.equal(localCurrencyAttempt.code, 'WORLD_BANK_FACILITY_SETTLES_IN_USD');
  assert.equal(api.getLoans('BGD').length, 1, 'an unsupported local-currency denomination must not create a World Bank loan');
  const duplicate = api.requestLoan({ countryId: 'BGD', amountUsd: 500e6, purpose: 'infrastructure', requestId: 'test-application-1' });
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.equal(state.economy.BANGLADESH.debt, beforeDebt + 500e6);
  const mismatch = api.requestLoan({ countryId: 'BGD', amountUsd: 400e6, purpose: 'infrastructure', requestId: 'test-application-1' });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  const tooLarge = api.requestLoan({ countryId: 'BGD', amountUsd: 9e9, purpose: 'infrastructure', requestId: 'test-application-large' });
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.code, 'WORLD_BANK_AMOUNT_OUT_OF_RANGE');
  const foreign = api.requestLoan({ countryId: 'USA', amountUsd: 100e6, requestId: 'foreign-loan' });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.code, 'PLAYER_COUNTRY_SCOPE_VIOLATION');
  assert.equal(api.getLoans('BGD').length, 1);
});

test('contract interest accrues once per turn and scheduled debt service reduces the balance', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const issue = api.requestLoan({ countryId: 'BGD', amountUsd: 500e6, requestId: 'test-interest-loan' });
  assert.equal(issue.ok, true);
  // This test isolates the monthly amortisation schedule. The default product's
  // three-year grace period is covered separately below.
  state.governmentBanking.worldBankLending.loansByCountry.BGD[0].graceYears = 0;
  const accrued = api.accrueInterest('BGD', 1 / 365, 2);
  assert.ok(accrued > 0);
  assert.equal(api.accrueInterest('BGD', 1 / 365, 2), 0, 'same turn must not accrue interest twice');
  const early = api.serviceDebt('BGD', 1 / 365, 1e9, 100e9, 2);
  assert.equal(early.ok, true);
  assert.equal(early.paidUsd, 0,
    'a one-day simulation turn accrues interest but must not trigger a monthly instalment');
  const loan = api.getLoans('BGD')[0];
  assert.ok(loan.accruedInterestUsd >= accrued - 1e-3,
    'interest remains accrued until the monthly due date');
  const priorPrincipal = loan.outstandingPrincipalUsd;
  const priorAvailableCapacity = api.getFacilitySnapshot().availableCapacityUsd;
  api.accrueInterest('BGD', 29 / 365, 3);
  const regular = api.serviceDebt('BGD', 29 / 365, 10e9, 100e9, 3);
  assert.equal(regular.ok, true);
  assert.ok(regular.paidUsd > 0);
  const updatedLoan = api.getLoans('BGD')[0];
  assert.ok(updatedLoan.outstandingPrincipalUsd < priorPrincipal, 'service must update the stored contract, not a returned clone');
  assert.ok(api.getOutstandingBalance('BGD') > 0);
  assert.equal(api.getFacilitySnapshot().availableCapacityUsd, priorAvailableCapacity + regular.principalPaidUsd);
  assert.ok(api.getFacilitySnapshot().liquidityUsd > 250e9 - 500e6, 'borrower repayments return cash to the institutional pool');
});

test('standard World Bank grace period prevents scheduled instalments before its end', async () => {
  const { context } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const issue = api.requestLoan({ countryId: 'BGD', amountUsd: 500e6, requestId: 'test-grace-period-loan' });
  assert.equal(issue.ok, true);
  const initial = api.getLoans('BGD')[0];
  assert.ok(initial.graceYears > 0, 'the standard concessional facility retains its configured grace period');
  const accrued = api.accrueInterest('BGD', 1 / 365, 2);
  assert.ok(accrued > 0);
  const firstDay = api.serviceDebt('BGD', 1 / 365, 1e9, 100e9, 2);
  assert.equal(firstDay.ok, true);
  assert.equal(firstDay.paidUsd, 0, 'a one-day turn inside grace must not debit an instalment');
  api.accrueInterest('BGD', 29 / 365, 3);
  const firstMonth = api.serviceDebt('BGD', 29 / 365, 1e9, 100e9, 3);
  assert.equal(firstMonth.ok, true);
  assert.equal(firstMonth.paidUsd, 0, 'monthly due dates do not override the contractual grace period');
  const loan = api.getLoans('BGD')[0];
  assert.equal(loan.outstandingPrincipalUsd, initial.outstandingPrincipalUsd);
  assert.ok(loan.accruedInterestUsd > 0, 'interest accrues and remains recorded during grace');
});

test('partner registration, negotiation limits, restructuring and nonblocking reference startup have guardrails', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const runtimeState = api.getState();
  assert.ok(runtimeState.liquidity.cashBalanceUsd > 0);
  const terms = api.getNegotiationBounds('BGD', 'infrastructure');
  assert.ok(terms.maximumRatePct <= 8.5);
  assert.ok(terms.maximumTermYears <= 40);
  const badTerms = api.requestLoan({
    countryId: 'BGD', amountUsd: 500e6, requestId: 'out-of-band-rate',
    annualInterestRatePct: 99, termYears: 20, graceYears: 3
  });
  assert.equal(badTerms.ok, false);
  assert.equal(badTerms.code, 'RATE_OUTSIDE_NEGOTIATION_RANGE');
  const partner = api.registerFundingPartner({ countryId: 'BGD', commitmentLimitUsd: 100e6 });
  assert.equal(partner.ok, true);
  assert.equal(partner.partner.role, 'LENDER');
  const tooLargePartner = api.registerFundingPartner({ countryId: 'BGD', commitmentLimitUsd: 9e9 });
  assert.equal(tooLargePartner.ok, false);
  assert.equal(tooLargePartner.code, 'PARTNER_COMMITMENT_OUT_OF_RANGE');
  const issue = api.requestLoan({ countryId: 'BGD', amountUsd: 100e6, requestId: 'workout-test-loan' });
  assert.equal(issue.ok, true);
  const loan = api.getLoans('BGD')[0];
  if (loan) {
    const rawLoan = state.governmentBanking.worldBankLending.loansByCountry.BGD[0];
    rawLoan.status = 'ARREARS';
    rawLoan.arrearsUsd = 1e6;
    rawLoan.daysPastDue = 120;
    const workout = api.requestRestructuring({
      countryId: 'BGD', loanId: rawLoan.loanId, annualInterestRatePct: rawLoan.annualInterestRatePct,
      termYears: Math.min(40, Math.ceil(rawLoan.termYears) + 1), graceYears: 1,
      reason: 'temporary-liquidity-shock'
    });
    assert.equal(workout.ok, true);
    assert.equal(workout.loan.status, 'RESTRUCTURED');
    assert.equal(workout.loan.arrearsUsd, 0);
  }
});

test('failed live refresh preserves the last valid World Bank observations and exposes offline status', async () => {
  const { context } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const before = api.getState().reference.countries.BGD.data.gdpUsd;
  const refreshed = await api.refreshWorldBankData(true);
  assert.equal(refreshed.ok, false);
  assert.equal(refreshed.status, 'OFFLINE_STALE');
  assert.deepEqual(
    JSON.parse(JSON.stringify(api.getState().reference.countries.BGD.data.gdpUsd)),
    JSON.parse(JSON.stringify(before))
  );
  assert.equal(api.assessCountry('BGD').gdpUsd, 100e9);
});


test('committed game turns automatically service World Bank contracts once and settle through Finance state', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const issue = api.requestLoan({
    countryId: 'BGD', amountUsd: 500e6, purpose: 'infrastructure',
    requestId: 'test-automatic-turn-service'
  });
  assert.equal(issue.ok, true);

  const bank = state.governmentBanking.worldBankLending;
  const loan = bank.loansByCountry.BGD[0];
  loan.graceYears = 0;
  loan.termYears = 5;
  loan.ageYears = 1;
  state.simulation.turn = 2;
  const accruedInterest = api.accrueInterest('BGD', 1 / 365, 2);
  assert.ok(accruedInterest > 0);
  state.economy.BANGLADESH.debt += accruedInterest;

  const treasuryBefore = state.finance.BGD.omegaFinance.treasuryBalanceUsd;
  const debtBefore = state.economy.BANGLADESH.debt;
  context.dispatchEvent(new context.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED', {
    detail: { turn: 2, simulationTurn: 2, stepDurationMs: 30 * 86400000 }
  }));

  const settled = bank.ledger.filter(row => row.type === 'WORLD_BANK_DEBT_SERVICE_SETTLED' && row.turn === 2);
  assert.equal(settled.length, 1, 'the daily commit creates one authoritative debt-service settlement');
  assert.ok(settled[0].amountUsd > 0);
  assert.ok(loan.outstandingPrincipalUsd < issue.loan.originalPrincipalUsd, 'scheduled payment reduces contract principal');
  assert.ok(state.finance.BGD.omegaFinance.treasuryBalanceUsd < treasuryBefore, 'repayment debits Treasury cash');
  assert.ok(state.economy.BANGLADESH.debt < debtBefore, 'repayment reduces authoritative public debt');
  assert.ok(Math.abs((debtBefore - state.economy.BANGLADESH.debt) - settled[0].amountUsd) < 0.02,
    'the consolidated national debt reduction includes principal and paid interest');
  const afterDebt = state.economy.BANGLADESH.debt;
  const afterTreasury = state.finance.BGD.omegaFinance.treasuryBalanceUsd;
  context.dispatchEvent(new context.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED', {
    detail: { turn: 2, simulationTurn: 2, stepDurationMs: 30 * 86400000 }
  }));
  assert.equal(state.economy.BANGLADESH.debt, afterDebt, 'a duplicate event cannot settle the same turn twice');
  assert.equal(state.finance.BGD.omegaFinance.treasuryBalanceUsd, afterTreasury);
  assert.equal(bank.ledger.filter(row => row.type === 'WORLD_BANK_DEBT_SERVICE_SETTLED' && row.turn === 2).length, 1);
});


test('World Bank country facts use live values first and WDI observations as sourced fallback data', async () => {
  const { context, state } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  await api.init();
  const reference = state.governmentBanking.worldBankLending.reference.countries.DGT;
  reference.data = {
    gdpUsd: { value: 6.5e9, year: 2024, indicatorCode: 'NY.GDP.MKTP.CD' },
    gdpGrowthPct: { value: 3.4, year: 2024, indicatorCode: 'NY.GDP.MKTP.KD.ZG' },
    inflationPct: { value: 4.2, year: 2024, indicatorCode: 'FP.CPI.TOTL.ZG' },
    unemploymentPct: { value: 6.2, year: 2024, indicatorCode: 'SL.UEM.TOTL.ZS' },
    publicDebtLocalCurrency: { value: 450e9, year: 2024, indicatorCode: 'GC.DOD.TOTL.CN' },
    officialExchangeRateLocalPerUsd: { value: 110, year: 2024, indicatorCode: 'PA.NUS.FCRF' },
    reservesUsd: { value: 1.0e9, year: 2024, indicatorCode: 'FI.RES.TOTL.CD' }
  };
  const facts = api.getCountryFacts('DGT');
  assert.equal(facts.simulationDataAvailable, false);
  assert.equal(facts.referenceDataAvailable, true);
  assert.equal(facts.gdpUsd, 6.5e9);
  assert.equal(facts.inflationPct, 4.2);
  assert.ok(Math.abs(facts.debtUsd - (450e9 / 110)) < 0.01);
  assert.equal(facts.debtToGdpPct, facts.debtUsd / facts.gdpUsd * 100);
  assert.equal(facts.creditDataComparable, true);
  assert.ok(Math.abs(facts.creditDebtUsd - facts.debtUsd) < 0.01);
  assert.equal(facts.dataSources.debtUsd.source, 'WORLD_BANK_WDI_DERIVED');
  assert.equal(facts.dataSources.debtUsd.year, 2024);
  assert.equal(facts.dataSources.publicDebtLocalCurrency.indicatorCode, 'GC.DOD.TOTL.CN');
  assert.equal(facts.dataSources.officialExchangeRateLocalPerUsd.indicatorCode, 'PA.NUS.FCRF');
  assert.equal(facts.dataSources.gdpUsd.source, 'WORLD_BANK_WDI_V2');
  assert.equal(facts.dataSources.gdpUsd.year, 2024);
  assert.equal(facts.dataSources.inflationPct.indicatorCode, 'FP.CPI.TOTL.ZG');
  assert.ok(facts.dataConfidencePct >= 80);
  assert.equal(facts.economicDataAvailable, true);
  const assessment = api.assessCountry('DGT');
  assert.notEqual(assessment.decision, 'DATA_INSUFFICIENT');
  assert.equal(assessment.referenceDataAvailable, true);
});


test('World Bank does not disburse when the 197-country notification router is absent',async()=>{
  const {context,state}=makeRuntime();
  await context.OmegaWorldBankLending.init();
  const beforeDebt=state.economy.BANGLADESH.debt;
  const beforeCash=state.finance.BGD.available;
  context.OmegaGovernmentBanking=null;
  const result=context.OmegaWorldBankLending.requestLoan({
    countryId:'BGD',amountUsd:500e6,purpose:'infrastructure',requestId:'missing-ib-router'
  });
  assert.equal(result.ok,false);
  assert.equal(result.code,'IB_NOTIFICATION_ROUTER_NOT_READY');
  assert.equal(state.economy.BANGLADESH.debt,beforeDebt);
  assert.equal(state.finance.BGD.available,beforeCash);
});


test('World Bank blocks sovereign credit when GDP and debt observations come from different years',async()=>{
  const {context,state}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  const reference=state.governmentBanking.worldBankLending.reference.countries.DGT;
  reference.data={
    gdpUsd:{value:6.5e9,year:2024,indicatorCode:'NY.GDP.MKTP.CD'},
    publicDebtPctGdp:{value:63,year:2023,indicatorCode:'GC.DOD.TOTL.GD.ZS'}
  };
  const facts=api.getCountryFacts('DGT');
  assert.equal(facts.creditDataComparable,false);
  assert.equal(facts.creditDebtUsd,null);
  assert.equal(facts.economicDataAvailable,false);
  const assessment=api.assessCountry('DGT');
  assert.equal(assessment.decision,'DATA_INSUFFICIENT');
  assert.equal(assessment.maxLoanUsd,0);
});


test('World Bank does not mix legacy baseline public debt with current WDI GDP for credit eligibility',async()=>{
  const {context,state,profiles}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  const profile=profiles.find(row=>row.iso3==='DGT');
  profile.indicators={gdpCurrentUsd:20e9,publicDebtUsd:2e9,publicDebtToGdpPct:10};
  profile.sourceValues={gdp:20e9,debt:2e9};
  profile.provenance={status:'EXISTING_GAME_BASELINE_NOT_EXTERNALLY_REVALIDATED'};
  state.economy.DATA_GAP={};
  const reference=state.governmentBanking.worldBankLending.reference.countries.DGT;
  reference.data={gdpUsd:{value:6.5e9,year:2024,indicatorCode:'NY.GDP.MKTP.CD'}};
  const facts=api.getCountryFacts('DGT');
  assert.equal(facts.gdpUsd,6.5e9);
  assert.equal(facts.debtUsd,2e9);
  assert.equal(facts.creditDataComparable,false);
  assert.equal(facts.economicDataAvailable,false);
  const assessment=api.assessCountry('DGT');
  assert.equal(assessment.decision,'DATA_INSUFFICIENT');
  assert.equal(assessment.maxLoanUsd,0);
});


test('World Bank prefers a same-year published central-government debt/GDP ratio over currency-converted stock',async()=>{
  const {context,state}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  const reference=state.governmentBanking.worldBankLending.reference.countries.DGT;
  reference.data={
    gdpUsd:{value:6.5e9,year:2024,indicatorCode:'NY.GDP.MKTP.CD'},
    publicDebtPctGdp:{value:63,year:2024,indicatorCode:'GC.DOD.TOTL.GD.ZS'},
    publicDebtLocalCurrency:{value:450e9,year:2024,indicatorCode:'GC.DOD.TOTL.CN'},
    officialExchangeRateLocalPerUsd:{value:110,year:2024,indicatorCode:'PA.NUS.FCRF'}
  };
  const facts=api.getCountryFacts('DGT');
  assert.equal(facts.creditDataComparable,true);
  assert.equal(facts.debtToGdpPct,63);
  assert.equal(facts.creditDebtUsd,6.5e9*0.63);
  assert.equal(facts.debtUsd,6.5e9*0.63);
  assert.equal(facts.dataSources.debtUsd.derivedFrom,'gdpUsd × debtToGdpPct / 100');
});


test('live sovereign debt and fiscal balances are never overwritten by WDI-derived estimates',async()=>{
  const {context,state}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  state.economy.DATA_GAP={debt:4e9,budget_balance:-900e6};
  const reference=state.governmentBanking.worldBankLending.reference.countries.DGT;
  reference.data={
    gdpUsd:{value:6.5e9,year:2024,indicatorCode:'NY.GDP.MKTP.CD'},
    publicDebtPctGdp:{value:63,year:2024,indicatorCode:'GC.DOD.TOTL.GD.ZS'},
    fiscalBalancePctGdp:{value:-4,year:2024,indicatorCode:'GC.NLD.TOTL.GD.ZS'}
  };
  const facts=api.getCountryFacts('DGT');
  assert.equal(facts.debtUsd,4e9,'live public debt remains authoritative');
  assert.equal(facts.dataSources.debtUsd.source,'OMEGA_LIVE_GAME_STATE');
  assert.equal(facts.creditDataComparable,false,'live debt cannot be paired with WDI GDP/ratio');
  assert.equal(facts.creditDebtUsd,null);
  assert.equal(facts.fiscalBalanceUsd,-900e6,'live fiscal balance remains authoritative');
  assert.equal(facts.dataSources.fiscalBalanceUsd.source,'OMEGA_LIVE_GAME_STATE');
});


test('World Bank lending screens use direct banking language without redundant game disclaimers', async () => {
  const { context } = makeRuntime();
  const api = context.OmegaWorldBankLending;
  const host = {
    innerHTML: '',
    dataset: {},
    isConnected: true,
    setAttribute() {},
    addEventListener() {}
  };
  for (const tab of ['overview', 'lend', 'contracts', 'countries', 'partners', 'reference', 'rules']) {
    const rendered = await api.renderToHost(host, tab);
    assert.equal(rendered.ok, true, tab + ' panel should render');
    assert.doesNotMatch(host.innerHTML,
      /\bgame\b|\bsimulation\b|\bsimulated\b|game-only|real-money|real-world|not real/i,
      tab + ' panel must not label itself as a game or disclaim real-world status');
  }
});


test('cooperative World Bank assessment yields between bounded country batches',async()=>{
  const {context}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  let yields=0;
  context.setTimeout=callback=>{yields++;return setTimeout(callback,0);};
  const result=await api.evaluateAllCooperatively(true,{batchSize:1});
  assert.equal(result.countriesAssessed,3);
  assert.equal(result.turn,1);
  assert.equal(yields,2,'three country assessments with one-country batches must yield twice');
  const metrics=api.diagnostics().cooperativeAssessment;
  assert.equal(metrics.countryCount,3);
  assert.equal(metrics.batchCount,3);
  assert.equal(metrics.lastStatus,'COMPLETED');
});

test('a committed day runs one credit reassessment and skips a cached reference refresh pass',async()=>{
  const {context}=makeRuntime();
  const api=context.OmegaWorldBankLending;
  await api.init();
  const before=api.diagnostics().cooperativeAssessment.runs;
  context.dispatchEvent(new context.CustomEvent('OMEGA_SIMULATION_TURN_COMMITTED',{
    detail:{turn:2,simulationTurn:2,stepDurationMs:86400000}
  }));
  await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  const after=api.diagnostics().cooperativeAssessment;
  assert.equal(after.runs,before+1,'Finance mutations and an already-fresh WDI cache must not start duplicate full scans');
  assert.equal(after.turn,2);
});
