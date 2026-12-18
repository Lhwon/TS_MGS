<!--
파일명: workspace-commands.md
설명: 작업 화면 개편 전후 명령 위치 대조
작성자: 이희원
작성일자: 2026-12-12
-->

# TS_MGS 작업 명령 위치 대조

왼쪽 위 MGS 메뉴에서 현재 작업 화면의 전체 명령을 찾을 수 있다. 아래 표는 기존 리본 정의 순서대로 정리했다. 권한, 선택 대상, 편집 모드, 실행 환경에 따른 표시 및 활성화 조건은 기존 명령을 따른다.

| 기존 영역                                                                                                     | 현재 위치                                                                       |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 지도 빠른 실행                                                                                                | 캔버스 하단의 선택, 노드, 경로, 포트, 도형, 영역, 실행 취소 및 다시 실행        |
| 화면 조작                                                                                                     | 캔버스 상단의 레이어, 격자, 회전, 확대·축소와 맞춤. 이동과 거리 측정은 하단     |
| Render VHL, Set Real ID, Path Plan Test, Show Layout, Use Crosshair, Capture, 포트 진입 설정, AES 데이터 생성 | 하단 도구의 추가 도구 메뉴                                                      |
| Map Copy                                                                                                      | 추가 도구 메뉴. mm 지도에서 사용                                                |
| Verify Node, Verify Path, Verify Port                                                                         | Problems와 추가 도구 메뉴                                                       |
| Verify Block Data, Verify Blocking Data, Verify Around Data                                                   | Problems                                                                        |
| Selected Node Edit, Selected Path Edit, Selected Port Edit, Clear                                             | Selection                                                                       |
| Summary                                                                                                       | 왼쪽 Explorer와 프로젝트 정보, 검색, Bay 필터 및 Overview                       |
| 개별 객체 속성                                                                                                | 오른쪽 Inspector 및 상세 편집창                                                 |
| 3D 지도 파일 작업                                                                                             | 3D 메뉴 File의 새 지도, 열기, 저장, 다른 위치 저장, 프로젝트 선택               |
| 3D 작업 전환과 빠른 실행                                                                                      | 캔버스 상단의 설비 배치와 건물 편집, 하단의 선택, 이력, 포커스, 맞춤, 표시 제어 |
| 편집 단축키 안내                                                                                              | 헤더 도움말 또는 ?                                                              |

이전 문서에서 미이관으로 분류했던 15개 명령은 현재 `useMapRibbonCommands.ts`에 진입점이 있다. 명령 등록과 원본 동작 검증은 별도로 관리한다. 작업 중이거나 읽기 전용인 경우 일부 명령이 제한된다. 3D 도구는 현재 작업과 선택 대상에 따라 표시되며 같은 명령이 여러 그룹에 포함될 수 있다.

## 원본 MGS 대조 기준

2026-12-15에 `bmt/mgs/MGS/MainWindow.xaml`과 `src/features/map-editor/config/ribbon.ts`를 비교했다. 이름이 있는 SimpleButton 178개 중 자기 자신이나 상위 요소에 Hidden 또는 Collapsed가 명시된 40개를 제외하면 138개다. 이 중 103개는 리본 ID가 같다. 나머지 35개에는 테마, 빠른 실행, 검색, 선택 편집, 하단 검증과 포커스용 버튼이 포함된다. 실행 중 권한이나 상태에 따라 달라지는 가시성과 실제 처리 결과는 이 집계로 판정할 수 없다.

| 작업           | 원본 근거                                                  | TS_MGS 검증 기준                                                                                           |
| -------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 노드 연속 작도 | MainWindow.xaml, 02_Internal/g_mouse.cs                    | 직각과 직선·곡선 자동 판별은 기본 활성. 자동 곡선을 꺼도 선택한 노드와 직선 연결 유지                      |
| 노드 추가      | MainWindow_sub.xaml.cs, 10_MGS/Wnd/g_add_node_form.xaml.cs | 우클릭 후 A. X·Y 축 지정, F 상대 좌표, D 방향 전환, S 직선, Enter 또는 숫자 입력 중 Space로 적용           |
| 연결 방향      | MainWindow_sub.xaml.cs의 mi_conn_node_click                | 새로 지정한 노드에서 기존 선택 노드로 연결. 경로 도구와 우클릭 메뉴에서 같은 방향 유지                     |
| 겹친 노드      | 02_Internal/g_mouse.cs                                     | 우클릭한 노드 주변 화면 20픽셀의 일반 노드 목록에서 대상 선택. 같은 좌표의 신규 노드 생성 방지는 별도 설정 |
| 맞추고 연결    | MainWindow_sub.xaml.cs의 Fit and Connect                   | 포인터 보정과 확정 좌표 구분, 연결된 포트 상대 위치 유지, 한 번에 실행 취소                                |

