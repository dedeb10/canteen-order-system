import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import {
  createSeedBatches,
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
  CreateOrder,
  Dish,
  DishCount,
  KitchenCard,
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
  Slot,
  SlotOffer,
  StaffOrder,
  Stall,
  Station,
  Variant,
} from '@/types/api'

/**
 * 基于 docs/api/openapi-v0.2.0.json 的前端契约 Mock 适配器。
 * - 严格保留与后端共享的样例 ID：stallId="7"、slotId="31"/"32"/"33"/"34"、menuItemId="81"（1200 分 × 2 = 2400 分）。
 * - 严格按契约返回 code=1 / code=0 + data.reason + HTTP 400/401/403/404/409。
 * - 三端共享同一份内存业务态：学生下单支付后即刻进入后厨 KDS 看板，后厨开工/备好/核销实时反映到订单与管理端。
 */

interface MockState {
  csrfSeq: number
  idSeq: number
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
  orders: Order[]
  batches: Batch[]
  paymentExceptions: PaymentException[]
  idempotencyMap: Map<string, { fingerprint: string; result: unknown }>
}

export interface ContractMockOptions {
  /** 是否在 Mock 适配器内强制校验登录态、角色与档口权限（纯 Mock / 测试默认 true；混合模式 M2–M4 演示为 false） */
  enforceAuth?: boolean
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

function createInitialState(): MockState {
  const accounts = clone(SEED_ACCOUNTS)
  return {
    csrfSeq: 1,
    idSeq: 100,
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

function isIsoDate(val?: string): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)
}

function isPositiveInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 1
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0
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

function hasDuplicateMenuItemIds(items: Array<{ menuItemId: string }>): boolean {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.menuItemId)) return true
    seen.add(item.menuItemId)
  }
  return false
}

