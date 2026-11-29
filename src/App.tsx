import { useState } from 'react'
import { AuthProvider, useAuth } from './AuthContext'
import SignIn from './SignIn'
import DonorList from './donors/DonorList'
import DonorForm from './donors/DonorForm'
import SkuList from './skus/SkuList'
import SkuForm from './skus/SkuForm'
import BuyerList from './buyers/BuyerList'
import BuyerForm from './buyers/BuyerForm'
import OrderList from './orders/OrderList'
import OrderBuilder from './orders/OrderBuilder'
import ReturnForm from './orders/ReturnForm'
import StockList from './inventory/StockList'
import CountScreen from './inventory/CountScreen'
import Reports from './reports/Reports'
import TeardownScreen from './teardown/TeardownScreen'
import ReceivingScreen from './receiving/ReceivingScreen'
import PosScreen from './pos/PosScreen'
import ExpenseList from './expenses/ExpenseList'
import ExpenseForm from './expenses/ExpenseForm'
import DailyCloseTabs from './dailyClose/DailyCloseTabs'
import TeardownProfileList from './teardownProfiles/TeardownProfileList'
import TeardownProfileForm from './teardownProfiles/TeardownProfileForm'
import SupplierList from './suppliers/SupplierList'
import SupplierForm from './suppliers/SupplierForm'
import PhoneBatchList from './phoneBatches/PhoneBatchList'
import ReceivePhoneBatchForm from './phoneBatches/ReceivePhoneBatchForm'
import type { Buyer, SalesOrder, Sku, Supplier, TeardownProfile } from './types'

type Section =
  | 'pos'
  | 'inventory'
  | 'count'
  | 'donors'
  | 'teardown'
  | 'teardownProfiles'
  | 'skus'
  | 'buyers'
  | 'suppliers'
  | 'phoneBatches'
  | 'orders'
  | 'receiving'
  | 'expenses'
  | 'dailyClose'
  | 'reports'
type View = 'list' | 'form' | 'return'

const NAV: { key: Section; label: string }[] = [
  { key: 'pos', label: 'Sell' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'count', label: 'Count' },
  { key: 'donors', label: 'Donors' },
  { key: 'teardown', label: 'Teardown' },
  { key: 'teardownProfiles', label: 'Teardown profiles' },
  { key: 'skus', label: 'SKUs' },
  { key: 'buyers', label: 'Buyers' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'phoneBatches', label: 'Phone batches' },
  { key: 'orders', label: 'Orders' },
  { key: 'receiving', label: 'Receiving' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'dailyClose', label: 'Daily close' },
  { key: 'reports', label: 'Reports' },
]

function AppShell() {
  const { loading, user, isStaff } = useAuth()
  const [section, setSection] = useState<Section>('pos')
  const [view, setView] = useState<View>('list')
  const [editingRecord, setEditingRecord] = useState<Sku | Buyer | TeardownProfile | Supplier | null>(null)
  const [returningOrder, setReturningOrder] = useState<SalesOrder | null>(null)

  if (loading) {
    return null
  }

  if (!user) {
    return <SignIn />
  }

  if (!isStaff) {
    return (
      <div className="surface-page flex items-center justify-center p-6 text-center">
        <p className="text-muted text-base">Signed in, but this account isn't authorized for MobiSource.</p>
      </div>
    )
  }

  function goToSection(next: Section) {
    setSection(next)
    setView('list')
    setEditingRecord(null)
    setReturningOrder(null)
  }

  return (
    <div className="surface-page">
      <nav className="sticky top-0 z-10 flex gap-1.5 overflow-x-auto border-b border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-950/95">
        {NAV.map((item) => (
          <button
            key={item.key}
            onClick={() => goToSection(item.key)}
            className={section === item.key ? 'nav-link-on' : 'nav-link-off'}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {section === 'pos' && <PosScreen />}

      {section === 'inventory' && <StockList />}

      {section === 'count' && <CountScreen />}

      {section === 'donors' && view === 'list' && <DonorList onIntake={() => setView('form')} />}
      {section === 'donors' && view === 'form' && <DonorForm onDone={() => setView('list')} />}

      {section === 'teardown' && <TeardownScreen />}

      {section === 'teardownProfiles' && view === 'list' && (
        <TeardownProfileList
          onCreate={() => {
            setEditingRecord(null)
            setView('form')
          }}
          onEdit={(profile) => {
            setEditingRecord(profile)
            setView('form')
          }}
        />
      )}
      {section === 'teardownProfiles' && view === 'form' && (
        <TeardownProfileForm profile={editingRecord as TeardownProfile | null} onDone={() => setView('list')} />
      )}

      {section === 'skus' && view === 'list' && (
        <SkuList
          onCreate={() => {
            setEditingRecord(null)
            setView('form')
          }}
          onEdit={(sku) => {
            setEditingRecord(sku)
            setView('form')
          }}
        />
      )}
      {section === 'skus' && view === 'form' && (
        <SkuForm sku={editingRecord as Sku | null} onDone={() => setView('list')} />
      )}

      {section === 'buyers' && view === 'list' && (
        <BuyerList
          onCreate={() => {
            setEditingRecord(null)
            setView('form')
          }}
          onEdit={(buyer) => {
            setEditingRecord(buyer)
            setView('form')
          }}
        />
      )}
      {section === 'buyers' && view === 'form' && (
        <BuyerForm buyer={editingRecord as Buyer | null} onDone={() => setView('list')} />
      )}

      {section === 'suppliers' && view === 'list' && (
        <SupplierList
          onCreate={() => {
            setEditingRecord(null)
            setView('form')
          }}
          onEdit={(supplier) => {
            setEditingRecord(supplier)
            setView('form')
          }}
        />
      )}
      {section === 'suppliers' && view === 'form' && (
        <SupplierForm supplier={editingRecord as Supplier | null} onDone={() => setView('list')} />
      )}

      {section === 'phoneBatches' && view === 'list' && <PhoneBatchList onCreate={() => setView('form')} />}
      {section === 'phoneBatches' && view === 'form' && (
        <ReceivePhoneBatchForm onDone={() => setView('list')} />
      )}

      {section === 'orders' && view === 'list' && (
        <OrderList
          onCreate={() => setView('form')}
          onReturn={(order) => {
            setReturningOrder(order)
            setView('return')
          }}
        />
      )}
      {section === 'orders' && view === 'form' && <OrderBuilder onDone={() => setView('list')} />}
      {section === 'orders' && view === 'return' && returningOrder && (
        <ReturnForm order={returningOrder} onDone={() => setView('list')} />
      )}

      {section === 'receiving' && <ReceivingScreen />}

      {section === 'expenses' && view === 'list' && <ExpenseList onRecord={() => setView('form')} />}
      {section === 'expenses' && view === 'form' && <ExpenseForm onDone={() => setView('list')} />}

      {section === 'dailyClose' && <DailyCloseTabs />}

      {section === 'reports' && <Reports />}
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  )
}

export default App
