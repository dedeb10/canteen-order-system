import { beforeEach, describe, expect, it } from 'vitest'
import { authApi, http, kitchenApi, resetMockState, studentApi } from '@/api/client'
import { ApiError, getCsrfTokenCache } from '@/api/http'

describe('HTTP interceptor & OpenAPI v0.2.0 contract mock', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('enables Session Cookie credentials and auto-injects X-CSRF-Token on POST', async () => {
    expect(http.defaults.withCredentials).toBe(true)
    expect(getCsrfTokenCache()).toBeNull()

    const offers = await studentApi.slotOffers({
      stallId: '7',
      serviceDate: '2026-12-07',
      items: [{ menuItemId: '81', quantity: 2 }],
    })

    expect(getCsrfTokenCache()).toBeTruthy()
    expect(offers.find((o) => o.slot.id === '31')?.canBook).toBe(true)
    expect(offers.find((o) => o.slot.id === '33')?.reasonCode).toBe('NO_PLAN')
  })

  it('reproduces shared order example (stall 7, slot 31, item 81, 2x1200=2400 fen)', async () => {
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
    expect(order.state).toBe('PENDING_PAYMENT')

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

  it('rejects duplicate menuItemId with 400 INVALID_INPUT', async () => {
    await expect(
      studentApi.slotOffers({
        stallId: '7',
        serviceDate: '2026-12-07',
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

  it('blocks starting batch with heldQty > 0 (409 BATCH_HAS_HELD) and allows paid-only batch', async () => {
    await expect(kitchenApi.startBatch('7', '502', 1, 'idemp-b502')).rejects.toMatchObject({
      httpStatus: 409,
      reason: 'BATCH_HAS_HELD',
    })

    const started = await kitchenApi.startBatch('7', '501', 1, 'idemp-b501')
    expect(started.state).toBe('STARTED')
    expect(started.startedAt).toBeTruthy()
  })

  it('refreshes CSRF token after login', async () => {
    const first = await authApi.getCsrf()
    const account = await authApi.login('staff01', 'demo-pass')
    const second = getCsrfTokenCache()
    expect(account.role).toBe('STAFF')
    expect(account.stallIds).toEqual(['7'])
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
  })
})
