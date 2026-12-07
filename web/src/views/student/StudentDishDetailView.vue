<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { publicApi } from '@/api/client'
import { useCartStore } from '@/stores/cart'
import type { MenuItem, Stall } from '@/types/api'
import { DEFAULT_SERVICE_DATE, formatFenToYuan } from '@/utils/format'

const route = useRoute()
const router = useRouter()
const cart = useCartStore()

const item = ref<MenuItem | null>(null)
const siblingSpecs = ref<MenuItem[]>([])
const stall = ref<Stall | null>(null)
const quantity = ref(1)
const loading = ref(false)
const addedHint = ref('')

const isSoldOut = computed(() => !item.value || !item.value.onSale || item.value.availableQty <= 0)
const subtotalFen = computed(() => (item.value ? item.value.unitPriceFen * quantity.value : 0))
const stockPercent = computed(() => {
  if (!item.value || item.value.quota <= 0) return 0
  return Math.round((item.value.availableQty / item.value.quota) * 100)
})

async function loadDetail(menuItemId: string) {
  loading.value = true
  try {
    const detail = await publicApi.getMenuItem(menuItemId)
    item.value = detail
    quantity.value = 1

    const [canteens, stallMenu] = await Promise.all([
      publicApi.listCanteens(),
      publicApi.getMenu(detail.stallId, detail.serviceDate || DEFAULT_SERVICE_DATE),
    ])
    siblingSpecs.value = stallMenu.filter((m) => m.dishId === detail.dishId)

    for (const c of canteens) {
      const stalls = await publicApi.listStalls(c.id)
      const found = stalls.find((s) => s.id === detail.stallId)
      if (found) {
        stall.value = found
        break
      }
    }
  } finally {
    loading.value = false
  }
}

function switchSpec(specItem: MenuItem) {
  if (specItem.id === item.value?.id) return
  router.replace({ name: 'student-dish-detail', params: { id: specItem.id } })
}

function handleAddToCart() {
  if (!item.value || !stall.value || isSoldOut.value) return
  const res = cart.addItem(item.value, stall.value, quantity.value)
  addedHint.value =
    res === 'switched_stall'
      ? `已切换至「${stall.value.name}」并加入 ${quantity.value} 份`
      : `已将 ${quantity.value} 份「${item.value.name}」加入购物车`
  window.setTimeout(() => {
    addedHint.value = ''
  }, 2200)
}

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string' && id) {
      loadDetail(id)
    }
  },
)

onMounted(() => {
  const id = String(route.params.id || '81')
  loadDetail(id)
})
</script>

<template>
  <section class="dish-detail-page">
    <div v-if="loading" class="loading-box">正在加载菜品详情...</div>

    <template v-else-if="item">
      <!-- 大尺寸餐品主图 -->
      <div class="hero-media">
        <img :src="item.imageUrl" :alt="item.name" class="hero-img" />
        <span class="hero-category">{{ item.category }}</span>
        <span v-if="isSoldOut" class="hero-soldout">今日已约满</span>
      </div>

      <!-- 主信息卡片 -->
      <div class="detail-card">
        <div class="detail-head">
          <div>
            <h1 class="detail-name">{{ item.name }}</h1>
            <div class="detail-spec-sub">当前规格：{{ item.specLabel }}</div>
          </div>
          <div class="detail-price tabular-nums">
            {{ formatFenToYuan(item.unitPriceFen) }}
          </div>
        </div>

        <p class="detail-desc">{{ item.description }}</p>

        <div class="quota-block">
          <div class="quota-row tabular-nums">
            <span>今日可售余量</span>
            <strong>{{ item.availableQty }} / {{ item.quota }} 份</strong>
          </div>
          <div class="quota-track">
            <div class="quota-fill" :style="{ width: `${stockPercent}%` }" />
          </div>
        </div>
      </div>

      <!-- 同菜品规格切换 -->
      <div v-if="siblingSpecs.length > 1" class="detail-card">
        <div class="card-label">选择规格</div>
        <div class="spec-grid">
          <button
            v-for="sp in siblingSpecs"
            :key="sp.id"
            type="button"
            class="spec-chip"
            :class="{ active: sp.id === item.id, disabled: !sp.onSale || sp.availableQty <= 0 }"
            @click="switchSpec(sp)"
          >
            <span class="spec-chip-name">{{ sp.specLabel }}</span>
            <span class="spec-chip-price tabular-nums">{{ formatFenToYuan(sp.unitPriceFen) }}</span>
          </button>
        </div>
      </div>

      <!-- 档口自提与数量选择 -->
      <div class="detail-card">
        <div class="pickup-info-row">
          <span class="info-key">取餐档口</span>
          <span class="info-val">{{ stall?.name || `档口 #${item.stallId}` }}</span>
        </div>
        <div class="pickup-info-row">
          <span class="info-key">自提位置</span>
          <span class="info-val">{{ stall?.pickupLocation || '食堂堂食窗口' }}</span>
        </div>
        <div class="pickup-info-row">
          <span class="info-key">履约方式</span>
          <span class="info-val accent">预约时段到窗凭码自提</span>
        </div>

        <div class="qty-row">
          <span class="card-label no-margin">选购份数</span>
          <van-stepper
            v-model="quantity"
            :min="1"
            :max="Math.max(1, item.availableQty)"
            :disabled="isSoldOut"
            button-size="30"
          />
        </div>
      </div>

      <div v-if="addedHint" class="added-banner">{{ addedHint }}</div>

      <!-- 底部固定操作条 -->
      <div class="detail-action-bar">
        <button type="button" class="cart-icon-btn" @click="router.push('/student/cart')">
          <van-icon name="shopping-cart-o" size="22" />
          <span v-if="cart.totalCount > 0" class="mini-badge tabular-nums">{{ cart.totalCount }}</span>
          <span class="cart-icon-label">购物车</span>
        </button>

        <button
          type="button"
          class="primary-add-btn"
          :disabled="isSoldOut"
          @click="handleAddToCart"
        >
          <span v-if="isSoldOut">今日已售罄</span>
          <span v-else class="tabular-nums">
            加入购物车 · {{ formatFenToYuan(subtotalFen) }}
          </span>
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.dish-detail-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 16px;
}

