import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dashboardRecentLists, dashboardView, dashboardWindow, unpackDashboard } from '../dashboard-data.js';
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
    housing:{version:1,updatedAt,events:[{...row('사업계획 승인','2026-01-24',1),actionDetail:'공동주택 · 비내력벽 철거'},
      row('착공 기록','2026-01-26',1),row('사용검사','2026-01-27',3),row('참고 행위','2026-01-29',1),row('승인 기록','2026-02-02',1)],
      unlinkedActions:[{actionDetail:'승인일 미확인'}]},
    boundaries:[polygon('가동',126.9),polygon('나동',127.05)],
    points:{'계림동 1':[126.95,35.04], '계림동 2':[126.95,35.04], '계림동 4':[127.08,35.04]},
  };
};

test('publication uses actual starts and Korean collection days; excludes future and unsupported dates', () => {
  const source = dashboardPublication(sample());
  assert.equal(source.cutoff,'2026-02-01');
  assert.equal(source.sources.housing.latest,'2026-01-27');
  assert.deepEqual(source.rows.map(row => [row[0],row[1]]), [
    ['permit','2026-02-01'],['housingInspection','2026-01-27'],['housingStart','2026-01-26'],['housingPermit','2026-01-24'],
    ['start','2026-01-22'],['approval','2026-01-19'],['permit','2026-01-01'],['approval','2025-03-01'],
  ]);
  assert.equal(source.rows.find(([type]) => type === 'housingPermit')[4],'공동주택 · 비내력벽 철거');
});

test('region, range, rankings and missing positions reconcile; chart spans 12 months independently', () => {
  const data = unpackDashboard(dashboardPublication(sample()));
  const all = dashboardView(data);
  const dong = dashboardView(data, {district:'가동'});
  assert.deepEqual(dashboardWindow('2024-05-31',3), ['2024-03-01','2024-05-31']);
  assert.deepEqual(dashboardWindow('2024-02-29',12), ['2023-03-01','2024-02-29']);
  assert.equal(all.from,'2025-11-02');
  assert.deepEqual(all.counts,{permit:2,start:1,approval:1,housingPermit:1,housingStart:1,housingInspection:1});
  assert.deepEqual(all.districts,[['가동',5],['행정동 미분류',2]]);
  assert.equal(all.events.filter(row => row.point).length,4); // mismatched published district stays but drops map point
  assert.equal(dong.events.length,5);
  assert.equal(dong.months.length,12);
  assert.deepEqual(dong.months[0],{month:'2025-03', permit:0, approval:1});
  assert.deepEqual(dong.months.at(-2),{month:'2026-01', permit:1, approval:0});
  assert.deepEqual(dashboardView(data,{months:12}).months,all.months);
});

test('chart ends at last published building record month, even if housing and collection are newer', () => {
  const input = sample();
  input.housing.updatedAt = '2026-04-02T00:00:00Z';
  input.housing.events.push({...input.housing.events[0], day:'2026-03-24'});
  const data = unpackDashboard(dashboardPublication(input));
  const view = dashboardView(data, {district:'나동'});
  assert.equal(view.through,'2026-04-02');
  assert.equal(view.months.at(-1).month,'2026-02');
  assert.equal(view.months.at(-1).permit,0);
  assert.equal(view.months[0].month,'2025-03');
  assert.equal(dashboardView(data).events[0].type,'housingPermit');
});

test('checked-in dashboard matches weekly publications', () => {
  const actual = read('data/city-dashboard.json');
  assert.deepEqual(actual,dashboardPublication({
    arch:read('permit-trends-arch.json'), projects:read('permit-projects.json'),housing:read('permit-trends-housing.json'),
    boundaries:read('data/permit-admin-boundaries.geojson').features,points:read('data/permit-map-points.json').points,
  }));
  const data = unpackDashboard(actual);
  assert.equal(data.districts.length,13);
  assert.ok(data.events.some(row => row.point));
  assert.ok(data.events.some(row => !row.point));
});

test('recent changes use five records by default and at most ten after expanding', () => {
  const events = Array.from({length:12}, (_, i) => ({id:i}));
  assert.deepEqual(dashboardRecentLists({events, earlier:[]}), {isEarlier:false, initial:events.slice(0,5), extra:events.slice(5,10)});
  assert.deepEqual(dashboardRecentLists({events:events.slice(0,5), earlier:[]}).extra, []);
  assert.deepEqual(dashboardRecentLists({events:events.slice(0,7), earlier:[]}).extra, events.slice(5,7));
  assert.deepEqual(dashboardRecentLists({events:[], earlier:events}), {isEarlier:true, initial:events.slice(0,5), extra:events.slice(5,10)});
});
