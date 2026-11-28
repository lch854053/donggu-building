import { housingRegisterId, permitDate } from '../permit-trends.js';

function exactKey(row) {
  const id = housingRegisterId(row.mgmHsrgstPk);
  const { sigunguCd, bjdongCd, platGbCd, bun, ji } = row;
  if (!id || !/^\d{5}$/.test(sigunguCd) || !/^\d{5}$/.test(bjdongCd) || !/^[01]$/.test(platGbCd) ||
      !/^\d{1,4}$/.test(bun) || Number(bun) === 0 || !/^\d{1,4}$/.test(ji)) return null;
  return [sigunguCd, bjdongCd, platGbCd, String(bun).padStart(4, '0'), String(ji).padStart(4, '0'), id].join(':');
}

function describe(row) {
  const kind = row.actGbCdNm?.trim();
  if (!kind) return '';
  const target = row.fcNm?.trim() || row.mainPurpsCdNm?.trim();
  const parts = [target, kind].filter(Boolean);
  const before = row.actBefPurpsCdNm?.trim(), after = row.actAftPurpsCdNm?.trim();
  if (before && after && before !== after) parts.push(`${before} → ${after}`);
  const from = Number(row.actBefArea), to = Number(row.actAftArea);
  if ([from, to].every(n => Number.isFinite(n) && n > 0) && from !== to) parts.push(`${from} → ${to}㎡`);
  return parts.join(' · ');
}

function byRegister(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = exactKey(row);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

// Invoke per legal dong. Addresses, creation dates, and rnum do not identify an event.
export function linkHousingActions(basis, actions) {
  const baseIndex = byRegister(basis), actionIndex = byRegister(actions);
  const linked = new Map(), references = [];
  for (const row of actions) {
    const detail = describe(row);
    if (!detail) continue;
    const key = exactKey(row), candidates = baseIndex.get(key);
    if (candidates?.length === 1 && actionIndex.get(key)?.length === 1) {
      linked.set(candidates[0], detail);
    } else {
      references.push({ address: row.platPlc || '', createdDay: permitDate(row.crtnDay), detail });
    }
  }
  return { linked, references };
}
