import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { AuthProvider, isAtLeast, useAuth } from './AuthContext'
import type { Role } from './AuthContext'
import SignIn from './SignIn'
import Home from './home/Home'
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
import SettingsScreen from './settings/SettingsScreen'
import { IconBox, IconCart, IconChevronLeft, IconClose, IconDollar, IconHome, IconMore, IconPhone, IconSettings, IconTag, IconUsers } from './components/icons'
import type { Buyer, SalesOrder, Sku, Supplier, TeardownProfile } from './types'

type Section =
  | 'home'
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
  | 'settings'
type View = 'list' | 'form' | 'return'

interface NavItem {
  key: Section
  label: string
}

interface NavGroup {
  key: string
  label: string
  icon: () => ReactNode
  sections: NavItem[]
}

// docs/SCHEMA.md §22 — the minimum role a *nav entry* requires. Omitted
// means staff+ (visible to everyone signed in): true for every section
// that mixes staff-level and manager-level functionality internally
// (e.g. buyers/suppliers are staff-viewable but manager-editable, orders
// is staff-viewable/reprintable but manager-buildable/returnable) — those
// gate their own create/edit/return actions component-side instead of
// hiding the whole nav entry. A section listed here is entirely manager+
// (or owner+) with nothing for staff to do in it at all, so hiding the
// nav entry itself is correct, not just a redundant extra gate.
const SECTION_MIN_ROLE: Partial<Record<Section, Role>> = {
  teardownProfiles: 'manager', // catalog/config content adjacent to "SKUs: create and edit"
  phoneBatches: 'manager',
  receiving: 'manager',
  expenses: 'manager',
  reports: 'manager',
}

