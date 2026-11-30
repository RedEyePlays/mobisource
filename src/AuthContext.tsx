import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { User } from 'firebase/auth'
import { onAuthStateChanged, getIdTokenResult, signOut } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db } from './firebase'

// Mirrors functions/src/lib/roles.ts's roleFromClaims/hasRole — duplicated
// rather than imported, same reasoning as src/pos/orderPayments.ts (the
// frontend bundle and the functions codebase are deployed independently).
export const ROLES = ['staff', 'manager', 'owner'] as const
export type Role = (typeof ROLES)[number]

const ROLE_RANK: Record<Role, number> = { staff: 0, manager: 1, owner: 2 }

function isRole(value: unknown): value is Role {
  return value === 'staff' || value === 'manager' || value === 'owner'
}

function roleFromClaims(claims: Record<string, unknown> | undefined): Role | null {
  if (!claims) return null
  if (isRole(claims.role)) return claims.role
  if (claims.staff === true) return 'staff'
  return null
}

/** Does `role` meet at least `minimum`? Use this for every role-gated UI check — never compare roles with `===`. */
export function isAtLeast(role: Role | null, minimum: Role): boolean {
  return role != null && ROLE_RANK[role] >= ROLE_RANK[minimum]
}

interface AuthState {
  loading: boolean
  user: User | null
  role: Role | null
}

const AuthContext = createContext<AuthState>({ loading: true, user: null, role: null })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ loading: true, user: null, role: null })

  useEffect(() => {
    let unsubscribeRoleVersion: (() => void) | null = null

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      unsubscribeRoleVersion?.()
      unsubscribeRoleVersion = null

      if (!user) {
        setState({ loading: false, user: null, role: null })
        return
      }
      const tokenResult = await getIdTokenResult(user, true)
      setState({ loading: false, user, role: roleFromClaims(tokenResult.claims) })

      // docs/SCHEMA.md §22 — a role change (or a disable) takes effect
      // without this user signing out themselves: setUserRole/disableUser
      // bump this doc server-side, and we react by forcing a fresh ID
      // token, which picks up the new claim. A disabled account can't
      // refresh its token at all — treat that failure as "signed out from
      // under me" rather than leaving a half-broken session around.
      unsubscribeRoleVersion = onSnapshot(doc(db, 'userRoleVersions', user.uid), async () => {
        try {
          const freshToken = await getIdTokenResult(user, true)
          setState({ loading: false, user, role: roleFromClaims(freshToken.claims) })
        } catch {
          await signOut(auth)
        }
      })
    })

    return () => {
      unsubscribeRoleVersion?.()
      unsubscribeAuth()
    }
  }, [])

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}
