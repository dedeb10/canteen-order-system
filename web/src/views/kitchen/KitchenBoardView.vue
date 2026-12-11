<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isFutureMockEnabled, kitchenApi } from '@/api/client'
import { ApiError } from '@/api/http'
import { useKitchenStore } from '@/stores/kitchen'
import { useSessionStore } from '@/stores/session'
import type { Batch, Board, KitchenCard, PickupMatch } from '@/types/api'
import {
  BATCH_STATE_LABELS,
  createIdempotencyKey,
  diffMinutes,
  formatTimeHM,
  formatTimeHMS,
  getErrorReasonLabel,
  ORDER_STATE_LABELS,
} from '@/utils/format'

const kitchen = useKitchenStore()
const session = useSessionStore()

const board = ref<Board | null>(null)
const showDemoOrders = ref(true)
const actionNotice = ref<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null)
const busyKey = ref('')

// 手输取餐码核销状态
const pickupCodeInput = ref('')
const lookupResult = ref<PickupMatch | null>(null)
const pickupError = ref('')
const pickupBusy = ref(false)

// M0 Mock 演示便捷参考码（不侵入 OpenAPI KitchenCard 结构）
const MOCK_DEMO_CODES: Record<string, string> = {
  '9001': '482916',
  '9006': '731045',
}

// 串行 3 秒轮询 + 请求序号，防止并发重叠与切换档口时旧响应覆盖新数据
let pollTimer: number | null = null
let activeAbort: AbortController | null = null
let requestSeq = 0

const activeBatches = computed(() => board.value?.batches ?? [])

const displayedBoard = computed<Board | null>(() => {
  if (!board.value) return null
  if (isFutureMockEnabled && !showDemoOrders.value) {
    return {
      ...board.value,
      counts: { pending: 0, preparing: 0, ready: 0 },
      pending: [],
      preparing: [],
      ready: [],
      batches: [],
      dishSummary: [],
    }
  }
  return board.value
})

function findStartableBatchForCard(card: KitchenCard): Batch | undefined {
  if (!board.value) return undefined
  const related = board.value.batches.filter(
    (b) => b.state === 'PLANNED' && b.paidOrderIds.includes(card.id),
  )
  // 优先启动无待支付预留的批次；若全部含预留，则交由接口返回真实 409 BATCH_HAS_HELD
  return related.find((b) => b.heldQty === 0) ?? related[0]
}

function getCardRelatedBatches(card: KitchenCard): Batch[] {
  if (!board.value) return []
  return board.value.batches.filter((b) => b.paidOrderIds.includes(card.id))
}

function setNotice(type: 'ok' | 'warn' | 'err', text: string) {
  actionNotice.value = { type, text }
}

async function loadBoard() {
  if (!kitchen.stallId) {
    board.value = null
    kitchen.counts = { pending: 0, preparing: 0, ready: 0 }
    return
  }
  const seq = ++requestSeq
  activeAbort?.abort()
  activeAbort = new AbortController()

  try {
    const snapshot = await kitchenApi.getBoard(
      kitchen.stallId,
      kitchen.serviceDate,
      activeAbort.signal,
    )
    if (seq !== requestSeq) return
    board.value = snapshot
    kitchen.counts =
      isFutureMockEnabled && !showDemoOrders.value
        ? { pending: 0, preparing: 0, ready: 0 }
        : { ...snapshot.counts }
    kitchen.serverTime = snapshot.serverTime
    kitchen.networkError = ''
  } catch (err) {
    if (seq !== requestSeq) return
    kitchen.networkError = err instanceof Error ? err.message : '看板刷新失败'
  }
}

function toggleDemoMode() {
  showDemoOrders.value = !showDemoOrders.value
  if (board.value) {
    kitchen.counts = showDemoOrders.value
      ? { ...board.value.counts }
      : { pending: 0, preparing: 0, ready: 0 }
  }
}

function scheduleNextPoll() {
  if (isFutureMockEnabled) return
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer)
  }
  pollTimer = window.setTimeout(async () => {
    await loadBoard()
    scheduleNextPoll()
  }, 3000)
}

async function handleStartBatch(batch: Batch) {
  busyKey.value = `batch-${batch.id}`
  try {
    const updated = await kitchenApi.startBatch(
      kitchen.stallId,
      batch.id,
      batch.version,
      createIdempotencyKey(`batch-start-${batch.id}`),
    )
    setNotice(
      'ok',
      `批次 #${updated.id}（${updated.stationName} · ${updated.dishName}）已确认开工，实际开工 ${formatTimeHMS(updated.startedAt)}`,
    )
    await loadBoard()
  } catch (err) {
    if (err instanceof ApiError) {
      setNotice(
        'warn',
        `开工拦截 [${err.httpStatus} ${err.reason}]：${getErrorReasonLabel(err.reason)}（${err.message}）`,
      )
    } else {
      setNotice('err', '开工请求失败')
    }
  } finally {
    busyKey.value = ''
  }
}

