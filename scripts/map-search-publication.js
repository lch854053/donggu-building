import {parcelDong, parcelKey, titleParcel} from '../map-search-data.js';

const clean = value => String(value ?? '').trim();
const positive = (value, integer = false) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && (!integer || Number.isInteger(n)) ? n : null;
};

export function mapSearchParcelLocations(keys, footprints, mapping) {
  const counts = new Map();
  for (const parcel of keys) {
    if (parcel) counts.set(parcel, (counts.get(parcel) || 0) + 1);
  }
  const legalDongs = new Map();
  for (const [dong, legalCodes] of Object.entries(mapping.hdong2bjd)) {
    for (const code of legalCodes) {
      if (!legalDongs.has(code)) legalDongs.set(code, new Set());
      legalDongs.get(code).add(dong);
    }
  }
  const parcels = {}, shapes = new Map();
  for (const {pnu, id, cell, point, dong} of footprints) {
    const key = parcelKey(pnu);
    if (!key || !point || !counts.has(key)) continue;
    if (!shapes.has(key)) shapes.set(key, []);
    shapes.get(key).push({id, cell, point, dong});
  }
  const dongs = new Map([...counts.keys()].map(key => [key, parcelDong(key, mapping)]));
  for (const [key, candidates] of shapes) {
    const expectedDong = dongs.get(key);
    const allowed = legalDongs.get(key.slice(0, 5));
    // A footprint's PNU can be wrong. Verify where it actually falls before publishing its location.
    const valid = candidates.filter(({dong}) => allowed?.has(dong) && (!expectedDong || dong === expectedDong));
    const spatialDongs = new Set(valid.map(({dong}) => dong));
    dongs.set(key, expectedDong || (spatialDongs.size === 1 ? valid[0].dong : ''));
    // Don't guess a point if the remaining candidates span more than one possible district.
    if (spatialDongs.size !== 1) continue;
    const first = valid[0];
    const point = first.point.map(n => Number(n.toFixed(6)));
    parcels[key] = counts.get(key) === 1 && candidates.length === 1 && first.id ? [point, first.cell, first.id] : [point];
  }
  return {parcels, dongs};
}

export function mapSearchPublication({titles, footprints, mapping, sourceDate, footprintDate}) {
  const keys = titles.map(titleParcel);
  const {parcels, dongs} = mapSearchParcelLocations(keys, footprints, mapping);
  return {version: 1, sourceDate, footprintDate, parcels, rows: titles.map((row, i) => {
    const parcel = keys[i];
    return [String(row.mgmBldrgstPk), parcel, dongs.get(parcel) || '', clean(row.newPlatPlc || row.platPlc),
      clean(row.bldNm), clean(row.dongNm), clean(row.mainPurpsCdNm), clean(row.strctCdNm), clean(row.useAprDay),
      positive(row.grndFlrCnt, true), positive(row.ugrndFlrCnt, true), positive(row.totArea)];
  })};
}
