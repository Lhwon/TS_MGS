/**
 * 파일명: registerFacilityCommands.ts
 * 설명: 설비 리본 명령과 호출 조건 등록
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import { Vector2, Vector3 } from 'three'
import { workPlane } from '@/entities/facility/lib/buildingSketch.ts'
import {
  saveSolid,
  arraySolid,
  solidDefaults,
} from '@/features/facility-editor/model/buildingEdit.ts'
import { nextTick, type Ref } from 'vue'
import {
  facilityLight,
  MAX_FLOOR_POINTS,
  maxLightTemperature,
  minLightTemperature,
  parseFacilityLightAngles,
  resolveFacilityInstance,
  wallMountFrame,
  type FacilityAsset,
  type FacilityInstance,
  type FacilityDocument,
  type FloorPoint,
} from '@bem/map3d'
import {
  defineAppCommand,
  registerAppCommands,
  type AppCommand,
} from '@/shared/lib/input/commands.ts'
import {
  facilityMenus as menus,
  type FacilityMenu,
} from '@/features/facility-editor/model/facilityMenu.ts'
import { updateCatalogLight } from '@/features/facility-editor/model/catalogLighting.ts'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import {
  transformSnapSteps,
  type TransformSnapStep,
} from '@/widgets/facility-studio/lib/transformSnap.ts'

interface FacilityCommandContext {
  studio: ReturnType<typeof useFacilityEditor>
  map: ReturnType<typeof useEditor>
  scene: Readonly<Ref<unknown>>
  quickActions: Readonly<
    Ref<readonly { id: string; label: string; disabled: boolean; run: () => unknown }[]>
  >
  error: Ref<string>
  sitePreview: Ref<boolean>
  hasSceneContent: Readonly<Ref<boolean>>
  menu: Ref<FacilityMenu>
  workspace: Ref<'equipment' | 'building'>
  buildingView: Ref<'structure' | 'wall' | 'ceiling'>
  mountKind: Ref<'surface' | 'door' | 'window'>
  snapStep: Ref<TransformSnapStep>
  catalogAssets: Readonly<Ref<FacilityAsset[]>>
  showBuildingInEquipment: Ref<boolean>
  showCeilingInStructure: Ref<boolean>
  wallTargets: Readonly<Ref<readonly { instance: FacilityInstance; asset: FacilityAsset }[]>>
  ceilingTargets: Readonly<Ref<readonly { instance: FacilityInstance; asset: FacilityAsset }[]>>
  buildingLocked: Readonly<Ref<boolean>>
  wallSize: { thickness: number; height: number }
  ceilingHeight: Ref<number>
  floorId: Ref<string>
  reference: Ref<FacilityDocument['mapRef']>
  pose: { size: { x: number; y: number; z: number } }
  hasLinkedOpening: () => boolean
  switchBuildingView: (view: 'structure' | 'wall' | 'ceiling') => void
  switchWorkspace: (mode: 'equipment' | 'building') => void
  openWall: (id: string) => void
  openCeiling: (id: string) => void
  getWallMount: (
    asset: FacilityAsset,
    frame: NonNullable<ReturnType<typeof wallMountFrame>>,
    point: FloorPoint,
    rear: boolean,
    free: boolean,
    commit: boolean,
  ) => unknown
  placeMountedAsset: (asset: FacilityAsset, point: FloorPoint, free: boolean) => void
  applyPose: () => void
  selectInstances: (ids: string[], operation: 'replace') => void
  openCatalog: (category?: FacilityAsset['catalogCategory']) => Promise<void>
  chooseCatalogModel: (asset: FacilityAsset) => void
  placeAtPort: (id: string) => void
  openGlbImport: () => void
  openDesigner: () => void
  placeCenter: () => void
  toggleSitePreview: () => void
  placeWallBetweenPoints: (start: FloorPoint, end: FloorPoint) => void
  placeCeilingBetweenPoints: (start: FloorPoint, end: FloorPoint) => void
  applyFloorBoundary: (points: FloorPoint[]) => void
  openScene: ReturnType<typeof useFacilityEditor>['open']
  saveScene: () => ReturnType<ReturnType<typeof useFacilityEditor>['save']>
  exportScene: () => ReturnType<ReturnType<typeof useFacilityEditor>['exportRuntime']>
  focusSelection: () => void
}

/** 활성 설비 작업 공간의 사용자 실행 기능을 에이전트 명령에 등록 */
export const registerFacilityCommands = ({
  studio,
  map,
  scene,
  quickActions,
  error,
  sitePreview,
  hasSceneContent,
  menu,
  workspace,
  buildingView,
  mountKind,
  snapStep,
  catalogAssets,
  showBuildingInEquipment,
  showCeilingInStructure,
  wallTargets,
  ceilingTargets,
  buildingLocked,
  wallSize,
  ceilingHeight,
  floorId,
  reference,
  pose,
  hasLinkedOpening,
  switchBuildingView,
  switchWorkspace,
  openWall,
  openCeiling,
  getWallMount,
  placeMountedAsset,
  applyPose,
  selectInstances,
  openCatalog,
  chooseCatalogModel,
  placeAtPort,
  openGlbImport,
  openDesigner,
  placeCenter,
  toggleSitePreview,
  placeWallBetweenPoints,
  placeCeilingBetweenPoints,
  applyFloorBoundary,
  openScene,
  saveScene,
  exportScene,
  focusSelection,
}: FacilityCommandContext) => {
  /** 설비 배치 중 명령으로 만든 구조물이 윤곽선으로만 남지 않도록 결과 표시 */
  const revealStructure = () => {
    if (workspace.value === 'equipment') showBuildingInEquipment.value = true
  }
  /** 기존 화면 실행 함수가 표시한 실패를 도구 호출자에게도 전달 */
  const runWorkspaceAction = async (action: () => unknown) => {
    error.value = ''
    const result = await action()
    if (error.value) throw new Error(error.value)
    return result
  }
  /** 기존 파일 함수의 결과로 실제 저장과 사용자 취소 및 다운로드 대기 구분 */
  const runSceneFileAction = async (action: () => ReturnType<typeof studio.save>) => {
    const result = await action()
    if (result.status === 'error') throw new Error(result.message)
    return {
      commandStatus: result.status === 'download_requested' ? 'awaiting_user' : result.status,
      message: result.message,
    }
  }
  /** 기존 리본과 속성 패널 및 건물 작성 함수의 공통 실행 계약 등록 */
  return registerAppCommands(() => {
    const ready = !studio.busy && !sitePreview.value
    const editable = ready && !map.readOnly
    const number = { type: 'number', minimum: -1e9, maximum: 1e9 } as const
    const positive = { type: 'number', minimum: 1, maximum: 1e9 } as const
    const heightMm = { ...positive, unit: 'mm', description: '높이' } as const
    const pointNames = ['x1', 'y1', 'x2', 'y2'] as const
    const points = { x1: number, y1: number, x2: number, y2: number }

    const commands: AppCommand[] = quickActions.value.map((action) => ({
      id: action.id,
      label: action.label,
      category: '3D/ViewTools',
      description: '현재 리본과 빠른 실행의 동일 기능 실행',
      effect:
        action.id === 'scene.measure-tool'
          ? 'interactive'
          : action.id === 'scene.scene-undo' || action.id === 'scene.scene-redo'
            ? 'edit'
            : 'view',
      available: !studio.busy && !action.disabled,
      run: () => action.run(),
    }))

    commands.push(
      {
        id: 'scene.project-open',
        label: '설계 프로젝트 열기',
        category: 'File',
        description: '기존 파일 선택과 미저장 변경 확인을 유지하며 실제 파일 로딩 결과 반환',
        effect: 'dialog',
        available: ready,
        run: () => runSceneFileAction(openScene),
      },
      {
        id: 'scene.project-save',
        label: '설계 프로젝트 저장',
        category: 'File',
        description:
          '기존 현재 고객사 경로에 삼차원 설계 저장. 데스크톱 저장 응답으로만 완료 판정하며 다운로드 요청은 저장 완료가 아님',
        effect: 'dialog',
        available: ready && (hasSceneContent.value || studio.dirty),
        run: () => runSceneFileAction(saveScene),
      },
      {
        id: 'scene.export',
        label: '삼차원 운영 데이터 추출',
        category: 'File',
        description: '기존 운영 데이터 추출과 파일 선택 및 리소스 저장 방식 유지',
        effect: 'dialog',
        available: ready && hasSceneContent.value,
        run: () => runSceneFileAction(exportScene),
      },
      defineAppCommand({
        id: 'scene.menu',
        label: '3D 작업 메뉴 선택',
        category: '3D/Workspace',
        description: '기존 리본 메뉴 전환이며 문서 편집 완료가 아님',
        effect: 'view',
        parameters: {
          menu: {
            type: 'string',
            enum: menus,
          },
        },
        required: ['menu'],
        run: ({ menu: value }) => {
          menu.value = value
        },
      }),
      defineAppCommand({
        id: 'scene.workspace',
        label: '설비 배치 및 건물 편집 전환',
        category: '3D/Workspace',
        description: '기존 작업 모드 전환 실행',
        effect: 'view',
        parameters: {
          mode: {
            type: 'string',
            enum: ['equipment', 'building'],
          },
        },
        required: ['mode'],
        run: ({ mode }) => switchWorkspace(mode),
      }),
      defineAppCommand({
        id: 'scene.snap',
        label: '스냅 간격 설정',
        category: '3D/Workspace',
        description: '기존 스냅 간격 선택과 동일한 밀리미터 값 적용',
        effect: 'view',
        parameters: {
          step: {
            type: 'number',
            enum: transformSnapSteps,
          },
        },
        required: ['step'],
        run: ({ step }) => {
          snapStep.value = step
        },
      }),
      defineAppCommand({
        id: 'scene.select',
        label: '3D 배치 객체 선택',
        category: '3D/Selection',
        description: '조회한 실제 배치 식별자로 선택 상태 동기화',
        effect: 'view',
        parameters: {
          ids: {
            type: 'array',
            items: {
              type: 'string',
            },
            maxItems: 200,
          },
        },
        required: ['ids'],
        run: ({ ids }) => {
          const selected = ids

          if (selected.some((id) => !studio.document.instances.some((item) => item.id === id)))
            throw new Error('선택할 배치 객체를 찾을 수 없습니다.')

          selectInstances(selected, 'replace')

          return { selectedIds: [...studio.selectedIds] }
        },
      }),
      {
        id: 'scene.focus-selection',
        label: '선택 객체 보기',
        category: '3D/ViewTools',
        description: '기존 선택 객체 카메라 맞춤 실행',
        effect: 'view',
        available: !!scene.value && !!studio.selectedIds.length && !sitePreview.value,
        run: focusSelection,
      },
      defineAppCommand({
        id: 'scene.catalog-models',
        label: '모델 카탈로그 검색',
        category: '3D/Facility',
        description:
          '기존 카탈로그를 조회하며 GLB 바이너리 없이 식별자 이름 크기 및 조명 설정 반환',
        effect: 'view',
        available: ready,
        parameters: {
          query: {
            type: 'string',
          },
          offset: {
            type: 'number',
            minimum: 0,
          },
          limit: {
            type: 'number',
            minimum: 1,
            maximum: 50,
          },
        },
        run: async ({ query = '', offset = 0, limit = 20 }) => {
          await runWorkspaceAction(openCatalog)

          const rows = catalogAssets.value.filter((asset) =>
            `${asset.id} ${asset.name}`.toLowerCase().includes(String(query).toLowerCase()),
          )
          const start = Math.trunc(offset)
          const count = Math.trunc(limit)

          return {
            total: rows.length,
            rows: rows.slice(start, start + count).map((asset) => ({
              id: asset.id,
              name: asset.name,
              kind: asset.kind,
              catalogCategory: asset.catalogCategory,
              light: facilityLight(asset),
              size: asset.glb?.size,
              parts: asset.parts.length,
            })),
            hasMore: start + count < rows.length,
          }
        },
      }),
      defineAppCommand({
        id: 'scene.model-select',
        resolves: ['scene.catalog'],
        label: '배치할 카탈로그 모델 선택',
        category: '3D/Facility',
        description:
          '조회한 모델 식별자로 기존 카탈로그 선택 실행. 이후 배치 좌표나 포트를 지정하여 실제 배치 필요',
        effect: 'view',
        available: editable,
        parameters: {
          assetId: {
            type: 'string',
          },
        },
        required: ['assetId'],
        run: async ({ assetId }) => {
          await runWorkspaceAction(openCatalog)

          const asset = catalogAssets.value.find((item) => item.id === assetId)

          if (!asset) throw new Error('선택할 카탈로그 모델을 찾을 수 없습니다.')

          await runWorkspaceAction(() => chooseCatalogModel(asset))

          return { assetId: asset.id }
        },
      }),
      defineAppCommand({
        id: 'scene.place-port',
        resolves: ['scene.catalog', 'scene.model-select'],
        label: '선택 모델을 포트에 배치',
        category: '3D/Facility',
        description: '기존 포트 배치 함수로 실제 객체 추가',
        effect: 'edit',
        available: editable && !!studio.asset,
        parameters: {
          portId: {
            type: 'string',
          },
        },
        required: ['portId'],
        run: ({ portId }) => runWorkspaceAction(() => placeAtPort(portId)),
      }),
      {
        id: 'scene.glb-import',
        label: 'GLB 파일 등록 화면',
        category: '3D/Facility',
        description: '기존 GLB 등록 화면 표시이며 사용자 파일 선택과 등록 확정 필요',
        effect: 'dialog',
        available: editable,
        run: openGlbImport,
      },
      defineAppCommand({
        id: 'scene.ceiling-display',
        label: '구조 배치의 천장 표시',
        category: '3D/Building',
        description:
          '구조 배치에서 천장과 부착 모델을 전체 표시하거나 윤곽으로 표시. 설계 데이터와 조명 발광 설정 유지',
        effect: 'view',
        available: ready && workspace.value === 'building' && buildingView.value === 'structure',
        parameters: {
          visible: {
            type: 'boolean',
          },
        },
        required: ['visible'],
        run: ({ visible }) => {
          showCeilingInStructure.value = visible
          return { visible }
        },
      }),
      defineAppCommand({
        id: 'scene.building-view',
        label: '건물 구조 및 벽 정면과 천장 배치도',
        category: '3D/Building',
        description: '기존 건물 편집 화면 전환 및 선택한 벽 또는 천장 지정',
        effect: 'view',
        available: ready,
        parameters: {
          view: {
            type: 'string',
            enum: ['structure', 'wall', 'ceiling'],
          },
          hostId: {
            type: 'string',
          },
        },
        required: ['view'],
        run: ({ view, hostId }) => {
          if (
            hostId &&
            !(
              view === 'wall' ? wallTargets.value : view === 'ceiling' ? ceilingTargets.value : []
            ).some(({ instance }) => instance.id === hostId)
          )
            throw new Error('표시할 벽이나 천장을 찾을 수 없습니다.')

          if (workspace.value !== 'building') switchWorkspace('building')

          switchBuildingView(view)

          if (hostId) {
            if (view === 'wall') openWall(hostId)
            else openCeiling(hostId)
          }
        },
      }),
      defineAppCommand({
        id: 'scene.mount',
        resolves: ['scene.catalog', 'scene.model-select'],
        label: '모델을 벽이나 천장에 밀착 배치',
        category: '3D/Building',
        description:
          '기존 부착 계산과 검증 및 배치 함수 사용. 벽 x는 중심 기준 가로 오프셋 y는 바닥 기준 모델 중심 높이. 천장 x y는 중심 기준 평면 좌표. 밀리미터 단위이며 kind door window는 벽 GLB 개구부 전용',
        effect: 'edit',
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        parameters: {
          assetId: {
            type: 'string',
          },
          hostId: {
            type: 'string',
          },
          x: number,
          y: number,
          kind: {
            type: 'string',
            enum: ['surface', 'door', 'window'],
          },
          rear: {
            type: 'boolean',
          },
          free: {
            type: 'boolean',
          },
        },
        required: ['assetId', 'hostId', 'x', 'y'],
        run: async ({ assetId, hostId, x, y, kind = 'surface', rear = false, free = false }) => {
          await runWorkspaceAction(openCatalog)

          const asset = catalogAssets.value.find((item) => item.id === assetId)

          if (!asset) throw new Error('부착할 카탈로그 모델을 찾을 수 없습니다.')

          const wall = wallTargets.value.find(({ instance }) => instance.id === hostId)
          const ceiling = ceilingTargets.value.find(({ instance }) => instance.id === hostId)

          if (!wall && !ceiling) throw new Error('부착 대상 벽이나 천장을 찾을 수 없습니다.')
          if (kind !== 'surface' && (!wall || !asset.glb))
            throw new Error('문과 창문 개구부는 벽과 GLB 모델이 필요합니다.')
          if (wall) {
            const frame = wallMountFrame(
              resolveFacilityInstance(wall.instance, map.document.ports),
              wall.asset,
            )

            if (!frame) throw new Error('이 벽의 부착 면을 확인하세요.')
            mountKind.value = kind

            if (!getWallMount(asset, frame, { x: x, y: y }, rear, free, true))
              throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
          } else {
            if (workspace.value !== 'building') switchWorkspace('building')

            switchBuildingView('ceiling')
            openCeiling(hostId)

            await nextTick()
            await runWorkspaceAction(() => placeMountedAsset(asset, { x: x, y: y }, free))
          }

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        id: 'scene.pose',
        label: '선택 객체 위치 회전 크기 및 연결 속성 적용',
        category: '3D/Inspector',
        description:
          '기존 속성 적용 함수 재사용이며 위치와 치수는 밀리미터 회전은 도 단위. 크기는 width depth height 중 필요한 축만 지정',
        effect: 'edit',
        available: editable && !!studio.selected,
        parameters: {
          name: {
            type: 'string',
          },
          x: number,
          y: number,
          z: number,
          rotation: number,
          width: positive,
          depth: positive,
          height: positive,
          portId: {
            type: 'string',
          },
          nodeId: {
            type: 'string',
          },
          cutawayRole: {
            type: 'string',
            enum: ['auto', 'wall', 'ceiling', 'independent'],
          },
          attachedTo: {
            type: 'string',
          },
        },
        run: async ({ width, depth, height, ...args }) => {
          await nextTick()

          if (
            hasLinkedOpening() &&
            (Object.keys(args).some((key) => key !== 'name') ||
              [width, depth, height].some((value) => value !== undefined))
          )
            throw new Error('벽에 부착된 문과 창문의 위치와 크기는 개구부 편집에서 변경하세요.')

          Object.assign(pose, args)

          if (width !== undefined) pose.size.x = width
          if (depth !== undefined) pose.size.y = depth
          if (height !== undefined) pose.size.z = height

          await runWorkspaceAction(applyPose)

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        id: 'scene.catalog',
        label: 'GLB 모델 카탈로그 열기',
        category: '3D/Facility',
        description: '기존 카탈로그 표시이며 모델 배치는 아직 수행하지 않음',
        effect: 'dialog',
        available: ready,
        parameters: {
          category: {
            type: 'string',
            enum: ['equipment', 'interior', 'lighting'],
          },
        },
        run: ({ category }) => openCatalog(category),
      }),
      {
        id: 'scene.designer',
        label: '새 모델 디자인',
        category: '3D/Facility',
        description:
          '기존 모델 디자인 창 열기. 모델 생성 완료가 아니며 치수나 부품 지정은 edit_equipment 도구 활용',
        effect: 'dialog',
        available: editable,
        run: () => openDesigner(),
      },
      {
        id: 'scene.duplicate',
        label: '선택 배치 복제',
        category: '3D/Facility',
        description: '기존 복제 함수와 실행 취소 이력 사용',
        effect: 'edit',
        available: editable && !!studio.selected,
        run: () => studio.duplicate(),
      },
      {
        id: 'scene.remove',
        label: '선택 배치 삭제',
        category: '3D/Facility',
        description: '기존 삭제 함수와 실행 취소 이력 사용',
        effect: 'edit',
        available: editable && !!studio.selected,
        run: () => studio.requestRemoval(),
      },
      {
        id: 'scene.place-center',
        resolves: ['scene.catalog', 'scene.model-select'],
        label: '선택 모델 중앙 배치',
        category: '3D/Facility',
        description: '기존 지도 중심 배치 함수 사용',
        effect: 'edit',
        available: editable && !!studio.asset,
        run: () => runWorkspaceAction(placeCenter),
      },
      defineAppCommand({
        id: 'scene.preview',
        label: '현장 미리보기 전환',
        category: '3D/ViewTools',
        description: '기존 현장 미리보기 전환 실행',
        effect: 'view',
        available: !!scene.value,
        parameters: {
          enabled: {
            type: 'boolean',
          },
        },
        required: ['enabled'],
        run: ({ enabled }) => {
          if (sitePreview.value !== enabled) toggleSitePreview()

          return { enabled: sitePreview.value }
        },
      }),
      /** 사용자 속성 편집과 같은 저장 및 실행 취소 경로를 사용하는 개별 조명 도구 구성 */
      defineAppCommand({
        id: 'scene.light-angles',
        label: '배치 조명 각도 설정',
        category: '3D/Lighting',
        description:
          '같은 모델의 다른 조명은 유지하면서 배치 식별자에 빛의 방향과 기울기 및 전체 배광각과 경계 부드러움 적용',
        effect: 'edit',
        available: editable,
        parameters: {
          instanceId: {
            type: 'string',
          },
          direction: {
            type: 'number',
            minimum: 0,
            maximum: 360,
          },
          tilt: {
            type: 'number',
            minimum: 0,
            maximum: 90,
          },
          beamAngle: {
            type: 'number',
            minimum: 1,
            maximum: 160,
          },
          penumbra: {
            type: 'number',
            minimum: 0,
            maximum: 1,
          },
        },
        required: ['instanceId'],
        run: ({ instanceId, ...angles }) => {
          const instance = studio.document.instances.find(({ id }) => id === instanceId)
          const asset = instance && studio.document.assets.find(({ id }) => id === instance.assetId)

          if (!instance || !asset || !facilityLight(asset))
            throw new Error('배치된 조명을 찾을 수 없습니다.')

          const light = { ...instance.light, ...parseFacilityLightAngles(angles) }
          studio.updateInstance(instance.id, { light })

          return { instanceId: instance.id, light }
        },
      }),
      defineAppCommand({
        id: 'scene.light-settings',
        label: '조명 색온도 및 유형 설정',
        category: '3D/Lighting',
        description:
          '조회한 조명 모델 식별자의 기존 조명 설정 적용 함수를 사용하며 Kelvin 단위 입력',
        effect: 'edit',
        available: editable,
        parameters: {
          assetId: {
            type: 'string',
          },
          temperature: {
            type: 'number',
            minimum: minLightTemperature,
            maximum: maxLightTemperature,
          },
          kind: {
            type: 'string',
            enum: ['spot', 'line'],
          },
        },
        required: ['assetId', 'temperature'],
        run: ({ assetId, temperature, kind }) => {
          const asset = studio.document.assets.find((item) => item.id === assetId)
          const current = asset && facilityLight(asset)
          if (!asset || !current) throw new Error('설정할 조명 모델을 찾을 수 없습니다.')
          const light = updateCatalogLight(
            studio,
            asset,
            { ...current, temperature, kind: kind ?? current.kind },
            reference.value,
          )
          return { assetId, light }
        },
      }),
      defineAppCommand({
        id: 'scene.solid-profile',
        label: '건물 단면 돌출 및 절삭',
        category: '3D/Building',
        description:
          'XY 수평면에 지도 좌표 [x,y,x,y,…]의 단순 폐합 윤곽을 지정. new는 새 입체, add는 합치기, cut은 지정 고도부터 아래로 절삭. 기존 입체 가공은 targetId 필요',
        effect: 'edit',
        available: editable && map.document.units === 'mm',
        parameters: {
          coordinates: { type: 'array', items: { ...number, unit: 'mm' }, maxItems: 512 },
          elevation: { ...number, unit: 'mm' },
          depth: { ...heightMm, maximum: 100000 },
          inset: { type: 'number', unit: 'mm', minimum: 0, maximum: 100000 },
          operation: { type: 'string', enum: ['new', 'add', 'cut'] },
          targetId: { type: 'string' },
          level: { type: 'string' },
          color: { type: 'string' },
        },
        required: ['coordinates', 'elevation', 'depth', 'operation'],
        run: async ({
          coordinates,
          elevation,
          depth,
          inset,
          operation,
          targetId,
          level,
          color,
        }) => {
          const target = studio.document.instances.find((item) => item.id === targetId)
          if (operation === 'new' ? targetId !== undefined : !target?.solid)
            throw new Error('가공 대상 입체의 식별자를 확인하세요.')
          if (coordinates.length < 6 || coordinates.length % 2)
            throw new Error('세 점 이상의 XY 쌍이 필요합니다.')
          const points: Vector2[] = []
          const origin = new Vector3(coordinates[0], coordinates[1], elevation)
          for (let i = 0; i < coordinates.length; i += 2)
            points.push(new Vector2(coordinates[i] - origin.x, coordinates[i + 1] - origin.y))
          if (points[0].equals(points[points.length - 1])) points.pop()
          const frame = workPlane(origin, new Vector3(0, 0, 1))
          const source = studio.document
          const { makeFeature } = await import('@/entities/facility/lib/buildingSolid.ts')
          const feature = makeFeature(frame, points, depth, inset ?? 0, operation === 'cut', target)
          const solid = target?.solid ?? {
            ...solidDefaults,
            level: level?.trim() ?? solidDefaults.level,
            color: color ?? solidDefaults.color,
            features: [],
          }
          const id = await saveSolid(
            studio,
            reference.value,
            { ...solid, features: [...solid.features, feature] },
            target?.position ?? origin,
            target,
            () =>
              studio.document === source &&
              !map.readOnly &&
              !sitePreview.value &&
              map.document.units === 'mm',
          )
          return { id, features: solid.features.length + 1 }
        },
      }),
      defineAppCommand({
        id: 'scene.solid-array',
        label: '건물 입체 배열',
        description: '선택 입체의 대상 ID와 간격 및 원본 포함 수량으로 반복 배치',
        category: '3D/Building',
        effect: 'edit',
        available:
          editable &&
          !studio.frozenSelection &&
          !!studio.selected?.solid &&
          map.document.units === 'mm',
        parameters: {
          id: { type: 'string' },
          x: { ...number, unit: 'mm' },
          y: { ...number, unit: 'mm' },
          z: { ...number, unit: 'mm' },
          count: { type: 'number', minimum: 2, maximum: 1000 },
        },
        required: ['id', 'x', 'y', 'z', 'count'],
        run: ({ id, x, y, z, count }) => {
          if (id !== studio.selectedId) throw new Error('배열 대상과 선택이 다릅니다.')
          arraySolid(studio, { x, y, z }, count)
          return { added: count - 1 }
        },
      }),
      defineAppCommand({
        id: 'scene.wall-create',
        label: '두 점으로 벽체 생성',
        category: '3D/Building',
        description: '기존 벽 그리기 확정 함수를 재사용. 모든 좌표와 높이 및 두께는 밀리미터',
        effect: 'edit',
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        parameters: {
          ...points,
          height: heightMm,
          thickness: { ...positive, unit: 'mm', description: '두께' },
        },
        required: [...pointNames, 'height', 'thickness'],
        run: ({ x1, y1, x2, y2, height, thickness }) => {
          wallSize.height = height
          wallSize.thickness = thickness
          placeWallBetweenPoints({ x: x1, y: y1 }, { x: x2, y: y2 })
          revealStructure()

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        id: 'scene.ceiling-create',
        label: '두 모서리로 천장 생성',
        category: '3D/Building',
        description: '기존 천장 그리기 확정 함수를 재사용하며 좌표와 높이는 밀리미터',
        effect: 'edit',
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        parameters: {
          ...points,
          height: heightMm,
        },
        required: [...pointNames, 'height'],
        run: ({ x1, y1, x2, y2, height }) => {
          ceilingHeight.value = height
          placeCeilingBetweenPoints({ x: x1, y: y1 }, { x: x2, y: y2 })
          revealStructure()

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        id: 'scene.floor-create',
        label: '꼭짓점으로 바닥 생성',
        category: '3D/Building',
        description:
          '기존 바닥 경계 적용 함수 재사용. points 배열은 밀리미터 좌표를 x y 순서로 반복하며 최소 세 꼭짓점 필요',
        effect: 'edit',
        available: editable && map.document.units === 'mm',
        parameters: {
          points: {
            type: 'array',
            items: number,
            maxItems: MAX_FLOOR_POINTS * 2,
          },
        },
        required: ['points'],
        run: ({ points: value }) => {
          const coordinates = value

          if (coordinates.length < 6 || coordinates.length % 2)
            throw new Error('바닥 꼭짓점의 좌표 쌍을 확인하세요.')

          applyFloorBoundary(
            Array.from({ length: coordinates.length / 2 }, (_, index) => ({
              x: coordinates[index * 2],
              y: coordinates[index * 2 + 1],
            })),
          )

          return { floorId: floorId.value }
        },
      }),
    )

    return commands
  })
}
