import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRegistrySupplement, selectParcelTitles } from '../area-registry.js';

const f = {id:'outline',properties:{ pnu:'1221010900116480000',year:1973,purpose:'단독주택' }};
const r = {sigunguCd:'29110',bjdongCd:'10900',platGbCd:'0',bun:'1648',ji:'0000',useAprDay:'19730122',mainPurpsCd:'01000',mainAtchGbCd:'0',grndFlrCnt:1,strctCdNm:'벽돌구조'};

test('one compatible outline and registry title fill only missing attributes',()=>{
  assert.deepEqual(buildRegistrySupplement([f],[r]),{outline:{floors:1,structure:'벽돌구조'}});
  assert.deepEqual(buildRegistrySupplement([{ ...f,properties:{...f.properties,floors:1}}],[r]),{outline:{structure:'벽돌구조'}});
});

test('ambiguous parcels, purpose or year mismatches, conflicts and attachments are not filled',()=>{
  assert.deepEqual(buildRegistrySupplement([f,{...f,id:'second'}],[r]),{});
  assert.deepEqual(buildRegistrySupplement([f],[r,{...r,mainAtchGbCd:'1'}]),{});
  assert.deepEqual(buildRegistrySupplement([{...f,properties:{...f.properties,floors:2}}],[r]),{});
  for (const other of [{useAprDay:'19740122'},{mainPurpsCd:'02000'},{mainAtchGbCd:'1'},{ji:'0001'}]) {
    assert.deepEqual(buildRegistrySupplement([f],[{...r,...other}]),{});
  }
});

test('verified snapshot counts the title at 계림동 1648 once for both outlines', () => {
  const read = path => JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url)));
  const snapshot = read('area-registry.json');
  const manifest = read('figure-ground/manifest.json');
  if (snapshot.footprintVersion !== manifest.generatedAt) return;
  const rows = read('figure-ground/cells/x04-y09.geojson').features.filter(x=>x.properties.pnu===f.properties.pnu).map(feature=>({feature}));
  assert.equal(rows.length,2);
  assert.deepEqual(selectParcelTitles(rows,snapshot.parcels),{total:1,matched:1,rows:[[1,'벽돌구조']]});
  assert.ok(rows.every(({feature})=>!snapshot.records[feature.id]));
});

test('multi-building parcels require mutually unique year and purpose, including known outlines', () => {
  const other = { id:'other', properties:{ ...f.properties, year:1980 } };
  const title = { ...r, useAprDay:'19800122', grndFlrCnt:2 };
  assert.deepEqual(buildRegistrySupplement([f,other],[r,title]), {
    outline:{floors:1,structure:'벽돌구조'}, other:{floors:2,structure:'벽돌구조'},
  });
  assert.deepEqual(buildRegistrySupplement([f,{...other,properties:{...other.properties,year:null}}],[r,title]),{});
  assert.deepEqual(buildRegistrySupplement([f],[r,{...title,useAprDay:''}]),{});
  assert.deepEqual(buildRegistrySupplement([f,{...other,properties:{...f.properties,floors:1,structure:'벽돌구조'}}],[r]),{});
});
