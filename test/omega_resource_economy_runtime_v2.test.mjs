import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

class EventTargetMock {
  constructor(){ this.listeners=new Map(); }
  addEventListener(type,fn){ const a=this.listeners.get(type)||[]; a.push(fn); this.listeners.set(type,a); }
  removeEventListener(type,fn){ const a=this.listeners.get(type)||[]; this.listeners.set(type,a.filter(x=>x!==fn)); }
  dispatchEvent(evt){ for(const fn of this.listeners.get(evt.type)||[]) fn(evt); return true; }
}
class CustomEventMock {
  constructor(type,opts={}){ this.type=type; this.detail=opts.detail; }
}

const STORAGE_POLICY = {
  policyId:'OMEGA_STORAGE_DETERIORATION_MODEL_V1',version:1,simulationOnly:true,
  authority:'SIMULATED_GAMEPLAY_RULE',timeBasis:'ELIGIBLE_GAME_TURNS',
  defaultProfile:{class:'STABLE_CATALOG_COMMODITY',graceTurns:0,lossRatePerEligibleTurn:0},
  profiles:{grain:{class:'AGRICULTURAL_PERISHABLE',graceTurns:30,lossRatePerEligibleTurn:0.001}}
};

function deepGet(root,path){
  let cur=root;
  for(const p of path.split('.')){ if(cur==null)return undefined; cur=cur[p]; }
  return cur;
}
function deepSet(root,path,value){
  const parts=path.split('.');
  let cur=root;
  for(let i=0;i<parts.length-1;i++){ if(!cur[parts[i]]||typeof cur[parts[i]]!=='object')cur[parts[i]]={}; cur=cur[parts[i]]; }
  cur[parts[parts.length-1]]=value;
}

function createContext(){
  const events=new EventTargetMock();
  const worldState={
    simulation:{turn:1},
    resource:{
      BGD:{
        mines:[{
          occurrenceKey:'MINE_1',depositName:'Test Iron Mine',resourceId:'iron_ore',
          operatorKey:'MINER_CO',reserveState:{residualQuantity:1000},operationalStatus:'OPERATING'
        }],
        mineOutputs:{
          MINE_1:{status:'OPERATING',producedQuantity:0,
            reserveBefore:{residualQuantity:1000},reserveAfter:{residualQuantity:1000}}
        },
        inventory:{iron_ore:100},
        batches:[{
          batchId:'MINE-BATCH-1',resourceId:'iron_ore',materialIdentity:'iron_ore',
          quantity:100,remainingQuantity:100,unit:'TONNES',createdTurn:1,stage:'RAW',ownerCountryCode:'BGD',
          ownerCompanyId:'MINER_CO',sourceBatchIds:[],purity:0.62,grade:62,
          quality:0.62,qualityState:{purity:0.62,purityStatus:'OBSERVED',gradePercent:62},
          warehouseId:'WH-BGD-RAW',locationNodeKey:'WAREHOUSE:BGD:RAW'
        }],
        warehouse:{
          warehouseId:'WH-BGD-RAW',countryId:'BGD',type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',
          locationNodeKey:'WAREHOUSE:BGD:RAW',status:'OPERATIONAL',
          availableByResource:{iron_ore:100},storedBatchIds:['MINE-BATCH-1'],receipts:[]
        }
      }
    },
    economy:{
      BGD:{
        productionAssets:[{
          id:'PROC_1',stage:'PROCESSING',capacity:50,
          inputCoefficients:{iron_ore:1},
          outputProfile:{iron_intermediate:0.8},
          companyId:'LEGACY_COMPANY_ATTRIBUTION',
          ownerCompanyId:'FACTORY_OWNER_CO',
          operatorCompanyId:'PROCESS_OPERATOR_CO'
        }]
      }
    },
    finance:{BGD:{available:1000,reserves:2000,revenue:0,taxRevenue:0}},
    trade:{BGD:{marketPrice:{iron_ore:10},offerBook:[]}},
    transport:{BGD:{}}
  };

  const handlers=new Map();
  const commands=new Map();
  const commandCollisions=[];
  let commandSequence=0;
  const stateTx=(countryId)=>({
    get(path){
      const parts=String(path).split('.');
      const domain=parts.shift();
      const bucket=worldState[domain]&&worldState[domain][countryId];
      if(bucket===undefined)return undefined;
      return parts.reduce((cur,key)=>cur==null?undefined:cur[key],bucket);
    },
    // The test transaction exposes the same zero-copy read-only path as production.
    peek(path){ return this.get(path); },
    set(path,value){
      const parts=String(path).split('.');
      const domain=parts.shift();
      if(!worldState[domain])worldState[domain]={};
      if(!worldState[domain][countryId])worldState[domain][countryId]={};
      let cur=worldState[domain][countryId];
      for(let i=0;i<parts.length-1;i++){
        if(!cur[parts[i]]||typeof cur[parts[i]]!=='object')cur[parts[i]]={};
        cur=cur[parts[i]];
      }
      if(parts.length)cur[parts.at(-1)]=value;
      else worldState[domain][countryId]=value;
    },
    _countryId:countryId
  });

  function state(){ return context.Game.state; }

  const interoperability={
    commandHandlers:handlers,
    registerAction(){},
    registerCommandHandler(type,owner,handler){ handlers.set(type,{owner,handler}); },
    dispatchCommand(owner,type,countryId,payload,options={}){
      const item=handlers.get(type);
      if(!item)return {status:'UNAVAILABLE',reason:'HANDLER_NOT_FOUND'};
      const commandId=String(options.commandId||('TEST-'+type+'-'+(++commandSequence)));
      const fingerprint=JSON.stringify({owner,type,countryId,payload});
      const previous=commands.get(commandId);
      if(previous){
        if(previous.fingerprint!==fingerprint){
          commandCollisions.push({commandId,reason:'COMMAND_ID_COLLISION',existingFingerprint:previous.fingerprint,incomingFingerprint:fingerprint});
          return {status:'FAILED',reason:'COMMAND_ID_COLLISION',commandId};
        }
        return {...previous.row,duplicate:true,idempotentReplay:true};
      }
      const result=item.handler(
        {commandId,commandType:type,payload},
        {
          countryId,
          stateTransaction:stateTx(countryId),
          emitEvent(eventType,eventPayload,meta){
            events.dispatchEvent(new CustomEventMock(eventType,{
              detail:{eventType,countryId,payload:eventPayload,source:'resource',meta}
            }));
            return true;
          }
        }
      );
      const row={status:result&&result.accepted===false?'FAILED':'APPLIED',result,commandId};
      commands.set(commandId,{fingerprint,row});
      return row;
    },
    emitEvent(type,countryId,source,payload,meta){
      events.dispatchEvent(new CustomEventMock(type,{detail:{eventType:type,countryId,payload,source,meta}}));
      return true;
    }
  };

  const countryRegistry={
    resolveCountry(v){ return {id:String(v).toUpperCase()}; },
    list(){ return ['BGD']; }
  };

  const document={
    readyState:'complete',
    head:{appendChild(){}},
    createElement(){ return {id:'',textContent:''}; },
    getElementById(){ return null; }
  };

  const context={
    console,
    Math,
    Number,
    String,
    Object,
    Array,
    Set,
    Map,
    Date,
    Promise,
    Intl,
    JSON,
    fetch:async(url)=>({
      ok:true,
      async json(){
        if(String(url).includes('resource_ontology.json')) return {COMMODITY_ONTOLOGIES:{}};
        return {
          schemaVersion:'test',
          inventory:{legacyOpeningBalancePolicy:'PRESERVE_AND_MARK',batchConsumptionPolicy:'FIFO',sellableSurplusPolicy:'OBSERVED_INVENTORY_ONLY'},
          fiscal:{royaltyRate:0.02,resourceTaxRate:0.01,corporateTaxRate:0.20,exportDutyRate:0,otherReceiptRate:0},
          operatingAllocation:{workerIncomeRate:0.12,transportRevenueRate:0.05},
          runtime:{maxLedgerEntries:2048,maxBatches:8192},
          market:{offerFractionOfObservedInventory:0.25,minOfferQuantity:1}
        };
      }
    }),
    CustomEvent:CustomEventMock,
    addEventListener:events.addEventListener.bind(events),
    removeEventListener:events.removeEventListener.bind(events),
    dispatchEvent:events.dispatchEvent.bind(events),
    requestAnimationFrame(){return 1;},
    Game:{state:worldState,playerCountryId:'BGD'},
    gameState:worldState,
    OmegaCanonicalIdentityRegistry:countryRegistry,
    CountryIOS:{
      activeChapter:5,
      switchChapter(){ this.switchCount=(this.switchCount||0)+1; },
      renderChapter5_Resources(){ return '<original>'; }
    },
    Omega:{
      MinistryInteroperability:interoperability,
      ResourceEconomy:null,
      CanonicalIdentity:countryRegistry
    },
    OmegaGlobalMarket:{
      localPrice(_country,rid){ return worldState.trade.BGD.marketPrice[rid] ?? null; },
      rebuild(){}
    },
    OmegaGlobalTrade:{processAll(){}}
  };
  context.globalThis=context;
  return {context,worldState,handlers,events,commands,commandCollisions,stateTx};
}

test('NPC aggregate factory output becomes real bounded inventory and only accrues once per country-day',()=>{
  const {context,worldState,handlers}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const type='OMEGA_RESOURCE_ECON_ACCRUE_NPC_AGGREGATE_OUTPUT';
  assert.equal(handlers.has(type),true,'the resource authority must register the aggregate output command');

  worldState.resource.NGA={
    inventory:{iron_ore:40},inventoryUnits:{iron_ore:'TONNES'},
    batches:[{
      batchId:'NGA-IRON-INPUT-1',resourceId:'iron_ore',quantity:40,remainingQuantity:40,
      unit:'TONNES',stage:'RAW',countryId:'NGA'
    }],
    warehouse:{warehouseId:'WH-NGA-RAW',countryId:'NGA',availableByResource:{iron_ore:40},
      reservedByResource:{},storedBatchIds:['NGA-IRON-INPUT-1'],receipts:[]},
    processedWarehouse:{warehouseId:'WH-NGA-PROCESSED',countryId:'NGA',
      availableByResource:{},storedBatchIds:[],receipts:[]},
    inventoryLedger:[]
  };
  const payload={
    sourceAuthority:'OMEGA_AUTONOMOUS_NPC_INDUSTRY_RUNTIME_V2',schemaVersion:'1.0.0',
    inputFingerprint:'NPC-INDUSTRY-FINGERPRINT-1',toTurn:1,
    inputRequirements:{iron_ore:{quantityPerDay:100,unit:'TONNES',status:'DEFICIT'}},
    groups:[{
      factoryType:'FOOD_PROCESSING_COLD_CHAIN',factoryCount:5,status:'AGGREGATED',
      inputs:[{resourceId:'iron_ore',requiredPerDay:100,unit:'TONNES',status:'CALCULATED',tradeComparable:true}],
      outputs:[{resourceId:'processed_food',outputPerDay:50,unit:'TONNES',
        status:'CALCULATED',tradeComparable:true}]
    }]
  };
  const dispatch=(turn,payload,commandId,countryId='NGA')=>context.Omega.MinistryInteroperability.dispatchCommand(
    'resource',type,countryId,payload,{turn,commandId,commandType:type}
  );
  const first=dispatch(1,payload,'NGA-AGG-OUT-T1');
  assert.equal(first.status,'APPLIED',JSON.stringify(first));
  assert.equal(first.result.accepted,true);
  assert.equal(first.result.status,'ACCRUED');
  assert.equal(first.result.totalOutputQuantity,20,
    '40/100 input coverage must scale a 50/day factory group to 20/day rather than invent full output');
  assert.equal(worldState.resource.NGA.inventory.processed_food,20);
  assert.equal(worldState.resource.NGA.processedWarehouse.availableByResource.processed_food,20);
  const outputBatchId='NPC-AGG-OUTPUT-NGA-processed_food';
  assert.equal(worldState.resource.NGA.batches.filter(row=>row.batchId===outputBatchId).length,1);
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).remainingQuantity,20);
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).status,'AVAILABLE',
    'new finished goods must enter the export-eligible stock pool');

  const replay=dispatch(1,payload,'NGA-AGG-OUT-T1-REPLAY');
  assert.equal(replay.status,'APPLIED');
  assert.equal(replay.result.duplicate,true,
    'a new command ID for the same country/day must still be rejected by the resource-owned checkpoint');
  assert.equal(worldState.resource.NGA.inventory.processed_food,20,
    'same-turn replay must not create duplicate physical goods');

  worldState.simulation.turn=4;
  worldState.resource.NGA.inventory.iron_ore=300;
  worldState.resource.NGA.warehouse.availableByResource.iron_ore=300;
  const nextPayload={...payload,toTurn:4,elapsedTurns:3,elapsedDays:3,inputFingerprint:'NPC-INDUSTRY-FINGERPRINT-4'};
  const second=dispatch(4,nextPayload,'NGA-AGG-OUT-T4');
  assert.equal(second.status,'APPLIED',JSON.stringify(second));
  assert.equal(second.result.elapsedTurns,3);
  assert.equal(second.result.elapsedDays,3);
  assert.equal(second.result.totalOutputQuantity,150,
    'three missed game days must realize three days of output after proving three days of input stock');
  assert.equal(worldState.resource.NGA.inventory.processed_food,170);
  assert.equal(worldState.resource.NGA.processedWarehouse.availableByResource.processed_food,170);
  assert.equal(worldState.resource.NGA.batches.filter(row=>row.batchId===outputBatchId).length,1,
    'multi-day catch-up must update one stable aggregate batch instead of appending daily batches');
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).quantity,170);
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).remainingQuantity,170);
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).status,'AVAILABLE',
    'new multi-day goods must reopen the stable output batch for future export after prior inventory was sold or consumed');
  assert.equal(worldState.resource.NGA.batches.find(row=>row.batchId===outputBatchId).provenance.inputFingerprint,
    'NPC-INDUSTRY-FINGERPRINT-4');
  assert.equal(worldState.resource.NGA.npcAggregateOutputRuntime.lastAccruedTurn,4);
  assert.equal(worldState.resource.NGA.npcAggregateOutputRuntime.elapsedTurns,3);
  assert.equal(worldState.resource.NGA.inventoryLedger.filter(row=>
    row.type==='NPC_AGGREGATE_FACTORY_OUTPUT_ACCRUAL').length,2);
  const catchupLedger=worldState.resource.NGA.inventoryLedger.filter(row=>
    row.type==='NPC_AGGREGATE_FACTORY_OUTPUT_ACCRUAL').at(-1);
  assert.equal(catchupLedger.fromTurn,1);
  assert.equal(catchupLedger.toTurn,4);
  assert.equal(catchupLedger.elapsedDays,3);

  const playerBefore=worldState.resource.BGD.inventory.iron_ore;
  const playerAttempt=dispatch(4,{...nextPayload,toTurn:4},'PLAYER-AGG-OUT-MUST-BLOCK','BGD');
  assert.equal(playerAttempt.status,'FAILED');
  assert.equal(playerAttempt.result.reason,'PLAYER_COUNTRY_FACTORY_RUNTIME_PRESERVED');
  assert.equal(worldState.resource.BGD.inventory.iron_ore,playerBefore,
    'NPC aggregate stock accrual must never mutate the active player country');
});

