import type { Cents, DonorStatus, Payment, PaymentMethod, SalesOrderStatus, SkuKind, StockItemStatus } from '../types'
import { cents } from '../types'
import { orderPayments } from '../pos/orderPayments'

// ---------------------------------------------------------------------------
// Donor ROI by model — docs/SCHEMA.md §7.
//
// Pooled across donors, not averaged per-donor: Σ soldPrice of every sold
// child ÷ Σ donorCost, for all torn-down donors of that model. Averaging
// per-donor ratios would let one cheap donor with a lucky sale skew the
// model's number; pooling weights by dollars, which is what should drive a
// buying decision. A donor has no "children" until it's torn down, so
// intact/resoldWhole donors never enter this metric.
// ---------------------------------------------------------------------------

export interface DonorRoiInput {
  id: string
  model: string
  status: DonorStatus
  purchaseCost: Cents
}

export interface StockItemForRoi {
  donorId: string | null
  status: StockItemStatus
  soldPrice: Cents | null
}

export interface DonorRoiRow {
  donorId: string
  model: string
  donorCost: Cents
  soldRevenue: Cents
  roi: number | null
  soldParts: number
  totalParts: number
}

export interface ModelRoiRow {
  model: string
  donorCount: number
  totalDonorCost: Cents
  totalSoldRevenue: Cents
  roi: number | null
  soldParts: number
  totalParts: number
}

export interface DonorRoiReport {
  byDonor: DonorRoiRow[]
  byModel: ModelRoiRow[]
}

function sortByRoiDesc<T extends { roi: number | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (b.roi ?? -Infinity) - (a.roi ?? -Infinity))
}

export function donorRoiByModel(donors: DonorRoiInput[], stockItems: StockItemForRoi[]): DonorRoiReport {
  const childrenByDonor = new Map<string, StockItemForRoi[]>()
  for (const item of stockItems) {
    if (!item.donorId) continue
    const list = childrenByDonor.get(item.donorId) ?? []
    list.push(item)
    childrenByDonor.set(item.donorId, list)
  }

  const byDonor: DonorRoiRow[] = donors
    .filter((donor) => donor.status === 'tornDown')
    .map((donor) => {
      const children = childrenByDonor.get(donor.id) ?? []
      const soldChildren = children.filter((child) => child.status === 'sold')
      const soldRevenue = cents(soldChildren.reduce((sum, child) => sum + (child.soldPrice ?? 0), 0))
      return {
        donorId: donor.id,
        model: donor.model,
        donorCost: donor.purchaseCost,
        soldRevenue,
        roi: donor.purchaseCost > 0 ? soldRevenue / donor.purchaseCost : null,
        soldParts: soldChildren.length,
        totalParts: children.length,
      }
    })

  const totalsByModel = new Map<
    string,
    { donorCount: number; totalDonorCost: number; totalSoldRevenue: number; soldParts: number; totalParts: number }
  >()
  for (const row of byDonor) {
    const totals = totalsByModel.get(row.model) ?? {
      donorCount: 0,
      totalDonorCost: 0,
      totalSoldRevenue: 0,
      soldParts: 0,
      totalParts: 0,
    }
    totals.donorCount += 1
    totals.totalDonorCost += row.donorCost
    totals.totalSoldRevenue += row.soldRevenue
    totals.soldParts += row.soldParts
    totals.totalParts += row.totalParts
    totalsByModel.set(row.model, totals)
  }

  const byModel: ModelRoiRow[] = Array.from(totalsByModel.entries()).map(([model, totals]) => ({
    model,
    donorCount: totals.donorCount,
    totalDonorCost: cents(totals.totalDonorCost),
    totalSoldRevenue: cents(totals.totalSoldRevenue),
    roi: totals.totalDonorCost > 0 ? totals.totalSoldRevenue / totals.totalDonorCost : null,
    soldParts: totals.soldParts,
    totalParts: totals.totalParts,
  }))

  return {
    byDonor: sortByRoiDesc(byDonor),
    byModel: sortByRoiDesc(byModel),
  }
}

