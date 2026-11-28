import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrapGov, parseBuildingHub } from '../api/_lib/govapi.js';
import { convertPublicRegistryPk } from '../scripts/research/pk-rules.mjs';

test('building HUB retains distinct 22-digit numeric PKs before rounding', () => {
  const source = '{"response":{"header":{"resultCode":"00"},"body":{"totalCount":2,"items":{"item":[{"mgmBldrgstPk":1000000000000001047965,"mgmUpBldrgstPk":1000000000000001047964,"bldgId":2120041680035582,"archArea":46.2,"grndFlrCnt":1},{"mgmBldrgstPk":1000000000000001047966,"bldgId":"00012","bdMgtSn":1221010900116480000000111}]}}}}';
  const old = unwrapGov(source,'test');
  assert.equal(old.items[0].mgmBldrgstPk,old.items[1].mgmBldrgstPk);
  const {items,totalCount} = unwrapGov(source,'test',parseBuildingHub);
  assert.equal(totalCount,2);
  assert.deepEqual(items.map(r=>r.mgmBldrgstPk),['1000000000000001047965','1000000000000001047966']);
  assert.equal(items[0].mgmUpBldrgstPk,'1000000000000001047964');
  assert.equal(items[0].bldgId,'2120041680035582');
  assert.equal(items[0].archArea,46.2);
  assert.equal(items[0].grndFlrCnt,1);
  assert.equal(items[1].bldgId,'00012');
  assert.equal(items[1].bdMgtSn,'1221010900116480000000111');
});

test('published conversion preserves the original serial and rejects unproven bare IDs', () => {
  assert.equal(convertPublicRegistryPk('11000-1000000000000001047965',{},'1'),'1000000000000001047965');
  assert.equal(convertPublicRegistryPk('11000-100225790',{'11000':'1014'},'1'),'10141100225790');
  assert.equal(convertPublicRegistryPk('8700069106',{'29110':'1065'},'1'),null);
  assert.equal(convertPublicRegistryPk('29110-8700069106',{},'1'),null);
});
