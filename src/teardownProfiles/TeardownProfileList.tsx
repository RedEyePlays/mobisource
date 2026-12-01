import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, getDocs, orderBy, query } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import PageHeader from '../components/PageHeader'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import ConfirmDialog from '../components/ConfirmDialog'
import { modelLabel } from '../lib/labels'
import type { TeardownProfile } from '../types'

export default function TeardownProfileList({
  onCreate,
  onEdit,
}: {
  onCreate: () => void
  onEdit: (profile: TeardownProfile) => void
}) {
  const [profiles, setProfiles] = useState<TeardownProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [error, setError] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmingProfile, setConfirmingProfile] = useState<TeardownProfile | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      setLoading(true)
      const snap = await getDocs(query(collection(db, 'teardownProfiles'), orderBy('profileId')))
      if (!cancelled) {
        setProfiles(snap.docs.map((d) => d.data() as TeardownProfile))
        setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  async function handleDelete(profileId: string) {
    setError('')
    setDeletingId(profileId)
    try {
      const deleteTeardownProfile = httpsCallable(functions, 'deleteTeardownProfile')
      await deleteTeardownProfile({ profileId })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setDeletingId(null)
      setConfirmingProfile(null)
    }
  }

  const columns: DataListColumn<TeardownProfile>[] = [
    { key: 'model', header: 'Model', cell: (p) => modelLabel(p.model), cardTitle: true },
    { key: 'profileId', header: 'Profile', cell: (p) => <span className="font-mono text-[12px]">{p.profileId}</span>, cardSubtitle: true },
    { key: 'grade', header: 'Donor grade', cell: (p) => p.donorGrade },
    { key: 'parts', header: 'Expected parts', cell: (p) => p.expectedParts.length, className: 'num-md' },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Teardown profiles"
        action={
          <>
            <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
              Refresh
            </button>
            <button onClick={onCreate} className="btn-primary btn-sm">
              New profile
            </button>
          </>
        }
      />

      {error && <p className="banner-danger mb-2">{error}</p>}

      <DataList
        items={profiles}
        getRowKey={(p) => p.profileId}
        columns={columns}
        loading={loading}
        emptyMessage="No teardown profiles yet."
        actions={(profile) => (
          <div className="flex items-center justify-end gap-1">
            <button onClick={() => onEdit(profile)} className="btn-secondary btn-sm">
              Edit
            </button>
            <button
              onClick={() => setConfirmingProfile(profile)}
              disabled={deletingId === profile.profileId}
              className="btn-secondary btn-sm"
            >
              {deletingId === profile.profileId ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        )}
      />

      {confirmingProfile && (
        <ConfirmDialog
          title={`Delete ${confirmingProfile.profileId}?`}
          message="This can't be undone."
          confirmLabel="Delete"
          danger
          busy={deletingId === confirmingProfile.profileId}
          onConfirm={() => void handleDelete(confirmingProfile.profileId)}
          onCancel={() => setConfirmingProfile(null)}
        />
      )}
    </div>
  )
}
