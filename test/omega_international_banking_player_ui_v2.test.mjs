import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../omega_international_banking_player_ui_v2.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../omega_international_banking_ui_v1.css', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ministry = readFileSync(new URL('../omega_ui_v2/screens/ministry-detail.js', import.meta.url), 'utf8');
const tradeUi = readFileSync(new URL('../omega_resource_command_center_ui_v1.js', import.meta.url), 'utf8');
const tradeRuntime = readFileSync(new URL('../omega_global_trade_system.js', import.meta.url), 'utf8');

test('Finance loads the player workflow after the authoritative lending runtimes', () => {
  const bankAt = index.indexOf('omega_government_banking_runtime_v1.js');
  const worldBankAt = index.indexOf('omega_world_bank_lending_runtime_v1.js');
  const uiAt = index.indexOf('omega_international_banking_player_ui_v2.js');
  assert.ok(bankAt >= 0 && worldBankAt > bankAt && uiAt > worldBankAt);
});

test('the player has one universal application form and lender-specific policy preview', () => {
  assert.match(ui, /data-ib2-form="apply"/);
  assert.match(ui, /data-ib2-lender/);
  assert.match(ui, /data-ib2-policy-preview/);
  assert.match(ui, /getCountryLoanPolicy/);
  assert.match(ui, /getInstitutions/);
  assert.match(ui, /getCentralBanks/);
  assert.match(ui, /availableFacilityUsd/);
  assert.match(ui, /maximumLendingUsd/);
  assert.match(ui, /lenderTerms\.npcRateMinPct/);
  assert.match(ui, /borrowerTerms\.recommendedTermYears/);
});

test('institution, World Bank and country lending use their existing authorities', () => {
  assert.match(ui, /requestInstitutionFinance/);
  assert.match(ui, /acceptInstitutionOffer/);
  assert.match(ui, /repayInstitutionFinance/);
  assert.match(ui, /worldBank\.requestLoan/);
  assert.match(ui, /requestCountryLoan/);
  assert.match(ui, /respondToCountryLoanRequest/);
  assert.match(ui, /acceptCountryLoanOffer/);
  assert.match(ui, /repayCountryLoan/);
});

test('loan application, status negotiation and active repayments are separate views', () => {
  assert.match(ui, /data-ib2-view="apply"/);
  assert.match(ui, /data-ib2-view="status"/);
  assert.match(ui, /data-ib2-view="loans"/);
  assert.match(ui, /activeView === 'apply'/);
  assert.match(ui, /activeView === 'status'/);
  assert.match(ui, /activeView === 'loans'/);
  assert.match(ui, /Applications &amp; negotiations/);
  assert.match(ui, /Requests received from other countries/);
  assert.match(ui, /Offers and negotiation replies/);
  assert.match(ui, /Active loans &amp; repayments/);
  assert.match(ui, /APPROVED_PENDING_ACCEPTANCE/);
  assert.match(ui, /APPROVED_AND_POSTED/);
  assert.match(ui, /Treasury auto-service/);
  assert.match(ui, /responseWindow\(row, row.kind, snapshot.currentTurn\)/);
  assert.match(ui, /data-ib2-total-return/);
  assert.match(ui, /data-ib2-annual-payment/);
  assert.match(ui, /data-ib2-monthly-payment/);
});

test('lender quotes, proposed interest and amortized return estimates are wired to the workflow', () => {
  assert.match(ui, /getInstitutionLoanQuote/);
  assert.match(ui, /getCountryBilateralLoanQuote/);
  assert.match(ui, /getLenderDefaults/);
  assert.match(ui, /data-ib2-auto-rate/);
  assert.match(ui, /annualInterestRatePct: rate/);
  assert.match(ui, /repaymentBreakdown/);
  assert.match(ui, /annual \/ 12/);
  assert.match(ui, /getCurrentTurn/);
  assert.match(ui, /responseReviewIntervalTurns:5/);
  assert.match(ui, /requestExpiryTurns:30/);
});

test('the International Banking presentation contains no currency conversion or industrial asset controls', () => {
  assert.doesNotMatch(ui, /data-ib2-form="(?:convert|transfer|currency)"/i);
  assert.doesNotMatch(ui, /data-ib2-action="(?:convert|exchange)"/i);
  assert.doesNotMatch(ui, /factory|mine|production|industrial income/i);
  assert.doesNotMatch(ui, /data-ib2-tab/);
  assert.doesNotMatch(ministry, /central-bank network, currency exchange, institutional and sovereign lending/);
  assert.match(ministry, /loan applications, lender decisions, sovereign contracts and repayments/);
});

test('local-currency deals are negotiated directly in Trade & Commerce, not in International Banking', () => {
  assert.match(tradeUi, /data-market-currency-form/);
  assert.match(tradeUi, /proposeCurrencyAgreement/);
  assert.match(tradeUi, /acceptCurrencyAgreement/);
  assert.match(tradeUi, /rejectCurrencyAgreement/);
  assert.match(tradeUi, /data-market-currency-choice/);
  assert.match(tradeUi, /currencyAgreementId:valueOf\('currencyAgreementId'\)\|\|null/);
  assert.match(tradeRuntime, /resolveCurrencyAgreement\?\.\(buyer,seller,request\.currencyAgreementId\)/);
  assert.match(ui, /USD lending only/);
  assert.doesNotMatch(ui, /data-market-currency-form|data-market-currency-choice/);
});

test('the visual system keeps the loan workspace compact and mobile responsive', () => {
  assert.match(css, /\.ib2-hero\s*\{/);
  assert.match(css, /\.ib2-nav\s*\{/);
  assert.match(css, /\.ib2-payment-summary\s*\{/);
  assert.match(css, /\.ib2-policy-card\s*\{/);
  assert.match(css, /\.ib2-status--good\s*\{/);
  assert.match(css, /@media\(max-width:520px\)/);
  assert.match(css, /min-height:31px/);
});

, () => {
  assert.match(css, /\.ib2-hero\s*\{/);
  assert.match(css, /\.ib2-summary-grid\s*\{/);
  assert.match(css, /\.ib2-policy-card\s*\{/);
  assert.match(css, /\.ib2-status--good\s*\{/);
  assert.match(css, /@media\(max-width:620px\)/);
});
