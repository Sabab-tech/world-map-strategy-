/* OMEGA International Banking — player workflow UI v2.
 * Presentation adapter only: authoritative lending, Treasury, contracts and ledgers
 * remain owned by the existing Finance, Government Banking and World Bank runtimes.
 */
(function (g) {
  'use strict';

  var VERSION = '2.1.0';
  var bank = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
  if (!bank || typeof bank.renderInternationalBankingPanel !== 'function') return;
  if (bank.__omegaPlayerBankingUiV2) return;

  var originalRender = bank.renderInternationalBankingPanel.bind(bank);
  var worldBank = g.OmegaWorldBankLending || (g.Omega && g.Omega.WorldBankLending);
  var notice = null;
  var selectedLender = 'institution:IMF';
  var activeView = 'overview';
  var bound = false;
  var countryDirectoryCache = null;
  var worldBoardState = {
    rows: [], rankings: null, loading: false, complete: false,
    page: 0, pageSize: 20, search: '', sort: 'gdpUsd',
    referenceUpdatedAt: null, referenceStatus: 'UNAVAILABLE',
    processedCount: 0, pendingCount: 197, totalCount: 197
  };

  function finite(value) {
    var n = typeof value === 'number' ? value : (value == null || value === '' ? NaN : Number(value));
    return Number.isFinite(n) ? n : null;
  }
  function parseAmount(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    var raw = String(value == null ? '' : value).trim().replace(/[,$\s]/g, '');
    var match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(K|M|B|T)?$/i.exec(raw);
    if (!match) return null;
    var multiplier = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[String(match[2] || '').toUpperCase()] || 1;
    var amount = Number(match[1]) * multiplier;
    return Number.isFinite(amount) ? amount : null;
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function money(value) {
    var n = finite(value);
    if (n === null) return 'তথ্য অনুপস্থিত';
    var abs = Math.abs(n), scale = abs >= 1e12 ? 1e12 : abs >= 1e9 ? 1e9 : abs >= 1e6 ? 1e6 : 1;
    var label = scale === 1e12 ? 'T' : scale === 1e9 ? 'B' : scale === 1e6 ? 'M' : '';
    var text;
    try { text = new Intl.NumberFormat('en-US', { maximumFractionDigits: scale === 1 ? 0 : 2 }).format(n / scale); }
    catch (_) { text = String(Math.round(n / scale * 100) / 100); }
    return '$' + text + (label ? ' ' + label : '');
  }
  function number(value, digits) {
    var n = finite(value);
    if (n === null) return 'তথ্য অনুপস্থিত';
    try { return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits == null ? 2 : digits }).format(n); }
    catch (_) { return String(n); }
  }
  function pct(value) {
    var n = finite(value);
    return n === null ? 'তথ্য অনুপস্থিত' : number(n, 2) + '%';
  }
  function statusTone(status) {
    var s = String(status || '').toUpperCase();
    if (['ACTIVE', 'APPROVED_AND_DISBURSED', 'APPROVED_AND_POSTED', 'DISBURSED', 'REPAID'].indexOf(s) >= 0) return 'good';
    if (['REJECTED', 'DEFAULTED', 'EXPIRED', 'CANCELLED', 'ARREARS', 'RECONCILIATION_REQUIRED'].indexOf(s) >= 0) return 'bad';
    return 'wait';
  }
  function statusLabel(status) {
    var labels = {
      APPROVED_PENDING_ACCEPTANCE: 'Offer ready · accept to receive',
      APPROVED_AND_DISBURSED: 'Disbursed',
      APPROVED_AND_POSTED: 'Disbursed',
      REQUESTED: 'Sent · waiting for lender',
      OFFERED: 'Offer received',
      COUNTERED: 'Terms under negotiation',
      DISBURSED: 'Funds transferred',
      ACTIVE: 'Active loan',
      REPAID: 'Fully repaid',
      REJECTED: 'Rejected',
      EXPIRED: 'Expired',
      ARREARS: 'Payment overdue',
      DEFAULTED: 'Defaulted',
      RECONCILIATION_REQUIRED: 'Ledger review required',
      CANCELLED: 'Cancelled'
    };
    var key = String(status || '').toUpperCase();
    return labels[key] || key.replace(/_/g, ' ').toLowerCase();
  }
  function getSnapshot() {
    var account = bank.getCountryAccount ? bank.getCountryAccount() : null;
    var playerCode = account && account.countryCode;
    var countryLoans = playerCode && bank.getCountryBilateralLoans
      ? bank.getCountryBilateralLoans(playerCode) : { requests: [], incomingRequests: [], offersReceived: [], contracts: [] };
    var institutionNetwork = bank.getInstitutionNetwork ? bank.getInstitutionNetwork() : { institutions: [], applications: [], contracts: [] };
    var institutions = bank.getInstitutions ? bank.getInstitutions() : [];
    // The 197-country directory is materialized once, only for the loan form.
    // Switching tabs or submitting a form reuses the cached list.
    var countries = activeView === 'apply'
      ? (countryDirectoryCache || (countryDirectoryCache = bank.getCentralBanks ? bank.getCentralBanks() : [])) : [];
    var policy = playerCode && bank.getCountryLoanPolicy ? bank.getCountryLoanPolicy(playerCode) : null;
    var wbLoans = worldBank && playerCode && worldBank.getLoans ? worldBank.getLoans(playerCode) : [];
    var wbState = worldBank && worldBank.getState ? worldBank.getState() : {};
    var financeRuntime = g.OmegaFinanceMinistry || (g.Omega && g.Omega.FinanceMinistry);
    var financeState = activeView === 'ledger' && financeRuntime && playerCode &&
      typeof financeRuntime.getFinanceState === 'function' ? financeRuntime.getFinanceState(playerCode) : null;
    var wbApps = (wbState && wbState.applications || []).filter(function (row) {
      return row && row.countryCode === playerCode;
    }).map(function (row) {
      var loan = (wbLoans || []).find(function (item) { return item.loanId === row.loanId; });
      return Object.assign({}, row, loan ? {
        annualInterestRatePct: loan.annualInterestRatePct,
        termYears: loan.termYears,
        graceYears: loan.graceYears,
        lastUpdatedTurn: loan.issuedTurn
      } : {});
    });
    var activeInstitution = (institutionNetwork.contracts || []).filter(function (row) {
      return row && !['REPAID', 'CANCELLED'].includes(String(row.status || '').toUpperCase());
    });
    var activeBilateral = (countryLoans.contracts || []).filter(function (row) {
      return row && !['REPAID', 'CANCELLED'].includes(String(row.status || '').toUpperCase());
    });
    var activeWorldBank = (wbLoans || []).filter(function (row) {
      return row && !['REPAID', 'CANCELLED'].includes(String(row.status || '').toUpperCase());
    });
    var outstanding = activeInstitution.reduce(function (sum, row) {
      return sum + Math.max(0, finite(row.outstandingPrincipalUsd) || 0) + Math.max(0, finite(row.accruedInterestUsd) || 0);
    }, 0);
    outstanding += activeBilateral.filter(function (row) { return row.borrowerCountryCode === playerCode; }).reduce(function (sum, row) {
      return sum + Math.max(0, finite(row.outstandingPrincipalUsd) || 0) + Math.max(0, finite(row.accruedInterestUsd) || 0);
    }, 0);
    outstanding += activeWorldBank.reduce(function (sum, row) {
      return sum + Math.max(0, finite(row.outstandingPrincipalUsd) || 0) + Math.max(0, finite(row.accruedInterestUsd) || 0);
    }, 0);
    return {
      account: account,
      playerCode: playerCode,
      currentTurn: bank.getCurrentTurn ? bank.getCurrentTurn() : 0,
      countryLoans: countryLoans,
      institutionNetwork: institutionNetwork,
      institutions: institutions,
      countries: countries,
      policy: policy,
      financeState: financeState,
      wbLoans: wbLoans || [],
      wbApps: wbApps,
      activeInstitution: activeInstitution,
      activeBilateral: activeBilateral,
      activeWorldBank: activeWorldBank,
      outstandingUsd: outstanding,
      activeCount: activeInstitution.length + activeBilateral.filter(function (row) {
        return row.borrowerCountryCode === playerCode;
      }).length + activeWorldBank.length,
      pendingCount: (institutionNetwork.applications || []).filter(function (row) {
        return row && row.status === 'APPROVED_PENDING_ACCEPTANCE';
      }).length + (countryLoans.offersReceived || []).filter(function (row) {
        return row && row.status === 'OFFERED';
      }).length
    };
  }
  function institutionOptionRows(rows) {
    return (rows || []).filter(function (row) { return row && row.id !== 'EU_MFA'; }).map(function (row) {
      return '<option value="institution:' + esc(row.id) + '">' + esc(row.name) + '</option>';
    }).join('');
  }
  function countryOptionRows(rows, playerCode) {
    return (rows || []).filter(function (row) {
      return row && String(row.countryCode || '').toUpperCase() !== String(playerCode || '').toUpperCase();
    }).sort(function (a, b) {
      return String(a.countryName || a.name || '').localeCompare(String(b.countryName || b.name || ''));
    }).map(function (row) {
      var name = row.countryName || row.name || row.countryCode;
      return '<option value="country:' + esc(row.countryCode) + '">' + esc((row.flag || '') + ' ' + name + ' (' + row.countryCode + ')') + '</option>';
    }).join('');
  }
  function worldBankPurpose(value) {
    var aliases = { 'balance-of-payments': 'budget-support', 'energy': 'infrastructure',
      'food-security': 'infrastructure', 'trade-finance': 'infrastructure', 'industrial-development': 'infrastructure' };
    return aliases[value] || value || 'infrastructure';
  }
  function purposeOptions() {
    return '<option value="infrastructure">Infrastructure</option>' +
      '<option value="energy">Energy and power</option>' +
      '<option value="health">Health</option>' +
      '<option value="education">Education</option>' +
      '<option value="climate">Climate resilience</option>' +
      '<option value="food-security">Food security</option>' +
      '<option value="trade-finance">Trade finance</option>' +
      '<option value="balance-of-payments">Balance of payments</option>' +
      '<option value="emergency">Emergency support</option>' +
      '<option value="industrial-development">Industrial development</option>';
  }
  function getInstitution(snapshot, id) {
    return (snapshot.institutions || []).find(function (row) { return row && row.id === id; }) || null;
  }
  function getProgramOptions(institution, purpose) {
    if (!institution) return '';
    var programs = institution.programs || [];
    return programs.map(function (row, index) {
      var selected = row.purpose === purpose || (!programs.some(function (p) { return p.purpose === purpose; }) && index === 0);
      return '<option value="' + esc(institution.id + ':' + row.id) + '"' + (selected ? ' selected' : '') + '>' + esc(row.label) + '</option>';
    }).join('');
  }
  function selectedTerms(snapshot, purpose) {
    var parts = String(selectedLender || 'institution:IMF').split(':');
    if (parts[0] === 'country') {
      var quote = bank.getCountryBilateralLoanQuote
        ? bank.getCountryBilateralLoanQuote(snapshot.playerCode, parts[1]) : null;
      var lenderPolicy = quote && quote.lenderPolicy;
      var lender = lenderPolicy && lenderPolicy.lender;
      if (!quote || !lender) return '<p class="ib2-policy-note">Country lender policy is unavailable.</p>';
      return '<div class="ib2-policy-grid">' +
        policyMetric('Credit & liquidity', quote.eligible && lender.eligible ? 'Eligible' : 'Restricted', quote.eligible && lender.eligible ? 'good' : 'bad') +
        policyMetric('Maximum loan offer', money(quote.assessment && quote.assessment.maximumLoanUsd), '') +
        policyMetric('Available to lend', money(lender.availableToLendUsd), '') +
        policyMetric('Automatic rate', pct(quote.annualInterestRatePct) + ' · bank band 3–7%', '') +
        policyMetric('Repayment term', number(quote.termYears, 0) + ' years', '') +
        policyMetric('Decision window', 'Every 5 game days · 30-day request window', '') + '</div>' +
        '<p class="ib2-policy-note">' + esc(quote.eligible && lender.eligible
          ? 'The selected country assesses your credit and its own available Treasury after reserves. The displayed rate is this lender’s policy quote; final terms may be counter-offered. No funds move until an offer is accepted.'
          : ((quote.assessment && quote.assessment.reasons || []).concat(lender.reasons || []).join(' ') || 'The selected lender is not eligible to extend a loan now.')) + '</p>';
    }
    var institution = getInstitution(snapshot, parts[1]);
    if (!institution) return '<p class="ib2-policy-note">Select a financing institution to view its policy.</p>';
    if (institution.id === 'WORLD_BANK' && worldBank) {
      var assessment = worldBank.assessCountry ? worldBank.assessCountry(snapshot.playerCode) : null;
      var bounds = worldBank.getNegotiationBounds ? worldBank.getNegotiationBounds(snapshot.playerCode, worldBankPurpose(purpose || 'infrastructure')) : null;
      var facility = worldBank.getFacilitySnapshot ? worldBank.getFacilitySnapshot() : null;
      var worldBankEligible = !!(assessment && ['ELIGIBLE', 'CONDITIONAL'].includes(String(assessment.decision || '').toUpperCase())
        && (finite(assessment.maxLoanUsd) || 0) > 0);
      return '<div class="ib2-policy-grid">' +
        policyMetric('Credit assessment', worldBankEligible ? 'Eligible' : 'Not eligible', worldBankEligible ? 'good' : 'bad') +
        policyMetric('Available facility', money(facility && facility.liquidityUsd), '') +
        policyMetric('Your lending ceiling', money(assessment && assessment.maxLoanUsd), '') +
        policyMetric('Automatic rate', pct(bounds && bounds.base && bounds.base.annualInterestRatePct), '') +
        policyMetric('Negotiable rate band', pct(bounds && bounds.minimumRatePct) + ' – ' + pct(bounds && bounds.maximumRatePct), '') +
        policyMetric('Repayment term', number(bounds && bounds.base && bounds.base.termYears, 0) + ' years', '') +
        policyMetric('Grace period', number(bounds && bounds.base && bounds.base.graceYears, 0) + ' years', '') + '</div>' +
        '<p class="ib2-policy-note">' + esc(worldBankEligible
          ? 'World Bank approval is assessed immediately. Successful applications are posted to Treasury and become an active loan without a separate offer-acceptance step.'
          : 'Current World Bank credit policy does not support a new loan for this country. Review the credit decision and lending ceiling before applying.') + '</p>';
    }
    var programSelect = null;
    var program = (institution.programs || []).find(function (row) { return row.purpose === (purpose || 'infrastructure'); })
      || (institution.programs || [])[0];
    var quote = bank.getInstitutionLoanQuote && program
      ? bank.getInstitutionLoanQuote(snapshot.playerCode, institution.id, program.id) : null;
    var assessment = quote && quote.assessment;
    return '<div class="ib2-policy-grid">' +
      policyMetric('Programme', quote && quote.programLabel || (program && program.label) || institution.name, '') +
      policyMetric('Credit eligibility', quote ? (quote.eligible ? 'Eligible' : 'Restricted') : 'Policy unavailable', quote && quote.eligible ? 'good' : 'bad') +
      policyMetric('Available facility', money(quote && quote.availableFacilityUsd), '') +
      policyMetric('Maximum loan', money(quote && quote.amountLimitUsd), '') +
      policyMetric('Automatic rate', pct(quote && quote.annualInterestRatePct), '') +
      policyMetric('Term / grace', number(quote && quote.termYears, 0) + ' years / ' + number(quote && quote.graceYears, 0) + ' years', '') + '</div>' +
      '<p class="ib2-policy-note">' + esc(quote && quote.eligible
        ? 'The automatic rate includes programme funding cost, country risk and loan duration. The proposed rate cannot go below this lender’s policy floor. Funds enter Treasury only after you accept its offer.'
        : (assessment && assessment.reasons || ['This programme is not currently eligible for the selected country.']).join(' ')) + '</p>';
  }
  function policyMetric(label, value, tone) {
    return '<div class="ib2-policy-metric"><small>' + esc(label) + '</small><strong class="' + (tone ? 'is-' + tone : '') + '">' + esc(value) + '</strong></div>';
  }
  function repaymentBreakdown(principal, ratePct, termYears, graceYears, lenderKind, accruedInterestUsd) {
    var p = Math.max(0, parseAmount(principal) || 0);
    var rate = Math.max(0, finite(ratePct) || 0) / 100;
    var term = Math.max(0, finite(termYears) || 0);
    var grace = Math.max(0, Math.min(term, finite(graceYears) || 0));
    var accrued = Math.max(0, finite(accruedInterestUsd) || 0);
    var repaymentYears = Math.max(0, term - grace);
    var mode = String(lenderKind || 'institution').toLowerCase();
    if (p <= 0 || repaymentYears <= 0) {
      return { annual: 0, monthly: 0, total: accrued, interest: accrued,
        graceAnnual: 0, graceMonthly: 0, repaymentYears: repaymentYears };
    }
    var repaymentBase;
    var graceAnnual = 0;
    if (mode === 'world-bank') {
      // World Bank pays interest during grace, then amortises principal.
      repaymentBase = p;
      graceAnnual = p * rate;
    } else if (mode === 'country') {
      // Bilateral contracts accrue simple interest against outstanding principal.
      repaymentBase = p + accrued + (p * rate * grace);
    } else {
      // Institutional contracts compound accrued interest through grace.
      repaymentBase = (p + accrued) * Math.pow(1 + rate, grace);
    }
    var annual = rate <= 0.0000001 ? repaymentBase / repaymentYears
      : repaymentBase * rate / (1 - Math.pow(1 + rate, -repaymentYears));
    var total = annual * repaymentYears + accrued;
    if (mode === 'world-bank') total += graceAnnual * grace;
    return { annual: annual, monthly: annual / 12, total: total,
      interest: Math.max(0, total - p), graceAnnual: graceAnnual,
      graceMonthly: graceAnnual / 12, repaymentYears: repaymentYears };
  }
  function getLenderDefaults(snapshot, purpose, lenderValue, programValue) {
    var parts = String(lenderValue || selectedLender).split(':');
    if (parts[0] === 'country' && bank.getCountryBilateralLoanQuote) {
      var countryQuote = bank.getCountryBilateralLoanQuote(snapshot.playerCode, parts[1]);
      if (!countryQuote || !countryQuote.ok) return null;
      var countryAssessment = countryQuote.assessment || {};
      var countryPolicy = countryQuote.lenderPolicy && countryQuote.lenderPolicy.lender || {};
      return { rate: countryQuote.annualInterestRatePct, minRate: 2, maxRate: 18,
        term: countryQuote.termYears, grace: countryQuote.graceYears,
        maxAmount: Math.min(finite(countryAssessment.maximumLoanUsd) === null ? Infinity : finite(countryAssessment.maximumLoanUsd),
          (finite(snapshot.policy && snapshot.policy.characteristics && snapshot.policy.characteristics.gdpUsd) || 0) * 0.05),
        eligible: countryQuote.eligible && countryPolicy.eligible,
        quote: countryQuote, lenderBand: '3–7%' };
    }
    var institution = getInstitution(snapshot, parts[1]);
    if (!institution) return null;
    if (institution.id === 'WORLD_BANK' && worldBank) {
      var bounds = worldBank.getNegotiationBounds && worldBank.getNegotiationBounds(snapshot.playerCode, worldBankPurpose(purpose || 'infrastructure'));
      var assessment = worldBank.assessCountry && worldBank.assessCountry(snapshot.playerCode);
      if (!bounds || !bounds.base) return null;
      return { rate: bounds.base.annualInterestRatePct, minRate: bounds.minimumRatePct,
        maxRate: bounds.maximumRatePct, term: bounds.base.termYears, grace: bounds.base.graceYears,
        maxAmount: finite(assessment && assessment.maxLoanUsd),
        eligible: !!(assessment && ['ELIGIBLE', 'CONDITIONAL'].includes(String(assessment.decision || '').toUpperCase())
          && (finite(assessment.maxLoanUsd) || 0) > 0),
        quote: { bounds: bounds, assessment: assessment } };
    }
    var programId = String(programValue || '').split(':')[1];
    var program = (institution.programs || []).find(function (row) { return row.id === programId; })
      || (institution.programs || []).find(function (row) { return row.purpose === (purpose || 'infrastructure'); })
      || (institution.programs || [])[0];
    if (!program || !bank.getInstitutionLoanQuote) return null;
    var quote = bank.getInstitutionLoanQuote(snapshot.playerCode, institution.id, program.id);
    if (!quote || !quote.ok) return { rate: finite(quote && quote.annualInterestRatePct) || finite(institution.defaultRatePct) || 5,
      minRate: finite(quote && quote.minimumRatePct) || finite(institution.defaultRatePct) || 5,
      maxRate: 18, term: institution.defaultTermYears, grace: institution.defaultGraceYears,
      maxAmount: finite(quote && quote.amountLimitUsd), eligible: false, quote: quote, program: program };
    return { rate: quote.annualInterestRatePct, minRate: quote.minimumRatePct, maxRate: quote.maximumRatePct,
      term: quote.termYears, grace: quote.graceYears, maxAmount: quote.amountLimitUsd,
      eligible: quote.eligible, quote: quote, program: program };
  }
  function updateRepaymentPreview(host) {
    var form = host.querySelector('[data-ib2-form="apply"]');
    if (!form) return;
    var amount = parseAmount(form.querySelector('[name="amountUsd"]').value) || 0;
    var rate = finite(form.querySelector('[name="annualInterestRatePct"]').value);
    var term = finite(form.querySelector('[name="termYears"]').value);
    var grace = finite(form.querySelector('[name="graceYears"]').value);
    var lenderParts = String(form.querySelector('[data-ib2-lender]').value || '').split(':');
    var lenderKind = lenderParts[0] === 'institution' && lenderParts[1] === 'WORLD_BANK'
      ? 'world-bank' : lenderParts[0];
    var result = repaymentBreakdown(amount, rate, term, grace, lenderKind);
    var nodes = {
      total: host.querySelector('[data-ib2-total-return]'),
      annual: host.querySelector('[data-ib2-annual-payment]'),
      monthly: host.querySelector('[data-ib2-monthly-payment]'),
      interest: host.querySelector('[data-ib2-total-interest]')
    };
    if (nodes.total) nodes.total.textContent = money(result.total);
    if (nodes.annual) nodes.annual.textContent = money(result.annual);
    if (nodes.monthly) nodes.monthly.textContent = money(result.monthly);
    if (nodes.interest) nodes.interest.textContent = money(result.interest);
    var note = host.querySelector('[data-ib2-schedule-note]');
    if (note) {
      var graceYears = Math.max(0, finite(grace) || 0);
      var graceText = '';
      if (graceYears > 0 && lenderKind === 'world-bank') {
        graceText = 'Grace-period interest: ' + money(result.graceAnnual) + ' / year (' +
          money(result.graceMonthly) + ' / month). ';
      } else if (graceYears > 0) {
        graceText = number(graceYears, 0) + '-year grace; interest accrues during grace. ';
      }
      note.textContent = graceText + 'After grace: ' + money(result.annual) + ' / year (' +
        money(result.monthly) + ' / month equivalent) for ' + number(result.repaymentYears, 0) + ' years.';
    }
  }
  function responseWindow(row, kind, currentTurn) {
    var now = finite(currentTurn) || 0;
    var status = String(row.status || '').toUpperCase();
    if (kind === 'country') {
      if (status === 'REQUESTED' || status === 'COUNTERED') {
        var expiry = Math.max(0, (finite(row.expiresTurn) || now) - now);
        var untilReview = 5 - (now % 5);
        if (untilReview <= 0) untilReview = 5;
        return 'Next lender review in ' + number(untilReview, 0) + ' game days · expires in ' + number(expiry, 0) + ' game days';
      }
      if (status === 'OFFERED') {
        var offerExpiry = Math.max(0, (finite(row.offerExpiresTurn) || now) - now);
        return 'Offer expires in ' + number(offerExpiry, 0) + ' game days';
      }
      return row.lastUpdatedTurn != null ? 'Updated · turn ' + number(row.lastUpdatedTurn, 0) : '—';
    }
    if (status === 'APPROVED_PENDING_ACCEPTANCE') {
      var remaining = Math.max(0, (finite(row.expiresTurn) || now) - now);
      return 'Accept within ' + number(remaining, 0) + ' game days';
    }
    if (kind === 'world-bank' && ['APPROVED_AND_POSTED', 'DISBURSED'].includes(status)) return 'Funds posted immediately';
    return row.lastUpdatedTurn != null ? 'Decision · turn ' + number(row.lastUpdatedTurn, 0) : 'Decision at submission';
  }

  function activityRows(snapshot) {
    var rows = [];
    (snapshot.institutionNetwork.applications || []).forEach(function (row) {
      rows.push({ sort: finite(row.lastUpdatedTurn) || finite(row.createdTurn) || 0,
        lender: row.institutionName, principal: row.amountUsd, rate: row.annualInterestRatePct,
        term: row.termYears, grace: row.graceYears, status: row.status, reason: row.decisionReason,
        kind: 'institution', requestId: row.requestId, expiresTurn: row.expiresTurn, accruedInterest: 0 });
    });
    (snapshot.wbApps || []).forEach(function (row) {
      rows.push({ sort: finite(row.turn) || 0, lender: 'World Bank',
        principal: row.amountUsd, rate: row.annualInterestRatePct, term: row.termYears,
        grace: row.graceYears, status: row.status, reason: row.decisionReason,
        kind: 'world-bank', requestId: row.requestId });
    });
    (snapshot.countryLoans.requests || []).forEach(function (row) {
      if (row.borrowerCountryCode !== snapshot.playerCode) return;
      var terms = row.counterTerms || {};
      rows.push({ sort: finite(row.lastUpdatedTurn) || finite(row.createdTurn) || 0,
        lender: row.lenderCountryName, principal: row.offeredAmountUsd || terms.amountUsd || row.requestedAmountUsd,
        rate: row.annualInterestRatePct != null ? row.annualInterestRatePct : terms.annualInterestRatePct,
        term: row.termYears != null ? row.termYears : terms.termYears,
        grace: row.graceYears != null ? row.graceYears : terms.graceYears,
        status: row.status, reason: row.decisionReason, kind: 'country',
        requestId: row.requestId, expiresTurn: row.expiresTurn, offerExpiresTurn: row.offerExpiresTurn,
        lastUpdatedTurn: row.lastUpdatedTurn });
    });
    rows.sort(function (a, b) { return b.sort - a.sort; });
    if (!rows.length) return '<tr><td colspan="5" class="ib2-empty">No loan applications or offers yet.</td></tr>';
    return rows.slice(0, 30).map(function (row) {
      var estimate = repaymentBreakdown(row.principal, row.rate, row.term, row.grace, row.kind, row.accruedInterest);
      var action = '<span class="ib2-muted">No action</span>';
      if (row.kind === 'institution' && row.status === 'APPROVED_PENDING_ACCEPTANCE') {
        action = '<button type="button" class="ib2-btn ib2-btn--accept" data-ib2-action="accept-institution" data-request-id="' + esc(row.requestId) + '">Accept</button>';
      } else if (row.kind === 'country' && row.status === 'OFFERED') {
        action = '<span class="ib2-muted">Review offer below</span>';
      }
      var terms = row.rate == null ? 'Rate awaiting offer' : pct(row.rate) + ' · ' + number(row.term, 0) + ' years';
      var returnText = row.rate == null || !row.term ? 'Awaiting lender terms' :
        '<strong>' + esc(money(estimate.total)) + '</strong><small>' + esc(money(estimate.annual)) + ' / year · ' + esc(money(estimate.monthly)) + ' / month</small>';
      var reason = String(row.reason || '').trim();
      return '<tr><td><strong>' + esc(row.lender || '—') + '</strong><small>' + esc(money(row.principal)) + '</small>' +
        (reason && ['REJECTED', 'COUNTERED'].includes(String(row.status || '').toUpperCase()) ? '<small class="ib2-decision-reason">' + esc(reason.slice(0, 130)) + '</small>' : '') + '</td>' +
        '<td>' + esc(terms) + '</td><td>' + returnText + '</td>' +
        '<td><span class="ib2-status ib2-status--' + statusTone(row.status) + '">' + esc(statusLabel(row.status)) + '</span><small>' + esc(responseWindow(row, row.kind, snapshot.currentTurn)) + '</small></td>' +
        '<td>' + action + '</td></tr>';
    }).join('');
  }
  function incomingRequestCards(snapshot) {
    var rows = (snapshot.countryLoans.incomingRequests || []).slice().reverse().slice(0, 6);
    if (!rows.length) return '<div class="ib2-empty-card">No incoming loan request is waiting for your decision.</div>';
    var ownPolicy = snapshot.policy && snapshot.policy.lender || {};
    var canLend = ownPolicy.eligible === true;
    return rows.map(function (row) {
      var limit = finite(ownPolicy.maximumLendingUsd);
      var decisionMax = limit === null ? row.requestedAmountUsd : Math.min(limit, row.requestedAmountUsd);
      var defaultAmount = decisionMax;
      return '<article class="ib2-request-card"><div class="ib2-request-head"><div><strong>' + esc(row.borrowerCountryName) + '</strong><small>' + esc(row.borrowerCountryCode) + ' · ' + esc(row.purpose) + '</small></div>' +
        '<span class="ib2-status ib2-status--wait">Decision required</span></div>' +
        '<div class="ib2-request-amount">' + esc(money(row.requestedAmountUsd)) + '</div>' +
        '<p class="ib2-policy-note">' + esc(canLend ? 'Your policy limit: ' + money(ownPolicy.maximumLendingUsd) : (ownPolicy.reasons || []).join(' ')) + '</p>' +
        '<form class="ib2-offer-form" data-ib2-form="lender-decision"><input type="hidden" name="requestId" value="' + esc(row.requestId) + '">' +
        '<label>Offer amount · USD<input name="amountUsd" type="text" inputmode="decimal" placeholder="e.g. 750M" value="' + esc(money(defaultAmount || row.requestedAmountUsd)) + '" required></label>' +
        '<label>Annual interest<input name="annualInterestRatePct" type="number" min="3" max="7" step="0.01" value="5" required></label>' +
        '<label>Term · years<input name="termYears" type="number" min="3" max="8" step="1" value="5" required></label>' +
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="1" step="1" value="0" required></label>' +
        '<div class="ib2-actions"><button type="submit" class="ib2-btn ib2-btn--primary"' + (!canLend ? ' disabled' : '') + '>Send loan offer</button>' +
        '<button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-action="decline-request" data-request-id="' + esc(row.requestId) + '">Decline request</button></div></form></article>';
    }).join('');
  }
  function receivedOfferCards(snapshot) {
    var rows = (snapshot.countryLoans.offersReceived || []).filter(function (row) {
      return row && row.status === 'OFFERED';
    }).slice().reverse().slice(0, 6);
    if (!rows.length) return '<div class="ib2-empty-card">No country loan offer is waiting for your acceptance.</div>';
    return rows.map(function (row) {
      return '<article class="ib2-offer-card"><div class="ib2-request-head"><div><strong>' + esc(row.lenderCountryName) + '</strong><small>Country lender · ' + esc(row.lenderCountryCode) + '</small></div>' +
        '<span class="ib2-status ib2-status--wait">Your decision</span></div>' +
        '<div class="ib2-request-amount">' + esc(money(row.offeredAmountUsd)) + '</div>' +
        '<p>' + esc(pct(row.annualInterestRatePct)) + ' annual interest · ' + esc(row.termYears) + ' years · ' + esc(row.graceYears) + ' grace years</p>' +
        '<div class="ib2-actions"><button type="button" class="ib2-btn ib2-btn--accept" data-ib2-action="accept-country" data-request-id="' + esc(row.requestId) + '">Accept and receive loan</button></div>' +
        '<details class="ib2-counter"><summary>Negotiate different terms</summary><form data-ib2-form="counter-offer"><input type="hidden" name="requestId" value="' + esc(row.requestId) + '">' +
        '<label>Amount · USD<input name="amountUsd" type="text" inputmode="decimal" placeholder="e.g. 750M" value="' + esc(money(row.offeredAmountUsd)) + '" required></label>' +
        '<label>Interest %<input name="annualInterestRatePct" type="number" min="2" max="18" step="0.01" value="' + esc(row.annualInterestRatePct) + '" required></label>' +
        '<label>Term · years<input name="termYears" type="number" min="1" max="20" step="1" value="' + esc(row.termYears) + '" required></label>' +
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="5" step="1" value="' + esc(row.graceYears) + '" required></label>' +
        '<button type="submit" class="ib2-btn ib2-btn--quiet">Send counter-offer</button></form></details></article>';
    }).join('');
  }
  function contractData(snapshot) {
    var rows = [];
    var institutionContracts = snapshot.institutionNetwork && Array.isArray(snapshot.institutionNetwork.contracts)
      ? snapshot.institutionNetwork.contracts : [];
    var countryContracts = snapshot.countryLoans && Array.isArray(snapshot.countryLoans.contracts)
      ? snapshot.countryLoans.contracts : [];
    var worldBankLoans = Array.isArray(snapshot.wbLoans) ? snapshot.wbLoans : [];
    institutionContracts.forEach(function (row) {
      rows.push({ type:'Institution', lender:row.institutionName, code:row.contractId,
        principal:row.outstandingPrincipalUsd, interest:row.accruedInterestUsd, rate:row.annualInterestRatePct,
        term:row.termYears, age:row.ageYears, grace:Math.max(0,(finite(row.graceYears)||0)-(finite(row.ageYears)||0)),
        status:row.status, borrower:true, kind:'institution' });
    });
    countryContracts.forEach(function (row) {
      rows.push({ type:row.borrowerCountryCode===snapshot.playerCode?'Country loan · borrowed':'Country loan · lent',
        lender:row.borrowerCountryCode===snapshot.playerCode?row.lenderCountryName:row.borrowerCountryName,
        code:row.contractId, principal:row.outstandingPrincipalUsd, interest:row.accruedInterestUsd,
        rate:row.annualInterestRatePct, term:row.termYears, age:row.ageYears,
        grace:Math.max(0,(finite(row.graceYears)||0)-(finite(row.ageYears)||0)),
        status:row.status, borrower:row.borrowerCountryCode===snapshot.playerCode, kind:'country' });
    });
    worldBankLoans.forEach(function (row) {
      rows.push({ type:'World Bank', lender:'World Bank Group', code:row.loanId,
        principal:row.outstandingPrincipalUsd, interest:row.accruedInterestUsd, rate:row.annualInterestRatePct,
        term:row.termYears, age:row.ageYears,
        grace:Math.max(0,(finite(row.graceYears)||0)-(finite(row.ageYears)||0)),
        status:row.status, borrower:true, kind:'world-bank' });
    });
    rows.sort(function (a,b) {
      return (['REPAID','CANCELLED'].includes(String(a.status).toUpperCase())?1:0) -
        (['REPAID','CANCELLED'].includes(String(b.status).toUpperCase())?1:0);
    });
    return rows;
  }

  function contractActionMarkup(row,due) {
    if (!row.borrower) return '<span class="ib2-muted">Lender position · borrower services this loan</span>';
    if (due <= 0.01) return '<span class="ib2-muted">No payment due</span>';
    if (row.kind === 'world-bank') return '<span class="ib2-muted">Treasury auto-service</span>';
    var type = row.kind === 'institution' ? 'repay-institution' : 'repay-country';
    return '<form class="ib2-inline-pay" data-ib2-form="' + type + '"><input type="hidden" name="contractId" value="' + esc(row.code) + '">' +
      '<label class="ib2-repay-field"><span>Payment amount · USD</span><input aria-label="Repayment amount USD" name="amountUsd" type="text" inputmode="decimal" placeholder="Amount" value="' +
      esc(money(Math.min(due,1000000))) + '" required></label><button class="ib2-btn ib2-btn--pay" type="submit">Make payment</button></form>';
  }

  function contractRows(snapshot) {
    var rows = contractData(snapshot);
    if (!rows.length) return '<tr><td colspan="7" class="ib2-empty">No active or historical loan contracts.</td></tr>';
    return rows.slice(0,30).map(function (row) {
      var due = Math.max(0,finite(row.principal)||0) + Math.max(0,finite(row.interest)||0);
      var remainingYears = Math.max(1/12,(finite(row.term)||1)-(finite(row.age)||0));
      var estimate = repaymentBreakdown(row.principal,row.rate,remainingYears,row.grace,row.kind,row.interest);
      return '<tr><td><strong>' + esc(row.type) + '</strong><small>' + esc(row.lender||'') + '</small></td>' +
        '<td>' + esc(money(row.principal)) + '</td><td>' + esc(money(row.interest)) + '</td>' +
        '<td>' + esc(pct(row.rate)) + '<small>' + esc(number(remainingYears,1)) + ' years left</small></td>' +
        '<td><strong>' + esc(money(estimate.annual)) + '</strong><small>' + esc(money(estimate.monthly)) + ' / month equivalent</small></td>' +
        '<td><span class="ib2-status ib2-status--' + statusTone(row.status) + '">' + esc(statusLabel(row.status)) + '</span></td>' +
        '<td>' + contractActionMarkup(row,due) + '</td></tr>';
    }).join('');
  }

  function contractCards(snapshot) {
    var rows = contractData(snapshot);
    if (!rows.length) return '<div class="ib2-empty-card">No active or historical loan contracts.</div>';
    return '<div class="ib2-contract-cards">' + rows.slice(0,30).map(function (row) {
      var due = Math.max(0,finite(row.principal)||0) + Math.max(0,finite(row.interest)||0);
      var remainingYears = Math.max(1/12,(finite(row.term)||1)-(finite(row.age)||0));
      var estimate = repaymentBreakdown(row.principal,row.rate,remainingYears,row.grace,row.kind,row.interest);
      return '<article class="ib2-contract-card"><div class="ib2-contract-card-head"><div><strong>' + esc(row.type) + '</strong>' +
        '<small>' + esc(row.lender||'') + '</small></div><span class="ib2-status ib2-status--' + statusTone(row.status) + '">' +
        esc(statusLabel(row.status)) + '</span></div><div class="ib2-contract-metrics">' +
        '<div><small>Outstanding principal</small><strong>' + esc(money(row.principal)) + '</strong></div>' +
        '<div><small>Interest due</small><strong>' + esc(money(row.interest)) + '</strong></div>' +
        '<div><small>Annual interest rate</small><strong>' + esc(pct(row.rate)) + '</strong></div>' +
        '<div><small>Remaining term</small><strong>' + esc(number(remainingYears,1)) + ' years</strong></div>' +
        '<div><small>Estimated yearly payment</small><strong>' + esc(money(estimate.annual)) + '</strong></div>' +
        '<div><small>Monthly equivalent</small><strong>' + esc(money(estimate.monthly)) + '</strong></div></div>' +
        '<div class="ib2-contract-action">' + contractActionMarkup(row,due) + '</div></article>';
    }).join('') + '</div>';
  }

  function estimatedMonthlyDebtService(snapshot) {
    return contractData(snapshot).filter(function (row) {
      return row.borrower && !['REPAID','CANCELLED'].includes(String(row.status||'').toUpperCase());
    }).reduce(function (sum,row) {
      var remainingYears = Math.max(1/12,(finite(row.term)||1)-(finite(row.age)||0));
      var estimate = repaymentBreakdown(row.principal,row.rate,remainingYears,row.grace,row.kind,row.interest);
      return sum + Math.max(0,finite(estimate.monthly)||0);
    },0);
  }
  function bankPolicyMarkup(snapshot) {
    var rows = (snapshot.institutions || []).map(function (institution) {
      if (!institution) return '';
      var programs = institution.programs && institution.programs.length ? institution.programs : [null];
      return programs.map(function (program) {
        var quote = null;
        var rate = finite(institution.defaultRatePct);
        var term = finite(institution.defaultTermYears);
        var grace = finite(institution.defaultGraceYears);
        var maximum = null, facility = finite(institution.availableFacilityUsd);
        var eligible = 'Policy preview';
        var programLabel = program && program.label || 'General financing';
        if (institution.id === 'WORLD_BANK' && worldBank) {
          var purpose = worldBankPurpose(program && program.purpose || 'development');
          var bounds = worldBank.getNegotiationBounds && worldBank.getNegotiationBounds(snapshot.playerCode, purpose);
          var assessment = worldBank.assessCountry && worldBank.assessCountry(snapshot.playerCode);
          var capacity = worldBank.getFacilitySnapshot && worldBank.getFacilitySnapshot();
          rate = finite(bounds && bounds.base && bounds.base.annualInterestRatePct);
          term = finite(bounds && bounds.base && bounds.base.termYears);
          grace = finite(bounds && bounds.base && bounds.base.graceYears);
          maximum = finite(assessment && assessment.maxLoanUsd);
          facility = finite(capacity && capacity.liquidityUsd);
          eligible = assessment && ['ELIGIBLE', 'CONDITIONAL'].includes(String(assessment.decision || '').toUpperCase())
            ? 'Eligible' : 'Restricted';
        } else if (program && bank.getInstitutionLoanQuote) {
          quote = bank.getInstitutionLoanQuote(snapshot.playerCode, institution.id, program.id);
          rate = finite(quote && quote.annualInterestRatePct) ?? rate;
          term = finite(quote && quote.termYears) ?? term;
          grace = finite(quote && quote.graceYears) ?? grace;
          maximum = finite(quote && quote.amountLimitUsd);
          facility = finite(quote && quote.availableFacilityUsd) ?? facility;
          eligible = quote && quote.eligible ? 'Eligible' : 'Restricted';
          programLabel = quote && quote.programLabel || programLabel;
        }
        return '<tr><td><strong>' + esc(institution.name) + '</strong><small>' + esc(programLabel) + '</small></td>' +
          '<td><strong class="ib2-policy-rate">' + esc(pct(rate)) + '</strong><small>annual · programme quote</small></td>' +
          '<td>' + esc(number(term, 0)) + ' years<small>' + esc(number(grace, 0)) + ' years grace</small></td>' +
          '<td>' + esc(money(maximum)) + '</td><td>' + esc(money(facility)) + '</td>' +
          '<td><span class="ib2-status ib2-status--' + (eligible === 'Eligible' ? 'good' : 'wait') + '">' + esc(eligible) + '</span></td>' +
          '<td><button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-use-lender="institution:' + esc(institution.id) +
          '" data-ib2-use-purpose="' + esc(program && program.purpose || 'infrastructure') + '">' + 'Apply</button></td></tr>';
      }).join('');
    }).join('');
    var domestic = bank.getDomesticBankingSystem ? bank.getDomesticBankingSystem(snapshot.playerCode) : null;
    var rates = domestic && domestic.modeledRates || {};
    var policy = snapshot.policy || {};
    var borrower = policy.borrower || {};
    var lender = policy.lender || {};
    return '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">01</span><h3>International lender rules</h3></div>' +
      '<span class="ib2-section-hint">Every available programme · quotes for the active country</span></div>' +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-policy-table"><thead><tr><th>Institution / programme</th><th>Annual rate</th><th>Term / grace</th><th>Maximum loan</th><th>Available facility</th><th>Eligibility</th><th>Action</th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="7" class="ib2-empty">No lender programmes are available.</td></tr>') + '</tbody></table></div>' +
      '<p class="ib2-description">A quote is based on the active country\'s credit evidence, programme funding cost, risk premium, term and remaining facility. A proposal does not move Treasury funds; disbursement follows the lender\'s approval and acceptance rules.</p></section>' +
      '<div class="ib2-two-columns"><section class="ib2-section ib2-subsection"><div class="ib2-section-title"><h3>Country-to-country sovereign lending</h3></div>' +
      '<div class="ib2-policy-grid">' +
      policyMetric('Automatic NPC rate band', '3–7%', '') +
      policyMetric('Player negotiation range', '2–18%', '') +
      policyMetric('Risk-based term', '3 / 5 / 8 years', '') +
      policyMetric('Your maximum borrowing', money(borrower.maximumLoanUsd), '') +
      policyMetric('Your available lending', money(lender.availableToLendUsd), '') +
      policyMetric('Maximum lending limit', money(lender.maximumLendingUsd), '') + '</div>' +
      '<p class="ib2-policy-note">Recipient countries check protected Treasury reserves, liquidity, debt load, inflation and credit evidence. They may offer different terms or reject the request. NPC lenders decide within their own 3–7% policy band.</p></section>' +
      '<section class="ib2-section ib2-subsection"><div class="ib2-section-title"><h3>Domestic central-bank rate framework</h3></div>' +
      '<div class="ib2-policy-grid">' +
      policyMetric('Policy rate', pct(rates.policyRatePct), '') +
      policyMetric('Deposit rate', pct(rates.depositRatePct), '') +
      policyMetric('Prime lending rate', pct(rates.primeLendingRatePct), '') +
      policyMetric('Small-business rate', pct(rates.smallBusinessRatePct), '') +
      policyMetric('Household credit rate', pct(rates.householdCreditRatePct), '') +
      policyMetric('Net interest spread', pct(domestic && domestic.rateGuidance && domestic.rateGuidance.netInterestSpreadPct), '') + '</div>' +
      '<p class="ib2-policy-note">These are simulation policy estimates. Actual commercial-bank deposits, capital and non-performing loan balances are not available from the current authoritative citizen/company account model, so no opening balances are invented.</p></section></div>';
  }

  function worldBarChart(title, rows, key, formatter, colorClass) {
    var values = (rows || []).filter(function (row) { return finite(row[key]) !== null && finite(row[key]) >= 0; })
      .sort(function (a, b) { return (finite(b[key]) || 0) - (finite(a[key]) || 0); }).slice(0, 5);
    if (!values.length) return '<section class="ib2-world-chart"><strong>' + esc(title) + '</strong><p class="ib2-muted">Data not available</p></section>';
    var max = Math.max(1, ...values.map(function (row) { return finite(row[key]) || 0; }));
    return '<section class="ib2-world-chart"><strong>' + esc(title) + '</strong>' +
      values.map(function (row, index) {
        var value = finite(row[key]) || 0;
        var width = Math.max(2, Math.min(100, value / max * 100));
        return '<div class="ib2-bar-row"><div class="ib2-bar-label"><span>' + esc(row.flag || '') + ' ' + esc(row.countryName) +
          '</span><b>' + esc(formatter(value)) + '</b></div><span class="ib2-bar-track"><i class="' + esc(colorClass || '') + '" style="width:' + width.toFixed(1) + '%"></i></span></div>';
      }).join('') + '</section>';
  }

  function worldBoardMarkup() {
    var rows = (worldBoardState.rows || []).slice();
    var query = String(worldBoardState.search || '').trim().toLowerCase();
    if (query) rows = rows.filter(function (row) {
      return String(row.countryName || '').toLowerCase().includes(query) ||
        String(row.countryCode || '').toLowerCase().includes(query) ||
        String(row.iso2 || '').toLowerCase().includes(query);
    });
    var sort = worldBoardState.sort || 'gdpUsd';
    rows.sort(function (a, b) {
      var av = finite(a[sort]), bv = finite(b[sort]);
      if (av === null && bv === null) return String(a.countryName).localeCompare(String(b.countryName));
      if (av === null) return 1;
      if (bv === null) return -1;
      if (sort === 'inflationPct' || sort === 'debtToGdpPct') return av - bv;
      return bv - av;
    });
    var total = rows.length;
    var pages = Math.max(1, Math.ceil(total / worldBoardState.pageSize));
    worldBoardState.page = Math.min(Math.max(0, worldBoardState.page), pages - 1);
    var start = worldBoardState.page * worldBoardState.pageSize;
    var shown = rows.slice(start, start + worldBoardState.pageSize);
    var tableRows = shown.map(function (row, index) {
      var rank = start + index + 1;
      if (worldBoardState.complete && sort === 'donorPotentialScore' && row.donorRank) rank = row.donorRank;
      if (worldBoardState.complete && sort === 'stabilityScore' && row.stabilityRank) rank = row.stabilityRank;
      return '<tr><td class="ib2-world-rank">' + esc(String(rank)) + '</td><td><span class="ib2-world-country"><span class="ib2-world-flag">' +
        esc(row.flag || '🏳️') + '</span><span><strong>' + esc(row.countryName) + '</strong><small>' +
        esc(row.countryCode || '') + ' · ' + esc(row.continent || 'Region unavailable') + '</small></span></span></td>' +
        '<td class="ib2-number">' + esc(money(row.gdpUsd)) + '</td><td class="ib2-number">' + esc(pct(row.gdpGrowthPct)) +
        '</td><td class="ib2-number">' + esc(pct(row.inflationPct)) + '</td><td class="ib2-number">' +
        esc(pct(row.debtToGdpPct)) + '</td><td class="ib2-number">' + esc(money(row.reservesUsd)) +
        '</td><td><span class="ib2-world-confidence">' + esc(row.dataConfidencePct == null ? 'N/A' : number(row.dataConfidencePct, 0) + '%') + '</span></td></tr>';
    }).join('');
    var progress = worldBoardState.complete ? 'All ' + worldBoardState.totalCount + ' country records cached' :
      'Loading country evidence in batches · ' + number(worldBoardState.processedCount, 0) + ' / ' + number(worldBoardState.totalCount, 0);
    var updated = worldBoardState.referenceUpdatedAt
      ? new Date(worldBoardState.referenceUpdatedAt).toLocaleString() : 'Not recorded';
    var charts = '<div class="ib2-world-charts">' +
      worldBarChart('Largest economies · GDP', rows, 'gdpUsd', money, 'ib2-bar-blue') +
      worldBarChart('Top donor potential · model estimate', rows, 'estimatedDonorCapacityUsd', money, 'ib2-bar-teal') +
      worldBarChart('Economic stability · model score', rows, 'stabilityScore', function (value) { return number(value, 1) + '/100'; }, 'ib2-bar-violet') +
      '</div>';
    return '<section class="ib2-section" data-ib2-world-panel><div class="ib2-section-title"><div><span class="ib2-step">01</span><h3>World economy · 197-country intelligence</h3></div>' +
      '<div class="ib2-world-heading-actions"><span class="ib2-section-hint">Compact directory · World Bank WDI + live game indicators</span>' +
      '<button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-world-reload>Rebuild ranking</button></div></div>' +
      '<div class="ib2-world-kpis"><div><small>Roster</small><strong>' + esc(number(worldBoardState.totalCount, 0)) + '</strong></div>' +
      '<div><small>Country rows ready</small><strong>' + esc(number(worldBoardState.processedCount, 0)) + '</strong></div>' +
      '<div><small>Reference status</small><strong>' + esc(worldBoardState.referenceStatus) + '</strong></div>' +
      '<div><small>Last reference update</small><strong>' + esc(updated) + '</strong></div></div>' +
      '<div class="ib2-world-progress"><span>' + esc(progress) + '</span><span class="ib2-world-progress-track"><i style="width:' +
      Math.min(100, worldBoardState.totalCount ? worldBoardState.processedCount / worldBoardState.totalCount * 100 : 0).toFixed(1) + '%"></i></span></div>' +
      charts +
      '<div class="ib2-world-controls"><label>Search country<input type="search" data-ib2-world-search placeholder="Country name or ISO code" value="' + esc(worldBoardState.search) + '"></label>' +
      '<label>Sort by<select data-ib2-world-sort><option value="gdpUsd"' + (sort === 'gdpUsd' ? ' selected' : '') + '>Nominal GDP</option>' +
      '<option value="gdpPerCapitaUsd"' + (sort === 'gdpPerCapitaUsd' ? ' selected' : '') + '>GDP per capita</option>' +
      '<option value="gdpGrowthPct"' + (sort === 'gdpGrowthPct' ? ' selected' : '') + '>GDP growth</option>' +
      '<option value="inflationPct"' + (sort === 'inflationPct' ? ' selected' : '') + '>Lowest inflation</option>' +
      '<option value="debtToGdpPct"' + (sort === 'debtToGdpPct' ? ' selected' : '') + '>Lowest debt / GDP</option>' +
      '<option value="reservesUsd"' + (sort === 'reservesUsd' ? ' selected' : '') + '>Foreign reserves</option>' +
      '<option value="donorPotentialScore"' + (sort === 'donorPotentialScore' ? ' selected' : '') + '>Donor potential</option>' +
      '<option value="stabilityScore"' + (sort === 'stabilityScore' ? ' selected' : '') + '>Stability score</option></select></label>' +
      '<span class="ib2-world-count">Showing ' + (total ? start + 1 : 0) + '–' + Math.min(total, start + worldBoardState.pageSize) + ' of ' + total + '</span></div>' +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-world-table"><thead><tr><th>Rank</th><th>Country</th><th>GDP · USD</th><th>Growth</th><th>Inflation</th><th>Debt / GDP</th><th>Reserves · USD</th><th>Data confidence</th></tr></thead><tbody>' +
      (tableRows || '<tr><td colspan="8" class="ib2-empty">No country evidence matches this filter.</td></tr>') + '</tbody></table></div>' +
      '<div class="ib2-world-pagination"><button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-world-page="-1"' + (worldBoardState.page <= 0 ? ' disabled' : '') + '>← Previous</button>' +
      '<span>Page ' + (worldBoardState.page + 1) + ' / ' + pages + '</span>' +
      '<button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-world-page="1"' + (worldBoardState.page >= pages - 1 ? ' disabled' : '') + '>Next →</button></div>' +
      '<p class="ib2-footnote">Donor potential and stability are OMEGA model estimates, not official World Bank rankings. Missing values remain blank rather than being invented. Data confidence is shown to flag incomplete observations.</p></section>';
  }

  function renderWorldBoardPanel(host) {
    var panel = host && host.querySelector && host.querySelector('[data-ib2-world-panel]');
    if (panel) panel.outerHTML = worldBoardMarkup();
  }

  function startWorldBoardLoad(host) {
    if (worldBoardState.complete || worldBoardState.loading ||
        typeof bank.getCountryEconomicBoardPage !== 'function') return;
    worldBoardState.loading = true;
    var offset = 0;
    function loadNextBatch() {
      if (activeView !== 'world' || !host.querySelector('[data-ib2-world-panel]')) {
        worldBoardState.loading = false;
        return;
      }
      try {
        var result = bank.getCountryEconomicBoardPage(offset, 20);
        if (result && Array.isArray(result.rows)) {
          var known = new Map(worldBoardState.rows.map(function (row) { return [row.countryCode, row]; }));
          result.rows.forEach(function (row) { known.set(row.countryCode, row); });
          worldBoardState.rows = Array.from(known.values());
          worldBoardState.totalCount = result.totalCount || 197;
          worldBoardState.processedCount = result.processedCount || worldBoardState.rows.length;
          worldBoardState.pendingCount = result.pendingCount || 0;
          worldBoardState.referenceUpdatedAt = result.referenceUpdatedAt || null;
          worldBoardState.referenceStatus = result.referenceStatus || 'UNAVAILABLE';
          renderWorldBoardPanel(host);
          if (worldBoardState.pendingCount > 0) {
            offset = (offset + 20) % Math.max(1, worldBoardState.totalCount);
            g.setTimeout(loadNextBatch, 24);
            return;
          }
          worldBoardState.loading = false;
          worldBoardState.complete = true;
          worldBoardState.rankings = bank.getInternationalBankingRankings
            ? bank.getInternationalBankingRankings() : null;
          if (worldBoardState.rankings && Array.isArray(worldBoardState.rankings.allCountries))
            worldBoardState.rows = worldBoardState.rankings.allCountries;
          renderWorldBoardPanel(host);
        } else {
          worldBoardState.loading = false;
          worldBoardState.referenceStatus = 'UNAVAILABLE';
          renderWorldBoardPanel(host);
        }
      } catch (error) {
        worldBoardState.loading = false;
        worldBoardState.referenceStatus = 'ERROR';
        worldBoardState.error = String(error && error.message || error);
        renderWorldBoardPanel(host);
      }
    }
    loadNextBatch();
  }

  function ledgerMarkup(snapshot) {
    var state = snapshot.financeState || {};
    var account = snapshot.account || {};
    var entries = Array.isArray(state.ledger) ? state.ledger.slice().reverse().slice(0, 40) : [];
    var bankEntries = Array.isArray(account.ledger) ? account.ledger.slice(0, 30) : [];
    var bankAccounts = Array.isArray(account.accounts) ? account.accounts : [];
    var current = finite(state.treasuryBalanceUsd);
    var last = entries.length ? finite(entries[0].balanceAfterUsd) : null;
    var difference = current !== null && last !== null ? current - last : null;
    var reconciliation = difference === null ? 'No comparable ledger balance' :
      Math.abs(difference) <= 0.01 ? 'Matches last posted entry' : 'Treasury changed after last recorded entry';
    var bankAccountRows = bankAccounts.map(function (row) {
      return '<tr><td><strong>' + esc(row.currencyCode || '—') + '</strong><small>' + esc(row.currencyName || '') + '</small></td>' +
        '<td>' + esc(number(row.balance, 2)) + '</td><td>' + esc(number(row.availableBalance, 2)) + '</td>' +
        '<td>' + esc(money(row.usdValue)) + '</td><td>' + esc(row.source || '—') + '</td></tr>';
    }).join('');
    var bankEntryRows = bankEntries.map(function (row) {
      var direction = String(row.direction || '').toUpperCase();
      var amountLabel = number(row.amount, 2) + ' ' + String(row.currencyCode || '');
      return '<tr><td><strong>' + esc(row.type || 'BANKING ENTRY') + '</strong><small>' + esc(row.reference || row.category || '') + '</small></td>' +
        '<td><span class="ib2-direction ib2-direction--' + (direction === 'CREDIT' ? 'credit' : 'debit') + '">' + esc(direction || 'POSTED') + '</span></td>' +
        '<td>' + esc(amountLabel) + '</td><td>' + esc(money(row.amountUsd)) + '</td>' +
        '<td>' + esc(row.counterpartyCountryCode || '—') + '</td><td>' + esc(number(row.turn, 0)) + '</td>' +
        '<td class="ib2-ledger-id">' + esc(row.transactionId || 'No transaction ID') + '</td></tr>';
    }).join('');
    var entryRows = entries.map(function (row) {
      var type = row.action || row.type || 'FINANCE_ENTRY';
      var principal = finite(row.principalPaidUsd), interest = finite(row.interestPaidUsd);
      var split = principal !== null || interest !== null
        ? money(principal || 0) + ' principal · ' + money(interest || 0) + ' interest'
        : (row.category || '—');
      return '<tr><td><strong>' + esc(type.replace(/_/g, ' ')) + '</strong><small>' + esc(row.description || row.category || '') + '</small></td>' +
        '<td>' + esc(money(row.amountUsd)) + '</td><td>' + esc(split) + '</td>' +
        '<td>' + esc(money(row.balanceAfterUsd)) + '</td><td>' + esc(number(row.turn, 0)) + '</td>' +
        '<td class="ib2-ledger-id">' + esc(row.transactionId || 'No transaction ID') + '</td></tr>';
    }).join('');
    return '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">01</span><h3>Government Banking · currency accounts</h3></div>' +
      '<span class="ib2-section-hint">Country account book · balances and available cash</span></div>' +
      '<div class="ib2-ledger-summary"><div><small>Account portfolio · USD</small><strong>' + esc(money(account.accountPortfolioUsd)) + '</strong></div>' +
      '<div><small>Available Treasury</small><strong>' + esc(money(account.availableTreasuryUsd)) + '</strong></div>' +
      '<div><small>Held for settlement</small><strong>' + esc(money(account.heldTreasuryUsd)) + '</strong></div>' +
      '<div><small>Account integrity</small><strong>' + esc(account.integrity || 'NOT CHECKED') + '</strong></div></div>' +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-ledger-table"><thead><tr><th>Currency account</th><th>Balance</th><th>Available</th><th>USD equivalent</th><th>Source</th></tr></thead><tbody>' +
      (bankAccountRows || '<tr><td colspan="5" class="ib2-empty">No currency accounts are materialized for this country.</td></tr>') + '</tbody></table></div>' +
      '<h4 class="ib2-ledger-subtitle">Bank clearing transactions</h4>' +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-ledger-table"><thead><tr><th>Transaction</th><th>Direction</th><th>Amount</th><th>USD notional</th><th>Counterparty</th><th>Turn</th><th>Transaction ID</th></tr></thead><tbody>' +
      (bankEntryRows || '<tr><td colspan="7" class="ib2-empty">No Government Banking account entries have been posted yet.</td></tr>') + '</tbody></table></div>' +
      '<p class="ib2-footnote">This book records currency-account credits/debits and clearing. It is not the sovereign loan ledger. Shared transaction IDs pair the sending and receiving sides; do not add the paired legs together as separate trade volume.</p></section>' +
      '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">02</span><h3>Finance Ministry · Treasury &amp; public-debt ledger</h3></div>' +
      '<span class="ib2-section-hint">Read-only sovereign statement · Finance Ministry is the source of truth</span></div>' +
      '<div class="ib2-ledger-summary"><div><small>Live Treasury</small><strong>' + esc(money(current)) + '</strong></div>' +
      '<div><small>Public debt</small><strong>' + esc(money(snapshot.policy && snapshot.policy.characteristics && snapshot.policy.characteristics.publicDebtUsd)) + '</strong></div>' +
      '<div><small>Last ledger balance</small><strong>' + esc(money(last)) + '</strong></div>' +
      '<div><small>Reconciliation</small><strong>' + esc(reconciliation) + '</strong></div></div>' +
      (difference !== null && Math.abs(difference) > 0.01 ? '<p class="ib2-ledger-warning">Difference from the last posted Finance entry: ' + esc(money(difference)) + '. Later external cashflows can explain this gap, but each difference should be traceable to a source transaction.</p>' : '') +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-ledger-table"><thead><tr><th>Action / description</th><th>Amount</th><th>Principal / interest split</th><th>Treasury after</th><th>Turn</th><th>Transaction ID</th></tr></thead><tbody>' +
      (entryRows || '<tr><td colspan="6" class="ib2-empty">No Finance ledger entries have been posted yet.</td></tr>') + '</tbody></table></div>' +
      '<p class="ib2-footnote">Loan disbursements, principal repayment and interest accrual post to the Finance Ministry ledger. Government Banking currency-account entries are a separate operational book; the UI does not create a second cash or debt authority.</p></section>';
  }

  function overviewMarkup(snapshot) {
    var monthlyService = estimatedMonthlyDebtService(snapshot);
    var policy = snapshot.policy || {};
    var borrower = policy.borrower || {};
    var lenderCount = (snapshot.institutions || []).length;
    return '<section class="ib2-section ib2-overview" data-ib2-panel="overview">' +
      '<div class="ib2-section-title"><div><h3>What would you like to do?</h3></div>' +
      '<span class="ib2-section-hint">Your country’s international borrowing and lending workspace</span></div>' +
      '<div class="ib2-overview-actions">' +
      '<article class="ib2-overview-action ib2-overview-action--primary"><div class="ib2-overview-icon">＋</div><div><strong>Find financing</strong>' +
      '<small>Compare lenders, choose a programme and request a sovereign loan.</small></div><button type="button" class="ib2-btn ib2-btn--primary" data-ib2-view="apply">Explore lenders</button></article>' +
      '<article class="ib2-overview-action"><div class="ib2-overview-icon">↔</div><div><strong>Applications &amp; offers</strong>' +
      '<small>Review incoming requests, offers, decisions and counter-offers.</small></div><button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-view="status">Review applications (' +
      esc(number(snapshot.pendingCount,0)) + ')</button></article>' +
      '<article class="ib2-overview-action"><div class="ib2-overview-icon">▤</div><div><strong>Active debt &amp; repayments</strong>' +
      '<small>Track outstanding balances, interest and repayment actions.</small></div><button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-view="loans">Manage loans</button></article>' +
      '<article class="ib2-overview-action"><div class="ib2-overview-icon">⌂</div><div><strong>Institutions &amp; policies</strong>' +
      '<small>Compare lending rates, terms, grace periods and eligibility.</small></div><button type="button" class="ib2-btn ib2-btn--quiet" data-ib2-view="banks">Compare policies</button></article>' +
      '</div><div class="ib2-overview-outlook"><div><small>Estimated monthly debt service</small><strong>' + esc(money(monthlyService)) +
      '</strong><span>Calculated from active borrower contracts; not a dated instalment notice.</span></div><div><small>Borrowing ceiling · current policy</small><strong>' +
      esc(money(borrower.maximumLoanUsd)) + '</strong><span>Subject to lender eligibility, available facility and final approval.</span></div><div><small>International institutions</small><strong>' +
      esc(number(lenderCount,0)) + '</strong><span>Institution profiles and country lenders are available in the directory.</span></div></div>' +
      '<div class="ib2-overview-guide"><strong>How international borrowing works</strong><div><span>1</span><p><b>Choose a lender</b><small>Review its own interest rate, programme, term and conditions.</small></p></div>' +
      '<div><span>2</span><p><b>Submit and negotiate</b><small>The lender reviews your country’s financial position and may offer different terms.</small></p></div>' +
      '<div><span>3</span><p><b>Accept and repay</b><small>Funds enter Treasury only after approval and acceptance. Repayments follow the signed contract.</small></p></div></div>' +
      '</section>';
  }

  function render(host) {
    var s = getSnapshot();
    var activeLender = String(selectedLender || 'institution:IMF');
    if (!activeLender || (activeLender.indexOf('institution:') === 0 && !getInstitution(s, activeLender.split(':')[1]))) {
      activeLender = 'institution:IMF';
      selectedLender = activeLender;
    }
    if (['overview', 'apply', 'status', 'loans', 'banks', 'world', 'ledger'].indexOf(activeView) < 0) activeView = 'overview';
    var options = '<optgroup label="International institutions">' + institutionOptionRows(s.institutions) + '</optgroup>' +
      '<optgroup label="Country lenders">' + countryOptionRows(s.countries, s.playerCode) + '</optgroup>';
    var banner = notice ? '<div class="ib2-notice ib2-notice--' + (notice.ok ? 'good' : 'bad') + '" role="status">' + esc(notice.text) + '</div>' : '';
    var tabs = '<nav class="ib2-nav" role="tablist" aria-label="Banking sections">' +
      [['overview','Overview'],['apply','Find financing'],['status','Applications'],['loans','Active loans'],['banks','Institutions & policies'],['world','World economy'],['ledger','Account & ledger']].map(function (item) {
        return '<button type="button" class="ib2-nav-btn' + (activeView===item[0]?' is-active':'') + '" data-ib2-view="' + item[0] + '" role="tab" aria-selected="' + (activeView===item[0]) + '">' + item[1] + '</button>';
      }).join('') + '</nav>'
    var view = '';
    if (activeView === 'overview') {
      view = overviewMarkup(s);
    } else if (activeView === 'apply') {
      view = '<section class="ib2-section ib2-apply-section" data-ib2-panel="apply"><div class="ib2-section-title"><div><span class="ib2-step">01</span><h3>Loan application</h3></div><span class="ib2-section-hint">Choose lender first · policy loads automatically</span></div>' +
        '<div class="ib2-apply-layout"><form class="ib2-apply-form ib2-compact-form" data-ib2-form="apply">' +
        '<label class="ib2-field ib2-field--wide">Select bank / lender<select name="lender" data-ib2-lender>' + options + '</select></label>' +
        '<label class="ib2-field">Loan purpose<select name="purpose" data-ib2-purpose>' + purposeOptions() + '</select></label>' +
        '<label class="ib2-field">Principal requested · USD<input name="amountUsd" data-ib2-principal type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. 2.5B, 750M or 1.2T" required></label>' +
        '<div class="ib2-field ib2-program-field"><label>Institution programme<select name="programKey" data-ib2-program></select></label></div>' +
        '<div class="ib2-rate-pair ib2-field--wide"><div class="ib2-auto-rate"><small>Annual interest · lender policy</small><strong data-ib2-auto-rate>—</strong></div>' +
        '<div class="ib2-auto-rate"><small>Repayment conditions</small><strong data-ib2-schedule-note>Loading lender terms…</strong></div></div>' +
        '<input type="hidden" name="annualInterestRatePct" data-ib2-rate required><input type="hidden" name="termYears" data-ib2-term><input type="hidden" name="graceYears" data-ib2-grace>' +
        '<div class="ib2-payment-summary ib2-field--wide"><div><small>Total return</small><strong data-ib2-total-return>—</strong></div>' +
        '<div><small>Per year</small><strong data-ib2-annual-payment>—</strong></div><div><small>Per month</small><strong data-ib2-monthly-payment>—</strong></div>' +
        '<div><small>Total interest</small><strong data-ib2-total-interest>—</strong></div></div>' +
        '<div class="ib2-form-foot"><span data-ib2-schedule-note>Interest rate, term and grace period are determined by the selected lender’s policy. The lender may issue a counter-offer.</span><button type="submit" class="ib2-btn ib2-btn--primary">Submit loan application →</button></div></form>' +
        '<aside class="ib2-policy-card"><div class="ib2-policy-head"><span>SELECTED LENDER</span><strong>Eligibility &amp; loan policy</strong></div><div data-ib2-policy-preview>' + selectedTerms(s, 'infrastructure') + '</div></aside></div>' +
        '<p class="ib2-footnote">USD sovereign lending only. Local-currency settlement agreements remain in Trade &amp; Commerce.</p></section>';
    } else if (activeView === 'status') {
      view = '<section class="ib2-section" data-ib2-panel="status"><div class="ib2-section-title"><div><span class="ib2-step">02</span><h3>Applications &amp; negotiations</h3></div><span class="ib2-section-hint">Pending · offers · decisions · counter-offers</span></div>' +
        '<div class="ib2-table-wrap"><table class="ib2-table ib2-status-table"><thead><tr><th>Bank / principal</th><th>Rate &amp; term</th><th>Total return · yearly · monthly</th><th>Status / response time</th><th>Action</th></tr></thead><tbody>' + activityRows(s) + '</tbody></table></div>' +
        '<div class="ib2-two-columns"><section class="ib2-section ib2-subsection"><div class="ib2-section-title"><h3>Requests received from other countries</h3></div>' +
        '<p class="ib2-description">Review the borrower’s credit limit, set the offer amount and send a decision.</p>' + incomingRequestCards(s) + '</section>' +
        '<section class="ib2-section ib2-subsection"><div class="ib2-section-title"><h3>Offers and negotiation replies</h3></div>' +
        '<p class="ib2-description">Accept an offer or send a counter-offer. Treasury changes only after acceptance.</p>' + receivedOfferCards(s) + '</section></div></section>';
    } else if (activeView === 'loans') {
      view = '<section class="ib2-section" data-ib2-panel="loans"><div class="ib2-section-title"><div><h3>Active loans &amp; repayments</h3></div><span class="ib2-section-hint">Outstanding balance · interest · payment schedule</span></div>' +
        '<div class="ib2-table-wrap ib2-desktop-contracts"><table class="ib2-table ib2-contract-table"><thead><tr><th>Loan / lender</th><th>Principal</th><th>Interest due</th><th>Rate / remaining term</th><th>Yearly / monthly payment</th><th>Status</th><th>Repayment</th></tr></thead><tbody>' + contractRows(s) + '</tbody></table></div>' + contractCards(s) +
        '<p class="ib2-footnote">World Bank debt service follows its Treasury schedule. Institutional and bilateral repayments can be submitted against the selected contract.</p></section>';
    } else if (activeView === 'banks') {
      view = bankPolicyMarkup(s);
    } else if (activeView === 'world') {
      view = worldBoardMarkup();
    } else {
      view = ledgerMarkup(s);
    }
    host.innerHTML = '<section class="ib2-root" data-ib2-root data-gbank-panel>' +
      '<div class="ib2-summary-grid" aria-label="Current banking position">' +
      '<article class="ib2-summary ib2-summary--teal"><small>Available Treasury</small><strong>' + esc(money(s.account && s.account.availableTreasuryUsd)) + '</strong><span>Funds available for government payments</span></article>' +
      '<article class="ib2-summary ib2-summary--blue"><small>Outstanding debt</small><strong>' + esc(money(s.outstandingUsd)) + '</strong><span>Current borrower obligations</span></article>' +
      '<article class="ib2-summary ib2-summary--violet"><small>Active loans</small><strong>' + esc(number(s.activeCount, 0)) + '</strong><span>Active borrower contracts</span></article>' +
      '<article class="ib2-summary ib2-summary--amber"><small>Pending decisions</small><strong>' + esc(number(s.pendingCount, 0)) + '</strong><span>Offers awaiting your response</span></article>' +
      '</div>' + banner + tabs + view + '</section>';
    var form = host.querySelector('[data-ib2-form="apply"]');
    if (form) {
      var lender = form.querySelector('[data-ib2-lender]');
      if (lender) lender.value = activeLender;
      var purpose = form.querySelector('[data-ib2-purpose]').value || 'infrastructure';
      updateApplyPolicy(host, s, purpose, true);
      updateRepaymentPreview(host);
    }
    if (activeView === 'world') startWorldBoardLoad(host);
  }
  function updateApplyPolicy(host, snapshot, purpose, resetDefaults) {
    var form = host.querySelector('[data-ib2-form="apply"]');
    if (!form) return;
    var value = form.querySelector('[data-ib2-lender]').value;
    selectedLender = value;
    var parts = value.split(':');
    var institution = parts[0] === 'institution' ? getInstitution(snapshot, parts[1]) : null;
    var programField = form.querySelector('.ib2-program-field');
    var programSelect = form.querySelector('[data-ib2-program]');
    if (programField) programField.hidden = !institution || institution.id === 'WORLD_BANK';
    if (programSelect && institution) {
      var oldProgram = programSelect.value;
      programSelect.innerHTML = getProgramOptions(institution, purpose || 'infrastructure');
      if (oldProgram && Array.prototype.some.call(programSelect.options, function (option) { return option.value === oldProgram; }))
        programSelect.value = oldProgram;
    }
    var defaults = getLenderDefaults(snapshot, purpose || 'infrastructure', value, programSelect && programSelect.value);
    var rate = form.querySelector('[name="annualInterestRatePct"]');
    var term = form.querySelector('[name="termYears"]');
    var grace = form.querySelector('[name="graceYears"]');
    var amount = form.querySelector('[name="amountUsd"]');
    var autoRate = host.querySelector('[data-ib2-auto-rate]');
    var scheduleNote = host.querySelector('[data-ib2-schedule-note]');
    if (defaults) {
      if (rate) {
        rate.value = Number(defaults.rate).toFixed(2);
      }
      if (term) term.value = String(defaults.term);
      if (grace) grace.value = String(defaults.grace);
      if (amount && finite(defaults.maxAmount) !== null) amount.setAttribute('data-max-usd', String(defaults.maxAmount));
      else if (amount) amount.removeAttribute('data-max-usd');
      if (autoRate) autoRate.textContent = pct(defaults.rate) + (defaults.lenderBand ? ' · ' + defaults.lenderBand : '');
      if (scheduleNote) scheduleNote.textContent = defaults.eligible === false
        ? 'Current credit or liquidity policy blocks this application.'
        : 'Policy term: ' + number(defaults.term, 0) + ' years · grace: ' + number(defaults.grace, 0) + ' years.';
    } else {
      if (rate) rate.value = '';
      if (term) term.value = '';
      if (grace) grace.value = '';
      if (autoRate) autoRate.textContent = 'Policy unavailable';
      if (scheduleNote) scheduleNote.textContent = 'The selected lender policy is unavailable. No application can be estimated.';
    }
    var preview = host.querySelector('[data-ib2-policy-preview]');
    if (preview) preview.innerHTML = selectedTerms(snapshot, purpose || 'infrastructure');
    updateRepaymentPreview(host);
  }
  function formValues(form, submitter) {
    var data = {};
    Array.prototype.forEach.call(form.elements || [], function (field) {
      if (field && field.name && field.type !== 'button' && field.type !== 'submit') data[field.name] = field.value;
    });
    if (submitter && submitter.name) data[submitter.name] = submitter.value;
    return data;
  }
  function submitApply(form, host) {
    var data = formValues(form);
    var s = getSnapshot();
    var amount = parseAmount(data.amountUsd);
    var rate = finite(data.annualInterestRatePct);
    var term = finite(data.termYears);
    var grace = finite(data.graceYears);
    var lenderValue = String(data.lender || selectedLender);
    var defaults = getLenderDefaults(s, data.purpose || 'infrastructure', lenderValue, data.programKey);
    if (amount === null || amount <= 0 || rate === null || term === null || grace === null) {
      notice = { ok: false, text: 'Enter a valid principal (for example 2.5B) and review the lender policy terms.' };
      render(host);
      return;
    }
    if (!defaults || defaults.eligible !== true) {
      notice = { ok: false, text: 'The selected lender is not eligible to approve this loan under its current credit or liquidity policy.' };
      render(host);
      return;
    }
    if (finite(defaults.maxAmount) !== null && amount > defaults.maxAmount + 0.01) {
      notice = { ok: false, text: 'Requested principal exceeds this lender’s current maximum of ' + money(defaults.maxAmount) + '.' };
      render(host);
      return;
    }
    if (rate < defaults.minRate - 0.0001 || rate > defaults.maxRate + 0.0001) {
      notice = { ok: false, text: 'Proposed interest must remain within this lender’s allowed ' + pct(defaults.minRate) + '–' + pct(defaults.maxRate) + ' range.' };
      render(host);
      return;
    }
    var parts = lenderValue.split(':');
    var result;
    if (parts[0] === 'country') {
      result = bank.requestCountryLoan({
        borrowerCountryCode: s.playerCode,
        lenderCountryCode: parts[1],
        amountUsd: amount,
        purpose: data.purpose,
        annualInterestRatePct: rate,
        termYears: term,
        graceYears: grace
      });
      notice = result && result.ok
        ? { ok: true, text: 'Your loan request with the lender-policy rate was sent to ' + ((result.request && result.request.lenderCountryName) || parts[1]) + '. It enters the next 5-game-day NPC review cycle; no funds have moved.' }
        : { ok: false, text: 'Request not submitted: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || '') };
    } else if (parts[0] === 'institution' && parts[1] === 'WORLD_BANK') {
      if (!worldBank || typeof worldBank.requestLoan !== 'function') result = { ok: false, code: 'WORLD_BANK_RUNTIME_UNAVAILABLE' };
      else result = worldBank.requestLoan({
        countryId: s.playerCode, amountUsd: amount, purpose: worldBankPurpose(data.purpose),
        annualInterestRatePct: rate, termYears: term, graceYears: grace, settlementCurrencyCode: 'USD'
      });
      notice = result && result.ok
        ? { ok: true, text: 'World Bank credit review passed. ' + money(result.loan && result.loan.originalPrincipalUsd) + ' was posted to Treasury immediately.' }
        : { ok: false, text: 'World Bank request not approved: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || '') };
    } else {
      var institution = getInstitution(s, parts[1]);
      var key = String(data.programKey || '').split(':');
      var programId = key[1] || (institution && institution.programs && institution.programs[0] && institution.programs[0].id);
      result = bank.requestInstitutionFinance({
        countryId: s.playerCode, institutionId: parts[1], programId: programId,
        amountUsd: amount, annualInterestRatePct: rate, termYears: term, graceYears: grace
      });
      notice = result && result.ok
        ? { ok: true, text: 'Application reviewed: ' + statusLabel(result.application && result.application.status) + '. Accept the lender offer in Applications & negotiations before funds enter Treasury.' }
        : { ok: false, text: 'Application not approved: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || result && result.application && result.application.decisionReason || '') };
    }
    if (result && result.ok) activeView = 'status';
    render(host);
  }
  function submitForm(form, host, submitter) {
    var type = form.getAttribute('data-ib2-form');
    var data = formValues(form, submitter);
    var result = null;
    if (type === 'apply') return submitApply(form, host);
    if (type === 'lender-decision') {
      result = bank.respondToCountryLoanRequest({ requestId: data.requestId,
        decision: data.decision || 'OFFER', amountUsd: parseAmount(data.amountUsd),
        annualInterestRatePct: finite(data.annualInterestRatePct),
        termYears: finite(data.termYears), graceYears: finite(data.graceYears) });
      notice = result && result.ok
        ? { ok: true, text: data.decision === 'REJECT' ? 'Loan request declined. No money was transferred.' : 'Loan offer sent. The borrower must accept before your Treasury changes.' }
        : { ok: false, text: 'Lender decision failed: ' + ((result && result.code) || 'Unknown error') };
      activeView = 'status';
    } else if (type === 'counter-offer') {
      result = bank.counterCountryLoanOffer({ requestId: data.requestId, amountUsd: parseAmount(data.amountUsd),
        annualInterestRatePct: finite(data.annualInterestRatePct), termYears: finite(data.termYears),
        graceYears: finite(data.graceYears) });
      notice = result && result.ok
        ? { ok: true, text: 'Counter-offer sent. The lender must review the revised terms.' }
        : { ok: false, text: 'Counter-offer failed: ' + ((result && result.code) || 'Unknown error') };
      activeView = 'status';
    } else if (type === 'repay-institution') {
      result = bank.repayInstitutionFinance({ contractId: data.contractId, amountUsd: parseAmount(data.amountUsd) });
      notice = result && result.ok
        ? { ok: true, text: 'Repayment recorded. Principal and interest were posted to the Finance ledger.' }
        : { ok: false, text: 'Repayment failed: ' + ((result && result.code) || 'Unknown error') };
      activeView = 'loans';
    } else if (type === 'repay-country') {
      result = bank.repayCountryLoan({ contractId: data.contractId, amountUsd: parseAmount(data.amountUsd) });
      notice = result && result.ok
        ? { ok: true, text: 'Country loan repayment recorded in both countries’ Finance ledgers.' }
        : { ok: false, text: 'Repayment failed: ' + ((result && result.code) || 'Unknown error') };
      activeView = 'loans';
    }
    render(host);
  }
  function handleClick(event) {
    var viewButton = event.target && event.target.closest && event.target.closest('[data-ib2-view]');
    if (viewButton) {
      var viewHost = viewButton.closest('[data-ib2-root]');
      if (viewHost) {
        activeView = viewButton.getAttribute('data-ib2-view') || 'overview';
        notice = null;
        render(viewHost);
      }
      return;
    }
    var hostForUtility = event.target && event.target.closest && event.target.closest('[data-ib2-root]');
    var lenderButton = event.target && event.target.closest && event.target.closest('[data-ib2-use-lender]');
    if (lenderButton && hostForUtility) {
      selectedLender = lenderButton.getAttribute('data-ib2-use-lender') || 'institution:IMF';
      var proposedPurpose = lenderButton.getAttribute('data-ib2-use-purpose');
      activeView = 'apply';
      notice = null;
      render(hostForUtility);
      var form = hostForUtility.querySelector('[data-ib2-form="apply"]');
      if (form && proposedPurpose) {
        var purposeSelect = form.querySelector('[data-ib2-purpose]');
        if (purposeSelect) {
          purposeSelect.value = proposedPurpose;
          updateApplyPolicy(hostForUtility, getSnapshot(), proposedPurpose, true);
        }
      }
      return;
    }
    var worldReload = event.target && event.target.closest && event.target.closest('[data-ib2-world-reload]');
    if (worldReload && hostForUtility) {
      worldBoardState.rows = [];
      worldBoardState.rankings = null;
      worldBoardState.loading = false;
      worldBoardState.complete = false;
      worldBoardState.processedCount = 0;
      worldBoardState.pendingCount = worldBoardState.totalCount || 197;
      worldBoardState.page = 0;
      render(hostForUtility);
      return;
    }
    var worldPager = event.target && event.target.closest && event.target.closest('[data-ib2-world-page]');
    if (worldPager && hostForUtility) {
      worldBoardState.page += Number(worldPager.getAttribute('data-ib2-world-page') || 0);
      renderWorldBoardPanel(hostForUtility);
      return;
    }
    var button = event.target && event.target.closest && event.target.closest('[data-ib2-action]');
    if (!button) return;
    var host = button.closest('[data-ib2-root]');
    if (!host) return;
    var requestId = button.getAttribute('data-request-id');
    var result;
    if (button.getAttribute('data-ib2-action') === 'decline-request') {
      result = bank.respondToCountryLoanRequest({ requestId: requestId, decision: 'REJECT' });
      notice = result && result.ok ? { ok: true, text: 'Loan request declined. No money was transferred.' }
        : { ok: false, text: 'Decision failed: ' + ((result && result.code) || 'Unknown error') };
      activeView = 'status';
    } else if (button.getAttribute('data-ib2-action') === 'accept-institution') {
      result = bank.acceptInstitutionOffer({ requestId: requestId });
      notice = result && result.ok ? { ok: true, text: 'Offer accepted. Funds were disbursed to Treasury and the loan contract is active.' }
        : { ok: false, text: 'Offer acceptance failed: ' + ((result && result.code) || 'Unknown error') };
      if (result && result.ok) activeView = 'loans';
    } else if (button.getAttribute('data-ib2-action') === 'accept-country') {
      result = bank.acceptCountryLoanOffer({ requestId: requestId });
      notice = result && result.ok ? { ok: true, text: 'Country loan accepted. Lender and borrower Treasury ledgers were updated.' }
        : { ok: false, text: 'Offer acceptance failed: ' + ((result && result.code) || 'Unknown error') };
      if (result && result.ok) activeView = 'loans';
    }
    render(host);
  }
  function handleSubmit(event) {
    var form = event.target;
    if (!form || !form.matches || !form.matches('[data-ib2-form]')) return;
    var host = form.closest('[data-ib2-root]');
    if (!host) return;
    event.preventDefault();
    var submitter = event.submitter || null;
    submitForm(form, host, submitter);
  }
  function handleChange(event) {
    var field = event.target;
    if (!field || !field.closest) return;
    var host = field.closest('[data-ib2-root]');
    if (!host) return;
    if (field.matches('[data-ib2-world-sort]')) {
      worldBoardState.sort = field.value || 'gdpUsd';
      worldBoardState.page = 0;
      renderWorldBoardPanel(host);
      return;
    }
    if (field.matches('[data-ib2-lender], [data-ib2-purpose], [data-ib2-program]')) {
      var snapshot = getSnapshot();
      var form = host.querySelector('[data-ib2-form="apply"]');
      var purpose = form && form.querySelector('[data-ib2-purpose]').value || 'infrastructure';
      updateApplyPolicy(host, snapshot, purpose, field.matches('[data-ib2-lender], [data-ib2-purpose]'));
    }
  }
  function handleInput(event) {
    var field = event.target;
    if (!field || !field.closest) return;
    var host = field.closest('[data-ib2-root]');
    if (!host) return;
    if (field.matches('[data-ib2-world-search]')) {
      worldBoardState.search = field.value || '';
      worldBoardState.page = 0;
      renderWorldBoardPanel(host);
      return;
    }
    if (field.matches('[data-ib2-principal], [data-ib2-rate]')) updateRepaymentPreview(host);
  }
  function bind() {
    if (bound || !g.document || typeof g.document.addEventListener !== 'function') return;
    bound = true;
    g.document.addEventListener('click', handleClick);
    g.document.addEventListener('submit', handleSubmit);
    g.document.addEventListener('change', handleChange);
    g.document.addEventListener('input', handleInput);
  }

  bank.renderInternationalBankingPanel = async function (host) {
    var result = await originalRender(host);
    if (!result || result.ok !== true) return result;
    worldBank = g.OmegaWorldBankLending || (g.Omega && g.Omega.WorldBankLending) || worldBank;
    try {
      if (worldBank && typeof worldBank.init === 'function') await worldBank.init();
      bind();
      notice = null;
      render(host);
      return Object.assign({}, result, { uiVersion: VERSION, playerWorkflow: true });
    } catch (error) {
      host.innerHTML = '<section class="ib2-root"><h2>International Banking</h2><p role="alert">Banking data could not be loaded. ' + esc(error && error.message || error) + '</p></section>';
      return { ok: false, code: 'PLAYER_BANKING_UI_FAILED', message: String(error && error.message || error) };
    }
  };
  bank.__omegaPlayerBankingUiV2 = VERSION;
})(typeof window !== 'undefined' ? window : globalThis);
