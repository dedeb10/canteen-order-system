<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { adminApi } from '@/api/client'
import type { Dish, Stall, Station } from '@/types/api'

const stalls = ref<Stall[]>([])
const selectedStallId = ref('7')
const dishes = ref<Dish[]>([])
const stations = ref<Station[]>([])
const keyword = ref('')
const categoryFilter = ref('')

const dialogVisible = ref(false)
const form = reactive({
  name: '',
  category: '主食炒饭',
  description: '',
  imageUrl: '/images/dishes/egg-fried-rice.jpg',
  variantLabel: '标准份',
  stationId: '11',
  maxBatchQty: 4,
  batchMinutes: 5,
})

const stationNameMap = computed(() => {
  const m = new Map<string, string>()
  stations.value.forEach((s) => m.set(s.id, s.name))
  return m
})

const categories = computed(() => {
  const set = new Set<string>()
  dishes.value.forEach((d) => set.add(d.category))
  return Array.from(set)
})

const filteredDishes = computed(() =>
  dishes.value.filter((d) => {
    if (categoryFilter.value && d.category !== categoryFilter.value) return false
    const kw = keyword.value.trim()
    if (kw && !d.name.includes(kw) && !d.description.includes(kw)) return false
    return true
  }),
)

async function loadStallDishes() {
  if (!selectedStallId.value) return
  const [dishList, stationList] = await Promise.all([
    adminApi.listDishes(selectedStallId.value),
    adminApi.listStations(selectedStallId.value),
  ])
  dishes.value = dishList
  stations.value = stationList
  if (stationList.length > 0) {
    form.stationId = stationList[0].id
  }
}

async function handleCreateDish() {
  if (!form.name.trim()) return
  await adminApi.createDish(selectedStallId.value, {
    name: form.name.trim(),
    category: form.category.trim() || '招牌主食',
    description: form.description.trim() || '现点现做，窗口凭码自提',
    imageUrl: form.imageUrl,
    variants: [
      {
        label: form.variantLabel.trim() || '标准份',
        stationId: form.stationId,
        maxBatchQty: form.maxBatchQty,
        batchMinutes: form.batchMinutes,
        enabled: true,
      },
    ],
  })
  dialogVisible.value = false
  form.name = ''
  form.description = ''
  await loadStallDishes()
}

async function toggleVariantEnabled(dish: Dish, variantId: string) {
  const updatedVariants = dish.variants.map((v) =>
    v.id === variantId ? { ...v, enabled: !v.enabled } : v,
  )
  await adminApi.updateDish(selectedStallId.value, dish.id, {
    name: dish.name,
    category: dish.category,
    description: dish.description,
    imageUrl: dish.imageUrl,
    variants: updatedVariants,
  })
  await loadStallDishes()
}

watch(selectedStallId, loadStallDishes)

onMounted(async () => {
  const canteens = await adminApi.listCanteens()
  const nested = await Promise.all(canteens.map((c) => adminApi.listStalls(c.id)))
  stalls.value = nested.flat()
  await loadStallDishes()
})
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedStallId" style="width: 190px">
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-select v-model="categoryFilter" placeholder="全部分类" clearable style="width: 140px">
          <el-option v-for="cat in categories" :key="cat" :label="cat" :value="cat" />
        </el-select>
        <el-input v-model="keyword" placeholder="搜索菜品名称或简介" clearable style="width: 220px" />
      </div>
      <el-button type="primary" @click="dialogVisible = true">新增菜品与规格</el-button>
    </div>

    <div class="table-card">
      <el-table :data="filteredDishes" stripe>
        <el-table-column label="菜品" min-width="260">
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

        <el-table-column prop="category" label="分类" width="120">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ row.category }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="制作规格与工位工时（支持软停用）" min-width="380">
          <template #default="{ row }">
            <div class="variant-list">
              <div v-for="v in row.variants" :key="v.id" class="variant-row">
                <div class="variant-meta tabular-nums">
                  <strong>{{ v.label }}</strong>
                  <span>{{ stationNameMap.get(v.stationId) || `工位 #${v.stationId}` }}</span>
                  <span>每批最多 {{ v.maxBatchQty }} 份 · {{ v.batchMinutes }} 分钟</span>
                </div>
                <div class="variant-actions">
                  <el-tag :type="v.enabled ? 'success' : 'info'" size="small">
                    {{ v.enabled ? '启用' : '已软停用' }}
                  </el-tag>
                  <el-button link type="primary" size="small" @click="toggleVariantEnabled(row as Dish, v.id)">
                    {{ v.enabled ? '软停用' : '恢复启用' }}
                  </el-button>
                </div>
              </div>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" title="新增菜品与默认制作规格" width="520px">
      <el-form label-position="top">
        <el-form-item label="菜品名称">
          <el-input v-model="form.name" placeholder="例如：黑椒牛柳炒饭" />
        </el-form-item>
        <div class="form-2col">
          <el-form-item label="菜品分类">
            <el-input v-model="form.category" placeholder="例如：主食炒饭" />
          </el-form-item>
          <el-form-item label="默认规格名称">
            <el-input v-model="form.variantLabel" placeholder="例如：标准份" />
          </el-form-item>
        </div>
        <div class="form-3col">
          <el-form-item label="关联制作工位">
            <el-select v-model="form.stationId" style="width: 100%">
              <el-option v-for="st in stations" :key="st.id" :label="st.name" :value="st.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="每批上限(份)">
            <el-input-number v-model="form.maxBatchQty" :min="1" :max="20" style="width: 100%" />
          </el-form-item>
          <el-form-item label="标准工时(分)">
            <el-input-number v-model="form.batchMinutes" :min="1" :max="60" style="width: 100%" />
          </el-form-item>
        </div>
        <el-form-item label="菜品简介">
          <el-input v-model="form.description" type="textarea" :rows="2" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="handleCreateDish">保存</el-button>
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
  gap: 12px;
}

.dish-thumb {
  width: 52px;
  height: 52px;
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
  gap: 10px;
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

.form-3col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
</style>
