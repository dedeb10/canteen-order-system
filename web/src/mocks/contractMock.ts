import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import {
  createSeedBatches,
  createSeedM2StudentOrders,
  createSeedOrders,
  SEED_ACCOUNTS,
  SEED_CANTEENS,
  SEED_DISHES,
  SEED_MENU_ITEMS,
  SEED_PAYMENT_EXCEPTIONS,
  SEED_SHIFTS,
  SEED_SLOTS,
  SEED_STALLS,
  SEED_STATIONS,
  SERVICE_DATE,
} from '@/mocks/seedData'
import type {
  Account,
  AdminAccount,
  ApiEnvelope,
  ApiErrorData,
  Batch,
  Board,
  Canteen,
  Cart,
  ConfirmedItem,
  CreateOrder,
  DemoOrder,
  Dish,
  DishCount,
  KitchenCard,
  M2OrderState,
  MenuItem,
  Order,
  OrderItem,
  Overview,
  PageResult,
  PaymentAttempt,
  PaymentChannel,
  PaymentException,
  PaymentLaunch,
  PickupConfirm,
  PickupLookup,
  PickupMatch,
  Refund,
  Role,
  Shift,
  ShiftCreate,
  ShiftUpdate,
  Slot,
  SlotCreate,
  SlotOffer,
  SlotUpdate,
  StaffOrder,
  Stall,
  Station,
  Variant,
} from '@/types/api'
import {
  formatShanghaiEventIso,
  isWholeMinuteShanghai,
  POSITIVE_BIGINT_ID_RE,
} from '@/utils/format'

/**
 * 基于 M2 Release Contract（openapi-m2-release.json, 0.4.0-m2，继承 M1 0.3.0-m1）的前端契约 Mock 适配器。
 * - 严格校验正 BIGINT 字符串 ID、整型分（0..MAX_SAFE_INTEGER）、同日整分钟时间、未知字段拒绝与按 menuItemId 判重。
 * - 严格隔离正式 M2 学生订单（studentOrders，无 M3/M4 演示字段）与 M3/M4 演示订单（orders / batches）。
 * - 严格校验账号身份归属、版本乐观锁、幂等键 (actorId, operation, key) 与全部 409 冲突优先级。
 */

interface OwnedStudentOrder {
  studentId: string
  order: Order
}

interface MockState {
  csrfSeq: number
  idSeq: number
  orderIdSeq: number
  orderItemIdSeq: number
  currentToken: string | null
  currentAccountId: string | null
  currentSessionRevision: number | null
  accounts: AdminAccount[]
  sessionRevisions: Record<string, number>
  passwords: Record<string, string>
  canteens: Canteen[]
  stalls: Stall[]
  stations: Station[]
  shifts: Shift[]
  dishes: Dish[]
  menuItems: MenuItem[]
  slots: Slot[]
  /** M3/M4 未来演示订单（KDS / AdminOrders 使用） */
  orders: DemoOrder[]
  /** M2 正式学生订单（按学生账号隔离，严格匹配 Order schema） */
  studentOrders: OwnedStudentOrder[]
  batches: Batch[]
  paymentExceptions: PaymentException[]
  idempotencyMap: Map<string, { fingerprint: string; result: unknown }>
}

export interface ContractMockOptions {
  /** 是否在 Mock 适配器内强制校验登录态、角色与档口权限（纯 Mock / 测试默认 true；混合模式 M3–M4 演示为 false） */
  enforceAuth?: boolean
  /** 可选自定义时钟（毫秒时间戳），用于测试预留到期与时段已开场判定 */
  nowProvider?: () => number
}

function clone<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T
}

function createInitialPasswords(accounts: AdminAccount[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const acc of accounts) {
    map[acc.loginName] = '123456'
  }
  return map
}

function createInitialSessionRevisions(accounts: AdminAccount[]): Record<string, number> {
  const map: Record<string, number> = {}
  for (const acc of accounts) {
    map[acc.id] = 0
  }
  return map
}

/** 认证接口（/auth/login、/auth/me）按契约只返回 Account 字段，不暴露后台管理用 version */
function toAuthAccount(acc: AdminAccount): Account {
  return {
    id: acc.id,
    loginName: acc.loginName,
    role: acc.role,
    stallIds: [...acc.stallIds],
    enabled: acc.enabled,
  }
}

function createInitialState(nowMs = Date.now()): MockState {
  const accounts = clone(SEED_ACCOUNTS)
  return {
    csrfSeq: 1,
    idSeq: 100,
    orderIdSeq: 10100,
    orderItemIdSeq: 20100,
    currentToken: null,
    currentAccountId: null,
    currentSessionRevision: null,
    accounts,
    sessionRevisions: createInitialSessionRevisions(accounts),
    passwords: createInitialPasswords(accounts),
    canteens: clone(SEED_CANTEENS),
    stalls: clone(SEED_STALLS),
    stations: clone(SEED_STATIONS),
    shifts: clone(SEED_SHIFTS),
    dishes: clone(SEED_DISHES),
    menuItems: clone(SEED_MENU_ITEMS),
    slots: clone(SEED_SLOTS),
    orders: createSeedOrders(),
    studentOrders: createSeedM2StudentOrders(nowMs),
    batches: createSeedBatches(),
    paymentExceptions: clone(SEED_PAYMENT_EXCEPTIONS),
    idempotencyMap: new Map(),
  }
}

function buildSuccessResponse<T>(
  config: InternalAxiosRequestConfig,
  data: T,
  msg = 'ok',
): AxiosResponse<ApiEnvelope<T>> {
  return {
    data: { code: 1, msg, data: clone(data) },
    status: 200,
    statusText: 'OK',
    headers: new AxiosHeaders({ 'content-type': 'application/json' }),
    config,
  }
}

function buildErrorRejection(
  config: InternalAxiosRequestConfig,
  status: number,
  msg: string,
  data: ApiErrorData,
): Promise<never> {
  const response: AxiosResponse<ApiEnvelope<never>> = {
    data: { code: 0, msg, data },
    status,
    statusText: String(status),
    headers: new AxiosHeaders({ 'content-type': 'application/json' }),
    config,
  }
  return Promise.reject(new AxiosError(msg, String(status), config, undefined, response))
}

function parseJsonBody<T>(raw: unknown): T {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as T
  }
  return (raw ?? {}) as T
}

