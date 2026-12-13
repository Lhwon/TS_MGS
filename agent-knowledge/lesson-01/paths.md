<!-- 파일명: paths.md | 설명: MGS 실습의 점 추가와 경로 편집 | 작성자: 이희원 | 작성일자: 2026-12-13 -->

# Lesson 01 · 점 추가와 경로 편집

## 점 추가와 연속 작업

ID: l01-add
분류: 조작
검색어: 노드 추가, 노드 생성, 노드 선택, 선택 해제, add node, node addition, esc
출처: Lesson 01 · MGS 7.1.0a · 03:06–03:47 https://youtu.be/V6LayDRDOIw?t=186
검증: 영상·코드 대조 / 방식 변경
근거: src/features/map-editor/model/topologyCommands.ts#addNode
명령: map.tool(tool=add|select)
도구: edit_map(operations, node create x/y)
관련: l01-offset, l01-connect

영상 | 빈 공간에서 우클릭 메뉴 또는 A로 노드 추가 창을 연다. Apply 후 새 점이 선택되고 마우스를 움직이면 다음 연결 모양이 보인다. Esc로 선택을 해제하고 이어 그릴 때는 시작점을 다시 선택한다.

현행 | 2D 편집이 가능해야 한다. 도구 활성화 뒤에는 사용자 입력이 남는다. 직접 작성 시 좌표와 기존 ID를 확인하고 생성된 노드를 재조회한다.

## 기준점으로부터 거리 맞추기

ID: l01-offset
분류: 실습
검색어: 오프셋, 상대 좌표, 상대 거리, 직선 길이, 직선 경로, 정확한 거리, 거리 표시, offset, distance, 40m
출처: Lesson 01 · MGS 7.1.0a · 03:47–04:44 https://youtu.be/V6LayDRDOIw?t=227
검증: 영상·코드 대조 / 방식 변경
근거: src/widgets/ai-assistant/model/tools.ts#measure_path
도구: get_map_context(entity=nodes), edit_map(operations), measure_path(from,to)
관련: l01-pp

영상 | 선택한 시작점에서 오른쪽으로 40 m를 연장하는 예다. 마우스로 대략 잡은 뒤 Node Addition의 Offset에서 X 변위를 40,000 mm로 맞추고 Y 변위는 0으로 둔다. 적용 후 View의 거리 표시로 길이를 확인한다. 화면의 입력 중인 숫자와 목표 거리를 구별한다.

현행 | 단위가 mm인지 확인한다. 시작 좌표에 변위를 더해 끝점 좌표를 구한다. 연결 후 실제 진행 방향과 계산된 거리를 비교한다.

## 미리보기 커브 반전

ID: l01-curve
분류: 조작
검색어: 커브 리버스, 커브 반전, 곡선 반전, 커브 방향, 곡선 방향, curve reverse, 커브 뒤집기, 곡선 뒤집기, reverse curve
출처: Lesson 01 · MGS 7.1.0a · 04:44–05:38 https://youtu.be/V6LayDRDOIw?t=284
검증: 영상·코드 대조 / 동일 개념
근거: src/widgets/mgs-workspace/model/useMapRibbonCommands.ts#BT_curve_reverse
명령: map.ribbon.BT_curve_reverse
관련: l01-kink

영상 | 다음 점을 놓기 전 커브가 의도한 반대편으로 휘면 Drawing의 Curve Reverse 또는 R로 미리보기 방향을 바꾼다. 원하는 형상이 된 후 Apply 또는 Space로 확정한다. 실습의 다음 직선은 아래 방향 17 m다.

현행 | 그리기 설정의 reverse를 바꾸는 토글이다. 경로 통행 방향이나 차량 후진 설정과 구분한다. 중복 실행하면 원복되므로 미리보기를 확인한다.

## 축별 자석 정렬

