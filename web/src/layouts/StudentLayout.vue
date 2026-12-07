<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isMockEnabled } from '@/api/client'
import { useCartStore } from '@/stores/cart'

const route = useRoute()
const router = useRouter()
const cart = useCartStore()

const isSubPage = computed(
  () => route.name === 'student-dish-detail' || route.name === 'student-checkout',
)

const activeTab = computed(() => {
  if (route.path.startsWith('/student/orders')) return 'orders'
  if (route.path.startsWith('/student/cart')) return 'cart'
  return 'menu'
})

function handleBack() {
  if (window.history.length > 1) {
    router.back()
  } else {
    router.push('/student')
  }
}
</script>

<template>
  <div class="student-viewport">
    <div class="student-shell">
      <header class="student-header">
        <div v-if="isSubPage" class="subpage-bar">
          <button type="button" class="back-btn" aria-label="返回" @click="handleBack">
            <span class="back-arrow">‹</span>
            <span>返回</span>
          </button>
          <span class="subpage-title">{{ route.meta.title }}</span>
          <span class="subpage-spacer" />
        </div>

        <div v-else class="brand-bar">
          <div class="brand-left">
            <span class="brand-mark">食</span>
            <div>
              <div class="student-title">校园食堂预订取餐</div>
              <div class="student-subtitle">
                到窗自提 · 免排队 · {{ isMockEnabled ? 'Mock 演示' : '实时后端' }}
              </div>
            </div>
          </div>
          <nav class="portal-switch" aria-label="三端入口切换">
            <router-link to="/kitchen" class="portal-chip">后厨 KDS</router-link>
            <router-link to="/admin" class="portal-chip">管理端</router-link>
          </nav>
        </div>
      </header>

      <main class="student-content" :class="{ 'has-tabbar': !isSubPage }">
        <router-view />
      </main>

      <nav v-if="!isSubPage" class="student-tabbar" aria-label="学生端底部导航">
        <router-link
          to="/student"
          class="tab-item"
          :class="{ active: activeTab === 'menu' }"
        >
          <van-icon :name="activeTab === 'menu' ? 'shop' : 'shop-o'" size="21" />
          <span>点餐</span>
        </router-link>

        <router-link
          to="/student/cart"
          class="tab-item"
          :class="{ active: activeTab === 'cart' }"
        >
          <span class="tab-icon-wrap">
            <van-icon :name="activeTab === 'cart' ? 'shopping-cart' : 'shopping-cart-o'" size="21" />
            <span v-if="cart.totalCount > 0" class="tab-badge tabular-nums">
              {{ cart.totalCount > 99 ? '99+' : cart.totalCount }}
            </span>
          </span>
          <span>购物车</span>
        </router-link>

        <router-link
          to="/student/orders"
          class="tab-item"
          :class="{ active: activeTab === 'orders' }"
        >
          <van-icon :name="activeTab === 'orders' ? 'orders-o' : 'orders-o'" size="21" />
          <span>订单</span>
        </router-link>
      </nav>
    </div>
  </div>
</template>

<style scoped>
.student-viewport {
  min-height: 100vh;
  background: #ede9e3;
  display: flex;
  justify-content: center;
}

.student-shell {
  width: 100%;
  max-width: 430px;
  min-height: 100vh;
  background: #faf7f2;
  color: #1f1916;
  display: flex;
  flex-direction: column;
  position: relative;
  box-shadow: 0 0 0 1px rgba(31, 25, 22, 0.06), 0 16px 40px rgba(31, 25, 22, 0.08);
}

.student-header {
  position: sticky;
  top: 0;
  z-index: 30;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid #efe9e1;
}

.brand-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
}

.brand-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #e85d26;
  color: #ffffff;
  font-weight: 800;
  font-size: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.student-title {
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
  line-height: 1.25;
}

.student-subtitle {
  font-size: 11px;
  color: #7c726a;
  margin-top: 1px;
}

.portal-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.portal-chip {
  font-size: 11px;
  font-weight: 600;
  color: #625850;
  background: #f4efe8;
  border: 1px solid #e6ded3;
  padding: 4px 8px;
  border-radius: 999px;
  transition: background 0.15s ease, color 0.15s ease;
}

.portal-chip:hover {
  background: #fff0e8;
  color: #e85d26;
  border-color: #f7c7b2;
}

.subpage-bar {
  height: 48px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: none;
  background: transparent;
  color: #1f1916;
  font-size: 14px;
  font-weight: 600;
  padding: 6px 4px;
  cursor: pointer;
}

.back-arrow {
  font-size: 22px;
  line-height: 1;
  margin-top: -2px;
}

.subpage-title {
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
}

.subpage-spacer {
  width: 52px;
}

.student-content {
  flex: 1;
  padding-bottom: 92px;
}

.student-content.has-tabbar {
  /* 预留底部固定 Tabbar + 悬浮购物车条空间，保证最后一张菜品卡完全可见 */
  padding-bottom: 132px;
}

.student-tabbar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  height: 58px;
  background: #ffffff;
  border-top: 1px solid #ece5dc;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  z-index: 40;
  padding-bottom: env(safe-area-inset-bottom);
}

.tab-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: #8a7f76;
  font-size: 11px;
  font-weight: 500;
}

.tab-item.active {
  color: #e85d26;
  font-weight: 700;
}

.tab-icon-wrap {
  position: relative;
  display: inline-flex;
}

.tab-badge {
  position: absolute;
  top: -5px;
  right: -10px;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: #e85d26;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1.5px solid #ffffff;
}

@media (max-width: 430px) {
  .student-viewport {
    background: #faf7f2;
  }
  .student-shell {
    box-shadow: none;
  }
}
</style>
