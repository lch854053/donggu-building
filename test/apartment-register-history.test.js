import assert from 'node:assert/strict';
import test from 'node:test';
import { apartmentParcel, loadApartmentRegisterHistory } from '../apartment-register-history.js';

const parcel = apartmentParcel('2911010900118690000');
const recap = { ...parcel, sigunguCd: '12210', bldNm: '계림아이파크에스케이뷰', pmsDay: '20160531', stcnsDay: '20191205', useAprDay: '20221006' };

test('converts ordinary and mountain PNU and rejects keys without a main parcel number', () => {
  assert.deepEqual(parcel, { sigunguCd: '29110', bjdongCd: '10900', platGbCd: '0', bun: '1869', ji: '0000' });
  assert.equal(apartmentParcel('1221010900218690000').platGbCd, '1');
  assert.equal(apartmentParcel('1221010900100000000'), null);
  assert.equal(apartmentParcel('1221010900'), null);
});

test('reads the matching summary register and excludes another parcel on a later page', async () => {
  const actual = await loadApartmentRegisterHistory(parcel, async (op, query, page) => {
    assert.equal(op, 'getBrRecapTitleInfo');
    assert.deepEqual(query, parcel);
    return { items: [page === 1 ? { ...recap, ji: '0001' } : recap], totalCount: 2 };
  });
  assert.deepEqual(actual, { title: '총괄표제부', rows: [{ building: recap.bldNm, permit: '2016-05-31', start: '2019-12-05', approval: '2022-10-06' }] });
});

test('falls back to individual titles without borrowing missing dates across buildings', async () => {
  const actual = await loadApartmentRegisterHistory(parcel, async op => op === 'getBrRecapTitleInfo'
    ? { items: [], totalCount: 0 }
    : { items: [{ ...recap, dongNm: '101동', pmsDay: '00000000' }, { ...recap, dongNm: '102동', useAprDay: '' }], totalCount: 2 });
  assert.equal(actual.title, '표제부');
  assert.deepEqual(actual.rows.map(({ building, permit, approval }) => [building, permit, approval]), [
    [recap.bldNm + ' · 101동', '', '2022-10-06'], [recap.bldNm + ' · 102동', '2016-05-31', ''],
  ]);
  await assert.rejects(loadApartmentRegisterHistory(parcel, async () => ({ items: [], totalCount: 1 })), /미완료/);
});
