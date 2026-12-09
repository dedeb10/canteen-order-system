<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { isFutureMockEnabled } from '@/api/client'
import { useKitchenStore } from '@/stores/kitchen'
import { useSessionStore } from '@/stores/session'
import { formatTimeHMS, ROLE_LABELS } from '@/utils/format'

const router = useRouter()
const kitchen = useKitchenStore()
const session = useSessionStore()
const isFullscreen = ref(false)
const loggingOut = ref(false)

const currentStall = computed(
  () => kitchen.authorizedStalls.find((s) => s.id === kitchen.stallId) ?? kitchen.authorizedStalls[0],
)

const staffScopeText = computed(() => {
  if (!session.account) return ''
  if (session.account.role === 'ADMIN') {
    return `全平台档口（${kitchen.authorizedStalls.length}）`
  }
  return `授权 ${kitchen.authorizedStalls.length} 档口`
})

function syncFullscreenState() {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.()
    } else {
      await document.exitFullscreen?.()
    }
  } catch {
    isFullscreen.value = !isFullscreen.value
  }
}

async function handleLogout() {
  loggingOut.value = true
  try {
    const loggedOut = await session.logout()
    if (loggedOut) {
      kitchen.resetStalls()
      await router.replace('/kitchen/login')
    }
  } finally {
    loggingOut.value = false
  }
}

watch(
  () => session.account?.id,
  async () => {
    if (session.account) {
      await kitchen.syncAuthorizedStalls(session.account)
    }
  },
)

onMounted(async () => {
  document.addEventListener('fullscreenchange', syncFullscreenState)
  await session.ensureInitialized()
  if (session.account) {
    await kitchen.syncAuthorizedStalls(session.account)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', syncFullscreenState)
})
</script>

<template>
  <div class="kds-shell">
    <header class="kds-topbar">
      <div class="kds-brand-group">
        <div class="kds-logo-mark">KDS</div>
        <div class="kds-title-block">
          <div class="kds-title-row">
            <h1 class="kds-title">后厨备餐调度大屏</h1>
            <span class="kds-env-pill" :class="{ demo: isFutureMockEnabled }">
              {{ isFutureMockEnabled ? 'M1 演示看板（M4 接入实单）' : '3s 实时轮询' }}
            </span>
          </div>
          <div class="kds-sub">
            {{
              currentStall
                ? `${currentStall.pickupLocation} · 供餐日 ${kitchen.serviceDate}`
                : '当前账号暂未绑定可用档口'
            }}
          </div>
        </div>

        <label class="stall-select-wrap" aria-label="切换授权档口">
          <span class="select-label">授权档口</span>
          <select
            v-model="kitchen.stallId"
            class="stall-select"
            :disabled="kitchen.authorizedStalls.length === 0 || kitchen.loadingStalls"
          >
            <option v-if="kitchen.authorizedStalls.length === 0" value="">
              {{ kitchen.loadingStalls ? '加载授权档口...' : '暂无授权档口' }}
            </option>
            <option v-for="s in kitchen.authorizedStalls" :key="s.id" :value="s.id">
              #{{ s.id }} {{ s.name }}
            </option>
          </select>
        </label>
      </div>

      <!-- 核心状态统计条 -->
      <div class="kds-metrics tabular-nums" aria-label="档口实时订单统计">
        <div class="metric-pill pending">
          <span class="dot" />
          <span class="m-label">待备餐</span>
          <strong class="m-val">{{ kitchen.counts.pending }}</strong>
        </div>
        <div class="metric-pill preparing">
          <span class="dot" />
          <span class="m-label">备餐中</span>
          <strong class="m-val">{{ kitchen.counts.preparing }}</strong>
        </div>
        <div class="metric-pill ready">
          <span class="dot" />
          <span class="m-label">待取餐</span>
          <strong class="m-val">{{ kitchen.counts.ready }}</strong>
        </div>
        <div class="clock-chip">
          <span class="clock-label">服务端时钟</span>
          <strong class="clock-val">{{ formatTimeHMS(kitchen.serverTime) }}</strong>
        </div>
      </div>

      <!-- 操作控制区 -->
      <div class="kds-controls">
        <div class="mode-switch" role="tablist">
          <button
            type="button"
            class="mode-btn"
            :class="{ active: kitchen.viewMode === 'kanban' }"
            @click="kitchen.viewMode = 'kanban'"
          >
            三列看板
          </button>
          <button
            type="button"
            class="mode-btn"
            :class="{ active: kitchen.viewMode === 'schedule' }"
            @click="kitchen.viewMode = 'schedule'"
          >
            工位排程与汇总
          </button>
        </div>

        <button
          type="button"
          class="kds-btn accent"
          :disabled="!kitchen.stallId"
          @click="kitchen.openPickupModal()"
        >
          查码核销
        </button>

        <button
          type="button"
          class="kds-btn"
          :class="{ active: kitchen.soundEnabled }"
          @click="kitchen.soundEnabled = !kitchen.soundEnabled"
        >
          提示音：{{ kitchen.soundEnabled ? '开' : '静音' }}
        </button>

        <button type="button" class="kds-btn" @click="toggleFullscreen">
          {{ isFullscreen ? '退出全屏' : '全屏模式' }}
        </button>

        <div v-if="session.account" class="staff-identity">
          <span class="staff-avatar">{{ session.account.loginName.slice(0, 1).toUpperCase() }}</span>
          <div class="staff-meta">
            <strong>{{ session.account.loginName }}</strong>
            <span>{{ ROLE_LABELS[session.account.role] }} · {{ staffScopeText }}</span>
          </div>
          <button type="button" class="logout-btn" :disabled="loggingOut" @click="handleLogout">
            退出
          </button>
        </div>

        <div class="portal-nav">
          <router-link class="kds-link" to="/student">学生端</router-link>
          <router-link class="kds-link" to="/admin">管理后台</router-link>
        </div>
      </div>
    </header>

    <main class="kds-main">
      <div v-if="session.logoutError" class="kds-logout-alert" role="alert">
        <span>{{ session.logoutError }}</span>
        <button type="button" class="kds-alert-close" @click="session.clearLogoutError()">×</button>
      </div>
      <router-view />
    </main>
  </div>
</template>

<style scoped>
.kds-shell {
  min-height: 100vh;
  background: #0b111c;
  color: #f1f5f9;
  display: flex;
  flex-direction: column;
}

.kds-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  padding: 12px 20px;
  background: #131c2b;
  border-bottom: 1px solid #243249;
}

