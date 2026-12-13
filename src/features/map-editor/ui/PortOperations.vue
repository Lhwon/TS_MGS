<!--
  파일명: PortOperations.vue
  설명: 포트 참조 점검과 진입 방향 입력 화면
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import FormField from '@/shared/ui/FormField.vue'
import { useEditor } from '@/features/map-editor/model/editor.ts'
import type { usePortOperations } from '../model/usePortOperations.ts'

const props = defineProps<{ state: ReturnType<typeof usePortOperations> }>()
const editor = useEditor()
const {
  portAudit,
  match,
  floor,
  floorPorts,
  auditPage,
  approachPort,
  approachEdge,
  approachReverse,
  approach,
  approachRoute,
  focusPortIssue,
} = props.state
</script>
<template>
  <!-- 포트 참조 점검 -->
  <template v-if="editor.operationTab === 'port-audit' && portAudit">
    <v-row
      density="compact"
      class="mb-3"
    >
      <v-col cols="6">
        <v-card
          variant="tonal"
          color="primary"
        >
          <v-card-text class="pa-3">
            <p class="text-caption">검사 포트</p>
            <p class="text-h6">{{ portAudit.checked }}개</p>
          </v-card-text>
        </v-card>
      </v-col>

      <v-col cols="6">
        <v-card
          variant="tonal"
          :color="portAudit.issues.length ? 'warning' : 'success'"
        >
          <v-card-text class="pa-3">
            <p class="text-caption">점검 항목</p>
            <p class="text-h6">{{ portAudit.issues.length }}건</p>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>

    <div class="d-flex align-center ga-2 flex-wrap my-2">
      <FormField label="층">
        <v-text-field
          v-model.number="floor"
          type="number"
          hide-details
        />
      </FormField>
      <v-autocomplete
        :items="floorPorts"
        item-title="id"
        item-value="id"
        placeholder="층별 포트 찾기"
        aria-label="층별 포트 찾기"
        hide-details
        @update:model-value="
          (id) => {
            const port = floorPorts.find((item) => item.id === id)
            if (port) focusPortIssue(port.id, port.nodeId)
          }
        "
      />
      <v-btn
        data-testid="match-all-ports"
        :disabled="!!editor.editBlockReason || !portAudit.issues.some((item) => item.canMatch)"
        @click="match()"
      >
        전체 위치 맞춤
      </v-btn>
    </div>
    <template v-if="portAudit.issues.length">
      <v-table
        density="compact"
        :height="portAudit.issues.length > 8 ? 320 : undefined"
        fixed-header
        class="border rounded"
      >
        <thead>
          <tr>
            <th>포트 ID</th>
            <th>참조 항목</th>
            <th>참조 및 복구 좌표</th>
            <th>복구</th>
          </tr>
        </thead>

        <tbody>
          <tr
            v-for="(issue, index) in portAudit.issues.slice(auditPage * 25, auditPage * 25 + 25)"
            :key="index"
          >
            <td>
              <v-btn
                color="primary"
                size="small"
                variant="text"
                class="text-none"
                @click="focusPortIssue(issue.portId, issue.nodeId)"
              >
                {{ issue.portId }}
              </v-btn>
            </td>
            <td>{{ issue.field }}</td>
            <td class="text-break">{{ issue.reference }}</td>
            <td>
              <v-btn
                v-if="issue.canMatch"
                :disabled="!!editor.editBlockReason"
                data-testid="match-port"
                @click="match(issue.portId)"
              >
                위치 맞춤
              </v-btn>
            </td>
          </tr>
        </tbody>
      </v-table>

      <v-pagination
        v-if="portAudit.issues.length > 25"
        :model-value="auditPage + 1"
        :length="Math.ceil(portAudit.issues.length / 25)"
        :total-visible="5"
        density="compact"
        class="mt-3"
        @update:model-value="auditPage = $event - 1"
      />
    </template>

    <v-alert
      v-else
      type="success"
      variant="tonal"
      density="compact"
      text="포트 참조와 위치에 문제가 없습니다."
    />
  </template>

  <!-- 포트 진입 방향 -->
  <v-row
    v-else-if="editor.operationTab === 'approach'"
    density="compact"
  >
    <v-col cols="12">
      <FormField
        layout="auto"
        label="포트"
        v-slot="{ id: fieldId }"
      >
        <v-autocomplete
          :id="fieldId"
          v-model="approachPort"
          :items="
            editor.document.ports.map((port) => ({
              value: port.id,
              title: port.name ? `${port.id} · ${port.name}` : port.id,
            }))
          "
        />
      </FormField>
    </v-col>

    <v-col
      v-if="approach?.approaches.length"
      cols="12"
    >
      <FormField
        layout="auto"
        label="진입 경로"
        v-slot="{ id: fieldId }"
      >
        <v-select
          :id="fieldId"
          v-model="approachEdge"
          :items="
            approach.approaches.map((row) => ({
              value: row.edgeId,
              title: `N${row.fromNodeId} → N${row.toNodeId} · ${row.reverse ? 'Reverse 사용' : '기본 차량 방향'}`,
            }))
          "
        />
      </FormField>
    </v-col>

    <v-col
      v-else-if="approach"
      cols="12"
    >
      <v-alert
        type="warning"
        density="compact"
        variant="tonal"
      >
        연결 노드 N{{ approach.nodeId }}로 들어오는 경로가 없습니다.
      </v-alert>
    </v-col>

    <template v-if="approachRoute">
      <v-col cols="12">
        <v-sheet
          rounded="sm"
          class="pa-3 border"
        >
          <v-row
            density="compact"
            align="center"
          >
            <v-col
              cols="12"
              sm="5"
            >
              <p class="text-caption text-medium-emphasis">차량 유지각</p>
              <p class="text-subtitle-2">
                {{
                  approachRoute.vehicleDegree === null
                    ? '미지정'
                    : `${approachRoute.vehicleDegree}°`
                }}
              </p>
            </v-col>

            <v-col
              cols="12"
              sm="7"
            >
              <p class="text-caption text-medium-emphasis mb-2">진입 방향</p>
              <v-btn-toggle
                v-model="approachReverse"
                mandatory
                color="primary"
                density="compact"
                aria-label="포트 진입 차량 방향"
              >
                <v-btn
                  :value="false"
                  class="text-none"
                >
                  기본 차량 방향
                </v-btn>
                <v-btn
                  :value="true"
                  class="text-none"
                >
                  후진 · Reverse
                </v-btn>
              </v-btn-toggle>
            </v-col>
          </v-row>
        </v-sheet>
      </v-col>
    </template>
  </v-row>
</template>
