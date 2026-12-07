<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRoute, onBeforeRouteLeave } from 'vue-router';
import { downloadFile } from '../utils/download';
import http from '../api/http';
import ScorePicker from '../components/ScorePicker.vue';
import AttendanceStatusPicker from '../components/AttendanceStatusPicker.vue';
import AppIcon from '../components/AppIcon.vue';
import RecordsViewer from '../components/RecordsViewer.vue';
import { DatePicker } from 'v-calendar';
import 'v-calendar/style.css';
import { localDateStr, fullDateWeek } from '../utils/date';

const route = useRoute();
const csId = computed(() => route.params.id);

const info = ref(null);
const roster = ref([]);
const meta = ref({ presetScores: [100, 80, 60, 40], singleStatusOptions: [], doubleStatusOptions: [] });

const activeTab = ref('daily');
const tabs = [
  { key: 'daily', label: '今日課堂記錄', icon: 'clipboard' },
  { key: 'tests', label: '大測 / 小測', icon: 'award' },
  { key: 'records', label: '查看記錄', icon: 'users' },
  { key: 'export', label: '匯出 Excel', icon: 'file' },
];

function todayStr() {
  return localDateStr();
}

// ---- 日曆:已點名嘅日子加綠點;放假嘅日子灰色字 ----
const calRecorded = ref([]);
const calHolidays = ref([]);
async function loadCalendar() {
  try {
    const { data } = await http.get(`/teacher/class-subjects/${csId.value}/calendar`);
    calRecorded.value = data.recorded;
    calHolidays.value = data.holidays;
  } catch {
    /* 日曆標記失敗唔影響點名 */
  }
}
const toDate = (str) => {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const calAttributes = computed(() => [
  // 成格塗色:綠色 = 已點名,灰色 = 放假(cell-fill 嘅樣式喺 style.css)
  { key: 'recorded', highlight: { color: 'green', fillMode: 'light', class: 'cell-fill fill-recorded' }, dates: calRecorded.value.map(toDate), popover: { label: '已點名', visibility: 'hover' } },
  { key: 'holiday', highlight: { color: 'gray', fillMode: 'light', class: 'cell-fill fill-holiday' }, content: { class: 'cal-holiday' }, dates: calHolidays.value.map(toDate), popover: { label: '放假', visibility: 'hover' } },
  // dates 係空陣列嘅 attribute 會令 V-Calendar 報錯,先過濾走
].filter((a) => a.dates.length));
const selectAttr = { highlight: { color: 'teal', fillMode: 'solid', class: 'cell-fill fill-selected' } };
const isHoliday = computed(() => calHolidays.value.includes(dailyDate.value));
const dateModel = computed({
  get: () => toDate(dailyDate.value),
  set: (v) => {
    if (v) dailyDate.value = localDateStr(v);
  },
});
function shiftDay(n) {
  const d = toDate(dailyDate.value);
  d.setDate(d.getDate() + n);
  dailyDate.value = localDateStr(d);
}
// 跳去上 / 下個月同一日(月尾就跳去嗰個月最後一日)
function shiftMonth(n) {
  const d = toDate(dailyDate.value);
  const day = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  dailyDate.value = localDateStr(target);
}

// ---- 今日課堂記錄 (出席 / 表現分 / 堂課分 合併一齊填,一次過儲存) ----
const dailyDate = ref(todayStr());
const periodMode = ref('single');
// 日間課程 / 夜間課程:夜間係選填(唔係每班都有夜間)。日間已經點到名(出席/遲到)嘅學生,
// 夜間唔使再點,夜間名單淨係得日間未點到(缺席,或者嗰日日間未點名)嘅學生
const sessionType = ref('day');
const dayExists = ref(false);
const nightExists = ref(false);
const dayPresentIds = ref(new Set());
const nightPresentIds = ref(new Set());
const dailyRoster = computed(() =>
  sessionType.value === 'night' ? roster.value.filter((s) => !dayPresentIds.value.has(s.id)) : roster.value
);
const nightNotNeeded = computed(() => sessionType.value === 'night' && roster.value.length > 0 && dailyRoster.value.length === 0);
const attendanceStatus = reactive({});
const performanceScores = reactive({});
const lessonScores = reactive({});
const dailyLoading = ref(false);
const dailySaving = ref(false);
const dailyMsg = ref('');
const dailyErr = ref('');

const attendanceStatusOptions = computed(() =>
  periodMode.value === 'double' ? meta.value.doubleStatusOptions : meta.value.singleStatusOptions
);

function scoreOf(status) {
  const opt = attendanceStatusOptions.value.find((o) => o.status === status);
  return opt ? opt.score : null;
}

// 出席分為 0(缺席)嘅學生,表現分應該跟住為 0。
// 表現分/堂課分係日間夜間共用(每日一個),所以日間缺席但夜間有出席嘅學生唔當缺席,
// 唔好喺日間畫面將佢夜間攞到嘅分拉返做 0
// 豁免(病假 / 事假 / 學校活動):唔當缺席,嗰日表現分同堂課分都唔填,匯出寫「豁」
function isExempt(studentId) {
  return attendanceStatus[studentId] === 'exempt';
}
function isAbsent(studentId) {
  if (isExempt(studentId)) return false;
  if (sessionType.value === 'day' && nightPresentIds.value.has(studentId)) return false;
  return scoreOf(attendanceStatus[studentId]) === 0;
}

// 未揀出席狀態之前,唔可以填表現分/堂課分(要先決定咗出席先可以評分)
function hasAttendance(studentId) {
  return !!attendanceStatus[studentId];
}

// 表現分揀嘅掣係咪要鎖住:未揀出席,或者已經係缺席
function performanceLocked(studentId) {
  return !hasAttendance(studentId) || isAbsent(studentId) || isExempt(studentId);
}

// 堂課分揀嘅掣係咪要鎖住:淨係未揀出席先鎖。缺席嘅學生都可以畀堂課分(例如事後補交),
// 唔會好似表現分咁固定做 0
function lessonLocked(studentId) {
  return !hasAttendance(studentId) || isExempt(studentId);
}

// 每行嘅顏色:出席(準時/遲到等)用亮綠色;缺席但有做堂(堂課分 > 0)用橙色;其他唔加色
function rowClass(studentId) {
  if (!hasAttendance(studentId)) return '';
  if (isExempt(studentId)) return 'row-exempt';
  if (!isAbsent(studentId)) return 'row-present';
  return Number(lessonScores[studentId]) > 0 ? 'row-absent-work' : '';
}

// 頂部統計:準時 / 遲到(含部分出席)/ 缺席 / 未點名 + 表現分、堂課分已填人數
function isFilled(v) {
  return v !== undefined && v !== null && v !== '';
}
const dailyStats = computed(() => {
  const st = { total: dailyRoster.value.length, onTime: 0, late: 0, absent: 0, exempt: 0, unmarked: 0, perf: 0, lesson: 0 };
  for (const s of dailyRoster.value) {
    const a = attendanceStatus[s.id];
    if (!a) st.unmarked++;
    else if (a === 'on_time') st.onTime++;
    else if (a === 'absent') st.absent++;
    else if (a === 'exempt') st.exempt++;
    else st.late++;
    if (isFilled(performanceScores[s.id])) st.perf++;
    if (isFilled(lessonScores[s.id])) st.lesson++;
  }
  st.marked = st.total - st.unmarked;
  st.pct = st.total ? Math.round((st.marked / st.total) * 100) : 0;
  return st;
});

function clearMap(map) {
  Object.keys(map).forEach((k) => delete map[k]);
}

// 出席狀態一改(包括套用全部出席),即刻檢查:缺席嘅學生表現分固定拉做 0(堂課分唔郁)
watch(
  attendanceStatus,
  () => {
    for (const s of dailyRoster.value) {
      if (isAbsent(s.id)) performanceScores[s.id] = 0;
    }
  },
  { deep: true }
);

async function loadDaily() {
  dailyMsg.value = '';
  dailyErr.value = '';
  dailyLoading.value = true;
  try {
    const [attRes, perfRes, lessonRes] = await Promise.all([
      http.get(`/teacher/class-subjects/${csId.value}/attendance`, {
        params: { date: dailyDate.value, sessionType: sessionType.value },
      }),
      http.get(`/teacher/class-subjects/${csId.value}/performance_scores`, { params: { date: dailyDate.value } }),
      http.get(`/teacher/class-subjects/${csId.value}/lesson_scores`, { params: { date: dailyDate.value } }),
    ]);
    // 已經點過名就用返嗰次嘅堂數;未點過就用科目固定嘅堂數(喺「放假及堂數設定」改)
    const loadedMode = attRes.data.exists ? attRes.data.periodMode || 'single' : info.value?.period_mode || 'single';
    // 由載入改 periodMode 唔應該觸發下面「改堂數就清空出席」嗰個 watcher(佢係非同步行,
    // 會喺填好記錄之後先清,將啱啱載入嘅出席狀態洗走)
    if (periodMode.value !== loadedMode) skipPeriodClear = true;
    periodMode.value = loadedMode;
    dayExists.value = !!attRes.data.dayExists;
    nightExists.value = !!attRes.data.nightExists;
    dayPresentIds.value = new Set(attRes.data.dayPresentStudentIds || []);
    nightPresentIds.value = new Set(attRes.data.nightPresentStudentIds || []);
    clearMap(attendanceStatus);
    for (const r of attRes.data.records) attendanceStatus[r.student_id] = r.status;
    clearMap(performanceScores);
    for (const r of perfRes.data.records) performanceScores[r.student_id] = r.score;
    clearMap(lessonScores);
    autoLessonIds.clear();
    blankLessonIds.clear();
    for (const r of lessonRes.data.records) lessonScores[r.student_id] = r.score;
  } finally {
    dailyLoading.value = false;
  }
  // 等「缺席表現分拉做 0」等 watcher 行完先影快照,咁載入後自動調整嘅值唔會當成未儲存改動
  await nextTick();
  markClean();
}

// ---- 未儲存提示 ----
// 載入 / 儲存 / 刪除之後影低一份快照,同目前填緊嘅內容比較,唔同就代表有未儲存嘅改動
const savedSnapshot = ref('');
function currentSnapshot() {
  return JSON.stringify([attendanceStatus, performanceScores, lessonScores, periodMode.value, [...blankLessonIds].sort()]);
}
function markClean() {
  savedSnapshot.value = currentSnapshot();
}
const dailyDirty = computed(() => !dailyLoading.value && savedSnapshot.value !== '' && currentSnapshot() !== savedSnapshot.value);
function confirmDiscard() {
  return !dailyDirty.value || confirm('今日課堂記錄有未儲存嘅改動,確定要離開?未儲存嘅內容會遺失。');
}

let revertingSwitch = false;
watch([dailyDate, sessionType, activeTab], ([, , tab], [oldDate, oldSession, oldTab]) => {
  if (revertingSwitch) {
    revertingSwitch = false;
    return;
  }
  // 由「今日課堂記錄」轉日期 / 課程 / 分頁之前,有未儲存改動就先問一問,唔想走就還原返
  if (oldTab === 'daily' && dailyDirty.value && !confirmDiscard()) {
    revertingSwitch = true;
    dailyDate.value = oldDate;
    sessionType.value = oldSession;
    activeTab.value = oldTab;
    return;
  }
  if (oldTab === 'daily' && tab !== 'daily') savedSnapshot.value = '';
  if (tab === 'daily' && csId.value) loadDaily();
});
let skipPeriodClear = false;
watch(periodMode, () => {
  if (skipPeriodClear) {
    skipPeriodClear = false;
    return;
  }
  clearMap(attendanceStatus);
  // 自動補嘅堂課分(預設 100)跟住出席一齊清走,老師手動填嘅就保留
  for (const id of autoLessonIds) delete lessonScores[id];
  autoLessonIds.clear();
  blankLessonIds.clear();
});

onBeforeRouteLeave(() => confirmDiscard());
function onBeforeUnload(e) {
  if (dailyDirty.value) {
    e.preventDefault();
    e.returnValue = '';
  }
}
// Ctrl+S / ⌘+S 快速儲存
function onKeydown(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && activeTab.value === 'daily') {
    e.preventDefault();
    if (!dailySaving.value && !dailyLoading.value && !nightNotNeeded.value) saveDaily();
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('keydown', onKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload);
  window.removeEventListener('keydown', onKeydown);
});

