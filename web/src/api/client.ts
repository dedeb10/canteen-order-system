import type { AxiosInstance } from 'axios'
import { ApiError, createHttpClient, ensureCsrfToken, requestData, setCsrfToken } from '@/api/http'
import { createContractMockAdapter } from '@/mocks/contractMock'
import type {
  Account,
  AdminAccount,
  Batch,
  Board,
  Canteen,
  Cart,
  CreateOrder,
  Dish,
  KitchenCard,
  M2OrderState,
  MenuItem,
  Order,
  OrderState,
  Overview,
  PageResult,
  PaymentAttempt,
  PaymentChannel,
  PaymentClientEnv,
  PaymentException,
  PaymentLaunch,
  PickupConfirm,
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
  VariantInput,
} from '@/types/api'
import { clearStudentSessionStorage } from '@/stores/cart'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

/**
 * M1 + M2 阶段 API 与 Mock 分层路由配置：
 * - M1/M2 已交付真实后端接口（认证、公开食堂/档口/菜单、食堂/档口/菜品/工位/每日菜单/账号管理、
 *   以及 M2 学生试算/下单/列表/详情/取消、管理端取餐时段与工位班次增改查）：
 *   全部走主客户端 `http`（`m1Client`）。开发/生产默认关闭 Mock 直连 Spring Boot（/api/v1），
 *   绝不因 `VITE_MOCK_UNIMPLEMENTED` 默认值将 M2 已交付调用转回 `futureClient`。
 * - M3–M4 尚未实现后端的模块（支付、退款、异常资金、KDS 看板/核销、档口全量订单台账、统计概览）：
 *   保留在 `futureHttp` 独立演示客户端，并在页面显式标注演示来源。
 */
// 测试环境强制启用契约 Mock，避免外部 shell 的 VITE_ENABLE_MOCK 环境变量污染测试结果
export const isM1MockEnabled =
  import.meta.env.MODE === 'test' || import.meta.env.VITE_ENABLE_MOCK === 'true'
export const isFutureMockEnabled =
  isM1MockEnabled || import.meta.env.VITE_MOCK_UNIMPLEMENTED !== 'false'

/** 兼容旧引用：表示 M1 核心业务是否处于 Mock 状态 */
export const isMockEnabled = isM1MockEnabled

const mockController = isFutureMockEnabled
  ? createContractMockAdapter({ enforceAuth: isM1MockEnabled })
  : null

/** M1 核心真实 HTTP 客户端（仅在纯前端离线演示 / 测试启用 Mock 适配器） */
export const http = createHttpClient({
  isPrimary: true,
  adapter: isM1MockEnabled ? mockController?.adapter : undefined,
})

/** M2–M4 演示客户端：当 M1 走真实后端且未实现模块仍走 Mock 时，隔离 CSRF 与全局 401/403 钩子 */
export const futureHttp =
  isM1MockEnabled === isFutureMockEnabled
    ? http
    : createHttpClient({
        adapter: isFutureMockEnabled ? mockController?.adapter : undefined,
        suppressGlobalAuthHandlers: isFutureMockEnabled,
      })

export function resetMockState(): void {
  mockController?.reset()
  clearStudentSessionStorage()
  setCsrfToken(null, http)
  if (futureHttp !== http) {
    setCsrfToken(null, futureHttp)
  }
}

