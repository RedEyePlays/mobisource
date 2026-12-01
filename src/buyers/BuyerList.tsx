import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { BuyerTaxStatusBadge } from '../components/StatusBadge'
import type { Buyer } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

export default function BuyerList({ onCreate, onEdit }: { onCreate: () => void; onEdit: (buyer: Buyer) => void }) {
  const { role } = useAuth()
  const canEdit = isAtLeast(role, 'manager')
  const [buyers, setBuyers] = useState<Buyer[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'buyers'), orderBy('name')))
      if (!cancelled) {
        setBuyers(snap.docs.map((d) => d.data() as Buyer))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<Buyer>[] = [
    { key: 'name', header: 'Name', cell: (b) => b.name, cardTitle: true },
    { key: 'type', header: 'Type', cell: (b) => b.type, cardSubtitle: true },
    { key: 'tier', header: 'Tier', cell: (b) => b.tier },
    { key: 'terms', header: 'Terms', cell: (b) => b.terms },
    { key: 'tax', header: 'Tax', cell: (b) => <BuyerTaxStatusBadge status={b.taxStatus ?? 'taxable'} /> },
    { key: 'country', header: 'Country', cell: (b) => b.country ?? 'CA', className: 'font-mono text-[13px]' },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Buyers"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            {canEdit && (
              <button onClick={onCreate} className="btn-primary btn-sm">
                New buyer
              </button>
            )}
          </>
        }
      />

      <DataList
        items={buyers}
        getRowKey={(b) => b.buyerId}
        columns={columns}
        loading={loading}
        emptyMessage="No buyers yet."
        actions={
          canEdit
            ? (b) => (
                <button onClick={() => onEdit(b)} className="btn-secondary btn-sm">
                  Edit
                </button>
              )
            : undefined
        }
      />
    </div>
  )
}
