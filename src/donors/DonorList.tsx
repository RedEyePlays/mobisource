import { Fragment, useEffect, useState } from 'react'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { DonorStatusBadge } from '../components/StatusBadge'
import EmptyState from '../components/EmptyState'
import { gradeLabel, modelLabel, partTypeLabel } from '../lib/labels'
import { cents } from '../types'
import type { Donor, Teardown } from '../types'

/** `MS-{PART}-{MODEL}-{GRADE}-{SOURCE}` → "iPhone 14 Pro · Screen · Grade A" — same phrasing as skuLabel/skuDescription, from the code alone (no Sku doc loaded here). */
function describeSkuCode(skuCode: string): string {
  const [, part, model, grade] = skuCode.split('-')
  if (!part || !model || !grade) return skuCode
  return `${modelLabel(model)} · ${partTypeLabel(part)} · ${gradeLabel(grade)}`
}

function TeardownParts({ teardownId }: { teardownId: string }) {
  const [teardown, setTeardown] = useState<Teardown | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const snap = await getDoc(doc(db, 'teardowns', teardownId))
      if (!cancelled) {
        setTeardown(snap.exists() ? (snap.data() as Teardown) : null)
        setLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [teardownId])

  if (loading) return <p className="text-muted pl-4 text-sm">Loading parts…</p>
  if (!teardown) return <p className="text-muted pl-4 text-sm">Teardown record not found.</p>

  return (
    <div className="flex flex-col gap-2 py-2 pl-0 text-sm sm:pl-4">
      {teardown.allocations.map((a) => (
        <div key={a.skuCode} className="data-card-row">
          <span>
            {describeSkuCode(a.skuCode)}
            <span className="text-muted ml-2 font-mono text-xs">{a.skuCode}</span>
          </span>
          <Money amount={a.allocatedCost} size="sm" />
        </div>
      ))}
      {teardown.scrapped.map((s, i) => (
        <div key={`scrapped-${i}`} className="data-card-row">
          <span>
            {partTypeLabel(s.partType)} <span className="text-muted">— scrapped ({s.reason})</span>
          </span>
          <Money amount={cents(0)} size="sm" />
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
  const [donors, setDonors] = useState<Donor[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(collection(db, 'donors'))
      if (!cancelled) {
        setDonors(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Donor))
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
                    <p className="truncate text-base font-semibold">{modelLabel(donor.model)}</p>
                    <p className="text-muted truncate text-sm">
                      {donor.imei || `No IMEI — ${donor.imeiBlankReason}`}
                    </p>
                  </div>
                  <DonorStatusBadge status={donor.status} />
                </div>
                <div className="flex flex-col gap-1 border-t border-slate-100 pt-2 dark:border-slate-800/80">
                  <div className="data-card-row">
                    <span className="text-muted">Condition</span>
                    <span>{donor.condition}</span>
                  </div>
                  <div className="data-card-row">
                    <span className="text-muted">Purchase cost</span>
                    <Money amount={donor.purchaseCost} size="sm" />
                  </div>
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
                  <th>Purchase cost</th>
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
                      <td>
                        <Money amount={donor.purchaseCost} size="md" />
                      </td>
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
                        <td colSpan={6}>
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
