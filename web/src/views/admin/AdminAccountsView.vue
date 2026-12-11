<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { AdminAccount, Role, Stall } from '@/types/api'
import { ROLE_LABELS } from '@/utils/format'

const accounts = ref<AdminAccount[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const stalls = ref<Stall[]>([])
const roleFilter = ref<Role | ''>('')
const loading = ref(false)
const busyAccountId = ref<string | null>(null)
const saving = ref(false)
const feedback = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

const createDialogVisible = ref(false)
const createFormError = ref('')
const createForm = reactive<{
  loginName: string
  role: Role
  initialPassword: string
  stallIds: string[]
}>({
  loginName: '',
  role: 'STAFF',
  initialPassword: '',
  stallIds: [],
})

const editDialogVisible = ref(false)
const editingAccount = ref<AdminAccount | null>(null)
const editSessionStale = ref(false)
const editFormError = ref('')
const editForm = reactive<{ role: Role; enabled: boolean; stallIds: string[] }>({
  role: 'STAFF',
  enabled: true,
  stallIds: [],
})

const stallNameMap = computed(() => {
  const m = new Map<string, string>()
  stalls.value.forEach((s) => m.set(s.id, s.name))
  return m
})

const filtered = computed(() =>
  accounts.value.filter((a) => !roleFilter.value || a.role === roleFilter.value),
)

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback
  return err instanceof Error ? err.message : fallback
}

async function loadData(preserveFeedback = false): Promise<{ ok: boolean; errorText?: string }> {
  loading.value = true
  try {
    const [accPage, canteens] = await Promise.all([
      adminApi.listAccounts({ page: page.value, pageSize: pageSize.value }),
      adminApi.listCanteens(),
    ])
    accounts.value = accPage.records
    total.value = accPage.total
    const nested = await Promise.all(canteens.map((c) => adminApi.listStalls(c.id)))
    stalls.value = nested.flat()
    return { ok: true }
  } catch (err) {
    const errorText = formatErr(err, '加载账号列表失败')
    if (!preserveFeedback) {
      feedback.value = { type: 'error', text: errorText }
    }
    return { ok: false, errorText }
  } finally {
    loading.value = false
  }
}

function openCreateDialog() {
  createForm.loginName = ''
  createForm.initialPassword = ''
  createForm.role = 'STAFF'
  createForm.stallIds = stalls.value[0] ? [stalls.value[0].id] : []
  createFormError.value = ''
  createDialogVisible.value = true
}

function openEditDialog(acc: AdminAccount) {
  // 保留打开弹窗时刻的完整账号快照（含 role/enabled/stallIds/version），严禁提交时偷换新版本
  editingAccount.value = {
    ...acc,
    stallIds: [...acc.stallIds],
  }
  editSessionStale.value = false
  editForm.role = acc.role
  editForm.enabled = acc.enabled
  editForm.stallIds = [...acc.stallIds]
  editFormError.value = ''
  editDialogVisible.value = true
}

function closeEditDialog() {
  editDialogVisible.value = false
  editingAccount.value = null
  editSessionStale.value = false
  editFormError.value = ''
}

async function toggleEnabled(acc: AdminAccount) {
  if (busyAccountId.value === acc.id) return
  // 操作意图与提交版本均严格以用户点击时看到的账号快照为准，禁止先 GET 再对最新状态取反
  const targetEnabled = !acc.enabled
  busyAccountId.value = acc.id
  feedback.value = null
  try {
    await adminApi.updateAccount(acc.id, {
      role: acc.role,
      enabled: targetEnabled,
      stallIds: acc.role === 'STAFF' ? [...acc.stallIds] : [],
      version: acc.version,
    })
    feedback.value = {
      type: 'success',
      text: `账号 ${acc.loginName} 已${targetEnabled ? '恢复启用' : '禁用（服务端将立即失效其现有 Session）'}`,
    }
    await loadData(true)
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 409 && err.reason === 'VERSION_CONFLICT') {
      const refreshResult = await loadData(true)
      feedback.value = {
        type: 'error',
        text: refreshResult.ok
          ? `版本冲突（409 VERSION_CONFLICT）：账号 ${acc.loginName} 已被其他管理员修改，未执行${targetEnabled ? '启用' : '禁用'}操作。已刷新最新账号列表，请核对最新状态后重新确认。`
          : `版本冲突（409 VERSION_CONFLICT）：账号 ${acc.loginName} 已被其他管理员修改，未执行${targetEnabled ? '启用' : '禁用'}操作；刷新列表失败（${refreshResult.errorText || '网络异常'}），请手动刷新后核对。`,
      }
    } else {
      feedback.value = { type: 'error', text: formatErr(err, '更新账号状态失败') }
    }
  } finally {
    busyAccountId.value = null
  }
}

