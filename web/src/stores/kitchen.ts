import { defineStore } from 'pinia'
import { ref } from 'vue'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

export interface KitchenStallOption {
  id: string
  name: string
  pickupLocation: string
}

export const useKitchenStore = defineStore('kitchen-kds', () => {
  const stallId = ref('7')
  const serviceDate = ref(DEFAULT_SERVICE_DATE)
  const soundEnabled = ref(true)
  const viewMode = ref<'kanban' | 'schedule'>('kanban')
  const showPickupModal = ref(false)
  const pickupModalOrderNoHint = ref('')

  // 看板实时统计由 KitchenBoardView 同步回顶栏，避免重复请求
  const counts = ref({ pending: 0, preparing: 0, ready: 0 })
  const serverTime = ref('')
  const networkError = ref('')

  const authorizedStalls = ref<KitchenStallOption[]>([
    { id: '7', name: '川湘小炒档', pickupLocation: '一食堂二楼 7 号窗' },
    { id: '8', name: '广式烧腊档', pickupLocation: '一食堂二楼 8 号窗' },
    { id: '9', name: '兰州拉面档', pickupLocation: '二食堂一楼 3 号窗' },
  ])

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
    authorizedStalls,
    openPickupModal,
  }
})
