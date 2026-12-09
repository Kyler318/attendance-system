<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { Calendar } from 'v-calendar';
import 'v-calendar/style.css';
import http from '../api/http';
import AppIcon from '../components/AppIcon.vue';
import { localDateStr, dayMonthWeek } from '../utils/date';

const classSubjects = ref([]);
const holidays = ref([]); // [{ class_subject_id, date }]
const loading = ref(true);
const loadErr = ref('');

async function loadAll() {
  loadErr.value = '';
  try {
    const [cs, hd] = await Promise.all([http.get('/teacher/class-subjects'), http.get('/teacher/holidays')]);
    classSubjects.value = cs.data;
    holidays.value = hd.data;
  } catch (e) {
    loadErr.value = e.response?.data?.error || '載入失敗,請重新整理';
  } finally {
    loading.value = false;
  }
}
onMounted(async () => {
  await loadAll();
  // 預設全選所有科目(通常公眾假期全部科目都放)
  for (const cs of classSubjects.value) checked[cs.id] = true;
});

const csLabel = (cs) => `${cs.class_name} · ${cs.subject_name}`;
const csById = computed(() => new Map(classSubjects.value.map((c) => [c.id, c])));

// ---- 科目設定:固定堂數 + 每星期上堂日子(撳一下即刻儲存)----
const WEEKDAYS = [
  { d: 1, label: '一' }, { d: 2, label: '二' }, { d: 3, label: '三' }, { d: 4, label: '四' },
  { d: 5, label: '五' }, { d: 6, label: '六' }, { d: 0, label: '日' },
];
const weekdaysOf = (cs) => (cs.weekdays ? String(cs.weekdays).split(',').filter((x) => x !== '').map(Number) : []);
const periodSaving = reactive({});
const periodSaved = reactive({});
async function saveSettings(cs, body, rollback) {
  periodSaving[cs.id] = true;
  periodSaved[cs.id] = false;
  try {
    await http.put(`/teacher/class-subjects/${cs.id}/settings`, body);
    periodSaved[cs.id] = true;
    setTimeout(() => (periodSaved[cs.id] = false), 1800);
  } catch (e) {
    rollback();
    alert(e.response?.data?.error || '儲存失敗');
  } finally {
    periodSaving[cs.id] = false;
  }
}
function setPeriodMode(cs, mode) {
  if (cs.period_mode === mode) return;
  const old = cs.period_mode;
  cs.period_mode = mode;
  saveSettings(cs, { periodMode: mode }, () => (cs.period_mode = old));
}
function toggleWeekday(cs, d) {
  const old = cs.weekdays;
  const cur = weekdaysOf(cs);
  const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
  cs.weekdays = next.sort().join(',');
  saveSettings(cs, { weekdays: next }, () => (cs.weekdays = old));
}
const noWeekdaySubjects = computed(() => classSubjects.value.filter((cs) => !weekdaysOf(cs).length));

// ---- 放假:多選日子;預設按科目上課日自動計邊啲科目受影響,特殊情況先自訂科目 ----
const mode = ref('auto'); // auto | custom
const checked = reactive({});
const checkedIds = computed(() => classSubjects.value.filter((c) => checked[c.id]).map((c) => c.id));
const allChecked = computed(() => classSubjects.value.length > 0 && checkedIds.value.length === classSubjects.value.length);
function toggleAll() {
  const on = !allChecked.value;
  for (const cs of classSubjects.value) checked[cs.id] = on;
}

const selectedDates = ref([]);
function onDayClick(day) {
  const id = day.id;
  const i = selectedDates.value.indexOf(id);
  if (i >= 0) selectedDates.value.splice(i, 1);
  else selectedDates.value.push(id);
  selectedDates.value.sort();
}
function removeSelected(d) {
  selectedDates.value = selectedDates.value.filter((x) => x !== d);
}

