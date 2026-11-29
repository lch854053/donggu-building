import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {sampleMapRows} from '../map-search-data.js';
import {apartmentDecades, householdMarkerSize, mapApprovalYear, mapHouseholds, matchesMapApartment,
  matchesMapAreaBand, matchesMapYear, vacancyGrade, visibleHouseholdMarkers} from '../map-theme-data.js';
import {colorHouseholdHeat, householdHeat, vacancyGrid} from '../map-density.js';

test('map approval-year and area filters retain boundary records and exclude missing values', () => {
  assert.equal(mapApprovalYear('2000-02-29'), '2000');
  assert.equal(mapApprovalYear('20010229'), '');
  assert.equal(matchesMapYear('20091231', '2000s'), true);
  assert.equal(matchesMapYear('20100101', '2000s'), false);
  assert.equal(matchesMapYear('20100101', '2010'), true);
  assert.equal(matchesMapYear('', '2010'), false);
  assert.equal(matchesMapYear('', ''), true);
  assert.equal(matchesMapAreaBand(null, 'under100'), false);
  assert.equal(matchesMapAreaBand(100, 'under100'), false);
  assert.equal(matchesMapAreaBand(100, '100to999'), true);
  assert.equal(matchesMapAreaBand(1000, '1000to2999'), true);
  assert.equal(matchesMapAreaBand(3000, '3000plus'), true);
});

test('apartment filters combine published name, household count, housing type and approval decade', () => {
  const read = file => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url)));
  const row = read('apt_geo.json').find(row => row.kaptCode === 'A10023646');
  const filters = {name:'계림 아이파크 sk뷰', kind:'아파트', households:'1000plus', completionYear:'2020s'};
  assert.equal(matchesMapApartment(row, filters), true);
  assert.equal(matchesMapApartment(row, {...filters, completionYear:'2010s'}), false);
  assert.equal(matchesMapApartment(row, {...filters, kind:'연립'}), false);
  assert.equal(matchesMapApartment({...row, hhld:null}, filters), false);
  assert.deepEqual(apartmentDecades(['20191231','20200101','20291231','20230230','20310101',null].map(useAprDay => ({useAprDay}))), [
    ['2030s','2030~2039년'], ['2020s','2020~2029년'], ['2010s','2010~2019년'],
  ]);
});

test('household markers use valid positive counts', () => {
  assert.equal(mapHouseholds(0), null);
  assert.equal(mapHouseholds('300'), 300);
  assert.ok(householdMarkerSize(1000) > householdMarkerSize(300));
});

test('overlapping household labels favor the larger complex without hiding point-only records', () => {
  const rows = [{point:[0,0], hhld:300, polygonBounds:true}, {point:[10,0], hhld:1200, polygonBounds:true},
    {point:[0,0], polygonBounds:true}, {point:[10,0]}, {point:[200,0], hhld:100, polygonBounds:true}];
  assert.deepEqual(visibleHouseholdMarkers(rows, ([x,y]) => ({x,y})).map(({row}) => row), [rows[1], rows[4], rows[3]]);
});

test('vacancy grids count only located records with a known grade, including singletons', () => {
  assert.equal(vacancyGrade(' 4등급 '), '4등급');
  assert.equal(vacancyGrade(null), '');
  assert.equal(vacancyGrade('5등급'), '');
  const a = {point:[126.9001,35.1001],grade:'1등급'}, b = {point:[126.9002,35.1002],grade:'2등급'};
  const c = {point:[126.95,35.15],grade:'3등급'};
  const full = vacancyGrid([a,b,c,{point:a.point}, {grade:'1등급'}]);
  assert.deepEqual(full.map(cell => cell.count), [2,1]);
  assert.deepEqual(vacancyGrid([b])[0].bounds, full[0].bounds);
  assert.equal(vacancyGrid([b])[0].count, 1);
});

test('household heat increases in proportion to confirmed nearby households on a fixed spatial scale', () => {
  const point = [126.92,35.15];
  const single = householdHeat([{point,hhld:100}]);
  const combined = householdHeat([{point,hhld:100},{point,hhld:300},{point,hhld:0},{hhld:1500}]);
  assert.deepEqual(combined.bounds, single.bounds);
  assert.ok(Math.max(...single.values) > 95);
  for (let i = 0; i < combined.values.length; i++) assert.ok(Math.abs(combined.values[i]-single.values[i]*4) < .00005);
  assert.equal(single.values[0], 0);
  assert.equal(householdHeat([{point},{point,hhld:0},{hhld:300}]), null);
  const colors = new Uint8ClampedArray(16);
  colorHouseholdHeat([0,40,300,1800],colors);
  assert.equal(colors[3], 0);
  assert.ok(colors[7] > 0 && colors[7] < colors[11]);
  assert.notDeepEqual(colors.slice(8,11),colors.slice(12,15));
});

test('overview rendering spreads a limited sample across parcel order without duplicating records', () => {
  const rows = Array.from({length:100}, (_, i) => i);
  assert.deepEqual(sampleMapRows(rows, 5), [10,30,50,70,90]);
  assert.deepEqual(sampleMapRows(rows, 0), []);
  assert.equal(sampleMapRows(rows,100), rows);
});
