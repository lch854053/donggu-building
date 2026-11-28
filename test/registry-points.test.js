import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as turf from '@turf/turf';
import {titleRecord,pointRecords,selectTitles,roadKey} from '../registry-points.js';

test('PK is not numerically coerced; same address does not merge title records',()=>{
  const a=titleRecord({mgmBldrgstPk:'1000000000000000000001',naRoadCd:'122102009007',naUgrndCd:'0',naMainBun:'70',naSubBun:'0'});
  const b={...a,pk:'1000000000000000000002'};
  const snapshot={schema:1,records:[a,b,{...a,pk:'3',roadKey:'missing'}],coordinates:{road:{[roadKey('122102009007','0','70','0')]:[126.93,35.16]},parcel:{}}};
  const rows=pointRecords(snapshot);
  assert.equal(rows[2].point,null);
  assert.deepEqual(selectTitles(turf,rows,turf.bboxPolygon([126.93,35.15,126.94,35.17])).map(r=>r.id),[a.pk,b.pk]);
  assert.throws(()=>pointRecords({...snapshot,records:[a,a]}),/duplicate/);
  assert.throws(()=>titleRecord({mgmBldrgstPk:1e21}),/lossy/);
});

test('real snapshot contains distinct titles and valid shared locations',()=>{
  const s=JSON.parse(readFileSync(new URL('../data/registry-points.json',import.meta.url)));
  const rows=pointRecords(s);
  assert.ok(rows.length>20000);
  assert.ok(rows.filter(r=>r.point).length/rows.length>.6);
  assert.ok(rows.some(r=>r.point==null));
  const complex=rows.filter(r=>r.feature.properties.pnu==='1221010900118690000');
  assert.ok(complex.length>10);
  assert.ok(new Set(complex.filter(r=>r.point).map(r=>String(r.point))).size<complex.length);
  const old=rows.find(r=>r.feature.properties.pnu==='1221010900116480000');
  assert.ok(old);
  assert.equal(old.feature.properties.floors,1);
  assert.equal(old.feature.properties.structure,'벽돌구조');
});
