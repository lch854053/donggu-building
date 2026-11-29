import {permitDate} from './permit-trends.js';

export const mapSources = {cond: '건축물', apt: '공동주택', vacant: '빈집'};
export const mapModes = {match: '검색 일치 여부', age: '경과연수', purpose: '주용도', structure: '구조', floors: '지상층수'};
export const ageOptions = {'5max': '5년 이내', '10max': '10년 이내', '20min': '20년 이상', '30min': '30년 이상', '40min': '40년 이상'};
export const floorOptions = {'1max': '1층 이하', '3max': '3층 이하', '5max': '5층 이하', '10min': '10층 이상', '20min': '20층 이상'};
export const presets = [
  ['old-home', '노후 저층주택', '30년 이상 · 주거용 · 3층 이하', {age: '30min', purpose: '@home', floors: '3max'}, 'm3 11 9-7 9 7M5 10v10h14V10m-10 10v-6h6v6'],
  ['old-structure', '노후 조적·목구조 건축물', '30년 이상 · 벽돌·블록·목구조', {age: '30min', structure: '@masonry'}, 'M12 3 4 6v5a9 9 0 0 0 8 10 9 9 0 0 0 8-10V6l-8-3Zm0 5v5m0 3h.01'],
  ['recent', '최근 신축 건축물', '사용승인 후 5년 이내', {age: '5max'}, 'M3 20h18M6 20V7l6-3 6 3v13M12 9v7m-3-3h6'],
  ['tall', '고층 건축물', '지상 20층 이상', {floors: '20min'}, 'M3 21h18M6 21V4h8v17m0-12h5v12M9 8h2m-2 4h2m-2 4h2'],
  ['old-shop', '노후 상업시설', '30년 이상 · 근린생활시설·판매시설', {age: '30min', purpose: '@shops'}, 'M4 10l2-6h12l2 6v3H4Zm2 3v7h12v-7m-8 7v-4h4v4'],
  ['large', '대규모 건축물', '연면적 3,000㎡ 이상', {minArea: '3000'}, 'M3 21V8l9-5 9 5v13ZM7 21V10h10v11m-10-7h10m-10 4h10'],
];

export function approvalAge(value, today) {
  const day = permitDate(value);
  if (!day || day > today) return null;
  // For a leap-day approval, a full year has passed by March 1 in a non-leap year.
  return Number(today.slice(0, 4)) - Number(day.slice(0, 4)) - (today.slice(5) < day.slice(5) ? 1 : 0);
}

export function titleParcel(row) {
  const {bjdongCd: bjd, platGbCd: land, bun, ji} = row;
  if (!/^\d{5}$/.test(bjd) || !/^[01]$/.test(land) || !/^\d{1,4}$/.test(bun) || +bun === 0 || !/^\d{1,4}$/.test(ji)) return '';
  return `${bjd}${String(land) === '1' ? '2' : '1'}${String(bun).padStart(4, '0')}${String(ji).padStart(4, '0')}`;
}

export function parcelKey(pnu) {
  return typeof pnu === 'string' && /^(29110|12210)\d{5}[12]\d{8}$/.test(pnu) ? pnu.slice(5) : '';
}

export function parcelDong(parcel, mapping, spatial = []) {
  if (!parcel) return '';
  const bjd = parcel.slice(0, 5);
  const exact = parcel[5] === '1' && mapping.jibun2hdong[bjd + parcel.slice(6)];
  if (exact && Object.hasOwn(mapping.hdong2bjd, exact)) return exact;
  const dongs = [...new Set(spatial.filter(Boolean))];
  if (dongs.length === 1) return dongs[0];
  const legal = Object.keys(mapping.hdong2bjd).filter(name => mapping.hdong2bjd[name].includes(bjd));
  return !dongs.length && legal.length === 1 ? legal[0] : '';
}

export function hasMapGeometry(geometry) {
  const coordinates = geometry?.coordinates;
  const point = geometry?.type === 'Point' ? coordinates : geometry?.type === 'Polygon' ? coordinates?.[0]?.[0] :
    geometry?.type === 'MultiPolygon' ? coordinates?.[0]?.[0]?.[0] : null;
  return Array.isArray(point) && point.length >= 2 && point.slice(0, 2).every(Number.isFinite);
}

