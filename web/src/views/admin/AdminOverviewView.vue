<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { adminApi } from '@/api/client'
import type { Overview, PaymentException } from '@/types/api'
import {
  formatFenToYuan,
  PAYMENT_CHANNEL_LABELS,
  REFUND_STATE_LABELS,
} from '@/utils/format'

const overview = ref<Overview | null>(null)
const exceptions = ref<PaymentException[]>([])

onMounted(async () => {
  overview.value = await adminApi.getOverview('2026-12-07', '2026-12-07')
  const page = await adminApi.listPaymentExceptions()
  exceptions.value = page.records
})
</script>

<template>
  <section class="admin-overview">
    <div v-if="overview" class="metric-grid">
      <div class="metric-card">
        <div class="metric-label">预约总份数</div>
        <div class="metric-val">{{ overview.total.bookedPortions }}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">已取餐份数</div>
        <div class="metric-val">{{ overview.total.pickedUpPortions }}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">实收总额</div>
        <div class="metric-val">{{ formatFenToYuan(overview.total.paidFen) }}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">已退总额</div>
        <div class="metric-val">{{ formatFenToYuan(overview.total.refundedFen) }}</div>
      </div>
      <div class="metric-card">
        <div class="metric-label">净收总额</div>
        <div class="metric-val">{{ formatFenToYuan(overview.total.netFen) }}</div>
      </div>
    </div>

    <div class="panel-card">
      <h3 class="panel-title">异常资金与退款样例（对齐 GET /admin/payment-exceptions）</h3>
      <el-table :data="exceptions" border stripe>
        <el-table-column prop="stallName" label="档口" width="140" />
        <el-table-column prop="orderNo" label="订单号" width="180" />
        <el-table-column label="渠道" width="140">
          <template #default="{ row }">{{ PAYMENT_CHANNEL_LABELS[row.channel as 'WECHAT' | 'ALIPAY'] }}</template>
        </el-table-column>
        <el-table-column label="金额" width="120">
          <template #default="{ row }">{{ formatFenToYuan(row.amountFen) }}</template>
        </el-table-column>
        <el-table-column label="退款状态" width="120">
          <template #default="{ row }">
            <el-tag size="small" type="warning">
              {{ row.refundState ? REFUND_STATE_LABELS[row.refundState as 'PENDING' | 'SUCCEEDED' | 'FAILED'] : '无退款' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="reason" label="异常原因" />
      </el-table>
    </div>
  </section>
</template>

<style scoped>
.admin-overview {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
}

.metric-card {
  background: #ffffff;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 14px;
}

.metric-label {
  font-size: 12px;
  color: #909399;
}

.metric-val {
  margin-top: 6px;
  font-size: 22px;
  font-weight: 700;
}

.panel-card {
  background: #ffffff;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 16px;
}

.panel-title {
  margin: 0 0 12px;
  font-size: 15px;
}
</style>
