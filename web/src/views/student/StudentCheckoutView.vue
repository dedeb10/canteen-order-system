<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { isFutureMockEnabled, publicApi, studentApi } from '@/api/client'
import { ApiError } from '@/api/http'
import { useCartStore } from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import type { Order, PaymentChannel, SlotOffer } from '@/types/api'
import {
  createIdempotencyKey,
  DEFAULT_SERVICE_DATE,
  formatFenToYuan,
  formatTimeHM,
  getDefaultServiceDate,
  getErrorReasonLabel,
  getShanghaiDateString,
  PAYMENT_CHANNEL_LABELS,
} from '@/utils/format'

const router = useRouter()
const cart = useCartStore()
const session = useSessionStore()

const firstDate = getDefaultServiceDate(isFutureMockEnabled)
const secondDate = isFutureMockEnabled ? '2026-12-08' : getShanghaiDateString(1)

const serviceDates = [
  { value: firstDate, label: `今天 ${firstDate.slice(5)}`, desc: '午间供餐' },
  { value: secondDate, label: `明天 ${secondDate.slice(5)}`, desc: '提前预约' },
]

const selectedDate = ref(firstDate)
const offers = ref<SlotOffer[]>([])
const selectedSlotId = ref('')
const paymentChannel = ref<PaymentChannel>('WECHAT')
const loadingSlots = ref(false)
const submitting = ref(false)
const errorText = ref('')
const alternativeSlots = ref<string[]>([])
const createdOrder = ref<Order | null>(null)
const showPaySheet = ref(false)
const paying = ref(false)

const selectedOffer = computed(
  () => offers.value.find((o) => o.slot.id === selectedSlotId.value) ?? null,
)

async function ensureDemoCartIfEmpty() {
  if (cart.items.length > 0 && cart.currentStall) return
  const canteens = await publicApi.listCanteens()
  if (!canteens.length) return
  const stalls = await publicApi.listStalls(canteens[0].id)
  const targetStall = stalls.find((s) => s.id === '7') ?? stalls[0]
  if (!targetStall) return
  const menu = await publicApi.getMenu(targetStall.id, selectedDate.value)
  const sample = menu.find((m) => m.id === '81') ?? menu.find((m) => m.availableQty > 0)
  if (sample) {
    cart.addItem(sample, targetStall, 2)
  }
}

async function fetchSlotOffers() {
  if (!cart.currentStall || cart.items.length === 0) return
  loadingSlots.value = true
  errorText.value = ''
  alternativeSlots.value = []
  try {
    offers.value = await studentApi.slotOffers({
      stallId: cart.currentStall.id,
      serviceDate: selectedDate.value,
      items: cart.items.map((e) => ({ menuItemId: e.menuItem.id, quantity: e.quantity })),
    })
    const firstValid = offers.value.find((o) => o.canBook)
    selectedSlotId.value = firstValid?.slot.id ?? ''
  } catch (err) {
    offers.value = []
    selectedSlotId.value = ''
    errorText.value = err instanceof Error ? err.message : '时段试算失败'
  } finally {
    loadingSlots.value = false
  }
}

function selectDate(date: string) {
  if (selectedDate.value === date) return
  selectedDate.value = date
  fetchSlotOffers()
}

function handlePickSlot(offer: SlotOffer) {
  errorText.value = ''
  alternativeSlots.value = []
  if (!offer.canBook) {
    // 清晰告知学生为何不可约：工位排满 vs 时段配额已满
    const reason = offer.reasonCode ? getErrorReasonLabel(offer.reasonCode) : '该时段暂不可约'
    errorText.value = `${formatTimeHM(offer.slot.startAt)}-${formatTimeHM(offer.slot.endAt)} 不可预约：${reason}`
    if (offer.reasonCode === 'NO_PLAN') {
      alternativeSlots.value = offers.value
        .filter((o) => o.canBook)
        .map((o) => o.slot.id)
    }
    return
  }
  selectedSlotId.value = offer.slot.id
}

function chooseAlternative(slotId: string) {
  selectedSlotId.value = slotId
  errorText.value = ''
  alternativeSlots.value = []
}

async function submitOrder() {
  if (!cart.currentStall || cart.items.length === 0) return
  if (!selectedSlotId.value) {
    errorText.value = '请先选择一个可预约的取餐时间段'
    return
  }
  submitting.value = true
  errorText.value = ''
  alternativeSlots.value = []
  try {
    const order = await studentApi.createOrder(
      {
        stallId: cart.currentStall.id,
        slotId: selectedSlotId.value,
        items: cart.items.map((e) => ({
          menuItemId: e.menuItem.id,
          quantity: e.quantity,
          expectedUnitPriceFen: e.menuItem.unitPriceFen,
        })),
      },
      createIdempotencyKey('student-order'),
    )
    createdOrder.value = order
    showPaySheet.value = true
  } catch (err) {
    if (err instanceof ApiError) {
      errorText.value = `${getErrorReasonLabel(err.reason)}（${err.message}）`
      alternativeSlots.value = err.alternativeSlotIds ?? []
    } else {
      errorText.value = '创建预约订单失败'
    }
  } finally {
    submitting.value = false
  }
}

