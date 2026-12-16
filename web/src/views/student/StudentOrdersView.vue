<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { studentApi } from '@/api/client'
import { ApiError } from '@/api/http'
import {
  clearPendingCancelCommand,
  loadPendingCancelCommandForAccount,
  savePendingCancelCommand,
  type PendingCancelCommand,
} from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import type { M2OrderState, Order } from '@/types/api'
import {
  CANCEL_REASON_LABELS,
  createIdempotencyKey,
  formatDateTimeHM,
  formatFenToYuan,
  formatTimeHM,
  getCountdownState,
  getErrorReasonLabel,
  ORDER_STATE_LABELS,
} from '@/utils/format'

type TabFilter = 'ALL' | M2OrderState

const router = useRouter()
const session = useSessionStore()

const activeTab = ref<TabFilter>('ALL')
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const orders = ref<Order[]>([])
const loading = ref(false)
const listError = ref('')
const feedback = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const nowMs = ref(Date.now())

// 详情抽屉固定 2000，二次取消确认弹层固定 3000，确保从详情入口取消时弹层始终位于抽屉与遮罩上方
const DETAIL_POPUP_Z_INDEX = 2000
const CANCEL_MODAL_Z_INDEX = 3000

// 订单详情抽屉（真实调用 GET /student/orders/{orderId}）
const detailVisible = ref(false)
const detailLoading = ref(false)
const detailError = ref('')
const activeOrder = ref<Order | null>(null)

// 取消二次确认弹层（冻结订单快照版本与取消幂等键，冲突或刷新失败严禁重用新版本）
const cancelModalOpen = ref(false)
const cancelSnapshot = ref<{
  orderId: string
  orderNo: string
  version: number
  idempotencyKey: string
} | null>(null)
const cancelSubmitting = ref(false)
const cancelSessionStale = ref(false)
const cancelModalError = ref('')

// 断网/503 未决取消命令恢复（按账号隔离）
const pendingCancelCmd = ref<PendingCancelCommand | null>(null)
const recoveringCancel = ref(false)

let listReqSeq = 0
let listAbort: AbortController | null = null
let detailReqSeq = 0
let detailAbort: AbortController | null = null
let tickTimer: number | null = null
const expiryRefreshedIds = new Set<string>()

const tabs: Array<{ key: TabFilter; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'PENDING_PAYMENT', label: '待支付' },
  { key: 'PENDING_PREP', label: '待备餐' },
  { key: 'PREPARING', label: '备餐中' },
  { key: 'CANCELLED', label: '已取消' },
]

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'CanceledError' || err.message === 'canceled'))
  )
}

function getOrderCountdown(order: Order) {
  return getCountdownState(order.holdUntil, nowMs.value)
}

function canSelfCancel(order: Order): boolean {
  if (order.state === 'PENDING_PAYMENT') {
    return !getOrderCountdown(order).expired
  }
  return order.state === 'PENDING_PREP'
}

function stateBadgeClass(state: M2OrderState): string {
  switch (state) {
    case 'PENDING_PAYMENT':
      return 'badge-wait'
    case 'PENDING_PREP':
      return 'badge-prep'
    case 'PREPARING':
      return 'badge-cooking'
    case 'CANCELLED':
      return 'badge-cancel'
  }
}

function clearUserOrderState() {
  listReqSeq += 1
  listAbort?.abort()
  detailReqSeq += 1
  detailAbort?.abort()
  orders.value = []
  total.value = 0
  activeOrder.value = null
  detailVisible.value = false
  detailError.value = ''
  cancelModalOpen.value = false
  cancelSnapshot.value = null
  cancelSessionStale.value = false
  cancelModalError.value = ''
  pendingCancelCmd.value = null
  expiryRefreshedIds.clear()
}

async function loadOrders() {
  if (!session.account || session.account.role !== 'STUDENT') {
    clearUserOrderState()
    return
  }
  const seq = ++listReqSeq
  listAbort?.abort()
  listAbort = new AbortController()
  loading.value = true
  listError.value = ''
  try {
    const res = await studentApi.myOrders(
      {
        page: page.value,
        pageSize: pageSize.value,
        ...(activeTab.value !== 'ALL' ? { state: activeTab.value } : {}),
      },
      listAbort.signal,
    )
    if (seq !== listReqSeq) return
    orders.value = res.records
    total.value = res.total
    // 同步已打开的详情快照（以列表或刷新详情为主）
    if (activeOrder.value) {
      const matched = res.records.find((o) => o.id === activeOrder.value?.id)
      if (matched) activeOrder.value = matched
    }
  } catch (err) {
    if (seq !== listReqSeq || isAbortError(err)) return
    listError.value =
      err instanceof ApiError ? err.message : '加载订单列表失败，请稍后重试'
  } finally {
    if (seq === listReqSeq) {
      loading.value = false
    }
  }
}

