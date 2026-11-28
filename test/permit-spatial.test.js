import test from 'node:test';
import assert from 'node:assert/strict';
import { createPermitGeocoder, locatePermitDong, parcelAddress } from '../scripts/permit-spatial.js';
import { groupPermitParcels } from '../permit-trends.js';

test('parcel groups preserve events and do not merge incomplete addresses or mountain lots with regular lots', () => {
  const rows = ['광주 동구 학동 0131번지', '광주 동구 학동 산131번지', '전남광주통합특별시 동구 학동 131', '광주 동구 용산동 블록', '광주 동구 용산동 블록'].map(address => ({ address }));
  assert.deepEqual(groupPermitParcels(rows), [[rows[0], rows[2]], [rows[1]], [rows[3]], [rows[4]]]);
});

const square = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
const hole = [[2, 2], [3, 2], [3, 3], [2, 3], [2, 2]];
const features = [{ properties: { adm_nm: '광주 동구 학동' }, geometry: { type: 'MultiPolygon', coordinates: [[square, hole]] } }];

test('spatial matching excludes boundaries, holes, and overlapping districts', () => {
  assert.equal(locatePermitDong([1, 1], features), '학동');
  assert.equal(locatePermitDong([0, 1], features), null);
  assert.equal(locatePermitDong([2.5, 2.5], features), null);
  assert.equal(locatePermitDong([1, 1], [...features, { ...features[0], properties: { adm_nm: '지원1동' } }]), null);
});

test('exact parcel lookups accept mountain lots, cache repeats and reject incomplete addresses', async () => {
  assert.equal(parcelAddress('광주 동구 용산동 블록'), null);
  assert.equal(parcelAddress('광주 동구 소태동 산223번지'), '소태동 산223');
  let calls = 0;
  const geocode = createPermitGeocoder('test', features, async () => {
    calls++;
    return { ok: true, json: async () => ({ documents: [{ x: '1', y: '1', address_name: '광주 동구 학동 131', address: { region_2depth_name: '동구' } }] }) };
  });
  assert.equal(await geocode('광주 동구 학동 131번지'), '학동');
  assert.equal(await geocode('전남광주통합특별시 동구 학동 131'), '학동');
  assert.equal(await geocode('광주 동구 학동 132'), null);
  assert.equal(calls, 2);
});
