<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { isM1MockEnabled, publicApi } from '@/api/client'
import { useCartStore, type CartSwitchConflict } from '@/stores/cart'
import type { Canteen, MenuItem, Stall } from '@/types/api'
import {
  DEFAULT_SERVICE_DATE,
  formatFenToYuan,
  getDefaultServiceDate,
  getShanghaiDateString,
} from '@/utils/format'

const router = useRouter()
const cart = useCartStore()

const todayDate = getDefaultServiceDate(isM1MockEnabled)
const tomorrowDate = isM1MockEnabled ? '2026-12-08' : getShanghaiDateString(1)

const serviceDate = ref(todayDate)
const keyword = ref('')
const activeCategory = ref('全部')

const canteens = ref<Canteen[]>([])
const stalls = ref<Stall[]>([])
const fullStallMenu = ref<MenuItem[]>([])
const menuItems = ref<MenuItem[]>([])
const selectedCanteenId = ref('')
const selectedStallId = ref('')
const loading = ref(false)
const loadError = ref('')
const toastText = ref('')
const pendingSwitch = ref<{
  item: MenuItem
  stall: Stall
  conflict: CartSwitchConflict
} | null>(null)

let toastTimer: number | null = null
let searchTimer: number | null = null
let menuReqSeq = 0

const currentStall = computed(() => stalls.value.find((s) => s.id === selectedStallId.value) ?? null)

const dateOptions = computed(() => [
  { value: todayDate, label: isM1MockEnabled ? `今日 (${DEFAULT_SERVICE_DATE.slice(5)})` : '今日' },
  { value: tomorrowDate, label: '明日' },
])

const categories = computed(() => {
  const set = new Set<string>(['全部'])
  fullStallMenu.value.forEach((m) => set.add(m.category))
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

function isItemUnavailable(item: MenuItem): boolean {
  return !item.onSale || item.availableQty <= 0
}

function getUnavailableLabel(item: MenuItem): string {
  if (!item.onSale) return '已停售'
  return '已售罄'
}

function notify(msg: string) {
  toastText.value = msg
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastText.value = ''
  }, 2200)
}

async function loadStallFullMenu(stallId: string) {
  if (!stallId) {
    fullStallMenu.value = []
    menuItems.value = []
    return
  }
  const seq = ++menuReqSeq
  loading.value = true
  loadError.value = ''
  try {
    const items = await publicApi.getMenu(stallId, serviceDate.value)
    if (seq !== menuReqSeq) return
    fullStallMenu.value = items
    menuItems.value = items
    activeCategory.value = '全部'
  } catch (err) {
    if (seq !== menuReqSeq) return
    fullStallMenu.value = []
    menuItems.value = []
    loadError.value = err instanceof Error ? err.message : '加载当日菜单失败，请稍后重试'
  } finally {
    if (seq === menuReqSeq) {
      loading.value = false
    }
  }
}

async function queryFilteredMenu() {
  if (!selectedStallId.value) return
  const seq = ++menuReqSeq
  loading.value = true
  loadError.value = ''
  try {
    const params: { category?: string; keyword?: string } = {}
    if (activeCategory.value !== '全部') {
      params.category = activeCategory.value
    }
    if (keyword.value.trim()) {
      params.keyword = keyword.value.trim()
    }
    const items = await publicApi.getMenu(selectedStallId.value, serviceDate.value, params)
    if (seq !== menuReqSeq) return
    menuItems.value = items
  } catch (err) {
    if (seq !== menuReqSeq) return
    loadError.value = err instanceof Error ? err.message : '筛选菜单失败'
  } finally {
    if (seq === menuReqSeq) {
      loading.value = false
    }
  }
}

async function loadStalls(canteenId: string, preferredStallId?: string) {
  loadError.value = ''
  try {
    stalls.value = await publicApi.listStalls(canteenId)
    if (stalls.value.length > 0) {
      const target =
        (preferredStallId && stalls.value.find((s) => s.id === preferredStallId)) ||
        stalls.value[0]
      selectedStallId.value = target.id
      await loadStallFullMenu(target.id)
    } else {
      selectedStallId.value = ''
      fullStallMenu.value = []
      menuItems.value = []
    }
  } catch (err) {
    stalls.value = []
    selectedStallId.value = ''
    fullStallMenu.value = []
    menuItems.value = []
    loadError.value = err instanceof Error ? err.message : '加载档口列表失败'
  }
}

