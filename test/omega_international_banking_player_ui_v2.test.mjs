import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ui = readFileSync(new URL('../omega_international_banking_player_ui_v2.js', import.meta.url), 'utf8');
const bankRuntime = readFileSync(new URL('../omega_government_banking_runtime_v1.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../omega_international_banking_ui_v1.css', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../omega_ui_v2/app.js', import.meta.url), 'utf8');
const ministry = readFileSync(new URL('../omega_ui_v2/screens/ministry-detail.js', import.meta.url), 'utf8');
const tradeUi = readFileSync(new URL('../omega_resource_command_center_ui_v1.js', import.meta.url), 'utf8');
const tradeRuntime = readFileSync(new URL('../omega_global_trade_system.js', import.meta.url), 'utf8');
const serviceWorker = readFileSync(new URL('../omega-offline-map-sw.js', import.meta.url), 'utf8');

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
  assert.match(ui, /getCountryBilateralLoanQuote/);
  assert.match(ui, /getInstitutionLoanQuote/);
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
  assert.match(ui, /Grace period/);
  assert.match(ui, /Next lender review in/);
  assert.match(ui, /game days/);
  assert.match(ui, /type="text" inputmode="decimal" placeholder="e.g. 750M"/);
  assert.match(ui, /amountUsd: parseAmount\(data.amountUsd\)/);
  assert.match(ui, /\['ACTIVE', 'APPROVED_AND_DISBURSED', 'APPROVED_AND_POSTED', 'DISBURSED', 'REPAID'\]/);
  assert.match(ui, /'OFFERED'/);
  assert.match(ui, /'RECONCILIATION_REQUIRED'/);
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
  assert.match(bankRuntime, /responseReviewIntervalTurns:5/);
  assert.match(bankRuntime, /requestExpiryTurns:30/);
});


test('abbreviated principal input and lender-specific repayment estimates are calculated correctly', () => {
  const finiteStart = ui.indexOf('  function finite(value) {');
  const parserEnd = ui.indexOf('  function esc(value) {', finiteStart);
  const scheduleStart = ui.indexOf('  function repaymentBreakdown(', parserEnd);
  const lenderDefaultsStart = ui.indexOf('  function getLenderDefaults(', scheduleStart);
  assert.ok(finiteStart >= 0 && parserEnd > finiteStart && scheduleStart > parserEnd && lenderDefaultsStart > scheduleStart);
  const helpers = ui.slice(finiteStart, parserEnd) + ui.slice(scheduleStart, lenderDefaultsStart) +
    '\nreturn { parseAmount, repaymentBreakdown };';
  const math = runInNewContext('(function () {\n' + helpers + '\n})()');

  assert.equal(math.parseAmount('2.5B'), 2_500_000_000);
  assert.equal(math.parseAmount('$750M'), 750_000_000);
  assert.equal(math.parseAmount('1.2T'), 1_200_000_000_000);
  assert.equal(math.parseAmount('1,250,000'), 1_250_000);
  assert.equal(math.parseAmount('2.5BB'), null);

  const worldBank = math.repaymentBreakdown(100, 10, 5, 2, 'world-bank');
  const country = math.repaymentBreakdown(100, 10, 5, 2, 'country');
  const institution = math.repaymentBreakdown(100, 10, 5, 2, 'institution');
  const annualPayment = (principal, rate, years) =>
    principal * rate / (1 - Math.pow(1 + rate, -years));
  assert.ok(Math.abs(worldBank.graceAnnual - 10) < 1e-9);
  assert.ok(Math.abs(worldBank.graceMonthly - (10 / 12)) < 1e-9);
  assert.ok(Math.abs(worldBank.total - (annualPayment(100, 0.1, 3) * 3 + 20)) < 1e-8);
  assert.ok(Math.abs(country.total - annualPayment(120, 0.1, 3) * 3) < 1e-8);
  assert.ok(Math.abs(institution.total - annualPayment(121, 0.1, 3) * 3) < 1e-8);
  assert.notEqual(worldBank.total, country.total);
  assert.notEqual(country.total, institution.total);
});

