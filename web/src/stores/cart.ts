import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { CreateOrder, MenuItem, Stall } from '@/types/api'

export interface CartEntry {
  menuItem: MenuItem
  quantity: number
}

export interface CartSwitchConflict {
  reason: 'stall' | 'date' | 'both'
  currentStallName: string
  currentDate: string
  targetStallName: string
  targetDate: string
}

/**
 * 账号隔离的未决建单命令快照（仅保存最小必要非敏感字段，绝不保存 Cookie / 密码 / CSRF）。
 * 用于网络超时、断网、响应丢失、503 或页面刷新后的同账号原键原载荷恢复。
 */
export interface PendingOrderCommand {
  accountId: string
  operation: 'createOrder'
  idempotencyKey: string
  payload: CreateOrder
  stallName: string
  pickupLocation: string
  serviceDate: string
  itemSummaries: Array<{
    menuItemId: string
    name: string
    specLabel: string
    quantity: number
    expectedUnitPriceFen: number
  }>
  totalFen: number
  createdAtMs: number
  status: 'submitting' | 'unknown'
  lastError?: string
}

/** 账号隔离的未决取消命令快照（同样绝不保存敏感凭据） */
export interface PendingCancelCommand {
  accountId: string
  operation: 'cancelMyOrder'
  orderId: string
  orderNo: string
  version: number
  idempotencyKey: string
  createdAtMs: number
  status: 'submitting' | 'unknown'
  lastError?: string
}

export const CART_STORAGE_KEY = 'canteen_m2_student_cart_v1'
export const PENDING_ORDER_CMD_KEY = 'canteen_m2_pending_order_cmd_v1'
export const PENDING_CANCEL_CMD_KEY = 'canteen_m2_pending_cancel_cmd_v1'

interface StoredCartSnapshot {
  currentStall: Stall | null
  serviceDate: string
  items: CartEntry[]
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage
    }
  } catch {
    // 忽略无痕/受限环境下的 storage 异常
  }
  return null
}

function readStoredCart(): StoredCartSnapshot {
  const storage = getStorage()
  if (!storage) return { currentStall: null, serviceDate: '', items: [] }
  try {
    const raw = storage.getItem(CART_STORAGE_KEY)
    if (!raw) return { currentStall: null, serviceDate: '', items: [] }
    const parsed = JSON.parse(raw) as Partial<StoredCartSnapshot>
    const items = Array.isArray(parsed.items)
      ? parsed.items.filter(
          (e): e is CartEntry =>
            Boolean(e?.menuItem?.id) && Number.isInteger(e.quantity) && e.quantity >= 1,
        )
      : []
    if (items.length === 0) {
      return { currentStall: null, serviceDate: '', items: [] }
    }
    return {
      currentStall: parsed.currentStall ?? null,
      serviceDate: typeof parsed.serviceDate === 'string' ? parsed.serviceDate : items[0].menuItem.serviceDate,
      items,
    }
  } catch {
    return { currentStall: null, serviceDate: '', items: [] }
  }
}

function writeStoredCart(snapshot: StoredCartSnapshot): void {
  const storage = getStorage()
  if (!storage) return
  try {
    if (snapshot.items.length === 0) {
      storage.removeItem(CART_STORAGE_KEY)
    } else {
      storage.setItem(CART_STORAGE_KEY, JSON.stringify(snapshot))
    }
  } catch {
    // 忽略容量或隐私模式报错
  }
}

export function clearStudentSessionStorage(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(CART_STORAGE_KEY)
    storage.removeItem(PENDING_ORDER_CMD_KEY)
    storage.removeItem(PENDING_CANCEL_CMD_KEY)
  } catch {
    // ignore
  }
}

export function savePendingOrderCommand(cmd: PendingOrderCommand): void {
  const storage = getStorage()
  if (!storage) return
  try {
    // 仅落盘协议允许的最少字段，严禁写入凭据或 CSRF
    const sanitized: PendingOrderCommand = {
      accountId: cmd.accountId,
      operation: 'createOrder',
      idempotencyKey: cmd.idempotencyKey,
      payload: {
        stallId: cmd.payload.stallId,
        slotId: cmd.payload.slotId,
        expectedSlotStartAt: cmd.payload.expectedSlotStartAt,
        expectedSlotEndAt: cmd.payload.expectedSlotEndAt,
        items: cmd.payload.items.map((it) => ({
          menuItemId: it.menuItemId,
          quantity: it.quantity,
          expectedUnitPriceFen: it.expectedUnitPriceFen,
        })),
      },
      stallName: cmd.stallName,
      pickupLocation: cmd.pickupLocation,
      serviceDate: cmd.serviceDate,
      itemSummaries: cmd.itemSummaries.map((s) => ({ ...s })),
      totalFen: cmd.totalFen,
      createdAtMs: cmd.createdAtMs,
      status: cmd.status,
      ...(cmd.lastError ? { lastError: cmd.lastError } : {}),
    }
    storage.setItem(PENDING_ORDER_CMD_KEY, JSON.stringify(sanitized))
  } catch {
    // ignore
  }
}

