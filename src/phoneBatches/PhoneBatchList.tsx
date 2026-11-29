import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import type { Donor, PhoneBatch } from '../types'

function formatCents(cents: number) {
  return `$${(cents / 100).toFixed(2)}`
}

function formatDate(timestamp: PhoneBatch['purchaseDate']) {
  return timestamp.toDate().toISOString().slice(0, 10)
}

export default function PhoneBatchList({ onCreate }: { onCreate: () => void }) {
  const [batches, setBatches] = useState<PhoneBatch[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null)
  const [phonesByBatch, setPhonesByBatch] = useState<Record<string, Donor[]>>({})
  const [loadingPhones, setLoadingPhones] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'phoneBatches'), orderBy('createdAt', 'desc')))
      if (!cancelled) {
        setBatches(snap.docs.map((d) => d.data() as PhoneBatch))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  async function toggleExpand(batchId: string) {
    if (expandedBatchId === batchId) {
      setExpandedBatchId(null)
      return
    }
    setExpandedBatchId(batchId)
    if (!phonesByBatch[batchId]) {
      setLoadingPhones(true)
      const snap = await getDocs(query(collection(db, 'donors'), where('batchId', '==', batchId)))
      setPhonesByBatch((p) => ({ ...p, [batchId]: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Donor) }))
      setLoadingPhones(false)
    }
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="page-header">
        <h2 className="page-title">Phone batches</h2>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
          <button onClick={onCreate} className="btn-primary btn-sm">
            Receive batch
          </button>
        </div>
      </div>

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : batches.length === 0 ? (
        <p className="empty-state">No phone batches yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {batches.map((batch) => (
            <div key={batch.batchId} className="card p-3">
              <button
                onClick={() => toggleExpand(batch.batchId)}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
              >
                <div>
                  <div className="font-medium">{formatDate(batch.purchaseDate)} · {batch.supplierName}</div>
                  <div className="text-muted text-sm">
                    {batch.phoneCount} {batch.phoneCount === 1 ? 'phone' : 'phones'}
                    {batch.currency === 'USD' && ` · ${formatCents(batch.totalPaid)} USD @ ${batch.fxRate}`}
                  </div>
                </div>
                <span className="num-md">{formatCents(batch.totalCAD)}</span>
              </button>

              {expandedBatchId === batch.batchId && (
                <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                  {loadingPhones && !phonesByBatch[batch.batchId] ? (
                    <div className="loading-state">
                      <span className="spinner" />
                      Loading…
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table className="table-base">
                        <thead>
                          <tr>
                            <th>Model</th>
                            <th>IMEI</th>
                            <th>Grade</th>
                            <th>Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(phonesByBatch[batch.batchId] ?? []).map((donor) => (
                            <tr key={donor.id}>
                              <td>{donor.model}</td>
                              <td className="font-mono text-sm">{donor.imei || donor.imeiBlankReason}</td>
                              <td>{donor.condition}</td>
                              <td className="num-md">{formatCents(donor.purchaseCost)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