ID: l01-magnet
분류: 문제 해결
검색어: 마그넷, 자석, 노드 스냅, 자석 정렬, 축 정렬, 달라붙, 달라 붙, magnet, x magnet, y magnet
출처: Lesson 01 · MGS 7.1.0a · 05:38–06:31 https://youtu.be/V6LayDRDOIw?t=338
검증: 영상·코드 대조 / 동일 개념
근거: src/widgets/mgs-workspace/model/useMapRibbonCommands.ts#BT_y_magnet
명령: map.ribbon.BT_x_magnet map.ribbon.BT_y_magnet
관련: l01-kink

영상 | 기존 노드와 같은 높이에 붙는 현상은 Y축 자석을 끄고 켜며 비교한다. 정렬이 필요하면 다시 켠다. X축 정렬도 별도로 작동한다. 4,000 mm는 실습 중 추가한 구간의 예다.

현행 | X와 Y 토글은 각각 현재 상태를 뒤집는다. 바꿀 축과 기존 상태를 확인하고 다음 점의 스냅을 검토한다.

## 기존 노드로 돌아가 연결 닫기

ID: l01-connect
분류: 작업 절차
검색어: 기존 노드 연결, 시작점 연결, 시작점으로, 노드 연결, 연결 폐합, 폐회로, 루프 닫기, connect, loop
출처: Lesson 01 · MGS 7.1.0a · 06:31–07:02 https://youtu.be/V6LayDRDOIw?t=391
검증: 영상·코드 대조 / 방식 변경
근거: src/features/map-editor/model/topologyCommands.ts#connectNode
명령: map.tool(tool=connect)
도구: edit_map(operations, edge create from/to), get_map_context(entity=edges)
관련: l01-insert, l01-pp

영상 | 마지막 커브를 처음 노드에 닫으려면 대상 지점의 기존 점을 확인한다. 새 점 추가 대신 Connect를 선택하고 확인한다. 축소해서 마지막 연결이 시작점에 이어졌는지 확인한다.

현행 | 양 끝 ID와 중복 연결을 확인한다. 곡선은 편집 도구에서 직접 연결한다. 직선 연결은 생성 후 해당 경로를 재조회한다.

## 직선 경로 반복 삽입과 방향 기준

ID: l01-repeat
분류: 조작
검색어: 반복 삽입, 노드 반복, 노드 리피트, 리피트 인서트, 반복 추가, 등간격, 균등 분할, 노드 간격, 경로 분할, node repeat, node insert, repeat insert, forward, backward, both, 반복삽입, 시작점 기준, 양쪽 삽입
출처: Lesson 01 · MGS 7.1.0a · 07:02–08:09 https://youtu.be/V6LayDRDOIw?t=422
검증: 영상·코드 대조 / 방식 변경
근거: src/widgets/map-canvas/model/useMapDrafts.ts#applyRepeat
도구: subdivide_paths(spacingMm,scope=selection|all), get_map_context(entity=nodes)
관련: l01-interval, l01-insert

영상 | 중간 점이 없는 경로의 시작점을 우클릭해서 반복 삽입 창을 연다. 두 끝점과 Distance(mm)를 확인한다. Forward는 시작점, Backward는 끝점, Both는 양 끝에서 새 노드를 넣는 기준이다. 적용 후 첫 구간과 끝 구간의 간격을 확인한다.

현행 | mm 직선과 양의 정수 간격이 필요하다. 화면에서는 기준점 쪽·반대쪽·양쪽을 선택한다. 자동 분할은 범위와 간격만 지원하고 곡선은 보존한다. selection은 선택 노드가 필요하다. 끝 간격은 짧을 수 있다.

## 긴 직선의 간격과 중간 점 수

ID: l01-interval
분류: 실습
검색어: 2000mm, 2m 간격, 2미터 간격, divide, 노드 분할 예시, 삽입 개수, 노드 개수, 삽입 수
출처: Lesson 01 · MGS 7.1.0a · 07:17–07:44 https://youtu.be/V6LayDRDOIw?t=437
검증: 영상·코드 대조 / 방식 변경
근거: src/widgets/map-canvas/model/useMapDrafts.ts#applyRepeat
도구: subdivide_paths(spacingMm,scope=selection|all)
관련: l01-repeat