async function openDetail(order: Order) {
  activeOrder.value = order
  detailVisible.value = true
  detailError.value = ''
  await refreshActiveOrder(order.id)
}

async function refreshActiveOrder(orderId: string) {
  const seq = ++detailReqSeq
  detailAbort?.abort()
  detailAbort = new AbortController()
  detailLoading.value = true
  detailError.value = ''
  try {
    const latest = await studentApi.getMyOrder(orderId, detailAbort.signal)
    if (seq !== detailReqSeq) return
    activeOrder.value = latest
    const idx = orders.value.findIndex((o) => o.id === latest.id)
    if (idx !== -1) {
      orders.value[idx] = latest
    }
  } catch (err) {
    if (seq !== detailReqSeq || isAbortError(err)) return
    detailError.value =
      err instanceof ApiError ? err.message : '获取实时订单详情失败'
  } finally {
    if (seq === detailReqSeq) {
      detailLoading.value = false
    }
  }
}

function selectTab(tab: TabFilter) {
  if (activeTab.value === tab) return
  activeTab.value = tab
  page.value = 1
  void loadOrders()
}

function goPage(nextPage: number) {
  if (nextPage < 1 || nextPage > totalPages.value || nextPage === page.value) return
  page.value = nextPage
  void loadOrders()
}

function openCancelConfirm(order: Order) {
  if (!canSelfCancel(order)) return
  feedback.value = null
  cancelSnapshot.value = {
    orderId: order.id,
    orderNo: order.orderNo,
    version: order.version,
    idempotencyKey: createIdempotencyKey(`cancel-${order.id}`),
  }
  cancelSessionStale.value = false
  cancelModalError.value = ''
  cancelModalOpen.value = true
}

function closeCancelConfirm() {
  if (cancelSubmitting.value) return
  cancelModalOpen.value = false
  cancelSnapshot.value = null
  cancelSessionStale.value = false
  cancelModalError.value = ''
}

function isUnknownOutcomeError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return (
      err.httpStatus === 0 ||
      err.reason === 'NETWORK_ERROR' ||
      err.httpStatus === 503 ||
      err.reason === 'RESOURCE_BUSY'
    )
  }
  return true
}

async function handleConfirmCancel() {
  if (!cancelSnapshot.value || cancelSubmitting.value || cancelSessionStale.value) return
  if (!session.account) return

  const snap = cancelSnapshot.value
  const cmd: PendingCancelCommand = {
    accountId: session.account.id,
    operation: 'cancelMyOrder',
    orderId: snap.orderId,
    orderNo: snap.orderNo,
    version: snap.version,
    idempotencyKey: snap.idempotencyKey,
    createdAtMs: Date.now(),
    status: 'submitting',
  }
  savePendingCancelCommand(cmd)
  cancelSubmitting.value = true
  cancelModalError.value = ''

  try {
    const cancelled = await studentApi.cancelMyOrder(snap.orderId, snap.version, snap.idempotencyKey)
    clearPendingCancelCommand()
    pendingCancelCmd.value = null
    cancelModalOpen.value = false
    cancelSnapshot.value = null
    if (activeOrder.value?.id === cancelled.id) {
      activeOrder.value = cancelled
    }
    feedback.value = {
      type: 'success',
      text: `订单 ${cancelled.orderNo} 已取消，菜品、时段与工位名额已释放。`,
    }
    await loadOrders()
  } catch (err) {
    if (isUnknownOutcomeError(err)) {
      const msg =
        err instanceof ApiError
          ? err.reason === 'RESOURCE_BUSY'
            ? '系统繁忙，本次取消已安全回滚，可使用原请求键重试'
            : `网络异常（${err.message}），取消结果尚未确认，可使用原请求键恢复`
          : '网络中断，取消结果尚未确认，可使用原请求键恢复'
      const saved: PendingCancelCommand = { ...cmd, status: 'unknown', lastError: msg }
      savePendingCancelCommand(saved)
      pendingCancelCmd.value = saved
      cancelModalError.value = msg
      return
    }

    clearPendingCancelCommand()
    pendingCancelCmd.value = null
    if (
      err instanceof ApiError &&
      (err.reason === 'VERSION_CONFLICT' || err.reason === 'STATE_CHANGED')
    ) {
      // 冲突后立即作废当前取消确认会话，即使刷新失败也严禁以新版本重新提交旧取消意图
      cancelSessionStale.value = true
      const baseMsg = `${getErrorReasonLabel(err.reason)}（${err.message}），当前取消确认已失效，请关闭后查看最新订单状态`
      cancelModalError.value = baseMsg
      try {
        const refreshed = await studentApi.getMyOrder(snap.orderId)
        if (activeOrder.value?.id === refreshed.id) {
          activeOrder.value = refreshed
        }
        const idx = orders.value.findIndex((o) => o.id === refreshed.id)
        if (idx !== -1) orders.value[idx] = refreshed
      } catch {
        cancelModalError.value = `${baseMsg}；刷新最新订单状态失败，仍禁止再次提交旧确认`
      }
      return
    }

    cancelModalError.value =
      err instanceof ApiError ? err.message : '取消订单失败，请稍后重试'
  } finally {
    cancelSubmitting.value = false
  }
}

