import {permitDate} from './permit-trends.js';

export const mapViewZoom = {min:11, max:19};

export const vacancyGrades = [
  ['1등급', '#e4c467'], ['2등급', '#e0ad39'], ['3등급', '#e37e32'], ['4등급', '#c84034'], ['미분류', '#858a8c'],
];

export const vacancyGrade = value => /^[1-4]등급$/.test(String(value ?? '').trim()) ? String(value).trim() : '미분류';

export const mapThemeInfo = {
  cond: ['건축물 지도', '건축물 조건검색'],
  apt: ['공동주택 지도', '공동주택 검색'],
  vacant: ['빈집 지도', '빈집 현황'],
};

const tower = 'M3 21h18M6 21V4h8v17m0-12h5v12M9 8h2m-2 4h2m-2 4h2';
const house = 'm3 11 9-7 9 7M5 10v10h14V10m-10 10v-6h6v6';
export const placePresets = {
  apt: [
    ['large-complex', '대단지', '500세대 이상', {households:'500plus'}, tower],
    ['major-complex', '1,000세대 이상', '세대수가 확인된 단지', {households:'1000plus'}, tower],
    ['apartments', '아파트', '주택 유형 · 아파트', {kind:'아파트'}, house],
  ],
  vacant: [
    ['all-grades', '전체 등급', '등급 미분류 포함', {grades:vacancyGrades.map(([grade]) => grade)}, house],
    ['grades-3-4', '3·4등급', '3등급과 4등급만 표시', {grades:['3등급','4등급']}, house],
    ['unknown-grade', '등급 미분류', '등급이 확인되지 않은 빈집', {grades:['미분류']}, house],
  ],
};

const areaBands = {under100:[0,100], '100to999':[100,1000], '1000to2999':[1000,3000], '3000plus':[3000,Infinity]};
const householdBands = {under300:[1,300], '300plus':[300,Infinity], '500plus':[500,Infinity], '1000plus':[1000,Infinity]};
const inRange = (value, range) => !range || (Number.isFinite(value) && value >= range[0] && value < range[1]);

export const mapApprovalYear = value => permitDate(value).slice(0,4);
export function matchesMapYear(value, filter) {
  if (!filter) return true;
  const year = mapApprovalYear(value);
  return filter.endsWith('s') ? year.slice(0,3) === filter.slice(0,3) : year === filter;
}
export const matchesMapAreaBand = (area, band) => inRange(area, areaBands[band]);

// Management type is only added if the K-APT complex identifier resolves uniquely.
export function aptManagementTypes(entries) {
  const index = new Map();
  for (const row of entries) {
    if (!row.kaptCode) continue;
    index.set(row.kaptCode, index.has(row.kaptCode) ? '' : String(row.bass?.codeMgrNm ?? '').trim());
  }
  return index;
}

const normalizedName = name => String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export const mapHouseholds = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
export function matchesMapApartment(row, {name, kind, management, households, completionYear}) {
  const query = normalizedName(name);
  return (!query || normalizedName(row.complexNm).includes(query)) && (!kind || row.kind === kind) &&
    (!management || (management === '@unknown' ? !row.management : row.management === management)) &&
    inRange(mapHouseholds(row.hhld), householdBands[households]) && matchesMapYear(row.useAprDay, completionYear);
}

// Marker area grows with household count, with a legible floor and capped diameter.
export const householdMarkerSize = households => Math.round(Math.max(26, Math.min(76, 1.65 * Math.sqrt(households || 0))));

// Keep the largest labels readable at overview scale. Parcels remain visible for all matches.
export function visibleHouseholdMarkers(rows, project) {
  const candidates = rows.map(row => ({row, households:mapHouseholds(row.hhld)}))
    .filter(({row, households}) => households || !row.polygonBounds)
    .sort((a, b) => (b.households || 0) - (a.households || 0));
  const placed = [];
  for (const {row, households} of candidates) {
    const {x, y} = project(row.point), size = householdMarkerSize(households);
    const overlaps = placed.some(marker => Math.hypot(x - marker.x, y - marker.y) < (size + marker.size) / 2 + 2);
    if (!overlaps || !row.polygonBounds) placed.push({row, households, x, y, size});
  }
  return placed;
}

// Fixed ~250m grid anchored locally. A halo summarizes real points, not a cadastral boundary.
export function vacancyDensity(rows) {
  const groups = new Map();
  for (const {point} of rows) {
    if (!point) continue;
    const [x, y] = point;
    const key = `${Math.floor((x - 126.9) * 91000 / 250)}:${Math.floor((y - 35.1) * 111000 / 250)}`;
    const group = groups.get(key) || {x:0, y:0, count:0};
    group.x += x; group.y += y; group.count++;
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => group.count >= 4).map(({x,y,count}) =>
    ({point:[x/count,y/count], count, radius:Math.min(170, 45 + count * 6)}));
}