function normalizePath(url?: string, baseURL?: string): string {
  const full = url || ''
  const withoutQuery = full.split('?')[0]
  if (baseURL && withoutQuery.startsWith(baseURL)) {
    return withoutQuery.slice(baseURL.length) || '/'
  }
  return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`
}

/**
 * 合并 URL query string 与 Axios config.params，确保直接拼 URL 或传 params 对象行为一致。
 */
function extractQueryParams(config: InternalAxiosRequestConfig): Record<string, string> {
  const merged: Record<string, string> = {}
  const rawUrl = config.url || ''
  const qIndex = rawUrl.indexOf('?')
  if (qIndex !== -1) {
    const search = new URLSearchParams(rawUrl.slice(qIndex + 1))
    search.forEach((value, key) => {
      merged[key] = value
    })
  }
  if (config.params && typeof config.params === 'object') {
    for (const [key, value] of Object.entries(config.params as Record<string, unknown>)) {
      if (value !== undefined && value !== null && value !== '') {
        merged[key] = String(value)
      }
    }
  }
  return merged
}

const MAX_INT32 = 2147483647
const MAX_SAFE_FEN = 9007199254740991
const MAX_BIGINT = 9223372036854775807n
const M2_ORDER_STATES: ReadonlySet<M2OrderState> = new Set([
  'PENDING_PAYMENT',
  'PENDING_PREP',
  'PREPARING',
  'CANCELLED',
])

function isIsoDate(val?: unknown): val is string {
  if (typeof val !== 'string' || !/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(val)) return false
  const [y, m, d] = val.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function isPositiveBigIntId(val: unknown): val is string {
  if (typeof val !== 'string' || !POSITIVE_BIGINT_ID_RE.test(val)) return false
  try {
    return BigInt(val) <= MAX_BIGINT
  } catch {
    return false
  }
}

function isPositiveInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 1 && val <= MAX_INT32
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= MAX_SAFE_FEN
}

function hasOnlyAllowedKeys(obj: unknown, allowed: readonly string[]): obj is Record<string, unknown> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  const allowedSet = new Set(allowed)
  return Object.keys(obj as Record<string, unknown>).every((k) => allowedSet.has(k))
}

function isValidWholeMinuteRange(
  serviceDate: unknown,
  startAt: unknown,
  endAt: unknown,
): startAt is string {
  if (!isIsoDate(serviceDate)) return false
  if (typeof startAt !== 'string' || typeof endAt !== 'string') return false
  if (!isWholeMinuteShanghai(startAt) || !isWholeMinuteShanghai(endAt)) return false
  if (startAt.slice(0, 10) !== serviceDate || endAt.slice(0, 10) !== serviceDate) return false
  return startAt < endAt
}

function intervalsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd
}

function isValidIdempotencyKey(key: string): boolean {
  return key.length >= 1 && key.length <= 128 && /^[\x21-\x7E]+$/.test(key)
}

function compareNumericId(a: string, b: string): number {
  const diff = BigInt(a) - BigInt(b)
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

function parseMinutesOfDay(iso: string): number {
  const h = Number(iso.slice(11, 13))
  const m = Number(iso.slice(14, 16))
  return h * 60 + m
}

function validateConfirmedItems(
  items: unknown,
): { ok: true; items: ConfirmedItem[]; totalQty: number } | { ok: false; message: string } {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, message: '购物车明细不能为空数组' }
  }
  const seenIds = new Set<string>()
  const parsed: ConfirmedItem[] = []
  let totalQty = 0
  for (let i = 0; i < items.length; i += 1) {
    if (!(i in items)) {
      return { ok: false, message: '购物车明细包含非法空项' }
    }
    const raw = items[i]
    if (!hasOnlyAllowedKeys(raw, ['menuItemId', 'quantity', 'expectedUnitPriceFen'])) {
      return { ok: false, message: '购物车明细包含未知字段或结构非法' }
    }
    if (
      !isPositiveBigIntId(raw.menuItemId) ||
      !isPositiveInt(raw.quantity) ||
      !isNonNegativeInt(raw.expectedUnitPriceFen)
    ) {
      return { ok: false, message: 'menuItemId、正整数 quantity 与非负整型分 expectedUnitPriceFen 均为必填' }
    }
    if (seenIds.has(raw.menuItemId)) {
      return { ok: false, message: 'items 中包含重复的 menuItemId' }
    }
    seenIds.add(raw.menuItemId)
    totalQty += raw.quantity
    if (totalQty > MAX_INT32) {
      return { ok: false, message: '整单总份数超过上限' }
    }
    parsed.push({
      menuItemId: raw.menuItemId,
      quantity: raw.quantity,
      expectedUnitPriceFen: raw.expectedUnitPriceFen,
    })
  }
  return { ok: true, items: parsed, totalQty }
}

/** 校验请求体中的 ID 列表为严格字符串数组（拒绝非数组、数字、null、对象、混合类型与稀疏空位） */
function isStringArray(val: unknown): val is string[] {
  if (!Array.isArray(val)) return false
  for (let i = 0; i < val.length; i += 1) {
    if (!(i in val) || typeof val[i] !== 'string') {
      return false
    }
  }
  return true
}

function parsePagination(
  params: Record<string, string>,
): { ok: true; page: number; pageSize: number } | { ok: false; message: string } {
  let page = 1
  let pageSize = 20
  if (params.page !== undefined && params.page !== '') {
    const parsed = Number(params.page)
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { ok: false, message: 'page 必须为大于等于 1 的整数' }
    }
    page = parsed
  }
  if (params.pageSize !== undefined && params.pageSize !== '') {
    const parsed = Number(params.pageSize)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      return { ok: false, message: 'pageSize 必须为 1 到 100 之间的整数' }
    }
    pageSize = parsed
  }
  return { ok: true, page, pageSize }
}

function slicePage<T>(list: T[], page: number, pageSize: number): PageResult<T> {
  const start = (page - 1) * pageSize
  return {
    total: list.length,
    records: list.slice(start, start + pageSize),
  }
}

function readHeader(config: InternalAxiosRequestConfig, name: string): string {
  const headers = config.headers as
    | { get?: (key: string) => unknown; [key: string]: unknown }
    | undefined
  const val = headers?.get?.(name) ?? headers?.[name] ?? headers?.[name.toLowerCase()]
  return val ? String(val) : ''
}

function toKitchenCard(order: DemoOrder, batches: Batch[]): KitchenCard {
  const relatedBatches = batches.filter((b) => b.paidOrderIds.includes(order.id))
  const earliestPlanStart = relatedBatches
    .map((b) => b.planStart)
    .sort()[0]

  return {
    id: order.id,
    orderNo: order.orderNo,
    slot: order.slot,
    items: order.items,
    state: order.state,
    delayed: order.delayed,
    pickupOverdue: order.pickupOverdue,
    version: order.version,
    paidAt: order.createdAt,
    planStart: earliestPlanStart ?? `${SERVICE_DATE}T11:54:00+08:00`,
    startedAt: order.startedAt,
    readyAt: order.readyAt,
  }
}

function toStaffOrder(order: DemoOrder): StaffOrder {
  return {
    id: order.id,
    orderNo: order.orderNo,
    stallId: order.stallId,
    stallName: order.stallName,
    pickupLocation: order.pickupLocation,
    slot: order.slot,
    items: order.items,
    totalFen: order.totalFen,
    state: order.state,
    delayed: order.delayed,
    pickupOverdue: order.pickupOverdue,
    version: order.version,
    createdAt: order.createdAt,
    holdUntil: order.holdUntil,
    startedAt: order.startedAt,
    readyAt: order.readyAt,
    pickedUpAt: order.pickedUpAt,
    payments: order.payments,
    refunds: order.refunds,
  }
}

function computeDishSummary(pending: KitchenCard[], preparing: KitchenCard[]): DishCount[] {
  const map = new Map<string, DishCount>()
  const addCard = (card: KitchenCard, kind: 'pending' | 'preparing') => {
    for (const item of card.items) {
      const key = `${card.slot.id}::${item.variantId}`
      const existing = map.get(key)
      if (existing) {
        if (kind === 'pending') existing.pendingQty += item.quantity
        else existing.preparingQty += item.quantity
      } else {
        map.set(key, {
          slotId: card.slot.id,
          variantId: item.variantId,
          name: item.name,
          specLabel: item.specLabel,
          pendingQty: kind === 'pending' ? item.quantity : 0,
          preparingQty: kind === 'preparing' ? item.quantity : 0,
        })
      }
    }
  }
  pending.forEach((c) => addCard(c, 'pending'))
  preparing.forEach((c) => addCard(c, 'preparing'))
  return Array.from(map.values())
}

function generatePickupCode(seed: number): string {
  return String(100000 + ((seed * 7919 + 41231) % 900000))
}

export function createContractMockAdapter(options?: ContractMockOptions): {
  adapter: AxiosAdapter
  reset: () => void
  invalidateSessionForAccount: (accountId: string) => void
  getSessionRevision: (accountId: string) => number
} {
  const enforceAuth = options?.enforceAuth ?? true
  const getNowMs = () => (options?.nowProvider ? options.nowProvider() : Date.now())
  let state = createInitialState(getNowMs())

  function isSlotStarted(slot: Slot): boolean {
    if (!options?.nowProvider) {
      // 默认演示模式下以样例日 11:40 为基准，保证 2026-12-07 12:00+ 样例时段可预约
      const demoBaseIso = `${SERVICE_DATE}T11:40:00+08:00`
      return slot.serviceDate === SERVICE_DATE ? slot.startAt <= demoBaseIso : false
    }
    const nowIso = formatShanghaiEventIso(getNowMs())
    return slot.startAt <= nowIso
  }

  function findVariantForMenu(menu: MenuItem): Variant | undefined {
    const dish = state.dishes.find((d) => d.id === menu.dishId && d.stallId === menu.stallId)
    return dish?.variants.find((v) => v.id === menu.variantId)
  }

  function canScheduleOnSlot(
    slot: Slot,
    matched: Array<{ menu: MenuItem; variant: Variant; qty: number }>,
  ): boolean {
    if (slot.id === '33') return false
    const slotStartMin = parseMinutesOfDay(slot.startAt)
    const minutesByStation = new Map<string, number>()
    for (const { variant, qty } of matched) {
      const station = state.stations.find(
        (st) => st.id === variant.stationId && st.stallId === slot.stallId,
      )
      if (!station || !station.enabled) return false
      const batchCount = Math.ceil(qty / Math.max(1, variant.maxBatchQty))
      const neededMinutes = batchCount * Math.max(1, variant.batchMinutes)
      minutesByStation.set(
        station.id,
        (minutesByStation.get(station.id) ?? 0) + neededMinutes,
      )
    }

    for (const [stationId, neededMinutes] of minutesByStation.entries()) {
      const stationShifts = state.shifts.filter(
        (sh) => sh.stationId === stationId && sh.serviceDate === slot.serviceDate,
      )
      if (stationShifts.length === 0) return false
      let availableMinutes = 0
      for (const sh of stationShifts) {
        const shStart = parseMinutesOfDay(sh.startAt)
        const shEnd = Math.min(parseMinutesOfDay(sh.endAt), slotStartMin)
        if (shEnd > shStart) {
          availableMinutes += shEnd - shStart
        }
      }
      if (availableMinutes < neededMinutes) return false
    }
    return true
  }

  function checkCartAgainstMenu(
    stallId: string,
    serviceDate: string,
    reqItems: ConfirmedItem[],
  ):
    | { ok: true; matched: Array<{ menu: MenuItem; variant: Variant; qty: number }>; totalFen: number }
    | { ok: false; status: number; msg: string; data: ApiErrorData } {
    const resolved: Array<{ req: ConfirmedItem; menu: MenuItem; variant: Variant | undefined }> = []
    for (const req of reqItems) {
      const menu = state.menuItems.find((m) => m.id === req.menuItemId)
      if (!menu) {
        return {
          ok: false,
          status: 404,
          msg: `菜单项 ${req.menuItemId} 不存在`,
          data: { reason: 'NOT_FOUND' },
        }
      }
      if (menu.stallId !== stallId) {
        return {
          ok: false,
          status: 400,
          msg: '菜单项不属于指定档口，跨档口请分别试算与下单',
          data: { reason: 'INVALID_INPUT' },
        }
      }
      if (menu.serviceDate !== serviceDate) {
        return {
          ok: false,
          status: 400,
          msg: '菜单项供餐日与请求日期不一致，禁止跨日混单',
          data: { reason: 'INVALID_INPUT' },
        }
      }
      resolved.push({ req, menu, variant: findVariantForMenu(menu) })
    }

    // 严格按契约优先级校验全车，同类按数值 menuItemId 升序取首项：
    // 1. MENU_UNAVAILABLE（停售或规格停用） -> 2. PRICE_CHANGED -> 3. MENU_SHORTAGE
    const sorted = [...resolved].sort((a, b) => compareNumericId(a.req.menuItemId, b.req.menuItemId))

    for (const entry of sorted) {
      if (!entry.menu.onSale || !entry.variant || !entry.variant.enabled) {
        return {
          ok: false,
          status: 409,
          msg: `餐品「${entry.menu.name}（${entry.menu.specLabel}）」已停售或规格已停用`,
          data: { reason: 'MENU_UNAVAILABLE', menuItemId: entry.menu.id },
        }
      }
    }

    for (const entry of sorted) {
      if (entry.req.expectedUnitPriceFen !== entry.menu.unitPriceFen) {
        return {
          ok: false,
          status: 409,
          msg: `餐品「${entry.menu.name}」价格已变更为 ${entry.menu.unitPriceFen} 分，请重新确认`,
          data: {
            reason: 'PRICE_CHANGED',
            menuItemId: entry.menu.id,
            expectedUnitPriceFen: entry.req.expectedUnitPriceFen,
            currentUnitPriceFen: entry.menu.unitPriceFen,
          },
        }
      }
    }

    for (const entry of sorted) {
      if (entry.menu.availableQty < entry.req.quantity) {
        return {
          ok: false,
          status: 409,
          msg: `餐品「${entry.menu.name}」剩余份数不足（当前仅余 ${entry.menu.availableQty} 份）`,
          data: {
            reason: 'MENU_SHORTAGE',
            menuItemId: entry.menu.id,
            availableQty: entry.menu.availableQty,
          },
        }
      }
    }

    let totalFen = 0
    const matched: Array<{ menu: MenuItem; variant: Variant; qty: number }> = []
    for (const entry of resolved) {
      const lineFen = entry.menu.unitPriceFen * entry.req.quantity
      if (!Number.isSafeInteger(lineFen) || !Number.isSafeInteger(totalFen + lineFen) || totalFen + lineFen > MAX_SAFE_FEN) {
        return {
          ok: false,
          status: 400,
          msg: '订单金额超出安全整数范围',
          data: { reason: 'INVALID_INPUT' },
        }
      }
      totalFen += lineFen
      matched.push({ menu: entry.menu, variant: entry.variant!, qty: entry.req.quantity })
    }
    return { ok: true, matched, totalFen }
  }

  function computeAlternativeSlotIds(
    stallId: string,
    serviceDate: string,
    excludeSlotId: string,
    totalQty: number,
    matched: Array<{ menu: MenuItem; variant: Variant; qty: number }>,
  ): string[] {
    return state.slots
      .filter(
        (s) =>
          s.stallId === stallId &&
          s.serviceDate === serviceDate &&
          s.id !== excludeSlotId &&
          s.enabled &&
          !isSlotStarted(s) &&
          s.id !== '34' &&
          s.remaining >= totalQty &&
          canScheduleOnSlot(s, matched),
      )
      .sort((a, b) => a.startAt.localeCompare(b.startAt) || compareNumericId(a.id, b.id))
      .map((s) => s.id)
  }

  /**
   * 模拟后端每次请求实时核对数据库中的账号启用态、角色、授权档口与 session_revision（独立于 version）。
   */
  function resolveLiveAccount(): AdminAccount | null {
    if (!state.currentAccountId) return null
    const live = state.accounts.find((a) => a.id === state.currentAccountId)
    const liveRevision = live ? (state.sessionRevisions[live.id] ?? 0) : null
    if (!live || !live.enabled || state.currentSessionRevision !== liveRevision) {
      state.currentAccountId = null
      state.currentSessionRevision = null
      state.currentToken = null
      return null
    }
    return live
  }

  function guardRoles(
    config: InternalAxiosRequestConfig,
    allowedRoles: Role[],
  ): { ok: true; account: Account | null } | { ok: false; rejection: Promise<never> } {
    if (!enforceAuth) {
      return { ok: true, account: resolveLiveAccount() }
    }
    const account = resolveLiveAccount()
    if (!account) {
      return {
        ok: false,
        rejection: buildErrorRejection(config, 401, '未登录或会话已失效，请先登录', {
          reason: 'LOGIN_REQUIRED',
        }),
      }
    }
    if (!allowedRoles.includes(account.role)) {
      return {
        ok: false,
        rejection: buildErrorRejection(config, 403, '当前角色无权访问该接口', {
          reason: 'SCOPE_DENIED',
        }),
      }
    }
    return { ok: true, account }
  }

  function guardStallAccess(
    config: InternalAxiosRequestConfig,
    stallId: string,
  ): { ok: true; account: Account | null } | { ok: false; rejection: Promise<never> } {
    const roleCheck = guardRoles(config, ['STAFF', 'ADMIN'])
    if (!roleCheck.ok) return roleCheck
    if (
      enforceAuth &&
      roleCheck.account?.role === 'STAFF' &&
      !roleCheck.account.stallIds.includes(stallId)
    ) {
      return {
        ok: false,
        rejection: buildErrorRejection(config, 403, `当前工作人员无权操作档口 #${stallId}`, {
          reason: 'SCOPE_DENIED',
        }),
      }
    }
    return roleCheck
  }

  /**
   * 复用的账号档口授权校验（POST /admin/accounts 与 PUT /admin/accounts/{id} 共用），
   * 严格对齐后端 AccountDTO + AccountService.checkedStalls() / replaceStalls()：
   * - stallIds 必须显式存在且为严格字符串数组
   * - STUDENT / ADMIN 角色的 stallIds 必须为空数组
   * - STAFF 角色不允许重复档口 ID，且每个档口 ID 均须存在于当前 Mock 档口列表 state.stalls
   */
  function validateAccountStallIds(
    body: { stallIds?: unknown },
    role: Role,
  ): { ok: true; stallIds: string[] } | { ok: false; message: string } {
    if (!Object.prototype.hasOwnProperty.call(body, 'stallIds') || !isStringArray(body.stallIds)) {
      return { ok: false, message: 'stallIds 为必填字符串数组，元素必须均为字符串' }
    }
    const stallIds = body.stallIds
    if ((role === 'STUDENT' || role === 'ADMIN') && stallIds.length > 0) {
      return { ok: false, message: '学生或平台管理员账号 stallIds 须为空数组' }
    }
    if (role === 'STAFF') {
      const seen = new Set<string>()
      const existingStallIds = new Set(state.stalls.map((s) => s.id))
      for (const sid of stallIds) {
        if (seen.has(sid)) {
          return { ok: false, message: '授权档口不能重复' }
        }
        if (!existingStallIds.has(sid)) {
          return { ok: false, message: `授权档口不存在：${sid}` }
        }
        seen.add(sid)
      }
    }
    return { ok: true, stallIds: [...stallIds] }
  }

  const adapter: AxiosAdapter = async (config) => {
    const method = (config.method || 'GET').toUpperCase()
    const path = normalizePath(config.url, config.baseURL)
    const params = extractQueryParams(config)

    // 非 GET/HEAD 请求强制校验 X-CSRF-Token（对齐 openapi-v0.2.0.json）
    if (method !== 'GET' && method !== 'HEAD') {
      const csrfHeader = readHeader(config, 'X-CSRF-Token')
      if (!csrfHeader || (state.currentToken && csrfHeader !== state.currentToken)) {
        return buildErrorRejection(config, 403, '缺少或无效的 X-CSRF-Token', {
          reason: 'SCOPE_DENIED',
        })
      }
    }

    // 1. 身份与 CSRF
    if (method === 'GET' && path === '/auth/csrf') {
      state.currentToken = `mock-csrf-token-${state.csrfSeq++}`
      return buildSuccessResponse(config, { token: state.currentToken })
    }

    if (method === 'POST' && path === '/auth/login') {
      const body = parseJsonBody<{ loginName?: string; password?: string }>(config.data)
      const loginName = typeof body.loginName === 'string' ? body.loginName : ''
      const password = typeof body.password === 'string' ? body.password : ''
      if (!loginName.trim() || !password) {
        return buildErrorRejection(config, 400, '请输入账号和密码', {
          reason: 'INVALID_INPUT',
        })
      }
      const matched = state.accounts.find((a) => a.loginName === loginName)
      if (!matched) {
        return buildErrorRejection(config, 401, '账号或密码错误', {
          reason: 'LOGIN_REQUIRED',
        })
      }
      if (!matched.enabled) {
        return buildErrorRejection(config, 401, '该账号已被禁用，请联系管理员', {
          reason: 'LOGIN_REQUIRED',
        })
      }
      const expectedPwd = state.passwords[matched.loginName]
      if (password !== expectedPwd && !(expectedPwd === '123456' && password === 'demo-pass')) {
        return buildErrorRejection(config, 401, '账号或密码错误', {
          reason: 'LOGIN_REQUIRED',
        })
      }
      state.currentAccountId = matched.id
      state.currentSessionRevision = state.sessionRevisions[matched.id] ?? 0
      return buildSuccessResponse(config, toAuthAccount(matched))
    }

    if (method === 'GET' && path === '/auth/me') {
      const live = resolveLiveAccount()
      if (!live) {
        return buildErrorRejection(config, 401, '未登录或会话已失效', { reason: 'LOGIN_REQUIRED' })
      }
      return buildSuccessResponse(config, toAuthAccount(live))
    }

    if (method === 'POST' && path === '/auth/logout') {
      const auth = guardRoles(config, ['STUDENT', 'STAFF', 'ADMIN'])
      if (!auth.ok) return auth.rejection
      state.currentAccountId = null
      state.currentSessionRevision = null
      state.currentToken = null
      return buildSuccessResponse(config, { loggedOut: true })
    }

    // 2. 公开浏览（匿名可访问）
    if (method === 'GET' && path === '/canteens') {
      return buildSuccessResponse(
        config,
        state.canteens.filter((c) => c.enabled),
      )
    }

    const stallsMatch = path.match(/^\/canteens\/([^/]+)\/stalls$/)
    if (method === 'GET' && stallsMatch) {
      const canteenId = stallsMatch[1]
      return buildSuccessResponse(
        config,
        state.stalls.filter((s) => s.canteenId === canteenId && s.enabled),
      )
    }

    const menuMatch = path.match(/^\/stalls\/([^/]+)\/menu$/)
    if (method === 'GET' && menuMatch) {
      const stallId = menuMatch[1]
      const serviceDate = params.serviceDate
      if (!isIsoDate(serviceDate)) {
        return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
          reason: 'INVALID_INPUT',
        })
      }
      const category = params.category ? String(params.category) : ''
      const keyword = params.keyword ? String(params.keyword).trim().toLowerCase() : ''
      const list = state.menuItems.filter((m) => {
        if (m.stallId !== stallId || m.serviceDate !== serviceDate) return false
        if (category && category !== '全部' && m.category !== category) return false
        if (
          keyword &&
          !m.name.toLowerCase().includes(keyword) &&
          !m.description.toLowerCase().includes(keyword) &&
          !m.specLabel.toLowerCase().includes(keyword)
        ) {
          return false
        }
        return true
      })
      return buildSuccessResponse(config, list)
    }

    const menuItemMatch = path.match(/^\/menu-items\/([^/]+)$/)
    if (method === 'GET' && menuItemMatch) {
      const item = state.menuItems.find((m) => m.id === menuItemMatch[1])
      if (!item) {
        return buildErrorRejection(config, 404, '菜单项不存在', { reason: 'NOT_FOUND' })
      }
      return buildSuccessResponse(config, item)
    }

    // 3. 学生预约试算、下单、列表、详情与取消（严格对齐 M2 Release Contract 0.4.0-m2）
    if (method === 'POST' && path === '/student/slot-offers') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const rawBody = parseJsonBody<unknown>(config.data)
      if (!hasOnlyAllowedKeys(rawBody, ['stallId', 'serviceDate', 'items'])) {
        return buildErrorRejection(config, 400, '试算请求体包含未知字段或格式无效', {
          reason: 'INVALID_INPUT',
        })
      }
      const body = rawBody as Partial<Cart>
      if (!isPositiveBigIntId(body.stallId) || !isIsoDate(body.serviceDate)) {
        return buildErrorRejection(config, 400, 'stallId 或 serviceDate 格式无效', {
          reason: 'INVALID_INPUT',
        })
      }
      const itemsCheck = validateConfirmedItems(body.items)
      if (!itemsCheck.ok) {
        return buildErrorRejection(config, 400, itemsCheck.message, { reason: 'INVALID_INPUT' })
      }

      const stall = state.stalls.find((s) => s.id === body.stallId && s.enabled)
      const canteen = stall ? state.canteens.find((c) => c.id === stall.canteenId && c.enabled) : null
      if (!stall || !canteen) {
        return buildErrorRejection(config, 404, '指定食堂或档口不存在或已停用', {
          reason: 'NOT_FOUND',
        })
      }

      const cartCheck = checkCartAgainstMenu(body.stallId, body.serviceDate, itemsCheck.items)
      if (!cartCheck.ok) {
        return buildErrorRejection(config, cartCheck.status, cartCheck.msg, cartCheck.data)
      }

      // 仅返回同档口同日已启用且尚未到起点的时段，按起点、数值 ID 升序
      const visibleSlots = state.slots
        .filter(
          (s) =>
            s.stallId === body.stallId &&
            s.serviceDate === body.serviceDate &&
            s.enabled &&
            !isSlotStarted(s),
        )
        .sort((a, b) => a.startAt.localeCompare(b.startAt) || compareNumericId(a.id, b.id))

      const offers: SlotOffer[] = visibleSlots.map((slot) => {
        if (slot.id === '34' || slot.remaining < itemsCheck.totalQty) {
          return { slot, canBook: false, reasonCode: 'SLOT_FULL' }
        }
        if (!canScheduleOnSlot(slot, cartCheck.matched)) {
          return { slot, canBook: false, reasonCode: 'NO_PLAN' }
        }
        return { slot, canBook: true }
      })
      return buildSuccessResponse(config, offers)
    }

    if (method === 'POST' && path === '/student/orders') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const actorId = auth.account?.id ?? '1001'

      const idempKey = readHeader(config, 'Idempotency-Key')
      if (!isValidIdempotencyKey(idempKey)) {
        return buildErrorRejection(config, 400, '缺少或无效的 Idempotency-Key 请求头', {
          reason: 'INVALID_INPUT',
        })
      }

      const rawBody = parseJsonBody<unknown>(config.data)
      if (
        !hasOnlyAllowedKeys(rawBody, [
          'stallId',
          'slotId',
          'expectedSlotStartAt',
          'expectedSlotEndAt',
          'items',
        ])
      ) {
        return buildErrorRejection(config, 400, '建单请求体包含未知字段或格式无效', {
          reason: 'INVALID_INPUT',
        })
      }
      const body = rawBody as Partial<CreateOrder>
      if (
        !isPositiveBigIntId(body.stallId) ||
        !isPositiveBigIntId(body.slotId) ||
        typeof body.expectedSlotStartAt !== 'string' ||
        typeof body.expectedSlotEndAt !== 'string' ||
        !isValidWholeMinuteRange(
          body.expectedSlotStartAt.slice(0, 10),
          body.expectedSlotStartAt,
          body.expectedSlotEndAt,
        )
      ) {
        return buildErrorRejection(
          config,
          400,
          'stallId、slotId 与上海同日整分钟 expectedSlotStartAt/EndAt 均为必填且须合法',
          { reason: 'INVALID_INPUT' },
        )
      }
      const itemsCheck = validateConfirmedItems(body.items)
      if (!itemsCheck.ok) {
        return buildErrorRejection(config, 400, itemsCheck.message, { reason: 'INVALID_INPUT' })
      }

      // 规范摘要：明细按数值 menuItemId 升序，与 JSON 行顺序无关
      const canonicalItems = [...itemsCheck.items]
        .sort((a, b) => compareNumericId(a.menuItemId, b.menuItemId))
        .map((it) => [it.menuItemId, it.quantity, it.expectedUnitPriceFen])
      const fingerprint = JSON.stringify([
        'createOrder',
        body.stallId,
        body.slotId,
        body.expectedSlotStartAt,
        body.expectedSlotEndAt,
        canonicalItems,
      ])
      const scopedKey = `${actorId}:createOrder:${idempKey}`
      const cached = state.idempotencyMap.get(scopedKey)
      if (cached) {
        if (cached.fingerprint === fingerprint) {
          return buildSuccessResponse(config, cached.result as Order)
        }
        return buildErrorRejection(config, 409, '相同幂等键提交了不同请求内容', {
          reason: 'KEY_REUSED',
        })
      }

      const stall = state.stalls.find((s) => s.id === body.stallId && s.enabled)
      const canteen = stall ? state.canteens.find((c) => c.id === stall.canteenId && c.enabled) : null
      if (!stall || !canteen) {
        return buildErrorRejection(config, 404, '指定食堂或档口不存在或已停用', {
          reason: 'NOT_FOUND',
        })
      }
      const slot = state.slots.find((s) => s.id === body.slotId && s.stallId === body.stallId)
      if (!slot) {
        return buildErrorRejection(config, 404, '所选取餐时段不存在或不属于指定档口', {
          reason: 'NOT_FOUND',
        })
      }

      // 先校验跨档、跨日、金额越界（400）及不存在（404），以及全车菜单冲突
      const cartCheck = checkCartAgainstMenu(body.stallId, slot.serviceDate, itemsCheck.items)
      if (!cartCheck.ok && (cartCheck.status === 400 || cartCheck.status === 404)) {
        return buildErrorRejection(config, cartCheck.status, cartCheck.msg, cartCheck.data)
      }

      // 校验预期时段起止是否变更（SLOT_CHANGED）
      if (
        slot.startAt !== body.expectedSlotStartAt ||
        slot.endAt !== body.expectedSlotEndAt
      ) {
        const alternatives = cartCheck.ok
          ? computeAlternativeSlotIds(
              body.stallId,
              slot.serviceDate,
              slot.id,
              itemsCheck.totalQty,
              cartCheck.matched,
            )
          : []
        return buildErrorRejection(config, 409, '所选取餐时段起止时间已变更，请重新选择', {
          reason: 'SLOT_CHANGED',
          alternativeSlotIds: alternatives,
        })
      }

      if (!cartCheck.ok) {
        return buildErrorRejection(config, cartCheck.status, cartCheck.msg, cartCheck.data)
      }

      const alternatives = computeAlternativeSlotIds(
        body.stallId,
        slot.serviceDate,
        slot.id,
        itemsCheck.totalQty,
        cartCheck.matched,
      )

      if (!slot.enabled || isSlotStarted(slot)) {
        return buildErrorRejection(config, 409, '该取餐时段已停用或已到取餐起点', {
          reason: 'SLOT_UNAVAILABLE',
          alternativeSlotIds: alternatives,
        })
      }
      if (slot.id === '34' || slot.remaining < itemsCheck.totalQty) {
        return buildErrorRejection(config, 409, '当前取餐时段剩余份数不足', {
          reason: 'SLOT_FULL',
          alternativeSlotIds: alternatives,
        })
      }
      if (!canScheduleOnSlot(slot, cartCheck.matched)) {
        return buildErrorRejection(config, 409, '当前时段工位排程已满，无法按时备齐整单', {
          reason: 'NO_PLAN',
          alternativeSlotIds: alternatives,
        })
      }

      // 所有校验通过后原子预留配额并递增版本
      const orderItems: OrderItem[] = []
      for (const { menu, qty } of cartCheck.matched) {
        menu.occupied += qty
        menu.availableQty = Math.max(0, menu.quota - menu.occupied)
        menu.version += 1
        orderItems.push({
          id: String(++state.orderItemIdSeq),
          menuItemId: menu.id,
          variantId: menu.variantId,
          name: menu.name,
          specLabel: menu.specLabel,
          unitPriceFen: menu.unitPriceFen,
          quantity: qty,
          lineAmountFen: menu.unitPriceFen * qty,
        })
      }
      slot.occupied += itemsCheck.totalQty
      slot.remaining = Math.max(0, slot.quota - slot.occupied)
      slot.version += 1

      const nowMs = getNowMs()
      const newOrderId = String(++state.orderIdSeq)
      const created: Order = {
        id: newOrderId,
        orderNo: `CO${slot.serviceDate.replace(/-/g, '')}${newOrderId.slice(-4)}`,
        stallId: stall.id,
        stallName: stall.name,
        pickupLocation: stall.pickupLocation,
        slot: clone(slot),
        items: orderItems,
        totalFen: cartCheck.totalFen,
        state: 'PENDING_PAYMENT',
        version: 0,
        createdAt: formatShanghaiEventIso(nowMs),
        holdUntil: formatShanghaiEventIso(nowMs + 300_000),
      }

      state.studentOrders.push({ studentId: actorId, order: created })
      state.idempotencyMap.set(scopedKey, { fingerprint, result: clone(created) })
      return buildSuccessResponse(config, created)
    }

    if (method === 'GET' && path === '/student/orders') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const actorId = auth.account?.id ?? '1001'
      const paging = parsePagination(params)
      if (!paging.ok) {
        return buildErrorRejection(config, 400, paging.message, { reason: 'INVALID_INPUT' })
      }
      const stateFilter = params.state ? String(params.state) : ''
      if (stateFilter && !M2_ORDER_STATES.has(stateFilter as M2OrderState)) {
        return buildErrorRejection(config, 400, '无效的订单状态筛选参数 state', {
          reason: 'INVALID_INPUT',
        })
      }
      const ownOrders = state.studentOrders
        .filter((entry) => entry.studentId === actorId)
        .map((entry) => entry.order)
        .filter((o) => !stateFilter || o.state === stateFilter)
        .sort(
          (a, b) =>
            b.createdAt.localeCompare(a.createdAt) || compareNumericId(b.id, a.id),
        )
      return buildSuccessResponse(config, slicePage(ownOrders, paging.page, paging.pageSize))
    }

    const myOrderMatch = path.match(/^\/student\/orders\/([^/]+)$/)
    if (method === 'GET' && myOrderMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const actorId = auth.account?.id ?? '1001'
      const orderId = myOrderMatch[1]
      if (!isPositiveBigIntId(orderId)) {
        return buildErrorRejection(config, 400, '订单 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const owned = state.studentOrders.find(
        (entry) => entry.studentId === actorId && entry.order.id === orderId,
      )
      if (!owned) {
        return buildErrorRejection(config, 404, '订单不存在', { reason: 'NOT_FOUND' })
      }
      return buildSuccessResponse(config, owned.order)
    }

    const cancelMatch = path.match(/^\/student\/orders\/([^/]+)\/cancel$/)
    if (method === 'POST' && cancelMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const actorId = auth.account?.id ?? '1001'
      const orderId = cancelMatch[1]
      if (!isPositiveBigIntId(orderId)) {
        return buildErrorRejection(config, 400, '订单 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const idempKey = readHeader(config, 'Idempotency-Key')
      if (!isValidIdempotencyKey(idempKey)) {
        return buildErrorRejection(config, 400, '缺少或无效的 Idempotency-Key 请求头', {
          reason: 'INVALID_INPUT',
        })
      }
      const rawBody = parseJsonBody<unknown>(config.data)
      if (!hasOnlyAllowedKeys(rawBody, ['version']) || !isNonNegativeInt(rawBody.version)) {
        return buildErrorRejection(config, 400, '取消订单必须提供合法的非负整数 version', {
          reason: 'INVALID_INPUT',
        })
      }
      const reqVersion = rawBody.version as number

      const owned = state.studentOrders.find(
        (entry) => entry.studentId === actorId && entry.order.id === orderId,
      )
      if (!owned) {
        return buildErrorRejection(config, 404, '订单不存在', { reason: 'NOT_FOUND' })
      }

      // 幂等重放先于版本检查（对齐 openapi-m2-release.json cancelMyOrder）
      const fingerprint = JSON.stringify(['cancelMyOrder', orderId, reqVersion])
      const scopedKey = `${actorId}:cancelMyOrder:${idempKey}`
      const cached = state.idempotencyMap.get(scopedKey)
      if (cached) {
        if (cached.fingerprint === fingerprint) {
          return buildSuccessResponse(config, cached.result as Order)
        }
        return buildErrorRejection(config, 409, '相同幂等键提交了不同请求内容', {
          reason: 'KEY_REUSED',
        })
      }

      const order = owned.order
      // 新键先比对订单版本，再查状态与预留截止
      if (reqVersion !== order.version) {
        return buildErrorRejection(config, 409, '订单版本已更新，请刷新并重新确认', {
          reason: 'VERSION_CONFLICT',
        })
      }
      if (order.state !== 'PENDING_PAYMENT' && order.state !== 'PENDING_PREP') {
        return buildErrorRejection(config, 409, '订单已开始制作或已取消，不可自助取消', {
          reason: 'STATE_CHANGED',
        })
      }
      const nowMs = getNowMs()
      if (order.state === 'PENDING_PAYMENT' && nowMs >= Date.parse(order.holdUntil)) {
        // 预留已到期：不得按主动取消重记
        return buildErrorRejection(config, 409, '订单预留已到期，请刷新查看最终状态', {
          reason: 'STATE_CHANGED',
        })
      }

      // 回补菜单与时段余量并推进版本
      const totalQty = order.items.reduce((sum, it) => sum + it.quantity, 0)
      for (const item of order.items) {
        const menu = state.menuItems.find((m) => m.id === item.menuItemId)
        if (menu) {
          menu.occupied = Math.max(0, menu.occupied - item.quantity)
          menu.availableQty = Math.max(0, menu.quota - menu.occupied)
          menu.version += 1
        }
      }
      const slot = state.slots.find((s) => s.id === order.slot.id)
      if (slot) {
        slot.occupied = Math.max(0, slot.occupied - totalQty)
        slot.remaining = Math.max(0, slot.quota - slot.occupied)
        slot.version += 1
        order.slot = clone(slot)
      }

      order.state = 'CANCELLED'
      order.cancelledAt = formatShanghaiEventIso(nowMs)
      order.cancelReason = 'USER'
      delete order.startedAt
      order.version += 1

      // 若在 M3/M4 演示流中也存在镜像订单，同步置为 CANCELLED
      const demoMirror = state.orders.find((d) => d.id === order.id)
      if (demoMirror) {
        demoMirror.state = 'CANCELLED'
        demoMirror.version = order.version
      }

      state.idempotencyMap.set(scopedKey, { fingerprint, result: clone(order) })
      return buildSuccessResponse(config, order)
    }

    // M3 演示接口：支付发起（仅供历史演示/未来联调测试使用，M2 页面禁止调用）
    const payCreateMatch = path.match(/^\/student\/orders\/([^/]+)\/payments$/)
    if (method === 'POST' && payCreateMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const actorId = auth.account?.id ?? '1001'
      const owned = state.studentOrders.find(
        (entry) => entry.studentId === actorId && entry.order.id === payCreateMatch[1],
      )
      const order = owned?.order
      const body = parseJsonBody<{ channel?: PaymentChannel }>(config.data)
      if (!order) {
        return buildErrorRejection(config, 404, '订单不存在', { reason: 'NOT_FOUND' })
      }
      if (order.state !== 'PENDING_PAYMENT') {
        return buildErrorRejection(config, 409, '订单状态已变化，无需重复支付', {
          reason: 'STATE_CHANGED',
          currentState: order.state,
        })
      }
      const channel: PaymentChannel = body.channel === 'ALIPAY' ? 'ALIPAY' : 'WECHAT'
      const attempt: PaymentAttempt = {
        id: `pay-${++state.idSeq}`,
        orderId: order.id,
        channel,
        amountFen: order.totalFen,
        state: 'SUCCEEDED',
      }
      order.state = 'PENDING_PREP'
      order.version += 1

      const demoOrder: DemoOrder = {
        id: order.id,
        orderNo: order.orderNo,
        stallId: order.stallId,
        stallName: order.stallName,
        pickupLocation: order.pickupLocation,
        slot: clone(order.slot),
        items: clone(order.items),
        totalFen: order.totalFen,
        state: 'PENDING_PREP',
        delayed: false,
        pickupOverdue: false,
        version: order.version,
        createdAt: order.createdAt,
        payments: [attempt],
        refunds: [],
      }
      state.orders.unshift(demoOrder)

      const station = state.stations.find((s) => s.stallId === order.stallId) ?? state.stations[0]
      for (const item of order.items) {
        const menu = state.menuItems.find((m) => m.id === item.menuItemId)
        state.batches.push({
          id: String(510 + ++state.idSeq),
          stationId: station.id,
          stationName: station.name,
          slotId: order.slot.id,
          dishId: menu?.dishId ?? '41',
          dishName: item.name,
          variantId: item.variantId,
          specLabel: item.specLabel,
          planStart: `${SERVICE_DATE}T11:56:00+08:00`,
          planEnd: order.slot.startAt,
          delayed: false,
          paidQty: item.quantity,
          heldQty: 0,
          state: 'PLANNED',
          paidOrderIds: [order.id],
          version: 1,
        })
      }

      const launch: PaymentLaunch =
        channel === 'WECHAT'
          ? {
              attempt,
              mode: 'REDIRECT',
              redirectUrl: `https://wx.tenpay.com/mock-h5?orderNo=${order.orderNo}`,
            }
          : {
              attempt,
              mode: 'FORM_HTML',
              formHtml: `<form name="alipay_mock" action="https://openapi.alipay.com/mock"><input type="hidden" name="out_trade_no" value="${order.orderNo}" /></form>`,
            }
      return buildSuccessResponse(config, launch)
    }

    const payGetMatch = path.match(/^\/student\/orders\/([^/]+)\/payments\/([^/]+)$/)
    if (method === 'GET' && payGetMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const order = state.orders.find((o) => o.id === payGetMatch[1])
      const pay = order?.payments.find((p) => p.id === payGetMatch[2])
      if (!pay) {
        return buildErrorRejection(config, 404, '支付记录不存在', { reason: 'NOT_FOUND' })
      }
      return buildSuccessResponse(config, pay)
    }

    // 4. 后厨看板、批次开工、完成备餐与手输短码核销
    const boardMatch = path.match(/^\/staff\/stalls\/([^/]+)\/board$/)
    if (method === 'GET' && boardMatch) {
      const stallId = boardMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const serviceDate = params.serviceDate
      if (!isIsoDate(serviceDate)) {
        return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
          reason: 'INVALID_INPUT',
        })
      }
      const slotFilter = params.slotId ? String(params.slotId) : ''
      const stallStationIds = new Set(
        state.stations.filter((s) => s.stallId === stallId).map((s) => s.id),
      )
      const slotDateById = new Map(state.slots.map((s) => [s.id, s.serviceDate]))
      const stallBatches = state.batches.filter((b) => {
        if (!stallStationIds.has(b.stationId)) return false
        const batchDate = slotDateById.get(b.slotId) ?? b.planStart.slice(0, 10)
        if (batchDate !== serviceDate) return false
        if (slotFilter && b.slotId !== slotFilter) return false
        return true
      })
      const stallOrders = state.orders.filter(
        (o) =>
          o.stallId === stallId &&
          o.slot.serviceDate === serviceDate &&
          (!slotFilter || o.slot.id === slotFilter),
      )

      const pending = stallOrders
        .filter((o) => o.state === 'PENDING_PREP')
        .map((o) => toKitchenCard(o, stallBatches))
      const preparing = stallOrders
        .filter((o) => o.state === 'PREPARING')
        .map((o) => toKitchenCard(o, stallBatches))
      const ready = stallOrders
        .filter((o) => o.state === 'READY')
        .map((o) => toKitchenCard(o, stallBatches))

      const board: Board = {
        stallId,
        serverTime: `${SERVICE_DATE}T11:56:20+08:00`,
        pending,
        preparing,
        ready,
        counts: {
          pending: pending.length,
          preparing: preparing.length,
          ready: ready.length,
        },
        dishSummary: computeDishSummary(pending, preparing),
        batches: stallBatches,
      }
      return buildSuccessResponse(config, board)
    }

    const startBatchMatch = path.match(/^\/staff\/stalls\/([^/]+)\/batches\/([^/]+)\/start$/)
    if (method === 'POST' && startBatchMatch) {
      const auth = guardStallAccess(config, startBatchMatch[1])
      if (!auth.ok) return auth.rejection
      const batchId = startBatchMatch[2]
      const body = parseJsonBody<{ version?: number }>(config.data)
      const batch = state.batches.find((b) => b.id === batchId)
      if (!batch) {
        return buildErrorRejection(config, 404, '批次不存在', { reason: 'NOT_FOUND' })
      }
      if (batch.heldQty > 0) {
        return buildErrorRejection(config, 409, '该批次仍包含待支付预留，禁止提前开工', {
          reason: 'BATCH_HAS_HELD',
          currentState: batch.state,
        })
      }
      if (typeof body.version === 'number' && body.version !== batch.version) {
        return buildErrorRejection(config, 409, '批次版本已变化，请刷新看板', {
          reason: 'VERSION_CONFLICT',
          currentState: batch.state,
        })
      }
      const startedAt = `${SERVICE_DATE}T11:56:25+08:00`
      batch.state = 'STARTED'
      batch.startedAt = startedAt
      batch.version += 1

      // 联动将所涉待备餐订单推入 PREPARING
      for (const orderId of batch.paidOrderIds) {
        const ord = state.orders.find((o) => o.id === orderId)
        if (ord && ord.state === 'PENDING_PREP') {
          ord.state = 'PREPARING'
          ord.startedAt = startedAt
          ord.version += 1
        }
      }
      return buildSuccessResponse(config, batch)
    }

    const markReadyMatch = path.match(/^\/staff\/stalls\/([^/]+)\/orders\/([^/]+)\/ready$/)
    if (method === 'POST' && markReadyMatch) {
      const stallId = markReadyMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const orderId = markReadyMatch[2]
      const body = parseJsonBody<{ version?: number }>(config.data)
      const order = state.orders.find((o) => o.id === orderId && o.stallId === stallId)
      if (!order) {
        return buildErrorRejection(config, 404, '订单不存在或不属于当前档口', { reason: 'NOT_FOUND' })
      }
      if (order.state !== 'PREPARING') {
        return buildErrorRejection(config, 409, '订单当前不在备餐中状态', {
          reason: 'STATE_CHANGED',
          currentState: order.state,
        })
      }
      if (typeof body.version === 'number' && body.version !== order.version) {
        return buildErrorRejection(config, 409, '订单版本已变化，请刷新看板', {
          reason: 'VERSION_CONFLICT',
          currentState: order.state,
        })
      }

      // 校验是否仍有未开工的关联批次（如 batch 502 含未付款预留）
      const unstarted = state.batches.find(
        (b) => b.paidOrderIds.includes(order.id) && b.state === 'PLANNED',
      )
      if (unstarted && unstarted.heldQty > 0) {
        return buildErrorRejection(
          config,
          409,
          `关联批次 #${unstarted.id}（${unstarted.stationName}）尚未开工，不可标为待取餐`,
          { reason: 'STATE_CHANGED', currentState: order.state },
        )
      }

      const readyAt = `${SERVICE_DATE}T11:57:40+08:00`
      order.state = 'READY'
      order.readyAt = readyAt
      order.pickupCode = order.pickupCode || generatePickupCode(++state.idSeq)
      order.version += 1

      // 当批次关联的全部有效已付款订单均进入 READY/PICKED_UP 时自动置为 CLOSED
      for (const batch of state.batches) {
        if (batch.state === 'STARTED' && batch.paidOrderIds.includes(order.id)) {
          const allReady = batch.paidOrderIds.every((oid) => {
            const o = state.orders.find((x) => x.id === oid)
            return !o || o.state === 'READY' || o.state === 'PICKED_UP' || o.state === 'CANCELLED'
          })
          if (allReady) {
            batch.state = 'CLOSED'
            batch.version += 1
          }
        }
      }

      return buildSuccessResponse(config, toKitchenCard(order, state.batches))
    }

    const pickupLookupMatch = path.match(/^\/staff\/stalls\/([^/]+)\/pickup\/lookup$/)
    if (method === 'POST' && pickupLookupMatch) {
      const stallId = pickupLookupMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<PickupLookup>(config.data)
      const code = (body.code || '').trim()
      const order = state.orders.find(
        (o) =>
          o.stallId === stallId &&
          (o.pickupCode === code || (o.state === 'READY' && o.orderNo.endsWith(code))),
      )
      if (!order) {
        return buildErrorRejection(config, 409, '未找到匹配的待取餐订单，请核对取餐码', {
          reason: 'PICKUP_INVALID',
        })
      }
      const match: PickupMatch = {
        orderId: order.id,
        orderNo: order.orderNo,
        items: order.items,
        state: order.state,
        version: order.version,
      }
      return buildSuccessResponse(config, match)
    }

    const pickupConfirmMatch = path.match(/^\/staff\/stalls\/([^/]+)\/pickup\/confirm$/)
    if (method === 'POST' && pickupConfirmMatch) {
      const stallId = pickupConfirmMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<PickupConfirm>(config.data)
      const order = state.orders.find((o) => o.id === body.orderId && o.stallId === stallId)
      if (!order) {
        return buildErrorRejection(config, 404, '待核销订单不存在', { reason: 'NOT_FOUND' })
      }
      if (order.state !== 'READY') {
        return buildErrorRejection(config, 409, '订单已被领取或状态已变化', {
          reason: 'STATE_CHANGED',
          currentState: order.state,
        })
      }
      if (order.version !== body.version) {
        return buildErrorRejection(config, 409, '核销版本冲突，请重新查码', {
          reason: 'VERSION_CONFLICT',
          currentState: order.state,
        })
      }
      if (order.pickupCode && body.code.trim() !== order.pickupCode && !order.orderNo.endsWith(body.code.trim())) {
        return buildErrorRejection(config, 409, '取餐码与订单不匹配', {
          reason: 'PICKUP_INVALID',
        })
      }

      order.state = 'PICKED_UP'
      order.pickupOverdue = false
      order.pickedUpAt = `${SERVICE_DATE}T11:58:15+08:00`
      order.version += 1

      const result: PickupMatch = {
        orderId: order.id,
        orderNo: order.orderNo,
        items: order.items,
        state: order.state,
        version: order.version,
      }
      return buildSuccessResponse(config, result)
    }

    const staffOrdersMatch = path.match(/^\/staff\/stalls\/([^/]+)\/orders$/)
    if (method === 'GET' && staffOrdersMatch) {
      const stallId = staffOrdersMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const paging = parsePagination(params)
      if (!paging.ok) {
        return buildErrorRejection(config, 400, paging.message, { reason: 'INVALID_INPUT' })
      }
      const serviceDateFilter = params.serviceDate ? String(params.serviceDate) : ''
      if (serviceDateFilter && !isIsoDate(serviceDateFilter)) {
        return buildErrorRejection(config, 400, 'serviceDate 格式无效', { reason: 'INVALID_INPUT' })
      }
      const stateFilter = params.state ? String(params.state) : ''
      const orderNoFilter = params.orderNo ? String(params.orderNo).trim().toLowerCase() : ''
      const list = state.orders
        .filter((o) => {
          if (o.stallId !== stallId) return false
          if (serviceDateFilter && o.slot.serviceDate !== serviceDateFilter) return false
          if (stateFilter && o.state !== stateFilter) return false
          if (orderNoFilter && !o.orderNo.toLowerCase().includes(orderNoFilter)) return false
          return true
        })
        .map(toStaffOrder)
      return buildSuccessResponse(config, slicePage(list, paging.page, paging.pageSize))
    }

    // 5. 管理端报表、基础主数据、菜单、时段、工位、异常资金与账号
    if (method === 'GET' && path === '/reports/overview') {
      const auth = guardRoles(config, ['STAFF', 'ADMIN'])
      if (!auth.ok) return auth.rejection
      const rangeStart = params.startDate
      const rangeEnd = params.endDate
      if (!isIsoDate(rangeStart) || !isIsoDate(rangeEnd) || rangeStart > rangeEnd) {
        return buildErrorRejection(config, 400, '缺少或无效的统计起止日期 startDate / endDate', {
          reason: 'INVALID_INPUT',
        })
      }
      const stallFilter = params.stallId ? String(params.stallId) : ''
      if (
        enforceAuth &&
        auth.account?.role === 'STAFF' &&
        stallFilter &&
        !auth.account.stallIds.includes(stallFilter)
      ) {
        return buildErrorRejection(config, 403, '无权查看未授权档口统计', {
          reason: 'SCOPE_DENIED',
        })
      }

      // 仅当统计区间覆盖样例供餐日（2026-12-07）时返回该日统计；无数据日期返回空分组与全零指标
      const coversSampleDate = rangeStart <= SERVICE_DATE && rangeEnd >= SERVICE_DATE
      const baseByStall = coversSampleDate
        ? [
            {
              stallId: '7',
              values: {
                orders: 64,
                bookedQty: 92,
                readyOrders: 12,
                pickedUpOrders: 48,
                receivedFen: 128600,
                refundedFen: 2400,
                netReceivedFen: 126200,
              },
            },
            {
              stallId: '8',
              values: {
                orders: 45,
                bookedQty: 61,
                readyOrders: 8,
                pickedUpOrders: 35,
                receivedFen: 109400,
                refundedFen: 1800,
                netReceivedFen: 107600,
              },
            },
            {
              stallId: '9',
              values: {
                orders: 38,
                bookedQty: 54,
                readyOrders: 6,
                pickedUpOrders: 30,
                receivedFen: 79800,
                refundedFen: 1400,
                netReceivedFen: 78400,
              },
            },
            {
              stallId: '10',
              values: {
                orders: 21,
                bookedQty: 29,
                readyOrders: 3,
                pickedUpOrders: 17,
                receivedFen: 49300,
                refundedFen: 0,
                netReceivedFen: 49300,
              },
            },
          ]
        : []

      const roleScoped =
        enforceAuth && auth.account?.role === 'STAFF'
          ? baseByStall.filter((s) => auth.account!.stallIds.includes(s.stallId))
          : baseByStall

      const filtered = stallFilter
        ? roleScoped.filter((s) => s.stallId === stallFilter)
        : roleScoped

      const total = filtered.reduce(
        (acc, cur) => ({
          orders: acc.orders + cur.values.orders,
          bookedQty: acc.bookedQty + cur.values.bookedQty,
          readyOrders: acc.readyOrders + cur.values.readyOrders,
          pickedUpOrders: acc.pickedUpOrders + cur.values.pickedUpOrders,
          receivedFen: acc.receivedFen + cur.values.receivedFen,
          refundedFen: acc.refundedFen + cur.values.refundedFen,
          netReceivedFen: acc.netReceivedFen + cur.values.netReceivedFen,
        }),
        {
          orders: 0,
          bookedQty: 0,
          readyOrders: 0,
          pickedUpOrders: 0,
          receivedFen: 0,
          refundedFen: 0,
          netReceivedFen: 0,
        },
      )

      const overview: Overview = {
        total,
        byStall: filtered,
        rangeStart,
        rangeEnd,
      }
      return buildSuccessResponse(config, overview)
    }

    if (method === 'GET' && path === '/admin/canteens') {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      return buildSuccessResponse(config, state.canteens)
    }

    if (method === 'POST' && path === '/admin/canteens') {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<{ name?: string; enabled?: boolean }>(config.data)
      if (!body.name?.trim()) {
        return buildErrorRejection(config, 400, '食堂名称不能为空', { reason: 'INVALID_INPUT' })
      }
      const created: Canteen = {
        id: String(state.canteens.length + 1),
        name: body.name.trim(),
        enabled: body.enabled ?? true,
      }
      state.canteens.push(created)
      return buildSuccessResponse(config, created)
    }

    const updateCanteenMatch = path.match(/^\/admin\/canteens\/([^/]+)$/)
    if (method === 'PUT' && updateCanteenMatch) {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const target = state.canteens.find((c) => c.id === updateCanteenMatch[1])
      if (!target) return buildErrorRejection(config, 404, '食堂不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{ name?: string; enabled: boolean }>(config.data)
      if (!body.name?.trim()) {
        return buildErrorRejection(config, 400, '食堂名称不能为空', { reason: 'INVALID_INPUT' })
      }
      target.name = body.name.trim()
      target.enabled = body.enabled
      return buildSuccessResponse(config, target)
    }

    const adminStallsMatch = path.match(/^\/admin\/canteens\/([^/]+)\/stalls$/)
    if (adminStallsMatch) {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const canteenId = adminStallsMatch[1]
      if (!state.canteens.some((c) => c.id === canteenId)) {
        return buildErrorRejection(config, 404, '所属食堂不存在', { reason: 'NOT_FOUND' })
      }
      if (method === 'GET') {
        return buildSuccessResponse(
          config,
          state.stalls.filter((s) => s.canteenId === canteenId),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{ name?: string; pickupLocation?: string; enabled?: boolean }>(
          config.data,
        )
        if (!body.name?.trim() || !body.pickupLocation?.trim()) {
          return buildErrorRejection(config, 400, '档口名称和取餐位置不能为空', {
            reason: 'INVALID_INPUT',
          })
        }
        const created: Stall = {
          id: String(11 + state.stalls.length),
          canteenId,
          name: body.name.trim(),
          pickupLocation: body.pickupLocation.trim(),
          enabled: body.enabled ?? true,
        }
        state.stalls.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const adminStallUpdateMatch = path.match(/^\/admin\/canteens\/([^/]+)\/stalls\/([^/]+)$/)
    if (method === 'PUT' && adminStallUpdateMatch) {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const target = state.stalls.find(
        (s) => s.canteenId === adminStallUpdateMatch[1] && s.id === adminStallUpdateMatch[2],
      )
      if (!target) return buildErrorRejection(config, 404, '档口不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{ name?: string; pickupLocation?: string; enabled: boolean }>(
        config.data,
      )
      if (!body.name?.trim() || !body.pickupLocation?.trim()) {
        return buildErrorRejection(config, 400, '档口名称和取餐位置不能为空', {
          reason: 'INVALID_INPUT',
        })
      }
      target.name = body.name.trim()
      target.pickupLocation = body.pickupLocation.trim()
      target.enabled = body.enabled
      return buildSuccessResponse(config, target)
    }

    const dishesMatch = path.match(/^\/staff\/stalls\/([^/]+)\/dishes$/)
    if (dishesMatch) {
      const stallId = dishesMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (method === 'GET') {
        return buildSuccessResponse(
          config,
          state.dishes.filter((d) => d.stallId === stallId),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{
          name?: string
          category?: string
          description?: string
          imageUrl?: string
          variants?: Omit<Variant, 'id'>[]
        }>(config.data)
        if (
          !body.name?.trim() ||
          !body.category?.trim() ||
          !Array.isArray(body.variants) ||
          body.variants.length === 0
        ) {
          return buildErrorRejection(config, 400, '菜品名称、分类及至少一个制作规格为必填项', {
            reason: 'INVALID_INPUT',
          })
        }
        for (const v of body.variants) {
          if (
            !v.label?.trim() ||
            !v.stationId ||
            !isPositiveInt(v.maxBatchQty) ||
            !isPositiveInt(v.batchMinutes)
          ) {
            return buildErrorRejection(config, 400, '制作规格名称、工位、每批上限与工时必须有效', {
              reason: 'INVALID_INPUT',
            })
          }
        }
        const created: Dish = {
          id: String(++state.idSeq),
          stallId,
          name: body.name.trim(),
          category: body.category.trim(),
          description: (body.description ?? '').trim(),
          imageUrl: body.imageUrl || '/images/dishes/egg-fried-rice.jpg',
          variants: body.variants.map((v) => ({
            ...v,
            label: v.label.trim(),
            id: String(++state.idSeq),
          })),
        }
        state.dishes.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const dishUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/dishes\/([^/]+)$/)
    if (method === 'PUT' && dishUpdateMatch) {
      const stallId = dishUpdateMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const target = state.dishes.find(
        (d) => d.stallId === stallId && d.id === dishUpdateMatch[2],
      )
      if (!target) return buildErrorRejection(config, 404, '菜品不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{
        name?: string
        category?: string
        description?: string
        imageUrl?: string
        variants?: Array<Omit<Variant, 'id'> & { id?: string }>
      }>(config.data)
      if (body.name !== undefined) {
        if (!body.name.trim()) {
          return buildErrorRejection(config, 400, '菜品名称不能为空', { reason: 'INVALID_INPUT' })
        }
        target.name = body.name.trim()
      }
      if (body.category !== undefined) target.category = body.category.trim()
      if (body.description !== undefined) target.description = body.description.trim()
      if (body.imageUrl !== undefined) target.imageUrl = body.imageUrl
      if (body.variants !== undefined) {
        if (!Array.isArray(body.variants) || body.variants.length === 0) {
          return buildErrorRejection(config, 400, '至少保留一个制作规格', {
            reason: 'INVALID_INPUT',
          })
        }
        target.variants = body.variants.map((v) => ({
          id: v.id || String(++state.idSeq),
          label: v.label.trim(),
          stationId: v.stationId,
          maxBatchQty: v.maxBatchQty,
          batchMinutes: v.batchMinutes,
          enabled: v.enabled,
        }))
      }
      // 同步更新当日菜单项中的菜品展示信息（名称/分类/简介/图片/规格标签）
      for (const m of state.menuItems) {
        if (m.dishId === target.id) {
          m.name = target.name
          m.category = target.category
          m.description = target.description
          m.imageUrl = target.imageUrl
          const matchedVar = target.variants.find((v) => v.id === m.variantId)
          if (matchedVar) m.specLabel = matchedVar.label
        }
      }
      return buildSuccessResponse(config, target)
    }

    const menuItemsMatch = path.match(/^\/staff\/stalls\/([^/]+)\/menu-items$/)
    if (menuItemsMatch) {
      const stallId = menuItemsMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (method === 'GET') {
        const serviceDate = params.serviceDate
        if (!isIsoDate(serviceDate)) {
          return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
            reason: 'INVALID_INPUT',
          })
        }
        return buildSuccessResponse(
          config,
          state.menuItems.filter((m) => m.stallId === stallId && m.serviceDate === serviceDate),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{
          serviceDate: string
          variantId: string
          unitPriceFen: number
          quota: number
          onSale: boolean
        }>(config.data)
        if (
          !isIsoDate(body.serviceDate) ||
          !body.variantId ||
          !isNonNegativeInt(body.unitPriceFen) ||
          !isNonNegativeInt(body.quota)
        ) {
          return buildErrorRejection(config, 400, '供餐日、规格、整型分价格与配额参数无效', {
            reason: 'INVALID_INPUT',
          })
        }
        const duplicate = state.menuItems.find(
          (m) =>
            m.stallId === stallId &&
            m.serviceDate === body.serviceDate &&
            m.variantId === body.variantId,
        )
        if (duplicate) {
          return buildErrorRejection(config, 409, '该规格已在指定供餐日菜单中配置，请直接编辑', {
            reason: 'STATE_CHANGED',
          })
        }
        const dish = state.dishes.find(
          (d) => d.stallId === stallId && d.variants.some((v) => v.id === body.variantId),
        )
        const variant = dish?.variants.find((v) => v.id === body.variantId)
        if (!dish || !variant) {
          return buildErrorRejection(config, 404, '未找到当前档口下的指定菜品规格', {
            reason: 'NOT_FOUND',
          })
        }
        if (!variant.enabled) {
          return buildErrorRejection(config, 409, '已软停用的规格不可上架到每日菜单', {
            reason: 'STATE_CHANGED',
          })
        }
        const created: MenuItem = {
          id: String(++state.idSeq),
          stallId,
          serviceDate: body.serviceDate,
          dishId: dish.id,
          variantId: body.variantId,
          name: dish.name,
          specLabel: variant.label,
          category: dish.category,
          imageUrl: dish.imageUrl,
          description: dish.description,
          unitPriceFen: body.unitPriceFen,
          quota: body.quota,
          occupied: 0,
          availableQty: body.quota,
          onSale: body.onSale,
          version: 1,
        }
        state.menuItems.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const menuItemUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/menu-items\/([^/]+)$/)
    if (method === 'PUT' && menuItemUpdateMatch) {
      const stallId = menuItemUpdateMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      const target = state.menuItems.find(
        (m) => m.stallId === stallId && m.id === menuItemUpdateMatch[2],
      )
      if (!target) return buildErrorRejection(config, 404, '每日菜单项不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{
        unitPriceFen: number
        quota: number
        onSale: boolean
        version: number
      }>(config.data)
      if (
        !isNonNegativeInt(body.unitPriceFen) ||
        !isNonNegativeInt(body.quota) ||
        !isNonNegativeInt(body.version)
      ) {
        return buildErrorRejection(config, 400, '价格、配额和版本号必须为非负整数', {
          reason: 'INVALID_INPUT',
        })
      }
      if (body.version !== target.version) {
        return buildErrorRejection(config, 409, '菜单项版本冲突', { reason: 'VERSION_CONFLICT' })
      }
      // 对齐 openapi-v0.2.0.json：新 quota 小于当前 occupied 返回 409 STATE_CHANGED
      if (body.quota < target.occupied) {
        return buildErrorRejection(config, 409, '配额不得低于当前已占用份数', {
          reason: 'STATE_CHANGED',
          currentState: `occupied=${target.occupied}`,
        })
      }
      target.unitPriceFen = body.unitPriceFen
      target.quota = body.quota
      target.availableQty = Math.max(0, target.quota - target.occupied)
      target.onSale = body.onSale
      target.version += 1
      return buildSuccessResponse(config, target)
    }

    const slotsMatch = path.match(/^\/staff\/stalls\/([^/]+)\/slots$/)
    if (slotsMatch) {
      const stallId = slotsMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (!isPositiveBigIntId(stallId)) {
        return buildErrorRejection(config, 400, '档口 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const stall = state.stalls.find((s) => s.id === stallId)
      if (!stall) {
        return buildErrorRejection(config, 404, '档口不存在', { reason: 'NOT_FOUND' })
      }
      if (method === 'GET') {
        const serviceDate = params.serviceDate
        if (!isIsoDate(serviceDate)) {
          return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
            reason: 'INVALID_INPUT',
          })
        }
        const list = state.slots
          .filter((s) => s.stallId === stallId && s.serviceDate === serviceDate)
          .sort((a, b) => a.startAt.localeCompare(b.startAt) || compareNumericId(a.id, b.id))
        return buildSuccessResponse(config, list)
      }
      if (method === 'POST') {
        const rawBody = parseJsonBody<unknown>(config.data)
        if (!hasOnlyAllowedKeys(rawBody, ['serviceDate', 'startAt', 'endAt', 'quota', 'enabled'])) {
          return buildErrorRejection(config, 400, '创建时段请求体包含未知字段或格式无效', {
            reason: 'INVALID_INPUT',
          })
        }
        const body = rawBody as Partial<SlotCreate>
        if (
          !isValidWholeMinuteRange(body.serviceDate, body.startAt, body.endAt) ||
          !isPositiveInt(body.quota) ||
          typeof body.enabled !== 'boolean'
        ) {
          return buildErrorRejection(
            config,
            400,
            '时段须为上海同日整分钟区间（开始早于结束）、正整数 quota 及布尔 enabled',
            { reason: 'INVALID_INPUT' },
          )
        }
        // 同档口同日所有时段（含停用）不可重叠
        const overlapped = state.slots.find(
          (s) =>
            s.stallId === stallId &&
            s.serviceDate === body.serviceDate &&
            intervalsOverlap(s.startAt, s.endAt, body.startAt!, body.endAt!),
        )
        if (overlapped) {
          return buildErrorRejection(config, 409, '与同档口同日已有取餐时段重叠', {
            reason: 'STATE_CHANGED',
          })
        }
        const created: Slot = {
          id: String(++state.idSeq),
          stallId,
          serviceDate: body.serviceDate!,
          startAt: body.startAt!,
          endAt: body.endAt!,
          quota: body.quota,
          occupied: 0,
          remaining: body.quota,
          enabled: body.enabled,
          version: 0,
        }
        state.slots.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const slotUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/slots\/([^/]+)$/)
    if (method === 'PUT' && slotUpdateMatch) {
      const stallId = slotUpdateMatch[1]
      const slotId = slotUpdateMatch[2]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (!isPositiveBigIntId(stallId) || !isPositiveBigIntId(slotId)) {
        return buildErrorRejection(config, 400, '档口或时段 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const target = state.slots.find((s) => s.stallId === stallId && s.id === slotId)
      if (!target) return buildErrorRejection(config, 404, '取餐时段不存在', { reason: 'NOT_FOUND' })
      const rawBody = parseJsonBody<unknown>(config.data)
      if (!hasOnlyAllowedKeys(rawBody, ['startAt', 'endAt', 'quota', 'enabled', 'version'])) {
        return buildErrorRejection(config, 400, '时段更新不允许提交 serviceDate、occupied 或未知字段', {
          reason: 'INVALID_INPUT',
        })
      }
      const body = rawBody as Partial<SlotUpdate>
      if (
        !isValidWholeMinuteRange(target.serviceDate, body.startAt, body.endAt) ||
        !isPositiveInt(body.quota) ||
        typeof body.enabled !== 'boolean' ||
        !isNonNegativeInt(body.version)
      ) {
        return buildErrorRejection(
          config,
          400,
          '时段起止须为同日整分钟区间，quota 须为正整数，version 须为非负整数',
          { reason: 'INVALID_INPUT' },
        )
      }
      // 版本冲突先于配额/改时/重叠规则判定
      if (body.version !== target.version) {
        return buildErrorRejection(config, 409, '时段版本已更新，请刷新并重新确认', {
          reason: 'VERSION_CONFLICT',
        })
      }
      if (body.quota < target.occupied) {
        return buildErrorRejection(config, 409, '时段配额不得低于当前已占用份数', {
          reason: 'STATE_CHANGED',
        })
      }
      const isReferenced =
        target.occupied > 0 ||
        state.studentOrders.some((entry) => entry.order.slot.id === target.id) ||
        state.batches.some((b) => b.slotId === target.id)
      if (isReferenced && (body.startAt !== target.startAt || body.endAt !== target.endAt)) {
        return buildErrorRejection(config, 409, '该时段已被订单或批次引用，禁止修改起止时间', {
          reason: 'STATE_CHANGED',
        })
      }
      const overlapped = state.slots.find(
        (s) =>
          s.stallId === stallId &&
          s.serviceDate === target.serviceDate &&
          s.id !== target.id &&
          intervalsOverlap(s.startAt, s.endAt, body.startAt!, body.endAt!),
      )
      if (overlapped) {
        return buildErrorRejection(config, 409, '与同档口同日其他取餐时段重叠', {
          reason: 'STATE_CHANGED',
        })
      }
      target.startAt = body.startAt!
      target.endAt = body.endAt!
      target.quota = body.quota
      target.remaining = Math.max(0, target.quota - target.occupied)
      target.enabled = body.enabled
      target.version += 1
      return buildSuccessResponse(config, target)
    }

    const stationsMatch = path.match(/^\/staff\/stalls\/([^/]+)\/stations$/)
    if (stationsMatch) {
      const stallId = stationsMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (method === 'GET') {
        return buildSuccessResponse(
          config,
          state.stations.filter((s) => s.stallId === stallId),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{ name: string; enabled: boolean }>(config.data)
        const created: Station = {
          id: String(++state.idSeq),
          stallId,
          name: body.name,
          enabled: body.enabled,
        }
        state.stations.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const stationUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/stations\/([^/]+)$/)
    if (method === 'PUT' && stationUpdateMatch) {
      const auth = guardStallAccess(config, stationUpdateMatch[1])
      if (!auth.ok) return auth.rejection
      const target = state.stations.find(
        (s) => s.stallId === stationUpdateMatch[1] && s.id === stationUpdateMatch[2],
      )
      if (!target) return buildErrorRejection(config, 404, '工位不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{ name: string; enabled: boolean }>(config.data)
      target.name = body.name
      target.enabled = body.enabled
      return buildSuccessResponse(config, target)
    }

    const shiftsMatch = path.match(/^\/staff\/stalls\/([^/]+)\/shifts$/)
    if (shiftsMatch) {
      const stallId = shiftsMatch[1]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (!isPositiveBigIntId(stallId)) {
        return buildErrorRejection(config, 400, '档口 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const stall = state.stalls.find((s) => s.id === stallId)
      if (!stall) {
        return buildErrorRejection(config, 404, '档口不存在', { reason: 'NOT_FOUND' })
      }
      const stationIds = new Set(
        state.stations.filter((s) => s.stallId === stallId).map((s) => s.id),
      )
      if (method === 'GET') {
        const serviceDate = params.serviceDate
        if (!isIsoDate(serviceDate)) {
          return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
            reason: 'INVALID_INPUT',
          })
        }
        const list = state.shifts
          .filter((sh) => stationIds.has(sh.stationId) && sh.serviceDate === serviceDate)
          .sort((a, b) => a.startAt.localeCompare(b.startAt) || compareNumericId(a.id, b.id))
        return buildSuccessResponse(config, list)
      }
      if (method === 'POST') {
        const rawBody = parseJsonBody<unknown>(config.data)
        if (!hasOnlyAllowedKeys(rawBody, ['stationId', 'serviceDate', 'startAt', 'endAt'])) {
          return buildErrorRejection(config, 400, '创建班次请求体包含未知字段或格式无效', {
            reason: 'INVALID_INPUT',
          })
        }
        const body = rawBody as Partial<ShiftCreate>
        if (
          !isPositiveBigIntId(body.stationId) ||
          !isValidWholeMinuteRange(body.serviceDate, body.startAt, body.endAt)
        ) {
          return buildErrorRejection(
            config,
            400,
            'stationId 与上海同日整分钟起止时间均为必填且开始须早于结束',
            { reason: 'INVALID_INPUT' },
          )
        }
        const station = state.stations.find(
          (st) => st.id === body.stationId && st.stallId === stallId,
        )
        if (!station || !station.enabled) {
          return buildErrorRejection(config, 400, '工位不属于当前档口或已停用，禁止创建班次', {
            reason: 'INVALID_INPUT',
          })
        }
        const overlapped = state.shifts.find(
          (sh) =>
            sh.stationId === body.stationId &&
            sh.serviceDate === body.serviceDate &&
            intervalsOverlap(sh.startAt, sh.endAt, body.startAt!, body.endAt!),
        )
        if (overlapped) {
          return buildErrorRejection(config, 409, '与同工位同日已有班次重叠', {
            reason: 'STATE_CHANGED',
          })
        }
        const created: Shift = {
          id: String(++state.idSeq),
          stationId: body.stationId,
          serviceDate: body.serviceDate!,
          startAt: body.startAt!,
          endAt: body.endAt!,
          version: 0,
        }
        state.shifts.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const shiftUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/shifts\/([^/]+)$/)
    if (method === 'PUT' && shiftUpdateMatch) {
      const stallId = shiftUpdateMatch[1]
      const shiftId = shiftUpdateMatch[2]
      const auth = guardStallAccess(config, stallId)
      if (!auth.ok) return auth.rejection
      if (!isPositiveBigIntId(stallId) || !isPositiveBigIntId(shiftId)) {
        return buildErrorRejection(config, 400, '档口或班次 ID 格式无效', { reason: 'INVALID_INPUT' })
      }
      const stallStationIds = new Set(
        state.stations.filter((s) => s.stallId === stallId).map((s) => s.id),
      )
      const target = state.shifts.find(
        (sh) => sh.id === shiftId && stallStationIds.has(sh.stationId),
      )
      if (!target) {
        return buildErrorRejection(config, 404, '工位班次不存在', { reason: 'NOT_FOUND' })
      }
      const rawBody = parseJsonBody<unknown>(config.data)
      if (!hasOnlyAllowedKeys(rawBody, ['startAt', 'endAt', 'version'])) {
        return buildErrorRejection(config, 400, '更新班次不允许提交 stationId、serviceDate 或未知字段', {
          reason: 'INVALID_INPUT',
        })
      }
      const body = rawBody as Partial<ShiftUpdate>
      if (
        !isValidWholeMinuteRange(target.serviceDate, body.startAt, body.endAt) ||
        !isNonNegativeInt(body.version)
      ) {
        return buildErrorRejection(
          config,
          400,
          '班次起止须为同日整分钟区间且开始早于结束，version 须为非负整数',
          { reason: 'INVALID_INPUT' },
        )
      }
      // 版本冲突先于重叠/截断判定
      if (body.version !== target.version) {
        return buildErrorRejection(config, 409, '班次版本已更新，请刷新并重新确认', {
          reason: 'VERSION_CONFLICT',
        })
      }
      const overlapped = state.shifts.find(
        (sh) =>
          sh.stationId === target.stationId &&
          sh.serviceDate === target.serviceDate &&
          sh.id !== target.id &&
          intervalsOverlap(sh.startAt, sh.endAt, body.startAt!, body.endAt!),
      )
      if (overlapped) {
        return buildErrorRejection(config, 409, '修改后的班次与同工位同日其他班次重叠', {
          reason: 'STATE_CHANGED',
        })
      }
      // 不得截断任何落在原班次内的非 CLOSED 批次
      const truncatedBatch = state.batches.find(
        (b) =>
          b.stationId === target.stationId &&
          b.state !== 'CLOSED' &&
          b.planStart.slice(0, 10) === target.serviceDate &&
          b.planStart >= target.startAt &&
          b.planEnd <= target.endAt &&
          (b.planStart < body.startAt! || b.planEnd > body.endAt!),
      )
      if (truncatedBatch) {
        return buildErrorRejection(config, 409, '新班次范围会截断已有制作计划批次，禁止收缩', {
          reason: 'STATE_CHANGED',
        })
      }
      target.startAt = body.startAt!
      target.endAt = body.endAt!
      target.version += 1
      return buildSuccessResponse(config, target)
    }

    if (method === 'GET' && path === '/admin/payment-exceptions') {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const paging = parsePagination(params)
      if (!paging.ok) {
        return buildErrorRejection(config, 400, paging.message, { reason: 'INVALID_INPUT' })
      }
      return buildSuccessResponse(
        config,
        slicePage(state.paymentExceptions, paging.page, paging.pageSize),
      )
    }

    const reconcileMatch = path.match(/^\/admin\/refunds\/([^/]+)\/reconcile$/)
    if (method === 'POST' && reconcileMatch) {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const refundId = reconcileMatch[1]
      const target = state.paymentExceptions.find((e) => e.refundId === refundId)
      if (!target) {
        return buildErrorRejection(config, 404, '退款记录不存在', { reason: 'NOT_FOUND' })
      }
      target.refundState = 'SUCCEEDED'
      const refund: Refund = {
        id: refundId,
        paymentId: target.paymentId,
        amountFen: target.amountFen,
        state: 'SUCCEEDED',
      }
      return buildSuccessResponse(config, refund)
    }

    if (method === 'GET' && path === '/admin/accounts') {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const paging = parsePagination(params)
      if (!paging.ok) {
        return buildErrorRejection(config, 400, paging.message, { reason: 'INVALID_INPUT' })
      }
      return buildSuccessResponse(
        config,
        slicePage(state.accounts, paging.page, paging.pageSize),
      )
    }

    if (method === 'POST' && path === '/admin/accounts') {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<{
        loginName?: string
        role?: Role
        initialPassword?: string
        stallIds?: unknown
      }>(config.data)
      const loginName = typeof body.loginName === 'string' ? body.loginName.trim() : ''
      const role = body.role
      if (
        !loginName ||
        typeof body.initialPassword !== 'string' ||
        !body.initialPassword ||
        (role !== 'STUDENT' && role !== 'STAFF' && role !== 'ADMIN')
      ) {
        return buildErrorRejection(config, 400, '登录名、初始密码与合法角色均为必填项', {
          reason: 'INVALID_INPUT',
        })
      }
      // 复用账号档口授权校验（严格对齐后端 AccountDTO.Create + AccountService.create()）
      const stallCheck = validateAccountStallIds(body, role)
      if (!stallCheck.ok) {
        return buildErrorRejection(config, 400, stallCheck.message, {
          reason: 'INVALID_INPUT',
        })
      }
      if (state.accounts.some((a) => a.loginName === loginName)) {
        return buildErrorRejection(config, 409, `登录名 ${loginName} 已存在`, {
          reason: 'STATE_CHANGED',
        })
      }
      const created: AdminAccount = {
        id: String(4000 + state.accounts.length),
        loginName,
        role,
        stallIds: role === 'STAFF' ? stallCheck.stallIds : [],
        enabled: true,
        version: 0,
      }
      state.accounts.push(created)
      state.sessionRevisions[created.id] = 0
      state.passwords[created.loginName] = body.initialPassword
      return buildSuccessResponse(config, created)
    }

    const accountUpdateMatch = path.match(/^\/admin\/accounts\/([^/]+)$/)
    if (method === 'PUT' && accountUpdateMatch) {
      const auth = guardRoles(config, ['ADMIN'])
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<{
        role?: Role
        enabled?: boolean
        stallIds?: unknown
        version?: unknown
      }>(config.data)
      if (!isNonNegativeInt(body.version)) {
        return buildErrorRejection(config, 400, '缺少或无效的账号版本号 version', {
          reason: 'INVALID_INPUT',
        })
      }
      if (
        (body.role !== 'STUDENT' && body.role !== 'STAFF' && body.role !== 'ADMIN') ||
        typeof body.enabled !== 'boolean' ||
        !Object.prototype.hasOwnProperty.call(body, 'stallIds') ||
        !isStringArray(body.stallIds)
      ) {
        return buildErrorRejection(config, 400, 'role、enabled 与 stallIds（字符串数组）均为必填且类型须合法', {
          reason: 'INVALID_INPUT',
        })
      }
      const target = state.accounts.find((a) => a.id === accountUpdateMatch[1])
      if (!target) return buildErrorRejection(config, 404, '账号不存在', { reason: 'NOT_FOUND' })
      if (body.version !== target.version) {
        // 乐观锁冲突：账号数据、档口授权、version 与 session_revision 均不修改
        return buildErrorRejection(config, 409, '账号状态已被更新，请刷新后重新确认', {
          reason: 'VERSION_CONFLICT',
        })
      }
      // 复用与 POST 一致的档口授权校验（角色约束、去重禁止与档口存在性），所有校验须在任何状态写入前完成
      const stallCheck = validateAccountStallIds(body, body.role)
      if (!stallCheck.ok) {
        return buildErrorRejection(config, 400, stallCheck.message, {
          reason: 'INVALID_INPUT',
        })
      }
      const stallIds = stallCheck.stallIds
      // 严格对齐后端 AccountService.update()：
      // boolean revoke = !input.enabled() || input.role() != before.role() || !stallIds.containsAll(oldStalls);
      const roleChanged = body.role !== target.role
      const stallsShrunk = target.stallIds.some((id) => !stallIds.includes(id))
      const revokeSession = !body.enabled || roleChanged || stallsShrunk

      target.role = body.role
      target.enabled = body.enabled
      target.stallIds = body.role === 'STAFF' ? stallIds : []
      target.version += 1

      // session_revision 独立承担会话失效职责，与 version 解耦但递增条件严格对齐后端
      if (revokeSession) {
        state.sessionRevisions[target.id] = (state.sessionRevisions[target.id] ?? 0) + 1
        if (state.currentAccountId === target.id) {
          state.currentAccountId = null
          state.currentSessionRevision = null
          state.currentToken = null
        }
      }
      return buildSuccessResponse(config, target)
    }

    return buildErrorRejection(config, 404, `未匹配的 Mock 接口: ${method} ${path}`, {
      reason: 'NOT_FOUND',
    })
  }

  return {
    adapter,
    reset: () => {
      state = createInitialState(getNowMs())
    },
    invalidateSessionForAccount: (accountId: string) => {
      state.sessionRevisions[accountId] = (state.sessionRevisions[accountId] ?? 0) + 1
      if (state.currentAccountId === accountId) {
        state.currentAccountId = null
        state.currentSessionRevision = null
        state.currentToken = null
      }
    },
    getSessionRevision: (accountId: string) => state.sessionRevisions[accountId] ?? 0,
  }
}
