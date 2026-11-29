import {readFile, writeFile} from 'node:fs/promises';
import {referencePoint} from '../map-area-data.js';
import {locatePermitDong} from './permit-spatial.js';
import {permitBoundaryDate} from './permit-dong-backfill.js';

const read = async path => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
const write = (path, data) => writeFile(new URL(`../data/${path}`, import.meta.url), JSON.stringify(data, null, 2) + '\n');
const names = Object.keys((await read('haengjeong.json')).hdong2bjd);
const output = Object.fromEntries(names.map(name => [name, 0]));

if (process.argv[2] === 'buildings') {
  const boundaries = await read('data/permit-admin-boundaries.geojson');
  const manifest = await read('data/figure-ground/manifest.json');
  const referenceYear = Number((manifest.sourceDate || manifest.generatedAt).slice(0, 4));
  const rows = Object.fromEntries(names.map(name => [name, {buildings: 0, ageKnown: 0, old: 0, residential: 0}]));
  const rad = Math.PI / 180;
  const ringArea = ring => {
    // Spherical area in km²; omit the closing edge when the ring is already closed.
    const sum = ring.reduce((n, [x, y], i) => {
      const [a, b] = ring[(i + 1) % ring.length];
      return n + (a - x) * rad * (Math.sin(y * rad) + Math.sin(b * rad));
    }, 0);
    return Math.abs(sum) * 6371 ** 2 / 2;
  };
  for (const {geometry, properties} of boundaries.features) {
    const name = properties.adm_nm.split(' ').at(-1);
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    if (!Object.hasOwn(rows, name) || rows[name].km2) throw new Error(`잘못된 행정동 경계: ${name}`);
    rows[name].km2 = Number(polygons.reduce((sum, [outer, ...holes]) =>
      sum + ringArea(outer) - holes.reduce((n, hole) => n + ringArea(hole), 0), 0).toFixed(6));
  }
  if (Object.values(rows).some(row => !(row.km2 > 0))) throw new Error('행정동 경계 누락');
  const seen = new Set();
  let unclassified = 0;
  for (const {file} of manifest.cells) {
    const {features} = await read(`data/figure-ground/${file}`);
    for (const {geometry, properties} of features) {
      if (!properties.id || seen.has(properties.id)) throw new Error('건물 도형 식별자 누락 또는 중복');
      seen.add(properties.id);
      const name = locatePermitDong(referencePoint(geometry), boundaries.features);
      if (!Object.hasOwn(rows, name)) { unclassified++; continue; }
      const row = rows[name];
      row.buildings++;
      if (Number.isInteger(properties.year) && properties.year >= 1000 && properties.year <= referenceYear) {
        row.ageKnown++;
        if (referenceYear - properties.year >= 30) row.old++;
      }
      if (['단독주택', '공동주택'].includes(properties.purpose)) row.residential++;
    }
  }
  if (!seen.size || seen.size !== manifest.featureCount || !Number.isInteger(referenceYear)) throw new Error('건물 원본 불일치');
  await write('dong-profile-buildings.json', {version: 1, source: manifest.source,
    sourceDate: manifest.sourceDate || manifest.generatedAt.slice(0, 10), referenceYear, boundaryDate: permitBoundaryDate, unclassified, rows});
} else if (process.argv[2] === 'permits') {
  const {updatedAt, events} = await read('permit-trends-arch.json');
  const year = Number(updatedAt?.slice(0, 4));
  if (!Number.isInteger(year) || !events?.length) throw new Error('건축 인허가 원본 오류');
  let unclassified = 0;
  for (const {day, stage, dong} of events) {
    const eventYear = Number(day.slice(0, 4));
    if (stage !== '건축허가' || !(eventYear >= year - 2 && eventYear <= year)) continue;
    if (Object.hasOwn(output, dong)) output[dong]++;
    else unclassified++;
  }
  await write('dong-profile-permits.json', {version: 1, updatedAt, period: [year - 2, year], unclassified, rows: output});
} else {
  throw new Error('Usage: node scripts/build-dong-profile.mjs buildings|permits');
}
