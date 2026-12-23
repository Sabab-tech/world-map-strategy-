# OMEGA Shared World Trade Architecture v1 — বাস্তবায়ন নোট

## 1. লক্ষ্য ও বর্তমান ভিত্তি

OMEGA-তে ১৯৭টি দেশের জন্য ১৯৭টি পূর্ণাঙ্গ Market AI চালানো হবে না। কেন্দ্রীয় World Market এবং Supplier Index ব্যবহার করা হবে; country-level সিদ্ধান্ত existing NPC/Player trade policy ও বিদ্যমান settlement authority-এর মাধ্যমেই হবে।

বর্তমান Commercial Baseline:
- ১৯৭টি country profile
- ১৮৫টি commodity identity
- ৪১টি raw-resource identity
- ১৪৪টি factory-product identity
- ৩৬,৪৪৫টি country/commodity profile
- ৯টি lazily loaded commodity shard

`majorPartners` এবং `supplierPartners` হলো preference weights; এগুলো নিশ্চিত import/export, contract বা বাস্তব shipment নয়। Trade request, reservation, delivery এবং settlement আগের authoritative runtime-এই থাকবে।

## 2. Shared Supplier Index

বাস্তবায়িত API: `OmegaGlobalMarket.suppliers(resourceId, quantity, buyerCountryId)`।

প্রথম প্রয়োজনের সময় বর্তমান country roster থেকে Supplier Index একবার তৈরি হয়। এরপর:
- `OMEGA_RESOURCE_INVENTORY_CHANGED`, `OMEGA_RESOURCE_DELIVERY_COMPLETED`, `OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE`, `OMEGA_TRADE_SETTLEMENT_COMPLETED`-এর মতো stock/flow event এলে সংশ্লিষ্ট country/product entry পুনর্গণনা হয়।
- event-এ country থাকলেও commodity না থাকলে ওই দেশের resource keys পুনরায় index হয়।
- প্রয়োজনীয় country/resource পরিচয় না পাওয়া গেলে stale supplier entry ব্যবহার না করে index invalidate হয়।
- supplier query index থেকে candidate নেয়; ১৯৭ দেশের stock list প্রতিবার scan করে না।
- sanctions, export directives, embargo এবং route blockade-এর existing policy checks supplier result-এ বহাল থাকে।

Free stock হিসাব:
1. Raw ও processed warehouse-এর available quantity থেকে ওই warehouse-এর reserved quantity বাদ।
2. Strategic reserve/সুরক্ষিত stock বাদ।
3. warehouse record অজানা হলে explicit tradeAvailability বা legacy inventory ব্যবহার করা হয়; তখন recorded reservation এবং in-transit commitment বাদ।
4. চলমান `resource.production`-কে আজকের বিক্রিযোগ্য stock ধরা হয় না।
5. Unknown inventory বা warehouse data-কে zero নয়, unavailable/unknown হিসেবে বিবেচনা করা হয়।

Warehouse-এর reserved balance shipment reservation-এর authoritative aggregate হলে একই shipment-কে network reservation এবং in-transit list-এ দ্বিতীয়বার বাদ দেওয়া যাবে না। নতুন state shape-এ reserve semantics আলাদা হলে সংশ্লিষ্ট adapter/test দিয়ে তা স্পষ্ট করতে হবে।

## 3. Demand Snapshot Reuse

`OmegaResourceNationalDemandRuntime.evaluateDemand(countryId)` read-only country demand snapshot cache ব্যবহার করে:
- একই turn ও একই source-state identity/version হলে একই ফল পুনর্ব্যবহার।
- Inventory, production, demand, trade request, factory assets, FX, policy বা macro/war/diplomacy input event এলে সংশ্লিষ্ট country cache invalidate।
- turn পরিবর্তিত হলে আগের turn-এর snapshot cache clear।
- cache সর্বোচ্চ ১৯৭টি country entry রাখে; cache hit result clone করে ফেরত দেয়।
- read-only evaluation কোনো inventory debit বা Ministry command dispatch করে না।

Country cache ইনপুট object identity-ও যাচাই করে। তাই in-place mutation এবং replacement-style mutation—দুটিই event ও source identity পরিবর্তনের মাধ্যমে ধরা হয়।

## 4. Commercial Baseline Shard Memory

NPC planner-এর existing nine-shard commercial baseline loader-এ bounded LRU cache যোগ করা হয়েছে:
- সর্বোচ্চ চারটি shard RAM-এ থাকে।
- ব্যবহার হওয়া shard-কে recent হিসেবে চিহ্নিত করা হয়।
- সীমা অতিক্রম করলে সবচেয়ে পুরোনো shard evict হয়।
- ভবিষ্যৎ প্রয়োজনে evicted shard আবার load করা যায়।
- এটি নতুন scheduler বা দ্বিতীয় baseline loader নয়।

## 5. Global Product Price Catalog

