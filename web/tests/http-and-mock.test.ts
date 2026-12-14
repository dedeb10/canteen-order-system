import { beforeEach, describe, expect, it } from 'vitest'
import {
  adminApi,
  authApi,
  http,
  kitchenApi,
  publicApi,
  resetMockState,
  studentApi,
} from '@/api/client'
import { ApiError, getCsrfTokenCache } from '@/api/http'
import type { AdminAccount, PageResult } from '@/types/api'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

const OTHER_DATE = '2026-12-08'
const SLOT_31_START = `${DEFAULT_SERVICE_DATE}T12:00:00+08:00`
const SLOT_31_END = `${DEFAULT_SERVICE_DATE}T12:15:00+08:00`
const SLOT_32_START = `${DEFAULT_SERVICE_DATE}T12:15:00+08:00`
const SLOT_32_END = `${DEFAULT_SERVICE_DATE}T12:30:00+08:00`
const SLOT_33_START = `${DEFAULT_SERVICE_DATE}T12:30:00+08:00`
const SLOT_33_END = `${DEFAULT_SERVICE_DATE}T12:45:00+08:00`
const SLOT_34_START = `${DEFAULT_SERVICE_DATE}T12:45:00+08:00`
const SLOT_34_END = `${DEFAULT_SERVICE_DATE}T13:00:00+08:00`