// ---------------------------------------------------------------------------
// Margin per SKU — docs/SCHEMA.md §7/§13. soldPrice - allocatedCost, grouped
// by skuCode, over `sold` items. `inStockCount` rides alongside so a great
// margin on a couple of sales with a pile still unsold reads as the partial
// result it is.
//
// A returned item that got *restocked* (status back to 'inStock') is meant
// to just fall out of the sold set here — the sale is void, and it's
// sellable again, correctly counted in inStockCount instead. A returned
// item that got *written off* is different: `status: 'returned'` with
// `soldPrice` kept as history (processReturn.ts) marks a unit that was
// sold, refunded via its credit note, and never recovered — the allocated
// cost is a real, permanent loss with zero revenue. Folding that into
// totalCost with $0 revenue is what keeps a SKU with heavy DOA from just
// quietly losing its bad sales and looking clean.
// ---------------------------------------------------------------------------

export interface StockItemForMargin {
  itemId: string
  skuCode: string
  status: StockItemStatus
  soldPrice: Cents | null
  allocatedCost: Cents
}

export interface SkuMarginRow {
  skuCode: string
  /** 'part' for every serialized row (marginBySku); a bulk row's own sku.kind, defaulting to 'part' when missing — same "missing kind reads as part" convention as everywhere else (docs/SCHEMA.md §1). */
  kind: SkuKind
  soldCount: number
  inStockCount: number
  /** Sold, then returned and written off — never restocked, never recovered. */
  returnedCount: number
  totalRevenue: Cents
  totalCost: Cents
  totalMargin: Cents
  /** totalMargin minus each sold item's/bulk line's share of its order's sale costs (docs/SCHEMA.md §20) — see netCostSharesByLine. Null when no cost-share data was supplied, so a caller that hasn't wired up order costs yet renders unchanged rather than showing a misleading $0 everywhere. */
  totalNetMargin: Cents | null
  avgMargin: Cents | null
  marginPct: number | null
}

export function marginBySku(
  stockItems: StockItemForMargin[],
  netCostShareByItemId?: Map<string, Cents>,
): SkuMarginRow[] {
  const bySku = new Map<string, StockItemForMargin[]>()
  for (const item of stockItems) {
    const list = bySku.get(item.skuCode) ?? []
    list.push(item)
    bySku.set(item.skuCode, list)
  }

  const rows: SkuMarginRow[] = Array.from(bySku.entries()).map(([skuCode, items]) => {
    const sold = items.filter((item) => item.status === 'sold')
    const inStockCount = items.filter((item) => item.status === 'inStock').length
    const writtenOffReturns = items.filter((item) => item.status === 'returned' && item.soldPrice != null)

    const totalRevenue = cents(sold.reduce((sum, item) => sum + (item.soldPrice ?? 0), 0))
    const soldCost = sold.reduce((sum, item) => sum + item.allocatedCost, 0)
    const writtenOffCost = writtenOffReturns.reduce((sum, item) => sum + item.allocatedCost, 0)
    const totalCost = cents(soldCost + writtenOffCost)
    const totalMargin = cents(totalRevenue - totalCost)
    const totalNetMargin = netCostShareByItemId
      ? cents(totalMargin - sold.reduce((sum, item) => sum + (netCostShareByItemId.get(item.itemId) ?? 0), 0))
      : null

    return {
      skuCode,
      kind: 'part',
      soldCount: sold.length,
      inStockCount,
      returnedCount: writtenOffReturns.length,
      totalRevenue,
      totalCost,
      totalMargin,
      totalNetMargin,
      avgMargin: sold.length > 0 ? cents(totalMargin / sold.length) : null,
      marginPct: totalRevenue > 0 ? totalMargin / totalRevenue : null,
    }
  })

  return rows.sort((a, b) => b.totalMargin - a.totalMargin)
}

