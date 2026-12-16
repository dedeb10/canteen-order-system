/**
 * 共享 API 契约类型定义
 * 严格对齐 M2 Release Contract（docs/api/openapi-m2-release.json, 0.4.0-m2，继承 M1 0.3.0-m1）：
 * - 所有资源 ID 统一为十进制正 BIGINT 字符串（禁止前导零）
 * - 金额全链路统一为整数“分”（0..9007199254740991），禁止在请求或状态中使用浮点元
 * - 业务时区 Asia/Shanghai，事件时间带 +08:00 偏移，供餐日 YYYY-MM-DD，时段/班次为同日整分钟
 */

export type Role = 'STUDENT' | 'STAFF' | 'ADMIN'

/** M2 正式订单状态（不含 M3/M4 履约态） */
export type M2OrderState = 'PENDING_PAYMENT' | 'PENDING_PREP' | 'PREPARING' | 'CANCELLED'

/** M2 订单取消原因（仅 state=CANCELLED 时返回） */
export type CancelReason = 'USER' | 'EXPIRED'

/** 全周期订单状态（包含 M3/M4 演示用 READY/PICKED_UP） */
export type OrderState = M2OrderState | 'READY' | 'PICKED_UP'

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
  | 'MENU_SHORTAGE'
  | 'SLOT_CHANGED'
  | 'SLOT_UNAVAILABLE'
  | 'SLOT_FULL'
  | 'NO_PLAN'
  | 'PRICE_CHANGED'
  | 'STATE_CHANGED'
  | 'BATCH_HAS_HELD'
  | 'KEY_REUSED'
  | 'RESOURCE_BUSY'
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
  menuItemId?: string
  expectedUnitPriceFen?: number
  currentUnitPriceFen?: number
  availableQty?: number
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

export interface SlotCreate {
  serviceDate: string
  startAt: string
  endAt: string
  quota: number
  enabled: boolean
}

export interface SlotUpdate {
  startAt: string
  endAt: string
  quota: number
  enabled: boolean
  version: number
}

export interface ShiftCreate {
  stationId: string
  serviceDate: string
  startAt: string
  endAt: string
}

export interface ShiftUpdate {
  startAt: string
  endAt: string
  version: number
}

export interface VersionCommand {
  version: number
}

export interface ConfirmedItem {
  menuItemId: string
  quantity: number
  expectedUnitPriceFen: number
}

export interface Cart {
  stallId: string
  serviceDate: string
  items: ConfirmedItem[]
}

export type SlotOfferReasonCode = 'SLOT_FULL' | 'NO_PLAN'

export type SlotOffer =
  | {
      slot: Slot
      canBook: true
      reasonCode?: undefined
    }
  | {
      slot: Slot
      canBook: false
      reasonCode: SlotOfferReasonCode
    }

export interface CreateOrder {
  stallId: string
  slotId: string
  expectedSlotStartAt: string
  expectedSlotEndAt: string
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

/** M2 正式学生订单（严格对齐 openapi-m2-release.json Order，不含 M3/M4 演示字段） */
export interface Order {
  id: string
  orderNo: string
  stallId: string
  stallName: string
  pickupLocation: string
  slot: Slot
  items: OrderItem[]
  totalFen: number
  state: M2OrderState
  version: number
  createdAt: string
  holdUntil: string
  startedAt?: string
  cancelledAt?: string
  cancelReason?: CancelReason
}

/** M3/M4 演示用全周期订单（仅用于未上线后端模块的契约演示，与正式 M2 Order 解耦） */
export interface DemoOrder {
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

/** M2 批次开工回执（对齐 openapi-m2-release.json StartedBatch） */
export interface StartedBatch {
  id: string
  stallId: string
  stationId: string
  variantId: string
  slotId: string
  planStart: string
  planEnd: string
  startedAt: string
  paidQty: number
  heldQty: 0
  state: 'STARTED'
  version: number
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
