import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const engineSource = await readFile(new URL('../omega_autonomous_national_trade_decision_engine_v1.js', import.meta.url), 'utf8');
const rules = JSON.parse(await readFile(new URL('../omega_autonomous_national_trade_decision_rules_v1.json', import.meta.url), 'utf8'));

test('production rollout enables the three bounded autonomous trade stages together', () => {
  assert.equal(rules.enabled, true);
  assert.equal(rules.autonomousProposals, true);
  assert.equal(rules.autonomousCounteroffers, true);
  assert.equal(rules.marketIntelligenceSyncEnabled, true);
  assert.equal(rules.scheduler.existingSchedulerOnly, true);
  assert.equal(rules.scheduler.playerCountryAutomation, false);
  assert.equal(rules.limits.maxCandidates, 3);
  assert.equal(rules.limits.maxResourceRows, 41);
  assert.equal(rules.policy.proposalDurationMonths, 36, 'NPC structural supply contracts default to three years');
  assert.equal(rules.limits.maxRelationshipCandidates, 15);
  assert.equal(rules.limits.maxProposalsPerCountryTurn, 1);
  assert.equal(rules.limits.maxCounterofferEvaluationsPerCountryTurn, 1);
});

function createRuntime(options = {}) {
  const state = {
    simulation: { turn: 1, session: { playerCountryId: 'USA' } },
    trade: {
      AUS: { importRequests: [], bilateralProposalOutbox: [], bilateralProposalInbox: [], bilateralContracts: [] },
      CAN: { importRequests: [], bilateralProposalOutbox: [], bilateralProposalInbox: [], bilateralContracts: [] },
      MEX: { importRequests: [], bilateralProposalOutbox: [], bilateralProposalInbox: [], bilateralContracts: [] }
    },
    economy: {
      AUS: { productionAssets: [], npcIndustryRuntimeV1: { lastFactoryDecision: null } },
      CAN: { productionAssets: [], npcIndustryRuntimeV1: { lastFactoryDecision: null } },
      MEX: { productionAssets: [], npcIndustryRuntimeV1: { lastFactoryDecision: null } }
    },
    resource: {
      AUS: {
        inventory: { iron_ore: 5 },
        demandRuntime: { byResource: options.demandRows === undefined ? {
          iron_ore: {
            resourceId: 'iron_ore', status: 'SHORTAGE', demandPerDay: 2,
            spendableStockAfter: 5, pendingImportQuantity: 0,
            unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30,
            procurementScore: 0.9, priority: 5, unmetDemand: 1
          }
        } : options.demandRows }
      },
      CAN: { inventory: {}, demandRuntime: { byResource: {} } },
      MEX: { inventory: {}, demandRuntime: { byResource: {} } }
    },
    foreign: {
      AUS: { relations: {
        CAN: { overall: 80, trade: 85, trust: 80, political: 75 },
        MEX: { overall: 70, trade: 70, trust: 70, political: 70 }
      } },
      CAN: { relations: { AUS: { overall: 80, trade: 85, trust: 80, political: 75 } } },
      MEX: { relations: { AUS: { overall: 70, trade: 70, trust: 70, political: 70 } } }
    }
  };
  if (options.noRelations) {
    state.foreign.AUS.relations = {};
    state.foreign.CAN.relations = {};
    state.foreign.MEX.relations = {};
  }
  if (options.contracts) state.trade.AUS.bilateralContracts = structuredClone(options.contracts);
  if (options.outbox) state.trade.AUS.bilateralProposalOutbox = structuredClone(options.outbox);
  if (options.industryDecision) state.economy.AUS.npcIndustryRuntimeV1.lastFactoryDecision = structuredClone(options.industryDecision);
  if (options.npcAggregate) state.economy.AUS.npcIndustryRuntimeV1 = structuredClone(options.npcAggregate);
  if (options.noNpcFactoryAssets === true) {
    Object.defineProperty(state.economy.AUS, 'productionAssets', {
      configurable: true,
      enumerable: true,
      get() { throw new Error('NPC_AGGREGATE_TRADE_MUST_NOT_READ_PRODUCTION_ASSETS'); }
    });
  }
  if (options.structuralProfiles) Object.entries(options.structuralProfiles).forEach(([countryId, profiles]) => {
    state.resource[countryId] = state.resource[countryId] || { inventory: {} };
    state.resource[countryId].demandRuntime = { byResource: structuredClone(profiles) };
  });

  const commandHandlers = new Map();
  const schedulerRegistrations = [];
  const dispatchLog = [];
  const reports = new Map();
  const metrics = { supplierCalls: 0, marketPriceCalls: 0, previewCalls: 0, proposalCalls: 0, syncCalls: 0, acceptCalls: 0, marketOfferCalls: 0, publishedOffers: [], demandCalls: {} };
  const key = (a, b) => a + '|' + b;

  const interop = {
    registerAction() {},
    registerCommandHandler(type, owner, handler) { commandHandlers.set(type, { owner, handler }); },
    dispatchCommand(owner, type, countryId, payload, metadata = {}) {
      dispatchLog.push({ owner, type, countryId, payload: structuredClone(payload), metadata });
      if (type === 'OMEGA_AUTONOMOUS_NATIONAL_TRADE_CHECKPOINT') {
        const registered = commandHandlers.get(type);
        assert.ok(registered, 'checkpoint command must be registered');
        const ctx = {
          countryId,
          stateTransaction: {
            get(path) {
              assert.equal(path, 'trade.autonomousNationalTradeDecision');
              return state.trade[countryId].autonomousNationalTradeDecision || null;
            },
            set(path, value) {
              assert.equal(path, 'trade.autonomousNationalTradeDecision');
              state.trade[countryId].autonomousNationalTradeDecision = structuredClone(value);
            }
          }
        };
        return { status: 'APPLIED', result: registered.handler({ payload }, ctx) };
      }
      if (type === 'OMEGA_BILATERAL_APPLY_RESPONSE') {
        const rows = state.trade[countryId].bilateralProposalOutbox;
        const row = rows.find(x => x.proposalId === payload.proposalId);
        assert.ok(row, 'counteroffer response must match an existing outbox proposal');
        row.decision = structuredClone(payload.review);
        row.status = payload.review.decision;
        row.lastResponseTurn = state.simulation.turn;
        return { status: 'APPLIED', result: { accepted: true, proposalId: row.proposalId, status: row.status } };
      }
      return { status: 'FAILED', reason: 'UNEXPECTED_COMMAND:' + type };
    }
  };

  const scheduler = {
    registerCountryHandler(id, handler, config) {
      schedulerRegistrations.push({ id, handler, config });
      return () => {};
    }
  };

  const bilateral = {
    getProposals(countryId) {
      const own = state.trade[countryId] || {};
      return {
        outbox: structuredClone(own.bilateralProposalOutbox || []),
        inbox: structuredClone(own.bilateralProposalInbox || [])
      };
    },
    getContracts(countryId) {
      return structuredClone((state.trade[countryId] || {}).bilateralContracts || []);
    },
    getBilateralTradeBalance(countryId, partnerId) {
      const completed = state.trade.AUS.bilateralContracts
        .filter(x => x.partnerCountryId === partnerId)
        .reduce((sum, row) => sum + (Number(row.completedDeliveries) || 0), 0);
      return { status: 'OBSERVED_SETTLEMENTS_ONLY', settledTransactionCount: completed, tradeBalance: 15 };
    },
    getMarketReport(countryId, partnerId) {
      return reports.get(key(countryId, partnerId)) || { status: 'NOT_SYNCED', report: null };
    },
    syncMarket(countryId, partnerId) {
      metrics.syncCalls++;
      reports.set(key(countryId, partnerId), {
        status: 'CURRENT',
        report: { snapshotId: 'TEST-MARKET-' + countryId + '-' + partnerId, generatedTurn: state.simulation.turn }
      });
      return { accepted: true, report: reports.get(key(countryId, partnerId)).report };
    },
    previewProposal(countryId, payload) {
      metrics.previewCalls++;
      if (options.previewResult) return structuredClone(options.previewResult);
      return {
        status: 'FEASIBLE', canSend: true, reason: 'CURRENT_STOCK_AND_PAYMENT_CAPACITY_OBSERVED',
        direction: payload.direction, resourceId: payload.resourceId,
        quantityPerDelivery: payload.quantityPerDelivery, marketSnapshotId: 'TEST'
      };
    },
    createProposal(countryId, payload) {
      metrics.proposalCalls++;
      const proposal = {
        proposalId: 'TEST-PROPOSAL-' + metrics.proposalCalls,
        requestorCountryId: countryId, targetCountryId: payload.targetCountryId,
        direction: payload.direction, resourceId: payload.resourceId,
        quantityPerDelivery: payload.quantityPerDelivery, unitPrice: payload.unitPrice,
        status: 'SENT', createdTurn: state.simulation.turn
      };
      state.trade[countryId].bilateralProposalOutbox.push(proposal);
      state.trade[payload.targetCountryId].bilateralProposalInbox.push({ ...proposal, inboxStatus: 'PENDING' });
      return { accepted: true, proposal };
    },
    acceptCounteroffer(countryId, proposalId) {
      metrics.acceptCalls++;
      const row = state.trade[countryId].bilateralProposalOutbox.find(x => x.proposalId === proposalId);
      row.status = 'ACCEPTED_COUNTER';
      return { accepted: true, status: 'ACTIVE', agreementId: 'TEST-AGREEMENT' };
    }
  };

  const market = {
    suppliers(resourceId, quantity, buyerId) {
      metrics.supplierCalls++;
      if (options.suppliers) return structuredClone(options.suppliers);
      return [
        { countryId: 'CAN', available: 100 },
        { countryId: 'MEX', available: 80 }
      ];
    },
    executableLocalPrice(countryId, resourceId) {
      metrics.marketPriceCalls++;
      if (options.priceMap && Object.prototype.hasOwnProperty.call(options.priceMap, countryId))
        return options.priceMap[countryId];
      return countryId === 'CAN' ? 10 : 12;
    }
  };
  if (options.structuralResources === true) {
    market.publishStructuralSurplusOffers = (countryId, profiles) => {
      metrics.marketOfferCalls++; metrics.publishedOffers.push({ countryId, profiles: structuredClone(profiles) });
      return { accepted: true, publishedOfferCount: profiles.length };
    };
    market.describeProduct = resourceId => ['iron_ore', 'gypsum', 'niobium', 'limestone'].includes(resourceId)
      ? { id: resourceId, productType: 'RAW_RESOURCE', unit: 'metric_tonne' }
      : { id: resourceId, productType: 'FACTORY_PRODUCT' };
    market.baselinePrice = resourceId => ({ status: 'KNOWN', resourceId, price: 100,
      numeraire: 'USD', source: 'TEST_GLOBAL_BASELINE' });
    market.localPriceFromUsd = (countryId, value) => Number(value) * (countryId === 'CAN' ? 2 : 1);
  }

  const trade = {
    relationScore(row) {
      const values = ['overall', 'trade', 'trust', 'political']
        .map(key => row[key] === undefined ? null : Number(row[key]) / 100).filter(x => x !== null);
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    },
    settlementValues(buyerId, sellerId, quantity, unitPrice) {
      if (options.fxUnavailable) return { buyerValue: null, sellerValue: null, fx: null };
      return { buyerValue: quantity * unitPrice, sellerValue: quantity * unitPrice, fx: 1 };
    }
  };

  const context = {
    console, setTimeout, clearTimeout, structuredClone,
    Game: { state },
    Omega: {
      MinistryInteroperability: interop,
      WorldSimulationScheduler: scheduler,
      BilateralTradeAgreementV1: bilateral,
      GlobalMarket: market,
      GlobalTrade: trade,
      ResourceNationalDemandRuntime: {
        evaluateDemand(countryId) {
          metrics.demandCalls[countryId] = (metrics.demandCalls[countryId] || 0) + 1;
          const rows = state.resource[countryId]?.demandRuntime?.byResource || {};
          return { countryId, turn: state.simulation.turn, status: 'ACTIVE',
            profiles: Object.keys(rows).map(key => structuredClone(rows[key])),
            mode: 'READ_ONLY', stateMutation: false };
        }
      },
      // The production planner now requires the authoritative aggregate runtime
      // before evaluating NPC trade. Test fixtures supply a checkpoint contract,
      // never individual factories or factory-production execution.
      AutonomousNpcIndustryRuntime: {
        async processCountry(countryId, options = {}) {
          const economy = state.economy[countryId] || (state.economy[countryId] = {});
          const prior = economy.npcIndustryRuntimeV1 || {};
          economy.npcIndustryRuntimeV1 = Object.assign({}, prior, {
            schemaVersion: '2.0.0',
            modelMode: 'AGGREGATE',
            countryId: countryId,
            lastProcessedTurn: Number(options.turn || state.simulation.turn || 1),
            inputFingerprint: prior.inputFingerprint || ('TEST-NPC-AGGREGATE-' + countryId),
            productionRows: prior.productionRows || {},
            balanceByResource: prior.balanceByResource || {},
            factoryInputRows: prior.factoryInputRows || {}
          });
          if (!state.resource[countryId]) state.resource[countryId] = { inventory: {}, demandRuntime: { byResource: {} } };
          if (!state.trade[countryId]) state.trade[countryId] = {
            importRequests: [], bilateralProposalOutbox: [], bilateralProposalInbox: [], bilateralContracts: []
          };
          return {
            status: 'COMPLETED', countryId,
            turn: Number(options.turn || state.simulation.turn || 1),
            modelMode: 'AGGREGATE'
          };
        }
      }
    },
    __OmegaGlobalCommercialBaselineIndex: options.commercialBaselineIndex,
    __OmegaGlobalCommercialBaselineShards: options.commercialBaselineShards,
    __OmegaAutonomousNationalTradeDecisionRules: options.pendingRules ? undefined : (() => {
      const configured = structuredClone(rules);
      if (options.readOnly === true || (options.enablePhase2 !== true && options.partialPhase2 !== true)) {
        configured.autonomousProposals = false;
        configured.autonomousCounteroffers = false;
        configured.marketIntelligenceSyncEnabled = false;
      } else if (options.enablePhase2 === true) {
        configured.autonomousProposals = true;
        configured.autonomousCounteroffers = true;
        configured.marketIntelligenceSyncEnabled = true;
      } else if (options.partialPhase2 === true) {
        configured.autonomousProposals = true;
        configured.autonomousCounteroffers = false;
        configured.marketIntelligenceSyncEnabled = false;
      }
      return configured;
    })(),
    fetch: options.pendingRules ? (() => new Promise(() => {})) : undefined,
    addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(engineSource, context, { filename: 'omega_autonomous_national_trade_decision_engine_v1.js' });

  return {
    context, state, bilateral, schedulerRegistrations, dispatchLog, metrics, reports,
    process: (countryId, turnNumber) => {
      state.simulation.turn = turnNumber;
      return context.Omega.AutonomousNationalTradeDecisionV1.processCountry(countryId, { turn: turnNumber });
    }
  };
}


test('defers NPC trade until an authoritative aggregate industry checkpoint is available', async () => {
  const runtime = createRuntime();
  delete runtime.context.Omega.AutonomousNpcIndustryRuntime;
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'DEFERRED');
  assert.equal(result.reason, 'NPC_AGGREGATE_INDUSTRY_RUNTIME_UNAVAILABLE');
  assert.equal(runtime.metrics.marketOfferCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.supplierCalls, 0);
});

