/**
 * 파일명: facilityLighting.ts
 * 설명: 장면 환경 반사와 조명 모드, 그림자 투영 범위 및 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createFacilityLights } from '@bem/map3d/glb'
/**
 * 실제 장면의 광원과 환경 텍스처 준비
 * @param scene 조명 대상
 * @param renderer 색 공간과 그림자 설정 대상
 * @returns 광원 및 반사 자원과 모드 전환 함수
 */
export const createFacilityLighting = (scene: THREE.Scene, renderer: THREE.WebGLRenderer) => {
  const room = new RoomEnvironment()
  const environmentGenerator = new THREE.PMREMGenerator(renderer)
  const reflections = environmentGenerator.fromScene(room, 0.04)
  room.dispose()
  environmentGenerator.dispose()
  scene.environment = reflections.texture
  scene.environmentIntensity = 0.5
  scene.environmentRotation.x = Math.PI / 2
  const siteFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0xa6a39b, roughness: 0.82 }),
  )
  siteFloor.name = 'site-preview-floor'
  siteFloor.position.z = -0.005
  siteFloor.renderOrder = -170
  siteFloor.receiveShadow = true
  siteFloor.visible = false
  const light = new THREE.DirectionalLight(0xfff5e9, 2.65)
  const fill = new THREE.AmbientLight(0xfff8ee, 1)
  /** 관제와 같은 하늘광과 배치 조명 보조광의 편집 좌표계 구성 */
  const sky = new THREE.HemisphereLight(0xe2ebf1, 0x303437, 0.42)
  sky.position.set(0, 0, 1)
  const fixtureShadow = new THREE.DirectionalLight(0xfff6ea, 1.25)
  fixtureShadow.castShadow = true
  fixtureShadow.shadow.mapSize.set(2048, 2048)
  fixtureShadow.shadow.bias = -0.00008
  for (const source of [sky, fixtureShadow]) source.layers.enable(2)
  scene.add(sky, fixtureShadow, fixtureShadow.target)
  const fixtures = createFacilityLights()
  light.layers.enable(2)
  fill.layers.enable(2)
  light.shadow.mapSize.set(2048, 2048)
  light.shadow.bias = -0.00008
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  /** 현장 크기에 맞춘 바닥과 방향광 그림자 범위 적용 */
  const fitSiteLighting = (bounds: THREE.Box3) => {
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z, 30) * 0.8
    siteFloor.position.set(center.x, center.y, -0.005)
    const floorExtent = extent * 2 + 24
    siteFloor.scale.set(floorExtent, floorExtent, 1)
    light.position.copy(center).add(new THREE.Vector3(-1, -0.72, 1.35).multiplyScalar(extent))
    light.target.position.copy(center)
    // 그림자 맵의 한 픽셀에 해당하는 거리만큼 표면을 보정해 자체 그림자 줄무늬 억제
    light.shadow.normalBias = (extent * 2) / light.shadow.mapSize.x
    Object.assign(light.shadow.camera, {
      left: -extent,
      right: extent,
      top: extent,
      bottom: -extent,
      near: 1,
      far: extent * 6,
    })
    light.shadow.camera.updateProjectionMatrix()
    fixtureShadow.position
      .copy(center)
      .add(new THREE.Vector3(-0.28, -0.2, 1.6).multiplyScalar(extent))
    fixtureShadow.target.position.copy(center)
    fixtureShadow.shadow.normalBias = light.shadow.normalBias
    Object.assign(fixtureShadow.shadow.camera, {
      left: -extent,
      right: extent,
      top: extent,
      bottom: -extent,
      near: 1,
      far: extent * 6,
    })
    fixtureShadow.shadow.camera.updateProjectionMatrix()
    renderer.shadowMap.needsUpdate = true
  }

  let shadows = true
  /** 배치 조명의 확산광을 유지하면서 바닥 광택에 필요한 환경 반사 적용 */
  const updateLightingMode = (visible: boolean) => {
    const fixtureLighting = visible && fixtures.group.children.length > 0
    fixtures.group.visible = fixtureLighting
    light.visible = !fixtureLighting
    fill.visible = fixtureShadow.visible = fixtureLighting
    sky.visible = !fixtureLighting
    scene.environment = reflections.texture
    scene.environmentIntensity = fixtureLighting ? 0.22 : 0.5

    renderer.toneMapping = THREE.NeutralToneMapping
    renderer.toneMappingExposure = 1.08
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.shadowMap.enabled = shadows
    light.castShadow = shadows && !fixtureLighting
    fixtureShadow.castShadow = shadows
  }

  /** 장면 소유의 광원과 반사 버퍼 해제 */
  const dispose = () => {
    siteFloor.geometry.dispose()
    siteFloor.material.dispose()
    light.shadow.dispose()
    fixtureShadow.shadow.dispose()
    reflections.dispose()
  }
  return {
    reflections,
    light,
    fill,
    siteFloor,
    fixtures,
    fitSiteLighting,
    // 첫 반사 패스에서 깊이 텍스처가 없는 그림자 광원의 참조 방지
    shadowReady: () => !shadows || !!(fixtureShadow.visible ? fixtureShadow : light).shadow.map,
    updateLightingMode,
    setShadows: (value: boolean, visible: boolean) => {
      shadows = value
      updateLightingMode(visible)
      renderer.shadowMap.needsUpdate = true
    },
    dispose,
  }
}
