<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { adminApi, isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { Dish, MenuItem, Stall } from '@/types/api'
import { formatFenToYuan, getDefaultServiceDate } from '@/utils/format'

const session = useSessionStore()

const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const serviceDate = ref(getDefaultServiceDate(isM1MockEnabled))
const menuItems = ref<MenuItem[]>([])
const stallDishes = ref<Dish[]>([])
const saleFilter = ref<'ALL' | 'ON' | 'OFF'>('ALL')
const loading = ref(false)
const busyItemId = ref<string | null>(null)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

const editDialog = ref(false)
const editingItem = ref<MenuItem | null>(null)
const editSessionStale = ref(false)
const editForm = reactive({ priceYuan: 12, quota: 50, onSale: true })

const addDialog = ref(false)
const addForm = reactive({ variantId: '', priceYuan: 15, quota: 40, onSale: true })
const formError = ref('')

const onSaleCount = computed(() => menuItems.value.filter((m) => m.onSale).length)
const offSaleCount = computed(() => menuItems.value.filter((m) => !m.onSale).length)
const totalAvailableQty = computed(() =>
  menuItems.value.filter((m) => m.onSale).reduce((sum, m) => sum + m.availableQty, 0),
)

const filteredItems = computed(() =>
  menuItems.value.filter((m) => {
    if (saleFilter.value === 'ON' && !m.onSale) return false
    if (saleFilter.value === 'OFF' && m.onSale) return false
    return true
  }),
)

const configuredVariantIds = computed(() => new Set(menuItems.value.map((m) => m.variantId)))

const availableVariantOptions = computed(() =>
  stallDishes.value.flatMap((d) =>
    d.variants
      .filter((v) => v.enabled && !configuredVariantIds.value.has(v.id))
      .map((v) => ({ value: v.id, label: `${d.name} · ${v.label}` })),
  ),
)

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.httpStatus === 409 && err.reason === 'VERSION_CONFLICT') {
      return `版本冲突（409 VERSION_CONFLICT）：该菜品已被其他操作更新，已自动刷新最新版本号，请核对后重试`
    }
    if (err.httpStatus === 409 && err.reason === 'STATE_CHANGED') {
      return `状态冲突（409 STATE_CHANGED）：${err.message || '当前占用数已变化'}，已刷新最新数据`
    }
    return err.message || fallback
  }
  return err instanceof Error ? err.message : fallback
}

async function loadData(preserveFeedback = false): Promise<{ ok: boolean; errorText?: string }> {
  if (!selectedStallId.value) {
    menuItems.value = []
    stallDishes.value = []
    return { ok: true }
  }
  loading.value = true
  try {
    const [items, dishes] = await Promise.all([
      adminApi.listMenuItems(selectedStallId.value, serviceDate.value),
      adminApi.listDishes(selectedStallId.value),
    ])
    menuItems.value = items
    stallDishes.value = dishes
    return { ok: true }
  } catch (err) {
    const errorText = formatErr(err, '加载每日菜单失败')
    if (!preserveFeedback) {
      feedback.value = { type: 'error', text: errorText }
    }
    return { ok: false, errorText }
  } finally {
    loading.value = false
  }
}

function openAddDialog() {
  formError.value = ''
  addForm.variantId = availableVariantOptions.value[0]?.value || ''
  addForm.priceYuan = 15
  addForm.quota = 40
  addForm.onSale = true
  addDialog.value = true
}

function openEdit(row: MenuItem) {
  editingItem.value = { ...row }
  editSessionStale.value = false
  editForm.priceYuan = Number((row.unitPriceFen / 100).toFixed(2))
  editForm.quota = row.quota
  editForm.onSale = row.onSale
  formError.value = ''
  editDialog.value = true
}

function closeEditDialog() {
  editDialog.value = false
  editingItem.value = null
  editSessionStale.value = false
  formError.value = ''
}