export function createApiBundle(m1Client: AxiosInstance, futureClient: AxiosInstance) {
  const authApi = {
    getCsrf: () => ensureCsrfToken(m1Client, true),
    login: async (loginName: string, password: string) => {
      const account = await requestData<Account>(m1Client, {
        method: 'POST',
        url: '/auth/login',
        data: { loginName, password },
        skipUnauthorizedHandler: true,
      })
      // 按契约要求：登录成功后重新获取会话绑定后的 CSRF token
      await ensureCsrfToken(m1Client, true)
      return account
    },
    me: (options?: { silent?: boolean }) =>
      requestData<Account>(m1Client, {
        method: 'GET',
        url: '/auth/me',
        skipUnauthorizedHandler: options?.silent ?? true,
      }),
    logout: async () => {
      const sendLogout = () =>
        requestData<{ loggedOut: boolean }>(m1Client, {
          method: 'POST',
          url: '/auth/logout',
          skipUnauthorizedHandler: true,
          skipForbiddenHandler: true,
        })

      let res: { loggedOut: boolean }
      try {
        res = await sendLogout()
      } catch (err) {
        // CSRF 失效时服务端通常返回 403，允许刷新一次 CSRF Token 后有限重试一次
        if (err instanceof ApiError && err.httpStatus === 403) {
          await ensureCsrfToken(m1Client, true)
          res = await sendLogout()
        } else {
          throw err
        }
      }

      if (!res?.loggedOut) {
        throw new ApiError({
          message: '服务端未确认退出登录状态',
          httpStatus: 500,
          reason: 'STATE_CHANGED',
        })
      }

      // 仅在服务端明确确认注销成功后清空本地 CSRF 缓存
      setCsrfToken(null, m1Client)
      return res
    },
  }

  // M1 真实接口：公开食堂、档口、当日菜单与菜品详情（支持匿名访问）
  const publicApi = {
    listCanteens: () => requestData<Canteen[]>(m1Client, { method: 'GET', url: '/canteens' }),
    listStalls: (canteenId: string) =>
      requestData<Stall[]>(m1Client, { method: 'GET', url: `/canteens/${canteenId}/stalls` }),
    getMenu: (
      stallId: string,
      serviceDate: string,
      filter?: { category?: string; keyword?: string },
    ) =>
      requestData<MenuItem[]>(m1Client, {
        method: 'GET',
        url: `/stalls/${stallId}/menu`,
        params: {
          serviceDate,
          ...(filter?.category && filter.category !== '全部' ? { category: filter.category } : {}),
          ...(filter?.keyword?.trim() ? { keyword: filter.keyword.trim() } : {}),
        },
      }),
    getMenuItem: (menuItemId: string) =>
      requestData<MenuItem>(m1Client, { method: 'GET', url: `/menu-items/${menuItemId}` }),
  }

  // M2 真实接口：学生预约试算、下单、列表、详情与取消（全部走主客户端 m1Client）；M3 支付留待 futureClient
  const studentApi = {
    slotOffers: (cart: Cart, signal?: AbortSignal) =>
      requestData<SlotOffer[]>(m1Client, {
        method: 'POST',
        url: '/student/slot-offers',
        data: cart,
        signal,
      }),
    createOrder: (payload: CreateOrder, idempotencyKey: string) =>
      requestData<Order>(m1Client, {
        method: 'POST',
        url: '/student/orders',
        data: payload,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    myOrders: (
      params?: { page?: number; pageSize?: number; state?: M2OrderState },
      signal?: AbortSignal,
    ) =>
      requestData<PageResult<Order>>(m1Client, {
        method: 'GET',
        url: '/student/orders',
        params,
        signal,
      }),
    getMyOrder: (orderId: string, signal?: AbortSignal) =>
      requestData<Order>(m1Client, {
        method: 'GET',
        url: `/student/orders/${orderId}`,
        signal,
      }),
    cancelMyOrder: (orderId: string, version: number, idempotencyKey: string) =>
      requestData<Order>(m1Client, {
        method: 'POST',
        url: `/student/orders/${orderId}/cancel`,
        data: { version },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    // M3 演示接口（M2 前端页面禁止调用）
    createPayment: (
      orderId: string,
      channel: PaymentChannel,
      idempotencyKey: string,
      clientEnv: PaymentClientEnv = 'MOBILE_BROWSER',
    ) =>
      requestData<PaymentLaunch>(futureClient, {
        method: 'POST',
        url: `/student/orders/${orderId}/payments`,
        data: { channel, clientEnv },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    getPayment: (orderId: string, paymentId: string) =>
      requestData<PaymentAttempt>(futureClient, {
        method: 'GET',
        url: `/student/orders/${orderId}/payments/${paymentId}`,
      }),
  }

  // M4 模块：后厨 KDS 看板、批次开工、备齐与核销
  const kitchenApi = {
    getBoard: (
      stallId: string,
      serviceDate = DEFAULT_SERVICE_DATE,
      signal?: AbortSignal,
      slotId?: string,
    ) =>
      requestData<Board>(futureClient, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/board`,
        params: { serviceDate, ...(slotId ? { slotId } : {}) },
        signal,
      }),
    startBatch: (stallId: string, batchId: string, version: number, idempotencyKey: string) =>
      requestData<Batch>(futureClient, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/batches/${batchId}/start`,
        data: { version },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    markReady: (stallId: string, orderId: string, version: number, idempotencyKey: string) =>
      requestData<KitchenCard>(futureClient, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/orders/${orderId}/ready`,
        data: { version },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    lookupPickup: (stallId: string, code: string) =>
      requestData<PickupMatch>(futureClient, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/pickup/lookup`,
        data: { code },
      }),
    confirmPickup: (stallId: string, payload: PickupConfirm, idempotencyKey: string) =>
      requestData<PickupMatch>(futureClient, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/pickup/confirm`,
        data: payload,
        headers: { 'Idempotency-Key': idempotencyKey },
      }),
    listStaffOrders: (
      stallId: string,
      params?: {
        page?: number
        pageSize?: number
        serviceDate?: string
        state?: OrderState
        orderNo?: string
      },
    ) =>
      requestData<PageResult<StaffOrder>>(futureClient, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/orders`,
        params,
      }),
  }

  const adminApi = {
    // M3/M4 统计
    getOverview: (startDate: string, endDate: string, stallId?: string) =>
      requestData<Overview>(futureClient, {
        method: 'GET',
        url: '/reports/overview',
        params: { startDate, endDate, ...(stallId ? { stallId } : {}) },
      }),

    // M1 真实接口：食堂管理
    listCanteens: () => requestData<Canteen[]>(m1Client, { method: 'GET', url: '/admin/canteens' }),
    createCanteen: (payload: { name: string; enabled: boolean }) =>
      requestData<Canteen>(m1Client, { method: 'POST', url: '/admin/canteens', data: payload }),
    updateCanteen: (id: string, payload: { name: string; enabled: boolean }) =>
      requestData<Canteen>(m1Client, {
        method: 'PUT',
        url: `/admin/canteens/${id}`,
        data: payload,
      }),

    // M1 真实接口：档口管理
    listStalls: (canteenId: string) =>
      requestData<Stall[]>(m1Client, {
        method: 'GET',
        url: `/admin/canteens/${canteenId}/stalls`,
      }),
    createStall: (
      canteenId: string,
      payload: { name: string; pickupLocation: string; enabled: boolean },
    ) =>
      requestData<Stall>(m1Client, {
        method: 'POST',
        url: `/admin/canteens/${canteenId}/stalls`,
        data: payload,
      }),
    updateStall: (
      canteenId: string,
      stallId: string,
      payload: { name: string; pickupLocation: string; enabled: boolean },
    ) =>
      requestData<Stall>(m1Client, {
        method: 'PUT',
        url: `/admin/canteens/${canteenId}/stalls/${stallId}`,
        data: payload,
      }),

    // M1 真实接口：菜品与制作规格管理
    listDishes: (stallId: string) =>
      requestData<Dish[]>(m1Client, { method: 'GET', url: `/staff/stalls/${stallId}/dishes` }),
    createDish: (
      stallId: string,
      payload: {
        name: string
        category: string
        description: string
        imageUrl: string
        variants: Omit<Variant, 'id'>[]
      },
    ) =>
      requestData<Dish>(m1Client, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/dishes`,
        data: payload,
      }),
    updateDish: (
      stallId: string,
      dishId: string,
      payload: {
        name: string
        category: string
        description: string
        imageUrl: string
        variants: VariantInput[]
      },
    ) =>
      requestData<Dish>(m1Client, {
        method: 'PUT',
        url: `/staff/stalls/${stallId}/dishes/${dishId}`,
        data: payload,
      }),

    // M1 真实接口：每日菜单管理
    listMenuItems: (stallId: string, serviceDate: string) =>
      requestData<MenuItem[]>(m1Client, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/menu-items`,
        params: { serviceDate },
      }),
    createMenuItem: (
      stallId: string,
      payload: {
        serviceDate: string
        variantId: string
        unitPriceFen: number
        quota: number
        onSale: boolean
      },
    ) =>
      requestData<MenuItem>(m1Client, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/menu-items`,
        data: payload,
      }),
    updateMenuItem: (
      stallId: string,
      menuItemId: string,
      payload: { unitPriceFen: number; quota: number; onSale: boolean; version: number },
    ) =>
      requestData<MenuItem>(m1Client, {
        method: 'PUT',
        url: `/staff/stalls/${stallId}/menu-items/${menuItemId}`,
        data: payload,
      }),

    // M1 真实接口：档口工位管理（菜品制作规格依赖工位 ID）
    listStations: (stallId: string) =>
      requestData<Station[]>(m1Client, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/stations`,
      }),
    createStation: (stallId: string, payload: { name: string; enabled: boolean }) =>
      requestData<Station>(m1Client, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/stations`,
        data: payload,
      }),
    updateStation: (
      stallId: string,
      stationId: string,
      payload: { name: string; enabled: boolean },
    ) =>
      requestData<Station>(m1Client, {
        method: 'PUT',
        url: `/staff/stalls/${stallId}/stations/${stationId}`,
        data: payload,
      }),

    // M2 真实接口：取餐时段与工位班次维护（六个操作全部走主客户端 m1Client）
    listSlots: (stallId: string, serviceDate: string, signal?: AbortSignal) =>
      requestData<Slot[]>(m1Client, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/slots`,
        params: { serviceDate },
        signal,
      }),
    createSlot: (stallId: string, payload: SlotCreate) =>
      requestData<Slot>(m1Client, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/slots`,
        data: payload,
      }),
    updateSlot: (stallId: string, slotId: string, payload: SlotUpdate) =>
      requestData<Slot>(m1Client, {
        method: 'PUT',
        url: `/staff/stalls/${stallId}/slots/${slotId}`,
        data: payload,
      }),

    listShifts: (stallId: string, serviceDate: string, signal?: AbortSignal) =>
      requestData<Shift[]>(m1Client, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/shifts`,
        params: { serviceDate },
        signal,
      }),
    createShift: (stallId: string, payload: ShiftCreate) =>
      requestData<Shift>(m1Client, {
        method: 'POST',
        url: `/staff/stalls/${stallId}/shifts`,
        data: payload,
      }),
    updateShift: (stallId: string, shiftId: string, payload: ShiftUpdate) =>
      requestData<Shift>(m1Client, {
        method: 'PUT',
        url: `/staff/stalls/${stallId}/shifts/${shiftId}`,
        data: payload,
      }),

    // M3/M4 演示模块：档口订单台账查詢
    listOrders: (
      stallId: string,
      params?: {
        page?: number
        pageSize?: number
        serviceDate?: string
        state?: OrderState
        orderNo?: string
      },
    ) =>
      requestData<PageResult<StaffOrder>>(futureClient, {
        method: 'GET',
        url: `/staff/stalls/${stallId}/orders`,
        params,
      }),

    // M3 模块：异常资金与退款核实
    listPaymentExceptions: (params?: { page?: number; pageSize?: number }) =>
      requestData<PageResult<PaymentException>>(futureClient, {
        method: 'GET',
        url: '/admin/payment-exceptions',
        params,
      }),
    reconcileRefund: (refundId: string, reason: string, idempotencyKey: string) =>
      requestData<Refund>(futureClient, {
        method: 'POST',
        url: `/admin/refunds/${refundId}/reconcile`,
        data: { reason },
        headers: { 'Idempotency-Key': idempotencyKey },
      }),

    // M1 真实接口：账号与档口权限管理（对齐 openapi-v0.3.0 AdminAccount 乐观锁）
    listAccounts: (params?: { page?: number; pageSize?: number }) =>
      requestData<PageResult<AdminAccount>>(m1Client, {
        method: 'GET',
        url: '/admin/accounts',
        params,
      }),
    /**
     * 严格基于现有 GET /admin/accounts 分页拉取全部账号，保留各自快照版本，避免只读第一页造成漏查。
     */
    listAllAccounts: async (pageSize = 100): Promise<AdminAccount[]> => {
      const safeSize = Math.min(100, Math.max(1, Math.trunc(pageSize)))
      const byId = new Map<string, AdminAccount>()
      let page = 1
      const maxPages = 100
      while (page <= maxPages) {
        const res = await adminApi.listAccounts({ page, pageSize: safeSize })
        for (const acc of res.records) {
          byId.set(acc.id, acc)
        }
        if (res.records.length === 0 || byId.size >= res.total || res.records.length < safeSize) {
          break
        }
        page += 1
      }
      return Array.from(byId.values())
    },
    createAccount: (payload: {
      loginName: string
      role: Role
      initialPassword: string
      stallIds: string[]
    }) =>
      requestData<AdminAccount>(m1Client, {
        method: 'POST',
        url: '/admin/accounts',
        data: payload,
      }),
    updateAccount: (
      accountId: string,
      payload: { role: Role; enabled: boolean; stallIds: string[]; version: number },
    ) =>
      requestData<AdminAccount>(m1Client, {
        method: 'PUT',
        url: `/admin/accounts/${accountId}`,
        data: payload,
      }),
  }

  return { authApi, publicApi, studentApi, kitchenApi, adminApi }
}

const defaultApis = createApiBundle(http, futureHttp)
export const authApi = defaultApis.authApi
export const publicApi = defaultApis.publicApi
export const studentApi = defaultApis.studentApi
export const kitchenApi = defaultApis.kitchenApi
export const adminApi = defaultApis.adminApi
