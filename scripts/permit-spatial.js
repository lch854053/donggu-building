export function parcelAddress(address) {
  const m = String(address).match(/(?:^|\s)동구\s+(\S+동)\s+(산\s*)?(\d+)(?:-(\d+))?(?:\s*번지)?$/);
  return m && `${m[1]} ${m[2] ? '산' : ''}${Number(m[3])}${Number(m[4]) ? `-${Number(m[4])}` : ''}`;
}

function ringLocation([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[j], [c, d] = ring[i];
    if (Math.abs((x - a) * (d - b) - (y - b) * (c - a)) < 1e-12 &&
        x >= Math.min(a, c) && x <= Math.max(a, c) && y >= Math.min(b, d) && y <= Math.max(b, d)) return 0;
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
  }
  return inside ? 1 : -1;
}

export function locatePermitDong(point, features) {
  if (!point.every(Number.isFinite)) return null;
  const matches = new Set();
  for (const { geometry, properties } of features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) {
      const locations = polygon.map(ring => ringLocation(point, ring));
      if (locations.includes(0)) return null;
      if (locations[0] === 1 && locations.slice(1).every(n => n === -1)) matches.add(properties.adm_nm.split(' ').at(-1));
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}

export function createPermitGeocoder(key, features, fetcher = fetch, limit = 200) {
  const cache = new Map();
  let consecutiveErrors = 0;
  return async address => {
    const parcel = parcelAddress(address);
    if (!parcel || !key) return null;
    if (cache.has(parcel)) return cache.get(parcel);
    if (cache.size >= limit || consecutiveErrors >= 4) return null;
    let dong = null;
    try {
      const query = new URLSearchParams({ query: `광주 동구 ${parcel}`, analyze_type: 'exact' });
      const response = await fetcher(`https://dapi.kakao.com/v2/local/search/address.json?${query}`, {
        headers: { Authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error('주소 검색 오류');
      const { documents } = await response.json();
      const matches = documents.filter(({ address: a, address_name: name }) =>
        a && /^(광주|전남광주)/.test(name) && a.region_2depth_name === '동구' && parcelAddress(name) === parcel);
      if (matches.length === 1) dong = locatePermitDong([Number(matches[0].x), Number(matches[0].y)], features);
      consecutiveErrors = 0;
    } catch {
      consecutiveErrors++;
    }
    cache.set(parcel, dong);
    return dong;
  };
}
