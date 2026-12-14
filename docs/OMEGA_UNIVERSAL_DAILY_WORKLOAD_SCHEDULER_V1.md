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
| Resource extraction / Mining | resource-ministry | 10 | Every 3 game days (`cadenceTurns: 3`, offset 0: Days 1, 4, 7…) | First scheduled phase in each 3-day cycle | Enabled when the endowment runtime is ready |
| Industrial production | industry | 20 | Every 3 game days (`cadenceTurns: 3`, offset 1: Days 2, 5, 8…) | Same-day Resource schedule checkpoint (active or explicit no-op) must commit first | Enabled when the industrial runtime is ready |
| Food & Agriculture | agriculture_food | 30 | Every 3 game days (`cadenceTurns: 3`, offset 2: Days 3, 6, 9…) | Independent food inventory and population-demand ledger | Enabled when runtime and population evidence are available |

The existing Resource Ministry, Industry and Agriculture & Food page identities are not renamed or removed. Page identity is metadata for workload visibility and future page-level reporting; opening a page does not start or pause authoritative simulation.

## Automatic planning algorithm

1. Read the active player's canonical country and exact session ID. A missing or mismatched identity fails closed.
2. Read each domain's persisted *schedule cursor* from `simulation.dailyWorkloadSchedulerV1.domains`; the actual Resource/Industrial and Food economic checkpoints remain with their existing owners.
3. Compute each domain's next scheduled calendar day. Mining is active on cycle offset 0, Industry on offset 1, and Food on offset 2.
4. On an off-rotation day, execute an explicit `NOOP_COMMITTED` schedule checkpoint with a stable evidence ID. It advances only the schedule cursor; it does not mint extraction, consume factory inputs, create finished goods, or post food quantities.
5. On its active day, a domain replays every still-unprocessed economic day sequentially from its own actual checkpoint through the active day. Each daily ledger period must reconcile before the next is processed.
6. Industry cannot begin its scheduled day until Mining's schedule checkpoint for that same calendar day is committed. Historical factory periods also filter source batches and shipments by their production/creation period, preventing future-period stock from being consumed early.
7. Select the oldest eligible schedule day and use registered priority as the tie-breaker. This produces Day 1 Mining → Day 1 Industry no-op → Day 1 Food no-op, then Day 2 Mining no-op → Day 2 Industry → Day 2 Food no-op, then Day 3 Mining no-op → Day 3 Industry no-op → Day 3 Food.
8. Execute bounded work slices. The default maximum is four schedule slices on constrained/mobile devices and eight on standard devices. A soft elapsed-time budget is also applied; the first pass across enabled domains is not cut off by that soft budget.
9. Yield to the browser between atomic domain-period operations. A failed active period cannot advance its schedule cursor or economic checkpoint; a failed prerequisite blocks dependent work.

A period slice is deliberately a whole reconciled domain period, not an arbitrary subset of factories. The industrial runtime performs country-wide requisition planning so factories do not gain an allocation advantage from asset order; splitting that transaction by factory would change its allocation semantics. Mine extraction already batches mine occurrences and yields inside its period runner.

## Three-sector rotation contract

The three-day order is now explicit and persisted: Day 1 Mining, Day 2 Industry, Day 3 Food, then repeat. `rotationOffset` defines each sector's position; `cadenceTurns` alone is never used to skip work. Every non-active sector receives an explicit no-op schedule commit with `status: NOOP_COMMITTED`, a period number and a stable evidence ID. This keeps the schedule cursor contiguous without writing fake economic ledger rows.

When a sector becomes active, it catches up its own authoritative economic checkpoint one calendar day at a time. Mining reuses `runCheckpointedResourceExtraction` and its P5 period IDs plus extraction-to-warehouse reconciliation. Industry reuses `runCheckpointedIndustrialProduction`, its due-cycle-before-requisition order, dated shipment advancement and finished-goods reconciliation. Food replays `runCountryDay` sequentially and validates crop production, consumption, shortage, closing stock and ledger evidence before committing each daily checkpoint.

The scheduler diagnostics preserve `workKind: ACTIVE` versus `workKind: ROTATION_NOOP` in each committed result, so daily phase reporting distinguishes real economic work from a schedule-only checkpoint.

The schedule cursor and economic checkpoint are deliberately separate. On a Mining off-day, for example, the schedule records a no-op for that calendar day; the mining economic checkpoint remains pending until the next Mining day replays the missed periods. Industry's dependency checks the same-day Mining schedule record (active or no-op), while production-period filtering prevents it from consuming a later mine batch during historical catch-up.

A period slice is a whole reconciled domain period, not an arbitrary subset of factories. Industry keeps country-wide requisition planning so asset ordering cannot change allocation. One active-sector slice may replay multiple daily periods; it can exceed the soft time budget because each ledger period remains atomic. A failure leaves the active economic checkpoint and schedule cursor pending for recovery.

## Daily cadence and reusable structural indexes

The scheduler cursor advances every calendar day, but only the sector assigned to that day performs economic work. Mining's actual economic checkpoint may therefore lag behind its schedule cursor until the next Mining day; the active Mining runner catches up all intervening days. Industry and Food follow the same pattern. Factories remain planned country-wide inside each historical daily Industry period; the rotation does not split factories into groups.

