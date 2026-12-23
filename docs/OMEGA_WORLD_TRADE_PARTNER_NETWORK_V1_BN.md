# OMEGA World Trade Partner Network v1

## উদ্দেশ্য

গেমের canonical roster-এর সব ১৯৭টি দেশের জন্য preferred trade partner সংরক্ষিত। প্রতিটি দেশের static profile-এ অন্তত ১৫টি partner আছে। নিয়মিত NPC দেশের gameplay profile-এ selected Player Country-এর জন্য একটি reserved slot রাখা হয়; ফলে সাধারণ দেশের active list হয় ১৪টি ranked market + ১টি player slot। EU member ও global hub-গুলো তাদের বড় network বজায় রাখে।

## Coverage

- Canonical country: ১৯৭/১৯৭
- Static minimum partner per country: ১৫
- Global hub: ৩৮
- European Union member: ২৭
- EU member network: ২৭ দেশের মধ্যে সম্পূর্ণ mesh
- Static undirected reciprocal connections: ২,৫৮১
- Graph connected components: ১
- গড় static partner count: ২৬.২০
- Player selection-এর পরে regular NPC profile: ১৫টি, যার একটি slot Player Country-এর জন্য সংরক্ষিত
- Hub/EU profile: ১৫টির বেশি partner থাকতে পারে; Player Country mark/add করা হয়।

## Partner নির্বাচন কীভাবে হয়

নেটওয়ার্কটি minister_country_roster_manifest_v1.json-কে country identity authority এবং countries.json-কে geography source হিসেবে ব্যবহার করে। প্রতিটি দেশের centroid/label coordinate-এর Haversine distance দিয়ে কাছের market, UNSD subregion-এর market এবং global hub-এ প্রবেশাধিকার যুক্ত করা হয়। EU-র ২৭টি সদস্য দেশের মধ্যে reciprocal partner connection রাখা হয়। USA, China, India, Germany, Japan, UK, France, Russia, Canada, Mexico, Brazil, Australia, Korea, Singapore, Saudi Arabia, UAE-সহ ৩৮টি hub একে অপরের সঙ্গে যুক্ত।

distanceKm হলো country centroid/label point-এর আনুমানিক দূরত্ব। এটি land-border adjacency বা নির্দিষ্ট shipping route-এর প্রমাণ নয়।

## Player Country-এর নিয়ন্ত্রণ

Selected Player Country নিজে NPC autonomous trade decision engine-এ process হয় না। বিদ্যমান session identity check এবং PLAYER_COUNTRY_AUTOMATION_DISABLED guard অক্ষত। অন্য NPC দেশের partner profile-এ Player Country-এর একটি reserved slot থাকে এবং NPC বাস্তব stock/demand/price/FX/diplomacy checks পাস করলে Player Country-কে proposal পাঠাতে পারে। Player Country-এর proposal accept/reject, procurement, production বা settlement-এর সিদ্ধান্ত player-ই নেয়; player-এর দেশের হয়ে autonomous AI চালানো হয় না।

## গুরুত্বপূর্ণ বাণিজ্যিক সীমা

এই dataset একটি preferred partner graph, কোনো trade agreement নয়। Historical bilateral trade value/volume ব্যবহার করা হয়নি; UN Comtrade profile ingestion অসম্পূর্ণ থাকায় সেগুলোকে observed trade evidence হিসেবে দেখানো হয়নি। কোনো partner edge contract/treaty তৈরি করে না; stock, demand, price, FX, payment capacity বা diplomatic approval নিশ্চিত করে না; sanctions, war বা embargo এড়িয়ে যায় না; shipment, inventory বা treasury ledger-এ mutation করে না।

প্রকৃত বাণিজ্য আগের Global Market, Bilateral Trade, inventory, FX, transport, finance এবং completed-settlement authorities দিয়েই সম্পন্ন হবে।

## Build এবং verification

node scripts/build_omega_world_trade_partner_network_v1.mjs dataset তৈরি/হালনাগাদ করে।

node scripts/build_omega_world_trade_partner_network_v1.mjs --check generated file drift যাচাই করে।

npm run test:world-trade-partner-network canonical ১৯৭-country coverage, minimum ১৫ partners, reciprocal links, graph connectivity, EU mesh, hub coverage, nearest-market coverage এবং player-policy metadata পরীক্ষা করে।

npm run test:autonomous-national-trade এই network test এবং Player Country manual-control regression-সহ trade decision engine পরীক্ষা করে। Android test এই change-এর verification scope-এ নেই।
