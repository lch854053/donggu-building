import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {buildDongProfiles, radarValues} from '../dong-profile.js';
import {vacantSnapshot} from '../vacant-source.js';
import {aggregatePermitAreas, aggregateTitleAreas} from '../scripts/dong-profile-areas.js';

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
  const eligible = arch.events.filter(row => row.stage === '건축허가' && row.day >= permits.period[0] && row.day <= permits.period[1]);
  for (const [counts, events] of [...names.map(name => [permits.rows[name], eligible.filter(row => row.dong === name)]),
    [permits.unclassified, eligible.filter(row => !names.includes(row.dong))]]) {
    assert.equal(counts.count, events.length);
    assert.equal(counts.missingArea, events.filter(row => !row.area).length);
    assert.ok(Math.abs(counts.area - events.reduce((total, row) => total + (row.area || 0), 0)) < 0.00011);
  }
});

test('profile rates use the new denominators, preserve unknowns, and compare weighted rates', () => {
  const fixture = {
    buildings: {version: 1, rows: {
      '가동': {buildings: 10, ageKnown: 2, old: 1, residential: 5, km2: 1},
      '나동': {buildings: 30, ageKnown: 0, old: 0, residential: 0, km2: 1},
    }},
    permits: {version: 2, rows: {'가동': {area: 150, count: 1, missingArea: 0}, '나동': {area: 0, count: 1, missingArea: 1}}},
    housing: {version: 1, rows: {'가동': {total: 100, collective: 15}, '나동': {total: 300, collective: 285}}},
    floors: {version: 1, rows: {'가동': {area: 160, residentialArea: 120}, '나동': {area: 40, residentialArea: 0}}},
    vacant: [{hdong: '가동'}, {dong: '가동'}, {hdong: '미분류', dong: '가동'}],
  };
  const {profiles, district, maxima, vacantUnknown} = buildDongProfiles(fixture);
  const a = profiles.get('가동'), b = profiles.get('나동');
  assert.equal(a.oldRatio, 50);
  assert.equal(a.vacancy, 40);
  assert.equal(a.collectiveShare, 15);
  assert.equal(b.collectiveShare, 95);
  assert.equal(district.residentialShare, 60);
  assert.equal(district.development, 75);
  assert.equal(district.collectiveShare, 75);
  assert.equal(district.density, 100);
  assert.equal(vacantUnknown, 1);
  assert.deepEqual(radarValues(b, maxima), [null, null, 1, null, 0.25, 0]);
});

test('the live profile reconciles vacant-list counts and offers six real values for each district', () => {
  const vacant = read('vacantlist_donggu.json');
  const {profiles, maxima, vacantUnknown} = buildDongProfiles({
    buildings: read('data/dong-profile-buildings.json'), permits: read('data/dong-profile-permits.json'),
    housing: read('data/dong-profile-housing.json'), floors: read('data/dong-profile-floor-area.json'), vacant,
  });
  assert.equal(profiles.size, 13);
  assert.equal([...profiles.values()].reduce((n, r) => n + r.vacant, vacantUnknown), vacantSnapshot(vacant).count);
  assert.ok([...profiles.values()].every(row => radarValues(row, maxima).every(v => Number.isFinite(v) && v >= 0 && v <= 1)));
  assert.deepEqual(vacantSnapshot([{baseDate: '2026-06-07'}, {}, {baseDate: '2025-07-16'}, {baseDate: '2026-06-07'}]),
    {count: 4, dates: ['2025-07-16', '2026-06-07']});
});

test('the rolling permit period uses the Korean collection date, includes boundary days, and only sums permits', () => {
  const events = [
    ['2021-11-29', '건축허가', '가동', 1000],
    ['2021-11-30', '건축허가', '가동', 80],
    ['2026-11-29', '건축허가', '가동', 10],
    ['2026-11-29', '착공', '가동', 90],
    ['2026-11-29', '사용승인', '가동', 90],
    ['2026-11-29', '건축허가', '가동', null],
    ['2026-11-29', '건축허가', '미분류', 5],
    ['2026-11-30', '건축허가', '가동', 200],
  ].map(([day, stage, dong, area]) => ({day, stage, dong, area}));
  const result = aggregatePermitAreas({updatedAt: '2026-11-28T16:30:00Z', events}, ['가동', '나동']);
  assert.deepEqual(result.period, ['2021-11-30', '2026-11-29']);
  assert.deepEqual(result.rows['가동'], {area: 90, count: 3, missingArea: 1});
  assert.deepEqual(result.rows['나동'], {area: 0, count: 0, missingArea: 0});
  assert.deepEqual(result.unclassified, {area: 5, count: 1, missingArea: 0});
  assert.deepEqual(aggregatePermitAreas({updatedAt: '2024-02-29T00:00:00Z', events}, ['가동']).period, ['2019-03-01', '2024-02-29']);
});

test('the radar expands the low development scores without changing rank or other axes', () => {
  const maxima = [80, 1000, 100, 10, 1000, 100];
  const raw = {oldRatio: 40, development: 8, collectiveShare: 25, vacancy: 1, density: 400, residentialShare: 60};
  assert.deepEqual(radarValues(raw, maxima), [0.5, 0.2, 0.25, 0.1, 0.4, 0.6]);
  assert.equal(raw.development, 8);
  const scores = [null, 0, 8, 64, 125, 1000].map(development => radarValues({...raw, development}, maxima)[1]);
  assert.deepEqual(scores, [null, 0, 0.2, 0.4, 0.5, 1]);
  assert.equal(radarValues({...raw, development: 0}, [80, 0, 100, 10, 1000, 100])[1], 0);
});

test('title area counts every original building once, checks use, and leaves ambiguous parcels unassigned', () => {
  const title = (id, bun, mainPurpsCd, totArea, rest = {}) => ({mgmBldrgstPk: id, regstrKindCd: '3',
    bjdongCd: '10100', platGbCd: '0', bun, ji: '0000', mainPurpsCd, totArea, ...rest});
  const mapping = {hdong2bjd: {'가동': ['10100'], '나동': ['10100', '10200']}, jibun2hdong: {'1010000010000': '가동'}};
  const parcelDongs = new Map([['10100100020000', new Set(['가동', '나동'])], ['10100200030000', new Set(['나동'])]]);
  const titles = [title('1', '1', '01000', 50), title('2', '1', '04000', 20), title('3', '2', '02000', 11),
    title('4', '3', '02000', 30, {platGbCd: '1'}), title('5', '4', '', 2, {bjdongCd: '10200'}), title('6', '1', '01000', 0)];
  const areas = aggregateTitleAreas(titles, mapping, parcelDongs);
  assert.deepEqual(areas.rows['가동'], {area: 70, residentialArea: 50, unknownUseArea: 0, count: 3, missingArea: 1});
  assert.deepEqual(areas.rows['나동'], {area: 32, residentialArea: 30, unknownUseArea: 2, count: 2, missingArea: 0});
  assert.equal(areas.unclassified.area, 11);
  assert.throws(() => aggregateTitleAreas([...titles, titles[0]], mapping, parcelDongs), /중복/);
  assert.throws(() => aggregateTitleAreas([title('7', '1', '01000', 1, {regstrKindCd: '1'})], mapping, parcelDongs), /표제부만/);
});