export function readRawPendingOrderCommand(): PendingOrderCommand | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(PENDING_ORDER_CMD_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingOrderCommand>
    if (
      parsed.operation !== 'createOrder' ||
      typeof parsed.accountId !== 'string' ||
      typeof parsed.idempotencyKey !== 'string' ||
      !parsed.payload?.stallId ||
      !parsed.payload?.slotId ||
      !Array.isArray(parsed.payload?.items)
    ) {
      return null
    }
    return parsed as PendingOrderCommand
  } catch {
    return null
  }
}

/** 严格按账号隔离读取未决建单命令：身份不符时返回 null，禁止跨账号重放 */
export function loadPendingOrderCommandForAccount(
  accountId: string | null | undefined,
): PendingOrderCommand | null {
  if (!accountId) return null
  const raw = readRawPendingOrderCommand()
  if (!raw || raw.accountId !== accountId) return null
  return raw
}

export function clearPendingOrderCommand(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(PENDING_ORDER_CMD_KEY)
  } catch {
    // ignore
  }
}

export function savePendingCancelCommand(cmd: PendingCancelCommand): void {
  const storage = getStorage()
  if (!storage) return
  try {
    const sanitized: PendingCancelCommand = {
      accountId: cmd.accountId,
      operation: 'cancelMyOrder',
      orderId: cmd.orderId,
      orderNo: cmd.orderNo,
      version: cmd.version,
      idempotencyKey: cmd.idempotencyKey,
      createdAtMs: cmd.createdAtMs,
      status: cmd.status,
      ...(cmd.lastError ? { lastError: cmd.lastError } : {}),
    }
    storage.setItem(PENDING_CANCEL_CMD_KEY, JSON.stringify(sanitized))
  } catch {
    // ignore
  }
}

export function loadPendingCancelCommandForAccount(
  accountId: string | null | undefined,
  orderId?: string,
): PendingCancelCommand | null {
  if (!accountId) return null
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(PENDING_CANCEL_CMD_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingCancelCommand>
    if (
      parsed.operation !== 'cancelMyOrder' ||
      parsed.accountId !== accountId ||
      typeof parsed.orderId !== 'string' ||
      typeof parsed.idempotencyKey !== 'string' ||
      typeof parsed.version !== 'number'
    ) {
      return null
    }
    if (orderId && parsed.orderId !== orderId) return null
    return parsed as PendingCancelCommand
  } catch {
    return null
  }
}

export function clearPendingCancelCommand(): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.removeItem(PENDING_CANCEL_CMD_KEY)
  } catch {
    // ignore
  }
}

/**
 * 学生端单档口、单供餐日购物车（严守 M2 契约：一单一档口单供餐日，按整型“分”计价）。
 * 持久化于 sessionStorage，确保匿名加购后跳转登录仍能恢复本次加购意图。
 */
