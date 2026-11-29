import { permitDate } from './permit-trends.js';

export const dashboardTypes = [
  { key:'permit', label:'건축허가', color:'#3871aa' },
  { key:'start', label:'착공', color:'#916b24' },
  { key:'approval', label:'사용승인', color:'#2a7c68' },
  { key:'demol', label:'철거·멸실', color:'#a84e42' },
  { key:'vacant', label:'빈집 변동', color:'#596d84' },
  { key:'housing', label:'공동주택 변동', color:'#596d84' },
];

const koreaDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'});
export const dashboardKoreaDay = timestamp => koreaDate.format(new Date(timestamp));

function monthFrom(cutoff, offset) {
  const [year, month] = cutoff.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

export const dashboardHistoryStart = cutoff => `${monthFrom(cutoff, -11)}-01`;

export function dashboardWindow(cutoff, days) {
  const from = new Date(`${cutoff}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - days + 1);
  return [from.toISOString().slice(0, 10), cutoff];
}

export function unpackDashboard(data) {
  if (data?.version !== 1 || permitDate(data.cutoff) !== data.cutoff || !Array.isArray(data.rows) ||
      !Array.isArray(data.districts) || !data.sources?.arch || !data.sources?.projects || !data.sources?.demol) {
    throw new Error('도시 변화 자료 형식 오류');
  }
  return {...data, events:data.rows.map(([type, day, district, address, detail, point], id) =>
    ({id, type, day, district, address, detail, point}))};
}

export function dashboardView(data, { district = '', days = 30 } = {}) {
  const [from, through] = dashboardWindow(data.cutoff, days);
  const scoped = data.events.filter(row => !district || row.district === district);
  const events = scoped.filter(row => row.day >= from && row.day <= through);
  const counts = {permit:0, start:0, approval:0, demol:0};
  const byDistrict = new Map();
  for (const row of events) {
    counts[row.type]++;
    const key = row.district || '행정동 미분류';
    byDistrict.set(key, (byDistrict.get(key) || 0) + 1);
  }
  const months = Array.from({length:12}, (_, i) => ({month:monthFrom(through, i - 11), permit:0, approval:0}));
  const byMonth = new Map(months.map(row => [row.month, row]));
  for (const row of scoped) {
    if (row.day > through || (row.type !== 'permit' && row.type !== 'approval')) continue;
    const month = byMonth.get(row.day.slice(0, 7));
    if (month) month[row.type]++;
  }
  return {
    from, through, counts, events, months,
    districts:[...byDistrict].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'ko')),
    earlier:events.length ? [] : scoped.filter(row => row.day < from).slice(0, 4),
  };
}
