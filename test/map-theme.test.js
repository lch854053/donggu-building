import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {sampleMapRows} from '../map-search-data.js';
import {aptManagementTypes, householdMarkerSize, mapApprovalYear, mapHouseholds, matchesMapApartment,
  matchesMapAreaBand, matchesMapYear, vacancyDensity, vacancyGrade, visibleHouseholdMarkers} from '../map-theme-data.js';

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

test('apartment filters combine published name, household count, approval year, and exact K-APT metadata', () => {
  const read = file => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url)));
  const management = aptManagementTypes(read('aptlist_donggu.json'));
  const apt = read('apt_geo.json').find(row => row.kaptCode === 'A10023646');
  const row = {...apt, management:management.get(apt.kaptCode)};
  assert.ok(row.management);
  const filters = {name:'계림 아이파크 sk뷰', kind:'아파트', households:'1000plus', completionYear:'2022', management:row.management};
  assert.equal(matchesMapApartment(row, filters), true);
  assert.equal(matchesMapApartment(row, {...filters, completionYear:'2021'}), false);
  assert.equal(matchesMapApartment({...row, hhld:null}, filters), false);
  assert.equal(matchesMapApartment({...row, management:''}, {...filters, management:'@unknown'}), true);
});

test('duplicate complexes never acquire an arbitrary management type', () => {
  const row = {kaptCode:'A123', bass:{codeMgrNm:' 위탁관리 '}};
  assert.equal(aptManagementTypes([row]).get('A123'), '위탁관리');
  assert.equal(aptManagementTypes([row,row]).get('A123'), '');
  assert.equal(mapHouseholds(0), null);
  assert.equal(mapHouseholds('300'), 300);
  assert.ok(householdMarkerSize(1000) > householdMarkerSize(300));
});

test('overlapping household labels favor the larger complex without hiding point-only records', () => {
  const rows = [{point:[0,0], hhld:300, polygonBounds:true}, {point:[10,0], hhld:1200, polygonBounds:true},
    {point:[0,0], polygonBounds:true}, {point:[10,0]}, {point:[200,0], hhld:100, polygonBounds:true}];
  assert.deepEqual(visibleHouseholdMarkers(rows, ([x,y]) => ({x,y})).map(({row}) => row), [rows[1], rows[4], rows[3]]);
});

test('vacancy grade colors do not imply a published grade, and density uses only selected located records', () => {
  assert.equal(vacancyGrade(' 4등급 '), '4등급');
  assert.equal(vacancyGrade(null), '미분류');
  assert.equal(vacancyGrade('5등급'), '미분류');
  const located = Array.from({length:4}, (_, i) => ({point:[126.9001+i/10000,35.1001]}));
  const outside = [{point:[126.95,35.15]}, {}];
  const [halo, ...rest] = vacancyDensity([...located,...outside]);
  assert.equal(halo.count, 4);
  assert.equal(rest.length, 0);
  assert.deepEqual(vacancyDensity([...located.slice(1),...outside]), []);
});

test('overview rendering spreads a limited sample across parcel order without duplicating records', () => {
  const rows = Array.from({length:100}, (_, i) => i);
  assert.deepEqual(sampleMapRows(rows, 5), [10,30,50,70,90]);
  assert.deepEqual(sampleMapRows(rows, 0), []);
  assert.equal(sampleMapRows(rows,100), rows);
});
