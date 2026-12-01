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
    <div className="mx-auto w-full max-w-lg px-4 pt-3.5 pb-24 sm:px-6 sm:pt-5">
      <div className="mb-4 flex gap-2 print:hidden">
        <button onClick={() => window.print()} className="btn-primary flex-1">
          Print receipt
        </button>
        <button onClick={onNewSale} className="btn-secondary flex-1">
          {closeLabel}
        </button>
      </div>

      <div className="receipt-print panel p-6">
        <h2 className="mb-1 text-center text-[20px] font-bold tracking-[-0.02em]">MobiSource</h2>
        <p className="mb-4 text-center text-[12.5px] text-ink-3">
          {formatDate(receipt.confirmedAt)} at {formatTime(receipt.confirmedAt)} · Order {receipt.orderId}
        </p>

        <div className="mb-4 overflow-x-auto">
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
                      <div className="mono text-ink-3">{line.skuCode}</div>
                    </td>
                    <td>{line.qty}</td>
                    <td className="text-right font-semibold tabular-nums">
                      {discounted && (
                        <div className="text-[12px] font-normal text-ink-3 line-through">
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
          <div className="mb-4 flex flex-col gap-1 text-[12.5px]">
            {receipt.discounts.lineOverrides.map((o, i) => (
              <p key={i} className="text-ink-3">
                {o.skuCode}: {formatMoney(o.listUnitPrice)} → {formatMoney(o.overriddenUnitPrice)} — {o.reason}
              </p>
            ))}
            {receipt.discounts.sale && (
              <p className="text-ink-3">
                Sale discount: {formatMoney(receipt.discounts.sale.amountCents)}
                {receipt.discounts.sale.type === 'percent' ? ` (${receipt.discounts.sale.value}%)` : ''} —{' '}
                {receipt.discounts.sale.reason}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5 border-t border-line pt-3">
          <div className="flex items-center justify-between">
            <span className="text-ink-2">Subtotal:</span>
            <Money amount={receipt.subtotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-ink-2">
              {receipt.taxRateBps > 0 ? `HST (${receipt.taxRateBps / 100}%):` : 'Tax:'}
            </span>
            <Money amount={receipt.tax} size="md" />
          </div>
          <div className="flex items-center justify-between border-t border-dashed border-line pt-2.5">
            <span className="font-semibold">Total</span>
            <Money amount={receipt.total} size="hero" />
          </div>
          {receipt.payments.length === 0 ? (
            <div className="flex items-center justify-between">
              <span className="text-ink-2">Paid by:</span>
              <span>On account</span>
            </div>
          ) : (
            receipt.payments.map((p, i) => (
              <div key={i} className="flex items-center justify-between">
                <span className="text-ink-2">{PAYMENT_LABEL[p.method]}:</span>
                <Money amount={p.amount} size="md" />
              </div>
            ))
          )}
          {receipt.cashChange != null && (
            <div className="flex items-center justify-between">
              <span className="text-ink-2">Change:</span>
              <Money amount={receipt.cashChange} size="md" />
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-ink-2">Buyer:</span>
            <span>{receipt.buyerName}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
