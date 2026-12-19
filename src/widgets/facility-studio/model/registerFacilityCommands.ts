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
import { type FacilityMenu } from '@/features/facility-editor/model/facilityMenu.ts'
import { updateCatalogLight } from '@/features/facility-editor/model/catalogLighting.ts'
import type { useFacilityEditor } from '@/features/facility-editor/model/studio.ts'
import type { useEditor } from '@/features/map-editor/model/editor.ts'
import { type TransformSnapStep } from '@/widgets/facility-studio/lib/transformSnap.ts'

import { sceneContracts, quickContract } from './sceneContracts.ts'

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

    const commands: AppCommand[] = quickActions.value.map((action) => ({
      ...quickContract(action),
      available: !studio.busy && !action.disabled,
      run: () => action.run(),
    }))

    commands.push(
      { ...sceneContracts.projectOpen, available: ready, run: () => runSceneFileAction(openScene) },
      {
        ...sceneContracts.projectSave,
        available: ready && (hasSceneContent.value || studio.dirty),
        run: () => runSceneFileAction(saveScene),
      },
      {
        ...sceneContracts.export,
        available: ready && hasSceneContent.value,
        run: () => runSceneFileAction(exportScene),
      },
      defineAppCommand({
        ...sceneContracts.menu,
        run: ({ menu: value }) => {
          menu.value = value
        },
      }),
      defineAppCommand({ ...sceneContracts.workspace, run: ({ mode }) => switchWorkspace(mode) }),
      defineAppCommand({
        ...sceneContracts.snap,
        run: ({ step }) => {
          snapStep.value = step
        },
      }),
      defineAppCommand({
        ...sceneContracts.select,
        run: ({ ids }) => {
          const selected = ids

          if (selected.some((id) => !studio.document.instances.some((item) => item.id === id)))
            throw new Error('선택할 배치 객체를 찾을 수 없습니다.')

          selectInstances(selected, 'replace')

          return { selectedIds: [...studio.selectedIds] }
        },
      }),
      {
        ...sceneContracts.focusSelection,
        available: !!scene.value && !!studio.selectedIds.length && !sitePreview.value,
        run: focusSelection,
      },
      defineAppCommand({
        ...sceneContracts.catalogModels,
        available: ready,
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
        ...sceneContracts.modelSelect,
        available: editable,
        run: async ({ assetId }) => {
          await runWorkspaceAction(openCatalog)

          const asset = catalogAssets.value.find((item) => item.id === assetId)

          if (!asset) throw new Error('선택할 카탈로그 모델을 찾을 수 없습니다.')

          await runWorkspaceAction(() => chooseCatalogModel(asset))

          return { assetId: asset.id }
        },
      }),
      defineAppCommand({
        ...sceneContracts.placePort,
        available: editable && !!studio.asset,
        run: ({ portId }) => runWorkspaceAction(() => placeAtPort(portId)),
      }),
      { ...sceneContracts.glbImport, available: editable, run: openGlbImport },
      defineAppCommand({
        ...sceneContracts.ceilingDisplay,
        available: ready && workspace.value === 'building' && buildingView.value === 'structure',
        run: ({ visible }) => {
          showCeilingInStructure.value = visible
          return { visible }
        },
      }),
      defineAppCommand({
        ...sceneContracts.buildingView,
        available: ready,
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
        ...sceneContracts.mount,
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        run: async (
          { assetId, hostId, x, y, kind = 'surface', rear = false, free = false },
          commit,
        ) => {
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

            if (!commit(() => getWallMount(asset, frame, { x, y }, rear, free, true)))
              throw new Error('모델의 폭과 높이 및 기존 개구부와의 간격을 확인하세요.')
          } else {
            if (workspace.value !== 'building') switchWorkspace('building')

            switchBuildingView('ceiling')
            openCeiling(hostId)

            await nextTick()
            await runWorkspaceAction(() => commit(() => placeMountedAsset(asset, { x, y }, free)))
          }

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        ...sceneContracts.pose,
        available: editable && !!studio.selected,
        run: async ({ width, depth, height, ...args }, commit) => {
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

          await runWorkspaceAction(() => commit(applyPose))

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        ...sceneContracts.catalog,
        available: ready,
        run: ({ category }) => openCatalog(category),
      }),
      { ...sceneContracts.designer, available: editable, run: () => openDesigner() },
      {
        ...sceneContracts.duplicate,
        available: editable && !!studio.selected,
        run: () => studio.duplicate(),
      },
      {
        ...sceneContracts.remove,
        available: editable && !!studio.selected,
        run: () => studio.requestRemoval(),
      },
      {
        ...sceneContracts.placeCenter,
        available: editable && !!studio.asset,
        run: () => runWorkspaceAction(placeCenter),
      },
      defineAppCommand({
        ...sceneContracts.preview,
        available: !!scene.value,
        run: ({ enabled }) => {
          if (sitePreview.value !== enabled) toggleSitePreview()

          return { enabled: sitePreview.value }
        },
      }),
      /** 사용자 속성 편집과 같은 저장 및 실행 취소 경로를 사용하는 개별 조명 도구 구성 */
      defineAppCommand({
        ...sceneContracts.lightAngles,
        available: editable,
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
        ...sceneContracts.lightSettings,
        available: editable,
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
        ...sceneContracts.solidProfile,
        available: editable && map.document.units === 'mm',
        run: async (
          { coordinates, elevation, depth, inset, operation, targetId, level, color },
          commit,
        ) => {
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
            commit,
          )
          return { id, features: solid.features.length + 1 }
        },
      }),
      defineAppCommand({
        ...sceneContracts.solidArray,
        available:
          editable &&
          !studio.frozenSelection &&
          !!studio.selected?.solid &&
          map.document.units === 'mm',
        run: ({ id, x, y, z, count }) => {
          if (id !== studio.selectedId) throw new Error('배열 대상과 선택이 다릅니다.')
          arraySolid(studio, { x, y, z }, count)
          return { added: count - 1 }
        },
      }),
      defineAppCommand({
        ...sceneContracts.wallCreate,
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        run: ({ x1, y1, x2, y2, height, thickness }) => {
          wallSize.height = height
          wallSize.thickness = thickness
          placeWallBetweenPoints({ x: x1, y: y1 }, { x: x2, y: y2 })
          revealStructure()

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        ...sceneContracts.ceilingCreate,
        available: editable && !buildingLocked.value && map.document.units === 'mm',
        run: ({ x1, y1, x2, y2, height }) => {
          ceilingHeight.value = height
          placeCeilingBetweenPoints({ x: x1, y: y1 }, { x: x2, y: y2 })
          revealStructure()

          return { instance: studio.selected }
        },
      }),
      defineAppCommand({
        ...sceneContracts.floorCreate,
        available: editable && map.document.units === 'mm',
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