describe('HTTP interceptor & OpenAPI M2 contract mock', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('requires login on protected endpoints and enforces role / stall boundaries (401 / 403)', async () => {
    // 未登录访问公开目录允许，访问受保护接口返回 401 LOGIN_REQUIRED
    const canteens = await publicApi.listCanteens()
    expect(canteens.length).toBeGreaterThan(0)

    await expect(authApi.me({ silent: true })).rejects.toMatchObject({
      httpStatus: 401,
      reason: 'LOGIN_REQUIRED',
    })
    await expect(studentApi.myOrders()).rejects.toMatchObject({
      httpStatus: 401,
      reason: 'LOGIN_REQUIRED',
    })
    await expect(adminApi.listCanteens()).rejects.toMatchObject({
      httpStatus: 401,
      reason: 'LOGIN_REQUIRED',
    })

    // 学生账号访问管理端和后厨接口必须 403 SCOPE_DENIED
    await authApi.login('student01', '123456')
    await expect(adminApi.listCanteens()).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })
    await expect(kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })

    // STAFF 账号只能访问已授权档口 (#7/#8)，访问未授权档口 (#9) 或 ADMIN 专属接口必须 403
    await authApi.login('staff01', '123456')
    const dishes7 = await adminApi.listDishes('7')
    expect(dishes7.length).toBeGreaterThan(0)
    await expect(adminApi.listDishes('9')).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })
    await expect(adminApi.listCanteens()).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })
    await expect(adminApi.listAccounts()).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })
  })

  it('enables Session Cookie credentials and auto-injects X-CSRF-Token on POST', async () => {
    expect(http.defaults.withCredentials).toBe(true)
    expect(getCsrfTokenCache()).toBeNull()

    await authApi.login('student01', '123456')

    const offers = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: DEFAULT_SERVICE_DATE,
      items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
    })

    expect(getCsrfTokenCache()).toBeTruthy()
    const slot31 = offers.find((o) => o.slot.id === '31')
    expect(slot31?.canBook).toBe(true)
    expect(typeof slot31?.slot.remaining).toBe('number')
    expect(offers.find((o) => o.slot.id === '33')?.reasonCode).toBe('NO_PLAN')
    expect(offers.find((o) => o.slot.id === '34')?.reasonCode).toBe('SLOT_FULL')
  })

  it('reproduces shared order example (stall 7, slot 31, item 81, 2x1200=2400 fen) with OpenAPI fields', async () => {
    await authApi.login('student01', '123456')

    const order = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
      },
      'idemp-sample-001',
    )

    expect(order.stallId).toBe('7')
    expect(order.slot.id).toBe('31')
    expect(order.totalFen).toBe(2400)
    expect(Number.isInteger(order.totalFen)).toBe(true)
    expect(order.items[0].lineAmountFen).toBe(2400)
    expect(order.state).toBe('PENDING_PAYMENT')
    expect(order.version).toBe(0)
    expect(order.holdUntil).toBeTruthy()
    expect('payments' in order).toBe(false)
    expect('refunds' in order).toBe(false)

    const retry = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
      },
      'idemp-sample-001',
    )
    expect(retry.id).toBe(order.id)
  })

  // D1 回归：两个不同供餐日复测（菜单、时段试算、KDS 看板、排程与总览统计）
  it('[D1] filters menu, slot-offers, KDS board, staff lists and overview strictly by requested serviceDate', async () => {
    const menuToday = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE)
    const menuOther = await publicApi.getMenu('7', OTHER_DATE)
    expect(menuToday.length).toBeGreaterThan(0)
    expect(menuOther).toEqual([])

    // 在 OTHER_DATE 上架一道菜单项用于试算空时段返回 []，同时验证跨日旧菜单项被 400 拒绝
    await authApi.login('staff01', '123456')
    const otherDateItem = await adminApi.createMenuItem('7', {
      serviceDate: OTHER_DATE,
      variantId: '61',
      unitPriceFen: 1200,
      quota: 20,
      onSale: true,
    })

    await authApi.login('student01', '123456')
    const offersToday = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: DEFAULT_SERVICE_DATE,
      items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
    })
    const offersOther = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: OTHER_DATE,
      items: [{ menuItemId: otherDateItem.id, quantity: 2, expectedUnitPriceFen: 1200 }],
    })
    expect(offersToday.length).toBeGreaterThan(0)
    expect(offersToday.every((o) => o.slot.serviceDate === DEFAULT_SERVICE_DATE)).toBe(true)
    expect(offersOther).toEqual([])
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: OTHER_DATE,
        items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await authApi.login('admin01', '123456')
    const boardToday = await kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)
    const boardOther = await kitchenApi.getBoard('7', OTHER_DATE)
    expect(
      boardToday.counts.pending + boardToday.counts.preparing + boardToday.counts.ready,
    ).toBeGreaterThan(0)
    expect(boardOther.counts).toEqual({ pending: 0, preparing: 0, ready: 0 })
    expect(boardOther.pending).toEqual([])
    expect(boardOther.preparing).toEqual([])
    expect(boardOther.ready).toEqual([])
    expect(boardOther.batches).toEqual([])
    expect(boardOther.dishSummary).toEqual([])

    const overviewToday = await adminApi.getOverview(DEFAULT_SERVICE_DATE, DEFAULT_SERVICE_DATE)
    const overviewOther = await adminApi.getOverview(OTHER_DATE, OTHER_DATE)
    expect(overviewToday.total.orders).toBeGreaterThan(0)
    expect(overviewToday.byStall.length).toBeGreaterThan(0)
    expect(overviewOther.rangeStart).toBe(OTHER_DATE)
    expect(overviewOther.rangeEnd).toBe(OTHER_DATE)
    expect(overviewOther.byStall).toEqual([])
    expect(overviewOther.total).toEqual({
      orders: 0,
      bookedQty: 0,
      readyOrders: 0,
      pickedUpOrders: 0,
      receivedFen: 0,
      refundedFen: 0,
      netReceivedFen: 0,
    })

    expect((await adminApi.listMenuItems('7', OTHER_DATE)).length).toBe(1)
    expect(await adminApi.listMenuItems('8', OTHER_DATE)).toEqual([])
    expect(await adminApi.listSlots('7', OTHER_DATE)).toEqual([])
    expect(await adminApi.listShifts('7', OTHER_DATE)).toEqual([])
    const staffOrdersOther = await adminApi.listOrders('7', { serviceDate: OTHER_DATE })
    expect(staffOrdersOther).toEqual({ total: 0, records: [] })
  })

  // D2 回归（重点复验：非法数量）
  it('[D2] rejects non-integer, zero or negative quantities without mutating Mock state', async () => {
    await authApi.login('student01', '123456')
    const beforeOrders = await studentApi.myOrders()
    const beforeItem = await publicApi.getMenuItem('81')

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '81', quantity: 1.001, expectedUnitPriceFen: 1200 }],
        },
        'idemp-float-qty',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '81', quantity: 0, expectedUnitPriceFen: 1200 }],
        },
        'idemp-zero-qty',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '81', quantity: -2, expectedUnitPriceFen: 1200 }],
        },
        'idemp-neg-qty',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1.5, expectedUnitPriceFen: 1200 }],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    const afterOrders = await studentApi.myOrders()
    const afterItem = await publicApi.getMenuItem('81')
    expect(afterOrders.total).toBe(beforeOrders.total)
    expect(afterItem.occupied).toBe(beforeItem.occupied)
    expect(afterItem.availableQty).toBe(beforeItem.availableQty)
  })

  // D2 回归（重点复验：跨档口下单与跨供餐日归属校验）
  it('[D2] rejects cross-stall slot, cross-stall menuItem and cross-date order submission', async () => {
    await authApi.login('student01', '123456')
    const beforeOrders = await studentApi.myOrders()

    // 对齐 M2 契约：时段不属于所选档口返回 404 NOT_FOUND
    await expect(
      studentApi.createOrder(
        {
          stallId: '8',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '85', quantity: 1, expectedUnitPriceFen: 1800 }],
        },
        'idemp-cross-stall-slot',
      ),
    ).rejects.toMatchObject({ httpStatus: 404, reason: 'NOT_FOUND' })

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '85', quantity: 1, expectedUnitPriceFen: 1800 }],
        },
        'idemp-cross-stall-item',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      studentApi.slotOffers({
        stallId: '8',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await authApi.login('staff01', '123456')
    const tomorrowSlot = await adminApi.createSlot('7', {
      serviceDate: OTHER_DATE,
      startAt: `${OTHER_DATE}T12:00:00+08:00`,
      endAt: `${OTHER_DATE}T12:15:00+08:00`,
      quota: 20,
      enabled: true,
    })

    await authApi.login('student01', '123456')
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: tomorrowSlot.id,
          expectedSlotStartAt: tomorrowSlot.startAt,
          expectedSlotEndAt: tomorrowSlot.endAt,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-cross-date',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    expect((await studentApi.myOrders()).total).toBe(beforeOrders.total)
  })

  // D3 回归（重点复验：分页）
  it('[D3] enforces page and pageSize pagination across accounts, staff orders, payment exceptions and student orders', async () => {
    await authApi.login('admin01', '123456')

    const accUrlRes = await http.get<PageResult<AdminAccount>>('/admin/accounts?page=1&pageSize=1')
    expect(accUrlRes.data.total).toBe(5)
    expect(accUrlRes.data.records).toHaveLength(1)
    expect(accUrlRes.data.records[0].version).toBe(0)

    const accPage2 = await adminApi.listAccounts({ page: 2, pageSize: 2 })
    expect(accPage2.total).toBe(5)
    expect(accPage2.records).toHaveLength(2)
    expect(accPage2.records.every((acc) => Number.isInteger(acc.version) && acc.version >= 0)).toBe(true)
    expect(accPage2.records[0].id).not.toBe(accUrlRes.data.records[0].id)

    const staffOrdersP1 = await adminApi.listOrders('7', { page: 1, pageSize: 2 })
    const staffOrdersP2 = await adminApi.listOrders('7', { page: 2, pageSize: 2 })
    expect(staffOrdersP1.total).toBeGreaterThanOrEqual(5)
    expect(staffOrdersP1.records).toHaveLength(2)
    expect(staffOrdersP2.records).toHaveLength(2)
    expect(staffOrdersP2.records[0].id).not.toBe(staffOrdersP1.records[0].id)

    const exPage1 = await adminApi.listPaymentExceptions({ page: 1, pageSize: 1 })
    const exPage2 = await adminApi.listPaymentExceptions({ page: 2, pageSize: 1 })
    expect(exPage1.total).toBe(3)
    expect(exPage1.records).toHaveLength(1)
    expect(exPage2.records).toHaveLength(1)
    expect(exPage2.records[0].paymentId).not.toBe(exPage1.records[0].paymentId)

    await expect(adminApi.listAccounts({ page: 0, pageSize: 10 })).rejects.toMatchObject({
      httpStatus: 400,
      reason: 'INVALID_INPUT',
    })

    await authApi.login('student01', '123456')
    const studentPage = await studentApi.myOrders({ page: 1, pageSize: 2 })
    expect(studentPage.total).toBeGreaterThan(2)
    expect(studentPage.records).toHaveLength(2)
  })

  // D3 回归（重点复验：预约配额冲突与 409 STATE_CHANGED 映射）
  it('[D3] returns 409 STATE_CHANGED when menuItem or slot quota is lowered below occupied, plus 409 booking quota conflicts', async () => {
    await authApi.login('staff01', '123456')
    const items = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
    const item81 = items.find((m) => m.id === '81')!
    expect(item81.occupied).toBeGreaterThan(0)

    await expect(
      adminApi.updateMenuItem('7', item81.id, {
        unitPriceFen: item81.unitPriceFen,
        quota: item81.occupied - 1,
        onSale: true,
        version: item81.version,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    const slots = await adminApi.listSlots('7', DEFAULT_SERVICE_DATE)
    const slot31 = slots.find((s) => s.id === '31')!
    expect(slot31.occupied).toBeGreaterThan(0)

    await expect(
      adminApi.updateSlot('7', slot31.id, {
        startAt: slot31.startAt,
        endAt: slot31.endAt,
        quota: slot31.occupied - 1,
        enabled: true,
        version: slot31.version,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'STATE_CHANGED' })

    await authApi.login('student01', '123456')
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '34',
          expectedSlotStartAt: SLOT_34_START,
          expectedSlotEndAt: SLOT_34_END,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-slot-full',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'SLOT_FULL' })

    // 在售但 availableQty=0 的菜品按 M2 契约返回 409 MENU_SHORTAGE（含 menuItemId / availableQty）
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '83', quantity: 1, expectedUnitPriceFen: 1500 }],
        },
        'idemp-sold-out',
      ),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'MENU_SHORTAGE',
      menuItemId: '83',
      availableQty: 0,
    })

    // 停售菜品按 M2 契约返回 409 MENU_UNAVAILABLE（含 menuItemId）
    await authApi.login('staff01', '123456')
    const item82 = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '82')!
    await adminApi.updateMenuItem('7', '82', {
      unitPriceFen: item82.unitPriceFen,
      quota: item82.quota,
      onSale: false,
      version: item82.version,
    })
    await authApi.login('student01', '123456')
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '82', quantity: 1, expectedUnitPriceFen: 500 }],
        },
        'idemp-off-sale',
      ),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'MENU_UNAVAILABLE',
      menuItemId: '82',
    })
  })

  it('supports student payment launch into KDS board and self-cancel before start', async () => {
    await authApi.login('student01', '123456')

    const order = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      },
      'idemp-pay-flow',
    )

    const launch = await studentApi.createPayment(order.id, 'WECHAT', 'idemp-pay-01')
    expect(launch.mode).toBe('REDIRECT')
    expect(launch.attempt.orderId).toBe(order.id)
    expect(launch.attempt.state).toBe('SUCCEEDED')

    await authApi.login('staff01', '123456')
    const board = await kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)
    expect(board.pending.some((c) => c.id === order.id)).toBe(true)

    await authApi.login('student01', '123456')
    const updated = await studentApi.getMyOrder(order.id)
    const cancelled = await studentApi.cancelMyOrder(updated.id, updated.version, 'idemp-cancel-01')
    expect(cancelled.state).toBe('CANCELLED')
    expect(cancelled.cancelReason).toBe('USER')
    expect(cancelled.cancelledAt).toBeTruthy()
  })

  it('rejects duplicate menuItemId with 400 INVALID_INPUT', async () => {
    await authApi.login('student01', '123456')
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [
          { menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 },
          { menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 },
        ],
      }),
    ).rejects.toMatchObject({
      httpStatus: 400,
      reason: 'INVALID_INPUT',
    })
  })

  it('returns 409 NO_PLAN with alternativeSlotIds when station is full', async () => {
    await authApi.login('student01', '123456')
    try {
      await studentApi.createOrder(
        {
          stallId: '7',
          slotId: '33',
          expectedSlotStartAt: SLOT_33_START,
          expectedSlotEndAt: SLOT_33_END,
          items: [{ menuItemId: '81', quantity: 2, expectedUnitPriceFen: 1200 }],
        },
        'idemp-no-plan',
      )
      expect.unreachable('should reject with NO_PLAN')
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError)
      const apiErr = err as ApiError
      expect(apiErr.httpStatus).toBe(409)
      expect(apiErr.reason).toBe('NO_PLAN')
      expect(apiErr.alternativeSlotIds).toEqual(['31', '32'])
    }
  })

  it('returns 409 PRICE_CHANGED and 409 KEY_REUSED on contract conflicts', async () => {
    await authApi.login('student01', '123456')
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          expectedSlotStartAt: SLOT_31_START,
          expectedSlotEndAt: SLOT_31_END,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1100 }],
        },
        'idemp-price-diff',
      ),
    ).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'PRICE_CHANGED',
      menuItemId: '81',
      expectedUnitPriceFen: 1100,
      currentUnitPriceFen: 1200,
    })

    await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        expectedSlotStartAt: SLOT_31_START,
        expectedSlotEndAt: SLOT_31_END,
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      },
      'idemp-reuse',
    )

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '32',
          expectedSlotStartAt: SLOT_32_START,
          expectedSlotEndAt: SLOT_32_END,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-reuse',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'KEY_REUSED' })
  })

  it('runs full KDS lifecycle: BATCH_HAS_HELD block, startBatch, markReady, lookupPickup, confirmPickup', async () => {
    await authApi.login('staff01', '123456')

    await expect(kitchenApi.startBatch('7', '502', 1, 'idemp-b502')).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'BATCH_HAS_HELD',
    })

    const started = await kitchenApi.startBatch('7', '503', 1, 'idemp-b503')
    expect(started.state).toBe('STARTED')
    expect(started.startedAt).toBeTruthy()

    const boardAfterStart = await kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)
    const card9005 = boardAfterStart.preparing.find((c) => c.id === '9005')
    expect(card9005).toBeTruthy()

    const readyCard = await kitchenApi.markReady('7', '9005', card9005!.version, 'idemp-ready-9005')
    expect(readyCard.state).toBe('READY')

    const match = await kitchenApi.lookupPickup('7', '482916')
    expect(match.orderId).toBe('9001')
    expect(match.state).toBe('READY')

    const confirmed = await kitchenApi.confirmPickup(
      '7',
      { orderId: match.orderId, code: '482916', version: match.version },
      'idemp-confirm-9001',
    )
    expect(confirmed.state).toBe('PICKED_UP')
  })

  it('returns OpenAPI-compliant Metrics from GET /reports/overview', async () => {
    await authApi.login('admin01', '123456')
    const overview = await adminApi.getOverview(DEFAULT_SERVICE_DATE, DEFAULT_SERVICE_DATE)
    expect(overview.total.orders).toBeGreaterThan(0)
    expect(overview.total.bookedQty).toBeGreaterThan(0)
    expect(overview.total.netReceivedFen).toBe(
      overview.total.receivedFen - overview.total.refundedFen,
    )
  })

  it('refreshes CSRF token after login and clears it after logout', async () => {
    const first = await authApi.getCsrf()
    const account = await authApi.login('staff01', '123456')
    const second = getCsrfTokenCache()
    expect(account.role).toBe('STAFF')
    expect(account.stallIds).toContain('7')
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)

    await authApi.logout()
    expect(getCsrfTokenCache()).toBeNull()
    await expect(authApi.me({ silent: true })).rejects.toMatchObject({
      httpStatus: 401,
      reason: 'LOGIN_REQUIRED',
    })
  })

  it('[D4] enforces AdminAccount optimistic locking in contractMock while keeping auth Account and session_revision independent', async () => {
    const loggedAdmin = await authApi.login('admin01', '123456')
    expect('version' in loggedAdmin).toBe(false)
    const meAdmin = await authApi.me()
    expect('version' in meAdmin).toBe(false)

    // 创建账号初始 version=0
    const created = await adminApi.createAccount({
      loginName: 'staff_ver_check',
      role: 'STAFF',
      initialPassword: 'password123',
      stallIds: ['7'],
    })
    expect(created.version).toBe(0)

    // 缺少 version 或非法负数/浮点 version 返回 400 INVALID_INPUT，且不修改账号
    await expect(
      http.put(`/admin/accounts/${created.id}`, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8'],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })
    await expect(
      http.put(`/admin/accounts/${created.id}`, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8'],
        version: -1,
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 正常更新后 version + 1
    const updated1 = await adminApi.updateAccount(created.id, {
      role: 'STAFF',
      enabled: true,
      stallIds: ['7', '8'],
      version: 0,
    })
    expect(updated1.version).toBe(1)
    expect(updated1.stallIds).toEqual(['7', '8'])

    // 过期 version=0 返回 409 VERSION_CONFLICT，不修改角色、启用态、档口或 version
    await expect(
      adminApi.updateAccount(created.id, {
        role: 'ADMIN',
        enabled: false,
        stallIds: [],
        version: 0,
      }),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'VERSION_CONFLICT' })

    const afterConflict = (await adminApi.listAllAccounts()).find((a) => a.id === created.id)!
    expect(afterConflict.role).toBe('STAFF')
    expect(afterConflict.enabled).toBe(true)
    expect(afterConflict.stallIds).toEqual(['7', '8'])
    expect(afterConflict.version).toBe(1)

    // 验证 session_revision 与 version 独立：不禁用/不改角色/不缩减档口的更新推进 version 但不使当前会话失效
    const selfAdmin = (await adminApi.listAllAccounts()).find((a) => a.loginName === 'admin01')!
    const selfUpdated = await adminApi.updateAccount(selfAdmin.id, {
      role: 'ADMIN',
      enabled: true,
      stallIds: [],
      version: selfAdmin.version,
    })
    expect(selfUpdated.version).toBe(selfAdmin.version + 1)
    expect((await authApi.me()).loginName).toBe('admin01')
  })
})
