import type {
  AccessoryCategory,
  Cents,
  DonorCondition,
  DonorSource,
  DonorStatus,
  PartType,
  ReturnDisposition,
  SalesOrderStatus,
  SkuKind,
  StockItemStatus,
} from '../types'
import { cents } from '../types'
import { costSharesByOrderLine } from './aggregations'

// ---------------------------------------------------------------------------
// Profit reports — docs/SCHEMA.md §23. The one place realized revenue, sale
// costs and profit are derived. Every Profit report (supplier, batch,
// phone, model × grade, local vs export) is a grouping of the rows this
// module returns; none of them computes revenue or cost its own way.
//
// Everything below is order-line based, not stockItem based: a part that
// sold, came back as a restock return and sold again shows up as two
// order lines, and only order lines + returns can tell those apart.
// stockItems only supply which phone a part came from, its current status,
// and its allocated cost (for "still on shelf").
//
// Returns, applied to the order line they came from (same as
// bulkMarginBySku, and to marginBySku's revenue treatment):
//   restock   — the refund comes off revenue and the unit's cost comes back
//               off the line's cost: the sale doesn't count, and the part is
//               back on the shelf (its stockItem is inStock again, so it
//               shows up in "still on shelf").
//   writeOff  — the refund comes off revenue; the unit's cost stays, a
//               permanent loss.
// A line's share of its order's shipping/courier/fees is never reduced by a
// later return — that money was genuinely spent when the order shipped
// (bulkMarginBySku's rule). That also keeps Σ shares == Σ order costs
// exactly, which reconcileProfit asserts.
//
// Money is always the CAD figure stored at confirm (unitPrice/unitCost on
// the line, unitPrice on the return line, amountCAD on the cost) — a USD
// sale is never re-converted here.
// ---------------------------------------------------------------------------

export const REALIZED_STATUSES: readonly SalesOrderStatus[] = ['confirmed', 'shipped', 'paid']

export const WALK_IN_SUPPLIER_KEY = ''
export const WALK_IN_SUPPLIER_LABEL = 'Walk-in / unknown'
export const NO_BATCH_KEY = ''
export const NO_BATCH_LABEL = 'No batch (single intake)'

export interface DateRange {
  /** Inclusive. */
  from: Date | null
  /** Inclusive. */
  to: Date | null
}

export const ALL_TIME: DateRange = { from: null, to: null }

export function inRange(date: Date | null, range: DateRange): boolean {
  if (range.from == null && range.to == null) return true
  if (date == null) return false
  if (range.from != null && date < range.from) return false
  if (range.to != null && date > range.to) return false
  return true
}

// --- inputs ----------------------------------------------------------------

export interface PhoneInput {
  donorId: string
  model: string
  condition: DonorCondition
  status: DonorStatus
  purchaseDate: Date
  source: DonorSource
  /** '' for a walk-in / single intake with no supplier link. */
  supplierId: string
  /** '' for a single-phone intake. */
  batchId: string
  /** donorCosts.purchaseCost. */
  purchaseCost: Cents
  /** donorCosts.resoldPrice — only counted when status is 'resoldWhole'. */
  resoldPrice: Cents | null
}

export interface PartInput {
  itemId: string
  donorId: string | null
  skuCode: string
  status: StockItemStatus
  /** stockItemCosts.allocatedCost. */
  allocatedCost: Cents
}

export interface OrderLineInput {
  itemId?: string
  skuCode: string
  qty: number
  unitPrice: Cents
  /** salesOrderLineCosts.lineCosts[i]. */
  unitCost: Cents
}

export interface OrderInput {
  orderId: string
  buyerId: string
  status: SalesOrderStatus
  confirmedAt: Date | null
  /** Frozen at confirm; missing on older orders. */
  buyerCountry?: string
  lines: OrderLineInput[]
}

export interface ReturnLineInput {
  skuCode: string
  itemId?: string
  qty: number
  disposition: ReturnDisposition
  /** CAD — what was refunded per unit. */
  unitPrice: Cents
}

export interface ReturnInput {
  orderId: string
  lines: ReturnLineInput[]
}

export interface OrderCostInput {
  orderId: string
  amountCAD: Cents
}

export interface BuyerInput {
  buyerId: string
  name: string
  country?: string
}

// --- sale costs ------------------------------------------------------------

export { costSharesByOrderLine }

