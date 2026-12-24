import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const engineSource = readFileSync(new URL('../omega_autonomous_npc_industry_runtime_v1.js', import.meta.url), 'utf8');

const rules = {
  schemaVersion:'1.0.0',
  enabled:true,
  limits:{
    maxFactoriesPerCountryTurn:2,
    maxFactoryAssetScanPerCountryTurn:64,
    maxFactoryRowsForUi:24,
    maxDemandRows:32,
    maxRecipesToInspect:64,
    maxHistory:32
  },
  policy:{
    factoryReviewCooldownTurns:1,
    factoryRetryCooldownTurns:1,
    buildWhenTotalSupplyCoverageBelow:0.65,
    minimumProductStockCoverageDays:30,
    inputReadinessCoverageDays:3,
    capexShareOfAvailableInvestmentBudget:0.05,
    minimumGovernmentContributionUsd:1000
  }
};

function createHarness(options = {}) {
  const countryId = options.countryId || 'BBB';
  const factories = options.factories || [];
  const state = {
    simulation:{turn:20,session:{playerCountryId:'AAA'}},
    economy:{
      [countryId]:{
        productionAssets:structuredClone(factories),
        companyAccounts:{},
        industrialRuntime:{productionLedger:[]}
      }
    },
    resource:{
      [countryId]:{
        inventory:structuredClone(options.inventory || {}),
        demandRuntime:{byResource:structuredClone(options.demandProfiles || {})},
        industrialNetwork:{projects:[],shipments:[]}
      }
    },
    trade:{
      [countryId]:{
        bilateralContracts:[],
        importRequests:[],
        offerBook:[],
        globalTradeLedger:{settlements:[]}
      }
    }
  };
  const metrics = {
    resourceProcessCalls:0,
    processOptions:[],
    projectProgressCalls:0,
    investmentProposalCalls:0,
    dispatchedCheckpointCount:0,
    emittedEvents:[]
  };
  const handlers = new Map();
  const profile = {
    factoryType:'STEEL_AND_ALLOY_WORKS',
    name:'Steel and Alloy Works',
    recipeIds:['STEEL_PRIMARY_ROUTE_V1'],
    defaultCapacityPerDay:100,
    constructionMaterials:{construction_aggregate:20,iron_ore:10},
    constructionMaterialUnit:'SIMULATION_RESOURCE_UNIT'
  };
  const catalog = {
    factoryProfiles:{STEEL_AND_ALLOY_WORKS:profile},
    downstreamFactoryRecipes:{
      STEEL_PRIMARY_ROUTE_V1:{
        recipeId:'STEEL_PRIMARY_ROUTE_V1',
        factoryType:'STEEL_AND_ALLOY_WORKS',
        name:'Steel primary route',
        inputs:{iron_concentrate:1},
        outputs:{STEEL:0.72},
        cycleDays:2
      }
    }
  };
  const interop = {
    registerAction(){return true;},
    registerCommandHandler(type, owner, handler){handlers.set(type,{owner,handler});},
    dispatchCommand(owner,type,country,payload,metadata){
      const registration=handlers.get(type);
      if(!registration)return {status:'REJECTED',result:{accepted:false,reason:'HANDLER_NOT_REGISTERED'}};
      const row=state.economy[country] || (state.economy[country]={productionAssets:[]});
      const transaction={
        get(path){
          if(path==='economy.npcIndustryRuntimeV1')return row.npcIndustryRuntimeV1;
          return undefined;
        },
        set(path,value){
          if(path==='economy.npcIndustryRuntimeV1')row.npcIndustryRuntimeV1=structuredClone(value);
        }
      };
      const result=registration.handler({payload,metadata},{countryId:country,stateTransaction:transaction});
      metrics.dispatchedCheckpointCount++;
      return {status:result && result.accepted?'APPLIED':'REJECTED',result};
    },
    emitEvent(type,country,source,detail){
      metrics.emittedEvents.push({type,country,source,detail});
      return true;
    }
  };
  const industrial = {
    advanceProjects(cid){
      metrics.projectProgressCalls++;
      return {status:'ADVANCED',countryId:cid,completed:[]};
    },
    factoryProductionRequirements(factoryType,recipeId){
      return {
        status:'READY',
        factoryType,
        recipeId,
        ratedCapacityPerDay:100,
        inputsPerProductionUnit:{iron_concentrate:1},
        outputsPerProductionUnit:{STEEL:0.72},
        processing:{cycleDays:2}
      };
    },
    factoryConstructionMaterialQuote(cid,selectedProfile){
      if(options.constructionQuote) return structuredClone(options.constructionQuote);
      return {
        status:'QUOTED',
        countryId:cid,
        factoryType:selectedProfile.factoryType,
        materials:[
          {resourceId:'construction_aggregate',required:20,available:20,shortfall:0,sufficient:true},
          {resourceId:'iron_ore',required:10,available:10,shortfall:0,sufficient:true}
        ]
      };
    }
  };
  const resourceEconomy = {
    async processCountryWithOptions(cid, processOptions){
      metrics.resourceProcessCalls++;
      metrics.processOptions.push(structuredClone(processOptions || {}));
      const rows=(processOptions.factoryIds || []).map((factoryId,index)=>({
        transactionId:'NPC-INDUSTRY-T'+state.simulation.turn+'-'+factoryId,
        facilityId:factoryId,
        turn:state.simulation.turn,
        status:'COMPLETED',
        outputQuantities:{STEEL:10+index}
      }));
      const econ=state.economy[cid];
      econ.industrialRuntime=econ.industrialRuntime||{};
      econ.industrialRuntime.productionLedger=(econ.industrialRuntime.productionLedger||[]).concat(rows);
      return {
        status:'COMPLETED',
        countryId:cid,
        turn:state.simulation.turn,
        factoriesExecuted:rows.length,
        factoriesBlocked:0
      };
    }
  };
  const demandRuntime = {
    evaluateFinalProductDemand(){
      return {
        status:'ACTIVE',
        items:[{
          resourceId:'STEEL',
          demandPerDay:100,
          availableStock:0,
          priority:10,
          source:'TEST_OBSERVED_FINAL_DEMAND'
        }]
      };
    }
  };
  const investment = {
    AUTHORITY:'OMEGA_GOVERNMENT_INVESTMENT_NPC_AUTHORITY',
    getBudget(){
      return {
        status:'READY',
        availableInvestmentBudgetUsd:1000000,
        maximumPerProjectUsd:350000,
        authority:'TEST_FINANCE_BUDGET'
      };
    },
    async submitProposal(input){
      metrics.investmentProposalCalls++;
      metrics.lastInvestmentProposal=structuredClone(input);
      return {
        status:'PROJECT_STARTED',
        accepted:true,
        projectId:'NPC-FACTORY-PROJECT-1',
        proposal:{projectId:'NPC-FACTORY-PROJECT-1'}
      };
    }
  };
  const simulation = {
    world:{state},
    getPlayerCountryId(){return state.simulation.session.playerCountryId;}
  };
  const context = {
    console,
    Map, Set, WeakMap, Promise, Number, Math, Object, Array, String, JSON, Date,
    setTimeout, clearTimeout,
    structuredClone,
    Game:{state},
    Omega:{
      Simulation:simulation,
      MinistryInteroperability:interop,
      ResourceIndustrialNetwork:industrial,
      ResourceEconomy:resourceEconomy,
      ResourceNationalDemandRuntime:demandRuntime,
      GovernmentInvestmentRuntimeV1:investment
    },
    OmegaResourceIndustrialCatalogData:catalog,
    __OMEGA_NPC_INDUSTRY_RULES:structuredClone(options.rules || rules),
    addEventListener(){},
    dispatchEvent(){}
  };
  context.window=context;
  vm.createContext(context);
  vm.runInContext(engineSource,context,{filename:'omega_autonomous_npc_industry_runtime_v1.js'});
  return {context,state,metrics,handlers,catalog};
}

