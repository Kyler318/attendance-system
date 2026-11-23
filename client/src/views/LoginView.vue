<script setup>
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import AppIcon from '../components/AppIcon.vue';

const username = ref('');
const password = ref('');
const rememberMe = ref(false);
const error = ref('');
const loading = ref(false);

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

async function handleSubmit() {
  error.value = '';
  loading.value = true;
  try {
    await auth.login(username.value, password.value, rememberMe.value);
    const redirect = route.query.redirect;
    router.push(redirect && typeof redirect === 'string' ? redirect : { name: 'home' });
  } catch (e) {
    error.value = e.response?.data?.error || '登入失敗';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="login-shell">
    <div class="login-card card">
      <div class="logo"><AppIcon name="clipboard" /></div>
      <h1 class="page-title">課堂點名系統</h1>
      <p class="muted" style="margin: 4px 0 22px">請用學校提供嘅帳號登入</p>
      <form @submit.prevent="handleSubmit" class="form">
        <label class="field">
          <span>帳號</span>
          <input v-model="username" type="text" autocomplete="username" required />
        </label>
        <label class="field">
          <span>密碼</span>
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <label class="remember">
          <input v-model="rememberMe" type="checkbox" />
          記住我(下次自動登入)
        </label>
        <div v-if="error" class="error-box" role="alert"><AppIcon name="alert" size="sm" />{{ error }}</div>
        <button class="primary lg" type="submit" :disabled="loading">{{ loading ? '登入中...' : '登入' }}</button>
      </form>
    </div>
  </main>
</template>

<style scoped>
.login-shell {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px 16px;
  background:
    radial-gradient(circle at 15% 10%, rgba(15, 118, 110, .10), transparent 45%),
    radial-gradient(circle at 85% 90%, rgba(180, 83, 9, .08), transparent 40%),
    var(--bg);
}
.login-card { width: 100%; max-width: 400px; padding: 32px 30px; box-shadow: var(--shadow-md); }
.logo {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 13px;
  background: var(--primary);
  color: #fff;
  margin-bottom: 16px;
}
.logo .icon { width: 24px; height: 24px; }
.form { display: flex; flex-direction: column; gap: 14px; }
.field { display: flex; flex-direction: column; gap: 6px; font-weight: 500; color: var(--text); }
.field input { width: 100%; min-height: 44px; font-size: 15px; }
.remember { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
.form .primary { width: 100%; margin-top: 4px; }
</style>
