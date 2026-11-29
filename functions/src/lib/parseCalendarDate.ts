const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Parses a strict 'YYYY-MM-DD' calendar date, at UTC midnight.
 *
 * `new Date('2026-02-30')` silently rolls over to March 2 — not good
 * enough for user-entered dates like a purchase date, where a typo should
 * be rejected, not quietly reinterpreted. This re-checks the constructed
 * date's year/month/day against what was actually typed, so a nonexistent
 * calendar date (Feb 30) and a malformed one ('13/7') are both rejected,
 * and a valid one is stored as the date entered, not today.
 */
export function parseCalendarDate(value: unknown): Date {
  if (typeof value !== 'string') {
    throw new Error('date must be a string in YYYY-MM-DD format.')
  }
  const match = DATE_PATTERN.exec(value)
  if (!match) {
    throw new Error(`date must be in YYYY-MM-DD format: ${value}`)
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))

  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`${value} is not a valid calendar date.`)
  }

  return date
}
