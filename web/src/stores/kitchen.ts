import { defineStore } from 'pinia'
import { ref } from 'vue'
import { isM1MockEnabled } from '@/api/client'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import type { Account } from '@/types/api'
import { getDefaultServiceDate } from '@/utils/format'

export interface KitchenStallOption {
  id: string
  name: string
  pickupLocation: string
  enabled: boolean
}

export const useKitchenStore = defineStore('kitchen-kds', () => {
  const stallId = ref('')
  const serviceDate = ref(getDefaultServiceDate(isM1MockEnabled))
  const soundEnabled = ref(true)
  const viewMode = ref<'kanban' | 'schedule'>('kanban')
  const showPickupModal = ref(false)
  const pickupModalOrderNoHint = ref('')

  // 看板统计由 KitchenBoardView 同步回顶栏
  const counts = ref({ pending: 0, preparing: 0, ready: 0 })
  const serverTime = ref('')
  const networkError = ref('')
  const loadingStalls = ref(false)
  const authorizedStalls = ref<KitchenStallOption[]>([])

  async function syncAuthorizedStalls(account: Account | null): Promise<KitchenStallOption[]> {
    loadingStalls.value = true
    try {
      const { stalls } = await loadAuthorizedStalls(account)
      authorizedStalls.value = stalls.map((s) => ({
        id: s.id,
        name: s.name,
        pickupLocation: s.pickupLocation,
        enabled: s.enabled,
      }))
      if (authorizedStalls.value.length === 0) {
        stallId.value = ''
      } else if (!authorizedStalls.value.some((s) => s.id === stallId.value)) {
        stallId.value = authorizedStalls.value[0].id
      }
      return authorizedStalls.value
    } finally {
      loadingStalls.value = false
    }
  }

  function resetStalls() {
    authorizedStalls.value = []
    stallId.value = ''
    counts.value = { pending: 0, preparing: 0, ready: 0 }
    serverTime.value = ''
    networkError.value = ''
  }

  function openPickupModal(orderNoHint = '') {
    pickupModalOrderNoHint.value = orderNoHint
    showPickupModal.value = true
  }

  return {
    stallId,
    serviceDate,
    soundEnabled,
    viewMode,
    showPickupModal,
    pickupModalOrderNoHint,
    counts,
    serverTime,
    networkError,
    loadingStalls,
    authorizedStalls,
    syncAuthorizedStalls,
    resetStalls,
    openPickupModal,
  }
})
