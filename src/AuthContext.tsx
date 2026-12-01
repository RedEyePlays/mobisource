import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { User } from 'firebase/auth'
import { onAuthStateChanged, getIdTokenResult, signOut } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db } from './firebase'

import { isAtLeast, roleFromClaims, ROLES } from './roles'
import type { Role } from './roles'

export { isAtLeast, ROLES }
export type { Role }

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
