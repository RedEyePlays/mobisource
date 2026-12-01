import '../styles/screens.css'
import { Fragment, useEffect, useState } from 'react'
import { collection, doc, getDoc, getDocs, orderBy, query } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { downloadInvoicePdf } from './downloadInvoice'
import { buildReceiptFromOrder } from '../pos/receiptFromOrder'
import Receipt from '../pos/Receipt'
import type { ReceiptData } from '../pos/Receipt'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { SalesOrderStatusBadge } from '../components/StatusBadge'
import EmptyState from '../components/EmptyState'
import OverflowMenu from '../components/OverflowMenu'
import { orderLabel } from '../lib/labels'
import type { Buyer, Cents, OrderCost, OrderCostType, SalesOrder, SalesOrderLineCosts, Sku } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

function margin(order: SalesOrder, lineCosts: Cents[] | undefined): Cents | null {
  if (!lineCosts || lineCosts.length !== order.lines.length) return null
  return order.lines.reduce((sum, line, i) => sum + (line.unitPrice - lineCosts[i]) * line.qty, 0) as Cents
}

const DAY_MS = 1000 * 60 * 60 * 24

// Informational only — the 7-day auto-expiry sweep re-derives age itself,
// server-side, at run time (docs/SCHEMA.md §14).
function quoteAgeDays(order: SalesOrder): number {
  return Math.floor((Date.now() - order.createdAt.toDate().getTime()) / DAY_MS)
}

const COST_TYPES: readonly OrderCostType[] = ['shipping', 'courier', 'paymentFee', 'other']
const REALIZED_ORDER_STATUSES: readonly SalesOrder['status'][] = ['confirmed', 'shipped', 'paid']

interface AddOrderCostResult {
  costId: string
  amountCAD: Cents
}

