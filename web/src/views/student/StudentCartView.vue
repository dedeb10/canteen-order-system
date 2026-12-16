<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useCartStore } from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import { formatFenToYuan } from '@/utils/format'

const router = useRouter()
const cart = useCartStore()
const session = useSessionStore()
</script>

<template>
  <section class="cart-page">
    <div v-if="cart.items.length === 0" class="empty-card">
      <div class="empty-icon">
        <van-icon name="shopping-cart-o" size="42" color="#c4b9ae" />
      </div>
      <div class="empty-title">购物车还是空的</div>
      <p class="empty-desc">先去挑几道喜欢的食堂现炒菜品，再预约心仪的取餐时间段吧</p>
      <button type="button" class="go-menu-btn" @click="router.push('/student')">
        去逛今日菜单
      </button>
    </div>

    <template v-else>
      <div class="stall-bar">
        <div>
          <div class="stall-title">{{ cart.currentStall?.name }}</div>
          <div class="stall-loc">
            <van-icon name="location-o" size="12" />
            <span>{{ cart.currentStall?.pickupLocation }} · 供餐日 {{ cart.serviceDate }}</span>
          </div>
        </div>
        <button type="button" class="clear-btn" @click="cart.clear()">清空</button>
      </div>

      <div class="cart-list">
        <article v-for="entry in cart.items" :key="entry.menuItem.id" class="cart-item">
          <img
            :src="entry.menuItem.imageUrl"
            :alt="entry.menuItem.name"
            class="item-thumb"
            @click="router.push({ name: 'student-dish-detail', params: { id: entry.menuItem.id } })"
          />

          <div class="item-main">
            <div class="item-top">
              <div>
                <div class="item-name">{{ entry.menuItem.name }}</div>
                <div class="item-spec">{{ entry.menuItem.specLabel }}</div>
              </div>
              <button
                type="button"
                class="remove-btn"
                aria-label="删除菜品"
                @click="cart.removeItem(entry.menuItem.id)"
              >
                ×
              </button>
            </div>

            <div class="item-bottom">
              <div class="item-price tabular-nums">
                {{ formatFenToYuan(entry.menuItem.unitPriceFen * entry.quantity) }}
                <span class="unit-hint">
                  ({{ formatFenToYuan(entry.menuItem.unitPriceFen) }}/份)
                </span>
              </div>
              <van-stepper
                :model-value="entry.quantity"
                :min="1"
                :max="Math.max(entry.quantity, entry.menuItem.availableQty, 1)"
                button-size="24"
                @update:model-value="(val) => cart.updateQuantity(entry.menuItem.id, Number(val))"
              />
            </div>
            <div v-if="entry.quantity > entry.menuItem.availableQty" class="shortage-hint">
              当前仅余 {{ entry.menuItem.availableQty }} 份，请手动调减数量或移除
            </div>
          </div>
        </article>
      </div>

      <div class="summary-card">
        <div class="summary-row">
          <span>预约供餐日</span>
          <strong class="tabular-nums">{{ cart.serviceDate }}</strong>
        </div>
        <div class="summary-row">
          <span>餐品总份数</span>
          <strong class="tabular-nums">{{ cart.totalCount }} 份</strong>
        </div>
        <div class="summary-row">
          <span>取餐方式</span>
          <span class="pickup-mode">堂食窗口凭码自提</span>
        </div>
        <div class="summary-row total-row">
          <span>预计应付金额</span>
          <strong class="total-amount tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</strong>
        </div>
      </div>

      <div v-if="!session.isAuthenticated" class="login-tip-bar">
        <span>预约提交订单前需先登录学生账号（浏览菜单与编辑购物车可免登录）</span>
        <router-link to="/student/login?redirect=/student/checkout" class="login-tip-link">
          立即登录
        </router-link>
      </div>

      <div class="checkout-bar">
        <div class="checkout-left">
          <span class="checkout-label">合计</span>
          <strong class="checkout-total tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</strong>
        </div>
        <button
          type="button"
          class="checkout-btn"
          @click="router.push('/student/checkout')"
        >
          去预约取餐 ({{ cart.totalCount }})
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.cart-page {
  padding: 12px 12px 132px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.shortage-hint {
  margin-top: 6px;
  font-size: 11px;
  font-weight: 600;
  color: #dc2626;
}

.empty-card {
  background: #ffffff;
  border-radius: 16px;
  padding: 44px 20px;
  text-align: center;
  border: 1px solid #f0e9e0;
}

.empty-icon {
  margin-bottom: 10px;
}

.empty-title {
  font-size: 16px;
  font-weight: 700;
  color: #1f1916;
}

.empty-desc {
  margin: 6px 0 18px;
  font-size: 13px;
  color: #8a7f76;
  line-height: 1.5;
}

.go-menu-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  padding: 10px 24px;
  border-radius: 999px;
  cursor: pointer;
}

.stall-bar {
  background: #ffffff;
  border-radius: 14px;
  padding: 12px 14px;
  border: 1px solid #f0e9e0;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.stall-title {
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
}

.stall-loc {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #7c726a;
  margin-top: 3px;
}

.clear-btn {
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #625850;
  font-size: 12px;
  padding: 5px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.cart-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cart-item {
  display: flex;
  gap: 12px;
  background: #ffffff;
  border-radius: 14px;
  padding: 10px;
  border: 1px solid #f0e9e0;
}

.item-thumb {
  width: 78px;
  height: 78px;
  border-radius: 10px;
  object-fit: cover;
  flex-shrink: 0;
  cursor: pointer;
}

.item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.item-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.item-name {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.item-spec {
  font-size: 11px;
  color: #8a7f76;
  margin-top: 2px;
}

.remove-btn {
  border: none;
  background: transparent;
  color: #a1968d;
  font-size: 18px;
  line-height: 1;
  padding: 0 4px;
  cursor: pointer;
}

.item-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
}

.item-price {
  font-size: 15px;
  font-weight: 800;
  color: #d94816;
}

.unit-hint {
  font-size: 11px;
  font-weight: 400;
  color: #9b8f86;
}

.summary-card {
  background: #ffffff;
  border-radius: 14px;
  padding: 14px;
  border: 1px solid #f0e9e0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.summary-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  color: #625850;
}

.pickup-mode {
  color: #15803d;
  font-weight: 600;
}

.total-row {
  padding-top: 10px;
  border-top: 1px solid #f2ece4;
  color: #1f1916;
  font-weight: 600;
}

.total-amount {
  font-size: 19px;
  font-weight: 800;
  color: #d94816;
}

.login-tip-bar {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 11px;
  padding: 9px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #9a3412;
}

.login-tip-link {
  flex-shrink: 0;
  color: #e85d26;
  font-weight: 700;
}

.checkout-bar {
  position: fixed;
  bottom: 58px;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  background: #ffffff;
  border-top: 1px solid #ece5dc;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  z-index: 35;
}

.checkout-left {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.checkout-label {
  font-size: 12px;
  color: #7c726a;
}

.checkout-total {
  font-size: 20px;
  font-weight: 800;
  color: #d94816;
}

.checkout-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  padding: 11px 22px;
  border-radius: 999px;
  cursor: pointer;
}
</style>