// ---- 出席學生堂課分預設 100 ----
// 老師揀咗出席(準時/遲到等)而堂課分仲係空,就自動填 100;記低邊啲係自動填,
// 之後改返做缺席就清返自動填嘅 100,老師自己揀過嘅分就唔郁
const DEFAULT_LESSON_SCORE = 100;
const autoLessonIds = new Set();
// 老師特登揀「留空」嘅學生:唔會再被自動填 100,儲存時會刪走嗰日已有嘅堂課分
const blankLessonIds = reactive(new Set());
function setAttendance(studentId, status) {
  attendanceStatus[studentId] = status;
  if (status === 'exempt') {
    // 豁免:清走嗰日嘅表現分同堂課分,儲存時會刪走伺服器上已有嘅分
    delete performanceScores[studentId];
    delete lessonScores[studentId];
    autoLessonIds.delete(studentId);
    blankLessonIds.delete(studentId);
    return;
  }
  const empty = !isFilled(lessonScores[studentId]);
  if (!isAbsent(studentId)) {
    // 堂課分係空,或者係之前缺席自動變嘅 0,就自動填返 100
    if ((empty || (autoLessonIds.has(studentId) && Number(lessonScores[studentId]) === 0)) && !blankLessonIds.has(studentId)) {
      lessonScores[studentId] = DEFAULT_LESSON_SCORE;
      autoLessonIds.add(studentId);
    }
  } else if (autoLessonIds.has(studentId)) {
    // 自動填 / 快速套用嘅堂課分,改做缺席就變 0(老師逐個揀過嘅分就唔郁)
    lessonScores[studentId] = 0;
  }
}
function setLessonScore(studentId, v) {
  lessonScores[studentId] = v;
  autoLessonIds.delete(studentId);
  if (isFilled(v)) blankLessonIds.delete(studentId);
}
function markLessonBlank(studentId) {
  delete lessonScores[studentId];
  autoLessonIds.delete(studentId);
  blankLessonIds.add(studentId);
}

// ---- 快速填寫 ----
const bulkAttendanceStatus = ref('');
const bulkPerformanceScore = ref(null);
const bulkLessonScore = ref(null);