async function confirmMockPayment() {
  if (!createdOrder.value) return
  paying.value = true
  try {
    await studentApi.createPayment(
      createdOrder.value.id,
      paymentChannel.value,
      createIdempotencyKey(`pay-${createdOrder.value.id}`),
    )
    cart.clear()
    showPaySheet.value = false
    router.replace('/student/orders')
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : '支付发起失败'
  } finally {
    paying.value = false
  }
}

function goOrdersWithoutPaying() {
  cart.clear()
  showPaySheet.value = false
  router.replace('/student/orders')
}

onMounted(async () => {
  await session.ensureInitialized()
  await ensureDemoCartIfEmpty()
  await fetchSlotOffers()
})
</script>

<template>
  <section class="checkout-page">
    <div v-if="isFutureMockEnabled" class="stage-banner" role="note">
      M1 阶段提示：当前时段试算、下单与模拟支付使用契约演示数据，真实预订与支付将在 M2/M3 阶段接入。
    </div>

    <!-- 取餐档口信息卡片（严守自提场景，无配送地址/配送费/骑手） -->
    <div class="card pickup-card">
      <div class="pickup-badge-row">
        <span class="self-pickup-badge">食堂窗口自提</span>
        <span class="account-chip">
          学号：{{ session.account?.loginName || '未登录' }}
        </span>
      </div>
      <div class="pickup-stall-name">{{ cart.currentStall?.name || '川湘小炒档' }}</div>
      <div class="pickup-stall-loc">
        <van-icon name="location-o" size="14" color="#e85d26" />
        <span>{{ cart.currentStall?.pickupLocation || '一食堂二楼 7 号窗' }}</span>
      </div>
      <div class="pickup-tip">
        整单将在预约窗口起点前配齐，请按时到档口亮取餐码核销。
      </div>
    </div>

    <!-- 取餐日期选择 -->
    <div class="card">
      <div class="section-head">
        <h3>取餐日期</h3>
        <span class="section-sub">按供餐日排程</span>
      </div>
      <div class="date-grid">
        <button
          v-for="d in serviceDates"
          :key="d.value"
          type="button"
          class="date-tile"
          :class="{ active: selectedDate === d.value }"
          @click="selectDate(d.value)"
        >
          <strong>{{ d.label }}</strong>
          <span>{{ d.desc }}</span>
        </button>
      </div>
    </div>

    <!-- 取餐时间段试算网格 -->
    <div class="card">
      <div class="section-head">
        <h3>选择取餐时间段</h3>
        <span class="section-sub">实时核验时段与工位产能</span>
      </div>

      <div v-if="loadingSlots" class="slot-loading">正在核验工位排程可行性...</div>

      <div v-else-if="offers.length === 0" class="slot-empty">
        当前供餐日（{{ selectedDate }}）暂无可预约时段，请切换供餐日或档口
      </div>

      <div v-else class="slot-grid">
        <button
          v-for="offer in offers"
          :key="offer.slot.id"
          type="button"
          class="slot-tile"
          :class="{
            active: offer.canBook && selectedSlotId === offer.slot.id,
            unavailable: !offer.canBook,
          }"
          @click="handlePickSlot(offer)"
        >
          <div class="slot-time tabular-nums">
            {{ formatTimeHM(offer.slot.startAt) }} - {{ formatTimeHM(offer.slot.endAt) }}
          </div>
          <div v-if="offer.canBook" class="slot-status ok tabular-nums">
            可预约 · 剩 {{ offer.slot.remaining }} 份
          </div>
          <div v-else class="slot-status blocked">
            {{ offer.reasonCode === 'NO_PLAN' ? '工位排满' : '时段已满' }}
          </div>
        </button>
      </div>

      <div v-if="errorText" class="conflict-alert">
        <div>{{ errorText }}</div>
        <div v-if="alternativeSlots.length > 0" class="alt-row">
          <span>推荐改约：</span>
          <button
            v-for="altId in alternativeSlots"
            :key="altId"
            type="button"
            class="alt-chip"
            @click="chooseAlternative(altId)"
          >
            {{
              offers.find((o) => o.slot.id === altId)
                ? `${formatTimeHM(offers.find((o) => o.slot.id === altId)?.slot.startAt)}-${formatTimeHM(offers.find((o) => o.slot.id === altId)?.slot.endAt)}`
                : `时段 #${altId}`
            }}
          </button>
        </div>
      </div>
    </div>

    <!-- 餐品清单核对 -->
    <div class="card">
      <div class="section-head">
        <h3>餐品清单</h3>
        <span class="section-sub tabular-nums">共 {{ cart.totalCount }} 份</span>
      </div>
      <div class="order-items">
        <div v-for="entry in cart.items" :key="entry.menuItem.id" class="order-item-row">
          <img :src="entry.menuItem.imageUrl" :alt="entry.menuItem.name" class="mini-thumb" />
          <div class="order-item-info">
            <div class="order-item-name">{{ entry.menuItem.name }}</div>
            <div class="order-item-spec">{{ entry.menuItem.specLabel }} × {{ entry.quantity }}</div>
          </div>
          <div class="order-item-amount tabular-nums">
            {{ formatFenToYuan(entry.menuItem.unitPriceFen * entry.quantity) }}
          </div>
        </div>
      </div>
    </div>

    <!-- 支付渠道选择（微信 H5 / 支付宝手机网站支付） -->
    <div class="card">
      <div class="section-head">
        <h3>支付方式</h3>
        <span class="section-sub">食堂统一收款</span>
      </div>
      <div class="pay-options">
        <button
          type="button"
          class="pay-option"
          :class="{ active: paymentChannel === 'WECHAT' }"
          @click="paymentChannel = 'WECHAT'"
        >
          <span class="pay-dot wechat" />
          <div class="pay-meta">
            <strong>微信支付 H5</strong>
            <span>移动端浏览器拉起微信付款</span>
          </div>
          <span class="radio-ring" :class="{ checked: paymentChannel === 'WECHAT' }" />
        </button>

        <button
          type="button"
          class="pay-option"
          :class="{ active: paymentChannel === 'ALIPAY' }"
          @click="paymentChannel = 'ALIPAY'"
        >
          <span class="pay-dot alipay" />
          <div class="pay-meta">
            <strong>支付宝手机网站支付</strong>
            <span>手机浏览器安全收银台</span>
          </div>
          <span class="radio-ring" :class="{ checked: paymentChannel === 'ALIPAY' }" />
        </button>
      </div>
    </div>

    <!-- 底部确认提交栏 -->
    <div class="submit-bar">
      <div class="submit-meta">
        <div class="submit-price tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</div>
        <div class="submit-slot tabular-nums">
          {{
            selectedOffer
              ? `${selectedDate} ${formatTimeHM(selectedOffer.slot.startAt)}-${formatTimeHM(selectedOffer.slot.endAt)} 取餐`
              : '请选择可约时段'
          }}
        </div>
      </div>
      <button
        type="button"
        class="submit-btn"
        :disabled="submitting || !selectedSlotId || cart.items.length === 0"
        @click="submitOrder"
      >
        {{ submitting ? '锁定名额中...' : '确认预约' }}
      </button>
    </div>

    <!-- 模拟付款确认弹层 -->
    <van-popup
      v-model:show="showPaySheet"
      position="bottom"
      round
      :style="{ maxWidth: '430px', left: '50%', transform: 'translateX(-50%)' }"
    >
      <div v-if="createdOrder" class="pay-sheet">
        <div class="pay-sheet-title">名额与工位已预留（待支付）</div>
        <div class="pay-sheet-amount tabular-nums">
          {{ formatFenToYuan(createdOrder.totalFen) }}
        </div>
        <div class="pay-sheet-info">
          <div>订单编号：{{ createdOrder.orderNo }}</div>
          <div>取餐窗口：{{ createdOrder.stallName }} · {{ createdOrder.pickupLocation }}</div>
          <div>
            取餐时段：{{ formatTimeHM(createdOrder.slot.startAt) }} -
            {{ formatTimeHM(createdOrder.slot.endAt) }}
          </div>
          <div>预留截止：{{ formatTimeHM(createdOrder.holdUntil) }} 前未付款将自动释放名额</div>
          <div>支付渠道：{{ PAYMENT_CHANNEL_LABELS[paymentChannel] }}</div>
        </div>

        <div class="pay-sheet-actions">
          <button
            type="button"
            class="sheet-pay-btn"
            :disabled="paying"
            @click="confirmMockPayment"
          >
            {{ paying ? '确认入账中...' : `模拟${PAYMENT_CHANNEL_LABELS[paymentChannel]}完成付款` }}
          </button>
          <button type="button" class="sheet-later-btn" @click="goOrdersWithoutPaying">
            暂不支付，稍后在订单页付款
          </button>
        </div>
      </div>
    </van-popup>
  </section>
