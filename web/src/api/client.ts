import { createHttpClient, ensureCsrfToken, requestData, setCsrfToken } from '@/api/http'
import { createContractMockAdapter } from '@/mocks/contractMock'
import type {
  Account,
  Batch,
  Board,
  Canteen,
  Cart,
  CreateOrder,
  Dish,
  KitchenCard,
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
  Slot,
  SlotOffer,
  StaffOrder,
  Stall,
  Station,
  Variant,
} from '@/types/api'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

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
  getMenu: (stallId: string, serviceDate: string, filter?: { category?: string; keyword?: string }) =>
    requestData<MenuItem[]>(http, {
      method: 'GET',
      url: `/stalls/${stallId}/menu`,
      params: { serviceDate, ...filter },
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
  myOrders: (params?: { page?: number; pageSize?: number; state?: OrderState }) =>
    requestData<PageResult<Order>>(http, {
      method: 'GET',
      url: '/student/orders',
      params,
    }),
  getMyOrder: (orderId: string) =>
    requestData<Order>(http, { method: 'GET', url: `/student/orders/${orderId}` }),
  cancelMyOrder: (orderId: string, version: number, idempotencyKey: string) =>
    requestData<Order>(http, {
      method: 'POST',
      url: `/student/orders/${orderId}/cancel`,
      data: { version },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  createPayment: (
    orderId: string,
    channel: PaymentChannel,
    idempotencyKey: string,
    clientEnv: PaymentClientEnv = 'MOBILE_BROWSER',
  ) =>
    requestData<PaymentLaunch>(http, {
      method: 'POST',
      url: `/student/orders/${orderId}/payments`,
      data: { channel, clientEnv },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  getPayment: (orderId: string, paymentId: string) =>
    requestData<PaymentAttempt>(http, {
      method: 'GET',
      url: `/student/orders/${orderId}/payments/${paymentId}`,
    }),
}

export const kitchenApi = {
  getBoard: (stallId: string, serviceDate = DEFAULT_SERVICE_DATE, signal?: AbortSignal, slotId?: string) =>
    requestData<Board>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/board`,
      params: { serviceDate, ...(slotId ? { slotId } : {}) },
      signal,
    }),
  startBatch: (stallId: string, batchId: string, version: number, idempotencyKey: string) =>
    requestData<Batch>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/batches/${batchId}/start`,
      data: { version },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  markReady: (stallId: string, orderId: string, version: number, idempotencyKey: string) =>
    requestData<KitchenCard>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/orders/${orderId}/ready`,
      data: { version },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  lookupPickup: (stallId: string, code: string) =>
    requestData<PickupMatch>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/pickup/lookup`,
      data: { code },
    }),
  confirmPickup: (stallId: string, payload: PickupConfirm, idempotencyKey: string) =>
    requestData<PickupMatch>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/pickup/confirm`,
      data: payload,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  listStaffOrders: (
    stallId: string,
    params?: { page?: number; pageSize?: number; serviceDate?: string; state?: OrderState; orderNo?: string },
  ) =>
    requestData<PageResult<StaffOrder>>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/orders`,
      params,
    }),
}

export const adminApi = {
  getOverview: (startDate: string, endDate: string, stallId?: string) =>
    requestData<Overview>(http, {
      method: 'GET',
      url: '/reports/overview',
      params: { startDate, endDate, ...(stallId ? { stallId } : {}) },
    }),
  listCanteens: () => requestData<Canteen[]>(http, { method: 'GET', url: '/admin/canteens' }),
  createCanteen: (payload: { name: string; enabled: boolean }) =>
    requestData<Canteen>(http, { method: 'POST', url: '/admin/canteens', data: payload }),
  updateCanteen: (id: string, payload: { name: string; enabled: boolean }) =>
    requestData<Canteen>(http, { method: 'PUT', url: `/admin/canteens/${id}`, data: payload }),

  listStalls: (canteenId: string) =>
    requestData<Stall[]>(http, { method: 'GET', url: `/admin/canteens/${canteenId}/stalls` }),
  createStall: (canteenId: string, payload: { name: string; pickupLocation: string; enabled: boolean }) =>
    requestData<Stall>(http, {
      method: 'POST',
      url: `/admin/canteens/${canteenId}/stalls`,
      data: payload,
    }),
  updateStall: (
    canteenId: string,
    stallId: string,
    payload: { name: string; pickupLocation: string; enabled: boolean },
  ) =>
    requestData<Stall>(http, {
      method: 'PUT',
      url: `/admin/canteens/${canteenId}/stalls/${stallId}`,
      data: payload,
    }),

  listDishes: (stallId: string) =>
    requestData<Dish[]>(http, { method: 'GET', url: `/staff/stalls/${stallId}/dishes` }),
  createDish: (
    stallId: string,
    payload: { name: string; category: string; description: string; imageUrl: string; variants: Omit<Variant, 'id'>[] },
  ) =>
    requestData<Dish>(http, { method: 'POST', url: `/staff/stalls/${stallId}/dishes`, data: payload }),
  updateDish: (
    stallId: string,
    dishId: string,
    payload: { name: string; category: string; description: string; imageUrl: string; variants: Variant[] },
  ) =>
    requestData<Dish>(http, {
      method: 'PUT',
      url: `/staff/stalls/${stallId}/dishes/${dishId}`,
      data: payload,
    }),

  listMenuItems: (stallId: string, serviceDate: string) =>
    requestData<MenuItem[]>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/menu-items`,
      params: { serviceDate },
    }),
  createMenuItem: (
    stallId: string,
    payload: { serviceDate: string; variantId: string; unitPriceFen: number; quota: number; onSale: boolean },
  ) =>
    requestData<MenuItem>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/menu-items`,
      data: payload,
    }),
  updateMenuItem: (
    stallId: string,
    menuItemId: string,
    payload: { unitPriceFen: number; quota: number; onSale: boolean; version: number },
  ) =>
    requestData<MenuItem>(http, {
      method: 'PUT',
      url: `/staff/stalls/${stallId}/menu-items/${menuItemId}`,
      data: payload,
    }),

  listSlots: (stallId: string, serviceDate: string) =>
    requestData<Slot[]>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/slots`,
      params: { serviceDate },
    }),
  createSlot: (
    stallId: string,
    payload: { serviceDate: string; startAt: string; endAt: string; quota: number; enabled: boolean },
  ) =>
    requestData<Slot>(http, { method: 'POST', url: `/staff/stalls/${stallId}/slots`, data: payload }),
  updateSlot: (
    stallId: string,
    slotId: string,
    payload: { startAt: string; endAt: string; quota: number; enabled: boolean; version: number },
  ) =>
    requestData<Slot>(http, {
      method: 'PUT',
      url: `/staff/stalls/${stallId}/slots/${slotId}`,
      data: payload,
    }),

  listStations: (stallId: string) =>
    requestData<Station[]>(http, { method: 'GET', url: `/staff/stalls/${stallId}/stations` }),
  createStation: (stallId: string, payload: { name: string; enabled: boolean }) =>
    requestData<Station>(http, {
      method: 'POST',
      url: `/staff/stalls/${stallId}/stations`,
      data: payload,
    }),
  updateStation: (stallId: string, stationId: string, payload: { name: string; enabled: boolean }) =>
    requestData<Station>(http, {
      method: 'PUT',
      url: `/staff/stalls/${stallId}/stations/${stationId}`,
      data: payload,
    }),

  listShifts: (stallId: string, serviceDate: string) =>
    requestData<Shift[]>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/shifts`,
      params: { serviceDate },
    }),
  createShift: (
    stallId: string,
    payload: { stationId: string; serviceDate: string; startAt: string; endAt: string },
  ) =>
    requestData<Shift>(http, { method: 'POST', url: `/staff/stalls/${stallId}/shifts`, data: payload }),

  listOrders: (
    stallId: string,
    params?: { page?: number; pageSize?: number; serviceDate?: string; state?: OrderState; orderNo?: string },
  ) =>
    requestData<PageResult<StaffOrder>>(http, {
      method: 'GET',
      url: `/staff/stalls/${stallId}/orders`,
      params,
    }),

  listPaymentExceptions: (params?: { page?: number; pageSize?: number }) =>
    requestData<PageResult<PaymentException>>(http, {
      method: 'GET',
      url: '/admin/payment-exceptions',
      params,
    }),
  reconcileRefund: (refundId: string, reason: string, idempotencyKey: string) =>
    requestData<Refund>(http, {
      method: 'POST',
      url: `/admin/refunds/${refundId}/reconcile`,
      data: { reason },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  listAccounts: (params?: { page?: number; pageSize?: number }) =>
    requestData<PageResult<Account>>(http, {
      method: 'GET',
      url: '/admin/accounts',
      params,
    }),
  createAccount: (payload: {
    loginName: string
    role: Role
    initialPassword: string
    stallIds: string[]
  }) =>
    requestData<Account>(http, {
      method: 'POST',
      url: '/admin/accounts',
      data: payload,
    }),
  updateAccount: (
    accountId: string,
    payload: { role: Role; enabled: boolean; stallIds: string[] },
  ) =>
    requestData<Account>(http, {
      method: 'PUT',
      url: `/admin/accounts/${accountId}`,
      data: payload,
    }),
}