function applyBulkAttendance() {
  if (!bulkAttendanceStatus.value) return;
  for (const s of dailyRoster.value) setAttendance(s.id, bulkAttendanceStatus.value);
}
// 一撳將「未點名」嘅學生設為準時,已經揀咗狀態嘅唔郁
function markRestOnTime() {
  for (const s of dailyRoster.value) if (!hasAttendance(s.id)) setAttendance(s.id, 'on_time');
}
// 套用全部表現分/堂課分嗰陣:未揀出席狀態嘅學生跳過(唔郁佢)。
// 缺席嘅學生一律填 0:表現分會鎖死喺 0;堂課分就只係預設 0,老師之後仍然可以逐個改
function applyBulkPerformance() {
  if (bulkPerformanceScore.value === null || bulkPerformanceScore.value === '') return;
  for (const s of dailyRoster.value) {
    if (!hasAttendance(s.id) || isExempt(s.id)) continue;
    performanceScores[s.id] = isAbsent(s.id) ? 0 : Number(bulkPerformanceScore.value);
  }
}
function applyBulkLesson() {
  if (bulkLessonScore.value === null || bulkLessonScore.value === '') return;
  for (const s of dailyRoster.value) {
    if (!hasAttendance(s.id) || isExempt(s.id)) continue;
    lessonScores[s.id] = isAbsent(s.id) ? 0 : Number(bulkLessonScore.value);
    // 快速套用嘅分當自動分處理:之後改做缺席會自動變 0
    autoLessonIds.add(s.id);
    blankLessonIds.delete(s.id);
  }
}

// ---- 儲存 (出席/表現分:淨係填咗至少一個學生嘅先會檢查/儲存,填咗就要成班填晒;
//           堂課分:唔一定要填,得幾個學生有分都可以淨係儲存嗰幾個,唔使成班填晒) ----
function buildCategoryPlan(map, label, { requireComplete = true, skipExempt = false } = {}) {
  // 表現分 / 堂課分:豁免嘅學生唔使填,唔計入「成班填晒」
  const pool = skipExempt ? dailyRoster.value.filter((s) => !isExempt(s.id)) : dailyRoster.value;
  const touched = pool.filter((s) => map[s.id] !== undefined && map[s.id] !== null && map[s.id] !== '');
  if (touched.length === 0) return { skip: true, touched };
  if (requireComplete && touched.length !== pool.length) {
    return { skip: false, error: `「${label}」仲有 ${pool.length - touched.length} 位學生未填`, touched };
  }
  return { skip: false, error: null, touched };
}

async function saveDaily() {
  dailyErr.value = '';
  dailyMsg.value = '';
  if (nightNotNeeded.value) {
    dailyErr.value = '呢日日間課程全部學生都點到名,夜間課程唔使再點名';
    return;
  }

  const attPlan = buildCategoryPlan(attendanceStatus, '出席狀態');
  const perfPlan = buildCategoryPlan(performanceScores, '表現分', { skipExempt: true });
  const lessonPlan = buildCategoryPlan(lessonScores, '堂課分', { requireComplete: false, skipExempt: true });
  const exemptStudents = dailyRoster.value.filter((s) => isExempt(s.id));
  const lessonBlanks = dailyRoster.value.filter(
    (s) => !isExempt(s.id) && blankLessonIds.has(s.id) && !isFilled(lessonScores[s.id])
  );
  const lessonSkip = lessonPlan.skip && lessonBlanks.length === 0 && exemptStudents.length === 0;
  // 冇人填表現分,但有豁免學生:都要傳去刪走佢哋嗰日可能已有嘅表現分
  const perfSkip = perfPlan.skip && exemptStudents.length === 0;

  const errors = [attPlan, perfPlan, lessonPlan].filter((p) => p.error).map((p) => p.error);
  if (errors.length > 0) {
    dailyErr.value = errors.join('; ');
    return;
  }
  if (attPlan.skip && perfSkip && lessonSkip) {
    dailyErr.value = '請至少填寫一種分數先可以儲存';
    return;
  }

  dailySaving.value = true;
  const saved = [];
  try {
    const tasks = [];
    if (!attPlan.skip) {
      const records = dailyRoster.value.map((s) => ({ studentId: s.id, status: attendanceStatus[s.id] }));
      tasks.push(
        http
          .post(`/teacher/class-subjects/${csId.value}/attendance`, {
            date: dailyDate.value,
            periodMode: periodMode.value,
            sessionType: sessionType.value,
            records,
          })
          .then(() => {
            saved.push(sessionType.value === 'night' ? '夜間出席' : '日間出席');
            const presentIds = new Set(records.filter((r) => r.status !== 'absent').map((r) => r.studentId));
            if (sessionType.value === 'night') {
              nightExists.value = true;
              nightPresentIds.value = presentIds;
            } else {
              dayExists.value = true;
              dayPresentIds.value = presentIds;
            }
          })
      );
    }
    if (!perfSkip) {
      // 豁免嘅學生傳 null,伺服器會刪走佢嗰日嘅表現分
      const records = perfPlan.skip
        ? exemptStudents.map((s) => ({ studentId: s.id, score: null }))
        : dailyRoster.value.map((s) => ({ studentId: s.id, score: isExempt(s.id) ? null : performanceScores[s.id] }));
      tasks.push(
        http
          .post(`/teacher/class-subjects/${csId.value}/performance_scores`, { date: dailyDate.value, records })
          .then(() => saved.push('表現分'))
      );
    }
    if (!lessonSkip) {
      // 留空嘅學生傳 null,伺服器會刪走佢嗰日嘅堂課分
      const records = [
        ...lessonPlan.touched.map((s) => ({ studentId: s.id, score: lessonScores[s.id] })),
        ...lessonBlanks.map((s) => ({ studentId: s.id, score: null })),
        ...exemptStudents.map((s) => ({ studentId: s.id, score: null })),
      ];
      tasks.push(
        http
          .post(`/teacher/class-subjects/${csId.value}/lesson_scores`, { date: dailyDate.value, records })
          .then(() => saved.push('堂課分'))
      );
    }
    await Promise.all(tasks);
    dailyMsg.value = `已儲存:${saved.join('、')}`;
    markClean();
    loadCalendar();
  } catch (e) {
    dailyErr.value = e.response?.data?.error || '儲存失敗,請重試';
  } finally {
    dailySaving.value = false;
  }
}

async function deleteDaily() {
  dailyErr.value = '';
  dailyMsg.value = '';
  if (!confirm(`確定要刪除 ${dailyDate.value} 呢日嘅出席(日間及夜間)、表現分、堂課分記錄?呢個動作不可還原。`)) return;
  dailySaving.value = true;
  try {
    await http.delete(`/teacher/class-subjects/${csId.value}/daily-record`, { params: { date: dailyDate.value } });
    dayExists.value = false;
    nightExists.value = false;
    dayPresentIds.value = new Set();
    nightPresentIds.value = new Set();
    clearMap(attendanceStatus);
    clearMap(performanceScores);
    clearMap(lessonScores);
    autoLessonIds.clear();
    blankLessonIds.clear();
    dailyMsg.value = `已刪除 ${dailyDate.value} 呢日嘅記錄`;
    markClean();
    loadCalendar();
  } catch (e) {
    dailyErr.value = e.response?.data?.error || '刪除失敗,請重試';
  } finally {
    dailySaving.value = false;
  }
}

