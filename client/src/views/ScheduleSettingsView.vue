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

// ---- 固定堂數 ----
const periodSaving = reactive({});
const periodSaved = reactive({});
async function setPeriodMode(cs, mode) {
  if (cs.period_mode === mode) return;
  const old = cs.period_mode;
  cs.period_mode = mode;
  periodSaving[cs.id] = true;
  periodSaved[cs.id] = false;
  try {
    await http.put(`/teacher/class-subjects/${cs.id}/period-mode`, { periodMode: mode });
    periodSaved[cs.id] = true;
    setTimeout(() => (periodSaved[cs.id] = false), 1800);
  } catch (e) {
    cs.period_mode = old;
    alert(e.response?.data?.error || '儲存失敗');
  } finally {
    periodSaving[cs.id] = false;
  }
}

// ---- 放假:多選日子 + 多選科目 ----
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
  const ids = new Set(checkedIds.value);
  return [...new Set(holidays.value.filter((h) => ids.has(h.class_subject_id)).map((h) => h.date))];
});
const toDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const attributes = computed(() => [
  { key: 'today', dot: { style: { backgroundColor: 'var(--accent)' } }, dates: new Date() },
  {
    key: 'holiday',
    highlight: { color: 'gray', fillMode: 'light' },
    dates: holidayDatesForChecked.value.map(toDate),
    popover: { label: '已設為放假', visibility: 'hover' },
  },
  { key: 'selected', highlight: { color: 'teal', fillMode: 'solid' }, dates: selectedDates.value.map(toDate) },
  // dates 係空陣列嘅 attribute 會令 V-Calendar 報錯,先過濾走
].filter((a) => !Array.isArray(a.dates) || a.dates.length));

const columns = ref(window.matchMedia('(min-width: 760px)').matches ? 2 : 1);

const saving = ref(false);
const msg = ref('');
const err = ref('');
async function applyHoliday(action) {
  msg.value = '';
  err.value = '';
  if (!selectedDates.value.length) return (err.value = '請先喺日曆揀日子');
  if (!checkedIds.value.length) return (err.value = '請最少揀一個科目');
  saving.value = true;
  try {
    await http.post('/teacher/holidays', { classSubjectIds: checkedIds.value, dates: selectedDates.value, action });
    msg.value = `已${action === 'add' ? '設為放假' : '取消放假'}:${selectedDates.value.length} 日 × ${checkedIds.value.length} 個科目`;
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
    if (!map.has(h.date)) map.set(h.date, []);
    map.get(h.date).push(h.class_subject_id);
  }
  return [...map].sort(([a], [b]) => (a < b ? -1 : 1));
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
      <p class="muted" style="margin: 4px 0 0">設定每個科目固定上單課定連續兩節,同埋邊幾日唔使點名。</p>
    </div>

    <div v-if="loadErr" class="error-box">{{ loadErr }}</div>
    <div v-if="loading" class="card skeleton" />

    <template v-else>
      <!-- 放假 -->
      <section class="card">
        <h2 class="section-title"><AppIcon name="calendar" />放假日子</h2>
        <p class="muted hint">喺日曆撳日子(可以揀多日,再撳一次取消),再剔要放假嘅科目,然後撳「設為放假」。放假嘅日子喺點名日曆唔會當漏點。</p>

        <div class="holiday-grid">
          <div class="cal-wrap">
            <Calendar
              :attributes="attributes"
              :columns="columns"
              locale="zh-TW"
              :first-day-of-week="1"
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
            <div class="side-block">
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
              <div v-else class="chips">
                <span v-for="d in selectedDates" :key="d" class="chip">
                  {{ dayMonthWeek(d) }}
                  <button class="x" :aria-label="`移除 ${d}`" @click="removeSelected(d)">×</button>
                </span>
              </div>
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
          <li v-for="[date, ids] in grouped" :key="date">
            <span class="hol-date num">{{ dayMonthWeek(date) }}</span>
            <span class="hol-subjects">
              <span v-for="id in ids" :key="id" class="badge neutral">
                {{ csById.get(id) ? csLabel(csById.get(id)) : '已刪除科目' }}
                <button class="x" title="取消呢科放假" @click="removeOne(date, id)">×</button>
              </span>
            </span>
          </li>
        </ul>
      </section>

      <!-- 固定堂數 -->
      <section class="card">
        <h2 class="section-title"><AppIcon name="clock" />固定堂數</h2>
        <p class="muted hint">揀好之後,點名嗰陣會自動用呢個堂數,唔使每次再揀。</p>
        <div class="period-list">
          <div v-for="cs in classSubjects" :key="cs.id" class="period-row">
            <span class="period-name">{{ csLabel(cs) }}</span>
            <div class="segmented" role="radiogroup" :aria-label="`${csLabel(cs)} 堂數`">
              <button role="radio" :aria-checked="cs.period_mode !== 'double'" :class="{ active: cs.period_mode !== 'double' }" :disabled="periodSaving[cs.id]" @click="setPeriodMode(cs, 'single')">單課</button>
              <button role="radio" :aria-checked="cs.period_mode === 'double'" :class="{ active: cs.period_mode === 'double' }" :disabled="periodSaving[cs.id]" @click="setPeriodMode(cs, 'double')">連續兩節</button>
            </div>
            <span class="saved" :class="{ show: periodSaved[cs.id] }"><AppIcon name="checkCircle" size="sm" />已儲存</span>
          </div>
        </div>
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
.sw { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
.sw.sel { background: var(--primary); }
.sw.hol { background: #e2e8f0; }
.sw.today { background: var(--accent); width: 6px; height: 6px; }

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
.hol-subjects { display: flex; flex-wrap: wrap; gap: 6px; }
.hol-subjects .badge { gap: 2px; }

.period-list { display: flex; flex-direction: column; }
.period-row { display: flex; align-items: center; gap: 14px; padding: 10px 4px; border-top: 1px solid var(--border); }
.period-name { flex: 1; font-weight: 600; }
.saved { display: inline-flex; align-items: center; gap: 4px; color: var(--success); font-size: 13px; opacity: 0; transition: opacity .2s; width: 70px; }
.saved.show { opacity: 1; }

@media (max-width: 760px) {
  .holiday-grid { grid-template-columns: 1fr; }
  .period-row { flex-wrap: wrap; gap: 8px; }
  .period-name { flex-basis: 100%; }
  .saved { width: auto; }
}
</style>