প্রতিটি commodity-এর reference price USD numeraire-এ এবং তার canonical physical/catalog unit-এর সঙ্গে সংরক্ষিত হয়।

Price authority-এর ক্রম:
1. সম্পন্ন আন্তর্জাতিক/দেশীয় trade settlement থেকে পাওয়া unit price; সর্বশেষ ২০টি settlement-এর linear recency-weighted moving average।
2. ২০২৬-১২-০২-এ প্রকাশিত World Bank Pink Sheet-এর ২০২৬-১১ মাসের benchmark, যেখানে পণ্য/ইউনিট মেলে।
3. যাচাইযোগ্য industry/commodity report থেকে পাওয়া indicative proxy, grade/region mismatch থাকলে confidence সীমিত।
4. reference না থাকলে gameplay estimate; স্পষ্ট `SIMULATION_ESTIMATE` provenance।

Dynamic settlement price:
- কেবল `OMEGA_TRADE_SETTLEMENT_COMPLETED` event গ্রহণ করে; proposal, offer, orderbook cross বা shipment event নয়।
- seller-এর সম্পন্ন `totalValue / quantity` হিসাব থেকে seller currency-র USD equivalent price নির্ণয় করে।
- settlement ID unique; একই settlement replay হলে দ্বিতীয়বার sample যোগ হয় না।
- সর্বশেষ ২০টি accepted settlement sample-এ পুরোনো থেকে নতুন sample-এর recency weight ১, ২, ... N দিয়ে WMA নির্ণয় হয়।
- WMA একটি reference quote; এটি executable ask, delivered cargo, revenue বা নতুন settlement নয়।

### ২০২৬-১১ benchmark ও proxy উদাহরণ

World Bank Pink Sheet (প্রকাশ: ২ ডিসেম্বর ২০২৬; observation month: নভেম্বর ২০২৬):
- Brent crude: USD 95.3/barrel
- Australian thermal coal: USD 146.4/metric tonne
- Copper: USD 13,109/metric tonne
- Iron ore: USD 90.6/dry metric tonne
- Nickel: USD 15,646/metric tonne
- Tin: USD 44,151/metric tonne
- Zinc: USD 3,735/metric tonne
- Gold: USD 3,821/troy ounce
- Platinum: USD 1,421/troy ounce
- Silver: USD 47.4/troy ounce
- Phosphate rock: USD 130/metric tonne
- Potassium chloride: USD 354.3/metric tonne

কিছু raw identity-র জন্য current physical unit-এর সঙ্গে সরাসরি public benchmark মেলে না। সেখানে source/grade-specific indicative proxy বা low-confidence gameplay estimate দেওয়া হয়েছে; UI/diagnostics-এ এগুলো observed settlement price হিসেবে উপস্থাপন করা যাবে না।

Factory product-এর reference price বিদ্যমান recipe input cost থেকে অনুমান করা হয়। এটি তখনই তৈরি হবে যখন recipe-র সব priced input পাওয়া যায়। Processing loss, waste বা `NOT_DIRECTLY_CONSUMED` output বিক্রিযোগ্য co-product ধরে valuation বাড়ানো হয় না। Estimate-এ `SIMULATION_ESTIMATE`, low confidence এবং source recipe IDs থাকে; এটি executable seller offer নয়।

## 6. Unit এবং Million/Billion/Trillion Display

মূল হিসাবের physical unit বদলানো হয় না:
- crude oil: barrel (catalog-এ barrels/day থাকলে একই unit metadata রাখা হবে)
- metals/minerals: metric tonne বা canonical ore/concentrate unit
- gold/silver/platinum: troy ounce
- diamond/ruby: carat
- natural gas: BCM বা source/runtime-defined unit

বড় অঙ্কের financial aggregate display-এর জন্য `formatScaledMoneyUsd` এবং বড় physical quantity display-এর জন্য `formatScaledQuantity` রয়েছে:
- ১,০০০,০০০ = ১M
- ১,০০০,০০০,০০০ = ১B
- ১,০০০,০০০,০০০,০০০ = ১T

এটি presentation scaling; stored ledger, quantity, unit price বা settlement amount round/overwrite করে না। উদাহরণস্বরূপ, USD 1,500,000,000 UI-তে $1.50B হতে পারে, কিন্তু ledger-এ পূর্ণ numeric value থাকবে। USD/tonne-এর মতো unit rate-কে B/M/T দিয়ে বদলে ফেলা হবে না, যদি না rate-টি নিজেই ঐ scale-এ পৌঁছে।

## 7. ১৯৭ দেশের Shared Trade-Partner Network

প্রতিটি playable country profile-এ নতুন `tradePartners` তালিকা যুক্ত হয়েছে। পুরোনো `majorPartners` ও commodity-ভিত্তিক `supplierPartners` অপরিবর্তিত রাখা হয়েছে, যাতে আগের ১৮৫-commodity baseline এবং তার পরীক্ষিত ১০০% share calculation নষ্ট না হয়।

