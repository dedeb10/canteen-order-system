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
const studentBlockedNotice = ref('')

const safeRedirect = computed(() => {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  if (raw.startsWith('/kitchen') && !raw.startsWith('/kitchen/login')) {
    return raw
  }
  return '/kitchen'
})

function validate(): boolean {
  fieldErrors.loginName = ''
  fieldErrors.password = ''
  // 登录校验以 OpenAPI v0.2.0 与后端实际规则为准：仅保留必要非空校验，不限制最小长度，不改写账号与密码
  if (!form.loginName || !form.loginName.trim()) {
    fieldErrors.loginName = '请输入档口员工或管理员登录名'
  }
  if (!form.password) {
    fieldErrors.password = '请输入密码'
  }
  return !fieldErrors.loginName && !fieldErrors.password
}

async function handleSubmit() {
  submitError.value = ''
  studentBlockedNotice.value = ''
  if (!validate()) return

  submitting.value = true
  try {
    const acc = await session.login(form.loginName, form.password)
    if (acc.role === 'STAFF' || acc.role === 'ADMIN') {
      await router.replace(safeRedirect.value)
    } else {
      studentBlockedNotice.value = `账号「${acc.loginName}」为${ROLE_LABELS[acc.role]}身份，无权进入后厨 KDS 看板。`
    }
  } catch (err) {
    if (err instanceof ApiError) {
      submitError.value = err.message || '账号或密码不正确'
    } else {
      submitError.value = err instanceof Error ? err.message : '后厨登录失败'
    }
  } finally {
    submitting.value = false
  }
}

function fillDemo(loginName: string) {
  form.loginName = loginName
  form.password = '123456'
  fieldErrors.loginName = ''
  fieldErrors.password = ''
  submitError.value = ''
}

async function logoutAndRetry() {
  const loggedOut = await session.logout()
  if (!loggedOut) return
  studentBlockedNotice.value = ''
  form.password = ''
}

onMounted(async () => {
  await session.ensureInitialized()
  if (session.account && (session.account.role === 'STAFF' || session.account.role === 'ADMIN')) {
    router.replace(safeRedirect.value)
  }
})
</script>

<template>
  <main class="kds-login-viewport">
    <section class="kds-login-card">
      <header class="kds-login-head">
        <div class="kds-badge">KDS</div>
        <div>
          <h1 class="kds-login-title">后厨备餐调度大屏登录</h1>
          <p class="kds-login-sub">仅限授权档口工作人员（STAFF）及平台管理员（ADMIN）接入</p>
        </div>
      </header>

      <div v-if="session.sessionNotice" class="kds-alert warn" role="status">
        <span>{{ session.sessionNotice }}</span>
        <button type="button" class="close-btn" @click="session.clearNotice()">×</button>
      </div>

      <div v-if="session.logoutError" class="kds-alert err" role="alert">
        <span>{{ session.logoutError }}</span>
        <button type="button" class="close-btn" @click="session.clearLogoutError()">×</button>
      </div>

      <div v-if="studentBlockedNotice" class="kds-alert err" role="alert">
        <div class="blocked-block">
          <span>{{ studentBlockedNotice }}</span>
          <div class="blocked-actions">
            <button type="button" class="kds-mini-btn" @click="router.replace('/student')">
              前往学生订餐端
            </button>
            <button type="button" class="kds-mini-btn ghost" @click="logoutAndRetry">
              切换员工账号
            </button>
          </div>
        </div>
      </div>

      <form class="kds-form" novalidate @submit.prevent="handleSubmit">
        <div class="kds-field">
          <label for="kds-login-name">员工登录名</label>
          <input
            id="kds-login-name"
            v-model="form.loginName"
            type="text"
            autocomplete="username"
            placeholder="请输入档口员工账号（如 staff01）"
            class="kds-input"
            :class="{ invalid: Boolean(fieldErrors.loginName) }"
            @input="fieldErrors.loginName = ''"
          />
          <span v-if="fieldErrors.loginName" class="kds-field-err">{{ fieldErrors.loginName }}</span>
        </div>

        <div class="kds-field">
          <label for="kds-login-password">登录密码</label>
          <input
            id="kds-login-password"
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入登录密码"
            class="kds-input"
            :class="{ invalid: Boolean(fieldErrors.password) }"
            @input="fieldErrors.password = ''"
          />
          <span v-if="fieldErrors.password" class="kds-field-err">{{ fieldErrors.password }}</span>
        </div>

        <div v-if="submitError" class="kds-alert err" role="alert">{{ submitError }}</div>

        <button type="submit" class="kds-submit-btn" :disabled="submitting">
          {{ submitting ? '正在校验档口权限...' : '登录并进入后厨大屏' }}
        </button>
      </form>

      <div v-if="isM1MockEnabled" class="kds-demo-box">
        <div class="demo-label">Mock 联调快速填入（密码均为 123456）</div>
        <div class="demo-btns">
          <button type="button" class="demo-chip" @click="fillDemo('staff01')">
            档口员工 staff01（#7/#8）
          </button>
          <button type="button" class="demo-chip" @click="fillDemo('admin01')">
            平台管理员 admin01
          </button>
        </div>
      </div>

      <footer class="kds-login-foot">
        <router-link to="/student" class="foot-link">前往学生订餐端</router-link>
        <span class="foot-sep">·</span>
        <router-link to="/admin/login" class="foot-link">前往 PC 管理后台</router-link>
      </footer>
    </section>
  </main>
