<script setup>
import { ref, onMounted } from 'vue';
import http from '../api/http';
import AppIcon from '../components/AppIcon.vue';

const classSubjects = ref([]);
const loading = ref(true);

onMounted(async () => {
  const { data } = await http.get('/teacher/class-subjects');
  classSubjects.value = data;
  loading.value = false;
});
</script>

<template>
  <div class="page">
    <div>
      <h1 class="page-title">我負責嘅班級</h1>
      <p class="muted" style="margin: 4px 0 0">揀一個班級開始今日點名同評分</p>
    </div>
    <router-link :to="{ name: 'teacher-schedule' }" class="card settings-link">
      <span class="settings-icon"><AppIcon name="calendar" /></span>
      <span class="settings-text">
        <b>放假及堂數設定</b>
        <span class="muted">揀放假日子(可多選日子同科目)、設定每科固定單課或連續兩節</span>
      </span>
      <AppIcon name="chevronRight" class="go" />
    </router-link>
    <div v-if="loading" class="grid">
      <div v-for="i in 3" :key="i" class="card skeleton" />
    </div>
    <div v-else-if="classSubjects.length === 0" class="card empty">
      <AppIcon name="info" />
      你暫時未有負責任何班級,請聯絡管理員指派。
    </div>
    <div v-else class="grid">
      <router-link
        v-for="cs in classSubjects"
        :key="cs.id"
        :to="{ name: 'class-workspace', params: { id: cs.id } }"
        class="card class-card"
      >
        <div class="class-head">
          <h3>{{ cs.class_name }}</h3>
          <AppIcon name="chevronRight" class="go" />
        </div>
        <div class="tags">
          <span class="badge brand">{{ cs.subject_name }}</span>
          <span class="badge neutral">{{ cs.period_mode === 'double' ? '連續兩節' : '單課' }}</span>
        </div>
        <div class="muted" v-if="cs.homeroom_teacher" style="margin-top: 10px">導師:{{ cs.homeroom_teacher }}</div>
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.class-card { text-decoration: none; color: inherit; }
.class-card h3 { margin: 0; font-size: 22px; letter-spacing: .01em; }
.class-head { display: flex; justify-content: space-between; align-items: center; }
.tags { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.settings-link { display: flex; align-items: center; gap: 14px; text-decoration: none; color: inherit; padding: 14px 18px; }
.settings-icon { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px; background: var(--primary-bg); color: var(--primary); flex-shrink: 0; }
.settings-text { display: flex; flex-direction: column; gap: 2px; flex: 1; font-size: 13.5px; }
.settings-text b { font-size: 15px; color: var(--text); }
.settings-link:hover .go { color: var(--primary); transform: translateX(3px); }
.go { color: var(--text-faint); transition: transform .2s var(--ease), color .2s var(--ease); }
.class-card:hover .go { color: var(--primary); transform: translateX(3px); }
.empty { display: flex; gap: 10px; align-items: center; color: var(--text-dim); }
.skeleton { height: 110px; background: linear-gradient(90deg, #fff, #eef3f2, #fff); background-size: 200% 100%; animation: shimmer 1.2s infinite linear; }
@keyframes shimmer { to { background-position: -200% 0; } }
</style>