async function handleStartCard(card: KitchenCard) {
  const targetBatch = findStartableBatchForCard(card)
  if (!targetBatch) {
    setNotice('warn', `订单 #${card.orderNo.slice(-4)} 暂无可开工的已排程批次`)
    return
  }
  await handleStartBatch(targetBatch)
}

async function handleMarkReady(card: KitchenCard) {
  busyKey.value = `ready-${card.id}`
  try {
    await kitchenApi.markReady(
      kitchen.stallId,
      card.id,
      card.version,
      createIdempotencyKey(`order-ready-${card.id}`),
    )
    setNotice('ok', `订单 #${card.orderNo.slice(-4)} 已完成整单配餐，转入待取餐列`)
    await loadBoard()
  } catch (err) {
    if (err instanceof ApiError) {
      setNotice(
        'warn',
        `操作拦截 [${err.httpStatus} ${err.reason}]：${err.message}`,
      )
    } else {
      setNotice('err', '标记备好失败')
    }
  } finally {
    busyKey.value = ''
  }
}

function openVerifyForCard(card: KitchenCard) {
  lookupResult.value = null
  pickupError.value = ''
  pickupCodeInput.value = isFutureMockEnabled ? MOCK_DEMO_CODES[card.id] ?? card.orderNo.slice(-4) : ''
  kitchen.openPickupModal(card.orderNo)
}

function appendDigit(digit: string) {
  if (pickupCodeInput.value.length >= 16) return
  pickupCodeInput.value += digit
}

function backspaceDigit() {
  pickupCodeInput.value = pickupCodeInput.value.slice(0, -1)
}

async function handleLookupPickup() {
  const code = pickupCodeInput.value.trim()
  if (code.length < 4) {
    pickupError.value = '请输入 4-16 位取餐码（或演示尾号）'
    return
  }
  pickupBusy.value = true
  pickupError.value = ''
  try {
    lookupResult.value = await kitchenApi.lookupPickup(kitchen.stallId, code)
  } catch (err) {
    lookupResult.value = null
    pickupError.value = err instanceof Error ? err.message : '查码失败'
  } finally {
    pickupBusy.value = false
  }
}

async function handleConfirmPickup() {
  if (!lookupResult.value) return
  pickupBusy.value = true
  pickupError.value = ''
  try {
    const res = await kitchenApi.confirmPickup(
      kitchen.stallId,
      {
        orderId: lookupResult.value.orderId,
        code: pickupCodeInput.value.trim(),
        version: lookupResult.value.version,
      },
      createIdempotencyKey(`pickup-${lookupResult.value.orderId}`),
    )
    setNotice('ok', `订单 ${res.orderNo} 已核销交付，状态更新为「已领取」`)
    kitchen.showPickupModal = false
    lookupResult.value = null
    pickupCodeInput.value = ''
    await loadBoard()
  } catch (err) {
    pickupError.value = err instanceof Error ? err.message : '确认取餐失败'
  } finally {
    pickupBusy.value = false
  }
}

watch(
  () => kitchen.stallId,
  async () => {
    actionNotice.value = null
    await loadBoard()
  },
)

