<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { adminApi, isFutureMockEnabled } from '@/api/client'
import type { PaymentChannel, PaymentException, PaymentState, RefundState } from '@/types/api'
import {
  createIdempotencyKey,
  formatDateTimeHM,
  formatFenToYuan,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_STATE_LABELS,
  REFUND_STATE_LABELS,
} from '@/utils/format'

const records = ref<PaymentException[]>([])
const feedback = ref('')

async function loadExceptions() {
  const page = await adminApi.listPaymentExceptions()
  records.value = page.records
}

async function handleReconcile(row: PaymentException) {
  if (!row.refundId) return
  await adminApi.reconcileRefund(
    row.refundId,
    '管理员核实渠道退款结果',
    createIdempotencyKey(`reconcile-${row.refundId}`),
  )
  feedback.value = `退款单 ${row.refundId}（订单 ${row.orderNo}）已完成渠道核实并更新为「退款成功」`
  await loadExceptions()
}

onMounted(loadExceptions)
</script>

<template>
  <section class="admin-page">
    <el-alert
      v-if="isFutureMockEnabled"
      title="M1 阶段提示：异常资金与退款查证功能属于 M3 支付对账模块，当前页面展示契约演示数据。"
      type="info"
      show-icon
      :closable="false"
    />

    <el-alert v-if="feedback" :title="feedback" type="success" show-icon closable />

    <div class="table-card">
      <div class="panel-head">
        <div>
          <h3>异常资金与跨渠道重复扣款台账</h3>
          <p>支持查看档口、订单号、渠道、实收金额与原路退款状态，并对待处理退款执行安全查证</p>
        </div>
        <el-button @click="loadExceptions">刷新台账</el-button>
      </div>

      <el-table :data="records" stripe>
        <el-table-column prop="stallName" label="所属档口" width="140" />
        <el-table-column prop="orderNo" label="订单编号" width="175" />
        <el-table-column label="支付渠道" width="145">
          <template #default="{ row }">
            {{ PAYMENT_CHANNEL_LABELS[row.channel as PaymentChannel] }}
          </template>
        </el-table-column>
        <el-table-column label="交易金额" width="110" align="right">
          <template #default="{ row }">
            <strong class="tabular-nums">{{ formatFenToYuan(row.amountFen) }}</strong>
          </template>
        </el-table-column>
        <el-table-column label="渠道入账态" width="115">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">
              {{ PAYMENT_STATE_LABELS[row.paymentState as PaymentState] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="退款状态" width="125">
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="
                row.refundState === 'SUCCEEDED'
                  ? 'success'
                  : row.refundState === 'PENDING'
                    ? 'warning'
                    : 'info'
              "
            >
              {{ row.refundState ? REFUND_STATE_LABELS[row.refundState as RefundState] : '无退款单' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="reason" label="异常原因" min-width="240" />
        <el-table-column label="发生时刻" width="148">
          <template #default="{ row }">
            <span class="tabular-nums">{{ formatDateTimeHM(row.occurredAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="处理" width="130" align="right">
          <template #default="{ row }">
            <el-button
              v-if="row.refundId && row.refundState !== 'SUCCEEDED'"
              link
              type="primary"
              @click="handleReconcile(row as PaymentException)"
            >
              查证/重试退款
            </el-button>
            <span v-else class="done-hint">已核对</span>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 18px;
}

.panel-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 14px;
}

.panel-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
}

.panel-head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: #6b7280;
}

.done-hint {
  font-size: 12px;
  color: #9ca3af;
}
</style>
