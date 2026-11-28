# 동구 건축물대장 일괄조회

전남광주통합특별시 동구의 건축물, 공동주택, 철거·멸실, 빈집, 주택 통계를 한곳에서 조회하는 웹 애플리케이션입니다.

서비스: https://donggu-building.vercel.app

## 주요 기능

- 주소 여러 건을 입력해 건축물대장을 일괄 조회하고 엑셀로 저장
- 행정동, 용도, 구조, 층수, 연면적, 사용승인 연도로 건축물 검색
- 건축물 단건 상세정보와 필지 지도 조회
- K-APT 및 동구 공동주택 현황 검색
- 철거·멸실 이력과 폐쇄말소대장 조회
- 빈집 등급·위치 및 KOSIS·SGIS·한국부동산원 통계 제공
- VWorld 건물 footprint 기반 Figure-Ground 테마지도 제공
- 지도에서 지정한 구역의 건축물대장 표제부·공개 빈집·공동주택을 집계하고 동구 전체와 비교

## 지도 → 구역 종합분석

- 다각형·원형 영역 안의 **주소·지번·필지 대표점**을 기준으로 건축HUB 개별 표제부를 집계합니다. 같은 좌표의 표제부도 PK마다 별개로 집계합니다. 대표점은 개별 건물의 실측 위치가 아니며, 표제부 건수는 물리적 건물 동수가 아닙니다.
- 지도와 PNG는 주소 원본의 건물 폴리곤을 표시합니다. 폴리곤을 누르면 해당 도로명주소 또는 필지 기준 표제부 목록이 나타납니다. 개별 폴리곤과 대장의 일대일 연결을 의미하지 않으며, 도형이 없어도 대표점이 확인된 표제부는 집계와 목록에 남습니다. **표제부 상세**는 정확한 문자열 PK로 다시 조회합니다.
- 노후도, 용도·구조·층수, 추가 대장 속성, 빈집·공동주택을 표시합니다. 빈집과 단지는 별도 단위입니다. 동구 전체 비교는 위치 미확인 표제부도 포함하며, 선택 구역은 위치 확인 건만 포함합니다. 이로 인한 표본 차이에 유의해야 합니다.
- 엑셀과 PNG는 선택 영역 전체를 저장합니다. 건물윤곽지도는 별도 탭으로 유지됩니다. 공식 행정동 경계가 없어 행정동 선택과 동구 전체 밀도는 산출하지 않습니다.

### 표제부와 주소 좌표 갱신

```sh
npm ci
node scripts/import-registry-addresses.mjs /path/to/TL_SPBD_BULD.shp .cache/registry-points/address.json data/registry-polygons.json
REGISTRY_SAMPLE=10900 ADDRESS_POINTS=.cache/registry-points/address.json node scripts/collect-registry-points.mjs
ADDRESS_POINTS=.cache/registry-points/address.json PARCEL_LIMIT=30 node scripts/collect-registry-points.mjs
node --test test/*.test.js
```

주소 원본은 `.shp`, `.shx`, `.dbf`, `.prj`가 필요합니다. 도로코드·건물 본부번·지상 여부를 우선 대조하고, 일치하지 않으면 지번 PNU, 마지막으로 VWorld 연속지적 필지 대표점을 사용합니다. 로컬 주소 레이어에서 한 키에 여러 도형이 있으면 임의 선택하지 않습니다. 지역 검사는 좌표 범위와 주소 코드로 수행하며 공식 행정경계나 실측 좌표 대조는 하지 않습니다. 요청 상한 내에서 찾지 못한 좌표는 미확인으로 남깁니다.

GitHub Actions는 월별로 건축HUB 표제부를 갱신하고 기존 좌표 키를 재사용합니다. 주소 원본 교체는 위 명령으로 별도 실행합니다. 페이지 누락, 중복 PK, 수집 급감 시 기존 파일을 교체하지 않습니다. 정적 서버는 분석을 지원하지만 최신 단건 조회와 배경지도 프록시는 `vercel dev` 또는 배포 환경이 필요합니다.

## 로컬 실행

Node.js 20 이상과 Vercel CLI가 필요합니다.

```bash
git clone https://github.com/lch854053/donggu-building.git
cd donggu-building
npm install
npm install -g vercel
cp .env.example .env
vercel dev
```

브라우저에서 `http://localhost:3000`을 엽니다. 공공데이터포털 서비스키는 디코딩된 값을 사용합니다.

## 환경변수

| 변수 | 용도 |
|---|---|
| `DATA_SERVICE_KEY` | 건축물대장, 건축·주택인허가, 폐쇄말소대장, K-APT |
| `JUSO_CONFM_KEY` | 도로명주소 검색 및 PNU 보강 |
| `VWORLD_KEY` | 지오코딩, 필지·건물 정보, 지도 |
| `ODCLOUD_SERVICE_KEY` | 공동주택·빈집 공개데이터 |
| `KAKAO_REST_API_KEY` | 공동주택명 및 빈집 행정동 보정 |
| `KOSIS_API_KEY` | KOSIS 통계 갱신 |
| `SGIS_CONSUMER_KEY`, `SGIS_CONSUMER_SECRET` | SGIS 통계 갱신 |
| `REB_API_KEY` | 한국부동산원 통계 갱신 |