onMounted(async () => {
  await session.ensureInitialized()
  if (kitchen.authorizedStalls.length === 0 && session.account) {
    await kitchen.syncAuthorizedStalls(session.account)
  }
  if (kitchen.stallId) {
    await loadBoard()
    scheduleNextPoll()
  }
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
    <!-- M1 阶段诚实标识：认证与档口隔离已生效，实单履约将于 M4 接入 -->
    <div v-if="isFutureMockEnabled" class="m1-demo-banner" role="note">
      <div class="demo-banner-copy">
        <span class="demo-tag">M1 演示数据</span>
        <span>
          当前员工身份认证与授权档口隔离已生效；下方看板展示的为 M4 后厨履约演示样例（非真实后端订单）。
        </span>
      </div>
      <div class="demo-banner-actions">
        <button type="button" class="demo-toggle-btn" @click="toggleDemoMode">
          {{ showDemoOrders ? '切换空态预览' : '显示 M4 演示样例' }}
        </button>
        <button type="button" class="demo-toggle-btn" :disabled="!kitchen.stallId" @click="loadBoard">
          刷新演示态
        </button>
      </div>
    </div>

    <!-- 无授权档口空态 -->
    <section v-if="kitchen.loadingStalls" class="kds-empty-panel">
      正在校验当前员工的授权档口权限...
    </section>
    <section v-else-if="kitchen.authorizedStalls.length === 0" class="kds-empty-panel">
      <h2>当前账号暂无已绑定的授权档口</h2>
      <p>
        请使用具备档口权限的 <code>STAFF</code> 或 <code>ADMIN</code> 账号登录，或联系管理员在「档口管理 / 账号权限」中关联档口。
      </p>
    </section>

    <template v-else>
    <!-- 状态反馈与异常通知栏 -->
    <div v-if="kitchen.networkError || actionNotice" class="kds-alert-strip">
      <div v-if="kitchen.networkError" class="alert-pill err">
        断线重试中（上次同步 {{ formatTimeHMS(kitchen.serverTime) }}）：{{ kitchen.networkError }}
      </div>
      <div v-if="actionNotice" class="alert-pill" :class="actionNotice.type">
        <span>{{ actionNotice.text }}</span>
        <button type="button" class="alert-close" @click="actionNotice = null">×</button>
      </div>
    </div>

    <!-- 主视图：三列高对比度 Kanban 看板 -->
    <template v-if="displayedBoard && kitchen.viewMode === 'kanban'">
      <div class="kds-kanban-grid">
        <!-- 第 1 列：待备餐 Received -->
        <section class="kds-column col-received">
          <header class="col-header">
            <div class="col-title-wrap">
              <span class="col-indicator amber" />
              <div>
                <h2 class="col-title">待备餐</h2>
                <span class="col-en">RECEIVED · 待开工</span>
              </div>
            </div>
            <span class="col-count amber tabular-nums">{{ displayedBoard.counts.pending }}</span>
          </header>

          <div class="col-body">
            <div v-if="displayedBoard.pending.length === 0" class="col-empty">
              {{ showDemoOrders ? '暂无待备餐订单' : 'M1 阶段暂未接入真实订单（M4 接入实单履约）' }}
            </div>

            <article v-for="card in displayedBoard.pending" :key="card.id" class="ticket-card ticket-pending">
              <div class="ticket-head">
                <div class="pickup-time-group tabular-nums">
                  <span class="pickup-tag">预约取餐</span>
                  <strong class="pickup-clock">
                    {{ formatTimeHM(card.slot.startAt) }} - {{ formatTimeHM(card.slot.endAt) }}
                  </strong>
                </div>
                <div class="ticket-meta-right">
                  <span class="order-tail tabular-nums">#{{ card.orderNo.slice(-4) }}</span>
                  <span class="wait-pill tabular-nums">
                    已等 {{ diffMinutes(card.paidAt, displayedBoard.serverTime) }}m
                  </span>
                </div>
              </div>

              <div class="ticket-sub-bar tabular-nums">
                <span>单号 {{ card.orderNo }}</span>
                <span>计划开工 {{ formatTimeHM(card.planStart) }}</span>
              </div>

              <ul class="ticket-items">
                <li v-for="it in card.items" :key="it.id" class="ticket-item-row">
                  <div class="item-text">
                    <span class="item-name">{{ it.name }}</span>
                    <span class="item-spec">{{ it.specLabel }}</span>
                  </div>
                  <span class="item-qty amber tabular-nums">×{{ it.quantity }}</span>
                </li>
              </ul>

              <div v-if="getCardRelatedBatches(card).length > 0" class="ticket-batches">
                <span
                  v-for="b in getCardRelatedBatches(card)"
                  :key="b.id"
                  class="batch-chip"
                  :class="{ held: b.heldQty > 0 }"
                >
                  {{ b.stationName }} · {{ b.heldQty > 0 ? `含待付预留 ${b.heldQty}` : `已付 ${b.paidQty} 份` }}
                </span>
              </div>

              <button
                type="button"
                class="ticket-action btn-amber"
                :disabled="busyKey.startsWith('batch-')"
                @click="handleStartCard(card)"
              >
                开始备餐
              </button>
            </article>
          </div>
        </section>

        <!-- 第 2 列：备餐中 Preparing -->
        <section class="kds-column col-preparing">
          <header class="col-header">
            <div class="col-title-wrap">
              <span class="col-indicator sky" />
              <div>
                <h2 class="col-title">备餐中</h2>
                <span class="col-en">PREPARING · 制作配齐</span>
              </div>
            </div>
            <span class="col-count sky tabular-nums">{{ displayedBoard.counts.preparing }}</span>
          </header>

          <div class="col-body">
            <div v-if="displayedBoard.preparing.length === 0" class="col-empty">
              暂无制作中订单
            </div>

            <article
              v-for="card in displayedBoard.preparing"
              :key="card.id"
              class="ticket-card ticket-preparing"
              :class="{ 'is-delayed': card.delayed }"
            >
              <div class="ticket-head">
                <div class="pickup-time-group tabular-nums">
                  <span class="pickup-tag sky">预约取餐</span>
                  <strong class="pickup-clock">
                    {{ formatTimeHM(card.slot.startAt) }} - {{ formatTimeHM(card.slot.endAt) }}
                  </strong>
                </div>
                <div class="ticket-meta-right">
                  <span class="order-tail tabular-nums">#{{ card.orderNo.slice(-4) }}</span>
                  <span v-if="card.delayed" class="status-flag warn">已延误</span>
                  <span v-else class="wait-pill sky tabular-nums">
                    制作 {{ diffMinutes(card.startedAt, displayedBoard.serverTime) }}m
                  </span>
                </div>
              </div>

              <div class="ticket-sub-bar tabular-nums">
                <span>单号 {{ card.orderNo }}</span>
                <span>开工 {{ formatTimeHMS(card.startedAt) }}</span>
              </div>

              <ul class="ticket-items">
                <li v-for="it in card.items" :key="it.id" class="ticket-item-row">
                  <div class="item-text">
                    <span class="item-name">{{ it.name }}</span>
                    <span class="item-spec">{{ it.specLabel }}</span>
                  </div>
                  <span class="item-qty sky tabular-nums">×{{ it.quantity }}</span>
                </li>
              </ul>

              <button
                type="button"
                class="ticket-action btn-sky"
                :disabled="busyKey === `ready-${card.id}`"
                @click="handleMarkReady(card)"
              >
                完成备餐
              </button>
            </article>
          </div>
        </section>

        <!-- 第 3 列：待取餐 Ready -->
        <section class="kds-column col-ready">
          <header class="col-header">
            <div class="col-title-wrap">
              <span class="col-indicator emerald" />
              <div>
                <h2 class="col-title">待取餐</h2>
                <span class="col-en">READY · 亮码核销</span>
              </div>
            </div>
            <span class="col-count emerald tabular-nums">{{ displayedBoard.counts.ready }}</span>
          </header>

          <div class="col-body">
            <div v-if="displayedBoard.ready.length === 0" class="col-empty">
              暂无待取餐订单
            </div>

            <article
              v-for="card in displayedBoard.ready"
              :key="card.id"
              class="ticket-card ticket-ready"
              :class="{ 'is-overdue': card.pickupOverdue }"
            >
              <div class="ticket-head">
                <div class="pickup-time-group tabular-nums">
                  <span class="pickup-tag emerald">预约取餐</span>
                  <strong class="pickup-clock">
                    {{ formatTimeHM(card.slot.startAt) }} - {{ formatTimeHM(card.slot.endAt) }}
                  </strong>
                </div>
                <div class="ticket-meta-right">
                  <span v-if="card.pickupOverdue" class="status-flag danger">取餐超时</span>
                  <span v-else class="wait-pill emerald">待领取</span>
                </div>
              </div>

              <div class="pickup-code-bar tabular-nums">
                <div class="pickup-ref">
                  <span class="ref-label">取餐尾号</span>
                  <strong class="ref-code">#{{ card.orderNo.slice(-4) }}</strong>
                </div>
                <span class="ready-time">备齐 {{ formatTimeHMS(card.readyAt) }}</span>
              </div>

              <ul class="ticket-items">
                <li v-for="it in card.items" :key="it.id" class="ticket-item-row">
                  <div class="item-text">
                    <span class="item-name">{{ it.name }}</span>
                    <span class="item-spec">{{ it.specLabel }}</span>
                  </div>
                  <span class="item-qty emerald tabular-nums">×{{ it.quantity }}</span>
                </li>
              </ul>

              <button
                type="button"
                class="ticket-action btn-emerald"
                @click="openVerifyForCard(card)"
              >
                确认取餐（核销）
              </button>
            </article>
          </div>
        </section>
      </div>

      <!-- 底部紧凑战术汇总栏（菜品汇总 + 快捷工位批次预览） -->
      <div class="kds-dock-grid">
        <section class="dock-panel">
          <div class="dock-head">
            <h3>菜品汇总（待备 / 备餐中）</h3>
            <span class="dock-sub">按预约时段与制作规格聚合</span>
          </div>
          <div class="summary-chips">
            <div
              v-for="d in displayedBoard.dishSummary"
              :key="`${d.slotId}-${d.variantId}`"
              class="summary-chip tabular-nums"
            >
              <span class="s-name">{{ d.name }} · {{ d.specLabel }}</span>
              <span class="s-nums">
                <em class="num-amber">待 {{ d.pendingQty }}</em>
                <em class="num-sky">做 {{ d.preparingQty }}</em>
              </span>
            </div>
            <span v-if="displayedBoard.dishSummary.length === 0" class="dock-empty">当前无未完成菜品</span>
          </div>
        </section>

        <section class="dock-panel">
          <div class="dock-head">
            <h3>工位排程批次（合批与待支付预留拦截）</h3>
            <button type="button" class="dock-more-btn" @click="kitchen.viewMode = 'schedule'">
              展开全部批次 →
            </button>
          </div>
          <div class="batch-strip">
            <div v-for="b in displayedBoard.batches.slice(0, 3)" :key="b.id" class="mini-batch-card">
              <div class="mb-info">
                <div class="mb-title">
                  {{ b.stationName }} · {{ b.dishName }}（{{ b.specLabel }}）
                </div>
                <div class="mb-meta tabular-nums">
                  计划 {{ formatTimeHM(b.planStart) }}-{{ formatTimeHM(b.planEnd) }} · 已付 {{ b.paidQty }} 份
                  <span v-if="b.heldQty > 0" class="held-text">· 待付预留 {{ b.heldQty }} 份</span>
                  · {{ BATCH_STATE_LABELS[b.state] }}
                </div>
              </div>
              <button
                type="button"
                class="mb-start-btn"
                :class="{ 'is-held': b.heldQty > 0 }"
                :disabled="b.state !== 'PLANNED' || busyKey === `batch-${b.id}`"
                @click="handleStartBatch(b)"
              >
                {{ b.state === 'PLANNED' ? '确认开工' : BATCH_STATE_LABELS[b.state] }}
              </button>
            </div>
          </div>
        </section>
      </div>
    </template>

    <!-- 副视图：工位排程批次与菜品汇总全览 -->
    <template v-else-if="displayedBoard && kitchen.viewMode === 'schedule'">
      <div class="schedule-grid">
        <section class="schedule-panel">
          <div class="dock-head">
            <h3>当日菜品待制作汇总</h3>
            <span class="dock-sub">按时段 + 制作规格统计</span>
          </div>
          <div class="schedule-list">
            <div
              v-for="d in displayedBoard.dishSummary"
              :key="`${d.slotId}-${d.variantId}`"
              class="schedule-row tabular-nums"
            >
              <div>
                <div class="sr-title">{{ d.name }}（{{ d.specLabel }}）</div>
                <div class="sr-sub">预约时段 ID #{{ d.slotId }} · 规格 ID #{{ d.variantId }}</div>
              </div>
              <div class="sr-counts">
                <span class="badge-amber">待备 {{ d.pendingQty }} 份</span>
                <span class="badge-sky">制作中 {{ d.preparingQty }} 份</span>
              </div>
            </div>
            <div v-if="displayedBoard.dishSummary.length === 0" class="col-empty">暂无待制作菜品汇总</div>
          </div>
        </section>

        <section class="schedule-panel">
          <div class="dock-head">
            <h3>多工位倒排批次列表</h3>
            <span class="dock-sub">含待支付预留（heldQty &gt; 0）批次开工将被 409 BATCH_HAS_HELD 拦截</span>
          </div>
          <div class="schedule-list">
            <div v-for="b in displayedBoard.batches" :key="b.id" class="batch-full-card">
              <div class="bf-left">
                <div class="bf-top">
                  <span class="station-tag">{{ b.stationName }}</span>
                  <strong class="bf-dish">{{ b.dishName }}（{{ b.specLabel }}）</strong>
                  <span v-if="b.delayed" class="status-flag warn">批次延误</span>
                  <span v-if="b.heldQty > 0" class="status-flag danger">含待支付预留</span>
                </div>
                <div class="bf-meta tabular-nums">
                  批次 #{{ b.id }} · 计划 {{ formatTimeHM(b.planStart) }} - {{ formatTimeHM(b.planEnd) }} ·
                  已付 {{ b.paidQty }} 份 · 预留 {{ b.heldQty }} 份 · 关联订单 {{ b.paidOrderIds.join(', ') }}
                  <span v-if="b.startedAt">· 实际开工 {{ formatTimeHMS(b.startedAt) }}</span>
                </div>
              </div>
              <button
                type="button"
                class="mb-start-btn large"
                :class="{ 'is-held': b.heldQty > 0 }"
                :disabled="b.state !== 'PLANNED' || busyKey === `batch-${b.id}`"
                @click="handleStartBatch(b)"
              >
                {{ b.state === 'PLANNED' ? '确认开工' : BATCH_STATE_LABELS[b.state] }}
              </button>
            </div>
          </div>
        </section>
      </div>
    </template>

    <!-- 触控手输短码查码核销弹层 -->
    <div v-if="kitchen.showPickupModal" class="modal-backdrop" @click.self="kitchen.showPickupModal = false">
      <div class="verify-modal" role="dialog" aria-label="取餐码核销">
        <header class="vm-head">
          <div>
            <h3>窗口查码与交付核销</h3>
            <p>输入学生出示的 6 位取餐码核对菜品，实物交付后再确认领取</p>
          </div>
          <button type="button" class="vm-close" @click="kitchen.showPickupModal = false">×</button>
        </header>

        <div class="vm-input-row">
          <input
            v-model="pickupCodeInput"
            type="text"
            class="vm-input tabular-nums"
            placeholder="输入 6 位取餐码（如 482916）"
            maxlength="16"
            @keyup.enter="handleLookupPickup"
          />
          <button
            type="button"
            class="vm-lookup-btn"
            :disabled="pickupBusy"
            @click="handleLookupPickup"
          >
            查询订单
          </button>
        </div>

        <div v-if="isFutureMockEnabled" class="mock-code-hints">
          <span>M4 演示可用取餐码：</span>
          <button type="button" class="hint-chip" @click="pickupCodeInput = '482916'">482916 (#0001)</button>
          <button type="button" class="hint-chip" @click="pickupCodeInput = '731045'">731045 (#0006)</button>
        </div>

        <div class="keypad-grid" aria-label="触控数字键盘">
          <button v-for="d in ['1', '2', '3', '4', '5', '6', '7', '8', '9']" :key="d" type="button" class="key-btn" @click="appendDigit(d)">
            {{ d }}
          </button>
          <button type="button" class="key-btn muted" @click="pickupCodeInput = ''">清空</button>
          <button type="button" class="key-btn" @click="appendDigit('0')">0</button>
          <button type="button" class="key-btn muted" @click="backspaceDigit">退格</button>
        </div>

        <div v-if="pickupError" class="vm-error">{{ pickupError }}</div>

        <div v-if="lookupResult" class="vm-match-card">
          <div class="vm-match-head">
            <strong>订单 {{ lookupResult.orderNo }}</strong>
            <span class="vm-state-tag">{{ ORDER_STATE_LABELS[lookupResult.state] }}</span>
          </div>
          <ul class="vm-match-items">
            <li v-for="it in lookupResult.items" :key="it.id">
              <span>{{ it.name }}（{{ it.specLabel }}）</span>
              <strong class="tabular-nums">× {{ it.quantity }}</strong>
            </li>
          </ul>
          <button
            type="button"
            class="vm-confirm-btn"
            :disabled="pickupBusy || lookupResult.state !== 'READY'"
            @click="handleConfirmPickup"
          >
            {{ lookupResult.state === 'READY' ? '核对无误 · 确认已交付取餐' : '当前状态不可核销' }}
          </button>
        </div>
      </div>
    </div>
    </template>
  </div>
</template>

<style scoped>
.kds-page {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
}

.m1-demo-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.42);
  color: #fde68a;
  font-size: 12.5px;
  font-weight: 600;
}

.demo-banner-copy {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.demo-tag {
  background: #f59e0b;
  color: #0b111c;
  font-size: 11px;
  font-weight: 900;
  padding: 2px 8px;
  border-radius: 999px;
}

.demo-banner-actions {
  display: flex;
  gap: 8px;
}

.demo-toggle-btn {
  border: 1px solid rgba(251, 191, 36, 0.5);
  background: rgba(11, 17, 28, 0.55);
  color: #fef3c7;
  font-size: 12px;
  font-weight: 700;
  padding: 5px 10px;
  border-radius: 7px;
  cursor: pointer;
}

.demo-toggle-btn:hover:not(:disabled) {
  background: rgba(245, 158, 11, 0.25);
}

.kds-empty-panel {
  flex: 1;
  min-height: 360px;
  background: #131c2b;
  border: 1px dashed #334155;
  border-radius: 14px;
  padding: 40px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 10px;
  color: #cbd5e1;
}

.kds-empty-panel h2 {
  margin: 0;
  font-size: 20px;
  color: #f8fafc;
}

.kds-empty-panel p {
  margin: 0;
  font-size: 14px;
  color: #94a3b8;
  max-width: 560px;
  line-height: 1.6;
}

.kds-empty-panel code {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.16);
  padding: 1px 6px;
  border-radius: 5px;
}

.kds-alert-strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.alert-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 700;
}

.alert-pill.ok {
  background: rgba(16, 185, 129, 0.16);
  border: 1px solid rgba(16, 185, 129, 0.45);
  color: #6ee7b7;
}

.alert-pill.warn {
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.5);
  color: #fcd34d;
}