export default function OrderList({ onCreate, onReturn }: { onCreate: () => void; onReturn: (order: SalesOrder) => void }) {
  const { role } = useAuth()
  // OrderBuilder (wholesale "New order") and Returns are both manager+
  // per docs/SCHEMA.md §22; the 'orders' section itself stays staff+
  // visible at nav level so staff can still see/reprint orders here —
  // these entry points are gated here instead, at the component level.
  const canCreateOrReturn = isAtLeast(role, 'manager')
  const showCost = isAtLeast(role, 'manager')
  const [orders, setOrders] = useState<SalesOrder[]>([])
  const [buyersById, setBuyersById] = useState<Record<string, Buyer>>({})
  const [lineCostsByOrderId, setLineCostsByOrderId] = useState<Record<string, Cents[]>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const [costsOrderId, setCostsOrderId] = useState<string | null>(null)
  const [costsByOrder, setCostsByOrder] = useState<Record<string, OrderCost[]>>({})
  const [costType, setCostType] = useState<OrderCostType>('shipping')
  const [costCurrency, setCostCurrency] = useState<'CAD' | 'USD'>('CAD')
  const [costAmount, setCostAmount] = useState('')
  const [costNote, setCostNote] = useState('')
  const [addingCost, setAddingCost] = useState(false)

  const [reprintingId, setReprintingId] = useState<string | null>(null)
  const [reprintReceipt, setReprintReceipt] = useState<ReceiptData | null>(null)
  const [reprintError, setReprintError] = useState('')

  function buyerName(buyerId: string): string {
    return buyersById[buyerId]?.name ?? buyerId
  }

  async function handleDownloadInvoice(orderId: string) {
    setActionError('')
    setDownloadingId(orderId)
    try {
      await downloadInvoicePdf(orderId)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setDownloadingId(null)
    }
  }

  // Rebuilds a confirmed order's receipt from its stored doc — the same
  // buildReceiptFromOrder PosScreen.tsx uses right after charging, so a
  // reprint shows the exact same split payments and discounts.
  async function handleReprint(order: SalesOrder) {
    setReprintError('')
    setReprintingId(order.orderId)
    try {
      const buyerSnap = await getDoc(doc(db, 'buyers', order.buyerId))
      if (!buyerSnap.exists()) throw new Error(`Buyer not found: ${order.buyerId}`)
      const buyer = buyerSnap.data() as Buyer

      const skuCodes = [...new Set(order.lines.map((line) => line.skuCode))]
      const skuDocs = await Promise.all(skuCodes.map((skuCode) => getDoc(doc(db, 'skus', skuCode))))
      const skuByCode = new Map<string, Sku>()
      for (const snap of skuDocs) {
        if (snap.exists()) skuByCode.set(snap.id, snap.data() as Sku)
      }

      setReprintReceipt(buildReceiptFromOrder(order, buyer, skuByCode))
    } catch (err) {
      setReprintError((err as Error).message)
    } finally {
      setReprintingId(null)
    }
  }

  async function handleCancelQuote(orderId: string) {
    setActionError('')
    setCancellingId(orderId)
    try {
      const cancelOrder = httpsCallable<{ orderId: string }, { orderId: string; status: string }>(
        functions,
        'cancelOrder',
      )
      await cancelOrder({ orderId })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setCancellingId(null)
    }
  }

  async function loadCosts(orderId: string) {
    const snap = await getDocs(collection(db, 'salesOrders', orderId, 'costs'))
    setCostsByOrder((byOrder) => ({ ...byOrder, [orderId]: snap.docs.map((d) => d.data() as OrderCost) }))
  }

  async function toggleCosts(orderId: string) {
    if (costsOrderId === orderId) {
      setCostsOrderId(null)
      return
    }
    setCostsOrderId(orderId)
    setCostAmount('')
    setCostNote('')
    setCostType('shipping')
    setCostCurrency('CAD')
    setActionError('')
    await loadCosts(orderId)
  }

  async function handleAddCost(orderId: string) {
    setActionError('')
    setAddingCost(true)
    try {
      const amountCents = Math.round(Number(costAmount) * 100)
      const addOrderCost = httpsCallable<Record<string, unknown>, AddOrderCostResult>(functions, 'addOrderCost')
      await addOrderCost({ orderId, type: costType, currency: costCurrency, amount: amountCents, note: costNote })
      setCostAmount('')
      setCostNote('')
      await loadCosts(orderId)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setAddingCost(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [ordersSnap, buyersSnap, lineCostsSnap] = await Promise.all([
        getDocs(query(collection(db, 'salesOrders'), orderBy('createdAt', 'desc'))),
        getDocs(collection(db, 'buyers')),
        showCost ? getDocs(collection(db, 'salesOrderLineCosts')) : Promise.resolve(null),
      ])
      if (!cancelled) {
        setOrders(ordersSnap.docs.map((d) => d.data() as SalesOrder))
        const byId: Record<string, Buyer> = {}
        buyersSnap.docs.forEach((d) => {
          byId[d.id] = d.data() as Buyer
        })
        setBuyersById(byId)
        setLineCostsByOrderId(
          Object.fromEntries(
            (lineCostsSnap?.docs ?? []).map((d) => [d.id, (d.data() as SalesOrderLineCosts).lineCosts]),
          ),
        )
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey, showCost])

  if (reprintReceipt) {
    return <Receipt receipt={reprintReceipt} onNewSale={() => setReprintReceipt(null)} closeLabel="Close" />
  }

  return (
    <div className="page">
      <PageHeader
        title="Sales orders"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            {canCreateOrReturn && (
              <button onClick={onCreate} className="btn-primary btn-sm">
                New order
              </button>
            )}
          </>
        }
      />

      {actionError && <p className="banner-danger mb-3">{actionError}</p>}
      {reprintError && <p className="banner-danger mb-3">{reprintError}</p>}

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          message="No orders yet."
          action={
            canCreateOrReturn ? (
              <button onClick={onCreate} className="btn-primary btn-sm">
                New order
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Phone: stacked cards */}
          <div className="flex flex-col gap-3 sm:hidden">
            {orders.map((order) => (
              <div key={order.orderId} className="data-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold">{buyerName(order.buyerId)}</p>
                    <p className="text-muted truncate text-[13px]">{orderLabel(order.orderId)}</p>
                  </div>
                  <SalesOrderStatusBadge status={order.status} />
                </div>
                <div className="flex flex-col gap-1 border-t border-line-2 pt-2">
                  <div className="data-card-row">
                    <span className="text-muted">Total</span>
                    <Money amount={order.total} size="sm" />
                  </div>
                  {showCost && (
                    <div className="data-card-row">
                      <span className="text-muted">Margin</span>
                      {margin(order, lineCostsByOrderId[order.orderId]) != null && (
                        <Money amount={margin(order, lineCostsByOrderId[order.orderId])!} size="sm" />
                      )}
                    </div>
                  )}
                  <div className="data-card-row">
                    <span className="text-muted">Payment</span>
                    <span>{order.paymentMethod ?? '—'}</span>
                  </div>
                  {order.status === 'quoted' && (
                    <div className="data-card-row">
                      <span className="text-muted">Age</span>
                      <span className={quoteAgeDays(order) >= 7 ? 'text-danger' : undefined}>
                        {quoteAgeDays(order)}d
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {order.status === 'quoted' && (
                    <button
                      type="button"
                      disabled={cancellingId === order.orderId}
                      onClick={() => void handleCancelQuote(order.orderId)}
                      className="btn-secondary btn-sm"
                    >
                      {cancellingId === order.orderId ? '…' : 'Cancel quote'}
                    </button>
                  )}
                  {order.status !== 'quoted' && order.status !== 'cancelled' && (
                    <>
                      {canCreateOrReturn && (
                        <button type="button" onClick={() => onReturn(order)} className="btn-secondary btn-sm">
                          Process return
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={downloadingId === order.orderId}
                        onClick={() => void handleDownloadInvoice(order.orderId)}
                        className="btn-secondary btn-sm"
                      >
                        {downloadingId === order.orderId ? '…' : 'Invoice'}
                      </button>
                      {order.confirmedAt && (
                        <button
                          type="button"
                          disabled={reprintingId === order.orderId}
                          onClick={() => void handleReprint(order)}
                          className="btn-secondary btn-sm"
                        >
                          {reprintingId === order.orderId ? '…' : 'Reprint'}
                        </button>
                      )}
                      {(REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status) && (
                        <button
                          type="button"
                          onClick={() => void toggleCosts(order.orderId)}
                          className="btn-secondary btn-sm"
                        >
                          {costsOrderId === order.orderId ? 'Hide costs' : 'Costs'}
                        </button>
                      )}
                    </>
                  )}
                </div>
                {costsOrderId === order.orderId && (
                  <OrderCostsPanel
                    costs={costsByOrder[order.orderId] ?? []}
                    costType={costType}
                    setCostType={setCostType}
                    costCurrency={costCurrency}
                    setCostCurrency={setCostCurrency}
                    costAmount={costAmount}
                    setCostAmount={setCostAmount}
                    costNote={costNote}
                    setCostNote={setCostNote}
                    addingCost={addingCost}
                    onAdd={() => void handleAddCost(order.orderId)}
                  />
                )}
              </div>
            ))}
          </div>

          {/* Desktop: table */}
          <div className="hidden table-wrap sm:block">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Buyer</th>
                  <th>Currency</th>
                  <th>Status</th>
                  <th>Age</th>
                  <th>Payment</th>
                  <th className="text-right">Tax</th>
                  <th className="text-right">Total</th>
                  {showCost && <th className="text-right">Margin</th>}
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <Fragment key={order.orderId}>
                    <tr>
                      <td className="mono text-ink-2">{orderLabel(order.orderId)}</td>
                      <td>{buyerName(order.buyerId)}</td>
                      <td>
                        {order.currency ?? 'CAD'}
                        {order.currency === 'USD' && order.fxRate != null && (
                          <span className="text-muted text-[13px]"> @{order.fxRate}</span>
                        )}
                      </td>
                      <td>
                        <SalesOrderStatusBadge status={order.status} />
                      </td>
                      <td>
                        {order.status === 'quoted' ? (
                          <span className={quoteAgeDays(order) >= 7 ? 'text-danger' : undefined}>
                            {quoteAgeDays(order)}d
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{order.paymentMethod ?? '—'}</td>
                      <td className="text-right">
                        <Money amount={order.tax} size="md" />
                      </td>
                      <td className="text-right">
                        <Money amount={order.total} size="md" />
                      </td>
                      {showCost && (
                        <td className="text-right">
                          {margin(order, lineCostsByOrderId[order.orderId]) != null && (
                              <Money amount={margin(order, lineCostsByOrderId[order.orderId])!} size="md" />
                            )}
                        </td>
                      )}
                      <td className="text-right">
                        {order.status === 'quoted' && (
                          <button
                            type="button"
                            disabled={cancellingId === order.orderId}
                            onClick={() => void handleCancelQuote(order.orderId)}
                            className="btn-secondary btn-sm"
                          >
                            {cancellingId === order.orderId ? '…' : 'Cancel quote'}
                          </button>
                        )}
                        {order.status !== 'quoted' && order.status !== 'cancelled' && (
                          <div className="flex items-center justify-end gap-1">
                            <OverflowMenu
                              items={[
                                ...(canCreateOrReturn
                                  ? [{ label: 'Process return', onSelect: () => onReturn(order) }]
                                  : []),
                                {
                                  label: downloadingId === order.orderId ? 'Downloading…' : 'Download invoice',
                                  onSelect: () => void handleDownloadInvoice(order.orderId),
                                  disabled: downloadingId === order.orderId,
                                },
                                ...(order.confirmedAt
                                  ? [
                                      {
                                        label: reprintingId === order.orderId ? 'Reprinting…' : 'Reprint receipt',
                                        onSelect: () => void handleReprint(order),
                                        disabled: reprintingId === order.orderId,
                                      },
                                    ]
                                  : []),
                                ...((REALIZED_ORDER_STATUSES as readonly string[]).includes(order.status)
                                  ? [
                                      {
                                        label: costsOrderId === order.orderId ? 'Hide costs' : 'Costs',
                                        onSelect: () => void toggleCosts(order.orderId),
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                    {costsOrderId === order.orderId && (
                      <tr key={`${order.orderId}-costs`}>
                        <td colSpan={showCost ? 10 : 9}>
                          <OrderCostsPanel
                            costs={costsByOrder[order.orderId] ?? []}
                            costType={costType}
                            setCostType={setCostType}
                            costCurrency={costCurrency}
                            setCostCurrency={setCostCurrency}
                            costAmount={costAmount}
                            setCostAmount={setCostAmount}
                            costNote={costNote}
                            setCostNote={setCostNote}
                            addingCost={addingCost}
                            onAdd={() => void handleAddCost(order.orderId)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function OrderCostsPanel({
  costs,
  costType,
  setCostType,
  costCurrency,
  setCostCurrency,
  costAmount,
  setCostAmount,
  costNote,
  setCostNote,
  addingCost,
  onAdd,
}: {
  costs: OrderCost[]
  costType: OrderCostType
  setCostType: (t: OrderCostType) => void
  costCurrency: 'CAD' | 'USD'
  setCostCurrency: (c: 'CAD' | 'USD') => void
  costAmount: string
  setCostAmount: (v: string) => void
  costNote: string
  setCostNote: (v: string) => void
  addingCost: boolean
  onAdd: () => void
}) {
  return (
    <div className="card m-2 flex flex-col gap-3 p-3">
      {costs.length === 0 ? (
        <p className="text-muted text-[13px]">No costs recorded yet.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-[13px]">
          {costs.map((cost) => (
            <li key={cost.costId} className="flex justify-between gap-4">
              <span>
                {cost.type} — {cost.note || 'no note'}
              </span>
              <span className={cost.amountCAD < 0 ? 'text-danger' : undefined}>
                <Money amount={cost.amountCAD} size="sm" />
                {cost.currency === 'USD' && ` ($${(cost.amount / 100).toFixed(2)} USD)`}
              </span>
            </li>
          ))}
          <li className="flex justify-between gap-4 border-t border-line pt-1 font-semibold">
            <span>Total</span>
            <Money amount={costs.reduce((sum, c) => sum + c.amountCAD, 0) as Cents} size="sm" />
          </li>
        </ul>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="field">
          Type
          <select value={costType} onChange={(e) => setCostType(e.target.value as OrderCostType)} className="select">
            {COST_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Currency
          <select
            value={costCurrency}
            onChange={(e) => setCostCurrency(e.target.value as 'CAD' | 'USD')}
            className="select"
          >
            <option value="CAD">CAD</option>
            <option value="USD">USD</option>
          </select>
        </label>
        <label className="field">
          Amount
          <input
            type="number"
            step="0.01"
            value={costAmount}
            onChange={(e) => setCostAmount(e.target.value)}
            className="input"
            placeholder="0.00"
          />
        </label>
        <label className="field grow">
          Note
          <input value={costNote} onChange={(e) => setCostNote(e.target.value)} className="input" placeholder="Optional" />
        </label>
        <button type="button" disabled={addingCost || costAmount.trim() === ''} onClick={onAdd} className="btn-primary btn-sm">
          {addingCost ? '…' : 'Add cost'}
        </button>
      </div>
    </div>
  )
}
