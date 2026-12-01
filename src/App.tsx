import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { AuthProvider, isAtLeast, useAuth } from './AuthContext'
import { SECTION_MIN_ROLE } from './sectionRoles'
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
import {
  IconBox,
  IconCart,
  IconCash,
  IconChart,
  IconCheck,
  IconClose,
  IconFactory,
  IconGrid,
  IconHome,
  IconLayers,
  IconList,
  IconMore,
  IconPhone,
  IconReceipt,
  IconSearch,
  IconSettings,
  IconTag,
  IconTruck,
  IconUsers,
  IconWrench,
} from './components/icons'
import { TopBarContext } from './shell/topBar'
import { useNavBadges } from './shell/useNavBadges'
import JumpPalette from './shell/JumpPalette'
import { ROLE_LABEL } from './shell/roleLabel'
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
  icon: () => ReactNode
}

interface NavGroup {
  key: string
  label: string
  sections: NavItem[]
}

// docs/SCHEMA.md §22 — the minimum role a *nav entry* requires lives in
// src/sectionRoles.ts. Omitted means staff+ (visible to everyone signed
// in): true for every section that mixes staff-level and manager-level
// functionality internally — those gate their own create/edit/return
// actions component-side instead of hiding the whole nav entry.

// Grouped as in docs/design/mobisource-ui-reference.html.
const NAV_GROUPS: NavGroup[] = [
  {
    key: 'sell',
    label: 'Sell',
    sections: [
      { key: 'pos', label: 'Sell', icon: IconCart },
      { key: 'orders', label: 'Orders', icon: IconList },
      { key: 'dailyClose', label: 'Daily close', icon: IconCash },
    ],
  },
  {
    key: 'stock',
    label: 'Stock',
    sections: [
      { key: 'inventory', label: 'Inventory', icon: IconBox },
      { key: 'count', label: 'Count', icon: IconCheck },
      { key: 'receiving', label: 'Receiving', icon: IconTruck },
    ],
  },
  {
    key: 'phones',
    label: 'Phones',
    sections: [
      { key: 'phoneBatches', label: 'Phone batches', icon: IconLayers },
      { key: 'donors', label: 'Donors', icon: IconPhone },
      { key: 'teardown', label: 'Teardown', icon: IconWrench },
    ],
  },
  {
    key: 'catalog',
    label: 'Catalog',
    sections: [
      { key: 'skus', label: 'SKUs', icon: IconTag },
      { key: 'teardownProfiles', label: 'Teardown profiles', icon: IconGrid },
    ],
  },
  {
    key: 'people',
    label: 'People · Money',
    sections: [
      { key: 'buyers', label: 'Buyers', icon: IconUsers },
      { key: 'suppliers', label: 'Suppliers', icon: IconFactory },
      { key: 'expenses', label: 'Expenses', icon: IconReceipt },
      { key: 'reports', label: 'Reports', icon: IconChart },
    ],
  },
]

// docs/SCHEMA.md §22 — Settings opens from the gear by the user, and its
// nav entry is staff+ (not owner-only): "this device's printer" must be
// reachable by every role. SettingsScreen restricts the other tabs.
const SETTINGS_ITEM: NavItem = { key: 'settings', label: 'Settings', icon: IconSettings }
const HOME_ITEM: NavItem = { key: 'home', label: 'Home', icon: IconHome }

const SECTION_LABEL: Record<Section, string> = Object.fromEntries(
  [HOME_ITEM, SETTINGS_ITEM, ...NAV_GROUPS.flatMap((g) => g.sections)].map((s) => [s.key, s.label]),
) as Record<Section, string>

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
      <span className="wordmark-mark">M</span>
      MobiSource
    </span>
  )
}

function initials(email: string | null | undefined): string {
  const local = (email ?? '').split('@')[0]
  const parts = local.split(/[._-]+/).filter(Boolean)
  const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : local.slice(0, 2)
  return (letters || 'ME').toUpperCase()
}

