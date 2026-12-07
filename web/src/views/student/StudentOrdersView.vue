<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { studentApi } from '@/api/client'
import type { Order } from '@/types/api'
import { formatFenToYuan, formatTimeHM, ORDER_STATE_LABELS } from '@/utils/format'

const orders = ref<Order[]>([])

onMounted(async () => {
  const page = await studentApi.myOrders()
  orders.value = page.records
})
</script>

<template>
  <section class="orders-page">
    <div v-for="order in orders" :key="order.id" class="order-card">
      <div class="order-head">
        <strong>{{ order.stallName }}</strong>
        <van-tag type="primary">{{ ORDER_STATE_LABELS[order.state] }}</van-tag>
      </div>
      <div class="order-line">单号：{{ order.orderNo }}</div>
      <div class="order-line">
        取餐时段：{{ formatTimeHM(order.slot.startAt) }} - {{ formatTimeHM(order.slot.endAt) }}（{{ order.pickupLocation }}）
      </div>
      <div class="order-line">应付金额：{{ formatFenToYuan(order.totalFen) }}</div>
      <div v-if="order.pickupCode" class="pickup-code">取餐码：{{ order.pickupCode }}</div>
    </div>
  </section>
</template>

<style scoped>
.orders-page {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.order-card {
  background: #ffffff;
  border-radius: 10px;
  padding: 12px;
}

.order-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.order-line {
  font-size: 13px;
  color: #646566;
  margin-top: 4px;
}

.pickup-code {
  margin-top: 8px;
  padding: 6px 10px;
  background: #edf7ed;
  color: #07c160;
  border-radius: 6px;
  font-weight: 700;
  font-size: 15px;
}
</style>
