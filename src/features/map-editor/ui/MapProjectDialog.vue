<!--
  파일명: MapProjectDialog.vue
  설명: 기존 MGS 프로젝트와 AGV, SITE, ACS 선택 및 폴더 생성과 복사
  작성자: 이희원
  작성일자: 2026-12-11
-->
<script setup lang="ts">
import { confirmAction, notify, userMessage } from '@/shared/lib/feedback.ts'
import { mdiContentCopy, mdiPlus } from '@mdi/js'
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import type { MapProjectList, MapProjectSelection } from '@/shared/desktop/bridge.d.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'
import ToolButton from '@/shared/ui/ToolButton.vue'
import FormField from '@/shared/ui/FormField.vue'

type FolderKind = keyof MapProjectSelection

const props = defineProps<{
  busy: boolean
  saving?: boolean
  choose: (selection?: MapProjectSelection | 'recent') => Promise<boolean>
}>()
const open = defineModel<boolean>({ required: true })

// 원본 Project Selection의 항목 순서와 생성 창 제목
const rows = [
  { key: 'project', label: 'PJT', title: '프로젝트' },
  { key: 'agv', label: 'AGV', title: 'AGV 유형' },
  { key: 'site', label: 'SITE', title: 'SITE' },
  { key: 'rcs', label: 'ACS', title: 'ACS' },
] as const

// 현재 선택과 생성 중인 이름을 분리하여 취소 시 이전 값 유지
const catalog = shallowRef<MapProjectList>()
const selection = reactive<MapProjectSelection>({ project: '', agv: '', site: '', rcs: '' })
const editing = ref(false)
const kind = ref<FolderKind>('project')
const source = ref('')
const name = ref('')
const loading = ref(true)
const error = ref('')

// 선택한 상위 폴더에 속하는 하위 목록만 표시
const locked = computed(() => loading.value || props.busy)
const project = computed(() =>
  catalog.value?.projects.find((item) => item.name === selection.project),
)
const agv = computed(() => project.value?.agvs.find((item) => item.name === selection.agv))
const choices = computed(() => ({
  project: catalog.value?.projects.map((item) => item.name) ?? [],
  agv: project.value?.agvs.map((item) => item.name) ?? [],
  site: agv.value?.sites ?? [],
  rcs: project.value?.rcs ?? [],
}))
const enabled = computed(() => ({
  project: !!catalog.value,
  agv: !!project.value,
  site: !!agv.value,
  rcs: !!project.value,
}))
const title = computed(() => {
  const row = rows.find((item) => item.key === kind.value)!
  const label = kind.value === 'project' ? row.title : row.label
  return source.value ? `${label} 복사 · ${source.value}` : `새 ${row.title} 이름`
})
const parent = computed(
  () =>
    ({
      project: source.value ? '' : '새 프로젝트 이름을 입력해 주세요.',
      agv: selection.project + '\\GS\\',
      site: selection.project + '\\GS\\' + selection.agv + '\\SITE\\',
      rcs: selection.project + '\\RCS\\',
    })[kind.value],
)

/** 상위 항목을 바꾸면 원본 MGS와 같이 하위 목록의 마지막 항목 선택 */
const select = (key: FolderKind, value: string) => {
  selection[key] = value
  if (key === 'project') {
    selection.agv = choices.value.agv.at(-1) ?? ''
    selection.rcs = choices.value.rcs.at(-1) ?? ''
  }
  if (key === 'project' || key === 'agv') selection.site = choices.value.site.at(-1) ?? ''
  error.value = ''
}

/** 파일 작업 실패 원인에서 내부 통신 접두어 제거 */
const report = (cause: unknown) => {
  error.value = userMessage(
    cause,
    '프로젝트를 처리할 수 없습니다. 선택한 폴더와 접근 권한을 확인해 주세요.',
  )
}

/** 항목별 신규 생성 또는 복사 이름 입력 창 초기화 */
const edit = (key: FolderKind, copy = false) => {
  kind.value = key
  source.value = copy ? selection[key] : ''
  name.value = ''
  error.value = ''
  editing.value = true
}

/** 생성 또는 복사를 마친 폴더를 갱신된 목록에서 선택 */
const create = async () => {
  const desktop = window.desktop
  if (locked.value || !desktop?.createMapFolder || !desktop.listMapProjects) return
  if (
    source.value &&
    !(await confirmAction({
      title: '프로젝트 데이터 복사',
      message: source.value + '의 데이터를 ' + name.value + '에 복사하시겠습니까?',
      action: '복사',
    }))
  )
    return
  if (!editing.value || locked.value) return
  loading.value = true
  error.value = ''
  try {
    const created = await desktop.createMapFolder({
      kind: kind.value,
      project: selection.project,
      agv: selection.agv,
      name: name.value,
      source: source.value || undefined,
    })
    catalog.value = await desktop.listMapProjects()
    select(kind.value, created)
    editing.value = false
    notify(source.value ? '프로젝트 데이터를 복사했습니다.' : '폴더를 만들었습니다.')
  } catch (cause) {
    report(cause)
  } finally {
    loading.value = false
  }
}

