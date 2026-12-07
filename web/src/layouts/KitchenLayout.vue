<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { isMockEnabled } from '@/api/client'
import { useKitchenStore } from '@/stores/kitchen'
import { formatTimeHMS } from '@/utils/format'

const kitchen = useKitchenStore()
const isFullscreen = ref(false)

const currentStall = computed(
  () => kitchen.authorizedStalls.find((s) => s.id === kitchen.stallId) ?? kitchen.authorizedStalls[0],
)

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
    // 浏览器沙箱限制时降级仅切换本地标记
    isFullscreen.value = !isFullscreen.value
  }
}

onMounted(() => {
  document.addEventListener('fullscreenchange', syncFullscreenState)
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
            <span class="kds-env-pill">{{ isMockEnabled ? '契约 Mock' : '3s 实时轮询' }}</span>
          </div>
          <div class="kds-sub">{{ currentStall?.pickupLocation }} · 供餐日 {{ kitchen.serviceDate }}</div>
        </div>

        <label class="stall-select-wrap" aria-label="切换授权档口">
          <span class="select-label">当前档口</span>
          <select v-model="kitchen.stallId" class="stall-select">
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

        <button type="button" class="kds-btn accent" @click="kitchen.openPickupModal()">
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

        <div class="portal-nav">
          <router-link class="kds-link" to="/student">学生端</router-link>
          <router-link class="kds-link" to="/admin">管理后台</router-link>
        </div>
      </div>
    </header>

    <main class="kds-main">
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
}

.kds-title {
  margin: 0;
  font-size: 17px;
  font-weight: 800;
  color: #f8fafc;
}

.kds-env-pill {
  font-size: 11px;
  font-weight: 600;
  color: #93c5fd;
  background: rgba(59, 130, 246, 0.16);
  border: 1px solid rgba(59, 130, 246, 0.35);
  padding: 2px 8px;
  border-radius: 999px;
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

.kds-btn:hover,
.kds-link:hover {
  background: #24334b;
  border-color: #475569;
}

.kds-btn.accent {
  background: #059669;
  border-color: #10b981;
  color: #ffffff;
}

.kds-btn.accent:hover {
  background: #047857;
}

.kds-btn.active {
  border-color: #f59e0b;
  color: #fcd34d;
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
