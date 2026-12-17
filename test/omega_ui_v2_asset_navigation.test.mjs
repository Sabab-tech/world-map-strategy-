import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const json = (name) => JSON.parse(read(name));

test("photo assets remain available after their route-scoped module is loaded", async () => {
  const catalog = json("omega_ui_photo_asset_catalog_v1.json");
  const events = [];
  let fetchCalls = 0;
  const window = {
    fetch: async (url, options) => {
      fetchCalls += 1;
      assert.equal(url, "./omega_ui_photo_asset_catalog_v1.json");
      assert.equal(options.cache, "force-cache");
      return { ok: true, json: async () => catalog };
    },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    dispatchEvent: (event) => events.push(event.type)
  };
  const html = read("index.html"), moduleLoader = read("omega_ui_v2/module-loader.js");
  assert.doesNotMatch(html, /<script[^>]+omega_ui_photo_asset_system_v1\.js/i,
    "the photo library script must not be fetched during initial boot");
  assert.match(moduleLoader, /route !== 'map'[\s\S]*omega_ui_photo_asset_system_v1\.js/);
  const sandbox = { window };
  vm.runInNewContext(read("omega_ui_photo_asset_system_v1.js"), sandbox);

  const api = window.OmegaUIPhotoAssets;
  assert.ok(api, "photo registry must be available after its script loads");
  assert.equal(fetchCalls, 1, "the catalog should begin loading when this route-scoped module is evaluated");
  await api.ready();
  assert.equal(api.list().length, catalog.items.length);
  assert.equal(api.get("bangladesh-parliament").path, "assets/ui-photos/bangladesh-parliament.webp");
  assert.equal(api.get("mosque-architecture").path, "assets/ui-photos/mosque-architecture.webp");
  assert.equal(api.diagnostics().ready, true);
  assert.ok(events.includes("omega:ui-photo-assets-ready"));
});

test("every image referenced by the canonical 18-ministry visual registry exists locally", () => {
  const source = read("omega_ui_v2/ministry-visual-registry.js");
  const paths = [...new Set([...source.matchAll(/'(assets\/[A-Za-z0-9_ .()\/-]+\.(?:webp|png|jpe?g|svg))'/gi)].map((match) => match[1]))];
  assert.ok(paths.length >= 18, "the registry should provide visual coverage for the canonical ministry set");
  const missing = [];
  for (const relative of paths) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile() || fs.statSync(absolute).size === 0) {
      missing.push(relative);
    }
  }
  assert.deepEqual(missing, [], "visual-registry paths must point to non-empty repository assets");
});

