import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import StudentLayout from '@/layouts/StudentLayout.vue'
import KitchenLayout from '@/layouts/KitchenLayout.vue'
import AdminLayout from '@/layouts/AdminLayout.vue'
import StudentHomeView from '@/views/student/StudentHomeView.vue'
import StudentOrdersView from '@/views/student/StudentOrdersView.vue'
import KitchenBoardView from '@/views/kitchen/KitchenBoardView.vue'
import AdminOverviewView from '@/views/admin/AdminOverviewView.vue'
import AdminSectionPlaceholder from '@/views/admin/AdminSectionPlaceholder.vue'

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/student',
  },
  {
    path: '/student',
    component: StudentLayout,
    children: [
      { path: '', name: 'student-home', component: StudentHomeView, meta: { title: '学生点餐' } },
      { path: 'orders', name: 'student-orders', component: StudentOrdersView, meta: { title: '我的订单' } },
    ],
  },
  {
    path: '/kitchen',
    component: KitchenLayout,
    children: [
      { path: '', name: 'kitchen-board', component: KitchenBoardView, meta: { title: '后厨备餐看板' } },
    ],
  },
  {
    path: '/admin',
    component: AdminLayout,
    children: [
      { path: '', name: 'admin-overview', component: AdminOverviewView, meta: { title: '运营总览' } },
      {
        path: 'canteens',
        name: 'admin-canteens',
        component: AdminSectionPlaceholder,
        meta: { title: '食堂与档口', endpoint: '/admin/canteens' },
      },
      {
        path: 'menu',
        name: 'admin-menu',
        component: AdminSectionPlaceholder,
        meta: { title: '菜品与每日菜单', endpoint: '/staff/stalls/{stallId}/menu-items' },
      },
      {
        path: 'slots',
        name: 'admin-slots',
        component: AdminSectionPlaceholder,
        meta: { title: '取餐时段', endpoint: '/staff/stalls/{stallId}/slots' },
      },
      {
        path: 'stations',
        name: 'admin-stations',
        component: AdminSectionPlaceholder,
        meta: { title: '工位与班次', endpoint: '/staff/stalls/{stallId}/stations' },
      },
      {
        path: 'orders',
        name: 'admin-orders',
        component: AdminSectionPlaceholder,
        meta: { title: '订单查询', endpoint: '/staff/stalls/{stallId}/orders' },
      },
      {
        path: 'exceptions',
        name: 'admin-exceptions',
        component: AdminSectionPlaceholder,
        meta: { title: '异常资金与退款', endpoint: '/admin/payment-exceptions' },
      },
      {
        path: 'accounts',
        name: 'admin-accounts',
        component: AdminSectionPlaceholder,
        meta: { title: '账号与权限', endpoint: '/admin/accounts' },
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
