export function parcelAddress(address) {
  const m = String(address).match(/(?:^|\s)동구\s+(\S+동)\s+(산\s*)?(\d+)(?:-(\d+))?(?:\s*번지)?$/);
  return m && `${m[1]} ${m[2] ? '산' : ''}${Number(m[3])}${Number(m[4]) ? `-${Number(m[4])}` : ''}`;
}

export function groupPermitParcels(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = parcelAddress(row.address) || Symbol();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()];
}

export const sources = {
  arch: { label: '건축인허가', endpoint: 'archpms', op: 'getApBasisOulnInfo', stages: [['건축허가', 'archPmsDay', 'pmsDay'], ['착공', 'realStcnsDay', 'stcnsDay'], ['사용승인', 'useAprDay']] },
  housing: { label: '주택인허가', endpoint: 'hspms', op: 'getHpBasisOulnInfo', stages: [['승인 기록', 'apprvDay'], ['착공 기록', 'stcnsDay'], ['사용검사 기록', 'useInsptDay']] },
  demol: { label: '철거·멸실 관리대장', endpoint: 'archpms', op: 'getApDemolExtngMgmRgstInfo', stages: [['철거 종료', 'demolEndDay'], ['멸실', 'demolExtngDay']] },
};

// Translate the old publication labels at read time; archived bytes and counts stay intact.
const legacyHousingStages = new Map([['사업계획 승인', '승인 기록'], ['착공', '착공 기록'], ['사용검사', '사용검사 기록']]);
export function housingPublication(data) {
  return { ...data, events: data.events.map(row => legacyHousingStages.has(row.stage)
    ? { ...row, stage: legacyHousingStages.get(row.stage) } : row) };
}

export function housingRegisterId(value) {
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
  const id = String(value).trim();
  // In particular, never join an already rounded Number or scientific notation from a proxy.
  return /^\d+(?:-\d+)*$/.test(id) && /[1-9]/.test(id) ? id : null;
}

export function filterPermitPublication(data, start, end) {
  if (data?.version !== 1 || !Number.isFinite(Date.parse(data.updatedAt)) || !Array.isArray(data.events)) {
    throw new Error('인허가 자료 형식 오류');
  }
  return data.events.filter(row => row.day >= start && row.day <= end);
}

export function permitTrendMonths(events, stages) {
  const labels = new Set(stages.map(([stage]) => stage));
  // The run date is not the upstream coverage date. Use records before the dong filter.
  return [...new Set(events.filter(row => labels.has(row.stage)).map(row => Number(row.day.slice(5, 7))))].sort((a, b) => a - b);
}

export function permitDate(raw) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(String(raw ?? '').trim());
  if (!m || Number(m[1]) < 1900) return '';
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day ? day : '';
}

export function permitEvents(source, records, mapping, start, end) {
  const events = new Map();
  for (const { row, bjd, actionDetail } of records) {
    const address = String(row.platPlc || row.roadNmPlatPlc || '').trim();
    const parcel = [row.bun, row.ji].map(v => /^\d{1,4}$/.test(String(v ?? '')) ? String(v).padStart(4, '0') : '');
    const dong = String(row.platGbCd) === '0' && parcel.every(Boolean)
      ? mapping.jibun2hdong?.[bjd + parcel.join('')] || '미분류' : '미분류';
    const kind = String(row.archGbCdNm || row.demolExtngGbCdNm || '').trim();
    const id = source === 'housing' ? housingRegisterId(row.mgmHsrgstPk) : row.mgmPmsrgstPk;
    // Count the housing basis rows, not joined action rows. Repeated/ambiguous IDs may have different content.
    const identity = source !== 'housing' && id && (typeof id === 'string' || Number.isSafeInteger(id)) ? id : JSON.stringify(row);
    for (const [stage, ...fields] of sources[source].stages) {
      const day = fields.map(key => permitDate(row[key])).find(Boolean);
      if (!day || day < start || day > end) continue;
      const key = JSON.stringify([identity, bjd, row.platGbCd, parcel, address, kind, stage, day]);
      const area = Number(row.totArea);
      events.set(key, { day, dong, address, stage, kind, ...(source === 'housing' && id && { registerId: id }),
        ...(source === 'housing' && actionDetail && { actionDetail }), ...(source !== 'demol' && {
        use: String(row.mainPurpsCdNm || '').trim() || (source === 'housing' ? String(row.purpsCdNm || '').trim() : ''),
        ...(Number.isFinite(area) && area > 0 && { area }),
      }) });
    }
  }
  return [...events.values()].sort((a, b) => b.day.localeCompare(a.day) || a.address.localeCompare(b.address, 'ko'));
}

export async function collectPermitDong(fetchPage, limit = 100) {
  const rows = [];
  let expected;
  for (let page = 1; page <= limit; page++) {
    const { items, totalCount } = await fetchPage(page);
    const total = Number(totalCount);
    if (totalCount == null || totalCount === '' || !Number.isSafeInteger(total) || total < 0 || !Array.isArray(items) || (expected != null && total !== expected)) break;
    expected = total;
    if ((!items.length && rows.length < total) || rows.length + items.length > total) break;
    rows.push(...items);
    if (rows.length === total) return rows;
  }
  throw new Error('동별 인허가 조회 미완료');
}

// Give the upstream time to recover after the initial parallel scan.
// Revisit only transient failures, one district at a time.
export async function retryPermitDongs(failures, collect, onRetry = () => {}) {
  const remaining = [];
  for (const { bjd, retryable } of failures) {
    if (!retryable) {
      remaining.push(bjd);
      continue;
    }
    onRetry(bjd);
    try { await collect(bjd); }
    catch { remaining.push(bjd); }
  }
  return remaining;
}
