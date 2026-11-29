import {buildDongProfiles, profileAxes, radarValues} from './dong-profile.js?v=2';
import {loadVacantList} from './vacant-source.js';

const localNumber = new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 1});
const number = value => value == null ? '자료 없음' : localNumber.format(value);
const percent = value => value == null ? '자료 없음' : `${number(value)}%`;
const node = (tag, text, css) => {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (css) el.className = css;
  return el;
};
const svgNode = (tag, attrs, text) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text) el.textContent = text;
  return el;
};

async function read(path, version = '') {
  const response = await fetch(`/${path}.json${version ? `?v=${version}` : ''}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function radar(profiles, maxima) {
  const svg = svgNode('svg', {viewBox: '0 0 420 340', 'aria-hidden': 'true'});
  const cx = 210, cy = 170;
  const position = (i, value) => [cx + 121 * value * Math.sin(i * Math.PI / 3), cy - 121 * value * Math.cos(i * Math.PI / 3)];
  for (const scale of [.25, .5, .75, 1]) {
    svg.append(svgNode('polygon', {class: 'dp-grid-line', points: profileAxes.map((_, i) => position(i, scale).join(',')).join(' ')}));
  }
  profileAxes.forEach(({label}, i) => {
    const [x, y] = position(i, 1);
    const [tx, ty] = position(i, 1.31);
    const words = label === '주거용 연면적 비율' ? ['주거용', '연면적 비율'] : [label];
    const text = svgNode('text', {x: tx, y: ty, 'text-anchor': 'middle', 'dominant-baseline': 'middle'});
    words.forEach((word, j) => text.append(svgNode('tspan', {x: tx, dy: words.length === 1 ? 0 : j ? 17 : -8}, word)));
    svg.append(svgNode('line', {class: 'dp-grid-line', x1: cx, y1: cy, x2: x, y2: y}), text);
  });
  for (const [profile, css] of [...profiles].reverse()) {
    const points = radarValues(profile, maxima).map((value, i) => value == null ? null : position(i, value));
    const line = points.every(Boolean)
      ? svgNode('polygon', {points: points.map(p => p.join(',')).join(' ')})
      : svgNode('path', {d: points.map((p, i) => {
        const previous = points[(i + points.length - 1) % points.length];
        return p && previous ? `M${previous.join(',')}L${p.join(',')}` : '';
      }).join(' '), fill: 'none'});
    const layer = svgNode('g', {class: css});
    layer.append(line);
    for (const p of points.filter(Boolean)) layer.append(svgNode('circle', {cx: p[0], cy: p[1], r: 3.4}));
    svg.append(layer);
  }
  return svg;
}

function renderSummary(container, profile) {
  const cards = [
    ['전체 건축물', `${number(profile.buildings)}동`, '수록된 건물 도형 기준'],
    ['30년 이상 노후건축물', percent(profile.oldRatio), `연도 확인 ${number(profile.ageKnown)}동 중 ${number(profile.old)}동`],
    ['빈집', `${number(profile.vacant)}개소`, '동구 공개 목록 기준'],
    ['공동주택 비율', percent(profile.collectiveShare), `전체 ${number(profile.totalHomes)}호 중 ${number(profile.collectiveHomes)}호`],
  ];
  container.replaceChildren(...cards.map(([label, value, detail]) => {
    const card = node('div');
    const result = node('dd');
    result.append(node('strong', value), node('span', detail));
    card.append(node('dt', label), result);
    return card;
  }));
}

function renderTable(table, pairs) {
  const header = node('tr');
  for (const label of ['지표', ...pairs.map(([name]) => name)]) {
    const th = node('th', label);
    th.scope = 'col';
    header.append(th);
  }
  table.tHead.replaceChildren(header);
  table.tBodies[0].replaceChildren(...profileAxes.map(({key, label, unit}) => {
    const tr = node('tr'), th = node('th', label);
    th.scope = 'row';
    tr.append(th, ...pairs.map(([, profile]) => node('td', profile[key] == null ? '자료 없음' :
      `${number(profile[key])}${unit === '%' ? '' : ' '}${unit}`)));
    return tr;
  }));
}

export function mountDongProfile(panel) {
  const find = selector => panel.querySelector(selector);
  const status = find('.dp-status'), retry = find('.dp-retry'), body = find('.dp-body');
  const primary = find('#dp-dong'), compare = find('#dp-compare');
  async function load() {
    retry.hidden = true;
    status.hidden = false;
    status.textContent = '행정동 자료를 불러오는 중입니다.';
    try {
      const [buildings, permits, housing, floors, vacant] = await Promise.all([
        read('data/dong-profile-buildings'), read('data/dong-profile-permits', '2'), read('data/dong-profile-housing'),
        read('data/dong-profile-floor-area'), loadVacantList(),
      ]);
      const {profiles, district, maxima, vacantDates, vacantUnknown} = buildDongProfiles({buildings, permits, housing, floors, vacant});
      const names = [...profiles.keys()];
      const districtLabel = '동구 기준값';
      const option = (text, value = text) => new Option(text, value);
      primary.replaceChildren(...names.map(name => option(name)));
      if (profiles.has('계림2동')) primary.value = '계림2동';

      function render() {
        const name = primary.value, oldCompare = compare.value;
        compare.replaceChildren(option(districtLabel, ''), ...names.filter(d => d !== name).map(d => option(d)));
        compare.value = oldCompare !== name && profiles.has(oldCompare) ? oldCompare : '';
        const compared = compare.value;
        const pairs = [[name, profiles.get(name)], [compared || districtLabel, profiles.get(compared) || district]];
        const themes = ['dp-series-main', compared ? 'dp-series-peer' : 'dp-series-district'];
        renderSummary(find('.dp-summary'), pairs[0][1]);
        find('.dp-chart').replaceChildren(radar(pairs.map(([, profile], i) => [profile, themes[i]]), maxima));
        find('.dp-legend').replaceChildren(...pairs.map(([label], i) => node('li', label, themes[i])));
        renderTable(find('.dp-table'), pairs);
      }

      const listDates = vacantDates.length ? ` (${vacantDates.join('·')})` : '';
      find('.dp-method ul').replaceChildren(...[
        `전체 건축물·노후도: ${buildings.source}(${buildings.sourceDate}). 건물 도형 대표점을 ${buildings.boundaryDate} 기준 행정동 경계에 대입했습니다. 미분류 ${number(buildings.unclassified)}동은 제외했습니다. 노후도는 수록 기준연도(${buildings.referenceYear}년)에서 건축연도를 빼 30년 이상인 건물의 비율이며, 연도 미확인은 분모에서 뺐습니다.`,
        `개발활동: 최근 5년(${permits.period.join(' ~ ')}) 건축허가 기록의 연면적 합계 ÷ 행정동 면적(㎢). 착공·사용승인·별도 주택 인허가 기록은 포함하지 않습니다. 각 기록의 전체 연면적을 합산하므로 새로 늘어난 면적과는 다릅니다. 행정동 미분류 ${number(permits.unclassified.count)}건과 분류된 기록 중 연면적 미확인 ${number(district.permitMissing)}건은 합계에서 제외했습니다.`,
        `빈집: 동구 빈집 현황${listDates}${vacantUnknown ? `, 행정동 미분류 ${number(vacantUnknown)}개소 제외` : ''}. 차트의 빈집 비율은 공개 목록의 빈집 개소를 수록 주거용 건물 100동당으로 환산한 참고값이며, 통계 탭의 총조사 미거주 주택 비율과 다릅니다.`,
        `공동주택 비율: ${housing.year}년 KOSIS 주택총조사(${housing.tableId})의 (아파트 + 연립주택 + 다세대주택) ÷ 전체 주택 수 × 100. 가구나 세대가 아닌 주택 호수 기준입니다.`,
        `연면적 밀도·주거용 연면적 비율: 건축HUB 일반건축물대장·표제부(${floors.sourceDate} 조회)의 연면적 합계를 사용합니다. 밀도는 전체 연면적 ÷ 행정동 면적(㎢)이고, 주거용 비율은 주용도가 단독·공동주택인 건물의 연면적 ÷ 전체 연면적 × 100입니다. 복합용도 건물의 층별 면적은 나누지 않았습니다. 행정동 미분류 ${number(floors.unclassified.count)}건과 분류된 표제부 중 연면적 미확인 ${number(Object.values(floors.rows).reduce((n, r) => n + r.missingArea, 0))}건은 제외했습니다.`,
        '동구 기준값은 13개 행정동의 분자와 분모를 각각 합산한 뒤 계산합니다.',
      ].map(text => node('li', text)));
      primary.addEventListener('change', render);
      compare.addEventListener('change', render);
      render();
      body.hidden = false;
      status.textContent = '';
      status.hidden = true;
    } catch (error) {
      console.error('[dong-profile]', error);
      status.textContent = '행정동 자료를 불러오지 못했습니다.';
      retry.hidden = false;
    }
  }
  retry.addEventListener('click', load);
  return load();
}
