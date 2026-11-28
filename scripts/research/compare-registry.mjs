import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { area } from '@turf/turf';
import { parseBuildingHub, unwrapGov } from '../../api/_lib/govapi.js';
import { normalizedPnu, registryParcelParams } from '../../area-analysis.js';
import { convertPublicRegistryPk } from './pk-rules.mjs';

const base = 'https://donggu-building.vercel.app';
const dir = process.env.RESEARCH_DIR || '.cache/registry-research';
const pnus = [...new Set(process.argv.slice(2).map(normalizedPnu))];
if (!pnus.length || pnus.includes(null) || pnus.length > 24) throw new Error('Pass 1–24 Dong-gu PNUs');
const key = process.env.BLD_SERVICE_KEY;
const read = async p => JSON.parse(await readFile(p,'utf8'));
const verifiedOld = process.env.OLD_PUBLIC_PK_MAP ? await read(process.env.OLD_PUBLIC_PK_MAP) : {};
const classification = process.env.CLASSIFICATION_MAP ? await read(process.env.CLASSIFICATION_MAP) : {};
const root = 'data/figure-ground';
const manifest = await read(join(root,'manifest.json'));
const outlines = (await Promise.all(manifest.cells.map(c=>read(join(root,c.file))))).flatMap(c=>c.features);
const edges = await read(join(dir,'identifier-edges.json'));
const summary = await read(join(dir,'source-report.json'));
if (summary.footprintVersion !== manifest.generatedAt) throw new Error('Source audit version mismatch');
await mkdir(dir,{recursive:true});
const tolerance = Number(process.env.AREA_TOLERANCE || '.20');
if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1) throw new Error('Invalid AREA_TOLERANCE');
let requests = 0;
const started = Date.now();
const results = [];
const positive = n => Number(n) > 0 ? Number(n) : null;
for (const pnu of pnus) {
  const params = new URLSearchParams(registryParcelParams(pnu));
  const path = join(dir,`${key ? 'hub-raw' : 'proxy'}-${pnu}.json`);
  try {
    let text;
    try { text = await readFile(path,'utf8'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parse = text => key ? unwrapGov(text,'getBrTitleInfo',parseBuildingHub) : parseBuildingHub(text);
    let response;
    if (text) response = parse(text);
    else for (let attempt=0; attempt<2; attempt++) {
      await new Promise(resolve=>setTimeout(resolve,400 * (attempt+1)));
      const url = key ? new URL('https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo') : new URL('/api/building',base);
      url.search = params.toString();
      if (key) { url.searchParams.set('_type','json'); url.searchParams.set('serviceKey',key); }
      url.searchParams.set('numOfRows','100');
      try {
        requests++;
        const r = await fetch(url,{headers:{Referer:base+'/'},signal:AbortSignal.timeout(10000)});
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        text = await r.text(); response = parse(text);
        if (response.error) throw new Error('API error');
        await writeFile(path,text,{mode:0o600});
        break;
      } catch { if (attempt === 1) throw new Error('Registry request or parse failed'); }
    }
    const rows = response.items || response.titles;
    if (!Array.isArray(rows) || rows.length !== Number(response.totalCount)) throw new Error('Incomplete response');
    const buildings = outlines.filter(f=>normalizedPnu(f.properties.pnu)===pnu);
    const pairs = buildings.flatMap(f => {
      const nativeArea = area(f);
      const e = edges.find(e=>e.footprintId===String(f.id) && e.toField==='BLDRGST_PK');
      return rows.map((r,i)=>{
        const pk = String(r.mgmBldrgstPk ?? ''), comparisonArea = positive(r.archArea);
        const relativeAreaError = comparisonArea == null ? null : Math.abs(nativeArea-comparisonArea)/comparisonArea;
        const year = /^\d{8}$/.test(r.useAprDay) ? Number(String(r.useAprDay).slice(0,4)) : null;
        const agreement = (a,b) => a && b ? a===b : null;
        const converted = convertPublicRegistryPk(verifiedOld[String(f.id)],classification,'1');
        return { id:String(f.id), titleRow:i+1, pk:/^\d+$/.test(pk) ? pk : null,
          officialConversionCandidate:!!converted && converted === pk,
          unsafeProxyPk: !key && !/^\d+$/.test(pk), legacyCandidate:e?.value ?? null, exactRawValue:!!e && /^\d+$/.test(pk) && e.value===pk,
          footprintArea:nativeArea, constructionArea:comparisonArea, relativeAreaError,
          areaCandidate:relativeAreaError != null && relativeAreaError <= tolerance,
          yearAgreement:agreement(f.properties.year,year), floorAgreement:agreement(f.properties.floors,positive(r.grndFlrCnt)),
          structureAgreement:agreement(f.properties.structure,r.strctCdNm) };
      });
    });
    results.push({pnu, outlines:buildings.length, titles:rows.length, pairs});
  } catch (error) { results.push({pnu,error:error.message}); }
}
const pairs = results.flatMap(r=>r.pairs||[]);
const byOutline = new Map();
for (const p of pairs.filter(p => p.areaCandidate)) byOutline.set(p.id,(byOutline.get(p.id)||0)+1);
const stats = {requests, seconds:(Date.now()-started)/1000, sampleParcels:pnus.length, footprintVersion:manifest.generatedAt, tolerance,
  outlines:results.reduce((n,r)=>n+(r.outlines||0),0), pairs:pairs.length, unusablePkPairs:pairs.filter(p=>p.unsafeProxyPk).length,
  exactRawPairs:pairs.filter(p=>p.exactRawValue).length, areaPairs:pairs.filter(p=>p.areaCandidate).length,
  convertedCandidatePairs:pairs.filter(p=>p.officialConversionCandidate).length,
  outlinesWithParcelCandidates:new Set(pairs.map(p=>p.id)).size, outlinesWithAreaCandidates:byOutline.size,
  outlinesWithUniqueAreaCandidate:[...byOutline.values()].filter(n=>n===1).length,
  officialLinks:0, independentlyVerified:0, accuracy:null, falseMatchRate:null};
await writeFile(join(dir,'sample-report.json'),JSON.stringify({mode:key?'hub-raw':'proxy',stats,results},null,2)+'\n');
console.log(stats);
