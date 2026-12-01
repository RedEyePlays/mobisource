import '../styles/screens.css'
import { useEffect, useMemo, useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { modelLabel } from '../lib/labels'
import type { Cents, Donor, DonorCosts } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

export default function DonorSearch({ onSelect }: { onSelect: (donor: Donor) => void }) {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [donors, setDonors] = useState<Donor[]>([])
  const [costsByDonorId, setCostsByDonorId] = useState<Record<string, DonorCosts>>({})
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [snap, costsSnap] = await Promise.all([
        getDocs(query(collection(db, 'donors'), where('status', '==', 'intact'))),
        showCost ? getDocs(collection(db, 'donorCosts')) : Promise.resolve(null),
      ])
      if (!cancelled) {
        setDonors(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Donor))
        setCostsByDonorId(
          costsSnap ? Object.fromEntries(costsSnap.docs.map((d) => [d.id, d.data() as DonorCosts])) : {},
        )
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [showCost])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return donors
    return donors.filter((d) => d.model.toLowerCase().includes(q) || d.imei.toLowerCase().includes(q))
  }, [donors, search])

  return (
    <div className="mx-auto max-w-lg p-4">
      <PageHeader title="Tear down a donor" />

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by IMEI or model"
        autoFocus
        className="input mb-4 py-4 text-[15px]"
      />

      {loading ? (
        <div className="loading-state text-[15px]">
          <span className="spinner" />
          Loading…
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-muted text-[15px]">
          {donors.length === 0 ? 'No intact donors to tear down.' : 'No donors match that search.'}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((donor) => (
            <button
              key={donor.id}
              onClick={() => onSelect(donor)}
              className="card active:bg-panel-2 w-full px-4 py-4 text-left"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-semibold">{modelLabel(donor.model)}</span>
                {showCost && <Money amount={costsByDonorId[donor.id]?.purchaseCost ?? (0 as Cents)} size="lg" />}
              </div>
              <div className="text-muted mt-1">{donor.imei || `IMEI blank — ${donor.imeiBlankReason}`}</div>
              <div className="text-muted">Condition {donor.condition}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
