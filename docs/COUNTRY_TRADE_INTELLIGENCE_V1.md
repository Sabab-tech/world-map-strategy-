# Country Trade Intelligence v1

## Scope

The feature is keyed to the canonical 197-country roster in minister_country_roster_manifest_v1.json. It is restricted to 41 real-world resource identities, the repository's 21 canonical factory profiles, and 10 staple-food groups (including wheat, rice and maize). The resource aragonite is excluded because the canonical resource catalog marks it as a scenario-only entry.

The product crosswalk is in country_trade_intelligence_mapping_v1.json. It maps game product identities to Harmonized System 2017 (H5) customs headings. A customs heading can represent a broader category than a game's product identity; those cases are marked as shared or broad mappings. Product groups are not necessarily additive. In particular, the Universal Materials & Elements Processing Plant shares raw-resource customs headings and must not be added to the resource totals.

## Data grain and calculations

Each reporter file is stored at data/country-trade-intelligence/{ISO3}.json. Each observation represents one reporter, partner, annual period, HS code and flow. Values are read from UN Comtrade's primaryValue field in USD; FOB, CIF, net weight, quantity and quantity unit are retained where present.

The default reference period is 2021–2023. An annual average is the arithmetic mean of observed annual values only. A year with no returned observation is not silently converted to zero. A missing partner row therefore means no reported observation was returned for that query; it is not proof that no trade occurred.

Country totals are computed from distinct HS-code observations, not from overlapping game-category mappings. Bilateral product rows retain the reporter-country's own report. Mirror-reported partner data is not added to it, preventing double counting. Import and export values retain their separate reporting valuation fields (imports are normally CIF and exports normally FOB).

Import dependency as a share of domestic apparent consumption is not derived from trade values alone. It needs comparable domestic production, imports, exports and consumption for the same historical years. The runtime leaves that metric unavailable until a matching historical production/consumption series is connected.

## Regional blocs

Historical partner groupings are also provided for the European Union, ASEAN, GCC, USMCA, RCEP, EFTA, MERCOSUR, SAARC, African Union and AfCFTA signatories. Membership lists are fixed to the historical reference window where necessary (for example, ASEAN's 2021–2023 grouping excludes Timor-Leste, which joined in 2025). MERCOSUR's 2021–2023 States Parties grouping excludes suspended Venezuela and Bolivia, which had not completed accession in that period.

Bloc totals are calculated from each selected reporter's recorded bilateral partner-country rows. The selected country is excluded from its own bloc grouping. A bloc is marked partial when records are present for only some member partners; missing member observations are not silently treated as zero. Bloc memberships overlap, so their totals must not be added together. These are analytical groupings of partner trade, not a claim that all flows are treaty-preferential.

## Official source and access

Primary source: UN Comtrade merchandise trade statistics and API:
- https://comtrade.un.org/en
- https://comtrade.un.org/en/api-docs

UN Comtrade's public preview is limited to 500 rows and a single commodity code per preview query. A registered free API key provides access to the standard data API, up to 100,000 records per request and 500 API calls per day. The importer is resumable and defaults to 500 calls per workflow run. A free-tier import may require several manual runs; Premium offers higher daily request limits and bulk/async facilities.

Set the GitHub repository Actions secret UN_COMTRADE_API_KEY (never commit the key). Then run Actions → Ingest country trade intelligence on the feature branch. The workflow saves per-country checkpoints, commits completed reporter files and can be run again to continue.

## Player presentation

The Country Economy view exposes a separate historical trade panel. It is bound only to the selected country and displays annual averages, year-by-year records, partner breakdowns and product groups. Missing values are shown as unavailable, not as zero. Live game settlements remain in the existing Trade Ledger and are not mixed with historical observations.

The player-facing panel does not show internal simulation labels or developer diagnostics.