test('structural raw-resource imports and exports use net production, relationship and fixed baseline without market price discovery', async () => {
  const profiles = {
    AUS: {
      iron_ore: { resourceId: 'iron_ore', demandPerDay: 50, productionPerDay: 1,
        spendableStockAfter: 500, pendingImportQuantity: 0, unresolvedImportRequestCount: 0 }
    },
    CAN: {
      iron_ore: { resourceId: 'iron_ore', demandPerDay: 50, productionPerDay: 89,
        spendableStockAfter: 1000, pendingImportQuantity: 0, unresolvedImportRequestCount: 0 }
    },
    MEX: {}
  };
  const importing = createRuntime({ enablePhase2: true, structuralResources: true, structuralProfiles: profiles });
  const importPlan = await importing.process('AUS', 1);
  assert.equal(importPlan.status, 'PLANNED');
  assert.equal(importPlan.phase, 'VALIDATE');
  assert.equal(importPlan.topCandidate.direction, 'IMPORT');
  assert.equal(importPlan.topCandidate.targetCountryId, 'CAN');
  assert.equal(importPlan.topCandidate.quantityPerDelivery, 1170,
    'a 49-tonne/day deficit is only matched to the supplier sustainable 39-tonne/day surplus over 30 days');
  assert.equal(importPlan.topCandidate.unitPrice, 200,
    'baseline USD 100 must be expressed in the Canadian supplier currency for contract settlement');
  assert.equal(importPlan.topCandidate.baselineUnitPriceUsd, 100);
  assert.equal(importPlan.topCandidate.priceModel, 'FIXED');
  assert.equal(importPlan.topCandidate.contractPurpose, 'STRUCTURAL_RESOURCE_SUPPLY');
  assert.equal(importing.metrics.supplierCalls, 0);
  assert.equal(importing.metrics.marketPriceCalls, 0);
  assert.equal(importing.metrics.syncCalls, 0);
  assert.equal(importing.metrics.proposalCalls, 0);
  assert.equal(importing.metrics.marketOfferCalls, 1);
  assert.equal(importing.metrics.publishedOffers[0].countryId, 'AUS');
  assert.equal(importing.metrics.publishedOffers[0].profiles[0].productionPerDay, 1);

  const exportingProfiles = {
    AUS: {
      iron_ore: { resourceId: 'iron_ore', demandPerDay: 50, productionPerDay: 89,
        spendableStockAfter: 1000, pendingImportQuantity: 0, unresolvedImportRequestCount: 0 }
    },
    CAN: {
      iron_ore: { resourceId: 'iron_ore', demandPerDay: 50, productionPerDay: 10,
        spendableStockAfter: 100, pendingImportQuantity: 0, unresolvedImportRequestCount: 0 }
    },
    MEX: {}
  };
  const exporting = createRuntime({ enablePhase2: true, structuralResources: true, structuralProfiles: exportingProfiles });
  const exportPlan = await exporting.process('AUS', 1);
  assert.equal(exportPlan.status, 'PLANNED');
  assert.equal(exportPlan.topCandidate.direction, 'EXPORT');
  assert.equal(exportPlan.topCandidate.targetCountryId, 'CAN');
  assert.equal(exportPlan.topCandidate.quantityPerDelivery, 1170);
  assert.equal(exporting.metrics.supplierCalls, 0);
  assert.equal(exporting.metrics.marketPriceCalls, 0);
  assert.equal(exporting.metrics.marketOfferCalls, 1);

  const contracted = createRuntime({
    enablePhase2: true, structuralResources: true, structuralProfiles: profiles,
    contracts: [{ agreementId: 'ACTIVE-IRON-ORE', partnerCountryId: 'CAN', role: 'BUYER',
      resourceId: 'iron_ore', quantityPerDelivery: 1470, intervalDays: 30, status: 'ACTIVE' }]
  });
  const coveredPlan = await contracted.process('AUS', 1);
  assert.equal(coveredPlan.status, 'HOLD',
    'an active long-term contract covering the whole daily deficit prevents a duplicate import proposal');
  assert.equal(contracted.metrics.proposalCalls, 0);
  assert.equal(contracted.metrics.supplierCalls, 0);
  assert.equal(contracted.metrics.marketPriceCalls, 0);
});




