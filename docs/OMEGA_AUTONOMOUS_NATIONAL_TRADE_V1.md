# OMEGA Autonomous National Trade Decision Engine v1

## Purpose and ownership

This module is a bounded decision orchestrator, not another economy, market, scheduler, inventory, FX, transport, or settlement engine. It consumes existing country resource-demand snapshots, Global Market quotes and supplier availability, bilateral diplomacy, Global Trade FX values, and the Bilateral Trade Agreement API. Trade state is changed only through the existing Ministry Interoperability transaction and bilateral API.

The player-selected country is always excluded. The handler runs only on the existing World Simulation Scheduler's ACTIVE and MACRO tiers. It creates no timer, worker, animation loop, world-roster scan, or network-backed AI request.

## Country-scoped demand evidence

The engine does not read the player's cached `resource.demandRuntime` as an NPC snapshot. It calls the additive `Omega.ResourceNationalDemandRuntime.evaluateDemand(countryId)` API. This API reuses the canonical demand formula, resource catalogue, country population/economy/military observations, active factory recipe capacity, inventory book, protected stock, and confirmed inbound import requests. It returns a bounded read-only `profiles` array with demand, available/spendable stock, inbound quantity, unresolved requests, deficit, surplus, provenance and UNKNOWN markers. It never debits inventory, publishes a demand cache, changes the country state, or sends a Ministry command.

The detailed Resource Economy turn participant remains player-country-only. NPC countries receive only this read-only demand calculation; their mine/factory production is not simulated in parallel or on every world turn. Resource identities remain sourced from the existing resource profiles and observed country state.

## Physical stock-flow and loss evidence

The Resource Economy runtime now exposes an additive physical-evidence API, with all mutations routed through the existing Resource Ministry command handlers:

- `captureStockFlowPeriod(countryId)` records the opening inventory/batch position for `GAME_TURN_n` before player-country extraction, transport, production and settlement work. The following turn captures the prior period's closing position where turns are contiguous.
- `writeOffInventory(countryId, {eventId, resourceId, quantity, unit, reason})` debits only free, warehouse-backed physical stock. It updates aggregate inventory, the appropriate raw/processed warehouse, batch remainder, inventory lot, inventory ledger and canonical stock-loss ledger atomically. Event IDs are idempotent; a conflicting replay is rejected.
- `processStorageDeterioration(countryId, {policy, knownResourceIds})` accepts only explicitly simulation-only policy. It uses per-commodity grace turns and per-eligible-turn rates, persists fractional carry by batch, and creates measured-zero observations without synthetic loss rows.
- `recordShipmentLoss(countryId, {eventId, shipmentId, resourceId, quantity, reason})` binds the loss to the real shipment and source batch. Mine-held cargo loss changes the shipment, held-flow and batch balances without debiting already-dispatched warehouse stock a second time. Factory-bound loss adjusts the actual source inventory, warehouse availability, reservation, batch, lot and unit-bridged target quantity.
- `attestStockLossCoverage(countryId, source)` records source-scoped STORAGE, TRANSPORT and PRODUCTION coverage. Production measurements distinguish MEASURED_EVENTS, MEASURED_ZERO and UNOBSERVED; a reported loss cannot exceed its consumed input. Both `PRODUCTION_TRANSACTION_COMMITTED` and `FACTORY_MULTI_INPUT_PROCESSING_COMMITTED` records participate in production attestation. A multi-input factory run without source-bound loss evidence remains PARTIAL/UNOBSERVED; it is never treated as a measured zero. A later physical loss invalidates prior period attestation.

These are simulation-game physical ledgers, not claims about measured real-world commodity deterioration or losses. Unknown measurement remains UNOBSERVED. The Resource Economy regression suite exercises stock write-off, fractional deterioration, mine-haul and factory-bound cargo losses, output-residue coverage, production-loss bounds, measured-zero evidence, replay idempotency and post-attestation invalidation.

The active-country Resource Economy turn participant captures the opening stock-flow period before its first physical mutations. Other countries are not started in parallel detailed factory/mine simulations.

## Per-country state machine

Each NPC country has a checkpoint at `trade.autonomousNationalTradeDecision`, owned by the Trade Ministry and written through Ministry Interoperability. Each saved plan keeps two separate arrays: `candidates` remains the authoritative structural-contract/proposal work queue, while `publicIntents` stores evidence-backed read-only national import/export statements for the Market EOI screen. Raw-resource contract candidates must never replace or suppress their separate public-intent projection. The UI reads `publicIntents` first and falls back to legacy `candidates` only for older saves. The EOI projection is refreshed from the country's read-only demand snapshot after each successful scheduled NPC aggregate-industry and national-demand pass (the bounded 12-day country rotation includes every NPC country, with up to eight additional priority countries each turn). It records `publicIntentsUpdatedTurn`; it is independent of the 25-turn contract/proposal decision cooldown and does not consume the autonomous trade planner's `lastProcessedTurn`. Existing saved plans are backfilled on first visit. Displaying or refreshing an intent does not create a bilateral proposal, reserve stock or settle a trade.

