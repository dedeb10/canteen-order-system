import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '@/App.vue'
import { adminApi, authApi, publicApi, resetMockState } from '@/api/client'
import { createAppRouter } from '@/router'
import { useCartStore } from '@/stores/cart'
import { useSessionStore } from '@/stores/session'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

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

  it('renders authenticated student orders and updates available slots according to cart serviceDate on /student/checkout', async () => {
    const { wrapper: orders } = await mountAt('/student/orders', { loginName: 'student01' })
    expect(orders.text()).toContain('CO202612071001')
    expect(orders.text()).toContain('川湘小炒档')
    expect(orders.text()).toContain('student01')
    expect(orders.text()).not.toContain('立即支付')
    orders.unmount()

    // 空购物车访问 /student/checkout 不再自动补填演示数据
    const { wrapper: emptyCheckout } = await mountAt('/student/checkout', { loginName: 'student01' })
    expect(emptyCheckout.text()).toContain('暂无待预约的购物车餐品')
    expect(emptyCheckout.text()).not.toContain('12:00 - 12:15')
    emptyCheckout.unmount()

    // 加入 2026-12-07 餐品后进入结算页，展示可预约时段并禁止配送文案
    const menuToday = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE)
    const stalls1 = await publicApi.listStalls('1')
    const stall7 = stalls1.find((s) => s.id === '7')!
    const item81 = menuToday.find((m) => m.id === '81')!

    const { wrapper, pinia } = await mountAt('/student/checkout', { loginName: 'student01' })
    const cart = useCartStore(pinia)
    cart.addItem(item81, stall7, 2)
    await flushPromises()

    expect(wrapper.text()).toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('食堂窗口自提')
    expect(wrapper.text()).not.toContain('配送地址')

    // 切换为无时段的次日餐品后，时段清空且提交按钮禁用
    await authApi.login('staff01', '123456')
    const tomorrowItem = await adminApi.createMenuItem('7', {
      serviceDate: '2026-12-08',
      variantId: '61',
      unitPriceFen: 1200,
      quota: 20,
      onSale: true,
    })
    await authApi.login('student01', '123456')
    cart.addItem(tomorrowItem, stall7, 1, { replaceOnConflict: true })
    await flushPromises()
    expect(wrapper.text()).not.toContain('12:00 - 12:15')
    expect(wrapper.text()).toContain('2026-12-08')
    expect(wrapper.text()).toContain('暂无可预约时段')
    expect((wrapper.find('.submit-btn').element as HTMLButtonElement).disabled).toBe(true)

    // 切回 2026-12-07 餐品后恢复可约时段
    cart.addItem(item81, stall7, 2, { replaceOnConflict: true })
    await flushPromises()
    expect(wrapper.text()).toContain('12:00 - 12:15')
    wrapper.unmount()
  })

  it('supports continuous route switching across /student, /kitchen and all /admin pages with matching roles', async () => {
    const { wrapper, router, pinia } = await mountAt('/student', { loginName: 'student01' })
    const session = useSessionStore(pinia)

    const studentHops: Array<[string, string]> = [
      ['/student/dish/81', '加入购物车'],
      ['/student/cart', '购物车还是空的'],
      ['/student/checkout', '暂无待预约的购物车餐品'],
      ['/student/orders', 'CO202612071001'],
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