test("More command cards use the uploaded local imagery and every action has a delegated handler", () => {
  const app = read("omega_ui_v2/app.js");
  const integration = read("omega_ui_v2/integration.js");
  const html = read("index.html");
  const css = read("omega_ui_v2/atlas-command-polish.css");
  const requiredUploadedAssets = [
    "assets/factories/omega_factory_atlas_01.webp",
    "assets/images (15).jpeg",
    "assets/China_Military_Facilities_What_Satellites_Reveal_f6efe2c1b2.jpg",
    "assets/images (17).jpeg",
  ];
  for (const asset of requiredUploadedAssets) {
    assert.ok(app.includes(asset), "command card must use the mapped upload: " + asset);
    const absolute = path.join(root, asset);
    assert.ok(fs.existsSync(absolute) && fs.statSync(absolute).size > 0, "uploaded image must exist: " + asset);
  }

  assert.ok(read("omega_ui_v2/ministry-visual-registry.js").includes("assets/factories/omega_factory_atlas_03.webp"), "additional factory atlas images must stay connected to a local ministry gallery");
  assert.ok(app.includes("data-omega-v2-global-nav"));
  assert.ok(app.includes("data-omega-v2-more-ministry"));
  assert.ok(app.includes("target.closest('[data-omega-v2-global-nav]')"), "global navigation buttons must have a delegated click handler");
  assert.ok(app.includes("target.closest('[data-omega-v2-more-ministry]')"), "ministry buttons must have a delegated click handler");
  assert.ok(app.includes("target.closest('[data-omega-v2-back]')"), "Back must be actionable");
  assert.ok(app.includes("target.closest('[data-omega-v2-exit]')"), "Exit must be actionable");
  assert.ok(app.includes("function navigate(root, route, deferRender)"));
  assert.ok(app.includes("function back(root, deferRender)"));
  assert.ok(app.includes("function exitToMap(root, deferAction)"));
  assert.ok(app.includes("function rotateScreenWork(state)"), "a newer destination must cancel older screen-owned async work");
  assert.ok(app.includes("previous.abort()"), "screen transitions must abort any cooperative pending data request");
  assert.ok(app.includes("screenSignal:controller ? controller.signal : null"), "screen renderers must receive their cancellable work signal");
  assert.ok(app.includes("return exitToMap(root, deferRender);"), "World/Map navigation must close the active ministry instead of painting a fake map screen");
  assert.ok(integration.includes("g.Game.Map.setUiActive(false)"), "opening a ministry must suspend map-only rendering");
  assert.ok(integration.includes("g.Game.Map.setUiActive(true)"), "closing a ministry must resume cached map layers");
  assert.ok(!integration.includes("worldUi.style.opacity = '0.5'"), "the old map must not remain as a half-transparent background");
  assert.ok(html.includes('id="omega-map-load-overlay"'), "the startup world loader must be mounted in the main shell");
  assert.ok(integration.includes("function prepareCloseToWorldMap()"), "the cabinet layer state must flip immediately before heavy exit cleanup");
  assert.ok(integration.includes("onPrepareBackToMap:prepareCloseToWorldMap"), "UI v2 must wire synchronous map-exit preparation");

  const baseCssIndex = html.indexOf('href="omega_ui_v2/omega-ui-v2.css"');
  const refreshCssIndex = html.indexOf('href="omega_ui_v2/ministry-visual-refresh.css"');
  const polishCssIndex = html.indexOf('href="omega_ui_v2/atlas-command-polish.css"');
  const factoryCssIndex = html.indexOf('href="omega_ui_v2/factory-production-command.css"');
  const resourcePremiumCssIndex = html.indexOf('href="omega_ui_v2/resource-ministry-premium.css"');
  assert.ok(baseCssIndex >= 0 && refreshCssIndex > baseCssIndex && polishCssIndex > refreshCssIndex && factoryCssIndex > polishCssIndex && resourcePremiumCssIndex > factoryCssIndex,
    "factory and Resource Ministry overrides must load after the existing UI styles");
  const sw = read("omega-offline-map-sw.js");
  const iconManifest = json("assets/omega-industrial-icons-v1/manifest.json");
  assert.ok(Number(sw.match(/CACHE_NAME = "omega-offline-atlas-shell-v(\d+)"/)?.[1] || 0) >= 79, "offline shell cache version must be current");
  assert.match(sw, /resource-ministry-premium\.css/);
  assert.ok(html.includes("omega_ui_v2/resource-ministry-legacy-bridge.js"), "Resource Ministry handoff must be loaded by the application shell");
  assert.ok(sw.includes("omega_ui_v2/resource-ministry-legacy-bridge.js"), "Resource Ministry handoff must be cached offline");
  assert.match(sw, /\[\s*\"factories\"\s*,\s*\"resources\"\s*,\s*\"transportVariants\"\s*\]/, "factory, resource and transport icon groups must all be included in offline precaching");
  assert.match(sw, /factory-production-command\.css/);
  assert.doesNotMatch(sw.slice(sw.indexOf("const CORE_ASSETS"), sw.indexOf("];", sw.indexOf("const CORE_ASSETS"))), /industrial-production-line\.webp/);
  assert.match(sw, /omega-industrial-icons-v1\/"\s*\+\s*file/);
  assert.equal(iconManifest.factories.length, 21, "the canonical factory SVG manifest must contain exactly 21 active factories");
  assert.equal(iconManifest.legacyFactories.length, 39, "retired factory icons must remain only in the legacy compatibility catalog");
  assert.equal(iconManifest.transportVariants.length, 25, "all cargo variants and five dimensional mode heroes must be registered in the canonical SVG manifest");
  assert.deepEqual(iconManifest.summary.transportVariantsByMode, { truck:6, rail:6, ship:6, barge:6, pipeline:1 });
  for (const icon of iconManifest.factories) {
    const iconPath = "assets/omega-industrial-icons-v1/" + icon.file;
    const absolute = path.join(root, iconPath);
    assert.ok(fs.existsSync(absolute) && fs.statSync(absolute).size > 0, "factory SVG must exist: " + iconPath);
  }
  assert.ok(fs.existsSync(path.join(root, "omega_ui_v2/factory-production-command.css")));
  assert.match(css, /\.omega-v2-app-main[\s\S]*overflow-y:\s*auto/);
  assert.match(css, /@media\s*\(max-width:\s*420px\)/);
  assert.match(css, /touch-action:\s*manipulation/);
});

test("government and ministry detail screens render local photo paths before the async catalog resolves", () => {
  const government = read("omega_ui_v2/screens/government.js");
  const details = read("omega_ui_v2/screens/ministry-detail.js");
  assert.ok(government.includes("assets/ui-photos/' + safeId + '.webp"));
  assert.ok(details.includes("assets/ui-photos/' + safeId + '.webp"));
  assert.match(government, /loading="lazy" decoding="async"/);
  assert.match(details, /loading="lazy" decoding="async"/);
});


test("all 18 ministries have distinct local logos, and Education uses education-specific artwork offline", () => {
  const registrySource = read("omega_ui_v2/ministry-visual-registry.js");
  const entries = [...registrySource.matchAll(/^ {4}([a-z_]+): \{([^}\n]+)\},?$/gm)];
  assert.equal(entries.length, 18, "all canonical ministry visual records must be found");
  const logoMap = new Map();
  for (const [, id, body] of entries) {
    const match = body.match(/\blogo:'([^']+)'/);
    assert.ok(match, id + " must map a ministry logo rather than a portrait or generic glyph");
    const logo = match[1];
    assert.ok(logo.startsWith("assets/"), id + " logo must be bundled locally");
    const file = path.join(root, logo);
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 0, id + " logo must exist: " + logo);
    if (/\.svg$/i.test(logo)) {
      assert.match(fs.readFileSync(file, "utf8"), /<svg\b/, id + " logo must be valid SVG source");
    } else {
      assert.match(logo, /\.jpe?g$/i, id + " must only use a known uploaded raster logo");
    }
    assert.equal([...logoMap.values()].includes(logo), false, id + " must not reuse another ministry's logo");
    logoMap.set(id, logo);
  }
  assert.equal(logoMap.size, 18, "every ministry must receive a unique logo assignment");
  assert.equal(logoMap.get("defense"), "assets/Military_Ministry_Logo_Concept_A.png.jpg",
    "preserve the provided Defense Ministry logo");
  assert.equal(logoMap.get("foreign_affairs"), "assets/IMG_20260703_180105.jpg",
    "preserve the provided Foreign Affairs emblem");
  assert.equal(logoMap.get("health_welfare"), "assets/ministers/health.svg",
    "preserve the existing Health Ministry emblem");
  const education = entries.find(([, id]) => id === "education")[2];
  assert.match(education, /image:'assets\/ui-photos\/education-university\.svg'/);
  assert.match(education, /logo:'assets\/ministry-logos\/education\.svg'/);
  assert.doesNotMatch(education, /dhaka-skyline/);
  const worker = read("omega-offline-map-sw.js");
  assert.match(worker, /omega-offline-atlas-shell-v\d+/);
  for (const logo of logoMap.values()) {
    assert.ok(worker.includes('"./' + logo + '"'), "offline shell must cache every ministry logo: " + logo);
  }
  assert.ok(worker.includes('"./assets/ui-photos/education-university.svg"'),
    "education artwork must be available offline");
});


