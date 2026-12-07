<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { publicApi, studentApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { Canteen, MenuItem, Order, Stall } from '@/types/api'
import { createIdempotencyKey, formatFenToYuan, formatTimeHM, getErrorReasonLabel } from '@/utils/format'

const SERVICE_DATE = '2026-12-07'
const keyword = ref('')
const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const menuItems = ref<MenuItem[]>([])
const lastOrder = ref<Order | null>(null)
const feedback = ref('')

onMounted(async () => {
  canteens.value = await publicApi.listCanteens()
  if (canteens.value.length > 0) {
    stalls.value = await publicApi.listStalls(canteens.value[0].id)
  }
  if (stalls.value.length > 0) {
    menuItems.value = await publicApi.getMenu(stalls.value[0].id, SERVICE_DATE)
  }
})

/**
 * 复现 dev_plan.md 与 openapi-v0.2.0.json 中的共享下单样例：
 * stallId="7", slotId="31", menuItemId="81", 2 份 × 1200 分 = 2400 分（¥24.00）
 */
async function submitSampleOrder(slotId: string) {
  feedback.value = ''
  try {
    const order = await studentApi.createOrder(
      {
        stallId: '7',
        slotId,
        items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
      },
      createIdempotencyKey('order'),
    )
    lastOrder.value = order
    feedback.value = `下单成功：单号 ${order.orderNo}，应付 ${formatFenToYuan(order.totalFen)}（${order.totalFen} 分），时段 ${formatTimeHM(order.slot.startAt)}-${formatTimeHM(order.slot.endAt)}`
  } catch (err) {
    if (err instanceof ApiError) {
      const alt = err.alternativeSlotIds?.length ? `，推荐时段 ID: ${err.alternativeSlotIds.join(', ')}` : ''
      feedback.value = `请求拦截 [${err.httpStatus} ${err.reason}]：${getErrorReasonLabel(err.reason)}（${err.message}${alt}）`
    } else {
      feedback.value = '下单失败'
    }
  }
}
</script>

<template>
  <section class="student-home">
    <van-search v-model="keyword" placeholder="搜索档口或菜品（支持匿名浏览）" shape="round" />

    <div class="section-card">
      <div class="section-title">当前档口（匿名浏览）</div>
      <div class="chip-row">
        <van-tag v-for="s in stalls" :key="s.id" type="primary" plain>
          #{{ s.id }} {{ s.name }} · {{ s.pickupLocation }}
        </van-tag>
      </div>
    </div>

    <div class="section-card">
      <div class="section-title">当日菜单（{{ SERVICE_DATE }}）</div>
      <div v-for="item in menuItems" :key="item.id" class="menu-row">
        <div class="menu-info">
          <div class="menu-name">
            {{ item.name }} <span class="menu-spec">({{ item.specLabel }})</span>
          </div>
          <div class="menu-desc">{{ item.description }}</div>
          <div class="menu-meta">
            <span class="price">{{ formatFenToYuan(item.unitPriceFen) }}</span>
            <span>余量 {{ item.availableQty }}/{{ item.quota }}</span>
          </div>
        </div>
        <van-tag :type="item.availableQty > 0 ? 'success' : 'danger'">
          {{ item.availableQty > 0 ? '可预订' : '已售罄' }}
        </van-tag>
      </div>
    </div>

    <div class="section-card">
      <div class="section-title">M0 契约样例联调验证</div>
      <div class="demo-actions">
        <van-button type="primary" size="small" block @click="submitSampleOrder('31')">
          复现下单样例（档口7 / 时段31 / 2×1200分）
        </van-button>
        <van-button type="warning" size="small" block @click="submitSampleOrder('33')">
          复现工位排满冲突（409 NO_PLAN → 推荐32）
        </van-button>
      </div>
      <p v-if="feedback" class="feedback-box">{{ feedback }}</p>
      <p v-if="lastOrder" class="order-summary">
        最近生成订单状态：{{ lastOrder.state }} · 金额 {{ formatFenToYuan(lastOrder.totalFen) }}
      </p>
    </div>
  </section>
</template>

<style scoped>
.student-home {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-card {
  background: #ffffff;
  border-radius: 10px;
  padding: 12px;
}

.section-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 10px;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.menu-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  border-top: 1px solid #f2f3f5;
}

.menu-name {
  font-size: 14px;
  font-weight: 600;
}

.menu-spec {
  font-weight: 400;
  color: #646566;
}

.menu-desc {
  font-size: 12px;
  color: #969799;
  margin: 4px 0;
}

.menu-meta {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: #646566;
}

.price {
  color: #ee0a24;
  font-weight: 700;
}

.demo-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.feedback-box {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: #f2f3f5;
  font-size: 12px;
  line-height: 1.5;
}

.order-summary {
  margin: 6px 0 0;
  font-size: 12px;
  color: #07c160;
}
</style>