test('the International Banking presentation contains no currency conversion or industrial asset controls', () => {
  assert.doesNotMatch(ui, /data-ib2-form="(?:convert|transfer|currency)"/i);
  assert.doesNotMatch(ui, /data-ib2-action="(?:convert|exchange)"/i);
  assert.doesNotMatch(ui, /data-ib2-(?:factory|mine|production|industrial-income)/i);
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
  assert.match(ui, /USD sovereign lending only/);
  assert.doesNotMatch(ui, /data-market-currency-form|data-market-currency-choice/);
});

test('the visual system keeps the loan workspace compact and mobile responsive', () => {
  assert.match(css, /\.ib2-hero\s*\{/);
  assert.match(css, /\.ib2-nav\s*\{/);
  assert.match(css, /\.ib2-payment-summary\s*\{/);
  assert.match(css, /\.ib2-policy-card\s*\{/);
  assert.match(css, /\.ib2-status--good\s*\{/);
  assert.match(css, /@media\(max-width:520px\)/);
  assert.match(css, /font-size:\s*14px !important/);
  assert.match(css, /\.ib2-root \.ib2-summary strong/);
  assert.match(css, /\.ib2-root \.ib2-section-title h3/);
  assert.match(css, /\.ib2-root \.ib2-table td/);
  assert.match(css, /color:\s*#142238/);
  assert.match(css, /@media \(max-width: 520px\)/);
  assert.doesNotMatch(css.slice(css.indexOf("/* Clear typography and high-contrast banking workspace")), /font-size:8px/);
});



test('the player workspace exposes lender rules, global economic data and the authoritative Finance ledger', () => {
  assert.match(ui, /\['banks','Lenders'\]/);
  assert.match(ui, /\['world','World economy'\]/);
  assert.match(ui, /\['ledger','Ledger'\]/);
  assert.match(ui, /activeView === 'banks'/);
  assert.match(ui, /activeView === 'world'/);
  assert.match(ui, /activeView === 'ledger'/);
  assert.match(ui, /getDomesticBankingSystem/);
  assert.match(ui, /getInstitutionLoanQuote/);
  assert.match(ui, /return programs\.map\(function \(program\)/);
  assert.match(ui, /data-ib2-use-purpose/);
  assert.match(ui, /data-ib2-world-search/);
  assert.match(ui, /data-ib2-world-sort/);
  assert.match(ui, /getCountryEconomicBoardPage/);
  assert.match(ui, /getInternationalBankingRankings/);
  assert.match(ui, /getFinanceState/);
  assert.match(ui, /bankEntries/);
  assert.match(ui, /Bank clearing transactions/);
  assert.match(ui, /Finance Ministry · Treasury &amp; public-debt ledger/);
  assert.match(ui, /principalPaidUsd/);
  assert.match(ui, /interestPaidUsd/);
  assert.match(css, /\.ib2-world-table/);
  assert.match(css, /\.ib2-ledger-table/);
});

test('the offline app shell versions and preloads the player banking workflow', () => {
  const cacheVersion = Number((serviceWorker.match(/omega-offline-atlas-shell-v(\d+)/) || [])[1]);
  assert.ok(cacheVersion >= 188, 'offline shell must include the latest banking and Central Bank assets');
  assert.match(serviceWorker, /\.\/omega_international_banking_player_ui_v2\.js/);
});


test('Banking opens on a clear overview and uses the host page as its only heading', () => {
  const renderStart = ui.indexOf('  function render(host) {');
  const renderEnd = ui.indexOf('  function updateApplyPolicy(', renderStart);
  const renderer = ui.slice(renderStart, renderEnd);
  const overviewStart = ui.indexOf('  function overviewMarkup(snapshot) {');
  const overviewEnd = ui.indexOf('  function render(host) {', overviewStart);
  const overview = ui.slice(overviewStart, overviewEnd);
  assert.match(ui, /var activeView = 'overview'/);
  assert.match(ui, /\['overview','Overview'\]/);
  assert.match(overview, /Banking workspace/);
  assert.match(overview, /data-ib2-view=\"apply\"/);
  assert.match(overview, /data-ib2-view=\"status\"/);
  assert.match(overview, /data-ib2-view=\"loans\"/);
  assert.match(overview, /data-ib2-view=\"banks\"/);
  assert.doesNotMatch(renderer, /<header class=\"ib2-hero/);
  assert.doesNotMatch(renderer, /GOVERNMENT · TREASURY &amp; FINANCE/);
  assert.match(ministry, /CENTRAL BANK · INTERNATIONAL CLEARING/);
  assert.match(ministry, /data-omega-v2-open-international-banking="true"/);
  assert.match(ministry, /data-omega-v2-international-banking-host/);
  assert.match(ministry, /data-omega-v2-back-finance/);
  assert.match(app, /function openInternationalBanking/);
  assert.match(app, /state\.ministryId = 'treasury_finance'/);
  assert.match(app, /onOpenFinanceDashboard:function/);
});

test('active loan contracts have a mobile card layout with the same real repayment actions', () => {
  assert.match(ui, /function contractData\(snapshot\)/);
  assert.match(ui, /function contractCards\(snapshot\)/);
  assert.match(ui, /class="ib2-contract-cards"/);
  assert.match(ui, /var type = row.kind === 'institution' \? 'repay-institution' : 'repay-country'/);
  assert.match(ui, /data-ib2-form=/);
  assert.match(ui, /repay-institution/);
  assert.match(ui, /repay-country/);
  assert.match(css, /\.ib2-root \.ib2-desktop-contracts\s*\{\s*display:none/);
  assert.match(css, /\.ib2-root \.ib2-contract-cards\s*\{\s*display:grid/);
});

test('banking forms become single-column and navigation stays legible on phone screens', () => {
  assert.match(css, /\.ib2-root \.ib2-apply-form,\.ib2-root \.ib2-compact-form\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /\.ib2-root \.ib2-rate-pair\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /\.ib2-root \.ib2-summary-grid\s*\{\s*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.ib2-nav-btn:focus-visible/);
});


test('Treasury and Finance owns the canonical International Banking entry point', () => {
  assert.match(ministry, /id === 'treasury_finance' && section === 'banking'/);
  assert.match(ministry, /data-omega-v2-open-international-banking="true"/);
  assert.match(ministry, /data-omega-v2-back-finance/);
  assert.match(ministry, /id === 'central_bank' \|\| financeBankingView/);
  assert.match(ministry, /onOpenInternationalBanking\(\)/);
  assert.match(app, /function openInternationalBanking/);
  assert.match(app, /state\.ministryId = 'treasury_finance'/);
  assert.match(app, /onOpenFinanceDashboard:function/);
});


test('borrowers cannot manually choose an interest rate outside the selected lender policy', () => {
  assert.match(ui, /Annual interest · lender policy/);
  assert.match(ui, /type="hidden" name="annualInterestRatePct" data-ib2-rate required/);
  assert.doesNotMatch(ui, /Your proposed annual interest/);
  assert.match(ui, /rate\.value = Number\(defaults\.rate\)\.toFixed\(2\)/);
  assert.match(ui, /if \(rate\) rate\.value = ''/);
  const applyStart = ui.indexOf("if (activeView === 'apply')");
  const applyEnd = ui.indexOf("} else if (activeView === 'status')", applyStart);
  const applyMarkup = ui.slice(applyStart, applyEnd);
  assert.equal((applyMarkup.match(/data-ib2-schedule-note/g) || []).length, 1);
  assert.match(ui, /Submit loan application/);
});


test('Banking typography uses readable type sizes and strong text contrast', () => {
  const visualLayer = css.slice(css.indexOf('/* Clear typography and high-contrast banking workspace'));
  assert.ok(visualLayer.length > 10000, 'complete visual layer should be present');
  assert.match(visualLayer, /font-size:\s*14px !important/);
  assert.match(visualLayer, /font-size:\s*18px !important/);
  assert.match(visualLayer, /--ib2-ink:\s*#142238/);
  assert.match(visualLayer, /color:\s*#40536b/);
  assert.match(visualLayer, /background:\s*#fff/);
  assert.match(visualLayer, /min-height:\s*43px !important/);
  assert.match(visualLayer, /grid-template-columns: repeat\(3,minmax\(0,1fr\)\)/);
});