test("Government screen carousel and recruitment work are disposed when the screen is left", () => {
  const government = read("omega_ui_v2/screens/government.js");
  assert.ok(government.includes("function registerGovernmentScreenCleanup(root, options)"),
    "Government must expose a screen-owned cleanup registration");
  assert.ok(government.includes("options.onRegisterCleanup(function () {"),
    "Government cleanup must be attached to the UI host lifecycle");
  assert.ok(government.includes("registerGovernmentScreenCleanup(root, options);"),
    "each Government screen mount must register its cleanup");
  const cleanupStart = government.indexOf("function registerGovernmentScreenCleanup(root, options)");
  const cleanupEnd = government.indexOf("function setMinistryRotationSlide", cleanupStart);
  const cleanup = government.slice(cleanupStart, cleanupEnd);
  assert.ok(cleanup.includes("stopMinistryRotation(root);"),
    "leaving Government must stop the auto-rotation interval");
  assert.ok(cleanup.includes("__omegaV2RecruitmentRequestId"),
    "late recruitment callbacks from a departed Government screen must be invalidated");
});

test("leaving Resource Ministry unloads its active country screen scope", () => {
  const app = read("omega_ui_v2/app.js");
  const screen = read("omega_ui_v2/screens/resource-ministry.js");
  assert.ok(app.includes("function resourceRouteActive(state)"));
  assert.ok(app.includes("function releaseResourceScopeIfLeaving(root, state)"));
  assert.ok(app.includes("releaseResourceScopeIfLeaving(root, state)"));
  assert.ok(app.includes("resource.unload(main)"));
  assert.ok(screen.includes("function unload(root)"));
  assert.ok(screen.includes("root.__omegaV2ResourceLoadGeneration"));
  assert.ok(screen.includes("delete root.__omegaV2ResourceOptions"));
});

