<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { studentApi } from '@/api/client'
import { ApiError } from '@/api/http'
import {
  clearPendingOrderCommand,
  loadPendingOrderCommandForAccount,
  savePendingOrderCommand,
  useCartStore,
  type PendingOrderCommand,
} from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import type { ConfirmedItem, CreateOrder, Order, SlotOffer } from '@/types/api'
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

const router = useRouter()
const cart = useCartStore()
const session = useSessionStore()

const offers = ref<SlotOffer[]>([])
const loadingOffers = ref(false)
const selectedSlotId = ref('')
const submitting = ref(false)
const recovering = ref(false)
const errorMessage = ref('')

// 结构化 M2 409 冲突展示状态（严禁静默覆盖或自动减量/自动下单）
const priceConflict = ref<{
  menuItemId: string
  itemName: string
  expectedUnitPriceFen: number
  currentUnitPriceFen: number
} | null>(null)

const shortageConflict = ref<{
  menuItemId: string
  itemName: string
  requestedQty: number
  availableQty: number
} | null>(null)

const unavailableConflict = ref<{
  menuItemId: string
  itemName: string
} | null>(null)

const slotConflict = ref<{
  reason: string
  message: string
  alternativeSlotIds: string[]
} | null>(null)

// 账号隔离的未决建单命令（超时/断网/503/刷新后原键原载荷恢复）
const pendingCommand = ref<PendingOrderCommand | null>(null)

// 下单成功后的实时订单回执（经 GET /student/orders/{id} 校正）
const createdOrder = ref<Order | null>(null)
const createdOrderVerifyError = ref('')
const nowMs = ref(Date.now())

// 预约成功卡片内嵌的取消确认态
const cancelModalOpen = ref(false)
const cancelTargetVersion = ref<number | null>(null)
const cancelIdempKey = ref('')
const cancelSubmitting = ref(false)
const cancelStale = ref(false)
const cancelModalError = ref('')
const cancelSuccessNotice = ref('')

let offerReqSeq = 0
let offerAbort: AbortController | null = null
let countdownTimer: number | null = null
let expiryRefreshedOrderId = ''

const cartSignature = computed(() =>
  JSON.stringify({
    stallId: cart.currentStall?.id ?? '',
    serviceDate: cart.serviceDate,
    items: cart.items.map((e) => ({
      id: e.menuItem.id,
      qty: e.quantity,
      price: e.menuItem.unitPriceFen,
    })),
  }),
)

const selectedOffer = computed(
  () => offers.value.find((o) => o.slot.id === selectedSlotId.value && o.canBook) ?? null,
)

const createdCountdown = computed(() =>
  createdOrder.value?.state === 'PENDING_PAYMENT'
    ? getCountdownState(createdOrder.value.holdUntil, nowMs.value)
    : null,
)

const alternativeOffers = computed(() => {
  if (!slotConflict.value) return []
  return slotConflict.value.alternativeSlotIds.map((id) => ({
    id,
    offer: offers.value.find((o) => o.slot.id === id) ?? null,
  }))
})

function findCartItemName(menuItemId?: string): string {
  if (!menuItemId) return '所选餐品'
  const found = cart.items.find((e) => e.menuItem.id === menuItemId)
  return found ? `${found.menuItem.name}（${found.menuItem.specLabel}）` : `餐品 #${menuItemId}`
}

function clearConflicts() {
  errorMessage.value = ''
  priceConflict.value = null
  shortageConflict.value = null
  unavailableConflict.value = null
  slotConflict.value = null
}

function buildConfirmedItems(): ConfirmedItem[] {
  return cart.items.map((entry) => ({
    menuItemId: entry.menuItem.id,
    quantity: entry.quantity,
    expectedUnitPriceFen: entry.menuItem.unitPriceFen,
  }))
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'CanceledError' || err.message === 'canceled'))
  )
}

function handleStructuredApiError(err: ApiError, source: 'offers' | 'create') {
  if (err.reason === 'PRICE_CHANGED' && err.menuItemId) {
    const entry = cart.items.find((e) => e.menuItem.id === err.menuItemId)
    priceConflict.value = {
      menuItemId: err.menuItemId,
      itemName: findCartItemName(err.menuItemId),
      expectedUnitPriceFen: err.expectedUnitPriceFen ?? entry?.menuItem.unitPriceFen ?? 0,
      currentUnitPriceFen: err.currentUnitPriceFen ?? entry?.menuItem.unitPriceFen ?? 0,
    }
    selectedSlotId.value = ''
    return
  }

  if (err.reason === 'MENU_SHORTAGE' && err.menuItemId) {
    const entry = cart.items.find((e) => e.menuItem.id === err.menuItemId)
    const avail = err.availableQty ?? 0
    cart.syncAvailableQty(err.menuItemId, avail)
    shortageConflict.value = {
      menuItemId: err.menuItemId,
      itemName: findCartItemName(err.menuItemId),
      requestedQty: entry?.quantity ?? 1,
      availableQty: avail,
    }
    selectedSlotId.value = ''
    return
  }

  if (err.reason === 'MENU_UNAVAILABLE' && err.menuItemId) {
    unavailableConflict.value = {
      menuItemId: err.menuItemId,
      itemName: findCartItemName(err.menuItemId),
    }
    selectedSlotId.value = ''
    return
  }

  if (
    source === 'create' &&
    (err.reason === 'SLOT_CHANGED' ||
      err.reason === 'SLOT_UNAVAILABLE' ||
      err.reason === 'SLOT_FULL' ||
      err.reason === 'NO_PLAN')
  ) {
    selectedSlotId.value = ''
    slotConflict.value = {
      reason: err.reason,
      message: `${getErrorReasonLabel(err.reason)}（${err.message}）`,
      alternativeSlotIds: err.alternativeSlotIds ?? [],
    }
    // 刷新试算结果供学生主动选择替代时段，绝不自动下单
    void loadSlotOffers({ preserveSlotConflict: true })
    return
  }

  errorMessage.value = `${getErrorReasonLabel(err.reason)}：${err.message}`
}

