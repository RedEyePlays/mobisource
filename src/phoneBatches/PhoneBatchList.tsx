import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money, { formatMoney } from '../components/Money'
import EmptyState from '../components/EmptyState'
import { formatDate, modelLabel } from '../lib/labels'
import type { Cents, Donor, DonorCosts, PhoneBatch, PhoneBatchCosts } from '../types'

export default function PhoneBatchList({ onCreate }: { onCreate: () => void }) {
  const [batches, setBatches] = useState<PhoneBatch[]>([])
  const [costsByBatchId, setCostsByBatchId] = useState<Record<string, PhoneBatchCosts>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null)
  const [phonesByBatch, setPhonesByBatch] = useState<Record<string, Donor[]>>({})
  const [donorCostsByDonorId, setDonorCostsByDonorId] = useState<Record<string, DonorCosts>>({})
  const [loadingPhones, setLoadingPhones] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [snap, costsSnap, donorCostsSnap] = await Promise.all([
        getDocs(query(collection(db, 'phoneBatches'), orderBy('createdAt', 'desc'))),
        getDocs(collection(db, 'phoneBatchCosts')),
        getDocs(collection(db, 'donorCosts')),
      ])
      if (!cancelled) {
        setBatches(snap.docs.map((d) => d.data() as PhoneBatch))
        setCostsByBatchId(Object.fromEntries(costsSnap.docs.map((d) => [d.id, d.data() as PhoneBatchCosts])))
        setDonorCostsByDonorId(Object.fromEntries(donorCostsSnap.docs.map((d) => [d.id, d.data() as DonorCosts])))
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
    <div className="page">
      <PageHeader
        title="Phone batches"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            <button onClick={onCreate} className="btn-primary btn-sm">
              Receive batch
            </button>
          </>
        }
      />

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : batches.length === 0 ? (
        <EmptyState
          message="No phone batches yet."
          action={
            <button onClick={onCreate} className="btn-primary btn-sm">
              Receive batch
            </button>
          }
        />
      ) : (
        <div className="table-wrap divide-y divide-line-2">
          {batches.map((batch) => (
            <div key={batch.batchId} className="px-4 py-2.5">
              <button
                onClick={() => toggleExpand(batch.batchId)}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {formatDate(batch.purchaseDate.toDate())} · {batch.supplierName}
                  </div>
                  <div className="text-muted text-[13px]">
                    {batch.phoneCount} {batch.phoneCount === 1 ? 'phone' : 'phones'}
                    {batch.currency === 'USD' &&
                      costsByBatchId[batch.batchId] &&
                      ` · ${formatMoney(costsByBatchId[batch.batchId].totalPaid)} USD @ ${costsByBatchId[batch.batchId].fxRate}`}
                  </div>
                </div>
                <Money amount={costsByBatchId[batch.batchId]?.totalCAD ?? (0 as Cents)} size="md" />
              </button>

              {expandedBatchId === batch.batchId && (
                <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
                  {loadingPhones && !phonesByBatch[batch.batchId] ? (
                    <div className="loading-state">
                      <span className="spinner" />
                      Loading…
                    </div>
                  ) : (
                    (phonesByBatch[batch.batchId] ?? []).map((donor) => (
                      <div key={donor.id} className="data-card-row">
                        <span className="min-w-0 truncate">
                          {modelLabel(donor.model)}
                          <span className="text-muted ml-2 text-[12px]">
                            {donor.imei || donor.imeiBlankReason} · Grade {donor.condition}
                          </span>
                        </span>
                        <Money amount={donorCostsByDonorId[donor.id]?.purchaseCost ?? (0 as Cents)} size="sm" />
                      </div>
                    ))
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