.loading-box {
  padding: 48px 16px;
  text-align: center;
  color: #8a7f76;
  font-size: 14px;
}

.hero-media {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  background: #ede6dc;
  overflow: hidden;
}

.hero-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.hero-category {
  position: absolute;
  left: 14px;
  bottom: 12px;
  background: rgba(31, 25, 22, 0.78);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
}

.hero-soldout {
  position: absolute;
  right: 14px;
  bottom: 12px;
  background: #dc2626;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
}

.detail-card {
  margin: 0 12px;
  background: #ffffff;
  border-radius: 14px;
  padding: 14px;
  border: 1px solid #f0e9e0;
}

.detail-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.detail-name {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  color: #1f1916;
}

.detail-spec-sub {
  font-size: 12px;
  color: #8a7f76;
  margin-top: 4px;
}

.detail-price {
  font-size: 22px;
  font-weight: 800;
  color: #d94816;
  flex-shrink: 0;
}

.detail-desc {
  margin: 12px 0;
  font-size: 13px;
  color: #5c524b;
  line-height: 1.6;
}

.quota-block {
  background: #faf7f2;
  border-radius: 10px;
  padding: 10px 12px;
}

.quota-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #625850;
  margin-bottom: 6px;
}

.quota-track {
  height: 6px;
  border-radius: 999px;
  background: #e9e2d8;
  overflow: hidden;
}

.quota-fill {
  height: 100%;
  border-radius: 999px;
  background: #15803d;
}

.card-label {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
  margin-bottom: 10px;
}

.card-label.no-margin {
  margin-bottom: 0;
}

.spec-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.spec-chip {
  border: 1.5px solid #e6ded3;
  background: #faf7f2;
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  cursor: pointer;
}

.spec-chip.active {
  border-color: #e85d26;
  background: #fff5ef;
}

.spec-chip-name {
  font-size: 13px;
  font-weight: 600;
  color: #1f1916;
}

.spec-chip-price {
  font-size: 13px;
  font-weight: 700;
  color: #d94816;
}

.pickup-info-row {
  display: flex;
  justify-content: space-between;
  padding: 7px 0;
  border-bottom: 1px solid #f4efe8;
  font-size: 13px;
}

.info-key {
  color: #8a7f76;
}

.info-val {
  color: #1f1916;
  font-weight: 600;
}

.info-val.accent {
  color: #15803d;
}

.qty-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 12px;
}

.added-banner {
  margin: 0 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #ecfdf3;
  border: 1px solid #bbf7d0;
  color: #15803d;
  font-size: 13px;
  font-weight: 600;
  text-align: center;
}

.detail-action-bar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  background: #ffffff;
  border-top: 1px solid #ece5dc;
  padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 12px;
  z-index: 40;
}

.cart-icon-btn {
  position: relative;
  border: 1px solid #e6ded3;
  background: #faf7f2;
  border-radius: 12px;
  width: 56px;
  height: 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #1f1916;
  cursor: pointer;
  flex-shrink: 0;
}

.cart-icon-label {
  font-size: 10px;
  color: #625850;
}

.mini-badge {
  position: absolute;
  top: -5px;
  right: -5px;
  min-width: 18px;
  height: 18px;
  padding: 0 4px;
  border-radius: 999px;
  background: #e85d26;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.primary-add-btn {
  flex: 1;
  height: 44px;
  border: none;
  border-radius: 999px;
  background: #e85d26;
  color: #ffffff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.primary-add-btn:disabled {
  background: #c7bfb6;
  cursor: not-allowed;
}
</style>