async function loadSlotOffers(options?: { preserveSlotConflict?: boolean }) {
  if (!cart.currentStall || !cart.serviceDate || cart.items.length === 0) {
    offerReqSeq += 1
    offerAbort?.abort()
    offers.value = []
    selectedSlotId.value = ''
    loadingOffers.value = false
    return
  }

  const seq = ++offerReqSeq
  offerAbort?.abort()
  offerAbort = new AbortController()

  loadingOffers.value = true
  errorMessage.value = ''
  priceConflict.value = null
  shortageConflict.value = null
  unavailableConflict.value = null
  if (!options?.preserveSlotConflict) {
    slotConflict.value = null
  }

  try {
    const result = await studentApi.slotOffers(
      {
        stallId: cart.currentStall.id,
        serviceDate: cart.serviceDate,
        items: buildConfirmedItems(),
      },
      offerAbort.signal,
    )
    // 丢弃乱序/迟到的试算响应
    if (seq !== offerReqSeq) return
    offers.value = result
    // 仅当之前选中的时段仍存在于最新可约列表时保留，否则清空由学生主动确认或选首个可约
    const stillValid = result.find((o) => o.slot.id === selectedSlotId.value && o.canBook)
    if (!stillValid) {
      selectedSlotId.value = ''
    }
  } catch (err) {
    if (seq !== offerReqSeq || isAbortError(err)) return
    offers.value = []
    selectedSlotId.value = ''
    if (err instanceof ApiError) {
      handleStructuredApiError(err, 'offers')
    } else {
      errorMessage.value = err instanceof Error ? err.message : '预约试算失败，请稍后重试'
    }
  } finally {
    if (seq === offerReqSeq) {
      loadingOffers.value = false
    }
  }
}

function handleSelectOffer(offer: SlotOffer) {
  if (!offer.canBook || submitting.value || recovering.value) return
  selectedSlotId.value = offer.slot.id
  errorMessage.value = ''
}

function handlePickAlternativeSlot(slotId: string) {
  const target = offers.value.find((o) => o.slot.id === slotId && o.canBook)
  if (!target) return
  selectedSlotId.value = target.slot.id
  slotConflict.value = null
  errorMessage.value = ''
}

/** 学生主动点击确认新价格后才更新购物车单价并重新试算 */
function handleConfirmNewPrice() {
  if (!priceConflict.value) return
  const { menuItemId, currentUnitPriceFen } = priceConflict.value
  priceConflict.value = null
  selectedSlotId.value = ''
  cart.confirmUpdatedPrice(menuItemId, currentUnitPriceFen)
}

function handleRemoveUnavailableItem() {
  if (!unavailableConflict.value) return
  const targetId = unavailableConflict.value.menuItemId
  unavailableConflict.value = null
  selectedSlotId.value = ''
  cart.removeItem(targetId)
}

function isUnknownOutcomeError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.httpStatus === 0 || err.reason === 'NETWORK_ERROR' || err.httpStatus === 503 || err.reason === 'RESOURCE_BUSY'
  }
  return true
}

async function verifyAndShowCreatedOrder(orderFromCreate: Order, submittedItems: ConfirmedItem[]) {
  clearPendingOrderCommand()
  pendingCommand.value = null
  cart.clearSubmittedSnapshot(submittedItems)
  createdOrderVerifyError.value = ''
  expiryRefreshedOrderId = ''

  // 收到明确成功后立即 GET 校正当前真实状态，防止幂等回放旧响应造成误显示
  try {
    const live = await studentApi.getMyOrder(orderFromCreate.id)
    createdOrder.value = live
  } catch (err) {
    createdOrder.value = orderFromCreate
    createdOrderVerifyError.value =
      err instanceof ApiError
        ? `已收到建单回执，但复查实时状态失败（${err.message}），请刷新确认`
        : '已收到建单回执，但复查实时状态失败，请刷新确认'
  }
}

