<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { publicApi } from '@/api/client'
import { useCartStore } from '@/stores/cart'
import type { Canteen, MenuItem, Stall } from '@/types/api'
import { DEFAULT_SERVICE_DATE, formatFenToYuan } from '@/utils/format'

const router = useRouter()
const cart = useCartStore()

const serviceDate = ref(DEFAULT_SERVICE_DATE)
const keyword = ref('')
const activeCategory = ref('全部')

const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const menuItems = ref<MenuItem[]>([])
const selectedCanteenId = ref('')
const selectedStallId = ref('')
const loading = ref(false)
const toastText = ref('')
let toastTimer: number | null = null

const currentStall = computed(() => stalls.value.find((s) => s.id === selectedStallId.value) ?? null)

const categories = computed(() => {
  const set = new Set<string>(['全部'])
  menuItems.value.forEach((m) => set.add(m.category))
  return Array.from(set)
})

const filteredMenu = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return menuItems.value.filter((item) => {
    if (activeCategory.value !== '全部' && item.category !== activeCategory.value) {
      return false
    }
    if (
      kw &&
      !item.name.toLowerCase().includes(kw) &&
      !item.description.toLowerCase().includes(kw) &&
      !item.specLabel.toLowerCase().includes(kw)
    ) {
      return false
    }
    return true
  })
})

function notify(msg: string) {
  toastText.value = msg
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastText.value = ''
  }, 2200)
}

async function loadStalls(canteenId: string) {
  stalls.value = await publicApi.listStalls(canteenId)
  if (stalls.value.length > 0) {
    selectedStallId.value = stalls.value[0].id
    await loadMenu(stalls.value[0].id)
  } else {
    selectedStallId.value = ''
    menuItems.value = []
  }
}

async function loadMenu(stallId: string) {
  loading.value = true
  try {
    menuItems.value = await publicApi.getMenu(stallId, serviceDate.value)
    activeCategory.value = '全部'
  } finally {
    loading.value = false
  }
}

async function selectCanteen(canteenId: string) {
  if (selectedCanteenId.value === canteenId) return
  selectedCanteenId.value = canteenId
  await loadStalls(canteenId)
}

async function selectStall(stallId: string) {
  if (selectedStallId.value === stallId) return
  selectedStallId.value = stallId
  await loadMenu(stallId)
}

function handleAddToCart(item: MenuItem) {
  if (!currentStall.value) return
  const res = cart.addItem(item, currentStall.value, 1)
  if (res === 'switched_stall') {
    notify(`已切换至「${currentStall.value.name}」并加入购物车`)
  } else if (res === 'limit') {
    notify('已达到当日可售上限')
  }
}

function handleDecrement(item: MenuItem) {
  const current = cart.getQuantity(item.id)
  cart.updateQuantity(item.id, current - 1)
}

function openDishDetail(item: MenuItem) {
  router.push({ name: 'student-dish-detail', params: { id: item.id } })
}

watch(selectedStallId, () => {
  keyword.value = ''
})

onMounted(async () => {
  canteens.value = await publicApi.listCanteens()
  if (canteens.value.length > 0) {
    // 若购物车已有选定档口，优先回显该档口所在食堂
    const preferredStall = cart.currentStall
    if (preferredStall) {
      selectedCanteenId.value = preferredStall.canteenId
      stalls.value = await publicApi.listStalls(preferredStall.canteenId)
      selectedStallId.value = preferredStall.id
      await loadMenu(preferredStall.id)
    } else {
      selectedCanteenId.value = canteens.value[0].id
      await loadStalls(canteens.value[0].id)
    }
  }
})
</script>