test('resource extraction phase catches up one stable game-day at a time and reconciles before checkpoint commit',()=>{
  const simulationSource=readFileSync('omega_simulation_runtime.js','utf8');
  const endowmentSource=readFileSync('omega_resource_endowment_runtime.js','utf8');
  const economySource=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  assert.match(simulationSource,/function economyPhaseSeed\(input=\{\}\)/,
    'legacy save migration must seed a checkpoint baseline without replaying earlier turns');
  assert.match(economySource,/function resourcePhasePeriodIdentity\(sessionId,periodTurn\)/,
    'each resource period must be stable within the active session');
  assert.match(economySource,/for\(var periodTurn=lastProcessed\+1;periodTurn<=targetTurn;periodTurn\+\+\)/,
    'elapsed days must be processed sequentially rather than multiplied into one extraction');
  assert.match(economySource,/productionPeriodTurn:periodTurn,productionPeriodId:periodId/,
    'the same period identity must reach the endowment runtime on every day');
  assert.match(endowmentSource,/simulationTick:productionPeriodTurn,timeWindowDurationHours:windowHours/,
    'each period must preserve the existing P5 capacity calculation while receiving a distinct tick');
  assert.match(economySource,/RESOURCE_PERIOD_LEDGER_RECEIPT_QUANTITY_MISMATCH/,
    'a period cannot reconcile when its mine ledger quantity differs from the raw warehouse receipt');
  assert.match(endowmentSource,/extractionReference:record\.extractionId,simulationTurn:productionPeriodTurn,productionPeriodId,status:'AVAILABLE'/,
    'inventory lots must retain the same extraction period identity');
  assert.match(economySource,/String\(batch\?\.productionPeriodId\|\|'\'\)!==periodId\|\|String\(lot\?\.productionPeriodId\|\|'\'\)!==periodId/,
    'batch and inventory lot period IDs must agree before the checkpoint is committed');
  assert.match(economySource,/RESOURCE_PERIOD_BATCH_WAREHOUSE_STATE_MISMATCH/,
    'a period must verify its batch, inventory lot and warehouse stored-batch identity');
  const resourceReconciliation=economySource.slice(
    economySource.indexOf('function reconcileResourceProductionPeriod'),
    economySource.indexOf('async function runCheckpointedResourceExtraction'));
  assert.doesNotMatch(resourceReconciliation,/batches\.filter\(/,
    'resource checkpoint reconciliation must not rescan all historical batches for each period batch');
  assert.match(resourceReconciliation,/batchesById\.get\(batchId\)/,
    'resource batch identity checks must use the one-pass period batch index');
  assert.match(economySource,/if\(!reconciliation\.ok\)\{\s*api\.fail\(/,
    'failed ledger reconciliation must leave the resource checkpoint pending');
  assert.match(economySource,/phase:'RESOURCE_EXTRACTION',\s*lastProcessedEventId:periodId,\s*reconciliation:\{status:'RECONCILED'/,
    'the resource checkpoint must advance only with reconciliation evidence');
  const resourceRunner=economySource.indexOf("runCheckpointedResourceExtraction(context?.countryId||cid,endowment");
  const industrialRunner=economySource.indexOf("runCheckpointedIndustrialProduction(context?.countryId||cid,industrial");
  assert.ok(resourceRunner>=0&&industrialRunner>resourceRunner,
    'the universal workload plan must expose resource slices before dependent industrial slices');
  assert.match(economySource,/async function runCheckpointedResourceExtraction\(countryId,endowment,options=\{\}\)/);
  assert.match(economySource,/async function runCheckpointedIndustrialProduction\(countryId,industrial,options=\{\}\)/);
  assert.match(economySource,/function seedDailyWorkloadCheckpointBaselines\(countryId,sessionId,targetTurn,session\)/,
    'legacy save baseline migration must run before period scheduling to avoid historical backfill');
});

test('extraction fiscal batch handlers read and write the growing ledger once per day',()=>{
  const {context,worldState,handlers}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  worldState.finance.BGD.resourceExtractionFiscalLedger=Array.from({length:1800},(_,index)=>({
    batchId:'OLD-FISCAL-'+index,resourceId:'iron_ore',quantity:1,status:'VALUED_AND_POSTED',
    valuationComplete:true,cashPosted:true
  }));
  let getCalls=0,setCalls=0;
  const tx={
    get(path){
      assert.equal(path,'finance.resourceExtractionFiscalLedger');
      getCalls++;
      return worldState.finance.BGD.resourceExtractionFiscalLedger.map(row=>({...row}));
    },
    set(path,value){
      assert.equal(path,'finance.resourceExtractionFiscalLedger');
      setCalls++;
      worldState.finance.BGD.resourceExtractionFiscalLedger=value;
    }
  };
  const pending=handlers.get('OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_PENDING_BATCH')?.handler;
  const valued=handlers.get('OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_VALUED_BATCH')?.handler;
  assert.equal(typeof pending,'function','the batch pending command must be registered');
  assert.equal(typeof valued,'function','the batch valued command must be registered');
  const records=[
    {batchId:'DAY-81-MINE-A',mineId:'MINE_A',resourceId:'iron_ore',quantity:12,sourceAuthority:'OBSERVED'},
    {batchId:'DAY-81-MINE-B',mineId:'MINE_B',resourceId:'coal',quantity:8,sourceAuthority:'OBSERVED'}
  ];
  const pendingResult=pending({payload:{records}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(pendingResult.accepted,true);
  assert.equal(pendingResult.added,2);
  assert.equal(getCalls,1,'a country-day batch must read the pending ledger only once');
  assert.equal(setCalls,1,'a country-day batch must commit the pending ledger only once');
  assert.equal(worldState.finance.BGD.resourceExtractionFiscalLedger.length,1802);
  assert.deepEqual(
    worldState.finance.BGD.resourceExtractionFiscalLedger.slice(-2).map(row=>row.batchId),
    records.map(row=>row.batchId)
  );

  getCalls=0;setCalls=0;
  const pendingReplay=pending({payload:{records}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(pendingReplay.accepted,true);
  assert.equal(pendingReplay.added,0);
  assert.equal(pendingReplay.duplicates,2);
  assert.equal(getCalls,1);
  assert.equal(setCalls,0,'replaying the same batch must not write an unchanged ledger');

  const valuations=records.map((row,index)=>({
    ...row,status:'VALUED_AND_POSTED',valuationComplete:true,cashPosted:true,
    unitPrice:10+index,marketValue:row.quantity*(10+index),receiptId:'EXTRACTION-FISCAL:BGD:'+row.batchId
  }));
  getCalls=0;setCalls=0;
  const valuedResult=valued({payload:{records:valuations}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(valuedResult.accepted,true);
  assert.equal(valuedResult.updated,2);
  assert.equal(getCalls,1,'a country-day valuation batch must index the pending ledger once');
  assert.equal(setCalls,1,'a country-day valuation batch must commit once');
  for(const record of valuations){
    const row=worldState.finance.BGD.resourceExtractionFiscalLedger.find(item=>item.batchId===record.batchId);
    assert.equal(row.valuationComplete,true);
    assert.equal(row.receiptId,record.receiptId);
    assert.equal(row.marketValue,record.marketValue);
  }

  getCalls=0;setCalls=0;
  const valuedReplay=valued({payload:{records:valuations}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(valuedReplay.accepted,true);
  assert.equal(valuedReplay.updated,0);
  assert.equal(valuedReplay.duplicates,2);
  assert.equal(getCalls,1);
  assert.equal(setCalls,0,'replayed valuation batches must not rewrite already-valued rows');
});

test('extraction fiscal receipts post as one indexed Treasury ledger transaction',()=>{
  const {context,worldState,handlers}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const existing=Array.from({length:1800},(_,index)=>({
    receiptId:'OLD-RECEIPT-'+index,batchId:'OLD-BATCH-'+index,
    direction:'EXTRACTION',total:0.1,royalty:0.07,resourceTax:0.03
  }));
  worldState.finance.BGD.resourceFiscalLedger=existing;
  const reads=new Map(),writes=new Map();
  const getPath=(path)=>{
    const [domain,...parts]=path.split('.');
    return parts.reduce((value,key)=>value==null?undefined:value[key],worldState[domain]?.BGD);
  };
  const setPath=(path,value)=>{
    const [domain,...parts]=path.split('.');
    let root=worldState[domain]||(worldState[domain]={});
    root.BGD=root.BGD||{};
    let target=root.BGD;
    for(const key of parts.slice(0,-1))target=target[key]||(target[key]={});
    target[parts.at(-1)]=value;
  };
  const tx={
    get(path){
      reads.set(path,(reads.get(path)||0)+1);
      const value=getPath(path);
      return value&&typeof value==='object'?structuredClone(value):value;
    },
    set(path,value){
      writes.set(path,(writes.get(path)||0)+1);
      setPath(path,value);
    }
  };
  const handler=handlers.get('OMEGA_RESOURCE_ECON_FISCAL_RECEIPT_BATCH')?.handler;
  assert.equal(typeof handler,'function','batch extraction fiscal receipt handler must be registered');
  const receipts=[
    {receiptId:'EXTRACTION-FISCAL:BGD:DAY-81-A',batchId:'DAY-81-A',countryId:'BGD',
      resourceId:'iron_ore',direction:'EXTRACTION',total:12,royalty:8,resourceTax:4,
      corporateTax:0,exportDuty:0,other:0},
    {receiptId:'EXTRACTION-FISCAL:BGD:DAY-81-B',batchId:'DAY-81-B',countryId:'BGD',
      resourceId:'coal',direction:'EXTRACTION',total:20,royalty:14,resourceTax:6,
      corporateTax:0,exportDuty:0,other:0}
  ];
  const result=handler({payload:{receipts}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(result.accepted,true);
  assert.equal(result.added,2);
  assert.equal(result.duplicates,0);
  assert.equal(result.total,32);
  assert.equal(reads.get('finance.resourceFiscalLedger'),1,
    'the historical Treasury receipt ledger must be read once for the entire country-day batch');
  assert.equal(writes.get('finance.resourceFiscalLedger'),1,
    'the Treasury receipt ledger must be committed once for the entire country-day batch');
  assert.equal(worldState.finance.BGD.resourceFiscalLedger.length,1802);
  assert.equal(worldState.finance.BGD.available,1032);
  assert.equal(worldState.finance.BGD.revenue,32);
  assert.equal(worldState.finance.BGD.taxRevenue,32);
  assert.equal(worldState.finance.BGD.resourceFiscal.cumulative.total,32);

  const before=JSON.stringify({
    ledger:worldState.finance.BGD.resourceFiscalLedger,
    finance:worldState.finance.BGD
  });
  reads.clear();writes.clear();
  const replay=handler({payload:{receipts}},{countryId:'BGD',stateTransaction:tx});
  assert.equal(replay.accepted,true);
  assert.equal(replay.added,0);
  assert.equal(replay.duplicates,2);
  assert.equal(replay.total,0);
  assert.equal(reads.get('finance.resourceFiscalLedger'),1);
  assert.equal(writes.size,0,'replaying posted receipt IDs must not write Treasury state');
  assert.equal(JSON.stringify({
    ledger:worldState.finance.BGD.resourceFiscalLedger,
    finance:worldState.finance.BGD
  }),before,'replaying the exact receipt IDs must not change Treasury totals or ledgers');
});

test('single-record extraction fiscal compatibility handlers avoid redundant detached copies',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const pendingStart=source.indexOf('function extractionFiscalPendingHandler');
  const pendingEnd=source.indexOf('\n  function extractionFiscalValuedHandler',pendingStart);
  const valuedStart=source.indexOf('function extractionFiscalValuedHandler');
  const valuedEnd=source.indexOf('\n  function extractionFiscalPendingBatchHandler',valuedStart);
  assert.ok(pendingStart>=0&&pendingEnd>pendingStart);
  assert.ok(valuedStart>=0&&valuedEnd>valuedStart);
  for(const handler of [source.slice(pendingStart,pendingEnd),source.slice(valuedStart,valuedEnd)]){
    assert.match(handler,/var ledgerSnapshot=ctx\.stateTransaction\.get\('finance\.resourceExtractionFiscalLedger'\)/,
      'each compatibility handler must take one detached transaction snapshot');
    assert.doesNotMatch(handler,/clone\(ctx\.stateTransaction\.get\('finance\.resourceExtractionFiscalLedger'\)\)/,
      'a detached transaction snapshot must not be deep-cloned a second time');
  }
  const fiscalStart=source.indexOf('function valueExtractionFiscalPending(c)');
  const fiscalEnd=source.indexOf('function productionSummaryFromIndustrialResult',fiscalStart);
  const fiscal=source.slice(fiscalStart,fiscalEnd);
  assert.ok(fiscal.includes('fiscalReceipts=[]'),
    'extraction fiscal receipts must be accumulated before Treasury posting');
  assert.ok(!fiscal.includes('existingReceiptIds')&&!fiscal.includes('fiscalLedger.find('),
    'the valuation loop must not rescan the historical Treasury receipt ledger');
  assert.ok(fiscal.includes('OMEGA_RESOURCE_ECON_FISCAL_RECEIPT_BATCH'),
    'all extraction Treasury receipts must post through one country-day transaction');
  assert.ok(fiscal.includes('OMEGA_RESOURCE_ECON_EXTRACTION_FISCAL_VALUED_BATCH'),
    'pending valuation status must be committed as a single country-day batch');
  assert.ok(source.includes('function fiscalBatchHandler(cmd,ctx)'),
    'the authoritative fiscal receipt batch handler must own duplicate-key indexing');
});

test('export settlement replay is idempotent across company flows, Treasury clearing and fiscal receipts',async()=>{
  const {context,worldState,commands,commandCollisions}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});

  const settlementId='EXPORT-SETTLEMENT-REPLAY-1';
  const eventFor=totalValue=>new CustomEventMock('OMEGA_TRADE_SETTLEMENT_COMPLETED',{
    detail:{payload:{
      settlementId,sellerCountryId:'BGD',resourceId:'iron_ore',
      totalValue,quantity:20,simulationTurn:1,
      sourceBatchIds:['EXPORT-BATCH-1'],
      batchTransfers:[{sourceBatchId:'EXPORT-BATCH-1',sourceBatchIds:['EXPORT-BATCH-1'],
        ownerCompanyId:'NOVA_CONSUMER_INDUSTRIES',resourceId:'iron_ore',quantity:20}]
    }}
  });
  context.dispatchEvent(eventFor(200));
  const availableAfterFirst=worldState.finance.BGD.available;
  const accountAfterFirst=JSON.stringify(worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES);
  const workerFlowAfterFirst=worldState.economy.BGD.workerIncome.totalSinceRuntimeStart;
  const transportAfterFirst=worldState.transport.BGD.resourceRevenue.totalSinceRuntimeStart;
  const fiscalAfterFirst=worldState.finance.BGD.resourceFiscal.cumulative.total;
  const clearingAfterFirst=worldState.finance.BGD.resourceSettlementClearing.length;
  const commandCountAfterFirst=commands.size;
  const companyJournal=worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES.cashFlowEntries;

  assert.ok(Array.isArray(companyJournal)&&companyJournal.length>=3,'settled receipts and actual operating costs must be journalled');
  assert.equal(new Set(companyJournal.map(row=>row.entryId)).size,companyJournal.length,'each company cash-flow entry has a unique idempotency key');
  assert.ok(companyJournal.some(row=>row.direction==='CREDIT'&&row.category==='SUPPLIER_SALE'));
  assert.ok(companyJournal.some(row=>row.direction==='DEBIT'&&row.category==='WORKER_INCOME'));
  assert.ok(companyJournal.some(row=>row.direction==='DEBIT'&&row.category==='TRANSPORT'));
  assert.equal(worldState.finance.BGD.resourceFiscal.cumulative.corporateTax,0,'corporate income tax must not be charged on gross receipts');
  assert.equal(clearingAfterFirst,1);
  assert.ok(commandCountAfterFirst>=6,'each payment, cost and receipt uses an authoritative command record');

  // Simulate event replay after reload: the volatile listener guard is intentionally removed.
  delete context.__OmegaResourceFiscalizedSettlements[settlementId];
  context.dispatchEvent(eventFor(200));
  assert.equal(worldState.finance.BGD.available,availableAfterFirst,'Treasury clearing and tax receipt must not post twice');
  assert.equal(JSON.stringify(worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES),accountAfterFirst,'company income/payroll/freight flows must not post twice');
  assert.equal(worldState.economy.BGD.workerIncome.totalSinceRuntimeStart,workerFlowAfterFirst);
  assert.equal(worldState.transport.BGD.resourceRevenue.totalSinceRuntimeStart,transportAfterFirst);
  assert.equal(worldState.finance.BGD.resourceFiscal.cumulative.total,fiscalAfterFirst);
  assert.equal(worldState.finance.BGD.resourceSettlementClearing.length,clearingAfterFirst);
  assert.equal(commands.size,commandCountAfterFirst,'saved stable command identities must be replay-safe');

  // Reusing a settlement identity with a different amount is a collision, not a second payment.
  delete context.__OmegaResourceFiscalizedSettlements[settlementId];
  context.dispatchEvent(eventFor(201));
  assert.equal(worldState.finance.BGD.available,availableAfterFirst);
  assert.equal(JSON.stringify(worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES),accountAfterFirst);
  assert.equal(worldState.finance.BGD.resourceSettlementClearing.length,clearingAfterFirst);
  assert.ok(commandCollisions.some(x=>x.reason==='COMMAND_ID_COLLISION'),'same stable command ID with a changed payload must raise a persisted-command integrity collision');
});
test('non-USD export fiscalization clears the bank-settled USD amount and keeps company/tax ledgers in USD',async()=>{
  const {context,worldState}=createContext();
  const settlementId='AUD-EXPORT-USD-SETTLEMENT-1';
  const sellerLocal=375;
  const sellerCreditUsd=363.75;
  const bankTransaction={status:'SETTLED',result:{
    status:'SETTLED',type:'TRADE_SETTLEMENT',settlementId,
    sellerCountryCode:'BGD',sellerCurrencyCode:'AUD',
    sellerTotalLocal:sellerLocal,sellerCreditUsd
  }};
  context.OmegaGovernmentBanking={
    getTransaction(id){return String(id)===settlementId?bankTransaction:null;}
  };
  // The bank has already credited this USD amount before the settlement event is emitted.
  worldState.finance.BGD.available+=sellerCreditUsd;
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});

  const send=()=>context.dispatchEvent(new CustomEventMock('OMEGA_TRADE_SETTLEMENT_COMPLETED',{
    detail:{payload:{
      settlementId,sellerCountryId:'BGD',resourceId:'iron_ore',
      totalValue:sellerLocal,sellerCurrency:'AUD',quantity:20,
      sourceBatchIds:['EXPORT-BATCH-AUD-1'],
      batchTransfers:[{sourceBatchId:'EXPORT-BATCH-AUD-1',sourceBatchIds:['EXPORT-BATCH-AUD-1'],
        ownerCompanyId:'NOVA_CONSUMER_INDUSTRIES',resourceId:'iron_ore',quantity:20}]
    }}
  }));
  send();

  const expectedFiscalUsd=sellerCreditUsd*0.03;
  assert.ok(Math.abs(worldState.finance.BGD.available-(1000+expectedFiscalUsd))<1e-9,
    'Treasury must receive only the USD royalty/resource-tax receipt after the full USD seller receipt is cleared to its company');
  const clearing=worldState.finance.BGD.resourceSettlementClearing.find(row=>row.settlementId===settlementId);
  assert.ok(clearing,'the settled seller receipt must be cleared to the owning company');
  assert.equal(clearing.amount,sellerCreditUsd,
    'company clearing must use the bank-confirmed USD credit, not the seller-local AUD amount');

  const fiscal=worldState.finance.BGD.resourceFiscalLedger.find(row=>row.settlementId===settlementId);
  assert.ok(fiscal,'the export fiscal receipt must be recorded against this settlement');
  assert.equal(fiscal.currency,'USD');
  assert.equal(fiscal.sellerCurrency,'AUD');
  assert.equal(fiscal.sellerTotalLocal,sellerLocal);
  assert.equal(fiscal.sellerTotalUsd,sellerCreditUsd);
  assert.ok(Math.abs(fiscal.total-expectedFiscalUsd)<1e-9);

  const company=worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES;
  const receipt=company.cashFlowEntries.find(row=>row.sourceId===settlementId&&row.direction==='CREDIT'&&row.category==='SUPPLIER_SALE');
  assert.ok(receipt,'owning company must receive the export proceeds');
  assert.equal(receipt.amount,sellerCreditUsd);
  assert.equal(receipt.currency,'USD');
  const worker=company.cashFlowEntries.find(row=>row.sourceId===settlementId&&row.direction==='DEBIT'&&row.category==='WORKER_INCOME');
  const transport=company.cashFlowEntries.find(row=>row.sourceId===settlementId&&row.direction==='DEBIT'&&row.category==='TRANSPORT');
  assert.ok(worker&&transport,'worker and transport allocations must be posted to the company cash journal');
  assert.equal(worker.amount,sellerCreditUsd*0.12);
  assert.equal(transport.amount,sellerCreditUsd*0.05);
  assert.equal(worker.currency,'USD');
  assert.equal(transport.currency,'USD');

  const reconciled=worldState.economy.BGD.industrialRuntime?.tradeSettlementFiscalizationFailures||[];
  assert.equal(reconciled.length,0,'a valid settled bank transaction must not create an FX/fiscalization failure');
  const treasuryAfter=worldState.finance.BGD.available;
  const companyAfter=JSON.stringify(company);
  send();
  assert.equal(worldState.finance.BGD.available,treasuryAfter,'replayed non-USD settlement must not duplicate Treasury tax');
  assert.equal(JSON.stringify(worldState.economy.BGD.companyAccounts.NOVA_CONSUMER_INDUSTRIES),companyAfter,
    'replayed non-USD settlement must not duplicate company receipt, payroll or transport allocations');
});

test('private-company settlement fiscalization does not credit seller revenue or Treasury twice',async()=>{
  const {context,worldState,commands}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const settlementId='PRIVATE-COMPANY-SETTLEMENT-ONCE';
  const sellerCompany='NOVA_CONSUMER_INDUSTRIES';
  const buyerCompany='ATLAS_TECHNOLOGY_CORPORATION';
  const account={
    companyId:sellerCompany,openingCashStatus:'UNKNOWN',runtimeNetCashFlow:200,
    grossRevenue:200,paymentsReceived:200,paymentsMade:0,taxPaid:0,
    workerIncomePaid:0,transportPaid:0,supplierRevenue:200,lastTurn:1,
    cashFlowJournalVersion:1,cashFlowJournalStartedAtTurn:1,cashFlowEntries:[{
      entryId:'PE-PRIVATE-IMPORT-RECEIPT:'+settlementId,companyId:sellerCompany,
      amount:200,direction:'CREDIT',category:'PRIVATE_COMPANY_EXPORT_SALE',
      currency:'USD',sourceId:settlementId,turn:1,status:'POSTED'
    }]
  };
  worldState.economy.BGD.companyAccounts={[sellerCompany]:account};
  const treasuryBefore=worldState.finance.BGD.available;
  const revenueBefore=account.grossRevenue;
  const receivedBefore=account.paymentsReceived;
  const send=()=>context.dispatchEvent(new CustomEventMock('OMEGA_TRADE_SETTLEMENT_COMPLETED',{
    detail:{payload:{
      settlementId,sellerCountryId:'BGD',resourceId:'iron_ore',totalValue:200,quantity:20,
      buyerCompanyId:buyerCompany,sellerCompanyId:sellerCompany,privateCompanyPurchase:true,
      sourceBatchIds:['PRIVATE-EXPORT-BATCH'],
      batchTransfers:[{sourceBatchId:'PRIVATE-EXPORT-BATCH',sourceBatchIds:['PRIVATE-EXPORT-BATCH'],
        ownerCompanyId:sellerCompany,operatorCompanyId:'MERIDIAN_ENGINEERING_GROUP',
        ownerAttributionStatus:'EXPLICIT_PRIVATE_COMPANY_ASSET_OWNER',resourceId:'iron_ore',quantity:20}]
    }}
  }));
  send();
  const afterFirst=worldState.economy.BGD.companyAccounts[sellerCompany];
  assert.equal(afterFirst.grossRevenue,revenueBefore,'private import completion already credited seller revenue');
  assert.equal(afterFirst.paymentsReceived,receivedBefore,'fiscalization must not post a second seller receipt');
  const fiscalReceipts=Number(worldState.finance.BGD.resourceFiscal?.cumulative?.total)||0;
  assert.equal(worldState.finance.BGD.available,treasuryBefore+fiscalReceipts,
    'only export taxes/royalties may reach Treasury; private company sale proceeds stay in the company wallet');
  assert.ok(fiscalReceipts<200,"public export receipts must not absorb the private company sale value");
  assert.equal((worldState.finance.BGD.resourceSettlementClearing||[]).length,0,'private seller proceeds must not be Treasury-cleared');
  const firstEntries=JSON.stringify(afterFirst.cashFlowEntries);
  const commandTypes=[...commands.values()].map(row=>JSON.parse(row.fingerprint).type);
  assert.equal(commandTypes.includes('OMEGA_RESOURCE_ECON_TRADE_CLEAR_TO_COMPANY'),false);
  delete context.__OmegaResourceFiscalizedSettlements[settlementId];
  send();
  const afterReplay=worldState.economy.BGD.companyAccounts[sellerCompany];
  assert.equal(afterReplay.grossRevenue,revenueBefore,'replayed private settlement must not double-credit revenue');
  assert.equal(afterReplay.paymentsReceived,receivedBefore,'replayed private settlement must not double-credit cash receipts');
  assert.equal(JSON.stringify(afterReplay.cashFlowEntries),firstEntries,'replayed private settlement must not duplicate operating costs');
});
test('finished-goods material ownership follows explicit owner, never operator or legacy companyId',async()=>{
  const {context,worldState}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});

  context.dispatchEvent(new CustomEventMock('OMEGA_RESOURCE_PROCESSING_COMPLETED',{
    detail:{payload:{
      countryId:'BGD',transactionId:'FACTORYRUN:BGD:OWNER-OPERATOR-1:T1:1',
      factoryId:'OWNER-OPERATOR-1',companyId:'PROCESS_OPERATOR_CO',
      ownerCompanyId:'FACTORY_OWNER_CO',operatorCompanyId:'PROCESS_OPERATOR_CO',
      ownerAttributionStatus:'EXPLICIT_ASSET_OWNER',outputQuantities:{iron_intermediate:25},createdBatchIds:['OUTPUT-1']
    }}
  }));
  assert.equal(worldState.economy.BGD.industrialRuntime.materialOwners.iron_intermediate,'FACTORY_OWNER_CO',
    'only the explicit asset owner owns the finished product and export material attribution');
  assert.notEqual(worldState.economy.BGD.industrialRuntime.materialOwners.iron_intermediate,'PROCESS_OPERATOR_CO');

  context.dispatchEvent(new CustomEventMock('OMEGA_RESOURCE_PROCESSING_COMPLETED',{
    detail:{payload:{
      countryId:'BGD',transactionId:'FACTORYRUN:BGD:LEGACY-OWNER:T1:2',
      factoryId:'LEGACY-OWNER',companyId:'LEGACY_OPERATOR_CO',
      ownerCompanyId:'LEGACY_COMPANY_CO',operatorCompanyId:'LEGACY_OPERATOR_CO',
      ownerAttributionStatus:'LEGACY_COMPANY_ATTRIBUTION_ROLE_UNCLASSIFIED',
      outputQuantities:{unclassified_intermediate:10}
    }}
  }));
  assert.equal(worldState.economy.BGD.industrialRuntime.materialOwners.unclassified_intermediate,undefined,
    'a legacy companyId must not be promoted into legal finished-goods ownership');
});
test('finished-goods economy ledger preserves owner and operator as separate parties',async()=>{
  const {context,worldState}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  context.dispatchEvent(new CustomEventMock('OMEGA_RESOURCE_FINISHED_GOODS_AVAILABLE',{
    detail:{payload:{
      countryId:'BGD',transactionId:'FINISHED-OWNER-OPERATOR-1',factoryId:'OWNER-OPERATOR-1',
      companyId:'PROCESS_OPERATOR_CO',ownerCompanyId:'FACTORY_OWNER_CO',
      operatorCompanyId:'PROCESS_OPERATOR_CO',ownerAttributionStatus:'EXPLICIT_ASSET_OWNER',
      outputQuantities:{iron_intermediate:25},sourceBatchIds:['SOURCE-1'],createdBatchIds:['OUTPUT-1'],
      authority:'SIMULATED_DOWNSTREAM_PRODUCTION',status:'AVAILABLE'
    }}
  }));
  const row=worldState.economy.BGD.industrialRuntime.finishedGoodsLedger.find(x=>x.transactionId==='FINISHED-OWNER-OPERATOR-1');
  assert.ok(row);
  assert.equal(row.companyId,'PROCESS_OPERATOR_CO');
  assert.equal(row.ownerCompanyId,'FACTORY_OWNER_CO');
  assert.equal(row.operatorCompanyId,'PROCESS_OPERATOR_CO');
  assert.equal(row.ownerAttributionStatus,'EXPLICIT_ASSET_OWNER');
});
test('export settlement blocks unknown and multiple batch owners instead of guessing a company',async()=>{
  const {context,worldState}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const beforeTreasury=worldState.finance.BGD.available;
  const beforeCompanies=JSON.stringify(worldState.economy.BGD.companyAccounts||{});
  const send=(payload)=>context.dispatchEvent(new CustomEventMock('OMEGA_TRADE_SETTLEMENT_COMPLETED',{detail:{payload}}));

  send({
    settlementId:'EXPORT-UNKNOWN-OWNER',sellerCountryId:'BGD',resourceId:'iron_ore',
    totalValue:200,quantity:20,sourceBatchIds:['UNKNOWN-BATCH'],
    batchTransfers:[{sourceBatchId:'UNKNOWN-BATCH',resourceId:'iron_ore',quantity:20,ownerCompanyId:null}]
  });
  assert.equal(worldState.finance.BGD.available,beforeTreasury,'unknown batch ownership must not draw public Treasury');
  assert.equal(JSON.stringify(worldState.economy.BGD.companyAccounts||{}),beforeCompanies,
    'unknown batch ownership must not create a company receipt');
  let blocked=worldState.economy.BGD.industrialRuntime.tradeSettlementOwnershipFailures;
  assert.equal(blocked.at(-1).settlementId,'EXPORT-UNKNOWN-OWNER');
  assert.equal(blocked.at(-1).reason,'EXPORT_BATCH_OWNER_UNOBSERVED');

  send({
    settlementId:'EXPORT-MULTIPLE-OWNERS',sellerCountryId:'BGD',resourceId:'iron_ore',
    totalValue:300,quantity:30,sourceBatchIds:['OWNER-A-BATCH','OWNER-B-BATCH'],
    batchTransfers:[
      {sourceBatchId:'OWNER-A-BATCH',resourceId:'iron_ore',quantity:15,ownerCompanyId:'OWNER_A'},
      {sourceBatchId:'OWNER-B-BATCH',resourceId:'iron_ore',quantity:15,ownerCompanyId:'OWNER_B'}
    ]
  });
  assert.equal(worldState.finance.BGD.available,beforeTreasury,'multi-owner export must not be credited to an arbitrary company');
  assert.equal(JSON.stringify(worldState.economy.BGD.companyAccounts||{}),beforeCompanies);
  blocked=worldState.economy.BGD.industrialRuntime.tradeSettlementOwnershipFailures;
  assert.equal(blocked.at(-1).settlementId,'EXPORT-MULTIPLE-OWNERS');
  assert.equal(blocked.at(-1).reason,'EXPORT_MULTIPLE_BATCH_OWNERS_REQUIRE_ALLOCATION');
});
test('domestic factory input transfer does not infer a seller from the mine operator when batch owner is unknown',async()=>{
  const {context,worldState}=createContext();
  delete worldState.resource.BGD.batches[0].ownerCompanyId;
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  await context.OmegaResourceEconomy.runTurn();

  const saleRow=worldState.trade.BGD.domesticSales.find(row=>row.sale&&row.sale.resourceId==='iron_ore');
  assert.ok(saleRow,'the physical factory-input movement must still be recorded');
  assert.equal(saleRow.sale.status,'PHYSICAL_TRANSFER_COMPLETED');
  assert.equal(saleRow.sale.paymentStatus,'UNOBSERVED_OWNER_ALLOCATION');
  assert.equal(saleRow.sale.ownerAllocationStatus,'UNRESOLVED');
  assert.equal(worldState.economy.BGD.companyAccounts.MINER_CO,undefined,
    'mine operator is not automatically the legal owner or seller of an unowned batch');
  assert.equal(worldState.economy.BGD.companyAccounts.PROCESS_OPERATOR_CO,undefined,
    'buyer-company cash must not be debited when the supplier payee is unknown');
});
test('resource economy v2 completes mine-backed processing, domestic settlement and treasury receipt flow', async()=>{
  const {context,worldState}=createContext();
  // Run the real domestic-sale path with canonical private owner/operator identities.
  worldState.resource.BGD.batches[0].ownerCompanyId='NOVA_CONSUMER_INDUSTRIES';
  const privateFactory=worldState.economy.BGD.productionAssets[0];
  privateFactory.ownerType='PRIVATE_ENTERPRISE';
  privateFactory.ownerCompanyId='ATLAS_TECHNOLOGY_CORPORATION';
  privateFactory.operatorType='PRIVATE_COMPANY_OPERATOR';
  privateFactory.operatorCompanyId='MERIDIAN_ENGINEERING_GROUP';
  privateFactory.companyId='MERIDIAN_ENGINEERING_GROUP';
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  await context.OmegaResourceEconomy.runTurn();

  assert.equal(worldState.resource.BGD.inventory.iron_ore,50);
  assert.equal(worldState.resource.BGD.inventory.iron_intermediate,40);

  const fiscal=worldState.finance.BGD.resourceFiscal;
  assert.equal(fiscal.thisTurn.total,15,JSON.stringify(fiscal));
  assert.equal(fiscal.thisTurn.corporateTax,0,'corporate income tax is assessed on net profit at company period close, not gross mineral receipts');
  assert.equal(worldState.finance.BGD.available,1015);
  assert.equal(worldState.finance.BGD.resourceBudgetContribution,15);
  assert.equal(worldState.finance.BGD.resourceBudgetContributionThisTurn,15);

  const accounts=worldState.economy.BGD.companyAccounts;
  assert.equal(accounts.NOVA_CONSUMER_INDUSTRIES.runtimeNetCashFlow,415,
    'domestic sale revenue must credit the private legal owner of the consumed batch');
  assert.equal(accounts.MERIDIAN_ENGINEERING_GROUP.runtimeNetCashFlow,-500,
    'factory input/processing cash flow must be attributed to the explicit private operator');
  assert.equal(accounts.ATLAS_TECHNOLOGY_CORPORATION,undefined,
    'factory ownership must not receive operating expenses when a different operator is recorded');
  assert.equal(accounts.LEGACY_COMPANY_ATTRIBUTION,undefined,
    'legacy companyId must not override an explicit operator identity');
  assert.equal(worldState.trade.BGD.domesticSales[0].sale.supplierAllocations.NOVA_CONSUMER_INDUSTRIES,50,
    'settled domestic sale must retain the exact private-owner revenue allocation');
  const ownedOutputBatch=worldState.resource.BGD.batches.find(x=>x.resourceId==='iron_intermediate');
  assert.equal(ownedOutputBatch?.ownerCompanyId,'ATLAS_TECHNOLOGY_CORPORATION',
    'finished-goods export ownership must follow the asset owner rather than the factory operator');
  assert.equal(ownedOutputBatch?.operatorCompanyId,'MERIDIAN_ENGINEERING_GROUP',
    'the operator remains distinct from the legal finished-goods owner');

  assert.equal(worldState.trade.BGD.domesticSales.length,1);
  assert.equal(worldState.trade.BGD.domesticSales[0].sale.status,'SETTLED');
  assert.ok(worldState.trade.BGD.offerBook.length>=2);
  assert.ok(worldState.trade.BGD.offerBook.every(x=>x.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER'));
  assert.ok(worldState.trade.BGD.offerBook.some(x=>x.resourceId==='iron_intermediate'&&x.quantity>0&&x.priceAuthority),
    'finished goods with no observed quote must use an explicitly simulated market offer price');

  assert.equal(worldState.resource.BGD.warehouse.availableByResource.iron_ore,50);
  assert.equal(worldState.resource.BGD.warehouse.availableByResource.iron_intermediate||0,0);
  assert.equal(worldState.resource.BGD.processedWarehouse.availableByResource.iron_intermediate,40);
  const inputBatch=worldState.resource.BGD.batches.find(x=>x.batchId==='MINE-BATCH-1');
  assert.equal(inputBatch.remainingQuantity,50);
  const outputBatch=worldState.resource.BGD.batches.find(x=>x.resourceId==='iron_intermediate');
  assert.ok(outputBatch);
  assert.equal(outputBatch.quantity,40);
  assert.equal(outputBatch.warehouseId,'WH-BGD-PROCESSED');
  assert.equal(outputBatch.purity,0.62);
  assert.equal(outputBatch.qualityState.purityStatus,'INHERITED_FROM_INPUT');
  assert.deepEqual([...outputBatch.sourceBatchIds],['MINE-BATCH-1']);

  const dashboard=context.OmegaResourceEconomy.getCountryDashboard('BGD');
  assert.equal(dashboard.health.warehouseAuthoritative,true);
  assert.equal(dashboard.treasury.fiscalThisTurn.total,15);
  assert.equal(dashboard.mines.total,1);

  assert.equal(typeof context.CountryIOS.renderChapter5_Resources,'function',
    'the existing Resource Ministry UI entrypoint must remain registered');
  assert.equal(dashboard.mines.total,1);
  assert.equal(dashboard.treasury.fiscalThisTurn.total,15,
    'the runtime dashboard must expose the committed fiscal receipt independently of UI rendering');
});

test('factory input availability event is persisted as an economy runtime event without creating a duplicate batch', async()=>{
  const {context,worldState,events}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  await context.OmegaResourceEconomy.runTurn();

  const beforeCount=worldState.resource.BGD.batches.length;
  context.dispatchEvent(new CustomEventMock('OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',{
    detail:{
      eventType:'OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE',
      countryId:'BGD',
      payload:{
        countryId:'BGD',extractionId:'EXT-1',batch:{batchId:'MINE-BATCH-1'},
        resourceId:'iron_ore',quantity:25,purity:0.62,gradePercent:62,warehouseId:'WH-BGD-RAW',
        simulationTurn:1,sourceAuthority:'RESOURCE_JSON'
      }
    }
  }));

  const runtime=worldState.economy.BGD.industrialRuntime;
  assert.ok(Array.isArray(runtime.factoryInputEvents));
  assert.equal(runtime.factoryInputEvents.at(-1).batchId,'MINE-BATCH-1');
  assert.equal(runtime.factoryInputEvents.at(-1).purity,0.62);
  assert.equal(worldState.resource.BGD.batches.length,beforeCount);
  assert.deepEqual(runtime.factoryInputEvents.at(-1).candidateFactoryIds,['PROC_1']);
  assert.equal(runtime.factoryInputEvents.at(-1).dispatchStatus,'PENDING_RAW_WAREHOUSE_RECEIPT');
  assert.equal(runtime.factoryInputEvents.at(-1).movementStatus,'AWAITING_CORE_NETWORK_DISPATCH');
  assert.equal(runtime.factoryInputEvents.at(-1).movementAuthority,'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1');
  assert.equal(runtime.factoryInputEvents.at(-1).logisticsPlans.length,0,
    'extraction availability must not create a second pre-warehouse shipment plan');
  assert.ok(events.listeners.has('OMEGA_RESOURCE_FACTORY_INPUT_AVAILABLE'));

  const handlerStart=code.indexOf('function factoryInputEventHandler(cmd,ctx){');
  const handlerEnd=code.indexOf('  function economyPublishHandler(cmd,ctx){',handlerStart);
  assert.ok(handlerStart>=0&&handlerEnd>handlerStart,'the factory input event handler must exist');
  const handler=code.slice(handlerStart,handlerEnd);
  assert.match(handler,/stateTransaction\.peek\('economy\.industrialRuntime'\)/,
    'factory input availability must read the current runtime without cloning the full subtree');
  assert.doesNotMatch(handler,/clone\(econ\.industrialRuntime/,
    'one source batch must not deep-clone production, settlement and finished-goods ledgers');
  assert.match(handler,/set\('economy\.industrialRuntime\.factoryInputEvents'/,
    'the factory input event ledger must be staged as a targeted transaction write');
  assert.doesNotMatch(handler,/set\('economy\.industrialRuntime',runtime\)/,
    'factory input events must not replace the entire industrial runtime');
});

test('inventory consumption reads the read-only industrial network without a full deep clone',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function consumeHandler(cmd,ctx){');
  const end=source.indexOf('\n  function ',start+40);
  assert.ok(start>=0&&end>start,'the authoritative inventory consumption handler must exist');
  const handler=source.slice(start,end);
  assert.match(handler,/networkBefore=ctx\.stateTransaction\.peek\('resource\.industrialNetwork'\)\|\|\{\}/,
    'inventory consumption only reads the network and must use the zero-copy transaction peek');
  assert.doesNotMatch(handler,/stateTransaction\.get\('resource\.industrialNetwork'\)/,
    'inventory consumption must not deep-clone the complete logistics network per resource debit');
});

test('national demand batch consumption writes each resource ledger and event once in one idempotent command',()=>{
  const {context,worldState,events}=createContext();
  const resource=worldState.resource.BGD;
  resource.inventory['copper.ore']=30;
  resource.inventory.gold=2;
  resource.batches.push({
    batchId:'MINE-BATCH-COPPER',resourceId:'copper.ore',materialIdentity:'copper.ore',
    quantity:40,remainingQuantity:40,unit:'TONNES',createdTurn:1,stage:'RAW',
    ownerCountryCode:'BGD',ownerCompanyId:'COPPER_MINER',qualityState:{purity:0.7}
  });
  resource.inventoryLots={
    'MINE-BATCH-COPPER':{batchId:'MINE-BATCH-COPPER',resourceId:'copper.ore',
      remainingQuantity:40,status:'AVAILABLE',ownerCompanyId:'COPPER_MINER'}
  };
  resource.warehouse.availableByResource['copper.ore']=40;
  resource.warehouse.storedBatchIds.push('MINE-BATCH-COPPER');
  resource.inventoryLedger=Array.isArray(resource.inventoryLedger)?resource.inventoryLedger:[];
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const batchesReference=resource.batches;
  const lotsReference=resource.inventoryLots;
  const ledgerReference=resource.inventoryLedger;
  const emitted=[];
  events.addEventListener('OMEGA_RESOURCE_INVENTORY_CHANGED',event=>emitted.push(event.detail));
  const mesh=context.Omega.MinistryInteroperability;
  const payload={reason:'NATIONAL_DEMAND',transactionId:'NAT-CONSUME-BATCH-1',
    correlationId:'NAT-CONSUME-BATCH-1',consumptions:[
      {resourceId:'iron_ore',quantity:20,reason:'NATIONAL_DEMAND',
        transactionId:'NAT-CONSUME-IRON',correlationId:'NAT-CONSUME-IRON'},
      {resourceId:'copper.ore',quantity:15,reason:'NATIONAL_DEMAND',
        transactionId:'NAT-CONSUME-COPPER',correlationId:'NAT-CONSUME-COPPER'},
      {resourceId:'gold',quantity:5,reason:'NATIONAL_DEMAND',
        transactionId:'NAT-CONSUME-GOLD',correlationId:'NAT-CONSUME-GOLD'}
    ]};
  const saved=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH','BGD',
    payload,{commandId:'NATIONAL-DEMAND-BATCH-UNIT-1',turn:1});
  assert.equal(saved.status,'APPLIED',JSON.stringify(saved));
  assert.equal(saved.result.acceptedCount,2);
  assert.equal(saved.result.rejectedCount,1);
  assert.equal(Array.from(saved.result.items,row=>row.accepted).join(','),'true,true,false');
  assert.equal(saved.result.items[2].reason,'RESOURCE_INVENTORY_INSUFFICIENT');

  assert.equal(resource.inventory.iron_ore,80);
  assert.equal(resource.inventory['copper.ore'],15,
    'dot-containing resource identities remain literal inventory keys');
  assert.equal(Object.prototype.hasOwnProperty.call(resource.inventory,'copper'),false,
    'dotted resource identity must not be interpreted as a nested inventory path');
  assert.equal(resource.inventory.gold,2);
  assert.equal(resource.batches.find(row=>row.batchId==='MINE-BATCH-1').remainingQuantity,80);
  assert.equal(resource.batches.find(row=>row.batchId==='MINE-BATCH-COPPER').remainingQuantity,25);
  assert.equal(resource.inventoryLots['MINE-BATCH-COPPER'].remainingQuantity,25);
  assert.equal(resource.inventoryLots['MINE-BATCH-COPPER'].status,'PARTIALLY_CONSUMED');
  assert.equal(resource.batches,batchesReference,
    'consumption must update only changed batch rows without replacing the growing batch ledger');
  assert.equal(resource.inventoryLots,lotsReference,
    'consumption must update only changed lot records without copying the full lot map');
  assert.equal(resource.inventoryLedger,ledgerReference,
    'appending below the ledger cap must not clone and replace the retained ledger');
  assert.equal(resource.warehouse.availableByResource.iron_ore,80);
  assert.equal(resource.warehouse.availableByResource['copper.ore'],25);
  assert.equal(resource.inventoryLedger.filter(row=>row.type==='INVENTORY_CONSUMED').length,2);
  assert.equal(Array.from(resource.inventoryLedger.filter(row=>row.type==='INVENTORY_CONSUMED'),
    row=>row.resourceId).sort().join(','),'copper.ore,iron_ore');
  assert.equal(emitted.length,2,'only committed resource debits emit inventory change events');
  assert.equal(emitted.map(row=>row.payload.payload.resourceId).sort().join(','),'copper.ore,iron_ore');

  const snapshot=JSON.stringify({
    inventory:resource.inventory,batches:resource.batches,lots:resource.inventoryLots,
    warehouse:resource.warehouse,ledger:resource.inventoryLedger
  });
  const replay=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_CONSUME_INVENTORY_BATCH','BGD',
    payload,{commandId:'NATIONAL-DEMAND-BATCH-UNIT-1',turn:1});
  assert.equal(replay.status,'APPLIED');
  assert.equal(replay.idempotentReplay,true);
  assert.equal(JSON.stringify({
    inventory:resource.inventory,batches:resource.batches,lots:resource.inventoryLots,
    warehouse:resource.warehouse,ledger:resource.inventoryLedger
  }),snapshot,'same batch command must not duplicate inventory debits or ledger writes');
  assert.equal(emitted.length,2,'idempotent replay must not emit duplicate inventory events');
});


test('legacy resource checkpoint migration preserves the current day without historical backfill',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function resourcePhaseBaselineTurn(');
  const end=source.indexOf('function industrialPhasePeriodIdentity(',start);
  assert.ok(start>=0&&end>start,'the resource checkpoint baseline helper must exist');
  const helper=source.slice(start,end);
  const numeric=value=>value===undefined||value===null||value===''?null:
    (Number.isFinite(Number(value))?Number(value):null);
  function baseline(resource,targetTurn,session){
    const context={bucket:()=>resource,num:numeric};
    return vm.runInNewContext(helper+';resourcePhaseBaselineTurn("BGD",'+
      String(targetTurn)+','+JSON.stringify(session||{})+')',context);
  }
  assert.equal(baseline({},12,{}),11,
    'a legacy save with no extraction evidence must process the current turn, not mark it complete');
  assert.equal(baseline({},1,{}),0,
    'the first game day must remain eligible after a legacy-save migration');
  assert.equal(baseline({mineProductionLedger:[{turn:7,quantity:20}]},12,{}),7,
    'known extraction history must remain the no-backfill boundary');
  assert.equal(baseline({mineOutputs:{M1:{turn:9,status:'BLOCKED',blockReason:'NO_RESERVE'}}},12,{}),9,
    'known blocked extraction attempts must remain the no-backfill boundary');
  assert.equal(baseline({},12,{createdTurn:12}),12,
    'a session created on the current turn must retain its existing baseline semantics');
});

test('national demand consumption indexes resource batches during the existing logistics scan',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const mapsStart=source.indexOf('function consumptionLedgerMaps(');
  const mapsEnd=source.indexOf('function applyMineWarehouseConsumption(',mapsStart);
  assert.ok(mapsStart>=0&&mapsEnd>mapsStart,'the shared logistics mapping function must exist');
  const maps=source.slice(mapsStart,mapsEnd);
  assert.match(maps,/includeBatchIndex===true/,
    'the extra resource index must be opt-in so individual debits do not pay for it');
  assert.match(maps,/sourceBatches\.forEach\(function\(batch,batchIndex\)/,
    'resource positions must be recorded in the existing source-batch pass');
  assert.match(maps,/batchIndicesByResource\[resourceId\]\.push\(position\)/,
    'the existing pass must retain every matching batch position in source order');
  assert.equal((maps.match(/sourceBatches\.forEach\(/g)||[]).length,2,
    'only one scan is defined per mutually exclusive indexed/fallback path');

  const handlerStart=source.indexOf('function consumeInventoryBatchHandler(cmd,ctx){');
  const handlerEnd=source.indexOf('function applyProductionHandler(cmd,ctx){',handlerStart);
  assert.ok(handlerStart>=0&&handlerEnd>handlerStart,'the authoritative batch consumer must exist');
  const handler=source.slice(handlerStart,handlerEnd);
  assert.match(handler,/consumptionLedgerMaps\(networkBefore,c,sourceBatches,\{includeBatchIndex:true\}\)/,
    'national demand must request the combined index from its logistics pass');
  assert.match(handler,/maps\.batchIndicesByResource&&maps\.batchIndicesByResource\[normalizedRid\]/,
    'resource consumption must use the combined index');
  assert.doesNotMatch(handler,/sourceBatches\.forEach\(/,
    'the batch consumer must not rescan the complete source ledger after logistics mapping');
});

test('daily inventory reconciliation keeps read-only industrial state zero-copy and indexes legacy batch IDs once',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function reconcileHandler(cmd,ctx){');
  const end=source.indexOf('\n  function ',start+40);
  assert.ok(start>=0&&end>start,'the authoritative inventory reconciliation handler must exist');
  const handler=source.slice(start,end);
  assert.match(handler,/network=ctx\.stateTransaction\.peek\('resource\.industrialNetwork'\)\|\|\{\}/,
    'the industrial network is read-only in this handler and must use the zero-copy peek path');
  assert.doesNotMatch(handler,/clone\(ctx\.stateTransaction\.peek\('resource\.industrialNetwork'\)/,
    'daily reconciliation must not deep-clone shipment, route and production history it only reads');
  assert.match(handler,/batchIds=new Set\(bs\.map\(/,
    'existing batch identities must be indexed once before legacy inventory reconciliation');
  assert.doesNotMatch(handler,/bs\.some\(/,
    'legacy opening batch identity checks must not rescan the entire batch ledger per resource');
  assert.match(handler,/bs\.push\(legacyBatch\);batchIds\.add\(legacyBatchId\)/,
    'new legacy batches must enter the identity index immediately to preserve collision checks');
});

test('mine logistics reconciliation reuses persistent site-flow and shipment indexes',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('var activeMineShipmentStatuses=new Set([');
  const end=source.indexOf('for(var [batchId,quantity] of ledgerByBatch)',start);
  assert.ok(start>=0&&end>start,'the mine logistics reconciliation index scope must exist');
  const helper=source.slice(start,end);
  assert.match(helper,/logisticsIndexForCountry\(countryId,industrialNetwork\)/,
    'daily reconciliation must reuse the industrial network structural index');
  assert.match(helper,/siteFlowPositionsByBatchId=logisticsIndex&&logisticsIndex\.siteFlowPositionsByBatchId/,
    'site-flow batch positions must come from the persistent index');
  assert.match(helper,/shipmentPositionsByBatchId=logisticsIndex&&logisticsIndex\.shipmentPositionsByBatchId/,
    'shipment batch positions must come from the persistent index');
  assert.match(helper,/indexedPositions\(siteFlowPositionsByBatchId,batchId\)/,
    'the authoritative first site flow must be resolved through indexed positions');
  assert.match(helper,/indexedPositions\(shipmentPositionsByBatchId,batchId\)/,
    'active mine-haul validation must inspect only that batch’s indexed shipments');
  const indexedBranch=helper.slice(helper.indexOf('if(logisticsIndex){'),helper.indexOf('}else{',helper.indexOf('if(logisticsIndex){')));
  assert.ok(indexedBranch.length>0,'an indexed logistics path must be present');
  assert.doesNotMatch(indexedBranch,/siteFlows\.find\(|shipments\.some\(/,
    'the normal indexed path must not fall back to full ledger scans');
});

test('legacy opening inventory reconciliation creates a warehouse-backed unobserved batch', async()=>{
  const {context,worldState}=createContext();
  worldState.resource.BGD.inventory.copper=25;
  delete worldState.resource.BGD.warehouse.availableByResource.copper;
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const reconResult=context.OmegaResourceEconomy.reconcileCountry('BGD');
  assert.equal(reconResult.status,'APPLIED');

  const legacy=worldState.resource.BGD.batches.find(x=>x.batchId==='LEGACY_OPENING_BGD_COPPER');
  assert.ok(legacy);
  assert.equal(legacy.remainingQuantity,25);
  assert.equal(legacy.purity,null);
  assert.equal(legacy.qualityState.purityStatus,'UNOBSERVED');
  assert.equal(worldState.resource.BGD.warehouse.availableByResource.copper,25);
  assert.ok(worldState.resource.BGD.warehouse.storedBatchIds.includes(legacy.batchId));
});

test('normalized legacy inventory keys reconcile against canonical batch IDs without duplicate stock',()=>{
  const {context,worldState}=createContext();
  const resource=worldState.resource.BGD;
  resource.inventory={coal_concentrate:100};
  resource.batches=[{
    batchId:'OUTPUT-COAL-CONCENTRATE-NORMALIZED-RECON',
    resourceId:'COAL_CONCENTRATE',materialIdentity:'COAL_CONCENTRATE',
    quantity:20,remainingQuantity:20,unit:'TONNES',stage:'FINISHED',status:'AVAILABLE',
    countryId:'BGD',sourceCountryId:'BGD',originCountryId:'BGD',ownerCountryCode:'BGD',
    destinationCountryId:'BGD',sourceBatchIds:[],createdTurn:1
  }];
  resource.inventoryLots={
    'OUTPUT-COAL-CONCENTRATE-NORMALIZED-RECON':{
      batchId:'OUTPUT-COAL-CONCENTRATE-NORMALIZED-RECON',resourceId:'COAL_CONCENTRATE',
      quantity:20,remainingQuantity:20,unit:'TONNES',stage:'FINISHED',countryId:'BGD',status:'AVAILABLE'
    }
  };
  resource.warehouse={
    warehouseId:'WH-BGD-RAW',countryId:'BGD',type:'SOVEREIGN_RAW_MATERIAL_WAREHOUSE',
    locationNodeKey:'WAREHOUSE:BGD:RAW',status:'OPERATIONAL',
    availableByResource:{},storedBatchIds:[],receipts:[]
  };
  resource.processedWarehouse={
    warehouseId:'WH-BGD-PROCESSED',countryId:'BGD',type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',
    locationNodeKey:'WAREHOUSE:BGD:PROCESSED',status:'OPERATIONAL',
    availableByResource:{COAL_CONCENTRATE:20},storedBatchIds:['OUTPUT-COAL-CONCENTRATE-NORMALIZED-RECON'],receipts:[]
  };
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const result=context.OmegaResourceEconomy.reconcileCountry('BGD');
  assert.equal(result.status,'APPLIED');
  const normalized=value=>String(value||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
  const inventoryKeys=Object.keys(resource.inventory).filter(key=>normalized(key)==='coal_concentrate');
  assert.deepEqual(inventoryKeys,['coal_concentrate'],
    'legacy inventory aliases must not be split into a second logical stock key');
  assert.equal(resource.inventory.coal_concentrate,100,
    'reconciliation must preserve the complete pre-existing aggregate stock');
  const batches=resource.batches.filter(row=>normalized(row.resourceId||row.materialIdentity)==='coal_concentrate');
  assert.equal(batches.reduce((sum,row)=>sum+Math.max(0,Number(row.remainingQuantity??row.quantity)||0),0),100,
    'the canonical finished batch and legacy opening balance must reconcile to the same aggregate');
  const warehouseQuantity=map=>Object.entries(map||{}).filter(([key])=>normalized(key)==='coal_concentrate')
    .reduce((sum,[,quantity])=>sum+Math.max(0,Number(quantity)||0),0);
  assert.equal(warehouseQuantity(resource.warehouse.availableByResource),80,
    'unallocated legacy stock must receive one raw-warehouse-backed batch');
  assert.equal(warehouseQuantity(resource.processedWarehouse.availableByResource),20,
    'the canonical finished batch must remain in the processed warehouse');
  assert.equal(resource.inventoryIntegrity.status,'HEALTHY',
    'normalized inventory, batch and warehouse ledgers must finish in a healthy state');
  const batchCount=resource.batches.length;
  context.OmegaResourceEconomy.reconcileCountry('BGD');
  assert.equal(resource.batches.length,batchCount,
    'replaying normalized reconciliation must not create another legacy top-up batch');
  assert.equal(resource.inventory.coal_concentrate,100);
});

test('factory input failure does not consume a resource that lacks the other required input', async()=>{
  const {context,worldState}=createContext();
  worldState.economy.BGD.productionAssets.push({
    id:'FACTORY_2',stage:'FACTORY',capacity:10,
    inputCoefficients:{iron_ore:1,copper:1},
    outputProfile:{finished_alloy:1},
    companyId:'FACTORY_CO'
  });
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  await context.OmegaResourceEconomy.runTurn();

  const blocked=worldState.economy.BGD.industrialRuntime.blockedFacilities.find(x=>x.facilityId==='FACTORY_2');
  assert.ok(blocked);
  assert.equal(blocked.reason,'INPUT_STOCK_UNAVAILABLE');
  assert.equal(worldState.resource.BGD.inventory.copper,undefined);
});

test('private factory output keeps legal owner separate from operating company in batches and inventory lots',()=>{
  const {context,worldState}=createContext();
  const asset=worldState.economy.BGD.productionAssets[0];
  asset.ownerType='PRIVATE_ENTERPRISE';
  asset.ownerCompanyId='AURORA_INDUSTRIAL_GROUP';
  asset.operatorCompanyId='NOVA_CONSUMER_INDUSTRIES';
  asset.companyId='NOVA_CONSUMER_INDUSTRIES';
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const result=context.OmegaResourceEconomy.executeCountryFactories('BGD');
  assert.equal(result.executed.length,1);
  const output=worldState.resource.BGD.batches.find(row=>row.resourceId==='iron_intermediate');
  assert.ok(output);
  assert.equal(output.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP','finished goods belong to the legal private owner');
  assert.equal(output.operatorCompanyId,'NOVA_CONSUMER_INDUSTRIES','the operator remains separately recorded');
  assert.equal(output.ownerAttributionStatus,'EXPLICIT_ASSET_OWNER');
  const lot=worldState.resource.BGD.inventoryLots[output.batchId];
  assert.equal(lot.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
  assert.equal(lot.operatorCompanyId,'NOVA_CONSUMER_INDUSTRIES');
  const ledger=worldState.resource.BGD.inventoryLedger.find(row=>row.type==='PRODUCTION_TRANSACTION_COMMITTED');
  assert.equal(ledger.ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
  assert.equal(ledger.operatorCompanyId,'NOVA_CONSUMER_INDUSTRIES');
  assert.equal(result.executed[0].companyId,'NOVA_CONSUMER_INDUSTRIES',
    'operating costs and production execution follow the operator');
  assert.equal(result.executed[0].ownerCompanyId,'AURORA_INDUSTRIAL_GROUP');
});

test('factory production yields between bounded batches without skipping eligible facilities',async()=>{
  const {context,worldState}=createContext();
  let yieldCount=0;
  context.navigator={userAgent:'Android',deviceMemory:2,hardwareConcurrency:2};
  context.setTimeout=callback=>{yieldCount++;return setImmediate(callback);};
  context.requestAnimationFrame=callback=>{yieldCount++;return 1;};
  for(let index=1;index<=8;index++){
    worldState.economy.BGD.productionAssets.push({
      id:'PROC_EXTRA_'+index,stage:'PROCESSING',capacity:1,
      inputCoefficients:{iron_ore:1},outputProfile:{iron_intermediate:0.8},
      companyId:'PROCESS_CO_'+index
    });
  }
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  await context.OmegaResourceEconomy.runTurn();
  const runtime=worldState.economy.BGD.industrialRuntime;
  assert.equal(runtime.productionLedger.length,9,'all nine eligible facilities must complete their production transaction');
  assert.equal(runtime.blockedFacilities.length,0,'bounded yielding must not turn eligible facilities into blocked work');
  assert.ok(yieldCount>=5,'mobile production must yield repeatedly during planning and transaction commits');
  assert.equal(worldState.resource.BGD.inventory.iron_ore,42);
  assert.ok(Math.abs(worldState.resource.BGD.inventory.iron_intermediate-46.4)<1e-9,'floating-point output should remain within numerical tolerance');
  assert.equal(worldState.resource.BGD.warehouse.availableByResource.iron_ore,42);
});

test('all modeled mine rows are not capped by the removed legacy 512-row limiter',()=>{
  const code=readFileSync('omega_resource_endowment_runtime.js','utf8');
  assert.doesNotMatch(code,/MAX_MINES/);
  assert.doesNotMatch(code,/slice\(0,\s*MAX_MINES\)/);
  assert.match(code,/OMEGA_RESOURCE_EXTRACT_TICK/);
});

test('capacity upgrade requests persist only through their economy-owned country command',()=>{
  const {context,worldState,handlers}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});

  const type='OMEGA_RESOURCE_ECON_PUBLISH_CAPACITY_UPGRADE_REQUESTS';
  const registration=handlers.get(type);
  assert.ok(registration,'economy-owned capacity request publisher must be registered');
  assert.equal(registration.owner,'economy');

  const request={requestId:'CAPACITY-OWNER-1',countryId:'BGD',resourceId:'iron_ore',
    status:'UNDER_CONSTRUCTION',projectId:'PROJECT-CAPACITY-OWNER-1'};
  const legacyRequest={requestId:'CAPACITY-OWNER-LEGACY',resourceId:'iron_ore',status:'REQUESTED'};
  const saved=context.Omega.MinistryInteroperability.dispatchCommand('economy',type,'BGD',{
    requests:[request,legacyRequest]
  },{commandId:'CAPACITY-OWNER-SAVE-1'});
  assert.equal(saved.status,'APPLIED',JSON.stringify(saved));
  assert.equal(saved.result.accepted,true,JSON.stringify(saved));
  assert.equal(JSON.stringify(worldState.economy.BGD.capacityUpgradeRequests),
    JSON.stringify([request,{...legacyRequest,countryId:'BGD'}]),
    'legacy requests without an explicit country stay scoped to their existing country bucket');

  const rejected=context.Omega.MinistryInteroperability.dispatchCommand('economy',type,'BGD',{
    requests:[{...request,countryId:'KWT'}]
  },{commandId:'CAPACITY-OWNER-CROSS-COUNTRY-1'});
  assert.equal(rejected.status,'FAILED',JSON.stringify(rejected));
  assert.equal(rejected.result.reason,'CAPACITY_UPGRADE_REQUEST_COUNTRY_MISMATCH');
  assert.equal(JSON.stringify(worldState.economy.BGD.capacityUpgradeRequests),
    JSON.stringify([request,{...legacyRequest,countryId:'BGD'}]),
    'a foreign-country capacity request must never overwrite the BGD economy bucket');
});


test('resource economy resolves Bangladesh ISO2 aliases into the ISO3 BGD state bucket',()=>{
  const {context,worldState}=createContext();
  const registry={
    resolveCountry(value){
      const raw=value&&typeof value==='object'
        ?(value.iso3||value.iso3Code||value.countryCode||value.countryId||value.id||value.name)
        :String(value||'').trim().toUpperCase();
      if(['BD','BGD','BANGLADESH'].includes(String(raw).toUpperCase()))
        return{id:'BD',canonicalId:'BD',countryCode:'BD',raw:{countryCode:'BD',iso2:'BD'}};
      return{id:String(raw).toUpperCase(),raw:{countryCode:String(raw).toUpperCase()}};
    },
    list(){return[{id:'BD',countryCode:'BD',iso3:'BGD'}];}
  };
  context.OmegaCanonicalIdentityRegistry=registry;
  context.Omega.CanonicalIdentity=registry;
  context.ResourceMinistryEngine={
    normalizeCountryCode(value){
      const raw=String(value??'').trim().toUpperCase();
      if(raw==='BD'||raw==='BANGLADESH')return'BGD';
      return raw;
    }
  };
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});

  const dashboard=context.OmegaResourceEconomy.getCountryDashboard('BD');
  assert.equal(dashboard.countryId,'BGD');
  assert.equal(dashboard.mines.total,1);
  assert.equal(dashboard.inventory.actual.iron_ore,100);
  assert.equal(worldState.resource.BD,undefined,
    'an ISO2 display alias must not create a duplicate resource state bucket');
  assert.equal(context.OmegaResourceEconomy.diagnostics().countryCount,1);
});


test('resource company-flow writer preserves firm journal v2 and leaves unmapped rows unavailable',async()=>{
  const {context,worldState}=createContext();
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});
  const companyId='PHASE5_RESOURCE_FLOW_COMPANY';
  worldState.economy.BGD.companyAccounts={
    [companyId]:{
      companyId,openingCashStatus:'UNKNOWN',runtimeNetCashFlow:0,grossRevenue:0,paymentsReceived:0,
      paymentsMade:0,taxPaid:0,workerIncomePaid:0,transportPaid:0,supplierRevenue:0,lastTurn:1,
      cashFlowJournalVersion:2,cashFlowJournalStartedAtTurn:1,cashFlowEntries:[{
        entryId:'FIRM-JOURNAL-V2-EXISTING',companyId,amount:20,direction:'CREDIT',
        category:'PRIVATE_COMPANY_EXPORT_SALE',currency:'USD',sourceId:'FIRM-TRADE-SETTLEMENT',
        turn:1,status:'POSTED',
        sectorJournalV1:{schemaVersion:1,status:'POSTED',sectorId:'firm',
          sourceTransactionId:'FIRM-JOURNAL-V2-EXISTING',debitTotalMinor:2000,creditTotalMinor:2000}
      }]
    }
  };
  const result=context.Omega.MinistryInteroperability.dispatchCommand(
    'economy','OMEGA_RESOURCE_ECON_COMPANY_FLOW','BGD',{
      companyId,amount:7.25,direction:'DEBIT',category:'WORKER_INCOME',
      settlementId:'PHASE5-UNMAPPED-RESOURCE-COMPANY-FLOW',
      idempotencyKey:'PHASE5-RESOURCE-COMPANY-FLOW-V2-1',currency:'USD'
    }
  );
  assert.equal(result.status,'APPLIED',JSON.stringify(result));
  const account=worldState.economy.BGD.companyAccounts[companyId];
  assert.equal(account.cashFlowJournalVersion,2,'resource flow must never downgrade the newer firm journal version');
  assert.equal(account.cashFlowEntries[0].sectorJournalV1.status,'POSTED',
    'the prior source-backed firm journal is not overwritten');
  const added=account.cashFlowEntries.find(row=>row.entryId==='PHASE5-RESOURCE-COMPANY-FLOW-V2-1');
  assert.ok(added);
  assert.equal(added.sectorJournalV1.status,'UNAVAILABLE');
  assert.equal(added.sectorJournalV1.reason,'RESOURCE_ECONOMY_COMPANY_FLOW_CATEGORY_NOT_MAPPED');
  assert.equal(added.sectorJournalV1.sourceAuthority,'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2');
  assert.equal(added.sectorJournalV1.countryId,'BGD');
  assert.equal(added.sectorJournalV1.companyId,companyId);
  assert.equal(added.sectorJournalV1.currency,'USD');
  assert.equal(account.runtimeNetCashFlow,-7.25);
  assert.equal(account.paymentsMade,7.25);
});


test('storage write-off and mine-haul transport loss commit physical balances and canonical loss events once',async()=>{
  const {context,worldState}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const api=context.Omega.ResourceEconomy,resource=worldState.resource.BGD;
  resource.inventoryLots={
    'MINE-BATCH-1':{batchId:'MINE-BATCH-1',resourceId:'iron_ore',quantity:100,remainingQuantity:100,
      unit:'TONNES',createdTurn:1,status:'AVAILABLE'}
  };
  resource.industrialNetwork={shipments:[],deliveries:[],siteFlowLedger:[]};
  const opening=api.captureStockFlowPeriod('BGD');
  assert.equal(opening.status,'APPLIED');
  assert.equal(opening.result.status,'CAPTURED');

  const beforeStorage=resource.inventory.iron_ore;
  const writeOff=api.writeOffInventory('BGD',{eventId:'STORAGE-WRITEOFF-1',resourceId:'iron_ore',
    quantity:7,unit:'TONNES',reason:'WAREHOUSE_DAMAGE'});
  assert.equal(writeOff.status,'APPLIED',JSON.stringify(writeOff));
  assert.equal(writeOff.result.accepted,true);
  assert.equal(resource.inventory.iron_ore,beforeStorage-7);
  assert.equal(resource.warehouse.availableByResource.iron_ore,93);
  assert.equal(resource.batches[0].remainingQuantity,93);
  assert.equal(resource.inventoryLedger.at(-1).type,'STORAGE_LOSS_COMMITTED');
  assert.equal(resource.stockLossLedger.length,1);
  const measuredStorage=api.processStorageDeterioration('BGD',{policy:STORAGE_POLICY,knownResourceIds:['iron_ore']});
  assert.equal(measuredStorage.status,'APPLIED',JSON.stringify(measuredStorage));
  assert.equal(measuredStorage.result.accepted,true);
  assert.equal(measuredStorage.result.measured,1);
  assert.equal(measuredStorage.result.measuredZero,1);
  assert.equal(resource.storageDeteriorationLedger.length,1);
  const afterMeasurement=JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    warehouse:resource.warehouse,lots:resource.inventoryLots,observations:resource.storageDeteriorationLedger});
  const replayMeasurement=api.processStorageDeterioration('BGD',{policy:STORAGE_POLICY,knownResourceIds:['iron_ore']});
  assert.equal(replayMeasurement.status,'APPLIED');
  assert.equal(JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    warehouse:resource.warehouse,lots:resource.inventoryLots,observations:resource.storageDeteriorationLedger}),afterMeasurement,
    'storage deterioration must be idempotent within a game turn');
  const afterStorage=JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    warehouse:resource.warehouse,losses:resource.stockLossLedger});
  const replayWriteOff=api.writeOffInventory('BGD',{eventId:'STORAGE-WRITEOFF-1',resourceId:'iron_ore',
    quantity:7,unit:'TONNES',reason:'WAREHOUSE_DAMAGE'});
  assert.equal(replayWriteOff.status,'APPLIED');
  assert.equal(JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    warehouse:resource.warehouse,losses:resource.stockLossLedger}),afterStorage,
    'same write-off event must not debit stock or append another loss');

  // Dispatch 20 of the remaining 93 tonnes from the 73-tonne warehouse remainder + 20 held cargo.
  resource.industrialNetwork={
    shipments:[{shipmentId:'MINE-HAUL-LOSS-1',shipmentType:'MINE_TO_WAREHOUSE',countryId:'BGD',
      siteId:'MINE_1',resourceId:'iron_ore',batchId:'MINE-BATCH-1',quantity:20,dispatchedQuantity:20,
      lostQuantity:0,lossEvents:[],unit:'TONNES',status:'IN_TRANSIT',createdTurn:0}],
    deliveries:[],
    siteFlowLedger:[{batchId:'MINE-BATCH-1',siteId:'MINE_1',resourceId:'iron_ore',
      mineHeldQuantity:20,mineWarehouseReceivedQuantity:73,mineLogisticsStockDebited:true,
      mineLogisticsRouteId:'ROUTE-1'}]
  };
  // The shipment source was debited from sovereign warehouse stock at dispatch.
  resource.inventory.iron_ore-=20;
  resource.warehouse.availableByResource.iron_ore-=20;
  const transportLoss=api.recordShipmentLoss('BGD',{eventId:'MINE-HAUL-LOSS-EVENT-1',
    shipmentId:'MINE-HAUL-LOSS-1',resourceId:'iron_ore',quantity:3,unit:'TONNES',reason:'CONFIRMED_CARGO_DAMAGE'});
  assert.equal(transportLoss.status,'APPLIED',JSON.stringify(transportLoss));
  assert.equal(transportLoss.result.accepted,true);
  assert.equal(resource.industrialNetwork.shipments[0].quantity,17);
  assert.equal(resource.industrialNetwork.shipments[0].lostQuantity,3);
  assert.equal(resource.industrialNetwork.shipments[0].lossMeasurementComplete,false,
    'a partial mine-haul loss is not a terminal cargo receipt');
  assert.equal(resource.industrialNetwork.siteFlowLedger[0].mineHeldQuantity,17);
  assert.equal(resource.batches[0].remainingQuantity,90);
  assert.equal(resource.inventoryLots['MINE-BATCH-1'].remainingQuantity,90);
  assert.equal(resource.stockLossLedger.length,2);
  const afterTransport=JSON.stringify({shipment:resource.industrialNetwork.shipments[0],
    flow:resource.industrialNetwork.siteFlowLedger[0],batches:resource.batches,
    lots:resource.inventoryLots,losses:resource.stockLossLedger});
  const replayTransport=api.recordShipmentLoss('BGD',{eventId:'MINE-HAUL-LOSS-EVENT-1',
    shipmentId:'MINE-HAUL-LOSS-1',resourceId:'iron_ore',quantity:3,unit:'TONNES',reason:'CONFIRMED_CARGO_DAMAGE'});
  assert.equal(replayTransport.status,'APPLIED');
  assert.equal(JSON.stringify({shipment:resource.industrialNetwork.shipments[0],
    flow:resource.industrialNetwork.siteFlowLedger[0],batches:resource.batches,
    lots:resource.inventoryLots,losses:resource.stockLossLedger}),afterTransport,
    'same shipment loss event must not reduce cargo twice');

  for(const source of ['STORAGE','TRANSPORT','PRODUCTION']){
    const result=api.attestStockLossCoverage('BGD',source);
    assert.equal(result.status,'APPLIED',JSON.stringify(result));
    assert.equal(result.result.coverageStatus,'COMPLETE',JSON.stringify(result.result));
  }
  const period=resource.stockFlowPeriods.find(row=>row.periodId==='GAME_TURN_1');
  assert.equal(period.lossCoverageStatus,'COMPLETE');
  assert.equal(period.lossCoverageBySource.STORAGE.lossEventsObserved,1);
  assert.equal(period.lossCoverageBySource.TRANSPORT.lossEventsObserved,1);
  assert.equal(period.lossCoverageBySource.PRODUCTION.status,'COMPLETE');

  const nextWriteOff=api.writeOffInventory('BGD',{eventId:'STORAGE-WRITEOFF-2',resourceId:'iron_ore',
    quantity:1,unit:'TONNES',reason:'CONTAMINATION'});
  assert.equal(nextWriteOff.status,'APPLIED');
  const invalidatedPeriod=resource.stockFlowPeriods.find(row=>row.periodId==='GAME_TURN_1');
  assert.equal(invalidatedPeriod.lossCoverageStatus,'UNOBSERVED_SOURCE_COVERAGE_NOT_ATTESTED',
    'a post-attestation mutation must invalidate stale period coverage');
  assert.equal(invalidatedPeriod.lossCoverageBySource.STORAGE.status,'INVALIDATED_BY_NEW_LOSS_EVENT');
});

test('automatic storage deterioration debits free physical stock once and carries fractional loss',async()=>{
  const {context,worldState}=createContext();
  worldState.simulation.turn=32;
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const api=context.Omega.ResourceEconomy,resource=worldState.resource.BGD;
  resource.inventory.grain=100;
  resource.batches=[{batchId:'GRAIN-BATCH-1',resourceId:'grain',materialIdentity:'grain',
    quantity:100,remainingQuantity:100,unit:'TONNES',createdTurn:1,stage:'RAW',status:'AVAILABLE',
    warehouseId:'WH-BGD-RAW',locationNodeKey:'WAREHOUSE:BGD:RAW'}];
  resource.inventoryLots={'GRAIN-BATCH-1':{batchId:'GRAIN-BATCH-1',resourceId:'grain',
    quantity:100,remainingQuantity:100,unit:'TONNES',createdTurn:1,status:'AVAILABLE'}};
  resource.warehouse.availableByResource.grain=100;
  resource.warehouse.storedBatchIds=['GRAIN-BATCH-1'];
  const result=api.processStorageDeterioration('BGD',{policy:STORAGE_POLICY,knownResourceIds:['grain']});
  assert.equal(result.status,'APPLIED',JSON.stringify(result));
  assert.equal(result.result.accepted,true);
  assert.equal(result.result.lossEventsCommitted,1);
  assert.equal(resource.inventory.grain,99.9);
  assert.equal(resource.warehouse.availableByResource.grain,99.9);
  assert.equal(resource.batches[0].remainingQuantity,99.9);
  assert.equal(resource.inventoryLots['GRAIN-BATCH-1'].remainingQuantity,99.9);
  assert.equal(resource.stockLossLedger.length,1);
  assert.equal(resource.stockLossLedger[0].evidenceAuthority,'ATOMIC_AUTOMATIC_STORAGE_DETERIORATION');
  assert.equal(resource.inventoryLedger.at(-1).type,'STORAGE_LOSS_COMMITTED');
  const snapshot=JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    lots:resource.inventoryLots,warehouse:resource.warehouse,losses:resource.stockLossLedger});
  api.processStorageDeterioration('BGD',{policy:STORAGE_POLICY,knownResourceIds:['grain']});
  assert.equal(JSON.stringify({inventory:resource.inventory,batches:resource.batches,
    lots:resource.inventoryLots,warehouse:resource.warehouse,losses:resource.stockLossLedger}),snapshot);
});

test('factory-bound transport loss is atomic for raw and processed warehouse shipments',async()=>{
  for(const shipmentType of ['RAW_TO_FACTORY','WAREHOUSE_TO_FACTORY','FACTORY_INPUT']){
    const {context,worldState}=createContext();
    vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
      {filename:'omega_resource_economy_runtime_v2.js'});
    const api=context.Omega.ResourceEconomy,resource=worldState.resource.BGD,
      processed=shipmentType==='FACTORY_INPUT',
      warehouseId=processed?'WH-BGD-PROCESSED':'WH-BGD-RAW',
      shipmentId='FACTORY-BOUND-LOSS-'+shipmentType;
    resource.inventoryLots={'MINE-BATCH-1':{batchId:'MINE-BATCH-1',resourceId:'iron_ore',
      quantity:100,remainingQuantity:100,unit:'TONNES',createdTurn:1,status:'AVAILABLE'}};
    resource.batches[0].warehouseId=warehouseId;
    resource.batches[0].locationNodeKey=processed?'WAREHOUSE:BGD:PROCESSED':'WAREHOUSE:BGD:RAW';
    resource.warehouse.reservedByResource={};
    if(processed)resource.processedWarehouse={warehouseId,countryId:'BGD',availableByResource:{iron_ore:100},
      reservedByResource:{iron_ore:20},storedBatchIds:['MINE-BATCH-1'],receipts:[]};
    else resource.warehouse.reservedByResource.iron_ore=20;
    const shipment={shipmentId,shipmentType,countryId:'BGD',factoryId:'PROC_1',resourceId:'iron_ore',
      quantity:20,dispatchedQuantity:20,lostQuantity:0,unit:'TONNES',batchId:'MINE-BATCH-1',
      sourceWarehouseId:warehouseId,warehouseId,reservationId:shipmentId,status:'IN_TRANSIT',createdTurn:1,
      ...(processed?{targetQuantity:40,targetUnit:'TONNES_EQUIVALENT',
        unitBridge:{factor:2,sourceUnit:'TONNES',targetUnit:'TONNES_EQUIVALENT'}}:{})};
    resource.industrialNetwork={shipments:[shipment],deliveries:[],siteFlowLedger:[],
      reservations:processed?{}:{[shipmentId]:{resourceId:'iron_ore',quantity:20,status:'RESERVED',warehouseId,warehouseKind:'RAW'}}};
    api.captureStockFlowPeriod('BGD');
    const loss=api.recordShipmentLoss('BGD',{eventId:shipmentId+':LOSS-1',shipmentId,
      resourceId:'iron_ore',quantity:3,unit:'TONNES',reason:'CONFIRMED_FACTORY_BOUND_CARGO_DAMAGE'});
    assert.equal(loss.status,'APPLIED',JSON.stringify(loss));
    assert.equal(loss.result.accepted,true);
    assert.equal(loss.result.remainingShipmentQuantity,17);
    assert.equal(resource.inventory.iron_ore,97);
    const sourceWarehouse=processed?resource.processedWarehouse:resource.warehouse;
    assert.equal(sourceWarehouse.availableByResource.iron_ore,97);
    assert.equal(sourceWarehouse.reservedByResource.iron_ore,17);
    assert.equal(resource.batches[0].remainingQuantity,97);
    assert.equal(resource.inventoryLots['MINE-BATCH-1'].remainingQuantity,97);
    assert.equal(resource.industrialNetwork.shipments[0].quantity,17);
    if(processed)assert.equal(resource.industrialNetwork.shipments[0].targetQuantity,34);
    else assert.equal(resource.industrialNetwork.reservations[shipmentId].quantity,17);
    const snapshot=JSON.stringify({inventory:resource.inventory,batches:resource.batches,lots:resource.inventoryLots,
      raw:resource.warehouse,processed:resource.processedWarehouse,network:resource.industrialNetwork,
      losses:resource.stockLossLedger});
    const replay=api.recordShipmentLoss('BGD',{eventId:shipmentId+':LOSS-1',shipmentId,
      resourceId:'iron_ore',quantity:3,unit:'TONNES',reason:'CONFIRMED_FACTORY_BOUND_CARGO_DAMAGE'});
    assert.equal(replay.status,'APPLIED');
    assert.equal(JSON.stringify({inventory:resource.inventory,batches:resource.batches,lots:resource.inventoryLots,
      raw:resource.warehouse,processed:resource.processedWarehouse,network:resource.industrialNetwork,
      losses:resource.stockLossLedger}),snapshot,'loss-event replay must not consume reserved source stock again');
    const storedShipment=resource.industrialNetwork.shipments[0];
    storedShipment.status='DELIVERED';storedShipment.deliveryStatus='DELIVERED_TO_FACTORY';
    storedShipment.deliveredTurn=1;storedShipment.lossMeasurementStatus='MEASURED_EVENTS';
    storedShipment.lossMeasurementAuthority='OMEGA_RESOURCE_ECONOMY_RUNTIME_V2';
    storedShipment.lossMeasurementBasis='CONFIRMED_CARGO_RECEIPT_WITH_LOSSES';
    storedShipment.lossMeasurementTurn=1;storedShipment.lossMeasurementComplete=true;
    resource.industrialNetwork.deliveries.push({shipmentId,shipmentType,resourceId:'iron_ore',
      quantity:17,sourceQuantity:17,unit:'TONNES',turn:1,createdTurn:1});
    const coverage=api.attestStockLossCoverage('BGD','TRANSPORT');
    assert.equal(coverage.status,'APPLIED');
    assert.equal(coverage.result.coverageStatus,'COMPLETE',JSON.stringify(coverage.result));
  }
});

test('factory by-product residue coverage reconciles real output batches without double-debiting stock',async()=>{
  const {context,worldState}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const api=context.Omega.ResourceEconomy,resource=worldState.resource.BGD;
  api.captureStockFlowPeriod('BGD');
  const event={eventId:'RESIDUE:FACTORY-RESIDUE-TX-1:BLAST_FURNACE_SLAG',
    sourceEventId:'FACTORY-RESIDUE-TX-1',sourceType:'PRODUCTION_RESIDUE',productRole:'BY_PRODUCT_RESIDUE',
    resourceId:'BLAST_FURNACE_SLAG',quantity:1.5,unit:'TONNES',
    batchId:'OUTPUT:FACTORY-RESIDUE-TX-1:BLAST_FURNACE_SLAG',transactionId:'FACTORY-RESIDUE-TX-1',
    factoryId:'STEEL-PLANT-1',recipeId:'STEEL_PRIMARY_ROUTE_V1',turn:1,
    authority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1',status:'MEASURED',physicalMutationCommitted:true};
  const batch={batchId:event.batchId,resourceId:event.resourceId,quantity:1.5,remainingQuantity:1.5,
    unit:'TONNES',stage:'FINISHED',status:'AVAILABLE',warehouseId:'WH-BGD-PROCESSED',
    locationNodeKey:'WAREHOUSE:BGD:PROCESSED',createdTurn:1,productRole:'BY_PRODUCT_RESIDUE',
    residueMeasurementEventId:event.eventId};
  resource.batches.push(batch);
  resource.productionResidueLedger=[{transactionId:event.transactionId,countryId:'BGD',factoryId:event.factoryId,
    recipeId:event.recipeId,turn:1,periodId:'GAME_TURN_1',status:'MEASURED_EVENTS',
    basis:'MEASURED_PROCESS_OUTPUT_RESIDUE',authority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1',
    measurements:[event]}];
  resource.inventoryLedger=[{type:'FACTORY_MULTI_INPUT_PROCESSING_COMMITTED',transactionId:event.transactionId,
    factoryId:event.factoryId,recipeId:event.recipeId,inputQuantities:{iron_concentrate:6},
    outputs:{STEEL:6,BLAST_FURNACE_SLAG:1.5},createdBatchIds:[event.batchId],turn:1,periodId:'GAME_TURN_1',
    lossMeasurementStatus:'MEASURED_EVENTS',lossMeasurementAuthority:'OMEGA_RESOURCE_INDUSTRIAL_NETWORK_V1',
    lossMeasurementBasis:'MEASURED_PROCESS_OUTPUT_RESIDUE',residueMeasurements:[event]}];
  const coverage=api.attestStockLossCoverage('BGD','PRODUCTION');
  assert.equal(coverage.status,'APPLIED');
  assert.equal(coverage.result.coverageStatus,'COMPLETE',JSON.stringify(coverage.result));
  assert.equal(coverage.result.lossEventsObserved,1);
  assert.equal((resource.stockLossLedger||[]).length,0,
    'residue already credited as product must not be booked as an additional physical loss');
});

test('production loss evidence is source-bound, atomic, and cannot exceed consumed input',async()=>{
  const {context,worldState}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const api=context.Omega.ResourceEconomy,resource=worldState.resource.BGD;
  api.captureStockFlowPeriod('BGD');
  const mesh=context.Omega.MinistryInteroperability;
  const payload={transactionId:'FACTORY-LOSS-TX-1',facilityId:'PROC_1',
    inputs:[{resourceId:'iron_ore',quantity:20,unit:'TONNES'}],
    outputs:[{resourceId:'iron_intermediate',quantity:18,unit:'TONNES',stage:'INTERMEDIATE'}],
    lossEvents:[{eventId:'FACTORY-PROCESS-LOSS-1',sourceType:'PRODUCTION',lossType:'PRODUCTION',
      resourceId:'iron_ore',quantity:2,unit:'TONNES',reason:'MEASURED_PROCESS_RESIDUE'}],
    lossMeasurementStatus:'MEASURED_EVENTS',lossMeasurementAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',
    lossMeasurementBasis:'MEASURED_PROCESS_INPUT_RESIDUE'};
  const result=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_APPLY_PRODUCTION','BGD',payload,
    {commandId:'FACTORY-LOSS-TX-1',turn:1});
  assert.equal(result.status,'APPLIED',JSON.stringify(result));
  assert.equal(result.result.lossEventsCommitted,1);
  assert.equal(resource.inventory.iron_ore,80);
  assert.equal(resource.inventory.iron_intermediate,18);
  assert.equal(resource.stockLossLedger.length,1);
  assert.equal(resource.stockLossLedger[0].sourceEventId,'FACTORY-LOSS-TX-1');
  assert.equal(resource.stockLossLedger[0].quantity,2);
  assert.equal(resource.inventoryLedger.find(row=>row.transactionId==='FACTORY-LOSS-TX-1').lossEvents.length,1);

  const tooLarge=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_APPLY_PRODUCTION','BGD',{
    transactionId:'FACTORY-LOSS-TX-INVALID',facilityId:'PROC_1',
    inputs:[{resourceId:'iron_ore',quantity:1,unit:'TONNES'}],
    outputs:[{resourceId:'iron_intermediate',quantity:1,unit:'TONNES'}],
    lossEvents:[{eventId:'FACTORY-PROCESS-LOSS-INVALID',resourceId:'iron_ore',
      quantity:2,unit:'TONNES',reason:'INVALID_EXCESS_LOSS'}],
    lossMeasurementStatus:'MEASURED_EVENTS',lossMeasurementAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',
    lossMeasurementBasis:'MEASURED_PROCESS_INPUT_RESIDUE'
  },{commandId:'FACTORY-LOSS-TX-INVALID',turn:1});
  assert.equal(tooLarge.status,'FAILED');
  assert.equal(tooLarge.result.reason,'PRODUCTION_LOSS_EXCEEDS_INPUT');
  assert.equal(resource.stockLossLedger.length,1,'rejected loss must not enter the authoritative loss ledger');

  const unmeasured=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_APPLY_PRODUCTION','BGD',{
    transactionId:'FACTORY-LOSS-TX-UNMEASURED',facilityId:'PROC_1',
    inputs:[{resourceId:'iron_ore',quantity:1,unit:'TONNES'}],
    outputs:[{resourceId:'iron_intermediate',quantity:1,unit:'TONNES'}]
  },{commandId:'FACTORY-LOSS-TX-UNMEASURED',turn:1});
  assert.equal(unmeasured.status,'APPLIED',JSON.stringify(unmeasured));
  const unmeasuredRow=resource.inventoryLedger.find(row=>row.transactionId==='FACTORY-LOSS-TX-UNMEASURED');
  assert.equal(unmeasuredRow.lossMeasurementStatus,'UNOBSERVED');
  resource.inventoryLedger.push({
    type:'FACTORY_MULTI_INPUT_PROCESSING_COMMITTED',
    transactionId:'FACTORY-MULTI-INPUT-UNOBSERVED',turn:1,
    inputQuantities:{iron_ore:5},outputs:{iron_intermediate:4}
  });
  const productionCoverage=api.attestStockLossCoverage('BGD','PRODUCTION');
  assert.equal(productionCoverage.status,'APPLIED');
  assert.equal(productionCoverage.result.coverageStatus,'PARTIAL');
  assert.ok(productionCoverage.result.integrityErrors.some(x=>x.startsWith('PRODUCTION_LOSS_MEASUREMENT_UNOBSERVED')));
  assert.ok(productionCoverage.result.integrityErrors.some(x=>x==='PRODUCTION_LOSS_MEASUREMENT_UNOBSERVED:FACTORY-MULTI-INPUT-UNOBSERVED'),
    'multi-input industrial-network production must not be counted as measured zero when no loss evidence exists');
});


