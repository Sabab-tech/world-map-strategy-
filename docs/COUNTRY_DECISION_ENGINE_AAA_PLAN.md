# AAA Country Decision Engine — implementation plan

## Product and control boundaries
- All non-player countries use one shared country-aware analysis and decision framework.
- Each country is evaluated only from its own authoritative runtime state and observed bilateral records. No guessed GDP, debt, FX, tax, production, resource, military, or diplomatic values are presented as facts.
- The player country remains under player authority. The system may report its state and may process effects caused by NPC actions against it, but it must not select, enqueue, or execute player-country policy decisions.
- Strategic-country specializations are a later additive layer. They must not change the common baseline or leak one country's state into another.

## Common analysis coverage
1. Macro-economy: GDP, growth, inflation, unemployment, debt, debt/GDP, fiscal revenue/expenditure, tax revenue/rate, liquidity, foreign-currency reserves, exchange rate, imports, exports and trade balance.
2. Industry and resources: authoritative factory registry, operational/disrupted capacity, output, mines, inventory, production, consumption, reserves and commodity-level balances.
3. Military and security: personnel, units, readiness, mobilization readiness, logistics, recruitment, training and equipment queues.
4. Foreign affairs: bilateral relations, trust, trade/political ties, war and sanctions state, active treaties, pending negotiations and diplomatic incidents.
5. Intelligence: observed espionage capability, counterintelligence capability, threat beliefs, source coverage, covert-operation history and detected incidents.

Every metric carries an availability status and source path. Missing values remain UNAVAILABLE. Data quality reports coverage and missing indicators; derived ratios are labelled as derived.

## Analysis and decision architecture
- Reuse Country Runtime, Country Rules, Country Behavior, Adaptive Strategy, Deep Memory, Opponent Autonomy and the World Simulation Scheduler.
- Add a country/turn/source-version cached analysis API. It performs no world-roster scan and never becomes a second authoritative simulation state.
- Use analysis to select a bilateral target, evaluate cost, expected success, counterintelligence exposure and action feasibility.
- Keep evaluation, decision selection, command reservation, ministry execution, event publication and subsequent re-analysis as separate stages.
- Preserve existing ministry transaction ownership and execution authority.

## Economic and diplomatic reasoning
- Decisions compare current conditions, historical state already stored by the simulation, constraints and consequences. Import/export actions must use supplier availability, prices, reserves, trade-route capacity and bilateral restrictions when those observations exist.
- Treaty review uses observed relations first and adds treaty-type policy, supply/budget fit, prior treaty performance and detected diplomatic incidents. A counteroffer is distinct from acceptance; a negotiation request is not an active treaty.
- Military mobilization is gated by observed threat, readiness, manpower, equipment, logistics and fiscal affordability.
- Reserve mobilization is an executable NPC action only when reserve personnel, mobilization readiness, operation cost and duration are observed. It reserves manpower immediately in the authoritative force structure, places the order in a country-scoped mobilization queue, and adds active personnel only when the scheduler reaches the completion turn.

## Covert operations
- Espionage and sabotage are abstract in-game actions only.
- Espionage writes a bounded report of fields observed in the target's game state to the actor's intelligence ledger.
- Sabotage temporarily places one observed operational target factory into MAINTENANCE, affecting the existing industrial production registry. A scheduler-owned expiry restores the previous status only when the same disruption still owns that status.
- Success and detection use deterministic operation/turn rolls for reproducible saves and tests.
- Detection writes a target-side intelligence incident and a diplomatic incident against the actor; incidents influence later treaty review.
- Player country can be an NPC's target, but can never autonomously initiate these operations.

## Reliability and non-regression requirements
- Country-scoped state transactions only; no direct mutation of authoritative state.
- Idempotent operation IDs, bounded ledgers and bounded per-country caches.
- No new duplicate factory, resource, trade, military or diplomacy registries.
- No full-world scans in per-country turns.
- Preserve save compatibility and existing project/trade/military executors.
- Test country isolation, player authority, missing-data behavior, treaty negotiation lifecycle, covert detection, sabotage expiry and relevant existing end-to-end suites.

## Future strategic-country layer
Add country-specific modules only for explicitly marked strategic states (economic scale, critical geography, force projection, nuclear status, alliance leadership or global trade leverage). Each module may alter priorities and capability constraints but must consume the same common analysis contract and remain country-scoped.

## Implemented runtime contract
- Every directly observed runtime metric reports its state path, confidence label, observation turn and observation year when the simulation actually exposes a year. Unknown years remain null.
- Derived indicators such as debt-to-GDP identify their inputs as derived evidence; they are not silently promoted to authoritative source facts.
- Live mine-state counts are kept distinct from reference deposit-catalog counts. A static deposit is not presented as an operational mine.
- Country analysis cache keys include canonical country, simulation turn and the Country Rules source version. Covert-operation and diplomatic state-change events invalidate the affected country observations.
- Treaty supply checks prefer an explicit trade-availability amount, then authoritative inventory, then production. Inventory and production are never summed as if they were one stock pool.
- Covert action cost is reserved and settled by the existing Finance command handlers; covert state changes are recorded through the owning ministry transaction handlers. Replayed operation IDs remain idempotent.
- The player country can be analysed and can be targeted by NPC actions, but autonomy cannot choose or enqueue its policy decisions.

## Implementation status
The common analysis, NPC decision integration, treaty review extensions, covert-operation lifecycle, script boot wiring and focused regression tests are implemented on the feature branch. The common baseline is shared by NPC countries. Strategic-country specialization remains an additive future phase and has not been enabled globally.
