<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { isMockEnabled } from '@/api/client'

const route = useRoute()
const activePath = computed(() => route.path)

const navItems = [
  { path: '/admin', label: '运营总览' },
  { path: '/admin/canteens', label: '食堂与档口' },
  { path: '/admin/menu', label: '菜品与每日菜单' },
  { path: '/admin/slots', label: '取餐时段' },
  { path: '/admin/stations', label: '工位与班次' },
  { path: '/admin/orders', label: '订单查询' },
  { path: '/admin/exceptions', label: '异常资金与退款' },
  { path: '/admin/accounts', label: '账号与权限' },
]
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar">
      <div class="admin-logo">食堂调度管理端</div>
      <el-menu :default-active="activePath" router class="admin-menu">
        <el-menu-item v-for="item in navItems" :key="item.path" :index="item.path">
          <span>{{ item.label }}</span>
        </el-menu-item>
      </el-menu>
    </aside>

    <div class="admin-body">
      <header class="admin-topbar">
        <div class="admin-breadcrumb">
          <span>{{ route.meta.title || '管理工作台' }}</span>
          <el-tag size="small" :type="isMockEnabled ? 'warning' : 'success'">
            {{ isMockEnabled ? '契约 Mock' : '后端联调' }}
          </el-tag>
        </div>
        <div class="admin-links">
          <router-link to="/student">学生端</router-link>
          <router-link to="/kitchen">后厨 KDS</router-link>
        </div>
      </header>

      <main class="admin-main">
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.admin-shell {
  min-height: 100vh;
  display: flex;
  background: #f5f7fa;
  color: #303133;
}

.admin-sidebar {
  width: 220px;
  flex-shrink: 0;
  background: #ffffff;
  border-right: 1px solid #e4e7ed;
}

.admin-logo {
  height: 56px;
  display: flex;
  align-items: center;
  padding: 0 20px;
  font-size: 16px;
  font-weight: 700;
  border-bottom: 1px solid #e4e7ed;
}

.admin-menu {
  border-right: none;
}

.admin-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.admin-topbar {
  height: 56px;
  background: #ffffff;
  border-bottom: 1px solid #e4e7ed;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.admin-breadcrumb {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 600;
}

.admin-links {
  display: flex;
  gap: 14px;
  font-size: 13px;
  color: #409eff;
}

.admin-main {
  flex: 1;
  padding: 20px;
}
</style>