영상 | Node Insert 창에서 1번과 2번 사이에 Distance 2,000 mm, Divide #19, Auto Fill Yes, Forward가 표시된다. 예시의 시작점과 끝점은 기존 점이다. 중간 삽입 수를 전체 점 개수로 해석하지 않는다.

현행 | 직선 길이와 간격에서 ceil(길이/간격)−1로 반복 삽입 수를 계산한다. 편집 가능한 mm 지도에서 대상 범위를 확정한 뒤 추가 수와 양 끝점을 검증한다.

## 자석 때문에 커브 끝이 꺾이는 경우

ID: l01-kink
분류: 문제 해결
검색어: 커브 꺾임, 꺾여, 꺾인, 곡선 꺾임, 커브가 꺾, 곡선이 꺾, 노드 삭제, 실행 취소, undo, redo, delete node
출처: Lesson 01 · MGS 7.1.0a · 08:09–09:27 https://youtu.be/V6LayDRDOIw?t=489
검증: 영상·코드 대조 / 동일 개념
근거: src/features/map-editor/model/topologyCommands.ts#removeSelected
명령: map.ribbon.BT_x_magnet
도구: history(direction=undo|redo)
관련: l01-magnet, l01-curve

영상 | 위쪽 경로에서 커브를 뽑을 때 자석에 붙어 끝이 꺾이는 사례다. 실습에서는 삭제와 실행 취소·다시 실행을 보여 준 뒤 해당 노드를 삭제하고 X 자석을 끄고 다시 그린다. 원하는 형상을 먼저 판단한다.

현행 | 먼저 축 정렬과 현재 선택을 확인한다. 삭제 시 연결까지 바뀔 수 있다. 실행 취소·다시 실행은 실제 변경 요청과 이력을 확인한 뒤 사용한다.

## 기존 경로 중간 지점에 합류

ID: l01-insert
분류: 작업 절차
검색어: 중간 노드, 연결할 노드, 경로 중간, 기존 경로에, 노드 삽입, 점이 없, 노드가 없, 삽입 후 연결, insert, connect, 합류, 중간에 끼
출처: Lesson 01 · MGS 7.1.0a · 09:27–10:03 https://youtu.be/V6LayDRDOIw?t=567
검증: 영상·코드 대조 / 방식 변경
근거: src/widgets/map-canvas/model/useMapContextMenu.ts#insertPathNodes
명령: map.tool(tool=connect)
도구: get_map_context(entity=edges)
관련: l01-connect, l01-repeat

영상 | 아래 경로의 연결할 자리에 노드가 없으면 곧바로 Connect할 수 없다. 기존 경로 위에 Insert로 점을 끼워 넣고 양쪽 연결을 확인한다. 그 점을 대상으로 커브를 연결한다.

현행 | 편집 가능한 직선의 경로 ID와 기준점 및 삽입 위치를 확인한다. 문맥 메뉴로 한 점을 삽입한 뒤 연결한다. 한 지점 지정 삽입은 등간격 분할과 다르다. 경로 두 구간과 새 연결을 재조회한다.

## 미니맵으로 위치 확인

ID: l01-mini
분류: 조작
검색어: 미니맵, 미니 맵, 축소 지도, minimap, overview
출처: Lesson 01 · MGS 7.1.0a · 10:03–10:29 https://youtu.be/V6LayDRDOIw?t=603
검증: 영상·코드 대조 / 위치 변경
근거: src/widgets/mgs-workspace/ui/MgsSummary.vue#overview
명령: map.fit
관련: l01-overview

영상 | 경로 작성 후 실습에서는 미니맵을 더블클릭해 작성 내역을 갱신하고 확대와 위치 이동을 확인한다.

현행 | 현재 Summary에서 미니맵을 클릭해 가까운 노드로 이동한다. 전체 보기 명령은 특정 위치 클릭과 구분한다.
