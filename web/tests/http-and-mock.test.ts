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
import type { Account, PageResult } from '@/types/api'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

const OTHER_DATE = '2026-12-08'

describe('HTTP interceptor & OpenAPI v0.2.0 contract mock', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('enables Session Cookie credentials and auto-injects X-CSRF-Token on POST', async () => {
    expect(http.defaults.withCredentials).toBe(true)
    expect(getCsrfTokenCache()).toBeNull()

    const offers = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: DEFAULT_SERVICE_DATE,
      items: [{ menuItemId: '81', quantity: 2 }],
    })

    expect(getCsrfTokenCache()).toBeTruthy()
    const slot31 = offers.find((o) => o.slot.id === '31')
    expect(slot31?.canBook).toBe(true)
    expect(typeof slot31?.slot.remaining).toBe('number')
    expect(offers.find((o) => o.slot.id === '33')?.reasonCode).toBe('NO_PLAN')
    expect(offers.find((o) => o.slot.id === '34')?.reasonCode).toBe('SLOT_FULL')
  })

  it('reproduces shared order example (stall 7, slot 31, item 81, 2x1200=2400 fen) with OpenAPI fields', async () => {
    const order = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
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
    expect(Array.isArray(order.payments)).toBe(true)
    expect(Array.isArray(order.refunds)).toBe(true)

    // 同一幂等键 + 相同内容重试返回同一订单
    const retry = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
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

    const offersToday = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: DEFAULT_SERVICE_DATE,
      items: [{ menuItemId: '81', quantity: 2 }],
    })
    const offersOther = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: OTHER_DATE,
      items: [{ menuItemId: '81', quantity: 2 }],
    })
    expect(offersToday.length).toBeGreaterThan(0)
    expect(offersToday.every((o) => o.slot.serviceDate === DEFAULT_SERVICE_DATE)).toBe(true)
    expect(offersOther).toEqual([])

    const boardToday = await kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)
    const boardOther = await kitchenApi.getBoard('7', OTHER_DATE)
    expect(boardToday.counts.pending + boardToday.counts.preparing + boardToday.counts.ready).toBeGreaterThan(0)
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

    expect(await adminApi.listMenuItems('7', OTHER_DATE)).toEqual([])
    expect(await adminApi.listSlots('7', OTHER_DATE)).toEqual([])
    expect(await adminApi.listShifts('7', OTHER_DATE)).toEqual([])
    const staffOrdersOther = await adminApi.listOrders('7', { serviceDate: OTHER_DATE })
    expect(staffOrdersOther).toEqual({ total: 0, records: [] })
  })

  // D2 回归（重点复验：非法数量）
  it('[D2] rejects non-integer, zero or negative quantities without mutating Mock state', async () => {
    const beforeOrders = await studentApi.myOrders()
    const beforeItem = await publicApi.getMenuItem('81')

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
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
          items: [{ menuItemId: '81', quantity: -2, expectedUnitPriceFen: 1200 }],
        },
        'idemp-neg-qty',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1.5 }],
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
    const beforeOrders = await studentApi.myOrders()

    // 档口 "8" 提交档口 "7" 的时段 "31"
    await expect(
      studentApi.createOrder(
        {
          stallId: '8',
          slotId: '31',
          items: [{ menuItemId: '85', quantity: 1, expectedUnitPriceFen: 1800 }],
        },
        'idemp-cross-stall-slot',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 档口 "7" 提交档口 "8" 的菜单项 "85"
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          items: [{ menuItemId: '85', quantity: 1, expectedUnitPriceFen: 1800 }],
        },
        'idemp-cross-stall-item',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 试算接口同样拦截跨档口菜品
    await expect(
      studentApi.slotOffers({
        stallId: '8',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [{ menuItemId: '81', quantity: 1 }],
      }),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    // 跨供餐日校验：为 2026-12-08 新增档口 7 时段后，用 2026-12-07 的菜单项 81 下单必须拦截
    const tomorrowSlot = await adminApi.createSlot('7', {
      serviceDate: OTHER_DATE,
      startAt: `${OTHER_DATE}T12:00:00+08:00`,
      endAt: `${OTHER_DATE}T12:15:00+08:00`,
      quota: 20,
      enabled: true,
    })
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: tomorrowSlot.id,
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-cross-date',
      ),
    ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })

    expect((await studentApi.myOrders()).total).toBe(beforeOrders.total)
  })

  // D3 回归（重点复验：分页）
  it('[D3] enforces page and pageSize pagination across accounts, staff orders, payment exceptions and student orders', async () => {
    // 支持 URL query string 直接传参（复现审计用例 GET /admin/accounts?page=1&pageSize=1）
    const accUrlRes = await http.get<PageResult<Account>>('/admin/accounts?page=1&pageSize=1')
    expect(accUrlRes.data.total).toBe(5)
    expect(accUrlRes.data.records).toHaveLength(1)

    const accPage2 = await adminApi.listAccounts({ page: 2, pageSize: 2 })
    expect(accPage2.total).toBe(5)
    expect(accPage2.records).toHaveLength(2)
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

    const studentPage = await studentApi.myOrders({ page: 1, pageSize: 2 })
    expect(studentPage.total).toBeGreaterThan(2)
    expect(studentPage.records).toHaveLength(2)

    await expect(adminApi.listAccounts({ page: 0, pageSize: 10 })).rejects.toMatchObject({
      httpStatus: 400,
      reason: 'INVALID_INPUT',
    })
  })

  // D3 回归（重点复验：预约配额冲突与 409 STATE_CHANGED 映射）
  it('[D3] returns 409 STATE_CHANGED when menuItem or slot quota is lowered below occupied, plus 409 booking quota conflicts', async () => {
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

    // 预约下单配额冲突：时段已满 (SLOT_FULL) 与菜品售罄 (MENU_UNAVAILABLE)
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '34',
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-slot-full',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'SLOT_FULL' })

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          items: [{ menuItemId: '83', quantity: 1, expectedUnitPriceFen: 1500 }],
        },
        'idemp-sold-out',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'MENU_UNAVAILABLE' })
  })

  it('supports student payment launch into KDS board and self-cancel before start', async () => {
    const order = await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      },
      'idemp-pay-flow',
    )

    const launch = await studentApi.createPayment(order.id, 'WECHAT', 'idemp-pay-01')
    expect(launch.mode).toBe('REDIRECT')
    expect(launch.attempt.orderId).toBe(order.id)
    expect(launch.attempt.state).toBe('SUCCEEDED')

    const board = await kitchenApi.getBoard('7', DEFAULT_SERVICE_DATE)
    expect(board.pending.some((c) => c.id === order.id)).toBe(true)

    const updated = await studentApi.getMyOrder(order.id)
    const cancelled = await studentApi.cancelMyOrder(updated.id, updated.version, 'idemp-cancel-01')
    expect(cancelled.state).toBe('CANCELLED')
    expect(cancelled.refunds.length).toBe(1)
  })

  it('rejects duplicate menuItemId with 400 INVALID_INPUT', async () => {
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: DEFAULT_SERVICE_DATE,
        items: [
          { menuItemId: '81', quantity: 1 },
          { menuItemId: '81', quantity: 1 },
        ],
      }),
    ).rejects.toMatchObject({
      httpStatus: 400,
      reason: 'INVALID_INPUT',
    })
  })

  it('returns 409 NO_PLAN with alternativeSlotIds when station is full', async () => {
    try {
      await studentApi.createOrder(
        {
          stallId: '7',
          slotId: '33',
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
      expect(apiErr.alternativeSlotIds).toEqual(['32'])
    }
  })

  it('returns 409 PRICE_CHANGED and 409 KEY_REUSED on contract conflicts', async () => {
    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '31',
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1100 }],
        },
        'idemp-price-diff',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'PRICE_CHANGED' })

    await studentApi.createOrder(
      {
        stallId: '7',
        slotId: '31',
        items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
      },
      'idemp-reuse',
    )

    await expect(
      studentApi.createOrder(
        {
          stallId: '7',
          slotId: '32',
          items: [{ menuItemId: '81', quantity: 1, expectedUnitPriceFen: 1200 }],
        },
        'idemp-reuse',
      ),
    ).rejects.toMatchObject({ httpStatus: 409, reason: 'KEY_REUSED' })
  })

  it('runs full KDS lifecycle: BATCH_HAS_HELD block, startBatch, markReady, lookupPickup, confirmPickup', async () => {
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
    const overview = await adminApi.getOverview(DEFAULT_SERVICE_DATE, DEFAULT_SERVICE_DATE)
    expect(overview.total.orders).toBeGreaterThan(0)
    expect(overview.total.bookedQty).toBeGreaterThan(0)
    expect(overview.total.netReceivedFen).toBe(
      overview.total.receivedFen - overview.total.refundedFen,
    )
  })

  it('refreshes CSRF token after login', async () => {
    const first = await authApi.getCsrf()
    const account = await authApi.login('staff01', 'demo-pass')
    const second = getCsrfTokenCache()
    expect(account.role).toBe('STAFF')
    expect(account.stallIds).toContain('7')
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
  })
})
