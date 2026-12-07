import { defineStore } from 'pinia'
import { ref } from 'vue'
import { authApi } from '@/api/client'
import { setUnauthorizedHandler } from '@/api/http'
import type { Account } from '@/types/api'

export const useSessionStore = defineStore('session', () => {
  const account = ref<Account | null>(null)
  const loading = ref(false)

  // 401 时统一清理前端会话，避免展示过期的角色或档口视图
  setUnauthorizedHandler(() => {
    account.value = null
  })

  async function fetchMe(): Promise<Account | null> {
    loading.value = true
    try {
      account.value = await authApi.me()
      return account.value
    } catch {
      account.value = null
      return null
    } finally {
      loading.value = false
    }
  }

  async function login(loginName: string, password: string): Promise<Account> {
    loading.value = true
    try {
      const res = await authApi.login(loginName, password)
      account.value = res
      return res
    } finally {
      loading.value = false
    }
  }

  async function logout(): Promise<void> {
    await authApi.logout()
    account.value = null
  }

  return {
    account,
    loading,
    fetchMe,
    login,
    logout,
  }
})
