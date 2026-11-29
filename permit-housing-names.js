import { permitMapParcel } from './permit-map-data.js';

const catalogs = ['/aptlist_donggu.json', '/aptlist_extra_donggu.json', '/aptlist_odcloud_donggu.json'];

export function housingNameIndex(neighborhoods, lists) {
  const index = new Map();
  for (const list of lists) {
    const names = new Map();
    for (const row of list) {
      const pnu = /^(?:29110|12210)(\d{5})([12])(\d{4})(\d{4})$/.exec(row?.pnu);
      const district = pnu && neighborhoods[pnu[1]]?.name;
      const name = [row?.bass?.kaptName, row?.kaptName, row?.complexNm]
        .map(value => typeof value === 'string' ? value.trim() : '').find(value => value && value !== '-');
      if (!district || !name || (row.kind || row.bass?.codeAptNm) === '오피스텔') continue;
      const parcel = permitMapParcel(`동구 ${district} ${pnu[2] === '2' ? '산' : ''}${pnu[3]}-${pnu[4]}`);
      if (!parcel) continue;
      if (!names.has(parcel)) names.set(parcel, name);
      else if (names.get(parcel) !== name) names.set(parcel, '');
    }
    // K-apt names come first, as in 공동주택 관리. Do not fall back when a tier is ambiguous.
    for (const [parcel, name] of names) if (!index.has(parcel)) index.set(parcel, name);
  }
  return index;
}

export async function loadHousingNames(fetcher = fetch) {
  const read = async path => {
    const response = await fetcher(path, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('공동주택 목록 조회 실패');
    return response.json();
  };
  const [districts, ...sources] = await Promise.allSettled([read('/bjd_bounds.json'), ...catalogs.map(read)]);
  if (districts.status !== 'fulfilled' || !districts.value) return new Map();
  // If a higher priority source is unavailable, do not substitute a less authoritative name.
  const lists = [];
  for (const source of sources) {
    if (source.status !== 'fulfilled' || !Array.isArray(source.value)) break;
    lists.push(source.value);
  }
  return housingNameIndex(districts.value, lists);
}

export function housingParcelLabel(parcel, name) {
  const address = parcel.replace(/(\d)$/, '$1번지');
  return name ? `${address} (${name})` : address;
}