function toKitchenCard(order: Order, batches: Batch[]): KitchenCard {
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

function toStaffOrder(order: Order): StaffOrder {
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
  let state = createInitialState()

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

    // 3. 学生试算时段、下单、支付与取消
    if (method === 'POST' && path === '/student/slot-offers') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<Cart>(config.data)
      if (
        !body.stallId ||
        !isIsoDate(body.serviceDate) ||
        !Array.isArray(body.items) ||
        !body.items.length ||
        hasDuplicateMenuItemIds(body.items)
      ) {
        return buildErrorRejection(config, 400, '购物车参数无效或 items 中包含重复的 menuItemId', {
          reason: 'INVALID_INPUT',
        })
      }
      for (const it of body.items) {
        if (!it.menuItemId || !isPositiveInt(it.quantity)) {
          return buildErrorRejection(config, 400, '餐品数量必须为大于等于 1 的正整数', {
            reason: 'INVALID_INPUT',
          })
        }
      }

      const stall = state.stalls.find((s) => s.id === body.stallId && s.enabled)
      if (!stall) {
        return buildErrorRejection(config, 404, '指定档口不存在或已停用', { reason: 'NOT_FOUND' })
      }
      for (const it of body.items) {
        const menu = state.menuItems.find((m) => m.id === it.menuItemId)
        if (!menu) {
          return buildErrorRejection(config, 404, `菜单项 ${it.menuItemId} 不存在`, {
            reason: 'NOT_FOUND',
          })
        }
        if (menu.stallId !== body.stallId) {
          return buildErrorRejection(config, 400, '菜单项不属于当前档口，跨档口请分别试算与下单', {
            reason: 'INVALID_INPUT',
          })
        }
      }

      // 严格按请求供餐日筛选时段，无该日样例时返回空数组
      const stallSlots = state.slots.filter(
        (s) => s.stallId === body.stallId && s.serviceDate === body.serviceDate && s.enabled,
      )
      if (stallSlots.length === 0) {
        return buildSuccessResponse(config, [])
      }

      for (const it of body.items) {
        const menu = state.menuItems.find((m) => m.id === it.menuItemId)
        if (menu && menu.serviceDate !== body.serviceDate) {
          return buildErrorRejection(config, 400, '菜单项供餐日与试算日期不一致', {
            reason: 'INVALID_INPUT',
          })
        }
      }

      const totalQty = body.items.reduce((sum, it) => sum + it.quantity, 0)
      const offers: SlotOffer[] = stallSlots.map((slot) => {
        if (slot.id === '33') {
          return { slot, canBook: false, reasonCode: 'NO_PLAN' }
        }
        if (slot.id === '34' || slot.remaining < totalQty) {
          return { slot, canBook: false, reasonCode: 'SLOT_FULL' }
        }
        return { slot, canBook: true }
      })
      return buildSuccessResponse(config, offers)
    }

    if (method === 'POST' && path === '/student/orders') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const body = parseJsonBody<CreateOrder>(config.data)
      if (
        !body.stallId ||
        !body.slotId ||
        !Array.isArray(body.items) ||
        !body.items.length ||
        hasDuplicateMenuItemIds(body.items)
      ) {
        return buildErrorRejection(config, 400, '下单参数无效或 items 中包含重复的 menuItemId', {
          reason: 'INVALID_INPUT',
        })
      }

      for (const it of body.items) {
        if (
          !it.menuItemId ||
          !isPositiveInt(it.quantity) ||
          !isNonNegativeInt(it.expectedUnitPriceFen)
        ) {
          return buildErrorRejection(
            config,
            400,
            '数量必须为正整数且预期单价（分）必须为非负整数',
            { reason: 'INVALID_INPUT' },
          )
        }
      }

      const idempKey = readHeader(config, 'Idempotency-Key')
      if (!idempKey) {
        return buildErrorRejection(config, 400, '缺少 Idempotency-Key 请求头', {
          reason: 'INVALID_INPUT',
        })
      }

      const fingerprint = `createOrder:${JSON.stringify(body)}`
      const cached = state.idempotencyMap.get(idempKey)
      if (cached) {
        if (cached.fingerprint === fingerprint) {
          return buildSuccessResponse(config, cached.result as Order)
        }
        return buildErrorRejection(config, 409, '相同幂等键提交了不同请求内容', {
          reason: 'KEY_REUSED',
        })
      }

      // 更新任何 Mock 状态前，先校验档口、时段与菜单项的归属及供餐日一致性
      const stall = state.stalls.find((s) => s.id === body.stallId && s.enabled)
      if (!stall) {
        return buildErrorRejection(config, 404, '指定档口不存在或已停用', { reason: 'NOT_FOUND' })
      }
      const slot = state.slots.find((s) => s.id === body.slotId)
      if (!slot) {
        return buildErrorRejection(config, 404, '所选取餐时段不存在', { reason: 'NOT_FOUND' })
      }
      if (slot.stallId !== body.stallId) {
        return buildErrorRejection(config, 400, '所选取餐时段不属于指定档口，禁止跨档口建单', {
          reason: 'INVALID_INPUT',
        })
      }

      let totalFen = 0
      const orderItems: OrderItem[] = []
      const matchedMenus: Array<{ menu: MenuItem; qty: number }> = []
      for (const reqItem of body.items) {
        const menu = state.menuItems.find((m) => m.id === reqItem.menuItemId)
        if (!menu) {
          return buildErrorRejection(config, 404, `菜单项 ${reqItem.menuItemId} 不存在`, {
            reason: 'NOT_FOUND',
          })
        }
        if (menu.stallId !== body.stallId) {
          return buildErrorRejection(config, 400, '菜单项不属于指定档口，跨档口请分别下单', {
            reason: 'INVALID_INPUT',
          })
        }
        if (menu.serviceDate !== slot.serviceDate) {
          return buildErrorRejection(config, 400, '菜单项供餐日与所选取餐时段日期不一致', {
            reason: 'INVALID_INPUT',
          })
        }
        if (!menu.onSale || menu.availableQty < reqItem.quantity) {
          return buildErrorRejection(config, 409, '所选菜品余量不足或已停售', {
            reason: 'MENU_UNAVAILABLE',
          })
        }
        if (reqItem.expectedUnitPriceFen !== menu.unitPriceFen) {
          return buildErrorRejection(config, 409, '菜品价格已变化，请重新确认', {
            reason: 'PRICE_CHANGED',
          })
        }
        const lineAmountFen = menu.unitPriceFen * reqItem.quantity
        totalFen += lineAmountFen
        matchedMenus.push({ menu, qty: reqItem.quantity })
        orderItems.push({
          id: `oi-${++state.idSeq}`,
          menuItemId: menu.id,
          variantId: menu.variantId,
          name: menu.name,
          specLabel: menu.specLabel,
          unitPriceFen: menu.unitPriceFen,
          quantity: reqItem.quantity,
          lineAmountFen,
        })
      }

      if (slot.id === '33') {
        return buildErrorRejection(config, 409, '当前时段的炒制工位已排满', {
          reason: 'NO_PLAN',
          alternativeSlotIds: ['32'],
        })
      }
      const totalQty = body.items.reduce((sum, it) => sum + it.quantity, 0)
      if (slot.id === '34' || !slot.enabled || slot.remaining < totalQty) {
        const alternatives = state.slots
          .filter(
            (s) =>
              s.stallId === body.stallId &&
              s.serviceDate === slot.serviceDate &&
              s.enabled &&
              s.id !== '33' &&
              s.id !== slot.id &&
              s.remaining >= totalQty,
          )
          .map((s) => s.id)
        return buildErrorRejection(config, 409, '当前取餐时段名额已满', {
          reason: 'SLOT_FULL',
          alternativeSlotIds: alternatives,
        })
      }

      // 所有校验通过后原子预留配额
      for (const { menu, qty } of matchedMenus) {
        menu.occupied += qty
        menu.availableQty = Math.max(0, menu.quota - menu.occupied)
        menu.version += 1
      }
      slot.occupied += totalQty
      slot.remaining = Math.max(0, slot.quota - slot.occupied)
      slot.version += 1

      const seqNo = state.orders.length + 10
      const created: Order = {
        id: String(9000 + seqNo),
        orderNo: `CO${slot.serviceDate.replace(/-/g, '')}${String(seqNo).padStart(4, '0')}`,
        stallId: stall.id,
        stallName: stall.name,
        pickupLocation: stall.pickupLocation,
        slot: clone(slot),
        items: orderItems,
        totalFen,
        state: 'PENDING_PAYMENT',
        delayed: false,
        pickupOverdue: false,
        version: 1,
        createdAt: `${slot.serviceDate}T11:48:00+08:00`,
        holdUntil: `${slot.serviceDate}T11:53:00+08:00`,
        payments: [],
        refunds: [],
      }

      state.orders.unshift(created)
      state.idempotencyMap.set(idempKey, { fingerprint, result: clone(created) })
      return buildSuccessResponse(config, created)
    }

    if (method === 'GET' && path === '/student/orders') {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const paging = parsePagination(params)
      if (!paging.ok) {
        return buildErrorRejection(config, 400, paging.message, { reason: 'INVALID_INPUT' })
      }
      const stateFilter = params.state ? String(params.state) : ''
      const filtered = stateFilter
        ? state.orders.filter((o) => o.state === stateFilter)
        : state.orders
      return buildSuccessResponse(config, slicePage(filtered, paging.page, paging.pageSize))
    }

    const myOrderMatch = path.match(/^\/student\/orders\/([^/]+)$/)
    if (method === 'GET' && myOrderMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const order = state.orders.find((o) => o.id === myOrderMatch[1])
      if (!order) {
        return buildErrorRejection(config, 404, '订单不存在', { reason: 'NOT_FOUND' })
      }
      return buildSuccessResponse(config, order)
    }

    const cancelMatch = path.match(/^\/student\/orders\/([^/]+)\/cancel$/)
    if (method === 'POST' && cancelMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const order = state.orders.find((o) => o.id === cancelMatch[1])
      const body = parseJsonBody<{ version?: number }>(config.data)
      if (!order) {
        return buildErrorRejection(config, 404, '订单不存在', { reason: 'NOT_FOUND' })
      }
      if (order.state !== 'PENDING_PAYMENT' && order.state !== 'PENDING_PREP') {
        return buildErrorRejection(config, 409, '订单已开始制作或已结束，不可自助取消', {
          reason: 'STATE_CHANGED',
          currentState: order.state,
        })
      }
      if (typeof body.version === 'number' && body.version !== order.version) {
        return buildErrorRejection(config, 409, '订单版本已更新，请刷新后重试', {
          reason: 'VERSION_CONFLICT',
          currentState: order.state,
        })
      }

      // 回补菜单与时段余量
      const totalQty = order.items.reduce((sum, it) => sum + it.quantity, 0)
      for (const item of order.items) {
        const menu = state.menuItems.find((m) => m.id === item.menuItemId)
        if (menu) {
          menu.occupied = Math.max(0, menu.occupied - item.quantity)
          menu.availableQty = Math.max(0, menu.quota - menu.occupied)
        }
      }
      const slot = state.slots.find((s) => s.id === order.slot.id)
      if (slot) {
        slot.occupied = Math.max(0, slot.occupied - totalQty)
        slot.remaining = Math.max(0, slot.quota - slot.occupied)
      }

      const succeededPay = order.payments.find((p) => p.state === 'SUCCEEDED')
      if (succeededPay) {
        order.refunds.push({
          id: `ref-${++state.idSeq}`,
          paymentId: succeededPay.id,
          amountFen: succeededPay.amountFen,
          state: 'PENDING',
        })
      }
      order.state = 'CANCELLED'
      order.version += 1
      return buildSuccessResponse(config, order)
    }

    const payCreateMatch = path.match(/^\/student\/orders\/([^/]+)\/payments$/)
    if (method === 'POST' && payCreateMatch) {
      const auth = guardRoles(config, ['STUDENT'])
      if (!auth.ok) return auth.rejection
      const order = state.orders.find((o) => o.id === payCreateMatch[1])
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
      order.payments.push(attempt)
      order.state = 'PENDING_PREP'
      order.holdUntil = undefined
      order.version += 1

      // 为新支付订单生成对应的计划批次，实时进入后厨 KDS 看板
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
      if (method === 'GET') {
        const serviceDate = params.serviceDate
        if (!isIsoDate(serviceDate)) {
          return buildErrorRejection(config, 400, '缺少或无效的供餐日期 serviceDate', {
            reason: 'INVALID_INPUT',
          })
        }
        return buildSuccessResponse(
          config,
          state.slots.filter((s) => s.stallId === stallId && s.serviceDate === serviceDate),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{
          serviceDate: string
          startAt: string
          endAt: string
          quota: number
          enabled: boolean
        }>(config.data)
        const created: Slot = {
          id: String(++state.idSeq),
          stallId,
          serviceDate: body.serviceDate,
          startAt: body.startAt,
          endAt: body.endAt,
          quota: body.quota,
          occupied: 0,
          remaining: body.quota,
          enabled: body.enabled,
          version: 1,
        }
        state.slots.push(created)
        return buildSuccessResponse(config, created)
      }
    }

    const slotUpdateMatch = path.match(/^\/staff\/stalls\/([^/]+)\/slots\/([^/]+)$/)
    if (method === 'PUT' && slotUpdateMatch) {
      const auth = guardStallAccess(config, slotUpdateMatch[1])
      if (!auth.ok) return auth.rejection
      const target = state.slots.find(
        (s) => s.stallId === slotUpdateMatch[1] && s.id === slotUpdateMatch[2],
      )
      if (!target) return buildErrorRejection(config, 404, '取餐时段不存在', { reason: 'NOT_FOUND' })
      const body = parseJsonBody<{
        startAt: string
        endAt: string
        quota: number
        enabled: boolean
        version: number
      }>(config.data)
      if (!isNonNegativeInt(body.quota) || !isNonNegativeInt(body.version)) {
        return buildErrorRejection(config, 400, '时段配额和版本号必须为非负整数', {
          reason: 'INVALID_INPUT',
        })
      }
      if (body.version !== target.version) {
        return buildErrorRejection(config, 409, '时段版本冲突', { reason: 'VERSION_CONFLICT' })
      }
      // 对齐 openapi-v0.2.0.json：新 quota 小于当前 occupied 或已有占用时改窗口均返回 409 STATE_CHANGED
      if (body.quota < target.occupied) {
        return buildErrorRejection(config, 409, '时段配额不得低于当前已占用份数', {
          reason: 'STATE_CHANGED',
          currentState: `occupied=${target.occupied}`,
        })
      }
      if (
        target.occupied > 0 &&
        (body.startAt !== target.startAt || body.endAt !== target.endAt)
      ) {
        return buildErrorRejection(config, 409, '已有预约占用该时段，禁止修改起止时间', {
          reason: 'STATE_CHANGED',
          currentState: `occupied=${target.occupied}`,
        })
      }
      target.startAt = body.startAt
      target.endAt = body.endAt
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
        return buildSuccessResponse(
          config,
          state.shifts.filter((sh) => stationIds.has(sh.stationId) && sh.serviceDate === serviceDate),
        )
      }
      if (method === 'POST') {
        const body = parseJsonBody<{
          stationId: string
          serviceDate: string
          startAt: string
          endAt: string
        }>(config.data)
        const created: Shift = {
          id: String(++state.idSeq),
          stationId: body.stationId,
          serviceDate: body.serviceDate,
          startAt: body.startAt,
          endAt: body.endAt,
          version: 1,
        }
        state.shifts.push(created)
        return buildSuccessResponse(config, created)
      }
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
      state = createInitialState()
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
