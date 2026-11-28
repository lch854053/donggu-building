import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {titleRecord, addressKey, validPosition} from '../registry-points.js';
import {pointOnFeature, booleanPointInPolygon} from '@turf/turf';
import {normalizedPnu} from '../area-analysis.js';
const read = async p => JSON.parse(await readFile(p,'utf8'));
const origin = new URL(process.env.BASE_URL || 'https://donggu-building.vercel.app').origin;
const cache = '.cache/registry-points';
await mkdir(cache,{recursive:true});
const codes = Object.keys(await read('bjd_bounds.json')).sort();
const sample = process.env.REGISTRY_SAMPLE;
if (sample && !codes.includes(sample)) throw new Error('Invalid district');
const rows = new Map();
for (const code of sample ? [sample] : codes) {
  const file = `${cache}/${code}.json`;
  let saved = await read(file).catch(()=>null);
  if (!saved || Date.now()-Date.parse(saved.at)>86400000) {
    async function page(n) {
      for(let i=0;i<4;i++) {
        try {
          const r=await fetch(`${origin}/api/building?sigunguCd=12210&bjdongCd=${code}&numOfRows=100&pageNo=${n}`,{headers:{Referer:origin+'/'},signal:AbortSignal.timeout(18000)});
          const d=await r.json();
          if (!r.ok||d.error||!Array.isArray(d.titles)||!Number.isInteger(Number(d.totalCount))) throw Error('upstream');
          return d;
        } catch { if(i===3) throw Error(`District ${code} page ${n} failed`); await new Promise(r=>setTimeout(r,1500*2**i)); }
      }
    }
    const first=await page(1), list=[...first.titles], total=Number(first.totalCount);
    if(total&&!list.length) throw Error('Empty first page');
    for(let n=2,pages=Math.ceil(total/(list.length||1));n<=pages;n++) {const d=await page(n);if(Number(d.totalCount)!==total)throw Error('Changing page count');list.push(...d.titles);}
    if(list.length!==total||list.some((r,i)=>String(r.bjdongCd)!==code))throw Error(`Incomplete ${code}`);
    saved={at:new Date().toISOString(),list};await writeFile(file,JSON.stringify(saved));
  }
  for(const raw of saved.list){const r=titleRecord(raw);if(rows.has(r.pk))throw Error(`Duplicate PK ${r.pk}`);rows.set(r.pk,r);}
  console.log(code,saved.list.length);
}
const previous=await read('data/registry-points.json').catch(()=>null);
const coordinates=process.env.ADDRESS_POINTS ? await read(process.env.ADDRESS_POINTS) : previous?.coordinates;
if(!coordinates)throw Error('Set ADDRESS_POINTS to the local address index');
const output={schema:1,source:'국토교통부 건축HUB 표제부',collectedAt:new Date().toISOString(),coordinateVersion:coordinates.version,records:[]};
const used={road:coordinates.road,parcel:coordinates.parcel,land:{...(previous?.coordinates.land || {})},version:coordinates.version};
const missing = [...new Set([...rows.values()].filter(r=>r.pnu && !used.road[addressKey(r)] && !used.parcel[r.pnu] && !used.land[r.pnu]).map(r=>r.pnu))];
const limit=Math.min(100,Math.max(0,Number(process.env.PARCEL_LIMIT)||0));
const priority=(process.env.PARCEL_PRIORITY || '').split(',').filter(pnu=>missing.includes(pnu));
for (const pnu of [...new Set([...priority,...missing])].slice(0,limit)) {
  try {
    const r=await fetch(`${origin}/api/vworld-parcel?pnu=${pnu}`,{headers:{Referer:origin+'/'},signal:AbortSignal.timeout(10000)});
    if(!r.ok)continue;
    const d=await r.json();
    if(!d.found || normalizedPnu(d.pnu)!==pnu || !['Polygon','MultiPolygon'].includes(d.geometry?.type))continue;
    const point=pointOnFeature(d.geometry).geometry.coordinates;
    if(validPosition(point)&&booleanPointInPolygon(point,d.geometry))used.land[pnu]=point;
  } catch { /* unknown; retry next refresh */ }
  finally { await new Promise(r=>setTimeout(r,250)); }
}
for(const r of rows.values()){
  output.records.push(r);
}
output.coordinates=used;
const file=sample?`${cache}/sample.json`:'data/registry-points.json';
if(!sample&&previous&&rows.size<previous.records.length*.9)throw Error('Unexpected collection shrinkage');
await writeFile(file+'.next',JSON.stringify(output));await rename(file+'.next',file);