// ---- 大測 ----
const tests = ref([]);
const testsLoading = ref(false);
const newTestName = ref('');
const newTestDate = ref(todayStr());
const newTestKind = ref('major'); // major 大測 / quiz 小測
const selectedTestId = ref(null);
const testScores = reactive({});
// 大測改正:派卷後學生改正,原始分 +10(最多 100)
const CORRECTION_BONUS = 10;
const testCorrected = reactive({});
// 未測驗:暫時冇分,唔計入平均
const testUntested = reactive({});
function markUntested(id) {
  testUntested[id] = true;
  delete testScores[id];
  testCorrected[id] = false;
}
function onTestScorePick(id, v) {
  if (v !== null && v !== undefined && v !== '') delete testUntested[id];
}
function setRestUntested() {
  for (const s of roster.value) if (!hasTestScore(s.id)) markUntested(s.id);
}
function hasTestScore(id) {
  if (testUntested[id]) return false;
  return testScores[id] !== undefined && testScores[id] !== null && testScores[id] !== '';
}
function testFinal(id) {
  if (!hasTestScore(id)) return null;
  const base = Number(testScores[id]);
  return testCorrected[id] ? Math.min(100, base + CORRECTION_BONUS) : base;
}
function toggleCorrected(id) {
  testCorrected[id] = !testCorrected[id];
}
function setAllCorrected(on) {
  for (const s of roster.value) {
    if (on ? hasTestScore(s.id) : true) testCorrected[s.id] = on;
  }
}
const testStats = computed(() => {
  const ids = roster.value.filter((s) => hasTestScore(s.id)).map((s) => s.id);
  const avgOf = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null);
  return {
    filled: ids.length,
    untested: roster.value.filter((s) => testUntested[s.id]).length,
    empty: roster.value.filter((s) => !testUntested[s.id] && !hasTestScore(s.id)).length,
    corrected: ids.filter((id) => testCorrected[id]).length,
    baseAvg: avgOf(ids.map((id) => Number(testScores[id]))),
    finalAvg: avgOf(ids.map((id) => testFinal(id))),
  };
});
const testScoresLoading = ref(false);
const testScoresSaving = ref(false);
const testMsg = ref('');
const testErr = ref('');

async function loadTests() {
  testsLoading.value = true;
  try {
    const { data } = await http.get(`/teacher/class-subjects/${csId.value}/tests`);
    tests.value = data;
  } finally {
    testsLoading.value = false;
  }
}

async function createTest() {
  testErr.value = '';
  if (!newTestName.value || !newTestDate.value) {
    testErr.value = '請輸入測驗名稱同日期';
    return;
  }
  await http.post(`/teacher/class-subjects/${csId.value}/tests`, { name: newTestName.value, date: newTestDate.value, kind: newTestKind.value });
  newTestName.value = '';
  await loadTests();
}

// 修改測驗(揀錯日期、名稱、大測/小測都可以改,分數唔受影響)
const selectedTest = computed(() => tests.value.find((t) => t.id === selectedTestId.value) || null);
const editingTest = ref(false);
const editTestForm = reactive({ name: '', date: '', kind: 'major' });
const editTestSaving = ref(false);
function startEditTest() {
  const t = selectedTest.value;
  if (!t) return;
  editTestForm.name = t.name;
  editTestForm.date = t.date;
  editTestForm.kind = t.kind === 'quiz' ? 'quiz' : 'major';
  testErr.value = '';
  testMsg.value = '';
  editingTest.value = true;
}
async function saveEditTest() {
  testErr.value = '';
  if (!editTestForm.name.trim() || !editTestForm.date) {
    testErr.value = '請輸入測驗名稱同日期';
    return;
  }
  editTestSaving.value = true;
  try {
    await http.put(`/teacher/tests/${selectedTestId.value}`, { name: editTestForm.name.trim(), date: editTestForm.date, kind: editTestForm.kind });
    editingTest.value = false;
    testMsg.value = '測驗資料已更新';
    await loadTests();
  } catch (e) {
    testErr.value = e.response?.data?.error || '更新失敗';
  } finally {
    editTestSaving.value = false;
  }
}

async function selectTest(testId) {
  editingTest.value = false;
  selectedTestId.value = testId;
  testMsg.value = '';
  testErr.value = '';
  testScoresLoading.value = true;
  try {
    const { data } = await http.get(`/teacher/tests/${testId}/scores`);
    clearMap(testScores);
    clearMap(testCorrected);
    clearMap(testUntested);
    for (const r of data.records) {
      if (r.untested) {
        testUntested[r.student_id] = true;
        continue;
      }
      testScores[r.student_id] = r.base_score ?? r.score;
      testCorrected[r.student_id] = !!r.corrected;
    }
  } finally {
    testScoresLoading.value = false;
  }
}

async function saveTestScores() {
  testErr.value = '';
  testMsg.value = '';
  const records = roster.value
    .filter((s) => hasTestScore(s.id) || testUntested[s.id])
    .map((s) =>
      testUntested[s.id]
        ? { studentId: s.id, untested: true }
        : { studentId: s.id, score: Number(testScores[s.id]), corrected: !!testCorrected[s.id] }
    );
  testScoresSaving.value = true;
  try {
    await http.post(`/teacher/tests/${selectedTestId.value}/scores`, { records });
    testMsg.value = '測驗分數已儲存';
  } catch (e) {
    testErr.value = e.response?.data?.error || '儲存失敗';
  } finally {
    testScoresSaving.value = false;
  }
}

watch(activeTab, (tab) => {
  if (tab === 'tests' && csId.value) loadTests();
});

const exportUrl = computed(() => `/teacher/class-subjects/${csId.value}/export`);
const exporting = ref(false);
const exportErr = ref('');
async function doExport() {
  exportErr.value = '';
  exporting.value = true;
  try {
    await downloadFile(exportUrl.value, `${info.value?.class_name || ''}_${info.value?.subject_name || ''}.xlsx`);
  } catch (e) {
    exportErr.value = e.message || '匯出失敗,請重試';
  } finally {
    exporting.value = false;
  }
}

onMounted(async () => {
  // class_type(普中/職中)會影響單節出席「遲到」嘅分數,要先攞返班級資訊先可以攞啱嘅 meta
  // 班級資訊已經包埋 meta(出席狀態選項),同花名冊、日曆標記一齊並行攞,唔使逐個等
  loadCalendar();
  const [infoRes, rosterRes] = await Promise.all([
    http.get(`/teacher/class-subjects/${csId.value}`),
    http.get(`/teacher/class-subjects/${csId.value}/roster`),
  ]);
  info.value = infoRes.data;
  roster.value = rosterRes.data;
  meta.value = infoRes.data.meta || (await http.get('/teacher/meta', { params: { classType: info.value?.class_type } })).data;
  await loadDaily();
});
</script>

