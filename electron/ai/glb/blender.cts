/**
 * 파일명: blender.cts
 * 설명: Blender 설치 탐색, 버전 확인 및 제한된 백그라운드 실행
 * 작성자: 이희원
 * 작성일자: 2026-12-07
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { report } from '../diagnostics.cjs'
import { spawn } from 'node:child_process'

/** 표준 출력의 마지막 구간을 보관하고 취소와 시간 초과 시 프로세스 트리 종료 */
const runBlender = (
  executable: string,
  args: string[],
  {
    signal,
    timeout = 120000,
    cwd,
    progress,
  }: {
    signal?: AbortSignal
    timeout?: number
    cwd?: string
    progress?: (state: 'exporting') => void
  } = {},
) =>
  new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Error('Blender 작업을 취소했습니다.'))
      return
    }
    const windows = process.platform === 'win32'
    const child = spawn(executable, args, {
      cwd,
      windowsHide: true,
      shell: false,
      detached: !windows,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: '' },
    })
    report('Blender 시작 · 제한 ' + timeout / 1000 + '초')
    let log = ''
    let pending = ''
    let failure: Error | undefined
    let timer: NodeJS.Timeout
    /** 외부 프로세스 종료 처리 */
    const stop = (reason: string) => {
      if (failure) return
      failure = new Error(reason)
      if (!child.pid) return
      if (windows && process.env.SystemRoot) {
        const killer = spawn(
          path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'],
          { windowsHide: true, stdio: 'ignore', shell: false },
        )
        killer.on('error', () => child.kill('SIGKILL'))
        killer.on('exit', (code) => {
          if (code && child.exitCode === null) child.kill('SIGKILL')
        })
      } else {
        try {
          process.kill(windows ? child.pid : -child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
    }
    /** 진행 중인 요청 취소 */
    const cancel = () => stop('Blender 작업을 취소했습니다.')
    /** 진단 출력의 허용 분량만 누적 */
    const append = (chunk: string) => {
      if (chunk.trim())
        report('Blender · ' + chunk.trim().replace(/[A-Za-z]:[\\/][^\r\n]*/g, '[경로 생략]'))
      log = (log + chunk).slice(-18000)
    }
    child.stderr.setEncoding('utf8').on('data', append)
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      append(chunk)
      const lines = (pending + chunk).split('\n')
      pending = (lines.pop() ?? '').slice(-2000)
      for (const entry of lines) {
        if (entry.trimEnd() === 'TS_MGS_GLB exporting') progress?.('exporting')
      }
    })
    child.once('error', (error) => {
      failure ??= error
    })
    child.once('close', (code) => {
      report('Blender 종료 · 코드 ' + code)
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (failure || code !== 0) {
        const error = failure ?? Error('Blender 실행에 실패했습니다 (' + code + ').')
        reject(Object.assign(error, { log }))
      } else resolve(log)
    })
    timer = setTimeout(() => stop('Blender 실행 제한 시간이 초과되었습니다.'), timeout)
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
  })

/** PATH와 설치 디렉터리의 Blender 후보 검색 */
const discover = async () => {
  const windows = process.platform === 'win32'
  const name = windows ? 'blender.exe' : 'blender'
  const candidates = (process.env.PATH ?? '')
    .split(path.delimiter)
    .filter((entry) => path.isAbsolute(entry))
    .map((entry) => path.join(entry, name))
  for (const root of new Set(
    [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(
      (value): value is string => !!value,
    ),
  )) {
    const vendor = path.join(root, 'Blender Foundation')
    const directories = await fs.readdir(vendor, { withFileTypes: true }).catch(() => [])
    for (const entry of directories
      .filter((item) => item.isDirectory())
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })))
      candidates.push(path.join(vendor, entry.name, name))
  }
  if (process.platform === 'darwin')
    candidates.push('/Applications/Blender.app/Contents/MacOS/Blender')
  for (const file of candidates) if ((await fs.stat(file).catch(() => null))?.isFile()) return file
  return null
}

/** 사용자가 선택한 실행 파일과 지원 버전 확인 */
const probe = async (executable: string | null, signal?: AbortSignal) => {
  if (
    !executable ||
    !path.isAbsolute(executable) ||
    !/^blender(?:\.exe)?$/i.test(path.basename(executable)) ||
    !(await fs.stat(executable)).isFile()
  )
    throw new Error('Blender 실행 파일을 선택하세요.')
  const output = await runBlender(executable, ['--version'], { signal, timeout: 10000 })
  const match = /^Blender (\d+)\.(\d+)(?:\.(\d+))?/m.exec(output)
  if (!match || Number(match[1]) < 4 || (Number(match[1]) === 4 && Number(match[2]) < 2))
    throw new Error('Blender 4.2 이상이 필요합니다.')
  return { path: executable, version: match[0].slice(8) }
}

export { runBlender, discover, probe }
