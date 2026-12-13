<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isM1MockEnabled } from '@/api/client'
import { useCartStore } from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import { ROLE_LABELS } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const cart = useCartStore()
const session = useSessionStore()

const showAccountSheet = ref(false)
const loggingOut = ref(false)

const isSubPage = computed(
  () =>
    route.name === 'student-dish-detail' ||
    route.name === 'student-checkout' ||
    route.name === 'student-login' ||
    route.name === 'student-register',
)

const activeTab = computed(() => {
  if (route.path.startsWith('/student/orders')) return 'orders'
  if (route.path.startsWith('/student/cart')) return 'cart'
  return 'menu'
})

function handleBack() {
  if (route.name === 'student-login' || route.name === 'student-register') {
    router.push('/student')
    return
  }
  if (window.history.length > 1) {
    router.back()
  } else {
    router.push('/student')
  }
}

async function handleLogout() {
  loggingOut.value = true
  try {
    const loggedOut = await session.logout()
    if (!loggedOut) return
    showAccountSheet.value = false
    if (route.meta.roles && route.meta.roles.length > 0) {
      await router.replace('/student')
    }
  } finally {
    loggingOut.value = false
  }
}

onMounted(() => {
  void session.ensureInitialized()
})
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
            <div class="brand-copy">
              <div class="student-title">校园食堂订餐</div>
              <div class="student-subtitle">
                到窗自提 · {{ isM1MockEnabled ? 'Mock 演示' : '实时后端' }}
              </div>
            </div>
          </div>

          <div class="header-right">
            <nav class="portal-switch" aria-label="三端入口切换">
              <router-link to="/kitchen" class="portal-chip">KDS</router-link>
              <router-link to="/admin" class="portal-chip">管理</router-link>
            </nav>

            <button
              v-if="session.account"
              type="button"
              class="user-chip"
              aria-label="当前登录账号"
              @click="showAccountSheet = true"
            >
              <span class="user-dot">{{ session.account.loginName.slice(0, 1).toUpperCase() }}</span>
              <span class="user-name">{{ session.account.loginName }}</span>
            </button>
            <router-link v-else to="/student/login" class="login-chip">登录</router-link>
          </div>
        </div>
      </header>

      <main class="student-content" :class="{ 'has-tabbar': !isSubPage }">
        <div v-if="session.logoutError && !showAccountSheet" class="logout-error-bar" role="alert">
          <span>{{ session.logoutError }}</span>
          <button type="button" class="logout-error-close" @click="session.clearLogoutError()">×</button>
        </div>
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
          <van-icon name="orders-o" size="21" />
          <span>订单</span>
        </router-link>
      </nav>

      <!-- 账号状态与退出登录抽屉 -->
      <van-popup
        v-model:show="showAccountSheet"
        position="bottom"
        round
        :style="{ maxWidth: '430px', left: '50%', transform: 'translateX(-50%)' }"
      >
        <div v-if="session.account" class="account-sheet">
          <div class="sheet-user-head">
            <span class="sheet-avatar">
              {{ session.account.loginName.slice(0, 1).toUpperCase() }}
            </span>
            <div>
              <div class="sheet-username">{{ session.account.loginName }}</div>
              <div class="sheet-role">
                当前身份：{{ ROLE_LABELS[session.account.role] }} · 服务端 Session 有效
              </div>
            </div>
          </div>

          <div v-if="session.logoutError" class="sheet-error" role="alert">
            {{ session.logoutError }}
          </div>

          <div class="sheet-actions">
            <button
              v-if="session.isStudent"
              type="button"
              class="sheet-btn"
              @click="showAccountSheet = false; router.push('/student/orders')"
            >
              查看我的预约订单
            </button>
            <button
              v-else
              type="button"
              class="sheet-btn"
              @click="showAccountSheet = false; router.push(session.getDefaultHomeForRole(session.account.role))"
            >
              前往{{ ROLE_LABELS[session.account.role] }}工作台
            </button>
            <button
              type="button"
              class="sheet-btn danger"
              :disabled="loggingOut"
              @click="handleLogout"
            >
              {{ loggingOut ? '正在退出...' : '退出登录' }}
            </button>
          </div>
        </div>
      </van-popup>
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
  padding: 9px 12px;
}

.brand-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.brand-copy {
  min-width: 0;
}

.brand-mark {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: #e85d26;
  color: #ffffff;
  font-weight: 800;
  font-size: 15px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.student-title {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
  line-height: 1.25;
  white-space: nowrap;
}

.student-subtitle {
  font-size: 10.5px;
  color: #7c726a;
  margin-top: 1px;
  white-space: nowrap;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.portal-switch {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.portal-chip {
  font-size: 11px;
  font-weight: 600;
  color: #625850;
  background: #f4efe8;
  border: 1px solid #e6ded3;
  padding: 4px 7px;
  border-radius: 999px;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease;
}

.portal-chip:hover {
  background: #fff0e8;
  color: #e85d26;
  border-color: #f7c7b2;
}

.login-chip {
  font-size: 11.5px;
  font-weight: 700;
  color: #ffffff;
  background: #e85d26;
  padding: 5px 11px;
  border-radius: 999px;
  white-space: nowrap;
}

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid #f5cdb9;
  background: #fff4ee;
  color: #9a3412;
  padding: 3px 8px 3px 4px;
  border-radius: 999px;
  cursor: pointer;
  max-width: 108px;
}

.user-dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #e85d26;
  color: #ffffff;
  font-size: 11px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.user-name {
  font-size: 11.5px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.account-sheet {
  padding: 20px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sheet-user-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sheet-avatar {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: #e85d26;
  color: #ffffff;
  font-size: 18px;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.sheet-username {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
}

.sheet-role {
  font-size: 12px;
  color: #7c726a;
  margin-top: 2px;
}

.sheet-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sheet-btn {
  height: 42px;
  border-radius: 12px;
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #1f1916;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.sheet-btn.danger {
  border-color: #fecaca;
  background: #fef2f2;
  color: #b91c1c;
}

.sheet-error {
  border-radius: 10px;
  padding: 9px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 12.5px;
  line-height: 1.5;
}

.logout-error-bar {
  margin: 10px 12px 0;
  border-radius: 10px;
  padding: 9px 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 12.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.logout-error-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 16px;
  cursor: pointer;
}

@media (max-width: 430px) {
  .student-viewport {
    background: #faf7f2;
  }
  .student-shell {
    box-shadow: none;
  }
}

@media (max-width: 374px) {
  .brand-bar {
    padding: 8px 10px;
    gap: 6px;
  }
  .portal-chip {
    padding: 3px 6px;
    font-size: 10.5px;
  }
  .user-chip {
    max-width: 88px;
  }
}
</style>
