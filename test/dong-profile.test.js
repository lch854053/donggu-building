import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {buildDongProfiles, radarValues} from '../dong-profile.js';
import {vacantSnapshot} from '../vacant-source.js';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('published aggregates reconcile with the footprint manifest and permit events', () => {
  const building = read('data/dong-profile-buildings.json');
  const manifest = read('data/figure-ground/manifest.json');
  const permits = read('data/dong-profile-permits.json');
  const arch = read('permit-trends-arch.json');
  const names = Object.keys(read('haengjeong.json').hdong2bjd);
  assert.deepEqual(Object.keys(building.rows).sort(), names.sort());
  assert.equal(building.sourceDate, manifest.sourceDate || manifest.generatedAt.slice(0, 10));
  assert.equal(Object.values(building.rows).reduce((n, r) => n + r.buildings, building.unclassified), manifest.featureCount);
  assert.equal(permits.updatedAt, arch.updatedAt);
  const eligible = arch.events.filter(row => row.stage === '건축허가' &&
    +row.day.slice(0, 4) >= permits.period[0] && +row.day.slice(0, 4) <= permits.period[1]);
  for (const name of names) assert.equal(permits.rows[name], eligible.filter(row => row.dong === name).length);
  assert.equal(permits.unclassified, eligible.filter(row => !names.includes(row.dong)).length);
});

test('profile rates preserve unknowns, compare weighted rates, and avoid ambiguous parcel assignments', () => {
  const fixture = {
    buildings: {version: 1, rows: {
      '가동': {buildings: 10, ageKnown: 2, old: 1, residential: 5, km2: 1},
      '나동': {buildings: 30, ageKnown: 0, old: 0, residential: 0, km2: 1},
    }},
    permits: {version: 1, rows: {'가동': 1, '나동': 3}},
    mapping: {hdong2bjd: {'가동': ['10100'], '나동': ['10100', '10200']}, jibun2hdong: {'1010000010000': '가동'}},
    vacant: [{hdong: '가동'}, {dong: '가동'}, {hdong: '미분류', dong: '가동'}],
    kapt: [{pnu: '2911010100100010000', bass: {kaptdaCnt: 0, hoCnt: 12}}],
    supplements: [
      {pnu: '1221010100100010000', hhld: 999}, // same parcel under the new code
      {pnu: '2911010100100020000', hhld: 100}, // ambiguous legal dong
      {pnu: '2911010200100030000', kind: '오피스텔', hhld: 200},
      {pnu: '2911010200100040000', hhld: 30}, // uniquely mapped legal dong
    ],
  };
  const {profiles, district, maxima, vacantUnknown, housingUnknown} = buildDongProfiles(fixture);
  const a = profiles.get('가동'), b = profiles.get('나동');
  assert.equal(a.oldRatio, 50);
  assert.equal(a.vacancy, 40);
  assert.equal(a.households, 12);
  assert.equal(b.households, 30);
  assert.equal(district.residentialShare, 12.5);
  assert.equal(district.development, 100);
  assert.equal(district.households, 21);
  assert.equal(district.density, 20);
  assert.equal(vacantUnknown, 1);
  assert.equal(housingUnknown, 1);
  assert.deepEqual(radarValues(b, maxima), [null, 1, 1, null, 1, 0]);
});

test('the live profile reconciles vacant-list counts and offers six real values for each district', () => {
  const vacant = read('vacantlist_donggu.json');
  const {profiles, maxima, vacantUnknown} = buildDongProfiles({
    buildings: read('data/dong-profile-buildings.json'), permits: read('data/dong-profile-permits.json'),
    mapping: read('haengjeong.json'), vacant, kapt: read('aptlist_donggu.json'),
    supplements: [...read('aptlist_extra_donggu.json'), ...read('aptlist_odcloud_donggu.json')],
  });
  assert.equal(profiles.size, 13);
  assert.equal([...profiles.values()].reduce((n, r) => n + r.vacant, vacantUnknown), vacantSnapshot(vacant).count);
  assert.ok([...profiles.values()].every(row => radarValues(row, maxima).every(v => Number.isFinite(v) && v >= 0 && v <= 1)));
  assert.deepEqual(vacantSnapshot([{baseDate: '2026-06-07'}, {}, {baseDate: '2025-07-16'}, {baseDate: '2026-06-07'}]),
    {count: 4, dates: ['2025-07-16', '2026-06-07']});
});
