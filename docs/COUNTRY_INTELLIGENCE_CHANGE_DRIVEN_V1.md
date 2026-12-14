# Country Intelligence: Change-Driven Review and Country-Specific Work

**Implementation:** 2026-12-15  
**Runtime:** Opponent Country Rules v4.5.0; Country Behaviour Engine v1.1.0

## Scope and preserved boundaries

This change reuses the existing World Simulation Scheduler, Country Runtime, 28-layer Opponent Country Rules pipeline, adaptive strategy scorer, Ministry Interoperability handlers, and ministry/project/transaction executors.

It does not create a second world clock or a second country scheduler. It does not change Production Rotation, factory throughput, economic settlement rules, or the existing bounded Military, Diplomacy, Market, Trade, and Foreign Action jobs.

The World Simulation Scheduler continues to own bounded daily work. Country Intelligence controls only when a country receives another expensive strategic review.

## Country-specific intelligence

A country review is built from that country's resolved identity and observed state. The existing evidence pipeline reads the current economy, resources, industry, finance, population, infrastructure, trade, security, diplomacy, military readiness, technology, projects, and other registered signals. The behaviour engine derives country-specific traits and action preferences from available evidence and registered gameplay assets.

Missing evidence remains unavailable/unknown. Historical or registered macro observations remain distinguishable from current authoritative game state; they are not silently promoted into live state. The adaptive scorer continues to apply source confidence to candidate scores. No universal country score or guessed fallback is introduced by this change.

## Change-driven review gate

Each country has a persisted source version and a last-observed source version. The version is changed when a country-specific source event is received or an existing outcome handler marks that country dirty.

Before `Kernel.snap()`, dataset field observation, gap/scenario analysis, resource-flow analysis, forecasts, and the decision layers run, the scheduler checks whether the country is due or its evidence version changed.

- First review: run once to build the evidence baseline.
- No changed source and not due: return `SKIPPED / NOT_DUE` before snapshot hydration.
- Country-specific source event: increment only the affected country's source version and make its next scheduled review eligible immediately.
- Event with no resolvable country identity: mark the global source version; countries refresh in their bounded scheduler slots rather than starting an unbounded all-country pass.
- Event arriving during a review: retain the dirty/version change and schedule another review on the next turn; it is not cleared by the in-flight review.
- Periodic fallback: background countries are reviewed every seven turns; countries with observed pressure/scenarios are reviewed every three turns. At each due review, the country's derived behaviour profile is explicitly refreshed before the snapshot, so this catches silent changes made by legacy sources that do not emit an invalidation event.

The existing scheduler's per-turn country and event budgets remain authoritative. A new event never triggers an unbounded all-country analysis loop.

## Event coverage

The invalidation list covers the game's existing event families for finance, command/ministry state, trade offers and bilateral trade agreements, resource inventory/production/import/export, factories and industry, projects and housing, market prices, treaties and diplomatic changes, military recruitment/training/equipment/readiness/facility capacity/force structure, intelligence beliefs/threat assessments, war declarations, border-conflict escalation, and sanctions.

When an event names a source and target (for example, a bilateral trade settlement), both resolvable country IDs are invalidated. Unknown IDs are ignored; a completely unidentifiable change falls back to the global source version.

## Reuse the same country data index

Country data is already kept in a bounded working set. Array-backed country datasets now build one identity-alias index lazily, then reuse it for country record lookups. Replacing or releasing a dataset invalidates its index. Existing object-key lookups and a correctness fallback remain available.

Diagnostics expose index builds, indexed rows, lookups, hits, misses, and fallback scans. The fallback is intentional for unusual/unindexed source shapes; a non-zero fallback count should be investigated rather than hidden.

## Behaviour profile cache

Country Behaviour Engine caches completed profiles by canonical country identity and Country Intelligence source version. The cache is bounded to 256 profiles, returns defensive copies, and evicts/rebuilds a country's profile when its source version changes. When the source-version bridge is unavailable, profile caching is disabled rather than risking stale decisions.

## Decisions and real execution

Analysis is not considered execution. A selected action still passes through the existing feasibility and authority checks, then creates an idempotent command/order for the owning ministry, project, trade, transaction, or policy executor. The country AI does not directly mutate ministry-owned authoritative state.

The existing end-to-end opponent runtime test verifies that an accepted country decision can create a project, change the relevant capacity, complete its lifecycle, and consume reserved resources. Existing runtime tests also cover a resource deficit selecting an import quantity, a surplus selecting export, and a balanced state selecting HOLD. The new change-driven tests add checks that unchanged countries skip before hydration, relevant source events re-open the review, unrelated countries keep their own source version, and row indexes are built once.

The runtime's current Memory, bounded decision history, evidence trace, command IDs, executor orders, and outcome events remain the record/reconciliation path. This change does not add a second action journal that could diverge from the authoritative executors.

## Production-time target and measurement

Production Rotation is deliberately untouched. No factory is skipped, no production quantity is deferred, and no mandatory settlement is moved out of its authoritative phase.

The optimisation here reduces duplicate Country Intelligence work: unchanged countries do not repeat deep snapshots and analysis; country record scans are replaced by reusable indexes; and country profiles are cached by source version. The World Simulation Scheduler already has measured/adaptive bounded NPC work.

This implementation cannot honestly promise a total production cycle below eight seconds without measuring the complete production/runtime path on the target game workload. Compare production phase duration, country review count, unchanged-skip count, source invalidations, row-index build/fallback counts, and total turn duration before and after. A cycle budget must never silently drop mandatory production or settlement work.

## Diagnostics to inspect

- `Omega.OpponentCountryRules.diagnostics().sourceChangeTracking`
- `Omega.OpponentCountryRules.diagnostics().countryRecordIndex`
- `Omega.CountryBehaviorEngine.diagnostics().profileCache`
- Existing World Simulation Scheduler adaptive evaluation-performance diagnostics
- Country Intelligence trace entries in `L24_MULTI_RATE_SCHEDULER`, `L03_WORLD_STATE_KERNEL`, `L27_RUNTIME_DEBUG`, and `L26_EVIDENCE_TRACE`

A successful optimisation should show repeated unchanged-country calls as skips before `L03_WORLD_STATE_KERNEL`, country versions changing only for affected countries, and few/no repeated full source-row fallback scans.
