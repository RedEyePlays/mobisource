import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { collection, getCountFromServer, getDocs, orderBy, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { defaultShowPrice, printBulkLabels } from '../printing/printClient'
import type { SkuLabelFields } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import Money, { formatMoney } from '../components/Money'
import OverflowMenu from '../components/OverflowMenu'
import FilterPill from '../inventory/FilterPill'
import SkuForm from '../skus/SkuForm'
import { unnumberedSkuBannerText, unnumberedSkuCount } from '../skus/unnumberedSkus'
import {
  IconCheck,
  IconChevronRight,
  IconLayers,
  IconPlus,
  IconPrint,
  IconSearch,
  IconTruck,
} from '../components/icons'
import {
  accessoryCategoryLabel,
  formatDate,
  modelLabel,
  partTypeLabel,
  skuKindLabel,
  skuLabel,
} from '../lib/labels'
import { isAtLeast, useAuth } from '../AuthContext'
import OpeningStockForm from './OpeningStockForm'
import SidePanel from './SidePanel'
import PrintLabelDialog from './PrintLabelDialog'
import SerializedUnits from './SerializedUnits'
import BulkDetail from './BulkDetail'
import {
  DEFAULT_FILTERS,
  bulkValueAtCost,
  filterProducts,
  isLowStock,
  kindOf,
} from './productFilters'
import type { KindView, ProductFilters } from './productFilters'
import type { AccessoryCategory, BulkStock, BulkStockCosts, Cents, Sku } from '../types'
import '../styles/home-inventory.css'
import '../styles/screens.css'
import '../styles/products.css'

const PAGE_SIZE = 50
const ACCESSORY_CATEGORIES: readonly AccessoryCategory[] = ['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR']

interface SerializedCounts {
  onHand: number
  reserved: number
}

type Panel = { kind: 'new' } | { kind: 'edit'; sku: Sku } | { kind: 'opening' } | null

/**
 * Products — the catalog and its stock on one page, one row per SKU.
 *
 * What stays cheap at a few thousand SKUs and tens of thousands of units:
 *  - On load: `skus` (whole catalog, filtered/searched in memory),
 *    `bulkStock` (one small doc per bulk SKU — on hand, reorder point, the
 *    low-stock filter) and, manager+ only, `bulkStockCosts` (same size).
 *  - Per visible page (50 rows): two `getCountFromServer` counts per
 *    serialized SKU (inStock, reserved), cached by skuCode — the count runs
 *    server-side, no unit docs download.
 *  - Per expanded row only: the units (one stockItems query, capped) or a
 *    bulk SKU's last receipts.
 */
export default function ProductsPage({
  onReceiveStock,
  onStartCount,
}: {
  onReceiveStock?: () => void
  onStartCount?: () => void
}) {
  const { role } = useAuth()
  // docs/SCHEMA.md §22: staff see on hand, retail and units; cost, value,
  // and creating/editing products are manager+.
  const isManager = isAtLeast(role, 'manager')

  const [skus, setSkus] = useState<Sku[]>([])
  const [bulkByCode, setBulkByCode] = useState<Map<string, BulkStock>>(new Map())
  const [avgCostByCode, setAvgCostByCode] = useState<Map<string, Cents>>(new Map())
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const [filters, setFilters] = useState<ProductFilters>(DEFAULT_FILTERS)
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [serializedCounts, setSerializedCounts] = useState<Record<string, SerializedCounts>>({})
  const [serializedValue, setSerializedValue] = useState<Record<string, Cents | null>>({})

  const [panel, setPanel] = useState<Panel>(null)
  const [printDialogSku, setPrintDialogSku] = useState<Sku | null>(null)
  const [printMessage, setPrintMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [bulkCopies, setBulkCopies] = useState('1')
  const [bulkPrinting, setBulkPrinting] = useState(false)
  const [actionError, setActionError] = useState('')
  const [assigningNumbers, setAssigningNumbers] = useState(false)
  const [assignedMessage, setAssignedMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setLoadError('')
      try {
        const [skusSnap, bulkSnap, costsSnap] = await Promise.all([
          getDocs(query(collection(db, 'skus'), orderBy('skuCode'))),
          getDocs(collection(db, 'bulkStock')),
          // docs/SCHEMA.md §22 — cost docs are manager+; never read for staff.
          isManager ? getDocs(collection(db, 'bulkStockCosts')) : Promise.resolve(null),
        ])
        if (cancelled) return
        setSkus(skusSnap.docs.map((d) => d.data() as Sku))
        setBulkByCode(new Map(bulkSnap.docs.map((d) => [d.id, d.data() as BulkStock])))
        setAvgCostByCode(
          new Map((costsSnap?.docs ?? []).map((d) => [d.id, (d.data() as BulkStockCosts).avgLandedCost])),
        )
        setSerializedCounts({})
        setSerializedValue({})
      } catch (err) {
        if (!cancelled) setLoadError((err as Error).message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [refreshKey, isManager])

  const filtered = useMemo(() => filterProducts(skus, filters, bulkByCode, skuLabel), [skus, filters, bulkByCode])
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const pageSkus = useMemo(
    () => filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [filtered, safePage],
  )
  const unnumberedCount = useMemo(() => unnumberedSkuCount(skus), [skus])

  // Serialized on-hand / reserved for the visible page only, cached per
  // skuCode so paging back and forth never re-counts.
  useEffect(() => {
    const missing = pageSkus.filter((s) => s.trackingMode === 'serialized' && !serializedCounts[s.skuCode])
    if (missing.length === 0) return
    let cancelled = false
    async function count() {
      const entries = await Promise.all(
        missing.map(async (sku) => {
          const base = collection(db, 'stockItems')
          const [inStock, reserved] = await Promise.all([
            getCountFromServer(query(base, where('skuCode', '==', sku.skuCode), where('status', '==', 'inStock'))),
            getCountFromServer(query(base, where('skuCode', '==', sku.skuCode), where('status', '==', 'reserved'))),
          ])
          return [sku.skuCode, { onHand: inStock.data().count, reserved: reserved.data().count }] as const
        }),
      )
      if (!cancelled) setSerializedCounts((c) => ({ ...c, ...Object.fromEntries(entries) }))
    }
    void count()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSkus])

  const reportValue = useCallback((skuCode: string, value: Cents | null) => {
    setSerializedValue((v) => ({ ...v, [skuCode]: value }))
  }, [])

  // Pickers built from the loaded catalog.
  const models = useMemo(
    () => [...new Set(skus.map((s) => s.model).filter((m): m is string => Boolean(m)))].sort(),
    [skus],
  )
  const groupOptions = useMemo(() => {
    const partTypes = [...new Set(skus.filter((s) => kindOf(s) === 'part').map((s) => s.partType).filter(Boolean))]
      .sort()
      .map((p) => ({ value: `pt:${p}`, label: partTypeLabel(p as string) }))
    const categories = ACCESSORY_CATEGORIES.map((c) => ({ value: `cat:${c}`, label: accessoryCategoryLabel(c) }))
    if (filters.kind === 'part') return partTypes
    if (filters.kind === 'accessory') return categories
    return [...partTypes, ...categories.map((c) => ({ ...c, label: `${c.label} (accessory)` }))]
  }, [skus, filters.kind])

  function setFilter<K extends keyof ProductFilters>(key: K, value: ProductFilters[K]) {
    setFilters((f) => {
      const next = { ...f, [key]: value }
      // A category from the other kind can't match anything — drop it.
      if (key === 'kind' && next.group && value !== 'all') {
        const wantsPrefix = value === 'part' ? 'pt:' : 'cat:'
        if (!next.group.startsWith(wantsPrefix)) next.group = null
      }
      return next
    })
    setPage(0)
  }

  // --- rows -------------------------------------------------------------

  function onHand(sku: Sku): number | null {
    if (sku.trackingMode === 'bulk') return bulkByCode.get(sku.skuCode)?.qtyOnHand ?? 0
    return serializedCounts[sku.skuCode]?.onHand ?? null
  }

  function onHandCell(sku: Sku) {
    const n = onHand(sku)
    if (n == null) return <span className="text-ink-3">…</span>
    const low = isLowStock(sku, bulkByCode.get(sku.skuCode))
    return (
      <span className={`tabular-nums ${low ? 'font-semibold text-bad-ink' : n === 0 ? 'text-ink-3' : ''}`}>
        {n}
        {low && <span className="sr-only"> (low stock)</span>}
      </span>
    )
  }

  function reservedCell(sku: Sku) {
    // Bulk stock has no reservation: a quote doesn't hold bulk units, only
    // a confirmed sale moves qtyOnHand. Only serialized units can be
    // 'reserved'.
    if (sku.trackingMode === 'bulk') return <span className="text-ink-3">—</span>
    const n = serializedCounts[sku.skuCode]?.reserved
    if (n == null) return <span className="text-ink-3">…</span>
    return <span className={`tabular-nums ${n === 0 ? 'text-ink-3' : ''}`}>{n}</span>
  }

  function valueOf(sku: Sku): Cents | null | undefined {
    if (sku.trackingMode === 'bulk') {
      return bulkValueAtCost(bulkByCode.get(sku.skuCode)?.qtyOnHand ?? 0, avgCostByCode.get(sku.skuCode))
    }
    if (serializedCounts[sku.skuCode]?.onHand === 0) return 0 as Cents
    // A serialized SKU's value needs every unit's own cost doc — read only
    // when the row is expanded, never for the whole page (undefined = not
    // loaded yet).
    return sku.skuCode in serializedValue ? serializedValue[sku.skuCode] : undefined
  }

  function valueCell(sku: Sku) {
    const value = valueOf(sku)
    if (value === undefined)
      return (
        <button onClick={() => toggleExpanded(sku.skuCode)} className="text-[12px] text-ink-3 hover:text-ink" title="Expand to total this SKU's unit costs">
          Expand
        </button>
      )
    if (value === null) return <span className="text-ink-3">—</span>
    return <Money amount={value} size="sm" className={value === 0 ? 'text-ink-3' : ''} />
  }

  function groupLabel(sku: Sku): string {
    if (kindOf(sku) === 'accessory') return sku.category ? accessoryCategoryLabel(sku.category) : '—'
    return sku.partType ? partTypeLabel(sku.partType) : '—'
  }

  function toggleExpanded(skuCode: string) {
    setExpanded((s) => {
      const next = new Set(s)
      if (next.has(skuCode)) next.delete(skuCode)
      else next.add(skuCode)
      return next
    })
  }

  function toggleSelected(skuCode: string) {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(skuCode)) next.delete(skuCode)
      else next.add(skuCode)
      return next
    })
  }

  const allOnPageSelected = pageSkus.length > 0 && pageSkus.every((s) => selected.has(s.skuCode))
  function toggleSelectAllOnPage() {
    setSelected((s) => {
      const next = new Set(s)
      for (const sku of pageSkus) {
        if (allOnPageSelected) next.delete(sku.skuCode)
        else next.add(sku.skuCode)
      }
      return next
    })
  }

  // --- actions ----------------------------------------------------------

  function labelFieldsFor(sku: Sku, showPrice = defaultShowPrice(sku.kind)): SkuLabelFields {
    return {
      skuCode: sku.skuCode,
      skuNumber: sku.skuNumber,
      name: skuLabel(sku),
      ...(showPrice ? { showPrice: true, priceCents: sku.listPriceRetail, printDateLabel: formatDate(new Date()) } : {}),
    }
  }

  async function printOne(sku: Sku, copies: number, showPrice: boolean) {
    setPrintMessage(null)
    try {
      await printBulkLabels(labelFieldsFor(sku, showPrice), copies)
      setPrintMessage({ ok: true, text: `Printed ${copies === 1 ? 'a label' : `${copies} labels`} for ${skuLabel(sku)}.` })
    } catch {
      setPrintMessage({ ok: false, text: `Labels for ${skuLabel(sku)} didn't print — check the print service.` })
    }
  }

  // One copies count for every selected SKU; each keeps its own price-line
  // default. Sequential, so a batch doesn't flood the printer.
  async function printSelected() {
    const copies = Math.max(1, Math.round(Number(bulkCopies || '1')))
    const toPrint = skus.filter((s) => selected.has(s.skuCode))
    setBulkPrinting(true)
    setPrintMessage(null)
    let failed = 0
    for (const sku of toPrint) {
      try {
        await printBulkLabels(labelFieldsFor(sku), copies)
      } catch {
        failed += 1
      }
    }
    setBulkPrinting(false)
    setPrintMessage(
      failed === 0
        ? { ok: true, text: `Printed labels for ${toPrint.length} product${toPrint.length === 1 ? '' : 's'}.` }
        : { ok: false, text: `${failed} of ${toPrint.length} didn't print — check the print service.` },
    )
  }

  async function deactivate(sku: Sku) {
    setActionError('')
    try {
      await httpsCallable(functions, 'deactivateSku')({ skuCode: sku.skuCode })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setActionError((err as Error).message)
    }
  }

  // Server-side rule (activateSku): refused while any list price is $0; the
  // refusal names which, and shows in the page's error banner.
  async function activate(sku: Sku) {
    setActionError('')
    try {
      await httpsCallable(functions, 'activateSku')({ skuCode: sku.skuCode })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setActionError((err as Error).message)
    }
  }

  async function assignSkuNumbers() {
    setActionError('')
    setAssignedMessage('')
    setAssigningNumbers(true)
    try {
      const response = await httpsCallable<Record<string, never>, { assigned: number }>(functions, 'assignSkuNumbers')({})
      setAssignedMessage(response.data.assigned === 1 ? 'Numbered 1 SKU.' : `Numbered ${response.data.assigned} SKUs.`)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setAssigningNumbers(false)
    }
  }

  const closePanel = useCallback(() => setPanel(null), [])

  function rowMenu(sku: Sku) {
    return (
      <OverflowMenu
        label={`Actions for ${sku.skuCode}`}
        items={[
          { label: 'Print labels…', onSelect: () => setPrintDialogSku(sku) },
          ...(isManager ? [{ label: 'Edit', onSelect: () => setPanel({ kind: 'edit', sku }) }] : []),
          ...(isManager && sku.active
            ? [{ label: 'Deactivate', onSelect: () => void deactivate(sku), danger: true }]
            : []),
          ...(isManager && !sku.active ? [{ label: 'Activate', onSelect: () => void activate(sku) }] : []),
        ]}
      />
    )
  }

  function expandButton(sku: Sku, className = '') {
    const open = expanded.has(sku.skuCode)
    return (
      <button
        onClick={() => toggleExpanded(sku.skuCode)}
        className={`expand-btn ${open ? 'expand-btn-open' : ''} ${className}`}
        aria-expanded={open}
        aria-label={`${open ? 'Hide' : 'Show'} ${sku.trackingMode === 'bulk' ? 'stock details' : 'units'} for ${skuLabel(sku)}`}
      >
        <IconChevronRight />
      </button>
    )
  }

  function detail(sku: Sku): ReactNode {
    return sku.trackingMode === 'bulk' ? (
      <BulkDetail
        key={`${sku.skuCode}:${refreshKey}`}
        skuCode={sku.skuCode}
        bulk={bulkByCode.get(sku.skuCode)}
        avgLandedCost={avgCostByCode.get(sku.skuCode)}
        showCost={isManager}
      />
    ) : (
      <SerializedUnits key={`${sku.skuCode}:${refreshKey}`} sku={sku} showCost={isManager} onValue={reportValue} />
    )
  }

  function nameBlock(sku: Sku) {
    return (
      <>
        <span className="truncate font-medium">{skuLabel(sku)}</span>
        <span className="mono shrink-0">#{sku.skuNumber ?? '—'}</span>
        {!sku.active && <span className="badge badge-slate shrink-0">Inactive</span>}
      </>
    )
  }

  // --- header -----------------------------------------------------------

  const bulkValueTotal = useMemo(() => {
    let total = 0
    for (const [code, b] of bulkByCode) total += b.qtyOnHand * (avgCostByCode.get(code) ?? 0)
    return total as Cents
  }, [bulkByCode, avgCostByCode])

  const selectedBulkCodes = skus
    .filter((s) => selected.has(s.skuCode) && s.trackingMode === 'bulk' && s.active)
    .map((s) => s.skuCode)

  const subtitle = loading
    ? undefined
    : `${skus.filter((s) => s.active).length} products${isManager ? ` · ${formatMoney(bulkValueTotal)} bulk stock at cost` : ''}`

  const phoneActions = [
    ...(isManager ? [{ label: 'Receive stock', onSelect: () => onReceiveStock?.() }] : []),
    ...(isManager ? [{ label: 'Opening stock', onSelect: () => setPanel({ kind: 'opening' }) }] : []),
    ...(onStartCount ? [{ label: 'Start count', onSelect: onStartCount }] : []),
    { label: 'Refresh', onSelect: () => setRefreshKey((k) => k + 1) },
  ]

  const header = (
    <PageHeader
      title="Products"
      subtitle={subtitle}
      action={
        <>
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-ghost hidden lg:inline-flex">
            Refresh
          </button>
          <button
            onClick={() => void printSelected()}
            disabled={bulkPrinting || selected.size === 0}
            className="btn-secondary hidden sm:inline-flex"
            title={selected.size === 0 ? 'Select products to print their labels' : undefined}
          >
            <IconPrint />
            {bulkPrinting ? 'Printing…' : selected.size ? `Print labels · ${selected.size}` : 'Print labels'}
          </button>
          {onStartCount && (
            <button onClick={onStartCount} className="btn-secondary hidden sm:inline-flex">
              <IconCheck />
              Start count
            </button>
          )}
          {isManager && (
            <>
              <button onClick={() => setPanel({ kind: 'opening' })} className="btn-secondary hidden sm:inline-flex">
                <IconLayers />
                Opening stock
              </button>
              {onReceiveStock && (
                <button onClick={onReceiveStock} className="btn-secondary hidden sm:inline-flex">
                  <IconTruck />
                  Receive stock
                </button>
              )}
              <button onClick={() => setPanel({ kind: 'new' })} className="btn-primary">
                <IconPlus />
                New product
              </button>
            </>
          )}
          <span className="sm:hidden">
            <OverflowMenu label="More product actions" items={phoneActions} />
          </span>
        </>
      }
    />
  )

  // --- render -----------------------------------------------------------

  const footText = `Showing ${pageSkus.length} of ${filtered.length}${pageCount > 1 ? ` · page ${safePage + 1} of ${pageCount}` : ''}`
  const pager = pageCount > 1 && (
    <span className="flex items-center gap-1.5">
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
  )

  // checkbox, expand, product, kind, category, on hand, reserved, retail, [value], ⋯
  const colCount = isManager ? 10 : 9

  return (
    <div className="page">
      {header}

      {isManager && unnumberedCount > 0 && (
        <div className="banner-warning mb-3 flex flex-wrap items-center justify-between gap-3">
          <span>{unnumberedSkuBannerText(unnumberedCount)}</span>
          <button onClick={() => void assignSkuNumbers()} disabled={assigningNumbers} className="btn-secondary btn-sm shrink-0">
            {assigningNumbers ? 'Numbering…' : 'Number existing SKUs'}
          </button>
        </div>
      )}
      {assignedMessage && <p className="banner-success mb-3">{assignedMessage}</p>}

      <div className="toolbar">
        <label className="search-field basis-full sm:basis-auto">
          <IconSearch />
          <input
            value={filters.query}
            onChange={(e) => setFilter('query', e.target.value)}
            placeholder="Search name, SKU #, code, barcode…"
            aria-label="Search products"
          />
        </label>
        <FilterPill
          label="Category"
          value={filters.group}
          options={groupOptions}
          onChange={(v) => setFilter('group', v)}
        />
        <FilterPill
          label="Model"
          value={filters.model}
          options={models.map((m) => ({ value: m, label: modelLabel(m) }))}
          onChange={(v) => setFilter('model', v)}
        />
        <FilterPill
          label="Tracking"
          value={filters.tracking}
          options={[
            { value: 'bulk', label: 'Bulk' },
            { value: 'serialized', label: 'Serialized' },
          ]}
          onChange={(v) => setFilter('tracking', v as ProductFilters['tracking'])}
        />
        <FilterPill
          label="Status"
          value={filters.status}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
          onChange={(v) => setFilter('status', v as ProductFilters['status'])}
        />
        <FilterPill
          label="Low stock"
          value={filters.lowStock ? 'yes' : null}
          options={[{ value: 'yes', label: 'At or under reorder point' }]}
          onChange={(v) => setFilter('lowStock', v === 'yes')}
        />
        <div className="hidden flex-1 lg:block" />
        <div className="seg" role="tablist" aria-label="Kind">
          {(['all', 'part', 'accessory'] as KindView[]).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={filters.kind === k}
              className={filters.kind === k ? 'seg-item-on' : 'seg-item'}
              onClick={() => setFilter('kind', k)}
            >
              {k === 'all' ? 'All' : k === 'part' ? 'Parts' : 'Accessories'}
            </button>
          ))}
        </div>
      </div>

      {(actionError || loadError) && <p className="banner-danger mb-3">{actionError || loadError}</p>}
      {printMessage && <p className={`${printMessage.ok ? 'banner-success' : 'banner-danger'} mb-3`}>{printMessage.text}</p>}

      {selected.size > 0 && (
        <div className="bulk-bar">
          <span className="text-[13px] font-medium">{selected.size} selected</span>
          <button onClick={() => setSelected(new Set())} className="btn-ghost btn-sm">
            Clear
          </button>
          <span className="flex-1" />
          {isManager && selectedBulkCodes.length > 0 && (
            <button onClick={() => setPanel({ kind: 'opening' })} className="btn-secondary btn-sm">
              Opening stock · {selectedBulkCodes.length}
            </button>
          )}
          <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
            Copies
            <input
              type="number"
              min="1"
              step="1"
              value={bulkCopies}
              onChange={(e) => setBulkCopies(e.target.value)}
              className="input w-16"
              aria-label="Copies for selected products"
            />
          </label>
          <button onClick={() => void printSelected()} disabled={bulkPrinting} className="btn-primary btn-sm">
            <IconPrint />
            {bulkPrinting ? 'Printing…' : `Print (${selected.size})`}
          </button>
        </div>
      )}

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : pageSkus.length === 0 ? (
        <div className="empty-state">{skus.length === 0 ? 'No products yet.' : 'No products match these filters.'}</div>
      ) : (
        <>
          {/* Phone: one card per product, expanding in place */}
          <div className="flex flex-col gap-2 sm:hidden">
            <button onClick={toggleSelectAllOnPage} className="btn-secondary btn-sm self-start">
              {allOnPageSelected ? 'Deselect page' : 'Select page'}
            </button>
            {pageSkus.map((sku) => (
              <div key={sku.skuCode} className="data-card">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selected.has(sku.skuCode)}
                    onChange={() => toggleSelected(sku.skuCode)}
                    className="checkbox mt-1"
                    aria-label={`Select ${sku.skuCode}`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="flex min-w-0 items-baseline gap-2">{nameBlock(sku)}</p>
                    <p className="truncate text-[12px] text-ink-3">
                      {skuKindLabel(kindOf(sku))} · {groupLabel(sku)}
                    </p>
                  </div>
                  {rowMenu(sku)}
                </div>
                <div className="data-card-row border-t border-line-2 pt-2">
                  <span className="text-ink-3">
                    On hand {onHandCell(sku)}
                    {sku.trackingMode === 'serialized' && <> · reserved {reservedCell(sku)}</>}
                  </span>
                  <Money amount={sku.listPriceRetail} size="sm" />
                </div>
                {isManager && (
                  <div className="data-card-row">
                    <span className="text-ink-3">Value at cost</span>
                    {valueCell(sku)}
                  </div>
                )}
                <button onClick={() => toggleExpanded(sku.skuCode)} className="btn-ghost btn-sm self-start" aria-expanded={expanded.has(sku.skuCode)}>
                  {expanded.has(sku.skuCode) ? 'Hide' : sku.trackingMode === 'bulk' ? 'Stock details' : 'Units'}
                </button>
                {expanded.has(sku.skuCode) && <div className="row-detail-phone">{detail(sku)}</div>}
              </div>
            ))}
            <div className="panel">
              <div className="table-foot border-t-0">
                <span>{footText}</span>
                {pager}
              </div>
            </div>
          </div>

          {/* Desktop: dense table; a row expands into its units / receipts */}
          <div className="table-wrap hidden sm:block">
            <table className="table-base products-table">
              <thead>
                <tr>
                  <th className="w-9">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAllOnPage}
                      className="checkbox"
                      aria-label="Select every product on this page"
                    />
                  </th>
                  <th className="w-7" />
                  <th>Product</th>
                  <th className="hidden lg:table-cell">Kind</th>
                  <th className="hidden md:table-cell">Category</th>
                  <th className="r">On hand</th>
                  <th className="r hidden lg:table-cell">Reserved</th>
                  <th className="r">Retail</th>
                  {isManager && <th className="r">Value at cost</th>}
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {pageSkus.map((sku) => (
                  <Fragment key={sku.skuCode}>
                    <tr className={expanded.has(sku.skuCode) ? 'row-open' : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(sku.skuCode)}
                          onChange={() => toggleSelected(sku.skuCode)}
                          className="checkbox"
                          aria-label={`Select ${sku.skuCode}`}
                        />
                      </td>
                      <td className="pr-0">{expandButton(sku)}</td>
                      <td className="w-full max-w-0">
                        <button onClick={() => toggleExpanded(sku.skuCode)} className="flex w-full min-w-0 items-baseline gap-2 text-left">
                          {nameBlock(sku)}
                        </button>
                      </td>
                      <td className="hidden whitespace-nowrap text-ink-2 lg:table-cell">{skuKindLabel(kindOf(sku))}</td>
                      <td className="hidden whitespace-nowrap text-ink-2 md:table-cell">{groupLabel(sku)}</td>
                      <td className="r">{onHandCell(sku)}</td>
                      <td className="r hidden lg:table-cell">{reservedCell(sku)}</td>
                      <td className="r">
                        <Money amount={sku.listPriceRetail} size="sm" />
                      </td>
                      {isManager && <td className="r">{valueCell(sku)}</td>}
                      <td className="r">{rowMenu(sku)}</td>
                    </tr>
                    {expanded.has(sku.skuCode) && (
                      <tr className="row-detail">
                        <td colSpan={colCount}>{detail(sku)}</td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            <div className="table-foot">
              <span>{footText}</span>
              {pager}
            </div>
          </div>
        </>
      )}

      {printDialogSku && (
        <PrintLabelDialog
          sku={printDialogSku}
          onCancel={() => setPrintDialogSku(null)}
          onPrint={(copies, showPrice) => {
            const sku = printDialogSku
            setPrintDialogSku(null)
            void printOne(sku, copies, showPrice)
          }}
        />
      )}

      {panel && (
        <SidePanel
          label={panel.kind === 'opening' ? 'Opening stock' : panel.kind === 'new' ? 'New product' : 'Edit product'}
          onClose={closePanel}
        >
          {panel.kind === 'opening' ? (
            <OpeningStockForm
              skus={skus}
              initialSkuCodes={selectedBulkCodes}
              onClose={closePanel}
              onDone={() => setRefreshKey((k) => k + 1)}
            />
          ) : (
            <SkuForm
              sku={panel.kind === 'edit' ? panel.sku : null}
              onDone={() => {
                setPanel(null)
                setRefreshKey((k) => k + 1)
              }}
            />
          )}
        </SidePanel>
      )}
    </div>
  )
}