export function lineKey(orderId: string, lineIndex: number): string {
  return `${orderId}#${lineIndex}`
}

// --- sale lines ------------------------------------------------------------

export interface SaleLine {
  key: string
  orderId: string
  lineIndex: number
  itemId: string | null
  skuCode: string
  qty: number
  saleDate: Date | null
  buyerId: string
  buyerName: string
  country: string
  /** True when the order predates the buyerCountry snapshot — the country is the buyer's current one. */
  countryEstimated: boolean
  /** unitPrice × qty, CAD, as charged. */
  grossRevenue: Cents
  /** Σ refunds against this line (restock and write-off). */
  refunded: Cents
  /** grossRevenue − refunded. */
  revenue: Cents
  /** unitCost × (qty − restocked qty). Written-off units keep their cost. */
  cost: Cents
  /** This line's share of its order's shipping/courier/fees. Never reduced by a return. */
  costShare: Cents
  restockedQty: number
  writtenOffQty: number
}

/**
 * Flattens realized orders into one row per order line, with that line's
 * returns and cost share applied. The single source every Profit report
 * reads sales from.
 */
export function buildSaleLines(
  orders: OrderInput[],
  returns: ReturnInput[],
  costs: OrderCostInput[],
  buyers: BuyerInput[],
): SaleLine[] {
  const realized = orders.filter((o) => REALIZED_STATUSES.includes(o.status))
  const shares = costSharesByOrderLine(realized, costs)
  const buyerById = new Map(buyers.map((b) => [b.buyerId, b]))

  // Remaining returnable qty per line, so a return line is consumed against
  // order lines FIFO (processReturn's own pooling, docs/SCHEMA.md §21b) and
  // a split discount line is never matched twice.
  const remaining = new Map<string, number>()
  const refunded = new Map<string, number>()
  const restocked = new Map<string, number>()
  const writtenOff = new Map<string, number>()
  const ordersById = new Map(realized.map((o) => [o.orderId, o]))

  for (const ret of returns) {
    const order = ordersById.get(ret.orderId)
    if (!order) continue
    for (const rl of ret.lines) {
      let qtyLeft = rl.qty
      const candidates = order.lines
        .map((line, i) => ({ line, i }))
        .filter(({ line }) =>
          rl.itemId != null ? line.itemId === rl.itemId : line.itemId == null && line.skuCode === rl.skuCode,
        )
      // Prefer lines priced the same as the return line (processReturn
      // prices each chunk at its own line's unitPrice), then any other.
      candidates.sort(
        (a, b) => Number(b.line.unitPrice === rl.unitPrice) - Number(a.line.unitPrice === rl.unitPrice) || a.i - b.i,
      )
      for (const { line, i } of candidates) {
        if (qtyLeft === 0) break
        const key = lineKey(order.orderId, i)
        const avail = remaining.get(key) ?? line.qty
        const take = Math.min(avail, qtyLeft)
        if (take === 0) continue
        remaining.set(key, avail - take)
        qtyLeft -= take
        refunded.set(key, (refunded.get(key) ?? 0) + take * rl.unitPrice)
        const bucket = rl.disposition === 'restock' ? restocked : writtenOff
        bucket.set(key, (bucket.get(key) ?? 0) + take)
      }
      if (qtyLeft > 0) {
        throw new Error(
          `Return against ${ret.orderId} for ${rl.itemId ?? rl.skuCode} exceeds the qty that order sold.`,
        )
      }
    }
  }

  const rows: SaleLine[] = []
  for (const order of realized) {
    const buyer = buyerById.get(order.buyerId)
    const countryEstimated = order.buyerCountry == null
    const country = (order.buyerCountry ?? buyer?.country ?? 'CA') || 'CA'
    order.lines.forEach((line, i) => {
      const key = lineKey(order.orderId, i)
      const grossRevenue = line.unitPrice * line.qty
      const lineRefunded = refunded.get(key) ?? 0
      const restockedQty = restocked.get(key) ?? 0
      rows.push({
        key,
        orderId: order.orderId,
        lineIndex: i,
        itemId: line.itemId ?? null,
        skuCode: line.skuCode,
        qty: line.qty,
        saleDate: order.confirmedAt,
        buyerId: order.buyerId,
        buyerName: buyer?.name ?? order.buyerId,
        country,
        countryEstimated,
        grossRevenue: cents(grossRevenue),
        refunded: cents(lineRefunded),
        revenue: cents(grossRevenue - lineRefunded),
        cost: cents(line.unitCost * (line.qty - restockedQty)),
        costShare: shares.get(key) ?? cents(0),
        restockedQty,
        writtenOffQty: writtenOff.get(key) ?? 0,
      })
    })
  }
  return rows
}

