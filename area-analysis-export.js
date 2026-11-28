export function saveMapImage(result, colors) {
  // Export vector geometry only, as in Figure-Ground; avoids tile/license/CORS dependencies.
  const canvas = document.createElement('canvas');
  canvas.width = 1450; canvas.height = 1100;
  const ctx = canvas.getContext('2d'), t = globalThis.turf;
  const mercator = ([x,y]) => [x, Math.log(Math.tan(Math.PI/4 + Math.max(-85, Math.min(85,y))*Math.PI/360))*180/Math.PI];
  const [x0,y0,x1,y1] = t.bbox(result.selection);
  const [west,south] = mercator([x0,y0]), [east,north] = mercator([x1,y1]);
  const scale = Math.min(1320/(east-west), 640/(north-south));
  const plot = p => { const [x,y] = mercator(p); return [725+(x-(east+west)/2)*scale, 425-(y-(north+south)/2)*scale]; };
  ctx.fillStyle = '#fffdf8'; ctx.fillRect(0,0,1450,1100);
  ctx.fillStyle = '#f4f1ea'; ctx.fillRect(42,93,1366,665);
  function polygon(g, color, alpha, width) {
    if (g.type === 'Point') {
      ctx.beginPath(); ctx.arc(...plot(g.coordinates),4,0,Math.PI*2); ctx.fillStyle=color; ctx.fill(); return;
    }
    ctx.beginPath();
    for (const poly of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) for (const ring of poly) {
      ctx.moveTo(...plot(ring[0])); for (const p of ring.slice(1)) ctx.lineTo(...plot(p)); ctx.closePath();
    }
    ctx.fillStyle = color; ctx.globalAlpha = alpha; ctx.fill('evenodd'); ctx.globalAlpha = 1;
    if (width) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
  }
  ctx.save(); ctx.beginPath(); ctx.rect(42,93,1366,665); ctx.clip();
  polygon(result.selection.geometry, colors.zone, .15, 3);
  for (const r of result.records.rows) polygon(r.feature.geometry, colors.building, .75, 0);
  for (const r of result.vacant?.rows || []) polygon(r.geometry, colors.vacant, .6, 1);
  ctx.restore();
  const text = (value,x,y,size = 20) => { ctx.fillStyle='#15263b';ctx.font=`${size}px system-ui, sans-serif`;ctx.fillText(value,x,y); };
  text('동구 구역 종합분석',42,56,36);
  text('분석지도 · 전체 결과 · 북쪽 ↑',1010,56,20);
  [['선택 영역',colors.zone],['표제부 대표점',colors.building],['공개 빈집 위치',colors.vacant]].forEach(([label,color],i) => {
    ctx.fillStyle=color;ctx.fillRect(42+i*230,780,15,15);text(label,66+i*230,794);
  });
  result.cards.forEach(([label,value],i) => text(`${label}: ${value}`,42+(i%3)*457,833+Math.floor(i/3)*32,19));
  text(`분석 일시: ${result.now.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} (KST) · ${result.coverage}`,42,967,16);
  let line = '', y = 995;
  ctx.font = '16px system-ui, sans-serif';
  for (const word of result.sources.split(' ')) {
    if (ctx.measureText(`${line} ${word}`).width > 1366) { text(line,42,y,16); y += 23; line = word; }
    else line += `${line ? ' ' : ''}${word}`;
  }
  text(line,42,y,16);
  text('선택 영역 전체 면적 · 주소·지번 대표점 기준 · 배경지도 미포함',42,y+25,16);
  canvas.toBlob(blob => {
    if (!blob) { document.getElementById('aa-status').textContent = 'PNG 파일을 생성하지 못했습니다.'; return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = `동구_구역종합분석_${result.now.toISOString().slice(0,10)}.png`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
}
