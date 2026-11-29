import { writeFile, rename } from 'node:fs/promises';
import { backfillPermitDongs, loadPermitDongOptions, permitBoundaryDate, permitDataFile, permitDongSources, readPermitJson } from './permit-dong-backfill.js';

const options = await loadPermitDongOptions({ baseUrl: process.env.BASE_URL, key: process.env.VWORLD_KEY, kakaoKey: process.env.KAKAO_REST_API_KEY });
const data = await Promise.all(permitDongSources.map(source => readPermitJson(permitDataFile(source))));
const counts = await backfillPermitDongs(data.flatMap(d => d.events), options);
for (const [index, source] of permitDongSources.entries()) {
  const publication = data[index];
  const file = permitDataFile(source), temp = new URL(`${file.href}.tmp`);
  publication.boundaryDate = permitBoundaryDate;
  await writeFile(temp, JSON.stringify(publication) + '\n');
  await rename(temp, file);
  const rows = publication.events;
  console.log(`${source}: 건물·공동주택 도형 ${rows.filter(r => r.dongMatch === 'footprint-boundary').length}건, 연속지적도 ${rows.filter(r => r.dongMatch === 'cadastre-boundary').length}건, 미분류 ${rows.filter(r => r.dong === '미분류').length}건`);
}
console.log('이번 보완 결과:', counts);