test('NPC aggregate factory products are published to the shared market without reading per-factory assets', async () => {
  const industry = {
    schemaVersion: '2.0.0',
    modelMode: 'AGGREGATE',
    countryId: 'AUS',
    productionRows: {
      steel: { resourceId: 'steel', quantityPerDay: 80, unit: 'metric_tonne',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' },
      alloy_steel: { resourceId: 'alloy_steel', quantityPerDay: 30, unit: 'SIMULATION_RESOURCE_UNIT',
        tradeComparable: true, status: 'CALCULATED_SIMULATION_OUTPUT' }
    },
    rawProductionRows: {
      gypsum: { resourceId: 'gypsum', quantityPerDay: 40, unit: 'metric_tonne',
        tradeComparable: true, status: 'OBSERVED_NATIONAL_RESOURCE_PRODUCTION' },
      niobium: { resourceId: 'niobium', quantityPerDay: 30, unit: 'metric_tonne',
        tradeComparable: true, status: 'OBSERVED_NATIONAL_RESOURCE_PRODUCTION' },
      limestone: { resourceId: 'limestone', quantityPerDay: 25, unit: 'metric_tonne',
        tradeComparable: true, status: 'OBSERVED_NATIONAL_RESOURCE_PRODUCTION' }
    },
    populationConsumptionRows: {
      gypsum: { resourceId: 'gypsum', quantityPerDay: null, status: 'NOT_APPLICABLE_TO_POPULATION' },
      niobium: { resourceId: 'niobium', quantityPerDay: null, status: 'NOT_APPLICABLE_TO_POPULATION' },
      limestone: { resourceId: 'limestone', quantityPerDay: null, status: 'NOT_APPLICABLE_TO_POPULATION' }
    },
    factoryInputRows: {
      niobium: { resourceId: 'niobium', quantityPerDay: 10, unit: 'metric_tonne', status: 'CALCULATED' }
    },
    balanceByResource: {
      steel: { resourceId: 'steel', productionPerDay: 80, overlapSafeDemandPerDay: 20,
        balancePerDay: 60, unit: 'metric_tonne', status: 'SURPLUS',
        demandOverlapPolicy: 'MAX_POPULATION_AND_FACTORY_INPUT_NOT_SUM' },
      alloy_steel: { resourceId: 'alloy_steel', productionPerDay: 30,
        overlapSafeDemandPerDay: null, balancePerDay: null, unit: 'SIMULATION_RESOURCE_UNIT',
        status: 'INCOMPLETE_EVIDENCE' },
      gypsum: { resourceId: 'gypsum', productionPerDay: 40, overlapSafeDemandPerDay: null,
        balancePerDay: null, unit: 'metric_tonne', status: 'INCOMPLETE_EVIDENCE' },
      niobium: { resourceId: 'niobium', productionPerDay: 30, overlapSafeDemandPerDay: 10,
        balancePerDay: 20, unit: 'metric_tonne', status: 'SURPLUS',
        demandOverlapPolicy: 'MAX_POPULATION_AND_FACTORY_INPUT_NOT_SUM' },
      limestone: { resourceId: 'limestone', productionPerDay: 25, overlapSafeDemandPerDay: null,
        balancePerDay: null, unit: 'metric_tonne', status: 'INCOMPLETE_EVIDENCE' }
    }
  };
  const demandRows = {
    iron_ore: { resourceId: 'iron_ore', status: 'SHORTAGE', demandPerDay: 2,
      productionPerDay: 1, spendableStockAfter: 5, pendingImportQuantity: 0,
      unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30, procurementScore: 0.9, priority: 5 },
    gypsum: { resourceId: 'gypsum', status: 'SURPLUS', demandPerDay: 0,
      productionPerDay: 40, spendableStockAfter: 10, pendingImportQuantity: 0,
      unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30, procurementScore: 0, priority: 1 }
  };
  const harness = createRuntime({
    enablePhase2: true, structuralResources: true, npcAggregate: industry,
    noNpcFactoryAssets: true, demandRows
  });
  await harness.process('AUS', 1);
  assert.equal(harness.metrics.marketOfferCalls, 1,
    'the NPC aggregate visit must publish one combined shared-market profile snapshot');
  const profiles = harness.metrics.publishedOffers[0].profiles;
  const steel = profiles.find(row => row.resourceId === 'steel');
  assert.ok(steel, 'finished factory products must be included alongside raw-resource demand');
  assert.equal(steel.productionPerDay, 80);
  assert.equal(steel.demandPerDay, 20);
  assert.equal(steel.unit, 'metric_tonne');
  const alloy = profiles.find(row => row.resourceId === 'alloy_steel');
  assert.ok(alloy, 'factory products without a declared household or downstream use remain listed as available supply');
  assert.equal(alloy.productionPerDay, 30);
  assert.equal(alloy.demandPerDay, 0);
  assert.equal(alloy.demandEvidence, 'NO_MODELED_DOMESTIC_DEMAND');
  const gypsumRows = profiles.filter(row => row.resourceId === 'gypsum');
  assert.equal(gypsumRows.length, 1,
    'a raw resource already present in National Demand must not be published twice');
  const gypsum = gypsumRows[0];
  assert.equal(gypsum.productionPerDay, 40);
  assert.equal(gypsum.demandPerDay, 0);
  const niobium = profiles.find(row => row.resourceId === 'niobium');
  assert.ok(niobium, 'factory-input-only minerals must remain available to the shared market');
  assert.equal(niobium.productionPerDay, 30);
  assert.equal(niobium.demandPerDay, 10,
    'known downstream factory input demand must be retained even when household demand does not apply');
  const limestone = profiles.find(row => row.resourceId === 'limestone');
  assert.ok(limestone, 'raw products with no demand-runtime row must still be listed from the aggregate production snapshot');
  assert.equal(limestone.productionPerDay, 25);
  assert.equal(limestone.demandPerDay, 0);
  assert.equal(limestone.demandEvidence, 'NO_MODELED_DOMESTIC_DEMAND');
  assert.equal(harness.metrics.supplierCalls, 0,
    'aggregate finished goods do not require a separate per-country supplier scan');
});

test('planned factory recipe inputs feed the existing bounded NPC import planner before a new factory is commissioned', async () => {
  const profiles = {
    AUS: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:0, productionPerDay:5,
        spendableStockAfter:0, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    CAN: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:50, productionPerDay:89,
        spendableStockAfter:1000, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    MEX: {}
  };
  const runtime = createRuntime({
    enablePhase2:true, structuralResources:true, structuralProfiles:profiles,
    industryDecision:{
      status:'WAITING_FOR_INPUT_SUPPLY',
      inputEvidence:[{
        resourceId:'iron_ore',dailyNeed:20,status:'SHORTAGE',
        domesticProductionPerDay:5,existingDemandPerDay:0,stock:0
      }]
    }
  });
  const plan = await runtime.process('AUS',1);
  assert.equal(plan.status,'PLANNED');
  assert.equal(plan.topCandidate.direction,'IMPORT');
  assert.equal(plan.topCandidate.targetCountryId,'CAN');
  assert.equal(plan.topCandidate.quantityPerDelivery,450,
    'the planned factory consumes 20 tonnes/day; existing production supplies 5, so the 15-tonne/day gap is sourced over 30 days');
  assert.equal(runtime.metrics.supplierCalls,0,
    'planned factory inputs reuse structural production evidence and do not trigger a supplier price scan');
  assert.equal(runtime.metrics.marketPriceCalls,0);
});


test('planned factory inputs remain unknown and are not sourced without observed production evidence', async () => {
  const profiles = {
    AUS: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:0, productionPerDay:null,
        spendableStockAfter:0, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    CAN: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:50, productionPerDay:89,
        spendableStockAfter:1000, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    MEX: {}
  };
  const runtime = createRuntime({
    enablePhase2:true, structuralResources:true, structuralProfiles:profiles,
    industryDecision:{
      status:'WAITING_FOR_INPUT_SUPPLY',
      inputEvidence:[{
        resourceId:'iron_ore',dailyNeed:20,status:'SHORTAGE',
        domesticProductionPerDay:null,existingDemandPerDay:0,stock:0
      }]
    }
  });
  const plan = await runtime.process('AUS',1);
  assert.equal(plan.status,'HOLD',
    'unknown production evidence must not become a fabricated import or export offer');
  assert.equal(runtime.metrics.proposalCalls,0);
});

test('factory construction BOM shortfalls feed the existing NPC import planner over the procurement horizon', async () => {
  const profiles = {
    AUS: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:0, productionPerDay:0,
        spendableStockAfter:0, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    CAN: {
      iron_ore: { resourceId:'iron_ore', demandPerDay:50, productionPerDay:89,
        spendableStockAfter:1000, pendingImportQuantity:0, unresolvedImportRequestCount:0 }
    },
    MEX: {}
  };
  const runtime = createRuntime({
    enablePhase2:true, structuralResources:true, structuralProfiles:profiles,
    industryDecision:{
      status:'WAITING_FOR_CONSTRUCTION_MATERIALS',
      constructionMaterials:[{
        resourceId:'iron_ore',required:20,available:0,shortfall:20,
        sufficient:false,unit:'SIMULATION_RESOURCE_UNIT'
      }]
    }
  });

  const plan = await runtime.process('AUS',1);
  assert.equal(plan.status,'PLANNED');
  assert.equal(plan.topCandidate.direction,'IMPORT');
  assert.equal(plan.topCandidate.resourceId,'iron_ore');
  assert.equal(plan.topCandidate.targetCountryId,'CAN');
  assert.ok(Math.abs(plan.topCandidate.quantityPerDelivery - 20) < 1e-5,
    'a one-off 20-unit BOM shortfall is spread across 30 sourcing days, then consolidated back into the 20-unit import gap; actual=' +
      plan.topCandidate.quantityPerDelivery);
  assert.equal(runtime.metrics.supplierCalls,0);
  assert.equal(runtime.metrics.marketPriceCalls,0);
});

test('global commercial baseline expands NPC trade partners and only ranks live market evidence', async () => {
  const baselineIndex = {
    schemaVersion: 1,
    datasetId: 'OMEGA_GLOBAL_COMMERCIAL_BASELINE_V1',
    countryCount: 197,
    commodityCount: 185,
    countries: {
      AUS: { majorPartners: [['CAN', 50], ['MEX', 50]] },
      CAN: { majorPartners: [['AUS', 70]] },
      MEX: { majorPartners: [['AUS', 70]] }
    },
    commodityToShard: { iron_ore: '01' },
    shards: [{ id: '01', file: 'omega_global_commercial_baseline_v1_part_01.json' }]
  };
  const shard = {
    schemaVersion: 1,
    datasetId: 'OMEGA_GLOBAL_COMMERCIAL_BASELINE_V1',
    shardId: '01',
    commodityCount: 1,
    commodities: {
      iron_ore: {
        productType: 'RAW_RESOURCE',
        productRole: 'INDUSTRIAL_INTERMEDIATE',
        countries: {
          AUS: {
            supplierPartners: [['MEX', 90], ['CAN', 10]],
            buyerMarkets: []
          }
        }
      }
    }
  };
  const runtime = createRuntime({
    enablePhase2: true,
    noRelations: true,
    priceMap: { CAN: 10, MEX: 10 },
    commercialBaselineIndex: baselineIndex,
    commercialBaselineShards: { '01': shard }
  });

  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.topCandidate.direction, 'IMPORT');
  assert.equal(result.topCandidate.targetCountryId, 'MEX',
    'commodity-specific supplier share breaks equal-price ties in the controlled Phase 2 planner');
  assert.equal(runtime.metrics.supplierCalls, 1, 'the controlled Phase 2 planner queries the live supplier authority once');
  assert.equal(runtime.metrics.marketPriceCalls > 0, true, 'a cleared live market price is still required');
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.deepEqual(runtime.state.resource.AUS.inventory, { iron_ore: 5 },
    'baseline profiles do not create or credit inventory');
  assert.equal(runtime.state.trade.AUS.importRequests.length, 0);
  const diagnostics = runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics();
  assert.equal(diagnostics.commercialBaselineStatus, 'READY');
  assert.equal(diagnostics.commercialBaselineLoadedShardCount, 1);
});



