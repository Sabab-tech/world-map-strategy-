# OMEGA NPC Aggregate Industry Runtime v2

## Goal

NPC production remains a country-level aggregate rather than individual factory-cycle simulation. The existing NPC national macro finalizer runs both aggregate production and a bounded monthly industrial-development decision. It does not add an independent scheduler, timer, market, inventory, trade or settlement engine.

Player-owned production continues to use the existing manual Resource Economy factory pipeline. The NPC aggregate runtime skips the selected player country.

## Country calculation

For each canonical factory type:

`dailyFactoryOutput = factoryCount × defaultCapacityPerDay ÷ recipeCycleDays × recipeOutputCoefficient`

For each population-linked product:

`populationConsumptionPerDay = totalPopulation × basePerMillionPopulation ÷ 1,000,000`

Recipe input requirements use the same count/capacity/cycle calculation. The published country balance follows the existing Phase 6 overlap rule: where a population-demand row and an input-demand row refer to the same commodity, the runtime uses the larger evidenced demand rather than adding the same underlying use twice.

A balance is only calculated when production, demand and units are comparable. Otherwise the row remains incomplete/unknown. Raw recipe quantities with no declared unit bridge remain visible in the aggregate factory snapshot but are not passed into National Demand or Trade as comparable stock quantities.

## Cache and invalidation

The first aggregate calculation is saved to `economy.npcIndustryRuntimeV1`. Later turns reuse the saved production and demand rates while the country inputs and model fingerprint are unchanged. Per-country inputs include population, starting/override factory counts, resource inventory-unit declarations and explicit input revisions. Shared recipe/rule fingerprints are computed once during source preparation, not re-hashed for every country turn.

The cache is invalidated by explicit country input revisions or the listed population/factory/catalog update events. A changed input produces one new aggregate checkpoint; unchanged inputs return `CACHED` without scanning `productionAssets`.

## Monthly NPC industrial development

The same aggregate runtime independently evaluates every NPC country once per in-game calendar month. The existing NPC macro finalizer invokes it; there is no worldwide one-factory limit, new world scheduler or background timer. Each country makes its own decision from its own production balance, buyer demand, input supply, finances and recorded utilities.

One monthly decision is a **country construction batch**, not one factory unit. The batch can contain multiple factory types (bounded by the 21 canonical types) and multiple units of each type. For a demanded output, the runtime calculates the per-factory daily output from catalog capacity, recipe cycle and output coefficient, then chooses the ceiling of observed daily demand divided by that output. It can therefore queue eleven textile mills for a demand gap that requires eleven units, rather than always adding one.

Each candidate is checked against the following bounded gates:

- A canonical fixed factory recipe and positive catalog construction cost/capacity must exist.
- At least one primary output must have a measured domestic deficit, domestic buyer orders, or unmatched international buy orders in the existing Global Market. Reference prices alone are not demand. Required factory quantity is derived from that observed gap.
- Every recipe input for the complete proposed quantity must have an evidenced domestic daily surplus, warehouse stock or observed cross-border supplier / executable world sell offer with at least 30 days of input coverage.
- The country's recorded Treasury / permitted monthly-GDP capacity must cover the combined construction cost of the selected batch. Costs are reserved across candidates so the same funds are not spent twice in one decision. Unknown financial capacity blocks construction.
- Recorded utility capacity is checked against existing demand and all factories already selected for the batch. Missing utility evidence remains unknown rather than being replaced with invented capacity.
- Input materials are reserved across the batch so two factory types cannot both rely on the same uncommitted quantity.

A country can have one pending construction batch, with multiple factory-type entries inside it. A successful batch is saved under `economy.npcIndustrialDevelopmentV1` through the Economy Ministry transaction. Every entry shares a due date one in-game calendar month after the decision date (month-end dates are clamped to the target month's last day). When due, one authoritative transaction increments each existing `economy.npcFactoryCounts` entry by that entry's queued quantity and increments `npcIndustryInputRevision` once. The next aggregate pass therefore recalculates output using all newly commissioned units without creating detailed NPC assets or per-factory cycles.

Input requirements are then exposed by the existing aggregate snapshot and fulfilled through the existing national demand / autonomous trade pipeline. Output continues through the existing aggregate Resource Economy realization into warehouse inventory, batches and inventory ledgers, then the existing market and trade settlement flow. Construction does not create a second market, stock ledger, procurement engine or Finance ledger. The catalog cost is an eligibility check; this development controller does not post a duplicate Treasury debit.

## Deliberately disabled for NPCs

- Individual factory cycle execution.
- Per-factory asset inspection and rolling factory audits.
- Per-factory project progression or construction simulation.
- Per-factory procurement.

The runtime diagnostics continue to expose zero individual factory inspections, cycles and build proposals. Existing player manual production is not changed.

## Evidence limitations

The starting factory matrix is a simulation-only baseline, not a real-world census of factories. A factory type without a default recipe/capacity remains unmapped. Four population resource coefficients remain explicitly uncalibrated under the existing demand rules; they are not replaced with guessed values.

Factory utility requirements can be aggregated where the catalog provides a per-factory requirement. Electricity generation and national utility supply are displayed only when an authoritative runtime value is already recorded. The aggregate runtime does not invent power-plant counts or generation rates.

## Validation contract

The NPC aggregate test suite verifies that no NPC `productionAssets` access, individual factory execution, project advancement or autonomous build proposal occurs. It checks cache reuse over 100 turns across the 196 non-player countries, different NPC countries independently building different quantities in the same month, demand-sized multi-unit commissioning after one calendar month, and fail-closed material/financial gates. Failure messages retain turn/country/stage/reason context. The existing National Demand, autonomous trade, macro, player factory and UI tests remain part of the integration validation.

## Lightweight economy completion

Observed national raw-resource production is retained in the same country aggregate snapshot (maximum 192 source rows) and published through the existing shared market. The market output list is also capped at 192 rows; no second market, seller scan or per-factory execution is added.

The four commodities with no comparable country-wide household-consumption coefficient (gypsum, niobium, ruby and limestone) are marked `FACTORY_INPUTS_ONLY`. Their population demand remains null / not applicable rather than guessed. Where a recipe declares a factory input, that demand is still counted and debited through the existing batched National Demand path. With no applicable domestic demand, observed raw output may be listed as available supply with `NO_MODELED_DOMESTIC_DEMAND`.

The world macro pass uses source-backed growth whenever available. If a country has no usable baseline, it creates a bounded 0.25–2% gameplay-only baseline from its weighted macro score (1% when the score itself is unavailable). This value is explicitly marked `SIMULATION_ONLY_NEUTRAL_FALLBACK`; it does not change or fabricate factual country-data observations. When GDP is missing from live and current profile state, Finance may seed the game economy from the separately labelled historical GDP input, retaining its observation year and provenance.

All of these operations are bounded CPU arithmetic over country/resource aggregates. They introduce no GPU work, render-loop processing, background scheduler, individual NPC factory cycles, factory asset scans or per-factory project/build processing. Player-country production and Finance remain on their existing full systems.
