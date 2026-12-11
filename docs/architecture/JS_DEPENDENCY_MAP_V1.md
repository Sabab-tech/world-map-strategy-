# JavaScript Dependency Map v1

**Repository:** `Sabab-tech/world-map-strategy-`  
**Baseline:** `main` at `6707de8930af60d3e201786067ebc03f4f48728a`  
**Mapping branch:** `chore/javascript-dependency-map-v1`  
**Scope:** Static path/dependency inventory for a future safe source-layout migration. This document does not move or rename runtime files.

## 1. Inventory snapshot

The recursive Git tree at the baseline contains:

| Item | Count / location |
|---|---:|
| Tracked blob files | 1,048 |
| Root-level JavaScript files | 151 |
| Root-level JSON files | 113 |
| Automated test files under `test/` and `tests/` | 182 |
| Build / data / test helper scripts under `scripts/` | 35 |
| GitHub Actions workflow files | 36, all under `.github/workflows/` |

Counts are from the Git tree snapshot, not a runtime measurement. A re-count of baseline commit `6707de8930af60d3e201786067ebc03f4f48728a` on 2026-12-11 confirms 36 GitHub Actions workflow files (all under `.github/workflows/`), 182 test files, and 35 files under `scripts/`. Keep all 36 workflow files in `.github/workflows/`; GitHub Actions discovers workflow definitions from that location. Android-specific workflows/tests are listed in the repository but are outside the verification scope for this mapping.

## 2. Runtime loading graph (verified path references)

### Server boot path

```text
package.json: start
  └─ node server_bootstrap.js
       ├─ static filesystem checks against root-level files
       ├─ dynamic imports using ./<root-file>.js
       │    ├─ omega_universal_entity_identity_engine.js
       │    ├─ omega_country_semantic_bridge.js
       │    ├─ omega_reasoning_dispatcher.js
       │    └─ omega_server_ai_gateway.js
       ├─ validates every CANONICAL_AI_SCRIPTS entry with
       │    fs.existsSync(new URL('./' + name, import.meta.url))
       ├─ rewrites index.html script tags and injects
       │    <script src="/<name>" defer></script>
       └─ imports ./server.js
             ├─ imports multiple root-level runtime modules
             ├─ resolves index.html and JSON data with __dirname
             └─ serves repository root through express.static(__dirname)
```

**Migration blockers:** Moving any referenced root script or JSON requires coordinated updates to ESM imports, filesystem existence checks, server path constants, generated script URLs, and static serving. A directory-only change is not safe.

### Browser boot path

`index.html` directly references root-level scripts and nested `omega_ui_v2/` modules. The direct script list includes:

- Core/map: `omega_android_compat_v1.js`, `omega_shared_json_asset_loader_v1.js`, `design-tokens.js`, `leaflet.js`, `omega_country_runtime_data_v1.js`, `omega_simulation_runtime.js`, `omega_world_simulation_scheduler_v1.js`, `omega_daily_workload_scheduler_v1.js`, `map-engine-1.js`, `map-engine-2.js`, `offline-hybrid-map.js`.
- Government/ministry: `omega_ministry_registry.js`, `omega_ministry_state_provider.js`, `omega_ministry_information_policy.js`, `omega_ministry_decision_framework.js`, `omega_ministry_state_transaction.js`, `omega_ministry_domain_engines.js`, `omega_ministry_interoperability_system.js`, `omega_ministry_runtime_v1.js`, `ministry_engine.js`, `cabinet_engine.js`, `omega_ministry_entry_v3.js`.
- Finance/economy: `omega_finance_ministry_runtime_v1.js`, `omega_forex_monetary_engine_v1.js`, `omega_macro_stability_runtime_v1.js`, `omega_finance_analytics_runtime_v1.js`, `omega_government_banking_runtime_v1.js`, `omega_world_bank_lending_runtime_v1.js`, `omega_economic_transmission_runtime_v1.js`, `omega_national_accounts_runtime_v1.js`, `omega_global_market_system.js`, `omega_global_trade_system.js`, `omega_npc_national_macro_economy_runtime_v1.js`.
- Resource/industry: `resource_ministry_engine.js`, `omega_resource_*runtime*.js`, `omega_resource_*bridge*.js`, `omega_resource_gameplay_binding_v1.js`, `omega_resource_industrial_network_v1.js`, `omega_country_inventory_runtime_v1.js`, `omega_factory_visual_catalog_v1.js`, `omega_private_enterprise_lifecycle_v1.js`, `omega_private_company_capital_runtime_v1.js`.
- AI/minister/NPC: `omega_language_system.js`, `omega_language_batch03_semantic_extension.js`, `offline_semantic_brain.js`, `offline_query_engine.js`, `omega_production_semantic_runtime_v3.js`, `omega_ai_integrity_layer.js`, `omega_ai_integrity_canonical_bridge.js`, `omega_cognitive_engine.js`, `omega_reasoning_dispatcher.js`, `omega_universal_ai_runtime.js`, `omega_ai_context_bridge.js`, `omega_minister_*.js`, `minister_*.js`, `omega_opponent_*.js`.
- UI v2: files under `omega_ui_v2/`, including `navigation-registry.js`, `ministry-visual-registry.js`, `module-loader.js`, `app.js`, `integration.js`, `world-command-dock.js`, and bridge/presentation modules.

