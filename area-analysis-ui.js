import { UNKNOWN, GROUPS, normalizedPnu, matchingCells, selectionPolygon, selectionCircle, indexBuildings, selectBuildings, buildingValues, summarize, selectLocations, registryParcelParams, parcelRegistryRows } from './area-analysis.js';
import { selectParcelTitles } from './area-registry.js';

const el = id => document.getElementById('aa-' + id);
const fmt = (v, decimals = 0) => v == null ? UNKNOWN : v.toLocaleString('ko-KR', { maximumFractionDigits: decimals });
const measure = v => v >= 1e6 ? `${fmt(v/1e6, 3)} ㎢` : v >= 1e4 ? `${fmt(v/1e4, 2)} ha` : `${fmt(v, 1)} ㎡`;
const unit = (v, suffix, decimals) => v == null ? '산출 불가' : fmt(v, decimals) + suffix;
const titles = { age: '건축물 노후도', purpose: '건축물 용도', structure: '건축물 구조', floors: '건축물 층수' };
const rule = '건물 ID별 윤곽 1건, 도형 위 대표점 포함(경계 포함). 면적은 그린 구역 전체이며 동구 경계로 자르지 않습니다. 빈집과 공동주택은 공개 위치 도형 면적 교차 또는 위치점 포함 기준입니다.';
const caveat = '빈집·단지 도형은 필지 또는 위치 참고용으로 실제 경계와 다를 수 있습니다. 세대수는 전체 포함으로 분류된 공개 도형의 단지 세대수 합계이며, 일부 교차·위치점 단지의 구역 내 세대는 산출하지 않습니다.';
const cache = new Map();
function cached(key, load) {
  if (!cache.has(key)) cache.set(key, load().catch(e => { cache.delete(key); throw e; }));
  return cache.get(key);
}
async function json(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
const load = path => cached(path, () => json(path));
function turfReady() {
  return cached('turf', () => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@turf/turf@7.2.0/turf.min.js';
    script.integrity = 'sha384-ll8qH0IE3im19Dtlr1jtv5fdy+gm+0bx8T4+OYxPeJpc6PO1XLNFnyvdzaKJ78bU';
    script.crossOrigin = 'anonymous';
    script.onload = () => globalThis.turf ? resolve(globalThis.turf) : reject(new Error('Turf unavailable'));
    script.onerror = () => { script.remove(); reject(new Error('Turf download failed')); };
    document.head.append(script);
  }));
}
const root = '/data/figure-ground/';
function getIndex(t, cell, version, supplement) {
  const path = root + cell.file + '?v=' + encodeURIComponent(version || '');
  return cached('index:' + path, async () => {
    const data = await json(path);
    if (data.type !== 'FeatureCollection' || data.features.length !== cell.count) throw new Error('Cell mismatch');
    const features = data.features.map(f => {
      const extra = supplement?.records?.[f.id];
      if (!extra) return f;
      const properties = { ...f.properties };
      const fields = [];
      for (const key of ['floors','structure']) if (!properties[key] && extra[key]) { properties[key] = extra[key]; fields.push(key); }
      return { ...f, properties, registryFields: fields };
    });
    return indexBuildings(t, features);
  });
}
async function indexes(t, manifest, bounds, current, supplement) {
  const cells = matchingCells(manifest, bounds), out = [];
  for (let i = 0; i < cells.length && current(); i += 6) {
    out.push(...await Promise.all(cells.slice(i, i+6).map(c => getIndex(t, c, manifest.generatedAt, supplement))));
  }
  return out;
}

