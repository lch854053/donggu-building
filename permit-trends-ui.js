import { sources, filterPermitPublication } from './permit-trends.js?v=5';

const el = id => document.getElementById(`pt-${id}`);
const status = el('status');
const form = el('form');
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
const yearNow = Number(today.slice(0, 4));
const pageSize = 50;
let rows = [], page = 1, report;
let sourceKey = 'arch', request, publication, expanded = false;
const sourceTabs = document.querySelectorAll('#tab-permits [data-permit-source]');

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
    el('results').hidden = true;
    publication = undefined;
    load();
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function renderPage() {
  const last = Math.max(1, Math.ceil(rows.length / pageSize));
  const visible = expanded ? rows.slice((page - 1) * pageSize, page * pageSize) : rows.filter(r => r.stage === sources[sourceKey].stages[0][0]).slice(0, 4);
  el('page').textContent = `${page} / ${last}`;
  el('prev').disabled = page <= 1;
  el('next').disabled = page >= last;
  el('pager').hidden = !expanded || last === 1;
  el('body').replaceChildren(...visible.map(row => {
    const tr = element('tr');
    for (const value of [row.day, row.address, row.stage, row.kind, row.use, row.area ? `${number(row.area)} ㎡` : '']) tr.append(element('td', value || '—'));
    const cell = element('td', row.address ? null : '—');
    if (row.address) {
      const link = element('a', '지도 검색');
      link.href = `https://map.kakao.com/?q=${encodeURIComponent(row.address)}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', `${row.address} 카카오맵 검색 (새 창)`);
      cell.append(link);
    }
    tr.append(cell);
    return tr;
  }));
  if (!visible.length) {
    const tr = element('tr'), td = element('td', '해당 조건의 이력이 없습니다.');
    td.colSpan = 7;
    tr.append(td);
    el('body').append(tr);
  }
}

const number = n => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const colors = ['var(--accent)', 'var(--ok)', 'var(--warn)', 'var(--err)', 'var(--ink-soft)', 'var(--mute)'];

function renderSummary(source, previous) {
  const byStage = new Map();
  for (const { stage } of rows) {
    byStage.set(stage, (byStage.get(stage) || 0) + 1);
  }
  const metrics = source.stages.map(([stage]) => [stage, byStage.get(stage) || 0, previous.filter(r => r.stage === stage).length, '건']);
  const first = source.stages[0][0];
  const area = list => {
    const values = list.filter(r => r.stage === first).map(r => r.area).filter(Number.isFinite);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  metrics.push([sourceKey === 'arch' ? '허가 연면적 (확인분)' : '승인 연면적 (확인분)', area(rows), area(previous), '㎡']);
  el('summary').replaceChildren(...metrics.map(([label, value, prior, unit]) => {
    const group = element('div');
    group.className = 'st-card';
    const labelNode = element('dt', label);
    labelNode.className = 'st-name';
    const total = element('dd');
    total.className = 'st-latest';
    total.append(element('b', value == null ? '미수집' : number(value)));
    if (value != null) total.append(element('span', unit));
    const change = value != null && prior > 0 ? (value - prior) / prior * 100 : null;
    const note = element('dd', change == null ? '전년 동기 비교 불가' : `전년 동기 대비 ${change > 0 ? '+' : ''}${change.toFixed(1)}%`);
    note.className = `permit-change ${change > 0 ? 'up' : change < 0 ? 'down' : ''}`;
    group.append(labelNode, total, note);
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

function trend(stages, monthCount) {
  const series = stages.map(([label]) => ({ label, values: Array(monthCount).fill(0) }));
  const lookup = new Map(series.map(s => [s.label, s.values]));
  for (const row of rows) {
    const values = lookup.get(row.stage), month = Number(row.day.slice(5, 7)) - 1;
    if (values && month >= 0 && month < monthCount) values[month]++;
  }
  const svg = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const chart = svg('svg', { viewBox: '0 0 740 240', role: 'img', 'aria-label': '월별 인허가 건수 추이' });
  const max = Math.max(4, Math.ceil(Math.max(...series.flatMap(s => s.values)) / 4) * 4);
  const x = i => 62 + 650 * i / Math.max(1, monthCount - 1);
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
  series.forEach(({ label, values }, i) => {
    const color = colors[i];
    chart.append(svg('polyline', { points: values.map((n, j) => `${x(j)},${y(n)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-dasharray': ['', '6 3', '2 3'][i] }));
    values.forEach((n, j) => chart.append(svg('circle', { cx: x(j), cy: y(n), r: 4, fill: color, stroke: 'var(--card)' })));
    legend.append(legendItem(label, color));
  });
  for (let i = 0; i < monthCount; i++) text(`${i + 1}월`, x(i), 224);
  el('trend').replaceChildren(chart, legend);
  const table = element('table'), head = table.createTHead().insertRow();
  for (const label of ['월', ...series.map(s => s.label)]) {
    const th = element('th', label); th.scope = 'col'; head.append(th);
  }
  const body = table.createTBody();
  for (let i = 0; i < monthCount; i++) {
    const tr = body.insertRow();
    for (const value of [`${i + 1}월`, ...series.map(s => s.values[i])]) tr.append(element('td', value));
  }
  el('months').replaceChildren(table);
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
  const prevStart = `${year - 1}-01-01`, prevEnd = `${year - 1}${end.slice(4)}`.replace(/-02-29$/, '-02-28');
  const matches = r => (!el('dong').value || r.dong === el('dong').value) && (!el('use').value || r.use === el('use').value);
  rows = filterPermitPublication(publication, start, end).filter(matches);
  const previous = filterPermitPublication(publication, prevStart, prevEnd).filter(matches);
  const primary = source.stages[0][0], permits = rows.filter(r => r.stage === primary);
  report = { start, end, source: source.label, coverage: `마지막 정상 수집일 ${cutoff}`, dong: el('dong').value, use: el('use').value };
  status.textContent = `${start} ~ ${end} · ${report.coverage} · 단계별 이력 ${number(rows.length)}건${publication.boundaryDate ? ` · 좌표 보완: ${publication.boundaryDate} 행정동 경계 기준` : ''}`;
  el('dong-heading').textContent = `행정동별 ${primary} 현황`;
  el('kind-heading').textContent = sourceKey === 'arch' ? '건축행위별 현황' : '사업 구분별 현황';
  renderSummary(source, previous);
  trend(source.stages, Number(end.slice(5, 7)));
  useChart(permits);
  bars('kinds', countsFor(permits, 'kind'));
  bars('chart', countsFor(permits, 'dong'));
  page = 1;
  renderPage();
  el('results').hidden = false;
}

async function load() {
  if (publication || request) return;
  el('heading').textContent = sourceKey === 'arch' ? '건축인허가 동향' : '주택인허가 동향';
  const key = sourceKey;
  const controller = new AbortController();
  request = controller;
  setFormDisabled(true);
  status.textContent = '최근 수집 자료를 불러오는 중…';
  try {
    const response = await fetch(`/permit-trends-${key}.json`, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== controller) return;
    const cutoff = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(data.updatedAt));
    const events = filterPermitPublication(data, '1900-01-01', cutoff);
    const year = String(Math.min(yearNow, Number(cutoff.slice(0, 4))));
    const years = [...new Set([year, ...events.map(r => r.day.slice(0, 4))])].sort().reverse();
    options('year', years.map(y => [y, `${y}년 전체`]), null, el('year').value || year);
    for (const [id, placeholder] of [['dong', '전체 행정동'], ['use', '전체 용도']]) {
      const values = [...new Set(events.map(r => r[id]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
      options(id, values.map(v => [v, v]), placeholder, el(id).value);
    }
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

document.getElementById('tab-permits').addEventListener('permit-open', load);
form.addEventListener('submit', event => event.preventDefault());
form.addEventListener('change', render);
el('all').addEventListener('click', () => {
  expanded = !expanded;
  page = 1;
  el('all').setAttribute('aria-expanded', String(expanded));
  el('all').textContent = expanded ? '최근 목록 보기' : '전체 목록 보기';
  el('detail-heading').textContent = expanded ? '전체 인허가 이력' : '최근 인허가';
  renderPage();
});

el('prev').addEventListener('click', () => { page--; renderPage(); });
el('next').addEventListener('click', () => { page++; renderPage(); });
el('export').addEventListener('click', () => {
  if (!globalThis.XLSX) {
    status.textContent += ' 엑셀 기능을 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
    return;
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows.map(r => ({ 일자: r.day, 행정동: r.dong, 소재지: r.address, 단계: r.stage, '원본 구분': r.kind, 주용도: r.use, '연면적(㎡)': r.area }))), '상세 이력');
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ 출처: report.source, 시작일: report.start, 종료일: report.end, 조회범위: report.coverage, 행정동: report.dong || '전체', 주용도: report.use || '전체' }]), '조회 정보');
  XLSX.writeFile(book, `인허가_동향_${report.start}_${report.end}.xlsx`);
});
