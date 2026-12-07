<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { isMockEnabled } from '@/api/client'

const route = useRoute()
const activeTab = computed(() => (route.path.startsWith('/student/orders') ? 'orders' : 'menu'))
</script>

<template>
  <div class="student-shell">
    <header class="student-header">
      <div>
        <div class="student-title">校园食堂预订取餐</div>
        <div class="student-subtitle">
          学生端 · {{ isMockEnabled ? '契约 Mock 模式' : '后端联调模式' }}
        </div>
      </div>
      <nav class="portal-switch" aria-label="三端入口切换">
        <router-link to="/kitchen">后厨 KDS</router-link>
        <router-link to="/admin">管理后台</router-link>
      </nav>
    </header>

    <main class="student-content">
      <router-view />
    </main>

    <van-tabbar :model-value="activeTab" route safe-area-inset-bottom>
      <van-tabbar-item name="menu" to="/student" icon="shop-o">点餐</van-tabbar-item>
      <van-tabbar-item name="orders" to="/student/orders" icon="orders-o">订单</van-tabbar-item>
    </van-tabbar>
  </div>
</template>

<style scoped>
.student-shell {
  min-height: 100vh;
  max-width: 430px;
  margin: 0 auto;
  background: #f6f7f9;
  color: #1f2329;
  display: flex;
  flex-direction: column;
}

.student-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: #ffffff;
  border-bottom: 1px solid #ebedf0;
}

.student-title {
  font-size: 16px;
  font-weight: 600;
}

.student-subtitle {
  font-size: 12px;
  color: #646566;
  margin-top: 2px;
}

.portal-switch {
  display: flex;
  gap: 8px;
  font-size: 12px;
  color: #1989fa;
}

.student-content {
  flex: 1;
  /* 预留底部固定 Tabbar + 操作栏安全空间，防止最后一项被遮挡 */
  padding: 12px 12px 84px;
}
</style>
