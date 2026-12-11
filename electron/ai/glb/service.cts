/**
 * 파일명: service.cts
 * 설명: 모델링 요청 분기, 명세 수정, Blender 작업 대기열 및 결과 수명 관리
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import type {
  GlbStep,
  GlbTurn,
  GlbPreview,
  GlbResult,
} from '../../../src/shared/desktop/glb.d.ts' with { 'resolution-mode': 'import' }

import fs from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { requestJson } from '../ollama.cjs'
import { probe } from './blender.cjs'
import { blenderSettings, execute } from './execution.cjs'
import { createInference } from './inference.cjs'
import { validId, validateTurn, resolveIntent, type Artifact } from './intent.cjs'
import { validateSpecification } from './specification.cjs'
import { privateEndpoint } from './geometry.cjs'
import { planDesign } from './planning.cjs'
import { reviewDesign } from './review.cjs'

interface ServiceOptions {
  request: typeof requestJson
  defaultModel: string
  userData: string
  getOllamaAddress?: () => string
}
/** 렌더러에 반환할 이름을 안전한 GLB 파일명으로 정규화 */
const filename = (name: string) => {
  const safe = name
    .normalize('NFC')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\p{Cc}/gu, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return (
    (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(safe)
      ? '_' + safe
      : safe || 'AI-model') + '.glb'
  )
}

