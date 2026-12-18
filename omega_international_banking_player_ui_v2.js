/* OMEGA International Banking — player workflow UI v2.
 * Presentation adapter only: authoritative lending, Treasury, contracts and ledgers
 * remain owned by the existing Finance, Government Banking and World Bank runtimes.
 */
(function (g) {
  'use strict';

  var VERSION = '2.0.0';
  var bank = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
  if (!bank || typeof bank.renderInternationalBankingPanel !== 'function') return;
  if (bank.__omegaPlayerBankingUiV2) return;

  var originalRender = bank.renderInternationalBankingPanel.bind(bank);
  var worldBank = g.OmegaWorldBankLending || (g.Omega && g.Omega.WorldBankLending);
  var notice = null;
  var selectedLender = 'institution:IMF';
  var bound = false;

  function finite(value) {
    var n = typeof value === 'number' ? value : (value == null || value === '' ? NaN : Number(value));
    return Number.isFinite(n) ? n : null;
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
    if (['ACTIVE', 'APPROVED_AND_DISBURSED', 'APPROVED_AND_POSTED', 'REPAID', 'OFFERED'].indexOf(s) >= 0) return 'good';
    if (['REJECTED', 'DEFAULTED', 'EXPIRED', 'CANCELLED', 'ARREARS'].indexOf(s) >= 0) return 'bad';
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
      ACTIVE: 'Active loan',
      REPAID: 'Fully repaid',
      REJECTED: 'Rejected',
      EXPIRED: 'Expired',
      ARREARS: 'Payment overdue',
      DEFAULTED: 'Defaulted',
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
    var countries = bank.getCentralBanks ? bank.getCentralBanks() : [];
    var policy = playerCode && bank.getCountryLoanPolicy ? bank.getCountryLoanPolicy(playerCode) : null;
    var wbLoans = worldBank && playerCode && worldBank.getLoans ? worldBank.getLoans(playerCode) : [];
    var wbState = worldBank && worldBank.getState ? worldBank.getState() : {};
    var wbApps = (wbState && wbState.applications || []).filter(function (row) {
      return row && row.countryCode === playerCode;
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
      countryLoans: countryLoans,
      institutionNetwork: institutionNetwork,
      institutions: institutions,
      countries: countries,
      policy: policy,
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
      var lenderPolicy = bank.getCountryLoanPolicy ? bank.getCountryLoanPolicy(parts[1]) : null;
      var lender = lenderPolicy && lenderPolicy.lender;
      if (!lender) return '<div class="ib2-policy-line"><strong>Country lender policy</strong><span>তথ্য অনুপস্থিত</span></div>';
      var eligible = lender.eligible === true;
      var lenderTerms = lenderPolicy.negotiation || {};
      var borrowerTerms = snapshot.policy && snapshot.policy.borrower || {};
      var rateFloor = finite(lenderTerms.npcRateMinPct);
      var rateCeiling = finite(lenderTerms.npcRateMaxPct);
      var playerRateFloor = finite(borrowerTerms.recommendedRateMinPct);
      var playerRateCeiling = finite(borrowerTerms.recommendedRateMaxPct);
      var recommendedTerm = finite(borrowerTerms.recommendedTermYears);
      var rateText = rateFloor !== null && rateCeiling !== null
        ? number(rateFloor, 2) + '–' + number(rateCeiling, 2) + '% lender band'
        : 'তথ্য অনুপস্থিত';
      if (playerRateFloor !== null && playerRateCeiling !== null)
        rateText += ' · your risk band ' + number(playerRateFloor, 2) + '–' + number(playerRateCeiling, 2) + '%';
      var termText = recommendedTerm !== null
        ? number(recommendedTerm, 0) + ' years recommended · allowed 3–8'
        : '3–8 years · exact offer after review';
      return '<div class="ib2-policy-grid">' +
        policyMetric('Lending decision', eligible ? 'Eligible to review' : 'Not lending now', eligible ? 'good' : 'bad') +
        policyMetric('Maximum possible offer', money(lender.maximumLendingUsd), '') +
        policyMetric('Uncommitted Treasury', money(lender.availableToLendUsd), '') +
        policyMetric('Annual sovereign rate', rateText, '') +
        policyMetric('Repayment term', termText, '') +
        policyMetric('Grace period', '0–1 years · lender offer', '') + '</div>' +
        '<p class="ib2-policy-note">' + esc(eligible
          ? 'The selected country’s Treasury liquidity and protected reserves set its lending capacity. Its risk model sets the rate band; your country’s risk profile informs the suggested maturity. The lender confirms the final amount, interest, maturity and grace period in its offer.'
          : (lender.reasons || []).join(' ')) + '</p>';
    }
    var institution = getInstitution(snapshot, parts[1]);
    if (!institution) return '<p class="ib2-policy-note">Select a financing institution to view its policy.</p>';
    var cap = finite(institution.availableFacilityUsd);
    var gdp = snapshot.policy && snapshot.policy.characteristics && finite(snapshot.policy.characteristics.gdpUsd);
    var percentageLimit = finite(institution.maxLoanPctGdp);
    var policyMax = cap;
    if (percentageLimit !== null && gdp !== null && gdp > 0) {
      var gdpLimit = gdp * percentageLimit / 100;
      policyMax = cap === null ? gdpLimit : Math.min(cap, gdpLimit);
    }
    var rateText = pct(institution.defaultRatePct);
    var termText = number(institution.defaultTermYears, 0) + ' years';
    var facilityText = cap === null ? 'See credit review' : money(cap);
    if (institution.id === 'WORLD_BANK' && worldBank) {
      var assessment = worldBank.assessCountry ? worldBank.assessCountry(snapshot.playerCode) : null;
      var bounds = worldBank.getNegotiationBounds ? worldBank.getNegotiationBounds(snapshot.playerCode, worldBankPurpose(purpose || 'infrastructure')) : null;
      if (assessment && finite(assessment.maxLoanUsd) !== null) policyMax = assessment.maxLoanUsd;
      if (bounds && bounds.base) {
        rateText = pct(bounds.base.annualInterestRatePct) + ' · permitted ' + pct(bounds.minimumRatePct) + '–' + pct(bounds.maximumRatePct);
        termText = number(bounds.base.termYears, 0) + ' years';
      }
      facilityText = money((worldBank.getFacilitySnapshot && worldBank.getFacilitySnapshot() || {}).liquidityUsd);
    }
    return '<div class="ib2-policy-grid">' +
      policyMetric('Institution', institution.name, '') +
      policyMetric('Available facility', facilityText, '') +
      policyMetric('Your indicative limit', money(policyMax), '') +
      policyMetric('Base annual interest', rateText, '') +
      policyMetric('Standard repayment term', termText, '') +
      policyMetric('Grace period', number(institution.defaultGraceYears, 0) + ' years', '') + '</div>' +
      '<p class="ib2-policy-note">' + esc(institution.id === 'WORLD_BANK'
        ? 'World Bank applies its country credit assessment and its own rate/maturity band. An approved World Bank loan is posted directly to Treasury and immediately appears as an active loan.'
        : 'This is the institution’s own programme policy. Final eligibility, the maximum approved amount and any risk premium are checked when you submit. The offer is not disbursed until you accept it.') + '</p>';
  }
  function policyMetric(label, value, tone) {
    return '<div class="ib2-policy-metric"><small>' + esc(label) + '</small><strong class="' + (tone ? 'is-' + tone : '') + '">' + esc(value) + '</strong></div>';
  }
  function activityRows(snapshot) {
    var rows = [];
    (snapshot.institutionNetwork.applications || []).forEach(function (row) {
      rows.push({
        sort: finite(row.lastUpdatedTurn) || finite(row.createdTurn) || 0,
        lender: row.institutionName,
        detail: money(row.amountUsd) + ' · ' + (row.programLabel || row.programId || ''),
        status: row.status,
        reason: row.decisionReason,
        kind: 'institution',
        requestId: row.requestId
      });
    });
    (snapshot.wbApps || []).forEach(function (row) {
      rows.push({
        sort: finite(row.turn) || 0,
        lender: 'World Bank',
        detail: money(row.amountUsd) + ' · ' + (row.program || 'Development finance'),
        status: row.status,
        reason: row.decisionReason,
        kind: 'world-bank',
        requestId: row.requestId
      });
    });
    (snapshot.countryLoans.requests || []).forEach(function (row) {
      if (row.borrowerCountryCode === snapshot.playerCode) {
        rows.push({
          sort: finite(row.lastUpdatedTurn) || finite(row.createdTurn) || 0,
          lender: row.lenderCountryName,
          detail: money(row.requestedAmountUsd) + ' · country-to-country loan',
          status: row.status,
          reason: row.decisionReason,
          kind: 'country',
          requestId: row.requestId
        });
      }
    });
    rows.sort(function (a, b) { return b.sort - a.sort; });
    if (!rows.length) return '<tr><td colspan="4" class="ib2-empty">No applications yet. Use the form above to request financing.</td></tr>';
    return rows.slice(0, 12).map(function (row) {
      var action = '';
      if (row.kind === 'institution' && row.status === 'APPROVED_PENDING_ACCEPTANCE') {
        action = '<button type="button" class="ib2-btn ib2-btn--accept" data-ib2-action="accept-institution" data-request-id="' + esc(row.requestId) + '">Accept offer &amp; receive funds</button>';
      } else if (row.kind === 'country' && row.status === 'OFFERED') {
        action = '<button type="button" class="ib2-btn ib2-btn--accept" data-ib2-action="accept-country" data-request-id="' + esc(row.requestId) + '">Accept offer</button>';
      } else if (row.kind === 'world-bank' && row.status === 'APPROVED_AND_POSTED') {
        action = '<span class="ib2-muted">Funds already posted</span>';
      } else {
        action = '<span class="ib2-muted">No action required</span>';
      }
      var reason = String(row.reason || '').trim();
      return '<tr><td><strong>' + esc(row.lender || '—') + '</strong><small>' + esc(row.detail) + '</small>' +
        (reason && ['REJECTED', 'COUNTERED'].includes(String(row.status || '').toUpperCase()) ? '<small class="ib2-decision-reason">' + esc(reason.slice(0, 150)) + '</small>' : '') + '</td>' +
        '<td><span class="ib2-status ib2-status--' + statusTone(row.status) + '">' + esc(statusLabel(row.status)) + '</span></td>' +
        '<td>' + esc(number(row.sort, 0)) + '</td><td>' + action + '</td></tr>';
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
        '<label>Offer amount · USD<input name="amountUsd" type="number" min="0.01" max="' + esc(decisionMax) + '" step="0.01" value="' + esc(defaultAmount || row.requestedAmountUsd) + '" required></label>' +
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
        '<label>Amount · USD<input name="amountUsd" type="number" min="0.01" max="' + esc(row.requestedAmountUsd) + '" step="0.01" value="' + esc(row.offeredAmountUsd) + '" required></label>' +
        '<label>Interest %<input name="annualInterestRatePct" type="number" min="2" max="18" step="0.01" value="' + esc(row.annualInterestRatePct) + '" required></label>' +
        '<label>Term · years<input name="termYears" type="number" min="1" max="20" step="1" value="' + esc(row.termYears) + '" required></label>' +
        '<label>Grace · years<input name="graceYears" type="number" min="0" max="5" step="1" value="' + esc(row.graceYears) + '" required></label>' +
        '<button type="submit" class="ib2-btn ib2-btn--quiet">Send counter-offer</button></form></details></article>';
    }).join('');
  }
  function contractRows(snapshot) {
    var rows = [];
    snapshot.institutionNetwork.contracts.forEach(function (row) {
      rows.push({ type: 'Institution', lender: row.institutionName, code: row.contractId,
        principal: row.outstandingPrincipalUsd, interest: row.accruedInterestUsd, rate: row.annualInterestRatePct,
        term: row.termYears, status: row.status, borrower: true, kind: 'institution' });
    });
    snapshot.countryLoans.contracts.forEach(function (row) {
      rows.push({
        type: row.borrowerCountryCode === snapshot.playerCode ? 'Country loan · borrowed' : 'Country loan · lent',
        lender: row.borrowerCountryCode === snapshot.playerCode ? row.lenderCountryName : row.borrowerCountryName,
        code: row.contractId, principal: row.outstandingPrincipalUsd, interest: row.accruedInterestUsd,
        rate: row.annualInterestRatePct, term: row.termYears, status: row.status,
        borrower: row.borrowerCountryCode === snapshot.playerCode, kind: 'country'
      });
    });
    snapshot.wbLoans.forEach(function (row) {
      rows.push({ type: 'World Bank', lender: 'World Bank Group', code: row.loanId,
        principal: row.outstandingPrincipalUsd, interest: row.accruedInterestUsd, rate: row.annualInterestRatePct,
        term: row.termYears, status: row.status, borrower: true, kind: 'world-bank' });
    });
    rows.sort(function (a, b) {
      return (['REPAID', 'CANCELLED'].includes(String(a.status).toUpperCase()) ? 1 : 0) -
        (['REPAID', 'CANCELLED'].includes(String(b.status).toUpperCase()) ? 1 : 0);
    });
    if (!rows.length) return '<tr><td colspan="6" class="ib2-empty">No loan contract has been disbursed yet.</td></tr>';
    return rows.slice(0, 16).map(function (row) {
      var due = Math.max(0, finite(row.principal) || 0) + Math.max(0, finite(row.interest) || 0);
      var action = '<span class="ib2-muted">—</span>';
      if (row.borrower && due > 0.01 && row.kind === 'institution') {
        action = '<form class="ib2-inline-pay" data-ib2-form="repay-institution"><input type="hidden" name="contractId" value="' + esc(row.code) + '">' +
          '<input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="' + esc(due) + '" step="0.01" value="' + esc(Math.min(due, 1000000).toFixed(2)) + '" required>' +
          '<button class="ib2-btn ib2-btn--pay" type="submit">Pay</button></form>';
      } else if (row.borrower && due > 0.01 && row.kind === 'country') {
        action = '<form class="ib2-inline-pay" data-ib2-form="repay-country"><input type="hidden" name="contractId" value="' + esc(row.code) + '">' +
          '<input aria-label="Repayment amount USD" name="amountUsd" type="number" min="0.01" max="' + esc(due) + '" step="0.01" value="' + esc(Math.min(due, 1000000).toFixed(2)) + '" required>' +
          '<button class="ib2-btn ib2-btn--pay" type="submit">Pay</button></form>';
      } else if (row.borrower && due > 0.01 && row.kind === 'world-bank') {
        action = '<span class="ib2-muted">Treasury auto-service</span>';
      }
      return '<tr><td><strong>' + esc(row.type) + '</strong><small>' + esc(row.lender || '') + '</small></td>' +
        '<td>' + esc(money(row.principal)) + '</td><td>' + esc(money(row.interest)) + '</td>' +
        '<td>' + esc(pct(row.rate)) + '<small>' + esc(number(row.term, 0)) + ' years · ~' + esc(number((finite(row.term) || 0) * 365, 0)) + ' turns</small></td>' +
        '<td><span class="ib2-status ib2-status--' + statusTone(row.status) + '">' + esc(statusLabel(row.status)) + '</span></td><td>' + action + '</td></tr>';
    }).join('');
  }
  function render(host) {
    var s = getSnapshot();
    var institutions = s.institutions || [];
    var activeLender = String(selectedLender || 'institution:IMF');
    if (!activeLender || (activeLender.indexOf('institution:') === 0 && !getInstitution(s, activeLender.split(':')[1]))) {
      activeLender = 'institution:IMF';
      selectedLender = activeLender;
    }
    var options = '<optgroup label="International institutions">' + institutionOptionRows(institutions) + '</optgroup>' +
      '<optgroup label="Country lenders">' + countryOptionRows(s.countries, s.playerCode) + '</optgroup>';
    var applicationLimit = s.policy && s.policy.borrower && s.policy.borrower.maximumLoanUsd;
    var confidence = s.policy && s.policy.characteristics && s.policy.characteristics.dataConfidencePct;
    var banner = notice ? '<div class="ib2-notice ib2-notice--' + (notice.ok ? 'good' : 'bad') + '" role="status">' + esc(notice.text) + '</div>' : '';
    host.innerHTML = '<section class="ib2-root" data-ib2-root data-gbank-panel>' +
      '<header class="ib2-hero"><div><span class="ib2-eyebrow">GOVERNMENT · TREASURY &amp; FINANCE</span><h2>International Banking</h2>' +
      '<p>Apply for sovereign finance, track decisions and manage repayments in one place.</p></div>' +
      '<div class="ib2-country-chip"><span class="ib2-country-dot"></span><div><small>PLAYER COUNTRY</small><strong>' + esc(s.account && s.account.countryName || s.playerCode || 'তথ্য অনুপস্থিত') + '</strong></div></div></header>' +
      banner +
      '<section class="ib2-summary-grid" aria-label="Banking summary">' +
      '<article class="ib2-summary ib2-summary--blue"><small>Available Treasury</small><strong>' + esc(money(s.account && s.account.availableTreasuryUsd)) + '</strong><span>After pending payment holds</span></article>' +
      '<article class="ib2-summary ib2-summary--violet"><small>Outstanding loan balance</small><strong>' + esc(money(s.outstandingUsd)) + '</strong><span>Principal + accrued interest</span></article>' +
      '<article class="ib2-summary ib2-summary--teal"><small>Active borrowed loans</small><strong>' + esc(number(s.activeCount, 0)) + '</strong><span>Institution, country and World Bank</span></article>' +
      '<article class="ib2-summary ib2-summary--amber"><small>Offers needing your decision</small><strong>' + esc(number(s.pendingCount, 0)) + '</strong><span>Review or accept below</span></article></section>' +
      '<section class="ib2-section ib2-apply-section"><div class="ib2-section-title"><div><span class="ib2-step">01</span><h3>Apply for a loan</h3></div><span class="ib2-section-hint">One form · lender-specific rules</span></div>' +
      '<div class="ib2-apply-layout"><form class="ib2-apply-form" data-ib2-form="apply">' +
      '<label class="ib2-field ib2-field--wide">Who do you want to borrow from?<select name="lender" data-ib2-lender>' + options + '</select></label>' +
      '<label class="ib2-field">Purpose<select name="purpose" data-ib2-purpose>' + purposeOptions() + '</select></label>' +
      '<label class="ib2-field">Amount requested · USD<input name="amountUsd" type="number" min="0.01" step="0.01" placeholder="e.g. 500000000" required></label>' +
      '<div class="ib2-field ib2-program-field"><label>Institution programme<select name="programKey" data-ib2-program></select></label></div>' +
      '<div class="ib2-field ib2-institution-terms"><label>Annual interest · % <input name="annualInterestRatePct" type="number" min="0" max="18" step="0.01" placeholder="Use lender policy default"></label></div>' +
      '<div class="ib2-field ib2-institution-terms"><label>Repayment period · years <input name="termYears" type="number" min="1" max="40" step="1" placeholder="Use lender policy default"></label></div>' +
      '<div class="ib2-field ib2-institution-terms"><label>Grace period · years <input name="graceYears" type="number" min="0" max="6" step="1" placeholder="Use lender policy default"></label></div>' +
      '<div class="ib2-form-foot"><span>1 year ≈ 365 game turns. Leave rate and term blank to use the lender’s standard offer.</span><button type="submit" class="ib2-btn ib2-btn--primary">Submit loan application <span aria-hidden="true">→</span></button></div></form>' +
      '<aside class="ib2-policy-card"><div class="ib2-policy-head"><span>SELECTED LENDER</span><strong>Loan policy preview</strong></div><div data-ib2-policy-preview>' + selectedTerms(s, 'infrastructure') + '</div></aside></div>' +
      '<div class="ib2-credit-note">Your borrower credit evidence: ' + esc(pct(confidence)) + ' confidence · Indicative borrower ceiling: ' + esc(money(applicationLimit)) + '. Actual approval depends on the selected lender’s policy and available funds.</div></section>' +
      '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">02</span><h3>Applications &amp; decisions</h3></div><span class="ib2-section-hint">Live status · accept offers here</span></div>' +
      '<div class="ib2-table-wrap"><table class="ib2-table"><thead><tr><th>Lender &amp; request</th><th>Current status</th><th>Updated turn</th><th>Your next action</th></tr></thead><tbody>' + activityRows(s) + '</tbody></table></div></section>' +
      '<section class="ib2-two-columns"><section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">03</span><h3>Requests sent to your country</h3></div></div>' +
      '<p class="ib2-description">Other countries may ask your government for a loan. You decide the amount, interest and repayment period.</p>' + incomingRequestCards(s) + '</section>' +
      '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">04</span><h3>Offers from other countries</h3></div></div>' +
      '<p class="ib2-description">Review the lender’s terms before accepting. Funds move only after your acceptance.</p>' + receivedOfferCards(s) + '</section></section>' +
      '<section class="ib2-section"><div class="ib2-section-title"><div><span class="ib2-step">05</span><h3>Loans &amp; repayments</h3></div><span class="ib2-section-hint">Outstanding amounts and payment actions</span></div>' +
      '<div class="ib2-table-wrap"><table class="ib2-table ib2-contract-table"><thead><tr><th>Loan / lender</th><th>Principal remaining</th><th>Interest due</th><th>Rate &amp; period</th><th>Status</th><th>Repayment</th></tr></thead><tbody>' + contractRows(s) + '</tbody></table></div>' +
      '<p class="ib2-footnote">World Bank repayments follow the existing Treasury debt-service schedule. Other institutional and bilateral repayments can be submitted from this table.</p></section>' +
      '<footer class="ib2-footer"><span>USD lending only. For INR or another local trade currency, negotiate directly with the partner country in Trade &amp; Commerce.</span></footer>' +
      '</section>';
    var form = host.querySelector('[data-ib2-form="apply"]');
    if (form) {
      var lender = form.querySelector('[data-ib2-lender]');
      if (lender) lender.value = activeLender;
      updateApplyPolicy(host, s, 'infrastructure');
    }
  }
  function updateApplyPolicy(host, snapshot, purpose) {
    var form = host.querySelector('[data-ib2-form="apply"]');
    if (!form) return;
    var value = form.querySelector('[data-ib2-lender]').value;
    selectedLender = value;
    var parts = value.split(':');
    var programField = form.querySelector('.ib2-program-field');
    var termFields = form.querySelectorAll('.ib2-institution-terms');
    var programSelect = form.querySelector('[data-ib2-program]');
    var institution = parts[0] === 'institution' ? getInstitution(snapshot, parts[1]) : null;
    var isInstitution = parts[0] === 'institution';
    if (programField) programField.hidden = !isInstitution || (institution && institution.id === 'WORLD_BANK');
    Array.prototype.forEach.call(termFields, function (node) { node.hidden = !isInstitution; });
    if (programSelect && institution) {
      programSelect.innerHTML = getProgramOptions(institution, purpose || 'infrastructure');
    }
    var preview = host.querySelector('[data-ib2-policy-preview]');
    if (preview) preview.innerHTML = selectedTerms(snapshot, purpose || 'infrastructure');
    var rate = form.querySelector('[name="annualInterestRatePct"]');
    var term = form.querySelector('[name="termYears"]');
    var grace = form.querySelector('[name="graceYears"]');
    if (institution && institution.id === 'WORLD_BANK' && worldBank) {
      var bounds = worldBank.getNegotiationBounds && worldBank.getNegotiationBounds(snapshot.playerCode, purpose || 'infrastructure');
      if (rate && bounds) { rate.min = bounds.minimumRatePct; rate.max = bounds.maximumRatePct; }
      if (term && bounds) { term.min = bounds.minimumTermYears; term.max = bounds.maximumTermYears; }
      if (grace && bounds) { grace.min = bounds.minimumGraceYears; grace.max = bounds.maximumGraceYears; }
    } else {
      if (rate) { rate.min = 0; rate.max = 18; }
      if (term) { term.min = 1; term.max = institution ? institution.maximumTermYears || 40 : 40; }
      if (grace) { grace.min = 0; grace.max = institution ? Math.min(6, institution.defaultGraceYears || 6) : 6; }
    }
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
    var amount = finite(data.amountUsd);
    if (amount === null || amount <= 0) {
      notice = { ok: false, text: 'Enter a valid loan amount.' };
      render(host);
      return;
    }
    var parts = String(data.lender || selectedLender).split(':');
    var result;
    if (parts[0] === 'country') {
      result = bank.requestCountryLoan({
        borrowerCountryCode: s.playerCode,
        lenderCountryCode: parts[1],
        amountUsd: amount,
        purpose: data.purpose
      });
      notice = result && result.ok
        ? { ok: true, text: 'Loan request sent to ' + ((result.request && result.request.lenderCountryName) || parts[1]) + '. Status: waiting for that country’s decision. No funds have moved yet.' }
        : { ok: false, text: 'Request not submitted: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || '') };
    } else if (parts[0] === 'institution' && parts[1] === 'WORLD_BANK') {
      if (!worldBank || typeof worldBank.requestLoan !== 'function') result = { ok: false, code: 'WORLD_BANK_RUNTIME_UNAVAILABLE' };
      else result = worldBank.requestLoan({
        countryId: s.playerCode,
        amountUsd: amount,
        purpose: worldBankPurpose(data.purpose),
        annualInterestRatePct: finite(data.annualInterestRatePct),
        termYears: finite(data.termYears),
        graceYears: finite(data.graceYears),
        settlementCurrencyCode: 'USD'
      });
      notice = result && result.ok
        ? { ok: true, text: 'World Bank credit review passed. ' + money(result.loan && result.loan.originalPrincipalUsd) + ' was posted to Treasury and the loan is now active.' }
        : { ok: false, text: 'World Bank request not approved: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || '') };
    } else {
      var institution = getInstitution(s, parts[1]);
      var key = String(data.programKey || '').split(':');
      var programId = key[1] || (institution && institution.programs && institution.programs[0] && institution.programs[0].id);
      result = bank.requestInstitutionFinance({
        countryId: s.playerCode,
        institutionId: parts[1],
        programId: programId,
        amountUsd: amount,
        annualInterestRatePct: finite(data.annualInterestRatePct),
        termYears: finite(data.termYears),
        graceYears: finite(data.graceYears)
      });
      notice = result && result.ok
        ? { ok: true, text: 'Application reviewed: ' + statusLabel(result.application && result.application.status) + '. Accept the offer in Applications & decisions before funds enter Treasury.' }
        : { ok: false, text: 'Application not approved: ' + ((result && result.code) || 'Unknown error') + '. ' + ((result && result.message) || result && result.application && result.application.decisionReason || '') };
    }
    render(host);
  }
  function submitForm(form, host, submitter) {
    var type = form.getAttribute('data-ib2-form');
    var data = formValues(form, submitter);
    var result = null;
    if (type === 'apply') return submitApply(form, host);
    if (type === 'lender-decision') {
      result = bank.respondToCountryLoanRequest({
        requestId: data.requestId,
        decision: data.decision || 'OFFER',
        amountUsd: finite(data.amountUsd),
        annualInterestRatePct: finite(data.annualInterestRatePct),
        termYears: finite(data.termYears),
        graceYears: finite(data.graceYears)
      });
      notice = result && result.ok
        ? { ok: true, text: data.decision === 'REJECT' ? 'Loan request declined. No money was transferred.' : 'Loan offer sent. The borrower must accept before your Treasury changes.' }
        : { ok: false, text: 'Lender decision failed: ' + ((result && result.code) || 'Unknown error') };
    } else if (type === 'counter-offer') {
      result = bank.counterCountryLoanOffer({
        requestId: data.requestId,
        amountUsd: finite(data.amountUsd),
        annualInterestRatePct: finite(data.annualInterestRatePct),
        termYears: finite(data.termYears),
        graceYears: finite(data.graceYears)
      });
      notice = result && result.ok
        ? { ok: true, text: 'Counter-offer sent. The lender must review the revised terms.' }
        : { ok: false, text: 'Counter-offer failed: ' + ((result && result.code) || 'Unknown error') };
    } else if (type === 'repay-institution') {
      result = bank.repayInstitutionFinance({ contractId: data.contractId, amountUsd: finite(data.amountUsd) });
      notice = result && result.ok
        ? { ok: true, text: 'Repayment recorded. Principal and interest were posted to the Finance ledger.' }
        : { ok: false, text: 'Repayment failed: ' + ((result && result.code) || 'Unknown error') };
    } else if (type === 'repay-country') {
      result = bank.repayCountryLoan({ contractId: data.contractId, amountUsd: finite(data.amountUsd) });
      notice = result && result.ok
        ? { ok: true, text: 'Country loan repayment recorded in both countries’ Finance ledgers.' }
        : { ok: false, text: 'Repayment failed: ' + ((result && result.code) || 'Unknown error') };
    }
    render(host);
  }
  function handleClick(event) {
    var button = event.target && event.target.closest && event.target.closest('[data-ib2-action]');
    if (!button) return;
    var host = button.closest('[data-ib2-root]');
    if (!host) return;
    var requestId = button.getAttribute('data-request-id');
    var result;
    if (button.getAttribute('data-ib2-action') === 'decline-request') {
      result = bank.respondToCountryLoanRequest({ requestId: requestId, decision: 'REJECT' });
      notice = result && result.ok
        ? { ok: true, text: 'Loan request declined. No money was transferred.' }
        : { ok: false, text: 'Decision failed: ' + ((result && result.code) || 'Unknown error') };
    } else if (button.getAttribute('data-ib2-action') === 'accept-institution') {
      result = bank.acceptInstitutionOffer({ requestId: requestId });
      notice = result && result.ok
        ? { ok: true, text: 'Offer accepted. Funds were disbursed to Treasury and the loan contract is active.' }
        : { ok: false, text: 'Offer acceptance failed: ' + ((result && result.code) || 'Unknown error') };
    } else if (button.getAttribute('data-ib2-action') === 'accept-country') {
      result = bank.acceptCountryLoanOffer({ requestId: requestId });
      notice = result && result.ok
        ? { ok: true, text: 'Country loan accepted. Lender and borrower Treasury ledgers were updated.' }
        : { ok: false, text: 'Offer acceptance failed: ' + ((result && result.code) || 'Unknown error') };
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
    if (field.matches('[data-ib2-lender], [data-ib2-purpose]')) {
      var snapshot = getSnapshot();
      var form = host.querySelector('[data-ib2-form="apply"]');
      var purpose = form && form.querySelector('[data-ib2-purpose]').value || 'infrastructure';
      updateApplyPolicy(host, snapshot, purpose);
    }
  }
  function bind() {
    if (bound || !g.document || typeof g.document.addEventListener !== 'function') return;
    bound = true;
    g.document.addEventListener('click', handleClick);
    g.document.addEventListener('submit', handleSubmit);
    g.document.addEventListener('change', handleChange);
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
