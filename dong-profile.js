import {vacantSnapshot} from './vacant-source.js';

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const rate = (n, d, scale = 1) => d > 0 ? n / d * scale : null;

export const profileAxes = [
  {key: 'oldRatio', label: '노후도', unit: '%'},
  {key: 'development', label: '개발활동', unit: '건/천 동'},
  {key: 'households', label: '공동주택', unit: '세대'},
  {key: 'vacancy', label: '빈집 비율', unit: '개소/백 동'},
  {key: 'density', label: '건축 밀도', unit: '동/㎢'},
  {key: 'residentialShare', label: '주거 비중', unit: '%'},
];

function metrics(row, districts = 1) {
  return {...row,
    oldRatio: rate(row.old, row.ageKnown, 100),
    development: rate(row.permits, row.buildings, 1000),
    households: rate(row.households, districts),
    vacancy: rate(row.vacant, row.residential, 100),
    density: rate(row.buildings, row.km2),
    residentialShare: rate(row.residential, row.buildings, 100),
  };
}

export function buildDongProfiles({buildings, permits, mapping, vacant, kapt, supplements}) {
  const names = Object.keys(mapping.hdong2bjd).sort((a, b) => a.localeCompare(b, 'ko'));
  if (buildings.version !== 1 || permits.version !== 1 || !names.length ||
      names.some(name => !buildings.rows[name] || !Number.isInteger(permits.rows[name]))) {
    throw new Error('행정동 집계 자료 형식 오류');
  }
  const rows = new Map(names.map(name => [name, {...buildings.rows[name], permits: permits.rows[name], vacant: 0, households: 0}]));
  let vacantUnknown = 0, housingUnknown = 0;
  for (const row of vacant) {
    const match = rows.get(row.hdong || row.dong);
    if (match) match.vacant++;
    else vacantUnknown++;
  }
  const seen = new Set();
  const complexes = [
    ...kapt.map(row => ({pnu: row.pnu, kind: row.bass?.codeAptNm, hhld: Number(row.bass?.kaptdaCnt) || row.bass?.hoCnt})),
    ...supplements,
  ];
  for (const {pnu, kind, hhld} of complexes) {
    const count = Number(hhld);
    if (String(kind).includes('오피스텔')) continue;
    const valid = typeof pnu === 'string' && /^(29110|12210)\d{5}[12]\d{8}$/.test(pnu);
    const parcel = valid && pnu.slice(5);
    if (seen.has(parcel)) continue;
    const legal = valid && pnu.slice(5, 10);
    const exact = valid && pnu[10] === '1' && mapping.jibun2hdong[legal + pnu.slice(11)];
    const candidates = valid ? names.filter(name => mapping.hdong2bjd[name].includes(legal)) : [];
    const match = rows.get(exact || (candidates.length === 1 ? candidates[0] : ''));
    if (!match || !Number.isInteger(count) || count <= 0) { housingUnknown++; continue; }
    seen.add(parcel);
    match.households += count;
  }
  const all = [...rows.values()];
  const district = metrics(Object.fromEntries(Object.keys(all[0]).map(key => [key, sum(all, key)])), names.length);
  const profiles = new Map([...rows].map(([name, row]) => [name, metrics(row)]));
  const maxima = profileAxes.map(({key}) => Math.max(0, ...[...profiles.values()].map(row => row[key] ?? 0)));
  return {profiles, district, maxima, vacantDates: vacantSnapshot(vacant).dates, vacantUnknown, housingUnknown};
}

export function radarValues(profile, maxima) {
  return profileAxes.map(({key}, i) => profile[key] == null ? null : maxima[i] ? profile[key] / maxima[i] : 0);
}
