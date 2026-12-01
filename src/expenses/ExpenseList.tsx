import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { formatDate } from '../lib/labels'
import type { Expense } from '../types'

export default function ExpenseList({ onRecord }: { onRecord: () => void }) {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'expenses'), orderBy('date', 'desc')))
      if (!cancelled) {
        setExpenses(snap.docs.map((d) => d.data() as Expense))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<Expense>[] = [
    { key: 'description', header: 'Description', cardTitle: true, cell: (e) => e.description },
    {
      key: 'date',
      header: 'Date',
      cardSubtitle: true,
      cell: (e) => formatDate(e.date.toDate()),
    },
    { key: 'amount', header: 'Amount', cell: (e) => <Money amount={e.amount} size="sm" /> },
    { key: 'hst', header: 'HST paid', className: 'num-md', cell: (e) => <Money amount={e.hstPaidCAD} size="sm" /> },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Expenses"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            <button onClick={onRecord} className="btn-primary btn-sm">
              Record expense
            </button>
          </>
        }
      />

      <DataList
        items={expenses}
        getRowKey={(e) => e.expenseId}
        columns={columns}
        loading={loading}
        emptyMessage="No expenses recorded yet."
      />
    </div>
  )
}
