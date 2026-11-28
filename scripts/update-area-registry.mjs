import { readFile, writeFile, rename } from 'node:fs/promises';
import { buildRegistrySupplement, buildParcelTitles } from '../area-registry.js';

const base = new URL('../', import.meta.url);
const read = async path => JSON.parse(await readFile(new URL(path, base), 'utf8'));
const origin = new URL(process.env.BASE_URL || 'https://donggu-building.vercel.app').origin;
const root = 'data/figure-ground/';
const manifest = await read(root + 'manifest.json');
const features = (await Promise.all(manifest.cells.map(async c => (await read(root + c.file)).features))).flat();
const allCodes = [...new Set(features.filter(f => !f.properties.floors || !f.properties.structure)
  .map(f => f.properties.pnu?.slice(5,10)).filter(code => /^\d{5}$/.test(code)))].sort();
const path = 'data/area-registry.json';
const only = process.env.AREA_REGISTRY_CODES;
const codes = only ? [...new Set(only.split(','))] : allCodes;
if (codes.some(code => !allCodes.includes(code))) throw new Error('Invalid AREA_REGISTRY_CODES');
const previous = only ? await read(path) : null;
if (previous && previous.footprintVersion !== manifest.generatedAt) throw new Error('Targeted refresh needs a snapshot for this footprint version');
const rows = [];
const failedCodes = [];
async function page(code, pageNo) {
  const url = new URL('/api/building', origin);
  url.search = new URLSearchParams({ sigunguCd:'12210', bjdongCd:code, numOfRows:'100', pageNo });
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers:{ Referer:origin+'/' }, signal:AbortSignal.timeout(18000) });
      const result = await response.json();
      if (!response.ok || result.error || !Array.isArray(result.titles) || !Number.isInteger(Number(result.totalCount))) throw new Error(`HTTP ${response.status}`);
      return result;
    } catch (error) {
      if (attempt === 3) throw new Error(`${code}, page ${pageNo}: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}
let i = 0;
await Promise.all(Array.from({length:3}, async () => {
  while (i < codes.length) {
    const code = codes[i++];
    try {
    const first = await page(code, 1), total = Number(first.totalCount);
    const titles = [...first.titles];
    if (total && !titles.length) throw new Error(`${code}: incomplete first page`);
    const pages = Math.ceil(total / (titles.length || 1));
    for (let pg = 2; pg <= pages; pg++) {
      const next = await page(code, pg);
      if (Number(next.totalCount) !== total) throw new Error(`${code}: totalCount changed`);
      titles.push(...next.titles);
    }
    // Registry IDs can exceed JSON's safe integer range; use the API's page row numbers instead.
    if (titles.length !== total || titles.some((t,j)=>Number(t.rnum) !== j+1 || String(t.bjdongCd) !== code)) throw new Error(`${code}: incomplete or duplicated pages`);
    rows.push(...titles);
    console.log(code, total);
    } catch (error) {
      failedCodes.push(code);
      console.warn(error.message);
    }
  }
}));
const records = buildRegistrySupplement(features, rows);
if (!Object.keys(records).length) throw new Error('No matching registry records');
if (failedCodes.length && (only || process.env.ALLOW_PARTIAL !== '1')) throw new Error(`Snapshot not replaced: ${failedCodes.join(', ')}`);
const parcels = buildParcelTitles(features, rows);
if (previous) {
  for (const f of features) if (!codes.includes(f.properties.pnu?.slice(5,10)) && previous.records[f.id]) records[f.id] = previous.records[f.id];
  for (const [pnu, values] of Object.entries(previous.parcels)) if (!codes.includes(pnu.slice(5,10))) parcels[pnu] = values;
  failedCodes.push(...previous.failedCodes.filter(code => !codes.includes(code)));
}
const collectedAt = new Date().toISOString();
const districtDates = previous ? { ...previous.districtDates, ...Object.fromEntries(codes.map(code => [code, collectedAt])) } : {};
await writeFile(new URL(path+'.next',base), JSON.stringify({ source:'국토교통부 건축HUB 표제부', collectedAt:previous?.collectedAt || collectedAt, districtDates, footprintVersion:manifest.generatedAt, failedCodes:failedCodes.sort(), records, parcels })+'\n');
await rename(new URL(path+'.next',base), new URL(path,base));
console.log(`${rows.length} titles → ${Object.keys(records).length} footprints`);
