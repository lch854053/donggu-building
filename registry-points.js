import { normalizedPnu } from './area-analysis.js';
const text = v => String(v ?? '').trim();
export function addressKey(r) { return r.roadKey || ''; }
export function roadKey(code, underground, main, sub) {
  return /^\d{12}$/.test(code) && /^[01]$/.test(underground) && /^\d+$/.test(main) && /^\d+$/.test(sub) && Number(main)>0
    ? `${code.replace(/^29110/,'12210')}:${underground}:${Number(main)}:${Number(sub)}` : '';
}
export function titleRecord(r) {
  if (typeof r.mgmBldrgstPk !== 'string' || !/^\d+$/.test(r.mgmBldrgstPk)) throw Error('Invalid or lossy title PK');
  const number = (k,zero=false) => text(r[k]) && Number.isFinite(Number(r[k])) && (zero ? Number(r[k])>=0 : Number(r[k])>0) ? Number(r[k]) : null;
  const land = {'0':'1','1':'2'}[r.platGbCd];
  return {pk:r.mgmBldrgstPk,pnu:land && /^\d{1,4}$/.test(r.bun) && /^\d{1,4}$/.test(r.ji) ? normalizedPnu(`${r.sigunguCd}${r.bjdongCd}${land}${String(r.bun).padStart(4,'0')}${String(r.ji).padStart(4,'0')}`) : null,
    road:text(r.newPlatPlc), roadKey:roadKey(r.naRoadCd,r.naUgrndCd,r.naMainBun,r.naSubBun), lot:text(r.platPlc), name:text(r.bldNm), dong:text(r.dongNm), approval:text(r.useAprDay), year:/^\d{8}$/.test(r.useAprDay)?Number(r.useAprDay.slice(0,4)):null,
    purpose:text(r.mainPurpsCdNm), structure:text(r.strctCdNm), floors:number('grndFlrCnt'), basement:number('ugrndFlrCnt',true), archArea:number('archArea'), totalArea:number('totArea'), coverage:number('bcRat'), far:number('vlRat'), height:number('heit'), households:number('hhldCnt',true), families:number('fmlyCnt',true), parking:number('totPkngCnt',true) ?? (['indrAutoUtcnt','oudrAutoUtcnt','indrMechUtcnt','oudrMechUtcnt'].every(k=>number(k,true)!=null)?['indrAutoUtcnt','oudrAutoUtcnt','indrMechUtcnt','oudrMechUtcnt'].reduce((s,k)=>s+number(k,true),0):null), seismic:['0','1'].includes(text(r.rserthqkDsgnApplyYn))?text(r.rserthqkDsgnApplyYn):null};
}
export const validPosition = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && p[0]>=126.88&&p[0]<=127.02&&p[1]>=35.04&&p[1]<=35.19;
export function pointRecords(snapshot) {
  if(snapshot.schema!==1 || !Array.isArray(snapshot.records)) throw Error('Unsupported title data');
  const seen=new Set();
  return snapshot.records.map(r=>{
    if(typeof r.pk!=='string'||!/^\d+$/.test(r.pk)||seen.has(r.pk))throw Error('Invalid or duplicate title PK');
    seen.add(r.pk);
    const key=addressKey(r), road=Object.hasOwn(snapshot.coordinates.road,key)?snapshot.coordinates.road[key]:null;
    const options=[[road,'도로명주소 대표점'],[snapshot.coordinates.parcel[r.pnu],'지번 대표점'],[snapshot.coordinates.land?.[r.pnu],'PNU 필지 대표점']];
    const [point,precision]=options.find(([p])=>validPosition(p)) || [null,'위치 미확인'];
    return {id:r.pk,point,feature:{type:'Feature',id:r.pk,geometry:point?{type:'Point',coordinates:point}:null,properties:{...r,precision}}};
  });
}

export function selectTitles(turf, records, zone) {
  const bbox = turf.bbox(zone);
  return records.filter(({point:p}) => p && p[0]>=bbox[0] && p[0]<=bbox[2] && p[1]>=bbox[1] && p[1]<=bbox[3] && turf.booleanPointInPolygon(p,zone));
}
