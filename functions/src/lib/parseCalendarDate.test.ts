import { describe, expect, it } from 'vitest'
import { parseCalendarDate } from './parseCalendarDate.js'

describe('parseCalendarDate', () => {
  it('parses a valid date at UTC midnight', () => {
    const date = parseCalendarDate('2026-02-15')
    expect(date.toISOString()).toBe('2026-02-15T00:00:00.000Z')
  })

  it('parses the last day of a leap-year February', () => {
    const date = parseCalendarDate('2024-02-29')
    expect(date.toISOString()).toBe('2024-02-29T00:00:00.000Z')
  })

  it('rejects a nonexistent calendar date (Feb 30) instead of rolling it over', () => {
    expect(() => parseCalendarDate('2026-02-30')).toThrow(/not a valid calendar date/)
  })

  it('rejects Feb 29 on a non-leap year', () => {
    expect(() => parseCalendarDate('2026-02-29')).toThrow(/not a valid calendar date/)
  })

  it('rejects a malformed date string', () => {
    expect(() => parseCalendarDate('13/7')).toThrow(/YYYY-MM-DD/)
  })

  it('rejects a non-string value', () => {
    expect(() => parseCalendarDate(undefined)).toThrow(/YYYY-MM-DD/)
    expect(() => parseCalendarDate(12345)).toThrow(/YYYY-MM-DD/)
  })

  it('rejects month 13', () => {
    expect(() => parseCalendarDate('2026-13-01')).toThrow(/not a valid calendar date/)
  })

  it('rejects day 00', () => {
    expect(() => parseCalendarDate('2026-05-00')).toThrow(/not a valid calendar date/)
  })
})