<template>
  <div class="page">
    <!-- 頁首:班級資料 -->
    <header class="ws-header">
      <router-link :to="{ name: 'home' }" class="back-link"><AppIcon name="chevronLeft" size="sm" />返回班級列表</router-link>
      <div class="row" style="gap: 10px; align-items: baseline">
        <h1 class="page-title">{{ info?.class_name || '…' }}<span class="title-sep">·</span>{{ info?.subject_name }}</h1>
      </div>
      <div class="row meta-row">
        <span class="badge brand" v-if="info">{{ info.class_type === 'vocational' ? '職中' : '普中' }}</span>
        <span class="badge neutral" v-if="info?.homeroom_teacher">導師:{{ info.homeroom_teacher }}</span>
        <span class="badge neutral"><AppIcon name="users" size="sm" />共 {{ roster.length }} 位學生</span>
      </div>
    </header>

    <nav class="tabs" role="tablist" aria-label="課堂功能">
      <button
        v-for="t in tabs"
        :key="t.key"
        role="tab"
        :aria-selected="activeTab === t.key"
        :class="{ active: activeTab === t.key }"
        @click="activeTab = t.key"
      >
        <AppIcon :name="t.icon" size="sm" />{{ t.label }}
      </button>
    </nav>

    <!-- ================= 今日課堂記錄 ================= -->
    <template v-if="activeTab === 'daily'">
      <!-- 設定列 -->
      <section class="card controls">
        <div class="control">
          <span class="control-label"><AppIcon name="calendar" size="sm" />日期</span>
          <div class="date-nav">
            <button class="ghost sm icon-btn month-btn" aria-label="上個月" title="上個月" @click="shiftMonth(-1)">«</button>
            <button class="ghost sm icon-btn" aria-label="前一日" title="前一日" @click="shiftDay(-1)"><AppIcon name="chevronLeft" size="sm" /></button>
            <DatePicker v-model="dateModel" :attributes="calAttributes" :select-attribute="selectAttr" locale="zh-TW" color="teal" :popover="{ placement: 'bottom-start' }">
              <template #default="{ togglePopover }">
                <button class="date-btn" :class="{ holiday: isHoliday }" aria-label="揀日期" @click="togglePopover">
                  <AppIcon name="calendar" size="sm" />
                  <span class="num">{{ fullDateWeek(dailyDate) }}</span>
                  <span v-if="calRecorded.includes(dailyDate)" class="rec-tag">已點名</span>
                  <span class="caret" aria-hidden="true">▾</span>
                </button>
              </template>
              <template #footer>
                <div class="cal-legend">
                  <span><i class="lg recorded" />已點名</span>
                  <span><i class="lg holiday" />放假</span>
                  <span><i class="lg none" />未點名</span>
                </div>
              </template>
            </DatePicker>
            <button class="ghost sm icon-btn" aria-label="後一日" title="後一日" @click="shiftDay(1)"><AppIcon name="chevronRight" size="sm" /></button>
            <button class="ghost sm icon-btn month-btn" aria-label="下個月" title="下個月" @click="shiftMonth(1)">»</button>
            <button v-if="dailyDate !== todayStr()" class="ghost sm" @click="dailyDate = todayStr()">今日</button>
          </div>
        </div>
        <div class="control">
          <span class="control-label">課程</span>
          <div class="segmented" role="radiogroup" aria-label="課程">
            <button :class="{ active: sessionType === 'day' }" :aria-checked="sessionType === 'day'" role="radio" @click="sessionType = 'day'">
              <AppIcon name="sun" size="sm" />日間<i v-if="dayExists" class="done-dot" title="已點名" />
            </button>
            <button :class="{ active: sessionType === 'night' }" :aria-checked="sessionType === 'night'" role="radio" @click="sessionType = 'night'">
              <AppIcon name="moon" size="sm" />夜間(選填)<i v-if="nightExists" class="done-dot" title="已點名" />
            </button>
          </div>
        </div>
        <div class="control">
          <span class="control-label">堂數</span>
          <div class="period-fixed">
            <span class="badge brand">{{ periodMode === 'double' ? '連續兩節' : '單課' }}</span>
            <router-link :to="{ name: 'teacher-schedule' }" class="period-link" title="喺「放假及堂數設定」改呢科嘅固定堂數">更改</router-link>
          </div>
        </div>
        <div class="spacer" />
        <div class="row" style="gap: 8px">
          <router-link :to="{ name: 'class-draw', params: { id: csId }, query: { date: dailyDate } }" class="btn">
            <AppIcon name="target" size="sm" />抽籤轉盤
          </router-link>
          <button class="danger-ghost" :disabled="dailySaving || dailyLoading" @click="deleteDaily">
            <AppIcon name="trash" size="sm" />刪除呢日記錄
          </button>
        </div>
      </section>

      <div v-if="nightNotNeeded" class="success-box"><AppIcon name="checkCircle" size="sm" />呢日日間課程全部學生都點到名,夜間課程唔使再點名。</div>
      <div v-else-if="sessionType === 'night'" class="info-box">
        <AppIcon name="info" size="sm" />
        <span>夜間課程係選填,冇夜間課程可以唔使理。{{
          dayExists
            ? `日間已點到名嘅 ${roster.length - dailyRoster.length} 位學生唔使再點,下面淨係列出日間未點到嘅 ${dailyRoster.length} 位。`
            : '呢日日間未點名,所以列出全班學生。'
        }}</span>
      </div>

      <div v-if="isHoliday" class="info-box holiday-box">
        <AppIcon name="calendar" size="sm" />呢日已設為放假,唔使點名。如果其實有上堂,照樣點名儲存就得。
      </div>

      <!-- 統計 -->
      <section v-if="!nightNotNeeded" class="stats">
        <div class="stat progress-stat">
          <div class="stat-top">
            <span class="stat-label">點名進度</span>
            <span class="stat-value num">{{ dailyStats.marked }}<small>/{{ dailyStats.total }}</small></span>
          </div>
          <div class="bar" role="progressbar" :aria-valuenow="dailyStats.pct" aria-valuemin="0" aria-valuemax="100">
            <span class="bar-ok" :style="{ width: (dailyStats.total ? (dailyStats.onTime / dailyStats.total) * 100 : 0) + '%' }" />
            <span class="bar-warn" :style="{ width: (dailyStats.total ? (dailyStats.late / dailyStats.total) * 100 : 0) + '%' }" />
            <span class="bar-bad" :style="{ width: (dailyStats.total ? (dailyStats.absent / dailyStats.total) * 100 : 0) + '%' }" />
          </div>
        </div>
        <div class="stat tone-ok"><span class="stat-label"><i class="dot" />準時</span><span class="stat-value num">{{ dailyStats.onTime }}</span></div>
        <div class="stat tone-warn"><span class="stat-label"><i class="dot" />遲到</span><span class="stat-value num">{{ dailyStats.late }}</span></div>
        <div class="stat tone-bad"><span class="stat-label"><i class="dot" />缺席</span><span class="stat-value num">{{ dailyStats.absent }}<small v-if="dailyStats.exempt" class="exempt-count">豁免 {{ dailyStats.exempt }}</small></span></div>
        <div class="stat tone-none"><span class="stat-label"><i class="dot" />未點名</span><span class="stat-value num">{{ dailyStats.unmarked }}</span></div>
      </section>

      <!-- 學生名單 -->
      <section v-if="!nightNotNeeded" class="card roster-card">
        <div class="toolbar quick">
          <span class="quick-title"><AppIcon name="zap" size="sm" />快速填寫</span>
          <div class="field-group">
            <select v-model="bulkAttendanceStatus" aria-label="快速填寫出席狀態" style="min-width: 150px">
              <option value="" disabled>出席狀態</option>
              <option v-for="opt in attendanceStatusOptions" :key="opt.status" :value="opt.status">{{ opt.label }}</option>
            </select>
            <button class="sm" @click="applyBulkAttendance">套用全部</button>
            <button class="sm" :disabled="dailyStats.unmarked === 0" @click="markRestOnTime" title="只會改未揀出席狀態嘅學生">
              <AppIcon name="check" size="sm" />未點名設為準時
            </button>
          </div>
          <div class="divider" />
          <div class="field-group">
            <input type="number" min="0" max="100" placeholder="表現分" aria-label="快速填寫表現分" v-model="bulkPerformanceScore" class="num" style="width: 84px" />
            <button class="sm" @click="applyBulkPerformance">套用全部</button>
          </div>
          <div class="divider" />
          <div class="field-group">
            <input type="number" min="0" max="100" placeholder="堂課分" aria-label="快速填寫堂課分" v-model="bulkLessonScore" class="num" style="width: 84px" />
            <button class="sm" @click="applyBulkLesson">套用全部</button>
          </div>
        </div>

        <div class="legend">
          <span><i class="swatch row-present" />已點名(出席)</span>
          <span><i class="swatch row-absent-work" />缺席但有做堂</span>
          <span><i class="swatch row-absent" />缺席</span>
          <span><i class="swatch row-exempt" />豁免(匯出寫「豁」)</span>
          <span class="muted">揀咗出席,堂課分會預設 100 · 未揀出席之前唔可以評分 · Ctrl+S 儲存</span>
        </div>

        <div v-if="dailyLoading" class="loading-rows">
          <div v-for="i in 6" :key="i" class="skeleton-row" />
        </div>
        <div v-else class="table-wrap roster-wrap">
          <table class="roster-table">
            <thead>
              <tr>
                <th>學號</th>
                <th style="text-align: left">姓名</th>
                <th>出席狀態</th>
                <th>出席分</th>
                <th>表現分</th>
                <th>堂課分</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in dailyRoster" :key="s.id" :class="rowClass(s.id) || (hasAttendance(s.id) ? 'row-absent' : '')">
                <td class="num seat" data-label="學號">{{ s.seat_no }}</td>
                <td class="name-cell" data-label="姓名">{{ s.name }}</td>
                <td data-label="出席狀態">
                  <AttendanceStatusPicker :model-value="attendanceStatus[s.id]" :options="attendanceStatusOptions" @update:model-value="(v) => setAttendance(s.id, v)" />
                </td>
                <td class="num att-score" data-label="出席分">{{ isExempt(s.id) ? '豁' : attendanceStatus[s.id] ? scoreOf(attendanceStatus[s.id]) : '–' }}</td>
                <td data-label="表現分"><ScorePicker v-model="performanceScores[s.id]" label="表現分" :presets="meta.presetScores" :disabled="performanceLocked(s.id)" /></td>
                <td data-label="堂課分"><ScorePicker :model-value="lessonScores[s.id]" @update:model-value="(v) => setLessonScore(s.id, v)" @clear="markLessonBlank(s.id)" clearable :blank="blankLessonIds.has(s.id)" label="堂課分" :presets="meta.presetScores" :disabled="lessonLocked(s.id)" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- 固定底部儲存列 -->
      <div class="save-bar" v-if="!nightNotNeeded">
        <div class="save-inner">
          <div class="save-info">
            <div v-if="dailyErr" class="msg err" role="alert"><AppIcon name="alert" size="sm" />{{ dailyErr }}</div>
            <div v-else-if="dailyMsg" class="msg ok" role="status"><AppIcon name="checkCircle" size="sm" />{{ dailyMsg }}</div>
            <div v-else class="msg">
              <span v-if="dailyDirty" class="dirty"><i />未儲存</span>
              出席 <b class="num">{{ dailyStats.marked }}/{{ dailyStats.total }}</b>
              <span class="sep" />表現分 <b class="num">{{ dailyStats.perf }}/{{ dailyStats.total }}</b>
              <span class="sep" />堂課分 <b class="num">{{ dailyStats.lesson }}</b>
            </div>
          </div>
          <button class="primary lg" :disabled="dailySaving || dailyLoading || nightNotNeeded" @click="saveDaily">
            <AppIcon name="save" size="sm" />{{ dailySaving ? '儲存中...' : '儲存全部記錄' }}
          </button>
        </div>
      </div>
      <div v-else-if="dailyErr || dailyMsg" :class="dailyErr ? 'error-box' : 'success-box'">{{ dailyErr || dailyMsg }}</div>
    </template>

    <!-- ================= 大測 ================= -->
    <section v-else-if="activeTab === 'tests'" class="card stack">
      <div class="row create-test">
        <h2 class="section-title">新增測驗</h2>
        <div class="spacer" />
        <div class="segmented" role="radiogroup" aria-label="測驗類型">
          <button role="radio" :aria-checked="newTestKind === 'major'" :class="{ active: newTestKind === 'major' }" @click="newTestKind = 'major'">大測</button>
          <button role="radio" :aria-checked="newTestKind === 'quiz'" :class="{ active: newTestKind === 'quiz' }" @click="newTestKind = 'quiz'">小測</button>
        </div>
        <input v-model="newTestName" :placeholder="newTestKind === 'quiz' ? '小測名稱' : '大測名稱'" aria-label="測驗名稱" />
        <input type="date" v-model="newTestDate" aria-label="測驗日期" />
        <button class="primary" @click="createTest"><AppIcon name="plus" size="sm" />新增測驗</button>
      </div>
      <div v-if="testErr" class="error-box"><AppIcon name="alert" size="sm" />{{ testErr }}</div>

      <div>
        <h2 class="section-title" style="margin-bottom: 10px">揀測驗</h2>
        <p v-if="testsLoading" class="muted">載入緊...</p>
        <div v-else class="test-list">
          <button
            v-for="t in tests"
            :key="t.id"
            :class="['test-chip', { active: selectedTestId === t.id }]"
            :aria-pressed="selectedTestId === t.id"
            @click="selectTest(t.id)"
          >
            <span class="test-name"><span class="kind-tag" :class="t.kind === 'quiz' ? 'quiz' : 'major'">{{ t.kind === 'quiz' ? '小測' : '大測' }}</span>{{ t.name }}</span>
            <span class="test-date num">{{ t.date }}</span>
          </button>
          <span v-if="tests.length === 0" class="muted">未有測驗,請先新增</span>
        </div>
      </div>

      <template v-if="selectedTestId">
        <div v-if="selectedTest" class="test-edit-bar">
          <template v-if="!editingTest">
            <span class="kind-tag" :class="selectedTest.kind === 'quiz' ? 'quiz' : 'major'">{{ selectedTest.kind === 'quiz' ? '小測' : '大測' }}</span>
            <b>{{ selectedTest.name }}</b>
            <span class="muted num">{{ fullDateWeek(selectedTest.date) }}</span>
            <div class="spacer" />
            <button class="sm" @click="startEditTest"><AppIcon name="settings" size="sm" />修改名稱 / 日期</button>
          </template>
          <template v-else>
            <div class="segmented" role="radiogroup" aria-label="修改測驗類型">
              <button role="radio" :aria-checked="editTestForm.kind === 'major'" :class="{ active: editTestForm.kind === 'major' }" @click="editTestForm.kind = 'major'">大測</button>
              <button role="radio" :aria-checked="editTestForm.kind === 'quiz'" :class="{ active: editTestForm.kind === 'quiz' }" @click="editTestForm.kind = 'quiz'">小測</button>
            </div>
            <input v-model="editTestForm.name" aria-label="修改測驗名稱" />
            <input type="date" v-model="editTestForm.date" aria-label="修改測驗日期" />
            <button class="primary sm" :disabled="editTestSaving" @click="saveEditTest"><AppIcon name="save" size="sm" />{{ editTestSaving ? '儲存中...' : '儲存' }}</button>
            <button class="sm ghost" :disabled="editTestSaving" @click="editingTest = false">取消</button>
          </template>
        </div>
        <div v-if="testMsg" class="success-box"><AppIcon name="checkCircle" size="sm" />{{ testMsg }}</div>
        <p v-if="testScoresLoading" class="muted">載入緊...</p>
        <div v-if="!testScoresLoading" class="toolbar correction-bar">
          <span class="muted">
            已填 <b class="num">{{ testStats.filled }}</b> 人 ·
            <template v-if="testStats.untested">未測驗 <b class="num">{{ testStats.untested }}</b> 人(唔計平均)· </template>
            已改正 <b class="num">{{ testStats.corrected }}</b> 人 ·
            原始平均 <b class="num">{{ testStats.baseAvg ?? '—' }}</b> · 最終平均 <b class="num">{{ testStats.finalAvg ?? '—' }}</b>
          </span>
          <div class="spacer" />
          <button class="sm" :disabled="testStats.filled === 0" @click="setAllCorrected(true)"><AppIcon name="plus" size="sm" />有分學生全部改正 +{{ CORRECTION_BONUS }}</button>
          <button class="sm ghost" :disabled="testStats.corrected === 0" @click="setAllCorrected(false)">清除改正</button>
          <button class="sm ghost" :disabled="testStats.empty === 0" title="未填分嘅學生全部標為未測驗" @click="setRestUntested">未填分設為未測驗</button>
        </div>
        <div v-if="!testScoresLoading" class="table-wrap">
          <table>
            <thead><tr><th>學號</th><th style="text-align: left">姓名</th><th>原始分數</th><th>改正 +{{ CORRECTION_BONUS }}</th><th>最終分數</th></tr></thead>
            <tbody>
              <tr v-for="s in roster" :key="s.id">
                <td class="num seat">{{ s.seat_no }}</td>
                <td class="name-cell">{{ s.name }}</td>
                <td>
                  <ScorePicker
                    v-model="testScores[s.id]"
                    label="測驗分數"
                    :presets="meta.presetScores"
                    clearable
                    clear-label="未測驗"
                    clear-title="學生未測驗(例如缺考、補考),暫不計入平均分"
                    :blank="!!testUntested[s.id]"
                    @update:model-value="(v) => onTestScorePick(s.id, v)"
                    @clear="markUntested(s.id)"
                  />
                </td>
                <td>
                  <button
                    type="button"
                    class="sm correct-btn"
                    :class="{ on: testCorrected[s.id] }"
                    :aria-pressed="!!testCorrected[s.id]"
                    :disabled="!hasTestScore(s.id)"
                    :title="testUntested[s.id] ? '未測驗,唔可以改正' : hasTestScore(s.id) ? '學生已改正,加 10 分(最多 100)' : '請先填原始分數'"
                    @click="toggleCorrected(s.id)"
                  >
                    <AppIcon :name="testCorrected[s.id] ? 'check' : 'plus'" size="sm" />{{ testCorrected[s.id] ? '已改正' : '改正' }}
                  </button>
                </td>
                <td class="num final-score" :class="{ bumped: testCorrected[s.id] && hasTestScore(s.id) }">
                  <span v-if="testUntested[s.id]" class="untested-tag">未測</span>
                  <template v-else>{{ testFinal(s.id) ?? '—' }}</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="row" style="justify-content: flex-end">
          <button class="primary lg" :disabled="testScoresSaving" @click="saveTestScores">
            <AppIcon name="save" size="sm" />{{ testScoresSaving ? '儲存中...' : '儲存測驗分數' }}
          </button>
        </div>
      </template>
    </section>

    <!-- ================= 查看記錄 ================= -->
    <RecordsViewer v-else-if="activeTab === 'records'" :key="csId" api-base="/teacher" :fixed-id="csId" />

    <!-- ================= 匯出 ================= -->
    <section v-else-if="activeTab === 'export'" class="card export-card">
      <div class="export-icon"><AppIcon name="file" /></div>
      <div class="export-body">
        <h2 class="section-title">匯出 Excel 交分表</h2>
        <p class="muted" style="font-size: 14px; margin: 6px 0 0">
          匯出呢個班級/科目嘅完整點名及評分表,格式同學校原本嘅「交分」範本一致,可以直接交比科組。
        </p>
      </div>
      <button class="primary lg" :disabled="exporting" @click="doExport">
        <AppIcon name="download" size="sm" />{{ exporting ? '匯出中...' : '匯出 Excel' }}
      </button>
      <div v-if="exportErr" class="error-box" style="flex-basis: 100%"><AppIcon name="alert" size="sm" />{{ exportErr }}</div>
    </section>
  </div>
