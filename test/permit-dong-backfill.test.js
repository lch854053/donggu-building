import assert from 'node:assert/strict';
import test from 'node:test';
import { backfillPermitDongs, createCadastreLookup, makePermitPnu } from '../scripts/permit-dong-backfill.js';

const bounds = [126, 35, 127, 36];
const geometry = { type: 'Polygon', coordinates: [[[126.9, 35.1], [126.95, 35.1], [126.95, 35.15], [126.9, 35.15], [126.9, 35.1]]] };
const features = [{ geometry, properties: { adm_nm: '광주 동구 충장동' } }];
const inside = [126.925, 35.125];
const address = (parcel = '대인동 24-3') => `전남광주통합특별시 동구 ${parcel}`;
const row = (parcel, day = '2019-03-07') => ({ address: address(parcel), dong: '미분류', stage: '건축허가', day });

test('all years are considered without modifying already classified events or other fields', async () => {
  const known = { ...row('대인동 24-3'), dong: '다른동', area: 123 };
  const missing = row('대인동 25');
  const incomplete = row('대인동 블록');
  const events = [known, row('대인동 24-3'), row('대인동 24-3', '2025-01-01'), missing, incomplete];
  const result = await backfillPermitDongs(events, { features, points: { '대인동 24-3': inside }, cadastre: async parcels => {
    assert.deepEqual(parcels, ['대인동 25']);
    return new Map([['대인동 25', [126.9, 35.15]]]); // on boundary, do not guess
  } });
  assert.deepEqual(result, { footprint: 2, cadastre: 0, geocode: 0, remaining: 2 });
  assert.equal(known.dong, '다른동');
  assert.deepEqual(events.slice(1, 3).map(e => [e.day, e.stage, e.dong, e.dongMatch]), [
    ['2019-03-07', '건축허가', '충장동', 'footprint-boundary'], ['2025-01-01', '건축허가', '충장동', 'footprint-boundary'],
  ]);
  assert.equal(missing.dong, '미분류');
  assert.equal(incomplete.dong, '미분류');
});

test('cadastral lookup requests exact ordinary and mountain PNU; mismatched returned addresses are not accepted', async () => {
  const codes = new Map([['대인동', '10100']]);
  const pnu = '1221010100100240003';
  assert.equal(makePermitPnu('대인동 24-3', codes), pnu);
  assert.equal(makePermitPnu('대인동 산24-3', codes), '1221010100200240003');
  const lookup = createCadastreLookup({ codes, bounds, baseUrl: 'https://example.test', fetcher: async url => {
    assert.equal(url.searchParams.get('pnus'), `${pnu},1221010100200240003`);
    return Response.json({ features: [
      { properties: { pnu, addr: address() }, geometry },
      { properties: { pnu: '1221010100200240003', addr: address() }, geometry },
    ] });
  } });
  assert.deepEqual(await lookup(['대인동 24-3', '대인동 산24-3']), new Map([['대인동 24-3', inside]]));
});

test('a prior exact cadastral point is rechecked against the boundary on refresh', async () => {
  const events = [row('대인동 24-3')];
  const result = await backfillPermitDongs(events, { features, points: {}, cadastre: async () => assert.fail('stable coordinates should be reused'),
    previous: [{ ...row('대인동 24-3'), dong: '이전 행정동', dongMatch: 'cadastre-boundary', dongPoint: inside }],
  });
  assert.equal(result.cadastre, 1);
  assert.equal(events[0].dong, '충장동');
  assert.deepEqual(events[0].dongPoint, inside);
});
