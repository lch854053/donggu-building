import { normalizedPnu } from './area-analysis.js';

const purposeCodes = { '01000':'단독주택', '02000':'공동주택', '03000':'제1종 근린생활시설', '04000':'제2종 근린생활시설', '15000':'숙박시설' };
const add = (map, key, value) => {
  if (key) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  }
};

function titlesByParcel(titles) {
  const registry = new Map();
  for (const row of titles) {
    const land = { '0':'1', '1':'2' }[row.platGbCd];
    if (land && /^\d{1,4}$/.test(row.bun) && /^\d{1,4}$/.test(row.ji)) {
      add(registry, normalizedPnu(`${row.sigunguCd}${row.bjdongCd}${land}${String(row.bun).padStart(4,'0')}${String(row.ji).padStart(4,'0')}`), row);
    }
  }
  return registry;
}

export function buildParcelTitles(features, titles) {
  const pnus = new Set(features.map(f => normalizedPnu(f.properties.pnu)).filter(Boolean));
  return Object.fromEntries([...titlesByParcel(titles)].filter(([pnu]) => pnus.has(pnu)).sort(([a],[b]) => a.localeCompare(b)).map(([pnu, rows]) => [pnu, rows.map(r => {
    const floors = Number(r.grndFlrCnt);
    return [Number.isInteger(floors) && floors > 0 ? floors : null, String(r.strctCdNm || '').trim() || null];
  })]));
}

export function selectParcelTitles(rows, parcels) {
  const pnus = new Set(rows.map(r => normalizedPnu(r.feature.properties.pnu)).filter(Boolean));
  const matches = [...pnus].filter(pnu => Object.hasOwn(parcels, pnu));
  return { total:pnus.size, matched:matches.length, rows:matches.flatMap(pnu => parcels[pnu]) };
}

// Distinguish a verified parcel from a reliably attributable outline. A PNU alone is not a building ID.
export function buildRegistrySupplement(features, titles) {
  const year = r => /^\d{8}$/.test(r.useAprDay) ? Number(r.useAprDay.slice(0,4)) : null;
  const purpose = r => purposeCodes[r.mainPurpsCd];
  const knownPurpose = p => Object.values(purposeCodes).includes(p);
  const outlines = new Map(), registry = titlesByParcel(titles), output = new Map();
  for (const feature of features) add(outlines, normalizedPnu(feature.properties.pnu), feature);
  for (const [pnu, group] of outlines) {
    const candidates = registry.get(pnu) || [];
    for (const f of group) {
      const p = f.properties;
      if (p.floors && p.structure) continue;
      if (!p.year || !knownPurpose(p.purpose)) continue;
      // Missing or coarse values cannot eliminate a competing record in either direction.
      const possible = candidates.filter(r => (!year(r) || year(r) === p.year) && (!purpose(r) || purpose(r) === p.purpose));
      if (possible.length !== 1) continue;
      const r = possible[0];
      if (String(r.mainAtchGbCd) !== '0' || year(r) !== p.year || purpose(r) !== p.purpose) continue;
      if (group.some(other => other !== f && (!other.properties.year || other.properties.year === p.year) &&
        (!knownPurpose(other.properties.purpose) || other.properties.purpose === p.purpose))) continue;
      const floors = Number(r.grndFlrCnt), structure = String(r.strctCdNm || '').trim();
      // A conflicting known attribute is a reason not to attach any field.
      if ((p.floors && floors > 0 && p.floors !== floors) || (p.structure && structure && p.structure !== structure)) continue;
      const values = {};
      if (!p.floors && Number.isInteger(floors) && floors > 0) values.floors = floors;
      if (!p.structure && structure) values.structure = structure;
      if (Object.keys(values).length) output.set(String(f.id), values);
    }
  }
  return Object.fromEntries([...output].sort(([a],[b])=>a.localeCompare(b)));
}