test('NPC industry visits only a bounded factory slice and rotates fairly across turns', async () => {
  const h=createHarness({
    factories:[
      {id:'FACTORY-A',factoryType:'STEEL_AND_ALLOY_WORKS',status:'OPERATIONAL',capacityPerDay:100,cycleDays:2,
        inputCoefficients:{iron_concentrate:1},outputProfile:{STEEL:0.72},lastProductionTurn:1},
      {id:'FACTORY-B',factoryType:'STEEL_AND_ALLOY_WORKS',status:'OPERATIONAL',capacityPerDay:100,cycleDays:2,
        inputCoefficients:{iron_concentrate:1},outputProfile:{STEEL:0.72},lastProductionTurn:1},
      {id:'FACTORY-C',factoryType:'STEEL_AND_ALLOY_WORKS',status:'OPERATIONAL',capacityPerDay:100,cycleDays:2,
        inputCoefficients:{iron_concentrate:1},outputProfile:{STEEL:0.72},lastProductionTurn:1}
    ],
    inventory:{iron_concentrate:1000,STEEL:100}
  });
  const api=h.context.Omega.AutonomousNpcIndustryRuntime;
  const first=await api.processCountry('BBB',{turn:20,playerCountryId:'AAA'});
  assert.equal(first.status,'COMPLETED',JSON.stringify(first));
  assert.equal(first.factoriesVisited,2);
  assert.equal(h.metrics.resourceProcessCalls,1);
  assert.equal(h.metrics.processOptions[0].maxFactories,2);
  assert.equal(h.metrics.processOptions[0].respectCycleDays,true);
  assert.equal(first.production.factoriesExecuted,2);
  assert.equal(h.state.economy.BBB.npcIndustryRuntimeV1.lastProcessedTurn,20);

  const duplicate=await api.processCountry('BBB',{turn:20,playerCountryId:'AAA'});
  assert.equal(duplicate.status,'ALREADY_PROCESSED');
  assert.equal(h.metrics.resourceProcessCalls,1);

  h.state.simulation.turn=21;
  const second=await api.processCountry('BBB',{turn:21,playerCountryId:'AAA'});
  assert.equal(second.status,'COMPLETED',JSON.stringify(second));
  assert.equal(second.factoriesVisited,2);
  assert.equal(h.metrics.resourceProcessCalls,2);
  assert.ok(h.metrics.processOptions[1].factoryIds.includes('FACTORY-C'),
    'the bounded cursor must rotate the skipped factory into a later turn');
});