// --- per phone -------------------------------------------------------------

export interface ProfitFigures {
  phones: number
  /** donorCosts.purchaseCost. */
  cost: Cents
  /** Parts revenue + whole-phone resale revenue. */
  revenue: Cents
  saleCosts: Cents
  /** revenue − saleCosts − cost. */
  profit: Cents
  /** Teardown labour, report-time only. 0 unless the setting is non-zero. */
  labour: Cents
  profitAfterLabour: Cents
  /** Σ allocatedCost of in-stock and reserved parts. Never part of profit. */
  onShelf: Cents
  scrappedParts: number
  /** revenue ÷ cost, pooled (Σ ÷ Σ) for a group. Null when cost is 0. */
  recoveredPct: number | null
}

export interface PhoneProfitRow extends ProfitFigures {
  donorId: string
  model: string
  condition: DonorCondition
  status: DonorStatus
  purchaseDate: Date
  source: DonorSource
  supplierId: string
  batchId: string
  /** Revenue from its parts' sales only (excludes a whole-phone resale). */
  partsRevenue: Cents
  /** resoldPrice when status is 'resoldWhole', else 0. */
  resaleRevenue: Cents
  partsTotal: number
  partsSold: number
}

export interface PhoneProfitOptions {
  /** Report-time labour per torn-down phone, cents. Default 0. */
  labourPerPhone?: Cents
  /** Purchase-date range. Default all time. */
  range?: DateRange
}

