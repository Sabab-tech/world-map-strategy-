/* OMEGA UI v2 host shell.
 * Mount explicitly into a supplied root; it never replaces the production app on its own.
 */
(function (g) {
  'use strict';

  var ROUTES = ['map', 'overview', 'government', 'economy', 'more', 'industry', 'reports', 'religion', 'autonomous-development'];
  var activeRoot = null;
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]; }); }
  function canonicalCountry(value) {
    var raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    var runtime = g.OmegaCountryRuntimeData || (g.Omega && g.Omega.CountryRuntimeData);
    var profile = null;
    try { if (runtime && typeof runtime.resolveCountry === 'function') profile = runtime.resolveCountry(raw); } catch (_) {}
    var identity = profile && (profile.identity || profile.country || profile);
    var code = String(profile && (profile.iso3 || profile.alpha3 || profile.cca3 || profile.countryIso3) ||
      identity && (identity.iso3 || identity.alpha3 || identity.cca3 || identity.countryIso3) || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : raw.toUpperCase();
  }
  function currentCountry() {
    var candidates = [g.OmegaMinistryViewCountry, g.OmegaCabinetUI && g.OmegaCabinetUI.activeCountry,
      g.CountryIOS && g.CountryIOS.activeCountry, g.Game && (g.Game.currentActiveCountry || g.Game.selectedCountryId),
      g.currentActiveCountry, g.playerCountryId, g.playerCountry];
    for (var i = 0; i < candidates.length; i += 1) if (candidates[i] != null && String(candidates[i]).trim()) return canonicalCountry(candidates[i]);
    return '';
  }
  function stateFor(root) { return root && root.__omegaUIV2State; }
  function getActiveContext(root) {
    var state = stateFor(root || activeRoot);
    if (!state) return null;
    return {
      route:state.route || 'map',
      ministryId:state.ministryId || null,
      countryId:state.countryId || null,
      section:state.section || 'dashboard',
      governmentView:state.governmentView || 'executive-ministry'
    };
  }
  function publishViewContext(root) {
    var context = getActiveContext(root);
    if (typeof g.dispatchEvent !== 'function' || typeof g.CustomEvent !== 'function') return;
    try { g.dispatchEvent(new g.CustomEvent('OMEGA_MINISTRY_VIEW_CHANGED', { detail:context || { route:'map', ministryId:null, countryId:null } })); } catch (_) {}
  }
  function rotateScreenWork(state) {
    if (!state) return null;
    var previous = state.screenAbortController;
    if (previous && typeof previous.abort === 'function') {
      try { previous.abort(); } catch (_) {}
    }
    state.screenWorkGeneration = (Number(state.screenWorkGeneration) || 0) + 1;
    state.screenAbortController = typeof g.AbortController === 'function' ? new g.AbortController() : null;
    return state.screenAbortController;
  }
  function registerScreenCleanup(state, callback) {
    if (!state || typeof callback !== 'function') return function () {};
    if (!Array.isArray(state.screenCleanupHandlers)) state.screenCleanupHandlers = [];
    var handlers = state.screenCleanupHandlers;
    if (handlers.indexOf(callback) < 0) handlers.push(callback);
    var active = true;
    return function () {
      if (!active) return;
      active = false;
      var index = handlers.indexOf(callback);
      if (index >= 0) handlers.splice(index, 1);
    };
  }
  function screenWorkContext(state) {
    var controller = state && state.screenAbortController;
    var generation = Number(state && state.screenWorkGeneration) || 0;
    return {
      screenSignal:controller ? controller.signal : null,
      screenWorkGeneration:generation,
      onRegisterCleanup:function (callback) { return registerScreenCleanup(state, callback); },
      isScreenWorkCurrent:function () {
        return !!state && stateFor(state.root) === state &&
          state.screenWorkGeneration === generation &&
          !(controller && controller.signal && controller.signal.aborted);
      }
    };
  }
  function photoCount() {
    var lib = g.OmegaUIPhotoAssets;
    try { return lib && typeof lib.list === 'function' ? lib.list().length : null; } catch (_) { return null; }
  }
  function navButton(id, label, active) {
    var selected = active === id || (id === 'more' && ['industry','reports','religion','autonomous-development','home-affairs','resources','ministry-detail','mine-detail'].indexOf(active) >= 0);
    return '<button type="button" class="omega-v2-nav-button' + (selected ? ' is-active' : '') + '" data-omega-v2-global-nav="' + esc(id) + '" aria-current="' + (selected ? 'page' : 'false') + '">' + esc(label) + '</button>';
  }
  function jumpMenuMarkup(activeRoute) {
    var nav = g.OmegaUIV2Navigation || {};
    var registry = g.OmegaUIV2MinistryVisualRegistry;
    // Route chrome rebuilds on every navigation. Use the cheap visual registry here;
    // authoritative ministry rows are loaded by the destination screen when needed.
    var ids = Array.isArray(nav.ministryIds) ? nav.ministryIds : (registry && Array.isArray(registry.ids) ? registry.ids : []);
    var globalRoutes = [
      ['map','World map'],['overview','Country overview'],['government','Government'],
      ['economy','Economy & finance'],['banking','International Banking'],['industry','Factories & industry'],['reports','Reports'],
      ['more','More modules'],['religion','Religion & ideology'],['autonomous-development','Autonomous Trade Command']
    ];
    return '<details class="omega-v2-route-switcher"><summary aria-label="Jump to any screen or ministry">Jump anywhere ▾</summary>' +
      '<div class="omega-v2-route-menu"><section><h2>MAIN SCREENS</h2><div class="omega-v2-route-menu-grid">' +
      globalRoutes.map(function (item) {
        return '<button type="button" class="omega-v2-route-link' + (activeRoute === item[0] ? ' is-current' : '') +
          '" data-omega-v2-jump-route="' + esc(item[0]) + '">' + esc(item[1]) + '</button>';
      }).join('') + '</div></section><section><h2>ALL 18 MINISTRIES</h2><div class="omega-v2-route-menu-grid">' +
      ids.map(function (id) {
        var visual = registry && typeof registry.get === 'function' ? registry.get(id) : null;
        var label = (visual && visual.title) || id.replace(/[_-]+/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
        return '<button type="button" class="omega-v2-route-link" data-omega-v2-jump-ministry="' + esc(id) + '">' + esc(label) + '</button>';
      }).join('') + '</div></section></div></details>';
  }
  function ministryOptions(root) {
    var state = stateFor(root);
    return Object.assign(screenWorkContext(state), {
      countryId: state.countryId,
      view: state.governmentView,
      onOpenMinistry: function (id) { return openMinistry(root, id, true); },
      onOpenDomain: function (domain) { return openDomain(root, domain, true); },
      onNavigate: function (destination) { return navigate(root, destination, true); },
      onScheduleRender: function (callback, label, screenRoot) { return scheduleScreenRefresh(root, callback, label, screenRoot); },
      onViewChange: function (view) {
        state.governmentView = view === 'all-ministries' ? 'all-ministries' : 'executive-ministry';
      },
      onCountryChange: function (countryId) {
        state.countryId = String(countryId || '').trim().toUpperCase();
        g.OmegaMinistryViewCountry = state.countryId;
      }
    });
  }
  function historySnapshot(state) {
    return { route:state.route, ministryId:state.ministryId, section:state.section,
      marketTab:state.marketTab || 'commodities', resourceSiteId:state.resourceSiteId,
      governmentView:state.governmentView };
  }
  function routeName(id) {
    var value = String(id || '');
    if (value === 'cabinet_council') return 'government';
    if (value === 'production') return 'industry';
    if (value === 'energy_mining') return 'resources';
    if (value === 'interior_security') return 'home-affairs';
    return 'ministry-detail';
  }
  function refreshAfterStateChange(root, deferRender) {
    publishViewContext(root);
    return deferRender ? scheduleNavigationRender(root) : render(root);
  }
  function openMinistry(root, id, deferRender) {
    var state = stateFor(root);
    id = String(id || '').trim();
    if (!id) return false;
    if (id === 'cabinet_council') {
      if (state.route !== 'government' || state.governmentView !== 'executive-ministry') state.history.push(historySnapshot(state));
      state.route = 'government';
      state.ministryId = null;
      state.section = 'dashboard';
      state.resourceSiteId = null;
      state.governmentView = 'executive-ministry';
      refreshAfterStateChange(root, deferRender);
      return true;
    }
    var next = routeName(id);
    if (state.route === next && state.ministryId === id && state.section === 'dashboard') return true;
    state.history.push(historySnapshot(state));
    state.ministryId = id;
    state.section = 'dashboard';
    state.marketTab = 'commodities';
    state.resourceSiteId = null;
    state.route = next;
    if (next === 'government') state.governmentView = 'executive-ministry';
    refreshAfterStateChange(root, deferRender);
    return true;
  }
  function openInternationalBanking(root, deferRender) {
    var state = stateFor(root);
    if (!state) return false;
    if (state.route === 'ministry-detail' && state.ministryId === 'treasury_finance' && state.section === 'banking') return true;
    state.history.push(historySnapshot(state));
    state.route = 'ministry-detail';
    state.ministryId = 'treasury_finance';
    state.section = 'banking';
    state.marketTab = 'commodities';
    state.resourceSiteId = null;
    refreshAfterStateChange(root, deferRender);
    return true;
  }
  function openFinanceDashboard(root, deferRender) {
    var state = stateFor(root);
    if (!state) return false;
    if (state.route !== 'ministry-detail' || state.ministryId !== 'treasury_finance') {
      state.history.push(historySnapshot(state));
      state.route = 'ministry-detail';
      state.ministryId = 'treasury_finance';
    }
    state.section = 'dashboard';
    state.marketTab = 'commodities';
    state.resourceSiteId = null;
    refreshAfterStateChange(root, deferRender);
    return true;
  }
  function openCentralBankDashboard(root, deferRender) {
    var state = stateFor(root);
    if (!state) return false;
    if (state.route !== 'ministry-detail' || state.ministryId !== 'central_bank') {
      state.history.push(historySnapshot(state));
      state.route = 'ministry-detail';
      state.ministryId = 'central_bank';
    }
    var previous = state.history[state.history.length - 1];
    if (previous && previous.route === 'ministry-detail' &&
        previous.ministryId === 'central_bank' && (previous.section || 'dashboard') === 'dashboard') {
      state.history.pop();
    }
    state.section = 'dashboard';
    state.marketTab = 'commodities';
    state.resourceSiteId = null;
    refreshAfterStateChange(root, deferRender);
    return true;
  }
  function openDomain(root, domain, deferRender) {
    if (domain === 'country-overview' || domain === 'executive-ministry') return navigate(root, 'government', deferRender);
    if (domain === 'resources-mining' || domain === 'energy_mining') return openMinistry(root, 'energy_mining', deferRender);
    if (domain === 'industry-production' || domain === 'production') return openMinistry(root, 'production', deferRender);
    if (domain === 'security-police' || domain === 'interior_security') return openMinistry(root, 'interior_security', deferRender);
    if (domain === 'diplomacy') return openMinistry(root, 'foreign_affairs', deferRender);
    if (domain === 'society-culture' || domain === 'health_welfare') return openMinistry(root, 'health_welfare', deferRender);
    if (domain === 'economy-finance' || domain === 'treasury_finance') return navigate(root, 'economy', deferRender);
    if (domain === 'mega-projects' || domain === 'mega_projects') return openMinistry(root, 'mega_projects', deferRender);
    return false;
  }
  function navigate(root, route, deferRender) {
    var state = stateFor(root);
    if (!state) return false;
    route = String(route || '').trim();
    if (!route) return false;
    if (route === 'world') route = 'map';
    if (route === 'banking') return openInternationalBanking(root, deferRender);
    if (route === 'map' && state.options && typeof state.options.onBackToMap === 'function') {
      return exitToMap(root, deferRender);
    }
    if (route === 'executive-ministry') return openMinistry(root, 'cabinet_council', deferRender);
    if (route === 'all-ministries' || route === 'ministry-directory') {
      if (state.route !== 'government' || state.governmentView !== 'all-ministries') state.history.push(historySnapshot(state));
      state.route = 'government';
      state.ministryId = null;
      state.section = 'dashboard';
      state.governmentView = 'all-ministries';
      refreshAfterStateChange(root, deferRender);
      return true;
    }
    var ministryIds = g.OmegaUIV2Navigation && g.OmegaUIV2Navigation.ministryIds;
    if (Array.isArray(ministryIds) && ministryIds.indexOf(route) >= 0) return openMinistry(root, route, deferRender);
    if (ROUTES.indexOf(route) >= 0 || route === 'home-affairs' || route === 'resources' ||
        route === 'ministry-detail' || route === 'mine-detail') {
      if (state.route === route && !(route === 'government' && state.governmentView !== 'executive-ministry')) return true;
      state.history.push(historySnapshot(state));
      state.route = route;
      state.ministryId = null;
      state.section = 'dashboard';
      state.resourceSiteId = null;
      if (route === 'government') state.governmentView = 'executive-ministry';
      refreshAfterStateChange(root, deferRender);
      return true;
    }
    return false;
  }
  function prepareBackToMap(state) {
    var prepare = state && state.options && state.options.onPrepareBackToMap;
    if (typeof prepare === 'function') {
      try { prepare(); } catch (_) {
        // Keep the world-map exit path available even if optional transition preparation fails.
      }
    }
  }
  function back(root, deferRender) {
    var state = stateFor(root);
    var previous = state.history.pop();
    if (!previous) {
      if (typeof state.options.onBackToMap === 'function') {
        if (deferRender) {
          prepareBackToMap(state);
          return scheduleDeferredTransition(root, 'Returning to the world map', function () {
            return state.options.onBackToMap();
          }, true);
        }
        return state.options.onBackToMap();
      }
      state.route = 'map';
      state.ministryId = null;
      state.section = 'dashboard';
      return refreshAfterStateChange(root, deferRender) || true;
    }
    state.route = previous.route || 'map';
    state.ministryId = previous.ministryId || null;
    state.section = previous.section || 'dashboard';
    state.marketTab = previous.marketTab === 'black-market' || previous.marketTab === 'transactions' ? previous.marketTab : 'commodities';
    state.resourceSiteId = previous.resourceSiteId || null;
    state.governmentView = previous.governmentView === 'all-ministries' ? 'all-ministries' : 'executive-ministry';
    refreshAfterStateChange(root, deferRender);
    return true;
  }
  function exitToMap(root, deferAction) {
    var state = stateFor(root);
    if (!state) return false;
    state.history.length = 0;
    state.route = 'map';
    state.ministryId = null;
    state.section = 'dashboard';
    state.resourceSiteId = null;
    state.governmentView = 'executive-ministry';
    if (state.options && typeof state.options.onBackToMap === 'function') {
      if (deferAction) {
        prepareBackToMap(state);
        scheduleDeferredTransition(root, 'Returning to the world map', function () {
          return state.options.onBackToMap();
        }, true);
        return true;
      }
      state.options.onBackToMap();
      return true;
    }
    refreshAfterStateChange(root, deferAction);
    return true;
  }
  function safeLocalAssetPath(value) {
    var path = String(value || '');
    return /^assets\/[A-Za-z0-9_ .()\/-]+\.(?:webp|png|jpe?g|svg)$/i.test(path) && path.indexOf('..') < 0 ? path : '';
  }
  function photoMarkup(id,alt,caption,tile,localPath) {
    var lib=g.OmegaUIPhotoAssets,item=null;try{item=lib&&typeof lib.get==='function'?lib.get(id):null;}catch(_){}
    var safe=/^[a-z0-9-]+$/.test(String(id||''))?String(id):'';
    // Prefer an explicitly mapped repository image, then the licensed photo
    // catalog, then the deterministic local path. No external image URLs.
    var path=safeLocalAssetPath(localPath)||(item&&safeLocalAssetPath(item.path))||(safe?'assets/ui-photos/'+safe+'.webp':'');
    if(!path)return '<div class="omega-v2-photo-placeholder" role="img" aria-label="'+esc(alt)+'">LOCAL PHOTO UNAVAILABLE</div>';
    var credit=item&&item.path===path&&item.author&&item.sourcePageUrl&&item.licenseUrl?'<small class="omega-v2-photo-credit">Photo: <a href="'+esc(item.sourcePageUrl)+'" target="_blank" rel="noopener noreferrer">'+esc(item.author)+'</a> · <a href="'+esc(item.licenseUrl)+'" target="_blank" rel="noopener noreferrer">'+esc(item.licenseShortName||'License')+'</a></small>':'';
    return '<figure class="omega-v2-photo '+(tile?'omega-v2-photo--tile':'omega-v2-photo--hero')+'"><img loading="lazy" decoding="async" width="1280" height="720" src="'+esc(path)+'" alt="'+esc(alt)+'"><figcaption><strong>'+esc(item&&item.path===path&&item.caption||caption)+'</strong><small>Representative reference imagery, not evidence of current ownership or operation.</small>'+credit+'</figcaption></figure>';
  }

  function countryBehaviorPanelMarkup(countryId) {
    var engine = g.OmegaCountryBehaviorEngine || (g.Omega && g.Omega.CountryBehaviorEngine);
    var profile = null;
    try {
      if (engine && typeof engine.getBehaviorProfile === 'function') profile = engine.getBehaviorProfile(countryId);
    } catch (_) {}
    if (!profile) {
      return '<section class="omega-v2-card omega-v2-country-behavior"><div class="omega-v2-card-header"><div><h2 class="omega-v2-card-title">Country behaviour &amp; AI posture</h2><p class="omega-v2-card-meta">The country behaviour engine has not returned a profile for ' + esc(countryId || 'the selected country') + '.</p></div><span class="omega-v2-status" data-state="unknown">PROFILE UNAVAILABLE</span></div></section>';
    }
    var dimensionRows = [
      ['riskAppetite', 'Risk appetite'],
      ['diplomaticPreference', 'Diplomatic preference'],
      ['fiscalDiscipline', 'Fiscal discipline'],
      ['mobilizationTolerance', 'Mobilization tolerance'],
      ['strategicTimeHorizon', 'Strategic time horizon'],
      ['tradeDependence', 'Trade exposure'],
      ['selfSufficiencyPriority', 'Domestic supply priority'],
      ['innovationPreference', 'Innovation preference'],
      ['domesticStabilityPriority', 'Domestic stability priority'],
      ['escalationTolerance', 'Escalation tolerance'],
      ['economicCapacity', 'Economic capacity']
    ];
    var dimensions = dimensionRows.map(function (entry) {
      var metric = profile.dimensions && profile.dimensions[entry[0]] || {};
      var value = metric.value;
      var parsed = value === null || value === undefined || value === '' ? null : Number(value);
      var available = parsed !== null && Number.isFinite(parsed);
      var score = available ? Math.max(0, Math.min(1, parsed)) : null;
      var scoreLabel = available ? Math.round(score * 100) + ' / 100' : 'Not recorded';
      var confidence = Number(metric.confidence);
      var confidenceLabel = Number.isFinite(confidence) && available
        ? 'Evidence confidence ' + Math.round(Math.max(0, Math.min(1, confidence)) * 100) + ' / 100'
        : 'Evidence confidence not established';
      var meter = available
        ? '<div role="meter" aria-label="' + esc(entry[1]) + ' model index" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(score * 100) + '" style="height:6px;margin-top:7px;border-radius:8px;background:#132b40;overflow:hidden"><span style="display:block;width:' + Math.round(score * 100) + '%;height:100%;border-radius:8px;background:linear-gradient(90deg,#1288aa,#62d9ff)"></span></div>'
        : '';
      return '<article class="omega-v2-kpi" data-country-behavior-dimension="' + esc(entry[0]) + '" title="' + esc(metric.interpretation || entry[1]) + '">' +
        '<span>' + esc(entry[1]) + '</span><strong>' + scoreLabel + '</strong>' + meter +
        '<small>' + esc(confidenceLabel) + '</small></article>';
    }).join('');
    var priorities = Array.isArray(profile.priorityStack) ? profile.priorityStack.slice(0, 3) : [];
    var priorityMarkup = priorities.length
      ? '<div class="omega-v2-grid">' + priorities.map(function (row, index) {
          var rank = Number(row.priority);
          var rankLabel = Number.isFinite(rank) ? 'Priority ' + rank : 'Priority ' + (index + 1);
          return '<article class="omega-v2-card"><div class="omega-v2-card-header"><div><h3 class="omega-v2-card-title">' + esc(row.title || row.domain || 'Country decision priority') + '</h3><p class="omega-v2-card-meta">' + esc(row.domain || 'COUNTRY POLICY') + ' · ' + esc(rankLabel) + '</p></div></div>' +
            (row.basis ? '<p class="omega-v2-card-meta">Basis: ' + esc(row.basis) + '</p>' : '') + '</article>';
        }).join('') + '</div>'
      : '<p class="omega-v2-note">No country-specific decision priority is currently recorded.</p>';
    var status = String(profile.status || 'STATUS NOT RECORDED').replace(/_/g, ' ');
    var evidenceCount = profile.evidence && Number(profile.evidence.registeredMacroMetricCount);
    var evidenceLabel = Number.isFinite(evidenceCount) ? evidenceCount + ' registered macro observation(s)' : 'Evidence coverage not recorded';
    return '<section class="omega-v2-card omega-v2-country-behavior" data-country-behavior-profile="' + esc(profile.countryId || countryId || '') + '">' +
      '<div class="omega-v2-card-header"><div><div class="omega-v2-eyebrow">COUNTRY BEHAVIOUR ENGINE</div><h2 class="omega-v2-card-title">' + esc(profile.archetype || 'Country strategic posture') + '</h2><p class="omega-v2-card-meta">' + esc(countryId || profile.countryId || 'Selected country') + ' · ' + esc(evidenceLabel) + '</p></div>' +
      '<span class="omega-v2-status" data-state="' + (profile.status === 'INSUFFICIENT_EVIDENCE' || profile.status === 'ENGINE_ERROR' ? 'attention' : 'operational') + '">' + esc(status) + '</span></div>' +
      '<h3 class="omega-v2-section-title">Country policy dimensions · model index</h3><div class="omega-v2-kpis">' + dimensions + '</div>' +
      '<h3 class="omega-v2-section-title">Current AI decision priorities</h3>' + priorityMarkup +
      '<p class="omega-v2-note">These are evidence-backed gameplay policy modifiers recalculated from the selected country profile and live simulation signals. They are not factual claims about real-world government intentions. Unobserved dimensions remain unrecorded.</p></section>';
  }
  g.OmegaUIV2CountryBehaviorPanelV1 = Object.freeze({
    version:'1.0.0',
    renderMarkup:countryBehaviorPanelMarkup
  });

  function renderOverview(root,content) {
    var s=stateFor(root),candidate=s.countryId||g.OmegaMinistryViewCountry||(g.CountryIOS&&g.CountryIOS.activeCountry)||(g.Game&&(g.Game.currentActiveCountry||g.Game.selectedCountryId));
    if(candidate&&typeof candidate==='object')candidate=candidate.countryCode||candidate.iso3||candidate.countryId||candidate.code||candidate.name||candidate.id;
    var country=String(candidate||'').trim().toUpperCase(),gateway=g.OmegaCountryDataGateway||(g.Omega&&g.Omega.CountryDataGateway),snap=null;
    try{
      if(country&&gateway&&typeof gateway.getSnapshotForView==='function')snap=gateway.getSnapshotForView(country);
      else if(country&&gateway&&typeof gateway.getSnapshot==='function')snap=gateway.getSnapshot(country);
    }catch(_){}
    var fields=snap&&snap.fields||{},keys=Object.keys(fields),available=keys.filter(function(k){return fields[k]&&fields[k].status==='AVAILABLE'&&fields[k].value!=null;}).length;
    function value(k){var r=fields[k];if(!r||r.status!=='AVAILABLE'||r.value==null||r.value==='')return'Not recorded';var v=r.value;if(typeof v==='number'&&Number.isFinite(v))v=v.toLocaleString('en-US',{maximumFractionDigits:2});return String(v)+(r.unit?' '+r.unit:'');}
    var finance=((g.Game&&g.Game.state&&g.Game.state.finance)||{})[country]||{},cash=finance.available!=null?finance.available:finance.cash;
    if(cash==null||cash==='')cash='Not recorded';else if(typeof cash==='number'&&Number.isFinite(cash))cash=cash.toLocaleString('en-US',{maximumFractionDigits:2})+(finance.currencyCode?' '+finance.currencyCode:'');
    content.innerHTML='<section class="omega-v2-shell omega-v2-overview"><header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">ATLAS COMMAND / NATIONAL BRIEFING</div><h1 class="omega-v2-title">Country Overview</h1><p class="omega-v2-subtitle">Country '+esc(country||'Not recorded')+' · sourced indicators and current game state</p></div><span class="omega-v2-status" data-state="'+(snap?'operational':'unknown')+'">'+(snap?'SOURCE LINK CONNECTED':'SOURCE DATA UNAVAILABLE')+'</span></header>'+
    photoMarkup('dhaka-skyline','Urban skyline, representative reference image for national infrastructure','NATIONAL CONTEXT',false)+
    countryBehaviorPanelMarkup(country)+
    '<div class="omega-v2-kpis"><div class="omega-v2-kpi"><span>GDP</span><strong>'+esc(value('gdp'))+'</strong><small>Source: '+esc(fields.gdp&&(fields.gdp.sourceName||fields.gdp.sourceId)||'Not recorded')+'</small></div><div class="omega-v2-kpi"><span>Population</span><strong>'+esc(value('population'))+'</strong><small>Published indicator only</small></div><div class="omega-v2-kpi"><span>GDP growth</span><strong>'+esc(value('gdpGrowth'))+'</strong><small>Period: '+esc(fields.gdpGrowth&&fields.gdpGrowth.year||'Not recorded')+'</small></div><div class="omega-v2-kpi"><span>Inflation</span><strong>'+esc(value('inflation'))+'</strong><small>Published indicator only</small></div><div class="omega-v2-kpi"><span>Available treasury</span><strong>'+esc(cash)+'</strong><small>Canonical game finance state</small></div><div class="omega-v2-kpi"><span>Recorded indicators</span><strong>'+available+' / '+keys.length+'</strong><small>Missing values remain unrecorded</small></div></div>'+
    '<div class="omega-v2-note">Photographs are illustrative, not proof of ownership or current activity. Published indicators and simulated treasury values are separate sources; absent values are never filled with invented zeros.</div><h2 class="omega-v2-section-title">Continue command</h2><div class="omega-v2-actions"><button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-global-nav="government">Government and ministries</button><button type="button" class="omega-v2-button" data-omega-v2-global-nav="economy">Economy & treasury</button><button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-global-nav="more">All strategic domains</button></div></section>';
    return{ok:true,route:'overview',countryId:country||null,available:available,registered:keys.length};
  }
  function renderMore(root,content) {
    var items=[
      {title:'Industry & Factories',desc:'Production lines, inputs, factory sites and output.',asset:'assets/factories/omega_factory_atlas_01.webp',route:'industry'},
      {title:'Resources & Mining',desc:'Registered sites, extraction, reserves, stock and material flow.',photo:'open-pit-mine',ministry:'energy_mining'},
      {title:'Public Safety',desc:'Police staffing, fleet, operations and incidents.',photo:'bangladesh-police-headquarters',ministry:'interior_security'},
      {title:'Trade & Commerce',desc:'Global commodity market, international orders, shipping and trade contracts.',photo:'container-ship',ministry:'trade'},
      {title:'Autonomous Development',desc:'NPC economic progression, national projects, scheduler health and autonomous trade decisions.',photo:'hydroelectric-plant',route:'autonomous-development'},
      {title:'Foreign Affairs',desc:'Diplomacy, treaties and international commitments.',photo:'un-assembly-building',ministry:'foreign_affairs'},
      {title:'Defense',desc:'Readiness, assets, procurement and defense logistics.',asset:'assets/images (15).jpeg',ministry:'defense'},
      {title:'Intelligence & Cyber',desc:'Satellite imagery, threat research and strategic reports.',asset:'assets/China_Military_Facilities_What_Satellites_Reveal_f6efe2c1b2.jpg',ministry:'intelligence_cyber'},
      {title:'Society & Infrastructure',desc:'Infrastructure, food systems and public services.',asset:'assets/images (17).jpeg',ministry:'infrastructure'},
      {title:'Events & Projects',desc:'Project schedules, milestones and completion state.',photo:'hydroelectric-plant',ministry:'mega_projects'},
      {title:'Reports & Data Quality',desc:'Source coverage and missing fields.',photo:'wind-farm',route:'reports'},
      {title:'Religion & Ideology',desc:'Open the existing religion and ideology policy system.',photo:'mosque-architecture',route:'religion'},
      {title:'Health & Welfare',desc:'Public health, medical facilities and welfare programs.',photo:'chittagong-hospital',ministry:'health_welfare'},
      {title:'Agriculture & Food',desc:'Agriculture, food security and production systems.',photo:'wheat-field',ministry:'agriculture_food'}
    ];
    function card(x){var action=x.route?'<button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-global-nav="'+esc(x.route)+'">Open section ↗</button>':'<button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-more-ministry="'+esc(x.ministry)+'">Open ministry ↗</button>';
      var art=photoMarkup(x.asset?'':x.photo,x.title+', representative reference photograph',x.title,true,x.asset);
      return '<article class="omega-v2-card omega-v2-domain-card">'+art+'<div class="omega-v2-domain-card-body"><span class="omega-v2-eyebrow">STRATEGIC DOMAIN</span><h3 class="omega-v2-card-title">'+esc(x.title)+'</h3><p class="omega-v2-card-meta">'+esc(x.desc)+'</p><div class="omega-v2-domain-card-action">'+action+'</div></div></article>';}
    function core(id,title,desc,pic){return '<article class="omega-v2-card omega-v2-command-card">'+photoMarkup(pic,title+', representative reference image',title.toUpperCase(),true)+'<div class="omega-v2-domain-card-body"><h3 class="omega-v2-card-title">'+esc(title)+'</h3><p class="omega-v2-card-meta">'+esc(desc)+'</p><button type="button" class="omega-v2-button" data-omega-v2-global-nav="'+id+'">Open '+esc(title)+' ↗</button></div></article>';}
    content.innerHTML='<section class="omega-v2-shell omega-v2-more-page"><header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">OMEGA / ATLAS COMMAND</div><h1 class="omega-v2-title">Command Center</h1><p class="omega-v2-subtitle">One navigation system for the whole game. Existing simulation engines retain authority over country data and actions.</p></div><span class="omega-v2-status" data-state="operational">LOCAL-FIRST UI</span></header>'+photoMarkup('dhaka-skyline','Urban skyline, representative national infrastructure image','NATIONAL CONTEXT',false)+'<div class="omega-v2-note">Images are illustrative, not proof of ownership. Actions use existing canonical modules and never claim success without confirmation.</div><h2 class="omega-v2-section-title">Core command</h2><div class="omega-v2-grid omega-v2-core-grid">'+core('overview','Overview','National briefing and sourced indicators.','dhaka-skyline')+core('government','Government','Executive Ministry and All Ministries.','bangladesh-parliament')+core('economy','Economy','Treasury state and macro indicators.','container-ship')+'</div><h2 class="omega-v2-section-title">Strategic domains</h2><div class="omega-v2-grid omega-v2-domain-grid">'+items.map(card).join('')+'</div></section>';
  }
  function renderReligion(root,content) {
    var candidate=stateFor(root).countryId||g.OmegaMinistryViewCountry||'',country=String(candidate||'').trim().toUpperCase();
    content.innerHTML='<section class="omega-v2-shell omega-v2-religion"><header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">ATLAS COMMAND / SOCIETY</div><h1 class="omega-v2-title">Religion & Ideology</h1><p class="omega-v2-subtitle">Country '+esc(country||'Not recorded')+' · existing religion and ideology system</p></div><span class="omega-v2-status" data-state="operational">CANONICAL HANDOFF</span></header>'+
      photoMarkup('mosque-architecture','Mosque architecture, representative reference image for religion and society','RELIGION & IDEOLOGY',false)+
      '<div class="omega-v2-note">The photo is illustrative and does not indicate that the selected country follows a particular religion. Religious shares and government ideology are shown only by the existing authoritative system.</div>'+
      '<section class="omega-v2-card omega-v2-domain-handoff"><div class="omega-v2-eyebrow">RELIGION & IDEOLOGY</div><h2 class="omega-v2-card-title">Recorded policy overview</h2><p class="omega-v2-card-meta">This view remains inside UI v2. Registered religion and ideology information is displayed without opening the retired interface or duplicating game state.</p><div class="omega-v2-actions"><button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-global-nav="government">Return to Government</button><button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-global-nav="more">All strategic domains</button></div></section></section>';
    return {ok:true,route:'religion',countryId:country||null,canonicalHandoff:true};
  }
  function routeScreen(root, content) {
    var state = stateFor(root);
    var options = Object.assign({}, state.options || {}, screenWorkContext(state));
    if (state.route === 'overview') {
      return renderOverview(root, content);
    } else if (state.route === 'more') {
      return renderMore(root, content);
    } else if (state.route === 'religion') {
      return renderReligion(root, content);
    } else if (state.route === 'autonomous-development') {
      if (g.OmegaUIV2AutonomousDevelopment && typeof g.OmegaUIV2AutonomousDevelopment.render === 'function') {
        return g.OmegaUIV2AutonomousDevelopment.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId })));
      }
    } else if (state.route === 'government') {
      if (g.OmegaUIV2Government && typeof g.OmegaUIV2Government.render === 'function') {
        return g.OmegaUIV2Government.render(content, ministryOptions(root));
      }
    } else if (state.route === 'economy') {
      if (g.OmegaUIV2Economy && typeof g.OmegaUIV2Economy.render === 'function') {
        return g.OmegaUIV2Economy.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, {
          countryId:state.countryId,
          onOpenMinistry:function (id) { return openMinistry(root, id, true); },
          onOpenTradeSection:function (section, marketTab) {
            var current = stateFor(root);
            if (!current) return false;
            current.history.push(historySnapshot(current));
            current.route = 'ministry-detail';
            current.ministryId = 'trade';
            current.section = section === 'settlement' ? 'settlement' : 'market';
            current.marketTab = marketTab === 'black-market' || marketTab === 'transactions' ? marketTab : 'commodities';
            current.resourceSiteId = null;
            return refreshAfterStateChange(root, true);
          }
        })));
      }
    } else if (state.route === 'industry' || (state.route === 'ministry-detail' && state.ministryId === 'production')) {
      if (g.OmegaUIV2Industry && typeof g.OmegaUIV2Industry.render === 'function') return g.OmegaUIV2Industry.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId, onOpenFactory:options.onOpenFactory })));
    } else if (state.route === 'home-affairs' || (state.route === 'ministry-detail' && state.ministryId === 'interior_security')) {
      if (g.OmegaUIV2HomeAffairs && typeof g.OmegaUIV2HomeAffairs.render === 'function') return g.OmegaUIV2HomeAffairs.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId, tab:state.section })));
    } else if (state.route === 'resources' || (state.route === 'ministry-detail' && state.ministryId === 'energy_mining')) {
      state.resourceScopeActive = true;
      if (g.OmegaUIV2ResourceMinistry && typeof g.OmegaUIV2ResourceMinistry.render === 'function') {
        return g.OmegaUIV2ResourceMinistry.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId,
          onOpenSite:function (siteId) { state.resourceSiteId = siteId; return navigate(root, 'mine-detail', true); },
          onLocateSite:options.onLocateMine, getInventoryForSite:options.getInventoryForSite })));
      }
    } else if (state.route === 'mine-detail') {
      if (g.OmegaUIV2MineDetail && typeof g.OmegaUIV2MineDetail.render === 'function') return g.OmegaUIV2MineDetail.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId, siteId:state.resourceSiteId, onBack:function () { back(root, true); } })));
    } else if (state.route === 'reports') {
      if (g.OmegaUIV2Reports && typeof g.OmegaUIV2Reports.render === 'function') return g.OmegaUIV2Reports.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId, onOpenDomain:function (id) { return openDomain(root, id, true); } })));
    } else if (state.route === 'ministry-detail') {
      if (g.OmegaUIV2MinistryDetail && typeof g.OmegaUIV2MinistryDetail.render === 'function') {
        return g.OmegaUIV2MinistryDetail.render(content, withScheduledScreenRefresh(root, Object.assign({}, options, { countryId:state.countryId, ministryId:state.ministryId,
          onNavigate:function (destination) { return navigate(root, destination, true); },
          onOpenInternationalBanking:function () {
            return openInternationalBanking(root, true);
          },
          onOpenFinanceDashboard:function () {
            return openFinanceDashboard(root, true);
          },
          onOpenCentralBank:function () {
            return openCentralBankDashboard(root, true);
          },
          section:state.section, marketTab:state.marketTab })));
      }
    }
    if (state.route === 'map') {
      if (typeof options.renderMap === 'function') return options.renderMap(content, { countryId:state.countryId, onOpenGovernment:function () { navigate(root, 'government'); } });
      content.innerHTML = '<section class="omega-v2-shell"><header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">WORLD MAP</div><h1 class="omega-v2-title">Global Map Command</h1><p class="omega-v2-subtitle">The authoritative world map stays in the existing map engine. UI v2 does not create a duplicate map or own country coordinates.</p></div></header><div class="omega-v2-card"><h2 class="omega-v2-card-title">Open the map runtime</h2><p class="omega-v2-card-meta">Mount the UI v2 shell with a host-provided map renderer or a Back to Map callback to return to the live map without rebuilding its state.</p><div class="omega-v2-actions"><button class="omega-v2-button omega-v2-button--primary" type="button" data-omega-v2-action="back-to-map"' + (typeof options.onBackToMap === 'function' ? '' : ' disabled') + '>Return to live world map</button><button class="omega-v2-button" type="button" data-omega-v2-global-nav="government">Government</button></div></div></section>';
      return { ok:true, route:'map', mapAdapterAvailable:false };
    }
    content.innerHTML = '<section class="omega-v2-shell"><div class="omega-v2-empty">This screen module has not been loaded. The game state was not altered.</div></section>';
    return { ok:false, code:'SCREEN_MODULE_UNAVAILABLE', route:state.route };
  }
  function recordRenderFailure(route, error) {
    var message = String(error && error.message || error || 'Unknown screen rendering error').slice(0, 240);
    var diagnostic = { route:String(route || ''), message:message, timestamp:Date.now() };
    try {
      var metrics = g.__OMEGA_UI_V2_DIAGNOSTICS || {};
      metrics.renderFailureCount = (Number(metrics.renderFailureCount) || 0) + 1;
      metrics.lastRenderFailure = diagnostic;
      g.__OMEGA_UI_V2_DIAGNOSTICS = metrics;
    } catch (_) {}
    try {
      if (g.console && typeof g.console.error === 'function') {
        g.console.error('[OMEGA UI v2] Screen render failed; navigation remains available.', diagnostic);
      }
    } catch (_) {}
  }
  function renderFailureMarkup() {
    return '<section class="omega-v2-shell" role="alert">' +
      '<header class="omega-v2-heading"><div><div class="omega-v2-eyebrow">OMEGA / SCREEN RECOVERY</div>' +
      '<h1 class="omega-v2-title">This screen could not be opened</h1>' +
      '<p class="omega-v2-subtitle">The current section failed to render. Navigation remains available; choose another section or return here later.</p>' +
      '</div><span class="omega-v2-status" data-state="attention">RECOVERY MODE</span></header>' +
      '<div class="omega-v2-card"><h2 class="omega-v2-card-title">Continue using OMEGA</h2>' +
      '<div class="omega-v2-actions">' +
      '<button type="button" class="omega-v2-button omega-v2-button--primary" data-omega-v2-global-nav="government">Government</button>' +
      '<button type="button" class="omega-v2-button" data-omega-v2-global-nav="overview">Country overview</button>' +
      '<button type="button" class="omega-v2-button" data-omega-v2-global-nav="economy">Economy</button>' +
      '<button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-global-nav="more">All sections</button>' +
      '</div></div></section>';
  }
  function navigationLabel(state) {
    if (state.route === 'government') return state.governmentView === 'all-ministries' ? 'All Ministries' : 'Executive Ministry';
    if (state.ministryId) return String(state.ministryId).replace(/[_-]+/g, ' ').replace(/\b\w/g, function (ch) { return ch.toUpperCase(); });
    var labels = {
      map:'World map', overview:'Country overview', economy:'Economy & finance',
      more:'Command Center', industry:'Factories & industry', resources:'Resources & Mining',
      'home-affairs':'Public Safety', 'ministry-detail':'Ministry details',
      'mine-detail':'Mine details', reports:'Reports', religion:'Religion & ideology',
      'autonomous-development':'Autonomous Trade Command'
    };
    return labels[state.route] || 'the selected section';
  }
  function renderLoadingMarkup(state, label) {
    var target = String(label || ('Opening ' + navigationLabel(state)));
    return '<section class="omega-v2-shell omega-v2-navigation-loading" role="status" aria-live="polite">' +
      '<div class="omega-v2-navigation-loading-panel"><span class="omega-v2-navigation-loading-mark" aria-hidden="true"></span>' +
      '<div class="omega-v2-navigation-loading-copy"><div class="omega-v2-eyebrow">OMEGA / NAVIGATION</div>' +
      '<h1 class="omega-v2-title">' + esc(target) + '</h1>' +
      '<p class="omega-v2-subtitle">Preparing this section. Navigation remains available.</p>' +
      '<div class="omega-v2-navigation-progress" aria-hidden="true"><span></span></div></div></div></section>';
  }
  function requestFrame(callback) {
    if (typeof g.requestAnimationFrame === 'function') {
      return { kind:'raf', id:g.requestAnimationFrame(callback) };
    }
    var timer = typeof g.setTimeout === 'function' ? g.setTimeout : setTimeout;
    return { kind:'timeout', id:timer(callback, 16) };
  }
  function requestIdleFrame(callback, timeoutMs) {
    if (typeof g.requestIdleCallback === 'function') {
      return { kind:'idle', id:g.requestIdleCallback(callback, { timeout:Math.max(50, Number(timeoutMs) || 140) }) };
    }
    return requestFrame(callback);
  }
  function cancelFrame(handle) {
    if (!handle) return;
    try {
      if (handle.kind === 'raf' && typeof g.cancelAnimationFrame === 'function') g.cancelAnimationFrame(handle.id);
      else if (handle.kind === 'idle' && typeof g.cancelIdleCallback === 'function') g.cancelIdleCallback(handle.id);
      else if (handle.kind === 'timeout') {
        var clear = typeof g.clearTimeout === 'function' ? g.clearTimeout : clearTimeout;
        clear(handle.id);
      }
    } catch (_) {}
  }
  function cancelPendingFrames(state) {
    var frames = Array.isArray(state && state.pendingFrames) ? state.pendingFrames : [];
    frames.forEach(cancelFrame);
    if (state) state.pendingFrames = [];
  }
  function invalidatePendingRender(state) {
    if (!state) return;
    state.navigationGeneration = (Number(state.navigationGeneration) || 0) + 1;
    rotateScreenWork(state);
    cancelPendingFrames(state);
    state.navigationPending = false;
  }
  function stopScreenRotation(main) {
    if (!main || !g.OmegaUIV2Government || typeof g.OmegaUIV2Government.stopAutoRotation !== 'function') return;
    try { g.OmegaUIV2Government.stopAutoRotation(main); } catch (_) {
      // Stale screen-cleanup hooks must never prevent the next destination opening.
    }
  }
  function syncNavigationChrome(root, state) {
    if (root.querySelectorAll) {
      var navButtons = root.querySelectorAll('.omega-v2-bottom-nav [data-omega-v2-global-nav]');
      Array.prototype.forEach.call(navButtons, function (button) {
        var id = button.getAttribute('data-omega-v2-global-nav');
        var active = id === state.route || (id === 'more' &&
          ['industry','reports','religion','autonomous-development','home-affairs','resources','ministry-detail','mine-detail'].indexOf(state.route) >= 0);
        if (button.classList) {
          if (active && button.classList.add) button.classList.add('is-active');
          else if (!active && button.classList.remove) button.classList.remove('is-active');
        }
        if (button.setAttribute) button.setAttribute('aria-current', active ? 'page' : 'false');
      });
      var routeButtons = root.querySelectorAll('[data-omega-v2-jump-route]');
      Array.prototype.forEach.call(routeButtons, function (button) {
        var active = button.getAttribute('data-omega-v2-jump-route') === state.route;
        if (button.classList) {
          if (active && button.classList.add) button.classList.add('is-current');
          else if (!active && button.classList.remove) button.classList.remove('is-current');
        }
      });
    }
    var backButton = root.querySelector && root.querySelector('[data-omega-v2-back]');
    if (backButton) backButton.disabled = !state.history.length && state.route === 'map';
    if (root.setAttribute) root.setAttribute('data-omega-v2-route', state.route);
  }
  function countrySelectMarkup(state, countryChoices) {
    var choices = Array.isArray(countryChoices) ? countryChoices : [];
    return '<select class="omega-v2-country-select" data-omega-v2-country aria-label="Selected country">' +
      choices.map(function (item) {
        var rawId = typeof item === 'string' ? item : item.id || item.iso3 || item.countryCode || item.value;
        var id = String(rawId == null ? '' : rawId).trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(id)) id = canonicalCountry(rawId);
        var label = typeof item === 'string' ? item : item.name || item.label || id;
        return '<option value="' + esc(id) + '"' + (String(id).toUpperCase() === String(state.countryId).toUpperCase() ? ' selected' : '') + '>' + esc(label) + '</option>';
      }).join('') + '</select>';
  }
  function openCountryPicker(root, trigger) {
    var state = stateFor(root);
    var loadOptions = state && state.options && state.options.loadCountryOptions;
    if (!state || typeof loadOptions !== 'function' || !trigger) return false;
    trigger.disabled = true;
    trigger.textContent = 'Loading…';
    function restoreTrigger() {
      if (!trigger) return;
      trigger.disabled = false;
      trigger.textContent = 'COUNTRY ' + (state.countryId || 'NOT RECORDED');
    }
    function applyChoices(value) {
      var choices = Array.isArray(value) ? value : [];
      state.options.countryOptions = choices;
      if (!choices.length) {
        restoreTrigger();
        return false;
      }
      trigger.outerHTML = countrySelectMarkup(state, choices);
      var select = root.querySelector && root.querySelector('[data-omega-v2-country]');
      if (select && typeof select.focus === 'function') select.focus();
      return true;
    }
    try {
      var result = loadOptions(state.countryId);
      if (result && typeof result.then === 'function') {
        Promise.resolve(result).then(applyChoices, restoreTrigger);
        return true;
      }
      return applyChoices(result);
    } catch (_) {
      restoreTrigger();
      return false;
    }
  }
  function ensureShell(root, state) {
    if (state.shellMounted) return;
    var countryChoices = Array.isArray(state.options.countryOptions) ? state.options.countryOptions : [];
    var canLoadCountryOptions = typeof state.options.loadCountryOptions === 'function';
    var countryControl = countryChoices.length
      ? countrySelectMarkup(state, countryChoices)
      : (canLoadCountryOptions
          ? '<button type="button" class="omega-v2-button omega-v2-button--quiet" data-omega-v2-open-country-picker aria-label="Choose another country">COUNTRY ' + esc(state.countryId || 'NOT RECORDED') + '</button>'
          : '<span class="omega-v2-country-badge">COUNTRY ' + esc(state.countryId || 'NOT RECORDED') + '</span>');
    root.classList.add('omega-v2-app-root');
    root.innerHTML = '<div class="omega-v2-app-frame">' +
      '<header class="omega-v2-app-header"><button class="omega-v2-button omega-v2-button--quiet" type="button" data-omega-v2-back aria-label="Go back">‹ Back</button><div class="omega-v2-app-brand"><span class="omega-v2-brand-mark">Ω</span><div><strong>OMEGA</strong><small>GLOBAL COMMAND</small></div></div>' +
      jumpMenuMarkup(state.route) + countryControl +
      '<button class="omega-v2-button omega-v2-button--exit" type="button" data-omega-v2-exit aria-label="Exit to live world map" title="Exit to live world map">Exit ↗</button></header>' +
      '<main class="omega-v2-app-main" data-omega-v2-main></main>' +
      '<nav class="omega-v2-bottom-nav" aria-label="Main navigation">' +
      navButton('map','World',state.route) + navButton('overview','Overview',state.route) + navButton('government','Government',state.route) + navButton('economy','Economy',state.route) + navButton('more','More',state.route) +
      '</nav></div>';
    state.shellMounted = true;
  }
  function monotonicNow() {
    try { if (g.performance && typeof g.performance.now === 'function') return g.performance.now(); } catch (_) {}
    return Date.now();
  }
  function recordScreenDuration(route, duration) {
    try {
      var diagnostics = g.__OMEGA_UI_V2_DIAGNOSTICS || {};
      var rounded = Math.round(Math.max(0, Number(duration) || 0) * 10) / 10;
      var event = { route:String(route || ''), durationMs:rounded, timestamp:Date.now() };
      diagnostics.screenRenderCount = (Number(diagnostics.screenRenderCount) || 0) + 1;
      diagnostics.lastScreenRender = event;
      if (rounded >= 50) {
        diagnostics.slowScreenRenderCount = (Number(diagnostics.slowScreenRenderCount) || 0) + 1;
        diagnostics.lastSlowScreenRender = event;
      }
      g.__OMEGA_UI_V2_DIAGNOSTICS = diagnostics;
    } catch (_) {}
  }
  function renderCurrentScreen(root, state, skipCleanup) {
    var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
    if (!main) return { ok:false, code:'UI_V2_MAIN_NOT_FOUND', route:state.route };
    if (!skipCleanup) stopScreenRotation(main);
    var started = monotonicNow();
    var result;
    try {
      result = routeScreen(root, main);
    } catch (error) {
      recordRenderFailure(state.route, error);
      main.innerHTML = renderFailureMarkup();
      result = { ok:true, code:'SCREEN_RENDER_FAILED', route:state.route, screenRecovery:true };
    } finally {
      recordScreenDuration(state.route, monotonicNow() - started);
      state.lastRenderedScreenIdentity = screenIdentity(state);
      state.navigationPending = false;
      if (main.removeAttribute) main.removeAttribute('aria-busy');
      if (root.removeAttribute) root.removeAttribute('data-omega-v2-navigation-pending');
    }
    syncNavigationChrome(root, state);
    return result;
  }
  function queueAfterPaint(root, state, generation, callback) {
    function isCurrent() {
      return stateFor(root) === state && state.navigationGeneration === generation;
    }
    function finish() {
      if (stateFor(root) !== state) return;
      state.navigationPending = false;
      if (root.removeAttribute) root.removeAttribute('data-omega-v2-navigation-pending');
      var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
      if (main && main.removeAttribute) main.removeAttribute('aria-busy');
      syncNavigationChrome(root, state);
    }
    var first = requestFrame(function () {
      state.pendingFrames = [];
      if (!isCurrent()) return;
      var second = requestIdleFrame(function () {
        state.pendingFrames = [];
        if (!isCurrent()) return;
        var output;
        try {
          output = callback();
        } catch (error) {
          recordRenderFailure(state.route, error);
          var failedMain = root.querySelector && root.querySelector('[data-omega-v2-main]');
          if (failedMain) failedMain.innerHTML = renderFailureMarkup();
          finish();
          return;
        }
        if (output && typeof output.then === 'function') {
          Promise.resolve(output).catch(function (error) {
            if (!isCurrent()) return;
            recordRenderFailure(state.route, error);
            var failedMain = root.querySelector && root.querySelector('[data-omega-v2-main]');
            if (failedMain) failedMain.innerHTML = renderFailureMarkup();
          }).finally(finish);
        } else {
          finish();
        }
      });
      state.pendingFrames = [second];
    });
    state.pendingFrames = [first];
  }
  function resourceRouteActive(state) {
    return !!state && (state.route === 'resources' ||
      (state.route === 'ministry-detail' && state.ministryId === 'energy_mining'));
  }
  function releaseResourceScopeIfLeaving(root, state) {
    if (!state || !state.resourceScopeActive || resourceRouteActive(state)) return false;
    var main = root && root.querySelector && root.querySelector('[data-omega-v2-main]');
    var resource = g.OmegaUIV2ResourceMinistry;
    if (resource && typeof resource.unload === 'function' && main) {
      try { resource.unload(main); } catch (_) {}
    }
    state.resourceScopeActive = false;
    state.resourceScopeReleasedAt = Date.now();
    return true;
  }
  function scheduleDeferredTransition(root, label, callback, replaceMain) {
    var state = stateFor(root);
    if (!state) return false;
    releaseResourceScopeIfLeaving(root, state);
    rotateScreenWork(state);
    state.navigationGeneration = (Number(state.navigationGeneration) || 0) + 1;
    var generation = state.navigationGeneration;
    cancelPendingFrames(state);
    if (replaceMain) replaceMainForNavigation(root);
    ensureShell(root, state);
    syncNavigationChrome(root, state);
    var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
    stopScreenRotation(main);
    if (main) {
      if (main.setAttribute) main.setAttribute('aria-busy', 'true');
      // A section/tab refresh is not a route transition. Keep the current DOM
      // visible until its replacement is ready; only route changes show this loader.
      if (replaceMain) main.innerHTML = '';
    }
    state.navigationPending = true;
    if (root.setAttribute) root.setAttribute('data-omega-v2-navigation-pending', 'true');

    // Shared top-level progress for every UI v2 route and deferred section refresh.
    // A later tap replaces this handle; an older navigation generation cannot complete it.
    var progress = g.OmegaActionProgress;
    var progressHandle = progress && typeof progress.begin === 'function'
      ? progress.begin(label || ('Opening ' + navigationLabel(state)), {
          detail:'Preparing the next screen…',
          timeoutMs:30000
        })
      : null;
    state.navigationProgressHandle = progressHandle;
    if (progressHandle && typeof progressHandle.setProgress === 'function') progressHandle.setProgress(0);
    var navigationStartedAt = monotonicNow();
    var navigationCallbackStartedAt = null;
    var navigationTimingRecorded = false;
    function recordNavigationTiming(status) {
      if (navigationTimingRecorded) return;
      navigationTimingRecorded = true;
      var finishedAt = monotonicNow();
      var diagnostics = g.__OMEGA_UI_V2_DIAGNOSTICS || {};
      var callbackStartedAt = navigationCallbackStartedAt === null ? finishedAt : navigationCallbackStartedAt;
      var event = {
        route:String(state.route || ''),
        label:String(label || navigationLabel(state)),
        status:String(status || 'COMPLETED'),
        queueWaitMs:Math.round(Math.max(0, callbackStartedAt - navigationStartedAt) * 10) / 10,
        callbackDurationMs:Math.round(Math.max(0, finishedAt - callbackStartedAt) * 10) / 10,
        totalDurationMs:Math.round(Math.max(0, finishedAt - navigationStartedAt) * 10) / 10,
        timestamp:Date.now()
      };
      diagnostics.navigationEvents = Array.isArray(diagnostics.navigationEvents) ? diagnostics.navigationEvents : [];
      diagnostics.navigationEvents.push(event);
      if (diagnostics.navigationEvents.length > 20) diagnostics.navigationEvents.splice(0, diagnostics.navigationEvents.length - 20);
      diagnostics.lastNavigation = event;
      if (event.totalDurationMs >= 1000) {
        diagnostics.slowNavigationCount = (Number(diagnostics.slowNavigationCount) || 0) + 1;
        diagnostics.lastSlowNavigation = event;
      }
      g.__OMEGA_UI_V2_DIAGNOSTICS = diagnostics;
    }
    function completeProgress(result) {
      recordNavigationTiming('COMPLETED');
      if (stateFor(root) === state && state.navigationProgressHandle === progressHandle && progressHandle) {
        state.navigationProgressHandle = null;
        if (result && result.code === 'SCREEN_RENDER_FAILED') {
          progressHandle.fail(result.message || result.code, 'The screen could not finish rendering. Its recovery view is shown.');
        } else if (!(result && result.code === 'UI_V2_NAVIGATION_SUPERSEDED')) {
          progressHandle.complete('Screen ready.', label || ('Opened ' + navigationLabel(state)));
        }
      }
      return result;
    }
    function failProgress(error) {
      recordNavigationTiming('FAILED');
      if (stateFor(root) === state && state.navigationProgressHandle === progressHandle && progressHandle) {
        state.navigationProgressHandle = null;
        progressHandle.fail(error, 'The screen could not finish rendering.');
      }
      throw error;
    }
    function runCurrentDestination() {
      if (stateFor(root) !== state || state.navigationGeneration !== generation) {
        return { ok:false, code:'UI_V2_NAVIGATION_SUPERSEDED' };
      }
      return callback();
    }
    queueAfterPaint(root, state, generation, function () {
      navigationCallbackStartedAt = monotonicNow();
      var loader = g.OmegaUIV2ModuleLoader;
      // Keep the established synchronous transition path for legacy hosts and
      // already-loaded screen modules. Only a missing route module makes this
      // navigation asynchronous.
      if (!loader || typeof loader.loadForContext !== 'function' ||
          (typeof loader.isLoadedForContext === 'function' && loader.isLoadedForContext(state))) {
        try {
          if (progressHandle && typeof progressHandle.setProgress === 'function') progressHandle.setProgress(92);
          return completeProgress(runCurrentDestination());
        } catch (error) {
          return failProgress(error);
        }
      }
      return loader.loadForContext(state, function (percent) {
        if (!progressHandle || stateFor(root) !== state || state.navigationProgressHandle !== progressHandle) return;
        var fraction = Math.max(0, Math.min(100, Number(percent) || 0));
        progressHandle.setProgress(Math.min(90, Math.round(5 + fraction * 0.85)));
      }).then(function () {
        if (progressHandle && stateFor(root) === state && state.navigationProgressHandle === progressHandle) {
          progressHandle.setProgress(92);
        }
        return runCurrentDestination();
      }).then(completeProgress, failProgress);
    });
    return true;
  }
  function scheduleNavigationRender(root) {
    var state = stateFor(root);
    if (!state) return false;
    return scheduleDeferredTransition(root, 'Opening ' + navigationLabel(state), function () {
      return renderCurrentScreen(root, state, true);
    }, true);
  }
  function scheduleScreenRefresh(root, callback, label, screenRoot) {
    var state = stateFor(root);
    var activeMain = root && root.querySelector && root.querySelector('[data-omega-v2-main]');
    if (!state || (screenRoot && activeMain !== screenRoot)) return false;
    return scheduleDeferredTransition(root, label || 'Updating this section', function () {
      var activeState = stateFor(root);
      var route = activeState && activeState.route;
      var started = monotonicNow();
      try {
        if (typeof callback === 'function') return callback();
        return renderCurrentScreen(root, activeState, true);
      } finally {
        recordScreenDuration(route, monotonicNow() - started);
      }
    });
  }
  function screenIdentity(state) {
    return [state.route || '', state.ministryId || '', state.resourceSiteId || ''].join('|');
  }
  function disposeCurrentScreen(root, state) {
    if (!state) return 0;
    var handlers = Array.isArray(state.screenCleanupHandlers) ? state.screenCleanupHandlers.splice(0) : [];
    for (var i = handlers.length - 1; i >= 0; i -= 1) {
      try { handlers[i]({ route:state.route || 'map', ministryId:state.ministryId || null }); } catch (_) {
        // One broken screen cleanup must not prevent the next ministry from opening.
      }
    }
    state.lastScreenCleanupCount = handlers.length;
    return handlers.length;
  }
  function replaceMainForNavigation(root) {
    var current = root && root.querySelector && root.querySelector('[data-omega-v2-main]');
    if (!current) return false;
    disposeCurrentScreen(root, stateFor(root));
    stopScreenRotation(current);
    try {
      if (typeof current.cloneNode === 'function' && current.parentNode && typeof current.parentNode.replaceChild === 'function') {
        var replacement = current.cloneNode(false);
        if (replacement.removeAttribute) replacement.removeAttribute('aria-busy');
        current.parentNode.replaceChild(replacement, current);
        return true;
      }
    } catch (_) {}
    current.innerHTML = '';
    return false;
  }
  function withScheduledScreenRefresh(root, options) {
    var output = Object.assign({}, options || {}, screenWorkContext(stateFor(root)));
    output.onScheduleRender = function (callback, label, screenRoot) {
      return scheduleScreenRefresh(root, callback, label, screenRoot);
    };
    return output;
  }

  var LIVE_REFRESH_EVENT_NAMES = Object.freeze([
    'OMEGA_SIMULATION_TURN_COMMITTED',
    'OMEGA_TRADE_SETTLEMENT_COMPLETED', 'OMEGA_TRADE_SETTLEMENT_FAILED', 'OMEGA_TRADE_SETTLEMENT_WAITING_FOR_FUNDS',
    'OMEGA_TRADE_REQUEST_CREATED', 'OMEGA_TRADE_REQUEST_ACCEPTED', 'OMEGA_TRADE_REQUEST_REJECTED', 'OMEGA_TRADE_SHIPMENT_CREATED',
    'OMEGA_RESOURCE_BUYER_ORDER_SETTLED', 'OMEGA_RESOURCE_DOMESTIC_SALE_SETTLED',
    'OMEGA_RESOURCE_INVENTORY_CHANGED', 'OMEGA_RESOURCE_EXTRACTION_COMPLETED', 'OMEGA_RESOURCE_PROCESSING_COMPLETED',
    'OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE', 'OMEGA_RESOURCE_ECONOMY_UPDATED', 'OMEGA_FACTORY_PRODUCTION_CYCLE_COMPLETED',
    'OMEGA_MARKET_PRICE_UPDATED', 'OMEGA_FINANCE_STATE_UPDATED', 'OMEGA_GOVERNMENT_BANKING_TRADE_SETTLED',
    'OMEGA_TRADE_DIPLOMATIC_RELATION_ADJUSTED',
    'OMEGA_AUTONOMY_DECISION_CREATED', 'OMEGA_AUTONOMY_ACTION_DISPATCHED',
    'OMEGA_COUNTRY_BEHAVIOR_READY', 'OMEGA_COUNTRY_DATA_REFRESHED', 'OMEGA_COUNTRY_CONTEXT_CHANGED',
    'OMEGA_TREATY_NEGOTIATION_STARTED', 'OMEGA_BILATERAL_TRADE_PROPOSAL_SENT',
    'OMEGA_BILATERAL_TRADE_AGREEMENT_ACTIVATED', 'OMEGA_BILATERAL_TRADE_RENEWAL_DUE',
    'OMEGA_BILATERAL_TRADE_AGREEMENT_TERMINATED', 'OMEGA_PROJECT_CONSTRUCTION_PROGRESS', 'OMEGA_PROJECT_CONSTRUCTION_COMPLETED'
  ]);
  function liveRefreshRouteIsOwned(state, main) {
    if (!state || state.route === 'map' || state.route === 'industry' || state.route === 'resources') return true;
    if (state.route === 'ministry-detail') {
      var detail = main && main.__omegaV2MinistryDetailOptions || {};
      var ministryId = detail.ministryId || state.ministryId;
      var section = detail.section || state.section;
      var marketTab = detail.marketTab || state.marketTab;
      if (ministryId === 'production' || ministryId === 'energy_mining') return true;
      // The embedded commodity market owns its own refresh subscription and cache invalidation.
      if (ministryId === 'trade' && section === 'market' && marketTab !== 'black-market') return true;
    }
    if (state.route === 'government' && state.governmentView === 'all-ministries') return true;
    return false;
  }
  function liveScreenHasFocusedEditor(main) {
    var active = g.document && g.document.activeElement;
    if (!active || !main || typeof main.contains !== 'function' || !main.contains(active) || typeof active.matches !== 'function') return false;
    try { return active.matches('input:not([type="hidden"]), select, textarea, [contenteditable="true"]'); } catch (_) { return false; }
  }
  function captureLiveScreenContext(state, main) {
    if (!state || !main) return;
    if (state.route === 'ministry-detail') {
      var detail = main.__omegaV2MinistryDetailOptions || {};
      if (detail.ministryId) state.ministryId = detail.ministryId;
      if (detail.section) state.section = detail.section;
      if (detail.marketTab === 'black-market' || detail.marketTab === 'transactions' || detail.marketTab === 'commodities') {
        state.marketTab = detail.marketTab;
      }
    } else if (state.route === 'home-affairs') {
      var home = main.__omegaV2HomeOptions || {};
      state.section = main.__omegaV2HomeTab || home.tab || state.section || 'dashboard';
    } else if (state.route === 'government') {
      var government = main.__omegaV2GovernmentOptions || {};
      var view = main.__omegaV2GovernmentView || government.view;
      if (view === 'all-ministries' || view === 'executive-ministry') state.governmentView = view;
    }
  }
  function bindLiveRefreshEvents(root) {
    if (!root || root.__omegaUIV2LiveRefresh) return false;
    var state = stateFor(root);
    if (!state || typeof g.addEventListener !== 'function' || typeof g.setTimeout !== 'function') return false;
    var binding = {
      state:state, timer:null, pending:false, pendingEvents:Object.create(null),
      waitingForFocus:false, waitingForVisibility:false, handlers:[]
    };
    function clearPending() {
      binding.pending = false;
      binding.pendingEvents = Object.create(null);
      binding.waitingForFocus = false;
      binding.waitingForVisibility = false;
    }
    function flush() {
      binding.timer = null;
      if (stateFor(root) !== binding.state || !binding.pending) return;
      var current = stateFor(root);
      var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
      if (!current || !main) return;
      captureLiveScreenContext(current, main);
      if (liveRefreshRouteIsOwned(current, main)) { clearPending(); return; }
      // Legacy turn listeners are awaited participants. Wait until the runner has
      // completed every participant and published the final browser event.
      if (current.navigationPending || g.__OMEGA_SIMULATION_PIPELINE_ACTIVE__) {
        binding.timer = g.setTimeout(flush, 350);
        return;
      }
      if (g.document && g.document.visibilityState === 'hidden') {
        binding.waitingForVisibility = true;
        return;
      }
      if (liveScreenHasFocusedEditor(main)) {
        binding.waitingForFocus = true;
        return;
      }
      var eventNames = Object.keys(binding.pendingEvents);
      clearPending();
      var previousScrollTop = Number(main.scrollTop) || 0;
      var route = current.route;
      var started = monotonicNow();
      try {
        if (route === 'ministry-detail' && g.OmegaUIV2MinistryDetail &&
            typeof g.OmegaUIV2MinistryDetail.render === 'function' && main.__omegaV2MinistryDetailOptions) {
          g.OmegaUIV2MinistryDetail.render(main, main.__omegaV2MinistryDetailOptions);
        } else {
          renderCurrentScreen(root, current, true);
        }
        if (typeof main.scrollTop === 'number') main.scrollTop = previousScrollTop;
        current.lastLiveRefresh = { route:route, eventNames:eventNames, timestamp:Date.now() };
        recordScreenDuration(route, monotonicNow() - started);
      } catch (error) {
        recordRenderFailure('live-refresh:' + route, error);
      }
    }
    function queue(name) {
      var current = stateFor(root);
      if (!current || current !== binding.state) return false;
      var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
      if (!main) return false;
      captureLiveScreenContext(current, main);
      if (liveRefreshRouteIsOwned(current, main)) return false;
      binding.pending = true;
      binding.pendingEvents[name || 'OMEGA_UI_LIVE_STATE_UPDATED'] = true;
      if (binding.timer === null) binding.timer = g.setTimeout(flush, 180);
      return true;
    }
    LIVE_REFRESH_EVENT_NAMES.forEach(function (name) {
      var handler = function () {
        // Turn-commit listeners are invoked as ordered participants. Queue now;
        // flush() waits until the complete participant pipeline has released the state.
        queue(name);
      };
      try {
        g.addEventListener(name, handler);
        binding.handlers.push({ name:name, handler:handler });
      } catch (_) {}
    });
    binding.onFocusOut = function () {
      if (binding.pending && binding.waitingForFocus) queue('OMEGA_UI_EDITOR_RELEASED');
    };
    binding.onVisibility = function () {
      if (binding.pending && binding.waitingForVisibility && (!g.document || g.document.visibilityState !== 'hidden')) {
        queue('OMEGA_UI_VISIBLE_AGAIN');
      }
    };
    try { root.addEventListener('focusout', binding.onFocusOut); } catch (_) {}
    try { if (g.document && typeof g.document.addEventListener === 'function') g.document.addEventListener('visibilitychange', binding.onVisibility); } catch (_) {}
    root.__omegaUIV2LiveRefresh = binding;
    return true;
  }
  function unbindLiveRefreshEvents(root) {
    var binding = root && root.__omegaUIV2LiveRefresh;
    if (!binding) return false;
    if (binding.timer !== null && typeof g.clearTimeout === 'function') {
      try { g.clearTimeout(binding.timer); } catch (_) {}
    }
    binding.handlers.forEach(function (row) {
      try { if (typeof g.removeEventListener === 'function') g.removeEventListener(row.name, row.handler); } catch (_) {}
    });
    try { if (typeof root.removeEventListener === 'function' && binding.onFocusOut) root.removeEventListener('focusout', binding.onFocusOut); } catch (_) {}
    try { if (g.document && typeof g.document.removeEventListener === 'function' && binding.onVisibility) g.document.removeEventListener('visibilitychange', binding.onVisibility); } catch (_) {}
    delete root.__omegaUIV2LiveRefresh;
    return true;
  }

  function render(root) {
    var state = stateFor(root);
    if (!root || !state) return { ok:false, code:'UI_V2_NOT_MOUNTED' };
    var moduleLoader = g.OmegaUIV2ModuleLoader;
    if (moduleLoader && typeof moduleLoader.isLoadedForContext === 'function' &&
        !moduleLoader.isLoadedForContext(state)) {
      scheduleNavigationRender(root);
      return { ok:true, code:'UI_V2_SCREEN_LOADING', route:state.route };
    }
    releaseResourceScopeIfLeaving(root, state);
    invalidatePendingRender(state);
    if (state.shellMounted && state.lastRenderedScreenIdentity !== screenIdentity(state)) replaceMainForNavigation(root);
    ensureShell(root, state);
    return renderCurrentScreen(root, state, false);
  }
  function mount(root, options) {
    options = options || {};
    if (typeof root === 'string') root = g.document && g.document.querySelector(root);
    if (!root) return { ok:false, code:'UI_V2_ROOT_NOT_FOUND' };
    if (!g.document || typeof root.addEventListener !== 'function') return { ok:false, code:'UI_V2_DOM_UNAVAILABLE' };
    if (!root.__omegaUIV2Bound) {
      root.addEventListener('click', function (event) {
        var target = event && event.target;
        if (!target || typeof target.closest !== 'function') return;
        var countryPicker = target.closest('[data-omega-v2-open-country-picker]');
        if (countryPicker && root.contains(countryPicker)) {
          if (event.preventDefault) event.preventDefault();
          openCountryPicker(root, countryPicker);
          return;
        }
        // Only consume navigation clicks that this host handles below. Other
        // screen controls may rely on active document-level delegated handlers;
        // swallowing every button here made those controls appear unresponsive.
        var appNavigationControl = target.closest('[data-omega-v2-exit], [data-omega-v2-jump-ministry], [data-omega-v2-jump-route], [data-omega-v2-global-nav], [data-omega-v2-more-ministry], [data-omega-v2-back], [data-omega-v2-action="back-to-map"]');
        if (appNavigationControl && root.contains(appNavigationControl) && event && typeof event.stopPropagation === 'function') {
          event.stopPropagation();
        }
        var exit = target.closest('[data-omega-v2-exit]');
        if (exit && root.contains(exit)) {
          if (event.preventDefault) event.preventDefault();
          exitToMap(root, true);
          return;
        }
        var jumpMinistry = target.closest('[data-omega-v2-jump-ministry]');
        if (jumpMinistry && root.contains(jumpMinistry)) { if (event.preventDefault) event.preventDefault(); openMinistry(root, jumpMinistry.getAttribute('data-omega-v2-jump-ministry'), true); return; }
        var jumpRoute = target.closest('[data-omega-v2-jump-route]');
        if (jumpRoute && root.contains(jumpRoute)) { if (event.preventDefault) event.preventDefault(); navigate(root, jumpRoute.getAttribute('data-omega-v2-jump-route'), true); return; }
        var nav = target.closest('[data-omega-v2-global-nav]');
        if (nav && root.contains(nav)) { if (event.preventDefault) event.preventDefault(); navigate(root, nav.getAttribute('data-omega-v2-global-nav'), true); return; }
        var domain = target.closest('[data-omega-v2-more-ministry]');
        if (domain && root.contains(domain)) { if (event.preventDefault) event.preventDefault(); openMinistry(root, domain.getAttribute('data-omega-v2-more-ministry'), true); return; }
        if (target.closest('[data-omega-v2-back]') && root.contains(target)) { if (event.preventDefault) event.preventDefault(); back(root, true); return; }
        if (target.closest('[data-omega-v2-action="back-to-map"]') && root.contains(target)) {
          if (event.preventDefault) event.preventDefault();
          exitToMap(root, true);
          return;
        }
      });
      root.addEventListener('change', function (event) {
        var target = event && event.target;
        if (!target || !target.matches || !target.matches('[data-omega-v2-country]')) return;
        var state = stateFor(root);
        state.countryId = canonicalCountry(target.value);
        g.OmegaMinistryViewCountry = state.countryId;
        if (state.options && typeof state.options.onCountryChange === 'function') state.options.onCountryChange(state.countryId);
        scheduleNavigationRender(root);
      });
      root.addEventListener('keydown', function (event) {
        if (!event || (event.key !== 'Escape' && !(event.altKey && event.key === 'ArrowLeft'))) return;
        var isEscape = event.key === 'Escape';
        var target = event.target;
        var openMenu = isEscape && root.querySelector && root.querySelector('.omega-v2-route-switcher[open]');
        if (openMenu) {
          openMenu.removeAttribute('open');
          if (event.preventDefault) event.preventDefault();
          return;
        }
        if (isEscape && target && typeof target.closest === 'function' &&
            target.closest('input, select, textarea, [contenteditable="true"]')) return;
        if (event.preventDefault) event.preventDefault();
        back(root, true);
      });
      root.__omegaUIV2Bound = true;
    }
    var internalRoutes = ['home-affairs', 'resources', 'ministry-detail', 'mine-detail'];
    var acceptedRoutes = ROUTES.concat(internalRoutes);
    var initialRoute = acceptedRoutes.indexOf(options.initialRoute) >= 0 ? options.initialRoute : 'map';
    var initialHistory = Array.isArray(options.initialHistory) ? options.initialHistory.map(function (item) {
      item = item || {};
      return {
        route:item.route || 'map',
        ministryId:item.ministryId || null,
        section:item.section || 'dashboard',
        marketTab:item.marketTab === 'black-market' || item.marketTab === 'transactions' ? item.marketTab : 'commodities',
        resourceSiteId:item.resourceSiteId || null,
        governmentView:item.governmentView === 'all-ministries' ? 'all-ministries' : 'executive-ministry'
      };
    }) : [];
    if (root.__omegaUIV2State) {
      unbindLiveRefreshEvents(root);
      invalidatePendingRender(root.__omegaUIV2State);
    }
    root.__omegaUIV2State = {
      root:root,
      shellMounted:false,
      navigationGeneration:0,
      screenWorkGeneration:0,
      screenAbortController:null,
      pendingFrames:[],
      screenCleanupHandlers:[],
      navigationPending:false,
      route:initialRoute,
      ministryId:options.initialMinistryId ? String(options.initialMinistryId) : null,
      section:options.initialSection || 'dashboard',
      marketTab:options.initialMarketTab === 'black-market' || options.initialMarketTab === 'transactions' ? options.initialMarketTab : 'commodities',
      resourceSiteId:options.initialResourceSiteId || null,
      governmentView:options.initialGovernmentView === 'all-ministries' ? 'all-ministries' : 'executive-ministry',
      countryId:canonicalCountry(options.countryId || currentCountry() || ''),
      history:initialHistory, options:options
    };
    activeRoot = root;
    publishViewContext(root);
    var mountedResult = render(root);
    bindLiveRefreshEvents(root);
    return Object.assign({ mounted:true }, mountedResult);
  }
  function unmount(root) {
    if (typeof root === 'string') root = g.document && g.document.querySelector(root);
    if (!root || !root.__omegaUIV2State) return { ok:false, code:'UI_V2_NOT_MOUNTED' };
    var state = root.__omegaUIV2State;
    unbindLiveRefreshEvents(root);
    disposeCurrentScreen(root, state);
    var main = root.querySelector && root.querySelector('[data-omega-v2-main]');
    var resource = g.OmegaUIV2ResourceMinistry;
    if (resource && typeof resource.unload === 'function' && main) {
      try { resource.unload(main); } catch (_) {}
    }
    state.resourceScopeActive = false;
    invalidatePendingRender(state);
    root.innerHTML = '';
    if (activeRoot === root) activeRoot = null;
    delete root.__omegaUIV2State;
    publishViewContext(null);
    root.classList.remove('omega-v2-app-root');
    return { ok:true };
  }

  g.OmegaUIV2App = Object.freeze({
    version:'1.1.0', mount:mount, render:render, navigate:navigate, back:back, openMinistry:openMinistry, openInternationalBanking:openInternationalBanking, openFinanceDashboard:openFinanceDashboard,
    openCentralBankDashboard:openCentralBankDashboard,
    getActiveContext:getActiveContext, unmount:unmount, destinations:ROUTES.slice(),
    liveRefreshEventNames:LIVE_REFRESH_EVENT_NAMES,
    renderCountryBehaviorPanel:countryBehaviorPanelMarkup
  });
})(typeof window !== 'undefined' ? window : globalThis);