.alert-pill.err {
  background: rgba(239, 68, 68, 0.18);
  border: 1px solid rgba(239, 68, 68, 0.5);
  color: #fca5a5;
}

.alert-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 18px;
  cursor: pointer;
}

.kds-kanban-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  flex: 1;
  min-height: 430px;
}

.kds-column {
  background: #131c2b;
  border: 1px solid #223047;
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.col-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
  background: #182336;
  border-bottom: 1px solid #26354d;
}

.col-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.col-indicator {
  width: 6px;
  height: 30px;
  border-radius: 999px;
}

.col-indicator.amber {
  background: #f59e0b;
}

.col-indicator.sky {
  background: #0ea5e9;
}

.col-indicator.emerald {
  background: #10b981;
}

.col-title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  color: #f8fafc;
  line-height: 1.2;
}

.col-en {
  font-size: 11px;
  color: #94a3b8;
  letter-spacing: 0.5px;
}

.col-count {
  min-width: 34px;
  height: 34px;
  padding: 0 10px;
  border-radius: 10px;
  font-size: 19px;
  font-weight: 900;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.col-count.amber {
  background: rgba(245, 158, 11, 0.2);
  color: #fbbf24;
}

.col-count.sky {
  background: rgba(14, 165, 233, 0.2);
  color: #38bdf8;
}

.col-count.emerald {
  background: rgba(16, 185, 129, 0.2);
  color: #34d399;
}

.col-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.col-empty {
  padding: 40px 16px;
  text-align: center;
  color: #64748b;
  font-size: 14px;
  border: 1px dashed #26354d;
  border-radius: 10px;
}

/* 浅色高对比度工单卡片（遵循 tech_spec.md 后厨触屏参考图） */
.ticket-card {
  background: #ffffff;
  color: #0f172a;
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-top: 5px solid #94a3b8;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.26);
}

.ticket-pending {
  border-top-color: #f59e0b;
}

.ticket-preparing {
  border-top-color: #0ea5e9;
}

.ticket-ready {
  border-top-color: #10b981;
}

.ticket-card.is-delayed {
  border-top-color: #d97706;
  box-shadow: 0 0 0 2px #f59e0b, 0 8px 18px rgba(0, 0, 0, 0.3);
}

.ticket-card.is-overdue {
  border-top-color: #ef4444;
  box-shadow: 0 0 0 2px #ef4444, 0 8px 18px rgba(0, 0, 0, 0.3);
}

.ticket-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.pickup-time-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pickup-tag {
  display: inline-block;
  width: fit-content;
  font-size: 10px;
  font-weight: 800;
  padding: 2px 6px;
  border-radius: 4px;
  background: #fef3c7;
  color: #b45309;
}

.pickup-tag.sky {
  background: #e0f2fe;
  color: #0369a1;
}

.pickup-tag.emerald {
  background: #dcfce7;
  color: #15803d;
}

.pickup-clock {
  font-size: 21px;
  font-weight: 900;
  color: #0f172a;
  line-height: 1.15;
}

.ticket-meta-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.order-tail {
  font-size: 16px;
  font-weight: 800;
  color: #334155;
}

.wait-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #475569;
}

