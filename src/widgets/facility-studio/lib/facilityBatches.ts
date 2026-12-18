/**
 * 파일명: facilityBatches.ts
 * 설명: 모델별 배치 버퍼와 로컬 변환, 표시 전용 재질 및 경계 소유권 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import * as THREE from 'three'
import {
  resolveFacilityInstance,
  instanceParts,
  surfaceForPart,
  surfaceMaterials,
  type FacilityDocument,
  type FacilityAsset,
  type FacilityInstance,
  type FacilityPart,
} from '@bem/map3d'
import {
  facilityEmitterMaterial,
  glbDoorOpenMatrix,
  prepareFacilityEmitter,
  type FacilityEmitter,
  type createFacilityLights,
} from '@bem/map3d/glb'
import type { createFloorSurfaces } from '@bem/map3d/floor-surfaces'
import type { getWallOverlapPass } from './wallOverlapPass.ts'
import {
  facilityPartMatrix,
  placementTransform,
  FACILITY_CYLINDER_SEGMENTS,
} from '@/entities/facility/facilityDimensions.ts'
import type { MapDocument } from '@/entities/map/model/map.ts'
export { placementTransform }

/**
 * 불투명 객체의 공용 그림자 재질에서 이전 모델의 색상 텍스처 참조 해제
 * 알파 테스트로 개구부를 표현하는 전용 깊이 재질은 원본 마스크 유지
 */
const prepareShadow: THREE.Object3D['onBeforeShadow'] = (
  _renderer,
  _scene,
  _camera,
  _shadowCamera,
  _geometry,
  depth,
) => {
  if (depth instanceof THREE.MeshDepthMaterial && !depth.alphaTest) {
    depth.map = null
    depth.alphaMap = null
  }
}

/** 형상 재구성이 필요한지 확인하고 벽의 개구부는 실제 치수가 달라질 때만 다시 생성 */
const sameGeometry = (a: FacilityInstance, b: FacilityInstance) =>
  a.id === b.id &&
  a.doorOpen === b.doorOpen &&
  a.wallOpacity === b.wallOpacity &&
  JSON.stringify(a.wallDoors) === JSON.stringify(b.wallDoors) &&
  (!a.wallDoors?.length ||
    (a.scale?.x === b.scale?.x && a.scale?.y === b.scale?.y && a.scale?.z === b.scale?.z))

/** 단순 선택과 이름 변경에서는 변환 버퍼의 갱신을 생략 */
const samePoint = (a?: FacilityInstance['position'], b?: FacilityInstance['position']) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z)

/**
 * 배치별 인덱스와 렌더러 수명의 원본 형상 관리
 * @param resources 장면이 소유한 반사와 조명 및 가림 처리
 * @returns 문서 차분 계획과 바인딩 및 해제 함수
 */
