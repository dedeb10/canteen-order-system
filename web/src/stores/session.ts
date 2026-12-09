import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { authApi } from '@/api/client'
import type { Account, Role } from '@/types/api'

export type PortalHint = 'student' | 'kitchen' | 'admin'

export const useSessionStore = defineStore('session', () => {
  const account = ref<Account | null>(null)
  const initialized = ref(false)
  const loading = ref(false)
  const sessionNotice = ref('')
  const lastForbiddenMessage = ref('')

  let inflightMe: Promise<Account | null> | null = null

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
        account.value = res
        return res
      })
      .catch(() => {
        account.value = null
        return null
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
      const res = await authApi.login(loginName.trim(), password)
      account.value = res
      initialized.value = true
      sessionNotice.value = ''
      lastForbiddenMessage.value = ''
      return res
    } finally {
      loading.value = false
    }
  }

  async function logout(): Promise<void> {
    loading.value = true
    try {
      await authApi.logout()
    } catch {
      // 即使后端会话已过期也清空本地前端状态
    } finally {
      account.value = null
      initialized.value = true
      loading.value = false
      lastForbiddenMessage.value = ''
    }
  }

  function handleSessionExpired(message?: string): void {
    account.value = null
    initialized.value = true
    sessionNotice.value = message || '当前登录状态已失效，请重新登录'
  }

  function recordForbidden(message?: string): void {
    lastForbiddenMessage.value = message || '当前账号无权执行该操作或访问目标资源'
  }

  function clearNotice(): void {
    sessionNotice.value = ''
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
    initialized,
    loading,
    sessionNotice,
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
    hasStallAccess,
    getDefaultHomeForRole,
  }
})
