<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api/client'
import type { Canteen } from '@/types/api'

const canteens = ref<Canteen[]>([])
const stallCounts = ref<Record<string, number>>({})
const keyword = ref('')
const statusFilter = ref<'ALL' | 'ENABLED' | 'DISABLED'>('ALL')
const dialogVisible = ref(false)
const editingId = ref<string | null>(null)
const form = reactive({ name: '', enabled: true })

const filteredList = computed(() =>
  canteens.value.filter((c) => {
    if (keyword.value.trim() && !c.name.includes(keyword.value.trim())) return false
    if (statusFilter.value === 'ENABLED' && !c.enabled) return false
    if (statusFilter.value === 'DISABLED' && c.enabled) return false
    return true
  }),
)

async function loadData() {
  canteens.value = await adminApi.listCanteens()
  const counts: Record<string, number> = {}
  await Promise.all(
    canteens.value.map(async (c) => {
      const stalls = await adminApi.listStalls(c.id)
      counts[c.id] = stalls.length
    }),
  )
  stallCounts.value = counts
}

function openCreate() {
  editingId.value = null
  form.name = ''
  form.enabled = true
  dialogVisible.value = true
}

function openEdit(row: Canteen) {
  editingId.value = row.id
  form.name = row.name
  form.enabled = row.enabled
  dialogVisible.value = true
}

async function handleSave() {
  if (!form.name.trim()) return
  if (editingId.value) {
    await adminApi.updateCanteen(editingId.value, { name: form.name.trim(), enabled: form.enabled })
  } else {
    await adminApi.createCanteen({ name: form.name.trim(), enabled: form.enabled })
  }
  dialogVisible.value = false
  await loadData()
}

async function toggleEnabled(row: Canteen) {
  await adminApi.updateCanteen(row.id, { name: row.name, enabled: !row.enabled })
  await loadData()
}

onMounted(loadData)
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-input v-model="keyword" placeholder="搜索食堂名称" clearable style="width: 220px" />
        <el-select v-model="statusFilter" style="width: 140px">
          <el-option label="全部状态" value="ALL" />
          <el-option label="已启用" value="ENABLED" />
          <el-option label="已停用" value="DISABLED" />
        </el-select>
      </div>
      <el-button type="primary" @click="openCreate">新增食堂</el-button>
    </div>

    <div class="table-card">
      <el-table :data="filteredList" stripe>
        <el-table-column prop="id" label="食堂 ID" width="110" />
        <el-table-column prop="name" label="食堂名称" min-width="200" />
        <el-table-column label="下属档口数" width="130">
          <template #default="{ row }">
            <span class="tabular-nums">{{ stallCounts[row.id] ?? 0 }} 个档口</span>
          </template>
        </el-table-column>
        <el-table-column label="营业状态" width="130">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
              {{ row.enabled ? '正常供餐' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="180" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row as Canteen)">编辑</el-button>
            <el-button link :type="row.enabled ? 'warning' : 'success'" @click="toggleEnabled(row as Canteen)">
              {{ row.enabled ? '停用' : '启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="editingId ? '编辑食堂' : '新增食堂'" width="420px">
      <el-form label-position="top">
        <el-form-item label="食堂名称">
          <el-input v-model="form.name" placeholder="例如：第三食堂（紫荆园）" />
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