</template>

<style scoped>
.kds-login-viewport {
  min-height: 100vh;
  background: #0b111c;
  color: #f1f5f9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.kds-login-card {
  width: 100%;
  max-width: 500px;
  background: #131c2b;
  border: 1px solid #243249;
  border-radius: 18px;
  padding: 30px 28px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.kds-login-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.kds-badge {
  padding: 10px 14px;
  border-radius: 12px;
  background: #f59e0b;
  color: #0b111c;
  font-size: 18px;
  font-weight: 900;
  letter-spacing: 0.8px;
  flex-shrink: 0;
}

.kds-login-title {
  margin: 0;
  font-size: 21px;
  font-weight: 800;
  color: #f8fafc;
}

.kds-login-sub {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: #94a3b8;
}

.kds-alert {
  border-radius: 10px;
  padding: 11px 14px;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.kds-alert.warn {
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.45);
  color: #fcd34d;
}

.kds-alert.err {
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.close-btn {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 18px;
  cursor: pointer;
}

.blocked-block {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.blocked-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.kds-mini-btn {
  border: none;
  background: #f59e0b;
  color: #0b111c;
  font-size: 12px;
  font-weight: 800;
  padding: 7px 12px;
  border-radius: 8px;
  cursor: pointer;
}

.kds-mini-btn.ghost {
  background: transparent;
  color: #f8fafc;
  border: 1px solid #475569;
}

.kds-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.kds-field {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.kds-field label {
  font-size: 13px;
  font-weight: 700;
  color: #cbd5e1;
}

.kds-input {
  height: 48px;
  border-radius: 10px;
  border: 1.5px solid #334155;
  background: #0b111c;
  color: #f8fafc;
  padding: 0 14px;
  font-size: 15px;
  outline: none;
}

.kds-input:focus {
  border-color: #f59e0b;
}

.kds-input.invalid {
  border-color: #ef4444;
}

.kds-field-err {
  font-size: 12px;
  color: #fca5a5;
}

.kds-submit-btn {
  height: 50px;
  border: none;
  border-radius: 12px;
  background: #f59e0b;
  color: #0b111c;
  font-size: 16px;
  font-weight: 900;
  cursor: pointer;
  margin-top: 2px;
}

.kds-submit-btn:hover:not(:disabled) {
  background: #fbbf24;
}

.kds-submit-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.kds-demo-box {
  background: #0b111c;
  border: 1px dashed #334155;
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.demo-label {
  font-size: 11.5px;
  color: #94a3b8;
}

.demo-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.demo-chip {
  border: 1px solid #334155;
  background: #1a2639;
  color: #e2e8f0;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 11px;
  border-radius: 8px;
  cursor: pointer;
}

.demo-chip:hover {
  border-color: #f59e0b;
  color: #fcd34d;
}

.kds-login-foot {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 10px;
  padding-top: 6px;
  border-top: 1px solid #1e293b;
}

.foot-link {
  font-size: 13px;
  color: #94a3b8;
  font-weight: 600;
}

.foot-link:hover {
  color: #f8fafc;
}

.foot-sep {
  color: #475569;
}
</style>
