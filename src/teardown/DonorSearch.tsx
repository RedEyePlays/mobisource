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
    <div className="page flex max-w-3xl flex-col gap-4">
      <PageHeader title="Tear down a donor" subtitle={loading ? undefined : `${filtered.length} intact`} />

      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search by IMEI or model"
        aria-label="Search by IMEI or model"
        autoFocus
        className="input"
      />

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-muted text-[13px]">
          {donors.length === 0 ? 'No intact donors to tear down.' : 'No donors match that search.'}
        </p>
      ) : (
        <ul className="table-wrap divide-y divide-line-2">
          {filtered.map((donor) => (
            <li key={donor.id}>
              <button
                onClick={() => onSelect(donor)}
                className="flex min-h-10 w-full items-center gap-3 px-4 py-2 text-left text-[13px] hover:bg-panel-2 focus-visible:bg-panel-2"
              >
                <span className="grade" aria-label={`Condition ${donor.condition}`}>
                  {donor.condition}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{modelLabel(donor.model)}</span>
                  <span className={donor.imei ? 'mono block truncate text-ink-3' : 'block truncate text-ink-3'}>
                    {donor.imei || `IMEI blank — ${donor.imeiBlankReason}`}
                  </span>
                </span>
                {showCost && <Money amount={costsByDonorId[donor.id]?.purchaseCost ?? (0 as Cents)} size="md" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
