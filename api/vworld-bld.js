// /api/vworld-bld?pnu=2911011200101420006   (PNU → GIS건물통합정보 속성)
// /api/vworld-bld?pnu=...&op=lda            (PNU → 대지권등록정보, NED buldSnList)
// /api/vworld-bld?pnu=...&op=features       (PNU → 건물별 GIS 속성, 최대 50건)
// VWorld NED GIS건물통합정보 WFS(getBldgisSpceWFS) 프록시.
// 건축물대장에 없는 보조 속성(높이 hg·위반건축물 violt_bild 등)을 카드에 보강 표시하기 위함.
// 건물 윤곽선(ag_geom) 오버레이는 이익보다 리스크가 커 철회했으므로 도형은 다루지 않는다.
//
// 검증된 호출 제약(2026-07):
//   - domain 파라미터 필수 (키 인증 정책 — 없으면 INCORRECT_KEY)
//   - VERSION=1.1.0 강제 (1.0.0 은 INVALID_RANGE)
//   - TYPENAME=dt_d010, SRSNAME=EPSG:4326, OUTPUT=application/json → GeoJSON FeatureCollection
//   - 단순 pnu= GET 파라미터로 단건 필터링
//   - WFS는 구/신규 시군구코드(29110/12210) 둘 다 수용하지만 응답 pnu는 항상 12210로 정규화됨.
//     안전하게 두 체계를 순차 시도한다.
//
// 한 필지(pnu)에 건물이 여러 개일 수 있다(학교 교사 본관/별관 등). 보조 속성 표시의 일관성을 위해
// '건물명이 있는 것 → 그중 연면적 최대' 우선으로 대표 속성 1건을 골라 반환한다.
import { guard, fetchWithTimeout, setSecurity, requireEnv, failJson } from "./_lib/proxy.js";

const VWORLD_NED = "https://api.vworld.kr/ned/wfs/getBldgisSpceWFS";
const NED_LDA    = "https://api.vworld.kr/ned/data/buldSnList";
const DOMAIN = "https://donggu-building.vercel.app";
const pnuRe = /^\d{19}$/;
const PAGE_LIMIT = 50;

// 우리 데이터는 구 광주동구(29110) 코드를 쓰므로 WFS 조회 시 신규 코드(12210)로 정규화 시도.
const SIGUNGU_OLD = "29110";
const SIGUNGU_VW  = "12210";

async function fetchBldProps(pnu, key) {
  const params = new URLSearchParams({
    key, domain: DOMAIN,
    SERVICE: "WFS", VERSION: "1.1.0", REQUEST: "GetFeature",
    TYPENAME: "dt_d010", SRSNAME: "EPSG:4326",
    OUTPUT: "application/json", MAXFEATURES: String(PAGE_LIMIT),
    pnu,
  });
  const r = await fetchWithTimeout(`${VWORLD_NED}?${params}`);
  if (!r.ok) return null;
  let data;
  try { data = await r.json(); }
  catch { return null; }
  const features = data?.features;
  if (!Array.isArray(features)) return null;
  return features.map(f => f.properties || {});
}

export function buildingFeaturesResponse(propsList, pnu) {
  const canonical = p => p.replace(/^29110/, '12210');
  const features = (propsList || []).filter(p => typeof p.pnu === 'string' && canonical(p.pnu) === canonical(pnu));
  return { found: features.length > 0, source: 'VWorld GIS건물통합정보 dt_d010',
    truncated: (propsList?.length || 0) >= PAGE_LIMIT, features };
}

// IDs must be exact strings and unique in the filtered response. Never borrow a parcel's representative row.
export function findExactGisAttributes(payload, gisId) {
  if (typeof gisId !== 'string' || !gisId || payload.truncated || !Array.isArray(payload.features)) return null;
  const matches = payload.features.filter(row => row.gis_idntfc_no === gisId);
  return matches.length === 1 ? matches[0] : null;
}

