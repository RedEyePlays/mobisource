import '../styles/screens.css'
import { useState } from 'react'
import BulkReceiveForm from './BulkReceiveForm'
import PendingShipping from './PendingShipping'

// Receiving is a workflow, not a list: what's on hand lives on Products
// (src/products/), so the old "Bulk stock" tab is gone.
type Tab = 'receive' | 'pending'

const TABS: { key: Tab; label: string }[] = [
  { key: 'receive', label: 'Receive shipment' },
  { key: 'pending', label: 'Shipping pending' },
]

export default function ReceivingScreen({ onReceived }: { onReceived?: () => void } = {}) {
  const [tab, setTab] = useState<Tab>('receive')
  // Remounts the form for a fresh, empty shipment when there's nowhere else to go.
  const [formKey, setFormKey] = useState(0)

  return (
    <div>
      <div className="px-4 pt-4 sm:px-6 sm:pt-5">
        <div className="tab-bar mb-0">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={tab === t.key ? 'tab-link-on' : 'tab-link-off'}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'receive' && (
        <BulkReceiveForm key={formKey} onDone={() => (onReceived ? onReceived() : setFormKey((k) => k + 1))} />
      )}
      {tab === 'pending' && <PendingShipping />}
    </div>
  )
}
