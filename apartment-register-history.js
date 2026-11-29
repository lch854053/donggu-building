import { collectPermitDong, permitDate } from './permit-trends.js';

export function apartmentParcel(pnu) {
  const m = /^(29110|12210)(\d{5})([12])(\d{4})(\d{4})$/.exec(String(pnu ?? ''));
  if (!m || m[4] === '0000') return null;
  return { sigunguCd: m[1], bjdongCd: m[2], platGbCd: m[3] === '2' ? '1' : '0', bun: m[4], ji: m[5] };
}

function sameParcel(row, parcel) {
  return /^(29110|12210)$/.test(row.sigunguCd) && String(row.bjdongCd) === parcel.bjdongCd &&
    String(row.platGbCd) === parcel.platGbCd && /^\d{1,4}$/.test(row.bun) && /^\d{1,4}$/.test(row.ji) &&
    String(row.bun).padStart(4, '0') === parcel.bun && String(row.ji).padStart(4, '0') === parcel.ji;
}

export async function loadApartmentRegisterHistory(parcel, fetchPage) {
  async function load(op) {
    const result = await collectPermitDong(page => fetchPage(op, parcel, page), 20);
    return result.filter(row => sameParcel(row, parcel)).map(row => ({
      building: [row.bldNm, row.dongNm].map(s => String(s ?? '').trim()).filter(Boolean).join(' · '),
      permit: permitDate(row.pmsDay), start: permitDate(row.stcnsDay), approval: permitDate(row.useAprDay),
    })).filter(row => row.permit || row.start || row.approval);
  }
  const recap = await load('getBrRecapTitleInfo');
  if (recap.length) return { title: '총괄표제부', rows: recap };
  return { title: '표제부', rows: await load('getBrTitleInfo') };
}
