<!--
  파일명: DesignSamples.vue
  설명: 운영 메뉴와 분리된 공통 컨트롤 및 팝업 검증 화면
  작성자: 이희원
  작성일자: 2026-12-12
-->
<script setup lang="ts">
import { ref } from 'vue'
import FormField from '@/shared/ui/FormField.vue'
import AppDialog from '@/shared/ui/AppDialog.vue'
import ToolButton from '@/shared/ui/ToolButton.vue'

// 검증할 선택값과 적용 폼의 실제 입력 상태
const names = ['PORT-01 · ' + '긴 이름과 공백이 있는 설비 모델 '.repeat(5), 'PORT-02']
const distance = ref(1200)
const dialog = ref(false)
const count = ref(0)

/** 외부 폼 제출 횟수 기록과 대화상자 닫기 처리 */
const apply = () => {
  count.value++
  dialog.value = false
}
</script>

<template>
  <v-sheet
    class="pa-4 d-flex flex-column ga-4 rounded-lg"
    data-testid="samples"
  >
    <div class="d-flex align-center ga-2 flex-wrap">
      <strong>편집 도구</strong>
      <v-divider
        vertical
        class="mx-2"
      />
      <v-btn
        color="primary"
        variant="flat"
        @click="dialog = true"
      >
        설정 열기
      </v-btn>
      <v-btn variant="outlined">가져오기</v-btn>
      <ToolButton
        icon="mgs:search"
        label="목록 검색"
      />
      <ToolButton
        icon="mgs:layers"
        label="레이어 표시"
        active
      />
      <v-btn color="error">삭제</v-btn>
      <v-btn disabled>취소</v-btn>
      <v-btn loading>적용</v-btn>
    </div>
    <v-divider />
    <v-row>
      <v-col
        cols="12"
        md="7"
        class="d-flex flex-column ga-3"
      >
        <strong>기본 입력</strong>
        <FormField
          label="지도 이름"
          input-id="sample-name"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            model-value="작업 구역"
          />
        </FormField>
        <FormField
          label="이동 거리 (mm)"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model.number="distance"
            type="number"
            suffix="mm"
          />
        </FormField>
        <FormField
          label="연결할 포트"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            :items="names"
            :model-value="names[0]"
            :title="names[0]"
          />
        </FormField>
        <FormField
          label="모델 검색"
          v-slot="{ id }"
        >
          <v-autocomplete
            :id="id"
            :items="names"
            placeholder="이름 입력"
          />
        </FormField>
        <FormField
          label="한글과 영문이 함께 있는 긴 라벨 · Identifier"
          v-slot="{ id }"
        >
          <div class="d-flex align-center ga-2">
            <v-text-field
              :id="id"
              model-value="A-01"
            />
            <v-btn variant="tonal">Set</v-btn>
          </div>
        </FormField>
        <FormField
          label="입력 오류"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            error-messages="등록된 이름입니다. 다른 이름을 사용하거나 기존 항목을 선택해 주세요."
          />
        </FormField>
        <div class="d-flex align-center ga-2 flex-wrap">
          <v-checkbox
            label="격자"
            :model-value="true"
          />
          <v-switch
            label="스냅"
            :model-value="true"
          />
          <v-radio-group model-value="mm">
            <v-radio
              label="mm"
              value="mm"
            />
          </v-radio-group>
        </div>
        <v-alert type="warning">저장되지 않은 변경 사항이 있습니다.</v-alert>
      </v-col>
      <v-col
        cols="12"
        md="5"
        class="d-flex flex-column ga-3"
      >
        <strong>패널과 목록</strong>
        <v-card
          color="transparent"
          class="app-panel"
        >
          <FormField
            label="모델 이름"
            layout="vertical"
            v-slot="{ id }"
          >
            <v-text-field
              :id="id"
              :model-value="names[0]"
              :title="names[0]"
            />
          </FormField>
        </v-card>
        <FormField
          label="반응형 배치"
          layout="auto"
          v-slot="{ id }"
        >
          <v-select
            :id="id"
            :items="names"
            :model-value="names[0]"
          />
        </FormField>
        <v-list>
          <v-list-item
            active
            title="선택한 항목"
            subtitle="PORT-01"
          />
          <v-list-item
            title="일반 항목"
            subtitle="PORT-02"
          />
        </v-list>
        <v-table>
          <thead>
            <tr>
              <th>Node</th>
              <th>X (mm)</th>
              <th>Y (mm)</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="i in 3"
              :key="i"
              :aria-selected="i === 2"
            >
              <td>{{ i }}</td>
              <td>{{ i * 1250 }}</td>
              <td>500</td>
            </tr>
          </tbody>
        </v-table>
        <v-alert type="success">적용 횟수 {{ count }}</v-alert>
      </v-col>
    </v-row>
    <AppDialog
      v-model="dialog"
      title="이동 거리 설정"
      max-width="440"
      apply-form="sample-form"
    >
      <form
        id="sample-form"
        @submit.prevent="apply"
      >
        <FormField
          label="거리 (mm)"
          v-slot="{ id }"
        >
          <v-text-field
            :id="id"
            v-model.number="distance"
            type="number"
            required
          />
        </FormField>
      </form>
    </AppDialog>
  </v-sheet>
</template>