test('the selected player country receives one reserved partner slot without enabling player automation', async () => {
  const basePartners = ['CAN','MEX','CHN','DEU','JPN','IND','FRA','GBR','RUS','ARE','SAU','KOR','ITA','NLD','ESP'];
  const baselineIndex = {
    schemaVersion: 1,
    datasetId: 'OMEGA_GLOBAL_COMMERCIAL_BASELINE_V1',
    countryCount: 197,
    commodityCount: 185,
    countries: { AUS: { tradePartners: basePartners.map(id => [id, 100]) } },
    commodityToShard: { iron_ore: '01' },
    shards: [{ id: '01', file: 'omega_global_commercial_baseline_v1_part_01.json' }]
  };
  const runtime = createRuntime({
    enablePhase2: true,
    noRelations: true,
    commercialBaselineIndex: baselineIndex,
    suppliers: [
      { countryId: 'USA', available: 100 },
      { countryId: 'CAN', available: 100 },
      { countryId: 'MEX', available: 100 }
    ],
    priceMap: { USA: 1, CAN: 10, MEX: 12 }
  });
  const partners = runtime.context.Omega.AutonomousNationalTradeDecisionV1.getCommercialPartners('AUS');
  assert.equal(partners.length, 15);
  assert.equal(partners.some(row => row[0] === 'USA'), true);
  assert.deepEqual(basePartners, ['CAN','MEX','CHN','DEU','JPN','IND','FRA','GBR','RUS','ARE','SAU','KOR','ITA','NLD','ESP'],
    'dynamic player insertion must not mutate the persisted baseline');

  const npcPlan = await runtime.process('AUS', 1);
  assert.equal(npcPlan.status, 'PLANNED');
  assert.equal(npcPlan.topCandidate.targetCountryId, 'USA',
    'the selected player remains reachable after 14 stronger NPC partner scores fill the other slots');
  assert.equal(runtime.metrics.proposalCalls, 0, 'planning does not execute a trade proposal immediately');

  const playerPlan = await runtime.process('USA', 1);
  assert.equal(playerPlan.status, 'SKIPPED');
  assert.equal(playerPlan.reason, 'PLAYER_COUNTRY_AUTOMATION_DISABLED');
  assert.equal(runtime.metrics.proposalCalls, 0);
});