</template>

<style scoped>
/* ---------- 頁首 ---------- */
.ws-header { display: flex; flex-direction: column; gap: 8px; }
.back-link {
  display: inline-flex; align-items: center; gap: 4px; width: fit-content;
  font-size: 13px; font-weight: 500; color: var(--text-dim); text-decoration: none;
}
.back-link:hover { color: var(--primary); }
.title-sep { margin: 0 10px; color: var(--text-faint); font-weight: 400; }
.meta-row { gap: 8px; }

/* ---------- 設定列 ---------- */
.controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 18px; padding: 16px 18px; position: relative; z-index: 15; }
.control { display: flex; flex-direction: column; gap: 6px; }
.control-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 600; color: var(--text-dim); }
.control .segmented { padding: 3px; }
.control .segmented button { gap: 5px; }
.date-nav { display: flex; align-items: center; gap: 4px; }
.icon-btn { min-width: 34px; padding: 0 6px; }
.month-btn { font-size: 17px; font-weight: 700; color: var(--text-dim); }
.rec-tag { font-size: 11.5px; font-weight: 700; padding: 1px 8px; border-radius: 4px; background: #c9eed6; color: var(--success); }
.caret { font-size: 11px; color: var(--text-faint); }
.date-btn { display: inline-flex; align-items: center; gap: 8px; min-height: 38px; padding: 6px 14px; font-weight: 600; background: #fff; border-color: var(--border-strong); }
.date-btn:hover { border-color: var(--primary); color: var(--primary); }
.date-btn.holiday { color: var(--text-faint); text-decoration: line-through; }
.period-fixed { display: flex; align-items: center; gap: 8px; min-height: 38px; }
.period-fixed .badge { font-size: 13px; padding: 4px 12px; }
.period-link { font-size: 13px; color: var(--text-dim); }
.period-link:hover { color: var(--primary); }
.holiday-box { display: flex; align-items: center; gap: 8px; }
.done-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--success); display: inline-block; margin-left: 2px; }

