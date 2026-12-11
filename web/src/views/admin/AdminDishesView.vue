<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { adminApi, isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { Dish, MenuItem, Stall, Station, VariantInput } from '@/types/api'
import { formatFenToYuan, getDefaultServiceDate } from '@/utils/format'

const PRESET_IMAGES = [
  { label: '鲜椒小炒肉', url: '/images/dishes/pepper-pork-rice.jpg' },
  { label: '宫保鸡丁', url: '/images/dishes/kungpao-chicken.jpg' },
  { label: '黄金蛋炒饭', url: '/images/dishes/egg-fried-rice.jpg' },
  { label: '番茄滑蛋汤', url: '/images/dishes/tomato-egg-soup.jpg' },
  { label: '兰州拉面', url: '/images/dishes/lanzhou-noodles.jpg' },
  { label: '红烧牛肉面', url: '/images/dishes/braised-beef-noodles.jpg' },
  { label: '广式叉烧饭', url: '/images/dishes/char-siu-rice.jpg' },
  { label: '白切鸡饭', url: '/images/dishes/poached-chicken-rice.jpg' },
]

const router = useRouter()
const session = useSessionStore()

const serviceDate = ref(getDefaultServiceDate(isM1MockEnabled))
const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const dishes = ref<Dish[]>([])
const stations = ref<Station[]>([])
const todayMenuItems = ref<MenuItem[]>([])
const keyword = ref('')
const categoryFilter = ref('')
const loading = ref(false)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'error'; text: string } | null>(null)

// 菜品新建/编辑弹窗
const dialogVisible = ref(false)
const editingDishId = ref<string | null>(null)
const formError = ref('')
const quickStationName = ref('')
const creatingStation = ref(false)

interface EditableVariantRow {
  id?: string
  label: string
  stationId: string
  maxBatchQty: number
  batchMinutes: number
  enabled: boolean
}

const form = reactive({
  name: '',
  category: '主食炒饭',
  description: '',
  imageUrl: PRESET_IMAGES[0].url,
  variants: [] as EditableVariantRow[],
})

const stationNameMap = computed(() => {
  const m = new Map<string, string>()
  stations.value.forEach((s) => m.set(s.id, s.name))
  return m
})

const menuItemByVariantId = computed(() => {
  const map = new Map<string, MenuItem>()
  todayMenuItems.value.forEach((m) => map.set(m.variantId, m))
  return map
})

const categories = computed(() => {
  const set = new Set<string>()
  dishes.value.forEach((d) => set.add(d.category))
  return Array.from(set)
})

const filteredDishes = computed(() =>
  dishes.value.filter((d) => {
    if (categoryFilter.value && d.category !== categoryFilter.value) return false
    const kw = keyword.value.trim().toLowerCase()
    if (kw && !d.name.toLowerCase().includes(kw) && !d.description.toLowerCase().includes(kw)) {
      return false
    }
    return true
  }),
)

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback
  return err instanceof Error ? err.message : fallback
}

async function loadStallDishes() {
  if (!selectedStallId.value) {
    dishes.value = []
    stations.value = []
    todayMenuItems.value = []
    return
  }
  loading.value = true
  try {
    const [dishList, stationList, menuList] = await Promise.all([
      adminApi.listDishes(selectedStallId.value),
      adminApi.listStations(selectedStallId.value),
      adminApi.listMenuItems(selectedStallId.value, serviceDate.value),
    ])
    dishes.value = dishList
    stations.value = stationList
    todayMenuItems.value = menuList
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '加载档口菜品数据失败') }
  } finally {
    loading.value = false
  }
}

function openCreateDialog() {
  editingDishId.value = null
  formError.value = ''
  form.name = ''
  form.category = '主食炒饭'
  form.description = ''
  form.imageUrl = PRESET_IMAGES[2].url
  form.variants = [
    {
      label: '标准份',
      stationId: stations.value[0]?.id || '',
      maxBatchQty: 4,
      batchMinutes: 5,
      enabled: true,
    },
  ]
  dialogVisible.value = true
}

function openEditDialog(dish: Dish) {
  editingDishId.value = dish.id
  formError.value = ''
  form.name = dish.name
  form.category = dish.category
  form.description = dish.description
  form.imageUrl = dish.imageUrl || PRESET_IMAGES[0].url
  form.variants = dish.variants.map((v) => ({
    id: v.id,
    label: v.label,
    stationId: v.stationId,
    maxBatchQty: v.maxBatchQty,
    batchMinutes: v.batchMinutes,
    enabled: v.enabled,
  }))
  dialogVisible.value = true
}

