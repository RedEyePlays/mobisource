import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { ActiveBadge } from '../components/StatusBadge'
import type { Supplier } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

export default function SupplierList({
  onCreate,
  onEdit,
}: {
  onCreate: () => void
  onEdit: (supplier: Supplier) => void
}) {
  const { role } = useAuth()
  const canEdit = isAtLeast(role, 'manager')
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'suppliers'), orderBy('name')))
      if (!cancelled) {
        setSuppliers(snap.docs.map((d) => d.data() as Supplier))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  const columns: DataListColumn<Supplier>[] = [
    { key: 'name', header: 'Name', cell: (s) => s.name, cardTitle: true },
    { key: 'country', header: 'Country', cell: (s) => s.country, cardSubtitle: true },
    { key: 'phone', header: 'Phone', cell: (s) => s.contact?.phone ?? '—' },
    { key: 'email', header: 'Email', cell: (s) => s.contact?.email ?? '—' },
    { key: 'active', header: 'Active', cell: (s) => <ActiveBadge active={s.active} /> },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Suppliers"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            {canEdit && (
              <button onClick={onCreate} className="btn-primary btn-sm">
                New supplier
              </button>
            )}
          </>
        }
      />

      <DataList
        items={suppliers}
        getRowKey={(s) => s.supplierId}
        columns={columns}
        loading={loading}
        emptyMessage="No suppliers yet."
        actions={
          canEdit
            ? (s) => (
                <button onClick={() => onEdit(s)} className="btn-secondary btn-sm">
                  Edit
                </button>
              )
            : undefined
        }
      />
    </div>
  )
}