test('explicit measured-zero production evidence can attest coverage without fabricating loss rows',async()=>{
  const {context,worldState}=createContext();
  vm.runInNewContext(readFileSync('omega_resource_economy_runtime_v2.js','utf8'),context,
    {filename:'omega_resource_economy_runtime_v2.js'});
  const api=context.Omega.ResourceEconomy,mesh=context.Omega.MinistryInteroperability,resource=worldState.resource.BGD;
  api.captureStockFlowPeriod('BGD');
  const result=mesh.dispatchCommand('resource','OMEGA_RESOURCE_ECON_APPLY_PRODUCTION','BGD',{
    transactionId:'FACTORY-MEASURED-ZERO-1',facilityId:'PROC-UNIT-1',
    inputs:[{resourceId:'iron_ore',quantity:1,unit:'TONNES'}],
    outputs:[{resourceId:'iron_intermediate',quantity:1,unit:'TONNES'}],
    lossEvents:[],lossMeasurementStatus:'MEASURED_ZERO',
    lossMeasurementAuthority:'OMEGA_RESOURCE_ECONOMY_RUNTIME_V2',
    lossMeasurementBasis:'MEASURED_ZERO_PROCESS_RESIDUE'
  },{commandId:'FACTORY-MEASURED-ZERO-1',turn:1});
  assert.equal(result.status,'APPLIED',JSON.stringify(result));
  const row=resource.inventoryLedger.find(item=>item.transactionId==='FACTORY-MEASURED-ZERO-1');
  assert.equal(row.lossMeasurementStatus,'MEASURED_ZERO');
  assert.equal(resource.stockLossLedger.length,0,'a measured zero must not create a synthetic loss row');
  const coverage=api.attestStockLossCoverage('BGD','PRODUCTION');
  assert.equal(coverage.status,'APPLIED');
  assert.equal(coverage.result.coverageStatus,'COMPLETE');
  assert.equal(coverage.result.lossEventsObserved,0);
});

