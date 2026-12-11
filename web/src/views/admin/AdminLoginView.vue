<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { useSessionStore } from '@/stores/session'
import type { Role } from '@/types/api'
import { ROLE_LABELS } from '@/utils/format'

type EntryMode = 'ADMIN' | 'STAFF'

const ADMIN_ONLY_PATHS = ['/admin/canteens', '/admin/stalls', '/admin/exceptions', '/admin/accounts']

const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const entryMode = ref<EntryMode>('ADMIN')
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

const entryDescription = computed(() =>
  entryMode.value === 'ADMIN'
    ? '管理食堂、档口、负责人关联、账号权限及全局运营配置'
    : '管理授权档口的菜品、每日菜单、库存及备餐配置',
)

function resolvePostLoginPath(role: Role): string {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  const isSafeAdminRedirect = raw.startsWith('/admin') && !raw.startsWith('/admin/login')
  if (role === 'ADMIN') {
    return isSafeAdminRedirect ? raw : '/admin'
  }
  if (role === 'STAFF') {
    if (isSafeAdminRedirect && !ADMIN_ONLY_PATHS.some((p) => raw.startsWith(p))) {
      return raw
    }
    return '/admin/dishes'
  }
  return '/student'
}

function validate(): boolean {
  fieldErrors.loginName = ''
  fieldErrors.password = ''
  // 登录校验以 OpenAPI v0.2.0 与后端实际规则为准：仅保留必要非空校验，不限制最小长度，不改写账号与密码
  if (!form.loginName || !form.loginName.trim()) {
    fieldErrors.loginName =
      entryMode.value === 'ADMIN' ? '请输入管理员登录名' : '请输入档口负责人登录名'
  }
  if (!form.password) {
    fieldErrors.password = '请输入登录密码'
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
    if (acc.role === 'ADMIN' || acc.role === 'STAFF') {
      await router.replace(resolvePostLoginPath(acc.role))
    } else {
      studentBlockedNotice.value = `账号「${acc.loginName}」为${ROLE_LABELS[acc.role]}身份，无权登录 PC 管理后台。`
    }
  } catch (err) {
    if (err instanceof ApiError) {
      submitError.value = err.message || '账号或密码不正确'
    } else {
      submitError.value = err instanceof Error ? err.message : '登录请求失败'
    }
  } finally {
    submitting.value = false
  }
}

function fillDemo(mode: EntryMode) {
  entryMode.value = mode
  form.loginName = mode === 'ADMIN' ? 'admin01' : 'staff01'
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
  if (route.query.role === 'STAFF') {
    entryMode.value = 'STAFF'
  }
  await session.ensureInitialized()
  if (session.account && (session.account.role === 'ADMIN' || session.account.role === 'STAFF')) {
    router.replace(resolvePostLoginPath(session.account.role))
  }
})
</script>

