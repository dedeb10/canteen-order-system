<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { kitchenApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { Batch, Board } from '@/types/api'
import {
  BATCH_STATE_LABELS,
  createIdempotencyKey,
  formatTimeHM,
  formatTimeHMS,
  getErrorReasonLabel,
} from '@/utils/format'

const stallId = ref('7')
const board = ref<Board | null>(null)
const lastSyncTime = ref('')
const networkError = ref('')
const actionNotice = ref('')

// 串行 3 秒轮询 + 请求序号，防止并发重叠与切换档口时旧响应覆盖新数据
let pollTimer: number | null = null
let activeAbort: AbortController | null = null
let requestSeq = 0

async function loadBoard() {
  const seq = ++requestSeq
  activeAbort?.abort()
  activeAbort = new AbortController()

  try {
    const snapshot = await kitchenApi.getBoard(stallId.value, activeAbort.signal)
    if (seq !== requestSeq) return
    board.value = snapshot
    lastSyncTime.value = formatTimeHMS(snapshot.serverTime)
    networkError.value = ''
  } catch (err) {
    if (seq !== requestSeq) return
    networkError.value = err instanceof Error ? err.message : '看板刷新失败'
  }
}

function scheduleNextPoll() {
  pollTimer = window.setTimeout(async () => {
    await loadBoard()
    scheduleNextPoll()
  }, 3000)
}

async function handleStartBatch(batch: Batch) {
  actionNotice.value = ''
  try {
    const updated = await kitchenApi.startBatch(
      stallId.value,
      batch.id,
      batch.version,
      createIdempotencyKey(`batch-start-${batch.id}`),
    )
    actionNotice.value = `批次 #${updated.id} 已确认开工（实际开工 ${formatTimeHMS(updated.startedAt)}）`
    await loadBoard()
  } catch (err) {
    if (err instanceof ApiError) {
      actionNotice.value = `拦截 [${err.httpStatus} ${err.reason}]：${getErrorReasonLabel(err.reason)}`
    } else {
      actionNotice.value = '开工请求失败'
    }
  }
}

onMounted(async () => {
  await loadBoard()
  scheduleNextPoll()
})

onBeforeUnmount(() => {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer)
  }
  activeAbort?.abort()
})
</script>

