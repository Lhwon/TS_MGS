<!--
/**
  파일명: PortSettings.vue
  설명: 포트 높이와 깊이, 연결 UID, 명령 제한 및 지연 시간 편집
  작성자: 이희원
  작성일자: 2026-12-16
 */
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { MapPort } from '@/entities/map/model/map.ts'
import { PORT_RESERVATIONS } from '@/entities/map/model/portSettings.ts'
import { useEditor } from '../model/editor.ts'

type ListKey = (typeof PORT_RESERVATIONS)[number]['key']
const port = defineModel<MapPort>({ required: true })
const emit = defineEmits<{ pick: [key: ListKey | 'position'] }>()
const editor = useEditor()
const tab = ref('Height')
const section = ref('Buffer')
const flags = ['b_start_buff', 'b_seq_buff', 'b_direct_buff']
const commands = [
  {
    title: 'Port Limited CMD',
    fields: ['load_cmd_limit', 'unload_cmd_limit', 'end_cmd_limit'],
    labels: ['Load', 'Unload', 'End'],
    reset: 0,
  },
  {
    title: 'CMD Delay Time (sec)',
    fields: ['load_delay_sec', 'unload_delay_sec'],
    labels: ['Load', 'Unload'],
    reset: 0,
  },
  {
    title: 'LU Position (UID)',
    fields: ['lu_position0', 'lu_position1', 'lu_position2', 'lu_position3'],
    labels: ['#1', '#2', '#3', '#4'],
    reset: -1,
  },
  { title: 'Schedule Delay Time (sec)', fields: ['wait_delay_sec'], labels: ['Wait'], reset: 0 },
]
const settings = computed(() => port.value.settings ?? {})
const lists = computed(() => {
  if (section.value === 'Buffer') return PORT_RESERVATIONS.slice(0, 3)
  if (section.value === 'Reserved') return PORT_RESERVATIONS.slice(5)
  return PORT_RESERVATIONS.slice(3, 5)
})
const names = computed(() => new Map(editor.document.ports.map((item) => [item.uid, item.id])))

/** 선택한 명령 묶음만 원본 초기값으로 복원 */
const clear = (group: (typeof commands)[number]) => {
  for (const key of group.fields) settings.value[key] = group.reset
}
</script>

<template>
  <v-tabs
    v-model="tab"
    density="compact"
  >
    <v-tab
      v-for="name in ['Height', 'Connect', 'Depth', 'CMD']"
      :key="name"
      :value="name"
    >
      {{ name }}
    </v-tab>
  </v-tabs>
  <div
    v-if="tab === 'Connect'"
    class="d-flex flex-column ga-3"
  >
    <v-tabs
      v-model="section"
      density="compact"
    >
      <v-tab
        v-for="name in ['Buffer', 'Simultaneous', 'Reserved']"
        :key="name"
        :value="name"
      >
        {{ name }}
      </v-tab>
    </v-tabs>
    <span>※ Click Port on Map · 연결할 목록을 누른 다음 지도에서 포트 선택</span>
    <v-row density="comfortable">
      <v-col
        v-for="({ key, label }, index) in lists"
        :key="key"
      >
        <v-checkbox
          v-if="section === 'Buffer'"
          v-model="settings[flags[index]]"
          :true-value="1"
          :false-value="0"
          :label="['Start', 'Sequence', 'Direct'][index]"
        />
        <v-btn
          block
          variant="tonal"
          color="primary"
          @click="emit('pick', key)"
        >
          {{ label.replace(' Port UID', '') }}
        </v-btn>
        <v-list density="compact">
          <v-list-item
            v-for="(uid, i) in port.reservations?.[key]"
            :key="i"
            :title="(names.get(uid) ?? '—') + ' · ' + uid"
          >
            <template #append>
              <v-btn
                size="small"
                color="error"
                @click="port.reservations?.[key]?.splice(i, 1)"
              >
                Delete
              </v-btn>
            </template>
          </v-list-item>
        </v-list>
      </v-col>
    </v-row>
  </div>
  <div
    v-else-if="tab === 'CMD'"
    class="d-flex flex-column ga-3"
  >
    <div
      v-for="group in commands"
      :key="group.title"
    >
      <div class="d-flex align-center mb-1">
        <strong>{{ group.title }}</strong>
        <v-spacer />
        <v-btn
          v-if="group.reset === -1"
          size="small"
          @click="emit('pick', 'position')"
        >
          Node Click
        </v-btn>
        <v-btn
          size="small"
          @click="clear(group)"
        >
          Clear
        </v-btn>
      </div>
      <div class="d-flex ga-2">
        <v-text-field
          v-for="(key, i) in group.fields"
          :key="key"
          v-model.number="settings[key]"
          :label="group.labels[i]"
          type="number"
        />
      </div>
    </div>
  </div>
  <v-row
    v-else
    density="comfortable"
    class="mt-2"
  >
    <v-col
      v-for="i in tab === 'Height' ? 8 : 4"
      :key="tab + i"
      cols="6"
    >
      <v-text-field
        v-model.number="settings['lu_' + tab.toLowerCase() + (i - 1)]"
        type="number"
        :label="'LU ' + tab + ' [' + (i - 1) + ']'"
        suffix="mm"
      />
    </v-col>
  </v-row>
</template>