Structural lookup data is reused across daily snapshots: batch-to-resource positions remain indexed while batch identity and ordering are unchanged, and site-flow batch/site identity lookups are extended for newly appended rows. The caches are country-scoped and bounded. If row order or retained history changes in a way that invalidates positions, the relevant index is discarded and rebuilt.

This does not cache mutable economic results. Each game day still reads the current batch quantities, warehouse balances, reservations, production inputs, extraction output and settlement state. Only the expensive structural scan/group/sort is reused; stock and production outcomes remain day-specific.

## Measurement-driven NPC AI budget

The world scheduler now persists a bounded rolling performance profile separately for constrained and standard devices. Every NPC country evaluation contributes its measured duration, main-thread blocking time and long-task observations to the active device profile. The recent sample window is capped at eight evaluations; the duration estimate uses an exponential moving average.

The next game turn uses that profile to set the active-country and macro-country evaluation ceilings. With no usable samples, the existing limits remain unchanged (2 active + 4 macro on constrained devices; 4 active + 8 macro on standard devices). Once at least two samples exist, the scheduler targets 45% of the constrained turn budget or 55% of the standard turn budget for NPC evaluations. If measured cost exceeds that budget, the work cap is lowered and at least one slot is allocated to each tier; the hard turn budget can still stop execution before both slots complete. Sustained blocking or a recent long task applies a stricter cap (2 total constrained evaluations or 4 standard evaluations). The existing hard turn budget, event processing, player handlers, active-country priority and macro round-robin cursor remain authoritative; measured caps are upper bounds and the hard turn budget may stop work sooner.

These measurements and limits are persisted under `simulation.worldSimulationScheduler.evaluationPerformanceV1` so they survive save/load and scheduler recreation. Constrained and standard device profiles do not contaminate each other's samples. Diagnostics and the per-turn result expose the selected limits and the reason for any reduction.

## Rotation safety boundaries

- Mining catch-up retains one stable extraction period ID per missed day and reconciles positive mine ledger rows against raw warehouse receipts before each checkpoint commit.
- Industry catch-up evaluates each missed production date with the existing active historical-period context. Mine batches, finished batches and shipments created after the period being replayed are excluded from its dispatch/delivery and factory-input candidate sets.
- Factory cycles still complete before new requisitions are planned. Travel ETA, factory `finishTurn`/`finishDate`, construction progress and production period identity use the historical period being replayed, not the browser's latest wall-clock turn.
- Food stages each daily update locally, validates the crop-group stock-flow identities and matching production/consumption/shortage ledger rows, then swaps the staged model into authoritative state. Failed reconciliation leaves the prior inventory and checkpoint untouched. Missing population evidence still creates an explicit `UNOBSERVED` no-quantity period.
- The Resource, Industrial and Food ledgers remain independent. A schedule no-op is not represented as an extraction, shipment, factory transaction or food-consumption row.

The authoritative Simulation clock, selected country/session identity, world NPC scheduler and ministry UI pump are unchanged. This rotation does not make NPC countries run the detailed player economy, and ministry visibility does not control sector execution.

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

The canonical Simulation Clock regression in `test/omega_resource_true_e2e_pipeline.test.mjs` exercises eight real committed days, includes all three production runtimes, records each active historical economic period, verifies each off-day no-op evidence, and saves/restores the complete day-3 rotation state before continuing through day 8.

Regression coverage includes:
- three-sector Day 1 Mining → Day 2 Industry → Day 3 Food order across repeated cycles;
- explicit off-day no-op checkpoints, dependency blocking and failed active-period recovery;
- bounded catch-up beyond 365 game days without losing scheduled days;
- period-dated mine/finished batches and shipment temporal isolation during historical Industry catch-up;
- Food per-day transactional stock-flow and ledger reconciliation;
- exact player/session identity checks, duplicate in-flight coalescing and preservation of page IDs.

The scheduler regression is included in npm run test:omega-economy-phase-audit. Browser E2E and Android tests are not part of this change. Android test execution remains skipped.

## Player-country-first market refresh scope

The selected country owns the detailed daily resource and industrial workload. A committed-day market refresh follows the same identity and does not treat every country's stored inventory as live simulation output.

- Resource discovery uses the canonical raw-resource/factory catalog and the selected player's current inventory, production and consumption keys.
- Other countries' posted import requests and seller offers remain in the global order-book pass. They are needed for real cross-border price discovery and are not discarded.
- Other countries' baseline inventory, production, consumption and strategic-reserve keys are not scanned to manufacture daily reference-only liquidity.
- The explicit unscoped market rebuild remains available for full-world diagnostics and legacy callers.
- The automatic daily snapshot reuses stable root/domain source identities; it does not enumerate every top-level country key to validate a cache hit. Explicit synchronous full-world rebuilds retain structural-key validation for legacy callers and out-of-session data changes. Session/domain identity changes also rebuild the index. Daily country transactions update values inside existing country buckets, so this keeps the player-day path free of repeat world-wide key scans without removing structural validation everywhere.

This preserves one authoritative player-country simulation, bounded NPC/event work and the existing market/settlement authorities. It does not add another scheduler or game clock.
