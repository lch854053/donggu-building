export const UNKNOWN = '미확인';
export const GROUPS = {
  age: ['10년 미만', '10~19년', '20~29년', '30~39년', '40~49년', '50년 이상', UNKNOWN],
  purpose: ['단독주택', '공동주택', '근린생활시설', '업무시설', '교육시설', '기타·세부 미확인', UNKNOWN],
  structure: ['철근콘크리트구조', '벽돌구조', '일반목구조', '블록구조', '경량철골구조', '기타', UNKNOWN],
  floors: ['1층', '2~3층', '4~5층', '6~9층', '10~19층', '20층 이상', UNKNOWN],
};

export const intersects = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const matchingCells = (manifest, bounds) => manifest.cells.filter(c => !bounds || !c.extent || intersects(c.extent, bounds));
export const normalizedPnu = value => /^(29110|12210)\d{5}[12]\d{8}$/.test(value || '') ? value.replace(/^29110/, '12210') : null;
export function registryParcelParams(value) {
  const pnu = normalizedPnu(value);
  return pnu && { sigunguCd:pnu.slice(0,5), bjdongCd:pnu.slice(5,10), platGbCd:pnu[10] === '2' ? '1' : '0', bun:pnu.slice(11,15), ji:pnu.slice(15) };
}

export function parcelRegistryRows(titles, value) {
  const parcel = registryParcelParams(value);
  if (!parcel) return [];
  return titles.filter(row => {
    const code = String(row.sigunguCd).replace(/^29110$/, '12210');
    return code === parcel.sigunguCd && ['bjdongCd', 'platGbCd', 'bun', 'ji'].every(key => String(row[key]) === parcel[key]);
  }).map(row => ({
    name: String(row.dongNm || row.bldNm || row.mainAtchGbCdNm || '').trim() || UNKNOWN,
    structure: String(row.strctCdNm || '').trim() || UNKNOWN,
    floors: Number.isInteger(Number(row.grndFlrCnt)) && Number(row.grndFlrCnt) > 0 ? Number(row.grndFlrCnt) : null,
  }));
}
const coordinate = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

export function validPolygon(turf, g) {
  const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
  if (!Array.isArray(polys) || !polys.length || !polys.every(poly => Array.isArray(poly) && poly.length && poly.every(ring =>
    Array.isArray(ring) && ring.length >= 4 && ring.every(coordinate) && same(ring[0], ring.at(-1))))) return false;
  try { return turf.area(g) > 0 && turf.booleanValid(g) && !turf.kinks(g).features.length; } catch { return false; }
}

// SHP export rounds to six decimals; collapsed consecutive vertices do not change the outline.
function withoutRepeatedVertices(geometry) {
  const clean = poly => poly.map(ring => ring.filter((p, i) => i === 0 || !same(p, ring[i-1])));
  try {
    if (geometry?.type === 'Polygon') return { ...geometry, coordinates: clean(geometry.coordinates) };
    if (geometry?.type === 'MultiPolygon') return { ...geometry, coordinates: geometry.coordinates.map(clean) };
  } catch { return null; }
  return geometry;
}

export function selectionPolygon(turf, vertices) {
  if (vertices.length < 3 || new Set(vertices.map(p => p.join(','))).size !== vertices.length) return null;
  const feature = turf.polygon([[...vertices, vertices[0]]]);
  return validPolygon(turf, feature.geometry) ? feature : null;
}

export function selectionCircle(turf, center, meters) {
  if (!coordinate(center) || !Number.isFinite(meters) || meters < 1 || meters > 10000) return null;
  return turf.circle(center, meters / 1000, { steps: 120, units: 'kilometers' });
}

export function indexBuildings(turf, features) {
  let invalid = 0;
  const rows = [];
  for (const raw of features) {
    const feature = raw && { ...raw, geometry: withoutRepeatedVertices(raw.geometry) };
    const id = feature?.id ?? feature?.properties?.id;
    if (id == null || id === '' || !validPolygon(turf, feature?.geometry)) { invalid++; continue; }
    try {
      const bounds = turf.bbox(feature, { recompute: true });
      const center = [(bounds[0]+bounds[2])/2, (bounds[1]+bounds[3])/2];
      const point = turf.booleanPointInPolygon(center, feature) ? center : turf.pointOnFeature(feature).geometry.coordinates;
      if (!turf.booleanPointInPolygon(point, feature)) { invalid++; continue; }
      rows.push({ id: String(id), feature, point });
    } catch { invalid++; }
  }
  return { rows, invalid };
}