async function executeOrderCommand(cmd: PendingOrderCommand, isRecovery: boolean) {
  if (!session.account || session.account.id !== cmd.accountId) {
    errorMessage.value = '当前登录账号与待恢复命令身份不一致，已禁止跨账号重发'
    return
  }

  if (isRecovery) {
    recovering.value = true
  } else {
    submitting.value = true
  }
  clearConflicts()

  try {
    const created = await studentApi.createOrder(cmd.payload, cmd.idempotencyKey)
    await verifyAndShowCreatedOrder(created, cmd.payload.items)
  } catch (err) {
    if (isUnknownOutcomeError(err)) {
      const msg =
        err instanceof ApiError
          ? err.reason === 'RESOURCE_BUSY'
            ? '系统繁忙，本次事务已安全回滚或等待重试；请使用原请求键重试，勿重复新开订单'
            : `网络超时或响应丢失（${err.message}），请使用原请求键恢复核实`
          : '网络中断，请求结果尚未确认，请使用原请求键恢复核实'
      const updatedCmd: PendingOrderCommand = {
        ...cmd,
        status: 'unknown',
        lastError: msg,
      }
      savePendingOrderCommand(updatedCmd)
      pendingCommand.value = updatedCmd
      return
    }

    // 明确的 4xx 业务/参数/权限错误：服务端已回滚且未占键，清理未决记录并保留购物车
    clearPendingOrderCommand()
    pendingCommand.value = null
    if (err instanceof ApiError) {
      handleStructuredApiError(err, 'create')
    } else {
      errorMessage.value = err instanceof Error ? err.message : '提交预约失败'
    }
  } finally {
    submitting.value = false
    recovering.value = false
  }
}

async function handleSubmitOrder() {
  if (submitting.value || recovering.value || pendingCommand.value) return
  if (!session.account || session.account.role !== 'STUDENT') {
    errorMessage.value = '请先登录学生账号后再提交预约'
    return
  }
  if (!cart.currentStall || !cart.serviceDate || cart.items.length === 0) {
    errorMessage.value = '购物车为空，请先选择餐品'
    return
  }
  const chosen = selectedOffer.value
  if (!chosen) {
    errorMessage.value = '请先选择一个可预约的取餐时段'
    return
  }

  // 提交前一次性冻结完整载荷与幂等键，直接透传后端原始上海整分钟起止时间（绝不按本地时区重拼）
  const frozenItems = buildConfirmedItems()
  const payload: CreateOrder = {
    stallId: cart.currentStall.id,
    slotId: chosen.slot.id,
    expectedSlotStartAt: chosen.slot.startAt,
    expectedSlotEndAt: chosen.slot.endAt,
    items: frozenItems,
  }
  const cmd: PendingOrderCommand = {
    accountId: session.account.id,
    operation: 'createOrder',
    idempotencyKey: createIdempotencyKey('order'),
    payload,
    stallName: cart.currentStall.name,
    pickupLocation: cart.currentStall.pickupLocation,
    serviceDate: cart.serviceDate,
    itemSummaries: cart.items.map((e) => ({
      menuItemId: e.menuItem.id,
      name: e.menuItem.name,
      specLabel: e.menuItem.specLabel,
      quantity: e.quantity,
      expectedUnitPriceFen: e.menuItem.unitPriceFen,
    })),
    totalFen: cart.totalFen,
    createdAtMs: Date.now(),
    status: 'submitting',
  }

  savePendingOrderCommand(cmd)
  pendingCommand.value = cmd
  await executeOrderCommand(cmd, false)
}

async function handleRecoverPendingCommand() {
  if (!pendingCommand.value || recovering.value || submitting.value) return
  await executeOrderCommand(pendingCommand.value, true)
}

function handleDiscardPendingCommand() {
  clearPendingOrderCommand()
  pendingCommand.value = null
  errorMessage.value = ''
}

async function refreshCreatedOrder() {
  if (!createdOrder.value) return
  try {
    const latest = await studentApi.getMyOrder(createdOrder.value.id)
    createdOrder.value = latest
    createdOrderVerifyError.value = ''
  } catch (err) {
    createdOrderVerifyError.value =
      err instanceof ApiError ? err.message : '刷新订单状态失败，请稍后重试'
  }
}

function openCancelCreatedModal() {
  if (!createdOrder.value) return
  if (createdOrder.value.state === 'PENDING_PAYMENT' && createdCountdown.value?.expired) return
  cancelTargetVersion.value = createdOrder.value.version
  cancelIdempKey.value = createIdempotencyKey(`cancel-${createdOrder.value.id}`)
  cancelStale.value = false
  cancelModalError.value = ''
  cancelModalOpen.value = true
}

async function confirmCancelCreatedOrder() {
  if (
    !createdOrder.value ||
    cancelTargetVersion.value === null ||
    cancelSubmitting.value ||
    cancelStale.value
  ) {
    return
  }
  cancelSubmitting.value = true
  cancelModalError.value = ''
  try {
    const cancelled = await studentApi.cancelMyOrder(
      createdOrder.value.id,
      cancelTargetVersion.value,
      cancelIdempKey.value,
    )
    createdOrder.value = cancelled
    cancelModalOpen.value = false
    cancelSuccessNotice.value = '订单已取消，菜品份数、取餐时段与工位名额已释放。'
  } catch (err) {
    if (err instanceof ApiError && (err.reason === 'VERSION_CONFLICT' || err.reason === 'STATE_CHANGED')) {
      cancelStale.value = true
      cancelModalError.value = `${getErrorReasonLabel(err.reason)}（${err.message}），原取消确认已失效，请关闭后查看最新状态`
      try {
        createdOrder.value = await studentApi.getMyOrder(createdOrder.value.id)
      } catch {
        cancelModalError.value += '；刷新订单状态失败，仍禁止重复提交旧取消请求'
      }
    } else {
      cancelModalError.value =
        err instanceof ApiError ? err.message : '取消订单失败，请稍后重试'
    }
  } finally {
    cancelSubmitting.value = false
  }
}

