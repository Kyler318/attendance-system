<script setup>
// 出席狀態:用分段按鈕代替下拉選單,一撳即揀,顏色對應狀態(綠=準時、琥珀=遲到/部分出席、紅=缺席)
const props = defineProps({
  modelValue: { type: String, default: null },
  options: { type: Array, required: true }, // [{status, label, score}]
});
const emit = defineEmits(['update:modelValue']);

const SHORT = {
  on_time: '準時',
  late: '遲到',
  late_p1: '一節遲',
  present_p2_on_time: '二節準時',
  present_p2_late: '二節遲到',
  absent: '缺席',
  exempt: '豁免',
};

function tone(status) {
  if (status === 'on_time') return 'ok';
  if (status === 'absent') return 'bad';
  if (status === 'exempt') return 'ex';
  return 'warn';
}
</script>

<template>
  <div class="status-picker" :class="{ grid: options.length > 4 }" role="radiogroup" aria-label="出席狀態">
    <button
      v-for="opt in options"
      :key="opt.status"
      type="button"
      role="radio"
      :aria-checked="modelValue === opt.status"
      :class="['chip', tone(opt.status), { active: modelValue === opt.status }]"
      :title="opt.status === 'exempt' ? '豁免(病假/事假/活動):匯出寫「豁」,唔計分' : `${opt.label}(${opt.score}分)`"
      @click="emit('update:modelValue', opt.status)"
    >
      {{ SHORT[opt.status] || opt.label }}
    </button>
  </div>
</template>

<style scoped>
.status-picker {
  display: inline-flex;
  gap: 4px;
  flex-wrap: nowrap;
}
.status-picker.grid {
  /* 連續兩節有 6 個狀態:排成兩行三個,唔使成個表格打橫拉 */
  display: inline-grid;
  grid-template-columns: repeat(3, auto);
}
.grid .chip { padding: 3px 9px; min-height: 30px; }
.chip {
  min-height: 34px;
  padding: 4px 11px;
  font-size: 13px;
  border-radius: 999px;
  border-color: var(--border);
  color: var(--text-dim);
  background: #fff;
}
.chip.ok:hover { border-color: var(--success); color: var(--success); background: var(--success-bg); }
.chip.warn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-bg); }
.chip.bad:hover { border-color: var(--danger); color: var(--danger); background: var(--danger-bg); }
.chip.ex:hover { border-color: #64748b; color: #475569; background: #f1f5f9; }
.chip.ex.active { background: #64748b; border-color: #64748b; }
.chip.active { color: #fff; font-weight: 600; }
.chip.ok.active { background: var(--success); border-color: var(--success); }
.chip.warn.active { background: var(--accent); border-color: var(--accent); }
.chip.bad.active { background: var(--danger); border-color: var(--danger); }
.chip.active:hover { color: #fff; filter: brightness(.95); }
</style>