test("UI v2 navigation and deferred section refresh use the shared action progress surface", () => {
  const app = read("omega_ui_v2/app.js");
  const html = read("index.html");
  assert.ok(html.includes('<script src="omega_action_progress_v1.js" defer></script>'),
    "the shared progress runtime must load in the application shell");
  assert.ok(app.includes("var progress = g.OmegaActionProgress;") &&
    app.includes("state.navigationProgressHandle = progressHandle"),
    "screen navigation must open a shared progress handle");
  assert.ok(app.includes("progressHandle.complete('Screen ready.'") &&
    app.includes("progressHandle.fail(error, 'The screen could not finish rendering.')"),
    "navigation progress must finish or report the screen render error");
  assert.ok(app.includes("function scheduleScreenRefresh(root, callback, label, screenRoot)"),
    "the same deferred transition path must cover section refreshes, not only route entry");
  assert.ok(app.includes("function registerScreenCleanup(state, callback)"),
    "screen modules must be able to register timers, listeners and observers with the host lifecycle");
  assert.ok(app.includes("onRegisterCleanup:function (callback)"),
    "screen-owned cleanup registration must be part of the screen work context");
  assert.ok(app.includes("function disposeCurrentScreen(root, state)"),
    "the host must dispose the departing screen before replacing its DOM");
  assert.ok(app.includes("disposeCurrentScreen(root, stateFor(root))"),
    "navigation replacement must run the registered cleanup callbacks");
  assert.ok(app.includes("screenCleanupHandlers:[]"),
    "each mounted screen starts with an isolated cleanup registry");
  assert.ok(app.includes("disposeCurrentScreen(root, state);"),
    "unmount must also dispose active-screen subscriptions and timers");
});


