import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import type { Timestamp } from 'firebase/firestore'
import { db } from '../firebase'
import { printHarvestedLabel } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import Money, { formatMoney } from '../components/Money'
import { StockItemStatusBadge } from '../components/StatusBadge'
import OverflowMenu from '../components/OverflowMenu'
import { IconCheck, IconPrint, IconSearch } from '../components/icons'
import { formatDate, gradeLabel, modelLabel, partTypeLabel, skuLabel, stockItemStatusLabel } from '../lib/labels'
import type {
  BulkStock,
  BulkStockCosts,
  Cents,
  Donor,
  Grade,
  Sku,
  StockItem,
  StockItemCosts,
  StockItemStatus,
  Supplier,
} from '../types'
import { isAtLeast, useAuth } from '../AuthContext'
import FilterPill from './FilterPill'
import '../styles/home-inventory.css'

const STATUSES: readonly StockItemStatus[] = ['inStock', 'reserved', 'sold', 'scrapped', 'returned']
const GRADES: readonly Grade[] = ['A', 'B', 'C', 'N']
const PAGE_SIZE = 50

type StockItemRow = StockItem & { id: string }

function daysInStock(createdAt: Timestamp | undefined): number | null {
  if (!createdAt?.toDate) return null
  const ms = Date.now() - createdAt.toDate().getTime()
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)))
}

/** Past 30 days warns, past 60 alarms (reference: Inventory age column). */
function ageClass(days: number): string {
  if (days > 60) return 'text-bad-ink'
  if (days > 30) return 'text-warn-ink'
  return 'text-ink-2'
}

/** No longer on the shelf — no bin, retail or age to show. */
function isGone(status: StockItemStatus) {
  return status === 'sold' || status === 'scrapped'
}