test('registers only on the existing ACTIVE/MACRO scheduler and never schedules the player country', async () => {
  const runtime = createRuntime();
  assert.equal(runtime.schedulerRegistrations.length, 1);
  assert.deepEqual(Array.from(runtime.schedulerRegistrations[0].config.tiers), ['ACTIVE', 'MACRO']);
  assert.equal(runtime.schedulerRegistrations[0].config.priority, 75);

  const result = await runtime.process('USA', 1);
  assert.equal(result.status, 'SKIPPED');
  assert.equal(result.reason, 'PLAYER_COUNTRY_AUTOMATION_DISABLED');
  assert.equal(runtime.metrics.proposalCalls, 0);

  const diag = runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics();
  assert.equal(diag.createsIndependentScheduler, false);
  assert.equal(diag.usesTimersOrAnimationLoop, false);
  assert.equal(diag.playerCountryAutomation, false);
});

test('explicit read-only mode publishes national trade intents without sending proposals', async () => {
  const runtime = createRuntime({readOnly:true});
  const productionDiag = runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics();
  assert.equal(productionDiag.rolloutMode, 'READ_ONLY_PLANNER');
  assert.equal(productionDiag.autonomousProposals, false);
  assert.equal(productionDiag.autonomousCounteroffers, false);
  assert.equal(productionDiag.marketIntelligenceSyncEnabled, false);
  runtime.state.resource.AUS.demandRuntime.byResource.copper_ore = {
    resourceId: 'copper_ore', status: 'SHORTAGE', demandPerDay: 1,
    spendableStockAfter: 29, pendingImportQuantity: 0,
    unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30,
    procurementScore: 0.5, priority: 3, unmetDemand: 1
  };

  const planned = await runtime.process('AUS', 1);
  assert.equal(planned.status, 'PLANNED_READ_ONLY');
  assert.equal(planned.phase, 'PLAN');
  assert.equal(planned.candidateCount, 2);
  assert.equal(runtime.metrics.supplierCalls, 0,
    'read-only national intent publication must not scan the global supplier roster');
  assert.equal(runtime.metrics.marketPriceCalls, 0,
    'national statements do not quote sellers before the player responds');
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.previewCalls, 0);

  const plan = runtime.context.Omega.AutonomousNationalTradeDecisionV1.getDecisionPlan('AUS');
  assert.equal(plan.phase, 'PLAN');
  assert.ok(plan.candidates.length > 0);
  assert.ok(plan.candidates.every(row => ['IMPORT', 'EXPORT'].includes(row.direction)));
  assert.ok(plan.candidates.every(row => row.targetCountryId === null && row.unitPrice === null &&
    Number(row.quantityPerDelivery) > 0),
    'production statements describe national needs/surplus without assigning a foreign counterparty or price');
  assert.equal(runtime.state.trade.AUS.autonomousNationalTradeDecision.phase, 'PLAN');

  const sameTurn = await runtime.process('AUS', 1);
  assert.equal(sameTurn.status, 'ALREADY_PROCESSED');
  const nextDay = await runtime.process('AUS', 2);
  assert.equal(nextDay.status, 'HOLD');
  assert.equal(nextDay.reason, 'DECISION_COOLDOWN_ACTIVE');
  assert.equal(runtime.metrics.supplierCalls, 0, 'the read-only plan is reused during its cooldown');
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.previewCalls, 0);
  assert.deepEqual(
    runtime.context.Omega.AutonomousNationalTradeDecisionV1.getDecisionPlan('AUS').candidates,
    plan.candidates,
    'the saved national intention remains available to the player without a new proposal or market sync'
  );
});


test('explicit read-only mode saves a ranked plan without syncing market data or sending proposals', async () => {
  const runtime = createRuntime({ readOnly: true });
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'PLANNED_READ_ONLY');
  assert.equal(result.phase, 'PLAN');
  assert.ok(result.candidateCount > 0);
  assert.equal(runtime.metrics.supplierCalls, 0);
  assert.equal(runtime.metrics.marketPriceCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.previewCalls, 0);
  const plan = runtime.context.Omega.AutonomousNationalTradeDecisionV1.getDecisionPlan('AUS');
  assert.equal(plan.phase, 'PLAN');
  assert.ok(plan.candidates.length > 0);
  assert.ok(plan.candidates.every(row => row.targetCountryId === null && row.unitPrice === null));
  const diag = runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics();
  assert.equal(diag.rolloutMode, 'READ_ONLY_PLANNER');
  assert.equal(diag.autonomousProposals, false);
  assert.equal(diag.autonomousCounteroffers, false);
  assert.equal(diag.marketIntelligenceSyncEnabled, false);
});


