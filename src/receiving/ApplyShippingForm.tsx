import '../styles/screens.css'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money, { formatMoney } from '../components/Money'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { receiptCurrency, receiptLineOriginalCost } from './receiptCurrency'
import type { BulkReceipt, BulkReceiptLine, Cents, PurchaseCurrency } from '../types'

const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function dollarsToCents(value: string): number {
  return Math.round(Number(value) * 100)
}

interface OverrideState {
  oversized: boolean
  currency: PurchaseCurrency
  amount: string
}

interface ApplyResult {
  totalDiscrepancyCAD: Cents
}

export default function ApplyShippingForm({
  receipt,
  onBack,
  onDone,
}: {
  receipt: BulkReceipt
  onBack: () => void
  onDone: () => void
}) {
  const [shippingCurrency, setShippingCurrency] = useState<PurchaseCurrency>('CAD')
  const [shippingTotal, setShippingTotal] = useState('')
  const [overrides, setOverrides] = useState<Record<string, OverrideState>>(
    Object.fromEntries(receipt.lines.map((l) => [l.skuCode, { oversized: false, currency: 'CAD', amount: '' }])),
  )
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ApplyResult | null>(null)
  // A CAD invoice has no rate. It needs one only if this late bill (or an
  // override) is in USD; it then becomes the receipt's rate.
  const [fxRate, setFxRate] = useState('')
  const invoiceCurrency = receiptCurrency(receipt)
  const needsNewRate =
    receipt.fxRate == null &&
    (shippingCurrency === 'USD' || Object.values(overrides).some((o) => o.oversized && o.currency === 'USD'))

  function updateOverride(skuCode: string, patch: Partial<OverrideState>) {
    setOverrides((o) => ({ ...o, [skuCode]: { ...o[skuCode], ...patch } }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const applyReceiptShipping = httpsCallable<unknown, ApplyResult>(functions, 'applyReceiptShipping')
      const lineOverrides = Object.entries(overrides)
        .filter(([, o]) => o.oversized)
        .map(([skuCode, o]) => ({ skuCode, currency: o.currency, amount: dollarsToCents(o.amount) }))

      const response = await applyReceiptShipping({
        receiptId: receipt.receiptId,
        shipping: { currency: shippingCurrency, total: dollarsToCents(shippingTotal) },
        lineOverrides,
        ...(needsNewRate ? { fxRate: Number(fxRate) } : {}),
      })
      setResult(response.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    return (
      <div className="page-form">
        <PageHeader title="Shipping applied" />
        <p>
          {receipt.supplier} / {receipt.invoiceRef} landed costs updated.
        </p>
        {result.totalDiscrepancyCAD > 0 ? (
          <div className="banner-warning mt-3">
            {formatMoney(result.totalDiscrepancyCAD)} of shipping couldn't be absorbed — those units had already
            sold before this landed, and their recorded cost was left alone. See the receipt for the breakdown.
          </div>
        ) : (
          <p className="text-muted mt-2">Every unit was still on hand — no discrepancy.</p>
        )}
        <button onClick={onDone} className="btn-primary mt-4">
          Done
        </button>
      </div>
    )
  }

  const columns: DataListColumn<BulkReceiptLine>[] = [
    { key: 'sku', header: 'SKU', cardTitle: true, cell: (l) => <span className="font-mono">{l.skuCode}</span> },
    { key: 'qty', header: 'Qty', cell: (l) => l.qty },
    {
      key: 'unitCostOriginal',
      header: `Unit cost (${invoiceCurrency})`,
      cell: (l) => {
        const { currency, unitCostOriginal } = receiptLineOriginalCost(receipt, l)
        return currency === 'CAD' ? (
          <Money amount={unitCostOriginal as Cents} size="sm" />
        ) : (
          <span className="tabular-nums">US{formatMoney(unitCostOriginal as Cents)}</span>
        )
      },
    },
    { key: 'unitCost', header: 'Unit cost (CAD)', cell: (l) => <Money amount={l.unitCostCAD} size="sm" /> },
    {
      key: 'override',
      header: 'Oversized override',
      cell: (line) => {
        const override = overrides[line.skuCode]
        return (
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={override.oversized}
                onChange={(e) => updateOverride(line.skuCode, { oversized: e.target.checked })}
                className="checkbox"
              />
              Flat per-unit
            </label>
            {override.oversized && (
              <div className="flex gap-1">
                <select
                  value={override.currency}
                  onChange={(e) => updateOverride(line.skuCode, { currency: e.target.value as PurchaseCurrency })}
                  className="select w-auto"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  value={override.amount}
                  onChange={(e) => updateOverride(line.skuCode, { amount: e.target.value })}
                  type="number"
                  min="0"
                  step="0.01"
                  className="input w-24"
                  required={override.oversized}
                />
              </div>
            )}
          </div>
        )
      },
    },
  ]

  return (
    <div className="page-form">
      <button onClick={onBack} className="text-muted mb-2">
        ← Back to pending receipts
      </button>
      <PageHeader title="Apply shipping" subtitle={`${receipt.supplier} / ${receipt.invoiceRef}`} />
      <p className="text-muted mb-4">
        {invoiceCurrency} invoice ·{' '}
        {receipt.fxRate != null ? `FX rate captured at receiving: ${receipt.fxRate}` : 'no FX rate (nothing in USD yet)'}
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
          <select
            value={shippingCurrency}
            onChange={(e) => setShippingCurrency(e.target.value as PurchaseCurrency)}
            className="select sm:w-auto"
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            value={shippingTotal}
            onChange={(e) => setShippingTotal(e.target.value)}
            type="number"
            step="0.01"
            min="0"
            placeholder="Total shipping"
            className="input sm:flex-1"
            required
          />
        </div>

        {needsNewRate && (
          <label className="field sm:max-w-xs">
            FX rate (USD→CAD)
            <input
              value={fxRate}
              onChange={(e) => setFxRate(e.target.value)}
              type="number"
              step="0.0001"
              min="0"
              className="input"
              required
            />
            <span className="text-[12px] text-ink-3">This CAD invoice has no rate yet — it converts only the USD shipping.</span>
          </label>
        )}
        <DataList items={receipt.lines} getRowKey={(l) => l.skuCode} columns={columns} emptyMessage="No lines." />

        {error && <p className="banner-danger">{error}</p>}

        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" disabled={submitting} className="btn-primary">
            Apply shipping
          </button>
          <button type="button" onClick={onBack} className="btn-secondary">
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
