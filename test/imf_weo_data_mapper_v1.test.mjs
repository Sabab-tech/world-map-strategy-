import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IMF_WEO_REFERENCE_YEAR,
  IMF_WEO_SERIES,
  parseImfWEODataMapperSeries
} from '../scripts/imf_weo_data_mapper_v1.mjs';

test('IMF DataMapper parser selects the newest valid year within the reference window', () => {
  const parsed = parseImfWEODataMapperSeries({
    values: {
      GGXWDG_NGDP: {
        BGD: { '2020': 38.1, '2022': 39.8, '2024': 40.2, '2025': 41.4, '2026': 42.0 },
        JPN: { '2019': 235.2, '2021': 240.1, '2025': 'n/a' },
        USA: { '2024': 121.0, '2025': null }
      }
    }
  }, 'GGXWDG_NGDP');
  assert.deepEqual(parsed.get('BGD'), { year: 2025, value: 41.4 });
  assert.deepEqual(parsed.get('JPN'), { year: 2021, value: 240.1 });
  assert.equal(parsed.has('USA'), false);
});

test('IMF DataMapper parser retains real zero values and ignores non-country aggregates', () => {
  const parsed = parseImfWEODataMapperSeries({
    values: {
      PCPIPCH: {
        BGD: { '2024': 0, '2025': 0.2 },
        WEOWORLD: { '2025': 3.1 },
        EUU: { '2025': 2.4 }
      }
    }
  }, 'PCPIPCH');
  assert.deepEqual(parsed.get('BGD'), { year: 2025, value: 0.2 });
  assert.equal(parsed.has('WEOWORLD'), false);
  assert.equal(parsed.has('EUU'), false);
});

test('the IMF fallback series are the six approved WEO indicators', () => {
  assert.deepEqual(Object.values(IMF_WEO_SERIES).map(row => row.code).sort(), [
    'GGR_NGDP', 'GGXCNL_NGDP', 'GGXWDG_NGDP', 'LUR', 'NID_NGDP', 'PCPIPCH'
  ]);
  assert.equal(IMF_WEO_REFERENCE_YEAR, 2025);
});