test('macro refresh persists a public EOI without consuming the trade planner turn or its contract cooldown', async () => {
  const runtime = createRuntime({
    demandRows:{
      iron_ore:{
        resourceId:'iron_ore', demandPerDay:10, productionPerDay:0,
        spendableStockAfter:5, pendingImportQuantity:0, unresolvedImportRequestCount:0,
        stockCoverageTargetDays:30, unit:'metric_tonne', priority:10
      }
    }
  });
  const api = runtime.context.Omega.AutonomousNationalTradeDecisionV1;

  const refreshed = api.refreshPublicIntents('AUS',{turn:1});
  assert.equal(refreshed.status,'REFRESHED');
  assert.equal(refreshed.publicIntentCount,1);
  assert.equal(refreshed.publicIntents[0].direction,'IMPORT');

  const checkpoint = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.equal(checkpoint.lastProcessedTurn,-1,
    'the macro EOI projection must not mark the autonomous contract planner as processed');
  assert.equal(checkpoint.phase,'PLAN');
  assert.deepEqual(checkpoint.plan.candidates,[],
    'public EOI refresh must not create or replace the structural contract/proposal queue');
  assert.equal(checkpoint.plan.publicIntentsUpdatedTurn,1);
  assert.equal(checkpoint.plan.publicIntents[0].resourceId,'iron_ore');
  assert.equal(runtime.metrics.proposalCalls,0);
  assert.equal(runtime.metrics.syncCalls,0);

  const duplicate = api.refreshPublicIntents('AUS',{turn:1});
  assert.equal(duplicate.status,'ALREADY_CURRENT',
    'replaying the same macro turn must not write another public EOI checkpoint');
  assert.equal(runtime.state.trade.AUS.autonomousNationalTradeDecision.lastProcessedTurn,-1);

  const planner = await runtime.process('AUS',1);
  assert.equal(planner.status,'PLANNED_READ_ONLY',
    'the independent Trade planner must still get its own turn visit after the macro EOI projection');
  assert.equal(runtime.state.trade.AUS.autonomousNationalTradeDecision.lastProcessedTurn,1);
  assert.ok(runtime.state.trade.AUS.autonomousNationalTradeDecision.plan.candidates.length > 0);
  assert.equal(runtime.metrics.proposalCalls,0);
  assert.equal(runtime.metrics.syncCalls,0);
});

test('macro EOI reuses committed national-demand rows and skips duplicate-turn recalculation', () => {
  const runtime = createRuntime({
    demandRows:{
      iron_ore:{
        resourceId:'iron_ore', demandPerDay:10, productionPerDay:0,
        spendableStockAfter:5, pendingImportQuantity:0, unresolvedImportRequestCount:0,
        stockCoverageTargetDays:30, unit:'metric_tonne', priority:10
      }
    }
  });
  const api = runtime.context.Omega.AutonomousNationalTradeDecisionV1;
  // The committed NPC snapshot is self-sufficient; public EOI must not require
  // the separate read-only evaluator to be loaded in this path.
  delete runtime.context.Omega.ResourceNationalDemandRuntime.evaluateDemand;
  const snapshot = {
    countryId:'AUS', turn:1, status:'ACTIVE',
    profiles:[{
      resourceId:'iron_ore', demandPerDay:10, productionPerDay:0,
      spendableStockAfter:5, pendingImportQuantity:0, unresolvedImportRequestCount:0,
      stockCoverageTargetDays:30, unit:'metric_tonne', priority:10
    }]
  };
  const refreshed = api.refreshPublicIntents('AUS',{turn:1,demandSnapshot:snapshot});
  assert.equal(refreshed.status,'REFRESHED');
  assert.equal(refreshed.publicIntentCount,1);
  assert.equal(refreshed.publicIntents[0].direction,'IMPORT');
  assert.equal(runtime.metrics.demandCalls.AUS || 0,0,
    'committed same-country demand rows must bypass read-only evaluateDemand');

  const duplicate = api.refreshPublicIntents('AUS',{turn:1});
  assert.equal(duplicate.status,'ALREADY_CURRENT');
  assert.equal(runtime.metrics.demandCalls.AUS || 0,0,
    'same-turn EOI replay must return before demand evaluation');
});

test('keeps raw-resource national import/export intents visible separately from structural trade actions', async () => {
  const runtime = createRuntime({
    enablePhase2:true,
    structuralResources:true,
    noRelations:true,
    demandRows:{
      iron_ore:{
        resourceId:'iron_ore', demandPerDay:10, productionPerDay:0,
        spendableStockAfter:5, pendingImportQuantity:0, unresolvedImportRequestCount:0,
        stockCoverageTargetDays:30, unit:'metric_tonne', priority:10
      },
      gypsum:{
        resourceId:'gypsum', demandPerDay:0, productionPerDay:10,
        spendableStockAfter:150, pendingImportQuantity:0, unresolvedImportRequestCount:0,
        stockCoverageTargetDays:30, unit:'metric_tonne', priority:8
      }
    }
  });

  const result = await runtime.process('AUS',1);
  assert.notEqual(result.status,'FAILED');
  const checkpoint = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.ok(checkpoint && checkpoint.plan, 'the NPC trade review must persist its plan');
  const publicIntents = checkpoint.plan.publicIntents;
  assert.ok(Array.isArray(publicIntents), 'the checkpoint must persist a separate public-intent projection');
  assert.deepEqual(publicIntents.map(row=>row.direction).sort(),['EXPORT','IMPORT']);
  assert.ok(publicIntents.every(row =>
    row.source === 'NATIONAL_DEMAND_RUNTIME' &&
    row.evidence?.publication === 'READ_ONLY_NATIONAL_INTENT' &&
    row.targetCountryId === null &&
    !row.contractPurpose && !row.contractId && !row.proposalId
  ), 'public intents must remain read-only, destination-open statements rather than structural contracts');
  assert.equal(publicIntents.find(row=>row.resourceId==='iron_ore')?.direction,'IMPORT');
  assert.equal(publicIntents.find(row=>row.resourceId==='gypsum')?.direction,'EXPORT');
  assert.equal(publicIntents.find(row=>row.resourceId==='gypsum')?.evidence?.demand,'KNOWN_ZERO',
    'a known zero-demand resource with observed spendable stock must publish an export offer');
  assert.equal(runtime.metrics.proposalCalls,0, 'publishing an EOI must not send a bilateral proposal');
  assert.equal(runtime.metrics.syncCalls,0, 'publishing an EOI must not trigger market-intelligence sync');

  const exposed = runtime.context.Omega.AutonomousNationalTradeDecisionV1.getDecisionPlan('AUS');
  assert.deepEqual(
    JSON.parse(JSON.stringify(exposed.publicIntents)),
    JSON.parse(JSON.stringify(publicIntents)),
    'the read-only diagnostic API must expose the exact persisted public intent list');
});