기존 MGS 실행 파일과 동일 작업을 교차 실행한 결과는 아직 없다. 가상 노드와 세부 주행 타입을 포함한 노드 추가 창 전체, 포트 그룹, 프로젝트 파일과 부가 데이터는 추가 대조 대상이다.

## 2D 리본 명령 105개 위치 · 고유 ID 105개

| 기존 분류                       | 명령 ID                      | 기능                                           | 현재 위치                                |
| ------------------------------- | ---------------------------- | ---------------------------------------------- | ---------------------------------------- |
| File                            | BT_open_file                 | Map Open                                       | 메뉴 › File · 헤더                       |
| File                            | BT_save_file                 | Map Save                                       | 메뉴 › File · 헤더                       |
| File                            | BT_show_report               | Map Report                                     | 메뉴 › File                              |
| File                            | BT_select_project            | Project Select                                 | 메뉴 › File                              |
| File                            | BT_load_layout               | Layout Load                                    | 메뉴 › File                              |
| File                            | BT_init_project              | Clear All Data                                 | 메뉴 › File                              |
| File                            | BT_save_jmapx                | Save Only Map                                  | 메뉴 › File                              |
| File                            | BT_apply_xlsx                | Apply Teaching                                 | 메뉴 › File                              |
| File                            | BT_open_project_folder       | Project Folder Open                            | 메뉴 › File                              |
| File                            | TS_save_as                   | Save As                                        | 메뉴 › File                              |
| View › Node                     | TBT_show_real_id             | Real ID                                        | 메뉴 › View · 캔버스 레이어              |
| View › Node                     | TBT_show_node_id             | Node ID                                        | 메뉴 › View · 캔버스 레이어              |
| View › Node                     | TBT_show_unique_id           | Unique ID                                      | 메뉴 › View · 캔버스 레이어              |
| View › Node                     | TBT_show_virtual_node        | Virtual                                        | 메뉴 › View · 캔버스 레이어              |
| View › Node                     | TBT_show_position            | Position                                       | 메뉴 › View · 캔버스 레이어              |
| View › Node                     | TBT_show_property            | Property                                       | 메뉴 › View · 캔버스 레이어              |
| View › Node Setting             | TBT_show_no_send_goal        | No Send Goal                                   | 메뉴 › View · 캔버스 레이어              |
| View › Node Setting             | TBT_show_no_send_goal_loaded | No Send Goal (Loaded)                          | 메뉴 › View · 캔버스 레이어              |
| View › Node Setting             | TBT_show_address_type        | Address Type                                   | 메뉴 › View · 캔버스 레이어              |
| View › Node Setting             | TBT_show_dont_remove_cmd     | Don`t Remove CMD                               | 메뉴 › View · 캔버스 레이어              |
| View › Direction / Distance     | TBT_show_direction           | Path                                           | 메뉴 › View · 캔버스 레이어              |
| View › Direction / Distance     | TBT_show_node_dir            | Node                                           | 메뉴 › View · 캔버스 레이어              |
| View › Direction / Distance     | TBT_show_vhl_dir             | Vehicle Dir.                                   | 메뉴 › View · 캔버스 레이어              |
| View › Direction / Distance     | TBT_show_distance            | Distance                                       | 메뉴 › View · 캔버스 레이어              |
| View › Curve                    | TBT_show_curve_type          | Type                                           | 메뉴 › View · 캔버스 레이어              |
| View › Curve                    | TBT_show_radius              | Radius                                         | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_vhl_speed           | Speed                                          | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_reverse             | Reverse                                        | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_manual_deg          | Manual Degree                                  | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_ods_field           | ODS Field                                      | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_path_weight         | Weight                                         | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_spinturnable        | Spinturnable                                   | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_guidance_type       | Guidance Type                                  | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_control_weight      | Control Weight                                 | 메뉴 › View · 캔버스 레이어              |
| View › Path Basic Setting       | TBT_show_meandev_ignore      | Meandev Ignore                                 | 메뉴 › View · 캔버스 레이어              |
| View › Port Name                | TBT_show_port_name           | Name                                           | 메뉴 › View · 캔버스 레이어              |
| View › Port Name                | TBT_show_port_id             | ID                                             | 메뉴 › View · 캔버스 레이어              |
| View › Port Name                | TBT_show_report_id           | Report ID                                      | 메뉴 › View · 캔버스 레이어              |
| View › Port Setting             | TBT_show_lu_shift            | LU Shift                                       | 메뉴 › View · 캔버스 레이어              |
| View › Port Setting             | TBT_show_handshaking         | PIO Type                                       | 메뉴 › View · 캔버스 레이어              |
| View › Port Setting             | TBT_show_lu_direction        | LU Dir.                                        | 메뉴 › View · 캔버스 레이어              |
| View › Port Setting             | TBT_show_lu_height           | LU Height                                      | 메뉴 › View · 캔버스 레이어              |
| View › ETC.                     | TBT_show_port_idx            | Port Index                                     | 메뉴 › View · 캔버스 레이어              |
| View › ETC.                     | TBT_show_font_style          | Node Highlight                                 | 메뉴 › View · 캔버스 레이어              |
| View › ETC.                     | TBT_show_port_caption        | Caption                                        | 메뉴 › View · 캔버스 레이어              |
| Drawing                         | BT_right_angle               | [A] Right Angle Auto Change                    | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_x_magnet                  | [X] X Magnet                                   | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_y_magnet                  | [Y] Y Magnet                                   | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_auto_straight_curve       | Straight / Curve Auto Select                   | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_force_curve               | [F] Push : Force Curve Else : according option | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_curve_reverse             | [R] Curve Reverse                              | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_dynamic_radius            | Dynamic Radius                                 | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_select_pre_node           | Previous Node Auto Selection                   | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | TS_pick_overlaps             | 겹친 노드 선택 목록                            | 메뉴 › Drawing · 연결 설정               |
| Drawing                         | BT_check_overlab             | Check Node Overlap                             | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_setting_curve             | Curve Setting                                  | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | BT_setting_draw              | Driving Type Draw Style                        | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | TBT_force_delete_cv_start    | Curve Start Node Force Delete                  | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | TBT_auto_reverse_orthogonal  | Auto Reverse Orthogonal                        | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | TBT_check_auto_conn          | Check Auto Connect when deleting               | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Drawing                         | TBT_stop_rendering           | Stop Rendering for Delete Nodes                | 메뉴 › Drawing · 추가 도구 › 그리기 설정 |
| Data › Bay                      | BT_area                      | Bay and Zone                                   | 메뉴 › Data · 하단 영역                  |
| Data › Bay                      | BT_bay_offset                | Bay Offset                                     | 메뉴 › Data                              |
| Data › ACS Operation Data       | BT_pre_occupation_setting    | Pre Occupation                                 | 메뉴 › Data                              |
| Data › ACS Operation Data       | BT_make_command_list         | Make Command                                   | 메뉴 › Data                              |
| Data › Schedule Command Setting | BT_scmd_item_setting         | SCMD Item                                      | 메뉴 › Data                              |
| Data › Schedule Command Setting | BT_schedule_list_setting     | SCMD Group                                     | 메뉴 › Data                              |
| Data › ACS Advanced Function    | BT_vhl_limited_area          | Vehicle Limited Area                           | 메뉴 › Data                              |
| Data › ACS Advanced Function    | BT_path_distance             | Path Distance                                  | 메뉴 › Data                              |
| Data › ACS Advanced Function    | BT_limit_ports               | Limit Ports                                    | 메뉴 › Data                              |
| Data › ACS Advanced Function    | BT_control_map_data          | Map Data Control                               | 메뉴 › Data                              |
| Data › Map Data                 | BT_node_ban_setting          | Node Ban Setting                               | 메뉴 › Data                              |
| Data › Map Data                 | BT_search_illegal_node       | Check Illegal Node                             | 메뉴 › Data                              |
| Data › Map Data                 | BT_illegal_port              | Check Illegal Port                             | 메뉴 › Data                              |
| Vehicle › Contour               | BT_agv_type                  | AGV Type Setting                               | 메뉴 › Vehicle                           |
| Vehicle › Contour               | BT_carrier_setting           | Carrier Setting                                | 메뉴 › Vehicle                           |
| Vehicle › Contour               | BT_contour_setting           | Contour Setting                                | 메뉴 › Vehicle                           |
| Vehicle › Control Solution™     | BT_ods_setting               | ODS Setting                                    | 메뉴 › Vehicle                           |
| Shape                           | TBT_shape_line               | Line                                           | 메뉴 › Shape · 하단 도형                 |
| Shape                           | TBT_shape_rectangle          | Rectangle                                      | 메뉴 › Shape · 하단 도형                 |
| Shape                           | TBT_shape_round_rectangle    | Round Rect                                     | 메뉴 › Shape · 하단 도형                 |
| Shape                           | TBT_shape_circle             | Circle                                         | 메뉴 › Shape · 하단 도형                 |
| Shape                           | TBT_shape_ellipse            | Ellipse                                        | 메뉴 › Shape · 하단 도형                 |
| Shape                           | TBT_shape_text               | Text                                           | 메뉴 › Shape · 하단 도형                 |
| GRID                            | TBT_show_grid                | Show GRID                                      | 메뉴 › GRID · 캔버스 격자                |
| GRID                            | BT_setting_grid              | Setting Grid                                   | 메뉴 › GRID · 캔버스 격자                |
| GRID                            | BT_make_grid                 | Make Grid                                      | 메뉴 › GRID · 캔버스 격자                |
| GRID                            | BT_set_port_color            | Set Port Color                                 | 메뉴 › GRID · 캔버스 격자                |
| Expert / Developer              | BT_apply_db_data             | Apply DB Data                                  | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_manual_deg          | Clear Manual Deg                               | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_correct_deg         | Clear Correct Deg                              | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_reverse_reverse           | Reverse Reverse                                | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_create_uid                | Create UID                                     | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_property            | Clear property                                 | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_path_index          | Clear path index                               | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_set_real_id_in_area       | Set Real ID In Area                            | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_make_lot_dist             | Make LOT Closer                                | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_capture_minimap           | Mini-Map Capture                               | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_check_closer_node         | Check Closer Node                              | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_show_ic_jc                | Show IC / JC                                   | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_show_except_po_node       | Show Except Occupation                         | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_verify_aes_data_quick     | Verify AES Data                                | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_address_type        | Clear Address Type                             | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_clear_no_send_goal_loaded | Clear No Send Goal (Loaded)                    | 메뉴 › Expert / Developer                |
| Expert / Developer              | BT_make_dpp_test             | Make DPP                                       | 메뉴 › Expert / Developer                |

## 3D 리본 명령 42개 위치 · 고유 ID 39개

| 기존 분류                      | 명령 ID                       | 기능                   | 현재 위치                            |
| ------------------------------ | ----------------------------- | ---------------------- | ------------------------------------ |
| File › 설계 프로젝트 파일 작업 | scene.project-open            | 설계 프로젝트 열기     | 메뉴 › File · 왼쪽 File 도구         |
| File › 설계 프로젝트 파일 작업 | scene.project-open-folder     | 3D 폴더 열기           | 메뉴 › File · 왼쪽 File 도구         |
| File › 설계 프로젝트 파일 작업 | scene.project-save            | 설계 프로젝트 저장     | 메뉴 › File · 왼쪽 File 도구 · 헤더  |
| File › 설계 프로젝트 파일 작업 | scene.export                  | 3D 데이터 추출         | 메뉴 › File · 왼쪽 File 도구         |
| View                           | scene.scene-fit               | 전체 보기              | 3D 작업 영역 우측 상단               |
| View                           | scene.scene-top               | 위에서 보기            | 3D 작업 영역 우측 상단               |
| View                           | scene.facility-grid-toggle    | 격자 표시              | 3D 작업 영역 우측 상단               |
| View                           | scene.preview                 | 현장 미리보기          | 메뉴 › View                          |
| Facility                       | scene.catalog                 | GLB 모델 카탈로그      | 메뉴 › Facility · 왼쪽 Facility 도구 |
| Facility                       | scene.designer                | 새 모델 디자인         | 메뉴 › Facility · 왼쪽 Facility 도구 |
| Facility                       | scene.model-edit              | 선택 모델 편집         | 메뉴 › Facility · 왼쪽 Facility 도구 |
| Facility                       | scene.place-center            | 맵 중앙에 배치         | 설비 배치 화면 우클릭                |
| Facility                       | scene.workspace.equipment     | 설비 배치              | 메뉴 › Facility · 왼쪽 Facility 도구 |
| Building                       | scene.model-pick              | 요소 선택              | 메뉴 › Building › 스케치             |
| Building                       | scene.model-line              | 선                     | 메뉴 › Building › 스케치             |
| Building                       | scene.model-rectangle         | 사각형                 | 메뉴 › Building › 스케치             |
| Building                       | scene.model-circle            | 원                     | 메뉴 › Building › 스케치             |
| Building                       | scene.model-polygon           | 다각형                 | 메뉴 › Building › 스케치             |
| Building                       | scene.model-arc               | 호                     | 메뉴 › Building › 스케치             |
| Building                       | scene.model-pull              | 밀기/당기기            | 메뉴 › Building › 가공               |
| Building                       | scene.model-offset            | 옵셋                   | 메뉴 › Building › 가공               |
| Building                       | scene.model-move              | 이동                   | 메뉴 › Building › 변환               |
| Building                       | scene.model-rotate            | 회전                   | 메뉴 › Building › 변환               |
| Building                       | scene.model-array             | 배열                   | 메뉴 › Building › 변환               |
| Building                       | scene.catalog                 | 건축 요소 라이브러리   | 메뉴 › Building                      |
| Building                       | scene.interior-layout         | 도면 불러오기          | 메뉴 › Building                      |
| Building                       | scene.interior-wall           | 벽체                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.floor-rectangle         | 바닥                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.place-ceiling           | 천장                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.floor-marking           | 도형                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.interior-opening        | 개구부                 | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.interior-door           | 문                     | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.interior-window         | 창문                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.wall-mount-tool         | 모델 부착              | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.building-view.structure | 3D                     | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.building-view.wall      | 입면                   | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.building-view.ceiling   | 천장도                 | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.ceiling-display         | 천장 표시              | 왼쪽 건축 요소 · 편집 시점           |
| Building                       | scene.workspace.building      | 건물 편집              | 왼쪽 작업 공간 전환                  |
| Building                       | scene.solid-profile           | 건물 단면 돌출 및 절삭 | 공통 명령 · AI 에이전트              |
| Building                       | scene.solid-array             | 건물 입체 배열         | 공통 명령 · AI 에이전트              |
| Lighting                       | scene.catalog                 | 조명 모델 선택         | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-place             | 단일                   | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-line              | 직선 등간격 배치       | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-grid              | 영역 및 천장 배치      | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-path              | 경로 등간격 배치       | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-aim               | 선택 조명 방향 지정    | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.light-edit              | 조명 편집              | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Lighting                       | scene.preview                 | 조명 미리보기          | 메뉴 › Lighting · 왼쪽 Lighting 도구 |
| Tools                          | scene.tool-select             | 선택                   | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.scene-undo              | 실행 취소              | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.scene-redo              | 다시 실행              | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.measure-tool            | 치수 확인              | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.focus-selection         | 선택 보기              | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.duplicate               | 복제                   | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Tools                          | scene.remove                  | 배치 삭제              | 메뉴 › Tools · 왼쪽 Tools 도구       |
| Help › 튜토리얼                | scene.tutorial                | 튜토리얼               | 메뉴 › Help · 왼쪽 Help 도구         |
