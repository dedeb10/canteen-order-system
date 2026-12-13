<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { adminApi, isFutureMockEnabled } from '@/api/client'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { OrderState, StaffOrder, Stall } from '@/types/api'
import {
  formatDateTimeHM,
  formatFenToYuan,
  formatTimeHM,
  getDefaultServiceDate,
  ORDER_STATE_LABELS,
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_STATE_LABELS,
  REFUND_STATE_LABELS,
} from '@/utils/format'

const session = useSessionStore()
const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const serviceDate = ref(getDefaultServiceDate(isFutureMockEnabled))
const stateFilter = ref<OrderState | ''>('')
const orderNoSearch = ref('')
const orders = ref<StaffOrder[]>([])
const total = ref(0)
const detailDrawer = ref(false)
const activeOrder = ref<StaffOrder | null>(null)

const stateOptions: Array<{ value: OrderState; label: string }> = [
  { value: 'PENDING_PAYMENT', label: '待支付' },
  { value: 'PENDING_PREP', label: '待备餐' },
  { value: 'PREPARING', label: '备餐中' },
  { value: 'READY', label: '待取餐' },
  { value: 'PICKED_UP', label: '已领取' },
  { value: 'CANCELLED', label: '已取消' },
]

function stateTagType(state: OrderState): 'info' | 'warning' | 'primary' | 'success' | 'danger' {
  switch (state) {
    case 'READY':
      return 'success'
    case 'PREPARING':
      return 'primary'
    case 'PENDING_PREP':
    case 'PENDING_PAYMENT':
      return 'warning'
    case 'CANCELLED':
      return 'danger'
    default:
      return 'info'
  }
}

async function loadOrders() {
  if (!selectedStallId.value) return
  const page = await adminApi.listOrders(selectedStallId.value, {
    serviceDate: serviceDate.value,
    state: stateFilter.value || undefined,
    orderNo: orderNoSearch.value.trim() || undefined,
  })
  orders.value = page.records
  total.value = page.total
}

function openDetail(order: StaffOrder) {
  activeOrder.value = order
  detailDrawer.value = true
}

watch([selectedStallId, stateFilter, serviceDate], loadOrders)

onMounted(async () => {
  await session.ensureInitialized()
  const { stalls: allowed } = await loadAuthorizedStalls(session.account)
  stalls.value = allowed
  if (allowed.length > 0) {
    selectedStallId.value = allowed[0].id
  }
})
</script>

