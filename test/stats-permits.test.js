import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { annualPermitStats, renderPermitStats } from '../stats-permits.js';

const updatedAt = '2026-11-28T16:00:00Z'; // November 29 in Seoul
const publication = events => ({ version: 1, updatedAt, events });

test('counts only the two published stages within the Seoul collection date', () => {
  const input = publication([
    { day: '2026-11-29', stage: '사용승인' },
    { day: '2026-11-30', stage: '사용승인' },
    { day: '2025-02-01', stage: '사용검사 기록' },
    { day: '2021-02-01', stage: '착공' },
    { day: '2020-01-01', stage: '건축허가' },
    { day: '2020-01-01', stage: '건축허가' },
    { day: '2019-12-31', stage: '건축허가' },
  ]);
  assert.deepEqual(annualPermitStats(input), { cutoff: '2026-11-29', lastYear: 2026, rows: [
    { year: 2020, permit: 2, approval: 0 }, { year: 2026, permit: 0, approval: 1 },
  ] });
});

test('keeps the incomplete-year chart accessible without a separate counts disclosure', () => {
  const stats = annualPermitStats(publication([{ day: '2026-01-01', stage: '건축허가' }]));
  const html = renderPermitStats(stats);
  assert.match(html, /class="st-permit-year-label">2026\*/);
  assert.match(html, /role="img" aria-label="2026년 건축허가 1건, 사용승인 0건"/);
  assert.doesNotMatch(html, /<details\b|연도별 수치 보기/);
  assert.match(html, /마지막 정상 수집일: 2026-11-29/);
  assert.match(html, /--pct:25\.000%/);
  assert.doesNotMatch(renderPermitStats({ ...stats, cutoff: '2026-12-31' }), /2026\*/);
  assert.match(renderPermitStats(annualPermitStats(publication([]))), /기록이 없습니다/);
  assert.throws(() => annualPermitStats({ version: 1, updatedAt, events: null }));
});

test('the live publication is chartable and the chart comes after existing stats', () => {
  const data = JSON.parse(readFileSync(new URL('../permit-trends-arch.json', import.meta.url), 'utf8'));
  const { rows } = annualPermitStats(data);
  assert.ok(rows.length > 1 && rows.some(row => row.permit > 0 && row.approval > 0));

  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const tab = html.slice(html.indexOf('id="tab-stats"'), html.indexOf('<!-- /tab-stats -->'));
  assert.match(tab, /id="stBody"[\s\S]*id="stPermitBody"/);
});