<template>
  <section class="student-home">
    <!-- 顶部食堂切换与搜索 -->
    <div class="top-panel">
      <div class="canteen-tabs" role="tablist" aria-label="选择食堂">
        <button
          v-for="c in canteens"
          :key="c.id"
          type="button"
          class="canteen-pill"
          :class="{ active: selectedCanteenId === c.id }"
          @click="selectCanteen(c.id)"
        >
          {{ c.name }}
        </button>
      </div>

      <div class="search-wrap">
        <van-search
          v-model="keyword"
          placeholder="搜索菜品、口味规格..."
          shape="round"
          background="transparent"
          clearable
        />
      </div>
    </div>

    <!-- 档口横滑选择器 -->
    <div class="stall-strip">
      <button
        v-for="s in stalls"
        :key="s.id"
        type="button"
        class="stall-card"
        :class="{ active: selectedStallId === s.id }"
        @click="selectStall(s.id)"
      >
        <div class="stall-card-head">
          <span class="stall-name">{{ s.name }}</span>
          <span v-if="selectedStallId === s.id" class="stall-dot" />
        </div>
        <div class="stall-loc">
          <van-icon name="location-o" size="12" />
          <span>{{ s.pickupLocation }}</span>
        </div>
      </button>
    </div>

    <!-- 档口信息摘要条（食堂自提提示） -->
    <div v-if="currentStall" class="pickup-banner">
      <div class="pickup-banner-left">
        <span class="pickup-tag">窗口自提</span>
        <span class="pickup-text">{{ currentStall.pickupLocation }} · 供餐日 {{ serviceDate }}</span>
      </div>
      <span class="pickup-rule">一单一档口</span>
    </div>

    <!-- 菜品分类横滑胶囊 -->
    <div class="category-bar" role="tablist" aria-label="菜品分类">
      <button
        v-for="cat in categories"
        :key="cat"
        type="button"
        class="category-pill"
        :class="{ active: activeCategory === cat }"
        @click="activeCategory = cat"
      >
        {{ cat }}
      </button>
    </div>

    <!-- 菜品图文卡片列表 -->
    <div class="dish-list">
      <div v-if="loading" class="state-box">正在加载当日可售菜单...</div>
      <div v-else-if="filteredMenu.length === 0" class="state-box">
        暂无匹配菜品，可切换分类或清空搜索词
      </div>

      <article
        v-for="item in filteredMenu"
        :key="item.id"
        class="dish-card"
        :class="{ 'is-soldout': !item.onSale || item.availableQty <= 0 }"
      >
        <div class="dish-thumb-wrap" @click="openDishDetail(item)">
          <img
            :src="item.imageUrl"
            :alt="item.name"
            class="dish-thumb"
            loading="lazy"
          />
          <span v-if="!item.onSale || item.availableQty <= 0" class="soldout-mask">已售罄</span>
          <span v-else-if="item.availableQty <= 6" class="low-stock-tag">仅剩 {{ item.availableQty }} 份</span>
        </div>

        <div class="dish-body">
          <div class="dish-click-area" @click="openDishDetail(item)">
            <div class="dish-title-row">
              <h3 class="dish-name">{{ item.name }}</h3>
              <span class="dish-spec">{{ item.specLabel }}</span>
            </div>
            <p class="dish-desc">{{ item.description }}</p>
            <div class="dish-stock-line tabular-nums">
              <span>今日可约 {{ item.availableQty }}/{{ item.quota }} 份</span>
            </div>
          </div>

          <div class="dish-footer">
            <div class="dish-price tabular-nums">
              <span class="price-symbol">¥</span>
              <span class="price-num">{{ formatFenToYuan(item.unitPriceFen, false) }}</span>
            </div>

            <div v-if="!item.onSale || item.availableQty <= 0" class="soldout-btn">
              已约满
            </div>
            <div v-else-if="cart.getQuantity(item.id) > 0" class="qty-control">
              <button
                type="button"
                class="qty-btn minus"
                aria-label="减少份数"
                @click.stop="handleDecrement(item)"
              >
                −
              </button>
              <span class="qty-num tabular-nums">{{ cart.getQuantity(item.id) }}</span>
              <button
                type="button"
                class="qty-btn plus"
                aria-label="增加份数"
                :disabled="cart.getQuantity(item.id) >= item.availableQty"
                @click.stop="handleAddToCart(item)"
              >
                +
              </button>
            </div>
            <button
              v-else
              type="button"
              class="add-pill-btn"
              @click.stop="handleAddToCart(item)"
            >
              <span class="plus-glyph">+</span>
              <span>加购</span>
            </button>
          </div>
        </div>
      </article>
    </div>

    <!-- 轻量提示条 -->
    <div v-if="toastText" class="mini-toast">{{ toastText }}</div>

    <!-- 悬浮迷你购物车条 -->
    <div v-if="cart.totalCount > 0" class="floating-cart-wrap">
      <div class="floating-cart" @click="router.push('/student/cart')">
        <div class="fc-left">
          <div class="fc-bag">
            <van-icon name="shopping-cart" size="20" color="#ffffff" />
            <span class="fc-count tabular-nums">{{ cart.totalCount }}</span>
          </div>
          <div class="fc-price-block">
            <div class="fc-total tabular-nums">{{ formatFenToYuan(cart.totalFen) }}</div>
            <div class="fc-stall">{{ cart.currentStall?.name }} · 到窗自提</div>
          </div>
        </div>
        <button
          type="button"
          class="fc-submit"
          @click.stop="router.push('/student/checkout')"
        >
          去预约取餐
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.student-home {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.top-panel {
  background: #ffffff;
  padding: 10px 12px 6px;
  border-bottom: 1px solid #f0eae2;
}

.canteen-tabs {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 4px;
}

.canteen-tabs::-webkit-scrollbar {
  display: none;
}

.canteen-pill {
  flex-shrink: 0;
  border: 1px solid #e6dfd6;
  background: #faf7f2;
  color: #5c524b;
  font-size: 13px;
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.canteen-pill.active {
  background: #1f1916;
  border-color: #1f1916;
  color: #ffffff;
}

.search-wrap :deep(.van-search) {
  padding: 4px 0 4px;
}

.search-wrap :deep(.van-search__content) {
  background: #f5f1eb;
}

.stall-strip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 2px 12px 0;
  scrollbar-width: none;
}

.stall-strip::-webkit-scrollbar {
  display: none;
}

.stall-card {
  flex-shrink: 0;
  min-width: 152px;
  text-align: left;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1.5px solid #ebe4db;
  background: #ffffff;
  cursor: pointer;
  transition: all 0.15s ease;
}

.stall-card.active {
  border-color: #e85d26;
  background: #fff6f1;
}

.stall-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.stall-name {
  font-size: 14px;
  font-weight: 700;
  color: #1f1916;
}

.stall-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #e85d26;
}

