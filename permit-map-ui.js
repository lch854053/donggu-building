import { permitMapGroups } from './permit-map-data.js?v=2';
import { housingParcelLabel } from './permit-housing-names.js';

const defaultColors = ['#3179c9', '#dc9132', '#359069'];
const number = new Intl.NumberFormat('ko-KR');

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
}

function markerFill(stages, counts, total, colors) {
  let offset = 0;
  const stops = stages.flatMap(([stage], i) => {
    const count = counts.get(stage);
    if (!count) return [];
    const start = offset;
    offset += count;
    return [`${colors[i]} ${start / total * 100}% ${offset / total * 100}%`];
  });
  return stops.length === 1 ? stops[0].split(' ')[0] : `conic-gradient(${stops.join(',')})`;
}

export function createPermitMap({ canvas, status, filters, colors = defaultColors, renderPopup }) {
  let map, markers, dataset, loading, rows = [], stages = [], source, names, selected = '';
  let pendingBounds;
  function fitMap() {
    if (!map || !canvas.clientWidth) return;
    map.invalidateSize({ pan: false });
    if (!pendingBounds) return;
    map.fitBounds(pendingBounds, { padding: [25, 25], maxZoom: 16, animate: false });
    pendingBounds = null;
  }

  function plot(fit = true) {
    if (!map) return;
    const { parcels, plotted, total } = permitMapGroups(rows, dataset.points, stages, selected, Boolean(renderPopup));
    const missing = total - plotted;
    map.closePopup();
    markers.clearLayers();
    const bounds = L.latLngBounds([]);
    for (const parcel of parcels.sort((a, b) => b.count - a.count)) {
      const [lng, lat] = parcel.point;
      const size = Math.min(50, Math.round(17 + Math.sqrt(parcel.count - 1) * 6));
      const complex = names?.get(parcel.key);
      const label = complex ? housingParcelLabel(parcel.key, complex) : parcel.key;
      const name = `${label} · ${number.format(parcel.count)}건`;
      const dot = node('span');
      dot.style.background = markerFill(stages, parcel.stages, parcel.count, colors);
      dot.setAttribute('aria-hidden', 'true');
      const popup = node('div');
      popup.append(node('strong', label));
      const list = node('ul');
      if (renderPopup) popup.append(renderPopup(parcel.rows));
      else {
        for (const [stage] of stages) {
          const count = parcel.stages.get(stage);
          if (count) list.append(node('li', `${stage} ${number.format(count)}건`));
        }
        popup.append(list);
      }
      L.marker([lat, lng], {
        title: name,
        icon: L.divIcon({ html: dot, className: 'permit-map-marker', iconSize: [size, size] }),
      }).bindPopup(popup).addTo(markers);
      bounds.extend([lat, lng]);
    }
    status.textContent = !total ? '선택한 조건에 해당하는 이력이 없습니다.'
      : `전체 ${number.format(total)}건 중 지도에 ${number.format(plotted)}건 표시` + (missing ? ` · 위치 자료 없음 ${number.format(missing)}건` : '');
    if (fit) {
      const [west, south, east, north] = dataset.bounds;
      pendingBounds = bounds.isValid() ? bounds : [[south, west], [north, east]];
      fitMap();
    }
  }

  async function init() {
    if (loading || map || !canvas.clientWidth) return;
    loading = true;
    status.textContent = '지도 위치 자료를 불러오는 중…';
    try {
      const L = globalThis.L;
      if (!L) throw new Error();
      const response = await fetch('/data/permit-map-points.json');
      if (!response.ok) throw new Error();
      dataset = await response.json();
      if (dataset.version !== 1 || !dataset.points || dataset.bounds?.length !== 4) throw new Error();
      map = L.map(canvas, { scrollWheelZoom: false, minZoom: 10, maxZoom: 19, zoomControl: false });
      L.control.zoom({ position: 'topright', zoomInTitle: '지도 확대', zoomOutTitle: '지도 축소' }).addTo(map);
      L.tileLayer('/api/vworld-tile?layer=Base&z={z}&y={y}&x={x}', { maxZoom: 19, attribution: '배경지도 © VWorld' }).addTo(map);
      markers = L.layerGroup().addTo(map);
      plot();
    } catch {
      map?.remove();
      map = undefined;
      status.textContent = '지도를 불러오지 못했습니다. ';
      const retry = node('button', '다시 불러오기');
      retry.type = 'button';
      retry.className = 'btn';
      retry.addEventListener('click', init);
      status.append(retry);
    } finally {
      loading = false;
    }
  }

  function updateFilters() {
    filters.replaceChildren(...[['전체'], ...stages].map(([label], i) => {
      const value = i ? label : '';
      const button = node('button', label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(selected === value));
      if (i) {
        const swatch = node('span');
        swatch.style.background = colors[i - 1];
        swatch.setAttribute('aria-hidden', 'true');
        button.prepend(swatch);
      }
      button.addEventListener('click', () => {
        if (selected === value) return;
        selected = value;
        for (const child of filters.children) child.setAttribute('aria-pressed', String(child === button));
        plot(false);
      });
      return button;
    }));
  }

  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      if (map) fitMap();
      else init();
    }
  }, { rootMargin: '160px' });
  observer.observe(canvas);

  return (nextSource, nextRows, nextStages, nextNames) => {
    rows = nextRows;
    stages = nextStages;
    names = nextNames;
    if (source !== nextSource) {
      source = nextSource;
      selected = '';
      updateFilters();
    }
    if (map) plot();
  };
}