export function phoneProfitRows(
  phones: PhoneInput[],
  parts: PartInput[],
  saleLines: SaleLine[],
  options: PhoneProfitOptions = {},
): PhoneProfitRow[] {
  const labourPerPhone = options.labourPerPhone ?? 0
  const range = options.range ?? ALL_TIME

  const partsByDonor = new Map<string, PartInput[]>()
  for (const part of parts) {
    if (!part.donorId) continue
    const list = partsByDonor.get(part.donorId) ?? []
    list.push(part)
    partsByDonor.set(part.donorId, list)
  }
  const linesByItem = new Map<string, SaleLine[]>()
  for (const line of saleLines) {
    if (!line.itemId) continue
    const list = linesByItem.get(line.itemId) ?? []
    list.push(line)
    linesByItem.set(line.itemId, list)
  }

  return phones
    .filter((phone) => inRange(phone.purchaseDate, range))
    .map((phone) => {
      const phoneParts = partsByDonor.get(phone.donorId) ?? []
      let partsRevenue = 0
      let saleCosts = 0
      let onShelf = 0
      let scrappedParts = 0
      let partsSold = 0
      for (const part of phoneParts) {
        for (const line of linesByItem.get(part.itemId) ?? []) {
          partsRevenue += line.revenue
          saleCosts += line.costShare
        }
        if (part.status === 'inStock' || part.status === 'reserved') onShelf += part.allocatedCost
        if (part.status === 'scrapped') scrappedParts += 1
        if (part.status === 'sold') partsSold += 1
      }
      const resaleRevenue = phone.status === 'resoldWhole' ? (phone.resoldPrice ?? 0) : 0
      const revenue = partsRevenue + resaleRevenue
      const profit = revenue - saleCosts - phone.purchaseCost
      const labour = phone.status === 'tornDown' ? labourPerPhone : 0
      return {
        donorId: phone.donorId,
        model: phone.model,
        condition: phone.condition,
        status: phone.status,
        purchaseDate: phone.purchaseDate,
        source: phone.source,
        supplierId: phone.supplierId,
        batchId: phone.batchId,
        phones: 1,
        cost: phone.purchaseCost,
        partsRevenue: cents(partsRevenue),
        resaleRevenue: cents(resaleRevenue),
        revenue: cents(revenue),
        saleCosts: cents(saleCosts),
        profit: cents(profit),
        labour: cents(labour),
        profitAfterLabour: cents(profit - labour),
        onShelf: cents(onShelf),
        scrappedParts,
        recoveredPct: phone.purchaseCost > 0 ? revenue / phone.purchaseCost : null,
        partsTotal: phoneParts.length,
        partsSold,
      }
    })
    .sort((a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime() || a.donorId.localeCompare(b.donorId))
}

// --- groupings -------------------------------------------------------------

export interface ProfitGroupRow extends ProfitFigures {
  key: string
  label: string
  avgCostPerPhone: Cents | null
  avgProfitPerPhone: Cents | null
}

function emptyTotals() {
  return {
    phones: 0,
    cost: 0,
    revenue: 0,
    saleCosts: 0,
    profit: 0,
    labour: 0,
    profitAfterLabour: 0,
    onShelf: 0,
    scrappedParts: 0,
  }
}

function finish(key: string, label: string, t: ReturnType<typeof emptyTotals>): ProfitGroupRow {
  return {
    key,
    label,
    phones: t.phones,
    cost: cents(t.cost),
    revenue: cents(t.revenue),
    saleCosts: cents(t.saleCosts),
    profit: cents(t.profit),
    labour: cents(t.labour),
    profitAfterLabour: cents(t.profitAfterLabour),
    onShelf: cents(t.onShelf),
    scrappedParts: t.scrappedParts,
    // Pooled, never an average of per-phone ratios (Donor ROI's rule).
    recoveredPct: t.cost > 0 ? t.revenue / t.cost : null,
    avgCostPerPhone: t.phones > 0 ? cents(Math.round(t.cost / t.phones)) : null,
    avgProfitPerPhone: t.phones > 0 ? cents(Math.round(t.profit / t.phones)) : null,
  }
}

/** Sums phone rows into one row per key. Every Profit grouping goes through here. */
export function groupPhoneRows(
  rows: PhoneProfitRow[],
  keyOf: (row: PhoneProfitRow) => string,
  labelOf: (key: string, sample: PhoneProfitRow) => string,
): ProfitGroupRow[] {
  const totals = new Map<string, { label: string; t: ReturnType<typeof emptyTotals> }>()
  for (const row of rows) {
    const key = keyOf(row)
    const entry = totals.get(key) ?? { label: labelOf(key, row), t: emptyTotals() }
    entry.t.phones += 1
    entry.t.cost += row.cost
    entry.t.revenue += row.revenue
    entry.t.saleCosts += row.saleCosts
    entry.t.profit += row.profit
    entry.t.labour += row.labour
    entry.t.profitAfterLabour += row.profitAfterLabour
    entry.t.onShelf += row.onShelf
    entry.t.scrappedParts += row.scrappedParts
    totals.set(key, entry)
  }
  return Array.from(totals.entries())
    .map(([key, { label, t }]) => finish(key, label, t))
    .sort((a, b) => b.profit - a.profit || a.label.localeCompare(b.label))
}

export function totalRow(rows: PhoneProfitRow[]): ProfitGroupRow {
  return groupPhoneRows(rows, () => 'total', () => 'Total')[0] ?? finish('total', 'Total', emptyTotals())
}

export function bySupplier(rows: PhoneProfitRow[], supplierNameById: Map<string, string>): ProfitGroupRow[] {
  return groupPhoneRows(
    rows,
    (r) => r.supplierId || WALK_IN_SUPPLIER_KEY,
    (key) => (key === WALK_IN_SUPPLIER_KEY ? WALK_IN_SUPPLIER_LABEL : (supplierNameById.get(key) ?? key)),
  )
}

export function byBatch(rows: PhoneProfitRow[], batchLabelById: Map<string, string>): ProfitGroupRow[] {
  return groupPhoneRows(
    rows,
    (r) => r.batchId || NO_BATCH_KEY,
    (key) => (key === NO_BATCH_KEY ? NO_BATCH_LABEL : (batchLabelById.get(key) ?? key)),
  )
}

export function byModelGrade(rows: PhoneProfitRow[], modelLabel: (model: string) => string): ProfitGroupRow[] {
  return groupPhoneRows(
    rows,
    (r) => `${r.model}|${r.condition}`,
    (_key, sample) => `${modelLabel(sample.model)} · Grade ${sample.condition}`,
  )
}

// --- one phone's parts -----------------------------------------------------

export interface PartDetailRow {
  itemId: string
  skuCode: string
  status: StockItemStatus
  allocatedCost: Cents
  /** Every realized sale of this part, oldest first (more than one only after a restock return). */
  sales: SaleLine[]
  /** The most recent sale, for display. */
  lastSale: SaleLine | null
  revenue: Cents
  costShare: Cents
  /** revenue − costShare − allocatedCost once the part has left the shelf for good (sold or written off); null while it's still on the shelf or was scrapped. */
  net: Cents | null
}

export function phoneParts(donorId: string, parts: PartInput[], saleLines: SaleLine[]): PartDetailRow[] {
  return parts
    .filter((p) => p.donorId === donorId)
    .map((part) => {
      const sales = saleLines
        .filter((l) => l.itemId === part.itemId)
        .sort((a, b) => (a.saleDate?.getTime() ?? 0) - (b.saleDate?.getTime() ?? 0))
      const revenue = sales.reduce((s, l) => s + l.revenue, 0)
      const costShare = sales.reduce((s, l) => s + l.costShare, 0)
      const gone = part.status === 'sold' || part.status === 'returned'
      return {
        itemId: part.itemId,
        skuCode: part.skuCode,
        status: part.status,
        allocatedCost: part.allocatedCost,
        sales,
        lastSale: sales[sales.length - 1] ?? null,
        revenue: cents(revenue),
        costShare: cents(costShare),
        net: gone ? cents(revenue - costShare - part.allocatedCost) : null,
      }
    })
    .sort((a, b) => a.skuCode.localeCompare(b.skuCode) || a.itemId.localeCompare(b.itemId))
}

// --- local vs export -------------------------------------------------------

export interface SkuTypeInput {
  skuCode: string
  kind?: SkuKind
  partType?: PartType
  category?: AccessoryCategory
}

export interface MarginFigures {
  lines: number
  units: number
  revenue: Cents
  cost: Cents
  saleCosts: Cents
  /** revenue − cost − saleCosts. */
  netMargin: Cents
  netMarginPct: number | null
  /** At least one row in this group used the buyer's current country (pre-snapshot order). */
  estimated: boolean
}

export interface CountryRow extends MarginFigures {
  country: string
}

export interface PartTypeRow {
  /** PartType code for a part; `ACC-{category}` for an accessory. */
  partType: string
  local: MarginFigures
  export: MarginFigures
}

export interface LocalVsExportReport {
  local: MarginFigures
  export: MarginFigures
  byCountry: CountryRow[]
  byPartType: PartTypeRow[]
  /** Σ revenue of lines that sold a part harvested from a donor phone — reconciles against Σ partsRevenue across the per-phone rows. */
  phoneDerivedRevenue: Cents
}

export const HOME_COUNTRY = 'CA'

function emptyMargin() {
  return { lines: 0, units: 0, revenue: 0, cost: 0, saleCosts: 0, estimated: false }
}

function finishMargin(m: ReturnType<typeof emptyMargin>): MarginFigures {
  const netMargin = m.revenue - m.cost - m.saleCosts
  return {
    lines: m.lines,
    units: m.units,
    revenue: cents(m.revenue),
    cost: cents(m.cost),
    saleCosts: cents(m.saleCosts),
    netMargin: cents(netMargin),
    netMarginPct: m.revenue > 0 ? netMargin / m.revenue : null,
    estimated: m.estimated,
  }
}

function addLine(m: ReturnType<typeof emptyMargin>, line: SaleLine) {
  m.lines += 1
  m.units += line.qty - line.restockedQty - line.writtenOffQty
  m.revenue += line.revenue
  m.cost += line.cost
  m.saleCosts += line.costShare
  m.estimated = m.estimated || line.countryEstimated
}

export function partTypeOf(sku: SkuTypeInput | undefined, skuCode: string): string {
  if (!sku) return skuCode.split('-')[1] ?? skuCode
  if ((sku.kind ?? 'part') === 'accessory') return `ACC-${sku.category ?? 'OTHR'}`
  return sku.partType ?? skuCode.split('-')[1] ?? skuCode
}

/** Sale-date filtered; serialized and bulk lines alike. */
export function localVsExport(
  saleLines: SaleLine[],
  skus: SkuTypeInput[],
  phonePartIds: Set<string>,
  range: DateRange = ALL_TIME,
): LocalVsExportReport {
  const skuByCode = new Map(skus.map((s) => [s.skuCode, s]))
  const local = emptyMargin()
  const exp = emptyMargin()
  const byCountry = new Map<string, ReturnType<typeof emptyMargin>>()
  const byType = new Map<string, { local: ReturnType<typeof emptyMargin>; export: ReturnType<typeof emptyMargin> }>()
  let phoneDerivedRevenue = 0

  for (const line of saleLines) {
    if (!inRange(line.saleDate, range)) continue
    const isLocal = line.country === HOME_COUNTRY
    addLine(isLocal ? local : exp, line)

    const c = byCountry.get(line.country) ?? emptyMargin()
    addLine(c, line)
    byCountry.set(line.country, c)

    const type = partTypeOf(skuByCode.get(line.skuCode), line.skuCode)
    const t = byType.get(type) ?? { local: emptyMargin(), export: emptyMargin() }
    addLine(isLocal ? t.local : t.export, line)
    byType.set(type, t)

    if (line.itemId != null && phonePartIds.has(line.itemId)) phoneDerivedRevenue += line.revenue
  }

  return {
    local: finishMargin(local),
    export: finishMargin(exp),
    byCountry: Array.from(byCountry.entries())
      .map(([country, m]) => ({ country, ...finishMargin(m) }))
      .sort((a, b) => Number(b.country === HOME_COUNTRY) - Number(a.country === HOME_COUNTRY) || b.revenue - a.revenue),
    byPartType: Array.from(byType.entries())
      .map(([partType, t]) => ({ partType, local: finishMargin(t.local), export: finishMargin(t.export) }))
      .sort((a, b) => a.partType.localeCompare(b.partType)),
    phoneDerivedRevenue: cents(phoneDerivedRevenue),
  }
}

// --- reconciliation (CLAUDE.md "fail loudly") ------------------------------

export class ProfitReconciliationError extends Error {}

function check(label: string, a: number, b: number) {
  if (a !== b) throw new ProfitReconciliationError(`Profit reports don't reconcile: ${label} (${a} ≠ ${b}).`)
}

function sum<T>(rows: T[], f: (r: T) => number): number {
  return rows.reduce((s, r) => s + f(r), 0)
}

/**
 * Throws if any two reports would disagree about the same money. Run on
 * the all-time dataset (no date filter), where every identity below must
 * hold exactly:
 *  - Σ revenue, cost, sale costs, profit: By supplier == By batch == By model × grade == By phone
 *  - Σ cost across By phone == Σ donorCosts.purchaseCost of those phones
 *  - Σ partsRevenue across By phone == phone-derived revenue in Local vs export
 *  - Σ every sale line's cost share == Σ amountCAD of the realized orders' costs
 */
export function reconcileProfit(input: {
  phones: PhoneInput[]
  phoneRows: PhoneProfitRow[]
  groupings: ProfitGroupRow[][]
  localExport: LocalVsExportReport
  saleLines: SaleLine[]
  orders: OrderInput[]
  costs: OrderCostInput[]
}): void {
  const { phones, phoneRows, groupings, localExport, saleLines, orders, costs } = input

  check('Σ phone cost vs Σ donorCosts.purchaseCost', sum(phoneRows, (r) => r.cost), sum(phones, (p) => p.purchaseCost))

  for (const groups of groupings) {
    check('Σ group revenue vs Σ phone revenue', sum(groups, (g) => g.revenue), sum(phoneRows, (r) => r.revenue))
    check('Σ group cost vs Σ phone cost', sum(groups, (g) => g.cost), sum(phoneRows, (r) => r.cost))
    check('Σ group sale costs vs Σ phone sale costs', sum(groups, (g) => g.saleCosts), sum(phoneRows, (r) => r.saleCosts))
    check('Σ group profit vs Σ phone profit', sum(groups, (g) => g.profit), sum(phoneRows, (r) => r.profit))
    check('Σ group phones vs phone count', sum(groups, (g) => g.phones), phoneRows.length)
  }

  check(
    'Σ phone parts revenue vs phone-derived Local vs export revenue',
    sum(phoneRows, (r) => r.partsRevenue),
    localExport.phoneDerivedRevenue,
  )
  check(
    'Local + export revenue vs Σ sale-line revenue',
    localExport.local.revenue + localExport.export.revenue,
    sum(saleLines, (l) => l.revenue),
  )

  const realizedWithLines = new Set(
    orders.filter((o) => REALIZED_STATUSES.includes(o.status) && o.lines.length > 0).map((o) => o.orderId),
  )
  check(
    'Σ sale-cost shares vs Σ order costs',
    sum(saleLines, (l) => l.costShare),
    sum(costs.filter((c) => realizedWithLines.has(c.orderId)), (c) => c.amountCAD),
  )
}

// --- CSV --------------------------------------------------------------------

/** Exact cents → "1234.56" (no float division, so no rounding drift). */
export function centsToDollars(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(amount))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export function formatPct(pct: number | null): string {
  return pct == null ? '—' : `${(pct * 100).toFixed(1)}%`
}

export type ColumnKind = 'money' | 'pct' | 'int' | 'text'

export interface ReportColumn<T> {
  key: string
  header: string
  kind: ColumnKind
  value: (row: T) => number | string | null
}

/** The CSV text for a cell — the same value the screen shows, money as plain dollars. */
export function csvCell<T>(column: ReportColumn<T>, row: T): string {
  const v = column.value(row)
  if (v == null) return ''
  if (column.kind === 'money') return centsToDollars(v as number)
  if (column.kind === 'pct') return formatPct(v as number)
  return String(v)
}

function escapeCsv(text: string): string {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv<T>(columns: ReportColumn<T>[], rows: T[]): string {
  const lines = [columns.map((c) => escapeCsv(c.header)).join(',')]
  for (const row of rows) lines.push(columns.map((c) => escapeCsv(csvCell(c, row))).join(','))
  return lines.join('\r\n') + '\r\n'
}

// --- columns shared by screen and CSV --------------------------------------

/** Figures columns every phone grouping shows. The labour columns appear only when the setting is non-zero. */
export function figureColumns<T extends ProfitFigures>(showLabour: boolean): ReportColumn<T>[] {
  const cols: ReportColumn<T>[] = [
    { key: 'phones', header: 'Phones', kind: 'int', value: (r) => r.phones },
    { key: 'cost', header: 'Cost', kind: 'money', value: (r) => r.cost },
    { key: 'revenue', header: 'Realized revenue', kind: 'money', value: (r) => r.revenue },
    { key: 'saleCosts', header: 'Sale costs', kind: 'money', value: (r) => r.saleCosts },
    { key: 'profit', header: 'Realized profit', kind: 'money', value: (r) => r.profit },
  ]
  if (showLabour) {
    cols.push(
      { key: 'labour', header: 'Teardown labour', kind: 'money', value: (r) => r.labour },
      { key: 'profitAfterLabour', header: 'Profit after labour', kind: 'money', value: (r) => r.profitAfterLabour },
    )
  }
  cols.push(
    { key: 'recoveredPct', header: 'Recovered %', kind: 'pct', value: (r) => r.recoveredPct },
    { key: 'onShelf', header: 'Still on shelf (at cost)', kind: 'money', value: (r) => r.onShelf },
    { key: 'scrappedParts', header: 'Scrapped parts', kind: 'int', value: (r) => r.scrappedParts },
  )
  return cols
}

export function groupColumns(firstHeader: string, showLabour: boolean): ReportColumn<ProfitGroupRow>[] {
  return [
    { key: 'label', header: firstHeader, kind: 'text', value: (r) => r.label },
    ...figureColumns<ProfitGroupRow>(showLabour),
    { key: 'avgCost', header: 'Avg cost / phone', kind: 'money', value: (r) => r.avgCostPerPhone },
    { key: 'avgProfit', header: 'Avg profit / phone', kind: 'money', value: (r) => r.avgProfitPerPhone },
  ]
}

export function marginColumns<T extends MarginFigures>(): ReportColumn<T>[] {
  return [
    { key: 'units', header: 'Units', kind: 'int', value: (r) => r.units },
    { key: 'revenue', header: 'Revenue', kind: 'money', value: (r) => r.revenue },
    { key: 'cost', header: 'Cost', kind: 'money', value: (r) => r.cost },
    { key: 'saleCosts', header: 'Sale costs', kind: 'money', value: (r) => r.saleCosts },
    { key: 'netMargin', header: 'Net margin', kind: 'money', value: (r) => r.netMargin },
    { key: 'netMarginPct', header: 'Net margin %', kind: 'pct', value: (r) => r.netMarginPct },
    { key: 'estimated', header: 'Country', kind: 'text', value: (r) => (r.estimated ? 'Estimated' : 'Recorded') },
  ]
}