async function createNewAccount() {
  createFormError.value = ''
  const loginName = createForm.loginName.trim()
  if (loginName.length < 3) {
    createFormError.value = '登录名长度至少 3 位字符'
    return
  }
  if (createForm.initialPassword.length < 6) {
    createFormError.value = '初始密码长度至少 6 位'
    return
  }

  saving.value = true
  feedback.value = null
  try {
    await adminApi.createAccount({
      loginName,
      role: createForm.role,
      initialPassword: createForm.initialPassword,
      stallIds: createForm.role === 'STAFF' ? createForm.stallIds : [],
    })
    createDialogVisible.value = false
    feedback.value = { type: 'success', text: `已创建本地账号「${loginName}」` }
    await loadData(true)
  } catch (err) {
    createFormError.value = formatErr(err, '创建账号失败')
  } finally {
    saving.value = false
  }
}

async function saveAccountEdit() {
  if (!editDialogVisible.value || !editingAccount.value || editSessionStale.value || saving.value) {
    return
  }
  const snapshot = editingAccount.value
  editFormError.value = ''
  saving.value = true
  feedback.value = null
  try {
    await adminApi.updateAccount(snapshot.id, {
      role: editForm.role,
      enabled: editForm.enabled,
      stallIds: editForm.role === 'STAFF' ? [...editForm.stallIds] : [],
      version: snapshot.version,
    })
    editDialogVisible.value = false
    editingAccount.value = null
    editSessionStale.value = false
    feedback.value = {
      type: 'success',
      text: `已更新账号「${snapshot.loginName}」的角色与档口权限`,
    }
    await loadData(true)
  } catch (err) {
    if (err instanceof ApiError && err.httpStatus === 409 && err.reason === 'VERSION_CONFLICT') {
      // 收到 409 冲突立即使当前旧编辑会话失效，禁止将最新 version 填入旧表单再次提交
      editSessionStale.value = true
      const refreshResult = await loadData(true)
      const msg = refreshResult.ok
        ? `版本冲突（409 VERSION_CONFLICT）：账号「${snapshot.loginName}」已被其他管理员修改，当前编辑会话已失效。已刷新最新账号列表，请关闭窗口后重新打开最新数据并确认。`
        : `版本冲突（409 VERSION_CONFLICT）：账号「${snapshot.loginName}」已被其他管理员修改，当前编辑会话已失效；刷新列表失败（${refreshResult.errorText || '网络异常'}），请关闭窗口并手动刷新后再重新打开。`
      editFormError.value = msg
      feedback.value = { type: 'error', text: msg }
    } else {
      editFormError.value = formatErr(err, '更新账号权限失败')
    }
  } finally {
    saving.value = false
  }
}

function handlePageChange(nextPage: number) {
  page.value = nextPage
  void loadData()
}