test('refreshes public national import/export intents on every country visit without resetting the proposal cooldown', async () => {
  const runtime = createRuntime({
    demandRows:{
      iron_ore:{
        resourceId:'iron_ore', demandPerDay:10, productionPerDay:0,
        spendableStockAfter:5, pendingImportQuantity:0, unresolvedImportRequestCount:0,
        stockCoverageTargetDays:30, unit:'metric_tonne', priority:10
      }
    }
  });

  await runtime.process('AUS',1);
  const first = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.equal(first.plan.publicIntentsUpdatedTurn,1);
  assert.equal(first.plan.publicIntents[0]?.direction,'IMPORT');
  const originalPlanTurn = first.plan.createdTurn;
  const originalCooldown = first.nextDecisionTurn;

  runtime.state.resource.AUS.demandRuntime.byResource.iron_ore.spendableStockAfter = 1000;
  const result = await runtime.process('AUS',2);
  const refreshed = runtime.state.trade.AUS.autonomousNationalTradeDecision;

  assert.equal(result.status,'HOLD',
    'the existing national contract decision remains on cooldown');
  assert.equal(refreshed.plan.createdTurn,originalPlanTurn,
    'refreshing the public EOI must not rebuild or restart the authoritative contract plan');
  assert.equal(refreshed.nextDecisionTurn,originalCooldown,
    'public EOI refresh must not reset the 25-turn proposal/contract cooldown');
  assert.equal(refreshed.plan.publicIntentsUpdatedTurn,2);
  assert.equal(refreshed.plan.publicIntents[0]?.direction,'EXPORT',
    'the Market EOI must reflect the newly observed domestic stock surplus on Day 2');
  assert.equal(runtime.metrics.proposalCalls,0);
  assert.equal(runtime.metrics.syncCalls,0);
});

test('backfills public import/export intents into an existing Day 5 checkpoint without rebuilding its contract queue', async () => {
  const runtime = createRuntime({ structuralResources:true });
  const savedStructuralCandidate = {
    direction:'IMPORT', targetCountryId:'CAN', resourceId:'iron_ore',
    quantityPerDelivery:450, unitPrice:100, source:'SUSTAINABLE_NATURAL_RESOURCE_PRODUCTION',
    contractPurpose:'STRUCTURAL_RESOURCE_SUPPLY', contractId:'STRUCTURAL-AUS-IRON'
  };
  runtime.state.trade.AUS.autonomousNationalTradeDecision = {
    schemaVersion:'1.0.0', countryId:'AUS', revision:7, lastProcessedTurn:5,
    phase:'VALIDATE',
    plan:{createdTurn:5,candidates:[structuredClone(savedStructuralCandidate)]},
    candidateIndex:0, nextDecisionTurn:0, counterofferRetryById:{},
    partnerExperience:{}, history:[], lastDecision:{turn:5,status:'WAITING',reason:'LEGACY_STRUCTURAL_VALIDATION'}
  };

  const result = await runtime.process('AUS',5);
  assert.equal(result.status,'PUBLIC_INTENTS_MIGRATED',
    'a saved plan already processed this turn must still persist the missing UI projection');
  const migrated = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.ok(Array.isArray(migrated.plan.publicIntents));
  assert.ok(migrated.plan.publicIntents.some(row =>
    row.resourceId === 'iron_ore' && row.direction === 'IMPORT' &&
    row.evidence?.publication === 'READ_ONLY_NATIONAL_INTENT'
  ), 'the existing country demand snapshot must backfill an import request immediately');
  assert.deepEqual(migrated.plan.candidates,[savedStructuralCandidate],
    'the structural contract queue and its authority fields must remain untouched');
  assert.equal(runtime.metrics.proposalCalls,0);
  assert.equal(runtime.metrics.syncCalls,0);
  assert.ok(migrated.revision > 7, 'the backfill must be persisted through the Trade Ministry checkpoint');
});

test('migrates pending autonomous checkpoints to preserved player-facing national intents', async () => {
  const runtime = createRuntime();
  const savedCandidates = [{
    direction:'EXPORT', targetCountryId:'USA', resourceId:'copper_ore',
    quantityPerDelivery:18, unitPrice:9, priorityScore:88, source:'PARTNER_DEMAND_RUNTIME'
  }];
  runtime.state.trade.AUS.autonomousNationalTradeDecision = {
    schemaVersion:'1.0.0', countryId:'AUS', revision:7, lastProcessedTurn:4,
    phase:'VALIDATE', plan:{createdTurn:4,candidates:structuredClone(savedCandidates)},
    candidateIndex:0, nextDecisionTurn:0, counterofferRetryById:{},
    partnerExperience:{}, history:[], lastDecision:{turn:4,status:'WAITING',reason:'LEGACY_PENDING_PROPOSAL'}
  };

  const result = await runtime.process('AUS', 5);
  assert.equal(result.status, 'HOLD');
  assert.equal(result.reason, 'DECISION_COOLDOWN_ACTIVE');
  const checkpoint = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.equal(checkpoint.phase, 'PLAN');
  assert.equal(checkpoint.nextDecisionTurn, 30);
  assert.deepEqual(checkpoint.plan.candidates, savedCandidates,
    'pending terms remain visible as an NPC national intent rather than being deleted');
  assert.equal(runtime.metrics.supplierCalls, 0,
    'migrating the saved plan must not re-run demand or scan the supplier roster');
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.previewCalls, 0);
});


test('rejects a partially enabled Phase 2 rules configuration', async () => {
  const runtime = createRuntime({ partialPhase2: true });
  const result = await runtime.context.Omega.AutonomousNationalTradeDecisionV1.prepare();
  assert.equal(result.status, 'UNAVAILABLE');
  assert.match(result.reason, /RULES_INVALID/);
  const visit = await runtime.process('AUS', 1);
  assert.equal(visit.status, 'DEFERRED');
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
});

test('does not block the world-turn scheduler while offline rules are still loading', async () => {
  const runtime = createRuntime({ pendingRules: true });
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'DEFERRED');
  assert.equal(result.reason, 'AUTONOMOUS_TRADE_RULES_LOADING');
  assert.equal(runtime.metrics.supplierCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.metrics.proposalCalls, 0);
});

test('ranks national import gaps against the engine 30-day coverage policy, not the player cache score', async () => {
  const runtime = createRuntime({ enablePhase2: true });
  runtime.state.resource.AUS.demandRuntime.byResource.copper_ore = {
    resourceId: 'copper_ore', status: 'BALANCED', demandPerDay: 1,
    spendableStockAfter: 28, pendingImportQuantity: 0,
    unresolvedImportRequestCount: 0, stockCoverageTargetDays: 3,
    procurementScore: 0, priority: 5
  };
  runtime.state.resource.AUS.demandRuntime.byResource.iron_ore.procurementScore = 0;
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.topCandidate.resourceId, 'iron_ore',
    'the larger 30-day import gap must outrank a zero-score player 3-day coverage cache');
  assert.equal(result.topCandidate.quantityPerDelivery, 55);
  assert.equal(runtime.metrics.supplierCalls, 1);
});

test('ranks import suppliers by cleared buyer-currency cost rather than ISO ordering', async () => {
  const runtime = createRuntime({
    enablePhase2: true,
    suppliers: [
      { countryId: 'MEX', available: 80 },
      { countryId: 'CAN', available: 100 }
    ],
    priceMap: { MEX: 8, CAN: 10 }
  });
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'PLANNED');
  assert.equal(result.topCandidate.targetCountryId, 'MEX');
  assert.equal(result.topCandidate.expectedBuyerUnitCost, 8);
  assert.equal(runtime.metrics.supplierCalls, 1);
  assert.equal(runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics().maximumMarketSupplierScansPerCountryVisit, 1);
});

test('does not treat missing demand or inventory evidence as zero and does not create a proposal', async () => {
  const runtime = createRuntime({
    demandRows: {
      iron_ore: {
        resourceId: 'iron_ore', demandPerDay: 2, pendingImportQuantity: 0,
        unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30,
        procurementScore: 0.9, priority: 5
      }
    }
  });
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'HOLD');
  assert.equal(result.reason, 'NO_KNOWN_FEASIBLE_TRADE_NEED_OR_SURPLUS');
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
});

