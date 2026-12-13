<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { EChartsOption } from 'echarts'
import { adminApi, isFutureMockEnabled } from '@/api/client'
import EChartBox from '@/components/EChartBox.vue'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { Overview, PaymentException, Slot, Stall } from '@/types/api'
import {
  formatDateTimeHM,
  formatFenToYuan,
  formatTimeHM,
  getDefaultServiceDate,
  PAYMENT_CHANNEL_LABELS,
  REFUND_STATE_LABELS,
} from '@/utils/format'

const router = useRouter()
const session = useSessionStore()

const serviceDate = ref(getDefaultServiceDate(isFutureMockEnabled))
const selectedStallId = ref('')
const overview = ref<Overview | null>(null)
const exceptions = ref<PaymentException[]>([])
const allStalls = ref<Stall[]>([])
const sampleSlots = ref<Slot[]>([])

const stallNameMap = computed(() => {
  const m = new Map<string, string>()
  allStalls.value.forEach((s) => m.set(s.id, s.name))
  return m
})

const pickupRate = computed(() => {
  if (!overview.value || overview.value.total.orders === 0) return 0
  return Math.round((overview.value.total.pickedUpOrders / overview.value.total.orders) * 100)
})

const stallChartOption = computed<EChartsOption>(() => {
  const rows = overview.value?.byStall ?? []
  const names = rows.map((r) => stallNameMap.value.get(r.stallId) || `档口 #${r.stallId}`)
  const booked = rows.map((r) => r.values.bookedQty)
  const picked = rows.map((r) => r.values.pickedUpOrders)
  const netYuan = rows.map((r) => Number((r.values.netReceivedFen / 100).toFixed(2)))

  return {
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, textStyle: { color: '#4b5563', fontSize: 12 } },
    grid: { top: 24, left: 44, right: 54, bottom: 42 },
    xAxis: {
      type: 'category',
      data: names,
      axisLine: { lineStyle: { color: '#e5e7eb' } },
      axisLabel: { color: '#4b5563' },
    },
    yAxis: [
      {
        type: 'value',
        name: '份数 / 单数',
        nameTextStyle: { color: '#6b7280', fontSize: 11 },
        splitLine: { lineStyle: { color: '#f3f4f6' } },
        axisLabel: { color: '#6b7280' },
      },
      {
        type: 'value',
        name: '净收(元)',
        nameTextStyle: { color: '#6b7280', fontSize: 11 },
        splitLine: { show: false },
        axisLabel: { color: '#6b7280', formatter: '¥{value}' },
      },
    ],
    series: [
      {
        name: '预约份数',
        type: 'bar',
        barMaxWidth: 26,
        data: booked,
        itemStyle: { color: '#2563eb', borderRadius: [5, 5, 0, 0] },
      },
      {
        name: '已取订单',
        type: 'bar',
        barMaxWidth: 26,
        data: picked,
        itemStyle: { color: '#10b981', borderRadius: [5, 5, 0, 0] },
      },
      {
        name: '净收总额(元)',
        type: 'line',
        yAxisIndex: 1,
        smooth: true,
        symbolSize: 7,
        data: netYuan,
        lineStyle: { color: '#f59e0b', width: 2.5 },
        itemStyle: { color: '#f59e0b' },
      },
    ],
  }
})

const slotChartOption = computed<EChartsOption>(() => {
  const labels = sampleSlots.value.map(
    (s) => `${formatTimeHM(s.startAt)}-${formatTimeHM(s.endAt)}`,
  )
  const occupied = sampleSlots.value.map((s) => s.occupied)
  const remaining = sampleSlots.value.map((s) => s.remaining)

  return {
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { bottom: 0, textStyle: { color: '#4b5563', fontSize: 12 } },
    grid: { top: 24, left: 42, right: 20, bottom: 42 },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: '#e5e7eb' } },
      axisLabel: { color: '#4b5563' },
    },
    yAxis: {
      type: 'value',
      name: '份数容量',
      nameTextStyle: { color: '#6b7280', fontSize: 11 },
      splitLine: { lineStyle: { color: '#f3f4f6' } },
      axisLabel: { color: '#6b7280' },
    },
    series: [
      {
        name: '已占预约',
        type: 'bar',
        stack: 'cap',
        barMaxWidth: 34,
        data: occupied,
        itemStyle: { color: '#0ea5e9', borderRadius: [0, 0, 4, 4] },
      },
      {
        name: '剩余可约',
        type: 'bar',
        stack: 'cap',
        barMaxWidth: 34,
        data: remaining,
        itemStyle: { color: '#e2e8f0', borderRadius: [5, 5, 0, 0] },
      },
    ],
  }
})