This is a categorized list of direct browser entry points and known boot injections, not a claim that every listed file imports every other file.

### JSON/data loading

- `server.js` constructs absolute data paths from `__dirname`, including `index.html`, country registry/profile files, `cities.json`, `economy.json`, `population.json`, and `society.json`.
- The server also reads root JSON assets such as `resources.json`, `resources_2.json`, `resource_type_extensions_v1.json`, `offline_language_vocabulary.json`, `ministers.json`, and `minister_country_roster_manifest_v1.json`.
- `omega_shared_json_asset_loader_v1.js` resolves requested paths against the browser location and calls `fetch(path)`; it coalesces in-flight requests and caches canonical session assets. Relative URL changes therefore affect this loader's callers.
- JSON assets are not all interchangeable. Resource catalogs, country registries, baselines, and save/session data have separate ownership and must not be bulk-relocated without updating every producer and consumer.

### Offline browser cache

`omega-offline-map-sw.js` maintains an explicit `CORE_ASSETS` list and a separate `REQUIRED_FACTORY_INPUT_ASSETS` list. It caches root-relative JS, CSS, JSON, and visual assets. Moving a runtime/data file requires updating both the URL references and cache versioning/invalidation strategy; otherwise online and offline startup can diverge.

## 3. Subsystem ownership map (root-level code families)

| Family | Representative root modules | Main dependency surfaces |
|---|---|---|
| Core boot / world / clock | `server_bootstrap.js`, `server.js`, `omega_kernel.js`, `omega_simulation_runtime.js`, `omega_game_lifecycle_runtime_v1.js`, `omega_world_simulation_scheduler_v1.js`, `omega_daily_workload_scheduler_v1.js` | Node ESM imports, browser script order, server static routes, save/session lifecycle, tests |
| Economy / finance | `omega_finance_ministry_runtime_v1.js`, `omega_forex_monetary_engine_v1.js`, `omega_macro_stability_runtime_v1.js`, `omega_economic_transmission_runtime_v1.js`, `omega_national_accounts_runtime_v1.js`, `omega_npc_national_macro_economy_runtime_v1.js`, `omega_global_market_system.js`, `omega_global_trade_system.js`, `omega_world_bank_lending_runtime_v1.js` | Core simulation, country data, finance/rule JSON, market/trade, UI, test scripts |
| Resources / mines / industry | `resource_ministry_engine.js`, `omega_resource_economy_runtime_v2.js`, `omega_resource_industrial_network_v1.js`, `omega_resource_logistics_runtime_v1.js`, `omega_resource_endowment_runtime.js`, `omega_resource_gameplay_binding_v1.js`, `omega_country_inventory_runtime_v1.js`, `omega_resource_mine_management_v1.js` | Resource ontology/catalogs, country resource context, mine/site records, transport catalogs, warehouses, factories, global market, service-worker assets |
| Ministers / ministries / government | `omega_minister_state_system.js`, `omega_minister_runtime_v2.js`, `omega_minister_integration.js`, `minister_capability_engine.js`, `minister_behavior_engine.js`, `minister_recruitment_engine.js`, `omega_ministry_*.js`, `omega_government_*.js` | Minister JSON/roster, country state, ministry registry/providers, UI entry points, server-injected scripts |
| AI / semantics / language | `omega_universal_ai_runtime.js`, `omega_ai_context_bridge.js`, `omega_cognitive_engine.js`, `omega_reasoning_dispatcher.js`, `omega_universal_entity_identity_engine.js`, `omega_country_semantic_bridge.js`, `omega_resource_semantic_bridge.js`, `offline_semantic_brain.js`, `offline_query_engine.js`, `omega_language_*.js` | Boot order, global registries, offline lexicon/knowledge JSON, minister and resource services, server AI gateway, canonical chain scripts |
| NPC / diplomacy / security | `omega_opponent_*.js`, `opponent_country_rules.js`, `omega_autonomous_national_trade_decision_engine_v1.js`, `omega_bilateral_trade_agreement_system_v1.js`, `omega_black_market_*.js`, `omega_sanction_response_runtime_v1.js` | Country behavior, AI/minister state, economy/trade, treaty/rules JSON, UI and E2E tests |
| UI / map / presentation | `map-engine-*.js`, `offline-hybrid-map.js`, `ui_engine_core.js`, `presentation-engine.js`, `omega_ui_*.js`, `omega_home_ministry_*.js`, `omega_ui_v2/` | index.html script order, CSS/assets, DOM IDs, global APIs, server-injected scripts, service-worker cache |
| Data/build tooling | `scripts/build_*.mjs`, `scripts/enrich_*.mjs`, `scripts/scale_*.mjs`, `scripts/omega_*.mjs` | Root JSON input/output contracts, package scripts, workflow paths, generated data consumers |

