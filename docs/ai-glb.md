# AI Assistant에서 GLB 모델 생성

## 사용 방법

1. TS_MGS 데스크톱에서 **AI 에이전트 → 설정**을 열어 Ollama 서버와 모델을 선택합니다. TS_MGS와 다른 PC에서 실행 중인 사내 Ollama를 사용할 수 있습니다. 저장 주소가 없으면 `TS_MGS_AI_URL`을 사용합니다. 기본 주소는 `http://127.0.0.1:11434`입니다.
2. 같은 팝업에서 **Blender → 실행 파일 선택**을 열고 Blender 4.2 이상을 지정합니다. 자동으로 찾아낸 경로를 사용해도 됩니다. **연동 테스트**에서 샘플 GLB 추출과 치수·형식 검사 결과를 확인할 수 있습니다. [Blender 설치](https://www.blender.org/download/)
3. “가로 1200mm, 깊이 700mm, 높이 750mm인 목재 책상을 GLB로 만들어 줘”처럼 요청합니다. 사진은 한 번에 최대 8장 첨부할 수 있습니다. 여러 시점이 있으면 `front.png`, `rear.png`, `left.png`처럼 사진 방향을 파일명에 적거나 메시지에 설명합니다. 사진 생성에는 사내망 또는 로컬의 Vision 모델을 사용합니다. [Ollama 구조화 출력](https://docs.ollama.com/capabilities/structured-outputs) · [Ollama Vision](https://docs.ollama.com/capabilities/vision)
4. 결과 카드에서 기술 검사와 외형 경고를 확인합니다. **원본 이미지 비교**에서 대응 시점을 확인하고, **3D 미리보기**에서 모델을 회전하거나 확대합니다. **GLB 파일 저장**, **에셋 등록**, **등록 후 맵 중앙에 배치**는 기존 프로젝트 흐름을 사용합니다.
5. **다시 생성**을 누르면 이전 요청, 사진, 검증 기록을 바탕으로 개선안을 생성합니다. “등판의 곡률을 조금 줄여 줘”처럼 채팅으로 요청하면 직전 모델을 수정합니다. 수정은 부품 ID를 기준으로 적용합니다.

## 실행 흐름과 코드 위치

| 경로                                                                                                                         | 책임                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `electron/ai/glb/service.cts`                                                                                                | 대기열, 취소, 결과 보관 및 정리                                        |
| `electron/ai/glb/intent.cts`, `inference.cts`                                                                                | 요청 분류, 수정 대상 식별과 Ollama 구조화 응답 처리                    |
| `electron/ai/glb/planning.cts`, `design-rules.cts`, `modeling.cts`                                                           | 사진과 텍스트 분석, 부품 계획, 형상 변환 및 수정 범위 검사             |
| `electron/ai/glb/schema.cts`, `specification.cts`                                                                            | 연산별 입력 형식과 단위, 단면과 참조 검증, 실행 한도 및 부분 수정 병합 |
| `electron/ai/glb/execution.cts`, `review.cts`                                                                                | Blender 실행, 후보 결과 비교 및 수정                                   |
| `electron/ai/glb/geometry.cts`, `scripts/analyze_geometry.py`, `scripts/compare_views.py`                                    | 사진 방향 분류 연동, 전경·투영 단서 추출, 동일 방향의 이미지 지표 계산 |
| `electron/ai/glb/scripts/curves.py`, `geometry.py`, `operations.py`                                                          | 단면과 곡선 보간, 메시 구성, 변형·절단·결합·모서리·메시 연산           |
| `electron/ai/glb/scripts/generate_glb.py`, `preview.py`, `appearance.py`                                                     | 재질, 위치, 좌표축, GLB 내보내기와 다각도 렌더링                       |
| `electron/ai/glb/blender.cts`, `validation.cts`                                                                              | 로컬 실행과 취소, 메시·원점·치수·텍스처 및 내장 GLB 검사               |
| `electron/ipc/bridge.cts`, `electron/ipc/glb.cts`, `electron/preload.cts`, `src/shared/desktop/bridge.d.ts`                  | Electron 창 검증, 제한된 GLB 브리지, 저장과 진행 상태                  |
| `src/features/ai-assistant/ui/AssistantSettings.vue`, `GlbResultCard.vue`, `GlbComparisonDialog.vue`, `GlbPreviewDialog.vue` | 연결 설정, 결과, 같은 방향 사진 비교, 요청 시 3D 렌더러 실행           |

채팅과 맵 편집은 기존 흐름을 사용합니다. GLB 생성은 텍스트와 사진을 동일한 명세와 Blender로 처리합니다. 사진은 단색 배경 또는 투명 영역에서 계산한 외곽과 내부 경계, Vision이 분류한 부품·방향을 함께 사용합니다. 자동 수정은 메시 오류 또는 사진 비교로 확인한 부분을 대상으로 합니다. 이전 결과가 더 높은 외형 점수를 받은 경우 해당 결과가 보존됩니다.

텍스트 요청도 부품별 월드 바운드로 바닥과 주변 부품에서 떨어진 형상을 검사합니다. 사내망 또는 로컬 Ollama의 Vision 모델은 정면과 사시도 렌더링을 함께 검토할 수 있습니다. 축 정렬 제약이 있는 명세는 Blender에서 두 부품의 실제 경계에 맞춰 배치합니다.

## 모델링 범위

- 기본 형상, 사용자 정의 메시, 단면 돌출과 원형·타원·사각·다각 단면을 지원합니다.
- 폴리라인, 원호, 베지어, B-spline, 가중치가 있는 NURBS 및 합성 경로를 스윕에 사용합니다. 개방 경로는 끝단을 닫고 폐곡선은 이음 면을 연결합니다.
- 단면별 오프셋과 회전을 지정한 로프트, 회전체, 제어 격자 곡면을 지원합니다. 곡면의 홈·돌출·캐릭터 라인은 표면 정점의 실제 변위로 표현합니다.
- 국소 절곡·비틀기·테이퍼·늘임·전단, 격자 변형, 두께·세분화·모서리 가공, 선형·방사형 배열, 반전, Boolean, 결합과 절단을 조합할 수 있습니다. 절단은 닫힌 메시와 단일 축 평면을 사용합니다.
- Blender에서는 미터·도·Z-up을 사용합니다. GLB는 미터·Y-up과 하단 중심 원점을 사용합니다. 정확하게 요청한 전체 치수의 허용 오차는 축별 2mm와 해당 치수의 0.5% 중 큰 값입니다.
- Blender는 고정 스크립트를 백그라운드에서 순차 실행합니다. 명세에 실행 코드와 경로를 넣을 수 없습니다. 작업 시간 제한은 5분이고 파일 크기는 12MB입니다. 정점·삼각형·텍스처 상한도 적용됩니다. 과거 실험용 설정은 읽지 않으므로 별도 마이그레이션이 필요하지 않습니다.

외형 비교는 방향이 확인된 사진에서 윤곽, 종횡비, 내부 경계 분포를 평가합니다. 서로 다른 원근 또는 조명, 복잡한 배경, 가려진 부분이 있으면 비교 결과에 영향이 있습니다. 다중 사진은 명세 계획과 비교에 사용합니다. 실제 치수 정보가 없는 모델에는 추정 경고가 표시됩니다.

## 검증 명령

```powershell
npm run build
npm run test:ai-glb
npm run build:electron
node scripts/test-glb-geometry.cjs
npm run test:map3d
npm run electron:dist
node scripts/test-ai-glb-desktop.mjs
node scripts/test-glb-live.mjs
```

`test:ai-glb`와 데스크톱 회귀 스크립트는 고정 추론 응답을 사용합니다. `test-glb-geometry.cjs`는 직접 작성한 범용 연산 명세를 Blender와 Three.js에서 실행합니다. `test-glb-live.mjs`는 실제 Ollama와 Electron에서 생성, 미리보기, 저장, 등록, 배치를 확인합니다. 실행 시 사진 경로를 인수로 전달할 수 있습니다. 기본 Blender 탐색 환경을 쓰기 어렵다면 단위 테스트의 `TS_MGS_TEST_BLENDER`로 실행 파일을 지정할 수 있습니다.
