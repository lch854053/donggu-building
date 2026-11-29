import {ageOptions, contextColor, floorOptions, hasMapGeometry, mapModes, mapStyle, matchColors,
  matchesMapBuilding, parcelDong, parcelKey, presets, sampleMapRows, summarizeMapBuildings, unpackMapBuildings} from './map-search-data.js';
import {referencePoint} from './map-area-data.js';
import {apartmentDecades, mapApprovalYear, mapHouseholds, mapThemeInfo, mapViewZoom,
  matchesMapApartment, matchesMapAreaBand, matchesMapYear, vacancyGrade, vacancyGrades, visibleHouseholdMarkers} from './map-theme-data.js';
import {colorHouseholdHeat, gridBands, gridSize, heatColors, heatRadius, householdHeat, vacancyGrid} from './map-density.js';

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

export function mountSpatialSearch(panel, {L, center, zoom, showDetail, closeDetail, addGeneralBasemap}) {
  const find = selector => panel.querySelector(selector);
  const form = find('#map-search-form'), fields = form.elements, hint = find('#mapHint'), run = find('#mapRunBtn');
  const output = find('#map-search-results');
  const dock = find('.spatial-search-dock');
  dock.open = !matchMedia('(max-width:650px)').matches;
  // Let users drag features out from under the search dock, even at overview zoom.
  const map = L.map(find('#mapView'), {maxZoom:mapViewZoom.max, minZoom:mapViewZoom.min, zoomControl:false});
  // VWorld no longer serves the gray layer; desaturate the supported Base tiles instead.
  const gray = L.tileLayer('/api/vworld-tile?layer=Base&z={z}&y={y}&x={x}',
    {maxZoom: 19, attribution: 'VWorld', className: 'spatial-gray-tiles'}).addTo(map);
  const aerial = L.layerGroup(addGeneralBasemap(map, null).map(layer => layer.remove()));
  L.control.zoom({position:'topright', zoomInTitle:'확대', zoomOutTitle:'축소'}).addTo(map);
  const basemapControl = L.control.layers({'일반지도': gray, '위성지도': aerial}, null, {position:'topright', collapsed:false}).addTo(map);
  basemapControl.getContainer().setAttribute('aria-label','일반·위성지도 전환');
  if (L.control.fullscreen) L.control.fullscreen({position:'topright', title:'전체화면', titleCancel:'전체화면 종료',
    forcePseudoFullscreen:true, fullscreenElement:find('.spatial-map-frame')}).addTo(map);
  map.setView(center, zoom);
  map.on('click', closeDetail);
  const background = L.layerGroup().addTo(map), foreground = L.layerGroup().addTo(map), symbols = L.layerGroup().addTo(map);
  const densityLayer = L.layerGroup().addTo(map), gridLabels = L.layerGroup().addTo(map);
  map.createPane('spatial-density').style.zIndex = 365;
  map.createPane('spatial-context').style.zIndex = 390;
  map.createPane('spatial-boundary').style.zIndex = 445;
  map.getPane('spatial-boundary').style.pointerEvents = 'none';
  const renderer = L.canvas({padding: .15}), contextRenderer = L.canvas({padding: .15, pane:'spatial-context'});
  const read = cacheJson();
  const placeRequests = new Map();
  const householdLayers = new Map();
  let boundaries, boundaryLayer, mapping, buildingRequest, buildingMeta, result;
  let theme, mode = 'purpose', request = 0, paint = 0, moveTimer, drawnDensity;
  const state = Object.fromEntries(Object.keys(mapThemeInfo).map(key => [key, {dong:'', result:null, preset:'', page:0, hint:''}]));
  const gradeColors = new Map(vacancyGrades);
  const drawStatus = find('#map-search-viewport'), caption = find('#map-search-caption'), legend = find('#mapLegend');
  const supplement = find('.spatial-supplement');
  const densityOn = () => theme !== 'cond' && Boolean(find(`[name="${theme}-view"][value="density"]:checked`));
  const grades = () => Array.from(form.querySelectorAll('[name="grade"]:checked'), input => input.value);
  const filterFields = {
    cond:['purpose','structure','approvalYear','age','floors','areaBand','minArea','maxArea'],
    apt:['name','households','completionYear','kind'], vacant:[],
  };

  function addOptions(name, choices) {
    for (const [value, text] of choices) fields[name].append(new Option(text, value));
  }
  function syncFields() {
    for (const group of form.querySelectorAll('[data-source-filters]')) {
      group.hidden = group.dataset.sourceFilters !== theme;
      for (const field of group.querySelectorAll('select,input')) field.disabled = group.hidden;
    }
    const custom = theme === 'cond' && fields.areaBand.value === 'custom';
    find('#map-area-range').hidden = !custom;
    fields.minArea.disabled = fields.maxArea.disabled = !custom;
    for (const group of panel.querySelectorAll('[data-display]')) group.hidden = group.dataset.display !== theme || densityOn();
    for (const group of panel.querySelectorAll('[data-view]')) group.hidden = group.dataset.view !== theme;
    supplement.hidden = theme !== 'cond';
    find('#map-search-actions').hidden = theme === 'vacant';
    for (const item of find('#map-search-presets').children) item.setAttribute('aria-pressed', String(item.dataset.preset === state[theme].preset));
  }
  function setBusy(busy) {
    run.disabled = busy;
    output.setAttribute('aria-busy', String(busy));
    for (const item of find('#map-search-presets').children) item.disabled = busy;
  }
  function addYears(field, rows) {
    const years = [...new Set(rows.map(row => mapApprovalYear(row.useAprDay)).filter(Boolean))].sort().reverse();
    const grouped = new Map();
    for (const year of years) {
      const decade = `${year.slice(0,3)}0`;
      if (!grouped.has(decade)) grouped.set(decade, []);
      grouped.get(decade).push(year);
    }
    for (const [decade, group] of grouped) {
      const node = Object.assign(el('optgroup'), {label:`${decade}년대`});
      node.append(new Option(`${decade}년대 전체`, `${decade}s`), ...group.map(year => new Option(`${year}년`,year)));
      fields[field].append(node);
    }
  }
  addOptions('age', Object.entries(ageOptions));
  addOptions('floors', Object.entries(floorOptions));
  for (const [key, name] of modes) {
    const label = el('label');
    const radio = Object.assign(el('input'), {type:'radio', name:'spatial-mode', value:key, defaultChecked:key === mode});
    radio.onchange = () => { mode = key; applyMode(); };
    label.append(radio, name);
    find('#map-search-modes').append(label);
  }
  for (const [grade, color] of vacancyGrades) {
    const label = el('label',null,'spatial-toggle'), swatch = el('i');
    swatch.style.backgroundColor = color;
    label.append(Object.assign(el('input'), {type:'checkbox', name:'grade', value:grade, checked:true}), swatch, grade);
    find('#map-grade-filters').append(label);
  }

  function renderPresets() {
    const container = find('#map-search-presets');
    container.replaceChildren();
    if (theme !== 'cond') return;
    for (const [key, title, description, values, path] of presets) {
      const preset = button(null, 'spatial-preset');
      preset.dataset.preset = key;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
      const icon = document.createElementNS(svg.namespaceURI,'path'); icon.setAttribute('d', path); svg.append(icon);
      const text = el('span'); text.append(el('b', title), el('small', description)); preset.append(svg, text);
      preset.onclick = () => {
        for (const name of filterFields[theme]) fields[name].value = values[name] ?? '';
        fields.areaBand.value = values.minArea ? 'custom' : '';
        find('.spatial-extra-filter').open = Boolean(values.age);
        state[theme].preset = key;
        syncFields();
        if (form.reportValidity()) search();
      };
      container.append(preset);
    }
  }

  function loadBuildings() {
    buildingRequest ||= read('/data/map-search-buildings.json').then(data => {
      const buildings = unpackMapBuildings(data, today()).map(row => ({...row, src:'cond'}));
      buildingMeta = data;
      for (const [field, key] of [['purpose','mainPurps'], ['structure','strct']]) {
        addOptions(field, uniqueNames(buildings.map(row => row[key])).map(name => [name, name]));
      }
      addYears('approvalYear', buildings);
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
      const polygonBounds = point && row.geometry.type !== 'Point' ? L.geoJSON(row.geometry).getBounds() : null;
      return {...row, id:`${source}:${i}`, src:source, point, polygonBounds, hdong:row.hdong || parcelDong(parcelKey(row.pnu), mapping, [region]) || region,
        ...(source === 'apt' ? {hhld:mapHouseholds(row.hhld)} : {grade:vacancyGrade(row.grade)})};
    });
    if (source === 'apt') {
      addOptions('completionYear', apartmentDecades(rows));
      addOptions('kind', uniqueNames(rows.map(row => row.kind)).map(name => [name, name]));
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
    boundaryLayer = L.geoJSON(geometry, {pane:'spatial-boundary', interactive:false, style:{color:'#405b72', weight:1.45, opacity:.85, dashArray:'5 4', fill:false}});
    updateBoundary();
  });
  function updateBoundary() {
    if (!boundaryLayer) return;
    if (find('#spatial-show-boundary').checked) boundaryLayer.addTo(map);
    else boundaryLayer.remove();
  }
  find('#spatial-show-boundary').onchange = () => { updateBoundary(); renderLegend(); };
  for (const name of ['apt-bubbles','vacant-markers','vacant-density']) find(`#spatial-${name}`).onchange = applyMode;
  for (const input of panel.querySelectorAll('[data-view] input')) input.onchange = () => {
    closeDetail(); map.closePopup(); syncFields(); applyMode();
  };

  form.onchange = ({target}) => {
    if (target.name !== 'dong') state[theme].preset = '';
    syncFields();
    if (theme === 'vacant') { search({fit:target.name === 'dong'}); return; }
    if (result) hint.textContent = state[theme].hint = '조건이 바뀌었습니다. 검색을 눌러 적용하세요.';
  };
  form.onsubmit = event => { event.preventDefault(); search(); };
  form.onreset = event => {
    event.preventDefault();
    fields.dong.value = '';
    for (const name of filterFields[theme]) fields[name].value = '';
    state[theme].preset = '';
    if (theme === 'cond') find('.spatial-extra-filter').open = false;
    syncFields();
    search({fit:false});
  };

  async function search({fit = true} = {}) {
    const source = theme, themeState = state[source];
    const val = name => fields[name].value;
    const numeric = name => fields[name].disabled || val(name) === '' ? null : Number(val(name));
    const filters = {purpose:val('purpose'), structure:val('structure'), age:val('age'), floors:val('floors'),
      approvalYear:val('approvalYear'), areaBand:val('areaBand'), minArea:numeric('minArea'), maxArea:numeric('maxArea')};
    if (source === 'cond' && filters.minArea != null && filters.maxArea != null && filters.minArea > filters.maxArea) {
      hint.textContent = '최대 연면적은 최소 연면적 이상이어야 합니다.'; fields.maxArea.focus(); return;
    }
    const region = val('dong'), selectedGrades = grades();
    const aptFilters = Object.fromEntries(filterFields.apt.map(name => [name,val(name)]));
    const descriptions = [region || '동구 전체'];
    for (const field of filterFields.cond) if (source === 'cond' && val(field) && fields[field].selectedOptions && val(field) !== 'custom') descriptions.push(fields[field].selectedOptions[0].textContent);
    if (source === 'cond' && filters.minArea != null) descriptions.push(`연면적 ${count.format(filters.minArea)}㎡ 이상`);
    if (source === 'cond' && filters.maxArea != null) descriptions.push(`연면적 ${count.format(filters.maxArea)}㎡ 이하`);
    const id = ++request;
    setBusy(true);
    hint.textContent = '검색 자료를 불러오는 중입니다.';
    try {
      await settings;
      const rows = await (source === 'cond' ? loadBuildings() : loadPlaces(source));
      if (id !== request || theme !== source) return;
      const scope = rows.filter(row => !region || row.hdong === region);
      const matches = scope.filter(row => source === 'cond' ? matchesMapBuilding(row, filters) &&
        matchesMapYear(row.useAprDay, filters.approvalYear) && matchesMapAreaBand(row.area, filters.areaBand) :
        source === 'apt' ? matchesMapApartment(row, aptFilters) : selectedGrades.includes(row.grade));
      result = themeState.result = {source, region, scope, matches, matchIds:new Set(matches.map(row => row.id)), descriptions};
      themeState.page = 0;
      closeDetail(); map.closePopup();
      if (fit && panel.offsetWidth) fitRegion();
      renderResults(); applyMode();
      hint.textContent = themeState.hint = matches.length ? (source === 'cond' ? `검색 결과 ${count.format(matches.length)}건` : '') : '조건과 일치하는 자료가 없습니다.';
    } catch (error) {
      if (id === request) hint.textContent = '지도 자료를 불러오지 못했습니다. 검색하거나 지도 메뉴를 다시 선택해 주세요.';
      console.error('[spatial search]', error);
    } finally {
      if (id === request) setBusy(false);
    }
  }

  function fitRegion() {
    const boundary = result.region && boundaries.features.find(row => row.properties.adm_nm.split(' ').at(-1) === result.region);
    const points = result.matches.filter(row => row.point).map(row => [row.point[1], row.point[0]]);
    const options = {maxZoom:17, paddingTopLeft:[getComputedStyle(dock).position === 'absolute' ? dock.offsetWidth + 30 : 20, 25],
      paddingBottomRight:[45,25], animate:false};
    if (points.length && (result.region || points.length <= VIEW_LIMIT)) map.fitBounds(L.latLngBounds(points).pad(.1), options);
    else if (boundary) map.fitBounds(L.geoJSON(boundary).getBounds(), options);
  }

  const format = (value, unit) => value == null ? '—' : `${decimal.format(value)}${unit}`;
  function renderResults() {
    if (theme !== 'cond') return;
    const query = find('#map-search-query'), metrics = find('#map-search-metrics'), distribution = find('#map-search-distribution');
    const list = find('#map-search-list'), source = find('#map-search-source');
    if (!result) {
      query.textContent = '대상 지역과 조건을 선택하거나 빠른 검색을 실행하세요.';
      for (const item of [metrics, distribution, list, source]) { item.hidden = true; item.replaceChildren(); }
      return;
    }
    const {matches, descriptions} = result;
    const stats = summarizeMapBuildings(matches);
    const located = matches.filter(row => row.point).length;
    query.textContent = `${descriptions.join(' · ')}${matches.length ? '' : ' · 일치하는 결과 없음'}`;
    const summary = el('dl', null, 'spatial-metrics');
    const items = [
      ['검색 건축물', `${count.format(stats.count)}동`],
      ['평균 경과연수', format(stats.averageAge, '년'), `사용승인일 확인 ${count.format(stats.ageCount)}동`],
      ['평균 지상층수', format(stats.averageFloors, '층'), `층수 확인 ${count.format(stats.floorCount)}동`],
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
    source.textContent = [`건축HUB 표제부 ${buildingMeta.sourceDate} 조회 · 건물 윤곽 ${buildingMeta.footprintDate || '공개 자료 기준'}`,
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
    const themeState = state[theme], page = themeState.page;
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
      const step = n => { themeState.page += n; renderList(list); (list.querySelector(n > 0 ? '.spatial-pager button:last-child:not(:disabled)' : '.spatial-pager button:first-child:not(:disabled)') || details.firstElementChild).focus(); };
      previous.onclick = () => step(-1); next.onclick = () => step(1);
      pager.append(previous, el('span', `${count.format(page + 1)} / ${count.format(last)}`), next); entries.append(pager);
    }
    details.lastElementChild.replaceChildren(entries);
  }

  function renderLegend(style = mapStyle(mode, result?.source === 'cond' ? result.matches : [])) {
    if (!theme) return;
    const density = densityOn();
    const modeLabel = theme === 'cond' ? mapModes[mode] : theme === 'apt' ? (density ? '세대수 히트맵' : '단지 필지 · 세대수') : (density ? '빈집 격자 지도' : '등급별 표시');
    caption.textContent = `${result?.region || '동구 전체'} · ${modeLabel}`;
    const entries = theme === 'cond' ? [
      ...(mode === 'match' ? [['건축물 · 일치',matchColors.cond]] : style.legend),
      ...(result && result.scope.length > result.matches.length ? [['건축물 · 불일치',contextColor]] : []),
    ] : theme === 'apt' ? [['단지 필지',matchColors.apt,'outline'], ...(density ?
      [['낮은 밀집도 → 높은 밀집도',`linear-gradient(to right, ${heatColors.join(',')})`,'ramp']] :
      find('#spatial-apt-bubbles').checked ? [['원 크기: 세대수',matchColors.apt,'circle']] : [])] : density ?
      gridBands.map(([,label,color]) => [label,color]) : [
        ...vacancyGrades.map(([label,color]) => [label,color,'circle']),
        ...(find('#spatial-vacant-density').checked ? [['밀집지역 · 약 250m 격자 내 4개소 이상','#d8a151','halo']] : []),
      ];
    if (find('#spatial-show-boundary').checked && boundaryLayer) entries.push(['행정동 경계','#405b72','boundary']);
    legend.replaceChildren(...entries.map(([label, color, shape]) => {
      const item = el('li'), swatch = el('i',null,shape);
      swatch.style.setProperty('--swatch',color);
      item.append(swatch, label); return item;
    }));
  }

  function applyMode() {
    clearTimeout(moveTimer);
    if (!theme || !panel.offsetWidth) return;
    const style = mapStyle(mode, theme === 'cond' ? result?.matches || [] : []);
    renderLegend(style);
    drawMap(style);
  }

  function clearDensity() {
    drawnDensity = null;
    densityLayer.clearLayers(); gridLabels.clearLayers();
  }

  function drawDensity(active) {
    if (!active) { if (drawnDensity) clearDensity(); return; }
    if (drawnDensity !== result) {
      clearDensity(); drawnDensity = result;
      if (theme === 'apt') {
        if (result.heat === undefined) {
          const heat = householdHeat(result.matches);
          result.heat = null;
          if (heat) {
            const canvas = el('canvas');
            canvas.width = heat.width; canvas.height = heat.height;
            const ctx = canvas.getContext('2d'), image = ctx.createImageData(heat.width, heat.height);
            colorHouseholdHeat(heat.values, image.data);
            ctx.putImageData(image, 0, 0);
            result.heat = {src:canvas.toDataURL(), bounds:heat.bounds};
          }
        }
        if (result.heat) L.imageOverlay(result.heat.src, result.heat.bounds,
          {pane:'spatial-density', alt:'공동주택 세대수 가중 밀집도', className:'spatial-household-heat'}).addTo(densityLayer);
      } else {
        result.grid ??= vacancyGrid(result.matches);
        for (const cell of result.grid) {
          const color = gridBands.find(([upper]) => cell.count <= upper)[2];
          const text = `이 격자의 빈집 ${count.format(cell.count)}개소`;
          const layer = L.rectangle(cell.bounds,{pane:'spatial-density',className:'spatial-grid-cell', color:'#954929', weight:1,
            opacity:.8, fillColor:color, fillOpacity:.73}).bindPopup(el('strong',text)).addTo(densityLayer);
          const path = layer.getElement();
          if (path) {
            path.setAttribute('tabindex','0'); path.setAttribute('role','button'); path.setAttribute('aria-label',text);
            path.addEventListener('keydown', event => {
              if (event.key === 'Enter' || event.key === ' ') { L.DomEvent.stop(event); layer.openPopup(); }
            });
          }
          L.marker(layer.getBounds().getCenter(), {interactive:false,keyboard:false,
            icon:L.divIcon({className:'spatial-grid-count',html:el('span', count.format(cell.count)),iconSize:[22,20]})}).addTo(gridLabels);
        }
      }
    }
    if (theme === 'vacant') {
      if (map.getZoom() >= 14) gridLabels.addTo(map);
      else gridLabels.remove();
    }
  }

  async function drawMap(style) {
    const token = ++paint;
    if (!result) { drawStatus.textContent = ''; return; }
    const density = densityOn(), grid = density && theme === 'vacant';
    drawDensity(density);
    const {scope, matches, matchIds} = result;
    const view = map.getBounds().pad(.06);
    const inView = row => row.point && (view.contains([row.point[1], row.point[0]]) || (row.polygonBounds && view.intersects(row.polygonBounds)));
    const visibleMatches = matches.filter(inView);
    const visibleContext = scope.filter(row => row.src === 'cond' && !matchIds.has(row.id) && inView(row));
    const shownMatches = sampleMapRows(visibleMatches, VIEW_LIMIT);
    const chosen = grid ? [] : [...shownMatches, ...sampleMapRows(visibleContext, VIEW_LIMIT - shownMatches.length)];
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
    if (theme !== 'apt') symbols.clearLayers();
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
      if (row.src !== 'cond') { drawPlace(row, density); continue; }
      const feature = row.shape && shapes.get(row.shape);
      if (feature && parcelKey(feature.properties.pnu) === row.pnu) { draw(row, feature.geometry, match); continue; }
      if (!points.has(row.pnu)) points.set(row.pnu, {row, matches:[]});
      if (match) points.get(row.pnu).matches.push(row);
    }
    for (const {row, matches: sameParcel} of points.values()) draw(sameParcel[0] || row, null, Boolean(sameParcel.length), sameParcel.length ? sameParcel : null);
    if (theme === 'apt') {
      const markerRows = density ? [] : find('#spatial-apt-bubbles').checked ? chosen : chosen.filter(row => !row.polygonBounds);
      const markers = visibleHouseholdMarkers(markerRows, ([x,y]) => map.latLngToContainerPoint([y,x]));
      const visible = new Set(markers.map(({row}) => row.id));
      for (const [id, layer] of householdLayers) if (!visible.has(id)) {
        symbols.removeLayer(layer);
        householdLayers.delete(id);
      }
      // Preserve existing nodes when panning to avoid replacing the focused or pressed button.
      for (const marker of markers) if (!householdLayers.has(marker.row.id)) drawHouseholdMarker(marker);
    }
    if (density) {
      drawStatus.textContent = grid ? `약 ${gridSize}m × ${gridSize}m · 선택한 등급의 빈집을 격자별로 집계합니다. ${result.grid.length ? '격자를 누르면 개소수를 확인할 수 있습니다.' : '표시할 격자가 없습니다.'}` :
        `조건에 맞는 단지의 확인된 세대수를 기준으로, 약 ${heatRadius}m 반경 안에서 가까울수록 더 크게 반영합니다. 색은 실제 세대수 합계가 아닙니다.${result.heat ? '' : ' 표시할 위치·세대수 자료가 없습니다.'}`;
      return;
    }
    if (theme === 'vacant' && find('#spatial-vacant-density').checked) {
      result.grid ??= vacancyGrid(matches);
      for (const {centroid, count:n} of result.grid) if (n >= 4) L.circle(centroid,
        {pane:'spatial-density', radius:Math.min(170,45+n*6), interactive:false, stroke:false, fillColor:'#d99e45', fillOpacity:.22}).addTo(background);
    }
    drawStatus.textContent = [
      ...(theme === 'cond' ? [`현재 화면 일치 ${count.format(shownMatches.length)}건`] : []),
      ...(visibleMatches.length + visibleContext.length > VIEW_LIMIT ? ['표시 한도 적용 · 더 자세히 보려면 지도를 확대하세요'] : []),
      ...(errors ? ['일부 윤곽을 대표점으로 표시했습니다'] : []),
      ...(theme === 'cond' ? ['윤곽을 구분할 수 없는 건축물은 지번 대표점으로 표시합니다'] : theme === 'apt' ?
        ['필지와 확인된 세대수를 표시합니다. 원이 겹치면 큰 단지부터 표시합니다'] : ['빈집 필지와 등급별 대표점을 표시합니다']),
    ].join(' · ');
  }
  function drawPlace(row, density) {
    const apt = row.src === 'apt';
    const color = apt ? matchColors.apt : gradeColors.get(row.grade);
    const latlng = [row.point[1],row.point[0]];
    const select = layer => layer.on('click', event => {
      if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
      showDetail(row.src, row);
    });
    if (row.polygonBounds) {
      select(L.geoJSON(row.geometry,{renderer, bubblingMouseEvents:false,
        style:{renderer, color, opacity:density ? .68 : 1, weight:density ? 1 : apt ? 2 : 1.6, dashArray:apt ? '5 4' : null, fillColor:color, fillOpacity:density ? 0 : apt ? .22 : .49}})).addTo(foreground);
    }
    if (!apt && (find('#spatial-vacant-markers').checked || !row.polygonBounds)) select(L.circleMarker(latlng,
      {renderer, radius:5.5, color:'#fff', weight:1.6, fillColor:color, fillOpacity:1,bubblingMouseEvents:false})).addTo(symbols);
  }
  function drawHouseholdMarker({row, households, size}) {
    const node = button(households ? count.format(households) : '—');
    const title = `${rowName(row)} · ${households ? count.format(households)+'세대' : '세대수 미확인'}`;
    node.title = title;
    node.setAttribute('aria-label',title);
    L.DomEvent.disableClickPropagation(node);
    node.addEventListener('click', () => showDetail(row.src,row));
    const icon = L.divIcon({className:'spatial-apt-marker',html:node,iconSize:[size,size]});
    const [x,y] = row.point;
    householdLayers.set(row.id,L.marker([y,x],{icon,keyboard:false,interactive:false,zIndexOffset:size}).addTo(symbols));
  }

  function clearLayers() {
    background.clearLayers(); foreground.clearLayers(); symbols.clearLayers();
    householdLayers.clear(); clearDensity();
  }
  function selectTheme(source) {
    if (source !== theme) {
      if (theme) state[theme].dong = fields.dong.value;
      ++request; ++paint;
      theme = source;
      fields.dong.value = state[source].dong;
      panel.dataset.theme = source;
      const titleIcon = panel.parentElement.querySelector(`[data-map-sub="${source}"] svg`).cloneNode(true);
      find('#spatial-title').replaceChildren(titleIcon, mapThemeInfo[source][0]);
      find('#spatial-search-title').textContent = mapThemeInfo[source][1];
      closeDetail(); map.closePopup(); clearLayers();
      result = state[source].result;
      hint.textContent = state[source].hint;
      renderPresets(); syncFields(); renderResults();
      setBusy(false);
    }
    if (!result && output.getAttribute('aria-busy') !== 'true') search({fit:false});
    else applyMode();
  }
  map.on('moveend', () => { clearTimeout(moveTimer); moveTimer = setTimeout(applyMode, 130); });
  const invalidate = () => { if (panel.offsetWidth) { map.invalidateSize({pan:false}); applyMode(); } };
  map.on('enterFullscreen exitFullscreen', () => requestAnimationFrame(invalidate));
  return {map, selectTheme};
}
