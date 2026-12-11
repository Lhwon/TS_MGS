/**
 * 파일명: execution.cts
 * 설명: Blender 설정과 명세 실행 및 산출물 검증
 * 작성자: 이희원
 * 작성일자: 2026-12-11
 */
import type { GlbStep } from '../../../src/shared/desktop/glb.d.ts' with {
  'resolution-mode': 'import',
}

import type { Operation, MeshPart, Dimensions } from './types.cjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { discover, probe, runBlender } from './blender.cjs'
import { verifyGlb } from './validation.cjs'

/** 설치 환경의 ASAR 외부에서 실행할 모델링 스크립트 경로 반환 */
export const script = (
  name: 'generate_glb.py' | 'analyze_geometry.py' | 'preview.py' | 'compare_views.py',
) =>
  path.join(
    __dirname.replace(/([\\/])app\.asar([\\/]|$)/, '$1app.asar.unpacked$2'),
    '../../../electron/ai/glb/scripts',
    name,
  )
export const blenderArgs = [
  '--background',
  '--factory-startup',
  '--disable-autoexec',
  '--python-exit-code',
  '1',
  '--threads',
  '4',
  '--python',
]

/** 사용자별 Blender 실행 파일 설정 관리 */
export const blenderSettings = (userData: string) => {
  const settingsPath = path.join(userData, 'blender.json')
  /** 저장된 경로 또는 자동 탐색 결과 반환 */
  const configuration = async () => {
    const saved = await fs
      .readFile(settingsPath, 'utf8')
      .then(JSON.parse)
      .catch(() => ({}))
    return typeof saved.path === 'string' ? saved.path : await discover()
  }

  /** 설치된 버전과 실행 가능 여부 조회 */
  const status = async () => {
    const executable = await configuration()
    if (!executable)
      return { path: null, version: null, error: 'Blender가 설치되어 있지 않습니다.' }
    try {
      return await probe(executable)
    } catch (error) {
      return {
        path: executable,
        version: null,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /** 검증을 마친 실행 파일 경로 저장 */
  const configure = async (file: string) => {
    const installed = await probe(file)
    const temporary = settingsPath + '.' + randomUUID()
    await fs.mkdir(userData, { recursive: true })
    try {
      await fs.writeFile(temporary, JSON.stringify({ path: installed.path }), { flag: 'wx' })
      await fs.rename(temporary, settingsPath)
    } finally {
      await fs.unlink(temporary).catch(() => {})
    }
    return installed
  }

  return { configuration, status, configure }
}
/** 격리된 폴더에서 명세 실행 후 검증한 GLB 및 연산 기록 반환 */
export const execute = async (
  spec: { expectedDimensions: Dimensions },
  directory: string,
  executable: string,
  signal: AbortSignal,
  progress: (state: GlbStep) => void,
  scale = '',
) => {
  const input = path.join(directory, 'specification.json')
  const output = path.join(directory, 'model.glb')
  await fs.writeFile(input, JSON.stringify(spec), { flag: 'wx' })

  progress('generating')
  const log = await runBlender(
    executable,
    [
      ...blenderArgs,
      script('generate_glb.py'),
      '--',
      input,
      output,
      'partial',
      ...(scale ? [scale] : []),
    ],
    { cwd: directory, signal, progress },
  )
  await fs.writeFile(path.join(directory, 'blender.log'), log)
  signal.throwIfAborted()
  progress('validating')
  const measured = await verifyGlb(output, spec)
  const {
    operations,
    parts,
    warnings = [],
  }: { operations: Operation[]; parts: MeshPart[]; warnings?: string[] } = JSON.parse(
    await fs.readFile(path.join(directory, 'model.json'), 'utf8'),
  )
  measured.warnings.push(...warnings)
  for (const { object, operation } of operations.filter(({ ineffective }) => ineffective))
    measured.warnings.push(object + ' · ' + operation + ' 연산으로 형상이 바뀌지 않았습니다.')
  const digest = createHash('sha256')
    .update(await fs.readFile(output))
    .digest('hex')
  return { output, measured, operations, parts, digest }
}