test('NPC industry never automates the player country or runs its factory pipeline', async () => {
  const h=createHarness({factories:[
    {id:'PLAYER-FACTORY',factoryType:'STEEL_AND_ALLOY_WORKS',status:'OPERATIONAL',capacityPerDay:100,
      inputCoefficients:{iron_concentrate:1},outputProfile:{STEEL:0.72}}
  ]});
  const result=await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('AAA',{
    turn:20,playerCountryId:'AAA'
  });
  assert.equal(result.status,'SKIPPED');
  assert.equal(result.reason,'PLAYER_COUNTRY_AUTOMATION_DISABLED');
  assert.equal(h.metrics.resourceProcessCalls,0);
  assert.equal(h.metrics.dispatchedCheckpointCount,0);
});

test('factory build proposal requires observed demand, operational input readiness, BOM and Treasury budget', async () => {
  const h=createHarness({inventory:{
    iron_concentrate:1000,
    construction_aggregate:50,
    iron_ore:50
  }});
  const result=await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:20,playerCountryId:'AAA'
  });
  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(h.metrics.investmentProposalCalls,1);
  assert.equal(result.factoryDecision.status,'PROJECT_SUBMITTED');
  assert.equal(h.metrics.lastInvestmentProposal.projectType,'FACTORY');
  assert.equal(h.metrics.lastInvestmentProposal.actorType,'NPC');
  assert.equal(h.metrics.lastInvestmentProposal.recipeId,'STEEL_PRIMARY_ROUTE_V1');
  assert.ok(h.metrics.lastInvestmentProposal.amountUsd>=1000);
  assert.equal(h.metrics.resourceProcessCalls,0,
    'a country without operational factories must skip the expensive production finalizer');
});

