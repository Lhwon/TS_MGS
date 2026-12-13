<!-- 파일명: workspace.md | 설명: MGS 실습의 프로젝트와 기본 용어 | 작성자: 이희원 | 작성일자: 2026-12-13 -->

# Lesson 01 · 프로젝트와 기본 용어

## 프로젝트와 RCS 선택

ID: l01-project
분류: 작업 절차
검색어: 프로젝트 선택, 프로젝트 생성, 프로젝트 열기, Project Selection, PJT, RCS, 사이트, SITE, AGV Type, 프로젝트 설정
출처: Lesson 01 · MGS 7.1.0a · 00:31–01:39 https://youtu.be/V6LayDRDOIw?t=31
검증: 영상·코드 대조 / 위치 변경
근거: src/features/map-editor/ui/MapProjectDialog.vue#selection
명령: map.ribbon.BT_select_project
관련: l01-overview

영상 | 실행 직후 Project Selection에서 새 프로젝트를 만들고 AGV 종류와 사이트를 고른다. RCS 폴더를 만들거나 선택한 뒤 Open과 확인을 거쳐 지도를 열 준비를 마친다. 강의의 QT는 실습용 이름이다.

현행 | 프로젝트·AGV·사이트·RCS를 확인한다. 선택 창에서 목록과 실제 열린 프로젝트를 대조한다. 폴더 선택은 사용자 작업이다.

## MGS 작업 화면 찾기

ID: l01-overview
분류: 개념
검색어: MGS 기본 화면, 화면 구성, 지도 작성 화면, 빠른 메뉴, Quick menu, 리본 메뉴
출처: Lesson 01 · MGS 7.1.0a · 01:45–02:21 https://youtu.be/V6LayDRDOIw?t=105
검증: 영상·코드 대조 / 위치 변경
근거: src/pages/studio/model/useStudioCommands.ts#map.fit
명령: map.fit
관련: l01-mini

영상 | 상단에서 업무별 탭과 자주 쓰는 기능을 찾고 중앙 편집 영역에서 지도를 작성한다. 영상의 하단 조작부와 미니맵 위치는 해당 버전의 배치다.

현행 | 현재 모드의 명령을 검색한다. 지도 전체 보기는 2D에서만 실행하며 영상과 버튼 위치가 다를 수 있다.

## 주행점과 연결 경로 및 작업 위치

ID: l01-node-port
분류: 용어
검색어: 노드와 포트, 노드란, 노드 뜻, node, 포트란, 포트 뜻, port, 주행 지점, 경로란, path, 단방향, one way, 노드, 포트, 패스
출처: Lesson 01 · MGS 7.1.0a · 02:21–02:56 https://youtu.be/V6LayDRDOIw?t=141
검증: 영상·코드 대조 / 동일 개념
근거: src/entities/map/model/map.ts#MapPort
도구: get_map_context(entity=nodes|edges|ports)
관련: l01-port-id, l01-real-id

영상 | 목표 도식의 점은 주행을 구성하는 Node다. 점 사이의 연결과 진행 방향을 따라 동선이 형성된다. Port는 장비에서 물건이 들어가거나 나오는 작업 위치다. 실습은 좌측 하단에서 오른쪽으로 시작한다.

현행 | 연결은 edge의 from과 to, 포트의 연결 노드는 nodeId로 점검한다. 노드 ID와 Real ID는 별도다.