/* ---------- 統計 ---------- */
.stats { display: grid; grid-template-columns: 2fr repeat(4, 1fr); gap: 12px; }
.stat {
  background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 14px 16px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px;
  box-shadow: var(--shadow);
}
.stat-top { display: flex; justify-content: space-between; align-items: baseline; }
.stat-label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--text-dim); }
.stat-value { font-size: 26px; font-weight: 600; line-height: 1.1; }
.stat-value small { font-size: 15px; color: var(--text-faint); font-weight: 500; }
.dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
.tone-ok .dot { background: var(--success); }
.tone-ok .stat-value { color: var(--success); }
.tone-warn .dot { background: var(--accent); }
.tone-warn .stat-value { color: var(--accent); }
.tone-bad .dot { background: var(--danger); }
.tone-bad .stat-value { color: var(--danger); }
.tone-none .dot { background: var(--border-strong); }
.bar { display: flex; height: 8px; border-radius: 999px; background: #e5ecea; overflow: hidden; }
.bar span { height: 100%; transition: width .35s var(--ease); }
.bar-ok { background: var(--success); }
.bar-warn { background: #e59a2f; }
.bar-bad { background: var(--danger); }

/* ---------- 名單 ---------- */
.roster-card { display: flex; flex-direction: column; gap: 14px; padding: 16px; }
.quick-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; color: var(--accent); }
.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; color: var(--text-dim); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.legend .muted { margin-left: auto; font-size: 12.5px; }
.swatch { display: inline-block; width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--border); }
.swatch.row-present { background: var(--success-bg); box-shadow: inset 3px 0 0 var(--success); }
.swatch.row-absent-work { background: var(--accent-bg); box-shadow: inset 3px 0 0 #ea580c; }
.swatch.row-absent { background: #fff; box-shadow: inset 3px 0 0 var(--danger); }

.roster-wrap { max-height: none; }
.seat { color: var(--text-faint); width: 64px; }
.att-score { font-weight: 600; width: 72px; }
tbody tr.row-present td { background: var(--success-bg); }
tbody tr.row-exempt td { background: #f1f5f9; }
tbody tr.row-exempt td:first-child { box-shadow: inset 4px 0 0 #64748b; }
tbody tr.row-exempt .att-score { color: #475569; }
.swatch.row-exempt { background: #f1f5f9; box-shadow: inset 3px 0 0 #64748b; }
.exempt-count { display: block; font-size: 12px; font-weight: 600; color: #475569; }
tbody tr.row-present td:first-child { box-shadow: inset 4px 0 0 var(--success); }
tbody tr.row-absent-work td { background: var(--accent-bg); }
tbody tr.row-absent-work td:first-child { box-shadow: inset 4px 0 0 #ea580c; }
tbody tr.row-absent td:first-child { box-shadow: inset 4px 0 0 var(--danger); }
tbody tr.row-absent .att-score { color: var(--danger); }

.loading-rows { display: flex; flex-direction: column; gap: 8px; }
.skeleton-row { height: 48px; border-radius: var(--radius-sm); background: linear-gradient(90deg, #f1f5f4, #e5ecea, #f1f5f4); background-size: 200% 100%; animation: shimmer 1.2s infinite linear; }
@keyframes shimmer { to { background-position: -200% 0; } }

/* ---------- 底部儲存列 ---------- */
.save-bar {
  position: sticky; bottom: 12px; z-index: 10;
  background: rgba(255, 255, 255, .96); backdrop-filter: blur(8px);
  border: 1px solid var(--border); border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
  padding: 10px 12px 10px 18px;
}
.save-inner { display: flex; align-items: center; gap: 14px; }
.save-info { flex: 1; min-width: 0; }
.msg { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 14px; color: var(--text-dim); }
.msg b { color: var(--text); }
.msg.err { color: var(--danger-dark); font-weight: 500; }
.msg.ok { color: var(--success); font-weight: 500; }
.dirty { display: inline-flex; align-items: center; gap: 5px; margin-right: 8px; padding: 2px 9px; border-radius: 999px; background: var(--accent-bg); color: var(--accent); font-size: 12.5px; font-weight: 600; }
.dirty i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.sep { width: 1px; height: 14px; background: var(--border-strong); margin: 0 6px; }

/* ---------- 大測 ---------- */
.stack { display: flex; flex-direction: column; gap: 18px; }
.create-test { padding-bottom: 18px; border-bottom: 1px solid var(--border); }
.correction-bar { gap: 8px; flex-wrap: wrap; }
.correction-bar b { color: var(--text); }
.correct-btn { min-width: 84px; }
.correct-btn.on { background: var(--success-bg); border-color: var(--success-border); color: var(--success); font-weight: 600; }
.final-score { font-weight: 700; font-size: 15px; min-width: 64px; }
.final-score.bumped { color: var(--success); }
.untested-tag { display: inline-block; padding: 1px 8px; border-radius: 999px; background: var(--surface-2); color: var(--text-dim); font-size: 12px; font-weight: 600; font-family: inherit; }
.test-edit-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
.test-edit-bar input { min-height: 34px; }
.test-edit-bar .kind-tag { font-size: 12px; }
.test-list { display: flex; flex-wrap: wrap; gap: 8px; }
.test-chip { flex-direction: column; align-items: flex-start; gap: 0; min-height: 52px; padding: 6px 14px; }
.test-name { font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
.kind-tag { font-size: 11px; padding: 0 6px; border-radius: 999px; font-weight: 700; }
.kind-tag.major { background: var(--primary-bg); color: var(--primary-dark); }
.kind-tag.quiz { background: var(--accent-bg); color: var(--accent); }
.test-chip.active .kind-tag { background: rgba(255,255,255,.22); color: #fff; }
.test-date { font-size: 12px; color: var(--text-faint); }
.test-chip.active { background: var(--primary); border-color: var(--primary); color: #fff; }
.test-chip.active .test-date { color: rgba(255, 255, 255, .8); }

/* ---------- 匯出 ---------- */
.export-card { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.export-icon { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 14px; background: var(--success-bg); color: var(--success); }
.export-icon .icon { width: 26px; height: 26px; }
.export-body { flex: 1; min-width: 240px; }

/* ---------- 響應式 ---------- */
@media (max-width: 900px) {
  .stats { grid-template-columns: repeat(4, 1fr); }
  .progress-stat { grid-column: 1 / -1; }
}
@media (max-width: 760px) {
  .controls { align-items: stretch; }
  .controls .spacer { display: none; }
  .legend .muted { margin-left: 0; }
  .stat { padding: 10px 12px; }
  .stat-value { font-size: 22px; }

  /* 名單變卡片 */
  .roster-wrap { border: none; background: transparent; overflow: visible; }
  .roster-table { min-width: 0; background: transparent; }
  .roster-table thead { display: none; }
  .roster-table, .roster-table tbody { display: block; }
  .roster-table tr {
    display: grid; grid-template-columns: auto 1fr auto; gap: 8px 10px; align-items: center;
    padding: 12px 14px; margin-bottom: 10px;
    border: 1px solid var(--border); border-radius: var(--radius-sm); background: #fff;
  }
  .roster-table td { display: block; padding: 0; border: none; text-align: left; background: transparent !important; box-shadow: none !important; white-space: normal; }
  .roster-table tr.row-present { background: var(--success-bg); box-shadow: inset 4px 0 0 var(--success); }
  .roster-table tr.row-absent-work { background: var(--accent-bg); box-shadow: inset 4px 0 0 #ea580c; }
  .roster-table tr.row-exempt { background: #f1f5f9; box-shadow: inset 4px 0 0 #64748b; }
  .roster-table tr.row-absent { box-shadow: inset 4px 0 0 var(--danger); }
  .roster-table td.seat { width: auto; }
  .roster-table td.att-score { width: auto; text-align: right; }
  .roster-table td.att-score::before { content: '出席分 '; font-family: var(--font-sans); font-weight: 400; font-size: 12px; color: var(--text-faint); }
  .roster-table td:nth-child(3), .roster-table td:nth-child(5), .roster-table td:nth-child(6) { grid-column: 1 / -1; overflow-x: auto; order: 1; }
  .roster-table td:nth-child(5)::before, .roster-table td:nth-child(6)::before {
    content: attr(data-label); display: block; font-size: 12px; color: var(--text-faint); margin-bottom: 4px;
  }
  .save-bar { bottom: 8px; padding: 10px; }
  .save-inner { flex-direction: column; align-items: stretch; gap: 8px; }
  .save-inner .primary { width: 100%; }
}
</style>
