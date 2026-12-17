<!--
  파일명: SelectedMapEditor.vue
  설명: 원본 선택 목록과 탭별 설정을 유지하는 노드 및 경로와 포트 일괄 편집 화면
  작성자: 이희원
  작성일자: 2026-11-18
-->
<script setup lang="ts">
import { confirmDelete } from '@/shared/lib/feedback.ts'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'

import { tabs, useSelectionDraft } from '../model/useSelectionDraft.ts'
import type { Mode } from '../model/selectionFields.ts'
const props = defineProps<{ groupId?: string }>()
const mode = defineModel<Mode | null>({ required: true })
const emit = defineEmits<{ focus: [id: number] }>()
const editor = useEditor()
const titles = {
  node: 'Selected Node Edit',
  path: 'Selected Path Edit',
  port: 'Selected Port Edit',
}
const directionOptions = [
  { title: '0 · 단방향', value: 0 },
  { title: '1 · 양방향', value: 1 },
]

// 플래그 설정의 공통 선택 항목
const flagOptions = [
  { title: '설정', value: 1 },
  { title: '해제', value: 0 },
]

const portSettingTabs = ['Basic', 'Height', 'Depth', 'CMD']

const {
  tab,
  side,
  portSetting,
  message,
  error,
  values,
  shift,
  portCreate,
  excluded,
  nodes,
  portGroups,
  rows,
  fields,
  speedMetres,
  assignSpeedMetres,
  apply,
  move,
  addPorts,
  deleteRows,
  deleteGroups,
  clear,
  mixed,
} = useSelectionDraft(editor, mode, props.groupId)
/** 선택 목록을 확인한 뒤 삭제 명령 전달 */
const remove = async () => {
  const selected = rows.value
  const valid = editor.captureMapContext()
  if (
    !selected.length ||
    !(await confirmDelete('선택한 ' + selected.length + '개')) ||
    !valid() ||
    selected !== rows.value ||
    editor.editBlockReason
  )
    return
  deleteRows()
}
/** 지도에서 해당 행의 기준 노드로 이동 */
const focus = (id: number) => emit('focus', id)
/** 포트를 유지한 채 선택 목록이 속한 포트 그룹만 제거 */
const removeGroups = async () => {
  const selected = portGroups.value
  const valid = editor.captureMapContext()
  if (
    !selected.length ||
    !(await confirmDelete('선택한 포트의 그룹', '그룹만 삭제하고 포트는 유지합니다.')) ||
    !valid() ||
    selected !== portGroups.value ||
    editor.editBlockReason
  )
    return
  deleteGroups()
}
/** 선택 객체의 전문 편집창으로 전환 */
const openDetails = () => {
  const target = mode.value
  const id = rows.value.length === 1 ? rows.value[0].id : undefined
  mode.value = null
  if (target === 'node') {
    editor.operationTab = 'nodes'
    editor.operationsOpen = true
  } else {
    editor.objectEditorTarget = id === undefined ? undefined : { id }
    editor.objectEditor = target === 'path' ? 'edges' : 'ports'
  }
}
</script>

