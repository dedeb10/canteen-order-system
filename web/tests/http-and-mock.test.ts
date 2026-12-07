import { beforeEach, describe, expect, it } from 'vitest'
import { adminApi, authApi, http, kitchenApi, resetMockState, studentApi } from '@/api/client'
import { ApiError, getCsrfTokenCache } from '@/api/http'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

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
