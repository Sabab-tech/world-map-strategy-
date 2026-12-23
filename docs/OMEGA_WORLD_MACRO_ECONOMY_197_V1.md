# OMEGA World Macro Economy v1 — 197-Country Architecture

## Runtime ownership

- `omega_world_macro_economy_runtime_v1.js` registers one finalizer on the existing `Omega.Simulation` turn clock. It calculates the eight national scores and publishes one read-only country snapshot for each of the 197 playable ISO-3 identities.
- `omega_finance_ministry_runtime_v1.js` remains the sole writer of NPC `economy.gdp` for this model through `applyWorldMacroGdp()`. The scheduled Finance handler keeps the detailed player-country path; NPC Finance handlers return a skip result so a rotating tier cannot apply GDP or Treasury work for those countries.
- `omega_npc_national_macro_economy_runtime_v1.js` and `omega_world_simulation_scheduler_v1.js` retain their existing bounded NPC decision/event roles. The global macro pass does not create 197 detailed NPC decision engines.
- The global pass writes its checkpoints under `worldMacroEconomyV1` in the existing world state. GDP application markers are kept alongside the existing national economy record as `nationalMacroGdpStateV1`.

## Country-specific inputs, shared scoring

`omega_world_macro_economy_baselines_v1.json` contains exactly the 197 identities from `minister_country_roster_manifest_v1.json`. Each identity has its own 29 source-aware inputs, annual GDP-growth baseline, geographic metadata, and the explicit neighbouring-country links available in `country_general_data_registry_v1.json`. The source-baseline builder regenerates this snapshot from that registry and the canonical roster. A companion commodity resource-exposure builder uses the 197-country `resource_country_resource_context_index.json` to calculate qualitative supply-potential evidence for crude oil, natural gas, food, industrial metals, fertilizers and critical inputs. Both builders are checked by `npm run test:world-macro-economy`.

Every input keeps its value, observation year, source status, source ID/name, source method, indicator code, source URL, confidence, and data-gap note. Missing fields remain null/UNOBSERVED. Sub-indicator weights are re-normalized over observed components only. Trade exports/imports are used as GDP ratios only if their observation year matches the GDP observation year.

The eight outer weights are 18/14/14/12/10/10/10/12 (sum 100). The weighted score produces the initial annual growth adjustment:
`2.5 × (score − 50) / 50` percentage points. The country baseline is the registry's observed annual GDP growth, bounded for game stability. Indicator projections never write GDP.

## Time, catch-up and accounting

Daily and average-month rates are derived from the annual effective rate using 365 days and 30.4375 days per average month. Finance compounds the annual rate for every elapsed simulation turn using the Simulation turn duration and persists the last applied turn. When a country missed turns, historical per-turn growth slices are replayed; unrecorded gap turns use the current calculated rate. Applying the same turn again is idempotent.

A level shock is applied at its recorded event turn, before that turn's GDP compounding, and the event ID is persisted to prevent duplicate application. The macro GDP writer does not post Treasury, debt, tax, loan, or finance-ledger entries. Existing player-country Finance accounting and detailed ministry systems remain in control of the selected country.

## Event and commodity transmission

The runtime consumes the existing world scheduler's event stream and retains event IDs, start/end turns, severity, source/target/affected countries, and event effects. It can also observe existing bilateral war/sanction flags, domestic-instability signals, debt/inflation stress, and high-score investment conditions. Auto-generated events are deterministic for a continuing source/target relationship and are also enqueued through the existing scheduler event queue.

Direct, target, affected, border-neighbour, and retained-settled-trade-partner exposures are distinguished. Border exposure uses only explicit `borderingIso3` relationships in the country registry; island/landlocked countries with no listed neighbours are not assigned invented adjacency.

Six commodity groups start at a neutral model index of 100. Event pressure adjusts those modelled price indices. A separate 197-country resource-exposure file derives qualitative producer/supply-potential evidence from the existing national resource-context index. For example, Saudi Arabia's recorded crude-oil reserve context gives it a 45/100 crude-oil supply-potential signal. This is not evidence of current exports, export volume, or net-export status. Country-side price direction uses only the direction of unique retained `SETTLED` trade rows, not pending offers. Import dependence is left UNOBSERVED where the game has no settled import evidence. The market remains a modelled game index, not an external live commodity-price quote or a complete physical trade-volume model.

## Important source and model limitations

- The country registry is a dated snapshot with mixed indicator observation years, not a live data feed. The UI and checkpoint preserve source years/status; it must not label stale observations as current-year statistics.
- Input coverage varies by indicator. The builder exposes each metric's country coverage; an unavailable component is excluded and the score's available weight is reduced/re-normalized.
- Current trade-intelligence coverage does not provide complete bilateral physical commodity volumes for all 197 countries. Commodity group exposure is therefore based only on actual retained in-game settlement records.
- Neighbour effects are applied only where the country source registry provides a border link. It does not infer sea-neighbours or regional similarity.
- Auto-events are bounded deterministic game triggers, not a real-world forecast or a claim that every diplomatic crisis will automatically escalate to war.
- Risk is a separate warning score. It does not directly subtract GDP; only an active event or calculated macro modifier changes the annual growth path.

## Verification

The Node test suite covers exact 197-country roster inclusion, all 29 input identities, eight indicator weights, null/UNOBSERVED treatment, score weight renormalization, annual-to-daily/monthly compounding, the 196-NPC/one-player split, duplicate event IDs, regional and trade-partner exposure, commodity exporter/importer direction, war ending/recovery, GDP 40-turn catch-up and replay idempotency. The Android test suite is intentionally not part of this change.
