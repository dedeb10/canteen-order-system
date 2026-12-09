<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Box,
  Calendar,
  DataAnalysis,
  Dish,
  Expand,
  Fold,
  List,
  Money,
  OfficeBuilding,
  Shop,
  Timer,
  User,
} from '@element-plus/icons-vue'
import { isFutureMockEnabled, isM1MockEnabled } from '@/api/client'
import { useSessionStore } from '@/stores/session'
import type { Role } from '@/types/api'
import { getDefaultServiceDate, ROLE_LABELS } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const collapsed = ref(false)
const loggingOut = ref(false)
const activePath = computed(() => route.path)
const displayDate = getDefaultServiceDate(isM1MockEnabled)

interface MenuItemDef {
  path: string
  label: string
  icon: unknown
  roles: Role[]
}

const menuGroups: Array<{ title: string; items: MenuItemDef[] }> = [
  {
    title: '运营看板',
    items: [{ path: '/admin', label: '系统概览', icon: DataAnalysis, roles: ['STAFF', 'ADMIN'] }],
  },
  {
    title: '食堂基础',
    items: [
      { path: '/admin/canteens', label: '食堂管理', icon: OfficeBuilding, roles: ['ADMIN'] },
      { path: '/admin/stalls', label: '档口管理', icon: Shop, roles: ['ADMIN'] },
    ],
  },
  {
    title: '菜单与库存',
    items: [
      { path: '/admin/dishes', label: '菜品管理', icon: Dish, roles: ['STAFF', 'ADMIN'] },
      { path: '/admin/daily-menu', label: '每日菜单', icon: Calendar, roles: ['STAFF', 'ADMIN'] },
      { path: '/admin/inventory', label: '库存管理', icon: Box, roles: ['STAFF', 'ADMIN'] },
    ],
  },
  {
    title: '履约与调度',
    items: [
      { path: '/admin/orders', label: '订单管理', icon: List, roles: ['STAFF', 'ADMIN'] },
      { path: '/admin/prep', label: '备餐管理', icon: Timer, roles: ['STAFF', 'ADMIN'] },
    ],
  },
  {
    title: '资金与系统',
    items: [
      { path: '/admin/exceptions', label: '异常资金', icon: Money, roles: ['ADMIN'] },
      { path: '/admin/accounts', label: '账号权限', icon: User, roles: ['ADMIN'] },
    ],
  },
]

const visibleMenuGroups = computed(() => {
  const role = session.role
  if (!role) return []
  return menuGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles.includes(role)),
    }))
    .filter((group) => group.items.length > 0)
})

const envBadge = computed(() => {
  if (isM1MockEnabled) {
    return { type: 'warning' as const, label: 'Mock 演示模式', footer: '契约 Mock 数据源' }
  }
  if (isFutureMockEnabled) {
    return { type: 'primary' as const, label: 'M1 真实后端 · M2-M4 演示', footer: 'Spring Boot + M2-M4 演示' }
  }
  return { type: 'success' as const, label: '全量真实后端', footer: 'Spring Boot 后端' }
})

const operatorName = computed(() => session.account?.loginName || '未登录')
const operatorRoleLabel = computed(() =>
  session.account ? ROLE_LABELS[session.account.role] : '访客',
)
const operatorInitial = computed(() => operatorName.value.slice(0, 1).toUpperCase())

