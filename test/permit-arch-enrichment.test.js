import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOdcloudBuildingPermits } from '../api/_lib/archpms-odcloud.js';
import { enrichBuildingPermits } from '../scripts/permit-arch-enrichment.js';

const local = { platPlc: '광주광역시 동구 계림동 01869-0', archPmsDay: '2026-02-23', archGbCdNm: '증축', archNo: '테스트 허가', totArea: 96.5, mainPurpsCdNm: '업무시설' };
const basis = { platPlc: '전남광주통합특별시 동구 계림동 1869번지', archPmsDay: '20260223', archGbCdNm: '증축' };
const permit = { address: basis.platPlc, stage: '건축허가', day: '2026-02-23', kind: '증축' };

test('building supplement adds only empty fields on existing, uniquely identified permit rows', () => {
  const events = [{ ...permit, use: '공동주택', area: 100 }, { ...permit, stage: '착공' }];
  assert.equal(enrichBuildingPermits(events, [local], [basis]), 1);
  assert.deepEqual(events, [{ ...permit, use: '공동주택', area: 100, permitNo: local.archNo, odcloudFields: ['허가번호'] }, { ...permit, stage: '착공' }]);
  const missing = [{ ...permit, use: '' }];
  assert.equal(enrichBuildingPermits(missing, [local], [basis]), 1);
  assert.equal(missing[0].use, '업무시설');
  assert.equal(missing[0].area, 96.5);
});

test('ambiguous keys, different parcel types, and collective addresses do not match', () => {
  for (const [localRows, bases] of [
    [[local, { ...local }], [basis]], [[local], [basis, { ...basis }]],
    [[{ ...local, platPlc: '광주광역시 동구 계림동 산1869' }], [basis]],
    [[{ ...local, platPlc: '광주광역시 동구 계림동 1869 외 1' }], [basis]],
    [[{ ...local, archGbCdNm: '신축' }], [basis]],
  ]) {
    const events = [{ ...permit }];
    assert.equal(enrichBuildingPermits(events, localRows, bases), 0);
    assert.deepEqual(events, [permit]);
  }
});

test('ODCloud uses complete pagination and normalizes only known permit fields', async () => {
  const request = async url => {
    const page = new URL(url).searchParams.get('page');
    return Response.json({ data: [{ 허가번호: page, 연면적: '1,200.5', 전화번호: '미공개' }], totalCount: 2 });
  };
  const permits = await fetchOdcloudBuildingPermits('test', request);
  assert.deepEqual(permits.map(r => [r.archNo, r.totArea, r.전화번호]), [['1', 1200.5, undefined], ['2', 1200.5, undefined]]);
  await assert.rejects(fetchOdcloudBuildingPermits('test', async () => Response.json({ data: [], totalCount: 1 })), /미완료/);
  await assert.rejects(fetchOdcloudBuildingPermits('test', async () => new Response('', { status: 503 })), /HTTP 503/);
});
