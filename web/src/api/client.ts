import { createHttpClient, ensureCsrfToken, requestData, setCsrfToken } from '@/api/http'
import { createContractMockAdapter } from '@/mocks/contractMock'
import type {
  Account,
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
  SlotOffer,
  Stall,
} from '@/types/api'

// 仅当 VITE_ENABLE_MOCK 显式为 'false' 时走真实后端，M0 默认启用契约 Mock 以便独立演示与验证
export const isMockEnabled = import.meta.env.VITE_ENABLE_MOCK !== 'false'

const mockController = isMockEnabled ? createContractMockAdapter() : null

export const http = createHttpClient({
  adapter: mockController?.adapter,
})

export function resetMockState(): void {
  mockController?.reset()
  setCsrfToken(null)
}

export const authApi = {
  getCsrf: () => ensureCsrfToken(http, true),
  login: async (loginName: string, password: string) => {
    const account = await requestData<Account>(http, {
      method: 'POST',
      url: '/auth/login',
      data: { loginName, password },
    })
    // 按契约要求：登录成功后重新获取会话绑定后的 CSRF token
    await ensureCsrfToken(http, true)
    return account
  },
  me: () => requestData<Account>(http, { method: 'GET', url: '/auth/me' }),
  logout: async () => {
    const result = await requestData<{ loggedOut: boolean }>(http, {
      method: 'POST',
      url: '/auth/logout',
    })
    setCsrfToken(null)
    return result
  },
}

export const publicApi = {
  listCanteens: () => requestData<Canteen[]>(http, { method: 'GET', url: '/canteens' }),
  listStalls: (canteenId: string) =>
    requestData<Stall[]>(http, { method: 'GET', url: `/canteens/${canteenId}/stalls` }),
  getMenu: (stallId: string, serviceDate: string) =>
    requestData<MenuItem[]>(http, {
      method: 'GET',
      url: `/stalls/${stallId}/menu`,
      params: { serviceDate },
    }),
  getMenuItem: (menuItemId: string) =>
    requestData<MenuItem>(http, { method: 'GET', url: `/menu-items/${menuItemId}` }),
}

export const studentApi = {
  slotOffers: (cart: Cart) =>
    requestData<SlotOffer[]>(http, {
      method: 'POST',
      url: '/student/slot-offers',
      data: cart,
    }),
  createOrder: (payload: CreateOrder, idempotencyKey: string) =>
    requestData<Order>(http, {
      method: 'POST',
      url: '/student/orders',
      data: payload,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  myOrders: () => requestData<PageResult<Order>>(http, { method: 'GET', url: '/student/orders' }),
}

export const kitchenApi = {
  getBoard: (stallId: string, signal?: AbortSignal) =>
    requestData<Board>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/board`,
      signal,
    }),
  startBatch: (stallId: string, batchId: string, version: number, idempotencyKey: string) =>
    requestData<Batch>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/batches/${batchId}/start`,
      data: { version },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
}

export const adminApi = {
  getOverview: (rangeStart: string, rangeEnd: string) =>
    requestData<Overview>(http, {
      method: 'GET',
      url: '/reports/overview',
      params: { rangeStart, rangeEnd },
    }),
  listPaymentExceptions: () =>
    requestData<PageResult<PaymentException>>(http, {
      method: 'GET',
      url: '/admin/payment-exceptions',
    }),
}
