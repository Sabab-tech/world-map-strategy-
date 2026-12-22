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
      importsUsd:null, exportsUsd:null, importRecordCount:0, exportRecordCount:0,
      importsNetWeightKg:null, exportsNetWeightKg:null,
      importsQuantity:null, exportsQuantity:null,
      importsQuantityUnit:null, exportsQuantityUnit:null,
      importsQuantityRecordCount:0, exportsQuantityRecordCount:0,
      importsQuantityUnitConflict:false, exportsQuantityUnitConflict:false
    };
  }
  function addObservedQuantity(target, prefix, row) {
    var weight = number(row && row.netWeightKg);
    if (weight !== null) target[prefix + 'NetWeightKg'] = addNullable(target[prefix + 'NetWeightKg'], weight);
    var quantity = number(row && row.quantity);
    if (quantity === null) return;
    var unit = text(row && row.quantityUnit) || null;
    var unitKey = prefix + 'QuantityUnit', quantityKey = prefix + 'Quantity';
    target[prefix + 'QuantityRecordCount']++;
    if (target[prefix + 'QuantityUnitConflict']) return;
    if (target[quantityKey] === null) {
      target[quantityKey] = quantity;
      target[unitKey] = unit;
      return;
    }
    if (target[unitKey] !== unit) {
      target[quantityKey] = null;
      target[unitKey] = null;
      target[prefix + 'QuantityUnitConflict'] = true;
      return;
    }
    target[quantityKey] += quantity;
  }
  function mergeFlowSide(target, source, prefix) {
    var moneyKey = prefix === 'imports' ? 'importsUsd' : 'exportsUsd';
    var weightKey = prefix + 'NetWeightKg';
    var quantityKey = prefix + 'Quantity';
    var unitKey = prefix + 'QuantityUnit';
    var countKey = prefix + 'QuantityRecordCount';
    var conflictKey = prefix + 'QuantityUnitConflict';
    target[moneyKey] = addNullable(target[moneyKey], source[moneyKey]);
    target[weightKey] = addNullable(target[weightKey], source[weightKey]);
    target[countKey] += source[countKey] || 0;
    if (source[conflictKey]) {
      target[quantityKey] = null; target[unitKey] = null; target[conflictKey] = true;
    } else if (source[quantityKey] !== null) {
      if (target[conflictKey]) return;
      if (target[quantityKey] === null) {
        target[quantityKey] = source[quantityKey]; target[unitKey] = source[unitKey];
      } else if (target[unitKey] === source[unitKey]) target[quantityKey] += source[quantityKey];
      else { target[quantityKey] = null; target[unitKey] = null; target[conflictKey] = true; }
    }
  }
  function pushFlow(target, flow, value, sourceRow) {
    var prefix = flow === 'IMPORT' ? 'imports' : 'exports';
    target[prefix + 'Usd'] = addNullable(target[prefix + 'Usd'], value);
    target[prefix === 'imports' ? 'importRecordCount' : 'exportRecordCount']++;
    addObservedQuantity(target, prefix, sourceRow || {});
  }
  function totalFromFlow(flow) {
    var imports = flow.importsUsd, exports = flow.exportsUsd;
    return {
      importsUsd:imports, exportsUsd:exports,
      tradeBalanceUsd:imports === null || exports === null ? null : exports - imports,
      importsNetWeightKg:flow.importsNetWeightKg, exportsNetWeightKg:flow.exportsNetWeightKg,
      importsQuantity:flow.importsQuantity, exportsQuantity:flow.exportsQuantity,
      importsQuantityUnit:flow.importsQuantityUnit, exportsQuantityUnit:flow.exportsQuantityUnit,
      importsQuantityRecordCount:flow.importsQuantityRecordCount, exportsQuantityRecordCount:flow.exportsQuantityRecordCount,
      importRecordCount:flow.importRecordCount, exportRecordCount:flow.exportRecordCount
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
    var productPartnerYears = new Map();
    var allYears = new Set();

    function ensureYear(map, year) {
      var key = String(year);
      if (!map.has(key)) map.set(key, emptyFlow());
      return map.get(key);
    }
    function addProduct(productMap, mappingRef, year, flow, value, sourceRow) {
      var key = groupKey(mappingRef);
      if (!productMap.has(key)) productMap.set(key, new Map());
      pushFlow(ensureYear(productMap.get(key), year), flow, value, sourceRow);
    }
    function addPartnerProduct(mappingRef, partnerId, year, flow, value, sourceRow) {
      var key = groupKey(mappingRef) + '|' + partnerId;
      if (!productPartnerYears.has(key)) productPartnerYears.set(key, { mappingKey:groupKey(mappingRef), partnerCountryId:partnerId, years:new Map() });
      pushFlow(ensureYear(productPartnerYears.get(key).years, year), flow, value, sourceRow);
    }

    observations.forEach(function (row) {
      var year = Number(row.year), value = number(row.tradeValueUsd);
      if (!Number.isInteger(year) || value === null) return;
      allYears.add(year);
      if (row.partnerCountryId === 'WORLD') {
        pushFlow(ensureYear(worldYears, year), row.flow, value, row);
        (row.mappings || []).forEach(function (mappingRef) {
          addProduct(worldProducts, mappingRef, year, row.flow, value, row);
        });
        return;
      }
      var partnerId = code(row.partnerCountryId);
      if (!index.countries[partnerId]) return;
      var partnerKey = partnerId;
      if (!partnerYears.has(partnerKey)) partnerYears.set(partnerKey, new Map());
      pushFlow(ensureYear(partnerYears.get(partnerKey), year), row.flow, value, row);
      (row.mappings || []).forEach(function (mappingRef) {
        addProduct(partnerProducts, mappingRef, year, row.flow, value, row);
        addPartnerProduct(mappingRef, partnerId, year, row.flow, value, row);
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
          if (!useWorldImport) { mergeFlowSide(partnerSum, flow, 'imports'); partnerSum.importRecordCount += flow.importRecordCount; }
          if (!useWorldExport) { mergeFlowSide(partnerSum, flow, 'exports'); partnerSum.exportRecordCount += flow.exportRecordCount; }
        });
        var result = {
          year:Number(yearKey),
          importsUsd:useWorldImport ? world.importsUsd : partnerSum.importsUsd,
          exportsUsd:useWorldExport ? world.exportsUsd : partnerSum.exportsUsd,
          importsNetWeightKg:world.importsNetWeightKg !== null ? world.importsNetWeightKg : partnerSum.importsNetWeightKg,
          exportsNetWeightKg:world.exportsNetWeightKg !== null ? world.exportsNetWeightKg : partnerSum.exportsNetWeightKg,
          importsQuantity:world.importsQuantity !== null ? world.importsQuantity : partnerSum.importsQuantity,
          exportsQuantity:world.exportsQuantity !== null ? world.exportsQuantity : partnerSum.exportsQuantity,
          importsQuantityUnit:world.importsQuantity !== null ? world.importsQuantityUnit : partnerSum.importsQuantityUnit,
          exportsQuantityUnit:world.exportsQuantity !== null ? world.exportsQuantityUnit : partnerSum.exportsQuantityUnit,
          importsQuantityRecordCount:world.importsQuantityRecordCount || partnerSum.importsQuantityRecordCount,
          exportsQuantityRecordCount:world.exportsQuantityRecordCount || partnerSum.exportsQuantityRecordCount,
          importRecordCount:useWorldImport ? world.importRecordCount : partnerSum.importRecordCount,
          exportRecordCount:useWorldExport ? world.exportRecordCount : partnerSum.exportRecordCount,
          dataScope:useWorldImport && useWorldExport ? 'WORLD_REPORTED' :
            useWorldImport || useWorldExport ? 'MIXED_WORLD_AND_ROSTER_PARTNERS' : 'SUM_OF_RECORDED_197_COUNTRY_PARTNERS'
        };
        result.tradeBalanceUsd = result.importsUsd === null || result.exportsUsd === null ? null : result.exportsUsd - result.importsUsd;
        return result;
      });
    }
    var annualTotals = annualWithFallback(worldYears, Array.from(partnerYears.values()));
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
      worldTotalsAvailable:worldYears.size > 0
    };

    var partners = Array.from(partnerYears.keys()).map(function (partnerId) {
      var yearRows = sortedYearRows(partnerYears.get(partnerId)).map(function (row) {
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
    var regionalBlocRows = aggregateRegionalBlocs(partnerYears);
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
          averageImportsNetWeightKg:average(partnerAnnual.map(function (row) { return row.importsNetWeightKg; })),
          averageExportsNetWeightKg:average(partnerAnnual.map(function (row) { return row.exportsNetWeightKg; })),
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
    getBilateral:getBilateral,
    getProductTrade:getProductTrade,
    listCountries:listCountries,
    getDiagnostics:getDiagnostics,
    aggregateCountryRecord:aggregateCountryRecord
  });
})(typeof window !== 'undefined' ? window : globalThis);
