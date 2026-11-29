import { collectPermitDong, housingRegisterId, permitDate, permitEvents } from './permit-trends.js';

function parcelKey(row) {
  const { sigunguCd, bjdongCd, platGbCd, bun, ji } = row;
  if (!/^\d{5}$/.test(sigunguCd) || !/^\d{5}$/.test(bjdongCd) || !/^[01]$/.test(platGbCd) ||
      !/^\d{1,4}$/.test(bun) || Number(bun) === 0 || !/^\d{1,4}$/.test(ji)) return null;
  return [String(sigunguCd) === '29110' ? '12210' : sigunguCd, bjdongCd, platGbCd, String(bun).padStart(4, '0'), String(ji).padStart(4, '0')].join(':');
}

function exactKey(row) {
  const id = housingRegisterId(row.mgmHsrgstPk), parcel = parcelKey(row);
  return id && parcel ? `${parcel}:${id}` : null;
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
    if (candidates?.length === 1 && actionIndex.get(key)?.length === 1 && ['apprvDay', 'stcnsDay', 'useInsptDay'].some(field => permitDate(candidates[0][field]))) {
      linked.set(candidates[0], detail);
    } else {
      references.push({ address: row.platPlc || '', createdDay: permitDate(row.crtnDay), detail });
    }
  }
  return { linked, references };
}

export function housingReferenceText(ref) {
  return `${ref.detail}${ref.createdDay ? ` (원본 생성일 ${ref.createdDay})` : ''}`;
}

export async function loadHousingPermitHistory(params, fetchPage, end, completed) {
  const query = { ...params, platGbCd: params.platGbCd || '0', ji: params.ji || '0000' };
  const key = parcelKey(query);
  if (!key) throw new Error('조회할 필지를 확인할 수 없습니다.');
  // Optional per-panel cache: retry failed sources without dropping data already shown.
  async function collect(op) {
    const cacheKey = `${key}:${op}`;
    if (completed?.has(cacheKey)) return completed.get(cacheKey);
    const rows = await collectPermitDong(page => fetchPage(op, query, page), 20);
    completed?.set(cacheKey, rows);
    return rows;
  }
  const [bases, acts] = await Promise.allSettled([collect('getHpBasisOulnInfo'), collect('getHpActOulnInfo')]);
  const onlyParcel = result => (result.value || []).filter(row => parcelKey(row) === key);
  const basis = onlyParcel(bases), actions = onlyParcel(acts);
  const { linked, references } = linkHousingActions(basis, actions);
  const events = permitEvents('housing', basis.map(row => ({ row, bjd: query.bjdongCd, actionDetail: linked.get(row) })), {}, '1900-01-01', end);
  return { events, references, basisUnavailable: bases.status === 'rejected', actionsUnavailable: acts.status === 'rejected' };
}
