import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as turf from '@turf/turf';
import { matchingCells, normalizedPnu, selectionPolygon, selectionCircle, indexBuildings, selectBuildings, summarize, selectLocations, registryParcelParams, parcelRegistryRows } from '../area-analysis.js';

test('계림동 1648: title values are available separately without attributing one title to two outlines', () => {
  const pnu = '1221010900116480000';
  const { features } = JSON.parse(readFileSync(new URL('../data/figure-ground/cells/x04-y09.geojson', import.meta.url)));
  const outlines = features.filter(row => row.properties.pnu === pnu);
  assert.equal(outlines.length, 2);
  const params = registryParcelParams('2911010900116480000');
  assert.deepEqual(params, { sigunguCd:'12210', bjdongCd:'10900', platGbCd:'0', bun:'1648', ji:'0000' });
  const title = { ...params, mainAtchGbCdNm:'주건축물', grndFlrCnt:1, strctCdNm:'벽돌구조' };
  assert.deepEqual(parcelRegistryRows([title, { ...title, ji:'0001' }], pnu), [{ name:'주건축물', floors:1, structure:'벽돌구조' }]);
  const stats = summarize(outlines.map(feature => ({feature})), 2026);
  assert.equal(stats.counts.floors['미확인'], 2);
  assert.equal(stats.counts.structure['미확인'], 2);
});

test('editable polygons reject crossing, duplicate and degenerate vertices', () => {
  assert.ok(selectionPolygon(turf, [[0,0],[2,0],[1,2]]));
  assert.equal(selectionPolygon(turf, [[0,0],[2,2],[0,2],[2,0]]), null);
  assert.equal(selectionPolygon(turf, [[0,0],[0,0],[2,0]]), null);
  assert.equal(selectionPolygon(turf, [[0,0],[1,0],[2,0]]), null);
});

test('geodesic radius in meters and area', () => {
  const center = [126.92,35.15], zone = selectionCircle(turf,center,500);
  assert.ok(Math.abs(turf.distance(center,zone.geometry.coordinates[0][0])*1000 - 500) < .001);
  assert.ok(Math.abs(turf.area(zone)/(Math.PI*500**2)-1) < .001);
  assert.equal(selectionCircle(turf,center,NaN),null);
  assert.equal(selectionCircle(turf,[192083,183919],100),null);
});

test('boundary inclusive, MultiPolygon and concave footprints, invalid and overlapping grid data', () => {
  const box = (id,bounds) => ({ ...turf.bboxPolygon(bounds), id });
  const multi = { ...turf.multiPolygon([box('x',[3,3,4,4]).geometry.coordinates,box('y',[5,5,6,6]).geometry.coordinates]), id:'multi' };
  const concave = { ...turf.polygon([[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2],[0,2],[0,0]]]),id:'concave' };
  const outer = box('boundary',[0,0,2,2]);
  const index = indexBuildings(turf, [outer,outer,multi,concave,box('bad',[0,0,250,500]),null]);
  assert.equal(index.invalid,2);
  assert.ok(index.rows.every(r=>turf.booleanPointInPolygon(r.point,r.feature)));
  const selected = selectBuildings(turf,[index],turf.bboxPolygon([1,1,3,3]));
  assert.ok(selected.rows.some(r=>r.id === 'boundary'));
  assert.equal(selected.duplicates,1);
  assert.equal(selectBuildings(turf,[index],turf.bboxPolygon([10,10,11,11])).rows.length,0);
  assert.deepEqual(matchingCells({cells:[{extent:[-1,-1,2,2],bounds:[-1,-1,0,0]}, {extent:[8,8,9,9]}]},[1,1,3,3]).length,1);
});

test('age ratios and means use known years only; categories retain unknowns', () => {
  const s = summarize([1986,1996,2026,null,2027].map(year=>({ feature:{properties:{year}} })),2026);
  assert.equal(s.known,3);
  assert.equal(s.older30,2);
  assert.equal(s.older40,1);
  assert.ok(Math.abs(s.ratio30-200/3) < 1e-8);
  assert.equal(s.counts.age['미확인'],2);
  assert.equal(s.mean,70/3);
  assert.equal(summarize([],2026).ratio30,null);
});

test('point, full and partial overlap; touch-only and legacy PNU duplicates do not count', () => {
  const pnu = '2911010100100210002';
  const apt = (code, geometry) => ({ kaptCode:code, geometry });
  const g = b => turf.bboxPolygon(b).geometry;
  const zone = turf.bboxPolygon([0,0,2,2]);
  const res = selectLocations(turf,[apt('a',g([.5,.5,1,1])), apt('b',g([1,1,3,3])), apt('c',g([2,1,3,2])), apt('d',turf.point([2,2]).geometry)],zone,'apt');
  assert.deepEqual(res.rows.map(r=>r.overlap),['전체 포함','일부 교차','위치점 포함']);
  assert.equal(selectLocations(turf,[{pnu,geometry:g([.5,.5,1,1])},{pnu:normalizedPnu(pnu),geometry:g([.5,.5,1,1])}],zone,'vacant').rows.length,1);
});

test('real manifest extents enclose all cell footprints and regional totals reconcile', () => {
  const base = new URL('../data/figure-ground/',import.meta.url);
  const read = path => JSON.parse(readFileSync(new URL(path,base)));
  const m = read('manifest.json');
  const indexes = m.cells.map(cell => {
    const fg = read(cell.file);
    assert.equal(cell.count,fg.features.length);
    const b = turf.bbox(fg);
    assert.ok(cell.extent[0] <= b[0] && cell.extent[1] <= b[1] && cell.extent[2] >= b[2] && cell.extent[3] >= b[3]);
    return indexBuildings(turf,fg.features);
  });
  const all = selectBuildings(turf,indexes,null);
  assert.equal(all.rows.length + all.invalid + all.duplicates,m.featureCount);
  assert.ok(all.rows.length > .95*m.featureCount);
  const zone = selectionCircle(turf,[126.9225,35.1595],500);
  const limited = matchingCells(m,turf.bbox(zone)).map(cell=>indexes[m.cells.indexOf(cell)]);
  assert.deepEqual(selectBuildings(turf,limited,zone).rows,selectBuildings(turf,indexes,zone).rows);
});