Network নির্মাণের নিয়ম:
- ১৯৭ দেশের roster-ই actor/counterparty identity authority; কোনো non-playable geography row-কে trade actor বানানো হয় না।
- প্রতিটি দেশের অন্তত ১৫টি partner candidate আছে। দেশভেদে প্রয়োজন অনুযায়ী ১৫, ১৮, ২০ বা ২৪টি seed connection তৈরি হয়; অন্য দেশের reciprocal selection থেকে বড় hub-গুলোর network আরও বিস্তৃত হয়।
- ১৯৭ দেশের মধ্যে বিদ্যমান ৬২৮টি directed land-border neighbour link সবগুলো partner graph-এ রাখা হয়েছে।
- প্রতিটি দেশের তিনটি নিকটতম playable country, EU সদস্যদের অন্তত আটটি পৃথক EU member এবং regional/global hub candidate রাখা হয়েছে।
- EU-কে একটি pseudo-country হিসেবে ধরা হয়নি; Germany, France, Italy, Netherlands, Poland-সহ প্রতিটি সদস্য নিজস্ব ISO-3 country identity-তেই আছে।
- USA, China, Germany, India, Japan, France, UK, Russia, UAE ও Saudi Arabia core hubs; Korea, Canada, Italy, Netherlands, Singapore, Australia, Brazil, Mexico, Turkey, Spain, Switzerland, Belgium, Indonesia, South Africa, Egypt, Nigeria ও Taiwan regional/major economy hubs।
- Reciprocal edge-এ উভয় দেশের partner list-এ একে অপরের entry থাকে। ফলে ১৯৭টি node-ই একটি connected network-এর অংশ।

`tradePartners[][1]` হলো ০–১০০ preference-priority weight; এটি historical trade share, বাস্তব import/export value, active contract বা completed shipment নয়। বাস্তব বাণিজ্য এখনও live stock, demand, executable price, FX, sanctions, logistics, bilateral approval এবং existing settlement authority ছাড়া ঘটবে না।

### Player Country boundary

Selected Player Country প্রতিটি NPC-এর partner list-এ প্রয়োজন হলে একটি dynamic slot পায়। NPC planner-এর সর্বোচ্চ ১৫টি relationship candidate-এর মধ্যে Player Country-এর জন্য একটি slot সংরক্ষিত থাকে—তবে war, sanctions বা embargo থাকলে সেই সম্পর্ক blocked-ই থাকবে। Player Country-কে NPC scheduler বা Autonomous National Trade Decision Engine চালায় না; player নিজেই request/proposal/acceptance নিয়ন্ত্রণ করে। `playerCountryAutomation:false` অপরিবর্তিত।

## 8. পরবর্তী অসম্পন্ন কাজ

এই ধাপে country-level partner graph এবং NPC candidate reach সম্পন্ন হয়েছে। Factory Expansion Decision Engine ও বিদ্যমান factory construction/finance pipeline-এ evidence-backed expansion এখনও আলাদা কাজ; এই পরিবর্তনে সেগুলো চালু করা হয়নি।

## 9. Correctness/Performance Verification Targets

- ১৯৭টি country identity ও existing country state বিচ্ছিন্ন থাকবে।
- প্রথম index warm-up বাদে supplier query-তে repeated ১৯৭-country inventory scan থাকবে না।
- একটি country/commodity mutation-এ কেবল সংশ্লিষ্ট supplier-index entry update হবে।
- একই turn-এর অপরিবর্তিত demand snapshot cache hit হবে; mutation event-এর পরে নতুন snapshot হবে।
- reservation, strategic reserve ও in-transit cargo বিক্রির জন্য available হবে না।
- settlement WMA-তে কেবল unique completed settlements ঢুকবে।
- benchmark/estimate/reference quote executable trade বা cleared transaction হিসেবে গণ্য হবে না।
- factory product baseline raw material-এর মূল্য নকল করবে না; recipe input অজানা হলে estimate unavailable থাকবে।
- saved ledger/warehouse/settlement authority অপরিবর্তিত থাকবে।
- CI-তে market, demand, autonomous-trade ও mine-to-market/settlement regression test সফল হতে হবে।
- Android/WebView test এই কাজের validation scope-এ চালানো হবে না।

## 10. Data Provenance

- World Bank, *Pink Sheet*, 2 December 2026, November 2026 monthly observations: https://thedocs.worldbank.org/en/doc/5d903e848db1d1b83e0ec8f744e55570-0350012021/related/CMO-Pink-Sheet-December-2026.pdf
- Commodity spot/industry indicative references are recorded inline in `omega_global_market_system.js` by commodity, quote date/source family and confidence. Grade/region mismatches remain proxies, not universal exchange prices.
- Recipe-based prices come from `resource_industrial_catalog_v1.json`; recipe quantities are simulation units, so the resulting estimate is gameplay valuation rather than a verified physical-world unit conversion.
