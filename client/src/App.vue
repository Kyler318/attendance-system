<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from './stores/auth';
import AppIcon from './components/AppIcon.vue';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const showTopbar = computed(() => !!auth.user && route.name !== 'login');
const initial = computed(() => (auth.user?.displayName || '?').slice(0, 1));

async function handleLogout() {
  await auth.logout();
  router.push({ name: 'login' });
}
</script>

<template>
  <header class="topbar" v-if="showTopbar">
    <nav class="row nav" aria-label="主選單">
      <router-link to="/" class="brand">
        <span class="brand-mark"><AppIcon name="clipboard" /></span>
        <span>課堂點名系統</span>
      </router-link>
      <router-link v-if="auth.isTeacher" :to="{ name: 'teacher-dashboard' }" class="nav-link">
        <AppIcon name="book" size="sm" />我嘅班級
      </router-link>
      <router-link v-if="auth.isAdmin" :to="{ name: 'admin-dashboard' }" class="nav-link">
        <AppIcon name="shield" size="sm" />管理後台
      </router-link>
    </nav>
    <div class="row user">
      <span class="avatar" aria-hidden="true">{{ initial }}</span>
      <span class="user-name">
        {{ auth.user?.displayName }}
        <small>{{ auth.user?.role === 'admin' ? '管理員' : '老師' }}</small>
      </span>
      <router-link :to="{ name: 'account' }" class="btn ghost sm" aria-label="帳戶設定">
        <AppIcon name="settings" size="sm" /><span class="hide-sm">帳戶設定</span>
      </router-link>
      <button class="ghost sm" @click="handleLogout" aria-label="登出">
        <AppIcon name="logout" size="sm" /><span class="hide-sm">登出</span>
      </button>
    </div>
  </header>
  <router-view />
</template>

<style scoped>
.nav { gap: 6px; }
.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin-right: 14px;
  font-weight: 700;
  font-size: 16px;
  color: var(--text);
  text-decoration: none;
}
.brand-mark {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--primary);
  color: #fff;
}
.nav-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  color: var(--text-dim);
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  transition: background-color .18s var(--ease), color .18s var(--ease);
}
.nav-link:hover { background: var(--primary-bg); color: var(--primary); }
.nav-link.router-link-active { background: var(--primary-bg); color: var(--primary); font-weight: 600; }
.user { gap: 8px; }
.avatar {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 700;
  font-size: 14px;
}
.user-name { display: flex; flex-direction: column; line-height: 1.2; font-size: 14px; font-weight: 600; margin-right: 4px; }
.user-name small { font-size: 11.5px; color: var(--text-faint); font-weight: 500; }
@media (max-width: 640px) {
  .hide-sm, .user-name, .brand span:last-child { display: none; }
  .brand { margin-right: 4px; }
}
</style>