async function handleRecoverPendingCancel() {
  if (!pendingCancelCmd.value || recoveringCancel.value || !session.account) return
  if (pendingCancelCmd.value.accountId !== session.account.id) return
  recoveringCancel.value = true
  feedback.value = null
  const cmd = pendingCancelCmd.value
  try {
    const cancelled = await studentApi.cancelMyOrder(cmd.orderId, cmd.version, cmd.idempotencyKey)
    clearPendingCancelCommand()
    pendingCancelCmd.value = null
    cancelModalOpen.value = false
    if (activeOrder.value?.id === cancelled.id) {
      activeOrder.value = cancelled
    }
    feedback.value = {
      type: 'success',
      text: `已通过原请求键确认订单 ${cancelled.orderNo} 取消成功。`,
    }
    await loadOrders()
  } catch (err) {
    if (!isUnknownOutcomeError(err)) {
      clearPendingCancelCommand()
      pendingCancelCmd.value = null
      feedback.value = {
        type: 'error',
        text: err instanceof ApiError ? err.message : '恢复取消失败，请刷新确认订单状态',
      }
      await loadOrders()
    } else {
      feedback.value = { type: 'error', text: '网络仍不可用，已保留原取消请求键供稍后重试' }
    }
  } finally {
    recoveringCancel.value = false
  }
}

function handleDiscardPendingCancel() {
  clearPendingCancelCommand()
  pendingCancelCmd.value = null
}

function checkExpiredOrdersAndRefresh() {
  // 前端绝不用本地时钟自行改写状态为 CANCELLED；仅在到期后触发服务端刷新并屏蔽旧取消操作
  const expiredIds: string[] = []
  for (const ord of orders.value) {
    if (
      ord.state === 'PENDING_PAYMENT' &&
      getOrderCountdown(ord).expired &&
      !expiryRefreshedIds.has(ord.id)
    ) {
      expiryRefreshedIds.add(ord.id)
      expiredIds.push(ord.id)
    }
  }
  if (expiredIds.length > 0) {
    void loadOrders()
    if (activeOrder.value && expiredIds.includes(activeOrder.value.id)) {
      void refreshActiveOrder(activeOrder.value.id)
    }
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && session.account?.role === 'STUDENT') {
    void loadOrders()
    if (detailVisible.value && activeOrder.value) {
      void refreshActiveOrder(activeOrder.value.id)
    }
  }
}

watch(
  () => [session.account?.id, session.accountRevision],
  () => {
    clearUserOrderState()
    if (session.account?.role === 'STUDENT') {
      pendingCancelCmd.value = loadPendingCancelCommandForAccount(session.account.id)
      page.value = 1
      void loadOrders()
    }
  },
)

