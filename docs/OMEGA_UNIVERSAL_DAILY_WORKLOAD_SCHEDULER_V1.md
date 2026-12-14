# OMEGA Universal Daily Workload Scheduler v1

**Milestone:** Player-country daily workload orchestration
**Status:** Integrated with the existing Resource Economy turn participant
**Clock authority:** Omega.Simulation
**Checkpoint authority:** Omega.EconomyPhaseCheckpoints

## Purpose

The game must not maintain a manually written Day 1 / Day 2 / Day 3 execution list. The universal planner discovers outstanding work from the authoritative domain checkpoints and calculates which complete domain-period to execute next.

It is a workload planner, not another game clock, economic database, country scheduler, or UI renderer.

## Current registered workstreams

| Workstream | Existing page identity | Priority | Cadence | Dependency | Status |
| --- | --- | ---: | --- | --- | --- |
| Resource extraction / Mining | resource-ministry | 10 | Every game day (`cadenceTurns: 1`) | None | Enabled when the endowment runtime is ready |
| Industrial production | industry | 20 | Every game day (`cadenceTurns: 1`) | Same-day Resource period must be reconciled first | Enabled when the industrial runtime is ready |
| Food & Agriculture | agriculture_food | 30 | Every game day (`cadenceTurns: 1`) | Independent food inventory and population-demand ledger | Enabled when runtime and population evidence are available |

The existing Resource Ministry, Industry and Agriculture & Food page identities are not renamed or removed. Page identity is metadata for workload visibility and future page-level reporting; opening a page does not start or pause authoritative simulation.

## Automatic planning algorithm

1. Read the active player's canonical country and exact session ID. A missing or mismatched identity fails closed.
2. Read each enabled workstream's own progress contract. Resource/Industrial retain their existing economy phase checkpoints; Food reads its own persisted country/session checkpoint. The scheduler does not copy or replace domain ledgers.
3. Compute the next unprocessed period for each workstream.
4. Remove work whose dependency is not yet reconciled. For example, Industrial period 12 cannot run until Resource period 12 has committed.
5. Select the oldest eligible game period, then use the registered priority as the tie-breaker. This produces a dependency-safe sequence such as Resource 12 → Industrial 12 → Resource 13 → Industrial 13.
6. Execute bounded work slices. The default maximum is four committed period slices on constrained/mobile devices and eight on standard devices. A soft elapsed-time budget is also applied; the mandatory first pass across enabled domains is not cut off by that soft budget.
7. Yield to the browser between atomic domain-period operations. Existing mine extraction and factory-input processing retain their own cooperative yields.
8. Advance no progress in the planner's view unless the owning domain checkpoint advanced after its existing ledger/warehouse reconciliation. A failed period remains pending and blocks its dependent work.

A period slice is deliberately a whole reconciled domain period, not an arbitrary subset of factories. The industrial runtime performs country-wide requisition planning so factories do not gain an allocation advantage from asset order; splitting that transaction by factory would change its allocation semantics. Mine extraction already batches mine occurrences and yields inside its period runner.

## Why this is not a hard-coded alternating day table

A fixed table such as “Day 1 industry, Day 2 mining, Day 3 food” can violate production dependencies, skip overdue periods, or run a factory before its raw-material period is reconciled. The planner instead computes the sequence from actual outstanding checkpoints on every turn. When a save contains multiple missed periods, the planner processes a bounded number and leaves the rest visibly pending; it does not mark unfinished days complete.

The scheduler's bounded slices are periods of work, not a promise that every domain finishes in one browser frame. A single period can exceed the soft budget because existing ledger transactions are atomic. Such work yields internally where the domain already supports it and keeps its checkpoint pending until reconciliation succeeds.

## Daily cadence and reusable structural indexes

Every enabled production workstream uses the same one-game-day cadence. The current order is Resource / Mining for day N, followed by Industrial / Factory production for that same day N, before either domain advances to day N+1. Factories are planned country-wide in one industrial period; the scheduler does not rotate factory groups or assign different ministries to alternating game days.

Structural lookup data is reused across daily snapshots: batch-to-resource positions remain indexed while batch identity and ordering are unchanged, and site-flow batch/site identity lookups are extended for newly appended rows. The caches are country-scoped and bounded. If row order or retained history changes in a way that invalidates positions, the relevant index is discarded and rebuilt.

This does not cache mutable economic results. Each game day still reads the current batch quantities, warehouse balances, reservations, production inputs, extraction output and settlement state. Only the expensive structural scan/group/sort is reused; stock and production outcomes remain day-specific.

## Measurement-driven NPC AI budget

The world scheduler now persists a bounded rolling performance profile separately for constrained and standard devices. Every NPC country evaluation contributes its measured duration, main-thread blocking time and long-task observations to the active device profile. The recent sample window is capped at eight evaluations; the duration estimate uses an exponential moving average.