async function handleUpdate() {
  if (!editDialog.value || !editingItem.value || editSessionStale.value || saving.value) return
  if (editForm.priceYuan <= 0) {
    formError.value = '售价必须大于 0 元'
    return
  }
  if (editForm.quota < editingItem.value.occupied) {
    formError.value = `总配额不得低于当前已占份数（${editingItem.value.occupied} 份）`
    return
  }

  const targetId = editingItem.value.id
  const targetVersion = editingItem.value.version
  const targetLabel = `${editingItem.value.name}（${editingItem.value.specLabel}）`

  saving.value = true
  formError.value = ''
  feedback.value = null
  try {
    await adminApi.updateMenuItem(selectedStallId.value, targetId, {
      unitPriceFen: Math.round(editForm.priceYuan * 100),
      quota: editForm.quota,
      onSale: editForm.onSale,
      version: targetVersion,
    })
    editDialog.value = false
    editingItem.value = null
    editSessionStale.value = false
    feedback.value = {
      type: 'success',
      text: `已更新「${targetLabel}」的售价、配额与启停状态`,
    }
    await loadData(true)
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 409) {
      // 收到 409 冲突立即使当前旧编辑会话失效，严禁将新 version 填回旧表单再次提交
      editSessionStale.value = true
      const conflictPrefix =
        err.reason === 'VERSION_CONFLICT'
          ? `版本冲突（409 VERSION_CONFLICT）：「${targetLabel}」已被其他管理员修改，当前编辑会话已失效。`
          : `状态冲突（409 STATE_CHANGED）：${err.message || '菜单项状态或占用数已变化'}，当前编辑会话已失效。`

      const refreshResult = await loadData(true)
      const message = refreshResult.ok
        ? `${conflictPrefix}已刷新最新菜单列表，请关闭窗口后从最新列表重新打开编辑。`
        : `${conflictPrefix}刷新最新菜单失败（${refreshResult.errorText || '网络异常'}），请关闭窗口并手动刷新列表后再重新打开编辑。`
      formError.value = message
      feedback.value = { type: 'error', text: message }
    } else {
      formError.value = formatErr(err, '更新菜单项失败')
    }
  } finally {
    saving.value = false
  }
}

async function handleToggleSale(row: MenuItem, targetOnSale: boolean) {
  if (busyItemId.value === row.id) return
  busyItemId.value = row.id
  feedback.value = null
  try {
    await adminApi.updateMenuItem(selectedStallId.value, row.id, {
      unitPriceFen: row.unitPriceFen,
      quota: row.quota,
      onSale: targetOnSale,
      version: row.version,
    })
    feedback.value = {
      type: 'success',
      text: targetOnSale
        ? `已将「${row.name}（${row.specLabel}）」设为启售中`
        : `已将「${row.name}（${row.specLabel}）」设为已停售（保留历史订单引用）`,
    }
    await loadData(true)
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, targetOnSale ? '启售操作失败' : '停售操作失败') }
    if (err instanceof ApiError && err.httpStatus === 409) {
      await loadData(true)
    }
  } finally {
    busyItemId.value = null
  }
}

async function handleAddMenuItem() {
  formError.value = ''
  if (!addForm.variantId) {
    formError.value = '请选择要加入当日菜单的菜品规格'
    return
  }
  if (addForm.priceYuan <= 0 || addForm.quota < 1) {
    formError.value = '请填写有效的售价与可售配额'
    return
  }

  saving.value = true
  feedback.value = null
  try {
    await adminApi.createMenuItem(selectedStallId.value, {
      serviceDate: serviceDate.value,
      variantId: addForm.variantId,
      unitPriceFen: Math.round(addForm.priceYuan * 100),
      quota: addForm.quota,
      onSale: addForm.onSale,
    })
    addDialog.value = false
    feedback.value = {
      type: 'success',
      text: addForm.onSale
        ? `已添加至 ${serviceDate.value} 每日菜单（当前状态：启售中）`
        : `已添加至 ${serviceDate.value} 每日菜单（当前状态：已停售）`,
    }
    await loadData(true)
  } catch (err) {
    formError.value = formatErr(err, '添加每日菜单项失败')
  } finally {
    saving.value = false
  }
}

function progressPercent(item: MenuItem): number {
  if (item.quota <= 0) return 0
  return Math.min(100, Math.round((item.occupied / item.quota) * 100))
}