onMounted(async () => {
  await session.ensureInitialized()
  if (session.account?.role === 'STUDENT') {
    pendingCancelCmd.value = loadPendingCancelCommandForAccount(session.account.id)
    await loadOrders()
  }
  tickTimer = window.setInterval(() => {
    nowMs.value = Date.now()
    checkExpiredOrdersAndRefresh()
  }, 1000)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  listAbort?.abort()
  detailAbort?.abort()
  if (tickTimer !== null) {
    window.clearInterval(tickTimer)
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <section class="orders-page">
    <!-- 状态筛选胶囊（严格对齐 M2 OrderState） -->
    <div class="tab-bar" role="tablist" aria-label="订单状态筛选">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="tab-pill"
        :class="{ active: activeTab === tab.key }"
        @click="selectTab(tab.key)"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- M2 阶段诚实说明条（无在线支付与虚假核销） -->
    <div class="m2-stage-note">
      仅展示当前账号本人预约订单；M2 阶段暂未开通在线支付，待支付订单将在预留截止后由服务端自动释放名额。
    </div>

    <!-- 未决取消恢复条（按当前账号隔离） -->
    <div v-if="pendingCancelCmd" class="pending-cancel-bar" role="alert">
      <div class="pc-title">订单 {{ pendingCancelCmd.orderNo }} 有未确认的取消请求</div>
      <div class="pc-desc">{{ pendingCancelCmd.lastError }}</div>
      <div class="pc-actions">
        <button
          type="button"
          class="pc-retry-btn"
          :disabled="recoveringCancel"
          @click="handleRecoverPendingCancel"
        >
          {{ recoveringCancel ? '重试中...' : '原键重试取消' }}
        </button>
        <button type="button" class="pc-discard-btn" @click="handleDiscardPendingCancel">
          已核实并清除
        </button>
      </div>
    </div>

    <div v-if="feedback" class="feedback-bar" :class="feedback.type" role="status">
      {{ feedback.text }}
    </div>

    <div v-if="listError" class="error-box" role="alert">
      <div>{{ listError }}</div>
      <button type="button" class="retry-btn" @click="loadOrders">重新加载</button>
    </div>

    <div v-else-if="loading && orders.length === 0" class="empty-box">正在加载我的预约订单...</div>

    <div v-else-if="orders.length === 0" class="empty-box">
      <div class="empty-title">当前筛选下暂无预约订单</div>
      <button type="button" class="go-order-btn" @click="router.push('/student')">
        去挑今日菜品
      </button>
    </div>

    <div v-else class="order-list">
      <article v-for="order in orders" :key="order.id" class="order-card">
        <div class="oc-head">
          <div>
            <div class="oc-stall">{{ order.stallName }}</div>
            <div class="oc-no tabular-nums">
              {{ order.orderNo }} · {{ order.pickupLocation }}
            </div>
          </div>
          <span class="state-badge" :class="stateBadgeClass(order.state)">
            {{ ORDER_STATE_LABELS[order.state] }}
          </span>
        </div>

        <!-- 待支付预留倒计时条（仅基于服务端 holdUntil，不自行改状态） -->
        <div v-if="order.state === 'PENDING_PAYMENT'" class="hold-strip">
          <template v-if="getOrderCountdown(order).expired">
            <span class="hold-expired-text">预留到期，正在确认服务端结果...</span>
            <button type="button" class="mini-refresh-btn" @click="loadOrders">刷新</button>
          </template>
          <template v-else>
            <span>预留剩余时间（截止 {{ formatTimeHM(order.holdUntil) }}）</span>
            <strong class="hold-clock tabular-nums">{{ getOrderCountdown(order).label }}</strong>
          </template>
        </div>

        <!-- 备餐中首次开工时刻（仅 PREPARING 返回 startedAt） -->
        <div v-else-if="order.state === 'PREPARING'" class="preparing-strip">
          <span>后厨已开工，不可自助取消</span>
          <span v-if="order.startedAt" class="tabular-nums">
            开工 {{ formatDateTimeHM(order.startedAt) }}
          </span>
        </div>

        <!-- 已取消原因（严格区分 USER 与 EXPIRED） -->
        <div v-else-if="order.state === 'CANCELLED'" class="cancelled-strip">
          <span>
            {{
              order.cancelReason ? CANCEL_REASON_LABELS[order.cancelReason] : '订单已取消'
            }}
          </span>
          <span v-if="order.cancelledAt" class="tabular-nums">
            {{ formatDateTimeHM(order.cancelledAt) }}
          </span>
        </div>

        <div class="oc-slot-row tabular-nums">
          <span>预约取餐时段</span>
          <strong>
            {{ order.slot.serviceDate }} {{ formatTimeHM(order.slot.startAt) }} -
            {{ formatTimeHM(order.slot.endAt) }}
          </strong>
        </div>

        <div class="oc-items">
          <div v-for="it in order.items" :key="it.id" class="oc-item-line">
            <span>{{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}</span>
            <span class="tabular-nums">{{ formatFenToYuan(it.lineAmountFen) }}</span>
          </div>
        </div>

        <div class="oc-footer">
          <div class="oc-total tabular-nums">
            <span>合计</span>
            <strong>{{ formatFenToYuan(order.totalFen) }}</strong>
          </div>
          <div class="oc-actions">
            <button type="button" class="outline-btn" @click="openDetail(order)">查看详情</button>
            <button
              v-if="order.state === 'PENDING_PAYMENT' || order.state === 'PENDING_PREP'"
              type="button"
              class="cancel-btn"
              :disabled="!canSelfCancel(order)"
              @click="openCancelConfirm(order)"
            >
              {{
                order.state === 'PENDING_PAYMENT' && getOrderCountdown(order).expired
                  ? '等待到期确认'
                  : '取消订单'
              }}
            </button>
          </div>
        </div>
      </article>

      <!-- 真实分页栏 -->
      <div class="pager-bar tabular-nums">
        <span class="pager-info">共 {{ total }} 笔 · 第 {{ page }}/{{ totalPages }} 页</span>
        <div class="pager-btns">
          <button
            type="button"
            class="pager-btn"
            :disabled="page <= 1 || loading"
            @click="goPage(page - 1)"
          >
            上一页
          </button>
          <button
            type="button"
            class="pager-btn"
            :disabled="page >= totalPages || loading"
            @click="goPage(page + 1)"
          >
            下一页
          </button>
        </div>
      </div>
    </div>

    <!-- 订单详情弹窗（真实 GET /student/orders/{orderId}；固定层级低于二次取消确认弹层） -->
    <van-popup
      v-model:show="detailVisible"
      position="bottom"
      round
      :z-index="DETAIL_POPUP_Z_INDEX"
      :style="{ maxWidth: '430px', left: '0', right: '0', margin: '0 auto' }"
    >
      <div v-if="activeOrder" class="detail-sheet">
        <div class="sheet-head">
          <span class="sheet-title">预约订单详情</span>
          <button type="button" class="sheet-close" @click="detailVisible = false">关闭</button>
        </div>

        <div v-if="detailLoading" class="sheet-loading">正在同步服务端实时状态...</div>
        <div v-if="detailError" class="sheet-error" role="alert">{{ detailError }}</div>

        <div class="sheet-kv">
          <span>订单编号</span>
          <strong class="tabular-nums">{{ activeOrder.orderNo }}</strong>
        </div>
        <div class="sheet-kv">
          <span>当前状态</span>
          <strong :class="stateBadgeClass(activeOrder.state)">
            {{ ORDER_STATE_LABELS[activeOrder.state] }}
          </strong>
        </div>
        <div class="sheet-kv">
          <span>档口与位置</span>
          <span>{{ activeOrder.stallName }} · {{ activeOrder.pickupLocation }}</span>
        </div>
        <div class="sheet-kv">
          <span>预约取餐窗口</span>
          <span class="tabular-nums">
            {{ activeOrder.slot.serviceDate }} {{ formatTimeHM(activeOrder.slot.startAt) }} -
            {{ formatTimeHM(activeOrder.slot.endAt) }}
          </span>
        </div>
        <div class="sheet-kv">
          <span>下单时间</span>
          <span class="tabular-nums">{{ formatDateTimeHM(activeOrder.createdAt) }}</span>
        </div>
        <div class="sheet-kv">
          <span>预留截止</span>
          <span class="tabular-nums">{{ formatDateTimeHM(activeOrder.holdUntil) }}</span>
        </div>
        <div v-if="activeOrder.state === 'PREPARING' && activeOrder.startedAt" class="sheet-kv">
          <span>首次开工时间</span>
          <span class="tabular-nums">{{ formatDateTimeHM(activeOrder.startedAt) }}</span>
        </div>
        <div v-if="activeOrder.state === 'CANCELLED'" class="sheet-kv">
          <span>取消原因与时刻</span>
          <span class="tabular-nums">
            {{
              activeOrder.cancelReason ? CANCEL_REASON_LABELS[activeOrder.cancelReason] : '已取消'
            }}
            · {{ formatDateTimeHM(activeOrder.cancelledAt) }}
          </span>
        </div>

        <div class="sheet-items">
          <div class="sheet-sub">成交餐品快照</div>
          <div v-for="it in activeOrder.items" :key="it.id" class="sheet-kv">
            <span>
              {{ it.name }}（{{ it.specLabel }}）{{ formatFenToYuan(it.unitPriceFen) }} ×
              {{ it.quantity }}
            </span>
            <strong class="tabular-nums">{{ formatFenToYuan(it.lineAmountFen) }}</strong>
          </div>
          <div class="sheet-kv total">
            <span>订单总额</span>
            <strong class="tabular-nums">{{ formatFenToYuan(activeOrder.totalFen) }}</strong>
          </div>
        </div>

        <div class="sheet-actions">
          <button
            type="button"
            class="outline-btn"
            :disabled="detailLoading"
            @click="refreshActiveOrder(activeOrder.id)"
          >
            刷新详情
          </button>
          <button
            v-if="activeOrder.state === 'PENDING_PAYMENT' || activeOrder.state === 'PENDING_PREP'"
            type="button"
            class="cancel-btn"
            :disabled="!canSelfCancel(activeOrder)"
            @click="openCancelConfirm(activeOrder)"
          >
            {{ canSelfCancel(activeOrder) ? '取消该订单' : '等待到期确认' }}
          </button>
        </div>
      </div>
    </van-popup>

    <!-- 主动取消二次确认弹层 -->
    <div
      v-if="cancelModalOpen && cancelSnapshot"
      class="modal-mask"
      :style="{ zIndex: CANCEL_MODAL_Z_INDEX }"
      role="dialog"
      aria-modal="true"
    >
      <div class="modal-card">
        <div class="modal-title">确认取消预约订单？</div>
        <p class="modal-desc">
          取消订单 <strong>{{ cancelSnapshot.orderNo }}</strong>
          后将立即释放餐品份数、取餐时段与工位名额；如改订其他时段或餐品，不保证原名额仍可预约。
        </p>
        <div v-if="cancelModalError" class="modal-error" role="alert">{{ cancelModalError }}</div>
        <div class="modal-actions">
          <button
            type="button"
            class="outline-btn"
            :disabled="cancelSubmitting"
            @click="closeCancelConfirm"
          >
            关闭
          </button>
          <button
            type="button"
            class="danger-confirm-btn"
            :disabled="cancelSubmitting || cancelSessionStale"
            @click="handleConfirmCancel"
          >
            {{
              cancelSessionStale
                ? '确认已失效，请关闭'
                : cancelSubmitting
                  ? '提交取消中...'
                  : '确认取消订单'
            }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.orders-page {
  padding: 12px 12px 92px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tab-bar {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.tab-bar::-webkit-scrollbar {
  display: none;
}

.tab-pill {
  flex-shrink: 0;
  border: 1px solid #e6ded3;
  background: #ffffff;
  color: #5c524b;
  font-size: 12.5px;
  font-weight: 600;
  padding: 6px 13px;
  border-radius: 999px;
  cursor: pointer;
}

.tab-pill.active {
  background: #1f1916;
  border-color: #1f1916;
  color: #ffffff;
}

.m2-stage-note {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 8px 11px;
  font-size: 11.5px;
  color: #475569;
  line-height: 1.5;
}

.pending-cancel-bar {
  background: #fffbeb;
  border: 1px solid #f59e0b;
  border-radius: 12px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pc-title {
  font-size: 13px;
  font-weight: 800;
  color: #92400e;
}

.pc-desc {
  font-size: 12px;
  color: #78350f;
}

.pc-actions {
  display: flex;
  gap: 8px;
}

.pc-retry-btn {
  border: none;
  background: #d97706;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
}

.pc-discard-btn {
  border: 1px solid #d97706;
  background: #ffffff;
  color: #92400e;
  font-size: 12px;
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
}

.feedback-bar {
  border-radius: 10px;
  padding: 9px 12px;
  font-size: 12.5px;
  font-weight: 600;
}

.feedback-bar.success {
  background: #ecfdf3;
  border: 1px solid #bbf7d0;
  color: #15803d;
}

.feedback-bar.error {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
}

.error-box,
.empty-box {
  background: #ffffff;
  border-radius: 14px;
  padding: 32px 16px;
  text-align: center;
  border: 1px solid #f0e9e0;
  font-size: 13px;
  color: #7c726a;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.empty-title {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.retry-btn,
.go-order-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  padding: 8px 20px;
  border-radius: 999px;
  cursor: pointer;
}

.order-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.order-card {
  background: #ffffff;
  border-radius: 14px;
  padding: 13px;
  border: 1px solid #f0e9e0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.oc-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.oc-stall {
  font-size: 15px;
  font-weight: 800;
  color: #1f1916;
}

.oc-no {
  font-size: 11.5px;
  color: #8a7f76;
  margin-top: 2px;
}

.state-badge {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
}

.badge-wait {
  background: #fff7ed;
  color: #c2410c;
}

.badge-prep {
  background: #eff6ff;
  color: #1d4ed8;
}

.badge-cooking {
  background: #ecfdf3;
  color: #15803d;
}

.badge-cancel {
  background: #f1f5f9;
  color: #64748b;
}

.hold-strip {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 9px;
  padding: 8px 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #9a3412;
}

.hold-clock {
  font-size: 15px;
  color: #d94816;
}

.hold-expired-text {
  font-weight: 700;
  color: #b45309;
}

.mini-refresh-btn {
  border: 1px solid #f59e0b;
  background: #ffffff;
  color: #b45309;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
}

.preparing-strip {
  background: #ecfdf3;
  border-radius: 9px;
  padding: 7px 10px;
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #15803d;
  font-weight: 600;
}

.cancelled-strip {
  background: #f8fafc;
  border-radius: 9px;
  padding: 7px 10px;
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #64748b;
}

.oc-slot-row {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
  color: #5c524b;
}

.oc-items {
  background: #faf7f2;
  border-radius: 10px;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.oc-item-line {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: #3f3833;
}

.oc-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid #f2ece4;
}

.oc-total {
  display: flex;
  align-items: baseline;
  gap: 4px;
  font-size: 12px;
  color: #7c726a;
}

.oc-total strong {
  font-size: 17px;
  color: #d94816;
}

.oc-actions {
  display: flex;
  gap: 7px;
}

.outline-btn,
.cancel-btn,
.danger-confirm-btn {
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.outline-btn {
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #4b423b;
}

.cancel-btn {
  border: 1px solid #fca5a5;
  background: #ffffff;
  color: #dc2626;
}

.cancel-btn:disabled {
  border-color: #e2e8f0;
  color: #94a3b8;
  cursor: not-allowed;
}

.danger-confirm-btn {
  border: none;
  background: #dc2626;
  color: #ffffff;
}

.danger-confirm-btn:disabled {
  background: #cbd5e1;
  cursor: not-allowed;
}

.pager-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: #ffffff;
  border: 1px solid #f0e9e0;
  border-radius: 12px;
  padding: 10px 12px;
  font-size: 12px;
  color: #625850;
}

.pager-btns {
  display: flex;
  gap: 6px;
}

.pager-btn {
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #4b423b;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.pager-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.detail-sheet {
  padding: 16px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sheet-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
}

.sheet-title {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
}

.sheet-close {
  border: none;
  background: transparent;
  color: #8a7f76;
  font-size: 13px;
  cursor: pointer;
}

.sheet-loading {
  font-size: 12px;
  color: #8a7f76;
}

.sheet-error {
  font-size: 12px;
  color: #b91c1c;
  background: #fef2f2;
  padding: 7px 10px;
  border-radius: 8px;
}

.sheet-kv {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: #4b423b;
}

.sheet-kv.total {
  padding-top: 6px;
  border-top: 1px solid #ece5dc;
  color: #d94816;
  font-size: 15px;
}

.sheet-items {
  margin-top: 4px;
  background: #faf7f2;
  border-radius: 10px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sheet-sub {
  font-size: 12px;
  font-weight: 700;
  color: #8a7f76;
}

.sheet-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(31, 25, 22, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  /* 必须高于 Vant 详情抽屉的 z-index: 2000，避免从详情入口取消时确认弹层被遮挡 */
  z-index: 3000;
}

.modal-card {
  width: 100%;
  max-width: 340px;
  background: #ffffff;
  border-radius: 16px;
  padding: 18px;
  box-shadow: 0 20px 44px rgba(31, 25, 22, 0.24);
}

.modal-title {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
  margin-bottom: 8px;
}

.modal-desc {
  margin: 0 0 12px;
  font-size: 13px;
  color: #5c524b;
  line-height: 1.6;
}

.modal-error {
  margin-bottom: 12px;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.4;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
