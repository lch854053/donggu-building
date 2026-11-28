import { ageCounts, ageLabels, buildingCategory, categoryCounts, distance, intersects, polygonIsValid, recentDemolition, selectRows, selectionBounds } from './map-area-data.js';

const dir = '/data/figure-ground/';
const lngLat = ({lng, lat}) => [lng, lat];
const latLng = ([lng, lat]) => [lat, lng];
const pnuKey = pnu => String(pnu || '').replace(/^12210/, '29110');
const number = n => n.toLocaleString('ko-KR');
const shapeStyle = {color:'#3075ba', weight:3, dashArray:'8 6', fillOpacity:0.22, interactive:false};
const buildingDimensions = [['structure', '주구조'], ['purpose', '주용도']];

async function json(path, signal) {
  const res = await fetch(path, {signal});
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
  return res.json();
}

async function pool(items, limit, fn, signal) {
  let i = 0;
  const results = [];
  await Promise.all(Array.from({length:Math.min(limit, items.length)}, async () => {
    while (i < items.length) {
      signal.throwIfAborted();
      const index = i++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}

async function demolition(shape, bounds, today, api, signal) {
  const legal = await json('/bjd_bounds.json', signal);
  const districts = Object.entries(legal).filter(([, d]) => intersects(bounds, d.b)).map(([key]) => key);
  let failed = 0;
  const records = new Map();
  await pool(districts, 3, async bjd => {
    for (let page = 1, loaded = 0; page <= 100; page++) {
      signal.throwIfAborted();
      const {items, totalCount, error} = await api.fetchDemolDong(bjd, page);
      if (error || !Number.isFinite(totalCount) || (!items.length && loaded < totalCount)) { failed++; break; }
      for (const raw of items) {
        const row = api.mergeDemol(raw, bjd);
        if (recentDemolition(row, today)) {
          row.pnu = /^\d{1,4}$/.test(String(raw.bun ?? '')) && Number(raw.bun) > 0 ? `29110${bjd}1${row.bun}${row.ji}` : '';
          records.set(api.demolDedupeKey(row), row);
        }
      }
      loaded += items.length;
      if (loaded >= totalCount) break;
      if (page === 100) failed++;
    }
  }, signal);

  const pnus = [...new Set([...records.values()].map(r => r.pnu).filter(Boolean))];
  const batches = Array.from({length:Math.ceil(pnus.length / 20)}, (_, i) => pnus.slice(i * 20, (i + 1) * 20));
  const parcels = new Map();
  await pool(batches, 2, async batch => {
    try {
      const got = await json(`/api/vworld-parcel?pnus=${batch.join(',')}`, signal);
      for (const feature of got.features) if (feature.geometry) parcels.set(pnuKey(feature.properties.pnu), feature.geometry);
    } catch (err) { signal.throwIfAborted(); }
  }, signal);
  const rows = [...records.values()].map(row => ({...row, geometry:parcels.get(row.pnu)}));
  return {hits:selectRows(rows, shape, () => null), failed, missing:rows.filter(row => !row.geometry).length};
}

export async function analyze(shape, api, signal) {
  const bounds = selectionBounds(shape);
  const today = new Date();
  const [buildings, vacant, apt, demolished] = await Promise.allSettled([
    (async () => {
      const manifest = await json(`${dir}manifest.json`, signal);
      const cells = manifest.cells.filter(cell => intersects(bounds, cell.bounds));
      let failed = 0;
      const files = await pool(cells, 5, async cell => {
        try {
          const {features} = await json(dir + cell.file, signal);
          if (!Array.isArray(features)) throw new Error('격자 형식 오류');
          return features;
        }
        catch (err) { signal.throwIfAborted(); failed++; return []; }
      }, signal);
      if (cells.length && failed === cells.length) throw new Error('격자 조회 실패');
      return {hits:selectRows(files.flat(), shape, r => r.id || r.properties?.id), failed, manifest};
    })(),
    json('/vacant_geo.json', signal).then(rows => selectRows(rows, shape, r => pnuKey(r.pnu))),
    json('/apt_geo.json', signal).then(rows => selectRows(rows.filter(r => r.kind !== '오피스텔'), shape,
      r => r.kaptCode || (r.pnu ? `${pnuKey(r.pnu)}:${r.complexNm || ''}` : ''))),
    demolition(shape, bounds, today, api, signal),
  ]);
  signal.throwIfAborted();
  return {shape, today, buildings:buildings.value, vacant:vacant.value, apt:apt.value, demolished:demolished.value};
}

function resultSummary(result) {
  const {buildings, vacant, apt, demolished, today} = result;
  const ages = buildings ? ageCounts(buildings.hits, today.getFullYear()) : null;
  const old = ages ? ages[3] + ages[4] : null;
  const known = ages ? buildings.hits.length - ages[5] : 0;
  const coverage = [
    buildings ? `${buildings.manifest.source || '건물윤곽 데이터'}${buildings.manifest.sourceDate ? ` (기준 ${buildings.manifest.sourceDate})` : ''}` + (buildings.failed ? ` · 격자 ${buildings.failed}개 조회 실패` : '') : '건축물 조회 실패',
    vacant ? '빈집 지도 데이터 · 필지 기준' : '빈집 조회 실패',
    apt ? '공동주택 지도 데이터 · 오피스텔 제외' : '공동주택 조회 실패',
    demolished ? `철거·멸실관리대장 · 일반지번만 조회 · 좌표 미확인 ${number(demolished.missing)}건 제외${demolished.failed ? ` · ${demolished.failed}개 조회 구간 실패` : ''}` : '철거·멸실 조회 실패',
  ];
  const categories = buildings ? buildingDimensions.map(([key, label]) => [label, categoryCounts(buildings.hits, key)]) : [];
  return {ages, coverage, categories, metrics:[
    ['전체 건축물', buildings?.hits.length, '동', buildings?.failed],
    ['30년 이상 노후 건축물', old, '동', buildings?.failed],
    ['노후 건축물 비율', known ? (old / known * 100).toFixed(1) : null, '%', buildings?.failed],
    ['확인된 빈집', vacant?.length, '개소'],
    ['공동주택', apt?.length, '개 단지'],
    ['최근 5년 철거·멸실', demolished && (demolished.hits.length || !(demolished.failed || demolished.missing) ? demolished.hits.length : null), '건', demolished && (demolished.failed || demolished.missing)],
  ]};
}

function metricValue(value, unit, partial) {
  return value == null ? '집계 불가' : `${number(value)}${unit}${partial ? ' (일부)' : ''}`;
}

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

const method = '지도에 위치가 등록된 자료 중 건물·필지 외곽 범위의 중심점이 구역 안에 있는 항목을 집계합니다. 노후 비율은 승인연도가 확인된 건축물을 기준으로 계산합니다.';

function exportResult(result, summary) {
  const {XLSX} = window;
  if (!XLSX) throw new Error('엑셀 도구를 불러오지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.');
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  const {shape, today, buildings, vacant, apt, demolished} = result;
  const pointRows = (hits, columns) => hits.map(({row, point}) => [...columns(row), ...point]);
  add('요약', [['구역 유형', shape.type === 'circle' ? '원형' : '다각형'], ['조회일', today.toLocaleDateString('ko-KR')],
    ['반경(m)', shape.radius ?? ''], ['집계 기준', method], ...summary.coverage.map(v => ['자료 범위', v]), [], ['지표', '결과'],
    ...summary.metrics.map(([label, value, unit, partial]) => [label, metricValue(value, unit, partial)])]);
  add('구역 좌표', [['경도', '위도'], ...(shape.points || [shape.center])]);
  if (summary.ages) add('노후도 분포', [['구간', '동'], ...ageLabels.map((label, i) => [label, summary.ages[i]])]);
  for (const [label, counts] of summary.categories) add(`${label} 분포`, [[label, '동'], ...counts]);
  if (buildings) add('건축물', [['ID', 'PNU', ...buildingDimensions.map(([, label]) => label), '승인연도', '경도', '위도'],
    ...pointRows(buildings.hits, r => [r.id, r.properties?.pnu, ...buildingDimensions.map(([key]) => buildingCategory(r.properties, key)), r.properties?.year])]);
  if (vacant) add('빈집', [['PNU', '지번', '등급', '경도', '위도'], ...pointRows(vacant, r => [r.pnu, r.jibun, r.grade])]);
  if (apt) add('공동주택', [['PNU', '단지', '구분', '경도', '위도'], ...pointRows(apt, r => [r.pnu, r.complexNm, r.kind])]);
  if (demolished) add('철거·멸실', [['PNU', '지번', '구분', '멸실일', '철거종료일', '철거시작일', '경도', '위도'], ...pointRows(demolished.hits, r => [r.pnu, r.platPlc, r.demolGb, r.extngDay, r.endDay, r.strtDay])]);
  XLSX.writeFile(wb, `구역_종합분석_${today.toISOString().slice(0, 10)}.xlsx`);
}

function distribution(title, rows, empty, tone = name => name === '미확인' ? ' area-bar-5' : '') {
  const chart = node('section', null, 'area-chart');
  chart.append(node('h3', title));
  if (!rows.length) chart.append(node('p', empty, 'area-method'));
  const max = Math.max(1, ...rows.map(([, count]) => count));
  for (const [i, [label, count]] of rows.entries()) {
    const row = node('div', null, 'area-bar-row');
    const track = node('div', null, 'area-bar-track');
    track.setAttribute('aria-hidden', 'true');
    const bar = node('span', null, `area-bar${tone(label, i)}`);
    bar.style.width = `${count / max * 100}%`;
    track.append(bar);
    row.append(node('span', label), track, node('strong', `${number(count)}동`));
    chart.append(row);
  }
  return chart;
}

function renderResult(container, result, status) {
  const summary = resultSummary(result);
  const grid = node('dl', null, 'area-metrics');
  for (const [label, value, unit, partial] of summary.metrics) {
    const item = node('div');
    item.append(node('dt', label), node('dd', metricValue(value, unit, partial)));
    grid.append(item);
  }
  const chart = distribution('건축물 노후도 분포', summary.ages?.map((count, i) => [ageLabels[i], count]) ?? [],
    '건축물 데이터를 불러오지 못했습니다.', (_, i) => ` area-bar-${i}`);
  const breakdowns = summary.categories.map(([label, counts]) => {
    const section = distribution(`${label} 분포`, counts, '선택 구역에 집계된 건축물이 없습니다.');
    section.classList.add('area-breakdown');
    if (label === '주용도') section.append(node('p', '기타에는 원본 데이터에서 분류되지 않은 건물이 포함될 수 있습니다.', 'area-chart-note'));
    return section;
  });
  const sources = node('details', null, 'area-sources');
  sources.open = !result.buildings || !result.vacant || !result.apt || !result.demolished || !!result.buildings?.failed || !!result.demolished?.failed || !!result.demolished?.missing;
  sources.append(node('summary', '데이터 출처 및 집계 범위'));
  const list = node('ul');
  summary.coverage.forEach(source => list.append(node('li', source)));
  sources.append(list);
  const content = [node('p', method, 'area-method'), grid, chart, ...breakdowns];
  const exports = node('div', null, 'area-exports');
  const download = node('button', '분석 결과 엑셀 다운로드');
  download.type = 'button';
  download.onclick = () => {
    try { exportResult(result, summary); }
    catch (err) { status.textContent = err.message; }
  };
  download.disabled = !result.buildings && !result.vacant && !result.apt && !result.demolished;
  const pdf = node('button', 'PDF 리포트 다운로드', 'area-pdf');
  pdf.type = 'button';
  pdf.disabled = download.disabled;
  const pdfStatus = node('p', '', 'area-chart-note');
  pdfStatus.setAttribute('role', 'status');
  pdf.onclick = async () => {
    pdf.disabled = true;
    pdfStatus.textContent = '구역 지도와 분석 결과로 PDF를 만드는 중입니다…';
    try {
      const {buildAreaPdf} = await import('./map-area-report.js');
      const blob = await buildAreaPdf(result, {
        method, coverage:summary.coverage,
        metrics:summary.metrics.map(([label, value, unit, partial]) => [label, metricValue(value, unit, partial)]),
        charts:[['건축물 노후도 분포', summary.ages?.map((count, i) => [ageLabels[i], count, {3:'#ce914f', 4:'#b06250', 5:'#818991'}[i]]) ?? []],
          ...summary.categories.map(([label, rows]) => [`${label} 분포`, rows.map(([name, count]) => [name, count, name === '미확인' ? '#818991' : null])])],
      });
      if (!pdf.isConnected || container.hidden) return;
      const url = URL.createObjectURL(blob);
      const link = node('a');
      link.href = url;
      link.download = `구역_종합분석_${result.today.toISOString().slice(0, 10)}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      pdfStatus.textContent = 'PDF 다운로드를 시작했습니다.';
    } catch {
      pdfStatus.textContent = 'PDF를 만들지 못했습니다. 다시 시도해 주세요.';
    } finally { pdf.disabled = false; }
  };
  exports.append(download, pdf, pdfStatus);
  container.replaceChildren(...content, sources, exports);
  container.hidden = false;
}

export function mountAreaPanel(api) {
  const {L, bounds, center, zoom, addBasemap} = api;
  const panel = document.querySelector('#map-sub-area');
  const find = selector => panel.querySelector(selector);
  const map = L.map(find('#area-map'), {maxBounds:bounds, maxBoundsViscosity:0.9, maxZoom:19,
    minZoom:13, doubleClickZoom:false}).setView(center, zoom);
  addBasemap(map);
  map.attributionControl.addAttribution('VWorld');
  const drawing = L.layerGroup().addTo(map);
  const footprintPane = map.createPane('areaFootprints');
  footprintPane.style.zIndex = '390'; // Above the basemap, below the selection outline.
  const matches = L.geoJSON(null, {
    pane:'areaFootprints', renderer:L.canvas({pane:'areaFootprints'}), bubblingMouseEvents:false,
    filter:feature => ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type),
    style:{color:'#164365', weight:1, opacity:0.95, fillColor:'#77c5ff', fillOpacity:0.75},
    onEachFeature(feature, layer) {
      layer.bindPopup(() => {
        const details = node('dl', null, 'area-building-popup');
        for (const [key, label] of buildingDimensions) {
          details.append(node('dt', label), node('dd', buildingCategory(feature.properties, key)));
        }
        return details;
      });
    },
  }).addTo(map);
  const status = find('.area-status');
  const results = find('.area-results');
  const radius = find('.area-radius input');
  const run = find('[data-action="run"]');
  let type = 'polygon', points = [], origin = null, controller = null, locked = false;
  const validRadius = () => radius.value !== '' && radius.validity.valid;

  function draw() {
    drawing.clearLayers();
    if (type === 'polygon') {
      if (points.length > 1) (points.length > 2 ? L.polygon : L.polyline)(points.map(latLng), shapeStyle).addTo(drawing);
      for (const point of points) L.circleMarker(latLng(point), {radius:5, color:shapeStyle.color, fillColor:'#fff', fillOpacity:1, interactive:false}).addTo(drawing);
    } else if (origin) {
      if (validRadius()) L.circle(latLng(origin), {...shapeStyle, radius:Number(radius.value)}).addTo(drawing);
      L.circleMarker(latLng(origin), {radius:5, color:shapeStyle.color, fillColor:'#fff', fillOpacity:1, interactive:false}).addTo(drawing);
    }
    find('.area-radius').hidden = type !== 'circle';
    find('.area-help').textContent = type === 'polygon'
      ? `꼭짓점을 순서대로 선택한 뒤 구역 분석을 눌러 주세요. (선택 ${points.length}개)`
      : origin ? '반경을 입력하거나 지도에서 원의 가장자리를 선택한 뒤 분석하세요.' : '지도에서 원의 중심을 선택하세요.';
    run.disabled = type === 'polygon' ? points.length < 3 : !origin || !validRadius();
    find('[data-action="undo"]').disabled = type === 'polygon' ? !points.length : !origin;
  }

  function clearResult() {
    controller?.abort();
    controller = null;
    status.textContent = '';
    results.hidden = true;
    matches.clearLayers();
  }

  function choose(point) {
    clearResult();
    if (locked) { points = []; origin = null; locked = false; }
    if (type === 'polygon') {
      if (points.length >= 100) { status.textContent = '꼭짓점은 최대 100개까지 선택할 수 있습니다.'; return; }
      points.push(point);
    } else if (!origin) origin = point;
    else radius.value = Math.max(1, Math.min(20000, Math.round(distance(origin, point))));
    draw();
  }

  map.on('click', e => choose(lngLat(e.latlng)));
  find('[data-action="center"]').onclick = () => choose(lngLat(map.getCenter()));
  panel.querySelectorAll('[data-shape]').forEach(button => button.onclick = () => {
    if (button.dataset.shape === type) return;
    type = button.dataset.shape;
    panel.querySelectorAll('[data-shape]').forEach(b => b.setAttribute('aria-pressed', b === button));
    find('[data-action="reset"]').click();
  });
  find('[data-action="reset"]').onclick = () => { clearResult(); points = []; origin = null; locked = false; radius.value = 500; draw(); };
  find('[data-action="undo"]').onclick = () => { clearResult(); points.pop(); origin = null; locked = false; draw(); };
  radius.oninput = () => { clearResult(); locked = false; draw(); };
  run.onclick = async () => {
    const shape = type === 'polygon' ? {type, points:[...points]} : {type, center:origin, radius:Number(radius.value)};
    if (type === 'polygon' && !polygonIsValid(points)) {
      status.textContent = '면적이 있고 선이 서로 교차하지 않는 다각형을 그려 주세요.';
      return;
    }
    clearResult();
    locked = true;
    const active = controller = new AbortController();
    run.disabled = true;
    status.textContent = '구역 안의 건축물·주거 현황을 집계하고 있습니다. 철거·멸실 자료 조회는 시간이 걸릴 수 있습니다.';
    try {
      const result = await analyze(shape, api, active.signal);
      renderResult(results, result, status);
      matches.addData(result.buildings?.hits.map(({row}) => row) ?? []);
      const shown = matches.getLayers().length;
      status.textContent = result.buildings
        ? `지도에 건물 윤곽 ${number(shown)}동을 표시했습니다.${shown ? ' 건물을 누르면 주구조와 주용도를 볼 수 있습니다.' : ''}${result.buildings.failed ? ' 일부 건물 데이터는 조회하지 못했습니다.' : ''}`
        : !result.vacant && !result.apt && !result.demolished
          ? '자료를 불러오지 못했습니다. 다시 분석해 주세요.' : '집계가 완료되었으나 건물 윤곽 데이터는 불러오지 못했습니다.';
    } catch (err) {
      if (!active.signal.aborted) status.textContent = '분석하지 못했습니다. 다시 시도해 주세요.';
    } finally {
      if (controller === active) { controller = null; draw(); }
    }
  };
  draw();
  return map;
}