function syncPendingCommandForCurrentAccount() {
  const accId = session.account?.id ?? null
  pendingCommand.value = loadPendingOrderCommandForAccount(accId)
  if (!accId || (createdOrder.value && session.accountRevision > 0)) {
    // 身份变化或退出时清空页面内上一账号订单回执
    if (!accId) {
      createdOrder.value = null
      cancelModalOpen.value = false
    }
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && createdOrder.value) {
    void refreshCreatedOrder()
  }
}

// 购物车任意变动（数量/移除/确认新价/换档/换日）均使旧时段选择失效并重新试算
watch(cartSignature, () => {
  selectedSlotId.value = ''
  if (!createdOrder.value) {
    void loadSlotOffers()
  }
})

watch(
  () => [session.account?.id, session.accountRevision],
  () => {
    createdOrder.value = null
    cancelModalOpen.value = false
    syncPendingCommandForCurrentAccount()
  },
)

watch(
  () => createdCountdown.value?.expired,
  (isExpired) => {
    if (
      isExpired &&
      createdOrder.value?.state === 'PENDING_PAYMENT' &&
      expiryRefreshedOrderId !== createdOrder.value.id
    ) {
      expiryRefreshedOrderId = createdOrder.value.id
      void refreshCreatedOrder()
    }
  },
)

