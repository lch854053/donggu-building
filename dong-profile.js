import {vacantSnapshot} from './vacant-source.js';

const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const rate = (n, d, scale = 1) => d > 0 ? n / d * scale : null;

export const profileAxes = [
  {key: 'oldRatio', label: '노후도', unit: '%'},
  {key: 'development', label: '개발활동', unit: '㎡/㎢'},
  {key: 'collectiveShare', label: '공동주택', unit: '%'},
  {key: 'vacancy', label: '빈집', unit: '개소/백 동'},
  {key: 'density', label: '건축 밀도', unit: '㎡/㎢'},
  {key: 'residentialShare', label: '주거 비중', unit: '%'},
];

function metrics(row) {
  return {...row,
    oldRatio: rate(row.old, row.ageKnown, 100),
    development: row.permitCount === row.permitMissing && row.permitCount > 0 ? null : rate(row.permitArea, row.km2),
    collectiveShare: rate(row.collectiveHomes, row.totalHomes, 100),
    vacancy: rate(row.vacant, row.residential, 100),
    density: row.floorArea > 0 ? rate(row.floorArea, row.km2) : null,
    residentialShare: rate(row.residentialArea, row.floorArea, 100),
  };
}

export function buildDongProfiles({buildings, permits, housing, floors, vacant}) {
  const names = Object.keys(buildings.rows).sort((a, b) => a.localeCompare(b, 'ko'));
  if (buildings.version !== 1 || permits.version !== 2 || housing.version !== 1 || floors.version !== 1 || !names.length ||
      names.some(name => ![permits, housing, floors].every(dataset => Object.hasOwn(dataset.rows, name)))) {
    throw new Error('행정동 집계 자료 형식 오류');
  }
  const rows = new Map(names.map(name => [name, {
    ...buildings.rows[name], vacant: 0,
    permitArea: permits.rows[name].area, permitCount: permits.rows[name].count, permitMissing: permits.rows[name].missingArea,
    totalHomes: housing.rows[name].total, collectiveHomes: housing.rows[name].collective,
    floorArea: floors.rows[name].area, residentialArea: floors.rows[name].residentialArea,
  }]));
  let vacantUnknown = 0;
  for (const row of vacant) {
    const match = rows.get(row.hdong || row.dong);
    if (match) match.vacant++;
    else vacantUnknown++;
  }
  const all = [...rows.values()];
  const district = metrics(Object.fromEntries(Object.keys(all[0]).map(key => [key, sum(all, key)])));
  const profiles = new Map([...rows].map(([name, row]) => [name, metrics(row)]));
  const maxima = profileAxes.map(({key}) => Math.max(0, ...[...profiles.values()].map(row => row[key] ?? 0)));
  return {profiles, district, maxima, vacantDates: vacantSnapshot(vacant).dates, vacantUnknown};
}

export function radarValues(profile, maxima) {
  return profileAxes.map(({key}, i) => {
    if (profile[key] == null) return null;
    const fraction = maxima[i] > 0 ? profile[key] / maxima[i] : 0;
    // Compress the skewed development axis without changing raw values or rank.
    return key === 'development' ? Math.cbrt(fraction) : fraction;
  });
}
