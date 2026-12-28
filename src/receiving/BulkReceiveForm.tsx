import '../styles/screens.css'
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { supplierSkuMapLookupIds } from './supplierSkuMapId'
import { printBulkLabels } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import { skuLabel } from '../lib/labels'
import type { PurchaseCurrency, SalesConfig, Sku, Supplier, SupplierSkuMap } from '../types'

const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function dollarsToCents(value: string): number {
  return Math.round(Number(value) * 100)
}

interface LineState {
  key: number
  supplierSku: string
  skuCode: string
  resolution: 'unresolved' | 'resolved' | 'not-found'
  skuPickerQuery: string
  qty: string
  unitCost: string
  oversized: boolean
  overrideCurrency: PurchaseCurrency
  overrideAmount: string
}

function newLine(key: number): LineState {
  return {
    key,
    supplierSku: '',
    skuCode: '',
    resolution: 'unresolved',
    skuPickerQuery: '',
    qty: '',
    unitCost: '',
    oversized: false,
    overrideCurrency: 'CAD',
    overrideAmount: '',
  }
}

function matchesSku(sku: Sku, q: string): boolean {
  if (!q) return true
  return [sku.skuCode, String(sku.skuNumber ?? ''), skuLabel(sku), sku.barcode ?? ''].some((f) =>
    f.toLowerCase().includes(q),
  )
}

function CurrencySwitch({
  value,
  onChange,
  label,
}: {
  value: PurchaseCurrency
  onChange: (c: PurchaseCurrency) => void
  label: string
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {CURRENCIES.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          onClick={() => onChange(c)}
          className={value === c ? 'seg-item seg-item-on' : 'seg-item'}
        >
          {c}
        </button>
      ))}
    </div>
  )
}

