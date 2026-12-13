<div align="center">

# TS_MGS

### 2D / 3D Map Generation & Editing Studio

**기존 MGS 지도 편집 기능과 3D 설비 설계, 로컬 AI 기반 편집 워크플로를 통합한 데스크톱 애플리케이션**

![Vue 3](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vuetify](https://img.shields.io/badge/Vuetify-1867C0?logo=vuetify&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-47848F?logo=electron&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-111111?logo=threedotjs&logoColor=white)
![Status](https://img.shields.io/badge/Status-In%20Development-DAA520)

**[주요 기능](#-주요-기능) · [실행 방법](#-시작하기) · [프로젝트 구조](#-프로젝트-구조) · [개발 현황](#-개발-현황) · [검증](#-검증-및-품질-관리)**

</div>

---

## 프로젝트 소개

TS_MGS는 기존 C# 기반 MGS의 2D 지도 편집 워크플로를 웹 기술 스택으로 이관하면서, **3D 설비 모델 제작·배치**와 **로컬 AI 에이전트**를 결합하는 프로젝트입니다.

- **2D 지도 편집:** 노드·경로·포트·도형 및 운행 관련 속성 편집
- **3D 설비 설계:** 부품 조합 모델링, 포트 기반 배치, 데이터 추출
- **AI 지원 작업:** 지도 조회·편집 도구 호출, 도면 인식, 사용자 확인 기반 작업 수행
- **원본 호환성:** JMAPX Ver.23/25 입출력 및 기존 제어 정보 보존
- **오프라인 환경 고려:** 로컬 Ollama 사용, Pretendard Variable 글꼴 내장

> [!IMPORTANT]
> 기존 C# MGS의 모든 기능을 이관한 상태는 아닙니다. 구현 여부와 원본 동등성 검증 여부는 구분해서 관리합니다. 실제 운행에 적용하기 전 별도의 검증이 필요합니다.

## ✨ 주요 기능

| 영역               | 핵심 기능                                                             |
| ------------------ | --------------------------------------------------------------------- |
| **2D 지도 편집**   | 노드·경로·포트·도형 편집, 영역 선택, 속성 수정, Undo / Redo           |
| **원본 지도 관리** | JMAPX Ver.23/25 열기·저장, MAP/RCS 프로젝트 탐색, 관련 DATA 파일 처리 |
| **레이아웃 배경**  | 이미지 자르기, 여백 제거, 투명도·위치·회전·축척 조정 및 표시 전환     |
| **도면 분석**      | 도면 객체 인식, 검토 항목 수정, 경로 및 3D 설비 제작 보조             |
| **3D 모델 제작**   | 박스·원통 부품 조합, 이동·회전·크기 편집, 다중 선택·일괄 좌표 변경    |
| **설비 배치**      | 포트 기준 모델 배치, 라이브러리 관리, 설계 프로젝트 저장              |
| **AI 에이전트**    | 맵 상태 조회, 도구 기반 편집, 부족한 정보 확인, 실행 결과 관찰        |
| **렌더링**         | 2D/3D 표시 옵션 공유, 대형 좌표 대응, 라벨 재사용 및 가림 처리        |

### 1. 2D 지도 편집

기존 MGS의 화면 구성과 지도 편집 개념을 기반으로 아래 작업을 지원합니다.

- **노드·경로:** 선택·이동·복제·삭제, 연결 및 방향·거리·속도 관련 설정, 직선 간격 분할
- **포트:** 추가·편집·삭제, 위치·크기·표시 속성, 예약 및 그룹 설정
- **도형·영역:** Shape 생성, Bay / Zone 설정, 주변 노드 검사, 선택 객체 편집
- **Teaching:** XLSX/CSV에서 Real ID 기반 좌표, Offset, 차량 각도 및 운행 속성 적용
- **Control Map Data:** 회전 관련 플래그, No Send Goal, Don't Remove CMD 등의 자동 설정
- **지도 조작:** 영역 선택, Space + 왼쪽 드래그로 패닝, 빠른 검색과 미니맵 이동

> 원본 제어값과 예약 필드 중 현재 버전에서 해석하지 않는 값은 보존하는 방향으로 처리합니다. JMAPX의 좌표·크기 단위는 정수 mm입니다.

### 2. 원본 지도 입출력

| 작업                       | 동작                                                                      |
| -------------------------- | ------------------------------------------------------------------------- |
| **Open / Project Select**  | 개별 JMAPX 또는 RCS/MAP 폴더에서 지도 선택, 인접 설정·포트 그룹 파일 로드 |
| **Map Save / Ctrl+S**      | 지도와 선택된 운행 부가 데이터 생성, 시각 기반 새 파일명 사용             |
| **Save Only Map**          | 운행 부가 데이터 재생성을 제외한 지도 저장                                |
| **Save As / Ctrl+Shift+S** | 대상 RCS 또는 MAP 폴더를 지정하여 저장                                    |
| **JSON**                   | 기존 TS_MGS JSON을 연 경우 해당 형식 유지                                 |

저장 산출물의 대표적인 형태는 다음과 같습니다.

```text
MAP/
└── YYYYMMDD_HHmmss.jmapx
DATA/
├── <map-name>_port_group.bem
├── <map-name>_<item>.bem
└── TRAFFIC/
    └── <map-name>.aesx
```

부가 데이터를 먼저 확정한 뒤 지도 파일을 저장하며, 실패 시 해당 저장 작업에서 만든 파일을 정리하도록 설계되어 있습니다. 기존 파일 버전은 유지합니다.

### 3. 3D 설비 모델링 및 배치

1. 2D JMAPX 또는 TS_MGS JSON을 엽니다.
2. **3D** 화면에서 새 모델을 디자인하거나 기존 모델을 수정합니다.
3. 박스·원통 부품의 이름, 좌표, 치수, 회전, 색상을 조정합니다.
4. 모델을 라이브러리에 적용하고 **Port ID**를 기준으로 배치합니다.
5. 설계 프로젝트를 저장하거나 3D 배치 데이터를 추출합니다.

**대표 추출 파일**

```text
equipment.json  # 설비 모델 및 부품 형상
map3d.json      # 기준 맵, 모델·포트 ID, 오프셋·회전·좌표 정보
```

TS_UI에서는 같은 2D 지도를 연 상태에서 두 JSON 파일을 함께 불러와 배치를 표시할 수 있습니다. 공유 3D 계약·검증 코드는 `packages/map3d/`에서 관리합니다.

TS_UI 데스크톱의 자동 로딩은 `MAP3D_PROJECTS_ROOT` 또는 Windows 공용 폴더에서 `<프로젝트>/RCS/<공정>/MAP`을 찾습니다. 검색 루트에 바로 없으면 한 단계 하위의 배포 폴더도 확인합니다.

### 4. 로컬 AI 에이전트

채팅에서 자연어 또는 첨부 이미지로 3D 모델을 생성하려면 [Blender 연동 및 GLB 생성 안내](docs/ai-glb.md)를 참고하세요.

AI 에이전트는 **대화 → 현재 상태 조회 → 도구 선택 및 실행 → 결과 확인** 흐름으로 동작합니다.

```text
사용자 요청 / 첨부 도면
          │
          ▼
   현재 지도·선택 상태 조회
          │
          ▼
     필요한 도구 선택
          │
     ┌────┴────┐
     ▼         ▼
  정보 충분   정보 부족
     │         │
     │      ask_user
     │         │
     └────┬────┘
          ▼
     조회 / 편집 실행
          │
          ▼
   결과 확인 및 후속 작업
```

- `edit_selection`: 선택한 노드·포트·설비의 조회, 이동, 삭제 및 복제
- `edit_map`: 새로운 지도 객체 추가 등 일반 맵 편집
- `ask_user`: 수치·단위·텍스트·선택지·예/아니요 등 필요한 정보 확인
- **첨부 이미지:** 분석 요청과 실제 편집 요청을 구분하며, 단순 첨부만으로 지도를 수정하지 않음
- **안전한 실행 범위:** 앱이 제공하는 도구만 사용하고 임의 코드·셸 실행은 지원하지 않음
- **편집 이력:** AI 편집 역시 기존 Undo / Redo 기록에 포함

도면 인식은 누락·오인식이 가능하므로 실제 크기, 설비 높이, 도킹 방향, 차량 성능 등이 확인되지 않은 경우 확정값으로 취급하지 않습니다.

## 🚀 시작하기

### 요구 환경

| 항목            | 요구 사항                       |
| --------------- | ------------------------------- |
| 운영체제        | Windows 기준 개발 환경          |
| Node.js         | **24**                          |
| 패키지 관리     | npm                             |
| 데스크톱 런타임 | Electron                        |
| AI 기능(선택)   | Ollama 및 사용할 모델 사전 설치 |

### 설치 및 실행

```powershell
npm install
npm run dev
```

브라우저 개발 모드:

```powershell
npm run dev:web
```

빌드된 앱을 Electron에서 실행:

```powershell
npm run build
npm start
```

> Electron `main` 또는 `preload` 변경 사항은 앱 재시작 후 반영됩니다.

### 로컬 AI 연결(선택)

프로젝트 루트의 `.env.example`을 `.env`로 복사한 뒤 Ollama 주소와 모델을 지정합니다.

```dotenv
TS_MGS_AI_URL=http://127.0.0.1:11434
TS_MGS_AI_MODEL=gpt-oss:20b
TS_MGS_VISION_MODEL=qwen2.5vl:7b
```

- `npm run dev`, `npm run dev:web`, `npm start` 모두 프로젝트 루트의 `.env`를 읽습니다. 수정 후 실행 중인 개발 서버나 Electron을 재시작합니다.
- 명시적으로 설정한 프로세스 환경 변수가 있으면 `.env`보다 우선합니다. 실제 `.env`는 Git에서 제외됩니다.
- AI 작업 모델과 비전 모델은 별도 설정합니다.
- 데스크톱에서는 AI 에이전트 상단의 **설정 → Ollama 서버**에서 접속할 서버 주소를 입력하고 연결 확인 후 적용할 수 있습니다. 저장한 주소는 앱을 다시 열 때 사용하며, **환경 기본 주소**를 선택해 적용하면 환경 설정의 주소로 돌아갑니다.
- 같은 팝업의 **AI 모델**에서 현재 Ollama 서버에 설치된 모델을 검색·선택할 수 있습니다.
- 모델 변경은 다음 요청부터 적용되며 선택 상태는 재실행 후에도 유지됩니다.
- AI 기능은 외부 클라우드 모델이나 런타임 모델 다운로드 호출을 전제로 하지 않습니다.
- 개발 서버 주소는 환경에 맞춰 설정하고, 내부 네트워크 주소 및 인증 정보는 저장소에 기록하지 않습니다.

## 📁 프로젝트 구조

```text
TS_MGS/
├── src/
│   ├── app/          # 앱 초기화, 전역 설정, 플러그인
│   ├── pages/        # 화면 단위 구성
│   ├── widgets/      # 주요 UI 영역 및 복합 기능
│   ├── features/     # 사용자 기능 및 편집 워크플로
│   ├── entities/     # 지도·도메인 모델 및 관련 로직
│   └── shared/       # 공통 UI, 유틸리티, 인프라
├── electron/         # Electron 메인·preload 및 파일 입출력
│   ├── ipc/          # 창과 프레임 검증 및 기능별 요청 등록
│   └── ai/           # Ollama 통신, 대화, 도면, GLB 처리
├── packages/
│   └── map3d/        # 공유 3D 데이터 계약·검증·설비 생성
└── scripts/          # 개발 실행·검증·이관 테스트
```

아키텍처는 **FSD(Feature-Sliced Design)** 기반입니다. 소스 내부 경로는 `@/` 별칭을 사용하며, 새 코드는 모듈의 명시적인 경로로 가져옵니다. 기존 공개 진입점은 호환성을 위해 유지하고 새 index.ts는 만들지 않습니다.

### 편집 기능 추가 순서

- 지도 명령은 `src/shared/lib/input/commands.ts`의 `defineAppCommand`와 `registerAppCommands`를 사용합니다. 지도 리본은 `useMapRibbonCommands.ts`, 설비는 `registerFacilityCommands.ts`, 화면 전환은 `useStudioCommands.ts`에서 연결합니다. [명령 위치표](docs/workspace-commands.md)와 도구 입력 규격을 함께 확인합니다.
- 화면은 현재 상태를 표시하고 `executeAppCommand`가 호출 시점의 실행 조건과 인수를 검사합니다. 선택 ID, 읽기 전용, 실행 중 상태를 다시 검사하고 팝업 열기와 편집 완료를 구분합니다. 취소나 실패를 문서 변경으로 보고하지 않습니다.
- 지도 데이터 변경은 `src/features/map-editor/model/transaction.ts`의 편집 후보 검증과 `history.ts`의 이력 반영을 거칩니다. 비동기 결과를 적용하기 전 문서와 프로젝트 문맥을 확인합니다. 경로 단일 선택은 경로 ID를 사용합니다. 원본 영역 참조 번호와 화면에 표시한 행 번호를 혼용하지 않습니다.
- 설비 문서는 `src/features/facility-editor/model/studio.ts`에서 관리합니다. 렌더러와 임시 컨트롤은 Pinia 문서에서 분리합니다. 2D는 MapViewport와 MapScene, 3D는 useFacilityViewport와 FacilityScene에서 입력과 렌더 자원을 연결합니다. 새 자원의 생성 위치에서 해제 경로도 정합니다. Three.js 버전을 변경할 때는 `rendererLookup.ts`의 DFG 텍스처 처리와 화면 전환 시 컨텍스트 해제를 다시 확인합니다.
- AI 요청은 `src/features/ai-assistant/model/agent.ts`의 `runAgent`와 `transport.ts`를 거칩니다. 화면 명령 어댑터는 `src/widgets/ai-assistant/model/tools.ts`에 있습니다. 명령 검색, 실제 실행, 사용자 입력 대기, 실패 결과를 구분하고 조회한 명령만 도구 별칭에 연결합니다.
- GLB는 Electron의 `electron/ai/glb`에서 설계 자료와 허용 연산을 검사한 뒤 로컬 Blender에 고정된 스크립트를 전달합니다. 모델 응답으로 셸 명령이나 Python 코드를 작성해 실행하지 않습니다. 임시 결과의 형식과 치수를 검증하고 사용자가 등록을 승인한 뒤에만 설비 문서에 반영합니다.
- UI는 기존 Vuetify 설정과 `src/shared/theme` 토큰을 우선 사용합니다. 입력 폼과 팝업은 FormField와 AppDialog를 재사용합니다. 선택·실행·오류 상태를 색상에만 의존해 표시하지 않습니다.

### 코딩 기준

- **TypeScript / Vue:** 함수는 `const` 화살표 함수 사용, 함수 설명·인수·반환값은 JSDoc으로 작성
- **주석:** 소스 파일 헤더에 파일명·설명·작성자·작성일 기록, 일반 설명은 단일 행 주석
- **UI:** Vuetify 컴포넌트 및 유틸리티 클래스 우선 적용
- **스타일:** 화면별 스타일은 Vue 컴포넌트의 `scoped SCSS`에 작성
- **공통 테마:** 루트에는 색상 토큰과 최소한의 전역 스타일 유지
- **JSON:** 표준 JSON 형식 유지를 위해 주석 제외

## 🧪 검증 및 품질 관리

### Electron 개발

Electron 소스는 `.cts`로 작성합니다. `tsconfig.electron.json`은 소스를 검사해 `dist-electron/`에 CommonJS 실행 파일(`.cjs`)을 생성합니다. `npm run dev`, `npm run dev:web`, `npm start`, `npm run build`는 시작 전에 컴파일합니다. Electron 코드를 수정한 뒤에는 개발 서버를 다시 시작합니다. 개별 검증 스크립트를 직접 실행할 때는 먼저 `npm run build:electron`을 실행합니다.

화면과 Preload, 메인 프로세스가 공유하는 타입은 `src/shared/desktop/`에 있습니다. 채널을 추가할 때 `bridge.d.ts`의 요청 또는 알림 계약과 `electron/preload.cts`의 공개 메서드, `electron/ipc/`의 담당 핸들러를 함께 갱신합니다.

### 개발 명령어

| 명령어                   | 설명                                                       |
| ------------------------ | ---------------------------------------------------------- |
| `npm run dev`            | Vite + Electron 개발 실행                                  |
| `npm run dev:web`        | 브라우저 개발 실행                                         |
| `npm run lint`           | Vue, TypeScript 및 스크립트의 실행 오류와 미사용 코드 검사 |
| `npm run format`         | 코드 서식 정리                                             |
| `npm run format:check`   | 코드 서식 검증                                             |
| `npm run build:electron` | Electron TypeScript 검사 및 컴파일                         |
| `npm run typecheck`      | Electron 및 Vue 타입 검사와 FSD 경계 검사                  |
| `npm run build`          | 타입 검사 후 화면 빌드                                     |
| `npm start`              | 빌드 결과를 Electron으로 실행                              |

### 에이전트 판단과 실행 검증

- `npm run test:agent`로 Electron을 컴파일하고 대화 계약, 도면 인수, 현장 통계, GLB 가공과 고정 응답 회귀 검사를 실행합니다.
- 실제 추론은 로컬 Ollama와 Vision 및 도구 호출을 지원하는 모델, Edge가 필요합니다. 아래 명령은 새 브라우저 세션에서 지정한 도면을 첨부합니다. 응답 문구와 별개로 노드·경로 생성, 끊어진 참조, 오류와 질문 대기를 확인합니다. 실제 경로의 적합성은 원본과 별도로 대조합니다.
- `inspect_map_profile`은 현재 지도 또는 저장 기준의 통계를 조회합니다. 데스크톱에서 `versionOffset`을 지정하면 활성 프로젝트의 최신 저장본부터 0으로 세어 조회합니다. 지도 파일 내용은 로컬에서 해석하고 모델에는 집계만 전달합니다. px 초안과 mm 저장본의 거리 차이는 비교하지 않습니다.
- `node scripts/test-glb-geometry.cjs`는 연산을 직접 검사합니다. `node scripts/test-ai-glb.cjs`는 고정 응답과 실제 Blender를 사용합니다. 실제 Ollama와 데스크톱을 함께 검증할 때는 `npm run build` 후 `TS_MGS_TEST_LLM`, `TS_MGS_TEST_PROMPT`, 새 출력 경로 `TS_MGS_TEST_GLB_OUTPUT`을 설정하고 `node scripts/test-glb-live.mjs`를 실행합니다.

```powershell
npm run test:agent
node scripts/check-agent-live.mjs "$env:MGS_DRAWING" "$env:TS_MGS_TEST_LLM" "$env:TS_MGS_TEST_PROMPT"
```

### 회귀·이관 검사

```powershell
npm run build:electron
node scripts/test-map-rendering.mjs
node scripts/check-mgs-migration.mjs
node scripts/check-teaching.mjs
node scripts/check-area-save.mjs
node scripts/check-aes.mjs
```

- **지도 렌더링 테스트:** 8,000개 노드·800개 포트, 큰 원점 좌표, 라벨 재사용 및 가림 처리 등 확인
- **원본 데이터 확인:** `MGS_REFERENCE_MAP` 환경 변수로 JMAPX 경로를 지정해 읽기 전용 비교 검사 가능
- **이관 검증:** JMAPX 보존, Teaching, 영역 저장 및 AES 관련 회귀 검사

> [!CAUTION]
> 문서 구조 검사 및 생성 파일 회귀 테스트는 원본 MGS의 전체 운행 검증이나 실제 현장 안전 검증을 대체하지 않습니다.

### 변경 영역별 회귀 검증

Node.js 24에서 잠금 파일 기준으로 `npm ci`를 실행합니다. 브라우저 테스트에는 `scripts/playwright.cjs`가 찾을 수 있는 Playwright와 Edge가 필요합니다. Blender 회귀 테스트는 로컬 Blender를 사용합니다. 테스트에는 운영 지도 대신 별도 프로젝트를 사용합니다.

```powershell
npm run format:check
npm run lint
npm run build
npm run test:map3d
node scripts/check-editor-state.mjs
node scripts/check-agent-scenarios.cjs
node scripts/check-agent-commands.mjs
node scripts/check-agent-ui-parity.mjs
node scripts/check-ui-layout.mjs
node scripts/check-map-lifecycle.mjs
node scripts/check-facility-lifecycle.mjs
node scripts/check-scene-tutorial.mjs
node scripts/check-floor-materials.mjs
node scripts/test-project-selection.mjs
node scripts/test-ai-glb-desktop.mjs --source
npm run test:ai-glb
```

- 배포 웹은 `dist/` 전체를 같은 경로 구조로 제공합니다. 하위 경로 끝에 슬래시를 붙이고 기본 설비 목록과 모델 경로를 확인합니다. 정적 파일만 제공하는 서버에는 개발 서버의 `/api/assistant/`가 포함되지 않습니다. 웹에서 AI를 쓰려면 같은 출처의 API 연동이 필요합니다. 데스크톱 전용 기능은 별도로 검증합니다.
- Windows에서 `npm run electron:dist`로 NSIS 설치 파일을 생성합니다. `artifacts/electron`의 빌드와 격리된 설치 환경의 동작을 구분합니다. 서명 상태와 해시, 설치 및 제거, 설정 복원, 프로젝트 선택과 저장, 지도 재실행, 3D 폴더의 모델과 텍스처, 외부 Blender 종료를 확인합니다.
- TS_UI가 함께 있을 때 `check-floor-materials.mjs`는 형제 프로젝트의 렌더링 모듈을 사용합니다. TS_UI 루트의 `node tests/facility-document.cjs <project.map3d.json 경로>`로 외부 자산 접근을 확인합니다. 현장 승인 전에는 실제 서버를 통한 지도 전달 및 현장별 단위와 좌표를 별도로 대조합니다.

## 📌 개발 현황

**기존 C# MGS의 2D 기능 이관 진행 중**

2D 리본의 미등록 항목은 `node scripts/check-mgs-workspace.mjs` 실행 결과의 `2D ribbon`에서 확인할 수 있습니다. 3D 리본은 42개 항목입니다. 차량 방향 표시, 현재 맵의 IC/JC 경계 후보 확인, LOT Closer 파일 추출 및 특수 주행의 자동 Reverse 옵션을 추가했습니다. 연결된 명령에도 아래 추가 이관 및 검증 항목이 남아 있습니다.

Drawing의 **곡선점 삭제**를 켜면 일반 노드에 연결된 곡선 시작점의 삭제 보호를 해제합니다. 이 옵션 자체는 노드를 삭제하지 않습니다. 단일 삭제와 일괄 편집에서 같은 보호 규칙을 사용하며 읽기 전용 상태와 노드별 Removable 설정은 그대로 적용됩니다. 다른 지도를 열면 보호가 다시 켜집니다.

에이전트는 통합 교육 PPT와 두 영상에서 확인한 용어와 작업 절차를 앱 내부에서 검색하며 슬라이드 번호 또는 영상 시각을 반환합니다. 지도에서 포트를 선택하고 진입 방향 변경을 요청하면 연결 노드의 진입 경로와 현재 차량 설정을 확인합니다. 수동 작업에서는 하단 **포트 진입 설정**에서 포트와 경로를 고른 뒤 Reverse를 적용할 수 있습니다. **Verify AES Data**는 치수와 지도에 따른 PRE/NEXT/BOTH 참조를 표시하고 해당 노드를 지도에서 선택합니다.

<details>
<summary><strong>미이관 또는 추가 검증 필요 항목 보기</strong></summary>

- Feature·Blocking·Pre-Occupation 생성·편집, Command·SCMD·Schedule·Vehicle Limited Area·DPP
- AGV·Carrier·Contour·ODS·Grid·Drawing 설정 창 및 SETTING 파일 저장·복제
- 불법 노드 진단, 포트 원본 기준 좌표·노드 UID 불일치 진단과 복구, Feature 생성 결과와 IC/JC 전수 대조, 제외 Occupation, AES 외곽선 표시 및 충돌 참조 수동 수정
- 곡선 재구성·그래프 복제
- 사행·직각·Crab 주행의 자동 Reverse 현장 지도 대조
- DB 데이터 적용 및 Ver.23 이전 지도 파일 변환
- 원본 C#에서 생성한 현장 AES·Around 파일의 전수 비교
- 원본 저장 마법사의 전체 단계 동등성 검증

</details>

## 🗂️ 데이터 형식 안내

| 형식             | 용도                               | 비고                              |
| ---------------- | ---------------------------------- | --------------------------------- |
| `.jmapx`         | 2D 운행 지도                       | Ver.23/25 편집 지원, 정수 mm 좌표 |
| `.bem`           | 포트 그룹·영역·Around 등 부가 정보 | 지도 파일명과 연계                |
| `.aesx`          | AES 운행 관련 데이터               | `DATA/TRAFFIC/` 하위 저장         |
| `.json`          | TS_MGS 프로젝트·도면 분석 정보     | 참조 영상·인식 상태 등 포함 가능  |
| `equipment.json` | 3D 설비 모델 및 부품               | TS_UI와 연동                      |
| `map3d.json`     | 3D 맵 배치 데이터                  | 포트 ID·오프셋·회전·좌표          |
| `.layout.json`   | 편집용 배경 설정                   | JMAPX 배경 영상 미포함 보완       |

---

<div align="center">

**TS_MGS** · Map Editing · 3D Facility Design · Local AI Assistant

<sub>Development in progress · 실제 운행 적용 전 원본 시스템 및 현장 검증 필요</sub>

</div>
