import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import type { Timestamp } from 'firebase/firestore'
import { db } from '../firebase'
import { printHarvestedLabel } from '../printing/printClient'
import PageHeader from '../components/PageHeader'
import Toolbar from '../components/Toolbar'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { StockItemStatusBadge } from '../components/StatusBadge'
import { modelLabel, partTypeLabel } from '../lib/labels'
import type { BulkStock, BulkStockCosts, Cents, Grade, Sku, StockItem, StockItemCosts, StockItemStatus } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

const STATUSES: readonly StockItemStatus[] = ['inStock', 'reserved', 'sold', 'scrapped', 'returned']
const GRADES: readonly Grade[] = ['A', 'B', 'C', 'N']

type StockItemRow = StockItem & { id: string }

function daysInStock(createdAt: Timestamp | undefined) {
  if (!createdAt?.toDate) return '—'
  const ms = Date.now() - createdAt.toDate().getTime()
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)))
}

export default function StockList() {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [items, setItems] = useState<StockItemRow[]>([])
  const [skusByCode, setSkusByCode] = useState<Record<string, Sku>>({})
  const [bulkStock, setBulkStock] = useState<BulkStock[]>([])
  const [allocatedCostByItemId, setAllocatedCostByItemId] = useState<Record<string, Cents>>({})
  const [avgLandedCostBySku, setAvgLandedCostBySku] = useState<Record<string, Cents>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const [skuFilter, setSkuFilter] = useState('')
  const [partTypeFilter, setPartTypeFilter] = useState('')
  const [modelFilter, setModelFilter] = useState('')
  const [gradeFilter, setGradeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  const [printingId, setPrintingId] = useState<string | null>(null)
  const [printStatus, setPrintStatus] = useState<Record<string, 'ok' | 'error' | undefined>>({})

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [itemsSnap, skusSnap, bulkSnap, itemCostsSnap, bulkCostsSnap] = await Promise.all([
        getDocs(collection(db, 'stockItems')),
        getDocs(collection(db, 'skus')),
        getDocs(collection(db, 'bulkStock')),
        showCost ? getDocs(collection(db, 'stockItemCosts')) : Promise.resolve(null),
        showCost ? getDocs(collection(db, 'bulkStockCosts')) : Promise.resolve(null),
      ])
      if (cancelled) return

      const skuMap: Record<string, Sku> = {}
      skusSnap.docs.forEach((d) => {
        skuMap[d.id] = d.data() as Sku
      })

      setItems(itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as StockItemRow))
      setSkusByCode(skuMap)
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

  const filteredItems = items.filter((item) => {
    const sku = skusByCode[item.skuCode]
    if (skuFilter && item.skuCode !== skuFilter) return false
    if (partTypeFilter && sku?.partType !== partTypeFilter) return false
    if (modelFilter && sku?.model !== modelFilter) return false
    if (gradeFilter && item.grade !== gradeFilter) return false
    if (statusFilter && item.status !== statusFilter) return false
    return true
  })

  // Value on hand is always over ALL inStock items, independent of the
  // filters above — it's a standing total, not a filtered view.
  const stockItemsValue = items
    .filter((item) => item.status === 'inStock')
    .reduce((sum, item) => sum + (allocatedCostByItemId[item.itemId] ?? 0), 0)
  const bulkStockValue = bulkStock.reduce((sum, b) => sum + b.qtyOnHand * (avgLandedCostBySku[b.skuCode] ?? 0), 0)
  const valueOnHand = stockItemsValue + bulkStockValue

  async function handlePrint(item: StockItemRow) {
    setPrintingId(item.id)
    setPrintStatus((s) => ({ ...s, [item.id]: undefined }))
    try {
      const model = skusByCode[item.skuCode]?.model ?? ''
      await printHarvestedLabel({ itemId: item.itemId, skuCode: item.skuCode, grade: item.grade, model })
      setPrintStatus((s) => ({ ...s, [item.id]: 'ok' }))
    } catch {
      setPrintStatus((s) => ({ ...s, [item.id]: 'error' }))
    } finally {
      setPrintingId(null)
    }
  }

  const columns: DataListColumn<StockItemRow>[] = [
    {
      key: 'sku',
      header: 'Part',
      cardTitle: true,
      cell: (item) => {
        const sku = skusByCode[item.skuCode]
        return sku ? `${modelLabel(sku.model ?? '')} · ${partTypeLabel(sku.partType ?? '')}` : item.skuCode
      },
    },
    { key: 'skuCode', header: 'SKU code', cardSubtitle: true, cell: (item) => <span className="font-mono">{item.skuCode}</span> },
    { key: 'grade', header: 'Grade', cell: (item) => item.grade },
    { key: 'status', header: 'Status', cell: (item) => <StockItemStatusBadge status={item.status} /> },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Allocated cost',
            cell: (item) => <Money amount={allocatedCostByItemId[item.itemId] ?? (0 as Cents)} size="sm" />,
          } as DataListColumn<StockItemRow>,
        ]
      : []),
    { key: 'days', header: 'Days in stock', cell: (item) => daysInStock(item.createdAt) },
  ]

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Stock"
        action={
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
        }
      />

      {showCost && (
        <div className="card mb-4 inline-block px-4 py-3">
          <p className="eyebrow">Value on hand</p>
          <Money amount={valueOnHand as Cents} size="hero" />
        </div>
      )}

      <Toolbar>
        <select value={skuFilter} onChange={(e) => setSkuFilter(e.target.value)} className="select w-auto">
          <option value="">All SKUs</option>
          {Object.keys(skusByCode)
            .sort()
            .map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
        </select>
        <select
          value={partTypeFilter}
          onChange={(e) => setPartTypeFilter(e.target.value)}
          className="select w-auto"
        >
          <option value="">All part types</option>
          {partTypes.map((p) => (
            <option key={p} value={p}>
              {partTypeLabel(p)}
            </option>
          ))}
        </select>
        <select value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} className="select w-auto">
          <option value="">All models</option>
          {models.map((m) => (
            <option key={m} value={m}>
              {modelLabel(m)}
            </option>
          ))}
        </select>
        <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} className="select w-auto">
          <option value="">All grades</option>
          {GRADES.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="select w-auto"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </Toolbar>

      <DataList
        items={filteredItems}
        getRowKey={(item) => item.id}
        columns={columns}
        loading={loading}
        emptyMessage="No stock items match these filters."
        actions={(item) => (
          <div className="flex items-center gap-2">
            <button
              onClick={() => handlePrint(item)}
              disabled={printingId === item.id}
              className="btn-secondary btn-sm"
            >
              {printingId === item.id ? 'Printing…' : 'Print label'}
            </button>
            {printStatus[item.id] === 'ok' && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400">Printed</span>
            )}
            {printStatus[item.id] === 'error' && <span className="text-danger text-xs">Failed</span>}
          </div>
        )}
      />
    </div>
  )
}
