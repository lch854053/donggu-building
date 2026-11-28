import {open,readFile,writeFile,mkdir} from 'node:fs/promises';
import {basename} from 'node:path';
import proj4 from 'proj4';
import {pointOnFeature, booleanPointInPolygon} from '@turf/turf';
import {readDbfHeader,dbfText,parseShpPolygon} from './collect-building-footprints.mjs';
import {roadKey} from '../registry-points.js';
import {normalizedPnu} from '../area-analysis.js';
const [shp,output='.cache/registry-points/address.json',polygonOutput]=process.argv.slice(2);
if(!shp?.endsWith('.shp'))throw Error('Pass TL_SPBD_BULD .shp');
const base=shp.slice(0,-4), shx=await readFile(base+'.shx');
const crs=await readFile(base+'.prj','utf8');
const project=proj4(crs,'EPSG:4326');
const db=await open(base+'.dbf'), shape=await open(shp);
const road=new Map(), parcel=new Map();
const shapes=[];
function add(map,key,point){if(!key)return;if(!map.has(key))map.set(key,point);else if(String(map.get(key))!==String(point))map.set(key,null);}
try {
  const h=await readDbfHeader(db), batch=5000, buf=Buffer.alloc(batch*h.recordLength);
  for(let start=0;start<h.recordCount;start+=batch){
    const n=Math.min(batch,h.recordCount-start);
    const {bytesRead}=await db.read(buf,0,n*h.recordLength,h.headerLength+start*h.recordLength);
    if(bytesRead!==n*h.recordLength)throw Error('Incomplete DBF');
    for(let i=0;i<n;i++){
      const row=buf.subarray(i*h.recordLength,(i+1)*h.recordLength), val=k=>dbfText(row,h.fields.get(k));
      if(row[0]===42||!['12210','29110'].includes(val('SIG_CD')))continue;
      const key=roadKey(val('RDS_SIG_CD')+val('RN_CD'),'0',val('BULD_MNNM'),val('BULD_SLNO'));
      const pnu=normalizedPnu(val('SIG_CD')+val('EMD_CD')+val('LI_CD')+(val('MNTN_YN')==='1'?'2':'1')+val('LNBR_MNNM').padStart(4,'0')+val('LNBR_SLNO').padStart(4,'0'));
      const offset=100+(start+i)*8, content=Buffer.alloc(shx.readInt32BE(offset+4)*2);
      await shape.read(content,0,content.length,shx.readInt32BE(offset)*2+8);
      const geometry=parseShpPolygon(content,p=>project.forward(p));
      if(!geometry)continue;
      const point=pointOnFeature(geometry).geometry.coordinates.map(x=>Number(x.toFixed(7)));
      if(!booleanPointInPolygon(point,geometry))continue;
      add(road,key,point);add(parcel,pnu,point);
      if(polygonOutput && (key || pnu)) shapes.push({key,pnu,geometry});
    }
  }
} finally {await db.close();await shape.close();}
const entries=m=>Object.fromEntries([...m].filter(([,v])=>v));
await mkdir('.cache/registry-points',{recursive:true});
await writeFile(output,JSON.stringify({version:basename(shp),road:entries(road),parcel:entries(parcel)}));
if(polygonOutput) await writeFile(polygonOutput,JSON.stringify({version:basename(shp),shapes}));
console.log('Unique road/lot keys',Object.values(entries(road)).length,Object.values(entries(parcel)).length);
