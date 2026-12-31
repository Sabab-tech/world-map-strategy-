/* OMEGA Unified Game Lifecycle: one clock, one save slot, one persistent HUD. */
(function (g) {
  'use strict';

  var SLOT = 'default';
  var SAVE_KEY = 'omega.game.save.' + SLOT;
  var DB_NAME = 'omega-game-save-db-v1';
  var DB_STORE = 'slots';
  var DAY_MS = 86400000;
  var STATE_SAVE_DEBOUNCE_MS = 1200;
  var STATE_SAVE_MAX_WAIT_MS = 8000;
  // At 1x, a day is 15 seconds. Periodic snapshots run every four days rather
  // than blocking every boundary; pause, visibility and exit still flush at once.
  var TURN_SAVE_INTERVAL_MS = 60000;
  var lastSavedTurn = -1;
  var lastSavedAt = 0;
  var stateSaveTimer = null;
  var stateSaveFirstAt = 0;
  var mutationRevision = 0;
  var persistedRevision = 0;
  var saveInProgress = false;
  var saveInFlightPromise = null;
  var saveQueued = false;
  var saveQueuedForce = false;
  var saveQueuedCommittedTurn = false;
  var saveQueuedDetachedSnapshot = false;
  var pendingExitFlush = false;
  var exitSaveStarted = false;
  var saveCount = 0;
  var lastSavedChecksum = null;
  var lastSavedStorage = null;
  var lastSaveError = null;
  var storagePersistence = 'UNKNOWN';
  var lifecycleFinalizerUnregister = null;
  var lastKnownSpeed = 1;
  var hiddenWasRunning = false;
  var hiddenSnapshotSaved = false;
  var restoreFailed = false;
  var restoreFinished = false;
  var restoredFromSave = false;
  var manualCommandInFlight = false;
  var checkpointRecoveryInProgress = false;
  var hudUpdateFrame = null;
  var hudUpdateTimer = null;
  var pendingResourceHudRefresh = false;
  var lastResourceHudCountry = null;
  var lastResourceHudTurn = -1;
  var saveStatus = 'AUTOSAVE READY';
  // Gameplay automation is opt-in after every boot and remains paused in the background.
  var backgroundRunsEnabled = false;

  function runtime() {
    return (g.Omega && (g.Omega.SimulationRuntime || g.Omega.Simulation)) || null;
  }

  function rootState() {
    var sim = runtime();
    return (sim && sim.world && sim.world.state) || (g.Game && g.Game.state) || g.gameState || {};
  }

  function countryCode(value) {
    if (value && typeof value === 'object') {
      value = value.iso3 || value.countryCode || value.countryId || value.code || value.id || value.alpha3;
    }
    var text = String(value == null ? '' : value).trim().toUpperCase();
    return text && text !== 'GLOBAL' && text !== 'WORLD' && text !== '[OBJECT OBJECT]' ? text : null;
  }

  function playerCountry(sim) {
    sim = sim || runtime();
    var session = sim && sim.world && sim.world.state && sim.world.state.simulation &&
      sim.world.state.simulation.session;
    var state = sim && sim.world && sim.world.state || (g.Game && g.Game.state) || g.gameState || {};
    var simulation = state && state.simulation || {};
    var game = g.Game || {};
    var candidates = [
      session && session.playerCountryId,
      simulation.playerCountryId,
      state && state.playerCountryId,
      state && state.playerCountryCode,
      game.playerCountryId,
      game.playerCountryCode,
      game.playerCountry,
      g.CountryIOS && g.CountryIOS.playerCountryId,
      g.currentPlayerCountry,
      sim && typeof sim.getPlayerCountryId === 'function' ? safeCall(function () { return sim.getPlayerCountryId(); }) : null,
      game.state && game.state.playerCountryId,
      game.state && game.state.playerCountryCode,
      g.CountryIOS && g.CountryIOS.activeCountry,
      game.currentActiveCountry,
      game.state && (game.state.countryId || game.state.countryCode),
      g.currentActiveCountry
    ];
    for (var i = 0; i < candidates.length; i++) {
      var value = countryCode(candidates[i]);
      if (value) return value;
    }
    return null;
  }

  function eventAffectsPlayerCountry(event) {
    var player = countryCode(playerCountry(runtime()));
    if (!player) return true;
    var detail = event && event.detail && typeof event.detail === 'object' ? event.detail : {};
    var affected = [];
    if (Array.isArray(detail.updatedCountryCodes)) {
      affected = detail.updatedCountryCodes.map(countryCode).filter(Boolean);
      return affected.indexOf(player) >= 0;
    }
    ['countryCode', 'countryId', 'iso3'].forEach(function (key) {
      var value = countryCode(detail[key]);
      if (value) affected.push(value);
    });
    if (!affected.length) {
      var legacyPlayerCode = countryCode(detail.playerCountryCode);
      if (legacyPlayerCode) affected.push(legacyPlayerCode);
    }
    // Older callers sometimes omit country identity. Preserve their refresh behavior.
    return !affected.length || affected.indexOf(player) >= 0;
  }

  function queuePlayerCountryHudUpdate(event) {
    if (eventAffectsPlayerCountry(event)) queueHudUpdate();
  }

  function safeCall(fn) {
    try { return fn(); } catch (_) { return null; }
  }

  function number(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function compact(value, maximumFractionDigits) {
    var n = number(value);
    if (n === null) return 'Not recorded';
    var abs = Math.abs(n);
    var divisor = 1;
    var suffix = '';
    if (abs >= 1e12) { divisor = 1e12; suffix = 'T'; }
    else if (abs >= 1e9) { divisor = 1e9; suffix = 'B'; }
    else if (abs >= 1e6) { divisor = 1e6; suffix = 'M'; }
    else if (abs >= 1e3) { divisor = 1e3; suffix = 'K'; }
    var decimals = maximumFractionDigits === undefined ? (suffix ? 2 : 0) : maximumFractionDigits;
    return (n / divisor).toLocaleString('en-US', {
      maximumFractionDigits: decimals,
      minimumFractionDigits: 0
    }) + suffix;
  }

  function money(value) {
    var n = number(value);
    if (n === null) return 'Not recorded';
    return (n < 0 ? '-$' : '$') + compact(Math.abs(n), 2);
  }

  function findCountryBucket(domain, country) {
    var root = rootState();
    var table = root && root[domain];
    if (!table || typeof table !== 'object') return null;
    var wanted = String(country || '').trim().toUpperCase();
    if (table[wanted] && typeof table[wanted] === 'object') return table[wanted];
    var keys = Object.keys(table);
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i]).trim().toUpperCase() === wanted && table[keys[i]] && typeof table[keys[i]] === 'object') {
        return table[keys[i]];
      }
    }
    return null;
  }

  function currentFinance(country) {
    var finance = g.OmegaFinanceMinistry;
    if (finance && typeof finance.getFinanceState === 'function') {
      return safeCall(function () { return finance.getFinanceState(country); });
    }
    return null;
  }

  function resourceInventory(country) {
    var integrated = g.ResourceMinistryEngine;
    if (integrated && typeof integrated.getIntegratedResourceState === 'function') {
      var snapshot = safeCall(function () { return integrated.getIntegratedResourceState(country); });
      if (snapshot && snapshot.inventory && typeof snapshot.inventory === 'object') return {
        inventory: snapshot.inventory,
        units: snapshot.inventoryUnits || {}
      };
    }
    var resource = findCountryBucket('resource', country);
    if (resource && resource.inventory && typeof resource.inventory === 'object') {
      return { inventory: resource.inventory, units: resource.inventoryUnits || {} };
    }
    return null;
  }

  function setText(selector, value) {
    var node = g.document && g.document.querySelector(selector);
    var text = String(value);
    if (node && node.textContent !== text) node.textContent = text;
  }

  function setSaveStatus(value) {
    saveStatus = String(value || 'AUTOSAVE READY');
    setText('[data-omega-save]', saveStatus);
    setText('#status-autosave', saveStatus);
  }

  function ensureTimeHudPlacement() {
    var doc = g.document;
    if (!doc || !doc.body || typeof doc.body.appendChild !== 'function') return false;
    var hud = typeof doc.getElementById === 'function'
      ? doc.getElementById('omega-global-time-hud') : null;
    if (!hud && typeof doc.querySelector === 'function') hud = doc.querySelector('#omega-global-time-hud');
    if (!hud) return false;
    if (hud.parentNode !== doc.body) doc.body.appendChild(hud);
    return hud.parentNode === doc.body;
  }

  function ensurePauseButton() {
    var doc = g.document;
    if (!doc || typeof doc.createElement !== 'function' || typeof doc.querySelector !== 'function') return false;
    var existing = doc.querySelector('[data-omega-action="pause"]');
    if (existing) return true;
    var controls = doc.querySelector('#omega-global-time-hud .ogth-controls');
    if (!controls || typeof controls.appendChild !== 'function') return false;
    var button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('data-omega-action', 'pause');
    button.setAttribute('aria-label', 'Pause game');
    button.setAttribute('title', 'Pause');
    button.textContent = 'Ⅱ';
    controls.appendChild(button);
    return true;
  }

  function updateControls(sim) {
    if (!g.document) return;
    var status = String(sim && sim.status || 'READY').toUpperCase();
    var running = status === 'RUNNING' && !(sim.clock && sim.clock.paused);
    var toggle = g.document.querySelector('[data-omega-action="toggle"]');
    var pause = g.document.querySelector('[data-omega-action="pause"]');
    var recoverableError = status === 'ERROR' && !!(sim && sim.clock && typeof sim.loadSlot === 'function');
    if (toggle) {
      var toggleLabel = running ? 'PAUSE TIME' : status === 'PAUSED' ? 'RESUME TIME' : status === 'ERROR' ? 'TIME ERROR' : 'START TIME';
      if (recoverableError) toggleLabel = 'RESTORE LAST COMPLETE DAY';
      toggle.textContent = running ? 'Ⅱ' : recoverableError ? '↶' : '▶';
      toggle.setAttribute('aria-label', recoverableError ? 'Restore last complete game day' :
        status === 'ERROR' ? 'Game unavailable' : running ? 'Pause game' :
          status === 'PAUSED' ? 'Resume game' : 'Start game');
      toggle.title = toggleLabel;
      toggle.setAttribute('aria-pressed', running ? 'true' : 'false');
    }
    if (pause) {
      pause.textContent = 'Ⅱ';
      pause.setAttribute('aria-label', 'Pause game');
      pause.title = 'Pause';
      pause.setAttribute('aria-pressed', running ? 'true' : 'false');
    }
    var effectiveSpeed = number(sim && sim.clock && sim.clock.speed);
    if (effectiveSpeed !== null && effectiveSpeed > 0) lastKnownSpeed = effectiveSpeed;
    var speedReadout = g.document.querySelector('[data-omega-speed-readout]');
    if (speedReadout) {
      var shownSpeed = effectiveSpeed !== null && effectiveSpeed > 0 ? effectiveSpeed : lastKnownSpeed;
      speedReadout.textContent = (shownSpeed === null ? '—' : String(Number(shownSpeed.toFixed(2)))) + '×';
    }
    var speedButtons = g.document.querySelectorAll('[data-omega-speed]');
    for (var i = 0; i < speedButtons.length; i++) {
      var speed = number(speedButtons[i].getAttribute('data-omega-speed'));
      speedButtons[i].classList.toggle('active', running && speed === effectiveSpeed);
    }
    var legacyButtons = g.document.querySelectorAll('.speed-btn');
    for (var j = 0; j < legacyButtons.length; j++) {
      var legacySpeed = number(legacyButtons[j].getAttribute('data-speed'));
      legacyButtons[j].classList.toggle('active', running ? legacySpeed === effectiveSpeed : legacySpeed === 0);
    }
    setText('[data-omega-game-status]', status);
    var manualBusy = manualCommandInFlight || !!(sim && sim.manualAdvanceInProgress);
    var countryReady = !!(sim && playerCountry(sim));
    // Keep the primary Play/Resume control usable so it can explain a missing
    // player selection instead of becoming a permanently disabled dead end.
    // Speed selectors and day-run actions remain guarded by countryReady.
    var clockUnavailable = status === 'ERROR' && !recoverableError;
    var speedUnavailable = manualBusy || !countryReady || clockUnavailable || status === 'ERROR';
    var clockButtons = g.document.querySelectorAll('[data-omega-speed], .speed-btn');
    for (var c = 0; c < clockButtons.length; c++) {
      clockButtons[c].disabled = speedUnavailable;
    }
    // The primary Play/Pause control must remain available during a manual batch:
    // a long day can be interrupted after its current atomic turn has committed.
    if (toggle) toggle.disabled = clockUnavailable;
    if (pause) pause.disabled = clockUnavailable || !running;
    var manualButtons = g.document.querySelectorAll('[data-omega-action="step-day"], [data-omega-action="advance-days"]');
    for (var m = 0; m < manualButtons.length; m++) {
      // Automatic turn flags are short-lived implementation locks, not UI state.
      // Keep manual controls reachable; beginManualAdvance() rejects a click while
      // frame/step is committing and re-enables naturally after its guard clears.
      manualButtons[m].disabled = !countryReady || manualBusy || status === 'ERROR';
    }
    var cancelButton = g.document.querySelector('[data-omega-action="cancel-advance"]');
    if (cancelButton) cancelButton.disabled = !manualBusy;
  }

  function updateClockProgress() {
    if (!g.document) return;
    var sim = runtime();
    var clock = sim && sim.clock;
    // accumulatorMs is accumulated real-time, not the in-game day duration.
    // The authoritative Simulation Clock commits one day per 15-second real-time interval.
    var realTimeStepMs = 15000;
    // While a day is committing, frame() queues elapsed wall time separately.
    // Include that queued time so the next-day bar does not appear frozen at 0-3%.
    var queuedDelta = sim && sim.frameInProgress ? (number(sim.pendingRealDeltaMs) || 0) : 0;
    var elapsed = Math.max(0, Math.min(realTimeStepMs,
      (number(clock && clock.accumulatorMs) || 0) + queuedDelta));
    var percent = Math.floor((elapsed / realTimeStepMs) * 100);
    var status = String(sim && sim.status || 'READY').toUpperCase();
    var running = status === 'RUNNING' && !(clock && clock.paused);
    var workloadApi = g.Omega && g.Omega.DailyWorkloadScheduler;
    // The clock ticks every 500 ms. Read only the small active-slice snapshot;
    // diagnostics() clones the complete last plan and is intentionally not used here.
    var activeSlice = workloadApi && typeof workloadApi.getActiveSlice === 'function'
      ? workloadApi.getActiveSlice() : null;
    var activeParticipant = sim && sim.activeTurnParticipant || null;
    var activeFinalizer = sim && sim.activeTurnFinalizer || null;
    var resourceStage = g.__OMEGA_RESOURCE_ECONOMY_ACTIVE_STAGE__ || null;
    var now = g.performance && typeof g.performance.now === 'function' ? g.performance.now() : Date.now();
    var activeWorkKind = '';
    var activeWorkId = '';
    var activeWorkSeconds = 0;
    if (activeSlice) {
      activeWorkKind = 'WORK';
      activeWorkId = String(activeSlice.id || activeSlice.label || 'DAILY').toUpperCase();
      activeWorkSeconds = Math.max(0, number(activeSlice.elapsedMs) || 0) / 1000;
    } else if (resourceStage) {
      activeWorkKind = 'WORK';
      activeWorkId = String(resourceStage.label || 'RESOURCE ECONOMY').toUpperCase();
      activeWorkSeconds = Math.max(0, now - (number(resourceStage.startedAt) || now)) / 1000;
    } else if (activeParticipant) {
      activeWorkKind = 'TURN';
      activeWorkId = String(activeParticipant.id || 'PARTICIPANT').toUpperCase();
      activeWorkSeconds = Math.max(0, now - (number(activeParticipant.startedAt) || now)) / 1000;
    } else if (activeFinalizer) {
      activeWorkKind = 'FINALIZER';
      activeWorkId = String(activeFinalizer.id || 'SAVE').toUpperCase();
      activeWorkSeconds = Math.max(0, now - (number(activeFinalizer.startedAt) || now)) / 1000;
    } else if (sim && sim.stepInProgress) {
      activeWorkKind = 'COMMIT';
      activeWorkId = 'DAY';
    }
    var bar = g.document.querySelector('[data-omega-clock-progress]');
    var fill = g.document.querySelector('[data-omega-clock-progress-fill]');
    var label = g.document.querySelector('[data-omega-clock-progress-label]');
    if (fill && fill.style) fill.style.width = percent + '%';
    var failureDetail = status === 'ERROR'
      ? String(sim && (sim.lastError || sim.world?.state?.simulation?.session?.lastError) || 'UNKNOWN')
        .replace(/\s+/g, ' ').slice(0, 120)
      : '';
    if (bar && typeof bar.setAttribute === 'function') {
      bar.setAttribute('aria-valuenow', String(percent));
      bar.setAttribute('aria-label', status === 'ERROR'
        ? 'Game clock stopped: ' + failureDetail
        : activeWorkKind
          ? activeWorkKind + ' ' + activeWorkId + (activeWorkSeconds > 0
            ? ' active for ' + activeWorkSeconds.toFixed(1) + ' seconds' : ' active') +
            '; next day progress ' + percent + '%'
          : 'Progress toward next game day: ' + percent + '%');
    }
    if (label) {
      var phase = status === 'ERROR' ? 'CLOCK ERROR · ' + failureDetail : activeWorkKind
        ? activeWorkKind + (activeWorkId ? ' ' + activeWorkId : '') +
          (activeWorkSeconds > 0 ? ' · ' + activeWorkSeconds.toFixed(1) + 's' : '')
        : running ? 'NEXT DAY' : 'DAY PROGRESS';
      label.textContent = phase + ' · ' + percent + '%';
    }
  }

  function updateHud(forceResourceHudRefresh) {
    var sim = runtime();
    if (!sim || !sim.clock || !g.document) return;
    var root = rootState();
    var turn = Math.max(0, Math.floor(number(sim.clock.turn) || 0));
    var isoDate = safeCall(function () { return sim.clock.simulationDate(); }) ||
      (root.simulation && root.simulation.date) || '';
    var date = String(isoDate).slice(0, 10);
    setText('[data-omega-game-date]', date || 'DATE NOT RECORDED');
    setText('[data-omega-game-day]', 'DAY ' + (turn + 1).toLocaleString('en-US') + ' · TURN ' + turn.toLocaleString('en-US'));
    setText('#status-clock', (date || 'DATE NOT RECORDED') + ' · DAY ' + (turn + 1).toLocaleString('en-US'));
    updateControls(sim);

    var country = playerCountry(sim);
    var turnInProgress = sim.stepInProgress === true;
    if (turnInProgress && forceResourceHudRefresh === true) pendingResourceHudRefresh = true;
    // Resource views must not rebuild from half-committed production/warehouse
    // state while a day is running. STEP_COMPLETED performs the final refresh.
    var refreshCountryResources = !turnInProgress && (pendingResourceHudRefresh === true ||
      forceResourceHudRefresh === true || (country || null) !== lastResourceHudCountry ||
      turn !== lastResourceHudTurn);
    if (refreshCountryResources && country && typeof g.updateGlobalResourceHUD === 'function') {
      try { g.updateGlobalResourceHUD(country); } catch (_) {}
    }

    var fm = country ? currentFinance(country) : null;
    var economyState = country ? findCountryBucket('economy', country) : null;
    var macroApi = g.OmegaMacroStabilityRuntime || (g.Omega && g.Omega.MacroStabilityRuntime) || null;
    var macro = country && macroApi && typeof macroApi.getIndicators === 'function'
      ? safeCall(function () { return macroApi.getIndicators(country); }) : null;
    var treasury = number(fm && fm.treasuryBalanceUsd);
    if (treasury === null) treasury = number(economyState && economyState.treasury);
    setText('[data-omega-treasury-readout]', treasury === null ? 'TREASURY NOT RECORDED' : 'TREASURY ' + money(treasury));
    var gdp = number(macro && macro.gdpUsd);
    if (gdp === null) gdp = number(economyState && (
      economyState.gdp ?? economyState.nominal_gdp ?? economyState.gdpCurrentUsd ??
      economyState.gdp_current_usd ?? economyState.gdpUsd ?? economyState.gdp_usd ?? economyState.GDP
    ));
    var budgetBalance = number(macro && macro.annualBudgetBalanceUsd);
    if (budgetBalance === null) budgetBalance = number(fm && fm.fiscalModel && fm.fiscalModel.annualBudgetBalanceUsd);
    if (budgetBalance === null) budgetBalance = number(economyState && (
      economyState.budget_balance ?? economyState.budgetBalanceUsd ?? economyState.annualBudgetBalanceUsd
    ));
    var stabilityScore = number(macro && macro.stabilityScore);
    var stabilityStatus = String(macro && macro.stabilityStatus || '').trim();
    var econNode = g.document.querySelector('[data-omega-economy]');
    if (econNode) {
      var scoreLabel = stabilityScore === null ? 'Not recorded' : stabilityScore.toFixed(1) + '/100';
      var economyText = (country || 'COUNTRY NOT SELECTED') +
        '  GDP ' + (gdp === null ? 'Not recorded' : money(gdp)) +
        '  Treasury ' + (treasury === null ? 'Not recorded' : money(treasury)) +
        '  Budget balance ' + (budgetBalance === null ? 'Not recorded' : money(budgetBalance)) +
        '  Stability ' + scoreLabel + (stabilityStatus ? ' · ' + stabilityStatus : '');
      if (econNode.textContent !== economyText) econNode.textContent = economyText;
      var economyTitle = 'GDP, Treasury, annual budget balance and macro stability are read from the selected country Finance/Macro Stability game state. Missing values remain Not recorded.';
      if (econNode.title !== economyTitle) econNode.title = economyTitle;
    }

    var assetNode = g.document.querySelector('[data-omega-assets]');
    if (assetNode && refreshCountryResources) {
      var values = [];
      var inventory = country ? resourceInventory(country) : null;
      if (inventory) {
        var rows = Object.keys(inventory.inventory).filter(function (key) {
          return number(inventory.inventory[key]) !== null;
        }).sort(function (a, b) {
          return a.localeCompare(b);
        });
        for (var i = 0; i < rows.length && values.length < 4; i++) {
          var key = rows[i];
          var label = key.replace(/_/g, ' ');
          var amount = compact(inventory.inventory[key], 2);
          var unit = inventory.units && inventory.units[key] ? ' ' + inventory.units[key] : '';
          values.push(label + ' ' + amount + unit);
        }
      }
      var population = country ? findCountryBucket('population', country) : null;
      var manpower = number(population && (population.active_manpower ?? population.manpower ?? population.activePersonnel));
      if (manpower !== null) values.unshift('Manpower ' + compact(manpower));
      var economyBucket = country ? findCountryBucket('economy', country) : null;
      var energy = number(economyBucket && (economyBucket.energyProduction ?? economyBucket.energyProduced ?? economyBucket.electricityProduction));
      if (energy !== null) values.push('Energy ' + compact(energy) + (economyBucket.energyUnit || economyBucket.powerUnit ? ' ' + (economyBucket.energyUnit || economyBucket.powerUnit) : ''));
      var assetsText = values.length ? values.slice(0, 5).join('  ·  ') : 'Assets/resources not recorded';
      if (assetNode.textContent !== assetsText) assetNode.textContent = assetsText;
    }
    if (refreshCountryResources) {
      lastResourceHudCountry = country || null;
      lastResourceHudTurn = turn;
      pendingResourceHudRefresh = false;
    }
    updateClockProgress();
  }
  // Finance, resource and turn events can arrive in bursts during one day.
  // Coalesce their presentation work to one refresh per browser frame.
  function queueHudUpdate(forceResourceHudRefresh) {
    if (forceResourceHudRefresh === true) pendingResourceHudRefresh = true;
    if (hudUpdateFrame !== null || hudUpdateTimer !== null) return;
    var flush = function () {
      hudUpdateFrame = null;
      hudUpdateTimer = null;
      var refreshResources = pendingResourceHudRefresh;
      pendingResourceHudRefresh = false;
      updateHud(refreshResources);
    };
    if (typeof g.requestAnimationFrame === 'function') {
      hudUpdateFrame = g.requestAnimationFrame(flush);
      return;
    }
    if (typeof g.setTimeout === 'function') {
      hudUpdateTimer = g.setTimeout(flush, 0);
      return;
    }
    var refreshResources = pendingResourceHudRefresh;
    pendingResourceHudRefresh = false;
    updateHud(refreshResources);
  }

  function openDb() {
    return new Promise(function (resolve, reject) {
      if (!g.indexedDB) { reject(new Error('INDEXED_DB_UNAVAILABLE')); return; }
      var request;
      try { request = g.indexedDB.open(DB_NAME, 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'slot' });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('INDEXED_DB_OPEN_FAILED')); };
      request.onblocked = function () { reject(new Error('INDEXED_DB_BLOCKED')); };
    });
  }

  function readIndexedSave() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readonly');
        var request = tx.objectStore(DB_STORE).get(SLOT);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () { reject(request.error || new Error('INDEXED_DB_READ_FAILED')); };
        tx.oncomplete = function () { db.close(); };
        tx.onerror = function () { db.close(); reject(tx.error || new Error('INDEXED_DB_READ_FAILED')); };
      });
    });
  }

  // Legacy lifecycle IndexedDB is read-only from this version onward. New saves
  // use Simulation.saveSlot(), which owns the canonical IndexedDB slot and checksum.
  function isSimulationRunning(sim) {
    return !!(sim && String(sim.status || '').toUpperCase() === 'RUNNING' &&
      !(sim.clock && sim.clock.paused));
  }

  // A detached checkpoint briefly duplicates the full authoritative world.
  // Avoid that second object graph on constrained devices; saveSlot then keeps
  // its normal barrier active while the bounded serializer persists the live root.
  function isConstrainedSaveDevice() {
    var nav = g.navigator || {};
    var userAgent = String(nav.userAgent || '');
    var memory = number(nav.deviceMemory);
    var cores = number(nav.hardwareConcurrency);
    return /Android|Mobile|iPhone|iPad/i.test(userAgent) ||
      (memory !== null && memory <= 4) ||
      (cores !== null && cores <= 4);
  }

  function writeSnapshotNow(options) {
    options = options || {};
    var sim = runtime();
    if (!sim || typeof sim.saveSlot !== 'function') return Promise.resolve(false);
    if (restoreFailed && !options.force) return Promise.resolve(false);
    if (!playerCountry(sim)) return Promise.resolve(false);
    if (String(sim.status || '').toUpperCase() === 'ERROR' && !options.allowErrorCheckpoint) {
      setSaveStatus('GAME ERROR · LAST COMPLETE SAVE PRESERVED');
      return Promise.resolve(false);
    }
    // A snapshot must represent a coherent turn. Exit requests made mid-turn are
    // remembered and flushed by the finalizer after every sector has completed.
    if (sim.stepInProgress && !options.committedTurn) {
      if (options.force) pendingExitFlush = true;
      setSaveStatus(lastSavedAt ? 'LAST COMPLETE TURN PRESERVED' : 'SAVE DEFERRED · TURN IN PROGRESS');
      return Promise.resolve(false);
    }

    var revisionAtStart = mutationRevision;
    var turn = Math.max(0, Math.floor(number(sim.clock && sim.clock.turn) || 0));
    var operation;
    try {
      // The canonical API serializes once and writes asynchronously to IndexedDB.
      // It avoids the previous deep-clone + JSON.stringify + synchronous localStorage
      // sequence on every small domain event.
      saveInProgress = true;
      operation = sim.saveSlot(SLOT, {
        synchronousLocalStorage: options.synchronousLocalStorage === true,
        detachedSnapshot: options.detachedSnapshot === true
      });
    } catch (error) {
      lastSaveError = String(error && error.message || error);
      setSaveStatus('SAVE FAILED · LAST COMPLETE SAVE PRESERVED');
      return Promise.resolve(false);
    } finally {
      saveInProgress = false;
    }

    setSaveStatus('SAVING DEVICE SAVE…');
    var flight;
    flight = Promise.resolve(operation).then(function (result) {
      if (!result || result.ok !== true) throw new Error('CANONICAL_SAVE_NOT_CONFIRMED');
      lastSavedTurn = Math.max(0, Math.floor(number(result.turn) === null ? turn : number(result.turn)));
      lastSavedAt = Date.now();
      persistedRevision = Math.max(persistedRevision, revisionAtStart);
      lastSavedStorage = result.storage || 'CANONICAL';
      lastSavedChecksum = result.checksum || null;
      lastSaveError = null;
      saveCount += 1;
      if (persistedRevision >= mutationRevision) {
        pendingExitFlush = false;
        stateSaveFirstAt = 0;
      }
      setSaveStatus('AUTO-SAVED · DAY ' + (lastSavedTurn + 1));
      return true;
    }).catch(function (error) {
      lastSaveError = String(error && error.message || error);
      setSaveStatus('SAVE FAILED · LAST COMPLETE SAVE PRESERVED');
      return false;
    }).then(function (saved) {
      if (saveInFlightPromise === flight) saveInFlightPromise = null;
      if (!saved) {
        // Do not spin on a failing storage device. A later mutation, explicit
        // pause, or exit will retry without risking the previous good checkpoint.
        saveQueued = false;
        saveQueuedForce = false;
        saveQueuedCommittedTurn = false;
        saveQueuedDetachedSnapshot = false;
        return false;
      }

      var needsLatest = saveQueued || mutationRevision > persistedRevision || pendingExitFlush;
      var forceLatest = saveQueuedForce || pendingExitFlush;
      // A follow-up snapshot is authorized only by a later committed-turn
      // request. Never inherit the previous save's committedTurn flag while
      // a new day may already be mutating the authoritative world.
      var committedLatest = saveQueuedCommittedTurn;
      var detachedLatest = saveQueuedDetachedSnapshot;
      saveQueued = false;
      saveQueuedForce = false;
      saveQueuedCommittedTurn = false;
      saveQueuedDetachedSnapshot = false;
      if (needsLatest) {
        if (sim.stepInProgress && !committedLatest) {
          if (forceLatest) pendingExitFlush = true;
          return true;
        }
        if (forceLatest || committedLatest) {
          return writeSnapshotNow({
            force: forceLatest,
            committedTurn: committedLatest,
            detachedSnapshot: detachedLatest,
            synchronousLocalStorage: options.synchronousLocalStorage === true
          });
        }
        // Routine changes remain debounced rather than starting another
        // full-world serialization immediately after the current checkpoint.
        armStateSaveTimer();
      }
      return true;
    });
    saveInFlightPromise = flight;
    return flight;
  }

  function saveNow(options) {
    options = options || {};
    if (checkpointRecoveryInProgress && options.recoveryWrite !== true) return Promise.resolve(false);
    var sim = runtime();
    if (!sim || typeof sim.saveSlot !== 'function') return Promise.resolve(false);
    if (saveInProgress) return saveInFlightPromise || Promise.resolve(true);
    if (sim.stepInProgress && !options.committedTurn) {
      if (options.force) pendingExitFlush = true;
      return Promise.resolve(false);
    }
    if (!options.force && mutationRevision <= persistedRevision) return Promise.resolve(true);
    if (saveInFlightPromise && options.synchronousLocalStorage !== true) {
      saveQueued = true;
      if (options.force) saveQueuedForce = true;
      if (options.committedTurn) saveQueuedCommittedTurn = true;
      if (options.detachedSnapshot) saveQueuedDetachedSnapshot = true;
      return saveInFlightPromise;
    }
    return writeSnapshotNow(options);
  }
  saveNow.lastLocalSaved = false;
  saveNow.lastBackupPromise = Promise.resolve(false);

  function parseLocalSave() {
    try {
      if (!g.localStorage) return null;
      var raw = g.localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? { slot: 'local', snapshot: parsed, savedAt: 0 } : null;
    } catch (_) { return null; }
  }

  function savedTurn(candidate) {
    return Math.max(0, Math.floor(number(candidate && candidate.snapshot && candidate.snapshot.clock && candidate.snapshot.clock.turn) || 0));
  }

  function syncSelectedCountry(country) {
    if (!country) return;
    try {
      if (g.Game) {
        g.Game.currentActiveCountry = country;
        if (typeof g.Game.playerCountry === 'string' || g.Game.playerCountry == null) g.Game.playerCountry = country;
      }
    } catch (_) {}
    try { if (g.CountryIOS) g.CountryIOS.activeCountry = country; } catch (_) {}
    try { g.currentActiveCountry = country; } catch (_) {}
  }

  function loadCandidate(sim, candidate) {
    if (!candidate || !candidate.snapshot) return false;
    try {
      sim.loadState(candidate.snapshot);
      var country = playerCountry(sim);
      if (!country) throw new Error('SAVED_PLAYER_COUNTRY_MISSING');
      syncSelectedCountry(country);
      lastSavedTurn = savedTurn(candidate);
      lastSavedAt = Date.now();
      setSaveStatus('SAVE RESTORED · DAY ' + (lastSavedTurn + 1));
      return true;
    } catch (error) {
      return false;
    }
  }

  async function restoreOnReady() {
    if (restoreFinished) return;
    var sim = runtime();
    if (!sim || !sim.clock || typeof sim.loadSlot !== 'function') return;
    var authoritativeState = (g.Game && g.Game.state) || g.gameState;
    if (!g.Omega || !g.Omega.App || !authoritativeState || sim.world.state !== authoritativeState) return;
    restoreFinished = true;

    var restored = false;
    var canonicalError = null;
    var candidates = [];
    try {
      await sim.loadSlot(SLOT);
      var canonicalCountry = playerCountry(sim);
      if (!canonicalCountry) throw new Error('SAVED_PLAYER_COUNTRY_MISSING');
      syncSelectedCountry(canonicalCountry);
      lastSavedTurn = Math.max(0, Math.floor(number(sim.clock && sim.clock.turn) || 0));
      lastSavedAt = Date.now();
      persistedRevision = mutationRevision;
      lastSavedStorage = 'CANONICAL';
      restored = true;
    } catch (error) {
      canonicalError = error;
    }

    // Compatibility migration: the former lifecycle runtime stored an envelope
    // in omega-game-save-db-v1. Existing localStorage saves share the canonical
    // slot key and are already handled by Simulation.loadSlot().
    if (!restored) {
      // Keep the legacy localStorage record as a recovery candidate too:
      // an unreadable newer IndexedDB slot must not prevent restoring an older
      // valid local checkpoint.
      var local = parseLocalSave();
      if (local) candidates.push(local);
      var indexed = null;
      try { indexed = await readIndexedSave(); } catch (_) {}
      if (indexed && indexed.snapshot) candidates.push(indexed);
      candidates.sort(function (a, b) {
        var turnDifference = savedTurn(b) - savedTurn(a);
        if (turnDifference) return turnDifference;
        return (number(b.savedAt) || 0) - (number(a.savedAt) || 0);
      });
      for (var i = 0; i < candidates.length; i++) {
        if (loadCandidate(sim, candidates[i])) { restored = true; break; }
      }
    }

    var canonicalMissing = canonicalError &&
      /^SAVE_SLOT_NOT_FOUND:/.test(String(canonicalError.message || canonicalError)) &&
      !/INDEXEDDB:/.test(String(canonicalError.message || canonicalError));
    if (!restored && (candidates.length || (canonicalError && !canonicalMissing))) {
      restoreFailed = true;
      setSaveStatus('SAVE RESTORE FAILED · PRESERVED');
      updateHud();
      return;
    }

    if (restored) {
      restoredFromSave = true;
      var savedStatus = String(sim.status || '').toUpperCase();
      var savedSpeed = number(sim.clock.speed);
      if (savedStatus === 'ERROR') {
        backgroundRunsEnabled = false;
        setSaveStatus('GAME ERROR · LAST COMPLETE SAVE PRESERVED');
        updateHud();
        return;
      }
      if (savedSpeed !== null && savedSpeed > 0) lastKnownSpeed = savedSpeed;
      backgroundRunsEnabled = false;
      try { sim.clock.setSpeed(0); } catch (_) {}
      try {
        if (typeof sim.pauseSession === 'function') sim.pauseSession();
        else sim.status = 'PAUSED';
      } catch (_) { sim.status = 'PAUSED'; }
      updateHud();
      var restoredSave = await saveNow({ force: true });
      if (!restoredSave) setSaveStatus('SAVE FAILED · LAST COMPLETE SAVE PRESERVED');
      else setSaveStatus('BACKGROUND SYSTEMS PAUSED · PRESS PLAY TO RESUME');
      return;
    }

    var country = playerCountry(sim);
    if (country) {
      syncSelectedCountry(country);
      try {
        var session = sim.world && sim.world.state && sim.world.state.simulation &&
          sim.world.state.simulation.session;
        if ((!session || !session.playerCountryId) && typeof sim.createSession === 'function') {
          sim.createSession({ playerCountryId: country });
        }
        try { sim.clock.setSpeed(0); } catch (_) {}
        if (typeof sim.pauseSession === 'function') sim.pauseSession();
        else sim.status = 'PAUSED';
        backgroundRunsEnabled = false;
        lastKnownSpeed = 1;
        updateHud();
        var initialSave = await saveNow({ force: true });
        setSaveStatus(initialSave
          ? 'BACKGROUND SYSTEMS PAUSED · PRESS PLAY TO RESUME'
          : 'SAVE FAILED · LAST COMPLETE SAVE PRESERVED');
      } catch (error) {
        backgroundRunsEnabled = false;
        setSaveStatus('CLOCK READY · SELECT COUNTRY');
      }
    } else {
      backgroundRunsEnabled = false;
      setSaveStatus('SELECT COUNTRY TO START');
    }
    updateHud();
  }

  function setSpeed(value, explicitStart) {
    var sim = runtime();
    var speed = number(value);
    if (!sim || !sim.clock || speed === null || speed < 0 || speed > 8) return false;
    // Never turn an error checkpoint into an apparently healthy paused session.
    if (String(sim.status || '').toUpperCase() === 'ERROR') {
      setSaveStatus('GAME ERROR · LAST COMPLETE SAVE PRESERVED');
      updateHud();
      return false;
    }
    if (speed === 0) {
      lastKnownSpeed = number(sim.clock.speed) > 0 ? sim.clock.speed : lastKnownSpeed;
      backgroundRunsEnabled = false;
      try { sim.clock.setSpeed(0); } catch (_) {}
      try { if (typeof sim.pauseSession === 'function') sim.pauseSession(); } catch (_) {}
      saveNow({ force: true, synchronousLocalStorage: true });
      updateHud();
      setSaveStatus('BACKGROUND SYSTEMS PAUSED · PRESS PLAY TO RESUME');
      return true;
    }
    lastKnownSpeed = speed;
    try { sim.clock.setSpeed(speed); } catch (_) { return false; }
    var country = playerCountry(sim);
    if (!country) {
      backgroundRunsEnabled = false;
      setSaveStatus('SELECT COUNTRY TO START');
      updateHud();
      return false;
    }
    syncSelectedCountry(country);
    try {
      var status = String(sim.status || '').toUpperCase();
      var needsEngineWake = false;
      if (status === 'PAUSED') {
        sim.resumeSession({ playerCountryId: country });
        needsEngineWake = true;
      } else if (status !== 'RUNNING' || explicitStart) {
        sim.startSession({ playerCountryId: country });
        needsEngineWake = true;
      }
      if (sim.clock.speed !== speed) sim.clock.setSpeed(speed);
      if (needsEngineWake) {
        var clockApp = g.Omega && g.Omega.App;
        if (clockApp && typeof clockApp.resumeSimulationLoop === 'function') {
          safeCall(function () { clockApp.resumeSimulationLoop(); });
        }
      }
      backgroundRunsEnabled = true;
      setSaveStatus('GAME RUNNING · AUTOSAVE ON');
      // restoreOnReady() has already loaded or written the session checkpoint.
      // Re-serializing the full world just because Play was pressed queues a
      // duplicate save behind that checkpoint and can stall the next day.
      if (restoreFailed) { restoreFailed = false; saveNow({ force: true }); }
      updateHud();
      return true;
    } catch (error) {
      backgroundRunsEnabled = false;
      setSaveStatus('CLOCK ERROR · ' + String(error && error.message || error).slice(0, 48));
      updateHud();
      return false;
    }
  }

  async function recoverFromLastCompleteCheckpoint() {
    var sim = runtime();
    if (!sim || !sim.clock || typeof sim.loadSlot !== 'function' || checkpointRecoveryInProgress) return false;
    if (sim.stepInProgress || sim.frameInProgress || sim.manualAdvanceInProgress) {
      setSaveStatus('WAIT FOR CURRENT DAY TO SETTLE');
      updateHud();
      return false;
    }

    checkpointRecoveryInProgress = true;
    backgroundRunsEnabled = false;
    if (stateSaveTimer !== null) {
      try { g.clearTimeout(stateSaveTimer); } catch (_) {}
      stateSaveTimer = null;
    }
    stateSaveFirstAt = 0;
    // Discard only queued writes. An already-started coherent write is allowed
    // to finish before a checkpoint is restored, so it cannot race the recovery.
    saveQueued = false;
    saveQueuedForce = false;
    saveQueuedCommittedTurn = false;
    saveQueuedDetachedSnapshot = false;

    try {
      if (saveInFlightPromise) await saveInFlightPromise;

      var restored = false;
      var canonicalError = null;
      try {
        await sim.loadSlot(SLOT);
        if (String(sim.status || '').toUpperCase() === 'ERROR') {
          throw new Error('CANONICAL_CHECKPOINT_IS_IN_ERROR_STATE');
        }
        var canonicalCountry = playerCountry(sim);
        if (!canonicalCountry) throw new Error('SAVED_PLAYER_COUNTRY_MISSING');
        syncSelectedCountry(canonicalCountry);
        lastSavedTurn = Math.max(0, Math.floor(number(sim.clock && sim.clock.turn) || 0));
        lastSavedAt = Date.now();
        lastSavedStorage = 'CANONICAL';
        restored = true;
      } catch (error) {
        canonicalError = error;
      }

      // The older local and lifecycle IndexedDB backups are recovery sources
      // only. Never load a checkpoint that already records an ERROR state.
      if (!restored) {
        var candidates = [];
        var local = parseLocalSave();
        if (local) candidates.push(local);
        var indexed = null;
        try { indexed = await readIndexedSave(); } catch (_) {}
        if (indexed && indexed.snapshot) candidates.push(indexed);
        candidates.sort(function (a, b) {
          var turnDifference = savedTurn(b) - savedTurn(a);
          if (turnDifference) return turnDifference;
          return (number(b.savedAt) || 0) - (number(a.savedAt) || 0);
        });
        for (var i = 0; i < candidates.length; i++) {
          var snapshot = candidates[i] && candidates[i].snapshot;
          var session = snapshot && snapshot.worldState && snapshot.worldState.simulation &&
            snapshot.worldState.simulation.session;
          var snapshotStatus = String(snapshot && snapshot.status || '').toUpperCase();
          var sessionStatus = String(session && session.status || '').toUpperCase();
          if (snapshotStatus === 'ERROR' || sessionStatus === 'ERROR' ||
              !countryCode(session && session.playerCountryId)) continue;
          if (loadCandidate(sim, candidates[i]) && String(sim.status || '').toUpperCase() !== 'ERROR') {
            lastSavedStorage = candidates[i].slot === 'local' ? 'LOCAL_BACKUP' : 'LEGACY_INDEXEDDB_BACKUP';
            restored = true;
            break;
          }
        }
      }

      if (!restored) {
        throw canonicalError || new Error('NO_VALID_LAST_COMPLETE_CHECKPOINT');
      }

      var country = playerCountry(sim);
      if (!country) throw new Error('RESTORED_PLAYER_COUNTRY_MISSING');
      syncSelectedCountry(country);
      var savedSpeed = number(sim.clock && sim.clock.speed);
      if (savedSpeed !== null && savedSpeed > 0) lastKnownSpeed = savedSpeed;
      try { sim.clock.setSpeed(0); } catch (_) {}
      if (typeof sim.pauseSession === 'function') sim.pauseSession();
      else sim.status = 'PAUSED';
      if (String(sim.status || '').toUpperCase() === 'ERROR') {
        throw new Error('RESTORED_CHECKPOINT_COULD_NOT_BE_PAUSED');
      }

      restoredFromSave = true;
      restoreFailed = false;
      mutationRevision += 1;
      if (stateSaveTimer !== null) {
        try { g.clearTimeout(stateSaveTimer); } catch (_) {}
        stateSaveTimer = null;
      }
      stateSaveFirstAt = 0;
      var saved = await saveNow({ force: true, recoveryWrite: true });
      var recoveredTurn = Math.max(0, Math.floor(number(sim.clock && sim.clock.turn) || 0));
      setSaveStatus(saved
        ? 'LAST COMPLETE DAY RESTORED · DAY ' + (recoveredTurn + 1) + ' · PRESS PLAY'
        : 'LAST COMPLETE DAY RESTORED · SAVE PENDING');
      updateHud();
      return true;
    } catch (error) {
      var detail = String(error && error.message || error).replace(/\s+/g, ' ').slice(0, 90);
      setSaveStatus('RECOVERY FAILED · ' + detail);
      updateHud();
      return false;
    } finally {
      checkpointRecoveryInProgress = false;
    }
  }

  function beginManualAdvance(turns) {
    var sim = runtime();
    var count = number(turns);
    if (!Number.isSafeInteger(count) || count < 1) {
      setSaveStatus('ENTER A WHOLE NUMBER OF DAYS · 1 TO MAX SAFE INTEGER');
      setText('[data-omega-manual-progress]', 'INVALID DAY COUNT');
      updateHud();
      return false;
    }
    if (!sim || typeof sim.advance !== 'function' || manualCommandInFlight) return false;
    if (String(sim.status || '').toUpperCase() === 'ERROR') {
      setSaveStatus('GAME ERROR · FIX FAILED SYSTEM BEFORE TESTING');
      updateHud();
      return false;
    }
    if (!playerCountry(sim)) {
      setSaveStatus('SELECT COUNTRY TO TEST TIME');
      updateHud();
      return false;
    }
    if (sim.frameInProgress || sim.stepInProgress || sim.manualAdvanceInProgress) {
      setSaveStatus('CURRENT DAY IS STILL COMMITTING · TRY AGAIN');
      updateHud();
      return false;
    }
    // Manual runs begin from a paused clock and always use the canonical day pipeline.
    if (String(sim.status || '').toUpperCase() !== 'PAUSED' || !(sim.clock && sim.clock.paused)) setSpeed(0);
    manualCommandInFlight = true;
    setText('[data-omega-manual-progress]', 'RUNNING · 0/' + count + ' DAYS');
    updateHud();
    Promise.resolve(sim.advance(count, { yieldEvery: 1 })).then(function (result) {
      if (result && result.status === 'INVALID') setSaveStatus('INVALID DAY COUNT · USE A SAFE WHOLE NUMBER');
      else if (result && result.status === 'ERROR') setSaveStatus('TIME TEST FAILED · INSPECT DIAGNOSTICS');
      else if (result && result.cancelled) setSaveStatus('MANUAL ADVANCE CANCELLED · ' + result.steps + ' DAYS COMMITTED');
      else setSaveStatus('MANUAL ADVANCE COMPLETE · ' + (result && result.steps || 0) + ' DAYS');
      var progress = result && result.status === 'INVALID' ? 'INVALID' :
        (result && result.cancelled ? 'CANCELLED' : (result && result.status === 'ERROR' ? 'ERROR' : 'COMPLETE'));
      setText('[data-omega-manual-progress]', progress + ' · ' + (result && result.steps || 0) + '/' + count + ' DAYS');
      updateHud();
      // The committed-turn finalizer is the normal durable checkpoint owner.
      // Avoid serializing and persisting the same completed day a second time.
      // A final forced write is still required when the last day was deferred by
      // the running-session save throttle or newer mutations remain unpersisted.
      var committedTurn = Math.max(0, Math.floor(number(sim.clock && sim.clock.turn) || 0));
      var checkpointAlreadyCurrent = lastSavedTurn >= committedTurn &&
        mutationRevision <= persistedRevision && !pendingExitFlush && !saveInFlightPromise;
      return checkpointAlreadyCurrent ? Promise.resolve(true) : saveNow({ force: true });
    }).catch(function (error) {
      setSaveStatus('MANUAL ADVANCE FAILED · ' + String(error && error.message || error).slice(0, 42));
      setText('[data-omega-manual-progress]', 'FAILED · INSPECT DIAGNOSTICS');
      updateHud();
    }).finally(function () {
      manualCommandInFlight = false;
      updateHud();
    });
    return true;
  }

  function cancelManualAdvance() {
    var sim = runtime();
    if (!sim || typeof sim.cancelAdvance !== 'function' || !sim.cancelAdvance()) return false;
    setText('[data-omega-manual-progress]', 'CANCELLING AFTER CURRENT DAY…');
    updateHud();
    return true;
  }

  function toggleTimeDiagnostics() {
    var panel = g.document && g.document.querySelector('[data-omega-diagnostics]');
    var sim = runtime();
    if (!panel || !sim) return false;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      var report = {
        simulation: typeof sim.diagnostics === 'function' ? sim.diagnostics() : null,
        scheduler: g.Omega && g.Omega.WorldSimulationScheduler && typeof g.Omega.WorldSimulationScheduler.diagnostics === 'function'
          ? g.Omega.WorldSimulationScheduler.diagnostics() : null,
        dailyWorkload: g.Omega && g.Omega.DailyWorkloadScheduler && typeof g.Omega.DailyWorkloadScheduler.diagnostics === 'function'
          ? g.Omega.DailyWorkloadScheduler.diagnostics() : null,
        lifecycle: {
          saveStatus: saveStatus, savePending: !!saveInFlightPromise || !!saveQueued,
          savedTurn: lastSavedTurn, savedStorage: lastSavedStorage, restoreFinished: restoreFinished,
          restoreFailed: restoreFailed, manualCommandInFlight: manualCommandInFlight
        }
      };
      panel.textContent = JSON.stringify(report, null, 2);
    }
    return true;
  }

  function queueTurnSave() {
    queueHudUpdate();
  }

  function armStateSaveTimer() {
    if (stateSaveTimer !== null) {
      try { g.clearTimeout(stateSaveTimer); } catch (_) {}
      stateSaveTimer = null;
    }
    var sim = runtime();
    if (!sim || mutationRevision <= persistedRevision || restoreFailed) return;
    var now = Date.now();
    if (!stateSaveFirstAt) stateSaveFirstAt = now;
    var dueAt = Math.min(now + STATE_SAVE_DEBOUNCE_MS, stateSaveFirstAt + STATE_SAVE_MAX_WAIT_MS);
    if (isSimulationRunning(sim) && lastSavedAt) {
      dueAt = Math.max(dueAt, lastSavedAt + TURN_SAVE_INTERVAL_MS);
    }
    stateSaveTimer = g.setTimeout(function () {
      stateSaveTimer = null;
      var current = runtime();
      if (!current || mutationRevision <= persistedRevision || restoreFailed) {
        stateSaveFirstAt = 0;
        return;
      }
      if (current.stepInProgress) return; // The committed-turn finalizer owns this checkpoint.
      if (isSimulationRunning(current) && lastSavedAt &&
          Date.now() - lastSavedAt < TURN_SAVE_INTERVAL_MS) {
        armStateSaveTimer();
        return;
      }
      stateSaveFirstAt = 0;
      // While the clock is running, this timer fires between committed turns.
      // Standard devices detach a checkpoint and persist it in the background.
      // On constrained devices, stream from the authoritative root instead
      // of cloning a second full-world object graph. The simulation save
      // barrier now lasts only until serialization/compression has finished;
      // IndexedDB durability continues in the background.
      saveNow({
        detachedSnapshot: isSimulationRunning(current) && !isConstrainedSaveDevice()
      });
    }, Math.max(0, dueAt - now));
  }

  function scheduleStateSave() {
    if (saveInProgress || checkpointRecoveryInProgress) return;
    mutationRevision += 1;
    var sim = runtime();
    // Preserve revisions during a turn; only the finalizer may snapshot a
    // fully-applied day. A timer is armed after the pipeline releases its lock.
    if (sim && sim.stepInProgress) return;
    armStateSaveTimer();
  }

  function installMutationEventSaveBridge() {
    if (g.__OMEGA_AUTOSAVE_MUTATION_EVENT_BRIDGE_V1__ || typeof g.dispatchEvent !== 'function') return;
    var nativeDispatch = g.dispatchEvent;
    var mutationEvent = /(?:_STATE_CHANGED|_STATE_UPDATED|_UPDATED|_APPLIED|_COMPLETED|_SETTLED|_ENACTED|_VOTED|_CREATED|_DELETED|_REMOVED|_SAVED|_TRANSFERRED|_COMMITTED|_RECONCILED|_EXECUTED|_REGISTERED|_ADDED|_CANCELLED|_CANCELED|_PROCESSED|_RESOLVED|_ACCEPTED|_SELECTED)$/;
    g.dispatchEvent = function (event) {
      var result = nativeDispatch.call(this, event);
      var type = String(event && event.type || '');
      if (mutationEvent.test(type)) scheduleStateSave();
      return result;
    };
    g.__OMEGA_AUTOSAVE_MUTATION_EVENT_BRIDGE_V1__ = true;
  }

  function onCountryContextChanged(event) {
    var detail = event && event.detail || {};
    // A map selection is the explicit player-country choice during a fresh game.
    // Opening a ministry is only a view change and must never switch ownership.
    if (detail.source !== 'map-country-selection') {
      updateHud();
      return;
    }
    var selectedCountry = countryCode(detail.countryId || detail.country);
    if (!selectedCountry || !/^[A-Z]{3}$/.test(selectedCountry)) {
      updateHud();
      return;
    }
    var sim = runtime();
    if (!sim || !sim.clock || typeof sim.createSession !== 'function') {
      updateHud();
      return;
    }

    var status = String(sim.status || 'READY').toUpperCase();
    var session = sim.world && sim.world.state && sim.world.state.simulation &&
      sim.world.state.simulation.session;
    var turn = Math.max(0, Math.floor(number(sim.clock.turn) || 0));
    var lastCommittedTurn = number(session && session.lastCommittedTurn);
    var createdTurn = number(session && session.createdTurn);
    var gameplayAlreadyStarted = turn > 0 ||
      (lastCommittedTurn !== null && lastCommittedTurn > 0) ||
      (createdTurn !== null && createdTurn > 0) ||
      number(sim.stepCount) > 0;

    // Never replace a restored checkpoint, a running/error/stopped game, or a
    // session after its first committed day. The default USA context is only a
    // boot placeholder until the player explicitly chooses a country on the map.
    if (restoredFromSave || restoreFailed || gameplayAlreadyStarted ||
        (status !== 'READY' && status !== 'PAUSED')) {
      updateHud();
      return;
    }

    var currentCountry = countryCode(session && session.playerCountryId);
    if (currentCountry === selectedCountry) {
      syncSelectedCountry(selectedCountry);
      updateHud();
      return;
    }

    try {
      sim.createSession({ playerCountryId: selectedCountry, startTurn: turn });
      if (typeof sim.pauseSession === 'function') sim.pauseSession();
      else sim.status = 'PAUSED';
      syncSelectedCountry(selectedCountry);
      setSaveStatus('PLAYER COUNTRY SELECTED · PRESS PLAY');
      updateHud();
      saveNow({ force: true, synchronousLocalStorage: true });
    } catch (error) {
      setSaveStatus('COUNTRY SELECTION FAILED · ' + String(error && error.message || error).slice(0, 40));
      updateHud();
    }
  }


  function registerLifecycleFinalizer() {
    var sim = runtime();
    if (!sim || typeof sim.registerTurnFinalizer !== 'function') return false;
    if (lifecycleFinalizerUnregister) {
      try { lifecycleFinalizerUnregister(); } catch (_) {}
      lifecycleFinalizerUnregister = null;
    }
    lifecycleFinalizerUnregister = sim.registerTurnFinalizer('omega.game-lifecycle.autosave', async function (context) {
      if (context && context.simulation && String(context.simulation.status || '').toUpperCase() === 'ERROR') {
        setSaveStatus('TURN FAILED · LAST COMPLETE SAVE PRESERVED');
        throw new Error('FAILED_TURN_NOT_SAVED');
      }
      mutationRevision += 1;
      var turn = Math.max(0, Math.floor(number(context && context.turn) || number(sim.clock && sim.clock.turn) || 0));
      // A boot/restore checkpoint already exists before Play is enabled. Reuse
      // it until the periodic interval expires instead of blocking the first day
      // boundary on another full-world serialization.
      var exitFlushRequired = pendingExitFlush;
      var periodicSnapshotDue = !lastSavedAt ||
        Date.now() - lastSavedAt >= TURN_SAVE_INTERVAL_MS;
      if (!exitFlushRequired && !periodicSnapshotDue) {
        // The pipeline releases stepInProgress after its finalizer phase; defer
        // timer arming so the next snapshot cannot capture a partial day.
        g.setTimeout(function () { armStateSaveTimer(); }, 0);
        return { turn: turn, durableTarget: lastSavedStorage || 'PENDING', savedTurn: lastSavedTurn, deferred: true };
      }
      if (exitFlushRequired) {
        // Explicit pause/visibility/exit flushes remain awaited and durable.
        var exitSaved = await saveNow({ force: true, committedTurn: true });
        if (!exitSaved) throw new Error('CANONICAL_GAME_SAVE_FAILED');
        return { turn: turn, durableTarget: lastSavedStorage || 'CANONICAL', savedTurn: lastSavedTurn };
      }

      // Standard devices detach the committed world so serialization can run
      // without holding the clock. Constrained devices serialize the live root
      // under the save barrier to avoid a second full-world object graph. The
      // barrier is released as soon as the immutable encoded value is ready;
      // IndexedDB persistence then completes independently of the game clock.
      var backgroundSave = saveNow({
        force: true,
        committedTurn: true,
        detachedSnapshot: !isConstrainedSaveDevice()
      });
      Promise.resolve(backgroundSave).then(function (saved) {
        if (!saved) setSaveStatus('SAVE FAILED · LAST COMPLETE SAVE PRESERVED');
      });
      return {
        turn: turn,
        durableTarget: 'BACKGROUND_CHECKPOINT',
        savedTurn: lastSavedTurn,
        pending: true
      };
    }, { priority: Number.MAX_SAFE_INTEGER });
    return true;
  }

  function clickHandler(event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-omega-action="toggle"], [data-omega-action="pause"], [data-omega-action="step-day"], [data-omega-action="advance-days"], [data-omega-action="cancel-advance"], [data-omega-action="diagnostics"], [data-omega-speed], .speed-btn') : null;
    if (!target) return;
    // This is the authoritative game-clock route. Legacy listeners must not
    // overwrite a speed selection after this handler updates the simulation.
    if (event && event.cancelable) event.preventDefault();
    if (event && typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    var speed;
    if (target.hasAttribute('data-omega-action')) {
      var action = target.getAttribute('data-omega-action');
      if (action === 'toggle') {
        var current = runtime();
        var running = isSimulationRunning(current);
        var manualBusy = !!(manualCommandInFlight || current && current.manualAdvanceInProgress);
        if (current && String(current.status || '').toUpperCase() === 'ERROR') {
          recoverFromLastCompleteCheckpoint();
        } else if (manualBusy) {
          // Do not start another clock while the current manual batch is settling.
          // During active work, cancel the remaining days and pause after this day.
          if (current && current.manualAdvanceInProgress) {
            cancelManualAdvance();
            setSpeed(0);
          } else if (running) {
            setSpeed(0);
          } else {
            updateHud();
          }
        } else {
          setSpeed(running ? 0 : (lastKnownSpeed || 1), !running);
        }
      } else if (action === 'pause') {
        setSpeed(0);
      } else if (action === 'step-day') {
        beginManualAdvance(1);
      } else if (action === 'advance-days') {
        var daysInput = g.document && g.document.querySelector('[data-omega-days]');
        beginManualAdvance(daysInput && daysInput.value);
      } else if (action === 'cancel-advance') {
        cancelManualAdvance();
      } else if (action === 'diagnostics') {
        toggleTimeDiagnostics();
      }
      return;
    }
    if (target.hasAttribute('data-omega-speed')) speed = number(target.getAttribute('data-omega-speed'));
    else speed = number(target.getAttribute('data-speed'));
    if (speed !== null) setSpeed(speed);
  }

  function onVisibilityChange() {
    if (!g.document) return;
    if (g.document.visibilityState === 'hidden') {
      var sim = runtime();
      hiddenWasRunning = isSimulationRunning(sim) || !!(sim && sim.manualAdvanceInProgress);
      if (hiddenWasRunning && sim && String(sim.status || '').toUpperCase() !== 'ERROR') {
        var speed = number(sim.clock && sim.clock.speed);
        if (speed !== null && speed > 0) lastKnownSpeed = speed;
        backgroundRunsEnabled = false;
        try { sim.clock.setSpeed(0); } catch (_) {}
        try { if (typeof sim.pauseSession === 'function') sim.pauseSession(); } catch (_) {}
      }
      pendingExitFlush = true;
      hiddenSnapshotSaved = false;
      if (stateSaveTimer !== null) {
        try { g.clearTimeout(stateSaveTimer); } catch (_) {}
        stateSaveTimer = null;
      }
      var flush = saveNow({ force: true, synchronousLocalStorage: true });
      Promise.resolve(flush).then(function (saved) {
        hiddenSnapshotSaved = !!saved;
        if (hiddenWasRunning && sim && String(sim.status || '').toUpperCase() !== 'ERROR' && saved) {
          setSaveStatus('BACKGROUND SYSTEMS PAUSED · PRESS PLAY TO RESUME');
        }
      });
      if (hiddenWasRunning && sim && String(sim.status || '').toUpperCase() !== 'ERROR') {
        setSaveStatus('BACKGROUND SYSTEMS PAUSED · SAVING');
      }
    } else {
      hiddenWasRunning = false;
      hiddenSnapshotSaved = false;
      exitSaveStarted = false;
      var current = runtime();
      updateHud();
      if (current && String(current.status || '').toUpperCase() === 'PAUSED') {
        setSaveStatus('BACKGROUND SYSTEMS PAUSED · PRESS PLAY TO RESUME');
      }
    }
  }

  function onPageExit() {
    var exitingSimulation = runtime();
    if (exitingSimulation && exitingSimulation.manualAdvanceInProgress && typeof exitingSimulation.cancelAdvance === 'function') {
      exitingSimulation.cancelAdvance();
    }
    if (exitSaveStarted) return;
    // visibilitychange normally starts this flush first. Its promise is already
    // writing the same canonical slot, so do not start a duplicate exit write.
    if (g.document && g.document.visibilityState === 'hidden' &&
        (hiddenSnapshotSaved || saveInFlightPromise)) return;
    exitSaveStarted = true;
    pendingExitFlush = true;
    if (stateSaveTimer !== null) {
      try { g.clearTimeout(stateSaveTimer); } catch (_) {}
      stateSaveTimer = null;
    }
    // pagehide may be the last synchronous lifecycle callback before the
    // renderer is discarded. Bypass any queued background IndexedDB save and
    // use the canonical synchronous localStorage fallback where IndexedDB is
    // unavailable, so the newest completed state is captured immediately.
    saveNow({ force: true, synchronousLocalStorage: true });
  }

  function requestPersistentStorage() {
    var storage = g.navigator && g.navigator.storage;
    if (!storage) { storagePersistence = 'UNSUPPORTED'; return; }
    var request;
    try {
      request = typeof storage.persist === 'function' ? storage.persist() :
        (typeof storage.persisted === 'function' ? storage.persisted() : null);
    } catch (_) {
      storagePersistence = 'UNKNOWN';
      return;
    }
    if (!request || typeof request.then !== 'function') {
      storagePersistence = 'UNSUPPORTED';
      return;
    }
    Promise.resolve(request).then(function (granted) {
      storagePersistence = granted ? 'GRANTED' : 'DENIED';
    }).catch(function () {
      storagePersistence = 'UNKNOWN';
    });
  }

  function init() {
    if (!g.document) return;
    ensureTimeHudPlacement();
    ensurePauseButton();
    registerLifecycleFinalizer();
    requestPersistentStorage();
    installMutationEventSaveBridge();
    g.document.addEventListener('click', clickHandler, true);
    g.document.addEventListener('visibilitychange', onVisibilityChange);
    g.document.addEventListener('freeze', onPageExit);
    g.document.addEventListener('resume', function () {
      if (!restoreFinished) restoreOnReady().catch(function () {});
      updateHud();
    });
    g.addEventListener && g.addEventListener('pagehide', onPageExit);
    g.addEventListener && g.addEventListener('beforeunload', onPageExit);
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_TURN_COMMITTED', queueTurnSave);
    g.addEventListener && g.addEventListener('OMEGA_COUNTRY_CONTEXT_CHANGED', onCountryContextChanged);
    // The 500ms clock signal updates only the tiny progress indicator. It must never
    // rebuild the HUD or trigger resource/Finance selectors on every animation frame.
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_CLOCK_TICK', updateClockProgress);
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_STEP_COMPLETED', queueHudUpdate);
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_BATCH_STARTED', queueHudUpdate);
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_BATCH_PROGRESS', function (event) {
      var detail = event && event.detail || {};
      setText('[data-omega-manual-progress]', 'RUNNING · ' + number(detail.completedTurns || 0) + '/' + number(detail.plannedTurns || 0) + ' DAYS');
      queueHudUpdate();
    });
    g.addEventListener && g.addEventListener('OMEGA_SIMULATION_BATCH_COMPLETED', queueHudUpdate);
    g.addEventListener && g.addEventListener('OMEGA_FINANCE_STATE_UPDATED', queuePlayerCountryHudUpdate);
    g.addEventListener && g.addEventListener('OMEGA_MACRO_STABILITY_TURN_PROCESSED', queuePlayerCountryHudUpdate);
    [
      'MINISTRY_STATE_CHANGED', 'RESOURCE_STATE_UPDATED', 'OMEGA_FINANCE_STATE_UPDATED',
      'FINANCE_STATE_UPDATED', 'DECISION_ENACTED', 'POLICY_VOTE_CAST',
      'OMEGA_COMMAND_APPLIED', 'OMEGA_COMMAND_EXECUTED', 'MINISTRY_COMMAND_EXECUTED',
      'OMEGA_RESOURCE_ACTION_COMMITTED', 'OMEGA_TREATY_STATE_UPDATED',
      'OMEGA_SIMULATION_SAVE_REQUESTED'
    ].forEach(function (type) {
      g.addEventListener && g.addEventListener(type, scheduleStateSave);
    });
    ['COUNTRY_SELECTED', 'COUNTRY_CHANGED', 'OMEGA_COUNTRY_SELECTED', 'OMEGA_PLAYER_COUNTRY_CHANGED'].forEach(function (type) {
      g.addEventListener && g.addEventListener(type, function () { queueHudUpdate(true); scheduleStateSave(); });
    });
    g.addEventListener && g.addEventListener('MINISTRY_SELECTED', function () { queueHudUpdate(); scheduleStateSave(); });
    [
      'RESOURCE_STATE_UPDATED', 'OMEGA_RESOURCE_ECONOMY_UPDATED',
      'OMEGA_RESOURCE_INVENTORY_CHANGED', 'OMEGA_RESOURCE_EXTRACTION_COMPLETED',
      'OMEGA_RESOURCE_IMPORT_COMPLETED', 'OMEGA_RESOURCE_EXPORT_COMPLETED',
      'OMEGA_RESOURCE_CONSUMPTION_COMPLETED', 'OMEGA_RESOURCE_PROCESSING_COMPLETED',
      'OMEGA_TRADE_SETTLEMENT_COMPLETED'
    ].forEach(function (type) {
      g.addEventListener && g.addEventListener(type, function () { queueHudUpdate(true); });
    });
    g.addEventListener && g.addEventListener('OMEGA_READY', function () {
      restoreOnReady().catch(function () {
        restoreFailed = true;
        setSaveStatus('SAVE RESTORE FAILED · PRESERVED');
      }).finally(registerLifecycleFinalizer);
    });
    updateHud();
    if (g.document.readyState === 'complete' || g.document.readyState === 'interactive') {
      g.setTimeout(function () {
        if (!restoreFinished) restoreOnReady().catch(function () {}).finally(registerLifecycleFinalizer);
        else registerLifecycleFinalizer();
      }, 600);
    }
  }

  g.Omega = g.Omega || {};
  g.Omega.GameLifecycle = {
    saveNow: saveNow,
    updateHud: updateHud,
    setSpeed: setSpeed,
    advanceDays: beginManualAdvance,
    cancelAdvance: cancelManualAdvance,
    toggleTimeDiagnostics: toggleTimeDiagnostics,
    stopAllBackgroundRuns: function () { return setSpeed(0); },
    startAllBackgroundRuns: function () { return setSpeed(lastKnownSpeed || 1, true); },
    restore: restoreOnReady,
    recoverFromLastCompleteCheckpoint: recoverFromLastCompleteCheckpoint,
    getDiagnostics: function () {
      var sim = runtime();
      return {
        slot: SLOT,
        saveKey: SAVE_KEY,
        savedTurn: lastSavedTurn,
        savedChecksum: lastSavedChecksum,
        status: saveStatus,
        savedStorage: lastSavedStorage,
        lastSaveError: lastSaveError,
        storagePersistence: storagePersistence,
        saveCount: saveCount,
        dirty: mutationRevision > persistedRevision,
        mutationRevision: mutationRevision,
        persistedRevision: persistedRevision,
        savePending: !!saveInFlightPromise || !!saveQueued,
        pendingExitFlush: pendingExitFlush,
        participantCount: sim && typeof sim.participantDiagnostics === 'function' ? sim.participantDiagnostics().length : null,
        restoreFinished: restoreFinished,
        restoreFailed: restoreFailed,
        checkpointRecoveryInProgress: checkpointRecoveryInProgress,
        running: !!(sim && sim.status === 'RUNNING'),
        backgroundRunsEnabled: backgroundRunsEnabled,
        manualCommandInFlight: manualCommandInFlight,
        manualAdvanceInProgress: !!(sim && sim.manualAdvanceInProgress),
        clock: sim && sim.clock && sim.clock.snapshot ? sim.clock.snapshot() : null
      };
    }
  };

  if (g.document) {
    if (g.document.readyState === 'loading') g.document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
