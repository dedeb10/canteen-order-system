<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { Canteen } from '@/types/api'

const canteens = ref<Canteen[]>([])
const stallCounts = ref<Record<string, number>>({})
const keyword = ref('')
const statusFilter = ref<'ALL' | 'ENABLED' | 'DISABLED'>('ALL')
const loading = ref(false)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'error'; text: string } | null>(null)

const dialogVisible = ref(false)
const editingId = ref<string | null>(null)
const formError = ref('')
const form = reactive({ name: '', enabled: true })

const filteredList = computed(() =>
  canteens.value.filter((c) => {
    const kw = keyword.value.trim().toLowerCase()
    if (kw && !c.name.toLowerCase().includes(kw)) return false
    if (statusFilter.value === 'ENABLED' && !c.enabled) return false
    if (statusFilter.value === 'DISABLED' && c.enabled) return false
    return true
  }),
)

const enabledCount = computed(() => canteens.value.filter((c) => c.enabled).length)

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback
  return err instanceof Error ? err.message : fallback
}

async function loadData() {
  loading.value = true
  try {
    canteens.value = await adminApi.listCanteens()
    const counts: Record<string, number> = {}
    await Promise.all(
      canteens.value.map(async (c) => {
        const stalls = await adminApi.listStalls(c.id)
        counts[c.id] = stalls.length
      }),
    )
    stallCounts.value = counts
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '加载食堂列表失败') }
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingId.value = null
  form.name = ''
  form.enabled = true
  formError.value = ''
  dialogVisible.value = true
}

function openEdit(row: Canteen) {
  editingId.value = row.id
  form.name = row.name
  form.enabled = row.enabled
  formError.value = ''
  dialogVisible.value = true
}

async function handleSave() {
  const name = form.name.trim()
  if (!name) {
    formError.value = '请输入食堂名称'
    return
  }
  if (name.length < 2 || name.length > 40) {
    formError.value = '食堂名称长度需在 2~40 个字符之间'
    return
  }

  saving.value = true
  formError.value = ''
  feedback.value = null
  try {
    if (editingId.value) {
      await adminApi.updateCanteen(editingId.value, { name, enabled: form.enabled })
      feedback.value = { type: 'success', text: `已更新食堂「${name}」信息` }
    } else {
      await adminApi.createCanteen({ name, enabled: form.enabled })
      feedback.value = { type: 'success', text: `已新增食堂「${name}」` }
    }
    dialogVisible.value = false
    await loadData()
  } catch (err) {
    formError.value = formatErr(err, '保存食堂失败')
  } finally {
    saving.value = false
  }
}

async function toggleEnabled(row: Canteen) {
  feedback.value = null
  try {
    const nextEnabled = !row.enabled
    await adminApi.updateCanteen(row.id, { name: row.name, enabled: nextEnabled })
    feedback.value = {
      type: 'success',
      text: `食堂「${row.name}」已${nextEnabled ? '恢复启用' : '停用'}`,
    }
    await loadData()
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '切换食堂状态失败') }
  }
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
          <el-option label="正常供餐" value="ENABLED" />
          <el-option label="已停用" value="DISABLED" />
        </el-select>
        <span class="summary-chip tabular-nums">
          共 {{ canteens.length }} 个食堂 · 营业中 {{ enabledCount }} 个
        </span>
      </div>
      <div class="filter-right">
        <el-button :loading="loading" @click="loadData">刷新</el-button>
        <el-button type="primary" @click="openCreate">新增食堂</el-button>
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

    <div class="table-card">
      <el-table v-loading="loading" :data="filteredList" stripe>
        <el-table-column prop="id" label="食堂 ID" width="110" />
        <el-table-column prop="name" label="食堂名称" min-width="220" />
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
            <el-button
              link
              :type="row.enabled ? 'warning' : 'success'"
              @click="toggleEnabled(row as Canteen)"
            >
              {{ row.enabled ? '停用' : '启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" :title="editingId ? '编辑食堂' : '新增食堂'" width="430px">
      <el-form label-position="top" @submit.prevent="handleSave">
        <el-form-item label="食堂名称" required>
          <el-input
            v-model="form.name"
            maxlength="40"
            placeholder="例如：第三食堂（紫荆园）"
            @input="formError = ''"
          />
        </el-form-item>
        <el-form-item label="营业状态">
          <el-switch v-model="form.enabled" active-text="正常供餐" inactive-text="停用" />
        </el-form-item>
        <el-alert v-if="formError" :title="formError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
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
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.summary-chip {
  font-size: 12.5px;
  color: #6b7280;
  padding-left: 4px;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}
</style>
