<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { useSessionStore } from '@/stores/session'
import { ROLE_LABELS } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const form = reactive({
  loginName: '',
  password: '',
})
const fieldErrors = reactive({
  loginName: '',
  password: '',
})
const submitError = ref('')
const submitting = ref(false)
const roleMismatchNotice = ref('')

const safeRedirect = computed(() => {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  if (raw.startsWith('/student') && !raw.startsWith('/student/login') && !raw.startsWith('/student/register')) {
    return raw
  }
  return '/student'
})

function validate(): boolean {
  fieldErrors.loginName = ''
  fieldErrors.password = ''

  // 登录校验严格对齐 OpenAPI v0.2.0（仅校验必填，不添加后端未要求的最小长度或字符集限制，不改写账号与密码）
  if (!form.loginName || !form.loginName.trim()) {
    fieldErrors.loginName = '请输入学号或学生登录名'
  }
  if (!form.password) {
    fieldErrors.password = '请输入登录密码'
  }

  return !fieldErrors.loginName && !fieldErrors.password
}

async function handleSubmit() {
  submitError.value = ''
  roleMismatchNotice.value = ''
  if (!validate()) return

  submitting.value = true
  try {
    const acc = await session.login(form.loginName, form.password)
    if (acc.role === 'STUDENT') {
      await router.replace(safeRedirect.value)
    } else {
      roleMismatchNotice.value = `已使用「${acc.loginName}（${ROLE_LABELS[acc.role]}）」登录。学生端订单与下单仅限学生账号，您可直接前往对应工作台或切换学生账号。`
    }
  } catch (err) {
    if (err instanceof ApiError) {
      submitError.value = err.message || '账号或密码不正确'
    } else {
      submitError.value = err instanceof Error ? err.message : '登录请求失败，请稍后重试'
    }
  } finally {
    submitting.value = false
  }
}

function fillDemoStudent() {
  form.loginName = 'student01'
  form.password = '123456'
  fieldErrors.loginName = ''
  fieldErrors.password = ''
  submitError.value = ''
}

async function handleLogoutAndReset() {
  const loggedOut = await session.logout()
  if (!loggedOut) return
  roleMismatchNotice.value = ''
  form.password = ''
}

onMounted(async () => {
  if (typeof route.query.loginName === 'string' && route.query.loginName) {
    form.loginName = route.query.loginName
  }
  await session.ensureInitialized()
  if (session.account && session.account.role === 'STUDENT') {
    router.replace(safeRedirect.value)
  }
})
</script>

<template>
  <section class="student-auth-page">
    <div class="auth-hero">
      <div class="hero-mark">食</div>
      <h1 class="hero-title">登录校园食堂订餐</h1>
      <p class="hero-sub">预约时段 · 到窗亮码自提 · 无需排队等待</p>
    </div>

    <div v-if="session.sessionNotice" class="banner warn" role="status">
      <span>{{ session.sessionNotice }}</span>
      <button type="button" class="banner-close" @click="session.clearNotice()">×</button>
    </div>

    <div v-if="session.logoutError" class="banner err" role="alert">
      <span>{{ session.logoutError }}</span>
      <button type="button" class="banner-close" @click="session.clearLogoutError()">×</button>
    </div>

    <div v-if="roleMismatchNotice && session.account" class="card mismatch-card">
      <p class="mismatch-text">{{ roleMismatchNotice }}</p>
      <div class="mismatch-actions">
        <button
          type="button"
          class="btn-primary"
          @click="router.replace(session.getDefaultHomeForRole(session.account.role))"
        >
          前往{{ ROLE_LABELS[session.account.role] }}工作台
        </button>
        <button type="button" class="btn-secondary" @click="handleLogoutAndReset">
          退出并切换学生账号
        </button>
      </div>
    </div>

    <form class="card auth-form" novalidate @submit.prevent="handleSubmit">
      <div class="field-group">
        <label for="student-login-name" class="field-label">学号 / 登录名</label>
        <input
          id="student-login-name"
          v-model="form.loginName"
          type="text"
          autocomplete="username"
          placeholder="请输入学号或学生登录名"
          class="field-input"
          :class="{ invalid: Boolean(fieldErrors.loginName) }"
          @input="fieldErrors.loginName = ''"
        />
        <span v-if="fieldErrors.loginName" class="field-error">{{ fieldErrors.loginName }}</span>
      </div>

      <div class="field-group">
        <label for="student-login-password" class="field-label">登录密码</label>
        <input
          id="student-login-password"
          v-model="form.password"
          type="password"
          autocomplete="current-password"
          placeholder="请输入登录密码"
          class="field-input"
          :class="{ invalid: Boolean(fieldErrors.password) }"
          @input="fieldErrors.password = ''"
        />
        <span v-if="fieldErrors.password" class="field-error">{{ fieldErrors.password }}</span>
      </div>

      <div v-if="submitError" class="banner err" role="alert">
        {{ submitError }}
      </div>

      <button type="submit" class="submit-btn" :disabled="submitting">
        {{ submitting ? '登录验证中...' : '立即登录' }}
      </button>

      <div class="form-links">
        <router-link to="/student/register" class="text-link primary">还没有账号？去注册</router-link>
        <router-link to="/student" class="text-link">先逛今日菜单</router-link>
      </div>
    </form>

    <div v-if="isM1MockEnabled" class="demo-card">
      <div class="demo-title">Mock 联调示例账号</div>
      <div class="demo-row">
        <span>学生账号：<strong>student01</strong> / <strong>123456</strong></span>
        <button type="button" class="demo-fill-btn" @click="fillDemoStudent">一键填入</button>
      </div>
    </div>

    <p class="session-hint">
      安全说明：本系统采用服务端 Session（HttpOnly Cookie）与 CSRF 校验，不在本地明文保存登录令牌。
    </p>
  </section>
