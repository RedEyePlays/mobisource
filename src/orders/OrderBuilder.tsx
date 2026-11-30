import { useEffect, useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money, { formatMoney } from '../components/Money'
import type { Buyer, Cents, ForeignCents, OrderLine, PurchaseCurrency, StockItem } from '../types'

// createOrder's own response carries each line's unitCost for a manager+
// caller (docs/SCHEMA.md §22) — stripped server-side for staff, since it
// never lives on the stored salesOrders doc either. Optional here rather
// than on OrderLine itself, which mirrors only what's actually persisted.
type QuoteLine = OrderLine & { unitCost?: Cents }

interface CreateOrderResult {
  orderId: string
  subtotal: Cents
  tax: Cents
  total: Cents
  lines: QuoteLine[]
  currency: PurchaseCurrency
  fxRate: number | null
}

interface ConfirmOrderResult {
  orderId: string
  status: string
}

type StockItemRow = StockItem & { id: string }

export default function OrderBuilder({ onDone }: { onDone: () => void }) {
  const [buyers, setBuyers] = useState<Buyer[]>([])
  const [items, setItems] = useState<StockItemRow[]>([])
  const [buyerId, setBuyerId] = useState('')
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([])
  const [currency, setCurrency] = useState<PurchaseCurrency>('CAD')
  const [quoteFxRate, setQuoteFxRate] = useState('')
  const [usdPricesByItemId, setUsdPricesByItemId] = useState<Record<string, string>>({})
  const [confirmFxRate, setConfirmFxRate] = useState('')
  const [quote, setQuote] = useState<CreateOrderResult | null>(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    async function load() {
      const [buyersSnap, itemsSnap] = await Promise.all([
        getDocs(collection(db, 'buyers')),
        getDocs(query(collection(db, 'stockItems'), where('status', '==', 'inStock'))),
      ])
      setBuyers(buyersSnap.docs.map((d) => d.data() as Buyer))
      setItems(itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as StockItemRow))
    }
    load()
  }, [])

  function toggleItem(itemId: string) {
    setSelectedItemIds((ids) => (ids.includes(itemId) ? ids.filter((id) => id !== itemId) : [...ids, itemId]))
  }

  function setUsdPrice(itemId: string, value: string) {
    setUsdPricesByItemId((prices) => ({ ...prices, [itemId]: value }))
  }

  const isUsd = currency === 'USD'
  const usdPricesEntered = selectedItemIds.every((id) => usdPricesByItemId[id]?.trim())
  const canCreateQuote =
    !submitting &&
    buyerId !== '' &&
    selectedItemIds.length > 0 &&
    (!isUsd || (quoteFxRate.trim() !== '' && usdPricesEntered))

  async function handleCreateQuote() {
    setError('')
    setSubmitting(true)
    try {
      const createOrder = httpsCallable<Record<string, unknown>, CreateOrderResult>(functions, 'createOrder')
      const payload: Record<string, unknown> = { buyerId, itemIds: selectedItemIds, currency }
      if (isUsd) {
        payload.fxRate = Number(quoteFxRate)
        // USD cents per item, in the exact same order as selectedItemIds.
        payload.unitPricesOriginal = selectedItemIds.map((id) => Math.round(Number(usdPricesByItemId[id]) * 100))
      }
      const result = await createOrder(payload)
      setQuote(result.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirm() {
    setError('')
    setSubmitting(true)
    try {
      const confirmOrder = httpsCallable<Record<string, unknown>, ConfirmOrderResult>(functions, 'confirmOrder')
      const payload: Record<string, unknown> = { orderId: quote!.orderId }
      if (quote!.currency === 'USD') {
        payload.fxRate = Number(confirmFxRate)
      }
      await confirmOrder(payload)
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (quote) {
    const showCost = quote.lines.every((line) => line.unitCost != null)
    const margin = showCost
      ? quote.lines.reduce((sum, line) => sum + (line.unitPrice - line.unitCost!) * line.qty, 0)
      : null
    const quoteIsUsd = quote.currency === 'USD'
    return (
      <div className="mx-auto max-w-lg p-4 sm:p-6">
        <PageHeader title="Review quote" />
        <div className="table-wrap mb-4">
          <table className="table-base">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Price</th>
                {showCost && <th>Cost</th>}
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((line) => (
                <tr key={line.itemId}>
                  <td className="font-mono text-sm">{line.skuCode}</td>
                  <td>
                    {formatMoney(line.unitPrice)}
                    {line.unitPriceOriginal != null && (
                      <span className="text-muted text-sm"> (${((line.unitPriceOriginal as ForeignCents) / 100).toFixed(2)} USD)</span>
                    )}
                  </td>
                  {showCost && <td>{formatMoney(line.unitCost!)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card mb-4 flex flex-col gap-3 p-4">
          {quoteIsUsd && (
            <div className="flex items-center justify-between">
              <span className="text-muted text-sm">Currency:</span>
              <span className="num-md">USD @ {quote.fxRate}</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Subtotal (CAD):</span>
            <Money amount={quote.subtotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Tax:</span>
            <Money amount={quote.tax} size="md" />
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
            <span className="section-title">Total:</span>
            <Money amount={quote.total} size="hero" />
          </div>
          {showCost && (
            <div className="flex items-center justify-between">
              <span className="text-muted text-sm">Margin:</span>
              <Money amount={margin as Cents} size="md" />
            </div>
          )}
        </div>

        {quoteIsUsd && (
          <label className="field mb-4">
            Confirm rate (today's USD→CAD rate)
            <input
              type="number"
              step="0.0001"
              value={confirmFxRate}
              onChange={(e) => setConfirmFxRate(e.target.value)}
              className="input"
              placeholder="e.g. 1.38"
            />
          </label>
        )}

        {error && <p className="banner-danger mb-4">{error}</p>}

        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            onClick={handleConfirm}
            disabled={submitting || (quoteIsUsd && confirmFxRate.trim() === '')}
            className="btn-primary btn-block sm:w-auto"
          >
            Confirm order
          </button>
          <button onClick={onDone} className="btn-secondary btn-block sm:w-auto">
            Cancel
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg p-4 sm:p-6">
      <PageHeader title="Build order" />

      <label className="field mb-4">
        Buyer
        <select value={buyerId} onChange={(e) => setBuyerId(e.target.value)} className="select">
          <option value="">Select a buyer…</option>
          {buyers.map((buyer) => (
            <option key={buyer.buyerId} value={buyer.buyerId}>
              {buyer.name} ({buyer.tier})
            </option>
          ))}
        </select>
      </label>

      <label className="field mb-4">
        Currency
        <select
          value={currency}
          onChange={(e) => setCurrency(e.target.value as PurchaseCurrency)}
          className="select"
        >
          <option value="CAD">CAD</option>
          <option value="USD">USD (overseas deal)</option>
        </select>
      </label>

      {isUsd && (
        <label className="field mb-4">
          USD→CAD rate
          <input
            type="number"
            step="0.0001"
            value={quoteFxRate}
            onChange={(e) => setQuoteFxRate(e.target.value)}
            className="input"
            placeholder="e.g. 1.38"
          />
        </label>
      )}

      <p className="section-title mb-2">In-stock items</p>
      {items.length === 0 ? (
        <p className="text-muted mb-4">No in-stock items.</p>
      ) : (
        <div className="card mb-4 p-3">
          <div className="table-wrap">
            <table className="table-base">
              <thead>
                <tr>
                  <th></th>
                  <th>SKU</th>
                  <th>Grade</th>
                  {isUsd && <th>USD price</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedItemIds.includes(item.id)}
                        onChange={() => toggleItem(item.id)}
                        className="checkbox"
                      />
                    </td>
                    <td className="font-mono text-sm">{item.skuCode}</td>
                    <td>{item.grade}</td>
                    {isUsd && (
                      <td>
                        {selectedItemIds.includes(item.id) && (
                          <input
                            type="number"
                            step="0.01"
                            value={usdPricesByItemId[item.id] ?? ''}
                            onChange={(e) => setUsdPrice(item.id, e.target.value)}
                            className="input"
                            placeholder="$ USD"
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && <p className="banner-danger mb-4">{error}</p>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button onClick={handleCreateQuote} disabled={!canCreateQuote} className="btn-primary btn-block sm:w-auto">
          Create quote
        </button>
        <button onClick={onDone} className="btn-secondary btn-block sm:w-auto">
          Cancel
        </button>
      </div>
    </div>
  )
}
