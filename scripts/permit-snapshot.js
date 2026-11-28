import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { sources, filterPermitPublication } from '../permit-trends.js';

const kstDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });

export async function archivePermitPublication(root, source, publication) {
  if (!Object.hasOwn(sources, source)) throw new Error('알 수 없는 인허가 출처');
  const data = JSON.parse(publication);
  if (!filterPermitPublication(data, '1900-01-01', '9999-12-31').length) throw new Error('보관할 이력 없음');
  const timestamp = new Date(data.updatedAt);
  const dir = new URL(`${kstDate.format(timestamp)}/`, root);
  const time = timestamp.toISOString().replace(/[:.]/g, '-');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(new URL(`${source}-${time}.json.gz`, dir), gzipSync(publication), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}
