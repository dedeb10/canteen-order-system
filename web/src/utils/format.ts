import type {
  BatchState,
  CancelReason,
  ErrorReason,
  OrderState,
  PaymentChannel,
  PaymentState,
  RefundState,
  Role,
} from '@/types/api'

export const DEFAULT_SERVICE_DATE = '2026-12-07'

/**
 * 获取 Asia/Shanghai 时区的指定偏移日期（YYYY-MM-DD），供真实后端模式按当日/次日查询菜单。
 */
export function getShanghaiDateString(offsetDays = 0): string {
  const now = new Date(Date.now() + offsetDays * 86400000)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026'
  const m = parts.find((p) => p.type === 'month')?.value ?? '12'
  const d = parts.find((p) => p.type === 'day')?.value ?? '07'
  return `${y}-${m}-${d}`
}

/**
 * 根据是否启用 M1 Mock 返回默认供餐日：
 * - Mock 模式固定使用共享联调样例日 2026-12-07
 * - 真实后端模式默认使用 Asia/Shanghai 当天日期
 */
export function getDefaultServiceDate(useMockDate: boolean): string {
  return useMockDate ? DEFAULT_SERVICE_DATE : getShanghaiDateString(0)
}

/**
 * 仅在展示层将整型“分”格式化为元字符串（如 2400 -> "¥24.00" 或 "24.00"）。
 * 使用整数运算避免浮点误差。
 */
export function formatFenToYuan(fen: number, withSymbol = true): string {
  if (!Number.isFinite(fen)) {
    return withSymbol ? '¥0.00' : '0.00'
  }
  const intFen = Math.trunc(fen)
  const sign = intFen < 0 ? '-' : ''
  const absFen = Math.abs(intFen)
  const yuan = Math.floor(absFen / 100)
  const cents = String(absFen % 100).padStart(2, '0')
  const value = `${sign}${yuan}.${cents}`
  return withSymbol ? `${sign}¥${yuan}.${cents}` : value
}

/**
 * 提取带偏移 ISO-8601 时间字符串中的 HH:mm，用于时段与排程展示。
 */
export function formatTimeHM(isoDateTime?: string): string {
  if (!isoDateTime) return '--:--'
  const match = isoDateTime.match(/T(\d{2}:\d{2})/)
  return match ? match[1] : isoDateTime
}

/**
 * 提取带偏移 ISO-8601 时间字符串中的 HH:mm:ss，用于 KDS 服务端时钟与开工时刻。
 */
export function formatTimeHMS(isoDateTime?: string): string {
  if (!isoDateTime) return '--:--:--'
  const match = isoDateTime.match(/T(\d{2}:\d{2}:\d{2})/)
  return match ? match[1] : isoDateTime
}

/**
 * 提取 ISO-8601 时间字符串中的 YYYY-MM-DD HH:mm。
 */
export function formatDateTimeHM(isoDateTime?: string): string {
  if (!isoDateTime) return '--'
  const match = isoDateTime.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/)
  return match ? `${match[1]} ${match[2]}` : isoDateTime
}

/**
 * 计算两个带偏移 ISO-8601 时间之间的分钟差（至少为 0），用于 KDS 等待/制作时长显示。
 */
export function diffMinutes(fromIso?: string, toIso?: string): number {
  if (!fromIso || !toIso) return 0
  const fromMs = Date.parse(fromIso)
  const toMs = Date.parse(toIso)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0
  return Math.max(0, Math.floor((toMs - fromMs) / 60000))
}

export const ORDER_STATE_LABELS: Record<OrderState, string> = {
  PENDING_PAYMENT: '待支付',
  PENDING_PREP: '待备餐',
  PREPARING: '备餐中',
  READY: '待取餐',
  PICKED_UP: '已领取',
  CANCELLED: '已取消',
}

export const BATCH_STATE_LABELS: Record<BatchState, string> = {
  PLANNED: '已排程',
  STARTED: '制作中',
  CLOSED: '已关闭',
}

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  WECHAT: '微信支付 H5',
  ALIPAY: '支付宝手机网站',
}

export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  CREATED: '已创建',
  PENDING: '支付中',
  SUCCEEDED: '已入账',
  CLOSED: '已关闭',
  FAILED: '支付失败',
  UNKNOWN: '状态待查',
}

export const REFUND_STATE_LABELS: Record<RefundState, string> = {
  PENDING: '退款处理中',
  SUCCEEDED: '退款成功',
  FAILED: '退款失败',
}