test('a buyer bid arriving after factory output upgrades the player seller offer to executable market liquidity',async()=>{
  const {context,worldState}=createContext();
  const resource=worldState.resource.BGD;
  const outputBatchId='OUTPUT:FACTORYRUN:BGD:DORE:T4:1';
  const sourceBatchId='MINE-GOLD-BATCH-1';
  resource.inventory['DORÉ']=7.5;
  resource.batches.push({
    batchId:sourceBatchId,resourceId:'gold',materialIdentity:'gold',
    quantity:100,remainingQuantity:100,unit:'TONNES',createdTurn:1,
    stage:'RAW_EXTRACTED',status:'AVAILABLE',countryId:'BGD',ownerCountryCode:'BGD',
    sourceBatchIds:[],siteReferenceKey:'SITE-BGD-GOLD-1'
  },{
    batchId:outputBatchId,resourceId:'DORÉ',materialIdentity:'DORÉ',
    quantity:7.5,remainingQuantity:7.5,unit:'TONNES',createdTurn:4,
    stage:'FINISHED',status:'AVAILABLE',countryId:'BGD',ownerCountryCode:'BGD',
    sourceBatchIds:[sourceBatchId],processId:'FACTORYRUN:BGD:DORE:T4:1'
  });
  resource.inventoryLots={
    [outputBatchId]:{
      batchId:outputBatchId,resourceId:'DORÉ',quantity:7.5,remainingQuantity:7.5,
      unit:'TONNES',stage:'FINISHED',countryId:'BGD',status:'AVAILABLE'
    }
  };
  resource.processedWarehouse={
    warehouseId:'WH-BGD-PROCESSED',countryId:'BGD',type:'SOVEREIGN_FINISHED_GOODS_WAREHOUSE',
    locationNodeKey:'WAREHOUSE:BGD:PROCESSED',status:'OPERATIONAL',
    availableByResource:{'DORÉ':7.5},reservedByResource:{},storedBatchIds:[outputBatchId],receipts:[]
  };
  resource.industrialNetwork={shipments:[],siteFlowLedger:[],events:[]};
  worldState.trade.BGD.marketPrice.gold=50;
  worldState.trade.KIR={importRequests:[]};
  let rebuildCount=0;
  context.OmegaGlobalMarket={
    localPrice(_country,resourceId){
      return worldState.trade.BGD.marketPrice[resourceId]??null;
    },
    executableLocalPrice(){return null;},
    bestCrossBorderBid(seller,resourceId){
      const bids=Object.entries(worldState.trade).flatMap(([buyer,bucket])=>
        (bucket?.importRequests||[]).filter(row=>
          String(row.targetCountryId||'').toUpperCase()===String(seller).toUpperCase()&&
          String(row.resourceId||'').normalize('NFKC').toLowerCase()===String(resourceId).normalize('NFKC').toLowerCase()&&
          ['SENT','COUNTER_OFFERED','ACCEPTED'].includes(String(row.status||'').toUpperCase())
        ).map(row=>({countryId:buyer,requestId:row.requestId,priceUsd:Number(row.unitPrice)}))
      ).filter(row=>Number.isFinite(row.priceUsd)&&row.priceUsd>0);
      bids.sort((a,b)=>b.priceUsd-a.priceUsd);
      return bids[0]||null;
    },
    localPriceFromUsd(_country,priceUsd){return priceUsd;},
    rebuild(){rebuildCount++;return{};}
  };
  const code=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  vm.runInNewContext(code,context,{filename:'omega_resource_economy_runtime_v2.js'});

  const initial=context.OmegaResourceEconomy.publishMarketOffers('BGD');
  assert.equal(initial.status,'APPLIED',JSON.stringify(initial));
  const initialOffer=worldState.trade.BGD.offerBook.find(row=>
    row.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER'&&row.resourceId==='DORÉ');
  assert.ok(initialOffer,'factory finished goods must first publish from the processed warehouse');
  assert.equal(initialOffer.executableOffer,false,
    'a source-input-derived or reference price must remain indicative before an observed buyer bid exists');

  const buyerRequest={
    requestId:'KIR-BID-DORE-1',countryId:'KIR',targetCountryId:'BGD',
    resourceId:'DORÉ',quantity:1,unitPrice:281.93,status:'SENT',
    source:'OMEGA_RESOURCE_COMMAND_CENTER_UI'
  };
  worldState.trade.KIR.importRequests.push(buyerRequest);
  context.dispatchEvent(new CustomEventMock('OMEGA_TRADE_REQUEST_CREATED',{
    detail:{eventType:'OMEGA_TRADE_REQUEST_CREATED',countryId:'KIR',payload:buyerRequest,source:'trade'}
  }));
  await Promise.resolve();

  assert.equal(rebuildCount,2,
    'market must discover the new buyer bid before repricing, then rebuild against the published executable ask');
  const offers=worldState.trade.BGD.offerBook.filter(row=>
    row.source==='OMEGA_RESOURCE_ECON_AUTO_OFFER'&&row.resourceId==='DORÉ');
  assert.equal(offers.length,1,'refresh must replace, not duplicate, the seller auto-offer');
  assert.equal(offers[0].executableOffer,true);
  assert.equal(offers[0].indicativeOnly,false);
  assert.equal(offers[0].priceProvenance,'OBSERVED');
  assert.equal(offers[0].priceAuthority,'OBSERVED_CROSS_BORDER_BUYER_BID');
  assert.equal(offers[0].unitPrice,281.93);
  assert.equal(offers[0].quantity,1.875);
  assert.ok(offers[0].sourceBatchIds.includes(sourceBatchId));
  assert.equal(offers[0].batchAllocations[0].batchId,outputBatchId);

  const rebuildsBeforeOffScopeRequest=rebuildCount;
  context.dispatchEvent(new CustomEventMock('OMEGA_TRADE_REQUEST_CREATED',{
    detail:{eventType:'OMEGA_TRADE_REQUEST_CREATED',countryId:'AUS',payload:{
      requestId:'AUS-BID-DORE-1',countryId:'AUS',targetCountryId:'KIR',
      resourceId:'DORÉ',quantity:1,unitPrice:300,status:'SENT'
    },source:'trade'}
  }));
  await Promise.resolve();
  assert.equal(rebuildCount,rebuildsBeforeOffScopeRequest,
    'an inactive non-player seller must not trigger another country offer refresh');
});


test('resource balance copy-on-write stages only touched keys and preserves legacy dotted IDs',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const helperStart=source.indexOf('function clone(v,seen){');
  const helperEnd=source.indexOf('function state()',helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart,'economy runtime copy helpers must be present');
  const helpersSource=source.slice(helperStart,helperEnd);
  const helpers=vm.runInNewContext('(function(){'+helpersSource+';return {'+
    'cloneInventoryQuantities,copyMapShallow,cloneWarehouseForMutation,'+
    'resolveInventoryKey,readInventoryQuantity,stageInventoryQuantity,stageInventoryQuantities};})()');
  const writes=[];
  const context={stateTransaction:{set(path,value){writes.push({path,value});}}};
  const base={IRON_ORE:20,COPPER_ORE:15,'legacy.resource.id':3};
  const resolved=helpers.resolveInventoryKey(base,null,'iron-ore');
  assert.equal(resolved,'IRON_ORE','legacy aliases must resolve to the existing resource key');
  assert.equal(helpers.readInventoryQuantity(base,null,resolved),20);
  assert.equal(helpers.stageInventoryQuantity(context,base,'IRON_ORE',12),true);
  assert.equal(writes[0].path,'resource.inventory.IRON_ORE',
    'a normal single-resource debit/credit must stage only its touched key');
  assert.equal(writes[0].value,12);
  assert.equal(helpers.stageInventoryQuantities(context,base,{IRON_ORE:10,COPPER_ORE:8}),true);
  assert.equal(writes[1].path,'resource.inventory.IRON_ORE');
  assert.equal(writes[2].path,'resource.inventory.COPPER_ORE');
  assert.equal(helpers.stageInventoryQuantity(context,base,'legacy.resource.id',9),true);
  assert.equal(writes[3].path,'resource.inventory',
    'a dotted legacy resource identity must use the whole-map compatibility fallback');
  assert.equal(writes[3].value['legacy.resource.id'],9);
  assert.equal(writes[3].value.IRON_ORE,20,'fallback must preserve untouched balances');
  assert.equal(helpers.stageInventoryQuantity(context,base,'__proto__',1),false,
    'prototype keys must be rejected rather than staged as inventory identities');
  assert.equal(helpers.stageInventoryQuantities(context,base,{constructor:1}),false);
  assert.equal(writes.length,4,'rejected keys must not create transaction writes');
  assert.equal(base.IRON_ORE,20,'staging must not mutate authoritative inventory');
  assert.equal(base['legacy.resource.id'],3);
});

