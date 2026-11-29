import {buildDongProfiles, profileAxes, radarValues} from './dong-profile.js';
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

async function read(path) {
  const response = await fetch(`/${path}.json`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function radar(profiles, maxima) {
  const svg = svgNode('svg', {viewBox: '0 0 420 340', 'aria-hidden': 'true'});
  const position = (i, value) => [210 + 121 * value * Math.sin(i * Math.PI / 3), 170 - 121 * value * Math.cos(i * Math.PI / 3)];
  for (const scale of [.25, .5, .75, 1]) {
    svg.append(svgNode('polygon', {class: 'dp-grid-line', points: profileAxes.map((_, i) => position(i, scale).join(',')).join(' ')}));
  }
  profileAxes.forEach(({label}, i) => {
    const [x, y] = position(i, 1);
    const [tx, ty] = position(i, 1.34);
    svg.append(svgNode('line', {class: 'dp-grid-line', x1: 210, y1: 170, x2: x, y2: y}),
      svgNode('text', {x: tx, y: ty, 'text-anchor': 'middle', 'dominant-baseline': 'middle'}, label));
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
    ['공동주택 세대수', `${number(profile.households)}세대`, '공개 단지 자료 기준'],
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
      const [buildings, permits, mapping, vacant, kapt, extra, odcloud] = await Promise.all([
        read('data/dong-profile-buildings'), read('data/dong-profile-permits'), read('haengjeong'), loadVacantList(),
        read('aptlist_donggu'), read('aptlist_extra_donggu'), read('aptlist_odcloud_donggu'),
      ]);
      const {profiles, district, maxima, vacantDates, vacantUnknown, housingUnknown} =
        buildDongProfiles({buildings, permits, mapping, vacant, kapt, supplements: [...extra, ...odcloud]});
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
        `전체 건축물·노후도·주거 비중: ${buildings.source}(${buildings.sourceDate}). 건물 도형 대표점을 ${buildings.boundaryDate} 기준 행정동 경계에 대입했습니다. 미분류 ${number(buildings.unclassified)}동은 제외했습니다. 노후도는 수록 기준연도(${buildings.referenceYear}년)에서 건축연도를 빼 30년 이상인 건물의 비율이며, 연도 미확인은 분모에서 뺐습니다. 주거 비중은 전체 수록 건물 중 주용도가 단독·공동주택인 건물의 비율입니다.`,
        `개발활동: 건축 인허가 공개 자료(${permits.period.join('~')}년, ${permits.updatedAt.slice(0, 10)} 수집)의 건축허가 건수를 건물 1,000동당 환산했습니다. 착공·사용승인과 행정동 미분류 ${number(permits.unclassified)}건은 반영하지 않습니다.`,
        `빈집: 동구 빈집 현황${listDates}${vacantUnknown ? `, 행정동 미분류 ${number(vacantUnknown)}개소 제외` : ''}. 차트의 빈집 비율은 공개 목록의 빈집 개소를 수록 주거용 건물 100동당으로 환산한 참고값이며, 통계 탭의 총조사 미거주 주택 비율과 다릅니다.`,
        `공동주택: K-APT·동구 공개 목록 및 보완 목록에 수록된 단지의 세대수 합계입니다. 오피스텔과 행정동 또는 세대수 미확인 ${number(housingUnknown)}개 단지는 반영하지 않습니다.`,
        '건축 밀도: 행정동 경계 면적(㎢)당 수록 건물 수입니다. 동구 기준값은 13개 동의 분자·분모를 각각 합산한 뒤 계산하며, 공동주택만 동별 세대수의 평균을 씁니다.',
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