export default function BulkReceiveForm({ onDone }: { onDone: () => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null)
  const [supplierId, setSupplierId] = useState('')
  const [addingSupplier, setAddingSupplier] = useState(false)
  const [newSupplierName, setNewSupplierName] = useState('')
  const [newSupplierCountry, setNewSupplierCountry] = useState('CA')
  const [newSupplierError, setNewSupplierError] = useState('')
  const [creatingSupplier, setCreatingSupplier] = useState(false)

  const [invoiceRef, setInvoiceRef] = useState('')
  const [currency, setCurrency] = useState<PurchaseCurrency>('USD')
  const [fxRate, setFxRate] = useState('')
  const [shippingKnown, setShippingKnown] = useState(true)
  const [shippingCurrency, setShippingCurrency] = useState<PurchaseCurrency>('CAD')
  const [shippingTotal, setShippingTotal] = useState('')
  const [hstPaid, setHstPaid] = useState('')
  const [lines, setLines] = useState<LineState[]>([newLine(0)])
  const [nextKey, setNextKey] = useState(1)
  const [bulkSkus, setBulkSkus] = useState<Sku[]>([])
  const [error, setError] = useState('')
  const [printWarning, setPrintWarning] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Active suppliers, active bulk SKUs (the only ones bulk receiving can
  // take), and the default USD rate from Settings to pre-fill the rate.
  useEffect(() => {
    let cancelled = false
    async function load() {
      const [supplierSnap, skuSnap, salesSnap] = await Promise.all([
        getDocs(collection(db, 'suppliers')),
        getDocs(collection(db, 'skus')),
        getDoc(doc(db, 'config', 'sales')).catch(() => null),
      ])
      if (cancelled) return
      setSuppliers(
        supplierSnap.docs
          .map((d) => d.data() as Supplier)
          .filter((s) => s.active)
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
      setBulkSkus(
        skuSnap.docs
          .map((d) => d.data() as Sku)
          .filter((s) => s.active && s.trackingMode === 'bulk')
          .sort((a, b) => skuLabel(a).localeCompare(skuLabel(b))),
      )
      const rate = salesSnap?.exists() ? (salesSnap.data() as SalesConfig).defaultUsdCadRate : null
      if (rate) setFxRate((current) => current || String(rate))
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const supplier = suppliers?.find((s) => s.supplierId === supplierId) ?? null
  const skuByCode = useMemo(() => new Map(bulkSkus.map((s) => [s.skuCode, s])), [bulkSkus])

  // A rate only when something on the receipt is in USD — same rule the
  // callable enforces (receiptNeedsFxRate).
  const needsRate =
    currency === 'USD' ||
    (shippingKnown && shippingCurrency === 'USD') ||
    lines.some((l) => l.oversized && l.overrideCurrency === 'USD')

  function updateLine(key: number, patch: Partial<LineState>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  // Supplier part numbers: the supplierId key first, then the legacy key
  // for this supplier's name (mappings from before receipts had a
  // supplierId). The callable re-keys a legacy hit when the receipt posts.
  async function resolveSupplierSku(line: LineState) {
    if (!supplier || !line.supplierSku.trim()) return
    try {
      const ids = supplierSkuMapLookupIds(supplier.supplierId, supplier.name, line.supplierSku)
      const current = await getDoc(doc(db, 'supplierSkuMap', ids.current))
      const hit = current.exists() ? current : ids.legacy ? await getDoc(doc(db, 'supplierSkuMap', ids.legacy)) : null
      if (hit?.exists()) {
        updateLine(line.key, { skuCode: (hit.data() as SupplierSkuMap).skuCode, resolution: 'resolved' })
      } else {
        updateLine(line.key, { skuCode: '', resolution: 'not-found' })
      }
    } catch {
      updateLine(line.key, { skuCode: '', resolution: 'not-found' })
    }
  }

  function changeSupplier(id: string) {
    setSupplierId(id)
    // A part number means something different at another supplier.
    setLines((ls) => ls.map((l) => ({ ...l, skuCode: '', resolution: 'unresolved' as const })))
  }

  async function handleCreateSupplier() {
    setNewSupplierError('')
    if (!newSupplierName.trim()) {
      setNewSupplierError('Enter the supplier name.')
      return
    }
    setCreatingSupplier(true)
    try {
      const createSupplier = httpsCallable<unknown, { supplierId: string }>(functions, 'createSupplier')
      const response = await createSupplier({
        name: newSupplierName.trim(),
        country: newSupplierCountry.trim().toUpperCase(),
        contact: {},
        notes: '',
      })
      const created: Supplier = {
        supplierId: response.data.supplierId,
        name: newSupplierName.trim(),
        country: newSupplierCountry.trim().toUpperCase(),
        contact: {},
        notes: '',
        active: true,
      }
      setSuppliers((list) => [...(list ?? []), created].sort((a, b) => a.name.localeCompare(b.name)))
      changeSupplier(created.supplierId)
      setAddingSupplier(false)
      setNewSupplierName('')
    } catch (err) {
      setNewSupplierError((err as Error).message)
    } finally {
      setCreatingSupplier(false)
    }
  }

  function addLine() {
    setLines((ls) => [...ls, newLine(nextKey)])
    setNextKey((k) => k + 1)
  }

  function removeLine(key: number) {
    setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : ls))
  }

  // Prints a batch of N bulk-part labels per line (N = the qty just
  // received) — same barcode on every unit, per docs/SCHEMA.md §2. Runs
  // after the receipt is already committed, so a print failure here never
  // blocks or reverses the receiving transaction.
  async function printLabelsFor(receivedLines: LineState[]): Promise<number> {
    const outcomes = await Promise.allSettled(
      receivedLines.map((line) => {
        const sku = skuByCode.get(line.skuCode)
        if (!sku) return Promise.reject(new Error(`SKU ${line.skuCode} not found for printing.`))
        return printBulkLabels({ skuCode: sku.skuCode, skuNumber: sku.skuNumber, name: skuLabel(sku) }, Number(line.qty))
      }),
    )
    return outcomes.filter((o) => o.status === 'rejected').length
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPrintWarning('')

    if (!supplier) {
      setError('Pick the supplier this invoice is from.')
      return
    }
    const unresolved = lines.find((l) => !l.skuCode)
    if (unresolved) {
      setError(`Map a SKU for supplier part number "${unresolved.supplierSku}" before submitting.`)
      return
    }

    setSubmitting(true)
    try {
      const receiveBulkShipment = httpsCallable(functions, 'receiveBulkShipment')
      await receiveBulkShipment({
        supplierId: supplier.supplierId,
        invoiceRef,
        currency,
        fxRate: needsRate ? Number(fxRate) : null,
        shipping: shippingKnown ? { currency: shippingCurrency, total: dollarsToCents(shippingTotal) } : null,
        hstPaidCAD: hstPaid ? dollarsToCents(hstPaid) : 0,
        lines: lines.map((l) => ({
          supplierSku: l.supplierSku,
          skuCode: l.skuCode,
          qty: Number(l.qty),
          unitCostOriginal: dollarsToCents(l.unitCost),
          shippingOverride: l.oversized ? { currency: l.overrideCurrency, amount: dollarsToCents(l.overrideAmount) } : null,
        })),
      })

      const failedCount = await printLabelsFor(lines)
      if (failedCount > 0) {
        setPrintWarning(
          `Shipment received. Labels for ${failedCount} of ${lines.length} line${lines.length === 1 ? '' : 's'} didn't print — check the print service is running, then reprint from Products.`,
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

  return (
    <div className="page-form">
      <PageHeader title="Receive a shipment" subtitle={supplier ? supplier.name : undefined} />
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="form-panel form-grid">
          <h3 className="panel-title sm:col-span-2">Invoice</h3>

          <div className="field sm:col-span-2">
            <label htmlFor="receive-supplier">Supplier</label>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                id="receive-supplier"
                value={supplierId}
                onChange={(e) => changeSupplier(e.target.value)}
                className="select sm:max-w-xs"
                required
              >
                <option value="">{suppliers === null ? 'Loading…' : 'Pick a supplier'}</option>
                {(suppliers ?? []).map((s) => (
                  <option key={s.supplierId} value={s.supplierId}>
                    {s.name}
                  </option>
                ))}
              </select>
              {!addingSupplier && (
                <button type="button" onClick={() => setAddingSupplier(true)} className="btn-ghost btn-sm self-start">
                  + New supplier
                </button>
              )}
            </div>
            {addingSupplier && (
              <div className="mt-2 flex flex-col gap-2 rounded-ctl border border-line p-3 sm:flex-row sm:items-end">
                <label className="field sm:flex-1">
                  New supplier name
                  <input value={newSupplierName} onChange={(e) => setNewSupplierName(e.target.value)} className="input" />
                </label>
                <label className="field sm:w-28">
                  Country
                  <input
                    value={newSupplierCountry}
                    onChange={(e) => setNewSupplierCountry(e.target.value)}
                    maxLength={2}
                    className="input uppercase"
                    aria-describedby="new-supplier-country-hint"
                  />
                </label>
                <div className="flex gap-2">
                  <button type="button" onClick={handleCreateSupplier} disabled={creatingSupplier} className="btn-secondary">
                    {creatingSupplier ? 'Adding…' : 'Add'}
                  </button>
                  <button type="button" onClick={() => setAddingSupplier(false)} className="btn-ghost">
                    Cancel
                  </button>
                </div>
                <span id="new-supplier-country-hint" className="sr-only">
                  Two-letter country code, for example CA or CN
                </span>
              </div>
            )}
            {newSupplierError && <p className="field-error">{newSupplierError}</p>}
          </div>

          <label className="field">
            Invoice ref
            <input value={invoiceRef} onChange={(e) => setInvoiceRef(e.target.value)} className="input" required />
          </label>

          <div className="field">
            <span>Invoice currency</span>
            <CurrencySwitch value={currency} onChange={setCurrency} label="Invoice currency" />
          </div>

          {needsRate ? (
            <label className="field">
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
              <span className="text-[12px] text-ink-3">
                {currency === 'USD'
                  ? 'Converts every USD amount on this invoice.'
                  : 'Only the USD shipping on this receipt converts at this rate.'}
              </span>
            </label>
          ) : (
            <div className="field">
              <span>FX rate</span>
              <p className="text-[13px] text-ink-3">Not needed — everything on this invoice is in CAD.</p>
            </div>
          )}

          <label className="field">
            HST paid on this shipment (CAD, if any)
            <input
              value={hstPaid}
              onChange={(e) => setHstPaid(e.target.value)}
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              className="input"
            />
          </label>
        </div>

        <div className="form-panel">
          <h3 className="panel-title mb-3">Shipping</h3>
          <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:gap-4">
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" checked={shippingKnown} onChange={() => setShippingKnown(true)} className="checkbox" />
              Known now
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="radio" checked={!shippingKnown} onChange={() => setShippingKnown(false)} className="checkbox" />
              Pending — apply it later
            </label>
          </div>
          {shippingKnown && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <CurrencySwitch value={shippingCurrency} onChange={setShippingCurrency} label="Shipping currency" />
              <input
                value={shippingTotal}
                onChange={(e) => setShippingTotal(e.target.value)}
                type="number"
                step="0.01"
                min="0"
                placeholder={`Total shipping (${shippingCurrency})`}
                aria-label={`Total shipping in ${shippingCurrency}`}
                className="input sm:flex-1"
                required
              />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="panel-title">Lines</h3>
          {lines.map((line) => {
            const sku = skuByCode.get(line.skuCode)
            return (
              <div key={line.key} className="form-panel">
                <div className="flex flex-col gap-2 sm:grid sm:grid-cols-4">
                  <label className="field">
                    Supplier part #
                    <input
                      value={line.supplierSku}
                      onChange={(e) => updateLine(line.key, { supplierSku: e.target.value, resolution: 'unresolved' })}
                      onBlur={() => resolveSupplierSku(line)}
                      className="input"
                      disabled={!supplier}
                      placeholder={supplier ? '' : 'Pick a supplier first'}
                      required
                    />
                  </label>
                  <label className="field">
                    Qty
                    <input
                      value={line.qty}
                      onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                      type="number"
                      min="1"
                      step="1"
                      className="input"
                      required
                    />
                  </label>
                  <label className="field">
                    Unit cost ({currency})
                    <input
                      value={line.unitCost}
                      onChange={(e) => updateLine(line.key, { unitCost: e.target.value })}
                      type="number"
                      min="0"
                      step="0.01"
                      className="input"
                      required
                    />
                  </label>
                  <div className="flex items-end">
                    {lines.length > 1 && (
                      <button type="button" onClick={() => removeLine(line.key)} className="btn-ghost btn-sm">
                        Remove line
                      </button>
                    )}
                  </div>
                </div>

                {line.resolution === 'resolved' && (
                  <p className="mt-2 text-[13px] text-ok-ink">
                    {sku ? skuLabel(sku) : line.skuCode}
                    {sku?.skuNumber != null && <span className="mono ml-2 text-ink-3">#{sku.skuNumber}</span>}
                    <button
                      type="button"
                      onClick={() => updateLine(line.key, { skuCode: '', resolution: 'not-found' })}
                      className="btn-ghost btn-sm ml-2"
                    >
                      Change
                    </button>
                  </p>
                )}
                {line.resolution === 'not-found' && (
                  <div className="mt-2">
                    <p className="mb-1 text-[13px] text-warn-ink">
                      {line.skuCode ? 'Pick a different SKU:' : 'No mapping for this part number yet — pick the SKU it is:'}
                    </p>
                    <input
                      value={line.skuPickerQuery}
                      onChange={(e) => updateLine(line.key, { skuPickerQuery: e.target.value })}
                      placeholder="Search name, SKU # or code"
                      aria-label="Search bulk SKUs"
                      className="input mb-1"
                    />
                    <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                      {bulkSkus
                        .filter((s) => matchesSku(s, line.skuPickerQuery.trim().toLowerCase()))
                        .slice(0, 20)
                        .map((s) => (
                          <button
                            type="button"
                            key={s.skuCode}
                            onClick={() => updateLine(line.key, { skuCode: s.skuCode, resolution: 'resolved' })}
                            className="card px-2 py-1.5 text-left text-[13px] active:bg-panel-2"
                          >
                            {skuLabel(s)}
                            {s.skuNumber != null && <span className="mono ml-2 text-ink-3">#{s.skuNumber}</span>}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                <label className="mt-2 flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={line.oversized}
                    onChange={(e) => updateLine(line.key, { oversized: e.target.checked })}
                    className="checkbox"
                  />
                  Oversized — flat per-unit shipping override
                </label>
                {line.oversized && (
                  <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <CurrencySwitch
                      value={line.overrideCurrency}
                      onChange={(c) => updateLine(line.key, { overrideCurrency: c })}
                      label="Override currency"
                    />
                    <input
                      value={line.overrideAmount}
                      onChange={(e) => updateLine(line.key, { overrideAmount: e.target.value })}
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={`Per-unit shipping (${line.overrideCurrency})`}
                      aria-label={`Per-unit shipping in ${line.overrideCurrency}`}
                      className="input flex-1"
                      required={line.oversized}
                    />
                  </div>
                )}
              </div>
            )
          })}
          <button type="button" onClick={addLine} className="btn-secondary self-start">
            + Add line
          </button>
        </div>

        {error && <p className="banner-danger">{error}</p>}

        {printWarning && (
          <div className="banner-warning flex flex-col gap-2">
            <p>{printWarning}</p>
            <button type="button" onClick={onDone} className="btn-secondary btn-sm self-start">
              Continue
            </button>
          </div>
        )}

        {!printWarning && (
          <div className="form-actions">
            <button type="submit" disabled={submitting} className="btn-primary">
              {submitting ? 'Receiving…' : 'Receive shipment'}
            </button>
            <button type="button" onClick={onDone} className="btn-secondary">
              Cancel
            </button>
          </div>
        )}
      </form>
    </div>
  )
}