test('missing factory construction materials block investment instead of inventing stock or cash', async () => {
  const h=createHarness({
    inventory:{iron_concentrate:1000},
    constructionQuote:{
      status:'BLOCKED',
      reason:'INSUFFICIENT_FACTORY_CONSTRUCTION_MATERIALS',
      materials:[{resourceId:'construction_aggregate',required:20,available:0,shortfall:20,sufficient:false}]
    }
  });
  const result=await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:20,playerCountryId:'AAA'
  });
  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(h.metrics.investmentProposalCalls,0);
  assert.equal(result.factoryDecision.status,'WAITING_FOR_CONSTRUCTION_MATERIALS');
  assert.equal(result.factoryDecision.reason,'FACTORY_CONSTRUCTION_BOM_NOT_READY');
});

test('factory build remains blocked when one or more recipe inputs lack three-day supply evidence', async () => {
  const h=createHarness({
    inventory:{construction_aggregate:50,iron_ore:50}
  });
  const result=await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:20,playerCountryId:'AAA'
  });
  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(h.metrics.investmentProposalCalls,0);
  assert.equal(result.factoryDecision.status,'WAITING_FOR_INPUT_SUPPLY');
  assert.equal(result.factoryDecision.reason,'FACTORY_INPUT_SUPPLY_NOT_READY');
});


test('NPC industry shares one 64-row asset window across production selection, build review and Industry snapshot', async () => {
  const factories = Array.from({ length:100 }, (_, index) => ({
    id:'FACTORY-' + String(index).padStart(3,'0'),
    factoryType:'STEEL_AND_ALLOY_WORKS',
    status:'OPERATIONAL',
    capacityPerDay:100,
    cycleDays:2,
    inputCoefficients:{iron_concentrate:1},
    outputProfile:{STEEL:0.72}
  }));
  const h = createHarness({
    factories,
    inventory:{iron_concentrate:1000}
  });

  const result = await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:20,
    playerCountryId:'AAA'
  });

  assert.equal(result.status,'COMPLETED',JSON.stringify(result));
  assert.equal(result.factoriesVisited,2);
  assert.equal(result.factoriesExecuted,2);
  assert.equal(result.production.assetRowsInspected,64);
  assert.equal(result.production.assetRowsAvailable,100);
  assert.equal(result.production.assetScanComplete,false);
  assert.equal(result.factoryDecision.status,'WAITING');
  assert.equal(result.factoryDecision.reason,'FACTORY_ASSET_AUDIT_INCOMPLETE');
  assert.equal(result.factoryDecision.assetRowsInspected,64);
  assert.equal(h.metrics.investmentProposalCalls,0,
    'an incomplete country factory index cannot justify a new build proposal');
  assert.equal(h.state.economy.BBB.npcIndustryRuntimeV1.factoryRows.length,24,
    'the Industry snapshot reuses the bounded window and never scans the full productionAssets array');
});