// 日曆上:已放假(揀咗嘅科目入面有任何一科放假)用灰色,揀緊嘅日子用主色
const holidayDatesForChecked = computed(() => {
  const ids = new Set(mode.value === 'auto' ? classSubjects.value.map((c) => c.id) : checkedIds.value);
  return [...new Set(holidays.value.filter((h) => ids.has(h.class_subject_id)).map((h) => h.date))];
});
// 按上課日:某日(星期幾)有邊啲科目上堂
const weekdayOfStr = (s) => toDate(s).getDay();
function lessonsOn(dateStr) {
  const wd = weekdayOfStr(dateStr);
  return classSubjects.value.filter((cs) => weekdaysOf(cs).includes(wd));
}
const autoPreview = computed(() => selectedDates.value.map((d) => ({ date: d, list: lessonsOn(d) })));
const autoPairs = computed(() => autoPreview.value.flatMap((p) => p.list.map((cs) => ({ classSubjectId: cs.id, date: p.date }))));

const toDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const attributes = computed(() => [
  { key: 'today', content: { class: 'cal-today' }, dates: new Date() },
  {
    key: 'holiday',
    highlight: { color: 'gray', fillMode: 'light', class: 'cell-fill fill-holiday' },
    dates: holidayDatesForChecked.value.map(toDate),
    popover: { label: '已設為放假', visibility: 'hover' },
  },
  { key: 'selected', highlight: { color: 'teal', fillMode: 'solid', class: 'cell-fill fill-selected' }, dates: selectedDates.value.map(toDate) },
  // dates 係空陣列嘅 attribute 會令 V-Calendar 報錯,先過濾走
].filter((a) => !Array.isArray(a.dates) || a.dates.length));

const columns = ref(window.matchMedia('(min-width: 760px)').matches ? 2 : 1);

// 放假原因(必揀):專題活動日 / 天氣原因 / 學校假期
const REASONS = [
  { key: 'activity', label: '專題活動日' },
  { key: 'weather', label: '天氣原因' },
  { key: 'school', label: '學校假期' },
];
const reasonLabel = (k) => REASONS.find((r) => r.key === k)?.label || '未註明原因';
const reason = ref('');

const saving = ref(false);
const msg = ref('');
const err = ref('');
async function applyHoliday(action) {
  msg.value = '';
  err.value = '';
  if (!selectedDates.value.length) return (err.value = '請先喺日曆揀日子');
  if (action === 'add' && !reason.value) return (err.value = '請揀放假原因');
  let body;
  let count;
  if (mode.value === 'custom') {
    if (!checkedIds.value.length) return (err.value = '請最少揀一個科目');
    body = { classSubjectIds: checkedIds.value, dates: selectedDates.value, action };
    count = checkedIds.value.length * selectedDates.value.length;
  } else if (action === 'remove') {
    // 取消放假:嗰幾日所有科目嘅放假都取消(唔理上唔上堂)
    body = { classSubjectIds: classSubjects.value.map((c) => c.id), dates: selectedDates.value, action };
    count = null;
  } else {
    if (!autoPairs.value.length) return (err.value = '揀咗嘅日子冇科目上堂(或者未設定上課日),唔使放假');
    body = { pairs: autoPairs.value, action };
    count = autoPairs.value.length;
  }
  saving.value = true;
  try {
    if (action === 'add') body.reason = reason.value;
    await http.post('/teacher/holidays', body);
    msg.value =
      action === 'add'
        ? `已設為放假(${reasonLabel(reason.value)}):${selectedDates.value.length} 日,共 ${count} 堂`
        : `已取消 ${selectedDates.value.length} 日嘅放假`;
    selectedDates.value = [];
    const { data } = await http.get('/teacher/holidays');
    holidays.value = data;
  } catch (e) {
    err.value = e.response?.data?.error || '儲存失敗';
  } finally {
    saving.value = false;
  }
}

