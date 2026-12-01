import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import type { BulkStock, BulkStockCosts, Cents } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

export default function BulkStockList() {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [stock, setStock] = useState<BulkStock[]>([])
  const [avgLandedCostBySku, setAvgLandedCostBySku] = useState<Record<string, Cents>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [snap, costsSnap] = await Promise.all([
        getDocs(collection(db, 'bulkStock')),
        showCost ? getDocs(collection(db, 'bulkStockCosts')) : Promise.resolve(null),
      ])
      if (!cancelled) {
        setStock(snap.docs.map((d) => d.data() as BulkStock).sort((a, b) => a.skuCode.localeCompare(b.skuCode)))
        setAvgLandedCostBySku(
          Object.fromEntries((costsSnap?.docs ?? []).map((d) => [d.id, (d.data() as BulkStockCosts).avgLandedCost])),
        )
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey, showCost])

  const columns: DataListColumn<BulkStock>[] = [
    { key: 'sku', header: 'SKU', cardTitle: true, cell: (s) => <span className="font-mono">{s.skuCode}</span> },
    { key: 'qty', header: 'Qty on hand', cell: (s) => s.qtyOnHand },
    ...(showCost
      ? [
          {
            key: 'cost',
            header: 'Avg landed cost',
            cell: (s) => <Money amount={avgLandedCostBySku[s.skuCode] ?? (0 as Cents)} size="sm" />,
          } as DataListColumn<BulkStock>,
        ]
      : []),
    { key: 'reorderPoint', header: 'Reorder point', cell: (s) => s.reorderPoint },
    {
      key: 'reorder',
      header: 'Status',
      cell: (s) => (s.qtyOnHand <= s.reorderPoint ? <span className="badge badge-amber">Reorder</span> : null),
    },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Bulk stock"
        action={
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
        }
      />

      <DataList
        items={stock}
        getRowKey={(s) => s.skuCode}
        columns={columns}
        loading={loading}
        emptyMessage="No bulk stock received yet."
      />
    </div>
  )
}