async function bootstrapData() {
  loading.value = true
  loadError.value = ''
  try {
    canteens.value = await publicApi.listCanteens()
    if (canteens.value.length > 0) {
      const preferredStall = cart.currentStall
      if (cart.items.length > 0 && cart.serviceDate) {
        serviceDate.value = cart.serviceDate
      }
      if (preferredStall && canteens.value.some((c) => c.id === preferredStall.canteenId)) {
        selectedCanteenId.value = preferredStall.canteenId
        await loadStalls(preferredStall.canteenId, preferredStall.id)
      } else {
        selectedCanteenId.value = canteens.value[0].id
        await loadStalls(canteens.value[0].id)
      }
    } else {
      stalls.value = []
      fullStallMenu.value = []
      menuItems.value = []
      loading.value = false
    }
  } catch (err) {
    canteens.value = []
    stalls.value = []
    fullStallMenu.value = []
    menuItems.value = []
    loadError.value = err instanceof Error ? err.message : '无法连接食堂服务，请稍后重试'
    loading.value = false
  }
}

async function selectCanteen(canteenId: string) {
  if (selectedCanteenId.value === canteenId) return
  selectedCanteenId.value = canteenId
  keyword.value = ''
  await loadStalls(canteenId)
}

async function selectStall(stallId: string) {
  if (selectedStallId.value === stallId) return
  selectedStallId.value = stallId
  keyword.value = ''
  await loadStallFullMenu(stallId)
}

async function selectServiceDate(date: string) {
  if (serviceDate.value === date) return
  serviceDate.value = date
  keyword.value = ''
  await loadStallFullMenu(selectedStallId.value)
}

async function selectCategory(cat: string) {
  if (activeCategory.value === cat) return
  activeCategory.value = cat
  await queryFilteredMenu()
}

function handleSearchTrigger() {
  if (searchTimer) window.clearTimeout(searchTimer)
  void queryFilteredMenu()
}

function handleAddToCart(item: MenuItem) {
  if (!currentStall.value || isItemUnavailable(item)) return
  const conflict = cart.getSwitchConflict(item, currentStall.value)
  if (conflict) {
    pendingSwitch.value = { item, stall: currentStall.value, conflict }
    return
  }
  const res = cart.addItem(item, currentStall.value, 1)
  if (res === 'limit') {
    notify('已达到当日可售上限')
  }
}

function confirmCartSwitch() {
  if (!pendingSwitch.value) return
  const { item, stall } = pendingSwitch.value
  const res = cart.addItem(item, stall, 1, { replaceOnConflict: true })
  pendingSwitch.value = null
  if (res === 'replaced' || res === 'added') {
    notify(`已切换至「${stall.name}（${item.serviceDate}）」并加入购物车`)
  }
}

function cancelCartSwitch() {
  pendingSwitch.value = null
}

function handleDecrement(item: MenuItem) {
  const current = cart.getQuantity(item.id)
  cart.updateQuantity(item.id, current - 1)
}

function openDishDetail(item: MenuItem) {
  router.push({ name: 'student-dish-detail', params: { id: item.id } })
}

watch(keyword, () => {
  if (!selectedStallId.value) return
  if (searchTimer) window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    void queryFilteredMenu()
  }, 240)
})

onMounted(bootstrapData)

onBeforeUnmount(() => {
  if (toastTimer) window.clearTimeout(toastTimer)
  if (searchTimer) window.clearTimeout(searchTimer)
})
</script>

