<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { adminApi } from '@/api/client'
import type { Dish, MenuItem, Stall } from '@/types/api'
import { DEFAULT_SERVICE_DATE, formatFenToYuan } from '@/utils/format'

const stalls = ref<Stall[]>([])
const selectedStallId = ref('7')
const serviceDate = ref(DEFAULT_SERVICE_DATE)
const menuItems = ref<MenuItem[]>([])
const stallDishes = ref<Dish[]>([])
const saleFilter = ref<'ALL' | 'ON' | 'OFF'>('ALL')
const messageBanner = ref('')

const editDialog = ref(false)
const editingItem = ref<MenuItem | null>(null)
const editForm = reactive({ priceYuan: 12, quota: 50, onSale: true })

const addDialog = ref(false)
const addForm = reactive({ variantId: '', priceYuan: 15, quota: 40, onSale: true })

const filteredItems = computed(() =>
  menuItems.value.filter((m) => {
    if (saleFilter.value === 'ON' && !m.onSale) return false
    if (saleFilter.value === 'OFF' && m.onSale) return false
    return true
  }),
)

const variantOptions = computed(() =>
  stallDishes.value.flatMap((d) =>
    d.variants
      .filter((v) => v.enabled)
      .map((v) => ({ value: v.id, label: `${d.name} · ${v.label}` })),
  ),
)

async function loadData() {
  if (!selectedStallId.value) return
  const [items, dishes] = await Promise.all([
    adminApi.listMenuItems(selectedStallId.value, serviceDate.value),
    adminApi.listDishes(selectedStallId.value),
  ])
  menuItems.value = items
  stallDishes.value = dishes
  if (variantOptions.value.length > 0 && !addForm.variantId) {
    addForm.variantId = variantOptions.value[0].value
  }
}

function openEdit(row: MenuItem) {
  editingItem.value = row
  editForm.priceYuan = Number((row.unitPriceFen / 100).toFixed(2))
  editForm.quota = row.quota
  editForm.onSale = row.onSale
  editDialog.value = true
}

async function handleUpdate() {
  if (!editingItem.value) return
  messageBanner.value = ''
  try {
    await adminApi.updateMenuItem(selectedStallId.value, editingItem.value.id, {
      unitPriceFen: Math.round(editForm.priceYuan * 100),
      quota: editForm.quota,
      onSale: editForm.onSale,
      version: editingItem.value.version,
    })
    editDialog.value = false
    messageBanner.value = `已更新「${editingItem.value.name}（${editingItem.value.specLabel}）」当日菜单配置`
    await loadData()
  } catch (err) {
    messageBanner.value = err instanceof Error ? err.message : '更新失败'
  }
}

async function handleToggleSale(row: MenuItem) {
  await adminApi.updateMenuItem(selectedStallId.value, row.id, {
    unitPriceFen: row.unitPriceFen,
    quota: row.quota,
    onSale: !row.onSale,
    version: row.version,
  })
  await loadData()
}

async function handleAddMenuItem() {
  if (!addForm.variantId) return
  await adminApi.createMenuItem(selectedStallId.value, {
    serviceDate: serviceDate.value,
    variantId: addForm.variantId,
    unitPriceFen: Math.round(addForm.priceYuan * 100),
    quota: addForm.quota,
    onSale: addForm.onSale,
  })
  addDialog.value = false
  await loadData()
}

function progressPercent(item: MenuItem): number {
  if (item.quota <= 0) return 0
  return Math.min(100, Math.round((item.occupied / item.quota) * 100))
}

watch([selectedStallId, serviceDate], loadData)

