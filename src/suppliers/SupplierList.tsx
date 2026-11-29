import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { db } from '../firebase'
import type { Supplier } from '../types'

export default function SupplierList({
  onCreate,
  onEdit,
}: {
  onCreate: () => void
  onEdit: (supplier: Supplier) => void
}) {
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

  return (
    <div className="p-4 sm:p-6">
      <div className="page-header">
        <h2 className="page-title">Suppliers</h2>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
          <button onClick={onCreate} className="btn-primary btn-sm">
            New supplier
          </button>
        </div>
      </div>

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : suppliers.length === 0 ? (
        <p className="empty-state">No suppliers yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table-base">
            <thead>
              <tr>
                <th>Name</th>
                <th>Country</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Active</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr key={supplier.supplierId}>
                  <td>{supplier.name}</td>
                  <td>{supplier.country}</td>
                  <td>{supplier.contact?.phone ?? ''}</td>
                  <td>{supplier.contact?.email ?? ''}</td>
                  <td>{supplier.active ? 'yes' : 'no'}</td>
                  <td>
                    <button onClick={() => onEdit(supplier)} className="btn-secondary btn-sm">
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
