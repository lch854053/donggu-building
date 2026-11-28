import { UNKNOWN, GROUPS, selectionPolygon, selectionCircle, buildingValues, summarize, selectLocations } from './area-analysis.js';
import { pointRecords, selectTitles } from './registry-points.js';
import { polygonIndex, displayPolygons } from './registry-polygons.js';

const el = id => document.getElementById('aa-' + id);
const fmt = (v, decimals = 0) => v == null ? UNKNOWN : v.toLocaleString('ko-KR', { maximumFractionDigits: decimals });
const measure = v => v >= 1e6 ? `${fmt(v/1e6, 3)} ㎢` : v >= 1e4 ? `${fmt(v/1e4, 2)} ha` : `${fmt(v, 1)} ㎡`;
const unit = (v, suffix, decimals) => v == null ? '산출 불가' : fmt(v, decimals) + suffix;
const titles = { age: '건축물 노후도', purpose: '건축물 용도', structure: '건축물 구조', floors: '건축물 층수' };
const rule = '고유 PK별 표제부 1건, 주소·지번 대표점 포함(경계 포함). 대표점은 개별 건물의 실제 위치가 아니며 표제부 건수는 물리적 동수가 아닙니다. 면적은 그린 구역 전체이며 동구 경계로 자르지 않습니다. 빈집과 공동주택은 공개 위치 도형 면적 교차 또는 위치점 포함 기준입니다.';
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
const buildingHeaders = ['지번주소','건물명','주용도','구조','지상층','사용승인연도','경과연수','연면적(㎡)','PNU','표제부 PK','좌표 정밀도','도로명주소','동명','사용승인일','지하층','건축면적(㎡)','건폐율(%)','용적률(%)','높이(m)','세대','가구','주차','내진설계'];
const extraFields = [['basement','지하층수'],['archArea','건축면적(㎡)'],['totalArea','연면적(㎡)'],['coverage','건폐율(%)'],['far','용적률(%)'],['height','높이(m)'],['households','세대수'],['families','가구수'],['parking','주차대수']];
const vacantHeaders = ['공개 지번', '등급', '건축연도', '위치 기준'];
const aptHeaders = ['단지명', '유형', '단지 전체 세대수', '사용승인연도', '위치 기준'];
const vacantRow = r => [r.jibun || r.doro, r.grade, r.year || null, r.overlap];
const households = r => Number(r.hhld) > 0 && Number.isInteger(Number(r.hhld)) ? Number(r.hhld) : null;
const aptRow = r => [r.complexNm, r.kind, households(r), /^\d{4}(?:\d{2}){0,2}$/.test(r.useAprDay) ? Number(r.useAprDay.slice(0, 4)) : null, r.overlap];
function buildingRow(r, year) {
  const p = r.feature.properties;
  return [p.lot || null,p.name || null,p.purpose || null,p.structure || null,p.floors,p.year,buildingValues(p,year).age,p.totalArea,p.pnu,r.id,p.precision,p.road || null,p.dong || null,p.approval || null,p.basement,p.archArea,p.coverage,p.far,p.height,p.households,p.families,p.parking,p.seismic==='1'?'적용':p.seismic==='0'?'미적용':null];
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
  let revision = 0, mode = null, draft = null, vertices = [], center = null, zone = null, result = null, baseline = null;
  let filter = null, page = 0, sortIndex = 9, direction = 1;
  const latLngs = values => values.map(([x,y]) => [y,x]);
  function clearResult() {
    el('registry').hidden = true; el('registry').replaceChildren();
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
    const t = await turfReady();
    const current = () => token === revision;
    const optional = path => load(path).catch(() => null);
    const [snapshot, vacantData, aptData, dates, shapes] = await Promise.all([
      load('/data/registry-points.json'), optional('/vacant_geo.json'), optional('/apt_geo.json'), optional('/vacantlist_donggu.json'),
      optional('/data/registry-polygons.json'),
    ]);
    if (!current()) return;
    const allTitles = await cached('parsed-titles:'+snapshot.collectedAt,async()=>pointRecords(snapshot));
    if (!current()) return;
    const records = {rows:selectTitles(t,allTitles,selection)}, now = new Date();
    const year = Number(new Intl.DateTimeFormat('en', { year:'numeric', timeZone:'Asia/Seoul' }).format(now));
    const area = t.area(selection), s = summarize(records.rows, year);
    const vacant = Array.isArray(vacantData) ? selectLocations(t, vacantData, selection, 'vacant') : null;
    const apt = Array.isArray(aptData) ? selectLocations(t, aptData, selection, 'apt') : null;
    const full = apt?.rows.filter(r => r.overlap === '전체 포함') || [];
    const known = full.map(households).filter(n => n != null);
    const dateText = [...new Set((dates || []).map(r => r.baseDate).filter(Boolean))].join(', ') || UNKNOWN;
    const located = allTitles.filter(r=>r.point).length;
    const sources = `${snapshot.source} (수집 ${snapshot.collectedAt}) · 좌표: ${snapshot.coordinateVersion}, 동구 위치 확인 ${fmt(located)}/${fmt(allTitles.length)}건 (미확인 ${fmt(allTitles.length-located)}건은 공간 집계 제외) · 공개 빈집 목록 기준 ${dateText} · 공동주택 위치 자료 기준일 미확인`;
    const cards = [
      ['분석 대상 면적', measure(area)], ['표제부', unit(s.total, '건')],
      ['30년 이상', unit(s.older30, '건'), '30'], ['30년 이상 비율', unit(s.ratio30, '%', 1)],
      ['40년 이상', unit(s.older40, '건'), '40'], ['확인된 빈집 위치', unit(vacant?.rows.length, '건')],
      ['공동주택 단지', unit(apt?.rows.length, '곳')], ['전체 포함 단지 확인 세대', unit(known.length ? known.reduce((a,b)=>a+b,0) : null, '세대')],
      ['건축물 밀도', unit(s.total * 1e6 / area, '건/㎢', 1)], ['평균 경과연수', unit(s.mean, '년', 1)],
    ];
    const coverage = `승인연도 확인 ${fmt(s.known)}/${fmt(s.total)}건 (${unit(s.total ? 100*s.known/s.total : null, '%', 1)}) · 30년 이상 비율 및 평균은 연도 확인 건 기준 · 전체 포함 단지 세대수 확인 ${apt ? `${known.length}/${full.length}곳` : UNKNOWN}`;
    const polygons = polygonIndex(shapes, snapshot.coordinateVersion);
    const display = displayPolygons(polygons, records.rows);
    const represented = new Set(display.flatMap(group=>group.rows.map(row=>row.id))).size;
    result = { records, s, allTitles, vacant, apt, now, year, area, sources, cards, coverage, selection, snapshot, polygons, display };
    el('kpis').replaceChildren();
    cards.forEach(([name, value, age]) => {
      const box = age ? action('', () => setFilter({ key:'threshold', label:`${age}년 이상`, age:Number(age) }), el('kpis')) : node('div', null, el('kpis'));
      box.className = 'aa-kpi'; node('span', name, box); node('strong', value, box);
    });
    el('coverage').textContent = `${coverage} · 지도 도형이 없는 표제부 ${fmt(s.total-represented)}건은 목록과 집계에만 표시합니다.`;
    el('sources').textContent = `${sources}. ${rule} ${caveat} 검증 제외: 빈집 ${vacant?.invalid ?? UNKNOWN}건, 단지 ${apt?.invalid ?? UNKNOWN}건.`;
    el('results').hidden = false;
    renderCharts(); locations('vacant', vacant, vacantHeaders, vacantRow); locations('apt', apt, aptHeaders, aptRow);
    renderComparison(); updateFilter();
    for (const r of vacant?.rows || []) {
      L.geoJSON(r.geometry, { style: { color: colors.vacant, weight: 2, fillOpacity: .4, interactive:false },
        pointToLayer: (_, pos) => L.circleMarker(pos, { color:colors.vacant, radius:5, interactive:false }) }).addTo(pins);
    }
    status(`${s.total ? `${fmt(s.total)}건 분석 완료` : '포함된 표제부가 없습니다. 위치가 미확인된 표제부는 집계되지 않습니다.'}${!vacant || !apt ? ' 일부 위치 자료를 불러오지 못했습니다.' : ''}`);
  }
  function renderCharts() {
    el('charts').replaceChildren();
    const panel = node('details',null,el('charts'));
    node('summary','표제부 추가 속성',panel);
    const props = result.records.rows.map(r=>r.feature.properties);
    table(panel,['항목','확인 건수','확인값 평균'],extraFields.map(([key,label])=>{
      const values=props.map(p=>p[key]).filter(Number.isFinite);
      return [label,`${fmt(values.length)}/${fmt(props.length)}`,values.length?fmt(values.reduce((a,b)=>a+b,0)/values.length,2):UNKNOWN];
    }));
    node('p',`내진설계: 적용 ${props.filter(p=>p.seismic==='1').length} · 미적용 ${props.filter(p=>p.seismic==='0').length} · 미확인 ${props.filter(p=>p.seismic==null).length}`,panel);
    for (const [key, counts] of Object.entries(result.s.counts)) {
      const group = node('details', null, el('charts'));
      group.open = key === 'age';
      node('summary', titles[key], group);
      node('p', `분모: 표제부 ${fmt(result.s.total)}건 (미확인 포함)`, group).className = 'aa-note';
      if (key === 'structure' || key === 'floors') {
        const known = result.s.total - counts[UNKNOWN];
        node('p', `확인 ${fmt(known)}/${fmt(result.s.total)}건 (${unit(result.s.total ? 100*known/result.s.total : null, '%', 1)})`, group).className = 'aa-note';
      }
      for (const [label,count] of Object.entries(counts)) {
        const pct = result.s.total ? 100*count/result.s.total : null;
        const b = action('', () => setFilter({key,label}), group); b.className = 'aa-bar'; b.dataset.group = key; b.dataset.label = label;
        node('span', label, b); node('b', `${fmt(count)}건 · ${unit(pct,'%',1)}`, b);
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
    renderPolygons();
    pins.bringToFront();
    el('unfilter').hidden = !filter;
    el('charts').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', filter?.key === b.dataset.group && filter?.label === b.dataset.label));
    el('filter').textContent = filter ? `분석 필터: ${filter.label}` : '전체 건축물';
    list();
  }
  function list() {
    if (!result) return;
    const search = el('search').value.trim().toLowerCase();
    const rows = filtered().map(r => ({ r, values:buildingRow(r,result.year) })).filter(({values}) => values.some(v => v != null && String(v).toLowerCase().includes(search)));
    rows.sort((a,b) => {
      const x = a.values[sortIndex], y = b.values[sortIndex];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return direction * (typeof x === 'number' && typeof y === 'number' ? x-y : String(x).localeCompare(String(y),'ko',{numeric:true}));
    });
    const totalPages = Math.max(1, Math.ceil(rows.length/25)); page = Math.max(0, Math.min(page,totalPages-1));
    el('page').textContent = `${page+1} / ${totalPages} · ${fmt(rows.length)}건`;
    el('prev').disabled = page === 0; el('next').disabled = page+1 === totalPages;
    const panel = el('buildings'); panel.replaceChildren();
    if (!rows.length) { node('p','조건에 맞는 표제부가 없습니다.',panel); return; }
    const entries = rows.slice(page*25,page*25+25).map(({r,values}) => [...values,
      action('지도에서 보기', () => {
        focus.clearLayers();
        const groups = displayPolygons(result.polygons,[r]);
        for (const group of groups) L.geoJSON(group.geometry,{style:{color:colors.selected,weight:3,fillOpacity:.25,interactive:false}}).addTo(focus);
        map.panTo(latLngs([r.point])[0]); el('map').scrollIntoView({block:'nearest'});
      }), detailAction(r)]);
    table(panel,[...buildingHeaders,'위치','대장 조회'],entries,{ index:sortIndex,dir:direction,handlers:buildingHeaders.map((_,i) => () => {
      direction = i === sortIndex ? -direction : 1; sortIndex=i; page=0; list();
      panel.querySelectorAll('th button')[i]?.focus();
    }) });
  }
  function showPolygonRows(rows, parcel) {
    const panel=el('registry'); panel.hidden=false;
    panel.replaceChildren(node('h4',`${parcel?'주소·필지 기준':'도로명주소 기준'} 표제부 ${fmt(rows.length)}건`));
    node('p','폴리곤과 개별 표제부의 1:1 연결을 의미하지 않습니다.',panel);
    table(panel,['주소','건물·동명','표제부 PK','상세'],rows.map(r=>{
      const p=r.feature.properties;
      return [p.road||p.lot,[p.name,p.dong].filter(Boolean).join(' ')||UNKNOWN,r.id,detailAction(r)];
    }));
    panel.scrollIntoView({block:'nearest'});
  }
  function detailAction(r) {
    const p=r.feature.properties;
    return p.lot || p.road ? action('표제부 상세',()=>config.detail(p.lot||p.road,r.id,p.pnu)) : null;
  }
  function renderPolygons() {
    buildings.clearLayers();
    if(!result)return;
    for(const {geometry, rows, parcel} of filter ? displayPolygons(result.polygons,filtered()) : result.display) {
      L.geoJSON(geometry,{style:{color:colors.building,weight:1.25,fillOpacity:.36},bubblingMouseEvents:false})
        .on('click',()=>showPolygonRows(rows,parcel)).addTo(buildings);
    }
  }
  el('search').oninput = () => { page=0; list(); };
  el('prev').onclick = () => { page--; list(); };
  el('next').onclick = () => { page++; list(); };
  el('unfilter').onclick = () => { filter=null; page=0; updateFilter(); };

  el('compare').onclick = async () => {
    if (!result) return;
    const active = result, current = () => active === result;
    el('compare').disabled = true; el('comparison').textContent = '동구 전체 표제부를 집계하고 있습니다…';
    try {
      baseline = { version: active.snapshot.collectedAt, year:active.year, stats:summarize(active.allTitles,active.year) };
      renderComparison();
    } catch { if (current()) el('comparison').textContent = '동구 기준을 불러오지 못했습니다. 다시 시도해 주세요.'; }
    finally { el('compare').disabled = false; }
  };
  function renderComparison() {
    const panel = el('comparison'); panel.replaceChildren();
    if (!baseline || baseline.version !== result.snapshot.collectedAt || baseline.year !== result.year) {
      node('p','동구 기준을 불러오면 동일한 표제부 기준으로 비교합니다.',panel); return;
    }
    const a = result.s, b = baseline.stats;
    const compare = (name,x,y,u,d = u) => [name,unit(x,u,1),unit(y,u,1),x == null || y == null ? '산출 불가' : `${x-y >= .05 ? '+' : ''}${fmt(x-y,1)}${d}`];
    const rows = [compare('30년 이상 (연도 확인 건)',a.ratio30,b.ratio30,'%','%p'),compare('평균 경과연수',a.mean,b.mean,'년'),
      ['밀도',unit(a.total*1e6/result.area,'건/㎢',1),'산출 불가 (동구 경계 없음)','산출 불가']];
    for (const key of ['purpose','structure','floors']) for (const label of GROUPS[key]) {
      rows.push(compare(`${titles[key]} · ${label}`, a.total ? 100*a.counts[key][label]/a.total : null, b.total ? 100*b.counts[key][label]/b.total : null,'%','%p'));
    }
    node('p',`동구 전체 표제부 ${fmt(b.total)}건 · 승인연도 확인: 선택 ${fmt(a.known)}건 / 동구 ${fmt(b.known)}건. 동구 전체에는 위치 미확인 표제부도 포함되며, 선택 구역은 위치 확인 건만 집계합니다.`,panel).className='aa-note';
    table(panel,['지표','선택 구역','동구 전체','차이'],rows);
  }

  el('xlsx').onclick = () => {
    if (!result) return;
    try {
      const { XLSX } = globalThis, book = XLSX.utils.book_new(), r = result;
      const sheet = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
      sheet('종합분석 결과', [['지표','값'],...r.cards.map(a=>a.slice(0,2)),['분석 일시',r.now.toISOString()],['분석 면적(㎡)',r.area],['자료 출처 및 기준일',r.sources],['집계 기준',rule],['위치 및 세대수 주의',caveat],['확인율',r.coverage],['범위','현재 화면 필터와 무관하게 구역 전체를 내보냅니다.']]);
      sheet('건축물 목록',[buildingHeaders,...r.records.rows.map(row=>buildingRow(row,r.year).map(v=>v ?? UNKNOWN))]);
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
