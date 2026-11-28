const EARTH_RADIUS = 6371000;
const rad = Math.PI / 180;

export function distance(a, b) {
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function cross(a, b, p) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

function onEdge(a, b, p) {
  return Math.abs(cross(a, b, p)) < 1e-13 && intersects([...p, ...p], extent([a, b]));
}

export function extent(points) {
  return points.reduce(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)],
    [Infinity, Infinity, -Infinity, -Infinity]);
}

export function intersects(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

export function polygonIsValid(points) {
  const n = points.length;
  if (n < 3 || new Set(points.map(p => p.join(','))).size !== n) return false;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    area += cross(points[0], a, b);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = points[j], d = points[(j + 1) % n];
      if (onEdge(a, b, c) || onEdge(a, b, d) || onEdge(c, d, a) || onEdge(c, d, b) ||
          (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)) return false;
    }
  }
  return Math.abs(area) > 1e-12;
}

export function selectionBounds(shape) {
  if (shape.type === 'polygon') return extent(shape.points);
  const [x, y] = shape.center;
  const angle = shape.radius / EARTH_RADIUS;
  const dy = angle / rad;
  const dx = Math.asin(Math.sin(angle) / Math.cos(y * rad)) / rad;
  return [x - dx, y - dy, x + dx, y + dy];
}

export function contains(shape, p) {
  if (shape.type === 'circle') return distance(shape.center, p) <= shape.radius;
  let inside = false;
  const {points} = shape;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if (onEdge(a, b, p)) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

export function referencePoint(geometry) {
  if (geometry?.type === 'Point') return geometry.coordinates?.length >= 2 && geometry.coordinates.slice(0, 2).every(Number.isFinite) ? geometry.coordinates.slice(0, 2) : null;
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  const points = (polygons || []).flat(2).filter(p => p?.length >= 2 && p.slice(0, 2).every(Number.isFinite));
  if (!points.length) return null;
  const [w, s, e, n] = extent(points);
  return [(w + e) / 2, (s + n) / 2];
}

export function selectRows(rows, shape, key) {
  const seen = new Set();
  return rows.flatMap(row => {
    const point = referencePoint(row.geometry);
    const id = key(row);
    if (!point || !contains(shape, point) || (id && seen.has(id))) return [];
    if (id) seen.add(id);
    return [{row, point}];
  });
}

export const ageLabels = ['10년 미만', '10~19년', '20~29년', '30~39년', '40년 이상', '연도 미확인'];

export function buildingCategory(properties, key) {
  return String(properties?.[key] ?? '').trim() || '미확인';
}

export function categoryCounts(buildings, key) {
  const counts = new Map();
  for (const {row} of buildings) {
    const label = buildingCategory(row.properties, key);
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) =>
    a === '미확인' ? 1 : b === '미확인' ? -1 : y - x || a.localeCompare(b, 'ko'));
}
export function ageCounts(buildings, currentYear) {
  const bins = ageLabels.map(() => 0);
  for (const {row} of buildings) {
    const year = Number(row.properties?.year);
    const age = currentYear - year;
    bins[Number.isInteger(year) && year >= 1000 && age >= 0 ? Math.min(4, Math.floor(age / 10)) : 5]++;
  }
  return bins;
}

export function recentDemolition(row, today) {
  const cutoff = new Date(today);
  cutoff.setFullYear(cutoff.getFullYear() - 5);
  const stamp = d => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  for (const value of [row.extngDay, row.endDay, row.strtDay]) {
    const date = String(value ?? '').replace(/\D/g, '');
    if (!/^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(date)) continue;
    const checked = new Date(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8));
    if (stamp(checked) !== +date) continue;
    return +date >= stamp(cutoff) && +date <= stamp(today);
  }
  return false;
}
