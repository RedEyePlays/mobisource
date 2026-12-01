import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getCountFromServer, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { defaultShowPrice, printBulkLabels } from '../printing/printClient'
import type { SkuLabelFields } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { IconPlus, IconPrint, IconSearch } from '../components/icons'
import FilterPill from '../inventory/FilterPill'
import { ActiveBadge } from '../components/StatusBadge'
import OverflowMenu from '../components/OverflowMenu'
import { accessoryCategoryLabel, formatDate, skuKindLabel, skuLabel } from '../lib/labels'
import '../styles/home-inventory.css'
import { unnumberedSkuBannerText, unnumberedSkuCount } from './unnumberedSkus'
import { isAtLeast, useAuth } from '../AuthContext'
import type { AccessoryCategory, Sku, SkuKind } from '../types'

const PAGE_SIZE = 50

function matchesSearch(sku: Sku, q: string): boolean {
  if (!q) return true
  const haystack = [
    String(sku.skuNumber ?? ''),
    sku.skuCode,
    sku.displayName ?? '',
    sku.brand ?? '',
    sku.model ?? '',
    sku.barcode ?? '',
  ]
  return haystack.some((field) => field.toLowerCase().includes(q))
}

export default function SkuList({ onCreate, onEdit }: { onCreate: () => void; onEdit: (sku: Sku) => void }) {
  const { role } = useAuth()
  // Browse/search/print stays staff+; create, edit and deactivate (all
  // SkuForm/deactivateSku entry points) are manager+ per docs/SCHEMA.md §22.
  const canEdit = isAtLeast(role, 'manager')

  // Loaded once into memory (docs/SCHEMA.md §1: "a few thousand SKUs" is a
  // few hundred KB of small docs, trivial to hold and filter client-side —
  // what has to stay cheap is the DOM, not the fetch). Search/filter run
  // over this array; only the current page's rows ever get a stock-on-hand
  // lookup, so growing the catalog never grows the per-render query cost.
  const [skus, setSkus] = useState<Sku[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState('')

  const [query_, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<SkuKind | 'all'>('all')
  const [categoryFilter, setCategoryFilter] = useState<AccessoryCategory | 'all'>('all')
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'inactive'>('active')
  const [page, setPage] = useState(0)

  const [stockBySkuCode, setStockBySkuCode] = useState<Record<string, number | null>>({})

  const [printCopies, setPrintCopies] = useState<Record<string, string>>({})
  const [printShowPrice, setPrintShowPrice] = useState<Record<string, boolean>>({})
  const [printingCode, setPrintingCode] = useState<string | null>(null)
  const [printStatus, setPrintStatus] = useState<Record<string, 'ok' | 'error' | undefined>>({})
  const [printDialogCode, setPrintDialogCode] = useState<string | null>(null)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkCopies, setBulkCopies] = useState('1')
  const [bulkPrinting, setBulkPrinting] = useState(false)
  const [bulkPrintStatus, setBulkPrintStatus] = useState<'ok' | 'error' | null>(null)

  const [assigningNumbers, setAssigningNumbers] = useState(false)
  const [assignedMessage, setAssignedMessage] = useState('')

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'skus'), orderBy('skuCode')))
      if (!cancelled) {
        setSkus(snap.docs.map((d) => d.data() as Sku))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const filtered = useMemo(() => {
    const q = query_.trim().toLowerCase()
    return skus.filter((sku) => {
      if (kindFilter !== 'all' && (sku.kind ?? 'part') !== kindFilter) return false
      if (categoryFilter !== 'all' && sku.category !== categoryFilter) return false
      if (activeFilter === 'active' && !sku.active) return false
      if (activeFilter === 'inactive' && sku.active) return false
      return matchesSearch(sku, q)
    })
  }, [skus, query_, kindFilter, categoryFilter, activeFilter])

  // Over the full loaded catalog (skus), not the current filter/page — a
  // SKU with no skuNumber predates PR #27's assignSkuNumbers-at-create and
  // can't be found by its number at checkout until this runs once.
  const unnumberedCount = useMemo(() => unnumberedSkuCount(skus), [skus])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const pageSkus = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE)

  // Stock-on-hand for the current page only — bulkStock is a single doc
  // get per SKU; a serialized SKU needs a count query instead (no running
  // qtyOnHand field exists for it), done with getCountFromServer so the
  // count itself is computed server-side, not by downloading every item.
  useEffect(() => {
    let cancelled = false

    async function loadStock() {
      const entries = await Promise.all(
        pageSkus.map(async (sku) => {
          if (stockBySkuCode[sku.skuCode] !== undefined) return [sku.skuCode, stockBySkuCode[sku.skuCode]] as const
          if (sku.trackingMode === 'bulk') {
            const snap = await getDoc(doc(db, 'bulkStock', sku.skuCode))
            return [sku.skuCode, snap.exists() ? (snap.data().qtyOnHand as number) : 0] as const
          }
          const countSnap = await getCountFromServer(
            query(collection(db, 'stockItems'), where('skuCode', '==', sku.skuCode), where('status', '==', 'inStock')),
          )
          return [sku.skuCode, countSnap.data().count] as const
        }),
      )
      if (!cancelled) {
        setStockBySkuCode((s) => ({ ...s, ...Object.fromEntries(entries) }))
      }
    }

    if (pageSkus.length > 0) void loadStock()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, skus, query_, kindFilter, categoryFilter, activeFilter])

  function resetToFirstPage<T>(setter: (v: T) => void) {
    return (value: T) => {
      setter(value)
      setPage(0)
    }
  }

  async function handleDeactivate(skuCode: string) {
    setError('')
    try {
      const deactivateSku = httpsCallable(functions, 'deactivateSku')
      await deactivateSku({ skuCode })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function handleAssignSkuNumbers() {
    setError('')
    setAssignedMessage('')
    setAssigningNumbers(true)
    try {
      const assignSkuNumbers = httpsCallable<Record<string, never>, { assigned: number }>(functions, 'assignSkuNumbers')
      const response = await assignSkuNumbers({})
      setAssignedMessage(
        response.data.assigned === 1 ? 'Numbered 1 SKU.' : `Numbered ${response.data.assigned} SKUs.`,
      )
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setAssigningNumbers(false)
    }
  }

  function labelFieldsFor(sku: Sku): SkuLabelFields {
    const showPrice = printShowPrice[sku.skuCode] ?? defaultShowPrice(sku.kind)
    return {
      skuCode: sku.skuCode,
      skuNumber: sku.skuNumber,
      name: skuLabel(sku),
      ...(showPrice
        ? { showPrice: true, priceCents: sku.listPriceRetail, printDateLabel: formatDate(new Date()) }
        : {}),
    }
  }

  async function handlePrint(sku: Sku) {
    const copies = Math.max(1, Math.round(Number(printCopies[sku.skuCode] || '1')))
    setPrintingCode(sku.skuCode)
    setPrintStatus((s) => ({ ...s, [sku.skuCode]: undefined }))
    try {
      await printBulkLabels(labelFieldsFor(sku), copies)
      setPrintStatus((s) => ({ ...s, [sku.skuCode]: 'ok' }))
    } catch {
      setPrintStatus((s) => ({ ...s, [sku.skuCode]: 'error' }))
    } finally {
      setPrintingCode(null)
    }
  }

  function toggleSelected(skuCode: string) {
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(skuCode)) next.delete(skuCode)
      else next.add(skuCode)
      return next
    })
  }

  function toggleSelectAllOnPage() {
    setSelected((s) => {
      const allSelected = pageSkus.every((sku) => s.has(sku.skuCode))
      if (allSelected) {
        const next = new Set(s)
        for (const sku of pageSkus) next.delete(sku.skuCode)
        return next
      }
      const next = new Set(s)
      for (const sku of pageSkus) next.add(sku.skuCode)
      return next
    })
  }

  // One copies count applies to every selected SKU; each SKU still gets
  // its own price-line default/toggle (labelFieldsFor). Prints run
  // sequentially rather than in parallel so a batch doesn't flood the
  // printer with overlapping jobs.
  async function handlePrintSelected() {
    const copies = Math.max(1, Math.round(Number(bulkCopies || '1')))
    const selectedSkus = filtered.filter((sku) => selected.has(sku.skuCode))
    setBulkPrinting(true)
    setBulkPrintStatus(null)
    try {
      for (const sku of selectedSkus) {
        await printBulkLabels(labelFieldsFor(sku), copies)
      }
      setBulkPrintStatus('ok')
    } catch {
      setBulkPrintStatus('error')
    } finally {
      setBulkPrinting(false)
    }
  }

  const kindOf = (sku: Sku) => sku.kind ?? 'part'
  const allOnPageSelected = pageSkus.length > 0 && pageSkus.every((sku) => selected.has(sku.skuCode))
  const printSku = printDialogCode ? skus.find((s) => s.skuCode === printDialogCode) : undefined

  function stockCell(sku: Sku) {
    const n = stockBySkuCode[sku.skuCode]
    if (n === undefined || n === null) return <span className="text-ink-3">…</span>
    return <span className={`tabular-nums ${n === 0 ? 'text-ink-3' : ''}`}>{n}</span>
  }

  function rowMenu(sku: Sku) {
    return (
      <OverflowMenu
        label={`Actions for ${sku.skuCode}`}
        items={[
          { label: 'Print label…', onSelect: () => setPrintDialogCode(sku.skuCode) },
          ...(canEdit ? [{ label: 'Edit', onSelect: () => onEdit(sku) }] : []),
          ...(canEdit && sku.active
            ? [{ label: 'Deactivate', onSelect: () => void handleDeactivate(sku.skuCode), danger: true }]
            : []),
        ]}
      />
    )
  }

  function rowPrintStatus(sku: Sku) {
    if (printingCode === sku.skuCode) return <span className="text-[12px] text-ink-3">Printing…</span>
    if (printStatus[sku.skuCode] === 'ok') return <span className="text-[12px] text-ok-ink">Printed</span>
    if (printStatus[sku.skuCode] === 'error') return <span className="text-[12px] text-bad-ink">Print failed</span>
    return null
  }

  const pager = pageCount > 1 && (
    <span className="flex items-center gap-1.5">
      <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="btn-secondary btn-sm">
        Previous
      </button>
      <button
        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
        disabled={page >= pageCount - 1}
        className="btn-secondary btn-sm"
      >
        Next
      </button>
    </span>
  )
  const footText = `Showing ${pageSkus.length} of ${filtered.length}${pageCount > 1 ? ` · page ${page + 1} of ${pageCount}` : ''}`

  return (
    <div className="px-4 py-5 sm:px-6">
      <PageHeader
        title="SKUs"
        subtitle={loading ? undefined : `${skus.length} in catalog`}
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-ghost hidden sm:inline-flex">
              Refresh
            </button>
            {canEdit && (
              <button onClick={onCreate} className="btn-primary">
                <IconPlus />
                New SKU
              </button>
            )}
          </>
        }
      />

      {unnumberedCount > 0 && (
        <div className="banner-warning mb-3 flex flex-wrap items-center justify-between gap-3">
          <span>{unnumberedSkuBannerText(unnumberedCount)}</span>
          <button
            onClick={() => void handleAssignSkuNumbers()}
            disabled={assigningNumbers}
            className="btn-secondary btn-sm shrink-0"
          >
            {assigningNumbers ? 'Numbering…' : 'Number existing SKUs'}
          </button>
        </div>
      )}
      {assignedMessage && <p className="banner-success mb-3">{assignedMessage}</p>}

      <div className="toolbar">
        <label className="search-field basis-full sm:basis-auto">
          <IconSearch />
          <input
            value={query_}
            onChange={(e) => resetToFirstPage(setQuery)(e.target.value)}
            placeholder="Search number, code, name, brand, barcode…"
            aria-label="Search SKUs"
          />
        </label>
        <FilterPill
          label="Status"
          value={activeFilter === 'all' ? null : activeFilter}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
          onChange={(v) => resetToFirstPage(setActiveFilter)((v ?? 'all') as 'all' | 'active' | 'inactive')}
        />
        <FilterPill
          label="Kind"
          value={kindFilter === 'all' ? null : kindFilter}
          options={[
            { value: 'part', label: skuKindLabel('part') },
            { value: 'accessory', label: skuKindLabel('accessory') },
          ]}
          onChange={(v) => {
            resetToFirstPage(setKindFilter)((v ?? 'all') as SkuKind | 'all')
            if (v !== 'accessory') setCategoryFilter('all')
          }}
        />
        {kindFilter === 'accessory' && (
          <FilterPill
            label="Category"
            value={categoryFilter === 'all' ? null : categoryFilter}
            options={(['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR'] as const).map((c) => ({
              value: c,
              label: accessoryCategoryLabel(c),
            }))}
            onChange={(v) => resetToFirstPage(setCategoryFilter)((v ?? 'all') as AccessoryCategory | 'all')}
          />
        )}
      </div>

      {error && <p className="banner-danger mb-3">{error}</p>}

      {selected.size > 0 && (
        <div className="bulk-bar">
          <span className="text-[13px] font-medium">{selected.size} selected</span>
          <button onClick={() => setSelected(new Set())} className="btn-ghost btn-sm">
            Clear
          </button>
          <span className="flex-1" />
          <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
            Copies
            <input
              type="number"
              min="1"
              step="1"
              value={bulkCopies}
              onChange={(e) => setBulkCopies(e.target.value)}
              className="input w-16"
              aria-label="Copies for selected SKUs"
            />
          </label>
          <button onClick={handlePrintSelected} disabled={bulkPrinting} className="btn-primary btn-sm">
            <IconPrint />
            {bulkPrinting ? 'Printing…' : `Print selected (${selected.size})`}
          </button>
          {bulkPrintStatus === 'ok' && <span className="text-[12px] text-ok-ink">Printed</span>}
          {bulkPrintStatus === 'error' && <span className="text-[12px] text-bad-ink">Some labels failed to print</span>}
        </div>
      )}

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : pageSkus.length === 0 ? (
        <div className="empty-state">No SKUs match.</div>
      ) : (
        <>
          {/* Phone: cards */}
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
                    <p className="truncate font-medium">{skuLabel(sku)}</p>
                    <p className="mono truncate">
                      #{sku.skuNumber ?? '—'} · {sku.skuCode}
                    </p>
                  </div>
                  {rowMenu(sku)}
                </div>
                <div className="data-card-row border-t border-line-2 pt-2">
                  <ActiveBadge active={sku.active} />
                  <span className="text-ink-3">
                    {stockCell(sku)} on hand · <Money amount={sku.listPriceRetail} size="sm" />
                  </span>
                </div>
                {rowPrintStatus(sku)}
              </div>
            ))}
            <div className="panel">
              <div className="table-foot border-t-0">
                <span>{footText}</span>
                {pager}
              </div>
            </div>
          </div>

          {/* Desktop: dense table, secondary columns drop out as it narrows */}
          <div className="table-wrap hidden sm:block">
            <table className="table-base">
              <thead>
                <tr>
                  <th className="w-9">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={toggleSelectAllOnPage}
                      className="checkbox"
                      aria-label="Select every SKU on this page"
                    />
                  </th>
                  <th>SKU</th>
                  <th className="hidden lg:table-cell">Kind</th>
                  <th className="hidden xl:table-cell">Tracking</th>
                  <th>Status</th>
                  <th className="r">On hand</th>
                  <th className="r">Retail</th>
                  <th className="w-px" />
                </tr>
              </thead>
              <tbody>
                {pageSkus.map((sku) => (
                  <tr key={sku.skuCode}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.has(sku.skuCode)}
                        onChange={() => toggleSelected(sku.skuCode)}
                        className="checkbox"
                        aria-label={`Select ${sku.skuCode}`}
                      />
                    </td>
                    <td className="max-w-0 w-full">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate font-medium">{skuLabel(sku)}</span>
                        <span className="mono shrink-0">#{sku.skuNumber ?? '—'}</span>
                        <span className="mono hidden truncate md:inline">{sku.skuCode}</span>
                        <span className="shrink-0">{rowPrintStatus(sku)}</span>
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap text-ink-2 lg:table-cell">
                      {skuKindLabel(kindOf(sku))}
                      {kindOf(sku) === 'accessory' && sku.category && (
                        <span className="text-ink-3"> · {accessoryCategoryLabel(sku.category)}</span>
                      )}
                    </td>
                    <td className="hidden text-ink-2 xl:table-cell">{sku.trackingMode}</td>
                    <td>
                      <ActiveBadge active={sku.active} />
                    </td>
                    <td className="r">{stockCell(sku)}</td>
                    <td className="r">
                      <Money amount={sku.listPriceRetail} size="sm" />
                    </td>
                    <td className="r">{rowMenu(sku)}</td>
                  </tr>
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

      {printSku && (
        <>
          <div className="overlay-backdrop" onClick={() => setPrintDialogCode(null)} />
          <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="sku-print-title">
            <h3 id="sku-print-title" className="section-title mb-1">
              Print label
            </h3>
            <p className="mb-4 text-[13px] text-ink-2">
              {skuLabel(printSku)} <span className="mono">#{printSku.skuNumber ?? '—'}</span>
            </p>
            <div className="mb-4 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-[13px]">
                Copies
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={printCopies[printSku.skuCode] ?? '1'}
                  onChange={(e) => setPrintCopies((c) => ({ ...c, [printSku.skuCode]: e.target.value }))}
                  className="input w-20"
                  aria-label={`Copies for ${printSku.skuCode}`}
                />
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={printShowPrice[printSku.skuCode] ?? defaultShowPrice(printSku.kind)}
                  onChange={(e) => setPrintShowPrice((s) => ({ ...s, [printSku.skuCode]: e.target.checked }))}
                  className="checkbox"
                  aria-label={`Show price on ${printSku.skuCode}'s label`}
                />
                Show price
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPrintDialogCode(null)} className="btn-secondary btn-sm">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void handlePrint(printSku)
                  setPrintDialogCode(null)
                }}
                className="btn-primary btn-sm"
              >
                <IconPrint />
                Print
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
