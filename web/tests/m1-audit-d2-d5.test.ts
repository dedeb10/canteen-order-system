import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App.vue'
import { adminApi, authApi, createApiBundle, http, resetMockState } from '@/api/client'
import { ApiError, createHttpClient, getCsrfTokenCache, setCsrfToken } from '@/api/http'
import { createAppRouter } from '@/router'
import { useKitchenStore } from '@/stores/kitchen'
import { useSessionStore } from '@/stores/session'
import AdminDailyMenuView from '@/views/admin/AdminDailyMenuView.vue'
import AdminStallsView from '@/views/admin/AdminStallsView.vue'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

async function mountAppAt(path: string, loginAs?: { loginName: string; password?: string }) {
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

function makeAdapterResponse(config: InternalAxiosRequestConfig, status: number, body: unknown) {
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

describe('M1 Audit Fixes D2-D5 Regression Suite', () => {
  beforeEach(() => {
    resetMockState()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // ==================== D2：退出登录一致性与 CSRF 有限重试 ====================
  describe('D2: Logout failure handling, CSRF retry and session verification', () => {
    it('completes normal logout, clears session, and stays logged out after page refresh', async () => {
      const { wrapper, router, pinia } = await mountAppAt('/admin/canteens', {
        loginName: 'admin01',
      })
      const session = useSessionStore(pinia)
      expect(session.account?.loginName).toBe('admin01')

      const logoutBtn = wrapper.findAll('button').find((b) => b.text().includes('退出登录'))
      expect(logoutBtn).toBeTruthy()
      await logoutBtn!.trigger('click')
      await vi.waitFor(() => {
        expect(router.currentRoute.value.path).toBe('/admin/login')
      })
      await flushPromises()
      expect(session.account).toBeNull()
      wrapper.unmount()

      // 模拟退出成功后刷新页面（全新 Pinia + Router 重新挂载并探测 /auth/me）
      const refreshed = await mountAppAt('/admin/canteens')
      expect(refreshed.router.currentRoute.value.path).toBe('/admin/login')
      expect(useSessionStore(refreshed.pinia).account).toBeNull()
      refreshed.wrapper.unmount()
    })

    it('retries POST /auth/logout once after refreshing stale CSRF token on 403', async () => {
      let csrfSeq = 1
      let validCsrf = 'csrf-initial'
      let logoutCalls = 0
      const receivedTokens: string[] = []

      const adapter: AxiosAdapter = async (config) => {
        const method = (config.method || 'get').toUpperCase()
        const url = config.url || ''
        if (method === 'GET' && url === '/auth/csrf') {
          csrfSeq += 1
          validCsrf = `csrf-fresh-${csrfSeq}`
          return makeAdapterResponse(config, 200, {
            code: 1,
            msg: 'ok',
            data: { token: validCsrf, headerName: 'X-CSRF-Token' },
          })
        }
        if (method === 'POST' && url === '/auth/logout') {
          logoutCalls += 1
          const headerVal = String(config.headers?.get?.('X-CSRF-Token') ?? '')
          receivedTokens.push(headerVal)
          if (headerVal !== validCsrf) {
            return makeAdapterResponse(config, 403, {
              code: 0,
              msg: '无效的 X-CSRF-Token',
              data: { reason: 'SCOPE_DENIED' },
            })
          }
          return makeAdapterResponse(config, 200, {
            code: 1,
            msg: 'ok',
            data: { loggedOut: true },
          })
        }
        return makeAdapterResponse(config, 404, { code: 0, msg: 'not found', data: { reason: 'NOT_FOUND' } })
      }

      const client = createHttpClient({ adapter })
      const bundle = createApiBundle(client, client)
      // 注入过期的本地 CSRF 缓存，触发第一次 logout 返回 403 -> 自动刷新 CSRF -> 重试成功
      setCsrfToken('csrf-expired-stale', client)

      const res = await bundle.authApi.logout()
      expect(res).toEqual({ loggedOut: true })
      expect(logoutCalls).toBe(2)
      expect(receivedTokens[0]).toBe('csrf-expired-stale')
      expect(receivedTokens[1]).toBe(validCsrf)
      expect(getCsrfTokenCache(client)).toBeNull()
    })

    it('keeps active session, shows explicit error, and does NOT redirect when logout keeps failing with 403 while /auth/me returns 200 ADMIN', async () => {
      const { wrapper, router, pinia } = await mountAppAt('/admin/canteens', {
        loginName: 'admin01',
      })
      const session = useSessionStore(pinia)
      expect(session.account?.role).toBe('ADMIN')

      // 模拟退出接口持续返回 403，而服务端 /auth/me 依然返回 200 ADMIN
      vi.spyOn(authApi, 'logout').mockRejectedValue(
        new ApiError({
          message: 'CSRF 校验失败或无权限执行注销',
          httpStatus: 403,
          reason: 'SCOPE_DENIED',
        }),
      )

      const logoutBtn = wrapper.findAll('button').find((b) => b.text().includes('退出登录'))
      expect(logoutBtn).toBeTruthy()
      await logoutBtn!.trigger('click')
      await flushPromises()

      // 必须保留当前登录状态且不跳转登录页，绝不把 403 误判为已退出
      expect(router.currentRoute.value.path).toBe('/admin/canteens')
      expect(session.account?.loginName).toBe('admin01')
      expect(session.account?.role).toBe('ADMIN')
      expect(session.logoutError).toContain('退出登录失败')
      expect(wrapper.text()).toContain('退出登录失败')
      wrapper.unmount()
    })

    it('preserves KDS authorized stalls and route when kitchen logout fails', async () => {
      const { wrapper, router, pinia } = await mountAppAt('/kitchen', { loginName: 'staff01' })
      const session = useSessionStore(pinia)
      const kitchen = useKitchenStore(pinia)
      expect(kitchen.authorizedStalls.length).toBeGreaterThan(0)

      vi.spyOn(authApi, 'logout').mockRejectedValue(
        new ApiError({ message: '服务端异常', httpStatus: 500, reason: 'NETWORK_ERROR' }),
      )

      const logoutBtn = wrapper.find('.logout-btn')
      await logoutBtn.trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.path).toBe('/kitchen')
      expect(session.account?.loginName).toBe('staff01')
      expect(kitchen.authorizedStalls.length).toBeGreaterThan(0)
      expect(wrapper.text()).toContain('退出登录失败')
      wrapper.unmount()
    })

    it('clears local session state via /auth/me 401 when server session has already expired', async () => {
      const { wrapper, router, pinia } = await mountAppAt('/admin/canteens', {
        loginName: 'admin01',
      })
      const session = useSessionStore(pinia)

      // 模拟服务端会话已过期：logout 失败且 /auth/me 返回 401
      vi.spyOn(authApi, 'logout').mockRejectedValue(
        new ApiError({ message: '未登录或会话已失效', httpStatus: 401, reason: 'LOGIN_REQUIRED' }),
      )
      vi.spyOn(authApi, 'me').mockRejectedValue(
        new ApiError({ message: '未登录或会话已失效', httpStatus: 401, reason: 'LOGIN_REQUIRED' }),
      )

      const logoutBtn = wrapper.findAll('button').find((b) => b.text().includes('退出登录'))
      await logoutBtn!.trigger('click')
      await vi.waitFor(() => {
        expect(router.currentRoute.value.path).toBe('/admin/login')
      })
      await flushPromises()

      expect(session.account).toBeNull()
      wrapper.unmount()
    })
  })

  // ==================== D3：登录表单放开过度限制且不篡改账号密码 ====================
  describe('D3: Login form validation aligned with backend contract', () => {
    it('allows short password, short/special loginName, and preserves exact password characters without trimming across all 3 login portals', async () => {
      // 在 Mock 中先以管理员身份创建一个短登录名、含特殊字符且带短密码+空格密码的测试账号
      await authApi.login('admin01', '123456')
      await adminApi.createAccount({
        loginName: 's+1',
        role: 'STUDENT',
        initialPassword: ' 12 ',
        stallIds: [],
      })
      await adminApi.createAccount({
        loginName: 'a1',
        role: 'ADMIN',
        initialPassword: 'pw',
        stallIds: [],
      })
      await adminApi.createAccount({
        loginName: 'k1',
        role: 'STAFF',
        initialPassword: '9',
        stallIds: ['7'],
      })
      await authApi.logout()

      const loginSpy = vi.spyOn(authApi, 'login')

      // 1. 学生端：短账号 's+1' + 含空格短密码 ' 12 ' 不应被前端拦截，且原样透传
      const studentApp = await mountAppAt('/student/login')
      await studentApp.wrapper.find('#student-login-name').setValue('s+1')
      await studentApp.wrapper.find('#student-login-password').setValue(' 12 ')
      await studentApp.wrapper.find('form').trigger('submit')
      await vi.waitFor(
        () => {
          expect(studentApp.router.currentRoute.value.path).toBe('/student')
        },
        { timeout: 10000 },
      )
      expect(loginSpy).toHaveBeenLastCalledWith('s+1', ' 12 ')
      await authApi.logout()
      studentApp.wrapper.unmount()

      // 2. 管理端：短账号 'a1' + 2 位短密码 'pw' 直接提交成功
      const adminApp = await mountAppAt('/admin/login')
      await adminApp.wrapper.find('#admin-login-name').setValue('a1')
      await adminApp.wrapper.find('#admin-login-password').setValue('pw')
      await adminApp.wrapper.find('form').trigger('submit')
      await vi.waitFor(
        () => {
          expect(adminApp.router.currentRoute.value.path).toBe('/admin')
        },
        { timeout: 10000 },
      )
      expect(loginSpy).toHaveBeenLastCalledWith('a1', 'pw')
      await authApi.logout()
      adminApp.wrapper.unmount()

      // 3. 后厨端：短账号 'k1' + 1 位短密码 '9' 直接提交成功
      const kdsApp = await mountAppAt('/kitchen/login')
      await kdsApp.wrapper.find('#kds-login-name').setValue('k1')
      await kdsApp.wrapper.find('#kds-login-password').setValue('9')
      await kdsApp.wrapper.find('form').trigger('submit')
      await vi.waitFor(
        () => {
          expect(kdsApp.router.currentRoute.value.path).toBe('/kitchen')
        },
        { timeout: 10000 },
      )
      expect(loginSpy).toHaveBeenLastCalledWith('k1', '9')
      kdsApp.wrapper.unmount()
    })

    it('still blocks empty loginName or empty password without issuing network request', async () => {
      const loginSpy = vi.spyOn(authApi, 'login')
      const { wrapper } = await mountAppAt('/admin/login')
      await wrapper.find('form').trigger('submit')
      await flushPromises()
      expect(wrapper.text()).toContain('请输入管理员登录名')
      expect(wrapper.text()).toContain('请输入登录密码')
      expect(loginSpy).not.toHaveBeenCalled()
      wrapper.unmount()
    })
  })

  // ==================== D4：档口授权防覆盖账号状态与完整分页 ====================
  describe('D4: Stall authorization preserves disabled account state, role, existing stalls and full pagination', () => {
    it('paginates across all account pages instead of assuming first page contains all accounts', async () => {
      await authApi.login('admin01', '123456')
      const listSpy = vi.spyOn(adminApi, 'listAccounts')
      // 默认种子共 5 个账号，pageSize=2 时需分 3 页拉取完整
      const all = await adminApi.listAllAccounts(2)
      expect(all).toHaveLength(5)
      expect(all.some((a) => a.loginName === 'admin01')).toBe(true)
      expect(listSpy).toHaveBeenCalledTimes(3)
    })

    it('does NOT re-enable a disabled STAFF account or overwrite role/other stalls when updating stall authorization in AdminStallsView', async () => {
      await authApi.login('admin01', '123456')

      // 确认 staff_noodle 初始为启用状态，管辖档口 ['9']
      const initialList = await adminApi.listAllAccounts()
      const targetStaff = initialList.find((a) => a.loginName === 'staff_noodle')!
      expect(targetStaff.enabled).toBe(true)
      expect(targetStaff.stallIds).toEqual(['9'])

      // 1. 管理员打开档口管理页（此时页面首次加载时看到的是初始状态）
      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/stalls')
      await router.isReady()

      const wrapper = mount(AdminStallsView, {
        global: { plugins: [pinia, router] },
      })
      await flushPromises()

      // 2. 打开档口 #7（川湘小炒档）的「关联负责人」弹窗
      const firstRowBtn = wrapper.findAll('button').find((b) => b.text().includes('关联负责人'))
      expect(firstRowBtn).toBeTruthy()
      await firstRowBtn!.trigger('click')
      await flushPromises()

      // 3. 模拟在此期间管理员（另一入口/标签页）禁用了 staff_noodle，且为其新增了档口 #10 授权
      await adminApi.updateAccount(targetStaff.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['9', '10'],
      })

      // 4. 在档口授权弹窗中勾选 staff_noodle 加入档口 #7 并保存
      const vm = wrapper.vm as unknown as {
        selectedManagerIds: string[]
        saveManagers: () => Promise<void>
      }
      vm.selectedManagerIds = Array.from(new Set([...vm.selectedManagerIds, targetStaff.id]))
      await vm.saveManagers()
      await flushPromises()

      // 5. 再次查询账号：必须仍然保持禁用状态、角色 STAFF 不变、原有档口 #9/#10 未被覆盖且新增 #7
      const afterAccounts = await adminApi.listAllAccounts()
      const updated = afterAccounts.find((a) => a.id === targetStaff.id)!
      expect(updated.enabled).toBe(false)
      expect(updated.role).toBe('STAFF')
      expect(updated.stallIds.sort()).toEqual(['10', '7', '9'])
      wrapper.unmount()
    })

    it('skips accounts whose role concurrently changed away from STAFF instead of overwriting them', async () => {
      await authApi.login('admin01', '123456')
      const initialList = await adminApi.listAllAccounts()
      const targetStaff = initialList.find((a) => a.loginName === 'staff_noodle')!

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/stalls')
      await router.isReady()
      const wrapper = mount(AdminStallsView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const firstRowBtn = wrapper.findAll('button').find((b) => b.text().includes('关联负责人'))
      await firstRowBtn!.trigger('click')
      await flushPromises()

      // 并发将其角色改为 ADMIN（stallIds 清空）
      await adminApi.updateAccount(targetStaff.id, {
        role: 'ADMIN',
        enabled: true,
        stallIds: [],
      })

      const vm = wrapper.vm as unknown as {
        selectedManagerIds: string[]
        saveManagers: () => Promise<void>
      }
      vm.selectedManagerIds = Array.from(new Set([...vm.selectedManagerIds, targetStaff.id]))
      await vm.saveManagers()
      await flushPromises()

      const latest = (await adminApi.listAllAccounts()).find((a) => a.id === targetStaff.id)!
      expect(latest.role).toBe('ADMIN')
      expect(latest.stallIds).toEqual([])
      expect(wrapper.text()).toContain('角色已变更')
      wrapper.unmount()
    })
  })

  // ==================== D5：每日菜单单项启售/停售与 409 VERSION_CONFLICT ====================
  describe('D5: Daily menu single-item on/off-sale toggle and 409 VERSION_CONFLICT handling', () => {
    it('supports explicit single-item off-sale and on-sale without re-enabling manually disabled items, preserving price/quota/occupied/version', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      // 页面不包含混淆性的「发布当日菜单」整日发布按钮
      expect(wrapper.text()).not.toContain('发布当日菜单')

      const beforeItems = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
      const item81 = beforeItems.find((m) => m.id === '81')!
      const item82 = beforeItems.find((m) => m.id === '82')!
      expect(item81.onSale).toBe(true)
      expect(item82.onSale).toBe(true)

      // 先将 item82 手动停售（使用页面单项停售操作）
      const vm = wrapper.vm as unknown as {
        handleToggleSale: (row: typeof item82, targetOnSale: boolean) => Promise<void>
      }
      await vm.handleToggleSale(item82, false)
      await flushPromises()

      const afterOffSale = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
      const item82Off = afterOffSale.find((m) => m.id === '82')!
      expect(item82Off.onSale).toBe(false)
      expect(item82Off.unitPriceFen).toBe(item82.unitPriceFen)
      expect(item82Off.quota).toBe(item82.quota)
      expect(item82Off.occupied).toBe(item82.occupied)
      expect(item82Off.version).toBe(item82.version + 1)

      // 对 item81 先停售再单项启售，确认手动停售的 item82 依然保持停售，不会被误重新启售
      const item81Now = afterOffSale.find((m) => m.id === '81')!
      await vm.handleToggleSale(item81Now, false)
      await flushPromises()
      const after81Off = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      expect(after81Off.onSale).toBe(false)
      expect(after81Off.version).toBe(item81.version + 1)

      await vm.handleToggleSale(after81Off, true)
      await flushPromises()
      const finalItems = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
      expect(finalItems.find((m) => m.id === '81')!.onSale).toBe(true)
      expect(finalItems.find((m) => m.id === '81')!.version).toBe(item81.version + 2)
      expect(finalItems.find((m) => m.id === '82')!.onSale).toBe(false)

      wrapper.unmount()
    })

    it('surfaces explicit 409 VERSION_CONFLICT message, never shows success on failure, and refreshes latest version for retry', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const staleItem = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      const staleVersion = staleItem.version

      // 模拟并发操作抢先更新服务端菜单项，使版本 +1
      await adminApi.updateMenuItem('7', staleItem.id, {
        unitPriceFen: staleItem.unitPriceFen + 100,
        quota: staleItem.quota,
        onSale: true,
        version: staleVersion,
      })

      // 页面仍以旧快照版本发起单项停售 -> 必须触发 409 VERSION_CONFLICT
      const vm = wrapper.vm as unknown as {
        handleToggleSale: (row: typeof staleItem, targetOnSale: boolean) => Promise<void>
      }
      await vm.handleToggleSale(staleItem, false)
      await flushPromises()

      expect(wrapper.text()).toContain('409 VERSION_CONFLICT')
      expect(wrapper.text()).toContain('版本冲突')
      expect(wrapper.text()).not.toContain('已将「原味蛋炒饭')

      // 冲突后页面已自动刷新到最新 version，使用最新快照再次停售应成功
      const freshItem = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      expect(freshItem.version).toBe(staleVersion + 1)

      await vm.handleToggleSale(freshItem, false)
      await flushPromises()
      const final81 = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      expect(final81.onSale).toBe(false)
      expect(final81.version).toBe(staleVersion + 2)
      expect(wrapper.text()).toContain('设为已停售')

      // 确认 HTTP 客户端仍正常指向测试 Mock
      expect(http.defaults.withCredentials).toBe(true)
      wrapper.unmount()
    })
  })
})
