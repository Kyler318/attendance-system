<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import http from '../api/http';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  classSubjects: { type: Array, default: () => [] },
  exportingId: { type: [Number, String], default: null },
  // 老師用:'/teacher';管理員用:'/admin'
  apiBase: { type: String, default: '/admin' },
  // 老師喺班級工作區用:固定一個班級/科目,唔顯示下拉選單同匯出掣
  fixedId: { type: [Number, String], default: null },
});
const emit = defineEmits(['export']);

const STORE_KEY = 'admin.records.csId';
const csId = ref(props.fixedId ?? '');
const data = ref(null);
const loading = ref(false);
const loadErr = ref('');
const view = ref('summary');
const month = ref('all');
const search = ref('');
const sortKey = ref('seat');
const sortDir = ref(1);

const views = [
  { key: 'summary', label: '總覽', icon: 'users' },
  { key: 'attendance', label: '出席', icon: 'checkCircle' },
  { key: 'performance', label: '表現', icon: 'award' },
  { key: 'lessonScore', label: '堂課', icon: 'book' },
  { key: 'tests', label: '大測 / 小測', icon: 'file' },
  { key: 'charts', label: '圖表', icon: 'chart' },
];

// 下拉選單按班級分組,方便搵
const grouped = computed(() => {
  const map = new Map();
  for (const cs of props.classSubjects) {
    if (!map.has(cs.class_name)) map.set(cs.class_name, []);
    map.get(cs.class_name).push(cs);
  }
  return Array.from(map, ([name, items]) => ({ name, items }));
});
const current = computed(() => props.classSubjects.find((c) => c.id === csId.value));

async function load() {
  if (!csId.value) return;
  loading.value = true;
  loadErr.value = '';
  try {
    const res = await http.get(`${props.apiBase}/class-subjects/${csId.value}/records`);
    data.value = res.data;
    month.value = 'all';
  } catch (e) {
    data.value = null;
    loadErr.value = e.response?.data?.error || '載入記錄失敗';
  } finally {
    loading.value = false;
  }
}
watch(csId, (v) => {
  if (!props.fixedId) {
    try { localStorage.setItem(STORE_KEY, String(v)); } catch { /* ignore */ }
  }
  load();
});
watch(() => props.fixedId, (v) => { if (v) csId.value = v; });
onMounted(() => {
  if (props.fixedId) return load();
  let saved = null;
  try { saved = localStorage.getItem(STORE_KEY); } catch { /* ignore */ }
  if (saved) {
    const id = Number(saved);
    if (props.classSubjects.some((c) => c.id === id)) csId.value = id;
  }
});
// 父組件嘅 classSubjects 遲啲先載入完,到時再試還原上次揀嘅班
watch(() => props.classSubjects.length, () => {
  if (csId.value || props.fixedId) return;
  let saved = null;
  try { saved = localStorage.getItem(STORE_KEY); } catch { /* ignore */ }
  const id = Number(saved);
  if (saved && props.classSubjects.some((c) => c.id === id)) csId.value = id;
});

// ---- 日期工具 ----
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
function parts(d) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(d));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function dayMonth(d) {
  const p = parts(d);
  return p ? `${p[2]}/${p[1]}` : String(d);
}
function weekday(d) {
  const p = parts(d);
  return p ? WEEK[new Date(p[0], p[1] - 1, p[2]).getDay()] : '';
}
const months = computed(() => {
  if (!data.value) return [];
  const set = new Set(data.value.dates.map((d) => String(d).slice(0, 7)));
  return Array.from(set).sort();
});
function monthLabel(m) {
  const [y, mo] = m.split('-');
  return `${y}年${Number(mo)}月`;
}
const dates = computed(() => {
  if (!data.value) return [];
  return month.value === 'all' ? data.value.dates : data.value.dates.filter((d) => String(d).startsWith(month.value));
});

// ---- 數值工具 ----
// 豁免(病假 / 事假等):嗰日唔計分,唔入平均
function isEx(d, sid) {
  const list = data.value?.exempt?.[d];
  return !!list && list.includes(Number(sid));
}
function val(cat, d, sid) {
  if (isEx(d, sid)) return null;
  const v = data.value?.[cat]?.[d]?.[sid];
  return v === undefined || v === null ? null : Number(v);
}
function avg(list) {
  const nums = list.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}
// 合格分數:普中 50 分、職中 60 分
const passMark = computed(() => (data.value?.classType === 'vocational' ? 60 : 50));
const classTypeLabel = computed(() => (data.value?.classType === 'vocational' ? '職中' : '普中'));
function tone(v) {
  if (v === null || v === undefined) return 'empty';
  if (v >= 90) return 'good';
  if (v >= passMark.value) return 'mid';
  if (v > 0) return 'low';
  return 'zero';
}
function fmt(v) {
  return v === null || v === undefined ? '—' : v;
}

const students = computed(() => {
  if (!data.value) return [];
  const q = search.value.trim();
  if (!q) return data.value.students;
  return data.value.students.filter((s) => s.name.includes(q) || String(s.seatNo) === q);
});

