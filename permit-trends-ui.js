import { sources, filterPermitPublication, groupPermitParcels, parcelAddress, housingPublication, permitTrendMonths } from './permit-trends.js?v=11';
import { housingReferenceText } from './permit-housing-actions.js?v=1';
import { createPermitMap } from './permit-map-ui.js?v=2';
import { permitMapParcel } from './permit-map-data.js';
import { housingParcelLabel, loadHousingNames } from './permit-housing-names.js';

const el = id => document.getElementById(`pt-${id}`);
const status = el('status');
const form = el('form');
const archIntro = el('intro').textContent;
const housingIntro = '기존 단지의 시설 변경도 포함합니다. 건수는 주택인허가 대장에 기재된 승인·착공·사용검사 날짜를 센 값으로, 신규 사업 수가 아닙니다. 괄호 안은 같은 지번의 공동주택 관리 자료에 등록된 단지명입니다.';
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
const yearNow = Number(today.slice(0, 4));
const pageSize = 50;
let rows = [], groups = [], page = 1, report;
let sourceKey = 'arch', request, publication;
let parcelReferences = new Map();
let housingNames = new Map();
const sourceTabs = document.querySelectorAll('#tab-permits [data-permit-source]');
const projectPanel = document.getElementById('pp-panel');
const updateMap = createPermitMap({ canvas: el('map'), status: el('map-status'), filters: el('map-filters') });

function setFormDisabled(disabled) {
  for (const control of form.elements) control.disabled = disabled;
}