function node(tag, text, parent) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  parent?.append(n);
  return n;
}
function action(label, click, parent) {
  const b = node('button', label, parent);
  b.type = 'button'; b.className = 'ghost'; b.onclick = click;
  return b;
}
function table(parent, headers, rows, sort) {
  const out = node('table', null, parent), head = out.createTHead().insertRow(), body = out.createTBody();
  headers.forEach((text, i) => {
    const th = node('th', null, head); th.scope = 'col';
    if (sort?.handlers[i]) {
      action(text, sort.handlers[i], th);
      if (sort.index === i) th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
    } else th.textContent = text;
  });
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach(value => { const td = tr.insertCell(); if (value instanceof Node) td.append(value); else td.textContent = value ?? UNKNOWN; });
  }
}
const buildingHeaders = ['PNU 지번', '건물명', '주용도 분류', '구조', '지상층', '사용승인연도', '경과연수', '연면적(㎡)', 'PNU', '건물 ID', '표제부 보완 항목'];
const vacantHeaders = ['공개 지번', '등급', '건축연도', '위치 기준'];
const aptHeaders = ['단지명', '유형', '단지 전체 세대수', '사용승인연도', '위치 기준'];
const vacantRow = r => [r.jibun || r.doro, r.grade, r.year || null, r.overlap];
const households = r => Number(r.hhld) > 0 && Number.isInteger(Number(r.hhld)) ? Number(r.hhld) : null;
const aptRow = r => [r.complexNm, r.kind, households(r), /^\d{4}(?:\d{2}){0,2}$/.test(r.useAprDay) ? Number(r.useAprDay.slice(0, 4)) : null, r.overlap];
function buildingRow(r, bjd, year) {
  const p = r.feature.properties, pnu = normalizedPnu(p.pnu), name = pnu && bjd?.[pnu.slice(5,10)]?.name;
  const bun = pnu && Number(pnu.slice(11,15)), ji = pnu && Number(pnu.slice(15));
  const address = name && bun ? `동구 ${name} ${pnu[10] === '2' ? '산' : ''}${bun}${ji ? '-'+ji : ''}` : null;
  const values = buildingValues(p, year);
  return [address, null, values.groups.purpose, p.structure || null, Number(p.floors) > 0 ? Number(p.floors) : null,
    values.age == null ? null : Number(p.year), values.age, null, p.pnu || null, r.id,
    r.feature.registryFields?.map(key => key === 'floors' ? '층수' : '구조').join('·') || '—'];
}

