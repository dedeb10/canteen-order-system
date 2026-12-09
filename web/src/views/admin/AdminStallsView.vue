<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { adminApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { Account, Canteen, Stall } from '@/types/api'

const router = useRouter()

const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const staffAccounts = ref<Account[]>([])
const selectedCanteenId = ref('')
const keyword = ref('')
const loading = ref(false)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

const dialogVisible = ref(false)
const editingStall = ref<Stall | null>(null)
const formError = ref('')
const form = reactive({ canteenId: '', name: '', pickupLocation: '', enabled: true })

// 档口负责人（STAFF）关联弹窗：仅操作管理员显式勾选增删的 stallIds，提交前重新分页拉取最新账号，绝不覆盖 role/enabled/其他档口
const managerDialogVisible = ref(false)
const managerTargetStall = ref<Stall | null>(null)
const initialAssignedIds = ref<string[]>([])
const selectedManagerIds = ref<string[]>([])
const loadingManagers = ref(false)
const savingManagers = ref(false)
const managerDialogError = ref('')

const canteenMap = computed(() => {
  const m = new Map<string, string>()
  canteens.value.forEach((c) => m.set(c.id, c.name))
  return m
})

const managersByStall = computed(() => {
  const map = new Map<string, Account[]>()
  staffAccounts.value.forEach((acc) => {
    acc.stallIds.forEach((sid) => {
      const list = map.get(sid) ?? []
      list.push(acc)
      map.set(sid, list)
    })
  })
  return map
})

const filteredStalls = computed(() =>
  stalls.value.filter((s) => {
    if (selectedCanteenId.value && s.canteenId !== selectedCanteenId.value) return false
    const kw = keyword.value.trim().toLowerCase()
    if (
      kw &&
      !s.name.toLowerCase().includes(kw) &&
      !s.pickupLocation.toLowerCase().includes(kw)
    ) {
      return false
    }
    return true
  }),
)

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback
  return err instanceof Error ? err.message : fallback
}

async function fetchFreshStaffAccounts(): Promise<Account[]> {
  const allAccounts = await adminApi.listAllAccounts()
  return allAccounts.filter((a) => a.role === 'STAFF')
}

