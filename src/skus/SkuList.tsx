import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getCountFromServer, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { printBulkLabels } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import Toolbar from '../components/Toolbar'
import Money from '../components/Money'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { ActiveBadge } from '../components/StatusBadge'
import OverflowMenu from '../components/OverflowMenu'
import { accessoryCategoryLabel, skuKindLabel, skuLabel } from '../lib/labels'
import { unnumberedSkuBannerText, unnumberedSkuCount } from './unnumberedSkus'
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
  const [printingCode, setPrintingCode] = useState<string | null>(null)
  const [printStatus, setPrintStatus] = useState<Record<string, 'ok' | 'error' | undefined>>({})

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

  async function handlePrint(sku: Sku) {
    const copies = Math.max(1, Math.round(Number(printCopies[sku.skuCode] || '1')))
    setPrintingCode(sku.skuCode)
    setPrintStatus((s) => ({ ...s, [sku.skuCode]: undefined }))
    try {
      await printBulkLabels(
        (sku.kind ?? 'part') === 'accessory'
          ? { skuCode: sku.skuCode, skuNumber: sku.skuNumber, brand: sku.brand, displayName: sku.displayName }
          : { skuCode: sku.skuCode, skuNumber: sku.skuNumber, model: sku.model, grade: sku.grade, partType: sku.partType },
        copies,
      )
      setPrintStatus((s) => ({ ...s, [sku.skuCode]: 'ok' }))
    } catch {
      setPrintStatus((s) => ({ ...s, [sku.skuCode]: 'error' }))
    } finally {
      setPrintingCode(null)
    }
  }

  const columns: DataListColumn<Sku>[] = [
    {
      key: 'name',
      header: 'SKU',
      cell: (sku) => skuLabel(sku),
      cardTitle: true,
    },
    {
      key: 'code',
      header: 'Code',
      cell: (sku) => (
        <span className="font-mono text-xs">
          #{sku.skuNumber ?? '—'} · {sku.skuCode}
        </span>
      ),
      cardSubtitle: true,
    },
    { key: 'kind', header: 'Kind', cell: (sku) => skuKindLabel(sku.kind ?? 'part') },
    {
      key: 'category',
      header: 'Category',
      cell: (sku) => ((sku.kind ?? 'part') === 'accessory' && sku.category ? accessoryCategoryLabel(sku.category) : '—'),
    },
    { key: 'tracking', header: 'Tracking', cell: (sku) => sku.trackingMode },
    {
      key: 'stock',
      header: 'Stock on hand',
      cell: (sku) => stockBySkuCode[sku.skuCode] ?? '…',
      className: 'num-md',
    },
    {
      key: 'retail',
      header: 'Retail',
      cell: (sku) => <Money amount={sku.listPriceRetail} size="sm" />,
      className: 'num-md',
    },
    { key: 'active', header: 'Active', cell: (sku) => <ActiveBadge active={sku.active} /> },
    {
      key: 'print',
      header: 'Print',
      cell: (sku) =>
        sku.trackingMode === 'bulk' ? (
          <div className="flex items-center gap-2">
            <input
              type="number"
              min="1"
              step="1"
              value={printCopies[sku.skuCode] ?? '1'}
              onChange={(e) => setPrintCopies((c) => ({ ...c, [sku.skuCode]: e.target.value }))}
              className="input w-16 min-h-9 px-2 py-1 text-sm"
              aria-label={`Copies for ${sku.skuCode}`}
            />
            <button
              onClick={() => handlePrint(sku)}
              disabled={printingCode === sku.skuCode}
              className="btn-secondary btn-sm"
            >
              {printingCode === sku.skuCode ? 'Printing…' : 'Print labels'}
            </button>
            {printStatus[sku.skuCode] === 'ok' && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400">Printed</span>
            )}
            {printStatus[sku.skuCode] === 'error' && <span className="text-danger text-xs">Failed</span>}
          </div>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
  ]

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="SKU catalog"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            <button onClick={onCreate} className="btn-primary btn-sm">
              New SKU
            </button>
          </>
        }
      />

      {unnumberedCount > 0 && (
        <div className="banner-warning mb-2 flex items-center justify-between gap-3">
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
      {assignedMessage && <p className="banner-success mb-2">{assignedMessage}</p>}

      <Toolbar
        search={query_}
        onSearchChange={resetToFirstPage(setQuery)}
        searchPlaceholder="Search number, code, name, brand, model, barcode…"
      >
        <select
          value={kindFilter}
          onChange={(e) => resetToFirstPage(setKindFilter)(e.target.value as SkuKind | 'all')}
          className="select min-h-9 w-auto py-1 text-sm"
        >
          <option value="all">All kinds</option>
          <option value="part">Part</option>
          <option value="accessory">Accessory</option>
        </select>
        {kindFilter === 'accessory' && (
          <select
            value={categoryFilter}
            onChange={(e) => resetToFirstPage(setCategoryFilter)(e.target.value as AccessoryCategory | 'all')}
            className="select min-h-9 w-auto py-1 text-sm"
          >
            <option value="all">All categories</option>
            {(['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR'] as const).map((c) => (
              <option key={c} value={c}>
                {accessoryCategoryLabel(c)}
              </option>
            ))}
          </select>
        )}
        <select
          value={activeFilter}
          onChange={(e) => resetToFirstPage(setActiveFilter)(e.target.value as 'all' | 'active' | 'inactive')}
          className="select min-h-9 w-auto py-1 text-sm"
        >
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
          <option value="all">All</option>
        </select>
      </Toolbar>

      {error && <p className="banner-danger mb-2">{error}</p>}

      <DataList
        items={pageSkus}
        getRowKey={(sku) => sku.skuCode}
        columns={columns}
        loading={loading}
        emptyMessage="No SKUs match."
        actions={(sku) => (
          <div className="flex items-center justify-end gap-1">
            <button onClick={() => onEdit(sku)} className="btn-secondary btn-sm">
              Edit
            </button>
            <OverflowMenu
              items={
                sku.active
                  ? [{ label: 'Deactivate', onSelect: () => handleDeactivate(sku.skuCode), danger: true }]
                  : []
              }
            />
          </div>
        )}
      />

      {!loading && filtered.length > 0 && pageCount > 1 && (
        <div className="mt-3 flex items-center justify-between">
          <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0} className="btn-secondary btn-sm">
            Previous
          </button>
          <span className="text-muted text-sm">
            Page {page + 1} of {pageCount} ({filtered.length} SKUs)
          </span>
          <button
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            disabled={page >= pageCount - 1}
            className="btn-secondary btn-sm"
          >
            Next
          </button>
        </div>
      )}
    </div>
  )
}