// ---------------------------------------------------------------------------
// Net cost shares — docs/SCHEMA.md §20. Every order line's share of its own
// order's sale costs (salesOrders/{orderId}/costs — shipping, courier,
// payment fees), split proportionally to that line's own total
// (unitPrice × qty) relative to every other line on the order — serialized
// *and* bulk alike, so an order's costs never land only on whichever line
// happens to have an itemId. Shares always sum to exactly that order's
// total cost. Never stored (CLAUDE.md rule 4) — recomputed by marginBySku's
// (and bulkMarginBySku's) caller every time the report runs, so a cost
// entry added after the fact is picked up automatically next render.
//
// A serialized line's share is keyed by its itemId, as before. A bulk line
// has no itemId — and, since a sale-discount split (applyDiscounts.ts,
// docs/SCHEMA.md §21) can give one order two lines with the *same*
// skuCode, skuCode alone isn't a unique key either. Keyed instead by
// `${orderId}#${lineIndex}`, the index taken over the order's full `lines`
// array (serialized and bulk mixed, in their original order) so the same
// indexing is used both here and wherever a share is later looked up.
// ---------------------------------------------------------------------------

export interface OrderLineForCostShare {
  itemId?: string
  skuCode: string
  unitPrice: Cents
  unitCost: Cents
  qty: number
}

export interface SalesOrderForCostShare {
  orderId: string
  lines: OrderLineForCostShare[]
}

export interface OrderCostForShare {
  orderId: string
  amountCAD: Cents
}

// Same floor-division-plus-remainder-to-largest-weight shape as
// functions/src/lib/proportionalSplit.ts — duplicated rather than shared,
// since the frontend bundle and the functions codebase are deployed
// independently (see types.ts's Cents duplication note).
export function splitProportionally(totalCents: number, weights: number[]): number[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  if (totalWeight === 0) {
    return weights.map(() => 0)
  }
  const total = BigInt(totalCents)
  const totalWeightBig = BigInt(totalWeight)
  const shares = weights.map((w) => Number((total * BigInt(w)) / totalWeightBig))
  const allocatedSoFar = shares.reduce((sum, s) => sum + s, 0)
  const remainder = totalCents - allocatedSoFar

  let highestIndex = 0
  for (let i = 1; i < weights.length; i++) {
    if (weights[i] > weights[highestIndex]) highestIndex = i
  }
  shares[highestIndex] += remainder
  return shares
}

/**
 * Every line's share of its order's sale costs, keyed `${orderId}#${lineIndex}`
 * for every line (serialized and bulk alike) — the one place the split
 * happens. netCostSharesByLine re-keys these for its readers; the Profit
 * reports (profit.ts) read them as-is, since an itemId can appear on two
 * orders (sold, restocked, resold) and must not overwrite itself.
 */
export function costSharesByOrderLine(
  orders: { orderId: string; lines: { unitPrice: Cents; qty: number }[] }[],
  costs: OrderCostForShare[],
): Map<string, Cents> {
  const totalCostByOrder = new Map<string, number>()
  for (const cost of costs) {
    totalCostByOrder.set(cost.orderId, (totalCostByOrder.get(cost.orderId) ?? 0) + cost.amountCAD)
  }

  const shares = new Map<string, Cents>()
  for (const order of orders) {
    const totalCost = totalCostByOrder.get(order.orderId)
    if (!totalCost) continue // no costs recorded for this order — nothing to split
    if (order.lines.length === 0) continue

    const weights = order.lines.map((line) => line.unitPrice * line.qty)
    const splitShares = splitProportionally(totalCost, weights)
    order.lines.forEach((_, i) => shares.set(`${order.orderId}#${i}`, cents(splitShares[i])))
  }
  return shares
}

export function netCostSharesByLine(
  orders: SalesOrderForCostShare[],
  costs: OrderCostForShare[],
): Map<string, Cents> {
  const byLine = costSharesByOrderLine(orders, costs)
  const shares = new Map<string, Cents>()
  for (const order of orders) {
    order.lines.forEach((line, i) => {
      const share = byLine.get(`${order.orderId}#${i}`)
      if (share == null) return
      shares.set(line.itemId ?? `${order.orderId}#${i}`, share)
    })
  }
  return shares
}