The table identifies ownership domains for future folder planning. It does not authorize changing subsystem ownership or combining authoritative runtime ledgers.

## 4. Test and CI dependency surfaces

- `package.json` has many named test scripts that invoke root-level JS files, `test/*.test.*`, and `scripts/test_*.{cjs,mjs}` directly. Its `lint` command also contains explicit paths. A move requires updating all script strings and any workflow commands that invoke them.
- The `test/` directory already groups a large suite of Node tests by subsystem. Keep test files together under the existing test root in the first migration pass; reorganizing tests themselves would create another independent path migration.
- `scripts/` contains both build/data-generation tools and standalone tests. Do not move every script with a `test_` prefix until package/workflow references have been inventoried.
- GitHub Actions workflow definitions remain under `.github/workflows/`. Their working-directory assumptions, shell paths, artifact paths, and test commands are additional consumers of repository paths.
- Android-related workflow/test files exist in the repository but are deliberately not part of this work's test execution.

## 5. Safe migration rules

1. Do not move files from root until the import/reference graph for that file is enumerated across the whole repository.
2. For each candidate file, record: ESM imports/exports, dynamic imports, `<script src>` references, server filesystem paths, `fetch()`/asset URLs, service-worker cache entries, package scripts, workflow commands, test fixtures, and documentation links.
3. Preserve classic browser script ordering and global initialization contracts. A new folder path is not a substitute for dependency-order validation.
4. Preserve JSON authority and file identity. Do not rename/move authoritative resource, inventory, warehouse, save, or country-baseline data in the same change as runtime code.
5. Keep `.github/workflows/` intact. YAML workflows are already grouped correctly.
6. Move one bounded subsystem per change. Update all consumers in the same commit, then run that subsystem's non-Android tests plus boot/path checks.
7. Only merge after the affected workflows pass and the application entry paths are verified. A documentation-only dependency map is not proof that runtime loading has become faster.

## 6. Next mapping work before any runtime move

- Generate a machine-readable static reference inventory for all tracked JS/HTML/CSS/JSON/MD/YAML files (imports, dynamic imports, script URLs, fetch paths, filesystem paths, package commands, workflow commands).
- Resolve dynamic/global dependencies that static import analysis cannot see (global symbols, registration side effects, execution order, DOM contracts).
- Trace each JSON asset to its generator, runtime owner, cache policy, and consumers.
- Define target folders only after these edges are reviewed. Candidate domain boundaries are `src/core/`, `src/economy/`, `src/resources/`, `src/ministers/`, `src/ai/`, `src/government/`, `src/ui/`, and `data/<domain>/`; these are proposals, not existing paths.

## 7. Known limitation

This version records verified repository-wide counts and concrete boot/server/browser/cache/package path references. It is a first-pass dependency map, not a complete per-symbol call graph: the game uses classic scripts, globals, dynamic imports, runtime-generated script tags, and data-driven loading. Those edges need an automated scan plus runtime validation before any JavaScript relocation.

## 8. Machine-readable dependency inventory

The repository also contains a repeatable static inventory:

- Generator: `scripts/architecture/generate_js_dependency_inventory.mjs`
- Snapshot: `docs/architecture/JS_DEPENDENCY_INVENTORY_V1.json`
- Automation: `.github/workflows/omega-js-dependency-inventory.yml`

Run `node scripts/architecture/generate_js_dependency_inventory.mjs` from the repository root to refresh the snapshot. The generator is read-only apart from that declared output file. The workflow runs the same scanner for relevant pull requests and pushes, uploads the generated JSON, and updates the snapshot in the pull request branch when it changes.

The JSON records repository file paths, extensions, sizes, coarse ownership roles, package scripts, workflow steps, and literal import/asset/path references. Files and edges also carry heuristic domain tags for resource/industry/logistics, finance/treasury/banking, markets/trade/commerce, food/agriculture, and national economy/demand; these tags provide an economy-focused filter without claiming runtime ownership. Reference edges carry a confidence level, source line, resolution classification, and a short evidence excerpt. High- and medium-confidence edges are listed individually; low-confidence literal-string matches are summarized separately to avoid presenting guessed paths as verified dependencies.

Directory references, server API routes, temporary runner paths, archived `legacy-ui/` sources, and unresolved local file paths are classified separately. This remains a static first-pass map: runtime-generated URLs, globals, registration side effects, and dynamic values still require targeted runtime review before moving files.
