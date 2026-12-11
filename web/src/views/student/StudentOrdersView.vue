<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { isFutureMockEnabled, studentApi } from '@/api/client'
import { useSessionStore } from '@/stores/session'
import type { Order, OrderState } from '@/types/api'
import {
  createIdempotencyKey,
  formatDateTimeHM,
  formatFenToYuan,
  formatTimeHM,
  ORDER_STATE_LABELS,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_STATE_LABELS,
  REFUND_STATE_LABELS,
} from '@/utils/format'

type TabKey = 'ALL' | 'ACTIVE' | 'READY' | 'DONE'

const session = useSessionStore()
const activeFilter = ref<TabKey>('ALL')
const orders = ref<Order[]>([])
const loading = ref(false)
const detailOrder = ref<Order | null>(null)
const showDetail = ref(false)
const noticeText = ref('')

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'ALL', label: '全部订单' },
  { key: 'ACTIVE', label: '待付/制作中' },
  { key: 'READY', label: '待取餐' },
  { key: 'DONE', label: '已完成/取消' },
]

const filteredOrders = computed(() => {
  if (activeFilter.value === 'ALL') return orders.value
  if (activeFilter.value === 'READY') {
    return orders.value.filter((o) => o.state === 'READY')
  }
  if (activeFilter.value === 'ACTIVE') {
    return orders.value.filter(
      (o) =>
        o.state === 'PENDING_PAYMENT' ||
        o.state === 'PENDING_PREP' ||
        o.state === 'PREPARING',
    )
  }
  return orders.value.filter((o) => o.state === 'PICKED_UP' || o.state === 'CANCELLED')
})

function stateBadgeClass(state: OrderState): string {
  switch (state) {
    case 'READY':
      return 'badge-ready'
    case 'PREPARING':
      return 'badge-preparing'
    case 'PENDING_PREP':
      return 'badge-pending'
    case 'PENDING_PAYMENT':
      return 'badge-pay'
    case 'PICKED_UP':
      return 'badge-done'
    default:
      return 'badge-cancel'
  }
}

function formatPickupCode(code?: string): string {
  if (!code) return ''
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
}

async function loadOrders() {
  loading.value = true
  try {
    const page = await studentApi.myOrders()
    orders.value = page.records
  } catch (err) {
    orders.value = []
    noticeText.value = err instanceof Error ? err.message : '加载订单失败'
  } finally {
    loading.value = false
  }
}

function openDetail(order: Order) {
  detailOrder.value = order
  showDetail.value = true
}

async function handlePayNow(order: Order) {
  noticeText.value = ''
  try {
    await studentApi.createPayment(
      order.id,
      'WECHAT',
      createIdempotencyKey(`order-pay-${order.id}`),
    )
    noticeText.value = `订单 ${order.orderNo} 已模拟完成支付，已进入后厨待备餐队列`
    await loadOrders()
    if (detailOrder.value?.id === order.id) {
      detailOrder.value = orders.value.find((o) => o.id === order.id) ?? null
    }
  } catch (err) {
    noticeText.value = err instanceof Error ? err.message : '支付失败'
  }
}

async function handleCancel(order: Order) {
  noticeText.value = ''
  try {
    await studentApi.cancelMyOrder(
      order.id,
      order.version,
      createIdempotencyKey(`order-cancel-${order.id}`),
    )
    noticeText.value = `订单 ${order.orderNo} 已取消，已释放原名额${order.payments.some((p) => p.state === 'SUCCEEDED') ? '并发起原路退款' : ''}`
    await loadOrders()
    if (detailOrder.value?.id === order.id) {
      detailOrder.value = orders.value.find((o) => o.id === order.id) ?? null
    }
  } catch (err) {
    noticeText.value = err instanceof Error ? err.message : '取消失败'
  }
}

onMounted(loadOrders)
</script>

