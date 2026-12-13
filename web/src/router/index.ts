import type { Pinia } from 'pinia'
import {
  createRouter,
  createWebHistory,
  type Router,
  type RouterHistory,
  type RouteRecordRaw,
} from 'vue-router'
import { setForbiddenHandler, setUnauthorizedHandler } from '@/api/http'
import { useSessionStore } from '@/stores/session'
import type { Role } from '@/types/api'
import { ROLE_LABELS } from '@/utils/format'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    roles?: Role[]
    loginPath?: string
    portal?: 'student' | 'kitchen' | 'admin'
  }
}

export function resolvePortalLoginPath(path: string): string {
  if (path.startsWith('/kitchen')) return '/kitchen/login'
  if (path.startsWith('/admin')) return '/admin/login'
  return '/student/login'
}

// 三端独立布局与页面按需分包懒加载，移动端无需加载管理端 Element Plus / ECharts
export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/student',
  },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/common/ForbiddenView.vue'),
    meta: { title: '无访问权限' },
  },
  {
    path: '/student',
    component: () => import('@/layouts/StudentLayout.vue'),
    meta: { portal: 'student' },
    children: [
      {
        path: '',
        name: 'student-home',
        component: () => import('@/views/student/StudentHomeView.vue'),
        meta: { title: '点餐首页', portal: 'student' },
      },
      {
        path: 'dish/:id',
        name: 'student-dish-detail',
        component: () => import('@/views/student/StudentDishDetailView.vue'),
        meta: { title: '菜品详情', portal: 'student' },
      },
      {
        path: 'cart',
        name: 'student-cart',
        component: () => import('@/views/student/StudentCartView.vue'),
        meta: { title: '购物车', portal: 'student' },
      },
      {
        path: 'login',
        name: 'student-login',
        component: () => import('@/views/student/StudentLoginView.vue'),
        meta: { title: '学生登录', portal: 'student' },
      },
      {
        path: 'register',
        name: 'student-register',
        component: () => import('@/views/student/StudentRegisterView.vue'),
        meta: { title: '学生注册', portal: 'student' },
      },
      {
        path: 'checkout',
        name: 'student-checkout',
        component: () => import('@/views/student/StudentCheckoutView.vue'),
        meta: {
          title: '预约取餐',
          portal: 'student',
          roles: ['STUDENT'],
          loginPath: '/student/login',
        },
      },
      {
        path: 'orders',
        name: 'student-orders',
        component: () => import('@/views/student/StudentOrdersView.vue'),
        meta: {
          title: '我的订单',
          portal: 'student',
          roles: ['STUDENT'],
          loginPath: '/student/login',
        },
      },
    ],
  },
  {
    path: '/kitchen/login',
    name: 'kitchen-login',
    component: () => import('@/views/kitchen/KitchenLoginView.vue'),
    meta: { title: '后厨登录', portal: 'kitchen' },
  },
  {
    path: '/kitchen',
    component: () => import('@/layouts/KitchenLayout.vue'),
    meta: { portal: 'kitchen' },
    children: [
      {
        path: '',
        name: 'kitchen-board',
        component: () => import('@/views/kitchen/KitchenBoardView.vue'),
        meta: {
          title: '后厨备餐看板',
          portal: 'kitchen',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/kitchen/login',
        },
      },
    ],
  },
  {
    path: '/admin/login',
    name: 'admin-login',
    component: () => import('@/views/admin/AdminLoginView.vue'),
    meta: { title: '管理后台登录', portal: 'admin' },
  },
  {
    path: '/admin',
    component: () => import('@/layouts/AdminLayout.vue'),
    meta: { portal: 'admin' },
    children: [
      {
        path: '',
        name: 'admin-overview',
        component: () => import('@/views/admin/AdminOverviewView.vue'),
        meta: {
          title: '系统概览',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'canteens',
        name: 'admin-canteens',
        component: () => import('@/views/admin/AdminCanteensView.vue'),
        meta: {
          title: '食堂管理',
          portal: 'admin',
          roles: ['ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'stalls',
        name: 'admin-stalls',
        component: () => import('@/views/admin/AdminStallsView.vue'),
        meta: {
          title: '档口管理',
          portal: 'admin',
          roles: ['ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'dishes',
        name: 'admin-dishes',
        component: () => import('@/views/admin/AdminDishesView.vue'),
        meta: {
          title: '菜品管理',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'daily-menu',
        name: 'admin-daily-menu',
        component: () => import('@/views/admin/AdminDailyMenuView.vue'),
        meta: {
          title: '每日菜单',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'orders',
        name: 'admin-orders',
        component: () => import('@/views/admin/AdminOrdersView.vue'),
        meta: {
          title: '订单管理',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'prep',
        name: 'admin-prep',
        component: () => import('@/views/admin/AdminPrepView.vue'),
        meta: {
          title: '备餐管理',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'inventory',
        name: 'admin-inventory',
        component: () => import('@/views/admin/AdminInventoryView.vue'),
        meta: {
          title: '库存管理',
          portal: 'admin',
          roles: ['STAFF', 'ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'exceptions',
        name: 'admin-exceptions',
        component: () => import('@/views/admin/AdminExceptionsView.vue'),
        meta: {
          title: '异常资金与退款',
          portal: 'admin',
          roles: ['ADMIN'],
          loginPath: '/admin/login',
        },
      },
      {
        path: 'accounts',
        name: 'admin-accounts',
        component: () => import('@/views/admin/AdminAccountsView.vue'),
        meta: {
          title: '账号与权限',
          portal: 'admin',
          roles: ['ADMIN'],
          loginPath: '/admin/login',
        },
      },
    ],
  },
]

const LOGIN_PATHS = new Set(['/student/login', '/kitchen/login', '/admin/login'])

/**
 * 安装前端导航守卫及全局 401/403 响应联动。
 * 守卫仅作为界面导航体验控制，所有鉴权仍由后端 Spring Security 强制执行。
 */
export function setupRouterGuards(router: Router, pinia: Pinia): void {
  router.beforeEach(async (to) => {
    const requiredRoles = to.meta.roles
    if (!requiredRoles || requiredRoles.length === 0) {
      return true
    }

    const session = useSessionStore(pinia)
    await session.ensureInitialized()

    if (!session.account) {
      const loginPath = to.meta.loginPath || resolvePortalLoginPath(to.path)
      return {
        path: loginPath,
        query: { redirect: to.fullPath },
      }
    }

    if (!requiredRoles.includes(session.account.role)) {
      const roleName = ROLE_LABELS[session.account.role]
      const targetName = to.meta.title || to.path
      session.recordForbidden(`当前账号（${roleName}）无权访问「${targetName}」`)
      return {
        name: 'forbidden',
        query: {
          from: to.fullPath,
          required: requiredRoles.join(','),
        },
      }
    }

    return true
  })

  setUnauthorizedHandler((err) => {
    const session = useSessionStore(pinia)
    session.handleSessionExpired(err.message || '当前登录状态已失效，请重新登录')
    const current = router.currentRoute.value
    if (LOGIN_PATHS.has(current.path)) return
    const targetLogin = resolvePortalLoginPath(current.path)
    void router.push({
      path: targetLogin,
      query: { redirect: current.fullPath },
    })
  })

  setForbiddenHandler((err) => {
    const session = useSessionStore(pinia)
    session.recordForbidden(err.message || '当前账号无权执行该操作')
  })
}

export interface CreateAppRouterOptions {
  history?: RouterHistory
  pinia?: Pinia
}

export function createAppRouter(options: CreateAppRouterOptions = {}) {
  const router = createRouter({
    history: options.history ?? createWebHistory(),
    routes,
  })
  if (options.pinia) {
    setupRouterGuards(router, options.pinia)
  }
  return router
}