async function handleLogout() {
  loggingOut.value = true
  try {
    const loggedOut = await session.logout()
    if (loggedOut) {
      await router.replace('/admin/login')
    }
  } finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar" :class="{ collapsed }">
      <div class="sidebar-brand">
        <span class="brand-badge">食</span>
        <div v-if="!collapsed" class="brand-text">
          <div class="brand-name">食堂调度管理端</div>
          <div class="brand-sub">Canteen Ops Console</div>
        </div>
      </div>

      <div class="sidebar-scroll">
        <div v-for="group in visibleMenuGroups" :key="group.title" class="nav-group">
          <div v-if="!collapsed" class="nav-group-title">{{ group.title }}</div>
          <router-link
            v-for="item in group.items"
            :key="item.path"
            :to="item.path"
            class="nav-item"
            :class="{ active: activePath === item.path }"
            :title="collapsed ? item.label : undefined"
          >
            <el-icon class="nav-icon" :size="17"><component :is="item.icon" /></el-icon>
            <span v-if="!collapsed" class="nav-label">{{ item.label }}</span>
          </router-link>
        </div>
      </div>

      <div v-if="!collapsed" class="sidebar-footer">
        <div class="footer-env">
          <span class="env-dot" />
          <span>{{ envBadge.footer }}</span>
        </div>
        <div class="footer-ver">OpenAPI v0.2.0</div>
      </div>
    </aside>

    <div class="admin-body">
      <header class="admin-topbar">
        <div class="topbar-left">
          <button
            type="button"
            class="collapse-btn"
            :aria-label="collapsed ? '展开侧栏' : '折叠侧栏'"
            @click="collapsed = !collapsed"
          >
            <el-icon :size="18">
              <Expand v-if="collapsed" />
              <Fold v-else />
            </el-icon>
          </button>

          <div class="page-heading">
            <span class="page-title">{{ route.meta.title || '系统概览' }}</span>
            <span class="page-sep">/</span>
            <span class="page-date tabular-nums">供餐日 {{ displayDate }}</span>
          </div>
        </div>

        <div class="topbar-right">
          <div class="portal-links">
            <router-link to="/student" class="portal-link">学生订餐端</router-link>
            <router-link to="/kitchen" class="portal-link">后厨 KDS 大屏</router-link>
          </div>
          <el-tag size="small" :type="envBadge.type" effect="light">
            {{ envBadge.label }}
          </el-tag>
          <div class="operator-pill">
            <span class="avatar-dot">{{ operatorInitial }}</span>
            <div class="op-meta">
              <span class="op-name">{{ operatorName }}</span>
              <span class="op-role">
                {{ operatorRoleLabel }}
                <template v-if="session.isStaff">
                  · {{ session.authorizedStallIds.length }} 档口
                </template>
              </span>
            </div>
          </div>
          <el-button size="small" plain type="danger" :loading="loggingOut" @click="handleLogout">
            退出登录
          </el-button>
        </div>
      </header>

      <main class="admin-main">
        <el-alert
          v-if="session.logoutError"
          :title="session.logoutError"
          type="error"
          show-icon
          closable
          class="logout-alert"
          @close="session.clearLogoutError()"
        />
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.admin-shell {
  min-height: 100vh;
  display: flex;
  background: #f4f6f9;
  color: #111827;
}

.admin-sidebar {
  width: 236px;
  flex-shrink: 0;
  background: #ffffff;
  border-right: 1px solid #e5e7eb;
  display: flex;
  flex-direction: column;
  transition: width 0.2s ease;
}

.admin-sidebar.collapsed {
  width: 68px;
}

.sidebar-brand {
  height: 60px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid #f1f5f9;
}

.brand-badge {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: #2563eb;
  color: #ffffff;
  font-size: 16px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.brand-name {
  font-size: 15px;
  font-weight: 800;
  color: #111827;
  line-height: 1.2;
}

.brand-sub {
  font-size: 11px;
  color: #6b7280;
  margin-top: 2px;
}

.sidebar-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-group-title {
  font-size: 11px;
  font-weight: 700;
  color: #9ca3af;
  padding: 0 10px 4px;
  letter-spacing: 0.4px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 38px;
  padding: 0 10px;
  border-radius: 8px;
  color: #4b5563;
  font-size: 13.5px;
  font-weight: 600;
  transition: background 0.15s ease, color 0.15s ease;
}

.admin-sidebar.collapsed .nav-item {
  justify-content: center;
  padding: 0;
}

.nav-item:hover {
  background: #f3f4f6;
  color: #111827;
}

.nav-item.active {
  background: #eff6ff;
  color: #1d4ed8;
}

.nav-icon {
  flex-shrink: 0;
}

.sidebar-footer {
  padding: 12px 14px;
  border-top: 1px solid #f1f5f9;
  font-size: 11px;
  color: #6b7280;
}

.footer-env {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: #374151;
}

.env-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #10b981;
}

.footer-ver {
  margin-top: 3px;
  color: #9ca3af;
}

.admin-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.admin-topbar {
  min-height: 60px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  padding: 8px 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  position: sticky;
  top: 0;
  z-index: 20;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.collapse-btn {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #4b5563;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.collapse-btn:hover {
  background: #f9fafb;
  color: #111827;
}

.page-heading {
  display: flex;
  align-items: center;
  gap: 8px;
}

.page-title {
  font-size: 16px;
  font-weight: 700;
  color: #111827;
}

.page-sep {
  color: #d1d5db;
}

.page-date {
  font-size: 13px;
  color: #6b7280;
}

.topbar-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.portal-links {
  display: flex;
  gap: 8px;
}

.portal-link {
  font-size: 12.5px;
  font-weight: 600;
  color: #374151;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid #e5e7eb;
  background: #f9fafb;
  transition: all 0.15s ease;
}

.portal-link:hover {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.operator-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 10px 4px 5px;
  border-radius: 999px;
  background: #f3f4f6;
  color: #374151;
}

.avatar-dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #2563eb;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.op-meta {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.op-name {
  font-size: 12.5px;
  font-weight: 700;
  color: #111827;
}

.op-role {
  font-size: 10.5px;
  color: #6b7280;
}

.admin-main {
  flex: 1;
  padding: 22px 24px 28px;
  max-width: 1600px;
  width: 100%;
  margin: 0 auto;
}

.logout-alert {
  margin-bottom: 14px;
}
</style>