<template>
  <section class="orders-page">
    <div v-if="session.account" class="account-strip">
      <span>当前登录学号：<strong>{{ session.account.loginName }}</strong></span>
      <span class="strip-tag">窗口凭码自提</span>
    </div>

    <div v-if="isFutureMockEnabled" class="stage-banner" role="note">
      M1 阶段提示：当前订单列表与状态流转展示契约演示数据，真实订单履约将在 M2/M3 阶段接入。
    </div>

    <div class="filter-tabs" role="tablist">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="filter-tab"
        :class="{ active: activeFilter === tab.key }"
        @click="activeFilter = tab.key"
      >
        {{ tab.label }}
      </button>
    </div>

    <div v-if="noticeText" class="notice-banner">{{ noticeText }}</div>

    <div v-if="loading" class="empty-state">正在加载订单记录...</div>
    <div v-else-if="filteredOrders.length === 0" class="empty-state">当前分类暂无订单</div>

    <article v-for="order in filteredOrders" :key="order.id" class="order-card">
      <div class="card-head">
        <div class="stall-head">
          <strong class="stall-name">{{ order.stallName }}</strong>
          <span class="window-loc">{{ order.pickupLocation }}</span>
        </div>
        <span class="state-badge" :class="stateBadgeClass(order.state)">
          {{ ORDER_STATE_LABELS[order.state] }}
        </span>
      </div>

      <!-- 醒目取餐时段条 + 延误/超时提示 -->
      <div class="slot-strip">
        <div class="slot-strip-main tabular-nums">
          <van-icon name="clock-o" size="14" color="#e85d26" />
          <span>
            取餐时段 {{ order.slot.serviceDate }} {{ formatTimeHM(order.slot.startAt) }} -
            {{ formatTimeHM(order.slot.endAt) }}
          </span>
        </div>
        <div class="flag-group">
          <span v-if="order.delayed" class="flag-pill warn">预计延误</span>
          <span v-if="order.pickupOverdue" class="flag-pill danger">取餐超时</span>
        </div>
      </div>

      <!-- 待取餐高亮取餐码凭证 -->
      <div v-if="order.state === 'READY' && order.pickupCode" class="pickup-voucher">
        <div>
          <div class="voucher-label">窗口取餐码（向档口员工出示）</div>
          <div class="voucher-code tabular-nums">{{ formatPickupCode(order.pickupCode) }}</div>
        </div>
        <span class="voucher-tip">已备齐</span>
      </div>

      <!-- 菜品明细预览 -->
      <div class="order-items-box" @click="openDetail(order)">
        <div v-for="item in order.items" :key="item.id" class="item-line">
          <span class="item-title">{{ item.name }}（{{ item.specLabel }}）</span>
          <span class="item-qty tabular-nums">× {{ item.quantity }}</span>
        </div>
      </div>

      <div class="card-foot">
        <div class="amount-block tabular-nums">
          <span class="order-no-small">尾号 #{{ order.orderNo.slice(-4) }}</span>
          <strong class="order-total">{{ formatFenToYuan(order.totalFen) }}</strong>
        </div>

        <div class="btn-group">
          <button
            v-if="order.state === 'PENDING_PAYMENT' || order.state === 'PENDING_PREP'"
            type="button"
            class="btn-outline"
            @click="handleCancel(order)"
          >
            取消订单
          </button>
          <button
            v-if="order.state === 'PENDING_PAYMENT'"
            type="button"
            class="btn-primary"
            @click="handlePayNow(order)"
          >
            立即支付
          </button>
          <button type="button" class="btn-ghost" @click="openDetail(order)">
            订单详情
          </button>
        </div>
      </div>
    </article>

    <!-- 订单详情底部抽屉 -->
    <van-popup
      v-model:show="showDetail"
      position="bottom"
      round
      :style="{ maxWidth: '430px', left: '50%', transform: 'translateX(-50%)', maxHeight: '82vh' }"
    >
      <div v-if="detailOrder" class="detail-sheet">
        <div class="sheet-head">
          <div>
            <div class="sheet-title">{{ detailOrder.stallName }}</div>
            <div class="sheet-sub">{{ detailOrder.pickupLocation }}</div>
          </div>
          <span class="state-badge" :class="stateBadgeClass(detailOrder.state)">
            {{ ORDER_STATE_LABELS[detailOrder.state] }}
          </span>
        </div>

        <div v-if="detailOrder.state === 'READY' && detailOrder.pickupCode" class="pickup-voucher">
          <div>
            <div class="voucher-label">取餐核销短码</div>
            <div class="voucher-code tabular-nums">
              {{ formatPickupCode(detailOrder.pickupCode) }}
            </div>
          </div>
          <span class="voucher-tip">凭码领取</span>
        </div>

        <div class="sheet-section">
          <div class="sheet-sec-title">餐品明细</div>
          <div v-for="item in detailOrder.items" :key="item.id" class="sheet-row">
            <span>{{ item.name }}（{{ item.specLabel }}）× {{ item.quantity }}</span>
            <strong class="tabular-nums">{{ formatFenToYuan(item.lineAmountFen) }}</strong>
          </div>
          <div class="sheet-row total">
            <span>实付/应付总额</span>
            <strong class="tabular-nums">{{ formatFenToYuan(detailOrder.totalFen) }}</strong>
          </div>
        </div>

        <div class="sheet-section">
          <div class="sheet-sec-title">履约信息</div>
          <div class="sheet-row">
            <span>订单编号</span>
            <span class="tabular-nums">{{ detailOrder.orderNo }}</span>
          </div>
          <div class="sheet-row">
            <span>预约取餐</span>
            <span class="tabular-nums">
              {{ detailOrder.slot.serviceDate }} {{ formatTimeHM(detailOrder.slot.startAt) }} -
              {{ formatTimeHM(detailOrder.slot.endAt) }}
            </span>
          </div>
          <div class="sheet-row">
            <span>下单时刻</span>
            <span class="tabular-nums">{{ formatDateTimeHM(detailOrder.createdAt) }}</span>
          </div>
          <div v-if="detailOrder.startedAt" class="sheet-row">
            <span>后厨开工</span>
            <span class="tabular-nums">{{ formatDateTimeHM(detailOrder.startedAt) }}</span>
          </div>
          <div v-if="detailOrder.readyAt" class="sheet-row">
            <span>整单备齐</span>
            <span class="tabular-nums">{{ formatDateTimeHM(detailOrder.readyAt) }}</span>
          </div>
          <div v-if="detailOrder.pickedUpAt" class="sheet-row">
            <span>核销领取</span>
            <span class="tabular-nums">{{ formatDateTimeHM(detailOrder.pickedUpAt) }}</span>
          </div>
        </div>

        <div v-if="detailOrder.payments.length > 0" class="sheet-section">
          <div class="sheet-sec-title">支付与退款记录</div>
          <div v-for="pay in detailOrder.payments" :key="pay.id" class="sheet-row">
            <span>{{ PAYMENT_CHANNEL_LABELS[pay.channel] }}</span>
            <span class="tabular-nums">
              {{ formatFenToYuan(pay.amountFen) }} · {{ PAYMENT_STATE_LABELS[pay.state] }}
            </span>
          </div>
          <div v-for="refItem in detailOrder.refunds" :key="refItem.id" class="sheet-row refund">
            <span>原路退款 #{{ refItem.id }}</span>
            <span class="tabular-nums">
              {{ formatFenToYuan(refItem.amountFen) }} · {{ REFUND_STATE_LABELS[refItem.state] }}
            </span>
          </div>
        </div>

        <button type="button" class="close-sheet-btn" @click="showDetail = false">关闭</button>
      </div>
    </van-popup>
  </section>
