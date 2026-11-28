import { sources, permitDate, permitEvents, collectPermitDong, retryPermitDongs } from './permit-trends.js';

const el = id => document.getElementById(`pt-${id}`);
const status = el('status');
const form = el('form');
const submit = form.querySelector('button');
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
el('start').value = `${today.slice(0, 4)}-01-01`;
el('end').value = today;
const pageSize = 50;
let rows = [], page = 1, report;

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
  const key = el('source').value, source = sources[key];
  if (!start || !end || start > end) {
    status.textContent = '시작일과 종료일을 확인하세요.';
    return;
  }
  for (const control of form.elements) control.disabled = true;
  status.textContent = '행정동 매핑을 불러오는 중…';
  try {
    const response = await fetch('/haengjeong.json');
    if (!response.ok) throw new Error();
    const mapping = await response.json();
    const dongs = [...new Set(Object.values(mapping.hdong2bjd).flat())];
    if (!dongs.length) throw new Error();
    const records = [], failures = [];
    const pagesByDong = new Map();
    let cursor = 0, done = 0;
    const progress = () => { status.textContent = `${source.label} 조회 중 · 법정동 ${done}/${dongs.length}`; };
    const collect = async bjd => {
      if (!pagesByDong.has(bjd)) pagesByDong.set(bjd, new Map());
      const pages = pagesByDong.get(bjd);
      const items = await collectPermitDong(async pageNo => {
        if (pages.has(pageNo)) return pages.get(pageNo);
        const { ok, data, status: httpStatus } = await apiRetry(source.endpoint, {
          op: source.op, sigunguCd: SIGUNGU_NEW, bjdongCd: bjd, numOfRows: 100, pageNo,
        }, { retries: 1 });
        if (!ok || !data || data.error) {
          throw Object.assign(new Error('인허가 API 오류'), { retryable: RETRYABLE_STATUS.has(httpStatus) });
        }
        pages.set(pageNo, data);
        return data;
      });
      pagesByDong.delete(bjd);
      for (const row of items) records.push({ row, bjd });
    };
    progress();
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (cursor < dongs.length) {
        const bjd = dongs[cursor++];
        try {
          await collect(bjd);
        } catch (error) {
          failures.push({ bjd, retryable: error.retryable });
        }
        done++;
        progress();
      }
    }));
    const failed = await retryPermitDongs(failures, collect, bjd => {
      status.textContent = `${source.label} · 응답 오류가 발생한 법정동 재조회 중 (${bjd})`;
    });
    rows = permitEvents(key, records, mapping, start, end);
    const coverage = failed.length ? `부분 조회 · 법정동 ${failed.length}/${dongs.length}곳 실패 (${failed.sort().join(', ')})` : '전체 법정동 조회 완료';
    report = { start, end, source: source.label, coverage };
    status.textContent = `${start} ~ ${end} · ${source.label} · ${coverage} · ${rows.length ? `${rows.length.toLocaleString('ko-KR')}건` : (failed.length ? '조회된 범위에 이력 없음' : '기간 내 이력 없음')}. 같은 사업의 단계별 이력은 각각 집계됩니다.`;
    if (!rows.length) return;
    page = 1;
    renderSummary(source);
    renderPage();
    el('results').hidden = false;
  } catch {
    status.textContent = '조회에 실패했습니다. 잠시 후 다시 시도하세요.';
  } finally {
    for (const control of form.elements) control.disabled = false;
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