</template>

<style scoped>
.checkout-page {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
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

.card {
  background: #ffffff;
  border-radius: 14px;
  padding: 14px;
  border: 1px solid #f0e9e0;
}

.pickup-card {
  border-color: #f6d3c2;
  background: #fffaf7;
}

.pickup-badge-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.self-pickup-badge {
  background: #15803d;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
}

.account-chip {
  font-size: 11px;
  color: #7c726a;
  background: #f3ede4;
  padding: 3px 8px;
  border-radius: 999px;
}

.pickup-stall-name {
  font-size: 17px;
  font-weight: 800;
  color: #1f1916;
}

.pickup-stall-loc {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  color: #4b423b;
  font-weight: 600;
  margin-top: 4px;
}

.pickup-tip {
  margin-top: 8px;
  font-size: 12px;
  color: #8a7f76;
}

.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 10px;
}

.section-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.section-sub {
  font-size: 11px;
  color: #8a7f76;
}

.date-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.date-tile {
  border: 1.5px solid #e6ded3;
  background: #faf7f2;
  border-radius: 10px;
  padding: 10px 12px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 2px;
  cursor: pointer;
}

.date-tile strong {
  font-size: 13px;
  color: #1f1916;
}

.date-tile span {
  font-size: 11px;
  color: #8a7f76;
}