/** 생성 요청 관리와 Electron의 명시적 저장 및 카탈로그 등록 경계를 제공하는 서비스 */
export const createGlbService = ({
  request,
  defaultModel,
  userData,
  getOllamaAddress,
}: ServiceOptions) => {
  const jobs = new Map<string, AbortController>()
  const results = new Map<string, Artifact>()
  const pending = new Set<Promise<void>>()
  let tail = Promise.resolve()
  let disposed = false
  let activeProbe: AbortController | undefined

  const { configuration, status, configure } = blenderSettings(userData)

  /** 종료 시 프로세스 및 임시 경로 정리까지 대기할 완료 신호 등록 */
  const finishing = () => {
    const done = Promise.withResolvers<void>()
    pending.add(done.promise)
    return () => {
      pending.delete(done.promise)
      done.resolve()
    }
  }

  /** 격리된 테스트 명세로 Blender 실행과 GLB 검증 확인 */
  const test = async () => {
    if (disposed || jobs.size || activeProbe)
      throw Error('현재 실행 중인 Blender 작업을 완료해 주세요.')
    const controller = new AbortController()
    activeProbe = controller
    const finish = finishing()
    let directory
    try {
      const installed = await probe(await configuration(), controller.signal)
      directory = await fs.mkdtemp(path.join(tmpdir(), 'ts-mgs-blender-test-'))
      const spec = validateSpecification({
        schemaVersion: 1,
        name: 'Blender connection test',
        description: '검증 큐브',
        unit: 'meter',
        coordinateSystem: 'Z_UP',
        assumptions: [],
        expectedDimensions: { width: 1, depth: 1, height: 1 },
        materials: [],
        objects: [{ id: 'test', type: 'box', dimensions: [1, 1, 1] }],
      })
      await execute(spec, directory, installed.path, controller.signal, () => {})
      return installed
    } finally {
      try {
        if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 })
      } finally {
        activeProbe = undefined
        finish()
      }
    }
  }

  /** 만료되지 않은 결과 반환 */
  const readResult = (id: string) => {
    const result = validId(id) && results.get(id)
    if (!result) throw Error('생성 결과가 만료되었습니다. 모델을 다시 생성하세요.')
    return result
  }

  /** 결과 만료 시 해당 작업의 임시 파일 정리 */
  const erase = async (result: Artifact) => {
    results.delete(result.info.id)
    await fs
      .rm(result.directory, { recursive: true, force: true, maxRetries: 3 })
      .catch(console.error)
  }

  /** 요청 판별 후 Blender 작업을 직렬 실행하고 성공 결과만 등록 */
  const turn = async (
    payload: GlbTurn,
    postProgress: (event: { id: string; state: GlbStep }) => void,
  ): Promise<GlbResult | null> => {
    if (disposed) throw Error('TS_MGS가 종료 중입니다.')

    const submittedImages = validateTurn(payload, jobs)
    if (jobs.size >= 4) throw Error('GLB 작업 대기열이 가득 찼습니다.')
    const controller = new AbortController()
    const duration = 300000
    const deadline = Date.now() + duration
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(duration)])
    const started = Date.now()

    const inference = createInference(request, deadline)
    const { metrics, modelRequest } = inference
    const progress = (state: GlbStep) => {
      metrics.stages.push({ state, ms: Date.now() - started })
      if (!signal.aborted) postProgress({ id: payload.id, state })
    }
    jobs.set(payload.id, controller)
    const finish = finishing()
    const model = payload.model ?? defaultModel
    let directory
    let committed = false
    try {
      progress('routing')
      const intent = await resolveIntent(
        payload,
        submittedImages,
        results,
        model,
        modelRequest,
        signal,
      )
      if (!intent) return null
      if (activeProbe) throw Error('Blender 설정 테스트가 완료된 뒤 다시 시도하세요.')
      const { references, source, prompt } = intent
      const visionAddress = getOllamaAddress?.()
      if (references.length && visionAddress) {
        try {
          privateEndpoint(visionAddress)
        } catch {
          throw Error('사진을 Ollama에 보내려면 사내망 또는 루프백 서버 주소를 사용하세요.')
        }
      }
      const installed = await probe(await configuration(), signal).catch((cause) => {
        if (signal.aborted) throw cause
        throw Error('Blender 설정에서 4.2 이상 실행 파일을 연결하세요. ' + cause.message)
      })
      progress('queued')
      const run = tail.then(async () => {
        signal.throwIfAborted()
        directory = await fs.mkdtemp(path.join(tmpdir(), 'ts-mgs-glb-'))

        const context = {
          intent,
          request,
          signal,
          model,
          inference,
          progress,
          directory,
          installed,
          submittedImages,
          visionAddress,
          deadline,
        }
        const design = await planDesign(context)
        const { reference, plan, photos, modelingPhotos } = design
        const { spec, current, assessment } = await reviewDesign(context, design)
        signal.throwIfAborted()
        const record: GlbResult = {
          id: randomUUID(),
          specificationId: randomUUID(),
          previous: source?.info.id,
          name: spec.name,
          fileName: filename(spec.name),
          description: spec.description,
          assumptions: spec.assumptions,
          iso: current.images.iso,
          photos: photos.length
            ? photos.map((photo: NonNullable<GlbResult['photos']>[number]) => ({
                ...photo,
                used: modelingPhotos.has(photo.index),
              }))
            : undefined,
          visual: current.visual,
          review: assessment.review,
          ...current.measured,
        }
        const artifact = {
          directory,
          output: current.output,
          digest: current.digest,
          images: current.images,
          neutral: current.neutral,
          metrics,
          info: record,
          spec,
          reference,
          referenceImages: references,
          originalPrompt: source?.originalPrompt ?? prompt,
          plan,
          assessment,
          operations: current.operations,
          revisionRequest: source ? payload.prompt : undefined,
          parts: current.parts,
        }
        results.set(record.id, artifact)
        committed = true
        if (results.size > 8) {
          const oldest = results.values().next().value
          if (oldest) await erase(oldest)
        }
        return record
      })
      tail = run.then(
        () => {},
        () => {},
      )
      return await run
    } catch (error) {
      if (controller.signal.aborted) throw Error('GLB 작업을 취소했습니다.', { cause: error })
      if (signal.aborted) throw Error('GLB 작업 제한 시간이 초과되었습니다.', { cause: error })
      if (error instanceof Error && 'log' in error && typeof error.log === 'string' && error.log) {
        const lines = error.log.trim().split(/\r?\n/)
        const detail = lines.findLast((line) => /(?:ValueError|RuntimeError):/.test(line))
        throw Error(error.message + ' ' + (detail ?? lines.slice(-5).join(' ')).slice(0, 800), {
          cause: error,
        })
      }
      throw error
    } finally {
      try {
        if (directory && !committed)
          await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 })
      } finally {
        jobs.delete(payload.id)
        finish()
      }
    }
  }

  return {
    turn,
    status,
    configure,
    test,
    cancel: (id: string) => {
      if (validId(id)) jobs.get(id)?.abort()
    },
    read: async (id: string): Promise<GlbPreview> => {
      const { output, images, neutral, referenceImages } = readResult(id)
      return {
        bytes: Uint8Array.from(await fs.readFile(output)).buffer,
        images,
        neutral,
        references: referenceImages,
      }
    },
    file: readResult,
    dispose: async () => {
      disposed = true
      activeProbe?.abort()
      for (const controller of jobs.values()) controller.abort()
      await Promise.all([...pending])
      await Promise.all([...results.values()].map(erase))
    },
  }
}
