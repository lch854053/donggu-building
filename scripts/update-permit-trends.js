import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { sources, collectPermitDong, permitEvents } from '../permit-trends.js';
import { unwrapGov } from '../api/_lib/govapi.js';
import { archivePermitPublication } from './permit-snapshot.js';
import { backfillPermitDongs, loadPermitDongOptions, permitBoundaryDate, permitDataFile, permitDongSources, readPermitJson } from './permit-dong-backfill.js';
import { linkHousingActions } from '../permit-housing-actions.js';
import { fetchOdcloudBuildingPermits } from '../api/_lib/archpms-odcloud.js';
import { enrichBuildingPermits } from './permit-arch-enrichment.js';
import { permitProjectPublication } from '../permit-projects.js';

const mapping = JSON.parse(await readFile(new URL('../haengjeong.json', import.meta.url), 'utf8'));
const dongs = [...new Set(Object.values(mapping.hdong2bjd).flat())].sort();
if (!dongs.length || dongs.some(code => !/^\d{5}$/.test(code))) throw new Error('법정동 매핑 오류');
const spatialOptions = { key: process.env.VWORLD_KEY, kakaoKey: process.env.KAKAO_REST_API_KEY, limit: 200 };

async function loadPage(source, bjd, pageNo, op = sources[source].op) {
  const key = (source === 'housing' ? process.env.HSPMS_SERVICE_KEY : process.env.ARCH_SERVICE_KEY)
    || process.env.BLD_SERVICE_KEY || process.env.DATA_SERVICE_KEY;
  if (!key) throw new Error('서비스 키 미설정');
  const service = source === 'housing' ? 'HsPmsHubService' : 'ArchPmsHubService';
  const query = new URLSearchParams({ serviceKey: key, sigunguCd: source === 'demol' ? '29110' : '12210', bjdongCd: bjd, pageNo, numOfRows: 100, _type: 'json' });
  for (let attempt = 0; ; attempt++) {
    await wait(300);
    let reason = '네트워크 오류 또는 시간 초과';
    try {
      const response = await fetch(`https://apis.data.go.kr/1613000/${service}/${op}?${query}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) reason = `HTTP ${response.status}`;
      else {
        const text = await response.text();
        try { return unwrapGov(text, op); }
        catch (error) {
          reason = /LIMIT|QUOTA|한도|트래픽/i.test(error.message) ? '상류 호출 한도 또는 인증 오류' : '상류 응답 형식 또는 결과 코드 오류';
        }
      }
    } catch { /* Avoid emitting URLs or keys. */ }
    if (attempt === 2) throw new Error(`${op} ${bjd} ${pageNo}페이지: ${reason}`);
    await wait(1000 * 2 ** attempt);
  }
}

for (const source of Object.keys(sources)) {
  try {
    const records = [], unlinkedActions = [];
    for (const bjd of dongs) {
      const items = await collectPermitDong(page => loadPage(source, bjd, page));
      if (source === 'housing' && items.length) {
        const actions = await collectPermitDong(page => loadPage(source, bjd, page, 'getHpActOulnInfo'));
        const { linked, references } = linkHousingActions(items, actions);
        for (const ref of references) unlinkedActions.push(ref);
        for (const row of items) records.push({ row, bjd, actionDetail: linked.get(row) });
      } else {
        for (const row of items) records.push({ row, bjd });
      }
    }
    const events = permitEvents(source, records, mapping, '1900-01-01', '9999-12-31');
    if (!events.length) throw new Error('공개할 이력이 없어 기존 자료를 유지합니다.');
    if (source === 'arch' && process.env.ODCLOUD_SERVICE_KEY) {
      try {
        const localRows = await fetchOdcloudBuildingPermits(process.env.ODCLOUD_SERVICE_KEY);
        const count = enrichBuildingPermits(events, localRows, records.map(r => r.row));
        console.log(`arch: 동구 건축허가현황 보강 ${count}건`);
      } catch (error) {
        console.warn(`arch: 동구 건축허가현황 보강 실패 (${error.message}); 건축HUB 자료만 갱신합니다.`);
      }
    }
    const updatedAt = new Date().toISOString();
    let spatialMatches = 0;
    const file = permitDataFile(source);
    if (permitDongSources.includes(source)) {
      try {
        const previous = await readPermitJson(file).catch(() => null);
        const options = await loadPermitDongOptions(spatialOptions);
        const counts = await backfillPermitDongs(events, { ...options, previous: previous?.events || [] });
        spatialMatches = counts.footprint + counts.cadastre + counts.geocode;
        console.log(`${source}: 도형 ${counts.footprint}건, 지적도 ${counts.cadastre}건, 주소 검색 ${counts.geocode}건, 미분류 ${counts.remaining}건`);
      } catch {
        console.warn(`${source}: 행정동 좌표 보완 실패로 기존 공개 자료를 유지합니다.`);
        throw new Error('행정동 좌표 보완을 완료하지 못했습니다.');
      }
    }
    const temp = new URL(`${file.href}.tmp`);
    const publication = JSON.stringify({ version: 1, updatedAt, ...(spatialMatches && { boundaryDate: permitBoundaryDate }),
      ...(source === 'housing' && { unlinkedActions }), events }) + '\n';
    await writeFile(temp, publication);
    await archivePermitPublication(new URL('../data/permit-snapshots/', import.meta.url), source, publication);
    if (source === 'arch') {
      const projects = permitProjectPublication(records, updatedAt);
      const projectTemp = new URL('../permit-projects.json.tmp', import.meta.url);
      await writeFile(projectTemp, JSON.stringify(projects) + '\n');
      await rename(projectTemp, new URL('../permit-projects.json', import.meta.url));
      console.log(`arch: 건축사업 진행현황 ${projects.projects.length}건`);
    }
    await rename(temp, file);
    console.log(`${source}: 법정동 ${dongs.length}곳, 이력 ${events.length}건, 좌표 보완 ${spatialMatches}건`);
  } catch (error) {
    console.error(`${source}: ${error.message}`);
    process.exitCode = 1;
  }
}
