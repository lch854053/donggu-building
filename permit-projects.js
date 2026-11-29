import { permitDate } from './permit-trends.js';

export const projectStages = [
  { key: 'permit', label: '건축허가', badge: '착공 미확인', metric: '허가 후 착공 미확인', color: '#966415' },
  { key: 'start', label: '착공', badge: '착공 확인', metric: '착공 후 사용승인 미확인', color: '#2864a7' },
  { key: 'approval', label: '사용승인', badge: '사용승인 확인', metric: '올해 사용승인', color: '#257556' },
];

export function permitProjectPeriod(updatedAt) {
  if (!Number.isFinite(Date.parse(updatedAt))) throw new Error('건축사업 수집일 형식 오류');
  const cutoff = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(updatedAt));
  const year = Number(cutoff.slice(0, 4));
  return { cutoff, year, from: `${year - 2}-01-01`, yearStart: `${year}-01-01` };
}

export function projectStage(project) {
  return projectStages.findLast(({ key }) => project[key]);
}

export function projectKinds(projects) {
  return [...new Set(projects.map(project => project.kind))].sort((a, b) =>
    a && b ? a.localeCompare(b, 'ko') : Number(Boolean(b)) - Number(Boolean(a)));
}

export function sortProjectsByArea(projects, order) {
  if (order !== 'area-asc' && order !== 'area-desc') return projects;
  const direction = order === 'area-asc' ? 1 : -1;
  const hasArea = ({ area }) => Number.isFinite(area) && area > 0;
  return [...projects].sort((a, b) => {
    // Missing areas go last in both directions. Stable sort preserves the recent order on ties.
    const aKnown = hasArea(a), bKnown = hasArea(b);
    return aKnown && bKnown ? direction * (a.area - b.area) : Number(bKnown) - Number(aKnown);
  });
}

export function projectSummary(projects, yearStart) {
  const counts = { permit: 0, start: 0, approval: 0 };
  for (const project of projects) {
    if (project.approval) {
      if (project.approval >= yearStart) counts.approval++;
    } else if (project.start) counts.start++;
    else if (project.permit) counts.permit++;
  }
  return counts;
}

// Keep the three milestones from the same original row. Never join on an address,
// dates or a potentially rounded numeric identifier, or promote a scheduled start.
export function permitProjectPublication(records, updatedAt) {
  const { cutoff, from, yearStart } = permitProjectPeriod(updatedAt);
  const clean = value => String(value ?? '').trim();
  const throughCutoff = value => {
    const date = permitDate(value);
    return date <= cutoff ? date : '';
  };
  const projects = [];
  for (const { row } of records) {
    const permit = throughCutoff(permitDate(row.archPmsDay) || row.pmsDay);
    const start = throughCutoff(row.realStcnsDay);
    const approval = throughCutoff(row.useAprDay);
    if (permit < from && approval < yearStart) continue;
    const address = clean(row.platPlc) || clean(row.roadNmPlatPlc);
    const kind = clean(row.archGbCdNm);
    const name = clean(row.bldNm);
    const use = clean(row.mainPurpsCdNm);
    const area = Number(row.totArea);
    projects.push({ address, kind, permit, start, approval, ...(name && { name }), ...(use && { use }),
      ...(Number.isFinite(area) && area > 0 && { area }) });
  }
  const latest = p => [p.permit, p.start, p.approval].sort().at(-1);
  projects.sort((a, b) => latest(b).localeCompare(latest(a)) || a.address.localeCompare(b.address, 'ko'));
  return { version: 2, updatedAt, projects };
}
