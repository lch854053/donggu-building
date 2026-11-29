import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { permitMapGroups, permitMapParcel } from '../permit-map-data.js';
import { geometryPoint, parcelFromPnu } from '../scripts/build-permit-map-points.js';
import { sources } from '../permit-trends.js';

test('maps exact legal neighborhoods including 가, preserving mountain lots', () => {
  assert.equal(permitMapParcel('전남광주통합특별시 동구 금남로2가 0010-0001번지'), '금남로2가 10-1');
  assert.equal(permitMapParcel('광주 동구 내남동 산 0123번지'), '내남동 산123');
  assert.equal(permitMapParcel('광주 동구 내남동 0123번지'), '내남동 123');
  assert.equal(permitMapParcel('광주 동구 내남동 123 외 1'), null);
  assert.equal(permitMapParcel('광주 동구 내남동 0000번지'), null);
  const neighborhoods = { 10900: { name: '계림동' } };
  assert.equal(parcelFromPnu('1221010900118690000', neighborhoods), '계림동 1869');
  assert.equal(parcelFromPnu('2911010900218690001', neighborhoods), '계림동 산1869-1');
  assert.equal(parcelFromPnu('9999910900118690000', neighborhoods), null);
});

test('map groups all matching records by parcel and stage without reclassifying or dropping list records', () => {
  const points = { '계림동 1869': [126.926041, 35.16169] };
  const rows = [
    ...['승인 기록', '승인 기록', '사용검사 기록'].map(stage => ({ address: '동구 계림동 1869번지', dong: '미분류', stage })),
    { address: '동구 계림동 1868번지', stage: '승인 기록' },
    { address: '동구 계림동 1869번지', stage: '참고 행위' },
  ];
  const { parcels, total, plotted } = permitMapGroups(rows, points, sources.housing.stages);
  assert.equal(parcels.length, 1);
  assert.equal(total, 4);
  assert.equal(plotted, 3);
  assert.deepEqual([...parcels[0].stages], [['승인 기록', 2], ['사용검사 기록', 1]]);
  const approval = permitMapGroups(rows, points, sources.housing.stages, '승인 기록');
  assert.equal(approval.total, 3);
  assert.equal(approval.plotted, 2);
  assert.equal(rows[0].dong, '미분류');
});

test('map point uses a geometry centroid, avoids holes and skips out-of-range geometry', () => {
  const bounds = [0, 0, 8, 8];
  const outer = [[1, 1], [5, 1], [5, 5], [1, 5], [1, 1]];
  const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];
  assert.deepEqual(geometryPoint({ type: 'Polygon', coordinates: [outer] }, bounds)?.point, [3, 3]);
  assert.deepEqual(geometryPoint({ type: 'MultiPolygon', coordinates: [[outer, hole]] }, bounds)?.point, [1, 1]);
  assert.equal(geometryPoint({ type: 'Polygon', coordinates: [outer] }, [6, 6, 8, 8]), undefined);
});

test('the shipped map has valid points for both feeds without needing permit publication changes', async () => {
  const read = async name => JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), 'utf8'));
  const data = await read('data/permit-map-points.json');
  const [west, south, east, north] = data.bounds;
  for (const [lng, lat] of Object.values(data.points)) assert.ok(lng >= west && lng <= east && lat >= south && lat <= north);
  for (const type of ['arch', 'housing']) {
    const { events } = await read(`permit-trends-${type}.json`);
    const result = permitMapGroups(events, data.points, sources[type].stages);
    assert.ok(result.plotted > result.total / 2);
  }
});
