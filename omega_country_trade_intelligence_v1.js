(function (root) {
  'use strict';

  var INDEX_PATH = './country_trade_intelligence_index_v1.json';
  var MAPPING_PATH = './country_trade_intelligence_mapping_v1.json';
  var CACHE_LIMIT = 5;
  var indexPromise = null, mappingPromise = null, indexData = null, mappingData = null;
  var countryCache = new Map();
  var countryLoads = new Map();
  var diagnostics = { indexReady:false, mappingReady:false, lastError:null, loadedCountryCount:0 };

  function text(value) { return String(value == null ? '' : value).trim(); }
  function code(value) { return text(value).toUpperCase(); }
  function number(value) {
    if (value === null || value === undefined || value === '') return null;
    var result = Number(value);
    return Number.isFinite(result) ? result : null;
  }
  function addNullable(target, value) {
    return value === null ? target : target === null ? value : target + value;
  }
  function average(values) {
    var valid = values.filter(function (value) { return number(value) !== null; }).map(Number);
    return valid.length ? valid.reduce(function (sum, value) { return sum + value; }, 0) / valid.length : null;
  }
  function sortedYearRows(map) {
    return Array.from(map.keys()).sort(function (a, b) { return Number(a) - Number(b); }).map(function (year) {
      return Object.assign({ year:Number(year) }, map.get(year));
    });
  }
  function countryIdFor(value) {
    var candidate = value;
    if (candidate && typeof candidate === 'object') {
      candidate = candidate.iso3 || candidate.countryId || candidate.countryCode || candidate.code || candidate.name;
    }
    var direct = code(candidate);
    if (indexData && indexData.countries && indexData.countries[direct]) return direct;
    var runtime = root.OmegaCountryRuntimeData || (root.Omega && root.Omega.CountryRuntimeData);
    if (runtime && typeof runtime.resolveCountry === 'function') {
      try {
        var profile = runtime.resolveCountry(candidate);
        var resolved = code(profile && (profile.iso3 || profile.countryId));
        if (indexData && indexData.countries && indexData.countries[resolved]) return resolved;
        var byIso2 = Object.values(indexData && indexData.countries || {}).find(function (row) {
          return code(row.iso2) === code(profile && (profile.iso2 || profile.countryCode));
        });
        if (byIso2) return byIso2.countryId;
      } catch (_) {}
    }
    return null;
  }
  function loadJson(path) {
    if (typeof root.fetch !== 'function') return Promise.reject(new Error('FETCH_UNAVAILABLE'));
    return root.fetch(path, { cache:'no-cache' }).then(function (response) {
      if (!response || !response.ok) throw new Error('DATA_FETCH_FAILED:' + path + ':' + (response && response.status));
      return response.json();
    });
  }
  function ensureIndex() {
    if (indexData) return Promise.resolve(indexData);
    if (indexPromise) return indexPromise;
    indexPromise = loadJson(INDEX_PATH).then(function (data) {
      if (!data || !data.countries || Object.keys(data.countries).length !== 197) throw new Error('COUNTRY_TRADE_INDEX_INVALID');
      indexData = data;
      diagnostics.indexReady = true;
      return data;
    }).catch(function (error) {
      diagnostics.lastError = String(error && error.message || error);
      indexPromise = null;
      throw error;
    });
    return indexPromise;
  }
  function ensureMapping() {
    if (mappingData) return Promise.resolve(mappingData);
    if (mappingPromise) return mappingPromise;
    mappingPromise = loadJson(MAPPING_PATH).then(function (data) {
      if (!data || !Array.isArray(data.resourceProducts) || data.resourceProducts.length !== 41 ||
          !Array.isArray(data.factoryProfiles) || data.factoryProfiles.length !== 21) throw new Error('COUNTRY_TRADE_MAPPING_INVALID');
      mappingData = data;
      diagnostics.mappingReady = true;
      return data;
    }).catch(function (error) {
      diagnostics.lastError = String(error && error.message || error);
      mappingPromise = null;
      throw error;
    });
    return mappingPromise;
  }
  function labelsByKey() {
    var labels = new Map();
    (mappingData.resourceProducts || []).forEach(function (row) {
      labels.set('RESOURCE:' + row.productId, { scope:'RESOURCE', id:row.productId, label:row.label, mappingPrecision:row.mappingPrecision });
    });
    (mappingData.factoryProfiles || []).forEach(function (row) {
      labels.set('FACTORY:' + row.factoryType, { scope:'FACTORY', id:row.factoryType, label:row.label, mappingPrecision:row.mappingPrecision });
    });
    (mappingData.foodStaples || []).forEach(function (row) {
      labels.set('FOOD:' + row.productId, { scope:'FOOD', id:row.productId, label:row.label, mappingPrecision:row.classificationLevel });
    });
    (mappingData.industrialInputProducts || []).forEach(function (row) {
      labels.set('INDUSTRIAL_INPUT:' + row.productId, { scope:'INDUSTRIAL_INPUT', id:row.productId, label:row.label, mappingPrecision:row.mappingPrecision });
    });
    return labels;
  }
  function groupKey(mapping) {
    return mapping.scope + ':' + (mapping.productId || mapping.factoryType);
  }
  function emptyFlow() {
    return {
      importsUsd:null, exportsUsd:null,
      importsNetWeightKg:null, exportsNetWeightKg:null,
      importRecordCount:0, exportRecordCount:0,
      importWeightRecordCount:0, exportWeightRecordCount:0
    };
  }
  function pushFlow(target, flow, value, netWeightKg) {
    var weight = number(netWeightKg);
    if (flow === 'IMPORT') {
      target.importsUsd = addNullable(target.importsUsd, value);
      target.importRecordCount++;
      if (weight !== null) {
        target.importsNetWeightKg = addNullable(target.importsNetWeightKg, weight);
        target.importWeightRecordCount++;
      }
    } else {
      target.exportsUsd = addNullable(target.exportsUsd, value);
      target.exportRecordCount++;
      if (weight !== null) {
        target.exportsNetWeightKg = addNullable(target.exportsNetWeightKg, weight);
        target.exportWeightRecordCount++;
      }
    }
  }
  function totalFromFlow(flow) {
    var imports = flow.importsUsd, exports = flow.exportsUsd;
    return {
      importsUsd:imports, exportsUsd:exports,
      tradeBalanceUsd:imports === null || exports === null ? null : exports - imports,
      importsNetWeightKg:flow.importsNetWeightKg,
      exportsNetWeightKg:flow.exportsNetWeightKg,
      importRecordCount:flow.importRecordCount, exportRecordCount:flow.exportRecordCount,
      importWeightRecordCount:flow.importWeightRecordCount,
      exportWeightRecordCount:flow.exportWeightRecordCount
    };
  }
  function aggregateCountryRecord(countryRecord, index, mapping) {
    var observations = Array.isArray(countryRecord && countryRecord.observations) ? countryRecord.observations : [];
    var labels = new Map();
    (mapping.resourceProducts || []).forEach(function (row) { labels.set('RESOURCE:' + row.productId, row); });
    (mapping.factoryProfiles || []).forEach(function (row) { labels.set('FACTORY:' + row.factoryType, row); });
    (mapping.foodStaples || []).forEach(function (row) { labels.set('FOOD:' + row.productId, row); });
    (mapping.industrialInputProducts || []).forEach(function (row) { labels.set('INDUSTRIAL_INPUT:' + row.productId, row); });

    var partnerYears = new Map(), partnerProducts = new Map();
    var worldYears = new Map(), worldProducts = new Map();
    var totalPartnerYears = new Map(), totalWorldYears = new Map(), hasNationalTotals = false;
    var productPartnerYears = new Map();
    var allYears = new Set();

    function ensureYear(map, year) {
      var key = String(year);
      if (!map.has(key)) map.set(key, emptyFlow());
      return map.get(key);
    }
    function addProduct(productMap, mappingRef, year, flow, value, weight) {
      var key = groupKey(mappingRef);
      if (!productMap.has(key)) productMap.set(key, new Map());
      pushFlow(ensureYear(productMap.get(key), year), flow, value, weight);
    }
    function addPartnerProduct(mappingRef, partnerId, year, flow, value, weight) {
      var key = groupKey(mappingRef) + '|' + partnerId;
      if (!productPartnerYears.has(key)) productPartnerYears.set(key, { mappingKey:groupKey(mappingRef), partnerCountryId:partnerId, years:new Map() });
      pushFlow(ensureYear(productPartnerYears.get(key).years, year), flow, value, weight);
    }

    observations.forEach(function (row) {
      var year = Number(row.year), value = number(row.tradeValueUsd);
      if (!Number.isInteger(year) || value === null) return;
      allYears.add(year);
      var mappings = Array.isArray(row.mappings) ? row.mappings : [];
      var isNationalTotal = mappings.some(function (mappingRef) {
        return String(mappingRef && mappingRef.scope || '').toUpperCase() === 'NATIONAL_TOTAL';
      });
      if (isNationalTotal) hasNationalTotals = true;
      if (row.partnerCountryId === 'WORLD') {
        pushFlow(ensureYear(isNationalTotal ? totalWorldYears : worldYears, year), row.flow, value, row.netWeightKg);
        if (isNationalTotal) return;
        mappings.forEach(function (mappingRef) {
          addProduct(worldProducts, mappingRef, year, row.flow, value, row.netWeightKg);
        });
        return;
      }
      var partnerId = code(row.partnerCountryId);
      if (!index.countries[partnerId]) return;
      if (isNationalTotal) {
        if (!totalPartnerYears.has(partnerId)) totalPartnerYears.set(partnerId, new Map());
        pushFlow(ensureYear(totalPartnerYears.get(partnerId), year), row.flow, value, row.netWeightKg);
        return;
      }
      if (!partnerYears.has(partnerId)) partnerYears.set(partnerId, new Map());
      pushFlow(ensureYear(partnerYears.get(partnerId), year), row.flow, value, row.netWeightKg);
      mappings.forEach(function (mappingRef) {
        addProduct(partnerProducts, mappingRef, year, row.flow, value, row.netWeightKg);
        addPartnerProduct(mappingRef, partnerId, year, row.flow, value, row.netWeightKg);
      });
    });
    function annualWithFallback(worldMap, partnerMaps) {
      var years = new Set(worldMap.keys());
      partnerMaps.forEach(function (map) { map.forEach(function (_, year) { years.add(String(year)); }); });
      return Array.from(years).sort(function (a,b) { return Number(a)-Number(b); }).map(function (yearKey) {
        var world = worldMap.get(String(yearKey)) || emptyFlow();
        var partnerSum = emptyFlow();
        var useWorldImport = world.importsUsd !== null;
        var useWorldExport = world.exportsUsd !== null;
        partnerMaps.forEach(function (map) {
          var flow = map.get(String(yearKey));
          if (!flow) return;
          if (!useWorldImport) {
            partnerSum.importsUsd = addNullable(partnerSum.importsUsd, flow.importsUsd);
            partnerSum.importsNetWeightKg = addNullable(partnerSum.importsNetWeightKg, flow.importsNetWeightKg);
            partnerSum.importWeightRecordCount += flow.importWeightRecordCount;
          }
          if (!useWorldExport) {
            partnerSum.exportsUsd = addNullable(partnerSum.exportsUsd, flow.exportsUsd);
            partnerSum.exportsNetWeightKg = addNullable(partnerSum.exportsNetWeightKg, flow.exportsNetWeightKg);
            partnerSum.exportWeightRecordCount += flow.exportWeightRecordCount;
          }
          partnerSum.importRecordCount += flow.importRecordCount;
          partnerSum.exportRecordCount += flow.exportRecordCount;
        });
        var result = {
          year:Number(yearKey),
          importsUsd:useWorldImport ? world.importsUsd : partnerSum.importsUsd,
          exportsUsd:useWorldExport ? world.exportsUsd : partnerSum.exportsUsd,
          importsNetWeightKg:useWorldImport ? world.importsNetWeightKg : partnerSum.importsNetWeightKg,
          exportsNetWeightKg:useWorldExport ? world.exportsNetWeightKg : partnerSum.exportsNetWeightKg,
          importRecordCount:useWorldImport ? world.importRecordCount : partnerSum.importRecordCount,
          exportRecordCount:useWorldExport ? world.exportRecordCount : partnerSum.exportRecordCount,
          importWeightRecordCount:useWorldImport ? world.importWeightRecordCount : partnerSum.importWeightRecordCount,
          exportWeightRecordCount:useWorldExport ? world.exportWeightRecordCount : partnerSum.exportWeightRecordCount,
          dataScope:useWorldImport && useWorldExport ? 'WORLD_REPORTED' :
            useWorldImport || useWorldExport ? 'MIXED_WORLD_AND_ROSTER_PARTNERS' : 'SUM_OF_RECORDED_197_COUNTRY_PARTNERS'
        };
        result.tradeBalanceUsd = result.importsUsd === null || result.exportsUsd === null ? null : result.exportsUsd - result.importsUsd;
        return result;
      });
    }
    var reportingPartnerYears = hasNationalTotals ? totalPartnerYears : partnerYears;
    var reportingWorldYears = hasNationalTotals ? totalWorldYears : worldYears;
    
    var annualTotals = annualWithFallback(reportingWorldYears, Array.from(reportingPartnerYears.values()));
    var summary = {
      averageImportsUsd:average(annualTotals.map(function (row) { return row.importsUsd; })),
      averageExportsUsd:average(annualTotals.map(function (row) { return row.exportsUsd; })),
      averageTradeBalanceUsd:average(annualTotals.map(function (row) { return row.tradeBalanceUsd; })),
      averageImportsNetWeightKg:average(annualTotals.map(function (row) { return row.importsNetWeightKg; })),
      averageExportsNetWeightKg:average(annualTotals.map(function (row) { return row.exportsNetWeightKg; })),
      observedYears:annualTotals.filter(function (row) { return row.importsUsd !== null || row.exportsUsd !== null; }).map(function (row) { return row.year; }),
      totalScope:annualTotals.length > 0 && annualTotals.every(function (row) { return row.dataScope === 'WORLD_REPORTED'; }) ? 'WORLD_REPORTED' :
        annualTotals.some(function (row) { return row.dataScope !== 'SUM_OF_RECORDED_197_COUNTRY_PARTNERS'; })
          ? 'MIXED_WORLD_AND_ROSTER_PARTNERS' : 'SUM_OF_RECORDED_197_COUNTRY_PARTNERS',
      worldTotalsAvailable:reportingWorldYears.size > 0,
      totalSource:hasNationalTotals ? 'UN_COMTRADE_TOTAL' : 'LEGACY_MAPPED_CATEGORIES_ONLY'
    };

    var partners = Array.from(reportingPartnerYears.keys()).map(function (partnerId) {
      var yearRows = sortedYearRows(reportingPartnerYears.get(partnerId)).map(function (row) {
        var valueRow = totalFromFlow(row); valueRow.year = row.year; return valueRow;
      });
      var importAverage = average(yearRows.map(function (row) { return row.importsUsd; }));
      var exportAverage = average(yearRows.map(function (row) { return row.exportsUsd; }));
      return {
        partnerCountryId:partnerId,
        partnerName:index.countries[partnerId].countryName,
        averageImportsUsd:importAverage,
        averageExportsUsd:exportAverage,
        averageTradeBalanceUsd:importAverage === null || exportAverage === null ? null : exportAverage - importAverage,
        averageTotalTradeUsd:importAverage === null || exportAverage === null ? null : importAverage + exportAverage,
        averageImportsNetWeightKg:average(yearRows.map(function (row) { return row.importsNetWeightKg; })),
        averageExportsNetWeightKg:average(yearRows.map(function (row) { return row.exportsNetWeightKg; })),
        observedYears:yearRows.map(function (row) { return row.year; }),
        annual:yearRows
      };
    }).sort(function (a, b) { return (b.averageTotalTradeUsd || 0) - (a.averageTotalTradeUsd || 0); });

    function aggregateRegionalBlocs(partnerMap) {
      return (mapping.regionalBlocs || []).map(function (bloc) {
        var members = (bloc.memberCountryIds || []).filter(function (id) { return id !== countryRecord.countryId; });
        var observed = members.map(function (id) {
          return { id:id, years:partnerMap.get(id) || null };
        }).filter(function (row) { return !!row.years; });
        var annual = annualWithFallback(new Map(), observed.map(function (row) { return row.years; }));
        annual.forEach(function (row) {
          var key = String(row.year);
          row.importPartnerCount = observed.filter(function (member) {
            var item = member.years.get(key); return !!item && item.importsUsd !== null;
          }).length;
          row.exportPartnerCount = observed.filter(function (member) {
            var item = member.years.get(key); return !!item && item.exportsUsd !== null;
          }).length;
          row.importPartnerCoveragePct = members.length ? row.importPartnerCount / members.length * 100 : null;
          row.exportPartnerCoveragePct = members.length ? row.exportPartnerCount / members.length * 100 : null;
        });
        return {
          blocId:bloc.id,
          blocName:bloc.name,
          blocType:bloc.type,
          sourceUrl:bloc.sourceUrl,
          memberCountryCount:members.length,
          observedPartnerCountryCount:observed.length,
          partnerCoveragePct:members.length ? observed.length / members.length * 100 : null,
          coverageStatus:observed.length === 0 ? 'NO_OBSERVATIONS' : observed.length < members.length ? 'PARTIAL' : 'ALL_MEMBERS_HAVE_OBSERVATIONS',
          averageImportsUsd:average(annual.filter(function (row) { return row.importsUsd !== null; }).map(function (row) { return row.importsUsd; })),
          averageExportsUsd:average(annual.filter(function (row) { return row.exportsUsd !== null; }).map(function (row) { return row.exportsUsd; })),
          averageTradeBalanceUsd:average(annual.filter(function (row) { return row.tradeBalanceUsd !== null; }).map(function (row) { return row.tradeBalanceUsd; })),
          observedYears:annual.map(function (row) { return row.year; }),
          annual:annual
        };
      });
    }
    var regionalBlocRows = aggregateRegionalBlocs(reportingPartnerYears);
    var productKeys = new Set(Array.from(worldProducts.keys()).concat(Array.from(partnerProducts.keys())));
    var productRows = Array.from(productKeys).map(function (key) {
      var meta = labels.get(key) || {};
      var productPartnerMaps = [];
      productPartnerYears.forEach(function (entry) { if (entry.mappingKey === key) productPartnerMaps.push(entry.years); });
      var annual = annualWithFallback(worldProducts.get(key) || new Map(), productPartnerMaps);
      var imports = average(annual.map(function (row) { return row.importsUsd; }));
      var exports = average(annual.map(function (row) { return row.exportsUsd; }));
      var productPartnerMap = new Map();
      var relatedPartners = [];
      productPartnerYears.forEach(function (entry) {
        if (entry.mappingKey !== key) return;
        productPartnerMap.set(entry.partnerCountryId, entry.years);
        var partnerAnnual = sortedYearRows(entry.years).map(function (row) {
          var valueRow = totalFromFlow(row); valueRow.year = row.year; return valueRow;
        });
        var partnerImports = average(partnerAnnual.map(function (row) { return row.importsUsd; }));
        var partnerExports = average(partnerAnnual.map(function (row) { return row.exportsUsd; }));
        relatedPartners.push({
          partnerCountryId:entry.partnerCountryId,
          partnerName:index.countries[entry.partnerCountryId].countryName,
          averageImportsUsd:partnerImports,
          averageExportsUsd:partnerExports,
          averageTotalTradeUsd:partnerImports === null || partnerExports === null ? null : partnerImports + partnerExports,
          annual:partnerAnnual
        });
      });
      relatedPartners.sort(function (a,b) { return b.averageTotalTradeUsd - a.averageTotalTradeUsd; });
      return {
        scope:meta.scope || key.split(':')[0],
        productId:meta.productId || meta.factoryType || key.split(':').slice(1).join(':'),
        label:meta.label || key.split(':').slice(1).join(':'),
        mappingPrecision:meta.mappingPrecision || null,
        averageImportsUsd:imports,
        averageExportsUsd:exports,
        averageImportsNetWeightKg:average(annual.map(function (row) { return row.importsNetWeightKg; })),
        averageExportsNetWeightKg:average(annual.map(function (row) { return row.exportsNetWeightKg; })),
        observedYears:annual.map(function (row) { return row.year; }),
        annual:annual,
        partners:relatedPartners,
        partnerCount:relatedPartners.length,
        regionalBlocs:aggregateRegionalBlocs(productPartnerMap),
        totalScope:annual.length > 0 && annual.every(function (row) { return row.dataScope === 'WORLD_REPORTED'; }) ? 'WORLD_REPORTED' : 'PARTNER_SCOPE_OR_MIXED'
      };
    }).sort(function (a,b) { return ((b.averageImportsUsd || 0)+(b.averageExportsUsd || 0))-((a.averageImportsUsd || 0)+(a.averageExportsUsd || 0)); });

    return {
      countryId:countryRecord.countryId,
      countryName:countryRecord.countryName,
      referencePeriod:countryRecord.referencePeriod,
      source:countryRecord.source,
      coverage:countryRecord.coverage,
      summary:summary,
      annualTotals:annualTotals,
      partners:partners,
      regionalBlocs:regionalBlocRows,
      products:productRows,
      dependency: {
        status:'UNAVAILABLE',
        importDependencyPct:null,
        reason:'Comparable domestic production and apparent-consumption series are required for the same historical years.'
      }
    };
  }
  function rememberCountry(id, value) {
    countryCache.delete(id);
    countryCache.set(id, value);
    while (countryCache.size > CACHE_LIMIT) countryCache.delete(countryCache.keys().next().value);
    diagnostics.loadedCountryCount = countryCache.size;
  }
  function init() {
    return Promise.all([ensureIndex(), ensureMapping()]).then(function () {
      return { ready:true, countryCount:197, referencePeriod:indexData.referencePeriod };
    }).catch(function (error) {
      diagnostics.lastError = String(error && error.message || error);
      return { ready:false, countryCount:0, error:diagnostics.lastError };
    });
  }
  function getCountryProfile(value) {
    return Promise.all([ensureIndex(), ensureMapping()]).then(function () {
      var id = countryIdFor(value);
      if (!id) return { status:'COUNTRY_NOT_RESOLVED', countryId:null };
      if (countryCache.has(id)) {
        var cached = countryCache.get(id);
        rememberCountry(id, cached);
        return cached;
      }
      if (countryLoads.has(id)) return countryLoads.get(id);
      var row = indexData.countries[id];
      if (!row) return { status:'COUNTRY_FILE_NOT_REGISTERED', countryId:id };
      if (row.status === 'NOT_INGESTED' || row.status === 'IN_PROGRESS') {
        return { status:'DATA_NOT_AVAILABLE', countryId:id, countryName:row.countryName, recordCount:0 };
      }
      if (row.status === 'NO_RETURNED_ROWS') {
        return { status:'NO_RETURNED_ROWS', countryId:id, countryName:row.countryName, recordCount:0 };
      }
      if (row.dataFile !== 'data/country-trade-intelligence/' + id + '.json') {
        return { status:'COUNTRY_FILE_NOT_REGISTERED', countryId:id };
      }
      var task = loadJson('./' + row.dataFile).then(function (countryRecord) {
        if (!countryRecord || countryRecord.countryId !== id || !Array.isArray(countryRecord.observations)) {
          throw new Error('COUNTRY_TRADE_FILE_INVALID:' + id);
        }
        var profile = aggregateCountryRecord(countryRecord, indexData, mappingData);
        profile.status = 'AVAILABLE';
        rememberCountry(id, profile);
        countryLoads.delete(id);
        return profile;
      }).catch(function (error) {
        countryLoads.delete(id);
        diagnostics.lastError = String(error && error.message || error);
        return { status:'DATA_UNAVAILABLE', countryId:id, countryName:row.countryName, error:diagnostics.lastError };
      });
      countryLoads.set(id, task);
      return task;
    }).catch(function (error) {
      return { status:'DATA_UNAVAILABLE', countryId:null, error:String(error && error.message || error) };
    });
  }
  function tradeRuntimeState() {
    if (root.Game && root.Game.state && typeof root.Game.state === 'object') return root.Game.state;
    if (root.gameState && typeof root.gameState === 'object') return root.gameState;
    var simulation = root.Omega && root.Omega.Simulation;
    return simulation && simulation.world && simulation.world.state || {};
  }
  function countryBucket(collection, countryId) {
    if (!collection || typeof collection !== 'object') return null;
    if (collection[countryId] && typeof collection[countryId] === 'object') return collection[countryId];
    var keys = Object.keys(collection);
    for (var i = 0; i < keys.length; i++) {
      var row = collection[keys[i]];
      if (row && typeof row === 'object' &&
          code(row.countryId || row.countryCode || row.iso3 || row.country) === countryId) return row;
    }
    return null;
  }
  function getLiveSettlementReport(countryValue) {
    var countryId = countryIdFor(countryValue) || code(countryValue);
    var state = tradeRuntimeState();
    var tradeRoot = state.trade && typeof state.trade === 'object' ? state.trade : {};
    var bucket = countryBucket(tradeRoot, countryId) || (Array.isArray(tradeRoot.importLedger) ? tradeRoot : {});
    var financeRoot = state.finance && typeof state.finance === 'object' ? state.finance : {};
    var financeBucket = countryBucket(financeRoot, countryId) || financeRoot;
    var settlements = bucket.globalTradeLedger && Array.isArray(bucket.globalTradeLedger.settlements)
      ? bucket.globalTradeLedger.settlements : [];
    var settledGlobalIds = new Set(settlements.filter(function (row) {
      return String(row && row.status || '').toUpperCase() === 'SETTLED';
    }).map(function (row) { return text(row && (row.settlementId || row.transactionId)); }).filter(Boolean));
    var banking = root.OmegaGovernmentBanking || (root.Omega && root.Omega.GovernmentBanking);
    var financeHistory = Array.isArray(financeBucket.tradeSettlementHistory) ? financeBucket.tradeSettlementHistory
      : Array.isArray(state.financeTradeSettlementHistory) ? state.financeTradeSettlementHistory : [];
    var partners = new Map(), byCurrency = new Map(), reconciliation = [];
    var imports = [], exports = [], seenSettlementRows = new Set();
    function txRecord(settlementId) {
      if (!banking || typeof banking.getTransaction !== 'function') return null;
      try {
        var response = banking.getTransaction(settlementId);
        if (!response) return null;
        var transaction = response.result || response.transaction || response;
        return { response:response, transaction:transaction };
      } catch (_) { return null; }
    }
    function addMoney(target, key, amount) {
      if (amount === null) return;
      target[key] = (target[key] === undefined ? 0 : target[key]) + amount;
    }
    function include(row, direction) {
      if (!row || String(row.status || '').toUpperCase() !== 'SETTLED') return;
      var settlementId = text(row.settlementId || row.transactionId);
      if (!settlementId) return;
      var settlementRowKey = direction + ':' + settlementId;
      if (seenSettlementRows.has(settlementRowKey)) return;
      seenSettlementRows.add(settlementRowKey);
      // A local import/export ledger row is already a completed settlement record.
      // The national settlement list is used as corroborating identity, not as a
      // filter, because older importer-side records may not mirror the seller list.
      var partnerId = code(direction === 'IMPORT'
        ? (row.sellerCountryId || row.sourceCountryId || row.counterpartyCountryId)
        : (row.buyerCountryId || row.destinationCountryId || row.counterpartyCountryId));
      var resourceId = text(row.resourceId || row.productId) || 'UNCLASSIFIED';
      var quantity = number(row.quantity);
      var currency = code(direction === 'IMPORT'
        ? (row.buyerCurrency || row.buyerCurrencyCode || row.currency)
        : (row.sellerCurrency || row.sellerCurrencyCode || row.currency));
      var amount = number(row.totalValue);
      if (amount === null) amount = number(direction === 'IMPORT' ? row.buyerValue : row.sellerValue);
      var bankRecord = txRecord(settlementId);
      var bank = bankRecord && bankRecord.transaction;
      var bankStatus = bank ? code((bankRecord.response && bankRecord.response.status) || bank.status) : '';
      var expectedCurrency = bank ? code(direction === 'IMPORT'
        ? bank.buyerCurrencyCode : bank.sellerCurrencyCode) : '';
      var expectedAmount = bank ? number(direction === 'IMPORT'
        ? bank.buyerTotalLocal : bank.sellerTotalLocal) : null;
      var bankSettlementStatus = !bank ? 'BANK_RECORD_NOT_FOUND'
        : bankStatus !== 'SETTLED' ? 'BANK_NOT_SETTLED'
        : !currency || !expectedCurrency ? 'BANK_CURRENCY_UNAVAILABLE'
        : currency !== expectedCurrency ? 'CURRENCY_MISMATCH'
        : amount === null || expectedAmount === null ? 'BANK_AMOUNT_UNAVAILABLE'
        : Math.abs(amount - expectedAmount) > Math.max(0.01, Math.abs(amount) * 1e-8) ? 'AMOUNT_MISMATCH'
        : 'RECONCILED';
      var buyerId = code(bank && bank.buyerCountryCode);
      var sellerId = code(bank && bank.sellerCountryCode);
      if (bank && ((buyerId && direction === 'IMPORT' && buyerId !== countryId) ||
          (sellerId && direction === 'EXPORT' && sellerId !== countryId) ||
          (direction === 'IMPORT' && sellerId && partnerId && sellerId !== partnerId) ||
          (direction === 'EXPORT' && buyerId && partnerId && buyerId !== partnerId))) {
        bankSettlementStatus = 'COUNTRY_ID_MISMATCH';
      }
      var financeType = direction === 'IMPORT' ? 'DEBIT' : 'CREDIT';
      var financeRow = financeHistory.find(function (item) {
        return text(item && item.settlementId) === settlementId &&
          code(item && item.type) === financeType;
      });
      var financeExpectedUsd = bank ? number(direction === 'IMPORT'
        ? bank.buyerDebitUsd : bank.sellerCreditUsd) : null;
      var financeAmount = number(financeRow && financeRow.amount);
      var treasuryStatus = !financeRow ? 'TREASURY_POSTING_NOT_FOUND'
        : financeExpectedUsd === null || financeAmount === null ? 'TREASURY_AMOUNT_UNAVAILABLE'
        : Math.abs(financeAmount - financeExpectedUsd) > Math.max(0.01, Math.abs(financeExpectedUsd) * 1e-8)
          ? 'TREASURY_AMOUNT_MISMATCH' : 'RECONCILED';
      var entry = {
        settlementId:settlementId, direction:direction, partnerCountryId:partnerId || null,
        resourceId:resourceId, quantity:quantity, unit:row.unit || row.quantityUnit || null,
        amount:amount, currency:currency || null, turn:number(row.turn || row.settledTurn),
        bankStatus:bankSettlementStatus, bankCurrency:expectedCurrency || null,
        bankGoodsAmount:expectedAmount, bankCashFlowUsd:financeExpectedUsd,
        treasuryStatus:treasuryStatus,
        globalSettlementListed:settledGlobalIds.has(settlementId)
      };
      (direction === 'IMPORT' ? imports : exports).push(entry);
      reconciliation.push(entry);
      if (!partnerId || !indexData.countries[partnerId]) return;
      var partner = partners.get(partnerId);
      if (!partner) {
        partner = { countryId:partnerId, countryName:indexData.countries[partnerId].countryName, settlements:0, byCurrency:{} };
        partners.set(partnerId, partner);
      }
      partner.settlements++;
      if (currency) {
        if (!partner.byCurrency[currency]) partner.byCurrency[currency] = {
          imports:0, exports:0, importQuantity:0, exportQuantity:0, importCount:0, exportCount:0
        };
        var currencyRow = partner.byCurrency[currency];
        if (amount !== null) {
          addMoney(currencyRow, direction === 'IMPORT' ? 'imports' : 'exports', amount);
          addMoney(byCurrency.get(currency) || (byCurrency.set(currency, {
            currency:currency, imports:0, exports:0, importCount:0, exportCount:0
          }), byCurrency.get(currency)), direction === 'IMPORT' ? 'imports' : 'exports', amount);
        }
        if (quantity !== null) addMoney(currencyRow, direction === 'IMPORT' ? 'importQuantity' : 'exportQuantity', quantity);
        currencyRow[direction === 'IMPORT' ? 'importCount' : 'exportCount']++;
      }
    }
    (Array.isArray(bucket.importLedger) ? bucket.importLedger : []).forEach(function (row) { include(row, 'IMPORT'); });
    (Array.isArray(bucket.exportLedger) ? bucket.exportLedger : []).forEach(function (row) { include(row, 'EXPORT'); });
    var currencyRows = Array.from(byCurrency.values()).map(function (row) {
      return Object.assign({}, row, { tradeBalance:row.imports === null || row.exports === null ? null : row.exports - row.imports });
    }).sort(function (a,b) { return (b.imports + b.exports) - (a.imports + a.exports); });
    var partnerRows = Array.from(partners.values()).map(function (row) {
      return Object.assign({}, row, { byCurrency:Object.keys(row.byCurrency).sort().map(function (key) {
        var value = row.byCurrency[key];
        return Object.assign({ currency:key }, value, {
          tradeBalance:value.imports === null || value.exports === null ? null : value.exports - value.imports
        });
      }) });
    }).sort(function (a,b) { return b.settlements - a.settlements || a.countryName.localeCompare(b.countryName); });
    var statusCounts = {};
    reconciliation.forEach(function (row) {
      statusCounts[row.bankStatus] = (statusCounts[row.bankStatus] || 0) + 1;
      statusCounts[row.treasuryStatus] = (statusCounts[row.treasuryStatus] || 0) + 1;
    });
    return {
      status:'AVAILABLE', countryId:countryId,
      settlementCount:reconciliation.length, imports:imports, exports:exports,
      byCurrency:currencyRows, partners:partnerRows, reconciliation:reconciliation,
      reconciliationCounts:statusCounts,
      source:'Settled country import/export ledgers matched by settlement ID to Government Banking and Finance settlement history.'
    };
  }
  function getIntegratedCountryReport(countryValue) {
    return Promise.all([ensureIndex(), ensureMapping()]).then(function () {
      var id = countryIdFor(countryValue);
      if (!id || !indexData.countries[id]) return { status:'COUNTRY_NOT_FOUND', countryId:id || null, partners:[] };
      return Promise.all([
        getCountryProfile(id),
        Promise.resolve(getLiveSettlementReport(id)),
        (function () {
          var readinessApi = root.OmegaCountryIndustryTradeReadinessV1 ||
            (root.Omega && root.Omega.CountryIndustryTradeReadinessV1);
          return readinessApi && typeof readinessApi.getCountryProfile === 'function'
            ? Promise.resolve(readinessApi.getCountryProfile(id)).catch(function () { return null; })
            : Promise.resolve(null);
        })(),
        (function () {
          var accountsApi = root.OmegaNationalAccountsRuntimeV1 || root.OmegaNationalAccounts ||
            (root.Omega && (root.Omega.NationalAccountsRuntimeV1 || root.Omega.NationalAccounts));
          if (accountsApi && typeof accountsApi.getSnapshot === 'function') {
            try { return Promise.resolve(accountsApi.getSnapshot(id)); } catch (_) {}
          }
          return Promise.resolve(null);
        })()
      ]).then(function (results) {
        var history = results[0], live = results[1], readiness = results[2], accounts = results[3];
        var historyReady = history && history.status === 'AVAILABLE';
        var historyPartners = new Map((historyReady ? history.partners : []).map(function (row) {
          return [row.partnerCountryId, row];
        }));
        var livePartners = new Map((live && live.partners || []).map(function (row) { return [row.countryId, row]; }));
        var coverage = historyReady ? history.coverage || {} : {};
        var totalsComplete = historyReady && coverage.allCommodityCoverageStatus === 'COMPLETE';
        var partners = Object.keys(indexData.countries).filter(function (partnerId) {
          return partnerId !== id;
        }).map(function (partnerId) {
          var profile = indexData.countries[partnerId];
          var historical = historyPartners.get(partnerId) || null;
          var current = livePartners.get(partnerId) || null;
          var tradeStatus = historical || current ? 'TRADE_OBSERVED'
            : !historyReady ? 'HISTORY_NOT_INGESTED'
            : totalsComplete ? 'NO_REPORTED_TRADE_IN_REFERENCE_PERIOD'
            : 'NO_PARTNER_OBSERVATION_IN_AVAILABLE_DATA';
          return {
            partnerCountryId:partnerId, partnerCountryName:profile.countryName, iso2:profile.iso2,
            tradeStatus:tradeStatus, historical:historical, liveGameSettlements:current,
            note:tradeStatus === 'NO_REPORTED_TRADE_IN_REFERENCE_PERIOD'
              ? 'No trade row was returned for this partner in the covered years; this is not proof of zero trade.'
              : null
          };
        }).sort(function (a,b) {
          var av = number(a.historical && a.historical.averageTotalTradeUsd) || 0;
          var bv = number(b.historical && b.historical.averageTotalTradeUsd) || 0;
          return bv - av || a.partnerCountryName.localeCompare(b.partnerCountryName);
        });
        var catalog = []
          .concat((mappingData.resourceProducts || []).map(function (row) { return Object.assign({ scope:'RESOURCE' }, row); }))
          .concat((mappingData.factoryProfiles || []).map(function (row) { return Object.assign({ scope:'FACTORY' }, row); }))
          .concat((mappingData.foodStaples || []).map(function (row) { return Object.assign({ scope:'FOOD' }, row); }))
          .concat((mappingData.industrialInputProducts || []).map(function (row) { return Object.assign({ scope:'INDUSTRIAL_INPUT' }, row); }));
        var productMap = new Map((historyReady ? history.products : []).map(function (row) {
          return [row.scope + ':' + row.productId, row];
        }));
        var inputMap = new Map((readiness && Array.isArray(readiness.inputRequirements) ? readiness.inputRequirements : []).map(function (row) {
          var scope = String(row.tradeScope || row.namespace || '').toUpperCase();
          if (scope === 'FACTORY_INPUT') scope = 'FACTORY';
          if (scope === 'RAW_RESOURCE') scope = 'RESOURCE';
          var productId = row.productId || row.factoryType || row.inputProductId || '';
          return [scope + ':' + String(productId), row];
        }));
        var products = catalog.map(function (item) {
          var productId = item.productId || item.factoryType;
          var product = productMap.get(item.scope + ':' + productId) || null;
          var input = inputMap.get(item.scope + ':' + productId) || null;
          return {
            scope:item.scope, productId:productId, label:item.label || item.name || productId,
            history:product, importRequirement:input,
            hsCodes:item.hsCodes || [], mappingPrecision:item.mappingPrecision || item.classificationLevel || null
          };
        });
        var state = tradeRuntimeState(), eco = state.economy && typeof state.economy === 'object' ? state.economy : {};
        var economyCountry = countryBucket(eco, id) || {};
        return {
          status:'AVAILABLE', countryId:id, countryName:indexData.countries[id].countryName,
          referencePeriod:historyReady ? history.referencePeriod : indexData.referencePeriod,
          historyStatus:historyReady ? 'AVAILABLE' : history && history.status || 'HISTORY_NOT_INGESTED',
          historicalTrade:historyReady ? history : null, coverage:coverage,
          liveGame:live, partners:partners, partnerCount:partners.length,
          topHistoricalPartners:partners.filter(function (row) { return !!row.historical; }).slice(0,10),
          productCatalog:products,
          industryReadiness:readiness && readiness.status === 'AVAILABLE' ? {
            status:'AVAILABLE', inputRequirements:readiness.inputRequirements || [],
            factoryOutputCapacity:readiness.factoryOutputCapacity || [],
            factoryNetwork:readiness.factoryNetwork || null
          } : { status:readiness && readiness.status || 'UNAVAILABLE' },
          nationalAccounts:accounts || economyCountry.nationalAccounts || null,
          currentGdp:accounts && accounts.gdp || economyCountry.gdp || null,
          integrityRules:{
            historicalUsdIsNotGameCash:true,
            historicalTradeIsNotAddedToGdp:true,
            onlySettledGameLedgerRowsEnterLiveTotals:true,
            liveCurrencyTotalsAreNeverMixed:true,
            bankAndTreasuryRowsAreMatchedBySettlementId:true
          }
        };
      });
    }).catch(function (error) {
      return { status:'DATA_UNAVAILABLE', countryId:countryIdFor(countryValue), error:String(error && error.message || error), partners:[] };
    });
  }
  function getBilateral(countryValue, partnerValue) {
    return getCountryProfile(countryValue).then(function (profile) {
      if (profile.status !== 'AVAILABLE') return null;
      var partnerId = countryIdFor(partnerValue) || code(partnerValue);
      return profile.partners.find(function (row) { return row.partnerCountryId === partnerId; }) || null;
    });
  }
  function getProductTrade(countryValue, productValue, scopeValue) {
    return getCountryProfile(countryValue).then(function (profile) {
      if (profile.status !== 'AVAILABLE') return null;
      var productId = text(productValue), scope = text(scopeValue).toUpperCase();
      return profile.products.find(function (row) {
        return row.productId === productId && (!scope || row.scope === scope);
      }) || null;
    });
  }
  function listCountries() {
    return ensureIndex().then(function () {
      return Object.values(indexData.countries).map(function (row) {
        return { countryId:row.countryId, countryName:row.countryName, iso2:row.iso2, status:row.status };
      });
    });
  }
  function getDiagnostics() {
    return Object.assign({}, diagnostics, {
      countryCount:indexData ? Object.keys(indexData.countries).length : 0,
      source:indexData && indexData.source ? indexData.source.provider : 'UN Comtrade'
    });
  }

  root.OmegaCountryTradeIntelligenceV1 = Object.freeze({
    version:'1.0.0',
    init:init,
    getCountryProfile:getCountryProfile,
    getIntegratedCountryReport:getIntegratedCountryReport,
    getLiveSettlementReport:getLiveSettlementReport,
    getBilateral:getBilateral,
    getProductTrade:getProductTrade,
    listCountries:listCountries,
    getDiagnostics:getDiagnostics,
    aggregateCountryRecord:aggregateCountryRecord
  });
})(typeof window !== 'undefined' ? window : globalThis);
