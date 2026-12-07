<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api/client'
import type { Canteen, Stall } from '@/types/api'

const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const selectedCanteenId = ref('')
const keyword = ref('')
const dialogVisible = ref(false)
const editingStall = ref<Stall | null>(null)
const form = reactive({ canteenId: '1', name: '', pickupLocation: '', enabled: true })

const canteenMap = computed(() => {
  const m = new Map<string, string>()
  canteens.value.forEach((c) => m.set(c.id, c.name))
  return m
})

const filteredStalls = computed(() =>
  stalls.value.filter((s) => {
    if (selectedCanteenId.value && s.canteenId !== selectedCanteenId.value) return false
    const kw = keyword.value.trim()
    if (kw && !s.name.includes(kw) && !s.pickupLocation.includes(kw)) return false
    return true
  }),
)

async function loadData() {
  canteens.value = await adminApi.listCanteens()
  const nested = await Promise.all(canteens.value.map((c) => adminApi.listStalls(c.id)))
  stalls.value = nested.flat()
}

function openCreate() {
  editingStall.value = null
  form.canteenId = selectedCanteenId.value || canteens.value[0]?.id || '1'
  form.name = ''
  form.pickupLocation = ''
  form.enabled = true
  dialogVisible.value = true
}

function openEdit(row: Stall) {
  editingStall.value = row
  form.canteenId = row.canteenId
  form.name = row.name
  form.pickupLocation = row.pickupLocation
  form.enabled = row.enabled
  dialogVisible.value = true
}

async function handleSave() {
  if (!form.name.trim() || !form.pickupLocation.trim()) return
  if (editingStall.value) {
    await adminApi.updateStall(editingStall.value.canteenId, editingStall.value.id, {
      name: form.name.trim(),
      pickupLocation: form.pickupLocation.trim(),
      enabled: form.enabled,
    })
  } else {
    await adminApi.createStall(form.canteenId, {
      name: form.name.trim(),
      pickupLocation: form.pickupLocation.trim(),
      enabled: form.enabled,
    })
  }
  dialogVisible.value = false
  await loadData()
}

async function toggleEnabled(row: Stall) {
  await adminApi.updateStall(row.canteenId, row.id, {
    name: row.name,
    pickupLocation: row.pickupLocation,
    enabled: !row.enabled,
  })
  await loadData()
}

onMounted(loadData)
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedCanteenId" placeholder="按食堂筛选" clearable style="width: 190px">
          <el-option label="全部食堂" value="" />
          <el-option v-for="c in canteens" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <el-input v-model="keyword" placeholder="搜索档口名或取餐位置" clearable style="width: 240px" />
      </div>
      <el-button type="primary" @click="openCreate">新增档口</el-button>
    </div>

    <div class="table-card">
      <el-table :data="filteredStalls" stripe>
        <el-table-column prop="id" label="档口 ID" width="100" />
        <el-table-column prop="name" label="档口名称" width="180" />
        <el-table-column label="所属食堂" width="180">
          <template #default="{ row }">{{ canteenMap.get(row.canteenId) || row.canteenId }}</template>
        </el-table-column>
        <el-table-column prop="pickupLocation" label="自提取餐窗口位置" min-width="210" />
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
              {{ row.enabled ? '营业中' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row as Stall)">编辑</el-button>
            <el-button link :type="row.enabled ? 'warning' : 'success'" @click="toggleEnabled(row as Stall)">
              {{ row.enabled ? '停用' : '启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="editingStall ? '编辑档口' : '新增档口'" width="460px">
      <el-form label-position="top">
        <el-form-item label="所属食堂">
          <el-select v-model="form.canteenId" :disabled="Boolean(editingStall)" style="width: 100%">
            <el-option v-for="c in canteens" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="档口名称">
          <el-input v-model="form.name" placeholder="例如：铁板拌饭档" />
        </el-form-item>
        <el-form-item label="取餐窗口位置">
          <el-input v-model="form.pickupLocation" placeholder="例如：一食堂二楼 10 号窗" />
        </el-form-item>
        <el-form-item label="启用状态">
          <el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="handleSave">保存</el-button>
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
</style>
