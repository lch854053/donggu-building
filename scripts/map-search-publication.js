import {parcelDong, parcelKey, titleParcel} from '../map-search-data.js';

const clean = value => String(value ?? '').trim();
const positive = (value, integer = false) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && (!integer || Number.isInteger(n)) ? n : null;
};

export function mapSearchPublication({titles, footprints, mapping, sourceDate, footprintDate}) {
  const counts = new Map();
  for (const row of titles) {
    const parcel = titleParcel(row);
    if (parcel) counts.set(parcel, (counts.get(parcel) || 0) + 1);
  }
  const parcels = {}, shapes = new Map();
  for (const {pnu, id, cell, point, dong} of footprints) {
    const key = parcelKey(pnu);
    if (!key || !point || !counts.has(key)) continue;
    if (!shapes.has(key)) shapes.set(key, []);
    shapes.get(key).push({id, cell, point, dong});
  }
  const dongs = new Map();
  for (const [key, candidates] of shapes) {
    const first = candidates[0];
    const point = first.point.map(n => Number(n.toFixed(6)));
    parcels[key] = counts.get(key) === 1 && candidates.length === 1 && first.id ? [point, first.cell, first.id] : [point];
    dongs.set(key, candidates.map(row => row.dong));
  }
  return {version: 1, sourceDate, footprintDate, parcels, rows: titles.map(row => {
    const parcel = titleParcel(row);
    return [String(row.mgmBldrgstPk), parcel, parcelDong(parcel, mapping, dongs.get(parcel)), clean(row.newPlatPlc || row.platPlc),
      clean(row.bldNm), clean(row.dongNm), clean(row.mainPurpsCdNm), clean(row.strctCdNm), clean(row.useAprDay),
      positive(row.grndFlrCnt, true), positive(row.ugrndFlrCnt, true), positive(row.totArea)];
  })};
}
