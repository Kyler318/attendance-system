<script setup>
import { computed } from 'vue';

const props = defineProps({
  modelValue: { type: Number, default: null },
  presets: { type: Array, default: () => [100, 80, 60, 40] },
  disabled: { type: Boolean, default: false },
  label: { type: String, default: '分數' },
  // clearable:多一個「留空」掣;blank:目前係咪老師揀咗留空(用嚟高亮個掣)
  clearable: { type: Boolean, default: false },
  blank: { type: Boolean, default: false },
  clearLabel: { type: String, default: '留空' },
  clearTitle: { type: String, default: '留空,唔填任何分數' },
});
const emit = defineEmits(['update:modelValue', 'clear']);

const isCustom = computed(() => props.modelValue !== null && props.modelValue !== undefined && !props.presets.includes(props.modelValue));

function pick(v) {
  emit('update:modelValue', v);
}
function clear() {
  emit('update:modelValue', null);
  emit('clear');
}
function onCustomInput(e) {
  const v = e.target.value === '' ? null : Number(e.target.value);
  emit('update:modelValue', v);
}
</script>

<template>
  <div class="score-picker" :class="{ locked: disabled }" role="group" :aria-label="label">
    <div class="seg">
      <button
        v-for="p in presets"
        :key="p"
        type="button"
        class="num"
        :disabled="disabled"
        :aria-pressed="modelValue === p"
        :class="{ active: modelValue === p }"
        @click="pick(p)"
      >
        {{ p }}
      </button>
      <button
        v-if="clearable"
        type="button"
        class="blank-btn"
        :disabled="disabled"
        :aria-pressed="blank"
        :class="{ active: blank }"
        :title="clearTitle"
        @click="clear"
      >
        {{ clearLabel }}
      </button>
    </div>
    <input
      type="number"
      min="0"
      max="100"
      placeholder="自訂"
      class="num custom"
      :class="{ active: isCustom }"
      :aria-label="`${label}自訂`"
      :disabled="disabled"
      :value="isCustom ? modelValue : ''"
      @input="onCustomInput"
    />
  </div>
</template>

<style scoped>
.score-picker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
}
.seg {
  display: inline-flex;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: #fff;
}
.seg button {
  min-height: 32px;
  min-width: 40px;
  padding: 2px 8px;
  font-size: 13px;
  border: none;
  border-radius: 0;
  border-right: 1px solid var(--border);
  color: var(--text-dim);
}
.seg button:last-child { border-right: none; }
.seg button.active {
  background: var(--primary);
  color: #fff;
  font-weight: 600;
}
.seg button.active:hover { background: var(--primary-dark); color: #fff; }
.seg button.blank-btn { font-size: 12.5px; min-width: 44px; }
.seg button.blank-btn.active { background: var(--text-dim); color: #fff; }
.seg button.blank-btn.active:hover { background: var(--text); color: #fff; }
.custom {
  width: 64px;
  min-height: 34px;
  padding: 4px 8px;
  font-size: 13px;
}
.custom.active { border-color: var(--primary); background: var(--primary-bg); color: var(--primary-dark); font-weight: 600; }
.locked .seg { background: var(--surface-2); border-style: dashed; }
.locked .seg button:disabled { opacity: .55; }
</style>
