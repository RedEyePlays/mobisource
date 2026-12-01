import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { httpsCallable } from 'firebase/functions'
import { sendPasswordResetEmail } from 'firebase/auth'
import { auth, functions } from '../firebase'
import { useAuth } from '../AuthContext'
import type { Role } from '../AuthContext'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'

interface UserRow {
  uid: string
  email: string | null
  role: Role | null
  disabled: boolean
  lastSignInTime: string | null
}

const ROLES: Role[] = ['staff', 'manager', 'owner']

function formatLastSignIn(iso: string | null): string {
  if (!iso) return 'Never'
  return new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })
}

export default function UsersSettings() {
  const { user } = useAuth()
  const [users, setUsers] = useState<UserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyUid, setBusyUid] = useState<string | null>(null)

  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState<Role>('staff')
  const [adding, setAdding] = useState(false)
  const [addMessage, setAddMessage] = useState('')

  const [migrating, setMigrating] = useState(false)
  const [migrateResult, setMigrateResult] = useState<Record<string, number> | null>(null)

  async function load() {
    setLoading(true)
    setError('')
    try {
      const listUsersWithRoles = httpsCallable<Record<string, never>, { users: UserRow[] }>(
        functions,
        'listUsersWithRoles',
      )
      const response = await listUsersWithRoles({})
      setUsers(response.data.users)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function handleAddUser() {
    setError('')
    setAddMessage('')
    setAdding(true)
    try {
      const createUserWithRole = httpsCallable(functions, 'createUserWithRole')
      await createUserWithRole({ email: newEmail, role: newRole })
      await sendPasswordResetEmail(auth, newEmail)
      setAddMessage(`Added ${newEmail} as ${newRole} — a set-your-password email was sent.`)
      setNewEmail('')
      setNewRole('staff')
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setAdding(false)
    }
  }

  async function handleRoleChange(targetUid: string, role: Role) {
    setError('')
    setBusyUid(targetUid)
    try {
      const setUserRole = httpsCallable(functions, 'setUserRole')
      await setUserRole({ targetUid, role })
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusyUid(null)
    }
  }

  async function handleToggleDisabled(targetUid: string, disabled: boolean) {
    setError('')
    setBusyUid(targetUid)
    try {
      const disableUser = httpsCallable(functions, 'disableUser')
      await disableUser({ targetUid, disabled })
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusyUid(null)
    }
  }

  async function handleMigrate() {
    setError('')
    setMigrating(true)
    try {
      const migrateCostSplit = httpsCallable<Record<string, never>, Record<string, number>>(
        functions,
        'migrateCostSplit',
      )
      const response = await migrateCostSplit({})
      setMigrateResult(response.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setMigrating(false)
    }
  }

  const columns: DataListColumn<UserRow>[] = [
    { key: 'email', header: 'Email', cell: (u) => u.email ?? u.uid, cardTitle: true },
    {
      key: 'role',
      header: 'Role',
      cardSubtitle: true,
      cell: (u) =>
        u.uid === user?.uid ? (
          <span className="text-muted text-[13px]" title="Nobody can change their own role.">
            {u.role ?? '—'} (you)
          </span>
        ) : (
          <select
            value={u.role ?? 'staff'}
            disabled={busyUid === u.uid}
            onChange={(e) => void handleRoleChange(u.uid, e.target.value as Role)}
            className="select"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        ),
    },
    {
      key: 'disabled',
      header: 'Status',
      cell: (u) => (
        <button
          onClick={() => void handleToggleDisabled(u.uid, !u.disabled)}
          disabled={busyUid === u.uid}
          className={u.disabled ? 'btn-secondary btn-sm' : 'btn-secondary btn-sm'}
        >
          {u.disabled ? 'Disabled — Enable' : 'Active — Disable'}
        </button>
      ),
    },
    { key: 'lastSignInTime', header: 'Last sign-in', cell: (u) => formatLastSignIn(u.lastSignInTime) },
  ]

  return (
    <div className="page">
      {error && <p className="banner-danger mb-4">{error}</p>}

      <div className="form-panel mb-4 flex flex-col gap-3">
        <h3 className="panel-title">Add a user</h3>
        {addMessage && <p className="banner-success">{addMessage}</p>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="email"
            placeholder="email@example.com"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            className="input sm:flex-1"
          />
          <select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)} className="select sm:w-auto">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button onClick={() => void handleAddUser()} disabled={adding || !newEmail} className="btn-primary sm:w-auto">
            {adding ? 'Adding…' : 'Add user'}
          </button>
        </div>
      </div>

      <DataList items={users} getRowKey={(u) => u.uid} columns={columns} loading={loading} emptyMessage="No users yet." />

      <div className="form-panel mt-4 flex flex-col gap-2">
        <h3 className="panel-title">Cost-data migration</h3>
        <p className="text-muted text-[13px]">
          One-time maintenance: moves cost figures off a handful of older documents onto their own, restricted cost
          records. Safe to run more than once — it only ever acts on documents that still need it.
        </p>
        <button onClick={() => void handleMigrate()} disabled={migrating} className="btn-secondary sm:w-auto">
          {migrating ? 'Running…' : 'Run cost-data migration'}
        </button>
        {migrateResult && (
          <ul className="text-muted text-[13px]">
            {Object.entries(migrateResult).map(([key, count]) => (
              <li key={key}>
                {key}: {count} migrated
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
