<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { adminApi } from '@/api/client'
import type { Account, Role, Stall } from '@/types/api'
import { ROLE_LABELS } from '@/utils/format'

const accounts = ref<Account[]>([])
const stalls = ref<Stall[]>([])
const roleFilter = ref<Role | ''>('')
const notice = ref('')
const dialogVisible = ref(false)
const form = reactive<{ loginName: string; role: Role; initialPassword: string; stallIds: string[] }>({
  loginName: '',
  role: 'STAFF',
  initialPassword: '',
  stallIds: ['7'],
})

const stallNameMap = computed(() => {
  const m = new Map<string, string>()
  stalls.value.forEach((s) => m.set(s.id, s.name))
  return m
})

const filtered = computed(() =>
  accounts.value.filter((a) => !roleFilter.value || a.role === roleFilter.value),
)

async function loadData() {
  const [accPage, canteens] = await Promise.all([adminApi.listAccounts(), adminApi.listCanteens()])
  accounts.value = accPage.records
  const nested = await Promise.all(canteens.map((c) => adminApi.listStalls(c.id)))
  stalls.value = nested.flat()
}

async function toggleEnabled(acc: Account) {
  await adminApi.updateAccount(acc.id, {
    role: acc.role,
    enabled: !acc.enabled,
    stallIds: acc.stallIds,
  })
  notice.value = `账号 ${acc.loginName} 已${!acc.enabled ? '启用' : '禁用（服务端将立即失效其现有 Session）'}`
  await loadData()
}

async function createNewAccount() {
  if (!form.loginName.trim() || !form.initialPassword.trim()) return
  await adminApi.createAccount({
    loginName: form.loginName.trim(),
    role: form.role,
    initialPassword: form.initialPassword,
    stallIds: form.role === 'STAFF' ? form.stallIds : [],
  })
  dialogVisible.value = false
  form.loginName = ''
  form.initialPassword = ''
  await loadData()
}

onMounted(loadData)
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="roleFilter" placeholder="全部角色" clearable style="width: 160px">
          <el-option label="学生 (STUDENT)" value="STUDENT" />
          <el-option label="档口工作人员 (STAFF)" value="STAFF" />
          <el-option label="平台管理员 (ADMIN)" value="ADMIN" />
        </el-select>
      </div>
      <el-button type="primary" @click="dialogVisible = true">创建本地账号</el-button>
    </div>

    <el-alert v-if="notice" :title="notice" type="info" show-icon closable />

    <div class="table-card">
      <el-table :data="filtered" stripe>
        <el-table-column prop="id" label="账号 ID" width="110" />
        <el-table-column prop="loginName" label="登录名 / 学号" width="180" />
        <el-table-column label="身份角色" width="160">
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="row.role === 'ADMIN' ? 'danger' : row.role === 'STAFF' ? 'warning' : 'primary'"
            >
              {{ ROLE_LABELS[row.role as Role] }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="授权档口范围" min-width="240">
          <template #default="{ row }">
            <div v-if="row.stallIds.length > 0" class="stall-tags">
              <el-tag v-for="sid in row.stallIds" :key="sid" size="small" effect="plain">
                #{{ sid }} {{ stallNameMap.get(sid) || '档口' }}
              </el-tag>
            </div>
            <span v-else class="muted-text">空数组（按契约无档口绑定）</span>
          </template>
        </el-table-column>
        <el-table-column label="账号状态" width="120">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
              {{ row.enabled ? '已启用' : '已禁用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="140" align="right">
          <template #default="{ row }">
            <el-button link :type="row.enabled ? 'warning' : 'success'" @click="toggleEnabled(row as Account)">
              {{ row.enabled ? '禁用账号' : '恢复启用' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-dialog v-model="dialogVisible" title="创建本地账号" width="440px">
      <el-form label-position="top">
        <el-form-item label="登录名 / 学号">
          <el-input v-model="form.loginName" placeholder="例如：staff02 或 2025010999" />
        </el-form-item>
        <el-form-item label="初始密码">
          <el-input v-model="form.initialPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="角色">
          <el-select v-model="form.role" style="width: 100%">
            <el-option label="学生 (STUDENT)" value="STUDENT" />
            <el-option label="档口工作人员 (STAFF)" value="STAFF" />
            <el-option label="平台管理员 (ADMIN)" value="ADMIN" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.role === 'STAFF'" label="授权档口">
          <el-select v-model="form.stallIds" multiple style="width: 100%">
            <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="createNewAccount">创建</el-button>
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
  gap: 12px;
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
</style>
