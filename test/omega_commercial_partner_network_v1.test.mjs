import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import { buildCountryTradePartnerNetworkV1 } from '../scripts/build_omega_country_trade_partner_network_v1.mjs';

const readJson = async path => JSON.parse(await fs.readFile(new URL('../' + path, import.meta.url), 'utf8'));
const [baseline, roster, countries, generalData] = await Promise.all([
  readJson('omega_global_commercial_baseline_v1.json'),
  readJson('minister_country_roster_manifest_v1.json'),
  readJson('countries.json'),
  readJson('country_general_data_registry_v1.json')
]);
const result = buildCountryTradePartnerNetworkV1({ baseline, roster, countries, generalData });
const ids = Object.keys(roster.countries).sort();
const playable = new Set(ids);
const eu = new Set([
  'AUT','BEL','BGR','HRV','CYP','CZE','DNK','EST','FIN','FRA','DEU','GRC','HUN',
  'IRL','ITA','LVA','LTU','LUX','MLT','NLD','POL','PRT','ROU','SVK','SVN','ESP','SWE'
]);
const coreHubs = ['USA','CHN','DEU','IND','JPN','FRA','GBR','RUS','ARE','SAU'];
const byIso3 = Object.fromEntries(generalData.countries.map(row => [row.identity?.[2], row]));

test('all 197 playable countries have at least 15 unique trade-partner candidates', () => {
  assert.equal(Object.keys(baseline.countries).length, 197);
  assert.equal(ids.length, 197);
  for (const countryId of ids) {
    const rows = baseline.countries[countryId].tradePartners;
    assert.ok(Array.isArray(rows), countryId + ': tradePartners missing');
    assert.ok(rows.length >= 15, countryId + ': fewer than 15 partners');
    const partners = rows.map(row => row[0]);
    assert.equal(new Set(partners).size, partners.length, countryId + ': duplicate partner');
    assert.equal(partners.includes(countryId), false, countryId + ': self partner');
    for (const partnerId of partners) assert.ok(playable.has(partnerId), countryId + ': unknown partner ' + partnerId);
    for (const row of rows) {
      assert.ok(Number.isInteger(row[1]) && row[1] >= 0 && row[1] <= 100,
        countryId + ': invalid preference score');
    }
  }
  assert.equal(baseline.partnerNetwork.countryCount, 197);
  assert.equal(baseline.partnerNetwork.minPartnersPerCountry >= 15, true);
});

test('all playable land neighbours and the three nearest playable countries are represented', () => {
  const geo = Object.fromEntries(countries.filter(row => row.iso3).map(row => [row.iso3, row]));
  const radians = value => value * Math.PI / 180;
  const distance = (a, b) => {
    const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
  };
  for (const countryId of ids) {
    const partners = new Set(baseline.countries[countryId].tradePartners.map(row => row[0]));
    const neighbours = byIso3[countryId]?.generalFacts?.[8] || [];
    for (const neighbour of neighbours) {
      if (playable.has(neighbour)) assert.ok(partners.has(neighbour), countryId + ': missing land neighbour ' + neighbour);
    }
    const nearest = ids.filter(id => id !== countryId).map(id => ({
      id, distance: distance(geo[countryId], geo[id])
    })).sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id)).slice(0, 3);
    for (const row of nearest) assert.ok(partners.has(row.id), countryId + ': missing nearby country ' + row.id);
  }
  assert.equal(baseline.partnerNetwork.playableLandBorderDirectedLinkCount, 628);
  assert.equal(baseline.partnerNetwork.missingPlayableLandBorderLinkCount, 0);
});

test('EU countries remain individual partners and the core hubs have broad global networks', () => {
  for (const countryId of eu) {
    const peerCount = baseline.countries[countryId].tradePartners.filter(row => eu.has(row[0])).length;
    assert.ok(peerCount >= 8, countryId + ': EU peer links below eight');
  }
  for (const countryId of coreHubs) {
    const partners = new Set(baseline.countries[countryId].tradePartners.map(row => row[0]));
    assert.ok(partners.size >= 24, countryId + ': core hub network is not wide');
    for (const otherHub of coreHubs) {
      if (otherHub !== countryId) assert.ok(partners.has(otherHub), countryId + ': missing core hub ' + otherHub);
    }
  }
  assert.equal(baseline.partnerNetwork.euMemberCount, 27);
  assert.equal(baseline.partnerNetwork.minimumEuPeerPartners >= 8, true);
});

test('the full country graph is connected and its generated content is reproducible without changing old partner shares', () => {
  const adjacency = Object.fromEntries(ids.map(id => [id, new Set(
    baseline.countries[id].tradePartners.map(row => row[0])
  )]));
  const visited = new Set([ids[0]]);
  const queue = [ids[0]];
  while (queue.length) {
    const current = queue.shift();
    for (const next of adjacency[current]) {
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
    for (const candidate of ids) {
      if (adjacency[candidate].has(current) && !visited.has(candidate)) {
        visited.add(candidate); queue.push(candidate);
      }
    }
  }
  assert.equal(visited.size, 197);
  assert.equal(baseline.partnerNetwork.weaklyConnected, true);
  assert.equal(baseline.partnerNetwork.weights.representsObservedTradeShare, false);
  assert.equal(baseline.partnerNetwork.weights.representsCompletedContractOrShipment, false);

  const rebuilt = result.baseline;
  assert.deepEqual(rebuilt.partnerNetwork, baseline.partnerNetwork);
  for (const countryId of ids) {
    assert.deepEqual(rebuilt.countries[countryId].tradePartners, baseline.countries[countryId].tradePartners,
      countryId + ': stored partner graph differs from deterministic builder');
    assert.deepEqual(rebuilt.countries[countryId].majorPartners, baseline.countries[countryId].majorPartners,
      countryId + ': legacy majorPartners data was modified');
  }
});
