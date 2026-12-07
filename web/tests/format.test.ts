import { describe, expect, it } from 'vitest'
import {
  formatFenToYuan,
  formatTimeHM,
  formatTimeHMS,
  getErrorReasonLabel,
  ORDER_STATE_LABELS,
} from '@/utils/format'

describe('format utilities', () => {
  it('formats integer fen to yuan accurately without float drift', () => {
    expect(formatFenToYuan(2400)).toBe('¥24.00')
    expect(formatFenToYuan(2400, false)).toBe('24.00')
    expect(formatFenToYuan(5)).toBe('¥0.05')
    expect(formatFenToYuan(0)).toBe('¥0.00')
    expect(formatFenToYuan(-1205)).toBe('-¥12.05')
  })

  it('extracts Asia/Shanghai ISO-8601 time strings', () => {
    expect(formatTimeHM('2026-12-07T12:00:00+08:00')).toBe('12:00')
    expect(formatTimeHMS('2026-12-07T11:55:20+08:00')).toBe('11:55:20')
  })

  it('maps contract states and error reasons to Chinese labels', () => {
    expect(ORDER_STATE_LABELS.PENDING_PAYMENT).toBe('待支付')
    expect(getErrorReasonLabel('NO_PLAN')).toContain('工位排程')
    expect(getErrorReasonLabel('BATCH_HAS_HELD')).toContain('待支付预留')
  })
})