// --- op=lda: NED buldSnList 대지권등록정보 ---
// 주의: 조회 0건은 '대지권 없음'이 아니라 '미등록'일 수 있다(세대별 등기 기반).
function mapLdaItem(it) {
  const clean = v => { const s = String(v ?? "").trim(); return s && !/^0+$/.test(s) ? s : ""; };
  return {
    dong:  clean(it.buldDongNm),
    floor: clean(it.buldFloorNm),
    ho:    clean(it.buldHoNm),
    rate:  String(it.ldaQotaRate || "").trim(),
    bldNm: String(it.buldNm || "").trim(),
    regstrSe: String(it.regstrSeCodeNm || "").trim(),   // 토지대장/건물등기부 등
    closed: String(it.clsSeCode || "") !== "0",          // 0=현재, 그 외 말소
    baseDate: String(it.lastUpdtDt || "").trim(),
  };
}

async function handleLda(pnu, res, key) {
  if (pnu.startsWith(SIGUNGU_VW)) pnu = SIGUNGU_OLD + pnu.slice(5);
  try {
    const params = new URLSearchParams({
      key, domain: DOMAIN, pnu, format: "json", numOfRows: "1000", pageNo: "1",
    });
    const r = await fetchWithTimeout(`${NED_LDA}?${params}`);
    if (!r.ok) throw new Error(`upstream ${r.status}`);
    const data = await r.json();

    setSecurity(res);
    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=3600");

    const L = data?.ldaregVOList;
    if (!L) return res.status(200).json({ found: false, total: 0, items: [] });

    const raw = L.ldaregVOList;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const items = list.map(mapLdaItem);
    return res.status(200).json({
      found: items.length > 0,
      total: Number(L.totalCount || items.length),
      items,
    });
  } catch (e) {
    return failJson(res, e, "vworld-bld:lda");
  }
}

// 건물 속성 목록 → 대표 1건 선택 (본관 우선).
// 건물명(buld_nm)이 있으면 그중 면적 최대, 건물명이 전혀 없으면 전체 중 면적 최대.
function pickMainProps(propsList) {
  const area = p => Number(p.totar) || Number(p.ar) || 0;
  const named = propsList.filter(p => String(p.buld_nm || "").trim());
  const pool = named.length ? named : propsList;
  return pool.slice().sort((a, b) => area(b) - area(a))[0] || {};
}

export default async function handler(req, res) {
  if (!guard(req, res)) return;

  const pnu = (req.query.pnu || "").toString().trim();
  if (!pnu) return res.status(400).json({ error: "pnu 누락" });
  if (!pnuRe.test(pnu)) return res.status(400).json({ error: "PNU 형식 오류(19자리)" });

  const key = requireEnv(res, "VWORLD_KEY");
  if (!key) return;

  // op=lda: 대지권등록정보 (buldSnList). 이 API는 구 코드(29110)만 인식.
  if ((req.query.op || "") === "lda") return handleLda(pnu, res, key);

  try {
    // 구코드(29110)면 신규(12210)로 정규화하여 먼저 시도, 비어있으면 원본 PNU로 재시도.
    const candidates = pnu.startsWith(SIGUNGU_OLD)
      ? [SIGUNGU_VW + pnu.slice(5), pnu]
      : [pnu, pnu.startsWith(SIGUNGU_VW) ? SIGUNGU_OLD + pnu.slice(5) : null].filter(Boolean);

    let propsList = null, validEmpty = false;
    for (const cand of candidates) {
      propsList = await fetchBldProps(cand, key);
      if (propsList?.length) break;
      if (propsList) validEmpty = true;
    }

    setSecurity(res);
    if (req.query.op === 'features') {
      if (!propsList && !validEmpty) return res.status(502).json({ error:'VWorld 건물별 속성을 확인할 수 없습니다.' });
      const payload = buildingFeaturesResponse(propsList, pnu);
      res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=3600");
      if (typeof req.query.gisId === 'string') {
        const properties = findExactGisAttributes(payload, req.query.gisId);
        return res.status(200).json({ found:!!properties, source:payload.source, truncated:payload.truncated,
          matchType:properties ? 'vworld-gis-id' : null, properties });
      }
      return res.status(200).json(payload);
    }
    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=3600");
    if (!propsList?.length) return res.status(200).json({ found: false });

    // 대표 건축물이 정상이어도 같은 필지 내 다른 건축물이 위반일 수 있어
    // 필지 전체 기준 위반 여부(violtAny)도 함께 반환한다.
    const violtAny = propsList.some(p => String(p.violt_bild || "").trim() === "Y");
    return res.status(200).json({ found: true, properties: pickMainProps(propsList), violtAny });
  } catch (e) {
    return failJson(res, e, "vworld-bld");
  }
}
