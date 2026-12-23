import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const countryManifest = JSON.parse(readFileSync(new URL('../minister_country_roster_manifest_v1.json', import.meta.url), 'utf8'));
const playableCountryIds = Object.keys(countryManifest.countries);

function readPath(root, path) {
  return String(path || '').split('.').reduce((value, key) => value == null ? undefined : value[key], root);
}
function writePath(root, path, value) {
  const parts = String(path || '').split('.');
  const last = parts.pop();
  let cursor = root;
  for (const part of parts) {
    if (!cursor[part] || typeof cursor[part] !== 'object') cursor[part] = {};
    cursor = cursor[part];
  }
  cursor[last] = structuredClone(value);
}
function countryResource(stock, reserve, daily, unmet) {
  return {
    inventory: { crude_oil: stock },
    reserves: { crude_oil: reserve },
    production: { crude_oil: 10 },
    demandRuntime: { byResource: { crude_oil: {
      demandPerDay: daily, consumerDemandPerDay: daily, unmetDemand: unmet,
      pendingImportQuantity: 0, stockCoverageDays: stock / Math.max(daily, 1)
    } } }
  };
}

test('bilateral trade market intelligence, negotiation, contract execution and balance are deterministic', async () => {
  const relation = () => ({ overall: 85, trade: 90, trust: 80, political: 85, trade_agreement: true, sanctions: false, war_state: false });
  globalThis.Game = { state: {
    simulation: { turn: 0, date: '2015-01-01T00:00:00.000Z', stepDurationMs: 10000 },
    resource: {
      BGD: countryResource(18000, 500, 10, 500),
      SAU: countryResource(30000, 1000, 1, 1000),
      IND: countryResource(12000, 400, 2, 350)
    },
    finance: {
      BGD: { available: 500000, reserves: 600000, currencyCode: 'USD' },
      SAU: { available: 350000, reserves: 450000, currencyCode: 'USD' },
      IND: { available: 100000, reserves: 150000, currencyCode: 'USD' }
    },
    foreign: {
      BGD: { relations: { SAU: relation(), IND: relation() }, treaties: {} },
      SAU: { relations: { BGD: relation(), IND: relation() }, treaties: {} },
      IND: { relations: { BGD: relation(), SAU: relation() }, treaties: {} }
    },
    trade: {
      BGD: { importRequests: [], globalTradeLedger: { requests: [], decisions: [], settlements: [] } },
      SAU: { importRequests: [], globalTradeLedger: { requests: [], decisions: [], settlements: [] } },
      IND: { importRequests: [], globalTradeLedger: { requests: [], decisions: [], settlements: [] } }
    }
  } };

  globalThis.Omega = {};
  const playableCountrySet = new Set(playableCountryIds);
  globalThis.OmegaMinisterIdentityPool = {
    getPlayableCountryIds() { return playableCountryIds.slice(); },
    isPlayableCountry(value) { return playableCountrySet.has(String(value || '').trim().toUpperCase()); }
  };
  globalThis.OmegaForexMonetaryEngine = { getRate(code) {
    const rates = { USD: 1, BDT: 120, INR: 83 };
    return rates[String(code || '').toUpperCase()] ?? null;
  } };
  const handlers = new Map();
  const schedulerHandlers = new Map();
  globalThis.Omega.WorldSimulationScheduler = {
    registerCountryHandler(name, handler, options) {
      schedulerHandlers.set(name, { handler, options });
      return () => schedulerHandlers.delete(name);
    }
  };

  let failNextSellerRatification = false;

  globalThis.Omega.MinistryInteroperability = {
    registerAction() { return true; },
    registerCommandHandler(type, owner, handler) { handlers.set(owner + ':' + type, handler); },
    emitEvent() { return true; },
    dispatchCommand(source, actionId, countryId, payload = {}, options = {}) {
      const country = String(countryId || '').toUpperCase();
      const type = String(options.commandType || actionId || '');
      if (type === 'OMEGA_TREATY_ACTIVATE') {
        if (country === 'SAU' && failNextSellerRatification) {
          failNextSellerRatification = false;
          return { status: 'FAILED', result: { accepted: false, reason: 'TEST_SELLER_RATIFICATION_TEMPORARY_FAILURE' } };
        }
        const foreign = globalThis.Game.state.foreign[country] || (globalThis.Game.state.foreign[country] = {});
        foreign.treaties = foreign.treaties || {};
        foreign.treaties[String(payload.targetCountryId).toUpperCase()] = {
          status: 'ACTIVE', stage: 'IMPLEMENTED', treatyType: payload.treatyType,
          terms: structuredClone(payload.terms || {}), activatedTurn: globalThis.Game.state.simulation.turn
        };
        return { status: 'APPLIED', result: { accepted: true, status: 'ACTIVE' } };
      }
      if (type === 'OMEGA_TREATY_TERMINATE') {
        const foreign = globalThis.Game.state.foreign[country] || {};
        if (foreign.treaties) delete foreign.treaties[String(payload.targetCountryId).toUpperCase()];
        return { status: 'APPLIED', result: { accepted: true } };
      }
      if (type === 'OMEGA_TRADE_FINANCE_DEBIT' || type === 'OMEGA_TRADE_FINANCE_CREDIT') {
        const finance = globalThis.Game.state.finance[country];
        const amount = Number(payload.amount);
        if (!finance || !Number.isFinite(amount) || amount < 0) {
          return { status: 'FAILED', result: { accepted: false, reason: 'FINANCE_AMOUNT_INVALID' } };
        }
        const settlementId = String(payload.settlementId || '');
        const history = Array.isArray(finance.tradeSettlementHistory) ? finance.tradeSettlementHistory : [];
        const ledgerType = type.endsWith('_DEBIT') ? 'DEBIT' : 'CREDIT';
        const previous = history.find(row => row.settlementId === settlementId && row.type === ledgerType);
        if (previous) return { status: 'APPLIED', result: { accepted: true, duplicate: true, amount: previous.amount } };
        if (ledgerType === 'DEBIT' && finance.available < amount) {
          return { status: 'FAILED', result: { accepted: false, reason: 'FINANCE_LIQUIDITY_INSUFFICIENT' } };
        }
        finance.available += ledgerType === 'DEBIT' ? -amount : amount;
        history.push({ settlementId, type: ledgerType, amount, turn: globalThis.Game.state.simulation.turn });
        finance.tradeSettlementHistory = history;
        return { status: 'APPLIED', result: { accepted: true, amount } };
      }
      const handler = handlers.get(source + ':' + type);
      if (!handler) return { status: 'UNHANDLED', result: { accepted: false, reason: 'HANDLER_NOT_FOUND' } };
      if (!globalThis.Game.state[source]) globalThis.Game.state[source] = {};
      if (!globalThis.Game.state[source][country]) globalThis.Game.state[source][country] = {};
      const tx = {
        get(path) {
          const parts = String(path || '').split('.');
          const domainName = parts.shift();
          return structuredClone(readPath(globalThis.Game.state[domainName] && globalThis.Game.state[domainName][country], parts.join('.')));
        },
        set(path, value) {
          const parts = String(path || '').split('.');
          const domainName = parts.shift();
          if (!globalThis.Game.state[domainName]) globalThis.Game.state[domainName] = {};
          if (!globalThis.Game.state[domainName][country]) globalThis.Game.state[domainName][country] = {};
          writePath(globalThis.Game.state[domainName][country], parts.join('.'), value);
        }
      };
      try {
        const result = handler({ commandId: options.commandId || type + '-' + country, commandType: type, payload: structuredClone(payload) },
          { countryId: country, stateTransaction: tx });
        return { status: result && result.accepted === false ? 'FAILED' : 'APPLIED', result };
      } catch (error) {
        return { status: 'FAILED', result: { accepted: false, reason: String(error && error.message || error) } };
      }
    }
  };

  const priceMap = { BGD: 95, SAU: 100, IND: 75 };
  globalThis.OmegaGlobalMarket = {
    productCatalog() {
      return [{ id: 'crude_oil', name: 'Crude oil', productType: 'RAW_RESOURCE', unit: 'barrels' }];
    },
    describeProduct(resourceId) {
      return resourceId === 'crude_oil' ? { id: resourceId, productType: 'RAW_RESOURCE', unit: 'barrels' } : null;
    },
    baselinePrice(resourceId) {
      return resourceId === 'crude_oil' ? { status: 'KNOWN', resourceId, price: 100, numeraire: 'USD', source: 'TEST_BASELINE' } : null;
    },
    localPriceFromUsd(countryId, value) {
      return Number(value) * (String(countryId).toUpperCase() === 'SAU' ? 2 : 1);
    },
    quote() { return { status: 'CLEARED', clearingPriceUsd: 100, referencePrice: 100, generatedTurn: globalThis.Game.state.simulation.turn }; },
    localPrice(country) { return priceMap[String(country).toUpperCase()] ?? null; },
    suppliers(resourceId, quantity, buyer) {
      if (resourceId !== 'crude_oil') return [];
      const target = String(buyer || '').toUpperCase();
      const rows = [
        { countryId: 'BGD', available: 17000 },
        { countryId: 'SAU', available: 28000 },
        { countryId: 'IND', available: 11000 }
      ];
      return rows.filter(row => row.countryId !== target && row.available >= (Number(quantity) || 0))
        .map(row => ({ ...row, marketQuote: { status: 'CLEARED' }, relationObserved: true }));
    }
  };

  globalThis.OmegaGlobalTrade = {
    currencyOf(country) {
      return globalThis.Game.state.finance[String(country).toUpperCase()]?.currencyCode || null;
    },
    settlementValues(buyer, seller, quantity, unitPrice, request = {}) {
      const usdValue = Number(quantity) * Number(unitPrice);
      const agreementId = String(request.currencyAgreementId || '');
      if (agreementId) {
        const agreement = globalThis.OmegaBilateralTradeAgreementV1?.resolveCurrencyAgreement(buyer, seller, agreementId);
        if (!agreement) return { buyerValue: null, sellerValue: null, fx: null,
          reason: 'BILATERAL_CURRENCY_AGREEMENT_NOT_ACTIVE' };
        return {
          buyerValue: usdValue * agreement.buyerRateLocalPerUsd,
          sellerValue: usdValue * agreement.sellerRateLocalPerUsd,
          fx: agreement.buyerRateLocalPerUsd / agreement.sellerRateLocalPerUsd,
          buyerCurrency: agreement.buyerCurrencyCode, sellerCurrency: agreement.sellerCurrencyCode,
          buyerRateLocalPerUsd: agreement.buyerRateLocalPerUsd,
          sellerRateLocalPerUsd: agreement.sellerRateLocalPerUsd,
          currencyAgreementId: agreement.agreementId, settlementMode: agreement.settlementMode
        };
      }
      return { buyerValue: usdValue, sellerValue: usdValue, fx: 1,
        buyerCurrency: 'USD', sellerCurrency: 'USD',
        buyerRateLocalPerUsd: 1, sellerRateLocalPerUsd: 1, settlementMode: 'USD_DEFAULT' };
    },
    relationScore(r) {
      if (!r) return null;
      if (r.war_state || r.sanctions) return 0;
      return (Number(r.overall) + Number(r.trade) + Number(r.trust) + Number(r.political)) / 400;
    },
    createRequest(country, payload) {
      const c = String(country).toUpperCase();
      const trade = globalThis.Game.state.trade[c];
      trade.importRequests = trade.importRequests || [];
      if (String(payload.governmentContractId || '').startsWith('BTA-')) {
        const sellerContracts = globalThis.Game.state.trade[String(payload.targetCountryId).toUpperCase()]?.bilateralContracts || [];
        const sellerMirror = sellerContracts.find(row => row.agreementId === payload.governmentContractId);
        if (!sellerMirror || sellerMirror.currentRequestId !== payload.requestId)
          return { accepted: false, reason: 'BTA_SELLER_REQUEST_NOT_PREAUTHORIZED' };
      }
      if (trade.importRequests.some(row => row.requestId === payload.requestId)) return { accepted: true, duplicate: true };
      trade.importRequests.push({
        requestId: payload.requestId, countryId: c, targetCountryId: payload.targetCountryId,
        resourceId: payload.resourceId, quantity: payload.quantity, unitPrice: payload.unitPrice,
        governmentContractId: payload.governmentContractId,
        currencyAgreementId: payload.currencyAgreementId || null,
        paymentDelayTurns: payload.paymentDelayTurns ?? 0,
        status: 'SENT', stage: 'OPEN', createdTurn: globalThis.Game.state.simulation.turn
      });
      return { accepted: true, requestId: payload.requestId };
    }
  };

  await import('../omega_bilateral_trade_agreement_system_v1.js');
  const bilateral = globalThis.OmegaBilateralTradeAgreementV1;
  assert.ok(bilateral, 'bilateral trade runtime must expose its API');
  assert.equal(bilateral.diagnostics().handlersInstalled, true, JSON.stringify(bilateral.diagnostics()));
  assert.equal(bilateral.diagnostics().schedulerRegistered, true, JSON.stringify(bilateral.diagnostics()));
  assert.deepEqual(bilateral.diagnostics().scheduledTiers, ['PLAYER', 'ACTIVE', 'MACRO']);
  assert.equal(bilateral.diagnostics().worldRosterScansOnTurn, false);
  assert.ok(schedulerHandlers.has('omega.bilateral-trade-agreement.country-runtime'));
  assert.equal(bilateral.listPlayableCountryIds().length, 197);
  assert.equal(bilateral.isPlayableCountry('BGD'), true);
  assert.equal(bilateral.isPlayableCountry('XKX'), false);
  const directActiveBypass = globalThis.Omega.MinistryInteroperability.dispatchCommand(
    'trade', 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', 'BGD',
    { agreement: {
      agreementId: 'BCA-DIRECT-ACTIVE-BYPASS', proposalId: 'BCP-DIRECT-ACTIVE-BYPASS',
      proposerCountryId: 'BGD', acceptanceRequiredFrom: 'IND',
      buyerCountryId: 'BGD', sellerCountryId: 'IND',
      buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'INR',
      buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 83,
      rateQuoteBasis: 'LOCAL_CURRENCY_PER_USD',
      effectiveTurn: 1, expiresTurn: 10, acceptedBy: ['BGD','IND'],
      status: 'ACTIVE', paymentTerms: { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: 0 }
    } },
    { turn: 0, commandType: 'OMEGA_BILATERAL_PUT_CURRENCY_AGREEMENT', correlationId: 'BCA-DIRECT-ACTIVE-BYPASS' }
  );
  assert.equal(directActiveBypass.status, 'FAILED');
  assert.equal(directActiveBypass.result.reason, 'BILATERAL_CURRENCY_PENDING_PROPOSAL_MIRROR_REQUIRED',
    'direct ministry commands must not create an active FX agreement without a two-country pending proposal');
  assert.equal(bilateral.processCountry('XKX').reason, 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST',
    'geography-only identities must not be scheduled as bilateral trade actors');
  const territoryTrade = bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-XKX-MUST-BLOCK', targetCountryId: 'XKX', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 1, unitPrice: 1, durationMonths: 12, intervalDays: 30
  });
  assert.equal(territoryTrade.accepted, false);
  assert.equal(territoryTrade.reason, 'COUNTRY_NOT_IN_197_COUNTRY_MANIFEST');
  const territoryCurrency = bilateral.proposeCurrencyAgreement('BGD', {
    buyerCountryId: 'BGD', sellerCountryId: 'XKX', buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'USD',
    buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 1, effectiveTurn: 1, expiresTurn: 10
  });
  assert.equal(territoryCurrency.accepted, false);
  assert.equal(territoryCurrency.reason, 'BILATERAL_CURRENCY_COUNTRY_NOT_IN_197_MANIFEST');

  // Unknown demand with no pending order is not evidence of a potential buyer.
  globalThis.Game.state.resource.NPL = {};
  globalThis.Game.state.trade.NPL = { importRequests: [] };
  globalThis.Game.state.finance.NPL = { currencyCode: 'NPR' };

  const synced = bilateral.syncMarket('BGD', 'SAU');
  assert.equal(synced.accepted, true, JSON.stringify(synced));
  const report = bilateral.getMarketReport('BGD', 'SAU');
  assert.equal(report.status, 'CURRENT');
  assert.equal(report.report.products[0].stock.status, 'KNOWN');
  assert.equal(report.report.products[0].expectedPrice.status, 'KNOWN');
  assert.equal(report.report.alternativeMarkets.competingBuyersForExports[0].status, 'OBSERVED');
  assert.equal(report.report.alternativeMarkets.competingBuyersForExports[0].alternatives.some(row => row.countryId === 'NPL'), false,
    'missing demand with no pending order must not be presented as an observed potential buyer');
  const potentialBuyer = report.report.alternativeMarkets.competingBuyersForExports[0].alternatives[0];
  assert.equal(potentialBuyer.status, 'POTENTIAL_BUYER');
  assert.equal(potentialBuyer.competingBidDisclosure, 'PRIVATE');
  assert.equal(Object.hasOwn(potentialBuyer, 'observedUnmetDemand'), false);
  assert.equal(Object.hasOwn(potentialBuyer, 'demandPerDay'), false);
  assert.equal(Object.hasOwn(potentialBuyer, 'existingRequests'), false);
  assert.equal(report.report.generatedTurn, 0);
  assert.ok(Number.isFinite(Date.parse(report.report.generatedAt)), 'market report must carry an ISO sync timestamp');
  assert.equal(report.report.simulationDate, '2015-01-01T00:00:00.000Z');
  assert.ok(typeof report.report.dataVersion === 'string' && report.report.dataVersion.length > 0);
  assert.equal(report.report.sourceFingerprint.length > 0, true);
  assert.equal(report.report.availableForeignCurrency.value, null,
    'market intelligence must not disclose the counterparty Treasury balance');
  assert.equal(report.report.availableForeignCurrency.status, 'UNKNOWN');
  assert.equal(report.report.paymentCapacity.value, 'NOT_DISCLOSED');

  globalThis.Game.state.trade.SAU.bilateralContracts = [{
    agreementId: 'SAU-IND-EXISTING', partnerCountryId: 'IND', sellerCountryId: 'SAU',
    buyerCountryId: 'IND', role: 'SELLER', resourceId: 'crude_oil', status: 'ACTIVE',
    quantityPerDelivery: 50, unitPrice: 100, nextDeliveryTurn: 9999
  }];
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const agreementReport = bilateral.getMarketReport('BGD', 'SAU').report;
  assert.equal(agreementReport.activeBilateralAgreementCount, 1,
    'market intelligence must account for active agreements with all partners');
  assert.equal(agreementReport.agreementsWithPlayerCount, 0);
  globalThis.Game.state.trade.SAU.bilateralContracts[0].nextDeliveryTurn = 9998;
  assert.equal(bilateral.getMarketReport('BGD', 'SAU').status, 'STALE',
    'changes to other bilateral partners must invalidate this target-country market report');
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);

  const feasible = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 100, durationMonths: 12, intervalDays: 30
  });
  assert.equal(feasible.status, 'FEASIBLE', JSON.stringify(feasible));
  assert.equal(feasible.canSend, true);
  assert.equal(feasible.durationTurns, 365, '12 months must use the game calendar, not wall-clock stepDurationMs');
  assert.equal(feasible.buyerAvailableForeignCurrency, 500000,
    'the player may see their own available foreign currency');
  assert.equal(feasible.exportableSupply, 28970);

  const structuralFeasible = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 200, baselineUnitPriceUsd: 100,
    priceModel: 'FIXED', contractPurpose: 'STRUCTURAL_RESOURCE_SUPPLY',
    pricingPolicy: 'FIXED_GLOBAL_BASELINE', durationMonths: 36, intervalDays: 30
  });
  assert.equal(structuralFeasible.status, 'FEASIBLE', JSON.stringify(structuralFeasible));
  assert.equal(structuralFeasible.unitPrice, 200,
    'the USD baseline must be converted into the supplier currency before settlement');
  assert.equal(structuralFeasible.baselineUnitPriceUsd, 100);
  const invalidStructuralPrice = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 100, baselineUnitPriceUsd: 100,
    priceModel: 'FIXED', contractPurpose: 'STRUCTURAL_RESOURCE_SUPPLY',
    pricingPolicy: 'FIXED_GLOBAL_BASELINE', durationMonths: 36, intervalDays: 30
  });
  assert.equal(invalidStructuralPrice.canSend, false);
  assert.equal(invalidStructuralPrice.reason, 'STRUCTURAL_SUPPLY_PRICE_MUST_MATCH_GLOBAL_BASELINE_IN_SELLER_CURRENCY');

  const buyerPriceReview = bilateral.evaluateProposal('SAU', {
    proposalId: 'BTP-BUYER-PRICE', requestorCountryId: 'BGD', targetCountryId: 'SAU',
    buyerCountryId: 'SAU', sellerCountryId: 'BGD', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 80, priceModel: 'FIXED',
    intervalDays: 30, intervalTurns: 30
  });
  assert.ok(!buyerPriceReview.terms || buyerPriceReview.terms.unitPrice <= 80,
    'the buyer AI must not counter a lower seller price upward');
  const privateSupplierEvidence = buyerPriceReview.decisionFactors.alternativeMarketEvidence;
  assert.deepEqual(privateSupplierEvidence.suppliers, [],
    'a seller must not receive the buyer country AI private competing supplier quotes');
  assert.equal(privateSupplierEvidence.bestAlternativePrice, null);
  assert.equal(privateSupplierEvidence.bestAlternativeBuyerCost, null);
  assert.equal(privateSupplierEvidence.competingSupplierQuoteDisclosure, 'PRIVATE');
  assert.equal(buyerPriceReview.decisionFactors.buyerDemandPerInterval, null);
  const sellerPriceReview = bilateral.evaluateProposal('BGD', {
    proposalId: 'BTP-SELLER-PRICE', requestorCountryId: 'SAU', targetCountryId: 'BGD',
    buyerCountryId: 'SAU', sellerCountryId: 'BGD', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 80, priceModel: 'FIXED',
    intervalDays: 30, intervalTurns: 30
  });
  assert.equal(sellerPriceReview.decision, 'COUNTER');
  assert.equal(sellerPriceReview.terms.unitPrice, 95,
    'the seller AI must counter a below-market offer upward to its market floor');

  const foreignBuyerFeasibility = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'EXPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 95, durationMonths: 12, intervalDays: 30
  });
  assert.equal(foreignBuyerFeasibility.status, 'FEASIBLE', JSON.stringify(foreignBuyerFeasibility));
  assert.equal(foreignBuyerFeasibility.buyerAvailableForeignCurrency, null,
    'the seller must not see another country exact treasury balance');
  assert.equal(foreignBuyerFeasibility.buyerGrossAvailableForeignCurrency, null);
  assert.equal(foreignBuyerFeasibility.buyerReservedForeignCurrency, null);
  assert.equal(foreignBuyerFeasibility.buyerCurrencyCommitments.status, 'PRIVATE');

  // Existing pending import orders consume foreign-currency capacity before a new treaty is offered.
  globalThis.Game.state.trade.BGD.importRequests.push({
    requestId: 'PENDING-FX-RESERVE', targetCountryId: 'IND', resourceId: 'crude_oil',
    quantity: 1000, unitPrice: 100, status: 'ACCEPTED'
  });
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const pendingFx = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 100, durationMonths: 12, intervalDays: 30
  });
  assert.equal(pendingFx.status, 'FEASIBLE', JSON.stringify(pendingFx));
  assert.equal(pendingFx.buyerReservedForeignCurrency, 100000);
  assert.equal(pendingFx.buyerAvailableForeignCurrency, 400000);
  globalThis.Game.state.trade.BGD.importRequests = globalThis.Game.state.trade.BGD.importRequests.filter(row => row.requestId !== 'PENDING-FX-RESERVE');
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);

  const noFundsBefore = globalThis.Game.state.finance.BGD.available;
  globalThis.Game.state.finance.BGD.available = 1;
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const unaffordable = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 100, unitPrice: 100, durationMonths: 12, intervalDays: 30
  });
  assert.equal(unaffordable.status, 'INFEASIBLE');
  assert.equal(unaffordable.canSend, false);
  globalThis.Game.state.finance.BGD.available = noFundsBefore;
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);

  const firstProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-SAU-ACCEPT', targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 100,
    durationMonths: 12, intervalDays: 30, quantityTolerancePct: 5, terminationPenaltyPct: 5,
    relationshipPenaltyPoints: 4
  });
  assert.equal(firstProposal.accepted, true, JSON.stringify(firstProposal));
  assert.equal(globalThis.Game.state.trade.BGD.bilateralProposalOutbox.length, 1);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralProposalInbox.length, 1);
  assert.equal(bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-SAU-ACCEPT', targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 100,
    durationMonths: 12, intervalDays: 30, quantityTolerancePct: 5, terminationPenaltyPct: 5,
    relationshipPenaltyPoints: 4
  }).accepted, true, 'an exact retry must be idempotent');

  const exportProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-SAU-EXPORT-PRIVACY', targetCountryId: 'SAU', direction: 'EXPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 70,
    durationMonths: 12, intervalDays: 30
  });
  assert.equal(exportProposal.accepted, true, JSON.stringify(exportProposal));
  assert.equal(exportProposal.feasibility.buyerAvailableForeignCurrency, null);
  assert.equal(exportProposal.proposal.feasibility.buyerCurrencyCommitments.status, 'PRIVATE');
  assert.equal(exportProposal.proposal.paymentSchedule, 'PER_DELIVERY_ON_SETTLEMENT');
  assert.equal(exportProposal.proposal.paymentCurrency, exportProposal.proposal.feasibility.buyerCurrency);
  assert.equal(exportProposal.proposal.invoiceCurrency, exportProposal.proposal.currency);

  globalThis.Game.state.simulation.turn = 1;
  const review = bilateral.processCountry('SAU');
  assert.equal(review.status, 'COMPLETED', JSON.stringify(review));
  assert.equal(review.proposals[0].status, 'ACTIVE', JSON.stringify(review));
  const exportOutbox = globalThis.Game.state.trade.BGD.bilateralProposalOutbox.find(row => row.proposalId === 'BTP-BGD-SAU-EXPORT-PRIVACY');
  assert.ok(exportOutbox && exportOutbox.decision);
  assert.equal(exportOutbox.decision.decisionFactors.buyerAvailableForeignCurrency, null,
    'the counterparty response must not disclose its exact Treasury balance');
  assert.equal(exportOutbox.decision.decisionFactors.buyerGrossAvailableForeignCurrency, null);
  assert.equal(exportOutbox.decision.privateEvidence.buyerTreasury, 'NOT_DISCLOSED_TO_COUNTERPARTY');
  const alternativeEvidence = exportOutbox.decision.decisionFactors.alternativeMarketEvidence;
  assert.deepEqual(alternativeEvidence.suppliers, [],
    'the target buyer must not disclose its competing supplier identities or private quotations to the seller');
  assert.equal(alternativeEvidence.bestAlternativePrice, null);
  assert.equal(alternativeEvidence.bestAlternativeBuyerCost, null);
  assert.equal(alternativeEvidence.competingSupplierQuoteDisclosure, 'PRIVATE');
  const agreementId = globalThis.Game.state.trade.BGD.bilateralContracts[0].agreementId;
  const buyerContract = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === agreementId);
  const sellerContract = globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === agreementId);
  assert.ok(buyerContract, 'buyer contract mirror must exist by agreement ID');
  assert.ok(sellerContract, 'seller contract mirror must exist by agreement ID');
  assert.equal(buyerContract.role, 'BUYER');
  assert.equal(sellerContract.role, 'SELLER');
  assert.equal(buyerContract.status, 'ACTIVE');
  assert.equal(globalThis.Game.state.foreign.BGD.treaties.SAU.status, 'ACTIVE');
  assert.equal(globalThis.Game.state.foreign.SAU.treaties.BGD.status, 'ACTIVE');
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const contractFx = bilateral.previewProposal('BGD', { targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 50, unitPrice: 100, durationMonths: 12, intervalDays: 30 });
  assert.equal(contractFx.buyerReservedForeignCurrency, 10000);
  assert.equal(contractFx.buyerAvailableForeignCurrency, 490000);

  // A transient failure on one side of treaty ratification must recover idempotently.
  globalThis.Game.state.simulation.turn = 2;
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const partialProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-PARTIAL-RATIFICATION', targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 75, unitPrice: 100, durationMonths: 12, intervalDays: 30
  });
  assert.equal(partialProposal.accepted, true, JSON.stringify(partialProposal));
  failNextSellerRatification = true;
  globalThis.Game.state.simulation.turn = 3;
  const partialAttempt = bilateral.processCountry('SAU');
  assert.equal(partialAttempt.proposals[0].status, 'RATIFICATION_PENDING');
  const pendingInbox = globalThis.Game.state.trade.SAU.bilateralProposalInbox.find(row => row.proposalId === 'BTP-PARTIAL-RATIFICATION');
  assert.equal(pendingInbox.inboxStatus, 'ACCEPT_PENDING_RATIFICATION');
  globalThis.Game.state.simulation.turn = 4;
  const recovered = bilateral.processCountry('SAU');
  assert.equal(recovered.proposals[0].status, 'ACTIVE', JSON.stringify(recovered));
  assert.equal(globalThis.Game.state.trade.SAU.bilateralProposalInbox.find(row => row.proposalId === 'BTP-PARTIAL-RATIFICATION').inboxStatus, 'ACTIVE');
  globalThis.Game.state.simulation.turn = 5;
  assert.equal(bilateral.processCountry('SAU').proposals.length, 0, 'successfully ratified proposals must not be re-evaluated every turn');
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts.filter(row => row.proposalId === 'BTP-PARTIAL-RATIFICATION').length, 1);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.filter(row => row.proposalId === 'BTP-PARTIAL-RATIFICATION').length, 1);

  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const duplicateProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-SAU-COLLISION', targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 101, unitPrice: 100,
    durationMonths: 12, intervalDays: 30
  });
  assert.equal(duplicateProposal.accepted, true);
  const outboxCollision = globalThis.Game.state.trade.BGD.bilateralProposalOutbox.find(row => row.proposalId === 'BTP-BGD-SAU-COLLISION');
  assert.ok(outboxCollision);

  globalThis.Game.state.foreign.SAU.relations.BGD.war_state = true;
  const warRejected = bilateral.evaluateProposal('SAU', {
    proposalId: 'BTP-WAR-TEST', requestorCountryId: 'BGD', buyerCountryId: 'BGD',
    sellerCountryId: 'SAU', resourceId: 'crude_oil', quantityPerDelivery: 10, unitPrice: 100
  });
  assert.equal(warRejected.decision, 'REJECT');
  assert.equal(warRejected.reason, 'WAR_STATE_PROHIBITED');
  globalThis.Game.state.foreign.SAU.relations.BGD.war_state = false;

  const competingOffer = bilateral.evaluateProposal('SAU', {
    proposalId: 'BTP-COMPETING-BUYER', requestorCountryId: 'BGD', buyerCountryId: 'BGD',
    sellerCountryId: 'SAU', resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 100,
    intervalDays: 30, intervalTurns: 30
  });
  assert.equal(competingOffer.decision, 'ACCEPT', JSON.stringify(competingOffer));
  assert.equal(competingOffer.decisionFactors.alternativeMarketEvidence.competingBuyerCount, 1);

  const reportChangeStock = globalThis.Game.state.resource.SAU.inventory.crude_oil;
  globalThis.Game.state.resource.SAU.inventory.crude_oil = reportChangeStock - 1;
  assert.equal(bilateral.getMarketReport('BGD', 'SAU').status, 'STALE');
  globalThis.Game.state.resource.SAU.inventory.crude_oil = reportChangeStock;
  const priorCompetitorDemand = globalThis.Game.state.resource.IND.demandRuntime.byResource.crude_oil.unmetDemand;
  globalThis.Game.state.resource.IND.demandRuntime.byResource.crude_oil.unmetDemand = priorCompetitorDemand + 1;
  const staleCompetition = bilateral.previewProposal('BGD', { targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 100, durationMonths: 12, intervalDays: 30 });
  assert.equal(staleCompetition.status, 'STALE');
  assert.equal(staleCompetition.reason, 'ALTERNATIVE_MARKET_DATA_CHANGED');
  globalThis.Game.state.resource.IND.demandRuntime.byResource.crude_oil.unmetDemand = priorCompetitorDemand;
  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);

  globalThis.Game.state.simulation.turn = buyerContract.nextDeliveryTurn;
  const due = bilateral.processCountry('BGD');
  assert.equal(due.status, 'COMPLETED');
  assert.equal(due.contracts[0].status, 'DELIVERY_REQUESTED', JSON.stringify(due));
  const buyerRequest = globalThis.Game.state.trade.BGD.importRequests.find(row => row.governmentContractId === agreementId);
  assert.ok(buyerRequest, 'agreement delivery must use the existing Global Trade request path');
  assert.equal(buyerRequest.quantity, 100);
  assert.equal(buyerRequest.governmentContractId, agreementId);
  const reservedBuyerMirror = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === agreementId);
  const reservedSellerMirror = globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === agreementId);
  assert.equal(reservedBuyerMirror.currentRequestUnitPrice, buyerRequest.unitPrice);
  assert.equal(reservedSellerMirror.currentRequestUnitPrice, buyerRequest.unitPrice,
    'the same exact price snapshot must be reserved on both country contract mirrors before Global Trade review');

  buyerRequest.quantity = 97;
  buyerRequest.status = 'SETTLED';
  buyerRequest.settlementId = 'SETTLEMENT-' + agreementId + '-0001';
  buyerRequest.settledTurn = globalThis.Game.state.simulation.turn + 1;
  const settlement = {
    settlementId: buyerRequest.settlementId, requestId: buyerRequest.requestId, status: 'SETTLED',
    buyerCountryId: 'BGD', sellerCountryId: 'SAU', resourceId: 'crude_oil',
    quantity: 97, buyerValue: 9700, sellerValue: 9700, buyerCurrency: 'USD', sellerCurrency: 'USD',
    turn: globalThis.Game.state.simulation.turn + 1
  };
  globalThis.Game.state.trade.BGD.globalTradeLedger.settlements.push(structuredClone(settlement));
  globalThis.Game.state.trade.SAU.globalTradeLedger.settlements.push({ ...structuredClone(settlement), ledgerType: 'SELLER_SETTLEMENT' });
  globalThis.Game.state.simulation.turn += 1;
  const deliveryClosed = bilateral.processCountry('BGD');
  assert.equal(deliveryClosed.contracts[0].status, 'DELIVERY_SETTLED', JSON.stringify(deliveryClosed));
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts[0].completedDeliveries, 1);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === agreementId).deliveredQuantity, 97);
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts[0].deliveries[0].withinTolerance, true);
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === agreementId).currentRequestUnitPrice, null);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === agreementId).currentRequestUnitPrice, null,
    'the reserved price snapshot must be cleared from both mirrors after settlement');

  const balance = bilateral.getBilateralTradeBalance('BGD', 'SAU');
  assert.equal(balance.status, 'OBSERVED_SETTLEMENTS_ONLY');
  assert.equal(balance.totalImportValue, 9700);
  assert.equal(balance.totalExportValue, 0);
  assert.equal(balance.tradeBalance, -9700);
  assert.equal(balance.settledTransactionCount, 1);
  // Includes the original agreement plus the newly ratified 75-unit contract's remaining deliveries.
  assert.equal(balance.outstandingContractQuantity, 3200);
  assert.equal(balance.inTransitStatus, 'NOT_INFERRED_FROM_SETTLEMENT_LEDGER');
  const globalBalance = bilateral.getGlobalTradeBalance('SAU');
  assert.equal(globalBalance.totalExportValue, 9700);
  assert.equal(globalBalance.totalImportValue, 0);

  const beforePenalty = globalThis.Game.state.finance.BGD.available;
  const terminated = bilateral.terminateContract('BGD', agreementId, 'PLAYER_REQUESTED_TERMINATION');
  assert.equal(terminated.accepted, true, JSON.stringify(terminated));
  assert.equal(terminated.status, 'TERMINATED');
  assert.equal(terminated.penalty.status, 'PAID');
  assert.ok(globalThis.Game.state.finance.BGD.available < beforePenalty);
  assert.ok(globalThis.Game.state.trade.SAU.bilateralPenaltyClaims.length > 0);
  assert.ok(globalThis.Game.state.foreign.BGD.relationAdjustments.SAU.length > 0);
  assert.ok(globalThis.Game.state.foreign.SAU.relationAdjustments.BGD.length > 0);
  const adjustedRelationship = bilateral.evaluateProposal('SAU', {
    proposalId: 'BTP-RELATION-PENALTY', requestorCountryId: 'BGD', buyerCountryId: 'BGD',
    sellerCountryId: 'SAU', resourceId: 'crude_oil', quantityPerDelivery: 100, unitPrice: 100, intervalDays: 30, intervalTurns: 30
  }).decisionFactors.relationshipScore;
  assert.equal(adjustedRelationship, 0.81, 'mutual contract breach penalties must affect subsequent AI relationship analysis');

  assert.equal(bilateral.syncMarket('BGD', 'SAU').accepted, true);
  const forceMajeureProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-FORCE-MAJEURE', targetCountryId: 'SAU', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 50, unitPrice: 100, priceModel: 'MARKET_LINKED',
    marketAdjustmentPct: 10, quantityTolerancePct: 5,
    durationMonths: 24, intervalDays: 30
  });
  assert.equal(forceMajeureProposal.accepted, true, JSON.stringify(forceMajeureProposal));
  globalThis.Game.state.simulation.turn += 1;
  const forceReview = bilateral.processCountry('SAU');
  assert.equal(forceReview.proposals[0].status, 'ACTIVE');
  const forceAgreement = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.proposalId === 'BTP-FORCE-MAJEURE');
  assert.equal(forceAgreement.priceModel, 'MARKET_LINKED');
  assert.equal(forceAgreement.unitPrice, 110);
  assert.equal(forceAgreement.paymentSchedule, 'PER_DELIVERY_ON_SETTLEMENT');
  assert.equal(forceAgreement.paymentCurrency, forceMajeureProposal.proposal.paymentCurrency,
    'contract payment currency must retain the mutually accepted buyer settlement currency');
  assert.equal(forceAgreement.invoiceCurrency, forceAgreement.currency);
  assert.equal(forceAgreement.paymentTiming, 'AT_EACH_DELIVERY_SETTLEMENT');

  const unsupportedPaymentSchedule = bilateral.previewProposal('BGD', {
    targetCountryId: 'SAU', direction: 'IMPORT', resourceId: 'crude_oil',
    quantityPerDelivery: 50, unitPrice: 100, durationMonths: 12, intervalDays: 30,
    paymentSchedule: 'NET_30'
  });
  assert.equal(unsupportedPaymentSchedule.status, 'INVALID');
  assert.equal(unsupportedPaymentSchedule.reason, 'UNSUPPORTED_PAYMENT_SCHEDULE');
  globalThis.Game.state.simulation.turn = forceAgreement.nextDeliveryTurn;
  const linkedDelivery = bilateral.processCountry('BGD');
  assert.equal(linkedDelivery.contracts.find(row => row.agreementId === forceAgreement.agreementId).status, 'DELIVERY_REQUESTED');
  const forceRequest = globalThis.Game.state.trade.BGD.importRequests.find(row => row.governmentContractId === forceAgreement.agreementId);
  assert.equal(forceRequest.unitPrice, 110);
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === forceAgreement.agreementId).currentRequestUnitPrice, 110);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === forceAgreement.agreementId).currentRequestUnitPrice, 110,
    'market-linked price snapshot must be identical on buyer and seller mirrors');
  const blockedTermination = bilateral.terminateContract('BGD', forceAgreement.agreementId, 'PLAYER_REQUESTED_TERMINATION');
  assert.equal(blockedTermination.accepted, false);
  assert.equal(blockedTermination.reason, 'TERMINATION_BLOCKED_BY_PENDING_DELIVERY',
    'a pending shipment must be settled or explicitly cancelled before a treaty can terminate');
  forceRequest.quantity = 45;
  forceRequest.status = 'SETTLED';
  forceRequest.settlementId = 'SETTLEMENT-' + forceAgreement.agreementId + '-0001';
  forceRequest.settledTurn = globalThis.Game.state.simulation.turn + 1;
  const forceSettlement = { settlementId: forceRequest.settlementId, requestId: forceRequest.requestId, status: 'SETTLED',
    buyerCountryId: 'BGD', sellerCountryId: 'SAU', resourceId: 'crude_oil', quantity: 45,
    buyerValue: 4950, sellerValue: 4950, buyerCurrency: 'USD', sellerCurrency: 'USD', turn: forceRequest.settledTurn };
  globalThis.Game.state.trade.BGD.globalTradeLedger.settlements.push(structuredClone(forceSettlement));
  globalThis.Game.state.trade.SAU.globalTradeLedger.settlements.push({ ...structuredClone(forceSettlement), ledgerType: 'SELLER_SETTLEMENT' });
  globalThis.Game.state.simulation.turn += 1;
  const outOfTolerance = bilateral.processCountry('BGD');
  assert.equal(outOfTolerance.contracts.find(row => row.agreementId === forceAgreement.agreementId).status, 'DELIVERY_SETTLED');
  const forceContractAfterSettlement = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === forceAgreement.agreementId);
  assert.equal(forceContractAfterSettlement.status, 'AT_RISK');
  assert.equal(forceContractAfterSettlement.deliveries[0].withinTolerance, false);
  assert.equal(forceContractAfterSettlement.lastDeliveryStatus, 'SETTLED_OUTSIDE_TOLERANCE');
  assert.equal(forceContractAfterSettlement.currentRequestUnitPrice, null);
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === forceAgreement.agreementId).currentRequestUnitPrice, null);
  const beforeForcePenalty = globalThis.Game.state.finance.BGD.available;
  const forceWithoutEvidence = bilateral.terminateContract('BGD', forceAgreement.agreementId,
    'FORCE_MAJEURE', { forceMajeure: true });
  assert.equal(forceWithoutEvidence.accepted, false);
  assert.equal(forceWithoutEvidence.reason, 'FORCE_MAJEURE_EVIDENCE_NOT_VERIFIED');
  globalThis.Game.state.foreign.BGD.relations.SAU.war_state = true;
  globalThis.Game.state.foreign.SAU.relations.BGD.war_state = true;
  const forceEnded = bilateral.terminateContract('BGD', forceAgreement.agreementId,
    'FORCE_MAJEURE', { forceMajeure: true });
  assert.equal(forceEnded.accepted, true);
  assert.equal(forceEnded.penalty.status, 'WAIVED');
  assert.equal(forceEnded.penalty.reason, 'VERIFIED_FORCE_MAJEURE');
  assert.equal(globalThis.Game.state.finance.BGD.available, beforeForcePenalty);
  globalThis.Game.state.foreign.BGD.relations.SAU.war_state = false;
  globalThis.Game.state.foreign.SAU.relations.BGD.war_state = false;

  const pendingRenewal = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.proposalId === 'BTP-PARTIAL-RATIFICATION');
  assert.equal(bilateral.renewContract('BGD', pendingRenewal.agreementId, 24).reason, 'RENEWAL_BLOCKED_BY_PENDING_DELIVERY');

  // A clean mutual renewal supersedes the previous agreement on both country ledgers.
  const priorAgreementId = 'BTA-RENEWAL-REGRESSION';
  const previousContract = {
    agreementId: priorAgreementId, proposalId: 'BTP-RENEWAL-REGRESSION', buyerCountryId: 'BGD', sellerCountryId: 'SAU',
    partnerCountryId: 'SAU', role: 'BUYER', resourceId: 'crude_oil', quantityPerDelivery: 100,
    unitPrice: 110, priceModel: 'MARKET_LINKED', marketAdjustmentPct: 10, quantityTolerancePct: 7,
    currency: 'USD', durationMonths: 12, durationTurns: 365, intervalDays: 30, intervalTurns: 30,
    terminationPenaltyPct: 4, relationshipPenaltyPoints: 3, startTurn: globalThis.Game.state.simulation.turn - 100,
    endTurn: globalThis.Game.state.simulation.turn + 265, nextDeliveryTurn: globalThis.Game.state.simulation.turn + 100,
    plannedDeliveryCount: 12, deliveredQuantity: 100, completedDeliveries: 1, currentRequestId: null,
    failedDeliveries: 0, deliveries: [], status: 'ACTIVE', renewalStatus: 'DUE'
  };
  globalThis.Game.state.trade.BGD.bilateralContracts.push(structuredClone(previousContract));
  globalThis.Game.state.trade.SAU.bilateralContracts.push({ ...structuredClone(previousContract), partnerCountryId: 'BGD', role: 'SELLER' });
  const renewalProposal = bilateral.renewContract('BGD', priorAgreementId, 24);
  assert.equal(renewalProposal.accepted, true, JSON.stringify(renewalProposal));
  assert.equal(renewalProposal.proposal.previousAgreementId, priorAgreementId);
  assert.equal(renewalProposal.proposal.priceModel, 'MARKET_LINKED');
  globalThis.Game.state.simulation.turn += 1;
  const renewalReview = bilateral.processCountry('SAU');
  const newRenewedContract = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.proposalId === renewalProposal.proposal.proposalId);
  assert.ok(newRenewedContract, JSON.stringify(renewalReview));
  assert.equal(newRenewedContract.durationMonths, 24);
  assert.equal(newRenewedContract.priceModel, 'MARKET_LINKED');
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === priorAgreementId).status, 'RENEWED');
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === priorAgreementId).status, 'RENEWED');
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === newRenewedContract.agreementId).role, 'SELLER');

  // One country's consent is not enough to cancel the other party's penalty.
  const oneSidedConsent = bilateral.recordTerminationConsent('BGD', newRenewedContract.agreementId, true);
  assert.equal(oneSidedConsent.accepted, true);
  assert.equal(oneSidedConsent.status, 'WAITING_FOR_PARTNER_CONSENT');
  assert.deepEqual(globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === newRenewedContract.agreementId).terminationConsents, ['BGD']);
  assert.deepEqual(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === newRenewedContract.agreementId).terminationConsents, ['BGD'],
    'both country-owned contract mirrors must persist the first party approval');
  const unilateralMutual = bilateral.terminateContract('BGD', newRenewedContract.agreementId,
    'MUTUAL_AGREEMENT', { mutualAgreement: true });
  assert.equal(unilateralMutual.accepted, false);
  assert.equal(unilateralMutual.reason, 'MUTUAL_TERMINATION_REQUIRES_BOTH_PARTY_APPROVALS');
  const partnerConsent = bilateral.recordTerminationConsent('SAU', newRenewedContract.agreementId, true);
  assert.equal(partnerConsent.accepted, true);
  assert.equal(partnerConsent.status, 'MUTUALLY_APPROVED');
  assert.deepEqual(globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.agreementId === newRenewedContract.agreementId).terminationConsents, ['BGD', 'SAU']);
  assert.deepEqual(globalThis.Game.state.trade.SAU.bilateralContracts.find(row => row.agreementId === newRenewedContract.agreementId).terminationConsents, ['BGD', 'SAU']);
  const mutualEnd = bilateral.terminateContract('BGD', newRenewedContract.agreementId,
    'MUTUAL_AGREEMENT', { mutualAgreement: true });
  assert.equal(mutualEnd.accepted, true, JSON.stringify(mutualEnd));
  assert.equal(mutualEnd.penalty.status, 'WAIVED');
  assert.equal(mutualEnd.penalty.reason, 'MUTUAL_TERMINATION');
  // Player-country trade requests receive the first bounded review slot, while
  // the same commercial feasibility and deterministic decision rules still apply.
  globalThis.Game.state.simulation.session = { playerCountryCode: 'BGD' };
  globalThis.Game.state.simulation.turn += 1;
  const priorityTurn = globalThis.Game.state.simulation.turn;
  const makePriorityProposal = (proposalId, requestorCountryId) => ({
    proposalId, schemaVersion: '1.0.0', requestorCountryId, targetCountryId: 'SAU',
    buyerCountryId: 'SAU', sellerCountryId: 'BGD', direction: 'EXPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 0, unitPrice: 100,
    durationMonths: 12, intervalDays: 30, intervalTurns: 30, priceModel: 'FIXED',
    status: 'SENT', inboxStatus: 'PENDING', createdTurn: priorityTurn - 1
  });
  const npcFirst = makePriorityProposal('BTP-PRIORITY-NPC-FIRST', 'IND');
  const playerLast = makePriorityProposal('BTP-PRIORITY-PLAYER-LAST', 'BGD');
  const playerSecond = makePriorityProposal('BTP-PRIORITY-PLAYER-SECOND', 'BGD');
  const npcSecond = makePriorityProposal('BTP-PRIORITY-NPC-SECOND', 'IND');
  globalThis.Game.state.trade.SAU.bilateralProposalInbox = [npcFirst, playerLast, npcSecond, playerSecond];
  globalThis.Game.state.trade.IND.bilateralProposalOutbox = [structuredClone(npcFirst), structuredClone(npcSecond)];
  globalThis.Game.state.trade.BGD.bilateralProposalOutbox = [structuredClone(playerLast), structuredClone(playerSecond)];
  const priorityReview = bilateral.processCountry('SAU');
  assert.equal(priorityReview.proposals.length, 2);
  assert.equal(priorityReview.proposals[0].proposalId, 'BTP-PRIORITY-PLAYER-LAST',
    'the active player-country request must be reviewed before earlier NPC requests');
  assert.equal(priorityReview.proposals[0].status, 'REJECT',
    'priority grants the first review slot, not automatic commercial acceptance');
  assert.equal(priorityReview.proposals[1].proposalId, 'BTP-PRIORITY-NPC-FIRST',
    'NPC requests retain FIFO order within the same priority tier');
  const priorityInbox = globalThis.Game.state.trade.SAU.bilateralProposalInbox;
  const playerPriorityRecord = priorityInbox.find(row => row.proposalId === 'BTP-PRIORITY-PLAYER-LAST');
  const npcPriorityRecord = priorityInbox.find(row => row.proposalId === 'BTP-PRIORITY-NPC-FIRST');
  assert.equal(playerPriorityRecord.review.reviewPriority, 'PLAYER_COUNTRY_FIRST');
  assert.equal(playerPriorityRecord.review.playerCountryPriorityApplied, true);
  assert.equal(playerPriorityRecord.review.decision, 'REJECT');
  assert.equal(playerPriorityRecord.review.reason, 'NON_POSITIVE_TRADE_TERMS');
  assert.equal(npcPriorityRecord.review.reviewPriority, 'STANDARD');
  assert.equal(playerPriorityRecord.review.outcome,'REJECT');
  assert.equal(playerPriorityRecord.review.reasonCode,'NON_POSITIVE_TRADE_TERMS');
  assert.ok(playerPriorityRecord.review.explanation);
  assert.ok(playerPriorityRecord.review.evidenceSnapshot.decisionFactors);
  assert.ok(playerPriorityRecord.review.evidenceProvenance);
  assert.ok(playerPriorityRecord.review.reviewWaitTurns>=1);
  const persistedReview=JSON.parse(JSON.stringify(playerPriorityRecord.review));
  assert.equal(persistedReview.evidenceSnapshot.outcome,'REJECT',
    'the normalized decision and evidence snapshot must survive JSON save/load serialization');
  const deferredNpcProposal = priorityInbox.find(row => row.proposalId === 'BTP-PRIORITY-NPC-SECOND');
  assert.equal(deferredNpcProposal.inboxStatus, 'PENDING',
    'the existing two-review-per-country-turn bound must remain intact');
  assert.equal(priorityInbox.find(row => row.proposalId === 'BTP-PRIORITY-PLAYER-SECOND').inboxStatus,'PENDING');

  globalThis.Game.state.simulation.turn += 1;
  const fairnessNextTurn=bilateral.processCountry('SAU');
  assert.equal(fairnessNextTurn.proposals.length,2);
  assert.equal(fairnessNextTurn.proposals[0].proposalId,'BTP-PRIORITY-PLAYER-SECOND');
  assert.equal(fairnessNextTurn.proposals[1].proposalId,'BTP-PRIORITY-NPC-SECOND',
    'an NPC request is still reviewed while another player request is waiting');
  const npcSecondRecord=globalThis.Game.state.trade.SAU.bilateralProposalInbox.find(row=>row.proposalId==='BTP-PRIORITY-NPC-SECOND');
  assert.equal(npcSecondRecord.review.reviewPriority,'STANDARD');

  const incompleteReview=bilateral.evaluateProposal('SAU',{
    proposalId:'BTP-INCOMPLETE-EVIDENCE',requestorCountryId:'BGD',targetCountryId:'SAU',
    buyerCountryId:'SAU',sellerCountryId:'BGD'
  });
  assert.equal(incompleteReview.decision,'WAITING_DATA');
  assert.equal(incompleteReview.outcome,'MORE_INFORMATION');
  assert.equal(incompleteReview.reasonCode,'PROPOSAL_TERMS_INCOMPLETE');
  assert.ok(incompleteReview.missingData.includes('exportCapacity'));
  assert.notEqual(incompleteReview.reasoningFactors.lendingInvestmentMegaprojectCommitments.status,'KNOWN',
    'incomplete Finance investment ledgers must remain explicitly UNKNOWN/PARTIAL rather than being treated as complete');
  assert.ok(incompleteReview.missingData.includes('lendingInvestmentMegaprojectCommitments'));

  // NPC national Treasury reserve is excluded from internal spendable cash,
  // while sovereign project, debt and counterparty evidence remains sourced from
  // the existing Finance-owned ledgers and is redacted from the other country.
  globalThis.Game.state.finance.SAU.available = 350000;
  globalThis.Game.state.finance.SAU.omegaFinance = {
    nationalReserve: { balanceUsd: 349999, coverageDays: 45, targetCoverageDays: 90,
      reserveGapUsd: 45000, currentPeriodContributionUsd: 12000, lastContributionUsd: 12000,
      selectedTier: 'DAYS_30_TO_59', status: 'FUNDED' },
    governmentInvestmentV1: {
      proposals: [{ proposalId: 'INV-SAU-OPEN', status: 'PENDING_HOST_REVIEW', amountUsd: 100000 }],
      fundingRequests: [{ fundingRequestId: 'FUND-SAU-OPEN', status: 'OFFER_ISSUED', amountUsd: 50000 }],
      investments: [{ projectId: 'PROJECT-SAU-OPEN', investedCapitalUsd: 75000 }],
      loans: [{ loanId: 'LOAN-SAU-ACTIVE', status: 'ACTIVE', principalOutstandingUsd: 40000 }]
    }
  };
  globalThis.Game.state.finance.BGD.omegaFinance = {
    governmentInvestmentV1: { proposals: [], fundingRequests: [], investments: [], loans: [] }
  };
  globalThis.Game.state.resource.SAU.industrialNetwork = {
    projects: [{ projectId: 'PROJECT-SAU-OPEN', status: 'UNDER_CONSTRUCTION' }]
  };
  globalThis.Game.state.governmentBanking = {
    worldBankLending: {
      loansByCountry: { SAU: [{ contractId: 'WB-SAU-OPEN', status: 'ACTIVE',
        outstandingPrincipalUsd: 25000, accruedInterestUsd: 500, arrearsUsd: 100 }] },
      insolvencyByCountry: { SAU: { status: 'RESTRUCTURED', loanId: 'WB-SAU-OPEN' } },
      restructuringProposals: [{ proposalId: 'WBR-SAU-OPEN', countryCode: 'SAU',
        loanId: 'WB-SAU-OPEN', status: 'APPROVED_SIMULATED_WORKOUT' }]
    }
  };
  const reserveAwareProposal = {
    proposalId: 'BTP-NPC-RESERVE-AFFORDABILITY', requestorCountryId: 'BGD',
    targetCountryId: 'SAU', buyerCountryId: 'SAU', sellerCountryId: 'BGD',
    resourceId: 'crude_oil', quantityPerDelivery: 1, unitPrice: 1,
    intervalDays: 30, intervalTurns: 30, priceModel: 'FIXED',
    status: 'SENT', inboxStatus: 'PENDING', createdTurn: priorityTurn
  };
  globalThis.Game.state.trade.SAU.bilateralProposalInbox.push(reserveAwareProposal);
  globalThis.Game.state.trade.BGD.bilateralProposalOutbox.push(structuredClone(reserveAwareProposal));
  globalThis.Game.state.simulation.turn += 1;
  const reserveTurn = bilateral.processCountry('SAU');
  assert.equal(reserveTurn.proposals.length, 1);
  const internalReserveReview = globalThis.Game.state.trade.SAU.bilateralProposalInbox
    .find(row => row.proposalId === 'BTP-NPC-RESERVE-AFFORDABILITY').review;
  assert.notEqual(internalReserveReview.decision, 'WAITING_DATA');
  assert.equal(internalReserveReview.decisionFactors.buyerGrossAvailableForeignCurrency, 350000);
  assert.equal(internalReserveReview.decisionFactors.buyerAvailableForeignCurrency, 0,
    'the protected national Treasury reserve and due bilateral buyer commitment consume the remaining spendable balance');
  assert.equal(internalReserveReview.decisionFactors.buyerNationalReserveUsd, 349999);
  assert.equal(internalReserveReview.reasoningFactors.reserveRebuilding.status,'KNOWN');
  assert.equal(internalReserveReview.reasoningFactors.reserveRebuilding.value.coverageDays,45);
  assert.equal(internalReserveReview.reasoningFactors.lendingInvestmentMegaprojectCommitments.status,'KNOWN');
  assert.equal(internalReserveReview.reasoningFactors.lendingInvestmentMegaprojectCommitments.value[0].evidence.value.openProposalCount,1);
  assert.equal(internalReserveReview.reasoningFactors.lendingInvestmentMegaprojectCommitments.value[0].evidence.value.activeProjectCount,1);
  assert.equal(internalReserveReview.reasoningFactors.debtRestructuring.status,'KNOWN');
  assert.equal(internalReserveReview.reasoningFactors.debtRestructuring.value[0].evidence.value.activeLoanCount,1);
  assert.equal(internalReserveReview.reasoningFactors.debtRestructuring.value[0].evidence.value.latestRestructuringStatus,'APPROVED_SIMULATED_WORKOUT');
  assert.equal(internalReserveReview.reasoningFactors.diversification.status,'UNKNOWN',
    'market alternatives are not queried after the buyer has zero spendable currency and the review exits on affordability');
  assert.ok(internalReserveReview.missingData.includes('diversification'),
    'uncollected alternatives must remain explicitly unknown rather than being inferred');
  assert.ok(internalReserveReview.missingData.includes('criticalImports'),
    'critical import status remains explicitly missing when the resource authority does not provide it');
  const publicReserveReview = globalThis.Game.state.trade.BGD.bilateralProposalOutbox
    .find(row => row.proposalId === 'BTP-NPC-RESERVE-AFFORDABILITY').decision;
  assert.equal(publicReserveReview.decisionFactors.buyerGrossAvailableForeignCurrency, null,
    'private NPC treasury liquidity must not be disclosed to a requesting counterparty');
  assert.equal(publicReserveReview.decisionFactors.buyerNationalReserveUsd, null);
  assert.equal(publicReserveReview.reasoningFactors.reserveRebuilding.status,'PRIVATE');
  assert.equal(publicReserveReview.reasoningFactors.lendingInvestmentMegaprojectCommitments.status,'PRIVATE');
  assert.equal(publicReserveReview.reasoningFactors.debtRestructuring.status,'PRIVATE');
  assert.equal(publicReserveReview.reasoningFactors.diversification.status,'PRIVATE');

  // A non-USD settlement is usable only after both counterparties accept
  // the same currency, rate, expiry and payment terms.
  const effectiveTurn = globalThis.Game.state.simulation.turn;
  const currencyProposal = bilateral.proposeCurrencyAgreement('BGD', {
    buyerCountryId: 'BGD', sellerCountryId: 'IND',
    buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'INR',
    buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 83,
    effectiveTurn, expiresTurn: effectiveTurn + 10,
    rateReference: 'TEST_MUTUALLY_ACCEPTED_FX',
    paymentTerms: { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: 2 }
  });
  assert.equal(currencyProposal.accepted, true, JSON.stringify(currencyProposal));
  assert.equal(bilateral.resolveCurrencyAgreement('BGD', 'IND', currencyProposal.proposal.agreementId), null,
    'a proposal must not activate one-sided settlement');
  const currencyAcceptance = bilateral.acceptCurrencyAgreement('IND', currencyProposal.proposal.proposalId);
  assert.equal(currencyAcceptance.accepted, true, JSON.stringify(currencyAcceptance));
  assert.equal(currencyAcceptance.status, 'ACTIVE');
  const activeCurrencyAgreement = bilateral.resolveCurrencyAgreement('BGD', 'IND', currencyProposal.proposal.agreementId);
  assert.equal(activeCurrencyAgreement.buyerCurrencyCode, 'BDT');
  assert.equal(activeCurrencyAgreement.sellerCurrencyCode, 'INR');
  assert.equal(activeCurrencyAgreement.acceptedBy.includes('BGD'), true);
  assert.equal(activeCurrencyAgreement.acceptedBy.includes('IND'), true);
  assert.equal(activeCurrencyAgreement.paymentTerms.method, 'BANK_TRANSFER');
  assert.equal(activeCurrencyAgreement.paymentTerms.timing, 'PER_TRANSACTION');
  assert.equal(activeCurrencyAgreement.paymentTerms.paymentDelayTurns, 2);
  const unsupportedPaymentTerms = bilateral.proposeCurrencyAgreement('BGD', {
    buyerCountryId: 'BGD', sellerCountryId: 'IND',
    buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'INR',
    buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 83,
    effectiveTurn, expiresTurn: effectiveTurn + 10,
    paymentTerms: { method: 'NETTING', timing: 'MONTH_END', paymentDelayTurns: 30 }
  });
  assert.equal(unsupportedPaymentTerms.accepted, false);
  assert.equal(unsupportedPaymentTerms.reason, 'BILATERAL_CURRENCY_PAYMENT_TERMS_UNSUPPORTED');
  const usdDefaultQuote = globalThis.OmegaGlobalTrade.settlementValues('BGD', 'IND', 10, 2);
  assert.equal(usdDefaultQuote.buyerCurrency, 'USD');
  assert.equal(usdDefaultQuote.sellerCurrency, 'USD');
  assert.equal(usdDefaultQuote.buyerValue, 20);
  const bilateralQuote = globalThis.OmegaGlobalTrade.settlementValues('BGD', 'IND', 10, 2,
    { currencyAgreementId: activeCurrencyAgreement.agreementId });
  assert.equal(bilateralQuote.buyerCurrency, 'BDT');
  assert.equal(bilateralQuote.sellerCurrency, 'INR');
  assert.equal(bilateralQuote.buyerValue, 2400);
  assert.equal(bilateralQuote.sellerValue, 1660);
  assert.equal(bilateralQuote.currencyAgreementId, activeCurrencyAgreement.agreementId);
  assert.equal(bilateralQuote.settlementMode, 'RECIPROCAL_LOCAL_CURRENCIES');

  // A player-originated proposal is evaluated by the NPC counterpart on its
  // next country turn using the observed Forex quote and bilateral relations.
  globalThis.Game.state.simulation.playerCountryId = 'BGD';
  globalThis.Game.state.simulation.turn = 100;
  const npcAcceptedProposal = bilateral.proposeCurrencyAgreement('BGD', {
    buyerCountryId: 'BGD', sellerCountryId: 'IND',
    buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'INR',
    buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 83,
    effectiveTurn: 100, expiresTurn: 150,
    paymentTerms: { method: 'BANK_TRANSFER', timing: 'PER_TRANSACTION', paymentDelayTurns: 1 }
  });
  assert.equal(npcAcceptedProposal.accepted, true, JSON.stringify(npcAcceptedProposal));
  globalThis.Game.state.simulation.turn = 101;
  const npcAcceptedReview = bilateral.processCountry('IND');
  assert.equal(npcAcceptedReview.currencyAgreements[0].status, 'ACTIVE');
  const npcAcceptedAgreement = bilateral.resolveCurrencyAgreement('BGD', 'IND', npcAcceptedProposal.proposal.agreementId);
  assert.equal(npcAcceptedAgreement.status, 'ACTIVE');
  assert.deepEqual(npcAcceptedAgreement.acceptedBy.slice().sort(), ['BGD', 'IND']);
  assert.equal(bilateral.syncMarket('BGD', 'IND').accepted, true);
  const agreedFxTradeProposal = bilateral.createProposal('BGD', {
    proposalId: 'BTP-BGD-IND-AGREED-FX', targetCountryId: 'IND', direction: 'IMPORT',
    resourceId: 'crude_oil', quantityPerDelivery: 1, unitPrice: 75,
    durationMonths: 12, intervalDays: 30, currencyAgreementId: npcAcceptedAgreement.agreementId
  });
  assert.equal(agreedFxTradeProposal.accepted, true, JSON.stringify(agreedFxTradeProposal));
  globalThis.Game.state.simulation.turn = 102;
  const agreedFxContractReview = bilateral.processCountry('IND');
  assert.equal(agreedFxContractReview.proposals.find(row => row.proposalId === agreedFxTradeProposal.proposal.proposalId)?.status, 'ACTIVE');
  const agreedFxContract = globalThis.Game.state.trade.BGD.bilateralContracts.find(row => row.proposalId === agreedFxTradeProposal.proposal.proposalId);
  assert.ok(agreedFxContract);
  assert.equal(agreedFxContract.currencyAgreementId, npcAcceptedAgreement.agreementId);
  assert.equal(agreedFxContract.buyerCurrencyCode, 'BDT');
  assert.equal(agreedFxContract.sellerCurrencyCode, 'INR');
  assert.equal(agreedFxContract.paymentDelayTurns, 1);
  globalThis.Game.state.simulation.turn = agreedFxContract.nextDeliveryTurn;
  bilateral.processCountry('BGD');
  const actualDeliveryRequest = globalThis.Game.state.trade.BGD.importRequests.find(row => row.governmentContractId === agreedFxContract.agreementId);
  assert.ok(actualDeliveryRequest, 'bilateral contract must create the real Global Trade request');
  assert.equal(actualDeliveryRequest.currencyAgreementId, npcAcceptedAgreement.agreementId);
  assert.equal(actualDeliveryRequest.paymentDelayTurns, 1);

  // A materially stale FX quote is rejected and mirrored back to the proposer.
  globalThis.Game.state.simulation.turn = 102;
  const npcRejectedProposal = bilateral.proposeCurrencyAgreement('BGD', {
    buyerCountryId: 'BGD', sellerCountryId: 'SAU',
    buyerCurrencyCode: 'BDT', sellerCurrencyCode: 'INR',
    buyerRateLocalPerUsd: 120, sellerRateLocalPerUsd: 300,
    effectiveTurn: 102, expiresTurn: 150
  });
  assert.equal(npcRejectedProposal.accepted, true);
  globalThis.Game.state.simulation.turn = 103;
  const npcRejectedReview = bilateral.processCountry('SAU');
  assert.equal(npcRejectedReview.currencyAgreements[0].status, 'REJECTED');
  const rejectedOutbox = bilateral.getCurrencyAgreementProposals('BGD').outbox
    .find(row => row.proposalId === npcRejectedProposal.proposal.proposalId);
  assert.equal(rejectedOutbox.status, 'REJECTED');
  assert.match(rejectedOutbox.rejectionReason, /FX_QUOTE_OUTSIDE/);

  // NPC proposals to the player stay pending until the player explicitly decides.
  globalThis.Game.state.simulation.turn = 104;
  const playerIncoming = bilateral.proposeCurrencyAgreement('SAU', {
    buyerCountryId: 'SAU', sellerCountryId: 'BGD',
    buyerCurrencyCode: 'USD', sellerCurrencyCode: 'BDT',
    buyerRateLocalPerUsd: 1, sellerRateLocalPerUsd: 120,
    effectiveTurn: 104, expiresTurn: 150
  });
  assert.equal(playerIncoming.accepted, true);
  globalThis.Game.state.simulation.turn = 105;
  const playerInboxReview = bilateral.processCountry('BGD');
  assert.equal(playerInboxReview.currencyAgreements[0].status, 'PLAYER_DECISION_REQUIRED');
  assert.equal(bilateral.resolveCurrencyAgreement('SAU', 'BGD', playerIncoming.proposal.agreementId), null);
  const playerAccepted = bilateral.acceptCurrencyAgreement('BGD', playerIncoming.proposal.proposalId);
  assert.equal(playerAccepted.accepted, true);
  assert.equal(bilateral.resolveCurrencyAgreement('SAU', 'BGD', playerIncoming.proposal.agreementId).status, 'ACTIVE');

  // Structural contracts must remain renewable after their final scheduled delivery.
  const structuralAgreementId = 'BTA-STRUCTURAL-AUTO-RENEW';
  const structuralRequestId = structuralAgreementId + '-DELIVERY-0001';
  const structuralRenewalContract = {
    agreementId: structuralAgreementId, proposalId: 'BTP-STRUCTURAL-AUTO-RENEW',
    buyerCountryId: 'BGD', sellerCountryId: 'SAU', partnerCountryId: 'SAU', role: 'BUYER',
    resourceId: 'crude_oil', quantityPerDelivery: 30, unitPrice: 200,
    baselineUnitPriceUsd: 100, priceModel: 'FIXED',
    contractPurpose: 'STRUCTURAL_RESOURCE_SUPPLY', pricingPolicy: 'FIXED_GLOBAL_BASELINE',
    currency: 'USD', durationMonths: 36, durationTurns: 1095, intervalDays: 30, intervalTurns: 30,
    quantityTolerancePct: 0, terminationPenaltyPct: 0, relationshipPenaltyPoints: 0,
    startTurn: globalThis.Game.state.simulation.turn - 1000,
    endTurn: globalThis.Game.state.simulation.turn + 20,
    nextDeliveryTurn: globalThis.Game.state.simulation.turn,
    plannedDeliveryCount: 1, deliveredQuantity: 0, completedDeliveries: 0,
    currentRequestId: structuralRequestId, currentRequestUnitPrice: 200,
    failedDeliveries: 0, deliveries: [], status: 'ACTIVE', renewalStatus: 'NOT_DUE'
  };
  globalThis.Game.state.trade.BGD.bilateralContracts.push(structuredClone(structuralRenewalContract));
  globalThis.Game.state.trade.SAU.bilateralContracts.push({
    ...structuredClone(structuralRenewalContract), partnerCountryId: 'BGD', role: 'SELLER'
  });
  globalThis.Game.state.trade.BGD.importRequests.push({
    requestId: structuralRequestId, governmentContractId: structuralAgreementId,
    targetCountryId: 'SAU', sellerCountryId: 'SAU', resourceId: 'crude_oil',
    quantity: 30, unitPrice: 200, status: 'SETTLED',
    settlementId: 'SETTLEMENT-STRUCTURAL-AUTO-RENEW',
    settledTurn: globalThis.Game.state.simulation.turn
  });
  globalThis.Game.state.simulation.turn += 1;
  const finalStructuralDelivery = bilateral.processCountry('BGD');
  const contractAfterFinalDelivery = globalThis.Game.state.trade.BGD.bilateralContracts
    .find(row => row.agreementId === structuralAgreementId);
  assert.equal(finalStructuralDelivery.contracts.find(row => row.agreementId === structuralAgreementId)?.status, 'DELIVERY_SETTLED');
  assert.equal(contractAfterFinalDelivery.status, 'ACTIVE',
    'the final scheduled delivery must not mark a structural agreement completed before renewal');
  assert.equal(contractAfterFinalDelivery.completedDeliveries, 1);
  globalThis.Game.state.simulation.turn += 1;
  const automaticRenewalReview = bilateral.processCountry('BGD');
  const contractAwaitingRenewal = globalThis.Game.state.trade.BGD.bilateralContracts
    .find(row => row.agreementId === structuralAgreementId);
  assert.equal(contractAwaitingRenewal.renewalStatus, 'PROPOSED',
    'the buyer country must automatically propose renewal before the current agreement expires');
  const automaticRenewalProposal = bilateral.getProposals('BGD').outbox
    .find(row => row.previousAgreementId === structuralAgreementId);
  assert.ok(automaticRenewalProposal, JSON.stringify(automaticRenewalReview));
  assert.equal(automaticRenewalProposal.contractPurpose, 'STRUCTURAL_RESOURCE_SUPPLY');
  assert.equal(automaticRenewalProposal.durationMonths, 36);
  assert.equal(automaticRenewalProposal.baselineUnitPriceUsd, 100);
  assert.equal(automaticRenewalProposal.unitPrice, 200,
    'the unchanged USD baseline must be renewed in the supplier local currency');
  globalThis.Game.state.simulation.turn += 1;
  const automaticSupplierDecision = bilateral.processCountry('SAU');
  const automaticallyRenewedContract = globalThis.Game.state.trade.BGD.bilateralContracts
    .find(row => row.proposalId === automaticRenewalProposal.proposalId);
  assert.ok(automaticallyRenewedContract, JSON.stringify(automaticSupplierDecision));
  assert.equal(automaticallyRenewedContract.status, 'ACTIVE');
  assert.equal(automaticallyRenewedContract.contractPurpose, 'STRUCTURAL_RESOURCE_SUPPLY');
  assert.equal(globalThis.Game.state.trade.BGD.bilateralContracts
    .find(row => row.agreementId === structuralAgreementId).status, 'RENEWED');
  assert.equal(globalThis.Game.state.trade.SAU.bilateralContracts
    .find(row => row.agreementId === structuralAgreementId).status, 'RENEWED');

});