// 已設定嘅放假,按日子分組
const today = localDateStr();
const showPast = ref(false);
const grouped = computed(() => {
  const map = new Map();
  for (const h of holidays.value) {
    if (!showPast.value && h.date < today) continue;
    if (!map.has(h.date)) map.set(h.date, { ids: [], reasons: new Set() });
    map.get(h.date).ids.push(h.class_subject_id);
    map.get(h.date).reasons.add(h.reason || '');
  }
  return [...map]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, g]) => [date, g.ids, [...g.reasons].map(reasonLabel).join('、')]);
});
const pastCount = computed(() => new Set(holidays.value.filter((h) => h.date < today).map((h) => h.date)).size);
async function removeOne(date, csId) {
  await http.post('/teacher/holidays', { classSubjectIds: [csId], dates: [date], action: 'remove' });
  holidays.value = holidays.value.filter((h) => !(h.date === date && h.class_subject_id === csId));
}
</script>

<template>
  <div class="page">
    <div>
      <router-link :to="{ name: 'teacher-dashboard' }" class="back-link"><AppIcon name="chevronLeft" size="sm" />返回班級列表</router-link>
      <h1 class="page-title">放假及堂數設定</h1>
      <p class="muted" style="margin: 4px 0 0">設定每科星期幾上堂、固定單課或連續兩節,同埋邊幾日放假唔使點名。</p>
    </div>

    <div v-if="loadErr" class="error-box">{{ loadErr }}</div>
    <div v-if="loading" class="card skeleton" />

    <template v-else>
      <!-- 科目設定 -->
      <section class="card">
        <h2 class="section-title"><AppIcon name="clock" />科目設定</h2>
        <p class="muted hint">設定每科星期幾上堂同埋固定堂數,撳一下即刻儲存。設好上課日之後,揀放假日子就唔使再揀科目。</p>
        <div class="period-list">
          <div v-for="cs in classSubjects" :key="cs.id" class="period-row">
            <span class="period-name">{{ csLabel(cs) }}</span>
            <div class="weekdays" role="group" :aria-label="`${csLabel(cs)} 上課日`">
              <button
                v-for="w in WEEKDAYS"
                :key="w.d"
                type="button"
                class="wd"
                :class="{ on: weekdaysOf(cs).includes(w.d) }"
                :aria-pressed="weekdaysOf(cs).includes(w.d)"
                :disabled="periodSaving[cs.id]"
                :title="`星期${w.label}`"
                @click="toggleWeekday(cs, w.d)"
              >{{ w.label }}</button>
            </div>
            <div class="segmented" role="radiogroup" :aria-label="`${csLabel(cs)} 堂數`">
              <button role="radio" :aria-checked="cs.period_mode !== 'double'" :class="{ active: cs.period_mode !== 'double' }" :disabled="periodSaving[cs.id]" @click="setPeriodMode(cs, 'single')">單課</button>
              <button role="radio" :aria-checked="cs.period_mode === 'double'" :class="{ active: cs.period_mode === 'double' }" :disabled="periodSaving[cs.id]" @click="setPeriodMode(cs, 'double')">連續兩節</button>
            </div>
            <span class="saved" :class="{ show: periodSaved[cs.id] }"><AppIcon name="checkCircle" size="sm" />已儲存</span>
          </div>
        </div>
      </section>

      <!-- 放假 -->
      <section class="card">
        <h2 class="section-title"><AppIcon name="calendar" />放假日子</h2>
        <p class="muted hint">喺日曆撳日子(可以揀多日,再撳一次取消),然後撳「設為放假」。系統會按每科上課日自動計邊啲堂受影響;特殊情況(例如淨係某一班活動)先自訂科目。</p>

        <div class="holiday-grid">
          <div class="cal-wrap">
            <Calendar
              :attributes="attributes"
              :columns="columns"
              locale="zh-TW"
              color="teal"
              borderless
              transparent
              expanded
              @dayclick="onDayClick"
            />
            <div class="legend muted">
              <span><i class="sw sel" />揀緊</span>
              <span><i class="sw hol" />已放假</span>
              <span><i class="sw today" />今日</span>
            </div>
          </div>

          <div class="side">
            <div class="segmented mode-switch" role="radiogroup" aria-label="放假科目">
              <button role="radio" :aria-checked="mode === 'auto'" :class="{ active: mode === 'auto' }" @click="mode = 'auto'">按上課日自動</button>
              <button role="radio" :aria-checked="mode === 'custom'" :class="{ active: mode === 'custom' }" @click="mode = 'custom'">特殊情況:自訂科目</button>
            </div>

            <div v-if="mode === 'custom'" class="side-block">
              <div class="side-head">
                <span class="label">科目</span>
                <button class="ghost sm" @click="toggleAll">{{ allChecked ? '全部唔揀' : '全選' }}</button>
              </div>
              <label v-for="cs in classSubjects" :key="cs.id" class="check" :class="{ on: checked[cs.id] }">
                <input v-model="checked[cs.id]" type="checkbox" />
                <span>{{ csLabel(cs) }}</span>
              </label>
            </div>

            <div class="side-block">
              <div class="side-head">
                <span class="label">已揀日子({{ selectedDates.length }})</span>
                <button v-if="selectedDates.length" class="ghost sm" @click="selectedDates = []">清除</button>
              </div>
              <p v-if="!selectedDates.length" class="muted small">未揀,喺日曆撳日子。</p>
              <ul v-else-if="mode === 'auto'" class="preview">
                <li v-for="p in autoPreview" :key="p.date">
                  <span class="chip">
                    {{ dayMonthWeek(p.date) }}
                    <button class="x" :aria-label="`移除 ${p.date}`" @click="removeSelected(p.date)">×</button>
                  </span>
                  <span v-if="p.list.length" class="preview-subjects">{{ p.list.map(csLabel).join('、') }}</span>
                  <span v-else class="muted small">冇課</span>
                </li>
              </ul>
              <div v-else class="chips">
                <span v-for="d in selectedDates" :key="d" class="chip">
                  {{ dayMonthWeek(d) }}
                  <button class="x" :aria-label="`移除 ${d}`" @click="removeSelected(d)">×</button>
                </span>
              </div>
            </div>

            <div class="side-block">
              <div class="side-head"><span class="label">放假原因</span></div>
              <div class="segmented reason-switch" role="radiogroup" aria-label="放假原因">
                <button v-for="r in REASONS" :key="r.key" type="button" role="radio" :aria-checked="reason === r.key" :class="{ active: reason === r.key }" @click="reason = r.key">{{ r.label }}</button>
              </div>
              <p class="muted small">匯出 Excel 時,放假嗰日全班寫「豁」。</p>
            </div>

            <div v-if="mode === 'auto' && noWeekdaySubjects.length" class="info-box small-box">
              未設上課日:{{ noWeekdaySubjects.map(csLabel).join('、') }}。呢啲科目唔會自動放假,請喺上面「科目設定」揀星期幾上堂。
            </div>
            <div v-if="err" class="error-box">{{ err }}</div>
            <div v-if="msg" class="success-box">{{ msg }}</div>
            <div class="actions">
              <button class="primary" :disabled="saving" @click="applyHoliday('add')"><AppIcon name="check" size="sm" />設為放假</button>
              <button class="ghost" :disabled="saving" @click="applyHoliday('remove')">取消放假</button>
            </div>
          </div>
        </div>

        <div class="list-head">
          <h3>已設定嘅放假</h3>
          <button v-if="pastCount" class="ghost sm" @click="showPast = !showPast">{{ showPast ? '隱藏已過去' : `顯示已過去(${pastCount} 日)` }}</button>
        </div>
        <p v-if="!grouped.length" class="muted small">暫時未有{{ showPast ? '' : '之後嘅' }}放假日子。</p>
        <ul v-else class="hol-list">
          <li v-for="[date, ids, why] in grouped" :key="date">
            <span class="hol-date num">{{ dayMonthWeek(date) }}</span>
            <span class="reason-tag">{{ why }}</span>
            <span class="hol-subjects">
              <span v-for="id in ids" :key="id" class="badge neutral">
                {{ csById.get(id) ? csLabel(csById.get(id)) : '已刪除科目' }}
                <button class="x" title="取消呢科放假" @click="removeOne(date, id)">×</button>
              </span>
            </span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.back-link { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; color: var(--text-dim); text-decoration: none; margin-bottom: 6px; }
