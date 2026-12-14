import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { authApi } from '@/api/client'
import { ApiError } from '@/api/http'
import type { Account, Role } from '@/types/api'

export type PortalHint = 'student' | 'kitchen' | 'admin'

export const useSessionStore = defineStore('session', () => {
  const account = ref<Account | null>(null)
  const initialized = ref(false)
  const loading = ref(false)
  const sessionNotice = ref('')
  const logoutError = ref('')
  const lastForbiddenMessage = ref('')
  /** 每次登录身份变更或退出时递增，供订单/未决命令视图即时隔离上一账号数据 */
  const accountRevision = ref(0)

  let inflightMe: Promise<Account | null> | null = null

  function applyAccount(next: Account | null) {
    const prevId = account.value?.id ?? null
    const nextId = next?.id ?? null
    account.value = next
    if (prevId !== nextId) {
      accountRevision.value += 1
    }
  }

  const isAuthenticated = computed(() => Boolean(account.value))
  const role = computed<Role | null>(() => account.value?.role ?? null)
  const isStudent = computed(() => account.value?.role === 'STUDENT')
  const isStaff = computed(() => account.value?.role === 'STAFF')
  const isAdmin = computed(() => account.value?.role === 'ADMIN')
  const authorizedStallIds = computed(() => account.value?.stallIds ?? [])

  async function fetchMe(): Promise<Account | null> {
    if (inflightMe) return inflightMe
    loading.value = true
    inflightMe = authApi
      .me({ silent: true })
      .then((res) => {
        applyAccount(res)
        return res
      })
      .catch((err) => {
        // 仅在服务端明确返回 401（会话失效/未登录）时清理本地登录状态
        if (err instanceof ApiError && err.httpStatus === 401) {
          applyAccount(null)
        }
        return account.value
      })
      .finally(() => {
        initialized.value = true
        loading.value = false
        inflightMe = null
      })
    return inflightMe
  }

  async function ensureInitialized(force = false): Promise<Account | null> {
    if (!force && initialized.value) {
      return account.value
    }
    return fetchMe()
  }

  async function login(loginName: string, password: string): Promise<Account> {
    loading.value = true
    try {
      // 原样透传账号与密码，不擅自 trim 或改写用户输入
      const res = await authApi.login(loginName, password)
      applyAccount(res)
      initialized.value = true
      sessionNotice.value = ''
      logoutError.value = ''
      lastForbiddenMessage.value = ''
      return res
    } finally {
      loading.value = false
    }
  }

  /**
   * 退出登录：
   * - 仅在服务端确认注销成功，或随后通过 GET /auth/me 返回 401 证实会话已失效时清理本地状态并返回 true
   * - 若退出持续失败（包括 403/500/网络异常）且服务端会话仍有效，保留当前登录状态并记录 logoutError，返回 false
   */
  async function logout(): Promise<boolean> {
    loading.value = true
    logoutError.value = ''
    try {
      await authApi.logout()
      applyAccount(null)
      initialized.value = true
      sessionNotice.value = ''
      lastForbiddenMessage.value = ''
      return true
    } catch (logoutErr) {
      // 退出失败时通过 /auth/me 核实服务端 Session 真实状态，绝不将 403 误判为已退出
      try {
        const liveAccount = await authApi.me({ silent: true })
        applyAccount(liveAccount)
        initialized.value = true
      } catch (meErr) {
        if (meErr instanceof ApiError && meErr.httpStatus === 401) {
          applyAccount(null)
          initialized.value = true
          sessionNotice.value = '当前登录状态已失效，请重新登录'
          lastForbiddenMessage.value = ''
          return true
        }
      }

      const detail =
        logoutErr instanceof ApiError
          ? logoutErr.message || `请求失败（HTTP ${logoutErr.httpStatus}）`
          : logoutErr instanceof Error
            ? logoutErr.message
            : '网络异常'
      logoutError.value = `退出登录失败：${detail}，当前仍保持登录状态，请稍后重试`
      return false
    } finally {
      loading.value = false
    }
  }

  function handleSessionExpired(message?: string): void {
    applyAccount(null)
    initialized.value = true
    logoutError.value = ''
    sessionNotice.value = message || '当前登录状态已失效，请重新登录'
  }

  function recordForbidden(message?: string): void {
    lastForbiddenMessage.value = message || '当前账号无权执行该操作或访问目标资源'
  }

  function clearNotice(): void {
    sessionNotice.value = ''
  }

  function clearLogoutError(): void {
    logoutError.value = ''
  }

  function hasStallAccess(stallId: string): boolean {
    if (!account.value) return false
    if (account.value.role === 'ADMIN') return true
    if (account.value.role === 'STAFF') {
      return account.value.stallIds.includes(stallId)
    }
    return false
  }

  function getDefaultHomeForRole(targetRole?: Role | null, portalHint?: PortalHint): string {
    if (targetRole === 'STUDENT') return '/student'
    if (targetRole === 'STAFF') {
      if (portalHint === 'admin') return '/admin/dishes'
      return '/kitchen'
    }
    if (targetRole === 'ADMIN') {
      if (portalHint === 'kitchen') return '/kitchen'
      return '/admin'
    }
    if (portalHint === 'kitchen') return '/kitchen/login'
    if (portalHint === 'admin') return '/admin/login'
    return '/student'
  }

  return {
    account,
    accountRevision,
    initialized,
    loading,
    sessionNotice,
    logoutError,
    lastForbiddenMessage,
    isAuthenticated,
    role,
    isStudent,
    isStaff,
    isAdmin,
    authorizedStallIds,
    fetchMe,
    ensureInitialized,
    login,
    logout,
    handleSessionExpired,
    recordForbidden,
    clearNotice,
    clearLogoutError,
    hasStallAccess,
    getDefaultHomeForRole,
  }
})
