<!--
  파일명: AssistantMarkdown.vue
  설명: AI 응답의 마크다운 구조와 좁은 채팅 영역의 본문 배치
  작성자: 이희원
  작성일자: 2026-12-15
-->
<script lang="ts">
import type { MarkdownIt } from 'markdown-it'

// 작업 화면이 시작할 때 로드하지 않고 첫 답변부터 공유할 마크다운 파서
let parser: Promise<MarkdownIt> | undefined

/**
 * 마크다운 파서를 지연 로드하고 채팅에 웹 링크 및 이미지 설명 표시
 * @returns 응답 마크다운을 변환하는 파서
 */
const loadParser = () =>
  (parser ??= import('markdown-it')
    .then(({ default: Markdown }) => {
      const markdown = new Markdown({ html: false, breaks: true, linkify: true })
      markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
      markdown.validateLink = (href) => {
        if (!/^https?:\/\//i.test(href)) return false
        try {
          const url = new URL(href)
          return !url.username && !url.password
        } catch {
          return false
        }
      }
      markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
        tokens[index].attrSet('target', '_blank')
        tokens[index].attrSet('rel', 'noopener noreferrer')
        return renderer.renderToken(tokens, index, options)
      }
      markdown.renderer.rules.image = (tokens, index) =>
        markdown.utils.escapeHtml(tokens[index].content)
      return markdown
    })
    .catch((error: unknown) => {
      parser = undefined
      throw error
    }))
</script>

<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { notify, userMessage } from '@/shared/lib/feedback.ts'

const props = defineProps<{ content: string }>()
const emit = defineEmits<{ formatted: [] }>()

const markdown = shallowRef<MarkdownIt>()

// 대화 기록의 원문은 유지하고 화면용 마크다운만 변환
const html = computed(() => markdown.value?.render(props.content).trimEnd())

/**
 * 데스크톱에서 사용자가 선택한 링크를 현재 편집 화면 밖에서 열기
 * @param event 일반 또는 가운데 버튼 링크 클릭
 */
const openDesktopLink = async (event: MouseEvent) => {
  const desktop = window.desktop
  if (!desktop || event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1))
    return

  // 분리 창에서 생성된 링크도 태그 이름으로 식별
  const link = event
    .composedPath()
    .find((node): node is HTMLAnchorElement => 'localName' in node && node.localName === 'a')
  const href = link?.getAttribute('href')
  if (!href) return

  event.preventDefault()
  try {
    if (!desktop.openAssistantLink) throw new Error('앱을 다시 실행한 뒤 링크를 열어 주세요.')
    await desktop.openAssistantLink(href)
  } catch (error) {
    notify(userMessage(error, '링크를 열 수 없습니다. 기본 브라우저를 확인해 주세요.'), true)
  }
}

onMounted(async () => {
  try {
    markdown.value = await loadParser()
    emit('formatted')
  } catch {
    // 파서 로드가 실패해도 답변 원문 표시
  }
})
</script>

<template>
  <!-- 원본 HTML을 비활성화한 마크다운 결과 표시 -->
  <div
    v-if="html !== undefined"
    class="assistant-markdown text-body-2"
    v-html="html"
    @click="openDesktopLink"
    @auxclick="openDesktopLink"
  />
  <p
    v-else
    class="assistant-markdown-plain ma-0 text-body-2"
  >
    {{ content }}
  </p>
</template>

<style scoped lang="scss">
.assistant-markdown-plain {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.assistant-markdown {
  min-width: 0;
  overflow-wrap: anywhere;

  :deep(a) {
    color: var(--accent);
    text-decoration: underline;
    text-underline-offset: 0.15em;
  }

  :deep(:where(p, ul, ol, blockquote, pre, table, hr)) {
    margin-block: 0 var(--space-2);
  }

  :deep(:where(h1, h2, h3, h4, h5, h6)) {
    margin-block: var(--space-3) var(--space-1);
    font-size: 1em;
    font-weight: 700;
    line-height: 1.4;
  }

  :deep(:where(h1, h2)) {
    font-size: 1.15em;
  }

  :deep(:where(ul, ol)) {
    padding-inline-start: 1.5em;
  }

  :deep(:where(li + li)) {
    margin-block-start: var(--space-1);
  }

  :deep(blockquote) {
    border-inline-start: 2px solid var(--border);
    padding-inline-start: var(--space-2);
    color: var(--text-secondary);
  }

  :deep(:where(code, pre)) {
    background: var(--surface-muted);
    border-radius: var(--space-1);
  }

  :deep(:not(pre) > code) {
    padding-inline: var(--space-1);
  }

  :deep(pre) {
    padding: var(--space-2);
    overflow-x: auto;
    overflow-wrap: normal;
    white-space: pre;
  }

  :deep(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
  }

  :deep(:where(th, td)) {
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--border);
    text-align: start;
  }

  :deep(th) {
    background: var(--surface-muted);
  }

  :deep(hr) {
    border: 0;
    border-block-start: 1px solid var(--border);
  }

  > :deep(:first-child) {
    margin-block-start: 0;
  }

  > :deep(:last-child) {
    margin-block-end: 0;
  }
}
</style>
