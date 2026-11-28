import test from 'node:test';
import assert from 'node:assert/strict';
import { buildingFeaturesResponse, findExactGisAttributes } from '../api/vworld-bld.js';

test('GIS building list filters neighboring parcels and permits exact string IDs only', () => {
  const pnu = '1221010900116480000';
  const a = { pnu, gis_idntfc_no:'1973193508931846514400000000', ground_floor_co:1, strct_code:'11' };
  const b = { pnu, gis_idntfc_no:'1973193500541846455500000000' };
  const payload = buildingFeaturesResponse([a,b,{ ...a,pnu:'1221010900116490000' }], '2911010900116480000');
  assert.deepEqual(payload.features,[a,b]);
  assert.equal(findExactGisAttributes(payload,a.gis_idntfc_no),a);
  assert.equal(findExactGisAttributes(payload,Number(a.gis_idntfc_no)),null);
  assert.equal(findExactGisAttributes(payload,'missing'),null);
  assert.equal(findExactGisAttributes(buildingFeaturesResponse([a,a],pnu),a.gis_idntfc_no),null);
  assert.equal(findExactGisAttributes(buildingFeaturesResponse([a,...Array(49).fill(b)],pnu),a.gis_idntfc_no),null);
});
