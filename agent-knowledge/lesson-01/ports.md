<!-- 파일명: ports.md | 설명: MGS 실습의 포트 설정과 표시 | 작성자: 이희원 | 작성일자: 2026-12-13 -->

# Lesson 01 · 포트 설정과 표시

## 포트 식별자와 표시 문구 구분

ID: l01-port-id
분류: 용어
검색어: 포트 추가, 포트 생성, 포트 아이디, 포트 이름, 포트 캡션, port id, port caption, 표시 이름, 표시명, 포트 식별자, 포트 등록, caption, 포트명, 포트 명칭, 포트 이름 변경
출처: Lesson 01 · MGS 7.1.0a · 10:20–11:07 https://youtu.be/V6LayDRDOIw?t=620
검증: 영상·코드 대조 / 동일 개념
근거: src/entities/map/lib/createMapLabels.ts#port.name
도구: get_map_context(entity=ports), edit_map(operations, port update id/value.name)
관련: l01-caption, l01-standby

영상 | 편집 상태에서 연결할 노드를 선택하고 Add로 포트 편집 창을 연다. Port ID는 MGS 내부 식별에 쓰고 Port Caption은 사용자에게 보이는 문구다. 화면에 Port UID, ID와 Caption이 따로 표시된다.

현행 | id와 name은 별도다. 연결 노드와 기존 포트 ID를 먼저 조회한다. 문구만 수정할 때 기존 id를 대상으로 name만 바꾸고 같은 포트를 다시 조회한다. UID는 별도 확인한다.

## 작업 이후 대기 조건

ID: l01-standby
분류: 업무 규칙
검색어: 대기 포트, 대기포트, 스탠바이, 대기 위치, standby, 작업 후 대기, 작업이 끝, 작업을 마친, 작업 완료 후, 대기시키, 대기용, 대기 장소
출처: Lesson 01 · MGS 7.1.0a · 11:07–11:28 https://youtu.be/V6LayDRDOIw?t=667
검증: 영상·코드 대조 / 동일 개념
근거: src/entities/map/model/portSettings.ts#b_standby_port
도구: audit_port_references(portId)
관련: l01-unload

영상 | 적재 장비에는 Load를 지정한다. AGV가 작업을 마친 뒤 그 포트에서 대기해야 하는 경우 Standby Port를 선택한다. 적재 역할과 작업 후 대기 조건을 따로 확인한다.

현행 | 포트 설정의 b_standby_port와 Standby Node UID 참조를 구별한다. 체크 여부는 화면에서 확인한다. 참조 감사는 참조 오류만 검사한다.

## 포트 배치와 치수 및 색상

ID: l01-port-shape
분류: 조작
검색어: 포트 모양, 포트 크기, 포트 색상, 포트 위치, 포트 이동, 포트 오프셋, 포트 색, port shape, y offset, port width
출처: Lesson 01 · MGS 7.1.0a · 11:28–11:52 https://youtu.be/V6LayDRDOIw?t=688
검증: 영상·코드 대조 / 방식 변경
근거: src/entities/map/model/map.ts#MapPort
도구: get_map_context(entity=ports), edit_map(operations, port width/height/fillColor)
관련: l01-caption

영상 | 실습에서는 포트의 Shape에서 Y Offset을 조정하고 폭과 색상을 바꾼다. 가로·세로 치수와 연결점에서의 변위를 구분한다. 실습 화면에서 Y Offset은 2,000 mm다.

현행 | 노드 위치와 포트의 좌표, 폭·높이, 색을 별도로 확인한다. 오프셋을 절대좌표로 그대로 쓰지 않는다. 변경 후 캡션과 주변 객체의 겹침을 확인한다.

## 적재와 하역 역할 구별

ID: l01-unload
분류: 업무 규칙
검색어: 로드 포트, 언로드, 상하차, 상차, 하차, 적재, 하역, load port, unload port, 겸용, 동시 체크, 하역 포트, 로드 언로드
출처: Lesson 01 · MGS 7.1.0a · 11:52–12:39 https://youtu.be/V6LayDRDOIw?t=712
검증: 영상·코드 대조 / 동일 개념
근거: src/entities/map/model/portSettings.ts#b_unload_port
도구: get_map_context(entity=ports)
관련: l01-standby

영상 | 강의에서 Load와 Unload는 함께 선택할 수 있다. 아래쪽 장비의 역할은 하역만이므로 Load를 해제하고 Unload만 남긴다. 실습에서 자동 생성한 ID를 그대로 쓰기도 한다.

현행 | b_load_port와 b_unload_port 설정을 각각 확인한다. 실제 공정 역할은 현장 확인이 필요하다. 편집 도구의 일반 포트 값에 이 플래그를 임의로 넣지 않는다.

## 가려진 캡션 배치 조정

ID: l01-caption
분류: 문제 해결
검색어: 캡션 위치, 글자 방향, 포트 글자, 텍스트 방향, 캡션 방향, 글자 겹, 텍스트 겹, 가려, 글씨 위치, text alignment, text direction, 글자가 겹, 글씨 겹
출처: Lesson 01 · MGS 7.1.0a · 12:39–13:35 https://youtu.be/V6LayDRDOIw?t=759
검증: 영상·코드 대조 / 방식 변경
근거: src/entities/map/lib/createMapLabels.ts#namePosition
도구: get_map_context(entity=ports)
관련: l01-port-id, l01-port-shape

영상 | 포트를 아래로 이동한 후 캡션이 다른 요소에 가려지면 글자 배치를 아래로 바꾼다. 오른쪽 장비에서는 방향과 X 오프셋, 폭과 높이를 조정한다. 조정 후 겹침 여부를 확인한다.

현행 | 표시 위치·간격·회전은 namePosition, nameDistance, nameDirection으로 처리한다. 레이어 표시와 문구 자체도 확인한다. 위치 조정은 화면에서 검토한다.
