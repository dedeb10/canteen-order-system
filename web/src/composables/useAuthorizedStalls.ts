import { adminApi, publicApi } from '@/api/client'
import type { Account, Canteen, Stall } from '@/types/api'

export interface AuthorizedStallBundle {
  canteens: Canteen[]
  stalls: Stall[]
}

/**
 * 按当前登录身份加载可见食堂与档口列表：
 * - ADMIN：通过管理端接口加载全量食堂与档口（含已停用）
 * - STAFF：通过公开接口解析档口元数据，并严格按 account.stallIds 过滤授权档口，
 *   避免误调用仅限 ADMIN 的 /admin/canteens 导致 403。
 */
export async function loadAuthorizedStalls(
  account: Account | null,
): Promise<AuthorizedStallBundle> {
  if (!account) {
    return { canteens: [], stalls: [] }
  }

  if (account.role === 'ADMIN') {
    const canteens = await adminApi.listCanteens()
    const nested = await Promise.all(canteens.map((c) => adminApi.listStalls(c.id)))
    return { canteens, stalls: nested.flat() }
  }

  if (account.role === 'STAFF') {
    const allowedIds = account.stallIds ?? []
    if (allowedIds.length === 0) {
      return { canteens: [], stalls: [] }
    }
    const canteens = await publicApi.listCanteens()
    const nested = await Promise.all(canteens.map((c) => publicApi.listStalls(c.id)))
    const publicStalls = nested.flat()
    const byId = new Map(publicStalls.map((s) => [s.id, s]))

    const authorized: Stall[] = allowedIds.map((id) => {
      const matched = byId.get(id)
      if (matched) return matched
      return {
        id,
        canteenId: '',
        name: `授权档口 #${id}`,
        pickupLocation: '已停用或待配置窗口',
        enabled: false,
      }
    })
    return { canteens, stalls: authorized }
  }

  return { canteens: [], stalls: [] }
}
