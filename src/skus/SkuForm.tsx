import { useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase'
import PageHeader from '../components/PageHeader'
import { partTypeLabel, accessoryCategoryLabel, formatDate, gradeLabel, skuLabel } from '../lib/labels'
import { defaultShowPrice, printBulkLabels } from '../printing/printClient'
import { cents } from '../types'
import type { AccessoryCategory, Cents, Grade, PartType, Sku, SkuKind, Source, TrackingMode } from '../types'

/** Just enough of the saved SKU to build its label — assembled from the
 * form/callable-result rather than refetched from Firestore, since every
 * field it needs is already in hand at save time. */
interface SavedSkuForLabel {
  skuCode: string
  skuNumber: number
  kind: SkuKind
  model?: string
  partType?: PartType
  grade?: Grade
  brand?: string
  displayName?: string
  listPriceRetail: Cents
}

// Mirrors functions/src/lib/generateSkuCode.ts / generateAccessorySkuCode.ts's
// enums (docs/SCHEMA.md §1). Not imported directly — the frontend bundle
// and the functions codebase are deployed independently, and these lists
// are small enough to duplicate rather than reach across that boundary.
const PART_TYPES: readonly PartType[] = [
  'SCRN', 'LOGIC', 'HOUSASM', 'HOUS', 'BGLS', 'BATT', 'CAMR', 'CAMF',
  'CHRG', 'NFC', 'SPKR', 'EARP', 'PROX', 'FLSH', 'TAPT',
]
const GRADES: readonly Grade[] = ['A', 'B', 'C', 'N']
const SOURCES: readonly Source[] = ['PULL', 'AFT', 'OEM']
const TRACKING_MODES: readonly TrackingMode[] = ['serialized', 'bulk']
const ACCESSORY_CATEGORIES: readonly AccessoryCategory[] = ['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR']

function centsToDollarsString(cents: number | undefined) {
  return cents == null ? '' : (cents / 100).toFixed(2)
}

function dollarsStringToCents(value: string): Cents {
  return cents(Math.round(Number(value) * 100))
}

interface SkuFormState {
  kind: SkuKind
  // part
  partType: PartType
  model: string
  grade: Grade
  source: Source
  expectedResale: string
  // accessory
  category: AccessoryCategory
  brand: string
  variant: string
  displayName: string
  barcode: string
  // shared
  trackingMode: TrackingMode
  listPriceRetail: string
  listPriceTier1: string
  listPriceTier2: string
  listPriceTier3: string
  quickAdd: boolean
}

// sku: null for create, or an existing SKU doc's data for edit (identity
// fields become read-only — see updateSku's immutable-fields rule).
export default function SkuForm({ sku, onDone }: { sku: Sku | null; onDone: () => void }) {
  const isEdit = Boolean(sku)
  const skuKind = sku?.kind ?? 'part'

  const [form, setForm] = useState<SkuFormState>({
    kind: skuKind,
    partType: sku?.partType ?? PART_TYPES[0],
    model: sku?.model ?? '',
    grade: sku?.grade ?? GRADES[0],
    source: sku?.source ?? SOURCES[0],
    expectedResale: centsToDollarsString(sku?.expectedResale),
    category: sku?.category ?? ACCESSORY_CATEGORIES[0],
    brand: sku?.brand ?? '',
    variant: sku?.variant ?? '',
    displayName: sku?.displayName ?? '',
    barcode: sku?.barcode ?? '',
    trackingMode: sku?.trackingMode ?? (skuKind === 'accessory' ? 'bulk' : TRACKING_MODES[0]),
    listPriceRetail: centsToDollarsString(sku?.listPriceRetail),
    listPriceTier1: centsToDollarsString(sku?.listPriceTier1),
    listPriceTier2: centsToDollarsString(sku?.listPriceTier2),
    listPriceTier3: centsToDollarsString(sku?.listPriceTier3),
    quickAdd: sku?.quickAdd ?? false,
  })
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Set right after a successful save (create or edit) — holds just
  // enough of the saved SKU to offer a "Print label" action without a
  // refetch. Clearing it (onDone/Cancel-after-save) is the only way back
  // to a blank form state.
  const [savedSku, setSavedSku] = useState<SavedSkuForLabel | null>(null)
  const [printShowPrice, setPrintShowPrice] = useState(false)
  const [printCopies, setPrintCopies] = useState('1')
  const [printing, setPrinting] = useState(false)
  const [printStatus, setPrintStatus] = useState<'ok' | 'error' | null>(null)

  const isAccessory = form.kind === 'accessory'

  function field<K extends keyof SkuFormState>(name: K) {
    return {
      value: form[name],
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setForm((f) => ({ ...f, [name]: e.target.value as SkuFormState[K] })),
    }
  }

  function setKind(kind: SkuKind) {
    setForm((f) => ({ ...f, kind, trackingMode: kind === 'accessory' ? 'bulk' : f.trackingMode }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const pricing = {
        listPriceRetail: dollarsStringToCents(form.listPriceRetail),
        listPriceTier1: dollarsStringToCents(form.listPriceTier1),
        listPriceTier2: dollarsStringToCents(form.listPriceTier2),
        listPriceTier3: dollarsStringToCents(form.listPriceTier3),
      }

      if (isEdit && sku) {
        const updateSku = httpsCallable(functions, 'updateSku')
        const updates: Record<string, unknown> = { skuCode: sku.skuCode, ...pricing, quickAdd: form.quickAdd }
        if (!isAccessory) {
          updates.expectedResale = dollarsStringToCents(form.expectedResale)
        } else {
          updates.displayName = form.displayName
          updates.barcode = form.barcode.trim() || null
        }
        await updateSku(updates)
        setSavedSku({
          skuCode: sku.skuCode,
          skuNumber: sku.skuNumber,
          kind: sku.kind ?? 'part',
          model: sku.model,
          partType: sku.partType,
          grade: sku.grade,
          brand: sku.brand,
          displayName: isAccessory ? form.displayName : sku.displayName,
          listPriceRetail: pricing.listPriceRetail,
        })
      } else {
        const createSku = httpsCallable<unknown, { skuCode: string; skuNumber: number }>(functions, 'createSku')
        const result = await createSku({
          kind: form.kind,
          trackingMode: form.trackingMode,
          quickAdd: form.quickAdd,
          ...pricing,
          ...(isAccessory
            ? {
                category: form.category,
                brand: form.brand,
                variant: form.variant,
                displayName: form.displayName,
                barcode: form.barcode.trim() || null,
              }
            : {
                partType: form.partType,
                model: form.model,
                grade: form.grade,
                source: form.source,
                expectedResale: dollarsStringToCents(form.expectedResale),
              }),
        })
        setSavedSku({
          skuCode: result.data.skuCode,
          skuNumber: result.data.skuNumber,
          kind: form.kind,
          model: isAccessory ? undefined : form.model,
          partType: isAccessory ? undefined : form.partType,
          grade: isAccessory ? undefined : form.grade,
          brand: isAccessory ? form.brand : undefined,
          displayName: isAccessory ? form.displayName : undefined,
          listPriceRetail: pricing.listPriceRetail,
        })
      }
      setPrintShowPrice(defaultShowPrice(form.kind))
      setPrintStatus(null)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handlePrintSaved() {
    if (!savedSku) return
    const copies = Math.max(1, Math.round(Number(printCopies || '1')))
    setPrinting(true)
    setPrintStatus(null)
    try {
      await printBulkLabels(
        {
          skuCode: savedSku.skuCode,
          skuNumber: savedSku.skuNumber,
          name: skuLabel(savedSku),
          ...(printShowPrice
            ? { showPrice: true, priceCents: savedSku.listPriceRetail, printDateLabel: formatDate(new Date()) }
            : {}),
        },
        copies,
      )
      setPrintStatus('ok')
    } catch {
      setPrintStatus('error')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div className="p-4 sm:p-6 md:mx-auto md:max-w-md">
      <PageHeader
        title={isEdit ? `Edit ${skuLabel(sku!)}` : 'New SKU'}
        subtitle={isEdit && sku ? `#${sku.skuNumber ?? '—'} · ${sku.skuCode}` : undefined}
      />
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="card flex flex-col gap-4 p-4">
          <p className="eyebrow">Identity</p>

          <label className="field">
            Kind
            <select value={form.kind} onChange={(e) => setKind(e.target.value as SkuKind)} disabled={isEdit} className="select">
              <option value="part">Part</option>
              <option value="accessory">Accessory</option>
            </select>
          </label>

          {!isAccessory ? (
            <>
              <label className="field">
                Part type
                <select {...field('partType')} disabled={isEdit} className="select">
                  {PART_TYPES.map((p) => (
                    <option key={p} value={p}>
                      {partTypeLabel(p)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Model
                <input {...field('model')} disabled={isEdit} className="input" placeholder="IP14P" required />
              </label>

              <label className="field">
                Grade
                <select {...field('grade')} disabled={isEdit} className="select">
                  {GRADES.map((g) => (
                    <option key={g} value={g}>
                      {gradeLabel(g)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Source
                <select {...field('source')} disabled={isEdit} className="select">
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Expected resale
                <input {...field('expectedResale')} type="number" step="0.01" min="0" className="input" required />
              </label>

              <label className="field">
                Tracking mode
                <select {...field('trackingMode')} disabled={isEdit} className="select">
                  {TRACKING_MODES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="field">
                Category
                <select {...field('category')} disabled={isEdit} className="select">
                  {ACCESSORY_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {accessoryCategoryLabel(c)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Brand
                <input
                  value={form.brand}
                  onChange={(e) => setForm((f) => ({ ...f, brand: e.target.value.toUpperCase() }))}
                  disabled={isEdit}
                  className="input font-mono"
                  placeholder="NEXOM"
                  required
                />
              </label>

              <label className="field">
                Variant
                <input
                  value={form.variant}
                  onChange={(e) => setForm((f) => ({ ...f, variant: e.target.value.toUpperCase() }))}
                  disabled={isEdit}
                  className="input font-mono"
                  placeholder="USBC1M"
                  required
                />
              </label>

              <label className="field">
                Display name
                <input {...field('displayName')} className="input" placeholder="USB-C cable, 1m" required />
              </label>

              <label className="field">
                Barcode (UPC/EAN, optional)
                <input {...field('barcode')} className="input font-mono" placeholder="012345678905" />
              </label>
            </>
          )}

          {isEdit && (
            <p className="text-muted text-sm">
              Identity fields are locked — create a new SKU to change them.
            </p>
          )}
        </div>

        <div className="card flex flex-col gap-4 p-4">
          <p className="eyebrow">Pricing</p>

          <label className="field">
            Retail price
            <input {...field('listPriceRetail')} type="number" step="0.01" min="0" className="input" required />
          </label>

          <label className="field">
            Tier 1 price (1-4 units)
            <input {...field('listPriceTier1')} type="number" step="0.01" min="0" className="input" required />
          </label>

          <label className="field">
            Tier 2 price (5-19 units)
            <input {...field('listPriceTier2')} type="number" step="0.01" min="0" className="input" required />
          </label>

          <label className="field">
            Tier 3 price (20+ units)
            <input {...field('listPriceTier3')} type="number" step="0.01" min="0" className="input" required />
          </label>
        </div>

        <div className="card flex flex-col gap-3 p-4">
          <p className="eyebrow">Flags</p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.quickAdd}
              onChange={(e) => setForm((f) => ({ ...f, quickAdd: e.target.checked }))}
              className="checkbox"
            />
            Quick-add button on the Sell screen
          </label>
        </div>

        {error && <p className="banner-danger">{error}</p>}

        {savedSku && (
          <div className="card flex flex-col gap-3 p-4">
            <p className="eyebrow">Saved — #{savedSku.skuNumber} · {savedSku.skuCode}</p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={printShowPrice}
                onChange={(e) => setPrintShowPrice(e.target.checked)}
                className="checkbox"
              />
              Show price on the label
            </label>
            <label className="field">
              Copies
              <input
                type="number"
                min="1"
                step="1"
                value={printCopies}
                onChange={(e) => setPrintCopies(e.target.value)}
                className="input"
              />
            </label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handlePrintSaved} disabled={printing} className="btn-secondary btn-sm">
                {printing ? 'Printing…' : 'Print label'}
              </button>
              {printStatus === 'ok' && <span className="text-xs text-emerald-600 dark:text-emerald-400">Printed</span>}
              {printStatus === 'error' && <span className="text-danger text-xs">Failed to print</span>}
            </div>
          </div>
        )}

        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          {!savedSku ? (
            <>
              <button type="submit" disabled={submitting} className="btn-primary sm:flex-1">
                Save
              </button>
              <button type="button" onClick={onDone} className="btn-secondary sm:flex-1">
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={onDone} className="btn-primary sm:flex-1">
              Done
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
