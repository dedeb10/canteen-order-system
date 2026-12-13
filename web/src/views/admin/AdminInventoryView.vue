<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { adminApi, isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { MenuItem, Stall } from '@/types/api'
import { formatFenToYuan, getDefaultServiceDate } from '@/utils/format'

/**
 * 库存管理页严格遵循 dev_plan.md 范围约定：
 * 首版库存范围仅涵盖每日菜单可售份数（quota / occupied / availableQty），不扩展采购食材库。
 */
const session = useSessionStore()
const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const serviceDate = ref(getDefaultServiceDate(isM1MockEnabled))
const stockFilter = ref<'ALL' | 'LOW' | 'SOLDOUT'>('ALL')
const items = ref<MenuItem[]>([])
const loading = ref(false)
const feedback = ref<{ type: 'success' | 'error'; text: string } | null>(null)
const adjustDialog = ref(false)
const currentItem = ref<MenuItem | null>(null)
const nextQuota = ref(0)

const summary = computed(() => {
  const totalQuota = items.value.reduce((s, x) => s + x.quota, 0)
  const totalOccupied = items.value.reduce((s, x) => s + x.occupied, 0)
  const lowCount = items.value.filter((x) => x.availableQty > 0 && x.availableQty <= 6).length
  const soldOutCount = items.value.filter((x) => x.availableQty === 0).length
  return { totalQuota, totalOccupied, lowCount, soldOutCount }
})

const filtered = computed(() =>
  items.value.filter((x) => {
    if (stockFilter.value === 'LOW') return x.availableQty > 0 && x.availableQty <= 6
    if (stockFilter.value === 'SOLDOUT') return x.availableQty === 0
    return true
  }),
)

async function loadInventory() {
  if (!selectedStallId.value) {
    items.value = []
    return
  }
  loading.value = true
  try {
    items.value = await adminApi.listMenuItems(selectedStallId.value, serviceDate.value)
  } catch (err) {
    feedback.value = {
      type: 'error',
      text: err instanceof ApiError ? err.message : '加载每日可售余量失败',
    }
  } finally {
    loading.value = false
  }
}

function openAdjust(item: MenuItem) {
  currentItem.value = item
  nextQuota.value = Math.max(item.occupied, item.quota + 10)
  adjustDialog.value = true
}

async function saveQuota() {
  if (!currentItem.value) return
  feedback.value = null
  try {
    await adminApi.updateMenuItem(selectedStallId.value, currentItem.value.id, {
      unitPriceFen: currentItem.value.unitPriceFen,
      quota: nextQuota.value,
      onSale: currentItem.value.onSale,
      version: currentItem.value.version,
    })
    adjustDialog.value = false
    feedback.value = {
      type: 'success',
      text: `已将「${currentItem.value.name}（${currentItem.value.specLabel}）」总配额更新为 ${nextQuota.value} 份`,
    }
    await loadInventory()
  } catch (err) {
    feedback.value = {
      type: 'error',
      text: err instanceof ApiError ? err.message : '更新配额失败',
    }
  }
}

watch([selectedStallId, serviceDate], loadInventory)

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
    <div class="stat-strip tabular-nums">
      <div class="stat-box">
        <span class="stat-label">当日供给总份数</span>
        <strong class="stat-num">{{ summary.totalQuota }}</strong>
      </div>
      <div class="stat-box">
        <span class="stat-label">已占用预约份数</span>
        <strong class="stat-num">{{ summary.totalOccupied }}</strong>
      </div>
      <div class="stat-box warn">
        <span class="stat-label">低余量预警（≤6 份）</span>
        <strong class="stat-num">{{ summary.lowCount }}</strong>
      </div>
      <div class="stat-box danger">
        <span class="stat-label">已售罄规格</span>
        <strong class="stat-num">{{ summary.soldOutCount }}</strong>
      </div>
    </div>

    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedStallId" placeholder="选择授权档口" style="width: 190px">
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-date-picker
          v-model="serviceDate"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 145px"
        />
        <el-radio-group v-model="stockFilter">
          <el-radio-button value="ALL">全部菜品</el-radio-button>
          <el-radio-button value="LOW">低余量预警</el-radio-button>
          <el-radio-button value="SOLDOUT">已售罄</el-radio-button>
        </el-radio-group>
      </div>
      <span class="scope-hint">范围说明：仅管控每日菜单可售份数（供餐日 {{ serviceDate }}）</span>
    </div>

    <el-alert
      v-if="feedback"
      :title="feedback.text"
      :type="feedback.type"
      show-icon
      closable
      @close="feedback = null"
    />

    <div class="table-card">
      <el-table v-loading="loading" :data="filtered" stripe>
        <el-table-column label="菜品规格" min-width="220">
          <template #default="{ row }">
            <div class="dish-cell">
              <img :src="row.imageUrl" :alt="row.name" class="dish-thumb" />
              <div>
                <div class="dish-title">{{ row.name }}</div>
                <div class="dish-sub">{{ row.specLabel }} · {{ formatFenToYuan(row.unitPriceFen) }}</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="quota" label="总配额" width="100" align="right" />
        <el-table-column prop="occupied" label="已占用" width="100" align="right" />
        <el-table-column label="当前可售余量" width="130" align="right">
          <template #default="{ row }">
            <strong
              class="tabular-nums"
              :style="{ color: row.availableQty === 0 ? '#dc2626' : row.availableQty <= 6 ? '#d97706' : '#15803d' }"
            >
              {{ row.availableQty }} 份
            </strong>
          </template>
        </el-table-column>

        <el-table-column label="库存状态" width="130">
          <template #default="{ row }">
            <el-tag v-if="row.availableQty === 0" type="danger" size="small">已售罄</el-tag>
            <el-tag v-else-if="row.availableQty <= 6" type="warning" size="small">余量紧张</el-tag>
            <el-tag v-else type="success" size="small">可售充足</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="140" align="right">
          <template #default="{ row }">
            <el-button type="primary" link @click="openAdjust(row as MenuItem)">补额 / 调配</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="adjustDialog" title="补充或调整每日可售配额" width="400px">
      <div v-if="currentItem" class="adjust-body">
        <p class="adjust-title">{{ currentItem.name }}（{{ currentItem.specLabel }}）</p>
        <p class="adjust-meta tabular-nums">
          当前总配额 {{ currentItem.quota }} 份 · 已占 {{ currentItem.occupied }} 份 · 剩余 {{ currentItem.availableQty }} 份
        </p>
        <el-input-number v-model="nextQuota" :min="currentItem.occupied" :max="500" style="width: 100%" />
      </div>
      <template #footer>
        <el-button @click="adjustDialog = false">取消</el-button>
        <el-button type="primary" @click="saveQuota">确认更新</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.stat-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

.stat-box {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 15px 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.stat-box.warn {
  border-color: #fde68a;
  background: #fffbeb;
}

.stat-box.danger {
  border-color: #fecaca;
  background: #fef2f2;
}

.stat-label {
  font-size: 12.5px;
  color: #6b7280;
  font-weight: 600;
}

.stat-num {
  font-size: 24px;
  font-weight: 800;
  color: #111827;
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
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

.scope-hint {
  font-size: 12px;
  color: #6b7280;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.dish-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dish-thumb {
  width: 42px;
  height: 42px;
  border-radius: 8px;
  object-fit: cover;
}

.dish-title {
  font-weight: 700;
}

.dish-sub {
  font-size: 12px;
  color: #6b7280;
}

.adjust-title {
  margin: 0 0 6px;
  font-weight: 700;
}

.adjust-meta {
  margin: 0 0 14px;
  font-size: 12px;
  color: #6b7280;
}
</style>