.stall-loc {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: #7c726a;
  margin-top: 4px;
}

.pickup-banner {
  margin: 0 12px;
  padding: 8px 11px;
  border-radius: 10px;
  background: #f3ede4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.pickup-banner-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pickup-tag {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 5px;
  background: #15803d;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
}

.pickup-text {
  color: #463d37;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pickup-rule {
  flex-shrink: 0;
  font-size: 11px;
  color: #8a7f76;
}

.category-bar {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding: 0 12px;
  scrollbar-width: none;
}

.category-bar::-webkit-scrollbar {
  display: none;
}

.category-pill {
  flex-shrink: 0;
  border: none;
  background: #ffffff;
  color: #625850;
  font-size: 13px;
  font-weight: 600;
  padding: 6px 14px;
  border-radius: 999px;
  box-shadow: 0 1px 2px rgba(31, 25, 22, 0.05);
  cursor: pointer;
}

.category-pill.active {
  background: #e85d26;
  color: #ffffff;
}

.dish-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0 12px;
}

.state-box {
  background: #ffffff;
  border-radius: 14px;
  padding: 32px 16px;
  text-align: center;
  font-size: 13px;
  color: #8a7f76;
}

.dish-card {
  display: flex;
  gap: 12px;
  background: #ffffff;
  border-radius: 14px;
  padding: 10px;
  border: 1px solid #f0e9e0;
  box-shadow: 0 2px 8px rgba(31, 25, 22, 0.03);
}

.dish-card.is-soldout {
  opacity: 0.72;
}

.dish-thumb-wrap {
  position: relative;
  width: 104px;
  height: 104px;
  border-radius: 12px;
  overflow: hidden;
  flex-shrink: 0;
  background: #f2ece4;
  cursor: pointer;
}

.dish-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.soldout-mask {
  position: absolute;
  inset: 0;
  background: rgba(31, 25, 22, 0.56);
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}

.low-stock-tag {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 2px 6px;
  border-radius: 6px;
  background: rgba(232, 93, 38, 0.92);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
}

.dish-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.dish-click-area {
  cursor: pointer;
}

.dish-title-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}

.dish-name {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #1f1916;
  line-height: 1.3;
}

.dish-spec {
  font-size: 11px;
  color: #8a7f76;
  background: #f5f1eb;
  padding: 1px 6px;
  border-radius: 4px;
}

.dish-desc {
  margin: 4px 0 4px;
  font-size: 12px;
  color: #7c726a;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dish-stock-line {
  font-size: 11px;
  color: #9b8f86;
}

.dish-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.dish-price {
  color: #d94816;
  font-weight: 800;
  display: flex;
  align-items: baseline;
}

.price-symbol {
  font-size: 12px;
  margin-right: 1px;
}

.price-num {
  font-size: 18px;
  line-height: 1;
}

.add-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
}

.plus-glyph {
  font-size: 15px;
  line-height: 1;
}

.qty-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.qty-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: none;
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.qty-btn.minus {
  background: #f3ede4;
  color: #1f1916;
}

.qty-btn.plus {
  background: #e85d26;
  color: #ffffff;
}

.qty-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.qty-num {
  min-width: 16px;
  text-align: center;
  font-size: 14px;
  font-weight: 700;
}

.soldout-btn {
  font-size: 12px;
  font-weight: 600;
  color: #9b8f86;
  background: #f3ede4;
  padding: 5px 10px;
  border-radius: 999px;
}

.mini-toast {
  position: fixed;
  top: 66px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(31, 25, 22, 0.9);
  color: #ffffff;
  font-size: 12px;
  padding: 8px 14px;
  border-radius: 999px;
  z-index: 60;
  white-space: nowrap;
}

.floating-cart-wrap {
  position: fixed;
  bottom: 66px;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 430px;
  padding: 0 12px;
  z-index: 35;
}

.floating-cart {
  background: #1f1916;
  color: #ffffff;
  border-radius: 999px;
  padding: 7px 8px 7px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  box-shadow: 0 10px 24px rgba(31, 25, 22, 0.24);
  cursor: pointer;
}

.fc-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.fc-bag {
  position: relative;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: #352b26;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.fc-count {
  position: absolute;
  top: -3px;
  right: -4px;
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

.fc-total {
  font-size: 16px;
  font-weight: 800;
  line-height: 1.2;
}

.fc-stall {
  font-size: 11px;
  color: #c2b7ae;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fc-submit {
  flex-shrink: 0;
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  padding: 10px 18px;
  border-radius: 999px;
  cursor: pointer;
}

@media (max-width: 365px) {
  .dish-thumb-wrap {
    width: 90px;
    height: 90px;
  }
  .dish-name {
    font-size: 14px;
  }
}
</style>
