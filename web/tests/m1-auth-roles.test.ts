import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App.vue'
import { adminApi, authApi, resetMockState } from '@/api/client'
import { createAppRouter } from '@/router'
import { useSessionStore } from '@/stores/session'

async function mountAppAt(path: string) {
  const pinia = createPinia()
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

describe('M1 Authentication, Registration, Session & Role Route Access', () => {
  beforeEach(() => {
    resetMockState()
  })

  it('validates student login form, logs in via Session, shows logged-in user and supports logout', async () => {
    const { wrapper, router, pinia } = await mountAppAt('/student/login?redirect=/student/orders')
    const session = useSessionStore(pinia)

    // 空提交表单校验
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('请输入学号或学生登录名')
    expect(wrapper.text()).toContain('请输入登录密码')

    // 密码错误提示
    await wrapper.find('#student-login-name').setValue('student01')
    await wrapper.find('#student-login-password').setValue('wrongpass')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('账号或密码错误')

    // 正确登录后跳转目标学生订单页并展示登录学号
    await wrapper.find('#student-login-password').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/student/orders')
    })
    await flushPromises()
    expect(session.account?.loginName).toBe('student01')
    expect(wrapper.text()).toContain('student01')

    // 退出登录
    await session.logout()
    await flushPromises()
    expect(session.account).toBeNull()
    wrapper.unmount()
  })

  it('validates student register form and displays honest OpenAPI v0.2.0 contract notice on valid submit', async () => {
    const { wrapper } = await mountAppAt('/student/register')

    await wrapper.find('#reg-login-name').setValue('ab')
    await wrapper.find('#reg-password').setValue('123')
    await wrapper.find('#reg-confirm-password').setValue('456')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('3~32 位字符')
    expect(wrapper.text()).toContain('6~64 位')
    expect(wrapper.text()).toContain('两次输入的密码不一致')

    await wrapper.find('#reg-login-name').setValue('2025010888')
    await wrapper.find('#reg-password').setValue('secret123')
    await wrapper.find('#reg-confirm-password').setValue('secret123')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('OpenAPI v0.2.0')
    expect(wrapper.text()).toContain('POST /auth/register')
    expect(wrapper.text()).toContain('使用该学号前往登录')
    wrapper.unmount()
  })

  it('supports Admin and Stall Manager dual login entries on /admin/login and routes by role', async () => {
    const { wrapper, router } = await mountAppAt('/admin/login')

    // 切换到档口负责人登录入口并登录 staff01 -> 跳转 /admin/dishes
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs).toHaveLength(2)
    await tabs[1].trigger('click')
    await wrapper.find('#admin-login-name').setValue('staff01')
    await wrapper.find('#admin-login-password').setValue('123456')
    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/admin/dishes')
    })
    await flushPromises()

    // 侧边栏不应显示仅 ADMIN 可见的「食堂管理」「档口管理」「账号权限」
    const sidebarText = wrapper.find('.admin-sidebar').text()
    expect(sidebarText).toContain('菜品管理')
    expect(sidebarText).toContain('每日菜单')
    expect(sidebarText).not.toContain('食堂管理')
    expect(sidebarText).not.toContain('档口管理')
    expect(sidebarText).not.toContain('账号权限')

    // STAFF 强行访问 /admin/canteens 应被路由守卫导向 /403 页面
    await router.push('/admin/canteens')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/403')
    expect(wrapper.text()).toContain('403')
    expect(wrapper.text()).toContain('无权访问')
    wrapper.unmount()
  })

  it('blocks STUDENT from /admin and /kitchen via /403 forbidden page', async () => {
    await authApi.login('student01', '123456')
    const { wrapper, router } = await mountAppAt('/kitchen')
    expect(router.currentRoute.value.path).toBe('/403')
    expect(wrapper.text()).toContain('当前账号无权访问该页面')
    expect(wrapper.text()).toContain('student01')

    await router.push('/admin')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/403')
    wrapper.unmount()
  })

  it('isolates KDS stall selector to authorized stalls only and labels M4 demo data honestly', async () => {
    await authApi.login('staff01', '123456')
    const { wrapper } = await mountAppAt('/kitchen')

    const options = wrapper.findAll('.stall-select option').map((o) => o.text())
    // staff01 仅授权档口 #7 和 #8，不应看到 #9（广式烧腊档）
    expect(options.some((t) => t.includes('#7'))).toBe(true)
    expect(options.some((t) => t.includes('#8'))).toBe(true)
    expect(options.some((t) => t.includes('#9'))).toBe(false)

    // 明确展示 M1 演示数据说明条，并支持切换空态预览
    expect(wrapper.text()).toContain('M1 演示数据')
    expect(wrapper.text()).toContain('非真实后端订单')

    const toggleBtn = wrapper.find('.demo-toggle-btn')
    await toggleBtn.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('M1 阶段暂未接入真实订单')
    wrapper.unmount()
  })

  it('invalidates active session immediately when admin disables an account', async () => {
    await authApi.login('admin01', '123456')
    const created = await adminApi.createAccount({
      loginName: 'staff_temp',
      role: 'STAFF',
      initialPassword: 'password123',
      stallIds: ['7'],
    })
    expect(created.version).toBe(0)

    // 以临时员工身份登录（认证对象不包含后台管理用 version）
    const logged = await authApi.login('staff_temp', 'password123')
    expect(logged.id).toBe(created.id)
    expect('version' in logged).toBe(false)
    const me = await authApi.me()
    expect(me.loginName).toBe('staff_temp')
    expect('version' in me).toBe(false)

    // 管理员携带快照 version 禁用该账号
    await authApi.login('admin01', '123456')
    const disabled = await adminApi.updateAccount(created.id, {
      role: 'STAFF',
      enabled: false,
      stallIds: ['7'],
      version: created.version,
    })
    expect(disabled.version).toBe(1)

    // 禁用后不可再次登录
    await expect(authApi.login('staff_temp', 'password123')).rejects.toMatchObject({
      httpStatus: 401,
    })
  })
})
