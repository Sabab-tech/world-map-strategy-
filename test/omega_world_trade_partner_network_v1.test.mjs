import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const network = JSON.parse(await readFile(new URL('../omega_world_trade_partner_network_v1.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(await readFile(new URL('../minister_country_roster_manifest_v1.json', import.meta.url), 'utf8'));
const geography = JSON.parse(await readFile(new URL('../countries.json', import.meta.url), 'utf8'));
const countryIds = Object.keys(manifest.countries).sort();
const geoById = new Map(geography.filter(row => row.iso3).map(row => [row.iso3, row]));
const EU = ["AUT","BEL","BGR","HRV","CYP","CZE","DNK","EST","FIN","FRA","DEU","GRC","HUN","IRL","ITA","LVA","LTU","LUX","MLT","NLD","POL","PRT","ROU","SVK","SVN","ESP","SWE"];
const HUBS = ["USA","CHN","IND","DEU","JPN","GBR","FRA","RUS","CAN","MEX","BRA","AUS","KOR","IDN","SGP","TUR","SAU","ARE","ITA","ESP","NLD","CHE","ZAF","EGY","NGA","ARG","POL","BGD","PAK","IRN","KAZ","NOR","SWE","NZL","THA","MYS","VNM","QAT"];
function distanceKm(a, b) {
  const radians = value => Number(value) * Math.PI / 180;
  const lat1 = radians(a.lat), lat2 = radians(b.lat);
  const dLat = lat2 - lat1, dLng = radians(b.lng) - radians(a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
test('partner network covers exactly the canonical 197-country roster', () => {
  assert.equal(network.datasetId, 'OMEGA_WORLD_TRADE_PARTNER_NETWORK_V1');
  assert.equal(network.countryScope.countryCount, 197);
  assert.equal(Object.keys(network.countries).length, 197);
  assert.deepEqual(Object.keys(network.countries).sort(), countryIds);
  assert.equal(network.coverage.countryCount, 197);
  assert.equal(network.coverage.everyPartnerIsCanonical197Country, true);
});
test('every country has at least 15 unique, self-free canonical trade partners', () => {
  const canonical = new Set(countryIds);
  for (const countryId of countryIds) {
    const row = network.countries[countryId];
    assert.equal(row.countryId, countryId);
    assert.ok(row.partners.length >= 15, countryId + ' has fewer than 15 partners');
    assert.equal(row.partnerCount, row.partners.length);
    const seen = new Set();
    for (const partner of row.partners) {
      assert.ok(canonical.has(partner.countryId), countryId + ' references a non-canonical partner');
      assert.notEqual(partner.countryId, countryId, countryId + ' lists itself');
      assert.ok(!seen.has(partner.countryId), countryId + ' has a duplicate partner');
      seen.add(partner.countryId);
      assert.ok(Number.isFinite(partner.distanceKm) && partner.distanceKm >= 0);
      assert.ok(Number.isFinite(partner.preferenceWeight) && partner.preferenceWeight > 0);
    }
  }
  assert.ok(network.coverage.minimumPartnerCount >= 15);
  assert.equal(network.coverage.allCountriesMeetMinimum15, true);
});
test('all connections are reciprocal and the entire 197-country graph is connected', () => {
  for (const countryId of countryIds) {
    for (const partner of network.countries[countryId].partners) {
      const reverse = network.countries[partner.countryId].partners.find(row => row.countryId === countryId);
      assert.ok(reverse, 'missing reverse edge: ' + countryId + ' -> ' + partner.countryId);
      assert.equal(reverse.distanceKm, partner.distanceKm);
      assert.deepEqual(reverse.relationshipTypes, partner.relationshipTypes);
    }
  }
  const visited = new Set();
  let components = 0;
  for (const id of countryIds) {
    if (visited.has(id)) continue;
    components++;
    const queue = [id];
    visited.add(id);
    while (queue.length) {
      const current = queue.pop();
      for (const partner of network.countries[current].partners) {
        if (!visited.has(partner.countryId)) {
          visited.add(partner.countryId);
          queue.push(partner.countryId);
        }
      }
    }
  }
  assert.equal(components, 1);
  assert.equal(network.coverage.connectedComponents, 1);
  assert.equal(network.coverage.allEdgesReciprocal, true);
});
test('EU member countries remain linked as one complete partner network', () => {
  assert.equal(network.coverage.euMemberCountryCount, 27);
  assert.equal(network.generation.euMembersFullyConnected, true);
  for (const countryId of EU) {
    assert.ok(countryIds.includes(countryId));
    const partners = new Set(network.countries[countryId].partners.map(row => row.countryId));
    for (const other of EU) {
      if (other !== countryId) assert.ok(partners.has(other), countryId + ' is missing EU partner ' + other);
    }
  }
});
test('major world economies receive a wider partner network', () => {
  assert.equal(network.coverage.globalHubCountryCount, HUBS.length);
  for (const id of HUBS) {
    assert.ok(network.countries[id].partnerCount >= HUBS.length - 1, id + ' is missing the global hub mesh');
    assert.equal(network.countries[id].networkTier, 'GLOBAL_HUB');
  }
  for (const id of ['USA', 'CHN', 'FRA', 'GBR', 'RUS', 'ARE', 'SAU', 'JPN', 'DEU', 'IND']) {
    assert.ok(network.countries[id].partnerCount >= 45, id + ' needs a wide commercial network');
  }
});
test('each country retains its nearest geography-based markets in its partner list', () => {
  for (const id of countryIds) {
    const source = geoById.get(id);
    const nearest = geography.filter(row => row.iso3 && countryIds.includes(row.iso3) && row.iso3 !== id)
      .map(row => ({ id: row.iso3, distance: distanceKm(source, row) }))
      .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)).slice(0, 8);
    const partners = new Set(network.countries[id].partners.map(row => row.countryId));
    for (const row of nearest) assert.ok(partners.has(row.id), id + ' is missing nearby market ' + row.id);
  }
});
test('partner rows are not treaties, executed trade, or player-country automation', () => {
  assert.equal(network.source.historicalTradeDataUsed, false);
  assert.equal(network.source.tradeValueOrVolumeUsed, false);
  assert.equal(network.policies.partnerRowsArePreferences, true);
  assert.equal(network.policies.partnerRowDoesNotCreateAgreement, true);
  assert.equal(network.policies.existingMarketPriceDemandFxSanctionsWarContractAndSettlementAuthoritiesRemainRequired, true);
  assert.equal(network.playerCountryPolicy.everyNpcCountryReservesOnePlayerCountryPartnerSlot, true);
  assert.equal(network.playerCountryPolicy.playerSlotAppliedAtRuntime, true);
  assert.equal(network.playerCountryPolicy.selectedPlayerCountryAutonomousDecisionEnabled, false);
  assert.equal(network.playerCountryPolicy.selectedPlayerCountryIsSkippedByExistingTradeDecisionEngine, true);
});
