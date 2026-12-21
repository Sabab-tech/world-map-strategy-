/* OMEGA GOVERNMENT BANKING + CROSS-BORDER CLEARING v1.0.0
 * Additive state/account layer. Finance Ministry remains Treasury authority.
 * All monetary operations are in-game simulation transactions; no real bank rail exists.
 */
(function (g) {
  'use strict';
  const VERSION = '1.2.0';
  if (g.OmegaGovernmentBanking && g.OmegaGovernmentBanking.VERSION === VERSION) return;

  const DAY_MS = 86400000;
  const USD = 'USD';
  const CACHE_KEY = 'omega.government-banking.v1';
  const DEFAULT_RULES = Object.freeze({
    schemaVersion: '1.0.0',
    baselineYear: 2015,
    fxFeeBps: 15,
    defaultImportTariffPct: 2.5,
    maximumImportTariffPct: 80,
    defaultTransferDelayTurns: 0,
    maximumTransferDelayTurns: 365,
    maximumSingleTransferPctOfGDP: 2,
    defaultCorrespondentLimitUsd: 250000000,
    defaultDailyTransferLimitUsd: 1000000000,
    highRiskSingleTransferLimitUsd: 10000000,
    maximumCounterpartyRiskPct: 95,
    riskDebtToGdpPct: 300,
    riskInflationPct: 50,
    lowReserveToGdpPct: 5,
    maximumLedgerEntries: 4096,
    maximumHistoryEntries: 256,
    currencyRateMode: 'SIMULATION',
    missingRatePolicy: 'REJECT',
    openingAccountSource: 'EXISTING_FINANCE_TREASURY',
    reconciliationPolicy: 'EXPLICIT_LEDGER_DELTA',
    tradePolicyEnabled: true
  });

  let finance = null;
  let fx = null;
  let profiles = [];
  let byId = new Map();
  let rules = Object.assign({}, DEFAULT_RULES);
  let initialized = false;
  let initPromise = null;
  let panelObserver = null;
  let panelQueued = false;
  let panelRefreshQueued = false;
  let bankingDataRevision = 0;
  let centralBankRevision = 0;
  let economicBoardRevision = 0;
  let centralBankRoster = [];
  let centralBankByCode = new Map();
  let centralBankCache = new Map();
  let centralBankDirtyCountries = new Set();
  let centralBankCacheKey = '';
  let economicBoardRowsByCountry = new Map();
  let economicBoardDirtyCountries = new Set();
  let economicBoardCacheReferenceKey = '';
  let economicBoardCountryRowsRecomputed = 0;
  let economicBoardLastRecomputedCountryCodes = [];
  let unresolvedFinanceEventCount = 0;
  let panelRefreshCount = 0;
  let panelRefreshLastSections = [];
  let panelRefreshPendingSections = new Set();
  let panelRefreshPendingCountryCodes = new Set();
  let panelRefreshPendingGlobal = false;

  const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const obj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  function num(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return null;
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clone = v => { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; } };
  function norm(v) {
    return String(v == null ? '' : v).normalize('NFKC').trim().toUpperCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '');
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function money(v) {
    const n=num(v);
    if(n===null)return 'N/A';
    const format=g.OmegaNumberFormat;
    if(format&&typeof format.money==='function')return format.money(n,{unavailable:'N/A'});
    const abs=Math.abs(n);
    const scale=abs>=1e12?{value:1e12,label:'trillion'}:abs>=1e9?{value:1e9,label:'billion'}:abs>=1e6?{value:1e6,label:'million'}:abs>=1e3?{value:1e3,label:'thousand'}:null;
    if(scale){let amount;try{amount=new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(abs/scale.value);}catch(_){amount=(abs/scale.value).toFixed(2).replace(/\\.?0+$/,'');}return(n<0?'-$':'$')+amount+' '+scale.label;}
    try{return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);}
    catch(_){return(n<0?'-$':'$')+abs.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
  }
  function qty(v, digits) {
    const n = num(v);
    if (n === null) return 'N/A';
    const abs = Math.abs(n);
    const scale = abs >= 1e12 ? { value: 1e12, label: 'trillion' }
      : abs >= 1e9 ? { value: 1e9, label: 'billion' }
      : abs >= 1e6 ? { value: 1e6, label: 'million' }
      : abs >= 1e3 ? { value: 1e3, label: 'thousand' } : null;
    if (scale) {
      let amount;
      try { amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(abs / scale.value); }
      catch (_) { amount = (abs / scale.value).toFixed(2).replace(/\.?0+$/, ''); }
      return (n < 0 ? '-' : '') + amount + ' ' + scale.label;
    }
    try { return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits == null ? 4 : digits }).format(n); }
    catch (_) { return String(n); }
  }
  function dispatch(type, detail) {
    try {
      if (typeof g.dispatchEvent === 'function' && typeof g.CustomEvent === 'function')
        g.dispatchEvent(new g.CustomEvent(type, { detail: clone(detail || {}) }));
    } catch (_) {}
  }
  function stateCandidates() {
    const all = [
      g.Omega && g.Omega.Simulation && g.Omega.Simulation.world && g.Omega.Simulation.world.state,
      g.Omega && g.Omega.World && g.Omega.World.state,
      g.Game && g.Game.state, g.gameState
    ];
    return all.filter((s, i) => obj(s) && all.indexOf(s) === i);
  }
  function rootState() {
    const all = stateCandidates();
    return all.find(s => obj(s.economy) && Object.keys(s.economy).length > 0)
      || all.find(s => obj(s.finance) && Object.keys(s.finance).length > 0)
      || all[0]
      || (g.gameState = { economy: {}, finance: {}, simulation: { turn: 0 } });
  }
  function turn() {
    const root = rootState();
    const values = [
      root.simulation && root.simulation.turn,
      root.turn, root.simulationTurn,
      g.Omega && g.Omega.Simulation && g.Omega.Simulation.clock && g.Omega.Simulation.clock.turn
    ];
    for (const v of values) { const n = num(v); if (n !== null) return n; }
    return 0;
  }
  function bankingState(create) {
    const root = rootState();
    if (!obj(root.governmentBanking)) {
      if (!create) return null;
      root.governmentBanking = {};
    }
    const bank = root.governmentBanking;
    if (create) {
      if (!obj(bank.accountsByCountry)) bank.accountsByCountry = {};
      if (!obj(bank.tradePolicies)) bank.tradePolicies = {};
      if (!obj(bank.pendingTransfers)) bank.pendingTransfers = {};
      if (!obj(bank.pendingTradeSettlements)) bank.pendingTradeSettlements = {};
      if (!obj(bank.inFlightSettlements)) bank.inFlightSettlements = {};
      if (!obj(bank.idempotency)) bank.idempotency = {};
      if (!obj(bank.riskRegister)) bank.riskRegister = {};
      if (!obj(bank.diagnostics)) bank.diagnostics = { reconciliationErrors: [], rejections: {} };
      if (!Array.isArray(bank.ledger)) bank.ledger = [];
      if (!Array.isArray(bank.events)) bank.events = [];
      if (!obj(bank.fxClearingHouse)) bank.fxClearingHouse = {};
      if (!obj(bank.institutionNetwork)) bank.institutionNetwork = {};
      const network = bank.institutionNetwork;
      if (!Array.isArray(network.applications)) network.applications = [];
      if (!Array.isArray(network.bilateralRequests)) network.bilateralRequests = [];
      if (!Array.isArray(network.bilateralContracts)) network.bilateralContracts = [];
      if (!obj(network.bilateralRequestIndex)) network.bilateralRequestIndex = {};
      if (!num(network.bilateralDecisionCursor) || network.bilateralDecisionCursor < 0) network.bilateralDecisionCursor = 0;
      if (!num(network.bilateralContractCursor) || network.bilateralContractCursor < 0) network.bilateralContractCursor = 0;
      if (!num(network.lastBilateralDecisionTurn)) network.lastBilateralDecisionTurn = -1;
      if (!Array.isArray(network.contracts)) network.contracts = [];
      if (!Array.isArray(network.notificationQueue)) network.notificationQueue = [];
      if (!obj(network.inboxByCountry)) network.inboxByCountry = {};
      if (!obj(network.lastNpcRequestTurnByCountry)) network.lastNpcRequestTurnByCountry = {};
      if (!num(network.npcRosterCursor) || network.npcRosterCursor < 0) network.npcRosterCursor = 0;
      if (!num(network.lastNpcScanTurn)) network.lastNpcScanTurn = -1;
      if (!obj(network.idempotency)) network.idempotency = {};
      if (!num(network.nextSequence) || network.nextSequence < 1) network.nextSequence = 1;
      if (!num(network.lastProcessedTurn)) network.lastProcessedTurn = -1;
      if (!num(bank.nextSequence) || bank.nextSequence < 1) bank.nextSequence = 1;
      if (!num(bank.settledVolumeUsd)) bank.settledVolumeUsd = 0;
      if (!num(bank.feeRevenueUsd)) bank.feeRevenueUsd = 0;
      if (!num(bank.pendingEscrowUsd)) bank.pendingEscrowUsd = 0;
      bank.schemaVersion = VERSION;
      bank.baseCurrency = USD;
      bank.quoteConvention = 'LOCAL_UNITS_PER_USD';
    }
    return bank;
  }
  function emitLedgerEvent(type, detail) {
    const bank = bankingState(true);
    const event = Object.assign({ type, turn: turn(), timestamp: new Date().toISOString() }, clone(detail || {}));
    bank.events.push(event);
    bank.events = bank.events.slice(-Number(rules.maximumHistoryEntries || 256));
    dispatch(type, event);
    return event;
  }
  function rate(code, mode) {
    if (!fx || typeof fx.getRate !== 'function') return null;
    const r = num(fx.getRate(code, mode || 'SIMULATION'));
    return r !== null && r > 0 ? r : null;
  }
  function currencyCode(profile) {
    try { return fx && typeof fx.getCurrencyCode === 'function' ? fx.getCurrencyCode(profile) : null; }
    catch (_) { return null; }
  }
  function currencyName(code) {
    const row = fx && typeof fx.getCurrencies === 'function'
      ? fx.getCurrencies().find(c => String(c.code).toUpperCase() === String(code).toUpperCase()) : null;
    return row && row.name || code;
  }
  function profileId(profile) { return norm(profile && (profile.iso3 || profile.countryCode || profile.code || profile.iso2)); }
  function resolveProfile(value) {
    if (!value) return null;
    if (finance && typeof finance.resolveCountry === 'function') {
      try { const p = finance.resolveCountry(value); if (p) return p; } catch (_) {}
    }
    return byId.get(norm(value)) || profiles.find(p =>
      [p.name, p.iso3, p.countryCode, p.iso2, p.economyKey].some(v => v && norm(v) === norm(value))) || null;
  }
  function playerProfile() {
    if (finance && typeof finance.getPlayerCountry === 'function') {
      try { const p = finance.getPlayerCountry(); if (p) return p; } catch (_) {}
    }
    const root = rootState();
    const raw = root.simulation && (root.simulation.session && root.simulation.session.playerCountryId || root.simulation.playerCountryId);
    return resolveProfile(raw) || resolveProfile('BGD') || profiles[0] || null;
  }
  function treasuryBucket(profile, create) {
    const root = rootState();
    if (!obj(root.finance)) {
      if (!create) return null;
      root.finance = {};
    }
    const keys = [profile && profile.iso3, profile && profile.countryCode, profile && profile.economyKey, profile && profile.name]
      .filter(Boolean).map(String);
    for (const key of keys) if (obj(root.finance[key])) return root.finance[key];
    if (!create || !profile) return null;
    const key = String(profile.iso3 || profile.countryCode);
    root.finance[key] = {};
    return root.finance[key];
  }
  function readTreasuryUsd(profile) {
    let model = null;
    try {
      if (finance && typeof finance.getFinanceState === 'function')
        model = finance.getFinanceState(profile.countryCode || profile.iso3 || profile.code);
    } catch (_) {}
    const rootBucket = treasuryBucket(profile, false);
    const value = num(rootBucket && rootBucket.available)
      ?? num(model && model.treasuryBalanceUsd)
      ?? num(model && model.available);
    return value !== null && value >= 0 ? value : null;
  }
  function writeTreasuryUsd(profile, value, source) {
    const amount = num(value);
    if (!profile || amount === null || amount < -1e-8) return { ok: false, code: 'TREASURY_VALUE_INVALID' };
    const clean = Math.max(0, amount);
    const bucket = treasuryBucket(profile, true);
    const prior = num(bucket.available);
    bucket.available = clean;
    bucket.governmentBankingLastWrite = {
      source: source || 'GOVERNMENT_BANKING',
      amountUsd: clean, turn: turn(), transactionId: null
    };
    try {
      if (finance && typeof finance.getFinanceState === 'function')
        finance.getFinanceState(profile.countryCode || profile.iso3 || profile.code);
    } catch (_) {}
    bucket.available = clean;
    return { ok: true, previousUsd: prior, balanceUsd: clean };
  }
  function transferWorldBankFunding(input) {
    input = obj(input) ? input : {};
    if (input.authorization !== 'OMEGA_WORLD_BANK_LENDING')
      return { ok: false, code: 'INSTITUTION_AUTHORIZATION_REQUIRED' };
    const action = String(input.action || '').toUpperCase();
    const profile = resolveProfile(input.countryId || input.lenderCountryId);
    const amount = num(input.amountUsd);
    const contractId = String(input.contractId || '').trim();
    if (!profile) return { ok: false, code: 'COUNTRY_NOT_FOUND' };
    if (!contractId || contractId.length > 120) return { ok: false, code: 'FUNDING_CONTRACT_ID_REQUIRED' };
    if (amount === null || amount <= 0) return { ok: false, code: 'FUNDING_AMOUNT_INVALID' };
    const bank = bankingState(true);
    if (!obj(bank.worldBankFundingClaimsByCountry)) bank.worldBankFundingClaimsByCountry = {};
    const countryCode = profileId(profile);
    if (!Array.isArray(bank.worldBankFundingClaimsByCountry[countryCode])) bank.worldBankFundingClaimsByCountry[countryCode] = [];
    const claims = bank.worldBankFundingClaimsByCountry[countryCode];
    const prior = claims.find(row => row && row.contractId === contractId);
    if (action === 'DRAW') {
      if (prior) {
        if (Math.abs((num(prior.originalPrincipalUsd) || 0) - amount) > 0.01)
          return { ok: false, code: 'FUNDING_IDEMPOTENCY_MISMATCH', contractId };
        return { ok: true, duplicate: true, claim: clone(prior) };
      }
      const treasury = readTreasuryUsd(profile);
      const held = Math.max(0, num(heldUsd(countryCode)) || 0);
      const minimumReserve = Math.max(0, num(input.minimumReserveUsd) || 0);
      if (treasury === null || amount + held + minimumReserve > treasury + 0.01)
        return { ok: false, code: 'LENDER_RESERVE_GUARD', availableTreasuryUsd: treasury,
          heldUsd: held, minimumReserveUsd: minimumReserve, requestedUsd: amount };
      const written = writeTreasuryUsd(profile, treasury - amount, 'WORLD_BANK_LIQUIDITY_FUNDING');
      if (!written.ok) return written;
      const claim = {
        contractId, lenderCountryCode: countryCode, lenderCountryName: profile.name,
        originalPrincipalUsd: amount, outstandingPrincipalUsd: amount, accruedInterestUsd: 0,
        annualInterestRatePct: clamp(num(input.annualInterestRatePct) ?? 3.25, 0.5, 8.5),
        termYears: clamp(Math.floor(num(input.termYears) ?? 5), 1, 10),
        issuedTurn: turn(), lastAccruedTurn: turn(), daysPastDue: 0,
        status: 'ACTIVE', source: 'OMEGA_SIMULATED_WORLD_BANK_FUNDING',
        sourceTreasuryBeforeUsd: treasury, sourceTreasuryAfterUsd: treasury - amount
      };
      claim.accrualsById = {};
      claims.push(claim);
      const usdAccount = ensureAccount(profile, 'USD');
      if (usdAccount) {
        usdAccount.balance = treasury - amount;
        usdAccount.lastUpdatedTurn = turn();
        usdAccount.revision = (num(usdAccount.revision) || 0) + 1;
        usdAccount.source = 'FINANCE_TREASURY_MIRROR';
      }
      bank.ledger.push({ type: 'WORLD_BANK_FUNDING_DRAW', countryCode, countryName: profile.name,
        contractId, amountUsd: amount, balanceAfterUsd: treasury - amount, turn: turn(), timestamp: new Date().toISOString() });
      bank.ledger = bank.ledger.slice(-Number(rules.maximumLedgerEntries || 1000));
      emitLedgerEvent('OMEGA_WORLD_BANK_FUNDING_DRAW', { countryCode, contractId, amountUsd: amount });
      return { ok: true, claim: clone(claim), treasuryBalanceUsd: treasury - amount };
    }
    if (action === 'ACCRUE') {
      if (!prior) return { ok: false, code: 'FUNDING_CLAIM_NOT_FOUND', contractId };
      const accrualId = String(input.accrualId || '').trim();
      if (!accrualId || accrualId.length > 160) return { ok: false, code: 'FUNDING_ACCRUAL_ID_REQUIRED' };
      if (!obj(prior.accrualsById)) prior.accrualsById = {};
      if (prior.accrualsById[accrualId]) return { ok: true, duplicate: true, claim: clone(prior) };
      prior.accrualsById[accrualId] = { amountUsd: amount, turn: turn() };
      prior.accruedInterestUsd = (num(prior.accruedInterestUsd) || 0) + amount;
      bank.ledger.push({ type: 'WORLD_BANK_FUNDING_INTEREST_ACCRUED', countryCode, countryName: profile.name,
        contractId, accrualId, amountUsd: amount, accruedInterestUsd: prior.accruedInterestUsd,
        turn: turn(), timestamp: new Date().toISOString() });
      bank.ledger = bank.ledger.slice(-Number(rules.maximumLedgerEntries || 1000));
      emitLedgerEvent('OMEGA_WORLD_BANK_FUNDING_INTEREST_ACCRUED', { countryCode, contractId, accrualId, amountUsd: amount });
      return { ok: true, claim: clone(prior), accruedInterestUsd: prior.accruedInterestUsd };
    }
    if (action === 'REPAY') {
      if (!prior) return { ok: false, code: 'FUNDING_CLAIM_NOT_FOUND', contractId };
      if (prior.status === 'REPAID') return { ok: true, duplicate: true, claim: clone(prior) };
      const principalPaid = clamp(num(input.principalPaidUsd) ?? amount, 0, Math.max(0, num(prior.outstandingPrincipalUsd) || 0));
      const interestPaid = clamp(num(input.interestPaidUsd) ?? Math.max(0, amount - principalPaid), 0, Math.max(0, num(prior.accruedInterestUsd) || 0));
      const totalCredit = principalPaid + interestPaid;
      if (Math.abs(totalCredit - amount) > 0.02)
        return { ok: false, code: 'FUNDING_REPAYMENT_SPLIT_INVALID', totalCredit, requestedUsd: amount };
      const treasury = readTreasuryUsd(profile);
      if (treasury === null) return { ok: false, code: 'LENDER_TREASURY_UNAVAILABLE' };
      const written = writeTreasuryUsd(profile, treasury + totalCredit, 'WORLD_BANK_LIQUIDITY_REPAYMENT');
      if (!written.ok) return written;
      prior.outstandingPrincipalUsd = Math.max(0, (num(prior.outstandingPrincipalUsd) || 0) - principalPaid);
      prior.accruedInterestUsd = Math.max(0, (num(prior.accruedInterestUsd) || 0) - interestPaid);
      prior.totalPrincipalPaidUsd = (num(prior.totalPrincipalPaidUsd) || 0) + principalPaid;
      prior.totalInterestPaidUsd = (num(prior.totalInterestPaidUsd) || 0) + interestPaid;
      prior.status = prior.outstandingPrincipalUsd <= 0.01 && prior.accruedInterestUsd <= 0.01 ? 'REPAID' : 'ACTIVE';
      prior.lastPaymentTurn = turn();
      const usdAccount = ensureAccount(profile, 'USD');
      if (usdAccount) {
        usdAccount.balance = treasury + totalCredit;
        usdAccount.lastUpdatedTurn = turn();
        usdAccount.revision = (num(usdAccount.revision) || 0) + 1;
        usdAccount.source = 'FINANCE_TREASURY_MIRROR';
      }
      bank.ledger.push({ type: 'WORLD_BANK_FUNDING_REPAYMENT', countryCode, countryName: profile.name,
        contractId, amountUsd: totalCredit, principalPaidUsd: principalPaid, interestPaidUsd: interestPaid,
        balanceAfterUsd: treasury + totalCredit, turn: turn(), timestamp: new Date().toISOString() });
      bank.ledger = bank.ledger.slice(-Number(rules.maximumLedgerEntries || 1000));
      emitLedgerEvent('OMEGA_WORLD_BANK_FUNDING_REPAYMENT', { countryCode, contractId, amountUsd: totalCredit });
      return { ok: true, claim: clone(prior), treasuryBalanceUsd: treasury + totalCredit };
    }
    return { ok: false, code: 'FUNDING_ACTION_INVALID' };
  }

  function currentMacro(profile) {
    const root = rootState();
    const economy = obj(root.economy) && profile.economyKey && obj(root.economy[profile.economyKey])
      ? root.economy[profile.economyKey] : {};
    const indicators = obj(profile.indicators) ? profile.indicators : {};
    const liveGdp = num(economy.gdp);
    const liveDebt = num(economy.debt);
    const liveDebtComparable = liveGdp !== null && liveGdp > 0 && liveDebt !== null && liveDebt >= 0;
    const gdp = liveGdp ?? num(indicators.gdpCurrentUsd);
    const debt = liveDebt ?? num(indicators.publicDebtUsd);
    const reserves = num(economy.reserves) ?? num(indicators.foreignExchangeReservesUsd);
    const inflation = num(economy.inflation) ?? num(indicators.inflationRatePct);
    const trade = num(economy.trade_balance) ?? num(indicators.tradeBalanceUsd);
    return {
      gdpUsd: gdp, debtUsd: debt, debtToGdpPct: gdp > 0 && debt !== null ? debt / gdp * 100 : num(indicators.publicDebtToGdpPct),
      reservesUsd: reserves, reservesToGdpPct: gdp > 0 && reserves !== null ? reserves / gdp * 100 : num(indicators.reservesToGdpPct),
      // Only a GDP/debt pair read together from the authoritative live economy record is credit-comparable.
      // Profile baselines remain usable for context, but never establish a sovereign credit ceiling alone.
      creditDebtUsd: liveDebtComparable ? liveDebt : null,
      creditDataComparable: liveDebtComparable,
      inflationPct: inflation, tradeBalanceUsd: trade,
      gdpGrowthPct:num(economy.gdp_growth)??num(indicators.gdpGrowthPct),
      population:num(economy.population)??num(indicators.population)??num(indicators.population2015),
      gdpPerCapitaUsd:gdp>0&&((num(economy.population)??num(indicators.population)??num(indicators.population2015))>0)
        ?gdp/(num(economy.population)??num(indicators.population)??num(indicators.population2015))
        :num(indicators.gdpPerCapitaUsd),
      economy: economy
    };
  }
  function creditMacro(profile) {
    const macro=currentMacro(profile);
    const wb=worldBankApi();
    const facts=wb&&typeof wb.getCountryFacts==='function'?wb.getCountryFacts(profileId(profile)):null;
    if(!facts)return macro;
    const merged=Object.assign({},macro);
    ['gdpUsd','debtUsd','debtToGdpPct','reservesUsd','reservesToGdpPct','inflationPct','gdpGrowthPct','tradeBalanceUsd','fiscalBalanceUsd','fiscalBalanceToGdpPct','population','gdpPerCapitaUsd'].forEach(key=>{
      if(num(facts[key])!==null)merged[key]=facts[key];
    });
    merged.creditDebtUsd=num(facts.creditDebtUsd);
    merged.creditDataComparable=facts.creditDataComparable===true;
    merged.creditDebtUsd=num(facts.creditDebtUsd);
    merged.creditDataComparable=facts.creditDataComparable===true;
    merged.referenceDataAvailable=!!facts.referenceDataAvailable;
    merged.dataConfidencePct=num(facts.dataConfidencePct)||0;
    merged.referenceStatus=facts.referenceStatus||'UNAVAILABLE';
    return merged;
  }
  function riskScore(profile) {
    const m = creditMacro(profile);
    let score = 45, evidence = 0;
    if (m.debtToGdpPct !== null) { score += clamp(m.debtToGdpPct / Number(rules.riskDebtToGdpPct || 300), 0, 1) * 25; evidence++; }
    if (m.inflationPct !== null) { score += clamp(m.inflationPct / Number(rules.riskInflationPct || 50), 0, 1) * 15; evidence++; }
    if (m.reservesToGdpPct !== null) { score += (1 - clamp(m.reservesToGdpPct / Number(rules.lowReserveToGdpPct || 5), 0, 1)) * 15; evidence++; }
    const bank = bankingState(false);
    const other = bank && bank.riskRegister && bank.riskRegister[profileId(profile)];
    if (other && num(other.confidenceIndex) !== null) score += clamp((50 - other.confidenceIndex) / 50, 0, 1) * 15;
    const evidenceConfidence=m.dataConfidencePct>0?m.dataConfidencePct:100;
    return { score: clamp(score, 0, 100), confidence: evidence >= 2&&evidenceConfidence>=60 ? 'MEDIUM' : 'LOW',
      evidenceCount:evidence,dataConfidencePct:evidenceConfidence,referenceDataAvailable:!!m.referenceDataAvailable };
  }
    function countryRelations(a, b) {
    const root = rootState();
    const from = profileId(a), to = profileId(b);
    const candidates = [
      root.foreign && root.foreign[from] && root.foreign[from].relations && root.foreign[from].relations[to],
      root.foreign && root.foreign[a.countryCode] && root.foreign[a.countryCode].relations && root.foreign[a.countryCode].relations[b.countryCode],
      root.trade && root.trade[from] && root.trade[from].relations && root.trade[from].relations[to]
    ].filter(obj);
    return candidates[0] || null;
  }
  function sanctionDecision(from, to, direction) {
    const bank = bankingState(true);
    const a = profileId(from), b = profileId(to);
    const pA = ensurePolicy(from), pB = ensurePolicy(to);
    const relation = countryRelations(from, to) || countryRelations(to, from);
    const sanctioned = (pA.sanctionedCountryCodes || []).map(norm).includes(b)
      || (pB.sanctionedCountryCodes || []).map(norm).includes(a)
      || !!(relation && (relation.sanctions === true || relation.war_state === true || relation.embargo === true));
    if (sanctioned) return { allowed: false, reason: 'BILATERAL_SANCTION_OR_WAR', direction };
    return { allowed: true, reason: null, direction };
  }
  function ensurePolicy(profile) {
    const bank = bankingState(true), code = profileId(profile);
    if (!obj(bank.tradePolicies[code])) {
      bank.tradePolicies[code] = {
        schemaVersion: VERSION, countryCode: code, source: 'CONFIGURED_GAME_RULE_DEFAULTS',
        importTariffPct: Number(rules.defaultImportTariffPct || 0),
        defaultPaymentDelayTurns: Number(rules.defaultTransferDelayTurns || 0),
        maximumTransferPctOfGDP: Number(rules.maximumSingleTransferPctOfGDP || 2),
        correspondentLimitUsd: Number(rules.defaultCorrespondentLimitUsd || 250000000),
        dailyTransferLimitUsd: Number(rules.defaultDailyTransferLimitUsd || 1000000000),
        counterpartyRiskTolerancePct: Number(rules.maximumCounterpartyRiskPct || 95),
        sanctionedCountryCodes: [], counterpartyRiskOverrides: {}, revision: 0
      };
    }
    return bank.tradePolicies[code];
  }
  function ensureCountry(profile) {
    if (!profile) return null;
    const bank = bankingState(true), id = profileId(profile);
    if (!obj(bank.accountsByCountry[id])) {
      const home = currencyCode(profile);
      const cashUsd = readTreasuryUsd(profile);
      const homeRate = home ? rate(home, 'SIMULATION') : null;
      const accounts = {};
      accounts.USD = {
        currencyCode: USD, currencyName: currencyName(USD), balance: cashUsd,
        source: cashUsd === null ? 'TREASURY_UNAVAILABLE' : 'FINANCE_TREASURY_MIRROR',
        openingBalance: cashUsd, lastUpdatedTurn: turn(), revision: 0, accountType: 'SOVEREIGN_CLEARING'
      };
      if (home && home !== USD) accounts[home] = {
        currencyCode: home, currencyName: currencyName(home), balance: 0,
        source: 'UNFUNDED_SECONDARY_ACCOUNT', openingBalance: 0,
        lastUpdatedTurn: turn(), revision: 0, accountType: 'SOVEREIGN_CLEARING'
      };
      bank.accountsByCountry[id] = {
        schemaVersion: VERSION, countryCode: id, countryName: profile.name,
        homeCurrencyCode: home, accounts: accounts, openingTreasuryUsd: cashUsd,
        lastTreasuryUsd: cashUsd, openingSource: cashUsd === null ? 'UNAVAILABLE' : 'FINANCE_TREASURY_MIRROR',
        lastReconciliationTurn: turn(), revision: 0, reservedUsd: 0, integrity: 'INITIALIZED'
      };
    }
    ensurePolicy(profile);
    const book = bank.accountsByCountry[id];
    if (!obj(book.accounts)) book.accounts = {};
    const home = currencyCode(profile);
    if (home && !obj(book.accounts[home])) book.accounts[home] = {
      currencyCode: home, currencyName: currencyName(home), balance: 0,
      source: 'UNFUNDED_SECONDARY_ACCOUNT', openingBalance: 0,
      lastUpdatedTurn: turn(), revision: 0, accountType: 'SOVEREIGN_CLEARING'
    };
    if (!obj(book.accounts.USD)) book.accounts.USD = {
      currencyCode: USD, currencyName: currencyName(USD), balance: 0,
      source: 'UNFUNDED_SECONDARY_ACCOUNT', openingBalance: 0,
      lastUpdatedTurn: turn(), revision: 0, accountType: 'SOVEREIGN_CLEARING'
    };
    return book;
  }
  function ensureAccount(profile, code) {
    const bank = ensureCountry(profile);
    const c = String(code || '').trim().toUpperCase();
    if (!bank || !/^[A-Z]{3}$/.test(c)) return null;
    if (!obj(bank.accounts[c])) bank.accounts[c] = {
      currencyCode: c, currencyName: currencyName(c), balance: 0,
      source: 'UNFUNDED_SECONDARY_ACCOUNT', openingBalance: 0,
      lastUpdatedTurn: turn(), revision: 0, accountType: 'SOVEREIGN_CLEARING'
    };
    return bank.accounts[c];
  }
  function balanceOf(profile, code) {
    const a = ensureAccount(profile, code);
    return a ? num(a.balance) : null;
  }
  function heldUsd(profileIdValue, exceptKey) {
    const bank = bankingState(false);
    if (!bank) return 0;
    let total = 0;
    const p = bank.pendingTransfers || {};
    for (const [key, row] of Object.entries(p)) {
      if (key === exceptKey || row.status !== 'PENDING') continue;
      if (norm(row.sourceCountryCode) !== norm(profileIdValue)) continue;
      total += Math.max(0, num(row.amountUsd) || 0);
    }
    const t = bank.pendingTradeSettlements || {};
    for (const [key, row] of Object.entries(t)) {
      if (key === exceptKey || row.status !== 'PENDING') continue;
      if (norm(row.buyerCountryCode) !== norm(profileIdValue)) continue;
      total += Math.max(0, num(row.buyerDebitUsd) || 0);
    }
    const active = bank.inFlightSettlements || {};
    for (const [key, row] of Object.entries(active)) {
      if (key === exceptKey || !row || ['SETTLED','CANCELLED','COMPENSATED'].includes(String(row.status || '').toUpperCase())) continue;
      if (norm(row.buyerCountryCode) !== norm(profileIdValue)) continue;
      const prepared = bank.pendingTradeSettlements && bank.pendingTradeSettlements[key];
      total += Math.max(0, num(prepared && prepared.buyerDebitUsd) || 0);
    }
    return total;
  }
  function countryBookValueUsd(profile) {
    const book = ensureCountry(profile);
    if (!book) return null;
    let total = 0, seen = 0;
    for (const [code, account] of Object.entries(book.accounts || {})) {
      const amount = num(account.balance);
      if (amount === null) continue;
      const quote = rate(code, 'SIMULATION');
      if (quote === null) {
        if (Math.abs(amount) > 1e-8) return null;
        continue;
      }
      total += amount / quote;
      seen++;
    }
    return seen ? Math.max(0, total) : null;
  }
  function treasuryGap(profile) {
    const cash = readTreasuryUsd(profile);
    const value = countryBookValueUsd(profile);
    return { treasuryUsd: cash, accountsUsd: value, gapUsd: cash !== null && value !== null ? cash - value : null };
  }
  function appendAccountLedger(profile, entry) {
    const bank = bankingState(true), book = ensureCountry(profile);
    const row = Object.assign({
      transactionId: entry.transactionId || nextId('GB'), countryCode: profileId(profile),
      countryName: profile.name, turn: turn(), timestamp: new Date().toISOString(),
      status: 'POSTED', authority: entry.authority || 'OMEGA_GOVERNMENT_BANKING'
    }, clone(entry));
    const ledger = Array.isArray(book.ledger) ? book.ledger : [];
    ledger.push(row);
    book.ledger = ledger.slice(-Number(rules.maximumHistoryEntries || 256));
    book.revision = (num(book.revision) || 0) + 1;
    return row;
  }
  function nextId(prefix) {
    const bank = bankingState(true);
    const seq = Math.max(1, Math.floor(num(bank.nextSequence) || 1));
    bank.nextSequence = seq + 1;
    return String(prefix || 'GB') + '-' + String(turn()) + '-' + String(seq).padStart(8, '0');
  }
  function existingTransaction(key) {
    const bank = bankingState(false);
    const id = String(key || '').trim();
    if (!bank || !id) return null;
    if (obj(bank.idempotency[id])) return bank.idempotency[id];
    return (bank.ledger || []).find(x => String(x.transactionId || x.idempotencyKey || '') === id) || null;
  }
  function addGlobalLedger(entry) {
    const bank = bankingState(true);
    const row = Object.assign({ transactionId: nextId('GB'), turn: turn(), timestamp: new Date().toISOString() }, clone(entry || {}));
    const key = String(row.idempotencyKey || '').trim();
    if (key) {
      // A delayed payment is one transaction that changes state; update its journal row
      // from PENDING to SETTLED/CANCELLED rather than leaving two contradictory "latest" rows.
      const priorIndex = bank.ledger.findIndex(x => String(x.idempotencyKey || '') === key);
      if (priorIndex >= 0) bank.ledger[priorIndex] = row;
      else bank.ledger.push(row);
      bank.idempotency[key] = { transactionId: row.transactionId, status: row.status, result: clone(row) };
    } else {
      bank.ledger.push(row);
    }
    bank.ledger = bank.ledger.slice(-Number(rules.maximumLedgerEntries || 4096));
    return row;
  }
  function getOpenTransferRows(countryCode) {
    const bank = bankingState(false);
    return Object.values(bank && bank.pendingTransfers || {}).filter(row =>
      row.status === 'PENDING' && (!countryCode || norm(row.sourceCountryCode) === norm(countryCode)));
  }
  function availableBalance(profile, code, exceptTransactionId) {
    const balance = balanceOf(profile, code);
    if (balance === null) return null;
    let held = 0;
    const id = profileId(profile);
    const bank = bankingState(false);
    for (const [key, row] of Object.entries(bank && bank.pendingTransfers || {})) {
      if (key === exceptTransactionId || row.status !== 'PENDING' || row.sourceCountryCode !== id || row.sourceCurrencyCode !== code) continue;
      const r = rate(code, 'SIMULATION');
      held += r ? (num(row.amountUsd) || 0) * r : 0;
    }
    for (const [key, row] of Object.entries(bank && bank.pendingTradeSettlements || {})) {
      if (key === exceptTransactionId || row.status !== 'PENDING' || row.buyerCountryCode !== id || row.buyerCurrencyCode !== code) continue;
      held += num(row.buyerDebitLocal) || 0;
    }
    return Math.max(0, balance - held);
  }
  function setAccountBalance(profile, code, value) {
    const a = ensureAccount(profile, code);
    const n = num(value);
    if (!a || n === null || n < -1e-8) return { ok: false, code: 'ACCOUNT_BALANCE_INVALID' };
    a.balance = Math.max(0, n);
    a.lastUpdatedTurn = turn();
    a.revision = (num(a.revision) || 0) + 1;
    return { ok: true, account: a };
  }
  function ensureNoSanction(from, to, direction) {
    const result = sanctionDecision(from, to, direction || 'TRANSFER');
    if (!result.allowed) {
      const bank = bankingState(true);
      bank.diagnostics.rejections[result.reason] = (num(bank.diagnostics.rejections[result.reason]) || 0) + 1;
    }
    return result;
  }
  function checkTransferLimits(from, to, usdAmount) {
    const policyA = ensurePolicy(from), policyB = ensurePolicy(to);
    const risk = riskScore(to);
    const maxSingle = Math.min(
      num(policyA.correspondentLimitUsd) ?? Number(rules.defaultCorrespondentLimitUsd),
      num(policyB.correspondentLimitUsd) ?? Number(rules.defaultCorrespondentLimitUsd)
    );
    if (usdAmount > maxSingle) return { ok: false, code: 'CORRESPONDENT_LIMIT_EXCEEDED', maxSingleUsd: maxSingle };
    const root = rootState(), dayTurns = 1;
    const used = (bankingState(false).ledger || []).filter(row =>
      row.type === 'CROSS_BORDER_TRANSFER' &&
      norm(row.sourceCountryCode) === profileId(from) &&
      turn() - (num(row.turn) || 0) < dayTurns &&
      row.status === 'SETTLED'
    ).reduce((sum, row) => sum + (num(row.amountUsd) || 0), 0);
    const dailyLimit = Math.min(
      num(policyA.dailyTransferLimitUsd) ?? Number(rules.defaultDailyTransferLimitUsd),
      num(policyB.dailyTransferLimitUsd) ?? Number(rules.defaultDailyTransferLimitUsd)
    );
    if (used + usdAmount > dailyLimit) return { ok: false, code: 'DAILY_TRANSFER_LIMIT_EXCEEDED', usedUsd: used, dailyLimitUsd: dailyLimit };
    if (risk.score > (num(policyA.counterpartyRiskTolerancePct) ?? Number(rules.maximumCounterpartyRiskPct))
      && usdAmount > Number(rules.highRiskSingleTransferLimitUsd || 10000000)) {
      return { ok: false, code: 'COUNTERPARTY_RISK_LIMIT_EXCEEDED', riskScore: risk.score, confidence: risk.confidence };
    }
    return { ok: true, risk };
  }
  function setAccountUsdBalance(profile, deltaUsd, txId, mode) {
    const book = ensureCountry(profile);
    if (!book) return { ok: false, code: 'BANK_ACCOUNT_BOOK_UNAVAILABLE' };
    let remaining = num(deltaUsd);
    if (remaining === null) return { ok: false, code: 'USD_DELTA_INVALID' };
    if (Math.abs(remaining) < 1e-8) return { ok: true, affected: [] };
    const accounts = book.accounts;
    const home = book.homeCurrencyCode;
    const ordered = Object.keys(accounts).sort((a, b) => {
      const priority = code => code === USD ? 0 : code === home ? 1 : 2;
      return priority(a) - priority(b) || a.localeCompare(b);
    });
    const affected = [];
    if (remaining > 0) {
      const acc = ensureAccount(profile, USD);
      acc.balance = (num(acc.balance) || 0) + remaining;
      acc.lastUpdatedTurn = turn(); acc.revision = (num(acc.revision) || 0) + 1;
      affected.push({ currencyCode: USD, amount: remaining, direction: 'CREDIT' });
      return { ok: true, affected };
    }
    let toDebitUsd = -remaining;
    for (const code of ordered) {
      if (toDebitUsd <= 1e-8) break;
      const acc = accounts[code], quote = rate(code, 'SIMULATION');
      if (!acc || quote === null) continue;
      let available = num(acc.balance) || 0;
      if (code === USD) available -= heldUsd(profileId(profile), txId);
      const canUsd = Math.min(Math.max(0, available / quote), toDebitUsd);
      if (canUsd <= 1e-8) continue;
      const localAmount = canUsd * quote;
      acc.balance = Math.max(0, (num(acc.balance) || 0) - localAmount);
      acc.lastUpdatedTurn = turn(); acc.revision = (num(acc.revision) || 0) + 1;
      affected.push({ currencyCode: code, amount: localAmount, amountUsd: canUsd, direction: 'DEBIT' });
      toDebitUsd -= canUsd;
    }
    if (toDebitUsd > 1e-6) return { ok: false, code: 'BANK_ACCOUNT_ASSETS_INSUFFICIENT', shortfallUsd: toDebitUsd };
    return { ok: true, affected };
  }
  function reconcileCountry(profile, options) {
    const activeBank = bankingState(false), activeId = profileId(profile);
    if (!(options && options.force) && activeBank && obj(activeBank.inFlightSettlements)
      && Object.values(activeBank.inFlightSettlements).some(row => row && (row.buyerCountryCode === activeId || row.sellerCountryCode === activeId)))
      return { ok: true, changed: false, deferred: true, code: 'TRADE_SETTLEMENT_IN_FLIGHT' };
    const book = ensureCountry(profile);
    if (!book) return { ok: false, code: 'BANK_ACCOUNT_BOOK_UNAVAILABLE' };
    const cash = readTreasuryUsd(profile);
    if (cash === null) return { ok: false, code: 'TREASURY_UNAVAILABLE' };
    const value = countryBookValueUsd(profile);
    if (value === null) return { ok: false, code: 'ACCOUNT_VALUATION_UNAVAILABLE' };
    const gap = cash - value;
    if (Math.abs(gap) <= 0.01) {
      book.lastTreasuryUsd = cash; book.lastReconciliationTurn = turn(); book.integrity = 'RECONCILED';
      return { ok: true, gapUsd: gap, changed: false };
    }
    if (options && options.skipDelta) {
      book.lastTreasuryUsd = cash;
      book.integrity = Math.abs(gap) <= 1 ? 'RECONCILED' : 'BALANCE_GAP';
      book.lastReconciliationTurn = turn();
      return { ok: true, gapUsd: gap, changed: false, preservedGap: true };
    }
    const delta = setAccountUsdBalance(profile, gap, null, 'RECONCILIATION');
    if (!delta.ok) {
      book.integrity = 'DEGRADED';
      const bank = bankingState(true);
      bank.diagnostics.reconciliationErrors = (bank.diagnostics.reconciliationErrors || []).concat([{
        countryCode: book.countryCode, turn: turn(), treasuryUsd: cash, accountsUsd: value,
        gapUsd: gap, reason: delta.code
      }]).slice(-128);
      return { ok: false, code: 'RECONCILIATION_FAILED', detail: delta };
    }
    appendAccountLedger(profile, {
      type: 'TREASURY_RECONCILIATION', transactionId: nextId('RECON'), currencyCode: USD,
      amount: Math.abs(gap), direction: gap > 0 ? 'CREDIT' : 'DEBIT',
      amountUsd: Math.abs(gap), source: 'EXTERNAL_FINANCE_RUNTIME_DELTA',
      description: 'Reconciled existing Finance Treasury activity to currency sub-ledgers.'
    });
    book.lastTreasuryUsd = cash; book.lastReconciliationTurn = turn(); book.integrity = 'RECONCILED';
    return { ok: true, gapUsd: gap, changed: true, delta };
  }
  function syncTreasuryToAccounts(profile, source, transactionId) {
    const book = ensureCountry(profile);
    const amount = countryBookValueUsd(profile);
    if (!book || amount === null) return { ok: false, code: 'ACCOUNT_VALUATION_UNAVAILABLE' };
    const written = writeTreasuryUsd(profile, amount, source || 'GOVERNMENT_BANKING');
    if (!written.ok) return written;
    book.lastTreasuryUsd = amount;
    book.lastReconciliationTurn = turn();
    if (transactionId) book.lastTransactionId = transactionId;
    return { ok: true, treasuryBalanceUsd: amount };
  }

  function appendAccountMovements(profile, moves, metadata) {
    for (const move of moves) {
      const account = ensureAccount(profile, move.currencyCode);
      if (!account) continue;
      appendAccountLedger(profile, Object.assign({}, metadata || {}, move));
    }
  }
  function policySnapshot(profile) {
    const p = ensurePolicy(profile);
    return clone(p);
  }
  function updateTradePolicy(action) {
    const player = playerProfile();
    const target = resolveProfile(action.countryId || action.countryCode) || player;
    if (!player || !target || profileId(target) !== profileId(player))
      return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION', message: 'Only the active player country policy can be changed here.' };
    const p = ensurePolicy(target);
    const tariff = num(action.importTariffPct), delay = num(action.defaultPaymentDelayTurns),
      one = num(action.correspondentLimitUsd), daily = num(action.dailyTransferLimitUsd),
      risk = num(action.counterpartyRiskTolerancePct);
    if (tariff === null || tariff < 0 || tariff > Number(rules.maximumImportTariffPct || 80))
      return { ok: false, code: 'IMPORT_TARIFF_OUT_OF_RANGE' };
    if (delay === null || delay < 0 || delay > Number(rules.maximumTransferDelayTurns || 365) || Math.floor(delay) !== delay)
      return { ok: false, code: 'PAYMENT_DELAY_OUT_OF_RANGE' };
    for (const [v, label] of [[one, 'CORRESPONDENT_LIMIT'], [daily, 'DAILY_LIMIT']])
      if (v === null || v <= 0 || v > 1e15) return { ok: false, code: label + '_INVALID' };
    if (risk === null || risk < 0 || risk > 100) return { ok: false, code: 'COUNTERPARTY_RISK_TOLERANCE_OUT_OF_RANGE' };
    p.importTariffPct = tariff; p.defaultPaymentDelayTurns = delay;
    p.correspondentLimitUsd = one; p.dailyTransferLimitUsd = daily;
    p.counterpartyRiskTolerancePct = risk; p.updatedTurn = turn(); p.revision = (num(p.revision) || 0) + 1;
    emitLedgerEvent('OMEGA_GOVERNMENT_BANKING_POLICY_UPDATED', {
      countryCode: profileId(target), importTariffPct: tariff,
      defaultPaymentDelayTurns: delay, correspondentLimitUsd: one,
      dailyTransferLimitUsd: daily, counterpartyRiskTolerancePct: risk
    });
    return { ok: true, message: 'Government Banking policy updated for the active player country.' };
  }

  function quoteTransfer(input) {
    input = obj(input) ? input : {};
    const from = resolveProfile(input.sourceCountryId || input.fromCountryId || input.countryId);
    const to = resolveProfile(input.destinationCountryId || input.toCountryId);
    if (!from || !to) return { ok: false, code: 'COUNTRY_NOT_FOUND' };
    const fromCode = String(input.fromCurrencyCode || input.fromCode || currencyCode(from) || '').toUpperCase();
    const toCode = String(input.toCurrencyCode || input.toCode || currencyCode(to) || '').toUpperCase();
    const amount = num(input.amount);
    if (amount === null || amount <= 0) return { ok: false, code: 'TRANSFER_AMOUNT_INVALID' };
    const rf = rate(fromCode, 'SIMULATION'), rt = rate(toCode, 'SIMULATION');
    if (rf === null || rt === null) return { ok: false, code: 'FX_RATE_UNAVAILABLE', fromCode, toCode };
    const usdNotional = amount / rf;
    const feeBps = clamp(num(input.feeBps) ?? Number(rules.fxFeeBps || 15), 0, 1000);
    const feeUsd = usdNotional * feeBps / 10000;
    const amountTarget = Math.max(0, usdNotional - feeUsd) * rt;
    const limit = checkTransferLimits(from, to, usdNotional);
    if (!limit.ok) return Object.assign({}, limit, { amount, fromCode, toCode, usdNotional, feeUsd, amountTarget });
    const sanctions = ensureNoSanction(from, to, input.direction || 'CROSS_BORDER_TRANSFER');
    if (!sanctions.allowed) return { ok: false, code: sanctions.reason, amount, fromCode, toCode, usdNotional, feeUsd, amountTarget };
    return {
      ok: true, amount, fromCode, toCode, usdNotional, feeUsd, amountTarget,
      amountGrossTarget: usdNotional * rt, feeTarget: feeUsd * rt,
      crossRate: rt / rf, route: fromCode === USD || toCode === USD ? 'DIRECT_USD' : 'SOURCE_TO_USD_TO_TARGET',
      sourceRateLocalPerUsd: rf, destinationRateLocalPerUsd: rt,
      feeBps, counterpartyRisk: limit.risk,
      quoteSource: 'OMEGA_SIMULATION', quoteTurn: turn(),
      referenceRateDate: bankingState(true).fxMarket && bankingState(true).fxMarket.referenceRateDate || null
    };
  }
  function addHold(profile, key, amountUsd, details) {
    const bank = bankingState(true), id = String(key);
    const book = ensureCountry(profile);
    if (bank.pendingTransfers[id] || bank.pendingTradeSettlements[id])
      return { ok: true, duplicate: true, pending: true, transactionId: id };
    const available = readTreasuryUsd(profile);
    if (available === null || amountUsd > available - heldUsd(profileId(profile), id) + 1e-8)
      return { ok: false, code: 'INSUFFICIENT_UNCOMMITTED_TREASURY' };
    const row = Object.assign({
      transactionId: id, sourceCountryCode: profileId(profile),
      amountUsd: amountUsd, createdTurn: turn(), dueTurn: turn(), status: 'PENDING'
    }, clone(details || {}));
    bank.pendingTransfers[id] = row;
    if (book) book.reservedUsd = heldUsd(profileId(profile));
    return { ok: true, pending: true, row: clone(row) };
  }
  function settleTransfer(input, internal) {
    input = obj(input) ? input : {};
    const key = String(input.idempotencyKey || input.transactionId || '').trim();
    const prior = key ? existingTransaction(key) : null;
    const from = resolveProfile(input.sourceCountryId || input.fromCountryId || input.countryId);
    const to = resolveProfile(input.destinationCountryId || input.toCountryId);
    if (!from || !to) return { ok: false, code: 'COUNTRY_NOT_FOUND' };
    if (prior) {
      const saved = prior.result || prior;
      const samePayload = String(saved.type || '') === 'CROSS_BORDER_TRANSFER'
        && norm(saved.sourceCountryCode) === profileId(from)
        && norm(saved.destinationCountryCode) === profileId(to)
        && (!input.fromCurrencyCode && !input.fromCode || String(saved.fromCurrencyCode || '').toUpperCase() === String(input.fromCurrencyCode || input.fromCode).toUpperCase())
        && (!input.toCurrencyCode && !input.toCode || String(saved.toCurrencyCode || '').toUpperCase() === String(input.toCurrencyCode || input.toCode).toUpperCase())
        && (num(input.amount) === null || Math.abs((num(saved.amount) || 0) - num(input.amount)) < 1e-8);
      if (['SETTLED','PENDING'].includes(String(prior.status || '').toUpperCase()) && !samePayload)
        return { ok: false, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH', transactionId: prior.transactionId };
      if (prior && String(prior.status || '').toUpperCase() === 'SETTLED')
        return { ok: true, duplicate: true, transactionId: prior.transactionId, transaction: clone(prior.result || prior) };
      if (prior && ['CANCELLED','FAILED','COMPENSATED','REVERSED'].includes(String(prior.status || '').toUpperCase()))
        return { ok: false, code: 'IDEMPOTENCY_KEY_FINALIZED', transactionId: prior.transactionId, status: prior.status };
      const pending = bankingState(true).pendingTransfers[key];
      if (pending && turn() < num(pending.dueTurn))
        return { ok: true, pending: true, code: 'PAYMENT_PENDING', dueTurn: pending.dueTurn, transactionId: key };
    }
    const player = playerProfile();
    if (!internal && (!player || profileId(from) !== profileId(player)))
      return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION', message: 'Transfers can be funded only by the active player country.' };
    if (profileId(from) === profileId(to) && String(input.fromCurrencyCode || input.fromCode) === String(input.toCurrencyCode || input.toCode))
      return { ok: false, code: 'SAME_ACCOUNT_TRANSFER' };
    const delay = num(input.paymentDelayTurns) ?? num(ensurePolicy(from).defaultPaymentDelayTurns) ?? 0;
    if (delay < 0 || delay > Number(rules.maximumTransferDelayTurns || 365) || Math.floor(delay) !== delay)
      return { ok: false, code: 'PAYMENT_DELAY_OUT_OF_RANGE' };
    const quote = quoteTransfer(input);
    if (!quote.ok) return quote;
    const sourceBook = ensureCountry(from), destBook = ensureCountry(to);
    const sourceBalance = num(availableBalance(from, quote.fromCode, key));
    if (sourceBalance === null || sourceBalance + 1e-8 < quote.amount) {
      const sourceUsd = readTreasuryUsd(from);
      return { ok: false, code: 'INSUFFICIENT_CURRENCY_ACCOUNT_BALANCE',
        available: sourceBalance, requested: quote.amount,
        treasuryAvailableUsd: sourceUsd, note: 'Fund this currency account from a conversion or recorded receipt first.' };
    }
    if (delay > 0 && !internal) {
      if (!key) return { ok: false, code: 'IDEMPOTENCY_KEY_REQUIRED_FOR_DELAYED_PAYMENT' };
      const held = addHold(from, key, quote.usdNotional, {
        destinationCountryCode: profileId(to), fromCurrencyCode: quote.fromCode,
        toCurrencyCode: quote.toCode, amount: quote.amount, amountTarget: quote.amountTarget,
        feeUsd: quote.feeUsd, feeBps: quote.feeBps, paymentDelayTurns: delay,
        quoteSource: quote.quoteSource, quoteTurn: quote.quoteTurn, reference: String(input.reference || '').slice(0, 160),
        category: String(input.category || 'INTERNATIONAL_TRANSFER')
      });
      if (!held.ok) return held;
      held.row.dueTurn = turn() + delay;
      held.row.status = 'PENDING';
      bankingState(true).pendingTransfers[key] = held.row;
      bankingState(true).pendingEscrowUsd = (num(bankingState(true).pendingEscrowUsd) || 0) + quote.usdNotional;
      addGlobalLedger({
        transactionId: key, idempotencyKey: key, type: 'CROSS_BORDER_TRANSFER',
        status: 'PENDING', sourceCountryCode: profileId(from), destinationCountryCode: profileId(to),
        fromCurrencyCode: quote.fromCode, toCurrencyCode: quote.toCode,
        amount: quote.amount, amountTarget: quote.amountTarget, amountUsd: quote.usdNotional,
        feeUsd: quote.feeUsd, dueTurn: held.row.dueTurn, paymentDelayTurns: delay,
        reference: String(input.reference || '').slice(0, 160), quoteSource: quote.quoteSource
      });
      return { ok: true, pending: true, code: 'PAYMENT_SCHEDULED', transactionId: key, dueTurn: held.row.dueTurn, quote };
    }
    return settleImmediateTransfer(input, quote, from, to, key, internal);
  }
  function settleImmediateTransfer(input, quote, from, to, key, internal) {
    const bank = bankingState(true), sourceBook = ensureCountry(from), destBook = ensureCountry(to);
    const sourceAcct = ensureAccount(from, quote.fromCode), destAcct = ensureAccount(to, quote.toCode);
    if (!sourceAcct || !destAcct) return { ok: false, code: 'BANK_ACCOUNT_UNAVAILABLE' };
    const sourceAvailable = availableBalance(from, quote.fromCode, input.idempotencyKey || input.transactionId);
    if (sourceAvailable === null || sourceAvailable + 1e-8 < quote.amount)
      return { ok: false, code: 'INSUFFICIENT_CURRENCY_ACCOUNT_BALANCE', available: sourceAvailable };
    const fromOriginal = num(sourceAcct.balance) || 0, toOriginal = num(destAcct.balance) || 0;
    const sourceCash = readTreasuryUsd(from), destCash = readTreasuryUsd(to);
    if (sourceCash === null || destCash === null) return { ok: false, code: 'TREASURY_UNAVAILABLE' };
    const sameCountry = profileId(from) === profileId(to);
    const nextSourceCash = sameCountry ? sourceCash - quote.feeUsd : sourceCash - quote.usdNotional;
    const nextDestCash = sameCountry ? nextSourceCash : destCash + quote.usdNotional - quote.feeUsd;
    if (nextSourceCash < -1e-8) return { ok: false, code: 'INSUFFICIENT_TREASURY' };
    if (key && existingTransaction(key)?.status === 'SETTLED')
      return { ok: true, duplicate: true, transactionId: key };
    sourceAcct.balance = Math.max(0, fromOriginal - quote.amount);
    destAcct.balance = toOriginal + quote.amountTarget;
    sourceAcct.lastUpdatedTurn = destAcct.lastUpdatedTurn = turn();
    sourceAcct.revision = (num(sourceAcct.revision) || 0) + 1;
    destAcct.revision = (num(destAcct.revision) || 0) + 1;
    const sourceW = writeTreasuryUsd(from, nextSourceCash, 'GOVERNMENT_BANKING_TRANSFER');
    if (!sourceW.ok) { sourceAcct.balance = fromOriginal; destAcct.balance = toOriginal; return sourceW; }
    if (!sameCountry) {
      const destW = writeTreasuryUsd(to, nextDestCash, 'GOVERNMENT_BANKING_TRANSFER');
      if (!destW.ok) {
        sourceAcct.balance = fromOriginal; destAcct.balance = toOriginal;
        writeTreasuryUsd(from, sourceCash, 'GOVERNMENT_BANKING_ROLLBACK'); return destW;
      }
    }
    const id = key || nextId('GB-XFER');
    const wasPending = !!bank.pendingTransfers[id];
    const row = addGlobalLedger({
      transactionId: id, idempotencyKey: key || null, type: 'CROSS_BORDER_TRANSFER',
      status: 'SETTLED', sourceCountryCode: profileId(from), sourceCountryName: from.name,
      destinationCountryCode: profileId(to), destinationCountryName: to.name,
      fromCurrencyCode: quote.fromCode, toCurrencyCode: quote.toCode,
      amount: quote.amount, amountTarget: quote.amountTarget,
      amountUsd: quote.usdNotional, feeUsd: quote.feeUsd, feeTarget: quote.feeTarget,
      crossRate: quote.crossRate, settlementRoute: quote.route, quoteSource: quote.quoteSource,
      reference: String(input.reference || '').slice(0, 160), settledTurn: turn(),
      counterpartyRisk: quote.counterpartyRisk, authority: internal ? 'OMEGA_INTERNAL_SETTLEMENT' : 'PLAYER_AUTHORIZED'
    });
    appendAccountLedger(from, {
      transactionId: id, type: 'TRANSFER_DEBIT', direction: 'DEBIT',
      currencyCode: quote.fromCode, amount: quote.amount, amountUsd: quote.usdNotional,
      counterpartyCountryCode: profileId(to), reference: row.reference, category: row.type
    });
    appendAccountLedger(to, {
      transactionId: id, type: 'TRANSFER_CREDIT', direction: 'CREDIT',
      currencyCode: quote.toCode, amount: quote.amountTarget,
      amountUsd: quote.usdNotional - quote.feeUsd, counterpartyCountryCode: profileId(from),
      reference: row.reference, category: row.type
    });
    if (wasPending) {
      const pendingRow = bank.pendingTransfers[id];
      bank.pendingEscrowUsd = Math.max(0, (num(bank.pendingEscrowUsd) || 0) - (num(pendingRow && pendingRow.amountUsd) || quote.usdNotional));
      delete bank.pendingTransfers[id];
    }
    bank.settledVolumeUsd = (num(bank.settledVolumeUsd) || 0) + quote.usdNotional;
    bank.feeRevenueUsd = (num(bank.feeRevenueUsd) || 0) + quote.feeUsd;
    bank.fxClearingHouse.settledVolumeUsd = bank.settledVolumeUsd;
    bank.fxClearingHouse.feeRevenueUsd = bank.feeRevenueUsd;
    bank.fxClearingHouse.transactionCount = (num(bank.fxClearingHouse.transactionCount) || 0) + 1;
    bank.fxClearingHouse.lastSettlement = clone(row);
    sourceBook.lastTreasuryUsd = nextSourceCash; sourceBook.lastReconciliationTurn = turn();
    destBook.lastTreasuryUsd = nextDestCash; destBook.lastReconciliationTurn = turn();
    emitLedgerEvent('OMEGA_GOVERNMENT_BANKING_TRANSFER_SETTLED', {
      transactionId: id, sourceCountryCode: profileId(from), destinationCountryCode: profileId(to),
      fromCurrencyCode: quote.fromCode, toCurrencyCode: quote.toCode,
      amount: quote.amount, amountTarget: quote.amountTarget, amountUsd: quote.usdNotional,
      feeUsd: quote.feeUsd, settledTurn: turn()
    });
    return { ok: true, transactionId: id, transaction: clone(row), quote: quote };
  }

  function convert(input) {
    const player = playerProfile();
    const country = resolveProfile(input && (input.countryId || input.countryCode)) || player;
    if (!player || !country || profileId(country) !== profileId(player))
      return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION' };
    const from = String(input.fromCurrencyCode || input.fromCode || '').toUpperCase();
    const to = String(input.toCurrencyCode || input.toCode || '').toUpperCase();
    if (from === to) return { ok: false, code: 'SAME_CURRENCY_CONVERSION' };
    const result = settleTransfer({
      sourceCountryId: country.iso3 || country.countryCode,
      destinationCountryId: country.iso3 || country.countryCode,
      amount: input.amount, fromCurrencyCode: from, toCurrencyCode: to,
      paymentDelayTurns: 0, idempotencyKey: input.idempotencyKey || nextId('GB-CNV'),
      reference: input.reference || 'FX conversion',
      category: 'CURRENCY_CONVERSION'
    }, true);
    if (result.ok) {
      result.mode = 'SIMULATION';
      const q = result.quote || {};
      result.fromCode = q.fromCode || from;
      result.toCode = q.toCode || to;
      result.amount = num(input.amount);
      result.amountTarget = q.amountTarget;
      result.grossTarget = q.amountGrossTarget;
      result.crossRate = q.crossRate;
      result.feeUsd = q.feeUsd;
      result.feeTarget = q.feeTarget;
      result.usdNotional = q.usdNotional;
      result.route = q.route;
    }
    return result;
  }
  function tradeExposure(country) {
    const bank = bankingState(true), id = profileId(country);
    const entries = (bank.ledger || []).filter(row => row.type === 'TRADE_SETTLEMENT' && row.buyerCountryCode === id);
    return entries.reduce((sum, row) => sum + (num(row.buyerDebitUsd) || 0), 0);
  }
  function prepareTradeSettlement(input) {
    input = obj(input) ? input : {};
    if (input.authorization !== 'OMEGA_GLOBAL_TRADE')
      return { ok: false, code: 'TRADE_AUTHORIZATION_REQUIRED' };
    const buyer = resolveProfile(input.buyerCountryId), seller = resolveProfile(input.sellerCountryId);
    if (!buyer || !seller || profileId(buyer) === profileId(seller)) return { ok: false, code: 'TRADE_COUNTERPARTY_INVALID' };
    const id = String(input.settlementId || '').trim();
    const requestId = String(input.requestId || '').trim();
    if (!id || !requestId) return { ok: false, code: 'TRADE_ID_REQUIRED' };
    const bank = bankingState(true);
    const done = existingTransaction(id);
    if (done && done.status === 'SETTLED') {
      const priorRow = done.result || done;
      const samePayload = String(priorRow.type || '') === 'TRADE_SETTLEMENT'
        && norm(priorRow.buyerCountryCode) === profileId(buyer)
        && norm(priorRow.sellerCountryCode) === profileId(seller)
        && (!input.requestId || !priorRow.requestId || String(priorRow.requestId) === String(requestId))
        && (!input.resourceId || String(priorRow.resourceId || '') === String(input.resourceId))
        && (!input.buyerCurrency || String(priorRow.buyerCurrencyCode || '').toUpperCase() === String(input.buyerCurrency).toUpperCase())
        && (!input.sellerCurrency || String(priorRow.sellerCurrencyCode || '').toUpperCase() === String(input.sellerCurrency).toUpperCase())
        && (!input.currencyAgreementId || String(priorRow.currencyAgreementId || '') === String(input.currencyAgreementId))
        && (num(input.sellerTotal) === null || Math.abs((num(priorRow.sellerTotalLocal) || 0) - num(input.sellerTotal)) < 1e-8);
      if (!samePayload) return { ok: false, code: 'SETTLEMENT_ID_PAYLOAD_MISMATCH', settlementId: id };
      return { ok: true, duplicate: true, settlementId: id, transaction: clone(done.result || done) };
    }
    if (done && ['CANCELLED','FAILED','COMPENSATED','REVERSED'].includes(String(done.status || '').toUpperCase()))
      return { ok: false, code: 'SETTLEMENT_ID_FINALIZED', settlementId: id, status: done.status };
    let pending = bank.pendingTradeSettlements[id];
    const delay = pending ? num(pending.paymentDelayTurns) || 0
      : num(input.paymentDelayTurns) ?? num(ensurePolicy(buyer).defaultPaymentDelayTurns) ?? 0;
    if (delay < 0 || delay > Number(rules.maximumTransferDelayTurns || 365) || Math.floor(delay) !== delay)
      return { ok: false, code: 'PAYMENT_DELAY_OUT_OF_RANGE' };
    const sanctions = ensureNoSanction(buyer, seller, 'TRADE_SETTLEMENT');
    if (!sanctions.allowed) return { ok: false, code: sanctions.reason };
    const buyerCode = String(input.buyerCurrency || 'USD').toUpperCase();
    const sellerCode = String(input.sellerCurrency || 'USD').toUpperCase();
    const currencyAgreementId = String(input.currencyAgreementId || '').trim();
    let rb = null, rs = null;
    if (currencyAgreementId) {
      const bilateral = g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1;
      let agreement = null;
      try { agreement = bilateral && typeof bilateral.resolveCurrencyAgreement === 'function'
        ? bilateral.resolveCurrencyAgreement(profileId(buyer), profileId(seller), currencyAgreementId) : null; } catch (_) {}
      if (!agreement) return { ok: false, code: 'BILATERAL_CURRENCY_AGREEMENT_NOT_ACTIVE', currencyAgreementId };
      if (String(agreement.buyerCurrencyCode || '').toUpperCase() !== buyerCode ||
          String(agreement.sellerCurrencyCode || '').toUpperCase() !== sellerCode)
        return { ok: false, code: 'BILATERAL_CURRENCY_AGREEMENT_CURRENCY_MISMATCH', currencyAgreementId };
      rb = num(agreement.buyerRateLocalPerUsd);
      rs = num(agreement.sellerRateLocalPerUsd);
      const suppliedBuyerRate = num(input.buyerRateLocalPerUsd), suppliedSellerRate = num(input.sellerRateLocalPerUsd);
      if (rb === null || rb <= 0 || rs === null || rs <= 0 ||
          suppliedBuyerRate === null || Math.abs(suppliedBuyerRate - rb) > 1e-10 ||
          suppliedSellerRate === null || Math.abs(suppliedSellerRate - rs) > 1e-10)
        return { ok: false, code: 'BILATERAL_CURRENCY_AGREEMENT_RATE_MISMATCH', currencyAgreementId };
    } else {
      if (buyerCode !== 'USD' || sellerCode !== 'USD')
        return { ok: false, code: 'USD_DEFAULT_REQUIRES_BILATERAL_CURRENCY_AGREEMENT', buyerCode, sellerCode };
      rb = 1;
      rs = 1;
    }
    if (rb === null || rs === null) return { ok: false, code: 'TRADE_FX_RATE_UNAVAILABLE', buyerCode, sellerCode };
    const sellerLocal = num(input.sellerTotal);
    const providedBuyerLocal = num(input.buyerTotal);
    if (sellerLocal === null || sellerLocal < 0 || providedBuyerLocal === null || providedBuyerLocal < 0)
      return { ok: false, code: 'TRADE_VALUE_INVALID' };
    const sellerUsd = sellerLocal / rs;
    const buyerLocal = sellerLocal * rb / rs;
    const tariffPct = clamp(num(input.importTariffPct) ?? num(ensurePolicy(buyer).importTariffPct) ?? Number(rules.defaultImportTariffPct || 0), 0, Number(rules.maximumImportTariffPct || 80));
    const tariffLocal = buyerLocal * tariffPct / 100;
    const buyerGrossLocal = buyerLocal + tariffLocal;
    const tariffUsd = tariffLocal / rb;
    const buyerDebitUsd = buyerGrossLocal / rb;
    const risk = riskScore(seller);
    const buyerBook = ensureCountry(buyer), sellerBook = ensureCountry(seller);
    const buyerCash = readTreasuryUsd(buyer);
    if (buyerCash === null) return { ok: false, code: 'BUYER_TREASURY_UNAVAILABLE' };
    const freeUsd = buyerCash - heldUsd(profileId(buyer), id);
    if (buyerDebitUsd > freeUsd + 1e-8) return { ok: false, code: 'INSUFFICIENT_TREASURY', availableUsd: Math.max(0, freeUsd), requiredUsd: buyerDebitUsd };
    const buyerPolicy = ensurePolicy(buyer);
    const sellerPolicy = ensurePolicy(seller);
    // Capture any Treasury activity posted by Finance (tax receipts, payroll or other ministries).
    // The account ledger is reconciled before trade snapshots are frozen.
    const buyerReconciliation = reconcileCountry(buyer);
    const sellerReconciliation = reconcileCountry(seller);
    if (!buyerReconciliation.ok) return { ok: false, code: 'BUYER_BANK_RECONCILIATION_FAILED', detail: buyerReconciliation };
    if (!sellerReconciliation.ok) return { ok: false, code: 'SELLER_BANK_RECONCILIATION_FAILED', detail: sellerReconciliation };
    const limits = checkTransferLimits(buyer, seller, sellerUsd);
    if (!limits.ok) {
      // Trade exposure uses the larger of the explicitly configured correspondent limit and the
      // country-specific modelled single-trade allowance. Missing limit input stays a game-rule default.
      if (limits.code !== 'COUNTERPARTY_RISK_LIMIT_EXCEEDED') return limits;
    }
    const maxTradeUsd = (num(currentMacro(buyer).gdpUsd) || 0) * (num(buyerPolicy.maximumTransferPctOfGDP) ?? Number(rules.maximumSingleTransferPctOfGDP || 2)) / 100;
    if (maxTradeUsd > 0 && sellerUsd > maxTradeUsd) return { ok: false, code: 'TRADE_SINGLE_TRANSACTION_LIMIT', maxTradeUsd, sellerUsd };
    const priorEscrowUsd = pending && pending.status === 'PENDING' ? (num(pending.buyerDebitUsd) || 0) : 0;
    const requestRow = pending || {
      settlementId: id, requestId, buyerCountryCode: profileId(buyer), sellerCountryCode: profileId(seller),
      buyerCurrencyCode: buyerCode, sellerCurrencyCode: sellerCode, currencyAgreementId: currencyAgreementId || null,
      resourceId: input.resourceId || null,
      sellerTotalLocal: sellerLocal, buyerTotalLocal: buyerLocal,
      buyerDebitLocal: buyerGrossLocal, sellerCreditLocal: sellerLocal,
      buyerDebitUsd: buyerDebitUsd, sellerCreditUsd: sellerUsd, tariffLocal, tariffUsd,
      importTariffPct: tariffPct, counterpartyRisk: risk, amountUsd: sellerUsd,
      buyerTreasuryBeforeUsd: buyerCash, sellerTreasuryBeforeUsd: readTreasuryUsd(seller),
      buyerRateLocalPerUsd: rb, sellerRateLocalPerUsd: rs,
      paymentDelayTurns: delay, dueTurn: turn() + delay,
      createdTurn: turn(), status: delay > 0 ? 'PENDING' : 'READY',
      quoteSource: 'OMEGA_SIMULATION', referenceRateDate: bankingState(true).fxMarket && bankingState(true).fxMarket.referenceRateDate || null,
      quoteTurn: turn()
    };
    bank.pendingTradeSettlements[id] = requestRow;
    if (!pending && delay > 0) {
      bank.pendingEscrowUsd = (num(bank.pendingEscrowUsd) || 0) + buyerDebitUsd;
      buyerBook.reservedUsd = heldUsd(profileId(buyer));
    }
    if (delay > 0 && turn() < num(requestRow.dueTurn)) {
      emitLedgerEvent('OMEGA_GOVERNMENT_BANKING_TRADE_PAYMENT_DELAYED', {
        settlementId: id, requestId, buyerCountryCode: profileId(buyer),
        sellerCountryCode: profileId(seller), amountUsd: buyerDebitUsd, dueTurn: requestRow.dueTurn
      });
      return { ok: false, waiting: true, code: 'PAYMENT_DELAYED', dueTurn: requestRow.dueTurn, settlementId: id };
    }
    if (priorEscrowUsd > 0) bank.pendingEscrowUsd = Math.max(0, (num(bank.pendingEscrowUsd) || 0) - priorEscrowUsd + buyerDebitUsd);
    Object.assign(requestRow, {
      sellerTotalLocal: sellerLocal, buyerTotalLocal: buyerLocal, buyerDebitLocal: buyerGrossLocal,
      sellerCreditLocal: sellerLocal, buyerDebitUsd: buyerDebitUsd, sellerCreditUsd: sellerUsd,
      tariffLocal: tariffLocal, tariffUsd: tariffUsd, importTariffPct: tariffPct,
      counterpartyRisk: risk, buyerTreasuryBeforeUsd: buyerCash,
      sellerTreasuryBeforeUsd: readTreasuryUsd(seller), buyerRateLocalPerUsd: rb,
      sellerRateLocalPerUsd: rs, currencyAgreementId: currencyAgreementId || null, quoteTurn: turn()
    });
    requestRow.status = 'READY';
    bank.pendingTradeSettlements[id] = requestRow;
    bank.inFlightSettlements[id] = {
      settlementId: id, buyerCountryCode: profileId(buyer), sellerCountryCode: profileId(seller),
      startedTurn: turn(), buyerTreasuryBeforeUsd: buyerCash,
      sellerTreasuryBeforeUsd: readTreasuryUsd(seller), status: 'PREPARED'
    };
    return { ok: true, settlementId: id, buyerCurrency: buyerCode, sellerCurrency: sellerCode,
      buyerTotalLocal: buyerLocal, buyerGrossLocal, sellerTotalLocal: sellerLocal,
      buyerDebitUsd, sellerCreditUsd: sellerUsd, tariffPct, tariffLocal, tariffUsd,
      buyerRateLocalPerUsd: rb, sellerRateLocalPerUsd: rs, counterpartyRisk: risk, paymentDelayTurns: delay,
      quoteSource: requestRow.quoteSource, buyerTreasuryBeforeUsd: requestRow.buyerTreasuryBeforeUsd,
      sellerTreasuryBeforeUsd: requestRow.sellerTreasuryBeforeUsd };
  }
  function commitTradeSettlement(input) {
    input = obj(input) ? input : {};
    const id = String(input.settlementId || '').trim();
    const existing = existingTransaction(id);
    if (existing && existing.status === 'SETTLED')
      return { ok: true, duplicate: true, transactionId: id, transaction: clone(existing.result || existing) };
    const bank = bankingState(true), quote = bank.pendingTradeSettlements[id];
    if (!quote || quote.status !== 'READY') return { ok: false, code: 'TRADE_SETTLEMENT_NOT_PREPARED' };
    const buyer = resolveProfile(quote.buyerCountryCode), seller = resolveProfile(quote.sellerCountryCode);
    if (!buyer || !seller) return { ok: false, code: 'TRADE_COUNTERPARTY_INVALID' };
    const buyerBook = ensureCountry(buyer), sellerBook = ensureCountry(seller);
    const buyerCurrency = quote.buyerCurrencyCode, sellerCurrency = quote.sellerCurrencyCode;
    const buyerGrossLocal = num(quote.buyerDebitLocal), tariffLocal = num(quote.tariffLocal) || 0;
    const sellerLocal = num(quote.sellerCreditLocal), sellerUsd = num(quote.sellerCreditUsd);
    const buyerGrossUsd = num(quote.buyerDebitUsd), tariffUsd = num(quote.tariffUsd) || 0;
    if (buyerGrossLocal === null || sellerLocal === null || sellerUsd === null || buyerGrossUsd === null)
      return { ok: false, code: 'TRADE_SETTLEMENT_QUOTE_CORRUPT' };
    const bAcct = ensureAccount(buyer, USD), bLocal = ensureAccount(buyer, buyerCurrency);
    const sAcct = ensureAccount(seller, sellerCurrency);
    if (!bAcct || !bLocal || !sAcct) return { ok: false, code: 'TRADE_BANK_ACCOUNT_UNAVAILABLE' };
    const bUsdBefore = num(bAcct.balance) || 0, bLocalBefore = num(bLocal.balance) || 0;
    const sLocalBefore = num(sAcct.balance) || 0;
    const buyerSourceCash = readTreasuryUsd(buyer), sellerSourceCash = readTreasuryUsd(seller);
    if (buyerSourceCash === null || sellerSourceCash === null) return { ok: false, code: 'TRADE_TREASURY_UNAVAILABLE' };
    const buyerBeforeUsd = num(quote.buyerTreasuryBeforeUsd), sellerBeforeUsd = num(quote.sellerTreasuryBeforeUsd);
    if (buyerBeforeUsd === null || sellerBeforeUsd === null) return { ok: false, code: 'TRADE_TREASURY_SNAPSHOT_MISSING' };
    const buyerNextUsd = buyerBeforeUsd - sellerUsd;
    const sellerNextUsd = sellerBeforeUsd + sellerUsd;
    if (buyerNextUsd < -1e-8) return { ok: false, code: 'BUYER_TREASURY_NEGATIVE' };
    if (Math.abs(buyerSourceCash - buyerNextUsd) > 0.05 || Math.abs(sellerSourceCash - sellerNextUsd) > 0.05)
      return { ok: false, code: 'TRADE_TREASURY_DELTA_MISMATCH',
        buyerExpectedUsd: buyerNextUsd, buyerActualUsd: buyerSourceCash,
        sellerExpectedUsd: sellerNextUsd, sellerActualUsd: sellerSourceCash };
    const buyerNextLocal = bLocalBefore + tariffLocal;
    const sellerNextLocal = sLocalBefore + sellerLocal;
    const buyerRate = rate(buyerCurrency, 'SIMULATION'), sellerRate = rate(sellerCurrency, 'SIMULATION');
    if (buyerRate === null || sellerRate === null) return { ok: false, code: 'TRADE_FX_RATE_UNAVAILABLE' };
    const buyerPortfolioBeforeUsd = countryBookValueUsd(buyer), sellerPortfolioBeforeUsd = countryBookValueUsd(seller);
    if (buyerPortfolioBeforeUsd === null || sellerPortfolioBeforeUsd === null) return { ok: false, code: 'TRADE_PORTFOLIO_VALUATION_UNAVAILABLE' };
    const buyerAccountsAfterUsd = buyerPortfolioBeforeUsd - buyerGrossUsd + tariffUsd;
    const sellerAccountsAfterUsd = sellerPortfolioBeforeUsd + sellerUsd;
    if (Math.abs(buyerAccountsAfterUsd - buyerNextUsd) > 0.05 || Math.abs(sellerAccountsAfterUsd - sellerNextUsd) > 0.05)
      return { ok: false, code: 'TRADE_CLEARING_BALANCE_MISMATCH',
        buyerBeforeUsd: buyerPortfolioBeforeUsd, buyerAfterUsd: buyerAccountsAfterUsd, buyerTreasuryAfterUsd: buyerNextUsd,
        sellerBeforeUsd: sellerPortfolioBeforeUsd, sellerAfterUsd: sellerAccountsAfterUsd, sellerTreasuryAfterUsd: sellerNextUsd };
    const buyerLocalHasCash = bLocalBefore + 1e-8 >= buyerGrossLocal;
    let buyerPaymentCurrency = USD, buyerPaymentAmount = buyerGrossUsd;
    if (buyerLocalHasCash) {
      buyerPaymentCurrency = buyerCurrency; buyerPaymentAmount = buyerGrossLocal;
      bLocal.balance = Math.max(0, bLocalBefore - buyerGrossLocal + tariffLocal);
      bLocal.revision = (num(bLocal.revision) || 0) + 1; bLocal.lastUpdatedTurn = turn();
    } else {
      if (bUsdBefore + 1e-8 < buyerGrossUsd)
        return { ok: false, code: 'BUYER_USD_CLEARING_LIQUIDITY_INSUFFICIENT', availableUsd: bUsdBefore, requiredUsd: buyerGrossUsd };
      bAcct.balance = Math.max(0, bUsdBefore - buyerGrossUsd);
      bAcct.revision = (num(bAcct.revision) || 0) + 1; bAcct.lastUpdatedTurn = turn();
      bLocal.balance = bLocalBefore + tariffLocal;
      bLocal.revision = (num(bLocal.revision) || 0) + 1; bLocal.lastUpdatedTurn = turn();
    }
    sAcct.balance = sellerNextLocal;
    sAcct.revision = (num(sAcct.revision) || 0) + 1; sAcct.lastUpdatedTurn = turn();
    // Finance's debit/credit handlers own the authoritative USD Treasury cash movement.
    // The sub-ledger therefore records matching values and never re-applies the cash delta here.
    buyerBook.lastTreasuryUsd = buyerNextUsd; sellerBook.lastTreasuryUsd = sellerNextUsd;
    buyerBook.lastReconciliationTurn = sellerBook.lastReconciliationTurn = turn();
    appendAccountMovements(buyer, [
      { type: 'TRADE_PAYMENT', direction: 'DEBIT', currencyCode: buyerPaymentCurrency, amount: buyerPaymentAmount, amountUsd: buyerGrossUsd, counterpartyCountryCode: profileId(seller), category: 'IMPORT_PAYMENT' },
      { type: 'IMPORT_TARIFF_REVENUE', direction: 'CREDIT', currencyCode: buyerCurrency, amount: tariffLocal, amountUsd: tariffUsd, counterpartyCountryCode: profileId(seller), category: 'CUSTOMS_DUTY' }
    ], { transactionId: id, authority: 'OMEGA_GLOBAL_TRADE' });
    appendAccountMovements(seller, [
      { type: 'TRADE_RECEIPT', direction: 'CREDIT', currencyCode: sellerCurrency, amount: sellerLocal, amountUsd: sellerUsd, counterpartyCountryCode: profileId(buyer), category: 'EXPORT_RECEIPT' }
    ], { transactionId: id, authority: 'OMEGA_GLOBAL_TRADE' });
    const row = addGlobalLedger({
      transactionId: id, idempotencyKey: id, type: 'TRADE_SETTLEMENT', status: 'SETTLED',
      buyerCountryCode: profileId(buyer), sellerCountryCode: profileId(seller), resourceId: quote.resourceId,
      sellerTotalLocal: sellerLocal, buyerTotalLocal: quote.buyerTotalLocal, buyerDebitLocal: buyerGrossLocal,
      buyerCurrencyCode: buyerCurrency, sellerCurrencyCode: sellerCurrency,
      buyerDebitUsd: buyerGrossUsd, sellerCreditUsd: sellerUsd, tariffPct: quote.importTariffPct,
      tariffLocal: tariffLocal, tariffUsd: tariffUsd, paymentDelayTurns: quote.paymentDelayTurns,
      dueTurn: quote.dueTurn, settledTurn: turn(), counterpartyRisk: clone(quote.counterpartyRisk),
      requestId: quote.requestId || input.requestId || null,
      batchTransfers: Array.isArray(input.batchTransfers) ? clone(input.batchTransfers) : [],
      createdBatchIds: Array.isArray(input.createdBatchIds) ? clone(input.createdBatchIds) : [],
      sourceBatchIds: Array.isArray(input.sourceBatchIds) ? clone(input.sourceBatchIds) : [],
      quoteSource: quote.quoteSource, referenceRateDate: quote.referenceRateDate, source: 'GOVERNMENT_BANKING'
    });
    bank.settledVolumeUsd = (num(bank.settledVolumeUsd) || 0) + sellerUsd;
    bank.feeRevenueUsd = num(bank.feeRevenueUsd) || 0;
    bank.fxClearingHouse.settledVolumeUsd = bank.settledVolumeUsd;
    bank.fxClearingHouse.feeRevenueUsd = bank.feeRevenueUsd;
    bank.fxClearingHouse.transactionCount = (num(bank.fxClearingHouse.transactionCount) || 0) + 1;
    bank.fxClearingHouse.lastSettlement = clone(row);
    quote.status = 'SETTLED'; quote.settledTurn = turn();
    if (Number(quote.paymentDelayTurns) > 0)
      bank.pendingEscrowUsd = Math.max(0, (num(bank.pendingEscrowUsd) || 0) - (num(quote.buyerDebitUsd) || 0));
    delete bank.pendingTradeSettlements[id];
    delete bank.inFlightSettlements[id];
    emitLedgerEvent('OMEGA_GOVERNMENT_BANKING_TRADE_SETTLED', {
      transactionId: id, buyerCountryCode: profileId(buyer), sellerCountryCode: profileId(seller),
      resourceId: quote.resourceId, sellerTotalLocal: sellerLocal, buyerDebitUsd: buyerGrossUsd,
      tariffUsd: tariffUsd, settledTurn: turn()
    });
    return { ok: true, transactionId: id, transaction: clone(row) };
  }
  function cancelTradeSettlement(settlementId, reason) {
    const bank = bankingState(true), id = String(settlementId || '');
    const row = bank.pendingTradeSettlements[id];
    if (!row) { delete bank.inFlightSettlements[id]; return { ok: true, missing: true }; }
    if (row.status === 'SETTLED') return { ok: false, code: 'TRADE_ALREADY_SETTLED' };
    if (Number(row.paymentDelayTurns) > 0)
      bank.pendingEscrowUsd = Math.max(0, (num(bank.pendingEscrowUsd) || 0) - (num(row.buyerDebitUsd) || 0));
    delete bank.pendingTradeSettlements[id];
    delete bank.inFlightSettlements[id];
    if (row.buyerCountryCode) {
      const book = bank.accountsByCountry[normalizeCountryCode(row.buyerCountryCode)];
      if (book) book.reservedUsd = heldUsd(row.buyerCountryCode);
    }
    addGlobalLedger({ transactionId: id, idempotencyKey: id, type: 'TRADE_SETTLEMENT', status: 'CANCELLED', reason: reason || 'SETTLEMENT_ABORTED', cancelledTurn: turn() });
    return { ok: true, transactionId: id, reason: reason || 'SETTLEMENT_ABORTED' };
  }
  function normalizeCountryCode(v) { return norm(v); }
  function getReservedTreasuryUsd(countryCode, exceptId) { return heldUsd(countryCode, exceptId); }
  function accountSummary(countryValue) {
    const profile = resolveProfile(countryValue) || playerProfile();
    if (!profile) return null;
    const book = ensureCountry(profile);
    const accounts = Object.values(book.accounts || {}).map(a => {
      const r = rate(a.currencyCode, 'SIMULATION');
      return {
        currencyCode: a.currencyCode, currencyName: a.currencyName, balance: num(a.balance) || 0,
        availableBalance: availableBalance(profile, a.currencyCode),
        usdValue: r === null ? null : (num(a.balance) || 0) / r,
        source: a.source, revision: a.revision, lastUpdatedTurn: a.lastUpdatedTurn
      };
    }).sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
    return {
      countryCode: profileId(profile), countryName: profile.name, homeCurrencyCode: book.homeCurrencyCode,
      treasuryBalanceUsd: readTreasuryUsd(profile), accountPortfolioUsd: countryBookValueUsd(profile),
      heldTreasuryUsd: heldUsd(profileId(profile)), availableTreasuryUsd: Math.max(0, (readTreasuryUsd(profile) || 0) - heldUsd(profileId(profile))),
      integrity: book.integrity, openingSource: book.openingSource, accounts: accounts,
      ledger: (book.ledger || []).slice(-16).reverse()
    };
  }
  function updateFxReference(metadata) {
    const bank = bankingState(true);
    const md = metadata || {};
    bank.fxMarket = Object.assign({}, bank.fxMarket || {}, {
      provider: md.provider || 'UNKNOWN', referenceRateDate: md.date || md.referenceRateDate || null,
      referenceStatus: md.status || 'UNKNOWN', updatedTurn: turn()
    });
  }
  function reconcileAll(options) {
    const rows = [];
    for (const p of profiles) {
      try {
        const result = reconcileCountry(p, options || {});
        rows.push({ countryCode: profileId(p), ok: !!result.ok, changed: !!result.changed, code: result.code || null, gapUsd: result.gapUsd });
      } catch (error) {
        rows.push({ countryCode: profileId(p), ok: false, code: String(error && error.message || error) });
      }
    }
    return rows;
  }
  function processPendingTransfers() {
    const bank = bankingState(true);
    const rows = Object.values(bank.pendingTransfers || {});
    const out = [];
    for (const row of rows) {
      if (row.status !== 'PENDING' || turn() < (num(row.dueTurn) || 0)) continue;
      const input = {
        sourceCountryId: row.sourceCountryCode, destinationCountryId: row.destinationCountryCode,
        fromCurrencyCode: row.fromCurrencyCode, toCurrencyCode: row.toCurrencyCode,
        amount: row.amount, idempotencyKey: row.transactionId, paymentDelayTurns: 0,
        reference: row.reference, category: row.category
      };
      const result = settleTransfer(input, true);
      if (!result.ok) {
        bank.pendingTransfers[row.transactionId] = row;
        out.push({ transactionId: row.transactionId, ok: false, code: result.code });
      } else out.push({ transactionId: row.transactionId, ok: true });
    }
    return out;
  }
  function setRiskProfile(input) {
    input = obj(input) ? input : {};
    const player = playerProfile(), target = resolveProfile(input.countryId) || player;
    if (!player || !target || profileId(player) !== profileId(target)) return { ok: false, code: 'PLAYER_COUNTRY_SCOPE_VIOLATION' };
    const confidence = num(input.confidenceIndex);
    if (confidence === null || confidence < 0 || confidence > 100) return { ok: false, code: 'CONFIDENCE_INDEX_OUT_OF_RANGE' };
    const bank = bankingState(true);
    bank.riskRegister[profileId(target)] = {
      confidenceIndex: confidence, source: 'PLAYER_MODEL_INPUT',
      updatedTurn: turn(), notes: String(input.notes || '').slice(0, 160)
    };
    emitLedgerEvent('OMEGA_GOVERNMENT_BANKING_RISK_UPDATED', { countryCode: profileId(target), confidenceIndex: confidence });
    return { ok: true, code: 'RISK_PROFILE_UPDATED' };
  }


  const YEAR_MS = 365 * DAY_MS;
  const INSTITUTION_CATALOG = Object.freeze([
    { id:'IMF', name:'International Monetary Fund', kind:'MULTILATERAL_STABILITY_FUND', region:'Global',
      description:'Balance-of-payments support, stabilization and emergency financing.',
      simulationCapacityUsd:1500000000000, maxLoanPctGdp:2, defaultRatePct:3.0, defaultTermYears:5, defaultGraceYears:1,
      maximumTermYears:10, programs:[
        {id:'STAND_BY',label:'Stand-By Arrangement',purpose:'balance-of-payments'},
        {id:'EXTENDED_FUND',label:'Extended Fund Facility',purpose:'structural-reform'},
        {id:'RAPID_FINANCING',label:'Rapid Financing Instrument',purpose:'emergency'},
        {id:'RESILIENCE',label:'Resilience & Sustainability Facility',purpose:'climate-resilience'},
        {id:'PRGT_CONCESSIONAL',label:'Poverty Reduction and Growth Trust (eligible low-income members)',purpose:'concessional-development'}
      ] },
    { id:'WORLD_BANK', name:'World Bank Group', kind:'EXISTING_DEVELOPMENT_LENDING_ENGINE', region:'Global',
      description:'Development lending, country credit assessments and debt service are handled by the existing World Bank runtime.',
      usesExistingEngine:true, programs:[{id:'WORLD_BANK_DESK',label:'Open World Bank lending desk',purpose:'development'}] },
    { id:'EU', name:'European Union Financial Support', kind:'REGIONAL_MACRO_FINANCIAL_ASSISTANCE', region:'Europe and eligible partner countries',
      description:'EU macro-financial assistance and regional support instruments for eligible partner countries.',
      simulationCapacityUsd:300000000000, maxLoanPctGdp:1.5, defaultRatePct:2.0, defaultTermYears:7, defaultGraceYears:2,
      maximumTermYears:15, programs:[
        {id:'MFA',label:'Macro-Financial Assistance',purpose:'balance-of-payments'},
        {id:'MFA_EMERGENCY',label:'Emergency Stabilisation Support',purpose:'emergency'}
      ] },
    { id:'EU_MFA', name:'European Union — Macro-Financial Assistance (legacy alias)', kind:'REGIONAL_MACRO_FINANCIAL_ASSISTANCE', region:'Europe and eligible partner countries',
      description:'Compatibility entry for earlier saved application IDs; the EU is not a commercial bank.',
      simulationCapacityUsd:300000000000, maxLoanPctGdp:1.5, defaultRatePct:2.0, defaultTermYears:7, defaultGraceYears:2,
      maximumTermYears:15, programs:[{id:'MFA',label:'Macro-Financial Assistance',purpose:'balance-of-payments'}] },
    { id:'EIB', name:'European Investment Bank', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Europe and partner countries',
      description:'Infrastructure, climate, energy and long-term investment finance.',
      simulationCapacityUsd:500000000000, maxLoanPctGdp:2.5, defaultRatePct:2.8, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure Investment',purpose:'infrastructure'},
        {id:'CLIMATE',label:'Climate and Green Transition',purpose:'climate-resilience'},
        {id:'ENERGY',label:'Energy Systems',purpose:'energy'},
        {id:'PRIVATE_SECTOR',label:'Private-Sector Development',purpose:'private-sector'}
      ] },
    { id:'ADB', name:'Asian Development Bank', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Asia and the Pacific',
      description:'Regional infrastructure, energy, social development and disaster-response programmes.',
      simulationCapacityUsd:350000000000, maxLoanPctGdp:2.5, defaultRatePct:2.9, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure and Connectivity',purpose:'infrastructure'},
        {id:'ENERGY',label:'Energy Transition',purpose:'energy'},
        {id:'SOCIAL',label:'Social Development',purpose:'social-development'},
        {id:'DISASTER',label:'Disaster Response',purpose:'emergency'}
      ] },
    { id:'AFDB', name:'African Development Bank Group', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Africa',
      description:'African infrastructure, food security, regional integration and climate finance.',
      simulationCapacityUsd:150000000000, maxLoanPctGdp:2, defaultRatePct:3.0, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure and Regional Integration',purpose:'infrastructure'},
        {id:'FOOD_SECURITY',label:'Food Security',purpose:'food-security'},
        {id:'CLIMATE',label:'Climate Resilience',purpose:'climate-resilience'},
        {id:'EMERGENCY',label:'Emergency Support',purpose:'emergency'}
      ] },
    { id:'IDB', name:'Inter-American Development Bank', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Latin America and the Caribbean',
      description:'Infrastructure, social programmes, public-sector reform and climate finance.',
      simulationCapacityUsd:200000000000, maxLoanPctGdp:2, defaultRatePct:3.0, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure',purpose:'infrastructure'},
        {id:'SOCIAL',label:'Social Development',purpose:'social-development'},
        {id:'CLIMATE',label:'Climate Action',purpose:'climate-resilience'}
      ] },
    { id:'EBRD', name:'European Bank for Reconstruction and Development', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Europe, Central Asia and neighbouring regions',
      description:'Private-sector development, transition investment, energy and trade finance.',
      simulationCapacityUsd:180000000000, maxLoanPctGdp:2, defaultRatePct:3.5, defaultTermYears:8, defaultGraceYears:1,
      maximumTermYears:20, programs:[
        {id:'PRIVATE_SECTOR',label:'Private-Sector Transition',purpose:'private-sector'},
        {id:'ENERGY',label:'Energy and Utilities',purpose:'energy'},
        {id:'TRADE',label:'Trade Facilitation',purpose:'trade-finance'}
      ] },
    { id:'ISDB', name:'Islamic Development Bank', kind:'MULTILATERAL_DEVELOPMENT_BANK', region:'Member countries and development partners',
      description:'Infrastructure, trade, social development and Shariah-compliant financing windows.',
      simulationCapacityUsd:120000000000, maxLoanPctGdp:2, defaultRatePct:2.5, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure Development',purpose:'infrastructure'},
        {id:'TRADE',label:'Trade Finance',purpose:'trade-finance'},
        {id:'SOCIAL',label:'Social Development',purpose:'social-development'}
      ] },
    { id:'AIIB', name:'Asian Infrastructure Investment Bank', kind:'MULTILATERAL_DEVELOPMENT_BANK', region:'Global with Asia-Pacific focus',
      description:'Sustainable infrastructure, connectivity and climate-related investment.',
      simulationCapacityUsd:220000000000, maxLoanPctGdp:2.5, defaultRatePct:3.0, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Sustainable Infrastructure',purpose:'infrastructure'},
        {id:'CONNECTIVITY',label:'Regional Connectivity',purpose:'connectivity'},
        {id:'CLIMATE',label:'Climate Investment',purpose:'climate-resilience'}
      ] },
    { id:'NDB', name:'New Development Bank', kind:'MULTILATERAL_DEVELOPMENT_BANK', region:'Member countries and approved partners',
      description:'Infrastructure, clean energy, water and sustainable development financing.',
      simulationCapacityUsd:100000000000, maxLoanPctGdp:2, defaultRatePct:3.1, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure',purpose:'infrastructure'},
        {id:'ENERGY',label:'Clean Energy',purpose:'energy'},
        {id:'WATER',label:'Water and Sanitation',purpose:'water'}
      ] },
    { id:'CDB_CARIBBEAN', name:'Caribbean Development Bank', kind:'REGIONAL_DEVELOPMENT_BANK', region:'Caribbean',
      description:'Regional development, resilience, infrastructure and social investment.',
      simulationCapacityUsd:20000000000, maxLoanPctGdp:2, defaultRatePct:3.0, defaultTermYears:10, defaultGraceYears:2,
      maximumTermYears:25, programs:[
        {id:'INFRASTRUCTURE',label:'Infrastructure',purpose:'infrastructure'},
        {id:'RESILIENCE',label:'Climate and Disaster Resilience',purpose:'climate-resilience'}
      ] }
  ]);
  function institutionNetwork(create) {
    const bank = bankingState(!!create);
    if (!bank) return null;
    if (!obj(bank.institutionNetwork)) {
      if (!create) return null;
      bank.institutionNetwork = { schemaVersion:1, applications:[], contracts:[], idempotency:{}, nextSequence:1, lastProcessedTurn:-1 };
    }
    return bank.institutionNetwork;
  }
  function loadCentralBankRoster(manifest) {
    const source = manifest && manifest.countries;
    const rows = Array.isArray(source) ? source.map(row => [row && (row.countryCode || row.iso3), row])
      : Object.entries(obj(source) ? source : {});
    const expected = num(manifest && manifest.counts && manifest.counts.countryEntities);
    if (expected !== 197 || rows.length !== 197) {
      centralBankRoster = [];
      centralBankByCode = new Map();
      return { ok:false, code:'CANONICAL_197_COUNTRY_ROSTER_UNAVAILABLE', expected:197, received:rows.length };
    }
    centralBankRoster = rows.map(([key, raw]) => {
      const row = obj(raw) ? raw : {};
      const countryCode = String(row.countryCode || row.iso3 || key || '').trim().toUpperCase();
      return {
        countryCode, countryName:String(row.countryName || row.name || key || countryCode),
        iso2:String(row.iso2 || '').trim().toUpperCase(),
        continent:String(row.continent || ''), subregion:String(row.subregion || ''),
        identityStatus:String(row.identityStatus || 'CANONICAL_197_COUNTRY_ROSTER')
      };
    }).filter(row => /^[A-Z]{3}$/.test(row.countryCode) && row.countryName);
    centralBankRoster.sort((a,b)=>a.countryName.localeCompare(b.countryName));
    centralBankByCode = new Map();
    centralBankCache.clear();
    centralBankCacheKey = '';
    centralBankDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    economicBoardRowsByCountry.clear();
    economicBoardCacheReferenceKey = '';
    economicBoardDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    centralBankRevision += 1;
    economicBoardRevision += 1;
    rankingCache = null;
    rankingCacheKey = '';
    centralBankRoster.forEach(row => {
      centralBankByCode.set(norm(row.countryCode), row);
      if (row.iso2) centralBankByCode.set(norm(row.iso2), row);
      centralBankByCode.set(norm(row.countryName), row);
    });
    return { ok:centralBankRoster.length===197, code:centralBankRoster.length===197?'CANONICAL_197_COUNTRY_ROSTER_READY':'CANONICAL_ROSTER_INVALID', count:centralBankRoster.length };
  }
  function getCentralBank(countryValue) {
    const identity = centralBankByCode.get(norm(countryValue));
    if (!identity) return null;
    const profile = resolveProfile(identity.countryCode);
    const liveMacro = profile ? currentMacro(profile) : {};
    const wb=worldBankApi();
    const facts=profile&&wb&&typeof wb.getCountryFacts==='function'?wb.getCountryFacts(identity.countryCode):null;
    const macro=Object.assign({},liveMacro);
    if(facts)for(const key of ['gdpUsd','debtToGdpPct','reservesUsd','inflationPct','reservesToGdpPct','gdpGrowthPct'])
      if(num(facts[key])!==null)macro[key]=facts[key];
    const code = profile ? currencyCode(profile) : null;
    const policy = code && fx && typeof fx.getPolicy === 'function' ? fx.getPolicy(code) : null;
    const rateValue = code ? rate(code, 'SIMULATION') : null;
    const commonAuthority = code === 'EUR' ? 'European Central Bank · shared euro monetary policy'
      : code === 'USD' ? 'Shared USD monetary policy · one common currency rate' : null;
    const economy=liveMacro.economy||{};
    const domesticMoneySupplyUsd=num(economy.moneySupplyUsd??economy.money_supply_usd??economy.broadMoneyUsd??economy.m2Usd??economy.monetaryBaseUsd);
    return {
      countryCode:identity.countryCode, countryName:identity.countryName, iso2:identity.iso2,
      continent:identity.continent, subregion:identity.subregion,
      centralBankName:identity.countryName + ' Central Bank',
      monetaryPolicyAuthority:commonAuthority || identity.countryName + ' monetary authority',
      sharedCurrencyPolicy:!!commonAuthority, currencyCode:code || null,
      exchangeRateLocalPerUsd:rateValue, gdpUsd:num(macro.gdpUsd),
      gdpGrowthPct:num(macro.gdpGrowthPct), inflationPct:num(macro.inflationPct),
      reservesUsd:num(macro.reservesUsd), reservesToGdpPct:num(macro.reservesToGdpPct),
      domesticMoneySupplyUsd:domesticMoneySupplyUsd,
      moneySupplySource:domesticMoneySupplyUsd===null?'UNTRACKED':'RECORDED_GAME_ECONOMY',
      moneySupplyGrowthPct:num(policy&&policy.moneySupplyGrowthPct),
      debtToGdpPct:num(macro.debtToGdpPct),
      profileAvailable:!!profile && num(macro.gdpUsd)!==null,
      dataStatus:facts&&facts.simulationDataAvailable?'LIVE_GAME_STATE':
        facts&&facts.referenceDataAvailable?'WORLD_BANK_WDI_REFERENCE':
        facts&&Object.keys(facts.dataSources||{}).length?'OMEGA_COUNTRY_PROFILE_BASELINE':'তথ্য অনুপস্থিত',
      policy:policy ? clone(policy) : null
    };
  }
  function centralBankReferenceCacheKey() {
    const wb = worldBankApi();
    const diagnostic = wb && typeof wb.diagnostics === 'function' ? wb.diagnostics() : {};
    return String(diagnostic.referenceUpdatedAt || '') + '|' + String(centralBankRoster.length);
  }
  function ensureCentralBankCacheKey() {
    const key = centralBankReferenceCacheKey();
    if (centralBankCacheKey === key) return;
    centralBankCache.clear();
    centralBankDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    centralBankCacheKey = key;
  }
  function getCachedCentralBank(countryValue) {
    const identity = centralBankByCode.get(norm(countryValue));
    if (!identity) return null;
    const code = identity.countryCode;
    if (centralBankDirtyCountries.has(code) || !centralBankCache.has(code)) {
      const row = getCentralBank(code);
      if (row) centralBankCache.set(code, row);
      else centralBankCache.delete(code);
      centralBankDirtyCountries.delete(code);
    }
    const cached = centralBankCache.get(code);
    if (cached) {
      const liveRate = cached.currencyCode ? rate(cached.currencyCode, 'SIMULATION') : null;
      if (cached.exchangeRateLocalPerUsd !== liveRate) {
        cached.exchangeRateLocalPerUsd = liveRate;
        centralBankCache.set(code, cached);
      }
      return clone(cached);
    }
    return null;
  }
  function getCentralBanks() {
    ensureCentralBankCacheKey();
    const rows = [];
    for (const identity of centralBankRoster) {
      const row = getCachedCentralBank(identity.countryCode);
      if (row) rows.push(row);
    }
    return rows;
  }
  function applyCentralBankPolicy(input) {
    input = obj(input) ? input : {};
    const player = playerProfile();
    const target = resolveProfile(input.countryId || input.countryCode) || player;
    if (!player || !target || profileId(player)!==profileId(target))
      return { ok:false, code:'PLAYER_COUNTRY_SCOPE_VIOLATION', message:'A country may only change its own central-bank policy.' };
    if (!fx || typeof fx.applyMonetaryPolicy!=='function') return { ok:false, code:'FX_POLICY_RUNTIME_UNAVAILABLE' };
    return fx.applyMonetaryPolicy(input);
  }
  function interveneCentralBank(input) {
    input = obj(input) ? input : {};
    const player = playerProfile();
    const target = resolveProfile(input.countryId || input.countryCode) || player;
    if (!player || !target || profileId(player)!==profileId(target))
      return { ok:false, code:'PLAYER_COUNTRY_SCOPE_VIOLATION', message:'FX interventions are restricted to the active player country.' };
    if (!fx || typeof fx.intervene!=='function') return { ok:false, code:'FX_INTERVENTION_RUNTIME_UNAVAILABLE' };
    return fx.intervene(input);
  }
  function institutionExposure(institutionId, network) {
    const rows = (network && network.contracts || []).filter(row =>
      row && row.institutionId===institutionId && !['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()));
    return rows.reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0),0);
  }
  function getInstitutionCatalog() {
    const network = institutionNetwork(false) || { contracts:[] };
    return INSTITUTION_CATALOG.filter(def=>def.id!=='EU_MFA').map(def => {
      let capacity = num(def.simulationCapacityUsd);
      if (def.id==='WORLD_BANK') {
        const wb = g.OmegaWorldBankLending || g.Omega && g.Omega.WorldBankLending;
        const snapshot = wb && typeof wb.getFacilitySnapshot==='function' ? wb.getFacilitySnapshot() : null;
        capacity = num(snapshot && snapshot.capacityUsd);
      }
      const exposure = def.id==='WORLD_BANK' ? null : institutionExposure(def.id,network);
      return Object.assign({},clone(def),{
        simulationCapacityUsd:capacity,
        outstandingExposureUsd:exposure,
        availableFacilityUsd:capacity===null||exposure===null?null:Math.max(0,capacity-exposure),
        activeContracts:def.id==='WORLD_BANK'?null:(network.contracts||[]).filter(row=>row.institutionId===def.id&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase())).length
      });
    });
  }

  function countryFlagEmoji(iso2) {
    const code=String(iso2||'').trim().toUpperCase();
    if(!/^[A-Z]{2}$/.test(code))return '🏳️';
    return String.fromCodePoint(0x1F1E6+code.charCodeAt(0)-65,0x1F1E6+code.charCodeAt(1)-65);
  }
  function worldBankApi() {
    return g.OmegaWorldBankLending || g.Omega && g.Omega.WorldBankLending || null;
  }
  function countryEconomicBoardRow(identity) {
    const wb=worldBankApi();
      const profile=resolveProfile(identity.countryCode);
      const facts=profile&&wb&&typeof wb.getCountryFacts==='function'?wb.getCountryFacts(identity.countryCode):null;
      const reference=profile&&wb&&typeof wb.getReferenceCountry==='function'?wb.getReferenceCountry(identity.countryCode):null;
      const referenceData=reference&&obj(reference.data)?reference.data:{};
      const gdp=num(facts&&facts.gdpUsd),reserves=num(facts&&facts.reservesUsd);
      const debtPct=num(facts&&facts.debtToGdpPct),inflation=num(facts&&facts.inflationPct);
      const growth=num(facts&&facts.gdpGrowthPct),reservesPct=num(facts&&facts.reservesToGdpPct);
      const fiscalPct=num(facts&&facts.fiscalBalanceToGdpPct);
      const tradeData=facts&&facts.tradeData||{};
      const currentAccount=num(tradeData.currentAccount&&tradeData.currentAccount.value);
      const currentAccountToGdp=num(facts&&facts.currentAccountToGdpPct);
      const reservesComparable=!!(facts&&facts.reservesDataComparable);
      const components=[];
      if(debtPct!==null)components.push({score:clamp(100-debtPct*0.32,0,100),weight:0.25});
      if(inflation!==null)components.push({score:clamp(100-Math.abs(inflation-3)*2.3,0,100),weight:0.22});
      if(growth!==null)components.push({score:clamp(52+growth*4,0,100),weight:0.14});
      if(reservesPct!==null)components.push({score:clamp(reservesPct*4,0,100),weight:0.18});
      if(fiscalPct!==null)components.push({score:clamp(55+fiscalPct*2.2,0,100),weight:0.12});
      if(currentAccountToGdp!==null)components.push({score:clamp(50+currentAccountToGdp*1.8,0,100),weight:0.09});
      const weight=components.reduce((sum,row)=>sum+row.weight,0);
      const stabilityScore=weight>0?Math.round(components.reduce((sum,row)=>sum+row.score*row.weight,0)/weight*10)/10:null;
      const gdpScore=gdp>0?clamp((Math.log10(gdp)-8)/5*100,0,100):null;
      const reserveScore=reservesComparable&&reserves>0?clamp((Math.log10(reserves)-6)/5*100,0,100):null;
      const donorComponents=[];
      if(gdpScore!==null)donorComponents.push({score:gdpScore,weight:0.45});
      if(reserveScore!==null)donorComponents.push({score:reserveScore,weight:0.35});
      if(stabilityScore!==null)donorComponents.push({score:stabilityScore,weight:0.20});
      const donorWeight=donorComponents.reduce((sum,row)=>sum+row.weight,0);
      const donorPotentialScore=donorWeight>0?Math.round(donorComponents.reduce((sum,row)=>sum+row.score*row.weight,0)/donorWeight*10)/10:null;
      const estimatedDonorCapacityUsd=gdp!==null&&reserves!==null&&gdp>0&&reserves>0&&reservesComparable
        ?Math.round(Math.min(gdp*0.005,reserves*0.02)*100)/100:null;
      const sourceInfo=facts&&facts.dataSources||{};
      const indicator=key=>referenceData[key]||null;
    const row = {
        countryCode:identity.countryCode,countryName:identity.countryName,iso2:identity.iso2,
        flag:countryFlagEmoji(identity.iso2),continent:identity.continent,
        gdpUsd:gdp,debtUsd:num(facts&&facts.debtUsd),debtToGdpPct:debtPct,
        publicDebtLocalCurrency:num(facts&&facts.publicDebtLocalCurrency),
        officialExchangeRateLocalPerUsd:num(facts&&facts.officialExchangeRateLocalPerUsd),
        officialExchangeRateYear:num(sourceInfo.officialExchangeRateLocalPerUsd&&sourceInfo.officialExchangeRateLocalPerUsd.year),
        publicDebtLocalCurrencyYear:num(sourceInfo.publicDebtLocalCurrency&&sourceInfo.publicDebtLocalCurrency.year),
        inflationPct:inflation,gdpGrowthPct:growth,
        reservesUsd:reserves,reservesToGdpPct:reservesPct,fiscalBalanceToGdpPct:fiscalPct,
        reservesDataComparable:reservesComparable,currentAccountToGdpPct:currentAccountToGdp,
        population:num(facts&&facts.population),gdpPerCapitaUsd:num(facts&&facts.gdpPerCapitaUsd),
        gdpPerCapitaYear:num(sourceInfo.gdpPerCapitaUsd&&sourceInfo.gdpPerCapitaUsd.year),
        gdpPerCapitaSource:sourceInfo.gdpPerCapitaUsd&&sourceInfo.gdpPerCapitaUsd.source||null,
        fiscalBalanceUsd:num(facts&&facts.fiscalBalanceUsd),
        fiscalBalanceToGdpPct:num(facts&&facts.fiscalBalanceToGdpPct),
        unemploymentPct:num(facts&&facts.unemploymentPct),
        currencyCode:facts&&facts.currencyCode||(profile&&currencyCode(profile))||null,fxRateLocalPerUsd:num(facts&&facts.fxRateLocalPerUsd),
        currentAccountUsd:currentAccount,
        exportsUsd:num(tradeData.exports&&tradeData.exports.value),
        importsUsd:num(tradeData.imports&&tradeData.imports.value),
        investmentUsd:num(tradeData.investment&&tradeData.investment.value),
        fdiNetInflowsUsd:num(tradeData.fdiNetInflows&&tradeData.fdiNetInflows.value),
        externalDebtUsd:num(tradeData.externalDebt&&tradeData.externalDebt.value),
        externalDebtServiceUsd:num(tradeData.externalDebtService&&tradeData.externalDebtService.value),
        taxRevenuePctGdp:num(tradeData.taxRevenuePctGdp&&tradeData.taxRevenuePctGdp.value),
        manufacturingPctGdp:num(tradeData.manufacturingPctGdp&&tradeData.manufacturingPctGdp.value),
        grossSavingsPctGdp:num(tradeData.grossSavingsPctGdp&&tradeData.grossSavingsPctGdp.value),
        debtYear:num(sourceInfo.debtUsd&&sourceInfo.debtUsd.year),
        debtSource:sourceInfo.debtUsd&&sourceInfo.debtUsd.source||null,
        populationYear:num(sourceInfo.population&&sourceInfo.population.year),
        populationSource:sourceInfo.population&&sourceInfo.population.source||null,
        unemploymentYear:num(sourceInfo.unemploymentPct&&sourceInfo.unemploymentPct.year),
        unemploymentSource:sourceInfo.unemploymentPct&&sourceInfo.unemploymentPct.source||null,
        currentAccountYear:num(tradeData.currentAccount&&tradeData.currentAccount.year),
        exportsYear:num(tradeData.exports&&tradeData.exports.year),
        importsYear:num(tradeData.imports&&tradeData.imports.year),
        investmentYear:num(tradeData.investment&&tradeData.investment.year),
        fdiYear:num(tradeData.fdiNetInflows&&tradeData.fdiNetInflows.year),
        externalDebtYear:num(tradeData.externalDebt&&tradeData.externalDebt.year),
        externalDebtServiceYear:num(tradeData.externalDebtService&&tradeData.externalDebtService.year),
        taxRevenueYear:num(tradeData.taxRevenuePctGdp&&tradeData.taxRevenuePctGdp.year),
        manufacturingYear:num(tradeData.manufacturingPctGdp&&tradeData.manufacturingPctGdp.year),
        grossSavingsYear:num(tradeData.grossSavingsPctGdp&&tradeData.grossSavingsPctGdp.year),
        gdpYear:num(sourceInfo.gdpUsd&&sourceInfo.gdpUsd.year),
        gdpSource:sourceInfo.gdpUsd&&sourceInfo.gdpUsd.source||null,
        debtToGdpYear:num(sourceInfo.debtToGdpPct&&sourceInfo.debtToGdpPct.year),
        debtToGdpSource:sourceInfo.debtToGdpPct&&sourceInfo.debtToGdpPct.source||null,
        inflationYear:num(sourceInfo.inflationPct&&sourceInfo.inflationPct.year),
        inflationSource:sourceInfo.inflationPct&&sourceInfo.inflationPct.source||null,
        growthYear:num(sourceInfo.gdpGrowthPct&&sourceInfo.gdpGrowthPct.year),
        growthSource:sourceInfo.gdpGrowthPct&&sourceInfo.gdpGrowthPct.source||null,
        reserveYear:num(sourceInfo.reservesUsd&&sourceInfo.reservesUsd.year),
        reserveSource:sourceInfo.reservesUsd&&sourceInfo.reservesUsd.source||null,
        dataConfidencePct:num(facts&&facts.dataConfidencePct)||0,
        creditDataComparable:!!(facts&&facts.creditDataComparable),
        referenceStatus:facts&&facts.referenceStatus||'UNAVAILABLE',
        dataStatus:facts&&facts.simulationDataAvailable?'LIVE_GAME_STATE':
          facts&&facts.referenceDataAvailable?'WORLD_BANK_WDI_REFERENCE':
          facts&&Object.keys(facts.dataSources||{}).length?'OMEGA_COUNTRY_PROFILE_BASELINE':'তথ্য অনুপস্থিত',
        economicDataAvailable:!!(facts&&facts.economicDataAvailable),
        stabilityScore,stabilityRank:null,donorPotentialScore,
        estimatedDonorCapacityUsd,donorRank:null,
        creditScore:null,creditDecision:'DATA_INSUFFICIENT',
        creditConfidencePct:0,
        dataSources:clone(sourceInfo)
    };
    return row;
  }

  function economicBoardReferenceKey() {
    const wb = worldBankApi();
    const diagnostic = wb && typeof wb.diagnostics === 'function' ? wb.diagnostics() : {};
    return String(diagnostic.referenceUpdatedAt || '') + '|' + String(centralBankRoster.length);
  }
  function markCentralBankCountryDirty(countryValue) {
    const profile = countryValue && typeof countryValue === 'object'
      ? countryValue : resolveProfile(countryValue);
    const code = profile ? profileId(profile) : norm(countryValue);
    if (!code || !centralBankByCode.has(code)) return false;
    if (!centralBankDirtyCountries.has(code)) centralBankRevision += 1;
    centralBankDirtyCountries.add(code);
    return true;
  }
  function markCountryEconomicBoardDirty(countryValue) {
    const profile = countryValue && typeof countryValue === 'object'
      ? countryValue : resolveProfile(countryValue);
    const code = profile ? profileId(profile) : norm(countryValue);
    if (!code || !centralBankByCode.has(code)) return false;
    const newlyDirty = !economicBoardDirtyCountries.has(code);
    economicBoardDirtyCountries.add(code);
    markCentralBankCountryDirty(code);
    if (newlyDirty) {
      economicBoardRevision += 1;
      rankingCache = null;
      rankingCacheKey = '';
    }
    return true;
  }
  function markAllEconomicBoardDirty() {
    economicBoardRowsByCountry.clear();
    economicBoardCacheReferenceKey = economicBoardReferenceKey();
    economicBoardDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    centralBankCache.clear();
    centralBankCacheKey = '';
    centralBankDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    economicBoardRevision += 1;
    centralBankRevision += 1;
    rankingCache = null;
    rankingCacheKey = '';
  }
  function ensureEconomicBoardRows(countryCodes) {
    const referenceKey = economicBoardReferenceKey();
    if (economicBoardCacheReferenceKey !== referenceKey) {
      economicBoardRowsByCountry.clear();
      economicBoardDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
      economicBoardCacheReferenceKey = referenceKey;
      economicBoardRevision += 1;
      rankingCache = null;
      rankingCacheKey = '';
    }
    if (!economicBoardCacheReferenceKey) {
      economicBoardCacheReferenceKey = referenceKey;
      economicBoardDirtyCountries = new Set(centralBankRoster.map(row => row.countryCode));
    }
    // A page request rebuilds only its own dirty country rows. Full ranking
    // reads still rebuild every remaining dirty row, but are called only after
    // the UI has yielded through bounded pages.
    const targets = Array.isArray(countryCodes)
      ? Array.from(new Set(countryCodes.map(code => norm(code)).filter(Boolean)))
      : Array.from(economicBoardDirtyCountries);
    const recomputed = [];
    for (const code of targets) {
      if (!economicBoardDirtyCountries.has(code)) continue;
      const identity = centralBankByCode.get(code);
      if (!identity) {
        economicBoardRowsByCountry.delete(code);
        economicBoardDirtyCountries.delete(code);
        continue;
      }
      const row = countryEconomicBoardRow(identity);
      if (row) economicBoardRowsByCountry.set(code, row);
      else economicBoardRowsByCountry.delete(code);
      economicBoardDirtyCountries.delete(code);
      economicBoardCountryRowsRecomputed += 1;
      recomputed.push(code);
    }
    if (recomputed.length) {
      economicBoardLastRecomputedCountryCodes = recomputed.slice(-20);
      rankingCache = null;
      rankingCacheKey = '';
    }
    return centralBankRoster.map(identity => economicBoardRowsByCountry.get(identity.countryCode))
      .filter(Boolean);
  }
  function getCountryEconomicBoardPage(offsetValue, limitValue) {
    const offset = Math.max(0, Math.floor(num(offsetValue) ?? 0));
    const limit = Math.min(25, Math.max(1, Math.floor(num(limitValue) ?? 20)));
    const identities = centralBankRoster.slice(offset, offset + limit);
    ensureEconomicBoardRows(identities.map(row => row.countryCode));
    const wb = worldBankApi();
    const diagnostic = wb && typeof wb.diagnostics === 'function' ? wb.diagnostics() : {};
    return {
      rows: identities.map(identity => economicBoardRowsByCountry.get(identity.countryCode)).filter(Boolean).map(clone),
      offset, limit, totalCount: centralBankRoster.length,
      processedCount: economicBoardRowsByCountry.size,
      pendingCount: economicBoardDirtyCountries.size,
      referenceProvider: 'WORLD_BANK_WDI_V2',
      referenceStatus: diagnostic.referenceStatus || 'UNAVAILABLE',
      referenceUpdatedAt: diagnostic.referenceUpdatedAt || null
    };
  }
  function rankEconomicBoardRows(rows) {
    rows.forEach(row => { row.stabilityRank = null; row.donorRank = null; });
    const stable = rows.filter(row => row.stabilityScore !== null && row.dataConfidencePct >= 45)
      .sort((a,b) => b.stabilityScore-a.stabilityScore || b.dataConfidencePct-a.dataConfidencePct);
    stable.forEach((row,index) => { row.stabilityRank = index + 1; });
    const donors = rows.filter(row => row.donorPotentialScore !== null &&
      row.estimatedDonorCapacityUsd !== null && row.dataConfidencePct >= 45)
      .sort((a,b) => b.donorPotentialScore-a.donorPotentialScore ||
        b.estimatedDonorCapacityUsd-a.estimatedDonorCapacityUsd);
    donors.forEach((row,index) => { row.donorRank = index + 1; });
    return { stable, donors };
  }
  function countryEconomicBoard() {
    const rows = ensureEconomicBoardRows();
    rankEconomicBoardRows(rows);
    return rows.map(clone);
  }
  let rankingCache=null,rankingCacheKey='';
  function getInternationalBankingRankings() {
    const wb=worldBankApi(),diagnostic=wb&&typeof wb.diagnostics==='function'?wb.diagnostics():{};
    const rows=ensureEconomicBoardRows();
    const key=String(economicBoardRevision)+'|'+String(diagnostic.referenceUpdatedAt||'')+'|'+String(centralBankRoster.length);
    if(rankingCache&&rankingCacheKey===key)return clone(rankingCache);
    const ranked=rankEconomicBoardRows(rows);
    rankingCache={countryCount:rows.length,rankedDonorCount:ranked.donors.length,
      rankedStabilityCount:ranked.stable.length,
      topDonors:ranked.donors.slice(0,20),mostStable:ranked.stable.slice(0,20),
      allCountries:rows,
      referenceProvider:'WORLD_BANK_WDI_V2',referenceStatus:diagnostic.referenceStatus||'UNAVAILABLE',
      referenceUpdatedAt:diagnostic.referenceUpdatedAt||null};
    rankingCacheKey=key;
    return clone(rankingCache);
  }
  function routeFinancingRequest(input) {
    input=obj(input)?input:{};
    const code=norm(input.countryCode||input.countryId),identity=centralBankByCode.get(code);
    if(!identity)return{ok:false,code:'IB_REQUEST_COUNTRY_NOT_IN_CANONICAL_ROSTER'};
    const network=institutionNetwork(true),requestId=String(input.requestId||'').trim();
    if(!requestId)return{ok:false,code:'IB_REQUEST_ID_REQUIRED'};
    const recipients=centralBankRoster.map(row=>row.countryCode).filter(value=>value!==identity.countryCode
      &&(input.excludePlayer!==true||value!==profileId(playerProfile())));
    const existing=network.notificationQueue.find(row=>row.requestId===requestId&&row.type==='INTERNATIONAL_LOAN_REQUEST');
    if(existing)return{ok:true,duplicate:true,messageId:existing.messageId,recipientCount:existing.recipientCountryCodes.length};
    const message={
      messageId:'IB-MSG-'+identity.countryCode+'-'+turn()+'-'+String(network.nextSequence++),
      requestId,institutionId:String(input.institutionId||'IB_NETWORK').toUpperCase(),
      institutionName:String(input.institutionName||'International Banking Network'),
      borrowerCountryCode:identity.countryCode,borrowerCountryName:identity.countryName,
      amountUsd:num(input.amountUsd),purpose:String(input.purpose||'general-development'),
      createdTurn:turn(),type:'INTERNATIONAL_LOAN_REQUEST',source:String(input.source||'PLAYER_OR_INSTITUTION_APPLICATION'),
      recipientCountryCodes:recipients,playerVisible:false,status:'ROUTED_TO_COUNTRY_CENTRAL_BANKS'
    };
    // Keep the broadcast canonical in notificationQueue. Private country inbox
    // views materialize only the messages addressed to the selected country.
    dispatch('OMEGA_IB_COUNTRY_INBOX_BATCH_UPDATED',{
      messageId:message.messageId,requestId,
      borrowerCountryCode:identity.countryCode,borrowerCountryName:identity.countryName,
      recipientCountryCodes:clone(recipients),recipientCount:recipients.length,
      institutionId:message.institutionId,amountUsd:message.amountUsd,purpose:message.purpose,
      source:message.source,createdTurn:message.createdTurn,playerVisible:false
    });
    network.notificationQueue.push(message);
    network.notificationQueue=network.notificationQueue.slice(-2048);
    emitLedgerEvent('OMEGA_IB_FINANCING_REQUEST_BROADCAST',{
      messageId:message.messageId,requestId,borrowerCountryCode:identity.countryCode,
      recipientCountryCodes:recipients,recipientCount:recipients.length,playerVisible:false
    });
    return{ok:true,messageId:message.messageId,recipientCount:recipients.length,playerVisible:false};
  }
  function getCountryInbox(countryValue) {
    const identity=centralBankByCode.get(norm(countryValue));
    if(!identity)return[];
    const network=institutionNetwork(false)||{notificationQueue:[],inboxByCountry:{}};
    const directInbox=Array.isArray(network.inboxByCountry&&network.inboxByCountry[identity.countryCode])
      ?network.inboxByCountry[identity.countryCode]:[];
    const directIds=new Set(directInbox.map(row=>String(row?.messageId||row?.requestId||'')));
    const broadcastIds=new Set(),broadcastRows=[];
    for(const message of network.notificationQueue||[]){
      if(!message||message.type!=='INTERNATIONAL_LOAN_REQUEST'||
         !Array.isArray(message.recipientCountryCodes)||!message.recipientCountryCodes.includes(identity.countryCode))continue;
      const messageId=String(message.messageId||message.requestId||'');
      if(messageId&&(directIds.has(messageId)||broadcastIds.has(messageId)))continue;
      if(messageId)broadcastIds.add(messageId);
      broadcastRows.push(Object.assign({},message,{recipientCountryCode:identity.countryCode,read:false}));
    }
    // Merge on read so bilateral inbox messages and older saved fan-out rows keep
    // working, while a new 196-country broadcast remains one stored record.
    const merged=directInbox.concat(broadcastRows);
    merged.sort((a,b)=>(num(a.createdTurn)||0)-(num(b.createdTurn)||0));
    const playerCode=playerProfile()&&profileId(playerProfile());
    const visible=merged.filter(row=>!(identity.countryCode===playerCode&&row.source==='NPC_AUTONOMOUS_LOAN_NEED'));
    return clone(visible.slice(-100).reverse());
  }
  function bilateralNetwork(create) {
    const network=institutionNetwork(!!create);
    if(!network)return null;
    if(create){
      if(!Array.isArray(network.bilateralRequests))network.bilateralRequests=[];
      if(!Array.isArray(network.bilateralContracts))network.bilateralContracts=[];
      if(!obj(network.bilateralRequestIndex))network.bilateralRequestIndex={};
      if(!num(network.bilateralDecisionCursor)||network.bilateralDecisionCursor<0)network.bilateralDecisionCursor=0;
      if(!num(network.bilateralContractCursor)||network.bilateralContractCursor<0)network.bilateralContractCursor=0;
      if(!num(network.lastBilateralDecisionTurn))network.lastBilateralDecisionTurn=-1;
    }
    return network;
  }
  function bilateralFinanceSnapshot(profile){
    if(!profile||!finance||typeof finance.getFinanceState!=='function')return{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    const model=finance.getFinanceState(profileId(profile));
    const cash=num(model&&model.treasuryBalanceUsd)??num(model&&model.available);
    if(cash===null||cash<0)return{ok:false,code:'TREASURY_UNAVAILABLE'};
    const protectedReserve=Math.max(0,num(model&&model.nationalReserve&&model.nationalReserve.balanceUsd)||0,cash*0.10);
    const reserved=Math.max(0,num(heldUsd(profileId(profile)))||0);
    return{ok:true,model,cashUsd:cash,protectedReserveUsd:protectedReserve,
      reservedUsd:reserved,availableToLendUsd:Math.max(0,cash-protectedReserve-reserved)};
  }
  function bilateralCreditFacts(profile){
    const macro=creditMacro(profile),risk=riskScore(profile);
    return{macro,risk,gdpUsd:num(macro&&macro.gdpUsd),debtUsd:num(macro&&macro.creditDebtUsd),
      debtToGdpPct:num(macro&&macro.debtToGdpPct),inflationPct:num(macro&&macro.inflationPct),
      confidencePct:num(risk&&risk.dataConfidencePct),evidenceCount:num(risk&&risk.evidenceCount)};
  }
  function assessBilateralCountryLoan(borrower,lender,requestedUsd){
    if(!borrower||!lender)return{eligible:false,code:'COUNTRY_NOT_FOUND',reasons:['Borrower or lender country was not found.'],maximumLoanUsd:0};
    if(profileId(borrower)===profileId(lender))return{eligible:false,code:'SAME_COUNTRY_LOAN',reasons:['A country cannot lend to itself.'],maximumLoanUsd:0};
    const b=bilateralCreditFacts(borrower),l=bilateralCreditFacts(lender),liquidity=bilateralFinanceSnapshot(lender);
    const reasons=[];
    if(b.gdpUsd===null||b.gdpUsd<=0)reasons.push('Borrower GDP evidence is unavailable.');
    if(b.macro.creditDataComparable!==true||b.debtUsd===null||b.debtUsd<0)
      reasons.push('Borrower debt and GDP are not comparable on a live-state or same-source, same-year basis.');
    if(b.confidencePct===null||b.confidencePct<45||b.evidenceCount<2)
      reasons.push('Borrower credit evidence is too incomplete for a sovereign loan.');
    if(b.debtToGdpPct!==null&&b.debtToGdpPct>=220)reasons.push('Borrower debt-to-GDP exceeds the bilateral credit ceiling.');
    if(b.inflationPct!==null&&b.inflationPct>=55)reasons.push('Borrower inflation stress is above the lending guardrail.');
    if(num(b.risk&&b.risk.score)!==null&&b.risk.score>=82)reasons.push('Borrower sovereign risk is above the bilateral lending limit.');
    if(l.risk&&num(l.risk.score)!==null&&l.risk.score>=82)reasons.push('Lender risk is too high to extend new sovereign credit.');
    if(l.debtToGdpPct!==null&&l.debtToGdpPct>=260)reasons.push('Lender debt burden prevents a new bilateral commitment.');
    if(l.inflationPct!==null&&l.inflationPct>=60)reasons.push('Lender macroeconomic stress prevents a new bilateral commitment.');
    if(!liquidity.ok)reasons.push('Lender Treasury liquidity is unavailable.');
    else if(liquidity.availableToLendUsd<=0)reasons.push('Lender cash is fully protected by reserve and pending-payment requirements.');
    const sanctions=ensureNoSanction(lender,borrower,'SOVEREIGN_LOAN');
    if(!sanctions.allowed)reasons.push('War or sanctions block this country-to-country loan.');
    const debtHeadroom=b.gdpUsd!==null&&b.debtUsd!==null?Math.max(0,b.gdpUsd*2.0-b.debtUsd):0;
    const borrowerCap=b.gdpUsd!==null?b.gdpUsd*0.015:0;
    const lenderCap=liquidity.ok?liquidity.availableToLendUsd*0.35:0;
    const requested=num(requestedUsd);
    const maximumLoanUsd=reasons.length?0:Math.max(0,Math.min(
      requested!==null&&requested>0?requested:Number.MAX_VALUE,borrowerCap,debtHeadroom,lenderCap
    ));
    if(!reasons.length&&maximumLoanUsd<=0)reasons.push('No safe loan headroom remains after borrower debt and lender liquidity limits.');
    return{eligible:reasons.length===0&&maximumLoanUsd>0,code:reasons.length?'BILATERAL_CREDIT_REJECTED':'BILATERAL_CREDIT_ELIGIBLE',
      borrowerCountryCode:profileId(borrower),lenderCountryCode:profileId(lender),
      borrowerRiskScore:num(b.risk&&b.risk.score),lenderRiskScore:num(l.risk&&l.risk.score),
      borrowerConfidencePct:b.confidencePct,borrowerDebtToGdpPct:b.debtToGdpPct,
      borrowerInflationPct:b.inflationPct,borrowerGdpUsd:b.gdpUsd,borrowerDebtUsd:b.debtUsd,
      lenderTreasuryUsd:liquidity.cashUsd??null,lenderProtectedReserveUsd:liquidity.protectedReserveUsd??null,
      lenderReservedUsd:liquidity.reservedUsd??null,lenderAvailableToLendUsd:liquidity.availableToLendUsd??null,
      maximumLoanUsd:Math.round(maximumLoanUsd*100)/100,reasons};
  }
  function bilateralRateQuote(borrower,lender,termYears){
    const b=bilateralCreditFacts(borrower),l=bilateralCreditFacts(lender);
    const borrowerRisk=clamp(num(b.risk&&b.risk.score)??50,0,100);
    const lenderRisk=clamp(num(l.risk&&l.risk.score)??35,0,100);
    const debtPremium=b.debtToGdpPct===null?1.5:Math.max(0,b.debtToGdpPct-45)*0.012;
    const inflationPremium=b.inflationPct===null?1:Math.max(0,b.inflationPct-3)*0.035;
    const durationPremium=Math.max(0,(num(termYears)||5)-5)*0.10;
    const riskPremium=borrowerRisk*0.055+lenderRisk*0.012;
    return Math.round(clamp(2.5+debtPremium+inflationPremium+durationPremium+riskPremium,2.0,18.0)*100)/100;
  }
  function bilateralIncomeTier(profile){
    const macro=creditMacro(profile),perCapita=num(macro.gdpPerCapitaUsd);
    if(perCapita===null||perCapita<0)return{tier:'UNRATED',minimumRatePct:4.0,ratePremiumPct:0.25,perCapitaUsd:null,source:'INCOME_DATA_UNAVAILABLE'};
    if(perCapita<1500)return{tier:'LOW_INCOME',minimumRatePct:3.0,ratePremiumPct:0,perCapitaUsd:perCapita,source:'OMEGA_MODELED_INCOME_BANDS'};
    if(perCapita<4500)return{tier:'LOWER_MIDDLE_INCOME',minimumRatePct:3.75,ratePremiumPct:0.25,perCapitaUsd:perCapita,source:'OMEGA_MODELED_INCOME_BANDS'};
    if(perCapita<15000)return{tier:'UPPER_MIDDLE_INCOME',minimumRatePct:4.5,ratePremiumPct:0.6,perCapitaUsd:perCapita,source:'OMEGA_MODELED_INCOME_BANDS'};
    return{tier:'HIGH_INCOME',minimumRatePct:5.5,ratePremiumPct:1.0,perCapitaUsd:perCapita,source:'OMEGA_MODELED_INCOME_BANDS'};
  }
  function npcBilateralRateQuote(borrower,lender,termYears){
    const income=bilateralIncomeTier(borrower);
    const riskRate=bilateralRateQuote(borrower,lender,termYears);
    return Math.round(clamp(riskRate+income.ratePremiumPct,income.minimumRatePct,7)*100)/100;
  }
  function getCountryBilateralLoanQuote(borrowerValue,lenderValue,termYears){
    const borrower=resolveProfile(borrowerValue||playerProfile()),lender=resolveProfile(lenderValue);
    if(!borrower||!lender)return{ok:false,code:'COUNTRY_NOT_FOUND'};
    if(profileId(borrower)===profileId(lender))return{ok:false,code:'SAME_COUNTRY_LOAN'};
    const borrowerRisk=num(riskScore(borrower)&&riskScore(borrower).score)??50;
    const term=Number.isInteger(num(termYears))?num(termYears):(borrowerRisk>=55?3:borrowerRisk>=35?5:8);
    if(term<3||term>8)return{ok:false,code:'BILATERAL_COUNTER_TERM_OUT_OF_RANGE'};
    const assessment=assessBilateralCountryLoan(borrower,lender,1);
    const lenderPolicy=getCountryLoanPolicy(profileId(lender));
    const borrowerIncomeTier=bilateralIncomeTier(borrower);
    const rate=npcBilateralRateQuote(borrower,lender,term);
    return{ok:true,eligible:assessment.eligible,assessment:clone(assessment),
      lenderPolicy:clone(lenderPolicy),borrowerIncomeTier:clone(borrowerIncomeTier),
      incomeTierPremiumPct:borrowerIncomeTier.ratePremiumPct,
      annualInterestRatePct:rate,minimumRatePct:borrowerIncomeTier.minimumRatePct,maximumRatePct:18,
      lenderRateFloorPct:borrowerIncomeTier.minimumRatePct,lenderRateCeilingPct:7,termYears:term,graceYears:term>=7?1:0,
      responseReviewIntervalTurns:5,requestExpiryTurns:30};
  }
  function updateBilateralInboxStatus(request,status,extra){
    const network=bilateralNetwork(true);
    const rows=network.inboxByCountry&&network.inboxByCountry[request.lenderCountryCode];
    if(!Array.isArray(rows))return;
    for(const row of rows)if(row&&row.requestId===request.requestId){
      row.requestStatus=status;row.lastUpdatedTurn=turn();
      if(extra)Object.assign(row,clone(extra));
    }
  }
  function createBilateralCountryLoanRequest(borrower,lender,amountUsd,purpose,source,requestId,requestedTerms){
    const network=bilateralNetwork(true);
    const amount=num(amountUsd);
    if(!borrower||!lender||amount===null||amount<=0)return{ok:false,code:'BILATERAL_REQUEST_INVALID'};
    if(profileId(borrower)===profileId(lender))return{ok:false,code:'SAME_COUNTRY_LOAN'};
    const borrowerIdentity=centralBankByCode.get(profileId(borrower)),lenderIdentity=centralBankByCode.get(profileId(lender));
    if(!borrowerIdentity||!lenderIdentity)return{ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE'};
    const id=String(requestId||('CBL-'+profileId(borrower)+'-'+profileId(lender)+'-'+turn()+'-'+network.nextSequence++)).trim().slice(0,140);
    const fingerprintPayload={borrower:profileId(borrower),lender:profileId(lender),
      amountUsd:Math.round(amount*100)/100,purpose:String(purpose||'general-development')};
    if(requestedTerms)fingerprintPayload.requestedTerms={
      annualInterestRatePct:Math.round(Number(requestedTerms.annualInterestRatePct)*100)/100,
      termYears:Number(requestedTerms.termYears),graceYears:Number(requestedTerms.graceYears)};
    const fingerprint=JSON.stringify(fingerprintPayload);
    const prior=network.bilateralRequestIndex[id];
    if(prior){
      if(prior.fingerprint!==fingerprint)return{ok:false,code:'BILATERAL_REQUEST_IDEMPOTENCY_CONFLICT'};
      const existing=network.bilateralRequests.find(row=>row.requestId===id);
      return existing?{ok:true,duplicate:true,request:clone(existing)}:{ok:false,code:'BILATERAL_REQUEST_REFERENCE_MISSING'};
    }
    const request={requestId:id,borrowerCountryCode:profileId(borrower),borrowerCountryName:borrower.name,
      lenderCountryCode:profileId(lender),lenderCountryName:lender.name,requestedAmountUsd:Math.round(amount*100)/100,
      purpose:String(purpose||'general-development').slice(0,80),source:String(source||'PLAYER_BILATERAL_LOAN_REQUEST'),
      status:requestedTerms?'COUNTERED':'REQUESTED',createdTurn:turn(),lastUpdatedTurn:turn(),expiresTurn:turn()+30,
      borrowerCurrencyCode:currencyCode(borrower)||USD,lenderCurrencyCode:currencyCode(lender)||USD,
      decisionReason:requestedTerms
        ?'The borrower submitted a proposed rate and repayment schedule. The lender must review the terms; no funds have moved.'
        :'The lender must review its Treasury liquidity, protected reserves and the borrower credit evidence.'};
    if(requestedTerms){
      request.counterTerms={amountUsd:request.requestedAmountUsd,
        annualInterestRatePct:Math.round(Number(requestedTerms.annualInterestRatePct)*100)/100,
        termYears:Number(requestedTerms.termYears),graceYears:Number(requestedTerms.graceYears)};
      request.negotiationRounds=1;
      request.counteredByCountryCode=request.borrowerCountryCode;
      request.counteredTurn=turn();
      request.negotiationHistory=[{turn:turn(),party:'PLAYER_BORROWER',action:'INITIAL_PROPOSAL',
        amountUsd:request.counterTerms.amountUsd,annualInterestRatePct:request.counterTerms.annualInterestRatePct,
        termYears:request.counterTerms.termYears,graceYears:request.counterTerms.graceYears,round:1}];
    }
    network.bilateralRequests.push(request);
    network.bilateralRequests=network.bilateralRequests.slice(-2048);
    network.bilateralRequestIndex[id]={fingerprint,requestId:id};
    if(!Array.isArray(network.inboxByCountry[lenderIdentity.countryCode]))network.inboxByCountry[lenderIdentity.countryCode]=[];
    network.inboxByCountry[lenderIdentity.countryCode].push({
      messageId:'CBL-MSG-'+id,requestId:id,type:'BILATERAL_SOVEREIGN_LOAN_REQUEST',
      borrowerCountryCode:request.borrowerCountryCode,borrowerCountryName:request.borrowerCountryName,
      lenderCountryCode:request.lenderCountryCode,lenderCountryName:request.lenderCountryName,
      amountUsd:request.requestedAmountUsd,purpose:request.purpose,source:request.source,
      createdTurn:turn(),lastUpdatedTurn:turn(),requestStatus:request.status,read:false
    });
    network.inboxByCountry[lenderIdentity.countryCode]=network.inboxByCountry[lenderIdentity.countryCode].slice(-64);
    dispatch('OMEGA_IB_BILATERAL_LOAN_REQUEST_RECEIVED',{requestId:id,borrowerCountryCode:request.borrowerCountryCode,
      lenderCountryCode:request.lenderCountryCode,amountUsd:request.requestedAmountUsd,turn:turn()});
    emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_REQUESTED',{requestId:id,
      borrowerCountryCode:request.borrowerCountryCode,lenderCountryCode:request.lenderCountryCode,
      amountUsd:request.requestedAmountUsd,purpose:request.purpose});
    if(requestedTerms){
      updateBilateralInboxStatus(request,'COUNTERED',{counterTerms:clone(request.counterTerms),
        negotiationRounds:request.negotiationRounds});
      emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_COUNTERED',{requestId:id,
        borrowerCountryCode:request.borrowerCountryCode,lenderCountryCode:request.lenderCountryCode,
        counterTerms:clone(request.counterTerms),negotiationRounds:request.negotiationRounds});
    }
    return{ok:true,code:requestedTerms?'BILATERAL_LOAN_INITIAL_PROPOSAL_SENT':'BILATERAL_LOAN_REQUEST_SENT',request:clone(request)};
  }
  function requestCountryLoan(input){
    input=obj(input)?input:{};
    const player=playerProfile(),borrower=resolveProfile(input.borrowerCountryCode||input.borrowerCountryId)||player;
    const lender=resolveProfile(input.lenderCountryCode||input.lenderCountryId);
    if(!player||!borrower||profileId(player)!==profileId(borrower))
      return{ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION',message:'Only the active country may submit a player-directed sovereign loan request.'};
    if(!lender)return{ok:false,code:'LENDER_COUNTRY_REQUIRED'};
    const amount=num(input.amountUsd);
    if(amount===null||amount<=0)return{ok:false,code:'BILATERAL_REQUEST_AMOUNT_INVALID'};
    const macro=creditMacro(borrower),gdp=num(macro&&macro.gdpUsd);
    if(gdp===null||gdp<=0)return{ok:false,code:'BORROWER_GDP_UNAVAILABLE'};
    if(amount>gdp*0.05)return{ok:false,code:'BILATERAL_REQUEST_EXCEEDS_APPLICATION_LIMIT',maximumRequestUsd:gdp*0.05};
    let requestedTerms=null;
    if(input.annualInterestRatePct!==undefined&&input.annualInterestRatePct!==null&&input.annualInterestRatePct!==''){
      const borrowerRisk=num(riskScore(borrower)&&riskScore(borrower).score)??50;
      const term=num(input.termYears)??(borrowerRisk>=55?3:borrowerRisk>=35?5:8);
      const grace=num(input.graceYears)??(term>=7?1:0);
      const rate=num(input.annualInterestRatePct);
      if(rate===null||rate<2||rate>18)
        return{ok:false,code:'BILATERAL_COUNTER_RATE_OUT_OF_RANGE',minimumPct:2,maximumPct:18};
      if(!Number.isInteger(term)||term<3||term>8)
        return{ok:false,code:'BILATERAL_COUNTER_TERM_OUT_OF_RANGE',minimumYears:3,maximumYears:8};
      if(!Number.isInteger(grace)||grace<0||grace>Math.min(1,term-1))
        return{ok:false,code:'BILATERAL_COUNTER_GRACE_OUT_OF_RANGE',maximumGraceYears:1};
      requestedTerms={annualInterestRatePct:rate,termYears:term,graceYears:grace};
    }
    return createBilateralCountryLoanRequest(borrower,lender,amount,input.purpose,
      'PLAYER_BILATERAL_LOAN_REQUEST',input.requestId,requestedTerms);
  }
  function respondToCountryLoanRequest(input){
    input=obj(input)?input:{};
    const player=playerProfile(),requestId=String(input.requestId||'').trim();
    const network=bilateralNetwork(true);
    const request=network.bilateralRequests.find(row=>row&&row.requestId===requestId);
    if(!request)return{ok:false,code:'BILATERAL_LOAN_REQUEST_NOT_FOUND'};
    if(!player||profileId(player)!==request.lenderCountryCode)
      return{ok:false,code:'PLAYER_LENDER_COUNTRY_SCOPE_VIOLATION'};
    if(request.status!=='REQUESTED')return{ok:false,code:'BILATERAL_LOAN_REQUEST_NOT_PENDING'};
    if(turn()>request.expiresTurn){request.status='EXPIRED';request.lastUpdatedTurn=turn();return{ok:false,code:'BILATERAL_LOAN_REQUEST_EXPIRED'};}
    const decision=String(input.decision||'OFFER').trim().toUpperCase();
    if(decision==='REJECT'){
      request.status='REJECTED';request.lastUpdatedTurn=turn();
      request.decisionReason=String(input.reason||'Lender declined the request.').slice(0,240);
      updateBilateralInboxStatus(request,'REJECTED',{decisionReason:request.decisionReason});
      emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_REJECTED',{requestId,
        borrowerCountryCode:request.borrowerCountryCode,lenderCountryCode:request.lenderCountryCode});
      return{ok:true,code:'BILATERAL_LOAN_REQUEST_REJECTED',request:clone(request)};
    }
    if(!['OFFER','COUNTER'].includes(decision))return{ok:false,code:'BILATERAL_LENDER_DECISION_INVALID'};
    const borrower=resolveProfile(request.borrowerCountryCode),lender=resolveProfile(request.lenderCountryCode);
    const amount=num(input.amountUsd)??request.requestedAmountUsd;
    const assessment=assessBilateralCountryLoan(borrower,lender,amount);
    if(!assessment.eligible)return{ok:false,code:'BILATERAL_LOAN_CREDIT_REJECTED',assessment:clone(assessment)};
    if(amount>assessment.maximumLoanUsd+0.01||amount>request.requestedAmountUsd+0.01)
      return{ok:false,code:'BILATERAL_OFFER_EXCEEDS_APPROVED_AMOUNT',
        maximumLoanUsd:Math.min(assessment.maximumLoanUsd,request.requestedAmountUsd)};
    const term=num(input.termYears)??(num(assessment.borrowerRiskScore)>=55?3:num(assessment.borrowerRiskScore)>=35?5:8);
    const grace=num(input.graceYears)??(term>=7?1:0);
    if(!Number.isInteger(term)||term<3||term>8)
      return{ok:false,code:'NPC_BORROWER_TERM_OUT_OF_RANGE',minimumYears:3,maximumYears:8};
    if(!Number.isInteger(grace)||grace<0||grace>Math.min(1,term-1))
      return{ok:false,code:'NPC_BORROWER_GRACE_OUT_OF_RANGE',maximumGraceYears:1};
    const ratePct=num(input.annualInterestRatePct)??npcBilateralRateQuote(borrower,lender,term);
    if(ratePct===null||ratePct<3||ratePct>7)
      return{ok:false,code:'NPC_RATE_OUT_OF_RANGE',minimumPct:3,maximumPct:7,
        message:'NPC counterparties use a stable 3–7% policy band.'};
    request.status='OFFERED';request.offeredAmountUsd=Math.round(amount*100)/100;
    request.annualInterestRatePct=Math.round(ratePct*100)/100;
    request.termYears=term;request.graceYears=grace;
    request.offeredTurn=turn();request.offerExpiresTurn=turn()+30;request.lastUpdatedTurn=turn();
    request.offerSource='PLAYER_LENDER_OFFER';request.assessment=clone(assessment);
    request.decisionReason='Player lender issued terms within its liquidity and credit limits. NPC borrower decision is pending.';
    if(!Array.isArray(request.negotiationHistory))request.negotiationHistory=[];
    request.negotiationHistory.push({turn:turn(),party:'PLAYER_LENDER',action:'OFFER',
      amountUsd:request.offeredAmountUsd,annualInterestRatePct:request.annualInterestRatePct,
      termYears:term,graceYears:grace});
    updateBilateralInboxStatus(request,'OFFERED',{offeredAmountUsd:request.offeredAmountUsd,
      annualInterestRatePct:ratePct,termYears:term,graceYears:grace,offerExpiresTurn:request.offerExpiresTurn});
    emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_OFFERED',{requestId,
      lenderCountryCode:request.lenderCountryCode,borrowerCountryCode:request.borrowerCountryCode,
      amountUsd:request.offeredAmountUsd,annualInterestRatePct:ratePct});
    return{ok:true,code:'BILATERAL_LOAN_OFFER_READY',request:clone(request),assessment:clone(assessment)};
  }
  function acceptBilateralOfferInternal(request,automatic){
    if(!request||request.status!=='OFFERED')return{ok:false,code:'BILATERAL_LOAN_OFFER_NOT_ACCEPTABLE'};
    if(turn()>(num(request.offerExpiresTurn)??request.expiresTurn??-1))return{ok:false,code:'BILATERAL_LOAN_OFFER_EXPIRED'};
    const borrower=resolveProfile(request.borrowerCountryCode),lender=resolveProfile(request.lenderCountryCode);
    if(!borrower||!lender)return{ok:false,code:'COUNTRY_NOT_FOUND'};
    const assessment=assessBilateralCountryLoan(borrower,lender,request.offeredAmountUsd);
    if(!assessment.eligible)return{ok:false,code:'BILATERAL_OFFER_NO_LONGER_ELIGIBLE',assessment:clone(assessment)};
    if(!finance||typeof finance.postBilateralLoanTransaction!=='function')
      return{ok:false,code:'BILATERAL_FINANCE_POSTING_API_UNAVAILABLE'};
    const network=bilateralNetwork(true);
    const contractId='CBL-CONTRACT-'+request.requestId;
    const posted=finance.postBilateralLoanTransaction({
      authorization:'OMEGA_GOVERNMENT_BANKING',operation:'DISBURSE',
      lenderCountryId:request.lenderCountryCode,borrowerCountryId:request.borrowerCountryCode,
      contractId,transactionId:'CBL-DISBURSE-'+request.requestId,
      amountUsd:request.offeredAmountUsd,principalUsd:request.offeredAmountUsd,interestUsd:0
    });
    if(!posted||posted.ok!==true)return{ok:false,code:posted&&posted.code||'BILATERAL_DISBURSEMENT_FAILED',financeResult:clone(posted||null)};
    const contract={contractId,requestId:request.requestId,
      borrowerCountryCode:request.borrowerCountryCode,borrowerCountryName:request.borrowerCountryName,
      lenderCountryCode:request.lenderCountryCode,lenderCountryName:request.lenderCountryName,
      originalPrincipalUsd:request.offeredAmountUsd,outstandingPrincipalUsd:request.offeredAmountUsd,
      accruedInterestUsd:0,annualInterestRatePct:request.annualInterestRatePct,
      termYears:request.termYears,graceYears:request.graceYears,ageYears:0,
      issuedTurn:turn(),lastAccruedTurn:turn(),arrearsUsd:0,daysPastDue:0,
      status:'ACTIVE',settlementCurrencyCode:USD,source:'OMEGA_BILATERAL_SOVEREIGN_NETWORK',
      totalPrincipalPaidUsd:0,totalInterestPaidUsd:0,automaticBorrower:automatic===true};
    network.bilateralContracts.push(contract);
    network.bilateralContracts=network.bilateralContracts.slice(-2048);
    request.status='DISBURSED';request.contractId=contractId;request.disbursedTurn=turn();
    request.lastUpdatedTurn=turn();request.decisionReason='Borrower accepted. Both countries Treasury and Finance ledgers were posted.';
    updateBilateralInboxStatus(request,'DISBURSED',{contractId});
    emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_DISBURSED',{requestId:request.requestId,contractId,
      lenderCountryCode:request.lenderCountryCode,borrowerCountryCode:request.borrowerCountryCode,
      amountUsd:contract.originalPrincipalUsd,financeTransactionId:posted.transactionId});
    return{ok:true,code:'BILATERAL_LOAN_DISBURSED',contract:clone(contract),financeResult:clone(posted)};
  }
  function acceptCountryLoanOffer(input){
    input=obj(input)?input:{};
    const player=playerProfile(),requestId=String(input.requestId||'').trim();
    const network=bilateralNetwork(true),request=network.bilateralRequests.find(row=>row&&row.requestId===requestId);
    if(!request)return{ok:false,code:'BILATERAL_LOAN_REQUEST_NOT_FOUND'};
    if(!player||profileId(player)!==request.borrowerCountryCode)
      return{ok:false,code:'PLAYER_BORROWER_COUNTRY_SCOPE_VIOLATION'};
    return acceptBilateralOfferInternal(request,false);
  }
  function counterCountryLoanOffer(input){
    input=obj(input)?input:{};
    const player=playerProfile(),requestId=String(input.requestId||'').trim();
    const network=bilateralNetwork(true);
    const request=network.bilateralRequests.find(row=>row&&row.requestId===requestId);
    if(!request)return{ok:false,code:'BILATERAL_LOAN_REQUEST_NOT_FOUND'};
    if(!player||profileId(player)!==request.borrowerCountryCode)
      return{ok:false,code:'PLAYER_BORROWER_COUNTRY_SCOPE_VIOLATION'};
    if(request.status!=='OFFERED')return{ok:false,code:'BILATERAL_LOAN_OFFER_NOT_COUNTERABLE'};
    if(turn()>(num(request.offerExpiresTurn)??request.expiresTurn??-1))
      return{ok:false,code:'BILATERAL_LOAN_OFFER_EXPIRED'};
    const rounds=Math.max(0,Math.floor(num(request.negotiationRounds)||0));
    if(rounds>=4)return{ok:false,code:'BILATERAL_NEGOTIATION_LIMIT_REACHED',maximumRounds:4};
    const amount=num(input.amountUsd)??num(request.offeredAmountUsd);
    const ratePct=num(input.annualInterestRatePct);
    const term=num(input.termYears)??num(request.termYears);
    const grace=num(input.graceYears)??num(request.graceYears)??0;
    if(amount===null||amount<=0)return{ok:false,code:'BILATERAL_COUNTER_AMOUNT_INVALID'};
    if(amount>request.requestedAmountUsd+0.01)
      return{ok:false,code:'BILATERAL_COUNTER_EXCEEDS_REQUEST',maximumAmountUsd:request.requestedAmountUsd};
    if(ratePct===null||ratePct<2||ratePct>18)
      return{ok:false,code:'BILATERAL_COUNTER_RATE_OUT_OF_RANGE',minimumPct:2,maximumPct:18};
    if(!Number.isInteger(term)||term<1||term>20)return{ok:false,code:'BILATERAL_COUNTER_TERM_OUT_OF_RANGE'};
    if(!Number.isInteger(grace)||grace<0||grace>Math.min(5,term-1))
      return{ok:false,code:'BILATERAL_COUNTER_GRACE_OUT_OF_RANGE'};
    const borrower=resolveProfile(request.borrowerCountryCode),lender=resolveProfile(request.lenderCountryCode);
    const assessment=assessBilateralCountryLoan(borrower,lender,amount);
    if(!assessment.eligible)return{ok:false,code:'BILATERAL_COUNTER_CREDIT_REJECTED',assessment:clone(assessment)};
    if(amount>assessment.maximumLoanUsd+0.01)
      return{ok:false,code:'BILATERAL_COUNTER_EXCEEDS_CREDIT_LIMIT',maximumAmountUsd:assessment.maximumLoanUsd};
    request.negotiationRounds=rounds+1;request.status='COUNTERED';
    request.counterTerms={amountUsd:Math.round(amount*100)/100,
      annualInterestRatePct:Math.round(ratePct*100)/100,termYears:term,graceYears:grace};
    request.counteredTurn=turn();request.counteredByCountryCode=request.borrowerCountryCode;
    request.lastUpdatedTurn=turn();request.offerExpiresTurn=turn()+30;
    request.decisionReason='Player borrower countered; NPC lender will evaluate its offer under its 3–7% policy. No cash or debt has moved.';
    if(!Array.isArray(request.negotiationHistory))request.negotiationHistory=[];
    request.negotiationHistory.push({turn:turn(),party:'PLAYER_BORROWER',action:'COUNTER',
      amountUsd:request.counterTerms.amountUsd,annualInterestRatePct:request.counterTerms.annualInterestRatePct,
      termYears:term,graceYears:grace,round:request.negotiationRounds});
    updateBilateralInboxStatus(request,'COUNTERED',{counterTerms:clone(request.counterTerms),
      negotiationRounds:request.negotiationRounds,offerExpiresTurn:request.offerExpiresTurn});
    emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_COUNTERED',{requestId,
      borrowerCountryCode:request.borrowerCountryCode,lenderCountryCode:request.lenderCountryCode,
      counterTerms:clone(request.counterTerms),negotiationRounds:request.negotiationRounds});
    return{ok:true,code:'BILATERAL_LOAN_COUNTER_SENT',request:clone(request),assessment:clone(assessment)};
  }
  function repayCountryLoan(input){
    input=obj(input)?input:{};
    const contractId=String(input.contractId||'').trim(),network=bilateralNetwork(true);
    const contract=network.bilateralContracts.find(row=>row&&row.contractId===contractId);
    if(!contract)return{ok:false,code:'BILATERAL_LOAN_CONTRACT_NOT_FOUND'};
    const player=playerProfile();
    if(!player||profileId(player)!==contract.borrowerCountryCode)
      return{ok:false,code:'PLAYER_BORROWER_COUNTRY_SCOPE_VIOLATION'};
    if(['REPAID','CANCELLED','DEFAULTED'].includes(String(contract.status||'').toUpperCase()))
      return{ok:false,code:'BILATERAL_LOAN_CONTRACT_CLOSED'};
    const amount=num(input.amountUsd);
    if(amount===null||amount<=0)return{ok:false,code:'BILATERAL_REPAYMENT_AMOUNT_INVALID'};
    const owed=Math.max(0,num(contract.outstandingPrincipalUsd)||0)+Math.max(0,num(contract.accruedInterestUsd)||0);
    const payment=Math.min(amount,owed);
    if(payment<=0.01)return{ok:false,code:'BILATERAL_NO_OUTSTANDING_BALANCE'};
    const interestPaid=Math.min(Math.max(0,num(contract.accruedInterestUsd)||0),payment);
    const principalPaid=Math.min(Math.max(0,num(contract.outstandingPrincipalUsd)||0),Math.max(0,payment-interestPaid));
    const posted=finance.postBilateralLoanTransaction({
      authorization:'OMEGA_GOVERNMENT_BANKING',operation:'REPAYMENT',
      lenderCountryId:contract.lenderCountryCode,borrowerCountryId:contract.borrowerCountryCode,
      contractId,transactionId:String(input.transactionId||('CBL-REPAY-'+contractId+'-'+turn()+'-'+network.nextSequence++)).slice(0,160),
      amountUsd:payment,principalUsd:principalPaid,interestUsd:interestPaid
    });
    if(!posted||posted.ok!==true)return{ok:false,code:posted&&posted.code||'BILATERAL_REPAYMENT_FAILED',financeResult:clone(posted||null)};
    contract.outstandingPrincipalUsd=Math.max(0,contract.outstandingPrincipalUsd-principalPaid);
    contract.accruedInterestUsd=Math.max(0,contract.accruedInterestUsd-interestPaid);
    contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
    contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
    contract.lastServiceTurn=turn();contract.arrearsUsd=Math.max(0,(num(contract.arrearsUsd)||0)-payment);
    if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
      contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';
      contract.repaidTurn=turn();contract.daysPastDue=0;
    }else if(contract.arrearsUsd<=0.01)contract.status='ACTIVE';
    const clearing=recordCentralBankLoanSettlement({transactionId:posted.transactionId||String(input.transactionId||('CBL-REPAY-'+contractId+'-'+turn())),
      borrowerCountryCode:contract.borrowerCountryCode,lenderType:'COUNTRY_CENTRAL_BANK',
      lenderId:contract.lenderCountryCode,lenderCountryCode:contract.lenderCountryCode,
      contractId,amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid});
    if(clearing.ok)contract.lastClearingSettlementId=clearing.settlementId;
    else{contract.status='RECONCILIATION_REQUIRED';contract.lastError=clearing.code||'CENTRAL_BANK_CLEARING_FAILED';}
    emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_LOAN_REPAID',{contractId,
      borrowerCountryCode:contract.borrowerCountryCode,lenderCountryCode:contract.lenderCountryCode,
      amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid});
    return{ok:true,code:'BILATERAL_REPAYMENT_POSTED',contract:clone(contract),financeResult:clone(posted)};
  }
  function getCountryBilateralLoans(countryValue){
    const identity=centralBankByCode.get(norm(countryValue));
    if(!identity)return{countryCode:null,requests:[],incomingRequests:[],offersReceived:[],contracts:[]};
    const network=bilateralNetwork(false)||{bilateralRequests:[],bilateralContracts:[]};
    const rows=network.bilateralRequests||[],contracts=network.bilateralContracts||[];
    return clone({countryCode:identity.countryCode,
      requests:rows.filter(row=>row.borrowerCountryCode===identity.countryCode||row.lenderCountryCode===identity.countryCode),
      incomingRequests:rows.filter(row=>row.lenderCountryCode===identity.countryCode&&['REQUESTED','COUNTERED'].includes(row.status)),
      offersReceived:rows.filter(row=>row.borrowerCountryCode===identity.countryCode&&['OFFERED','COUNTERED'].includes(row.status)),
      contracts:contracts.filter(row=>row.borrowerCountryCode===identity.countryCode||row.lenderCountryCode===identity.countryCode)});
  }
  function processAutonomousBilateralLoanDecisions(event){
    const network=bilateralNetwork(true),detail=event&&event.detail||{};
    const currentTurnValue=num(detail.simulationTurn)??num(detail.turn)??turn();
    if(currentTurnValue%5!==0||currentTurnValue===network.lastBilateralDecisionTurn)
      return{ok:true,skipped:true,processed:0,offered:0,accepted:0,rejected:0};
    network.lastBilateralDecisionTurn=currentTurnValue;
    const rows=network.bilateralRequests||[],playerCode=profileId(playerProfile());
    let processed=0,offered=0,accepted=0,rejected=0;
    const batch=Math.min(12,rows.length);
    for(let count=0;count<batch;count++){
      if(!rows.length)break;
      const index=network.bilateralDecisionCursor%rows.length;
      network.bilateralDecisionCursor=(index+1)%rows.length;
      const request=rows[index];
      if(!request)continue;
      if(currentTurnValue>(num(request.offerExpiresTurn)??num(request.expiresTurn)??-1)
        &&['REQUESTED','OFFERED','COUNTERED'].includes(request.status)){
        request.status='EXPIRED';request.lastUpdatedTurn=currentTurnValue;
        updateBilateralInboxStatus(request,'EXPIRED',{decisionReason:'Loan offer/request expired before acceptance.'});
        continue;
      }
      const borrower=resolveProfile(request.borrowerCountryCode),lender=resolveProfile(request.lenderCountryCode);
      if(!borrower||!lender)continue;
      if(request.status==='COUNTERED'&&request.borrowerCountryCode===playerCode&&request.lenderCountryCode!==playerCode){
        const counter=request.counterTerms||{},amount=Math.min(num(counter.amountUsd)||0,request.requestedAmountUsd);
        const assessment=assessBilateralCountryLoan(borrower,lender,amount);processed++;
        if(!assessment.eligible){
          request.status='REJECTED';request.lastUpdatedTurn=currentTurnValue;
          request.decisionReason=(assessment.reasons||[]).join(' ')||'NPC lender declined after credit review.';
          updateBilateralInboxStatus(request,'REJECTED',{decisionReason:request.decisionReason});rejected++;continue;
        }
        const requestedTerm=num(counter.termYears)||5;
        const referenceRate=npcBilateralRateQuote(borrower,lender,requestedTerm);
        const playerRate=num(counter.annualInterestRatePct);
        const askedGrace=num(counter.graceYears)||0;
        const amountWithinLimit=amount>0&&amount<=assessment.maximumLoanUsd+0.01;
        const termWithinPolicy=Number.isInteger(requestedTerm)&&requestedTerm>=3&&requestedTerm<=8;
        const graceWithinPolicy=Number.isInteger(askedGrace)&&askedGrace>=0&&askedGrace<=1;
        const acceptCounter=amountWithinLimit&&termWithinPolicy&&graceWithinPolicy&&
          playerRate!==null&&playerRate>=referenceRate&&playerRate<=7;
        request.lastUpdatedTurn=currentTurnValue;
        if(acceptCounter){
          request.status='OFFERED';request.offeredAmountUsd=Math.round(amount*100)/100;
          request.annualInterestRatePct=Math.round(playerRate*100)/100;
          request.termYears=requestedTerm;request.graceYears=askedGrace;
          request.offerSource='NPC_LENDER_ACCEPTED_PLAYER_COUNTER';
          request.decisionReason='NPC lender accepted the player terms because the proposed rate covers its risk-based minimum and the amount and maturity fit its policy.';
        }else{
          const rounds=Math.max(0,Math.floor(num(request.negotiationRounds)||0));
          if(rounds>=4){
            request.status='REJECTED';request.decisionReason='NPC lender declined after the negotiation limit; the requested rate, amount or maturity remained outside its policy.';
            updateBilateralInboxStatus(request,'REJECTED',{decisionReason:request.decisionReason});rejected++;continue;
          }
          const minimumRate=3;
          const proposedRate=playerRate===null?minimumRate:Math.max(minimumRate,Math.min(7,playerRate));
          // Split the rate difference. In exchange for the lower rate the NPC may shorten maturity
          // and reduce the requested grace period, while keeping the amount within credit headroom.
          const compromiseRate=Math.round(Math.max(minimumRate,Math.min(referenceRate,(referenceRate+proposedRate)/2))*100)/100;
          const preferredTerm=num(assessment.borrowerRiskScore)>=55?3:num(assessment.borrowerRiskScore)>=35?5:8;
          const compromiseTerm=Math.max(3,Math.min(requestedTerm,preferredTerm));
          const compromiseGrace=Math.min(askedGrace,compromiseTerm>=7?1:0);
          const compromiseAmount=Math.round(Math.min(amount,assessment.maximumLoanUsd,request.requestedAmountUsd)*100)/100;
          request.status='OFFERED';request.offeredAmountUsd=compromiseAmount;
          request.annualInterestRatePct=compromiseRate;
          request.termYears=compromiseTerm;request.graceYears=compromiseGrace;
          request.offerSource='NPC_LENDER_COUNTER';
          request.decisionReason='NPC lender countered with a compromise rate and a shorter maturity/grace period to keep the loan inside its 3–7% credit policy.';
        }
        request.offeredTurn=currentTurnValue;request.offerExpiresTurn=currentTurnValue+30;request.lastUpdatedTurn=currentTurnValue;
        if(!Array.isArray(request.negotiationHistory))request.negotiationHistory=[];
        request.negotiationHistory.push({turn:currentTurnValue,party:'NPC_LENDER',
          action:request.offerSource==='NPC_LENDER_ACCEPTED_PLAYER_COUNTER'?'ACCEPT_COUNTER':'COUNTER',
          amountUsd:request.offeredAmountUsd,annualInterestRatePct:request.annualInterestRatePct,
          termYears:request.termYears,graceYears:request.graceYears});
        updateBilateralInboxStatus(request,'OFFERED',{offeredAmountUsd:request.offeredAmountUsd,
          annualInterestRatePct:request.annualInterestRatePct,termYears:request.termYears,
          graceYears:request.graceYears,offerExpiresTurn:request.offerExpiresTurn,
          decisionReason:request.decisionReason});
        offered++;continue;
      }
      if(request.status==='OFFERED'&&request.lenderCountryCode===playerCode&&request.borrowerCountryCode!==playerCode){
        processed++;
        const assessment=assessBilateralCountryLoan(borrower,lender,request.offeredAmountUsd);
        const rate=num(request.annualInterestRatePct),term=num(request.termYears),grace=num(request.graceYears)||0;
        const termsOk=rate!==null&&rate>=3&&rate<=7&&Number.isInteger(term)&&term>=3&&term<=8&&
          Number.isInteger(grace)&&grace>=0&&grace<=1;
        if(assessment.eligible&&termsOk&&num(request.offeredAmountUsd)<=assessment.maximumLoanUsd+0.01){
          const result=acceptBilateralOfferInternal(request,true);
          if(result.ok)accepted++;
          else{request.status='RECONCILIATION_REQUIRED';request.lastError=result.code;request.lastUpdatedTurn=currentTurnValue;}
        }else{
          request.status='REJECTED';request.lastUpdatedTurn=currentTurnValue;rejected++;
          request.decisionReason='NPC borrower rejected this offer because its amount, maturity, interest or credit ceiling falls outside the 3–7% policy.';
          updateBilateralInboxStatus(request,'REJECTED',{decisionReason:request.decisionReason});
        }
        continue;
      }
      if(request.status!=='REQUESTED'||request.lenderCountryCode===playerCode)continue;
      const assessment=assessBilateralCountryLoan(borrower,lender,request.requestedAmountUsd);processed++;
      if(!assessment.eligible){
        request.status='REJECTED';request.lastUpdatedTurn=currentTurnValue;
        request.decisionReason=assessment.reasons.join(' ');
        updateBilateralInboxStatus(request,'REJECTED',{decisionReason:request.decisionReason});rejected++;continue;
      }
      const term=num(assessment.borrowerRiskScore)>=55?3:num(assessment.borrowerRiskScore)>=35?5:8;
      const rate=npcBilateralRateQuote(borrower,lender,term);
      request.status='OFFERED';request.offeredAmountUsd=Math.round(assessment.maximumLoanUsd*100)/100;
      request.annualInterestRatePct=rate;request.termYears=term;request.graceYears=term>=7?1:0;
      request.offeredTurn=currentTurnValue;request.offerExpiresTurn=currentTurnValue+30;
      request.lastUpdatedTurn=currentTurnValue;request.assessment=clone(assessment);
      request.offerSource='NPC_LENDER_OFFER';
      request.decisionReason='NPC lender approved using comparable credit evidence and protected Treasury liquidity. Rate is deterministic and within 3–7%.';
      if(!Array.isArray(request.negotiationHistory))request.negotiationHistory=[];
      request.negotiationHistory.push({turn:currentTurnValue,party:'NPC_LENDER',action:'OFFER',
        amountUsd:request.offeredAmountUsd,annualInterestRatePct:rate,termYears:term,graceYears:request.graceYears});
      updateBilateralInboxStatus(request,'OFFERED',{offeredAmountUsd:request.offeredAmountUsd,
        annualInterestRatePct:rate,termYears:term,graceYears:request.graceYears,offerExpiresTurn:request.offerExpiresTurn});
      offered++;
      if(request.borrowerCountryCode!==playerCode){
        const result=acceptBilateralOfferInternal(request,true);
        if(result.ok)accepted++;
        else{request.status='RECONCILIATION_REQUIRED';request.lastError=result.code;request.lastUpdatedTurn=currentTurnValue;}
      }
    }
    if(processed||offered||rejected)emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_NPC_DECISIONS',{
      turn:currentTurnValue,processed,offered,accepted,rejected});
    return{ok:true,turn:currentTurnValue,processed,offered,accepted,rejected};
  }
  function processBilateralCountryLoanContracts(event){
    const network=bilateralNetwork(true),detail=event&&event.detail||{};
    const currentTurnValue=num(detail.simulationTurn)??num(detail.turn)??turn();
    const stepMs=Math.max(0,num(detail.stepDurationMs)??num(detail.durationMs)??DAY_MS);
    const rows=network.bilateralContracts||[];
    if(!rows.length||stepMs<=0)return{ok:true,processed:0,paidUsd:0};
    const batch=Math.min(32,rows.length);
    let processed=0,paidUsd=0,failures=0;
    for(let count=0;count<batch;count++){
      const index=network.bilateralContractCursor%rows.length;
      network.bilateralContractCursor=(index+1)%rows.length;
      const contract=rows[index];
      if(!contract||['REPAID','CANCELLED','DEFAULTED'].includes(String(contract.status||'').toUpperCase()))continue;
      const last=num(contract.lastAccruedTurn)??num(contract.issuedTurn)??currentTurnValue;
      if(currentTurnValue<=last)continue;
      const elapsedTurns=currentTurnValue-last;
      const elapsedMs=stepMs*elapsedTurns,years=elapsedMs/YEAR_MS;
      if(years<=0)continue;
      const principal=Math.max(0,num(contract.outstandingPrincipalUsd)||0);
      const priorInterest=Math.max(0,num(contract.accruedInterestUsd)||0);
      const interest=principal*Math.max(0,num(contract.annualInterestRatePct)||0)/100*years;
      if(interest>0.000001){
        const posted=finance&&typeof finance.postBilateralLoanTransaction==='function'
          ?finance.postBilateralLoanTransaction({authorization:'OMEGA_GOVERNMENT_BANKING',operation:'INTEREST_ACCRUAL',
            lenderCountryId:contract.lenderCountryCode,borrowerCountryId:contract.borrowerCountryCode,
            contractId:contract.contractId,transactionId:'CBL-INT-'+contract.contractId+'-TURN-'+currentTurnValue,
            amountUsd:interest,principalUsd:0,interestUsd:interest})
          :{ok:false,code:'BILATERAL_FINANCE_POSTING_API_UNAVAILABLE'};
        if(!posted||posted.ok!==true){contract.status='RECONCILIATION_REQUIRED';contract.lastError=posted&&posted.code||'INTEREST_POST_FAILED';failures++;continue;}
      }
      contract.accruedInterestUsd=priorInterest+interest;
      const age=Math.max(0,num(contract.ageYears)||0)+years;
      contract.ageYears=age;
      // Once Finance confirms interest accrual, advance this checkpoint before attempting
      // payment. A failed repayment must not re-accrue the same elapsed period on retry.
      contract.lastAccruedTurn=currentTurnValue;
      const term=Math.max(1/365,num(contract.termYears)||1);
      const grace=Math.max(0,num(contract.graceYears)||0);
      const remaining=Math.max(1/365,term-age);
      const arrearsBefore=Math.max(0,num(contract.arrearsUsd)||0);
      const ageDays=age*365;
      const previousPaymentAgeDays=num(contract.paymentAgeDays)??Math.max(0,(age-years)*365);
      const graceEndDays=grace*365;
      const dueMonths=Math.max(0,Math.floor(Math.max(0,ageDays-graceEndDays)/30)-Math.floor(Math.max(0,previousPaymentAgeDays-graceEndDays)/30));
      contract.paymentAgeDays=ageDays;
      let scheduledDue=age<=grace?arrearsBefore:
        (dueMonths>0?Math.max(monthlyInstallment(principal,num(contract.annualInterestRatePct)||0,Math.max(1,Math.ceil(remaining*12)))*dueMonths,contract.accruedInterestUsd)+arrearsBefore:arrearsBefore);
      if(age>=term)scheduledDue=principal+contract.accruedInterestUsd+arrearsBefore;
      const due=Math.max(0,Math.min(principal+contract.accruedInterestUsd+arrearsBefore,scheduledDue));
      let contractPayment=0,clearingPending=false;
      if(due>0.01){
        const borrower=resolveProfile(contract.borrowerCountryCode);
        const snapshot=bilateralFinanceSnapshot(borrower);
        const available=snapshot.ok?Math.max(0,snapshot.cashUsd-snapshot.protectedReserveUsd-snapshot.reservedUsd):0;
        const payment=Math.min(due,available);
        if(payment>0.01){
          const interestPaid=Math.min(contract.accruedInterestUsd,payment);
          const principalPaid=Math.min(principal,Math.max(0,payment-interestPaid));
          const posted=finance.postBilateralLoanTransaction({authorization:'OMEGA_GOVERNMENT_BANKING',operation:'REPAYMENT',
            lenderCountryId:contract.lenderCountryCode,borrowerCountryId:contract.borrowerCountryCode,
            contractId:contract.contractId,transactionId:'CBL-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
            amountUsd:payment,principalUsd:principalPaid,interestUsd:interestPaid});
          if(posted&&posted.ok){
            contract.outstandingPrincipalUsd=Math.max(0,principal-principalPaid);
            contract.accruedInterestUsd=Math.max(0,contract.accruedInterestUsd-interestPaid);
            contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
            contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
            contract.lastServiceTurn=currentTurnValue;paidUsd+=payment;contractPayment=payment;
            const clearing=recordCentralBankLoanSettlement({transactionId:'CBL-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
              borrowerCountryCode:contract.borrowerCountryCode,lenderType:'COUNTRY_CENTRAL_BANK',
              lenderId:contract.lenderCountryCode,lenderCountryCode:contract.lenderCountryCode,
              contractId:contract.contractId,amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid});
            if(clearing.ok)contract.lastClearingSettlementId=clearing.settlementId;
            else{clearingPending=true;contract.lastError=clearing.code||'CENTRAL_BANK_CLEARING_FAILED';failures++;}
          }else{contract.status='RECONCILIATION_REQUIRED';contract.lastError=posted&&posted.code||'REPAYMENT_POST_FAILED';contract.arrearsUsd=Math.max(0,due);failures++;continue;}
        }
      }
      const unpaidDue=Math.max(0,due-contractPayment);
      if(unpaidDue>0.01){
        contract.arrearsUsd=unpaidDue;
        contract.daysPastDue=(num(contract.daysPastDue)||0)+elapsedMs/DAY_MS;
        contract.status=contract.daysPastDue>=180?'DEFAULTED':'ARREARS';
        if(contract.status==='DEFAULTED')contract.defaultedTurn=currentTurnValue;
      }else if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
        contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;
        contract.arrearsUsd=0;contract.status='REPAID';contract.repaidTurn=currentTurnValue;
      }else{
        contract.arrearsUsd=0;
        contract.status=age<=grace?'ACTIVE':'PAYMENT_DUE';
        contract.daysPastDue=0;
      }
      if(clearingPending)contract.status='RECONCILIATION_REQUIRED';
      contract.lastAccruedTurn=currentTurnValue;processed++;
    }
    if(processed||failures)emitLedgerEvent('OMEGA_BILATERAL_SOVEREIGN_CONTRACTS_PROCESSED',{
      turn:currentTurnValue,processed,paidUsd,failures});
    return{ok:failures===0,turn:currentTurnValue,processed,paidUsd,failures};
  }
  function recordCentralBankLoanSettlement(input){
    input=obj(input)?input:{};
    const transactionId=String(input.transactionId||'').trim().slice(0,160);
    const borrower=resolveProfile(input.borrowerCountryCode||input.countryCode);
    const amount=num(input.amountUsd),principal=num(input.principalPaidUsd),interest=num(input.interestPaidUsd);
    if(!transactionId||!borrower||amount===null||amount<=0||principal===null||interest===null||principal<0||interest<0||Math.abs(principal+interest-amount)>0.02)
      return{ok:false,code:'CENTRAL_BANK_CLEARING_INPUT_INVALID'};
    const network=institutionNetwork(true);
    network.centralBankClearingLedger=Array.isArray(network.centralBankClearingLedger)?network.centralBankClearingLedger:[];
    network.centralBankClearingByTransactionId=obj(network.centralBankClearingByTransactionId)?network.centralBankClearingByTransactionId:{};
    const storageKey='
    const identity=centralBankByCode.get(norm(countryValue));
    if(!identity)return null;
    const profile=resolveProfile(identity.countryCode),centralBank=getCentralBank(identity.countryCode);
    const policy=centralBank&&centralBank.policy||{};
    const policyRate=num(policy.annualPolicyRatePct)??num(policy.policyRatePct)??num(policy.interestRatePct)??5;
    const borrowerRisk=profile?riskScore(profile):{score:null};
    const riskPremium=clamp((num(borrowerRisk.score)??45)*0.025,0.5,3);
    const depositRatePct=Math.max(0,policyRate-1.5);
    const primeLendingRatePct=policyRate+2.5;
    const smallBusinessRatePct=policyRate+2.5+riskPremium;
    const householdCreditRatePct=policyRate+3.5+riskPremium;
    const netInterestSpreadPct=Math.round((primeLendingRatePct-depositRatePct)*100)/100;
    const spreadStatus=netInterestSpreadPct<3?'THIN':netInterestSpreadPct>5?'WIDE':'HEALTHY';
    return{countryCode:identity.countryCode,countryName:identity.countryName,currencyCode:centralBank&&centralBank.currencyCode||null,
      centralBank:centralBank,commercialBanks:[
        {bankId:identity.countryCode+'-PUBLIC-COMMERCIAL',name:identity.countryName+' Public Commercial Banking Network',
          ownership:'PUBLIC',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','SOVEREIGN_SECURITIES','SME_CREDIT']},
        {bankId:identity.countryCode+'-PRIVATE-COMMERCIAL',name:identity.countryName+' Private Commercial Banking Network',
          ownership:'PRIVATE',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','HOUSEHOLD_CREDIT','BUSINESS_CREDIT']},
        {bankId:identity.countryCode+'-DEVELOPMENT',name:identity.countryName+' Development Finance Network',
          ownership:'DEVELOPMENT_FINANCE',status:'SIMULATION_COUNTERPART',products:['INFRASTRUCTURE','INDUSTRY','EXPORT_FINANCE']}
      ],
      modeledRates:{policyRatePct:policyRate,depositRatePct,primeLendingRatePct,smallBusinessRatePct,
        householdCreditRatePct,sovereignRiskPremiumPct:riskPremium},
      rateGuidance:{targetNetInterestSpreadMinPct:3,targetNetInterestSpreadMaxPct:5,
        netInterestSpreadPct,spreadStatus,
        depositRateAdvice:'Keep deposit returns competitive without consuming the full lending margin.',
        lendingRateAdvice:spreadStatus==='THIN'?'The modeled lending margin is thin; reduce funding costs or improve efficiency before expanding credit.':
          spreadStatus==='WIDE'?'The modeled margin is wide; excessive pricing can reduce demand and increase defaults.':
          'The policy-to-prime spread is within the target range of 3–5 percentage points.',
        guidanceSource:'OMEGA_GAME_POLICY_GUIDANCE_NOT_A_REAL_MARKET_QUOTE'},
      balanceSheet:{depositsUsd:null,loansUsd:null,capitalUsd:null,nplPct:null,
        status:'NO_VERIFIED_OPENING_COMMERCIAL_BANK_BALANCE_SHEET'},
      rateSource:'GAME_POLICY_PLUS_MODELED_SPREAD_NOT_A_REAL_BANK_QUOTE',
      balanceSheetSource:'UNAVAILABLE_NO_OPENING_BALANCE_INVENTED'};
  }
  function getDomesticBankingDirectory(){
    return centralBankRoster.map(row=>getDomesticBankingSystem(row.countryCode)).filter(Boolean);
  }
  function getCountryLoanPolicy(countryValue){
    const profile=resolveProfile(countryValue);
    if(!profile)return null;
    const macro=creditMacro(profile),risk=riskScore(profile),bank=getDomesticBankingSystem(profileId(profile));
    const debtToGdp=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const gdp=num(macro&&macro.gdpUsd),debt=num(macro&&macro.creditDebtUsd);
    const confidence=num(risk&&risk.dataConfidencePct)??0,evidence=num(risk&&risk.evidenceCount)??0,score=num(risk&&risk.score);
    const borrowerReasons=[];
    if(gdp===null||gdp<=0)borrowerReasons.push('GDP evidence is unavailable.');
    if(macro.creditDataComparable!==true||debt===null||debt<0)borrowerReasons.push('Comparable live or same-source, same-year public debt and GDP are unavailable.');
    if(confidence<45||evidence<2)borrowerReasons.push('Credit evidence is too incomplete for a safe sovereign borrowing limit.');
    if(debtToGdp!==null&&debtToGdp>=220)borrowerReasons.push('Debt-to-GDP is at or above the bilateral credit guardrail.');
    if(inflation!==null&&inflation>=55)borrowerReasons.push('Inflation stress is above the borrowing guardrail.');
    if(score!==null&&score>=82)borrowerReasons.push('Sovereign risk is above the lending network guardrail.');
    const borrowerEligible=borrowerReasons.length===0;
    const debtHeadroom=gdp!==null&&debt!==null?Math.max(0,gdp*2-debt):0;
    const borrowerMaximumUsd=borrowerEligible?Math.max(0,Math.min(gdp*0.015,debtHeadroom)):0;
    const termYears=score===null?5:(score<35?8:score<55?5:3);
    const rateRisk=score??50;
    const rateFloor=score===null?3:(rateRisk<35?3:rateRisk<50?4:rateRisk<65?5:6);
    const rateCeiling=score===null?7:(rateRisk<35?5:rateRisk<50?6:7);
    const indicativeRate=bilateralRateQuote(profile,profile,termYears);
    const liquidity=bilateralFinanceSnapshot(profile),lenderReasons=[];
    if(!liquidity.ok)lenderReasons.push('Treasury liquidity is unavailable.');
    else if(liquidity.availableToLendUsd<=0)lenderReasons.push('All Treasury cash is protected by reserves or pending payments.');
    if(score!==null&&score>=82)lenderReasons.push('The country risk score is too high to extend new credit.');
    if(debtToGdp!==null&&debtToGdp>=260)lenderReasons.push('The lender debt-to-GDP guardrail has been reached.');
    if(inflation!==null&&inflation>=60)lenderReasons.push('Inflation stress is too high for a new lending commitment.');
    const lenderEligible=lenderReasons.length===0&&liquidity.ok&&liquidity.availableToLendUsd>0;
    const maximumLendingUsd=lenderEligible?Math.max(0,liquidity.availableToLendUsd*0.35):0;
    const avoidBorrowing=!borrowerEligible||(debtToGdp!==null&&debtToGdp>=150)||
      (inflation!==null&&inflation>=20)||(score!==null&&score>=70);
    const avoidReasons=borrowerReasons.slice();
    if(debtToGdp!==null&&debtToGdp>=150)avoidReasons.push('Debt is high relative to GDP; prioritise revenue and refinancing before adding new liabilities.');
    if(inflation!==null&&inflation>=20)avoidReasons.push('High inflation may weaken the currency and raise the domestic cost of foreign-currency debt.');
    if(score!==null&&score>=70)avoidReasons.push('Elevated sovereign risk may make new borrowing expensive or difficult to refinance.');
    if(!avoidReasons.length)avoidReasons.push('Avoid borrowing for recurring operating losses or projects without a credible repayment source.');
    return{
      countryCode:profileId(profile),countryName:profile.name,
      characteristics:{gdpUsd:gdp,publicDebtUsd:num(macro&&macro.debtUsd),creditComparableDebtUsd:debt,
        debtToGdpPct:debtToGdp,inflationPct:inflation,gdpGrowthPct:num(macro&&macro.gdpGrowthPct),
        reservesUsd:num(macro&&macro.reservesUsd),reservesToGdpPct:num(macro&&macro.reservesToGdpPct),
        fiscalBalanceUsd:num(macro&&macro.fiscalBalanceUsd),fiscalBalanceToGdpPct:num(macro&&macro.fiscalBalanceToGdpPct),
        tradeBalanceUsd:num(macro&&macro.tradeBalanceUsd),population:num(macro&&macro.population),
        gdpPerCapitaUsd:num(macro&&macro.gdpPerCapitaUsd),currencyCode:currencyCode(profile)||null,
        dataConfidencePct:confidence,evidenceCount:evidence,creditDataComparable:macro.creditDataComparable===true,
        referenceStatus:macro.referenceStatus||'GAME_STATE_OR_PROFILE'},
      risk:{score,band:score===null?'UNKNOWN':score<35?'LOW':score<55?'MODERATE':score<70?'HIGH':'VERY_HIGH',
        confidence:risk&&risk.confidence||'LOW'},
      borrower:{eligible:borrowerEligible,maximumLoanUsd:borrowerMaximumUsd,recommendedTermYears:termYears,
        recommendedRateMinPct:rateFloor,recommendedRateMaxPct:rateCeiling,indicativeRatePct:indicativeRate,
        avoidNewBorrowing:avoidBorrowing,reasons:borrowerReasons,
        whenToBorrow:'Borrow for productive infrastructure, power, transport, exports, food security or a temporary balance-of-payments shock only when the project or fiscal plan can repay principal and interest.',
        whenToAvoid:avoidReasons},
      lender:{eligible:lenderEligible,treasuryUsd:liquidity.cashUsd??null,
        protectedReserveUsd:liquidity.protectedReserveUsd??null,reservedPaymentsUsd:liquidity.reservedUsd??null,
        availableToLendUsd:liquidity.availableToLendUsd??null,maximumLendingUsd,
        reasons:lenderReasons,
        whenToLend:lenderEligible?'Lend only the cash remaining after reserves and payment holds. Protect domestic payroll, essential imports and debt service.':
          'Avoid new lending until Treasury liquidity, debt burden, inflation or credit evidence improves.',
        whenToAvoid:'Do not lend funds needed for domestic payroll, essential imports, debt service or statutory reserves; decline weak or sanctioned counterparties.'},
      bank:bank?{policyRatePct:bank.modeledRates.policyRatePct,depositRatePct:bank.modeledRates.depositRatePct,
        primeLendingRatePct:bank.modeledRates.primeLendingRatePct,smallBusinessRatePct:bank.modeledRates.smallBusinessRatePct,
        householdCreditRatePct:bank.modeledRates.householdCreditRatePct,
        targetNetInterestSpreadMinPct:bank.rateGuidance.targetNetInterestSpreadMinPct,
        targetNetInterestSpreadMaxPct:bank.rateGuidance.targetNetInterestSpreadMaxPct,
        netInterestSpreadPct:bank.rateGuidance.netInterestSpreadPct,spreadStatus:bank.rateGuidance.spreadStatus,
        depositRateAdvice:bank.rateGuidance.depositRateAdvice,lendingRateAdvice:bank.rateGuidance.lendingRateAdvice,
        balanceSheetStatus:bank.balanceSheet.status}:null,
      negotiation:{npcRateMinPct:3,npcRateMaxPct:7,playerNegotiationMinPct:2,
        playerNegotiationMaxPct:18,playerOnly:true,npcTermsAreDeterministic:true},
      policyBasis:'OMEGA_GAMEPLAY_RISK_AND_LIQUIDITY_RULES_NOT_OFFICIAL_SOVEREIGN_CREDIT_RATINGS'
    };
  }
  function npcLoanNeedScore(facts) {
    if(!facts||!facts.economicDataAvailable||num(facts.dataConfidencePct)===null||facts.dataConfidencePct<45)return null;
    let score=0,evidence=0;
    if(num(facts.fiscalBalanceToGdpPct)!==null){score+=facts.fiscalBalanceToGdpPct<=-5?35:facts.fiscalBalanceToGdpPct<=-2?24:facts.fiscalBalanceToGdpPct<0?12:0;evidence++;}
    if(num(facts.reservesToGdpPct)!==null){score+=facts.reservesToGdpPct<5?30:facts.reservesToGdpPct<10?22:facts.reservesToGdpPct<20?12:0;evidence++;}
    if(num(facts.gdpGrowthPct)!==null){score+=facts.gdpGrowthPct<0?24:facts.gdpGrowthPct<2?16:facts.gdpGrowthPct<3?8:0;evidence++;}
    if(num(facts.debtToGdpPct)!==null){score+=facts.debtToGdpPct>180?18:facts.debtToGdpPct>120?12:0;evidence++;}
    if(num(facts.inflationPct)!==null){score+=facts.inflationPct>20?18:facts.inflationPct>10?10:0;evidence++;}
    return evidence>=3?score:null;
  }
  function processAutonomousLoanNeeds(event) {
    if(centralBankRoster.length!==197)return{ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',processed:0};
    const network=institutionNetwork(true);
    const currentTurnValue=num(event&&event.detail&&event.detail.simulationTurn)
      ??num(event&&event.detail&&event.detail.turn)??turn();
    if(currentTurnValue%5!==0||currentTurnValue===network.lastNpcScanTurn)return{ok:true,skipped:true,processed:0};
    network.lastNpcScanTurn=currentTurnValue;
    const wb=worldBankApi();if(!wb||typeof wb.getCountryFacts!=='function')return{ok:false,code:'IB_REFERENCE_ENGINE_UNAVAILABLE',processed:0};
    const playerCode=playerProfile()&&profileId(playerProfile());
    let processed=0,created=0;
    const batch=Math.min(12,centralBankRoster.length);
    for(let count=0;count<batch;count++){
      const index=network.npcRosterCursor%centralBankRoster.length;
      network.npcRosterCursor=(index+1)%centralBankRoster.length;
      const identity=centralBankRoster[index];
      if(!identity||identity.countryCode===playerCode)continue;
      const last=num(network.lastNpcRequestTurnByCountry[identity.countryCode]);
      if(last!==null&&currentTurnValue-last<120)continue;
      const facts=wb.getCountryFacts(identity.countryCode);
      const needScore=npcLoanNeedScore(facts);
      processed++;
      if(needScore===null||needScore<35)continue;
      const gdp=num(facts.gdpUsd),reserves=num(facts.reservesUsd);
      const estimate=gdp!==null&&gdp>0?Math.min(gdp*0.003,reserves!==null&&reserves>0?reserves*0.02:gdp*0.001):0;
      if(estimate<=0)continue;
      const requestId='NPC-IB-'+identity.countryCode+'-'+currentTurnValue;
      const application={
        requestId,institutionId:'IB_NETWORK',institutionName:'International Banking Network',
        programId:'AUTONOMOUS_STABILISATION',programLabel:'Autonomous sovereign financing need',
        countryCode:identity.countryCode,countryName:identity.countryName,
        amountUsd:Math.round(estimate*100)/100,status:'NPC_NEED_ROUTED',
        needScore,assessment:clone(facts),decisionReason:'Autonomous country policy detected a financing gap from published and current economic indicators.',
        createdTurn:currentTurnValue,lastUpdatedTurn:currentTurnValue,source:'NPC_AUTONOMOUS_LOAN_NEED'
      };
      network.applications.push(application);
      network.lastNpcRequestTurnByCountry[identity.countryCode]=currentTurnValue;
      routeFinancingRequest({
        requestId,countryCode:identity.countryCode,amountUsd:application.amountUsd,
        institutionId:'IB_NETWORK',institutionName:application.institutionName,
        purpose:'autonomous-stabilisation',source:'NPC_AUTONOMOUS_LOAN_NEED',excludePlayer:true
      });
      if(!network.lastBilateralRequestTurnByCountry)network.lastBilateralRequestTurnByCountry={};
      const lastBilateral=num(network.lastBilateralRequestTurnByCountry[identity.countryCode]);
      if(lastBilateral===null||currentTurnValue-lastBilateral>=120){
        const donors=getInternationalBankingRankings().topDonors||[];
        for(const donor of donors){
          const lender=resolveProfile(donor.countryCode);
          if(!lender||profileId(lender)===identity.countryCode)continue;
          const bilateral=createBilateralCountryLoanRequest(resolveProfile(identity.countryCode),lender,
            application.amountUsd,'autonomous-stabilisation','NPC_AUTONOMOUS_COUNTRY_LOAN',
            'NPC-CBL-'+identity.countryCode+'-'+profileId(lender)+'-'+currentTurnValue);
          if(bilateral&&bilateral.ok){network.lastBilateralRequestTurnByCountry[identity.countryCode]=currentTurnValue;break;}
        }
      }
      created++;
    }
    network.applications=network.applications.slice(-512);
    if(created)emitLedgerEvent('OMEGA_IB_NPC_LOAN_NEEDS_ROUTED',{
      turn:currentTurnValue,created,playerNotifications:0
    });
    return{ok:true,turn:currentTurnValue,processed,created,playerNotifications:0};
  }

  function institutionAssessment(profile, definition) {
    const macro = creditMacro(profile);
    const risk = riskScore(profile);
    const network = institutionNetwork(false) || { contracts:[] };
    const capacity = num(definition.simulationCapacityUsd)||0;
    const exposure = institutionExposure(definition.id,network);
    const available = Math.max(0,capacity-exposure);
    const gdp = num(macro.gdpUsd), debt = num(macro.creditDebtUsd);
    const reasons = [];
    if (gdp===null||gdp<=0) reasons.push('GDP data unavailable from current country indicators and published reference data');
    if (macro.creditDataComparable!==true||debt===null||debt<0)
      reasons.push('Public debt and GDP observations do not share a comparable live-state or same-source, same-year basis');
    if (risk.evidenceCount<2||risk.dataConfidencePct<45) reasons.push('Insufficient macroeconomic observations or low source confidence');
    if (num(macro.debtToGdpPct)!==null&&macro.debtToGdpPct>=250) reasons.push('Debt-to-GDP exceeds the lending guardrail');
    if (num(macro.inflationPct)!==null&&macro.inflationPct>=60) reasons.push('Inflation stress is above the facility guardrail');
    if (risk.score>=80) reasons.push('Country risk score is above the facility limit');
    const debtHeadroom = gdp!==null&&debt!==null?Math.max(0,gdp*2.5-debt):0;
    const countryLimit = gdp!==null?Math.max(0,gdp*Math.max(0,num(definition.maxLoanPctGdp)||0)/100):0;
    const transactionLimit = gdp!==null?gdp*0.05:0;
    const maximumLoanUsd = reasons.length?0:Math.max(0,Math.min(countryLimit,transactionLimit,debtHeadroom,available));
    return {
      eligible:maximumLoanUsd>0, decision:maximumLoanUsd>0?'ELIGIBLE':'REJECTED',
      countryCode:profileId(profile), countryName:profile.name, institutionId:definition.id,
      riskScore:Math.round(risk.score*10)/10, riskConfidence:risk.confidence, evidenceCount:risk.evidenceCount,
      dataConfidencePct:risk.dataConfidencePct,referenceDataAvailable:!!macro.referenceDataAvailable,
      referenceStatus:macro.referenceStatus||'UNAVAILABLE',
      gdpUsd:gdp, debtUsd:debt, debtToGdpPct:num(macro.debtToGdpPct),
      inflationPct:num(macro.inflationPct), reservesUsd:num(macro.reservesUsd),
      institutionCapacityUsd:capacity, institutionExposureUsd:exposure,
      availableFacilityUsd:available, debtHeadroomUsd:debtHeadroom,
      maximumLoanUsd:Math.round(maximumLoanUsd*100)/100, reasons
    };
  }
  function institutionRateQuote(profile,definition,program,termYears){
    const id=String(definition&&definition.id||'').toUpperCase();
    const programId=String(program&&program.id||'').toUpperCase();
    const macro=creditMacro(profile),risk=riskScore(profile);
    const debtPct=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const riskScoreValue=clamp(num(risk&&risk.score)??50,0,100);
    const durationPremium=Math.max(0,(num(termYears)||5)-5)*0.06;
    const riskPremium=riskScoreValue*0.035+
      (debtPct===null?0.5:Math.max(0,debtPct-50)*0.008)+
      (inflation===null?0.5:Math.max(0,inflation-5)*0.025);
    if(id==='IMF'&&programId==='PRGT_CONCESSIONAL'){
      const population=num(macro&&macro.population);
      const gdp=num(macro&&macro.gdpUsd);
      const perCapita=num(macro&&macro.gdpPerCapitaUsd)??(gdp!==null&&population>0?gdp/population:null);
      if(perCapita===null)return{ratePct:null,basis:'IMF_PRGT_INCOME_TIER_UNAVAILABLE',eligible:false};
      if(perCapita>4500)return{ratePct:null,basis:'IMF_PRGT_LOW_INCOME_PROXY_NOT_ELIGIBLE',eligible:false,
        perCapitaUsd:perCapita,eligibilityCeilingUsd:4500,
        reason:'This concessional window is reserved for low-income and lower-middle-income borrowers in the simulated income-tier policy.'};
      const sdrRatePct=3.292;
      const tier=perCapita<=1500?'TIER_1_ZERO_RATE':
        ((riskScoreValue>=55||(debtPct!==null&&debtPct>=80))?'TIER_2B_40_PERCENT_SDR':'TIER_2A_70_PERCENT_SDR');
      const ratePct=tier==='TIER_1_ZERO_RATE'?0:tier==='TIER_2B_40_PERCENT_SDR'
        ?sdrRatePct*0.40:sdrRatePct*0.70;
      return{ratePct:Math.round(ratePct*1000)/1000,basis:'SIMULATED_IMF_PRGT_TIERED_SDR_RATE',
        sdrReferenceRatePct:sdrRatePct,concessionalTier:tier,eligible:true};
    }
    let base=4.75,basis='OMEGA_INSTITUTIONAL_FUNDING_COST_MODEL';
    if(id==='IMF'){base=3.892;basis='IMF_GRA_SDR_REFERENCE_PLUS_60_BPS_MARGIN_2026-12-16';}
    else if(id==='ADB'){base=6.40;basis='ADB_USD_POOL_BASED_OCR_REFERENCE_2026_H2';}
    else if(id==='EU'){base=4.60;basis='EU_MACRO_FINANCIAL_COST_OF_FUNDS_MODEL';}
    else if(id==='EIB'){base=4.90;basis='EIB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='AFDB'){base=5.10;basis='AFDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='IDB'){base=5.00;basis='IDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='EBRD'){base=5.60;basis='EBRD_TRANSITION_FUNDING_COST_MODEL';}
    else if(id==='ISDB'){base=4.80;basis='ISDB_DEVELOPMENT_FINANCE_MODEL';}
    else if(id==='AIIB'){base=5.15;basis='AIIB_INFRASTRUCTURE_FUNDING_COST_MODEL';}
    else if(id==='NDB'){base=5.40;basis='NDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='CDB_CARIBBEAN'){base=5.10;basis='CDB_REGIONAL_FUNDING_COST_MODEL';}
    const ratePct=clamp(base+riskPremium+durationPremium,base,18);
    return{ratePct:Math.round(ratePct*100)/100,basis,baseRatePct:base,
      sovereignRiskPremiumPct:Math.round(riskPremium*100)/100,durationPremiumPct:Math.round(durationPremium*100)/100,
      serviceFeePct:id==='IMF'?0.5:0};
  }
  function getInstitutionLoanQuote(countryValue,institutionId,programId,termYears){
    const profile=resolveProfile(countryValue||playerProfile());
    if(!profile)return{ok:false,code:'COUNTRY_NOT_FOUND'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===String(institutionId||'').trim().toUpperCase());
    if(!definition)return{ok:false,code:'INSTITUTION_NOT_FOUND'};
    const program=definition.programs.find(row=>row.id===String(programId||'').trim().toUpperCase())
      ||definition.programs[0];
    if(!program)return{ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const term=num(termYears)??definition.defaultTermYears;
    if(!Number.isInteger(term)||term<1||term>definition.maximumTermYears)
      return{ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    const assessment=institutionAssessment(profile,definition);
    const rateQuote=institutionRateQuote(profile,definition,program,term);
    const rate=num(rateQuote&&rateQuote.ratePct);
    return{ok:rate!==null&&rateQuote.eligible!==false,eligible:assessment.eligible&&rate!==null&&rateQuote.eligible!==false,
      institutionId:definition.id,institutionName:definition.name,programId:program.id,programLabel:program.label,
      amountLimitUsd:assessment.maximumLoanUsd,availableFacilityUsd:assessment.availableFacilityUsd,
      assessment:clone(assessment),rateQuote:clone(rateQuote),annualInterestRatePct:rate,
      minimumRatePct:rate,maximumRatePct:18,termYears:term,
      graceYears:Math.min(definition.defaultGraceYears,Math.max(0,term-1))};
  }
  function requestInstitutionFinance(input) {
    input = obj(input)?input:{};
    if (!initialized) return {ok:false,code:'GOVERNMENT_BANKING_NOT_READY'};
    const player=playerProfile(), profile=resolveProfile(input.countryId||input.countryCode)||player;
    if (!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION',message:'Only the active player country can apply for a financing facility.'};
    const institutionId=String(input.institutionId||'').trim().toUpperCase();
    const definition=INSTITUTION_CATALOG.find(row=>row.id===institutionId);
    if (!definition) return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    if (centralBankRoster.length!==197)
      return {ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',message:'The canonical 197-country Banking registry is not ready. The application was not submitted or routed.'};
    if (definition.usesExistingEngine) {
      const wb=g.OmegaWorldBankLending||g.Omega&&g.Omega.WorldBankLending;
      return wb&&typeof wb.requestLoan==='function'
        ? wb.requestLoan({countryId:profile.countryCode||profile.iso3,amountUsd:num(input.amountUsd),purpose:'infrastructure'})
        : {ok:false,code:'WORLD_BANK_RUNTIME_UNAVAILABLE'};
    }
    const programId=String(input.programId||'').trim().toUpperCase();
    const program=definition.programs.find(row=>row.id===programId);
    if (!program) return {ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const amount=num(input.amountUsd);
    if (amount===null||amount<=0) return {ok:false,code:'INSTITUTION_AMOUNT_INVALID'};
    const network=institutionNetwork(true), bank=bankingState(true);
    const sequence=Number(network.nextSequence||1);
    const requestId=String(input.requestId||('IFN-'+profileId(profile)+'-'+turn()+'-'+sequence)).trim().slice(0,120);
    const termYears=num(input.termYears)??definition.defaultTermYears;
    const rateQuote=institutionRateQuote(profile,definition,program,termYears);
    if(!rateQuote||rateQuote.ratePct===null||rateQuote.eligible===false)return{ok:false,code:'INSTITUTION_PROGRAM_CREDIT_TIER_UNAVAILABLE',rateQuote:clone(rateQuote)};
    const minimumRatePct=num(rateQuote.ratePct);
    const annualRatePct=num(input.annualInterestRatePct)??minimumRatePct;
    const graceYears=num(input.graceYears)??definition.defaultGraceYears;
    const fingerprint=JSON.stringify({countryCode:profileId(profile),institutionId,programId,amountUsd:Math.round(amount*100)/100,
      termYears,annualRatePct,graceYears});
    const prior=network.idempotency[requestId];
    if (prior) {
      if (prior.fingerprint!==fingerprint) return {ok:false,code:'INSTITUTION_IDEMPOTENCY_CONFLICT'};
      const existing=network.applications.find(row=>row.requestId===prior.requestId);
      return existing?{ok:true,duplicate:true,application:clone(existing)}:{ok:false,code:'INSTITUTION_APPLICATION_REFERENCE_MISSING'};
    }
    if (!Number.isInteger(termYears)||termYears<1||termYears>definition.maximumTermYears)
      return {ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    if (annualRatePct===null||annualRatePct<0||annualRatePct>18)
      return {ok:false,code:'INSTITUTION_RATE_OUT_OF_RANGE'};
    if (annualRatePct+0.001<minimumRatePct)
      return {ok:false,code:'INSTITUTION_RATE_BELOW_FUNDING_AND_RISK_FLOOR',minimumRatePct,
        rateQuote:clone(rateQuote),message:'The requested rate is below this institution programme cost and borrower risk floor.'};
    if (!Number.isInteger(graceYears)||graceYears<0||graceYears>Math.min(5,termYears-1))
      return {ok:false,code:'INSTITUTION_GRACE_PERIOD_OUT_OF_RANGE'};
    const assessment=institutionAssessment(profile,definition);
    const status=assessment.eligible&&amount<=assessment.maximumLoanUsd+0.01
      ? 'APPROVED_PENDING_ACCEPTANCE' : 'REJECTED';
    const application={
      requestId,institutionId,institutionName:definition.name,programId,programLabel:program.label,
      countryCode:profileId(profile),countryName:profile.name,amountUsd:Math.round(amount*100)/100,
      annualInterestRatePct:annualRatePct,rateQuote:clone(rateQuote),termYears,graceYears,status,assessment:clone(assessment),
      decisionReason:status==='REJECTED'
        ? (assessment.reasons.length?assessment.reasons.join('; '):'Requested amount exceeds the approved facility limit.')
        : 'The credit review approved an offer. The borrower must accept before funds enter Treasury.',
      createdTurn:turn(),expiresTurn:turn()+30,lastUpdatedTurn:turn(),
      source:'OMEGA_UNIFIED_INSTITUTION_NETWORK'
    };
    const routing=routeFinancingRequest({
      requestId,countryCode:profileId(profile),amountUsd:application.amountUsd,
      institutionId,institutionName:definition.name,purpose:program.purpose||programId,
      source:'PLAYER_INSTITUTION_FINANCING_APPLICATION'
    });
    application.routedToCountryCount=routing.recipientCount||0;
    network.applications.push(application);
    network.applications=network.applications.slice(-512);
    network.idempotency[requestId]={fingerprint,requestId};
    network.nextSequence=sequence+1;
    bank.nextSequence=Math.max(Number(bank.nextSequence||1),sequence+1);
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_APPLICATION_REVIEWED',{
      requestId,institutionId,countryCode:profileId(profile),status,amountUsd:application.amountUsd,
      maximumLoanUsd:assessment.maximumLoanUsd,decisionReason:application.decisionReason
    });
    return {ok:status==='APPROVED_PENDING_ACCEPTANCE',code:status==='APPROVED_PENDING_ACCEPTANCE'?'INSTITUTION_OFFER_READY':'INSTITUTION_APPLICATION_REJECTED',
      application:clone(application),message:application.decisionReason};
  }
  function acceptInstitutionOffer(input) {
    input=obj(input)?input:{};
    const requestId=String(input.requestId||'').trim();
    if(!requestId)return {ok:false,code:'INSTITUTION_REQUEST_ID_REQUIRED'};
    const network=institutionNetwork(true);
    const application=network.applications.find(row=>row.requestId===requestId);
    if(!application)return {ok:false,code:'INSTITUTION_APPLICATION_NOT_FOUND'};
    const player=playerProfile(), profile=resolveProfile(application.countryCode);
    if(!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(application.status==='APPROVED_AND_DISBURSED'){
      const existing=network.contracts.find(row=>row.applicationId===requestId);
      return existing?{ok:true,duplicate:true,contract:clone(existing)}:{ok:false,code:'INSTITUTION_CONTRACT_REFERENCE_MISSING'};
    }
    if(application.status!=='APPROVED_PENDING_ACCEPTANCE')return {ok:false,code:'INSTITUTION_OFFER_NOT_ACCEPTABLE'};
    if(turn()>application.expiresTurn)return {ok:false,code:'INSTITUTION_OFFER_EXPIRED'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===application.institutionId);
    if(!definition)return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    const assessment=institutionAssessment(profile,definition);
    if(!assessment.eligible||application.amountUsd>assessment.maximumLoanUsd+0.01)
      return {ok:false,code:'INSTITUTION_OFFER_NO_LONGER_ELIGIBLE',assessment:clone(assessment)};
    if(!finance||typeof finance.applyAction!=='function')return {ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    const transactionId='IFN-DISBURSE-'+requestId;
    const posted=finance.applyAction({
      type:'borrow',countryId:profile.countryCode||profile.iso3,amountUsd:application.amountUsd,
      transactionId,description:'OMEGA_INSTITUTIONAL_LOAN:'+application.institutionId+':'+application.programId
    });
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'FINANCE_BORROW_REJECTED',financeResult:clone(posted||null)};
    const contractId='IFC-'+profileId(profile)+'-'+turn()+'-'+String(network.nextSequence++);
    const contract={
      contractId,applicationId:requestId,institutionId:application.institutionId,
      institutionName:application.institutionName,programId:application.programId,programLabel:application.programLabel,
      countryCode:profileId(profile),countryName:profile.name,
      originalPrincipalUsd:application.amountUsd,outstandingPrincipalUsd:application.amountUsd,
      accruedInterestUsd:0,annualInterestRatePct:application.annualInterestRatePct,
      termYears:application.termYears,graceYears:application.graceYears,ageYears:0,
      issuedTurn:turn(),lastAccruedTurn:turn(),arrearsUsd:0,daysPastDue:0,
      status:'ACTIVE',settlementCurrencyCode:USD,source:'OMEGA_UNIFIED_INSTITUTION_NETWORK',
      totalPrincipalPaidUsd:0,totalInterestPaidUsd:0
    };
    network.contracts.push(contract);
    network.contracts=network.contracts.slice(-1024);
    application.status='APPROVED_AND_DISBURSED';
    application.contractId=contractId;
    application.disbursedTurn=turn();
    application.lastUpdatedTurn=turn();
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_DISBURSED',{
      contractId,requestId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:contract.originalPrincipalUsd,currencyCode:USD,financeTransactionId:posted.transactionId||transactionId
    });
    return {ok:true,code:'INSTITUTION_FINANCE_DISBURSED',contract:clone(contract),financeResult:clone(posted)};
  }
  function annualInstallment(principal,ratePct,years) {
    const p=Math.max(0,num(principal)||0),r=Math.max(0,num(ratePct)||0)/100,n=Math.max(1/365,num(years)||1);
    if(p<=0)return 0;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function monthlyInstallment(principal,ratePct,months) {
    const p=Math.max(0,num(principal)||0),annual=Math.max(0,num(ratePct)||0)/100,n=Math.max(1,Math.floor(num(months)||1));
    if(p<=0)return 0;
    const r=Math.pow(1+annual,1/12)-1;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function repayInstitutionFinance(input) {
    input=obj(input)?input:{};
    const contractId=String(input.contractId||'').trim();
    const network=institutionNetwork(true);
    const contract=network.contracts.find(row=>row.contractId===contractId);
    if(!contract)return {ok:false,code:'INSTITUTION_CONTRACT_NOT_FOUND'};
    const player=playerProfile();
    if(!player||profileId(player)!==contract.countryCode)return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))return {ok:false,code:'INSTITUTION_CONTRACT_CLOSED'};
    const amount=num(input.amountUsd);
    if(amount===null||amount<=0)return {ok:false,code:'INSTITUTION_REPAYMENT_AMOUNT_INVALID'};
    const owed=Math.max(0,contract.outstandingPrincipalUsd)+Math.max(0,contract.accruedInterestUsd);
    const payment=Math.min(amount,owed);
    if(payment<=0.01)return {ok:false,code:'INSTITUTION_NO_OUTSTANDING_BALANCE'};
    const interestPaid=Math.min(Math.max(0,contract.accruedInterestUsd),payment);
    const principalPaid=Math.min(Math.max(0,contract.outstandingPrincipalUsd),Math.max(0,payment-interestPaid));
    const requestSequence=network.nextSequence++;
    const transactionId=String(input.transactionId||('IFN-REPAY-'+contractId+'-'+turn()+'-'+requestSequence)).slice(0,160);
    const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
      type:'institution-debt-service',countryId:contract.countryCode,amountUsd:payment,
      principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
      authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId,
      transactionId,description:'Scheduled/manual payment to '+contract.institutionName
    }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'INSTITUTION_REPAYMENT_FAILED',financeResult:clone(posted||null)};
    contract.outstandingPrincipalUsd=Math.max(0,contract.outstandingPrincipalUsd-principalPaid);
    contract.accruedInterestUsd=Math.max(0,contract.accruedInterestUsd-interestPaid);
    contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
    contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
    contract.lastServiceTurn=turn();
    if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
      contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.arrearsUsd=0;contract.daysPastDue=0;
      contract.repaidTurn=turn();
    }else if(contract.arrearsUsd<=0.01)contract.status='ACTIVE';
    const clearing=recordCentralBankLoanSettlement({transactionId:posted.transactionId||transactionId,
      borrowerCountryCode:contract.countryCode,lenderType:'INSTITUTION',lenderId:contract.institutionId,
      contractId,amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid});
    if(clearing.ok)contract.lastClearingSettlementId=clearing.settlementId;
    else{contract.status='RECONCILIATION_REQUIRED';contract.lastServiceError=clearing.code||'CENTRAL_BANK_CLEARING_FAILED';}
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_REPAYMENT_POSTED',{
      contractId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid
    });
    return {ok:true,code:'INSTITUTION_REPAYMENT_POSTED',contract:clone(contract),financeResult:clone(posted)};
  }
  function processInstitutionContracts(event) {
    const network=institutionNetwork(true),detail=event&&event.detail||{};
    const currentTurnValue=num(detail.simulationTurn)??num(detail.turn)??num(detail.payload&&detail.payload.turn)??turn();
    if(num(network.lastProcessedTurn)!==null&&currentTurnValue<=network.lastProcessedTurn)
      return{ok:true,cached:true,turn:currentTurnValue,processed:0};
    const elapsedMs=Math.max(0,num(detail.stepDurationMs)??num(detail.durationMs)??DAY_MS);
    const years=elapsedMs/YEAR_MS;
    if(years<=0){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    const player=playerProfile();
    if(!player){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    let processed=0,paidUsd=0,interestAccruedUsd=0,failures=0;
    for(const contract of network.contracts){
      if(!contract||contract.countryCode!==profileId(player)||['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))continue;
      if(num(contract.lastAccruedTurn)!==null&&currentTurnValue<=contract.lastAccruedTurn)continue;
      const principal=Math.max(0,num(contract.outstandingPrincipalUsd)||0);
      const priorInterest=Math.max(0,num(contract.accruedInterestUsd)||0);
      const unsynced=Math.max(0,num(contract.unsyncedInterestUsd)||0);
      const ratePct=Math.max(0,num(contract.annualInterestRatePct)||0);
      const interest=(principal+priorInterest)*(Math.pow(1+ratePct/100,years)-1);
      const interestToPost=unsynced+interest;
      const nextInterest=priorInterest+interestToPost;
      const age=Math.max(0,num(contract.ageYears)||0)+years;
      const term=Math.max(1/365,num(contract.termYears)||1);
      const remaining=Math.max(1/365,term-age);
      const graceYears=Math.max(0,num(contract.graceYears)||0);
      const arrearsBefore=Math.max(0,num(contract.arrearsUsd)||0);
      const ageDays=age*365;
      const previousPaymentAgeDays=num(contract.paymentAgeDays)??Math.max(0,(age-years)*365);
      const dueMonths=Math.max(0,Math.floor(Math.max(0,ageDays-graceYears*365)/30)-Math.floor(Math.max(0,previousPaymentAgeDays-graceYears*365)/30));
      contract.paymentAgeDays=ageDays;
      let due=age<=graceYears?arrearsBefore:
        (dueMonths>0?Math.max(monthlyInstallment(principal,ratePct,Math.max(1,Math.ceil(remaining*12)))*dueMonths,nextInterest)+arrearsBefore:arrearsBefore);
      if(age>=term)due=principal+nextInterest+arrearsBefore;
      due=Math.max(0,Math.min(principal+nextInterest+arrearsBefore,due));
      if(interestToPost>0.000001){
        const accrual=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-interest-accrual',countryId:contract.countryCode,amountUsd:interestToPost,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-INT-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Accrued institutional interest to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!accrual||accrual.ok!==true){
          contract.unsyncedInterestUsd=interestToPost;
          contract.status='RECONCILIATION_REQUIRED';
          contract.lastServiceError=accrual&&accrual.code||'INSTITUTION_INTEREST_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;contract.arrearsUsd=Math.max(0,due);
          failures++;processed++;continue;
        }
      }
      contract.accruedInterestUsd=nextInterest;
      contract.unsyncedInterestUsd=0;
      interestAccruedUsd+=interest;
      let cash=null,reserveFloor=0;
      try{
        const fm=finance&&typeof finance.getFinanceState==='function'?finance.getFinanceState(contract.countryCode):null;
        cash=num(fm&&fm.treasuryBalanceUsd)??num(fm&&fm.available);
        reserveFloor=Math.max(0,num(fm&&fm.nationalReserve&&fm.nationalReserve.balanceUsd)||0);
      }catch(_){}
      const availableCash=cash===null?0:Math.max(0,cash-reserveFloor);
      const payment=Math.min(due,availableCash);
      let principalPaid=0,interestPaid=0,clearingPending=false;
      if(payment>0.01){
        interestPaid=Math.min(nextInterest,payment);
        principalPaid=Math.min(principal,Math.max(0,payment-interestPaid));
        const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-debt-service',countryId:contract.countryCode,
          amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Automatic scheduled debt service to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!posted||posted.ok!==true){
          contract.status='RECONCILIATION_REQUIRED';contract.lastServiceError=posted&&posted.code||'FINANCE_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;contract.arrearsUsd=Math.max(0,due);
          failures++;processed++;continue;
        }
        const clearing=recordCentralBankLoanSettlement({transactionId:'IFN-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
          borrowerCountryCode:contract.countryCode,lenderType:'INSTITUTION',lenderId:contract.institutionId,
          contractId:contract.contractId,amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid});
        if(clearing.ok)contract.lastClearingSettlementId=clearing.settlementId;
        else{clearingPending=true;contract.lastServiceError=clearing.code||'CENTRAL_BANK_CLEARING_FAILED';failures++;}
        contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
        contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
        contract.outstandingPrincipalUsd=Math.max(0,principal-principalPaid);
        contract.accruedInterestUsd=Math.max(0,nextInterest-interestPaid);
        contract.arrearsUsd=Math.max(0,due-payment);
        paidUsd+=payment;
      }else{
        contract.arrearsUsd=Math.max(0,due-payment);
      }
      contract.ageYears=age;
      contract.lastAccruedTurn=currentTurnValue;
      contract.lastServiceTurn=payment>0.01?currentTurnValue:contract.lastServiceTurn;
      if(contract.arrearsUsd>0.01){
        contract.daysPastDue=Math.max(0,num(contract.daysPastDue)||0)+elapsedMs/DAY_MS;
        contract.status=contract.daysPastDue>=180?'DEFAULTED':'ARREARS';
      }else if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
        contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.repaidTurn=currentTurnValue;
        contract.daysPastDue=0;
      }else{contract.status='ACTIVE';contract.daysPastDue=0;}
      if(clearingPending)contract.status='RECONCILIATION_REQUIRED';
      processed++;
    }
    network.lastProcessedTurn=currentTurnValue;
    if(processed||failures)emitLedgerEvent('OMEGA_INSTITUTION_NETWORK_TURN_PROCESSED',{
      turn:currentTurnValue,processed,failures,paidUsd:Math.round(paidUsd*100)/100,
      interestAccruedUsd:Math.round(interestAccruedUsd*100)/100
    });
    return{ok:failures===0,turn:currentTurnValue,processed,failures,
      repaymentsUsd:Math.round(paidUsd*100)/100,interestAccruedUsd:Math.round(interestAccruedUsd*100)/100};
  }
    function getInstitutionOutstandingBalance(countryValue) {
    const profile=resolveProfile(countryValue),code=profile?profileId(profile):norm(countryValue);
    const network=institutionNetwork(false)||{contracts:[],bilateralContracts:[]};
    const institutionBalance=(network.contracts||[]).filter(row=>row&&row.countryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0)+Math.max(0,num(row.unsyncedInterestUsd)||0),0);
    const bilateralBalance=(network.bilateralContracts||[]).filter(row=>row&&row.borrowerCountryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0),0);
    // Finance's general sovereign policy rate must exclude both institutional and bilateral
    // contract balances; each contract runtime accrues its own negotiated interest exactly once.
    return institutionBalance+bilateralBalance;
  }
  function getInstitutionNetwork() {
    const network=institutionNetwork(false)||{applications:[],contracts:[]};
    const playerCode=playerProfile()&&profileId(playerProfile());
    const playerApplications=(network.applications||[]).filter(row=>row&&row.countryCode===playerCode&&row.source!=='NPC_AUTONOMOUS_LOAN_NEED');
    const playerContracts=(network.contracts||[]).filter(row=>row&&row.countryCode===playerCode);
    const activeContracts=(network.contracts||[]).filter(row=>row&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()));
    return {
      institutions:getInstitutionCatalog().filter(row=>row.id!=='EU_MFA'),
      applications:playerApplications.slice(-50).reverse().map(clone),
      contracts:playerContracts.slice(-100).reverse().map(clone),
      pendingApplications:(network.applications||[]).filter(row=>row.status==='APPROVED_PENDING_ACCEPTANCE').length,
      activeContracts:activeContracts.length,
      outstandingPrincipalUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0),0),
      accruedInterestUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.accruedInterestUsd)||0),0),
      countryRosterCount:centralBankRoster.length,
      routedNotificationCount:(network.notificationQueue||[]).length,
      npcLoanNeedCount:(network.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      lastProcessedTurn:num(network.lastProcessedTurn)
    };
  }
  function renderInstitutionApplicationRows() {
    const network=getInstitutionNetwork(),rows=network.applications;
    if(!rows.length)return '<tr><td colspan="6">No institution applications submitted.</td></tr>';
    return rows.map(row=>{
      const action=row.status==='APPROVED_PENDING_ACCEPTANCE'
        ?'<form data-gbank-action="institution-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept &amp; disburse</button></form>'
        :row.contractId?'Contract '+esc(row.contractId):'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryName)+' ('+esc(row.countryCode)+')</td>'+
        '<td>'+esc(row.programLabel)+'</td><td>'+esc(money(row.amountUsd))+'</td><td>'+esc(row.status.replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderInstitutionContractRows() {
    const rows=getInstitutionNetwork().contracts;
    if(!rows.length)return '<tr><td colspan="7">No institution loan contracts.</td></tr>';
    return rows.map(row=>{
      const outstanding=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const repay=outstanding>0.01&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase())
        ?'<form data-gbank-action="institution-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(String(outstanding))+'" step="0.01" value="'+esc(String(Math.min(outstanding,1000000).toFixed(2)))+'" required><button type="submit">Repay</button></form>'
        :'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryCode)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(String(row.annualInterestRatePct))+'%</td><td>'+esc(row.status)+'</td><td>'+repay+'</td></tr>';
    }).join('');
  }
  function renderDonorRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">World Bank reference indicators are not available yet.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.donorRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(money(row.estimatedDonorCapacityUsd))+'</td><td>'+esc(money(row.gdpUsd))+'</td>'+
      '<td>'+esc(money(row.reservesUsd))+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function renderStabilityRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">There is not enough sourced data to calculate a stability ranking.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.stabilityRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.stabilityScore.toFixed(1))+'</td><td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function indicatorProvenance(source,year) {
    if(source==='WORLD_BANK_WDI_V2')return 'WDI '+(year||'year n/a');
    if(source==='WORLD_BANK_WDI_DERIVED')return 'WDI-derived '+(year||'');
    if(source==='OMEGA_LIVE_GAME_STATE')return 'CURRENT';
    if(source==='OMEGA_LIVE_GAME_STATE_DERIVED')return 'CURRENT · derived';
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE')return 'PROFILE BASELINE '+(year||'');
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE_DERIVED')return 'BASELINE · derived';
    if(source==='MIXED_SOURCE_DERIVED')return 'MIXED SOURCES · derived';
    return source||'তথ্য অনুপস্থিত';
  }
  function currentEconomicFxRate(row) {
    const code = String(row && row.currencyCode || '').trim().toUpperCase();
    const live = code ? currencyRateLocalPerUsd(code) : null;
    return live === null ? num(row && row.fxRateLocalPerUsd) : live;
  }
  function refreshCentralBankFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-central-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-central-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function refreshEconomicBoardFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-economic-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-economic-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function updateEconomicCountryRankCells(panel, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const nodes = body && body.querySelectorAll('[data-gbank-economic-country]');
    if (!nodes || !rankingSnapshot) return;
    const byCountry = new Map(rankingSnapshot.allCountries.map(row => [row.countryCode, row]));
    Array.from(nodes).forEach(node => {
      const code = String(node.getAttribute('data-gbank-economic-country') || '');
      const row = byCountry.get(code);
      if (!row) return;
      const donor = node.querySelector('[data-gbank-economic-donor-rank]');
      const stability = node.querySelector('[data-gbank-economic-stability-rank]');
      const donorText = row.donorRank === null ? '—' : String(row.donorRank);
      const stabilityText = row.stabilityRank === null ? '—' : String(row.stabilityRank);
      if (donor && donor.textContent !== donorText) donor.textContent = donorText;
      if (stability && stability.textContent !== stabilityText) stability.textContent = stabilityText;
    });
  }
  function renderEconomicCountryRows(filter, rankingSnapshot) {
    const query=norm(filter||'');
    const snapshot = rankingSnapshot || getInternationalBankingRankings();
    const rows=snapshot.allCountries
      .filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query))
      .sort((a,b)=>{
        if(a.gdpUsd===null&&b.gdpUsd!==null)return 1;
        if(b.gdpUsd===null&&a.gdpUsd!==null)return -1;
        return (b.gdpUsd||0)-(a.gdpUsd||0)||a.countryName.localeCompare(b.countryName);
      });
    if(!rows.length)return '<tr><td colspan="29">No matching country records.</td></tr>';
    const cell=(value,formatted,source,year)=>value===null
      ?'<td>তথ্য অনুপস্থিত<small>তথ্য অনুপস্থিত</small></td>'
      :'<td>'+esc(formatted)+'<small>'+esc(source?indicatorProvenance(source,year):(year?'WDI '+year:'তথ্য অনুপস্থিত'))+'</small></td>';
    return rows.map(row=>'<tr data-gbank-economic-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td data-gbank-economic-donor-rank>'+esc(row.donorRank===null?'—':row.donorRank)+'</td><td data-gbank-economic-stability-rank>'+esc(row.stabilityRank===null?'—':row.stabilityRank)+'</td>'+
      cell(row.gdpUsd,money(row.gdpUsd),row.gdpSource,row.gdpYear)+
      cell(row.inflationPct,qty(row.inflationPct,2)+'%',row.inflationSource,row.inflationYear)+
      cell(row.gdpGrowthPct,qty(row.gdpGrowthPct,2)+'%',row.growthSource,row.growthYear)+
      cell(row.debtUsd,money(row.debtUsd),row.debtSource,row.debtYear)+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'<small>'+esc(indicatorProvenance(row.debtToGdpSource,row.debtToGdpYear))+'</small></td>'+
      '<td>'+esc(row.publicDebtLocalCurrency===null?'তথ্য অনুপস্থিত':qty(row.publicDebtLocalCurrency,2))+'<small>'+esc(indicatorProvenance(row.dataSources.publicDebtLocalCurrency&&row.dataSources.publicDebtLocalCurrency.source,row.publicDebtLocalCurrencyYear))+'</small></td>'+
      cell(row.reservesUsd,money(row.reservesUsd),row.reserveSource,row.reserveYear)+
      cell(row.population,qty(row.population,0),row.populationSource,row.populationYear)+
      '<td>'+esc(row.gdpPerCapitaUsd===null?'তথ্য অনুপস্থিত':money(row.gdpPerCapitaUsd))+'<small>'+esc(indicatorProvenance(row.gdpPerCapitaSource,row.gdpPerCapitaYear))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceUsd===null?'তথ্য অনুপস্থিত':money(row.fiscalBalanceUsd))+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.source,row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.year))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.fiscalBalanceToGdpPct,2)+'%')+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.source,row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.year))+'</small></td>'+
      cell(row.unemploymentPct,qty(row.unemploymentPct,2)+'%',row.unemploymentSource,row.unemploymentYear)+
      cell(row.exportsUsd,money(row.exportsUsd),'WORLD_BANK_WDI_V2',row.exportsYear)+
      cell(row.importsUsd,money(row.importsUsd),'WORLD_BANK_WDI_V2',row.importsYear)+
      cell(row.currentAccountUsd,money(row.currentAccountUsd),'WORLD_BANK_WDI_V2',row.currentAccountYear)+
      cell(row.investmentUsd,money(row.investmentUsd),'WORLD_BANK_WDI_V2',row.investmentYear)+
      cell(row.fdiNetInflowsUsd,money(row.fdiNetInflowsUsd),'WORLD_BANK_WDI_V2',row.fdiYear)+
      cell(row.externalDebtUsd,money(row.externalDebtUsd),'WORLD_BANK_WDI_V2',row.externalDebtYear)+
      cell(row.externalDebtServiceUsd,money(row.externalDebtServiceUsd),'WORLD_BANK_WDI_V2',row.externalDebtServiceYear)+
      cell(row.taxRevenuePctGdp,qty(row.taxRevenuePctGdp,2)+'%','WORLD_BANK_WDI_V2',row.taxRevenueYear)+
      cell(row.manufacturingPctGdp,qty(row.manufacturingPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.manufacturingYear)+
      cell(row.grossSavingsPctGdp,qty(row.grossSavingsPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.grossSavingsYear)+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td><td data-gbank-economic-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(currentEconomicFxRate(row)===null?'তথ্য অনুপস্থিত':qty(currentEconomicFxRate(row),6))+'</td>'+
      '<td>'+esc(row.officialExchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.officialExchangeRateLocalPerUsd,6))+'<small>'+esc(indicatorProvenance(row.officialExchangeRateLocalPerUsd===null?null:'WORLD_BANK_WDI_V2',row.officialExchangeRateYear))+'</small></td>'+
      '<td>'+esc(row.dataStatus)+' · '+esc(row.dataConfidencePct.toFixed(0))+'%'+
      ' · '+(row.creditDataComparable?'CREDIT DATA COMPARABLE':'CREDIT DATA INCOMPLETE')+'</td></tr>').join('');
  }
  function renderCountryLoanPolicy(countryValue){
    const policy=getCountryLoanPolicy(countryValue);
    if(!policy)return '<p class="ofx-note">Country lending policy is unavailable for this country.</p>';
    const c=policy.characteristics,b=policy.borrower,l=policy.lender,bank=policy.bank||{};
    const fmt=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':money(value);
    const pct=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':qty(value,2)+'%';
    const item=(label,value)=>'<div class="ib-institution-meta"><strong>'+esc(label)+':</strong> '+esc(value)+'</div>';
    const badge=b.eligible?'CREDIT EVIDENCE READY':'BORROWING RESTRICTED';
    return '<div class="ib-rank-grid ib-country-loan-policy">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>'+esc(policy.countryName)+' · borrower guidance</h5><small>'+esc(badge)+' · risk '+esc(policy.risk.band)+' ('+esc(policy.risk.score===null?'N/A':policy.risk.score)+'/100)</small></div>'+
      item('GDP',fmt(c.gdpUsd))+item('Debt / GDP',pct(c.debtToGdpPct))+item('Inflation',pct(c.inflationPct))+
      item('Growth',pct(c.gdpGrowthPct))+item('FX reserves',fmt(c.reservesUsd))+
      item('Credit evidence',c.dataConfidencePct+'% confidence · '+c.evidenceCount+' indicators · '+(c.creditDataComparable?'comparable':'incomplete'))+
      item('Suggested term',b.recommendedTermYears+' years')+
      item('Indicative rate',pct(b.indicativeRatePct)+' · suggested range '+b.recommendedRateMinPct+'–'+b.recommendedRateMaxPct+'%')+
      item('Maximum borrowing capacity',fmt(b.maximumLoanUsd))+
      '<p class="ofx-note">'+esc(b.whenToBorrow)+'</p><p class="ofx-note"><strong>Avoid borrowing:</strong> '+esc(b.whenToAvoid.join(' '))+'</p>'+
      (b.reasons.length?'<p class="ofx-note"><strong>Credit restrictions:</strong> '+esc(b.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Lender policy</h5><small>'+esc(l.eligible?'LENDING CAPACITY AVAILABLE':'LENDING RESTRICTED')+'</small></div>'+
      item('Treasury cash',fmt(l.treasuryUsd))+item('Protected reserve',fmt(l.protectedReserveUsd))+
      item('Payment holds',fmt(l.reservedPaymentsUsd))+item('Available to lend',fmt(l.availableToLendUsd))+
      item('Maximum lending capacity',fmt(l.maximumLendingUsd))+
      '<p class="ofx-note">'+esc(l.whenToLend)+'</p><p class="ofx-note"><strong>Avoid lending:</strong> '+esc(l.whenToAvoid)+'</p>'+
      (l.reasons.length?'<p class="ofx-note"><strong>Restrictions:</strong> '+esc(l.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Domestic bank rate guidance</h5><small>Policy rate guidance</small></div>'+
      item('Central-bank policy rate',pct(bank.policyRatePct))+item('Deposit rate',pct(bank.depositRatePct))+
      item('Prime lending rate',pct(bank.primeLendingRatePct))+item('SME lending rate',pct(bank.smallBusinessRatePct))+
      item('Household credit rate',pct(bank.householdCreditRatePct))+
      item('Net interest spread',pct(bank.netInterestSpreadPct)+' · target 3–5 percentage points · '+String(bank.spreadStatus||'UNKNOWN'))+
      '<p class="ofx-note">'+esc(bank.depositRateAdvice||'')+'</p><p class="ofx-note">'+esc(bank.lendingRateAdvice||'')+'</p>'+
      '<p class="ofx-note">Other country lenders follow a country-specific 3–7% loan-rate band. The active player can propose and counter terms within 2–18%; a lender may reject or counter outside its own policy.</p>'+
      '</section></div>';
  }
function renderBilateralSentRequests(){
    const player=playerProfile(),playerCode=player?profileId(player):'';
    const data=player?getCountryBilateralLoans(playerCode):null;
    const rows=(data&&data.requests||[])
      .filter(row=>row&&row.borrowerCountryCode===playerCode)
      .slice(-50).reverse();
    if(!rows.length)return '<tr><td colspan="6">No sent country-loan requests yet.</td></tr>';
    const labels={
      REQUESTED:'Waiting for lender response',
      OFFERED:'Offer received · acceptance pending',
      REJECTED:'Lender declined',
      EXPIRED:'Request expired',
      DISBURSED:'Loan accepted · funds transferred',
      ACTIVE:'Loan active',
      REPAID:'Loan repaid',
      DEFAULTED:'Loan in default',
      CANCELLED:'Request cancelled'
    };
    return rows.map(row=>{
      const status=String(row.status||'REQUESTED').toUpperCase();
      const statusLabel=status==='COUNTERED'
        ?(row.counteredByCountryCode===playerCode?'Counter-offer sent · lender response pending':'Counter-offer received')
        :(labels[status]||status.replace(/_/g,' '));
      const terms=row.counterTerms||row;
      const offerAmount=num(row.offeredAmountUsd)??num(terms.amountUsd);
      const rate=num(row.annualInterestRatePct)??num(terms.annualInterestRatePct);
      const term=num(row.termYears)??num(terms.termYears);
      const grace=num(row.graceYears)??num(terms.graceYears);
      const offerText=offerAmount!==null
        ?money(offerAmount)+(rate===null?'':' · '+qty(rate,2)+'%')+(term===null?'':' · '+term+' years')+(grace===null?'':' · '+grace+' grace')
        :(status==='COUNTERED'&&row.counterTerms
          ?money(row.counterTerms.amountUsd)+' · '+qty(row.counterTerms.annualInterestRatePct,2)+'% · '+row.counterTerms.termYears+' years'
          :'—');
      const reason=String(row.decisionReason||row.reason||'').trim();
      const detail=reason?reason.slice(0,180):(status==='REQUESTED'?'The lender has not sent a decision yet.':'No additional decision details.');
      const statusClass=status==='OFFERED'||status==='DISBURSED'||status==='ACTIVE'||status==='REPAID'
        ?'is-success':status==='REJECTED'||status==='EXPIRED'||status==='DEFAULTED'?'is-error':'is-pending';
      return '<tr data-gbank-bilateral-request-id="'+esc(row.requestId)+'" data-gbank-bilateral-request-status="'+esc(status)+'">'+
        '<td><strong>'+esc(row.lenderCountryName||row.lenderCountryCode)+'</strong><small>'+esc(row.lenderCountryCode)+' · '+esc(row.requestId)+'</small></td>'+
        '<td>'+esc(money(row.requestedAmountUsd))+'</td>'+
        '<td><span class="ib-request-status '+statusClass+'">'+esc(statusLabel)+'</span></td>'+
        '<td>'+esc(offerText)+'</td>'+
        '<td>'+esc(detail)+'</td>'+
        '<td>'+esc(row.lastUpdatedTurn??row.createdTurn??'—')+'</td></tr>';
    }).join('');
  }
    function renderBilateralIncomingRequests(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.lenderCountryCode===profileId(player)&&row.status==='REQUESTED').slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No country-to-country sovereign loan requests are waiting for this country&#39;s decision.</p>';
    return rows.map(row=>{
      const borrower=resolveProfile(row.borrowerCountryCode),lender=player;
      const score=borrower?num(riskScore(borrower).score):45;
      const term=score>=55?3:score>=35?5:8;
      const quote=borrower&&lender?npcBilateralRateQuote(borrower,lender,term):5;
      const amount=num(row.requestedAmountUsd)||0;
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.borrowerCountryName)+'</strong><span>'+esc(row.borrowerCountryCode)+'</span></div>'+
      '<div class="ib-institution-meta">Requested '+esc(money(row.requestedAmountUsd))+' · '+esc(row.purpose)+' · Turn '+esc(row.createdTurn)+'</div>'+
      '<div class="ib-institution-meta">Review borrower debt, comparable GDP, inflation, growth and repayment capacity. Protect this country&#39;s reserve and payment commitments before lending.</div>'+
      '<form class="ofx-form" data-gbank-action="bilateral-offer"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
      '<label>Offer amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" max="'+esc(row.requestedAmountUsd)+'" value="'+esc(amount)+'" required></label>'+
      '<label>Annual interest · % (NPC band)<input name="annualInterestRatePct" type="number" min="3" max="7" step="0.01" value="'+esc(quote)+'" required></label>'+
      '<label>Term · years<input name="termYears" type="number" min="3" max="8" step="1" value="'+esc(term)+'" required></label>'+
      '<label>Grace · years<input name="graceYears" type="number" min="0" max="1" step="1" value="'+esc(term>=7?1:0)+'" required></label>'+
      '<button type="submit">Issue loan offer</button></form>'+
      '<form data-gbank-action="bilateral-reject"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit" class="ofx-secondary">Reject request</button></form></article>';
    }).join('');
  }
  function renderBilateralReceivedOffers(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.borrowerCountryCode===profileId(player)&&['OFFERED','COUNTERED'].includes(row.status)).slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No bilateral sovereign loan offers are waiting for this country&#39;s acceptance.</p>';
    return rows.map(row=>{
      const terms=row.status==='COUNTERED'?row.counterTerms||{}:row;
      const amount=num(terms.amountUsd)??num(row.offeredAmountUsd)??0;
      const rate=num(terms.annualInterestRatePct)??num(row.annualInterestRatePct)??0;
      const term=num(terms.termYears)??num(row.termYears)??5;
      const grace=num(terms.graceYears)??num(row.graceYears)??0;
      if(row.status==='COUNTERED')return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>COUNTER SENT · WAITING FOR LENDER</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(amount))+'</div>'+
        '<div class="ib-institution-meta">Your counter: '+esc(qty(rate,2))+'% annual interest · '+esc(term)+' years · '+esc(grace)+' grace years</div>'+
        '<div class="ib-institution-meta">The NPC lender will accept or return a deterministic counter within its 3–7% policy. No Treasury balance or public debt changes before your final acceptance.</div></article>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>'+esc(row.lenderCountryCode)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(row.offeredAmountUsd))+'</div>'+
        '<div class="ib-institution-meta">'+esc(qty(row.annualInterestRatePct,2))+'% annual interest · '+esc(row.termYears)+' years · '+esc(row.graceYears)+' grace years</div>'+
        '<div class="ib-institution-meta">Offer uses USD settlement. Accepting creates equal lender and borrower Treasury postings and a linked sovereign-debt contract. Expiry: turn '+esc(row.offerExpiresTurn)+'</div>'+
        '<div class="ib-negotiation-actions"><form data-gbank-action="bilateral-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept and receive loan</button></form>'+
        '<form class="ofx-form" data-gbank-action="bilateral-counter"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
        '<label>Counter amount · USD<input name="amountUsd" type="number" min="0.01" max="'+esc(row.requestedAmountUsd)+'" step="0.01" value="'+esc(row.offeredAmountUsd)+'" required></label>'+
        '<label>Your proposed interest · %<input name="annualInterestRatePct" type="number" min="2" max="18" step="0.01" value="'+esc(row.annualInterestRatePct)+'" required></label>'+
        '<label>Term · years<input name="termYears" type="number" min="1" max="20" step="1" value="'+esc(row.termYears)+'" required></label>'+
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="5" step="1" value="'+esc(row.graceYears)+'" required></label>'+
        '<button type="submit" class="ofx-secondary">Send counter-offer</button></form></div></article>';
    }).join('');
  }
  function renderBilateralLoanContracts(){
    const player=playerProfile(),data=player?getCountryBilateralLoans(profileId(player)):null;
    const rows=(data&&data.contracts||[]).slice(-30).reverse();
    if(!rows.length)return '<tr><td colspan="7">No bilateral sovereign loan contracts for this country.</td></tr>';
    return rows.map(row=>{
      const borrower=row.borrowerCountryCode===profileId(player),other=borrower?row.lenderCountryName:row.borrowerCountryName;
      const owed=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const action=borrower&&!['REPAID','DEFAULTED','CANCELLED'].includes(row.status)
        ?'<form class="ib-inline-repay" data-gbank-action="bilateral-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(owed)+'" step="0.01" value="'+esc(owed.toFixed(2))+'" required><button type="submit">Repay</button></form>'
        :'<span>'+esc(borrower?'Closed':'Lender receivable · managed by contract')+'</span>';
      return '<tr><td>'+esc(borrower?'Borrower':'Lender')+'</td><td>'+esc(other)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(qty(row.annualInterestRatePct,2))+'%</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderDomesticBankDirectoryRows(){
    const rows=getDomesticBankingDirectory();
    if(!rows.length)return '<tr><td colspan="8">Domestic bank directory unavailable until the canonical 197-country registry loads.</td></tr>';
    return rows.map(row=>'<tr><td><span class="ib-country-identity"><span>'+esc(row.countryName)+'</span><small>'+esc(row.countryCode)+'</small></span></td>'+
      '<td>'+esc(row.centralBank&&row.centralBank.centralBankName||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(row.commercialBanks.map(bank=>bank.name).join(' · '))+'</td>'+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.policyRatePct,2)+'% / '+qty(row.modeledRates.depositRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.primeLendingRatePct,2)+'% / '+qty(row.modeledRates.smallBusinessRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.rateGuidance.netInterestSpreadPct,2)+' pp · target 3–5 pp · '+row.rateGuidance.spreadStatus)+'</td>'+
      '<td>'+esc(row.balanceSheet.status.replace(/_/g,' '))+' · '+esc(row.rateGuidance.lendingRateAdvice)+'</td></tr>').join('');
  }
  function institutionWorkspaceUi() {
    const catalog=getInstitutionCatalog().filter(row=>row.id!=='EU_MFA');
    const playerCode=playerProfile()?profileId(playerProfile()):'';
    const policyCountryOptions=profiles.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(row=>
      '<option value="'+esc(profileId(row))+'" '+(profileId(row)===playerCode?'selected':'')+'>'+esc(row.name+' ('+profileId(row)+')')+'</option>'
    ).join('');
    const cards=catalog.map(row=>{
      const capacity=row.simulationCapacityUsd===null?'Existing runtime':money(row.simulationCapacityUsd);
      const exposure=row.outstandingExposureUsd===null?'—':money(row.outstandingExposureUsd);
      const action=row.usesExistingEngine
        ?'<button type="button" class="ofx-secondary" data-gbank-open-worldbank="true">Open World Bank loan desk</button>'
        :'<span class="ofx-note">Application and repayment run through the unified IB ledger.</span>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.name)+'</strong><span>'+esc(row.id)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(capacity)+'</div>'+
        '<div class="ib-institution-meta">'+esc(row.region)+' · '+esc(row.kind.replace(/_/g,' '))+'</div>'+
        '<div class="ib-institution-meta">Outstanding: '+esc(exposure)+'</div>'+action+'</article>';
    }).join('');
    const options=catalog.filter(row=>!row.usesExistingEngine).map(row=>
      '<optgroup label="'+esc(row.name)+'">'+row.programs.map(program=>
        '<option value="'+esc(row.id+':'+program.id)+'">'+esc(program.label)+'</option>').join('')+'</optgroup>'
    ).join('');
    return '<section class="ofx-section ib-workspace" data-gbank-institution-workspace>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="overview">'+
      '<header class="ib-section-head"><div><h4>International Banking</h4><p>Institutions, country lending, banking networks and repayment contracts.</p></div>'+
      '<span class="ib-status">'+esc(centralBankRoster.length)+' / 197 country records</span></header>'+
      '<nav class="ib-negotiation-actions" aria-label="International loan actions">'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-bilateral-request">Request a country loan</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-institution-application">Apply to an institution</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-incoming-requests">Incoming requests</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-sent-requests">Sent request status</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-offers-received">Offers received</button></nav></section>'+
      '<nav class="ib-workspace-tabs" data-gbank-workspace-tabs role="tablist" aria-label="International finance sections">'+
      '<button type="button" class="ib-workspace-tab is-active" data-gbank-workspace-tab="overview" aria-selected="true">Overview</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="countries" aria-selected="false">Country profiles</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="institutions" aria-selected="false">Institutions</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="bilateral" aria-selected="false">Country lending</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="domestic" aria-selected="false">Domestic banks</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="world-bank" aria-selected="false">World Bank</button></nav>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="countries" hidden>'+
      '<details class="ib-country-register" data-gbank-ranking-directory><summary><strong>International banking · country ranking</strong> · donor potential and economic stability</summary>'+
      '<div class="ib-rank-heading ib-global-ranking-title"><h5>INTERNATIONAL BANKING · COUNTRY RANKING</h5><small>197 country identities · sourced economic indicators · credit and donor assessment</small></div>'+
      '<div class="ib-rank-grid">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Top donor potential</h5><small>Estimated capacity · WDI GDP / reserves / stability</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Estimated capacity</th><th>GDP · USD</th><th>Reserves · USD</th><th>Confidence</th></tr></thead><tbody data-gbank-donor-ranking><tr><td colspan="6">Expand to calculate donor rankings.</td></tr></tbody></table></div></section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Most economically stable</h5><small>IB composite score · sourced indicators only</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Stability</th><th>Inflation</th><th>Debt / GDP</th><th>Confidence</th></tr></thead><tbody data-gbank-stability-ranking><tr><td colspan="6">Expand to calculate stability rankings.</td></tr></tbody></table></div></section></div></details>'+
      '<section class="ofx-section" data-gbank-loan-policy-advisor><header class="ib-section-head"><div><h4>Country loan and bank-rate policy adviser</h4><p>Inspect country-specific borrower risk, lending capacity, repayment maturity, bank deposit/loan rates and reasons to borrow, lend or avoid new debt.</p></div><span class="ib-status">197-country policy profiles</span></header>'+
      '<label>Country profile<select data-gbank-policy-country>'+policyCountryOptions+'</select></label>'+
      '<div data-gbank-loan-policy-preview>'+renderCountryLoanPolicy(playerCode)+'</div></section>'+
      '<details class="ib-country-register" data-gbank-economic-directory><summary>197-country economic data board · GDP, inflation, trade, debt and reserves</summary>'+
      '<label class="ofx-search">Search by country, ISO code or region<input type="search" data-gbank-economic-search placeholder="e.g. Bangladesh, USA, Asia"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Donor rank</th><th>Stability rank</th><th>GDP · USD</th><th>Inflation</th><th>GDP growth</th><th>Central govt debt · USD equivalent (est.)</th><th>Central govt debt / GDP</th><th>Central govt debt · local currency</th><th>Reserves · USD</th><th>Population</th><th>GDP per capita · USD</th><th>Fiscal balance · USD</th><th>Fiscal balance / GDP</th><th>Unemployment</th><th>Exports · USD</th><th>Imports · USD</th><th>Current account · USD</th><th>Investment · USD</th><th>FDI · USD</th><th>External debt · USD</th><th>Debt service · USD</th><th>Tax revenue / GDP</th><th>Manufacturing / GDP</th><th>Gross savings / GDP</th><th>Currency</th><th>Current FX / USD</th><th>Official FX / USD · WDI</th><th>Source / confidence</th></tr></thead>'+
      '<tbody data-gbank-economic-rows><tr><td colspan="29">Open the country board to load sourced country rows.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Each indicator retains its source and observation year. Missing or incomparable values remain unavailable.</p></details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="institutions" hidden>'+
      '<h5>Participating institutions and programmes</h5><div class="ib-institution-grid">'+cards+'</div>'+
      '<h5>Apply for international financing</h5><form class="ofx-form ib-application-form" id="gbank-institution-application" data-gbank-action="institution-request">'+
      '<label>Institution and programme<select name="programKey">'+options+'</select></label>'+
      '<label>Requested amount (USD)<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Enter requested principal" required></label>'+
      '<label>Annual interest rate (%)<input name="annualInterestRatePct" type="number" min="0" max="18" step="0.1" placeholder="Use programme default"></label>'+
      '<label>Term (years)<input name="termYears" type="number" min="1" max="25" step="1" placeholder="Use programme default"></label>'+
      '<label>Grace period (years)<input name="graceYears" type="number" min="0" max="5" step="1" placeholder="Use programme default"></label>'+
      '<button type="submit">Submit loan application</button></form>'+
      '<div class="ofx-result" data-gbank-institution-result role="status">No institution applications yet.</div>'+
      '<h5>My applications and offers</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Institution</th><th>Borrower</th><th>Programme</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-institution-applications>'+renderInstitutionApplicationRows()+'</tbody></table></div>'+
      '<h5>My institutional loan contracts</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Country</th><th>Principal</th><th>Accrued interest</th><th>Rate</th><th>Status</th><th>Repayment action</th></tr></thead><tbody data-gbank-institution-contracts>'+renderInstitutionContractRows()+'</tbody></table></div>'+
      '</section>' +
      '<section class="ib-workspace-panel" data-gbank-workspace-view="bilateral" hidden>' +
      '<section class="ofx-section ib-bilateral-loans" data-gbank-bilateral-workspace><header class="ib-section-head"><div><h4>Country-to-country sovereign banking</h4><p>Every country acts through its own Treasury, currency, central-bank identity and credit policy. Loan offers are not approved until the lender commits sufficient Treasury liquidity; the borrower must accept before disbursement.</p></div><span class="ib-status">197-country network</span></header>'+
      '<h5>Request a bilateral loan from another country</h5><form class="ofx-form" id="gbank-bilateral-request" data-gbank-action="bilateral-request">'+
      '<label>Lender country<select name="lenderCountryCode">'+profiles.filter(row=>profileId(row)!==profileId(playerProfile())).sort((a,b)=>a.name.localeCompare(b.name)).map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('')+'</select></label>'+
      '<label>Requested amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Amount requested" required></label>'+
      '<label>Purpose<select name="purpose"><option value="balance-of-payments">Balance of payments</option><option value="infrastructure">Infrastructure</option><option value="energy">Energy and power</option><option value="food-security">Food security</option><option value="trade-finance">Trade finance</option><option value="emergency">Emergency stabilisation</option><option value="industrial-development">Industrial development</option></select></label>'+
      '<button type="submit">Send sovereign loan request</button></form>'+
      '<div class="ofx-result" data-gbank-bilateral-result role="status">No outgoing country-loan requests yet.</div>'+
      '<h5 id="gbank-sent-requests">Sent requests · lender decisions</h5>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Requested</th><th>Status</th><th>Offer terms</th><th>Decision / details</th><th>Updated turn</th></tr></thead>'+
      '<tbody data-gbank-bilateral-outbox-rows>'+renderBilateralSentRequests()+'</tbody></table></div>'+
      '<h5 id="gbank-incoming-requests">Incoming requests · lender decisions</h5><div data-gbank-bilateral-inbox>'+renderBilateralIncomingRequests()+'</div>'+
      '<h5 id="gbank-offers-received">Offers received · borrower decision</h5><div data-gbank-bilateral-offer-rows>'+renderBilateralReceivedOffers()+'</div>'+
      '<h5>Country-to-country loan contracts · principal, interest and repayments</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Role</th><th>Counterparty</th><th>Principal outstanding</th><th>Accrued interest</th><th>Annual rate</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-bilateral-contracts>'+renderBilateralLoanContracts()+'</tbody></table></div>'+
      '<p class="ofx-note">Lender decisions use borrower risk, available Treasury liquidity and negotiated terms.</p></section></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="domestic" hidden>'+
      '<details class="ib-country-register" data-gbank-domestic-bank-directory><summary>Domestic banking systems · central bank, commercial-bank networks and local lending policy · 197 countries</summary>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Domestic commercial / development banks</th><th>Currency</th><th>Policy / deposit rate</th><th>Prime / SME lending rate</th><th>Net interest spread</th><th>Balance-sheet / guidance</th></tr></thead><tbody data-gbank-domestic-bank-rows><tr><td colspan="7">Expand this directory to load country banking profiles.</td></tr></tbody></table></div>'+
      '</details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="world-bank" hidden>'+
      '<div class="ib-worldbank-embedded" data-gbank-worldbank-host hidden aria-label="World Bank loan desk"></div></section></section>';
  }
  function renderCentralBankRow(row) {
    return '<tr data-gbank-central-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+countryFlagEmoji(row.iso2)+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.centralBankName)+'</td><td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td data-gbank-central-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(row.exchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.exchangeRateLocalPerUsd,6))+'</td>'+
      '<td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.reservesUsd===null?'তথ্য অনুপস্থিত':money(row.reservesUsd))+'</td>'+
      '<td>'+esc(row.dataStatus)+'</td></tr>';
  }
  function renderCentralBankRows(filter) {
    const query=norm(filter||'');
    const rows=getCentralBanks().filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if(!rows.length)return '<tr><td colspan="7">No matching central bank in the canonical country roster.</td></tr>';
    return rows.map(renderCentralBankRow).join('');
  }
  function centralBankDirectoryUi() {
    return '<details class="ofx-section" data-gbank-central-directory><summary><strong>National central bank register · '+centralBankRoster.length+' / 197 countries</strong></summary>'+
      '<p>Each country has its own national central-bank identity. Countries using a shared currency retain a national authority record while the FX policy/rate remains shared by currency issuer. Missing country indicators are shown as “তথ্য অনুপস্থিত”.</p>'+
      '<label>Search country, ISO3 or currency<input type="search" data-gbank-central-search placeholder="Search all 197 countries"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Currency</th><th>FX rate / USD</th><th>Inflation</th><th>FX reserves</th><th>Data status</th></tr></thead><tbody data-gbank-central-rows><tr><td colspan="7">Expand to load the 197-country register.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Roster source: the canonical minister country roster manifest. This list does not include territories or unrecognised entities.</p></details>';
  }

  function bilateralCurrencyApi() {
    return g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1 || null;
  }
  function currencyRateLocalPerUsd(code) {
    const value=String(code||'').trim().toUpperCase();
    if(value==='USD')return 1;
    const rate=num(fx&&typeof fx.getRate==='function'?fx.getRate(value,'SIMULATION'):null);
    return rate!==null&&rate>0?rate:null;
  }
  function currencyAgreementActiveRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreements!=='function')return [];
    try{return (bta.getCurrencyAgreements(profileId(player))||[]).filter(row=>String(row.status||'').toUpperCase()==='ACTIVE');}
    catch(_){return [];}
  }
  function currencyAgreementInboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.inbox||[];}
    catch(_){return [];}
  }
  function currencyAgreementOutboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.outbox||[];}
    catch(_){return [];}
  }
  function renderCurrencyAgreementActiveRows() {
    const playerId=profileId(playerProfile()),rows=currencyAgreementActiveRows();
    if(!rows.length)return '<tr><td colspan="6">No active bilateral currency agreements.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===playerId?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(row.effectiveTurn)+' – '+esc(row.expiresTurn)+'</td><td>'+esc(String(row.status||''))+'</td>'+
        '<td>'+esc(String(row.agreementId||''))+'</td></tr>';
    }).join('');
  }
  function renderCurrencyAgreementInbox() {
    const rows=currencyAgreementInboxRows();
    if(!rows.length)return '<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
    return rows.filter(row=>String(row.status||'').toUpperCase()==='PENDING_COUNTERPARTY_ACCEPTANCE').map(row=>{
      const proposer=resolveProfile(row.proposerCountryId);
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(proposer?.name||row.proposerCountryId)+'</strong>'+
        '<span>'+esc(row.status.replace(/_/g,' '))+'</span></div><div class="ib-institution-meta">'+
        esc(row.buyerCountryId)+' · '+esc(row.buyerCurrencyCode)+' ↔ '+esc(row.sellerCountryId)+' · '+esc(row.sellerCurrencyCode)+'</div>'+
        '<div class="ib-institution-meta">Agreed quote: '+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+
        ' local units per USD · effective turn '+esc(row.effectiveTurn)+' · expires '+esc(row.expiresTurn)+'</div>'+
        '<div class="ib-institution-meta">Payment: '+esc(row.paymentTerms?.method||'BANK_TRANSFER')+' · '+esc(row.paymentTerms?.timing||'PER_TRANSACTION')+' · delay '+esc(row.paymentTerms?.paymentDelayTurns??0)+' turns</div>'+
        '<form data-gbank-action="currency-accept"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit">Accept bilateral currency agreement</button></form>'+
        '<form data-gbank-action="currency-reject"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit" class="is-secondary">Decline proposal</button></form></article>';
    }).join('')||'<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
  }
  function renderCurrencyAgreementOutboxRows() {
    const rows=currencyAgreementOutboxRows().slice(-20).reverse();
    if(!rows.length)return '<tr><td colspan="5">No outgoing currency proposals.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===profileId(playerProfile())?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+esc(row.expiresTurn)+'</td></tr>';
    }).join('');
  }
  function currencyAgreementWorkspaceUi() {
    const player=playerProfile(),playerId=profileId(player),currentCurrency=currencyCode(player)||USD;
    if(!player)return '';
    const partners=profiles.filter(row=>profileId(row)!==playerId).sort((a,b)=>a.name.localeCompare(b.name));
    const partner=partners[0]||null,partnerCurrency=partner?currencyCode(partner)||USD:USD;
    const currencies=fx&&typeof fx.getCurrencies==='function'?fx.getCurrencies().slice().sort((a,b)=>a.code.localeCompare(b.code)):[{code:'USD',name:'United States dollar'}];
    const currencyOptions=(selected)=>currencies.map(row=>'<option value="'+esc(row.code)+'"'+(String(row.code)===String(selected)?' selected':'')+'>'+esc(row.code+' · '+row.name)+'</option>').join('');
    const partnerOptions=partners.map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('');
    const buyerRate=currencyRateLocalPerUsd(currentCurrency),sellerRate=currencyRateLocalPerUsd(partnerCurrency);
    return '<section class="ofx-section ib-currency-agreements" data-gbank-currency-workspace>'+
      '<header class="ib-section-head"><div><h4>Bilateral currency agreements</h4><p>USD remains the default for international settlement. A non-USD currency is enabled only after both countries accept the same currencies, quoted rates, effective turn and expiry.</p></div><span class="ib-status">Two-country consent required</span></header>'+
      '<form class="ofx-form" data-gbank-action="currency-proposal">'+
      '<label>Counterparty country<select name="partnerCountryId">'+partnerOptions+'</select></label>'+
      '<label>Player role<select name="playerRole"><option value="BUYER" selected>Player is buyer</option><option value="SELLER">Player is seller</option></select></label>'+
      '<label>Buyer currency<select name="buyerCurrencyCode">'+currencyOptions(currentCurrency)+'</select></label>'+
      '<label>Seller currency<select name="sellerCurrencyCode">'+currencyOptions(partnerCurrency)+'</select></label>'+
      '<label>Buyer rate (local units per USD)<input name="buyerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(buyerRate===null?'':String(buyerRate))+'" required></label>'+
      '<label>Seller rate (local units per USD)<input name="sellerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(sellerRate===null?'':String(sellerRate))+'" required></label>'+
      '<label>Effective turn<input name="effectiveTurn" type="number" min="'+esc(turn())+'" step="1" value="'+esc(turn())+'" required></label>'+
      '<label>Expiry turn<input name="expiresTurn" type="number" min="'+esc(turn()+1)+'" step="1" value="'+esc(turn()+365)+'" required></label>'+
      '<label>Payment method<select name="paymentMethod"><option value="BANK_TRANSFER">Bank transfer</option></select></label>'+
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="365" step="1" value="0" required></label>'+
      '<button type="submit">Send currency agreement proposal</button></form>'+
      '<div class="ofx-result" data-gbank-currency-result role="status">No pending currency proposals.</div>'+
      '<h5>Incoming proposals requiring your decision</h5><div data-gbank-currency-inbox>'+renderCurrencyAgreementInbox()+'</div>'+
      '<h5>Active bilateral currency agreements</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate per USD</th><th>Effective / expiry</th><th>Status</th><th>Agreement ID</th></tr></thead><tbody data-gbank-currency-active-rows>'+renderCurrencyAgreementActiveRows()+'</tbody></table></div>'+
      '<h5>Outgoing proposals</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate</th><th>Status</th><th>Expiry</th></tr></thead><tbody data-gbank-currency-outbox-rows>'+renderCurrencyAgreementOutboxRows()+'</tbody></table></div>'+
      '<p class="ofx-note">Rates are stored as local-currency units per USD. No currency is minted; the settlement bank checks existing treasury balances and the mutually approved exchange rate.</p></section>';
  }

  function policyUi(panel) {
    const profile = playerProfile(), policy = ensurePolicy(profile);
    const accounts = accountSummary(profile), target = resolveProfile('NGA') || resolveProfile('BDG') || profiles.find(p => profileId(p) !== profileId(profile));
    if (!accounts || !profile) return '';
    const currencyOptions = (selected) => {
      const list = fx && fx.getCurrencies ? fx.getCurrencies() : [];
      return list.slice().sort((a, b) => a.code.localeCompare(b.code)).map(c =>
        '<option value="' + esc(c.code) + '"' + (String(c.code) === String(selected) ? ' selected' : '') + '>' + esc(c.code + ' · ' + c.name) + '</option>'
      ).join('');
    };
    const countryOptions = (selected) => profiles.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p =>
      '<option value="' + esc(profileId(p)) + '"' + (profileId(p) === profileId(selected || {}) ? ' selected' : '') + '>' + esc(p.name + ' (' + profileId(p) + ')') + '</option>'
    ).join('');
    return '<section class="ofx-section ib-banking-shell" data-gbank-panel>' +
      '<nav class="ib-view-tabs" data-gbank-view-tabs role="tablist" aria-label="International Banking sections">' +
      '<button type="button" class="ib-view-tab is-active" data-gbank-view-tab="overview" aria-selected="true">Overview</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="transfers" aria-selected="false">Transfers &amp; accounts</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="currency" aria-selected="false">Currency agreements</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="policy" aria-selected="false">Banking policy</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="international-finance" aria-selected="false">International loans</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="central-banks" aria-selected="false">Central banks</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="audit-ledger" aria-selected="false">Audit ledger</button>' +
      '</nav>' +
      '<section class="ib-view-panel" data-gbank-view-panel="overview" role="tabpanel">' +
      '<div class="ofx-heading"><div><h4>Government Banking · Account &amp; Payment Rail</h4><p>Each country balance is a USD-valued portfolio of currency accounts. Treasury remains denominated in USD; cross-border payments settle through USD and use explicit rates, limits and audit entries.</p></div></div>' +
      '<div class="ofx-kpis">' +
      '<article><span>Player Treasury</span><strong>' + esc(money(accounts.treasuryBalanceUsd)) + '</strong><small>' + esc(accounts.integrity) + ' · holds ' + esc(money(accounts.heldTreasuryUsd)) + '</small></article>' +
      '<article><span>Portfolio valuation</span><strong>' + esc(money(accounts.accountPortfolioUsd)) + '</strong><small>Valued using current OMEGA exchange rates</small></article>' +
      '<article><span>Home currency</span><strong>' + esc(policy.homeCurrencyCode || accounts.homeCurrencyCode || 'N/A') + '</strong><small>Secondary accounts start unfunded</small></article>' +
      '<article><span>Clearing fees</span><strong>' + esc(money(bankingState(true).feeRevenueUsd)) + '</strong><small>Modeled revenue · USD</small></article></div></section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="transfers" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Multi-currency settlement</h4>' +
      '<form class="ofx-form" data-gbank-action="transfer">' +
      '<label>Destination country<select name="destinationCountryId">' + countryOptions(target) + '</select></label>' +
      '<label>Send amount<input name="amount" type="number" min="0.000001" step="any" value="1000" required></label>' +
      '<label>Source currency<select name="fromCurrencyCode">' + currencyOptions(accounts.homeCurrencyCode) + '</select></label>' +
      '<label>Destination currency<select name="toCurrencyCode">' + currencyOptions(target ? currencyCode(target) : 'USD') + '</select></label>' +
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns || 0)) + '" required></label>' +
      '<label>Idempotency / payment reference<input name="idempotencyKey" type="text" maxlength="96" placeholder="Optional stable payment key"></label>' +
      '<label>Purpose<input name="reference" type="text" maxlength="160" placeholder="Government import / transfer" required></label>' +
      '<button type="submit">Submit bank transfer</button></form>' +
      '<div class="ofx-result" data-gbank-transfer-result role="status">Ready to submit a bank transfer.</div></section>' +
      '<section class="ofx-section"><h4>Currency accounts</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Currency</th><th>Account balance</th><th>Available</th><th>USD value</th><th>Account source</th><th>Updated turn</th></tr></thead><tbody data-gbank-account-rows>' +
      accounts.accounts.map(a => '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td><td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td><td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>').join('') +
      '</tbody></table></div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="currency" role="tabpanel" hidden>' +
      currencyAgreementWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="policy" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Player country banking &amp; trade controls</h4>' +
      '<form class="ofx-form" data-gbank-action="policy">' +
      '<label>Import tariff (%)<input name="importTariffPct" type="number" min="0" max="' + Number(rules.maximumImportTariffPct || 80) + '" step="0.1" value="' + esc(String(policy.importTariffPct)) + '" required></label>' +
      '<label>Default payment delay (turns)<input name="defaultPaymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns)) + '" required></label>' +
      '<label>Correspondent limit (USD)<input name="correspondentLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.correspondentLimitUsd)) + '" required></label>' +
      '<label>Daily transfer limit (USD)<input name="dailyTransferLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.dailyTransferLimitUsd)) + '" required></label>' +
      '<label>Counterparty-risk tolerance (0–100)<input name="counterpartyRiskTolerancePct" type="number" min="0" max="100" step="1" value="' + esc(String(policy.counterpartyRiskTolerancePct)) + '" required></label>' +
      '<button type="submit">Save banking policy</button></form>' +
      '<div class="ofx-result" data-gbank-policy-result role="status">Banking policy settings for the selected country.</div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="international-finance" role="tabpanel" hidden>' +
      institutionWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="central-banks" role="tabpanel" hidden>' +
      centralBankDirectoryUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="audit-ledger" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Recent Government Banking ledger</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Turn</th><th>Transaction</th><th>From → To</th><th>Amount</th><th>USD notional</th><th>Fee / tariff</th><th>Status</th></tr></thead><tbody data-gbank-ledger-rows>' +
      renderLedgerRows(12) + '</tbody></table></div></section>' +
      '</section></section>';
  }
  function renderLedgerRows(maximum) {
    const bank = bankingState(true);
    return (bank.ledger || []).slice(-(maximum || 12)).reverse().map(row => {
      const from = row.sourceCountryCode || row.buyerCountryCode || '—';
      const to = row.destinationCountryCode || row.sellerCountryCode || '—';
      return '<tr><td>' + esc(row.turn) + '</td><td>' + esc(row.type || '') + '</td><td>' + esc(from + ' → ' + to) + '</td>' +
        '<td>' + esc(qty(row.amount, 3) + ' ' + (row.fromCurrencyCode || row.currencyCode || '')) + '</td>' +
        '<td>' + esc(money(row.amountUsd ?? row.buyerDebitUsd ?? row.sellerCreditUsd)) + '</td>' +
        '<td>' + esc(money(row.feeUsd ?? row.tariffUsd)) + '</td><td>' + esc(row.status || 'POSTED') + '</td></tr>';
    }).join('') || '<tr><td colspan="7">No Government Banking transactions.</td></tr>';
  }
  async function renderInternationalBankingPanel(host) {
    if (!host || typeof host.innerHTML === 'undefined') {
      return { ok:false, code:'INTERNATIONAL_BANKING_HOST_REQUIRED' };
    }
    try {
      if (!initialized) await init();
    } catch (error) {
      return { ok:false, code:'INTERNATIONAL_BANKING_INIT_FAILED', message:String(error && error.message || error) };
    }
    if (!initialized) return { ok:false, code:'INTERNATIONAL_BANKING_NOT_READY' };
    host.setAttribute('data-gbank-international-host', 'true');
    host.innerHTML = policyUi(host);
    bindPanelEvents();
    return { ok:true, countryRosterCount:centralBankRoster.length, institutionCount:getInstitutionCatalog().length };
  }

  function renderPanel() {
    if (!g.document || !initialized) return false;
    const content = g.document.getElementById('ministry-dashboard-content');
    const fxPanel = content && content.querySelector('[data-ofx-panel]');
    const host = fxPanel && fxPanel.querySelector('[data-gbank-panel]');
    if (!fxPanel || host) return false;
    fxPanel.insertAdjacentHTML('beforeend', policyUi(fxPanel));
    bindPanelEvents();
    return true;
  }
  function queueRender() {
    if (panelQueued) return;
    panelQueued = true;
    const run = function () { panelQueued = false; renderPanel(); };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function setBankingTab(root,buttonAttribute,panelAttribute,selectedValue){
    if(!root||typeof root.querySelectorAll!=='function')return false;
    const buttons=Array.from(root.querySelectorAll('['+buttonAttribute+']'));
    const panels=Array.from(root.querySelectorAll('['+panelAttribute+']'));
    buttons.forEach(button=>{
      const active=button.getAttribute(buttonAttribute)===selectedValue;
      button.classList.toggle('is-active',active);
      button.setAttribute('aria-selected',active?'true':'false');
    });
    panels.forEach(panel=>{panel.hidden=panel.getAttribute(panelAttribute)!==selectedValue;});
    return true;
  }

  function bindPanelEvents() {
    if (!g.document || g.document.__omegaGovernmentBankingBound) return;
    g.document.__omegaGovernmentBankingBound = true;
    g.document.addEventListener('submit', function (event) {
      const form = event.target;
      const action = form && form.getAttribute && form.getAttribute('data-gbank-action');
      if (!action) return;
      event.preventDefault();
      const panel = (form && typeof form.closest === 'function' && form.closest('[data-gbank-panel]')) ||
        g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
      const data = {};
      Array.from(form.elements || []).forEach(el => { if (el && el.name) data[el.name] = el.value; });
      const institutionOutput = panel && panel.querySelector('[data-gbank-institution-result]');
      if (action === 'institution-request') {
        const parts=String(data.programKey||'').split(':');
        data.institutionId=parts[0]||'';data.programId=parts[1]||'';
        data.amountUsd=num(data.amountUsd);data.annualInterestRatePct=num(data.annualInterestRatePct);
        data.termYears=num(data.termYears);data.graceYears=num(data.graceYears);
        const result=requestInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Application reviewed: '+String(result.application?.status||result.code).replace(/_/g,' ')+'. Privately routed to '+String(result.application?.routedToCountryCount||0)+' other country banking inboxes. '+String(result.application?.decisionReason||result.message||'')
            :'Application rejected: '+String(result&&result.code||'UNKNOWN')+'. '+String(result&&result.message||result&&result.application&&result.application.decisionReason||'');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-accept') {
        const result=acceptInstitutionOffer(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution offer accepted. Funds were posted to Finance Treasury and sovereign debt.'
            :'Offer acceptance failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-repay') {
        data.amountUsd=num(data.amountUsd);
        const result=repayInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution repayment posted. Treasury and national debt were updated.'
            :'Repayment failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if(action==='bilateral-request'){
        data.amountUsd=num(data.amountUsd);
        const result=requestCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Request sent to '+String(result.request?.lenderCountryName||result.request?.lenderCountryCode)+'. Current status: waiting for lender response.':'Request rejected: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-offer'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'OFFER'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan offer issued at '+String(result.request?.annualInterestRatePct)+'% for '+String(result.request?.termYears)+' years. Borrower acceptance is still required.':'Offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-reject'){
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'REJECT'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'The country loan request was rejected. No Treasury balance changed.':'Decision failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);}
      } else if(action==='bilateral-counter'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=counterCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok
          ?'Counter-offer sent. The NPC lender will evaluate your amount, rate and repayment term under its 3–7% policy. No money has moved.'
          :'Counter-offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');
          output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-accept'){
        const result=acceptCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan accepted. '+money(result.contract?.originalPrincipalUsd)+' was debited from the lender Treasury and credited to this country&#39;s Treasury; both Finance ledgers and sovereign debt were updated.':'Acceptance failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-repay'){
        data.amountUsd=num(data.amountUsd);
        const result=repayCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Repayment posted to both country Finance ledgers. Principal and interest were separated.':'Repayment failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if (action === 'transfer') {
        data.amount = num(data.amount); data.paymentDelayTurns = num(data.paymentDelayTurns);
        const result = settleTransfer(data, false);
        const output = panel && panel.querySelector('[data-gbank-transfer-result]');
        if (output) {
          output.textContent = result && result.ok
            ? (result.pending ? 'Payment scheduled for turn ' + result.dueTurn + '. Funds are held and cannot be spent twice.'
              : 'Payment settled. Transaction ' + result.transactionId + ' was recorded with an auditable FX quote.')
            : 'Payment rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      } else if (action === 'currency-proposal') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),partner=resolveProfile(data.partnerCountryId);
        const output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const role=String(data.playerRole||'BUYER').toUpperCase();
        const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
        const terms={
          buyerCountryId:profileId(buyer),sellerCountryId:profileId(seller),
          buyerCurrencyCode:String(data.buyerCurrencyCode||'').trim().toUpperCase(),
          sellerCurrencyCode:String(data.sellerCurrencyCode||'').trim().toUpperCase(),
          buyerRateLocalPerUsd:num(data.buyerRateLocalPerUsd),sellerRateLocalPerUsd:num(data.sellerRateLocalPerUsd),
          effectiveTurn:num(data.effectiveTurn),expiresTurn:num(data.expiresTurn),
          paymentTerms:{method:String(data.paymentMethod||'BANK_TRANSFER'),timing:'PER_TRANSACTION',paymentDelayTurns:num(data.paymentDelayTurns)}
        };
        const result=bta&&player&&partner&&typeof bta.proposeCurrencyAgreement==='function'
          ?bta.proposeCurrencyAgreement(profileId(player),terms)
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Currency proposal sent to '+String(partner.name||profileId(partner))+'. Both countries must retain matching active terms before non-USD settlement.'
            :'Currency proposal rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-accept') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.acceptCurrencyAgreement==='function'
          ?bta.acceptCurrencyAgreement(profileId(player),String(data.proposalId||''))
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency agreement is active on both country ledgers. New requests may explicitly select agreement '+String(result.agreement?.agreementId||'')+'.'
            :'Agreement acceptance rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-reject') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.rejectCurrencyAgreement==='function'
          ?bta.rejectCurrencyAgreement(profileId(player),String(data.proposalId||''),'PLAYER_DECLINED')
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency proposal declined. No settlement terms or currency balances were changed.'
            :'Proposal decline rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'policy') {
        ['importTariffPct','defaultPaymentDelayTurns','correspondentLimitUsd','dailyTransferLimitUsd','counterpartyRiskTolerancePct'].forEach(k => { data[k] = num(data[k]); });
        const result = updateTradePolicy({ ...data, countryId: profileId(playerProfile()) });
        const output = panel && panel.querySelector('[data-gbank-policy-result]');
        if (output) {
          output.textContent = result && result.ok ? result.message : 'Policy rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      }
      const refreshByAction = {
        'institution-request':['institutions'],
        'institution-accept':['accounts','ledger','institutions','loanPolicy'],
        'institution-repay':['accounts','ledger','institutions','loanPolicy'],
        'bilateral-request':['bilateral'],
        'bilateral-offer':['bilateral'],
        'bilateral-reject':['bilateral'],
        'bilateral-counter':['bilateral'],
        'bilateral-accept':['accounts','ledger','bilateral','loanPolicy'],
        'bilateral-repay':['accounts','ledger','bilateral','loanPolicy'],
        'transfer':['accounts','ledger'],
        'currency-proposal':['currency'],
        'currency-accept':['currency'],
        'currency-reject':['currency'],
        'policy':['loanPolicy']
      };
      queuePanelRefresh(refreshByAction[action] || ['accounts','ledger']);
    });
    g.document.addEventListener('toggle', function(event){
      const details=event&&event.target;
      if(!details||!details.matches||!details.matches('[data-gbank-domestic-bank-directory]')||!details.open)return;
      const rows=details.querySelector('[data-gbank-domestic-bank-rows]');
      if(rows&&details.getAttribute('data-loaded-revision')!==String(bankingDataRevision)){
        rows.innerHTML=renderDomesticBankDirectoryRows();
        details.setAttribute('data-loaded-revision',String(bankingDataRevision));
      }
    },true);
    g.document.addEventListener('input', function (event) {
      const el=event.target;
      if(el&&el.matches&&el.matches('[data-gbank-economic-search]')){
        const panel=(el&&el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]')||g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-economic-rows]');
        if(rows)rows.innerHTML=renderEconomicCountryRows(el.value);
      }
      if(el&&el.matches&&el.matches('[data-gbank-central-search]')){
        const panel=g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-central-rows]');
        if(rows)rows.innerHTML=renderCentralBankRows(el.value);
      }
    });
    g.document.addEventListener('toggle',function(event){
      const details=event.target;
      if(!details||!details.matches||!details.open)return;
      if(details.matches('[data-gbank-ranking-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rankings=getInternationalBankingRankings();
          const donorRows=details.querySelector('[data-gbank-donor-ranking]');
          const stableRows=details.querySelector('[data-gbank-stability-ranking]');
          if(donorRows)donorRows.innerHTML=renderDonorRankingRows(rankings.topDonors);
          if(stableRows)stableRows.innerHTML=renderStabilityRankingRows(rankings.mostStable);
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-economic-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rows=details.querySelector('[data-gbank-economic-rows]');
          const search=details.querySelector('[data-gbank-economic-search]');
          if(rows)rows.innerHTML=renderEconomicCountryRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-central-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(centralBankRevision)){
          const rows=details.querySelector('[data-gbank-central-rows]');
          const search=details.querySelector('[data-gbank-central-search]');
          if(rows)rows.innerHTML=renderCentralBankRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(centralBankRevision));
        }
      }
    },true);
    g.document.addEventListener('click', function (event) {
      const mainTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-view-tab]');
      if(mainTab){
        const root=mainTab.closest&&mainTab.closest('[data-gbank-panel]');
        setBankingTab(root,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainTab.getAttribute('data-gbank-view-tab')||'overview'));
        return;
      }
      const workspaceTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-workspace-tab]');
      if(workspaceTab){
        const workspace=workspaceTab.closest&&workspaceTab.closest('[data-gbank-institution-workspace]');
        setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
          String(workspaceTab.getAttribute('data-gbank-workspace-tab')||'overview'));
        return;
      }
      const jump=event.target&&event.target.closest&&event.target.closest('[data-gbank-jump]');
      if(jump){
        event.preventDefault();
        const targetId=String(jump.getAttribute('data-gbank-jump')||'');
        const panel=jump.closest&&jump.closest('[data-gbank-panel]');
        const target=(panel&&panel.querySelector('#'+targetId))||g.document.getElementById(targetId);
        const mainView=target&&target.closest&&target.closest('[data-gbank-view-panel]');
        if(mainView&&mainView.hidden)setBankingTab(panel,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainView.getAttribute('data-gbank-view-panel')||'overview'));
        const workspaceView=target&&target.closest&&target.closest('[data-gbank-workspace-view]');
        if(workspaceView&&workspaceView.hidden){
          const workspace=workspaceView.closest&&workspaceView.closest('[data-gbank-institution-workspace]');
          setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
            String(workspaceView.getAttribute('data-gbank-workspace-view')||'overview'));
        }
        if(target&&typeof target.scrollIntoView==='function')target.scrollIntoView({behavior:'smooth',block:'center'});
        const focusTarget=target&&target.querySelector&&target.querySelector('input,select,button');
        if(focusTarget&&typeof focusTarget.focus==='function')focusTarget.focus();
        return;
      }
      const button=event.target&&event.target.closest&&event.target.closest('[data-gbank-open-worldbank]');
      if(!button)return;
      event.preventDefault();
      const panel=button.closest&&button.closest('[data-gbank-panel]');
      const host=panel&&panel.querySelector('[data-gbank-worldbank-host]');
      const wb=worldBankApi();
      if(!host||!wb||typeof wb.renderToHost!=='function'){
        if(host)host.textContent='World Bank loan desk is unavailable in this session. The International Bank application ledger remains available above.';
        return;
      }
      host.hidden=false;
      const workspace=button.closest&&button.closest('[data-gbank-institution-workspace]');
      setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view','world-bank');
      button.disabled=true;
      Promise.resolve(wb.renderToHost(host,'lend')).then(function(result){
        button.disabled=false;
        if(!result||result.ok!==true)host.textContent='World Bank loan desk could not be opened: '+String(result&&result.message||result&&result.code||'RUNTIME_UNAVAILABLE');
        else if(host.scrollIntoView)host.scrollIntoView({behavior:'smooth',block:'start'});
      }).catch(function(error){
        button.disabled=false;
        host.textContent='World Bank loan desk could not be opened: '+String(error&&error.message||error||'UNKNOWN_ERROR');
      });
    });
    g.document.addEventListener('change', function (event) {
      const el = event.target;
      if(el&&el.matches&&el.matches('[data-gbank-policy-country]')){
        const panel=(el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]');
        const preview=panel&&panel.querySelector('[data-gbank-loan-policy-preview]');
        if(preview)preview.innerHTML=renderCountryLoanPolicy(el.value);
      }
      if (el && el.matches && el.matches('[data-gbank-action="transfer"] select[name="destinationCountryId"]')) {
        const target = resolveProfile(el.value);
        const to = g.document.querySelector('[data-gbank-action="transfer"] select[name="toCurrencyCode"]');
        if (target && to) to.value = currencyCode(target) || USD;
      }
      const currencyForm=el&&el.closest&&el.closest('[data-gbank-action="currency-proposal"]');
      if(currencyForm&&el.matches&&el.matches('select[name="partnerCountryId"],select[name="playerRole"],select[name="buyerCurrencyCode"],select[name="sellerCurrencyCode"]')){
        const partner=resolveProfile(currencyForm.querySelector('[name="partnerCountryId"]')?.value);
        const player=playerProfile(),role=String(currencyForm.querySelector('[name="playerRole"]')?.value||'BUYER').toUpperCase();
        if(partner&&player&&(el.name==='partnerCountryId'||el.name==='playerRole')){
          const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
          const buyerCode=currencyCode(buyer)||USD,sellerCode=currencyCode(seller)||USD;
          currencyForm.querySelector('[name="buyerCurrencyCode"]').value=buyerCode;
          currencyForm.querySelector('[name="sellerCurrencyCode"]').value=sellerCode;
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(buyerCode)??'';
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(sellerCode)??'';
        }else if(el.name==='buyerCurrencyCode'){
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }else if(el.name==='sellerCurrencyCode'){
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }
      }
    });
  }
  const DEFAULT_PANEL_REFRESH_SECTIONS = Object.freeze([
    'accounts','ledger','loanPolicy','bilateral','institutions','currency'
  ]);
  function queuePanelRefresh(sections, countryCode, globalRefresh) {
    const requested = Array.isArray(sections) ? sections
      : typeof sections === 'string' ? [sections] : DEFAULT_PANEL_REFRESH_SECTIONS;
    requested.forEach(section => {
      const name = String(section || '').trim();
      if (name) panelRefreshPendingSections.add(name);
    });
    if (Array.isArray(countryCode)) countryCode.forEach(code => {
      if (code) panelRefreshPendingCountryCodes.add(norm(code));
    });
    else if (countryCode) panelRefreshPendingCountryCodes.add(norm(countryCode));
    if (globalRefresh === true) panelRefreshPendingGlobal = true;
    if (panelRefreshQueued) return;
    panelRefreshQueued = true;
    const run = function () {
      panelRefreshQueued = false;
      const options = {
        sections:Array.from(panelRefreshPendingSections),
        countryCodes:Array.from(panelRefreshPendingCountryCodes),
        global:panelRefreshPendingGlobal
      };
      panelRefreshPendingSections.clear();
      panelRefreshPendingCountryCodes.clear();
      panelRefreshPendingGlobal = false;
      refreshPanel(options);
    };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function refreshCentralBankCountryRow(panel, countryCode, searchValue) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    if (!body || !countryCode) return;
    ensureCentralBankCacheKey();
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-central-country="'+safeCode+'"]');
    const row = getCachedCentralBank(countryCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderCentralBankRow(row);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshEconomicCountryRow(panel, countryCode, searchValue, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    if (!body || !countryCode) return;
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-economic-country="'+safeCode+'"]');
    const rankings = rankingSnapshot || getInternationalBankingRankings();
    const row = rankings.allCountries.find(item => item && norm(item.countryCode) === safeCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderEconomicCountryRows(safeCode, rankings);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshPanel(options) {
    if (g.Game && g.Game.Map && g.Game.Map.__omegaMapUiActive === true) return;
    const content = g.document && g.document.getElementById('ministry-dashboard-content');
    const panel = (g.document && g.document.querySelector && g.document.querySelector('[data-gbank-international-host]')) ||
      (content && content.querySelector('[data-gbank-panel]'));
    if (!panel) return;
    const requested = new Set(options && Array.isArray(options.sections) ? options.sections : DEFAULT_PANEL_REFRESH_SECTIONS);
    const wants = section => requested.has('*') || requested.has(section);
    const countryCodes = options && Array.isArray(options.countryCodes) ? options.countryCodes : [];
    const globalRefresh = !!(options && options.global);
    let rankingSnapshot = null;
    const getRankingSnapshot = function () {
      if (!rankingSnapshot) rankingSnapshot = getInternationalBankingRankings();
      return rankingSnapshot;
    };
    panelRefreshCount += 1;
    panelRefreshLastSections = Array.from(requested);

    if (wants('accounts')) {
      const summary = accountSummary(playerProfile());
      const rows = panel.querySelector('[data-gbank-account-rows]');
      if (summary && rows) rows.innerHTML = summary.accounts.map(a =>
        '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td>' +
        '<td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td>' +
        '<td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>'
      ).join('');
    }
    if (wants('ledger')) {
      const ledger = panel.querySelector('[data-gbank-ledger-rows]');
      if (ledger) ledger.innerHTML = renderLedgerRows(12);
    }
    if (wants('loanPolicy')) {
      const policyCountry = panel.querySelector('[data-gbank-policy-country]');
      const policyPreview = panel.querySelector('[data-gbank-loan-policy-preview]');
      if (policyCountry && policyPreview)
        policyPreview.innerHTML = renderCountryLoanPolicy(policyCountry.value || profileId(playerProfile()));
    }
    if (wants('domesticBanks')) {
      const domesticBankRows = panel.querySelector('[data-gbank-domestic-bank-rows]');
      const domesticBankDirectory = panel.querySelector('[data-gbank-domestic-bank-directory]');
      if (domesticBankRows && domesticBankDirectory && domesticBankDirectory.open &&
          domesticBankDirectory.getAttribute('data-loaded-revision') !== String(bankingDataRevision)) {
        domesticBankRows.innerHTML = renderDomesticBankDirectoryRows();
        domesticBankDirectory.setAttribute('data-loaded-revision', String(bankingDataRevision));
      }
    }
    if (wants('bilateral')) {
      const bilateralOutbox = panel.querySelector('[data-gbank-bilateral-outbox-rows]');
      if (bilateralOutbox) bilateralOutbox.innerHTML = renderBilateralSentRequests();
      const bilateralInbox = panel.querySelector('[data-gbank-bilateral-inbox]');
      if (bilateralInbox) bilateralInbox.innerHTML = renderBilateralIncomingRequests();
      const bilateralOffers = panel.querySelector('[data-gbank-bilateral-offer-rows]');
      if (bilateralOffers) bilateralOffers.innerHTML = renderBilateralReceivedOffers();
      const bilateralContracts = panel.querySelector('[data-gbank-bilateral-contracts]');
      if (bilateralContracts) bilateralContracts.innerHTML = renderBilateralLoanContracts();
    }
    if (wants('institutions')) {
      const applications = panel.querySelector('[data-gbank-institution-applications]');
      if (applications) applications.innerHTML = renderInstitutionApplicationRows();
      const contracts = panel.querySelector('[data-gbank-institution-contracts]');
      if (contracts) contracts.innerHTML = renderInstitutionContractRows();
    }
    if (wants('rankings')) {
      const rankingDirectory = panel.querySelector('[data-gbank-ranking-directory]');
      if (rankingDirectory && rankingDirectory.open &&
          rankingDirectory.getAttribute('data-loaded-revision') !== String(economicBoardRevision)) {
        const rankings = getRankingSnapshot();
        const donorRows = panel.querySelector('[data-gbank-donor-ranking]');
        if (donorRows) donorRows.innerHTML = renderDonorRankingRows(rankings.topDonors);
        const stableRows = panel.querySelector('[data-gbank-stability-ranking]');
        if (stableRows) stableRows.innerHTML = renderStabilityRankingRows(rankings.mostStable);
        rankingDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('economic')) {
      const economicDirectory = panel.querySelector('[data-gbank-economic-directory]');
      const economicRows = panel.querySelector('[data-gbank-economic-rows]');
      const economicSearch = panel.querySelector('[data-gbank-economic-search]');
      if (economicDirectory && economicDirectory.open && economicRows) {
        if (globalRefresh || economicDirectory.getAttribute('data-loaded-revision') === null) {
          const rankings = getRankingSnapshot();
          economicRows.innerHTML = renderEconomicCountryRows(economicSearch && economicSearch.value || '', rankings);
        } else if (countryCodes.length) {
          const rankings = getRankingSnapshot();
          countryCodes.forEach(code => refreshEconomicCountryRow(panel, code,
            economicSearch && economicSearch.value || '', rankings));
          updateEconomicCountryRankCells(panel, rankings);
        }
        economicDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('currency')) {
      const currencyActive = panel.querySelector('[data-gbank-currency-active-rows]');
      if (currencyActive) currencyActive.innerHTML = renderCurrencyAgreementActiveRows();
      const currencyInbox = panel.querySelector('[data-gbank-currency-inbox]');
      if (currencyInbox) currencyInbox.innerHTML = renderCurrencyAgreementInbox();
      const currencyOutbox = panel.querySelector('[data-gbank-currency-outbox-rows]');
      if (currencyOutbox) currencyOutbox.innerHTML = renderCurrencyAgreementOutboxRows();
    }
    if (wants('economicFx')) refreshEconomicBoardFxRates(panel);
    if (wants('centralBankFx')) refreshCentralBankFxRates(panel);
    if (wants('centralBanks')) {
      const centralDirectory = panel.querySelector('[data-gbank-central-directory]');
      const centralRows = centralDirectory && centralDirectory.querySelector('[data-gbank-central-rows]');
      const centralSearch = centralDirectory && centralDirectory.querySelector('[data-gbank-central-search]');
      if (centralRows && centralDirectory.open) {
        if (globalRefresh || centralDirectory.getAttribute('data-loaded-revision') === null) {
          centralRows.innerHTML = renderCentralBankRows(centralSearch && centralSearch.value || '');
        } else {
          countryCodes.forEach(code => refreshCentralBankCountryRow(panel, code, centralSearch && centralSearch.value || ''));
        }
        centralDirectory.setAttribute('data-loaded-revision', String(centralBankRevision));
      }
      const centralHeading = panel.querySelector('[data-gbank-central-directory] summary');
      if (centralHeading) centralHeading.textContent = 'National central bank register · ' + centralBankRoster.length + ' / 197 countries';
    }
  }
  function installObserver() {
    if (!g.document || panelObserver || typeof g.MutationObserver !== 'function') return;
    const content = g.document.getElementById('ministry-dashboard-content');
    if (!content) return;
    panelObserver = new g.MutationObserver(function () {
      const now = g.document.getElementById('ministry-dashboard-content');
      if (now && now.querySelector('[data-ofx-panel]') && !now.querySelector('[data-gbank-panel]')) queueRender();
    });
    panelObserver.observe(content, { childList: true, subtree: true });
  }
  function reconcileKnownCountry(countryValue, options) {
    const profile = countryValue && typeof countryValue === 'object'
      ? countryValue : resolveProfile(countryValue);
    if (!profile) return { ok:false, skipped:true, code:'COUNTRY_NOT_FOUND' };
    const bank = bankingState(false);
    const books = bank && bank.accountsByCountry;
    const id = profileId(profile);
    // Reconcile only an account book that already exists. Never create every
    // country's banking state just because one Finance record changed.
    if (!obj(books && books[id]))
      return { ok:true, skipped:true, code:'BANK_ACCOUNT_NOT_MATERIALIZED', countryCode:id };
    return reconcileCountry(profile, options || {});
  }
  function invalidateBankingReadCaches(countryValue) {
    if (countryValue) return markCountryEconomicBoardDirty(countryValue);
    bankingDataRevision += 1;
    markAllEconomicBoardDirty();
    return true;
  }
  function revalueOrReconcileAll() {
    const results = [];
    for (const p of profiles) {
      try {
        if (!obj(bankingState(false).accountsByCountry[profileId(p)])) continue;
        // A Finance cash delta outside Government Banking (payroll, spending, new receipts)
        // is preserved and explicitly reconciled into the USD clearing sub-account.
        results.push({ countryCode: profileId(p), result: reconcileCountry(p) });
      } catch (error) { results.push({ countryCode: profileId(p), error: String(error && error.message || error) }); }
    }
    return results;
  }
  function diagnostics() {
    const bank = bankingState(true);
    const accounts = Object.values(bank.accountsByCountry || {});
    const pending = Object.values(bank.pendingTransfers || {}).filter(x => x.status === 'PENDING').length
      + Object.values(bank.pendingTradeSettlements || {}).filter(x => x.status === 'PENDING').length;
    const ids = Object.keys(bank.idempotency || {});
    return {
      version: VERSION, initialized, profileCount: profiles.length,
      countryAccountBooks: accounts.length,
      currencyAccountCount: accounts.reduce((sum, b) => sum + Object.keys(b.accounts || {}).length, 0),
      pendingPayments: pending, idempotencyKeys: ids.length,
      settledTransactions: (bank.ledger || []).filter(x => x.status === 'SETTLED').length,
      ledgerCount: (bank.ledger || []).length, heldEscrowUsd: num(bank.pendingEscrowUsd) || 0,
      fxReferenceRateDate: bank.fxMarket && bank.fxMarket.referenceRateDate || null,
      playerCountryCode: playerProfile() && profileId(playerProfile()),
      clearingBaseCurrency: USD,
      tradeSettlementIntegration: typeof api.prepareTradeSettlement === 'function',
      centralBankRosterCount:centralBankRoster.length,
      centralBankRegistryReady:centralBankRoster.length===197,
      institutionCount:getInstitutionCatalog().length,
      institutionApplications:(institutionNetwork(false)?.applications||[]).length,
      reconciliationScope:'AFFECTED_COUNTRY_ONLY',
      bankingPanelHeavySectionsLazy:true,
      bankingPanelDataRevision:bankingDataRevision,
      economicBoardRevision,
      economicBoardCachedCountryCount:economicBoardRowsByCountry.size,
      economicBoardDirtyCountryCount:economicBoardDirtyCountries.size,
      economicBoardCountryRowsRecomputed,
      economicBoardLastRecomputedCountryCodes:economicBoardLastRecomputedCountryCodes.slice(),
      centralBankRevision,
      centralBankDirtyCountryCount:centralBankDirtyCountries.size,
      unresolvedFinanceEventCount,
      bankingPanelRefreshCount:panelRefreshCount,
      bankingPanelLastRefreshSections:panelRefreshLastSections.slice(),
      institutionalContracts:(institutionNetwork(false)?.contracts||[]).length,
      institutionNetworkUsesSingleClearingAuthority:true,
      routedNotificationCount:(institutionNetwork(false)?.notificationQueue||[]).length,
      npcLoanNeedCount:(institutionNetwork(false)?.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      economicBoardCountryCount:centralBankRoster.length,
      privateCountryInboxEnabled:true,
      npcRequestsExcludePlayerNotifications:true,
      currentTurn: turn(),
      lastReconciliationErrors: clone((bank.diagnostics && bank.diagnostics.reconciliationErrors) || []).slice(-8)
    };
  }
  async function init() {
    if (initialized) { installObserver(); queueRender(); return diagnostics(); }
    if (initPromise) return initPromise;
    initPromise = (async function () {
      finance = g.OmegaFinanceMinistry || g.Omega && g.Omega.FinanceMinistry || null;
      fx = g.OmegaForexMonetaryEngine || null;
      if (!finance || typeof finance.getProfiles !== 'function') throw new Error('FINANCE_RUNTIME_NOT_READY');
      if (!fx || typeof fx.getRate !== 'function') throw new Error('FX_RUNTIME_NOT_READY');
      if (typeof finance.init === 'function') await finance.init();
      if (typeof fx.init === 'function') await fx.init();
      profiles = finance.getProfiles() || [];
      if (!Array.isArray(profiles) || !profiles.length) throw new Error('ECONOMIC_PROFILE_REGISTRY_EMPTY');
      byId = new Map();
      profiles.forEach(p => [p.name, p.iso3, p.countryCode, p.iso2, p.economyKey].filter(Boolean).forEach(k => byId.set(norm(k), p)));
      const fetcher = typeof g.fetchResilient === 'function'
        ? g.fetchResilient : (url => g.fetch(url + '?v=' + encodeURIComponent(VERSION)).then(res => {
          if (!res || res.ok === false) throw new Error('BANK_RULES_FETCH_FAILED');
          return res.json();
        }));
      try {
        const loaded = await fetcher('government_banking_rules_v1.json');
        if (obj(loaded)) rules = Object.assign({}, DEFAULT_RULES, loaded);
      } catch (_) {}
      try {
        const rosterManifest=await fetcher('minister_country_roster_manifest_v1.json');
        loadCentralBankRoster(rosterManifest);
      } catch (_) {
        centralBankRoster=[];centralBankByCode=new Map();
      }
      const bank = bankingState(true);
      bank.provider = 'OMEGA_SIMULATION_CLEARING';
      bank.initializedTurn = turn();
      bank.referenceDataPolicy = 'OFFICIAL_REFERENCE_RATES_ARE_QUOTES_ONLY';
      profiles.forEach(p => {
        // Create only identities/empty account catalogues at boot; existing Treasury balances
        // are seeded lazily as USD at first use so boot does not build 249 heavy dashboards.
        ensurePolicy(p);
      });
      initialized = true;
      g.Omega = g.Omega || {};
      g.Omega.GovernmentBanking = api;
      g.OmegaGovernmentBanking = api;
      g.addEventListener?.('OMEGA_SIMULATION_TURN_COMMITTED', function (event) {
        processPendingTransfers();
        processInstitutionContracts(event);
        processAutonomousLoanNeeds(event);
        processAutonomousBilateralLoanDecisions(event);
        processBilateralCountryLoanContracts(event);
        reconcileKnownCountry(playerProfile());
        queuePanelRefresh(['accounts','ledger','bilateral','institutions','currency','loanPolicy','rankings','economic']);
      });
      g.addEventListener?.('OMEGA_FX_MARKET_UPDATED', function (event) {
        const d = event && event.detail || {};
        updateFxReference({ provider: 'FRANKFURTER_V2', date: d.referenceRateDate, status: 'SIMULATION_MARKET_UPDATED' });
        const player = playerProfile();
        const playerCode = player && profileId(player);
        queuePanelRefresh(['accounts','currency','economicFx','centralBankFx'], playerCode);
      });
      g.addEventListener?.('OMEGA_FINANCE_STATE_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const profile = resolveProfile(detail.countryCode || detail.iso3 || detail.countryId);
        if (!profile) {
          unresolvedFinanceEventCount += 1;
          return;
        }
        invalidateBankingReadCaches(profile);
        reconcileKnownCountry(profile);
        const player = playerProfile();
        const sections = ['rankings','economic','centralBanks'];
        if (player && profileId(profile) === profileId(player))
          sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections, profileId(profile));
      });
      g.addEventListener?.('OMEGA_WORLD_BANK_LENDING_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const codes = [detail.countryCode, detail.iso3, detail.countryId,
          detail.borrowerCountryCode, detail.lenderCountryCode].filter(Boolean);
        const profilesToRefresh = Array.from(new Set(codes.map(code => resolveProfile(code))
          .filter(Boolean).map(profile => profileId(profile))));
        profilesToRefresh.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const player = playerProfile();
        const playerCode = player && profileId(player);
        const sections = ['institutions','bilateral'];
        if (profilesToRefresh.includes(playerCode)) sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections.concat(['rankings','economic','centralBanks']), profilesToRefresh);
      });
      // Assessment summaries describe the lending decision cache, not the 197-row
      // economic evidence board. Refresh the visible loan adviser; do not invalidate
      // the economic or central-bank country caches for this aggregate event.
      g.addEventListener?.('OMEGA_WORLD_BANK_ASSESSMENTS_UPDATED', function () {
        queuePanelRefresh(['loanPolicy','institutions']);
      });
      const onCountryMonetaryUpdate = function (event) {
        const detail = event && event.detail || {};
        const code = detail.countryCode || detail.iso3 || detail.countryId;
        const profile = code && resolveProfile(code);
        if (!profile) {
          queuePanelRefresh(['currency','centralBanks']);
          return;
        }
        invalidateBankingReadCaches(profile);
        queuePanelRefresh(['currency','loanPolicy','rankings','economic','centralBanks',
          'economicFx','centralBankFx'], profileId(profile));
      };
      g.addEventListener?.('OMEGA_MONETARY_POLICY_UPDATED', onCountryMonetaryUpdate);
      g.addEventListener?.('OMEGA_FX_INTERVENTION_SETTLED', onCountryMonetaryUpdate);
      const onCountryMacroUpdate = function (event) {
        const detail = event && event.detail || {};
        const values = Array.isArray(detail.updatedCountryCodes) ? detail.updatedCountryCodes
          : [detail.countryCode || detail.countryId || detail.playerCountryCode].filter(Boolean);
        const codes = Array.from(new Set(values.map(value => resolveProfile(value))
          .filter(Boolean).map(profile => profileId(profile))));
        if (!codes.length) return;
        codes.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const sections = ['rankings','economic','centralBanks','loanPolicy'];
        const player = playerProfile();
        if (player && codes.includes(profileId(player))) sections.push('accounts','ledger');
        queuePanelRefresh(sections, codes);
      };
      g.addEventListener?.('OMEGA_MACRO_STABILITY_STATE_UPDATED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_MACRO_STABILITY_TURN_PROCESSED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_FINANCE_RUNTIME_READY', function () { init().catch(() => {}); });
      g.addEventListener?.('OMEGA_READY', function () { init().catch(() => {}); });
      installObserver(); queueRender();
      dispatch('OMEGA_GOVERNMENT_BANKING_READY', diagnostics());
      return diagnostics();
    })();
    try { return await initPromise; } finally { if (!initialized) initPromise = null; }
  }
  const api = {
    VERSION, init, diagnostics, renderInternationalBankingPanel, accountSummary, resolveCountry: resolveProfile,
    getTransaction: transactionId => existingTransaction(transactionId),
    quoteTransfer, transfer: (input) => settleTransfer(input, false), convert,
    updateTradePolicy, setRiskProfile, riskScore,
    prepareTradeSettlement, commitTradeSettlement, cancelTradeSettlement,
    getReservedTreasuryUsd, reconcile: reconcileAll, processPendingTransfers,
    fundWorldBankLiquidity: transferWorldBankFunding,
    getCentralBanks, getCentralBank,recordCentralBankLoanSettlement,getCentralBankClearingLedger,
    getInstitutionOutstandingBalance,
    getCountryEconomicBoard:countryEconomicBoard,
    getCountryEconomicBoardPage,
    getInternationalBankingRankings,
    getCountryInbox,
    requestCountryLoan,respondToCountryLoanRequest,acceptCountryLoanOffer,counterCountryLoanOffer,repayCountryLoan,
    getCountryBilateralLoans,getCountryBilateralLoanQuote,processAutonomousBilateralLoanDecisions,processBilateralCountryLoanContracts,
    getCountryLoanPolicy,getDomesticBankingSystem,getDomesticBankingDirectory,getCurrentTurn:turn,
    routeFinancingRequest,
    processAutonomousLoanNeeds,
    getInstitutionOutstandingBalance,
    applyCentralBankPolicy, interveneCentralBank,
    getInstitutions:getInstitutionCatalog, getInstitutionNetwork,getInstitutionLoanQuote,
    requestInstitutionFinance, acceptInstitutionOffer, repayInstitutionFinance,
    processInstitutionContracts,
    getCountryAccount: countryValue => accountSummary(countryValue),
    getCountryPolicy: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? policySnapshot(p) : null;
    },
    getState: () => clone(bankingState(true)),
    getCountryBalances: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? accountSummary(p) : null;
    },
    getRiskReport: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? riskScore(p) : null;
    }
  };
  g.Omega = g.Omega || {};
  g.Omega.GovernmentBanking = api;
  g.OmegaGovernmentBanking = api;
  if (g.document) {
    g.addEventListener?.('load', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
    if (g.document.readyState === 'complete' || g.document.readyState === 'interactive')
      Promise.resolve().then(() => init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)));
    else g.document.addEventListener?.('DOMContentLoaded', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
  }
})(typeof window !== 'undefined' ? window : globalThis);
+transactionId,lenderType=String(input.lenderType||'INSTITUTION').toUpperCase();
    const lenderId=String(input.lenderId||'INTERNATIONAL_BANK').trim().toUpperCase();
    const fingerprint=JSON.stringify({borrower:profileId(borrower),lenderType,lenderId,contractId:String(input.contractId||''),
      amount:Math.round(amount*100)/100,principal:Math.round(principal*100)/100,interest:Math.round(interest*100)/100});
    const prior=network.centralBankClearingByTransactionId[storageKey];
    if(prior){
      if(prior.fingerprint!==fingerprint)return{ok:false,code:'CENTRAL_BANK_CLEARING_IDEMPOTENCY_CONFLICT',transactionId};
      return{ok:true,duplicate:true,settlement:clone(prior.settlement),settlementId:prior.settlement.settlementId};
    }
    const destinationType=lenderType==='COUNTRY_CENTRAL_BANK'?'LENDER_COUNTRY_TREASURY':
      lenderType==='WORLD_BANK_POOL'?'WORLD_BANK_LIQUIDITY_POOL':'INSTITUTION_SETTLEMENT_ACCOUNT';
    const settlement={settlementId:'CBC-'+transactionId,transactionId,
      borrowerCountryCode:profileId(borrower),borrowerCountryName:borrower.name,
      centralBankCountryCode:profileId(borrower),lenderType,lenderId,
      lenderCountryCode:input.lenderCountryCode?profileId(resolveProfile(input.lenderCountryCode)||{countryCode:input.lenderCountryCode}):null,
      contractId:String(input.contractId||''),amountUsd:Math.round(amount*100)/100,
      principalPaidUsd:Math.round(principal*100)/100,interestPaidUsd:Math.round(interest*100)/100,
      currencyCode:'USD',status:'SETTLED',turn:turn(),timestamp:new Date().toISOString(),
      route:[
        {step:1,from:'NATIONAL_TREASURY',to:'CENTRAL_BANK_DOMESTIC_CLEARING',status:'DEBIT_CONFIRMED'},
        {step:2,from:'CENTRAL_BANK_DOMESTIC_CLEARING',to:'OMEGA_INTERNATIONAL_CLEARING_HOUSE',status:'CLEARED'},
        {step:3,from:'OMEGA_INTERNATIONAL_CLEARING_HOUSE',to:destinationType,status:'CREDIT_CONFIRMED'}
      ]};
    network.centralBankClearingLedger.push(settlement);
    if(network.centralBankClearingLedger.length>2000)network.centralBankClearingLedger=network.centralBankClearingLedger.slice(-2000);
    network.centralBankClearingByTransactionId[storageKey]={fingerprint,settlement:clone(settlement)};
    const keys=Object.keys(network.centralBankClearingByTransactionId);
    if(keys.length>4000)for(const old of keys.slice(0,keys.length-4000))delete network.centralBankClearingByTransactionId[old];
    if(lenderType!=='COUNTRY_CENTRAL_BANK'){
      network.receiptsByInstitution=obj(network.receiptsByInstitution)?network.receiptsByInstitution:{};
      const receiptKey='
    const identity=centralBankByCode.get(norm(countryValue));
    if(!identity)return null;
    const profile=resolveProfile(identity.countryCode),centralBank=getCentralBank(identity.countryCode);
    const policy=centralBank&&centralBank.policy||{};
    const policyRate=num(policy.annualPolicyRatePct)??num(policy.policyRatePct)??num(policy.interestRatePct)??5;
    const borrowerRisk=profile?riskScore(profile):{score:null};
    const riskPremium=clamp((num(borrowerRisk.score)??45)*0.025,0.5,3);
    const depositRatePct=Math.max(0,policyRate-1.5);
    const primeLendingRatePct=policyRate+2.5;
    const smallBusinessRatePct=policyRate+2.5+riskPremium;
    const householdCreditRatePct=policyRate+3.5+riskPremium;
    const netInterestSpreadPct=Math.round((primeLendingRatePct-depositRatePct)*100)/100;
    const spreadStatus=netInterestSpreadPct<3?'THIN':netInterestSpreadPct>5?'WIDE':'HEALTHY';
    return{countryCode:identity.countryCode,countryName:identity.countryName,currencyCode:centralBank&&centralBank.currencyCode||null,
      centralBank:centralBank,commercialBanks:[
        {bankId:identity.countryCode+'-PUBLIC-COMMERCIAL',name:identity.countryName+' Public Commercial Banking Network',
          ownership:'PUBLIC',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','SOVEREIGN_SECURITIES','SME_CREDIT']},
        {bankId:identity.countryCode+'-PRIVATE-COMMERCIAL',name:identity.countryName+' Private Commercial Banking Network',
          ownership:'PRIVATE',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','HOUSEHOLD_CREDIT','BUSINESS_CREDIT']},
        {bankId:identity.countryCode+'-DEVELOPMENT',name:identity.countryName+' Development Finance Network',
          ownership:'DEVELOPMENT_FINANCE',status:'SIMULATION_COUNTERPART',products:['INFRASTRUCTURE','INDUSTRY','EXPORT_FINANCE']}
      ],
      modeledRates:{policyRatePct:policyRate,depositRatePct,primeLendingRatePct,smallBusinessRatePct,
        householdCreditRatePct,sovereignRiskPremiumPct:riskPremium},
      rateGuidance:{targetNetInterestSpreadMinPct:3,targetNetInterestSpreadMaxPct:5,
        netInterestSpreadPct,spreadStatus,
        depositRateAdvice:'Keep deposit returns competitive without consuming the full lending margin.',
        lendingRateAdvice:spreadStatus==='THIN'?'The modeled lending margin is thin; reduce funding costs or improve efficiency before expanding credit.':
          spreadStatus==='WIDE'?'The modeled margin is wide; excessive pricing can reduce demand and increase defaults.':
          'The policy-to-prime spread is within the target range of 3–5 percentage points.',
        guidanceSource:'OMEGA_GAME_POLICY_GUIDANCE_NOT_A_REAL_MARKET_QUOTE'},
      balanceSheet:{depositsUsd:null,loansUsd:null,capitalUsd:null,nplPct:null,
        status:'NO_VERIFIED_OPENING_COMMERCIAL_BANK_BALANCE_SHEET'},
      rateSource:'GAME_POLICY_PLUS_MODELED_SPREAD_NOT_A_REAL_BANK_QUOTE',
      balanceSheetSource:'UNAVAILABLE_NO_OPENING_BALANCE_INVENTED'};
  }
  function getDomesticBankingDirectory(){
    return centralBankRoster.map(row=>getDomesticBankingSystem(row.countryCode)).filter(Boolean);
  }
  function getCountryLoanPolicy(countryValue){
    const profile=resolveProfile(countryValue);
    if(!profile)return null;
    const macro=creditMacro(profile),risk=riskScore(profile),bank=getDomesticBankingSystem(profileId(profile));
    const debtToGdp=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const gdp=num(macro&&macro.gdpUsd),debt=num(macro&&macro.creditDebtUsd);
    const confidence=num(risk&&risk.dataConfidencePct)??0,evidence=num(risk&&risk.evidenceCount)??0,score=num(risk&&risk.score);
    const borrowerReasons=[];
    if(gdp===null||gdp<=0)borrowerReasons.push('GDP evidence is unavailable.');
    if(macro.creditDataComparable!==true||debt===null||debt<0)borrowerReasons.push('Comparable live or same-source, same-year public debt and GDP are unavailable.');
    if(confidence<45||evidence<2)borrowerReasons.push('Credit evidence is too incomplete for a safe sovereign borrowing limit.');
    if(debtToGdp!==null&&debtToGdp>=220)borrowerReasons.push('Debt-to-GDP is at or above the bilateral credit guardrail.');
    if(inflation!==null&&inflation>=55)borrowerReasons.push('Inflation stress is above the borrowing guardrail.');
    if(score!==null&&score>=82)borrowerReasons.push('Sovereign risk is above the lending network guardrail.');
    const borrowerEligible=borrowerReasons.length===0;
    const debtHeadroom=gdp!==null&&debt!==null?Math.max(0,gdp*2-debt):0;
    const borrowerMaximumUsd=borrowerEligible?Math.max(0,Math.min(gdp*0.015,debtHeadroom)):0;
    const termYears=score===null?5:(score<35?8:score<55?5:3);
    const rateRisk=score??50;
    const rateFloor=score===null?3:(rateRisk<35?3:rateRisk<50?4:rateRisk<65?5:6);
    const rateCeiling=score===null?7:(rateRisk<35?5:rateRisk<50?6:7);
    const indicativeRate=bilateralRateQuote(profile,profile,termYears);
    const liquidity=bilateralFinanceSnapshot(profile),lenderReasons=[];
    if(!liquidity.ok)lenderReasons.push('Treasury liquidity is unavailable.');
    else if(liquidity.availableToLendUsd<=0)lenderReasons.push('All Treasury cash is protected by reserves or pending payments.');
    if(score!==null&&score>=82)lenderReasons.push('The country risk score is too high to extend new credit.');
    if(debtToGdp!==null&&debtToGdp>=260)lenderReasons.push('The lender debt-to-GDP guardrail has been reached.');
    if(inflation!==null&&inflation>=60)lenderReasons.push('Inflation stress is too high for a new lending commitment.');
    const lenderEligible=lenderReasons.length===0&&liquidity.ok&&liquidity.availableToLendUsd>0;
    const maximumLendingUsd=lenderEligible?Math.max(0,liquidity.availableToLendUsd*0.35):0;
    const avoidBorrowing=!borrowerEligible||(debtToGdp!==null&&debtToGdp>=150)||
      (inflation!==null&&inflation>=20)||(score!==null&&score>=70);
    const avoidReasons=borrowerReasons.slice();
    if(debtToGdp!==null&&debtToGdp>=150)avoidReasons.push('Debt is high relative to GDP; prioritise revenue and refinancing before adding new liabilities.');
    if(inflation!==null&&inflation>=20)avoidReasons.push('High inflation may weaken the currency and raise the domestic cost of foreign-currency debt.');
    if(score!==null&&score>=70)avoidReasons.push('Elevated sovereign risk may make new borrowing expensive or difficult to refinance.');
    if(!avoidReasons.length)avoidReasons.push('Avoid borrowing for recurring operating losses or projects without a credible repayment source.');
    return{
      countryCode:profileId(profile),countryName:profile.name,
      characteristics:{gdpUsd:gdp,publicDebtUsd:num(macro&&macro.debtUsd),creditComparableDebtUsd:debt,
        debtToGdpPct:debtToGdp,inflationPct:inflation,gdpGrowthPct:num(macro&&macro.gdpGrowthPct),
        reservesUsd:num(macro&&macro.reservesUsd),reservesToGdpPct:num(macro&&macro.reservesToGdpPct),
        fiscalBalanceUsd:num(macro&&macro.fiscalBalanceUsd),fiscalBalanceToGdpPct:num(macro&&macro.fiscalBalanceToGdpPct),
        tradeBalanceUsd:num(macro&&macro.tradeBalanceUsd),population:num(macro&&macro.population),
        gdpPerCapitaUsd:num(macro&&macro.gdpPerCapitaUsd),currencyCode:currencyCode(profile)||null,
        dataConfidencePct:confidence,evidenceCount:evidence,creditDataComparable:macro.creditDataComparable===true,
        referenceStatus:macro.referenceStatus||'GAME_STATE_OR_PROFILE'},
      risk:{score,band:score===null?'UNKNOWN':score<35?'LOW':score<55?'MODERATE':score<70?'HIGH':'VERY_HIGH',
        confidence:risk&&risk.confidence||'LOW'},
      borrower:{eligible:borrowerEligible,maximumLoanUsd:borrowerMaximumUsd,recommendedTermYears:termYears,
        recommendedRateMinPct:rateFloor,recommendedRateMaxPct:rateCeiling,indicativeRatePct:indicativeRate,
        avoidNewBorrowing:avoidBorrowing,reasons:borrowerReasons,
        whenToBorrow:'Borrow for productive infrastructure, power, transport, exports, food security or a temporary balance-of-payments shock only when the project or fiscal plan can repay principal and interest.',
        whenToAvoid:avoidReasons},
      lender:{eligible:lenderEligible,treasuryUsd:liquidity.cashUsd??null,
        protectedReserveUsd:liquidity.protectedReserveUsd??null,reservedPaymentsUsd:liquidity.reservedUsd??null,
        availableToLendUsd:liquidity.availableToLendUsd??null,maximumLendingUsd,
        reasons:lenderReasons,
        whenToLend:lenderEligible?'Lend only the cash remaining after reserves and payment holds. Protect domestic payroll, essential imports and debt service.':
          'Avoid new lending until Treasury liquidity, debt burden, inflation or credit evidence improves.',
        whenToAvoid:'Do not lend funds needed for domestic payroll, essential imports, debt service or statutory reserves; decline weak or sanctioned counterparties.'},
      bank:bank?{policyRatePct:bank.modeledRates.policyRatePct,depositRatePct:bank.modeledRates.depositRatePct,
        primeLendingRatePct:bank.modeledRates.primeLendingRatePct,smallBusinessRatePct:bank.modeledRates.smallBusinessRatePct,
        householdCreditRatePct:bank.modeledRates.householdCreditRatePct,
        targetNetInterestSpreadMinPct:bank.rateGuidance.targetNetInterestSpreadMinPct,
        targetNetInterestSpreadMaxPct:bank.rateGuidance.targetNetInterestSpreadMaxPct,
        netInterestSpreadPct:bank.rateGuidance.netInterestSpreadPct,spreadStatus:bank.rateGuidance.spreadStatus,
        depositRateAdvice:bank.rateGuidance.depositRateAdvice,lendingRateAdvice:bank.rateGuidance.lendingRateAdvice,
        balanceSheetStatus:bank.balanceSheet.status}:null,
      negotiation:{npcRateMinPct:3,npcRateMaxPct:7,playerNegotiationMinPct:2,
        playerNegotiationMaxPct:18,playerOnly:true,npcTermsAreDeterministic:true},
      policyBasis:'OMEGA_GAMEPLAY_RISK_AND_LIQUIDITY_RULES_NOT_OFFICIAL_SOVEREIGN_CREDIT_RATINGS'
    };
  }
  function npcLoanNeedScore(facts) {
    if(!facts||!facts.economicDataAvailable||num(facts.dataConfidencePct)===null||facts.dataConfidencePct<45)return null;
    let score=0,evidence=0;
    if(num(facts.fiscalBalanceToGdpPct)!==null){score+=facts.fiscalBalanceToGdpPct<=-5?35:facts.fiscalBalanceToGdpPct<=-2?24:facts.fiscalBalanceToGdpPct<0?12:0;evidence++;}
    if(num(facts.reservesToGdpPct)!==null){score+=facts.reservesToGdpPct<5?30:facts.reservesToGdpPct<10?22:facts.reservesToGdpPct<20?12:0;evidence++;}
    if(num(facts.gdpGrowthPct)!==null){score+=facts.gdpGrowthPct<0?24:facts.gdpGrowthPct<2?16:facts.gdpGrowthPct<3?8:0;evidence++;}
    if(num(facts.debtToGdpPct)!==null){score+=facts.debtToGdpPct>180?18:facts.debtToGdpPct>120?12:0;evidence++;}
    if(num(facts.inflationPct)!==null){score+=facts.inflationPct>20?18:facts.inflationPct>10?10:0;evidence++;}
    return evidence>=3?score:null;
  }
  function processAutonomousLoanNeeds(event) {
    if(centralBankRoster.length!==197)return{ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',processed:0};
    const network=institutionNetwork(true);
    const currentTurnValue=num(event&&event.detail&&event.detail.simulationTurn)
      ??num(event&&event.detail&&event.detail.turn)??turn();
    if(currentTurnValue%5!==0||currentTurnValue===network.lastNpcScanTurn)return{ok:true,skipped:true,processed:0};
    network.lastNpcScanTurn=currentTurnValue;
    const wb=worldBankApi();if(!wb||typeof wb.getCountryFacts!=='function')return{ok:false,code:'IB_REFERENCE_ENGINE_UNAVAILABLE',processed:0};
    const playerCode=playerProfile()&&profileId(playerProfile());
    let processed=0,created=0;
    const batch=Math.min(12,centralBankRoster.length);
    for(let count=0;count<batch;count++){
      const index=network.npcRosterCursor%centralBankRoster.length;
      network.npcRosterCursor=(index+1)%centralBankRoster.length;
      const identity=centralBankRoster[index];
      if(!identity||identity.countryCode===playerCode)continue;
      const last=num(network.lastNpcRequestTurnByCountry[identity.countryCode]);
      if(last!==null&&currentTurnValue-last<120)continue;
      const facts=wb.getCountryFacts(identity.countryCode);
      const needScore=npcLoanNeedScore(facts);
      processed++;
      if(needScore===null||needScore<35)continue;
      const gdp=num(facts.gdpUsd),reserves=num(facts.reservesUsd);
      const estimate=gdp!==null&&gdp>0?Math.min(gdp*0.003,reserves!==null&&reserves>0?reserves*0.02:gdp*0.001):0;
      if(estimate<=0)continue;
      const requestId='NPC-IB-'+identity.countryCode+'-'+currentTurnValue;
      const application={
        requestId,institutionId:'IB_NETWORK',institutionName:'International Banking Network',
        programId:'AUTONOMOUS_STABILISATION',programLabel:'Autonomous sovereign financing need',
        countryCode:identity.countryCode,countryName:identity.countryName,
        amountUsd:Math.round(estimate*100)/100,status:'NPC_NEED_ROUTED',
        needScore,assessment:clone(facts),decisionReason:'Autonomous country policy detected a financing gap from published and current economic indicators.',
        createdTurn:currentTurnValue,lastUpdatedTurn:currentTurnValue,source:'NPC_AUTONOMOUS_LOAN_NEED'
      };
      network.applications.push(application);
      network.lastNpcRequestTurnByCountry[identity.countryCode]=currentTurnValue;
      routeFinancingRequest({
        requestId,countryCode:identity.countryCode,amountUsd:application.amountUsd,
        institutionId:'IB_NETWORK',institutionName:application.institutionName,
        purpose:'autonomous-stabilisation',source:'NPC_AUTONOMOUS_LOAN_NEED',excludePlayer:true
      });
      if(!network.lastBilateralRequestTurnByCountry)network.lastBilateralRequestTurnByCountry={};
      const lastBilateral=num(network.lastBilateralRequestTurnByCountry[identity.countryCode]);
      if(lastBilateral===null||currentTurnValue-lastBilateral>=120){
        const donors=getInternationalBankingRankings().topDonors||[];
        for(const donor of donors){
          const lender=resolveProfile(donor.countryCode);
          if(!lender||profileId(lender)===identity.countryCode)continue;
          const bilateral=createBilateralCountryLoanRequest(resolveProfile(identity.countryCode),lender,
            application.amountUsd,'autonomous-stabilisation','NPC_AUTONOMOUS_COUNTRY_LOAN',
            'NPC-CBL-'+identity.countryCode+'-'+profileId(lender)+'-'+currentTurnValue);
          if(bilateral&&bilateral.ok){network.lastBilateralRequestTurnByCountry[identity.countryCode]=currentTurnValue;break;}
        }
      }
      created++;
    }
    network.applications=network.applications.slice(-512);
    if(created)emitLedgerEvent('OMEGA_IB_NPC_LOAN_NEEDS_ROUTED',{
      turn:currentTurnValue,created,playerNotifications:0
    });
    return{ok:true,turn:currentTurnValue,processed,created,playerNotifications:0};
  }

  function institutionAssessment(profile, definition) {
    const macro = creditMacro(profile);
    const risk = riskScore(profile);
    const network = institutionNetwork(false) || { contracts:[] };
    const capacity = num(definition.simulationCapacityUsd)||0;
    const exposure = institutionExposure(definition.id,network);
    const available = Math.max(0,capacity-exposure);
    const gdp = num(macro.gdpUsd), debt = num(macro.creditDebtUsd);
    const reasons = [];
    if (gdp===null||gdp<=0) reasons.push('GDP data unavailable from current country indicators and published reference data');
    if (macro.creditDataComparable!==true||debt===null||debt<0)
      reasons.push('Public debt and GDP observations do not share a comparable live-state or same-source, same-year basis');
    if (risk.evidenceCount<2||risk.dataConfidencePct<45) reasons.push('Insufficient macroeconomic observations or low source confidence');
    if (num(macro.debtToGdpPct)!==null&&macro.debtToGdpPct>=250) reasons.push('Debt-to-GDP exceeds the lending guardrail');
    if (num(macro.inflationPct)!==null&&macro.inflationPct>=60) reasons.push('Inflation stress is above the facility guardrail');
    if (risk.score>=80) reasons.push('Country risk score is above the facility limit');
    const debtHeadroom = gdp!==null&&debt!==null?Math.max(0,gdp*2.5-debt):0;
    const countryLimit = gdp!==null?Math.max(0,gdp*Math.max(0,num(definition.maxLoanPctGdp)||0)/100):0;
    const transactionLimit = gdp!==null?gdp*0.05:0;
    const maximumLoanUsd = reasons.length?0:Math.max(0,Math.min(countryLimit,transactionLimit,debtHeadroom,available));
    return {
      eligible:maximumLoanUsd>0, decision:maximumLoanUsd>0?'ELIGIBLE':'REJECTED',
      countryCode:profileId(profile), countryName:profile.name, institutionId:definition.id,
      riskScore:Math.round(risk.score*10)/10, riskConfidence:risk.confidence, evidenceCount:risk.evidenceCount,
      dataConfidencePct:risk.dataConfidencePct,referenceDataAvailable:!!macro.referenceDataAvailable,
      referenceStatus:macro.referenceStatus||'UNAVAILABLE',
      gdpUsd:gdp, debtUsd:debt, debtToGdpPct:num(macro.debtToGdpPct),
      inflationPct:num(macro.inflationPct), reservesUsd:num(macro.reservesUsd),
      institutionCapacityUsd:capacity, institutionExposureUsd:exposure,
      availableFacilityUsd:available, debtHeadroomUsd:debtHeadroom,
      maximumLoanUsd:Math.round(maximumLoanUsd*100)/100, reasons
    };
  }
  function institutionRateQuote(profile,definition,program,termYears){
    const id=String(definition&&definition.id||'').toUpperCase();
    const programId=String(program&&program.id||'').toUpperCase();
    const macro=creditMacro(profile),risk=riskScore(profile);
    const debtPct=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const riskScoreValue=clamp(num(risk&&risk.score)??50,0,100);
    const durationPremium=Math.max(0,(num(termYears)||5)-5)*0.06;
    const riskPremium=riskScoreValue*0.035+
      (debtPct===null?0.5:Math.max(0,debtPct-50)*0.008)+
      (inflation===null?0.5:Math.max(0,inflation-5)*0.025);
    if(id==='IMF'&&programId==='PRGT_CONCESSIONAL'){
      const population=num(macro&&macro.population);
      const gdp=num(macro&&macro.gdpUsd);
      const perCapita=num(macro&&macro.gdpPerCapitaUsd)??(gdp!==null&&population>0?gdp/population:null);
      if(perCapita===null)return{ratePct:null,basis:'IMF_PRGT_INCOME_TIER_UNAVAILABLE',eligible:false};
      const sdrRatePct=3.292;
      const tier=perCapita<=1500?'TIER_1_ZERO_RATE':
        ((riskScoreValue>=55||(debtPct!==null&&debtPct>=80))?'TIER_2B_40_PERCENT_SDR':'TIER_2A_70_PERCENT_SDR');
      const ratePct=tier==='TIER_1_ZERO_RATE'?0:tier==='TIER_2B_40_PERCENT_SDR'
        ?sdrRatePct*0.40:sdrRatePct*0.70;
      return{ratePct:Math.round(ratePct*1000)/1000,basis:'SIMULATED_IMF_PRGT_TIERED_SDR_RATE',
        sdrReferenceRatePct:sdrRatePct,concessionalTier:tier,eligible:true};
    }
    let base=4.75,basis='OMEGA_INSTITUTIONAL_FUNDING_COST_MODEL';
    if(id==='IMF'){base=3.892;basis='IMF_GRA_SDR_REFERENCE_PLUS_60_BPS_MARGIN_2026-12-16';}
    else if(id==='ADB'){base=6.40;basis='ADB_USD_POOL_BASED_OCR_REFERENCE_2026_H2';}
    else if(id==='EU'){base=4.60;basis='EU_MACRO_FINANCIAL_COST_OF_FUNDS_MODEL';}
    else if(id==='EIB'){base=4.90;basis='EIB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='AFDB'){base=5.10;basis='AFDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='IDB'){base=5.00;basis='IDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='EBRD'){base=5.60;basis='EBRD_TRANSITION_FUNDING_COST_MODEL';}
    else if(id==='ISDB'){base=4.80;basis='ISDB_DEVELOPMENT_FINANCE_MODEL';}
    else if(id==='AIIB'){base=5.15;basis='AIIB_INFRASTRUCTURE_FUNDING_COST_MODEL';}
    else if(id==='NDB'){base=5.40;basis='NDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='CDB_CARIBBEAN'){base=5.10;basis='CDB_REGIONAL_FUNDING_COST_MODEL';}
    const ratePct=clamp(base+riskPremium+durationPremium,base,18);
    return{ratePct:Math.round(ratePct*100)/100,basis,baseRatePct:base,
      sovereignRiskPremiumPct:Math.round(riskPremium*100)/100,durationPremiumPct:Math.round(durationPremium*100)/100,
      serviceFeePct:id==='IMF'?0.5:0};
  }
  function getInstitutionLoanQuote(countryValue,institutionId,programId,termYears){
    const profile=resolveProfile(countryValue||playerProfile());
    if(!profile)return{ok:false,code:'COUNTRY_NOT_FOUND'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===String(institutionId||'').trim().toUpperCase());
    if(!definition)return{ok:false,code:'INSTITUTION_NOT_FOUND'};
    const program=definition.programs.find(row=>row.id===String(programId||'').trim().toUpperCase())
      ||definition.programs[0];
    if(!program)return{ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const term=num(termYears)??definition.defaultTermYears;
    if(!Number.isInteger(term)||term<1||term>definition.maximumTermYears)
      return{ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    const assessment=institutionAssessment(profile,definition);
    const rateQuote=institutionRateQuote(profile,definition,program,term);
    const rate=num(rateQuote&&rateQuote.ratePct);
    return{ok:rate!==null&&rateQuote.eligible!==false,eligible:assessment.eligible&&rate!==null&&rateQuote.eligible!==false,
      institutionId:definition.id,institutionName:definition.name,programId:program.id,programLabel:program.label,
      amountLimitUsd:assessment.maximumLoanUsd,availableFacilityUsd:assessment.availableFacilityUsd,
      assessment:clone(assessment),rateQuote:clone(rateQuote),annualInterestRatePct:rate,
      minimumRatePct:rate,maximumRatePct:18,termYears:term,
      graceYears:Math.min(definition.defaultGraceYears,Math.max(0,term-1))};
  }
  function requestInstitutionFinance(input) {
    input = obj(input)?input:{};
    if (!initialized) return {ok:false,code:'GOVERNMENT_BANKING_NOT_READY'};
    const player=playerProfile(), profile=resolveProfile(input.countryId||input.countryCode)||player;
    if (!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION',message:'Only the active player country can apply for a financing facility.'};
    const institutionId=String(input.institutionId||'').trim().toUpperCase();
    const definition=INSTITUTION_CATALOG.find(row=>row.id===institutionId);
    if (!definition) return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    if (centralBankRoster.length!==197)
      return {ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',message:'The canonical 197-country Banking registry is not ready. The application was not submitted or routed.'};
    if (definition.usesExistingEngine) {
      const wb=g.OmegaWorldBankLending||g.Omega&&g.Omega.WorldBankLending;
      return wb&&typeof wb.requestLoan==='function'
        ? wb.requestLoan({countryId:profile.countryCode||profile.iso3,amountUsd:num(input.amountUsd),purpose:'infrastructure'})
        : {ok:false,code:'WORLD_BANK_RUNTIME_UNAVAILABLE'};
    }
    const programId=String(input.programId||'').trim().toUpperCase();
    const program=definition.programs.find(row=>row.id===programId);
    if (!program) return {ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const amount=num(input.amountUsd);
    if (amount===null||amount<=0) return {ok:false,code:'INSTITUTION_AMOUNT_INVALID'};
    const network=institutionNetwork(true), bank=bankingState(true);
    const sequence=Number(network.nextSequence||1);
    const requestId=String(input.requestId||('IFN-'+profileId(profile)+'-'+turn()+'-'+sequence)).trim().slice(0,120);
    const termYears=num(input.termYears)??definition.defaultTermYears;
    const rateQuote=institutionRateQuote(profile,definition,program,termYears);
    if(!rateQuote||rateQuote.ratePct===null||rateQuote.eligible===false)return{ok:false,code:'INSTITUTION_PROGRAM_CREDIT_TIER_UNAVAILABLE',rateQuote:clone(rateQuote)};
    const minimumRatePct=num(rateQuote.ratePct);
    const annualRatePct=num(input.annualInterestRatePct)??minimumRatePct;
    const graceYears=num(input.graceYears)??definition.defaultGraceYears;
    const fingerprint=JSON.stringify({countryCode:profileId(profile),institutionId,programId,amountUsd:Math.round(amount*100)/100,
      termYears,annualRatePct,graceYears});
    const prior=network.idempotency[requestId];
    if (prior) {
      if (prior.fingerprint!==fingerprint) return {ok:false,code:'INSTITUTION_IDEMPOTENCY_CONFLICT'};
      const existing=network.applications.find(row=>row.requestId===prior.requestId);
      return existing?{ok:true,duplicate:true,application:clone(existing)}:{ok:false,code:'INSTITUTION_APPLICATION_REFERENCE_MISSING'};
    }
    if (!Number.isInteger(termYears)||termYears<1||termYears>definition.maximumTermYears)
      return {ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    if (annualRatePct===null||annualRatePct<0||annualRatePct>18)
      return {ok:false,code:'INSTITUTION_RATE_OUT_OF_RANGE'};
    if (annualRatePct+0.001<minimumRatePct)
      return {ok:false,code:'INSTITUTION_RATE_BELOW_FUNDING_AND_RISK_FLOOR',minimumRatePct,
        rateQuote:clone(rateQuote),message:'The requested rate is below this institution programme cost and borrower risk floor.'};
    if (!Number.isInteger(graceYears)||graceYears<0||graceYears>Math.min(5,termYears-1))
      return {ok:false,code:'INSTITUTION_GRACE_PERIOD_OUT_OF_RANGE'};
    const assessment=institutionAssessment(profile,definition);
    const status=assessment.eligible&&amount<=assessment.maximumLoanUsd+0.01
      ? 'APPROVED_PENDING_ACCEPTANCE' : 'REJECTED';
    const application={
      requestId,institutionId,institutionName:definition.name,programId,programLabel:program.label,
      countryCode:profileId(profile),countryName:profile.name,amountUsd:Math.round(amount*100)/100,
      annualInterestRatePct:annualRatePct,rateQuote:clone(rateQuote),termYears,graceYears,status,assessment:clone(assessment),
      decisionReason:status==='REJECTED'
        ? (assessment.reasons.length?assessment.reasons.join('; '):'Requested amount exceeds the approved facility limit.')
        : 'The credit review approved an offer. The borrower must accept before funds enter Treasury.',
      createdTurn:turn(),expiresTurn:turn()+30,lastUpdatedTurn:turn(),
      source:'OMEGA_UNIFIED_INSTITUTION_NETWORK'
    };
    const routing=routeFinancingRequest({
      requestId,countryCode:profileId(profile),amountUsd:application.amountUsd,
      institutionId,institutionName:definition.name,purpose:program.purpose||programId,
      source:'PLAYER_INSTITUTION_FINANCING_APPLICATION'
    });
    application.routedToCountryCount=routing.recipientCount||0;
    network.applications.push(application);
    network.applications=network.applications.slice(-512);
    network.idempotency[requestId]={fingerprint,requestId};
    network.nextSequence=sequence+1;
    bank.nextSequence=Math.max(Number(bank.nextSequence||1),sequence+1);
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_APPLICATION_REVIEWED',{
      requestId,institutionId,countryCode:profileId(profile),status,amountUsd:application.amountUsd,
      maximumLoanUsd:assessment.maximumLoanUsd,decisionReason:application.decisionReason
    });
    return {ok:status==='APPROVED_PENDING_ACCEPTANCE',code:status==='APPROVED_PENDING_ACCEPTANCE'?'INSTITUTION_OFFER_READY':'INSTITUTION_APPLICATION_REJECTED',
      application:clone(application),message:application.decisionReason};
  }
  function acceptInstitutionOffer(input) {
    input=obj(input)?input:{};
    const requestId=String(input.requestId||'').trim();
    if(!requestId)return {ok:false,code:'INSTITUTION_REQUEST_ID_REQUIRED'};
    const network=institutionNetwork(true);
    const application=network.applications.find(row=>row.requestId===requestId);
    if(!application)return {ok:false,code:'INSTITUTION_APPLICATION_NOT_FOUND'};
    const player=playerProfile(), profile=resolveProfile(application.countryCode);
    if(!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(application.status==='APPROVED_AND_DISBURSED'){
      const existing=network.contracts.find(row=>row.applicationId===requestId);
      return existing?{ok:true,duplicate:true,contract:clone(existing)}:{ok:false,code:'INSTITUTION_CONTRACT_REFERENCE_MISSING'};
    }
    if(application.status!=='APPROVED_PENDING_ACCEPTANCE')return {ok:false,code:'INSTITUTION_OFFER_NOT_ACCEPTABLE'};
    if(turn()>application.expiresTurn)return {ok:false,code:'INSTITUTION_OFFER_EXPIRED'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===application.institutionId);
    if(!definition)return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    const assessment=institutionAssessment(profile,definition);
    if(!assessment.eligible||application.amountUsd>assessment.maximumLoanUsd+0.01)
      return {ok:false,code:'INSTITUTION_OFFER_NO_LONGER_ELIGIBLE',assessment:clone(assessment)};
    if(!finance||typeof finance.applyAction!=='function')return {ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    const transactionId='IFN-DISBURSE-'+requestId;
    const posted=finance.applyAction({
      type:'borrow',countryId:profile.countryCode||profile.iso3,amountUsd:application.amountUsd,
      transactionId,description:'OMEGA_INSTITUTIONAL_LOAN:'+application.institutionId+':'+application.programId
    });
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'FINANCE_BORROW_REJECTED',financeResult:clone(posted||null)};
    const contractId='IFC-'+profileId(profile)+'-'+turn()+'-'+String(network.nextSequence++);
    const contract={
      contractId,applicationId:requestId,institutionId:application.institutionId,
      institutionName:application.institutionName,programId:application.programId,programLabel:application.programLabel,
      countryCode:profileId(profile),countryName:profile.name,
      originalPrincipalUsd:application.amountUsd,outstandingPrincipalUsd:application.amountUsd,
      accruedInterestUsd:0,annualInterestRatePct:application.annualInterestRatePct,
      termYears:application.termYears,graceYears:application.graceYears,ageYears:0,
      issuedTurn:turn(),lastAccruedTurn:turn(),arrearsUsd:0,daysPastDue:0,
      status:'ACTIVE',settlementCurrencyCode:USD,source:'OMEGA_UNIFIED_INSTITUTION_NETWORK',
      totalPrincipalPaidUsd:0,totalInterestPaidUsd:0
    };
    network.contracts.push(contract);
    network.contracts=network.contracts.slice(-1024);
    application.status='APPROVED_AND_DISBURSED';
    application.contractId=contractId;
    application.disbursedTurn=turn();
    application.lastUpdatedTurn=turn();
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_DISBURSED',{
      contractId,requestId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:contract.originalPrincipalUsd,currencyCode:USD,financeTransactionId:posted.transactionId||transactionId
    });
    return {ok:true,code:'INSTITUTION_FINANCE_DISBURSED',contract:clone(contract),financeResult:clone(posted)};
  }
  function annualInstallment(principal,ratePct,years) {
    const p=Math.max(0,num(principal)||0),r=Math.max(0,num(ratePct)||0)/100,n=Math.max(1/365,num(years)||1);
    if(p<=0)return 0;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function monthlyInstallment(principal,ratePct,months) {
    const p=Math.max(0,num(principal)||0),annual=Math.max(0,num(ratePct)||0)/100,n=Math.max(1,Math.floor(num(months)||1));
    if(p<=0)return 0;
    const r=Math.pow(1+annual,1/12)-1;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function repayInstitutionFinance(input) {
    input=obj(input)?input:{};
    const contractId=String(input.contractId||'').trim();
    const network=institutionNetwork(true);
    const contract=network.contracts.find(row=>row.contractId===contractId);
    if(!contract)return {ok:false,code:'INSTITUTION_CONTRACT_NOT_FOUND'};
    const player=playerProfile();
    if(!player||profileId(player)!==contract.countryCode)return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))return {ok:false,code:'INSTITUTION_CONTRACT_CLOSED'};
    const amount=num(input.amountUsd);
    if(amount===null||amount<=0)return {ok:false,code:'INSTITUTION_REPAYMENT_AMOUNT_INVALID'};
    const owed=Math.max(0,contract.outstandingPrincipalUsd)+Math.max(0,contract.accruedInterestUsd);
    const payment=Math.min(amount,owed);
    if(payment<=0.01)return {ok:false,code:'INSTITUTION_NO_OUTSTANDING_BALANCE'};
    const interestPaid=Math.min(Math.max(0,contract.accruedInterestUsd),payment);
    const principalPaid=Math.min(Math.max(0,contract.outstandingPrincipalUsd),Math.max(0,payment-interestPaid));
    const requestSequence=network.nextSequence++;
    const transactionId=String(input.transactionId||('IFN-REPAY-'+contractId+'-'+turn()+'-'+requestSequence)).slice(0,160);
    const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
      type:'institution-debt-service',countryId:contract.countryCode,amountUsd:payment,
      principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
      authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId,
      transactionId,description:'Scheduled/manual payment to '+contract.institutionName
    }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'INSTITUTION_REPAYMENT_FAILED',financeResult:clone(posted||null)};
    contract.outstandingPrincipalUsd=Math.max(0,contract.outstandingPrincipalUsd-principalPaid);
    contract.accruedInterestUsd=Math.max(0,contract.accruedInterestUsd-interestPaid);
    contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
    contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
    contract.lastServiceTurn=turn();
    if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
      contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.arrearsUsd=0;contract.daysPastDue=0;
      contract.repaidTurn=turn();
    }else if(contract.arrearsUsd<=0.01)contract.status='ACTIVE';
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_REPAYMENT_POSTED',{
      contractId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid
    });
    return {ok:true,code:'INSTITUTION_REPAYMENT_POSTED',contract:clone(contract),financeResult:clone(posted)};
  }
  function processInstitutionContracts(event) {
    const network=institutionNetwork(true),detail=event&&event.detail||{};
    const currentTurnValue=num(detail.simulationTurn)??num(detail.turn)??num(detail.payload&&detail.payload.turn)??turn();
    if(num(network.lastProcessedTurn)!==null&&currentTurnValue<=network.lastProcessedTurn)
      return{ok:true,cached:true,turn:currentTurnValue,processed:0};
    const elapsedMs=Math.max(0,num(detail.stepDurationMs)??num(detail.durationMs)??DAY_MS);
    const years=elapsedMs/YEAR_MS;
    if(years<=0){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    const player=playerProfile();
    if(!player){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    let processed=0,paidUsd=0,interestAccruedUsd=0,failures=0;
    for(const contract of network.contracts){
      if(!contract||contract.countryCode!==profileId(player)||['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))continue;
      if(num(contract.lastAccruedTurn)!==null&&currentTurnValue<=contract.lastAccruedTurn)continue;
      const principal=Math.max(0,num(contract.outstandingPrincipalUsd)||0);
      const priorInterest=Math.max(0,num(contract.accruedInterestUsd)||0);
      const unsynced=Math.max(0,num(contract.unsyncedInterestUsd)||0);
      const ratePct=Math.max(0,num(contract.annualInterestRatePct)||0);
      const interest=(principal+priorInterest)*(Math.pow(1+ratePct/100,years)-1);
      const interestToPost=unsynced+interest;
      const nextInterest=priorInterest+interestToPost;
      const age=Math.max(0,num(contract.ageYears)||0)+years;
      const term=Math.max(1/365,num(contract.termYears)||1);
      const remaining=Math.max(1/365,term-age);
      let due=age<=Math.max(0,num(contract.graceYears)||0)
        ?Math.max(0,num(contract.arrearsUsd)||0)
        :annualInstallment(principal+nextInterest,ratePct,remaining)*years+Math.max(0,num(contract.arrearsUsd)||0);
      if(age>=term)due=principal+nextInterest+Math.max(0,num(contract.arrearsUsd)||0);
      due=Math.max(0,Math.min(principal+nextInterest,due));
      if(interestToPost>0.000001){
        const accrual=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-interest-accrual',countryId:contract.countryCode,amountUsd:interestToPost,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-INT-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Accrued institutional interest to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!accrual||accrual.ok!==true){
          contract.unsyncedInterestUsd=interestToPost;
          contract.status='RECONCILIATION_REQUIRED';
          contract.lastServiceError=accrual&&accrual.code||'INSTITUTION_INTEREST_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;
          failures++;processed++;continue;
        }
      }
      contract.accruedInterestUsd=nextInterest;
      contract.unsyncedInterestUsd=0;
      interestAccruedUsd+=interest;
      let cash=null,reserveFloor=0;
      try{
        const fm=finance&&typeof finance.getFinanceState==='function'?finance.getFinanceState(contract.countryCode):null;
        cash=num(fm&&fm.treasuryBalanceUsd)??num(fm&&fm.available);
        reserveFloor=Math.max(0,num(fm&&fm.nationalReserve&&fm.nationalReserve.balanceUsd)||0);
      }catch(_){}
      const availableCash=cash===null?0:Math.max(0,cash-reserveFloor);
      const payment=Math.min(due,availableCash);
      let principalPaid=0,interestPaid=0;
      if(payment>0.01){
        interestPaid=Math.min(nextInterest,payment);
        principalPaid=Math.min(principal,Math.max(0,payment-interestPaid));
        const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-debt-service',countryId:contract.countryCode,
          amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Automatic scheduled debt service to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!posted||posted.ok!==true){
          contract.status='RECONCILIATION_REQUIRED';contract.lastServiceError=posted&&posted.code||'FINANCE_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;failures++;processed++;continue;
        }
        contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
        contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
        contract.outstandingPrincipalUsd=Math.max(0,principal-principalPaid);
        contract.accruedInterestUsd=Math.max(0,nextInterest-interestPaid);
        contract.arrearsUsd=Math.max(0,due-payment);
        paidUsd+=payment;
      }else{
        contract.arrearsUsd=Math.max(0,due-payment);
      }
      contract.ageYears=age;
      contract.lastAccruedTurn=currentTurnValue;
      contract.lastServiceTurn=payment>0.01?currentTurnValue:contract.lastServiceTurn;
      if(contract.arrearsUsd>0.01){
        contract.daysPastDue=Math.max(0,num(contract.daysPastDue)||0)+elapsedMs/DAY_MS;
        contract.status=contract.daysPastDue>=180?'DEFAULTED':'ARREARS';
      }else if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
        contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.repaidTurn=currentTurnValue;
        contract.daysPastDue=0;
      }else{contract.status='ACTIVE';contract.daysPastDue=0;}
      processed++;
    }
    network.lastProcessedTurn=currentTurnValue;
    if(processed||failures)emitLedgerEvent('OMEGA_INSTITUTION_NETWORK_TURN_PROCESSED',{
      turn:currentTurnValue,processed,failures,paidUsd:Math.round(paidUsd*100)/100,
      interestAccruedUsd:Math.round(interestAccruedUsd*100)/100
    });
    return{ok:failures===0,turn:currentTurnValue,processed,failures,
      repaymentsUsd:Math.round(paidUsd*100)/100,interestAccruedUsd:Math.round(interestAccruedUsd*100)/100};
  }
    function getInstitutionOutstandingBalance(countryValue) {
    const profile=resolveProfile(countryValue),code=profile?profileId(profile):norm(countryValue);
    const network=institutionNetwork(false)||{contracts:[],bilateralContracts:[]};
    const institutionBalance=(network.contracts||[]).filter(row=>row&&row.countryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0)+Math.max(0,num(row.unsyncedInterestUsd)||0),0);
    const bilateralBalance=(network.bilateralContracts||[]).filter(row=>row&&row.borrowerCountryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0),0);
    // Finance's general sovereign policy rate must exclude both institutional and bilateral
    // contract balances; each contract runtime accrues its own negotiated interest exactly once.
    return institutionBalance+bilateralBalance;
  }
  function getInstitutionNetwork() {
    const network=institutionNetwork(false)||{applications:[],contracts:[]};
    const playerCode=playerProfile()&&profileId(playerProfile());
    const playerApplications=(network.applications||[]).filter(row=>row&&row.countryCode===playerCode&&row.source!=='NPC_AUTONOMOUS_LOAN_NEED');
    const playerContracts=(network.contracts||[]).filter(row=>row&&row.countryCode===playerCode);
    const activeContracts=(network.contracts||[]).filter(row=>row&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()));
    return {
      institutions:getInstitutionCatalog().filter(row=>row.id!=='EU_MFA'),
      applications:playerApplications.slice(-50).reverse().map(clone),
      contracts:playerContracts.slice(-100).reverse().map(clone),
      pendingApplications:(network.applications||[]).filter(row=>row.status==='APPROVED_PENDING_ACCEPTANCE').length,
      activeContracts:activeContracts.length,
      outstandingPrincipalUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0),0),
      accruedInterestUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.accruedInterestUsd)||0),0),
      countryRosterCount:centralBankRoster.length,
      routedNotificationCount:(network.notificationQueue||[]).length,
      npcLoanNeedCount:(network.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      lastProcessedTurn:num(network.lastProcessedTurn)
    };
  }
  function renderInstitutionApplicationRows() {
    const network=getInstitutionNetwork(),rows=network.applications;
    if(!rows.length)return '<tr><td colspan="6">No institution applications submitted.</td></tr>';
    return rows.map(row=>{
      const action=row.status==='APPROVED_PENDING_ACCEPTANCE'
        ?'<form data-gbank-action="institution-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept &amp; disburse</button></form>'
        :row.contractId?'Contract '+esc(row.contractId):'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryName)+' ('+esc(row.countryCode)+')</td>'+
        '<td>'+esc(row.programLabel)+'</td><td>'+esc(money(row.amountUsd))+'</td><td>'+esc(row.status.replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderInstitutionContractRows() {
    const rows=getInstitutionNetwork().contracts;
    if(!rows.length)return '<tr><td colspan="7">No institution loan contracts.</td></tr>';
    return rows.map(row=>{
      const outstanding=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const repay=outstanding>0.01&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase())
        ?'<form data-gbank-action="institution-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(String(outstanding))+'" step="0.01" value="'+esc(String(Math.min(outstanding,1000000).toFixed(2)))+'" required><button type="submit">Repay</button></form>'
        :'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryCode)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(String(row.annualInterestRatePct))+'%</td><td>'+esc(row.status)+'</td><td>'+repay+'</td></tr>';
    }).join('');
  }
  function renderDonorRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">World Bank reference indicators are not available yet.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.donorRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(money(row.estimatedDonorCapacityUsd))+'</td><td>'+esc(money(row.gdpUsd))+'</td>'+
      '<td>'+esc(money(row.reservesUsd))+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function renderStabilityRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">There is not enough sourced data to calculate a stability ranking.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.stabilityRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.stabilityScore.toFixed(1))+'</td><td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function indicatorProvenance(source,year) {
    if(source==='WORLD_BANK_WDI_V2')return 'WDI '+(year||'year n/a');
    if(source==='WORLD_BANK_WDI_DERIVED')return 'WDI-derived '+(year||'');
    if(source==='OMEGA_LIVE_GAME_STATE')return 'CURRENT';
    if(source==='OMEGA_LIVE_GAME_STATE_DERIVED')return 'CURRENT · derived';
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE')return 'PROFILE BASELINE '+(year||'');
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE_DERIVED')return 'BASELINE · derived';
    if(source==='MIXED_SOURCE_DERIVED')return 'MIXED SOURCES · derived';
    return source||'তথ্য অনুপস্থিত';
  }
  function currentEconomicFxRate(row) {
    const code = String(row && row.currencyCode || '').trim().toUpperCase();
    const live = code ? currencyRateLocalPerUsd(code) : null;
    return live === null ? num(row && row.fxRateLocalPerUsd) : live;
  }
  function refreshCentralBankFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-central-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-central-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function refreshEconomicBoardFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-economic-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-economic-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function updateEconomicCountryRankCells(panel, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const nodes = body && body.querySelectorAll('[data-gbank-economic-country]');
    if (!nodes || !rankingSnapshot) return;
    const byCountry = new Map(rankingSnapshot.allCountries.map(row => [row.countryCode, row]));
    Array.from(nodes).forEach(node => {
      const code = String(node.getAttribute('data-gbank-economic-country') || '');
      const row = byCountry.get(code);
      if (!row) return;
      const donor = node.querySelector('[data-gbank-economic-donor-rank]');
      const stability = node.querySelector('[data-gbank-economic-stability-rank]');
      const donorText = row.donorRank === null ? '—' : String(row.donorRank);
      const stabilityText = row.stabilityRank === null ? '—' : String(row.stabilityRank);
      if (donor && donor.textContent !== donorText) donor.textContent = donorText;
      if (stability && stability.textContent !== stabilityText) stability.textContent = stabilityText;
    });
  }
  function renderEconomicCountryRows(filter, rankingSnapshot) {
    const query=norm(filter||'');
    const snapshot = rankingSnapshot || getInternationalBankingRankings();
    const rows=snapshot.allCountries
      .filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query))
      .sort((a,b)=>{
        if(a.gdpUsd===null&&b.gdpUsd!==null)return 1;
        if(b.gdpUsd===null&&a.gdpUsd!==null)return -1;
        return (b.gdpUsd||0)-(a.gdpUsd||0)||a.countryName.localeCompare(b.countryName);
      });
    if(!rows.length)return '<tr><td colspan="29">No matching country records.</td></tr>';
    const cell=(value,formatted,source,year)=>value===null
      ?'<td>তথ্য অনুপস্থিত<small>তথ্য অনুপস্থিত</small></td>'
      :'<td>'+esc(formatted)+'<small>'+esc(source?indicatorProvenance(source,year):(year?'WDI '+year:'তথ্য অনুপস্থিত'))+'</small></td>';
    return rows.map(row=>'<tr data-gbank-economic-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td data-gbank-economic-donor-rank>'+esc(row.donorRank===null?'—':row.donorRank)+'</td><td data-gbank-economic-stability-rank>'+esc(row.stabilityRank===null?'—':row.stabilityRank)+'</td>'+
      cell(row.gdpUsd,money(row.gdpUsd),row.gdpSource,row.gdpYear)+
      cell(row.inflationPct,qty(row.inflationPct,2)+'%',row.inflationSource,row.inflationYear)+
      cell(row.gdpGrowthPct,qty(row.gdpGrowthPct,2)+'%',row.growthSource,row.growthYear)+
      cell(row.debtUsd,money(row.debtUsd),row.debtSource,row.debtYear)+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'<small>'+esc(indicatorProvenance(row.debtToGdpSource,row.debtToGdpYear))+'</small></td>'+
      '<td>'+esc(row.publicDebtLocalCurrency===null?'তথ্য অনুপস্থিত':qty(row.publicDebtLocalCurrency,2))+'<small>'+esc(indicatorProvenance(row.dataSources.publicDebtLocalCurrency&&row.dataSources.publicDebtLocalCurrency.source,row.publicDebtLocalCurrencyYear))+'</small></td>'+
      cell(row.reservesUsd,money(row.reservesUsd),row.reserveSource,row.reserveYear)+
      cell(row.population,qty(row.population,0),row.populationSource,row.populationYear)+
      '<td>'+esc(row.gdpPerCapitaUsd===null?'তথ্য অনুপস্থিত':money(row.gdpPerCapitaUsd))+'<small>'+esc(indicatorProvenance(row.gdpPerCapitaSource,row.gdpPerCapitaYear))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceUsd===null?'তথ্য অনুপস্থিত':money(row.fiscalBalanceUsd))+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.source,row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.year))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.fiscalBalanceToGdpPct,2)+'%')+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.source,row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.year))+'</small></td>'+
      cell(row.unemploymentPct,qty(row.unemploymentPct,2)+'%',row.unemploymentSource,row.unemploymentYear)+
      cell(row.exportsUsd,money(row.exportsUsd),'WORLD_BANK_WDI_V2',row.exportsYear)+
      cell(row.importsUsd,money(row.importsUsd),'WORLD_BANK_WDI_V2',row.importsYear)+
      cell(row.currentAccountUsd,money(row.currentAccountUsd),'WORLD_BANK_WDI_V2',row.currentAccountYear)+
      cell(row.investmentUsd,money(row.investmentUsd),'WORLD_BANK_WDI_V2',row.investmentYear)+
      cell(row.fdiNetInflowsUsd,money(row.fdiNetInflowsUsd),'WORLD_BANK_WDI_V2',row.fdiYear)+
      cell(row.externalDebtUsd,money(row.externalDebtUsd),'WORLD_BANK_WDI_V2',row.externalDebtYear)+
      cell(row.externalDebtServiceUsd,money(row.externalDebtServiceUsd),'WORLD_BANK_WDI_V2',row.externalDebtServiceYear)+
      cell(row.taxRevenuePctGdp,qty(row.taxRevenuePctGdp,2)+'%','WORLD_BANK_WDI_V2',row.taxRevenueYear)+
      cell(row.manufacturingPctGdp,qty(row.manufacturingPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.manufacturingYear)+
      cell(row.grossSavingsPctGdp,qty(row.grossSavingsPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.grossSavingsYear)+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td><td data-gbank-economic-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(currentEconomicFxRate(row)===null?'তথ্য অনুপস্থিত':qty(currentEconomicFxRate(row),6))+'</td>'+
      '<td>'+esc(row.officialExchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.officialExchangeRateLocalPerUsd,6))+'<small>'+esc(indicatorProvenance(row.officialExchangeRateLocalPerUsd===null?null:'WORLD_BANK_WDI_V2',row.officialExchangeRateYear))+'</small></td>'+
      '<td>'+esc(row.dataStatus)+' · '+esc(row.dataConfidencePct.toFixed(0))+'%'+
      ' · '+(row.creditDataComparable?'CREDIT DATA COMPARABLE':'CREDIT DATA INCOMPLETE')+'</td></tr>').join('');
  }
  function renderCountryLoanPolicy(countryValue){
    const policy=getCountryLoanPolicy(countryValue);
    if(!policy)return '<p class="ofx-note">Country lending policy is unavailable for this country.</p>';
    const c=policy.characteristics,b=policy.borrower,l=policy.lender,bank=policy.bank||{};
    const fmt=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':money(value);
    const pct=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':qty(value,2)+'%';
    const item=(label,value)=>'<div class="ib-institution-meta"><strong>'+esc(label)+':</strong> '+esc(value)+'</div>';
    const badge=b.eligible?'CREDIT EVIDENCE READY':'BORROWING RESTRICTED';
    return '<div class="ib-rank-grid ib-country-loan-policy">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>'+esc(policy.countryName)+' · borrower guidance</h5><small>'+esc(badge)+' · risk '+esc(policy.risk.band)+' ('+esc(policy.risk.score===null?'N/A':policy.risk.score)+'/100)</small></div>'+
      item('GDP',fmt(c.gdpUsd))+item('Debt / GDP',pct(c.debtToGdpPct))+item('Inflation',pct(c.inflationPct))+
      item('Growth',pct(c.gdpGrowthPct))+item('FX reserves',fmt(c.reservesUsd))+
      item('Credit evidence',c.dataConfidencePct+'% confidence · '+c.evidenceCount+' indicators · '+(c.creditDataComparable?'comparable':'incomplete'))+
      item('Suggested term',b.recommendedTermYears+' years')+
      item('Indicative rate',pct(b.indicativeRatePct)+' · suggested range '+b.recommendedRateMinPct+'–'+b.recommendedRateMaxPct+'%')+
      item('Maximum borrowing capacity',fmt(b.maximumLoanUsd))+
      '<p class="ofx-note">'+esc(b.whenToBorrow)+'</p><p class="ofx-note"><strong>Avoid borrowing:</strong> '+esc(b.whenToAvoid.join(' '))+'</p>'+
      (b.reasons.length?'<p class="ofx-note"><strong>Credit restrictions:</strong> '+esc(b.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Lender policy</h5><small>'+esc(l.eligible?'LENDING CAPACITY AVAILABLE':'LENDING RESTRICTED')+'</small></div>'+
      item('Treasury cash',fmt(l.treasuryUsd))+item('Protected reserve',fmt(l.protectedReserveUsd))+
      item('Payment holds',fmt(l.reservedPaymentsUsd))+item('Available to lend',fmt(l.availableToLendUsd))+
      item('Maximum lending capacity',fmt(l.maximumLendingUsd))+
      '<p class="ofx-note">'+esc(l.whenToLend)+'</p><p class="ofx-note"><strong>Avoid lending:</strong> '+esc(l.whenToAvoid)+'</p>'+
      (l.reasons.length?'<p class="ofx-note"><strong>Restrictions:</strong> '+esc(l.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Domestic bank rate guidance</h5><small>Policy rate guidance</small></div>'+
      item('Central-bank policy rate',pct(bank.policyRatePct))+item('Deposit rate',pct(bank.depositRatePct))+
      item('Prime lending rate',pct(bank.primeLendingRatePct))+item('SME lending rate',pct(bank.smallBusinessRatePct))+
      item('Household credit rate',pct(bank.householdCreditRatePct))+
      item('Net interest spread',pct(bank.netInterestSpreadPct)+' · target 3–5 percentage points · '+String(bank.spreadStatus||'UNKNOWN'))+
      '<p class="ofx-note">'+esc(bank.depositRateAdvice||'')+'</p><p class="ofx-note">'+esc(bank.lendingRateAdvice||'')+'</p>'+
      '<p class="ofx-note">Other country lenders follow a country-specific 3–7% loan-rate band. The active player can propose and counter terms within 2–18%; a lender may reject or counter outside its own policy.</p>'+
      '</section></div>';
  }
function renderBilateralSentRequests(){
    const player=playerProfile(),playerCode=player?profileId(player):'';
    const data=player?getCountryBilateralLoans(playerCode):null;
    const rows=(data&&data.requests||[])
      .filter(row=>row&&row.borrowerCountryCode===playerCode)
      .slice(-50).reverse();
    if(!rows.length)return '<tr><td colspan="6">No sent country-loan requests yet.</td></tr>';
    const labels={
      REQUESTED:'Waiting for lender response',
      OFFERED:'Offer received · acceptance pending',
      REJECTED:'Lender declined',
      EXPIRED:'Request expired',
      DISBURSED:'Loan accepted · funds transferred',
      ACTIVE:'Loan active',
      REPAID:'Loan repaid',
      DEFAULTED:'Loan in default',
      CANCELLED:'Request cancelled'
    };
    return rows.map(row=>{
      const status=String(row.status||'REQUESTED').toUpperCase();
      const statusLabel=status==='COUNTERED'
        ?(row.counteredByCountryCode===playerCode?'Counter-offer sent · lender response pending':'Counter-offer received')
        :(labels[status]||status.replace(/_/g,' '));
      const terms=row.counterTerms||row;
      const offerAmount=num(row.offeredAmountUsd)??num(terms.amountUsd);
      const rate=num(row.annualInterestRatePct)??num(terms.annualInterestRatePct);
      const term=num(row.termYears)??num(terms.termYears);
      const grace=num(row.graceYears)??num(terms.graceYears);
      const offerText=offerAmount!==null
        ?money(offerAmount)+(rate===null?'':' · '+qty(rate,2)+'%')+(term===null?'':' · '+term+' years')+(grace===null?'':' · '+grace+' grace')
        :(status==='COUNTERED'&&row.counterTerms
          ?money(row.counterTerms.amountUsd)+' · '+qty(row.counterTerms.annualInterestRatePct,2)+'% · '+row.counterTerms.termYears+' years'
          :'—');
      const reason=String(row.decisionReason||row.reason||'').trim();
      const detail=reason?reason.slice(0,180):(status==='REQUESTED'?'The lender has not sent a decision yet.':'No additional decision details.');
      const statusClass=status==='OFFERED'||status==='DISBURSED'||status==='ACTIVE'||status==='REPAID'
        ?'is-success':status==='REJECTED'||status==='EXPIRED'||status==='DEFAULTED'?'is-error':'is-pending';
      return '<tr data-gbank-bilateral-request-id="'+esc(row.requestId)+'" data-gbank-bilateral-request-status="'+esc(status)+'">'+
        '<td><strong>'+esc(row.lenderCountryName||row.lenderCountryCode)+'</strong><small>'+esc(row.lenderCountryCode)+' · '+esc(row.requestId)+'</small></td>'+
        '<td>'+esc(money(row.requestedAmountUsd))+'</td>'+
        '<td><span class="ib-request-status '+statusClass+'">'+esc(statusLabel)+'</span></td>'+
        '<td>'+esc(offerText)+'</td>'+
        '<td>'+esc(detail)+'</td>'+
        '<td>'+esc(row.lastUpdatedTurn??row.createdTurn??'—')+'</td></tr>';
    }).join('');
  }
    function renderBilateralIncomingRequests(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.lenderCountryCode===profileId(player)&&row.status==='REQUESTED').slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No country-to-country sovereign loan requests are waiting for this country&#39;s decision.</p>';
    return rows.map(row=>{
      const borrower=resolveProfile(row.borrowerCountryCode),lender=player;
      const score=borrower?num(riskScore(borrower).score):45;
      const term=score>=55?3:score>=35?5:8;
      const quote=borrower&&lender?npcBilateralRateQuote(borrower,lender,term):5;
      const amount=num(row.requestedAmountUsd)||0;
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.borrowerCountryName)+'</strong><span>'+esc(row.borrowerCountryCode)+'</span></div>'+
      '<div class="ib-institution-meta">Requested '+esc(money(row.requestedAmountUsd))+' · '+esc(row.purpose)+' · Turn '+esc(row.createdTurn)+'</div>'+
      '<div class="ib-institution-meta">Review borrower debt, comparable GDP, inflation, growth and repayment capacity. Protect this country&#39;s reserve and payment commitments before lending.</div>'+
      '<form class="ofx-form" data-gbank-action="bilateral-offer"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
      '<label>Offer amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" max="'+esc(row.requestedAmountUsd)+'" value="'+esc(amount)+'" required></label>'+
      '<label>Annual interest · % (NPC band)<input name="annualInterestRatePct" type="number" min="3" max="7" step="0.01" value="'+esc(quote)+'" required></label>'+
      '<label>Term · years<input name="termYears" type="number" min="3" max="8" step="1" value="'+esc(term)+'" required></label>'+
      '<label>Grace · years<input name="graceYears" type="number" min="0" max="1" step="1" value="'+esc(term>=7?1:0)+'" required></label>'+
      '<button type="submit">Issue loan offer</button></form>'+
      '<form data-gbank-action="bilateral-reject"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit" class="ofx-secondary">Reject request</button></form></article>';
    }).join('');
  }
  function renderBilateralReceivedOffers(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.borrowerCountryCode===profileId(player)&&['OFFERED','COUNTERED'].includes(row.status)).slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No bilateral sovereign loan offers are waiting for this country&#39;s acceptance.</p>';
    return rows.map(row=>{
      const terms=row.status==='COUNTERED'?row.counterTerms||{}:row;
      const amount=num(terms.amountUsd)??num(row.offeredAmountUsd)??0;
      const rate=num(terms.annualInterestRatePct)??num(row.annualInterestRatePct)??0;
      const term=num(terms.termYears)??num(row.termYears)??5;
      const grace=num(terms.graceYears)??num(row.graceYears)??0;
      if(row.status==='COUNTERED')return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>COUNTER SENT · WAITING FOR LENDER</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(amount))+'</div>'+
        '<div class="ib-institution-meta">Your counter: '+esc(qty(rate,2))+'% annual interest · '+esc(term)+' years · '+esc(grace)+' grace years</div>'+
        '<div class="ib-institution-meta">The NPC lender will accept or return a deterministic counter within its 3–7% policy. No Treasury balance or public debt changes before your final acceptance.</div></article>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>'+esc(row.lenderCountryCode)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(row.offeredAmountUsd))+'</div>'+
        '<div class="ib-institution-meta">'+esc(qty(row.annualInterestRatePct,2))+'% annual interest · '+esc(row.termYears)+' years · '+esc(row.graceYears)+' grace years</div>'+
        '<div class="ib-institution-meta">Offer uses USD settlement. Accepting creates equal lender and borrower Treasury postings and a linked sovereign-debt contract. Expiry: turn '+esc(row.offerExpiresTurn)+'</div>'+
        '<div class="ib-negotiation-actions"><form data-gbank-action="bilateral-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept and receive loan</button></form>'+
        '<form class="ofx-form" data-gbank-action="bilateral-counter"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
        '<label>Counter amount · USD<input name="amountUsd" type="number" min="0.01" max="'+esc(row.requestedAmountUsd)+'" step="0.01" value="'+esc(row.offeredAmountUsd)+'" required></label>'+
        '<label>Your proposed interest · %<input name="annualInterestRatePct" type="number" min="2" max="18" step="0.01" value="'+esc(row.annualInterestRatePct)+'" required></label>'+
        '<label>Term · years<input name="termYears" type="number" min="1" max="20" step="1" value="'+esc(row.termYears)+'" required></label>'+
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="5" step="1" value="'+esc(row.graceYears)+'" required></label>'+
        '<button type="submit" class="ofx-secondary">Send counter-offer</button></form></div></article>';
    }).join('');
  }
  function renderBilateralLoanContracts(){
    const player=playerProfile(),data=player?getCountryBilateralLoans(profileId(player)):null;
    const rows=(data&&data.contracts||[]).slice(-30).reverse();
    if(!rows.length)return '<tr><td colspan="7">No bilateral sovereign loan contracts for this country.</td></tr>';
    return rows.map(row=>{
      const borrower=row.borrowerCountryCode===profileId(player),other=borrower?row.lenderCountryName:row.borrowerCountryName;
      const owed=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const action=borrower&&!['REPAID','DEFAULTED','CANCELLED'].includes(row.status)
        ?'<form class="ib-inline-repay" data-gbank-action="bilateral-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(owed)+'" step="0.01" value="'+esc(owed.toFixed(2))+'" required><button type="submit">Repay</button></form>'
        :'<span>'+esc(borrower?'Closed':'Lender receivable · managed by contract')+'</span>';
      return '<tr><td>'+esc(borrower?'Borrower':'Lender')+'</td><td>'+esc(other)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(qty(row.annualInterestRatePct,2))+'%</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderDomesticBankDirectoryRows(){
    const rows=getDomesticBankingDirectory();
    if(!rows.length)return '<tr><td colspan="8">Domestic bank directory unavailable until the canonical 197-country registry loads.</td></tr>';
    return rows.map(row=>'<tr><td><span class="ib-country-identity"><span>'+esc(row.countryName)+'</span><small>'+esc(row.countryCode)+'</small></span></td>'+
      '<td>'+esc(row.centralBank&&row.centralBank.centralBankName||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(row.commercialBanks.map(bank=>bank.name).join(' · '))+'</td>'+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.policyRatePct,2)+'% / '+qty(row.modeledRates.depositRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.primeLendingRatePct,2)+'% / '+qty(row.modeledRates.smallBusinessRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.rateGuidance.netInterestSpreadPct,2)+' pp · target 3–5 pp · '+row.rateGuidance.spreadStatus)+'</td>'+
      '<td>'+esc(row.balanceSheet.status.replace(/_/g,' '))+' · '+esc(row.rateGuidance.lendingRateAdvice)+'</td></tr>').join('');
  }
  function institutionWorkspaceUi() {
    const catalog=getInstitutionCatalog().filter(row=>row.id!=='EU_MFA');
    const playerCode=playerProfile()?profileId(playerProfile()):'';
    const policyCountryOptions=profiles.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(row=>
      '<option value="'+esc(profileId(row))+'" '+(profileId(row)===playerCode?'selected':'')+'>'+esc(row.name+' ('+profileId(row)+')')+'</option>'
    ).join('');
    const cards=catalog.map(row=>{
      const capacity=row.simulationCapacityUsd===null?'Existing runtime':money(row.simulationCapacityUsd);
      const exposure=row.outstandingExposureUsd===null?'—':money(row.outstandingExposureUsd);
      const action=row.usesExistingEngine
        ?'<button type="button" class="ofx-secondary" data-gbank-open-worldbank="true">Open World Bank loan desk</button>'
        :'<span class="ofx-note">Application and repayment run through the unified IB ledger.</span>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.name)+'</strong><span>'+esc(row.id)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(capacity)+'</div>'+
        '<div class="ib-institution-meta">'+esc(row.region)+' · '+esc(row.kind.replace(/_/g,' '))+'</div>'+
        '<div class="ib-institution-meta">Outstanding: '+esc(exposure)+'</div>'+action+'</article>';
    }).join('');
    const options=catalog.filter(row=>!row.usesExistingEngine).map(row=>
      '<optgroup label="'+esc(row.name)+'">'+row.programs.map(program=>
        '<option value="'+esc(row.id+':'+program.id)+'">'+esc(program.label)+'</option>').join('')+'</optgroup>'
    ).join('');
    return '<section class="ofx-section ib-workspace" data-gbank-institution-workspace>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="overview">'+
      '<header class="ib-section-head"><div><h4>International Banking</h4><p>Institutions, country lending, banking networks and repayment contracts.</p></div>'+
      '<span class="ib-status">'+esc(centralBankRoster.length)+' / 197 country records</span></header>'+
      '<nav class="ib-negotiation-actions" aria-label="International loan actions">'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-bilateral-request">Request a country loan</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-institution-application">Apply to an institution</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-incoming-requests">Incoming requests</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-sent-requests">Sent request status</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-offers-received">Offers received</button></nav></section>'+
      '<nav class="ib-workspace-tabs" data-gbank-workspace-tabs role="tablist" aria-label="International finance sections">'+
      '<button type="button" class="ib-workspace-tab is-active" data-gbank-workspace-tab="overview" aria-selected="true">Overview</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="countries" aria-selected="false">Country profiles</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="institutions" aria-selected="false">Institutions</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="bilateral" aria-selected="false">Country lending</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="domestic" aria-selected="false">Domestic banks</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="world-bank" aria-selected="false">World Bank</button></nav>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="countries" hidden>'+
      '<details class="ib-country-register" data-gbank-ranking-directory><summary><strong>International banking · country ranking</strong> · donor potential and economic stability</summary>'+
      '<div class="ib-rank-heading ib-global-ranking-title"><h5>INTERNATIONAL BANKING · COUNTRY RANKING</h5><small>197 country identities · sourced economic indicators · credit and donor assessment</small></div>'+
      '<div class="ib-rank-grid">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Top donor potential</h5><small>Estimated capacity · WDI GDP / reserves / stability</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Estimated capacity</th><th>GDP · USD</th><th>Reserves · USD</th><th>Confidence</th></tr></thead><tbody data-gbank-donor-ranking><tr><td colspan="6">Expand to calculate donor rankings.</td></tr></tbody></table></div></section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Most economically stable</h5><small>IB composite score · sourced indicators only</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Stability</th><th>Inflation</th><th>Debt / GDP</th><th>Confidence</th></tr></thead><tbody data-gbank-stability-ranking><tr><td colspan="6">Expand to calculate stability rankings.</td></tr></tbody></table></div></section></div></details>'+
      '<section class="ofx-section" data-gbank-loan-policy-advisor><header class="ib-section-head"><div><h4>Country loan and bank-rate policy adviser</h4><p>Inspect country-specific borrower risk, lending capacity, repayment maturity, bank deposit/loan rates and reasons to borrow, lend or avoid new debt.</p></div><span class="ib-status">197-country policy profiles</span></header>'+
      '<label>Country profile<select data-gbank-policy-country>'+policyCountryOptions+'</select></label>'+
      '<div data-gbank-loan-policy-preview>'+renderCountryLoanPolicy(playerCode)+'</div></section>'+
      '<details class="ib-country-register" data-gbank-economic-directory><summary>197-country economic data board · GDP, inflation, trade, debt and reserves</summary>'+
      '<label class="ofx-search">Search by country, ISO code or region<input type="search" data-gbank-economic-search placeholder="e.g. Bangladesh, USA, Asia"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Donor rank</th><th>Stability rank</th><th>GDP · USD</th><th>Inflation</th><th>GDP growth</th><th>Central govt debt · USD equivalent (est.)</th><th>Central govt debt / GDP</th><th>Central govt debt · local currency</th><th>Reserves · USD</th><th>Population</th><th>GDP per capita · USD</th><th>Fiscal balance · USD</th><th>Fiscal balance / GDP</th><th>Unemployment</th><th>Exports · USD</th><th>Imports · USD</th><th>Current account · USD</th><th>Investment · USD</th><th>FDI · USD</th><th>External debt · USD</th><th>Debt service · USD</th><th>Tax revenue / GDP</th><th>Manufacturing / GDP</th><th>Gross savings / GDP</th><th>Currency</th><th>Current FX / USD</th><th>Official FX / USD · WDI</th><th>Source / confidence</th></tr></thead>'+
      '<tbody data-gbank-economic-rows><tr><td colspan="29">Open the country board to load sourced country rows.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Each indicator retains its source and observation year. Missing or incomparable values remain unavailable.</p></details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="institutions" hidden>'+
      '<h5>Participating institutions and programmes</h5><div class="ib-institution-grid">'+cards+'</div>'+
      '<h5>Apply for international financing</h5><form class="ofx-form ib-application-form" id="gbank-institution-application" data-gbank-action="institution-request">'+
      '<label>Institution and programme<select name="programKey">'+options+'</select></label>'+
      '<label>Requested amount (USD)<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Enter requested principal" required></label>'+
      '<label>Annual interest rate (%)<input name="annualInterestRatePct" type="number" min="0" max="18" step="0.1" placeholder="Use programme default"></label>'+
      '<label>Term (years)<input name="termYears" type="number" min="1" max="25" step="1" placeholder="Use programme default"></label>'+
      '<label>Grace period (years)<input name="graceYears" type="number" min="0" max="5" step="1" placeholder="Use programme default"></label>'+
      '<button type="submit">Submit loan application</button></form>'+
      '<div class="ofx-result" data-gbank-institution-result role="status">No institution applications yet.</div>'+
      '<h5>My applications and offers</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Institution</th><th>Borrower</th><th>Programme</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-institution-applications>'+renderInstitutionApplicationRows()+'</tbody></table></div>'+
      '<h5>My institutional loan contracts</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Country</th><th>Principal</th><th>Accrued interest</th><th>Rate</th><th>Status</th><th>Repayment action</th></tr></thead><tbody data-gbank-institution-contracts>'+renderInstitutionContractRows()+'</tbody></table></div>'+
      '</section>' +
      '<section class="ib-workspace-panel" data-gbank-workspace-view="bilateral" hidden>' +
      '<section class="ofx-section ib-bilateral-loans" data-gbank-bilateral-workspace><header class="ib-section-head"><div><h4>Country-to-country sovereign banking</h4><p>Every country acts through its own Treasury, currency, central-bank identity and credit policy. Loan offers are not approved until the lender commits sufficient Treasury liquidity; the borrower must accept before disbursement.</p></div><span class="ib-status">197-country network</span></header>'+
      '<h5>Request a bilateral loan from another country</h5><form class="ofx-form" id="gbank-bilateral-request" data-gbank-action="bilateral-request">'+
      '<label>Lender country<select name="lenderCountryCode">'+profiles.filter(row=>profileId(row)!==profileId(playerProfile())).sort((a,b)=>a.name.localeCompare(b.name)).map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('')+'</select></label>'+
      '<label>Requested amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Amount requested" required></label>'+
      '<label>Purpose<select name="purpose"><option value="balance-of-payments">Balance of payments</option><option value="infrastructure">Infrastructure</option><option value="energy">Energy and power</option><option value="food-security">Food security</option><option value="trade-finance">Trade finance</option><option value="emergency">Emergency stabilisation</option><option value="industrial-development">Industrial development</option></select></label>'+
      '<button type="submit">Send sovereign loan request</button></form>'+
      '<div class="ofx-result" data-gbank-bilateral-result role="status">No outgoing country-loan requests yet.</div>'+
      '<h5 id="gbank-sent-requests">Sent requests · lender decisions</h5>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Requested</th><th>Status</th><th>Offer terms</th><th>Decision / details</th><th>Updated turn</th></tr></thead>'+
      '<tbody data-gbank-bilateral-outbox-rows>'+renderBilateralSentRequests()+'</tbody></table></div>'+
      '<h5 id="gbank-incoming-requests">Incoming requests · lender decisions</h5><div data-gbank-bilateral-inbox>'+renderBilateralIncomingRequests()+'</div>'+
      '<h5 id="gbank-offers-received">Offers received · borrower decision</h5><div data-gbank-bilateral-offer-rows>'+renderBilateralReceivedOffers()+'</div>'+
      '<h5>Country-to-country loan contracts · principal, interest and repayments</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Role</th><th>Counterparty</th><th>Principal outstanding</th><th>Accrued interest</th><th>Annual rate</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-bilateral-contracts>'+renderBilateralLoanContracts()+'</tbody></table></div>'+
      '<p class="ofx-note">Lender decisions use borrower risk, available Treasury liquidity and negotiated terms.</p></section></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="domestic" hidden>'+
      '<details class="ib-country-register" data-gbank-domestic-bank-directory><summary>Domestic banking systems · central bank, commercial-bank networks and local lending policy · 197 countries</summary>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Domestic commercial / development banks</th><th>Currency</th><th>Policy / deposit rate</th><th>Prime / SME lending rate</th><th>Net interest spread</th><th>Balance-sheet / guidance</th></tr></thead><tbody data-gbank-domestic-bank-rows><tr><td colspan="7">Expand this directory to load country banking profiles.</td></tr></tbody></table></div>'+
      '</details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="world-bank" hidden>'+
      '<div class="ib-worldbank-embedded" data-gbank-worldbank-host hidden aria-label="World Bank loan desk"></div></section></section>';
  }
  function renderCentralBankRow(row) {
    return '<tr data-gbank-central-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+countryFlagEmoji(row.iso2)+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.centralBankName)+'</td><td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td data-gbank-central-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(row.exchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.exchangeRateLocalPerUsd,6))+'</td>'+
      '<td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.reservesUsd===null?'তথ্য অনুপস্থিত':money(row.reservesUsd))+'</td>'+
      '<td>'+esc(row.dataStatus)+'</td></tr>';
  }
  function renderCentralBankRows(filter) {
    const query=norm(filter||'');
    const rows=getCentralBanks().filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if(!rows.length)return '<tr><td colspan="7">No matching central bank in the canonical country roster.</td></tr>';
    return rows.map(renderCentralBankRow).join('');
  }
  function centralBankDirectoryUi() {
    return '<details class="ofx-section" data-gbank-central-directory><summary><strong>National central bank register · '+centralBankRoster.length+' / 197 countries</strong></summary>'+
      '<p>Each country has its own national central-bank identity. Countries using a shared currency retain a national authority record while the FX policy/rate remains shared by currency issuer. Missing country indicators are shown as “তথ্য অনুপস্থিত”.</p>'+
      '<label>Search country, ISO3 or currency<input type="search" data-gbank-central-search placeholder="Search all 197 countries"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Currency</th><th>FX rate / USD</th><th>Inflation</th><th>FX reserves</th><th>Data status</th></tr></thead><tbody data-gbank-central-rows><tr><td colspan="7">Expand to load the 197-country register.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Roster source: the canonical minister country roster manifest. This list does not include territories or unrecognised entities.</p></details>';
  }

  function bilateralCurrencyApi() {
    return g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1 || null;
  }
  function currencyRateLocalPerUsd(code) {
    const value=String(code||'').trim().toUpperCase();
    if(value==='USD')return 1;
    const rate=num(fx&&typeof fx.getRate==='function'?fx.getRate(value,'SIMULATION'):null);
    return rate!==null&&rate>0?rate:null;
  }
  function currencyAgreementActiveRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreements!=='function')return [];
    try{return (bta.getCurrencyAgreements(profileId(player))||[]).filter(row=>String(row.status||'').toUpperCase()==='ACTIVE');}
    catch(_){return [];}
  }
  function currencyAgreementInboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.inbox||[];}
    catch(_){return [];}
  }
  function currencyAgreementOutboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.outbox||[];}
    catch(_){return [];}
  }
  function renderCurrencyAgreementActiveRows() {
    const playerId=profileId(playerProfile()),rows=currencyAgreementActiveRows();
    if(!rows.length)return '<tr><td colspan="6">No active bilateral currency agreements.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===playerId?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(row.effectiveTurn)+' – '+esc(row.expiresTurn)+'</td><td>'+esc(String(row.status||''))+'</td>'+
        '<td>'+esc(String(row.agreementId||''))+'</td></tr>';
    }).join('');
  }
  function renderCurrencyAgreementInbox() {
    const rows=currencyAgreementInboxRows();
    if(!rows.length)return '<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
    return rows.filter(row=>String(row.status||'').toUpperCase()==='PENDING_COUNTERPARTY_ACCEPTANCE').map(row=>{
      const proposer=resolveProfile(row.proposerCountryId);
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(proposer?.name||row.proposerCountryId)+'</strong>'+
        '<span>'+esc(row.status.replace(/_/g,' '))+'</span></div><div class="ib-institution-meta">'+
        esc(row.buyerCountryId)+' · '+esc(row.buyerCurrencyCode)+' ↔ '+esc(row.sellerCountryId)+' · '+esc(row.sellerCurrencyCode)+'</div>'+
        '<div class="ib-institution-meta">Agreed quote: '+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+
        ' local units per USD · effective turn '+esc(row.effectiveTurn)+' · expires '+esc(row.expiresTurn)+'</div>'+
        '<div class="ib-institution-meta">Payment: '+esc(row.paymentTerms?.method||'BANK_TRANSFER')+' · '+esc(row.paymentTerms?.timing||'PER_TRANSACTION')+' · delay '+esc(row.paymentTerms?.paymentDelayTurns??0)+' turns</div>'+
        '<form data-gbank-action="currency-accept"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit">Accept bilateral currency agreement</button></form>'+
        '<form data-gbank-action="currency-reject"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit" class="is-secondary">Decline proposal</button></form></article>';
    }).join('')||'<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
  }
  function renderCurrencyAgreementOutboxRows() {
    const rows=currencyAgreementOutboxRows().slice(-20).reverse();
    if(!rows.length)return '<tr><td colspan="5">No outgoing currency proposals.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===profileId(playerProfile())?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+esc(row.expiresTurn)+'</td></tr>';
    }).join('');
  }
  function currencyAgreementWorkspaceUi() {
    const player=playerProfile(),playerId=profileId(player),currentCurrency=currencyCode(player)||USD;
    if(!player)return '';
    const partners=profiles.filter(row=>profileId(row)!==playerId).sort((a,b)=>a.name.localeCompare(b.name));
    const partner=partners[0]||null,partnerCurrency=partner?currencyCode(partner)||USD:USD;
    const currencies=fx&&typeof fx.getCurrencies==='function'?fx.getCurrencies().slice().sort((a,b)=>a.code.localeCompare(b.code)):[{code:'USD',name:'United States dollar'}];
    const currencyOptions=(selected)=>currencies.map(row=>'<option value="'+esc(row.code)+'"'+(String(row.code)===String(selected)?' selected':'')+'>'+esc(row.code+' · '+row.name)+'</option>').join('');
    const partnerOptions=partners.map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('');
    const buyerRate=currencyRateLocalPerUsd(currentCurrency),sellerRate=currencyRateLocalPerUsd(partnerCurrency);
    return '<section class="ofx-section ib-currency-agreements" data-gbank-currency-workspace>'+
      '<header class="ib-section-head"><div><h4>Bilateral currency agreements</h4><p>USD remains the default for international settlement. A non-USD currency is enabled only after both countries accept the same currencies, quoted rates, effective turn and expiry.</p></div><span class="ib-status">Two-country consent required</span></header>'+
      '<form class="ofx-form" data-gbank-action="currency-proposal">'+
      '<label>Counterparty country<select name="partnerCountryId">'+partnerOptions+'</select></label>'+
      '<label>Player role<select name="playerRole"><option value="BUYER" selected>Player is buyer</option><option value="SELLER">Player is seller</option></select></label>'+
      '<label>Buyer currency<select name="buyerCurrencyCode">'+currencyOptions(currentCurrency)+'</select></label>'+
      '<label>Seller currency<select name="sellerCurrencyCode">'+currencyOptions(partnerCurrency)+'</select></label>'+
      '<label>Buyer rate (local units per USD)<input name="buyerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(buyerRate===null?'':String(buyerRate))+'" required></label>'+
      '<label>Seller rate (local units per USD)<input name="sellerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(sellerRate===null?'':String(sellerRate))+'" required></label>'+
      '<label>Effective turn<input name="effectiveTurn" type="number" min="'+esc(turn())+'" step="1" value="'+esc(turn())+'" required></label>'+
      '<label>Expiry turn<input name="expiresTurn" type="number" min="'+esc(turn()+1)+'" step="1" value="'+esc(turn()+365)+'" required></label>'+
      '<label>Payment method<select name="paymentMethod"><option value="BANK_TRANSFER">Bank transfer</option></select></label>'+
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="365" step="1" value="0" required></label>'+
      '<button type="submit">Send currency agreement proposal</button></form>'+
      '<div class="ofx-result" data-gbank-currency-result role="status">No pending currency proposals.</div>'+
      '<h5>Incoming proposals requiring your decision</h5><div data-gbank-currency-inbox>'+renderCurrencyAgreementInbox()+'</div>'+
      '<h5>Active bilateral currency agreements</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate per USD</th><th>Effective / expiry</th><th>Status</th><th>Agreement ID</th></tr></thead><tbody data-gbank-currency-active-rows>'+renderCurrencyAgreementActiveRows()+'</tbody></table></div>'+
      '<h5>Outgoing proposals</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate</th><th>Status</th><th>Expiry</th></tr></thead><tbody data-gbank-currency-outbox-rows>'+renderCurrencyAgreementOutboxRows()+'</tbody></table></div>'+
      '<p class="ofx-note">Rates are stored as local-currency units per USD. No currency is minted; the settlement bank checks existing treasury balances and the mutually approved exchange rate.</p></section>';
  }

  function policyUi(panel) {
    const profile = playerProfile(), policy = ensurePolicy(profile);
    const accounts = accountSummary(profile), target = resolveProfile('NGA') || resolveProfile('BDG') || profiles.find(p => profileId(p) !== profileId(profile));
    if (!accounts || !profile) return '';
    const currencyOptions = (selected) => {
      const list = fx && fx.getCurrencies ? fx.getCurrencies() : [];
      return list.slice().sort((a, b) => a.code.localeCompare(b.code)).map(c =>
        '<option value="' + esc(c.code) + '"' + (String(c.code) === String(selected) ? ' selected' : '') + '>' + esc(c.code + ' · ' + c.name) + '</option>'
      ).join('');
    };
    const countryOptions = (selected) => profiles.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p =>
      '<option value="' + esc(profileId(p)) + '"' + (profileId(p) === profileId(selected || {}) ? ' selected' : '') + '>' + esc(p.name + ' (' + profileId(p) + ')') + '</option>'
    ).join('');
    return '<section class="ofx-section ib-banking-shell" data-gbank-panel>' +
      '<nav class="ib-view-tabs" data-gbank-view-tabs role="tablist" aria-label="International Banking sections">' +
      '<button type="button" class="ib-view-tab is-active" data-gbank-view-tab="overview" aria-selected="true">Overview</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="transfers" aria-selected="false">Transfers &amp; accounts</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="currency" aria-selected="false">Currency agreements</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="policy" aria-selected="false">Banking policy</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="international-finance" aria-selected="false">International loans</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="central-banks" aria-selected="false">Central banks</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="audit-ledger" aria-selected="false">Audit ledger</button>' +
      '</nav>' +
      '<section class="ib-view-panel" data-gbank-view-panel="overview" role="tabpanel">' +
      '<div class="ofx-heading"><div><h4>Government Banking · Account &amp; Payment Rail</h4><p>Each country balance is a USD-valued portfolio of currency accounts. Treasury remains denominated in USD; cross-border payments settle through USD and use explicit rates, limits and audit entries.</p></div></div>' +
      '<div class="ofx-kpis">' +
      '<article><span>Player Treasury</span><strong>' + esc(money(accounts.treasuryBalanceUsd)) + '</strong><small>' + esc(accounts.integrity) + ' · holds ' + esc(money(accounts.heldTreasuryUsd)) + '</small></article>' +
      '<article><span>Portfolio valuation</span><strong>' + esc(money(accounts.accountPortfolioUsd)) + '</strong><small>Valued using current OMEGA exchange rates</small></article>' +
      '<article><span>Home currency</span><strong>' + esc(policy.homeCurrencyCode || accounts.homeCurrencyCode || 'N/A') + '</strong><small>Secondary accounts start unfunded</small></article>' +
      '<article><span>Clearing fees</span><strong>' + esc(money(bankingState(true).feeRevenueUsd)) + '</strong><small>Modeled revenue · USD</small></article></div></section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="transfers" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Multi-currency settlement</h4>' +
      '<form class="ofx-form" data-gbank-action="transfer">' +
      '<label>Destination country<select name="destinationCountryId">' + countryOptions(target) + '</select></label>' +
      '<label>Send amount<input name="amount" type="number" min="0.000001" step="any" value="1000" required></label>' +
      '<label>Source currency<select name="fromCurrencyCode">' + currencyOptions(accounts.homeCurrencyCode) + '</select></label>' +
      '<label>Destination currency<select name="toCurrencyCode">' + currencyOptions(target ? currencyCode(target) : 'USD') + '</select></label>' +
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns || 0)) + '" required></label>' +
      '<label>Idempotency / payment reference<input name="idempotencyKey" type="text" maxlength="96" placeholder="Optional stable payment key"></label>' +
      '<label>Purpose<input name="reference" type="text" maxlength="160" placeholder="Government import / transfer" required></label>' +
      '<button type="submit">Submit bank transfer</button></form>' +
      '<div class="ofx-result" data-gbank-transfer-result role="status">Ready to submit a bank transfer.</div></section>' +
      '<section class="ofx-section"><h4>Currency accounts</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Currency</th><th>Account balance</th><th>Available</th><th>USD value</th><th>Account source</th><th>Updated turn</th></tr></thead><tbody data-gbank-account-rows>' +
      accounts.accounts.map(a => '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td><td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td><td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>').join('') +
      '</tbody></table></div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="currency" role="tabpanel" hidden>' +
      currencyAgreementWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="policy" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Player country banking &amp; trade controls</h4>' +
      '<form class="ofx-form" data-gbank-action="policy">' +
      '<label>Import tariff (%)<input name="importTariffPct" type="number" min="0" max="' + Number(rules.maximumImportTariffPct || 80) + '" step="0.1" value="' + esc(String(policy.importTariffPct)) + '" required></label>' +
      '<label>Default payment delay (turns)<input name="defaultPaymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns)) + '" required></label>' +
      '<label>Correspondent limit (USD)<input name="correspondentLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.correspondentLimitUsd)) + '" required></label>' +
      '<label>Daily transfer limit (USD)<input name="dailyTransferLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.dailyTransferLimitUsd)) + '" required></label>' +
      '<label>Counterparty-risk tolerance (0–100)<input name="counterpartyRiskTolerancePct" type="number" min="0" max="100" step="1" value="' + esc(String(policy.counterpartyRiskTolerancePct)) + '" required></label>' +
      '<button type="submit">Save banking policy</button></form>' +
      '<div class="ofx-result" data-gbank-policy-result role="status">Banking policy settings for the selected country.</div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="international-finance" role="tabpanel" hidden>' +
      institutionWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="central-banks" role="tabpanel" hidden>' +
      centralBankDirectoryUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="audit-ledger" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Recent Government Banking ledger</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Turn</th><th>Transaction</th><th>From → To</th><th>Amount</th><th>USD notional</th><th>Fee / tariff</th><th>Status</th></tr></thead><tbody data-gbank-ledger-rows>' +
      renderLedgerRows(12) + '</tbody></table></div></section>' +
      '</section></section>';
  }
  function renderLedgerRows(maximum) {
    const bank = bankingState(true);
    return (bank.ledger || []).slice(-(maximum || 12)).reverse().map(row => {
      const from = row.sourceCountryCode || row.buyerCountryCode || '—';
      const to = row.destinationCountryCode || row.sellerCountryCode || '—';
      return '<tr><td>' + esc(row.turn) + '</td><td>' + esc(row.type || '') + '</td><td>' + esc(from + ' → ' + to) + '</td>' +
        '<td>' + esc(qty(row.amount, 3) + ' ' + (row.fromCurrencyCode || row.currencyCode || '')) + '</td>' +
        '<td>' + esc(money(row.amountUsd ?? row.buyerDebitUsd ?? row.sellerCreditUsd)) + '</td>' +
        '<td>' + esc(money(row.feeUsd ?? row.tariffUsd)) + '</td><td>' + esc(row.status || 'POSTED') + '</td></tr>';
    }).join('') || '<tr><td colspan="7">No Government Banking transactions.</td></tr>';
  }
  async function renderInternationalBankingPanel(host) {
    if (!host || typeof host.innerHTML === 'undefined') {
      return { ok:false, code:'INTERNATIONAL_BANKING_HOST_REQUIRED' };
    }
    try {
      if (!initialized) await init();
    } catch (error) {
      return { ok:false, code:'INTERNATIONAL_BANKING_INIT_FAILED', message:String(error && error.message || error) };
    }
    if (!initialized) return { ok:false, code:'INTERNATIONAL_BANKING_NOT_READY' };
    host.setAttribute('data-gbank-international-host', 'true');
    host.innerHTML = policyUi(host);
    bindPanelEvents();
    return { ok:true, countryRosterCount:centralBankRoster.length, institutionCount:getInstitutionCatalog().length };
  }

  function renderPanel() {
    if (!g.document || !initialized) return false;
    const content = g.document.getElementById('ministry-dashboard-content');
    const fxPanel = content && content.querySelector('[data-ofx-panel]');
    const host = fxPanel && fxPanel.querySelector('[data-gbank-panel]');
    if (!fxPanel || host) return false;
    fxPanel.insertAdjacentHTML('beforeend', policyUi(fxPanel));
    bindPanelEvents();
    return true;
  }
  function queueRender() {
    if (panelQueued) return;
    panelQueued = true;
    const run = function () { panelQueued = false; renderPanel(); };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function setBankingTab(root,buttonAttribute,panelAttribute,selectedValue){
    if(!root||typeof root.querySelectorAll!=='function')return false;
    const buttons=Array.from(root.querySelectorAll('['+buttonAttribute+']'));
    const panels=Array.from(root.querySelectorAll('['+panelAttribute+']'));
    buttons.forEach(button=>{
      const active=button.getAttribute(buttonAttribute)===selectedValue;
      button.classList.toggle('is-active',active);
      button.setAttribute('aria-selected',active?'true':'false');
    });
    panels.forEach(panel=>{panel.hidden=panel.getAttribute(panelAttribute)!==selectedValue;});
    return true;
  }

  function bindPanelEvents() {
    if (!g.document || g.document.__omegaGovernmentBankingBound) return;
    g.document.__omegaGovernmentBankingBound = true;
    g.document.addEventListener('submit', function (event) {
      const form = event.target;
      const action = form && form.getAttribute && form.getAttribute('data-gbank-action');
      if (!action) return;
      event.preventDefault();
      const panel = (form && typeof form.closest === 'function' && form.closest('[data-gbank-panel]')) ||
        g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
      const data = {};
      Array.from(form.elements || []).forEach(el => { if (el && el.name) data[el.name] = el.value; });
      const institutionOutput = panel && panel.querySelector('[data-gbank-institution-result]');
      if (action === 'institution-request') {
        const parts=String(data.programKey||'').split(':');
        data.institutionId=parts[0]||'';data.programId=parts[1]||'';
        data.amountUsd=num(data.amountUsd);data.annualInterestRatePct=num(data.annualInterestRatePct);
        data.termYears=num(data.termYears);data.graceYears=num(data.graceYears);
        const result=requestInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Application reviewed: '+String(result.application?.status||result.code).replace(/_/g,' ')+'. Privately routed to '+String(result.application?.routedToCountryCount||0)+' other country banking inboxes. '+String(result.application?.decisionReason||result.message||'')
            :'Application rejected: '+String(result&&result.code||'UNKNOWN')+'. '+String(result&&result.message||result&&result.application&&result.application.decisionReason||'');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-accept') {
        const result=acceptInstitutionOffer(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution offer accepted. Funds were posted to Finance Treasury and sovereign debt.'
            :'Offer acceptance failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-repay') {
        data.amountUsd=num(data.amountUsd);
        const result=repayInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution repayment posted. Treasury and national debt were updated.'
            :'Repayment failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if(action==='bilateral-request'){
        data.amountUsd=num(data.amountUsd);
        const result=requestCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Request sent to '+String(result.request?.lenderCountryName||result.request?.lenderCountryCode)+'. Current status: waiting for lender response.':'Request rejected: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-offer'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'OFFER'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan offer issued at '+String(result.request?.annualInterestRatePct)+'% for '+String(result.request?.termYears)+' years. Borrower acceptance is still required.':'Offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-reject'){
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'REJECT'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'The country loan request was rejected. No Treasury balance changed.':'Decision failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);}
      } else if(action==='bilateral-counter'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=counterCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok
          ?'Counter-offer sent. The NPC lender will evaluate your amount, rate and repayment term under its 3–7% policy. No money has moved.'
          :'Counter-offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');
          output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-accept'){
        const result=acceptCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan accepted. '+money(result.contract?.originalPrincipalUsd)+' was debited from the lender Treasury and credited to this country&#39;s Treasury; both Finance ledgers and sovereign debt were updated.':'Acceptance failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-repay'){
        data.amountUsd=num(data.amountUsd);
        const result=repayCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Repayment posted to both country Finance ledgers. Principal and interest were separated.':'Repayment failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if (action === 'transfer') {
        data.amount = num(data.amount); data.paymentDelayTurns = num(data.paymentDelayTurns);
        const result = settleTransfer(data, false);
        const output = panel && panel.querySelector('[data-gbank-transfer-result]');
        if (output) {
          output.textContent = result && result.ok
            ? (result.pending ? 'Payment scheduled for turn ' + result.dueTurn + '. Funds are held and cannot be spent twice.'
              : 'Payment settled. Transaction ' + result.transactionId + ' was recorded with an auditable FX quote.')
            : 'Payment rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      } else if (action === 'currency-proposal') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),partner=resolveProfile(data.partnerCountryId);
        const output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const role=String(data.playerRole||'BUYER').toUpperCase();
        const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
        const terms={
          buyerCountryId:profileId(buyer),sellerCountryId:profileId(seller),
          buyerCurrencyCode:String(data.buyerCurrencyCode||'').trim().toUpperCase(),
          sellerCurrencyCode:String(data.sellerCurrencyCode||'').trim().toUpperCase(),
          buyerRateLocalPerUsd:num(data.buyerRateLocalPerUsd),sellerRateLocalPerUsd:num(data.sellerRateLocalPerUsd),
          effectiveTurn:num(data.effectiveTurn),expiresTurn:num(data.expiresTurn),
          paymentTerms:{method:String(data.paymentMethod||'BANK_TRANSFER'),timing:'PER_TRANSACTION',paymentDelayTurns:num(data.paymentDelayTurns)}
        };
        const result=bta&&player&&partner&&typeof bta.proposeCurrencyAgreement==='function'
          ?bta.proposeCurrencyAgreement(profileId(player),terms)
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Currency proposal sent to '+String(partner.name||profileId(partner))+'. Both countries must retain matching active terms before non-USD settlement.'
            :'Currency proposal rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-accept') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.acceptCurrencyAgreement==='function'
          ?bta.acceptCurrencyAgreement(profileId(player),String(data.proposalId||''))
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency agreement is active on both country ledgers. New requests may explicitly select agreement '+String(result.agreement?.agreementId||'')+'.'
            :'Agreement acceptance rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-reject') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.rejectCurrencyAgreement==='function'
          ?bta.rejectCurrencyAgreement(profileId(player),String(data.proposalId||''),'PLAYER_DECLINED')
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency proposal declined. No settlement terms or currency balances were changed.'
            :'Proposal decline rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'policy') {
        ['importTariffPct','defaultPaymentDelayTurns','correspondentLimitUsd','dailyTransferLimitUsd','counterpartyRiskTolerancePct'].forEach(k => { data[k] = num(data[k]); });
        const result = updateTradePolicy({ ...data, countryId: profileId(playerProfile()) });
        const output = panel && panel.querySelector('[data-gbank-policy-result]');
        if (output) {
          output.textContent = result && result.ok ? result.message : 'Policy rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      }
      const refreshByAction = {
        'institution-request':['institutions'],
        'institution-accept':['accounts','ledger','institutions','loanPolicy'],
        'institution-repay':['accounts','ledger','institutions','loanPolicy'],
        'bilateral-request':['bilateral'],
        'bilateral-offer':['bilateral'],
        'bilateral-reject':['bilateral'],
        'bilateral-counter':['bilateral'],
        'bilateral-accept':['accounts','ledger','bilateral','loanPolicy'],
        'bilateral-repay':['accounts','ledger','bilateral','loanPolicy'],
        'transfer':['accounts','ledger'],
        'currency-proposal':['currency'],
        'currency-accept':['currency'],
        'currency-reject':['currency'],
        'policy':['loanPolicy']
      };
      queuePanelRefresh(refreshByAction[action] || ['accounts','ledger']);
    });
    g.document.addEventListener('toggle', function(event){
      const details=event&&event.target;
      if(!details||!details.matches||!details.matches('[data-gbank-domestic-bank-directory]')||!details.open)return;
      const rows=details.querySelector('[data-gbank-domestic-bank-rows]');
      if(rows&&details.getAttribute('data-loaded-revision')!==String(bankingDataRevision)){
        rows.innerHTML=renderDomesticBankDirectoryRows();
        details.setAttribute('data-loaded-revision',String(bankingDataRevision));
      }
    },true);
    g.document.addEventListener('input', function (event) {
      const el=event.target;
      if(el&&el.matches&&el.matches('[data-gbank-economic-search]')){
        const panel=(el&&el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]')||g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-economic-rows]');
        if(rows)rows.innerHTML=renderEconomicCountryRows(el.value);
      }
      if(el&&el.matches&&el.matches('[data-gbank-central-search]')){
        const panel=g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-central-rows]');
        if(rows)rows.innerHTML=renderCentralBankRows(el.value);
      }
    });
    g.document.addEventListener('toggle',function(event){
      const details=event.target;
      if(!details||!details.matches||!details.open)return;
      if(details.matches('[data-gbank-ranking-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rankings=getInternationalBankingRankings();
          const donorRows=details.querySelector('[data-gbank-donor-ranking]');
          const stableRows=details.querySelector('[data-gbank-stability-ranking]');
          if(donorRows)donorRows.innerHTML=renderDonorRankingRows(rankings.topDonors);
          if(stableRows)stableRows.innerHTML=renderStabilityRankingRows(rankings.mostStable);
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-economic-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rows=details.querySelector('[data-gbank-economic-rows]');
          const search=details.querySelector('[data-gbank-economic-search]');
          if(rows)rows.innerHTML=renderEconomicCountryRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-central-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(centralBankRevision)){
          const rows=details.querySelector('[data-gbank-central-rows]');
          const search=details.querySelector('[data-gbank-central-search]');
          if(rows)rows.innerHTML=renderCentralBankRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(centralBankRevision));
        }
      }
    },true);
    g.document.addEventListener('click', function (event) {
      const mainTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-view-tab]');
      if(mainTab){
        const root=mainTab.closest&&mainTab.closest('[data-gbank-panel]');
        setBankingTab(root,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainTab.getAttribute('data-gbank-view-tab')||'overview'));
        return;
      }
      const workspaceTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-workspace-tab]');
      if(workspaceTab){
        const workspace=workspaceTab.closest&&workspaceTab.closest('[data-gbank-institution-workspace]');
        setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
          String(workspaceTab.getAttribute('data-gbank-workspace-tab')||'overview'));
        return;
      }
      const jump=event.target&&event.target.closest&&event.target.closest('[data-gbank-jump]');
      if(jump){
        event.preventDefault();
        const targetId=String(jump.getAttribute('data-gbank-jump')||'');
        const panel=jump.closest&&jump.closest('[data-gbank-panel]');
        const target=(panel&&panel.querySelector('#'+targetId))||g.document.getElementById(targetId);
        const mainView=target&&target.closest&&target.closest('[data-gbank-view-panel]');
        if(mainView&&mainView.hidden)setBankingTab(panel,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainView.getAttribute('data-gbank-view-panel')||'overview'));
        const workspaceView=target&&target.closest&&target.closest('[data-gbank-workspace-view]');
        if(workspaceView&&workspaceView.hidden){
          const workspace=workspaceView.closest&&workspaceView.closest('[data-gbank-institution-workspace]');
          setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
            String(workspaceView.getAttribute('data-gbank-workspace-view')||'overview'));
        }
        if(target&&typeof target.scrollIntoView==='function')target.scrollIntoView({behavior:'smooth',block:'center'});
        const focusTarget=target&&target.querySelector&&target.querySelector('input,select,button');
        if(focusTarget&&typeof focusTarget.focus==='function')focusTarget.focus();
        return;
      }
      const button=event.target&&event.target.closest&&event.target.closest('[data-gbank-open-worldbank]');
      if(!button)return;
      event.preventDefault();
      const panel=button.closest&&button.closest('[data-gbank-panel]');
      const host=panel&&panel.querySelector('[data-gbank-worldbank-host]');
      const wb=worldBankApi();
      if(!host||!wb||typeof wb.renderToHost!=='function'){
        if(host)host.textContent='World Bank loan desk is unavailable in this session. The International Bank application ledger remains available above.';
        return;
      }
      host.hidden=false;
      const workspace=button.closest&&button.closest('[data-gbank-institution-workspace]');
      setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view','world-bank');
      button.disabled=true;
      Promise.resolve(wb.renderToHost(host,'lend')).then(function(result){
        button.disabled=false;
        if(!result||result.ok!==true)host.textContent='World Bank loan desk could not be opened: '+String(result&&result.message||result&&result.code||'RUNTIME_UNAVAILABLE');
        else if(host.scrollIntoView)host.scrollIntoView({behavior:'smooth',block:'start'});
      }).catch(function(error){
        button.disabled=false;
        host.textContent='World Bank loan desk could not be opened: '+String(error&&error.message||error||'UNKNOWN_ERROR');
      });
    });
    g.document.addEventListener('change', function (event) {
      const el = event.target;
      if(el&&el.matches&&el.matches('[data-gbank-policy-country]')){
        const panel=(el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]');
        const preview=panel&&panel.querySelector('[data-gbank-loan-policy-preview]');
        if(preview)preview.innerHTML=renderCountryLoanPolicy(el.value);
      }
      if (el && el.matches && el.matches('[data-gbank-action="transfer"] select[name="destinationCountryId"]')) {
        const target = resolveProfile(el.value);
        const to = g.document.querySelector('[data-gbank-action="transfer"] select[name="toCurrencyCode"]');
        if (target && to) to.value = currencyCode(target) || USD;
      }
      const currencyForm=el&&el.closest&&el.closest('[data-gbank-action="currency-proposal"]');
      if(currencyForm&&el.matches&&el.matches('select[name="partnerCountryId"],select[name="playerRole"],select[name="buyerCurrencyCode"],select[name="sellerCurrencyCode"]')){
        const partner=resolveProfile(currencyForm.querySelector('[name="partnerCountryId"]')?.value);
        const player=playerProfile(),role=String(currencyForm.querySelector('[name="playerRole"]')?.value||'BUYER').toUpperCase();
        if(partner&&player&&(el.name==='partnerCountryId'||el.name==='playerRole')){
          const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
          const buyerCode=currencyCode(buyer)||USD,sellerCode=currencyCode(seller)||USD;
          currencyForm.querySelector('[name="buyerCurrencyCode"]').value=buyerCode;
          currencyForm.querySelector('[name="sellerCurrencyCode"]').value=sellerCode;
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(buyerCode)??'';
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(sellerCode)??'';
        }else if(el.name==='buyerCurrencyCode'){
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }else if(el.name==='sellerCurrencyCode'){
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }
      }
    });
  }
  const DEFAULT_PANEL_REFRESH_SECTIONS = Object.freeze([
    'accounts','ledger','loanPolicy','bilateral','institutions','currency'
  ]);
  function queuePanelRefresh(sections, countryCode, globalRefresh) {
    const requested = Array.isArray(sections) ? sections
      : typeof sections === 'string' ? [sections] : DEFAULT_PANEL_REFRESH_SECTIONS;
    requested.forEach(section => {
      const name = String(section || '').trim();
      if (name) panelRefreshPendingSections.add(name);
    });
    if (Array.isArray(countryCode)) countryCode.forEach(code => {
      if (code) panelRefreshPendingCountryCodes.add(norm(code));
    });
    else if (countryCode) panelRefreshPendingCountryCodes.add(norm(countryCode));
    if (globalRefresh === true) panelRefreshPendingGlobal = true;
    if (panelRefreshQueued) return;
    panelRefreshQueued = true;
    const run = function () {
      panelRefreshQueued = false;
      const options = {
        sections:Array.from(panelRefreshPendingSections),
        countryCodes:Array.from(panelRefreshPendingCountryCodes),
        global:panelRefreshPendingGlobal
      };
      panelRefreshPendingSections.clear();
      panelRefreshPendingCountryCodes.clear();
      panelRefreshPendingGlobal = false;
      refreshPanel(options);
    };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function refreshCentralBankCountryRow(panel, countryCode, searchValue) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    if (!body || !countryCode) return;
    ensureCentralBankCacheKey();
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-central-country="'+safeCode+'"]');
    const row = getCachedCentralBank(countryCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderCentralBankRow(row);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshEconomicCountryRow(panel, countryCode, searchValue, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    if (!body || !countryCode) return;
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-economic-country="'+safeCode+'"]');
    const rankings = rankingSnapshot || getInternationalBankingRankings();
    const row = rankings.allCountries.find(item => item && norm(item.countryCode) === safeCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderEconomicCountryRows(safeCode, rankings);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshPanel(options) {
    if (g.Game && g.Game.Map && g.Game.Map.__omegaMapUiActive === true) return;
    const content = g.document && g.document.getElementById('ministry-dashboard-content');
    const panel = (g.document && g.document.querySelector && g.document.querySelector('[data-gbank-international-host]')) ||
      (content && content.querySelector('[data-gbank-panel]'));
    if (!panel) return;
    const requested = new Set(options && Array.isArray(options.sections) ? options.sections : DEFAULT_PANEL_REFRESH_SECTIONS);
    const wants = section => requested.has('*') || requested.has(section);
    const countryCodes = options && Array.isArray(options.countryCodes) ? options.countryCodes : [];
    const globalRefresh = !!(options && options.global);
    let rankingSnapshot = null;
    const getRankingSnapshot = function () {
      if (!rankingSnapshot) rankingSnapshot = getInternationalBankingRankings();
      return rankingSnapshot;
    };
    panelRefreshCount += 1;
    panelRefreshLastSections = Array.from(requested);

    if (wants('accounts')) {
      const summary = accountSummary(playerProfile());
      const rows = panel.querySelector('[data-gbank-account-rows]');
      if (summary && rows) rows.innerHTML = summary.accounts.map(a =>
        '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td>' +
        '<td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td>' +
        '<td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>'
      ).join('');
    }
    if (wants('ledger')) {
      const ledger = panel.querySelector('[data-gbank-ledger-rows]');
      if (ledger) ledger.innerHTML = renderLedgerRows(12);
    }
    if (wants('loanPolicy')) {
      const policyCountry = panel.querySelector('[data-gbank-policy-country]');
      const policyPreview = panel.querySelector('[data-gbank-loan-policy-preview]');
      if (policyCountry && policyPreview)
        policyPreview.innerHTML = renderCountryLoanPolicy(policyCountry.value || profileId(playerProfile()));
    }
    if (wants('domesticBanks')) {
      const domesticBankRows = panel.querySelector('[data-gbank-domestic-bank-rows]');
      const domesticBankDirectory = panel.querySelector('[data-gbank-domestic-bank-directory]');
      if (domesticBankRows && domesticBankDirectory && domesticBankDirectory.open &&
          domesticBankDirectory.getAttribute('data-loaded-revision') !== String(bankingDataRevision)) {
        domesticBankRows.innerHTML = renderDomesticBankDirectoryRows();
        domesticBankDirectory.setAttribute('data-loaded-revision', String(bankingDataRevision));
      }
    }
    if (wants('bilateral')) {
      const bilateralOutbox = panel.querySelector('[data-gbank-bilateral-outbox-rows]');
      if (bilateralOutbox) bilateralOutbox.innerHTML = renderBilateralSentRequests();
      const bilateralInbox = panel.querySelector('[data-gbank-bilateral-inbox]');
      if (bilateralInbox) bilateralInbox.innerHTML = renderBilateralIncomingRequests();
      const bilateralOffers = panel.querySelector('[data-gbank-bilateral-offer-rows]');
      if (bilateralOffers) bilateralOffers.innerHTML = renderBilateralReceivedOffers();
      const bilateralContracts = panel.querySelector('[data-gbank-bilateral-contracts]');
      if (bilateralContracts) bilateralContracts.innerHTML = renderBilateralLoanContracts();
    }
    if (wants('institutions')) {
      const applications = panel.querySelector('[data-gbank-institution-applications]');
      if (applications) applications.innerHTML = renderInstitutionApplicationRows();
      const contracts = panel.querySelector('[data-gbank-institution-contracts]');
      if (contracts) contracts.innerHTML = renderInstitutionContractRows();
    }
    if (wants('rankings')) {
      const rankingDirectory = panel.querySelector('[data-gbank-ranking-directory]');
      if (rankingDirectory && rankingDirectory.open &&
          rankingDirectory.getAttribute('data-loaded-revision') !== String(economicBoardRevision)) {
        const rankings = getRankingSnapshot();
        const donorRows = panel.querySelector('[data-gbank-donor-ranking]');
        if (donorRows) donorRows.innerHTML = renderDonorRankingRows(rankings.topDonors);
        const stableRows = panel.querySelector('[data-gbank-stability-ranking]');
        if (stableRows) stableRows.innerHTML = renderStabilityRankingRows(rankings.mostStable);
        rankingDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('economic')) {
      const economicDirectory = panel.querySelector('[data-gbank-economic-directory]');
      const economicRows = panel.querySelector('[data-gbank-economic-rows]');
      const economicSearch = panel.querySelector('[data-gbank-economic-search]');
      if (economicDirectory && economicDirectory.open && economicRows) {
        if (globalRefresh || economicDirectory.getAttribute('data-loaded-revision') === null) {
          const rankings = getRankingSnapshot();
          economicRows.innerHTML = renderEconomicCountryRows(economicSearch && economicSearch.value || '', rankings);
        } else if (countryCodes.length) {
          const rankings = getRankingSnapshot();
          countryCodes.forEach(code => refreshEconomicCountryRow(panel, code,
            economicSearch && economicSearch.value || '', rankings));
          updateEconomicCountryRankCells(panel, rankings);
        }
        economicDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('currency')) {
      const currencyActive = panel.querySelector('[data-gbank-currency-active-rows]');
      if (currencyActive) currencyActive.innerHTML = renderCurrencyAgreementActiveRows();
      const currencyInbox = panel.querySelector('[data-gbank-currency-inbox]');
      if (currencyInbox) currencyInbox.innerHTML = renderCurrencyAgreementInbox();
      const currencyOutbox = panel.querySelector('[data-gbank-currency-outbox-rows]');
      if (currencyOutbox) currencyOutbox.innerHTML = renderCurrencyAgreementOutboxRows();
    }
    if (wants('economicFx')) refreshEconomicBoardFxRates(panel);
    if (wants('centralBankFx')) refreshCentralBankFxRates(panel);
    if (wants('centralBanks')) {
      const centralDirectory = panel.querySelector('[data-gbank-central-directory]');
      const centralRows = centralDirectory && centralDirectory.querySelector('[data-gbank-central-rows]');
      const centralSearch = centralDirectory && centralDirectory.querySelector('[data-gbank-central-search]');
      if (centralRows && centralDirectory.open) {
        if (globalRefresh || centralDirectory.getAttribute('data-loaded-revision') === null) {
          centralRows.innerHTML = renderCentralBankRows(centralSearch && centralSearch.value || '');
        } else {
          countryCodes.forEach(code => refreshCentralBankCountryRow(panel, code, centralSearch && centralSearch.value || ''));
        }
        centralDirectory.setAttribute('data-loaded-revision', String(centralBankRevision));
      }
      const centralHeading = panel.querySelector('[data-gbank-central-directory] summary');
      if (centralHeading) centralHeading.textContent = 'National central bank register · ' + centralBankRoster.length + ' / 197 countries';
    }
  }
  function installObserver() {
    if (!g.document || panelObserver || typeof g.MutationObserver !== 'function') return;
    const content = g.document.getElementById('ministry-dashboard-content');
    if (!content) return;
    panelObserver = new g.MutationObserver(function () {
      const now = g.document.getElementById('ministry-dashboard-content');
      if (now && now.querySelector('[data-ofx-panel]') && !now.querySelector('[data-gbank-panel]')) queueRender();
    });
    panelObserver.observe(content, { childList: true, subtree: true });
  }
  function reconcileKnownCountry(countryValue, options) {
    const profile = countryValue && typeof countryValue === 'object'
      ? countryValue : resolveProfile(countryValue);
    if (!profile) return { ok:false, skipped:true, code:'COUNTRY_NOT_FOUND' };
    const bank = bankingState(false);
    const books = bank && bank.accountsByCountry;
    const id = profileId(profile);
    // Reconcile only an account book that already exists. Never create every
    // country's banking state just because one Finance record changed.
    if (!obj(books && books[id]))
      return { ok:true, skipped:true, code:'BANK_ACCOUNT_NOT_MATERIALIZED', countryCode:id };
    return reconcileCountry(profile, options || {});
  }
  function invalidateBankingReadCaches(countryValue) {
    if (countryValue) return markCountryEconomicBoardDirty(countryValue);
    bankingDataRevision += 1;
    markAllEconomicBoardDirty();
    return true;
  }
  function revalueOrReconcileAll() {
    const results = [];
    for (const p of profiles) {
      try {
        if (!obj(bankingState(false).accountsByCountry[profileId(p)])) continue;
        // A Finance cash delta outside Government Banking (payroll, spending, new receipts)
        // is preserved and explicitly reconciled into the USD clearing sub-account.
        results.push({ countryCode: profileId(p), result: reconcileCountry(p) });
      } catch (error) { results.push({ countryCode: profileId(p), error: String(error && error.message || error) }); }
    }
    return results;
  }
  function diagnostics() {
    const bank = bankingState(true);
    const accounts = Object.values(bank.accountsByCountry || {});
    const pending = Object.values(bank.pendingTransfers || {}).filter(x => x.status === 'PENDING').length
      + Object.values(bank.pendingTradeSettlements || {}).filter(x => x.status === 'PENDING').length;
    const ids = Object.keys(bank.idempotency || {});
    return {
      version: VERSION, initialized, profileCount: profiles.length,
      countryAccountBooks: accounts.length,
      currencyAccountCount: accounts.reduce((sum, b) => sum + Object.keys(b.accounts || {}).length, 0),
      pendingPayments: pending, idempotencyKeys: ids.length,
      settledTransactions: (bank.ledger || []).filter(x => x.status === 'SETTLED').length,
      ledgerCount: (bank.ledger || []).length, heldEscrowUsd: num(bank.pendingEscrowUsd) || 0,
      fxReferenceRateDate: bank.fxMarket && bank.fxMarket.referenceRateDate || null,
      playerCountryCode: playerProfile() && profileId(playerProfile()),
      clearingBaseCurrency: USD,
      tradeSettlementIntegration: typeof api.prepareTradeSettlement === 'function',
      centralBankRosterCount:centralBankRoster.length,
      centralBankRegistryReady:centralBankRoster.length===197,
      institutionCount:getInstitutionCatalog().length,
      institutionApplications:(institutionNetwork(false)?.applications||[]).length,
      reconciliationScope:'AFFECTED_COUNTRY_ONLY',
      bankingPanelHeavySectionsLazy:true,
      bankingPanelDataRevision:bankingDataRevision,
      economicBoardRevision,
      economicBoardCachedCountryCount:economicBoardRowsByCountry.size,
      economicBoardDirtyCountryCount:economicBoardDirtyCountries.size,
      economicBoardCountryRowsRecomputed,
      economicBoardLastRecomputedCountryCodes:economicBoardLastRecomputedCountryCodes.slice(),
      centralBankRevision,
      centralBankDirtyCountryCount:centralBankDirtyCountries.size,
      unresolvedFinanceEventCount,
      bankingPanelRefreshCount:panelRefreshCount,
      bankingPanelLastRefreshSections:panelRefreshLastSections.slice(),
      institutionalContracts:(institutionNetwork(false)?.contracts||[]).length,
      institutionNetworkUsesSingleClearingAuthority:true,
      routedNotificationCount:(institutionNetwork(false)?.notificationQueue||[]).length,
      npcLoanNeedCount:(institutionNetwork(false)?.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      economicBoardCountryCount:centralBankRoster.length,
      privateCountryInboxEnabled:true,
      npcRequestsExcludePlayerNotifications:true,
      currentTurn: turn(),
      lastReconciliationErrors: clone((bank.diagnostics && bank.diagnostics.reconciliationErrors) || []).slice(-8)
    };
  }
  async function init() {
    if (initialized) { installObserver(); queueRender(); return diagnostics(); }
    if (initPromise) return initPromise;
    initPromise = (async function () {
      finance = g.OmegaFinanceMinistry || g.Omega && g.Omega.FinanceMinistry || null;
      fx = g.OmegaForexMonetaryEngine || null;
      if (!finance || typeof finance.getProfiles !== 'function') throw new Error('FINANCE_RUNTIME_NOT_READY');
      if (!fx || typeof fx.getRate !== 'function') throw new Error('FX_RUNTIME_NOT_READY');
      if (typeof finance.init === 'function') await finance.init();
      if (typeof fx.init === 'function') await fx.init();
      profiles = finance.getProfiles() || [];
      if (!Array.isArray(profiles) || !profiles.length) throw new Error('ECONOMIC_PROFILE_REGISTRY_EMPTY');
      byId = new Map();
      profiles.forEach(p => [p.name, p.iso3, p.countryCode, p.iso2, p.economyKey].filter(Boolean).forEach(k => byId.set(norm(k), p)));
      const fetcher = typeof g.fetchResilient === 'function'
        ? g.fetchResilient : (url => g.fetch(url + '?v=' + encodeURIComponent(VERSION)).then(res => {
          if (!res || res.ok === false) throw new Error('BANK_RULES_FETCH_FAILED');
          return res.json();
        }));
      try {
        const loaded = await fetcher('government_banking_rules_v1.json');
        if (obj(loaded)) rules = Object.assign({}, DEFAULT_RULES, loaded);
      } catch (_) {}
      try {
        const rosterManifest=await fetcher('minister_country_roster_manifest_v1.json');
        loadCentralBankRoster(rosterManifest);
      } catch (_) {
        centralBankRoster=[];centralBankByCode=new Map();
      }
      const bank = bankingState(true);
      bank.provider = 'OMEGA_SIMULATION_CLEARING';
      bank.initializedTurn = turn();
      bank.referenceDataPolicy = 'OFFICIAL_REFERENCE_RATES_ARE_QUOTES_ONLY';
      profiles.forEach(p => {
        // Create only identities/empty account catalogues at boot; existing Treasury balances
        // are seeded lazily as USD at first use so boot does not build 249 heavy dashboards.
        ensurePolicy(p);
      });
      initialized = true;
      g.Omega = g.Omega || {};
      g.Omega.GovernmentBanking = api;
      g.OmegaGovernmentBanking = api;
      g.addEventListener?.('OMEGA_SIMULATION_TURN_COMMITTED', function (event) {
        processPendingTransfers();
        processInstitutionContracts(event);
        processAutonomousLoanNeeds(event);
        processAutonomousBilateralLoanDecisions(event);
        processBilateralCountryLoanContracts(event);
        reconcileKnownCountry(playerProfile());
        queuePanelRefresh(['accounts','ledger','bilateral','institutions','currency','loanPolicy','rankings','economic']);
      });
      g.addEventListener?.('OMEGA_FX_MARKET_UPDATED', function (event) {
        const d = event && event.detail || {};
        updateFxReference({ provider: 'FRANKFURTER_V2', date: d.referenceRateDate, status: 'SIMULATION_MARKET_UPDATED' });
        const player = playerProfile();
        const playerCode = player && profileId(player);
        queuePanelRefresh(['accounts','currency','economicFx','centralBankFx'], playerCode);
      });
      g.addEventListener?.('OMEGA_FINANCE_STATE_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const profile = resolveProfile(detail.countryCode || detail.iso3 || detail.countryId);
        if (!profile) {
          unresolvedFinanceEventCount += 1;
          return;
        }
        invalidateBankingReadCaches(profile);
        reconcileKnownCountry(profile);
        const player = playerProfile();
        const sections = ['rankings','economic','centralBanks'];
        if (player && profileId(profile) === profileId(player))
          sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections, profileId(profile));
      });
      g.addEventListener?.('OMEGA_WORLD_BANK_LENDING_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const codes = [detail.countryCode, detail.iso3, detail.countryId,
          detail.borrowerCountryCode, detail.lenderCountryCode].filter(Boolean);
        const profilesToRefresh = Array.from(new Set(codes.map(code => resolveProfile(code))
          .filter(Boolean).map(profile => profileId(profile))));
        profilesToRefresh.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const player = playerProfile();
        const playerCode = player && profileId(player);
        const sections = ['institutions','bilateral'];
        if (profilesToRefresh.includes(playerCode)) sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections.concat(['rankings','economic','centralBanks']), profilesToRefresh);
      });
      // Assessment summaries describe the lending decision cache, not the 197-row
      // economic evidence board. Refresh the visible loan adviser; do not invalidate
      // the economic or central-bank country caches for this aggregate event.
      g.addEventListener?.('OMEGA_WORLD_BANK_ASSESSMENTS_UPDATED', function () {
        queuePanelRefresh(['loanPolicy','institutions']);
      });
      const onCountryMonetaryUpdate = function (event) {
        const detail = event && event.detail || {};
        const code = detail.countryCode || detail.iso3 || detail.countryId;
        const profile = code && resolveProfile(code);
        if (!profile) {
          queuePanelRefresh(['currency','centralBanks']);
          return;
        }
        invalidateBankingReadCaches(profile);
        queuePanelRefresh(['currency','loanPolicy','rankings','economic','centralBanks',
          'economicFx','centralBankFx'], profileId(profile));
      };
      g.addEventListener?.('OMEGA_MONETARY_POLICY_UPDATED', onCountryMonetaryUpdate);
      g.addEventListener?.('OMEGA_FX_INTERVENTION_SETTLED', onCountryMonetaryUpdate);
      const onCountryMacroUpdate = function (event) {
        const detail = event && event.detail || {};
        const values = Array.isArray(detail.updatedCountryCodes) ? detail.updatedCountryCodes
          : [detail.countryCode || detail.countryId || detail.playerCountryCode].filter(Boolean);
        const codes = Array.from(new Set(values.map(value => resolveProfile(value))
          .filter(Boolean).map(profile => profileId(profile))));
        if (!codes.length) return;
        codes.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const sections = ['rankings','economic','centralBanks','loanPolicy'];
        const player = playerProfile();
        if (player && codes.includes(profileId(player))) sections.push('accounts','ledger');
        queuePanelRefresh(sections, codes);
      };
      g.addEventListener?.('OMEGA_MACRO_STABILITY_STATE_UPDATED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_MACRO_STABILITY_TURN_PROCESSED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_FINANCE_RUNTIME_READY', function () { init().catch(() => {}); });
      g.addEventListener?.('OMEGA_READY', function () { init().catch(() => {}); });
      installObserver(); queueRender();
      dispatch('OMEGA_GOVERNMENT_BANKING_READY', diagnostics());
      return diagnostics();
    })();
    try { return await initPromise; } finally { if (!initialized) initPromise = null; }
  }
  const api = {
    VERSION, init, diagnostics, renderInternationalBankingPanel, accountSummary, resolveCountry: resolveProfile,
    getTransaction: transactionId => existingTransaction(transactionId),
    quoteTransfer, transfer: (input) => settleTransfer(input, false), convert,
    updateTradePolicy, setRiskProfile, riskScore,
    prepareTradeSettlement, commitTradeSettlement, cancelTradeSettlement,
    getReservedTreasuryUsd, reconcile: reconcileAll, processPendingTransfers,
    fundWorldBankLiquidity: transferWorldBankFunding,
    getCentralBanks, getCentralBank,
    getInstitutionOutstandingBalance,
    getCountryEconomicBoard:countryEconomicBoard,
    getCountryEconomicBoardPage,
    getInternationalBankingRankings,
    getCountryInbox,
    requestCountryLoan,respondToCountryLoanRequest,acceptCountryLoanOffer,counterCountryLoanOffer,repayCountryLoan,
    getCountryBilateralLoans,getCountryBilateralLoanQuote,processAutonomousBilateralLoanDecisions,processBilateralCountryLoanContracts,
    getCountryLoanPolicy,getDomesticBankingSystem,getDomesticBankingDirectory,getCurrentTurn:turn,
    routeFinancingRequest,
    processAutonomousLoanNeeds,
    getInstitutionOutstandingBalance,
    applyCentralBankPolicy, interveneCentralBank,
    getInstitutions:getInstitutionCatalog, getInstitutionNetwork,getInstitutionLoanQuote,
    requestInstitutionFinance, acceptInstitutionOffer, repayInstitutionFinance,
    processInstitutionContracts,
    getCountryAccount: countryValue => accountSummary(countryValue),
    getCountryPolicy: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? policySnapshot(p) : null;
    },
    getState: () => clone(bankingState(true)),
    getCountryBalances: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? accountSummary(p) : null;
    },
    getRiskReport: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? riskScore(p) : null;
    }
  };
  g.Omega = g.Omega || {};
  g.Omega.GovernmentBanking = api;
  g.OmegaGovernmentBanking = api;
  if (g.document) {
    g.addEventListener?.('load', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
    if (g.document.readyState === 'complete' || g.document.readyState === 'interactive')
      Promise.resolve().then(() => init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)));
    else g.document.addEventListener?.('DOMContentLoaded', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
  }
})(typeof window !== 'undefined' ? window : globalThis);
+lenderId;
      const receipt=obj(network.receiptsByInstitution[receiptKey])?network.receiptsByInstitution[receiptKey]:
        (network.receiptsByInstitution[receiptKey]={institutionId:lenderId,totalReceivedUsd:0,principalReceivedUsd:0,interestReceivedUsd:0,transactionCount:0});
      receipt.totalReceivedUsd=(num(receipt.totalReceivedUsd)||0)+amount;
      receipt.principalReceivedUsd=(num(receipt.principalReceivedUsd)||0)+principal;
      receipt.interestReceivedUsd=(num(receipt.interestReceivedUsd)||0)+interest;
      receipt.transactionCount=(num(receipt.transactionCount)||0)+1;
      receipt.lastSettlementId=settlement.settlementId;receipt.lastReceivedTurn=turn();
    }
    emitLedgerEvent('OMEGA_CENTRAL_BANK_INTERNATIONAL_LOAN_SETTLED',{settlementId:settlement.settlementId,
      transactionId,borrowerCountryCode:profileId(borrower),lenderType,lenderId,amountUsd:settlement.amountUsd,turn:turn()});
    return{ok:true,settlement:clone(settlement),settlementId:settlement.settlementId};
  }
  function getCentralBankClearingLedger(countryValue){
    const network=institutionNetwork(false)||{};
    const rows=Array.isArray(network.centralBankClearingLedger)?network.centralBankClearingLedger:[];
    const code=countryValue?profileId(resolveProfile(countryValue)||{countryCode:countryValue}):null;
    return clone(rows.filter(row=>!code||row.borrowerCountryCode===code||row.lenderCountryCode===code).slice(-200));
  }
  function getDomesticBankingSystem(countryValue){
    const identity=centralBankByCode.get(norm(countryValue));
    if(!identity)return null;
    const profile=resolveProfile(identity.countryCode),centralBank=getCentralBank(identity.countryCode);
    const policy=centralBank&&centralBank.policy||{};
    const policyRate=num(policy.annualPolicyRatePct)??num(policy.policyRatePct)??num(policy.interestRatePct)??5;
    const borrowerRisk=profile?riskScore(profile):{score:null};
    const riskPremium=clamp((num(borrowerRisk.score)??45)*0.025,0.5,3);
    const depositRatePct=Math.max(0,policyRate-1.5);
    const primeLendingRatePct=policyRate+2.5;
    const smallBusinessRatePct=policyRate+2.5+riskPremium;
    const householdCreditRatePct=policyRate+3.5+riskPremium;
    const netInterestSpreadPct=Math.round((primeLendingRatePct-depositRatePct)*100)/100;
    const spreadStatus=netInterestSpreadPct<3?'THIN':netInterestSpreadPct>5?'WIDE':'HEALTHY';
    return{countryCode:identity.countryCode,countryName:identity.countryName,currencyCode:centralBank&&centralBank.currencyCode||null,
      centralBank:centralBank,commercialBanks:[
        {bankId:identity.countryCode+'-PUBLIC-COMMERCIAL',name:identity.countryName+' Public Commercial Banking Network',
          ownership:'PUBLIC',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','SOVEREIGN_SECURITIES','SME_CREDIT']},
        {bankId:identity.countryCode+'-PRIVATE-COMMERCIAL',name:identity.countryName+' Private Commercial Banking Network',
          ownership:'PRIVATE',status:'SIMULATION_COUNTERPART',products:['DEPOSITS','PAYMENTS','HOUSEHOLD_CREDIT','BUSINESS_CREDIT']},
        {bankId:identity.countryCode+'-DEVELOPMENT',name:identity.countryName+' Development Finance Network',
          ownership:'DEVELOPMENT_FINANCE',status:'SIMULATION_COUNTERPART',products:['INFRASTRUCTURE','INDUSTRY','EXPORT_FINANCE']}
      ],
      modeledRates:{policyRatePct:policyRate,depositRatePct,primeLendingRatePct,smallBusinessRatePct,
        householdCreditRatePct,sovereignRiskPremiumPct:riskPremium},
      rateGuidance:{targetNetInterestSpreadMinPct:3,targetNetInterestSpreadMaxPct:5,
        netInterestSpreadPct,spreadStatus,
        depositRateAdvice:'Keep deposit returns competitive without consuming the full lending margin.',
        lendingRateAdvice:spreadStatus==='THIN'?'The modeled lending margin is thin; reduce funding costs or improve efficiency before expanding credit.':
          spreadStatus==='WIDE'?'The modeled margin is wide; excessive pricing can reduce demand and increase defaults.':
          'The policy-to-prime spread is within the target range of 3–5 percentage points.',
        guidanceSource:'OMEGA_GAME_POLICY_GUIDANCE_NOT_A_REAL_MARKET_QUOTE'},
      balanceSheet:{depositsUsd:null,loansUsd:null,capitalUsd:null,nplPct:null,
        status:'NO_VERIFIED_OPENING_COMMERCIAL_BANK_BALANCE_SHEET'},
      rateSource:'GAME_POLICY_PLUS_MODELED_SPREAD_NOT_A_REAL_BANK_QUOTE',
      balanceSheetSource:'UNAVAILABLE_NO_OPENING_BALANCE_INVENTED'};
  }
  function getDomesticBankingDirectory(){
    return centralBankRoster.map(row=>getDomesticBankingSystem(row.countryCode)).filter(Boolean);
  }
  function getCountryLoanPolicy(countryValue){
    const profile=resolveProfile(countryValue);
    if(!profile)return null;
    const macro=creditMacro(profile),risk=riskScore(profile),bank=getDomesticBankingSystem(profileId(profile));
    const debtToGdp=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const gdp=num(macro&&macro.gdpUsd),debt=num(macro&&macro.creditDebtUsd);
    const confidence=num(risk&&risk.dataConfidencePct)??0,evidence=num(risk&&risk.evidenceCount)??0,score=num(risk&&risk.score);
    const borrowerReasons=[];
    if(gdp===null||gdp<=0)borrowerReasons.push('GDP evidence is unavailable.');
    if(macro.creditDataComparable!==true||debt===null||debt<0)borrowerReasons.push('Comparable live or same-source, same-year public debt and GDP are unavailable.');
    if(confidence<45||evidence<2)borrowerReasons.push('Credit evidence is too incomplete for a safe sovereign borrowing limit.');
    if(debtToGdp!==null&&debtToGdp>=220)borrowerReasons.push('Debt-to-GDP is at or above the bilateral credit guardrail.');
    if(inflation!==null&&inflation>=55)borrowerReasons.push('Inflation stress is above the borrowing guardrail.');
    if(score!==null&&score>=82)borrowerReasons.push('Sovereign risk is above the lending network guardrail.');
    const borrowerEligible=borrowerReasons.length===0;
    const debtHeadroom=gdp!==null&&debt!==null?Math.max(0,gdp*2-debt):0;
    const borrowerMaximumUsd=borrowerEligible?Math.max(0,Math.min(gdp*0.015,debtHeadroom)):0;
    const termYears=score===null?5:(score<35?8:score<55?5:3);
    const rateRisk=score??50;
    const rateFloor=score===null?3:(rateRisk<35?3:rateRisk<50?4:rateRisk<65?5:6);
    const rateCeiling=score===null?7:(rateRisk<35?5:rateRisk<50?6:7);
    const indicativeRate=bilateralRateQuote(profile,profile,termYears);
    const liquidity=bilateralFinanceSnapshot(profile),lenderReasons=[];
    if(!liquidity.ok)lenderReasons.push('Treasury liquidity is unavailable.');
    else if(liquidity.availableToLendUsd<=0)lenderReasons.push('All Treasury cash is protected by reserves or pending payments.');
    if(score!==null&&score>=82)lenderReasons.push('The country risk score is too high to extend new credit.');
    if(debtToGdp!==null&&debtToGdp>=260)lenderReasons.push('The lender debt-to-GDP guardrail has been reached.');
    if(inflation!==null&&inflation>=60)lenderReasons.push('Inflation stress is too high for a new lending commitment.');
    const lenderEligible=lenderReasons.length===0&&liquidity.ok&&liquidity.availableToLendUsd>0;
    const maximumLendingUsd=lenderEligible?Math.max(0,liquidity.availableToLendUsd*0.35):0;
    const avoidBorrowing=!borrowerEligible||(debtToGdp!==null&&debtToGdp>=150)||
      (inflation!==null&&inflation>=20)||(score!==null&&score>=70);
    const avoidReasons=borrowerReasons.slice();
    if(debtToGdp!==null&&debtToGdp>=150)avoidReasons.push('Debt is high relative to GDP; prioritise revenue and refinancing before adding new liabilities.');
    if(inflation!==null&&inflation>=20)avoidReasons.push('High inflation may weaken the currency and raise the domestic cost of foreign-currency debt.');
    if(score!==null&&score>=70)avoidReasons.push('Elevated sovereign risk may make new borrowing expensive or difficult to refinance.');
    if(!avoidReasons.length)avoidReasons.push('Avoid borrowing for recurring operating losses or projects without a credible repayment source.');
    return{
      countryCode:profileId(profile),countryName:profile.name,
      characteristics:{gdpUsd:gdp,publicDebtUsd:num(macro&&macro.debtUsd),creditComparableDebtUsd:debt,
        debtToGdpPct:debtToGdp,inflationPct:inflation,gdpGrowthPct:num(macro&&macro.gdpGrowthPct),
        reservesUsd:num(macro&&macro.reservesUsd),reservesToGdpPct:num(macro&&macro.reservesToGdpPct),
        fiscalBalanceUsd:num(macro&&macro.fiscalBalanceUsd),fiscalBalanceToGdpPct:num(macro&&macro.fiscalBalanceToGdpPct),
        tradeBalanceUsd:num(macro&&macro.tradeBalanceUsd),population:num(macro&&macro.population),
        gdpPerCapitaUsd:num(macro&&macro.gdpPerCapitaUsd),currencyCode:currencyCode(profile)||null,
        dataConfidencePct:confidence,evidenceCount:evidence,creditDataComparable:macro.creditDataComparable===true,
        referenceStatus:macro.referenceStatus||'GAME_STATE_OR_PROFILE'},
      risk:{score,band:score===null?'UNKNOWN':score<35?'LOW':score<55?'MODERATE':score<70?'HIGH':'VERY_HIGH',
        confidence:risk&&risk.confidence||'LOW'},
      borrower:{eligible:borrowerEligible,maximumLoanUsd:borrowerMaximumUsd,recommendedTermYears:termYears,
        recommendedRateMinPct:rateFloor,recommendedRateMaxPct:rateCeiling,indicativeRatePct:indicativeRate,
        avoidNewBorrowing:avoidBorrowing,reasons:borrowerReasons,
        whenToBorrow:'Borrow for productive infrastructure, power, transport, exports, food security or a temporary balance-of-payments shock only when the project or fiscal plan can repay principal and interest.',
        whenToAvoid:avoidReasons},
      lender:{eligible:lenderEligible,treasuryUsd:liquidity.cashUsd??null,
        protectedReserveUsd:liquidity.protectedReserveUsd??null,reservedPaymentsUsd:liquidity.reservedUsd??null,
        availableToLendUsd:liquidity.availableToLendUsd??null,maximumLendingUsd,
        reasons:lenderReasons,
        whenToLend:lenderEligible?'Lend only the cash remaining after reserves and payment holds. Protect domestic payroll, essential imports and debt service.':
          'Avoid new lending until Treasury liquidity, debt burden, inflation or credit evidence improves.',
        whenToAvoid:'Do not lend funds needed for domestic payroll, essential imports, debt service or statutory reserves; decline weak or sanctioned counterparties.'},
      bank:bank?{policyRatePct:bank.modeledRates.policyRatePct,depositRatePct:bank.modeledRates.depositRatePct,
        primeLendingRatePct:bank.modeledRates.primeLendingRatePct,smallBusinessRatePct:bank.modeledRates.smallBusinessRatePct,
        householdCreditRatePct:bank.modeledRates.householdCreditRatePct,
        targetNetInterestSpreadMinPct:bank.rateGuidance.targetNetInterestSpreadMinPct,
        targetNetInterestSpreadMaxPct:bank.rateGuidance.targetNetInterestSpreadMaxPct,
        netInterestSpreadPct:bank.rateGuidance.netInterestSpreadPct,spreadStatus:bank.rateGuidance.spreadStatus,
        depositRateAdvice:bank.rateGuidance.depositRateAdvice,lendingRateAdvice:bank.rateGuidance.lendingRateAdvice,
        balanceSheetStatus:bank.balanceSheet.status}:null,
      negotiation:{npcRateMinPct:3,npcRateMaxPct:7,playerNegotiationMinPct:2,
        playerNegotiationMaxPct:18,playerOnly:true,npcTermsAreDeterministic:true},
      policyBasis:'OMEGA_GAMEPLAY_RISK_AND_LIQUIDITY_RULES_NOT_OFFICIAL_SOVEREIGN_CREDIT_RATINGS'
    };
  }
  function npcLoanNeedScore(facts) {
    if(!facts||!facts.economicDataAvailable||num(facts.dataConfidencePct)===null||facts.dataConfidencePct<45)return null;
    let score=0,evidence=0;
    if(num(facts.fiscalBalanceToGdpPct)!==null){score+=facts.fiscalBalanceToGdpPct<=-5?35:facts.fiscalBalanceToGdpPct<=-2?24:facts.fiscalBalanceToGdpPct<0?12:0;evidence++;}
    if(num(facts.reservesToGdpPct)!==null){score+=facts.reservesToGdpPct<5?30:facts.reservesToGdpPct<10?22:facts.reservesToGdpPct<20?12:0;evidence++;}
    if(num(facts.gdpGrowthPct)!==null){score+=facts.gdpGrowthPct<0?24:facts.gdpGrowthPct<2?16:facts.gdpGrowthPct<3?8:0;evidence++;}
    if(num(facts.debtToGdpPct)!==null){score+=facts.debtToGdpPct>180?18:facts.debtToGdpPct>120?12:0;evidence++;}
    if(num(facts.inflationPct)!==null){score+=facts.inflationPct>20?18:facts.inflationPct>10?10:0;evidence++;}
    return evidence>=3?score:null;
  }
  function processAutonomousLoanNeeds(event) {
    if(centralBankRoster.length!==197)return{ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',processed:0};
    const network=institutionNetwork(true);
    const currentTurnValue=num(event&&event.detail&&event.detail.simulationTurn)
      ??num(event&&event.detail&&event.detail.turn)??turn();
    if(currentTurnValue%5!==0||currentTurnValue===network.lastNpcScanTurn)return{ok:true,skipped:true,processed:0};
    network.lastNpcScanTurn=currentTurnValue;
    const wb=worldBankApi();if(!wb||typeof wb.getCountryFacts!=='function')return{ok:false,code:'IB_REFERENCE_ENGINE_UNAVAILABLE',processed:0};
    const playerCode=playerProfile()&&profileId(playerProfile());
    let processed=0,created=0;
    const batch=Math.min(12,centralBankRoster.length);
    for(let count=0;count<batch;count++){
      const index=network.npcRosterCursor%centralBankRoster.length;
      network.npcRosterCursor=(index+1)%centralBankRoster.length;
      const identity=centralBankRoster[index];
      if(!identity||identity.countryCode===playerCode)continue;
      const last=num(network.lastNpcRequestTurnByCountry[identity.countryCode]);
      if(last!==null&&currentTurnValue-last<120)continue;
      const facts=wb.getCountryFacts(identity.countryCode);
      const needScore=npcLoanNeedScore(facts);
      processed++;
      if(needScore===null||needScore<35)continue;
      const gdp=num(facts.gdpUsd),reserves=num(facts.reservesUsd);
      const estimate=gdp!==null&&gdp>0?Math.min(gdp*0.003,reserves!==null&&reserves>0?reserves*0.02:gdp*0.001):0;
      if(estimate<=0)continue;
      const requestId='NPC-IB-'+identity.countryCode+'-'+currentTurnValue;
      const application={
        requestId,institutionId:'IB_NETWORK',institutionName:'International Banking Network',
        programId:'AUTONOMOUS_STABILISATION',programLabel:'Autonomous sovereign financing need',
        countryCode:identity.countryCode,countryName:identity.countryName,
        amountUsd:Math.round(estimate*100)/100,status:'NPC_NEED_ROUTED',
        needScore,assessment:clone(facts),decisionReason:'Autonomous country policy detected a financing gap from published and current economic indicators.',
        createdTurn:currentTurnValue,lastUpdatedTurn:currentTurnValue,source:'NPC_AUTONOMOUS_LOAN_NEED'
      };
      network.applications.push(application);
      network.lastNpcRequestTurnByCountry[identity.countryCode]=currentTurnValue;
      routeFinancingRequest({
        requestId,countryCode:identity.countryCode,amountUsd:application.amountUsd,
        institutionId:'IB_NETWORK',institutionName:application.institutionName,
        purpose:'autonomous-stabilisation',source:'NPC_AUTONOMOUS_LOAN_NEED',excludePlayer:true
      });
      if(!network.lastBilateralRequestTurnByCountry)network.lastBilateralRequestTurnByCountry={};
      const lastBilateral=num(network.lastBilateralRequestTurnByCountry[identity.countryCode]);
      if(lastBilateral===null||currentTurnValue-lastBilateral>=120){
        const donors=getInternationalBankingRankings().topDonors||[];
        for(const donor of donors){
          const lender=resolveProfile(donor.countryCode);
          if(!lender||profileId(lender)===identity.countryCode)continue;
          const bilateral=createBilateralCountryLoanRequest(resolveProfile(identity.countryCode),lender,
            application.amountUsd,'autonomous-stabilisation','NPC_AUTONOMOUS_COUNTRY_LOAN',
            'NPC-CBL-'+identity.countryCode+'-'+profileId(lender)+'-'+currentTurnValue);
          if(bilateral&&bilateral.ok){network.lastBilateralRequestTurnByCountry[identity.countryCode]=currentTurnValue;break;}
        }
      }
      created++;
    }
    network.applications=network.applications.slice(-512);
    if(created)emitLedgerEvent('OMEGA_IB_NPC_LOAN_NEEDS_ROUTED',{
      turn:currentTurnValue,created,playerNotifications:0
    });
    return{ok:true,turn:currentTurnValue,processed,created,playerNotifications:0};
  }

  function institutionAssessment(profile, definition) {
    const macro = creditMacro(profile);
    const risk = riskScore(profile);
    const network = institutionNetwork(false) || { contracts:[] };
    const capacity = num(definition.simulationCapacityUsd)||0;
    const exposure = institutionExposure(definition.id,network);
    const available = Math.max(0,capacity-exposure);
    const gdp = num(macro.gdpUsd), debt = num(macro.creditDebtUsd);
    const reasons = [];
    if (gdp===null||gdp<=0) reasons.push('GDP data unavailable from current country indicators and published reference data');
    if (macro.creditDataComparable!==true||debt===null||debt<0)
      reasons.push('Public debt and GDP observations do not share a comparable live-state or same-source, same-year basis');
    if (risk.evidenceCount<2||risk.dataConfidencePct<45) reasons.push('Insufficient macroeconomic observations or low source confidence');
    if (num(macro.debtToGdpPct)!==null&&macro.debtToGdpPct>=250) reasons.push('Debt-to-GDP exceeds the lending guardrail');
    if (num(macro.inflationPct)!==null&&macro.inflationPct>=60) reasons.push('Inflation stress is above the facility guardrail');
    if (risk.score>=80) reasons.push('Country risk score is above the facility limit');
    const debtHeadroom = gdp!==null&&debt!==null?Math.max(0,gdp*2.5-debt):0;
    const countryLimit = gdp!==null?Math.max(0,gdp*Math.max(0,num(definition.maxLoanPctGdp)||0)/100):0;
    const transactionLimit = gdp!==null?gdp*0.05:0;
    const maximumLoanUsd = reasons.length?0:Math.max(0,Math.min(countryLimit,transactionLimit,debtHeadroom,available));
    return {
      eligible:maximumLoanUsd>0, decision:maximumLoanUsd>0?'ELIGIBLE':'REJECTED',
      countryCode:profileId(profile), countryName:profile.name, institutionId:definition.id,
      riskScore:Math.round(risk.score*10)/10, riskConfidence:risk.confidence, evidenceCount:risk.evidenceCount,
      dataConfidencePct:risk.dataConfidencePct,referenceDataAvailable:!!macro.referenceDataAvailable,
      referenceStatus:macro.referenceStatus||'UNAVAILABLE',
      gdpUsd:gdp, debtUsd:debt, debtToGdpPct:num(macro.debtToGdpPct),
      inflationPct:num(macro.inflationPct), reservesUsd:num(macro.reservesUsd),
      institutionCapacityUsd:capacity, institutionExposureUsd:exposure,
      availableFacilityUsd:available, debtHeadroomUsd:debtHeadroom,
      maximumLoanUsd:Math.round(maximumLoanUsd*100)/100, reasons
    };
  }
  function institutionRateQuote(profile,definition,program,termYears){
    const id=String(definition&&definition.id||'').toUpperCase();
    const programId=String(program&&program.id||'').toUpperCase();
    const macro=creditMacro(profile),risk=riskScore(profile);
    const debtPct=num(macro&&macro.debtToGdpPct),inflation=num(macro&&macro.inflationPct);
    const riskScoreValue=clamp(num(risk&&risk.score)??50,0,100);
    const durationPremium=Math.max(0,(num(termYears)||5)-5)*0.06;
    const riskPremium=riskScoreValue*0.035+
      (debtPct===null?0.5:Math.max(0,debtPct-50)*0.008)+
      (inflation===null?0.5:Math.max(0,inflation-5)*0.025);
    if(id==='IMF'&&programId==='PRGT_CONCESSIONAL'){
      const population=num(macro&&macro.population);
      const gdp=num(macro&&macro.gdpUsd);
      const perCapita=num(macro&&macro.gdpPerCapitaUsd)??(gdp!==null&&population>0?gdp/population:null);
      if(perCapita===null)return{ratePct:null,basis:'IMF_PRGT_INCOME_TIER_UNAVAILABLE',eligible:false};
      const sdrRatePct=3.292;
      const tier=perCapita<=1500?'TIER_1_ZERO_RATE':
        ((riskScoreValue>=55||(debtPct!==null&&debtPct>=80))?'TIER_2B_40_PERCENT_SDR':'TIER_2A_70_PERCENT_SDR');
      const ratePct=tier==='TIER_1_ZERO_RATE'?0:tier==='TIER_2B_40_PERCENT_SDR'
        ?sdrRatePct*0.40:sdrRatePct*0.70;
      return{ratePct:Math.round(ratePct*1000)/1000,basis:'SIMULATED_IMF_PRGT_TIERED_SDR_RATE',
        sdrReferenceRatePct:sdrRatePct,concessionalTier:tier,eligible:true};
    }
    let base=4.75,basis='OMEGA_INSTITUTIONAL_FUNDING_COST_MODEL';
    if(id==='IMF'){base=3.892;basis='IMF_GRA_SDR_REFERENCE_PLUS_60_BPS_MARGIN_2026-12-16';}
    else if(id==='ADB'){base=6.40;basis='ADB_USD_POOL_BASED_OCR_REFERENCE_2026_H2';}
    else if(id==='EU'){base=4.60;basis='EU_MACRO_FINANCIAL_COST_OF_FUNDS_MODEL';}
    else if(id==='EIB'){base=4.90;basis='EIB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='AFDB'){base=5.10;basis='AFDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='IDB'){base=5.00;basis='IDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='EBRD'){base=5.60;basis='EBRD_TRANSITION_FUNDING_COST_MODEL';}
    else if(id==='ISDB'){base=4.80;basis='ISDB_DEVELOPMENT_FINANCE_MODEL';}
    else if(id==='AIIB'){base=5.15;basis='AIIB_INFRASTRUCTURE_FUNDING_COST_MODEL';}
    else if(id==='NDB'){base=5.40;basis='NDB_DEVELOPMENT_FUNDING_COST_MODEL';}
    else if(id==='CDB_CARIBBEAN'){base=5.10;basis='CDB_REGIONAL_FUNDING_COST_MODEL';}
    const ratePct=clamp(base+riskPremium+durationPremium,base,18);
    return{ratePct:Math.round(ratePct*100)/100,basis,baseRatePct:base,
      sovereignRiskPremiumPct:Math.round(riskPremium*100)/100,durationPremiumPct:Math.round(durationPremium*100)/100,
      serviceFeePct:id==='IMF'?0.5:0};
  }
  function getInstitutionLoanQuote(countryValue,institutionId,programId,termYears){
    const profile=resolveProfile(countryValue||playerProfile());
    if(!profile)return{ok:false,code:'COUNTRY_NOT_FOUND'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===String(institutionId||'').trim().toUpperCase());
    if(!definition)return{ok:false,code:'INSTITUTION_NOT_FOUND'};
    const program=definition.programs.find(row=>row.id===String(programId||'').trim().toUpperCase())
      ||definition.programs[0];
    if(!program)return{ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const term=num(termYears)??definition.defaultTermYears;
    if(!Number.isInteger(term)||term<1||term>definition.maximumTermYears)
      return{ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    const assessment=institutionAssessment(profile,definition);
    const rateQuote=institutionRateQuote(profile,definition,program,term);
    const rate=num(rateQuote&&rateQuote.ratePct);
    return{ok:rate!==null&&rateQuote.eligible!==false,eligible:assessment.eligible&&rate!==null&&rateQuote.eligible!==false,
      institutionId:definition.id,institutionName:definition.name,programId:program.id,programLabel:program.label,
      amountLimitUsd:assessment.maximumLoanUsd,availableFacilityUsd:assessment.availableFacilityUsd,
      assessment:clone(assessment),rateQuote:clone(rateQuote),annualInterestRatePct:rate,
      minimumRatePct:rate,maximumRatePct:18,termYears:term,
      graceYears:Math.min(definition.defaultGraceYears,Math.max(0,term-1))};
  }
  function requestInstitutionFinance(input) {
    input = obj(input)?input:{};
    if (!initialized) return {ok:false,code:'GOVERNMENT_BANKING_NOT_READY'};
    const player=playerProfile(), profile=resolveProfile(input.countryId||input.countryCode)||player;
    if (!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION',message:'Only the active player country can apply for a financing facility.'};
    const institutionId=String(input.institutionId||'').trim().toUpperCase();
    const definition=INSTITUTION_CATALOG.find(row=>row.id===institutionId);
    if (!definition) return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    if (centralBankRoster.length!==197)
      return {ok:false,code:'IB_COUNTRY_ROSTER_UNAVAILABLE',message:'The canonical 197-country Banking registry is not ready. The application was not submitted or routed.'};
    if (definition.usesExistingEngine) {
      const wb=g.OmegaWorldBankLending||g.Omega&&g.Omega.WorldBankLending;
      return wb&&typeof wb.requestLoan==='function'
        ? wb.requestLoan({countryId:profile.countryCode||profile.iso3,amountUsd:num(input.amountUsd),purpose:'infrastructure'})
        : {ok:false,code:'WORLD_BANK_RUNTIME_UNAVAILABLE'};
    }
    const programId=String(input.programId||'').trim().toUpperCase();
    const program=definition.programs.find(row=>row.id===programId);
    if (!program) return {ok:false,code:'INSTITUTION_PROGRAM_INVALID'};
    const amount=num(input.amountUsd);
    if (amount===null||amount<=0) return {ok:false,code:'INSTITUTION_AMOUNT_INVALID'};
    const network=institutionNetwork(true), bank=bankingState(true);
    const sequence=Number(network.nextSequence||1);
    const requestId=String(input.requestId||('IFN-'+profileId(profile)+'-'+turn()+'-'+sequence)).trim().slice(0,120);
    const termYears=num(input.termYears)??definition.defaultTermYears;
    const rateQuote=institutionRateQuote(profile,definition,program,termYears);
    if(!rateQuote||rateQuote.ratePct===null||rateQuote.eligible===false)return{ok:false,code:'INSTITUTION_PROGRAM_CREDIT_TIER_UNAVAILABLE',rateQuote:clone(rateQuote)};
    const minimumRatePct=num(rateQuote.ratePct);
    const annualRatePct=num(input.annualInterestRatePct)??minimumRatePct;
    const graceYears=num(input.graceYears)??definition.defaultGraceYears;
    const fingerprint=JSON.stringify({countryCode:profileId(profile),institutionId,programId,amountUsd:Math.round(amount*100)/100,
      termYears,annualRatePct,graceYears});
    const prior=network.idempotency[requestId];
    if (prior) {
      if (prior.fingerprint!==fingerprint) return {ok:false,code:'INSTITUTION_IDEMPOTENCY_CONFLICT'};
      const existing=network.applications.find(row=>row.requestId===prior.requestId);
      return existing?{ok:true,duplicate:true,application:clone(existing)}:{ok:false,code:'INSTITUTION_APPLICATION_REFERENCE_MISSING'};
    }
    if (!Number.isInteger(termYears)||termYears<1||termYears>definition.maximumTermYears)
      return {ok:false,code:'INSTITUTION_TERM_OUT_OF_RANGE',maximumTermYears:definition.maximumTermYears};
    if (annualRatePct===null||annualRatePct<0||annualRatePct>18)
      return {ok:false,code:'INSTITUTION_RATE_OUT_OF_RANGE'};
    if (annualRatePct+0.001<minimumRatePct)
      return {ok:false,code:'INSTITUTION_RATE_BELOW_FUNDING_AND_RISK_FLOOR',minimumRatePct,
        rateQuote:clone(rateQuote),message:'The requested rate is below this institution programme cost and borrower risk floor.'};
    if (!Number.isInteger(graceYears)||graceYears<0||graceYears>Math.min(5,termYears-1))
      return {ok:false,code:'INSTITUTION_GRACE_PERIOD_OUT_OF_RANGE'};
    const assessment=institutionAssessment(profile,definition);
    const status=assessment.eligible&&amount<=assessment.maximumLoanUsd+0.01
      ? 'APPROVED_PENDING_ACCEPTANCE' : 'REJECTED';
    const application={
      requestId,institutionId,institutionName:definition.name,programId,programLabel:program.label,
      countryCode:profileId(profile),countryName:profile.name,amountUsd:Math.round(amount*100)/100,
      annualInterestRatePct:annualRatePct,rateQuote:clone(rateQuote),termYears,graceYears,status,assessment:clone(assessment),
      decisionReason:status==='REJECTED'
        ? (assessment.reasons.length?assessment.reasons.join('; '):'Requested amount exceeds the approved facility limit.')
        : 'The credit review approved an offer. The borrower must accept before funds enter Treasury.',
      createdTurn:turn(),expiresTurn:turn()+30,lastUpdatedTurn:turn(),
      source:'OMEGA_UNIFIED_INSTITUTION_NETWORK'
    };
    const routing=routeFinancingRequest({
      requestId,countryCode:profileId(profile),amountUsd:application.amountUsd,
      institutionId,institutionName:definition.name,purpose:program.purpose||programId,
      source:'PLAYER_INSTITUTION_FINANCING_APPLICATION'
    });
    application.routedToCountryCount=routing.recipientCount||0;
    network.applications.push(application);
    network.applications=network.applications.slice(-512);
    network.idempotency[requestId]={fingerprint,requestId};
    network.nextSequence=sequence+1;
    bank.nextSequence=Math.max(Number(bank.nextSequence||1),sequence+1);
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_APPLICATION_REVIEWED',{
      requestId,institutionId,countryCode:profileId(profile),status,amountUsd:application.amountUsd,
      maximumLoanUsd:assessment.maximumLoanUsd,decisionReason:application.decisionReason
    });
    return {ok:status==='APPROVED_PENDING_ACCEPTANCE',code:status==='APPROVED_PENDING_ACCEPTANCE'?'INSTITUTION_OFFER_READY':'INSTITUTION_APPLICATION_REJECTED',
      application:clone(application),message:application.decisionReason};
  }
  function acceptInstitutionOffer(input) {
    input=obj(input)?input:{};
    const requestId=String(input.requestId||'').trim();
    if(!requestId)return {ok:false,code:'INSTITUTION_REQUEST_ID_REQUIRED'};
    const network=institutionNetwork(true);
    const application=network.applications.find(row=>row.requestId===requestId);
    if(!application)return {ok:false,code:'INSTITUTION_APPLICATION_NOT_FOUND'};
    const player=playerProfile(), profile=resolveProfile(application.countryCode);
    if(!player||!profile||profileId(player)!==profileId(profile))
      return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(application.status==='APPROVED_AND_DISBURSED'){
      const existing=network.contracts.find(row=>row.applicationId===requestId);
      return existing?{ok:true,duplicate:true,contract:clone(existing)}:{ok:false,code:'INSTITUTION_CONTRACT_REFERENCE_MISSING'};
    }
    if(application.status!=='APPROVED_PENDING_ACCEPTANCE')return {ok:false,code:'INSTITUTION_OFFER_NOT_ACCEPTABLE'};
    if(turn()>application.expiresTurn)return {ok:false,code:'INSTITUTION_OFFER_EXPIRED'};
    const definition=INSTITUTION_CATALOG.find(row=>row.id===application.institutionId);
    if(!definition)return {ok:false,code:'INSTITUTION_NOT_FOUND'};
    const assessment=institutionAssessment(profile,definition);
    if(!assessment.eligible||application.amountUsd>assessment.maximumLoanUsd+0.01)
      return {ok:false,code:'INSTITUTION_OFFER_NO_LONGER_ELIGIBLE',assessment:clone(assessment)};
    if(!finance||typeof finance.applyAction!=='function')return {ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    const transactionId='IFN-DISBURSE-'+requestId;
    const posted=finance.applyAction({
      type:'borrow',countryId:profile.countryCode||profile.iso3,amountUsd:application.amountUsd,
      transactionId,description:'OMEGA_INSTITUTIONAL_LOAN:'+application.institutionId+':'+application.programId
    });
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'FINANCE_BORROW_REJECTED',financeResult:clone(posted||null)};
    const contractId='IFC-'+profileId(profile)+'-'+turn()+'-'+String(network.nextSequence++);
    const contract={
      contractId,applicationId:requestId,institutionId:application.institutionId,
      institutionName:application.institutionName,programId:application.programId,programLabel:application.programLabel,
      countryCode:profileId(profile),countryName:profile.name,
      originalPrincipalUsd:application.amountUsd,outstandingPrincipalUsd:application.amountUsd,
      accruedInterestUsd:0,annualInterestRatePct:application.annualInterestRatePct,
      termYears:application.termYears,graceYears:application.graceYears,ageYears:0,
      issuedTurn:turn(),lastAccruedTurn:turn(),arrearsUsd:0,daysPastDue:0,
      status:'ACTIVE',settlementCurrencyCode:USD,source:'OMEGA_UNIFIED_INSTITUTION_NETWORK',
      totalPrincipalPaidUsd:0,totalInterestPaidUsd:0
    };
    network.contracts.push(contract);
    network.contracts=network.contracts.slice(-1024);
    application.status='APPROVED_AND_DISBURSED';
    application.contractId=contractId;
    application.disbursedTurn=turn();
    application.lastUpdatedTurn=turn();
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_DISBURSED',{
      contractId,requestId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:contract.originalPrincipalUsd,currencyCode:USD,financeTransactionId:posted.transactionId||transactionId
    });
    return {ok:true,code:'INSTITUTION_FINANCE_DISBURSED',contract:clone(contract),financeResult:clone(posted)};
  }
  function annualInstallment(principal,ratePct,years) {
    const p=Math.max(0,num(principal)||0),r=Math.max(0,num(ratePct)||0)/100,n=Math.max(1/365,num(years)||1);
    if(p<=0)return 0;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function monthlyInstallment(principal,ratePct,months) {
    const p=Math.max(0,num(principal)||0),annual=Math.max(0,num(ratePct)||0)/100,n=Math.max(1,Math.floor(num(months)||1));
    if(p<=0)return 0;
    const r=Math.pow(1+annual,1/12)-1;
    if(r<=0.0000001)return p/n;
    const denominator=1-Math.pow(1+r,-n);
    return denominator>0?p*r/denominator:p/n;
  }
  function repayInstitutionFinance(input) {
    input=obj(input)?input:{};
    const contractId=String(input.contractId||'').trim();
    const network=institutionNetwork(true);
    const contract=network.contracts.find(row=>row.contractId===contractId);
    if(!contract)return {ok:false,code:'INSTITUTION_CONTRACT_NOT_FOUND'};
    const player=playerProfile();
    if(!player||profileId(player)!==contract.countryCode)return {ok:false,code:'PLAYER_COUNTRY_SCOPE_VIOLATION'};
    if(['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))return {ok:false,code:'INSTITUTION_CONTRACT_CLOSED'};
    const amount=num(input.amountUsd);
    if(amount===null||amount<=0)return {ok:false,code:'INSTITUTION_REPAYMENT_AMOUNT_INVALID'};
    const owed=Math.max(0,contract.outstandingPrincipalUsd)+Math.max(0,contract.accruedInterestUsd);
    const payment=Math.min(amount,owed);
    if(payment<=0.01)return {ok:false,code:'INSTITUTION_NO_OUTSTANDING_BALANCE'};
    const interestPaid=Math.min(Math.max(0,contract.accruedInterestUsd),payment);
    const principalPaid=Math.min(Math.max(0,contract.outstandingPrincipalUsd),Math.max(0,payment-interestPaid));
    const requestSequence=network.nextSequence++;
    const transactionId=String(input.transactionId||('IFN-REPAY-'+contractId+'-'+turn()+'-'+requestSequence)).slice(0,160);
    const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
      type:'institution-debt-service',countryId:contract.countryCode,amountUsd:payment,
      principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
      authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId,
      transactionId,description:'Scheduled/manual payment to '+contract.institutionName
    }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
    if(!posted||posted.ok!==true)return {ok:false,code:posted&&posted.code||'INSTITUTION_REPAYMENT_FAILED',financeResult:clone(posted||null)};
    contract.outstandingPrincipalUsd=Math.max(0,contract.outstandingPrincipalUsd-principalPaid);
    contract.accruedInterestUsd=Math.max(0,contract.accruedInterestUsd-interestPaid);
    contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
    contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
    contract.lastServiceTurn=turn();
    if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
      contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.arrearsUsd=0;contract.daysPastDue=0;
      contract.repaidTurn=turn();
    }else if(contract.arrearsUsd<=0.01)contract.status='ACTIVE';
    emitLedgerEvent('OMEGA_INSTITUTION_FINANCE_REPAYMENT_POSTED',{
      contractId,institutionId:contract.institutionId,countryCode:contract.countryCode,
      amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid
    });
    return {ok:true,code:'INSTITUTION_REPAYMENT_POSTED',contract:clone(contract),financeResult:clone(posted)};
  }
  function processInstitutionContracts(event) {
    const network=institutionNetwork(true),detail=event&&event.detail||{};
    const currentTurnValue=num(detail.simulationTurn)??num(detail.turn)??num(detail.payload&&detail.payload.turn)??turn();
    if(num(network.lastProcessedTurn)!==null&&currentTurnValue<=network.lastProcessedTurn)
      return{ok:true,cached:true,turn:currentTurnValue,processed:0};
    const elapsedMs=Math.max(0,num(detail.stepDurationMs)??num(detail.durationMs)??DAY_MS);
    const years=elapsedMs/YEAR_MS;
    if(years<=0){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    const player=playerProfile();
    if(!player){network.lastProcessedTurn=currentTurnValue;return{ok:true,turn:currentTurnValue,processed:0};}
    let processed=0,paidUsd=0,interestAccruedUsd=0,failures=0;
    for(const contract of network.contracts){
      if(!contract||contract.countryCode!==profileId(player)||['REPAID','CANCELLED'].includes(String(contract.status||'').toUpperCase()))continue;
      if(num(contract.lastAccruedTurn)!==null&&currentTurnValue<=contract.lastAccruedTurn)continue;
      const principal=Math.max(0,num(contract.outstandingPrincipalUsd)||0);
      const priorInterest=Math.max(0,num(contract.accruedInterestUsd)||0);
      const unsynced=Math.max(0,num(contract.unsyncedInterestUsd)||0);
      const ratePct=Math.max(0,num(contract.annualInterestRatePct)||0);
      const interest=(principal+priorInterest)*(Math.pow(1+ratePct/100,years)-1);
      const interestToPost=unsynced+interest;
      const nextInterest=priorInterest+interestToPost;
      const age=Math.max(0,num(contract.ageYears)||0)+years;
      const term=Math.max(1/365,num(contract.termYears)||1);
      const remaining=Math.max(1/365,term-age);
      let due=age<=Math.max(0,num(contract.graceYears)||0)
        ?Math.max(0,num(contract.arrearsUsd)||0)
        :annualInstallment(principal+nextInterest,ratePct,remaining)*years+Math.max(0,num(contract.arrearsUsd)||0);
      if(age>=term)due=principal+nextInterest+Math.max(0,num(contract.arrearsUsd)||0);
      due=Math.max(0,Math.min(principal+nextInterest,due));
      if(interestToPost>0.000001){
        const accrual=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-interest-accrual',countryId:contract.countryCode,amountUsd:interestToPost,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-INT-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Accrued institutional interest to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!accrual||accrual.ok!==true){
          contract.unsyncedInterestUsd=interestToPost;
          contract.status='RECONCILIATION_REQUIRED';
          contract.lastServiceError=accrual&&accrual.code||'INSTITUTION_INTEREST_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;
          failures++;processed++;continue;
        }
      }
      contract.accruedInterestUsd=nextInterest;
      contract.unsyncedInterestUsd=0;
      interestAccruedUsd+=interest;
      let cash=null,reserveFloor=0;
      try{
        const fm=finance&&typeof finance.getFinanceState==='function'?finance.getFinanceState(contract.countryCode):null;
        cash=num(fm&&fm.treasuryBalanceUsd)??num(fm&&fm.available);
        reserveFloor=Math.max(0,num(fm&&fm.nationalReserve&&fm.nationalReserve.balanceUsd)||0);
      }catch(_){}
      const availableCash=cash===null?0:Math.max(0,cash-reserveFloor);
      const payment=Math.min(due,availableCash);
      let principalPaid=0,interestPaid=0;
      if(payment>0.01){
        interestPaid=Math.min(nextInterest,payment);
        principalPaid=Math.min(principal,Math.max(0,payment-interestPaid));
        const posted=finance&&typeof finance.applyAction==='function'?finance.applyAction({
          type:'institution-debt-service',countryId:contract.countryCode,
          amountUsd:payment,principalPaidUsd:principalPaid,interestPaidUsd:interestPaid,
          authorization:'OMEGA_GOVERNMENT_BANKING',institutionId:contract.institutionId,contractId:contract.contractId,
          transactionId:'IFN-SERVICE-'+contract.contractId+'-TURN-'+currentTurnValue,
          description:'Automatic scheduled debt service to '+contract.institutionName
        }):{ok:false,code:'FINANCE_RUNTIME_UNAVAILABLE'};
        if(!posted||posted.ok!==true){
          contract.status='RECONCILIATION_REQUIRED';contract.lastServiceError=posted&&posted.code||'FINANCE_POST_FAILED';
          contract.lastAccruedTurn=currentTurnValue;contract.ageYears=age;failures++;processed++;continue;
        }
        contract.totalPrincipalPaidUsd=(num(contract.totalPrincipalPaidUsd)||0)+principalPaid;
        contract.totalInterestPaidUsd=(num(contract.totalInterestPaidUsd)||0)+interestPaid;
        contract.outstandingPrincipalUsd=Math.max(0,principal-principalPaid);
        contract.accruedInterestUsd=Math.max(0,nextInterest-interestPaid);
        contract.arrearsUsd=Math.max(0,due-payment);
        paidUsd+=payment;
      }else{
        contract.arrearsUsd=Math.max(0,due-payment);
      }
      contract.ageYears=age;
      contract.lastAccruedTurn=currentTurnValue;
      contract.lastServiceTurn=payment>0.01?currentTurnValue:contract.lastServiceTurn;
      if(contract.arrearsUsd>0.01){
        contract.daysPastDue=Math.max(0,num(contract.daysPastDue)||0)+elapsedMs/DAY_MS;
        contract.status=contract.daysPastDue>=180?'DEFAULTED':'ARREARS';
      }else if(contract.outstandingPrincipalUsd<=0.01&&contract.accruedInterestUsd<=0.01){
        contract.outstandingPrincipalUsd=0;contract.accruedInterestUsd=0;contract.status='REPAID';contract.repaidTurn=currentTurnValue;
        contract.daysPastDue=0;
      }else{contract.status='ACTIVE';contract.daysPastDue=0;}
      processed++;
    }
    network.lastProcessedTurn=currentTurnValue;
    if(processed||failures)emitLedgerEvent('OMEGA_INSTITUTION_NETWORK_TURN_PROCESSED',{
      turn:currentTurnValue,processed,failures,paidUsd:Math.round(paidUsd*100)/100,
      interestAccruedUsd:Math.round(interestAccruedUsd*100)/100
    });
    return{ok:failures===0,turn:currentTurnValue,processed,failures,
      repaymentsUsd:Math.round(paidUsd*100)/100,interestAccruedUsd:Math.round(interestAccruedUsd*100)/100};
  }
    function getInstitutionOutstandingBalance(countryValue) {
    const profile=resolveProfile(countryValue),code=profile?profileId(profile):norm(countryValue);
    const network=institutionNetwork(false)||{contracts:[],bilateralContracts:[]};
    const institutionBalance=(network.contracts||[]).filter(row=>row&&row.countryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0)+Math.max(0,num(row.unsyncedInterestUsd)||0),0);
    const bilateralBalance=(network.bilateralContracts||[]).filter(row=>row&&row.borrowerCountryCode===code&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()))
      .reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0),0);
    // Finance's general sovereign policy rate must exclude both institutional and bilateral
    // contract balances; each contract runtime accrues its own negotiated interest exactly once.
    return institutionBalance+bilateralBalance;
  }
  function getInstitutionNetwork() {
    const network=institutionNetwork(false)||{applications:[],contracts:[]};
    const playerCode=playerProfile()&&profileId(playerProfile());
    const playerApplications=(network.applications||[]).filter(row=>row&&row.countryCode===playerCode&&row.source!=='NPC_AUTONOMOUS_LOAN_NEED');
    const playerContracts=(network.contracts||[]).filter(row=>row&&row.countryCode===playerCode);
    const activeContracts=(network.contracts||[]).filter(row=>row&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase()));
    return {
      institutions:getInstitutionCatalog().filter(row=>row.id!=='EU_MFA'),
      applications:playerApplications.slice(-50).reverse().map(clone),
      contracts:playerContracts.slice(-100).reverse().map(clone),
      pendingApplications:(network.applications||[]).filter(row=>row.status==='APPROVED_PENDING_ACCEPTANCE').length,
      activeContracts:activeContracts.length,
      outstandingPrincipalUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.outstandingPrincipalUsd)||0),0),
      accruedInterestUsd:activeContracts.reduce((sum,row)=>sum+Math.max(0,num(row.accruedInterestUsd)||0),0),
      countryRosterCount:centralBankRoster.length,
      routedNotificationCount:(network.notificationQueue||[]).length,
      npcLoanNeedCount:(network.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      lastProcessedTurn:num(network.lastProcessedTurn)
    };
  }
  function renderInstitutionApplicationRows() {
    const network=getInstitutionNetwork(),rows=network.applications;
    if(!rows.length)return '<tr><td colspan="6">No institution applications submitted.</td></tr>';
    return rows.map(row=>{
      const action=row.status==='APPROVED_PENDING_ACCEPTANCE'
        ?'<form data-gbank-action="institution-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept &amp; disburse</button></form>'
        :row.contractId?'Contract '+esc(row.contractId):'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryName)+' ('+esc(row.countryCode)+')</td>'+
        '<td>'+esc(row.programLabel)+'</td><td>'+esc(money(row.amountUsd))+'</td><td>'+esc(row.status.replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderInstitutionContractRows() {
    const rows=getInstitutionNetwork().contracts;
    if(!rows.length)return '<tr><td colspan="7">No institution loan contracts.</td></tr>';
    return rows.map(row=>{
      const outstanding=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const repay=outstanding>0.01&&!['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase())
        ?'<form data-gbank-action="institution-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(String(outstanding))+'" step="0.01" value="'+esc(String(Math.min(outstanding,1000000).toFixed(2)))+'" required><button type="submit">Repay</button></form>'
        :'—';
      return '<tr><td>'+esc(row.institutionName)+'</td><td>'+esc(row.countryCode)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(String(row.annualInterestRatePct))+'%</td><td>'+esc(row.status)+'</td><td>'+repay+'</td></tr>';
    }).join('');
  }
  function renderDonorRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">World Bank reference indicators are not available yet.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.donorRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(money(row.estimatedDonorCapacityUsd))+'</td><td>'+esc(money(row.gdpUsd))+'</td>'+
      '<td>'+esc(money(row.reservesUsd))+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function renderStabilityRankingRows(rows) {
    if(!rows.length)return '<tr><td colspan="6">There is not enough sourced data to calculate a stability ranking.</td></tr>';
    return rows.slice(0,10).map(row=>'<tr><td>'+row.stabilityRank+'</td><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.stabilityScore.toFixed(1))+'</td><td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'</td><td>'+esc(row.dataConfidencePct.toFixed(0))+'%</td></tr>').join('');
  }
  function indicatorProvenance(source,year) {
    if(source==='WORLD_BANK_WDI_V2')return 'WDI '+(year||'year n/a');
    if(source==='WORLD_BANK_WDI_DERIVED')return 'WDI-derived '+(year||'');
    if(source==='OMEGA_LIVE_GAME_STATE')return 'CURRENT';
    if(source==='OMEGA_LIVE_GAME_STATE_DERIVED')return 'CURRENT · derived';
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE')return 'PROFILE BASELINE '+(year||'');
    if(source==='OMEGA_COUNTRY_PROFILE_BASELINE_DERIVED')return 'BASELINE · derived';
    if(source==='MIXED_SOURCE_DERIVED')return 'MIXED SOURCES · derived';
    return source||'তথ্য অনুপস্থিত';
  }
  function currentEconomicFxRate(row) {
    const code = String(row && row.currencyCode || '').trim().toUpperCase();
    const live = code ? currencyRateLocalPerUsd(code) : null;
    return live === null ? num(row && row.fxRateLocalPerUsd) : live;
  }
  function refreshCentralBankFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-central-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-central-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function refreshEconomicBoardFxRates(panel) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const cells = body && body.querySelectorAll('[data-gbank-economic-fx-rate]');
    if (!cells) return;
    Array.from(cells).forEach(cell => {
      const code = String(cell.getAttribute('data-gbank-economic-fx-rate') || '').trim().toUpperCase();
      const value = code ? currencyRateLocalPerUsd(code) : null;
      const rendered = value === null ? 'তথ্য অনুপস্থিত' : qty(value, 6);
      if (cell.textContent !== rendered) cell.textContent = rendered;
    });
  }
  function updateEconomicCountryRankCells(panel, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    const nodes = body && body.querySelectorAll('[data-gbank-economic-country]');
    if (!nodes || !rankingSnapshot) return;
    const byCountry = new Map(rankingSnapshot.allCountries.map(row => [row.countryCode, row]));
    Array.from(nodes).forEach(node => {
      const code = String(node.getAttribute('data-gbank-economic-country') || '');
      const row = byCountry.get(code);
      if (!row) return;
      const donor = node.querySelector('[data-gbank-economic-donor-rank]');
      const stability = node.querySelector('[data-gbank-economic-stability-rank]');
      const donorText = row.donorRank === null ? '—' : String(row.donorRank);
      const stabilityText = row.stabilityRank === null ? '—' : String(row.stabilityRank);
      if (donor && donor.textContent !== donorText) donor.textContent = donorText;
      if (stability && stability.textContent !== stabilityText) stability.textContent = stabilityText;
    });
  }
  function renderEconomicCountryRows(filter, rankingSnapshot) {
    const query=norm(filter||'');
    const snapshot = rankingSnapshot || getInternationalBankingRankings();
    const rows=snapshot.allCountries
      .filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query))
      .sort((a,b)=>{
        if(a.gdpUsd===null&&b.gdpUsd!==null)return 1;
        if(b.gdpUsd===null&&a.gdpUsd!==null)return -1;
        return (b.gdpUsd||0)-(a.gdpUsd||0)||a.countryName.localeCompare(b.countryName);
      });
    if(!rows.length)return '<tr><td colspan="29">No matching country records.</td></tr>';
    const cell=(value,formatted,source,year)=>value===null
      ?'<td>তথ্য অনুপস্থিত<small>তথ্য অনুপস্থিত</small></td>'
      :'<td>'+esc(formatted)+'<small>'+esc(source?indicatorProvenance(source,year):(year?'WDI '+year:'তথ্য অনুপস্থিত'))+'</small></td>';
    return rows.map(row=>'<tr data-gbank-economic-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+row.flag+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td data-gbank-economic-donor-rank>'+esc(row.donorRank===null?'—':row.donorRank)+'</td><td data-gbank-economic-stability-rank>'+esc(row.stabilityRank===null?'—':row.stabilityRank)+'</td>'+
      cell(row.gdpUsd,money(row.gdpUsd),row.gdpSource,row.gdpYear)+
      cell(row.inflationPct,qty(row.inflationPct,2)+'%',row.inflationSource,row.inflationYear)+
      cell(row.gdpGrowthPct,qty(row.gdpGrowthPct,2)+'%',row.growthSource,row.growthYear)+
      cell(row.debtUsd,money(row.debtUsd),row.debtSource,row.debtYear)+
      '<td>'+esc(row.debtToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.debtToGdpPct,1)+'%')+'<small>'+esc(indicatorProvenance(row.debtToGdpSource,row.debtToGdpYear))+'</small></td>'+
      '<td>'+esc(row.publicDebtLocalCurrency===null?'তথ্য অনুপস্থিত':qty(row.publicDebtLocalCurrency,2))+'<small>'+esc(indicatorProvenance(row.dataSources.publicDebtLocalCurrency&&row.dataSources.publicDebtLocalCurrency.source,row.publicDebtLocalCurrencyYear))+'</small></td>'+
      cell(row.reservesUsd,money(row.reservesUsd),row.reserveSource,row.reserveYear)+
      cell(row.population,qty(row.population,0),row.populationSource,row.populationYear)+
      '<td>'+esc(row.gdpPerCapitaUsd===null?'তথ্য অনুপস্থিত':money(row.gdpPerCapitaUsd))+'<small>'+esc(indicatorProvenance(row.gdpPerCapitaSource,row.gdpPerCapitaYear))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceUsd===null?'তথ্য অনুপস্থিত':money(row.fiscalBalanceUsd))+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.source,row.dataSources.fiscalBalanceUsd&&row.dataSources.fiscalBalanceUsd.year))+'</small></td>'+
      '<td>'+esc(row.fiscalBalanceToGdpPct===null?'তথ্য অনুপস্থিত':qty(row.fiscalBalanceToGdpPct,2)+'%')+'<small>'+esc(indicatorProvenance(row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.source,row.dataSources.fiscalBalanceToGdpPct&&row.dataSources.fiscalBalanceToGdpPct.year))+'</small></td>'+
      cell(row.unemploymentPct,qty(row.unemploymentPct,2)+'%',row.unemploymentSource,row.unemploymentYear)+
      cell(row.exportsUsd,money(row.exportsUsd),'WORLD_BANK_WDI_V2',row.exportsYear)+
      cell(row.importsUsd,money(row.importsUsd),'WORLD_BANK_WDI_V2',row.importsYear)+
      cell(row.currentAccountUsd,money(row.currentAccountUsd),'WORLD_BANK_WDI_V2',row.currentAccountYear)+
      cell(row.investmentUsd,money(row.investmentUsd),'WORLD_BANK_WDI_V2',row.investmentYear)+
      cell(row.fdiNetInflowsUsd,money(row.fdiNetInflowsUsd),'WORLD_BANK_WDI_V2',row.fdiYear)+
      cell(row.externalDebtUsd,money(row.externalDebtUsd),'WORLD_BANK_WDI_V2',row.externalDebtYear)+
      cell(row.externalDebtServiceUsd,money(row.externalDebtServiceUsd),'WORLD_BANK_WDI_V2',row.externalDebtServiceYear)+
      cell(row.taxRevenuePctGdp,qty(row.taxRevenuePctGdp,2)+'%','WORLD_BANK_WDI_V2',row.taxRevenueYear)+
      cell(row.manufacturingPctGdp,qty(row.manufacturingPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.manufacturingYear)+
      cell(row.grossSavingsPctGdp,qty(row.grossSavingsPctGdp,2)+'%','WORLD_BANK_WDI_V2',row.grossSavingsYear)+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td><td data-gbank-economic-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(currentEconomicFxRate(row)===null?'তথ্য অনুপস্থিত':qty(currentEconomicFxRate(row),6))+'</td>'+
      '<td>'+esc(row.officialExchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.officialExchangeRateLocalPerUsd,6))+'<small>'+esc(indicatorProvenance(row.officialExchangeRateLocalPerUsd===null?null:'WORLD_BANK_WDI_V2',row.officialExchangeRateYear))+'</small></td>'+
      '<td>'+esc(row.dataStatus)+' · '+esc(row.dataConfidencePct.toFixed(0))+'%'+
      ' · '+(row.creditDataComparable?'CREDIT DATA COMPARABLE':'CREDIT DATA INCOMPLETE')+'</td></tr>').join('');
  }
  function renderCountryLoanPolicy(countryValue){
    const policy=getCountryLoanPolicy(countryValue);
    if(!policy)return '<p class="ofx-note">Country lending policy is unavailable for this country.</p>';
    const c=policy.characteristics,b=policy.borrower,l=policy.lender,bank=policy.bank||{};
    const fmt=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':money(value);
    const pct=value=>value===null||value===undefined?'তথ্য অনুপস্থিত':qty(value,2)+'%';
    const item=(label,value)=>'<div class="ib-institution-meta"><strong>'+esc(label)+':</strong> '+esc(value)+'</div>';
    const badge=b.eligible?'CREDIT EVIDENCE READY':'BORROWING RESTRICTED';
    return '<div class="ib-rank-grid ib-country-loan-policy">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>'+esc(policy.countryName)+' · borrower guidance</h5><small>'+esc(badge)+' · risk '+esc(policy.risk.band)+' ('+esc(policy.risk.score===null?'N/A':policy.risk.score)+'/100)</small></div>'+
      item('GDP',fmt(c.gdpUsd))+item('Debt / GDP',pct(c.debtToGdpPct))+item('Inflation',pct(c.inflationPct))+
      item('Growth',pct(c.gdpGrowthPct))+item('FX reserves',fmt(c.reservesUsd))+
      item('Credit evidence',c.dataConfidencePct+'% confidence · '+c.evidenceCount+' indicators · '+(c.creditDataComparable?'comparable':'incomplete'))+
      item('Suggested term',b.recommendedTermYears+' years')+
      item('Indicative rate',pct(b.indicativeRatePct)+' · suggested range '+b.recommendedRateMinPct+'–'+b.recommendedRateMaxPct+'%')+
      item('Maximum borrowing capacity',fmt(b.maximumLoanUsd))+
      '<p class="ofx-note">'+esc(b.whenToBorrow)+'</p><p class="ofx-note"><strong>Avoid borrowing:</strong> '+esc(b.whenToAvoid.join(' '))+'</p>'+
      (b.reasons.length?'<p class="ofx-note"><strong>Credit restrictions:</strong> '+esc(b.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Lender policy</h5><small>'+esc(l.eligible?'LENDING CAPACITY AVAILABLE':'LENDING RESTRICTED')+'</small></div>'+
      item('Treasury cash',fmt(l.treasuryUsd))+item('Protected reserve',fmt(l.protectedReserveUsd))+
      item('Payment holds',fmt(l.reservedPaymentsUsd))+item('Available to lend',fmt(l.availableToLendUsd))+
      item('Maximum lending capacity',fmt(l.maximumLendingUsd))+
      '<p class="ofx-note">'+esc(l.whenToLend)+'</p><p class="ofx-note"><strong>Avoid lending:</strong> '+esc(l.whenToAvoid)+'</p>'+
      (l.reasons.length?'<p class="ofx-note"><strong>Restrictions:</strong> '+esc(l.reasons.join(' '))+'</p>':'')+'</section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Domestic bank rate guidance</h5><small>Policy rate guidance</small></div>'+
      item('Central-bank policy rate',pct(bank.policyRatePct))+item('Deposit rate',pct(bank.depositRatePct))+
      item('Prime lending rate',pct(bank.primeLendingRatePct))+item('SME lending rate',pct(bank.smallBusinessRatePct))+
      item('Household credit rate',pct(bank.householdCreditRatePct))+
      item('Net interest spread',pct(bank.netInterestSpreadPct)+' · target 3–5 percentage points · '+String(bank.spreadStatus||'UNKNOWN'))+
      '<p class="ofx-note">'+esc(bank.depositRateAdvice||'')+'</p><p class="ofx-note">'+esc(bank.lendingRateAdvice||'')+'</p>'+
      '<p class="ofx-note">Other country lenders follow a country-specific 3–7% loan-rate band. The active player can propose and counter terms within 2–18%; a lender may reject or counter outside its own policy.</p>'+
      '</section></div>';
  }
function renderBilateralSentRequests(){
    const player=playerProfile(),playerCode=player?profileId(player):'';
    const data=player?getCountryBilateralLoans(playerCode):null;
    const rows=(data&&data.requests||[])
      .filter(row=>row&&row.borrowerCountryCode===playerCode)
      .slice(-50).reverse();
    if(!rows.length)return '<tr><td colspan="6">No sent country-loan requests yet.</td></tr>';
    const labels={
      REQUESTED:'Waiting for lender response',
      OFFERED:'Offer received · acceptance pending',
      REJECTED:'Lender declined',
      EXPIRED:'Request expired',
      DISBURSED:'Loan accepted · funds transferred',
      ACTIVE:'Loan active',
      REPAID:'Loan repaid',
      DEFAULTED:'Loan in default',
      CANCELLED:'Request cancelled'
    };
    return rows.map(row=>{
      const status=String(row.status||'REQUESTED').toUpperCase();
      const statusLabel=status==='COUNTERED'
        ?(row.counteredByCountryCode===playerCode?'Counter-offer sent · lender response pending':'Counter-offer received')
        :(labels[status]||status.replace(/_/g,' '));
      const terms=row.counterTerms||row;
      const offerAmount=num(row.offeredAmountUsd)??num(terms.amountUsd);
      const rate=num(row.annualInterestRatePct)??num(terms.annualInterestRatePct);
      const term=num(row.termYears)??num(terms.termYears);
      const grace=num(row.graceYears)??num(terms.graceYears);
      const offerText=offerAmount!==null
        ?money(offerAmount)+(rate===null?'':' · '+qty(rate,2)+'%')+(term===null?'':' · '+term+' years')+(grace===null?'':' · '+grace+' grace')
        :(status==='COUNTERED'&&row.counterTerms
          ?money(row.counterTerms.amountUsd)+' · '+qty(row.counterTerms.annualInterestRatePct,2)+'% · '+row.counterTerms.termYears+' years'
          :'—');
      const reason=String(row.decisionReason||row.reason||'').trim();
      const detail=reason?reason.slice(0,180):(status==='REQUESTED'?'The lender has not sent a decision yet.':'No additional decision details.');
      const statusClass=status==='OFFERED'||status==='DISBURSED'||status==='ACTIVE'||status==='REPAID'
        ?'is-success':status==='REJECTED'||status==='EXPIRED'||status==='DEFAULTED'?'is-error':'is-pending';
      return '<tr data-gbank-bilateral-request-id="'+esc(row.requestId)+'" data-gbank-bilateral-request-status="'+esc(status)+'">'+
        '<td><strong>'+esc(row.lenderCountryName||row.lenderCountryCode)+'</strong><small>'+esc(row.lenderCountryCode)+' · '+esc(row.requestId)+'</small></td>'+
        '<td>'+esc(money(row.requestedAmountUsd))+'</td>'+
        '<td><span class="ib-request-status '+statusClass+'">'+esc(statusLabel)+'</span></td>'+
        '<td>'+esc(offerText)+'</td>'+
        '<td>'+esc(detail)+'</td>'+
        '<td>'+esc(row.lastUpdatedTurn??row.createdTurn??'—')+'</td></tr>';
    }).join('');
  }
    function renderBilateralIncomingRequests(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.lenderCountryCode===profileId(player)&&row.status==='REQUESTED').slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No country-to-country sovereign loan requests are waiting for this country&#39;s decision.</p>';
    return rows.map(row=>{
      const borrower=resolveProfile(row.borrowerCountryCode),lender=player;
      const score=borrower?num(riskScore(borrower).score):45;
      const term=score>=55?3:score>=35?5:8;
      const quote=borrower&&lender?npcBilateralRateQuote(borrower,lender,term):5;
      const amount=num(row.requestedAmountUsd)||0;
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.borrowerCountryName)+'</strong><span>'+esc(row.borrowerCountryCode)+'</span></div>'+
      '<div class="ib-institution-meta">Requested '+esc(money(row.requestedAmountUsd))+' · '+esc(row.purpose)+' · Turn '+esc(row.createdTurn)+'</div>'+
      '<div class="ib-institution-meta">Review borrower debt, comparable GDP, inflation, growth and repayment capacity. Protect this country&#39;s reserve and payment commitments before lending.</div>'+
      '<form class="ofx-form" data-gbank-action="bilateral-offer"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
      '<label>Offer amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" max="'+esc(row.requestedAmountUsd)+'" value="'+esc(amount)+'" required></label>'+
      '<label>Annual interest · % (NPC band)<input name="annualInterestRatePct" type="number" min="3" max="7" step="0.01" value="'+esc(quote)+'" required></label>'+
      '<label>Term · years<input name="termYears" type="number" min="3" max="8" step="1" value="'+esc(term)+'" required></label>'+
      '<label>Grace · years<input name="graceYears" type="number" min="0" max="1" step="1" value="'+esc(term>=7?1:0)+'" required></label>'+
      '<button type="submit">Issue loan offer</button></form>'+
      '<form data-gbank-action="bilateral-reject"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit" class="ofx-secondary">Reject request</button></form></article>';
    }).join('');
  }
  function renderBilateralReceivedOffers(){
    const player=playerProfile(),network=bilateralNetwork(false);
    const rows=(network&&network.bilateralRequests||[]).filter(row=>row&&row.borrowerCountryCode===profileId(player)&&['OFFERED','COUNTERED'].includes(row.status)).slice(-20).reverse();
    if(!rows.length)return '<p class="ofx-note">No bilateral sovereign loan offers are waiting for this country&#39;s acceptance.</p>';
    return rows.map(row=>{
      const terms=row.status==='COUNTERED'?row.counterTerms||{}:row;
      const amount=num(terms.amountUsd)??num(row.offeredAmountUsd)??0;
      const rate=num(terms.annualInterestRatePct)??num(row.annualInterestRatePct)??0;
      const term=num(terms.termYears)??num(row.termYears)??5;
      const grace=num(terms.graceYears)??num(row.graceYears)??0;
      if(row.status==='COUNTERED')return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>COUNTER SENT · WAITING FOR LENDER</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(amount))+'</div>'+
        '<div class="ib-institution-meta">Your counter: '+esc(qty(rate,2))+'% annual interest · '+esc(term)+' years · '+esc(grace)+' grace years</div>'+
        '<div class="ib-institution-meta">The NPC lender will accept or return a deterministic counter within its 3–7% policy. No Treasury balance or public debt changes before your final acceptance.</div></article>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.lenderCountryName)+'</strong><span>'+esc(row.lenderCountryCode)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(money(row.offeredAmountUsd))+'</div>'+
        '<div class="ib-institution-meta">'+esc(qty(row.annualInterestRatePct,2))+'% annual interest · '+esc(row.termYears)+' years · '+esc(row.graceYears)+' grace years</div>'+
        '<div class="ib-institution-meta">Offer uses USD settlement. Accepting creates equal lender and borrower Treasury postings and a linked sovereign-debt contract. Expiry: turn '+esc(row.offerExpiresTurn)+'</div>'+
        '<div class="ib-negotiation-actions"><form data-gbank-action="bilateral-accept"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'"><button type="submit">Accept and receive loan</button></form>'+
        '<form class="ofx-form" data-gbank-action="bilateral-counter"><input type="hidden" name="requestId" value="'+esc(row.requestId)+'">'+
        '<label>Counter amount · USD<input name="amountUsd" type="number" min="0.01" max="'+esc(row.requestedAmountUsd)+'" step="0.01" value="'+esc(row.offeredAmountUsd)+'" required></label>'+
        '<label>Your proposed interest · %<input name="annualInterestRatePct" type="number" min="2" max="18" step="0.01" value="'+esc(row.annualInterestRatePct)+'" required></label>'+
        '<label>Term · years<input name="termYears" type="number" min="1" max="20" step="1" value="'+esc(row.termYears)+'" required></label>'+
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="5" step="1" value="'+esc(row.graceYears)+'" required></label>'+
        '<button type="submit" class="ofx-secondary">Send counter-offer</button></form></div></article>';
    }).join('');
  }
  function renderBilateralLoanContracts(){
    const player=playerProfile(),data=player?getCountryBilateralLoans(profileId(player)):null;
    const rows=(data&&data.contracts||[]).slice(-30).reverse();
    if(!rows.length)return '<tr><td colspan="7">No bilateral sovereign loan contracts for this country.</td></tr>';
    return rows.map(row=>{
      const borrower=row.borrowerCountryCode===profileId(player),other=borrower?row.lenderCountryName:row.borrowerCountryName;
      const owed=Math.max(0,num(row.outstandingPrincipalUsd)||0)+Math.max(0,num(row.accruedInterestUsd)||0);
      const action=borrower&&!['REPAID','DEFAULTED','CANCELLED'].includes(row.status)
        ?'<form class="ib-inline-repay" data-gbank-action="bilateral-repay"><input type="hidden" name="contractId" value="'+esc(row.contractId)+'"><input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="'+esc(owed)+'" step="0.01" value="'+esc(owed.toFixed(2))+'" required><button type="submit">Repay</button></form>'
        :'<span>'+esc(borrower?'Closed':'Lender receivable · managed by contract')+'</span>';
      return '<tr><td>'+esc(borrower?'Borrower':'Lender')+'</td><td>'+esc(other)+'</td><td>'+esc(money(row.outstandingPrincipalUsd))+'</td>'+
        '<td>'+esc(money(row.accruedInterestUsd))+'</td><td>'+esc(qty(row.annualInterestRatePct,2))+'%</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+action+'</td></tr>';
    }).join('');
  }
  function renderDomesticBankDirectoryRows(){
    const rows=getDomesticBankingDirectory();
    if(!rows.length)return '<tr><td colspan="8">Domestic bank directory unavailable until the canonical 197-country registry loads.</td></tr>';
    return rows.map(row=>'<tr><td><span class="ib-country-identity"><span>'+esc(row.countryName)+'</span><small>'+esc(row.countryCode)+'</small></span></td>'+
      '<td>'+esc(row.centralBank&&row.centralBank.centralBankName||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(row.commercialBanks.map(bank=>bank.name).join(' · '))+'</td>'+
      '<td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.policyRatePct,2)+'% / '+qty(row.modeledRates.depositRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.modeledRates.primeLendingRatePct,2)+'% / '+qty(row.modeledRates.smallBusinessRatePct,2)+'%')+'</td>'+
      '<td>'+esc(qty(row.rateGuidance.netInterestSpreadPct,2)+' pp · target 3–5 pp · '+row.rateGuidance.spreadStatus)+'</td>'+
      '<td>'+esc(row.balanceSheet.status.replace(/_/g,' '))+' · '+esc(row.rateGuidance.lendingRateAdvice)+'</td></tr>').join('');
  }
  function institutionWorkspaceUi() {
    const catalog=getInstitutionCatalog().filter(row=>row.id!=='EU_MFA');
    const playerCode=playerProfile()?profileId(playerProfile()):'';
    const policyCountryOptions=profiles.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(row=>
      '<option value="'+esc(profileId(row))+'" '+(profileId(row)===playerCode?'selected':'')+'>'+esc(row.name+' ('+profileId(row)+')')+'</option>'
    ).join('');
    const cards=catalog.map(row=>{
      const capacity=row.simulationCapacityUsd===null?'Existing runtime':money(row.simulationCapacityUsd);
      const exposure=row.outstandingExposureUsd===null?'—':money(row.outstandingExposureUsd);
      const action=row.usesExistingEngine
        ?'<button type="button" class="ofx-secondary" data-gbank-open-worldbank="true">Open World Bank loan desk</button>'
        :'<span class="ofx-note">Application and repayment run through the unified IB ledger.</span>';
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(row.name)+'</strong><span>'+esc(row.id)+'</span></div>'+
        '<div class="ib-institution-amount">'+esc(capacity)+'</div>'+
        '<div class="ib-institution-meta">'+esc(row.region)+' · '+esc(row.kind.replace(/_/g,' '))+'</div>'+
        '<div class="ib-institution-meta">Outstanding: '+esc(exposure)+'</div>'+action+'</article>';
    }).join('');
    const options=catalog.filter(row=>!row.usesExistingEngine).map(row=>
      '<optgroup label="'+esc(row.name)+'">'+row.programs.map(program=>
        '<option value="'+esc(row.id+':'+program.id)+'">'+esc(program.label)+'</option>').join('')+'</optgroup>'
    ).join('');
    return '<section class="ofx-section ib-workspace" data-gbank-institution-workspace>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="overview">'+
      '<header class="ib-section-head"><div><h4>International Banking</h4><p>Institutions, country lending, banking networks and repayment contracts.</p></div>'+
      '<span class="ib-status">'+esc(centralBankRoster.length)+' / 197 country records</span></header>'+
      '<nav class="ib-negotiation-actions" aria-label="International loan actions">'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-bilateral-request">Request a country loan</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-institution-application">Apply to an institution</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-incoming-requests">Incoming requests</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-sent-requests">Sent request status</button>'+
      '<button type="button" class="ofx-secondary" data-gbank-jump="gbank-offers-received">Offers received</button></nav></section>'+
      '<nav class="ib-workspace-tabs" data-gbank-workspace-tabs role="tablist" aria-label="International finance sections">'+
      '<button type="button" class="ib-workspace-tab is-active" data-gbank-workspace-tab="overview" aria-selected="true">Overview</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="countries" aria-selected="false">Country profiles</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="institutions" aria-selected="false">Institutions</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="bilateral" aria-selected="false">Country lending</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="domestic" aria-selected="false">Domestic banks</button>'+
      '<button type="button" class="ib-workspace-tab" data-gbank-workspace-tab="world-bank" aria-selected="false">World Bank</button></nav>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="countries" hidden>'+
      '<details class="ib-country-register" data-gbank-ranking-directory><summary><strong>International banking · country ranking</strong> · donor potential and economic stability</summary>'+
      '<div class="ib-rank-heading ib-global-ranking-title"><h5>INTERNATIONAL BANKING · COUNTRY RANKING</h5><small>197 country identities · sourced economic indicators · credit and donor assessment</small></div>'+
      '<div class="ib-rank-grid">'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Top donor potential</h5><small>Estimated capacity · WDI GDP / reserves / stability</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Estimated capacity</th><th>GDP · USD</th><th>Reserves · USD</th><th>Confidence</th></tr></thead><tbody data-gbank-donor-ranking><tr><td colspan="6">Expand to calculate donor rankings.</td></tr></tbody></table></div></section>'+
      '<section class="ib-rank-panel"><div class="ib-rank-heading"><h5>Most economically stable</h5><small>IB composite score · sourced indicators only</small></div>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>#</th><th>Country</th><th>Stability</th><th>Inflation</th><th>Debt / GDP</th><th>Confidence</th></tr></thead><tbody data-gbank-stability-ranking><tr><td colspan="6">Expand to calculate stability rankings.</td></tr></tbody></table></div></section></div></details>'+
      '<section class="ofx-section" data-gbank-loan-policy-advisor><header class="ib-section-head"><div><h4>Country loan and bank-rate policy adviser</h4><p>Inspect country-specific borrower risk, lending capacity, repayment maturity, bank deposit/loan rates and reasons to borrow, lend or avoid new debt.</p></div><span class="ib-status">197-country policy profiles</span></header>'+
      '<label>Country profile<select data-gbank-policy-country>'+policyCountryOptions+'</select></label>'+
      '<div data-gbank-loan-policy-preview>'+renderCountryLoanPolicy(playerCode)+'</div></section>'+
      '<details class="ib-country-register" data-gbank-economic-directory><summary>197-country economic data board · GDP, inflation, trade, debt and reserves</summary>'+
      '<label class="ofx-search">Search by country, ISO code or region<input type="search" data-gbank-economic-search placeholder="e.g. Bangladesh, USA, Asia"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Donor rank</th><th>Stability rank</th><th>GDP · USD</th><th>Inflation</th><th>GDP growth</th><th>Central govt debt · USD equivalent (est.)</th><th>Central govt debt / GDP</th><th>Central govt debt · local currency</th><th>Reserves · USD</th><th>Population</th><th>GDP per capita · USD</th><th>Fiscal balance · USD</th><th>Fiscal balance / GDP</th><th>Unemployment</th><th>Exports · USD</th><th>Imports · USD</th><th>Current account · USD</th><th>Investment · USD</th><th>FDI · USD</th><th>External debt · USD</th><th>Debt service · USD</th><th>Tax revenue / GDP</th><th>Manufacturing / GDP</th><th>Gross savings / GDP</th><th>Currency</th><th>Current FX / USD</th><th>Official FX / USD · WDI</th><th>Source / confidence</th></tr></thead>'+
      '<tbody data-gbank-economic-rows><tr><td colspan="29">Open the country board to load sourced country rows.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Each indicator retains its source and observation year. Missing or incomparable values remain unavailable.</p></details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="institutions" hidden>'+
      '<h5>Participating institutions and programmes</h5><div class="ib-institution-grid">'+cards+'</div>'+
      '<h5>Apply for international financing</h5><form class="ofx-form ib-application-form" id="gbank-institution-application" data-gbank-action="institution-request">'+
      '<label>Institution and programme<select name="programKey">'+options+'</select></label>'+
      '<label>Requested amount (USD)<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Enter requested principal" required></label>'+
      '<label>Annual interest rate (%)<input name="annualInterestRatePct" type="number" min="0" max="18" step="0.1" placeholder="Use programme default"></label>'+
      '<label>Term (years)<input name="termYears" type="number" min="1" max="25" step="1" placeholder="Use programme default"></label>'+
      '<label>Grace period (years)<input name="graceYears" type="number" min="0" max="5" step="1" placeholder="Use programme default"></label>'+
      '<button type="submit">Submit loan application</button></form>'+
      '<div class="ofx-result" data-gbank-institution-result role="status">No institution applications yet.</div>'+
      '<h5>My applications and offers</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Institution</th><th>Borrower</th><th>Programme</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-institution-applications>'+renderInstitutionApplicationRows()+'</tbody></table></div>'+
      '<h5>My institutional loan contracts</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Country</th><th>Principal</th><th>Accrued interest</th><th>Rate</th><th>Status</th><th>Repayment action</th></tr></thead><tbody data-gbank-institution-contracts>'+renderInstitutionContractRows()+'</tbody></table></div>'+
      '</section>' +
      '<section class="ib-workspace-panel" data-gbank-workspace-view="bilateral" hidden>' +
      '<section class="ofx-section ib-bilateral-loans" data-gbank-bilateral-workspace><header class="ib-section-head"><div><h4>Country-to-country sovereign banking</h4><p>Every country acts through its own Treasury, currency, central-bank identity and credit policy. Loan offers are not approved until the lender commits sufficient Treasury liquidity; the borrower must accept before disbursement.</p></div><span class="ib-status">197-country network</span></header>'+
      '<h5>Request a bilateral loan from another country</h5><form class="ofx-form" id="gbank-bilateral-request" data-gbank-action="bilateral-request">'+
      '<label>Lender country<select name="lenderCountryCode">'+profiles.filter(row=>profileId(row)!==profileId(playerProfile())).sort((a,b)=>a.name.localeCompare(b.name)).map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('')+'</select></label>'+
      '<label>Requested amount · USD<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="Amount requested" required></label>'+
      '<label>Purpose<select name="purpose"><option value="balance-of-payments">Balance of payments</option><option value="infrastructure">Infrastructure</option><option value="energy">Energy and power</option><option value="food-security">Food security</option><option value="trade-finance">Trade finance</option><option value="emergency">Emergency stabilisation</option><option value="industrial-development">Industrial development</option></select></label>'+
      '<button type="submit">Send sovereign loan request</button></form>'+
      '<div class="ofx-result" data-gbank-bilateral-result role="status">No outgoing country-loan requests yet.</div>'+
      '<h5 id="gbank-sent-requests">Sent requests · lender decisions</h5>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Lender</th><th>Requested</th><th>Status</th><th>Offer terms</th><th>Decision / details</th><th>Updated turn</th></tr></thead>'+
      '<tbody data-gbank-bilateral-outbox-rows>'+renderBilateralSentRequests()+'</tbody></table></div>'+
      '<h5 id="gbank-incoming-requests">Incoming requests · lender decisions</h5><div data-gbank-bilateral-inbox>'+renderBilateralIncomingRequests()+'</div>'+
      '<h5 id="gbank-offers-received">Offers received · borrower decision</h5><div data-gbank-bilateral-offer-rows>'+renderBilateralReceivedOffers()+'</div>'+
      '<h5>Country-to-country loan contracts · principal, interest and repayments</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Role</th><th>Counterparty</th><th>Principal outstanding</th><th>Accrued interest</th><th>Annual rate</th><th>Status</th><th>Action</th></tr></thead><tbody data-gbank-bilateral-contracts>'+renderBilateralLoanContracts()+'</tbody></table></div>'+
      '<p class="ofx-note">Lender decisions use borrower risk, available Treasury liquidity and negotiated terms.</p></section></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="domestic" hidden>'+
      '<details class="ib-country-register" data-gbank-domestic-bank-directory><summary>Domestic banking systems · central bank, commercial-bank networks and local lending policy · 197 countries</summary>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Domestic commercial / development banks</th><th>Currency</th><th>Policy / deposit rate</th><th>Prime / SME lending rate</th><th>Net interest spread</th><th>Balance-sheet / guidance</th></tr></thead><tbody data-gbank-domestic-bank-rows><tr><td colspan="7">Expand this directory to load country banking profiles.</td></tr></tbody></table></div>'+
      '</details></section>'+
      '<section class="ib-workspace-panel" data-gbank-workspace-view="world-bank" hidden>'+
      '<div class="ib-worldbank-embedded" data-gbank-worldbank-host hidden aria-label="World Bank loan desk"></div></section></section>';
  }
  function renderCentralBankRow(row) {
    return '<tr data-gbank-central-country="'+esc(row.countryCode)+'"><td><span class="ib-country-identity"><span class="ib-flag">'+countryFlagEmoji(row.iso2)+'</span><span>'+esc(row.countryName)+'<small>'+esc(row.countryCode)+'</small></span></span></td>'+
      '<td>'+esc(row.centralBankName)+'</td><td>'+esc(row.currencyCode||'তথ্য অনুপস্থিত')+'</td>'+
      '<td data-gbank-central-fx-rate="'+esc(row.currencyCode||'')+'">'+esc(row.exchangeRateLocalPerUsd===null?'তথ্য অনুপস্থিত':qty(row.exchangeRateLocalPerUsd,6))+'</td>'+
      '<td>'+esc(row.inflationPct===null?'তথ্য অনুপস্থিত':qty(row.inflationPct,2)+'%')+'</td>'+
      '<td>'+esc(row.reservesUsd===null?'তথ্য অনুপস্থিত':money(row.reservesUsd))+'</td>'+
      '<td>'+esc(row.dataStatus)+'</td></tr>';
  }
  function renderCentralBankRows(filter) {
    const query=norm(filter||'');
    const rows=getCentralBanks().filter(row=>!query||norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if(!rows.length)return '<tr><td colspan="7">No matching central bank in the canonical country roster.</td></tr>';
    return rows.map(renderCentralBankRow).join('');
  }
  function centralBankDirectoryUi() {
    return '<details class="ofx-section" data-gbank-central-directory><summary><strong>National central bank register · '+centralBankRoster.length+' / 197 countries</strong></summary>'+
      '<p>Each country has its own national central-bank identity. Countries using a shared currency retain a national authority record while the FX policy/rate remains shared by currency issuer. Missing country indicators are shown as “তথ্য অনুপস্থিত”.</p>'+
      '<label>Search country, ISO3 or currency<input type="search" data-gbank-central-search placeholder="Search all 197 countries"></label>'+
      '<div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Country</th><th>Central bank</th><th>Currency</th><th>FX rate / USD</th><th>Inflation</th><th>FX reserves</th><th>Data status</th></tr></thead><tbody data-gbank-central-rows><tr><td colspan="7">Expand to load the 197-country register.</td></tr></tbody></table></div>'+
      '<p class="ofx-note">Roster source: the canonical minister country roster manifest. This list does not include territories or unrecognised entities.</p></details>';
  }

  function bilateralCurrencyApi() {
    return g.OmegaBilateralTradeAgreementV1 || g.Omega && g.Omega.BilateralTradeAgreementV1 || null;
  }
  function currencyRateLocalPerUsd(code) {
    const value=String(code||'').trim().toUpperCase();
    if(value==='USD')return 1;
    const rate=num(fx&&typeof fx.getRate==='function'?fx.getRate(value,'SIMULATION'):null);
    return rate!==null&&rate>0?rate:null;
  }
  function currencyAgreementActiveRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreements!=='function')return [];
    try{return (bta.getCurrencyAgreements(profileId(player))||[]).filter(row=>String(row.status||'').toUpperCase()==='ACTIVE');}
    catch(_){return [];}
  }
  function currencyAgreementInboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.inbox||[];}
    catch(_){return [];}
  }
  function currencyAgreementOutboxRows() {
    const player=playerProfile(),bta=bilateralCurrencyApi();
    if(!player||!bta||typeof bta.getCurrencyAgreementProposals!=='function')return [];
    try{return bta.getCurrencyAgreementProposals(profileId(player))?.outbox||[];}
    catch(_){return [];}
  }
  function renderCurrencyAgreementActiveRows() {
    const playerId=profileId(playerProfile()),rows=currencyAgreementActiveRows();
    if(!rows.length)return '<tr><td colspan="6">No active bilateral currency agreements.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===playerId?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(row.effectiveTurn)+' – '+esc(row.expiresTurn)+'</td><td>'+esc(String(row.status||''))+'</td>'+
        '<td>'+esc(String(row.agreementId||''))+'</td></tr>';
    }).join('');
  }
  function renderCurrencyAgreementInbox() {
    const rows=currencyAgreementInboxRows();
    if(!rows.length)return '<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
    return rows.filter(row=>String(row.status||'').toUpperCase()==='PENDING_COUNTERPARTY_ACCEPTANCE').map(row=>{
      const proposer=resolveProfile(row.proposerCountryId);
      return '<article class="ib-institution-card"><div class="ib-institution-top"><strong>'+esc(proposer?.name||row.proposerCountryId)+'</strong>'+
        '<span>'+esc(row.status.replace(/_/g,' '))+'</span></div><div class="ib-institution-meta">'+
        esc(row.buyerCountryId)+' · '+esc(row.buyerCurrencyCode)+' ↔ '+esc(row.sellerCountryId)+' · '+esc(row.sellerCurrencyCode)+'</div>'+
        '<div class="ib-institution-meta">Agreed quote: '+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+
        ' local units per USD · effective turn '+esc(row.effectiveTurn)+' · expires '+esc(row.expiresTurn)+'</div>'+
        '<div class="ib-institution-meta">Payment: '+esc(row.paymentTerms?.method||'BANK_TRANSFER')+' · '+esc(row.paymentTerms?.timing||'PER_TRANSACTION')+' · delay '+esc(row.paymentTerms?.paymentDelayTurns??0)+' turns</div>'+
        '<form data-gbank-action="currency-accept"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit">Accept bilateral currency agreement</button></form>'+
        '<form data-gbank-action="currency-reject"><input type="hidden" name="proposalId" value="'+esc(row.proposalId)+'">'+
        '<button type="submit" class="is-secondary">Decline proposal</button></form></article>';
    }).join('')||'<p class="ofx-note">No pending bilateral currency proposals for this country.</p>';
  }
  function renderCurrencyAgreementOutboxRows() {
    const rows=currencyAgreementOutboxRows().slice(-20).reverse();
    if(!rows.length)return '<tr><td colspan="5">No outgoing currency proposals.</td></tr>';
    return rows.map(row=>{
      const partnerId=profileId(row.buyerCountryId)===profileId(playerProfile())?row.sellerCountryId:row.buyerCountryId;
      const partner=resolveProfile(partnerId);
      return '<tr><td>'+esc(partner?.name||partnerId)+'</td><td>'+esc(row.buyerCurrencyCode)+' / '+esc(row.sellerCurrencyCode)+'</td>'+
        '<td>'+esc(qty(row.buyerRateLocalPerUsd,6))+' / '+esc(qty(row.sellerRateLocalPerUsd,6))+'</td>'+
        '<td>'+esc(String(row.status||'').replace(/_/g,' '))+'</td><td>'+esc(row.expiresTurn)+'</td></tr>';
    }).join('');
  }
  function currencyAgreementWorkspaceUi() {
    const player=playerProfile(),playerId=profileId(player),currentCurrency=currencyCode(player)||USD;
    if(!player)return '';
    const partners=profiles.filter(row=>profileId(row)!==playerId).sort((a,b)=>a.name.localeCompare(b.name));
    const partner=partners[0]||null,partnerCurrency=partner?currencyCode(partner)||USD:USD;
    const currencies=fx&&typeof fx.getCurrencies==='function'?fx.getCurrencies().slice().sort((a,b)=>a.code.localeCompare(b.code)):[{code:'USD',name:'United States dollar'}];
    const currencyOptions=(selected)=>currencies.map(row=>'<option value="'+esc(row.code)+'"'+(String(row.code)===String(selected)?' selected':'')+'>'+esc(row.code+' · '+row.name)+'</option>').join('');
    const partnerOptions=partners.map(row=>'<option value="'+esc(profileId(row))+'">'+esc(row.name+' ('+profileId(row)+')')+'</option>').join('');
    const buyerRate=currencyRateLocalPerUsd(currentCurrency),sellerRate=currencyRateLocalPerUsd(partnerCurrency);
    return '<section class="ofx-section ib-currency-agreements" data-gbank-currency-workspace>'+
      '<header class="ib-section-head"><div><h4>Bilateral currency agreements</h4><p>USD remains the default for international settlement. A non-USD currency is enabled only after both countries accept the same currencies, quoted rates, effective turn and expiry.</p></div><span class="ib-status">Two-country consent required</span></header>'+
      '<form class="ofx-form" data-gbank-action="currency-proposal">'+
      '<label>Counterparty country<select name="partnerCountryId">'+partnerOptions+'</select></label>'+
      '<label>Player role<select name="playerRole"><option value="BUYER" selected>Player is buyer</option><option value="SELLER">Player is seller</option></select></label>'+
      '<label>Buyer currency<select name="buyerCurrencyCode">'+currencyOptions(currentCurrency)+'</select></label>'+
      '<label>Seller currency<select name="sellerCurrencyCode">'+currencyOptions(partnerCurrency)+'</select></label>'+
      '<label>Buyer rate (local units per USD)<input name="buyerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(buyerRate===null?'':String(buyerRate))+'" required></label>'+
      '<label>Seller rate (local units per USD)<input name="sellerRateLocalPerUsd" type="number" min="0.000001" step="any" value="'+esc(sellerRate===null?'':String(sellerRate))+'" required></label>'+
      '<label>Effective turn<input name="effectiveTurn" type="number" min="'+esc(turn())+'" step="1" value="'+esc(turn())+'" required></label>'+
      '<label>Expiry turn<input name="expiresTurn" type="number" min="'+esc(turn()+1)+'" step="1" value="'+esc(turn()+365)+'" required></label>'+
      '<label>Payment method<select name="paymentMethod"><option value="BANK_TRANSFER">Bank transfer</option></select></label>'+
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="365" step="1" value="0" required></label>'+
      '<button type="submit">Send currency agreement proposal</button></form>'+
      '<div class="ofx-result" data-gbank-currency-result role="status">No pending currency proposals.</div>'+
      '<h5>Incoming proposals requiring your decision</h5><div data-gbank-currency-inbox>'+renderCurrencyAgreementInbox()+'</div>'+
      '<h5>Active bilateral currency agreements</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate per USD</th><th>Effective / expiry</th><th>Status</th><th>Agreement ID</th></tr></thead><tbody data-gbank-currency-active-rows>'+renderCurrencyAgreementActiveRows()+'</tbody></table></div>'+
      '<h5>Outgoing proposals</h5><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Counterparty</th><th>Buyer / seller currency</th><th>Buyer / seller rate</th><th>Status</th><th>Expiry</th></tr></thead><tbody data-gbank-currency-outbox-rows>'+renderCurrencyAgreementOutboxRows()+'</tbody></table></div>'+
      '<p class="ofx-note">Rates are stored as local-currency units per USD. No currency is minted; the settlement bank checks existing treasury balances and the mutually approved exchange rate.</p></section>';
  }

  function policyUi(panel) {
    const profile = playerProfile(), policy = ensurePolicy(profile);
    const accounts = accountSummary(profile), target = resolveProfile('NGA') || resolveProfile('BDG') || profiles.find(p => profileId(p) !== profileId(profile));
    if (!accounts || !profile) return '';
    const currencyOptions = (selected) => {
      const list = fx && fx.getCurrencies ? fx.getCurrencies() : [];
      return list.slice().sort((a, b) => a.code.localeCompare(b.code)).map(c =>
        '<option value="' + esc(c.code) + '"' + (String(c.code) === String(selected) ? ' selected' : '') + '>' + esc(c.code + ' · ' + c.name) + '</option>'
      ).join('');
    };
    const countryOptions = (selected) => profiles.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p =>
      '<option value="' + esc(profileId(p)) + '"' + (profileId(p) === profileId(selected || {}) ? ' selected' : '') + '>' + esc(p.name + ' (' + profileId(p) + ')') + '</option>'
    ).join('');
    return '<section class="ofx-section ib-banking-shell" data-gbank-panel>' +
      '<nav class="ib-view-tabs" data-gbank-view-tabs role="tablist" aria-label="International Banking sections">' +
      '<button type="button" class="ib-view-tab is-active" data-gbank-view-tab="overview" aria-selected="true">Overview</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="transfers" aria-selected="false">Transfers &amp; accounts</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="currency" aria-selected="false">Currency agreements</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="policy" aria-selected="false">Banking policy</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="international-finance" aria-selected="false">International loans</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="central-banks" aria-selected="false">Central banks</button>' +
      '<button type="button" class="ib-view-tab" data-gbank-view-tab="audit-ledger" aria-selected="false">Audit ledger</button>' +
      '</nav>' +
      '<section class="ib-view-panel" data-gbank-view-panel="overview" role="tabpanel">' +
      '<div class="ofx-heading"><div><h4>Government Banking · Account &amp; Payment Rail</h4><p>Each country balance is a USD-valued portfolio of currency accounts. Treasury remains denominated in USD; cross-border payments settle through USD and use explicit rates, limits and audit entries.</p></div></div>' +
      '<div class="ofx-kpis">' +
      '<article><span>Player Treasury</span><strong>' + esc(money(accounts.treasuryBalanceUsd)) + '</strong><small>' + esc(accounts.integrity) + ' · holds ' + esc(money(accounts.heldTreasuryUsd)) + '</small></article>' +
      '<article><span>Portfolio valuation</span><strong>' + esc(money(accounts.accountPortfolioUsd)) + '</strong><small>Valued using current OMEGA exchange rates</small></article>' +
      '<article><span>Home currency</span><strong>' + esc(policy.homeCurrencyCode || accounts.homeCurrencyCode || 'N/A') + '</strong><small>Secondary accounts start unfunded</small></article>' +
      '<article><span>Clearing fees</span><strong>' + esc(money(bankingState(true).feeRevenueUsd)) + '</strong><small>Modeled revenue · USD</small></article></div></section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="transfers" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Multi-currency settlement</h4>' +
      '<form class="ofx-form" data-gbank-action="transfer">' +
      '<label>Destination country<select name="destinationCountryId">' + countryOptions(target) + '</select></label>' +
      '<label>Send amount<input name="amount" type="number" min="0.000001" step="any" value="1000" required></label>' +
      '<label>Source currency<select name="fromCurrencyCode">' + currencyOptions(accounts.homeCurrencyCode) + '</select></label>' +
      '<label>Destination currency<select name="toCurrencyCode">' + currencyOptions(target ? currencyCode(target) : 'USD') + '</select></label>' +
      '<label>Payment delay (turns)<input name="paymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns || 0)) + '" required></label>' +
      '<label>Idempotency / payment reference<input name="idempotencyKey" type="text" maxlength="96" placeholder="Optional stable payment key"></label>' +
      '<label>Purpose<input name="reference" type="text" maxlength="160" placeholder="Government import / transfer" required></label>' +
      '<button type="submit">Submit bank transfer</button></form>' +
      '<div class="ofx-result" data-gbank-transfer-result role="status">Ready to submit a bank transfer.</div></section>' +
      '<section class="ofx-section"><h4>Currency accounts</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Currency</th><th>Account balance</th><th>Available</th><th>USD value</th><th>Account source</th><th>Updated turn</th></tr></thead><tbody data-gbank-account-rows>' +
      accounts.accounts.map(a => '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td><td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td><td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>').join('') +
      '</tbody></table></div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="currency" role="tabpanel" hidden>' +
      currencyAgreementWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="policy" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Player country banking &amp; trade controls</h4>' +
      '<form class="ofx-form" data-gbank-action="policy">' +
      '<label>Import tariff (%)<input name="importTariffPct" type="number" min="0" max="' + Number(rules.maximumImportTariffPct || 80) + '" step="0.1" value="' + esc(String(policy.importTariffPct)) + '" required></label>' +
      '<label>Default payment delay (turns)<input name="defaultPaymentDelayTurns" type="number" min="0" max="' + Number(rules.maximumTransferDelayTurns || 365) + '" step="1" value="' + esc(String(policy.defaultPaymentDelayTurns)) + '" required></label>' +
      '<label>Correspondent limit (USD)<input name="correspondentLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.correspondentLimitUsd)) + '" required></label>' +
      '<label>Daily transfer limit (USD)<input name="dailyTransferLimitUsd" type="number" min="1" step="any" value="' + esc(String(policy.dailyTransferLimitUsd)) + '" required></label>' +
      '<label>Counterparty-risk tolerance (0–100)<input name="counterpartyRiskTolerancePct" type="number" min="0" max="100" step="1" value="' + esc(String(policy.counterpartyRiskTolerancePct)) + '" required></label>' +
      '<button type="submit">Save banking policy</button></form>' +
      '<div class="ofx-result" data-gbank-policy-result role="status">Banking policy settings for the selected country.</div></section>' +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="international-finance" role="tabpanel" hidden>' +
      institutionWorkspaceUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="central-banks" role="tabpanel" hidden>' +
      centralBankDirectoryUi() +
      '</section>' +
      '<section class="ib-view-panel" data-gbank-view-panel="audit-ledger" role="tabpanel" hidden>' +
      '<section class="ofx-section"><h4>Recent Government Banking ledger</h4><div class="ofx-table-scroll"><table class="ofx-table"><thead><tr><th>Turn</th><th>Transaction</th><th>From → To</th><th>Amount</th><th>USD notional</th><th>Fee / tariff</th><th>Status</th></tr></thead><tbody data-gbank-ledger-rows>' +
      renderLedgerRows(12) + '</tbody></table></div></section>' +
      '</section></section>';
  }
  function renderLedgerRows(maximum) {
    const bank = bankingState(true);
    return (bank.ledger || []).slice(-(maximum || 12)).reverse().map(row => {
      const from = row.sourceCountryCode || row.buyerCountryCode || '—';
      const to = row.destinationCountryCode || row.sellerCountryCode || '—';
      return '<tr><td>' + esc(row.turn) + '</td><td>' + esc(row.type || '') + '</td><td>' + esc(from + ' → ' + to) + '</td>' +
        '<td>' + esc(qty(row.amount, 3) + ' ' + (row.fromCurrencyCode || row.currencyCode || '')) + '</td>' +
        '<td>' + esc(money(row.amountUsd ?? row.buyerDebitUsd ?? row.sellerCreditUsd)) + '</td>' +
        '<td>' + esc(money(row.feeUsd ?? row.tariffUsd)) + '</td><td>' + esc(row.status || 'POSTED') + '</td></tr>';
    }).join('') || '<tr><td colspan="7">No Government Banking transactions.</td></tr>';
  }
  async function renderInternationalBankingPanel(host) {
    if (!host || typeof host.innerHTML === 'undefined') {
      return { ok:false, code:'INTERNATIONAL_BANKING_HOST_REQUIRED' };
    }
    try {
      if (!initialized) await init();
    } catch (error) {
      return { ok:false, code:'INTERNATIONAL_BANKING_INIT_FAILED', message:String(error && error.message || error) };
    }
    if (!initialized) return { ok:false, code:'INTERNATIONAL_BANKING_NOT_READY' };
    host.setAttribute('data-gbank-international-host', 'true');
    host.innerHTML = policyUi(host);
    bindPanelEvents();
    return { ok:true, countryRosterCount:centralBankRoster.length, institutionCount:getInstitutionCatalog().length };
  }

  function renderPanel() {
    if (!g.document || !initialized) return false;
    const content = g.document.getElementById('ministry-dashboard-content');
    const fxPanel = content && content.querySelector('[data-ofx-panel]');
    const host = fxPanel && fxPanel.querySelector('[data-gbank-panel]');
    if (!fxPanel || host) return false;
    fxPanel.insertAdjacentHTML('beforeend', policyUi(fxPanel));
    bindPanelEvents();
    return true;
  }
  function queueRender() {
    if (panelQueued) return;
    panelQueued = true;
    const run = function () { panelQueued = false; renderPanel(); };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function setBankingTab(root,buttonAttribute,panelAttribute,selectedValue){
    if(!root||typeof root.querySelectorAll!=='function')return false;
    const buttons=Array.from(root.querySelectorAll('['+buttonAttribute+']'));
    const panels=Array.from(root.querySelectorAll('['+panelAttribute+']'));
    buttons.forEach(button=>{
      const active=button.getAttribute(buttonAttribute)===selectedValue;
      button.classList.toggle('is-active',active);
      button.setAttribute('aria-selected',active?'true':'false');
    });
    panels.forEach(panel=>{panel.hidden=panel.getAttribute(panelAttribute)!==selectedValue;});
    return true;
  }

  function bindPanelEvents() {
    if (!g.document || g.document.__omegaGovernmentBankingBound) return;
    g.document.__omegaGovernmentBankingBound = true;
    g.document.addEventListener('submit', function (event) {
      const form = event.target;
      const action = form && form.getAttribute && form.getAttribute('data-gbank-action');
      if (!action) return;
      event.preventDefault();
      const panel = (form && typeof form.closest === 'function' && form.closest('[data-gbank-panel]')) ||
        g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
      const data = {};
      Array.from(form.elements || []).forEach(el => { if (el && el.name) data[el.name] = el.value; });
      const institutionOutput = panel && panel.querySelector('[data-gbank-institution-result]');
      if (action === 'institution-request') {
        const parts=String(data.programKey||'').split(':');
        data.institutionId=parts[0]||'';data.programId=parts[1]||'';
        data.amountUsd=num(data.amountUsd);data.annualInterestRatePct=num(data.annualInterestRatePct);
        data.termYears=num(data.termYears);data.graceYears=num(data.graceYears);
        const result=requestInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Application reviewed: '+String(result.application?.status||result.code).replace(/_/g,' ')+'. Privately routed to '+String(result.application?.routedToCountryCount||0)+' other country banking inboxes. '+String(result.application?.decisionReason||result.message||'')
            :'Application rejected: '+String(result&&result.code||'UNKNOWN')+'. '+String(result&&result.message||result&&result.application&&result.application.decisionReason||'');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-accept') {
        const result=acceptInstitutionOffer(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution offer accepted. Funds were posted to Finance Treasury and sovereign debt.'
            :'Offer acceptance failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if (action === 'institution-repay') {
        data.amountUsd=num(data.amountUsd);
        const result=repayInstitutionFinance(data);
        if(institutionOutput){
          institutionOutput.textContent=result&&result.ok
            ?'Institution repayment posted. Treasury and national debt were updated.'
            :'Repayment failed: '+String(result&&result.code||'UNKNOWN');
          institutionOutput.classList.toggle('is-error',!result||result.ok!==true);
          institutionOutput.classList.toggle('is-ok',!!result&&result.ok===true);
        }
      } else if(action==='bilateral-request'){
        data.amountUsd=num(data.amountUsd);
        const result=requestCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Request sent to '+String(result.request?.lenderCountryName||result.request?.lenderCountryCode)+'. Current status: waiting for lender response.':'Request rejected: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-offer'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'OFFER'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan offer issued at '+String(result.request?.annualInterestRatePct)+'% for '+String(result.request?.termYears)+' years. Borrower acceptance is still required.':'Offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-reject'){
        const result=respondToCountryLoanRequest(Object.assign({},data,{decision:'REJECT'})),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'The country loan request was rejected. No Treasury balance changed.':'Decision failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);}
      } else if(action==='bilateral-counter'){
        ['amountUsd','annualInterestRatePct','termYears','graceYears'].forEach(key=>{data[key]=num(data[key]);});
        const result=counterCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok
          ?'Counter-offer sent. The NPC lender will evaluate your amount, rate and repayment term under its 3–7% policy. No money has moved.'
          :'Counter-offer rejected: '+String(result&&result.code||'UNKNOWN')+' '+String(result&&result.assessment?.reasons?.join(' ')||'');
          output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-accept'){
        const result=acceptCountryLoanOffer(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Loan accepted. '+money(result.contract?.originalPrincipalUsd)+' was debited from the lender Treasury and credited to this country&#39;s Treasury; both Finance ledgers and sovereign debt were updated.':'Acceptance failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if(action==='bilateral-repay'){
        data.amountUsd=num(data.amountUsd);
        const result=repayCountryLoan(data),output=panel&&panel.querySelector('[data-gbank-bilateral-result]');
        if(output){output.textContent=result&&result.ok?'Repayment posted to both country Finance ledgers. Principal and interest were separated.':'Repayment failed: '+String(result&&result.code||'UNKNOWN');output.classList.toggle('is-error',!result||result.ok!==true);output.classList.toggle('is-ok',!!result&&result.ok===true);}
      } else if (action === 'transfer') {
        data.amount = num(data.amount); data.paymentDelayTurns = num(data.paymentDelayTurns);
        const result = settleTransfer(data, false);
        const output = panel && panel.querySelector('[data-gbank-transfer-result]');
        if (output) {
          output.textContent = result && result.ok
            ? (result.pending ? 'Payment scheduled for turn ' + result.dueTurn + '. Funds are held and cannot be spent twice.'
              : 'Payment settled. Transaction ' + result.transactionId + ' was recorded with an auditable FX quote.')
            : 'Payment rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      } else if (action === 'currency-proposal') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),partner=resolveProfile(data.partnerCountryId);
        const output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const role=String(data.playerRole||'BUYER').toUpperCase();
        const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
        const terms={
          buyerCountryId:profileId(buyer),sellerCountryId:profileId(seller),
          buyerCurrencyCode:String(data.buyerCurrencyCode||'').trim().toUpperCase(),
          sellerCurrencyCode:String(data.sellerCurrencyCode||'').trim().toUpperCase(),
          buyerRateLocalPerUsd:num(data.buyerRateLocalPerUsd),sellerRateLocalPerUsd:num(data.sellerRateLocalPerUsd),
          effectiveTurn:num(data.effectiveTurn),expiresTurn:num(data.expiresTurn),
          paymentTerms:{method:String(data.paymentMethod||'BANK_TRANSFER'),timing:'PER_TRANSACTION',paymentDelayTurns:num(data.paymentDelayTurns)}
        };
        const result=bta&&player&&partner&&typeof bta.proposeCurrencyAgreement==='function'
          ?bta.proposeCurrencyAgreement(profileId(player),terms)
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Currency proposal sent to '+String(partner.name||profileId(partner))+'. Both countries must retain matching active terms before non-USD settlement.'
            :'Currency proposal rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-accept') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.acceptCurrencyAgreement==='function'
          ?bta.acceptCurrencyAgreement(profileId(player),String(data.proposalId||''))
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency agreement is active on both country ledgers. New requests may explicitly select agreement '+String(result.agreement?.agreementId||'')+'.'
            :'Agreement acceptance rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'currency-reject') {
        const bta=bilateralCurrencyApi(),player=playerProfile(),output=panel&&panel.querySelector('[data-gbank-currency-result]');
        const result=bta&&player&&typeof bta.rejectCurrencyAgreement==='function'
          ?bta.rejectCurrencyAgreement(profileId(player),String(data.proposalId||''),'PLAYER_DECLINED')
          :{accepted:false,reason:'BILATERAL_CURRENCY_AUTHORITY_UNAVAILABLE'};
        if(output){
          output.textContent=result&&result.accepted
            ?'Bilateral currency proposal declined. No settlement terms or currency balances were changed.'
            :'Proposal decline rejected: '+String(result&&result.reason||'UNKNOWN_ERROR');
          output.classList.toggle('is-error',!result||result.accepted!==true);
          output.classList.toggle('is-ok',!!result&&result.accepted===true);
        }
      } else if (action === 'policy') {
        ['importTariffPct','defaultPaymentDelayTurns','correspondentLimitUsd','dailyTransferLimitUsd','counterpartyRiskTolerancePct'].forEach(k => { data[k] = num(data[k]); });
        const result = updateTradePolicy({ ...data, countryId: profileId(playerProfile()) });
        const output = panel && panel.querySelector('[data-gbank-policy-result]');
        if (output) {
          output.textContent = result && result.ok ? result.message : 'Policy rejected: ' + String(result && result.code || 'UNKNOWN_ERROR');
          output.classList.toggle('is-error', !result || result.ok !== true);
          output.classList.toggle('is-ok', !!result && result.ok === true);
        }
      }
      const refreshByAction = {
        'institution-request':['institutions'],
        'institution-accept':['accounts','ledger','institutions','loanPolicy'],
        'institution-repay':['accounts','ledger','institutions','loanPolicy'],
        'bilateral-request':['bilateral'],
        'bilateral-offer':['bilateral'],
        'bilateral-reject':['bilateral'],
        'bilateral-counter':['bilateral'],
        'bilateral-accept':['accounts','ledger','bilateral','loanPolicy'],
        'bilateral-repay':['accounts','ledger','bilateral','loanPolicy'],
        'transfer':['accounts','ledger'],
        'currency-proposal':['currency'],
        'currency-accept':['currency'],
        'currency-reject':['currency'],
        'policy':['loanPolicy']
      };
      queuePanelRefresh(refreshByAction[action] || ['accounts','ledger']);
    });
    g.document.addEventListener('toggle', function(event){
      const details=event&&event.target;
      if(!details||!details.matches||!details.matches('[data-gbank-domestic-bank-directory]')||!details.open)return;
      const rows=details.querySelector('[data-gbank-domestic-bank-rows]');
      if(rows&&details.getAttribute('data-loaded-revision')!==String(bankingDataRevision)){
        rows.innerHTML=renderDomesticBankDirectoryRows();
        details.setAttribute('data-loaded-revision',String(bankingDataRevision));
      }
    },true);
    g.document.addEventListener('input', function (event) {
      const el=event.target;
      if(el&&el.matches&&el.matches('[data-gbank-economic-search]')){
        const panel=(el&&el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]')||g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-economic-rows]');
        if(rows)rows.innerHTML=renderEconomicCountryRows(el.value);
      }
      if(el&&el.matches&&el.matches('[data-gbank-central-search]')){
        const panel=g.document.getElementById('ministry-dashboard-content')?.querySelector('[data-gbank-panel]');
        const rows=panel&&panel.querySelector('[data-gbank-central-rows]');
        if(rows)rows.innerHTML=renderCentralBankRows(el.value);
      }
    });
    g.document.addEventListener('toggle',function(event){
      const details=event.target;
      if(!details||!details.matches||!details.open)return;
      if(details.matches('[data-gbank-ranking-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rankings=getInternationalBankingRankings();
          const donorRows=details.querySelector('[data-gbank-donor-ranking]');
          const stableRows=details.querySelector('[data-gbank-stability-ranking]');
          if(donorRows)donorRows.innerHTML=renderDonorRankingRows(rankings.topDonors);
          if(stableRows)stableRows.innerHTML=renderStabilityRankingRows(rankings.mostStable);
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-economic-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(economicBoardRevision)){
          const rows=details.querySelector('[data-gbank-economic-rows]');
          const search=details.querySelector('[data-gbank-economic-search]');
          if(rows)rows.innerHTML=renderEconomicCountryRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(economicBoardRevision));
        }
      }else if(details.matches('[data-gbank-central-directory]')){
        if(details.getAttribute('data-loaded-revision')!==String(centralBankRevision)){
          const rows=details.querySelector('[data-gbank-central-rows]');
          const search=details.querySelector('[data-gbank-central-search]');
          if(rows)rows.innerHTML=renderCentralBankRows(search&&search.value||'');
          details.setAttribute('data-loaded-revision',String(centralBankRevision));
        }
      }
    },true);
    g.document.addEventListener('click', function (event) {
      const mainTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-view-tab]');
      if(mainTab){
        const root=mainTab.closest&&mainTab.closest('[data-gbank-panel]');
        setBankingTab(root,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainTab.getAttribute('data-gbank-view-tab')||'overview'));
        return;
      }
      const workspaceTab=event.target&&event.target.closest&&event.target.closest('[data-gbank-workspace-tab]');
      if(workspaceTab){
        const workspace=workspaceTab.closest&&workspaceTab.closest('[data-gbank-institution-workspace]');
        setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
          String(workspaceTab.getAttribute('data-gbank-workspace-tab')||'overview'));
        return;
      }
      const jump=event.target&&event.target.closest&&event.target.closest('[data-gbank-jump]');
      if(jump){
        event.preventDefault();
        const targetId=String(jump.getAttribute('data-gbank-jump')||'');
        const panel=jump.closest&&jump.closest('[data-gbank-panel]');
        const target=(panel&&panel.querySelector('#'+targetId))||g.document.getElementById(targetId);
        const mainView=target&&target.closest&&target.closest('[data-gbank-view-panel]');
        if(mainView&&mainView.hidden)setBankingTab(panel,'data-gbank-view-tab','data-gbank-view-panel',
          String(mainView.getAttribute('data-gbank-view-panel')||'overview'));
        const workspaceView=target&&target.closest&&target.closest('[data-gbank-workspace-view]');
        if(workspaceView&&workspaceView.hidden){
          const workspace=workspaceView.closest&&workspaceView.closest('[data-gbank-institution-workspace]');
          setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view',
            String(workspaceView.getAttribute('data-gbank-workspace-view')||'overview'));
        }
        if(target&&typeof target.scrollIntoView==='function')target.scrollIntoView({behavior:'smooth',block:'center'});
        const focusTarget=target&&target.querySelector&&target.querySelector('input,select,button');
        if(focusTarget&&typeof focusTarget.focus==='function')focusTarget.focus();
        return;
      }
      const button=event.target&&event.target.closest&&event.target.closest('[data-gbank-open-worldbank]');
      if(!button)return;
      event.preventDefault();
      const panel=button.closest&&button.closest('[data-gbank-panel]');
      const host=panel&&panel.querySelector('[data-gbank-worldbank-host]');
      const wb=worldBankApi();
      if(!host||!wb||typeof wb.renderToHost!=='function'){
        if(host)host.textContent='World Bank loan desk is unavailable in this session. The International Bank application ledger remains available above.';
        return;
      }
      host.hidden=false;
      const workspace=button.closest&&button.closest('[data-gbank-institution-workspace]');
      setBankingTab(workspace,'data-gbank-workspace-tab','data-gbank-workspace-view','world-bank');
      button.disabled=true;
      Promise.resolve(wb.renderToHost(host,'lend')).then(function(result){
        button.disabled=false;
        if(!result||result.ok!==true)host.textContent='World Bank loan desk could not be opened: '+String(result&&result.message||result&&result.code||'RUNTIME_UNAVAILABLE');
        else if(host.scrollIntoView)host.scrollIntoView({behavior:'smooth',block:'start'});
      }).catch(function(error){
        button.disabled=false;
        host.textContent='World Bank loan desk could not be opened: '+String(error&&error.message||error||'UNKNOWN_ERROR');
      });
    });
    g.document.addEventListener('change', function (event) {
      const el = event.target;
      if(el&&el.matches&&el.matches('[data-gbank-policy-country]')){
        const panel=(el.closest&&el.closest('[data-gbank-panel]'))||g.document.querySelector('[data-gbank-international-host]');
        const preview=panel&&panel.querySelector('[data-gbank-loan-policy-preview]');
        if(preview)preview.innerHTML=renderCountryLoanPolicy(el.value);
      }
      if (el && el.matches && el.matches('[data-gbank-action="transfer"] select[name="destinationCountryId"]')) {
        const target = resolveProfile(el.value);
        const to = g.document.querySelector('[data-gbank-action="transfer"] select[name="toCurrencyCode"]');
        if (target && to) to.value = currencyCode(target) || USD;
      }
      const currencyForm=el&&el.closest&&el.closest('[data-gbank-action="currency-proposal"]');
      if(currencyForm&&el.matches&&el.matches('select[name="partnerCountryId"],select[name="playerRole"],select[name="buyerCurrencyCode"],select[name="sellerCurrencyCode"]')){
        const partner=resolveProfile(currencyForm.querySelector('[name="partnerCountryId"]')?.value);
        const player=playerProfile(),role=String(currencyForm.querySelector('[name="playerRole"]')?.value||'BUYER').toUpperCase();
        if(partner&&player&&(el.name==='partnerCountryId'||el.name==='playerRole')){
          const buyer=role==='SELLER'?partner:player,seller=role==='SELLER'?player:partner;
          const buyerCode=currencyCode(buyer)||USD,sellerCode=currencyCode(seller)||USD;
          currencyForm.querySelector('[name="buyerCurrencyCode"]').value=buyerCode;
          currencyForm.querySelector('[name="sellerCurrencyCode"]').value=sellerCode;
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(buyerCode)??'';
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(sellerCode)??'';
        }else if(el.name==='buyerCurrencyCode'){
          currencyForm.querySelector('[name="buyerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }else if(el.name==='sellerCurrencyCode'){
          currencyForm.querySelector('[name="sellerRateLocalPerUsd"]').value=currencyRateLocalPerUsd(el.value)??'';
        }
      }
    });
  }
  const DEFAULT_PANEL_REFRESH_SECTIONS = Object.freeze([
    'accounts','ledger','loanPolicy','bilateral','institutions','currency'
  ]);
  function queuePanelRefresh(sections, countryCode, globalRefresh) {
    const requested = Array.isArray(sections) ? sections
      : typeof sections === 'string' ? [sections] : DEFAULT_PANEL_REFRESH_SECTIONS;
    requested.forEach(section => {
      const name = String(section || '').trim();
      if (name) panelRefreshPendingSections.add(name);
    });
    if (Array.isArray(countryCode)) countryCode.forEach(code => {
      if (code) panelRefreshPendingCountryCodes.add(norm(code));
    });
    else if (countryCode) panelRefreshPendingCountryCodes.add(norm(countryCode));
    if (globalRefresh === true) panelRefreshPendingGlobal = true;
    if (panelRefreshQueued) return;
    panelRefreshQueued = true;
    const run = function () {
      panelRefreshQueued = false;
      const options = {
        sections:Array.from(panelRefreshPendingSections),
        countryCodes:Array.from(panelRefreshPendingCountryCodes),
        global:panelRefreshPendingGlobal
      };
      panelRefreshPendingSections.clear();
      panelRefreshPendingCountryCodes.clear();
      panelRefreshPendingGlobal = false;
      refreshPanel(options);
    };
    if (typeof g.requestAnimationFrame === 'function') g.requestAnimationFrame(run);
    else if (typeof g.setTimeout === 'function') g.setTimeout(run, 0);
    else run();
  }
  function refreshCentralBankCountryRow(panel, countryCode, searchValue) {
    const body = panel && panel.querySelector('[data-gbank-central-rows]');
    if (!body || !countryCode) return;
    ensureCentralBankCacheKey();
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-central-country="'+safeCode+'"]');
    const row = getCachedCentralBank(countryCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.centralBankName+' '+row.currencyCode).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderCentralBankRow(row);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshEconomicCountryRow(panel, countryCode, searchValue, rankingSnapshot) {
    const body = panel && panel.querySelector('[data-gbank-economic-rows]');
    if (!body || !countryCode) return;
    const safeCode = String(countryCode).replace(/[^A-Z0-9]/g,'');
    const existing = body.querySelector('[data-gbank-economic-country="'+safeCode+'"]');
    const rankings = rankingSnapshot || getInternationalBankingRankings();
    const row = rankings.allCountries.find(item => item && norm(item.countryCode) === safeCode);
    const query = norm(searchValue || '');
    const matches = row && (!query || norm(row.countryName+' '+row.countryCode+' '+row.iso2+' '+row.continent).includes(query));
    if (!matches) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    const markup = renderEconomicCountryRows(safeCode, rankings);
    if (existing) existing.outerHTML = markup;
    else body.insertAdjacentHTML('beforeend', markup);
  }
  function refreshPanel(options) {
    if (g.Game && g.Game.Map && g.Game.Map.__omegaMapUiActive === true) return;
    const content = g.document && g.document.getElementById('ministry-dashboard-content');
    const panel = (g.document && g.document.querySelector && g.document.querySelector('[data-gbank-international-host]')) ||
      (content && content.querySelector('[data-gbank-panel]'));
    if (!panel) return;
    const requested = new Set(options && Array.isArray(options.sections) ? options.sections : DEFAULT_PANEL_REFRESH_SECTIONS);
    const wants = section => requested.has('*') || requested.has(section);
    const countryCodes = options && Array.isArray(options.countryCodes) ? options.countryCodes : [];
    const globalRefresh = !!(options && options.global);
    let rankingSnapshot = null;
    const getRankingSnapshot = function () {
      if (!rankingSnapshot) rankingSnapshot = getInternationalBankingRankings();
      return rankingSnapshot;
    };
    panelRefreshCount += 1;
    panelRefreshLastSections = Array.from(requested);

    if (wants('accounts')) {
      const summary = accountSummary(playerProfile());
      const rows = panel.querySelector('[data-gbank-account-rows]');
      if (summary && rows) rows.innerHTML = summary.accounts.map(a =>
        '<tr><td>' + esc(a.currencyCode + ' · ' + a.currencyName) + '</td><td>' + esc(qty(a.balance, 4)) + '</td>' +
        '<td>' + esc(qty(a.availableBalance, 4)) + '</td><td>' + esc(money(a.usdValue)) + '</td>' +
        '<td>' + esc(a.source || 'UNKNOWN') + '</td><td>' + esc(a.lastUpdatedTurn) + '</td></tr>'
      ).join('');
    }
    if (wants('ledger')) {
      const ledger = panel.querySelector('[data-gbank-ledger-rows]');
      if (ledger) ledger.innerHTML = renderLedgerRows(12);
    }
    if (wants('loanPolicy')) {
      const policyCountry = panel.querySelector('[data-gbank-policy-country]');
      const policyPreview = panel.querySelector('[data-gbank-loan-policy-preview]');
      if (policyCountry && policyPreview)
        policyPreview.innerHTML = renderCountryLoanPolicy(policyCountry.value || profileId(playerProfile()));
    }
    if (wants('domesticBanks')) {
      const domesticBankRows = panel.querySelector('[data-gbank-domestic-bank-rows]');
      const domesticBankDirectory = panel.querySelector('[data-gbank-domestic-bank-directory]');
      if (domesticBankRows && domesticBankDirectory && domesticBankDirectory.open &&
          domesticBankDirectory.getAttribute('data-loaded-revision') !== String(bankingDataRevision)) {
        domesticBankRows.innerHTML = renderDomesticBankDirectoryRows();
        domesticBankDirectory.setAttribute('data-loaded-revision', String(bankingDataRevision));
      }
    }
    if (wants('bilateral')) {
      const bilateralOutbox = panel.querySelector('[data-gbank-bilateral-outbox-rows]');
      if (bilateralOutbox) bilateralOutbox.innerHTML = renderBilateralSentRequests();
      const bilateralInbox = panel.querySelector('[data-gbank-bilateral-inbox]');
      if (bilateralInbox) bilateralInbox.innerHTML = renderBilateralIncomingRequests();
      const bilateralOffers = panel.querySelector('[data-gbank-bilateral-offer-rows]');
      if (bilateralOffers) bilateralOffers.innerHTML = renderBilateralReceivedOffers();
      const bilateralContracts = panel.querySelector('[data-gbank-bilateral-contracts]');
      if (bilateralContracts) bilateralContracts.innerHTML = renderBilateralLoanContracts();
    }
    if (wants('institutions')) {
      const applications = panel.querySelector('[data-gbank-institution-applications]');
      if (applications) applications.innerHTML = renderInstitutionApplicationRows();
      const contracts = panel.querySelector('[data-gbank-institution-contracts]');
      if (contracts) contracts.innerHTML = renderInstitutionContractRows();
    }
    if (wants('rankings')) {
      const rankingDirectory = panel.querySelector('[data-gbank-ranking-directory]');
      if (rankingDirectory && rankingDirectory.open &&
          rankingDirectory.getAttribute('data-loaded-revision') !== String(economicBoardRevision)) {
        const rankings = getRankingSnapshot();
        const donorRows = panel.querySelector('[data-gbank-donor-ranking]');
        if (donorRows) donorRows.innerHTML = renderDonorRankingRows(rankings.topDonors);
        const stableRows = panel.querySelector('[data-gbank-stability-ranking]');
        if (stableRows) stableRows.innerHTML = renderStabilityRankingRows(rankings.mostStable);
        rankingDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('economic')) {
      const economicDirectory = panel.querySelector('[data-gbank-economic-directory]');
      const economicRows = panel.querySelector('[data-gbank-economic-rows]');
      const economicSearch = panel.querySelector('[data-gbank-economic-search]');
      if (economicDirectory && economicDirectory.open && economicRows) {
        if (globalRefresh || economicDirectory.getAttribute('data-loaded-revision') === null) {
          const rankings = getRankingSnapshot();
          economicRows.innerHTML = renderEconomicCountryRows(economicSearch && economicSearch.value || '', rankings);
        } else if (countryCodes.length) {
          const rankings = getRankingSnapshot();
          countryCodes.forEach(code => refreshEconomicCountryRow(panel, code,
            economicSearch && economicSearch.value || '', rankings));
          updateEconomicCountryRankCells(panel, rankings);
        }
        economicDirectory.setAttribute('data-loaded-revision', String(economicBoardRevision));
      }
    }
    if (wants('currency')) {
      const currencyActive = panel.querySelector('[data-gbank-currency-active-rows]');
      if (currencyActive) currencyActive.innerHTML = renderCurrencyAgreementActiveRows();
      const currencyInbox = panel.querySelector('[data-gbank-currency-inbox]');
      if (currencyInbox) currencyInbox.innerHTML = renderCurrencyAgreementInbox();
      const currencyOutbox = panel.querySelector('[data-gbank-currency-outbox-rows]');
      if (currencyOutbox) currencyOutbox.innerHTML = renderCurrencyAgreementOutboxRows();
    }
    if (wants('economicFx')) refreshEconomicBoardFxRates(panel);
    if (wants('centralBankFx')) refreshCentralBankFxRates(panel);
    if (wants('centralBanks')) {
      const centralDirectory = panel.querySelector('[data-gbank-central-directory]');
      const centralRows = centralDirectory && centralDirectory.querySelector('[data-gbank-central-rows]');
      const centralSearch = centralDirectory && centralDirectory.querySelector('[data-gbank-central-search]');
      if (centralRows && centralDirectory.open) {
        if (globalRefresh || centralDirectory.getAttribute('data-loaded-revision') === null) {
          centralRows.innerHTML = renderCentralBankRows(centralSearch && centralSearch.value || '');
        } else {
          countryCodes.forEach(code => refreshCentralBankCountryRow(panel, code, centralSearch && centralSearch.value || ''));
        }
        centralDirectory.setAttribute('data-loaded-revision', String(centralBankRevision));
      }
      const centralHeading = panel.querySelector('[data-gbank-central-directory] summary');
      if (centralHeading) centralHeading.textContent = 'National central bank register · ' + centralBankRoster.length + ' / 197 countries';
    }
  }
  function installObserver() {
    if (!g.document || panelObserver || typeof g.MutationObserver !== 'function') return;
    const content = g.document.getElementById('ministry-dashboard-content');
    if (!content) return;
    panelObserver = new g.MutationObserver(function () {
      const now = g.document.getElementById('ministry-dashboard-content');
      if (now && now.querySelector('[data-ofx-panel]') && !now.querySelector('[data-gbank-panel]')) queueRender();
    });
    panelObserver.observe(content, { childList: true, subtree: true });
  }
  function reconcileKnownCountry(countryValue, options) {
    const profile = countryValue && typeof countryValue === 'object'
      ? countryValue : resolveProfile(countryValue);
    if (!profile) return { ok:false, skipped:true, code:'COUNTRY_NOT_FOUND' };
    const bank = bankingState(false);
    const books = bank && bank.accountsByCountry;
    const id = profileId(profile);
    // Reconcile only an account book that already exists. Never create every
    // country's banking state just because one Finance record changed.
    if (!obj(books && books[id]))
      return { ok:true, skipped:true, code:'BANK_ACCOUNT_NOT_MATERIALIZED', countryCode:id };
    return reconcileCountry(profile, options || {});
  }
  function invalidateBankingReadCaches(countryValue) {
    if (countryValue) return markCountryEconomicBoardDirty(countryValue);
    bankingDataRevision += 1;
    markAllEconomicBoardDirty();
    return true;
  }
  function revalueOrReconcileAll() {
    const results = [];
    for (const p of profiles) {
      try {
        if (!obj(bankingState(false).accountsByCountry[profileId(p)])) continue;
        // A Finance cash delta outside Government Banking (payroll, spending, new receipts)
        // is preserved and explicitly reconciled into the USD clearing sub-account.
        results.push({ countryCode: profileId(p), result: reconcileCountry(p) });
      } catch (error) { results.push({ countryCode: profileId(p), error: String(error && error.message || error) }); }
    }
    return results;
  }
  function diagnostics() {
    const bank = bankingState(true);
    const accounts = Object.values(bank.accountsByCountry || {});
    const pending = Object.values(bank.pendingTransfers || {}).filter(x => x.status === 'PENDING').length
      + Object.values(bank.pendingTradeSettlements || {}).filter(x => x.status === 'PENDING').length;
    const ids = Object.keys(bank.idempotency || {});
    return {
      version: VERSION, initialized, profileCount: profiles.length,
      countryAccountBooks: accounts.length,
      currencyAccountCount: accounts.reduce((sum, b) => sum + Object.keys(b.accounts || {}).length, 0),
      pendingPayments: pending, idempotencyKeys: ids.length,
      settledTransactions: (bank.ledger || []).filter(x => x.status === 'SETTLED').length,
      ledgerCount: (bank.ledger || []).length, heldEscrowUsd: num(bank.pendingEscrowUsd) || 0,
      fxReferenceRateDate: bank.fxMarket && bank.fxMarket.referenceRateDate || null,
      playerCountryCode: playerProfile() && profileId(playerProfile()),
      clearingBaseCurrency: USD,
      tradeSettlementIntegration: typeof api.prepareTradeSettlement === 'function',
      centralBankRosterCount:centralBankRoster.length,
      centralBankRegistryReady:centralBankRoster.length===197,
      institutionCount:getInstitutionCatalog().length,
      institutionApplications:(institutionNetwork(false)?.applications||[]).length,
      reconciliationScope:'AFFECTED_COUNTRY_ONLY',
      bankingPanelHeavySectionsLazy:true,
      bankingPanelDataRevision:bankingDataRevision,
      economicBoardRevision,
      economicBoardCachedCountryCount:economicBoardRowsByCountry.size,
      economicBoardDirtyCountryCount:economicBoardDirtyCountries.size,
      economicBoardCountryRowsRecomputed,
      economicBoardLastRecomputedCountryCodes:economicBoardLastRecomputedCountryCodes.slice(),
      centralBankRevision,
      centralBankDirtyCountryCount:centralBankDirtyCountries.size,
      unresolvedFinanceEventCount,
      bankingPanelRefreshCount:panelRefreshCount,
      bankingPanelLastRefreshSections:panelRefreshLastSections.slice(),
      institutionalContracts:(institutionNetwork(false)?.contracts||[]).length,
      institutionNetworkUsesSingleClearingAuthority:true,
      routedNotificationCount:(institutionNetwork(false)?.notificationQueue||[]).length,
      npcLoanNeedCount:(institutionNetwork(false)?.applications||[]).filter(row=>row&&row.source==='NPC_AUTONOMOUS_LOAN_NEED').length,
      economicBoardCountryCount:centralBankRoster.length,
      privateCountryInboxEnabled:true,
      npcRequestsExcludePlayerNotifications:true,
      currentTurn: turn(),
      lastReconciliationErrors: clone((bank.diagnostics && bank.diagnostics.reconciliationErrors) || []).slice(-8)
    };
  }
  async function init() {
    if (initialized) { installObserver(); queueRender(); return diagnostics(); }
    if (initPromise) return initPromise;
    initPromise = (async function () {
      finance = g.OmegaFinanceMinistry || g.Omega && g.Omega.FinanceMinistry || null;
      fx = g.OmegaForexMonetaryEngine || null;
      if (!finance || typeof finance.getProfiles !== 'function') throw new Error('FINANCE_RUNTIME_NOT_READY');
      if (!fx || typeof fx.getRate !== 'function') throw new Error('FX_RUNTIME_NOT_READY');
      if (typeof finance.init === 'function') await finance.init();
      if (typeof fx.init === 'function') await fx.init();
      profiles = finance.getProfiles() || [];
      if (!Array.isArray(profiles) || !profiles.length) throw new Error('ECONOMIC_PROFILE_REGISTRY_EMPTY');
      byId = new Map();
      profiles.forEach(p => [p.name, p.iso3, p.countryCode, p.iso2, p.economyKey].filter(Boolean).forEach(k => byId.set(norm(k), p)));
      const fetcher = typeof g.fetchResilient === 'function'
        ? g.fetchResilient : (url => g.fetch(url + '?v=' + encodeURIComponent(VERSION)).then(res => {
          if (!res || res.ok === false) throw new Error('BANK_RULES_FETCH_FAILED');
          return res.json();
        }));
      try {
        const loaded = await fetcher('government_banking_rules_v1.json');
        if (obj(loaded)) rules = Object.assign({}, DEFAULT_RULES, loaded);
      } catch (_) {}
      try {
        const rosterManifest=await fetcher('minister_country_roster_manifest_v1.json');
        loadCentralBankRoster(rosterManifest);
      } catch (_) {
        centralBankRoster=[];centralBankByCode=new Map();
      }
      const bank = bankingState(true);
      bank.provider = 'OMEGA_SIMULATION_CLEARING';
      bank.initializedTurn = turn();
      bank.referenceDataPolicy = 'OFFICIAL_REFERENCE_RATES_ARE_QUOTES_ONLY';
      profiles.forEach(p => {
        // Create only identities/empty account catalogues at boot; existing Treasury balances
        // are seeded lazily as USD at first use so boot does not build 249 heavy dashboards.
        ensurePolicy(p);
      });
      initialized = true;
      g.Omega = g.Omega || {};
      g.Omega.GovernmentBanking = api;
      g.OmegaGovernmentBanking = api;
      g.addEventListener?.('OMEGA_SIMULATION_TURN_COMMITTED', function (event) {
        processPendingTransfers();
        processInstitutionContracts(event);
        processAutonomousLoanNeeds(event);
        processAutonomousBilateralLoanDecisions(event);
        processBilateralCountryLoanContracts(event);
        reconcileKnownCountry(playerProfile());
        queuePanelRefresh(['accounts','ledger','bilateral','institutions','currency','loanPolicy','rankings','economic']);
      });
      g.addEventListener?.('OMEGA_FX_MARKET_UPDATED', function (event) {
        const d = event && event.detail || {};
        updateFxReference({ provider: 'FRANKFURTER_V2', date: d.referenceRateDate, status: 'SIMULATION_MARKET_UPDATED' });
        const player = playerProfile();
        const playerCode = player && profileId(player);
        queuePanelRefresh(['accounts','currency','economicFx','centralBankFx'], playerCode);
      });
      g.addEventListener?.('OMEGA_FINANCE_STATE_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const profile = resolveProfile(detail.countryCode || detail.iso3 || detail.countryId);
        if (!profile) {
          unresolvedFinanceEventCount += 1;
          return;
        }
        invalidateBankingReadCaches(profile);
        reconcileKnownCountry(profile);
        const player = playerProfile();
        const sections = ['rankings','economic','centralBanks'];
        if (player && profileId(profile) === profileId(player))
          sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections, profileId(profile));
      });
      g.addEventListener?.('OMEGA_WORLD_BANK_LENDING_UPDATED', function (event) {
        const detail = event && event.detail || {};
        const codes = [detail.countryCode, detail.iso3, detail.countryId,
          detail.borrowerCountryCode, detail.lenderCountryCode].filter(Boolean);
        const profilesToRefresh = Array.from(new Set(codes.map(code => resolveProfile(code))
          .filter(Boolean).map(profile => profileId(profile))));
        profilesToRefresh.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const player = playerProfile();
        const playerCode = player && profileId(player);
        const sections = ['institutions','bilateral'];
        if (profilesToRefresh.includes(playerCode)) sections.push('accounts','ledger','loanPolicy');
        queuePanelRefresh(sections.concat(['rankings','economic','centralBanks']), profilesToRefresh);
      });
      // Assessment summaries describe the lending decision cache, not the 197-row
      // economic evidence board. Refresh the visible loan adviser; do not invalidate
      // the economic or central-bank country caches for this aggregate event.
      g.addEventListener?.('OMEGA_WORLD_BANK_ASSESSMENTS_UPDATED', function () {
        queuePanelRefresh(['loanPolicy','institutions']);
      });
      const onCountryMonetaryUpdate = function (event) {
        const detail = event && event.detail || {};
        const code = detail.countryCode || detail.iso3 || detail.countryId;
        const profile = code && resolveProfile(code);
        if (!profile) {
          queuePanelRefresh(['currency','centralBanks']);
          return;
        }
        invalidateBankingReadCaches(profile);
        queuePanelRefresh(['currency','loanPolicy','rankings','economic','centralBanks',
          'economicFx','centralBankFx'], profileId(profile));
      };
      g.addEventListener?.('OMEGA_MONETARY_POLICY_UPDATED', onCountryMonetaryUpdate);
      g.addEventListener?.('OMEGA_FX_INTERVENTION_SETTLED', onCountryMonetaryUpdate);
      const onCountryMacroUpdate = function (event) {
        const detail = event && event.detail || {};
        const values = Array.isArray(detail.updatedCountryCodes) ? detail.updatedCountryCodes
          : [detail.countryCode || detail.countryId || detail.playerCountryCode].filter(Boolean);
        const codes = Array.from(new Set(values.map(value => resolveProfile(value))
          .filter(Boolean).map(profile => profileId(profile))));
        if (!codes.length) return;
        codes.forEach(code => invalidateBankingReadCaches(resolveProfile(code)));
        const sections = ['rankings','economic','centralBanks','loanPolicy'];
        const player = playerProfile();
        if (player && codes.includes(profileId(player))) sections.push('accounts','ledger');
        queuePanelRefresh(sections, codes);
      };
      g.addEventListener?.('OMEGA_MACRO_STABILITY_STATE_UPDATED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_MACRO_STABILITY_TURN_PROCESSED', onCountryMacroUpdate);
      g.addEventListener?.('OMEGA_FINANCE_RUNTIME_READY', function () { init().catch(() => {}); });
      g.addEventListener?.('OMEGA_READY', function () { init().catch(() => {}); });
      installObserver(); queueRender();
      dispatch('OMEGA_GOVERNMENT_BANKING_READY', diagnostics());
      return diagnostics();
    })();
    try { return await initPromise; } finally { if (!initialized) initPromise = null; }
  }
  const api = {
    VERSION, init, diagnostics, renderInternationalBankingPanel, accountSummary, resolveCountry: resolveProfile,
    getTransaction: transactionId => existingTransaction(transactionId),
    quoteTransfer, transfer: (input) => settleTransfer(input, false), convert,
    updateTradePolicy, setRiskProfile, riskScore,
    prepareTradeSettlement, commitTradeSettlement, cancelTradeSettlement,
    getReservedTreasuryUsd, reconcile: reconcileAll, processPendingTransfers,
    fundWorldBankLiquidity: transferWorldBankFunding,
    getCentralBanks, getCentralBank,
    getInstitutionOutstandingBalance,
    getCountryEconomicBoard:countryEconomicBoard,
    getCountryEconomicBoardPage,
    getInternationalBankingRankings,
    getCountryInbox,
    requestCountryLoan,respondToCountryLoanRequest,acceptCountryLoanOffer,counterCountryLoanOffer,repayCountryLoan,
    getCountryBilateralLoans,getCountryBilateralLoanQuote,processAutonomousBilateralLoanDecisions,processBilateralCountryLoanContracts,
    getCountryLoanPolicy,getDomesticBankingSystem,getDomesticBankingDirectory,getCurrentTurn:turn,
    routeFinancingRequest,
    processAutonomousLoanNeeds,
    getInstitutionOutstandingBalance,
    applyCentralBankPolicy, interveneCentralBank,
    getInstitutions:getInstitutionCatalog, getInstitutionNetwork,getInstitutionLoanQuote,
    requestInstitutionFinance, acceptInstitutionOffer, repayInstitutionFinance,
    processInstitutionContracts,
    getCountryAccount: countryValue => accountSummary(countryValue),
    getCountryPolicy: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? policySnapshot(p) : null;
    },
    getState: () => clone(bankingState(true)),
    getCountryBalances: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? accountSummary(p) : null;
    },
    getRiskReport: countryValue => {
      const p = resolveProfile(countryValue);
      return p ? riskScore(p) : null;
    }
  };
  g.Omega = g.Omega || {};
  g.Omega.GovernmentBanking = api;
  g.OmegaGovernmentBanking = api;
  if (g.document) {
    g.addEventListener?.('load', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
    if (g.document.readyState === 'complete' || g.document.readyState === 'interactive')
      Promise.resolve().then(() => init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)));
    else g.document.addEventListener?.('DOMContentLoaded', function () { init().catch(error => console.error('[OMEGA GOVERNMENT BANKING INIT]', error)); }, { once: true });
  }
})(typeof window !== 'undefined' ? window : globalThis);