onMounted(async () => {
  await session.ensureInitialized()
  syncPendingCommandForCurrentAccount()
  if (cart.items.length > 0 && cart.currentStall && cart.serviceDate) {
    await loadSlotOffers()
  }
  countdownTimer = window.setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  offerAbort?.abort()
  if (countdownTimer !== null) {
    window.clearInterval(countdownTimer)
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<template>
  <section class="checkout-page">
    <!-- 一、预约成功回执视图（M2 仅预留与状态展示，绝不伪造支付成功） -->
    <div v-if="createdOrder" class="success-card">
      <div class="success-head">
        <div class="success-badge" :class="createdOrder.state.toLowerCase()">
          {{ ORDER_STATE_LABELS[createdOrder.state] }}
        </div>
        <h2 class="success-title">
          {{
            createdOrder.state === 'PENDING_PAYMENT'
              ? '预约预留已创建'
              : createdOrder.state === 'CANCELLED'
                ? '订单已取消'
                : '订单状态已更新'
          }}
        </h2>
        <div class="success-order-no tabular-nums">订单号：{{ createdOrder.orderNo }}</div>
      </div>

      <div v-if="createdOrder.state === 'PENDING_PAYMENT'" class="hold-box">
        <div class="hold-row">
          <span>预留截止时刻</span>
          <strong class="tabular-nums">{{ formatDateTimeHM(createdOrder.holdUntil) }}</strong>
        </div>
        <div class="hold-row">
          <span>预留倒计时</span>
          <strong v-if="createdCountdown?.expired" class="hold-expired">
            预留到期，正在确认服务端结果...
          </strong>
          <strong v-else class="hold-timer tabular-nums">
            {{ createdCountdown?.label || '--:--' }}
          </strong>
        </div>
        <div class="m2-honest-note">
          当前为 M2 预约调度阶段，暂未开通在线支付入口；系统已为您锁定餐品、取餐时段与工位产能，请勿误信虚假付款提示。
        </div>
      </div>

      <div v-if="createdOrder.state === 'CANCELLED'" class="cancel-meta-box">
        <div>
          取消原因：
          <strong>
            {{
              createdOrder.cancelReason
                ? CANCEL_REASON_LABELS[createdOrder.cancelReason]
                : '已取消'
            }}
          </strong>
        </div>
        <div v-if="createdOrder.cancelledAt" class="tabular-nums">
          取消时间：{{ formatDateTimeHM(createdOrder.cancelledAt) }}
        </div>
      </div>

      <div v-if="cancelSuccessNotice" class="info-banner success">{{ cancelSuccessNotice }}</div>
      <div v-if="createdOrderVerifyError" class="info-banner warn" role="alert">
        {{ createdOrderVerifyError }}
      </div>

      <div class="receipt-group">
        <div class="receipt-row">
          <span>取餐档口</span>
          <strong>{{ createdOrder.stallName }}</strong>
        </div>
        <div class="receipt-row">
          <span>窗口自提位置</span>
          <span>{{ createdOrder.pickupLocation }}</span>
        </div>
        <div class="receipt-row">
          <span>预约取餐时段</span>
          <strong class="tabular-nums">
            {{ createdOrder.slot.serviceDate }} {{ formatTimeHM(createdOrder.slot.startAt) }} -
            {{ formatTimeHM(createdOrder.slot.endAt) }}
          </strong>
        </div>
      </div>

      <div class="receipt-group">
        <div v-for="it in createdOrder.items" :key="it.id" class="receipt-row">
          <span>{{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}</span>
          <span class="tabular-nums">{{ formatFenToYuan(it.lineAmountFen) }}</span>
        </div>
        <div class="receipt-row total-line">
          <span>订单总价</span>
          <strong class="tabular-nums">{{ formatFenToYuan(createdOrder.totalFen) }}</strong>
        </div>
      </div>

      <div class="success-actions">
        <button type="button" class="secondary-btn" @click="refreshCreatedOrder">
          刷新实时状态
        </button>
        <button
          v-if="
            (createdOrder.state === 'PENDING_PAYMENT' && !createdCountdown?.expired) ||
            createdOrder.state === 'PENDING_PREP'
          "
          type="button"
          class="danger-outline-btn"
          @click="openCancelCreatedModal"
        >
          取消本次预约
        </button>
        <button type="button" class="primary-btn" @click="router.push('/student/orders')">
          查看我的订单
        </button>
      </div>
    </div>

    <!-- 二、未决建单命令恢复视图（断网/超时/503/刷新后同账号原键原载荷恢复） -->
    <div v-if="!createdOrder && pendingCommand" class="recovery-card" role="alert">
      <div class="recovery-title">检测到未确认的预约提交</div>
      <p class="recovery-desc">
        {{
          pendingCommand.lastError ||
          '上一次提交的响应结果尚未确认。系统已保留原请求快照与幂等键，请勿重复新建订单。'
        }}
      </p>
      <div class="recovery-meta tabular-nums">
        <div>档口：{{ pendingCommand.stallName }}（{{ pendingCommand.serviceDate }}）</div>
        <div>
          预约窗口：{{ formatTimeHM(pendingCommand.payload.expectedSlotStartAt) }} -
          {{ formatTimeHM(pendingCommand.payload.expectedSlotEndAt) }}
        </div>
        <div>订单总额：{{ formatFenToYuan(pendingCommand.totalFen) }}</div>
        <div class="recovery-key">原幂等键：{{ pendingCommand.idempotencyKey }}</div>
      </div>
      <div class="recovery-actions">
        <button
          type="button"
          class="primary-btn"
          :disabled="recovering"
          @click="handleRecoverPendingCommand"
        >
          {{ recovering ? '正在用原键核实/重试...' : '使用原请求键恢复提交' }}
        </button>
        <button type="button" class="secondary-btn" @click="router.push('/student/orders')">
          先去我的订单核查
        </button>
        <button type="button" class="text-danger-btn" @click="handleDiscardPendingCommand">
          我已核实，放弃该未决记录
        </button>
      </div>
    </div>

    <!-- 三、空购物车提示（严禁自动补填演示数据） -->
    <div v-if="!createdOrder && !pendingCommand && cart.items.length === 0" class="empty-card">
      <div class="empty-title">暂无待预约的购物车餐品</div>
      <p class="empty-desc">
        每笔预约单需关联同一档口与同一供餐日的菜品。请先前往今日菜单挑选餐品后再进行时段试算与下单。
      </p>
      <button type="button" class="primary-btn" @click="router.replace('/student')">
        返回今日菜单选购
      </button>
    </div>

    <!-- 四、正常预约试算与下单确认主流程 -->
    <template v-else-if="!createdOrder && cart.items.length > 0">
      <!-- 档口自提信息与供餐日锁定提示 -->
      <div class="card pickup-card">
        <div class="pickup-top">
          <span class="self-tag">食堂窗口自提</span>
          <span class="date-lock-tag tabular-nums">供餐日 {{ cart.serviceDate }}</span>
        </div>
        <div class="pickup-stall">{{ cart.currentStall?.name }}</div>
        <div class="pickup-loc">
          <van-icon name="location-o" size="13" />
          <span>{{ cart.currentStall?.pickupLocation }}</span>
        </div>
        <div class="date-lock-note">
          如需更换档口或预约其他供餐日，请返回菜单重新挑选（禁止跨档口或跨日混单）。
          <button type="button" class="inline-link-btn" @click="router.push('/student')">
            返回菜单重选
          </button>
        </div>
      </div>

      <!-- 变价确认卡（409 PRICE_CHANGED：保留购物车与旧价，须学生主动确认） -->
      <div v-if="priceConflict" class="conflict-card price-conflict" role="alert">
        <div class="conflict-title">菜品价格已发生变化，请重新确认</div>
        <p class="conflict-desc">
          <strong>{{ priceConflict.itemName }}</strong> 当前菜单售价已由
          <span class="old-price tabular-nums">
            {{ formatFenToYuan(priceConflict.expectedUnitPriceFen) }}
          </span>
          调整为
          <strong class="new-price tabular-nums">
            {{ formatFenToYuan(priceConflict.currentUnitPriceFen) }}
          </strong>
          。系统已保留原购物车，确认新价格后将按最新价格重新试算时段。
        </p>
        <div class="conflict-actions">
          <button type="button" class="primary-btn small" @click="handleConfirmNewPrice">
            确认新价格并重新试算
          </button>
          <button type="button" class="secondary-btn small" @click="router.push('/student/cart')">
            返回购物车
          </button>
        </div>
      </div>

      <!-- 库存不足提示卡（409 MENU_SHORTAGE：明确告知剩余份数，不自动减量） -->
      <div v-if="shortageConflict" class="conflict-card shortage-conflict" role="alert">
        <div class="conflict-title">菜品当日剩余份数不足</div>
        <p class="conflict-desc">
          <strong>{{ shortageConflict.itemName }}</strong> 当前已选
          <strong>{{ shortageConflict.requestedQty }}</strong> 份，但服务端当前仅余
          <strong class="tabular-nums">{{ shortageConflict.availableQty }}</strong>
          份。系统不会自动修改您的份数，请前往购物车手动调减或移除。
        </p>
        <div class="conflict-actions">
          <button type="button" class="primary-btn small" @click="router.push('/student/cart')">
            去购物车调整份数
          </button>
        </div>
      </div>

      <!-- 停售/停用提示卡（409 MENU_UNAVAILABLE） -->
      <div v-if="unavailableConflict" class="conflict-card unavailable-conflict" role="alert">
        <div class="conflict-title">餐品已停售或制作规格已停用</div>
        <p class="conflict-desc">
          <strong>{{ unavailableConflict.itemName }}</strong> 当前已不可预约，请移除该餐品或返回菜单换餐。
        </p>
        <div class="conflict-actions">
          <button type="button" class="danger-outline-btn small" @click="handleRemoveUnavailableItem">
            从购物车移除
          </button>
          <button type="button" class="secondary-btn small" @click="router.push('/student')">
            返回菜单换餐
          </button>
        </div>
      </div>

      <!-- 时段变更/满额/停用/工位不可排提示与推荐替代时段 -->
      <div v-if="slotConflict" class="conflict-card slot-conflict" role="alert">
        <div class="conflict-title">原取餐时段不可提交，请重新选择</div>
        <p class="conflict-desc">{{ slotConflict.message }}</p>
        <div v-if="alternativeOffers.length > 0" class="alt-block">
          <div class="alt-label">同日可约推荐时段（点击选择，需您手动确认提交）：</div>
          <div class="alt-chips">
            <button
              v-for="alt in alternativeOffers"
              :key="alt.id"
              type="button"
              class="alt-chip tabular-nums"
              :disabled="!alt.offer?.canBook"
              @click="handlePickAlternativeSlot(alt.id)"
            >
              <template v-if="alt.offer">
                {{ formatTimeHM(alt.offer.slot.startAt) }} - {{ formatTimeHM(alt.offer.slot.endAt) }}
                （余 {{ alt.offer.slot.remaining }}）
              </template>
              <template v-else>时段 #{{ alt.id }}</template>
            </button>
          </div>
        </div>
        <div v-else class="alt-empty">当前供餐日暂未查到其他可整单排产的替代时段。</div>
      </div>

      <!-- 取餐时段试算结果列表 -->
      <div class="card">
        <div class="section-head">
          <span class="section-title">选择取餐时间段</span>
          <button
            type="button"
            class="refresh-link"
            :disabled="loadingOffers"
            @click="loadSlotOffers()"
          >
            {{ loadingOffers ? '试算中...' : '重新试算' }}
          </button>
        </div>
        <div class="trial-hint">
          试算仅依据当前余量与后厨工位排程判断可行性，不锁定名额；正式提交后才预留资源。
        </div>

        <div v-if="loadingOffers" class="slot-loading">正在按当前购物车向后厨工位试算可约时段...</div>
        <div v-else-if="offers.length === 0 && !priceConflict && !shortageConflict && !unavailableConflict" class="slot-empty">
          当前供餐日（{{ cart.serviceDate }}）暂无可预约时段，请返回菜单切换档口或日期。
        </div>
        <div v-else-if="offers.length > 0" class="slot-grid">
          <button
            v-for="offer in offers"
            :key="offer.slot.id"
            type="button"
            class="slot-card"
            :class="{
              active: selectedSlotId === offer.slot.id,
              disabled: !offer.canBook,
              'is-no-plan': !offer.canBook && offer.reasonCode === 'NO_PLAN',
            }"
            :disabled="!offer.canBook"
            @click="handleSelectOffer(offer)"
          >
            <div class="slot-time tabular-nums">
              {{ formatTimeHM(offer.slot.startAt) }} - {{ formatTimeHM(offer.slot.endAt) }}
            </div>
            <div v-if="offer.canBook" class="slot-status ok tabular-nums">
              余 {{ offer.slot.remaining }}/{{ offer.slot.quota }} 份 · 工位可排
            </div>
            <div v-else-if="offer.reasonCode === 'NO_PLAN'" class="slot-status warn">
              工位不可排（NO_PLAN）
            </div>
            <div v-else class="slot-status full">时段已满（SLOT_FULL）</div>
          </button>
        </div>
      </div>

      <!-- 餐品明细与整型分汇总 -->
      <div class="card">
        <div class="section-head">
          <span class="section-title">预约餐品明细</span>
          <span class="section-sub tabular-nums">共 {{ cart.totalCount }} 份</span>
        </div>
        <div class="item-list">
          <div v-for="entry in cart.items" :key="entry.menuItem.id" class="order-line">
            <div class="line-left">
              <span class="line-name">{{ entry.menuItem.name }}</span>
              <span class="line-spec">
                {{ entry.menuItem.specLabel }} · {{ formatFenToYuan(entry.menuItem.unitPriceFen) }}/份 ×{{
                  entry.quantity
                }}
              </span>
            </div>
            <strong class="line-price tabular-nums">
              {{ formatFenToYuan(entry.menuItem.unitPriceFen * entry.quantity) }}
            </strong>
          </div>
        </div>
        <div class="order-total-row">
          <span>订单总价（以服务端成交核算为准）</span>
          <strong class="order-total tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</strong>
        </div>
        <div class="no-pay-hint">
          本期（M2）提交预约将生成「待支付」预留单，暂不含在线支付通道。
        </div>
      </div>

      <div v-if="errorMessage" class="error-banner" role="alert">{{ errorMessage }}</div>

      <!-- 底部固定提交栏 -->
      <div class="submit-bar">
        <div class="submit-left">
          <div class="submit-label">
            {{
              selectedOffer
                ? `已选 ${formatTimeHM(selectedOffer.slot.startAt)}-${formatTimeHM(selectedOffer.slot.endAt)}`
                : '请先选择可约时段'
            }}
          </div>
          <div class="submit-total tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</div>
        </div>
        <button
          type="button"
          class="submit-btn"
          :disabled="
            submitting ||
            recovering ||
            Boolean(pendingCommand) ||
            !selectedOffer ||
            Boolean(priceConflict) ||
            Boolean(shortageConflict) ||
            Boolean(unavailableConflict)
          "
          @click="handleSubmitOrder"
        >
          {{ submitting ? '正在锁定名额...' : '确认预约并预留' }}
        </button>
      </div>
    </template>

    <!-- 预约成功回执内嵌的取消二次确认弹层 -->
    <div v-if="cancelModalOpen && createdOrder" class="modal-mask" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">确认取消本次预约？</div>
        <p class="modal-desc">
          取消订单 <strong>{{ createdOrder.orderNo }}</strong> 后，系统将立即释放菜品份数、取餐时段与工位名额；如后续重新预约，不保证原时段与原名额仍可用。
        </p>
        <div v-if="cancelModalError" class="modal-error" role="alert">{{ cancelModalError }}</div>
        <div class="modal-actions">
          <button type="button" class="secondary-btn small" @click="cancelModalOpen = false">
            暂不取消
          </button>
          <button
            type="button"
            class="danger-solid-btn small"
            :disabled="cancelSubmitting || cancelStale"
            @click="confirmCancelCreatedOrder"
          >
            {{ cancelStale ? '确认已失效，请关闭' : cancelSubmitting ? '取消中...' : '确认取消订单' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.checkout-page {
  padding: 12px 12px 136px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.card,
.empty-card,
.success-card,
.recovery-card {
  background: #ffffff;
  border-radius: 14px;
  padding: 14px;
  border: 1px solid #f0e9e0;
}

.empty-card {
  text-align: center;
  padding: 36px 18px;
}

.empty-title {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
}

.empty-desc {
  margin: 8px 0 18px;
  font-size: 13px;
  color: #7c726a;
  line-height: 1.6;
}

.pickup-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.self-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  background: #ecfdf3;
  color: #15803d;
  font-size: 11px;
  font-weight: 700;
}

.date-lock-tag {
  font-size: 12px;
  font-weight: 700;
  color: #9a3412;
  background: #fff7ed;
  padding: 2px 8px;
  border-radius: 6px;
}

.pickup-stall {
  font-size: 17px;
  font-weight: 800;
  color: #1f1916;
}

.pickup-loc {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  font-size: 13px;
  color: #5c524b;
}

.date-lock-note {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #ebe4db;
  font-size: 11.5px;
  color: #8a7f76;
  line-height: 1.5;
}

.inline-link-btn {
  border: none;
  background: transparent;
  color: #e85d26;
  font-size: 11.5px;
  font-weight: 700;
  padding: 0 4px;
  cursor: pointer;
}

.conflict-card {
  border-radius: 13px;
  padding: 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.price-conflict {
  background: #fffbeb;
  border: 1.5px solid #f59e0b;
}

.shortage-conflict,
.unavailable-conflict {
  background: #fef2f2;
  border: 1.5px solid #f87171;
}

.slot-conflict {
  background: #fff7ed;
  border: 1.5px solid #fb923c;
}

.conflict-title {
  font-size: 14px;
  font-weight: 800;
  color: #1f1916;
}

.conflict-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #4b423b;
}

.old-price {
  text-decoration: line-through;
  color: #8a7f76;
}

.new-price {
  color: #dc2626;
  font-size: 14px;
}

.conflict-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.alt-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.alt-label,
.alt-empty {
  font-size: 12px;
  color: #9a3412;
  font-weight: 600;
}

.alt-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.alt-chip {
  border: 1px solid #e85d26;
  background: #ffffff;
  color: #c2410c;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.alt-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.section-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}

.section-title {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.section-sub {
  font-size: 12px;
  color: #8a7f76;
}

.refresh-link {
  border: none;
  background: transparent;
  color: #e85d26;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.trial-hint {
  font-size: 11.5px;
  color: #8a7f76;
  margin-bottom: 10px;
  line-height: 1.4;
}

.slot-loading,
.slot-empty {
  padding: 18px 10px;
  text-align: center;
  font-size: 12.5px;
  color: #8a7f76;
  background: #faf7f2;
  border-radius: 10px;
}

.slot-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.slot-card {
  border: 1.5px solid #e6ded3;
  background: #ffffff;
  border-radius: 11px;
  padding: 10px 8px;
  text-align: left;
  cursor: pointer;
}

.slot-card.active {
  border-color: #e85d26;
  background: #fff5ef;
}

.slot-card.disabled {
  background: #f5f2ed;
  border-color: #ece6dd;
  cursor: not-allowed;
  opacity: 0.78;
}

.slot-time {
  font-size: 14px;
  font-weight: 800;
  color: #1f1916;
}

.slot-status {
  font-size: 11px;
  margin-top: 4px;
  font-weight: 600;
}

.slot-status.ok {
  color: #15803d;
}

.slot-status.warn {
  color: #b45309;
}

.slot-status.full {
  color: #dc2626;
}

.item-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.order-line {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.line-left {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.line-name {
  font-weight: 600;
  color: #1f1916;
}

.line-spec {
  font-size: 11.5px;
  color: #8a7f76;
}

.line-price {
  color: #1f1916;
  flex-shrink: 0;
}

.order-total-row {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #f2ece4;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  color: #5c524b;
}

.order-total {
  font-size: 20px;
  font-weight: 800;
  color: #d94816;
}

.no-pay-hint {
  margin-top: 8px;
  font-size: 11.5px;
  color: #6b7280;
  background: #f8fafc;
  padding: 7px 10px;
  border-radius: 8px;
}

.error-banner {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12.5px;
  line-height: 1.5;
}

.recovery-card {
  border: 1.5px solid #f59e0b;
  background: #fffbeb;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.recovery-title {
  font-size: 15px;
  font-weight: 800;
  color: #92400e;
}

.recovery-desc {
  margin: 0;
  font-size: 12.5px;
  color: #78350f;
  line-height: 1.5;
}

.recovery-meta {
  background: #ffffff;
  border-radius: 10px;
  padding: 10px;
  font-size: 12px;
  color: #4b423b;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.recovery-key {
  font-size: 11px;
  color: #8a7f76;
  word-break: break-all;
}

.recovery-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.success-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.success-head {
  text-align: center;
  padding-bottom: 10px;
  border-bottom: 1px dashed #ece5dc;
}

.success-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: #fff7ed;
  color: #c2410c;
  margin-bottom: 6px;
}

.success-badge.cancelled {
  background: #f1f5f9;
  color: #64748b;
}

.success-title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  color: #1f1916;
}

.success-order-no {
  font-size: 12px;
  color: #8a7f76;
  margin-top: 4px;
}

.hold-box {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hold-row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: #7c2d12;
}

.hold-timer {
  font-size: 17px;
  color: #d94816;
}

.hold-expired {
  font-size: 12.5px;
  color: #b45309;
}

.m2-honest-note {
  margin-top: 4px;
  font-size: 11.5px;
  color: #9a3412;
  line-height: 1.5;
}

.cancel-meta-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 12.5px;
  color: #475569;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.info-banner {
  border-radius: 10px;
  padding: 9px 11px;
  font-size: 12.5px;
}

.info-banner.success {
  background: #ecfdf3;
  border: 1px solid #bbf7d0;
  color: #15803d;
}

.info-banner.warn {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
}

.receipt-group {
  background: #faf7f2;
  border-radius: 11px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.receipt-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: #4b423b;
}

.receipt-row.total-line {
  padding-top: 6px;
  border-top: 1px solid #ece5dc;
  color: #d94816;
  font-size: 15px;
}

.success-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.primary-btn,
.secondary-btn,
.danger-outline-btn,
.danger-solid-btn,
.text-danger-btn {
  height: 40px;
  border-radius: 999px;
  font-size: 13.5px;
  font-weight: 700;
  padding: 0 18px;
  cursor: pointer;
}

.primary-btn.small,
.secondary-btn.small,
.danger-outline-btn.small,
.danger-solid-btn.small {
  height: 34px;
  font-size: 12.5px;
  padding: 0 14px;
}

.primary-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
}

.primary-btn:disabled {
  background: #c7bfb6;
  cursor: not-allowed;
}

.secondary-btn {
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #4b423b;
}

.danger-outline-btn {
  border: 1px solid #fca5a5;
  background: #ffffff;
  color: #dc2626;
}

.danger-solid-btn {
  border: none;
  background: #dc2626;
  color: #ffffff;
}

.danger-solid-btn:disabled {
  background: #cbd5e1;
  cursor: not-allowed;
}

.text-danger-btn {
  border: none;
  background: transparent;
  color: #9a3412;
  height: 32px;
  font-size: 12px;
}

.submit-bar {
  position: fixed;
  bottom: 58px;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  background: #ffffff;
  border-top: 1px solid #ece5dc;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  z-index: 35;
}

.submit-left {
  min-width: 0;
}

.submit-label {
  font-size: 11px;
  color: #8a7f76;
}

.submit-total {
  font-size: 20px;
  font-weight: 800;
  color: #d94816;
}

.submit-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  padding: 11px 20px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
}

.submit-btn:disabled {
  background: #c7bfb6;
  cursor: not-allowed;
}

.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(31, 25, 22, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  z-index: 60;
}

.modal-card {
  width: 100%;
  max-width: 340px;
  background: #ffffff;
  border-radius: 16px;
  padding: 18px;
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
