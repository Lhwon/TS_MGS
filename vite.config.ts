/**
 * 파일명: vite.config.ts
 * 설명: 화면 컴파일과 개발 도구 및 상대 자산 경로를 구성하는 빌드 설정
 * 작성자: 이희원
 * 작성일자: 2026-11-16
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import VueDevTools from 'vite-plugin-vue-devtools'
const { aiStatus, aiPropose, aiAnalyzeDrawing, withDiagnostics } = createRequire(import.meta.url)(
  './dist-electron/ai-service.cjs',
)
/** 개발 화면에서 같은 출처로 AI 상태와 작업 제안을 요청하는 통신 어댑터 구성 */
const aiDevelopmentApi = (): Plugin => ({
  name: 'mgs-ai-development-api',
  configureServer: (server) => {
    server.middlewares.use('/api/assistant', async (request, response) => {
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      response.setHeader('Content-Type', 'application/json; charset=utf-8')
      // 다른 웹 페이지의 폼이나 교차 출처 요청에서 로컬 추론이 시작되지 않도록 제한
      const { origin, host } = request.headers
      const protocol = server.config.server.https ? 'https://' : 'http://'
      if (
        request.headers['sec-fetch-site'] === 'cross-site' ||
        (origin !== undefined && origin !== protocol + host)
      ) {
        response.statusCode = 403
        response.end(JSON.stringify({ error: '동일 출처에서만 사용할 수 있습니다.' }))
        return
      }
      try {
        const [pathname, search] = (request.url ?? '').split('?', 2)
        if (request.method === 'GET' && pathname === '/status') {
          const query = new URLSearchParams(search)
          const model = query.get('model')
          const detail = model && model.length <= 200 ? model : query.get('features') === '1'
          response.end(JSON.stringify(await aiStatus(undefined, detail)))
          return
        }
        if (request.method !== 'POST' || !['/propose', '/drawing'].includes(request.url ?? '')) {
          response.statusCode = 404
          response.end(JSON.stringify({ error: '지원하지 않는 AI 요청입니다.' }))
          return
        }
        if (
          request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
          'application/json'
        ) {
          response.statusCode = 415
          response.end(JSON.stringify({ error: 'JSON 요청이 필요합니다.' }))
          return
        }
        request.setEncoding('utf8')
        let body = ''
        for await (const chunk of request) {
          body += chunk.toString()
          if (body.length > (request.url === '/drawing' ? 2500000 : 400000))
            throw new Error('AI 요청 범위가 너무 큽니다.')
        }
        if (request.headers.accept === 'application/x-ndjson') {
          response.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
          /** 동일한 요청 스트림에 진단과 답변을 별도 이벤트로 전달 */
          const write = (entry: { text?: string; diagnostic?: string }) => {
            if (!controller.signal.aborted && !response.writableEnded)
              response.write(JSON.stringify(entry) + '\n')
          }
          const payload = JSON.parse(body)
          const result = await withDiagnostics(
            (diagnostic: string) => write({ diagnostic }),
            () =>
              request.url === '/drawing'
                ? aiAnalyzeDrawing(payload, controller.signal)
                : aiPropose(payload, controller.signal, (text: string) => write({ text })),
          )
          response.end(JSON.stringify({ result }) + '\n')
          return
        }
        response.end(
          JSON.stringify(
            await (request.url === '/drawing' ? aiAnalyzeDrawing : aiPropose)(
              JSON.parse(body),
              controller.signal,
            ),
          ),
        )
      } catch (error) {
        if (controller.signal.aborted) return
        if (!response.headersSent) response.statusCode = 400
        response.end(
          JSON.stringify({ error: error instanceof Error ? error.message : 'AI 요청 실패' }),
        )
      }
    })
  },
})
export default defineConfig({
  plugins: [vue(), VueDevTools(), aiDevelopmentApi()],
  base: './',
  // 개발 환경에서 첫 답변을 표시할 때 의존성 재번들로 채팅이 초기화되는 문제 방지
  optimizeDeps: { include: ['markdown-it'] },
  resolve: {
    dedupe: ['three'],
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { host: '127.0.0.1' },
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // 문서 정규화에 동기 참조되는 내장 GLB를 앱 변경과 독립적으로 캐싱
            { name: 'cargo', test: /map3d[\\/]cargo-models\.ts$/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]build/ },
            { name: 'vuetify', test: /node_modules[\\/]vuetify[\\/]/ },
            { name: 'vue', test: /node_modules[\\/](@vue|vue|pinia)[\\/]/ },
          ],
        },
      },
    },
  },
})