onMounted(async () => {
  const canteens = await adminApi.listCanteens()
  const nested = await Promise.all(canteens.map((c) => adminApi.listStalls(c.id)))
  stalls.value = nested.flat()
  await loadData()
})
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedStallId" style="width: 190px">
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-date-picker
          v-model="serviceDate"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 150px"
        />
        <el-select v-model="saleFilter" style="width: 130px">
          <el-option label="全部状态" value="ALL" />
          <el-option label="启售中" value="ON" />
          <el-option label="已停售" value="OFF" />
        </el-select>
      </div>
      <el-button type="primary" @click="addDialog = true">上架每日菜单项</el-button>
    </div>

    <el-alert v-if="messageBanner" :title="messageBanner" type="info" show-icon closable />

    <div class="table-card">
      <el-table :data="filteredItems" stripe>
        <el-table-column label="菜品与规格" min-width="230">
          <template #default="{ row }">
            <div class="dish-cell">
              <img :src="row.imageUrl" :alt="row.name" class="dish-thumb" />
              <div>
                <div class="dish-title">{{ row.name }}</div>
                <div class="dish-sub">{{ row.specLabel }} · {{ row.category }}</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="售价（整型分存储）" width="150">
          <template #default="{ row }">
            <div class="tabular-nums">
              <strong class="price-val">{{ formatFenToYuan(row.unitPriceFen) }}</strong>
              <span class="fen-hint"> ({{ row.unitPriceFen }}分)</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="当日配额 / 已占 / 余量" min-width="220">
          <template #default="{ row }">
            <div class="quota-cell tabular-nums">
              <div class="quota-nums">
                <span>已占 {{ row.occupied }} / {{ row.quota }}</span>
                <strong :class="{ danger: row.availableQty === 0 }">余 {{ row.availableQty }} 份</strong>
              </div>
              <el-progress
                :percentage="progressPercent(row as MenuItem)"
                :stroke-width="7"
                :show-text="false"
                :status="row.availableQty === 0 ? 'exception' : row.availableQty <= 6 ? 'warning' : undefined"
              />
            </div>
          </template>
        </el-table-column>

        <el-table-column label="启售状态" width="120">
          <template #default="{ row }">
            <el-switch :model-value="row.onSale" @change="handleToggleSale(row as MenuItem)" />
          </template>
        </el-table-column>

        <el-table-column label="乐观锁" width="90">
          <template #default="{ row }">
            <el-tag size="small" effect="plain" class="tabular-nums">v{{ row.version }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="110" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row as MenuItem)">调价/调额</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="editDialog" title="调整每日菜单售价与配额" width="430px">
      <el-form v-if="editingItem" label-position="top">
        <el-form-item label="菜单项">
          <strong>{{ editingItem.name }}（{{ editingItem.specLabel }}）</strong>
        </el-form-item>
        <el-form-item label="售价（元，提交时自动换算整型分）">
          <el-input-number v-model="editForm.priceYuan" :min="0.5" :step="0.5" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item :label="`当日总配额（不得低于当前已占 ${editingItem.occupied} 份）`">
          <el-input-number v-model="editForm.quota" :min="editingItem.occupied" :max="500" style="width: 100%" />
        </el-form-item>
        <el-form-item label="启售开关">
          <el-switch v-model="editForm.onSale" active-text="启售" inactive-text="手动停售" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editDialog = false">取消</el-button>
        <el-button type="primary" @click="handleUpdate">保存更改</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="addDialog" title="上架每日菜单项" width="440px">
      <el-form label-position="top">
        <el-form-item label="选择菜品规格">
          <el-select v-model="addForm.variantId" style="width: 100%">
            <el-option v-for="opt in variantOptions" :key="opt.value" :label="opt.label" :value="opt.value" />
          </el-select>
        </el-form-item>
        <el-form-item label="售价（元）">
          <el-input-number v-model="addForm.priceYuan" :min="1" :step="0.5" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="当日可售配额（份）">
          <el-input-number v-model="addForm.quota" :min="1" :max="500" style="width: 100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addDialog = false">取消</el-button>
        <el-button type="primary" @click="handleAddMenuItem">确认上架</el-button>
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
  width: 44px;
  height: 44px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
}

.dish-title {
  font-weight: 700;
  color: #111827;
}

.dish-sub {
  font-size: 12px;
  color: #6b7280;
}

.price-val {
  color: #d94816;
  font-size: 14px;
}

.fen-hint {
  font-size: 11px;
  color: #9ca3af;
}

.quota-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.quota-nums {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #4b5563;
}

.quota-nums strong.danger {
  color: #dc2626;
}
</style>
