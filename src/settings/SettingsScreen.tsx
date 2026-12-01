import '../styles/screens.css'
import { useState } from 'react'
import { useAuth } from '../AuthContext'
import PageHeader from '../components/PageHeader'
import BusinessSettings from './BusinessSettings'
import UsersSettings from './UsersSettings'
import TaxSalesSettings from './TaxSalesSettings'
import DeviceSettings from './DeviceSettings'

type Tab = 'business' | 'users' | 'tax' | 'device'

const OWNER_TABS: { key: Tab; label: string }[] = [
  { key: 'business', label: 'Business' },
  { key: 'users', label: 'Users' },
  { key: 'tax', label: 'Tax & Sales' },
]

/**
 * Settings — docs/SCHEMA.md §22. Owner-only except the Device tab, which
 * is this bench PC's own local print setting, available to any signed-in
 * role (there's nothing sensitive in it, and whoever's at the counter may
 * need to fix the printer).
 */
export default function SettingsScreen() {
  const { role } = useAuth()
  const isOwner = role === 'owner'
  const [tab, setTab] = useState<Tab>(isOwner ? 'business' : 'device')

  const tabs = isOwner ? [...OWNER_TABS, { key: 'device' as const, label: 'Device' }] : []

  return (
    <div>
      <PageHeader title="Settings" subtitle={isOwner ? undefined : 'Device settings — owner sign-in required for the rest'} />

      {isOwner && (
        <div className="px-4 pt-4 sm:px-6 sm:pt-5">
          <div className="tab-bar mb-0">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={tab === t.key ? 'tab-link-on' : 'tab-link-off'}>
              {t.label}
            </button>
          ))}
          </div>
        </div>
      )}

      {(!isOwner || tab === 'device') && <DeviceSettings />}
      {isOwner && tab === 'business' && <BusinessSettings />}
      {isOwner && tab === 'users' && <UsersSettings />}
      {isOwner && tab === 'tax' && <TaxSalesSettings />}
    </div>
  )
}