<template>
  <section class="admin-page">
    <el-alert
      v-if="isFutureMockEnabled"
      title="M1 阶段提示：订单管理台账当前展示契约演示数据，真实订单流水将在 M2/M3 阶段接入。"
      type="info"
      show-icon
      :closable="false"
    />

    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedStallId" style="width: 190px">
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-select v-model="stateFilter" placeholder="全部状态" clearable style="width: 140px">
          <el-option v-for="opt in stateOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
        </el-select>
        <el-input
          v-model="orderNoSearch"
          placeholder="搜索订单号"
          clearable
          style="width: 220px"
          @keyup.enter="loadOrders"
        />
        <el-button type="primary" @click="loadOrders">查询</el-button>
      </div>
      <span class="total-hint tabular-nums">共 {{ total }} 笔订单</span>
    </div>

    <div class="table-card">
      <el-table :data="orders" stripe>
        <el-table-column prop="orderNo" label="订单编号" width="175" />
        <el-table-column label="预约取餐时段" width="150">
          <template #default="{ row }">
            <span class="tabular-nums">
              {{ formatTimeHM(row.slot.startAt) }} - {{ formatTimeHM(row.slot.endAt) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="餐品明细" min-width="230">
          <template #default="{ row }">
            <div class="item-summary">
              <span v-for="it in row.items" :key="it.id" class="item-pill">
                {{ it.name }}({{ it.specLabel }}) ×{{ it.quantity }}
              </span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="应付/实付" width="110" align="right">
          <template #default="{ row }">
            <strong class="tabular-nums">{{ formatFenToYuan(row.totalFen) }}</strong>
          </template>
        </el-table-column>
        <el-table-column label="订单状态与履约标记" width="190">
          <template #default="{ row }">
            <div class="tag-row">
              <el-tag :type="stateTagType(row.state)" size="small">
                {{ ORDER_STATE_LABELS[row.state as OrderState] }}
              </el-tag>
              <el-tag v-if="row.delayed" type="warning" size="small" effect="dark">已延误</el-tag>
              <el-tag v-if="row.pickupOverdue" type="danger" size="small" effect="dark">取餐超时</el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="下单时间" width="150">
          <template #default="{ row }">
            <span class="tabular-nums">{{ formatDateTimeHM(row.createdAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="100" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row as StaffOrder)">详情</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-drawer v-model="detailDrawer" title="订单履约与资金详情" size="460px">
      <div v-if="activeOrder" class="drawer-body">
        <div class="detail-group">
          <div class="dg-title">基本信息</div>
          <div class="dg-row"><span>订单号</span><strong class="tabular-nums">{{ activeOrder.orderNo }}</strong></div>
          <div class="dg-row"><span>取餐档口</span><span>{{ activeOrder.stallName }} · {{ activeOrder.pickupLocation }}</span></div>
          <div class="dg-row">
            <span>预约窗口</span>
            <span class="tabular-nums">
              {{ activeOrder.slot.serviceDate }} {{ formatTimeHM(activeOrder.slot.startAt) }} - {{ formatTimeHM(activeOrder.slot.endAt) }}
            </span>
          </div>
          <div class="dg-row"><span>当前状态</span><el-tag :type="stateTagType(activeOrder.state)" size="small">{{ ORDER_STATE_LABELS[activeOrder.state] }}</el-tag></div>
        </div>

        <div class="detail-group">
          <div class="dg-title">餐品快照</div>
          <div v-for="it in activeOrder.items" :key="it.id" class="dg-row">
            <span>{{ it.name }}（{{ it.specLabel }}）× {{ it.quantity }}</span>
            <strong class="tabular-nums">{{ formatFenToYuan(it.lineAmountFen) }}</strong>
          </div>
          <div class="dg-row total">
            <span>订单总额</span>
            <strong class="tabular-nums">{{ formatFenToYuan(activeOrder.totalFen) }}</strong>
          </div>
        </div>

        <div class="detail-group">
          <div class="dg-title">支付与退款流水</div>
          <div v-if="activeOrder.payments.length === 0" class="muted">暂无支付尝试</div>
          <div v-for="p in activeOrder.payments" :key="p.id" class="dg-row">
            <span>{{ PAYMENT_CHANNEL_LABELS[p.channel] }} (#{{ p.id }})</span>
            <span class="tabular-nums">{{ formatFenToYuan(p.amountFen) }} · {{ PAYMENT_STATE_LABELS[p.state] }}</span>
          </div>
          <div v-for="r in activeOrder.refunds" :key="r.id" class="dg-row">
            <span>退款 #{{ r.id }}</span>
            <span class="tabular-nums">{{ formatFenToYuan(r.amountFen) }} · {{ REFUND_STATE_LABELS[r.state] }}</span>
          </div>
        </div>
      </div>
    </el-drawer>
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.filter-bar {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px 18px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.filter-left {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.total-hint {
  font-size: 13px;
  color: #6b7280;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.item-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.item-pill {
  font-size: 12px;
  background: #f3f4f6;
  color: #374151;
  padding: 2px 7px;
  border-radius: 5px;
}

.tag-row {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.drawer-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.detail-group {
  background: #f8fafc;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dg-title {
  font-size: 12px;
  font-weight: 700;
  color: #6b7280;
  margin-bottom: 2px;
}

.dg-row {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: #1f2937;
}

.dg-row.total {
  padding-top: 8px;
  border-top: 1px solid #e5e7eb;
  color: #2563eb;
}

.muted {
  font-size: 12px;
  color: #9ca3af;
}
</style>
