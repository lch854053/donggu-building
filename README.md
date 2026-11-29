# 전남광주통합특별시 동구 건축·도시정보 시스템

전남광주통합특별시 동구의 건축물, 공동주택, 철거·멸실, 빈집, 주택 통계를 한곳에서 조회하는 웹 애플리케이션입니다.

서비스: https://donggu-building.vercel.app

## 주요 기능

- 도시 변화 대시보드: 행정동·기간별 공개 기록, 변화 지도, 최근 이력, 월별 건축허가·사용승인 추이
- 주소 여러 건을 입력해 건축물대장을 일괄 조회하고 엑셀로 저장
- 행정동, 용도, 구조, 층수, 연면적, 사용승인 연도로 건축물 검색
- 건축물 단건 상세정보와 필지 지도 조회
- K-APT 및 동구 공동주택 현황 검색
- 철거·멸실 이력과 폐쇄말소대장 조회
- 빈집 등급·위치 및 KOSIS·SGIS·한국부동산원 통계 제공
- 건축·주택 인허가 주간 수집 자료 조회 및 엑셀 다운로드
- VWorld 건물 footprint 기반 Figure-Ground 테마지도 제공
- 일반 지도 공간검색: 소스별 필터, 빠른 검색, 지도 색상 테마와 구조별 분포

### 도시 변화 대시보드 자료

- 주간 인허가 갱신에서 `node scripts/build-city-dashboard.mjs`로 `data/city-dashboard.json`을 생성합니다. 최근 3개월·6개월·1년은 수집일(한국시간)을 포함하는 달력 기간입니다. 월별 추이는 동구 전체의 건축허가 또는 사용승인 기록이 확인된 마지막 달을 기준으로 12개월을 표시하며, 선택 행정동별로 집계합니다.
- 건축허가·사용승인은 건축인허가 공개 이력을, 건축 착공은 진행현황 수록 사업의 **실착공일**만 집계합니다. 주택인허가 승인·착공·사용검사는 해당 자료의 날짜 있는 기록만 별도로 집계합니다.
- 지도는 확인된 지번 위치만 표시하며 위치 미확인 기록도 목록과 집계에서 유지합니다. 공개 최신 기록일은 실제 전체 활동을 보증하지 않습니다.

### 행정동 분석 자료 갱신

- 개발활동은 건축허가 공개 자료의 최근 5년 연면적으로 계산하며, 주간 인허가 갱신에서 자동 집계합니다.
- 건축 밀도와 주거용 연면적 비율은 건축HUB 일반건축물대장·표제부를 월간 통계 갱신에서 집계합니다. 수동 갱신은 `node scripts/update-dong-profile-floor-area.mjs` (`BLD_SERVICE_KEY` 필요)로 실행합니다. 주거용은 주용도 분류이며, 복합용도 건물의 층별 면적을 분리한 값은 아닙니다.
- 공동주택 비율은 [KOSIS DT_1JU1501 대량통계](https://kosis.kr/statisticsList/mass/mass_list.jsp?org_id=101&process=statHtml&tbl_id=DT_1JU1501)의 읍면동판을 사용합니다(연도 끝자리 0·5). 압축을 푼 뒤 `python3 scripts/import-dong-profile-housing.py <CSV>`로 검증·갱신합니다.
- 일반 지도 건축물 검색용 `data/map-search-buildings.json`도 같은 건축HUB 표제부 갱신에서 생성합니다. 표제부와 도형이 같은 지번에서 각각 1건일 때만 윤곽을 연결하고, 그 외는 해당 지번의 대표점 또는 위치 미확인으로 표시합니다.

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
| `node scripts/update-permit-trends.js` | 건축·주택 인허가 이력, 주택 행위개요, 철거·멸실 자료 |

주택 인허가 동향은 건축HUB 기본개요의 승인일(`apprvDay`)·착공일(`stcnsDay`)·사용검사일(`useInsptDay`)이 기재된 기록을 집계합니다. 기존 단지의 증축·시설 변경도 포함됩니다. `getHpActOulnInfo`의 행위 내용은 필지와 원본 관리주택대장PK가 양쪽에서 1:1로 일치할 때 해당 기록에 붙입니다. 연결되지 않은 행위개요는 같은 지번의 참고 자료로만 제공하며, 생성일(`crtnDay`)을 승인일로 집계하지 않습니다.

단건 상세조회 이력에서도 같은 필지의 주택 승인·착공·사용검사와 행위 내용을 조회할 수 있습니다. 건축 인허가 동향의 주간 수집은 `ODCLOUD_SERVICE_KEY`가 있으면 동구 건축허가현황(`15092094`)을 조회해 지번·허가일·건축구분이 양쪽에서 1:1로 일치하는 허가의 빈 항목(허가번호·주용도·연면적)만 채웁니다. 별도 건수는 추가하지 않으며, 보강 API가 실패해도 건축HUB 자료는 갱신합니다.

**건축사업 진행현황**(`permit-projects.json`)은 같은 주간 수집에서 건축HUB 건축인허가 기본개요의 원본 행별로 건축행위 구분과 건축허가일·실착공일·사용승인일을 보존합니다. 구분이 비어 있는 기록은 `구분 미확인`으로 표시합니다. 같은 지번의 다른 행을 합치지 않으며, 예정 착공일은 사용하지 않습니다. 수집연도를 포함한 최근 3개 연도 허가 기록과 허가연도 무관 당해 사용승인 기록을 대상에 포함합니다. 날짜 미확인은 실제 공사 상태나 허가 취소를 뜻하지 않습니다. 지도에 위치를 표시할 수 없는 기록도 목록과 집계에 포함합니다.

인허가 위치 분포는 인허가 소재지와 현재 건물·아파트 도형 또는 연속지적도 필지가 지번 단위로 일치할 때만 대표점을 표시합니다. 좌표 미확인 기록은 지도에서만 제외합니다. Figure-Ground 건물 또는 공동주택 도형을 갱신한 뒤 `node scripts/build-permit-map-points.js`로 지도 위치 자료를 다시 생성할 수 있습니다.

건축·주택 인허가의 미분류 행정동은 현재 행정동 경계에 같은 지번 좌표를 대조해 보완합니다. 분류된 기록은 유지하며, 경계에 걸리거나 필지를 확인할 수 없으면 미분류로 남깁니다. 주간 수집은 기존에 확인된 지적도 좌표를 재사용합니다. 공개 자료의 전 연도에 다시 적용하려면 `VWORLD_KEY`를 설정하거나 로컬 Vercel 프록시의 `BASE_URL`을 설정하고 `node scripts/backfill-permit-dongs.js`를 실행하세요. 원본 수집일은 바뀌지 않습니다.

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