test("UI v2 screen renderers are lazy-loaded and cached on first use with upgrade migration", () => {
  const html = read("index.html");
  const worker = read("omega-offline-map-sw.js");
  const loaderPath = "omega_ui_v2/module-loader.js";
  const lazyScreens = [
    "omega_ui_v2/screens/government.js",
    "omega_ui_v2/screens/ministry-detail.js",
    "omega_ui_v2/screens/economy.js",
    "omega_ui_v2/screens/resource-ministry.js",
    "omega_ui_v2/screens/mine-detail.js",
    "omega_ui_v2/screens/industry.js",
    "omega_ui_v2/screens/home-affairs.js",
    "omega_ui_v2/screens/police-fleet.js",
    "omega_ui_v2/screens/reports.js",
    "omega_ui_v2/screens/autonomous-development.js",
  ];
  assert.ok(html.includes('<script src="' + loaderPath + '" defer></script>'),
    "the screen loader must be available before UI v2 mounts");
  assert.ok(html.indexOf(loaderPath) < html.indexOf("omega_ui_v2/app.js"),
    "the loader must execute before the UI host");
  const core = worker.slice(worker.indexOf("const CORE_ASSETS"), worker.indexOf("];", worker.indexOf("const CORE_ASSETS")));
  const lazy = worker.slice(worker.indexOf("const LAZY_SCREEN_ASSETS"), worker.indexOf("];", worker.indexOf("const LAZY_SCREEN_ASSETS")));
  assert.ok(core.includes('"./' + loaderPath + '"'), "the loader itself must be cached offline");
  assert.ok(worker.includes("const LAZY_SCREEN_ASSETS = ["),
    "screen renderers must be managed separately from the core shell");
  for (const file of lazyScreens) {
    assert.equal(html.includes('src="' + file + '"'), false,
      file + " must not execute from the initial HTML shell");
    assert.equal(core.includes('"./' + file + '"'), true,
      file + " must remain precached for offline use without being referenced by the initial HTML shell");
    assert.ok(lazy.includes('"./' + file + '"'),
      file + " must be registered for lazy cache migration");
  }
  assert.ok(worker.includes("const previousShellCaches = (await caches.keys())"),
    "previously cached screen modules must survive service-worker upgrades");
  assert.ok(worker.includes("await previousCache.match(url)"),
    "the upgrade must migrate existing on-device renderer copies");
  assert.ok(worker.includes("const response = await fetchAndCache(cache, url.href)"),
    "first-time route requests must be cached by the fetch handler");
});


test("the UI button release bumps the offline shell so installed clients fetch the corrected app bundle", () => {
  const worker = read("omega-offline-map-sw.js");
  const html = read("index.html");
  const cache = worker.match(/const CACHE_NAME = "omega-offline-atlas-shell-v(\d+)"/);
  assert.ok(cache, "the active service worker must expose one versioned app-shell cache");
  assert.ok(Number(cache[1]) >= 164,
    "the release must create a new shell cache so clients do not keep the previous cached app.js");
  assert.ok(html.includes('<script src="omega_ui_v2/app.js" defer></script>'),
    "the corrected UI app must remain part of the production HTML shell");
  assert.ok(worker.includes('fetch(url, { cache: "reload"'),
    "a new service-worker install must fetch fresh app shell assets instead of copying stale JS");
});

test("UI v2 only stops bubbling for navigation controls owned by the app host", () => {
  const app = read("omega_ui_v2/app.js");
  const clickStart = app.indexOf("root.addEventListener('click'");
  const changeStart = app.indexOf("root.addEventListener('change'", clickStart);
  assert.ok(clickStart >= 0 && changeStart > clickStart, "the app host must have a delegated click handler");
  const clickHandler = app.slice(clickStart, changeStart);
  assert.match(clickHandler, /var appNavigationControl = target\.closest\('\[data-omega-v2-exit\]/,
    "only controls handled as app navigation should be intercepted at the host boundary");
  assert.match(clickHandler, /if \(appNavigationControl && root\.contains\(appNavigationControl\)/,
    "the host must stop propagation only for its own navigation controls");
  assert.doesNotMatch(clickHandler, /target\.closest\('button,a\[href\],\[role="button"\],summary'\)/,
    "ordinary screen buttons and tabs must be allowed to reach document-level delegated actions");
});


test("same-screen section refresh preserves the visible screen and records timing diagnostics", () => {
  const app = read("omega_ui_v2/app.js");
  const start = app.indexOf("function scheduleDeferredTransition(root, label, callback, replaceMain)");
  const end = app.indexOf("function scheduleNavigationRender(root)", start);
  assert.ok(start >= 0 && end > start);
  const transition = app.slice(start, end);
  assert.ok(transition.includes("if (replaceMain) main.innerHTML = '';"), "route changes clear the old screen and rely on the shared centered progress bar");
  assert.ok(!transition.includes("renderLoadingMarkup"), "route transitions must not create a second in-screen loading panel");
  assert.ok(transition.includes("navigationEvents"));
  assert.ok(transition.includes("queueWaitMs"));
  assert.ok(transition.includes("callbackDurationMs"));
  assert.ok(transition.includes("recordNavigationTiming('COMPLETED')"));
  assert.ok(transition.includes("recordNavigationTiming('FAILED')"));
});
