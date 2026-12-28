import '../styles/screens.css'
import { Fragment, useEffect, useState } from 'react'
import { collection, doc, documentId, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { DonorStatusBadge } from '../components/StatusBadge'
import EmptyState from '../components/EmptyState'
import { gradeLabel, modelLabel, partTypeLabel } from '../lib/labels'
import { cents } from '../types'
import type { Donor, DonorCosts, StockItem, Teardown, TeardownCosts } from '../types'
import { isAtLeast, useAuth } from '../AuthContext'

/** `MS-{PART}-{MODEL}-{GRADE}` (or an older code with a trailing SOURCE segment, ignored) → "iPhone 14 Pro · Screen · Grade A" — same phrasing as skuLabel/skuDescription, from the code alone (no Sku doc loaded here). */
function describeSkuCode(skuCode: string): string {
  const [, part, model, grade] = skuCode.split('-')
  if (!part || !model || !grade) return skuCode
  return `${modelLabel(model)} · ${partTypeLabel(part)} · ${gradeLabel(grade)}`
}

function TeardownParts({ teardownId }: { teardownId: string }) {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [teardown, setTeardown] = useState<Teardown | null>(null)
  const [items, setItems] = useState<StockItem[]>([])
  const [teardownCosts, setTeardownCosts] = useState<TeardownCosts | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const snap = await getDoc(doc(db, 'teardowns', teardownId))
      const teardownData = snap.exists() ? (snap.data() as Teardown) : null

      const [itemsSnap, costsSnap] = await Promise.all([
        teardownData && teardownData.itemsCreated.length > 0
          ? getDocs(query(collection(db, 'stockItems'), where(documentId(), 'in', teardownData.itemsCreated.slice(0, 30))))
          : Promise.resolve(null),
        showCost ? getDoc(doc(db, 'teardownCosts', teardownId)) : Promise.resolve(null),
      ])

      if (!cancelled) {
        setTeardown(teardownData)
        setItems(itemsSnap ? itemsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as StockItem) : [])
        setTeardownCosts(costsSnap?.exists() ? (costsSnap.data() as TeardownCosts) : null)
        setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [teardownId, showCost])

  if (loading) return <p className="text-muted pl-4 text-[13px]">Loading parts…</p>
  if (!teardown) return <p className="text-muted pl-4 text-[13px]">Teardown record not found.</p>

  const allocatedCostBySku = new Map((teardownCosts?.allocations ?? []).map((a) => [a.skuCode, a.allocatedCost]))
  const harvestedSkuCodes = [...new Set(items.map((i) => i.skuCode))]

  return (
    <div className="flex flex-col gap-2 py-2 pl-0 text-[13px] sm:pl-4">
      {harvestedSkuCodes.map((skuCode) => (
        <div key={skuCode} className="data-card-row">
          <span>
            {describeSkuCode(skuCode)}
            <span className="text-muted ml-2 font-mono text-[12px]">{skuCode}</span>
          </span>
          {showCost && allocatedCostBySku.has(skuCode) && <Money amount={allocatedCostBySku.get(skuCode)!} size="sm" />}
        </div>
      ))}
      {teardown.scrapped.map((s, i) => (
        <div key={`scrapped-${i}`} className="data-card-row">
          <span>
            {partTypeLabel(s.partType)} <span className="text-muted">— scrapped ({s.reason})</span>
          </span>
          {showCost && <Money amount={cents(0)} size="sm" />}
        </div>
      ))}
      {teardown.notHarvested.map((n, i) => (
        <div key={`not-harvested-${i}`} className="data-card-row">
          <span className="text-muted">{partTypeLabel(n.partType)} — not harvested</span>
          <span className="text-muted">—</span>
        </div>
      ))}
    </div>
  )
}

export default function DonorList({ onIntake }: { onIntake: () => void }) {
  const { role } = useAuth()
  const showCost = isAtLeast(role, 'manager')
  const [donors, setDonors] = useState<Donor[]>([])
  const [costsByDonorId, setCostsByDonorId] = useState<Record<string, DonorCosts>>({})
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const [snap, costsSnap] = await Promise.all([
        getDocs(collection(db, 'donors')),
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
  }, [refreshKey, showCost])

  return (
    <div className="page">
      <PageHeader
        title="Donors"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            <button onClick={onIntake} className="btn-primary btn-sm">
              Intake donor
            </button>
          </>
        }
      />

      {loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : donors.length === 0 ? (
        <EmptyState
          message="No donors yet."
          action={
            <button onClick={onIntake} className="btn-primary btn-sm">
              Intake donor
            </button>
          }
        />
      ) : (
        <>
          {/* Phone: stacked cards */}
          <div className="flex flex-col gap-3 sm:hidden">
            {donors.map((donor) => (
              <div key={donor.id} className="data-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold">{modelLabel(donor.model)}</p>
                    <p className="text-muted truncate text-[13px]">
                      {donor.imei || `No IMEI — ${donor.imeiBlankReason}`}
                    </p>
                  </div>
                  <DonorStatusBadge status={donor.status} />
                </div>
                <div className="flex flex-col gap-1 border-t border-line-2 pt-2">
                  <div className="data-card-row">
                    <span className="text-muted">Condition</span>
                    <span>{donor.condition}</span>
                  </div>
                  {showCost && (
                    <div className="data-card-row">
                      <span className="text-muted">Purchase cost</span>
                      <Money amount={costsByDonorId[donor.id]?.purchaseCost ?? cents(0)} size="sm" />
                    </div>
                  )}
                </div>
                {donor.status === 'tornDown' && (
                  <button
                    onClick={() => setExpandedId(expandedId === donor.id ? null : donor.id)}
                    className="btn-secondary btn-sm self-start"
                  >
                    {expandedId === donor.id ? 'Hide parts' : 'View parts'}
                  </button>
                )}
                {expandedId === donor.id && <TeardownParts teardownId={donor.teardownId} />}
              </div>
            ))}
          </div>

          {/* Desktop: table */}
          <div className="hidden table-wrap sm:block">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>IMEI</th>
                  <th>Condition</th>
                  <th>Status</th>
                  {showCost && <th>Purchase cost</th>}
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {donors.map((donor) => (
                  <Fragment key={donor.id}>
                    <tr>
                      <td>{modelLabel(donor.model)}</td>
                      <td>{donor.imei || `(blank — ${donor.imeiBlankReason})`}</td>
                      <td>{donor.condition}</td>
                      <td>
                        <DonorStatusBadge status={donor.status} />
                      </td>
                      {showCost && (
                        <td>
                          <Money amount={costsByDonorId[donor.id]?.purchaseCost ?? cents(0)} size="md" />
                        </td>
                      )}
                      <td>
                        {donor.status === 'tornDown' && (
                          <button
                            onClick={() => setExpandedId(expandedId === donor.id ? null : donor.id)}
                            className="btn-secondary btn-sm"
                          >
                            {expandedId === donor.id ? 'Hide parts' : 'View parts'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {expandedId === donor.id && (
                      <tr>
                        <td colSpan={showCost ? 6 : 5}>
                          <TeardownParts teardownId={donor.teardownId} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