function addVariantRow() {
  form.variants.push({
    label: form.variants.length === 0 ? '标准份' : '大份',
    stationId: stations.value[0]?.id || '',
    maxBatchQty: 4,
    batchMinutes: 5,
    enabled: true,
  })
}

function removeNewVariantRow(idx: number) {
  if (form.variants[idx]?.id) return
  form.variants.splice(idx, 1)
}

async function handleQuickCreateStation() {
  const name = quickStationName.value.trim()
  if (!name || !selectedStallId.value) return
  creatingStation.value = true
  try {
    const created = await adminApi.createStation(selectedStallId.value, { name, enabled: true })
    stations.value = [...stations.value, created]
    form.variants.forEach((v) => {
      if (!v.stationId) v.stationId = created.id
    })
    quickStationName.value = ''
  } catch (err) {
    formError.value = formatErr(err, '创建制作工位失败')
  } finally {
    creatingStation.value = false
  }
}

async function handleSaveDish() {
  formError.value = ''
  const name = form.name.trim()
  const category = form.category.trim()
  if (!name) {
    formError.value = '请输入菜品名称'
    return
  }
  if (!category) {
    formError.value = '请输入菜品分类'
    return
  }
  if (form.variants.length === 0) {
    formError.value = '请至少保留一个制作规格'
    return
  }
  for (const v of form.variants) {
    if (!v.label.trim()) {
      formError.value = '每个制作规格都必须填写规格名称'
      return
    }
    if (!v.stationId) {
      formError.value = '请为所有制作规格选择关联制作工位'
      return
    }
    if (v.maxBatchQty < 1 || v.batchMinutes < 1) {
      formError.value = '每批上限与标准工时均需为正整数'
      return
    }
  }

  saving.value = true
  feedback.value = null
  try {
    if (editingDishId.value) {
      const variantsPayload: VariantInput[] = form.variants.map((v) => ({
        ...(v.id ? { id: v.id } : {}),
        label: v.label.trim(),
        stationId: v.stationId,
        maxBatchQty: v.maxBatchQty,
        batchMinutes: v.batchMinutes,
        enabled: v.enabled,
      }))
      await adminApi.updateDish(selectedStallId.value, editingDishId.value, {
        name,
        category,
        description: form.description.trim() || '现点现做，窗口凭码自提',
        imageUrl: form.imageUrl.trim() || PRESET_IMAGES[0].url,
        variants: variantsPayload,
      })
      feedback.value = { type: 'success', text: `已保存菜品「${name}」的修改` }
    } else {
      await adminApi.createDish(selectedStallId.value, {
        name,
        category,
        description: form.description.trim() || '现点现做，窗口凭码自提',
        imageUrl: form.imageUrl.trim() || PRESET_IMAGES[0].url,
        variants: form.variants.map((v) => ({
          label: v.label.trim(),
          stationId: v.stationId,
          maxBatchQty: v.maxBatchQty,
          batchMinutes: v.batchMinutes,
          enabled: v.enabled,
        })),
      })
      feedback.value = { type: 'success', text: `已新增菜品「${name}」` }
    }
    dialogVisible.value = false
    await loadStallDishes()
  } catch (err) {
    formError.value = formatErr(err, '保存菜品失败')
  } finally {
    saving.value = false
  }
}

async function toggleVariantEnabled(dish: Dish, variantId: string) {
  feedback.value = null
  try {
    const updatedVariants: VariantInput[] = dish.variants.map((v) =>
      v.id === variantId ? { ...v, enabled: !v.enabled } : v,
    )
    await adminApi.updateDish(selectedStallId.value, dish.id, {
      name: dish.name,
      category: dish.category,
      description: dish.description,
      imageUrl: dish.imageUrl,
      variants: updatedVariants,
    })
    feedback.value = { type: 'success', text: `已更新「${dish.name}」规格启用状态` }
    await loadStallDishes()
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '更新规格状态失败') }
  }
}

