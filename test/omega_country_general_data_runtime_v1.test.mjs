import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const metricFields = [
  'populationTotal','gdpCurrentUsd','exportsUsd','importsUsd','budgetBalancePctGdp',
  'publicDebtToGdpPct','inflationPct','gdpGrowthPct','militaryExpenditurePctGdp',
  'internetUsersPct','electricityAccessPct','rAndDSpendPctGdp','educationSpendPctGdp',
  'politicalStabilityWgiEstimate','voiceAccountabilityWgiEstimate','unemploymentRatePct',
  'homicideRatePer100k','industryValueAddedPctGdp','agricultureValueAddedPctGdp','lifeExpectancyYears'
];
const identityFields=['iso2','iso3','name','officialName','continent','subregion','latitude','longitude'];
const generalFactFields=['capital','languages','currencies','area','landlocked','borders','timeZones','unMember','worldBankRegion','worldBankIncomeLevel','worldBankLendingType'];
const schema={encoding:'ORDERED_VALUE_ARRAYS_V1',identityFields,generalFactFields,factSourceStatusFields:[],metricFields,
  metricProvenanceFields:['years','statusCodes','sourceCodes','sourceNameCodes','methodCodes','sourceUrls','notes'],
  legacySnapshotFields:[],naturalResourceFields:[],mineralResourceFields:[],hydrocarbonResourceFields:[],energyResourceFields:[],
  publicSafetyFields:[],policeBaselineFields:[],observedHomicideFields:[],crimeFields:[],fleetSummaryFields:[],countryContextFields:[],environmentMixFields:[],
  localGeographyFields:['majorCityCount','economicHubCount','economicCenters'],dataStatusFields:[]};
const alpha={populationTotal:100000000,gdpCurrentUsd:500000000000,exportsUsd:200000000000,importsUsd:200000000000,
  budgetBalancePctGdp:2,publicDebtToGdpPct:30,inflationPct:2,gdpGrowthPct:4,militaryExpenditurePctGdp:3,
  internetUsersPct:90,electricityAccessPct:99,rAndDSpendPctGdp:3,educationSpendPctGdp:5,
  politicalStabilityWgiEstimate:1.3,voiceAccountabilityWgiEstimate:1,unemploymentRatePct:4,homicideRatePer100k:1,
  industryValueAddedPctGdp:25,agricultureValueAddedPctGdp:5};
const beta={populationTotal:30000000,gdpCurrentUsd:50000000000,exportsUsd:2000000000,importsUsd:20000000000,
  budgetBalancePctGdp:-8,publicDebtToGdpPct:110,inflationPct:20,gdpGrowthPct:-2,militaryExpenditurePctGdp:0.5,
  internetUsersPct:25,electricityAccessPct:60,rAndDSpendPctGdp:0.2,educationSpendPctGdp:2,
  politicalStabilityWgiEstimate:-1.5,voiceAccountabilityWgiEstimate:-1,unemploymentRatePct:20,homicideRatePer100k:20,
  industryValueAddedPctGdp:15,agricultureValueAddedPctGdp:30};
function countryRow(iso2,iso3,name,metrics){
 const facts={capital:name+' Capital',languages:['Test language'],currencies:['TST'],area:12345,landlocked:false,borders:[],timeZones:['UTC+0'],unMember:true,worldBankRegion:'Test Region',worldBankIncomeLevel:'Test Income',worldBankLendingType:'Test Lending'};
 return{identity:[iso2,iso3,name,'Republic of '+name,'Test Continent','Test Subregion',1,2],
  generalFacts:generalFactFields.map(k=>facts[k]??null),metrics:metricFields.map(k=>metrics[k]??null),
  metricMetadata:{years:metricFields.map(k=>metrics[k]===undefined?null:2022),statusCodes:metricFields.map(k=>metrics[k]===undefined?-1:0),
   sourceCodes:metricFields.map(()=>0),sourceNameCodes:metricFields.map(()=>0),methodCodes:metricFields.map(()=>0),
   sourceUrls:metricFields.map(()=>null),notes:metricFields.map(()=>null)},
  legacySnapshots:[],naturalResources:[],publicSafety:[],localGeography:[8,3,[[name+' City','fixture city record']]],dataStatus:[]};
}
const fixture={metadata:{schemaVersion:'1.0.0',datasetId:'OMEGA_COUNTRY_GENERAL_DATA_REGISTRY_V1',countryAndTerritoryCount:2,recordSchema:schema,
 provenanceEncoding:{statuses:['WORLD_BANK_API_OBSERVATION'],sourceIds:['WORLD_BANK_WDI'],sourceNames:['Fixture source'],methods:['SOURCE_OBSERVATION'],missingCode:-1}},
 fieldCatalogue:metricFields.map(key=>({key,name:key,unit:key.includes('Pct')?'%':'source units'})),countries:[countryRow('AA','AAA','Alpha',alpha),countryRow('BB','BBB','Beta',beta)]};
