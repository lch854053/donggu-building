import {ageOptions, contextColor, floorOptions, hasMapGeometry, mapModes, mapSources, mapStyle, matchColors,
  matchesMapBuilding, parcelDong, parcelKey, presets, summarizeMapBuildings, unpackMapBuildings} from './map-search-data.js';
import {referencePoint} from './map-area-data.js';
import {loadVacantList, vacantSnapshot} from './vacant-source.js';

const count = new Intl.NumberFormat('ko-KR');
const decimal = new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 1});
const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
const modes = Object.entries(mapModes);
const PAGE = 20;
const VIEW_LIMIT = 2200;
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, className) => Object.assign(el('button', text, className), {type: 'button'});
const uniqueNames = values => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));

function cacheJson() {
  const cache = new Map();
  return path => {
    if (!cache.has(path)) cache.set(path, fetch(path).then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
      return response.json();
    }).catch(error => { cache.delete(path); throw error; }));
    return cache.get(path);
  };
}

export function mountSpatialSearch(panel, {L, bounds, center, zoom, showDetail, closeDetail, addGeneralBasemap}) {
  const find = selector => panel.querySelector(selector);
  const form = find('#map-search-form'), fields = form.elements, hint = find('#mapHint'), run = find('#mapRunBtn');
  const advanced = find('#map-search-advanced'), output = find('#map-search-results');
  const map = L.map(find('#mapView'), {maxBounds: bounds, maxBoundsViscosity: .9, maxZoom: 19, minZoom: 11});
  // VWorld no longer serves the gray layer; desaturate the supported Base tiles instead.
  const gray = L.tileLayer('/api/vworld-tile?layer=Base&z={z}&y={y}&x={x}',
    {maxZoom: 19, bounds, attribution: 'VWorld', className: 'spatial-gray-tiles'}).addTo(map);
  const aerial = L.layerGroup(addGeneralBasemap(map).map(layer => layer.remove()));
  L.control.layers({'회색 지도': gray, '항공사진': aerial}, null, {position: 'topright'}).addTo(map);
  if (L.control.fullscreen) L.control.fullscreen({position:'topleft', title:'전체화면', titleCancel:'전체화면 종료',
    forcePseudoFullscreen:true, fullscreenElement:find('.spatial-map-frame')}).addTo(map);
  map.setView(center, zoom);
  map.on('click', closeDetail);
  const background = L.layerGroup().addTo(map), foreground = L.layerGroup().addTo(map);
  map.createPane('spatial-context').style.zIndex = 390;
  const renderer = L.canvas({padding: .15}), contextRenderer = L.canvas({padding: .15, pane:'spatial-context'});
  const read = cacheJson();
  const placeRequests = new Map();
  let boundaries, mapping, buildingRequest, buildingMeta, vacantDates = [], result, activePreset = '', page = 0;
  let mode = 'match', request = 0, paint = 0, moveTimer;
  const drawStatus = find('#map-search-viewport'), caption = find('#map-search-caption'), legend = find('#mapLegend');
  const sources = () => [...form.querySelectorAll('[name="source"]:checked')].map(input => input.value);

  function addOptions(name, choices) {
    for (const [value, text] of choices) fields[name].append(new Option(text, value));
  }
  function syncFields() {
    for (const group of form.querySelectorAll('[data-source-filters]')) {
      group.hidden = !sources().includes(group.dataset.sourceFilters);
      for (const field of group.querySelectorAll('select,input')) field.disabled = group.hidden;
    }
    for (const radio of form.querySelectorAll('[name="mode"]')) radio.disabled = radio.value !== 'match' && !sources().includes('cond');
    if (!sources().includes('cond')) { fields.mode.value = 'match'; mode = 'match'; }
    for (const item of find('#map-search-presets').children) item.setAttribute('aria-pressed', String(item.dataset.preset === activePreset));
  }
  addOptions('age', Object.entries(ageOptions));
  addOptions('floors', Object.entries(floorOptions));
  for (const [key, name] of modes) {
    const label = el('label');
    const radio = Object.assign(el('input'), {type:'radio', name:'mode', value:key, defaultChecked:key === 'match'});
    label.append(radio, name);
    find('#map-search-modes').append(label);
  }
  for (const [key, title, description, values, path] of presets) {
    const preset = button(null, 'spatial-preset');
    preset.dataset.preset = key;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
    const icon = document.createElementNS(svg.namespaceURI,'path'); icon.setAttribute('d', path); svg.append(icon);
    const text = el('span'); text.append(el('b', title), el('small', description)); preset.append(svg, text);
    preset.onclick = () => {
      for (const field of form.querySelectorAll('[name="source"]')) field.checked = field.value === 'cond';
      for (const name of ['purpose','structure','age','floors','minArea','maxArea']) fields[name].value = values[name] ?? '';
      activePreset = key;
      syncFields();
      advanced.open = Boolean(values.minArea);
      if (form.reportValidity()) search();
    };
    find('#map-search-presets').append(preset);
  }
  syncFields();

  function loadBuildings() {
    buildingRequest ||= read('/data/map-search-buildings.json').then(data => {
      const buildings = unpackMapBuildings(data, today()).map(row => ({...row, src:'cond'}));
      buildingMeta = data;
      for (const [field, key] of [['purpose','mainPurps'], ['structure','strct']]) {
        addOptions(field, uniqueNames(buildings.map(row => row[key])).map(name => [name, name]));
      }
      return buildings;
    }).catch(error => { buildingRequest = null; throw error; });
    return buildingRequest;
  }
  function loadPlaces(source) {
    if (!placeRequests.has(source)) placeRequests.set(source, readPlaces(source).catch(error => { placeRequests.delete(source); throw error; }));
    return placeRequests.get(source);
  }
  async function readPlaces(source) {
    const publication = await read(source === 'apt' ? '/apt_geo.json' : '/vacant_geo.json');
    if (!Array.isArray(publication)) throw new Error('지도 자료 형식 오류');
    const rows = publication.map((row, i) => {
      const point = hasMapGeometry(row.geometry) ? referencePoint(row.geometry) : null;
      const region = point ? locatePoint(point) : '';
      return {...row, id:`${source}:${i}`, src:source, point, hdong:row.hdong || parcelDong(parcelKey(row.pnu), mapping, [region]) || region};
    });
    const field = source === 'apt' ? 'kind' : 'grade';
    addOptions(field, uniqueNames(rows.map(row => row[field])).map(name => [name, name]));
    if (source === 'vacant') {
      await loadVacantList().then(rows => { vacantDates = vacantSnapshot(rows).dates; }).catch(() => {});
    }
    return rows;
  }
  function locatePoint([x, y]) {
    const matches = boundaries.features.filter(({geometry}) => {
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const inside = ring => {
        let result = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [a, b] = ring[i], [c, d] = ring[j];
          if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) result = !result;
        }
        return result;
      };
      return polygons.some(([outer, ...holes]) => inside(outer) && !holes.some(inside));
    });
    return matches.length === 1 ? matches[0].properties.adm_nm.split(' ').at(-1) : '';
  }

  const settings = Promise.all([read('/haengjeong.json'), read('/data/permit-admin-boundaries.geojson')]).then(([hj, geometry]) => {
    mapping = hj; boundaries = geometry;
    addOptions('dong', uniqueNames(Object.keys(hj.hdong2bjd)).map(name => [name, name]));
  });
  settings.catch(() => { hint.textContent = '행정동 자료를 불러오지 못했습니다. 페이지를 새로고침해 주세요.'; });
  settings.then(() => {
    run.disabled = false;
    hint.textContent = '';
    return loadBuildings();
  }).catch(() => { if (mapping) hint.textContent = '건축물 자료를 불러오지 못했습니다. 검색을 눌러 다시 시도하세요.'; });

  form.onchange = ({target}) => {
    if (target.name === 'mode') {
      mode = target.value; applyMode(); return;
    }
    if (target.name !== 'dong') activePreset = '';
    syncFields();
    if (target.name === 'source' && target.checked && target.value !== 'cond') {
      advanced.open = true;
      settings.then(() => loadPlaces(target.value)).catch(() => {});
    }
    if (result || run.disabled) hint.textContent = '조건이 바뀌었습니다. 지도에서 검색을 눌러 적용하세요.';
  };
  form.onsubmit = event => { event.preventDefault(); search(); };
  form.addEventListener('invalid', event => { if (advanced.contains(event.target)) advanced.open = true; }, true);
  form.onreset = () => {
    ++request; ++paint; activePreset = ''; result = null; page = 0; mode = 'match';
    background.clearLayers(); foreground.clearLayers(); map.closePopup(); closeDetail();
    map.setView(center, zoom); advanced.open = false;
    queueMicrotask(() => { syncFields(); run.disabled = !mapping; output.setAttribute('aria-busy', 'false');
      hint.textContent = ''; renderResults(); applyMode(); });
  };

  async function search() {
    const selected = sources();
    if (!selected.length) { hint.textContent = '데이터 소스를 한 가지 이상 선택하세요.'; return; }
    const val = name => fields[name].value;
    const numeric = name => val(name) === '' ? null : Number(val(name));
    const filters = {purpose:val('purpose'), structure:val('structure'), age:val('age'), floors:val('floors'),
      minArea:numeric('minArea'), maxArea:numeric('maxArea')};
    if (selected.includes('cond') && filters.minArea != null && filters.maxArea != null && filters.minArea > filters.maxArea) {
      advanced.open = true; hint.textContent = '최대 연면적은 최소 연면적 이상이어야 합니다.'; fields.maxArea.focus(); return;
    }
    const region = val('dong'), kind = val('kind'), grade = val('grade');
    const descriptions = [region || '동구 전체'];
    for (const field of ['purpose','structure','age','floors','kind','grade']) if (!fields[field].disabled && val(field)) descriptions.push(fields[field].selectedOptions[0].textContent);
    if (selected.includes('cond') && filters.minArea != null) descriptions.push(`연면적 ${count.format(filters.minArea)}㎡ 이상`);
    if (selected.includes('cond') && filters.maxArea != null) descriptions.push(`연면적 ${count.format(filters.maxArea)}㎡ 이하`);
    const id = ++request;
    run.disabled = true; output.setAttribute('aria-busy','true'); hint.textContent = '검색 자료를 불러오는 중입니다.';
    try {
      await settings;
      const groups = await Promise.all(selected.map(source => source === 'cond' ? loadBuildings() : loadPlaces(source)));
      if (id !== request) return;
      const scope = groups.flat().filter(row => !region || row.hdong === region);
      const matches = scope.filter(row => row.src === 'cond' ? matchesMapBuilding(row, filters) :
        row.src === 'apt' ? !kind || row.kind === kind : !grade || row.grade === grade);
      result = {selected, region, scope, matches, matchIds: new Set(matches.map(row => row.id)), descriptions};
      page = 0; closeDetail(); map.closePopup(); fitRegion(); renderResults(); applyMode();
      hint.textContent = matches.length ? `검색 완료 · ${count.format(matches.length)}건` : '조건과 일치하는 결과가 없습니다.';
    } catch (error) {
      if (id === request) hint.textContent = '검색 자료를 불러오지 못했습니다. 다시 검색해 주세요.';
      console.error('[spatial search]', error);
    } finally {
      if (id === request) { run.disabled = false; output.setAttribute('aria-busy','false'); }
    }
  }

  function fitRegion() {
    const boundary = result.region && boundaries.features.find(row => row.properties.adm_nm.split(' ').at(-1) === result.region);
    const points = result.matches.filter(row => row.point).map(row => [row.point[1], row.point[0]]);
    if (points.length && (result.region || points.length <= VIEW_LIMIT)) map.fitBounds(L.latLngBounds(points).pad(.1), {maxZoom:17, padding:[16,16], animate:false});
    else if (boundary) map.fitBounds(L.geoJSON(boundary).getBounds(), {maxZoom:17, padding:[20,20], animate:false});
    else map.setView(center, zoom, {animate:false});
  }

  const format = (value, unit) => value == null ? '—' : `${decimal.format(value)}${unit}`;
  function renderResults() {
    const query = find('#map-search-query'), metrics = find('#map-search-metrics'), distribution = find('#map-search-distribution');
    const list = find('#map-search-list'), source = find('#map-search-source');
    if (!result) {
      query.textContent = '대상 지역과 조건을 선택하거나 빠른 검색을 실행하세요.';
      for (const item of [metrics, distribution, list, source]) { item.hidden = true; item.replaceChildren(); }
      return;
    }
    const {matches, selected, descriptions} = result;
    const hasBuildings = selected.includes('cond');
    const stats = summarizeMapBuildings(matches.filter(row => row.src === 'cond'));
    const located = matches.filter(row => row.point).length;
    query.textContent = `${descriptions.join(' · ')} / ${selected.map(key => mapSources[key]).join(', ')}${matches.length ? '' : ' · 일치하는 결과 없음'}`;
    const summary = el('dl', null, 'spatial-metrics');
    const items = [
      ...(hasBuildings ? [['검색 건축물', `${count.format(stats.count)}동`],
        ['평균 경과연수', format(stats.averageAge, '년'), `사용승인일 확인 ${count.format(stats.ageCount)}동`],
        ['평균 지상층수', format(stats.averageFloors, '층'), `층수 확인 ${count.format(stats.floorCount)}동`]] : []),
      ...selected.filter(key => key !== 'cond').map(key => [`검색 ${mapSources[key]}`, `${count.format(matches.filter(row => row.src === key).length)}${key === 'apt' ? '단지' : '개소'}`]),
      ['지도 표시 가능률', format(matches.length ? located / matches.length * 100 : null, '%'), `위치 확인 ${count.format(located)} / 검색 ${count.format(matches.length)}건`],
    ];
    for (const [label, value, detail] of items) {
      const card = el('div'), dd = el('dd', value);
      if (detail) dd.append(el('small', detail));
      card.append(el('dt', label), dd); summary.append(card);
    }
    metrics.replaceChildren(summary); metrics.hidden = false;
    distribution.hidden = !stats.structures.length;
    if (stats.structures.length) {
      const chart = el('ul', null, 'spatial-bars');
      const max = stats.structures[0][1];
      for (const [label, n] of stats.structures) {
        const line = el('li'), track = el('span', null, 'spatial-bar-track'), bar = el('i');
        bar.style.width = `${n / max * 100}%`; track.setAttribute('aria-hidden','true'); track.append(bar);
        line.append(el('span', label), track, el('b', `${count.format(n)}동`)); chart.append(line);
      }
      const heading = el('h4','구조별 분포');
      if (stats.structures.length > 7) {
        const more = el('details'); more.append(el('summary','나머지 구조 보기')); const rest = el('ul', null, 'spatial-bars');
        rest.append(...[...chart.children].slice(7)); more.append(rest); distribution.replaceChildren(heading, chart, more);
      } else distribution.replaceChildren(heading, chart);
    }
    renderList(list);
    source.textContent = [hasBuildings ? `건축HUB 표제부 ${buildingMeta.sourceDate} 조회 · 건물 윤곽 ${buildingMeta.footprintDate || '공개 자료 기준'}` : '',
      selected.includes('apt') ? '공동주택 지도 자료' : '', selected.includes('vacant') ? `빈집 지도 자료${vacantDates.length === 1 ? ` (공개 목록 ${vacantDates[0]} 기준)` : ''}` : '',
      result.region ? '행정동 미확인 자료는 동구 전체에서 확인할 수 있습니다.' : ''].filter(Boolean).join(' / ');
    source.hidden = false;
  }

  function rowName(row) {
    return row.src === 'apt' ? row.complexNm || '공동주택' : row.src === 'vacant' ? `빈집 ${row.grade || ''}` : row.bldNm || row.mainPurps || '건축물';
  }
  function renderList(list) {
    list.hidden = !result.matches.length;
    if (list.hidden) return;
    let details = list.firstElementChild;
    if (!details) { details = el('details'); details.append(el('summary'), el('div')); list.append(details); }
    const rows = result.matches.slice(page * PAGE, (page + 1) * PAGE);
    details.firstElementChild.textContent = `결과 목록 · ${count.format(result.matches.length)}건`;
    const entries = el('div', null, 'spatial-list');
    for (const row of rows) {
      const item = button(null, 'spatial-row');
      item.append(el('b', rowName(row)), el('span', [row.platPlc || row.addr || row.jibun || row.doro || row.hdong, row.dongNm,
        row.point ? '' : '위치 미확인'].filter(Boolean).join(' · ')));
      item.onclick = () => {
        if (row.point) map.setView([row.point[1], row.point[0]], 18, {animate:false});
        showDetail(row.src, row);
        find('.spatial-map-frame').scrollIntoView({block:'start'});
        find('#mapCard button')?.focus({preventScroll:true});
      };
      entries.append(item);
    }
    const last = Math.ceil(result.matches.length / PAGE);
    if (last > 1) {
      const pager = el('div', null, 'spatial-pager'), previous = button('이전', 'spatial-quiet'), next = button('다음', 'spatial-quiet');
      previous.disabled = page === 0; next.disabled = page + 1 === last;
      const step = n => { page += n; renderList(list); (list.querySelector(n > 0 ? '.spatial-pager button:last-child:not(:disabled)' : '.spatial-pager button:first-child:not(:disabled)') || details.firstElementChild).focus(); };
      previous.onclick = () => step(-1); next.onclick = () => step(1);
      pager.append(previous, el('span', `${count.format(page + 1)} / ${count.format(last)}`), next); entries.append(pager);
    }
    details.lastElementChild.replaceChildren(entries);
  }

  function applyMode() {
    caption.textContent = `${result?.region || '동구 전체'} · ${mapModes[mode]}${mode === 'match' ? '' : '별 표현'}`;
    const style = mapStyle(mode, result?.matches.filter(row => row.src === 'cond') || []);
    const entries = !result ? [] : [
      ...result.selected.filter(key => key !== 'cond' || mode === 'match').map(key => [mapSources[key] + ' · 일치', matchColors[key]]),
      ...(result.selected.includes('cond') ? [...style.legend, ...(result.scope.length > result.matches.length ? [['건축물 · 불일치', contextColor]] : [])] : []),
    ];
    legend.replaceChildren(...entries.map(([label, color]) => {
      const item = el('li'), swatch = el('i'); swatch.style.backgroundColor = color; item.append(swatch, label); return item;
    }));
    drawMap(style);
  }

  async function drawMap(style) {
    const token = ++paint;
    if (!result) { drawStatus.textContent = ''; return; }
    const {scope, matches, matchIds} = result;
    const view = map.getBounds().pad(.06);
    const inView = row => row.point && (row.src === 'cond' ? view.contains([row.point[1], row.point[0]]) :
      row.geometry.type === 'Point' ? view.contains([row.point[1], row.point[0]]) : view.intersects(L.geoJSON(row.geometry).getBounds()));
    const visibleMatches = matches.filter(inView);
    const visibleContext = scope.filter(row => row.src === 'cond' && !matchIds.has(row.id) && inView(row));
    const chosen = [...visibleMatches, ...visibleContext].slice(0, VIEW_LIMIT);
    const cells = [...new Set(chosen.filter(row => row.shape).map(row => row.cell))];
    const shapes = new Map();
    let errors = 0;
    if (cells.length) drawStatus.textContent = '건물 윤곽을 불러오는 중입니다.';
    await Promise.all(cells.map(async cell => {
      try {
        const data = await read(`/data/figure-ground/${cell}`);
        for (const feature of data.features) shapes.set(feature.properties.id, feature);
      } catch { errors++; }
    }));
    if (token !== paint) return;
    background.clearLayers(); foreground.clearLayers();
    const points = new Map();
    const colorOf = row => row.src === 'cond' ? style.color(row) : matchColors[row.src];
    function draw(row, geometry, match, pointRows) {
      const color = !match ? contextColor : colorOf(row);
      const mixed = pointRows && pointRows.some(other => colorOf(other) !== color);
      const options = {renderer:match ? renderer : contextRenderer, interactive:match, color:match ? '#294657' : '#75887d', weight:match ? 1.15 : .6,
        fill:true, fillColor:mixed ? matchColors.cond : color, fillOpacity:match ? .87 : .38};
      const layer = geometry?.type !== 'Point' && geometry ? L.geoJSON(geometry, {renderer:options.renderer, interactive:match, style:options}) :
        L.circleMarker([row.point[1], row.point[0]], {...options, radius: match ? pointRows?.length > 1 ? 5 : 4 : 2.6});
      if (match) layer.on('click', event => {
        if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
        if (!pointRows || pointRows.length === 1) { showDetail(row.src, row); return; }
        const group = el('div', null, 'spatial-popup');
        group.append(el('strong', `같은 지번의 검색 결과 ${count.format(pointRows.length)}동`));
        for (const entry of pointRows) {
          const pick = button([rowName(entry), entry.dongNm].filter(Boolean).join(' · '), 'spatial-quiet');
          pick.onclick = () => { map.closePopup(); showDetail(entry.src, entry); }; group.append(pick);
        }
        L.popup().setLatLng(event.latlng).setContent(group).openOn(map);
      });
      layer.addTo(match ? foreground : background);
    }
    for (const row of chosen) {
      const match = matchIds.has(row.id);
      if (row.src !== 'cond') { draw(row, row.geometry, match); continue; }
      const feature = row.shape && shapes.get(row.shape);
      if (feature && parcelKey(feature.properties.pnu) === row.pnu) { draw(row, feature.geometry, match); continue; }
      if (!points.has(row.pnu)) points.set(row.pnu, {row, matches:[]});
      if (match) points.get(row.pnu).matches.push(row);
    }
    for (const {row, matches: sameParcel} of points.values()) draw(sameParcel[0] || row, null, Boolean(sameParcel.length), sameParcel.length ? sameParcel : null);
    drawStatus.textContent = [
      `현재 화면 일치 ${count.format(Math.min(visibleMatches.length, VIEW_LIMIT))}건`,
      ...(visibleMatches.length + visibleContext.length > VIEW_LIMIT ? ['표시 한도 적용 · 더 자세히 보려면 지도를 확대하세요'] : []),
      ...(errors ? ['일부 윤곽을 대표점으로 표시했습니다'] : []),
      ...(result.selected.includes('cond') ? ['같은 지번의 건물을 구분할 수 없으면 대표점으로 표시합니다'] : []),
    ].join(' · ');
  }
  map.on('moveend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(applyMode, 130); });
  const invalidate = () => { if (panel.offsetWidth) map.invalidateSize(); };
  map.on('enterFullscreen exitFullscreen', () => requestAnimationFrame(invalidate));
  return {map, invalidate};
}
