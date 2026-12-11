/**
 * 共享 API 契约类型定义
 * 严格对齐 docs/api/openapi-v0.2.0.json：
 * - 所有资源 ID 统一为 string
 * - 金额全链路统一为整数“分”（number / integer），禁止在请求或状态中使用浮点元
 * - 业务时区 Asia/Shanghai，事件时间带偏移 ISO-8601，供餐日 YYYY-MM-DD
 */

export type Role = 'STUDENT' | 'STAFF' | 'ADMIN'

export type OrderState =
  | 'PENDING_PAYMENT'
  | 'PENDING_PREP'
  | 'PREPARING'
  | 'READY'
  | 'PICKED_UP'
  | 'CANCELLED'

export type BatchState = 'PLANNED' | 'STARTED' | 'CLOSED'

export type PaymentChannel = 'WECHAT' | 'ALIPAY'

export type PaymentClientEnv = 'MOBILE_BROWSER'

export type PaymentLaunchMode = 'REDIRECT' | 'FORM_HTML' | 'QUERY_STATUS'

export type PaymentState = 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'CLOSED' | 'FAILED' | 'UNKNOWN'

export type RefundState = 'PENDING' | 'SUCCEEDED' | 'FAILED'

export type ErrorReason =
  | 'INVALID_INPUT'
  | 'LOGIN_REQUIRED'
  | 'SCOPE_DENIED'
  | 'NOT_FOUND'
  | 'MENU_UNAVAILABLE'
  | 'SLOT_FULL'
  | 'NO_PLAN'
  | 'PRICE_CHANGED'
  | 'STATE_CHANGED'
  | 'BATCH_HAS_HELD'
  | 'KEY_REUSED'
  | 'PAYMENT_PENDING'
  | 'CHANNEL_UNAVAILABLE'
  | 'PICKUP_INVALID'
  | 'VERSION_CONFLICT'

export interface ApiSuccess<T> {
  code: 1
  msg?: string
  data: T
}

export interface ApiErrorData {
  reason: ErrorReason
  alternativeSlotIds?: string[]
  currentState?: string
}

