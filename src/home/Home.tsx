import { useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { todayWindow } from '../dailyClose/dayWindow'
import { salesSummaryByPaymentMethod } from '../reports/aggregations'
import type { SalesSummaryReport } from '../reports/aggregations'
import { formatRelativeDate } from '../lib/labels'
import { cents } from '../types'
import type { BulkStock, Cents, Donor, SalesOrder, StockItem } from '../types'

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  eTransfer: 'e-Transfer',
  account: 'On account',
}

interface HomeData {
  salesToday: SalesSummaryReport
  stockValue: Cents
  lowStock: BulkStock[]
  awaitingTeardown: number
  parkedSales: SalesOrder[]
}

/**
 * The landing page. Read-only: every figure here is computed client-side
 * from collections other screens already read (salesOrders, stockItems,
 * bulkStock, donors) — no new collection, no new write path.
 */
export default function Home({
  onSell,
  onReceiveBatch,
  onIntakeDonor,
}: {
  onSell: () => void
  onReceiveBatch: () => void
  onIntakeDonor: () => void
}) {
  const [data, setData] = useState<HomeData | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      const [ordersSnap, stockItemsSnap, bulkStockSnap, donorsSnap] = await Promise.all([
        getDocs(collection(db, 'salesOrders')),
        getDocs(collection(db, 'stockItems')),
        getDocs(collection(db, 'bulkStock')),
        getDocs(collection(db, 'donors')),
      ])
      if (cancelled) return

      const orders = ordersSnap.docs.map((d) => d.data() as SalesOrder)
      const stockItems = stockItemsSnap.docs.map((d) => d.data() as StockItem)
      const bulkStock = bulkStockSnap.docs.map((d) => d.data() as BulkStock)
      const donors = donorsSnap.docs.map((d) => d.data() as Donor)

      const { fromMs, toMs } = todayWindow()
      const salesToday = salesSummaryByPaymentMethod(orders, { from: new Date(fromMs), to: new Date(toMs - 1) })

      const stockItemsValue = stockItems
        .filter((i) => i.status === 'inStock')
        .reduce((sum, i) => sum + i.allocatedCost, 0)
      const bulkStockValue = bulkStock.reduce((sum, b) => sum + b.qtyOnHand * b.avgLandedCost, 0)

      setData({
        salesToday,
        stockValue: cents(stockItemsValue + bulkStockValue),
        lowStock: bulkStock.filter((b) => b.qtyOnHand <= b.reorderPoint).sort((a, b) => a.skuCode.localeCompare(b.skuCode)),
        awaitingTeardown: donors.filter((d) => d.status === 'intact').length,
        parkedSales: orders
          .filter((o) => o.status === 'quoted')
          .sort((a, b) => a.createdAt.toDate().getTime() - b.createdAt.toDate().getTime()),
      })
    }

    load()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader title="Home" subtitle="Today at a glance" />

      {!data ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {/* Shortcuts — large, thumb-reachable, first thing on the page. */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button onClick={onSell} className="btn-primary btn-block">
              Sell
            </button>
            <button onClick={onReceiveBatch} className="btn-secondary btn-block">
              Receive batch
            </button>
            <button onClick={onIntakeDonor} className="btn-secondary btn-block">
              Intake donor
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="card p-4">
              <p className="eyebrow">Today's sales</p>
              <Money amount={data.salesToday.grandTotal.total} size="hero" />
              <p className="text-muted mt-1 text-sm">
                {data.salesToday.grandTotal.orderCount} payment{data.salesToday.grandTotal.orderCount === 1 ? '' : 's'}
              </p>
              <div className="mt-3 flex flex-col gap-1">
                {data.salesToday.byMethod
                  .filter((row) => row.orderCount > 0)
                  .map((row) => (
                    <div key={row.method} className="data-card-row">
                      <span className="text-muted">{PAYMENT_METHOD_LABEL[row.method] ?? row.method}</span>
                      <Money amount={row.total} size="sm" />
                    </div>
                  ))}
                {data.salesToday.grandTotal.orderCount === 0 && (
                  <p className="text-muted text-sm">No sales yet today.</p>
                )}
              </div>
            </div>

            <div className="card p-4">
              <p className="eyebrow">Stock on hand</p>
              <Money amount={data.stockValue} size="hero" />
              <p className="text-muted mt-1 text-sm">Value of serialized + bulk stock</p>
            </div>

            <div className="card p-4">
              <p className="eyebrow">Awaiting teardown</p>
              <p className="num-hero">{data.awaitingTeardown}</p>
              <p className="text-muted mt-1 text-sm">
                {data.awaitingTeardown === 1 ? 'donor phone' : 'donor phones'} intact
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="card p-4">
              <p className="section-title mb-2">Low on stock</p>
              {data.lowStock.length === 0 ? (
                <p className="text-muted text-sm">Nothing at or below its reorder point.</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {data.lowStock.slice(0, 6).map((b) => (
                    <div key={b.skuCode} className="data-card-row">
                      <span className="truncate font-mono text-xs">{b.skuCode}</span>
                      <span className="text-danger text-sm font-semibold">{b.qtyOnHand} left</span>
                    </div>
                  ))}
                  {data.lowStock.length > 6 && (
                    <p className="text-muted text-sm">+{data.lowStock.length - 6} more</p>
                  )}
                </div>
              )}
            </div>

            <div className="card p-4">
              <p className="section-title mb-2">Parked sales</p>
              {data.parkedSales.length === 0 ? (
                <p className="text-muted text-sm">No open quotes or parked sales.</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {data.parkedSales.slice(0, 6).map((o) => (
                    <div key={o.orderId} className="data-card-row">
                      <span className="text-muted">{formatRelativeDate(o.createdAt.toDate())}</span>
                      <Money amount={o.total} size="sm" />
                    </div>
                  ))}
                  {data.parkedSales.length > 6 && (
                    <p className="text-muted text-sm">+{data.parkedSales.length - 6} more</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