async function toggleTodayMenuSale(menuItem: MenuItem) {
  feedback.value = null
  try {
    const nextSale = !menuItem.onSale
    await adminApi.updateMenuItem(selectedStallId.value, menuItem.id, {
      unitPriceFen: menuItem.unitPriceFen,
      quota: menuItem.quota,
      onSale: nextSale,
      version: menuItem.version,
    })
    feedback.value = {
      type: 'success',
      text: `「${menuItem.name}（${menuItem.specLabel}）」在 ${serviceDate.value} 已${nextSale ? '上架启售' : '下架停售'}`,
    }
    await loadStallDishes()
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '切换今日菜单售卖状态失败') }
  }
}

watch([selectedStallId, serviceDate], loadStallDishes)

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
          style="width: 145px"
        />
        <el-select v-model="categoryFilter" placeholder="全部分类" clearable style="width: 135px">
          <el-option v-for="cat in categories" :key="cat" :label="cat" :value="cat" />
        </el-select>
        <el-input v-model="keyword" placeholder="搜索菜品名称或简介" clearable style="width: 210px" />
      </div>
      <div class="filter-right">
        <el-button @click="router.push('/admin/daily-menu')">配置每日菜单</el-button>
        <el-button type="primary" :disabled="!selectedStallId" @click="openCreateDialog">
          新增菜品与规格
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
      当前账号暂未绑定可管理的授权档口，请联系平台管理员在「档口管理」中关联负责档口。
    </div>

    <div v-else class="table-card">
      <el-table v-loading="loading" :data="filteredDishes" stripe>
        <el-table-column label="菜品与图片" min-width="255">
          <template #default="{ row }">
            <div class="dish-cell">
              <img :src="row.imageUrl" :alt="row.name" class="dish-thumb" />
              <div class="dish-text">
                <div class="dish-title">{{ row.name }}</div>
                <div class="dish-desc">{{ row.description }}</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column prop="category" label="分类" width="115">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ row.category }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="制作规格、工位与当日售价 / 上下架" min-width="460">
          <template #default="{ row }">
            <div class="variant-list">
              <div v-for="v in row.variants" :key="v.id" class="variant-row">
                <div class="variant-meta tabular-nums">
                  <strong>{{ v.label }}</strong>
                  <span>{{ stationNameMap.get(v.stationId) || `工位 #${v.stationId}` }}</span>
                  <span>每批≤{{ v.maxBatchQty }}份 · {{ v.batchMinutes }}分</span>
                  <span v-if="menuItemByVariantId.get(v.id)" class="today-price">
                    今日 {{ formatFenToYuan(menuItemByVariantId.get(v.id)!.unitPriceFen) }}
                  </span>
                  <span v-else class="unlisted-tag">当日未上架</span>
                </div>

                <div class="variant-actions">
                  <template v-if="menuItemByVariantId.get(v.id)">
                    <el-switch
                      :model-value="menuItemByVariantId.get(v.id)!.onSale"
                      size="small"
                      active-text="在售"
                      inactive-text="停售"
                      @change="toggleTodayMenuSale(menuItemByVariantId.get(v.id)!)"
                    />
                  </template>
                  <el-tag :type="v.enabled ? 'success' : 'info'" size="small">
                    {{ v.enabled ? '规格启用' : '已软停用' }}
                  </el-tag>
                  <el-button
                    link
                    type="primary"
                    size="small"
                    @click="toggleVariantEnabled(row as Dish, v.id)"
                  >
                    {{ v.enabled ? '软停用' : '恢复' }}
                  </el-button>
                </div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="操作" width="100" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditDialog(row as Dish)">编辑菜品</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新增 / 编辑菜品弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingDishId ? '编辑菜品与制作规格' : '新增菜品与制作规格'"
      width="620px"
    >
      <el-form label-position="top" @submit.prevent="handleSaveDish">
        <div class="form-2col">
          <el-form-item label="菜品名称" required>
            <el-input v-model="form.name" placeholder="例如：黑椒牛柳炒饭" @input="formError = ''" />
          </el-form-item>
          <el-form-item label="菜品分类" required>
            <el-input v-model="form.category" placeholder="例如：主食炒饭" @input="formError = ''" />
          </el-form-item>
        </div>

        <el-form-item label="菜品简介">
          <el-input
            v-model="form.description"
            type="textarea"
            :rows="2"
            placeholder="例如：大火现炒，锅气十足，到窗凭码自提"
          />
        </el-form-item>

        <!-- 餐品图片选择与预览 -->
        <el-form-item label="菜品图片（可选内置实拍图或输入图片 URL）">
          <div class="image-picker-block">
            <div class="image-input-row">
              <img :src="form.imageUrl" alt="菜品预览" class="preview-thumb" />
              <el-input v-model="form.imageUrl" placeholder="/images/dishes/egg-fried-rice.jpg" />
            </div>
            <div class="preset-grid">
              <button
                v-for="preset in PRESET_IMAGES"
                :key="preset.url"
                type="button"
                class="preset-tile"
                :class="{ active: form.imageUrl === preset.url }"
                @click="form.imageUrl = preset.url"
              >
                <img :src="preset.url" :alt="preset.label" />
                <span>{{ preset.label }}</span>
              </button>
            </div>
          </div>
        </el-form-item>

        <!-- 缺少工位时的快捷创建入口 -->
        <div v-if="stations.length === 0" class="station-helper">
          <span>该档口尚未配置制作工位，请先快速新增一个工位以绑定规格：</span>
          <div class="station-helper-row">
            <el-input v-model="quickStationName" placeholder="例如：炒制 1 号工位" size="small" />
            <el-button
              type="primary"
              size="small"
              :loading="creatingStation"
              @click="handleQuickCreateStation"
            >
              立即创建工位
            </el-button>
          </div>
        </div>

        <!-- 多制作规格编辑器 -->
        <div class="variants-editor">
          <div class="ve-head">
            <span class="ve-title">制作规格列表（保留历史引用，已有规格仅支持软停用）</span>
            <el-button size="small" @click="addVariantRow">+ 添加规格</el-button>
          </div>

          <div v-for="(v, idx) in form.variants" :key="v.id || `new-${idx}`" class="ve-row">
            <el-input v-model="v.label" placeholder="规格名（如 标准份）" style="width: 120px" />
            <el-select v-model="v.stationId" placeholder="工位" style="width: 145px">
              <el-option v-for="st in stations" :key="st.id" :label="st.name" :value="st.id" />
            </el-select>
            <el-input-number
              v-model="v.maxBatchQty"
              :min="1"
              :max="30"
              controls-position="right"
              style="width: 92px"
            />
            <el-input-number
              v-model="v.batchMinutes"
              :min="1"
              :max="60"
              controls-position="right"
              style="width: 92px"
            />
            <el-switch v-model="v.enabled" size="small" />
            <el-button
              v-if="!v.id && form.variants.length > 1"
              link
              type="danger"
              size="small"
              @click="removeNewVariantRow(idx)"
            >
              移除
            </el-button>
          </div>
          <div class="ve-legend">列顺序：规格名称 / 制作工位 / 每批上限(份) / 标准工时(分) / 启用开关</div>
        </div>

        <el-alert v-if="formError" :title="formError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSaveDish">保存</el-button>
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
  font-size: 14px;
}