function AppShell() {
  const { loading, user, role } = useAuth()
  const [section, setSection] = useState<Section>('home')
  const [view, setView] = useState<View>('list')
  const [editingRecord, setEditingRecord] = useState<Sku | Buyer | TeardownProfile | Supplier | null>(null)
  const [returningOrder, setReturningOrder] = useState<SalesOrder | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [topBarSlot, setTopBarSlot] = useState<HTMLElement | null>(null)
  const topBarRef = useCallback((node: HTMLDivElement | null) => setTopBarSlot(node), [])
  const badges = useNavBadges(role, `${section}:${view}`)

  // ⌘K / Ctrl+K opens the jump-to-page palette from anywhere.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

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

  const jumpTargets = [
    { ...HOME_ITEM, group: 'Home' },
    ...visibleGroups.flatMap((g) => g.sections.map((s) => ({ ...s, group: g.label }))),
    { ...SETTINGS_ITEM, group: 'Settings' },
  ]

  function badgeFor(key: Section): ReactNode {
    if (key === 'orders' && badges.orders) return <span className="sidebar-count">{badges.orders}</span>
    if (key === 'teardown' && badges.teardown) return <span className="sidebar-count">{badges.teardown}</span>
    if (key === 'dailyClose' && badges.dailyCloseDue)
      return <span className="count-dot ml-auto" aria-label="Yesterday's till isn't closed" />
    return null
  }

  function navButton(item: NavItem, className: (on: boolean) => string) {
    return (
      <button key={item.key} onClick={() => goToSection(item.key)} className={className(section === item.key)}>
        <item.icon />
        {item.label}
        {badgeFor(item.key)}
      </button>
    )
  }

  return (
    <TopBarContext.Provider value={topBarSlot}>
    <div className="surface-page flex">
      {/* Desktop sidebar */}
      <aside className="sidebar">
        <button onClick={() => goToSection('home')} className="mb-3.5 px-2 pt-1 text-left">
          <Wordmark />
        </button>
        <button onClick={() => setPaletteOpen(true)} className="sidebar-search">
          <IconSearch />
          Search or jump to…
          <kbd>⌘K</kbd>
        </button>

        <nav className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-3" aria-label="Primary">
          {navButton(HOME_ITEM, (on) => (on ? 'sidebar-link-on' : 'sidebar-link-off'))}
          {visibleGroups.map((group) => (
            <div key={group.key}>
              <p className="sidebar-group-title">{group.label}</p>
              {group.sections.map((item) => navButton(item, (on) => (on ? 'sidebar-link-on' : 'sidebar-link-off')))}
            </div>
          ))}
        </nav>

        <div className="sidebar-me">
          <span className="avatar">{initials(user.email)}</span>
          <span className="min-w-0">
            <b className="block truncate text-[12.5px] font-medium text-white">{user.displayName || user.email}</b>
            <small className="block text-[11.5px] text-side-ink-2">{ROLE_LABEL[role]}</small>
          </span>
          <button
            onClick={() => goToSection('settings')}
            className={`ml-auto grid h-7 w-7 place-items-center rounded-md hover:bg-side-2 ${
              section === 'settings' ? 'text-white' : 'text-side-ink-2'
            }`}
            aria-label="Settings"
            title="Settings"
          >
            <IconSettings />
          </button>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col pb-[58px] sm:pb-0">
        <header className="topbar">
          <div ref={topBarRef} className="topbar-slot flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 py-2" />
          <h1 className="topbar-default page-title">{SECTION_LABEL[section]}</h1>
        </header>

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
            onOpenSection={goToSection}
          />
        )}

        {section === 'pos' && <PosScreen />}

        {section === 'inventory' && <StockList onStartCount={() => goToSection('count')} />}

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
        <button onClick={() => setMoreOpen(true)} className={moreOpen ? 'bottom-nav-link-on' : 'bottom-nav-link-off'}>
          <IconMore />
          More
        </button>
      </nav>

      {moreOpen && (
        <>
          <div className="overlay-backdrop sm:hidden" onClick={() => setMoreOpen(false)} />
          <div className="sheet-panel sm:hidden" role="dialog" aria-modal="true" aria-label="More sections">
            <div className="mb-1 flex items-center justify-between">
              <p className="section-title">More</p>
              <button onClick={() => setMoreOpen(false)} className="overflow-menu-trigger" aria-label="Close">
                <IconClose />
              </button>
            </div>
            {visibleGroups.map((group) => (
              <div key={group.key}>
                <p className="sheet-group-title">{group.label}</p>
                {group.sections.map((item) => navButton(item, (on) => (on ? 'sheet-link-on' : 'sheet-link-off')))}
              </div>
            ))}
            <p className="sheet-group-title">Settings</p>
            {navButton(SETTINGS_ITEM, (on) => (on ? 'sheet-link-on' : 'sheet-link-off'))}
          </div>
        </>
      )}

      {paletteOpen && (
        <JumpPalette
          targets={jumpTargets}
          onClose={() => setPaletteOpen(false)}
          onJump={(key) => {
            setPaletteOpen(false)
            goToSection(key as Section)
          }}
        />
      )}
    </div>
    </TopBarContext.Provider>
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
