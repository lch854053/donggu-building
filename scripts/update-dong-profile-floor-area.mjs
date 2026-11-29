import {readFile, writeFile, rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {collectPermitDong} from '../permit-trends.js';
import {unwrapGov} from '../api/_lib/govapi.js';
import {referencePoint} from '../map-area-data.js';
import {locatePermitDong} from './permit-spatial.js';
import {aggregateTitleAreas, koreaDay} from './dong-profile-areas.js';
import {mapSearchParcelLocations, mapSearchPublication} from './map-search-publication.js';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const file = path => new URL(`../${path}`, import.meta.url);
const searchTarget = file('data/map-search-buildings.json');
const searchTemp = new URL(`${searchTarget.href}.tmp`);
function writeMapSearch({parcels, rows, ...meta}) {
  return writeFile(searchTemp, `${JSON.stringify(meta).slice(0,-1)},\n"parcels":{\n${Object.entries(parcels).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',\n')}\n},\n"rows":[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]}\n`);
}
const [mapping, {features: boundaries}, manifest] = await Promise.all([
  read(file('haengjeong.json')), read(file('data/permit-admin-boundaries.geojson')), read(file('data/figure-ground/manifest.json')),
]);
const parcelDongs = new Map();
const footprints = [];
for (const {file: cell} of manifest.cells) {
  const {features} = await read(file(`data/figure-ground/${cell}`));
  for (const {properties, geometry} of features) {
    if (!/^(29110|12210)\d{5}[12]\d{8}$/.test(properties.pnu)) continue;
    const point = referencePoint(geometry);
    const dong = locatePermitDong(point, boundaries);
    if (point) footprints.push({pnu: properties.pnu, id: properties.id, cell, point, dong});
    if (!dong) continue;
    const parcel = properties.pnu.slice(5);
    if (!parcelDongs.has(parcel)) parcelDongs.set(parcel, new Set());
    parcelDongs.get(parcel).add(dong);
  }
}

// Repair the map against the current footprint files without fetching or changing the title snapshot.
if (process.argv[2] === '--rebuild-map-locations') {
  const search = await read(searchTarget);
  if (search.version !== 1 || !search.rows?.length) throw new Error('건축물 지도 자료 형식 오류');
  const {parcels, dongs} = mapSearchParcelLocations(search.rows.map(row => row[1]), footprints, mapping);
  for (const row of search.rows) row[2] = dongs.get(row[1]) || '';
  await writeMapSearch({...search, parcels, footprintDate: manifest.sourceDate});
  await rename(searchTemp, searchTarget);
  console.log(`${search.sourceDate}: 표제부 ${search.rows.length}건 유지, 지도 위치 ${Object.keys(parcels).length}필지`);
  process.exit(0);
}

const key = process.env.BLD_SERVICE_KEY || process.env.DATA_SERVICE_KEY;
const snapshot = process.argv[2]; // Optional complete local title JSON snapshots, one {at,list} per legal dong.
if (!snapshot && !key) throw new Error('BLD_SERVICE_KEY 미설정');
const dates = new Set(), titles = [];
for (const bjd of [...new Set(Object.values(mapping.hdong2bjd).flat())].sort()) {
  const list = snapshot ? await (async () => {
    const {at, list} = await read(join(snapshot, `${bjd}.json`));
    dates.add(koreaDay(at));
    return list;
  })() : await collectPermitDong(async pageNo => {
    const query = new URLSearchParams({serviceKey: key, sigunguCd: '12210', bjdongCd: bjd, numOfRows: '1000', pageNo, _type: 'json'});
    const url = `https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?${query}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await wait(250 * (attempt + 1));
        const response = await fetch(url, {signal: AbortSignal.timeout(20000)});
        if (response.ok) return unwrapGov(await response.text(), 'getBrTitleInfo');
      } catch { /* Retry without logging credentials or upstream bodies. */ }
    }
    throw new Error(`건축HUB 표제부 수집 실패: ${bjd} (${pageNo})`);
  });
  if (!Array.isArray(list) || list.some(row => row.bjdongCd !== bjd || !['12210', '29110'].includes(row.sigunguCd))) {
    throw new Error(`법정동 표제부 응답 오류: ${bjd}`);
  }
  titles.push(...list);
}
if (snapshot && dates.size !== 1) throw new Error('같은 기준일의 전체 표제부가 필요합니다.');
const sourceDate = snapshot ? [...dates][0] : koreaDay(new Date().toISOString());
const data = {version: 1, sourceDate, ...aggregateTitleAreas(titles, mapping, parcelDongs)};
if (Object.values(data.rows).some(row => !row.area || !row.residentialArea)) throw new Error('행정동별 연면적 자료 누락');
const search = mapSearchPublication({titles, footprints, mapping, sourceDate, footprintDate: manifest.sourceDate});
await writeMapSearch(search);
const target = file('data/dong-profile-floor-area.json');
const temp = new URL(`${target.href}.tmp`);
await writeFile(temp, JSON.stringify(data, null, 2) + '\n');
await rename(temp, target);
await rename(searchTemp, searchTarget);
console.log(`${sourceDate}: ${titles.length}건, 행정동 미분류 ${data.unclassified.count}건`);
