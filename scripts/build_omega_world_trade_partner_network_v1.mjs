import fs from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);
const ROSTER_URL = new URL('minister_country_roster_manifest_v1.json', ROOT);
const GEOGRAPHY_URL = new URL('countries.json', ROOT);
const OUTPUT_URL = new URL('omega_world_trade_partner_network_v1.json', ROOT);
const MINIMUM_PARTNERS = 15;
const EU_MEMBER_IDS = ["AUT","BEL","BGR","HRV","CYP","CZE","DNK","EST","FIN","FRA","DEU","GRC","HUN","IRL","ITA","LVA","LTU","LUX","MLT","NLD","POL","PRT","ROU","SVK","SVN","ESP","SWE"];
const GLOBAL_HUB_IDS = ["USA","CHN","IND","DEU","JPN","GBR","FRA","RUS","CAN","MEX","BRA","AUS","KOR","IDN","SGP","TUR","SAU","ARE","ITA","ESP","NLD","CHE","ZAF","EGY","NGA","ARG","POL","BGD","PAK","IRN","KAZ","NOR","SWE","NZL","THA","MYS","VNM","QAT"];

function haversineKm(a, b) {
  const radians = value => Number(value) * Math.PI / 180;
  const lat1 = radians(a.lat), lat2 = radians(b.lat);
  const dLat = lat2 - lat1, dLng = radians(b.lng) - radians(a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function nearest(source, candidates, count) {
  return candidates.filter(row => row.id !== source.id)
    .map(row => ({ row, distanceKm: haversineKm(source, row) }))
    .sort((a, b) => a.distanceKm - b.distanceKm || a.row.id.localeCompare(b.row.id))
    .slice(0, count);
}
function addEdge(edges, a, b, reason) {
  if (a === b) return;
  const key = a < b ? a + '|' + b : b + '|' + a;
  let edge = edges.get(key);
  if (!edge) {
    edge = { a: a < b ? a : b, b: a < b ? b : a, reasons: new Set() };
    edges.set(key, edge);
  }
  edge.reasons.add(reason);
}
function countComponents(ids, countries) {
  const visited = new Set();
  let components = 0;
  for (const id of ids) {
    if (visited.has(id)) continue;
    components++;
    const queue = [id];
    visited.add(id);
    while (queue.length) {
      const current = queue.pop();
      for (const partner of countries[current].partners) {
        if (!visited.has(partner.countryId)) {
          visited.add(partner.countryId);
          queue.push(partner.countryId);
        }
      }
    }
  }
  return components;
}
export function buildWorldTradePartnerNetwork(rosterManifest, geographyRows) {
  const ids = Object.keys(rosterManifest?.countries || {}).sort();
  if (ids.length !== 197 || new Set(ids).size !== 197) throw new Error('CANONICAL_COUNTRY_ROSTER_MUST_BE_197');
  const geoById = new Map((Array.isArray(geographyRows) ? geographyRows : [])
    .filter(row => row && row.iso3).map(row => [String(row.iso3).toUpperCase(), row]));
  const missing = ids.filter(id => {
    const row = geoById.get(id);
    return !row || !Number.isFinite(Number(row.lat)) || !Number.isFinite(Number(row.lng));
  });
  if (missing.length) throw new Error('COUNTRY_GEOGRAPHY_MISSING:' + missing.join(','));
  const rosterSet = new Set(ids);
  const euMembers = EU_MEMBER_IDS.filter(id => rosterSet.has(id));
  const hubs = GLOBAL_HUB_IDS.filter(id => rosterSet.has(id));
  if (euMembers.length !== 27) throw new Error('EU_MEMBER_ROSTER_MUST_BE_27');
  if (hubs.length !== GLOBAL_HUB_IDS.length) throw new Error('GLOBAL_HUB_ROSTER_MISMATCH');
  const rows = ids.map(id => {
    const source = geoById.get(id);
    return { id, name: source.name, continent: source.continent || 'Unknown',
      subregion: source.subregion || source.intermediateRegion || source.continent || 'Unknown',
      lat: Number(source.lat), lng: Number(source.lng) };
  });
  const byId = new Map(rows.map(row => [row.id, row]));
  const hubRows = hubs.map(id => byId.get(id));
  const hubSet = new Set(hubs), euSet = new Set(euMembers);
  const edges = new Map();
  for (const country of rows) {
    for (const item of nearest(country, rows, 8))
      addEdge(edges, country.id, item.row.id, 'GEOGRAPHICALLY_NEAR_CENTROID');
    const sameSubregion = rows.filter(row => row.subregion === country.subregion);
    for (const item of nearest(country, sameSubregion, 4))
      addEdge(edges, country.id, item.row.id, 'SAME_UNSD_SUBREGION');
    for (const item of nearest(country, hubRows, 4))
      addEdge(edges, country.id, item.row.id, 'GLOBAL_HUB_ACCESS');
  }
  const nonHubs = rows.filter(row => !hubSet.has(row.id));
  for (const hubId of hubs) {
    for (const otherId of hubs) addEdge(edges, hubId, otherId, 'GLOBAL_HUB_NETWORK');
    for (const item of nearest(byId.get(hubId), nonHubs, 12))
      addEdge(edges, hubId, item.row.id, 'REGIONAL_HUB_REACH');
  }
  for (const a of euMembers) {
    for (const b of euMembers) if (a !== b) addEdge(edges, a, b, 'EU_SINGLE_MARKET_NETWORK');
  }
  const degree = new Map(ids.map(id => [id, 0]));
  for (const edge of edges.values()) {
    degree.set(edge.a, degree.get(edge.a) + 1);
    degree.set(edge.b, degree.get(edge.b) + 1);
  }
  for (const country of rows) {
    for (const item of nearest(country, rows, 196)) {
      if (degree.get(country.id) >= MINIMUM_PARTNERS) break;
      const key = country.id < item.row.id ? country.id + '|' + item.row.id : item.row.id + '|' + country.id;
      if (edges.has(key)) continue;
      addEdge(edges, country.id, item.row.id, 'MINIMUM_NETWORK_COMPLETION');
      degree.set(country.id, degree.get(country.id) + 1);
      degree.set(item.row.id, degree.get(item.row.id) + 1);
    }
  }
  const weight = {
    EU_SINGLE_MARKET_NETWORK: 100, GLOBAL_HUB_NETWORK: 98, GLOBAL_HUB_ACCESS: 93,
    SAME_UNSD_SUBREGION: 91, GEOGRAPHICALLY_NEAR_CENTROID: 88,
    REGIONAL_HUB_REACH: 85, MINIMUM_NETWORK_COMPLETION: 78
  };
  const partnersByCountry = new Map(ids.map(id => [id, []]));
  for (const edge of edges.values()) {
    const a = byId.get(edge.a), b = byId.get(edge.b);
    const relationshipTypes = [...edge.reasons].sort();
    const preferenceWeight = Math.max(...relationshipTypes.map(reason => weight[reason] || 75));
    const distanceKm = Number(haversineKm(a, b).toFixed(1));
    partnersByCountry.get(edge.a).push({ countryId: edge.b, distanceKm, preferenceWeight, relationshipTypes });
    partnersByCountry.get(edge.b).push({ countryId: edge.a, distanceKm, preferenceWeight, relationshipTypes });
  }
  const countries = {};
  for (const id of ids) {
    const source = byId.get(id);
    const partners = partnersByCountry.get(id)
      .sort((a, b) => b.preferenceWeight - a.preferenceWeight ||
        a.distanceKm - b.distanceKm || a.countryId.localeCompare(b.countryId));
    if (partners.length < MINIMUM_PARTNERS) throw new Error('MINIMUM_PARTNER_COUNT_FAILED:' + id);
    countries[id] = {
      countryId: id, countryName: source.name, continent: source.continent,
      subregion: source.subregion,
      networkTier: hubSet.has(id) ? 'GLOBAL_HUB' : euSet.has(id) ? 'EU_CORE' : 'REGIONAL_MARKET',
      partnerCount: partners.length, partners
    };
  }
  const counts = ids.map(id => countries[id].partnerCount);
  const directedPartnerRows = counts.reduce((sum, count) => sum + count, 0);
  const connectedComponents = countComponents(ids, countries);
  if (connectedComponents !== 1) throw new Error('TRADE_PARTNER_GRAPH_DISCONNECTED:' + connectedComponents);
  return {
    schemaVersion: 1,
    datasetId: 'OMEGA_WORLD_TRADE_PARTNER_NETWORK_V1',
    title: 'OMEGA 197-Country Preferred Trade Partner Network',
    countryScope: { identitySource: 'minister_country_roster_manifest_v1.json', identityField: 'ISO3', countryCount: 197 },
    source: {
      geographicSource: 'countries.json',
      geographicClassification: 'UNSD M49 and Natural Earth metadata already present in countries.json',
      distanceMethod: 'HAVERSINE_DISTANCE_BETWEEN_COUNTRY_CENTROID_OR_LABEL_COORDINATES',
      historicalTradeDataUsed: false, tradeValueOrVolumeUsed: false,
      note: 'This is a curated simulation preference graph. It does not claim observed bilateral trade, border adjacency, a signed treaty, or a completed transaction.'
    },
    generation: {
      algorithm: 'GEOGRAPHICALLY_NEAR_PLUS_SUBREGION_PLUS_GLOBAL_HUBS_PLUS_EU_NETWORK',
      nearestGeographicPartnersPerCountry: 8, sameSubregionPartnersPerCountry: 4,
      nearestGlobalHubAccessPerCountry: 4, globalHubIds: hubs,
      europeanUnionMemberIds: euMembers, euMembersFullyConnected: true,
      undirectedSymmetricEdges: true, minimumPartnerCount: MINIMUM_PARTNERS
    },
    playerCountryPolicy: {
      selectedPlayerCountryMayAppearAsPartner: true,
      everyNpcCountryReservesOnePlayerCountryPartnerSlot: true,
      playerSlotAppliedAtRuntime: true,
      selectedPlayerCountryAutonomousDecisionEnabled: false,
      selectedPlayerCountryIsSkippedByExistingTradeDecisionEngine: true
    },
    policies: {
      partnerRowsArePreferences: true, partnerRowDoesNotCreateAgreement: true,
      partnerRowDoesNotGuaranteeDiplomaticApproval: true, partnerRowDoesNotGuaranteeStockOrDemand: true,
      existingMarketPriceDemandFxSanctionsWarContractAndSettlementAuthoritiesRemainRequired: true
    },
    coverage: {
      countryCount: 197, euMemberCountryCount: euMembers.length, globalHubCountryCount: hubs.length,
      directedPartnerRows, undirectedConnectionCount: directedPartnerRows / 2,
      minimumPartnerCount: Math.min(...counts), maximumPartnerCount: Math.max(...counts),
      averagePartnerCount: Number((directedPartnerRows / counts.length).toFixed(2)),
      connectedComponents, allCountriesMeetMinimum15: counts.every(count => count >= MINIMUM_PARTNERS),
      everyPartnerIsCanonical197Country: true, allEdgesReciprocal: true
    },
    countries
  };
}
const manifest = JSON.parse(await fs.readFile(ROSTER_URL, 'utf8'));
const geography = JSON.parse(await fs.readFile(GEOGRAPHY_URL, 'utf8'));
const network = buildWorldTradePartnerNetwork(manifest, geography);
const output = JSON.stringify(network, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const existing = await fs.readFile(OUTPUT_URL, 'utf8');
  if (existing !== output) throw new Error('WORLD_TRADE_PARTNER_NETWORK_OUT_OF_DATE');
  console.log('WORLD TRADE PARTNER NETWORK BUILD CHECK PASSED');
  console.log('Countries:', network.coverage.countryCount);
  console.log('Minimum partners:', network.coverage.minimumPartnerCount);
  console.log('Maximum partners:', network.coverage.maximumPartnerCount);
  console.log('Average partners:', network.coverage.averagePartnerCount);
  console.log('Undirected connections:', network.coverage.undirectedConnectionCount);
  console.log('Connected components:', network.coverage.connectedComponents);
} else {
  await fs.writeFile(OUTPUT_URL, output);
  console.log('WORLD TRADE PARTNER NETWORK GENERATED');
  console.log('Countries:', network.coverage.countryCount);
  console.log('Minimum partners:', network.coverage.minimumPartnerCount);
  console.log('Undirected connections:', network.coverage.undirectedConnectionCount);
}