let fetchCount=0;
globalThis.fetch=async input=>{
 fetchCount++;
 const lookup=decodeURIComponent(String(input).split('/').pop()).toUpperCase();
 const row=fixture.countries.find(item=>[item.identity[0],item.identity[1],item.identity[2]].some(value=>String(value).toUpperCase()===lookup));
 return {ok:!!row,json:async()=>({...fixture,countries:row?[row]:[]})};
};
await import('../omega_country_general_data_runtime_v1.js');
const runtime=globalThis.OmegaCountryGeneralDataRuntime;

test('shared registry decoding keeps identity, provenance, metrics and geography',async()=>{
 assert.equal(await runtime.init(),true,'runtime initialization is a no-op when no country is selected');
 assert.equal(fetchCount,0);assert.equal(runtime.diagnostics().recordCount,0);assert.equal(runtime.diagnostics().ready,false);
 assert.equal(await runtime.init('AAA'),true);assert.equal(runtime.diagnostics().recordCount,1);
 assert.equal(await runtime.init('BBB'),true);assert.equal(runtime.diagnostics().recordCount,2);
 const a=runtime.getCountryRecord('AAA');assert.equal(a.identity.name,'Alpha');assert.equal(a.generalFacts.capital,'Alpha Capital');
 assert.equal(a.metrics.gdpCurrentUsd,500000000000);assert.equal(a.metricMetadata.gdpCurrentUsd.year,2022);
 const gdpMeta=a.metricMetadata.gdpCurrentUsd;
 assert.equal(gdpMeta.sourceConfidence,0.92,'World Bank observations should receive the documented source-quality score');
 const age=Math.max(0,new Date().getUTCFullYear()-gdpMeta.year);
 const expectedFreshness=Number((age<=2?1:Math.max(0.25,1-0.055*(age-2))).toFixed(3));
 assert.equal(gdpMeta.freshness,expectedFreshness,'freshness must be derived from observation year, not fetch time');
 assert.equal(gdpMeta.confidence,Number((gdpMeta.sourceConfidence*gdpMeta.freshness).toFixed(3)));
 assert.equal(gdpMeta.dataGap,null,'complete source-backed metrics should not report an invented data gap');
 const missingMeta=a.metricMetadata.lifeExpectancyYears;
 assert.equal(a.metrics.lifeExpectancyYears,null,'missing observations must stay null');
 assert.equal(missingMeta.sourceConfidence,0);
 assert.equal(missingMeta.confidence,0);
 assert.equal(missingMeta.dataGap,'MISSING_OBSERVATION');
 assert.equal(missingMeta.confidenceBasis,'INFERRED_FROM_SOURCE_STATUS_AND_YEAR');
 const gdpIndex=metricFields.indexOf('gdpCurrentUsd');
 const priorYear=fixture.countries[0].metricMetadata.years[gdpIndex];
 fixture.countries[0].metricMetadata.years[gdpIndex]=new Date().getUTCFullYear()+4;
 const futureMeta=runtime.getCountryRecord('AAA').metricMetadata.gdpCurrentUsd;
 assert.equal(futureMeta.freshness,0.25,'future-dated evidence must be heavily attenuated');
 assert.equal(futureMeta.dataGap,'OBSERVATION_YEAR_IN_FUTURE');
 fixture.countries[0].metricMetadata.years[gdpIndex]=priorYear;
 assert.deepEqual(a.localGeography.economicCenters,[{name:'Alpha City',description:'fixture city record'}]);
 assert.equal(runtime.getCountryRecord('BBB').metrics.populationTotal,30000000);assert.equal(runtime.getCountryRecord('MISSING'),null);
});
test('same-country requests coalesce and selected records can be released',async()=>{
 runtime.releaseCountry('AAA');const before=fetchCount;
 const results=await Promise.all([runtime.init('AAA'),runtime.init('AAA')]);
 assert.deepEqual(results,[true,true]);assert.equal(fetchCount-before,1);
 assert.equal(runtime.diagnostics().recordCount,2);
 assert.equal(runtime.releaseCountry('AAA'),true);
 assert.equal(runtime.getCountryRecord('AAA'),null);
 assert.equal(runtime.diagnostics().recordCount,1);
 assert.equal(runtime.diagnostics().cacheLimit,6);
});
test('missing country behaviour evidence stays unobserved instead of fabricating strategic traits',async()=>{
 globalThis.OmegaCanonicalIdentityRegistry={resolveCountry:v=>({id:String(v||'').toUpperCase(),raw:{}}),list:()=>[{id:'ZZZ'},{id:'ZZY'}]};
 await import('../omega_opponent_adaptive_strategy_system.js');
 const strategy=globalThis.OmegaOpponentAdaptiveStrategy,a=runtime.getBehaviorProfile('ZZZ'),b=runtime.getBehaviorProfile('ZZY');
 assert.equal(a.availability,'UNOBSERVED');assert.equal(b.availability,'UNOBSERVED');
 assert.equal(a.dimensions.innovationPreference?.value??null,null);
 assert.equal(b.dimensions.fiscalDiscipline?.value??null,null);
 const scoreA=strategy.scoreAction('ZZZ','EFFICIENCY'),scoreB=strategy.scoreAction('ZZY','EFFICIENCY');
 assert.equal(scoreA.known,false,'unknown evidence must not produce a fabricated action score');
 assert.equal(scoreB.known,false,'unknown evidence must not produce a fabricated action score');
});

