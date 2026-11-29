import {permitDate} from '../permit-trends.js';

const rounded = n => Number(n.toFixed(4));
const positive = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const koreaDay = timestamp => new Date(Date.parse(timestamp) + 9 * 3600_000).toISOString().slice(0, 10);

export function aggregatePermitAreas({updatedAt, events}, names) {
  if (!Number.isFinite(Date.parse(updatedAt)) || !events?.length) throw new Error('건축 인허가 원본 오류');
  const end = koreaDay(updatedAt);
  const anniversary = `${Number(end.slice(0, 4)) - 5}${end.slice(4)}`;
  const previous = new Date(`${permitDate(anniversary) || anniversary.replace(/-29$/, '-28')}T00:00:00Z`);
  const start = new Date(+previous + 86400_000).toISOString().slice(0, 10);
  const rows = Object.fromEntries(names.map(name => [name, {area: 0, count: 0, missingArea: 0}]));
  const unclassified = {area: 0, count: 0, missingArea: 0};
  for (const {day, stage, dong, area} of events) {
    if (stage !== '건축허가' || day < start || day > end || !permitDate(day)) continue;
    const row = Object.hasOwn(rows, dong) ? rows[dong] : unclassified;
    row.count++;
    if (positive(area)) row.area += Number(area);
    else row.missingArea++;
  }
  for (const row of [...Object.values(rows), unclassified]) row.area = rounded(row.area);
  return {version: 2, updatedAt, period: [start, end], unclassified, rows};
}

function titleParcel({bjdongCd, platGbCd, bun, ji}) {
  if (!/^(0|1)$/.test(platGbCd) || !/^\d{1,4}$/.test(bun) || Number(bun) === 0 || !/^\d{1,4}$/.test(ji)) return null;
  return `${bjdongCd}${String(platGbCd) === '0' ? '1' : '2'}${String(bun).padStart(4, '0')}${String(ji).padStart(4, '0')}`;
}

export function aggregateTitleAreas(titles, mapping, parcelDongs) {
  const empty = () => ({area: 0, residentialArea: 0, unknownUseArea: 0, count: 0, missingArea: 0});
  const legalDongs = new Map();
  const rows = Object.fromEntries(Object.entries(mapping.hdong2bjd).map(([name, codes]) => {
    for (const bjd of codes) legalDongs.set(bjd, [...(legalDongs.get(bjd) || []), name]);
    return [name, empty()];
  }));
  const unclassified = empty(), seen = new Set();
  for (const row of titles) {
    if (!['2', '3'].includes(String(row.regstrKindCd))) throw new Error('일반건축물대장·표제부만 집계할 수 있습니다.');
    const id = row.mgmBldrgstPk;
    if (!legalDongs.has(row.bjdongCd) || !(typeof id === 'string' || Number.isSafeInteger(id)) || !/^\d+(?:-\d+)*$/.test(id) || seen.has(String(id))) {
      throw new Error('표제부의 법정동 또는 관리번호가 잘못되었거나 중복됩니다.');
    }
    seen.add(String(id));
    const parcel = titleParcel(row);
    const exact = parcel?.[5] === '1' ? mapping.jibun2hdong[parcel.slice(0, 5) + parcel.slice(6)] : '';
    const spatial = parcelDongs.get(parcel);
    const legal = legalDongs.get(row.bjdongCd);
    const name = exact || (spatial?.size === 1 ? [...spatial][0] : '') || (legal.length === 1 ? legal[0] : '');
    const target = Object.hasOwn(rows, name) ? rows[name] : unclassified;
    target.count++;
    const area = positive(row.totArea);
    if (!area) { target.missingArea++; continue; }
    target.area += area;
    const use = String(row.mainPurpsCd ?? '').trim();
    if (!use || use === '0' || use === '00000') target.unknownUseArea += area;
    else if (use === '01000' || use === '02000') target.residentialArea += area;
  }
  for (const row of [...Object.values(rows), unclassified]) {
    for (const key of ['area', 'residentialArea', 'unknownUseArea']) row[key] = rounded(row[key]);
  }
  return {unclassified, rows};
}