</template>

<style scoped>
.student-auth-page {
  padding: 18px 14px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.auth-hero {
  text-align: center;
  padding: 12px 8px 4px;
}

.hero-mark {
  width: 52px;
  height: 52px;
  margin: 0 auto 10px;
  border-radius: 16px;
  background: #e85d26;
  color: #ffffff;
  font-size: 24px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 20px rgba(232, 93, 38, 0.24);
}

.hero-title {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  color: #1f1916;
}

.hero-sub {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: #7c726a;
}

.card {
  background: #ffffff;
  border: 1px solid #efe7dd;
  border-radius: 16px;
  padding: 18px 16px;
  box-shadow: 0 4px 14px rgba(31, 25, 22, 0.04);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
  color: #3d3530;
}

.field-input {
  width: 100%;
  height: 44px;
  border: 1.5px solid #e6ded3;
  border-radius: 11px;
  padding: 0 13px;
  font-size: 14px;
  color: #1f1916;
  background: #faf7f2;
  outline: none;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.field-input:focus {
  border-color: #e85d26;
  background: #ffffff;
}

.field-input.invalid {
  border-color: #dc2626;
  background: #fef2f2;
}

.field-error {
  font-size: 12px;
  color: #dc2626;
}

.banner {
  border-radius: 11px;
  padding: 10px 12px;
  font-size: 12.5px;
  line-height: 1.5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.banner.warn {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
}

.banner.err {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
}

.banner-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 16px;
  cursor: pointer;
}

.submit-btn {
  height: 46px;
  border: none;
  border-radius: 999px;
  background: #e85d26;
  color: #ffffff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  margin-top: 2px;
}

.submit-btn:disabled {
  background: #d2c8be;
  cursor: not-allowed;
}

.form-links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
}

.text-link {
  font-size: 13px;
  color: #7c726a;
  font-weight: 600;
}

.text-link.primary {
  color: #e85d26;
}

.mismatch-card {
  background: #fffaf5;
  border-color: #f6cfb9;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mismatch-text {
  margin: 0;
  font-size: 13px;
  color: #7c2d12;
  line-height: 1.5;
}

.mismatch-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.btn-primary,
.btn-secondary {
  height: 40px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.btn-primary {
  border: none;
  background: #1f1916;
  color: #ffffff;
}

.btn-secondary {
  border: 1px solid #e6ded3;
  background: #ffffff;
  color: #4b423b;
}

.demo-card {
  background: #f5efe6;
  border: 1px dashed #d8cbbd;
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.demo-title {
  font-size: 11px;
  font-weight: 700;
  color: #8a7f76;
}

.demo-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: #3d3530;
}

.demo-fill-btn {
  border: 1px solid #e85d26;
  background: #ffffff;
  color: #e85d26;
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
}

.session-hint {
  margin: 0;
  text-align: center;
  font-size: 11.5px;
  color: #9b8f86;
  line-height: 1.5;
}
</style>
