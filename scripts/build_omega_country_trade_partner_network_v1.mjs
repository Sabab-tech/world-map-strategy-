import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const EU_MEMBER_IDS = Object.freeze([
  'AUT','BEL','BGR','HRV','CYP','CZE','DNK','EST','FIN','FRA','DEU','GRC','HUN',
  'IRL','ITA','LVA','LTU','LUX','MLT','NLD','POL','PRT','ROU','SVK','SVN','ESP','SWE'
]);
const TIER_1_HUBS = Object.freeze([
  'USA','CHN','DEU','IND','JPN','FRA','GBR','RUS','ARE','SAU'
]);
const TIER_2_HUBS = Object.freeze([
  'KOR','CAN','ITA','NLD','SGP','AUS','BRA','MEX','TUR','ESP','CHE','BEL',
  'IDN','ZAF','EGY','NGA','TWN'
]);
const REGIONAL_HUBS = Object.freeze({
  Asia: ['CHN','IND','JPN','KOR','SGP','IDN','ARE','SAU','TUR','RUS'],
  Europe: ['DEU','FRA','GBR','ITA','NLD','ESP','CHE','BEL','POL','RUS'],
  Africa: ['ZAF','EGY','NGA','KEN','MAR','ARE','SAU'],
  'North America': ['USA','CAN','MEX'],
  'South America': ['BRA','ARG','CHL','COL','PER'],
  Oceania: ['AUS','NZL']
});
const SOURCE_FILES = Object.freeze({
  countryRoster: 'minister_country_roster_manifest_v1.json',
  coordinates: 'countries.json',
  landBorders: 'country_general_data_registry_v1.json'
});

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function haversineKm(a, b) {
  if (!a || !b || finite(a.lat) === null || finite(a.lng) === null ||
      finite(b.lat) === null || finite(b.lng) === null) return Infinity;
  const radians = value => value * Math.PI / 180;
  const latDelta = radians(Number(b.lat) - Number(a.lat));
  const lngDelta = radians(Number(b.lng) - Number(a.lng));
  const x = Math.sin(latDelta / 2) ** 2 +
    Math.cos(radians(Number(a.lat))) * Math.cos(radians(Number(b.lat))) *
    Math.sin(lngDelta / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, x)));
}
function average(values) {
  return values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : 0;
}
function assertRoster(data) {
  if (!data || !data.baseline || !data.roster || !data.roster.countries ||
      !data.baseline.countries || !data.generalData || !data.countries) {
    throw new Error('TRADE_PARTNER_NETWORK_INPUTS_REQUIRED');
  }
  const ids = Object.keys(data.roster.countries).sort();
  if (ids.length !== 197 || new Set(ids).size !== 197) throw new Error('PLAYABLE_COUNTRY_ROSTER_MUST_BE_197');
  if (Object.keys(data.baseline.countries).length !== 197 || data.baseline.countryCount !== 197) {
    throw new Error('COMMERCIAL_BASELINE_COUNTRY_ROSTER_MUST_BE_197');
  }
  for (const id of ids) {
    if (!data.baseline.countries[id]) throw new Error('COMMERCIAL_BASELINE_COUNTRY_MISSING:' + id);
  }
  for (const id of EU_MEMBER_IDS) {
    if (!data.roster.countries[id]) throw new Error('EU_MEMBER_NOT_IN_PLAYABLE_ROSTER:' + id);
  }
  return ids;
}