for (const tab of sourceTabs) {
  tab.addEventListener('click', () => {
    const key = tab.dataset.permitSource;
    if (key === sourceKey) return;
    sourceKey = key;
    request?.abort();
    request = undefined;
    setFormDisabled(false);
    for (const button of sourceTabs) {
      button.classList.toggle('active', button === tab);
      button.setAttribute('aria-pressed', String(button === tab));
    }
    const showProjects = key === 'projects';
    el('panel').hidden = showProjects;
    projectPanel.hidden = !showProjects;
    if (!showProjects) {
      el('results').hidden = true;
      publication = undefined;
    }
    openPermitView();
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function actionText(row) {
  return row.actionDetail || (publication.unlinkedActions ? '행위 미확인' : '행위개요 수집 전');
}

function referenceRow(refs) {
  const tr = element('tr');
  const cell = element('td', '날짜 연결 미확인 · 전체 기간');
  cell.colSpan = 3;
  cell.className = 'permit-action-note';
  const list = element('ul');
  for (const ref of refs) list.append(element('li', housingReferenceText(ref)));
  cell.append(list);
  tr.append(element('td', '—'), element('td', '참고 행위'), cell);
  return tr;
}

function renderPage() {
  const last = Math.max(1, Math.ceil(groups.length / pageSize));
  const visible = groups.slice((page - 1) * pageSize, page * pageSize);
  el('page').textContent = `${page} / ${last}`;
  el('prev').disabled = page <= 1;
  el('next').disabled = page >= last;
  el('pager').hidden = last === 1;
  el('body').replaceChildren(...visible.flatMap(group => {
    const refs = parcelReferences.get(parcelAddress(group[0].address));
    const records = group.map(row => {
      const tr = element('tr');
      const kind = element('td', (sourceKey === 'housing' ? actionText(row) : row.kind) || '—');
      if (row.permitNo) kind.append(element('small', `허가번호 ${row.permitNo}`));
      if (row.odcloudFields?.length) kind.append(element('small', `동구 건축허가현황: ${row.odcloudFields.join('·')}`));
      tr.append(element('td', row.day), element('td', row.stage), kind,
        element('td', row.use || '—'), element('td', row.area ? `${number(row.area)} ㎡` : '—'));
      return tr;
    });
    if (refs?.length) records.push(referenceRow(refs));
    const original = group[0].address;
    const parcel = sourceKey === 'housing' && permitMapParcel(original);
    const name = housingNames.get(parcel);
    const address = element('td', name ? housingParcelLabel(parcel, name) : original || '—');
    address.rowSpan = records.length;
    records[0].prepend(address);
    return records;
  }));
  if (!visible.length) {
    const tr = element('tr'), td = element('td', '해당 조건의 이력이 없습니다.');
    td.colSpan = 6;
    tr.append(td);
    el('body').append(tr);
  }
}

const number = n => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const colors = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'var(--err)', 'var(--ink-soft)', 'var(--mute)'];

function renderSummary(source) {
  const byStage = new Map();
  for (const { stage } of rows) {
    byStage.set(stage, (byStage.get(stage) || 0) + 1);
  }
  el('summary').replaceChildren(...source.stages.map(([label]) => {
    const group = element('div');
    group.className = 'st-card';
    const labelNode = element('dt', label);
    labelNode.className = 'st-name';
    const total = element('dd');
    total.className = 'st-latest';
    total.append(element('b', number(byStage.get(label) || 0)), element('span', '건'));
    group.append(labelNode, total);
    return group;
  }));
}

function countsFor(list, key) {
  const counts = new Map();
  for (const row of list) {
    const k = row[key] || '미확인';
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
}

function bars(target, counts) {
  el(target).replaceChildren(...counts.map(([label, count]) => {
    const li = element('li');
    const meter = element('meter');
    meter.max = counts[0][1];
    meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    li.append(element('span', label), meter, element('span', `${number(count)}건`));
    return li;
  }));
  if (!counts.length) el(target).append(element('li', '해당 이력 없음'));
}

function trend(stages, months) {
  if (!months.length) {
    el('trend').replaceChildren(element('p', '선택한 연도에 수집된 월별 이력이 없습니다.'));
    return;
  }
  const monthIndex = new Map(months.map((month, index) => [month, index]));
  const series = stages.map(([label]) => ({ label, values: Array(months.length).fill(0) }));
  const lookup = new Map(series.map(s => [s.label, s.values]));
  for (const row of rows) {
    const values = lookup.get(row.stage), index = monthIndex.get(Number(row.day.slice(5, 7)));
    if (values && index !== undefined) values[index]++;
  }
  const svg = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const chart = svg('svg', { viewBox: '0 0 740 240', role: 'group', 'aria-label': '월별 인허가 건수 추이' });
  const max = Math.max(4, Math.ceil(Math.max(...series.flatMap(s => s.values)) / 4) * 4);
  const x = i => months.length === 1 ? 387 : 62 + 650 * (months[i] - months[0]) / (months.at(-1) - months[0]);
  const y = n => 199 - 180 * n / max;
  function text(label, px, py) {
    const node = svg('text', { x: px, y: py, 'text-anchor': 'middle' });
    node.textContent = label;
    chart.append(node);
  }
  for (let i = 0; i <= 4; i++) {
    const n = max * i / 4;
    chart.append(svg('line', { x1: 48, x2: 720, y1: y(n), y2: y(n), stroke: 'var(--line)', 'stroke-dasharray': '4 4' }));
    text(number(n), 23, y(n) + 4);
  }
  const legend = element('ul');
  legend.className = 'permit-legend';
  const points = new Map();
  series.forEach(({ label, values }, i) => {
    const color = colors[i];
    // Do not draw across a month with no source data.
    const segments = [];
    values.forEach((n, j) => {
      if (j === 0 || months[j] !== months[j - 1] + 1) segments.push([]);
      segments.at(-1).push(`${x(j)},${y(n)}`);
    });
    for (const segment of segments) if (segment.length > 1) chart.append(svg('polyline', { points: segment.join(' '), fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-dasharray': ['', '6 3', '2 3'][i] }));
    values.forEach((n, j) => {
      const id = `${j}:${n}`;
      if (!points.has(id)) points.set(id, { n, j, color, labels: [] });
      points.get(id).labels.push(label);
    });
    legend.append(legendItem(label, color));
  });
  months.forEach((month, i) => text(`${month}월`, x(i), 224));
  const plot = element('div'), tip = element('div');
  plot.className = 'permit-plot';
  tip.className = 'permit-tooltip';
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  for (const { n, j, color, labels } of points.values()) {
    const label = `${months[j]}월 · ${labels.join(' / ')} ${number(n)}건`;
    const dot = svg('circle', { cx: x(j), cy: y(n), r: 4, fill: color, stroke: 'var(--card)', tabindex: 0, 'aria-label': label, class: 'permit-point' });
    const show = () => {
      tip.textContent = label;
      tip.hidden = false;
      const width = plot.clientWidth;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(width - half, width * x(j) / 740))}px`;
      tip.style.top = `${(y(n) / 240) * 100}%`;
    };
    const hide = () => { tip.hidden = true; };
    dot.addEventListener('pointerenter', show);
    dot.addEventListener('pointerleave', hide);
    dot.addEventListener('focus', show);
    dot.addEventListener('blur', hide);
    dot.addEventListener('click', show);
    dot.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
    chart.append(dot);
  }
  plot.append(chart, tip);
  el('trend').replaceChildren(plot, legend);
}

function legendItem(label, color) {
  const li = element('li', label), dot = element('span');
  dot.style.background = color;
  li.prepend(dot);
  return li;
}

function useChart(list) {
  if (!list.some(r => r.use)) {
    el('uses').replaceChildren(element('p', list.length ? '주용도 미수집' : '해당 이력 없음'));
    return;
  }
  const counts = countsFor(list, 'use');
  const top = counts.slice(0, 5);
  if (counts.length > 5) top.push(['그 외 용도', counts.slice(5).reduce((sum, [, n]) => sum + n, 0)]);
  let offset = 0;
  const ring = element('div'), legend = element('ul');
  ring.className = 'permit-ring';
  ring.setAttribute('aria-hidden', 'true');
  legend.className = 'permit-legend';
  ring.style.background = `conic-gradient(${top.map(([label, n], i) => {
    const start = offset;
    offset += n / list.length * 100;
    legend.append(legendItem(`${label} ${number(n)}건`, colors[i]));
    return `${colors[i]} ${start}% ${offset}%`;
  }).join(',')})`;
  el('uses').replaceChildren(ring, legend);
}

function options(id, values, placeholder, selected) {
  const select = el(id);
  select.replaceChildren(...(placeholder ? [['', placeholder], ...values] : values).map(([value, label]) => new Option(label, value)));
  if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function render() {
  if (!publication) return;
  const year = Number(el('year').value), source = sources[sourceKey];
  const cutoff = publication.updatedAt ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(publication.updatedAt)) : today;
  const start = `${year}-01-01`, end = `${year}-12-31` < cutoff ? `${year}-12-31` : cutoff;
  const matches = r => !el('dong').value || r.dong === el('dong').value;
  const yearEvents = filterPermitPublication(publication, start, end);
  rows = yearEvents.filter(matches);
  groups = groupPermitParcels(rows);
  const primary = source.stages[0][0], permits = rows.filter(r => r.stage === primary);
  report = { start, end, source: source.label, coverage: `마지막 정상 수집일 ${cutoff}`, dong: el('dong').value };
  status.textContent = `${start} ~ ${end} · ${report.coverage}`;
  el('dong-heading').textContent = `행정동별 ${primary} 현황`;
  el('breakdown').hidden = sourceKey !== 'arch';
  renderSummary(source);
  trend(source.stages, permitTrendMonths(yearEvents, source.stages));
  if (sourceKey === 'arch') {
    useChart(permits);
    bars('kinds', countsFor(permits, 'kind'));
  }
  bars('chart', countsFor(permits, 'dong'));
  page = 1;
  renderPage();
  el('results').hidden = false;
  updateMap(sourceKey, rows, source.stages, sourceKey === 'housing' ? housingNames : undefined);
}

async function load() {
  if (publication || request) return;
  const key = sourceKey;
  const housing = key === 'housing';
  el('heading').textContent = housing ? '주택인허가 동향' : '건축인허가 동향';
  el('intro').textContent = housing ? housingIntro : archIntro;
  el('stage-col').textContent = housing ? '기록 종류' : '단계';
  el('kind-col').textContent = housing ? '행위 내용' : '구분';
  el('area-col').textContent = housing ? '대장 연면적' : '연면적';
  const controller = new AbortController();
  request = controller;
  setFormDisabled(true);
  status.textContent = '최근 수집 자료를 불러오는 중…';
  try {
    const [response, names] = await Promise.all([
      fetch(`/permit-trends-${key}.json`, { cache: 'no-cache', signal: controller.signal }),
      housing ? loadHousingNames().catch(() => new Map()) : new Map(),
    ]);
    if (!response.ok) throw new Error();
    const raw = await response.json();
    if (request !== controller) return;
    housingNames = names;
    const data = housing ? housingPublication(raw) : raw;
    parcelReferences = new Map();
    for (const ref of data.unlinkedActions || []) {
      const parcel = parcelAddress(ref.address);
      if (!parcel) continue;
      if (!parcelReferences.has(parcel)) parcelReferences.set(parcel, []);
      parcelReferences.get(parcel).push(ref);
    }
    const cutoff = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(data.updatedAt));
    const events = filterPermitPublication(data, '1900-01-01', cutoff);
    const year = String(Math.min(yearNow, Number(cutoff.slice(0, 4))));
    const years = [...new Set([year, ...events.map(r => r.day.slice(0, 4))])].sort().reverse();
    options('year', years.map(y => [y, `${y}년 전체`]), null, el('year').value || year);
    const dongs = [...new Set(events.map(r => r.dong).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
    options('dong', dongs.map(v => [v, v]), '전체 행정동', el('dong').value);
    publication = data;
    render();
  } catch {
    if (request !== controller) return;
    publication = undefined;
    status.textContent = '공개된 수집 자료를 불러오지 못했습니다. 다시 시도하려면 아래 버튼을 누르세요.';
    const retry = element('button', '다시 불러오기');
    retry.type = 'button';
    retry.className = 'btn';
    retry.addEventListener('click', load);
    status.append(' ', retry);
  } finally {
    if (request === controller) {
      request = undefined;
      setFormDisabled(false);
    }
  }
}

function openPermitView() {
  if (sourceKey !== 'projects') return load();
  import('./permit-projects-ui.js?v=2').then(({ loadPermitProjects }) => loadPermitProjects(projectPanel)).catch(() => {
    projectPanel.querySelector('#pp-status').textContent = '진행현황 화면을 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
  });
}

document.getElementById('tab-permits').addEventListener('permit-open', openPermitView);
form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('change', render);

el('prev').addEventListener('click', () => { page--; renderPage(); });
el('next').addEventListener('click', () => { page++; renderPage(); });
el('export').addEventListener('click', () => {
  if (!globalThis.XLSX) {
    status.textContent += ' 엑셀 기능을 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
    return;
  }
  const book = XLSX.utils.book_new();
  const housing = sourceKey === 'housing';
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows.map(r => ({ 일자: r.day, 행정동: r.dong, 소재지: r.address,
    ...(housing ? { 공동주택명: housingNames.get(permitMapParcel(r.address)) || '', '기록 종류': r.stage, '행위 내용': actionText(r) } : { 단계: r.stage, '원본 구분': r.kind, 허가번호: r.permitNo, '동구 건축허가현황 보강 항목': r.odcloudFields?.join(', ') }),
    주용도: r.use, [housing ? '대장 연면적(㎡)' : '연면적(㎡)']: r.area }))), '상세 이력');
  const references = groups.flatMap(([r]) => parcelReferences.get(parcelAddress(r.address)) || []);
  if (references.length) XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(references.map(ref => ({
    소재지: ref.address, '행위개요 생성일': ref.createdDay, '행위 내용(날짜 연결 미확인)': ref.detail }))), '참고 행위(전체 기간)');
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ 출처: report.source, 시작일: report.start, 종료일: report.end, 조회범위: report.coverage, 행정동: report.dong || '전체', ...(housing && { 집계기준: housingIntro }) }]), '조회 정보');
  XLSX.writeFile(book, `인허가_동향_${report.start}_${report.end}.xlsx`);
});