기존 서비스별 키(`BLD_SERVICE_KEY`, `ARCH_SERVICE_KEY`, `HSPMS_SERVICE_KEY`, `SHT_SERVICE_KEY`, `APT_SERVICE_KEY`)도 지원합니다. 전체 목록과 예시는 `.env.example`을 참고하세요.

## 구조

code-review-graph 기준으로 코드는 다음 네 영역으로 분리됩니다.

| 영역 | 역할 |
|---|---|
| `index.html`, `styles.css` | 탭 기반 정적 웹 UI |
| `app-api.js`, `transform.js` | 브라우저 API 호출과 순수 데이터 변환 |
| `api/*.js`, `api/_lib/*.js` | Vercel Serverless 프록시와 공통 인증·응답 처리 |
| `scripts/*.mjs` | 외부 데이터를 수집해 루트 JSON 저장소 갱신 |

조회 화면은 서버리스 API를 통해 실시간 데이터를 가져오고, 공동주택·빈집·통계·지도 데이터는 저장소의 정적 JSON을 함께 사용합니다. API 키는 브라우저에 노출하지 않습니다.

## 테스트

```bash
node --test
```

`transform.js`는 브라우저 전역 함수 파일입니다. ESM으로 직접 import하지 않고 `test/_loader.js`를 통해 테스트합니다.

## 데이터 갱신

| 명령 | 갱신 대상 |
|---|---|
| `npm run update-kapt` | K-APT 단지 기본·상세정보 |
| `npm run update-odcloud` | 동구 공동주택 공개데이터 |
| `npm run update-vacant` | 빈집 현황과 필지 도형 |
| `npm run update-stats` | KOSIS 주요 지표 |
| `npm run update-sgis-stats` | SGIS 주택·거처 통계 |
| `npm run update-reb-stats` | 한국부동산원 주택시장 통계 |
| `npm run collect-apt-geo` | 공동주택 필지 도형 |
| `npm run probe-footprints` | VWorld 건물 BBOX 조회 지원 여부 확인 |
| `npm run collect-footprints` | Figure-Ground 건물 도형 수집·격자 분할 |
| `npm run import-footprints -- --shp-dir=<폴더>` | 주소기반산업지원서비스 AL_D010 SHP에서 건물 도형 갱신 |
| `npm run import-road-footprints -- --shp-dir=<폴더> --facility-dbf=<파일>` | 도로명주소 건물 SHP 보정 및 건축물 용도·승인연도 결합 |
| `npm run update-officetel` | 건축인허가 기반 오피스텔 목록 |

`import-road-footprints`에 `--registry-shp=<D198 SHP>`와 `--registry-csv=<D199 CSV>`를 함께 지정하면 현재 Figure-Ground에 없는 건축물대장 도형만 보완합니다. CSV의 용도·사용승인연도는 보완 도형 속성에 결합되며, 원본 SHP·CSV는 저장소에 포함하지 않습니다.

Figure-Ground의 지상층수 모드는 D199 건축물대장의 `지상층수` 기재값을 `floors` 속성으로 표시합니다. 동구의 유효값 12,382건 분포를 기준으로 `1층`, `2–3층`, `4–5층`, `6–9층`, `10–19층`, `20층 이상`의 6단계로 구분하며, 0·미기재 값은 미확인으로 표시합니다.

Figure-Ground의 구조 모드는 D199 건축물대장의 `건축물구조명` 기재값을 `structure` 속성으로 표시합니다. 현재 구조명 확인은 14,036건(전체 24,012건의 58.45%)이며, `벽돌구조`, `철근콘크리트구조`, `일반목구조`, `블록구조`, `경량철골구조` 상위 5종이 확인된 구조명의 96.90%를 차지합니다. 상위 5종 외의 구조명은 기타, 미기재 구조명은 미확인으로 표시합니다.

수집 스크립트는 환경변수를 `process.env`에서 직접 읽습니다. 필요한 키를 명령 앞에 지정하거나, 지원되는 스크립트는 실행 중인 프록시를 `BASE_URL=http://localhost:3000`으로 지정합니다. GitHub Actions는 K-APT를 매주, 공동주택·빈집·통계를 매월 갱신합니다.

## 동구 코드 규칙

- 정적 PNU와 기존 데이터: `29110`
- 건축HUB·건축인허가·VWorld: `12210`
- 철거멸실관리대장 `getApDemolExtngMgmRgstInfo`: 상류 색인에 맞춰 `29110`

프록시가 서비스별 코드 변환을 담당하므로 브라우저 코드에서 임의로 변환하지 않습니다.

## 배포

정적 파일과 `api/*`를 함께 Vercel에 배포합니다. 운영 환경에도 `.env.example`의 필수 키를 등록해야 합니다.

구역 분석 표제부를 법정동별로 갱신하려면 `AREA_REGISTRY_CODES=10900 node scripts/update-area-registry.mjs`를 실행합니다. 지정하지 않은 법정동의 스냅샷은 그대로 유지됩니다.