export const ROLE_LABELS: Record<Role, string> = {
  STUDENT: '学生',
  STAFF: '档口工作人员',
  ADMIN: '平台管理员',
}

export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  USER: '本人主动取消',
  EXPIRED: '预留超时自动释放',
}

export const ERROR_REASON_LABELS: Record<ErrorReason, string> = {
  INVALID_INPUT: '请求参数无效',
  LOGIN_REQUIRED: '请先登录账号',
  SCOPE_DENIED: '当前账号无权访问该资源',
  NOT_FOUND: '资源不存在或不可见',
  MENU_UNAVAILABLE: '菜品已停售或制作规格已停用',
  MENU_SHORTAGE: '菜品当日剩余份数不足',
  SLOT_CHANGED: '所选取餐时段起止时间已变更，请重新选择',
  SLOT_UNAVAILABLE: '所选取餐时段已停用或已到取餐起点',
  SLOT_FULL: '当前取餐时段已约满',
  NO_PLAN: '当前时段工位排程已满',
  PRICE_CHANGED: '菜品价格已变化，请重新确认',
  STATE_CHANGED: '状态已更新，请刷新后重试',
  BATCH_HAS_HELD: '批次含待支付预留，暂不可提前开工',
  KEY_REUSED: '幂等键重复但请求内容不一致',
  RESOURCE_BUSY: '系统繁忙，本次操作已安全回滚，请重试',
  PAYMENT_PENDING: '存在未决支付尝试，请先核实结果',
  CHANNEL_UNAVAILABLE: '支付渠道暂不可用',
  PICKUP_INVALID: '取餐码无效或不可核销',
  VERSION_CONFLICT: '数据版本已冲突，请刷新后重试',
}

/** 校验上海同日整分钟 ISO-8601 时间（秒必须为 00，偏移必须为 +08:00） */
export const SHANGHAI_WHOLE_MINUTE_RE =
  /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:00\+08:00$/

/** 校验十进制正 BIGINT 字符串 ID（不带前导零） */
export const POSITIVE_BIGINT_ID_RE = /^[1-9][0-9]{0,18}$/

export function isWholeMinuteShanghai(value: string): boolean {
  return SHANGHAI_WHOLE_MINUTE_RE.test(value)
}

/** 根据供餐日与 HH:mm 组装上海整分钟时间字符串 */
export function buildShanghaiMinuteIso(serviceDate: string, hhmm: string): string {
  const trimmed = hhmm.trim()
  if (/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(trimmed)) {
    return `${serviceDate}T${trimmed}:00+08:00`
  }
  return `${serviceDate}T${trimmed}+08:00`
}

/** 格式化剩余倒计时（毫米级截止时刻 vs 当前时间戳），返回 mm:ss 及是否已到期 */
export function getCountdownState(
  holdUntil?: string,
  nowMs = Date.now(),
): { expired: boolean; remainingSec: number; label: string } {
  if (!holdUntil) {
    return { expired: false, remainingSec: 0, label: '--:--' }
  }
  const targetMs = Date.parse(holdUntil)
  if (!Number.isFinite(targetMs)) {
    return { expired: false, remainingSec: 0, label: '--:--' }
  }
  const diffMs = targetMs - nowMs
  if (diffMs <= 0) {
    return { expired: true, remainingSec: 0, label: '00:00' }
  }
  const remainingSec = Math.ceil(diffMs / 1000)
  const mins = Math.floor(remainingSec / 60)
  const secs = remainingSec % 60
  return {
    expired: false,
    remainingSec,
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
  }
}

/** 将时间戳格式化为 Asia/Shanghai 事件时间（YYYY-MM-DDTHH:mm:ss+08:00） */
export function formatShanghaiEventIso(ms: number): string {
  const d = new Date(ms + 8 * 3600 * 1000)
  const y = d.getUTCFullYear()
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0')
  const da = String(d.getUTCDate()).padStart(2, '0')
  const h = String(d.getUTCHours()).padStart(2, '0')
  const mi = String(d.getUTCMinutes()).padStart(2, '0')
  const s = String(d.getUTCSeconds()).padStart(2, '0')
  return `${y}-${mo}-${da}T${h}:${mi}:${s}+08:00`
}

export function getErrorReasonLabel(reason?: string): string {
  if (!reason) return '请求失败'
  return ERROR_REASON_LABELS[reason as ErrorReason] ?? reason
}

/**
 * 生成写操作幂等键；同一业务动作重试时由调用方保留并复用同一个键。
 */
export function createIdempotencyKey(prefix = 'cmd'): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now()}-${rand}`
}