async function loadData(preserveFeedback = false) {
  loading.value = true
  try {
    const [canteenList, freshStaff] = await Promise.all([
      adminApi.listCanteens(),
      fetchFreshStaffAccounts(),
    ])
    canteens.value = canteenList
    staffAccounts.value = freshStaff
    const nested = await Promise.all(canteenList.map((c) => adminApi.listStalls(c.id)))
    stalls.value = nested.flat()
  } catch (err) {
    if (!preserveFeedback) {
      feedback.value = { type: 'error', text: formatErr(err, '加载档口与负责人数据失败') }
    }
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editingStall.value = null
  form.canteenId = selectedCanteenId.value || canteens.value[0]?.id || ''
  form.name = ''
  form.pickupLocation = ''
  form.enabled = true
  formError.value = ''
  dialogVisible.value = true
}

function openEdit(row: Stall) {
  editingStall.value = row
  form.canteenId = row.canteenId
  form.name = row.name
  form.pickupLocation = row.pickupLocation
  form.enabled = row.enabled
  formError.value = ''
  dialogVisible.value = true
}

async function handleSave() {
  const name = form.name.trim()
  const pickupLocation = form.pickupLocation.trim()
  if (!form.canteenId) {
    formError.value = '请选择所属食堂'
    return
  }
  if (!name) {
    formError.value = '请输入档口名称'
    return
  }
  if (!pickupLocation) {
    formError.value = '请输入自提取餐窗口位置'
    return
  }

  saving.value = true
  formError.value = ''
  feedback.value = null
  try {
    if (editingStall.value) {
      await adminApi.updateStall(editingStall.value.canteenId, editingStall.value.id, {
        name,
        pickupLocation,
        enabled: form.enabled,
      })
      feedback.value = { type: 'success', text: `已更新档口「${name}」配置` }
    } else {
      await adminApi.createStall(form.canteenId, {
        name,
        pickupLocation,
        enabled: form.enabled,
      })
      feedback.value = { type: 'success', text: `已新增档口「${name}」` }
    }
    dialogVisible.value = false
    await loadData(true)
  } catch (err) {
    formError.value = formatErr(err, '保存档口失败')
  } finally {
    saving.value = false
  }
}

async function toggleEnabled(row: Stall) {
  feedback.value = null
  try {
    const nextEnabled = !row.enabled
    await adminApi.updateStall(row.canteenId, row.id, {
      name: row.name,
      pickupLocation: row.pickupLocation,
      enabled: nextEnabled,
    })
    feedback.value = {
      type: 'success',
      text: `档口「${row.name}」已${nextEnabled ? '恢复营业' : '停用'}`,
    }
    await loadData(true)
  } catch (err) {
    feedback.value = { type: 'error', text: formatErr(err, '切换档口状态失败') }
  }
}

async function openManagerDialog(stall: Stall) {
  managerTargetStall.value = stall
  managerDialogError.value = ''
  managerDialogVisible.value = true
  loadingManagers.value = true
  try {
    // 打开弹窗时先分页拉取最新全量 STAFF 账号，避免展示过期启用状态或漏掉后续分页账号
    const freshStaff = await fetchFreshStaffAccounts()
    staffAccounts.value = freshStaff
    const assigned = freshStaff.filter((acc) => acc.stallIds.includes(stall.id)).map((a) => a.id)
    initialAssignedIds.value = [...assigned]
    selectedManagerIds.value = [...assigned]
  } catch (err) {
    managerDialogError.value = formatErr(err, '刷新最新账号列表失败，请重试')
  } finally {
    loadingManagers.value = false
  }
}

async function saveManagers() {
  if (!managerTargetStall.value) return
  const targetStallId = managerTargetStall.value.id
  const initialSet = new Set(initialAssignedIds.value)
  const selectedSet = new Set(selectedManagerIds.value)

  const addedIds = selectedManagerIds.value.filter((id) => !initialSet.has(id))
  const removedIds = initialAssignedIds.value.filter((id) => !selectedSet.has(id))
  const touchedIds = [...addedIds, ...removedIds]

  if (touchedIds.length === 0) {
    managerDialogVisible.value = false
    return
  }

  savingManagers.value = true
  managerDialogError.value = ''
  feedback.value = null
  try {
    // 发起完整 PUT 前强制重新分页拉取最新全量账号，严格保留最新 role / enabled / 其他已有档口授权
    const latestAll = await adminApi.listAllAccounts()
    const latestById = new Map<string, Account>()
    latestAll.forEach((acc) => latestById.set(acc.id, acc))

    let updatedCount = 0
    const skippedReasons: string[] = []

    for (const accountId of touchedIds) {
      const latest = latestById.get(accountId)
      if (!latest) {
        skippedReasons.push(`账号 #${accountId} 已不存在`)
        continue
      }
      if (latest.role !== 'STAFF') {
        skippedReasons.push(`账号 ${latest.loginName} 当前角色已变更为 ${latest.role}，未做覆盖`)
        continue
      }

      const shouldAssign = selectedSet.has(accountId)
      const nextStallIds = shouldAssign
        ? Array.from(new Set([...latest.stallIds, targetStallId]))
        : latest.stallIds.filter((sid) => sid !== targetStallId)

      const unchanged =
        nextStallIds.length === latest.stallIds.length &&
        nextStallIds.every((id) => latest.stallIds.includes(id))
      if (unchanged) continue

      await adminApi.updateAccount(latest.id, {
        role: latest.role,
        enabled: latest.enabled,
        stallIds: nextStallIds,
      })
      updatedCount += 1
    }

    managerDialogVisible.value = false
    if (skippedReasons.length > 0) {
      feedback.value = {
        type: 'warning',
        text: `已更新 ${updatedCount} 个 STAFF 账号的档口授权；跳过 ${skippedReasons.length} 项（${skippedReasons.join('；')}）`,
      }
    } else {
      feedback.value = {
        type: 'success',
        text: `已更新档口「${managerTargetStall.value.name}」的关联负责人（同步更新 ${updatedCount} 个 STAFF 账号，保留最新启用状态与已有其他档口授权）`,
      }
    }
    await loadData(true)
  } catch (err) {
    managerDialogError.value = formatErr(err, '更新档口负责人关联失败')
  } finally {
    savingManagers.value = false
  }
}

onMounted(() => loadData())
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
      <div class="filter-right">
        <el-button @click="router.push('/admin/accounts')">前往账号权限统一管理</el-button>
        <el-button :loading="loading" @click="loadData()">刷新</el-button>
        <el-button type="primary" :disabled="canteens.length === 0" @click="openCreate">
          新增档口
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

    <div class="table-card">
      <el-table v-loading="loading" :data="filteredStalls" stripe>
        <el-table-column prop="id" label="档口 ID" width="95" />
        <el-table-column prop="name" label="档口名称" width="165" />
        <el-table-column label="所属食堂" width="165">
          <template #default="{ row }">{{ canteenMap.get(row.canteenId) || row.canteenId }}</template>
        </el-table-column>
        <el-table-column prop="pickupLocation" label="自提取餐窗口位置" min-width="195" />
        <el-table-column label="关联档口负责人 (STAFF)" min-width="200">
          <template #default="{ row }">
            <div v-if="(managersByStall.get(row.id) ?? []).length > 0" class="manager-tags">
              <el-tag
                v-for="acc in managersByStall.get(row.id)"
                :key="acc.id"
                size="small"
                :type="acc.enabled ? 'warning' : 'info'"
                effect="plain"
              >
                {{ acc.loginName }}{{ acc.enabled ? '' : '（已禁用）' }}
              </el-tag>
            </div>
            <span v-else class="muted-text">暂未关联负责人</span>
          </template>
        </el-table-column>
        <el-table-column label="营业状态" width="105">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
              {{ row.enabled ? '营业中' : '已停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="225" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openManagerDialog(row as Stall)">
              关联负责人
            </el-button>
            <el-button link type="primary" @click="openEdit(row as Stall)">编辑</el-button>
            <el-button
              link
              :type="row.enabled ? 'warning' : 'success'"
              @click="toggleEnabled(row as Stall)"
            >
              {{ row.enabled ? '停用' : '启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新增 / 编辑档口弹窗 -->
    <el-dialog v-model="dialogVisible" :title="editingStall ? '编辑档口' : '新增档口'" width="460px">
      <el-form label-position="top" @submit.prevent="handleSave">
        <el-form-item label="所属食堂" required>
          <el-select v-model="form.canteenId" :disabled="Boolean(editingStall)" style="width: 100%">
            <el-option v-for="c in canteens" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="档口名称" required>
          <el-input v-model="form.name" placeholder="例如：铁板拌饭档" @input="formError = ''" />
        </el-form-item>
        <el-form-item label="自提取餐窗口位置" required>
          <el-input
            v-model="form.pickupLocation"
            placeholder="例如：一食堂二楼 10 号窗"
            @input="formError = ''"
          />
        </el-form-item>
        <el-form-item label="营业状态">
          <el-switch v-model="form.enabled" active-text="营业中" inactive-text="停用" />
        </el-form-item>
        <el-alert v-if="formError" :title="formError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="handleSave">保存</el-button>
      </template>
    </el-dialog>

    <!-- 关联档口负责人弹窗 -->
    <el-dialog v-model="managerDialogVisible" title="关联档口负责人（STAFF 权限范围）" width="500px">
      <div v-if="managerTargetStall" v-loading="loadingManagers" class="manager-dialog-body">
        <div class="target-stall-box">
          <div>
            <strong>#{{ managerTargetStall.id }} {{ managerTargetStall.name }}</strong>
            <span class="target-loc">{{ managerTargetStall.pickupLocation }}</span>
          </div>
          <el-button link type="primary" size="small" @click="managerDialogVisible = false; router.push('/admin/accounts')">
            在账号权限页管理 →
          </el-button>
        </div>

        <el-form label-position="top">
          <el-form-item label="选择负责该档口的 STAFF 账号（可多选，仅调整本档口绑定）">
            <el-select
              v-model="selectedManagerIds"
              multiple
              filterable
              placeholder="选择档口工作人员账号"
              style="width: 100%"
            >
              <el-option
                v-for="acc in staffAccounts"
                :key="acc.id"
                :label="`${acc.loginName}${acc.enabled ? '' : '（已禁用）'} · 当前管辖 ${acc.stallIds.length} 档口`"
                :value="acc.id"
              />
            </el-select>
          </el-form-item>
        </el-form>

        <el-alert
          v-if="managerDialogError"
          :title="managerDialogError"
          type="error"
          show-icon
          :closable="false"
        />

        <p class="manager-note">
          安全说明：保存前将重新分页获取最新账号状态，严格保留目标账号最新的角色（<code>role</code>）、启停状态（<code>enabled</code>）与其他已授权档口，仅增删本档口绑定；如需修改账号启用状态或角色，请前往「账号与权限」。
        </p>
      </div>
      <template #footer>
        <el-button @click="managerDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="savingManagers"
          :disabled="loadingManagers"
          @click="saveManagers"
        >
          保存负责人关联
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
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.manager-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.muted-text {
  font-size: 12px;
  color: #9ca3af;
}

.manager-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.target-stall-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 10px 14px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.target-loc {
  margin-left: 8px;
  color: #64748b;
  font-size: 12px;
}

.manager-note {
  margin: 0;
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}

.manager-note code {
  background: #f1f5f9;
  padding: 1px 5px;
  border-radius: 4px;
}
</style>
