import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { permitMapParcel } from '../permit-map-data.js';
import { geometryPoint } from './build-permit-map-points.js';
import { createPermitGeocoder, locatePermitDong } from './permit-spatial.js';

export const permitBoundaryDate = '2026-07-01';
export const permitDongSources = ['arch', 'housing'];
export const permitDataFile = source => new URL(`../permit-trends-${source}.json`, import.meta.url);
export const readPermitJson = async url => JSON.parse(await readFile(url, 'utf8'));

export function makePermitPnu(parcel, codes) {
  const match = /^(\S+) (산?)(\d{1,4})(?:-(\d{1,4}))?$/.exec(parcel);
  const code = match && codes.get(match[1]);
  if (!/^\d{5}$/.test(code || '')) return null;
  return `12210${code}${match[2] ? '2' : '1'}${match[3].padStart(4, '0')}${(match[4] || '').padStart(4, '0')}`;
}

// A returned parcel must still match the requested PNU and exact parcel address.
function cadastreCoordinates(features, parcels, bounds) {
  const points = new Map();
  for (const { properties, geometry } of features) {
    const pnu = String(properties?.pnu ?? '').replace(/^29110/, '12210');
    const parcel = parcels.get(pnu);
    if (!parcel || permitMapParcel(properties?.addr) !== parcel) continue;
    const point = geometryPoint(geometry, bounds)?.point;
    if (points.has(parcel)) points.set(parcel, null);
    else points.set(parcel, point?.map(n => Number(n.toFixed(7))) || null);
  }
  return points;
}

export function createCadastreLookup({ codes, bounds, baseUrl, key, fetcher = fetch, pause = wait }) {
  const host = 'https://donggu-building.vercel.app';
  return async parcels => {
    const queries = new Map(parcels.map(parcel => [makePermitPnu(parcel, codes), parcel]).filter(([pnu]) => pnu));
    const pnus = [...queries.keys()];
    const found = [];
    if (!baseUrl && !key) return new Map();
    async function directly(pnu) {
      const query = new URLSearchParams({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN',
        crs: 'EPSG:4326', format: 'json', attrFilter: `pnu:LIKE:${pnu}`, size: '10', key, domain: host });
      const r = await fetcher(`https://api.vworld.kr/req/data?${query}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error('지적도 응답 오류');
      const { response } = await r.json();
      if (response?.status === 'NOT_FOUND') return [];
      const features = response?.result?.featureCollection?.features;
      if (response?.status !== 'OK' || !Array.isArray(features)) throw new Error('지적도 응답 형식 오류');
      return features;
    }
    const size = baseUrl ? 30 : 5;
    let failures = 0;
    for (let i = 0; i < pnus.length && failures < 3; i += size) {
      const batch = pnus.slice(i, i + size);
      try {
        if (baseUrl) {
          const url = new URL('/api/vworld-parcel', baseUrl);
          url.searchParams.set('pnus', batch.join(','));
          const r = await fetcher(url, { headers: { Origin: url.origin }, signal: AbortSignal.timeout(20000) });
          if (!r.ok) throw new Error('지적도 응답 오류');
          const { features } = await r.json();
          if (!Array.isArray(features)) throw new Error('지적도 응답 형식 오류');
          found.push(...features);
          failures = 0;
        } else {
          const results = await Promise.allSettled(batch.map(directly));
          let ok = false;
          for (const result of results) if (result.status === 'fulfilled') { found.push(...result.value); ok = true; }
          failures = ok ? 0 : failures + 1;
        }
      } catch { failures++; }
      if (i + size < pnus.length && failures < 3) await pause(250);
    }
    if (failures >= 3) console.warn('지적도 연속 응답 오류로 남은 조회를 중단했습니다.');
    return cadastreCoordinates(found, queries, bounds);
  };
}

export async function backfillPermitDongs(events, { features, points, cadastre, geocode, previous = [], limit = Infinity }) {
  const parcels = new Map();
  for (const row of events) {
    if (row.dong !== '미분류') continue;
    const key = permitMapParcel(row.address);
    if (!key) continue;
    if (!parcels.has(key)) parcels.set(key, []);
    parcels.get(key).push(row);
  }
  const saved = new Map();
  for (const row of previous) {
    if (row.dongMatch !== 'cadastre-boundary' || !Array.isArray(row.dongPoint)) continue;
    const key = permitMapParcel(row.address);
    if (!key) continue;
    if (!saved.has(key)) saved.set(key, row.dongPoint);
    else if (String(saved.get(key)) !== String(row.dongPoint)) saved.set(key, null);
  }
  const counts = { footprint: 0, cadastre: 0, geocode: 0, remaining: 0 };
  function assign(parcel, point, method) {
    const dong = Array.isArray(point) ? locatePermitDong(point, features) : null;
    if (!dong) return false;
    for (const row of parcels.get(parcel)) {
      row.dong = dong;
      row.dongMatch = `${method}-boundary`;
      if (method === 'cadastre') row.dongPoint = point;
      counts[method]++;
    }
    parcels.delete(parcel);
    return true;
  }
  for (const parcel of parcels.keys()) {
    if (!assign(parcel, saved.get(parcel), 'cadastre')) assign(parcel, points[parcel], 'footprint');
  }
  if (cadastre && parcels.size) {
    const matches = await cadastre([...parcels.keys()].slice(0, limit));
    for (const [parcel, point] of matches) if (parcels.has(parcel)) assign(parcel, point, 'cadastre');
  }
  if (geocode) for (const [parcel, rows] of parcels) {
    const dong = await geocode(rows[0].address);
    if (!dong) continue;
    for (const row of rows) {
      row.dong = dong;
      row.dongMatch = 'boundary';
      counts.geocode++;
    }
    parcels.delete(parcel);
  }
  counts.remaining = events.filter(row => row.dong === '미분류').length;
  return counts;
}

export async function loadPermitDongOptions({ baseUrl, key, kakaoKey, limit } = {}) {
  const read = path => readPermitJson(new URL(`../${path}`, import.meta.url));
  const [{ features }, { bounds, points }, neighborhoods] = await Promise.all([
    read('data/permit-admin-boundaries.geojson'), read('data/permit-map-points.json'), read('bjd_bounds.json'),
  ]);
  const codes = new Map(Object.entries(neighborhoods).map(([code, row]) => [row.name, code]));
  return { features, points, limit,
    cadastre: baseUrl || key ? createCadastreLookup({ codes, bounds, baseUrl, key }) : null,
    geocode: kakaoKey ? createPermitGeocoder(kakaoKey, features) : null };
}
