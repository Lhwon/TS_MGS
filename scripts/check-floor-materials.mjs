/**
 * 파일명: check-floor-materials.mjs
 * 설명: 사용자 바닥 이미지 등록과 재사용 및 모델 배치의 화면 회귀 검증
 * 작성자: hwlee
 * 작성일자: 2026-11-27
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('./playwright.cjs')
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
let browser
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'mgs-floor-finish-'))
let savedFinishDocument
try {
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1520, height: 1000 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' })
  await page.getByTestId('mode-facility').click()
  await page.evaluate(async () => {
    const code = await (await fetch('/src/widgets/facility-studio/lib/FacilityScene.ts')).text()
    const THREE = await import(code.match(/import \* as THREE from "([^"]+)"/)[1])
    const before = THREE.Scene.prototype.onBeforeRender
    THREE.Scene.prototype.onBeforeRender = function (renderer, scene, camera, ...rest) {
      if (scene.getObjectByName('facility-floor-surfaces') && camera.position.z > 0)
        window.floorView = { renderer, scene, camera }
      before.call(this, renderer, scene, camera, ...rest)
    }
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    studio.commit((doc) => {
      doc.floors = [0, 5000].map((x, index) => ({
        id: `floor-${index}`,
        name: `등록 바닥 ${index}`,
        material: 'epoxy',
        color: '#cccccc',
        repeatMm: 1000,
        rotation: 0,
        points: [
          { x, y: 0 },
          { x: x + 4000, y: 0 },
          { x: x + 4000, y: 2000 },
          { x, y: 2000 },
        ],
      }))
    })
  })
  await page.getByRole('button', { name: /^등록 바닥 0/ }).click()
  await page.getByTestId('floor-material').selectOption({ label: '철제' })
  await page.getByTestId('floor-apply').click()
  await page.waitForFunction(() => {
    const surface = window.floorView?.scene.getObjectByName('등록 바닥 0')
    return surface?.material.metalness === 0.55 && surface.material.roughness === 0.45
  })
  const seams = page.getByTestId('floor-show-seams').getByRole('checkbox')
  assert.equal(await seams.isChecked(), true)
  await seams.uncheck()
  await page.getByTestId('floor-apply').click()
  const canvas = page.getByTestId('facility-canvas').locator('canvas[tabindex="0"]')
  await canvas.focus()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await page.keyboard.press('Control+v')
  const copies = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    return { floors: studio.document.floors, selected: studio.selectedFloorId }
  })
  const source = copies.floors[0]
  assert.equal(source.material, 'steel')
  assert.equal(source.repeatMm, 1200)
  assert.equal(source.showSeams, false)
  assert.equal(copies.floors.length, 4)
  for (const [index, x] of [
    [2, 4300],
    [3, 8600],
  ]) {
    const copy = copies.floors[index]
    assert.notEqual(copy.id, source.id)
    assert.deepEqual(copy, {
      ...source,
      id: copy.id,
      name: source.name + ' 복사',
      points: source.points.map((point) => ({ ...point, x: point.x + x })),
    })
  }
  assert.equal(copies.selected, copies.floors[3].id)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  /** 선택이 해제되어 속성 패널이 접히더라도 설계 문서의 실행 취소 결과 검증 */
  const currentFloors = () =>
    page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
          .floors,
    )
  assert.deepEqual(await currentFloors(), copies.floors.slice(0, 2))
  await page.keyboard.press('Control+Shift+z')
  assert.deepEqual(await currentFloors(), copies.floors.slice(0, 3))
  await page.keyboard.press('Control+z')
  await page.getByRole('button', { name: /^등록 바닥 0/ }).click()
  await page.getByTestId('floor-repeat').locator('input').fill('1000')
  await page.getByTestId('floor-apply').click()
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 16
    canvas.height = 8
    const context = canvas.getContext('2d')
    context.fillStyle = '#73a089'
    context.fillRect(0, 0, 16, 8)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await page.getByTestId('floor-file').setInputFiles({
    name: '직접 등록.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  await page.waitForFunction(
    async () =>
      (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .floors[0].textureName === '직접 등록.png',
  )
  const registered = await page.evaluate(async () => {
    const { readSceneResource } = await import('/src/entities/facility/index.ts')
    const { createFloorSurfaces } = await import('/packages/map3d/floorSurfaces.ts')
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    const area = studio.document.floors[0]
    const bytes = await readSceneResource(area.texture)
    const floors = createFloorSurfaces(1, null, () => {})
    await floors.prepareTextures([area], readSceneResource)
    floors.setAreas([area])
    const uv = floors.group.children[0].geometry.getAttribute('uv')
    const us = []
    const vs = []
    for (let i = 0; i < uv.count; i++) {
      us.push(uv.getX(i))
      vs.push(uv.getY(i))
    }
    floors.dispose()
    return {
      uri: area.texture.uri,
      hash: area.texture.hash,
      name: area.textureName,
      header: String.fromCharCode(...new Uint8Array(bytes).slice(8, 12)),
      u: Math.max(...us) - Math.min(...us),
      v: Math.max(...vs) - Math.min(...vs),
    }
  })
  assert.equal(registered.header, 'WEBP')
  assert.equal(registered.u, 4)
  assert.equal(registered.v, 4)
  assert.match(registered.uri, /^textures\/[a-f0-9]{64}\.webp$/)
  await canvas.focus()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  const texturedCopy = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    return studio.selectedFloor
  })
  assert.deepEqual(texturedCopy.texture, { uri: registered.uri, hash: registered.hash })
  assert.equal(texturedCopy.textureName, registered.name)
  await page.keyboard.press('Control+z')
  await page.getByRole('button', { name: /^등록 바닥 1/ }).click()
  await page.getByTestId('floor-texture').selectOption(registered.hash)
  await page.waitForFunction(
    async () =>
      (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .floors[1].texture?.hash ===
      (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .floors[0].texture.hash,
  )
  await page.getByTestId('floor-material').selectOption('wood')
  assert.equal(await seams.isChecked(), false)
  await seams.check()
  /** 조작 중 표시 백분율과 영역별 저장 및 실행 취소의 광택 설정 검증 */
  await page.getByTestId('floor-gloss').fill('85')
  await page.getByTestId('floor-reflection-strength').fill('0.65')
  await page.getByTestId('floor-reflection-blur').fill('0.2')
  assert.match(await page.getByTestId('floor-finish').innerText(), /광택 85%/)
  await page.getByTestId('floor-apply').click()
  const editedFinish = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    const { parseFacilityDocument } = await import('/packages/map3d/index.ts')
    const document = studio.document
    const parsed = parseFacilityDocument(JSON.stringify({ ...document, version: 2 }))
    const restored = parseFacilityDocument(JSON.stringify(parsed))
    return {
      finish: document.floors[1].finish,
      other: document.floors[0].finish,
      restored: restored.floors[1].finish,
      document: restored,
    }
  })
  savedFinishDocument = editedFinish.document
  assert.deepEqual(
    savedFinishDocument.floors.map((area) => area.showSeams),
    [false, true],
  )
  assert(Math.abs(editedFinish.finish.roughness - 0.15) < 0.000001)
  assert.equal(editedFinish.finish.reflectionStrength, 0.65)
  assert.equal(editedFinish.finish.reflectionBlur, 0.2)
  assert.deepEqual(editedFinish.restored, editedFinish.finish)
  assert.notDeepEqual(editedFinish.other, editedFinish.finish)
  await page.evaluate(async () =>
    (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().undo(),
  )
  const undone = await page.evaluate(
    async () =>
      (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .floors[1].finish,
  )
  assert.notDeepEqual(undone, editedFinish.finish)
  await page.evaluate(async () =>
    (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().redo(),
  )
  await page.getByRole('button', { name: /^등록 바닥 1/ }).click()
  const renderedFinish = await page.evaluate(async () => {
    const { createFloorSurfaces } = await import('/packages/map3d/floorSurfaces.ts')
    const { readSceneResource } = await import('/src/entities/facility/index.ts')
    const area = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
      .document.floors[1]
    const surfaces = createFloorSurfaces(1, null, () => {})
    await surfaces.prepareTextures([area], readSceneResource)
    surfaces.setAreas([area])
    const mesh = surfaces.group.children[0]
    const result = {
      roughness: mesh.material.roughness,
      clearcoat: mesh.material.clearcoat,
      physical: mesh.material.isMeshPhysicalMaterial,
    }
    surfaces.dispose()
    return result
  })
  assert.equal(renderedFinish.physical, true)
  assert(Math.abs(renderedFinish.roughness - 0.15) < 0.000001)
  for (const theme of ['dark', 'light']) {
    await page.evaluate(async (theme) => {
      const editor = (await import('/src/features/map-editor/index.ts')).useEditor()
      if (editor.colorMode !== theme) editor.toggleColorMode()
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished),
      )
    }, theme)
    await page.getByTestId('floor-finish').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `floor-${theme}.png`) })
  }
  assert.equal(
    await page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
          .floors[1].texture.hash,
    ),
    registered.hash,
  )
  await page.getByTestId('floor-texture').selectOption('')
  assert.equal(
    await page.evaluate(
      async () =>
        !!(await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
          .floors[1].texture,
    ),
    false,
  )
  await page.evaluate(async () =>
    (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().undo(),
  )
  await page.waitForFunction(
    async () =>
      !!(await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .floors[1].texture,
  )
  await page
    .getByTestId('floor-file')
    .setInputFiles({ name: '손상.png', mimeType: 'image/png', buffer: Buffer.from('invalid') })
  await page.getByRole('alert').filter({ hasText: '해석할 수 없습니다' }).waitFor()
  await page.getByTestId('floor-file').setInputFiles({
    name: '지원하지않음.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('invalid'),
  })
  await page.getByRole('alert').filter({ hasText: '12MB 이하' }).waitFor()
  assert.equal(
    await page.evaluate(
      async () =>
        (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
          .floors[1].texture.hash,
    ),
    registered.hash,
  )
  await page.getByTestId('floor-file').setInputFiles('public/models/default-equipment/crate.glb')
  await page.getByTestId('glb-register').waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('[data-testid="glb-register"]').disabled)
  await page.getByTestId('glb-register').click()
  await page.waitForFunction(
    async () =>
      (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
        .instances.length === 1,
  )
  const model = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    const instance = studio.document.instances[0]
    const asset = studio.document.assets[0]
    const result = {
      x: asset.glb.size.x * instance.scale.x,
      y: asset.glb.size.y * instance.scale.y,
      px: instance.position.x,
      py: instance.position.y,
    }
    studio.undo()
    return {
      ...result,
      afterUndo: studio.document.instances.length,
      afterUndoAssets: studio.document.assets.length,
    }
  })
  assert.deepEqual(model, {
    x: 4000,
    y: 2000,
    px: 7000,
    py: 1000,
    afterUndo: 0,
    afterUndoAssets: 0,
  })
  /** 여러 래스터 형식과 파일 용량 제한 및 브라우저의 불완전한 다운로드 차단 검증 */
  await page.getByRole('button', { name: /^등록 바닥 0/ }).click()
  const formats = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    canvas.getContext('2d').fillRect(0, 0, 8, 8)
    return ['image/jpeg', 'image/webp'].map((type) => ({
      type,
      data: canvas.toDataURL(type).split(',')[1],
    }))
  })
  const bitmap = Buffer.alloc(62)
  bitmap.write('BM')
  bitmap.writeUInt32LE(62, 2)
  bitmap.writeUInt32LE(54, 10)
  bitmap.writeUInt32LE(40, 14)
  bitmap.writeInt32LE(2, 18)
  bitmap.writeInt32LE(1, 22)
  bitmap.writeUInt16LE(1, 26)
  bitmap.writeUInt16LE(24, 28)
  bitmap.writeUInt32LE(8, 34)
  const files = [
    ...formats.map(({ type, data }) => ({
      name: '직접 등록.' + (type === 'image/jpeg' ? 'jpg' : 'webp'),
      mimeType: type,
      buffer: Buffer.from(data, 'base64'),
    })),
    { name: '직접 등록.bmp', mimeType: 'image/bmp', buffer: bitmap },
    {
      name: '직접 등록.gif',
      mimeType: 'image/gif',
      buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
    },
  ]
  for (const file of files) {
    await page.getByTestId('floor-file').setInputFiles(file)
    await page.waitForFunction(
      async (name) =>
        (await import('/src/features/facility-editor/index.ts')).useFacilityEditor().document
          .floors[0].textureName === name,
      file.name,
    )
  }
  await page.getByTestId('floor-file').setInputFiles({
    name: '용량초과.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(12 * 1024 * 1024 + 1),
  })
  await page.getByRole('alert').filter({ hasText: '12MB 이하' }).waitFor()
  // 디렉터리를 선택하지 않는 브라우저의 정상 ZIP과 누락된 참조의 저장 거부를 구분
  const downloads = []
  page.on('download', (file) => downloads.push(file))
  const outcome = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    window.showDirectoryPicker = async () => {
      throw new DOMException('취소', 'AbortError')
    }
    const cancelled = await studio.save()
    window.showDirectoryPicker = undefined
    return [cancelled.status, (await studio.save()).status, (await studio.exportRuntime([])).status]
  })
  assert.deepEqual(outcome, ['cancelled', 'download_requested', 'download_requested'])
  await assert.doesNotReject(async () => {
    for (let retry = 0; retry < 60 && downloads.length < 2; retry++) await page.waitForTimeout(50)
    assert.equal(downloads.length, 2)
    for (const file of downloads) {
      const archive = unzipSync(await fs.readFile(await file.path()))
      const manifest =
        file.suggestedFilename() === '3D-project.zip' ? 'project.map3d.json' : 'map3d.json'
      const doc = JSON.parse(new TextDecoder().decode(archive['3D/' + manifest]))
      assert.ok(doc.floors[0].texture)
      assert.equal(doc.floors[0].material, 'steel')
      for (const area of doc.floors.filter((area) => area.texture))
        assert.ok(archive['3D/' + area.texture.uri]?.length)
    }
  })
  const browserSave = await page.evaluate(async () => {
    const studio = (await import('/src/features/facility-editor/index.ts')).useFacilityEditor()
    const floor = studio.document.floors[0]
    const original = floor.texture
    const hash = '0'.repeat(64)
    floor.texture = { hash, uri: 'textures/' + hash + '.webp' }
    try {
      return { save: (await studio.save()).status, export: (await studio.exportRuntime([])).status }
    } finally {
      floor.texture = original
    }
  })
  assert.deepEqual(browserSave, { save: 'error', export: 'error' })
  assert.equal(downloads.length, 2)
  /** 실제 편집 장면에서 반사 설정과 환경 반사가 연결되는지 검증 */
  await page.waitForFunction(() => window.floorView)
  const actual = await page.evaluate(() => {
    const { scene } = window.floorView
    const floor = scene.getObjectByName('facility-floor-surfaces').children[1]
    const shader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <project_vertex>',
      fragmentShader: '#include <common>\n#include <opaque_fragment>',
    }
    floor.material.onBeforeCompile(shader)
    return {
      strength: shader.uniforms.floorSurfaceReflectionStrength?.value,
      environment: !!floor.material.envMap,
      toneMapping: window.floorView.renderer.toneMapping,
      exposure: window.floorView.renderer.toneMappingExposure,
      environmentIntensity: scene.environmentIntensity,
    }
  })
  assert.equal(actual.strength, 0.65)
  assert.equal(actual.environment, true)
  assert.equal(actual.toneMapping, 7)
  assert.equal(actual.exposure, 1.08)
  assert.equal(actual.environmentIntensity, 0.5)
  assert.deepEqual(errors, [])
  console.log(
    'Floor materials: image registration, WebP conversion, aspect ratio, reuse, finish changes, removal, undo, malformed files and atomic GLB placement passed',
  )
} finally {
  await browser?.close()
  await server.close()
}