// 平時分權重(%):出席 20、堂課 25、課堂表現 20、大測 20、小測 15。
// 總成績 = 平時分 × 70% + 考試 × 30%(考試唔喺系統入面)
const WEIGHTS = { att: 20, lesson: 25, perf: 20, test: 20, quiz: 15 };
const WEIGHT_LABELS = { att: '出席', lesson: '堂課', perf: '表現', test: '大測', quiz: '小測' };
const majorTests = computed(() => (data.value?.tests || []).filter((t) => (t.kind || 'major') === 'major'));
const quizTests = computed(() => (data.value?.tests || []).filter((t) => t.kind === 'quiz'));
const isUntested = (t, sid) => (t.untested || []).includes(sid);
const scoreOf = (t, sid) => ((t.scores[sid] ?? null) === null ? null : Number(t.scores[sid]));
// 某個學生某個項目未有任何分數,就唔計嗰項,其餘項目按比例攤分
function usualScore(parts) {
  let sum = 0;
  let w = 0;
  for (const k of Object.keys(WEIGHTS)) {
    if (parts[k] === null || parts[k] === undefined) continue;
    sum += parts[k] * WEIGHTS[k];
    w += WEIGHTS[k];
  }
  if (!w) return { usual: null, missing: Object.keys(WEIGHTS) };
  return {
    usual: Math.round((sum / w) * 10) / 10,
    missing: Object.keys(WEIGHTS).filter((k) => parts[k] === null || parts[k] === undefined),
  };
}

// 每個學生嘅統計(只計目前篩選嘅月份)
function studentStats(s) {
  const ds = dates.value;
  const att = ds.map((d) => val('attendance', d, s.id));
  const recorded = att.filter((v) => v !== null);
  return {
    att: avg(att),
    absent: recorded.filter((v) => v === 0).length,
    exempt: ds.filter((d) => isEx(d, s.id)).length,
    attDays: recorded.length,
    perf: avg(ds.map((d) => val('performance', d, s.id))),
    lesson: avg(ds.map((d) => val('lessonScore', d, s.id))),
    test: avg(majorTests.value.map((t) => scoreOf(t, s.id))),
    quiz: avg(quizTests.value.map((t) => scoreOf(t, s.id))),
  };
}
function withUsual(st) {
  const { usual, missing } = usualScore(st);
  return { ...st, usual, weighted: usual === null ? null : Math.round(usual * 0.7 * 10) / 10, missing };
}
const summaryRows = computed(() => {
  const rows = students.value.map((s) => ({ ...s, ...withUsual(studentStats(s)) }));
  const k = sortKey.value;
  return rows.sort((a, b) => {
    if (k === 'seat') return (a.seatNo - b.seatNo) * sortDir.value;
    const av = a[k] ?? -1;
    const bv = b[k] ?? -1;
    return (av - bv) * sortDir.value || a.seatNo - b.seatNo;
  });
});
function sortBy(k) {
  if (sortKey.value === k) sortDir.value = -sortDir.value;
  else {
    sortKey.value = k;
    sortDir.value = k === 'seat' ? 1 : k === 'absent' ? -1 : 1;
  }
}
function sortMark(k) {
  if (sortKey.value !== k) return '';
  return sortDir.value === 1 ? '▲' : '▼';
}

const overall = computed(() => {
  if (!data.value) return null;
  const all = data.value.students;
  const collect = (cat) => avg(dates.value.flatMap((d) => all.map((s) => val(cat, d, s.id))));
  return {
    students: all.length,
    days: dates.value.length,
    att: collect('attendance'),
    perf: collect('performance'),
    lesson: collect('lessonScore'),
    tests: majorTests.value.length,
    test: avg(majorTests.value.flatMap((t) => all.map((s) => scoreOf(t, s.id)))),
    usual: avg(all.map((s) => withUsual(studentStats(s)).usual)),
    usualFail: all.filter((s) => {
      const u = withUsual(studentStats(s)).usual;
      return u !== null && u < passMark.value;
    }).length,
  };
});

// 分項表:每個日期嘅全班平均 + 每個學生嘅平均
function dateAvg(cat, d) {
  return avg(students.value.map((s) => val(cat, d, s.id)));
}
function rowAvg(cat, s) {
  return avg(dates.value.map((d) => val(cat, d, s.id)));
}
function testAvg(t) {
  return avg(students.value.map((s) => (t.scores[s.id] ?? null) === null ? null : Number(t.scores[s.id])));
}
function cellText(cat, v) {
  if (v === null) return '';
  if (cat === 'attendance' && v === 0) return '缺';
  return v;
}