export function buildCountryTradePartnerNetworkV1(data) {
  const ids = assertRoster(data);
  const playable = new Set(ids);
  const geoRows = Array.isArray(data.countries) ? data.countries : [];
  const geo = Object.create(null);
  for (const row of geoRows) {
    const id = String(row && row.iso3 || '').trim().toUpperCase();
    if (id) geo[id] = row;
  }
  const missingCoordinates = ids.filter(id =>
    !geo[id] || finite(geo[id].lat) === null || finite(geo[id].lng) === null);
  if (missingCoordinates.length) {
    throw new Error('TRADE_PARTNER_COORDINATES_MISSING:' + missingCoordinates.join(','));
  }

  const records = Array.isArray(data.generalData.countries)
    ? data.generalData.countries : Object.values(data.generalData.countries || {});
  const generalByCountry = Object.create(null);
  for (const row of records) {
    const id = String(row && row.identity && row.identity[2] || '').trim().toUpperCase();
    if (id) generalByCountry[id] = row;
  }
  const euMembers = new Set(EU_MEMBER_IDS);
  const tier1 = new Set(TIER_1_HUBS);
  const tier2 = new Set(TIER_2_HUBS);
  const distances = Object.create(null);
  for (const countryId of ids) {
    distances[countryId] = ids.filter(other => other !== countryId).map(other => ({
      id: other, distanceKm: haversineKm(geo[countryId], geo[other])
    })).sort((a, b) => a.distanceKm - b.distanceKm || a.id.localeCompare(b.id));
  }

  const selectedEdges = Object.create(null);
  for (const countryId of ids) {
    const scoreByPartner = new Map();
    const add = (partnerId, score) => {
      const partner = String(partnerId || '').trim().toUpperCase();
      if (!playable.has(partner) || partner === countryId) return;
      const previous = scoreByPartner.get(partner) || 0;
      if (score > previous) scoreByPartner.set(partner, score);
    };
    const country = data.roster.countries[countryId];
    const continent = country.continent || geo[countryId].continent || '';

    // Every recorded land neighbour in the 197-country playable roster is retained.
    const neighbourIds = generalByCountry[countryId] &&
      generalByCountry[countryId].generalFacts &&
      generalByCountry[countryId].generalFacts[8];
    for (const neighbour of Array.isArray(neighbourIds) ? neighbourIds : []) {
      add(neighbour, 100);
    }

    // Nearby playable markets are present even when they do not share a land border.
    for (const item of distances[countryId].slice(0, 5)) {
      add(item.id, 97 - Math.min(4, item.distanceKm / 3000));
    }

    // The 27 EU members retain country-by-country links, rather than one EU pseudo-country.
    if (euMembers.has(countryId)) {
      const nearbyEu = distances[countryId].filter(item => euMembers.has(item.id)).slice(0, 10);
      for (const item of nearbyEu) add(item.id, 98 - Math.min(3, item.distanceKm / 4000));
      for (const partner of ['DEU','FRA','ITA','NLD','ESP','POL','BEL']) add(partner, 95);
    }

    // Regional hubs provide wider routes without requiring a separate market engine per country.
    for (const partner of REGIONAL_HUBS[continent] || []) {
      const distanceKm = haversineKm(geo[countryId], geo[partner]);
      add(partner, 91 - Math.min(6, distanceKm / 5000));
    }

    // Major economies connect across regions; core hubs connect to every other core hub.
    const coreCandidates = TIER_1_HUBS.filter(partner => partner !== countryId)
      .map(id => ({ id, distanceKm: haversineKm(geo[countryId], geo[id]) }))
      .sort((a, b) => {
        const aSameContinent = data.roster.countries[a.id].continent === continent ? 1 : 0;
        const bSameContinent = data.roster.countries[b.id].continent === continent ? 1 : 0;
        return bSameContinent - aSameContinent ||
          a.distanceKm - b.distanceKm || a.id.localeCompare(b.id);
      });
    const coreLimit = tier1.has(countryId) ? coreCandidates.length : 4;
    for (const partner of coreCandidates.slice(0, coreLimit)) {
      add(partner.id, tier1.has(countryId) ? 99 : 86 - Math.min(4, partner.distanceKm / 10000));
    }

    const targetCount = tier1.has(countryId) ? 24 :
      tier2.has(countryId) ? 20 : euMembers.has(countryId) ? 18 : 15;
    const ranked = [...scoreByPartner.entries()].map(([id, score]) => ({
      id, score, distanceKm: haversineKm(geo[countryId], geo[id])
    })).sort((a, b) =>
      b.score - a.score || a.distanceKm - b.distanceKm || a.id.localeCompare(b.id));
    const selected = ranked.slice(0, targetCount);
    if (selected.length < 15) {
      for (const item of distances[countryId]) {
        if (selected.some(row => row.id === item.id)) continue;
        selected.push({ id: item.id, score: 80 - Math.min(10, item.distanceKm / 10000) });
        if (selected.length >= 15) break;
      }
    }
    selectedEdges[countryId] = new Map(selected.map(row => [row.id, row.score]));
  }

  // A partner edge is bilateral. The reverse preference keeps a lower but explicit score.
  for (const countryId of ids) {
    for (const [partnerId, score] of [...selectedEdges[countryId].entries()]) {
      if (!selectedEdges[partnerId].has(countryId)) {
        selectedEdges[partnerId].set(countryId, Math.min(88, Math.max(62, score - 8)));
      }
    }
  }

  const output = JSON.parse(JSON.stringify(data.baseline));
  const partnerCounts = [];
  const euPeerCounts = [];
  let borderLinkCount = 0;
  let missingBorderLinks = 0;
  const undirected = Object.create(null);
  for (const countryId of ids) {
    const partners = [...selectedEdges[countryId].entries()]
      .map(([id, weight]) => [id, Math.max(0, Math.min(100, Math.round(weight)))])
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    output.countries[countryId].tradePartners = partners;
    partnerCounts.push(partners.length);
    euPeerCounts.push(euMembers.has(countryId)
      ? partners.filter(row => euMembers.has(row[0])).length : null);
    undirected[countryId] = new Set(partners.map(row => row[0]));
    const neighbourIds = generalByCountry[countryId] &&
      generalByCountry[countryId].generalFacts &&
      generalByCountry[countryId].generalFacts[8];
    for (const neighbour of Array.isArray(neighbourIds) ? neighbourIds : []) {
      const partner = String(neighbour || '').trim().toUpperCase();
      if (!playable.has(partner) || partner === countryId) continue;
      borderLinkCount++;
      if (!selectedEdges[countryId].has(partner)) missingBorderLinks++;
    }
  }

  const connected = new Set([ids[0]]);
  const queue = [ids[0]];
  while (queue.length) {
    const current = queue.shift();
    for (const partner of undirected[current]) {
      if (!connected.has(partner)) {
        connected.add(partner);
        queue.push(partner);
      }
    }
    // The test treats the network as undirected even if an input edge is one-sided.
    for (const candidate of ids) {
      if (undirected[candidate].has(current) && !connected.has(candidate)) {
        connected.add(candidate);
        queue.push(candidate);
      }
    }
  }
  const minimumPartners = Math.min(...partnerCounts);
  const minimumEuPeers = Math.min(...euPeerCounts.filter(value => value !== null));
  const networkIsConnected = connected.size === ids.length;
  if (minimumPartners < 15) throw new Error('TRADE_PARTNER_MINIMUM_NOT_MET:' + minimumPartners);
  if (missingBorderLinks) throw new Error('PLAYABLE_LAND_NEIGHBOUR_LINKS_MISSING:' + missingBorderLinks);
  if (minimumEuPeers < 8) throw new Error('EU_PARTNER_COVERAGE_BELOW_8:' + minimumEuPeers);
  if (!networkIsConnected) throw new Error('TRADE_PARTNER_GRAPH_DISCONNECTED:' + connected.size);

  output.partnerNetwork = {
    schemaVersion: 1,
    networkId: 'OMEGA_197_COUNTRY_TRADE_PARTNER_NETWORK_V1',
    method: 'GEOGRAPHIC_NEIGHBOURS_EU_SINGLE_MARKET_REGIONAL_HUBS_AND_GLOBAL_CORE_HUBS',
    countryCount: ids.length,
    minPartnersPerCountry: minimumPartners,
    maxPartnersPerCountry: Math.max(...partnerCounts),
    averagePartnersPerCountry: average(partnerCounts),
    symmetricPreferenceLinks: true,
    weaklyConnected: networkIsConnected,
    playableLandBorderDirectedLinkCount: borderLinkCount,
    missingPlayableLandBorderLinkCount: missingBorderLinks,
    euMemberCount: euMembers.size,
    minimumEuPeerPartners: minimumEuPeers,
    tier1CoreHubs: TIER_1_HUBS.slice(),
    tier2RegionalEconomies: TIER_2_HUBS.slice(),
    weights: {
      scale: '0_TO_100_PREFERENCE_PRIORITY',
      representsObservedTradeShare: false,
      representsCompletedContractOrShipment: false,
      source: 'GEOGRAPHIC_AND_GAMEPLAY_NETWORK_RULES'
    },
    playerCountrySlot: {
      enabled: true,
      selection: 'DYNAMICALLY_RESERVE_ONE_OF_15_NPC_RELATIONSHIP_CANDIDATE_SLOTS',
      playerCountryAutomation: false,
      blockedByWarOrSanctions: true
    },
    sourceInputs: SOURCE_FILES
  };
  return {
    baseline: output,
    diagnostics: {
      countryCount: ids.length,
      minimumPartners: minimumPartners,
      maximumPartners: Math.max(...partnerCounts),
      averagePartners: average(partnerCounts),
      missingCoordinates: missingCoordinates.length,
      playableLandBorderLinks: borderLinkCount,
      missingPlayableLandBorderLinks: missingBorderLinks,
      minimumEuPeerPartners: minimumEuPeers,
      weaklyConnectedCountries: connected.size,
      tier1HubPartnerCounts: Object.fromEntries(TIER_1_HUBS.map(id => [id, output.countries[id].tradePartners.length]))
    }
  };
}