.date-tile.active {
  border-color: #e85d26;
  background: #fff5ef;
}

.slot-loading,
.slot-empty {
  padding: 18px 12px;
  text-align: center;
  font-size: 12px;
  color: #8a7f76;
  background: #faf7f2;
  border-radius: 10px;
}

.slot-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.slot-tile {
  border: 1.5px solid #e6ded3;
  background: #ffffff;
  border-radius: 10px;
  padding: 10px;
  text-align: left;
  cursor: pointer;
}

.slot-tile.active {
  border-color: #e85d26;
  background: #fff5ef;
}

.slot-tile.unavailable {
  background: #f6f3ef;
  border-style: dashed;
  color: #9b8f86;
}

.slot-time {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.slot-tile.unavailable .slot-time {
  color: #9b8f86;
}

.slot-status {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 600;
}

.slot-status.ok {
  color: #15803d;
}

.slot-status.blocked {
  color: #b45309;
}

.conflict-alert {
  margin-top: 10px;
  padding: 10px;
  border-radius: 10px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
  font-size: 12px;
  line-height: 1.5;
}

.alt-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.alt-chip {
  border: 1px solid #e85d26;
  background: #ffffff;
  color: #e85d26;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;
}

.order-items {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.order-item-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.mini-thumb {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
}

.order-item-info {
  flex: 1;
  min-width: 0;
}

.order-item-name {
  font-size: 13px;
  font-weight: 700;
  color: #1f1916;
}

.order-item-spec {
  font-size: 11px;
  color: #8a7f76;
  margin-top: 2px;
}

.order-item-amount {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.pay-options {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pay-option {
  border: 1.5px solid #e6ded3;
  background: #ffffff;
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  cursor: pointer;
}

.pay-option.active {
  border-color: #e85d26;
  background: #fff9f5;
}

.pay-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.pay-dot.wechat {
  background: #07c160;
}

.pay-dot.alipay {
  background: #1677ff;
}

.pay-meta {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pay-meta strong {
  font-size: 13px;
  color: #1f1916;
}

.pay-meta span {
  font-size: 11px;
  color: #8a7f76;
}

.radio-ring {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid #d1c7bc;
  position: relative;
}

.radio-ring.checked {
  border-color: #e85d26;
}

.radio-ring.checked::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: #e85d26;
}

.submit-bar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  background: #ffffff;
  border-top: 1px solid #ece5dc;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  z-index: 40;
}

.submit-price {
  font-size: 20px;
  font-weight: 800;
  color: #d94816;
  line-height: 1.2;
}

.submit-slot {
  font-size: 11px;
  color: #7c726a;
  margin-top: 2px;
}

.submit-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  padding: 12px 24px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
}

.submit-btn:disabled {
  background: #c7bfb6;
  cursor: not-allowed;
}

.pay-sheet {
  padding: 20px 18px 24px;
}

.pay-sheet-title {
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
  text-align: center;
}

.pay-sheet-amount {
  font-size: 30px;
  font-weight: 800;
  color: #d94816;
  text-align: center;
  margin: 10px 0 14px;
}

.pay-sheet-info {
  background: #faf7f2;
  border-radius: 12px;
  padding: 12px;
  font-size: 12px;
  color: #5c524b;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pay-sheet-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 16px;
}

.sheet-pay-btn {
  width: 100%;
  height: 44px;
  border: none;
  border-radius: 999px;
  background: #15803d;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.sheet-later-btn {
  width: 100%;
  height: 40px;
  border: 1px solid #e6ded3;
  border-radius: 999px;
  background: #ffffff;
  color: #625850;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
</style>
