import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { permitMapParcel } from '../permit-map-data.js';

export function parcelFromPnu(pnu, neighborhoods) {
  const m = /^(?:29110|12210)(\d{5})([12])(\d{4})(\d{4})$/.exec(pnu);
  if (!m || !neighborhoods[m[1]]?.name) return null;
  return permitMapParcel(`동구 ${neighborhoods[m[1]].name} ${m[2] === '2' ? '산' : ''}${m[3]}-${m[4]}`);
}

// Use the centroid of the largest exterior ring. When a concavity or hole
// leaves it outside, fall back to a vertex rather than another parcel's location.
function inside([x, y], ring) {
  let yes = false;
  for (let i = 1; i < ring.length; i++) {
    const [a, b] = ring[i - 1], [c, d] = ring[i];
    if ((b > y) !== (d > y) && x < a + (c - a) * (y - b) / (d - b)) yes = !yes;
  }
  return yes;
}

export function geometryPoint(geometry, bounds) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let best;
  for (const [outer, ...holes] of polygons) {
    if (!outer || outer.length < 4 || outer.some(([x, y]) => !(x >= bounds[0] && x <= bounds[2] && y >= bounds[1] && y <= bounds[3]))) continue;
    const [ox, oy] = outer[0];
    let a = 0, x = 0, y = 0;
    for (let i = 1; i < outer.length; i++) {
      const [p, q] = [outer[i - 1][0] - ox, outer[i - 1][1] - oy];
      const [r, s] = [outer[i][0] - ox, outer[i][1] - oy];
      const cross = p * s - q * r;
      a += cross;
      x += (p + r) * cross;
      y += (q + s) * cross;
    }
    if (!a || (best && Math.abs(a) <= best.area)) continue;
    const point = [ox + x / (3 * a), oy + y / (3 * a)];
    best = { area: Math.abs(a), point: inside(point, outer) && !holes.some(hole => inside(point, hole)) ? point : outer[0] };
  }
  return best;
}

export async function buildPermitMapPoints() {
  const file = path => new URL(`../${path}`, import.meta.url);
  const read = async path => JSON.parse(await readFile(file(path), 'utf8'));
  const [neighborhoods, manifest, apartments] = await Promise.all([read('bjd_bounds.json'), read('data/figure-ground/manifest.json'), read('apt_geo.json')]);
  const matches = new Map();
  function add(pnu, geometry, priority) {
    const key = parcelFromPnu(pnu, neighborhoods);
    const candidate = key && geometryPoint(geometry, manifest.bounds);
    if (!candidate) return;
    const current = matches.get(key);
    if (!current || priority > current.priority || (priority === current.priority && candidate.area > current.area)) {
      matches.set(key, { ...candidate, priority });
    }
  }
  for (const cell of manifest.cells) {
    const { features } = await read(`data/figure-ground/${cell.file}`);
    for (const { properties, geometry } of features) add(properties.pnu, geometry, 0);
  }
  for (const { pnu, geometry } of apartments) add(pnu, geometry, 1);
  const points = Object.fromEntries([...matches.keys()].sort().map(key => [key, matches.get(key).point.map(n => Number(n.toFixed(6)))]));
  // One parcel per line makes refreshed coordinates easy to review.
  const header = JSON.stringify({ version: 1, bounds: manifest.bounds }).slice(0, -1);
  await writeFile(file('data/permit-map-points.json'), `${header},"points":{\n${Object.entries(points).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',\n')}\n}}\n`);
  return matches.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`인허가 분포도 위치 ${await buildPermitMapPoints()}곳`);
}