const colors = { zone: '#1d5e8c', building: '#17664f', vacant: '#a4322f', selected: '#c37814' };
let instance;
export function openAnalysis(config) {
  if (instance) { requestAnimationFrame(() => instance.invalidateSize()); return; }
  if (!globalThis.L) { el('status').textContent = '지도 라이브러리를 불러오지 못했습니다.'; return; }
  const map = instance = L.map('aa-map', { preferCanvas: true, doubleClickZoom: false }).setView(config.center, config.zoom);
  const tiles = L.tileLayer('/api/vworld-tile?layer=Base&z={z}&y={y}&x={x}', { attribution: 'VWorld', maxZoom: 19 }).addTo(map);
  tiles.on('tileerror', () => { document.querySelector('.aa-map-panel').classList.add('aa-no-tiles'); });
  tiles.on('tileload', () => { document.querySelector('.aa-map-panel').classList.remove('aa-no-tiles'); });
  L.control.scale({ imperial: false }).addTo(map);
  const status = text => { el('status').textContent = text; };
  const outline = L.featureGroup().addTo(map), buildings = L.featureGroup().addTo(map), pins = L.featureGroup().addTo(map);
  const handles = L.featureGroup().addTo(map), focus = L.featureGroup().addTo(map);
  const shape = { color: colors.zone, weight: 2, fillOpacity: .15, interactive: false };
  const footprint = { color: colors.building, weight: 1, fillOpacity: .48, interactive: false };
  let revision = 0, mode = null, draft = null, vertices = [], center = null, zone = null, result = null, baseline = null;
  let filter = null, page = 0, sortIndex = 9, direction = 1;
  let registryRequest = 0;
  const latLngs = values => values.map(([x,y]) => [y,x]);
  function clearResult() {
    registryRequest++; el('registry').hidden = true; el('registry').replaceChildren();
    revision++; result = null; filter = null; page = 0; buildings.clearLayers(); pins.clearLayers(); focus.clearLayers();
    el('results').hidden = true; el('kpis').replaceChildren(node('p', '구역을 지정하면 결과가 표시됩니다.'));
    el('coverage').textContent = ''; el('charts').replaceChildren(); el('comparison').replaceChildren();
    el('search').value = '';
  }
  function tools() {
    for (const key of ['polygon', 'circle']) el(key).setAttribute('aria-pressed', mode === key);
    el('radius-tools').hidden = mode !== 'circle';
    el('finish').hidden = el('cancel').hidden = !draft;
    el('finish').disabled = vertices.length < 3;
  }
  function draw() {
    outline.clearLayers(); handles.clearLayers();
    if (zone) L.geoJSON(zone, { style: shape }).addTo(outline);
    if (draft) L.polyline(latLngs(vertices), { ...shape, dashArray: '5 5' }).addTo(outline);
    if (mode !== 'polygon') return;
    vertices.forEach(([x,y], i) => {
      const marker = L.marker([y,x], { draggable: true, title: `꼭짓점 ${i+1}`, alt: `꼭짓점 ${i+1}`, icon: L.divIcon({ className: 'aa-handle', iconSize: [14,14] }) }).addTo(handles);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const next = vertices.map((p,j) => i === j ? [pos.lng,pos.lat] : p);
        if (draft) { vertices = next; draw(); }
        else turfReady().then(t => {
          const polygon = selectionPolygon(t, next);
          if (!polygon) { draw(); status('교차하거나 면적이 없는 도형입니다. 꼭짓점을 원래 위치로 되돌렸습니다.'); return; }
          vertices = next; commit(polygon);
        }).catch(error);
      });
    });
  }
  function error() { status('분석 자료를 불러오지 못했습니다. 구역을 다시 지정해 주세요.'); }
  function reset(next = null) {
    clearResult(); mode = next; draft = next === 'polygon'; vertices = []; center = null; zone = null;
    draw(); tools();
    status(draft ? '지도에서 꼭짓점을 3개 이상 찍고 그리기 완료를 누르세요.' : next === 'circle' ? '지도에서 원의 중심점을 클릭하세요.' : '구역 지정 방식을 선택하세요.');
  }
  async function circular() {
    if (mode !== 'circle' || !center) return;
    const token = revision, t = await turfReady();
    if (mode !== 'circle' || revision !== token) return;
    const circle = selectionCircle(t, center, el('radius').valueAsNumber);
    if (circle) commit(circle);
    else { clearResult(); zone = null; draw(); status('반경을 1~10,000m 사이로 입력하세요.'); }
  }
  map.on('click', e => {
    const p = [e.latlng.lng, e.latlng.lat];
    if (draft && vertices.length < 200) { vertices.push(p); draw(); tools(); }
    else if (mode === 'circle') { center = p; circular().catch(error); }
  });
  el('polygon').onclick = () => reset('polygon');
  el('circle').onclick = () => reset('circle');
  el('reset').onclick = el('cancel').onclick = () => reset();
  el('preset').onchange = () => {
    if (!el('preset').value) { el('radius').focus(); return; }
    el('radius').value = el('preset').value; circular().catch(error);
  };
  el('radius').onchange = () => {
    el('preset').value = ['100','250','500','1000','2000'].includes(el('radius').value) ? el('radius').value : '';
    circular().catch(error);
  };
  el('finish').onclick = async () => {
    const token = revision;
    try {
      const t = await turfReady();
      if (revision !== token || !draft) return;
      const polygon = selectionPolygon(t, vertices);
      if (!polygon) { status('꼭짓점이 겹치거나 선이 교차합니다. 꼭짓점을 옮긴 뒤 다시 완료하세요.'); return; }
      draft = false; tools(); commit(polygon);
    } catch { error(); }
  };

  function commit(selection) {
    clearResult(); zone = selection; draw();
    const token = revision;
    status('선택 구역의 공간 자료를 집계하고 있습니다…');
    analyze(selection, token).catch(() => { if (token === revision) error(); });
  }
  async function analyze(selection, token) {
    const t = await turfReady(), manifest = await load(root+'manifest.json');
    const current = () => token === revision;
    if (!current()) return;
    const optional = path => load(path).catch(() => null);
    const candidate = await optional('/data/area-registry.json');
    const supplement = candidate?.footprintVersion === manifest.generatedAt ? candidate : null;
    if (!current()) return;
    const [indexed, vacantData, aptData, dates, bjd] = await Promise.all([
      indexes(t, manifest, t.bbox(selection), current, supplement), optional('/vacant_geo.json'), optional('/apt_geo.json'),
      optional('/vacantlist_donggu.json'), optional('/bjd_bounds.json'),
    ]);
    if (!current()) return;
    const records = selectBuildings(t, indexed, selection), now = new Date();
    const year = Number(new Intl.DateTimeFormat('en', { year:'numeric', timeZone:'Asia/Seoul' }).format(now));
    const area = t.area(selection), s = summarize(records.rows, year);
    const vacant = Array.isArray(vacantData) ? selectLocations(t, vacantData, selection, 'vacant') : null;
    const apt = Array.isArray(aptData) ? selectLocations(t, aptData, selection, 'apt') : null;
    const full = apt?.rows.filter(r => r.overlap === '전체 포함') || [];
    const known = full.map(households).filter(n => n != null);
    const dateText = [...new Set((dates || []).map(r => r.baseDate).filter(Boolean))].join(', ') || UNKNOWN;
    const backfilled = records.rows.filter(r => r.feature.registryFields?.length).length;
    const registryDates = [...new Set(records.rows.map(r => {
      const code = normalizedPnu(r.feature.properties.pnu)?.slice(5,10);
      return (supplement?.districtDates?.[code] || supplement?.collectedAt)?.slice(0,10);
    }).filter(Boolean))].sort();
    const sources = `건물: ${manifest.source} (${manifest.sourceDate || '기준일 미확인'}, 파일 생성 ${manifest.generatedAt || UNKNOWN}) · ${supplement ? `${supplement.source} 층수·구조 보완 ${fmt(backfilled)}동 (수집일 ${registryDates.join(', ') || supplement.collectedAt.slice(0,10)}, 동일 필지·승인연도·용도로 양쪽에서 유일한 주건축물 매칭${supplement.failedCodes?.length ? `, ${supplement.failedCodes.length}개 법정동 수집 실패` : ''})` : '표제부 보완 자료 없음 또는 윤곽 버전 불일치'} · 빈집: 기존 공개 위치 자료 (목록 기준일 ${dateText}, 위치 자료 별도 기준일 미확인) · 공동주택: 기존 K-APT·공개자료·보완 단지 위치 자료 (기준일 미확인)`;
    const cards = [
      ['분석 대상 면적', measure(area)], ['건축물 윤곽', unit(s.total, '동')],
      ['30년 이상', unit(s.older30, '동'), '30'], ['30년 이상 비율', unit(s.ratio30, '%', 1)],
      ['40년 이상', unit(s.older40, '동'), '40'], ['확인된 빈집 위치', unit(vacant?.rows.length, '건')],
      ['공동주택 단지', unit(apt?.rows.length, '곳')], ['전체 포함 단지 확인 세대', unit(known.length ? known.reduce((a,b)=>a+b,0) : null, '세대')],
      ['건축물 밀도', unit(s.total * 1e6 / area, '동/㎢', 1)], ['평균 경과연수', unit(s.mean, '년', 1)],
    ];
    const coverage = `승인연도 확인 ${fmt(s.known)}/${fmt(s.total)}동 (${unit(s.total ? 100*s.known/s.total : null, '%', 1)}) · 30년 이상 비율 및 평균은 연도 확인 건 기준 · 전체 포함 단지 세대수 확인 ${apt ? `${known.length}/${full.length}곳` : UNKNOWN}`;
    result = { records, s, bjd, vacant, apt, now, year, area, sources, cards, coverage, selection, manifest, supplement };
    el('kpis').replaceChildren();
    cards.forEach(([name, value, age]) => {
      const box = age ? action('', () => setFilter({ key:'threshold', label:`${age}년 이상`, age:Number(age) }), el('kpis')) : node('div', null, el('kpis'));
      box.className = 'aa-kpi'; node('span', name, box); node('strong', value, box);
    });
    el('coverage').textContent = coverage;
    el('sources').textContent = `${sources}. ${rule} ${caveat} 검증 제외: 조회 격자 건물 ${records.invalid}건, 선택 내 중복 ID ${records.duplicates}건, 빈집 ${vacant?.invalid ?? UNKNOWN}건, 단지 ${apt?.invalid ?? UNKNOWN}건.`;
    el('results').hidden = false;
    renderCharts(); locations('vacant', vacant, vacantHeaders, vacantRow); locations('apt', apt, aptHeaders, aptRow);
    renderComparison(); updateFilter();
    for (const r of vacant?.rows || []) {
      L.geoJSON(r.geometry, { style: { color: colors.vacant, weight: 2, fillOpacity: .4, interactive:false },
        pointToLayer: (_, pos) => L.circleMarker(pos, { color:colors.vacant, radius:5, interactive:false }) }).addTo(pins);
    }
    status(`${s.total ? `${fmt(s.total)}동 분석 완료` : '포함된 건물 윤곽이 없습니다. 동구 밖 또는 데이터 미수록 구역일 수 있습니다.'}${!vacant || !apt ? ' 일부 위치 자료를 불러오지 못했습니다.' : ''}`);
  }
  function renderCharts() {
    el('charts').replaceChildren();
    if (result.supplement?.parcels) {
      const data = selectParcelTitles(result.records.rows, result.supplement.parcels);
      const panel = node('details', null, el('charts'));
      panel.open = true;
      node('summary', '건축물대장 구조·층수 (필지 기준)', panel);
      node('p', `표제부 확인 ${fmt(data.matched)}/${fmt(data.total)}필지 · 표제부 ${fmt(data.rows.length)}건. 선택 윤곽의 필지에 속한 모든 표제부를 집계하므로 구역 밖 건물도 포함될 수 있습니다. 아래 윤곽 통계와 합산하지 않습니다.`, panel).className='aa-note';
      if (data.rows.length) {
        const stats = summarize(data.rows.map(([floors,structure]) => ({feature:{properties:{floors,structure}}})), result.year);
        for (const [key,label] of [['structure','주구조'],['floors','지상층수']]) {
          const counts = stats.counts[key];
          node('p', `${label}: ${Object.entries(counts).filter(([,n])=>n).map(([name,n])=>`${name} ${fmt(n)}건`).join(' · ')}`, panel).className='aa-note';
        }
      }
    }
    for (const [key, counts] of Object.entries(result.s.counts)) {
      const group = node('details', null, el('charts'));
      group.open = key === 'age';
      node('summary', titles[key] + (key === 'structure' || key === 'floors' ? ' (윤곽 기준)' : ''), group);
      node('p', `분모: 윤곽 ${fmt(result.s.total)}동 (미확인 포함)`, group).className = 'aa-note';
      if (key === 'purpose') node('p', '원본 기타 분류에서 업무·교육시설을 분리할 수 없습니다. 해당 항목의 0건은 분류가 확인된 건수입니다.', group).className = 'aa-note';
      if (key === 'structure' || key === 'floors') {
        const known = result.s.total - counts[UNKNOWN];
        node('p', `확인 ${fmt(known)}/${fmt(result.s.total)}동 (${unit(result.s.total ? 100*known/result.s.total : null, '%', 1)})`, group).className = 'aa-note';
      }
      for (const [label,count] of Object.entries(counts)) {
        const pct = result.s.total ? 100*count/result.s.total : null;
        const b = action('', () => setFilter({key,label}), group); b.className = 'aa-bar'; b.dataset.group = key; b.dataset.label = label;
        node('span', label, b); node('b', `${fmt(count)}동 · ${unit(pct,'%',1)}`, b);
        const bar = node('progress', null, b); bar.max = 100; bar.value = pct || 0; bar.setAttribute('aria-hidden', 'true');
      }
    }
  }
  function locations(key, data, headers, values) {
    const panel = el(key); panel.replaceChildren();
    if (!data?.rows.length) { node('p', data ? '교차하는 공개 위치 자료가 없습니다.' : '위치 자료를 불러오지 못했습니다.', panel); return; }
    const fields = key === 'vacant' ? [['등급', r=>r.grade], ['건축연도', r=>r.year]] : [['유형', r=>r.kind]];
    for (const [label, read] of fields) {
      const counts = new Map();
      data.rows.forEach(r => { const k = read(r) || UNKNOWN; counts.set(k, (counts.get(k)||0)+1); });
      node('p', `${label}: ${[...counts].sort().map(([k,n])=>`${k} ${fmt(n)}건`).join(' · ')}`, panel).className = 'aa-note';
    }
    table(panel, headers, data.rows.map(values));
  }
  function setFilter(next) { filter = filter?.key === next.key && filter?.label === next.label ? null : next; page = 0; updateFilter(); }
  function filtered() {
    return result.records.rows.filter(r => {
      if (!filter) return true;
      const { age, groups } = buildingValues(r.feature.properties, result.year);
      return filter.key === 'threshold' ? age != null && age >= filter.age : groups[filter.key] === filter.label;
    });
  }
  function updateFilter() {
    if (!result) return;
    focus.clearLayers(); buildings.clearLayers();
    L.geoJSON({ type:'FeatureCollection', features:filtered().map(r=>r.feature) }, { style:footprint }).addTo(buildings);
    pins.bringToFront();
    el('unfilter').hidden = !filter;
    el('charts').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', filter?.key === b.dataset.group && filter?.label === b.dataset.label));
    el('filter').textContent = filter ? `분석 필터: ${filter.label}` : '전체 건축물';
    list();
  }
  function list() {
    if (!result) return;
    const search = el('search').value.trim().toLowerCase();
    const rows = filtered().map(r => ({ r, values:buildingRow(r,result.bjd,result.year) })).filter(({values}) => values.some(v => v != null && String(v).toLowerCase().includes(search)));
    rows.sort((a,b) => {
      const x = a.values[sortIndex], y = b.values[sortIndex];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return direction * (typeof x === 'number' && typeof y === 'number' ? x-y : String(x).localeCompare(String(y),'ko',{numeric:true}));
    });
    const totalPages = Math.max(1, Math.ceil(rows.length/25)); page = Math.max(0, Math.min(page,totalPages-1));
    el('page').textContent = `${page+1} / ${totalPages} · ${fmt(rows.length)}동`;
    el('prev').disabled = page === 0; el('next').disabled = page+1 === totalPages;
    const panel = el('buildings'); panel.replaceChildren();
    if (!rows.length) { node('p','조건에 맞는 건물 윤곽이 없습니다.',panel); return; }
    const entries = rows.slice(page*25,page*25+25).map(({r,values}) => [...values,
      action('지도에서 보기', () => {
        focus.clearLayers(); L.geoJSON(r.feature, {style:{ ...footprint,color:colors.selected,weight:3 }}).addTo(focus);
        map.panTo(latLngs([r.point])[0]); el('map').scrollIntoView({block:'nearest'});
      }), registryParcelParams(values[8]) && (values[3] == null || values[4] == null)
        ? action('필지 층수·구조 확인', () => showParcelRegistry(values[8], values[0])) : '—',
      values[0] ? action('필지 상세조회', () => config.detail(values[0])) : null]);
    table(panel,[...buildingHeaders,'위치','누락 속성 확인','대장 조회'],entries,{ index:sortIndex,dir:direction,handlers:buildingHeaders.map((_,i) => () => {
      direction = i === sortIndex ? -direction : 1; sortIndex=i; page=0; list();
      panel.querySelectorAll('th button')[i]?.focus();
    }) });
  }
  async function showParcelRegistry(pnu, address) {
    const params = registryParcelParams(pnu);
    if (!params) return;
    const token = ++registryRequest, panel = el('registry');
    panel.hidden = false;
    panel.replaceChildren(node('h4', `${address || pnu} · 건축물대장 표제부`));
    const message = node('p', '필지 표제부를 조회하고 있습니다…', panel);
    panel.scrollIntoView({ block:'nearest' });
    try {
      const rows = await cached('registry:' + normalizedPnu(pnu), async () => {
        const response = await config.registry(params);
        if (response.error) throw new Error(response.error);
        return parcelRegistryRows(response.titles, pnu);
      });
      if (token !== registryRequest) return;
      message.textContent = rows.length ? '필지에서 확인된 대장 값입니다. 건물 윤곽과 대장 행을 개별 연결할 수 없어 윤곽 통계와 내보내기에는 반영하지 않습니다.' : '이 필지와 정확히 일치하는 표제부가 없습니다.';
      if (rows.length) table(panel, ['대장 구분', '지상층수', '주구조'], rows.map(r => [r.name, r.floors == null ? null : `${r.floors}층`, r.structure]));
    } catch {
      if (token === registryRequest) message.textContent = '표제부를 불러오지 못했습니다. 다시 시도해 주세요.';
    }
  }
  el('search').oninput = () => { page=0; list(); };
  el('prev').onclick = () => { page--; list(); };
  el('next').onclick = () => { page++; list(); };
  el('unfilter').onclick = () => { filter=null; page=0; updateFilter(); };

  el('compare').onclick = async () => {
    if (!result) return;
    const token = revision, active = result, current = () => token === revision;
    el('compare').disabled = true; el('comparison').textContent = '동구 전체 건물 윤곽을 집계하고 있습니다…';
    try {
      const t = await turfReady();
      const indexed = await indexes(t, active.manifest, null, current, active.supplement);
      if (!current()) return;
      baseline = { version: active.manifest.generatedAt, year:active.year, stats:summarize(selectBuildings(t,indexed,null).rows,active.year) };
      renderComparison();
    } catch { if (current()) el('comparison').textContent = '동구 기준을 불러오지 못했습니다. 다시 시도해 주세요.'; }
    finally { el('compare').disabled = false; }
  };
  function renderComparison() {
    const panel = el('comparison'); panel.replaceChildren();
    if (!baseline || baseline.version !== result.manifest.generatedAt || baseline.year !== result.year) {
      node('p','동구 기준을 불러오면 동일한 건물 윤곽 기준으로 비교합니다.',panel); return;
    }
    const a = result.s, b = baseline.stats;
    const compare = (name,x,y,u,d = u) => [name,unit(x,u,1),unit(y,u,1),x == null || y == null ? '산출 불가' : `${x-y >= .05 ? '+' : ''}${fmt(x-y,1)}${d}`];
    const rows = [compare('30년 이상 (연도 확인 건)',a.ratio30,b.ratio30,'%','%p'),compare('평균 경과연수',a.mean,b.mean,'년'),
      ['밀도',unit(a.total*1e6/result.area,'동/㎢',1),'산출 불가 (동구 경계 없음)','산출 불가']];
    for (const key of ['purpose','structure','floors']) for (const label of GROUPS[key]) {
      rows.push(compare(`${titles[key]} · ${label}`, a.total ? 100*a.counts[key][label]/a.total : null, b.total ? 100*b.counts[key][label]/b.total : null,'%','%p'));
    }
    node('p',`동구 전체 윤곽 ${fmt(b.total)}동 · 승인연도 확인: 선택 ${fmt(a.known)}동 / 동구 ${fmt(b.known)}동. 구성비는 각 구역 전체 윤곽(미확인 포함) 기준.`,panel).className='aa-note';
    table(panel,['지표','선택 구역','동구 전체','차이'],rows);
  }

  el('xlsx').onclick = () => {
    if (!result) return;
    try {
      const { XLSX } = globalThis, book = XLSX.utils.book_new(), r = result;
      const sheet = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
      sheet('종합분석 결과', [['지표','값'],...r.cards.map(a=>a.slice(0,2)),['분석 일시',r.now.toISOString()],['분석 면적(㎡)',r.area],['자료 출처 및 기준일',r.sources],['집계 기준',rule],['위치 및 세대수 주의',caveat],['확인율',r.coverage],['범위','현재 화면 필터와 무관하게 구역 전체를 내보냅니다.']]);
      sheet('건축물 목록',[buildingHeaders,...r.records.rows.map(row=>buildingRow(row,r.bjd,r.year).map(v=>v ?? UNKNOWN))]);
      for (const key of Object.keys(titles)) sheet(titles[key],[['구간','건수','비율(%)','분모'],...Object.entries(r.s.counts[key]).map(([label,n])=>[label,n,r.s.total ? n*100/r.s.total : UNKNOWN,r.s.total])]);
      sheet('빈집 목록',[vacantHeaders,...(r.vacant?.rows.map(vacantRow) || [['자료 불러오기 실패']])]);
      sheet('공동주택 목록',[aptHeaders,...(r.apt?.rows.map(aptRow) || [['자료 불러오기 실패']])]);
      XLSX.writeFile(book, `동구_구역종합분석_${r.now.toISOString().slice(0,10)}.xlsx`);
    } catch { status('엑셀을 저장하지 못했습니다. 라이브러리 또는 다운로드 설정을 확인해 주세요.'); }
  };
  el('png').onclick = async () => {
    if (!result) return;
    try { const { saveMapImage } = await import('./area-analysis-export.js'); if (result) saveMapImage(result, colors); }
    catch { status('분석지도 PNG를 저장하지 못했습니다.'); }
  };
}
