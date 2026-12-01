// Pure helpers behind Home's KPI strip: day buckets, the series each
// sparkline draws, and the polyline that draws it. No Firestore here —
// Home.tsx reads the docs and hands plain values in.

const DAY_MS = 24 * 60 * 60 * 1000

export interface DayBucket {
  /** Local midnight, inclusive. */
  fromMs: number
  /** Next local midnight, exclusive. */
  toMs: number
}

/** `days` local-calendar days ending with today, oldest first. */
export function dayBuckets(days: number, now: Date = new Date()): DayBucket[] {
  const out: DayBucket[] = []
  for (let i = days - 1; i >= 0; i--) {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1)
    out.push({ fromMs: from.getTime(), toMs: to.getTime() })
  }
  return out
}

function bucketIndex(buckets: DayBucket[], ms: number): number {
  for (let i = 0; i < buckets.length; i++) {
    if (ms >= buckets[i].fromMs && ms < buckets[i].toMs) return i
  }
  return -1
}

export interface SaleForSeries {
  confirmedAt: Date | null
  /** Cents. */
  total: number
}

/** Per-day Σ total and count of sales, oldest first. */
export function salesByDay(sales: SaleForSeries[], buckets: DayBucket[]): { totals: number[]; counts: number[] } {
  const totals = buckets.map(() => 0)
  const counts = buckets.map(() => 0)
  for (const sale of sales) {
    if (!sale.confirmedAt) continue
    const i = bucketIndex(buckets, sale.confirmedAt.getTime())
    if (i < 0) continue
    totals[i] += sale.total
    counts[i] += 1
  }
  return { totals, counts }
}

export interface MovementForSeries {
  at: Date
  qty: number
  /** Cents per unit. */
  unitCost: number
}

/**
 * Stock value at cost at the end of each day, oldest first, walked
 * backwards from today's known value through the ledger: each day's
 * Σ qty × unitCost is what that day changed. Anchored so the last point is
 * exactly `currentValue`.
 */
export function stockValueByDay(currentValue: number, movements: MovementForSeries[], buckets: DayBucket[]): number[] {
  const deltas = buckets.map(() => 0)
  for (const m of movements) {
    const i = bucketIndex(buckets, m.at.getTime())
    if (i >= 0) deltas[i] += m.qty * m.unitCost
  }
  const values = buckets.map(() => 0)
  let value = currentValue
  for (let i = buckets.length - 1; i >= 0; i--) {
    values[i] = value
    value -= deltas[i]
  }
  return values
}

export interface PhoneForSeries {
  purchaseDate: Date
  /** When it was torn down (or otherwise left 'intact'); null while still intact. */
  leftIntactAt: Date | null
}

/** How many phones were bought and still intact at the end of each day. */
export function intactByDay(phones: PhoneForSeries[], buckets: DayBucket[]): number[] {
  return buckets.map((b) =>
    phones.filter(
      (p) => p.purchaseDate.getTime() < b.toMs && (p.leftIntactAt == null || p.leftIntactAt.getTime() >= b.toMs),
    ).length,
  )
}

/** today vs a prior value as a percentage change; null when there's no prior to compare with. */
export function pctChange(current: number, prior: number): number | null {
  if (prior === 0) return null
  return ((current - prior) / Math.abs(prior)) * 100
}

/** SVG polyline points for a sparkline in a `width × height` box (2px inset top and bottom). */
export function sparkPoints(values: number[], width = 200, height = 28): string {
  if (values.length === 0) return ''
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min
  const step = values.length > 1 ? width / (values.length - 1) : 0
  return values
    .map((v, i) => {
      const y = span === 0 ? height / 2 : height - 2 - ((v - min) / span) * (height - 4)
      return `${Math.round(i * step * 10) / 10},${Math.round(y * 10) / 10}`
    })
    .join(' ')
}

export function greeting(now: Date = new Date()): string {
  const h = now.getHours()
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

export function daysAgo(date: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / DAY_MS))
}