.wait-pill.sky {
  background: #e0f2fe;
  color: #0369a1;
}

.wait-pill.emerald {
  background: #dcfce7;
  color: #15803d;
}

.status-flag {
  font-size: 11px;
  font-weight: 800;
  padding: 3px 8px;
  border-radius: 5px;
}

.status-flag.warn {
  background: #fef3c7;
  color: #b45309;
  border: 1px solid #f59e0b;
}

.status-flag.danger {
  background: #fee2e2;
  color: #b91c1c;
  border: 1px solid #ef4444;
}

.ticket-sub-bar {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #64748b;
  padding-bottom: 8px;
  border-bottom: 1px solid #e2e8f0;
}

.pickup-code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  border-radius: 8px;
  padding: 8px 12px;
}

.pickup-ref {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.ref-label {
  font-size: 11px;
  color: #065f46;
  font-weight: 700;
}

.ref-code {
  font-size: 20px;
  font-weight: 900;
  color: #047857;
}

.ready-time {
  font-size: 12px;
  font-weight: 600;
  color: #065f46;
}

.ticket-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ticket-item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.item-text {
  display: flex;
  flex-direction: column;
}

.item-name {
  font-size: 16px;
  font-weight: 800;
  color: #0f172a;
}

.item-spec {
  font-size: 12px;
  color: #64748b;
}

.item-qty {
  font-size: 17px;
  font-weight: 900;
  padding: 3px 10px;
  border-radius: 8px;
  flex-shrink: 0;
}

.item-qty.amber {
  background: #fef3c7;
  color: #92400e;
}

.item-qty.sky {
  background: #e0f2fe;
  color: #075985;
}

.item-qty.emerald {
  background: #dcfce7;
  color: #166534;
}

.ticket-batches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.batch-chip {
  font-size: 11px;
  font-weight: 600;
  background: #f1f5f9;
  color: #475569;
  padding: 3px 8px;
  border-radius: 6px;
}

.batch-chip.held {
  background: #fee2e2;
  color: #b91c1c;
}

.ticket-action {
  width: 100%;
  height: 44px;
  border: none;
  border-radius: 9px;
  font-size: 15px;
  font-weight: 800;
  color: #ffffff;
  cursor: pointer;
  margin-top: 2px;
  transition: filter 0.15s ease;
}

.ticket-action:hover:not(:disabled) {
  filter: brightness(1.06);
}

.ticket-action:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-amber {
  background: #d97706;
}

.btn-sky {
  background: #0284c7;
}

.btn-emerald {
  background: #059669;
}

/* 底部紧凑战术汇总栏 */
.kds-dock-grid {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 16px;
}

.dock-panel {
  background: #131c2b;
  border: 1px solid #223047;
  border-radius: 12px;
  padding: 12px 14px;
}

.dock-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.dock-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 800;
  color: #f8fafc;
}