.kds-brand-group {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.kds-logo-mark {
  padding: 6px 11px;
  border-radius: 8px;
  background: #f59e0b;
  color: #0b111c;
  font-weight: 900;
  font-size: 15px;
  letter-spacing: 0.6px;
}

.kds-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.kds-title {
  margin: 0;
  font-size: 17px;
  font-weight: 800;
  color: #f8fafc;
}

.kds-env-pill {
  font-size: 11px;
  font-weight: 700;
  color: #93c5fd;
  background: rgba(59, 130, 246, 0.16);
  border: 1px solid rgba(59, 130, 246, 0.35);
  padding: 2px 8px;
  border-radius: 999px;
}

.kds-env-pill.demo {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.16);
  border-color: rgba(245, 158, 11, 0.45);
}

.kds-sub {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 2px;
}

.stall-select-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #0b111c;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 4px 10px;
}

.select-label {
  font-size: 11px;
  color: #94a3b8;
}

.stall-select {
  background: transparent;
  color: #f8fafc;
  border: none;
  font-size: 13px;
  font-weight: 700;
  outline: none;
  cursor: pointer;
}

.stall-select option {
  background: #131c2b;
  color: #f8fafc;
}

.kds-metrics {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.metric-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  background: #0b111c;
  border: 1px solid #243249;
}

.metric-pill .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.metric-pill.pending .dot {
  background: #f59e0b;
}

.metric-pill.preparing .dot {
  background: #38bdf8;
}

.metric-pill.ready .dot {
  background: #10b981;
}

.m-label {
  font-size: 12px;
  color: #cbd5e1;
}

.m-val {
  font-size: 18px;
  font-weight: 800;
  color: #ffffff;
}

.clock-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 8px;
  background: #1a2639;
  border: 1px solid #334155;
}

.clock-label {
  font-size: 11px;
  color: #94a3b8;
}

.clock-val {
  font-size: 15px;
  font-weight: 700;
  color: #e2e8f0;
}

.kds-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.mode-switch {
  display: inline-flex;
  background: #0b111c;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 2px;
}

.mode-btn {
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 11px;
  border-radius: 6px;
  cursor: pointer;
}

.mode-btn.active {
  background: #2563eb;
  color: #ffffff;
}

.kds-btn,
.kds-link {
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid #334155;
  background: #1a2639;
  color: #e2e8f0;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.kds-btn:hover:not(:disabled),
.kds-link:hover {
  background: #24334b;
  border-color: #475569;
}

.kds-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.kds-btn.accent {
  background: #059669;
  border-color: #10b981;
  color: #ffffff;
}

.kds-btn.accent:hover:not(:disabled) {
  background: #047857;
}

.kds-btn.active {
  border-color: #f59e0b;
  color: #fcd34d;
}

.staff-identity {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px 4px 8px;
  border-radius: 10px;
  background: #0b111c;
  border: 1px solid #334155;
}

.staff-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #f59e0b;
  color: #0b111c;
  font-size: 12px;
  font-weight: 900;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.staff-meta {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.staff-meta strong {
  font-size: 12px;
  color: #f8fafc;
}

.staff-meta span {
  font-size: 10.5px;
  color: #94a3b8;
}

.logout-btn {
  border: 1px solid rgba(239, 68, 68, 0.45);
  background: rgba(239, 68, 68, 0.14);
  color: #fca5a5;
  font-size: 11.5px;
  font-weight: 700;
  padding: 5px 9px;
  border-radius: 7px;
  cursor: pointer;
}

.logout-btn:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.25);
}

.portal-nav {
  display: flex;
  gap: 6px;
}

.kds-main {
  flex: 1;
  padding: 16px 20px 20px;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.kds-logout-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.18);
  border: 1px solid rgba(239, 68, 68, 0.5);
  color: #fca5a5;
  font-size: 13px;
  font-weight: 700;
}

.kds-alert-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 18px;
  cursor: pointer;
}

@media (max-width: 1400px) {
  .kds-topbar {
    padding: 10px 14px;
    gap: 10px;
  }
  .kds-main {
    padding: 12px 14px 16px;
  }
}
</style>
