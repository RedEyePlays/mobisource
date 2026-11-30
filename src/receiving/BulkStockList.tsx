import { useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import type { BulkStock } from '../types'

export default function BulkStockList() {
  const [stock, setStock] = useState<BulkStock[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(collection(db, 'bulkStock'))
      if (!cancelled) {
        setStock(snap.docs.map((d) => d.data() as BulkStock).sort((a, b) => a.skuCode.localeCompare(b.skuCode)))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<BulkStock>[] = [
    { key: 'sku', header: 'SKU', cardTitle: true, cell: (s) => <span className="font-mono">{s.skuCode}</span> },
    { key: 'qty', header: 'Qty on hand', cell: (s) => s.qtyOnHand },
    { key: 'cost', header: 'Avg landed cost', cell: (s) => <Money amount={s.avgLandedCost} size="sm" /> },
    { key: 'reorderPoint', header: 'Reorder point', cell: (s) => s.reorderPoint },
    {
      key: 'reorder',
      header: 'Status',
      cell: (s) => (s.qtyOnHand <= s.reorderPoint ? <span className="badge badge-amber">Reorder</span> : null),
    },
  ]

  return (
    <div className="p-4 sm:p-6">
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