async function readJson(relativePath) {
  return JSON.parse(await fs.readFile(new URL('../' + relativePath, import.meta.url), 'utf8'));
}
async function loadInputs() {
  const [baseline, roster, countries, generalData] = await Promise.all([
    readJson('omega_global_commercial_baseline_v1.json'),
    readJson('minister_country_roster_manifest_v1.json'),
    readJson('countries.json'),
    readJson('country_general_data_registry_v1.json')
  ]);
  return { baseline, roster, countries, generalData };
}
async function main() {
  const inputs = await loadInputs();
  const result = buildCountryTradePartnerNetworkV1(inputs);
  const baselinePath = new URL('../omega_global_commercial_baseline_v1.json', import.meta.url);
  if (process.argv.slice(2).includes('--check')) {
    const changedCountries = Object.keys(inputs.roster.countries).filter(id =>
      JSON.stringify(inputs.baseline.countries[id].tradePartners || null) !==
      JSON.stringify(result.baseline.countries[id].tradePartners));
    if (changedCountries.length ||
        JSON.stringify(inputs.baseline.partnerNetwork || null) !== JSON.stringify(result.baseline.partnerNetwork)) {
      throw new Error('TRADE_PARTNER_NETWORK_DRIFT:' + changedCountries.slice(0, 12).join(','));
    }
    console.log('OMEGA 197-country trade-partner network check passed.');
  } else {
    await fs.writeFile(baselinePath, JSON.stringify(result.baseline) + '\n', 'utf8');
    console.log('OMEGA 197-country trade-partner network generated.');
  }
  console.log(JSON.stringify(result.diagnostics));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error && error.message ? error.message : error);
    process.exitCode = 1;
  });
}
