import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '@/App.vue'
import { resetMockState } from '@/api/client'
import { routes } from '@/router'

async function mountAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes,
  })
  await router.push(path)
  await router.isReady()

  const wrapper = mount(App, {
    global: {
      plugins: [createPinia(), router],
    },
  })
  await flushPromises()
  return wrapper
}

describe('three-portal layouts and routing', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('renders /student mobile home, dish detail, cart, checkout and orders without delivery terminology', async () => {
    const home = await mountAt('/student')
    expect(home.text()).toContain('校园食堂预订取餐')
    expect(home.text()).toContain('原味蛋炒饭')
    expect(home.text()).toContain('12.00')
    expect(home.text()).not.toContain('配送费')
    expect(home.text()).not.toContain('骑手')
    home.unmount()

    const detail = await mountAt('/student/dish/81')
    expect(detail.text()).toContain('原味蛋炒饭')
    expect(detail.text()).toContain('加入购物车')
    detail.unmount()

    const checkout = await mountAt('/student/checkout')
    expect(checkout.text()).toContain('选择取餐时间段')
    expect(checkout.text()).toContain('食堂窗口自提')
    expect(checkout.text()).not.toContain('配送地址')
    checkout.unmount()

    const orders = await mountAt('/student/orders')
    expect(orders.text()).toContain('482 916')
    expect(orders.text()).toContain('川湘小炒档')
    orders.unmount()
  })

  it('renders /kitchen native dark three-column KDS board with action buttons', async () => {
    const wrapper = await mountAt('/kitchen')
    expect(wrapper.text()).toContain('后厨备餐调度大屏')
    expect(wrapper.text()).toContain('待备餐')
    expect(wrapper.text()).toContain('备餐中')
    expect(wrapper.text()).toContain('待取餐')
    expect(wrapper.text()).toContain('开始备餐')
    expect(wrapper.text()).toContain('完成备餐')
    expect(wrapper.text()).toContain('确认取餐')
    wrapper.unmount()
  })

  it('renders /admin desktop SaaS overview and all core management pages', async () => {
    const overview = await mountAt('/admin')
    expect(overview.text()).toContain('食堂调度管理端')
    expect(overview.text()).toContain('预约订单总数')
    expect(overview.text()).toContain('净收总额')
    overview.unmount()

    const pages: Array<[string, string]> = [
      ['/admin/canteens', '第一食堂'],
      ['/admin/stalls', '川湘小炒档'],
      ['/admin/dishes', '原味蛋炒饭'],
      ['/admin/daily-menu', '当日配额'],
      ['/admin/orders', 'CO202612070001'],
      ['/admin/prep', '取餐时段容量'],
      ['/admin/inventory', '当日供给总份数'],
    ]

    for (const [path, marker] of pages) {
      const w = await mountAt(path)
      expect(w.text()).toContain(marker)
      w.unmount()
    }
  })
})
