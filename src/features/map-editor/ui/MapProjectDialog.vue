<!--
  ● 파일명: MapProjectDialog.vue
  ● 설명: 기존 MGS 프로젝트와 AGV, SITE, ACS 선택 및 폴더 생성과 복사
  ● 작성자: 이희원
  ● 작성일자: 2026-12-11
-->
<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import type { MapProjectList, MapProjectSelection } from '@/shared/desktop/bridge.d.ts'
import AppDialog from '@/shared/ui/AppDialog.vue'
import FormField from '@/shared/ui/FormField.vue'

type FolderKind = keyof MapProjectSelection

const props = defineProps<{
  busy: boolean
  choose: (selection?: MapProjectSelection | 'recent') => Promise<boolean>
}>()
const open = defineModel<boolean>({ required: true })

// 원본 Project Selection의 항목 순서와 생성 창 제목
const rows = [
  { key: 'project', label: 'PJT', title: 'Project' },
  { key: 'agv', label: 'AGV', title: 'AGV Type' },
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
  return source.value ? `■ ${label} Data Copy (${source.value})` : `■ New ${row.title} Name`
})
const parent = computed(
  () =>
    ({
      project: source.value ? '' : '※ Project must be generated',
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
  const message = cause instanceof Error ? cause.message : String(cause)
  error.value = message.replace(/^Error invoking remote method '[^']+': Error: /, '')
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
  if (source.value && !window.confirm('Do you want to copy the project?')) return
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
      error.value = `Please select ${missing.label}.`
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
    title="■ Project Selection"
    max-width="405"
    card-test-id="map-project-dialog"
    :close-disabled="busy || editing"
    :show-footer="false"
  >
    <template #title-actions>
      <v-btn
        text="Open"
        size="small"
        variant="outlined"
        prepend-icon="mgs:folder"
        data-testid="map-project-apply"
        :disabled="locked"
        :loading="busy"
        @click="apply({ ...selection })"
      />
    </template>

    <v-sheet
      color="transparent"
      class="d-flex flex-column ga-2 px-1"
    >
      <FormField
        v-for="row in rows"
        :key="row.key"
        v-slot="{ id }"
        :label="row.label + ' :'"
        :label-width="45"
      >
        <v-sheet
          class="d-flex align-center ga-2"
          color="transparent"
        >
          <v-select
            :id="id"
            class="flex-1-1-0 min-w-0"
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
          <v-btn
            text="New"
            width="50"
            min-width="50"
            size="small"
            :data-testid="'new-' + row.key"
            :disabled="locked || !enabled[row.key]"
            @click="edit(row.key)"
          />
          <v-btn
            v-if="row.key !== 'site'"
            text="Copy"
            width="50"
            min-width="50"
            size="small"
            :data-testid="'copy-' + row.key"
            :disabled="locked || !selection[row.key]"
            @click="edit(row.key, true)"
          />
          <v-sheet
            v-else
            width="50"
            class="flex-shrink-0"
            color="transparent"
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
    :show-footer="false"
    :close-disabled="loading"
    card-test-id="map-folder-dialog"
    @update:model-value="error = ''"
  >
    <v-sheet
      class="d-flex ga-2 pa-1"
      color="transparent"
    >
      <v-sheet
        class="flex-grow-1"
        color="transparent"
      >
        <v-sheet
          class="d-flex align-center mb-2"
          color="transparent"
        >
          <span class="text-error text-body-2 text-break">{{ parent }}</span>
          <v-spacer />
          <v-btn
            text="Clear"
            size="small"
            :disabled="loading"
            @click="name = ''"
          />
        </v-sheet>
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
      </v-sheet>
      <v-btn
        text="Create"
        height="auto"
        :loading="loading"
        :disabled="!name.trim()"
        data-testid="map-folder-create"
        @click="create"
      />
    </v-sheet>
    <v-alert
      v-if="error"
      type="error"
      variant="tonal"
      density="compact"
      :text="error"
    />
  </AppDialog>
</template>