</template>

<style scoped>
.orders-page {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.account-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #ffffff;
  border: 1px solid #f0e9e0;
  border-radius: 11px;
  padding: 9px 12px;
  font-size: 12.5px;
  color: #4b423b;
}

.strip-tag {
  font-size: 11px;
  font-weight: 700;
  color: #15803d;
  background: #ecfdf3;
  padding: 2px 8px;
  border-radius: 999px;
}

.stage-banner {
  padding: 9px 12px;
  border-radius: 10px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
  font-size: 12px;
  line-height: 1.5;
  font-weight: 600;
}

.filter-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  background: #f2ece3;
  padding: 4px;
  border-radius: 12px;
}

.filter-tab {
  border: none;
  background: transparent;
  color: #6b6159;
  font-size: 12px;
  font-weight: 600;
  padding: 7px 4px;
  border-radius: 9px;
  cursor: pointer;
}

.filter-tab.active {
  background: #ffffff;
  color: #1f1916;
  font-weight: 700;
  box-shadow: 0 1px 3px rgba(31, 25, 22, 0.08);
}

.notice-banner {
  padding: 9px 12px;
  border-radius: 10px;
  background: #ecfdf3;
  border: 1px solid #bbf7d0;
  color: #15803d;
  font-size: 12px;
  font-weight: 600;
}