<template>
  <section class="student-home" :class="{ 'has-floating-cart': cart.totalCount > 0 }">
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
          @search="handleSearchTrigger"
          @clear="handleSearchTrigger"
        />
      </div>
    </div>

    <!-- 档口横滑选择器 -->
    <div v-if="stalls.length > 0" class="stall-strip">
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

    <!-- 档口信息与供餐日切换条（食堂自提提示） -->
    <div v-if="currentStall" class="pickup-banner">
      <div class="pickup-top-row">
        <div class="pickup-banner-left">
          <span class="pickup-tag">窗口自提</span>
          <span class="pickup-text">{{ currentStall.pickupLocation }}</span>
        </div>
        <span class="pickup-rule">一单一档口</span>
      </div>

      <div class="date-bar">
        <div class="date-pills" role="group" aria-label="选择供餐日">
          <button
            v-for="opt in dateOptions"
            :key="opt.value"
            type="button"
            class="date-pill"
            :class="{ active: serviceDate === opt.value }"
            @click="selectServiceDate(opt.value)"
          >
            {{ opt.label }}
          </button>
        </div>
        <input
          :value="serviceDate"
          type="date"
          class="date-input tabular-nums"
          aria-label="自定义供餐日"
          @change="selectServiceDate(($event.target as HTMLInputElement).value)"
        />
      </div>
    </div>

    <!-- 菜品分类横滑胶囊 -->
    <div v-if="categories.length > 1" class="category-bar" role="tablist" aria-label="菜品分类">
      <button
        v-for="cat in categories"
        :key="cat"
        type="button"
        class="category-pill"
        :class="{ active: activeCategory === cat }"
        @click="selectCategory(cat)"
      >
        {{ cat }}
      </button>
    </div>

    <!-- 错误提示与重试 -->
    <div v-if="loadError" class="error-box" role="alert">
      <div class="error-msg">{{ loadError }}</div>
      <button type="button" class="retry-btn" @click="bootstrapData">重新加载</button>
    </div>

    <!-- 菜品图文卡片列表 -->
    <div v-else class="dish-list">
      <div v-if="loading" class="state-box">正在加载 {{ serviceDate }} 当日菜单...</div>
      <div v-else-if="canteens.length === 0" class="state-box">
        当前暂无营业中的食堂，请稍后再试
      </div>
      <div v-else-if="stalls.length === 0" class="state-box">
        该食堂暂未开放营业档口
      </div>
      <div v-else-if="filteredMenu.length === 0" class="state-box">
        {{
          fullStallMenu.length === 0
            ? `该档口在 ${serviceDate} 暂未发布每日菜单`
            : '暂无匹配菜品，可切换分类或清空搜索词'
        }}
      </div>

      <article
        v-for="item in filteredMenu"
        :key="item.id"
        class="dish-card"
        :class="{ 'is-soldout': isItemUnavailable(item) }"
      >
        <div class="dish-thumb-wrap" @click="openDishDetail(item)">
          <img
            :src="item.imageUrl"
            :alt="item.name"
            class="dish-thumb"
            loading="lazy"
          />
          <span
            v-if="isItemUnavailable(item)"
            class="soldout-mask"
            :class="{ 'is-offsale': !item.onSale }"
          >
            {{ getUnavailableLabel(item) }}
          </span>
          <span v-else-if="item.availableQty <= 6" class="low-stock-tag">
            仅剩 {{ item.availableQty }} 份
          </span>
        </div>

        <div class="dish-body">
          <div class="dish-click-area" @click="openDishDetail(item)">
            <div class="dish-title-row">
              <h3 class="dish-name">{{ item.name }}</h3>
              <span class="dish-spec">{{ item.specLabel }}</span>
            </div>
            <p class="dish-desc">{{ item.description }}</p>
            <div class="dish-stock-line tabular-nums">
              <span v-if="!item.onSale" class="offsale-note">档口已暂停销售</span>
              <span v-else>今日可约 {{ item.availableQty }}/{{ item.quota }} 份</span>
            </div>
          </div>

          <div class="dish-footer">
            <div class="dish-price tabular-nums">
              <span class="price-symbol">¥</span>
              <span class="price-num">{{ formatFenToYuan(item.unitPriceFen, false) }}</span>
            </div>

            <div v-if="!item.onSale" class="soldout-btn offsale">
              已停售
            </div>
            <div v-else-if="item.availableQty <= 0" class="soldout-btn">
              已售罄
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

    <!-- 跨档口 / 跨供餐日换车确认弹层 -->
    <div v-if="pendingSwitch" class="switch-modal-mask" role="dialog" aria-modal="true">
      <div class="switch-modal-card">
        <div class="switch-modal-title">切换购物车确认</div>
        <p class="switch-modal-desc">
          当前购物车已选
          <strong>{{ pendingSwitch.conflict.currentStallName }}</strong>（{{
            pendingSwitch.conflict.currentDate
          }}）的餐品。每笔预约单仅限同一档口与同一供餐日，加入
          <strong>{{ pendingSwitch.conflict.targetStallName }}</strong>（{{
            pendingSwitch.conflict.targetDate
          }}）将清空原购物车，是否继续？
        </p>
        <div class="switch-modal-actions">
          <button type="button" class="switch-cancel-btn" @click="cancelCartSwitch">
            保留原购物车
          </button>
          <button type="button" class="switch-confirm-btn" @click="confirmCartSwitch">
            确认切换并加购
          </button>
        </div>
      </div>
    </div>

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
            <div class="fc-stall">
              {{ cart.currentStall?.name }} · {{ cart.serviceDate }}
            </div>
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
  padding-bottom: 16px;
}

