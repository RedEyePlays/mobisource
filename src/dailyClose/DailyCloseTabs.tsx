import { useEffect, useState } from 'react'
import DailyCloseScreen from './DailyCloseScreen'
import CloseList from './CloseList'
import { isAtLeast, useAuth } from '../AuthContext'

type Tab = 'close' | 'history'

const TABS: { key: Tab; label: string }[] = [
  { key: 'close', label: 'Close today' },
  { key: 'history', label: 'History' },
]

export default function DailyCloseTabs() {
  const { role } = useAuth()
  // History shows past days' totals (and the variance trail behind them)
  // — manager+ per docs/SCHEMA.md §22; today's close stays staff+ so
  // whoever's at the register can count the drawer.
  const canSeeHistory = isAtLeast(role, 'manager')
  const [tab, setTab] = useState<Tab>('close')

  useEffect(() => {
    if (tab === 'history' && !canSeeHistory) setTab('close')
  }, [tab, canSeeHistory])

  const visibleTabs = TABS.filter((t) => t.key !== 'history' || canSeeHistory)

  return (
    <div>
      <div className="flex gap-2 overflow-x-auto border-b border-slate-200 px-4 pt-4 sm:px-6 dark:border-slate-800">
        {visibleTabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={tab === t.key ? 'tab-link-on' : 'tab-link-off'}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'close' && <DailyCloseScreen />}
      {tab === 'history' && canSeeHistory && <CloseList />}
    </div>
  )
}
