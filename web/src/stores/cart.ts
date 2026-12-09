import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MenuItem, Stall } from '@/types/api'

export interface CartEntry {
  menuItem: MenuItem
  quantity: number
}

/**
 * 学生端单档口购物车（严守 dev_plan.md：一单一档口，跨档口分别提交）。
 * 所有金额计算均采用整型“分”。
 */
export const useCartStore = defineStore('student-cart', () => {
  const currentStall = ref<Stall | null>(null)
  const items = ref<CartEntry[]>([])

  const totalCount = computed(() => items.value.reduce((sum, entry) => sum + entry.quantity, 0))
  const totalFen = computed(() =>
    items.value.reduce((sum, entry) => sum + entry.menuItem.unitPriceFen * entry.quantity, 0),
  )

  function getQuantity(menuItemId: string): number {
    return items.value.find((e) => e.menuItem.id === menuItemId)?.quantity ?? 0
  }

  function addItem(menuItem: MenuItem, stall: Stall, delta = 1): 'added' | 'switched_stall' | 'limit' {
    if (!menuItem.onSale || menuItem.availableQty <= 0) return 'limit'

    let switched = false
    if (currentStall.value && currentStall.value.id !== stall.id && items.value.length > 0) {
      items.value = []
      switched = true
    }
    currentStall.value = stall

    const existing = items.value.find((e) => e.menuItem.id === menuItem.id)
    if (existing) {
      const nextQty = Math.min(menuItem.availableQty, existing.quantity + delta)
      if (nextQty <= existing.quantity && delta > 0) return 'limit'
      existing.quantity = nextQty
      existing.menuItem = menuItem
    } else {
      items.value.push({
        menuItem,
        quantity: Math.min(menuItem.availableQty, Math.max(1, delta)),
      })
    }
    return switched ? 'switched_stall' : 'added'
  }

  function updateQuantity(menuItemId: string, nextQty: number): void {
    const idx = items.value.findIndex((e) => e.menuItem.id === menuItemId)
    if (idx === -1) return
    if (nextQty <= 0) {
      items.value.splice(idx, 1)
      return
    }
    const maxQty = items.value[idx].menuItem.availableQty
    items.value[idx].quantity = Math.min(maxQty, nextQty)
  }

  function removeItem(menuItemId: string): void {
    items.value = items.value.filter((e) => e.menuItem.id !== menuItemId)
  }

  function clear(): void {
    items.value = []
  }

  return {
    currentStall,
    items,
    totalCount,
    totalFen,
    getQuantity,
    addItem,
    updateQuantity,
    removeItem,
    clear,
  }
})
