import { sources, permitDate, filterPermitPublication } from './permit-trends.js?v=2';

const el = id => document.getElementById(`pt-${id}`);
const status = el('status');
const form = el('form');
const submit = form.querySelector('button');
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
el('start').value = `${today.slice(0, 4)}-01-01`;
el('end').value = today;
const pageSize = 50;
let rows = [], page = 1, report;
let sourceKey = 'arch', request;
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
    status.textContent = '기간을 선택해 조회하세요.';
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function renderPage() {
  const last = Math.max(1, Math.ceil(rows.length / pageSize));
  el('page').textContent = `${page} / ${last}`;
  el('prev').disabled = page <= 1;
  el('next').disabled = page >= last;
  el('body').replaceChildren(...rows.slice((page - 1) * pageSize, page * pageSize).map(row => {
    const tr = element('tr');
    for (const value of [row.day, row.dong, row.address, row.stage, row.kind]) tr.append(element('td', value || '—'));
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
}

function renderSummary(source) {
  const byStage = new Map(), byDong = new Map();
  for (const { stage, dong } of rows) {
    byStage.set(stage, (byStage.get(stage) || 0) + 1);
    byDong.set(dong, (byDong.get(dong) || 0) + 1);
  }
  el('summary').replaceChildren(...source.stages.map(([stage]) => {
    const group = element('div');
    group.append(element('dt', stage), element('dd', `${(byStage.get(stage) || 0).toLocaleString('ko-KR')}건`));
    return group;
  }));
  const counts = [...byDong].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
  el('chart').replaceChildren(...counts.map(([dong, count]) => {
    const li = element('li');
    const meter = element('meter');
    meter.max = counts[0][1];
    meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    li.append(element('span', dong), meter, element('span', `${count.toLocaleString('ko-KR')}건`));
    return li;
  }));
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  el('results').hidden = true;
  const start = permitDate(el('start').value), end = permitDate(el('end').value);
  const key = sourceKey, source = sources[key];
  if (!start || !end || start > end) {
    status.textContent = '시작일과 종료일을 확인하세요.';
    return;
  }
  const controller = new AbortController();
  request = controller;
  setFormDisabled(true);
  status.textContent = '최근 수집 자료를 불러오는 중…';
  try {
    const response = await fetch(`/permit-trends-${key}.json`, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== controller) return;
    rows = filterPermitPublication(data, start, end);
    const updatedAt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(data.updatedAt));
    const coverage = `마지막 정상 수집일 ${updatedAt}`;
    report = { start, end, source: source.label, coverage };
    status.textContent = `${start} ~ ${end} · ${coverage} · ${rows.length ? `${rows.length.toLocaleString('ko-KR')}건` : '수집 자료에 해당 기간 이력 없음'}. 같은 사업의 단계별 이력은 각각 집계됩니다.`;
    if (!rows.length) return;
    page = 1;
    renderSummary(source);
    renderPage();
    el('results').hidden = false;
  } catch {
    if (request !== controller) return;
    status.textContent = '공개된 수집 자료를 불러오지 못했습니다. 최초 수집이 완료되지 않았거나 자료를 읽을 수 없는 상태입니다.';
  } finally {
    if (request === controller) {
      request = undefined;
      setFormDisabled(false);
    }
  }
});

el('prev').addEventListener('click', () => { page--; renderPage(); });
el('next').addEventListener('click', () => { page++; renderPage(); });
el('export').addEventListener('click', () => {
  if (!globalThis.XLSX) {
    status.textContent += ' 엑셀 기능을 불러오지 못했습니다. 페이지를 새로고침해 주세요.';
    return;
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows.map(r => ({ 일자: r.day, 행정동: r.dong, 소재지: r.address, 단계: r.stage, '원본 구분': r.kind }))), '상세 이력');
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ 출처: report.source, 시작일: report.start, 종료일: report.end, 조회범위: report.coverage }]), '조회 정보');
  XLSX.writeFile(book, `인허가_동향_${report.start}_${report.end}.xlsx`);
});
