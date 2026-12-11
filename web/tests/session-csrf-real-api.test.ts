import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { createApiBundle } from '@/api/client'
import {
  ApiError,
  createHttpClient,
  getCsrfTokenCache,
  setForbiddenHandler,
  setUnauthorizedHandler,
} from '@/api/http'

interface RecordedReq {
  method: string
  url: string
  params?: Record<string, unknown>
  headers: Record<string, unknown>
  withCredentials?: boolean
  data?: unknown
}

function makeResponse(config: InternalAxiosRequestConfig, status: number, body: unknown) {
  const response = {
    data: body,
    status,
    statusText: String(status),
    headers: {},
    config,
  }
  if (status >= 400) {
    return Promise.reject(
      new AxiosError(`Request failed with status code ${status}`, String(status), config, undefined, response),
    )
  }
  return Promise.resolve(response)
}

describe('Real HTTP Session Cookie + CSRF transport (without contract mock)', () => {
  it('sets withCredentials, fetches GET /auth/csrf, injects X-CSRF-Token on POST/PUT, rotates after login and clears on logout', async () => {
    const recorded: RecordedReq[] = []
    let csrfCounter = 0

    const adapter: AxiosAdapter = async (config) => {
      const method = (config.method || 'get').toUpperCase()
      const url = config.url || ''
      const headers =
        typeof config.headers?.toJSON === 'function'
          ? (config.headers.toJSON() as Record<string, unknown>)
          : { ...(config.headers as Record<string, unknown>) }
      recorded.push({
        method,
        url,
        params: config.params as Record<string, unknown> | undefined,
        headers,
        withCredentials: config.withCredentials,
        data: config.data ? JSON.parse(String(config.data)) : undefined,
      })

      if (method === 'GET' && url === '/auth/csrf') {
        csrfCounter += 1
        return makeResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: { token: `real-csrf-token-${csrfCounter}`, headerName: 'X-CSRF-Token' },
        })
      }

      if (method === 'POST' && url === '/auth/login') {
        return makeResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: { id: '301', loginName: 'admin01', role: 'ADMIN', enabled: true, stallIds: [] },
        })
      }

      if (method === 'POST' && url === '/admin/canteens') {
        return makeResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: { id: '9', name: '第三食堂', enabled: true },
        })
      }

      if (method === 'PUT' && url === '/admin/canteens/9') {
        return makeResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: { id: '9', name: '第三食堂（翻新）', enabled: false },
        })
      }

      if (method === 'POST' && url === '/auth/logout') {
        return makeResponse(config, 200, { code: 1, msg: 'ok', data: { loggedOut: true } })
      }

      if (method === 'GET' && url === '/stalls/7/menu') {
        return makeResponse(config, 200, { code: 1, msg: 'ok', data: [] })
      }

      return makeResponse(config, 404, { code: 0, msg: 'not found', data: { reason: 'NOT_FOUND' } })
    }

    const realClient = createHttpClient({ adapter })
    const api = createApiBundle(realClient, realClient)

    expect(realClient.defaults.withCredentials).toBe(true)

    // GET 公开菜单不注入 X-CSRF-Token，且携带 OpenAPI query 参数
    await api.publicApi.getMenu('7', '2026-12-09', { category: '主食炒饭', keyword: '蛋炒饭' })
    expect(recorded[0].method).toBe('GET')
    expect(recorded[0].url).toBe('/stalls/7/menu')
    expect(recorded[0].params).toEqual({
      serviceDate: '2026-12-09',
      category: '主食炒饭',
      keyword: '蛋炒饭',
    })
    expect(recorded[0].headers['X-CSRF-Token']).toBeUndefined()
    expect(recorded[0].withCredentials).toBe(true)

    // 登录自动拉取 CSRF -> 发送 POST /auth/login -> 登录后刷新 CSRF
    const account = await api.authApi.login('admin01', '123456')
    expect(account.role).toBe('ADMIN')
    expect(getCsrfTokenCache(realClient)).toBe('real-csrf-token-2')

    const loginReq = recorded.find((r) => r.url === '/auth/login')
    expect(loginReq?.headers['X-CSRF-Token']).toBe('real-csrf-token-1')

    // 后续 POST 和 PUT 自动携带刷新后的 CSRF token
    await api.adminApi.createCanteen({ name: '第三食堂', enabled: true })
    await api.adminApi.updateCanteen('9', { name: '第三食堂（翻新）', enabled: false })
    const postCanteen = recorded.find((r) => r.method === 'POST' && r.url === '/admin/canteens')
    const putCanteen = recorded.find((r) => r.method === 'PUT' && r.url === '/admin/canteens/9')
    expect(postCanteen?.headers['X-CSRF-Token']).toBe('real-csrf-token-2')
    expect(putCanteen?.headers['X-CSRF-Token']).toBe('real-csrf-token-2')

    // 退出登录携带 CSRF 并清空本地 CSRF 缓存
    await api.authApi.logout()
    expect(getCsrfTokenCache(realClient)).toBeNull()
  })

  it('handles 401 session expiration and 403 permission denial properly, while keeping silent /auth/me non-redirecting', async () => {
    const onUnauthorized = vi.fn()
    const onForbidden = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    setForbiddenHandler(onForbidden)

    const adapter: AxiosAdapter = async (config) => {
      const url = config.url || ''
      if (url === '/auth/csrf') {
        return makeResponse(config, 200, {
          code: 1,
          msg: 'ok',
          data: { token: 'csrf-active', headerName: 'X-CSRF-Token' },
        })
      }
      if (url === '/auth/me') {
        return makeResponse(config, 401, {
          code: 0,
          msg: '请先登录',
          data: { reason: 'LOGIN_REQUIRED' },
        })
      }
      if (url === '/admin/canteens') {
        return makeResponse(config, 401, {
          code: 0,
          msg: '会话已失效，请重新登录',
          data: { reason: 'LOGIN_REQUIRED' },
        })
      }
      if (url === '/admin/accounts') {
        return makeResponse(config, 403, {
          code: 0,
          msg: '请求未获授权',
          data: { reason: 'SCOPE_DENIED' },
        })
      }
      return makeResponse(config, 404, { code: 0, msg: 'not found', data: { reason: 'NOT_FOUND' } })
    }

    const client = createHttpClient({ adapter })
    const api = createApiBundle(client, client)

    // 先缓存一个 CSRF token
    await api.authApi.getCsrf()
    expect(getCsrfTokenCache(client)).toBe('csrf-active')

    // 静默探测 /auth/me 返回 401 不应触发全局强制跳登录回调
    await expect(api.authApi.me({ silent: true })).rejects.toBeInstanceOf(ApiError)
    expect(onUnauthorized).not.toHaveBeenCalled()

    // 受保护接口返回 401 必须清空 CSRF 缓存并触发 unauthorizedHandler
    await expect(api.adminApi.listCanteens()).rejects.toMatchObject({
      httpStatus: 401,
      reason: 'LOGIN_REQUIRED',
    })
    expect(getCsrfTokenCache(client)).toBeNull()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)

    // 受保护接口返回 403 必须触发 forbiddenHandler
    await expect(api.adminApi.listAccounts()).rejects.toMatchObject({
      httpStatus: 403,
      reason: 'SCOPE_DENIED',
    })
    expect(onForbidden).toHaveBeenCalledTimes(1)

    // 清理全局 handler 避免污染其他测试
    setUnauthorizedHandler(null)
    setForbiddenHandler(null)
  })
})
