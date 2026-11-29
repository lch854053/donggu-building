import { dashboardChartTypes, dashboardRecentLists, dashboardTypes, dashboardView, unpackDashboard } from './dashboard-data.js?v=3';

const root = document.querySelector('#tab-dashboard');
const get = name => root.querySelector(`#city-${name}`);
const district = get('district'), period = get('period'), retry = get('retry');
const names = Object.fromEntries(dashboardTypes.map(item => [item.key, item]));
const number = new Intl.NumberFormat('ko-KR');
const format = n => number.format(n);
const dot = key => {
  const node = el('i', '', 'city-dot');
  node.style.setProperty('--tone', names[key].color);
  node.setAttribute('aria-hidden', 'true');
  return node;
};
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, className, action) => Object.assign(el('button', text, className), {type:'button', onclick:action});
const legend = (node, keys) => node.replaceChildren(...keys.map(key => {
  const item = el('li');
  item.append(dot(key), names[key].label);
  return item;
}));
const region = () => district.value || '동구 전체';
let data, view, map, outlines, markers, boundaries;
let markerIndex = new Map();

async function json(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function metrics() {
  for (const group of ['arch','housing']) {
    get(`${group}-metrics`).replaceChildren(...dashboardTypes.filter(type => type.group === group).map(({key, short, color}) => {
      const card = el('div'), value = el('dd');
      card.style.setProperty('--tone', color);
      value.append(el('strong', view ? format(view.counts[key]) : '—'));
      if (view) value.append(el('small', '건'));
      card.append(el('dt', short), value);
      return card;
    }));
  }
}

function empty(title, description) {
  const state = el('div', '', 'city-empty');
  state.append(el('strong', title));
  if (description) state.append(el('span', description));
  return state;
}

function rank() {
  if (!view.districts.length) {
    const state = empty('이 기간에 확인된 기록이 없습니다.', '기간을 넓히면 이전 공개 기록을 볼 수 있습니다.');
    if (+period.value < 12) state.append(button(+period.value === 3 ? '최근 6개월 보기' : '최근 1년 보기', 'city-action city-compact-action', () => {
      period.value = period.value === '3' ? '6' : '12';
      period.focus({preventScroll:true});
      render();
    }));
    get('rank').replaceChildren(state);
    return;
  }
  const max = view.districts[0][1];
  const list = items => {
    const node = el('ol', '', 'city-ranking');
    for (const [name, n] of items) {
      const item = el('li');
      const row = data.districts.includes(name) && !district.value ? button('', 'city-rank-row', () => {
        district.value = name;
        district.focus({preventScroll:true});
        render();
      }) : el('div', '', 'city-rank-row');
      const track = el('span', '', 'city-rank-track'), bar = el('i');
      bar.style.width = `${100 * n / max}%`;
      track.append(bar);
      track.setAttribute('aria-hidden', 'true');
      row.append(el('span', name), track, el('b', `${format(n)}건`));
      item.append(row);
      node.append(item);
    }
    return node;
  };
  get('rank').replaceChildren(list(view.districts.slice(0,6)));
  if (view.districts.length > 6) {
    const more = el('details', '', 'city-rank-more');
    more.append(el('summary', '나머지 지역 보기'), list(view.districts.slice(6)));
    get('rank').append(more);
  }
}

function chart() {
  const keys = dashboardChartTypes;
  if (!view.months.length) {
    get('chart-period').textContent = '';
    get('chart').replaceChildren(empty('월별 공개 기록이 없습니다.'));
    return;
  }
  const plot = el('div', '', 'city-plot'), axis = el('div', '', 'city-axis');
  const bars = el('div', '', 'city-bars'), tip = el('div', '', 'city-chart-tip');
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true'); // Each chart button already announces the same values.
  const max = Math.max(...view.months.flatMap(row => keys.map(key => row[key])));
  const step = Math.max(1, Math.ceil(max / 4));
  axis.setAttribute('aria-hidden', 'true');
  for (let i = 4; i >= 0; i--) axis.append(el('span', format(i * step)));
  let active;
  function hide(group) {
    if (!active || active !== group) return;
    tip.hidden = true;
    active.removeAttribute('data-highlight');
    active = null;
  }
  for (const item of view.months) {
    const group = button('', 'city-chart-month', () => { if (active !== group) show(); });
    const month = `${item.month.slice(0,4)}년 ${+item.month.slice(5)}월`;
    const values = keys.map(key => `${names[key].label} ${format(item[key])}건`);
    group.setAttribute('aria-label', `${month}: ${values.join(', ')}`);
    const columns = el('span', '', 'city-chart-columns');
    columns.setAttribute('aria-hidden', 'true');
    for (const key of keys) {
      const bar = el('i');
      bar.style.setProperty('--tone', names[key].color);
      bar.style.setProperty('--bar', `${100 * item[key] / (4 * step)}%`);
      columns.append(bar);
    }
    group.append(columns, el('span', `${+item.month.slice(5)}월`, 'city-chart-label'));
    function show() {
      if (active !== group) hide(active);
      active = group;
      group.setAttribute('data-highlight','');
      const valueList = el('ul');
      values.forEach((text, i) => {
        const line = el('li');
        line.append(dot(keys[i]), text);
        valueList.append(line);
      });
      tip.replaceChildren(el('strong',month), valueList);
      tip.hidden = false;
      const box = plot.getBoundingClientRect(), bar = group.getBoundingClientRect();
      tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, bar.left + (bar.width - tip.offsetWidth) / 2 - box.left))}px`;
    }
    group.onpointerenter = event => { if (event.pointerType !== 'touch') show(); };
    group.onpointerleave = () => { if (!group.matches(':focus-visible')) hide(group); };
    group.onfocus = show;
    group.onblur = () => hide(group);
    group.onkeydown = event => { if (event.key === 'Escape') hide(group); };
    bars.append(group);
  }
  plot.append(axis, bars, tip);
  const key = el('ul', '', 'city-legend');
  legend(key, keys);
  get('chart-period').textContent = `${view.months[0].month} ~ ${view.months.at(-1).month} · 공개 기록 기준`;
  get('chart').replaceChildren(plot, key);
}

function recentList(rows, earlier) {
  const list = el('ul', '', 'city-activity');
  for (const record of rows) {
    const item = el('li');
    const row = !earlier && record.point && map ? button('', 'city-activity-row', () => {
      markerIndex.get(record.id)?.openPopup();
      get('map-title').scrollIntoView({block:'nearest'});
    }) : el('div', '', 'city-activity-row');
    const label = el('span');
    label.append(el('strong', `${record.district || '행정동 미분류'} ${names[record.type].label}`, 'city-activity-label'),
      el('small', record.address.replace(/^.*?동구\s+/, '') || '주소 미확인', 'city-activity-address'));
    if (names[record.type].group === 'housing' && record.detail) label.append(el('small', record.detail, 'city-activity-address'));
    const date = el('time', record.day.slice(5).replace('-', '.'));
    date.dateTime = record.day;
    date.title = record.day;
    row.append(dot(record.type), label, date);
    item.append(row);
    list.append(item);
  }
  return list;
}

function recent(preserveOpen = false) {
  const {isEarlier, initial, extra} = dashboardRecentLists(view);
  const container = get('recent');
  get('recent-period').textContent = isEarlier ? '선택 기간 이전' : '선택 기간 내';
  if (!initial.length) {
    container.replaceChildren(empty('표시할 변화 기록이 없습니다.', '다른 행정동이나 기간을 선택해 보세요.'));
    return;
  }
  const items = [];
  if (isEarlier) items.push(el('p','선택한 기간에 기록이 없어 앞선 공개 기록을 보여드립니다.', 'city-note city-recent-notice'));
  items.push(recentList(initial, isEarlier));
  if (extra.length) {
    const disclosure = el('details', '', 'city-recent-more');
    const previous = container.querySelector('.city-recent-more');
    disclosure.open = preserveOpen && Boolean(previous?.open);
    const summary = el('summary');
    summary.append(el('span', `펼치기 · ${format(extra.length)}건 더 보기`, 'city-recent-expand'), el('span', '접기', 'city-recent-collapse'));
    disclosure.append(summary, recentList(extra, isEarlier));
    items.push(disclosure);
  }
  const keepFocus = preserveOpen && document.activeElement?.matches('.city-recent-more summary');
  container.replaceChildren(...items);
  if (keepFocus) container.querySelector('.city-recent-more summary')?.focus({preventScroll:true});
}

function paintMap() {
  if (!map || !view) return;
  const L = window.L;
  const visible = view.events.filter(row => row.point);
  map.closePopup();
  markerIndex = new Map();
  markers.clearLayers();
  const groups = new Map();
  for (const row of visible) {
    const key = row.point.join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const group of groups.values()) {
    const [row] = group;
    const popup = el('div');
    for (const item of group) {
      const info = el('div', '', 'city-popup-row');
      info.append(el('strong', `${item.day} · ${names[item.type].label}`),
        el('div', [item.district, item.address, item.detail].filter(Boolean).join(' · ')));
      popup.append(info);
    }
    const size = group.length > 1 ? 24 : 14;
    const html = el('span', group.length > 1 ? format(group.length) : '');
    const icon = L.divIcon({className:'city-marker', html, iconSize:[size,size]});
    const pin = L.marker([row.point[1],row.point[0]], {icon, title:`${row.address || row.district} · ${group.length}건`, alt:`${row.address || row.district} · ${group.length}건`});
    pin.addTo(markers).bindPopup(popup);
    pin.getElement()?.style.setProperty('--tone', names[row.type].color);
    for (const item of group) markerIndex.set(item.id, pin);
  }
  outlines.setStyle(feature => ({color:'#56728c', weight:feature.properties.adm_nm.endsWith(` ${district.value}`) ? 2 : 1,
    opacity:.67, fillColor:'#dae6e0', fillOpacity:district.value && feature.properties.adm_nm.endsWith(` ${district.value}`) ? .28 : .05}));
  const bounds = district.value ? L.geoJSON(boundaries.features.filter(feature => feature.properties.adm_nm.endsWith(` ${district.value}`))).getBounds() : markers.getBounds();
  const fit = bounds.isValid() ? bounds : outlines.getBounds();
  if (fit.isValid() && root.offsetWidth) map.fitBounds(fit, {padding:[19,19], maxZoom:16, animate:false});
  get('map-status').textContent = view.events.length ? `${format(visible.length)} / ${format(view.events.length)}건 위치 표시` : '선택 기간 내 표시할 기록 없음';
}

function setupMap(geometry) {
  const L = window.L;
  if (!L) throw new Error('지도 라이브러리 없음');
  boundaries = geometry;
  map = L.map(get('map'), {scrollWheelZoom:false, maxZoom:19, minZoom:10});
  map.setView([35.148,126.932], 13);
  L.tileLayer('/api/vworld-tile?layer=Base&z={z}&y={y}&x={x}', {attribution:'VWorld', maxZoom:19}).addTo(map);
  outlines = L.geoJSON(geometry, {interactive:false}).addTo(map);
  markers = L.featureGroup().addTo(map);
  legend(get('map-legend'), dashboardTypes.map(({key}) => key));
  const grouped = el('li');
  grouped.textContent = '숫자: 같은 위치의 기록 수';
  get('map-legend').append(grouped);
  new ResizeObserver(entries => {
    if (entries[0].contentRect.width > 0) {
      map.invalidateSize();
      paintMap();
    }
  }).observe(get('map'));
  paintMap();
  if (view) recent(true);
}

function openSection(tab) {
  window.switchTab(tab);
  document.querySelector(`#tab-btn-${tab}`).focus();
  window.scrollTo(0,0);
}

