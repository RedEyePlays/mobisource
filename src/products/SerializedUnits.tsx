import { useEffect, useState } from 'react'
import { collection, documentId, getDocs, limit, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { printHarvestedLabel } from '../printing/printClient'
import Money from '../components/Money'
import OverflowMenu from '../components/OverflowMenu'
import { StockItemStatusBadge } from '../components/StatusBadge'
import { donorStatusLabel, formatDate, modelLabel } from '../lib/labels'
import { ageTone, daysSince, serializedValueAtCost } from './productFilters'
import type { Cents, Donor, Sku, StockItem, StockItemCosts, Supplier } from '../types'

/** Units load only when a row is expanded, capped so one huge SKU can't stall the page. */
export const UNIT_LIMIT = 200

type Unit = StockItem & { id: string }

const AGE_CLASS = { ok: 'text-ink-2', warn: 'text-warn-ink', bad: 'text-bad-ink' } as const

// Suppliers is a short list (one doc per supplier) — fetched once per page
// visit, on the first expand that needs it, then shared by every row.
let suppliersPromise: Promise<Map<string, string>> | null = null
function supplierNames(): Promise<Map<string, string>> {
  suppliersPromise ??= getDocs(collection(db, 'suppliers'))
    .then((snap) => new Map(snap.docs.map((d) => [d.id, (d.data() as Supplier).name])))
    .catch((err) => {
      suppliersPromise = null
      throw err
    })
  return suppliersPromise
}

/** `where(documentId(), 'in', …)` takes at most 30 ids per query. */
async function getByIds<T>(collectionName: string, ids: string[]): Promise<Map<string, T>> {
  const out = new Map<string, T>()
  for (let i = 0; i < ids.length; i += 30) {
    const chunk = ids.slice(i, i + 30)
    const snap = await getDocs(query(collection(db, collectionName), where(documentId(), 'in', chunk)))
    for (const d of snap.docs) out.set(d.id, { id: d.id, ...d.data() } as T)
  }
  return out
}

/**
 * The expanded view of a serialized SKU: its units on the shelf (in stock
 * or reserved). Exactly one stockItems query, plus batched lookups for
 * the donors they came from and — manager+ only — their cost docs.
 */
export default function SerializedUnits({
  sku,
  showCost,
  onValue,
}: {
  sku: Sku
  showCost: boolean
  /** Reports Σ in-stock unit cost back to the row once known (manager+). */
  onValue?: (skuCode: string, value: Cents | null) => void
}) {
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [donors, setDonors] = useState<Map<string, Donor>>(new Map())
  const [suppliers, setSuppliers] = useState<Map<string, string>>(new Map())
  const [costs, setCosts] = useState<Map<string, Cents>>(new Map())
  const [error, setError] = useState('')
  const [printMessage, setPrintMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [viewing, setViewing] = useState<Donor | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'stockItems'),
            where('skuCode', '==', sku.skuCode),
            where('status', 'in', ['inStock', 'reserved']),
            limit(UNIT_LIMIT),
          ),
        )
        const loaded = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }) as Unit)
          .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0))
        const donorIds = [...new Set(loaded.map((u) => u.donorId).filter((id): id is string => Boolean(id)))]
        const [donorMap, supplierMap, costDocs] = await Promise.all([
          getByIds<Donor>('donors', donorIds),
          supplierNames(),
          // docs/SCHEMA.md §22 — cost docs are manager+; never requested for staff.
          showCost
            ? getByIds<StockItemCosts & { id: string }>('stockItemCosts', loaded.map((u) => u.itemId))
            : Promise.resolve(new Map<string, StockItemCosts & { id: string }>()),
        ])
        if (cancelled) return
        const costMap = new Map([...costDocs].map(([id, c]) => [id, c.allocatedCost]))
        setUnits(loaded)
        setDonors(donorMap)
        setSuppliers(supplierMap)
        setCosts(costMap)
        // Only a complete list can be summed — a capped one would understate the value.
        if (showCost && onValue) onValue(sku.skuCode, loaded.length < UNIT_LIMIT ? serializedValueAtCost(loaded, costMap) : null)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku.skuCode, showCost])

  function fromLabel(unit: Unit): string {
    const donor = unit.donorId ? donors.get(unit.donorId) : undefined
    if (!donor) return '—'
    const supplier = (donor.supplierId && suppliers.get(donor.supplierId)) || donor.supplierRef || 'Walk-in'
    return `${supplier} · ${formatDate(donor.purchaseDate.toDate())}`
  }

  async function printUnit(unit: Unit) {
    setPrintMessage(null)
    try {
      await printHarvestedLabel({ itemId: unit.itemId, skuCode: unit.skuCode, grade: unit.grade, model: sku.model ?? '' })
      setPrintMessage({ ok: true, text: `Printed a label for unit ${unit.itemId.slice(-6)}.` })
    } catch {
      setPrintMessage({ ok: false, text: "The label didn't print — check the print service." })
    }
  }

  function menu(unit: Unit) {
    const donor = unit.donorId ? donors.get(unit.donorId) : undefined
    return (
      <OverflowMenu
        label={`Actions for unit ${unit.itemId}`}
        items={[
          { label: 'Print unit label', onSelect: () => void printUnit(unit) },
          { label: 'View phone', onSelect: () => donor && setViewing(donor), disabled: !donor },
        ]}
      />
    )
  }

  function age(unit: Unit) {
    const days = daysSince(unit.createdAt?.toMillis?.() ?? null, Date.now())
    if (days == null) return <span className="text-ink-3">—</span>
    return <span className={`tabular-nums ${AGE_CLASS[ageTone(days)]}`}>{days}d</span>
  }

  if (error) return <p className="banner-danger">{error}</p>
  if (!units)
    return (
      <div className="loading-state py-4">
        <span className="spinner" />
        Loading units…
      </div>
    )
  if (units.length === 0) return <p className="py-2 text-[13px] text-ink-3">No units on the shelf.</p>

  return (
    <div className="flex flex-col gap-2">
      {printMessage && <p className={printMessage.ok ? 'banner-success' : 'banner-danger'}>{printMessage.text}</p>}

      {/* Phone: one compact card per unit */}
      <div className="flex flex-col gap-1.5 sm:hidden">
        {units.map((unit) => (
          <div key={unit.id} className="unit-card">
            <div className="flex items-center gap-2">
              <span className="grade">{unit.grade}</span>
              <StockItemStatusBadge status={unit.status} />
              <span className="mono">{unit.location || '—'}</span>
              <span className="ml-auto">{age(unit)}</span>
              {menu(unit)}
            </div>
            <div className="flex items-center justify-between gap-2 text-[12px] text-ink-3">
              <span className="min-w-0 truncate">{fromLabel(unit)}</span>
              {showCost && <Money amount={costs.get(unit.itemId) ?? (0 as Cents)} size="sm" />}
            </div>
          </div>
        ))}
      </div>

      {/* Desktop: units table */}
      <table className="table-base units-table hidden sm:table">
        <thead>
          <tr>
            <th>Unit</th>
            <th>Grade</th>
            <th>Status</th>
            <th>Bin</th>
            <th>From</th>
            {showCost && <th className="r">Cost</th>}
            <th className="r">Age</th>
            <th className="w-px" />
          </tr>
        </thead>
        <tbody>
          {units.map((unit) => (
            <tr key={unit.id}>
              <td className="mono">{unit.itemId.slice(-8)}</td>
              <td>
                <span className="grade">{unit.grade}</span>
              </td>
              <td>
                <StockItemStatusBadge status={unit.status} />
              </td>
              <td className="mono text-ink-2">{unit.location || '—'}</td>
              <td className="whitespace-nowrap text-ink-2">{fromLabel(unit)}</td>
              {showCost && (
                <td className="r">
                  <Money amount={costs.get(unit.itemId) ?? (0 as Cents)} size="sm" />
                </td>
              )}
              <td className="r">{age(unit)}</td>
              <td className="r">{menu(unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {units.length >= UNIT_LIMIT && (
        <p className="text-[12px] text-ink-3">Showing the oldest {UNIT_LIMIT} units on the shelf.</p>
      )}

      {viewing && (
        <>
          <div className="overlay-backdrop" onClick={() => setViewing(null)} />
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="phone-view-title">
            <h3 id="phone-view-title" className="section-title mb-3">
              {modelLabel(viewing.model)}
            </h3>
            <div className="mb-4">
              <p className="kv">
                <span>IMEI</span>
                <span className="mono">{viewing.imei || viewing.imeiBlankReason || '—'}</span>
              </p>
              <p className="kv">
                <span>Condition</span>
                <span>{viewing.condition}</span>
              </p>
              <p className="kv">
                <span>Status</span>
                <span>{donorStatusLabel(viewing.status)}</span>
              </p>
              <p className="kv">
                <span>Bought</span>
                <span>
                  {(viewing.supplierId && suppliers.get(viewing.supplierId)) || viewing.supplierRef || 'Walk-in'} ·{' '}
                  {formatDate(viewing.purchaseDate.toDate())}
                </span>
              </p>
              {viewing.notes && (
                <p className="kv">
                  <span>Notes</span>
                  <span className="text-right">{viewing.notes}</span>
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <button onClick={() => setViewing(null)} className="btn-secondary btn-sm">
                Close
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