test('factory production stages balance deltas and copies only mutated batch rows',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function applyProductionHandler(cmd,ctx){');
  const end=source.indexOf('function addInventoryHandler(cmd,ctx){',start);
  assert.ok(start>=0&&end>start,'factory production transaction handler must exist');
  const handler=source.slice(start,end);
  assert.match(handler,/inventoryBase=ctx\.stateTransaction\.peek\('resource\.inventory'\)/);
  assert.match(handler,/inventoryChanges=Object\.create\(null\)/);
  assert.match(handler,/stageInventoryQuantities\(ctx,inventoryBase,inventoryChanges\)/);
  assert.doesNotMatch(handler,/cloneInventoryQuantities\(ctx\.stateTransaction/);
  assert.match(handler,/working=Array\.isArray\(batchRows\)\?batchRows\.slice\(\):\[\]/);
  assert.match(handler,/working\[b\]=batch;/,
    'only a batch row actually consumed by production is replaced with a detached copy');
  assert.match(handler,/inventoryLots=copyMapShallow\(lotRows\)/);
  assert.match(handler,/ledger=Array\.isArray\(ledgerRows\)\?ledgerRows\.slice\(\):\[\]/);
});

test('StateTransaction.peek is zero-copy until staged child writes, and parent reads include those writes',()=>{
  const source=readFileSync('omega_ministry_state_transaction.js','utf8');
  const state={resource:{BGD:{inventory:{crude_oil:10,iron_ore:20}}}};
  const win={Game:{state},gameState:state,console};
  win.window=win;
  const context=vm.createContext({window:win,globalThis:win,console,Date,JSON,Number,String,Math,Object,Array,Set,Map,WeakMap,Promise});
  vm.runInContext(source,context,{filename:'omega_ministry_state_transaction.js'});
  const api=win.Omega&&win.Omega.MinistryStateTransaction;
  assert.ok(api,'the canonical state transaction API must load');
  const transaction=api.create('resource','BGD',1,'INVENTORY-PEEK-01',state);
  const basePeek=transaction.peek('resource.inventory');
  assert.equal(basePeek,state.resource.BGD.inventory,
    'an unchanged read-only peek should not allocate another inventory snapshot');
  const detached=transaction.get('resource.inventory');
  assert.notEqual(detached,basePeek,'get() must preserve its detached-copy contract');
  detached.crude_oil=999;
  assert.equal(basePeek.crude_oil,10,'mutating get() must not affect authoritative state');

  transaction.set('resource.inventory.crude_oil',7);
  const effective=transaction.peek('resource.inventory');
  assert.notEqual(effective,basePeek,'a parent read after a child write must materialize an overlay');
  assert.equal(effective.crude_oil,7,'parent reads must include staged child-path writes');
  assert.equal(effective.iron_ore,20,'unmodified balances must remain unchanged');
  assert.equal(transaction.peek('resource.inventory.crude_oil'),7,
    'the exact child read must see its staged value');
  effective.iron_ore=123;
  assert.equal(state.resource.BGD.inventory.iron_ore,20,
    'a materialized overlay must remain detached from the authoritative base');

  transaction.set('resource.inventory.iron_ore',18);
  const finalRead=transaction.get('resource.inventory');
  assert.equal(finalRead.crude_oil,7);
  assert.equal(finalRead.iron_ore,18);
  transaction.commit();
  assert.equal(state.resource.BGD.inventory.crude_oil,7);
  assert.equal(state.resource.BGD.inventory.iron_ore,18);
});

test('state transaction commits keep detached audit snapshots with fewer deep copies',()=>{
  const source=readFileSync('omega_ministry_state_transaction.js','utf8');
  assert.match(source,/return detached\?clone\(cur\):cur;/,
    'read-only revision fingerprints must not allocate a second snapshot of live state');
  assert.match(source,/const existing=this\._readEffectivePath\(p\);/,
    'set must snapshot the effective value once rather than get then clone it again');
  assert.match(source,/operations:clone\(applied\),/,
    'audit snapshots should be cloned once on return, not once per operation and again as a whole');

  const state={resource:{BGD:{mineStates:[{occurrenceKey:'OLD',quantity:4}]}}};
  const win={Game:{state},gameState:state,console};
  win.window=win;
  const context=vm.createContext({window:win,globalThis:win,console,Date,JSON,Number,String,Math,Object,Array,Set,Map,WeakMap,Promise});
  vm.runInContext(source,context,{filename:'omega_ministry_state_transaction.js'});
  const transaction=win.Omega.MinistryStateTransaction.create('resource','BGD',5,'MINE-STATE-TX',state);
  const replacement=[{occurrenceKey:'NEW',quantity:20}];
  transaction.set('resource.mineStates',replacement);
  replacement[0].quantity=999;
  assert.equal(state.resource.BGD.mineStates[0].occurrenceKey,'OLD',
    'staging a write must not mutate the authoritative state before commit');
  const stagedOperation=transaction.operations[0];
  const committed=transaction.commit();
  stagedOperation.after[0].quantity=888;
  assert.equal(committed.operations[0].after[0].quantity,20,
    'the returned audit snapshot must not alias the closed transaction staging buffer');
  assert.equal(state.resource.BGD.mineStates[0].quantity,20,
    'the detached staged snapshot must be applied on commit');
  assert.equal(committed.operations[0].before[0].quantity,4,
    'the returned audit record must retain the original before snapshot');
  assert.equal(committed.operations[0].after[0].quantity,20,
    'the returned audit record must retain the staged after snapshot');
  committed.operations[0].after[0].quantity=700;
  assert.equal(state.resource.BGD.mineStates[0].quantity,20,
    'mutating a returned audit snapshot must never mutate authoritative state');
});

test('flat inventory snapshots copy scalar balances directly while preserving nested isolation',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function clone(v,seen){');
  const end=source.indexOf('function num(v)',start);
  assert.ok(start>=0&&end>start,'the economy runtime must define its inventory copy helpers');
  const helpers=source.slice(start,end);
  const cloneInventory=vm.runInNewContext('(function(){'+helpers+';return cloneInventoryQuantities;})()');
  const nested={value:7};nested.self=nested;
  const shared={detail:9};
  const input={crude_oil:125,iron_ore:50,unknown:null,nested,sharedA:shared,sharedB:shared};
  input.rootReference=input;
  Object.defineProperty(input,'__proto__',{value:{polluted:true},enumerable:true});
  Object.defineProperty(input,'constructor',{value:{unsafe:true},enumerable:true});
  input.ignored=undefined;
  input.fn=function ignored(){};
  const snapshot=cloneInventory(input);
  assert.notEqual(snapshot,input,'the quantity map itself must be detached');
  assert.equal(snapshot.crude_oil,125);
  assert.equal(snapshot.iron_ore,50);
  assert.equal(snapshot.unknown,null);
  assert.equal(snapshot.nested.value,7,
    'scalar quantities remain unchanged and nested legacy values remain available');
  assert.notEqual(snapshot.nested,nested,'nested object values retain deep isolation');
  assert.equal(snapshot.nested.self,snapshot.nested,'nested cycles remain supported');
  assert.equal(snapshot.rootReference,snapshot,'the snapshot must preserve references back to its root');
  assert.equal(snapshot.sharedA,snapshot.sharedB,'shared nested values must retain their shared identity');
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot,'__proto__'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot,'constructor'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot,'ignored'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot,'fn'),false);
  assert.equal(nested.value,7,'snapshotting must not mutate authoritative inventory entries');
  assert.match(source,/inv=cloneInventoryQuantities\(invBefore\)/,
    'resource transactions must use the specialized copy for flat inventory maps');
  assert.match(source,/inventory-snapshot-before'[\s\S]{0,180}cloneInventoryQuantities\(rs\.inventory/,
    'finalization must avoid recursive cloning for the before inventory snapshot');
  assert.match(source,/inventory-snapshot-after'[\s\S]{0,180}cloneInventoryQuantities\(afterState\.inventory/,
    'finalization must avoid recursive cloning for the after inventory snapshot');
});