1. **PLAN** evaluates one fresh country-scoped read-only demand snapshot, checks a bounded list of known diplomatic partners and ranks at most three import/export opportunities.
2. **PUBLIC INTENT** retains those evidence-backed candidates in the existing checkpoint. The Trade & Commerce screen reads the saved candidate plan and shows each country’s highest-priority statement as either “wants to buy” or “has surplus to sell”. Reading the screen does not call demand evaluation, scan suppliers, rebuild the Global Market or mutate country state.
3. **PLAYER RESPONSE** is available only when the NPC has addressed the selected player country. A player click refreshes bilateral market intelligence for that country pair and submits a proposal through the existing Bilateral Trade Agreement API. The API performs its existing stock, domestic-buffer, reserve, currency, relationship and feasibility checks. A sent proposal is not a contract or a completed trade.
4. **COUNTERPARTY REVIEW AND SETTLEMENT** remain with the existing bilateral agreement and Global Trade runtimes. Only their accepted contract, delivery, stock reservation, FX/Treasury and settlement handlers can move goods or money.
5. **EXPERIENCE** updates partner observations only from existing completed/failed delivery counters and SETTLED-only bilateral trade-balance evidence. Missing evidence remains UNKNOWN.

Production NPC planning uses the existing bounded Phase 2 path: evidence-backed candidate selection, one pairwise market-intelligence refresh, one proposal dispatch, and at most one counteroffer review per country visit. Saved checkpoints are migrated through the existing PLAN/VALIDATE/COUNTEROFFER lifecycle; proposal and counteroffer decisions still pass the bilateral API's stock, reserve, diplomacy, price, FX and Treasury feasibility checks.

## Decision rules

- Import need = max(0, target coverage × known daily demand − spendable stock − confirmed inbound).
- Export surplus = max(0, spendable stock after domestic consumption − domestic reserve coverage).
- Existing unresolved import requests, pending proposals, active bilateral contracts, blocked routes/embargo supplier lists, war/sanctions, unknown diplomacy, unknown demand, unknown stock, missing cleared price, and unknown FX are not converted to zero or used to authorize a contract.
- Partner discovery uses the supplier list returned by the existing Global Market for imports and only the country's bounded, already-known diplomatic relation keys for exports. It does not enumerate the 197-country roster.
- Candidate ranking is deterministic. It considers need/surplus urgency, observed relation score, known delivery reliability and buyer-currency cost where available.
- Contracts use the existing bilateral channel, market-linked pricing, 12-month duration and 30-day delivery intervals by default. Existing preview/activation rules remain authoritative.

## Bounds

The production read-only planner evaluates one selected NPC country's bounded national demand snapshot and ranks at most three import-gap or export-surplus statements. It does not enumerate diplomatic partners, call `GlobalMarket.suppliers()`, calculate bilateral seller prices, synchronize market intelligence, create proposals or evaluate counteroffers. A country statement has no chosen partner or quoted price; the daily checkpoint records only its resource, direction, quantity and evidence.

The Trade & Commerce screen reads the saved statements without rerunning national demand or rebuilding the Global Market. On an explicit player response, the existing bilateral market-intelligence API refreshes only the selected player/NPC pair, the current executable seller price is read for the correct selling country, and the existing proposal-feasibility/contract handlers retain authority. A proposal is not a completed transaction. This keeps routine NPC national reviews separate from player-initiated bilateral work.

The older partner-specific planner remains available only for controlled Phase 2 tests. The production planner uses the existing country scheduler; it does not create a second scheduler or alter the scheduler's own 8/4 macro and 4/2 active country caps or time budgets.

## Rollout and diagnostics

The checked-in production rules enable the bounded autonomous stages together:
- `autonomousProposals: true`
- `autonomousCounteroffers: true`
- `marketIntelligenceSyncEnabled: true`

Each eligible NPC visit remains constrained by the existing World Simulation Scheduler's ACTIVE/MACRO tiers and the per-country limits below. A country visit can refresh one bilateral market-intelligence pair, dispatch at most one feasible proposal, and evaluate at most one counteroffer. The player country remains excluded from automated decision work.

An NPC statement or proposal is not a completed transaction. The bilateral API remains authoritative: `previewProposal()` must return FEASIBLE; the recipient must review the proposal; contract activation, stock reservation, shipments, FX/Treasury movement and settlement remain on the existing bilateral and Global Trade pipelines. The planner does not directly mutate inventory or Treasury.

The runtime rejects partially enabled configurations. The previous all-enabled Phase 2 configuration remains supported for explicit controlled tests, but it is not the production default. Legacy pending MARKET_INTELLIGENCE/VALIDATE checkpoints are migrated back to PLAN without deleting their candidate list or sending an overdue proposal.
 
The scheduler handler never awaits the rules-file network fetch. Rules are preloaded during initialization; until ready, a scheduler visit returns immediately with `DEFERRED`. If rules cannot be loaded offline, the engine remains disabled instead of blocking the turn.

The public diagnostics API is `Omega.AutonomousNationalTradeDecisionV1.diagnostics()`; `getDecisionPlan(countryId)` exposes the current ranked candidate list and current phase for tests/debugging.

The engine does not create import requests or settle payments directly. A published intent is not an order, and a proposal is not a contract; the existing bilateral recipient review, two-sided contract replication, Global Trade request processing, stock reservation, FX, Treasury and settlement pipeline remain authoritative.
