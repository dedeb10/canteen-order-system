import { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import type {
  Account,
  ApiEnvelope,
  ApiErrorData,
  Batch,
  Board,
  Canteen,
  Cart,
  CreateOrder,
  MenuItem,
  Order,
  Overview,
  PageResult,
  PaymentException,
  Slot,
  SlotOffer,
  Stall,
} from '@/types/api'

/**
 * 基于 docs/api/openapi-v0.2.0.json 的前端契约 Mock 适配器。
 * - 默认与后端共享样例 ID：stallId="7"、slotId="31"/"32"、menuItemId="81"（1200 分 × 2 = 2400 分）。
 * - 严格按契约返回 code=1 / code=0 + data.reason + HTTP 400/401/403/404/409。
 */

const SERVICE_DATE = '2026-12-07'

const MOCK_ACCOUNTS: Record<string, Account> = {
  student01: { id: '1001', loginName: 'student01', role: 'STUDENT', stallIds: [], enabled: true },
  staff01: { id: '2001', loginName: 'staff01', role: 'STAFF', stallIds: ['7'], enabled: true },
  admin01: { id: '3001', loginName: 'admin01', role: 'ADMIN', stallIds: [], enabled: true },
}

const MOCK_CANTEENS: Canteen[] = [
  { id: '1', name: '第一食堂', enabled: true },
  { id: '2', name: '第二食堂', enabled: true },
]

const MOCK_STALLS: Stall[] = [
  { id: '7', canteenId: '1', name: '川湘小炒档', pickupLocation: '一食堂二楼 7 号窗', enabled: true },
  { id: '8', canteenId: '1', name: '广式烧腊档', pickupLocation: '一食堂二楼 8 号窗', enabled: true },
  { id: '9', canteenId: '2', name: '兰州拉面档', pickupLocation: '二食堂一楼 3 号窗', enabled: true },
]

const MOCK_MENU_ITEMS: MenuItem[] = [
  {
    id: '81',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    dishId: '41',
    variantId: '61',
    name: '原味蛋炒饭',
    specLabel: '标准份',
    category: '主食炒饭',
    imageUrl: '',
    description: '现炒鸡蛋配葱花米饭，支持同工位跨单合批（每锅 4 份 / 6 分钟）',
    unitPriceFen: 1200,
    quota: 60,
    occupied: 12,
    availableQty: 48,
    onSale: true,
    version: 3,
  },
  {
    id: '82',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    dishId: '42',
    variantId: '62',
    name: '番茄鸡蛋汤',
    specLabel: '常规碗',
    category: '汤品',
    imageUrl: '',
    description: '汤档并行制作（每批 3 分钟），整单须全部关联批次开工后方可标备好',
    unitPriceFen: 500,
    quota: 80,
    occupied: 18,
    availableQty: 62,
    onSale: true,
    version: 2,
  },
  {
    id: '83',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    dishId: '43',
    variantId: '63',
    name: '宫保鸡丁盖饭',
    specLabel: '微辣',
    category: '盖浇饭',
    imageUrl: '',
    description: '当日已售罄样例，用于验收移动端售罄禁用提示',
    unitPriceFen: 1500,
    quota: 30,
    occupied: 30,
    availableQty: 0,
    onSale: true,
    version: 5,
  },
]

const MOCK_SLOTS: Slot[] = [
  {
    id: '31',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    startAt: `${SERVICE_DATE}T12:00:00+08:00`,
    endAt: `${SERVICE_DATE}T12:15:00+08:00`,
    quota: 40,
    occupied: 16,
    availableQty: 24,
    enabled: true,
    version: 1,
  },
  {
    id: '32',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    startAt: `${SERVICE_DATE}T12:15:00+08:00`,
    endAt: `${SERVICE_DATE}T12:30:00+08:00`,
    quota: 40,
    occupied: 8,
    availableQty: 32,
    enabled: true,
    version: 1,
  },
  {
    id: '33',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    startAt: `${SERVICE_DATE}T12:30:00+08:00`,
    endAt: `${SERVICE_DATE}T12:45:00+08:00`,
    quota: 40,
    occupied: 20,
    availableQty: 20,
    enabled: true,
    version: 1,
  },
  {
    id: '34',
    stallId: '7',
    serviceDate: SERVICE_DATE,
    startAt: `${SERVICE_DATE}T12:45:00+08:00`,
    endAt: `${SERVICE_DATE}T13:00:00+08:00`,
    quota: 40,
    occupied: 40,
    availableQty: 0,
    enabled: true,
    version: 1,
  },
]

interface MockState {
  csrfSeq: number
  currentToken: string | null
  currentAccount: Account | null
  orders: Order[]
  batches: Batch[]
  idempotencyMap: Map<string, { fingerprint: string; order: Order }>
}

function createInitialState(): MockState {
  const initialOrders: Order[] = [
    {
      id: '9001',
      orderNo: 'CO202612070001',
      stallId: '7',
      stallName: '川湘小炒档',
      pickupLocation: '一食堂二楼 7 号窗',
      slot: MOCK_SLOTS[0],
      items: [
        {
          id: '9101',
          menuItemId: '81',
          variantId: '61',
          name: '原味蛋炒饭',
          specLabel: '标准份',
          unitPriceFen: 1200,
          quantity: 2,
        },
      ],
      totalFen: 2400,
      state: 'READY',
      delayed: false,
      pickupOverdue: false,
      version: 4,
      pickupCode: '482916',
      createdAt: `${SERVICE_DATE}T11:35:00+08:00`,
      paidAt: `${SERVICE_DATE}T11:36:10+08:00`,
      readyAt: `${SERVICE_DATE}T11:59:12+08:00`,
    },
  ]

  const initialBatches: Batch[] = [
    {
      id: '501',
      stationId: '11',
      stationName: '炒制 1 号工位',
      slotId: '31',
      dishId: '41',
      dishName: '原味蛋炒饭',
      variantId: '61',
      specLabel: '标准份',
      planStart: `${SERVICE_DATE}T11:54:00+08:00`,
      planEnd: `${SERVICE_DATE}T12:00:00+08:00`,
      delayed: false,
      paidQty: 4,
      heldQty: 0,
      state: 'PLANNED',
      paidOrderIds: ['9002', '9003'],
      version: 1,
    },
    {
      id: '502',
      stationId: '12',
      stationName: '汤档工位',
      slotId: '31',
      dishId: '42',
      dishName: '番茄鸡蛋汤',
      variantId: '62',
      specLabel: '常规碗',
      planStart: `${SERVICE_DATE}T11:57:00+08:00`,
      planEnd: `${SERVICE_DATE}T12:00:00+08:00`,
      delayed: true,
      paidQty: 1,
      heldQty: 1,
      state: 'PLANNED',
      paidOrderIds: ['9002'],
      version: 1,
    },
  ]

  return {
    csrfSeq: 1,
    currentToken: null,
    currentAccount: MOCK_ACCOUNTS.student01,
    orders: initialOrders,
    batches: initialBatches,
    idempotencyMap: new Map(),
  }
}

function buildSuccessResponse<T>(
  config: InternalAxiosRequestConfig,
  data: T,
  msg = 'ok',
): AxiosResponse<ApiEnvelope<T>> {
  return {
    data: { code: 1, msg, data },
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

function hasDuplicateMenuItemIds(items: Array<{ menuItemId: string }>): boolean {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.menuItemId)) return true
    seen.add(item.menuItemId)
  }
  return false
}