export default function StockList({ onStartCount }: { onStartCount?: () => void } = {}) {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [items, setItems] = useState<StockItemRow[]>([])
  const [skusByCode, setSkusByCode] = useState<Record<string, Sku>>({})
  const [donorsById, setDonorsById] = useState<Record<string, Donor>>({})
  const [supplierNames, setSupplierNames] = useState<Record<string, string>>({})
  const [bulkStock, setBulkStock] = useState<BulkStock[]>([])
  const [allocatedCostByItemId, setAllocatedCostByItemId] = useState<Record<string, Cents>>({})
  const [avgLandedCostBySku, setAvgLandedCostBySku] = useState<Record<string, Cents>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const [view, setView] = useState<'parts' | 'bulk'>('parts')
  const [search, setSearch] = useState('')
  const [partTypeFilter, setPartTypeFilter] = useState<string | null>(null)
  const [modelFilter, setModelFilter] = useState<string | null>(null)
  const [gradeFilter, setGradeFilter] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [printing, setPrinting] = useState(false)
  const [printMessage, setPrintMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [itemsSnap, skusSnap, bulkSnap, donorsSnap, suppliersSnap, itemCostsSnap, bulkCostsSnap] = await Promise.all([
        getDocs(collection(db, 'stockItems')),
        getDocs(collection(db, 'skus')),
        getDocs(collection(db, 'bulkStock')),
        getDocs(collection(db, 'donors')),
        getDocs(collection(db, 'suppliers')),
        // docs/SCHEMA.md §22 — cost docs are manager+; never read for staff.
        showCost ? getDocs(collection(db, 'stockItemCosts')) : Promise.resolve(null),
        showCost ? getDocs(collection(db, 'bulkStockCosts')) : Promise.resolve(null),
      ])
      if (cancelled) return

      setItems(itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as StockItemRow))
      setSkusByCode(Object.fromEntries(skusSnap.docs.map((d) => [d.id, d.data() as Sku])))
      setDonorsById(Object.fromEntries(donorsSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() } as Donor])))
      setSupplierNames(Object.fromEntries(suppliersSnap.docs.map((d) => [d.id, (d.data() as Supplier).name])))
      setBulkStock(bulkSnap.docs.map((d) => d.data() as BulkStock))
      setAllocatedCostByItemId(
        Object.fromEntries((itemCostsSnap?.docs ?? []).map((d) => [d.id, (d.data() as StockItemCosts).allocatedCost])),
      )
      setAvgLandedCostBySku(
        Object.fromEntries((bulkCostsSnap?.docs ?? []).map((d) => [d.id, (d.data() as BulkStockCosts).avgLandedCost])),
      )
      setLoading(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey, showCost])

  // Accessory SKUs (docs/SCHEMA.md §21) have no partType/model at all —
  // stockItems never holds one (accessories are always bulk-tracked), but
  // skusByCode spans the whole catalog, so these filter out here.
  const partTypes = useMemo(
    () =>
      [...new Set(Object.values(skusByCode).map((s) => s.partType).filter((p): p is NonNullable<typeof p> => p != null))].sort(),
    [skusByCode],
  )
  const models = useMemo(
    () => [...new Set(Object.values(skusByCode).map((s) => s.model).filter((m): m is string => m != null))].sort(),
    [skusByCode],
  )

  function partName(item: StockItemRow): string {
    const sku = skusByCode[item.skuCode]
    return sku ? `${modelLabel(sku.model ?? '')} · ${partTypeLabel(sku.partType ?? '')}` : item.skuCode
  }

  function fromLabel(item: StockItemRow): string {
    const donor = item.donorId ? donorsById[item.donorId] : undefined
    if (!donor) return '—'
    const supplier = (donor.supplierId && supplierNames[donor.supplierId]) || donor.supplierRef || 'Walk-in'
    return `${supplier} · ${formatDate(donor.purchaseDate.toDate())}`
  }

  const q = search.trim().toLowerCase()
  const filteredItems = items.filter((item) => {
    const sku = skusByCode[item.skuCode]
    if (partTypeFilter && sku?.partType !== partTypeFilter) return false
    if (modelFilter && sku?.model !== modelFilter) return false
    if (gradeFilter && item.grade !== gradeFilter) return false
    if (statusFilter && item.status !== statusFilter) return false
    if (!q) return true
    return [partName(item), item.skuCode, String(sku?.skuNumber ?? ''), item.location, item.itemId].some((f) =>
      f.toLowerCase().includes(q),
    )
  })

  const filteredBulk = bulkStock
    .filter((b) => {
      if (!q) return true
      const sku = skusByCode[b.skuCode]
      return [b.skuCode, sku ? skuLabel(sku) : '', String(sku?.skuNumber ?? '')].some((f) => f.toLowerCase().includes(q))
    })
    .sort((a, b) => a.skuCode.localeCompare(b.skuCode))

  // Value on hand is always over ALL inStock items, independent of the
  // filters above — it's a standing total, not a filtered view.
  const inStockCount = items.filter((item) => item.status === 'inStock').length
  const stockItemsValue = items
    .filter((item) => item.status === 'inStock')
    .reduce((sum, item) => sum + (allocatedCostByItemId[item.itemId] ?? 0), 0)
  const bulkStockValue = bulkStock.reduce((sum, b) => sum + b.qtyOnHand * (avgLandedCostBySku[b.skuCode] ?? 0), 0)
  const valueOnHand = (stockItemsValue + bulkStockValue) as Cents

  const rows = view === 'parts' ? filteredItems : filteredBulk
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const pageItems = filteredItems.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)
  const pageBulk = filteredBulk.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE)

  function resetPage<T>(setter: (v: T) => void) {
    return (v: T) => {
      setter(v)
      setPage(0)
    }
  }

  async function printItems(toPrint: StockItemRow[]) {
    setPrinting(true)
    setPrintMessage(null)
    let failed = 0
    for (const item of toPrint) {
      try {
        const model = skusByCode[item.skuCode]?.model ?? ''
        await printHarvestedLabel({ itemId: item.itemId, skuCode: item.skuCode, grade: item.grade, model })
      } catch {
        failed += 1
      }
    }
    setPrinting(false)
    setPrintMessage(
      failed === 0
        ? { ok: true, text: toPrint.length === 1 ? `Printed a label for ${partName(toPrint[0])}.` : `Printed ${toPrint.length} labels.` }
        : { ok: false, text: `${failed} of ${toPrint.length} labels didn't print — check the print service.` },
    )
  }

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const allOnPageSelected = pageItems.length > 0 && pageItems.every((i) => selected.has(i.id))
  function toggleAllOnPage() {
    setSelected((s) => {
      const next = new Set(s)
      for (const i of pageItems) {
        if (allOnPageSelected) next.delete(i.id)
        else next.add(i.id)
      }
      return next
    })
  }

  const activeFilters = [
    statusFilter && stockItemStatusLabel(statusFilter),
    modelFilter && modelLabel(modelFilter),
    partTypeFilter && partTypeLabel(partTypeFilter),
    gradeFilter && `grade ${gradeFilter}`,
  ].filter(Boolean)

  function Age({ item }: { item: StockItemRow }) {
    const days = daysInStock(item.createdAt)
    if (days == null || isGone(item.status)) return <span className="text-ink-3">—</span>
    return <span className={`tabular-nums ${ageClass(days)}`}>{days}d</span>
  }

  function CostCell({ item }: { item: StockItemRow }) {
    const cost = allocatedCostByItemId[item.itemId] ?? (0 as Cents)
    return <Money amount={cost} size="sm" className={item.status === 'scrapped' ? 'text-ink-3' : ''} />
  }

  function RetailCell({ item }: { item: StockItemRow }) {
    const sku = skusByCode[item.skuCode]
    if (!sku || isGone(item.status)) return <span className="text-ink-3">—</span>
    return <Money amount={sku.listPriceRetail} size="sm" />
  }

  function rowMenu(item: StockItemRow) {
    return <OverflowMenu items={[{ label: 'Print label', onSelect: () => void printItems([item]) }]} label={`Actions for ${partName(item)}`} />
  }

  const selectedItems = items.filter((i) => selected.has(i.id))

  const summary = `${inStockCount} parts${showCost ? ` · ${formatMoney(valueOnHand)} at cost` : ''}`

  const footer = (shown: number, total: number, extra: ReactNode) => (
    <div className="table-foot">
      <span>
        Showing {shown} of {total}
        {extra}
      </span>
      {pageCount > 1 && (
        <span className="flex gap-1.5">
          <button onClick={() => setPage(Math.max(0, safePage - 1))} disabled={safePage === 0} className="btn-secondary btn-sm">
            Previous
          </button>
          <button
            onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
            disabled={safePage >= pageCount - 1}
            className="btn-secondary btn-sm"
          >
            Next
          </button>
        </span>
      )}
    </div>
  )

  return (
    <div className="px-4 py-5 sm:px-6">
      <PageHeader
        title="Inventory"
        subtitle={loading ? undefined : summary}
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-ghost hidden sm:inline-flex">
              Refresh
            </button>
            <button
              onClick={() => void printItems(selectedItems)}
              disabled={printing || selectedItems.length === 0}
              className="btn-secondary"
              title={selectedItems.length === 0 ? 'Select parts to print their labels' : undefined}
            >
              <IconPrint />
              {printing ? 'Printing…' : selectedItems.length ? `Print labels · ${selectedItems.length}` : 'Print labels'}
            </button>
            {onStartCount && (
              <button onClick={onStartCount} className="btn-primary">
                <IconCheck />
                Start count
              </button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <label className="search-field basis-full sm:basis-auto">
          <IconSearch />
          <input
            value={search}
            onChange={(e) => resetPage(setSearch)(e.target.value)}
            placeholder={view === 'parts' ? 'Search part, SKU #, bin…' : 'Search SKU, name, SKU #…'}
            aria-label="Search inventory"
          />
        </label>
        {view === 'parts' && (
          <>
            <FilterPill
              label="Status"
              value={statusFilter}
              options={STATUSES.map((s) => ({ value: s, label: stockItemStatusLabel(s) }))}
              onChange={resetPage(setStatusFilter)}
            />
            <FilterPill
              label="Model"
              value={modelFilter}
              options={models.map((m) => ({ value: m, label: modelLabel(m) }))}
              onChange={resetPage(setModelFilter)}
            />
            <FilterPill
              label="Part type"
              value={partTypeFilter}
              options={partTypes.map((p) => ({ value: p, label: partTypeLabel(p) }))}
              onChange={resetPage(setPartTypeFilter)}
            />
            <FilterPill
              label="Grade"
              value={gradeFilter}
              options={GRADES.map((g) => ({ value: g, label: gradeLabel(g) }))}
              onChange={resetPage(setGradeFilter)}
            />
          </>
        )}
        <div className="hidden flex-1 sm:block" />
        <div className="seg ml-auto sm:ml-0" role="tablist" aria-label="Stock type">
          {(['parts', 'bulk'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={view === v ? 'seg-item-on' : 'seg-item'}
              onClick={() => {
                setView(v)
                setPage(0)
              }}
            >
              {v === 'parts' ? 'Parts' : 'Bulk'}
            </button>
          ))}
        </div>
      </div>

      {printMessage && <p className={`${printMessage.ok ? 'banner-success' : 'banner-danger'} mb-3`}>{printMessage.text}</p>}

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : rows.length === 0 ? (
        <div className="empty-state">{view === 'parts' ? 'No stock items match these filters.' : 'No bulk stock matches.'}</div>
      ) : view === 'parts' ? (
        <>
          {/* Phone: cards */}
          <div className="flex flex-col gap-2 sm:hidden">
            {pageItems.map((item) => {
              const sku = skusByCode[item.skuCode]
              return (
                <div key={item.id} className="data-card">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="checkbox mt-1"
                      checked={selected.has(item.id)}
                      onChange={() => toggle(item.id)}
                      aria-label={`Select ${partName(item)}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{partName(item)}</p>
                      <p className="mono truncate">
                        #{sku?.skuNumber ?? '—'}
                        {item.location && ` · ${item.location}`}
                      </p>
                    </div>
                    {rowMenu(item)}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="grade">{item.grade}</span>
                    <StockItemStatusBadge status={item.status} />
                    <span className="text-[12px] text-ink-3">{fromLabel(item)}</span>
                  </div>
                  <div className="data-card-row border-t border-line-2 pt-2">
                    {showCost ? (
                      <span className="text-ink-3">
                        Cost <CostCell item={item} />
                      </span>
                    ) : (
                      <span />
                    )}
                    <span className="text-ink-3">
                      Retail <RetailCell item={item} />
                    </span>
                    <Age item={item} />
                  </div>
                </div>
              )
            })}
            <div className="panel">{footer(pageItems.length, filteredItems.length, null)}</div>
          </div>

          {/* Desktop: dense table */}
          <div className="table-wrap hidden sm:block">
            <table className="table-base">
              <thead>
                <tr>
                  <th className="w-9">
                    <input
                      type="checkbox"
                      className="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleAllOnPage}
                      aria-label="Select every part on this page"
                    />
                  </th>
                  <th>Part</th>
                  <th>Grade</th>
                  <th>Status</th>
                  <th>Bin</th>
                  <th>From</th>
                  {showCost && <th className="r">Cost</th>}
                  <th className="r">Retail</th>
                  <th className="r">Age</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => {
                  const sku = skusByCode[item.skuCode]
                  return (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          className="checkbox"
                          checked={selected.has(item.id)}
                          onChange={() => toggle(item.id)}
                          aria-label={`Select ${partName(item)}`}
                        />
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="font-medium">{partName(item)}</span>
                        <span className="mono ml-2">#{sku?.skuNumber ?? '—'}</span>
                      </td>
                      <td>
                        <span className="grade">{item.grade}</span>
                      </td>
                      <td>
                        <StockItemStatusBadge status={item.status} />
                      </td>
                      <td className="mono text-ink-2">{isGone(item.status) || !item.location ? '—' : item.location}</td>
                      <td className="whitespace-nowrap text-ink-2">{fromLabel(item)}</td>
                      {showCost && (
                        <td className="r">
                          <CostCell item={item} />
                        </td>
                      )}
                      <td className="r">
                        <RetailCell item={item} />
                      </td>
                      <td className="r">
                        <Age item={item} />
                      </td>
                      <td className="r">{rowMenu(item)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {footer(
              pageItems.length,
              filteredItems.length,
              activeFilters.length || q ? ` · ${[...activeFilters, q && `“${search.trim()}”`].filter(Boolean).join(', ')}` : '',
            )}
          </div>
        </>
      ) : (
        <>
          {/* Bulk: phone cards */}
          <div className="flex flex-col gap-2 sm:hidden">
            {pageBulk.map((b) => {
              const sku = skusByCode[b.skuCode]
              const low = b.qtyOnHand <= b.reorderPoint
              return (
                <div key={b.skuCode} className="data-card">
                  <p className="truncate font-medium">{sku ? skuLabel(sku) : b.skuCode}</p>
                  <p className="mono">#{sku?.skuNumber ?? '—'} · {b.skuCode}</p>
                  <div className="data-card-row border-t border-line-2 pt-2">
                    <span className={`badge ${low ? 'badge-red' : 'badge-green'}`}>{low ? 'Low' : 'In stock'}</span>
                    <span className="tabular-nums">
                      {b.qtyOnHand} on hand · reorder at {b.reorderPoint}
                    </span>
                  </div>
                  {showCost && (
                    <div className="data-card-row">
                      <span className="text-ink-3">Avg landed cost</span>
                      <Money amount={avgLandedCostBySku[b.skuCode] ?? (0 as Cents)} size="sm" />
                    </div>
                  )}
                </div>
              )
            })}
            <div className="panel">{footer(pageBulk.length, filteredBulk.length, null)}</div>
          </div>

          {/* Bulk: desktop table */}
          <div className="table-wrap hidden sm:block">
            <table className="table-base">
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Status</th>
                  <th className="r">On hand</th>
                  <th className="r">Reorder at</th>
                  {showCost && <th className="r">Avg landed cost</th>}
                  <th className="r">Retail</th>
                </tr>
              </thead>
              <tbody>
                {pageBulk.map((b) => {
                  const sku = skusByCode[b.skuCode]
                  const low = b.qtyOnHand <= b.reorderPoint
                  return (
                    <tr key={b.skuCode}>
                      <td className="whitespace-nowrap">
                        <span className="font-medium">{sku ? skuLabel(sku) : b.skuCode}</span>
                        <span className="mono ml-2">#{sku?.skuNumber ?? '—'}</span>
                      </td>
                      <td>
                        <span className={`badge ${low ? 'badge-red' : 'badge-green'}`}>{low ? 'Low' : 'In stock'}</span>
                      </td>
                      <td className={`r tabular-nums ${low ? 'font-semibold text-bad-ink' : ''}`}>{b.qtyOnHand}</td>
                      <td className="r tabular-nums text-ink-2">{b.reorderPoint}</td>
                      {showCost && (
                        <td className="r">
                          <Money amount={avgLandedCostBySku[b.skuCode] ?? (0 as Cents)} size="sm" />
                        </td>
                      )}
                      <td className="r">{sku ? <Money amount={sku.listPriceRetail} size="sm" /> : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {footer(pageBulk.length, filteredBulk.length, q ? ` · “${search.trim()}”` : '')}
          </div>
        </>
      )}
    </div>
  )
}