export function selectBuildings(turf, indexes, zone) {
  const bounds = zone && turf.bbox(zone), rows = new Map();
  let invalid = 0, duplicates = 0;
  for (const index of indexes) {
    invalid += index.invalid;
    for (const row of index.rows) {
      const [x,y] = row.point;
      if (zone && (!intersects(bounds, [x,y,x,y]) || !turf.booleanPointInPolygon(row.point, zone))) continue;
      if (rows.has(row.id)) duplicates++;
      else rows.set(row.id, row);
    }
  }
  return { rows: [...rows.values()], invalid, duplicates };
}

export function buildingValues(properties = {}, currentYear = new Date().getFullYear()) {
  const year = Number(properties.year), floors = Number(properties.floors);
  const age = Number.isInteger(year) && year >= 1800 && year <= currentYear ? currentYear - year : null;
  const purpose = properties.purpose?.trim();
  const structure = properties.structure?.trim();
  return { age, groups: {
    age: age == null ? UNKNOWN : GROUPS.age[Math.min(5, Math.floor(age/10))],
    floors: Number.isInteger(floors) && floors > 0 ? GROUPS.floors[[1,3,5,9,19,Infinity].findIndex(max => floors <= max)] : UNKNOWN,
    purpose: !purpose ? UNKNOWN : /근린생활시설/.test(purpose) ? GROUPS.purpose[2] : /^(교육시설|교육연구시설)$/.test(purpose) ? GROUPS.purpose[4] : GROUPS.purpose.slice(0,5).includes(purpose) ? purpose : GROUPS.purpose[5],
    structure: !structure ? UNKNOWN : GROUPS.structure.slice(0,5).includes(structure) ? structure : '기타',
  } };
}

export function summarize(rows, year) {
  const counts = Object.fromEntries(Object.entries(GROUPS).map(([key, labels]) => [key, Object.fromEntries(labels.map(label => [label, 0]))]));
  let known = 0, sum = 0, older30 = 0, older40 = 0;
  for (const row of rows) {
    const { age, groups } = buildingValues(row.feature.properties, year);
    for (const key of Object.keys(groups)) counts[key][groups[key]]++;
    if (age == null) continue;
    known++; sum += age;
    if (age >= 30) older30++;
    if (age >= 40) older40++;
  }
  return { total: rows.length, counts, known, older30: known ? older30 : null, older40: known ? older40 : null,
    ratio30: known ? older30 / known * 100 : null, mean: known ? sum / known : null };
}

export function selectLocations(turf, data, zone, kind) {
  const bounds = turf.bbox(zone), matches = new Map();
  let invalid = 0;
  for (const row of data) {
    // Apt source is already merged by PNU; vacant PNU describes a location, not a unique building.
    const pnu = normalizedPnu(row.pnu);
    const address = String(row.jibun || row.doro || '').replace(/(?:광주광역시|전남광주통합특별시)|\s+/g, '');
    const id = kind === 'apt' ? (row.kaptCode || pnu || null) : (pnu || address || null);
    const g = withoutRepeatedVertices(row.geometry);
    if (!id || !(g?.type === 'Point' ? coordinate(g.coordinates) : validPolygon(turf, g))) { invalid++; continue; }
    try {
      if (!intersects(bounds, turf.bbox(g))) continue;
      let overlap = '위치점 포함';
      if (g.type === 'Point') {
        if (!turf.booleanPointInPolygon(g.coordinates, zone)) continue;
      } else {
        const clipped = turf.intersect(turf.featureCollection([zone, turf.feature(g)]));
        if (!clipped || turf.area(clipped) <= 0) continue;
        overlap = turf.area(clipped) >= turf.area(g) * (1 - 1e-8) ? '전체 포함' : '일부 교차';
      }
      if (!matches.has(id)) matches.set(id, { ...row, geometry:g, overlap });
    } catch { invalid++; }
  }
  return { rows: [...matches.values()], invalid };
}