onMounted(() => loadData())
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="roleFilter" placeholder="全部角色" clearable style="width: 170px">
          <el-option label="学生 (STUDENT)" value="STUDENT" />
          <el-option label="档口工作人员 (STAFF)" value="STAFF" />
          <el-option label="平台管理员 (ADMIN)" value="ADMIN" />
        </el-select>
        <span class="total-hint tabular-nums">共 {{ total }} 个本地账号</span>
      </div>
      <div class="filter-right">
        <el-button :loading="loading" @click="loadData()">刷新</el-button>
        <el-button type="primary" @click="openCreateDialog">创建本地账号</el-button>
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
      <el-table v-loading="loading" :data="filtered" stripe>
        <el-table-column prop="id" label="账号 ID" width="110" />
        <el-table-column prop="loginName" label="登录名 / 学号" width="175" />
        <el-table-column label="身份角色" width="150">
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="row.role === 'ADMIN' ? 'danger' : row.role === 'STAFF' ? 'warning' : 'primary'"
            >
              {{ ROLE_LABELS[row.role as Role] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="授权档口范围" min-width="230">
          <template #default="{ row }">
            <div v-if="row.stallIds.length > 0" class="stall-tags">
              <el-tag v-for="sid in row.stallIds" :key="sid" size="small" effect="plain">
                #{{ sid }} {{ stallNameMap.get(sid) || '档口' }}
              </el-tag>
            </div>
            <span v-else class="muted-text">空数组（按契约无档口绑定）</span>
          </template>
        </el-table-column>
        <el-table-column label="账号状态" width="110">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
              {{ row.enabled ? '已启用' : '已禁用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="版本" width="80">
          <template #default="{ row }">
            <el-tag size="small" effect="plain" class="tabular-nums">v{{ row.version }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="210" align="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditDialog(row as AdminAccount)">
              编辑权限
            </el-button>
            <el-button
              link
              :type="row.enabled ? 'warning' : 'success'"
              :disabled="busyAccountId === row.id"
              @click="toggleEnabled(row as AdminAccount)"
            >
              {{ row.enabled ? '禁用账号' : '恢复启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div v-if="total > pageSize" class="pagination-row">
        <el-pagination
          background
          layout="prev, pager, next"
          :current-page="page"
          :page-size="pageSize"
          :total="total"
          @current-change="handlePageChange"
        />
      </div>
    </div>

    <!-- 创建账号弹窗 -->
    <el-dialog v-model="createDialogVisible" title="创建本地账号" width="450px">
      <el-form label-position="top">
        <el-form-item label="登录名 / 学号" required>
          <el-input
            v-model="createForm.loginName"
            placeholder="例如：staff02 或 2025010999"
            @input="createFormError = ''"
          />
        </el-form-item>
        <el-form-item label="初始密码（至少 6 位）" required>
          <el-input
            v-model="createForm.initialPassword"
            type="password"
            show-password
            @input="createFormError = ''"
          />
        </el-form-item>
        <el-form-item label="身份角色">
          <el-select v-model="createForm.role" style="width: 100%">
            <el-option label="学生 (STUDENT)" value="STUDENT" />
            <el-option label="档口工作人员 (STAFF)" value="STAFF" />
            <el-option label="平台管理员 (ADMIN)" value="ADMIN" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="createForm.role === 'STAFF'" label="授权档口">
          <el-select v-model="createForm.stallIds" multiple style="width: 100%">
            <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-alert v-if="createFormError" :title="createFormError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="createDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="createNewAccount">创建</el-button>
      </template>
    </el-dialog>

    <!-- 编辑角色与授权档口弹窗 -->
    <el-dialog
      v-model="editDialogVisible"
      title="编辑账号角色与档口权限"
      width="450px"
      @closed="closeEditDialog"
    >
      <el-form v-if="editingAccount" label-position="top">
        <el-form-item label="账号">
          <strong>{{ editingAccount.loginName }}（ID: {{ editingAccount.id }}）</strong>
          <span class="ver-note tabular-nums">打开时版本 v{{ editingAccount.version }}</span>
        </el-form-item>
        <el-form-item label="身份角色">
          <el-select v-model="editForm.role" :disabled="editSessionStale" style="width: 100%">
            <el-option label="学生 (STUDENT)" value="STUDENT" />
            <el-option label="档口工作人员 (STAFF)" value="STAFF" />
            <el-option label="平台管理员 (ADMIN)" value="ADMIN" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="editForm.role === 'STAFF'" label="授权档口（多选）">
          <el-select v-model="editForm.stallIds" multiple :disabled="editSessionStale" style="width: 100%">
            <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="启用状态">
          <el-switch
            v-model="editForm.enabled"
            :disabled="editSessionStale"
            active-text="启用"
            inactive-text="禁用"
          />
        </el-form-item>
        <el-alert v-if="editFormError" :title="editFormError" type="error" show-icon :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="closeEditDialog">
          {{ editSessionStale ? '关闭并重新选择' : '取消' }}
        </el-button>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="editSessionStale"
          @click="saveAccountEdit"
        >
          保存更改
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
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.total-hint {
  font-size: 12.5px;
  color: #6b7280;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.stall-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.muted-text {
  font-size: 12px;
  color: #9ca3af;
}

.ver-note {
  margin-left: 8px;
  font-size: 12px;
  color: #6b7280;
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
</style>