/** 편집기 문서를 관제 파서와 실제 반사 렌더러로 읽어 영역별 설정 및 반사 해제 검증 */
const uiRoot = path.resolve('../../total_solution/TS_UI')
const fixtureHtml = `<!doctype html><html><head><link rel="icon" href="data:,"></head><body style="margin:0"><script type="module">
import * as THREE from 'three'
import {parseFacilityDocument} from '/src/widgets/digital-twin/interior/facilityDocument.ts'
import {createFloorSurfaces} from '/src/widgets/digital-twin/floors/floorSurfaces.ts'
import {FloorReflection,floorReflectionUniforms} from '/src/widgets/digital-twin/engine/floorReflection.ts'
import {MODEL_RENDER_LAYER} from '/src/widgets/digital-twin/materials/industrialMaterials.ts'
import {createFloorSurfaces as createEditorFloors} from '/@fs/${process.cwd().replace(/\\/g, '/')}/packages/map3d/floorSurfaces.ts'
const parsed=parseFacilityDocument(${JSON.stringify(JSON.stringify(savedFinishDocument))})
const finish=parsed.floors[1].finish
window.parsedSeams=parsed.floors.map(area=>area.showSeams)
const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(1000,700);document.body.append(renderer.domElement)
const scene=new THREE.Scene();scene.background=new THREE.Color('#262f40')
scene.add(new THREE.AmbientLight(0xffffff,1.8));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(2,6,4);scene.add(light)
const camera=new THREE.PerspectiveCamera(40,1000/700,0.1,100);camera.position.set(8,6,9);camera.lookAt(0,0,0)
const viewerTextureReady=Promise.withResolvers()
const surfaces=createFloorSurfaces(0.001,viewerTextureReady.resolve);surfaces.group.rotation.x=-Math.PI/2;scene.add(surfaces.group)
for(const x of [-2.2,2.2]){const mesh=new THREE.Mesh(new THREE.BoxGeometry(1.2,1.8,1.2),new THREE.MeshStandardMaterial({color:x<0?'#fd8b26':'#4b9cdf'}));mesh.position.set(x,0.9,0);mesh.layers.enable(MODEL_RENDER_LAYER);scene.add(mesh)}
const reflection=new FloorReflection();let passes=0
const originalRender=renderer.render.bind(renderer);renderer.render=(...args)=>{passes++;return originalRender(...args)}
window.drawFloor=(enabled)=>{
  const areas=[-1,1].map((sign,index)=>({id:'preview-'+index,name:'Preview '+index,material:'tile',color:'#b3b3b3',repeatMm:1000,rotation:0,
    points:[{x:sign<0?-4500:0,y:-3000},{x:sign<0?0:4500,y:-3000},{x:sign<0?0:4500,y:3000},{x:sign<0?-4500:0,y:3000}],
    finish:{...finish,reflectionStrength:enabled&&index===0?0.9:0,reflectionBlur:0.2}}))
  surfaces.setAreas(areas);scene.updateMatrixWorld(true);passes=0;reflection.update(renderer,scene,camera);renderer.render(scene,camera)
  return {image:renderer.domElement.toDataURL(),passes,meshes:surfaces.group.children.length,textures:renderer.info.memory.textures,finish}
}
window.compareFloorAppearance=async()=>{
  renderer.toneMapping=THREE.NeutralToneMapping;renderer.toneMappingExposure=1.08
  floorReflectionUniforms.floorReflectionStrength.value=0
  const editorTextureReady=Promise.withResolvers()
  const editor=createEditorFloors(0.001,null,editorTextureReady.resolve);editor.group.rotation.x=-Math.PI/2
  const results=[]
  for(const material of ['concrete','epoxy','tile','wood','showroom-epoxy','steel']){
    for(const custom of [false,true]){
      let withoutSeams
      for(const showSeams of [false,true]){
        const area={id:'same',name:'same',material,showSeams,color:'#c9c9c9',repeatMm:1000,rotation:0,points:[{x:-4500,y:-3000},{x:4500,y:-3000},{x:4500,y:3000},{x:-4500,y:3000}],...(custom?{finish:{...finish,reflectionStrength:0}}:{})}
        surfaces.setAreas([area]);editor.setAreas([area])
        // TextureLoader는 이미지 요청을 시작한 시점에 비어 있는 Texture를 반환
        if(material==='showroom-epoxy') await Promise.all([viewerTextureReady.promise,editorTextureReady.promise])
        const a=surfaces.group.children[0].material,b=editor.group.children[0].material
        const keys=['roughness','metalness','clearcoat','clearcoatRoughness','specularIntensity','envMapIntensity']
        const settings=keys.every(key=>Math.abs((a[key]??0)-(b[key]??0))<0.000001)&&a.color.equals(b.color)
        const render=(group)=>{surfaces.group.visible=false;editor.group.visible=false;group.visible=true;renderer.render(scene,camera);const bytes=new Uint8Array(1000*700*4);renderer.getContext().readPixels(0,0,1000,700,renderer.getContext().RGBA,renderer.getContext().UNSIGNED_BYTE,bytes);return bytes}
        scene.add(editor.group);const first=render(surfaces.group),second=render(editor.group)
        let difference=0
        let seamDifference=0
        for(let i=0;i<first.length;i++){
          difference+=Math.abs(first[i]-second[i])
          if(withoutSeams) seamDifference+=Math.abs(first[i]-withoutSeams[i])
        }
        if(!showSeams) withoutSeams=first
        results.push({material,custom,showSeams,settings,seamDifference,meanPixelDifference:difference/first.length})
      }
    }
  }
  scene.remove(editor.group);editor.dispose();surfaces.group.visible=true
  return results
}
window.ready=true
</script></body></html>`
const uiServer = await createServer({
  configFile: false,
  root: uiRoot,
  cacheDir: path.join(output, 'ui-vite-cache'),
  resolve: { alias: { '@': path.join(uiRoot, 'src') }, dedupe: ['three'] },
  optimizeDeps: { noDiscovery: true, include: ['three'] },
  server: {
    host: '127.0.0.1',
    port: 0,
    hmr: false,
    watch: null,
    fs: { allow: [uiRoot, process.cwd()] },
  },
  plugins: [
    {
      name: 'floor-finish-preview',
      configureServer(server) {
        server.middlewares.use('/__floor', async (_request, response) => {
          response.setHeader('Content-Type', 'text/html')
          response.end(await server.transformIndexHtml('/__floor', fixtureHtml))
        })
      },
    },
  ],
})
try {
  await uiServer.listen()
  browser = await chromium.launch({
    headless: true,
    channel: 'msedge',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto(`${uiServer.resolvedUrls.local[0]}__floor`)
  await page.waitForFunction(() => window.ready)
  const enabled = await page.evaluate(() => window.drawFloor(true))
  await page.screenshot({ path: path.join(output, 'ui-floor-reflection.png') })
  const disabled = await page.evaluate(() => window.drawFloor(false))
  assert.deepEqual(enabled.finish, savedFinishDocument.floors[1].finish)
  assert.notEqual(enabled.image, disabled.image)
  assert(enabled.passes > disabled.passes)
  const repeated = await page.evaluate(() => {
    let result
    for (let i = 0; i < 8; i++) result = window.drawFloor(true)
    return result
  })
  assert.equal(enabled.textures, repeated.textures)
  assert.equal(repeated.meshes, 2)
  const parity = await page.evaluate(() => window.compareFloorAppearance())
  assert.deepEqual(errors, [])
  assert.deepEqual(await page.evaluate(() => window.parsedSeams), [false, true])
  assert(
    parity.every(
      ({ settings, meanPixelDifference, showSeams, seamDifference }) =>
        settings && meanPixelDifference < 1 && (!showSeams || seamDifference > 0),
    ),
    JSON.stringify(parity),
  )
  console.log(JSON.stringify({ floorAppearanceParity: parity }))
  console.log(
    JSON.stringify({
      result: '편집 문서의 관제 로딩 및 영역별 반사와 무반사 패스 생략 검증 통과',
      output,
    }),
  )
} finally {
  await browser?.close()
  await uiServer.close()
}
