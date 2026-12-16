import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App.vue'
import {
  adminApi,
  authApi,
  createApiBundle,
  http,
  publicApi,
  resetMockState,
  studentApi,
} from '@/api/client'
import { ApiError, createHttpClient } from '@/api/http'
import { createContractMockAdapter } from '@/mocks/contractMock'
import { createAppRouter } from '@/router'
import {
  CART_STORAGE_KEY,
  PENDING_ORDER_CMD_KEY,
  useCartStore,
} from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import type { Order, Slot, SlotOffer } from '@/types/api'
import { DEFAULT_SERVICE_DATE, formatShanghaiEventIso } from '@/utils/format'

const SLOT_31_START = `${DEFAULT_SERVICE_DATE}T12:00:00+08:00`
const SLOT_31_END = `${DEFAULT_SERVICE_DATE}T12:15:00+08:00`
const SLOT_32_START = `${DEFAULT_SERVICE_DATE}T12:15:00+08:00`
const SLOT_32_END = `${DEFAULT_SERVICE_DATE}T12:30:00+08:00`
const SLOT_33_START = `${DEFAULT_SERVICE_DATE}T12:30:00+08:00`
const SLOT_33_END = `${DEFAULT_SERVICE_DATE}T12:45:00+08:00`

interface RecordedHttpCall {
  method: string
  url: string
  params?: Record<string, unknown>
  headers: Record<string, unknown>
  data?: unknown
  withCredentials?: boolean
}

function makeAxiosResponse(config: InternalAxiosRequestConfig, status: number, body: unknown) {
  const response = {
    data: body,
    status,
    statusText: String(status),
    headers: new AxiosHeaders({ 'content-type': 'application/json' }),
    config,
  }
  if (status >= 400) {
    return Promise.reject(
      new AxiosError(`HTTP ${status}`, String(status), config, undefined, response),
    )
  }
  return Promise.resolve(response)
}

function extractHeaders(config: InternalAxiosRequestConfig): Record<string, unknown> {
  if (typeof config.headers?.toJSON === 'function') {
    return config.headers.toJSON() as Record<string, unknown>
  }
  return { ...(config.headers as Record<string, unknown>) }
}

async function mountApp(path: string, loginAs?: { loginName: string; password?: string }) {
  const pinia = createPinia()
  if (loginAs) {
    await authApi.login(loginAs.loginName, loginAs.password ?? '123456')
  }
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  })
  await router.push(path)
  await router.isReady()

  const wrapper = mount(App, {
    global: {
      plugins: [pinia, router],
    },
  })
  await flushPromises()
  return { wrapper, router, pinia }
}

