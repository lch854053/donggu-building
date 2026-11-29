import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {approvalAge, mapStyle, matchesMapBuilding, parcelDong, presets, summarizeMapBuildings, unpackMapBuildings} from '../map-search-data.js';
import {mapSearchPublication} from '../scripts/map-search-publication.js';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('spatial search applies approval anniversaries, not just a difference in calendar years', () => {
  assert.equal(approvalAge('19961201', '2026-11-30'), 29);
  assert.equal(approvalAge('19961201', '2026-12-01'), 30);
  assert.equal(approvalAge('20240229', '2025-02-28'), 0);
  assert.equal(approvalAge('20240229', '2025-03-01'), 1);
  assert.equal(approvalAge('20250229', '2026-11-29'), null);
  assert.equal(approvalAge('20261201', '2026-11-29'), null);
});

test('all six presets apply their own building criteria without accepting missing values', () => {
  const candidates = [
    {mainPurps:'단독주택', strct:'일반목구조', age:42, grndFlr:3, area:212},
    {mainPurps:'공동주택', strct:'철근콘크리트구조', age:5, grndFlr:20, area:3000},
    {mainPurps:'제2종근린생활시설', strct:'벽돌구조', age:30, grndFlr:4, area:300},
    {mainPurps:'업무시설', strct:'블록구조', age:null, grndFlr:null, area:null},
  ];
  assert.deepEqual(presets.map(([, , , filters]) => candidates.map(row => matchesMapBuilding(row, filters))), [
    [true,false,false,false], [true,false,true,false], [false,true,false,false],
    [false,true,false,false], [false,false,true,false], [false,true,false,false],
  ]);
  assert.equal(matchesMapBuilding(candidates[0], {purpose:'단독주택', maxArea:212}), true);
  assert.equal(matchesMapBuilding(candidates[0], {purpose:'단독주택', maxArea:211.9}), false);
});

test('publication keeps same-parcel building records separate and does not assign an ambiguous outline', () => {
  const mapping = {hdong2bjd:{'가동':['10100'], '나동':['10100','10200']}, jibun2hdong:{'1010000010000':'가동'}};
  const title = (id, bun) => ({mgmBldrgstPk:id, bjdongCd:'10100', platGbCd:'0', bun, ji:'0000', totArea:'14'});
  const footprint = (key, id, dong) => ({pnu:`29110${key}`, id, cell:'cells/a.geojson', point:[126.918, 35.151], dong});
  const publication = mapSearchPublication({titles:[title('1','1'),title('2','1'),title('3','2'), title('4','3'), title('5','4')], mapping,
    footprints:[footprint('10100100010000','shared','가동'),footprint('10100100020000','unique','나동'),
      footprint('10100100030000','n1','가동'),footprint('10100100030000','n2','나동')]});
  const rows = unpackMapBuildings(publication, '2026-11-29');
  assert.deepEqual(rows.map(row => [row.id, row.hdong, row.shape]), [
    ['1','가동',undefined], ['2','가동',undefined], ['3','나동','unique'], ['4','',undefined], ['5','',undefined],
  ]);
  assert.deepEqual(rows[0].point, rows[1].point);
  assert.equal(rows[4].point, undefined);
  assert.equal(parcelDong('10200100040000', mapping), '나동');
  assert.equal(parcelDong('10100200010000', mapping), ''); // mountain parcel cannot use the address map for ordinary lots
});

test('summary excludes unknowns from averages but retains their records in counts and distributions', () => {
  const stats = summarizeMapBuildings([{age:0, grndFlr:2, strct:'벽돌구조', point:[126,35]},
    {age:40, grndFlr:null, strct:'벽돌구조'}, {age:null, grndFlr:4, strct:''}]);
  assert.deepEqual(stats, {count:3, ageCount:2, floorCount:2, averageAge:20, averageFloors:3, located:1,
    structures:[['벽돌구조',2], ['미확인',1]]});
  const themed = mapStyle('age', []);
  const legend = new Map(themed.legend);
  assert.equal(themed.color({age:5}), legend.get('0~5년'));
  assert.equal(themed.color({age:40}), legend.get('40년 이상'));
  assert.equal(themed.color({age:null}), legend.get('미확인'));
});

test('current published spatial records reconcile with its companion title aggregation', () => {
  const publication = read('data/map-search-buildings.json');
  const areas = read('data/dong-profile-floor-area.json');
  assert.equal(publication.sourceDate, areas.sourceDate);
  const titles = [...Object.values(areas.rows), areas.unclassified].reduce((n, row) => n + row.count, 0);
  assert.equal(publication.rows.length, titles);
  assert.equal(new Set(publication.rows.map(row => row[0])).size, titles);
  const buildings = unpackMapBuildings(publication, '2026-11-29');
  assert.ok(buildings.some(row => row.shape));
  assert.ok(buildings.some(row => !row.point));
  assert.ok(buildings.some(row => row.point && !row.shape));
});
