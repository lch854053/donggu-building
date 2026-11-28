import {selectionBounds} from './map-area-data.js';

const W = 794, H = 1123, M = 48, CW = W - M * 2;
const ink = '#15263b', muted = '#3a5573', blue = '#1d5e8c';
const fmt = n => n.toLocaleString('ko-KR');
const encoder = new TextEncoder();

// Each A4 page is a high-resolution JPEG so Korean rendering uses browser fonts.
export function makePdf(images, width, height) {
  const parts = [], offsets = [0];
  let length = 0;
  const append = value => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(bytes); length += bytes.byteLength;
  };
  const object = (id, ...body) => {
    offsets[id] = length;
    append(`${id} 0 obj\n`); body.forEach(append); append('\nendobj\n');
  };
  append('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  images.forEach((image, i) => {
    const id = 3 + i * 3;
    const draw = 'q 595.28 0 0 841.89 0 0 cm /PageImage Do Q\n';
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /PageImage ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.byteLength} >>\nstream\n`, image, '\nendstream');
    object(id + 2, `<< /Length ${draw.length} >>\nstream\n${draw}endstream`);
  });
  const xref = length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets.slice(1).forEach(offset => append(`${String(offset).padStart(10, '0')} 00000 n \n`));
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, {type:'application/pdf'});
}

const world = ([lng, lat]) => [256 * (lng + 180) / 360, 128 * (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI)];

export function mapFrame(shape, width, height) {
  const [w, s, e, n] = selectionBounds(shape);
  const [west, north] = world([w, n]), [east, south] = world([e, s]);
  const zoom = Math.max(0, Math.min(19, Math.floor(Math.log2(Math.min((width - 48) / (east - west), (height - 48) / (south - north))))));
  const scale = 2 ** zoom;
  const left = (west + east) / 2 * scale - width / 2;
  const top = (north + south) / 2 * scale - height / 2;
  const tiles = [];
  for (let y = Math.floor(top / 256); y <= Math.floor((top + height) / 256); y++) {
    for (let x = Math.floor(left / 256); x <= Math.floor((left + width) / 256); x++) tiles.push({x, y, dx:x * 256 - left, dy:y * 256 - top});
  }
  return {zoom, tiles, point(coord) { const [x, y] = world(coord); return [x * scale - left, y * scale - top]; }};
}

async function tile(layer, zoom, x, y, signal) {
  try {
    const response = await fetch(`/api/vworld-tile?layer=${layer}&z=${zoom}&y=${y}&x=${x}`, {signal});
    if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('image/')) return null;
    return await createImageBitmap(await response.blob());
  } catch { return null; }
}

async function drawMap(ctx, y, result) {
  const height = 380;
  const {shape} = result;
  const {zoom, tiles, point} = mapFrame(shape, CW, height);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  let layers;
  try {
    layers = await Promise.all(['Satellite', 'Hybrid'].map(layer => Promise.all(tiles.map(t => tile(layer, zoom, t.x, t.y, controller.signal)))));
  } finally { clearTimeout(timer); }
  const available = layers[0].filter(Boolean).length;
  ctx.save();
  ctx.translate(M, y);
  ctx.beginPath(); ctx.rect(0, 0, CW, height); ctx.clip();
  ctx.fillStyle = '#e9efed'; ctx.fillRect(0, 0, CW, height);
  for (const images of layers) images.forEach((image, i) => {
    if (!image) return;
    if (images === layers[0] || layers[0][i]) ctx.drawImage(image, tiles[i].dx, tiles[i].dy);
    image.close();
  });
  function ring(coords) {
    coords.forEach((coord, i) => i ? ctx.lineTo(...point(coord)) : ctx.moveTo(...point(coord)));
    ctx.closePath();
  }
  ctx.fillStyle = '#68b5edbb'; ctx.strokeStyle = '#244f71'; ctx.lineWidth = 0.55;
  for (const {row} of result.buildings?.hits ?? []) {
    const g = row.geometry;
    if (g?.type !== 'Polygon' && g?.type !== 'MultiPolygon') continue;
    ctx.beginPath();
    for (const polygon of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) polygon.forEach(ring);
    ctx.fill('evenodd'); ctx.stroke();
  }
  ctx.beginPath();
  if (shape.type === 'polygon') ring(shape.points);
  else {
    const [w, s, e, n] = selectionBounds(shape), [left, top] = point([w, n]), [right, bottom] = point([e, s]);
    ctx.ellipse((left + right) / 2, (top + bottom) / 2, (right - left) / 2, (bottom - top) / 2, 0, 0, 2 * Math.PI);
  }
  ctx.fillStyle = '#2e7bc633'; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
  ctx.lineWidth = 2.5; ctx.strokeStyle = '#2164ad'; ctx.setLineDash([8, 5]); ctx.stroke();
  ctx.restore();
  return available === tiles.length ? (layers[1].every(Boolean) ? '배경지도: VWorld 위성·하이브리드' : '배경지도: VWorld 위성 · 일부 또는 전체 지도 라벨 미수신')
    : available ? '배경지도: VWorld · 일부 타일 미수신' : '배경지도 미수신 · 선택 구역과 확인된 건물 윤곽만 표시';
}

export async function buildAreaPdf(result, {metrics, charts, coverage, method}) {
  await document.fonts?.ready;
  const pages = [];
  let ctx, y;
  const font = '"IBM Plex Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
  function text(value, x, top, size = 15, color = ink, weight = 400, align = 'left') {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.fillText(value, x, top);
  }
  function page(label) {
    const canvas = document.createElement('canvas');
    canvas.width = W * 2; canvas.height = H * 2;
    pages.push(canvas);
    ctx = canvas.getContext('2d'); ctx.scale(2, 2);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = blue; ctx.fillRect(M, 46, CW, 3);
    text('광주 동구  /  구역 종합분석', M, 61, 13, blue, 700);
    text(label, W - M, 61, 13, muted, 400, 'right');
    ctx.fillStyle = '#d9d2c4'; ctx.fillRect(M, H - 61, CW, 1);
    text('건축물·주거 현황 분석', M, H - 46, 12, muted);
    text(String(pages.length).padStart(2, '0'), W - M, H - 46, 12, muted, 700, 'right');
    y = 94;
  }
  function paragraph(value, size = 14) {
    let line = '';
    for (const char of value) {
      ctx.font = `400 ${size}px ${font}`;
      if (line && ctx.measureText(line + char).width > CW) {
        text(line, M, y, size, muted); y += size + 7; line = '';
      }
      line += char;
    }
    if (line) { text(line, M, y, size, muted); y += size + 7; }
  }
  const {shape, today} = result;
  page('분석 개요');
  text('구역 종합분석 리포트', M, y, 37, ink, 700); y += 60;
  const type = shape.type === 'circle' ? `원형 · 반경 ${fmt(shape.radius)} m` : `다각형 · 꼭짓점 ${shape.points.length}개`;
  paragraph(`조회일 ${today.toLocaleDateString('ko-KR')}  /  ${type}`);
  y += 21;
  text('선택 구역 지도', M, y, 21, ink, 700); y += 34;
  const source = await drawMap(ctx, y, result);
  y += 393;
  paragraph(source, 12);
  paragraph('파란 점선: 분석 경계   /   하늘색 면: 집계에 포함된 건물 윤곽   /   지도 위쪽: 북쪽', 12);
  y += 23;
  text('핵심 지표', M, y, 21, ink, 700); y += 35;
  metrics.forEach(([label, value], i) => {
    const cardWidth = (CW - 10) / 2, x = M + (i % 2) * (cardWidth + 10), top = y + Math.floor(i / 2) * 64;
    ctx.fillStyle = '#f4f2ed'; ctx.fillRect(x, top, cardWidth, 57);
    text(label, x + 13, top + 7, 13, muted);
    text(value, x + 13, top + 25, 19, ink, 700);
  });
  y += Math.ceil(metrics.length / 2) * 64 + 12;
  paragraph(method, 13);

  page('분포 및 자료 범위');
  for (const [title, rows] of charts) {
    const heading = suffix => { text(title + suffix, M, y, 21, ink, 700); y += 35; };
    if (y > 983) page('분포 및 자료 범위');
    heading('');
    if (!rows.length) paragraph(result.buildings ? '선택 구역에 집계된 건축물이 없습니다.' : '건축물 데이터를 불러오지 못했습니다.');
    const max = Math.max(1, ...rows.map(([, count]) => count));
    for (const [name, count, color] of rows) {
      if (y > 1018) { page('분포 및 자료 범위'); heading(' (계속)'); }
      const barX = M + 202, barW = CW - 280;
      text(name, M, y, 13, ink);
      ctx.fillStyle = '#ece9e2'; ctx.fillRect(barX, y + 3, barW, 11);
      ctx.fillStyle = color || '#7195b5'; ctx.fillRect(barX, y + 3, barW * count / max, 11);
      text(`${fmt(count)}동`, W - M, y, 13, ink, 700, 'right');
      y += 23;
    }
    y += 22;
  }
  if (y > 871) page('자료 범위');
  text('데이터 출처 및 집계 범위', M, y, 21, ink, 700); y += 36;
  coverage.forEach(line => paragraph(`• ${line}`, 13));
  const images = await Promise.all(pages.map(page => new Promise((resolve, reject) => {
    page.toBlob(blob => blob ? blob.arrayBuffer().then(bytes => resolve(new Uint8Array(bytes)), reject) : reject(new Error('PDF 페이지 이미지 생성 실패')), 'image/jpeg', 0.95);
  })));
  return makePdf(images, W * 2, H * 2);
}
