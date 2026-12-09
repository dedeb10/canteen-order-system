import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '@/App.vue'
import { authApi, resetMockState } from '@/api/client'
import { createAppRouter } from '@/router'
import { useSessionStore } from '@/stores/session'

async function mountAt(path: string, loginAs?: { loginName: string; password?: string }) {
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

describe('three-portal layouts, routing and date-switch behavior', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('allows anonymous browsing of /student, /student/dish/:id and /student/cart without delivery terms', async () => {
    const { wrapper: home } = await mountAt('/student')
    expect(home.text()).toContain('校园食堂订餐')
    expect(home.text()).toContain('原味蛋炒饭')
    expect(home.text()).toContain('12.00')
    expect(home.text()).toContain('登录')
    expect(home.text()).not.toContain('配送费')
    expect(home.text()).not.toContain('骑手')
    home.unmount()

    const { wrapper: detail } = await mountAt('/student/dish/81')
    expect(detail.text()).toContain('原味蛋炒饭')
    expect(detail.text()).toContain('加入购物车')
    detail.unmount()

    const { wrapper: cart } = await mountAt('/student/cart')
    expect(cart.text()).toContain('购物车还是空的')
    cart.unmount()
  })

  it('redirects unauthenticated visitors from protected routes to portal-specific login pages', async () => {
    const { wrapper: ordersRedirect, router: r1 } = await mountAt('/student/orders')
    expect(r1.currentRoute.value.path).toBe('/student/login')
    expect(r1.currentRoute.value.query.redirect).toBe('/student/orders')
    ordersRedirect.unmount()

    const { wrapper: kdsRedirect, router: r2 } = await mountAt('/kitchen')
    expect(r2.currentRoute.value.path).toBe('/kitchen/login')
    expect(r2.currentRoute.value.query.redirect).toBe('/kitchen')
    kdsRedirect.unmount()

    const { wrapper: adminRedirect, router: r3 } = await mountAt('/admin/canteens')
    expect(r3.currentRoute.value.path).toBe('/admin/login')
    expect(r3.currentRoute.value.query.redirect).toBe('/admin/canteens')
    adminRedirect.unmount()
  })

  it('renders authenticated student orders and updates available slots when switching serviceDate on /student/checkout', async () => {
    const { wrapper: orders } = await mountAt('/student/orders', { loginName: 'student01' })
    expect(orders.text()).toContain('482 916')
    expect(orders.text()).toContain('川湘小炒档')
    expect(orders.text()).toContain('student01')
    orders.unmount()

    const { wrapper } = await mountAt('/student/checkout', { loginName: 'student01' })
    expect(wrapper.text()).toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('食堂窗口自提')
    expect(wrapper.text()).not.toContain('配送地址')

    const dateButtons = wrapper.findAll('.date-tile')
    expect(dateButtons.length).toBe(2)

    await dateButtons[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('2026-12-08')
    expect(wrapper.text()).toContain('暂无可预约时段')
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(true)

    await dateButtons[0].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('12:00 - 12:15')
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('supports continuous route switching across /student, /kitchen and all /admin pages with matching roles', async () => {
    const { wrapper, router, pinia } = await mountAt('/student', { loginName: 'student01' })
    const session = useSessionStore(pinia)

    const studentHops: Array<[string, string]> = [
      ['/student/dish/81', '加入购物车'],
      ['/student/cart', '购物车还是空的'],
      ['/student/checkout', '选择取餐时间段'],
      ['/student/orders', '482 916'],
    ]
    for (const [path, marker] of studentHops) {
      await router.push(path)
      await flushPromises()
      expect(router.currentRoute.value.path).toBe(path)
      expect(wrapper.text()).toContain(marker)
    }

    // 切换为平台管理员，验证后厨 KDS 与全部管理后台子路由
    await session.login('admin01', '123456')
    const adminHops: Array<[string, string]> = [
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

    for (const [path, marker] of adminHops) {
      await router.push(path)
      await flushPromises()
      expect(router.currentRoute.value.path).toBe(path)
      expect(wrapper.text()).toContain(marker)
    }

    wrapper.unmount()
  })

  it('renders /kitchen native dark three-column KDS board with action buttons for authorized STAFF', async () => {
    const { wrapper } = await mountAt('/kitchen', { loginName: 'staff01' })
    expect(wrapper.text()).toContain('后厨备餐调度大屏')
    expect(wrapper.text()).toContain('staff01')
    expect(wrapper.text()).toContain('待备餐')
    expect(wrapper.text()).toContain('备餐中')
    expect(wrapper.text()).toContain('待取餐')
    expect(wrapper.text()).toContain('开始备餐')
    expect(wrapper.text()).toContain('完成备餐')
    expect(wrapper.text()).toContain('确认取餐')
    wrapper.unmount()
  })
})