test('NPC industry completes a 100-factory rolling audit across turns without rescanning more than 64 rows per turn', async () => {
  const factories = Array.from({ length:100 }, (_, index) => ({
    id:'FACTORY-' + String(index).padStart(3,'0'),
    factoryType:'STEEL_AND_ALLOY_WORKS',
    status:'OPERATIONAL',
    capacityPerDay:100,
    cycleDays:2,
    inputCoefficients:{iron_concentrate:1},
    outputProfile:{STEEL:0.72}
  }));
  const h = createHarness({
    factories,
    inventory:{iron_concentrate:1000}
  });
  const api = h.context.Omega.AutonomousNpcIndustryRuntime;

  let result = await api.processCountry('BBB',{turn:20,playerCountryId:'AAA'});
  assert.equal(result.production.assetRowsInspected,64);
  assert.equal(result.production.assetRowsAvailable,100);
  assert.equal(result.production.assetScanComplete,false);
  assert.equal(result.factoryDecision.reason,'FACTORY_ASSET_AUDIT_INCOMPLETE');
  assert.equal(h.state.economy.BBB.npcIndustryRuntimeV1.lastFactoryReviewTurn,null,
    'an incomplete scan must not start the 90-turn factory-review cooldown');

  for (let turn = 21; turn <= 38; turn++) {
    h.state.simulation.turn = turn;
    result = await api.processCountry('BBB',{turn:turn,playerCountryId:'AAA'});
    assert.equal(result.status,'COMPLETED',JSON.stringify(result));
    assert.equal(result.production.assetRowsInspected,64,
      'each country turn is capped at 64 inspected factory asset rows');
    assert.equal(result.production.assetRowsAvailable,100);
    assert.equal(result.factoriesVisited,2);
    assert.equal(result.factoriesExecuted,2);
    if (turn < 38) {
      assert.equal(result.production.assetScanComplete,false,
        'the rolling coverage must remain incomplete until the final unseen factory row is included');
      assert.equal(result.factoryDecision.reason,'FACTORY_ASSET_AUDIT_INCOMPLETE');
    }
  }

  assert.equal(result.production.assetScanComplete,true);
  assert.equal(result.production.assetAuditCoveredRows,100,
    'the persisted compact audit must aggregate every factory row across bounded turns');
  assert.equal(result.factoryDecision.reason,'NO_FACTORY_RECIPE_MATCHES_OBSERVED_DEMAND',
    'completed supply coverage across all 100 operational factories must prevent duplicate construction');
  assert.equal(h.metrics.investmentProposalCalls,0);
  assert.equal(h.state.economy.BBB.npcIndustryRuntimeV1.lastFactoryReviewTurn,38,
    'the normal 90-turn cooldown begins only after a complete roster audit');
});


test('factory BOM shortages retry after a short supply cooldown instead of waiting the full review interval', async () => {
  const constructionQuote = {
    status:'BLOCKED',
    reason:'INSUFFICIENT_FACTORY_CONSTRUCTION_MATERIALS',
    materials:[{resourceId:'construction_aggregate',required:20,available:0,shortfall:20,sufficient:false}]
  };
  const h = createHarness({
    rules:{
      ...rules,
      policy:{
        ...rules.policy,
        factoryReviewCooldownTurns:90,
        factoryRetryCooldownTurns:1
      }
    },
    inventory:{iron_concentrate:1000},
    constructionQuote
  });

  const first = await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:20,playerCountryId:'AAA'
  });
  assert.equal(first.factoryDecision.status,'WAITING_FOR_CONSTRUCTION_MATERIALS');
  assert.equal(h.metrics.investmentProposalCalls,0);

  constructionQuote.status='QUOTED';
  constructionQuote.reason=null;
  constructionQuote.materials=[{
    resourceId:'construction_aggregate',required:20,available:20,shortfall:0,sufficient:true
  }];

  const second = await h.context.Omega.AutonomousNpcIndustryRuntime.processCountry('BBB',{
    turn:21,playerCountryId:'AAA'
  });
  assert.equal(second.status,'COMPLETED',JSON.stringify(second));
  assert.equal(second.factoryDecision.status,'PROJECT_SUBMITTED',
    'verified construction materials should unblock the same evidence-backed project on the next configured retry turn');
  assert.equal(h.metrics.investmentProposalCalls,1);
});
