/* OMEGA UI v2 common ministry detail surface.
 * Domain values are surfaced only when a registered gateway/runtime record exists.
 */
(function (g) {
  'use strict';
  var DOMAIN_BY_MINISTRY = {
    trade:'trade', production:'economy', taxes:'economy', central_bank:'finance', laws:'justice',
    education:'education', infrastructure:'infrastructure', science_research:'technology',
    defense:'defense', foreign_affairs:'foreign', energy_mining:'resource',
    intelligence_cyber:'intelligence', agriculture_food:'agriculture', interior_security:'interior',
    health_welfare:'health', treasury_finance:'finance', mega_projects:'projects'
  };
  var SECTIONS = ['dashboard','operations','assets','budget','reports','market','settlement'];
  var SECTION_LABELS = { dashboard:'Overview', operations:'Operations / Programmes', assets:'People & Assets', budget:'Budget', reports:'Reports', market:'Global Commodity Market', settlement:'Trade Settlement' };
  var PHOTO_BY_MINISTRY = {
    interior_security:'bangladesh-police-headquarters', health_welfare:'chittagong-hospital',
    energy_mining:'open-pit-mine', production:'industrial-production-line',
    foreign_affairs:'un-assembly-building', agriculture_food:'wheat-field', infrastructure:'container-ship'
  };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]; }); }
  function pickNumber(v) { if (v === null || v === undefined || v === '') return null; var n = Number(v); return Number.isFinite(n) ? n : null; }
  function getMinistry(id, countryId) {
    var government = g.OmegaUIV2Government;
    if (government && typeof government.getMinistry === 'function') {
      return government.getMinistry(id, countryId);
    }
    var rows = government && typeof government.getMinistryRows === 'function'
      ? government.getMinistryRows(countryId, false) : [];
    for (var i = 0; i < rows.length; i += 1) if (rows[i].id === String(id)) return rows[i];
    return null;
  }
  function domainRecord(country, id) {
    var gateway = g.OmegaCountryDataGateway || (g.Omega && g.Omega.CountryDataGateway);
    var domain = DOMAIN_BY_MINISTRY[id];
    if (!gateway || typeof gateway.getDomainRecord !== 'function' || !domain) return { ok:false, record:null, reason:'DOMAIN_SOURCE_GATEWAY_UNAVAILABLE', domain:domain || null };
    try { return gateway.getDomainRecord(country, domain); } catch (_) { return { ok:false, record:null, reason:'DOMAIN_RECORD_READ_FAILED', domain:domain }; }
  }
  function scalarRows(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return [];
    return Object.keys(record).filter(function (key) {
      var value = record[key];
      return value === null || ['string','number','boolean'].indexOf(typeof value) >= 0;
    }).slice(0, 16).map(function (key) {
      var value = record[key];
      return { key:key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g,' '), value:value == null || value === '' ? 'Not recorded' : String(value) };
    });
  }
  function photo(id, alt) {
    var lib = g.OmegaUIPhotoAssets;
    var item = lib && typeof lib.get === 'function' ? lib.get(id) : null;
    var safeId = /^[a-z0-9-]+$/.test(String(id || '')) ? String(id) : '';
    var path = item && /^assets\/ui-photos\/[a-z0-9-]+\.webp$/.test(String(item.path || ''))
      ? item.path : (safeId ? 'assets/ui-photos/' + safeId + '.webp' : '');
    if (!path) return '<div class="omega-v2-photo-placeholder" role="img" aria-label="' + esc(alt || 'Reference photo') + '">PHOTO UNAVAILABLE</div>';
    var caption = item && item.caption || alt || 'Reference photo';
    var credit = item && item.author && item.sourcePageUrl && item.licenseUrl
      ? '<small class="omega-v2-photo-credit">Photo: <a href="' + esc(item.sourcePageUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(item.author) + '</a> · <a href="' + esc(item.licenseUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(item.licenseShortName || 'License') + '</a></small>'
      : '';
    return '<figure class="omega-v2-photo"><img loading="lazy" decoding="async" width="1280" height="720" src="' + esc(path) + '" alt="' + esc(alt || caption) + '"><figcaption>' + esc(caption) + '<small>Reference only; imagery does not establish current ownership or operation.</small>' + credit + '</figcaption></figure>';
  }
  function safeVisualPath(value) {
    var path = String(value || '');
    return /^assets\/[a-zA-Z0-9_ .()\/-]+\.(?:webp|png|jpe?g|svg)$/i.test(path) && path.indexOf('..') < 0 ? path : '';
  }
  function ministryVisualMarkup(id, row) {
    var registry = g.OmegaUIV2MinistryVisualRegistry;
    var visual = registry && typeof registry.get === 'function' ? registry.get(id) : null;
    if (!visual) {
      var fallback = PHOTO_BY_MINISTRY[id];
      return fallback ? photo(fallback, (row && row.title || id) + ' reference image') : '';
    }
    function image(path, alt, className) {
      var safe = safeVisualPath(path);
      if (!safe) return '';
      return '<img class="' + className + '" loading="lazy" decoding="async" src="' + esc(safe) + '" alt="' + esc(alt || visual.title || id) + '">';
    }
    var cover = image(visual.image, visual.alt || visual.title || id, 'omega-v2-ministry-detail-cover-image');
    var gallery = Array.isArray(visual.gallery) ? visual.gallery.filter(function (path) { return !!safeVisualPath(path); }).slice(0, 4) : [];
    var galleryMarkup = gallery.map(function (path, index) {
      return '<figure class="omega-v2-ministry-detail-gallery-item">' +
        image(path, visual.title + ' additional reference ' + (index + 1), 'omega-v2-ministry-detail-gallery-image') +
        '<figcaption>Additional reference asset</figcaption></figure>';
    }).join('');
    if (!cover && !galleryMarkup) return '';
    return '<section class="omega-v2-ministry-visual" data-omega-v2-ministry-visual="' + esc(id) + '" aria-label="' + esc((visual.title || id) + ' visual profile') + '">' +
      (cover ? '<figure class="omega-v2-ministry-detail-cover">' + cover +
        '<figcaption><strong>' + esc(visual.title || row && row.title || id) + '</strong><small>' +
        esc(visual.alt || 'Local ministry reference image') +
        ' · Illustrative imagery, not proof of current ownership or activity</small></figcaption></figure>' : '') +
      (galleryMarkup ? '<div class="omega-v2-ministry-detail-gallery" aria-label="Additional ministry assets">' + galleryMarkup + '</div>' : '') +
      '</section>';
  }

  function tradeRegistryCompatibilityMarkup() {
    var registry = g.OmegaUIV2MinistryVisualRegistry;
    var visual = registry && typeof registry.get === 'function' ? registry.get('trade') : null;
    if (!visual) return '';
    // Keep legacy registry URLs discoverable, but fetch only a pre-cached SVG.
    var refs = [visual.image].concat(Array.isArray(visual.gallery) ? visual.gallery : [])
      .filter(function (path) { return !!safeVisualPath(path); })
      .map(function (path) { return '<span data-reference-image="' + esc(path) + '" hidden></span>'; }).join('');
    return '<section class="omega-v2-ministry-visual" data-omega-v2-ministry-visual="trade" aria-label="Trade & Commerce visual profile">' +
      refs +
      '<img class="omega-v2-ministry-detail-cover-image" loading="lazy" decoding="async" src="assets/omega-global-market/market-header.svg" alt="Local Trade and Commerce illustration">' +
      '</section>';
  }

  function relatedLinks(id, options, section) {
    if (id === 'trade') return '';
    var routes = {
      energy_mining:['resources','Open Mines & Fields'],
      production:['industry','Open Factories & Production'],
      interior_security:['home-affairs','Open Home Affairs'],
      treasury_finance:['economy','Open Economy & Treasury']
    };
    var route = routes[id];
    if (!route) return '';
    var enabled = options && typeof options.onNavigate === 'function';
    return '<div class="omega-v2-actions"><button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-detail-navigate="' + esc(route[0]) + '"' + (enabled ? '' : ' disabled title="Navigation callback is unavailable."') + '>' + esc(route[1]) + '</button></div>';
  }

  function canonicalTradeCountry(value) {
    var raw = String(value || '').trim().toUpperCase();
    var runtime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
    try {
      var profile = runtime && typeof runtime.resolveCountry === 'function' ? runtime.resolveCountry(value) : null;
      var iso = String(profile && (profile.iso3 || profile.alpha3 || profile.countryCode) || '').trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(iso)) return iso;
    } catch (_) {}
    return /^[A-Z]{3}$/.test(raw) ? raw : raw;
  }
  function tradeStateRoot() {
    return g.Game && g.Game.state || g.gameState ||
      g.Omega && g.Omega.Simulation && g.Omega.Simulation.world && g.Omega.Simulation.world.state || {};
  }
  function tradeCountryRecord(section, country) {
    var rows = tradeStateRoot()[section];
    if (!rows || typeof rows !== 'object') return null;
    var keys = [country];
    var runtime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
    try {
      var profile = runtime && runtime.resolveCountry ? runtime.resolveCountry(country) : null;
      [profile && profile.iso3, profile && profile.countryCode, profile && profile.name,
        profile && profile.economyKey, profile && profile.shortName].forEach(function (key) {
          if (key) keys.push(String(key).trim().toUpperCase());
        });
    } catch (_) {}
    for (var i = 0; i < keys.length; i += 1) {
      if (rows[keys[i]] && typeof rows[keys[i]] === 'object') return rows[keys[i]];
    }
    var aliases = keys.map(function (key) { return key.toUpperCase(); });
    var found = Object.keys(rows).find(function (key) {
      return aliases.indexOf(key.trim().toUpperCase()) >= 0;
    });
    return found ? rows[found] : null;
  }
  function finiteTradeNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function buildTradeSettlementModel(countryValue) {
    var country = canonicalTradeCountry(countryValue);
    if (!country) return { ok:false, countryId:null, turn:0, imports:[], exports:[], importTotalByCurrency:[], exportTotalByCurrency:[], openCount:0 };
    var root = tradeStateRoot();
    var simulation = root.simulation || {};
    var turn = Math.max(0, Math.floor(finiteTradeNumber(simulation.turn !== undefined ? simulation.turn : root.turn) || 0));
    var api = g.OmegaBilateralTradeAgreementV1 ||
      (g.Omega && g.Omega.BilateralTradeAgreementV1);
    var rawContracts = [];
    try {
      if (api && typeof api.getContracts === 'function') rawContracts = api.getContracts(country) || [];
      else {
        var ownTrade = tradeCountryRecord('trade', country) || {};
        rawContracts = Array.isArray(ownTrade.bilateralContracts) ? ownTrade.bilateralContracts : [];
      }
    } catch (_) { rawContracts = []; }
    if (!Array.isArray(rawContracts)) rawContracts = [];
    var seen = Object.create(null);
    var imports = [], exports = [];
    var terminal = ['EXPIRED','TERMINATED','RENEWED','CANCELLED','REJECTED','COMPLETED','CLOSED'];
    rawContracts.forEach(function (raw) {
      if (!raw || typeof raw !== 'object') return;
      var agreementId = String(raw.agreementId || raw.contractId || '').trim();
      if (!agreementId || seen[agreementId]) return;
      seen[agreementId] = true;
      var status = String(raw.status || 'UNKNOWN').trim().toUpperCase();
      if (terminal.indexOf(status) >= 0) return;
      var buyer = canonicalTradeCountry(raw.buyerCountryId || '');
      var seller = canonicalTradeCountry(raw.sellerCountryId || '');
      var role = String(raw.role || '').trim().toUpperCase();
      var direction = null;
      if (role === 'BUYER' || role === 'IMPORT') direction = 'IMPORT';
      else if (role === 'SELLER' || role === 'EXPORT') direction = 'EXPORT';
      else if (buyer === country) direction = 'IMPORT';
      else if (seller === country) direction = 'EXPORT';
      if (!direction) return;
      var oppositeCountry = direction === 'IMPORT' ? seller : buyer;
      var partnerId = String(raw.partnerCountryId || oppositeCountry || raw.counterpartyCountryId || '').trim().toUpperCase();
      if (partnerId === country) partnerId = String(oppositeCountry || raw.counterpartyCountryId || '').trim().toUpperCase();
      var planned = finiteTradeNumber(raw.plannedDeliveryCount);
      var completed = finiteTradeNumber(raw.completedDeliveries);
      var quantity = finiteTradeNumber(raw.quantityPerDelivery);
      var unitPrice = finiteTradeNumber(raw.unitPrice);
      var priceModel = String(raw.priceModel || '').trim().toUpperCase();
      var fixedPrice = (!priceModel || priceModel === 'FIXED') && unitPrice !== null && unitPrice >= 0;
      var totalValue = fixedPrice && planned !== null && quantity !== null
        ? planned * quantity * unitPrice : null;
      var remainingDeliveries = planned !== null && completed !== null
        ? Math.max(0, planned - completed) : null;
      var remainingValue = fixedPrice && remainingDeliveries !== null && quantity !== null
        ? remainingDeliveries * quantity * unitPrice : null;
      var startTurn = finiteTradeNumber(raw.startTurn);
      var endTurn = finiteTradeNumber(raw.endTurn);
      if (endTurn === null && startTurn !== null && finiteTradeNumber(raw.durationTurns) !== null) {
        endTurn = startTurn + finiteTradeNumber(raw.durationTurns);
      }
      var remainingTurns = endTurn === null ? null : Math.max(0, endTurn - turn);
      var localFinance = tradeCountryRecord('finance', country) || {};
      var localEconomy = tradeCountryRecord('economy', country) || {};
      var currency = String(raw.currency || raw.settlementCurrency || localFinance.currencyCode || localEconomy.currencyCode || localEconomy.currency_code || '').trim().toUpperCase() || 'Currency not recorded';
      var partnerName = partnerId;
      var countryRuntime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
      try {
        var partnerProfile = countryRuntime && countryRuntime.resolveCountry && countryRuntime.resolveCountry(partnerId);
        if (partnerProfile) partnerName = partnerProfile.name || partnerProfile.officialName || partnerProfile.shortName || partnerId;
      } catch (_) {}
      var item = {
        agreementId:agreementId, direction:direction, partnerCountryId:partnerId || null,
        partnerName:partnerName || 'Partner not recorded',
        productId:String(raw.resourceId || raw.productId || '').trim() || 'Product not recorded',
        quantityPerDelivery:quantity, unitPrice:unitPrice,
        currency:currency, priceModel:priceModel || 'FIXED',
        totalValue:totalValue, remainingValue:remainingValue,
        plannedDeliveryCount:planned, completedDeliveries:completed,
        remainingDeliveries:remainingDeliveries,
        nextDeliveryTurn:finiteTradeNumber(raw.nextDeliveryTurn),
        startTurn:startTurn,
        endTurn:endTurn, remainingTurns:remainingTurns,
        durationMonths:finiteTradeNumber(raw.durationMonths),
        intervalDays:finiteTradeNumber(raw.intervalDays),
        intervalTurns:finiteTradeNumber(raw.intervalTurns),
        status:status, raw:raw
      };
      (direction === 'IMPORT' ? imports : exports).push(item);
    });
    function sortRows(rows) {
      rows.sort(function (a,b) {
        var an = a.nextDeliveryTurn === null ? Number.MAX_SAFE_INTEGER : a.nextDeliveryTurn;
        var bn = b.nextDeliveryTurn === null ? Number.MAX_SAFE_INTEGER : b.nextDeliveryTurn;
        return an - bn || a.agreementId.localeCompare(b.agreementId);
      });
      var totals = Object.create(null);
      rows.forEach(function (row) {
        if (row.totalValue === null) return;
        totals[row.currency] = (totals[row.currency] || 0) + row.totalValue;
      });
      return Object.keys(totals).sort().map(function (currency) {
        return { currency:currency, value:totals[currency] };
      });
    }
    var importTotals = sortRows(imports);
    var exportTotals = sortRows(exports);
    return {
      ok:true, countryId:country, turn:turn,
      imports:imports, exports:exports,
      importTotalByCurrency:importTotals, exportTotalByCurrency:exportTotals,
      importCount:imports.length, exportCount:exports.length,
      activeCount:imports.length + exports.length,
      openCount:imports.length + exports.length,
      source:'Current country trade.bilateralContracts via OMEGA_BILATERAL_TRADE_AGREEMENT_V1'
    };
  }
  function compactCurrencyAmount(value, currency, style) {
    var amount = finiteTradeNumber(value);
    var code = String(currency || 'USD').trim().toUpperCase() || 'USD';
    if (amount === null) return 'Not recorded';
    var absolute = Math.abs(amount);
    var scale = absolute >= 1e12 ? { value:1e12, suffix:'T' }
      : absolute >= 1e9 ? { value:1e9, suffix:'B' }
      : absolute >= 1e6 ? { value:1e6, suffix:'M' } : null;
    var scaled = scale ? amount / scale.value : amount;
    var suffix = scale ? scale.suffix : '';
    if (style === 'code') {
      return code + ' ' + scaled.toLocaleString('en-US',{maximumFractionDigits:2}) + suffix;
    }
    try {
      return new Intl.NumberFormat('en-US',{style:'currency',currency:code,maximumFractionDigits:2})
        .format(scaled) + suffix;
    } catch (_) {
      return scaled.toLocaleString('en-US',{maximumFractionDigits:2}) + suffix + ' ' + code;
    }
  }
  function contractMoney(value, currency) {
    return value === null || value === undefined ? 'Not recorded'
      : compactCurrencyAmount(value,currency,'code');
  }
  function settlementTotalMarkup(rows, label) {
    if (!rows.length) return '<div class="omega-v2-empty">No fixed-value total is recorded for these agreements.</div>';
    return '<div class="omega-trade-total-list">' + rows.map(function (row) {
      return '<span><small>' + esc(label) + ' · ' + esc(row.currency) + '</small><strong>' +
        esc(contractMoney(row.value,row.currency)) + '</strong></span>';
    }).join('') + '</div>';
  }
  function tradeCountryFlag(value) {
    var runtime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
    var flag = null;
    try {
      if (runtime && typeof runtime.flagFor === 'function') flag = runtime.flagFor(value);
    } catch (_) {}
    if (flag) return String(flag);
    var profile = null;
    try {
      if (runtime && typeof runtime.resolveCountry === 'function') profile = runtime.resolveCountry(value);
    } catch (_) {}
    var code = String(profile && (profile.countryCode || profile.iso2 || profile.cca2 || profile.alpha2) || '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code)
      ? Array.from(code,function (letter) { return String.fromCodePoint(0x1F1E6 + letter.charCodeAt(0) - 65); }).join('')
      : '🏳️';
  }
  function contractCard(row) {
    var raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
    var product = String(row.productId || 'Product not recorded')
      .replace(/[_-]+/g,' ')
      .replace(/\b\w/g,function (ch) { return ch.toUpperCase(); });
    var partnerRole = row.direction === 'IMPORT' ? 'SELLER' : 'BUYER';
    var flag = tradeCountryFlag(row.partnerCountryId);
    var quantity = finiteTradeNumber(row.quantityPerDelivery);
    var deliveries = finiteTradeNumber(row.plannedDeliveryCount);
    var amount = quantity !== null && deliveries !== null
      ? quantity * deliveries
      : finiteTradeNumber(raw.totalQuantity !== undefined ? raw.totalQuantity
        : raw.totalAmount !== undefined ? raw.totalAmount
        : raw.amount !== undefined ? raw.amount : raw.quantity);
    var unit = String(raw.quantityUnit || raw.unitOfMeasure || raw.unit || '').trim();
    var amountText = amount === null ? 'Not recorded' : numberTrade(amount) + (unit ? ' ' + unit : '');
    var amountDetails = [];
    if (quantity !== null) amountDetails.push(numberTrade(quantity) + ' per delivery');
    if (deliveries !== null) amountDetails.push(numberTrade(deliveries) + ' planned');
    if (row.completedDeliveries !== null) amountDetails.push(numberTrade(row.completedDeliveries) + ' completed');
    var value = row.remainingValue !== null ? row.remainingValue : row.totalValue;
    var valueText = value !== null
      ? contractMoney(value,row.currency)
      : (row.priceModel === 'MARKET_LINKED' || row.priceModel === 'INDEX_LINKED'
        ? 'Market-linked' : 'Not recorded');
    var valueNote = row.remainingValue !== null ? 'Remaining commitment'
      : row.totalValue !== null ? 'Full agreement value'
      : (row.priceModel === 'MARKET_LINKED' || row.priceModel === 'INDEX_LINKED'
        ? 'Final value follows market terms' : 'Price not recorded');
    var validityText = row.remainingTurns !== null ? numberTrade(row.remainingTurns) + ' turns left'
      : row.endTurn !== null ? 'Until Turn ' + numberTrade(row.endTurn)
      : row.durationMonths !== null ? numberTrade(row.durationMonths) + ' months'
      : 'Not recorded';
    var validityNote = row.startTurn !== null && row.endTurn !== null
      ? 'Turn ' + numberTrade(row.startTurn) + ' → ' + numberTrade(row.endTurn)
      : row.endTurn !== null ? 'Expires at Turn ' + numberTrade(row.endTurn)
      : 'Validity period not recorded';
    var statusLabel = String(row.status || 'UNKNOWN').replace(/[_-]+/g,' ');
    return '<article class="omega-trade-contract-card omega-trade-agreement-card" data-direction="' + esc(row.direction) +
      '" data-partner-country="' + esc(row.partnerCountryId || 'UNKNOWN') + '">' +
      '<div class="omega-trade-contract-head omega-trade-agreement-head">' +
        '<div class="omega-trade-agreement-product"><span class="omega-trade-agreement-kicker">PRODUCT</span>' +
          '<h3>' + esc(product) + '</h3><small class="omega-trade-contract-id">AGREEMENT · ' + esc(row.agreementId) + '</small></div>' +
        '<div class="omega-trade-agreement-partner"><small>' + partnerRole + '</small><strong><span class="omega-trade-country-flag" aria-label="' +
          esc(row.partnerName || 'Partner country') + ' flag">' + esc(flag) + '</span><span>' +
          esc(row.partnerName || 'Partner not recorded') + '</span></strong><small>' + esc(row.partnerCountryId || 'Country not recorded') + '</small></div>' +
      '</div>' +
      '<div class="omega-trade-contract-values omega-trade-agreement-values">' +
        '<div class="omega-trade-agreement-metric omega-trade-agreement-amount"><small>AMOUNT</small><strong>' + esc(amountText) +
          '</strong><span>' + esc(amountDetails.join(' · ') || 'Quantity not fully recorded') + '</span></div>' +
        '<div class="omega-trade-agreement-metric omega-trade-agreement-value"><small>' +
          (row.direction === 'IMPORT' ? 'COST' : 'INCOME') + '</small><strong>' + esc(valueText) +
          '</strong><span>' + esc(valueNote) + '</span></div>' +
        '<div class="omega-trade-agreement-metric omega-trade-agreement-validity"><small>VALIDITY</small><strong>' +
          esc(validityText) + '</strong><span>' + esc(validityNote) + '</span></div>' +
      '</div>' +
      '<div class="omega-trade-agreement-foot"><span class="omega-trade-contract-status" data-status="' + esc(row.status) + '">' +
        esc(statusLabel) + '</span><span class="omega-trade-agreement-direction">' +
        (row.direction === 'IMPORT' ? 'IMPORT AGREEMENT' : 'EXPORT AGREEMENT') + '</span></div>' +
    '</article>';
  }
  function tradePartnerGroupsMarkup(rows) {
    if (!rows.length) return '<div class="omega-v2-empty">No active bilateral agreement is recorded by partner country.</div>';
    var groups = Object.create(null);
    rows.forEach(function (row) {
      var key = String(row.partnerCountryId || 'UNKNOWN').trim().toUpperCase() || 'UNKNOWN';
      if (!groups[key]) groups[key] = [];
      groups[key].push(row);
    });
    var entries = Object.keys(groups).map(function (key) {
      var items = groups[key];
      var first = items[0] || {};
      var imports = items.filter(function (row) { return row.direction === 'IMPORT'; }).length;
      var exports = items.length - imports;
      return {
        key:key, rows:items, name:String(first.partnerName || 'Partner not recorded'),
        flag:tradeCountryFlag(key), imports:imports, exports:exports
      };
    }).sort(function (a,b) { return a.name.localeCompare(b.name); });
    return '<section class="omega-trade-country-agreements" data-omega-trade-country-agreements>' +
      '<div class="omega-trade-country-heading"><div><span>COUNTRY-BY-COUNTRY PORTFOLIO</span>' +
        '<h3>Bilateral agreements</h3><p>Expand a country to review every active import and export agreement with that partner.</p></div>' +
        '<span class="omega-trade-country-total">' + numberTrade(rows.length) + ' TOTAL</span></div>' +
      '<div class="omega-trade-country-groups">' + entries.map(function (entry) {
        return '<details class="omega-trade-country-group" data-partner-country="' + esc(entry.key) + '">' +
          '<summary><span class="omega-trade-country-group-flag">' + esc(entry.flag) + '</span>' +
            '<span class="omega-trade-country-group-copy"><strong>' + esc(entry.name) + '</strong>' +
              '<small>' + esc(entry.key) + ' · ' + numberTrade(entry.imports) + ' import · ' +
                numberTrade(entry.exports) + ' export</small></span>' +
            '<span class="omega-trade-country-group-count">' + numberTrade(entry.rows.length) + '</span>' +
            '<span class="omega-trade-country-chevron" aria-hidden="true">⌄</span></summary>' +
          '<div class="omega-trade-country-group-body">' + entry.rows.map(contractCard).join('') + '</div>' +
        '</details>';
      }).join('') + '</div></section>';
  }
  function numberTrade(value) {
    try { return new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(value); }
    catch (_) { return String(value); }
  }
  function renderTradeSettlement(country, selectedTab) {
    var model = buildTradeSettlementModel(country);
    var tab = selectedTab === 'exports' ? 'exports' : 'imports';
    var rows = tab === 'imports' ? model.imports : model.exports;
    var totals = tab === 'imports' ? model.importTotalByCurrency : model.exportTotalByCurrency;
    var direction = tab === 'imports' ? 'Import' : 'Export';
    var totalLabel = tab === 'imports' ? 'Total contracted import cost' : 'Total contracted export income';
    var allAgreements = model.imports.concat(model.exports);
    return '<div class="omega-trade-settlement" data-omega-trade-settlement-view="true">' +
      '<div class="omega-trade-settlement-intro"><div><span>TRADE AGREEMENTS · TURN ' + esc(model.turn) + '</span>' +
        '<h2>Trade Settlement</h2><p>' + esc(country) + ' · current bilateral commitments</p></div>' +
        '<span class="omega-trade-settlement-count">' + esc(model.openCount) + ' open agreement(s)</span></div>' +
      '<div class="omega-trade-settlement-kpis">' +
        '<div><small>Import agreements</small><strong>' + esc(model.importCount) + '</strong></div>' +
        '<div><small>Export agreements</small><strong>' + esc(model.exportCount) + '</strong></div>' +
        '<div><small>Current game turn</small><strong>' + esc(model.turn) + '</strong></div></div>' +
      '<div class="omega-trade-settlement-tabs" role="tablist" aria-label="Import and export agreements">' +
        '<button type="button" data-omega-v2-trade-settlement-tab="imports" aria-selected="' +
          (tab === 'imports' ? 'true' : 'false') + '">IMPORT · ' + esc(model.importCount) + '</button>' +
        '<button type="button" data-omega-v2-trade-settlement-tab="exports" aria-selected="' +
          (tab === 'exports' ? 'true' : 'false') + '">EXPORT · ' + esc(model.exportCount) + '</button></div>' +
      '<div class="omega-trade-settlement-summary"><span>' + esc(totalLabel) + '</span>' +
        settlementTotalMarkup(totals,direction) + '</div>' +
      '<section class="omega-trade-agreement-ledger" data-omega-trade-primary-list="' + tab + '">' +
        '<div class="omega-trade-agreement-ledger-heading"><div><span>ACTIVE COMMITMENTS</span>' +
          '<h3>' + direction + ' agreements</h3></div><small>' + numberTrade(rows.length) + ' RECORD(S)</small></div>' +
        (rows.length ? '<div class="omega-trade-contract-grid">' + rows.map(contractCard).join('') + '</div>' :
          '<div class="omega-v2-empty">No active ' + direction.toLowerCase() + ' agreement is recorded for this country.</div>') +
      '</section>' +
      tradePartnerGroupsMarkup(allAgreements) +
      '<p class="omega-trade-settlement-ownership">Agreements are future commitments. Actual cargo movement, payment and completed transactions remain in the existing Global Trade, Treasury and Transactions ledgers. This screen is read-only and does not repeat or alter settled transaction history.</p>' +
    '</div>';
  }


  function tradeReportPlaceholder(country) {
    return '<section class="omega-trade-report" data-omega-trade-report-country="' + esc(country) + '">' +
      '<header class="omega-trade-settlement-intro"><div><span>TRADE MINISTRY · COUNTRY REPORT</span>' +
        '<h2>National Trade Report</h2><p>' + esc(country) + ' · historical customs data, settled trade, Treasury reconciliation and supply gaps</p></div>' +
        '<span class="omega-trade-settlement-count">COUNTRY ID · ' + esc(country) + '</span></header>' +
      '<div data-omega-trade-report-body><div class="omega-v2-empty">Country trade records are loading…</div></div>' +
    '</section>';
  }
  function tradeReportUsdValue(value, currency) {
    var amount = finiteTradeNumber(value);
    var code = String(currency || '').trim().toUpperCase();
    if (amount === null || !code) return null;
    if (code === 'USD') return amount;
    var engine = g.OmegaForexMonetaryEngine || (g.Omega && g.Omega.ForexMonetaryEngine);
    if (!engine || typeof engine.getRate !== 'function') return null;
    try {
      var rate = finiteTradeNumber(engine.getRate(code,'SIMULATION'));
      return rate !== null && rate > 0 ? amount / rate : null;
    } catch (_) { return null; }
  }
  function tradeReportMoney(value, currency) {
    var amount = finiteTradeNumber(value);
    var code = String(currency || '').trim().toUpperCase();
    if (amount === null || !code) return 'Not recorded';
    return compactCurrencyAmount(amount,code,'intl');
  }
  function tradeReportMoneyMap(map) {
    return Object.keys(map || {}).sort().map(function (code) {
      return tradeReportMoney(map[code],code);
    }).join(' · ') || 'Not recorded';
  }
  function tradeReportWeight(value) {
    var kg = finiteTradeNumber(value);
    return kg === null ? 'Not recorded' : numberTrade(kg / 1000) + ' t · ' + numberTrade(kg) + ' kg';
  }
  function tradeReportCountryName(value) {
    var runtime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
    try {
      var profile = runtime && typeof runtime.resolveCountry === 'function' ? runtime.resolveCountry(value) : null;
      if (profile) return profile.name || profile.officialName || profile.shortName || value;
    } catch (_) {}
    return value || 'Partner not recorded';
  }
  function buildTradeReportModel(countryValue) {
    var country = canonicalTradeCountry(countryValue);
    var ownTrade = tradeCountryRecord('trade',country) || {};
    var finance = tradeCountryRecord('finance',country) || {};
    var financeHistory = Array.isArray(finance.tradeSettlementHistory) ? finance.tradeSettlementHistory : [];
    var financePostingsByKey = Object.create(null);
    financeHistory.forEach(function (entry) {
      var key = String(entry && entry.settlementId || '').trim() + '|' +
        String(entry && entry.type || '').trim().toUpperCase();
      if (!key || key.charAt(0) === '|') return;
      if (!financePostingsByKey[key]) financePostingsByKey[key] = [];
      financePostingsByKey[key].push(entry);
    });
    var stateRoot = tradeStateRoot();
    var bankingRoot = stateRoot.governmentBanking && typeof stateRoot.governmentBanking === 'object'
      ? stateRoot.governmentBanking : {};
    var bankLedger = Array.isArray(bankingRoot.ledger) ? bankingRoot.ledger : [];
    var bankSettlementsById = Object.create(null);
    bankLedger.forEach(function (entry) {
      if (!entry || String(entry.type || '').toUpperCase() !== 'TRADE_SETTLEMENT') return;
      var id = String(entry.transactionId || entry.idempotencyKey || '').trim();
      if (!id) return;
      if (!bankSettlementsById[id]) bankSettlementsById[id] = [];
      bankSettlementsById[id].push(entry);
    });
    var bankAccountsByCountry = bankingRoot.accountsByCountry && typeof bankingRoot.accountsByCountry === 'object'
      ? bankingRoot.accountsByCountry : {};
    var bankMovementCache = Object.create(null);
    function getBankMovements(countryCode, settlementId, movementType) {
      var code = canonicalTradeCountry(countryCode);
      var key = code + '|' + settlementId + '|' + movementType;
      if (Object.prototype.hasOwnProperty.call(bankMovementCache,key)) return bankMovementCache[key];
      var book = bankAccountsByCountry[code] || {};
      var rows = Array.isArray(book.ledger) ? book.ledger : [];
      bankMovementCache[key] = rows.filter(function (entry) {
        return String(entry && entry.transactionId || '') === settlementId &&
          String(entry && entry.type || '').toUpperCase() === movementType;
      });
      return bankMovementCache[key];
    }
    function sameUsdAmount(actual, expected) {
      var a = finiteTradeNumber(actual), e = finiteTradeNumber(expected);
      return a !== null && e !== null && Math.abs(a-e) <= Math.max(0.05,Math.abs(e)*1e-6);
    }
    var ledger = ownTrade.globalTradeLedger && Array.isArray(ownTrade.globalTradeLedger.settlements)
      ? ownTrade.globalTradeLedger.settlements : [];
    var seen = Object.create(null), settlements = [];
    var partners = Object.create(null), products = Object.create(null);
    var importTotals = Object.create(null), exportTotals = Object.create(null);
    var reconciliation = { matched:0, mismatched:0, missing:0, unverified:0, privateCompany:0,
      bankMatched:0, bankMismatched:0, bankMissing:0, bankNotUsed:0, bankPrivateCompany:0, bankUnverified:0 };
    function bucketAmount(target, key, amount) {
      var value = finiteTradeNumber(amount);
      if (value === null) return;
      target[key] = (finiteTradeNumber(target[key]) || 0) + value;
    }
    ledger.forEach(function (raw) {
      if (!raw || String(raw.status || '').toUpperCase() !== 'SETTLED') return;
      var id = String(raw.settlementId || raw.transactionId || '').trim();
      if (!id || seen[id]) return;
      seen[id] = true;
      var buyer = canonicalTradeCountry(raw.buyerCountryId || '');
      var seller = canonicalTradeCountry(raw.sellerCountryId || '');
      var ledgerType = String(raw.ledgerType || '').toUpperCase();
      var direction = buyer === country ? 'IMPORT' : seller === country ? 'EXPORT' :
        ledgerType.indexOf('SELLER') >= 0 ? 'EXPORT' : ledgerType.indexOf('BUYER') >= 0 ? 'IMPORT' : null;
      if (!direction) return;
      var partnerId = String(direction === 'IMPORT'
        ? (raw.sellerCountryId || raw.sourceCountryId || raw.supplier || raw.targetCountryId || raw.counterpartyCountryId || '')
        : (raw.buyerCountryId || raw.targetCountryId || raw.counterpartyCountryId || raw.supplier || '')).trim().toUpperCase();
      var currency = String(direction === 'IMPORT'
        ? (raw.buyerCurrency || raw.buyerCurrencyCode || raw.currency || '')
        : (raw.sellerCurrency || raw.sellerCurrencyCode || raw.currency || '')).trim().toUpperCase();
      var amount = finiteTradeNumber(direction === 'IMPORT'
        ? (raw.buyerValue !== undefined ? raw.buyerValue : raw.buyerDebitLocal !== undefined ? raw.buyerDebitLocal : raw.totalValue)
        : (raw.sellerValue !== undefined ? raw.sellerValue : raw.sellerTotalLocal !== undefined ? raw.sellerTotalLocal : raw.totalValue));
      var expectedType = direction === 'IMPORT' ? 'DEBIT' : 'CREDIT';
      var isPrivate = !!(raw.privateCompanyPurchase ||
        (raw.buyerCompanyId && raw.sellerCompanyId) ||
        String(raw.settlementAuthority || '').toUpperCase() === 'PRIVATE_COMPANY_WALLETS');
      var bankRows = bankSettlementsById[id] || [];
      var bankTransaction = bankRows.length === 1 ? bankRows[0] : null;
      var expectedFinanceUsd = bankTransaction
        ? finiteTradeNumber(direction === 'IMPORT' ? bankTransaction.buyerDebitUsd : bankTransaction.sellerCreditUsd)
        : tradeReportUsdValue(amount,currency);
      var posts = financePostingsByKey[id + '|' + expectedType] || [];
      var cash = posts.length === 1 ? posts[0] : null;
      var cashStatus = 'MISSING_POSTING';
      if (isPrivate) {
        cashStatus = 'PRIVATE_COMPANY_WALLET';
        reconciliation.privateCompany++;
      } else if (posts.length > 1) {
        cashStatus = 'MULTIPLE_POSTINGS';
        reconciliation.mismatched++;
      } else if (cash) {
        var cashAmount = finiteTradeNumber(cash.amount);
        var cashCurrency = String(cash.currency || '').trim().toUpperCase() || null;
        var cashUsd = tradeReportUsdValue(cashAmount,cashCurrency || currency);
        var exact = expectedFinanceUsd !== null && cashUsd !== null
          ? sameUsdAmount(cashUsd,expectedFinanceUsd)
          : currency && cashCurrency === currency && amount !== null && cashAmount !== null
            ? Math.abs(amount-cashAmount) <= Math.max(0.01,Math.abs(amount)*1e-7) : false;
        cashStatus = exact ? 'MATCHED' : cashCurrency ? 'AMOUNT_MISMATCH' : 'CURRENCY_UNVERIFIED';
        reconciliation[exact ? 'matched' : cashCurrency ? 'mismatched' : 'unverified']++;
      } else {
        reconciliation.missing++;
      }
      var bankStatus = 'BANK_NOT_USED';
      var bankPaymentUsd = null, bankTariffUsd = null, bankReceiptUsd = null;
      var authority = String(raw.settlementAuthority || '').toUpperCase();
      var bankRequired = authority === 'GOVERNMENT_BANKING' || bankRows.length > 0;
      if (isPrivate) {
        bankStatus = 'PRIVATE_COMPANY_WALLET';
        reconciliation.bankPrivateCompany++;
      } else if (!bankRequired) {
        reconciliation.bankNotUsed++;
      } else if (bankRows.length !== 1) {
        bankStatus = bankRows.length > 1 ? 'MULTIPLE_BANK_SETTLEMENTS' : 'MISSING_BANK_SETTLEMENT';
        reconciliation.bankMissing++;
      } else {
        var buyerCountry = canonicalTradeCountry(bankTransaction.buyerCountryCode);
        var sellerCountry = canonicalTradeCountry(bankTransaction.sellerCountryCode);
        var buyerPaymentRows = getBankMovements(buyerCountry,id,'TRADE_PAYMENT');
        var buyerTariffRows = getBankMovements(buyerCountry,id,'IMPORT_TARIFF_REVENUE');
        var sellerReceiptRows = getBankMovements(sellerCountry,id,'TRADE_RECEIPT');
        var buyerPayment = buyerPaymentRows.length === 1 ? buyerPaymentRows[0] : null;
        var buyerTariff = buyerTariffRows.length === 1 ? buyerTariffRows[0] : null;
        var sellerReceipt = sellerReceiptRows.length === 1 ? sellerReceiptRows[0] : null;
        bankPaymentUsd = buyerPayment ? finiteTradeNumber(buyerPayment.amountUsd) : null;
        bankTariffUsd = buyerTariff ? finiteTradeNumber(buyerTariff.amountUsd) : null;
        bankReceiptUsd = sellerReceipt ? finiteTradeNumber(sellerReceipt.amountUsd) : null;
        var expectedPaymentUsd = finiteTradeNumber(bankTransaction.buyerDebitUsd);
        var expectedTariffUsd = finiteTradeNumber(bankTransaction.tariffUsd);
        var expectedReceiptUsd = finiteTradeNumber(bankTransaction.sellerCreditUsd);
        var validBankIdentity = String(bankTransaction.status || '').toUpperCase() === 'SETTLED' &&
          buyerCountry === (direction === 'IMPORT' ? country : partnerId) &&
          sellerCountry === (direction === 'EXPORT' ? country : partnerId);
        var movementMissing = buyerPaymentRows.length === 0 || buyerTariffRows.length === 0 || sellerReceiptRows.length === 0;
        var movementDuplicate = buyerPaymentRows.length > 1 || buyerTariffRows.length > 1 || sellerReceiptRows.length > 1;
        var movementValuesMatch = !!buyerPayment && !!buyerTariff && !!sellerReceipt &&
          String(buyerPayment.direction || '').toUpperCase() === 'DEBIT' &&
          String(buyerTariff.direction || '').toUpperCase() === 'CREDIT' &&
          String(sellerReceipt.direction || '').toUpperCase() === 'CREDIT' &&
          String(buyerPayment.authority || '').toUpperCase() === 'OMEGA_GLOBAL_TRADE' &&
          String(buyerTariff.authority || '').toUpperCase() === 'OMEGA_GLOBAL_TRADE' &&
          String(sellerReceipt.authority || '').toUpperCase() === 'OMEGA_GLOBAL_TRADE' &&
          sameUsdAmount(bankPaymentUsd,expectedPaymentUsd) &&
          sameUsdAmount(bankTariffUsd,expectedTariffUsd) &&
          sameUsdAmount(bankReceiptUsd,expectedReceiptUsd);
        if (!validBankIdentity) {
          bankStatus = 'BANK_SETTLEMENT_IDENTITY_MISMATCH';
          reconciliation.bankMismatched++;
        } else if (movementDuplicate) {
          bankStatus = 'MULTIPLE_ACCOUNT_MOVEMENTS';
          reconciliation.bankMismatched++;
        } else if (movementMissing) {
          bankStatus = 'MISSING_ACCOUNT_MOVEMENT';
          reconciliation.bankMissing++;
        } else if (!movementValuesMatch) {
          bankStatus = 'AMOUNT_OR_DIRECTION_MISMATCH';
          reconciliation.bankMismatched++;
        } else {
          bankStatus = 'MATCHED';
          reconciliation.bankMatched++;
        }
      }
      var item = {
        settlementId:id, requestId:raw.requestId || null, direction:direction,
        partnerCountryId:partnerId || null, partnerName:tradeReportCountryName(partnerId),
        resourceId:String(raw.resourceId || raw.productId || 'PRODUCT_NOT_RECORDED'),
        quantity:finiteTradeNumber(raw.quantity), unit:String(raw.unit || raw.quantityUnit || '').trim() || null,
        value:amount, currency:currency || null,
        turn:finiteTradeNumber(raw.turn !== undefined ? raw.turn : raw.settledTurn),
        cashPostingStatus:cashStatus, bankPostingStatus:bankStatus,
        cashPostingAmount:cash ? finiteTradeNumber(cash.amount) : null,
        cashPostingCurrency:cash ? String(cash.currency || currency || '').trim().toUpperCase() || null : null,
        bankPaymentUsd:bankPaymentUsd, bankTariffUsd:bankTariffUsd, bankReceiptUsd:bankReceiptUsd,
        settlementAuthority:raw.settlementAuthority || (isPrivate ? 'PRIVATE_COMPANY_WALLETS' : null),
        buyerCompanyId:raw.buyerCompanyId || null, sellerCompanyId:raw.sellerCompanyId || null
      };
      settlements.push(item);
      if (currency && amount !== null) bucketAmount(direction === 'IMPORT' ? importTotals : exportTotals,currency,amount);
      var partnerKey = partnerId || 'UNKNOWN';
      var partner = partners[partnerKey] || (partners[partnerKey] = {
        countryId:partnerKey,name:item.partnerName,importsByCurrency:Object.create(null),
        exportsByCurrency:Object.create(null),importUsd:0,exportUsd:0,
        importUsdComplete:true,exportUsdComplete:true,importCount:0,exportCount:0
      });
      var partnerSide = direction === 'IMPORT' ? 'importsByCurrency' : 'exportsByCurrency';
      if (currency && amount !== null) bucketAmount(partner[partnerSide],currency,amount);
      var usd = tradeReportUsdValue(amount,currency);
      if (direction === 'IMPORT') {
        partner.importCount++;
        if (usd === null) partner.importUsdComplete = false; else partner.importUsd += usd;
      } else {
        partner.exportCount++;
        if (usd === null) partner.exportUsdComplete = false; else partner.exportUsd += usd;
      }
      var productKey = item.resourceId;
      var product = products[productKey] || (products[productKey] = {
        productId:productKey,importsByCurrency:Object.create(null),exportsByCurrency:Object.create(null),
        importQuantityByUnit:Object.create(null),exportQuantityByUnit:Object.create(null),
        importCount:0,exportCount:0
      });
      if (currency && amount !== null) bucketAmount(direction === 'IMPORT' ? product.importsByCurrency : product.exportsByCurrency,currency,amount);
      if (direction === 'IMPORT') product.importCount++; else product.exportCount++;
      if (item.quantity !== null) {
        var quantityMap = direction === 'IMPORT' ? product.importQuantityByUnit : product.exportQuantityByUnit;
        bucketAmount(quantityMap,item.unit || 'units',item.quantity);
      }
    });
    settlements.sort(function (a,b) { return (b.turn || 0)-(a.turn || 0) || a.settlementId.localeCompare(b.settlementId); });
    var partnerRows = Object.keys(partners).map(function (key) {
      var row = partners[key];
      row.importUsd = row.importUsdComplete ? row.importUsd : null;
      row.exportUsd = row.exportUsdComplete ? row.exportUsd : null;
      row.totalUsd = row.importUsd === null || row.exportUsd === null ? null : row.importUsd + row.exportUsd;
      row.importsText = tradeReportMoneyMap(row.importsByCurrency);
      row.exportsText = tradeReportMoneyMap(row.exportsByCurrency);
      row.balanceText = Object.keys(row.importsByCurrency).concat(Object.keys(row.exportsByCurrency))
        .filter(function (code,index,array) { return array.indexOf(code) === index; })
        .sort().map(function (code) {
          var value = (row.exportsByCurrency[code] || 0) - (row.importsByCurrency[code] || 0);
          return (value > 0 ? 'Surplus ' : value < 0 ? 'Deficit ' : 'Balanced ') + tradeReportMoney(Math.abs(value),code);
        }).join(' · ') || 'Balance unavailable';
      row.count = row.importCount + row.exportCount;
      return row;
    }).sort(function (a,b) {
      if (a.totalUsd !== null && b.totalUsd !== null) return b.totalUsd-a.totalUsd || a.countryId.localeCompare(b.countryId);
      if (a.totalUsd !== null) return -1;
      if (b.totalUsd !== null) return 1;
      return b.count-a.count || a.countryId.localeCompare(b.countryId);
    });
    var productRows = Object.keys(products).map(function (key) {
      var row = products[key];
      row.importsText = tradeReportMoneyMap(row.importsByCurrency);
      row.exportsText = tradeReportMoneyMap(row.exportsByCurrency);
      row.importQuantityText = Object.keys(row.importQuantityByUnit).length
        ? Object.keys(row.importQuantityByUnit).sort().map(function (unit) { return numberTrade(row.importQuantityByUnit[unit]) + ' ' + unit; }).join(' · ')
        : 'Not recorded';
      row.exportQuantityText = Object.keys(row.exportQuantityByUnit).length
        ? Object.keys(row.exportQuantityByUnit).sort().map(function (unit) { return numberTrade(row.exportQuantityByUnit[unit]) + ' ' + unit; }).join(' · ')
        : 'Not recorded';
      return row;
    }).sort(function (a,b) { return (b.importCount+b.exportCount)-(a.importCount+a.exportCount); });
    var gdp = null;
    try {
      var economy = g.OmegaUIV2Economy;
      var model = economy && typeof economy.buildViewModel === 'function' ? economy.buildViewModel({countryId:country}) : null;
      gdp = model && model.gdp || null;
    } catch (_) {}
    return {
      countryId:country,settlements:settlements,partners:partnerRows,products:productRows,
      importTotals:importTotals,exportTotals:exportTotals,reconciliation:reconciliation,
      gdp:gdp,settlementCount:settlements.length,
      settlementAuthority:'Selected country trade.globalTradeLedger.settlements and finance.tradeSettlementHistory'
    };
  }
  function tradeReportHistoricalMarkup(profile, gdp) {
    if (!profile || profile.status !== 'AVAILABLE') {
      var status = profile && profile.status || 'RUNTIME_UNAVAILABLE';
      return '<section class="omega-v2-card"><h3>UN Comtrade historical trade · 2021–2023</h3>' +
        '<p class="omega-v2-card-meta">Historical bilateral USD observations are not available for this country (' + esc(status) + '). Country records remain registered; the UN_COMTRADE_API_KEY ingestion workflow must complete before historical totals can be reported.</p></section>';
    }
    var summary = profile.summary || {};
    var imports = finiteTradeNumber(summary.averageImportsUsd), exports = finiteTradeNumber(summary.averageExportsUsd);
    var gdpValue = finiteTradeNumber(gdp && gdp.value);
    var gdpUnit = String(gdp && gdp.unit || '').toUpperCase();
    var tradeYears = (profile.referencePeriod && profile.referencePeriod.years || []).join('–') || 'observed years';
    var gdpYear = gdp && gdp.year ? String(gdp.year) : 'year not recorded';
    var importRatio = imports !== null && gdpValue !== null && gdpUnit === 'USD' && gdpValue > 0 ? imports/gdpValue*100 : null;
    var exportRatio = exports !== null && gdpValue !== null && gdpUnit === 'USD' && gdpValue > 0 ? exports/gdpValue*100 : null;
    var annual = (profile.annualTotals || []).map(function (row) {
      return '<tr><td>' + esc(row.year) + '</td><td>' + esc(tradeReportMoney(row.importsUsd,'USD')) +
        '</td><td>' + esc(tradeReportMoney(row.exportsUsd,'USD')) + '</td><td>' +
        esc(row.tradeBalanceUsd === null ? 'Not comparable' : tradeReportMoney(row.tradeBalanceUsd,'USD')) + '</td>' +
        '<td>' + esc(tradeReportWeight(row.importsNetWeightKg)) +
        '</td><td>' + esc(tradeReportWeight(row.exportsNetWeightKg)) + '</td></tr>';
    }).join('') || '<tr><td colspan="6">No annual rows were returned.</td></tr>';
    var partners = (profile.partners || []).map(function (row) {
      return '<tr><td><strong>' + esc(row.partnerName || row.partnerCountryId) + '</strong><small>' + esc(row.partnerCountryId) +
        '</small></td><td>' + esc(tradeReportMoney(row.averageImportsUsd,'USD')) + '</td><td>' +
        esc(tradeReportMoney(row.averageExportsUsd,'USD')) + '</td><td>' +
        esc(row.averageTradeBalanceUsd === null ? 'Not comparable' : tradeReportMoney(row.averageTradeBalanceUsd,'USD')) +
        '</td><td>' + esc(tradeReportWeight(row.averageImportsNetWeightKg)) +
        '</td><td>' + esc(tradeReportWeight(row.averageExportsNetWeightKg)) + '</td></tr>';
    }).join('') || '<tr><td colspan="6">No partner observations have been ingested.</td></tr>';
    var products = (profile.products || []).map(function (row) {
      return '<tr><td><strong>' + esc(row.label) + '</strong><small>' + esc(row.scope + ' · ' + row.productId) +
        '</small></td><td>' + esc(tradeReportMoney(row.averageImportsUsd,'USD')) + '</td><td>' +
        esc(tradeReportMoney(row.averageExportsUsd,'USD')) + '</td><td>' +
        esc(row.averageImportsNetWeightKg === null || row.averageImportsNetWeightKg === undefined ? 'Not recorded' : numberTrade(row.averageImportsNetWeightKg) + ' kg') +
        '</td><td>' + esc(row.averageExportsNetWeightKg === null || row.averageExportsNetWeightKg === undefined ? 'Not recorded' : numberTrade(row.averageExportsNetWeightKg) + ' kg') + '</td></tr>';
    }).join('') || '<tr><td colspan="5">No product observations have been ingested.</td></tr>';
    var years = (profile.referencePeriod && profile.referencePeriod.years || []).join(', ');
    return '<section class="omega-v2-card"><h3>Historical country trade · UN Comtrade</h3>' +
      '<p class="omega-v2-card-meta">Reporter ' + esc(profile.countryId) + ' · HS 2017 · USD · observed years ' + esc(years) +
      ' · import CIF / export FOB · annual averages use observed years only.</p>' +
      '<div class="omega-trade-settlement-kpis"><div><small>Annual average imports</small><strong>' + esc(tradeReportMoney(imports,'USD')) + '</strong></div>' +
      '<div><small>Annual average exports</small><strong>' + esc(tradeReportMoney(exports,'USD')) + '</strong></div>' +
      '<div><small>Annual average trade balance</small><strong>' + esc(summary.averageTradeBalanceUsd === null ? 'Not comparable' : tradeReportMoney(summary.averageTradeBalanceUsd,'USD')) + '</strong></div></div>' +
      '<div class="omega-trade-settlement-kpis"><div><small>Annual-average imports / GDP baseline</small><strong>' + esc(importRatio === null ? 'Unavailable' : importRatio.toFixed(2) + '%') + '</strong><small>' + esc(tradeYears + ' trade / ' + gdpYear + ' GDP') + '</small></div>' +
      '<div><small>Annual-average exports / GDP baseline</small><strong>' + esc(exportRatio === null ? 'Unavailable' : exportRatio.toFixed(2) + '%') + '</strong><small>' + esc(tradeYears + ' trade / ' + gdpYear + ' GDP') + '</small></div>' +
      '<div><small>Reporting coverage</small><strong>' + esc(profile.coverage && profile.coverage.coverageStatus || 'Not recorded') + '</strong></div></div>' +
      '<details open><summary>Annual country totals</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Year</th><th>Imports</th><th>Exports</th><th>Balance</th><th>Import net weight (tonnes / kg)</th><th>Export net weight (tonnes / kg)</th></tr></thead><tbody>' + annual + '</tbody></table></div></details>' +
      '<details open><summary>All ' + (profile.partners || []).length + ' observed bilateral partners</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Partner</th><th>Average imports / year</th><th>Average exports / year</th><th>Balance</th><th>Import weight / year (tonnes / kg)</th><th>Export weight / year (tonnes / kg)</th></tr></thead><tbody>' + partners + '</tbody></table></div></details>' +
      '<details><summary>All ' + (profile.products || []).length + ' mapped product groups</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Product group</th><th>Average imports / year</th><th>Average exports / year</th><th>Import weight / year (tonnes / kg)</th><th>Export weight / year (tonnes / kg)</th></tr></thead><tbody>' + products + '</tbody></table></div></details>' +
      '<p class="omega-v2-source">Trade-to-GDP is a scale comparison between the observed-year annual trade average and the GDP baseline (' + esc(gdpYear) + '); the periods are not implied to be identical. GDP remains the existing country economic baseline. Historical merchandise trade is not added again to GDP, Treasury cash, or bank balances.</p></section>';
  }
  function tradeReportGameMarkup(model) {
    var partnerRows = model.partners.map(function (row) {
      return '<tr><td><strong>' + esc(row.name) + '</strong><small>' + esc(row.countryId) + '</small></td>' +
        '<td>' + esc(row.importsText) + '<small>' + esc(row.importCount) + ' settled import(s)</small></td>' +
        '<td>' + esc(row.exportsText) + '<small>' + esc(row.exportCount) + ' settled export(s)</small></td>' +
        '<td>' + esc(row.balanceText) + '</td><td>' + esc(row.count) + '</td></tr>';
    }).join('') || '<tr><td colspan="5">No settled bilateral transactions are recorded for this country.</td></tr>';
    var productRows = model.products.map(function (row) {
      return '<tr><td>' + esc(row.productId) + '</td><td>' + esc(row.importsText) + '<small>' + esc(row.importCount) + ' record(s) · ' + esc(row.importQuantityText) + '</small></td>' +
        '<td>' + esc(row.exportsText) + '<small>' + esc(row.exportCount) + ' record(s) · ' + esc(row.exportQuantityText) + '</small></td></tr>';
    }).join('') || '<tr><td colspan="3">No product movement is recorded.</td></tr>';
    var reconciliation = model.reconciliation;
    var cashRows = model.settlements.map(function (row) {
      var financeStatus = row.cashPostingStatus, bankStatus = row.bankPostingStatus;
      var bankMovementText = bankStatus === 'MATCHED'
        ? 'Payment ' + tradeReportMoney(row.bankPaymentUsd,'USD') + ' · Tariff ' +
          tradeReportMoney(row.bankTariffUsd,'USD') + ' · Receipt ' + tradeReportMoney(row.bankReceiptUsd,'USD')
        : bankStatus.replace(/_/g,' ');
      return '<tr><td><strong>' + esc(row.settlementId) + '</strong><small>Turn ' + esc(row.turn === null ? 'unknown' : row.turn) + '</small></td>' +
        '<td>' + esc(row.direction) + '</td><td>' + esc(row.partnerName + ' · ' + (row.partnerCountryId || 'UNKNOWN')) + '</td>' +
        '<td>' + esc(tradeReportMoney(row.value,row.currency)) + '</td><td>' +
        esc(row.cashPostingAmount === null ? 'Not recorded' : tradeReportMoney(row.cashPostingAmount,row.cashPostingCurrency)) + '</td>' +
        '<td>' + esc(bankMovementText) + '</td>' +
        '<td><span class="omega-trade-contract-status" data-status="' + esc(financeStatus) + '">' + esc(financeStatus.replace(/_/g,' ')) + '</span></td>' +
        '<td><span class="omega-trade-contract-status" data-status="' + esc(bankStatus) + '">' + esc(bankStatus.replace(/_/g,' ')) + '</span></td></tr>';
    }).join('') || '<tr><td colspan="8">No settled payment records are available.</td></tr>';
    var totalImport = tradeReportMoneyMap(model.importTotals);
    var totalExport = tradeReportMoneyMap(model.exportTotals);
    return '<section class="omega-v2-card"><h3>Settled trade · partner and product report</h3>' +
      '<p class="omega-v2-card-meta">Country ' + esc(model.countryId) + ' · ' + esc(model.settlementCount) +
      ' unique SETTLED transaction(s). Pending offers and active future contracts are excluded.</p>' +
      '<div class="omega-trade-settlement-kpis"><div><small>Recorded import value</small><strong>' + esc(totalImport) + '</strong></div>' +
      '<div><small>Recorded export income</small><strong>' + esc(totalExport) + '</strong></div>' +
      '<div><small>Unique partner countries</small><strong>' + esc(model.partners.length) + '</strong></div></div>' +
      '<details open><summary>All ' + model.partners.length + ' partner countries · top partners first</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Partner country</th><th>Imports / cost</th><th>Exports / income</th><th>Net position</th><th>Transactions</th></tr></thead><tbody>' + partnerRows + '</tbody></table></div></details>' +
      '<details><summary>All ' + model.products.length + ' moved product/resource types</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Resource / product</th><th>Imports</th><th>Exports</th></tr></thead><tbody>' + productRows + '</tbody></table></div></details>' +
      '<details><summary>Treasury reconciliation · ' + model.settlementCount + ' settlements</summary>' +
      '<div class="omega-trade-settlement-kpis"><div><small>Finance / Treasury matched</small><strong>' + esc(reconciliation.matched) + '</strong></div>' +
      '<div><small>Finance amount mismatch</small><strong>' + esc(reconciliation.mismatched) + '</strong></div>' +
      '<div><small>Finance posting missing</small><strong>' + esc(reconciliation.missing) + '</strong></div>' +
      '<div><small>Government Bank matched</small><strong>' + esc(reconciliation.bankMatched) + '</strong></div>' +
      '<div><small>Bank journal mismatch</small><strong>' + esc(reconciliation.bankMismatched) + '</strong></div>' +
      '<div><small>Bank journal missing</small><strong>' + esc(reconciliation.bankMissing) + '</strong></div>' +
      '<div><small>Bank not used</small><strong>' + esc(reconciliation.bankNotUsed) + '</strong></div>' +
      '<div><small>Private company wallet</small><strong>' + esc(reconciliation.bankPrivateCompany) + '</strong></div>' +
      '<div><small>Currency not verifiable</small><strong>' + esc(reconciliation.unverified) + '</strong></div></div>' +
      '<div class="omega-v2-table-wrap"><table><thead><tr><th>Settlement ID</th><th>Flow</th><th>Counterparty</th><th>Trade value</th><th>Finance / Treasury cash</th><th>Government Bank movements (USD)</th><th>Finance status</th><th>Bank status</th></tr></thead><tbody>' + cashRows + '</tbody></table></div></details>' +
      '<p class="omega-v2-source">Finance owns the authoritative USD Treasury cash movement. Government Banking separately records buyer payment, import-tariff credit and seller receipt against the same transaction ID; each amount and direction is checked. Private-company wallet settlements remain outside sovereign bank and Treasury totals. Bank movements no longer retained by the account journal are not shown as matched.</p></section>';
  }
  function tradeReportRequirementMarkup(profile) {
    if (!profile || profile.status !== 'AVAILABLE') {
      return '<section class="omega-v2-card"><h3>Production and import requirements</h3><p class="omega-v2-card-meta">Country industry/input profile is not available in this session.</p></section>';
    }
    var rows = (profile.inputRequirements || []).slice().sort(function (a,b) {
      return (finiteTradeNumber(b.estimatedImportGapPerDay) || 0) - (finiteTradeNumber(a.estimatedImportGapPerDay) || 0);
    });
    var gaps = rows.filter(function (row) { return row.balanceStatus === 'ESTIMATED_IMPORT_GAP' && finiteTradeNumber(row.estimatedImportGapPerDay) > 0; });
    var body = rows.map(function (row) {
      var suppliers = (row.supplierCandidates || []).slice(0,5).map(function (supplier) {
        return '<small>' + esc(supplier.countryName || supplier.countryId) + ' · ' + esc(supplier.evidence || 'Supplier profile') + '</small>';
      }).join('');
      return '<tr><td><strong>' + esc(row.label || row.productId) + '</strong><small>' + esc(row.productId) + '</small></td>' +
        '<td>' + esc(finiteTradeNumber(row.demandPerDay) === null ? 'Not recorded' : numberTrade(row.demandPerDay) + ' / day') + '</td>' +
        '<td>' + esc(finiteTradeNumber(row.estimatedImportGapPerDay) === null ? 'Unknown' : numberTrade(row.estimatedImportGapPerDay) + ' / day') + '</td>' +
        '<td>' + esc(row.balanceStatus || 'UNKNOWN') + '</td><td>' + (suppliers || 'No supplier match recorded') + '</td></tr>';
    }).join('') || '<tr><td colspan="5">No factory input requirements are registered.</td></tr>';
    return '<section class="omega-v2-card"><h3>Production capacity, import gap and supplier countries</h3>' +
      '<p class="omega-v2-card-meta">' + esc(rows.length) + ' input requirement record(s) · ' + esc(gaps.length) +
      ' positive estimated import gap(s). Quantities are OMEGA factory-resource units, not USD or historical customs tonnage.</p>' +
      '<details open><summary>All ' + rows.length + ' industrial input requirements</summary><div class="omega-v2-table-wrap"><table><thead><tr><th>Input</th><th>Demand / day</th><th>Estimated gap / day</th><th>Domestic balance</th><th>Supplier candidates</th></tr></thead><tbody>' + body + '</tbody></table></div></details>' +
      '</section>';
  }
  function renderTradeReportBody(model, historical, readiness) {
    return tradeReportGameMarkup(model) + tradeReportHistoricalMarkup(historical,model.gdp) + tradeReportRequirementMarkup(readiness);
  }
  async function hydrateTradeReport(root, countryValue) {
    if (!root || typeof root.querySelector !== 'function') return false;
    var panel = root.querySelector('[data-omega-trade-report-country]');
    if (!panel) return false;
    var country = String(panel.getAttribute('data-omega-trade-report-country') || '');
    if (country !== String(countryValue || '')) return false;
    var body = panel.querySelector('[data-omega-trade-report-body]');
    if (!body) return false;
    var requestId = (root.__omegaTradeReportRequestId || 0) + 1;
    root.__omegaTradeReportRequestId = requestId;
    var model = buildTradeReportModel(country);
    body.innerHTML = '<div class="omega-v2-empty">Trade and finance records are being reconciled…</div>';
    var historicalRuntime = g.OmegaCountryTradeIntelligenceV1;
    var readinessRuntime = g.OmegaCountryIndustryTradeReadinessV1;
    var historicalTask = historicalRuntime && typeof historicalRuntime.getCountryProfile === 'function'
      ? Promise.resolve(typeof historicalRuntime.init === 'function' ? historicalRuntime.init() : null)
        .then(function () { return historicalRuntime.getCountryProfile(country); })
        .catch(function () { return { status:'HISTORICAL_RUNTIME_UNAVAILABLE' }; })
      : Promise.resolve({status:'HISTORICAL_RUNTIME_UNAVAILABLE'});
    var readinessTask = readinessRuntime && typeof readinessRuntime.getCountryProfile === 'function'
      ? Promise.resolve(typeof readinessRuntime.init === 'function' ? readinessRuntime.init() : null)
        .then(function () { return readinessRuntime.getCountryProfile(country); })
        .catch(function () { return {status:'INDUSTRY_READINESS_UNAVAILABLE'}; })
      : Promise.resolve({status:'INDUSTRY_READINESS_UNAVAILABLE'});
    var records = await Promise.all([historicalTask,readinessTask]);
    if (root.__omegaTradeReportRequestId !== requestId ||
        (typeof root.contains === 'function' && !root.contains(panel))) return false;
    body.innerHTML = renderTradeReportBody(model,records[0],records[1]);
    return true;
  }
  function bindTradeReportRefresh(root) {
    if (!root || root.__omegaTradeReportRefreshBound || typeof g.addEventListener !== 'function') return;
    var refresh = function (event) {
      var panel = typeof root.querySelector === 'function' ? root.querySelector('[data-omega-trade-report-country]') : null;
      if (!panel) return;
      var detail = event && event.detail || {};
      var changedCountry = String(detail.countryId || detail.countryCode || detail.playerCountryCode || '').trim().toUpperCase();
      var selectedCountry = String(panel.getAttribute('data-omega-trade-report-country') || '').trim().toUpperCase();
      if (changedCountry && changedCountry !== selectedCountry) return;
      hydrateTradeReport(root,selectedCountry).catch(function () {});
    };
    ['OMEGA_TRADE_SETTLEMENT_COMPLETED','OMEGA_FINANCE_STATE_UPDATED','OMEGA_TRADE_SETTLEMENT_RECONCILED']
      .forEach(function (eventName) { g.addEventListener(eventName,refresh); });
    root.__omegaTradeReportRefreshBound = true;
  }

  function tradeCommandIconMarkup(kind) {
    var prefix = 'omega-trade-' + String(kind || 'overview').replace(/[^a-z0-9-]/gi,'');
    var accent = {
      overview:'#62dfff', commodities:'#ffc979', settlement:'#63e4bb',
      transactions:'#8bbaff', 'black-market':'#d49aff'
    }[kind] || '#62dfff';
    var defs = '<defs>' +
      '<linearGradient id="' + prefix + '-steel" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f0fbff"/><stop offset=".32" stop-color="#78badc"/><stop offset=".68" stop-color="#28658f"/><stop offset="1" stop-color="#102e50"/></linearGradient>' +
      '<linearGradient id="' + prefix + '-cyan" x1="0" y1="0" x2=".2" y2="1"><stop stop-color="#dbfbff"/><stop offset=".35" stop-color="#55d8f4"/><stop offset=".72" stop-color="#1689bf"/><stop offset="1" stop-color="#075078"/></linearGradient>' +
      '<linearGradient id="' + prefix + '-gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff1bb"/><stop offset=".42" stop-color="#f4bf66"/><stop offset="1" stop-color="#99551f"/></linearGradient>' +
      '<linearGradient id="' + prefix + '-dark" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#354b70"/><stop offset=".45" stop-color="#172d4c"/><stop offset="1" stop-color="#07182d"/></linearGradient>' +
      '<linearGradient id="' + prefix + '-rim" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f1fbff"/><stop offset=".2" stop-color="' + accent + '"/><stop offset=".58" stop-color="#286b91"/><stop offset="1" stop-color="#061527"/></linearGradient>' +
      '<radialGradient id="' + prefix + '-glow" cx=".34" cy=".2" r=".8"><stop stop-color="#ffffff" stop-opacity=".72"/><stop offset=".25" stop-color="#8ceaff" stop-opacity=".18"/><stop offset="1" stop-color="#0a2845" stop-opacity="0"/></radialGradient>' +
      '<filter id="' + prefix + '-shadow" x="-35%" y="-35%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="1.8"/><feOffset dy="2"/><feComponentTransfer><feFuncA type="linear" slope=".55"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '</defs>';
    var art = {
      overview:
        '<g filter="url(#' + prefix + '-shadow)"><circle cx="31" cy="27" r="18.5" fill="url(#' + prefix + '-steel)" stroke="#d3f4ff" stroke-width="1.3"/><path d="M16 22Q31 9 46 22L47 32Q31 44 15 32Z" fill="url(#' + prefix + '-cyan)" opacity=".92"/><path d="M31 9C23 17 22 35 31 45M31 9C39 17 40 35 31 45M13 27h36M17 18q14 8 28 0M17 36q14-8 28 0" fill="none" stroke="#e0faff" stroke-width="1.25" opacity=".88"/><ellipse cx="31" cy="27" rx="24" ry="10" transform="rotate(-27 31 27)" fill="none" stroke="url(#' + prefix + '-gold)" stroke-width="2.2"/><path d="m48 11 4 1-2 4" fill="none" stroke="#fff0b5" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="17" cy="17" r="2.8" fill="url(#' + prefix + '-gold)" stroke="#fff0c5"/></g><ellipse cx="21" cy="14" rx="10" ry="4" fill="url(#' + prefix + '-glow)"/>',
      commodities:
        '<g filter="url(#' + prefix + '-shadow)" stroke-linejoin="round"><path d="m9 25 15-9 15 7-15 9Z" fill="url(#' + prefix + '-steel)" stroke="#d4f3ff" stroke-width="1"/><path d="m9 25 15 7v18L9 42Z" fill="url(#' + prefix + '-dark)" stroke="#6ea8ca"/><path d="m24 32 15-9v19l-15 8Z" fill="url(#' + prefix + '-cyan)" stroke="#9ceaff"/><path d="m28 16 13-8 14 7-14 8Z" fill="url(#' + prefix + '-gold)" stroke="#fff0c3"/><path d="m28 16 13 7v17l-13-7Z" fill="#98612f" stroke="#f7d49b"/><path d="m41 23 14-8v18l-14 7Z" fill="#c78a43" stroke="#ffe2ad"/><path d="M13 27v13m4-11v14m11-8v12m4-13v11m12-16v12m4-15v12" stroke="#e8f9ff" stroke-width="1" opacity=".72"/><path d="M9 42 24 50l15-8 16-10" fill="none" stroke="#66def6" stroke-width="1.4"/></g><path d="m13 25 11-7 11 6" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.4"/>',
      "black-market":
        '<g filter="url(#' + prefix + '-shadow)" stroke-linejoin="round"><path d="m11 17 24-9 20 8-24 10Z" fill="url(#' + prefix + '-steel)" stroke="#b6d8ee"/><path d="m11 17 20 9v26L11 42Z" fill="url(#' + prefix + '-dark)" stroke="#4a779b"/><path d="m31 26 24-10v26L31 52Z" fill="#102642" stroke="#5a8db5"/><path d="m17 22 14-6 15 6-15 6Z" fill="url(#' + prefix + '-gold)" stroke="#ffebba"/><path d="m17 22 14 6v17l-14-7Z" fill="#a66e37" stroke="#ffdc9e"/><path d="m31 28 15-6v17l-15 6Z" fill="#7b4f2c" stroke="#d9a96b"/><circle cx="31" cy="35" r="10" fill="url(#' + prefix + '-steel)" stroke="#d8f5ff" stroke-width="1.8"/><circle cx="31" cy="35" r="6.6" fill="url(#' + prefix + '-dark)" stroke="#61c8eb" stroke-width="1.5"/><path d="M31 31v8m-3-4h6" stroke="#f7d995" stroke-width="2.2" stroke-linecap="round"/><path d="m46 18 5 2v7l-5-2Z" fill="#d94d55" stroke="#ffb0a4"/></g>',
      transactions:
        '<g filter="url(#' + prefix + '-shadow)" stroke-linejoin="round"><path d="m11 15 25-7 17 8-25 8Z" fill="url(#' + prefix + '-steel)" stroke="#d7f2ff"/><path d="m11 15 17 9v27l-17-10Z" fill="#173b60" stroke="#85b5d3"/><path d="m28 24 25-8v27l-25 8Z" fill="url(#' + prefix + '-dark)" stroke="#7ebce0"/><path d="m18 19 8-2m-8 7 7-2m-7 7 7-2m4 0 15-5m-15 11 13-4m-13 10 11-3" stroke="#d2f0ff" stroke-width="1.6" stroke-linecap="round"/><circle cx="45" cy="39" r="9.5" fill="url(#' + prefix + '-gold)" stroke="#fff0bf" stroke-width="1.2"/><circle cx="45" cy="39" r="6.2" fill="none" stroke="#9b5c26" stroke-width="1.1"/><path d="M45 34v10m-3-7h5m-5 5h5" stroke="#75451f" stroke-width="1.35" stroke-linecap="round"/><path d="m17 12 18-5 13 6" fill="none" stroke="#fff" stroke-opacity=".65" stroke-width="1.3"/></g>',
      settlement:
        '<g filter="url(#' + prefix + '-shadow)" stroke-linejoin="round"><path d="M7 36h49l-7 12-29 3-13-8Z" fill="url(#' + prefix + '-dark)" stroke="#a2d5eb" stroke-width="1.2"/><path d="m13 35 5-10h11v10Zm14 0 5-13h12v13Z" fill="url(#' + prefix + '-cyan)" stroke="#b4efff"/><path d="m18 25 5-5h11l-5 5Zm14-3 5-5h12l-5 5Z" fill="url(#' + prefix + '-steel)" stroke="#e1f8ff"/><path d="M19 27v8m6-8v8m13-11v11m6-11v11" stroke="#e6f8ff" stroke-width="1.15" opacity=".7"/><path d="M7 43q22 7 49-2" fill="none" stroke="#4bd5f4" stroke-width="2"/><path d="M11 53q9-3 18 0t18 0" fill="none" stroke="#63cde8" stroke-width="1.4"/><circle cx="49" cy="12" r="8.5" fill="url(#' + prefix + '-gold)" stroke="#fff2c8"/><path d="m45 12 3 3 5-6" fill="none" stroke="#315b70" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M15 34h34" stroke="#fff" stroke-opacity=".45" stroke-width="1.3"/>'
    };
    return '<svg class="omega-trade-command-svg" viewBox="0 0 64 56" aria-hidden="true" focusable="false">' +
      defs +
      '<ellipse cx="32" cy="51" rx="17" ry="3" fill="#020914" opacity=".72"/>' +
      '<circle cx="32" cy="28" r="25.2" fill="url(#' + prefix + '-dark)" stroke="url(#' + prefix + '-rim)" stroke-width="1.8"/>' +
      '<circle cx="32" cy="28" r="22.4" fill="#0b2139" stroke="' + accent + '" stroke-opacity=".68" stroke-width=".9"/>' +
      '<circle cx="32" cy="28" r="20.3" fill="none" stroke="#dff8ff" stroke-opacity=".16" stroke-width=".8"/>' +
      '<path d="M12 25Q18 6 32 5Q47 6 52 25" fill="none" stroke="#ffffff" stroke-opacity=".28" stroke-width="1.4" stroke-linecap="round"/>' +
      '<ellipse cx="23" cy="12" rx="13" ry="5" fill="url(#' + prefix + '-glow)"/>' +
      (art[kind] || art.overview) + '</svg>';
  }

  function tradeCommandNavigationMarkup(section, marketTab) {
    var routes = [
      { id:'overview', label:'Overview', section:'dashboard', attributes:'data-omega-v2-ministry-section="dashboard"', icon:'overview' },
      { id:'commodities', label:'Commodity<br>Market', section:'market', tab:'commodities', attributes:'data-omega-v2-ministry-section="market" data-omega-v2-trade-market-tab="commodities"', icon:'commodities' },
      { id:'settlement', label:'Trade<br>Settlement', section:'settlement', attributes:'data-omega-v2-ministry-section="settlement"', icon:'settlement' },
      { id:'reports', label:'Trade<br>Reports', section:'reports', attributes:'data-omega-v2-ministry-section="reports"', icon:'transactions' },
      { id:'transactions', label:'Transactions', section:'market', tab:'transactions', attributes:'data-omega-v2-ministry-section="market" data-omega-v2-trade-market-tab="transactions"', icon:'transactions' },
      { id:'black-market', label:'Black<br>Market', section:'market', tab:'black-market', attributes:'data-omega-v2-ministry-section="market" data-omega-v2-trade-market-tab="black-market"', icon:'black-market' },
      { id:'negotiate', label:'Negotiate', section:'market', tab:'negotiate', attributes:'data-omega-v2-ministry-section="market" data-omega-v2-trade-market-tab="negotiate"', icon:'transactions' }
    ];
    return '<nav class="omega-trade-command-nav" data-omega-trade-command-nav role="navigation" aria-label="Trade & Commerce navigation">' +
      routes.map(function (route, index) {
        var active = route.section === section && (!route.tab || route.tab === marketTab);
        return '<button type="button" class="omega-trade-command-button' + (active ? ' is-active' : '') + '"' +
          ' ' + route.attributes +
          ' data-omega-trade-route="' + route.id + '" aria-current="' + (active ? 'page' : 'false') + '"' +
          ' aria-label="' + esc(route.label.replace(/<br>/g,' ')) + '">' +
          '<span class="omega-trade-command-icon">' + tradeCommandIconMarkup(route.icon) + '</span>' +
          '<span class="omega-trade-command-label">' + route.label + '</span>' +
          '<span class="omega-trade-command-index">' + String(index + 1).padStart(2,'0') + '</span>' +
        '</button>';
      }).join('') + '</nav>';
  }

  function tradeDashboardOverviewMarkup(country) {
    // Read the selected country's existing Finance / Banking / settled-Trade model.
    // No world scan, polling, new ledger, or network dependency is introduced.
    var model = null;
    try {
      var financeApi = g.OmegaUIV2Economy;
      if (financeApi && typeof financeApi.buildViewModel === 'function') {
        model = financeApi.buildViewModel({ countryId:country });
      }
    } catch (_) { model = null; }
    model = model || {};
    var trends = model.trends || {};
    var homeCurrency = model.currencyCode || 'Home currency';
    var cover = 'assets/omega-global-market/market-header.svg';
    var marketImage = 'assets/omega-global-market/raw-mining.svg';
    var factoryImage = 'assets/omega-global-market/factory-refinery.svg';
    var shipImage = 'assets/omega-industrial-icons-v1/transport/cargo/general-cargo/ship.svg';

    function moneyTrade(value, currency) {
      var amount = finiteTradeNumber(value);
      if (amount === null) return 'Not recorded';
      var code = String(currency || 'USD').trim().toUpperCase() || 'USD';
      return compactCurrencyAmount(amount,code,'intl');
    }
    function recordText(record, kind) {
      if (!record || finiteTradeNumber(record.value) === null) return 'Not recorded';
      if (kind === 'money') return moneyTrade(record.value,record.unit || 'USD');
      if (kind === 'percent' || record.unit === '%') return numberTrade(record.value) + '%';
      return numberTrade(record.value) + (record.unit ? ' ' + String(record.unit) : '');
    }
    function recordNote(record, fallback) {
      var source = record && (record.source || record.sourceName);
      if (!source) source = record && record.status === 'AVAILABLE' ? 'Recorded game value' : (fallback || 'Source not recorded');
      return String(source) + (record && record.year ? ' · ' + record.year : '');
    }
    function trendMarkup(trend) {
      if (!trend || trend.status === 'NO_BASELINE') return '<span class="omega-economy-trend omega-economy-trend--none">No baseline</span>';
      if (trend.status === 'NEW') return '<span class="omega-economy-trend omega-economy-trend--none">New record</span>';
      if (trend.status === 'FLAT') return '<span class="omega-economy-trend omega-economy-trend--none">0.0% · unchanged</span>';
      var change = finiteTradeNumber(trend.changePct);
      if (change === null) return '<span class="omega-economy-trend omega-economy-trend--none">No baseline</span>';
      var up = trend.status === 'UP';
      return '<span class="omega-economy-trend ' + (up ? 'omega-economy-trend--up' : 'omega-economy-trend--down') + '">' +
        (up ? '▲ +' : '▼ ') + numberTrade(Math.abs(change)) + '%</span>';
    }
    function metric(label, value, note, trend, modifier) {
      return '<article class="omega-trade-overview-metric ' + esc(modifier || '') + '">' +
        '<span class="omega-trade-overview-metric-label">' + esc(label) + '</span>' +
        '<strong class="omega-trade-overview-metric-value">' + esc(value) + '</strong>' +
        (trend ? trendMarkup(trend) : '') +
        (note ? '<small class="omega-trade-overview-metric-note">' + esc(note) + '</small>' : '') +
      '</article>';
    }
    function partnerValue(partner) {
      if (!partner || finiteTradeNumber(partner.value) === null) return 'Not recorded';
      return String(partner.name || partner.countryId || 'Partner') + ' · ' + moneyTrade(partner.value,partner.currency || homeCurrency);
    }
    function galleryImage(src, alt, caption) {
      var safe = safeVisualPath(src);
      if (!safe) return '';
      return '<figure class="omega-trade-overview-gallery-item"><img loading="lazy" decoding="async" src="' +
        esc(safe) + '" alt="' + esc(alt) + '"><figcaption>' + esc(caption) + '</figcaption></figure>';
    }

    var balanceValue = model.tradeBalance ? finiteTradeNumber(model.tradeBalance.value) : null;
    var balanceModifier = balanceValue === null ? '' : balanceValue > 0 ? 'is-positive' : balanceValue < 0 ? 'is-negative' : '';
    var position = String(model.tradePosition || 'Not recorded');
    var foreignAccounts = Array.isArray(model.foreignAccounts) ? model.foreignAccounts : [];
    var foreignAccountValue = model.foreignAccountsUsd !== null && model.foreignAccountsUsd !== undefined
      ? moneyTrade(model.foreignAccountsUsd,'USD')
      : foreignAccounts.length ? foreignAccounts.length + ' account(s)' : 'Not recorded';
    var foreignAccountNote = foreignAccounts.length
      ? foreignAccounts.length + ' foreign currency account(s) · USD equivalent only when FX quote exists'
      : 'No foreign currency account balance recorded';
    var dependency = model.tradeDependencyProfile || { label:'Not recorded', detail:'Import/export dependency evidence is unavailable' };
    var countryName = model.countryName || model.countryId || country || 'Selected country';
    var turn = Math.max(0,Math.floor(finiteTradeNumber(model.currentTurn) || 0));

    return '<div class="omega-trade-dashboard omega-trade-overview" data-omega-trade-overview="true">' +
      '<header class="omega-trade-overview-hero">' +
        '<img class="omega-trade-overview-hero-image" loading="lazy" decoding="async" src="' + esc(cover) + '" alt="International container port">' +
        '<div class="omega-trade-overview-hero-copy">' +
          '<span class="omega-trade-overview-eyebrow">TRADE & COMMERCE · NATIONAL OVERVIEW</span>' +
          '<h2>National trade overview</h2>' +
          '<p>' + esc(countryName) + ' · current recorded commercial position</p>' +
          '<span class="omega-trade-overview-turn">GAME TURN ' + esc(turn) + '</span>' +
        '</div>' +
        '<div class="omega-trade-overview-hero-balance">' +
          '<small>NET TRADE POSITION</small><strong>' + esc(recordText(model.tradeBalance,'money')) + '</strong>' +
          '<span class="' + (balanceModifier === 'is-positive' ? 'is-positive' : balanceModifier === 'is-negative' ? 'is-negative' : 'is-neutral') + '">' + esc(position) + '</span>' +
          trendMarkup(trends.tradeBalance) +
        '</div>' +
      '</header>' +
      '<section class="omega-trade-overview-section" aria-label="International trade results">' +
        '<div class="omega-trade-overview-section-heading"><div><span>01 / TRADE RESULTS</span><h3>International trade position</h3></div>' +
          '<span class="omega-trade-overview-section-tag">' + esc(position) + '</span></div>' +
        '<div class="omega-trade-overview-grid omega-trade-overview-grid--four">' +
          metric('Total imports',recordText(model.imports,'money'),recordNote(model.imports,'Settled import ledger or country baseline'),trends.imports) +
          metric('Total exports',recordText(model.exports,'money'),recordNote(model.exports,'Settled export ledger or country baseline'),trends.exports) +
          metric('Trade balance',recordText(model.tradeBalance,'money'),recordNote(model.tradeBalance,'Currency-comparable settled trade or baseline'),trends.tradeBalance,balanceModifier) +
          metric('Foreign direct investment',recordText(model.foreignDirectInvestment,'money'),recordNote(model.foreignDirectInvestment,'FDI source not recorded'),trends.fdi) +
        '</div>' +
      '</section>' +
      '<section class="omega-trade-overview-section" aria-label="National liquidity and reserves">' +
        '<div class="omega-trade-overview-section-heading"><div><span>02 / CURRENCY & RESERVES</span><h3>National liquidity</h3></div>' +
          '<span class="omega-trade-overview-section-tag">' + esc(homeCurrency) + '</span></div>' +
        '<div class="omega-trade-overview-grid">' +
          metric('Domestic currency balance',moneyTrade(model.domesticCurrencyBalance,homeCurrency),'Home-currency account · ' + homeCurrency,trends.localCurrency) +
          metric('Foreign currency accounts',foreignAccountValue,foreignAccountNote,trends.foreignAccounts) +
          metric('Foreign-exchange reserves',recordText(model.foreignExchangeReserves,'money'),recordNote(model.foreignExchangeReserves,'Official FX reserve source not recorded'),trends.fxReserves) +
          metric('Government Treasury cash',moneyTrade(model.treasuryCash,'USD'),'Available Treasury cash · USD, separate from FX reserves',trends.treasury) +
          metric('Treasury reserves',moneyTrade(model.treasuryReserves,'USD'),'Finance reserve field · separate from official FX reserves',trends.treasuryReserves) +
        '</div>' +
        (foreignAccounts.length ? '<div class="omega-trade-overview-currency-list"><span>RECORDED FOREIGN ACCOUNTS</span>' +
          foreignAccounts.map(function (row) {
            return '<div><span><strong>' + esc(row.currencyCode) + '</strong><small>' + esc(row.currencyName || row.currencyCode) + '</small></span>' +
              '<b>' + esc(finiteTradeNumber(row.balance) === null ? 'Not recorded' : numberTrade(row.balance) + ' ' + row.currencyCode) + '</b>' +
              '<small>' + esc(row.usdValue === null ? 'USD quote unavailable' : moneyTrade(row.usdValue,'USD')) + '</small></div>';
          }).join('') + '</div>' : '') +
      '</section>' +
      '<section class="omega-trade-overview-section" aria-label="Trade dependency and international partners">' +
        '<div class="omega-trade-overview-section-heading"><div><span>03 / PARTNERS & DEPENDENCY</span><h3>Trade relationships</h3></div></div>' +
        '<div class="omega-trade-overview-grid">' +
          metric('Trade orientation',dependency.label,dependency.detail,null) +
          metric('Import dependency',recordText(model.importDependency,'percent'),recordNote(model.importDependency,'Import dependency source not recorded'),trends.importDependency) +
          metric('Export dependency',recordText(model.exportDependency,'percent'),recordNote(model.exportDependency,'Export dependency source not recorded'),trends.exportDependency) +
          metric('Largest import partner',partnerValue(model.importPartner),model.importPartner ? numberTrade(model.importPartner.count || 0) + ' settled import(s)' : 'No comparable settled import evidence',null) +
          metric('Largest export partner',partnerValue(model.exportPartner),model.exportPartner ? numberTrade(model.exportPartner.count || 0) + ' settled export(s)' : 'No comparable settled export evidence',null) +
          metric('Largest overall trade partner',partnerValue(model.tradePartner),model.tradePartner ? numberTrade(model.tradePartner.importCount || 0) + ' import · ' + numberTrade(model.tradePartner.exportCount || 0) + ' export settlement(s)' : 'No comparable settled partner evidence',null) +
        '</div>' +
        '<p class="omega-trade-overview-data-note">Trade totals use deduplicated SETTLED ledger rows. Pending offers and bilateral commitments are not counted as completed trade. Missing values remain unavailable rather than being replaced with zero.</p>' +
      '</section>' +
      '<section class="omega-trade-overview-gallery" aria-label="Trade and industry visual references">' +
        galleryImage(marketImage,'Raw commodities at a mining and trade origin','COMMODITY SUPPLY') +
        galleryImage(factoryImage,'Industrial processing and production','INDUSTRIAL OUTPUT') +
        galleryImage(shipImage,'Cargo ship and international freight','CROSS-BORDER LOGISTICS') +
      '</section>' +
    '</div>';
  }

  function tradeDashboardMarkup(country) {
    // Reuse tiny SVG artwork that is already precached for offline sessions.
    var cover = 'assets/omega-global-market/market-header.svg';
    var marketImage = 'assets/omega-global-market/raw-mining.svg';
    var settlementImage = 'assets/omega-industrial-icons-v1/transport/cargo/general-cargo/ship.svg';
    function action(title, description, icon, section, marketTab, image, label, route) {
      var safe = safeVisualPath(image);
      return '<article class="omega-trade-action-card">' +
        (safe ? '<div class="omega-trade-action-media"><img loading="lazy" decoding="async" src="' + esc(safe) + '" alt="' + esc(title) + ' reference"></div>' : '') +
        '<div class="omega-trade-action-copy"><span class="omega-trade-action-icon">' + icon + '</span><div><h3>' + esc(title) +
        '</h3><p>' + esc(description) + '</p></div></div>' +
        '<button type="button" class="omega-v2-button omega-v2-button--primary" ' +
        (route ? 'data-omega-v2-detail-navigate="' + esc(route) + '"' :
          'data-omega-v2-ministry-section="' + esc(section) + '" data-omega-v2-trade-market-tab="' + esc(marketTab || 'commodities') + '"') +
        '>' + esc(label) + ' <span aria-hidden="true">›</span></button></article>';
    }
    var commodityIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h18l-2-5H5L3 9Zm2 0v11h14V9M9 20v-6h6v6"/></svg>';
    var blackIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M6 7l1 13h10l1-13M9 7V4h6v3M9 11v5M15 11v5"/></svg>';
    var transactionIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h15l-3-3M20 17H5l3 3M4 7v4M20 13v4"/></svg>';
    var settlementIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18M5 8l1 11h12l1-11M8 8V5h8v3M8 13h8M12 11v4"/></svg>';
    return '<div class="omega-trade-dashboard">' +
      '<div class="omega-trade-dashboard-hero"><img loading="lazy" decoding="async" src="' + esc(cover) + '" alt="International container port">' +
        '<div><span>TRADE & COMMERCE</span><h2>National trade control</h2><p>Manage market access, bilateral commitments and the records of completed trade.</p></div></div>' +
      '<div class="omega-trade-dashboard-grid">' +
        action('Commodity Market','Browse offers, buy or sell existing commodities',commodityIcon,'market','commodities',marketImage,'Open market') +
        action('Black Market','Restricted and shadow-market operations',blackIcon,'market','black-market','','Open black market') +
        action('Transactions','Review the existing read-only world trade ledger',transactionIcon,'market','transactions','','Open transactions') +
        action('Trade Settlement','Review bilateral import and export agreements',settlementIcon,'settlement','','','Open agreements') +
      '</div>' +
      '<div class="omega-trade-dashboard-gallery">' +
        (marketImage ? '<img loading="lazy" decoding="async" src="' + esc(marketImage) + '" alt="Trade market reference image">' : '') +
        (settlementImage ? '<img loading="lazy" decoding="async" src="' + esc(settlementImage) + '" alt="Global trade network reference image">' : '') +
      '</div>' +
      '<p class="omega-trade-dashboard-note">Completed payments and deliveries are recorded by the existing trade and finance systems. Agreements shown under Trade Settlement are commitments, not completed sales.</p>' +
    '</div>';
  }

  function operationalCoverageCard(id) {
    return '<article class="omega-v2-card omega-v2-operational-console-card">' +
      '<h2 class="omega-v2-card-title">Operational coverage</h2>' +
      '<p class="omega-v2-card-meta">This ministry is displayed inside UI v2. Legacy screen navigation is disconnected; only actions implemented in the current screen are enabled.</p>' +
      '<div class="omega-v2-status" data-state="attention">V2 CONTROLS ONLY</div></article>';
  }
  function scheduleRender(root, options, label) {
    options = options || {};
    var scheduler = options.onScheduleRender;
    if (typeof scheduler === 'function') {
      return scheduler(function () { return render(root, options); }, label || 'Updating this section', root);
    }
    return render(root, options);
  }

  var CENTRAL_BANK_ANALYTIC_METRICS = [
    { key:'gdpUsd', label:'GDP', format:'money', color:'#51d6f5', note:'National output · USD' },
    { key:'gdpGrowthPct', label:'GDP growth', format:'percent', color:'#64d89a', note:'Growth rate' },
    { key:'inflationPct', label:'Inflation', format:'percent', color:'#ffb45f', note:'Price pressure' },
    { key:'reservesUsd', label:'Foreign-exchange reserves', format:'money', color:'#63a6ff', note:'External reserve assets' },
    { key:'debtToGdpPct', label:'Public debt / GDP', format:'percent', color:'#ff8291', note:'Sovereign debt burden' },
    { key:'exchangeRateLocalPerUsd', label:'Exchange rate', format:'rate', color:'#7db7ff', note:'Local currency per USD' },
    { key:'reservesToGdpPct', label:'Reserves / GDP', format:'percent', color:'#b69aff', note:'Reserve coverage' },
    { key:'domesticMoneySupplyUsd', label:'Domestic money stock', format:'money', color:'#50d2c0', note:'Recorded money balance' },
    { key:'moneySupplyGrowthPct', label:'Money-supply growth', format:'percent', color:'#e9cf73', note:'Actual broad-money change' },
    { key:'moneySupplyGrowthPolicyPct', label:'Money-supply growth policy', format:'percent', color:'#f1d17c', note:'Policy target · not realised money stock' },
    { key:'unemploymentPct', label:'Unemployment', format:'percent', color:'#f29bc4', note:'Labour-market pressure' },
    { key:'fiscalBalanceToGdpPct', label:'Fiscal balance / GDP', format:'percent', color:'#8fd0a8', note:'Government budget position' },
    { key:'currentAccountUsd', label:'Current account', format:'money', color:'#b0a4ff', note:'External current-account balance' },
    { key:'exportsUsd', label:'Exports', format:'money', color:'#62c8dc', note:'Settled export value · last 30 game days' },
    { key:'importsUsd', label:'Imports', format:'money', color:'#f2a878', note:'Settled import value · last 30 game days' },
    { key:'investmentUsd', label:'Gross investment', format:'money', color:'#d0b46a', note:'Gross capital formation' },
    { key:'fdiNetInflowsUsd', label:'Net FDI inflows', format:'money', color:'#70d6b3', note:'Foreign direct investment' },
    { key:'externalDebtUsd', label:'External debt', format:'money', color:'#e78e9f', note:'External debt stock' },
    { key:'externalDebtServiceUsd', label:'External debt service', format:'money', color:'#e6a1d1', note:'External debt payments' },
    { key:'taxRevenuePctGdp', label:'Tax revenue / GDP', format:'percent', color:'#9bb8ef', note:'Tax collection ratio' },
    { key:'manufacturingPctGdp', label:'Manufacturing / GDP', format:'percent', color:'#82d2d3', note:'Industrial contribution' },
    { key:'grossSavingsPctGdp', label:'Gross savings / GDP', format:'percent', color:'#c5a7e8', note:'National savings ratio' }
  ];
  function centralBankCompactNumber(value, format) {
    var n = pickNumber(value);
    if (n === null) return 'তথ্য অনুপস্থিত';
    if (format === 'money') {
      var abs = Math.abs(n), scale = abs >= 1e12 ? {value:1e12,label:'T'} :
        abs >= 1e9 ? {value:1e9,label:'B'} : abs >= 1e6 ? {value:1e6,label:'M'} :
        abs >= 1e3 ? {value:1e3,label:'K'} : null;
      if (scale) return (n < 0 ? '−$' : '$') + (abs / scale.value).toLocaleString('en-US',{maximumFractionDigits:2}) + scale.label;
      return (n < 0 ? '−$' : '$') + abs.toLocaleString('en-US',{maximumFractionDigits:0});
    }
    if (format === 'rate') return n.toLocaleString('en-US',{maximumFractionDigits:4});
    if (format === 'number') return n.toLocaleString('en-US',{maximumFractionDigits:2});
    return n.toLocaleString('en-US',{maximumFractionDigits:2}) + '%';
  }
  function centralBankSourceLabel(source) {
    var value = String(source || '').toUpperCase();
    if (value.indexOf('OMEGA_LIVE_GAME_STATE_DERIVED') === 0) return 'LIVE GAME · DERIVED';
    if (value.indexOf('OMEGA_LIVE_GAME_STATE') === 0) return 'LIVE GAME';
    if (value.indexOf('WORLD_BANK_WDI') === 0) return 'WORLD BANK REFERENCE';
    if (value.indexOf('OMEGA_COUNTRY_PROFILE_BASELINE') === 0) return 'COUNTRY BASELINE';
    if (value === 'SIMULATION_MONETARY_POLICY') return 'POLICY SETTING';
    if (value === 'SIMULATION_FX_MARKET') return 'GAME FX MARKET';
    if (value === 'UNAVAILABLE') return 'NOT RECORDED';
    return value ? value.replace(/_/g,' ') : 'SOURCE NOT RECORDED';
  }
  function centralBankMetricPoints(history, key) {
    return (Array.isArray(history) ? history : []).filter(function (point) {
      if (!point || !point.values || pickNumber(point.values[key]) === null) return false;
      var evidence = point.sources && point.sources[key] || {};
      var source = String(evidence.source || '').toUpperCase();
      // Older saves may contain annual reference values captured by a previous
      // renderer. Keep them off the in-game monthly axis even before migration.
      if (key === 'moneySupplyGrowthPct') return source === 'OMEGA_LIVE_GAME_STATE_DERIVED';
      if (key === 'moneySupplyGrowthPolicyPct') return source === 'SIMULATION_MONETARY_POLICY';
      if (key === 'exchangeRateLocalPerUsd') return source === 'SIMULATION_FX_MARKET';
      return /^OMEGA_LIVE_GAME_STATE(?:_DERIVED)?$/.test(source);
    }).slice(-180);
  }
  function centralBankReferenceMetricPoints(analytics, key) {
    var reference = analytics && analytics.referenceHistory;
    return reference && Array.isArray(reference.history) ? reference.history.filter(function (point) {
      return point && Number.isFinite(Number(point.year)) && point.values &&
        pickNumber(point.values[key]) !== null;
    }).slice(-20) : [];
  }
  function centralBankMetricDisplay(record, analytics, metric) {
    var value = pickNumber(record && record[metric.key]);
    var recordSource = record && record.metricSources && record.metricSources[metric.key] || {};
    var sourceCode = String(recordSource.source || '').toUpperCase();
    var isProfileBaseline = sourceCode.indexOf('OMEGA_COUNTRY_PROFILE_BASELINE') === 0;
    if (value !== null && !isProfileBaseline) return { value:value, source:recordSource };
    var liveRows = centralBankMetricPoints(analytics && analytics.history, metric.key);
    if (liveRows.length) {
      var latestLive = liveRows[liveRows.length - 1];
      return { value:pickNumber(latestLive.values[metric.key]),
        source:latestLive.sources && latestLive.sources[metric.key] || {} };
    }
    var annualRows = centralBankReferenceMetricPoints(analytics, metric.key);
    if (annualRows.length) {
      var latestAnnual = annualRows[annualRows.length - 1];
      return { value:pickNumber(latestAnnual.values[metric.key]),
        source:latestAnnual.sources && latestAnnual.sources[metric.key] || { source:'WORLD_BANK_WDI_V2_HISTORICAL', year:latestAnnual.year } };
    }
    return { value:value, source:recordSource };
  }
  function centralBankMetricTrend(history, metric) {
    var rows = centralBankMetricPoints(history, metric.key);
    if (rows.length < 2) return { direction:'START', text:rows.length ? 'Tracking started' : 'No history yet', tone:'neutral', delta:null, rows:rows };
    var previous = pickNumber(rows[rows.length - 2].values[metric.key]);
    var current = pickNumber(rows[rows.length - 1].values[metric.key]);
    if (previous === null || current === null) return { direction:'START', text:'No month-to-month comparison', tone:'neutral', delta:null, rows:rows };
    var delta = current - previous;
    var threshold = Math.max(Math.abs(previous) * 0.0005, metric.format === 'money' ? 1 : 0.0001);
    var periodGap = Math.max(1, (Number(rows[rows.length - 1].monthIndex) || 0) -
      (Number(rows[rows.length - 2].monthIndex) || 0));
    var direction = Math.abs(delta) <= threshold ? 'FLAT' : delta > 0 ? 'UP' : 'DOWN';
    var recent = rows.slice(-4), signs = [];
    for (var i = 1; i < recent.length; i += 1) {
      var before = pickNumber(recent[i - 1].values[metric.key]);
      var after = pickNumber(recent[i].values[metric.key]);
      var beforeMonth = Number(recent[i - 1].monthIndex), afterMonth = Number(recent[i].monthIndex);
      if (before === null || after === null || !Number.isFinite(beforeMonth) ||
          !Number.isFinite(afterMonth) || afterMonth !== beforeMonth + 1) continue;
      var change = after - before;
      var band = Math.max(Math.abs(before) * 0.0005, metric.format === 'money' ? 1 : 0.0001);
      if (Math.abs(change) > band) signs.push(change > 0 ? 1 : -1);
    }
    var reversals = 0;
    for (var j = 1; j < signs.length; j += 1) if (signs[j] !== signs[j - 1]) reversals += 1;
    var volatile = signs.length >= 3 && reversals >= 2;
    if (volatile) direction = 'VOLATILE';
    var tone = direction === 'VOLATILE' ? 'volatile' : direction === 'FLAT' ? 'neutral' : 'change';
    var symbol = direction === 'UP' ? '↑' : direction === 'DOWN' ? '↓' : direction === 'VOLATILE' ? '↕' : '→';
    var movement = metric.format === 'money'
      ? centralBankCompactNumber(Math.abs(delta), 'money')
      : (Math.abs(delta).toLocaleString('en-US',{maximumFractionDigits:2}) + (metric.format === 'rate' ? '' : ' pp'));
    var periodLabel = periodGap === 1 ? 'previous month' : 'last recorded point';
    var text = direction === 'VOLATILE' ? '↕ Unstable across recent months' :
      direction === 'FLAT' ? 'Stable vs ' + periodLabel : symbol + ' ' + movement + ' vs ' + periodLabel;
    return { direction:direction, text:text, tone:tone, delta:delta, previous:previous,
      current:current, periodGap:periodGap, rows:rows, annual:false };
  }
  function centralBankReferenceTrend(analytics, metric) {
    var rows = centralBankReferenceMetricPoints(analytics, metric.key);
    if (rows.length < 2) return { direction:'START', text:'Annual reference available', tone:'neutral', delta:null, rows:rows, annual:true };
    var previous = pickNumber(rows[rows.length - 2].values[metric.key]);
    var current = pickNumber(rows[rows.length - 1].values[metric.key]);
    if (previous === null || current === null) return { direction:'START', text:'Annual reference available', tone:'neutral', delta:null, rows:rows, annual:true };
    var delta = current - previous;
    var threshold = Math.max(Math.abs(previous) * 0.0005, metric.format === 'money' ? 1 : 0.0001);
    var direction = Math.abs(delta) <= threshold ? 'FLAT' : delta > 0 ? 'UP' : 'DOWN';
    var symbol = direction === 'UP' ? '↑' : direction === 'DOWN' ? '↓' : '→';
    var movement = metric.format === 'money' ? centralBankCompactNumber(Math.abs(delta),'money')
      : Math.abs(delta).toLocaleString('en-US',{maximumFractionDigits:2}) + (metric.format === 'rate' ? '' : ' pp');
    return { direction:direction, text:(direction === 'FLAT' ? 'Stable' : symbol + ' ' + movement) + ' vs previous year',
      tone:direction === 'FLAT' ? 'neutral' : 'change', delta:delta, previous:previous, current:current,
      periodGap:Math.max(1,Number(rows[rows.length - 1].year)-Number(rows[rows.length - 2].year)),
      rows:rows, annual:true };
  }
  function centralBankSparklineMarkup(history, metric, analytics, displayed) {
    var rows = centralBankMetricPoints(history, metric.key);
    if (!rows.length) rows = centralBankReferenceMetricPoints(analytics, metric.key);
    if (!rows.length) {
      var fallback = pickNumber(displayed && displayed.value);
      if (fallback === null) return '<span class="omega-v2-central-bank-spark-empty">তথ্য অনুপস্থিত</span>';
      var fallbackSource = displayed && displayed.source || {};
      var fallbackLabel = metric.label + ' · ' + centralBankCompactNumber(fallback, metric.format) +
        (fallbackSource.year ? ' · ' + fallbackSource.year : '') +
        (fallbackSource.source ? ' · ' + fallbackSource.source : '');
      return '<svg class="omega-v2-central-bank-sparkline" data-spark-state="single-baseline" viewBox="0 0 96 28" role="img" aria-label="' + esc(fallbackLabel) + '">' +
        '<line x1="5" y1="25" x2="91" y2="25" stroke="currentColor" stroke-opacity=".25" stroke-width="1"/>' +
        '<rect x="43" y="12" width="10" height="13" rx="2" fill="' + metric.color + '" fill-opacity=".38"/>' +
        '<circle cx="48" cy="12" r="3.4" fill="' + metric.color + '" stroke="#eef7ff" stroke-width="1"><title>' +
        esc(fallbackLabel) + '</title></circle></svg>';
    }
    rows = rows.slice(-12);
    var values = rows.map(function (row) { return pickNumber(row.values[metric.key]); });
    var min = Math.min.apply(Math, values), max = Math.max.apply(Math, values);
    var spread = max - min || Math.max(Math.abs(max) * 0.04, metric.format === 'money' ? 1 : 0.01);
    var left = 4, right = 92, top = 5, bottom = 25;
    var coords = [], bars = [], markers = [];
    values.forEach(function (value, index) {
      var x = rows.length === 1 ? 48 : left + index * (right - left) / (rows.length - 1);
      var y = bottom - ((value - min) / spread) * (bottom - top);
      var barHeight = Math.max(2, bottom - y);
      var barWidth = Math.max(2, Math.min(7, (right - left) / Math.max(rows.length * 1.7, 1)));
      coords.push(x.toFixed(1) + ',' + y.toFixed(1));
      bars.push('<rect x="' + (x - barWidth / 2).toFixed(1) + '" y="' + (bottom - barHeight).toFixed(1) +
        '" width="' + barWidth.toFixed(1) + '" height="' + barHeight.toFixed(1) + '" rx="1.2" fill="' +
        metric.color + '" fill-opacity=".24"/>');
      markers.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' +
        (index === values.length - 1 ? '3.1' : '1.55') + '" fill="' + metric.color + '">' +
        (index === values.length - 1 ? '<title>' + esc(metric.label + ' · ' +
          centralBankCompactNumber(value, metric.format) + (rows[index].year ? ' · ' + rows[index].year : '')) + '</title>' : '') +
        '</circle>');
    });
    return '<svg class="omega-v2-central-bank-sparkline" data-spark-state="' + (rows.length > 1 ? 'series' : 'single-observation') +
      '" viewBox="0 0 96 28" role="img" aria-label="' + esc(metric.label + ' recorded observations') + '">' +
      '<line x1="4" y1="25" x2="92" y2="25" stroke="currentColor" stroke-opacity=".2" stroke-width="1"/>' +
      bars.join('') +
      (rows.length > 1 ? '<polyline points="' + coords.join(' ') + '" fill="none" stroke="' + metric.color +
        '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' : '') +
      markers.join('') + '</svg>';
  }
  function centralBankTrendInsight(metric, trend) {
    if (trend.direction === 'VOLATILE') return 'This indicator has repeatedly changed direction over the latest recorded months. The pattern is unstable, not a simple rise or fall.';
    if (trend.direction === 'START') return 'The next 30-day snapshot will establish a trend.';
    var rising = trend.direction === 'UP';
    if (metric.key === 'inflationPct') return rising ? 'Price pressure is rising.' : 'Price pressure is easing.';
    if (metric.key === 'debtToGdpPct') return rising ? 'The public-debt burden is increasing.' : 'The debt ratio is improving.';
    if (metric.key === 'reservesUsd' || metric.key === 'reservesToGdpPct') return rising ? 'The external buffer is strengthening.' : 'The reserve buffer is declining.';
    if (metric.key === 'gdpUsd' || metric.key === 'gdpGrowthPct') return rising ? 'Economic output momentum is improving.' : 'Economic momentum is slowing.';
    if (metric.key === 'exchangeRateLocalPerUsd') return rising ? 'More local currency is required per US dollar.' : 'Fewer local currency units are required per US dollar.';
    if (metric.key === 'domesticMoneySupplyUsd' || metric.key === 'moneySupplyGrowthPct') return rising ? 'The recorded money stock is expanding.' : 'The recorded money stock is contracting.';
    if (metric.key === 'moneySupplyGrowthPolicyPct') return rising ? 'The central bank is setting a faster money-supply growth target.' : 'The central bank is setting a slower money-supply growth target.';
    if (metric.key === 'exportsUsd') return rising ? 'Settled export receipts are increasing.' : 'Settled export receipts are decreasing.';
    if (metric.key === 'importsUsd') return rising ? 'Recorded import spending is increasing.' : 'Recorded import spending is decreasing.';
    if (metric.key === 'currentAccountUsd') return rising ? 'The external current-account balance is improving.' : 'The external current-account balance is weakening.';
    if (metric.key === 'unemploymentPct') return rising ? 'Labour-market pressure is increasing.' : 'Labour-market pressure is easing.';
    if (metric.key === 'fiscalBalanceToGdpPct') return rising ? 'The budget balance is moving toward surplus.' : 'The budget balance is moving toward deficit.';
    return 'Compare the latest reading with the previous recorded month.';
  }
  function centralBankChartSvg(history, metric) {
    var rows = centralBankMetricPoints(history, metric.key).slice(-24);
    if (!rows.length) return '<div class="omega-v2-central-bank-chart-empty"><strong>No historical observations yet</strong><span>This indicator has no recorded value in this game save. It will not be plotted as zero.</span></div>';
    var values = rows.map(function (row) { return pickNumber(row.values[metric.key]); });
    var min = Math.min.apply(Math, values), max = Math.max.apply(Math, values);
    var rawRange = max - min;
    var padding = rawRange > 0 ? rawRange * 0.12 : Math.max(Math.abs(max) * 0.06, metric.format === 'money' ? 1 : 0.1);
    var low = min - padding, high = max + padding;
    if (low === high) { low -= 1; high += 1; }
    var left = 56, right = 704, top = 18, bottom = 174;
    var coords = values.map(function (value, index) {
      var x = rows.length === 1 ? (left + right) / 2 : left + index * (right - left) / (rows.length - 1);
      var y = bottom - ((value - low) / (high - low)) * (bottom - top);
      return {x:x,y:y,value:value,row:rows[index]};
    });
    var path = coords.map(function (point,index) { return (index ? 'L' : 'M') + point.x.toFixed(1) + ',' + point.y.toFixed(1); }).join(' ');
    var area = path + ' L' + coords[coords.length - 1].x.toFixed(1) + ',' + bottom + ' L' + coords[0].x.toFixed(1) + ',' + bottom + ' Z';
    var bars = coords.map(function (point) {
      var slot = (right - left) / Math.max(1, rows.length);
      var width = Math.min(18, Math.max(5, slot * 0.56));
      var height = Math.max(4, bottom - point.y);
      return '<rect x="' + (point.x - width / 2).toFixed(1) + '" y="' + (bottom - height).toFixed(1) +
        '" width="' + width.toFixed(1) + '" height="' + height.toFixed(1) + '" rx="3" fill="' +
        metric.color + '" fill-opacity=".2"><title>' + esc(point.row.monthLabel || 'Month') + ' · ' +
        esc(centralBankCompactNumber(point.value,metric.format)) + '</title></rect>';
    }).join('');
    var grid = [0,1,2,3].map(function (step) {
      var y = top + step * (bottom - top) / 3;
      var value = high - step * (high - low) / 3;
      return '<line x1="' + left + '" y1="' + y.toFixed(1) + '" x2="' + right + '" y2="' + y.toFixed(1) + '" stroke="#294055" stroke-width="1" stroke-dasharray="3 5"/>' +
        '<text x="2" y="' + (y + 4).toFixed(1) + '" fill="#91a9bd" font-size="10">' + esc(centralBankCompactNumber(value,metric.format)) + '</text>';
    }).join('');
    var labels = [];
    var labelCount = Math.min(5, rows.length);
    for (var i = 0; i < labelCount; i += 1) {
      var index = labelCount === 1 ? 0 : Math.round(i * (rows.length - 1) / (labelCount - 1));
      if (labels.some(function (item) { return item.index === index; })) continue;
      labels.push({index:index,point:coords[index]});
    }
    var xLabels = labels.map(function (item) {
      return '<text x="' + item.point.x.toFixed(1) + '" y="198" text-anchor="middle" fill="#9bb1c4" font-size="10">' +
        esc(rows[item.index].monthLabel || ('M' + ((Number(rows[item.index].monthIndex) || 0) + 1))) + '</text>';
    }).join('');
    var markers = coords.map(function (point) {
      return '<circle cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="3.2" fill="' + metric.color + '" stroke="#0b1a29" stroke-width="1.5"><title>' +
        esc(point.row.monthLabel || 'Month') + ' · ' + esc(centralBankCompactNumber(point.value,metric.format)) +
        ' · Turn ' + esc(point.row.turn) + '</title></circle>';
    }).join('');
    var line = rows.length > 1 ? '<path d="' + path + '" fill="none" stroke="' + metric.color + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' : '';
    var fill = rows.length > 1 ? '<path d="' + area + '" fill="url(#omega-cb-chart-fill)" opacity=".24"/>' : '';
    return '<svg class="omega-v2-central-bank-chart-svg" viewBox="0 0 720 210" role="img" aria-label="' +
      esc(metric.label + ' monthly in-game history') + '">' +
      '<defs><linearGradient id="omega-cb-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + metric.color + '"/><stop offset="100%" stop-color="' + metric.color + '" stop-opacity="0"/></linearGradient></defs>' +
      grid + fill + bars + line + markers + xLabels + '</svg>' +
      (rows.length === 1 ? '<div class="omega-v2-central-bank-chart-hint">One genuine game snapshot is recorded. A trend line appears after the next 30-day simulation period.</div>' : '');
  }
  function centralBankReferenceChartSvg(analytics, metric) {
    var reference = analytics && analytics.referenceHistory;
    var rows = centralBankReferenceMetricPoints(analytics, metric.key).slice(-15);
    if (!rows.length) return '<div class="omega-v2-central-bank-reference-empty"><strong>Annual data unavailable</strong></div>';
    var values = rows.map(function (point) { return pickNumber(point.values[metric.key]); });
    var min = Math.min.apply(Math, values), max = Math.max.apply(Math, values);
    var range = max - min;
    var padding = range > 0 ? range * 0.12 : Math.max(Math.abs(max) * 0.06, metric.format === 'money' ? 1 : 0.1);
    var low = min - padding, high = max + padding;
    if (low === high) { low -= 1; high += 1; }
    var left = 56, right = 704, top = 18, bottom = 190;
    var points = values.map(function (value, index) {
      var x = rows.length === 1 ? (left + right) / 2 : left + index * (right - left) / (rows.length - 1);
      var y = bottom - ((value - low) / (high - low)) * (bottom - top);
      return {x:x,y:y,value:value,row:rows[index]};
    });
    var bars = points.map(function (point) {
      var slot = (right - left) / Math.max(1, rows.length);
      var width = Math.min(18, Math.max(5, slot * 0.56));
      var height = Math.max(4, bottom - point.y);
      return '<rect x="' + (point.x - width / 2).toFixed(1) + '" y="' + (bottom - height).toFixed(1) +
        '" width="' + width.toFixed(1) + '" height="' + height.toFixed(1) + '" rx="3" fill="' +
        metric.color + '" fill-opacity=".2"><title>' + esc(point.row.year) + ' · ' +
        esc(centralBankCompactNumber(point.value,metric.format)) + '</title></rect>';
    }).join('');
    var path = points.map(function (point,index) { return (index ? 'L' : 'M') + point.x.toFixed(1) + ',' + point.y.toFixed(1); }).join(' ');
    var grid = [0,1,2,3].map(function (step) {
      var y = top + step * (bottom - top) / 3;
      var value = high - step * (high - low) / 3;
      return '<line x1="' + left + '" y1="' + y.toFixed(1) + '" x2="' + right + '" y2="' + y.toFixed(1) + '" stroke="#294055" stroke-width="1" stroke-dasharray="3 5"/>' +
        '<text x="2" y="' + (y + 4).toFixed(1) + '" fill="#91a9bd" font-size="10">' + esc(centralBankCompactNumber(value,metric.format)) + '</text>';
    }).join('');
    var labels = [];
    var count = Math.min(5, rows.length);
    for (var i = 0; i < count; i += 1) {
      var index = count === 1 ? 0 : Math.round(i * (rows.length - 1) / (count - 1));
      if (!labels.some(function (item) { return item.index === index; })) labels.push({index:index,point:points[index]});
    }
    var xLabels = labels.map(function (item) {
      return '<text x="' + item.point.x.toFixed(1) + '" y="218" text-anchor="middle" fill="#9bb1c4" font-size="10">' +
        esc(rows[item.index].year) + '</text>';
    }).join('');
    var markers = points.map(function (point) {
      var evidence = point.row.sources && point.row.sources[metric.key] || {};
      return '<circle cx="' + point.x.toFixed(1) + '" cy="' + point.y.toFixed(1) + '" r="3.2" fill="' + metric.color + '" stroke="#0b1a29" stroke-width="1.5"><title>' +
        esc(point.row.year) + ' · ' + esc(centralBankCompactNumber(point.value,metric.format)) + ' · ' +
        esc(evidence.source || 'WORLD_BANK_WDI_V2_HISTORICAL') + '</title></circle>';
    }).join('');
    var line = points.length > 1 ? '<path d="' + path + '" fill="none" stroke="' + metric.color + '" stroke-width="2.6" stroke-dasharray="6 4" stroke-linecap="round" stroke-linejoin="round"/>' : '';
    return '<svg class="omega-v2-central-bank-reference-svg" viewBox="0 0 720 238" role="img" aria-label="' +
      esc(metric.label + ' annual World Bank reference history') + '">' + grid + bars + line + markers + xLabels + '</svg>' +
      '<div class="omega-v2-central-bank-reference-caption">' + esc(rows.length) + ' valid annual observations · ' +
      esc(rows[0].year) + '–' + esc(rows[rows.length - 1].year) + ' · ' +
      esc(reference.status || 'WORLD_BANK_WDI_V2') + '</div>';
  }
  function centralBankMetricChartMarkup(record, analytics, metricKey) {
    var metric = CENTRAL_BANK_ANALYTIC_METRICS.find(function (row) { return row.key === metricKey; }) || CENTRAL_BANK_ANALYTIC_METRICS[0];
    var history = analytics && Array.isArray(analytics.history) ? analytics.history : [];
    var liveTrend = centralBankMetricTrend(history, metric);
    var referenceRows = centralBankReferenceMetricPoints(analytics, metric.key);
    var annualTrend = centralBankReferenceTrend(analytics, metric);
    var trend = liveTrend.rows.length >= 2 ? liveTrend : (annualTrend.rows.length >= 2 ? annualTrend : liveTrend);
    var displayed = centralBankMetricDisplay(record, analytics, metric);
    var annualLatest = referenceRows.length ? referenceRows[referenceRows.length - 1] : null;
    var latest = annualLatest ? pickNumber(annualLatest.values[metric.key]) : displayed.value;
    var source = annualLatest && annualLatest.sources && annualLatest.sources[metric.key]
      ? annualLatest.sources[metric.key] : displayed.source || {};
    var trendLabel = trend.rows.length >= 2 ? trend.text
      : (referenceRows.length ? 'Annual reference · ' + referenceRows[0].year + '–' + referenceRows[referenceRows.length - 1].year : 'Live trend not started');
    var trendInsight = trend.rows.length >= 2 ? centralBankTrendInsight(metric,trend)
      : (referenceRows.length ? 'Published annual values are shown in the chart.' : 'Annual reference data is not available yet.');
    var previousText = trend.delta === null
      ? (referenceRows.length ? referenceRows.length + ' annual observations' : '—')
      : (trend.delta > 0 ? '+' : trend.delta < 0 ? '−' : '') +
        centralBankCompactNumber(Math.abs(trend.delta), metric.format === 'percent' ? 'number' : metric.format) +
        (metric.format === 'percent' ? ' percentage points' : '');
    var liveRows = centralBankMetricPoints(history, metric.key);
    var hasAnnualData = referenceRows.length > 0;
    var hasLiveData = liveRows.length > 0;
    var chartHeading = hasAnnualData ? 'ANNUAL ECONOMIC HISTORY'
      : hasLiveData ? 'LIVE GAME HISTORY' : latest !== null ? 'CURRENT READING' : 'HISTORY UNAVAILABLE';
    var chartDescription = hasAnnualData ? 'Published annual observations'
      : hasLiveData ? 'Recorded monthly game observations'
      : latest !== null ? 'One available reading · trend history not recorded yet'
      : 'No source-backed observations are available for this indicator.';
    var chartGraphic = hasAnnualData ? centralBankReferenceChartSvg(analytics,metric)
      : hasLiveData ? centralBankChartSvg(history,metric)
      : latest !== null ? centralBankSingleObservationChartSvg(latest,metric,source)
      : '<div class="omega-v2-central-bank-reference-empty"><strong>এই সূচকের জন্য এখনো কোনো তথ্য পাওয়া যায়নি</strong></div>';
    var monthlyMarkup = hasAnnualData && hasLiveData
      ? '<section class="omega-v2-central-bank-live-history"><div><span class="omega-v2-central-bank-overline">LIVE GAME HISTORY</span><h4>Monthly trend</h4></div>' +
        centralBankChartSvg(history,metric) + '</section>' : '';
    return '<section class="omega-v2-central-bank-analytics" data-omega-cb-analytics-panel data-omega-cb-selected="' + esc(metric.key) + '">' +
      '<div class="omega-v2-central-bank-chart-column"><div class="omega-v2-central-bank-chart-heading">' +
        '<div><span class="omega-v2-central-bank-overline">' + chartHeading + '</span><h3>' + esc(metric.label) + '</h3>' +
        '<p>' + chartDescription + '</p></div>' +
        '<strong class="omega-v2-central-bank-chart-latest" style="--cb-accent:' + metric.color + '">' + esc(centralBankCompactNumber(latest,metric.format)) + '</strong></div>' +
        '<div class="omega-v2-central-bank-chart-frame" data-chart-data-state="' + (hasAnnualData || hasLiveData || latest !== null ? 'has-data' : 'empty') + '">' + chartGraphic + '</div>' +
        monthlyMarkup +
      '</div><aside class="omega-v2-central-bank-reading"><span class="omega-v2-central-bank-overline">TREND</span>' +
        '<strong class="omega-v2-central-bank-trend" data-tone="' + esc(trend.rows.length >= 2 ? trend.tone : 'neutral') + '">' + esc(trendLabel) + '</strong>' +
        '<p>' + esc(trendInsight) + '</p>' +
        '<div class="omega-v2-central-bank-reading-row"><span>Latest reading</span><b>' + esc(centralBankCompactNumber(latest,metric.format)) + '</b></div>' +
        '<div class="omega-v2-central-bank-reading-row"><span>' + esc(trend.rows.length >= 2 ? (trend.annual ? 'Year-on-year move' : (trend.periodGap === 1 ? 'Month-on-month move' : 'Change since last record')) : 'Available records') + '</span><b>' + esc(previousText) + '</b></div>' +
        '<div class="omega-v2-central-bank-reading-row"><span>Data source</span><b>' + esc(centralBankSourceLabel(source.source) + (source.year ? ' · ' + source.year : '')) + '</b></div>' +
      '</aside></section>';
  }
  function centralBankSingleObservationChartSvg(value, metric, source) {
    var formatted = centralBankCompactNumber(value,metric.format);
    var y = 105;
    var grid = [28,64,100,136,172].map(function (lineY) {
      return '<line x1="64" y1="' + lineY + '" x2="700" y2="' + lineY + '" stroke="#294055" stroke-width="1" stroke-dasharray="3 5"/>';
    }).join('');
    return '<svg class="omega-v2-central-bank-reference-svg omega-v2-central-bank-single-point" viewBox="0 0 720 238" role="img" aria-label="' +
      esc(metric.label + ' current recorded value: ' + formatted) + '">' + grid +
      '<line x1="64" y1="' + y + '" x2="700" y2="' + y + '" stroke="' + metric.color + '" stroke-opacity=".35" stroke-width="2"/>' +
      '<circle cx="382" cy="' + y + '" r="8" fill="' + metric.color + '" stroke="#f3fbff" stroke-width="2"><title>' +
      esc(formatted + (source && source.year ? ' · ' + source.year : '')) + '</title></circle>' +
      '<text x="382" y="82" text-anchor="middle" fill="' + metric.color + '" font-size="19" font-weight="800">' + esc(formatted) + '</text>' +
      '<text x="382" y="145" text-anchor="middle" fill="#9bb1c4" font-size="11">CURRENT RECORDED VALUE</text></svg>';
  }
  function centralBankChartModalMarkup() {
    return '<div class="omega-v2-central-bank-modal" data-omega-cb-modal hidden aria-hidden="true">' +
      '<div class="omega-v2-central-bank-modal-backdrop" data-omega-cb-modal-backdrop></div>' +
      '<section class="omega-v2-central-bank-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="omega-cb-chart-dialog-title" tabindex="-1">' +
      '<header class="omega-v2-central-bank-modal-header"><div><span class="omega-v2-central-bank-overline">CENTRAL BANK · ECONOMIC HISTORY</span>' +
      '<h2 id="omega-cb-chart-dialog-title" data-omega-cb-modal-title>Economic indicator</h2></div>' +
      '<button type="button" class="omega-v2-central-bank-modal-close" data-omega-cb-modal-close aria-label="Close chart">×</button></header>' +
      '<div class="omega-v2-central-bank-modal-content" data-omega-cb-modal-content></div></section></div>';
  }
  function openCentralBankChartModal(root, record, analytics, metricKey) {
    var modal = root && root.querySelector('[data-omega-cb-modal]');
    if (!modal) return false;
    var metric = CENTRAL_BANK_ANALYTIC_METRICS.find(function (row) { return row.key === metricKey; });
    var content = modal.querySelector('[data-omega-cb-modal-content]');
    var heading = modal.querySelector('[data-omega-cb-modal-title]');
    if (!metric || !content) return false;
    content.innerHTML = centralBankMetricChartMarkup(record,analytics,metric.key);
    if (heading) heading.textContent = metric.label;
    modal.hidden = false;
    modal.setAttribute('aria-hidden','false');
    modal.classList.add('is-open');
    if (g.document && g.document.body && g.document.body.classList)
      g.document.body.classList.add('omega-v2-central-bank-modal-open');
    root.__omegaV2CentralBankModalMetric = metric.key;
    var close = modal.querySelector('[data-omega-cb-modal-close]');
    if (close && typeof close.focus === 'function') close.focus();
    return true;
  }
  function closeCentralBankChartModal(root) {
    var modal = root && root.querySelector('[data-omega-cb-modal]');
    if (!modal) return false;
    modal.hidden = true;
    modal.setAttribute('aria-hidden','true');
    modal.classList.remove('is-open');
    if (g.document && g.document.body && g.document.body.classList)
      g.document.body.classList.remove('omega-v2-central-bank-modal-open');
    if (root.__omegaV2CentralBankModalMetric) delete root.__omegaV2CentralBankModalMetric;
    var selected = root.querySelector('[data-omega-cb-metric][aria-pressed="true"]');
    if (selected && typeof selected.focus === 'function') selected.focus();
    return true;
  }
  function centralBankSignalMarkup(record, key, label, kind) {
    var value = pickNumber(record && record[key]);
    if (value === null) return '<article class="omega-v2-central-bank-signal" data-tone="unknown"><span>' + esc(label) +
      '</span><strong>তথ্য অনুপস্থিত</strong></article>';
    var status = 'Moderate', tone = 'watch', detail = '';
    if (kind === 'inflation') {
      status = value > 15 ? 'Severe' : value > 8 ? 'High' : value > 5 ? 'Watch' : 'Contained';
      tone = value > 15 ? 'critical' : value > 8 ? 'high' : value > 5 ? 'watch' : 'good';
      detail = 'Inflation · ' + value.toFixed(1) + '%';
    } else if (kind === 'growth') {
      status = value < 0 ? 'Contracting' : value < 2 ? 'Weak' : value < 5 ? 'Expanding' : 'Strong';
      tone = value < 0 ? 'critical' : value < 2 ? 'watch' : 'good';
      detail = 'Annual GDP growth · ' + value.toFixed(1) + '%';
    } else if (kind === 'reserves') {
      status = value < 5 ? 'Thin buffer' : value < 10 ? 'Watch' : value < 20 ? 'Adequate' : 'Strong';
      tone = value < 5 ? 'critical' : value < 10 ? 'watch' : 'good';
      detail = 'Reserves / GDP · ' + value.toFixed(1) + '%';
    } else {
      status = value > 100 ? 'Severe burden' : value > 70 ? 'Elevated' : value > 50 ? 'Watch' : 'Contained';
      tone = value > 100 ? 'critical' : value > 70 ? 'high' : value > 50 ? 'watch' : 'good';
      detail = 'Public debt / GDP · ' + value.toFixed(1) + '%';
    }
    return '<article class="omega-v2-central-bank-signal" data-tone="' + tone + '"><span>' + esc(label) +
      '</span><strong>' + esc(status) + '</strong><small>' + esc(detail) + '</small></article>';
  }
  function centralBankDiagnosticTrend(analytics, key) {
    var metric = CENTRAL_BANK_ANALYTIC_METRICS.find(function (row) { return row.key === key; });
    if (!metric) return { direction:'START', rows:[] };
    var history = analytics && Array.isArray(analytics.history) ? analytics.history : [];
    var live = centralBankMetricTrend(history, metric);
    if (live.rows.length >= 2) return live;
    var annual = centralBankReferenceTrend(analytics, metric);
    if (annual.rows.length >= 2) return annual;
    return annual.rows.length ? annual : live;
  }
  function centralBankEconomicDiagnosis(record, analytics) {
    function value(key) { return pickNumber(record && record[key]); }
    function format(key, kind) { return centralBankCompactNumber(value(key), kind || 'number'); }
    function has(key) { return value(key) !== null; }
    function trend(key) { return centralBankDiagnosticTrend(analytics, key); }
    function movement(key, upText, downText, flatText) {
      var item = trend(key);
      if (item.direction === 'UP') return upText;
      if (item.direction === 'DOWN') return downText;
      if (item.direction === 'FLAT') return flatText || 'The latest comparable observations are broadly unchanged.';
      if (item.direction === 'VOLATILE') return 'The indicator has repeatedly reversed direction; the recent path is volatile.';
      return item.rows && item.rows.length ? 'Only one sourced observation is available; a trend is not established yet.' :
        'A comparable time series is not available yet.';
    }
    function comparable(firstKey, secondKey) {
      var a = record && record.metricSources && record.metricSources[firstKey] || {};
      var b = record && record.metricSources && record.metricSources[secondKey] || {};
      var as = String(a.source || '').toUpperCase(), bs = String(b.source || '').toUpperCase();
      if (!as || !bs || as === 'UNAVAILABLE' || bs === 'UNAVAILABLE') return false;
      if (/^OMEGA_LIVE_GAME_STATE(?:_DERIVED)?$/.test(as) && /^OMEGA_LIVE_GAME_STATE(?:_DERIVED)?$/.test(bs)) return true;
      return as === bs && a.year != null && b.year != null && Number(a.year) === Number(b.year);
    }
    function card(title, status, body, tone) {
      return '<article class="omega-v2-central-bank-signal" data-tone="' + tone + '"><span>' + esc(title) +
        '</span><strong>' + esc(status) + '</strong><small>' + esc(body) + '</small></article>';
    }
    var cards = [];

    var inflation = value('inflationPct'), fxRate = value('exchangeRateLocalPerUsd');
    var moneyGrowth = value('moneySupplyGrowthPct');
    if (inflation !== null || fxRate !== null || moneyGrowth !== null) {
      var inflationTrend = trend('inflationPct'), fxTrend = trend('exchangeRateLocalPerUsd');
      var priceTone = 'neutral', priceStatus = 'Baseline observed';
      if (inflationTrend.direction === 'UP' && fxTrend.direction === 'UP') {
        priceTone = 'critical'; priceStatus = 'Inflation and currency pressure rising';
      } else if (inflationTrend.direction === 'VOLATILE' || fxTrend.direction === 'VOLATILE') {
        priceTone = 'watch'; priceStatus = 'Price or currency path volatile';
      } else if (inflationTrend.direction === 'UP' || fxTrend.direction === 'UP') {
        priceTone = 'watch'; priceStatus = 'Price / FX pressure needs attention';
      } else if (inflationTrend.direction === 'DOWN' && (fxTrend.direction === 'DOWN' || fxTrend.direction === 'FLAT')) {
        priceTone = 'good'; priceStatus = 'Price pressure easing';
      } else if (inflationTrend.direction === 'FLAT' && fxTrend.direction === 'FLAT') {
        priceStatus = 'Broadly stable';
      }
      var priceParts = [];
      if (inflation !== null) priceParts.push('Inflation ' + format('inflationPct','percent') + '; ' +
        movement('inflationPct','inflation is accelerating','inflation is easing','inflation is broadly stable'));
      if (fxRate !== null) priceParts.push('1 USD = ' + format('exchangeRateLocalPerUsd','rate') + ' ' +
        String(record.currencyCode || 'local currency') + '; ' +
        movement('exchangeRateLocalPerUsd','the local currency is weakening','the local currency is strengthening','the exchange rate is broadly stable'));
      if (moneyGrowth !== null) priceParts.push('Actual money-supply growth ' + format('moneySupplyGrowthPct','percent'));
      cards.push(card('Prices & currency',priceStatus,priceParts.join('. '),priceTone));
    } else {
      cards.push(card('Prices & currency','তথ্য অনুপস্থিত','Inflation, exchange-rate and realised money-supply observations are not recorded.','unknown'));
    }

    var gdp = value('gdpUsd'), growth = value('gdpGrowthPct'), manufacturing = value('manufacturingPctGdp');
    var investment = value('investmentUsd'), investmentRatio = null;
    if (investment !== null && gdp !== null && gdp > 0 && comparable('investmentUsd','gdpUsd'))
      investmentRatio = investment / gdp * 100;
    if (growth !== null || manufacturing !== null || investmentRatio !== null) {
      var outputStatus = growth === null ? 'Industry baseline available' :
        growth < 0 ? 'Output contracting' : growth > 0 ? 'Output expanding' : 'Growth flat';
      var outputTone = growth === null ? 'neutral' : growth < 0 ? 'critical' : growth > 0 ? 'good' : 'neutral';
      var outputParts = [];
      if (growth !== null) outputParts.push('GDP growth ' + format('gdpGrowthPct','percent') + '; ' +
        movement('gdpGrowthPct','growth momentum is improving','growth momentum is weakening','growth is steady'));
      if (manufacturing !== null) outputParts.push('manufacturing value added ' + format('manufacturingPctGdp','percent') + ' of GDP');
      if (investmentRatio !== null) outputParts.push('gross investment ' + investmentRatio.toFixed(1) + '% of GDP (same-period GDP and investment)');
      else if (investment !== null) outputParts.push('gross investment ' + format('investmentUsd','money') + ' USD; a same-period GDP ratio is not available');
      cards.push(card('GDP & industrial base',outputStatus,outputParts.join('. '),outputTone));
    } else {
      cards.push(card('GDP & industrial base','তথ্য অনুপস্থিত','GDP growth, manufacturing value added and comparable investment data are not recorded.','unknown'));
    }

    var exports = value('exportsUsd'), imports = value('importsUsd'), currentAccount = value('currentAccountUsd');
    var reservesRatio = value('reservesToGdpPct'), reserves = value('reservesUsd');
    var tradeComparable = exports !== null && imports !== null && comparable('exportsUsd','importsUsd');
    var tradeBalance = tradeComparable ? exports - imports : null;
    if (exports !== null || imports !== null || currentAccount !== null) {
      var tradeStatus = currentAccount === null ? 'Trade flows recorded' :
        currentAccount < 0 ? 'Current-account deficit' : currentAccount > 0 ? 'Current-account surplus' : 'Current account balanced';
      var tradeTone = currentAccount === null ? 'neutral' : currentAccount < 0 ? 'watch' : 'good';
      var tradeParts = [];
      if (exports !== null) tradeParts.push('Exports ' + format('exportsUsd','money') + ' USD');
      if (imports !== null) tradeParts.push('imports ' + format('importsUsd','money') + ' USD');
      if (tradeBalance !== null) tradeParts.push('same-period goods-trade balance ' +
        centralBankCompactNumber(tradeBalance,'money') + ' USD');
      if (currentAccount !== null) tradeParts.push('current account ' + format('currentAccountUsd','money') + ' USD');
      cards.push(card('Trade & current account',tradeStatus,tradeParts.join('; '),tradeTone));
    } else {
      cards.push(card('Trade & current account','তথ্য অনুপস্থিত','Exports, imports and current-account observations are not recorded.','unknown'));
    }

    var externalDebt = value('externalDebtUsd'), debtService = value('externalDebtServiceUsd');
    var serviceShare = null;
    if (debtService !== null && exports !== null && exports > 0 && comparable('externalDebtServiceUsd','exportsUsd'))
      serviceShare = debtService / exports * 100;
    if (reservesRatio !== null || reserves !== null || externalDebt !== null || debtService !== null) {
      var externalTone = reservesRatio !== null && reservesRatio < 5 ? 'critical' :
        reservesRatio !== null && reservesRatio < 10 ? 'watch' : 'neutral';
      var externalStatus = reservesRatio === null ? 'External buffer recorded' :
        reservesRatio < 5 ? 'Thin reserve buffer' : reservesRatio < 10 ? 'Reserve buffer under watch' : 'Reserve buffer recorded';
      var externalParts = [];
      if (reservesRatio !== null) externalParts.push('reserves ' + format('reservesToGdpPct','percent') + ' of GDP');
      if (reserves !== null) externalParts.push('reserve stock ' + format('reservesUsd','money') + ' USD');
      if (externalDebt !== null) externalParts.push('external debt ' + format('externalDebtUsd','money') + ' USD');
      if (debtService !== null) externalParts.push('debt service ' + format('externalDebtServiceUsd','money') + ' USD');
      if (serviceShare !== null) externalParts.push('debt service equals ' + serviceShare.toFixed(1) + '% of same-period exports');
      cards.push(card('Reserves & external debt',externalStatus,externalParts.join('; '),externalTone));
    } else {
      cards.push(card('Reserves & external debt','তথ্য অনুপস্থিত','Reserve and external-debt observations are not recorded.','unknown'));
    }

    var debtRatio = value('debtToGdpPct'), fiscal = value('fiscalBalanceToGdpPct');
    if (debtRatio !== null || fiscal !== null) {
      var debtTrend = trend('debtToGdpPct');
      var fiscalTone = debtRatio !== null && debtTrend.direction === 'UP' ? 'watch' :
        fiscal !== null && fiscal < 0 ? 'watch' : 'neutral';
      var fiscalStatus = debtRatio !== null && debtTrend.direction === 'UP' ? 'Debt burden increasing' :
        fiscal !== null && fiscal < 0 ? 'Fiscal deficit recorded' :
        fiscal !== null && fiscal > 0 ? 'Fiscal surplus recorded' : 'Fiscal position recorded';
      var fiscalParts = [];
      if (debtRatio !== null) fiscalParts.push('public debt ' + format('debtToGdpPct','percent') + ' of GDP; ' +
        movement('debtToGdpPct','the debt ratio is rising','the debt ratio is falling','the debt ratio is broadly stable'));
      if (fiscal !== null) fiscalParts.push('fiscal balance ' + format('fiscalBalanceToGdpPct','percent') + ' of GDP');
      cards.push(card('Fiscal & public debt',fiscalStatus,fiscalParts.join('; '),fiscalTone));
    } else {
      cards.push(card('Fiscal & public debt','তথ্য অনুপস্থিত','Debt-to-GDP and fiscal-balance observations are not recorded.','unknown'));
    }

    var fdi = value('fdiNetInflowsUsd'), unemployment = value('unemploymentPct');
    var savings = value('grossSavingsPctGdp'), taxRatio = value('taxRevenuePctGdp');
    if (fdi !== null || unemployment !== null || savings !== null || taxRatio !== null) {
      var jobsTrend = trend('unemploymentPct');
      var labourTone = jobsTrend.direction === 'UP' ? 'watch' :
        unemployment !== null && unemployment > 0 && jobsTrend.direction === 'DOWN' ? 'good' : 'neutral';
      var labourStatus = jobsTrend.direction === 'UP' ? 'Labour-market pressure rising' :
        jobsTrend.direction === 'DOWN' ? 'Labour-market pressure easing' : 'Capital and labour baseline';
      var labourParts = [];
      if (fdi !== null) labourParts.push('net FDI ' + format('fdiNetInflowsUsd','money') + ' USD');
      if (savings !== null) labourParts.push('gross savings ' + format('grossSavingsPctGdp','percent') + ' of GDP');
      if (taxRatio !== null) labourParts.push('tax revenue ' + format('taxRevenuePctGdp','percent') + ' of GDP');
      if (unemployment !== null) labourParts.push('unemployment ' + format('unemploymentPct','percent') + '; ' +
        movement('unemploymentPct','unemployment is increasing','unemployment is declining','unemployment is broadly stable'));
      cards.push(card('Investment & employment',labourStatus,labourParts.join('; '),labourTone));
    } else {
      cards.push(card('Investment & employment','তথ্য অনুপস্থিত','FDI, savings, tax-revenue and unemployment observations are not recorded.','unknown'));
    }

    return '<div class="omega-v2-central-bank-signal-grid omega-v2-central-bank-diagnosis" data-economic-diagnosis>' +
      cards.join('') + '</div>';
  }

  function centralBankOverviewMarkup(country) {
    var banking = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
    var record = banking && typeof banking.getCentralBank === 'function' ? banking.getCentralBank(country,{includeTradeFlows:true}) : null;
    if (!record) {
      return '<div class="omega-v2-empty" role="status">Central Bank data are not ready for this country.</div>';
    }
    var worldBankHistory = g.OmegaWorldBankLending || (g.Omega && g.Omega.WorldBankLending);
    if (worldBankHistory && typeof worldBankHistory.fetchCountryEconomicHistory === 'function') {
      Promise.resolve(worldBankHistory.fetchCountryEconomicHistory(record.countryCode || country, false)).catch(function () {});
    }
    if (banking && typeof banking.captureCentralBankAnalyticsSnapshot === 'function') {
      banking.captureCentralBankAnalyticsSnapshot(record.countryCode || country, 'CENTRAL_BANK_DASHBOARD_VIEWED');
    }
    var analytics = banking && typeof banking.getCentralBankAnalytics === 'function'
      ? banking.getCentralBankAnalytics(record.countryCode || country) : null;
    var history = analytics && Array.isArray(analytics.history) ? analytics.history : [];
    var availableMetrics = CENTRAL_BANK_ANALYTIC_METRICS.filter(function (metric) {
      return centralBankMetricDisplay(record,analytics,metric).value !== null;
    }).length;
    var totalMetrics = CENTRAL_BANK_ANALYTIC_METRICS.length;
    var coverage = totalMetrics ? availableMetrics / totalMetrics : 0;
    var circumference = 150.8;
    var identity = [
      ['Currency', record.currencyCode || 'তথ্য অনুপস্থিত'],
      ['Exchange rate', pickNumber(record.exchangeRateLocalPerUsd) === null ? 'তথ্য অনুপস্থিত' : centralBankCompactNumber(record.exchangeRateLocalPerUsd,'rate') + ' local / USD'],
      ['Monetary authority', record.monetaryPolicyAuthority || 'তথ্য অনুপস্থিত'],
      ['Data status', record.dataStatus || 'তথ্য অনুপস্থিত']
    ];
    return '<section class="omega-v2-central-bank-overview" data-omega-v2-central-bank-overview data-omega-cb-country="' + esc(record.countryCode || country) + '">' +
      '<header class="omega-v2-card-header omega-v2-central-bank-overview-header"><div><span class="omega-v2-central-bank-overline">CENTRAL BANK · ECONOMIC OVERVIEW</span>' +
        '<h2 class="omega-v2-card-title">' + esc(record.countryName || country) + ' Central Bank</h2>' +
        '<p class="omega-v2-card-meta">' + esc(record.countryCode || country) + ' · ' +
        (record.sharedCurrencyPolicy ? 'shared currency policy' : 'national monetary authority') +
        '</p></div><div class="omega-v2-central-bank-coverage" aria-label="' +
        esc(availableMetrics + ' of ' + totalMetrics + ' indicators available') + '"><svg viewBox="0 0 60 60" role="img" aria-label="Indicator data coverage">' +
        '<circle cx="30" cy="30" r="24" fill="none" stroke="#263e53" stroke-width="6"/>' +
        '<circle cx="30" cy="30" r="24" fill="none" stroke="#58c8e8" stroke-width="6" stroke-linecap="round" stroke-dasharray="' +
        (circumference * coverage).toFixed(1) + ' ' + (circumference * (1 - coverage)).toFixed(1) + '" transform="rotate(-90 30 30)"/>' +
        '<text x="30" y="33" text-anchor="middle" fill="#eef7ff" font-size="12" font-weight="800">' + Math.round(coverage * 100) + '%</text></svg>' +
        '<span><b>Data coverage</b><small>' + availableMetrics + ' / ' + totalMetrics + ' indicators</small></span></div></header>' +
      '<div class="omega-v2-central-bank-indicator-intro"><div><strong>Economic indicators</strong></div><div class="omega-v2-central-bank-history-legend"><span><i data-kind="live"></i> Live</span><span><i data-kind="reference"></i> Annual</span></div></div>' +
      '<div class="omega-v2-central-bank-kpis">' + CENTRAL_BANK_ANALYTIC_METRICS.map(function (metric,index) {
        var displayed = centralBankMetricDisplay(record,analytics,metric);
        var value = centralBankCompactNumber(displayed.value,metric.format);
        var trend = centralBankMetricTrend(history,metric);
        if (trend.rows.length < 2) {
          var annualTrend = centralBankReferenceTrend(analytics,metric);
          if (annualTrend.rows.length >= 2) trend = annualTrend;
        }
        var source = displayed.source || {};
        var sourceText = centralBankSourceLabel(source.source);
        var sourceYear = source.year ? ' · ' + source.year : '';
        return '<button type="button" class="omega-v2-central-bank-kpi' + (index === 0 ? ' is-active' : '') +
          '" style="--cb-accent:' + metric.color + '" data-omega-cb-metric="' + esc(metric.key) +
          '" data-omega-cb-country="' + esc(record.countryCode || country) + '" aria-pressed="' + (index === 0 ? 'true' : 'false') + '">' +
          '<span class="omega-v2-central-bank-kpi-top"><span class="omega-v2-central-bank-kpi-label">' + esc(metric.label) +
          '</span><span class="omega-v2-central-bank-kpi-dot"></span></span>' +
          '<strong class="omega-v2-central-bank-kpi-value">' + esc(value) + '</strong>' +
          '<span class="omega-v2-central-bank-kpi-change" data-tone="' + esc(trend.direction === 'UP' ? 'up' : trend.direction === 'DOWN' ? 'down' : trend.direction === 'VOLATILE' ? 'volatile' : 'neutral') + '">' + esc(trend.text) + '</span>' +
          '<span class="omega-v2-central-bank-kpi-bottom">' + centralBankSparklineMarkup(history,metric,analytics,displayed) +
          '<span class="omega-v2-central-bank-kpi-meta"><small>' + esc(sourceText + sourceYear) + '</small></span></span></button>';
      }).join('') + '</div>' +
      '<section class="omega-v2-central-bank-condition"><header><div><span class="omega-v2-central-bank-overline">ECONOMIC STATUS</span>' +
        '<h3>Integrated economic diagnosis</h3><small>Related indicators are compared only when their source periods are comparable.</small></div></header>' +
        centralBankEconomicDiagnosis(record,analytics) + '</section>' +
      '<div class="omega-v2-central-bank-identity-grid">' + identity.map(function (item) {
        return '<article class="omega-v2-central-bank-identity"><span>' + esc(item[0]) +
          '</span><strong>' + esc(item[1]) + '</strong></article>';
      }).join('') + '</div>' +
      centralBankChartModalMarkup() +
      '</section>';
  }

  function taxRevenueMarkup(country) {
    var finance = g.OmegaFinanceMinistry || (g.Omega && g.Omega.FinanceMinistry);
    if (!finance || typeof finance.getFinanceState !== 'function' || typeof finance.getRevenueSnapshot !== 'function') {
      return '<div class="omega-v2-empty" role="status">The authoritative Finance revenue records are not ready. No substitute tax figures were created.</div>';
    }
    var state = finance.getFinanceState(country), snapshot = finance.getRevenueSnapshot(country);
    if (!state || !snapshot) return '<div class="omega-v2-empty" role="status">Tax &amp; Revenue records are unavailable for this country.</div>';
    var player = typeof finance.getPlayerCountry === 'function' ? finance.getPlayerCountry() : null;
    var editable = String(player && (player.countryCode || player.iso3) || '').toUpperCase() === String(country || '').toUpperCase();
    var rate = pickNumber(state.policy && state.policy.taxRatePct);
    function money(value) { return value == null || !Number.isFinite(Number(value)) ? 'N/A' : 'USD ' + Number(value).toLocaleString('en-US', {maximumFractionDigits:0}); }
    var sectors = (Array.isArray(snapshot.industries) ? snapshot.industries : []).map(function (row) {
      return '<tr><td><strong>' + esc(row.name || 'Unclassified sector') + '</strong></td><td>' + esc(money(row.estimatedOutputUsd)) +
        '</td><td>' + esc(money(row.projectedTaxReceiptUsd)) + '</td><td>' + esc(money(row.collectedTaxReceiptsUsd)) + '</td></tr>';
    }).join('') || '<tr><td colspan="4">No sector-level revenue evidence is available.</td></tr>';
    var sources = (Array.isArray(snapshot.rows) ? snapshot.rows : []).map(function (row) {
      return '<tr><td>' + esc(row.name || row.id || 'Revenue source') + '</td><td>' + esc(row.type || 'UNKNOWN') +
        '</td><td>' + esc(money(row.amountUsd)) + '</td></tr>';
    }).join('') || '<tr><td colspan="3">No recorded revenue sources.</td></tr>';
    return '<section class="omega-v2-tax-revenue" data-omega-v2-tax-revenue><div class="omega-v2-grid">' +
      '<article class="omega-v2-card"><div class="omega-v2-card-title">Current tax take</div><div class="omega-v2-card-meta" data-omega-v2-tax-rate-value">' + esc(rate == null ? 'N/A' : rate + '%') + '</div></article>' +
      '<article class="omega-v2-card"><div class="omega-v2-card-title">Recorded tax receipts</div><div class="omega-v2-card-meta">' + esc(money(snapshot.recordedTaxRevenueUsd)) + '</div></article>' +
      '<article class="omega-v2-card"><div class="omega-v2-card-title">Recorded total revenue</div><div class="omega-v2-card-meta">' + esc(money(snapshot.recordedRevenueUsd)) + '</div></article></div>' +
      '<section class="omega-v2-card"><h2 class="omega-v2-card-title">Tax policy</h2><p class="omega-v2-card-meta">Aggregate public-revenue take as a share of in-game GDP; changes accrue through simulation time.</p>' +
      (editable ? '<form data-omega-v2-tax-policy-form><label>Tax take (% of GDP)<input name="value" type="number" min="0" max="60" step="0.1" value="' + esc(rate == null ? '' : rate) + '" required></label><button type="submit" class="omega-v2-button omega-v2-button--primary">Apply tax policy</button><p class="omega-v2-source" data-omega-v2-tax-policy-feedback role="status"></p></form>' :
        '<p class="omega-v2-source">Read-only profile. Tax policy can be changed only for the active player country.</p>') + '</section>' +
      '<section class="omega-v2-card"><h2 class="omega-v2-card-title">Revenue collected by economic sector</h2><div class="omega-v2-table-wrap"><table><thead><tr><th>Sector</th><th>Estimated output</th><th>Projected annual receipts</th><th>Collected this fiscal year</th></tr></thead><tbody>' + sectors + '</tbody></table></div>' +
      '<p class="omega-v2-source">Industry output and annual public-receipt forecasts are game-model estimates. Missing values remain N/A.</p></section>' +
      '<section class="omega-v2-card"><h2 class="omega-v2-card-title">Revenue sources</h2><div class="omega-v2-table-wrap"><table><thead><tr><th>Source</th><th>Evidence type</th><th>Amount</th></tr></thead><tbody>' + sources + '</tbody></table></div></section></section>';
  }

  function render(root, options) {
    options = options || {};
    if (!root) return { ok:false, code:'MINISTRY_DETAIL_ROOT_REQUIRED' };
    var id = String(options.ministryId || '').trim();
    var country = String(options.countryId || g.OmegaMinistryViewCountry || (g.OmegaCabinetUI && g.OmegaCabinetUI.activeCountry) || g.currentActiveCountry || '').trim().toUpperCase();
    var row = getMinistry(id, country);
    var domain = domainRecord(country, id);
    var allowedSections = id === 'trade' ? ['dashboard','reports','settlement','market'] :
      id === 'central_bank' || id === 'treasury_finance' ? ['dashboard','banking'] :
      SECTIONS.filter(function (key) { return key !== 'market' && key !== 'settlement'; });
    var section = allowedSections.indexOf(options.section) >= 0 ? options.section : 'dashboard';
    var marketTab = options.marketTab === 'black-market' ? 'black-market' : options.marketTab === 'transactions' ? 'transactions' : options.marketTab === 'negotiate' ? 'negotiate' : 'commodities';
    var rawRows = scalarRows(domain && domain.record);
    var categories = options.sectionData && Array.isArray(options.sectionData[section]) ? options.sectionData[section] : null;
    var content;
    if (!row) {
      content = '<div class="omega-v2-empty">The selected ID is not present in the current ministry directory. No substitute ministry was created.</div>';
    } else if (id === 'treasury_finance' && section === 'banking') {
      content = '<div class="omega-v2-international-banking-host" data-omega-v2-international-banking-host role="region" aria-label="International Banking">Loading the authoritative international banking workspace…</div>';
    } else if (id === 'treasury_finance') {
      content = '<div class="omega-v2-finance-host" data-omega-v2-finance-host role="region" aria-label="Finance Ministry">Loading the authoritative Finance Ministry dashboard…</div>';
    } else if (id === 'taxes') {
      content = taxRevenueMarkup(country);
    } else if (id === 'central_bank' && section === 'banking') {
      content = '<div class="omega-v2-central-bank-international-host" data-omega-v2-international-banking-host role="region" aria-label="International Banking">Loading the shared International Banking workspace…</div>';
    } else if (id === 'central_bank') {
      content = '<div class="omega-v2-central-bank-host" data-omega-v2-central-bank-summary role="region" aria-label="Central Bank">Loading country Central Bank profile…</div>';
    } else if (id === 'trade' && section === 'dashboard') {
      content = tradeDashboardOverviewMarkup(country);
    } else if (id === 'trade' && section === 'reports') {
      content = tradeReportPlaceholder(country);
    } else if (id === 'trade' && section === 'settlement') {
      content = renderTradeSettlement(country, options.settlementTab);
    } else if (id === 'trade' && section === 'market') {
      content = marketTab === 'black-market'
        ? '<div class="omega-v2-trade-market-host" data-omega-v2-black-market-host aria-label="Black Market"></div>'
        : '<div class="omega-v2-trade-market-host" data-omega-v2-trade-market-host aria-label="Global Commodity Market"></div>';
    } else if (!domain || !domain.record) {
      content = '<div class="omega-v2-empty">No usable country-domain record is registered for this section yet. Use the owning runtime or source coverage report to see which data is missing.</div>';
    } else if (categories) {
      content = '<div class="omega-v2-grid">' + categories.map(function (item) {
        return '<div class="omega-v2-card"><div class="omega-v2-card-title">' + esc(item.label || item.key || 'Recorded field') + '</div><div class="omega-v2-card-meta">' + esc(item.value == null ? 'Not recorded' : item.value) + '</div></div>';
      }).join('') + '</div>';
    } else {
      content = '<div class="omega-v2-card"><div class="omega-v2-card-header"><div><h2 class="omega-v2-card-title">Registered domain record</h2><p class="omega-v2-card-meta">Domain: ' + esc(domain.domain || DOMAIN_BY_MINISTRY[id] || 'Not recorded') + '</p></div><span class="omega-v2-status" data-state="operational">' + esc(domain.authority || 'RECORD AVAILABLE') + '</span></div>' +
        '<p class="omega-v2-card-meta">Source: ' + esc(domain.sourceId || 'Not recorded') + '</p>' +
        (rawRows.length ? '<div class="omega-v2-vehicle-stats">' + rawRows.map(function (item) { return '<div><span>' + esc(item.key) + '</span><strong>' + esc(item.value) + '</strong></div>'; }).join('') + '</div>' : '<p class="omega-v2-card-meta">The registered domain record contains no scalar fields suitable for this overview.</p>') + '</div>';
    }
    root.classList.add('omega-v2-screen');
    var visualRegistry = g.OmegaUIV2MinistryVisualRegistry;
    var visual = visualRegistry && typeof visualRegistry.get === 'function' ? visualRegistry.get(id) : null;
    var visualLogo = visual && safeVisualPath(visual.logo);
    var ministrySvgEmblem = row && g.OmegaUIV2Government && typeof g.OmegaUIV2Government.ministryEmblem === 'function'
      ? g.OmegaUIV2Government.ministryEmblem(row)
      : '';
    var uploadedMinistryLogo = visualLogo
      ? '<img class="omega-v2-ministry-detail-logo" loading="lazy" decoding="async" src="' + esc(visualLogo) + '" alt="' + esc(visual.logoAlt || visual.title || id) + '">'
      : '';
    var emblem = ministrySvgEmblem + uploadedMinistryLogo;
    var activeMinisterName = row && row.ministerName || 'Minister not recorded';
    var portraitSlot = row && g.OmegaUIV2Government && typeof g.OmegaUIV2Government.renderMinisterPortrait === 'function' ? g.OmegaUIV2Government.renderMinisterPortrait(row) : '';
    var visibleSections = allowedSections;
    if (id === 'treasury_finance' && section === 'banking') {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-finance-ministry-page omega-v2-finance-banking-page" data-omega-v2-finance-banking-page="true">' +
        '<header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">TREASURY &amp; FINANCE · INTERNATIONAL LENDING</div>' +
          '<h1 class="omega-v2-title">International Banking</h1><p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · sovereign borrowing, lender decisions, loan contracts and repayments</p></div>' +
          '<button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-back-finance>← Treasury &amp; Finance</button></header>' +
        content +
        '<p class="omega-v2-source">International lending uses the single Government Banking service and the existing Finance Ministry Treasury and public-debt ledger. No duplicate cash or debt authority is created.</p></section>';
    } else if (id === 'treasury_finance') {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-finance-ministry-page" data-omega-v2-finance-ministry-page="true">' +
        '<header class="omega-v2-heading"><div class="omega-v2-ministry-detail-mark">' + emblem +
          '<div><div class="omega-v2-eyebrow">ALL MINISTRIES · PUBLIC FINANCE</div><h1 class="omega-v2-title">Treasury &amp; Finance</h1>' +
          '<p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · national budget, sector revenue, Treasury cashflow and sovereign debt</p></div></div>' +
          '<span class="omega-v2-status" data-state="operational">FINANCE RUNTIME</span></header>' +
        '<div class="omega-v2-card omega-v2-ministry-appointed-minister"><h2 class="omega-v2-card-title">Minister</h2><div class="omega-v2-minister-table-person">' +
          (portraitSlot || '<div class="omega-v2-minister-portrait" data-omega-v2-minister-portrait-slot><span class="omega-v2-minister-portrait-placeholder">MINISTER PORTRAIT</span><small>Image pending</small></div>') +
          '<strong>' + esc(activeMinisterName) + '</strong></div></div>' +
        '<div class="omega-v2-filterbar omega-v2-finance-tabs" role="tablist" aria-label="Treasury and Finance sections">' +
          '<button type="button" class="omega-v2-button ' + (section === 'dashboard' ? 'omega-v2-button--accent' : 'omega-v2-button--quiet') + '" data-omega-v2-ministry-section="dashboard" aria-selected="' + (section === 'dashboard') + '">Finance overview</button>' +
          '<button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-open-international-banking="true">International Banking</button>' +
        '</div>' +
        ministryVisualMarkup(id, row) +
        '<div class="omega-v2-finance-host-shell"><div data-omega-v2-finance-host role="region" aria-label="Finance Ministry">Loading the authoritative Finance Ministry dashboard…</div></div>' +
        '<p class="omega-v2-source">Treasury &amp; Finance owns the budget plan, public-sector cashflow and sovereign debt. International Banking uses this same Treasury authority; Tax &amp; Revenue remains responsible for tax policy.</p></section>';
    } else if (id === 'taxes') {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-tax-revenue-page" data-omega-v2-tax-revenue-page="true">' +
        '<header class="omega-v2-heading"><div class="omega-v2-ministry-detail-mark">' + emblem +
          '<div><div class="omega-v2-eyebrow">ALL MINISTRIES · PUBLIC REVENUE</div><h1 class="omega-v2-title">Tax &amp; Revenue</h1>' +
          '<p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · tax policy, public receipts and sector revenue records</p></div></div>' +
          '<span class="omega-v2-status" data-state="operational">REVENUE AUTHORITY</span></header>' +
        '<div class="omega-v2-card omega-v2-ministry-appointed-minister"><h2 class="omega-v2-card-title">Minister</h2><div class="omega-v2-minister-table-person">' +
          (portraitSlot || '<div class="omega-v2-minister-portrait" data-omega-v2-minister-portrait-slot><span class="omega-v2-minister-portrait-placeholder">MINISTER PORTRAIT</span><small>Image pending</small></div>') +
          '<strong>' + esc(activeMinisterName) + '</strong></div></div>' +
        ministryVisualMarkup(id, row) + content +
        '<p class="omega-v2-source">Tax policy and revenue reporting are managed here. Cash custody and payment ledgers remain with Treasury; Budget allocation remains in Treasury &amp; Finance.</p></section>';
    } else if (id === 'central_bank' && section === 'banking') {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-central-bank-page omega-v2-international-banking-page" data-omega-v2-central-bank-banking-page="true">' +
        '<header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">CENTRAL BANK · INTERNATIONAL CLEARING</div>' +
          '<h1 class="omega-v2-title">International Banking</h1><p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · loan applications, lender decisions, sovereign contracts and repayments</p></div>' +
          '<button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-back-central-bank>← Central Bank</button></header>' +
        content +
        '<p class="omega-v2-source">Banking operations use the single Government Banking ledger. Treasury balances are posted through the existing Finance authority; no duplicate cash or loan ledger is created.</p></section>';
    } else if (id === 'central_bank') {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-central-bank-page" data-omega-v2-central-bank-page="true">' +
        '<header class="omega-v2-heading"><div class="omega-v2-ministry-detail-mark">' + emblem +
          '<div><div class="omega-v2-eyebrow">ALL MINISTRIES · CENTRAL BANKING</div><h1 class="omega-v2-title">Central Bank</h1>' +
          '<p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · monetary authority, currency and reserve policy</p></div></div>' +
          '<div class="omega-v2-central-bank-quick-actions"><span class="omega-v2-status" data-state="operational">MONETARY AUTHORITY</span>' +
          '<button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-open-international-banking="true">International Banking</button></div></header>' +
        '<div class="omega-v2-card omega-v2-ministry-appointed-minister"><h2 class="omega-v2-card-title">Minister / Governor</h2><div class="omega-v2-minister-table-person">' +
          (portraitSlot || '<div class="omega-v2-minister-portrait" data-omega-v2-minister-portrait-slot><span class="omega-v2-minister-portrait-placeholder">MINISTER PORTRAIT</span><small>Image pending</small></div>') +
          '<strong>' + esc(activeMinisterName) + '</strong></div></div>' +
        ministryVisualMarkup(id, row) +
        '<div class="omega-v2-section-title">Country monetary authority</div>' + content +
        '</section>';
    } else if (id === 'trade') {
      var tradePageTitle = section === 'dashboard' ? 'Overview'
        : section === 'reports' ? 'Trade Reports'
        : section === 'settlement' ? 'Trade Settlement'
        : marketTab === 'black-market' ? 'Black Market'
        : marketTab === 'transactions' ? 'Market Transactions'
        : marketTab === 'negotiate' ? 'Bilateral Trade Negotiation' : 'Market Commodities';
      var tradeSubtitle = 'Country ' + esc(country || 'Not recorded') + ' · international markets, completed transactions and bilateral commitments';
      var tradeHeader = '<header class="omega-v2-heading omega-trade-command-heading">' +
        '<div class="omega-v2-ministry-detail-mark">' + emblem +
          '<div><div class="omega-v2-eyebrow">ALL MINISTRIES · TRADE & COMMERCE</div>' +
          '<h1 class="omega-v2-title">Trade & Commerce</h1>' +
          '<p class="omega-v2-subtitle">' + tradeSubtitle + '</p></div></div>' +
        '<span class="omega-v2-status" data-state="' + (domain && domain.record ? 'operational' : 'unknown') + '">' +
          (domain && domain.record ? 'DOMAIN RECORD AVAILABLE' : esc(domain.reason || 'COUNTRY VIEW')) + '</span></header>';
      var ministerCard = '<div class="omega-v2-card omega-v2-ministry-appointed-minister omega-trade-command-minister">' +
        '<h2 class="omega-v2-card-title">Minister</h2><div class="omega-v2-minister-table-person">' +
        (portraitSlot || '<div class="omega-v2-minister-portrait" data-omega-v2-minister-portrait-slot><span class="omega-v2-minister-portrait-placeholder">MINISTER PORTRAIT</span><small>Image pending</small></div>') +
        '<strong>' + esc(activeMinisterName) + '</strong></div></div>';
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail omega-v2-trade-command-page" data-omega-v2-trade-ministry-page="true">' +
        tradeHeader +
        tradeCommandNavigationMarkup(section,marketTab) +
        ministerCard +
        (section === 'dashboard' ? tradeRegistryCompatibilityMarkup() : '') +
        '<div class="omega-v2-section-title omega-trade-command-section-title">' + esc(tradePageTitle) + '</div>' +
        content +
        '<p class="omega-v2-source">Existing Global Trade, Treasury, Transactions and bilateral-agreement records remain authoritative. This navigation changes the view only; it does not duplicate or alter any market, payment or settlement ledger.</p></section>';
    } else {
      root.innerHTML = '<section class="omega-v2-shell omega-v2-ministry-detail">' +
        '<header class="omega-v2-heading"><div class="omega-v2-ministry-detail-mark">' + emblem + '<div><div class="omega-v2-eyebrow">ALL MINISTRIES · ' + esc(id.replace(/[_-]+/g,' ').toUpperCase()) + '</div><h1 class="omega-v2-title">' + esc(row ? row.title : id || 'Ministry') + '</h1><p class="omega-v2-subtitle">Country ' + esc(country || 'Not recorded') + ' · registered ministry profile and source-backed domain record</p></div></div><span class="omega-v2-status" data-state="' + (domain && domain.record ? 'operational' : 'unknown') + '">' + (domain && domain.record ? 'DOMAIN RECORD AVAILABLE' : esc(domain.reason || 'DOMAIN RECORD NOT RECORDED')) + '</span></header>' +
        '<div class="omega-v2-card omega-v2-ministry-appointed-minister"><h2 class="omega-v2-card-title">Minister</h2><div class="omega-v2-minister-table-person">' + (portraitSlot || '<div class="omega-v2-minister-portrait" data-omega-v2-minister-portrait-slot><span class="omega-v2-minister-portrait-placeholder">MINISTER PORTRAIT</span><small>Image pending</small></div>') + '<strong>' + esc(activeMinisterName) + '</strong></div></div>' +
        ministryVisualMarkup(id, row) +
        '<div class="omega-v2-filterbar" role="group" aria-label="Ministry page sections">' + visibleSections.map(function (key) { return '<button type="button" class="omega-v2-button ' + (section === key ? 'omega-v2-button--accent' : 'omega-v2-button--quiet') + '" data-omega-v2-ministry-section="' + key + '" aria-pressed="' + (section === key ? 'true' : 'false') + '">' + esc(SECTION_LABELS[key]) + '</button>'; }).join('') + '</div>' +
        relatedLinks(id, options, section) +
        '<div class="omega-v2-section-title">' + esc(SECTION_LABELS[section]) + '</div>' + content +
        '<p class="omega-v2-source">The current panel is read-only. Procurement, recruitment, resource transfers and project execution must route through an authoritative handler and display a result only after game state confirms it.</p></section>';
    }
    if (!root.__omegaV2CentralBankAnalyticsBound && typeof g.addEventListener === 'function') {
      var refreshCentralBankAnalytics = function (event) {
        var currentOptions = root.__omegaV2MinistryDetailOptions || options || {};
        if (String(currentOptions.ministryId || currentOptions.id || '') !== 'central_bank' ||
            String(currentOptions.section || 'dashboard') === 'banking') return;
        var existingOverview = root.querySelector && root.querySelector('[data-omega-v2-central-bank-overview]');
        if (!existingOverview || !g.document || typeof g.document.createElement !== 'function') return;
        var activeCountry = existingOverview.getAttribute('data-omega-cb-country');
        var selectedButton = existingOverview.querySelector('[data-omega-cb-metric][aria-pressed="true"]');
        var selectedMetric = selectedButton && selectedButton.getAttribute('data-omega-cb-metric') || 'gdpUsd';
        var detail = event && event.detail || {};
        var changed = Array.isArray(detail.updatedCountryCodes) ? detail.updatedCountryCodes
          : [detail.countryCode || detail.countryId || detail.playerCountryCode].filter(Boolean);
        if (changed.length && activeCountry && changed.map(String).map(function (v) { return v.toUpperCase(); }).indexOf(String(activeCountry).toUpperCase()) < 0 &&
            String(event && event.type || '') !== 'OMEGA_SIMULATION_TURN_COMMITTED') return;
        var container = g.document.createElement('div');
        container.innerHTML = centralBankOverviewMarkup(activeCountry);
        var replacementNode = container.firstElementChild;
        if (replacementNode) {
          var metricButtons = replacementNode.querySelectorAll('[data-omega-cb-metric]');
          var selectedFound = false;
          Array.prototype.forEach.call(metricButtons, function (button) {
            var active = button.getAttribute('data-omega-cb-metric') === selectedMetric;
            if (active) selectedFound = true;
            button.classList.toggle('is-active',active);
            button.setAttribute('aria-pressed',active ? 'true' : 'false');
          });
          if (!selectedFound) selectedMetric = 'gdpUsd';
          var analyticsBanking = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
          var analyticsRecord = analyticsBanking && typeof analyticsBanking.getCentralBank === 'function'
            ? analyticsBanking.getCentralBank(activeCountry,{includeTradeFlows:true}) : null;
          var analyticsHistory = analyticsBanking && typeof analyticsBanking.getCentralBankAnalytics === 'function'
            ? analyticsBanking.getCentralBankAnalytics(activeCountry) : null;
          existingOverview.replaceWith(replacementNode);
          if (analyticsRecord) Array.prototype.forEach.call(replacementNode.querySelectorAll('[data-omega-cb-metric]'), function (button) {
            var active = button.getAttribute('data-omega-cb-metric') === selectedMetric;
            button.classList.toggle('is-active',active);
            button.setAttribute('aria-pressed',active ? 'true' : 'false');
          });
          var openMetric = root.__omegaV2CentralBankModalMetric;
          if (openMetric && analyticsRecord) openCentralBankChartModal(root,analyticsRecord,analyticsHistory,openMetric);
        }
      };
      ['OMEGA_SIMULATION_TURN_COMMITTED','OMEGA_FINANCE_STATE_UPDATED',
        'OMEGA_MACRO_STABILITY_STATE_UPDATED','OMEGA_MACRO_STABILITY_TURN_PROCESSED',
        'OMEGA_MONETARY_POLICY_UPDATED','OMEGA_FX_MARKET_UPDATED','OMEGA_WORLD_BANK_LENDING_UPDATED',
        'OMEGA_WORLD_BANK_HISTORICAL_DATA_UPDATED'].forEach(function (eventName) {
          g.addEventListener(eventName,refreshCentralBankAnalytics);
        });
      root.__omegaV2CentralBankAnalyticsBound = true;
    }
    if (!root.__omegaV2MinistryDetailBound && typeof root.addEventListener === 'function') {
      root.addEventListener('click', function (event) {
        var target = event && event.target;
        if (!target || typeof target.closest !== 'function') return;
        var analyticsTrigger = target.closest('[data-omega-cb-metric]');
        if (analyticsTrigger && root.contains(analyticsTrigger)) {
          var analyticsBanking = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
          var analyticsCountry = analyticsTrigger.getAttribute('data-omega-cb-country') ||
            (root.querySelector('[data-omega-v2-central-bank-overview]') || {}).getAttribute('data-omega-cb-country');
          var analyticsKey = analyticsTrigger.getAttribute('data-omega-cb-metric');
          var analyticsRecord = analyticsBanking && typeof analyticsBanking.getCentralBank === 'function'
            ? analyticsBanking.getCentralBank(analyticsCountry) : null;
          var analyticsHistory = analyticsBanking && typeof analyticsBanking.getCentralBankAnalytics === 'function'
            ? analyticsBanking.getCentralBankAnalytics(analyticsCountry) : null;
          Array.prototype.forEach.call(root.querySelectorAll('[data-omega-cb-metric]'), function (button) {
            var active = button === analyticsTrigger;
            button.classList.toggle('is-active',active);
            button.setAttribute('aria-pressed',active ? 'true' : 'false');
          });
          if (analyticsRecord) openCentralBankChartModal(root,analyticsRecord,analyticsHistory,analyticsKey);
          return;
        }
        var closeChart = target.closest('[data-omega-cb-modal-close]');
        if (closeChart && root.contains(closeChart)) {
          closeCentralBankChartModal(root);
          return;
        }
        var chartBackdrop = target.closest('[data-omega-cb-modal-backdrop]');
        if (chartBackdrop && root.contains(chartBackdrop)) {
          closeCentralBankChartModal(root);
          return;
        }
        var internationalBankShortcut = target.closest('[data-omega-v2-open-international-banking]');
        if (internationalBankShortcut && root.contains(internationalBankShortcut) && !internationalBankShortcut.disabled) {
          var shortcutOptions = root.__omegaV2MinistryDetailOptions || {};
          if (typeof shortcutOptions.onOpenInternationalBanking === 'function') shortcutOptions.onOpenInternationalBanking();
          else scheduleRender(root, Object.assign({}, shortcutOptions, { ministryId:'treasury_finance', section:'banking' }), 'Opening International Banking in Treasury & Finance');
          return;
        }
        var backToFinance = target.closest('[data-omega-v2-back-finance]');
        if (backToFinance && root.contains(backToFinance)) {
          var financeBankingOptions = root.__omegaV2MinistryDetailOptions || {};
          if (typeof financeBankingOptions.onOpenFinanceDashboard === 'function') financeBankingOptions.onOpenFinanceDashboard();
          else scheduleRender(root, Object.assign({}, financeBankingOptions, { ministryId:'treasury_finance', section:'dashboard' }), 'Returning to Treasury & Finance');
          return;
        }
        var backToCentralBank = target.closest('[data-omega-v2-back-central-bank]');
        if (backToCentralBank && root.contains(backToCentralBank)) {
          var bankingOptions = root.__omegaV2MinistryDetailOptions || {};
          if (typeof bankingOptions.onOpenCentralBank === 'function') bankingOptions.onOpenCentralBank();
          else scheduleRender(root, Object.assign({}, bankingOptions, { section:'dashboard' }), 'Returning to Central Bank');
          return;
        }
        var tab = target.closest('[data-omega-v2-ministry-section]');
        if (tab && root.contains(tab)) {
          var current = root.__omegaV2MinistryDetailOptions || {};
          var nextSection = tab.getAttribute('data-omega-v2-ministry-section');
          var nextMarketTab = tab.getAttribute('data-omega-v2-trade-market-tab');
          scheduleRender(root, Object.assign({}, current, {
            section:nextSection,
            marketTab:nextMarketTab === 'black-market' || nextMarketTab === 'transactions' || nextMarketTab === 'negotiate' ? nextMarketTab : (nextSection === 'market' ? 'commodities' : current.marketTab),
            settlementTab:nextSection === 'settlement' ? 'imports' : current.settlementTab
          }));
          return;
        }
        var settlementTabButton = target.closest('[data-omega-v2-trade-settlement-tab]');
        if (settlementTabButton && root.contains(settlementTabButton)) {
          var settlementOptions = root.__omegaV2MinistryDetailOptions || {};
          scheduleRender(root, Object.assign({}, settlementOptions, { section:'settlement', settlementTab:settlementTabButton.getAttribute('data-omega-v2-trade-settlement-tab') }), 'Opening ' + (settlementTabButton.getAttribute('data-omega-v2-trade-settlement-tab') === 'exports' ? 'Export' : 'Import') + ' agreements');
          return;
        }
        var marketTabButton = target.closest('[data-omega-v2-trade-market-tab]');
        if (marketTabButton && root.contains(marketTabButton)) {
          var marketOptions = root.__omegaV2MinistryDetailOptions || {};
          scheduleRender(root, Object.assign({}, marketOptions, { section:'market', marketTab:marketTabButton.getAttribute('data-omega-v2-trade-market-tab') }), 'Opening ' + (marketTabButton.getAttribute('data-omega-v2-trade-market-tab') === 'black-market' ? 'Black Market' : marketTabButton.getAttribute('data-omega-v2-trade-market-tab') === 'transactions' ? 'Market Transactions' : marketTabButton.getAttribute('data-omega-v2-trade-market-tab') === 'negotiate' ? 'Bilateral Trade Negotiation' : 'Market Commodities'));
          return;
        }
        var route = target.closest('[data-omega-v2-detail-navigate]');
        if (route && root.contains(route) && !route.disabled) {
          var opts = root.__omegaV2MinistryDetailOptions || {};
          if (typeof opts.onNavigate === 'function') opts.onNavigate(route.getAttribute('data-omega-v2-detail-navigate'));
        }
      });
      root.addEventListener('submit', function (event) {
        var form = event && event.target;
        if (!form || typeof form.closest !== 'function' || !form.closest('[data-omega-v2-tax-policy-form]')) return;
        if (event.preventDefault) event.preventDefault();
        var current = root.__omegaV2MinistryDetailOptions || {};
        var finance = g.OmegaFinanceMinistry || (g.Omega && g.Omega.FinanceMinistry);
        var input = form.querySelector && form.querySelector('[name="value"]');
        var output = form.querySelector && form.querySelector('[data-omega-v2-tax-policy-feedback]');
        var value = pickNumber(input && input.value);
        var result = finance && typeof finance.applyAction === 'function' && value !== null
          ? finance.applyAction({ type:'set-tax-rate', countryId:current.countryId, value:value })
          : { ok:false, code:'TAX_REVENUE_RUNTIME_UNAVAILABLE', message:'Tax policy could not be updated because the authoritative Finance runtime is unavailable.' };
        if (output) output.textContent = result && result.message || result && result.code || 'Tax policy update failed.';
        if (result && result.ok) {
          var valueNode = root.querySelector && root.querySelector('[data-omega-v2-tax-rate-value]');
          if (valueNode) valueNode.textContent = String(value) + '%';
        }
      });
      root.addEventListener('keydown', function (event) {
        if (!event || event.key !== 'Escape' || !root.__omegaV2CentralBankModalMetric) return;
        closeCentralBankChartModal(root);
      });
      root.__omegaV2MinistryDetailBound = true;
    }
    root.__omegaV2MinistryDetailOptions = options;
    var financeMountScheduled = false;
    if (id === 'treasury_finance' && section !== 'banking') {
      var financeApi = g.OmegaFinanceMinistry || (g.Omega && g.Omega.FinanceMinistry);
      var financeHost = typeof root.querySelector === 'function' ? root.querySelector('[data-omega-v2-finance-host]') : null;
      var financeRequestId = (Number(root.__omegaV2FinanceRequestId) || 0) + 1;
      root.__omegaV2FinanceRequestId = financeRequestId;
      if (financeHost && financeApi && typeof financeApi.renderToHost === 'function') {
        financeMountScheduled = true;
        Promise.resolve(financeApi.renderToHost(financeHost, country)).then(function (result) {
          if (root.__omegaV2FinanceRequestId !== financeRequestId ||
              (typeof root.contains === 'function' && !root.contains(financeHost))) return;
          if (!result || result.ok !== true) {
            financeHost.textContent = 'Finance Ministry could not be opened: ' + String(result && (result.message || result.code) || 'RUNTIME_UNAVAILABLE');
            return;
          }
          financeHost.setAttribute && financeHost.setAttribute('data-finance-mount-status', 'ready');
        }).catch(function (error) {
          if (root.__omegaV2FinanceRequestId === financeRequestId && financeHost) {
            financeHost.textContent = 'Finance Ministry could not be opened: ' + String(error && error.message || error || 'RUNTIME_UNAVAILABLE');
          }
        });
      } else if (financeHost) {
        financeHost.textContent = 'The authoritative Finance Ministry runtime is unavailable. No substitute dashboard was created.';
      }
    }
    var centralBankMounted = false;
    var centralBankMountScheduled = false;
    var internationalBankingMounted = false;
    var financeBankingView = id === 'treasury_finance' && section === 'banking';
    if (id === 'central_bank' || financeBankingView) {
      var banking = g.OmegaGovernmentBanking || (g.Omega && g.Omega.GovernmentBanking);
      var isBankingView = section === 'banking';
      var bankHost = typeof root.querySelector === 'function'
        ? root.querySelector(isBankingView ? '[data-omega-v2-international-banking-host]' : '[data-omega-v2-central-bank-summary]')
        : null;
      var bankRequestId = (Number(root.__omegaV2CentralBankRequestId) || 0) + 1;
      root.__omegaV2CentralBankRequestId = bankRequestId;
      if (isBankingView && bankHost && banking && typeof banking.renderInternationalBankingPanel === 'function') {
        centralBankMountScheduled = true;
        Promise.resolve(banking.renderInternationalBankingPanel(bankHost)).then(function (result) {
          if (root.__omegaV2CentralBankRequestId !== bankRequestId ||
              (typeof root.contains === 'function' && !root.contains(bankHost))) return;
          if (!result || result.ok !== true) {
            bankHost.textContent = 'International Banking could not load: ' + String(result && (result.message || result.code) || 'RUNTIME_UNAVAILABLE');
            return;
          }
          bankHost.setAttribute && bankHost.setAttribute('data-mount-status', 'ready');
          internationalBankingMounted = true;
        }).catch(function (error) {
          if (root.__omegaV2CentralBankRequestId === bankRequestId && bankHost) {
            bankHost.textContent = 'International Banking could not load: ' + String(error && error.message || error || 'RUNTIME_UNAVAILABLE');
          }
        });
      } else if (!isBankingView && bankHost && banking && typeof banking.init === 'function') {
        centralBankMountScheduled = true;
        Promise.resolve(banking.init()).then(function () {
          if (root.__omegaV2CentralBankRequestId !== bankRequestId ||
              (typeof root.contains === 'function' && !root.contains(bankHost))) return;
          bankHost.innerHTML = centralBankOverviewMarkup(country);
          centralBankMounted = true;
        }).catch(function (error) {
          if (root.__omegaV2CentralBankRequestId === bankRequestId && bankHost) {
            bankHost.textContent = 'Central Bank could not load: ' + String(error && error.message || error || 'RUNTIME_UNAVAILABLE');
          }
        });
      } else if (bankHost) {
        bankHost.textContent = 'Government Banking Runtime is unavailable. No substitute banking data were created.';
      }
    }
    var tradeReportMounted = false;
    if (id === 'trade' && section === 'reports') {
      bindTradeReportRefresh(root);
      hydrateTradeReport(root,country).catch(function (error) {
        var reportBody = typeof root.querySelector === 'function' ? root.querySelector('[data-omega-trade-report-body]') : null;
        if (reportBody) reportBody.textContent = 'Trade report could not load: ' + String(error && error.message || error || 'REPORT_UNAVAILABLE');
      });
      tradeReportMounted = true;
    }
    var marketMounted = false;
    if (id === 'trade' && section === 'market') {
      if (marketTab === 'black-market') {
        var blackHost = typeof root.querySelector === 'function' ? root.querySelector('[data-omega-v2-black-market-host]') : null;
        var blackUI = g.OmegaBlackMarketUI || (g.Omega && g.Omega.BlackMarketUI);
        if (blackHost && blackUI && typeof blackUI.render === 'function') {
          var blackResult = blackUI.render(blackHost, country); marketMounted = !!(blackResult && blackResult.ok !== false);
          if (!marketMounted) blackHost.textContent = 'Black Market is unavailable until its runtime dependencies are ready.';
        } else if (blackHost) blackHost.textContent = 'Black Market runtime is unavailable in this session.';
      } else {
        var marketHost = typeof root.querySelector === 'function' ? root.querySelector('[data-omega-v2-trade-market-host]') : null;
        var marketUI = g.OmegaResourceCommandCenterUI || (g.Omega && g.Omega.ResourceCommandCenterUI);
        if (marketHost && marketUI && typeof marketUI.renderMarketDashboard === 'function') {
          var mountResult = marketUI.renderMarketDashboard(marketHost, country, {
            initialView:marketTab === 'transactions' ? 'transactions' : marketTab === 'negotiate' ? 'negotiate' : 'intentions',
            onRegisterCleanup:options.onRegisterCleanup,
            onClose:function () {
              var current = root.__omegaV2MinistryDetailOptions || options;
              scheduleRender(root, Object.assign({}, current, { section:'dashboard' }), 'Returning to Trade & Commerce');
            }
          });
          marketMounted = !!(mountResult && mountResult.ok !== false);
          if (!marketMounted) marketHost.textContent = 'The Global Commodity Market could not be mounted. The market runtime and settlement records remain unchanged.';
        } else if (marketHost) marketHost.textContent = 'The Global Commodity Market UI is unavailable in this session.';
      }
    }
    return { ok:true, ministryId:id, countryId:country || null, section:section,
      domainRecordAvailable:!!(domain && domain.record), centralBankMountScheduled:centralBankMountScheduled,
      centralBankMounted:centralBankMounted, internationalBankingMounted:internationalBankingMounted, marketMounted:marketMounted,
      tradeReportMounted:tradeReportMounted };
  }
  g.OmegaUIV2MinistryDetail = Object.freeze({ version:'2.1.0', render:render, getMinistry:getMinistry, getDomainRecord:domainRecord,
    buildTradeSettlementModel:buildTradeSettlementModel, buildTradeReportModel:buildTradeReportModel });
})(typeof window !== 'undefined' ? window : globalThis);