.back-link:hover { color: var(--primary); }
.section-title { display: flex; align-items: center; gap: 8px; margin: 0; }
.hint { margin: 6px 0 14px; font-size: 13.5px; }
.small { font-size: 13px; margin: 4px 0; }
.skeleton { height: 220px; }

.holiday-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(240px, 1fr); gap: 18px; align-items: start; }
.cal-wrap { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px; background: #fff; }
.legend { display: flex; gap: 14px; font-size: 12px; padding: 6px 8px 2px; }
.legend span { display: inline-flex; align-items: center; gap: 5px; }
.sw { width: 14px; height: 14px; border-radius: 3px; display: inline-block; }
.sw.sel { background: var(--primary); }
.sw.hol { background: #e2e8f0; }
.sw.today { background: transparent; border: 2px solid var(--accent); }

.side { display: flex; flex-direction: column; gap: 14px; }
.side-block { border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; background: var(--surface-2); }
.side-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.label { font-weight: 600; font-size: 13.5px; }
.check { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 14px; }
.check:hover { background: #fff; }
.check.on { color: var(--primary-dark); font-weight: 600; }
.check input { accent-color: var(--primary); width: 16px; height: 16px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 4px 3px 10px; border-radius: 999px; background: var(--primary-bg); color: var(--primary-dark); font-size: 13px; font-weight: 600; border: 1px solid var(--primary-border); }
.x { min-height: 0; min-width: 0; padding: 0 6px; border: none; background: transparent; color: inherit; font-size: 15px; line-height: 1.2; }
.x:hover { color: var(--danger); background: transparent; }
.actions { display: flex; gap: 8px; }
.actions button { flex: 1; }

.list-head { display: flex; align-items: center; justify-content: space-between; margin: 22px 0 8px; }
.list-head h3 { margin: 0; font-size: 15px; }
.hol-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.hol-list li { display: flex; gap: 14px; padding: 8px 4px; border-top: 1px solid var(--border); align-items: baseline; }
.hol-date { min-width: 92px; font-weight: 700; }
.reason-tag { flex-shrink: 0; font-size: 12px; padding: 2px 8px; border-radius: 999px; background: var(--accent-bg); color: var(--accent); font-weight: 600; }
.reason-switch { width: 100%; }
.reason-switch button { flex: 1; font-size: 13px; padding-left: 4px; padding-right: 4px; }
.hol-subjects { display: flex; flex-wrap: wrap; gap: 6px; }
.hol-subjects .badge { gap: 2px; }

.period-list { display: flex; flex-direction: column; }
.period-row { display: flex; align-items: center; gap: 14px; padding: 10px 4px; border-top: 1px solid var(--border); }
.period-name { flex: 1; font-weight: 600; min-width: 140px; }
.weekdays { display: inline-flex; gap: 4px; }
.wd { min-width: 34px; min-height: 34px; padding: 0; border-radius: 50%; font-size: 13px; color: var(--text-dim); }
.wd.on { background: var(--primary); border-color: var(--primary); color: #fff; font-weight: 700; }
.wd.on:hover { background: var(--primary-dark); color: #fff; }
.mode-switch { width: 100%; }
.mode-switch button { flex: 1; font-size: 13px; }
.preview { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.preview li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.preview-subjects { font-size: 13px; color: var(--text); }
.small-box { font-size: 13px; }
.saved { display: inline-flex; align-items: center; gap: 4px; color: var(--success); font-size: 13px; opacity: 0; transition: opacity .2s; width: 70px; }
.saved.show { opacity: 1; }

@media (max-width: 760px) {
  .holiday-grid { grid-template-columns: 1fr; }
  .period-row { flex-wrap: wrap; gap: 8px; }
  .period-name { flex-basis: 100%; }
  .saved { width: auto; }
}
</style>
