import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { collection, collectionGroup, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { isAtLeast, useAuth } from '../AuthContext'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { IconAlert, IconCart, IconCash, IconLayers, IconPause, IconPhone, IconTruck, IconWrench } from '../components/icons'
import { formatTime, skuLabel } from '../lib/labels'
import { buildSaleLines, localVsExport } from '../reports/profit'
import type { OrderInput, ReturnInput } from '../reports/profit'
import { yesterdayWindow } from '../shell/useNavBadges'
import { cents } from '../types'
import type {
  BulkReceipt,
  BulkStock,
  BulkStockCosts,
  Buyer,
  Cents,
  Donor,
  OrderCost,
  Return,
  SalesOrder,
  SalesOrderLineCosts,
  Sku,
  StockItem,
  StockItemCosts,
  StockMovement,
  Teardown,
} from '../types'
import {
  dayBuckets,
  daysAgo,
  greeting,
  intactByDay,
  pctChange,
  salesByDay,
  sparkPoints,
  stockValueByDay,
} from './homeSeries'
import '../styles/home-inventory.css'

/** Sections an attention row can open. App.tsx maps these onto its own sections. */
export type HomeTarget = 'pos' | 'orders' | 'inventory' | 'receiving' | 'teardown' | 'dailyClose'

const REALIZED: readonly SalesOrder['status'][] = ['confirmed', 'shipped', 'paid']
const SPARK_DAYS = 14

interface Kpi {
  key: string
  label: string
  value: ReactNode
  detail: ReactNode
  series: number[] | null
  stroke: string
}

interface Attention {
  key: string
  icon: ReactNode
  tone: 'warn' | 'brand' | 'info' | 'ok'
  title: ReactNode
  sub: ReactNode
  badge?: ReactNode
  action?: { label: string; target: HomeTarget }
}

interface RecentSale {
  orderId: string
  at: Date
  buyer: string
  country: string
  items: string
  total: Cents
}

interface HomeData {
  kpis: Kpi[]
  attention: Attention[]
  sales: RecentSale[]
}

function timeLabel(date: Date, withDay: boolean): string {
  const t = formatTime(date)
  return withDay ? `${date.toLocaleDateString('en-CA', { weekday: 'short' })} ${t}` : t
}

function Delta({ value, unit, suffix }: { value: number | null; unit: string; suffix: string }) {
  if (value == null || !Number.isFinite(value)) return <>{suffix}</>
  const up = value >= 0
  return (
    <>
      <span className={`font-semibold ${up ? 'text-ok-ink' : 'text-bad-ink'}`}>
        {up ? '↑' : '↓'} {Math.abs(value).toFixed(1).replace(/\.0$/, '')}
        {unit}
      </span>{' '}
      {suffix}
    </>
  )
}

function Sparkline({ values, stroke }: { values: number[]; stroke: string }) {
  return (
    <svg className="mt-2.5 block h-7 w-full" viewBox="0 0 200 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={sparkPoints(values)} fill="none" stroke={stroke} strokeWidth="1.75" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const TONE: Record<Attention['tone'], string> = {
  warn: 'bg-warn-soft text-warn-ink',
  brand: 'bg-brand-soft text-brand-text',
  info: 'bg-info-soft text-info-ink',
  ok: 'bg-ok-soft text-ok-ink',
}

/**
 * The landing page. Read-only: every figure is computed client-side from
 * collections other screens already read. Money KPIs (sales, stock value,
 * margin) and the manager-only attention rows are never fetched for staff.
 */
export default function Home({
  onSell,
  onReceiveBatch,
  onIntakeDonor,
  onOpenSection,
}: {
  onSell: () => void
  onReceiveBatch: () => void
  onIntakeDonor: () => void
  /** Opens another section from an attention row. Rows without a reachable target show no button. */
  onOpenSection?: (target: HomeTarget) => void
}) {
  const { role } = useAuth()
  const isManager = isAtLeast(role, 'manager')
  const [data, setData] = useState<HomeData | null>(null)
  const [salesRange, setSalesRange] = useState<'today' | 'week'>('today')
  const now = useMemo(() => new Date(), [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      const buckets = dayBuckets(SPARK_DAYS, now)
      const [ordersSnap, bulkSnap, donorsSnap, teardownsSnap, skusSnap, buyersSnap] = await Promise.all([
        getDocs(collection(db, 'salesOrders')),
        getDocs(collection(db, 'bulkStock')),
        getDocs(collection(db, 'donors')),
        getDocs(collection(db, 'teardowns')),
        getDocs(collection(db, 'skus')),
        getDocs(collection(db, 'buyers')),
      ])
      // docs/SCHEMA.md §22 — every read below is manager+ (cost docs, the
      // ledger, receipts, close history); never issued for staff.
      const managerSnaps = isManager
        ? await Promise.all([
            getDocs(collection(db, 'stockItems')),
            getDocs(collection(db, 'stockItemCosts')),
            getDocs(collection(db, 'bulkStockCosts')),
            getDocs(query(collection(db, 'stockMovements'), where('at', '>=', new Date(buckets[0].fromMs)))),
            getDocs(collection(db, 'salesOrderLineCosts')),
            getDocs(collection(db, 'returns')),
            getDocs(collectionGroup(db, 'costs')),
            getDocs(query(collection(db, 'bulkReceipts'), where('shippingStatus', '==', 'pending'))),
            getDoc(doc(db, 'dailyCloses', yesterdayWindow(now).date)),
          ])
        : null
      if (cancelled) return

      const orders = ordersSnap.docs.map((d) => d.data() as SalesOrder)
      const realized = orders.filter((o) => REALIZED.includes(o.status))
      const bulk = bulkSnap.docs.map((d) => d.data() as BulkStock)
      const donors = donorsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Donor)
      const skuByCode = new Map(skusSnap.docs.map((d) => [d.id, d.data() as Sku]))
      const buyerById = new Map(buyersSnap.docs.map((d) => [d.id, d.data() as Buyer]))
      const tornDownAt = new Map(
        teardownsSnap.docs.map((d) => {
          const t = d.data() as Teardown
          return [t.donorId, t.performedAt.toDate()]
        }),
      )

      const sales = salesByDay(
        realized.map((o) => ({ confirmedAt: o.confirmedAt?.toDate() ?? null, total: o.total })),
        buckets,
      )
      const todayTotal = sales.totals[SPARK_DAYS - 1]
      const todayCount = sales.counts[SPARK_DAYS - 1]
      const lastWeekday = now.toLocaleDateString('en-CA', { weekday: 'long' })

      const intact = donors.filter((d) => d.status === 'intact')
      const oldestIntact = intact.reduce<Date | null>((min, d) => {
        const p = d.purchaseDate.toDate()
        return min == null || p < min ? p : min
      }, null)
      const intactSeries = intactByDay(
        donors.map((d) => ({
          purchaseDate: d.purchaseDate.toDate(),
          leftIntactAt: d.status === 'intact' ? null : (tornDownAt.get(d.id) ?? d.purchaseDate.toDate()),
        })),
        buckets,
      )
      const teardownKpi: Kpi = {
        key: 'teardown',
        label: 'Phones awaiting teardown',
        value: intact.length,
        detail: oldestIntact ? `Oldest bought ${daysAgo(oldestIntact, now)} days ago` : 'None waiting',
        series: intactSeries,
        stroke: 'var(--ink-3)',
      }

      const low = bulk.filter((b) => b.qtyOnHand <= b.reorderPoint).sort((a, b) => a.qtyOnHand - b.qtyOnHand)
      const parked = orders
        .filter((o) => o.status === 'quoted')
        .sort((a, b) => a.createdAt.toDate().getTime() - b.createdAt.toDate().getTime())

      let kpis: Kpi[]
      const attention: Attention[] = []

      if (managerSnaps) {
        const [itemsSnap, itemCostsSnap, bulkCostsSnap, movementsSnap, lineCostsSnap, returnsSnap, costsSnap, receiptsSnap, closeSnap] =
          managerSnaps
        const allocated = new Map(itemCostsSnap.docs.map((d) => [d.id, (d.data() as StockItemCosts).allocatedCost]))
        const avgCost = new Map(bulkCostsSnap.docs.map((d) => [d.id, (d.data() as BulkStockCosts).avgLandedCost]))
        const inStock = itemsSnap.docs.map((d) => d.data() as StockItem).filter((i) => i.status === 'inStock')
        const stockValue =
          inStock.reduce((s, i) => s + (allocated.get(i.itemId) ?? 0), 0) +
          bulk.reduce((s, b) => s + b.qtyOnHand * (avgCost.get(b.skuCode) ?? 0), 0)
        const stockSeries = stockValueByDay(
          stockValue,
          movementsSnap.docs.map((d) => {
            const m = d.data() as StockMovement
            return { at: m.at.toDate(), qty: m.qty, unitCost: m.unitCost }
          }),
          buckets,
        )

        // Net margin after shipping & fees — the Profit reports' own tested
        // functions (src/reports/profit.ts), over the last 30 and prior 30 days.
        const lineCosts = new Map(lineCostsSnap.docs.map((d) => [d.id, (d.data() as SalesOrderLineCosts).lineCosts]))
        const orderInputs: OrderInput[] = realized.map((o) => ({
          orderId: o.orderId,
          buyerId: o.buyerId,
          status: o.status,
          confirmedAt: o.confirmedAt?.toDate() ?? null,
          buyerCountry: o.buyerCountry,
          lines: o.lines.map((l, i) => ({
            itemId: l.itemId,
            skuCode: l.skuCode,
            qty: l.qty,
            unitPrice: l.unitPrice,
            unitCost: lineCosts.get(o.orderId)?.[i] ?? cents(0),
          })),
        }))
        const orderIds = new Set(orderInputs.map((o) => o.orderId))
        const returnInputs: ReturnInput[] = returnsSnap.docs
          .map((d) => d.data() as Return)
          .filter((r) => orderIds.has(r.orderId))
          .map((r) => ({ orderId: r.orderId, lines: r.lines }))
        const costs = costsSnap.docs
          .map((d) => d.data() as OrderCost)
          .filter((c) => orderIds.has(c.orderId))
          .map((c) => ({ orderId: c.orderId, amountCAD: c.amountCAD }))
        const saleLines = buildSaleLines(
          orderInputs,
          returnInputs,
          costs,
          [...buyerById.entries()].map(([buyerId, b]) => ({ buyerId, name: b.name, country: b.country })),
        )
        const skuInputs = [...skuByCode.values()].map((s) => ({
          skuCode: s.skuCode,
          kind: s.kind,
          partType: s.partType,
          category: s.category,
        }))
        const marginPct = (fromDaysBack: number, toDaysBack: number): number | null => {
          const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - fromDaysBack)
          const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() - toDaysBack + 1)
          const r = localVsExport(saleLines, skuInputs, new Set(), { from, to: new Date(to.getTime() - 1) })
          const revenue = r.local.revenue + r.export.revenue
          return revenue > 0 ? ((r.local.netMargin + r.export.netMargin) / revenue) * 100 : null
        }
        const margin30 = marginPct(29, 0)
        const marginPrior = marginPct(59, 30)
        const marginSeries = buckets.map((_, i) => marginPct(SPARK_DAYS - 1 - i + 29, SPARK_DAYS - 1 - i) ?? 0)

        kpis = [
          {
            key: 'sales',
            label: 'Sales today',
            value: <Money amount={cents(todayTotal)} size="hero" />,
            detail: (
              <Delta
                value={pctChange(todayTotal, sales.totals[SPARK_DAYS - 8])}
                unit="%"
                suffix={`vs last ${lastWeekday} · ${todayCount} ${todayCount === 1 ? 'sale' : 'sales'}`}
              />
            ),
            series: sales.totals,
            stroke: 'var(--brand-bright)',
          },
          {
            key: 'stock',
            label: 'Stock on hand',
            value: <Money amount={cents(stockValue)} size="hero" />,
            detail: `${inStock.length} parts · ${bulk.filter((b) => b.qtyOnHand > 0).length} SKUs bulk`,
            series: stockSeries,
            stroke: 'var(--ink-3)',
          },
          {
            key: 'margin',
            label: 'Net margin · 30 days',
            value: margin30 == null ? '—' : `${margin30.toFixed(1)}%`,
            detail: (
              <Delta
                value={margin30 != null && marginPrior != null ? margin30 - marginPrior : null}
                unit=" pts"
                suffix="after shipping & fees"
              />
            ),
            series: marginSeries,
            stroke: 'var(--ok)',
          },
          teardownKpi,
        ]

        const receipts = receiptsSnap.docs.map((d) => d.data() as BulkReceipt)
        if (receipts.length > 0) {
          attention.push({
            key: 'shipping',
            icon: <IconTruck />,
            tone: 'warn',
            title: `Shipping not applied on ${receipts.length} receipt${receipts.length === 1 ? '' : 's'}`,
            sub: `${receipts.map((r) => r.invoiceRef || r.receiptId).slice(0, 3).join(', ')} · landed cost understated`,
            action: { label: 'Apply', target: 'receiving' },
          })
        }
        const y = yesterdayWindow(now)
        const ySales = realized.filter((o) => {
          const t = o.confirmedAt?.toMillis() ?? 0
          return t >= y.fromMs && t < y.toMs
        }).length
        if (!closeSnap.exists() && ySales > 0) {
          attention.push({
            key: 'close',
            icon: <IconCash />,
            tone: 'ok',
            title: "Yesterday's till not closed",
            sub: `${new Date(y.fromMs).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })} · ${ySales} ${ySales === 1 ? 'sale' : 'sales'}`,
            action: { label: 'Close day', target: 'dailyClose' },
          })
        }
      } else {
        // Staff: counts only — no sales value, stock value or margin.
        kpis = [
          {
            key: 'salesCount',
            label: 'Sales today',
            value: todayCount,
            detail: `${sales.counts[SPARK_DAYS - 8]} last ${lastWeekday}`,
            series: sales.counts,
            stroke: 'var(--brand-bright)',
          },
          {
            key: 'parked',
            label: 'Parked sales',
            value: parked.length,
            detail: parked.length ? `Oldest ${daysAgo(parked[0].createdAt.toDate(), now)} days` : 'None open',
            series: null,
            stroke: 'var(--ink-3)',
          },
          {
            key: 'low',
            label: 'Low-stock SKUs',
            value: low.length,
            detail: 'At or below reorder point',
            series: null,
            stroke: 'var(--ink-3)',
          },
          teardownKpi,
        ]
      }

      const lowRows: Attention[] = low.slice(0, 3).map((b) => {
        const sku = skuByCode.get(b.skuCode)
        return {
          key: `low-${b.skuCode}`,
          icon: <IconAlert />,
          tone: 'warn',
          title: `${sku ? skuLabel(sku) : b.skuCode} is low`,
          sub: (
            <>
              {sku?.skuNumber != null && (
                <>
                  <span className="mono">#{sku.skuNumber}</span> ·{' '}
                </>
              )}
              {b.qtyOnHand} left, reorder at {b.reorderPoint}
            </>
          ),
          badge: <span className="badge badge-red">Low</span>,
          action: isManager ? { label: 'Receive', target: 'receiving' } : { label: 'View', target: 'inventory' },
        }
      })
      if (low.length > 3) {
        lowRows.push({
          key: 'low-more',
          icon: <IconAlert />,
          tone: 'warn',
          title: `${low.length - 3} more SKUs low on stock`,
          sub: 'At or below their reorder point',
          action: { label: 'View', target: 'inventory' },
        })
      }
      const parkedTotal = parked.reduce((s, o) => s + o.total, 0)
      const intactBatches = new Map<string, number>()
      for (const d of intact) intactBatches.set(d.batchId, (intactBatches.get(d.batchId) ?? 0) + 1)

      attention.unshift(
        ...lowRows,
        ...(parked.length
          ? [
              {
                key: 'parked',
                icon: <IconPause />,
                tone: 'brand' as const,
                title: `${parked.length} parked ${parked.length === 1 ? 'sale' : 'sales'} holding stock`,
                sub: (
                  <>
                    Oldest {daysAgo(parked[0].createdAt.toDate(), now)} days · <Money amount={cents(parkedTotal)} size="sm" className="font-normal text-ink-3" /> total
                  </>
                ),
                action: { label: 'Review', target: 'pos' as const },
              },
            ]
          : []),
        ...(intact.length
          ? [
              {
                key: 'teardown',
                icon: <IconWrench />,
                tone: 'info' as const,
                title: `${intact.length} ${intact.length === 1 ? 'phone' : 'phones'} waiting for teardown`,
                sub: oldestIntact ? `Oldest bought ${daysAgo(oldestIntact, now)} days ago · ${intactBatches.size} ${intactBatches.size === 1 ? 'batch' : 'batches'}` : '',
                action: { label: 'Start', target: 'teardown' as const },
              },
            ]
          : []),
      )

      const recent: RecentSale[] = realized
        .filter((o) => o.confirmedAt)
        .sort((a, b) => b.confirmedAt!.toMillis() - a.confirmedAt!.toMillis())
        .map((o) => {
          const buyer = buyerById.get(o.buyerId)
          const units = o.lines.reduce((s, l) => s + l.qty, 0)
          const first = o.lines[0]
          const firstSku = first ? skuByCode.get(first.skuCode) : undefined
          const items =
            o.lines.length === 1 && first
              ? `${firstSku ? skuLabel(firstSku) : first.skuCode}${first.qty > 1 ? ` ×${first.qty}` : ''}`
              : `${units} items`
          return {
            orderId: o.orderId,
            at: o.confirmedAt!.toDate(),
            buyer: buyer?.name ?? o.buyerId,
            country: o.buyerCountry ?? buyer?.country ?? 'CA',
            items,
            total: o.total,
          }
        })

      setData({ kpis, attention, sales: recent })
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [isManager, now])

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const weekStart = todayStart - 6 * 24 * 60 * 60 * 1000
  const recent = (data?.sales ?? [])
    .filter((s) => s.at.getTime() >= (salesRange === 'today' ? todayStart : weekStart))
    .slice(0, 8)

  return (
    <div className="px-4 py-5 sm:px-6">
      <PageHeader
        title={greeting(now)}
        subtitle={now.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' })}
        action={
          <>
            <button onClick={onIntakeDonor} className="btn-secondary hidden sm:inline-flex">
              <IconPhone />
              Intake phone
            </button>
            {isManager && (
              <button onClick={onReceiveBatch} className="btn-secondary hidden sm:inline-flex">
                <IconLayers />
                Receive batch
              </button>
            )}
            <button onClick={onSell} className="btn-brand">
              <IconCart />
              New sale
            </button>
          </>
        }
      />

      {!data ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : (
        <>
          <div className="kpis home-kpis">
            {data.kpis.map((k) => (
              <div key={k.key} className="kpi">
                <div className="kpi-label">{k.label}</div>
                <div className="kpi-value">{k.value}</div>
                <div className="kpi-detail">{k.detail}</div>
                {k.series ? <Sparkline values={k.series} stroke={k.stroke} /> : <div className="mt-2.5 h-7" />}
              </div>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.25fr_1fr]">
            <section className="panel self-start">
              <div className="panel-head">
                <h3>Needs attention</h3>
                <span className="font-medium text-ink-3">{data.attention.length}</span>
              </div>
              {data.attention.length === 0 ? (
                <p className="px-4 py-6 text-ink-3">Nothing needs attention right now.</p>
              ) : (
                data.attention.map((a) => (
                  <div key={a.key} className="att-row">
                    <div className={`att-icon ${TONE[a.tone]}`}>{a.icon}</div>
                    <div className="min-w-0">
                      <div className="truncate font-medium">{a.title}</div>
                      <div className="truncate text-[12px] text-ink-3">{a.sub}</div>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-2.5">
                      {a.badge}
                      {a.action && onOpenSection && (
                        <button onClick={() => onOpenSection(a.action!.target)} className="btn-secondary btn-sm">
                          {a.action.label}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="panel self-start">
              <div className="panel-head">
                <h3>Recent sales</h3>
                <div className="flex-1" />
                <div className="seg" role="tablist">
                  <button
                    role="tab"
                    aria-selected={salesRange === 'today'}
                    className={salesRange === 'today' ? 'seg-item-on' : 'seg-item'}
                    onClick={() => setSalesRange('today')}
                  >
                    Today
                  </button>
                  <button
                    role="tab"
                    aria-selected={salesRange === 'week'}
                    className={salesRange === 'week' ? 'seg-item-on' : 'seg-item'}
                    onClick={() => setSalesRange('week')}
                  >
                    7 days
                  </button>
                </div>
              </div>
              {recent.length === 0 ? (
                <p className="px-4 py-6 text-ink-3">{salesRange === 'today' ? 'No sales yet today.' : 'No sales in the last 7 days.'}</p>
              ) : (
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Buyer</th>
                      <th className="hidden sm:table-cell">Items</th>
                      <th className="r">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((s) => (
                      <tr key={s.orderId}>
                        <td className="text-ink-2 tabular-nums">{timeLabel(s.at, salesRange === 'week')}</td>
                        <td className="max-w-[10rem] truncate">
                          {s.buyer}
                          {s.country !== 'CA' && <span className="mono ml-1.5">{s.country}</span>}
                        </td>
                        <td className="hidden max-w-[14rem] truncate sm:table-cell">{s.items}</td>
                        <td className="r">
                          <Money amount={s.total} size="md" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
