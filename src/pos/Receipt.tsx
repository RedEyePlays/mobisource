import Money, { formatMoney } from '../components/Money'
import { formatDate, formatTime } from '../lib/labels'
import type { Cents, OrderDiscounts, Payment } from '../types'

export interface ReceiptLine {
  skuCode: string
  label: string
  qty: number
  /** The server-resolved catalog price before any discount. */
  listUnitPrice: Cents
  /** The final price actually charged. */
  unitPrice: Cents
}

export interface ReceiptData {
  orderId: string
  buyerName: string
  /** docs/SCHEMA.md §21 — one or more payments, always summing to total. */
  payments: Payment[]
  lines: ReceiptLine[]
  subtotal: Cents
  tax: Cents
  taxRateBps: number
  total: Cents
  confirmedAt: Date
  /** Present only when at least one discount was applied. */
  discounts?: OrderDiscounts
  /** Only set right after a live cash charge — never stored, so a reprint never has this. */
  cashChange?: Cents
}

const PAYMENT_LABEL: Record<Payment['method'], string> = {
  cash: 'Cash',
  card: 'Card',
  eTransfer: 'e-Transfer',
}

export default function Receipt({
  receipt,
  onNewSale,
  closeLabel = 'New sale',
}: {
  receipt: ReceiptData
  onNewSale: () => void
  closeLabel?: string
}) {
  return (
    <div className="mx-auto max-w-lg p-4 sm:p-6">
      <div className="mb-4 flex gap-2 print:hidden">
        <button onClick={() => window.print()} className="btn-primary flex-1">
          Print receipt
        </button>
        <button onClick={onNewSale} className="btn-secondary flex-1">
          {closeLabel}
        </button>
      </div>

      <div className="receipt-print card p-6">
        <h2 className="page-title mb-1 text-center">MobiSource</h2>
        <p className="text-muted mb-4 text-center text-sm">
          {formatDate(receipt.confirmedAt)} at {formatTime(receipt.confirmedAt)} · Order {receipt.orderId}
        </p>

        <div className="table-wrap mb-4">
          <table className="table-base">
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((line, i) => {
                const discounted = line.unitPrice !== line.listUnitPrice
                return (
                  <tr key={`${line.skuCode}-${i}`}>
                    <td>
                      <div>{line.label}</div>
                      <div className="text-muted font-mono text-xs">{line.skuCode}</div>
                    </td>
                    <td>{line.qty}</td>
                    <td className="num-md">
                      {discounted && (
                        <div className="text-muted text-xs line-through">
                          {formatMoney((line.listUnitPrice * line.qty) as Cents)}
                        </div>
                      )}
                      {formatMoney((line.unitPrice * line.qty) as Cents)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {receipt.discounts && (
          <div className="mb-4 flex flex-col gap-1 text-sm">
            {receipt.discounts.lineOverrides.map((o, i) => (
              <p key={i} className="text-muted">
                {o.skuCode}: {formatMoney(o.listUnitPrice)} → {formatMoney(o.overriddenUnitPrice)} — {o.reason}
              </p>
            ))}
            {receipt.discounts.sale && (
              <p className="text-muted">
                Sale discount: {formatMoney(receipt.discounts.sale.amountCents)}
                {receipt.discounts.sale.type === 'percent' ? ` (${receipt.discounts.sale.value}%)` : ''} —{' '}
                {receipt.discounts.sale.reason}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Subtotal:</span>
            <Money amount={receipt.subtotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">
              {receipt.taxRateBps > 0 ? `HST (${receipt.taxRateBps / 100}%):` : 'Tax:'}
            </span>
            <Money amount={receipt.tax} size="md" />
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 pt-2 dark:border-slate-800">
            <span className="section-title">Total:</span>
            <Money amount={receipt.total} size="hero" />
          </div>
          {receipt.payments.length === 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-muted text-sm">Paid by:</span>
              <span>On account</span>
            </div>
          ) : (
            receipt.payments.map((p, i) => (
              <div key={i} className="flex items-center justify-between">
                <span className="text-muted text-sm">{PAYMENT_LABEL[p.method]}:</span>
                <Money amount={p.amount} size="md" />
              </div>
            ))
          )}
          {receipt.cashChange != null && (
            <div className="flex items-center justify-between">
              <span className="text-muted text-sm">Change:</span>
              <Money amount={receipt.cashChange} size="md" />
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Buyer:</span>
            <span>{receipt.buyerName}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
