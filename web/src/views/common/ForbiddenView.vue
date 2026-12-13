<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSessionStore, type PortalHint } from '@/stores/session'
import type { Role } from '@/types/api'
import { ROLE_LABELS } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const fromPath = computed(() => (typeof route.query.from === 'string' ? route.query.from : ''))
const requiredRoles = computed<Role[]>(() => {
  const raw = typeof route.query.required === 'string' ? route.query.required : ''
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is Role => s === 'STUDENT' || s === 'STAFF' || s === 'ADMIN')
})

const portalHint = computed<PortalHint>(() => {
  if (fromPath.value.startsWith('/kitchen')) return 'kitchen'
  if (fromPath.value.startsWith('/admin')) return 'admin'
  return 'student'
})

const requiredRoleText = computed(() =>
  requiredRoles.value.length > 0
    ? requiredRoles.value.map((r) => ROLE_LABELS[r]).join(' / ')
    : '具备相应权限的角色',
)

const reasonMessage = computed(
  () =>
    session.lastForbiddenMessage ||
    `当前账号角色无权访问目标页面，需要 ${requiredRoleText.value} 权限。`,
)

function goAllowedHome() {
  const target = session.getDefaultHomeForRole(session.role, portalHint.value)
  router.replace(target)
}

async function switchAccount() {
  const loggedOut = await session.logout()
  if (!loggedOut) return
  const loginPath =
    portalHint.value === 'kitchen'
      ? '/kitchen/login'
      : portalHint.value === 'admin'
        ? '/admin/login'
        : '/student/login'
  router.replace({
    path: loginPath,
    query: fromPath.value ? { redirect: fromPath.value } : undefined,
  })
}
</script>

<template>
  <main class="forbidden-viewport">
    <section class="forbidden-card" role="alert">
      <div class="code-badge tabular-nums">403 · ACCESS DENIED</div>
      <h1 class="forbidden-title">当前账号无权访问该页面</h1>
      <p class="forbidden-desc">{{ reasonMessage }}</p>

      <div class="detail-box">
        <div class="detail-row">
          <span class="detail-key">当前账号</span>
          <strong class="detail-val">
            {{
              session.account
                ? `${session.account.loginName}（${ROLE_LABELS[session.account.role]}）`
                : '未登录访客'
            }}
          </strong>
        </div>
        <div v-if="fromPath" class="detail-row">
          <span class="detail-key">目标路径</span>
          <code class="detail-code">{{ fromPath }}</code>
        </div>
        <div class="detail-row">
          <span class="detail-key">所需权限</span>
          <span class="detail-val">{{ requiredRoleText }}</span>
        </div>
      </div>

      <p class="security-note">
        提示：前端路由拦截仅用于页面导航体验优化，真实接口访问权限均由 Spring Boot 服务端 Session 强校验。
      </p>

      <div v-if="session.logoutError" class="logout-error" role="alert">
        {{ session.logoutError }}
      </div>

      <div class="action-row">
        <button type="button" class="btn-primary" @click="goAllowedHome">
          返回我的工作台
        </button>
        <button type="button" class="btn-outline" @click="switchAccount">
          切换账号登录
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.forbidden-viewport {
  min-height: 100vh;
  background: #f4f6f9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.forbidden-card {
  width: 100%;
  max-width: 480px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 16px;
  padding: 28px 26px;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.code-badge {
  align-self: flex-start;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.6px;
  color: #b91c1c;
  background: #fef2f2;
  border: 1px solid #fecaca;
  padding: 4px 10px;
  border-radius: 999px;
}

.forbidden-title {
  margin: 0;
  font-size: 21px;
  font-weight: 800;
  color: #111827;
}

.forbidden-desc {
  margin: 0;
  font-size: 14px;
  color: #4b5563;
  line-height: 1.6;
}

.detail-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.detail-key {
  color: #64748b;
  flex-shrink: 0;
}

.detail-val {
  color: #111827;
  text-align: right;
}

.detail-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #1d4ed8;
  background: #eff6ff;
  padding: 2px 6px;
  border-radius: 6px;
  word-break: break-all;
}

.security-note {
  margin: 0;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}

.logout-error {
  border-radius: 10px;
  padding: 10px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 13px;
  line-height: 1.5;
}

.action-row {
  display: flex;
  gap: 10px;
  margin-top: 4px;
  flex-wrap: wrap;
}

.btn-primary,
.btn-outline {
  flex: 1;
  min-width: 140px;
  height: 42px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.btn-primary {
  border: none;
  background: #2563eb;
  color: #ffffff;
}

.btn-primary:hover {
  background: #1d4ed8;
}

.btn-outline {
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #374151;
}

.btn-outline:hover {
  background: #f9fafb;
}
</style>