// ---------------------------------------------------------------------------
// Bulk margin — docs/SCHEMA.md §4/§20. marginBySku reads stockItems, which
// only exist for serialized parts; a bulk SKU (every accessory, aftermarket
// parts sold by qty) has no equivalent per-unit record, so it needs its own
// pass over confirmed orders' bulk lines directly, with returns applied
// explicitly (there's no per-unit `status` field to fold them into).
//
// Returns are handled exactly like marginBySku handles them for a
// serialized item: a RESTOCK return fully voids that qty — no revenue, no
// cost, as if it had never sold. A WRITE-OFF return zeroes only the
// revenue; the cost stays, a permanent loss. Only realized orders
// (confirmed/shipped/paid — a quote never happened, a cancelled order never
// did either) count toward either revenue or cost.
//
// The net cost share subtracted is each bulk line's *full* share from
// netCostSharesByLine, not reduced for a later return — the order's
// shipping/courier/payment fees were genuinely spent at the time of sale
// regardless of what happened to the goods afterward, the same way a
// serialized item's allocatedCost is never un-spent by a return.
// ---------------------------------------------------------------------------

export interface SalesOrderForBulkMargin {
  orderId: string
  status: SalesOrderStatus
  lines: OrderLineForCostShare[]
}

export interface ReturnLineForBulkMargin {
  skuCode: string
  itemId?: string
  qty: number
  disposition: 'restock' | 'writeOff'
  unitPrice: Cents
  unitCost: Cents
}

export interface ReturnForBulkMargin {
  lines: ReturnLineForBulkMargin[]
}

export interface SkuKindInput {
  skuCode: string
  kind?: SkuKind
}