export function unpackMapBuildings(data, today) {
  if (data?.version !== 1 || !data.rows?.length || !data.parcels) throw new Error('건축물 자료 형식 오류');
  return data.rows.map(([id, pnu, hdong, platPlc, bldNm, dongNm, mainPurps, strct, useAprDay, grndFlr, ugrndFlr, area]) => {
    const location = pnu ? data.parcels[pnu] : null;
    return {id, pnu, hdong, platPlc, bldNm, dongNm, mainPurps, strct, useAprDay, grndFlr, ugrndFlr, area,
      age: approvalAge(useAprDay, today), point: location?.[0], cell: location?.[1], shape: location?.[2]};
  });
}

function inBand(value, filter) {
  if (!filter) return true;
  if (value == null) return false;
  const [n] = filter.match(/^\d+/) || [];
  return filter.endsWith('min') ? value >= +n : value <= +n;
}

export function matchesMapBuilding(row, filters) {
  const {purpose, structure, age, floors, minArea, maxArea} = filters;
  if (purpose === '@home' ? !['단독주택', '공동주택'].includes(row.mainPurps) :
      purpose === '@shops' ? !/근린생활시설|판매시설/.test(row.mainPurps) : purpose && row.mainPurps !== purpose) return false;
  if (structure === '@masonry' ? !/벽돌|블록|목구조|조적/.test(row.strct) : structure && row.strct !== structure) return false;
  if (!inBand(row.age, age) || !inBand(row.grndFlr, floors)) return false;
  if ((minArea != null || maxArea != null) && row.area == null) return false;
  return (minArea == null || row.area >= minArea) && (maxArea == null || row.area <= maxArea);
}

export function summarizeMapBuildings(rows) {
  const age = rows.filter(row => row.age != null), floors = rows.filter(row => row.grndFlr != null);
  const groups = new Map();
  for (const row of rows) groups.set(row.strct || '미확인', (groups.get(row.strct || '미확인') || 0) + 1);
  return {count: rows.length, ageCount: age.length, floorCount: floors.length,
    averageAge: age.length ? age.reduce((n, row) => n + row.age, 0) / age.length : null,
    averageFloors: floors.length ? floors.reduce((n, row) => n + row.grndFlr, 0) / floors.length : null,
    located: rows.filter(row => row.point).length,
    structures: [...groups].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'ko'))};
}

// The register is ordered by parcel. A prefix would leave entire neighborhoods off an overview map.
export function sampleMapRows(rows, limit) {
  if (rows.length <= limit) return rows;
  return Array.from({length:limit}, (_, i) => rows[Math.floor((i + .5) * rows.length / limit)]);
}

const categorical = ['#3b75af', '#ab5337', '#327c6a', '#885fa2', '#8d671d', '#544f8a'];
export const contextColor = '#84938a';
export const matchColors = {cond: '#236ca7', apt: '#08796e', vacant: '#a65a20'};
const unknown = ['미확인', '#546370'];
const extra = ['기타', '#697e83'];
const bands = {
  age: [[5, '0~5년', '#e8bd60'], [19, '6~19년', '#dc9343'], [29, '20~29년', '#c66b33'], [39, '30~39년', '#a94b32'], [Infinity, '40년 이상', '#812f3a']],
  floors: [[1, '1층', '#afceeb'], [3, '2~3층', '#6fa4cd'], [9, '4~9층', '#427aa9'], [19, '10~19층', '#525b9f'], [Infinity, '20층 이상', '#503476']],
};

export function mapStyle(mode, matches) {
  if (mode === 'match') return {color: row => matchColors[row.src], legend: []};
  const bandsForMode = bands[mode];
  const value = row => mode === 'floors' ? row.grndFlr : mode === 'structure' ? row.strct : mode === 'purpose' ? row.mainPurps : row.age;
  if (bandsForMode) return {color: row => value(row) == null ? unknown[1] : bandsForMode.find(([end]) => value(row) <= end)?.[2] || unknown[1],
    legend: [...bandsForMode.map(([, label, color]) => [label, color]), unknown]};
  const counts = new Map();
  for (const row of matches) if (value(row)) counts.set(value(row), (counts.get(value(row)) || 0) + 1);
  const ordered = [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'ko'));
  const displayed = new Map(ordered.slice(0, categorical.length).map(([label], i) => [label, categorical[i]]));
  return {color: row => value(row) ? displayed.get(value(row)) || extra[1] : unknown[1],
    legend: [...displayed, ...(ordered.length > displayed.size ? [extra] : []), ...(matches.some(row => !value(row)) ? [unknown] : [])]};
}