export interface ApiFailure {
  code: 0
  msg: string
  data: ApiErrorData
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure

export interface PageResult<T> {
  total: number
  records: T[]
}

export interface Account {
  id: string
  loginName: string
  role: Role
  stallIds: string[]
  enabled: boolean
}

/** 平台账号管理对象（对齐 openapi-v0.3.0 AdminAccount，与认证会话 Account 解耦） */
export interface AdminAccount extends Account {
  version: number
}

export interface Canteen {
  id: string
  name: string
  enabled: boolean
}

export interface Stall {
  id: string
  canteenId: string
  name: string
  pickupLocation: string
  enabled: boolean
}

export interface Station {
  id: string
  stallId: string
  name: string
  enabled: boolean
}

export interface Shift {
  id: string
  stationId: string
  serviceDate: string
  startAt: string
  endAt: string
  version: number
}

export interface Variant {
  id: string
  label: string
  stationId: string
  maxBatchQty: number
  batchMinutes: number
  enabled: boolean
}

export type VariantInput = Omit<Variant, 'id'> & { id?: string }

export interface Dish {
  id: string
  stallId: string
  name: string
  category: string
  description: string
  imageUrl: string
  variants: Variant[]
}

export interface MenuItem {
  id: string
  stallId: string
  serviceDate: string
  dishId: string
  variantId: string
  name: string
  specLabel: string
  category: string
  imageUrl: string
  description: string
  unitPriceFen: number
  quota: number
  occupied: number
  availableQty: number
  onSale: boolean
  version: number
}

export interface Slot {
  id: string
  stallId: string
  serviceDate: string
  startAt: string
  endAt: string
  quota: number
  occupied: number
  remaining: number
  enabled: boolean
  version: number
}

export interface OrderInputItem {
  menuItemId: string
  quantity: number
}

export interface Cart {
  stallId: string
  serviceDate: string
  items: OrderInputItem[]
}

export interface SlotOffer {
  slot: Slot
  canBook: boolean
  reasonCode?: string
}

export interface ConfirmedItem {
  menuItemId: string
  quantity: number
  expectedUnitPriceFen: number
}

export interface CreateOrder {
  stallId: string
  slotId: string
  items: ConfirmedItem[]
}

export interface OrderItem {
  id: string
  menuItemId: string
  variantId: string
  name: string
  specLabel: string
  unitPriceFen: number
  quantity: number
  lineAmountFen: number
}

export interface PaymentAttempt {
  id: string
  orderId: string
  channel: PaymentChannel
  amountFen: number
  state: PaymentState
}

export interface PaymentLaunch {
  attempt: PaymentAttempt
  mode: PaymentLaunchMode
  redirectUrl?: string
  formHtml?: string
}

export interface Refund {
  id: string
  paymentId: string
  amountFen: number
  state: RefundState
}

export interface Order {
  id: string
  orderNo: string
  stallId: string
  stallName: string
  pickupLocation: string
  slot: Slot
  items: OrderItem[]
  totalFen: number
  state: OrderState
  delayed: boolean
  pickupOverdue: boolean
  version: number
  createdAt: string
  holdUntil?: string
  startedAt?: string
  readyAt?: string
  pickedUpAt?: string
  pickupCode?: string
  payments: PaymentAttempt[]
  refunds: Refund[]
}

export interface StaffOrder {
  id: string
  orderNo: string
  stallId: string
  stallName: string
  pickupLocation: string
  slot: Slot
  items: OrderItem[]
  totalFen: number
  state: OrderState
  delayed: boolean
  pickupOverdue: boolean
  version: number
  createdAt: string
  holdUntil?: string
  startedAt?: string
  readyAt?: string
  pickedUpAt?: string
  payments: PaymentAttempt[]
  refunds: Refund[]
}

export interface Batch {
  id: string
  stationId: string
  stationName: string
  slotId: string
  dishId: string
  dishName: string
  variantId: string
  specLabel: string
  planStart: string
  planEnd: string
  startedAt?: string
  delayed: boolean
  paidQty: number
  heldQty: number
  state: BatchState
  paidOrderIds: string[]
  version: number
}

export interface KitchenCard {
  id: string
  orderNo: string
  slot: Slot
  items: OrderItem[]
  state: OrderState
  delayed: boolean
  pickupOverdue: boolean
  version: number
  paidAt: string
  planStart?: string
  startedAt?: string
  readyAt?: string
}

export interface DishCount {
  slotId: string
  variantId: string
  name: string
  specLabel: string
  pendingQty: number
  preparingQty: number
}

export interface Board {
  stallId: string
  serverTime: string
  pending: KitchenCard[]
  preparing: KitchenCard[]
  ready: KitchenCard[]
  counts: {
    pending: number
    preparing: number
    ready: number
  }
  dishSummary: DishCount[]
  batches: Batch[]
}

export interface PickupLookup {
  code: string
}

export interface PickupMatch {
  orderId: string
  orderNo: string
  items: OrderItem[]
  state: OrderState
  version: number
}

export interface PickupConfirm {
  orderId: string
  code: string
  version: number
}

export interface Metrics {
  orders: number
  bookedQty: number
  readyOrders: number
  pickedUpOrders: number
  receivedFen: number
  refundedFen: number
  netReceivedFen: number
}

export interface Overview {
  total: Metrics
  byStall: Array<{
    stallId: string
    values: Metrics
  }>
  rangeStart: string
  rangeEnd: string
}

export interface PaymentException {
  orderId: string
  orderNo: string
  stallId: string
  stallName: string
  paymentId: string
  channel: PaymentChannel
  amountFen: number
  paymentState: PaymentState
  reason: string
  refundId?: string
  refundState?: RefundState
  occurredAt: string
}
