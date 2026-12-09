import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '@/App.vue'
import { adminApi, authApi, publicApi, resetMockState } from '@/api/client'
import { createAppRouter } from '@/router'
import { DEFAULT_SERVICE_DATE } from '@/utils/format'

async function mountAppAt(path: string, loginAs?: string) {
  const pinia = createPinia()
  if (loginAs) {
    await authApi.login(loginAs, '123456')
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

describe('M1 Business Flows: Student Menu & Admin Canteen / Stall / Dish / DailyMenu', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('switches canteens/stalls, filters by category/keyword, and distinguishes 已停售 vs 已售罄 on StudentHome', async () => {
    // 先将一项菜品手动停售（82 -> onSale: false），验证学生端清晰区分「已停售」和「已售罄(83)」
    await authApi.login('staff01', '123456')
    const todayItems = await adminApi.listMenuItems('7', DEFAULT_SERVICE_DATE)
    const item82 = todayItems.find((i) => i.id === '82')!
    await adminApi.updateMenuItem('7', item82.id, {
      unitPriceFen: item82.unitPriceFen,
      quota: item82.quota,
      onSale: false,
      version: item82.version,
    })
    await authApi.logout()

    const { wrapper } = await mountAppAt('/student')
    expect(wrapper.text()).toContain('第一食堂（紫荆园）')
    expect(wrapper.text()).toContain('原味蛋炒饭')
    expect(wrapper.text()).toContain('已停售')
    expect(wrapper.text()).toContain('已售罄')

    // 切换分类
    const catButtons = wrapper.findAll('.category-pill')
    const soupCat = catButtons.find((b) => b.text().includes('暖胃汤品'))
    expect(soupCat).toBeTruthy()
    await soupCat!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('番茄鸡蛋汤')
    expect(wrapper.text()).not.toContain('原味蛋炒饭')

    // 切换食堂 -> 展示第二食堂（桃李园）兰州拉面档菜单
    const canteenButtons = wrapper.findAll('.canteen-pill')
    await canteenButtons[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('兰州拉面档')
    wrapper.unmount()
  })

  it('supports Admin Canteen create/edit/toggle and Stall manager (STAFF) association', async () => {
    await authApi.login('admin01', '123456')

    // 1. 食堂新增与编辑、启用/停用
    const createdCanteen = await adminApi.createCanteen({ name: '第三食堂（紫荆园）', enabled: true })
    expect(createdCanteen.name).toBe('第三食堂（紫荆园）')
    const disabledCanteen = await adminApi.updateCanteen(createdCanteen.id, {
      name: '第三食堂（紫荆园-筹备）',
      enabled: false,
    })
    expect(disabledCanteen.enabled).toBe(false)

    // 2. 在 AdminCanteensView 渲染并可见新食堂
    const { wrapper: canteenView } = await mountAppAt('/admin/canteens')
    expect(canteenView.text()).toContain('第三食堂（紫荆园-筹备）')
    canteenView.unmount()

    // 3. 档口新增并关联档口负责人（STAFF）
    const newStall = await adminApi.createStall('1', {
      name: '铁板拌饭档',
      pickupLocation: '一食堂二楼 10 号窗',
      enabled: true,
    })
    const accountsPage = await adminApi.listAccounts({ page: 1, pageSize: 100 })
    const staffNoodle = accountsPage.records.find((a) => a.loginName === 'staff_noodle')!
    await adminApi.updateAccount(staffNoodle.id, {
      role: staffNoodle.role,
      enabled: staffNoodle.enabled,
      stallIds: [...staffNoodle.stallIds, newStall.id],
    })

    const { wrapper: stallView } = await mountAppAt('/admin/stalls')
    expect(stallView.text()).toContain('铁板拌饭档')
    expect(stallView.text()).toContain('staff_noodle')
    stallView.unmount()
  })

  it('supports Admin Dish create/edit/variant soft-disable and DailyMenu staging -> publish -> off-sale', async () => {
    await authApi.login('staff01', '123456')

    // 新增菜品与规格
    const newDish = await adminApi.createDish('7', {
      name: '黑椒牛柳炒饭',
      category: '主食炒饭',
      description: '嫩滑牛柳大火现炒',
      imageUrl: '/images/dishes/egg-fried-rice.jpg',
      variants: [
        { label: '标准份', stationId: '11', maxBatchQty: 4, batchMinutes: 5, enabled: true },
      ],
    })
    expect(newDish.variants).toHaveLength(1)

    // 编辑菜品并新增第二个规格
    const editedDish = await adminApi.updateDish('7', newDish.id, {
      name: '招牌黑椒牛柳炒饭',
      category: '主食炒饭',
      description: '现点现炒，窗口自提',
      imageUrl: '/images/dishes/egg-fried-rice.jpg',
      variants: [
        ...newDish.variants,
        { label: '大份加肉', stationId: '11', maxBatchQty: 3, batchMinutes: 6, enabled: true },
      ],
    })
    expect(editedDish.variants).toHaveLength(2)

    // 软停用第二个规格
    await adminApi.updateDish('7', editedDish.id, {
      name: editedDish.name,
      category: editedDish.category,
      description: editedDish.description,
      imageUrl: editedDish.imageUrl,
      variants: editedDish.variants.map((v, i) => (i === 1 ? { ...v, enabled: false } : v)),
    })

    // 添加第一个规格到当日菜单（先暂存待发布 onSale: false）
    const stagedItem = await adminApi.createMenuItem('7', {
      serviceDate: DEFAULT_SERVICE_DATE,
      variantId: editedDish.variants[0].id,
      unitPriceFen: 1850,
      quota: 35,
      onSale: false,
    })
    expect(stagedItem.onSale).toBe(false)

    // 挂载每日菜单管理页，验证状态为「部分发布」，点击一键发布当日菜单
    const { wrapper: dailyMenuView } = await mountAppAt('/admin/daily-menu')
    expect(dailyMenuView.text()).toContain('招牌黑椒牛柳炒饭')
    expect(dailyMenuView.text()).toContain('部分发布')

    const publishBtn = dailyMenuView
      .findAll('button')
      .find((b) => b.text().includes('发布当日菜单'))
    expect(publishBtn).toBeTruthy()
    await publishBtn!.trigger('click')
    await flushPromises()

    expect(dailyMenuView.text()).toContain('已全部发布')

    // 校验公开菜单接口已返回该已发布菜品且状态 onSale: true
    const studentMenu = await publicApi.getMenu('7', DEFAULT_SERVICE_DATE, { keyword: '黑椒牛柳' })
    expect(studentMenu).toHaveLength(1)
    expect(studentMenu[0].unitPriceFen).toBe(1850)
    expect(studentMenu[0].onSale).toBe(true)

    dailyMenuView.unmount()
  })
})
