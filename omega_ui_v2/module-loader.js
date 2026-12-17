/* OMEGA UI v2 route-scoped screen module loader.
 * Core simulation and data authorities remain in the ordered application shell.
 * Only presentation renderers are fetched and evaluated when their route is opened.
 */
(function (g) {
  'use strict';

  var MODULE_EXPORTS = Object.freeze({
    'omega_ui_v2/screens/government.js':'OmegaUIV2Government',
    'omega_ui_v2/screens/ministry-detail.js':'OmegaUIV2MinistryDetail',
    'omega_ui_v2/screens/economy.js':'OmegaUIV2Economy',
    'omega_ui_v2/screens/resource-ministry.js':'OmegaUIV2ResourceMinistry',
    'omega_ui_v2/screens/mine-detail.js':'OmegaUIV2MineDetail',
    'omega_ui_v2/screens/industry.js':'OmegaUIV2Industry',
    'omega_ui_v2/screens/home-affairs.js':'OmegaUIV2HomeAffairs',
    'omega_ui_v2/screens/police-fleet.js':'OmegaUIV2PoliceFleet',
    'omega_ui_v2/screens/reports.js':'OmegaUIV2Reports',
    'omega_ui_v2/screens/autonomous-development.js':'OmegaUIV2AutonomousDevelopment'
  });

  var SUPPORT_MODULES = Object.freeze({
    'omega_ui_photo_asset_system_v1.js':'OmegaUIPhotoAssets'
  });
  function unique(files) {
    var seen = Object.create(null), output = [];
    files.forEach(function (file) {
      if (!seen[file]) { seen[file] = true; output.push(file); }
    });
    return output;
  }

  function modulesForContext(context) {
    context = context || {};
    var route = String(context.route || 'map').trim().toLowerCase();
    var ministry = String(context.ministryId || '').trim().toLowerCase();
    var files = [];

    if (route === 'government') files.push('omega_ui_v2/screens/economy.js', 'omega_ui_v2/screens/government.js');
    else if (route === 'economy') files.push('omega_ui_v2/screens/economy.js');
    else if (route === 'industry' || (route === 'ministry-detail' && ministry === 'production')) {
      files.push('omega_ui_v2/screens/industry.js');
    } else if (route === 'home-affairs' || (route === 'ministry-detail' && ministry === 'interior_security')) {
      files.push('omega_ui_v2/screens/home-affairs.js', 'omega_ui_v2/screens/police-fleet.js');
    } else if (route === 'resources' || (route === 'ministry-detail' && ministry === 'energy_mining')) {
      files.push('omega_ui_v2/screens/resource-ministry.js');
    } else if (route === 'mine-detail') {
      files.push('omega_ui_v2/screens/resource-ministry.js', 'omega_ui_v2/screens/mine-detail.js');
    } else if (route === 'reports') files.push('omega_ui_v2/screens/reports.js');
    else if (route === 'autonomous-development') files.push('omega_ui_v2/screens/autonomous-development.js');
    else if (route === 'ministry-detail') {
      files.push(
        'omega_ui_v2/screens/government.js',
        'omega_ui_v2/screens/ministry-detail.js'
      );
    }
    if (route !== 'map') files.push('omega_ui_photo_asset_system_v1.js');
    return unique(files);
  }

  function createLoader(options) {
    options = options || {};
    var doc = options.document || g.document || null;
    var baseUrl = String(options.baseUrl || './').replace(/\/?$/, '/');
    var loaded = Object.create(null);
    var inFlight = Object.create(null);
    var failureCount = 0;

    function isReady(file) {
      if (typeof options.isReady === 'function') return options.isReady(file) === true;
      var supportName = SUPPORT_MODULES[file];
      if (supportName) {
        var support = g[supportName];
        return !!(support && typeof support.get === 'function' && typeof support.ready === 'function');
      }
      var exportName = MODULE_EXPORTS[file];
      var api = exportName && g[exportName];
      return !!(api && typeof api.render === 'function');
    }

    function loadFile(file) {
      if (loaded[file] || isReady(file)) {
        loaded[file] = true;
        return Promise.resolve(file);
      }
      if (inFlight[file]) return inFlight[file];
      if (!doc || typeof doc.createElement !== 'function' || !doc.head ||
          typeof doc.head.appendChild !== 'function') {
        return Promise.reject(new Error('UI_MODULE_LOADER_DOCUMENT_UNAVAILABLE:' + file));
      }
      var script = doc.createElement('script');
      script.src = baseUrl + file;
      script.async = false;
      if (script.setAttribute) script.setAttribute('data-omega-lazy-module', file);
      script.__omegaLazyModule = file;

      var requestTimer = null;
      var settled = false;
      var timeoutMs = Math.max(1000, Number(options.timeoutMs) || 7000);
      var pending = new Promise(function (resolve, reject) {
        function clearRequestTimer() {
          if (requestTimer === null || typeof g.clearTimeout !== 'function') return;
          try { g.clearTimeout(requestTimer); } catch (_) {}
          requestTimer = null;
        }
        function detachScript() {
          try { if (script.parentNode) script.parentNode.removeChild(script); } catch (_) {}
        }
        function fail(error) {
          if (settled) return;
          settled = true;
          clearRequestTimer();
          delete inFlight[file];
          failureCount += 1;
          detachScript();
          reject(error);
        }
        script.onload = function () {
          if (settled) return;
          function finishLoaded() {
            if (settled) return;
            settled = true;
            clearRequestTimer();
            delete inFlight[file];
            if (!isReady(file)) {
              failureCount += 1;
              detachScript();
              reject(new Error('UI_SCREEN_MODULE_REGISTER_FAILED:' + file));
              return;
            }
            loaded[file] = true;
            resolve(file);
          }
          var supportName = SUPPORT_MODULES[file], support = supportName && g[supportName];
          if (support && typeof support.ready === 'function') {
            Promise.resolve().then(function () { return support.ready(); })
              .then(finishLoaded, function (error) {
                fail(error || new Error('UI_SUPPORT_MODULE_INITIALIZATION_FAILED:' + file));
              });
            return;
          }
          finishLoaded();
        };
        script.onerror = function () {
          fail(new Error('UI_SCREEN_MODULE_LOAD_FAILED:' + file));
        };
        if (typeof g.setTimeout === 'function') {
          requestTimer = g.setTimeout(function () {
            fail(new Error('UI_SCREEN_MODULE_LOAD_TIMEOUT:' + file));
          }, timeoutMs);
        }
      });
      inFlight[file] = pending;
      try {
        doc.head.appendChild(script);
      } catch (error) {
        if (!settled) {
          settled = true;
          if (requestTimer !== null && typeof g.clearTimeout === 'function') {
            try { g.clearTimeout(requestTimer); } catch (_) {}
            requestTimer = null;
          }
          delete inFlight[file];
          failureCount += 1;
          return Promise.reject(error);
        }
      }
      return pending;
    }

    function loadModules(files, onProgress) {
      var rows = unique(Array.isArray(files) ? files : []);
      var completed = 0;
      function report(percent, file) {
        if (typeof onProgress !== 'function') return;
        try { onProgress(percent, file || null, completed, rows.length); } catch (_) {}
      }
      report(rows.length ? 0 : 100, null);
      if (!rows.length) return Promise.resolve([]);
      // Start only this route's required fetches together. async=false preserves
      // manifest evaluation order; each successful module advances real load progress.
      return Promise.all(rows.map(function (file) {
        return loadFile(file).then(function (loadedFile) {
          completed += 1;
          report(Math.round(completed / rows.length * 100), loadedFile);
          return loadedFile;
        });
      })).then(function () { return rows.slice(); });
    }

    function loadForContext(context, onProgress) {
      return loadModules(modulesForContext(context), onProgress);
    }

    function isLoadedForContext(context) {
      return modulesForContext(context).every(function (file) {
        return loaded[file] === true || isReady(file);
      });
    }

    function diagnostics() {
      return {
        loadedCount:Object.keys(loaded).length,
        loadedModules:Object.keys(loaded),
        inFlightCount:Object.keys(inFlight).length,
        inFlightModules:Object.keys(inFlight),
        failureCount:failureCount
      };
    }

    return Object.freeze({
      loadModules:loadModules,
      loadForContext:loadForContext,
      isLoadedForContext:isLoadedForContext,
      diagnostics:diagnostics
    });
  }

  var defaultLoader = createLoader();

  function scheduleCommonScreenWarmup() {
    var documentRef = g.document || null;
    if (!documentRef || !documentRef.head) return false;
    function schedule() {
      var warmup = function () {
        // These shared presentation modules cover Government and generic ministry
        // detail routes. Load once at idle; later route requests share the same cache.
        defaultLoader.loadModules([
          'omega_ui_v2/screens/government.js',
          'omega_ui_v2/screens/ministry-detail.js'
        ]).catch(function () {});
      };
      if (typeof g.requestIdleCallback === 'function') {
        try { g.requestIdleCallback(warmup, { timeout:2500 }); return; } catch (_) {}
      }
      if (typeof g.setTimeout === 'function') {
        try { g.setTimeout(warmup, 1800); } catch (_) {}
      }
    }
    if (documentRef.readyState === 'loading' && typeof documentRef.addEventListener === 'function') {
      try { documentRef.addEventListener('DOMContentLoaded', schedule, { once:true }); return true; } catch (_) {}
    }
    schedule();
    return true;
  }

  var api = Object.freeze({
    version:'1.1.0',
    modulesForContext:modulesForContext,
    createLoader:createLoader,
    loadForContext:defaultLoader.loadForContext,
    loadModules:defaultLoader.loadModules,
    isLoadedForContext:defaultLoader.isLoadedForContext,
    diagnostics:defaultLoader.diagnostics
  });
  g.OmegaUIV2ModuleLoader = api;
  g.Omega = g.Omega || {};
  g.Omega.UIV2ModuleLoader = api;
  // Route renderers are fetched only after the player opens their destination.
})(typeof window !== 'undefined' ? window : globalThis);
