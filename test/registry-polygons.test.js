import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pointRecords } from '../registry-points.js';
import { polygonIndex, displayPolygons } from '../registry-polygons.js';

test('address polygons do not change title counts or imply one-to-one matching', () => {
  const read = file => JSON.parse(fs.readFileSync(new URL('../data/'+file, import.meta.url)));
  const snapshot = read('registry-points.json');
  const shapes = read('registry-polygons.json');
  if (snapshot.coordinateVersion !== shapes.version) assert.deepEqual(displayPolygons(polygonIndex(shapes,snapshot.coordinateVersion),pointRecords(snapshot)), []);
  else {
    const rows = pointRecords(snapshot).filter(r=>r.point);
    const groups = displayPolygons(polygonIndex(shapes,snapshot.coordinateVersion),rows);
    assert.ok(groups.length > 10000);
    assert.ok(groups.some(g=>g.rows.length>1));
    assert.ok(groups.every(g=>['Polygon','MultiPolygon'].includes(g.geometry.type)));
    assert.ok(new Set(groups.flatMap(g=>g.rows)).size<=rows.length);
  }
});