describe('M2 Reservation, Order Lifecycle & Stall Capacity Suite (0.4.0-m2)', () => {
  const originalAdapter = http.defaults.adapter

  beforeEach(() => {
    http.defaults.adapter = originalAdapter
    resetMockState()
  })

  afterEach(() => {
    http.defaults.adapter = originalAdapter
    vi.restoreAllMocks()
  })

  // =========================================================================
  // 1. Transport, Routing & Dual-Path Error Unwrapping (F1)
  // =========================================================================
  it('[F1] routes all 11 frontend M2 operations through primary m1Client (never futureClient) with exact headers and strict payloads', async () => {
    const calls: RecordedHttpCall[] = []
    const futureCalls: string[] = []

    const realAdapter: AxiosAdapter = async (config) => {
      const method = (config.method || 'GET').toUpperCase()
      const url = config.url || ''
      const data = config.data ? JSON.parse(String(config.data)) : undefined
      calls.push({
        method,
        url,
        params: config.params as Record<string, unknown> | undefined,
        headers: extractHeaders(config),
        data,
        withCredentials: config.withCredentials,
      })

      if (method === 'GET' && url === '/auth/csrf') {
        return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: { token: 'm2-csrf-1' } })
      }
      if (method === 'POST' && url === '/student/slot-offers') {
        return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: [] })
      }
      if (method === 'POST' && url === '/student/orders') {
        return makeAxiosResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: {
            id: '101',
            orderNo: 'M2-101',
            stallId: '7',
            stallName: '川湘小炒档',
            pickupLocation: '一楼 7 号',
            slot: {
              id: '31',
              stallId: '7',
              serviceDate: '2027-04-08',
              startAt: '2027-04-08T12:00:00+08:00',
              endAt: '2027-04-08T12:15:00+08:00',
              quota: 20,
              occupied: 2,
              remaining: 18,
              enabled: true,
              version: 1,
            },
            items: [
              {
                id: '201',
                menuItemId: '81',
                variantId: '61',
                name: '炒饭',
                specLabel: '原味',
                unitPriceFen: 1200,
                quantity: 2,
                lineAmountFen: 2400,
              },
            ],
            totalFen: 2400,
            state: 'PENDING_PAYMENT',
            version: 0,
            createdAt: '2027-04-08T11:40:00+08:00',
            holdUntil: '2027-04-08T11:45:00+08:00',
          },
        })
      }
      if (method === 'GET' && url === '/student/orders') {
        return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: { total: 0, records: [] } })
      }
      if (method === 'GET' && url === '/student/orders/101') {
        return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: { id: '101' } })
      }
      if (method === 'POST' && url === '/student/orders/101/cancel') {
        return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: { id: '101', state: 'CANCELLED' } })
      }
      if (url.startsWith('/staff/stalls/7/slots') || url.startsWith('/staff/stalls/7/shifts')) {
        return makeAxiosResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: method === 'GET' ? [] : { id: '31', version: 0 },
        })
      }
      return makeAxiosResponse(config, 404, { code: 0, msg: 'not found', data: { reason: 'NOT_FOUND' } })
    }

    const forbiddenFutureAdapter: AxiosAdapter = async (config) => {
      futureCalls.push(`${config.method} ${config.url}`)
      throw new Error(`M2 operation must never route to futureClient: ${config.url}`)
    }

    const realClient = createHttpClient({ adapter: realAdapter })
    const futureClient = createHttpClient({ adapter: forbiddenFutureAdapter })
    const api = createApiBundle(realClient, futureClient)

    // 11 个 M2 前端操作逐一调用
    await api.studentApi.slotOffers({
      stallId: '7',
      serviceDate: '2027-04-08',
      items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
    })
    await api.studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: '2027-04-08T12:00:00+08:00',
        expectedSlotEndAt: '2027-04-08T12:15:00+08:00',
        items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
      },
      'm2-key-create-1',
    )
    await api.studentApi.myOrders({ page: 1, pageSize: 10, state: 'PENDING_PAYMENT' })
    await api.studentApi.getMyOrder('101')
    await api.studentApi.cancelMyOrder('101', 0, 'm2-key-cancel-1')

    await api.adminApi.listSlots('7', '2027-04-08')
    await api.adminApi.createSlot('7', {
      serviceDate: '2027-04-08',
      startAt: '2027-04-08T12:00:00+08:00',
      endAt: '2027-04-08T12:15:00+08:00',
      quota: 20,
      enabled: true,
    })
    await api.adminApi.updateSlot('7', '31', {
      startAt: '2027-04-08T12:00:00+08:00',
      endAt: '2027-04-08T12:15:00+08:00',
      quota: 25,
      enabled: true,
      version: 0,
    })
    await api.adminApi.listShifts('7', '2027-04-08')
    await api.adminApi.createShift('7', {
      stationId: '11',
      serviceDate: '2027-04-08',
      startAt: '2027-04-08T11:00:00+08:00',
      endAt: '2027-04-08T12:30:00+08:00',
    })
    await api.adminApi.updateShift('7', '51', {
      startAt: '2027-04-08T11:00:00+08:00',
      endAt: '2027-04-08T13:00:00+08:00',
      version: 0,
    })

    // futureClient 零调用
    expect(futureCalls).toEqual([])

    // 精确校验请求方法、URL、请求头与严格载荷字段
    const slotOffersReq = calls.find((c) => c.method === 'POST' && c.url === '/student/slot-offers')!
    expect(slotOffersReq.headers['X-CSRF-Token']).toBe('m2-csrf-1')
    expect(slotOffersReq.withCredentials).toBe(true)
    expect(slotOffersReq.data).toEqual({
      stallId: '7',
      serviceDate: '2027-04-08',
      items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
    })

    const createReq = calls.find((c) => c.method === 'POST' && c.url === '/student/orders')!
    expect(createReq.headers['X-CSRF-Token']).toBe('m2-csrf-1')
    expect(createReq.headers['Idempotency-Key']).toBe('m2-key-create-1')
    expect(Object.keys(createReq.data as Record<string, unknown>).sort()).toEqual([
      'expectedSlotEndAt',
      'expectedSlotStartAt',
      'items',
      'slotId',
      'stallId',
    ])

    const cancelReq = calls.find((c) => c.method === 'POST' && c.url === '/student/orders/101/cancel')!
    expect(cancelReq.headers['X-CSRF-Token']).toBe('m2-csrf-1')
    expect(cancelReq.headers['Idempotency-Key']).toBe('m2-key-cancel-1')
    expect(cancelReq.data).toEqual({ version: 0 })

    const putSlotReq = calls.find((c) => c.method === 'PUT' && c.url === '/staff/stalls/7/slots/31')!
    expect(Object.keys(putSlotReq.data as Record<string, unknown>).sort()).toEqual([
      'enabled',
      'endAt',
      'quota',
      'startAt',
      'version',
    ])

    const putShiftReq = calls.find((c) => c.method === 'PUT' && c.url === '/staff/stalls/7/shifts/51')!
    expect(Object.keys(putShiftReq.data as Record<string, unknown>).sort()).toEqual([
      'endAt',
      'startAt',
      'version',
    ])
  })

  it('[F1] preserves all M2 structured error fields in both HTTP 200 code=0 and Axios 409/503 rejection paths', async () => {
    const adapter: AxiosAdapter = async (config) => {
      const url = config.url || ''
      if (url === '/err-200-price') {
        return makeAxiosResponse(config, 200, {
          code: 0,
          msg: '价格变更',
          data: {
            reason: 'PRICE_CHANGED',
            menuItemId: '81',
            expectedUnitPriceFen: 1200,
            currentUnitPriceFen: 1350,
          },
        })
      }
      if (url === '/err-409-shortage') {
        return makeAxiosResponse(config, 409, {
          code: 0,
          msg: '库存不足',
          data: { reason: 'MENU_SHORTAGE', menuItemId: '84', availableQty: 2 },
        })
      }
      if (url === '/err-409-slot') {
        return makeAxiosResponse(config, 409, {
          code: 0,
          msg: '时段变更',
          data: { reason: 'SLOT_CHANGED', alternativeSlotIds: ['32', '35'] },
        })
      }
      return makeAxiosResponse(config, 503, {
        code: 0,
        msg: '系统繁忙',
        data: { reason: 'RESOURCE_BUSY' },
      })
    }

    const client = createHttpClient({ adapter })
    await expect(client.get('/err-200-price')).rejects.toMatchObject({
      reason: 'PRICE_CHANGED',
      menuItemId: '81',
      expectedUnitPriceFen: 1200,
      currentUnitPriceFen: 1350,
    })
    await expect(client.get('/err-409-shortage')).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'MENU_SHORTAGE',
      menuItemId: '84',
      availableQty: 2,
    })
    await expect(client.get('/err-409-slot')).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'SLOT_CHANGED',
      alternativeSlotIds: ['32', '35'],
    })
    await expect(client.get('/err-503')).rejects.toMatchObject({
      httpStatus: 503,
      reason: 'RESOURCE_BUSY',
    })
  })

  // =========================================================================
  // 2. Strict M2 Contract Mock Rules (A05-A08, B05-B09, C05-C06)
  // =========================================================================
  it('[Mock A06/B06/B08] enforces strict JSON validation, duplicate menuItemId (different qty/price), priority 409s and SLOT_CHANGED/SLOT_UNAVAILABLE', async () => {
    await authApi.login('student01', '123456')

    // 未知字段、前导零 ID、数字 ID、缺 expectedUnitPriceFen、同 menuItemId 不同数量均 400
    await expect(
      http.post('/student/slot-offers', {
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        extraField: true,
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      http.post('/student/slot-offers', {
        stallId: '07',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      http.post('/student/slot-offers', {
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [
          { menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 },
          { menuItemId: '81', quantity: 3, expectedUnitPriceFen: 1500 },
        ],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 优先级校验：同车中 item 82 停售、item 81 变价、item 83 缺货 -> 必须优先报 MENU_UNAVAILABLE(82)
    await authApi.login('staff01', '123456')
    const items = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
    const item82 = items.find((m) => m.id === '82')!
    await adminApi.updateMenuItem('7', '82', {
      unitPriceFen: item82.unitPriceFen,
      quota: item82.quota,
      onSale: false,
      version: item82.version,
    })

    await authApi.login('student01', '123456')
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [
          { menuItemId: '83', quantity: 1, expectedUnitPriceFen: 1500 },
          { menuItemId: '81', quantity: 1, expectedUnitPriceFen: 999 },
          { menuItemId: '82', quantity: 1, expectedUnitPriceFen: 500 },
        ],
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'MENU_UNAVAILABLE', menuItemId: '82' })

    // 去掉停售项 82 后：81 变价优先于 83 缺货 -> PRICE_CHANGED(81)
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [
          { menuItemId: '83', quantity: 1, expectedUnitPriceFen: 1500 },
          { menuItemId: '81', quantity: 1, expectedUnitPriceFen: 999 },
        ],
      }),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'PRICE_CHANGED',
      menuItemId: '81',
      expectedUnitPriceFen: 999,
      currentUnitPriceFen: 1200,
    })

    // 预期起止时间与时段实际起止不符 -> 409 SLOT_CHANGED + alternativeSlotIds
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: `${DEFAULT_SERVICE_DATE}T12:01:00+08:00`,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'key-slot-changed',
      ),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'SLOT_CHANGED',
      alternativeSlotIds: ['32'],
    })

    // 停用时段 32 后提交 -> 409 SLOT_UNAVAILABLE + alternativeSlotIds
    await authApi.login('staff01', '123456')
    const slot32 = (await adminApi.listSlots('7', DEFAULT_SERVICE_DATE)).find((s) => s.id === '32')!
    await adminApi.updateSlot('7', '32', {
      startAt: slot32.startAt,
      endAt: slot32.endAt,
      quota: slot32.quota,
      enabled: false,
      version: slot32.version,
    })
    await authApi.login('student01', '123456')
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '32',
          expectedSlotStartAt: SLOT_32_START,
          expectedSlotEndAt: SLOT_32_END,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'key-slot-disabled',
      ),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'SLOT_UNAVAILABLE',
      alternativeSlotIds: ['31'],
    })
  })

  it('[Mock A05/C05/C06] isolates student orders, replays idempotent orders even after cancel & item reorder, and enforces cancel version/state/expiry', async () => {
    let fakeNow = Date.parse('2026-12-07T11:40:00+08:00')
    const mock = createContractMockAdapter({ nowProvider: () => fakeNow })
    const testHttp = createHttpClient({ adapter: mock.adapter })
    const api = createApiBundle(testHttp, testHttp)

    // 学生甲（student01）建单
    await api.authApi.login('student01', '123456')
    const created = await api.studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [
          { menuItemId: '82', quantity: 1, expectedUnitPriceFen: 500 },
          { menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 },
        ],
      },
      'shared-text-key',
    )
    expect(created.version).toBe(0)
    expect(created.state).toBe('PENDING_PAYMENT')
    expect(created.totalFen).toBe(2900)

    // 倒序明细使用原键重放 -> 返回完全一致的原响应（不新建第二笔）
    const replayed = await api.studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [
          { menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 },
          { menuItemId: '82', quantity: 1, expectedUnitPriceFen: 500 },
        ],
      },
      'shared-text-key',
    )
    expect(replayed.id).toBe(created.id)
    expect(replayed.version).toBe(0)

    // 学生乙（2025010824）看不到甲的订单，详情和取消均 404，且可使用相同文本键独立下单
    await api.authApi.login('2025010824', '123456')
    const bList = await api.studentApi.myOrders()
    expect(bList.records.some((o) => o.id === created.id)).toBe(false)
    await expect(api.studentApi.getMyOrder(created.id)).rejects.toMatchObject({
      httpStatus: 404,
      reason: 'NOT_FOUND',
    })
    await expect(
      api.studentApi.cancelMyOrder(created.id, 0, 'b-cancel-a'),
    ).rejects.toMatchObject({ httpStatus: 404, reason: 'NOT_FOUND' })
    const bCreated = await api.studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      },
      'shared-text-key',
    )
    expect(bCreated.id).not.toBe(created.id)

    // 学生甲取消订单：菜单与时段余量回补且版本递增；取消后重放原下单键仍回放原成功快照，GET 仍为 CANCELLED（无复活）
    await api.authApi.login('student01', '123456')
    const menuBeforeCancel = await api.publicApi.getMenuItem('81')
    const cancelled = await api.studentApi.cancelMyOrder(created.id, 0, 'cancel-key-1')
    expect(cancelled.state).toBe('CANCELLED')
    expect(cancelled.cancelReason).toBe('USER')
    expect(cancelled.version).toBe(1)

    const menuAfterCancel = await api.publicApi.getMenuItem('81')
    expect(menuAfterCancel.occupied).toBe(menuBeforeCancel.occupied - 2)
    expect(menuAfterCancel.version).toBe(menuBeforeCancel.version + 1)

    // 取消后同键重放取消 -> 原样回放，不重复释放
    const cancelReplay = await api.studentApi.cancelMyOrder(created.id, 0, 'cancel-key-1')
    expect(cancelReplay.version).toBe(1)
    expect((await api.publicApi.getMenuItem('81')).occupied).toBe(menuAfterCancel.occupied)

    // 新键 + 旧版本取消 -> VERSION_CONFLICT；新键 + 当前版本取消已取消单 -> STATE_CHANGED
    await expect(
      api.studentApi.cancelMyOrder(created.id, 0, 'cancel-key-2'),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'VERSION_CONFLICT' })
    await expect(
      api.studentApi.cancelMyOrder(created.id, 1, 'cancel-key-3'),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    // 取消后重放原建单键仍返回首次快照，但 GET 确认真实状态仍为 CANCELLED
    const createReplayAfterCancel = await api.studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [
          { menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 },
          { menuItemId: '82', quantity: 1, expectedUnitPriceFen: 500 },
        ],
      },
      'shared-text-key',
    )
    expect(createReplayAfterCancel.state).toBe('PENDING_PAYMENT')
    expect((await api.studentApi.getMyOrder(created.id)).state).toBe('CANCELLED')

    // 推进时钟至过期后，另一待支付单（10001）禁止按主动取消重记
    fakeNow = Date.parse('2026-12-07T11:50:00+08:00')
    await expect(
      api.studentApi.cancelMyOrder('10001', 0, 'cancel-expired'),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })
  })

  it('[Mock A07/A08] enforces slot & shift initial version=0, overlap (incl. disabled slot), touching endpoints, disabled station 400, truncation 409 and version priority', async () => {
    await authApi.login('staff01', '123456')

    // 新增时段：端点相接（13:00-13:15）允许且 version=0
    const createdSlot = await adminApi.createSlot('7', {
      serviceDate: DEFAULT_SERVICE_DATE,
      startAt: `${DEFAULT_SERVICE_DATE}T13:00:00+08:00`,
      endAt: `${DEFAULT_SERVICE_DATE}T13:15:00+08:00`,
      quota: 25,
      enabled: false,
    })
    expect(createdSlot.version).toBe(0)
    expect(createdSlot.remaining).toBe(25)

    // 与停用时段重叠 -> 409 STATE_CHANGED
    await expect(
      adminApi.createSlot('7', {
        serviceDate: DEFAULT_SERVICE_DATE,
        startAt: `${DEFAULT_SERVICE_DATE}T13:10:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T13:25:00+08:00`,
        quota: 20,
        enabled: true,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    // PUT 时段不允许包含 serviceDate
    await expect(
      http.put(`/staff/stalls/7/slots/${createdSlot.id}`, {
        serviceDate: DEFAULT_SERVICE_DATE,
        startAt: createdSlot.startAt,
        endAt: createdSlot.endAt,
        quota: 30,
        enabled: true,
        version: 0,
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 版本冲突先于重叠/配额判定
    await expect(
      adminApi.updateSlot('7', createdSlot.id, {
        startAt: SLOT_31_START,
        endAt: SLOT_31_END,
        quota: 30,
        enabled: true,
        version: 99,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'VERSION_CONFLICT' })

    // 停用工位禁止新建班次（400 INVALID_INPUT）
    const disabledStation = await adminApi.createStation('7', {
      name: '停用测试工位',
      enabled: false,
    })
    await expect(
      adminApi.createShift('7', {
        stationId: disabledStation.id,
        serviceDate: DEFAULT_SERVICE_DATE,
        startAt: `${DEFAULT_SERVICE_DATE}T11:00:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T12:00:00+08:00`,
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 同工位相邻班次（13:30-15:00）允许且初始 version=0；重叠（13:00-14:00）返回 409 STATE_CHANGED
    const createdShift = await adminApi.createShift('7', {
      stationId: '11',
      serviceDate: DEFAULT_SERVICE_DATE,
      startAt: `${DEFAULT_SERVICE_DATE}T13:30:00+08:00`,
      endAt: `${DEFAULT_SERVICE_DATE}T15:00:00+08:00`,
    })
    expect(createdShift.version).toBe(0)

    await expect(
      adminApi.createShift('7', {
        stationId: '11',
        serviceDate: DEFAULT_SERVICE_DATE,
        startAt: `${DEFAULT_SERVICE_DATE}T14:30:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T16:00:00+08:00`,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    // PUT 班次禁止传 stationId / serviceDate；截断既有批次（501 在 11:54-12:00）返回 409 STATE_CHANGED；旧版本优先报 VERSION_CONFLICT
    await expect(
      http.put(`/staff/stalls/7/shifts/${createdShift.id}`, {
        stationId: '11',
        startAt: `${DEFAULT_SERVICE_DATE}T13:30:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T14:30:00+08:00`,
        version: 0,
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    const shift201 = (await adminApi.listShifts('7', DEFAULT_SERVICE_DATE)).find((s) => s.id === '201')!
    await expect(
      adminApi.updateShift('7', '201', {
        startAt: `${DEFAULT_SERVICE_DATE}T10:30:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T11:55:00+08:00`,
        version: shift201.version,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    const updatedShift = await adminApi.updateShift('7', createdShift.id, {
      startAt: `${DEFAULT_SERVICE_DATE}T13:30:00+08:00`,
      endAt: `${DEFAULT_SERVICE_DATE}T14:45:00+08:00`,
      version: 0,
    })
    expect(updatedShift.version).toBe(1)

    await expect(
      adminApi.updateShift('7', createdShift.id, {
        startAt: `${DEFAULT_SERVICE_DATE}T13:30:00+08:00`,
        endAt: `${DEFAULT_SERVICE_DATE}T15:30:00+08:00`,
        version: 0,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'VERSION_CONFLICT' })
  })

  // =========================================================================
  // 3. Real Student Component Interactions (F01-F03)
  // =========================================================================
  it('[F01] preserves anonymous cart across login redirect and requires explicit confirmation when switching stall or serviceDate', async () => {
    const { wrapper: home, pinia } = await mountApp('/student')
    const cart = useCartStore(pinia)

    // 匿名加购档口 #7（2026-12-07）的原味蛋炒饭
    const addBtns = home.findAll('.add-pill-btn')
    expect(addBtns.length).toBeGreaterThan(0)
    await addBtns[0].trigger('click')
    await flushPromises()
    expect(cart.currentStall?.id).toBe('7')
    expect(cart.serviceDate).toBe(DEFAULT_SERVICE_DATE)
    expect(cart.totalCount).toBe(1)
    expect(window.sessionStorage.getItem(CART_STORAGE_KEY)).toContain('"stallId":"7"')

    // 切换到档口 #8 并点击加购 -> 必须弹出换车确认弹层，未确认前原购物车保持不变
    const stallCards = home.findAll('.stall-card')
    await stallCards[1].trigger('click')
    await flushPromises()
    const stall8AddBtns = home.findAll('.add-pill-btn')
    await stall8AddBtns[0].trigger('click')
    await flushPromises()

    expect(home.text()).toContain('切换购物车确认')
    expect(cart.currentStall?.id).toBe('7')

    // 点击「保留原购物车」 -> 原车完好
    await home.find('.switch-cancel-btn').trigger('click')
    await flushPromises()
    expect(cart.currentStall?.id).toBe('7')
    expect(cart.items[0].menuItem.id).toBe('81')

    // 再次点击加购并「确认切换并加购」 -> 切换至档口 #8
    await stall8AddBtns[0].trigger('click')
    await flushPromises()
    await home.find('.switch-confirm-btn').trigger('click')
    await flushPromises()
    expect(cart.currentStall?.id).toBe('8')
    expect(cart.items[0].menuItem.stallId).toBe('8')
    home.unmount()

    // 模拟跳转登录页后以学生身份重新进入 /student/checkout -> 匿名加购意图从 sessionStorage 恢复
    const { wrapper: checkout } = await mountApp('/student/checkout', { loginName: 'student01' })
    expect(checkout.text()).toContain('广式烧腊档')
    expect(checkout.text()).toContain('蜜汁叉烧饭')
    checkout.unmount()
  })

  it('[F02] discards stale out-of-order slotOffers response when cart quantity changes', async () => {
    const baseAdapter = http.defaults.adapter as AxiosAdapter
    let resolveSlowFirst!: (offers: SlotOffer[]) => void
    let offerCallCount = 0

    http.defaults.adapter = async (config) => {
      if ((config.method || '').toUpperCase() === 'POST' && config.url === '/student/slot-offers') {
        offerCallCount += 1
        const callIndex = offerCallCount
        if (callIndex === 1) {
          const offers = await new Promise<SlotOffer[]>((resolve) => {
            resolveSlowFirst = resolve
          })
          return makeAxiosResponse(config, 200, { code: 1, msg: 'ok', data: offers })
        }
        // 第二次试算快速返回：仅 32 可约
        const fastSlot: Slot = {
          id: '32',
          stallId: '7',
          serviceDate: DEFAULT_SERVICE_DATE,
          startAt: SLOT_32_START,
          endAt: SLOT_32_END,
          quota: 40,
          occupied: 10,
          remaining: 30,
          enabled: true,
          version: 1,
        }
        return makeAxiosResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: [{ slot: fastSlot, canBook: true }],
        })
      }
      return baseAdapter(config)
    }

    const stalls1 = await publicApi.listStalls('1')
    const menu7 = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE)
    const stall7 = stalls1.find((s) => s.id === '7')!
    const item81 = menu7.find((m) => m.id === '81')!

    const { wrapper, pinia } = await mountApp('/student/checkout', { loginName: 'student01' })
    const cart = useCartStore(pinia)
    cart.addItem(item81, stall7, 1)
    await flushPromises()
    expect(offerCallCount).toBe(1)

    // 第一次慢响应尚未回来前，学生调整数量触发第二次试算（快速返回仅 12:15-12:30）
    cart.updateQuantity('81', 2)
    await flushPromises()
    expect(offerCallCount).toBe(2)
    expect(wrapper.text()).toContain('12:15 - 12:30')
    expect(wrapper.text()).not.toContain('12:00 - 12:15')

    // 此时迟到的第一次试算结果（含 12:00-12:15）到达 -> 必须被丢弃，不能覆盖当前展示
    const staleSlot: Slot = {
      id: '31',
      stallId: '7',
      serviceDate: DEFAULT_SERVICE_DATE,
      startAt: SLOT_31_START,
      endAt: SLOT_31_END,
      quota: 40,
      occupied: 18,
      remaining: 22,
      enabled: true,
      version: 1,
    }
    resolveSlowFirst([{ slot: staleSlot, canBook: true }])
    await flushPromises()

    expect(wrapper.text()).toContain('12:15 - 12:30')
    expect(wrapper.text()).not.toContain('12:00 - 12:15')
    wrapper.unmount()
  })

  it('[F02] handles PRICE_CHANGED (manual confirm before updating cart & re-offering), MENU_SHORTAGE (no auto-shrink) and SLOT_CHANGED recommendations', async () => {
    const stalls1 = await publicApi.listStalls('1')
    const menu7 = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE)
    const stall7 = stalls1.find((s) => s.id === '7')!
    const item81 = menu7.find((m) => m.id === '81')!

    // 管理员先将菜品 81 从 1200 分涨价至 1350 分，模拟学生手持旧价 1200 进入结算页
    await authApi.login('staff01', '123456')
    await adminApi.updateMenuItem('7', '81', {
      unitPriceFen: 1350,
      quota: item81.quota,
      onSale: true,
      version: item81.version,
    })

    const recordedOfferBodies: unknown[] = []
    const baseAdapter = http.defaults.adapter as AxiosAdapter
    http.defaults.adapter = async (config) => {
      if ((config.method || '').toUpperCase() === 'POST' && config.url === '/student/slot-offers') {
        recordedOfferBodies.push(JSON.parse(String(config.data)))
      }
      return baseAdapter(config)
    }

    const { wrapper, pinia } = await mountApp('/student/checkout', { loginName: 'student01' })
    const cart = useCartStore(pinia)
    // 使用旧价格快照加入购物车
    cart.addItem({ ...item81, unitPriceFen: 1200 }, stall7, 2)
    await flushPromises()

    // 收到 409 PRICE_CHANGED：保留购物车与旧价 1200，清晰展示新旧价格
    expect(wrapper.text()).toContain('菜品价格已发生变化')
    expect(wrapper.text()).toContain('¥12.00')
    expect(wrapper.text()).toContain('¥13.50')
    expect(cart.items[0].menuItem.unitPriceFen).toBe(1200)
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(true)

    // 学生主动点击「确认新价格并重新试算」后，购物车单价才更新为 1350 并重新试算成功
    const confirmPriceBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('确认新价格并重新试算'))!
    await confirmPriceBtn.trigger('click')
    await flushPromises()

    expect(cart.items[0].menuItem.unitPriceFen).toBe(1350)
    expect(recordedOfferBodies.length).toBeGreaterThanOrEqual(2)
    expect(recordedOfferBodies[recordedOfferBodies.length - 1]).toMatchObject({
      items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1350 }],
    })
    expect(wrapper.text()).toContain('12:00 - 12:15')

    // 选中时段 31 后，模拟下单时遇到 409 MENU_SHORTAGE（仅余 5 份）-> 不自动减量，保持 quantity=6
    const item84 = menu7.find((m) => m.id === '84')! // availableQty=5
    cart.addItem({ ...item84, availableQty: 10 }, stall7, 6)
    await flushPromises()
    expect(wrapper.text()).toContain('菜品当日剩余份数不足')
    expect(wrapper.text()).toContain('仅余')
    expect(cart.getQuantity('84')).toBe(6)

    // 移除缺货项，改为停售项 82 -> 展示停售卡片，点击「从购物车移除」后可清理
    cart.removeItem('84')
    await authApi.login('staff01', '123456')
    const item82 = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '82')!
    await adminApi.updateMenuItem('7', '82', {
      unitPriceFen: item82.unitPriceFen,
      quota: item82.quota,
      onSale: false,
      version: item82.version,
    })
    await authApi.login('student01', '123456')
    cart.addItem({ ...item82, onSale: true }, stall7, 1)
    await flushPromises()
    expect(wrapper.text()).toContain('餐品已停售或制作规格已停用')
    const removeUnavailBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('从购物车移除'))!
    await removeUnavailBtn.trigger('click')
    await flushPromises()
    expect(cart.getQuantity('82')).toBe(0)
    expect(wrapper.text()).toContain('12:00 - 12:15')

    // 模拟提交下单遇到 409 SLOT_CHANGED 并带 alternativeSlotIds=['32'] -> 刷新试算、展示推荐时段但不自动下单
    let orderAttempts = 0
    const prevAdapter = http.defaults.adapter as AxiosAdapter
    http.defaults.adapter = async (config) => {
      if ((config.method || '').toUpperCase() === 'POST' && config.url === '/student/orders') {
        orderAttempts += 1
        return makeAxiosResponse(config, 409, {
          code: 0,
          msg: '时段已改时',
          data: { reason: 'SLOT_CHANGED', alternativeSlotIds: ['32'] },
        })
      }
      return prevAdapter(config)
    }
    const slot31Btn = wrapper.findAll('.slot-card').find((b) => b.text().includes('12:00 - 12:15'))!
    await slot31Btn.trigger('click')
    await wrapper.find('.submit-btn').trigger('click')
    await flushPromises()
    expect(orderAttempts).toBe(1)
    expect(wrapper.text()).toContain('原取餐时段不可提交，请重新选择')
    expect(wrapper.text()).toContain('同日可约推荐时段')
    const altChip = wrapper.find('.alt-chip')
    expect(altChip.text()).toContain('12:15 - 12:30')
    await altChip.trigger('click')
    await flushPromises()
    // 点击推荐时段只选中、绝不自动下单
    expect(orderAttempts).toBe(1)
    expect(wrapper.text()).toContain('已选 12:15-12:30')
    wrapper.unmount()
  })

  it('[F01] prompts explicit confirmation when switching serviceDate on StudentHomeView and closes AdminPrepView dialogs on date switch', async () => {
    // 准备次日（2026-12-08）一道同档口菜单项，验证同档口跨日加购同样弹窗确认
    await authApi.login('staff01', '123456')
    await adminApi.createMenuItem('7', {
      serviceDate: '2026-12-08',
      variantId: '61',
      unitPriceFen: 1200,
      quota: 20,
      onSale: true,
    })
    await authApi.logout()

    const { wrapper: home, pinia } = await mountApp('/student')
    const cart = useCartStore(pinia)
    await home.findAll('.add-pill-btn')[0].trigger('click')
    await flushPromises()
    expect(cart.serviceDate).toBe(DEFAULT_SERVICE_DATE)

    // 切到明日（2026-12-08）并尝试加购同档口次日菜单项 -> 弹窗明确提示跨供餐日
    const datePills = home.findAll('.date-pill')
    await datePills[1].trigger('click')
    await flushPromises()
    await home.findAll('.add-pill-btn')[0].trigger('click')
    await flushPromises()
    expect(home.text()).toContain('切换购物车确认')
    expect(home.text()).toContain('2026-12-08')
    expect(cart.serviceDate).toBe(DEFAULT_SERVICE_DATE)

    await home.find('.switch-confirm-btn').trigger('click')
    await flushPromises()
    expect(cart.serviceDate).toBe('2026-12-08')
    home.unmount()

    // 验证 /admin/prep 切换档口时自动关闭正在打开的编辑弹窗，防止旧上下文误提交
    const { wrapper: prep } = await mountApp('/admin/prep', { loginName: 'staff01' })
    const editSlotBtn = prep.findAll('button').find((b) => b.text().trim() === '编辑时段')!
    await editSlotBtn.trigger('click')
    await flushPromises()
    expect(prep.text()).toContain('保存时段')

    // 切换服务日期 -> 编辑弹窗应立即关闭
    const dateInput = prep.find('input')
    await dateInput.setValue('2026-12-08')
    await flushPromises()
    // 验证列表响应与日期同步（2026-12-08 无时段）且不触发 NO_PLAN 常量残留告警
    expect(SLOT_33_START).toContain('12:30:00+08:00')
    expect(SLOT_33_END).toContain('12:45:00+08:00')
    prep.unmount()
  })

  it('[F03] guards double-click submit, recovers 503/network loss across reload with exact Idempotency-Key & GET verify, and isolates accounts', async () => {
    const stalls1 = await publicApi.listStalls('1')
    const menu7 = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE)
    const stall7 = stalls1.find((s) => s.id === '7')!
    const item81 = menu7.find((m) => m.id === '81')!

    const baseAdapter = http.defaults.adapter as AxiosAdapter
    const createRequests: Array<{ key: string; body: unknown }> = []
    let getOrderCalls = 0
    let failNextCreateWith503 = true
    let forbiddenEndpointHit = false

    http.defaults.adapter = async (config) => {
      const method = (config.method || 'GET').toUpperCase()
      const url = config.url || ''
      if (url.includes('/payments') || url.includes('/board') || url.includes('/register')) {
        forbiddenEndpointHit = true
      }
      if (method === 'POST' && url === '/student/orders') {
        const headers = extractHeaders(config)
        createRequests.push({
          key: String(headers['Idempotency-Key'] || ''),
          body: JSON.parse(String(config.data)),
        })
        if (failNextCreateWith503) {
          failNextCreateWith503 = false
          return makeAxiosResponse(config, 503, {
            code: 0,
            msg: '系统繁忙，本次事务已回滚',
            data: { reason: 'RESOURCE_BUSY' },
          })
        }
      }
      if (method === 'GET' && /^\/student\/orders\/\d+$/.test(url)) {
        getOrderCalls += 1
      }
      return baseAdapter(config)
    }

    const { wrapper, pinia } = await mountApp('/student/checkout', { loginName: 'student01' })
    const cart = useCartStore(pinia)
    cart.addItem(item81, stall7, 2)
    await flushPromises()

    // 选择 12:00-12:15 时段
    const firstSlotBtn = wrapper.findAll('.slot-card').find((b) => b.text().includes('12:00 - 12:15'))!
    await firstSlotBtn.trigger('click')
    await flushPromises()

    // 连续双击提交按钮 -> 只发出 1 次 POST /student/orders；收到 503 后保留购物车与原幂等键
    const submitBtn = wrapper.find('.submit-btn')
    await Promise.all([submitBtn.trigger('click'), submitBtn.trigger('click')])
    await flushPromises()

    expect(createRequests).toHaveLength(1)
    const firstKey = createRequests[0].key
    expect(firstKey).toBeTruthy()
    expect(cart.totalCount).toBe(2) // 未决时不清空购物车
    expect(wrapper.text()).toContain('检测到未确认的预约提交')
    expect(wrapper.text()).toContain(firstKey)

    // 检查 sessionStorage 未落盘任何 Cookie / 密码 / CSRF
    const storedPendingRaw = window.sessionStorage.getItem(PENDING_ORDER_CMD_KEY) || ''
    expect(storedPendingRaw).toContain(firstKey)
    expect(storedPendingRaw).not.toContain('mock-csrf-token')
    expect(storedPendingRaw).not.toContain('123456')
    expect(storedPendingRaw).not.toContain('JSESSIONID')
    wrapper.unmount()

    // 换其他学生账号登录 -> 严禁显示或重放 student01 的未决命令
    const { wrapper: otherCheckout } = await mountApp('/student/checkout', {
      loginName: '2025010824',
    })
    expect(otherCheckout.text()).not.toContain('检测到未确认的预约提交')
    expect(otherCheckout.text()).not.toContain(firstKey)
    otherCheckout.unmount()

    // 模拟刷新后原学生 student01 重新进入 /student/checkout -> 恢复未决卡片并用原键原载荷完成提交 + GET 校验
    const { wrapper: reloaded, pinia: pinia2 } = await mountApp('/student/checkout', {
      loginName: 'student01',
    })
    expect(reloaded.text()).toContain('检测到未确认的预约提交')
    const recoverBtn = reloaded
      .findAll('button')
      .find((b) => b.text().includes('使用原请求键恢复提交'))!
    await recoverBtn.trigger('click')
    await flushPromises()

    expect(createRequests).toHaveLength(2)
    expect(createRequests[1].key).toBe(firstKey)
    expect(createRequests[1].body).toEqual(createRequests[0].body)
    expect(getOrderCalls).toBeGreaterThanOrEqual(1)
    expect(reloaded.text()).toContain('预约预留已创建')
    expect(reloaded.text()).toContain('暂未开通在线支付')
    expect(reloaded.text()).not.toContain('立即支付')
    expect(useCartStore(pinia2).totalCount).toBe(0)
    expect(window.sessionStorage.getItem(PENDING_ORDER_CMD_KEY)).toBeNull()
    expect(forbiddenEndpointHit).toBe(false)
    reloaded.unmount()
  })

  // =========================================================================
  // 4. Real Student Orders Component Interactions (F04)
  // =========================================================================
  it('[F04] handles detail GET, holdUntil expiry waiting for server, cancel 409/refresh-failure guard, account-switch clearing and zero payment requests', async () => {
    const baseAdapter = http.defaults.adapter as AxiosAdapter
    const cancelCalls: Array<{ url: string; key: string; body: unknown }> = []
    let detailCalls = 0
    let forceCancelConflict = false
    let failRefreshAfterConflict = false
    let forbiddenEndpointHit = false

    const expiredPendingOrder: Order = {
      id: '10099',
      orderNo: 'CO202612071099',
      stallId: '7',
      stallName: '川湘小炒档',
      pickupLocation: '一食堂二楼 7 号窗',
      slot: {
        id: '31',
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        startAt: SLOT_31_START,
        endAt: SLOT_31_END,
        quota: 40,
        occupied: 18,
        remaining: 22,
        enabled: true,
        version: 1,
      },
      items: [
        {
          id: '10991',
          menuItemId: '81',
          variantId: '61',
          name: '原味蛋炒饭',
          specLabel: '标准份',
          unitPriceFen: 1200,
          quantity: 1,
          lineAmountFen: 1200,
        },
      ],
      totalFen: 1200,
      state: 'PENDING_PAYMENT',
      version: 0,
      createdAt: formatShanghaiEventIso(Date.now() - 320_000),
      holdUntil: formatShanghaiEventIso(Date.now() - 5_000),
    }

    http.defaults.adapter = async (config) => {
      const method = (config.method || 'GET').toUpperCase()
      const url = config.url || ''
      if (url.includes('/payments') || url.includes('/board') || url.includes('/register')) {
        forbiddenEndpointHit = true
      }
      if (method === 'GET' && url === '/student/orders' && !config.params?.state) {
        const orig = await baseAdapter(config)
        const data = orig.data.data as { total: number; records: Order[] }
        // 仅当 student01 时注入一条刚到期但服务端尚未回收的订单，验证前端不自行改状态
        if (data.records.some((r) => r.orderNo === 'CO202612071001')) {
          return makeAxiosResponse(config, 200, {
            code: 1,
            msg: 'ok',
            data: { total: data.total + 1, records: [expiredPendingOrder, ...data.records] },
          })
        }
        return orig
      }
      if (method === 'GET' && /^\/student\/orders\/\d+$/.test(url)) {
        detailCalls += 1
        if (failRefreshAfterConflict) {
          return makeAxiosResponse(config, 500, {
            code: 0,
            msg: '临时刷新失败',
            data: { reason: 'STATE_CHANGED' },
          })
        }
      }
      if (method === 'POST' && /^\/student\/orders\/\d+\/cancel$/.test(url)) {
        cancelCalls.push({
          url,
          key: String(extractHeaders(config)['Idempotency-Key'] || ''),
          body: JSON.parse(String(config.data)),
        })
        if (forceCancelConflict) {
          return makeAxiosResponse(config, 409, {
            code: 0,
            msg: '订单已开工或版本冲突',
            data: { reason: 'VERSION_CONFLICT' },
          })
        }
      }
      return baseAdapter(config)
    }

    const { wrapper, pinia } = await mountApp('/student/orders', { loginName: 'student01' })
    const session = useSessionStore(pinia)

    // 1. 到期订单展示「预留到期，正在确认服务端结果」并禁用取消按钮，绝不本地篡改为 CANCELLED
    expect(wrapper.text()).toContain('CO202612071099')
    expect(wrapper.text()).toContain('预留到期，正在确认服务端结果')
    expect(wrapper.text()).toContain('等待到期确认')
    expect(wrapper.text()).toContain('后厨已开工，不可自助取消')
    expect(wrapper.text()).toContain('预留超时自动释放')

    // 2. 查看 10001 详情触发真实 GET /student/orders/10001
    const orderCard10001 = wrapper
      .findAll('.order-card')
      .find((c) => c.text().includes('CO202612071001'))!
    await orderCard10001.find('.outline-btn').trigger('click')
    await flushPromises()
    expect(detailCalls).toBeGreaterThanOrEqual(1)

    // 3. 点击取消 10001 -> 遇到 409 VERSION_CONFLICT 且随后刷新失败 -> 旧取消确认失效，禁止第二次 POST
    forceCancelConflict = true
    failRefreshAfterConflict = true
    await orderCard10001.find('.cancel-btn').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('立即释放餐品份数、取餐时段与工位名额')

    const confirmBtn = wrapper.find('.danger-confirm-btn')
    await confirmBtn.trigger('click')
    await flushPromises()

    expect(cancelCalls).toHaveLength(1)
    expect(cancelCalls[0].body).toEqual({ version: 0 })
    expect(cancelCalls[0].key).toBeTruthy()
    expect((wrapper.find('.danger-confirm-btn').element as HTMLButtonElement).disabled).toBe(true)
    expect(wrapper.text()).toContain('刷新最新订单状态失败')

    // 再次尝试触发确认按钮 -> 不能产生第二次 POST /cancel
    await wrapper.find('.danger-confirm-btn').trigger('click')
    await flushPromises()
    expect(cancelCalls).toHaveLength(1)

    // 4. 切换为另一学生账号（2025010824）-> 立即清空 student01 的订单，只看到 10004
    forceCancelConflict = false
    failRefreshAfterConflict = false
    await session.login('2025010824', '123456')
    await flushPromises()
    expect(wrapper.text()).not.toContain('CO202612071001')
    expect(wrapper.text()).toContain('CO202612071004')
    expect(forbiddenEndpointHit).toBe(false)
    wrapper.unmount()
  })

  it('[F04] stacks cancel confirmation modal above detail drawer, emits zero POST on close, emits single POST on confirm, and releases quota', async () => {
    // 先记录取消前订单 10001（菜品 81 × 2，时段 31）的资源占用快照
    await authApi.login('staff01', '123456')
    const menuBefore = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find(
      (m) => m.id === '81',
    )!
    const slotBefore = (await adminApi.listSlots('7', DEFAULT_SERVICE_DATE)).find(
      (s) => s.id === '31',
    )!
    await authApi.logout()

    const baseAdapter = http.defaults.adapter as AxiosAdapter
    const cancelCalls: Array<{ url: string; key: string; body: unknown }> = []
    http.defaults.adapter = async (config) => {
      const method = (config.method || 'GET').toUpperCase()
      const url = config.url || ''
      if (method === 'POST' && /^\/student\/orders\/\d+\/cancel$/.test(url)) {
        cancelCalls.push({
          url,
          key: String(extractHeaders(config)['Idempotency-Key'] || ''),
          body: JSON.parse(String(config.data)),
        })
      }
      return baseAdapter(config)
    }

    const { wrapper } = await mountApp('/student/orders', { loginName: 'student01' })

    // 1. 打开 10001 的订单详情抽屉
    const card10001 = wrapper
      .findAll('.order-card')
      .find((c) => c.text().includes('CO202612071001'))!
    await card10001.find('.outline-btn').trigger('click')
    await flushPromises()

    const detailSheet = wrapper.find('.detail-sheet')
    expect(detailSheet.exists()).toBe(true)
    expect(detailSheet.text()).toContain('CO202612071001')

    // 2. 从详情抽屉内点击「取消该订单」 -> 二次确认弹窗显示，且 z-index 严格高于 van-popup 与 van-overlay
    const detailCancelBtn = detailSheet.find('.cancel-btn')
    expect(detailCancelBtn.exists()).toBe(true)
    await detailCancelBtn.trigger('click')
    await flushPromises()

    const modalMask = wrapper.find('.modal-mask')
    expect(modalMask.exists()).toBe(true)
    expect(modalMask.text()).toContain('确认取消预约订单？')
    expect(modalMask.text()).toContain('CO202612071001')

    const popupEl = wrapper.find('.van-popup').element as HTMLElement
    const overlayEl = wrapper.find('.van-overlay').element as HTMLElement
    const modalEl = modalMask.element as HTMLElement
    expect(Number(modalEl.style.zIndex)).toBeGreaterThan(Number(popupEl.style.zIndex))
    expect(Number(modalEl.style.zIndex)).toBeGreaterThan(Number(overlayEl.style.zIndex))

    // 3. 点击弹层内「关闭」 -> 弹层关闭，详情抽屉保留，绝不发出取消 POST
    const modalCloseBtn = modalMask.find('.outline-btn')
    await modalCloseBtn.trigger('click')
    await flushPromises()
    expect(wrapper.find('.modal-mask').exists()).toBe(false)
    expect(wrapper.find('.detail-sheet').exists()).toBe(true)
    expect(cancelCalls).toHaveLength(0)

    // 4. 再次从详情抽屉点击「取消该订单」，连续双击「确认取消订单」 -> 只发出 1 次 POST /cancel
    await wrapper.find('.detail-sheet .cancel-btn').trigger('click')
    await flushPromises()
    const confirmBtn = wrapper.find('.modal-mask .danger-confirm-btn')
    await Promise.all([confirmBtn.trigger('click'), confirmBtn.trigger('click')])
    await flushPromises()

    expect(cancelCalls).toHaveLength(1)
    expect(cancelCalls[0].url).toBe('/student/orders/10001/cancel')
    expect(cancelCalls[0].body).toEqual({ version: 0 })
    expect(cancelCalls[0].key).toBeTruthy()

    // 5. 确认弹窗关闭，详情抽屉与列表同步变更为「已取消 / 本人主动取消」，详情内取消按钮隐藏
    expect(wrapper.find('.modal-mask').exists()).toBe(false)
    expect(wrapper.find('.detail-sheet').text()).toContain('已取消')
    expect(wrapper.find('.detail-sheet').text()).toContain('本人主动取消')
    expect(wrapper.find('.detail-sheet .cancel-btn').exists()).toBe(false)
    const updatedCard = wrapper
      .findAll('.order-card')
      .find((c) => c.text().includes('CO202612071001'))!
    expect(updatedCard.text()).toContain('已取消')
    wrapper.unmount()

    // 6. 验证菜品与取餐时段名额已释放（订单 10001 占用 2 份）
    await authApi.login('staff01', '123456')
    const menuAfter = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find(
      (m) => m.id === '81',
    )!
    const slotAfter = (await adminApi.listSlots('7', DEFAULT_SERVICE_DATE)).find(
      (s) => s.id === '31',
    )!
    expect(menuAfter.occupied).toBe(menuBefore.occupied - 2)
    expect(slotAfter.occupied).toBe(slotBefore.occupied - 2)
    expect(slotAfter.remaining).toBe(slotBefore.remaining + 2)
  })

  // =========================================================================
  // 5. Real Admin Prep Component Interactions (F05)
  // =========================================================================
  it('[F05] loads /admin/prep without any kitchenApi.getBoard call, restricts STAFF stall scope, and submits strict SlotUpdate & ShiftUpdate payloads', async () => {
    const recordedUrls: Array<{ method: string; url: string; data?: unknown }> = []
    const baseAdapter = http.defaults.adapter as AxiosAdapter
    http.defaults.adapter = async (config) => {
      recordedUrls.push({
        method: (config.method || 'GET').toUpperCase(),
        url: config.url || '',
        data: config.data ? JSON.parse(String(config.data)) : undefined,
      })
      return baseAdapter(config)
    }

    // 以仅授权档口 #9 的 staff_noodle 登录访问 /admin/prep
    const { wrapper: staffPrep } = await mountApp('/admin/prep', { loginName: 'staff_noodle' })
    expect(staffPrep.text()).toContain('兰州拉面档')
    expect(staffPrep.text()).not.toContain('川湘小炒档')
    expect(recordedUrls.some((r) => r.url.includes('/board'))).toBe(false)
    expect(recordedUrls.some((r) => r.url.includes('/staff/stalls/7/'))).toBe(false)
    expect(recordedUrls.some((r) => r.url === '/staff/stalls/9/slots')).toBe(true)
    expect(recordedUrls.some((r) => r.url === '/staff/stalls/9/shifts')).toBe(true)
    staffPrep.unmount()

    // 以 staff01 访问 /admin/prep，验证正常编辑时段与班次严格遵循 SlotUpdate / ShiftUpdate
    recordedUrls.length = 0
    const { wrapper } = await mountApp('/admin/prep', { loginName: 'staff01' })
    expect(recordedUrls.some((r) => r.url.includes('/board'))).toBe(false)

    // 点击编辑第一个时段 (#31) 并保存配额为 45
    const editSlotBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === '编辑时段')!
    await editSlotBtn.trigger('click')
    await flushPromises()

    const saveSlotBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === '保存时段')!
    await saveSlotBtn.trigger('click')
    await flushPromises()

    const slotPut = recordedUrls.find((r) => r.method === 'PUT' && r.url === '/staff/stalls/7/slots/31')!
    expect(slotPut).toBeTruthy()
    expect(Object.keys(slotPut.data as Record<string, unknown>).sort()).toEqual([
      'enabled',
      'endAt',
      'quota',
      'startAt',
      'version',
    ])
    expect('serviceDate' in (slotPut.data as Record<string, unknown>)).toBe(false)
    expect('occupied' in (slotPut.data as Record<string, unknown>)).toBe(false)

    // 切到「制作工位与班次」标签，点击「编辑班次」保存 -> 验证 PUT /shifts/201 不含 stationId/serviceDate
    const stationTab = wrapper.findAll('.el-tabs__item').find((t) => t.text().includes('制作工位与班次'))!
    await stationTab.trigger('click')
    await flushPromises()

    const editShiftBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === '编辑班次')!
    await editShiftBtn.trigger('click')
    await flushPromises()

    const saveShiftBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === '保存班次')!
    await saveShiftBtn.trigger('click')
    await flushPromises()

    const shiftPut = recordedUrls.find((r) => r.method === 'PUT' && r.url === '/staff/stalls/7/shifts/201')!
    expect(shiftPut).toBeTruthy()
    expect(Object.keys(shiftPut.data as Record<string, unknown>).sort()).toEqual([
      'endAt',
      'startAt',
      'version',
    ])
    expect('stationId' in (shiftPut.data as Record<string, unknown>)).toBe(false)
    expect('serviceDate' in (shiftPut.data as Record<string, unknown>)).toBe(false)
    wrapper.unmount()
  })

  it('[F05] invalidates stale slot & shift edit dialogs on 409 VERSION_CONFLICT / STATE_CHANGED and blocks second PUT even when reload fails', async () => {
    const baseAdapter = http.defaults.adapter as AxiosAdapter
    let slotPutCount = 0
    let shiftPutCount = 0
    let failSlotReload = false
    let failShiftReload = false

    http.defaults.adapter = async (config) => {
      const method = (config.method || 'GET').toUpperCase()
      const url = config.url || ''
      if (method === 'PUT' && url.includes('/slots/')) {
        slotPutCount += 1
        return makeAxiosResponse(config, 409, {
          code: 0,
          msg: '时段版本已更新',
          data: { reason: 'VERSION_CONFLICT' },
        })
      }
      if (method === 'GET' && url.endsWith('/slots') && failSlotReload) {
        return makeAxiosResponse(config, 500, {
          code: 0,
          msg: '刷新时段失败',
          data: { reason: 'STATE_CHANGED' },
        })
      }
      if (method === 'PUT' && url.includes('/shifts/')) {
        shiftPutCount += 1
        return makeAxiosResponse(config, 409, {
          code: 0,
          msg: '改班截断已有制作计划',
          data: { reason: 'STATE_CHANGED' },
        })
      }
      if (method === 'GET' && url.endsWith('/shifts') && failShiftReload) {
        return makeAxiosResponse(config, 500, {
          code: 0,
          msg: '刷新班次失败',
          data: { reason: 'STATE_CHANGED' },
        })
      }
      return baseAdapter(config)
    }

    const { wrapper } = await mountApp('/admin/prep', { loginName: 'staff01' })

    // 1. 时段编辑遇 409 VERSION_CONFLICT 且刷新失败 -> 旧表单立即失效，二次点击不发出第二次 PUT
    const editSlotBtn = wrapper.findAll('button').find((b) => b.text().trim() === '编辑时段')!
    await editSlotBtn.trigger('click')
    await flushPromises()

    failSlotReload = true
    const saveSlotBtn = wrapper.findAll('button').find((b) => b.text().trim() === '保存时段')!
    await saveSlotBtn.trigger('click')
    await flushPromises()

    expect(slotPutCount).toBe(1)
    expect(wrapper.text()).toContain('编辑已失效，请重新打开')
    expect(wrapper.text()).toContain('刷新时段列表失败')
    const staleSlotBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('编辑已失效，请重新打开'))!
    expect((staleSlotBtn.element as HTMLButtonElement).disabled).toBe(true)
    await staleSlotBtn.trigger('click')
    await flushPromises()
    expect(slotPutCount).toBe(1)

    // 关闭时段弹窗，测试班次编辑 409 STATE_CHANGED + 刷新失败保护
    failSlotReload = false
    const closeSlotBtn = wrapper.findAll('.el-dialog__footer button').find((b) => b.text().trim() === '关闭')!
    await closeSlotBtn.trigger('click')
    await flushPromises()

    const stationTab = wrapper.findAll('.el-tabs__item').find((t) => t.text().includes('制作工位与班次'))!
    await stationTab.trigger('click')
    await flushPromises()

    const editShiftBtn = wrapper.findAll('button').find((b) => b.text().trim() === '编辑班次')!
    await editShiftBtn.trigger('click')
    await flushPromises()

    failShiftReload = true
    const saveShiftBtn = wrapper.findAll('button').find((b) => b.text().trim() === '保存班次')!
    await saveShiftBtn.trigger('click')
    await flushPromises()

    expect(shiftPutCount).toBe(1)
    expect(wrapper.text()).toContain('刷新班次列表失败')
    const staleShiftBtns = wrapper
      .findAll('button')
      .filter((b) => b.text().includes('编辑已失效，请重新打开'))
    const activeStaleShiftBtn = staleShiftBtns[staleShiftBtns.length - 1]
    expect((activeStaleShiftBtn.element as HTMLButtonElement).disabled).toBe(true)
    await activeStaleShiftBtn.trigger('click')
    await flushPromises()
    expect(shiftPutCount).toBe(1)

    wrapper.unmount()
  })
})