<template>
  <main class="admin-login-viewport">
    <section class="admin-login-card">
      <header class="brand-head">
        <span class="brand-badge">食</span>
        <div>
          <h1 class="brand-title">校园食堂调度管理后台</h1>
          <p class="brand-sub">Canteen Ops Console · Session Cookie + CSRF 认证</p>
        </div>
      </header>

      <!-- 双入口切换：平台管理员 / 档口负责人 -->
      <div class="entry-tabs" role="tablist" aria-label="选择管理端登录身份">
        <button
          type="button"
          role="tab"
          class="entry-tab"
          :class="{ active: entryMode === 'ADMIN' }"
          :aria-selected="entryMode === 'ADMIN'"
          @click="entryMode = 'ADMIN'"
        >
          平台管理员登录
        </button>
        <button
          type="button"
          role="tab"
          class="entry-tab"
          :class="{ active: entryMode === 'STAFF' }"
          :aria-selected="entryMode === 'STAFF'"
          @click="entryMode = 'STAFF'"
        >
          档口负责人登录
        </button>
      </div>

      <div class="entry-desc">{{ entryDescription }}</div>

      <el-alert
        v-if="session.sessionNotice"
        :title="session.sessionNotice"
        type="warning"
        show-icon
        closable
        @close="session.clearNotice()"
      />

      <el-alert
        v-if="session.logoutError"
        :title="session.logoutError"
        type="error"
        show-icon
        closable
        @close="session.clearLogoutError()"
      />

      <div v-if="studentBlockedNotice" class="blocked-box" role="alert">
        <p>{{ studentBlockedNotice }}</p>
        <div class="blocked-actions">
          <el-button type="primary" size="small" @click="router.replace('/student')">
            前往学生订餐端
          </el-button>
          <el-button size="small" @click="logoutAndRetry">退出并切换账号</el-button>
        </div>
      </div>

      <form class="login-form" novalidate @submit.prevent="handleSubmit">
        <div class="field-item">
          <label for="admin-login-name">
            {{ entryMode === 'ADMIN' ? '管理员账号' : '档口负责人账号' }}
          </label>
          <input
            id="admin-login-name"
            v-model="form.loginName"
            type="text"
            autocomplete="username"
            :placeholder="entryMode === 'ADMIN' ? '请输入管理员登录名（如 admin01）' : '请输入档口账号（如 staff01）'"
            class="field-input"
            :class="{ invalid: Boolean(fieldErrors.loginName) }"
            @input="fieldErrors.loginName = ''"
          />
          <span v-if="fieldErrors.loginName" class="field-err">{{ fieldErrors.loginName }}</span>
        </div>

        <div class="field-item">
          <label for="admin-login-password">登录密码</label>
          <input
            id="admin-login-password"
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            placeholder="请输入登录密码"
            class="field-input"
            :class="{ invalid: Boolean(fieldErrors.password) }"
            @input="fieldErrors.password = ''"
          />
          <span v-if="fieldErrors.password" class="field-err">{{ fieldErrors.password }}</span>
        </div>

        <el-alert v-if="submitError" :title="submitError" type="error" show-icon :closable="false" />

        <button type="submit" class="submit-btn" :disabled="submitting">
          {{
            submitting
              ? '正在验证身份...'
              : entryMode === 'ADMIN'
                ? '以平台管理员身份登录'
                : '以档口负责人身份登录'
          }}
        </button>
      </form>

      <div v-if="isM1MockEnabled" class="demo-panel">
        <div class="demo-title">Mock 联调示例账号（密码均为 123456）</div>
        <div class="demo-actions">
          <button type="button" class="demo-btn" @click="fillDemo('ADMIN')">
            填入 admin01（平台管理员）
          </button>
          <button type="button" class="demo-btn" @click="fillDemo('STAFF')">
            填入 staff01（档口负责人）
          </button>
        </div>
      </div>

      <footer class="login-footer">
        <router-link to="/student" class="foot-link">学生订餐端</router-link>
        <span class="sep">·</span>
        <router-link to="/kitchen/login" class="foot-link">后厨 KDS 登录</router-link>
      </footer>
    </section>
  </main>
</template>

<style scoped>
.admin-login-viewport {
  min-height: 100vh;
  background: #f4f6f9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.admin-login-card {
  width: 100%;
  max-width: 460px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 16px;
  padding: 28px 28px 24px;
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.08);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.brand-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-badge {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  background: #2563eb;
  color: #ffffff;
  font-size: 20px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-title {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  color: #111827;
}

.brand-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: #6b7280;
}

.entry-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  background: #f1f5f9;
  padding: 4px;
  border-radius: 11px;
}

.entry-tab {
  height: 38px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #475569;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.entry-tab.active {
  background: #ffffff;
  color: #1d4ed8;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.08);
}

.entry-desc {
  font-size: 12.5px;
  color: #4b5563;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  padding: 9px 12px;
}

.blocked-box {
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.blocked-box p {
  margin: 0;
  font-size: 13px;
  color: #991b1b;
}

.blocked-actions {
  display: flex;
  gap: 8px;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-item label {
  font-size: 13px;
  font-weight: 700;
  color: #374151;
}

.field-input {
  height: 42px;
  border-radius: 9px;
  border: 1.5px solid #d1d5db;
  background: #ffffff;
  color: #111827;
  padding: 0 12px;
  font-size: 14px;
  outline: none;
}

.field-input:focus {
  border-color: #2563eb;
}

.field-input.invalid {
  border-color: #dc2626;
  background: #fef2f2;
}

.field-err {
  font-size: 12px;
  color: #dc2626;
}

.submit-btn {
  height: 44px;
  border: none;
  border-radius: 10px;
  background: #2563eb;
  color: #ffffff;
  font-size: 14.5px;
  font-weight: 700;
  cursor: pointer;
}

.submit-btn:hover:not(:disabled) {
  background: #1d4ed8;
}

.submit-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.demo-panel {
  background: #f8fafc;
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.demo-title {
  font-size: 11.5px;
  color: #64748b;
  font-weight: 600;
}

.demo-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.demo-btn {
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #1e293b;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 7px;
  cursor: pointer;
}

.demo-btn:hover {
  border-color: #2563eb;
  color: #1d4ed8;
}

.login-footer {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid #f1f5f9;
}

.foot-link {
  font-size: 12.5px;
  font-weight: 600;
  color: #6b7280;
}

.foot-link:hover {
  color: #1d4ed8;
}

.sep {
  color: #d1d5db;
}
</style>
