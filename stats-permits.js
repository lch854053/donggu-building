import { filterPermitPublication } from './permit-trends.js';

const START_YEAR = 2020;
const stages = [['건축허가', 'permit'], ['사용승인', 'approval']];
const stageKeys = new Map(stages);
const countFormat = new Intl.NumberFormat('ko-KR');

export function annualPermitStats(publication) {
  const cutoff = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date(publication?.updatedAt));
  const events = filterPermitPublication(publication, `${START_YEAR}-01-01`, cutoff);
  const lastYear = Number(cutoff.slice(0, 4));
  const rows = new Map();
  for (const { day, stage } of events) {
    const key = stageKeys.get(stage);
    if (!key) continue;
    const year = Number(day.slice(0, 4));
    if (!rows.has(year)) rows.set(year, { year, permit: 0, approval: 0 });
    rows.get(year)[key]++;
  }
  return { cutoff, lastYear, rows: [...rows.values()].sort((a, b) => a.year - b.year) };
}

export function renderPermitStats({ cutoff, lastYear, rows }) {
  if (!rows.length) return '<div class="d-empty">2020년 이후 집계된 건축허가·사용승인 기록이 없습니다.</div>';

  const maxCount = Math.max(...rows.flatMap(row => [row.permit, row.approval]));
  const magnitude = 10 ** Math.floor(Math.log10(maxCount / 4));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6.5, 8, 10].map(n => Math.ceil(n * magnitude)).find(n => n * 4 >= maxCount);
  const max = step * 4;
  const partial = cutoff.slice(5) !== '12-31' && rows.at(-1).year === lastYear;
  const yearLabel = year => `${year}${partial && year === lastYear ? '*' : ''}`;
  const first = rows[0].year, last = rows.at(-1).year;
  const period = first === last ? `${last}년` : `${first}~${last}년`;
  const grid = Array.from({ length: 5 }, (_, i) => `<div class="st-permit-tick" style="bottom:${i * 25}%"><span>${countFormat.format(i * step)}</span></div>`).join('');
  const columns = rows.map(row => `<div class="st-permit-year">
    <div class="st-permit-pair">${stages.map(([name, key]) => `<div class="st-permit-bar ${key}" style="--pct:${(row[key] / max * 100).toFixed(3)}%" title="${row.year}년 ${name} ${countFormat.format(row[key])}건"><span>${countFormat.format(row[key])}</span></div>`).join('')}</div>
    <div class="st-permit-year-label">${yearLabel(row.year)}</div>
  </div>`).join('');
  const tableRows = rows.map(row => `<tr><th scope="row">${yearLabel(row.year)}</th>${stages.map(([, key]) => `<td class="num">${countFormat.format(row[key])}</td>`).join('')}</tr>`).join('');

  return `<p class="st-permit-meta">${period} · 동구 전체 · 단위: 건</p>
    <div class="st-permit-scroll" aria-hidden="true">
      <div class="st-permit-plot" style="--years:${rows.length}">
        <div class="st-permit-grid">${grid}</div>
        <div class="st-permit-columns">${columns}</div>
      </div>
    </div>
    <ul class="st-permit-legend" aria-hidden="true">${stages.map(([name, key]) => `<li><span class="${key}"></span>${name}</li>`).join('')}</ul>
    <p class="st-permit-meta">${partial ? `* ${lastYear}년은 연간 확정치가 아닙니다. ` : ''}마지막 정상 수집일: ${cutoff}<br>출처: 건축HUB 건축인허가 기본개요 · 건축허가일과 사용승인일의 해당 연도 기준</p>
    <details class="st-permit-values">
      <summary>연도별 수치 보기</summary>
      <div class="d-mini-scroll"><table class="d-mini" aria-label="연도별 건축허가 및 사용승인 건수"><thead><tr><th scope="col">연도</th>${stages.map(([name]) => `<th scope="col" class="num">${name}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table></div>
    </details>`;
}

export async function loadPermitStats(panel) {
  if (panel.dataset.state === 'loading' || panel.dataset.state === 'ready') return;
  panel.dataset.state = 'loading';
  panel.innerHTML = '<div class="d-panel-hint" role="status">건축허가·사용승인 통계를 불러오는 중…</div>';
  try {
    const response = await fetch('/permit-trends-arch.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    panel.innerHTML = renderPermitStats(annualPermitStats(await response.json()));
    panel.dataset.state = 'ready';
  } catch {
    panel.dataset.state = 'error';
    panel.innerHTML = '<div class="d-panel-hint err" role="status">건축허가·사용승인 통계를 불러오지 못했습니다.</div><button class="btn" type="button">다시 불러오기</button>';
    panel.querySelector('button').addEventListener('click', () => loadPermitStats(panel), { once: true });
  }
}