function sources() {
  const items = [
    ['건축HUB 건축인허가 기본개요', '건축허가·사용승인', data.sources.arch, 'permits'],
    ['건축HUB 건축사업 진행현황', '실착공일이 있는 진행현황 수록 사업만 집계', data.sources.projects, 'permits'],
    ['건축HUB 주택인허가 기본개요', '승인일·착공일·사용검사일 기준 · 날짜가 없는 참고 행위 제외', data.sources.housing, 'permits'],
    ['지도 · 행정동 경계', 'VWorld 배경지도 · 공개 행정동 경계 · 확인된 지번 위치만 표시'],
  ];
  const list = el('ul', '', 'city-source-list');
  for (const [label, description, item, tab] of items) {
    const li = el('li');
    li.append(tab ? button(label,'city-source-link', () => openSection(tab)) : el('b', label),
      el('small', description),
      ...(item ? [el('small', `수집 ${item.collected} · 최근 기록 ${item.latest || '미확인'}`)] : []));
    list.append(li);
  }
  get('source-body').replaceChildren(list, el('p','공개 자료에서 확인된 날짜별 기록만 집계합니다. 실제 전체 변화 건수와 다를 수 있습니다. 행정동이 미분류된 기록은 동구 전체 집계에만 포함됩니다.', 'city-note'));
}

function render() {
  view = dashboardView(data, {district:district.value, months:+period.value});
  get('status').textContent = `${region()} · ${view.from} ~ ${view.through} · 자료 수집일 기준`;
  metrics();
  rank();
  chart();
  paintMap();
  recent();
}

async function load() {
  retry.hidden = true;
  get('status').textContent = '공개 자료를 불러오고 있습니다.';
  try {
    data = unpackDashboard(await json('/data/city-dashboard.json?v=2'));
    district.append(...data.districts.map(name => new Option(name, name)));
    district.disabled = period.disabled = false;
    sources();
    render();
  } catch (error) {
    console.error('[city dashboard]', error);
    get('status').textContent = '도시 변화 자료를 불러오지 못했습니다.';
    retry.hidden = false;
  }
}

district.onchange = period.onchange = render;
retry.onclick = load;
metrics();
load();
json('/data/permit-admin-boundaries.geojson').then(setupMap).catch(() => {
  get('map').replaceChildren(empty('지도를 불러오지 못했습니다.', '집계와 목록은 계속 확인할 수 있습니다.'));
});
