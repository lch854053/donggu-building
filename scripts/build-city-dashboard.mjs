import { readFile, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { dashboardHistoryStart, dashboardKoreaDay, dashboardWindow } from '../dashboard-data.js';
import { permitMapParcel } from '../permit-map-data.js';
import { housingPublication, permitDate } from '../permit-trends.js';
import { locatePermitDong } from './permit-spatial.js';

export function dashboardPublication({ arch, projects, housing, boundaries, points }) {
  const districtNames = boundaries.map(row => row.properties.adm_nm.split(' ').at(-1));
  const districts = [...new Set(districtNames)].sort((a,b) => a.localeCompare(b, 'ko'));
  const collections = {arch, projects, housing};
  if (!districts.length || arch.version !== 1 || housing.version !== 1 || projects.version !== 2 ||
      !arch.events?.length || !projects.projects?.length || !housing.events?.length || !points) throw new Error('대시보드 원천 자료 누락');
  const sources = Object.fromEntries(Object.entries(collections).map(([key, source]) => [key, {collected:dashboardKoreaDay(source.updatedAt), latest:''}]));
  const cutoff = Object.values(sources).map(item => item.collected).sort().at(-1);
  const linked = new Map();
  function locate(point) {
    if (!point) return '';
    const key = point.join(',');
    if (!linked.has(key)) linked.set(key, locatePermitDong(point, boundaries) || '');
    return linked.get(key);
  }
  const rows = [];
  function add(source, type, day, row, detail) {
    if (!day || permitDate(day) !== day || day > sources[source].collected) return;
    if (day > sources[source].latest) sources[source].latest = day;
    // Determine the actual archive window after we know the newest published chart month.
    const parcel = permitMapParcel(row.address);
    const point = (row.dongMatch === 'cadastre-boundary' && row.dongPoint) || (parcel && points[parcel]);
    const spatial = locate(point);
    const published = districts.includes(row.dong) ? row.dong : '';
    const district = published || spatial;
    rows.push([type, day, district, row.address, detail, spatial && (!published || spatial === published) ? point : null]);
  }
  for (const row of arch.events) {
    if (row.stage === '건축허가') add('arch','permit',row.day,row,row.kind);
    if (row.stage === '사용승인') add('arch','approval',row.day,row,row.kind);
  }
  // Only the original project's actual start; permit trend data can contain scheduled starts.
  for (const row of projects.projects) add('projects','start',row.start,row,row.kind);
  const housingStages = new Map([['승인 기록','housingPermit'],['착공 기록','housingStart'],['사용검사 기록','housingInspection']]);
  for (const row of housingPublication(housing).events) {
    const type = housingStages.get(row.stage);
    if (type) add('housing',type,row.day,row,row.actionDetail || row.kind);
  }
  const from = [dashboardHistoryStart(sources.arch.latest || cutoff), dashboardWindow(cutoff, 12)[0]].sort()[0];
  const recent = rows.filter(row => row[1] >= from).sort((a,b) => b[1].localeCompare(a[1]) || a[0].localeCompare(b[0]) || a[3].localeCompare(b[3], 'ko'));
  return {version:2, cutoff, districts, sources, rows:recent};
}

async function build() {
  const file = path => new URL(`../${path}`, import.meta.url);
  const files = ['permit-trends-arch.json','permit-projects.json','permit-trends-housing.json','data/permit-admin-boundaries.geojson','data/permit-map-points.json'];
  const [arch, projects, housing, {features:boundaries}, {points}] = await Promise.all(files.map(async path => JSON.parse(await readFile(file(path), 'utf8'))));
  const {rows, ...meta} = dashboardPublication({arch, projects, housing, boundaries, points});
  const temporary = file('data/city-dashboard.json.tmp');
  await writeFile(temporary, `${JSON.stringify(meta).slice(0,-1)},\n"rows":[\n${rows.map(row => JSON.stringify(row)).join(',\n')}\n]}\n`);
  await rename(temporary, file('data/city-dashboard.json'));
  console.log(`대시보드 ${meta.cutoff} 기준: ${rows.length}건`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await build();
