import { readFile, writeFile, rename } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { sources, collectPermitDong, permitEvents } from '../permit-trends.js';
import { unwrapGov } from '../api/_lib/govapi.js';
import { archivePermitPublication } from './permit-snapshot.js';

const mapping = JSON.parse(await readFile(new URL('../haengjeong.json', import.meta.url), 'utf8'));
const dongs = [...new Set(Object.values(mapping.hdong2bjd).flat())].sort();
if (!dongs.length || dongs.some(code => !/^\d{5}$/.test(code))) throw new Error('법정동 매핑 오류');

async function loadPage(source, bjd, pageNo) {
  const config = sources[source];
  const key = (source === 'housing' ? process.env.HSPMS_SERVICE_KEY : process.env.ARCH_SERVICE_KEY)
    || process.env.BLD_SERVICE_KEY || process.env.DATA_SERVICE_KEY;
  if (!key) throw new Error('서비스 키 미설정');
  const service = source === 'housing' ? 'HsPmsHubService' : 'ArchPmsHubService';
  const query = new URLSearchParams({ serviceKey: key, sigunguCd: source === 'demol' ? '29110' : '12210', bjdongCd: bjd, pageNo, numOfRows: 100, _type: 'json' });
  for (let attempt = 0; ; attempt++) {
    await wait(300);
    let reason = '네트워크 오류 또는 시간 초과';
    try {
      const response = await fetch(`https://apis.data.go.kr/1613000/${service}/${config.op}?${query}`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) reason = `HTTP ${response.status}`;
      else {
        const text = await response.text();
        try { return unwrapGov(text, config.op); }
        catch (error) {
          reason = /LIMIT|QUOTA|한도|트래픽/i.test(error.message) ? '상류 호출 한도 또는 인증 오류' : '상류 응답 형식 또는 결과 코드 오류';
        }
      }
    } catch { /* Avoid emitting URLs or keys. */ }
    if (attempt === 2) throw new Error(`${bjd} ${pageNo}페이지: ${reason}`);
    await wait(1000 * 2 ** attempt);
  }
}

for (const source of Object.keys(sources)) {
  try {
    const records = [];
    for (const bjd of dongs) {
      const items = await collectPermitDong(page => loadPage(source, bjd, page));
      for (const row of items) records.push({ row, bjd });
    }
    const events = permitEvents(source, records, mapping, '1900-01-01', '9999-12-31');
    if (!events.length) throw new Error('공개할 이력이 없어 기존 자료를 유지합니다.');
    const file = new URL(`../permit-trends-${source}.json`, import.meta.url);
    const temp = new URL(`${file.href}.tmp`);
    const publication = JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), events }) + '\n';
    await writeFile(temp, publication);
    await archivePermitPublication(new URL('../data/permit-snapshots/', import.meta.url), source, publication);
    await rename(temp, file);
    console.log(`${source}: 법정동 ${dongs.length}곳, 이력 ${events.length}건`);
  } catch (error) {
    console.error(`${source}: ${error.message}`);
    process.exitCode = 1;
  }
}