async function loadOverview() {
  const effectiveStallId = selectedStallId.value || (session.isStaff ? allStalls.value[0]?.id : undefined)
  overview.value = await adminApi.getOverview(
    serviceDate.value,
    serviceDate.value,
    effectiveStallId || undefined,
  )
  const slotStallId = effectiveStallId || allStalls.value[0]?.id || ''
  if (slotStallId) {
    sampleSlots.value = await adminApi.listSlots(slotStallId, serviceDate.value)
  } else {
    sampleSlots.value = []
  }
}

onMounted(async () => {
  await session.ensureInitialized()
  const { stalls } = await loadAuthorizedStalls(session.account)
  allStalls.value = stalls
  if (session.isStaff && stalls.length > 0) {
    selectedStallId.value = stalls[0].id
  }

  const tasks: Promise<unknown>[] = [loadOverview()]
  if (session.isAdmin) {
    tasks.push(
      adminApi.listPaymentExceptions().then((exPage) => {
        exceptions.value = exPage.records
      }),
    )
  }
  await Promise.all(tasks)
})
</script>

<template>
  <section class="overview-page">
    <el-alert
      v-if="isFutureMockEnabled"
      title="M1 阶段提示：运营报表（/reports/overview）、分时段饱和度与异常资金台账当前使用契约演示数据，将在 M2–M4 接入真实汇总。"
      type="info"
      show-icon
      :closable="false"
    />

    <!-- 顶部筛选栏 -->
    <div class="toolbar-card">
      <div class="toolbar-left">
        <div class="filter-item">
          <span class="filter-label">统计供餐日</span>
          <el-date-picker
            v-model="serviceDate"
            type="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
            style="width: 150px"
            @change="loadOverview"
          />
        </div>
        <div class="filter-item">
          <span class="filter-label">统计范围</span>
          <el-select
            v-model="selectedStallId"
            placeholder="全部档口"
            clearable
            style="width: 190px"
            @change="loadOverview"
          >
            <el-option v-if="session.isAdmin" label="全部档口汇总" value="" />
            <el-option
              v-for="s in allStalls"
              :key="s.id"
              :label="`#${s.id} ${s.name}`"
              :value="s.id"
            />
          </el-select>
        </div>
      </div>

      <div class="toolbar-actions">
        <el-button @click="loadOverview">刷新统计</el-button>
        <el-button type="primary" @click="router.push('/admin/orders')">进入订单管理</el-button>
      </div>
    </div>

    <!-- 核心 KPI 数据卡片（严格对齐 OpenAPI Metrics schema） -->
    <div v-if="overview" class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">预约订单总数</span>
          <span class="kpi-dot blue" />
        </div>
        <div class="kpi-value tabular-nums">{{ overview.total.orders }}</div>
        <div class="kpi-sub tabular-nums">当前待取餐 {{ overview.total.readyOrders }} 单</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">预约总份数</span>
          <span class="kpi-dot indigo" />
        </div>
        <div class="kpi-value tabular-nums">{{ overview.total.bookedQty }}</div>
        <div class="kpi-sub">跨档口有效预订餐品份数</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">已核销交付单</span>
          <span class="kpi-dot green" />
        </div>
        <div class="kpi-value tabular-nums">{{ overview.total.pickedUpOrders }}</div>
        <div class="kpi-sub tabular-nums">交付核销率 {{ pickupRate }}%</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">渠道实收总额</span>
          <span class="kpi-dot amber" />
        </div>
        <div class="kpi-value tabular-nums">{{ formatFenToYuan(overview.total.receivedFen) }}</div>
        <div class="kpi-sub tabular-nums">
          已确认退款 {{ formatFenToYuan(overview.total.refundedFen) }}
        </div>
      </div>

      <div class="kpi-card highlight">
        <div class="kpi-top">
          <span class="kpi-label">净收总额</span>
          <span class="kpi-dot teal" />
        </div>
        <div class="kpi-value tabular-nums">{{ formatFenToYuan(overview.total.netReceivedFen) }}</div>
        <div class="kpi-sub">实收扣除已确认原路退款</div>
      </div>
    </div>

    <!-- 双栏 ECharts 业务可视化 -->
    <div class="charts-grid">
      <div class="panel-card">
        <div class="panel-head">
          <div>
            <h3>各档口预约份数与净收对比</h3>
            <p>基于 GET /reports/overview 统计结果实时渲染</p>
          </div>
          <el-tag size="small" effect="plain">按档口维度</el-tag>
        </div>
        <EChartBox :option="stallChartOption" height="290px" />
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <div>
            <h3>分时段预约容量饱和度</h3>
            <p>
              当前展示：{{
                stallNameMap.get(selectedStallId || '7') || '川湘小炒档'
              }}（可售余量 vs 已占预约）
            </p>
          </div>
          <el-button link type="primary" @click="router.push('/admin/prep')">调整时段配额</el-button>
        </div>
        <EChartBox :option="slotChartOption" height="290px" />
      </div>
    </div>

    <!-- 异常资金与待处理退款快捷表格（仅平台管理员可见） -->
    <div v-if="session.isAdmin" class="panel-card">
      <div class="panel-head">
        <div>
          <h3>异常资金与退款预警</h3>
          <p>对齐 GET /admin/payment-exceptions，区分退款处理中与退款成功</p>
        </div>
        <el-button link type="primary" @click="router.push('/admin/exceptions')">
          查看全部异常交易 →
        </el-button>
      </div>

      <el-table :data="exceptions" stripe>
        <el-table-column prop="stallName" label="档口" width="140" />
        <el-table-column prop="orderNo" label="订单号" width="175" />
        <el-table-column label="支付渠道" width="145">
          <template #default="{ row }">
            {{ PAYMENT_CHANNEL_LABELS[row.channel as 'WECHAT' | 'ALIPAY'] }}
          </template>
        </el-table-column>
        <el-table-column label="金额" width="115" align="right">
          <template #default="{ row }">
            <span class="tabular-nums font-bold">{{ formatFenToYuan(row.amountFen) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="退款状态" width="130">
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
              {{
                row.refundState
                  ? REFUND_STATE_LABELS[row.refundState as 'PENDING' | 'SUCCEEDED' | 'FAILED']
                  : '待查单核实'
              }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="reason" label="异常原因说明" min-width="240" />
        <el-table-column label="发生时刻" width="150">
          <template #default="{ row }">
            <span class="tabular-nums">{{ formatDateTimeHM(row.occurredAt) }}</span>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </section>
</template>

<style scoped>
.overview-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.toolbar-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.toolbar-left {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
}

.filter-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-label {
  font-size: 13px;
  font-weight: 600;
  color: #4b5563;
}

.toolbar-actions {
  display: flex;
  gap: 8px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 14px;
}

.kpi-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kpi-card.highlight {
  background: #f8fbff;
  border-color: #bfdbfe;
}

.kpi-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.kpi-label {
  font-size: 13px;
  font-weight: 600;
  color: #6b7280;
}

.kpi-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.kpi-dot.blue {
  background: #2563eb;
}
.kpi-dot.indigo {
  background: #6366f1;
}
.kpi-dot.green {
  background: #10b981;
}
.kpi-dot.amber {
  background: #f59e0b;
}
.kpi-dot.teal {
  background: #0d9488;
}

.kpi-value {
  font-size: 26px;
  font-weight: 800;
  color: #111827;
  line-height: 1.15;
}

.kpi-sub {
  font-size: 12px;
  color: #6b7280;
}

.charts-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.panel-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 18px;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.panel-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.panel-head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: #6b7280;
}

.font-bold {
  font-weight: 700;
}

@media (max-width: 1280px) {
  .kpi-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .charts-grid {
    grid-template-columns: 1fr;
  }
}
</style>
