import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { receiptCurrency } from './receiptCurrency'
import type { BulkReceipt } from '../types'

export default function PendingReceiptsList({ onSelect }: { onSelect: (receipt: BulkReceipt) => void }) {
  const [receipts, setReceipts] = useState<BulkReceipt[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'bulkReceipts'), where('shippingStatus', '==', 'pending')))
      if (!cancelled) {
        setReceipts(snap.docs.map((d) => d.data() as BulkReceipt))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<BulkReceipt>[] = [
    { key: 'supplier', header: 'Supplier', cardTitle: true, cell: (r) => r.supplier },
    { key: 'invoice', header: 'Invoice', cardSubtitle: true, cell: (r) => r.invoiceRef },
    { key: 'currency', header: 'Currency', cell: (r) => receiptCurrency(r) },
    { key: 'lines', header: 'Lines', cell: (r) => r.lines.length },
  ]

  return (
    <div className="page-form">
      <PageHeader
        title="Shipping pending"
        action={
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
        }
      />

      <DataList
        items={receipts}
        getRowKey={(r) => r.receiptId}
        columns={columns}
        loading={loading}
        emptyMessage="No receipts waiting on a shipping bill."
        actions={(receipt) => (
          <button onClick={() => onSelect(receipt)} className="btn-secondary btn-sm">
            Apply shipping
          </button>
        )}
      />
    </div>
  )
}