.dock-sub {
  font-size: 11px;
  color: #94a3b8;
}

.dock-more-btn {
  border: none;
  background: transparent;
  color: #60a5fa;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.summary-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.summary-chip {
  background: #0b111c;
  border: 1px solid #26354d;
  border-radius: 8px;
  padding: 7px 11px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.s-name {
  font-weight: 700;
  color: #e2e8f0;
}

.s-nums {
  display: inline-flex;
  gap: 8px;
  font-style: normal;
  font-weight: 800;
}

.num-amber {
  font-style: normal;
  color: #fbbf24;
}

.num-sky {
  font-style: normal;
  color: #38bdf8;
}

.dock-empty {
  color: #64748b;
  font-size: 13px;
}

.batch-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.mini-batch-card {
  background: #0b111c;
  border: 1px solid #26354d;
  border-radius: 9px;
  padding: 9px 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mb-info {
  min-width: 0;
}

.mb-title {
  font-size: 12px;
  font-weight: 700;
  color: #f1f5f9;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mb-meta {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 3px;
}

.held-text {
  color: #f87171;
  font-weight: 700;
}

.mb-start-btn {
  flex-shrink: 0;
  border: none;
  border-radius: 7px;
  background: #2563eb;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  padding: 7px 10px;
  cursor: pointer;
}

.mb-start-btn.is-held {
  background: #b91c1c;
}

.mb-start-btn.large {
  padding: 10px 18px;
  font-size: 13px;
}

.mb-start-btn:disabled {
  background: #334155;
  color: #94a3b8;
  cursor: not-allowed;
}

/* 排程全览视图 */
.schedule-grid {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 16px;
  flex: 1;
}

.schedule-panel {
  background: #131c2b;
  border: 1px solid #223047;
  border-radius: 14px;
  padding: 16px;
  display: flex;
  flex-direction: column;
}

.schedule-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 6px;
}

.schedule-row,
.batch-full-card {
  background: #0b111c;
  border: 1px solid #26354d;
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.sr-title {
  font-size: 15px;
  font-weight: 700;
  color: #f8fafc;
}

.sr-sub {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 3px;
}

.sr-counts {
  display: flex;
  gap: 8px;
}

.badge-amber,
.badge-sky {
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 6px;
}

.badge-amber {
  background: rgba(245, 158, 11, 0.2);
  color: #fbbf24;
}

.badge-sky {
  background: rgba(14, 165, 233, 0.2);
  color: #38bdf8;
}

.bf-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.station-tag {
  background: #1e3a5f;
  color: #93c5fd;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
}

.bf-dish {
  font-size: 15px;
  color: #f8fafc;
}

.bf-meta {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 6px;
}

/* 查码核销弹层 */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(5, 10, 20, 0.72);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 60;
  padding: 16px;
}

.verify-modal {
  width: 100%;
  max-width: 440px;
  background: #131c2b;
  border: 1px solid #334155;
  border-radius: 16px;
  padding: 20px;
  color: #f8fafc;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.vm-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.vm-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 800;
}

.vm-head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: #94a3b8;
}

