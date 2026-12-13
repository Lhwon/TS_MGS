/**
 * 파일명: facilityCamera.ts
 * 설명: 편집 카메라와 표시 버퍼의 크기, 이동 범위 및 프레임 예약 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-12
 */

import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createMinorGrid } from './createMinorGrid.ts'
/**
 * 장면별 하나의 화면 갱신과 카메라 입력 연결
 * @param viewportHost 캔버스를 부착할 호스트
 * @param paint 투영 범위가 반영된 프레임 출력
 * @returns 화면 크기 및 카메라 명령과 자원 해제 함수
 */
export const createFacilityCamera = (
  viewportHost: HTMLElement,
  paint: (distance: number) => void,
) => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000000)
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  const labels = document.createElement('canvas')
  const gridSize = 500
  const gridDivisions = 100
  const grid = new THREE.GridHelper(gridSize, gridDivisions)
  const minorGrid = createMinorGrid(gridSize, gridSize / gridDivisions, grid.material.color)
  let animationFrame = 0
  scene.background = new THREE.Color(0x101c27)
  camera.up.set(0, 0, 1)
  camera.position.set(10, -15, 12)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.domElement.setAttribute(
    'aria-label',
    '3D 시설 설계: 왼쪽 드래그 영역 선택, Shift 클릭 선택 추가 또는 해제, 오른쪽 드래그 회전, Space와 왼쪽 드래그 또는 휠 버튼 드래그 화면 이동, 휠 확대',
  )
  renderer.domElement.tabIndex = 0
  viewportHost.append(renderer.domElement)
  labels.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
  viewportHost.append(labels)
  const controls = new OrbitControls(camera, renderer.domElement)
  // TS_UI의 바닥 기준 패닝과 지면 아래로 내려가지 않는 회전 범위를 Z 높이 좌표에 적용하는 카메라 제어
  controls.enableRotate = true
  controls.enablePan = true
  controls.enableZoom = true
  controls.enableDamping = false
  controls.screenSpacePanning = false
  controls.minDistance = 100 / 30
  controls.maxDistance = 5000 / 30
  controls.zoomSpeed = 2
  controls.minPolarAngle = 0
  controls.maxPolarAngle = Math.PI / 2.2
  controls.mouseButtons.LEFT = null
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE
  // 바닥 영역 위에 격자를 합성하고 노드와 경로 및 포트의 표시 순서는 유지
  grid.renderOrder = -150
  minorGrid.renderOrder = grid.renderOrder - 1
  // 중심선을 포함해 모든 격자선에 지도 테마의 동일한 색상을 적용
  grid.material.vertexColors = false
  grid.material.depthWrite = false
  grid.geometry.rotateX(Math.PI / 2)
  grid.add(minorGrid)

  let closed = false
  /** 연속 요청을 하나의 프레임으로 통합하고 장면 종료 후 요청 차단 */
  const requestRender = () => {
    if (closed || animationFrame) return
    animationFrame = requestAnimationFrame(() => {
      animationFrame = 0
      // 지도 거리 변화에 맞춰 깊이 정밀도를 확보하는 설비 카메라 절두체 갱신
      const distance = camera.position.distanceTo(controls.target)
      const near = Math.max(0.05, distance * 0.0001)
      const far = Math.max(1000, distance + controls.maxDistance * 4)
      if (Math.abs(camera.near - near) > 0.001 || Math.abs(camera.far - far) > 1) {
        camera.near = near
        camera.far = far
        camera.updateProjectionMatrix()
      }

      paint(distance)
    })
  }
  /**
   * 컨테이너 크기에 맞게 렌더러와 카메라 투영 범위를 갱신하는 화면 크기 반영
   */
  const resizeViewport = () => {
    const w = Math.max(1, viewportHost.clientWidth)
    const h = Math.max(1, viewportHost.clientHeight)
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    renderer.setSize(w, h)
    const width = Math.round(w * ratio)
    const height = Math.round(h * ratio)
    if (labels.width !== width || labels.height !== height) {
      labels.width = width
      labels.height = height
    }
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    requestRender()
  }
  /** 모델과 지도 외곽을 포함하도록 카메라 거리와 중심 갱신 */
  const frameBounds = (bounds: THREE.Box3, fromAbove: boolean) => {
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 5))
    const centre = bounds.getCenter(new THREE.Vector3())
    const direction = (
      fromAbove ? new THREE.Vector3(0, -0.001, 1) : new THREE.Vector3(1, -1, 0.85)
    ).normalize()
    const right = new THREE.Vector3(0, 0, 1).cross(direction).normalize()
    const up = direction.clone().cross(right).normalize()
    const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    let distance = 1
    for (const x of [bounds.min.x, bounds.max.x])
      for (const y of [bounds.min.y, bounds.max.y])
        for (const z of [bounds.min.z, bounds.max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(centre)
          distance = Math.max(
            distance,
            corner.dot(direction) +
              Math.max(
                Math.abs(corner.dot(right)) / (tangent * camera.aspect),
                Math.abs(corner.dot(up)) / tangent,
              ) *
                1.15,
          )
        }
    // TS_UI의 지도 축척과 미터 단위 차이를 반영하며 대형 지도 전체 보기를 허용하는 거리 범위
    controls.maxDistance = Math.max(5000 / 30, distance * 3)
    controls.target.copy(centre)
    camera.position.copy(centre).addScaledVector(direction, distance)
    controls.update()
    requestRender()
  }

  /** 선택 외곽에 기존 카메라 방향을 유지하면서 초점 이동 */
  const focusBounds = (selectionBounds: THREE.Box3) => {
    if (selectionBounds.isEmpty()) return
    const center = selectionBounds.getCenter(new THREE.Vector3())
    const radius = selectionBounds.getSize(new THREE.Vector3()).length() / 2
    const angle = Math.atan(
      Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect),
    )
    const distance = Math.max(controls.minDistance, (radius / Math.sin(angle)) * 1.15)
    const direction = camera.position.clone().sub(controls.target).normalize()
    controls.target.copy(center)
    camera.position.copy(center).addScaledVector(direction, distance)
    controls.update()
    requestRender()
  }

  controls.addEventListener('change', requestRender)
  const observer = new ResizeObserver(resizeViewport)
  observer.observe(viewportHost)
  window.addEventListener('resize', resizeViewport)
  /** 예약된 렌더링 및 관찰자 종료와 화면 전용 자원 해제 */
  const dispose = () => {
    closed = true
    cancelAnimationFrame(animationFrame)
    observer.disconnect()
    window.removeEventListener('resize', resizeViewport)
    controls.removeEventListener('change', requestRender)
    controls.dispose()
    labels.remove()
    grid.geometry.dispose()
    grid.material.dispose()
    minorGrid.geometry.dispose()
    minorGrid.material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }
  return {
    camera,
    controls,
    renderer,
    scene,
    labels,
    grid,
    minorGrid,
    gridSize,
    gridDivisions,
    resizeViewport,
    requestRender,
    frameBounds,
    focusBounds,
    dispose,
  }
}
