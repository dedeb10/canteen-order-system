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

  it('renders /student mobile layout with anonymous menu data', async () => {
    const wrapper = await mountAt('/student')
    expect(wrapper.text()).toContain('校园食堂预订取餐')
    expect(wrapper.text()).toContain('原味蛋炒饭')
    expect(wrapper.text()).toContain('¥12.00')
    wrapper.unmount()
  })

  it('renders /kitchen native dark three-column KDS board', async () => {
    const wrapper = await mountAt('/kitchen')
    expect(wrapper.text()).toContain('后厨备餐调度大屏')
    expect(wrapper.text()).toContain('待备餐（1）')
    expect(wrapper.text()).toContain('备餐中（1）')
    expect(wrapper.text()).toContain('待取餐（1）')
    expect(wrapper.text()).toContain('炒制 1 号工位')
    wrapper.unmount()
  })

  it('renders /admin desktop layout with overview metrics and payment exceptions', async () => {
    const wrapper = await mountAt('/admin')
    expect(wrapper.text()).toContain('食堂调度管理端')
    expect(wrapper.text()).toContain('预约总份数')
    expect(wrapper.text()).toContain('¥1648.00')
    wrapper.unmount()
  })
})
