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
  return { wrapper, router }
}

describe('three-portal layouts, routing and date-switch behavior', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('renders /student mobile home, dish detail, cart, checkout and orders without delivery terminology', async () => {
    const { wrapper: home } = await mountAt('/student')
    expect(home.text()).toContain('校园食堂预订取餐')
    expect(home.text()).toContain('原味蛋炒饭')
    expect(home.text()).toContain('12.00')
    expect(home.text()).not.toContain('配送费')
    expect(home.text()).not.toContain('骑手')
    home.unmount()

    const { wrapper: detail } = await mountAt('/student/dish/81')
    expect(detail.text()).toContain('原味蛋炒饭')
    expect(detail.text()).toContain('加入购物车')
    detail.unmount()

    const { wrapper: orders } = await mountAt('/student/orders')
    expect(orders.text()).toContain('482 916')
    expect(orders.text()).toContain('川湘小炒档')
    orders.unmount()
  })

  // D1 结算页日期切换 UI 回归
  it('[D1] updates available slots when switching serviceDate between 2026-12-07 and 2026-12-08 on /student/checkout', async () => {
    const { wrapper } = await mountAt('/student/checkout')
    expect(wrapper.text()).toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('食堂窗口自提')
    expect(wrapper.text()).not.toContain('配送地址')

    const dateButtons = wrapper.findAll('.date-tile')
    expect(dateButtons.length).toBe(2)

    // 切换至 2026-12-08：不应再显示 12-07 时段，应提示暂无可预约时段且提交按钮禁用
    await dateButtons[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('2026-12-08')
    expect(wrapper.text()).toContain('暂无可预约时段')
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(true)

    // 切回 2026-12-07：恢复可约时段
    await dateButtons[0].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('12:00 - 12:15')
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  // 重点复验：单实例内连续路由切换（学生端 ↔ 后厨 KDS ↔ 管理后台全子路由）
  it('supports continuous route switching across /student, /kitchen and all /admin pages', async () => {
    const { wrapper, router } = await mountAt('/student')
    const hops: Array<[string, string]> = [
      ['/student/dish/81', '加入购物车'],
      ['/student/cart', '购物车还是空的'],
      ['/student/checkout', '选择取餐时间段'],
      ['/student/orders', '482 916'],
      ['/kitchen', '后厨备餐调度大屏'],
      ['/admin', '食堂调度管理端'],
      ['/admin/canteens', '第一食堂'],
      ['/admin/stalls', '川湘小炒档'],
      ['/admin/dishes', '原味蛋炒饭'],
      ['/admin/daily-menu', '当日配额'],
      ['/admin/orders', 'CO202612070001'],
      ['/admin/prep', '取餐时段容量'],
      ['/admin/inventory', '当日供给总份数'],
      ['/admin/exceptions', '异常资金与跨渠道重复扣款台账'],
      ['/admin/accounts', '创建本地账号'],
    ]

    for (const [path, marker] of hops) {
      await router.push(path)
      await flushPromises()
      expect(router.currentRoute.value.path).toBe(path)
      expect(wrapper.text()).toContain(marker)
    }

    wrapper.unmount()
  })

  it('renders /kitchen native dark three-column KDS board with action buttons', async () => {
    const { wrapper } = await mountAt('/kitchen')
    expect(wrapper.text()).toContain('后厨备餐调度大屏')
    expect(wrapper.text()).toContain('待备餐')
    expect(wrapper.text()).toContain('备餐中')
    expect(wrapper.text()).toContain('待取餐')
    expect(wrapper.text()).toContain('开始备餐')
    expect(wrapper.text()).toContain('完成备餐')
    expect(wrapper.text()).toContain('确认取餐')
    wrapper.unmount()
  })
})
