import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { housingNameIndex, housingParcelLabel, loadHousingNames } from '../permit-housing-names.js';
import { permitMapParcel } from '../permit-map-data.js';

const districts = { '10900': { name: '계림동' } };
const pnu = '2911010900118690000';

test('matches exact parcels and prefers the K-apt management name across district code versions', () => {
  const names = housingNameIndex(districts, [
    [{ pnu, kaptName: '목록명', bass: { kaptName: '계림아이파크SK뷰' } }],
    [{ pnu: '1221010900118690000', complexNm: '다른 표기' }, { pnu: '1221010900218690000', complexNm: '산번지 단지' }],
  ]);
  const parcel = permitMapParcel('전남광주통합특별시 동구 계림동 1869번지');
  assert.equal(housingParcelLabel(parcel, names.get(parcel)), '계림동 1869번지 (계림아이파크SK뷰)');
  assert.equal(names.get('계림동 산1869'), '산번지 단지');
  assert.equal(names.has('계림동 1869-1'), false);
});

test('does not guess an ambiguous name or label an officetel as an apartment complex', () => {
  const names = housingNameIndex(districts, [
    [{ pnu, kaptName: '단지 A' }, { pnu, kaptName: '단지 B' }],
    [{ pnu, complexNm: '단지 A' }, { pnu: '2911010900103000000', complexNm: '오피스텔 이름', kind: '오피스텔' }],
  ]);
  assert.equal(names.get('계림동 1869'), '');
  assert.equal(names.has('계림동 300'), false);
});

test('loads the existing static catalogs and falls back to address only when unavailable', async () => {
  const names = await loadHousingNames(async path => Response.json(JSON.parse(await readFile(new URL(`..${path}`, import.meta.url), 'utf8'))));
  assert.equal(names.get('계림동 1869'), '계림아이파크SK뷰');
  assert.equal((await loadHousingNames(async () => new Response(null, { status: 503 }))).size, 0);
});
