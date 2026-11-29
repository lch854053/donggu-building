import { permitProjectPeriod, projectKinds, projectSummary, projectStage, projectStages, sortProjectsByArea } from './permit-projects.js?v=3';
import { createPermitMap } from './permit-map-ui.js?v=3';

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 4 });
const pageSize = 8;
const dateText = date => date.replaceAll('-', '.');
const kindLabel = kind => kind || '구분 미확인';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function outOfOrder(project) {
  const dates = projectStages.map(({ key }) => project[key]).filter(Boolean);
  return dates.some((date, index) => index > 0 && date < dates[index - 1]);
}

function projectCard(project) {
  const state = projectStage(project);
  const card = element('article', null, 'pp-project');
  const header = element('div', null, 'pp-project-head');
  const details = element('div');
  details.append(element('h4', project.name || project.address || '소재지 미확인'));
  const meta = [project.name && (project.address || '소재지 미확인'), kindLabel(project.kind), project.use,
    project.area ? `연면적 ${number.format(project.area)}㎡` : '연면적 미확인'].filter(Boolean);
  details.append(element('p', meta.join(' · ')));
  header.append(details, element('span', state.badge, `pp-badge pp-${state.key}`));
  const timeline = element('ol', null, 'pp-timeline');
  timeline.setAttribute('aria-label', '건축 인허가 단계');
  let previousDate;
  for (const { key, label } of projectStages) {
    const date = project[key];
    const step = element('li', null, `pp-step pp-${key}`);
    step.classList.toggle('is-confirmed', Boolean(date));
    step.classList.toggle('is-current', state.key === key);
    step.classList.toggle('is-connected', Boolean(previousDate && date && previousDate <= date));
    previousDate = date;
    const dot = element('span', null, 'pp-step-dot');
    dot.setAttribute('aria-hidden', 'true');
    const value = date ? element('time', dateText(date)) : element('span', '미확인');
    if (date) value.dateTime = date;
    step.append(dot, element('strong', label), value);
    timeline.append(step);
  }
  card.append(header, timeline);
  if (outOfOrder(project)) card.append(element('p', '원본의 단계별 날짜 순서를 확인할 필요가 있습니다.', 'pp-date-warning'));
  return card;
}

function projectPopup(rows) {
  const list = element('ul');
  for (const { project } of rows) {
    const state = projectStage(project);
    const label = [project.name, kindLabel(project.kind), state.badge, project.use, project.area && `${number.format(project.area)}㎡`].filter(Boolean).join(' · ');
    list.append(element('li', `${label} (${dateText(project[state.key])})`));
  }
  return list;
}

function renderProjects(el, projects, period) {
  const { cutoff, year, from, yearStart } = period;
  el('status').textContent = `마지막 정상 수집일 ${cutoff} · 건축HUB 건축인허가 기본개요`;
  const kind = el('kind');
  for (const value of projectKinds(projects)) {
    const option = element('option', kindLabel(value));
    option.value = `kind:${value}`;
    kind.append(option);
  }
  const filter = el('filter');
  const sort = el('sort');
  let page = 1, selectedProjects = projects;
  function renderList() {
    const selection = filter.value;
    const filtered = selection ? selectedProjects.filter(project => projectStage(project).key === selection) : selectedProjects;
    const rows = sortProjectsByArea(filtered, sort.value);
    const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
    el('list-count').textContent = `${from} 이후 허가 또는 ${year}년 사용승인 · ${number.format(rows.length)}건`;
    const cards = rows.slice((page - 1) * pageSize, page * pageSize).map(projectCard);
    el('list').replaceChildren(...(cards.length ? cards : [element('div', '해당 조건의 인허가 기록이 없습니다.', 'd-empty')]));
    el('pager').hidden = pageCount <= 1;
    el('prev').disabled = page === 1;
    el('next').disabled = page === pageCount;
    el('page').textContent = `${page} / ${pageCount}`;
  }
  for (const control of [filter, sort]) control.addEventListener('change', () => { page = 1; renderList(); });
  el('prev').addEventListener('click', () => { page--; renderList(); });
  el('next').addEventListener('click', () => { page++; renderList(); });
  const updateMap = createPermitMap({ canvas: el('map'), status: el('map-status'), filters: el('map-filters'),
    colors: projectStages.map(({ color }) => color), renderPopup: projectPopup });
  const mapStages = projectStages.map(({ label }) => [label]);
  function renderKind() {
    selectedProjects = kind.value === 'all' ? projects : projects.filter(project => `kind:${project.kind}` === kind.value);
    const counts = projectSummary(selectedProjects, yearStart);
    el('summary').replaceChildren(...projectStages.map(({ key, metric }) => {
      const card = element('div', null, `pp-metric pp-${key}`);
      const count = element('dd', `${number.format(counts[key])}건`);
      card.append(element('dt', metric), count, element('dd', key === 'approval' ? `${year}년 사용승인 · 허가연도 무관` : `${year - 2}~${year}년 허가 기준`, 'pp-metric-period'));
      return card;
    }));
    page = 1;
    renderList();
    updateMap('projects', selectedProjects.map(project => ({ address: project.address, stage: projectStage(project).label, project })), mapStages);
  }
  kind.addEventListener('change', renderKind);
  renderKind();
  el('results').hidden = false;
}

export async function loadPermitProjects(panel) {
  if (panel.dataset.state === 'loading' || panel.dataset.state === 'ready') return;
  const el = id => panel.querySelector(`#pp-${id}`);
  const status = el('status');
  panel.dataset.state = 'loading';
  status.textContent = '건축사업 자료를 불러오는 중…';
  try {
    const response = await fetch('/permit-projects.json?v=2', { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.version !== 2 || !Array.isArray(data.projects) || !data.projects.every(p => typeof p?.kind === 'string' && projectStage(p))) throw new Error('형식 오류');
    renderProjects(el, data.projects, permitProjectPeriod(data.updatedAt));
    panel.dataset.state = 'ready';
  } catch {
    panel.dataset.state = 'error';
    status.textContent = '건축사업 자료를 불러오지 못했습니다. ';
    const retry = element('button', '다시 불러오기', 'btn');
    retry.type = 'button';
    retry.addEventListener('click', () => loadPermitProjects(panel), { once: true });
    status.append(retry);
  }
}
