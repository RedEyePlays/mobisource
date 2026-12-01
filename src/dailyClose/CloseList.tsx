import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import type { Cents, DailyClose } from '../types'

export default function CloseList() {
  const [closes, setCloses] = useState<DailyClose[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'dailyCloses'), orderBy('date', 'desc')))
      if (!cancelled) {
        setCloses(snap.docs.map((d) => d.data() as DailyClose))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<DailyClose>[] = [
    { key: 'date', header: 'Date', cell: (c) => c.date, cardTitle: true },
    { key: 'cash', header: 'Cash sales', cell: (c) => <Money amount={c.cashSalesTotal} size="sm" /> },
    { key: 'card', header: 'Card sales', cell: (c) => <Money amount={c.cardSalesTotal} size="sm" /> },
    { key: 'etransfer', header: 'e-Transfer sales', cell: (c) => <Money amount={c.eTransferSalesTotal} size="sm" /> },
    { key: 'counted', header: 'Counted cash', cell: (c) => <Money amount={c.countedCash} size="sm" /> },
    {
      key: 'variance',
      header: 'Variance',
      cell: (c) => (
        <span className={c.cashVariance !== 0 ? 'text-danger' : undefined}>
          {c.cashVariance > 0 ? '+' : ''}
          <Money amount={c.cashVariance as Cents} size="sm" />
        </span>
      ),
    },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Close history"
        action={
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
        }
      />

      <DataList
        items={closes}
        getRowKey={(c) => c.date}
        columns={columns}
        loading={loading}
        emptyMessage="No days closed yet."
      />
    </div>
  )
}