.student-home.has-floating-cart {
  padding-bottom: 84px;
}

.switch-modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(31, 25, 22, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  z-index: 60;
}

.switch-modal-card {
  width: 100%;
  max-width: 340px;
  background: #ffffff;
  border-radius: 16px;
  padding: 18px;
  box-shadow: 0 14px 36px rgba(31, 25, 22, 0.22);
}

.switch-modal-title {
  font-size: 16px;
  font-weight: 800;
  color: #1f1916;
  margin-bottom: 8px;
}

.switch-modal-desc {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.6;
  color: #5c524b;
}

.switch-modal-actions {
  display: flex;
  gap: 10px;
}

.switch-cancel-btn,
.switch-confirm-btn {
  flex: 1;
  height: 38px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.switch-cancel-btn {
  border: 1px solid #e6ded3;
  background: #faf7f2;
  color: #4b423b;
}

.switch-confirm-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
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
  min-width: 148px;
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
  padding: 9px 11px;
  border-radius: 11px;
  background: #f3ede4;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}

.pickup-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pickup-rule {
  flex-shrink: 0;
  font-size: 11px;
  color: #8a7f76;
}

.date-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.date-pills {
  display: flex;
  gap: 6px;
}

.date-pill {
  border: 1px solid #dfd6ca;
  background: #ffffff;
  color: #5c524b;
  font-size: 11px;
  font-weight: 600;
  padding: 4px 9px;
  border-radius: 999px;
  cursor: pointer;
}

.date-pill.active {
  background: #e85d26;
  border-color: #e85d26;
  color: #ffffff;
}

.date-input {
  border: 1px solid #dfd6ca;
  background: #ffffff;
  color: #3d3530;
  border-radius: 8px;
  font-size: 11.5px;
  padding: 3px 7px;
  height: 26px;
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

.error-box {
  margin: 0 12px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: 14px;
  padding: 20px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.error-msg {
  font-size: 13px;
  color: #991b1b;
}

.retry-btn {
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 700;
  padding: 7px 16px;
  border-radius: 999px;
  cursor: pointer;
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
  opacity: 0.74;
}

.dish-thumb-wrap {
  position: relative;
  width: 100px;
  height: 100px;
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

.soldout-mask.is-offsale {
  background: rgba(51, 65, 85, 0.68);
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

.offsale-note {
  color: #64748b;
  font-weight: 600;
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

.soldout-btn.offsale {
  color: #475569;
  background: #e2e8f0;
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
  border: none;
  background: #e85d26;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  padding: 10px 16px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
}

@media (max-width: 374px) {
  .dish-thumb-wrap {
    width: 90px;
    height: 90px;
  }
  .dish-card {
    gap: 10px;
  }
}
</style>