test('releaseAll clears every selected country record and registry schema',async()=>{
 const released=runtime.releaseAll();
 assert.ok(released>=1,'full invalidation should report the records and pending requests it cleared');
 assert.equal(runtime.diagnostics().recordCount,0);
 assert.equal(runtime.diagnostics().ready,false);
 assert.equal(runtime.getCountryRecord('AAA'),null);
 assert.equal(await runtime.init('AAA'),true,'the runtime should be able to rebuild from source after invalidation');
 assert.equal(runtime.getCountryRecord('AAA').identity.name,'Alpha');
});

test('a response released in flight cannot restore a cleared country registry',async()=>{
 runtime.releaseAll();
 const originalFetch=globalThis.fetch;
 let resolveFetch,markStarted;
 const started=new Promise(resolve=>{markStarted=resolve;});
 globalThis.fetch=()=>new Promise(resolve=>{resolveFetch=resolve;markStarted();});
 try{
  const pending=runtime.init('AAA');
  await started;
  assert.ok(runtime.releaseAll()>=1,'releaseAll must cancel the pending country request');
  resolveFetch({ok:true,json:async()=>({...fixture,countries:[fixture.countries[0]]})});
  assert.equal(await pending,false,'an invalidated request must not publish its returned country');
  assert.equal(runtime.diagnostics().recordCount,0);
  assert.equal(runtime.diagnostics().inFlightCount,0);
  assert.equal(runtime.diagnostics().ready,false);
 }finally{
  globalThis.fetch=originalFetch;
 }
 assert.equal(await runtime.init('AAA'),true,'a fresh request should rebuild the registry after invalidation');
 assert.equal(runtime.getCountryRecord('AAA').identity.name,'Alpha');
});

test('country profile completion refreshes only its own live placeholder',()=>{
  const source=readFileSync(new URL('../omega_country_general_data_runtime_v1.js',import.meta.url),'utf8');
  assert.match(source,/let panelSequence=0/);
  assert.match(source,/function refreshPanel\(panelId,country\)/);
  assert.match(source,/getElementById\(panelId\)/);
  assert.doesNotMatch(source,/querySelectorAll\('\[data-omega-country-general-panel\]'\)/,
    'finishing one country request must not revisit every old or hidden country panel');
});

test('country-general service-worker refresh invalidates the shared parsed API response',()=>{
  const source=readFileSync(new URL('../omega_country_general_data_runtime_v1.js',import.meta.url),'utf8');
  assert.ok(source.includes('root.OmegaSharedJsonAssetLoader?.clear?.(url)'),
    'a replaced country-general API response must not remain pinned in the browser-session JSON cache');
});
