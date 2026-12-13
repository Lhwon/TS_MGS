<!-- 파일명: verification.md | 설명: MGS 실습의 경로 시험과 저장 | 작성자: 이희원 | 작성일자: 2026-12-13 -->

# Lesson 01 · 경로 시험과 저장

## 출발점과 목적지 간 경로 시험

ID: l01-pp
분류: 검증
검색어: 경로 계획 시험, 경로 계획 테스트, 주행 경로 확인, 경로 테스트, 경로 검사, 경로계획, pp test, path planning, 목적지 지정, 동선 검증, pp시험, pp테스트, 경로시험, 경로계획시험
출처: Lesson 01 · MGS 7.1.0a · 13:35–14:34 https://youtu.be/V6LayDRDOIw?t=815
검증: 영상·코드 대조 / 방식 변경
근거: src/widgets/mgs-workspace/ui/PathPlanTest.vue#shortestMapPath
도구: get_map_context(entity=nodes), measure_path(from,to)
관련: l01-real-id, l01-save

영상 | 저장 전 PP Test 창을 열고 좌클릭으로 차량의 출발 노드, 우클릭으로 목적지를 정한다. 계획된 경로가 강조되는지 확인하고 경로를 지운 뒤 다른 출발점·목적지로 다시 시험한다.

현행 | 서로 다른 두 노드 ID를 조회한다. 현재 시험 창은 shortestMapPath와 Bay 조건을 사용한다. 도구는 방향별 최단 경로와 거리 확인용이다. 전체 Block PP나 실차 운행 검증으로 해석하지 않는다.

## Real ID 누락 경고와 시뮬레이션

ID: l01-real-id
분류: 문제 해결
검색어: 리얼 아이디, 리얼 id, real id, 장비 간 공유, 실제 아이디, 공유 id, 자동 생성 경고, 실제 번호, 리얼아이디, 실차 번호
출처: Lesson 01 · MGS 7.1.0a · 14:01–14:19 https://youtu.be/V6LayDRDOIw?t=841
검증: 영상·코드 대조 / 추가 확인
근거: src/widgets/mgs-workspace/ui/PathPlanTest.vue#realId
도구: get_map_context(entity=nodes)
관련: l01-pp

영상 | Real ID는 장비 사이에서 공유하는 식별자다. 경로 시험 중 누락 안내가 나오자 시뮬레이션이므로 자동 생성을 선택한다. 경고창에는 자동 생성 시 데이터가 바뀔 수 있다고 표시된다.

현행 | 현행 시험의 Real ID 표시와 구버전 자동 생성 창을 동일시하지 않는다. 강의만으로 실차 자동 부여는 승인되지 않는다. 실제 장비 번호와 현장 매핑 규칙을 먼저 확인한다.

## 검사 항목과 저장 범위 확인

ID: l01-save
분류: 검증
검색어: 저장 순서, 저장 절차, 저장 마법사, 저장 전, 맵 저장, 지도 저장, save wizard, 무결성 검사, 데이터 저장, 저장 옵션, 저장 검사
출처: Lesson 01 · MGS 7.1.0a · 14:34–15:04 https://youtu.be/V6LayDRDOIw?t=874
검증: 영상·코드 대조 / 방식 변경
근거: src/features/map-editor/ui/MapSaveDialog.vue#NativeSaveOptions
명령: map.ribbon.BT_show_report file.save-options
관련: l01-pp

영상 | File의 저장 아이콘을 열어 Save Wizard에서 검사 대상을 확인한다. 첫 화면에 Node, Real ID, Path, Port, DB가 표시된다. 다음 화면에서 저장 항목을 확인하고 Save 후 결과를 확인한다. 실습 화면의 Map Version은 16이다. 부가 데이터의 상세 생성 조건은 강의에서 다루지 않는다.

현행 | 검사 보고서를 검토하고 저장 가능한 지도와 확정된 축척인지 확인한다. 옵션 창 실행 후 파일과 부가 데이터 선택·최종 저장은 사용자가 확인한다. 예시 버전을 강제하지 않는다.
