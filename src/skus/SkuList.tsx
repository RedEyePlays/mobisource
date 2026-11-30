import { useEffect, useMemo, useState } from 'react'
import { collection, doc, getCountFromServer, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { printBulkLabels } from '../printing/printClient'
import type { AccessoryCategory, Cents, Sku, SkuKind } from '../types'

const PAGE_SIZE = 50

function formatCents(cents: Cents) {
  return `$${(cents / 100).toFixed(2)}`
}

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

  return (
    <div className="p-4 sm:p-6">
      <div className="page-header">
        <h2 className="page-title">SKU catalog</h2>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
          <button onClick={onCreate} className="btn-primary btn-sm">
            New SKU
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        <input
          value={query_}
          onChange={(e) => resetToFirstPage(setQuery)(e.target.value)}
          placeholder="Search number, code, name, brand, model, barcode…"
          className="input min-h-9 flex-1 py-1 text-sm"
        />
        <select
          value={kindFilter}
          onChange={(e) => resetToFirstPage(setKindFilter)(e.target.value as SkuKind | 'all')}
          className="select min-h-9 py-1 text-sm"
        >
          <option value="all">All kinds</option>
          <option value="part">Part</option>
          <option value="accessory">Accessory</option>
        </select>
        {kindFilter === 'accessory' && (
          <select
            value={categoryFilter}
            onChange={(e) => resetToFirstPage(setCategoryFilter)(e.target.value as AccessoryCategory | 'all')}
            className="select min-h-9 py-1 text-sm"
          >
            <option value="all">All categories</option>
            {(['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR'] as const).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <select
          value={activeFilter}
          onChange={(e) => resetToFirstPage(setActiveFilter)(e.target.value as 'all' | 'active' | 'inactive')}
          className="select min-h-9 py-1 text-sm"
        >
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
          <option value="all">All</option>
        </select>
      </div>

      {error && <p className="banner-danger mb-2">{error}</p>}

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : filtered.length === 0 ? (
        <p className="empty-state">No SKUs match.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table-base">
              <thead>
                <tr>
                  <th>#</th>
                  <th>SKU</th>
                  <th>Kind</th>
                  <th>Name</th>
                  <th>Tracking</th>
                  <th>Stock on hand</th>
                  <th>Retail</th>
                  <th>Active</th>
                  <th></th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pageSkus.map((sku) => (
                  <tr key={sku.skuCode}>
                    <td className="num-md">{sku.skuNumber ?? '—'}</td>
                    <td className="font-mono text-sm">{sku.skuCode}</td>
                    <td>{sku.kind ?? 'part'}</td>
                    <td>{(sku.kind ?? 'part') === 'accessory' ? sku.displayName : `${sku.partType} ${sku.model}`}</td>
                    <td>{sku.trackingMode}</td>
                    <td className="num-md">{stockBySkuCode[sku.skuCode] ?? '…'}</td>
                    <td className="num-md">{formatCents(sku.listPriceRetail)}</td>
                    <td>{sku.active ? 'yes' : 'no'}</td>
                    <td>
                      <div className="flex gap-2">
                        <button onClick={() => onEdit(sku)} className="btn-secondary btn-sm">
                          Edit
                        </button>
                        {sku.active && (
                          <button onClick={() => handleDeactivate(sku.skuCode)} className="btn-secondary btn-sm">
                            Deactivate
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      {sku.trackingMode === 'bulk' && (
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
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pageCount > 1 && (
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
        </>
      )}
    </div>
  )
}