export function createContractMockAdapter(): {
  adapter: AxiosAdapter
  reset: () => void
} {
  let state = createInitialState()

  const adapter: AxiosAdapter = async (config) => {
    const method = (config.method || 'GET').toUpperCase()
    const path = normalizePath(config.url, config.baseURL)

    // 非 GET/HEAD 请求强制校验 X-CSRF-Token（对齐 openapi-v0.2.0.json）
    if (method !== 'GET' && method !== 'HEAD') {
      const csrfHeader = config.headers?.get?.('X-CSRF-Token') ?? (config.headers as Record<string, unknown>)?.['X-CSRF-Token']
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
      const matched = body.loginName ? MOCK_ACCOUNTS[body.loginName] : undefined
      if (!matched || !body.password) {
        return buildErrorRejection(config, 401, '账号或密码错误', { reason: 'LOGIN_REQUIRED' })
      }
      state.currentAccount = matched
      return buildSuccessResponse(config, matched)
    }

    if (method === 'GET' && path === '/auth/me') {
      if (!state.currentAccount) {
        return buildErrorRejection(config, 401, '未登录或会话已失效', { reason: 'LOGIN_REQUIRED' })
      }
      return buildSuccessResponse(config, state.currentAccount)
    }

    if (method === 'POST' && path === '/auth/logout') {
      state.currentAccount = null
      state.currentToken = null
      return buildSuccessResponse(config, { loggedOut: true })
    }

    // 2. 公开浏览（匿名可访问）
    if (method === 'GET' && path === '/canteens') {
      return buildSuccessResponse(config, MOCK_CANTEENS)
    }

    const stallsMatch = path.match(/^\/canteens\/([^/]+)\/stalls$/)
    if (method === 'GET' && stallsMatch) {
      const canteenId = stallsMatch[1]
      return buildSuccessResponse(
        config,
        MOCK_STALLS.filter((s) => s.canteenId === canteenId),
      )
    }

    const menuMatch = path.match(/^\/stalls\/([^/]+)\/menu$/)
    if (method === 'GET' && menuMatch) {
      const stallId = menuMatch[1]
      return buildSuccessResponse(
        config,
        MOCK_MENU_ITEMS.filter((m) => m.stallId === stallId),
      )
    }

    const menuItemMatch = path.match(/^\/menu-items\/([^/]+)$/)
    if (method === 'GET' && menuItemMatch) {
      const item = MOCK_MENU_ITEMS.find((m) => m.id === menuItemMatch[1])
      if (!item) {
        return buildErrorRejection(config, 404, '菜单项不存在', { reason: 'NOT_FOUND' })
      }
      return buildSuccessResponse(config, item)
    }

    // 3. 学生试算时段与下单
    if (method === 'POST' && path === '/student/slot-offers') {
      const body = parseJsonBody<Cart>(config.data)
      if (!body.items?.length || hasDuplicateMenuItemIds(body.items)) {
        return buildErrorRejection(config, 400, 'items 中不得包含重复的 menuItemId', {
          reason: 'INVALID_INPUT',
        })
      }
      const offers: SlotOffer[] = MOCK_SLOTS.map((slot) => {
        if (slot.id === '33') {
          return { slot, canBook: false, reasonCode: 'NO_PLAN' }
        }
        if (slot.id === '34') {
          return { slot, canBook: false, reasonCode: 'SLOT_FULL' }
        }
        return { slot, canBook: true }
      })
      return buildSuccessResponse(config, offers)
    }

    if (method === 'POST' && path === '/student/orders') {
      const body = parseJsonBody<CreateOrder>(config.data)
      if (!body.items?.length || hasDuplicateMenuItemIds(body.items)) {
        return buildErrorRejection(config, 400, 'items 中不得包含重复的 menuItemId', {
          reason: 'INVALID_INPUT',
        })
      }

      const idempKey = String(
        config.headers?.get?.('Idempotency-Key') ??
          (config.headers as Record<string, unknown>)?.['Idempotency-Key'] ??
          '',
      )
      if (!idempKey) {
        return buildErrorRejection(config, 400, '缺少 Idempotency-Key 请求头', {
          reason: 'INVALID_INPUT',
        })
      }

      const fingerprint = JSON.stringify(body)
      const cached = state.idempotencyMap.get(idempKey)
      if (cached) {
        if (cached.fingerprint === fingerprint) {
          return buildSuccessResponse(config, cached.order)
        }
        return buildErrorRejection(config, 409, '相同幂等键提交了不同请求内容', {
          reason: 'KEY_REUSED',
        })
      }

      if (body.slotId === '33') {
        return buildErrorRejection(config, 409, '当前时段的炒制工位已排满', {
          reason: 'NO_PLAN',
          alternativeSlotIds: ['32'],
        })
      }
      if (body.slotId === '34') {
        return buildErrorRejection(config, 409, '当前取餐时段名额已满', {
          reason: 'SLOT_FULL',
          alternativeSlotIds: ['31', '32'],
        })
      }

      let totalFen = 0
      const orderItems = []
      for (const reqItem of body.items) {
        const menu = MOCK_MENU_ITEMS.find((m) => m.id === reqItem.menuItemId)
        if (!menu || !menu.onSale || menu.availableQty < reqItem.quantity) {
          return buildErrorRejection(config, 409, '所选菜品余量不足或已停售', {
            reason: 'MENU_UNAVAILABLE',
          })
        }
        if (reqItem.expectedUnitPriceFen !== menu.unitPriceFen) {
          return buildErrorRejection(config, 409, '菜品价格已变化，请重新确认', {
            reason: 'PRICE_CHANGED',
          })
        }
        totalFen += menu.unitPriceFen * reqItem.quantity
        orderItems.push({
          id: `oi-${Date.now()}-${menu.id}`,
          menuItemId: menu.id,
          variantId: menu.variantId,
          name: menu.name,
          specLabel: menu.specLabel,
          unitPriceFen: menu.unitPriceFen,
          quantity: reqItem.quantity,
        })
      }

      const slot = MOCK_SLOTS.find((s) => s.id === body.slotId) ?? MOCK_SLOTS[0]
      const stall = MOCK_STALLS.find((s) => s.id === body.stallId) ?? MOCK_STALLS[0]
      const created: Order = {
        id: String(9010 + state.orders.length),
        orderNo: `CO20261207${String(state.orders.length + 10).padStart(4, '0')}`,
        stallId: stall.id,
        stallName: stall.name,
        pickupLocation: stall.pickupLocation,
        slot,
        items: orderItems,
        totalFen,
        state: 'PENDING_PAYMENT',
        delayed: false,
        pickupOverdue: false,
        version: 1,
        holdUntil: `${SERVICE_DATE}T11:50:00+08:00`,
        createdAt: `${SERVICE_DATE}T11:45:00+08:00`,
      }

      state.orders.unshift(created)
      state.idempotencyMap.set(idempKey, { fingerprint, order: created })
      return buildSuccessResponse(config, created)
    }

    if (method === 'GET' && path === '/student/orders') {
      const page: PageResult<Order> = {
        total: state.orders.length,
        records: state.orders,
      }
      return buildSuccessResponse(config, page)
    }

    // 4. 后厨看板与批次开工
    const boardMatch = path.match(/^\/staff\/stalls\/([^/]+)\/board$/)
    if (method === 'GET' && boardMatch) {
      const stallId = boardMatch[1]
      const board: Board = {
        stallId,
        serverTime: `${SERVICE_DATE}T11:55:20+08:00`,
        pending: [
          {
            id: '9002',
            orderNo: 'CO202612070002',
            slot: MOCK_SLOTS[0],
            items: [
              {
                id: '9102',
                menuItemId: '81',
                variantId: '61',
                name: '原味蛋炒饭',
                specLabel: '标准份',
                unitPriceFen: 1200,
                quantity: 2,
              },
              {
                id: '9103',
                menuItemId: '82',
                variantId: '62',
                name: '番茄鸡蛋汤',
                specLabel: '常规碗',
                unitPriceFen: 500,
                quantity: 1,
              },
            ],
            state: 'PENDING_PREP',
            delayed: false,
            pickupOverdue: false,
            version: 2,
            paidAt: `${SERVICE_DATE}T11:40:00+08:00`,
            planStart: `${SERVICE_DATE}T11:54:00+08:00`,
          },
        ],
        preparing: [
          {
            id: '9003',
            orderNo: 'CO202612070003',
            slot: MOCK_SLOTS[0],
            items: [
              {
                id: '9104',
                menuItemId: '81',
                variantId: '61',
                name: '原味蛋炒饭',
                specLabel: '标准份',
                unitPriceFen: 1200,
                quantity: 2,
              },
            ],
            state: 'PREPARING',
            delayed: true,
            pickupOverdue: false,
            version: 3,
            paidAt: `${SERVICE_DATE}T11:38:00+08:00`,
            planStart: `${SERVICE_DATE}T11:50:00+08:00`,
            startedAt: `${SERVICE_DATE}T11:53:10+08:00`,
          },
        ],
        ready: [
          {
            id: '9001',
            orderNo: 'CO202612070001',
            slot: MOCK_SLOTS[0],
            items: [
              {
                id: '9101',
                menuItemId: '81',
                variantId: '61',
                name: '原味蛋炒饭',
                specLabel: '标准份',
                unitPriceFen: 1200,
                quantity: 2,
              },
            ],
            state: 'READY',
            delayed: false,
            pickupOverdue: true,
            version: 4,
            paidAt: `${SERVICE_DATE}T11:36:10+08:00`,
            readyAt: `${SERVICE_DATE}T11:54:05+08:00`,
          },
        ],
        counts: { pending: 1, preparing: 1, ready: 1 },
        dishSummary: [
          {
            dishId: '41',
            dishName: '原味蛋炒饭',
            variantId: '61',
            specLabel: '标准份',
            pendingQty: 2,
            preparingQty: 2,
          },
          {
            dishId: '42',
            dishName: '番茄鸡蛋汤',
            variantId: '62',
            specLabel: '常规碗',
            pendingQty: 1,
            preparingQty: 0,
          },
        ],
        batches: state.batches,
      }
      return buildSuccessResponse(config, board)
    }

    const startBatchMatch = path.match(/^\/staff\/stalls\/([^/]+)\/batches\/([^/]+)\/start$/)
    if (method === 'POST' && startBatchMatch) {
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
      batch.state = 'STARTED'
      batch.startedAt = `${SERVICE_DATE}T11:55:25+08:00`
      batch.version += 1
      return buildSuccessResponse(config, batch)
    }

    // 5. 管理端总览与异常资金
    if (method === 'GET' && path === '/reports/overview') {
      const overview: Overview = {
        total: {
          bookedPortions: 128,
          pickedUpPortions: 96,
          paidFen: 168400,
          refundedFen: 3600,
          netFen: 164800,
        },
        byStall: [
          {
            stallId: '7',
            values: {
              bookedPortions: 76,
              pickedUpPortions: 58,
              paidFen: 98400,
              refundedFen: 2400,
              netFen: 96000,
            },
          },
          {
            stallId: '8',
            values: {
              bookedPortions: 52,
              pickedUpPortions: 38,
              paidFen: 70000,
              refundedFen: 1200,
              netFen: 68800,
            },
          },
        ],
        rangeStart: SERVICE_DATE,
        rangeEnd: SERVICE_DATE,
      }
      return buildSuccessResponse(config, overview)
    }

    if (method === 'GET' && path === '/admin/payment-exceptions') {
      const exceptions: PageResult<PaymentException> = {
        total: 1,
        records: [
          {
            orderId: '9008',
            orderNo: 'CO202612070008',
            stallId: '7',
            stallName: '川湘小炒档',
            paymentId: 'pay-7001',
            channel: 'WECHAT',
            amountFen: 2400,
            paymentState: 'SUCCEEDED',
            reason: '双渠道重复扣款，待原路退回多余款项',
            refundId: 'ref-8001',
            refundState: 'PENDING',
            occurredAt: `${SERVICE_DATE}T11:42:18+08:00`,
          },
        ],
      }
      return buildSuccessResponse(config, exceptions)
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
  }
}