<template>
  <div class="kds-page">
    <div class="kds-status-bar">
      <span>服务端时钟：{{ lastSyncTime || '--:--:--' }}</span>
      <span v-if="networkError" class="kds-error">断线重试中：{{ networkError }}</span>
      <span v-if="actionNotice" class="kds-notice">{{ actionNotice }}</span>
    </div>

    <div v-if="board" class="kds-columns">
      <section class="kds-col">
        <h2 class="kds-col-title col-pending">待备餐（{{ board.counts.pending }}）</h2>
        <article v-for="card in board.pending" :key="card.id" class="kds-card">
          <div class="card-top">
            <span class="slot-time">取餐 {{ formatTimeHM(card.slot.startAt) }}</span>
            <span class="order-no">#{{ card.orderNo.slice(-4) }}</span>
          </div>
          <ul class="item-list">
            <li v-for="it in card.items" :key="it.id">
              {{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}
            </li>
          </ul>
          <div class="card-foot">预计开工 {{ formatTimeHM(card.planStart) }}</div>
        </article>
      </section>

      <section class="kds-col">
        <h2 class="kds-col-title col-preparing">备餐中（{{ board.counts.preparing }}）</h2>
        <article v-for="card in board.preparing" :key="card.id" class="kds-card">
          <div class="card-top">
            <span class="slot-time">取餐 {{ formatTimeHM(card.slot.startAt) }}</span>
            <span v-if="card.delayed" class="tag-warn">已延误</span>
          </div>
          <ul class="item-list">
            <li v-for="it in card.items" :key="it.id">
              {{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}
            </li>
          </ul>
          <div class="card-foot">实际开工 {{ formatTimeHMS(card.startedAt) }}</div>
        </article>
      </section>

      <section class="kds-col">
        <h2 class="kds-col-title col-ready">待取餐（{{ board.counts.ready }}）</h2>
        <article v-for="card in board.ready" :key="card.id" class="kds-card">
          <div class="card-top">
            <span class="slot-time">取餐 {{ formatTimeHM(card.slot.startAt) }}</span>
            <span v-if="card.pickupOverdue" class="tag-danger">取餐超时</span>
          </div>
          <ul class="item-list">
            <li v-for="it in card.items" :key="it.id">
              {{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}
            </li>
          </ul>
          <div class="card-foot">备齐时刻 {{ formatTimeHMS(card.readyAt) }}</div>
        </article>
      </section>
    </div>

    <div v-if="board" class="kds-bottom-grid">
      <section class="kds-panel">
        <h3>菜品汇总（待备餐 / 备餐中）</h3>
        <div v-for="d in board.dishSummary" :key="d.variantId" class="summary-row">
          <span>{{ d.dishName }}（{{ d.specLabel }}）</span>
          <span>待备 {{ d.pendingQty }} 份 · 制作中 {{ d.preparingQty }} 份</span>
        </div>
      </section>

      <section class="kds-panel">
        <h3>工位排程批次（支持验证 409 BATCH_HAS_HELD）</h3>
        <div v-for="b in board.batches" :key="b.id" class="batch-row">
          <div>
            <strong>{{ b.stationName }} · {{ b.dishName }}（{{ b.specLabel }}）</strong>
            <div class="batch-meta">
              计划 {{ formatTimeHM(b.planStart) }}-{{ formatTimeHM(b.planEnd) }} · 已付 {{ b.paidQty }} 份 ·
              待付预留 {{ b.heldQty }} 份 · {{ BATCH_STATE_LABELS[b.state] }}
              <span v-if="b.startedAt">· 实际开工 {{ formatTimeHMS(b.startedAt) }}</span>
            </div>
          </div>
          <button
            type="button"
            class="start-btn"
            :disabled="b.state !== 'PLANNED'"
            @click="handleStartBatch(b)"
          >
            {{ b.state === 'PLANNED' ? '确认开工' : '已开工' }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.kds-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.kds-status-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
  color: #cbd5e1;
}

.kds-error {
  color: #f87171;
  font-weight: 600;
}

.kds-notice {
  color: #fbbf24;
  font-weight: 600;
}

.kds-columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.kds-col {
  background: #1e293b;
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.kds-col-title {
  margin: 0;
  font-size: 16px;
  padding-bottom: 8px;
  border-bottom: 2px solid #334155;
}

.col-pending {
  color: #fbbf24;
}

.col-preparing {
  color: #38bdf8;
}

.col-ready {
  color: #4ade80;
}

.kds-card {
  background: #f8fafc;
  color: #0f172a;
  border-radius: 8px;
  padding: 12px;
}

.card-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.slot-time {
  font-size: 18px;
  font-weight: 700;
}

.order-no {
  font-size: 13px;
  color: #475569;
}

.item-list {
  margin: 0;
  padding-left: 18px;
  font-size: 14px;
}

.card-foot {
  margin-top: 8px;
  font-size: 12px;
  color: #475569;
}

.tag-warn,
.tag-danger {
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 700;
}

.tag-warn {
  background: #fef3c7;
  color: #b45309;
}

.tag-danger {
  background: #fee2e2;
  color: #b91c1c;
}

.kds-bottom-grid {
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 16px;
}

.kds-panel {
  background: #1e293b;
  border-radius: 10px;
  padding: 14px;
}

.kds-panel h3 {
  margin: 0 0 10px;
  font-size: 15px;
}

.summary-row,
.batch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid #334155;
  font-size: 13px;
}

.batch-meta {
  color: #94a3b8;
  font-size: 12px;
  margin-top: 4px;
}

.start-btn {
  padding: 8px 14px;
  border: none;
  border-radius: 6px;
  background: #2563eb;
  color: #ffffff;
  font-weight: 600;
  cursor: pointer;
}

.start-btn:disabled {
  background: #475569;
  cursor: not-allowed;
}
</style>
