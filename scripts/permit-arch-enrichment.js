import { parcelAddress, permitDate } from '../permit-trends.js';

function buildingPermitKey(address, day, kind) {
  const parcel = parcelAddress(String(address || '').trim());
  const date = permitDate(day);
  return parcel && date && kind ? JSON.stringify([parcel, date, kind]) : null;
}

function indexUnique(rows, keyOf) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key) index.set(key, index.has(key) ? null : row);
  }
  return index;
}

// Supplement existing permits only; never create events or copy values to other stages.
export function enrichBuildingPermits(events, localRows, basisRows) {
  const permits = indexUnique(basisRows, r => buildingPermitKey(r.platPlc || r.roadNmPlatPlc, permitDate(r.archPmsDay) || r.pmsDay, String(r.archGbCdNm || '').trim()));
  const local = indexUnique(localRows, r => buildingPermitKey(r.platPlc, r.archPmsDay, r.archGbCdNm));
  let enriched = 0;
  for (const event of events) {
    if (event.stage !== '건축허가') continue;
    const key = buildingPermitKey(event.address, event.day, event.kind);
    const row = local.get(key), basis = permits.get(key);
    if (!row || !basis) continue;
    const fields = [];
    if (!event.use && row.mainPurpsCdNm) { event.use = row.mainPurpsCdNm; fields.push('주용도'); }
    if (!event.area && Number.isFinite(row.totArea) && row.totArea > 0) { event.area = row.totArea; fields.push('연면적'); }
    if (row.archNo) { event.permitNo = row.archNo; fields.push('허가번호'); }
    if (fields.length) { event.odcloudFields = fields; enriched++; }
  }
  return enriched;
}
