import {permitDate} from './permit-trends.js';

export const mapViewZoom = {min:11, max:19};

export const vacancyGrades = [
  ['1등급', '#e4c467'], ['2등급', '#e0ad39'], ['3등급', '#e37e32'], ['4등급', '#c84034'],
];

export const vacancyGrade = value => /^[1-4]등급$/.test(String(value ?? '').trim()) ? String(value).trim() : '';

export const mapThemeInfo = {
  cond: ['건축물 지도', '건축물 조건검색'],
  apt: ['공동주택 지도', '공동주택 검색'],
  vacant: ['빈집 지도', '빈집 현황'],
};

const areaBands = {under100:[0,100], '100to999':[100,1000], '1000to2999':[1000,3000], '3000plus':[3000,Infinity]};
const householdBands = {under300:[1,300], '300plus':[300,Infinity], '500plus':[500,Infinity], '1000plus':[1000,Infinity]};
const inRange = (value, range) => !range || (Number.isFinite(value) && value >= range[0] && value < range[1]);

export const mapApprovalYear = value => permitDate(value).slice(0,4);
export function apartmentDecades(rows) {
  const decades = new Set(rows.map(row => mapApprovalYear(row.useAprDay)).filter(Boolean).map(year => Number(year.slice(0,3)) * 10));
  return [...decades].sort((a,b) => b-a).map(start => [`${start}s`, `${start}~${start+9}년`]);
}
export function matchesMapYear(value, filter) {
  if (!filter) return true;
  const year = mapApprovalYear(value);
  return filter.endsWith('s') ? year.slice(0,3) === filter.slice(0,3) : year === filter;
}
export const matchesMapAreaBand = (area, band) => inRange(area, areaBands[band]);

const normalizedName = name => String(name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export const mapHouseholds = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
export function matchesMapApartment(row, {name, kind, households, completionYear}) {
  const query = normalizedName(name);
  return (!query || normalizedName(row.complexNm).includes(query)) && (!kind || row.kind === kind) &&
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
