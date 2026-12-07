# AI Assistant에서 GLB 모델 생성

## 시작하기

1. [Blender](https://www.blender.org/download/) 4.2 이상과 Ollama를 설치합니다. TS_MGS 설치 파일에는 Blender가 포함되지 않습니다.
2. TS_MGS 데스크톱에서 **AI 에이전트 → 설정 → Blender**를 엽니다. 실행 파일이 자동 검색되면 버전을 확인합니다. 검색되지 않으면 **실행 파일 선택**으로 Blender를 연결합니다.
3. **연동 테스트**를 실행합니다. Blender에서 큐브를 추출하고 Three.js로 파일과 치수를 확인합니다. 설정한 경로는 사용자별 설정에 보관됩니다.
4. AI 모델을 선택하고 예를 들어 “가로 1200mm, 깊이 1000mm, 높이 150mm인 목재 파렛트를 GLB 모델로 만들어 줘”라고 요청합니다. 이미지로 시작할 때는 Vision과 구조화 출력을 지원하는 로컬 모델을 선택하고 기존 첨부 버튼을 사용합니다. [Ollama 구조화 출력](https://docs.ollama.com/capabilities/structured-outputs)과 [Vision](https://docs.ollama.com/capabilities/vision)을 참고하세요.
5. 완성 카드에서 치수와 가정을 확인합니다. **3D 미리보기**에서 드래그로 회전하고, 오른쪽 버튼으로 이동하고, 휠로 확대합니다. 파일을 따로 저장하거나 에셋 등록 팝업에서 이름과 분류를 확인합니다. **등록 후 맵 중앙에 배치**를 누르면 등록을 승인한 뒤 배치가 생성됩니다. 프로젝트 3D 설계를 저장하면 기존 프로젝트의 `MAP/3D` 구조로 저장됩니다.
6. 같은 대화에서 “선반을 한 단 더 추가해 줘”처럼 요청하면 직전 설계를 수정한 버전이 만들어집니다. 카드의 **같은 설계로 다시 생성**은 해당 카드의 검증된 명세를 다시 실행합니다.

Blender 실행 경로에 공백이나 한글이 있어도 파일 선택기로 지정할 수 있습니다. 같은 설정 팝업의 **Ollama 서버**에서 다른 PC의 주소를 연결 확인 후 적용할 수 있습니다. 데스크톱에 저장된 주소가 없으면 `TS_MGS_AI_URL`을 사용하며 기본 주소는 `http://127.0.0.1:11434`입니다.

## 기존 경로와 연결

| 경로                                                                                                                                    | 책임                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `electron/ai-service.cjs`                                                                                                               | 기존 Ollama HTTP 통신과 모델 목록을 공통으로 제공                                        |
| `electron/main.cjs`, `electron/preload.cjs`, `src/env.d.ts`                                                                             | 신뢰된 창에서 설정 및 작업 호출, 진행·취소 전달과 네이티브 파일 저장                     |
| `electron/ai/glb/service.cjs`                                                                                                           | 구조화된 의도 분기, 명세 계획·수정, 순차 Blender 실행, 정적 이미지 및 선택적 Vision 검토 |
| `electron/ai/glb/specification.cjs`                                                                                                     | Ollama와 런타임 검증이 공유하는 스키마, 참조 관계, 반복 및 메시 한도, ID별 수정 병합     |
| `electron/ai/glb/blender.cjs`                                                                                                           | Blender 검색 및 버전 확인, 인자 분리 실행, 작업 시간 제한 및 프로세스 트리 종료          |
| `scripts/geometry.py`, `scripts/appearance.py` _(electron/ai/glb)_                                                                      | 범용 Blender 형상, PBR 재질 및 수정자                                                    |
| `scripts/generate_glb.py`, `scripts/preview.py` _(electron/ai/glb)_                                                                     | 하단 중심 정렬, GLB 추출 및 정면·측면·상단·사시도 이미지 생성                            |
| `electron/ai/glb/validation.cjs`                                                                                                        | 기존 GLB 검증기와 Three.js로 바이너리, 메시, 모델 치수 및 원점을 검증                    |
| `src/features/ai-assistant/api/glbApi.ts`, `model/glbTypes.ts`, `model/transport.ts`                                                    | AI 작업의 렌더러 계약, 실행 및 취소, 데스크톱의 기능 제공 여부                           |
| `src/features/ai-assistant/ui/BlenderSettings.vue`, `GlbResultCard.vue`, `GlbPreviewDialog.vue`                                         | 공통 팝업과 입력 행, 채팅 결과 카드, 필요할 때만 활성화하는 3D 뷰                        |
| `src/widgets/ai-assistant/ui/AiAssistant.vue`, `src/pages/studio/ui/Contents.vue`                                                       | 기존 메시지·첨부·모델 선택·대화 기록과 연결하고 프로젝트 범위 내 승인 전달               |
| `src/widgets/facility-studio/model/useFacilityModelImport.ts`, `ui/FacilityStudio.vue`, `src/entities/facility/lib/glbImportPreview.ts` | 기존 등록·파일 저장·배치 재사용 및 공통 GLB 뷰                                           |
| `src/app/plugins/vuetify.ts`                                                                                                            | 기존 AI 모델 선택에 쓰이는 목록 제목·부제 컴포넌트 전역 등록                             |
| `package.json`, `package-lock.json`                                                                                                     | Windows NSIS 빌드와 외부 Blender에서 읽는 ASAR 외부 스크립트 패키징                      |
| `scripts/test-ai-glb.cjs`, `scripts/test-ai-glb-desktop.mjs`                                                                            | 실제 Blender의 범용 형상, 오류 처리 및 배포 앱 회귀 검사                                 |

일반 대화와 맵 지시는 기존 AI 에이전트가 처리합니다. GLB 생성·수정은 구조화된 분기 결과를 받아 유효한 JSON 명세만 실행합니다. 등록은 기존 GLB 가져오기 및 프로젝트 저장 기능을 사용합니다.

## 모델링 범위와 한도

- 직육면체, 원기둥, 구, 원뿔, 토러스, 두께를 가진 평면, 정점·면 메시, 단면 돌출, 폴리라인 튜브와 그룹을 지원합니다. 이동·회전·크기, 색상·금속성·거칠기·투명도, 모따기, 선형 배열, 대칭, Boolean 합집합·차집합·교집합을 조합할 수 있습니다.
- Blender 명세는 미터·도·Z-up입니다. GLB는 미터·Y-up으로 저장하며, 모델의 하단 중심을 피벗으로 사용합니다. 가로·깊이·높이는 각각 Blender X·Y·Z에 대응합니다. TS_MGS의 기존 미터→밀리미터 가져오기 경로를 사용합니다.
- 명시한 전체 치수의 허용 오차는 축별 **2mm와 목표값의 0.5% 중 큰 값**입니다. 한도를 벗어나면 설계를 한 번 수정해 다시 생성하고, 수정에 성공하지 못하면 실측값과 경고를 표시합니다. 12MB 초과, 외부 리소스, 정점·폴리곤 초과, 손상 메시 또는 원점 이상은 실패로 처리합니다.
- LLM은 파일 경로, 실행 명령과 Python을 전달할 수 없습니다. Blender 작업은 한 번에 하나씩 실행되며, 작업별 임시 디렉터리를 사용합니다. 세션에서 최근 8개 결과를 보관하며 앱 종료 시 작업과 결과 캐시를 정리합니다.
- 실제 치수가 주어지지 않은 사진은 모델 비율과 가려진 면을 추정합니다. 도장 금속, 브러시드 금속, 플라스틱, 목재, 고무와 직물 표면은 Blender에서 내장 PNG 색상·거칠기·노멀 맵을 합성합니다. 사진 촬영 당시의 반사나 그림자는 표면 색상으로 복사하지 않습니다.
- 미리보기 이미지는 Blender Workbench로 렌더링하며, 내장한 색상 텍스처를 사용할 수 있습니다. 3D 미리보기에서 전체 PBR 재질을 확인합니다.

새 미디어 작업을 추가할 때는 구조화된 분기 결과에 해당 기능을 연결하고, 작업별 입력 검증·실행 어댑터·미리보기·사용자 적용 승인을 추가하는 방식으로 확장할 수 있습니다.

## 개발 환경에서 검증

```powershell
npm run build
npm run test:ai-glb
npm run test:map3d
npm run electron:dist
node scripts/test-ai-glb-desktop.mjs
```

`test:ai-glb`는 고정된 추론 응답을 받아 실제 Blender로 목재 파렛트, 철제 랙, 롤러 컨베이어, 안전 펜스, 산업용 작업대, AGV를 생성합니다. 자동 탐색을 쓰기 어려운 개발 환경에서는 `TS_MGS_TEST_BLENDER`에 Blender 실행 파일을 지정합니다. 배포 앱 검증은 기본적으로 `artifacts/electron/win-unpacked/TS_MGS.exe`를 쓰며 `TS_MGS_PACKAGED_EXE`로 위치를 지정할 수 있습니다.

| 2026-12-07 검증 환경                     | 결과                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Blender 5.3.0 및 Three.js                | 대표 모델 6종의 GLB, 치수 및 4개 시점 통과                                                                        |
| Ollama 0.40.19 및 `qwen3-vl:2b-instruct` | 텍스트로 1200 × 700 × 900mm 목재 블록 생성, 렌더 이미지에서 신규 생성, 기존 명세의 색상만 `#808080`으로 수정 확인 |
| 배포 Electron 앱 및 검증용 추론 응답     | Blender 테스트, 채팅 생성, 미리보기, GLB 저장, 등록 승인, 배치, 현장 `MAP/3D` 저장 확인                           |
| 기존 기능                                | 맵 3D 계약과 웹 GLB 워크플로 통과, AI 회귀 시나리오 36건 및 Electron 채팅 IPC 통과                                |
| 정적 검사 및 배포                        | FSD 검사, Vue·TypeScript, 신규 코드 ESLint·Prettier, Vite 및 Windows x64 NSIS 빌드 통과                           |

실제 Ollama 모델의 복잡한 산업 모델별 성공률, Blender 4.2 및 미설치 환경에서의 수동 실행, NSIS 설치 절차, 장시간 GPU 메모리 계측, TS_UI 앱에서의 직접 현장 로딩은 추가 검증 범위입니다.
