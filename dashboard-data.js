import { permitDate } from './permit-trends.js';

export const dashboardTypes = [
  { key:'permit', label:'건축허가', short:'건축허가', color:'#1d5e8c', group:'arch' },
  { key:'start', label:'건축 착공', short:'착공', color:'#91671c', group:'arch' },
  { key:'approval', label:'사용승인', short:'사용승인', color:'#2f7d5b', group:'arch' },
  { key:'housingPermit', label:'주택 인허가 승인', short:'승인', color:'#6e518e', group:'housing' },
  { key:'housingStart', label:'주택 인허가 착공', short:'착공', color:'#9d513c', group:'housing' },
  { key:'housingInspection', label:'주택 인허가 사용검사', short:'사용검사', color:'#316d74', group:'housing' },
];
export const dashboardChartTypes = ['permit','approval'];
const recentPageSize = 5;

export function dashboardRecentLists({events, earlier}) {
  const isEarlier = !events.length && earlier.length > 0;
  const rows = isEarlier ? earlier : events;
  return {isEarlier, initial:rows.slice(0, recentPageSize), extra:rows.slice(recentPageSize, 2 * recentPageSize)};
}

const koreaDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'});
export const dashboardKoreaDay = timestamp => koreaDate.format(new Date(timestamp));

function monthFrom(cutoff, offset) {
  const [year, month] = cutoff.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

export const dashboardHistoryStart = cutoff => `${monthFrom(cutoff, -11)}-01`;

export function dashboardWindow(cutoff, months) {
  const [year, month] = monthFrom(cutoff, -months).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(lastDay, Number(cutoff.slice(8)));
  // Include the cutoff day but not the anniversary at the far edge of the window.
  const from = new Date(Date.UTC(year, month - 1, day + 1));
  return [from.toISOString().slice(0, 10), cutoff];
}

export function unpackDashboard(data) {
  if (data?.version !== 2 || permitDate(data.cutoff) !== data.cutoff || !Array.isArray(data.rows) ||
      !Array.isArray(data.districts) || !data.sources?.arch || !data.sources?.projects || !data.sources?.housing) {
    throw new Error('도시 변화 자료 형식 오류');
  }
  return {...data, events:data.rows.map(([type, day, district, address, detail, point], id) =>
    ({id, type, day, district, address, detail, point}))};
}

export function dashboardView(data, { district = '', months:period = 3 } = {}) {
  const [from, through] = dashboardWindow(data.cutoff, period);
  const scoped = data.events.filter(row => !district || row.district === district);
  const events = scoped.filter(row => row.day >= from && row.day <= through);
  const counts = Object.fromEntries(dashboardTypes.map(({key}) => [key,0]));
  const byDistrict = new Map();
  for (const row of events) {
    counts[row.type]++;
    const key = row.district || '행정동 미분류';
    byDistrict.set(key, (byDistrict.get(key) || 0) + 1);
  }
  // End at the last month observed district-wide for the chart's series, not the collection month.
  const chartThrough = data.sources.arch.latest;
  const months = chartThrough ? Array.from({length:12}, (_, i) => ({month:monthFrom(chartThrough, i - 11), permit:0, approval:0})) : [];
  const byMonth = new Map(months.map(row => [row.month, row]));
  for (const row of scoped) {
    if (row.day > chartThrough || !dashboardChartTypes.includes(row.type)) continue;
    const month = byMonth.get(row.day.slice(0, 7));
    if (month) month[row.type]++;
  }
  return {
    from, through, counts, events, months,
    districts:[...byDistrict].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'ko')),
    earlier:events.length ? [] : scoped.filter(row => row.day < from).slice(0, 2 * recentPageSize),
  };
}
