import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App.vue'
import { adminApi, authApi, createApiBundle, http, resetMockState } from '@/api/client'
import { ApiError, createHttpClient, getCsrfTokenCache, setCsrfToken } from '@/api/http'
import { createContractMockAdapter } from '@/mocks/contractMock'
import { createAppRouter } from '@/router'
import { useKitchenStore } from '@/stores/kitchen'
import { useSessionStore } from '@/stores/session'
import AdminAccountsView from '@/views/admin/AdminAccountsView.vue'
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

  // ==================== D4：账号乐观锁 version 保护、三入口冲突与分页回归 ====================
  describe('D4: AdminAccount optimistic locking across toggle, edit dialog, stall auth and pagination', () => {
    it('paginates across all account pages with version intact and preserves total count', async () => {
      await authApi.login('admin01', '123456')
      const listSpy = vi.spyOn(adminApi, 'listAccounts')
      // 默认种子共 5 个账号，pageSize=2 时需分 3 页拉取完整
      const firstPage = await adminApi.listAccounts({ page: 1, pageSize: 2 })
      expect(firstPage.total).toBe(5)
      expect(firstPage.records).toHaveLength(2)
      expect(firstPage.records.every((acc) => typeof acc.version === 'number' && acc.version === 0)).toBe(true)

      listSpy.mockClear()
      const all = await adminApi.listAllAccounts(2)
      expect(all).toHaveLength(5)
      expect(all.some((a) => a.loginName === 'admin01')).toBe(true)
      expect(all.every((a) => Number.isInteger(a.version) && a.version >= 0)).toBe(true)
      expect(listSpy).toHaveBeenCalledTimes(3)
    })

    it('entry A (toggleEnabled): rejects second concurrent disable on same version with 409, never re-enables account, and never auto-retries', async () => {
      await authApi.login('admin01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/accounts')
      await router.isReady()
      const wrapper = mount(AdminAccountsView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const staff01Before = (await adminApi.listAllAccounts()).find((a) => a.loginName === 'staff01')!
      expect(staff01Before.enabled).toBe(true)
      expect(staff01Before.version).toBe(0)

      // 管理员 A 基于相同版本 v0 先点击禁用 -> 成功，version 变为 1
      const disabledByAdminA = await adminApi.updateAccount(staff01Before.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: [...staff01Before.stallIds],
        version: staff01Before.version,
      })
      expect(disabledByAdminA.enabled).toBe(false)
      expect(disabledByAdminA.version).toBe(1)

      // 管理员 B 在旧页面视图（仍显示 staff01 为已启用 v0）点击「禁用账号」
      const updateSpy = vi.spyOn(adminApi, 'updateAccount')
      const staffRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('staff01'))!
      const toggleBtn = staffRow.findAll('button').find((b) => b.text().includes('禁用账号'))!
      await toggleBtn.trigger('click')
      await flushPromises()

      // 仅发送一次基于用户所见快照（enabled: false, version: 0）的 PUT，无自动重试
      expect(updateSpy).toHaveBeenCalledTimes(1)
      expect(updateSpy).toHaveBeenCalledWith(staff01Before.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['7', '8'],
        version: 0,
      })
      await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
        httpStatus: 409,
        reason: 'VERSION_CONFLICT',
      })

      // 服务端账号保持禁用且 version=1，绝不会被误重新启用
      const staff01Final = (await adminApi.listAllAccounts()).find((a) => a.id === staff01Before.id)!
      expect(staff01Final.enabled).toBe(false)
      expect(staff01Final.version).toBe(1)

      // 页面明确提示 409 冲突，并已刷新出最新禁用状态与 v1
      expect(wrapper.text()).toContain('409 VERSION_CONFLICT')
      expect(wrapper.text()).toContain('v1')
      wrapper.unmount()
    })

    it('entry B (edit dialog): invalidates stale edit session on 409 when another admin modifies role or enabled, blocks resubmission with old form, and reloads latest data', async () => {
      await authApi.login('admin01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/accounts')
      await router.isReady()
      const wrapper = mount(AdminAccountsView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        accounts: Array<{ id: string; loginName: string; role: string; enabled: boolean; version: number }>
        editDialogVisible: boolean
        editingAccount: { id: string; role: string; enabled: boolean; stallIds: string[]; version: number } | null
        editSessionStale: boolean
        editForm: { role: 'STUDENT' | 'STAFF' | 'ADMIN'; enabled: boolean; stallIds: string[] }
        saveAccountEdit: () => Promise<void>
      }

      // 打开 staff_noodle 的编辑弹窗（记录快照 version=0）
      const noodleRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('staff_noodle'))!
      await noodleRow.findAll('button').find((b) => b.text().includes('编辑权限'))!.trigger('click')
      await flushPromises()

      expect(vm.editDialogVisible).toBe(true)
      expect(vm.editingAccount?.version).toBe(0)
      expect(vm.editSessionStale).toBe(false)

      // 另一管理员并发修改 role=ADMIN、enabled=false，version 推进为 1
      await adminApi.updateAccount(vm.editingAccount!.id, {
        role: 'ADMIN',
        enabled: false,
        stallIds: [],
        version: 0,
      })

      const updateSpy = vi.spyOn(adminApi, 'updateAccount')
      vm.editForm.stallIds = ['9', '7']
      const saveBtn = wrapper
        .findAll('.el-dialog button')
        .find((b) => b.text().includes('保存更改'))!
      await saveBtn.trigger('click')
      await flushPromises()

      expect(updateSpy).toHaveBeenCalledTimes(1)
      expect(updateSpy).toHaveBeenCalledWith(vm.editingAccount!.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['9', '7'],
        version: 0,
      })
      await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
        httpStatus: 409,
        reason: 'VERSION_CONFLICT',
      })

      // 旧表单立即失效，未偷换新 version，不会自动或手动二次提交
      expect(vm.editSessionStale).toBe(true)
      expect(vm.editingAccount?.version).toBe(0)
      expect(saveBtn.attributes('disabled')).toBeDefined()
      expect(wrapper.text()).toContain('409 VERSION_CONFLICT')

      await saveBtn.trigger('click')
      await vm.saveAccountEdit()
      await flushPromises()
      expect(updateSpy).toHaveBeenCalledTimes(1)

      // 列表已刷新至另一管理员的最新修改，且服务端未被覆盖
      const latestInList = vm.accounts.find((a) => a.loginName === 'staff_noodle')!
      expect(latestInList.role).toBe('ADMIN')
      expect(latestInList.enabled).toBe(false)
      expect(latestInList.version).toBe(1)

      // 关闭并重新打开编辑弹窗 -> 回显最新服务端数据与新 version
      const closeBtn = wrapper
        .findAll('.el-dialog button')
        .find((b) => b.text().includes('关闭并重新选择'))!
      await closeBtn.trigger('click')
      await flushPromises()
      const refreshedRow = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('staff_noodle'))!
      await refreshedRow.findAll('button').find((b) => b.text().includes('编辑权限'))!.trigger('click')
      await flushPromises()

      expect(vm.editSessionStale).toBe(false)
      expect(vm.editingAccount?.version).toBe(1)
      expect(vm.editForm.role).toBe('ADMIN')
      expect(vm.editForm.enabled).toBe(false)
      wrapper.unmount()
    })

    it('entry C (stall auth): preserves disabled state, role and other stalls on normal snapshot save, and rejects post-GET concurrent update with 409 without overwriting B', async () => {
      await authApi.login('admin01', '123456')

      // 场景 1：账号在打开弹窗前已被禁用且管辖 ['9', '10'] -> 正常基于最新快照 version 更新档口授权，保持禁用与其他档口
      const initialNoodle = (await adminApi.listAllAccounts()).find((a) => a.loginName === 'staff_noodle')!
      await adminApi.updateAccount(initialNoodle.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['9', '10'],
        version: initialNoodle.version,
      })

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/stalls')
      await router.isReady()
      const wrapper = mount(AdminStallsView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        selectedManagerIds: string[]
        managerDialogStale: boolean
        saveManagers: () => Promise<void>
      }

      const openFirstStallManagers = async () => {
        const firstRowBtn = wrapper.findAll('button').find((b) => b.text().includes('关联负责人'))!
        await firstRowBtn.trigger('click')
        await flushPromises()
      }

      await openFirstStallManagers()
      vm.selectedManagerIds = Array.from(new Set([...vm.selectedManagerIds, initialNoodle.id]))
      await vm.saveManagers()
      await flushPromises()

      const afterNormalSave = (await adminApi.listAllAccounts()).find((a) => a.id === initialNoodle.id)!
      expect(afterNormalSave.enabled).toBe(false)
      expect(afterNormalSave.role).toBe('STAFF')
      expect(afterNormalSave.stallIds.sort()).toEqual(['10', '7', '9'])
      expect(afterNormalSave.version).toBe(2)

      // 场景 2：A 完成打开弹窗的最后一次 GET（取得 version=2），随后 B 修改目标账号（改角色/启用态/档口，推进至 version=3），A 再提交旧 PUT
      await openFirstStallManagers()
      await adminApi.updateAccount(initialNoodle.id, {
        role: 'ADMIN',
        enabled: true,
        stallIds: [],
        version: 2,
      })

      const updateSpy = vi.spyOn(adminApi, 'updateAccount')
      vm.selectedManagerIds = vm.selectedManagerIds.filter((id) => id !== initialNoodle.id)
      await vm.saveManagers()
      await flushPromises()

      // A 使用旧快照 version=2 发起 PUT 并收到 409，无自动重试
      expect(updateSpy).toHaveBeenCalledTimes(1)
      expect(updateSpy).toHaveBeenCalledWith(initialNoodle.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['9', '10'],
        version: 2,
      })
      await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
        httpStatus: 409,
        reason: 'VERSION_CONFLICT',
      })
      expect(vm.managerDialogStale).toBe(true)

      // 再次点击保存不会发出第二次 PUT
      await vm.saveManagers()
      await flushPromises()
      expect(updateSpy).toHaveBeenCalledTimes(1)

      // B 的角色、启用态与其他档口授权完全未被覆盖
      const afterConflict = (await adminApi.listAllAccounts()).find((a) => a.id === initialNoodle.id)!
      expect(afterConflict.role).toBe('ADMIN')
      expect(afterConflict.enabled).toBe(true)
      expect(afterConflict.stallIds).toEqual([])
      expect(afterConflict.version).toBe(3)
      wrapper.unmount()
    })

    it('entry C (batch partial success): stops immediately on 409 for account B after A succeeds, leaves C unsubmitted, reports A/B/C explicitly, refreshes list, and does not auto-retry', async () => {
      await authApi.login('admin01', '123456')

      const accA = await adminApi.createAccount({
        loginName: 'staff_batch_a',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['9'],
      })
      const accB = await adminApi.createAccount({
        loginName: 'staff_batch_b',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['9'],
      })
      const accC = await adminApi.createAccount({
        loginName: 'staff_batch_c',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['9'],
      })

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/stalls')
      await router.isReady()
      const wrapper = mount(AdminStallsView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      // A 打开档口 #7 授权弹窗，完成最后一次 GET，冻结 A/B/C 均为 version=0 的快照
      const firstRowBtn = wrapper.findAll('button').find((b) => b.text().includes('关联负责人'))!
      await firstRowBtn.trigger('click')
      await flushPromises()

      // 另一管理员并发修改账号 B（改启用态并扩展其他档口 #10，推进 version=1）
      await adminApi.updateAccount(accB.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['9', '10'],
        version: 0,
      })

      const updateSpy = vi.spyOn(adminApi, 'updateAccount')
      const listSpy = vi.spyOn(adminApi, 'listAccounts')

      const vm = wrapper.vm as unknown as {
        selectedManagerIds: string[]
        managerDialogStale: boolean
        saveManagers: () => Promise<void>
      }
      // 依次勾选 A、B、C 加入档口 #7 并保存
      vm.selectedManagerIds = [...vm.selectedManagerIds, accA.id, accB.id, accC.id]
      await vm.saveManagers()
      await flushPromises()

      // 仅发出了 A（成功）与 B（409 冲突）两次 PUT；C 未提交且无任何自动重试
      expect(updateSpy).toHaveBeenCalledTimes(2)
      expect(updateSpy.mock.calls[0][0]).toBe(accA.id)
      expect(updateSpy.mock.calls[0][1].version).toBe(0)
      expect(updateSpy.mock.calls[1][0]).toBe(accB.id)
      expect(updateSpy.mock.calls[1][1].version).toBe(0)
      await expect(updateSpy.mock.results[1].value).rejects.toMatchObject({
        httpStatus: 409,
        reason: 'VERSION_CONFLICT',
      })

      // 明确报告 A 已成功、B 版本冲突、C 尚未提交，并已刷新账号列表
      const text = wrapper.text()
      expect(text).toContain('已成功：staff_batch_a')
      expect(text).toContain('版本冲突：staff_batch_b')
      expect(text).toContain('尚未提交：staff_batch_c')
      expect(text).toContain('已停止本轮剩余提交')
      expect(listSpy).toHaveBeenCalled()
      expect(vm.managerDialogStale).toBe(true)

      // 再次点击保存不会自动或重复提交 B 或 C
      await vm.saveManagers()
      await flushPromises()
      expect(updateSpy).toHaveBeenCalledTimes(2)

      // 验证最终服务端状态：A 已更新(v1)，B 保留并发修改未被覆盖(v1, disabled, ['9','10'])，C 保持未提交原状(v0, ['9'])
      const finalAccounts = await adminApi.listAllAccounts()
      const finalA = finalAccounts.find((a) => a.id === accA.id)!
      const finalB = finalAccounts.find((a) => a.id === accB.id)!
      const finalC = finalAccounts.find((a) => a.id === accC.id)!
      expect(finalA.stallIds.sort()).toEqual(['7', '9'])
      expect(finalA.version).toBe(1)
      expect(finalB.enabled).toBe(false)
      expect(finalB.stallIds.sort()).toEqual(['10', '9'])
      expect(finalB.version).toBe(1)
      expect(finalC.stallIds).toEqual(['9'])
      expect(finalC.version).toBe(0)

      wrapper.unmount()
    })

    it('[MIN-01] rejects non-array, number, null, object or mixed stallIds with 400 INVALID_INPUT without mutating version, fields, stalls or session_revision, and accepts valid string arrays', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      // 目标账号 staff01：初始 version=0, role=STAFF, enabled=true, stallIds=['7', '8'], session_revision=0
      const targetBefore = (await api.adminApi.listAllAccounts()).find((a) => a.loginName === 'staff01')!
      expect(targetBefore.version).toBe(0)
      expect(targetBefore.role).toBe('STAFF')
      expect(targetBefore.enabled).toBe(true)
      expect(targetBefore.stallIds).toEqual(['7', '8'])
      expect(mock.getSessionRevision(targetBefore.id)).toBe(0)

      // 覆盖 A 非数组、B 数字与混合类型、C null、D 对象；同时携带 enabled=false 以验证绝不会误触发 session_revision 递增或字段修改
      const invalidCases: Array<{ label: string; stallIds: unknown }> = [
        { label: 'non-array string', stallIds: '7' },
        { label: 'non-array number', stallIds: 123 },
        { label: 'non-array null', stallIds: null },
        { label: 'non-array object', stallIds: { id: '7' } },
        { label: 'number element', stallIds: [123] },
        { label: 'mixed string and number', stallIds: ['7', 123] },
        { label: 'null element', stallIds: ['7', null] },
        { label: 'object element', stallIds: ['7', { id: '8' }] },
      ]

      for (const tc of invalidCases) {
        await expect(
          client.put(`/admin/accounts/${targetBefore.id}`, {
            role: 'STAFF',
            enabled: false,
            stallIds: tc.stallIds,
            version: targetBefore.version,
          }),
          `expected 400 INVALID_INPUT for ${tc.label}`,
        ).rejects.toMatchObject({
          httpStatus: 400,
          reason: 'INVALID_INPUT',
        })

        // 断言原子性（F/G/H）：version、role、enabled、stallIds、session_revision 均未发生任何变化
        const snapshot = (await api.adminApi.listAllAccounts()).find((a) => a.id === targetBefore.id)!
        expect(snapshot.version).toBe(0)
        expect(snapshot.role).toBe('STAFF')
        expect(snapshot.enabled).toBe(true)
        expect(snapshot.stallIds).toEqual(['7', '8'])
        expect(mock.getSessionRevision(targetBefore.id)).toBe(0)
      }

      // 同时验证对当前已登录 admin01 发送含非法 stallIds 且 enabled=false 的 PUT 时，不会触发会话失效或推进 session_revision
      const adminBefore = (await api.adminApi.listAllAccounts()).find((a) => a.loginName === 'admin01')!
      const adminRevBefore = mock.getSessionRevision(adminBefore.id)
      await expect(
        client.put(`/admin/accounts/${adminBefore.id}`, {
          role: 'STAFF',
          enabled: false,
          stallIds: [123],
          version: adminBefore.version,
        }),
      ).rejects.toMatchObject({ httpStatus: 400, reason: 'INVALID_INPUT' })
      expect(mock.getSessionRevision(adminBefore.id)).toBe(adminRevBefore)
      expect((await api.authApi.me()).loginName).toBe('admin01')

      // E. 合法字符串数组正常更新，version 递增 0 -> 1，授权关系正确生效
      const updated = await api.adminApi.updateAccount(targetBefore.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8', '9'],
        version: 0,
      })
      expect(updated.version).toBe(1)
      expect(updated.role).toBe('STAFF')
      expect(updated.enabled).toBe(true)
      expect(updated.stallIds).toEqual(['7', '8', '9'])
      expect(mock.getSessionRevision(targetBefore.id)).toBe(0)
    })

    it('[R4-02] validates stallIds presence, element types, duplicates and stall existence on POST /admin/accounts with zero side effects, and allows explicit valid stalls or [] per backend rules', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      const beforeAccounts = await api.adminApi.listAllAccounts()
      const beforeRevisions = new Map(
        beforeAccounts.map((acc) => [acc.id, mock.getSessionRevision(acc.id)]),
      )

      // 覆盖 A 缺少 stallIds、B 非数组、C 含数字/null/对象、D 含不存在档口 ID（含混合合法+非法 ID 以验无部分授权）、以及重复/非 STAFF 非空
      const invalidCreatePayloads: Array<{ label: string; payload: Record<string, unknown> }> = [
        {
          label: 'A: missing stallIds for STAFF',
          payload: { loginName: 'r4_missing_staff', role: 'STAFF', initialPassword: 'password123' },
        },
        {
          label: 'A: missing stallIds for STUDENT (must not default to [])',
          payload: { loginName: 'r4_missing_stu', role: 'STUDENT', initialPassword: 'password123' },
        },
        {
          label: 'B: non-array string stallIds',
          payload: { loginName: 'r4_str', role: 'STAFF', initialPassword: 'password123', stallIds: '7' },
        },
        {
          label: 'B: non-array null stallIds',
          payload: { loginName: 'r4_null_field', role: 'STAFF', initialPassword: 'password123', stallIds: null },
        },
        {
          label: 'B: non-array object stallIds',
          payload: { loginName: 'r4_obj_field', role: 'STAFF', initialPassword: 'password123', stallIds: { id: '7' } },
        },
        {
          label: 'C: stallIds containing number',
          payload: { loginName: 'r4_num_el', role: 'STAFF', initialPassword: 'password123', stallIds: ['7', 8] },
        },
        {
          label: 'C: stallIds containing null',
          payload: { loginName: 'r4_null_el', role: 'STAFF', initialPassword: 'password123', stallIds: ['7', null] },
        },
        {
          label: 'C: stallIds containing object',
          payload: { loginName: 'r4_obj_el', role: 'STAFF', initialPassword: 'password123', stallIds: ['7', { id: '8' }] },
        },
        {
          label: 'D: nonexistent stall string ID',
          payload: { loginName: 'r4_ghost_single', role: 'STAFF', initialPassword: 'password123', stallIds: ['99999'] },
        },
        {
          label: 'D: valid stall mixed with nonexistent stall string ID (no partial grant)',
          payload: { loginName: 'r4_ghost_mixed', role: 'STAFF', initialPassword: 'password123', stallIds: ['7', '99999'] },
        },
        {
          label: 'duplicate stall IDs',
          payload: { loginName: 'r4_dup_stall', role: 'STAFF', initialPassword: 'password123', stallIds: ['7', '7'] },
        },
        {
          label: 'non-empty stallIds for STUDENT',
          payload: { loginName: 'r4_stu_stalls', role: 'STUDENT', initialPassword: 'password123', stallIds: ['7'] },
        },
      ]

      for (const tc of invalidCreatePayloads) {
        await expect(
          client.post('/admin/accounts', tc.payload),
          `expected 400 INVALID_INPUT for ${tc.label}`,
        ).rejects.toMatchObject({
          httpStatus: 400,
          reason: 'INVALID_INPUT',
        })

        // 断言零副作用：不新增账号、不改变现有账号及 version、不修改 session_revision、无部分档口授权
        const afterAccounts = await api.adminApi.listAllAccounts()
        expect(afterAccounts).toEqual(beforeAccounts)
        for (const acc of beforeAccounts) {
          expect(mock.getSessionRevision(acc.id)).toBe(beforeRevisions.get(acc.id))
        }
      }

      // E. 合法档口字符串 ID 正常创建（初始 version=0、session_revision=0）
      const createdStaffWithStalls = await api.adminApi.createAccount({
        loginName: 'r4_valid_staff',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['7', '8'],
      })
      expect(createdStaffWithStalls.role).toBe('STAFF')
      expect(createdStaffWithStalls.stallIds).toEqual(['7', '8'])
      expect(createdStaffWithStalls.enabled).toBe(true)
      expect(createdStaffWithStalls.version).toBe(0)
      expect(mock.getSessionRevision(createdStaffWithStalls.id)).toBe(0)

      // F. 显式传入合法空数组 []（对照 AccountDTO.Create + AccountService.create()：STUDENT/ADMIN 必须为 []，STAFF 亦允许显式 []）
      const createdStudent = await api.adminApi.createAccount({
        loginName: 'r4_valid_student',
        role: 'STUDENT',
        initialPassword: 'password123',
        stallIds: [],
      })
      expect(createdStudent.role).toBe('STUDENT')
      expect(createdStudent.stallIds).toEqual([])
      expect(createdStudent.version).toBe(0)

      const createdAdmin = await api.adminApi.createAccount({
        loginName: 'r4_valid_admin',
        role: 'ADMIN',
        initialPassword: 'password123',
        stallIds: [],
      })
      expect(createdAdmin.role).toBe('ADMIN')
      expect(createdAdmin.stallIds).toEqual([])
      expect(createdAdmin.version).toBe(0)

      const createdUnboundStaff = await api.adminApi.createAccount({
        loginName: 'r4_valid_staff_empty',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: [],
      })
      expect(createdUnboundStaff.role).toBe('STAFF')
      expect(createdUnboundStaff.stallIds).toEqual([])
      expect(createdUnboundStaff.version).toBe(0)
    })

    it('[R4-03] aligns session_revision with backend AccountService.update() on consecutive disable PUTs, expansion, shrinkage, role change and 409 conflict', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      const target = (await api.adminApi.listAllAccounts()).find((a) => a.loginName === 'staff01')!
      expect(target.role).toBe('STAFF')
      expect(target.enabled).toBe(true)
      expect(target.stallIds).toEqual(['7', '8'])
      expect(target.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)

      // 请求 A：v0 -> enabled=false（!input.enabled() 为真 -> version=1, session_revision=1）
      const afterDisable1 = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['7', '8'],
        version: 0,
      })
      expect(afterDisable1.version).toBe(1)
      expect(afterDisable1.enabled).toBe(false)
      expect(afterDisable1.role).toBe('STAFF')
      expect(afterDisable1.stallIds).toEqual(['7', '8'])
      expect(mock.getSessionRevision(target.id)).toBe(1)

      // 请求 B：v1 -> 再次合法提交 enabled=false（严格对齐后端 AccountService.update(): !input.enabled() 仍为真 -> version=2, session_revision=2）
      const afterDisable2 = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: false,
        stallIds: ['7', '8'],
        version: 1,
      })
      expect(afterDisable2.version).toBe(2)
      expect(afterDisable2.enabled).toBe(false)
      expect(afterDisable2.role).toBe('STAFF')
      expect(afterDisable2.stallIds).toEqual(['7', '8'])
      expect(mock.getSessionRevision(target.id)).toBe(2)

      // 恢复启用（不改角色、不缩权）：version 推进 2 -> 3，session_revision 保持 2
      const afterReenable = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8'],
        version: 2,
      })
      expect(afterReenable.version).toBe(3)
      expect(afterReenable.enabled).toBe(true)
      expect(mock.getSessionRevision(target.id)).toBe(2)

      // 纯扩权（['7','8'] -> ['7','8','9']）：version 推进 3 -> 4，session_revision 保持 2
      const afterExpand = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8', '9'],
        version: 3,
      })
      expect(afterExpand.version).toBe(4)
      expect(afterExpand.stallIds).toEqual(['7', '8', '9'])
      expect(mock.getSessionRevision(target.id)).toBe(2)

      // 权限收缩（['7','8','9'] -> ['7','8']）：version 推进 4 -> 5，session_revision 推进 2 -> 3
      const afterShrink = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8'],
        version: 4,
      })
      expect(afterShrink.version).toBe(5)
      expect(afterShrink.stallIds).toEqual(['7', '8'])
      expect(mock.getSessionRevision(target.id)).toBe(3)

      // 角色变更（STAFF -> ADMIN）：version 推进 5 -> 6，session_revision 推进 3 -> 4
      const afterRoleChange = await api.adminApi.updateAccount(target.id, {
        role: 'ADMIN',
        enabled: true,
        stallIds: [],
        version: 5,
      })
      expect(afterRoleChange.version).toBe(6)
      expect(afterRoleChange.role).toBe('ADMIN')
      expect(afterRoleChange.stallIds).toEqual([])
      expect(mock.getSessionRevision(target.id)).toBe(4)

      // 过期版本冲突（提交旧 version=5）：返回 409 VERSION_CONFLICT，version 与 session_revision 均不递增
      await expect(
        api.adminApi.updateAccount(target.id, {
          role: 'ADMIN',
          enabled: false,
          stallIds: [],
          version: 5,
        }),
      ).rejects.toMatchObject({ httpStatus: 409, reason: 'VERSION_CONFLICT' })
      expect(mock.getSessionRevision(target.id)).toBe(4)
      const finalAcc = (await api.adminApi.listAllAccounts()).find((a) => a.id === target.id)!
      expect(finalAcc.version).toBe(6)
      expect(finalAcc.role).toBe('ADMIN')
      expect(finalAcc.enabled).toBe(true)
      expect(finalAcc.stallIds).toEqual([])
    })

    it('[R5 Test A] PUT /admin/accounts rejects valid stall ID mixed with nonexistent stall ID with 400 INVALID_INPUT and zero side effects', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      // 准备初始版本 v0 的 STAFF 账号（初始仅绑定档口 '7'）
      const target = await api.adminApi.createAccount({
        loginName: 'r5_put_ghost_staff',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['7'],
      })
      expect(target.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)

      // 通过 Axios Mock API 提交一个真实档口 ID ('7') + 一个不存在档口 ID ('99999')，并附带 enabled=false 验证零副作用
      await expect(
        api.adminApi.updateAccount(target.id, {
          role: 'STAFF',
          enabled: false,
          stallIds: ['7', '99999'],
          version: 0,
        }),
      ).rejects.toMatchObject({
        httpStatus: 400,
        reason: 'INVALID_INPUT',
      })

      // 断言零副作用：role、enabled、stallIds、version、session_revision 均不变且无部分授权写入
      const after = (await api.adminApi.listAllAccounts()).find((a) => a.id === target.id)!
      expect(after.role).toBe('STAFF')
      expect(after.enabled).toBe(true)
      expect(after.stallIds).toEqual(['7'])
      expect(after.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)
    })

    it('[R5 Test B] PUT /admin/accounts rejects duplicate valid stall IDs with 400 INVALID_INPUT without silent deduplication or side effects', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      const target = await api.adminApi.createAccount({
        loginName: 'r5_put_dup_staff',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['7'],
      })
      expect(target.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)

      // 同一有效档口 ID 重复提交两次：必须返回 400 INVALID_INPUT，严禁静默去重返回 200
      await expect(
        api.adminApi.updateAccount(target.id, {
          role: 'STAFF',
          enabled: false,
          stallIds: ['7', '7'],
          version: 0,
        }),
      ).rejects.toMatchObject({
        httpStatus: 400,
        reason: 'INVALID_INPUT',
      })

      // 再试新档口重复 ['8', '8']，同样拒绝且无副作用
      await expect(
        api.adminApi.updateAccount(target.id, {
          role: 'STAFF',
          enabled: true,
          stallIds: ['8', '8'],
          version: 0,
        }),
      ).rejects.toMatchObject({
        httpStatus: 400,
        reason: 'INVALID_INPUT',
      })

      const after = (await api.adminApi.listAllAccounts()).find((a) => a.id === target.id)!
      expect(after.role).toBe('STAFF')
      expect(after.enabled).toBe(true)
      expect(after.stallIds).toEqual(['7'])
      expect(after.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)
    })

    it('[R5 Test C] PUT /admin/accounts accepts valid distinct stall IDs with 200, increments version, and updates session_revision per backend rules', async () => {
      const mock = createContractMockAdapter({ enforceAuth: true })
      const client = createHttpClient({ adapter: mock.adapter })
      const api = createApiBundle(client, client)

      await api.authApi.login('admin01', '123456')

      const target = await api.adminApi.createAccount({
        loginName: 'r5_put_valid_staff',
        role: 'STAFF',
        initialPassword: 'password123',
        stallIds: ['7'],
      })
      expect(target.version).toBe(0)
      expect(mock.getSessionRevision(target.id)).toBe(0)

      // 1. 合法且不重复的纯扩权（['7'] -> ['7', '8']）：返回 200，version 0 -> 1，session_revision 保持 0
      const expanded = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['7', '8'],
        version: 0,
      })
      expect(expanded.role).toBe('STAFF')
      expect(expanded.enabled).toBe(true)
      expect(expanded.stallIds).toEqual(['7', '8'])
      expect(expanded.version).toBe(1)
      expect(mock.getSessionRevision(target.id)).toBe(0)

      // 2. 合法且不重复的替换/缩权（['7', '8'] -> ['8', '9']，移除原档口 '7'）：返回 200，version 1 -> 2，session_revision 递增 0 -> 1
      const replaced = await api.adminApi.updateAccount(target.id, {
        role: 'STAFF',
        enabled: true,
        stallIds: ['8', '9'],
        version: 1,
      })
      expect(replaced.role).toBe('STAFF')
      expect(replaced.enabled).toBe(true)
      expect(replaced.stallIds).toEqual(['8', '9'])
      expect(replaced.version).toBe(2)
      expect(mock.getSessionRevision(target.id)).toBe(1)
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

    it('invalidates stale edit session on 409 VERSION_CONFLICT in handleUpdate, blocks second PUT, refreshes menu, and initializes reopened edit with latest server values', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        menuItems: Array<{
          id: string
          name: string
          unitPriceFen: number
          quota: number
          onSale: boolean
          version: number
        }>
        editDialog: boolean
        editingItem: {
          id: string
          unitPriceFen: number
          quota: number
          onSale: boolean
          version: number
        } | null
        editSessionStale: boolean
        editForm: { priceYuan: number; quota: number; onSale: boolean }
        handleUpdate: () => Promise<void>
      }

      const findEditButtonForItem81 = () => {
        const row = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('原味蛋炒饭'))
        expect(row).toBeDefined()
        const btn = row!.findAll('button').find((b) => b.text().includes('调价/调额'))
        expect(btn).toBeDefined()
        return btn!
      }
      const findDialogButton = (label: string) => {
        const btn = wrapper.findAll('.el-dialog button').find((b) => b.text().includes(label))
        expect(btn).toBeDefined()
        return btn!
      }

      // 1-2. 打开菜单项 81 编辑窗口，记录原售价、配额、启售状态与 version
      const original = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      await findEditButtonForItem81().trigger('click')
      await flushPromises()

      expect(vm.editDialog).toBe(true)
      expect(vm.editSessionStale).toBe(false)
      expect(vm.editingItem?.id).toBe('81')
      expect(vm.editingItem?.version).toBe(original.version)
      expect(vm.editForm.priceYuan).toBe(Number((original.unitPriceFen / 100).toFixed(2)))
      expect(vm.editForm.quota).toBe(original.quota)
      expect(vm.editForm.onSale).toBe(original.onSale)

      // 3-4. 模拟另一管理员并发修改该菜单项并成功更新，version 增加
      const concurrentUpdated = await adminApi.updateMenuItem('7', '81', {
        unitPriceFen: 1550,
        quota: 80,
        onSale: false,
        version: original.version,
      })
      expect(concurrentUpdated.version).toBe(original.version + 1)
      expect(concurrentUpdated.unitPriceFen).toBe(1550)
      expect(concurrentUpdated.quota).toBe(80)
      expect(concurrentUpdated.onSale).toBe(false)

      // 仅监听当前用户提交后的请求次数
      const updateSpy = vi.spyOn(adminApi, 'updateMenuItem')
      const listMenuSpy = vi.spyOn(adminApi, 'listMenuItems')

      // 5-6. 当前用户在旧编辑表单中改动售价并提交，Mock 返回 409 VERSION_CONFLICT
      vm.editForm.priceYuan = 13.5
      await findDialogButton('保存更改').trigger('click')
      await flushPromises()

      expect(updateSpy).toHaveBeenCalledTimes(1)
      expect(updateSpy).toHaveBeenLastCalledWith('7', '81', {
        unitPriceFen: 1350,
        quota: original.quota,
        onSale: original.onSale,
        version: original.version,
      })
      await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
        httpStatus: 409,
        reason: 'VERSION_CONFLICT',
      })

      // 7. 前端已刷新最新菜单列表
      expect(listMenuSpy).toHaveBeenCalled()
      const refreshedRow = vm.menuItems.find((m) => m.id === '81')!
      expect(refreshedRow.unitPriceFen).toBe(1550)
      expect(refreshedRow.quota).toBe(80)
      expect(refreshedRow.onSale).toBe(false)
      expect(refreshedRow.version).toBe(original.version + 1)

      // 8. 旧编辑会话立即失效，且旧快照 version 未被偷偷替换
      expect(vm.editSessionStale).toBe(true)
      expect(vm.editingItem?.version).toBe(original.version)
      expect(findDialogButton('保存更改').attributes('disabled')).toBeDefined()
      expect(wrapper.text()).toContain('409 VERSION_CONFLICT')
      expect(wrapper.text()).toContain('已被其他管理员修改')
      expect(wrapper.text()).toContain('重新打开编辑')
      expect(wrapper.text()).not.toContain('已更新「')

      // 9. 再次点击保存或直接触发 handleUpdate，确认不会发出第二次 PUT
      await findDialogButton('保存更改').trigger('click')
      await vm.handleUpdate()
      await flushPromises()
      expect(updateSpy).toHaveBeenCalledTimes(1)

      // 10. 关闭旧窗口并从最新列表重新打开编辑，确认表单回显最新服务端值与新 version
      await findDialogButton('关闭并重新选择').trigger('click')
      await flushPromises()
      expect(vm.editDialog).toBe(false)

      await findEditButtonForItem81().trigger('click')
      await flushPromises()
      expect(vm.editDialog).toBe(true)
      expect(vm.editSessionStale).toBe(false)
      expect(vm.editingItem?.version).toBe(original.version + 1)
      expect(vm.editForm.priceYuan).toBe(15.5)
      expect(vm.editForm.quota).toBe(80)
      expect(vm.editForm.onSale).toBe(false)
      expect(wrapper.find('.el-dialog').text()).toContain(`打开时版本 v${original.version + 1}`)
      expect(findDialogButton('保存更改').attributes('disabled')).toBeUndefined()

      // 11. 重新打开后仅修改配额一个字段，售价与启售状态必须保留服务端最新值
      vm.editForm.quota = 90
      await findDialogButton('保存更改').trigger('click')
      await flushPromises()

      expect(updateSpy).toHaveBeenCalledTimes(2)
      expect(updateSpy).toHaveBeenLastCalledWith('7', '81', {
        unitPriceFen: 1550,
        quota: 90,
        onSale: false,
        version: original.version + 1,
      })

      const finalItem = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      expect(finalItem.unitPriceFen).toBe(1550)
      expect(finalItem.quota).toBe(90)
      expect(finalItem.onSale).toBe(false)
      expect(finalItem.version).toBe(original.version + 2)

      wrapper.unmount()
    })

    it('reports refresh failure and keeps stale edit session unsubmittable when reload fails after 409', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        editingItem: { id: string; version: number } | null
        editSessionStale: boolean
        editForm: { priceYuan: number; quota: number; onSale: boolean }
        handleUpdate: () => Promise<void>
      }

      const original = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      const row = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('原味蛋炒饭'))!
      await row.findAll('button').find((b) => b.text().includes('调价/调额'))!.trigger('click')
      await flushPromises()

      // 另一管理员先修改成功
      await adminApi.updateMenuItem('7', '81', {
        unitPriceFen: 1600,
        quota: 75,
        onSale: false,
        version: original.version,
      })

      const updateSpy = vi.spyOn(adminApi, 'updateMenuItem')
      vi.spyOn(adminApi, 'listMenuItems').mockRejectedValueOnce(new Error('模拟网络断开'))

      // 提交旧表单 -> 409 后自动刷新失败
      vm.editForm.priceYuan = 14
      const saveBtn = wrapper.findAll('.el-dialog button').find((b) => b.text().includes('保存更改'))!
      await saveBtn.trigger('click')
      await flushPromises()

      expect(updateSpy).toHaveBeenCalledTimes(1)
      expect(vm.editSessionStale).toBe(true)
      expect(vm.editingItem?.version).toBe(original.version)
      expect(saveBtn.attributes('disabled')).toBeDefined()
      expect(wrapper.text()).toContain('刷新最新菜单失败')
      expect(wrapper.text()).toContain('模拟网络断开')

      // 刷新失败后旧编辑会话仍不可再次提交 PUT
      await saveBtn.trigger('click')
      await vm.handleUpdate()
      await flushPromises()
      expect(updateSpy).toHaveBeenCalledTimes(1)

      // 服务端保持另一管理员的最新值，未被覆盖
      const serverItem = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      expect(serverItem.unitPriceFen).toBe(1600)
      expect(serverItem.quota).toBe(75)
      expect(serverItem.onSale).toBe(false)
      expect(serverItem.version).toBe(original.version + 1)

      wrapper.unmount()
    })

    it('[MIN-02] invalidates stale edit session on 409 STATE_CHANGED in handleUpdate, blocks second PUT, refreshes menu, and initializes reopened edit with latest server values', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        menuItems: Array<{
          id: string
          unitPriceFen: number
          quota: number
          onSale: boolean
          version: number
        }>
        editDialog: boolean
        editingItem: {
          id: string
          unitPriceFen: number
          quota: number
          onSale: boolean
          version: number
        } | null
        editSessionStale: boolean
        editForm: { priceYuan: number; quota: number; onSale: boolean }
        handleUpdate: () => Promise<void>
      }

      const findEditButtonForItem81 = () => {
        const row = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('原味蛋炒饭'))
        expect(row).toBeDefined()
        const btn = row!.findAll('button').find((b) => b.text().includes('调价/调额'))
        expect(btn).toBeDefined()
        return btn!
      }
      const findDialogButton = (label: string) => {
        const btn = wrapper.findAll('.el-dialog button').find((b) => b.text().includes(label))
        expect(btn).toBeDefined()
        return btn!
      }

      // 1. 打开菜单项 81 编辑窗口，记录原始状态（12.00 元、配额 60、启售中、v1）
      const original = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      await findEditButtonForItem81().trigger('click')
      await flushPromises()
      expect(vm.editDialog).toBe(true)
      expect(vm.editSessionStale).toBe(false)
      expect(vm.editingItem?.version).toBe(original.version)

      // 2. 模拟服务端该菜单项状态已发生变更（如占用/售价/配额/启售态变化至最新状态 v2）
      await adminApi.updateMenuItem('7', '81', {
        unitPriceFen: 1450,
        quota: 50,
        onSale: false,
        version: original.version,
      })

      // 通过真实 HTTP 响应封包模拟首次 PUT 返回标准 409 STATE_CHANGED，后续 GET 刷新与重开后 PUT 均走真实契约 Mock
      const baseAdapter = http.defaults.adapter as AxiosAdapter
      let interceptedFirstPut = false
      http.defaults.adapter = async (config) => {
        if (
          !interceptedFirstPut &&
          (config.method || '').toUpperCase() === 'PUT' &&
          (config.url || '').includes('/staff/stalls/7/menu-items/81')
        ) {
          interceptedFirstPut = true
          return makeAdapterResponse(config, 409, {
            code: 0,
            msg: '配额不得低于当前已占用份数',
            data: { reason: 'STATE_CHANGED', currentState: 'occupied=45' },
          })
        }
        return baseAdapter(config)
      }

      const updateSpy = vi.spyOn(adminApi, 'updateMenuItem')
      const listMenuSpy = vi.spyOn(adminApi, 'listMenuItems')

      try {
        // 3. 修改一个字段并通过真实点击「保存更改」触发 handleUpdate()
        vm.editForm.quota = 30
        await findDialogButton('保存更改').trigger('click')
        await flushPromises()

        // 4. 首次 PUT 确实发出并通过真实 HTTP 拦截器解包为 409 STATE_CHANGED
        expect(interceptedFirstPut).toBe(true)
        expect(updateSpy).toHaveBeenCalledTimes(1)
        expect(updateSpy).toHaveBeenLastCalledWith('7', '81', {
          unitPriceFen: original.unitPriceFen,
          quota: 30,
          onSale: original.onSale,
          version: original.version,
        })
        await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
          httpStatus: 409,
          reason: 'STATE_CHANGED',
          currentState: 'occupied=45',
        })

        // 5. 检查错误处理：旧编辑会话失效、保存按钮禁用、提示状态冲突、不展示成功文案
        expect(vm.editSessionStale).toBe(true)
        expect(vm.editingItem?.version).toBe(original.version)
        expect(findDialogButton('保存更改').attributes('disabled')).toBeDefined()
        expect(wrapper.text()).toContain('409 STATE_CHANGED')
        expect(wrapper.text()).toContain('配额不得低于当前已占用份数')
        expect(wrapper.text()).toContain('当前编辑会话已失效')
        expect(wrapper.text()).toContain('重新打开编辑')
        expect(wrapper.text()).not.toContain('已更新「')

        // 6. 检查菜单刷新行为：已刷新至最新服务端列表
        expect(listMenuSpy).toHaveBeenCalled()
        const refreshedRow = vm.menuItems.find((m) => m.id === '81')!
        expect(refreshedRow.unitPriceFen).toBe(1450)
        expect(refreshedRow.quota).toBe(50)
        expect(refreshedRow.onSale).toBe(false)
        expect(refreshedRow.version).toBe(original.version + 1)

        // 7. 再次点击保存，且直接调用 handleUpdate()，均不得产生第二次 PUT
        await findDialogButton('保存更改').trigger('click')
        await vm.handleUpdate()
        await flushPromises()
        expect(updateSpy).toHaveBeenCalledTimes(1)

        // 8. 关闭旧窗口并从刷新后的列表重新打开编辑，确认售价/配额/启售状态/version 均为服务端最新值
        await findDialogButton('关闭并重新选择').trigger('click')
        await flushPromises()
        expect(vm.editDialog).toBe(false)

        await findEditButtonForItem81().trigger('click')
        await flushPromises()
        expect(vm.editDialog).toBe(true)
        expect(vm.editSessionStale).toBe(false)
        expect(vm.editForm.priceYuan).toBe(14.5)
        expect(vm.editForm.quota).toBe(50)
        expect(vm.editForm.onSale).toBe(false)
        expect(vm.editingItem?.version).toBe(original.version + 1)
        expect(findDialogButton('保存更改').attributes('disabled')).toBeUndefined()

        // 9. 重新打开后仅修改售价一个字段，配额与启售状态保留最新服务端值
        vm.editForm.priceYuan = 15
        await findDialogButton('保存更改').trigger('click')
        await flushPromises()

        expect(updateSpy).toHaveBeenCalledTimes(2)
        expect(updateSpy).toHaveBeenLastCalledWith('7', '81', {
          unitPriceFen: 1500,
          quota: 50,
          onSale: false,
          version: original.version + 1,
        })

        const finalItem = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
        expect(finalItem.unitPriceFen).toBe(1500)
        expect(finalItem.quota).toBe(50)
        expect(finalItem.onSale).toBe(false)
        expect(finalItem.version).toBe(original.version + 2)
      } finally {
        http.defaults.adapter = baseAdapter
        wrapper.unmount()
      }
    })

    it('[MIN-02] keeps stale edit session unsubmittable and reports refresh failure when reload fails after 409 STATE_CHANGED', async () => {
      await authApi.login('staff01', '123456')

      const pinia = createPinia()
      const router = createAppRouter({ history: createMemoryHistory(), pinia })
      await router.push('/admin/daily-menu')
      await router.isReady()
      const wrapper = mount(AdminDailyMenuView, { global: { plugins: [pinia, router] } })
      await flushPromises()

      const vm = wrapper.vm as unknown as {
        editingItem: { id: string; version: number } | null
        editSessionStale: boolean
        editForm: { priceYuan: number; quota: number; onSale: boolean }
        handleUpdate: () => Promise<void>
      }

      const original = (await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)).find((m) => m.id === '81')!
      const row = wrapper.findAll('tbody tr').find((tr) => tr.text().includes('原味蛋炒饭'))!
      await row.findAll('button').find((b) => b.text().includes('调价/调额'))!.trigger('click')
      await flushPromises()

      const baseAdapter = http.defaults.adapter as AxiosAdapter
      let interceptedFirstPut = false
      http.defaults.adapter = async (config) => {
        if (
          !interceptedFirstPut &&
          (config.method || '').toUpperCase() === 'PUT' &&
          (config.url || '').includes('/staff/stalls/7/menu-items/81')
        ) {
          interceptedFirstPut = true
          return makeAdapterResponse(config, 409, {
            code: 0,
            msg: '配额不得低于当前已占用份数',
            data: { reason: 'STATE_CHANGED', currentState: 'occupied=45' },
          })
        }
        return baseAdapter(config)
      }

      const updateSpy = vi.spyOn(adminApi, 'updateMenuItem')
      vi.spyOn(adminApi, 'listMenuItems').mockRejectedValueOnce(new Error('模拟刷新超时'))

      try {
        vm.editForm.quota = 30
        const saveBtn = wrapper.findAll('.el-dialog button').find((b) => b.text().includes('保存更改'))!
        await saveBtn.trigger('click')
        await flushPromises()

        expect(interceptedFirstPut).toBe(true)
        expect(updateSpy).toHaveBeenCalledTimes(1)
        await expect(updateSpy.mock.results[0].value).rejects.toMatchObject({
          httpStatus: 409,
          reason: 'STATE_CHANGED',
        })
        expect(vm.editSessionStale).toBe(true)
        expect(vm.editingItem?.version).toBe(original.version)
        expect(saveBtn.attributes('disabled')).toBeDefined()
        expect(wrapper.text()).toContain('409 STATE_CHANGED')
        expect(wrapper.text()).toContain('刷新最新菜单失败')
        expect(wrapper.text()).toContain('模拟刷新超时')

        // 刷新失败后仍不能通过再次点击保存或直接调用 handleUpdate() 发出第二次 PUT
        await saveBtn.trigger('click')
        await vm.handleUpdate()
        await flushPromises()
        expect(updateSpy).toHaveBeenCalledTimes(1)
      } finally {
        http.defaults.adapter = baseAdapter
        wrapper.unmount()
      }
    })
  })
})