<template>
  <AppDialog
    :model-value="mode !== null"
    :title="mode ? titles[mode] : ''"
    max-width="860"
    :retain-focus="false"
    :content-props="{ style: { marginInlineStart: 'auto' } }"
    card-test-id="selected-map-editor"
    cancel-label="닫기"
    :show-apply="false"
    @update:model-value="mode = null"
  >
    <v-container
      v-if="mode"
      fluid
      class="pa-0"
    >
      <!-- 현재 편집 대상의 설정 탭 -->
      <v-tabs
        v-model="tab"
        color="primary"
        density="compact"
        grow
        show-arrows
      >
        <v-tab
          v-for="name in tabs[mode]"
          :key="name"
          :value="name"
          class="text-none"
        >
          {{ name }}
        </v-tab>
      </v-tabs>

      <v-divider />

      <v-row
        density="comfortable"
        class="mt-3"
      >
        <!-- 지도 선택 목록 및 포커스 이동 -->
        <v-col
          cols="12"
          md="4"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3">
              <v-card-title class="text-subtitle-2 font-weight-bold">
                선택 {{ rows.length }}개
              </v-card-title>

              <template #append>
                <v-btn
                  size="small"
                  variant="text"
                  @click="clear"
                >
                  목록 비우기
                </v-btn>
              </template>
            </v-card-item>

            <v-divider />

            <v-list
              v-if="rows.length"
              density="compact"
              max-height="58vh"
              class="overflow-y-auto"
              nav
              aria-label="선택 목록"
            >
              <v-list-item
                v-for="row in rows"
                :key="row.id"
                rounded="sm"
                @click="focus(row.nodeId)"
              >
                <v-list-item-title class="text-caption text-wrap">
                  {{ row.label }}
                </v-list-item-title>

                <template
                  v-if="mode === 'port'"
                  #append
                >
                  <v-btn
                    size="x-small"
                    variant="text"
                    title="선택 목록에서만 제외"
                    @click.stop="excluded.add(row.id)"
                  >
                    제외
                  </v-btn>
                </template>
              </v-list-item>
            </v-list>

            <v-card-text
              v-else
              class="text-caption text-medium-emphasis text-center py-6"
            >
              지도에서 {{ mode === 'path' ? '경로 양 끝의 노드를' : '대상 객체를' }} 선택하세요.
            </v-card-text>
          </v-card>
        </v-col>

        <!-- 선택한 탭의 상세 설정 및 개별 필드 적용 -->
        <v-col
          cols="12"
          md="8"
        >
          <v-card
            variant="outlined"
            height="100%"
          >
            <v-card-item class="pa-3">
              <v-card-title class="text-subtitle-2 font-weight-bold">{{ tab }} 설정</v-card-title>

              <template #append>
                <v-chip
                  size="small"
                  color="primary"
                  variant="tonal"
                >
                  대상 {{ rows.length }}개
                </v-chip>
              </template>
            </v-card-item>

            <v-divider />

            <v-sheet
              color="transparent"
              max-height="58vh"
              class="overflow-y-auto"
            >
              <v-card-text class="pa-3">
                <!-- 경로 제어값의 적용 방향 -->
                <template v-if="mode === 'path'">
                  <FormField
                    layout="auto"
                    label="Applied Direction Type"
                    v-slot="{ id: fieldId }"
                  >
                    <v-btn-toggle
                      :id="fieldId"
                      v-model="side"
                      mandatory
                      color="primary"
                      density="compact"
                      aria-label="Applied Direction Type"
                    >
                      <v-btn
                        value="all"
                        size="small"
                      >
                        ALL
                      </v-btn>
                      <v-btn
                        value="forward"
                        size="small"
                      >
                        RIGHT
                      </v-btn>
                      <v-btn
                        value="backward"
                        size="small"
                      >
                        OPPOSITE
                      </v-btn>
                    </v-btn-toggle>
                  </FormField>

                  <v-divider class="my-3" />
                </template>

                <!-- 선택 노드에 포트 생성 -->
                <template v-if="mode === 'port' && tab === 'Main'">
                  <v-row
                    density="compact"
                    align="center"
                    class="mb-1"
                  >
                    <v-col>
                      <p class="text-subtitle-2 font-weight-bold">선택 노드에 포트 추가</p>
                    </v-col>

                    <v-col cols="auto">
                      <v-btn
                        size="small"
                        color="primary"
                        variant="tonal"
                        :disabled="!nodes.length || !!editor.editBlockReason"
                        @click="addPorts"
                      >
                        포트 추가
                      </v-btn>
                    </v-col>
                  </v-row>

                  <v-row density="compact">
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="Port ID 접두사"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model="portCreate.prefix"
                        />
                      </FormField>
                    </v-col>
                  </v-row>

                  <v-row density="compact">
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="접미사"
                        v-slot="{ id: fieldId }"
                      >
                        <v-select
                          :id="fieldId"
                          v-model="portCreate.suffix"
                          :items="[
                            { title: 'Use Number', value: 'number' },
                            { title: 'Use Real ID', value: 'real' },
                            { title: 'Use Port UID', value: 'uid' },
                          ]"
                        />
                      </FormField>
                    </v-col>
                  </v-row>

                  <v-row
                    v-if="portCreate.suffix === 'number'"
                    density="compact"
                  >
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="Start Num."
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model="portCreate.start"
                          type="number"
                        />
                      </FormField>
                    </v-col>
                  </v-row>

                  <v-divider class="my-3" />
                </template>

                <!-- 포트 설정의 하위 분류 탭 -->
                <template v-if="mode === 'port' && tab === 'Setting'">
                  <v-tabs
                    v-model="portSetting"
                    color="primary"
                    density="compact"
                    grow
                    show-arrows
                  >
                    <v-tab
                      v-for="name in portSettingTabs"
                      :key="name"
                      :value="name"
                      class="text-none"
                    >
                      {{ name }}
                    </v-tab>
                  </v-tabs>

                  <v-divider class="mb-3" />
                </template>

                <!-- 노드 상대 이동 및 축 정렬 -->
                <template v-if="mode === 'node' && tab === 'Node Shift'">
                  <p class="text-caption font-weight-bold mb-2">상대 위치 이동</p>

                  <v-row density="compact">
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="X Offset mm"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model.number="shift.x"
                          type="number"
                        />
                      </FormField>
                    </v-col>
                  </v-row>

                  <v-row
                    density="compact"
                    align="center"
                  >
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="Y Offset mm"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model.number="shift.y"
                          type="number"
                        />
                      </FormField>
                    </v-col>

                    <v-col
                      cols="12"
                      sm="4"
                      class="d-flex justify-end justify-sm-start"
                    >
                      <v-btn
                        size="small"
                        color="primary"
                        variant="tonal"
                        :disabled="!rows.length || !!editor.editBlockReason"
                        @click="move()"
                      >
                        Run
                      </v-btn>
                    </v-col>
                  </v-row>

                  <v-divider class="my-3" />

                  <p class="text-caption font-weight-bold mb-2">축 좌표 맞춤</p>

                  <v-row
                    density="compact"
                    align="center"
                  >
                    <v-col
                      cols="12"
                      sm="8"
                    >
                      <FormField
                        layout="auto"
                        label="맞출 좌표 mm"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          v-model="shift.target"
                          type="number"
                        />
                      </FormField>
                    </v-col>

                    <v-col
                      cols="12"
                      sm="4"
                      class="d-flex flex-wrap ga-1 justify-end justify-sm-start"
                    >
                      <v-btn
                        size="small"
                        variant="tonal"
                        :disabled="!rows.length || !!editor.editBlockReason"
                        @click="move('x')"
                      >
                        X Move
                      </v-btn>

                      <v-btn
                        size="small"
                        variant="tonal"
                        :disabled="!rows.length || !!editor.editBlockReason"
                        @click="move('y')"
                      >
                        Y Move
                      </v-btn>
                    </v-col>
                  </v-row>

                  <v-divider class="my-3" />

                  <FormField
                    layout="auto"
                    label="이동 후 선택 목록 비우기"
                    v-slot="{ id: fieldId }"
                  >
                    <v-checkbox
                      :id="fieldId"
                      v-model="shift.clear"
                      hide-details
                    />
                  </FormField>
                </template>

                <!-- 선택한 객체의 설정 필드 및 설정 적용 -->
                <template v-else>
                  <v-row
                    v-for="field in fields"
                    :key="field.key"
                    :data-field="field.key"
                    density="compact"
                    align="center"
                  >
                    <v-col
                      cols="12"
                      sm="8"
                      class="d-flex flex-column ga-2"
                    >
                      <span
                        v-if="mixed.has(field.key)"
                        class="text-caption text-medium-emphasis"
                      >
                        {{ field.label }} · 값 다름
                      </span>
                      <FormField
                        layout="auto"
                        v-if="field.key === 'controlSpeed'"
                        label="Speed m/min"
                        v-slot="{ id: fieldId }"
                      >
                        <v-text-field
                          :id="fieldId"
                          :model-value="speedMetres"
                          type="number"
                          @update:model-value="assignSpeedMetres"
                        />
                      </FormField>

                      <FormField
                        layout="auto"
                        :label="field.label"
                        v-slot="{ id: fieldId }"
                      >
                        <v-select
                          v-if="field.key === 'direction' || field.kind === 'flag'"
                          :id="fieldId"
                          v-model="values[field.key]"
                          :items="field.key === 'direction' ? directionOptions : flagOptions"
                          placeholder="선택"
                        />

                        <v-text-field
                          v-else
                          :id="fieldId"
                          v-model="values[field.key]"
                          :type="
                            field.kind === 'text'
                              ? 'text'
                              : field.kind === 'color'
                                ? 'color'
                                : 'number'
                          "
                        />
                      </FormField>
                    </v-col>

                    <v-col
                      cols="12"
                      sm="4"
                      class="d-flex flex-wrap align-center ga-1 justify-end justify-sm-start"
                    >
                      <v-btn
                        size="small"
                        color="primary"
                        variant="tonal"
                        :disabled="!rows.length || !!editor.editBlockReason"
                        @click="apply(field)"
                      >
                        Set
                      </v-btn>

                      <v-btn
                        v-if="field.additive"
                        size="small"
                        variant="text"
                        :disabled="!rows.length || !!editor.editBlockReason"
                        @click="apply(field, 'add')"
                      >
                        Add
                      </v-btn>

                      <template v-if="field.key === 'bays'">
                        <v-btn
                          size="small"
                          variant="text"
                          :disabled="!rows.length || !!editor.editBlockReason"
                          @click="apply(field, 'remove')"
                        >
                          Remove
                        </v-btn>

                        <v-btn
                          size="small"
                          variant="text"
                          :disabled="!rows.length || !!editor.editBlockReason"
                          @click="apply(field, 'clear')"
                        >
                          Clear
                        </v-btn>
                      </template>
                    </v-col>
                  </v-row>
                </template>
              </v-card-text>
            </v-sheet>
          </v-card>
        </v-col>

        <!-- 적용 결과 및 검증 오류 -->
        <v-col
          v-if="error"
          cols="12"
        >
          <v-alert
            type="error"
            density="compact"
            variant="tonal"
            :text="error"
          />
        </v-col>

        <v-col
          v-if="message"
          cols="12"
        >
          <v-alert
            type="success"
            density="compact"
            variant="tonal"
            role="status"
            :text="message"
          />
        </v-col>
      </v-row>
    </v-container>

    <template #actions>
      <v-btn
        v-if="mode !== 'path'"
        color="error"
        :disabled="!rows.length || !!editor.editBlockReason"
        @click="remove"
      >
        선택 삭제
      </v-btn>

      <v-btn
        v-if="mode === 'port' && portGroups.length"
        :disabled="!!editor.editBlockReason"
        @click="removeGroups"
      >
        포트 그룹 삭제
      </v-btn>

      <v-btn @click="openDetails">
        {{ mode === 'node' ? '지도 일괄 편집' : '개별 객체 편집' }}
      </v-btn>
    </template>
  </AppDialog>
</template>
