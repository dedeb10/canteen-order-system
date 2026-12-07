import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

// 三端独立布局与页面按需分包懒加载，移动端无需加载管理端 Element Plus / ECharts
export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/student',
  },
  {
    path: '/student',
    component: () => import('@/layouts/StudentLayout.vue'),
    children: [
      {
        path: '',
        name: 'student-home',
        component: () => import('@/views/student/StudentHomeView.vue'),
        meta: { title: '点餐首页' },
      },
      {
        path: 'dish/:id',
        name: 'student-dish-detail',
        component: () => import('@/views/student/StudentDishDetailView.vue'),
        meta: { title: '菜品详情' },
      },
      {
        path: 'cart',
        name: 'student-cart',
        component: () => import('@/views/student/StudentCartView.vue'),
        meta: { title: '购物车' },
      },
      {
        path: 'checkout',
        name: 'student-checkout',
        component: () => import('@/views/student/StudentCheckoutView.vue'),
        meta: { title: '预约取餐' },
      },
      {
        path: 'orders',
        name: 'student-orders',
        component: () => import('@/views/student/StudentOrdersView.vue'),
        meta: { title: '我的订单' },
      },
    ],
  },
  {
    path: '/kitchen',
    component: () => import('@/layouts/KitchenLayout.vue'),
    children: [
      {
        path: '',
        name: 'kitchen-board',
        component: () => import('@/views/kitchen/KitchenBoardView.vue'),
        meta: { title: '后厨备餐看板' },
      },
    ],
  },
  {
    path: '/admin',
    component: () => import('@/layouts/AdminLayout.vue'),
    children: [
      {
        path: '',
        name: 'admin-overview',
        component: () => import('@/views/admin/AdminOverviewView.vue'),
        meta: { title: '系统概览' },
      },
      {
        path: 'canteens',
        name: 'admin-canteens',
        component: () => import('@/views/admin/AdminCanteensView.vue'),
        meta: { title: '食堂管理' },
      },
      {
        path: 'stalls',
        name: 'admin-stalls',
        component: () => import('@/views/admin/AdminStallsView.vue'),
        meta: { title: '档口管理' },
      },
      {
        path: 'dishes',
        name: 'admin-dishes',
        component: () => import('@/views/admin/AdminDishesView.vue'),
        meta: { title: '菜品管理' },
      },
      {
        path: 'daily-menu',
        name: 'admin-daily-menu',
        component: () => import('@/views/admin/AdminDailyMenuView.vue'),
        meta: { title: '每日菜单' },
      },
      {
        path: 'orders',
        name: 'admin-orders',
        component: () => import('@/views/admin/AdminOrdersView.vue'),
        meta: { title: '订单管理' },
      },
      {
        path: 'prep',
        name: 'admin-prep',
        component: () => import('@/views/admin/AdminPrepView.vue'),
        meta: { title: '备餐管理' },
      },
      {
        path: 'inventory',
        name: 'admin-inventory',
        component: () => import('@/views/admin/AdminInventoryView.vue'),
        meta: { title: '库存管理' },
      },
      {
        path: 'exceptions',
        name: 'admin-exceptions',
        component: () => import('@/views/admin/AdminExceptionsView.vue'),
        meta: { title: '异常资金与退款' },
      },
      {
        path: 'accounts',
        name: 'admin-accounts',
        component: () => import('@/views/admin/AdminAccountsView.vue'),
        meta: { title: '账号与权限' },
      },
    ],
  },
]

export function createAppRouter() {
  return createRouter({
    history: createWebHistory(),
    routes,
  })
}
