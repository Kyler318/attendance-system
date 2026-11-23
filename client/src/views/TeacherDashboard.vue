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
          <span class="class-mark">{{ cs.class_name?.slice(0, 2) }}</span>
          <AppIcon name="chevronRight" class="go" />
        </div>
        <h3>{{ cs.class_name }}</h3>
        <span class="badge brand">{{ cs.subject_name }}</span>
        <div class="muted" v-if="cs.homeroom_teacher" style="margin-top: 10px">導師:{{ cs.homeroom_teacher }}</div>
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.class-card { text-decoration: none; color: inherit; }
.class-card h3 { margin: 14px 0 8px; font-size: 18px; }
.class-head { display: flex; justify-content: space-between; align-items: center; }
.class-mark {
  display: inline-grid;
  place-items: center;
  min-width: 44px;
  height: 44px;
  padding: 0 8px;
  border-radius: 12px;
  background: var(--primary-bg);
  color: var(--primary);
  font-weight: 700;
}
.go { color: var(--text-faint); transition: transform .2s var(--ease), color .2s var(--ease); }
.class-card:hover .go { color: var(--primary); transform: translateX(3px); }
.empty { display: flex; gap: 10px; align-items: center; color: var(--text-dim); }
.skeleton { height: 150px; background: linear-gradient(90deg, #fff, #eef3f2, #fff); background-size: 200% 100%; animation: shimmer 1.2s infinite linear; }
@keyframes shimmer { to { background-position: -200% 0; } }
</style>