.vm-close {
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}

.vm-input-row {
  display: flex;
  gap: 8px;
}

.vm-input {
  flex: 1;
  height: 46px;
  border-radius: 10px;
  border: 1.5px solid #334155;
  background: #0b111c;
  color: #ffffff;
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 2px;
  padding: 0 14px;
  outline: none;
}

.vm-input:focus {
  border-color: #10b981;
}

.vm-lookup-btn {
  padding: 0 18px;
  border: none;
  border-radius: 10px;
  background: #2563eb;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.mock-code-hints {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: #94a3b8;
}

.hint-chip {
  border: 1px solid #334155;
  background: #1a2639;
  color: #93c5fd;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.keypad-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.key-btn {
  height: 46px;
  border-radius: 10px;
  border: 1px solid #2a3952;
  background: #1a2639;
  color: #f8fafc;
  font-size: 18px;
  font-weight: 800;
  cursor: pointer;
}

.key-btn:hover {
  background: #24344d;
}

.key-btn.muted {
  font-size: 13px;
  color: #94a3b8;
}

.vm-error {
  padding: 9px 12px;
  border-radius: 8px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fca5a5;
  font-size: 13px;
  font-weight: 600;
}

.vm-match-card {
  background: #0b111c;
  border: 1px solid #10b981;
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vm-match-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.vm-state-tag {
  background: rgba(16, 185, 129, 0.2);
  color: #34d399;
  font-size: 12px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
}

.vm-match-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 14px;
}

.vm-match-items li {
  display: flex;
  justify-content: space-between;
}

.vm-confirm-btn {
  width: 100%;
  height: 46px;
  border: none;
  border-radius: 10px;
  background: #059669;
  color: #ffffff;
  font-size: 15px;
  font-weight: 800;
  cursor: pointer;
}

.vm-confirm-btn:disabled {
  background: #334155;
  color: #94a3b8;
  cursor: not-allowed;
}

@media (max-width: 1200px) {
  .kds-dock-grid,
  .schedule-grid {
    grid-template-columns: 1fr;
  }
  .batch-strip {
    grid-template-columns: 1fr;
  }
}
</style>
