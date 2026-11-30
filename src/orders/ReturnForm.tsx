import { useMemo, useState } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'
import { downloadCreditNotePdf } from './downloadCreditNote'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { orderLabel } from '../lib/labels'
import type { Cents, OrderLine, ReturnDisposition, ReturnReason, SalesOrder } from '../types'

const REASONS: readonly ReturnReason[] = ['DOA', 'wrongPart', 'changedMind']
const DISPOSITIONS: readonly ReturnDisposition[] = ['restock', 'writeOff']

interface LineState {
  qty: number
  reason: ReturnReason
  disposition: ReturnDisposition
}

interface ProcessReturnResult {
  returnId: string
  creditNoteNumber: number
  subtotal: Cents
  tax: Cents
  total: Cents
}

function lineKey(line: OrderLine): string {
  return line.itemId ?? line.skuCode
}

interface GroupedLine {
  key: string
  skuCode: string
  itemId?: string
  qty: number
}

// A sale-discount split (functions/src/lib/applyDiscounts.ts,
// docs/SCHEMA.md §21) can leave one bulk SKU on two order lines at two
// different prices. The cashier doesn't need to know that — they just enter
// one combined return qty per SKU, and processReturn's own pool-based
// consumption (processReturn.ts) draws it from whichever underlying line(s)
// it needs to. A serialized line's itemId is always unique, so it's always
// its own group of one.
function groupLines(lines: OrderLine[]): GroupedLine[] {
  const byKey = new Map<string, GroupedLine>()
  for (const line of lines) {
    const key = lineKey(line)
    const existing = byKey.get(key)
    if (existing) {
      existing.qty += line.qty
    } else {
      byKey.set(key, { key, skuCode: line.skuCode, itemId: line.itemId, qty: line.qty })
    }
  }
  return [...byKey.values()]
}

export default function ReturnForm({ order, onDone }: { order: SalesOrder; onDone: () => void }) {
  const groupedLines = useMemo(() => groupLines(order.lines), [order.lines])
  const [lineState, setLineState] = useState<Record<string, LineState>>(
    Object.fromEntries(groupedLines.map((line) => [line.key, { qty: 0, reason: 'DOA', disposition: 'restock' }])),
  )
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ProcessReturnResult | null>(null)
  const [downloading, setDownloading] = useState(false)

  function updateLine(key: string, patch: Partial<LineState>) {
    setLineState((s) => ({ ...s, [key]: { ...s[key], ...patch } }))
  }

  async function handleSubmit() {
    setError('')
    const lines = groupedLines
      .map((line) => ({ line, state: lineState[line.key] }))
      .filter(({ state }) => state.qty > 0)
      .map(({ line, state }) => ({
        skuCode: line.skuCode,
        ...(line.itemId ? { itemId: line.itemId } : {}),
        qty: state.qty,
        reason: state.reason,
        disposition: state.disposition,
      }))

    if (lines.length === 0) {
      setError('Enter a return quantity for at least one line.')
      return
    }

    setSubmitting(true)
    try {
      const processReturn = httpsCallable<{ orderId: string; lines: unknown }, ProcessReturnResult>(
        functions,
        'processReturn',
      )
      const response = await processReturn({ orderId: order.orderId, lines })
      setResult(response.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDownload() {
    if (!result) return
    setDownloading(true)
    try {
      await downloadCreditNotePdf(result.returnId)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setDownloading(false)
    }
  }

  if (result) {
    return (
      <div className="mx-auto max-w-lg p-4 sm:p-6">
        <PageHeader title="Return processed" />
        <div className="card mb-4 flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Credit note</span>
            <span className="num-md">#{result.creditNoteNumber}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Subtotal credited</span>
            <Money amount={result.subtotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-sm">Tax reversed</span>
            <Money amount={result.tax} size="md" />
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
            <span className="section-title">Total credited</span>
            <Money amount={result.total} size="hero" />
          </div>
        </div>

        {error && <p className="banner-danger mb-4">{error}</p>}

        <div className="flex flex-col gap-2 sm:flex-row">
          <button disabled={downloading} onClick={() => void handleDownload()} className="btn-primary btn-block sm:w-auto">
            {downloading ? '…' : 'Download credit note'}
          </button>
          <button onClick={onDone} className="btn-secondary btn-block sm:w-auto">
            Done
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6">
      <PageHeader title="Process a return" subtitle={`Order ${orderLabel(order.orderId)}`} />

      <div className="table-wrap mb-4">
        <table className="table-base">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Sold qty</th>
              <th>Return qty</th>
              <th>Reason</th>
              <th>Disposition</th>
            </tr>
          </thead>
          <tbody>
            {groupedLines.map((line) => {
              const key = line.key
              const state = lineState[key]
              return (
                <tr key={key}>
                  <td className="font-mono text-sm">
                    {line.skuCode}
                    {line.itemId && <div className="text-muted text-xs">{line.itemId}</div>}
                  </td>
                  <td>{line.qty}</td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      max={line.qty}
                      value={state.qty}
                      onChange={(e) => updateLine(key, { qty: Math.max(0, Math.min(line.qty, Number(e.target.value))) })}
                      className="input min-h-9 w-20 py-1 text-sm"
                    />
                  </td>
                  <td>
                    <select
                      value={state.reason}
                      onChange={(e) => updateLine(key, { reason: e.target.value as ReturnReason })}
                      className="select min-h-9 py-1 text-sm"
                      disabled={state.qty === 0}
                    >
                      {REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      value={state.disposition}
                      onChange={(e) => updateLine(key, { disposition: e.target.value as ReturnDisposition })}
                      className="select min-h-9 py-1 text-sm"
                      disabled={state.qty === 0}
                    >
                      {DISPOSITIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {error && <p className="banner-danger mb-4">{error}</p>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button disabled={submitting} onClick={() => void handleSubmit()} className="btn-primary btn-block sm:w-auto">
          {submitting ? '…' : 'Process return'}
        </button>
        <button onClick={onDone} className="btn-secondary btn-block sm:w-auto">
          Cancel
        </button>
      </div>
    </div>
  )
}