export function bulkMarginBySku(
  orders: SalesOrderForBulkMargin[],
  returns: ReturnForBulkMargin[],
  skus: SkuKindInput[],
  netCostShareByLine?: Map<string, Cents>,
): SkuMarginRow[] {
  const kindBySku = new Map(skus.map((sku) => [sku.skuCode, sku.kind ?? 'part']))

  interface Gross {
    qty: number
    revenue: number
    cost: number
    netShare: number
  }
  const grossBySku = new Map<string, Gross>()
  function gross(skuCode: string): Gross {
    const existing = grossBySku.get(skuCode)
    if (existing) return existing
    const fresh: Gross = { qty: 0, revenue: 0, cost: 0, netShare: 0 }
    grossBySku.set(skuCode, fresh)
    return fresh
  }

  for (const order of orders) {
    if (!(REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue
    order.lines.forEach((line, i) => {
      if (line.itemId != null) return // serialized — marginBySku's territory
      const g = gross(line.skuCode)
      g.qty += line.qty
      g.revenue += line.unitPrice * line.qty
      g.cost += line.unitCost * line.qty
      if (netCostShareByLine) {
        g.netShare += netCostShareByLine.get(`${order.orderId}#${i}`) ?? 0
      }
    })
  }

  interface ReturnTotals {
    qty: number
    revenue: number
    cost: number
  }
  const restockedBySku = new Map<string, ReturnTotals>()
  const writtenOffBySku = new Map<string, ReturnTotals>()
  function bump(map: Map<string, ReturnTotals>, skuCode: string, line: ReturnLineForBulkMargin) {
    const existing = map.get(skuCode) ?? { qty: 0, revenue: 0, cost: 0 }
    existing.qty += line.qty
    existing.revenue += line.unitPrice * line.qty
    existing.cost += line.unitCost * line.qty
    map.set(skuCode, existing)
  }
  for (const ret of returns) {
    for (const line of ret.lines) {
      if (line.itemId != null) continue // serialized return — not this function's concern
      bump(line.disposition === 'restock' ? restockedBySku : writtenOffBySku, line.skuCode, line)
    }
  }

  const rows: SkuMarginRow[] = Array.from(grossBySku.entries()).map(([skuCode, g]) => {
    const restocked = restockedBySku.get(skuCode) ?? { qty: 0, revenue: 0, cost: 0 }
    const writtenOff = writtenOffBySku.get(skuCode) ?? { qty: 0, revenue: 0, cost: 0 }

    const soldQty = g.qty - restocked.qty - writtenOff.qty
    const totalRevenue = cents(g.revenue - restocked.revenue - writtenOff.revenue)
    const totalCost = cents(g.cost - restocked.cost) // written-off cost stays — a permanent loss
    const totalMargin = cents(totalRevenue - totalCost)
    const totalNetMargin = netCostShareByLine ? cents(totalMargin - g.netShare) : null

    return {
      skuCode,
      kind: kindBySku.get(skuCode) ?? 'part',
      soldCount: soldQty,
      inStockCount: 0,
      returnedCount: writtenOff.qty,
      totalRevenue,
      totalCost,
      totalMargin,
      totalNetMargin,
      avgMargin: soldQty > 0 ? cents(totalMargin / soldQty) : null,
      marginPct: totalRevenue > 0 ? totalMargin / totalRevenue : null,
    }
  })

  return rows.sort((a, b) => b.totalMargin - a.totalMargin)
}

// ---------------------------------------------------------------------------
// Yield (scrap) rate by model — docs/SCHEMA.md §7. scrapped ÷ total items
// created, by model. stockItems don't carry `model` themselves, so it's
// joined via skuCode -> skus.model. A notHarvested part never got a
// stockItem, so it's correctly outside "total created."
// ---------------------------------------------------------------------------

export interface StockItemForYield {
  skuCode: string
  status: StockItemStatus
}

export interface SkuModelInput {
  skuCode: string
  /** Part only — an accessory SKU has none, and is already excluded here since it never produces a stockItem in the first place. */
  model?: string
}

export interface YieldRow {
  model: string
  totalCreated: number
  scrapped: number
  scrapRate: number | null
}

export function yieldRateByModel(stockItems: StockItemForYield[], skus: SkuModelInput[]): YieldRow[] {
  const modelBySkuCode = new Map(skus.map((sku) => [sku.skuCode, sku.model]))

  const totalsByModel = new Map<string, { totalCreated: number; scrapped: number }>()
  for (const item of stockItems) {
    const model = modelBySkuCode.get(item.skuCode)
    if (!model) continue
    const totals = totalsByModel.get(model) ?? { totalCreated: 0, scrapped: 0 }
    totals.totalCreated += 1
    if (item.status === 'scrapped') totals.scrapped += 1
    totalsByModel.set(model, totals)
  }

  const rows: YieldRow[] = Array.from(totalsByModel.entries()).map(([model, totals]) => ({
    model,
    totalCreated: totals.totalCreated,
    scrapped: totals.scrapped,
    scrapRate: totals.totalCreated > 0 ? totals.scrapped / totals.totalCreated : null,
  }))

  return rows.sort((a, b) => (b.scrapRate ?? -Infinity) - (a.scrapRate ?? -Infinity))
}

// ---------------------------------------------------------------------------
// Aging — docs/SCHEMA.md §7. Days since createdAt where status = inStock,
// bucketed, plus the oldest items outright. `now` is a parameter (not
// Date.now() read internally) so this stays a pure, deterministically
// testable function.
// ---------------------------------------------------------------------------

export interface TimestampLike {
  toDate(): Date
}

export interface StockItemForAging {
  itemId: string
  skuCode: string
  status: StockItemStatus
  createdAt: TimestampLike
  allocatedCost: Cents
}

export type AgingBucketLabel = '0-30' | '31-60' | '61-90' | '90+'

const BUCKET_LABELS: readonly AgingBucketLabel[] = ['0-30', '31-60', '61-90', '90+']
const DAY_MS = 1000 * 60 * 60 * 24

function bucketFor(days: number): AgingBucketLabel {
  if (days <= 30) return '0-30'
  if (days <= 60) return '31-60'
  if (days <= 90) return '61-90'
  return '90+'
}

export interface AgingBucketRow {
  bucket: AgingBucketLabel
  count: number
  totalValue: Cents
}

export interface AgingOldestRow {
  itemId: string
  skuCode: string
  days: number
  allocatedCost: Cents
}

export interface AgingReportData {
  buckets: AgingBucketRow[]
  oldest: AgingOldestRow[]
}

export function agingBuckets(stockItems: StockItemForAging[], now: Date, oldestLimit = 10): AgingReportData {
  const inStockWithDays = stockItems
    .filter((item) => item.status === 'inStock')
    .map((item) => ({
      item,
      // Clamp negative ages (a createdAt in the future, e.g. clock skew) to 0
      // rather than let them land in a nonsensical bucket.
      days: Math.max(0, Math.floor((now.getTime() - item.createdAt.toDate().getTime()) / DAY_MS)),
    }))

  const bucketTotals = new Map<AgingBucketLabel, { count: number; totalValue: number }>(
    BUCKET_LABELS.map((label) => [label, { count: 0, totalValue: 0 }]),
  )
  for (const { item, days } of inStockWithDays) {
    const totals = bucketTotals.get(bucketFor(days))!
    totals.count += 1
    totals.totalValue += item.allocatedCost
  }

  const buckets: AgingBucketRow[] = BUCKET_LABELS.map((label) => {
    const totals = bucketTotals.get(label)!
    return { bucket: label, count: totals.count, totalValue: cents(totals.totalValue) }
  })

  const oldest: AgingOldestRow[] = [...inStockWithDays]
    .sort((a, b) => b.days - a.days)
    .slice(0, oldestLimit)
    .map(({ item, days }) => ({
      itemId: item.itemId,
      skuCode: item.skuCode,
      days,
      allocatedCost: item.allocatedCost,
    }))

  return { buckets, oldest }
}

// ---------------------------------------------------------------------------
// Buyer revenue — docs/SCHEMA.md §7. salesOrders grouped by buyerId. A
// `quoted` order is a pending reservation, not revenue yet, so only
// confirmed/shipped/paid orders count.
// ---------------------------------------------------------------------------

export interface SalesOrderForRevenue {
  buyerId: string
  total: Cents
  status: SalesOrderStatus
}

export interface BuyerInput {
  buyerId: string
  name: string
}

export interface BuyerRevenueRow {
  buyerId: string
  buyerName: string
  orderCount: number
  totalRevenue: Cents
}

const REALIZED_ORDER_STATUSES: readonly SalesOrderStatus[] = ['confirmed', 'shipped', 'paid']

export function buyerRevenue(salesOrders: SalesOrderForRevenue[], buyers: BuyerInput[]): BuyerRevenueRow[] {
  const nameByBuyerId = new Map(buyers.map((buyer) => [buyer.buyerId, buyer.name]))

  const totalsByBuyer = new Map<string, { orderCount: number; totalRevenue: number }>()
  for (const order of salesOrders) {
    if (!(REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue
    const totals = totalsByBuyer.get(order.buyerId) ?? { orderCount: 0, totalRevenue: 0 }
    totals.orderCount += 1
    totals.totalRevenue += order.total
    totalsByBuyer.set(order.buyerId, totals)
  }

  const rows: BuyerRevenueRow[] = Array.from(totalsByBuyer.entries()).map(([buyerId, totals]) => ({
    buyerId,
    buyerName: nameByBuyerId.get(buyerId) ?? buyerId,
    orderCount: totals.orderCount,
    totalRevenue: cents(totals.totalRevenue),
  }))

  return rows.sort((a, b) => b.totalRevenue - a.totalRevenue)
}

// ---------------------------------------------------------------------------
// Sales summary by payment method — docs/SCHEMA.md §16. Groups realized
// orders (same confirmed/shipped/paid filter as buyerRevenue) over a date
// range by how they were paid — cash/card/eTransfer straight off
// `paymentMethod`, plus a synthetic 'account' bucket for a null
// paymentMethod (an on-account wholesale order, never a cash-register
// payment — docs/SCHEMA.md §3).
//
// Grouped by `confirmedAt`, not `createdAt` — a wholesale quote can sit for
// days before it's confirmed, so `createdAt` would misattribute the sale to
// the day it was *quoted* rather than the day it actually happened.
// `confirmedAt` is null for a still-quoted order, which the realized-status
// filter already excludes, but it's checked explicitly for the pathological
// case of a mid-migration doc with a realized status and no confirmedAt.
// ---------------------------------------------------------------------------

export type PaymentMethodBucket = 'cash' | 'card' | 'eTransfer' | 'account'

const PAYMENT_METHOD_BUCKETS: readonly PaymentMethodBucket[] = ['cash', 'card', 'eTransfer', 'account']

export interface SalesOrderForSummary {
  paymentMethod: PaymentMethod | null
  /** docs/SCHEMA.md §21 — read through orderPayments(), never directly: an old order has none. */
  payments?: Payment[]
  confirmedAt: TimestampLike | null
  subtotal: Cents
  tax: Cents
  total: Cents
  status: SalesOrderStatus
}

export interface PaymentMethodSummaryRow {
  method: PaymentMethodBucket
  orderCount: number
  subtotal: Cents
  tax: Cents
  total: Cents
}

export interface SalesSummaryTotals {
  orderCount: number
  subtotal: Cents
  tax: Cents
  total: Cents
}

export interface SalesSummaryReport {
  byMethod: PaymentMethodSummaryRow[]
  grandTotal: SalesSummaryTotals
}

/** `range` is inclusive at both ends — the caller is responsible for setting `to` to the end of its last day if the range is meant to cover whole days. */
export function salesSummaryByPaymentMethod(
  salesOrders: SalesOrderForSummary[],
  range: { from: Date; to: Date },
): SalesSummaryReport {
  const totals = new Map<PaymentMethodBucket, { orderCount: number; subtotal: number; tax: number; total: number }>(
    PAYMENT_METHOD_BUCKETS.map((method) => [method, { orderCount: 0, subtotal: 0, tax: 0, total: 0 }]),
  )

  const fromMs = range.from.getTime()
  const toMs = range.to.getTime()

  for (const order of salesOrders) {
    if (!(REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue
    if (!order.confirmedAt) continue
    const confirmedAtMs = order.confirmedAt.toDate().getTime()
    if (confirmedAtMs < fromMs || confirmedAtMs > toMs) continue

    // docs/SCHEMA.md §21 — bucketed by payment, not by order: a split sale
    // contributes one entry (and its own share of orderCount) to each
    // method it actually paid with. subtotal/tax have no natural per-
    // payment split of their own, so they're prorated across this order's
    // own payments by amount (splitProportionally, same shape as
    // netCostSharesByLine above) — each order's own shares always sum back
    // to exactly its own subtotal/tax, so nothing drifts in aggregate.
    const payments = orderPayments({ payments: order.payments, paymentMethod: order.paymentMethod, total: order.total })
    if (payments.length === 0) {
      const row = totals.get('account')!
      row.orderCount += 1
      row.subtotal += order.subtotal
      row.tax += order.tax
      row.total += order.total
      continue
    }

    const amounts = payments.map((p) => p.amount)
    const subtotalShares = splitProportionally(order.subtotal, amounts)
    const taxShares = splitProportionally(order.tax, amounts)
    payments.forEach((payment, i) => {
      const row = totals.get(payment.method)!
      row.orderCount += 1
      row.subtotal += subtotalShares[i]
      row.tax += taxShares[i]
      row.total += payment.amount
    })
  }

  const byMethod: PaymentMethodSummaryRow[] = PAYMENT_METHOD_BUCKETS.map((method) => {
    const t = totals.get(method)!
    return { method, orderCount: t.orderCount, subtotal: cents(t.subtotal), tax: cents(t.tax), total: cents(t.total) }
  })

  const grandTotal: SalesSummaryTotals = byMethod.reduce(
    (sum, row) => ({
      orderCount: sum.orderCount + row.orderCount,
      subtotal: cents(sum.subtotal + row.subtotal),
      tax: cents(sum.tax + row.tax),
      total: cents(sum.total + row.total),
    }),
    { orderCount: 0, subtotal: cents(0), tax: cents(0), total: cents(0) },
  )

  return { byMethod, grandTotal }
}

// ---------------------------------------------------------------------------
// HST remittance report — docs/SCHEMA.md §17. What's owed to the CRA for a
// period: HST collected on realized sales, minus HST paid on purchases
// (input tax credits) from bulk receipts and recorded expenses. Broken down
// by both month and quarter, since a business can file either way.
//
// Period keys use the *local* calendar (not UTC) — this report is read by
// someone filing in their own timezone, and a sale confirmed late at night
// shouldn't fall into the wrong month just because UTC has already rolled
// over to the next day.
// ---------------------------------------------------------------------------

export interface SalesOrderForRemittance {
  status: SalesOrderStatus
  confirmedAt: TimestampLike | null
  tax: Cents
}

export interface PurchaseHstInput {
  at: TimestampLike
  hstPaidCAD: Cents
}

export interface RemittancePeriodRow {
  period: string
  hstCollected: Cents
  hstPaid: Cents
  netOwing: Cents
}

export interface HstRemittanceReport {
  byMonth: RemittancePeriodRow[]
  byQuarter: RemittancePeriodRow[]
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function quarterKey(date: Date): string {
  const quarter = Math.floor(date.getMonth() / 3) + 1
  return `${date.getFullYear()}-Q${quarter}`
}

interface PeriodTotals {
  collected: number
  paid: number
}

function bumpPeriod(totals: Map<string, PeriodTotals>, key: string, field: keyof PeriodTotals, amount: number): void {
  const t = totals.get(key) ?? { collected: 0, paid: 0 }
  t[field] += amount
  totals.set(key, t)
}

function periodRows(totals: Map<string, PeriodTotals>): RemittancePeriodRow[] {
  return Array.from(totals.entries())
    .map(([period, t]) => ({
      period,
      hstCollected: cents(t.collected),
      hstPaid: cents(t.paid),
      netOwing: cents(t.collected - t.paid),
    }))
    .sort((a, b) => a.period.localeCompare(b.period))
}

export function hstRemittanceReport(
  sales: SalesOrderForRemittance[],
  purchases: PurchaseHstInput[],
): HstRemittanceReport {
  const byMonthTotals = new Map<string, PeriodTotals>()
  const byQuarterTotals = new Map<string, PeriodTotals>()

  for (const order of sales) {
    if (!(REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status)) continue
    if (!order.confirmedAt) continue
    const date = order.confirmedAt.toDate()
    bumpPeriod(byMonthTotals, monthKey(date), 'collected', order.tax)
    bumpPeriod(byQuarterTotals, quarterKey(date), 'collected', order.tax)
  }

  for (const purchase of purchases) {
    const date = purchase.at.toDate()
    bumpPeriod(byMonthTotals, monthKey(date), 'paid', purchase.hstPaidCAD)
    bumpPeriod(byQuarterTotals, quarterKey(date), 'paid', purchase.hstPaidCAD)
  }

  return { byMonth: periodRows(byMonthTotals), byQuarter: periodRows(byQuarterTotals) }
}

// ---------------------------------------------------------------------------
// Adjustments report — docs/SCHEMA.md §15. Every stock correction (a
// cycle-count variance or a single-item status fix, adjustStock.ts) writes
// an 'adjust' stockMovements row; this just orders them for display —
// newest first, so "what was corrected, when, and why" reads chronologically.
// ---------------------------------------------------------------------------

export interface AdjustmentMovementInput {
  movementId: string
  at: TimestampLike
  skuCode: string | null
  itemId: string
  qty: number
  note: string
}

export interface AdjustmentRow {
  movementId: string
  at: Date
  skuCode: string
  itemId: string
  qty: number
  reason: string
}

export function adjustmentsReport(movements: AdjustmentMovementInput[]): AdjustmentRow[] {
  return movements
    .map((m) => ({
      movementId: m.movementId,
      at: m.at.toDate(),
      skuCode: m.skuCode ?? '',
      itemId: m.itemId,
      qty: m.qty,
      reason: m.note,
    }))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
}