.dish-cell {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dish-thumb {
  width: 54px;
  height: 54px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
  border: 1px solid #f1f5f9;
}

.dish-title {
  font-size: 14px;
  font-weight: 700;
  color: #111827;
}

.dish-desc {
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
}

.variant-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.variant-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #eef2f7;
}

.variant-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12.5px;
  color: #374151;
}

.today-price {
  font-weight: 700;
  color: #d94816;
  background: #fff4ee;
  padding: 1px 6px;
  border-radius: 4px;
}

.unlisted-tag {
  font-size: 11px;
  color: #9ca3af;
}

.variant-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.form-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.image-picker-block {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.image-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.preview-thumb {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  object-fit: cover;
  border: 1px solid #e5e7eb;
  flex-shrink: 0;
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.preset-tile {
  border: 1.5px solid #e5e7eb;
  border-radius: 8px;
  background: #ffffff;
  padding: 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.preset-tile.active {
  border-color: #2563eb;
  background: #eff6ff;
}

.preset-tile img {
  width: 100%;
  height: 42px;
  object-fit: cover;
  border-radius: 5px;
}

.preset-tile span {
  font-size: 11px;
  color: #374151;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.station-helper {
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: 9px;
  padding: 10px 12px;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12.5px;
  color: #92400e;
}

.station-helper-row {
  display: flex;
  gap: 8px;
}

.variants-editor {
  background: #f8fafc;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 12px;
  margin-bottom: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ve-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ve-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #374151;
}

.ve-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.ve-legend {
  font-size: 11px;
  color: #9ca3af;
}
</style>