.empty-state {
  background: #ffffff;
  border-radius: 14px;
  padding: 40px 16px;
  text-align: center;
  font-size: 13px;
  color: #8a7f76;
}

.order-card {
  background: #ffffff;
  border-radius: 14px;
  padding: 14px;
  border: 1px solid #f0e9e0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.stall-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stall-name {
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
}

.window-loc {
  font-size: 11px;
  color: #8a7f76;
}

.state-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  flex-shrink: 0;
}

.badge-ready {
  background: #dcfce7;
  color: #15803d;
}

.badge-preparing {
  background: #e0f2fe;
  color: #0369a1;
}

.badge-pending {
  background: #fef3c7;
  color: #b45309;
}

.badge-pay {
  background: #ffedd5;
  color: #c2410c;
}

.badge-done {
  background: #f1f5f9;
  color: #475569;
}

.badge-cancel {
  background: #fee2e2;
  color: #b91c1c;
}

.slot-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
  background: #faf7f2;
  border-radius: 9px;
  padding: 7px 10px;
}

.slot-strip-main {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: #3d3530;
}

.flag-group {
  display: flex;
  gap: 4px;
}

.flag-pill {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 5px;
}

.flag-pill.warn {
  background: #fef3c7;
  color: #b45309;
}

.flag-pill.danger {
  background: #fee2e2;
  color: #b91c1c;
}

.pickup-voucher {
  background: #ecfdf3;
  border: 1.5px dashed #22c55e;
  border-radius: 12px;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.voucher-label {
  font-size: 11px;
  color: #166534;
}

.voucher-code {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: 2px;
  color: #14532d;
  line-height: 1.25;
}

.voucher-tip {
  background: #15803d;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
}

.order-items-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  cursor: pointer;
}

.item-line {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: #4b423b;
}

.item-qty {
  font-weight: 700;
  color: #1f1916;
}

.card-foot {
  padding-top: 10px;
  border-top: 1px solid #f2ece4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.amount-block {
  display: flex;
  flex-direction: column;
}

.order-no-small {
  font-size: 11px;
  color: #9b8f86;
}

.order-total {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
}

.btn-group {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.btn-outline,
.btn-ghost,
.btn-primary {
  font-size: 12px;
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
}

.btn-outline {
  border: 1px solid #e6ded3;
  background: #ffffff;
  color: #625850;
}

.btn-ghost {
  border: 1px solid #ece5dc;
  background: #faf7f2;
  color: #1f1916;
}

.btn-primary {
  border: none;
  background: #e85d26;
  color: #ffffff;
}

.detail-sheet {
  padding: 18px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sheet-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}

.sheet-title {
  font-size: 17px;
  font-weight: 800;
  color: #1f1916;
}

.sheet-sub {
  font-size: 12px;
  color: #8a7f76;
  margin-top: 2px;
}

.sheet-section {
  background: #faf7f2;
  border-radius: 12px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sheet-sec-title {
  font-size: 12px;
  font-weight: 700;
  color: #8a7f76;
  margin-bottom: 2px;
}

.sheet-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: #3d3530;
}

.sheet-row.total {
  padding-top: 8px;
  border-top: 1px solid #e9e2d8;
  font-weight: 700;
  color: #d94816;
}

.sheet-row.refund {
  color: #b45309;
}

.close-sheet-btn {
  width: 100%;
  height: 42px;
  border: none;
  border-radius: 999px;
  background: #1f1916;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}
</style>
