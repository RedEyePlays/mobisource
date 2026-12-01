import { useEffect, useState } from 'react'
import { collection, doc, getCountFromServer, getDoc, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { isAtLeast } from '../roles'
import type { Role } from '../roles'

export interface NavBadges {
  /** Open quotes / parked sales. */
  orders: number | null
  /** Donor phones still intact. */
  teardown: number | null
  /** Yesterday had sales and no close yet (manager+ — staff can't read dailyCloses history). */
  dailyCloseDue: boolean
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

/** 'YYYY-MM-DD' for local yesterday, the same key closeDay uses (dayWindow.ts). */
export function yesterdayWindow(now = new Date()): { date: string; fromMs: number; toMs: number } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return { date: `${from.getFullYear()}-${pad2(from.getMonth() + 1)}-${pad2(from.getDate())}`, fromMs: from.getTime(), toMs: to.getTime() }
}

/** Counts shown beside nav items. Re-read whenever `refreshKey` changes (each navigation). */
export function useNavBadges(role: Role | null, refreshKey: unknown): NavBadges {
  const [badges, setBadges] = useState<NavBadges>({ orders: null, teardown: null, dailyCloseDue: false })

  useEffect(() => {
    if (role == null) return
    let cancelled = false
    async function load() {
      try {
        const [quoted, intact] = await Promise.all([
          getCountFromServer(query(collection(db, 'salesOrders'), where('status', '==', 'quoted'))),
          getCountFromServer(query(collection(db, 'donors'), where('status', '==', 'intact'))),
        ])
        let dailyCloseDue = false
        if (isAtLeast(role, 'manager')) {
          const y = yesterdayWindow()
          const [closeSnap, sales] = await Promise.all([
            getDoc(doc(db, 'dailyCloses', y.date)),
            getCountFromServer(
              query(
                collection(db, 'salesOrders'),
                where('confirmedAt', '>=', new Date(y.fromMs)),
                where('confirmedAt', '<', new Date(y.toMs)),
              ),
            ),
          ])
          dailyCloseDue = !closeSnap.exists() && sales.data().count > 0
        }
        if (!cancelled) {
          setBadges({ orders: quoted.data().count, teardown: intact.data().count, dailyCloseDue })
        }
      } catch {
        // Badges are a convenience; a failed count just leaves them blank.
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [role, refreshKey])

  return badges
}