watch([selectedStallId, serviceDate], () => loadData())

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
    <!-- 当日菜单项销售概况（按单项启售/停售精确统计，不混淆整日草稿发布） -->
    <div class="status-strip tabular-nums">
      <div class="status-box main">
        <span class="status-label">当日菜单项配置（{{ serviceDate }}）</span>
        <div class="status-badge-row">
          <strong class="status-num">{{ menuItems.length }} 项</strong>
          <span class="status-sub">按单项控制启售/停售与版本号</span>
        </div>
      </div>
      <div class="status-box">
        <span class="status-label">启售中菜品项</span>
        <strong class="status-num ok">{{ onSaleCount }}</strong>
      </div>
      <div class="status-box">
        <span class="status-label">已停售菜品项</span>
        <strong class="status-num warn">{{ offSaleCount }}</strong>
      </div>
      <div class="status-box">
        <span class="status-label">启售项总可约余量</span>
        <strong class="status-num">{{ totalAvailableQty }} 份</strong>
      </div>
    </div>

    <div class="filter-bar">
      <div class="filter-left">
        <el-select
          v-model="selectedStallId"
          placeholder="选择授权档口"
          style="width: 195px"
          :disabled="stalls.length === 0"
        >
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
      <div class="filter-right">
        <el-button :loading="loading" @click="loadData()">刷新</el-button>
        <el-button type="primary" :disabled="!selectedStallId" @click="openAddDialog">
          添加菜品到当日菜单
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="feedback"
      :title="feedback.text"
      :type="feedback.type"
      show-icon
      closable
      @close="feedback = null"
    />

    <div v-if="stalls.length === 0" class="empty-card">
      当前账号暂未绑定授权档口，无法配置每日菜单。
    </div>

    <div v-else class="table-card">
      <el-table v-loading="loading" :data="filteredItems" stripe>
        <el-table-column label="菜品与规格" min-width="225">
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

        <el-table-column label="当日配额 / 已占 / 余量" min-width="210">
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

        <el-table-column label="销售状态" width="115">
          <template #default="{ row }">
            <el-tag :type="row.onSale ? 'success' : 'info'" size="small">
              {{ row.onSale ? '启售中' : '已停售' }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="乐观锁" width="85">
          <template #default="{ row }">
            <el-tag size="small" effect="plain" class="tabular-nums">v{{ row.version }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="175" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row as MenuItem)">调价/调额</el-button>
            <el-button
              v-if="row.onSale"
              link
              type="warning"
              :disabled="busyItemId === row.id"
              @click="handleToggleSale(row as MenuItem, false)"
            >
              停售
            </el-button>
            <el-button
              v-else
              link
              type="success"
              :disabled="busyItemId === row.id"
              @click="handleToggleSale(row as MenuItem, true)"
            >
              启售
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 调价/调额弹窗 -->
    <el-dialog v-model="editDialog" title="调整每日菜单项售价与配额" width="440px" @closed="closeEditDialog">
      <el-form v-if="editingItem" label-position="top">
        <el-form-item label="菜单项">
          <strong>{{ editingItem.name }}（{{ editingItem.specLabel }}）</strong>
          <span class="ver-note tabular-nums">打开时版本 v{{ editingItem.version }}</span>
        </el-form-item>
        <el-form-item label="售价（元，提交时自动换算整型分）">
          <el-input-number
            v-model="editForm.priceYuan"
            :min="0.5"
            :step="0.5"
            :precision="2"
            :disabled="editSessionStale"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item :label="`当日总配额（不得低于当前已占 ${editingItem.occupied} 份）`">
          <el-input-number
            v-model="editForm.quota"
            :min="editingItem.occupied"
            :max="500"
            :disabled="editSessionStale"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="销售状态">
          <el-switch
            v-model="editForm.onSale"
            :disabled="editSessionStale"
            active-text="启售中"
            inactive-text="已停售"
          />
        </el-form-item>
        <el-alert v-if="formError" :title="formError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="closeEditDialog">
          {{ editSessionStale ? '关闭并重新选择' : '取消' }}
        </el-button>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="editSessionStale"
          @click="handleUpdate"
        >
          保存更改
        </el-button>
      </template>
    </el-dialog>

    <!-- 添加菜品到当日菜单弹窗 -->
    <el-dialog v-model="addDialog" :title="`添加菜品到 ${serviceDate} 菜单`" width="450px">
      <el-form label-position="top">
        <el-form-item label="选择菜品规格（仅列出启用且当日尚未配置的规格）" required>
          <el-select
            v-model="addForm.variantId"
            placeholder="请选择菜品规格"
            style="width: 100%"
            :disabled="availableVariantOptions.length === 0"
          >
            <el-option
              v-for="opt in availableVariantOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
          <span v-if="availableVariantOptions.length === 0" class="muted-hint">
            当前档口所有启用规格均已配置到 {{ serviceDate }} 菜单中
          </span>
        </el-form-item>
        <el-form-item label="售价（元）" required>
          <el-input-number v-model="addForm.priceYuan" :min="0.5" :step="0.5" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="当日可售配额（份）" required>
          <el-input-number v-model="addForm.quota" :min="1" :max="500" style="width: 100%" />
        </el-form-item>
        <el-form-item label="初始销售状态">
          <el-switch
            v-model="addForm.onSale"
            active-text="添加后立即启售"
            inactive-text="添加为已停售"
          />
        </el-form-item>
        <el-alert v-if="formError" :title="formError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="addDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="availableVariantOptions.length === 0"
          @click="handleAddMenuItem"
        >
          确认添加
        </el-button>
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

.status-strip {
  display: grid;
  grid-template-columns: 1.5fr repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.status-box {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.status-box.main {
  background: #f8fbff;
  border-color: #bfdbfe;
}

.status-label {
  font-size: 12px;
  color: #6b7280;
  font-weight: 600;
}

.status-badge-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}

.status-sub {
  font-size: 12px;
  color: #6b7280;
}

.status-num {
  font-size: 22px;
  font-weight: 800;
  color: #111827;
}

.status-num.ok {
  color: #15803d;
}

.status-num.warn {
  color: #d97706;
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

.filter-left,
.filter-right {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}

.empty-card,
.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.empty-card {
  padding: 40px 20px;
  text-align: center;
  color: #6b7280;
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

.ver-note {
  margin-left: 8px;
  font-size: 12px;
  color: #6b7280;
}

.muted-hint {
  font-size: 12px;
  color: #9ca3af;
  margin-top: 4px;
}

@media (max-width: 1100px) {
  .status-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