The next game turn uses that profile to set the active-country and macro-country evaluation ceilings. With no usable samples, the existing limits remain unchanged (2 active + 4 macro on constrained devices; 4 active + 8 macro on standard devices). Once at least two samples exist, the scheduler targets 45% of the constrained turn budget or 55% of the standard turn budget for NPC evaluations. If measured cost exceeds that budget, the work cap is lowered and at least one slot is allocated to each tier; the hard turn budget can still stop execution before both slots complete. Sustained blocking or a recent long task applies a stricter cap (2 total constrained evaluations or 4 standard evaluations). The existing hard turn budget, event processing, player handlers, active-country priority and macro round-robin cursor remain authoritative; measured caps are upper bounds and the hard turn budget may stop work sooner.

These measurements and limits are persisted under `simulation.worldSimulationScheduler.evaluationPerformanceV1` so they survive save/load and scheduler recreation. Constrained and standard device profiles do not contaminate each other's samples. Diagnostics and the per-turn result expose the selected limits and the reason for any reduction.

## Why ministry-day rotation is not enabled yet

Mining, industrial production and Food & Agriculture still reconcile a complete ledger period every game day. Resource and industrial checkpoints require contiguous period commits with extraction-to-warehouse and finished-goods reconciliation; Food independently requires `periodTurn === lastProcessedTurn + 1` and applies daily population consumption and production. The workload planner's `cadenceTurns` filter alone cannot safely skip a period: it would leave a checkpoint gap or cause the skipped periods to be caught up together on the next active day. Therefore the three daily workstreams remain enabled rather than pretending that a cadence change provides safe alternation.

A correct staggered schedule needs explicit no-op period commits plus elapsed-time-aware extraction, factory-cycle/transport advancement and food consumption/seasonality across every skipped calendar day, with reconciliation evidence for each affected ledger. Those domain-runtime changes are not included in the NPC AI budget optimization. Do not change these cadences to three days until that full accounting path and its Mine → Warehouse → Factory → Finished Goods → Market / Food ledger regressions are implemented.

## Food & Agriculture boundary

The agriculture_food domain now runs through `omega_food_agriculture_runtime_v1.js`. It owns `state.food[countryId].agricultureRuntimeV1.inventoryTonnes` and its own production/consumption/shortage ledger; it never writes to raw-resource inventory, mine ledgers, factory inputs or finished-goods warehouses. Population comes from the active country population state or `population.json`. Per-capita demand, opening food coverage, local production capacity and monthly seasonality are explicit game rules in `food_agriculture_rules_v1.json`, not claims of observed real-world stock or yields. If population evidence is missing, the period is checkpointed as `UNOBSERVED` and no quantity is fabricated. The module is loaded in the production page/server boot and offline service-worker asset set.

## Separation of responsibilities

- Omega.Simulation remains the only game clock and turn coordinator.
- Omega.WorldSimulationScheduler continues bounded NPC PLAYER/ACTIVE/MACRO country work and world-event handling.
- Omega.DailyWorkloadScheduler plans the selected player's domain-period workload.
- Omega.EconomyPhaseCheckpoints remains the persisted source of truth for resource and industrial period progress; Food persists its own country/session checkpoint under its authoritative food state.
- Resource, mine, warehouse, industrial, finished-goods, market, trade and Treasury ledgers remain with their existing domain authorities.
- Finance/NPC macro cadence remains on its existing scheduler path; the player planner does not duplicate it.
- Ministry page visibility remains separate from simulation execution.

## Regression coverage

test/omega_daily_workload_scheduler_v1.test.mjs covers:
- 100 daily turns and both enabled workstreams;
- dependency-safe Resource → Industrial order;
- automatic bounded catch-up slices;
- failure blocking and later recovery;
- exact player/session identity checks;
- duplicate in-flight turn coalescing;
- preservation of page IDs and separate Food inventory/production/consumption reconciliation.

The scheduler regression is included in npm run test:omega-economy-phase-audit. Browser E2E and Android tests are not part of this change. Android test execution remains skipped.

## Player-country-first market refresh scope

The selected country owns the detailed daily resource and industrial workload. A committed-day market refresh follows the same identity and does not treat every country's stored inventory as live simulation output.

- Resource discovery uses the canonical raw-resource/factory catalog and the selected player's current inventory, production and consumption keys.
- Other countries' posted import requests and seller offers remain in the global order-book pass. They are needed for real cross-border price discovery and are not discarded.
- Other countries' baseline inventory, production, consumption and strategic-reserve keys are not scanned to manufacture daily reference-only liquidity.
- The explicit unscoped market rebuild remains available for full-world diagnostics and legacy callers.
- The automatic daily snapshot reuses stable root/domain source identities; it does not enumerate every top-level country key to validate a cache hit. Explicit synchronous full-world rebuilds retain structural-key validation for legacy callers and out-of-session data changes. Session/domain identity changes also rebuild the index. Daily country transactions update values inside existing country buckets, so this keeps the player-day path free of repeat world-wide key scans without removing structural validation everywhere.

This preserves one authoritative player-country simulation, bounded NPC/event work and the existing market/settlement authorities. It does not add another scheduler or game clock.