export const useCartStore = defineStore('student-cart', () => {
  const initial = readStoredCart()
  const currentStall = ref<Stall | null>(initial.currentStall)
  const serviceDate = ref<string>(initial.serviceDate)
  const items = ref<CartEntry[]>(initial.items)

  const totalCount = computed(() => items.value.reduce((sum, entry) => sum + entry.quantity, 0))
  const totalFen = computed(() =>
    items.value.reduce((sum, entry) => sum + entry.menuItem.unitPriceFen * entry.quantity, 0),
  )

  function persist() {
    writeStoredCart({
      currentStall: items.value.length > 0 ? currentStall.value : null,
      serviceDate: items.value.length > 0 ? serviceDate.value : '',
      items: items.value,
    })
  }

  function getQuantity(menuItemId: string): number {
    return items.value.find((e) => e.menuItem.id === menuItemId)?.quantity ?? 0
  }

  /** 检查向购物车加入目标餐品是否会跨越档口或供餐日边界 */
  function getSwitchConflict(menuItem: MenuItem, stall: Stall): CartSwitchConflict | null {
    if (items.value.length === 0) return null
    const stallDiff = Boolean(currentStall.value && currentStall.value.id !== stall.id)
    const dateDiff = Boolean(serviceDate.value && serviceDate.value !== menuItem.serviceDate)
    if (!stallDiff && !dateDiff) return null
    return {
      reason: stallDiff && dateDiff ? 'both' : stallDiff ? 'stall' : 'date',
      currentStallName: currentStall.value?.name || `档口 #${items.value[0].menuItem.stallId}`,
      currentDate: serviceDate.value || items.value[0].menuItem.serviceDate,
      targetStallName: stall.name,
      targetDate: menuItem.serviceDate,
    }
  }

  function addItem(
    menuItem: MenuItem,
    stall: Stall,
    delta = 1,
    options?: { replaceOnConflict?: boolean },
  ): 'added' | 'replaced' | 'conflict' | 'limit' {
    if (!menuItem.onSale || menuItem.availableQty <= 0) return 'limit'
    if (!Number.isInteger(delta) || delta < 1) return 'limit'

    const conflict = getSwitchConflict(menuItem, stall)
    let replaced = false
    if (conflict) {
      if (!options?.replaceOnConflict) {
        return 'conflict'
      }
      items.value = []
      replaced = true
    }

    currentStall.value = stall
    serviceDate.value = menuItem.serviceDate

    const existing = items.value.find((e) => e.menuItem.id === menuItem.id)
    if (existing) {
      const nextQty = Math.min(menuItem.availableQty, existing.quantity + delta)
      if (nextQty <= existing.quantity) return 'limit'
      existing.quantity = nextQty
      existing.menuItem = menuItem
    } else {
      items.value.push({
        menuItem,
        quantity: Math.min(menuItem.availableQty, Math.max(1, delta)),
      })
    }
    persist()
    return replaced ? 'replaced' : 'added'
  }

  function updateQuantity(menuItemId: string, nextQty: number): void {
    const idx = items.value.findIndex((e) => e.menuItem.id === menuItemId)
    if (idx === -1) return
    if (!Number.isInteger(nextQty) || nextQty <= 0) {
      items.value.splice(idx, 1)
      if (items.value.length === 0) {
        currentStall.value = null
        serviceDate.value = ''
      }
      persist()
      return
    }
    // 仅受当前菜单已知上限约束（若已知剩余为 0，允许用户手动调减，不在此自动改写）
    const maxQty = Math.max(1, items.value[idx].menuItem.availableQty)
    items.value[idx].quantity = Math.min(maxQty, nextQty)
    persist()
  }

  /** 学生在 PRICE_CHANGED 后主动点击确认时，才更新购物车中该餐品的单价（整型分） */
  function confirmUpdatedPrice(menuItemId: string, newUnitPriceFen: number): void {
    const target = items.value.find((e) => e.menuItem.id === menuItemId)
    if (!target || !Number.isInteger(newUnitPriceFen) || newUnitPriceFen < 0) return
    target.menuItem = {
      ...target.menuItem,
      unitPriceFen: newUnitPriceFen,
    }
    persist()
  }

  /** 同步菜单剩余份数展示信息，严禁自动减少学生已选数量 */
  function syncAvailableQty(menuItemId: string, availableQty: number): void {
    const target = items.value.find((e) => e.menuItem.id === menuItemId)
    if (!target || !Number.isInteger(availableQty) || availableQty < 0) return
    target.menuItem = {
      ...target.menuItem,
      availableQty,
    }
    persist()
  }

  function removeItem(menuItemId: string): void {
    items.value = items.value.filter((e) => e.menuItem.id !== menuItemId)
    if (items.value.length === 0) {
      currentStall.value = null
      serviceDate.value = ''
    }
    persist()
  }

  /** 下单收到服务端明确成功后，只清除本次已提交的餐品快照 */
  function clearSubmittedSnapshot(
    submittedItems: Array<{ menuItemId: string; quantity: number }>,
  ): void {
    const submittedMap = new Map(submittedItems.map((it) => [it.menuItemId, it.quantity]))
    const next: CartEntry[] = []
    for (const entry of items.value) {
      const subQty = submittedMap.get(entry.menuItem.id)
      if (!subQty) {
        next.push(entry)
      } else if (entry.quantity > subQty) {
        next.push({ ...entry, quantity: entry.quantity - subQty })
      }
    }
    items.value = next
    if (items.value.length === 0) {
      currentStall.value = null
      serviceDate.value = ''
    }
    persist()
  }

  function clear(): void {
    items.value = []
    currentStall.value = null
    serviceDate.value = ''
    persist()
  }

  return {
    currentStall,
    serviceDate,
    items,
    totalCount,
    totalFen,
    getQuantity,
    getSwitchConflict,
    addItem,
    updateQuantity,
    confirmUpdatedPrice,
    syncAvailableQty,
    removeItem,
    clearSubmittedSnapshot,
    clear,
  }
})
