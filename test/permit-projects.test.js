import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { permitProjectPublication, permitProjectPeriod, projectKinds, projectStage, projectSummary, sortProjectsByArea } from '../permit-projects.js';
import { permitMapGroups } from '../permit-map-data.js';

const updatedAt = '2026-11-28T16:00:00Z';
const address = '동구 지산동 220-4번지';
const row = (fields = {}) => ({ row: { platPlc: address, archGbCdNm: '신축', ...fields } });

test('preserves independent source rows with the same parcel, dates and even rounded ID', () => {
  const base = { mgmPmsrgstPk: 1e21, archPmsDay: '20260611', realStcnsDay: '20260722' };
  const { projects } = permitProjectPublication([
    row({ ...base, totArea: 144.715, useAprDay: '20261026' }),
    row({ ...base, totArea: 95.814 }),
  ], updatedAt);
  assert.deepEqual(projects.map(p => [p.area, p.approval, projectStage(p).key]), [
    [144.715, '2026-10-26', 'approval'], [95.814, '', 'start'],
  ]);
  assert.deepEqual(projectSummary(projects, '2026-01-01'), { permit: 0, start: 1, approval: 1 });
});

test('uses three Seoul calendar years for permits and includes current approvals from any permit year', () => {
  assert.deepEqual(permitProjectPeriod(updatedAt), { cutoff: '2026-11-29', year: 2026, from: '2024-01-01', yearStart: '2026-01-01' });
  const { projects } = permitProjectPublication([
    row({ archPmsDay: '20240101', stcnsSchedDay: '20250720', realStcnsDay: '20261130', useAprDay: '20260230' }),
    row({ archPmsDay: '20231231', realStcnsDay: '20240201' }),
    row({ archPmsDay: '20231231', useAprDay: '20261129' }),
    row({ useAprDay: '20261001' }),
    row({ archPmsDay: '20250101', useAprDay: '20251201' }),
    row({ archPmsDay: '20261001', archGbCdNm: '증축' }),
  ], updatedAt);
  assert.deepEqual(projects.map(p => [p.permit, p.start, p.approval]), [
    ['2023-12-31', '', '2026-11-29'], ['', '', '2026-10-01'], ['2026-10-01', '', ''],
    ['2025-01-01', '', '2025-12-01'], ['2024-01-01', '', ''],
  ]);
  assert.deepEqual(projectSummary(projects, '2026-01-01'), { permit: 2, start: 0, approval: 2 });
});

test('keeps upstream construction types including blank and combined types without merging records', () => {
  const kinds = ['신축', ' 증축 ', '대수선', '증축·대수선', ' ', '신축'];
  const { projects } = permitProjectPublication(kinds.map(archGbCdNm => row({ archGbCdNm, archPmsDay: '20260101' })), updatedAt);
  assert.deepEqual(projects.map(p => p.kind), ['신축', '증축', '대수선', '증축·대수선', '', '신축']);
  assert.deepEqual(projectKinds(projects), ['대수선', '신축', '증축', '증축·대수선', '']);
});

test('popup receives only mapped rows in the selected latest stage; the publication remains intact', () => {
  const address2 = '동구 지산동 220-5번지';
  const rows = [{ address, stage: '착공' }, { address, stage: '사용승인' }, { address: address2, stage: '착공' }];
  const stages = [['착공'], ['사용승인']];
  const all = permitMapGroups(rows, { '지산동 220-4': [126.9, 35.1] }, stages, '', true);
  assert.equal(all.total, 3);
  assert.equal(all.plotted, 2);
  assert.deepEqual(all.parcels[0].rows, rows.slice(0, 2));
  const selected = permitMapGroups(rows, { '지산동 220-4': [126.9, 35.1] }, stages, '착공', true);
  assert.equal(selected.total, 2);
  assert.deepEqual(selected.parcels[0].rows, [rows[0]]);
});

test('sorts numeric floor areas in both directions, leaving ties stable and missing areas last', () => {
  const projects = Object.freeze([
    { id: 'missing' }, { id: 'large', area: 1100 }, { id: 'tie-1', area: 88.75 },
    { id: 'small', area: 9.5 }, { id: 'tie-2', area: 88.75 }, { id: 'zero', area: 0 },
  ]);
  const ids = order => sortProjectsByArea(projects, order).map(({ id }) => id);
  assert.deepEqual(ids('area-asc'), ['small', 'tie-1', 'tie-2', 'large', 'missing', 'zero']);
  assert.deepEqual(ids('area-desc'), ['large', 'tie-1', 'tie-2', 'small', 'missing', 'zero']);
  assert.deepEqual(ids(''), ['missing', 'large', 'tie-1', 'small', 'tie-2', 'zero']);
});

test('initial and weekly publications use the same schema and have an application entry point', () => {
  const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const publication = JSON.parse(read('permit-projects.json'));
  assert.equal(publication.version, 2);
  assert.ok(publication.projects.length > 0 && publication.projects.every(project => typeof project.kind === 'string' && projectStage(project)));
  assert.match(read('index.html'), /data-permit-source="projects"/);
  assert.match(read('index.html'), /id="pp-kind"/);
  assert.match(read('.github/workflows/update-permit-trends.yml'), /git add -- permit-projects\.json/);
  assert.match(read('scripts/update-permit-trends.js'), /permitProjectPublication\(records, updatedAt\)/);
});
