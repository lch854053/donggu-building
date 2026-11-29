import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dashboardView, dashboardWindow, unpackDashboard } from '../dashboard-data.js';
import { dashboardPublication } from '../scripts/build-city-dashboard.mjs';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const polygon = (name, x) => ({properties:{adm_nm:`동구 ${name}`},geometry:{type:'Polygon',coordinates:[[[x,35],[x+.1,35],[x+.1,35.1],[x,35.1],[x,35]]]}});
const sample = () => {
  const updatedAt = '2026-01-31T15:09:00Z'; // February 1 in Korea
  const row = (stage, day, lot, dong = '미분류') => ({stage, day, address:`동구 계림동 ${lot}번지`, dong, kind:'신축'});
  return {
    arch:{version:1, updatedAt, events:[row('건축허가','2026-01-01',1),row('착공','2026-01-03',1),row('사용승인','2025-03-01',2),
      row('사용승인','2026-01-19',3),row('건축허가','2026-02-01',4,'가동'),row('건축허가','2026-02-02',1)]},
    projects:{version:2,updatedAt,projects:[{address:'동구 계림동 1번지',start:'2026-01-22',kind:'증축'},{address:'동구 계림동 3번지',start:''}]},
    demol:{version:1,updatedAt,events:[row('철거 종료','2020-12-31',1),row('멸실','2211-01-01',1),row('철거 시작','2026-01-15',1)]},
    boundaries:[polygon('가동',126.9),polygon('나동',127.05)],
    points:{'계림동 1':[126.95,35.04], '계림동 2':[126.95,35.04], '계림동 4':[127.08,35.04]},
  };
};

test('publication uses actual starts and Korean collection days; excludes future and unsupported dates', () => {
  const source = dashboardPublication(sample());
  assert.equal(source.cutoff,'2026-02-01');
  assert.equal(source.sources.demol.latest,'2020-12-31');
  assert.deepEqual(source.rows.map(row => [row[0],row[1]]), [
    ['permit','2026-02-01'],['start','2026-01-22'],['approval','2026-01-19'],['permit','2026-01-01'],['approval','2025-03-01'],
  ]);
});

test('region, range, rankings and missing positions reconcile; chart spans 12 months independently', () => {
  const data = unpackDashboard(dashboardPublication(sample()));
  const all = dashboardView(data);
  const dong = dashboardView(data, {district:'가동'});
  assert.deepEqual(dashboardWindow('2024-03-01',2), ['2024-02-29','2024-03-01']);
  assert.equal(all.from,'2026-01-03');
  assert.deepEqual(all.counts,{permit:1,start:1,approval:1,demol:0});
  assert.deepEqual(all.districts,[['가동',2],['행정동 미분류',1]]);
  assert.equal(all.events.filter(row => row.point).length,1); // mismatched published district stays but drops map point
  assert.equal(dong.events.length,2);
  assert.equal(dong.months.length,12);
  assert.deepEqual(dong.months[0],{month:'2025-03', permit:0, approval:1});
  assert.deepEqual(dong.months.at(-2),{month:'2026-01', permit:1, approval:0});
  assert.deepEqual(dashboardView(data,{days:1}).months,all.months);
});

test('checked-in dashboard matches weekly publications', () => {
  const actual = read('data/city-dashboard.json');
  assert.deepEqual(actual,dashboardPublication({
    arch:read('permit-trends-arch.json'), projects:read('permit-projects.json'),demol:read('permit-trends-demol.json'),
    boundaries:read('data/permit-admin-boundaries.geojson').features,points:read('data/permit-map-points.json').points,
  }));
  const data = unpackDashboard(actual);
  assert.equal(data.districts.length,13);
  assert.ok(data.events.some(row => row.point));
  assert.ok(data.events.some(row => !row.point));
});
