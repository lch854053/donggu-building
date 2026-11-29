import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrapGov } from '../api/_lib/govapi.js';
import { housingPublication, permitEvents } from '../permit-trends.js';
import { linkHousingActions, loadHousingPermitHistory } from '../permit-housing-actions.js';

const parcel = { sigunguCd: '12210', bjdongCd: '10900', platGbCd: '0', bun: '1869', ji: '0000', platPlc: '동구 계림동 1869번지' };
const dates = { apprvDay: '20260223', useInsptDay: '20260317' };
const a = '1000000000000000300001', b = '1000000000000000300002';

test('lossless original IDs distinguish same-parcel, same-day actions; extra detail never adds stages', () => {
  assert.equal(Number(a), Number(b));
  const basis = [{ ...parcel, ...dates, mgmHsrgstPk: a, bldNm: 'literal "mgmHsrgstPk":123' }, { ...parcel, ...dates, mgmHsrgstPk: b }];
  const acts = [{ ...parcel, mgmHsrgstPk: b, actGbCdNm: '경미한 증축', fcNm: '경비실', actBefArea: 88, actAftArea: 96.5 },
    { ...parcel, mgmHsrgstPk: a, actGbCdNm: '비내력벽 철거' }];
  function upstream(items, op) {
    const text = JSON.stringify({ response: { header: { resultCode: '00' }, body: { totalCount: items.length, items: { item: items } } } });
    return unwrapGov(text.replace(/"mgmHsrgstPk":"(\d+)"/g, '"mgmHsrgstPk":$1'), op).items;
  }
  const bases = upstream(basis, 'getHpBasisOulnInfo');
  assert.deepEqual(bases, basis);
  const { linked, references } = linkHousingActions(bases, upstream(acts, 'getHpActOulnInfo'));
  const events = permitEvents('housing', bases.map(row => ({ row, bjd: '10900', actionDetail: linked.get(row) })), {}, '2026-01-01', '2026-12-31');
  assert.equal(events.length, 4);
  assert.deepEqual(references, []);
  for (const event of events) {
    assert.equal(event.actionDetail, event.registerId === b ? '경비실 · 경미한 증축 · 88 → 96.5㎡' : '비내력벽 철거');
    assert.equal(event.stage, event.day === '2026-03-17' ? '사용검사 기록' : '승인 기록');
  }
});

test('missing, ambiguous, imprecise or cross-parcel IDs never attach an action to a date', () => {
  const base = { ...parcel, ...dates, mgmHsrgstPk: b };
  const action = { ...parcel, mgmHsrgstPk: b, actGbCdNm: '증설', crtnDay: '20260223' };
  for (const [basis, actions] of [
    [[base], [{ ...action, mgmHsrgstPk: a }]], [[base], [{ ...action, ji: '0001' }]],
    [[base, { ...base, rnum: 2 }], [action]], [[base], [action, { ...action, rnum: 2 }]],
    ...[undefined, '', 0, '1.0000000000000003e+21', Number(b)].map(id => [[{ ...base, mgmHsrgstPk: id }], [{ ...action, mgmHsrgstPk: id }]]),
  ]) {
    const { linked, references } = linkHousingActions(basis, actions);
    assert.equal(linked.size, 0);
    assert.equal(references.length, actions.length);
    assert.equal(references[0].createdDay, '2026-02-23');
  }
});

test('legacy housing publications retain all dated rows without claiming original project approval', () => {
  const old = { version: 1, events: ['사업계획 승인', '사업계획 승인', '착공', '사용검사'].map(stage => ({ day: '2026-02-23', stage })) };
  assert.deepEqual(housingPublication(old).events.map(r => r.stage), ['승인 기록', '승인 기록', '착공 기록', '사용검사 기록']);
  assert.equal(old.events[0].stage, '사업계획 승인');
});

test('parcel history reads all pages, normalizes the legacy district, and keeps unlinked actions undated', async () => {
  const basic = [{ ...parcel, ...dates, mgmHsrgstPk: a }, { ...parcel, ...dates, mgmHsrgstPk: b, platGbCd: '1' }];
  const acts = [{ ...parcel, sigunguCd: '29110', mgmHsrgstPk: a, actGbCdNm: '증설' },
    { ...parcel, actGbCdNm: '비내력벽 철거', crtnDay: '20260223' }];
  const result = await loadHousingPermitHistory({ ...parcel, sigunguCd: '29110' }, async (op, query, page) => {
    assert.equal(query.bun, '1869');
    return { items: [(op === 'getHpBasisOulnInfo' ? basic : acts)[page - 1]], totalCount: 2 };
  }, '2026-11-29');
  assert.deepEqual(result.events.map(r => [r.day, r.actionDetail]), [['2026-03-17', '증설'], ['2026-02-23', '증설']]);
  assert.deepEqual(result.references, [{ address: parcel.platPlc, detail: '비내력벽 철거', createdDay: '2026-02-23' }]);
});

test('a failed action endpoint does not hide a parcel’s basic housing history', async () => {
  const result = await loadHousingPermitHistory(parcel, async op => {
    if (op === 'getHpActOulnInfo') throw new Error('HTTP 503');
    return { items: [{ ...parcel, ...dates }], totalCount: 1 };
  }, '2026-11-29');
  assert.equal(result.basisUnavailable, false);
  assert.equal(result.actionsUnavailable, true);
  assert.equal(result.events.length, 2);
  assert.ok(result.events.every(r => !r.actionDetail));
});

test('a panel retry only reloads the failed source and joins it with the successful one', async () => {
  const completed = new Map();
  const calls = [];
  let actionAvailable = false;
  async function fetchPage(op) {
    calls.push(op);
    if (op === 'getHpBasisOulnInfo') {
      return { items: [{ ...parcel, ...dates, mgmHsrgstPk: a }], totalCount: 1 };
    }
    if (!actionAvailable) throw new Error('HTTP 502');
    return { items: [{ ...parcel, mgmHsrgstPk: a, actGbCdNm: '증축', fcNm: '경비실' }], totalCount: 1 };
  }
  const load = () => loadHousingPermitHistory(parcel, fetchPage, '2026-11-29', completed);
  const first = await load();
  assert.equal(first.actionsUnavailable, true);
  assert.equal(first.events.length, 2);
  actionAvailable = true;
  const second = await load();
  assert.equal(second.actionsUnavailable, false);
  assert.deepEqual(second.events.map(r => r.actionDetail), ['경비실 · 증축', '경비실 · 증축']);
  assert.deepEqual(calls, ['getHpBasisOulnInfo', 'getHpActOulnInfo', 'getHpActOulnInfo']);
});
