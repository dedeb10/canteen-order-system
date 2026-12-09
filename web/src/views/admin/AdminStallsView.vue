<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { adminApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { AdminAccount, Canteen, Stall } from '@/types/api'

const router = useRouter()

const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const staffAccounts = ref<AdminAccount[]>([])
const selectedCanteenId = ref('')
const keyword = ref('')
const loading = ref(false)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

const dialogVisible = ref(false)
const editingStall = ref<Stall | null>(null)
const formError = ref('')
const form = reactive({ canteenId: '', name: '', pickupLocation: '', enabled: true })

// 档口负责人（STAFF）关联弹窗：打开时分页拉取完整 STAFF 快照（含 version/role/enabled/stallIds），提交时严格使用原始快照 version，遇 409 立即停止并报告部分成功
const managerDialogVisible = ref(false)
const managerTargetStall = ref<Stall | null>(null)
const managerSnapshots = ref<Map<string, AdminAccount>>(new Map())
const managerDialogStale = ref(false)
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
  const map = new Map<string, AdminAccount[]>()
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

async function fetchFreshStaffAccounts(): Promise<AdminAccount[]> {
  const allAccounts = await adminApi.listAllAccounts()
  return allAccounts.filter((a) => a.role === 'STAFF')
}

async function loadData(preserveFeedback = false): Promise<{ ok: boolean; errorText?: string }> {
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
    return { ok: true }
  } catch (err) {
    const errorText = formatErr(err, '加载档口与负责人数据失败')
    if (!preserveFeedback) {
      feedback.value = { type: 'error', text: errorText }
    }
    return { ok: false, errorText }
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
  managerDialogStale.value = false
  managerSnapshots.value = new Map()
  managerDialogVisible.value = true
  loadingManagers.value = true
  try {
    // 打开弹窗时分页拉取完整 STAFF 账号列表，并为每个账号冻结打开时刻快照（含 version）
    const freshStaff = await fetchFreshStaffAccounts()
    staffAccounts.value = freshStaff
    const snapshots = new Map<string, AdminAccount>()
    freshStaff.forEach((acc) => {
      snapshots.set(acc.id, { ...acc, stallIds: [...acc.stallIds] })
    })
    managerSnapshots.value = snapshots
    const assigned = freshStaff.filter((acc) => acc.stallIds.includes(stall.id)).map((a) => a.id)
    initialAssignedIds.value = [...assigned]
    selectedManagerIds.value = [...assigned]
  } catch (err) {
    managerDialogStale.value = true
    managerDialogError.value = formatErr(err, '刷新最新账号列表失败，请关闭窗口后重试')
  } finally {
    loadingManagers.value = false
  }
}

function closeManagerDialog() {
  managerDialogVisible.value = false
  managerTargetStall.value = null
  managerSnapshots.value = new Map()
  managerDialogStale.value = false
  managerDialogError.value = ''
}

async function saveManagers() {
  if (
    !managerDialogVisible.value ||
    !managerTargetStall.value ||
    managerDialogStale.value ||
    savingManagers.value
  ) {
    return
  }
  const targetStall = managerTargetStall.value
  const targetStallId = targetStall.id
  const initialSet = new Set(initialAssignedIds.value)
  const selectedSet = new Set(selectedManagerIds.value)

  const addedIds = selectedManagerIds.value.filter((id) => !initialSet.has(id))
  const removedIds = initialAssignedIds.value.filter((id) => !selectedSet.has(id))
  const touchedIds = [...addedIds, ...removedIds]

  if (touchedIds.length === 0) {
    closeManagerDialog()
    return
  }

  savingManagers.value = true
  managerDialogError.value = ''
  feedback.value = null

  const succeededLabels: string[] = []
  try {
    for (let i = 0; i < touchedIds.length; i += 1) {
      const accountId = touchedIds[i]
      const snap = managerSnapshots.value.get(accountId)
      if (!snap) {
        const pendingLabels = touchedIds
          .slice(i + 1)
          .map((id) => managerSnapshots.value.get(id)?.loginName ?? `#${id}`)
        managerDialogStale.value = true
        const refreshResult = await loadData(true)
        const report = `账号 #${accountId} 缺少打开时快照，已停止提交。已成功：${succeededLabels.length > 0 ? succeededLabels.join('、') : '无'}；尚未提交：${pendingLabels.length > 0 ? pendingLabels.join('、') : '无'}。${refreshResult.ok ? '已刷新账号列表，请重新打开授权窗口确认。' : `刷新失败（${refreshResult.errorText || '网络异常'}），请手动刷新后重试。`}`
        managerDialogError.value = report
        feedback.value = { type: 'error', text: report }
        return
      }

      const shouldAssign = selectedSet.has(accountId)
      const nextStallIds = shouldAssign
        ? Array.from(new Set([...snap.stallIds, targetStallId]))
        : snap.stallIds.filter((sid) => sid !== targetStallId)

      const unchanged =
        nextStallIds.length === snap.stallIds.length &&
        nextStallIds.every((id) => snap.stallIds.includes(id))
      if (unchanged) continue

      try {
        // 严格携带打开窗口时冻结的原始快照 version、role、enabled 与其他档口授权，禁止偷换最新 version
        await adminApi.updateAccount(snap.id, {
          role: snap.role,
          enabled: snap.enabled,
          stallIds: nextStallIds,
          version: snap.version,
        })
        succeededLabels.push(snap.loginName)
      } catch (err) {
        // 多账号授权为独立 HTTP PUT：一旦任一账号冲突或失败，立即停止剩余提交，不自动重试，明确报告已成功/冲突/未提交
        const pendingLabels = touchedIds
          .slice(i + 1)
          .map((id) => managerSnapshots.value.get(id)?.loginName ?? `#${id}`)
        managerDialogStale.value = true
        const refreshResult = await loadData(true)
        const isConflict =
          err instanceof ApiError && err.httpStatus === 409 && err.reason === 'VERSION_CONFLICT'
        const prefix =
          succeededLabels.length > 0
            ? isConflict
              ? '部分更新中止（409 VERSION_CONFLICT）'
              : '部分更新中止'
            : isConflict
              ? '版本冲突（409 VERSION_CONFLICT）'
              : '更新档口负责人失败'
        const failedDetail = isConflict
          ? `版本冲突：${snap.loginName}`
          : `提交失败：${snap.loginName}（${formatErr(err, '请求失败')}）`
        const refreshNote = refreshResult.ok
          ? '已刷新最新账号列表，请关闭并重新打开授权窗口核对后再继续。'
          : `刷新账号列表失败（${refreshResult.errorText || '网络异常'}），请关闭窗口并手动刷新后再核对。`
        const report = `${prefix}：已成功：${succeededLabels.length > 0 ? succeededLabels.join('、') : '无'}；${failedDetail}；尚未提交：${pendingLabels.length > 0 ? pendingLabels.join('、') : '无'}。已停止本轮剩余提交且不会自动重试。${refreshNote}`
        managerDialogError.value = report
        feedback.value = {
          type: succeededLabels.length > 0 ? 'warning' : 'error',
          text: report,
        }
        return
      }
    }

    closeManagerDialog()
    feedback.value = {
      type: 'success',
      text: `已更新档口「${targetStall.name}」的关联负责人（同步更新 ${succeededLabels.length} 个 STAFF 账号，保留原始启停状态与其他已授权档口）`,
    }
    await loadData(true)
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
    <el-dialog
      v-model="managerDialogVisible"
      title="关联档口负责人（STAFF 权限范围）"
      width="500px"
      @closed="closeManagerDialog"
    >
      <div v-if="managerTargetStall" v-loading="loadingManagers" class="manager-dialog-body">
        <div class="target-stall-box">
          <div>
            <strong>#{{ managerTargetStall.id }} {{ managerTargetStall.name }}</strong>
            <span class="target-loc">{{ managerTargetStall.pickupLocation }}</span>
          </div>
          <el-button link type="primary" size="small" @click="closeManagerDialog(); router.push('/admin/accounts')">
            在账号权限页管理 →
          </el-button>
        </div>

        <el-form label-position="top">
          <el-form-item label="选择负责该档口的 STAFF 账号（可多选，仅调整本档口绑定）">
            <el-select
              v-model="selectedManagerIds"
              multiple
              filterable
              :disabled="loadingManagers || managerDialogStale"
              placeholder="选择档口工作人员账号"
              style="width: 100%"
            >
              <el-option
                v-for="acc in staffAccounts"
                :key="acc.id"
                :label="`${acc.loginName}${acc.enabled ? '' : '（已禁用）'} · v${acc.version} · 当前管辖 ${acc.stallIds.length} 档口`"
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
          安全说明：打开弹窗时分页获取完整 STAFF 账号快照及其乐观锁版本号（<code>version</code>），提交时携带原始快照版本并保留角色（<code>role</code>）、启停状态（<code>enabled</code>）与其他已授权档口；若期间账号被其他管理员修改，服务端将返回 409 VERSION_CONFLICT 并立即停止剩余提交，需重新打开窗口核对确认。
        </p>
      </div>
      <template #footer>
        <el-button @click="closeManagerDialog">
          {{ managerDialogStale ? '关闭并重新选择' : '取消' }}
        </el-button>
        <el-button
          type="primary"
          :loading="savingManagers"
          :disabled="loadingManagers || managerDialogStale"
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
