# Country Industry & Trade Readiness

## Scope

This dataset adds country-level industry input/output and supplier intelligence for all 197 playable countries. The historical customs record layer remains separate from factory capacity and procurement planning.

## Source records and calculation

Country profiles are derived from the canonical government factory baseline, private factory baseline, factory input inventory, industrial recipe catalog, country resource endowment index and trade-product crosswalk.

Daily factory output capacity uses starting route allocation and recipe output coefficients. Where a source row supplies `capacityPerCycle`, daily output is allocated factory units × observed cycle capacity × output coefficient ÷ recipe cycle days. Where no observed cycle capacity exists, the catalog's `defaultCapacityPerDay` is already a daily amount and is multiplied by the output coefficient without a second cycle-day division. Private factory capacity is added in proportion to the allocated government route. Daily input demand is derived from the recipe input quantity and cycle length, including private factory units.

An import gap is calculated only for an industrial intermediate with a mapped local factory producer type. If the country has no such factory, local factory capacity is zero and the recipe-derived input requirement is shown as an estimated gap. If an input depends on mines, farms or upstream production not quantified in the repository, its gap remains unknown rather than being set to full demand.

Resource endowment and agricultural-exporter profiles are supplier signals, not proof of currently exportable stock. The bilateral market rechecks stock, reserves, demand and price before an offer is submitted.

## Expanded input product crosswalk

Added HS groups for raw cotton fibre (5201), raw wool fibre (5101), cereal grains (1001/1003/1005/1006) and vegetable oils (1507/1511/1512/1514/1515). Cereal and vegetable-oil rows are composites that overlap some individual staple-food headings; do not add composite totals to component-food totals. Existing 41 raw resources and 21 factory categories remain unchanged.

Factory customs headings represent grouped HS classifications, not an exact one-code-per-factory-output assignment. Shared headings are marked non-additive.

## Suppliers and trade hubs

Supplier candidates use observed bilateral import partners after UN Comtrade records are loaded, factory output capacity, resource endowment or published commodity-exporter signals. Major commercial hubs receive a ranking preference; regional-bloc membership is a secondary factor. A trade-hub label does not claim an observed bilateral flow.

## Automatic trade offers

The Economy Overview can submit up to eight proposals for the active player's country per action. Import offers require a calculated industrial-input gap, a supplier candidate, current bilateral market report, cleared price and exportable stock. Export offers require a local mapped output, a candidate buyer with positive recorded input demand, a cleared quote and a successful live bilateral preview.

Offers use a 30-day delivery interval and supported durations of 12, 24 or 60 months (1, 2 or 5 years). The existing bilateral agreement runtime stores the proposal in both countries' inbox/outbox. The offer is not an active contract until the counterparty accepts it. Existing or duplicate agreements are skipped.

No local stock, treasury, inventory, trade settlement or country ledgers are overwritten by the readiness layer.

## Country data layout and validation

Country records are keyed by their ISO-3 IDs and stored in eight bounded JSON shards. Only the selected country's shard is fetched and cached by the runtime; it does not load all country profiles into the Economy view. The generic Deep Core semantic scanner explicitly excludes this dedicated industry-readiness data directory so a country lookup does not index thousands of industrial rows into the general-purpose knowledge catalog.

Run the targeted test:

    node --check omega_country_industry_trade_readiness_v1.js
    node --check scripts/verify_country_industry_trade_readiness_v1.mjs
    node --test test/omega_country_industry_trade_readiness_v1.test.mjs
    node scripts/verify_country_industry_trade_readiness_v1.mjs
