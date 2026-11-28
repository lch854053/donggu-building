import test from 'node:test';
import assert from 'node:assert/strict';
import {selectionBounds} from '../map-area-data.js';
import {makePdf, mapFrame} from '../map-area-report.js';

test('report map fits both selection types and uses the matching tile pixel grid', () => {
  for (const shape of [
    {type:'polygon', points:[[126.91,35.14],[126.94,35.15],[126.92,35.17]]},
    {type:'circle', center:[126.92,35.15], radius:450},
  ]) {
    const [w,s,e,n] = selectionBounds(shape);
    const frame = mapFrame(shape, 698, 380);
    const [left,top] = frame.point([w,n]);
    const [right,bottom] = frame.point([e,s]);
    assert.ok(left >= 23 && top >= 23 && right <= 675 && bottom <= 357);
    assert.ok(frame.tiles.some(t => t.dx <= left && t.dx + 256 >= left && t.dy <= top && t.dy + 256 >= top));
  }
});

test('PDF records byte offsets and embeds an image stream for every page', async () => {
  const pdf = makePdf([Uint8Array.of(255,216,255,217), Uint8Array.of(255,216,255,217)], 2, 2);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const data = bytes.toString('latin1');
  assert.equal(pdf.type, 'application/pdf');
  assert.ok(data.startsWith('%PDF-1.4'));
  assert.match(data, /\/Count 2/);
  assert.equal(data.split('/Filter /DCTDecode /Length 4').length, 3);
  const xref = Number(data.match(/startxref\n(\d+)/)[1]);
  const lines = data.slice(xref).split('\n');
  assert.equal(lines[0], 'xref');
  for (let i = 1; i <= 8; i++) assert.ok(data.startsWith(`${i} 0 obj`, Number(lines[i+2].slice(0,10))));
});