// ---- 圖表 ----
// A:各項全班平均 vs 合格線(子彈圖)
const chartItems = computed(() => {
  if (!overall.value) return [];
  const all = data.value.students;
  const quiz = avg(quizTests.value.flatMap((t) => all.map((s) => scoreOf(t, s.id))));
  const v = { att: overall.value.att, lesson: overall.value.lesson, perf: overall.value.perf, test: overall.value.test, quiz };
  return Object.keys(WEIGHTS).map((k) => ({ key: k, label: WEIGHT_LABELS[k], weight: WEIGHTS[k], value: v[k] }));
});
const weakest = computed(() => {
  const list = chartItems.value.filter((i) => i.value !== null);
  return list.length ? list.reduce((a, b) => (b.value < a.value ? b : a)) : null;
});
// B:平時分排名(由高至低,未有分數排最尾)
const failOnly = ref(false);
const rankRows = computed(() => {
  if (!data.value) return [];
  const rows = data.value.students.map((s) => ({ ...s, ...withUsual(studentStats(s)) }));
  rows.sort((a, b) => (b.usual ?? -1) - (a.usual ?? -1) || a.seatNo - b.seatNo);
  return failOnly.value ? rows.filter((r) => r.usual !== null && r.usual < passMark.value) : rows;
});
const usualStats = computed(() => {
  const rows = data.value ? data.value.students.map((s) => withUsual(studentStats(s)).usual).filter((u) => u !== null) : [];
  const pass = rows.filter((u) => u >= passMark.value).length;
  return { counted: rows.length, pass, fail: rows.length - pass, rate: rows.length ? Math.round((pass / rows.length) * 100) : null };
});
// I:出席日曆熱圖(每日全班出席率;遲到都算出席,豁免唔計)
function attRate(d) {
  const names = [];
  let present = 0;
  let total = 0;
  for (const s of data.value.students) {
    const v = val('attendance', d, s.id);
    if (v === null) continue;
    total++;
    if (v > 0) present++;
    else names.push(s.name);
  }
  return total ? { rate: Math.round((present / total) * 100), present, total, absent: names } : null;
}
function rateTone(r) {
  if (!r) return 'none';
  if (r.rate >= 95) return 'r4';
  if (r.rate >= 85) return 'r3';
  if (r.rate >= 70) return 'r2';
  return 'r1';
}
const calMonths = computed(() => {
  if (!data.value) return [];
  const byMonth = new Map();
  for (const d of dates.value) {
    const key = String(d).slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, new Map());
    byMonth.get(key).set(Number(String(d).slice(8, 10)), attRate(d));
  }
  return [...byMonth.keys()].sort().map((key) => {
    const [y, m] = key.split('-').map(Number);
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 星期一開頭
    const count = new Date(y, m, 0).getDate();
    const recs = byMonth.get(key);
    const days = Array.from({ length: count }, (_, i) => {
      const day = i + 1;
      const has = recs.has(day);
      const r = has ? recs.get(day) : null;
      const label = `${day}/${m}(${WEEK[new Date(y, m - 1, day).getDay()]})`;
      let title = `${label} 冇記錄`;
      if (has && !r) title = `${label} 未點名`;
      if (r) title = `${label} 出席率 ${r.rate}%(${r.present}/${r.total})${r.absent.length ? '\n缺席:' + r.absent.join('、') : ''}`;
      return { day, has, r, tone: has ? rateTone(r) : 'off', title };
    });
    return { key, label: monthLabel(key), offset, days };
  });
});
const lowDays = computed(() =>
  calMonths.value.flatMap((m) => m.days.filter((d) => d.r && d.r.rate < 70).map((d) => ({ ...d, month: m.key })))
);

const isEmpty = computed(() => data.value && data.value.dates.length === 0 && data.value.tests.length === 0);
</script>

