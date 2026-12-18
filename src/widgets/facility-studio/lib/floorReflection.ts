/**
 * 파일명: floorReflection.ts
 * 설명: 편집기의 위쪽 축을 기준으로 설비 모델의 바닥 반사와 영역별 광택 미리보기 처리
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
import * as THREE from 'three'
import { getWallOverlapPass } from './wallOverlapPass'

/** 지도와 편집 손잡이를 제외한 설비 반사 전용 레이어 정의 */
const MODEL_RENDER_LAYER = 2

/** 바닥 재질과 반사 렌더링이 함께 쓰는 값 */
export const floorReflectionUniforms = {
  floorReflectionMap: { value: null as THREE.Texture | null },
  floorReflectionMatrix: { value: new THREE.Matrix4() },
  floorReflectionStrength: { value: 0 },
}

/** 바닥별 강도와 흐림을 공유 반사 텍스처에 적용하는 재질 확장 구성 */
export const applyFloorReflection = (
  material: THREE.MeshStandardMaterial,
  strength = 0.42,
  blur = 0.45,
) => {
  const compile = material.onBeforeCompile
  const cacheKey = material.customProgramCacheKey
  material.customProgramCacheKey = () => cacheKey.call(material) + ':floor-reflection'
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer)
    Object.assign(shader.uniforms, floorReflectionUniforms)
    shader.uniforms.floorSurfaceReflectionStrength = { value: strength }
    shader.uniforms.floorSurfaceReflectionBlur = { value: blur }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `
        #include <common>
        uniform mat4 floorReflectionMatrix;
        varying vec4 vFloorReflection;
      `,
      )
      .replace(
        '#include <project_vertex>',
        `
        #include <project_vertex>
        vFloorReflection = floorReflectionMatrix * modelMatrix * vec4(transformed, 1.0);
      `,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `
        #include <common>
        uniform sampler2D floorReflectionMap;
        uniform float floorReflectionStrength;
        uniform float floorSurfaceReflectionStrength;
        uniform float floorSurfaceReflectionBlur;
        varying vec4 vFloorReflection;
      `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        if (floorReflectionStrength > 0.0 && vFloorReflection.w > 0.0) {
          vec2 reflectionUv = vFloorReflection.xy / vFloorReflection.w;
          if (all(greaterThanEqual(reflectionUv, vec2(0.0))) && all(lessThanEqual(reflectionUv, vec2(1.0)))) {
            // 선명한 상과 흐린 상을 섞어 코팅 바닥의 부드러운 비침 표현
            float blur = floorSurfaceReflectionBlur / 0.45;
            vec4 reflection = mix(texture2D(floorReflectionMap, reflectionUv, 0.4 * blur), texture2D(floorReflectionMap, reflectionUv, 2.2 * blur), floorSurfaceReflectionBlur);
            vec3 reflected = reflection.rgb / max(reflection.a, 0.001);
            float grazing = pow(1.0 - saturate(dot(normalize(normal), normalize(vViewPosition))), 3.0);
            float amount = reflection.a * floorReflectionStrength * floorSurfaceReflectionStrength * mix(0.6, 1.0, grazing);
            outgoingLight = mix(outgoingLight, reflected, amount);
          }
        }
        #include <opaque_fragment>
      `,
      )
  }
  material.needsUpdate = true
}

/** 바닥 높이를 기준으로 뒤집은 카메라로 설비와 차량만 축소 해상도에 그리는 반사 패스 구성 */
export class FloorReflection {
  private readonly target = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: true,
  })

  private readonly mirror = new THREE.PerspectiveCamera()
  private readonly bufferSize = new THREE.Vector2()
  private readonly clearColor = new THREE.Color()
  private readonly position = new THREE.Vector3()
  private readonly lookTarget = new THREE.Vector3()
  private readonly rotation = new THREE.Matrix4()
  private readonly floorPosition = new THREE.Vector3()
  private floor: THREE.Object3D | null = null
  private lookupCountdown = 0

  constructor() {
    this.mirror.layers.set(MODEL_RENDER_LAYER)
    floorReflectionUniforms.floorReflectionMap.value = this.target.texture
  }

  /** 화면에 보이는 설비 바닥의 높이 조회 (바닥이 없으면 undefined) */
  private findFloorHeight = (scene: THREE.Scene) => {
    if (!this.floor?.parent || this.lookupCountdown-- <= 0) {
      this.floor = scene.getObjectByName('facility-floor-surfaces') ?? null
      this.lookupCountdown = 120
    }
    if (
      !this.floor ||
      !this.floor.children.length ||
      this.floor.userData.floorReflectionEnabled === false
    )
      return
    let node: THREE.Object3D | null = this.floor
    while (node && node !== scene) {
      if (!node.visible) return
      node = node.parent
    }
    if (node !== scene) return
    return this.floor.getWorldPosition(this.floorPosition).z
  }

  /** 현재 카메라 기준의 바닥 반사 갱신 (호출 전후의 렌더러와 장면 상태 보존) */
  update = (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    shadowReady: boolean,
  ) => {
    const floorZ =
      shadowReady && camera instanceof THREE.PerspectiveCamera
        ? this.findFloorHeight(scene)
        : undefined
    if (floorZ === undefined || !(camera instanceof THREE.PerspectiveCamera)) {
      floorReflectionUniforms.floorReflectionStrength.value = 0
      return
    }
    renderer.getDrawingBufferSize(this.bufferSize)
    const width = Math.max(2, Math.round(this.bufferSize.x / 3))
    const height = Math.max(2, Math.round(this.bufferSize.y / 3))
    if (this.target.width !== width || this.target.height !== height)
      this.target.setSize(width, height)

    // 카메라 위치와 시선과 위쪽 방향을 바닥 높이 기준으로 뒤집은 반사 카메라 구성
    camera.updateMatrixWorld()
    this.position.setFromMatrixPosition(camera.matrixWorld)
    this.rotation.extractRotation(camera.matrixWorld)
    this.lookTarget.set(0, 0, -1).applyMatrix4(this.rotation).add(this.position)
    this.mirror.position.set(this.position.x, this.position.y, 2 * floorZ - this.position.z)
    this.mirror.up.set(0, 1, 0).applyMatrix4(this.rotation)
    this.mirror.up.z *= -1
    this.mirror.lookAt(this.lookTarget.x, this.lookTarget.y, 2 * floorZ - this.lookTarget.z)
    this.mirror.projectionMatrix.copy(camera.projectionMatrix)
    this.mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    this.mirror.updateMatrixWorld(true)
    floorReflectionUniforms.floorReflectionMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(this.mirror.projectionMatrix)
      .multiply(this.mirror.matrixWorldInverse)

    const background = scene.background
    const autoClear = renderer.autoClear
    const clearAlpha = renderer.getClearAlpha()
    const previousTarget = renderer.getRenderTarget()
    // 레이어를 제한한 카메라로 그림자 맵이 다시 만들어지지 않도록 갱신 요청을 잠시 보류
    const shadowPending = renderer.shadowMap.needsUpdate
    renderer.getClearColor(this.clearColor)
    renderer.shadowMap.needsUpdate = false
    // 반사 텍스처를 그리는 동안 바닥이 자기 자신을 읽지 않도록 차단
    floorReflectionUniforms.floorReflectionStrength.value = 0
    try {
      scene.background = null
      renderer.autoClear = true
      renderer.setClearColor(0x000000, 0)
      renderer.setRenderTarget(this.target)
      getWallOverlapPass(renderer).render(scene, this.mirror)
    } finally {
      scene.background = background
      renderer.setRenderTarget(previousTarget)
      renderer.autoClear = autoClear
      renderer.setClearColor(this.clearColor, clearAlpha)
      renderer.shadowMap.needsUpdate = shadowPending
    }
    floorReflectionUniforms.floorReflectionStrength.value = 1
  }

  dispose = () => {
    floorReflectionUniforms.floorReflectionStrength.value = 0
    floorReflectionUniforms.floorReflectionMap.value = null
    this.target.dispose()
  }
}