test('requires observed diplomacy and respects existing embargo/war/sanctions evidence', async () => {
  const runtime = createRuntime({ enablePhase2: true });
  delete runtime.state.foreign.AUS.relations.CAN;
  delete runtime.state.foreign.AUS.relations.MEX;
  delete runtime.state.foreign.CAN.relations.AUS;
  delete runtime.state.foreign.MEX.relations.AUS;
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'HOLD');
  assert.equal(runtime.metrics.proposalCalls, 0);
});

test('refuses to trade when the observed diplomatic relationship is at war or sanctioned', async () => {
  const runtime = createRuntime({ enablePhase2: true });
  runtime.state.foreign.AUS.relations.CAN.war_state = true;
  runtime.state.foreign.AUS.relations.MEX.sanctions = true;
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'HOLD');
  assert.equal(result.reason, 'NO_KNOWN_FEASIBLE_TRADE_NEED_OR_SURPLUS');
  assert.equal(runtime.metrics.proposalCalls, 0);
});

test('refuses imports when the required FX settlement value is unknown', async () => {
  const runtime = createRuntime({ enablePhase2: true, fxUnavailable: true });
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'HOLD');
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
});

test('read-only export planner requires a known partner shortage and preserves the seller-side reserve', async () => {
  const runtime = createRuntime({ enablePhase2: true });
  const own = runtime.state.resource.AUS.demandRuntime.byResource.iron_ore;
  own.spendableStockAfter = 1000;
  runtime.state.resource.CAN.demandRuntime.byResource.iron_ore = {
    resourceId: 'iron_ore', status: 'SHORTAGE', demandPerDay: 2,
    spendableStockAfter: 0, pendingImportQuantity: 0,
    unresolvedImportRequestCount: 0, stockCoverageTargetDays: 30,
    procurementScore: 0.8, priority: 4
  };
  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'PLANNED');
  const candidate = runtime.context.Omega.AutonomousNationalTradeDecisionV1
    .getDecisionPlan('AUS').candidates.find(row => row.direction === 'EXPORT');
  assert.ok(candidate);
  assert.equal(candidate.targetCountryId, 'CAN');
  assert.equal(candidate.quantityPerDelivery, 60);
  assert.equal(runtime.metrics.demandCalls.CAN, 1,
    'partner demand must come from one fresh, read-only national-demand evaluation, not a cached demandRuntime');
  assert.equal(runtime.metrics.proposalCalls, 0);
});

test('evaluates and accepts at most one counteroffer when price, stock and Treasury preview are feasible', async () => {
  const runtime = createRuntime({
    enablePhase2: true,
    outbox: [{
      proposalId: 'BTP-COUNTER-1', requestorCountryId: 'AUS', targetCountryId: 'CAN',
      direction: 'IMPORT', resourceId: 'iron_ore', quantityPerDelivery: 5, unitPrice: 9,
      status: 'COUNTER', counterTerms: { unitPrice: 10, quantityPerDelivery: 5, durationMonths: 12, intervalDays: 30 }
    }]
  });
  runtime.reports.set('AUS|CAN', { status: 'CURRENT', report: { snapshotId: 'CURRENT' } });

  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'ACCEPTED');
  assert.equal(runtime.metrics.acceptCalls, 1);
  assert.equal(runtime.metrics.previewCalls, 1);
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.state.trade.AUS.bilateralProposalOutbox[0].status, 'ACCEPTED_COUNTER');
});

test('rejects a counteroffer outside the cleared-market premium policy through the existing bilateral response handler', async () => {
  const runtime = createRuntime({
    enablePhase2: true,
    outbox: [{
      proposalId: 'BTP-COUNTER-2', requestorCountryId: 'AUS', targetCountryId: 'CAN',
      direction: 'IMPORT', resourceId: 'iron_ore', quantityPerDelivery: 5, unitPrice: 9,
      status: 'COUNTER', counterTerms: { unitPrice: 20, quantityPerDelivery: 5, durationMonths: 12, intervalDays: 30 }
    }]
  });
  runtime.reports.set('AUS|CAN', { status: 'CURRENT', report: { snapshotId: 'CURRENT' } });

  const result = await runtime.process('AUS', 1);
  assert.equal(result.status, 'REJECTED');
  assert.equal(runtime.metrics.acceptCalls, 0);
  assert.equal(runtime.state.trade.AUS.bilateralProposalOutbox[0].status, 'REJECT');
  assert.ok(runtime.dispatchLog.some(x => x.type === 'OMEGA_BILATERAL_APPLY_RESPONSE'));
});

test('records partner reliability only from delivery counters and SETTLED-only trade evidence', async () => {
  const runtime = createRuntime({
    demandRows: {},
    contracts: [{
      agreementId: 'BTA-AUS-CAN', partnerCountryId: 'CAN', resourceId: 'iron_ore',
      status: 'ACTIVE', completedDeliveries: 3, failedDeliveries: 1
    }]
  });
  await runtime.process('AUS', 1);
  const experience = runtime.state.trade.AUS.autonomousNationalTradeDecision.partnerExperience.CAN;
  assert.equal(experience.reliability, 0.75);
  assert.equal(experience.reliabilityStatus, 'KNOWN');
  assert.equal(experience.settledTransactions, 3);
  assert.equal(experience.settledEvidenceStatus, 'KNOWN');
});

test('checkpoint writes are country-scoped through Ministry Interoperability and planner state is bounded', async () => {
  const runtime = createRuntime();
  await runtime.process('AUS', 1);
  const checkpoint = runtime.state.trade.AUS.autonomousNationalTradeDecision;
  assert.equal(checkpoint.countryId, 'AUS');
  assert.equal(checkpoint.schemaVersion, '1.0.0');
  assert.ok(checkpoint.revision >= 1);
  assert.ok(runtime.dispatchLog.some(x => x.type === 'OMEGA_AUTONOMOUS_NATIONAL_TRADE_CHECKPOINT' && x.owner === 'trade'));

  const plan = runtime.context.Omega.AutonomousNationalTradeDecisionV1.getDecisionPlan('AUS');
  assert.ok(plan.candidates.length <= rules.limits.maxCandidates);
  assert.equal(runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics().maximumProposalsPerCountryTurn, 1);
});


test('handles a 197-country fixture without enumerating the global roster or starting background loops', async () => {
  const runtime = createRuntime({ demandRows: {} });
  const countries = [];
  for (let a = 65; a < 91 && countries.length < 197; a++) {
    for (let b = 65; b < 91 && countries.length < 197; b++) {
      for (let c = 65; c < 91 && countries.length < 197; c++) {
        const code = String.fromCharCode(a, b, c);
        if (['USA', 'AUS', 'CAN', 'MEX'].includes(code)) continue;
        countries.push(code);
      }
    }
  }
  assert.equal(countries.length, 197);
  countries.forEach(code => {
    runtime.state.trade[code] = { importRequests: [], bilateralProposalOutbox: [], bilateralProposalInbox: [], bilateralContracts: [] };
    runtime.state.resource[code] = { inventory: {}, demandRuntime: { byResource: {} } };
    runtime.state.foreign[code] = { relations: {} };
  });
  for (let index = 0; index < countries.length; index++) {
    const result = await runtime.process(countries[index], index + 2);
    assert.equal(result.status, 'HOLD');
    assert.equal(result.reason, 'NO_KNOWN_FEASIBLE_TRADE_NEED_OR_SURPLUS');
  }
  assert.equal(runtime.metrics.proposalCalls, 0);
  assert.equal(runtime.metrics.syncCalls, 0);
  assert.equal(runtime.schedulerRegistrations.length, 1);
  assert.equal(runtime.context.Omega.AutonomousNationalTradeDecisionV1.diagnostics().createsIndependentScheduler, false);
});