test('industrial production phase is session-scoped, sequential and warehouse-reconciled before checkpoint commit',()=>{
  const simulationSource=readFileSync('omega_simulation_runtime.js','utf8');
  const industrialSource=readFileSync('omega_resource_industrial_network_v1.js','utf8');
  const economySource=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  assert.match(economySource,/function industrialPhasePeriodIdentity\(sessionId,periodTurn\)/,
    'industrial production needs a stable identity scoped to the active Simulation session');
  assert.match(economySource,/for\(var periodTurn=lastProcessed\+1;periodTurn<=targetTurn;periodTurn\+\+\)/,
    'missed industrial game days must be processed sequentially');
  assert.match(economySource,/productionPeriodTurn:periodTurn,productionPeriodId:periodId/,
    'the same period identity must reach the existing industrial runner');
  assert.match(economySource,/domain:'industrial',countryId:cid,sessionId/,
    'industrial checkpoints must use the canonical player country and active session');
  assert.match(economySource,/if\(!simulation\)return industrial\.runCountryTurn\(cid\);/,
    'only legacy hosts without canonical Simulation may use the direct industrial runner');
  assert.match(economySource,/INDUSTRIAL_PHASE_CHECKPOINT_API_UNAVAILABLE/,
    'a live Simulation must fail closed when the durable industrial checkpoint API is unavailable');
  assert.match(economySource,/INDUSTRIAL_PHASE_ACTIVE_SESSION_IDENTITY_MISMATCH/,
    'industrial execution must reject a mismatched active session/player country');
  assert.match(economySource,/RESOURCE_PHASE_CHECKPOINT_API_UNAVAILABLE/,
    'a live Simulation must not run extraction outside the resource checkpoint API');
  assert.match(economySource,/RESOURCE_PHASE_ACTIVE_SESSION_IDENTITY_MISMATCH/,
    'resource extraction must reject a mismatched active session/player country');
  assert.match(economySource,/phase:'INDUSTRIAL_PRODUCTION',\s*lastProcessedEventId:periodId/,
    'the industrial checkpoint advances only after the period-specific reconciliation');
  assert.match(economySource,/if\(!reconciliation\?\.ok\)\{\s*industrial\.markProductionPeriodRecovery\(cid,periodId,[\s\S]{0,240}?\);\s*api\.fail\(/,
    'failed output reconciliation must mark the industrial journal recoverable and leave its checkpoint pending');
  assert.match(industrialSource,/function reconcileProductionPeriod\(countryId,periodTurn,periodId,runResult\)/,
    'the industrial authority must reconcile finished goods against existing warehouse and ledgers');
  assert.match(industrialSource,/productionPeriodId:productionPeriodId\(\)/,
    'finished output records must retain their creation/completion game-day identity');
  assert.match(industrialSource,/INDUSTRIAL_PERIOD_BATCH_WAREHOUSE_STATE_MISMATCH/,
    'warehouse receipt, batch and inventory-lot identities must agree');
  assert.match(industrialSource,/lastProgressPeriodId===activePeriodId/,
    'construction progress must not be incremented twice when an industrial period is retried');
  assert.match(industrialSource,/RECOVERY_REQUIRED/,
    'partial period execution must retain a recoverable journal instead of clearing the period');
  assert.match(simulationSource,/ECONOMY_PHASE_DOMAINS=new Set\(\['resources','industrial','fiscal'\]\)/,
    'the industrial phase must reuse the existing authoritative checkpoint domain');
});


test('industrial journal completion follows reconciliation; failed reconciliation remains retryable',()=>{
  const industrialSource=readFileSync('omega_resource_industrial_network_v1.js','utf8');
  const runner=industrialSource.slice(industrialSource.indexOf('function runCountryTurn(countryValue,options={})'),
    industrialSource.indexOf('function markProductionPeriodRecovery'));
  const recovery=industrialSource.slice(industrialSource.indexOf('function markProductionPeriodRecovery'),
    industrialSource.indexOf('function reconcileProductionPeriod'));
  const reconcile=industrialSource.slice(industrialSource.indexOf('function reconcileProductionPeriod'),
    industrialSource.indexOf('function reserveBatchesForCommitment'));
  assert.ok(runner.includes("status:'EXECUTED'"),
    'the runner must not mark a day completed before reconciliation');
  assert.ok(!runner.includes("status:'COMPLETED',completedAt"),
    'the pre-reconciliation journal must remain in the EXECUTED state');
  assert.ok(recovery.includes("status:'RECOVERY_REQUIRED'"),
    'a failed reconciliation must mark the industrial journal recoverable');
  assert.ok(reconcile.includes("['EXECUTED','RECOVERY_REQUIRED','COMPLETED']"),
    'recovery and already-completed periods must be eligible for reconciliation');
  assert.ok(reconcile.includes("status:'COMPLETED',completedAt"),
    'only a successful reconciliation promotes the journal to COMPLETED');
  assert.doesNotMatch(reconcile,/inventoryLedger\.some\(/,
    'finished-goods reconciliation must not rescan the full inventory ledger per transaction');
  assert.doesNotMatch(reconcile,/batches\.filter\(/,
    'finished-goods reconciliation must not rescan all historical batches per output batch');
  assert.match(reconcile,/postedTransactions=new Set\(\)/,
    'period-matched inventory postings must be indexed once before transaction checks');
  assert.match(reconcile,/batchesById=new Map\(\)/,
    'period batch identities must be indexed once while preserving duplicate detection');
});


test('daily resource health publication avoids building the full dashboard snapshot',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const turnStart=source.indexOf('function runTurnCore(cid){');
  assert.notEqual(turnStart,-1,'the canonical resource-economy turn runner must exist');
  const healthPublication=source.indexOf("measure('dashboard-health',function(){return dashboardHealth(cid);})",turnStart);
  assert.ok(healthPublication>turnStart,'the committed turn must compute only its lightweight health payload');
  const turnEnd=source.indexOf("function installResourceEconomyTurnParticipant",turnStart);
  assert.ok(turnEnd>turnStart,'the resource turn runner boundary must be identifiable');
  const turnCore=source.slice(turnStart,turnEnd);
  assert.ok(!turnCore.includes("dashboard-build")&&!turnCore.includes("dashboard(cid)"),
    'the daily turn must not materialize the full Resource Ministry dashboard');

  const helperStart=source.indexOf('function dashboardHealth(c){');
  const helperEnd=source.indexOf('  function dashboard(c){',helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart,'the lightweight health helper must be present before the full dashboard');
  const helperSource=source.slice(helperStart,helperEnd);
  assert.doesNotMatch(helperSource,/cloneInventoryQuantities|mineProductionLedger|factoryInputEvents|minePaths|inventoryLots|offerBook/,
    'health generation must not copy inventories, ledgers, factory histories, routes or market books');

  const resource={
    mines:[
      {occurrenceKey:'MINE_A',operationalStatus:'OPERATING'},
      {occurrenceKey:'MINE_B',operationalStatus:'UNKNOWN'},
      {occurrenceKey:'MINE_C',operationalStatus:'BLOCKED'}
    ],
    mineOutputs:{MINE_B:{status:'ACTIVE'},MINE_C:{status:'FAILED'}},
    warehouse:{warehouseId:'WH-BGD-RAW'},
    inventoryIntegrity:{status:'OK'},
    resourceAuthority:{source:'CANONICAL_TEST_SOURCE'}
  };
  const economy={industrialRuntime:{status:'DEGRADED'}};
  let worldScans=0;
  const sandbox={
    canonical:value=>String(value||'').trim().toUpperCase(),
    bucket:(countryId,domain)=>domain==='resource'?resource:domain==='economy'?economy:{},
    getWorldMineStats(){worldScans++;return{total:197,active:120,blocked:8};},
    turn:()=>12,
    VERSION:'TEST_VERSION',
    rules:()=>({schemaVersion:7})
  };
  const getHealth=vm.runInNewContext('('+helperSource+')',sandbox);
  const actual=getHealth('bgd');
  assert.deepEqual(JSON.parse(JSON.stringify(actual)),{
    status:'DEGRADED',
    worldMineCount:197,
    worldActiveMines:120,
    worldBlockedMines:8,
    runtimeVersion:'TEST_VERSION',
    rulesVersion:7,
    warehouseAuthoritative:true,
    dataAuthority:'CANONICAL_TEST_SOURCE'
  });
  assert.equal(worldScans,1,'the existing world mine health counters remain available');
  assert.match(source,/getCountryDashboard:dashboard/,
    'the complete dashboard remains available on demand for the Resource Ministry UI');
});

test('world mine statistics refresh only countries whose mine state changed',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const statsStart=source.indexOf('var worldMineStatsCache=null,worldMineStatsByCountry=');
  const statsEnd=source.indexOf('  function dashboardHealth(c){',statsStart);
  assert.ok(statsStart>=0&&statsEnd>statsStart,'the country-scoped world mine cache must be present');
  const statsSource=source.slice(statsStart,statsEnd);
  const state={
    BGD:{mines:[{occurrenceKey:'BGD-1',operationalStatus:'OPERATING'}],
      mineOutputs:{'BGD-1':{status:'OPERATING'}}},
    USA:{mines:[{occurrenceKey:'USA-1',operationalStatus:'BLOCKED'}],
      mineOutputs:{'USA-1':{status:'BLOCKED'}}},
    DEU:{mines:[{occurrenceKey:'DEU-1',operationalStatus:'ACTIVE'},
      {occurrenceKey:'DEU-2',operationalStatus:'FAILED'}],
      mineOutputs:{'DEU-1':{status:'ACTIVE'},'DEU-2':{status:'FAILED'}}}
  };
  const reads={BGD:0,USA:0,DEU:0};
  const sandbox={
    Object,Array,Set,Number,String,
    canonical:value=>String(value||'').trim().toUpperCase(),
    countries:()=>Object.keys(state),
    bucket:(countryId,domain)=>{
      if(domain!=='resource')return{};
      reads[countryId]=(reads[countryId]||0)+1;
      return state[countryId]||{};
    },
    num:value=>Number.isFinite(Number(value))?Number(value):null
  };
  const cache=vm.runInNewContext('(function(){'+statsSource+
    ';return{getWorldMineStats:getWorldMineStats,invalidateWorldMineStats:invalidateWorldMineStats};})()',sandbox);
  const playerInitial={total:1,active:1,blocked:0};
  const first=cache.getWorldMineStats('BGD',playerInitial);
  assert.deepEqual(JSON.parse(JSON.stringify(first)),{total:4,active:2,blocked:2});
  assert.deepEqual(reads,{BGD:0,USA:1,DEU:1},
    'the initial world aggregation must reuse player-country mine counts instead of scanning that country twice');

  cache.invalidateWorldMineStats('BGD');
  const playerUpdated={total:2,active:1,blocked:1};
  const second=cache.getWorldMineStats('BGD',playerUpdated);
  assert.deepEqual(JSON.parse(JSON.stringify(second)),{total:5,active:2,blocked:3});
  assert.deepEqual(reads,{BGD:0,USA:1,DEU:1},
    'updating the active player country must not rescan unchanged NPC mine lists');

  cache.invalidateWorldMineStats('USA');
  const third=cache.getWorldMineStats('BGD',playerUpdated);
  assert.deepEqual(JSON.parse(JSON.stringify(third)),{total:5,active:2,blocked:3});
  assert.deepEqual(reads,{BGD:0,USA:2,DEU:1},
    'a country-scoped resource update must refresh only that country before re-aggregating totals');
  assert.strictEqual(cache.getWorldMineStats('BGD',playerUpdated),third,
    'an unchanged world mine snapshot must reuse its aggregate object');
});

test('daily resource workload registration reuses stable domains and runs the separate food domain',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const start=source.indexOf('function runDailyWorkloadPlan(countryId,endowment,industrial){');
  const end=source.indexOf('  function runTurnCore(cid){',start);
  assert.ok(start>=0&&end>start,'the daily resource workload registration path must exist');
  const plan=source.slice(start,end);
  assert.match(plan,/if\(registrationChanged\)\{/,
    'stable scheduler and runtime references must reuse the already registered domain callbacks');
  assert.match(plan,/id:'food'[\s\S]*enabled:foodReady[\s\S]*runFoodAgricultureCatchUp\(foodRuntime,context\)/,
    'Food & Agriculture must catch up every daily period only on its scheduled rotation day');
  assert.match(plan,/id:'resources'[\s\S]*cadenceTurns:3,rotationOffset:0[\s\S]*skipSlice:function\(context\)/);
  assert.match(plan,/id:'industrial'[\s\S]*cadenceTurns:3,rotationOffset:1[\s\S]*skipSlice:function\(context\)/);
  assert.match(plan,/id:'food'[\s\S]*cadenceTurns:3,rotationOffset:2[\s\S]*skipSlice:function\(context\)/);
  assert.match(plan,/foodHandled:foodReady/,
    'the daily workload result must expose the Food & Agriculture domain outcome');
  assert.match(plan,/runCheckpointedResourceExtraction\(context\?\.countryId\|\|cid,endowment/,
    'reused resource callbacks must use the active scheduler context country');
  assert.match(plan,/runCheckpointedIndustrialProduction\(context\?\.countryId\|\|cid,industrial/,
    'reused industrial callbacks must use the active scheduler context country');
  assert.doesNotMatch(plan,/maxCatchUpPasses=4/,
    'catch-up must not impose a fixed number of passes');
  assert.match(plan,/DAILY_WORKLOAD_CATCH_UP_STALLED/,
    'a catch-up that makes no checkpoint progress must fail safely');
  const industrialStart=source.indexOf('async function runCheckpointedIndustrialProduction(');
  const industrialEnd=source.indexOf('function reconcileResourceProductionPeriod(',industrialStart);
  assert.ok(industrialStart>=0&&industrialEnd>industrialStart,
    'the checkpointed industrial recovery function must exist');
  const industrial=source.slice(industrialStart,industrialEnd);
  assert.doesNotMatch(industrial,/pendingDays>365|INDUSTRIAL_CATCH_UP_WINDOW_EXCEEDED/,
    'industrial recovery must not stop after 365 historical days');
  assert.match(industrial,/yieldFactoryRuntimeToUi\(\)/,
    'long industrial recovery must yield between committed day slices');
  assert.doesNotMatch(plan,/DAILY_WORKLOAD_CATCH_UP_PASS_LIMIT/);
  assert.match(plan,/while\(report\?\.status==='CATCHING_UP'/,
    'catch-up must continue until every registered domain is reconciled or a no-progress failure is proven');
  assert.match(plan,/function remainingCatchUpBudget\(\)\{return Math\.max\(0,catchUpBudgetMs-\(catchUpNow\(\)-catchUpStartedAt\)\);\}/,
    'one shared catch-up budget must cover every scheduler pass in the current work window');
  assert.match(plan,/if\(remaining<=50\)\{\s*report=Object\.assign\(\{\},report,\{status:'CATCHING_UP',catchUpBudgetExhausted:true,[\s\S]*?\}\);\s*break;\s*\}/,
    'budget expiry must return pending checkpoints to the turn participant instead of failing the game day');
  assert.doesNotMatch(plan,/catchUpWindowStartedAt|catchUpBudgetWindows/,
    'the inner planner must not reset its own budget; the outer turn continuation owns the next window');
  assert.match(source,/workloadPlan&&String\(workloadPlan\.status\|\|''\)\.toUpperCase\(\)!=='COMPLETED'/,
    'incomplete checkpoint results must remain blocked from Treasury and Market finalization');
  const turnCoreStart=source.indexOf('function runTurnCore(cid){');
  const turnCoreEnd=source.indexOf('function resourceTurnParticipant',turnCoreStart);
  const turnCore=source.slice(turnCoreStart,turnCoreEnd);
  assert.match(turnCore,/while\(true\)[\s\S]*workloadPlan\?\.status!=='CATCHING_UP'[\s\S]*await yieldFactoryRuntimeToUi\(\)/,
    'a budget-exhausted catch-up window must resume the same day after yielding instead of failing the turn');
  assert.match(turnCore,/DAILY_WORKLOAD_CATCH_UP_NO_PROGRESS/,
    'a continuation that stops advancing checkpoints must fail safely instead of looping forever');
  assert.match(source,/publicationScope\.failed=true/,
    'failed daily work must not publish a partial turn');
});


test('daily stock-flow checkpoints reuse detached transaction snapshots without copying the same ledgers twice',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const captureStart=source.indexOf('function captureStockFlowPeriodHandler(cmd,ctx){');
  const captureEnd=source.indexOf('  function writeOffInventoryHandler',captureStart);
  assert.ok(captureStart>=0&&captureEnd>captureStart,'the canonical daily stock-flow checkpoint handler must exist');
  const capture=source.slice(captureStart,captureEnd);
  assert.match(capture,/existing=ctx\.stateTransaction\.get\('resource\.stockFlowPeriods'\)/,
    'the opening checkpoint must read one detached period-ledger snapshot');
  assert.match(capture,/periods=Array\.isArray\(existing\)\?existing:\[\]/,
    'the already-detached snapshot must be reused directly');
  assert.doesNotMatch(capture,/clone\(existing\)/,
    'the daily period ledger must not be deep-cloned a second time');
  assert.equal((capture.match(/get\('resource\.stockFlowPeriods'\)/g)||[]).length,1,
    'the daily opening checkpoint must read the period ledger exactly once');

  const invalidationStart=source.indexOf('function invalidateStockLossCoverage(ctx,source,turnNumber){');
  const invalidationEnd=source.indexOf('  function appendStockLoss',invalidationStart);
  const invalidation=source.slice(invalidationStart,invalidationEnd);
  assert.match(invalidation,/periodSnapshot=ctx\.stateTransaction\.get\('resource\.stockFlowPeriods'\)/);
  assert.doesNotMatch(invalidation,/clone\(ctx\.stateTransaction\.get/);

  const fiscalStart=source.indexOf('function fiscalHandler(cmd,ctx){');
  const fiscalEnd=source.indexOf('  function fiscalBatchHandler',fiscalStart);
  const fiscal=source.slice(fiscalStart,fiscalEnd);
  assert.equal((fiscal.match(/get\('finance\.resourceFiscalLedger'\)/g)||[]).length,1,
    'fiscal posting must reuse one detached ledger snapshot rather than fetch and clone it again');
});


test('daily economy publication reuses detached snapshots and delegates one defensive copy to StateTransaction',()=>{
  const economySource=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const transactionSource=readFileSync('omega_ministry_state_transaction.js','utf8');
  const finalizerStart=economySource.indexOf('function finalizeCountryProcessing(cid,prod){');
  const finalizerEnd=economySource.indexOf('  function processCountry(c,industrialResult){',finalizerStart);
  assert.ok(finalizerStart>=0&&finalizerEnd>finalizerStart,'country finalization must have a stable publication boundary');
  const finalizer=economySource.slice(finalizerStart,finalizerEnd);
  assert.match(finalizer,/publishTurnPublication\(publicationScope,\{[\s\S]*?\},true\)/,
    'finalizer-owned snapshots must be marked detached before the publication pass');

  const publicationStart=economySource.indexOf('function publishTurnPublication(scope,publication,alreadyDetached){');
  const publicationEnd=economySource.indexOf('  function recordOwner(c,done){',publicationStart);
  assert.ok(publicationStart>=0&&publicationEnd>publicationStart,'the publication helper must be present');
  const publication=economySource.slice(publicationStart,publicationEnd);
  assert.match(publication,/alreadyDetached&&Object\.prototype\.hasOwnProperty\.call\(publication,'industrialRuntime'\)\s*\?publication\.industrialRuntime/,
    'a trusted finalizer snapshot must not be cloned again');
  assert.match(publication,/label:'publish-offer-book'/);
  assert.match(publication,/label:'publish-economy-state'/);

  const handlerStart=economySource.indexOf('function economyPublishHandler(cmd,ctx){');
  const handlerEnd=economySource.indexOf('  function demandRuntimePublishHandler',handlerStart);
  const handler=economySource.slice(handlerStart,handlerEnd);
  assert.match(handler,/set\('economy\.industrialRuntime',p\.industrialRuntime\|\|\{\}\)/);
  assert.doesNotMatch(handler,/set\([^;]+clone\(p\./,
    'the transaction boundary already deep-copies the incoming publication payload');

  const offerStart=economySource.indexOf('function publishOffersHandler(cmd,ctx){');
  const offerEnd=economySource.indexOf('  function financeClearHandler',offerStart);
  const offerHandler=economySource.slice(offerStart,offerEnd);
  assert.match(offerHandler,/existing=ctx\.stateTransaction\.get\('trade\.offerBook'\)/);
  assert.doesNotMatch(offerHandler,/clone\(existing\)|clone\(p\.offers\)|clone\(x\)/,
    'the existing transaction snapshot and final set must provide the only copies');

  assert.match(transactionSource,/operations\.push\(\{op:'SET',path:p,before:clone\(existing\),after:clone\(value\)\}\)/,
    'StateTransaction.set must preserve detached ownership of each staged value');
  assert.match(transactionSource,/if\(operation\.op==='SET'\)cur\[leaf\]=clone\(operation\.after\)/,
    'committing a transaction must publish its own detached copy');
});


test('market offer publication builds batch, shipment, flow and event indexes once per country turn',()=>{
  const source=readFileSync('omega_resource_economy_runtime_v2.js','utf8');
  const helperStart=source.indexOf('function indexMarketObjectKeys(value){');
  const helperEnd=source.indexOf('  function marketFreeQuantity',helperStart);
  assert.ok(helperStart>=0&&helperEnd>helperStart,'the shared market-offer index builder must exist');
  const helperSource=source.slice(helperStart,helperEnd);
  const marketHelpers=vm.runInNewContext('(function(){'+helperSource+';return{buildMarketOfferContext,marketIndexedKey};})()',{
    Map,Array,Object,String,Number,
    tok:value=>String(value??'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_'),
    num:value=>value===null||value===undefined||value===''||typeof value==='boolean'
      ?null:(Number.isFinite(Number(value))?Number(value):null),
    consumptionLedgerMaps:()=>({reservedByBatch:{BATCH_A:2,BATCH_C:5}}),
    // The isolated source slice intentionally omits the runtime-level structural
    // logistics cache; return null to exercise the unchanged legacy fallback path.
    logisticsIndexForCountry:()=>null
  });
  const buildContext=marketHelpers.buildMarketOfferContext;
  const firstBatch={batchId:'BATCH_A',resourceId:'iron_ore',stage:'RAW',quantity:10};
  const state={
    batches:[
      firstBatch,
      {batchId:'BATCH_B',resourceId:'iron_ore',stage:'RAW',quantity:20},
      {batchId:'BATCH_A',resourceId:'copper_ore',stage:'RAW',quantity:99},
      {batchId:'BATCH_C',resourceId:'copper_ore',stage:'RAW',quantity:10}
    ],
    inventoryLots:{BATCH_A:{remainingQuantity:8}},
    industrialNetwork:{
      siteFlowLedger:[
        {batchId:'BATCH_A',flowStatus:'EARLY_NO_SITE'},
        {batchId:'BATCH_A',siteId:'SITE_FIRST',occurrenceKey:'OCC_FIRST',countryId:'BGD'},
        {batchId:'BATCH_A',siteId:'SITE_SECOND',occurrenceKey:'OCC_SECOND',countryId:'USA'},
        {batchId:'BATCH_B',countryId:'BGD'}
      ],
      shipments:[
        {batchId:'BATCH_A',resourceId:'iron_ore',quantity:3,status:'IN_TRANSIT'},
        {batchId:'BATCH_A',resourceId:'IRON ORE',quantity:4,status:'IN_TRANSIT'},
        {batchId:'BATCH_A',resourceId:'iron_ore',quantity:100,status:'DELIVERED'},
        {batchId:'BATCH_C',resourceId:'copper_ore',quantity:8,status:'IN_TRANSIT'}
      ],
      events:[
        {transactionId:'TX-1',outputQuantities:{iron_ore:2}},
        {transactionId:'TX-1',outputQuantities:{iron_ore:99}},
        {transactionId:'TX-2',outputQuantities:{copper_ore:1}}
      ]
    }
  };
  const ctx=buildContext(state,{'iron_ore':12,'IRON ORE':99,'iron ore':77},{'iron_ore':{authority:'FIRST'},'IRON ORE':{authority:'SECOND'}});
  assert.deepEqual(Array.from(ctx.batchesByResource.get('iron_ore')),[firstBatch,state.batches[1]],
    'resource groups preserve original batch order without cross-resource rows');
  assert.strictEqual(ctx.batchById.get('BATCH_A'),firstBatch,
    'batch ID lookup preserves the original first matching row');
  assert.equal(ctx.firstFlowByBatch.get('BATCH_A').flowStatus,'EARLY_NO_SITE',
    'general flow lookup preserves the original first matching row');
  assert.equal(ctx.firstSiteFlowByBatch.get('BATCH_A').siteId,'SITE_FIRST',
    'site lineage lookup preserves the first row satisfying the original site predicate');
  assert.equal(ctx.eventsByTransaction.get('TX-1').outputQuantities.iron_ore,2,
    'production event lookup preserves the original first matching event');
  assert.equal(ctx.reservationsByResource.get('iron_ore').get('BATCH_A'),9,
    'resource reservations combine the base reserved ledger with all matching in-transit shipments');
  assert.equal(marketHelpers.marketIndexedKey(ctx.marketPrices,'Iron Ore',ctx.marketPriceKeys),'iron_ore',
    'normalized key lookup preserves the first matching source key when no exact key exists');
  assert.equal(marketHelpers.marketIndexedKey(ctx.marketPrices,'iron ore',ctx.marketPriceKeys),'iron ore',
    'an exact source key retains priority over normalized first-match lookup');
  assert.equal(ctx.marketPriceMetaKeys.get('iron_ore'),'iron_ore',
    'market price metadata keys are indexed by normalized resource identity');
  assert.equal(ctx.reservationsByResource.get('copper_ore').get('BATCH_C'),13,
    'in-transit reservations remain isolated to their matching resource');
  assert.equal(ctx.reservationsByResource.get('iron_ore').has('BATCH_C'),false,
    'other resources do not leak their reservation into this offer group');

  const publishStart=source.indexOf('function publishOffers(c){');
  const publishEnd=source.indexOf('  function recordTradeOwnershipBlock',publishStart);
  const publish=source.slice(publishStart,publishEnd);
  assert.equal((publish.match(/buildMarketOfferContext\(resourceState,prices,/g)||[]).length,1,
    'one shared index must be built for the complete country offer publication');
  assert.match(publish,/marketFreeQuantity\(c,rid,aggregate,marketContext\)/);
  assert.match(publish,/resolvePriceWithProvenance\(c,rid,prices,marketContext\)/);
  assert.match(publish,/marketBatchAllocations\(c,rid,oq,marketContext\)/);
  assert.match(publish,/label:'market-offer-index-build'/);
  assert.match(publish,/label:'market-offer-candidate-build'/);
  assert.match(publish,/label:'market-offer-book-dispatch'/);

  const allocationStart=source.indexOf('function marketBatchAllocations(c,rid,requested,marketContext){');
  const allocationEnd=source.indexOf('  function publishOffers(c){',allocationStart);
  const allocation=source.slice(allocationStart,allocationEnd);
  assert.match(allocation,/marketContext\.batchById\.get\(id\)/);
  assert.match(allocation,/marketContext\.firstSiteFlowByBatch\.get\(id\)/);
  assert.match(allocation,/marketContext\.firstFlowByBatch\.get\(flowId\)/);
  assert.match(allocation,/marketContext\.reservationsByResource\.get\(tok\(rid\)\)/);
});
