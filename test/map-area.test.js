import test from 'node:test';
import assert from 'node:assert/strict';
import { ageCounts, categoryCounts, contains, distance, polygonIsValid, recentDemolition, referencePoint, selectionBounds } from '../map-area-data.js';
import { analyze } from '../map-area.js';

test('concave polygon includes edges and rejects self-intersection and degenerate shapes', () => {
  const points = [[0,0], [4,0], [4,4], [2,2], [0,4]];
  assert.equal(polygonIsValid(points), true);
  const shape = {type:'polygon', points};
  assert.equal(contains(shape, [2,2]), true);
  assert.equal(contains(shape, [2,3]), false);
  assert.equal(contains(shape, [0,1]), true);
  assert.equal(polygonIsValid([[0,0], [4,4], [0,4], [3,0]]), false);
  assert.equal(polygonIsValid([[0,0], [1,1], [2,2]]), false);
});

test('circle uses distance in meters and geometry uses the overall footprint extent', () => {
  const center = [126.92, 35.15], edge = [126.925, 35.15];
  const shape = {type:'circle', center, radius:distance(center, edge)};
  assert.ok(shape.radius > 450 && shape.radius < 460);
  assert.equal(contains(shape, edge), true);
  assert.equal(contains(shape, [126.926, 35.15]), false);
  assert.ok(selectionBounds(shape)[2] >= edge[0]);
  assert.deepEqual(referencePoint({type:'MultiPolygon', coordinates:[[[[0,0],[2,2]]], [[[4,4],[6,6]]]]}), [3,3]);
});

test('approval year and demolition date boundaries', () => {
  const rows = [2026, 2016, 2006, 1996, 1986, null, 2027].map(year => ({row:{properties:{year}}}));
  assert.deepEqual(ageCounts(rows, 2026), [1,1,1,1,1,2]);
  const today = new Date(2026, 10, 28);
  assert.equal(recentDemolition({extngDay:'00000000', endDay:'20211128'}, today), true);
  assert.equal(recentDemolition({endDay:'20211127'}, today), false);
  assert.equal(recentDemolition({endDay:'20261129', strtDay:'20240101'}, today), false);
});

test('building breakdowns count selected buildings and separate missing values from 기타', () => {
  const buildings = [
    {structure:' 벽돌구조 ', purpose:'단독주택'},
    {structure:'벽돌구조', purpose:'단독주택'},
    {structure:' ', purpose:'기타'},
    {purpose:'기타'},
    {},
  ].map(properties => ({row:{properties}}));
  assert.deepEqual(categoryCounts(buildings, 'structure'), [['벽돌구조', 2], ['미확인', 3]]);
  assert.deepEqual(categoryCounts(buildings, 'purpose'), [['기타', 2], ['단독주택', 2], ['미확인', 1]]);
  assert.deepEqual(categoryCounts([], 'purpose'), []);
});

test('analysis selects each source independently and reports failed/missing coverage', async t => {
  const bounds = [126.915,35.145,126.925,35.155];
  const selected = {type:'Point', coordinates:[126.92,35.15]};
  const today = new Date();
  const date = `${today.getFullYear()}0101`;
  const fixtures = {
    '/data/figure-ground/manifest.json':{cells:[{bounds,file:'good'},{bounds,file:'unavailable'}]},
    '/data/figure-ground/good':{features:[{id:'1',geometry:selected},{id:'1',geometry:selected}]},
    '/apt_geo.json':[{pnu:'2',kind:'아파트',geometry:selected},{pnu:'3',kind:'오피스텔',geometry:selected}],
    '/bjd_bounds.json':{'10100':{b:bounds}},
    '/api/vworld-parcel?pnus=2911010100100010000,2911010100100020000':{
      features:[{properties:{pnu:'1221010100100010000'},geometry:selected}],
    },
  };
  t.mock.method(globalThis, 'fetch', async path => ({ok:path in fixtures, json:async () => fixtures[path]}));
  const result = await analyze({type:'circle', center:selected.coordinates, radius:300}, {
    fetchDemolDong: async (_, page) => ({items:[{bun:String(page)}],totalCount:2}),
    mergeDemol: row => ({bun:row.bun.padStart(4,'0'), ji:'0000', endDay:date}),
    demolDedupeKey: row => row.bun,
  }, new AbortController().signal);
  assert.equal(result.buildings.hits.length, 1);
  assert.equal(result.buildings.failed, 1);
  assert.equal(result.vacant, undefined);
  assert.equal(result.apt.length, 1);
  assert.equal(result.demolished.hits.length, 1);
  assert.equal(result.demolished.missing, 1);
});