<template>
  <div class="records">
    <div v-if="fixedId" class="fixed-bar">
      <input v-model="search" type="search" placeholder="搜尋學生姓名或學號" aria-label="搜尋學生" />
      <button class="ghost" :disabled="loading" @click="load">重新整理</button>
    </div>
    <div v-else class="card picker-card">
      <div class="picker">
        <div class="field-group grow">
          <label class="label" for="rec-cs">班級 / 科目</label>
          <select id="rec-cs" v-model="csId">
            <option value="" disabled>請揀一個班級 / 科目</option>
            <optgroup v-for="g in grouped" :key="g.name" :label="g.name">
              <option v-for="cs in g.items" :key="cs.id" :value="cs.id">{{ cs.class_name }} · {{ cs.subject_name }}</option>
            </optgroup>
          </select>
        </div>
        <div v-if="data" class="field-group">
          <label class="label" for="rec-search">搜尋學生</label>
          <input id="rec-search" v-model="search" type="search" placeholder="姓名或學號" />
        </div>
        <div class="picker-actions">
          <button v-if="csId" class="ghost" :disabled="loading" title="重新載入" @click="load">重新整理</button>
          <button v-if="csId" class="primary" :disabled="exportingId === csId" @click="emit('export', csId)">
            <AppIcon name="download" />{{ exportingId === csId ? '匯出中...' : '匯出 Excel' }}
          </button>
        </div>
      </div>
      <p v-if="current && current.teacher_name" class="muted meta">任教老師:{{ current.teacher_name }}<template v-if="current.homeroom_teacher"> · 導師:{{ current.homeroom_teacher }}</template></p>
    </div>

    <div v-if="!csId" class="card empty-state">
      <AppIcon name="clipboard" />
      <p>喺上面揀一個班級 / 科目,就可以睇到佢嘅出席、表現、堂課同大測記錄。</p>
    </div>

    <div v-else-if="loading" class="card"><div class="skeleton" v-for="i in 5" :key="i" /></div>
    <div v-else-if="loadErr" class="error-box">{{ loadErr }}</div>

    <template v-else-if="data">
      <div class="stats">
        <div class="stat"><span class="stat-label">學生</span><span class="stat-val num">{{ overall.students }}</span></div>
        <div class="stat"><span class="stat-label">{{ month === 'all' ? '有記錄日數' : '本月日數' }}</span><span class="stat-val num">{{ overall.days }}</span></div>
        <div class="stat"><span class="stat-label">平均出席分</span><span class="stat-val num" :class="tone(overall.att)">{{ fmt(overall.att) }}</span></div>
        <div class="stat"><span class="stat-label">平均表現分</span><span class="stat-val num" :class="tone(overall.perf)">{{ fmt(overall.perf) }}</span></div>
        <div class="stat"><span class="stat-label">平均堂課分</span><span class="stat-val num" :class="tone(overall.lesson)">{{ fmt(overall.lesson) }}</span></div>
        <div class="stat"><span class="stat-label">大測平均<template v-if="overall.tests">({{ overall.tests }} 次)</template></span><span class="stat-val num" :class="tone(overall.test)">{{ fmt(overall.test) }}</span></div>
        <div class="stat stat-usual"><span class="stat-label">全班平時分</span><span class="stat-val num" :class="tone(overall.usual)">{{ fmt(overall.usual) }}</span><span v-if="overall.usualFail" class="fail-count">{{ overall.usualFail }} 人不合格</span></div>
      </div>

      <div v-if="data.students.length === 0" class="info-box">呢個班級未有花名冊,請先喺「班級 / 科目 / 指派」上傳。</div>
      <div v-else-if="isEmpty" class="info-box">呢個班級 / 科目暫時未有任何記錄,老師點名或者評分之後就會喺度顯示。</div>

      <div v-else class="card body-card">
        <div class="view-bar">
          <div class="tabs" role="tablist">
            <button v-for="v in views" :key="v.key" role="tab" :aria-selected="view === v.key" :class="{ active: view === v.key }" @click="view = v.key">
              <AppIcon :name="v.icon" />{{ v.label }}
            </button>
          </div>
          <div v-if="months.length > 1 && view !== 'tests'" class="segmented months" role="group" aria-label="月份">
            <button :class="{ active: month === 'all' }" @click="month = 'all'">全部</button>
            <button v-for="m in months" :key="m" :class="{ active: month === m }" @click="month = m">{{ monthLabel(m) }}</button>
          </div>
        </div>

        <div class="legend muted">
          <span class="pass-note">{{ classTypeLabel }} {{ passMark }} 分合格</span>
          <span><i class="sw good" />90 或以上</span>
          <span><i class="sw mid" />合格 {{ passMark }}–89</span>
          <span><i class="sw low" />不合格(低過 {{ passMark }})</span>
          <span><i class="sw zero" />0 分 / 缺席</span>
          <span><i class="sw exempt" />豁免(唔計分)</span>
          <span><i class="sw empty" />未有記錄</span>
        </div>

        <!-- 總覽:每個學生一行,可以按欄排序 -->
        <div v-if="view === 'summary'" class="table-wrap">
          <table class="grid">
            <thead>
              <tr>
                <th class="sticky c1 sortable" @click="sortBy('seat')">學號 {{ sortMark('seat') }}</th>
                <th class="sticky c2 left">姓名</th>
                <th class="sortable" @click="sortBy('att')">出席平均 {{ sortMark('att') }}</th>
                <th class="sortable" @click="sortBy('absent')">缺席次數 {{ sortMark('absent') }}</th>
                <th class="sortable" @click="sortBy('perf')">表現平均 {{ sortMark('perf') }}</th>
                <th class="sortable" @click="sortBy('lesson')">堂課平均 {{ sortMark('lesson') }}</th>
                <th class="sortable" @click="sortBy('test')">大測 {{ sortMark('test') }}</th>
                <th class="sortable" @click="sortBy('quiz')">小測 {{ sortMark('quiz') }}</th>
                <th class="sortable usual-th" @click="sortBy('usual')" title="出席 20%、堂課 25%、表現 20%、大測 20%、小測 15%">平時分 {{ sortMark('usual') }}</th>
                <th class="sortable usual-th" @click="sortBy('weighted')" title="平時分 × 70%,加考試 × 30% 就係總成績">佔總成績 70% {{ sortMark('weighted') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in summaryRows" :key="r.id">
                <td class="sticky c1 num">{{ r.seatNo }}</td>
                <td class="sticky c2 left name-cell">{{ r.name }}</td>
                <td><span class="pill num" :class="tone(r.att)">{{ fmt(r.att) }}</span></td>
                <td class="num">
                  <span v-if="r.attDays" :class="{ 'absent-hi': r.absent > 0 }">{{ r.absent }}</span>
                  <span v-if="r.attDays" class="muted"> / {{ r.attDays }} 日</span>
                  <span v-else class="muted">—</span>
                  <span v-if="r.exempt" class="exempt-note">豁免 {{ r.exempt }}</span>
                </td>
                <td><span class="pill num" :class="tone(r.perf)">{{ fmt(r.perf) }}</span></td>
                <td><span class="pill num" :class="tone(r.lesson)">{{ fmt(r.lesson) }}</span></td>
                <td><span class="pill num" :class="tone(r.test)">{{ fmt(r.test) }}</span></td>
                <td><span class="pill num" :class="tone(r.quiz)">{{ fmt(r.quiz) }}</span></td>
                <td class="usual-td">
                  <span class="usual num" :class="tone(r.usual)">{{ fmt(r.usual) }}</span>
                  <span v-if="r.usual !== null && r.missing.length" class="missing-note" :title="`未有${r.missing.map((k) => WEIGHT_LABELS[k]).join('、')}記錄,呢啲項目唔計,其餘按比例計`">*</span>
                </td>
                <td class="usual-td num">{{ fmt(r.weighted) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="view === 'summary'" class="muted weights-note">
          平時分 = 出席 20% + 堂課 25% + 課堂表現 20% + 大測 20% + 小測 15%;總成績 = 平時分 × 70% + 考試 × 30%。
          有 <b>*</b> 嘅學生有啲項目未有記錄,呢啲項目唔計,其餘項目按比例計(滑鼠移到 * 睇係邊項)。
        </p>

        <!-- 圖表 -->
        <div v-else-if="view === 'charts'" class="charts">
          <section class="chart-card">
            <header class="chart-h">
              <h3>各項全班平均</h3>
              <span class="muted">短過合格線(黑線)嘅項目要留意<template v-if="weakest">;最弱:<b class="weak">{{ weakest.label }} {{ weakest.value }}</b></template></span>
            </header>
            <div class="bullets">
              <div v-for="it in chartItems" :key="it.key" class="bl">
                <span class="bl-label">{{ it.label }}<small>佔 {{ it.weight }}%</small></span>
                <div class="bl-track" :style="{ '--p': passMark + '%' }" :title="`${it.label}全班平均 ${fmt(it.value)}`">
                  <div v-if="it.value !== null" class="bl-bar" :class="{ bad: it.value < passMark }" :style="{ width: it.value + '%' }" />
                  <div class="bl-mark" />
                </div>
                <span class="bl-val num" :class="{ bad: it.value !== null && it.value < passMark }">{{ fmt(it.value) }}</span>
              </div>
            </div>
            <div class="mini-kpis">
              <div><span class="muted">平時分合格率</span><b class="num">{{ usualStats.rate === null ? '—' : usualStats.rate + '%' }}</b><small class="muted">{{ usualStats.pass }} / {{ usualStats.counted }} 人</small></div>
              <div><span class="muted">平時分唔合格</span><b class="num" :class="{ weak: usualStats.fail }">{{ usualStats.fail }}</b><small class="muted">人要跟進</small></div>
              <div class="chart-legend muted"><span><i class="sw-bar" />全班平均</span><span><i class="sw-bad" />唔合格範圍</span><span><i class="sw-line" />合格線 {{ passMark }}</span></div>
            </div>
          </section>

          <section class="chart-card">
            <header class="chart-h">
              <h3>平時分排名</h3>
              <span class="muted">由高至低,紅色係唔合格</span>
              <label class="fail-only"><input v-model="failOnly" type="checkbox" />只睇唔合格</label>
            </header>
            <p v-if="rankRows.length === 0" class="muted pad">{{ failOnly ? '冇唔合格嘅學生' : '未有學生' }}</p>
            <ol v-else class="rank">
              <li v-for="(r, i) in rankRows" :key="r.id" :title="r.missing.length && r.usual !== null ? '未有' + r.missing.map((k) => WEIGHT_LABELS[k]).join('、') + '記錄,其餘按比例計' : undefined">
                <span class="rk num">{{ r.usual === null ? '' : i + 1 }}</span>
                <span class="rk-name"><span class="num seat-no">{{ r.seatNo }}</span>{{ r.name }}</span>
                <div class="rk-track" :style="{ '--p': passMark + '%' }">
                  <div v-if="r.usual !== null" class="rk-bar" :class="{ bad: r.usual < passMark }" :style="{ width: r.usual + '%' }" />
                  <div class="rk-mark" />
                </div>
                <span class="rk-val num" :class="{ bad: r.usual !== null && r.usual < passMark }">{{ r.usual === null ? '未有' : r.usual }}<sup v-if="r.missing.length && r.usual !== null">*</sup></span>
              </li>
            </ol>
          </section>

          <section class="chart-card wide">
            <header class="chart-h">
              <h3>出席日曆</h3>
              <span class="muted">每日全班出席率(遲到算出席,豁免唔計);滑鼠移到格仔睇邊個缺席</span>
            </header>
            <p v-if="calMonths.length === 0" class="muted pad">未有點名記錄。</p>
            <div v-else class="cal-months">
              <div v-for="m in calMonths" :key="m.key" class="cal-m">
                <div class="cal-title">{{ m.label }}</div>
                <div class="cal-grid">
                  <span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w" class="cal-wd">{{ w }}</span>
                  <span v-for="n in m.offset" :key="'o' + n" />
                  <span v-for="d in m.days" :key="d.day" class="cal-d" :class="d.tone" :title="d.title">
                    {{ d.day }}<small v-if="d.r" class="num">{{ d.r.rate }}%</small>
                  </span>
                </div>
              </div>
            </div>
            <div class="chart-legend muted">
              <span><i class="cal-sw r4" />95% 或以上</span><span><i class="cal-sw r3" />85–94%</span><span><i class="cal-sw r2" />70–84%</span><span><i class="cal-sw r1" />低過 70%</span><span><i class="cal-sw off" />冇記錄</span>
            </div>
            <p v-if="lowDays.length" class="low-days">
              <AppIcon name="alert" size="sm" />出席率低過 70% 嘅日子:
              <span v-for="d in lowDays" :key="d.month + d.day" class="low-chip" :title="d.title">{{ d.day }}/{{ Number(d.month.slice(5)) }} · {{ d.r.rate }}%</span>
            </p>
          </section>
        </div>

        <!-- 測驗 -->
        <div v-else-if="view === 'tests'" class="table-wrap">
          <p v-if="data.tests.length === 0" class="muted pad">暫時未有大測或小測。</p>
          <table v-else class="grid">
            <thead>
              <tr>
                <th class="sticky c1">學號</th>
                <th class="sticky c2 left">姓名</th>
                <th v-for="t in data.tests" :key="t.id" class="date-th">
                  <div class="test-name"><span class="kind" :class="t.kind === 'quiz' ? 'quiz' : 'major'">{{ t.kind === 'quiz' ? '小測' : '大測' }}</span>{{ t.name }}</div>
                  <div class="wd">{{ dayMonth(t.date) }}</div>
                  <div class="test-avg" :class="tone(testAvg(t))">平均 {{ fmt(testAvg(t)) }}</div>
                </th>
                <th class="avg-th">平均</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in students" :key="s.id">
                <td class="sticky c1 num">{{ s.seatNo }}</td>
                <td class="sticky c2 left name-cell">{{ s.name }}</td>
                <td v-for="t in data.tests" :key="t.id" class="cell num" :class="isUntested(t, s.id) ? 'untested' : tone(t.scores[s.id] ?? null)" :title="isUntested(t, s.id) ? '未測驗,唔計平均' : undefined">{{ isUntested(t, s.id) ? '未測' : t.scores[s.id] ?? '' }}</td>
                <td class="avg-td num">{{ fmt(avg(data.tests.map((t) => (t.scores[s.id] ?? null) === null ? null : Number(t.scores[s.id])))) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td class="sticky c1" />
                <td class="sticky c2 left">全班平均</td>
                <td v-for="t in data.tests" :key="t.id" class="num">{{ fmt(testAvg(t)) }}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        <!-- 出席 / 表現 / 堂課:學生 × 日期 -->
        <div v-else class="table-wrap">
          <p v-if="dates.length === 0" class="muted pad">呢段時間未有記錄。</p>
          <table v-else class="grid">
            <thead>
              <tr>
                <th class="sticky c1">學號</th>
                <th class="sticky c2 left">姓名</th>
                <th v-for="d in dates" :key="d" class="date-th" :title="String(d)">
                  <div>{{ dayMonth(d) }}</div>
                  <div class="wd">週{{ weekday(d) }}</div>
                </th>
                <th class="avg-th">平均</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in students" :key="s.id">
                <td class="sticky c1 num">{{ s.seatNo }}</td>
                <td class="sticky c2 left name-cell">{{ s.name }}</td>
                <td v-for="d in dates" :key="d" class="cell num" :class="isEx(d, s.id) ? 'exempt' : tone(val(view, d, s.id))">{{ isEx(d, s.id) ? '豁' : cellText(view, val(view, d, s.id)) }}</td>
                <td class="avg-td num">{{ fmt(rowAvg(view, s)) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td class="sticky c1" />
                <td class="sticky c2 left">全班平均</td>
                <td v-for="d in dates" :key="d" class="num">{{ fmt(dateAvg(view, d)) }}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <p v-if="search && students.length === 0" class="muted pad">搵唔到符合「{{ search }}」嘅學生。</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.records { display: flex; flex-direction: column; gap: 14px; }
.records > .card { margin: 0; }
.picker { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
.picker .grow { flex: 1 1 240px; }
.picker .grow select { width: 100%; }
.picker-actions { display: flex; gap: 8px; margin-left: auto; }
.meta { margin: 10px 0 0; font-size: 13px; }

.empty-state { display: flex; align-items: center; gap: 12px; color: var(--text-dim); }
.empty-state p { margin: 0; }
.skeleton { height: 18px; border-radius: 6px; background: var(--surface-2); margin: 10px 0; }

.stats { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 10px; }
.stat {
  background: var(--card-bg); border: 1px solid var(--border); border-radius: var(--radius-sm);
  padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; box-shadow: var(--shadow);
}
.stat-label { font-size: 12px; color: var(--text-faint); }
.stat-val { font-size: 22px; font-weight: 700; color: var(--text); }
.stat-val.good { color: var(--success); }
.stat-val.low, .stat-val.zero { color: var(--danger); }
.stat-val.mid { color: var(--accent); }

.body-card { padding-top: 12px; }
.view-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.view-bar .tabs { margin: 0; }
.months { overflow-x: auto; max-width: 100%; }
.legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; margin: 10px 0; }
.legend span { display: inline-flex; align-items: center; gap: 5px; }
.sw { width: 12px; height: 12px; border-radius: 3px; display: inline-block; border: 1px solid var(--border); }
.pad { padding: 12px; margin: 0; }
.pass-note { font-weight: 700; color: var(--text); padding: 0 8px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--border); }
.fail-count { font-size: 12px; font-weight: 700; color: var(--danger); }
.cell.low { color: var(--danger) !important; }
.pill.low { color: var(--danger) !important; }

.grid { border-collapse: separate; border-spacing: 0; }
.grid th, .grid td { white-space: nowrap; padding: 6px 8px; text-align: center; }
.grid .left { text-align: left; }
.grid thead th { position: sticky; top: 0; z-index: 2; background: var(--surface-2); }
.sticky { position: sticky; background: var(--card-bg); z-index: 1; }
thead .sticky { z-index: 3; background: var(--surface-2); }
.c1 { left: 0; min-width: 48px; }
.c2 { left: 48px; min-width: 84px; box-shadow: 1px 0 0 var(--border); }
.sortable { cursor: pointer; user-select: none; }
.sortable:hover { color: var(--primary); }
.date-th { font-size: 12.5px; line-height: 1.25; min-width: 46px; }
.wd { font-size: 11px; color: var(--text-faint); font-weight: 400; }
.test-avg { display: inline-block; margin-top: 3px; padding: 0 6px; border-radius: 999px; font-size: 11.5px; font-weight: 700; background: var(--surface-2); }
.test-avg.good { background: var(--success-bg); color: var(--success); }
.test-avg.low { background: var(--warn-bg); color: var(--accent); }
.test-avg.zero { background: var(--danger-bg); color: var(--danger); }
.fixed-bar { display: flex; gap: 8px; }
.fixed-bar input { flex: 1; max-width: 320px; }
.test-name { max-width: 110px; overflow: hidden; text-overflow: ellipsis; }
.avg-th, .avg-td { background: var(--primary-bg); font-weight: 600; }
.usual-th { background: var(--accent-bg) !important; color: var(--accent); }
.usual-td { background: #fffaf2; }
.usual { font-weight: 800; font-size: 15px; }
.usual.good { color: var(--success); }
.usual.low, .usual.zero { color: var(--danger); }
.missing-note { color: var(--accent); font-weight: 700; cursor: help; margin-left: 2px; }
.weights-note { font-size: 12.5px; margin: 8px 0 0; }
.kind { display: inline-block; font-size: 10.5px; padding: 0 5px; margin-right: 4px; border-radius: 999px; font-weight: 700; }
.kind.major { background: var(--primary-bg); color: var(--primary-dark); }
.kind.quiz { background: var(--accent-bg); color: var(--accent); }
.stat-usual { border-color: var(--accent-border); background: #fffaf2; }
tfoot td { background: var(--surface-2); font-weight: 600; font-size: 12.5px; color: var(--text-dim); border-top: 1px solid var(--border-strong); }
tfoot .sticky { background: var(--surface-2); }

.cell.good, .sw.good { background: var(--success-bg); }
.cell.good { color: var(--success); }
.cell.mid, .sw.mid { background: #fff; }
.cell.low, .sw.low { background: var(--warn-bg); }
.cell.low { color: var(--accent); font-weight: 600; }
.cell.zero, .sw.zero { background: var(--danger-bg); }
.cell.zero { color: var(--danger); font-weight: 700; }
.sw.empty { background: var(--surface-2); }
.cell.exempt, .sw.exempt { background: #f1f5f9; }
.cell.exempt { color: #475569; font-weight: 700; }
.exempt-note { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 999px; background: #f1f5f9; color: #475569; font-size: 12px; font-weight: 600; }
.cell.empty { background: repeating-linear-gradient(45deg, transparent 0 4px, var(--surface-2) 4px 8px); }

.pill { display: inline-block; min-width: 48px; padding: 2px 8px; border-radius: 999px; font-weight: 600; font-size: 13px; }
.pill.good { background: var(--success-bg); color: var(--success); }
.pill.mid { background: var(--surface-2); color: var(--text); }
.pill.low { background: var(--warn-bg); color: var(--accent); }
.pill.zero { background: var(--danger-bg); color: var(--danger); }
.pill.empty { color: var(--text-faint); }
.absent-hi { color: var(--danger); font-weight: 700; }

@media (max-width: 900px) {
  .stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .picker-actions { margin-left: 0; width: 100%; }
  .picker-actions button { flex: 1; }
  .stat-val { font-size: 19px; }
}
.cell.untested { color: var(--text-faint); background: var(--surface-2); font-size: 12px; font-family: inherit; }
/* ---- 圖表 ---- */
.charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding: 4px 0 8px; }
.chart-card { border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; background: #fff; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.chart-card.wide { grid-column: 1 / -1; }
.chart-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.chart-h h3 { margin: 0; font-size: 16px; }
.chart-h .muted { font-size: 13px; }
.weak { color: var(--danger); }
.bullets { display: flex; flex-direction: column; gap: 12px; }
.bl { display: grid; grid-template-columns: 56px minmax(0, 1fr) 48px; align-items: center; gap: 10px; }
.bl-label { font-size: 14px; display: flex; flex-direction: column; line-height: 1.25; }
.bl-label small { color: var(--text-faint); font-size: 11.5px; }
.bl-track, .rk-track { position: relative; height: 22px; border-radius: 6px; background: linear-gradient(90deg, var(--danger-bg) 0 var(--p), var(--surface-2) var(--p) 100%); }
.bl-bar { position: absolute; left: 0; top: 6px; height: 10px; border-radius: 0 5px 5px 0; background: var(--primary); transition: width .4s var(--ease); }
.bl-mark, .rk-mark { position: absolute; top: 0; bottom: 0; left: var(--p); width: 2px; background: var(--text); }
.bl-val, .rk-val { text-align: right; font-weight: 600; font-size: 14px; }
.bl-bar.bad, .rk-bar.bad { background: var(--danger); }
.bl-val.bad, .rk-val.bad { color: var(--danger); }
.mini-kpis { display: flex; flex-wrap: wrap; gap: 10px 22px; align-items: flex-end; border-top: 1px dashed var(--border); padding-top: 12px; }
.mini-kpis > div:not(.chart-legend) { display: flex; flex-direction: column; font-size: 12.5px; }
.mini-kpis b { font-size: 22px; line-height: 1.2; }
.chart-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12.5px; margin-left: auto; }
.chart-legend span { display: inline-flex; align-items: center; gap: 5px; }
.sw-bar, .sw-bad, .sw-line { display: inline-block; width: 12px; height: 12px; border-radius: 3px; }
.sw-bar { background: var(--primary); }
.sw-bad { background: var(--danger-bg); border: 1px solid var(--danger-border); }
.sw-line { width: 2px; height: 14px; background: var(--text); border-radius: 0; }
.fail-only { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-dim); cursor: pointer; }
.rank { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; max-height: 420px; overflow-y: auto; padding-right: 4px; }
.rank li { display: grid; grid-template-columns: 22px 92px minmax(0, 1fr) 50px; align-items: center; gap: 8px; font-size: 13.5px; }
.rk { color: var(--text-faint); font-size: 12px; text-align: right; }
.rk-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.seat-no { color: var(--text-faint); font-size: 12px; margin-right: 5px; }
.rk-track { height: 16px; border-radius: 4px; }
.rk-bar { position: absolute; left: 0; top: 3px; height: 10px; border-radius: 0 5px 5px 0; background: var(--primary); }
.rk-val sup { color: var(--text-faint); }
.cal-months { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 18px 22px; }
.cal-title { font-weight: 600; font-size: 14px; margin-bottom: 6px; }
.cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
.cal-wd { font-size: 11.5px; color: var(--text-faint); text-align: center; }
.cal-d { aspect-ratio: 1; border-radius: 6px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 12px; line-height: 1.1; background: #f6f8f8; color: var(--text-faint); cursor: default; }
.cal-d small { font-size: 10px; opacity: .9; }
.cal-d.none { background: #fff; box-shadow: inset 0 0 0 1.5px var(--border-strong); color: var(--text-dim); }
.cal-d.r4, .cal-sw.r4 { background: #0f766e; color: #fff; }
.cal-d.r3, .cal-sw.r3 { background: #4fa89c; color: #fff; }
.cal-d.r2, .cal-sw.r2 { background: #a7d7cf; color: var(--text); }
.cal-d.r1, .cal-sw.r1 { background: #f3b0b0; color: #7f1d1d; }
.cal-sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; }
.cal-sw.off { background: #f6f8f8; border: 1px solid var(--border); }
.low-days { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; color: var(--text-dim); }
.low-chip { background: var(--danger-bg); color: var(--danger-dark); border-radius: 999px; padding: 1px 9px; font-size: 12.5px; }
@media (max-width: 860px) { .charts { grid-template-columns: 1fr; } }
</style>
