<script setup lang="ts">
import { ref } from 'vue'
import { isMockEnabled } from '@/api/client'

const soundEnabled = ref(true)
</script>

<template>
  <div class="kds-shell">
    <header class="kds-topbar">
      <div class="kds-brand">
        <span class="kds-badge">KDS</span>
        <div>
          <div class="kds-title">后厨备餐调度大屏 · 档口 #7（川湘小炒档）</div>
          <div class="kds-meta">
            原生网格暗色工作台 · 3 秒串行轮询 · {{ isMockEnabled ? '契约 Mock' : '实时后端' }}
          </div>
        </div>
      </div>

      <div class="kds-actions">
        <button type="button" class="kds-btn" @click="soundEnabled = !soundEnabled">
          提示音：{{ soundEnabled ? '开启' : '静音' }}
        </button>
        <router-link class="kds-link" to="/student">学生端</router-link>
        <router-link class="kds-link" to="/admin">管理端</router-link>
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
  background: #0f172a;
  color: #f8fafc;
  display: flex;
  flex-direction: column;
}

.kds-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 20px;
  background: #1e293b;
  border-bottom: 1px solid #334155;
}

.kds-brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.kds-badge {
  padding: 4px 10px;
  border-radius: 6px;
  background: #f59e0b;
  color: #0f172a;
  font-weight: 700;
  font-size: 14px;
}

.kds-title {
  font-size: 18px;
  font-weight: 700;
}

.kds-meta {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 2px;
}

.kds-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.kds-btn,
.kds-link {
  padding: 8px 14px;
  border-radius: 6px;
  border: 1px solid #475569;
  background: #0f172a;
  color: #e2e8f0;
  font-size: 13px;
  cursor: pointer;
}

.kds-main {
  flex: 1;
  padding: 16px 20px;
}
</style>
