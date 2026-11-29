import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPermitDong, permitDate, permitEvents, retryPermitDongs, filterPermitPublication, permitTrendMonths, sources } from '../permit-trends.js';

test('published data filters inclusively and invalid data does not look like zero results', () => {
  const events = [{ day: '2024-01-02' }, { day: '2024-01-01' }, { day: '2023-12-31' }];
  assert.deepEqual(filterPermitPublication({ version: 1, updatedAt: '2024-01-03T00:00:00Z', events }, '2024-01-01', '2024-01-02'), events.slice(0, 2));
  assert.throws(() => filterPermitPublication({ events }, '2024-01-01', '2024-01-02'));
});

test('the monthly trend uses source records rather than the refresh month or district selection', () => {
  for (const { stages } of [sources.arch, sources.housing]) {
    const [primary, secondary] = stages.map(([stage]) => stage);
    const data = { version: 1, updatedAt: '2026-11-29T01:45:00Z', events: [
      { day: '2026-10-20', stage: primary, dong: '계림2동' },
      { day: '2026-08-01', stage: secondary, dong: '충장동' },
      { day: '2026-08-02', stage: primary, dong: '동명동' },
      { day: '2026-11-11', stage: '다른 단계' },
      { day: '2025-09-10', stage: primary },
    ] };
    const year = filterPermitPublication(data, '2026-01-01', '2026-11-29');
    assert.deepEqual(permitTrendMonths(year, stages), [8, 10]);
    assert.deepEqual(permitTrendMonths([], stages), []);
  }
});

test('only valid calendar dates qualify', () => {
  assert.equal(permitDate(20240229), '2024-02-29');
  for (const input of ['20230229', '00000000', '202401', '2024-13-01']) assert.equal(permitDate(input), '');
});

test('confirmed permit use and positive total floor area are published', () => {
  const events = permitEvents('arch', [
    { bjd: '10100', row: { archPmsDay: '20240101', mainPurpsCdNm: ' 업무시설 ', totArea: '2834.01' } },
    { bjd: '10100', row: { archPmsDay: '20240102', totArea: '0' } },
  ], {}, '2024-01-01', '2024-12-31');
  assert.equal(events[1].use, '업무시설');
  assert.equal(events[1].area, 2834.01);
  assert.equal(events[0].area, undefined);
});

test('building stages have inclusive bounds and do not count scheduled dates', () => {
  const bjd = '10100';
  const row = { mgmPmsrgstPk: 123, platGbCd: '0', bun: '4', ji: '2', archGbCdNm: '증축', archPmsDay: '20240101', stcnsSchedDay: '20240201', useAprDay: '20241231' };
  const events = permitEvents('arch', [{ bjd, row }, { bjd, row }], { jibun2hdong: { '1010000040002': '충장동' } }, '2024-01-01', '2024-12-31');
  assert.deepEqual(events.map(e => [e.stage, e.dong, e.kind]), [['사용승인', '충장동', '증축'], ['건축허가', '충장동', '증축']]);
});

test('housing and demolition use source-specific dates', () => {
  const read = (source, row) => permitEvents(source, [{ bjd: '10100', row }], {}, '2024-01-01', '2024-12-31').map(e => e.stage);
  assert.deepEqual(read('housing', { apprvDay: '20240110', stcnsDay: '20240403', useInsptDay: '20241231' }), ['사용검사 기록', '착공 기록', '승인 기록']);
  assert.deepEqual(read('demol', { demolStrtDay: '20240101' }), []);
  assert.deepEqual(read('demol', { demolEndDay: '20240111' }), ['철거 종료']);
});

test('pagination rejects incomplete results and accepts an empty district', async () => {
  assert.deepEqual(await collectPermitDong(async page => ({ items: [page], totalCount: 2 })), [1, 2]);
  assert.deepEqual(await collectPermitDong(async () => ({ items: [], totalCount: 0 })), []);
  await assert.rejects(collectPermitDong(async page => ({ items: page === 1 ? [1] : [], totalCount: 2 })));
  await assert.rejects(collectPermitDong(async () => ({ items: [1], totalCount: 2 }), 1));
});

test('a second pass recovers transient district failures without retrying permanent errors', async () => {
  const attempted = [];
  const remaining = await retryPermitDongs([
    { bjd: '10800', retryable: true }, { bjd: '10900', retryable: true }, { bjd: '13400', retryable: false },
  ], async bjd => {
    attempted.push(bjd);
    if (bjd === '10900') throw new Error('502');
  });
  assert.deepEqual(attempted, ['10800', '10900']);
  assert.deepEqual(remaining, ['10900', '13400']);
});