// docs/UI brief — the 15 sections grouped so the sidebar/bottom-nav reads
// as a handful of things, not fifteen flat tabs.
const NAV_GROUPS: NavGroup[] = [
  {
    key: 'sell',
    label: 'Sell',
    icon: IconCart,
    sections: [
      { key: 'pos', label: 'Sell' },
      { key: 'orders', label: 'Orders' },
      { key: 'dailyClose', label: 'Daily close' },
    ],
  },
  {
    key: 'stock',
    label: 'Stock',
    icon: IconBox,
    sections: [
      { key: 'inventory', label: 'Inventory' },
      { key: 'count', label: 'Count' },
      { key: 'receiving', label: 'Receiving' },
    ],
  },
  {
    key: 'phones',
    label: 'Phones',
    icon: IconPhone,
    sections: [
      { key: 'phoneBatches', label: 'Phone batches' },
      { key: 'donors', label: 'Donors' },
      { key: 'teardown', label: 'Teardown' },
    ],
  },
  {
    key: 'catalog',
    label: 'Catalog',
    icon: IconTag,
    sections: [
      { key: 'skus', label: 'SKUs' },
      { key: 'teardownProfiles', label: 'Teardown profiles' },
    ],
  },
  {
    key: 'people',
    label: 'People',
    icon: IconUsers,
    sections: [
      { key: 'buyers', label: 'Buyers' },
      { key: 'suppliers', label: 'Suppliers' },
    ],
  },
  {
    key: 'money',
    label: 'Money',
    icon: IconDollar,
    sections: [
      { key: 'expenses', label: 'Expenses' },
      { key: 'reports', label: 'Reports' },
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    icon: IconSettings,
    // docs/SCHEMA.md §22 — the nav entry itself is staff+ (not owner-only):
    // "this device's printer" must be reachable by every role.
    // SettingsScreen shows only that device tab to a non-owner and the
    // business/tax/users tabs only to an owner — it, not this nav entry,
    // is where that further restriction happens.
    sections: [{ key: 'settings', label: 'Settings' }],
  },
]

// The bottom tab bar's four fixed tabs (phone) — Home plus the first
// section of the three groups used most often standing at the bench.
const BOTTOM_TABS: { key: Section; label: string; icon: () => ReactNode }[] = [
  { key: 'home', label: 'Home', icon: IconHome },
  { key: 'pos', label: 'Sell', icon: IconCart },
  { key: 'inventory', label: 'Stock', icon: IconBox },
  { key: 'phoneBatches', label: 'Phones', icon: IconPhone },
]

function Wordmark() {
  return (
    <span className="wordmark">
      <span className="wordmark-mark">MS</span>
      MobiSource
    </span>
  )
}

function AppShell() {
  const { loading, user, role } = useAuth()
  const [section, setSection] = useState<Section>('home')
  const [view, setView] = useState<View>('list')
  const [editingRecord, setEditingRecord] = useState<Sku | Buyer | TeardownProfile | Supplier | null>(null)
  const [returningOrder, setReturningOrder] = useState<SalesOrder | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  // A role change (Settings → Users, or a demotion/disable landing live via
  // AuthContext's userRoleVersions watch) can make the section currently
  // open inaccessible out from under the user — bounce back to Home rather
  // than leave a now-hidden nav entry's screen rendered.
  useEffect(() => {
    const minRole = SECTION_MIN_ROLE[section]
    if (minRole && !isAtLeast(role, minRole)) {
      setSection('home')
      setView('list')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role])

  if (loading) {
    return null
  }

  if (!user) {
    return <SignIn />
  }

  if (role == null) {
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
    setMoreOpen(false)
  }

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter((item) => isAtLeast(role, SECTION_MIN_ROLE[item.key] ?? 'staff')),
  })).filter((group) => group.sections.length > 0)
  const visibleBottomTabs = BOTTOM_TABS.filter((tab) => isAtLeast(role, SECTION_MIN_ROLE[tab.key] ?? 'staff'))

  const activeGroupKey = visibleGroups.find((g) => g.sections.some((s) => s.key === section))?.key

  return (
    <div className="surface-page flex">
      {/* Desktop sidebar */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200 bg-white transition-[width] duration-150 sm:flex dark:border-slate-800 dark:bg-slate-950 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          {!sidebarCollapsed && (
            <button onClick={() => goToSection('home')} className="min-w-0">
              <Wordmark />
            </button>
          )}
          <button
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="overflow-menu-trigger"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <span className={sidebarCollapsed ? 'rotate-180' : ''}>
              <IconChevronLeft />
            </span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-4">
          <button
            onClick={() => goToSection('home')}
            className={`mt-2 w-full ${section === 'home' ? 'sidebar-link-on' : 'sidebar-link-off'} ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
            title="Home"
          >
            <IconHome />
            {!sidebarCollapsed && 'Home'}
          </button>

          {sidebarCollapsed
            ? visibleGroups.map((group) => (
                <button
                  key={group.key}
                  onClick={() => goToSection(group.sections[0].key)}
                  className={`mt-1 w-full justify-center ${
                    activeGroupKey === group.key ? 'sidebar-link-on' : 'sidebar-link-off'
                  }`}
                  title={group.label}
                >
                  <group.icon />
                </button>
              ))
            : visibleGroups.map((group) => (
                <div key={group.key}>
                  <p className="sidebar-group-title">{group.label}</p>
                  {group.sections.map((item) => (
                    <button
                      key={item.key}
                      onClick={() => goToSection(item.key)}
                      className={`w-full ${section === item.key ? 'sidebar-link-on' : 'sidebar-link-off'}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ))}
        </nav>
      </aside>

      {/* Main column */}
      <div className="min-h-screen min-w-0 flex-1 pb-20 sm:pb-0">
        {/* Phone top bar: wordmark only (nav lives at the bottom) */}
        <div className="sticky top-0 z-10 flex items-center border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-sm sm:hidden dark:border-slate-800 dark:bg-slate-950/95">
          <Wordmark />
        </div>

        {section === 'home' && (
          <Home
            onSell={() => goToSection('pos')}
            onReceiveBatch={() => {
              setSection('phoneBatches')
              setView('form')
            }}
            onIntakeDonor={() => {
              setSection('donors')
              setView('form')
            }}
          />
        )}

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
        {section === 'phoneBatches' && view === 'form' && <ReceivePhoneBatchForm onDone={() => setView('list')} />}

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

        {section === 'settings' && <SettingsScreen />}
      </div>

      {/* Phone bottom tab bar */}
      <nav className="bottom-nav sm:hidden" aria-label="Primary">
        {visibleBottomTabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => goToSection(tab.key)}
            className={section === tab.key && !moreOpen ? 'bottom-nav-link-on' : 'bottom-nav-link-off'}
          >
            <tab.icon />
            {tab.label}
          </button>
        ))}
        <button
          onClick={() => setMoreOpen(true)}
          className={moreOpen ? 'bottom-nav-link-on' : 'bottom-nav-link-off'}
        >
          <IconMore />
          More
        </button>
      </nav>

      {moreOpen && (
        <>
          <div className="overlay-backdrop sm:hidden" onClick={() => setMoreOpen(false)} />
          <div className="sheet-panel sm:hidden" role="dialog" aria-modal="true" aria-label="More sections">
            <div className="mb-2 flex items-center justify-between">
              <p className="section-title">More</p>
              <button onClick={() => setMoreOpen(false)} className="overflow-menu-trigger" aria-label="Close">
                <IconClose />
              </button>
            </div>
            <div className="flex flex-col gap-4">
              {visibleGroups.map((group) => (
                <div key={group.key}>
                  <p className="sidebar-group-title px-0">{group.label}</p>
                  <div className="flex flex-col gap-0.5">
                    {group.sections.map((item) => (
                      <button
                        key={item.key}
                        onClick={() => goToSection(item.key)}
                        className={section === item.key ? 'sidebar-link-on w-full' : 'sidebar-link-off w-full'}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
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
