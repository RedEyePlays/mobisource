import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'
import { printBulkLabels } from '../printing/printClient'
import { skuLabel } from '../lib/labels'
import { isAtLeast, useAuth } from '../AuthContext'
import { parseOpeningStockRows } from './openingStock'
import type { OpeningStockRow, RowErrors } from './openingStock'
import type { Sku } from '../types'

interface RowState extends OpeningStockRow {
  key: number
}

function matchesSku(sku: Sku, q: string): boolean {
  if (!q) return true
  return [skuLabel(sku), sku.skuCode, String(sku.skuNumber ?? ''), sku.barcode ?? ''].some((f) =>
    f.toLowerCase().includes(q),
  )
}

/**
 * Opening stock (docs/SCHEMA.md §7): bulk stock already on the shelf with
 * no invoice. Manager and owner only — the Products page shows the action
 * only to them, the callable enforces it, and this form refuses to render
 * for anyone else regardless. Rendered inside the Products side panel.
 */
export default function OpeningStockForm({
  skus,
  initialSkuCodes,
  onClose,
  onDone,
}: {
  /** The loaded catalog; the form offers only its active bulk SKUs. */
  skus: Sku[]
  /** Bulk SKUs selected on the Products page when the action was opened. */
  initialSkuCodes?: string[]
  onClose: () => void
  /** Called after a successful submission so the page can refresh counts. */
  onDone: () => void
}) {
  const { role } = useAuth()
  const bulkSkus = useMemo(
    () => skus.filter((s) => s.active && s.trackingMode === 'bulk').sort((a, b) => skuLabel(a).localeCompare(skuLabel(b))),
    [skus],
  )
  const skuByCode = useMemo(() => new Map(bulkSkus.map((s) => [s.skuCode, s])), [bulkSkus])

  const startCodes = (initialSkuCodes ?? []).filter((c) => skuByCode.has(c))
  const [rows, setRows] = useState<RowState[]>(
    (startCodes.length > 0 ? startCodes : ['']).map((skuCode, key) => ({ key, skuCode, qty: '', unitCost: '' })),
  )
  const [nextKey, setNextKey] = useState(rows.length)
  const [pickerQuery, setPickerQuery] = useState<Record<number, string>>({})
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<RowErrors[]>([])
  const [zeroCostToConfirm, setZeroCostToConfirm] = useState<string[]>([])
  const [zeroCostConfirmed, setZeroCostConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [printWarning, setPrintWarning] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!isAtLeast(role, 'manager')) return null

  function updateRow(key: number, patch: Partial<OpeningStockRow>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
    // Any edit invalidates an earlier "yes, $0 is right".
    setZeroCostConfirmed(false)
    setZeroCostToConfirm([])
  }

  function addRow() {
    setRows((rs) => [...rs, { key: nextKey, skuCode: '', qty: '', unitCost: '' }])
    setNextKey((k) => k + 1)
  }

  function removeRow(key: number) {
    setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPrintWarning('')
    const parsed = parseOpeningStockRows(rows)
    setErrors(parsed.errors)
    if (!parsed.ok) return

    if (parsed.zeroCostSkuCodes.length > 0 && !zeroCostConfirmed) {
      setZeroCostToConfirm(parsed.zeroCostSkuCodes)
      return
    }

    setSubmitting(true)
    try {
      const addOpeningStock = httpsCallable<unknown, { lines: { skuCode: string; qty: number }[] }>(
        functions,
        'addOpeningStock',
      )
      const response = await addOpeningStock({
        lines: parsed.lines,
        note,
        confirmZeroCost: parsed.zeroCostSkuCodes.length > 0 ? zeroCostConfirmed : false,
      })

      // Labels for what was added — same as after receiving. The stock is
      // already in; a print failure never undoes it.
      const outcomes = await Promise.allSettled(
        response.data.lines.map((line) => {
          const sku = skuByCode.get(line.skuCode)
          if (!sku) return Promise.reject(new Error(`SKU ${line.skuCode} not found for printing.`))
          return printBulkLabels({ skuCode: sku.skuCode, skuNumber: sku.skuNumber, name: skuLabel(sku) }, line.qty)
        }),
      )
      const failed = outcomes.filter((o) => o.status === 'rejected').length
      if (failed > 0) {
        setPrintWarning(
          `Opening stock added. Labels for ${failed} of ${outcomes.length} product${outcomes.length === 1 ? '' : 's'} didn't print — check the print service, then print from the product's ⋯ menu.`,
        )
      } else {
        onDone()
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (printWarning) {
    return (
      <div className="flex flex-col gap-3">
        <p className="banner-warning">{printWarning}</p>
        <button type="button" onClick={onDone} className="btn-primary self-start">
          Done
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      <p className="text-[13px] text-ink-2">
        Stock already on the shelf with no invoice. It adds to on hand and blends into the average cost like a receipt,
        but writes no receipt, supplier or HST.
      </p>
      <p className="banner-info text-[13px]">
        Bulk products only. Harvested parts come in through phones and teardowns; phones that were already torn down
        will come in with the spreadsheet import, which isn't built yet.
      </p>

      {rows.map((row, index) => {
        const e = errors[index] ?? {}
        const sku = skuByCode.get(row.skuCode)
        const q = (pickerQuery[row.key] ?? '').trim().toLowerCase()
        return (
          <div key={row.key} className="form-panel flex flex-col gap-3">
            <div className="field">
              <span id={`os-sku-${row.key}`}>Product</span>
              {sku ? (
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span>
                    {skuLabel(sku)}
                    {sku.skuNumber != null && <span className="mono ml-2 text-ink-3">#{sku.skuNumber}</span>}
                  </span>
                  <button type="button" onClick={() => updateRow(row.key, { skuCode: '' })} className="btn-ghost btn-sm">
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={pickerQuery[row.key] ?? ''}
                    onChange={(ev) => setPickerQuery((p) => ({ ...p, [row.key]: ev.target.value }))}
                    placeholder="Search name, SKU # or code"
                    aria-labelledby={`os-sku-${row.key}`}
                    className="input"
                  />
                  <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                    {bulkSkus
                      .filter((s) => matchesSku(s, q))
                      .slice(0, 12)
                      .map((s) => (
                        <button
                          type="button"
                          key={s.skuCode}
                          onClick={() => updateRow(row.key, { skuCode: s.skuCode })}
                          className="card px-2 py-1.5 text-left text-[13px] active:bg-panel-2"
                        >
                          {skuLabel(s)}
                          {s.skuNumber != null && <span className="mono ml-2 text-ink-3">#{s.skuNumber}</span>}
                        </button>
                      ))}
                  </div>
                </>
              )}
              {e.skuCode && <p className="field-error">{e.skuCode}</p>}
            </div>

            <div className="form-grid">
              <label className="field">
                Qty
                <input
                  value={row.qty}
                  onChange={(ev) => updateRow(row.key, { qty: ev.target.value })}
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  className="input"
                  aria-invalid={!!e.qty}
                />
                {e.qty && <span className="field-error">{e.qty}</span>}
              </label>
              <label className="field">
                Unit cost (CAD)
                <input
                  value={row.unitCost}
                  onChange={(ev) => updateRow(row.key, { unitCost: ev.target.value })}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  className="input"
                  aria-invalid={!!e.unitCost}
                />
                {e.unitCost && <span className="field-error">{e.unitCost}</span>}
              </label>
            </div>

            {rows.length > 1 && (
              <button type="button" onClick={() => removeRow(row.key)} className="btn-ghost btn-sm self-start">
                Remove
              </button>
            )}
          </div>
        )
      })}

      <button type="button" onClick={addRow} className="btn-secondary self-start">
        + Add product
      </button>

      <label className="field">
        Note (optional)
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          placeholder="counted Dec 1"
          className="input"
        />
      </label>

      {zeroCostToConfirm.length > 0 && (
        <div className="banner-warning flex flex-col gap-2" role="alert">
          <p>
            {zeroCostToConfirm.map((c) => (skuByCode.get(c) ? skuLabel(skuByCode.get(c)!) : c)).join(', ')}{' '}
            {zeroCostToConfirm.length === 1 ? 'has' : 'have'} a $0.00 cost. Every sale of{' '}
            {zeroCostToConfirm.length === 1 ? 'it' : 'them'} will look like pure margin.
          </p>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={zeroCostConfirmed}
              onChange={(e) => setZeroCostConfirmed(e.target.checked)}
              className="checkbox"
            />
            Yes, these really cost $0
          </label>
        </div>
      )}

      {error && <p className="banner-danger">{error}</p>}

      <div className="form-actions">
        <button
          type="submit"
          disabled={submitting || (zeroCostToConfirm.length > 0 && !zeroCostConfirmed)}
          className="btn-primary"
        >
          {submitting ? 'Adding…' : 'Add opening stock'}
        </button>
        <button type="button" onClick={onClose} className="btn-secondary">
          Cancel
        </button>
      </div>
    </form>
  )
}