export const createFacilityBatches = ({
  reflections,
  fixtures,
  wallOverlap,
  floorSurfaces,
}: {
  reflections: THREE.WebGLRenderTarget
  fixtures: ReturnType<typeof createFacilityLights>
  wallOverlap: ReturnType<typeof getWallOverlapPass>
  floorSurfaces: ReturnType<typeof createFloorSurfaces>
}) => {
  const models = new THREE.Group()
  const instanceBounds = new Map<string, THREE.Box3>()
  const placementRoots = new Map<string, THREE.Matrix4>()
  const hiddenScale = new THREE.Vector3()
  const seeThroughInstances = new Set<string>()
  const box = new THREE.BoxGeometry(1, 1, 1)
  const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, FACILITY_CYLINDER_SEGMENTS)
  const batches = new Map<
    string,
    {
      asset: FacilityAsset
      instances: FacilityInstance[]
      meshes: THREE.InstancedMesh[]
      source?: THREE.Group
      emitter?: FacilityEmitter
    }
  >()
  const previewed = new Set<string>()
  const instanceBindings = new Map<
    string,
    {
      mesh: THREE.InstancedMesh
      index: number
      local: THREE.Matrix4
    }[]
  >()
  /** 모델별 배치 버퍼를 구성하고 다른 모델의 이미 로딩된 버퍼와 재질을 유지 */
  const buildBatch = (
    asset: FacilityAsset,
    instances: FacilityInstance[],
    source?: THREE.Group,
  ) => {
    const batchMeshes: THREE.InstancedMesh[] = []
    let emitter: FacilityEmitter | undefined
    /** 배치 렌더링 대상과 인스턴스 연결 등록 */
    const register = (
      mesh: THREE.InstancedMesh,
      bindings: (
        | { instance: FacilityInstance; part: FacilityPart }
        | { instance: FacilityInstance; local: THREE.Matrix4 }
      )[],
    ) => {
      const source = mesh.material
      if (source instanceof THREE.MeshStandardMaterial && !source.envMap) {
        const { r, g, b } = source.color
        const metal = source.metalness >= 0.25 || (source.metalness > 0 && source.metalnessMap)
        /** 비발광 반광택 표면에 기존 실내 환경 맵을 활용한 간접 반사 적용 */
        const reflective =
          source.roughness < 0.86 &&
          source.emissive.r === 0 &&
          source.emissive.g === 0 &&
          source.emissive.b === 0
        if (metal || reflective || (source.roughness < 0.68 && Math.max(r, g, b) < 0.13)) {
          /** 장면 소유 환경 맵의 공유 모델 캐시 해제 대상 편입 방지 */
          const material = source
          material.envMap = reflections.texture
          material.envMapRotation.x = Math.PI / 2
          material.envMapIntensity = source.metalness >= 0.55 ? 0.9 : metal ? 0.55 : 0.35
          mesh.material = material
        }
      }
      floorSurfaces.applyFixtureLighting(mesh.material)
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.receiveShadow = true
      mesh.castShadow = !Array.isArray(mesh.material) && !mesh.material.transparent
      if (mesh.castShadow) mesh.onBeforeShadow = prepareShadow
      mesh.userData.ids = bindings.map(({ instance }) => instance.id)
      bindings.forEach((binding, index) => {
        const { instance } = binding
        const local = 'local' in binding ? binding.local : facilityPartMatrix(binding.part)
        const list = instanceBindings.get(instance.id) ?? []
        list.push({ mesh, index, local })
        instanceBindings.set(instance.id, list)
      })
      models.add(mesh)
      const surfaces = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      const glass = surfaces.every(
        (material) =>
          (material.transparent && material.opacity < 0.95) ||
          (material instanceof THREE.MeshPhysicalMaterial && material.transmission > 0.5),
      )
      if (!glass) mesh.layers.enable(2)
      batchMeshes.push(mesh)
    }
    if (source && asset.glb) {
      source.updateMatrixWorld(true)
      const { x, y, z } = asset.glb.size
      const scale = new THREE.Matrix4().makeScale(x / 1000, y / 1000, z / 1000)
      const capacity = Math.max(4, 2 ** Math.ceil(Math.log2(instances.length)))
      emitter = prepareFacilityEmitter(asset, source, scale)
      const hasOpenDoor = instances.some(({ doorOpen }) => doorOpen)
      source.traverse((part) => {
        if (!(part instanceof THREE.Mesh)) return
        const local = scale.clone().multiply(part.matrixWorld)
        // 같은 원본을 사용하는 배치마다 문짝의 열림 상태를 독립적으로 렌더링
        const opened = hasOpenDoor ? scale.clone().multiply(glbDoorOpenMatrix(part)) : local
        // 바닥 조명과 반사 셰이더가 원본 재질을 변경하지 않도록 배치 단위 사본 사용
        const original = facilityEmitterMaterial(part, emitter)
        const material =
          original !== part.material
            ? original
            : Array.isArray(original)
              ? original.map((item) => item.clone())
              : original.clone()
        const mesh = new THREE.InstancedMesh(part.geometry, material, capacity)
        mesh.count = instances.length
        // 확산판의 발광색만 인스턴스별로 조절하고 본체 재질과 드로우 콜 유지
        if (part === emitter?.lens && material instanceof THREE.MeshStandardMaterial) {
          mesh.userData.lens = true
          material.emissive.set(0xffffff)
          const compile = material.onBeforeCompile
          material.customProgramCacheKey = () => 'facility-lens'
          material.onBeforeCompile = (shader, renderer) => {
            compile.call(material, shader, renderer)
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <color_fragment>',
              `
              #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
                totalEmissiveRadiance *= vColor.rgb;
              #else
                #include <color_fragment>
              #endif
            `,
            )
          }
        }

        register(
          mesh,
          instances.map((instance) => ({
            instance,
            local: instance.doorOpen ? opened : local,
          })),
        )
      })
    } else {
      const groups = new Map<
        string,
        {
          instance: FacilityInstance
          part: FacilityPart
          surface: ReturnType<typeof surfaceForPart>
        }[]
      >()
      for (const instance of instances)
        for (const part of instanceParts(asset, instance)) {
          const opacity = (part.wall ? instance.wallOpacity : undefined) ?? part.opacity ?? 1
          // 반투명 부품을 따로 정렬하고 불투명 부품은 재질별 배치 버퍼로 재사용
          const surface = surfaceForPart(part)
          const key =
            opacity < 1
              ? JSON.stringify([instance.id, part.id])
              : `${part.shape}:${part.color}:${surface}`
          if (opacity < 1) seeThroughInstances.add(instance.id)
          const list = groups.get(key) ?? []
          list.push({ instance, part, surface })
          groups.set(key, list)
        }
      for (const list of groups.values()) {
        const first = list[0]
        if (!first) continue
        const { instance, part, surface } = first
        const opacity = (part.wall ? instance.wallOpacity : undefined) ?? part.opacity ?? 1
        const { roughness, metalness } = surfaceMaterials[surface]
        const mesh = new THREE.InstancedMesh(
          part.shape === 'box' ? box : cylinder,
          new THREE.MeshStandardMaterial({
            color: part.color,
            roughness,
            metalness,
            envMapIntensity: surface === 'glass' ? 1.65 : 1,
            opacity,
            transparent: opacity < 1,
            depthWrite: opacity === 1,
          }),
          list.length,
        )
        wallOverlap.setWall(mesh, part.wall === true && opacity > 0 && opacity < 1)
        register(mesh, list)
      }
    }
    batches.set(asset.id, { asset, instances, meshes: batchMeshes, source, emitter })
  }

  /**
   * 문서 변경에 필요한 모델 재사용 여부와 배치 목록 계산
   *
   * @param document 새로 표시할 삼차원 설계 문서
   * @param ports 상대 오프셋의 기준이 되는 현재 지도 포트
   * @returns 모델별 배치 목록과 다시 생성할 배치 버퍼 및 사용 가능한 원본
   */
  const planDocumentUpdate = (document: FacilityDocument, ports: MapDocument['ports']) => {
    const instancesByAsset = new Map<string, FacilityInstance[]>()
    for (const instance of document.instances) {
      resolveFacilityInstance(instance, ports)
      const instances = instancesByAsset.get(instance.assetId) ?? []
      instances.push(instance)
      instancesByAsset.set(instance.assetId, instances)
    }
    const sources = new Map<string, THREE.Group>()
    const changes = document.assets.flatMap((asset) => {
      const instances = instancesByAsset.get(asset.id)
      if (!instances) return []
      const previous = batches.get(asset.id)
      const resizeBuffer =
        !!previous?.source &&
        previous.instances.length !== instances.length &&
        !instances.some(({ doorOpen }) => doorOpen) &&
        (previous.meshes[0]?.instanceMatrix.count ?? 0) >= instances.length
      const rebuild =
        previous?.asset !== asset ||
        (previous.instances.length !== instances.length && !resizeBuffer) ||
        previous.instances.some((instance, index) => {
          const current = instances[index]
          return current !== undefined && instance !== current && !sameGeometry(instance, current)
        })
      if (previous?.asset === asset && previous.source) sources.set(asset.id, previous.source)
      return [{ asset, instances, rebuild }]
    })
    return { instancesByAsset, sources, changes }
  }

  /** 배치가 사라진 객체의 인덱스와 조명 및 투영 경계 해제 */
  const releaseInstance = (instanceId: string) => {
    fixtures.remove(instanceId)
    instanceBindings.delete(instanceId)
    instanceBounds.delete(instanceId)
    placementRoots.delete(instanceId)
    seeThroughInstances.delete(instanceId)
  }
  /** 모델 원본의 텍스처와 형상은 캐시에 남기고 장면 사본만 해제 */
  const releaseBatch = (id: string) => {
    const batch = batches.get(id)
    if (!batch) return
    for (const mesh of batch.meshes) {
      wallOverlap.setWall(mesh, false)
      mesh.removeFromParent()
      mesh.dispose()
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      for (const material of materials) material.dispose()
    }
    for (const instance of batch.instances) releaseInstance(instance.id)
    batches.delete(id)
  }
  /**
   * 재사용 가능한 접두부의 원본 변환은 유지하고 삭제된 꼬리와 교체 대상부터 정리
   * @param plan 검증을 통과한 문서별 배치 계획
   * @param portsChanged 포트 기준 좌표 변경 여부
   * @param updateMatrices 변경된 객체의 위치와 광원 반영
   */
  const applyBatches = (
    plan: ReturnType<typeof planDocumentUpdate>,
    portsChanged: boolean,
    updateMatrices: (instance: FacilityInstance, partial: boolean) => void,
  ) => {
    const { instancesByAsset, sources, changes } = plan
    const rebuilt = new Set(changes.filter((change) => change.rebuild).map(({ asset }) => asset.id))
    for (const [id, batch] of batches) {
      const next = instancesByAsset.get(id)
      if (!next || rebuilt.has(id)) releaseBatch(id)
      else
        for (let i = next.length; i < batch.instances.length; i++) {
          const instance = batch.instances[i]
          if (instance) releaseInstance(instance.id)
        }
    }
    for (const { asset, instances, rebuild } of changes) {
      if (rebuild) buildBatch(asset, instances, sources.get(asset.id))
      const batch = batches.get(asset.id)
      if (!batch) throw Error('모델 배치 정보가 없습니다.')
      if (batch.instances.length !== instances.length) {
        const first = batch.instances[0]
        const template = first && instanceBindings.get(first.id)
        if (!template) throw Error('모델 배치 기준이 없습니다.')
        const ids = instances.map(({ id }) => id)
        for (const mesh of batch.meshes) {
          mesh.count = instances.length
          mesh.boundingBox = null
          mesh.boundingSphere = null
          mesh.userData.ids = ids
        }
        for (let index = batch.instances.length; index < instances.length; index++) {
          const added = instances[index]
          if (added)
            instanceBindings.set(
              added.id,
              template.map((binding) => ({ ...binding, index })),
            )
        }
      }
      for (const [index, instance] of instances.entries()) {
        const before = batch.instances[index]
        if (
          rebuild ||
          !before ||
          previewed.has(instance.id) ||
          (portsChanged && instance.portOffset) ||
          before.rotation !== instance.rotation ||
          before.light?.brightness !== instance.light?.brightness ||
          before.light?.temperature !== instance.light?.temperature ||
          before.light?.enabled !== instance.light?.enabled ||
          before.light?.direction !== instance.light?.direction ||
          before.light?.tilt !== instance.light?.tilt ||
          before.light?.beamAngle !== instance.light?.beamAngle ||
          before.light?.penumbra !== instance.light?.penumbra ||
          before.portId !== instance.portId ||
          !samePoint(before.position, instance.position) ||
          !samePoint(before.scale, instance.scale) ||
          !samePoint(before.portOffset, instance.portOffset)
        )
          updateMatrices(instance, !rebuild)
      }
      batch.instances = instances
    }

    previewed.clear()
  }
  /** 개별 배치의 가시성만 바꿔 동일 모델의 인스턴스 배치를 유지 */
  const writePlacement = (id: string, root: THREE.Matrix4, hidden: boolean, partial = true) => {
    const matrix = new THREE.Matrix4()

    for (const { mesh, index, local } of instanceBindings.get(id) ?? []) {
      matrix.multiplyMatrices(root, local)
      if (hidden) matrix.scale(hiddenScale)
      mesh.setMatrixAt(index, matrix)
      if (partial) mesh.instanceMatrix.addUpdateRange(index * 16, 16)
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingSphere = null
      mesh.boundingBox = null
    }
  }
  /**
   * 설비 변환 시 부품의 월드 경계를 합성하여 선택과 라벨 가림에 재사용하는 외곽 캐시 갱신
   * @param id 경계를 갱신할 설비 식별자
   */
  const updateInstanceBounds = (id: string, root: THREE.Matrix4) => {
    const bounds = instanceBounds.get(id) ?? new THREE.Box3()
    bounds.makeEmpty()
    const matrix = new THREE.Matrix4()
    const partBounds = new THREE.Box3()
    for (const { mesh, local } of instanceBindings.get(id) ?? []) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      if (!mesh.geometry.boundingBox) continue
      matrix.multiplyMatrices(root, local)
      bounds.union(partBounds.copy(mesh.geometry.boundingBox).applyMatrix4(matrix))
    }
    if (bounds.isEmpty()) instanceBounds.delete(id)
    else instanceBounds.set(id, bounds)
  }

  /** 공유 단위 형상은 모든 배치와 미리보기 사용 종료 후 한 번만 해제 */
  const dispose = () => {
    for (const id of batches.keys()) releaseBatch(id)
    box.dispose()
    cylinder.dispose()
  }
  return {
    models,
    box,
    batches,
    instanceBounds,
    placementRoots,
    instanceBindings,
    seeThroughInstances,
    previewed,
    planDocumentUpdate,
    applyBatches,
    writePlacement,
    updateInstanceBounds,
    dispose,
  }
}