/** 네 항목 확인 후 선택한 지도 열기 또는 기존 외부 폴더 탐색 */
const apply = async (target?: MapProjectSelection | 'recent') => {
  if (locked.value || editing.value) return
  if (target && target !== 'recent') {
    const missing = rows.find(({ key }) => !target[key])
    if (missing) {
      error.value = `${missing.label} 항목을 선택해 주세요.`
      return
    }
  }
  error.value = ''
  try {
    if (await props.choose(target)) open.value = false
  } catch (cause) {
    report(cause)
  }
}

// 최근 프로젝트의 유효한 선택값만 표시하고 Open 명령 전까지 지도 로딩 보류
onMounted(async () => {
  try {
    catalog.value = await window.desktop?.listMapProjects?.()
    const recent = catalog.value?.recent
    if (recent) {
      for (const { key } of rows)
        if (choices.value[key].includes(recent[key])) select(key, recent[key])
    }
  } catch (cause) {
    report(cause)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <AppDialog
    v-model="open"
    title="프로젝트 선택"
    max-width="460"
    card-test-id="map-project-dialog"
    :close-disabled="busy || editing"
    :apply-label="saving ? '저장 위치 선택' : '열기'"
    apply-icon="mgs:folder"
    apply-test-id="map-project-apply"
    :apply-disabled="locked"
    :apply-loading="busy"
    @apply="apply({ ...selection })"
  >
    <v-sheet
      color="transparent"
      class="d-flex flex-column ga-2"
    >
      <FormField
        v-for="row in rows"
        :key="row.key"
        v-slot="{ id }"
        :label="row.label"
        :label-width="48"
        layout="auto"
      >
        <v-sheet
          class="project-choice"
          color="transparent"
        >
          <v-select
            :id="id"
            class="min-w-0"
            :model-value="selection[row.key]"
            :items="['', ...choices[row.key]]"
            :disabled="locked || !enabled[row.key]"
            :data-testid="'map-project-' + row.key"
            density="compact"
            hide-details
            @update:model-value="select(row.key, $event)"
          >
            <template
              v-if="row.key === 'project'"
              #append-item
            >
              <v-divider />
              <v-list-item
                prepend-icon="mgs:folder"
                title="폴더 직접 선택"
                subtitle="RCS / MAP"
                @click="apply()"
              />
            </template>
          </v-select>
          <ToolButton
            :label="row.label + ' 새로 만들기'"
            :icon="mdiPlus"
            :data-testid="'new-' + row.key"
            :disabled="locked || !enabled[row.key]"
            @click="edit(row.key)"
          />
          <ToolButton
            v-if="row.key !== 'site'"
            :label="row.label + ' 복사'"
            :icon="mdiContentCopy"
            :data-testid="'copy-' + row.key"
            :disabled="locked || !selection[row.key]"
            @click="edit(row.key, true)"
          />
        </v-sheet>
      </FormField>
      <v-btn
        v-if="catalog?.external"
        size="small"
        variant="text"
        :title="catalog.external"
        text="최근 폴더"
        data-testid="map-project-recent"
        :disabled="locked"
        @click="apply('recent')"
      />
      <v-alert
        v-if="error && !editing"
        type="error"
        variant="tonal"
        density="compact"
        :text="error"
      />
    </v-sheet>
  </AppDialog>

  <AppDialog
    v-model="editing"
    :title="title"
    max-width="440"
    :close-disabled="loading"
    card-test-id="map-folder-dialog"
    :apply-label="source ? '복사' : '만들기'"
    apply-test-id="map-folder-create"
    :apply-loading="loading"
    :apply-disabled="!name.trim()"
    @apply="create"
    @update:model-value="error = ''"
  >
    <div class="d-flex align-center ga-2 mb-2">
      <span class="text-medium-emphasis text-body-2 text-break">{{ parent }}</span>
      <v-spacer />
      <v-btn
        text="지우기"
        :disabled="loading"
        @click="name = ''"
      />
    </div>
    <v-text-field
      v-model="name"
      data-testid="map-folder-name"
      :aria-label="title"
      :disabled="loading"
      hide-details
      autofocus
      maxlength="255"
      @keydown.enter.prevent="create"
    />
    <v-alert
      v-if="error"
      type="error"
      variant="tonal"
      density="compact"
      :text="error"
    />
  </AppDialog>
</template>

<style scoped lang="scss">
// 복사 기능이 없는 행에서도 선택 필드와 추가 버튼의 동일한 열 유지
.project-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, var(--studio-button));
  align-items: center;
  gap: var(--space-2);
}
</style>
