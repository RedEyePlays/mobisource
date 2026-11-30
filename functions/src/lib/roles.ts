import type { CallableRequest } from 'firebase-functions/v2/https'
import { HttpsError } from 'firebase-functions/v2/https'

// ---------------------------------------------------------------------------
// Roles — docs/SCHEMA.md §22. Three roles, strictly ordered: staff <
// manager < owner. A minimum-role check passes for that role or anything
// above it — "requires manager" also lets an owner through.
//
// Legacy accounts: before this existed, every account carried a single
// `staff: true` custom claim and nothing else. An account with no `role`
// claim reads as 'staff' here — never higher — so a pre-existing account
// is never silently promoted. It stays staff until an owner explicitly
// sets its role (functions/src/users.ts).
//
// This is the ONLY place a callable should read `token.staff`/`token.role`
// directly — every callable in this codebase calls `requireRole` instead.
// The matching logic lives a second time in firestore.rules (rules can't
// import this file), kept in lockstep by hand; a grep for `token.staff`
// across functions/src should only ever find it here.
// ---------------------------------------------------------------------------

export const ROLES = ['staff', 'manager', 'owner'] as const
export type Role = (typeof ROLES)[number]

const ROLE_RANK: Record<Role, number> = { staff: 0, manager: 1, owner: 2 }

function isRole(value: unknown): value is Role {
  return value === 'staff' || value === 'manager' || value === 'owner'
}

/** Resolves a role from a decoded ID token's custom claims. null means no access at all — never signed in, or signed in with neither a `role` nor a legacy `staff: true` claim. */
export function roleFromClaims(claims: Record<string, unknown> | undefined | null): Role | null {
  if (!claims) return null
  if (isRole(claims.role)) return claims.role
  if (claims.staff === true) return 'staff'
  return null
}

export function hasRole(role: Role | null, minimum: Role): boolean {
  return role != null && ROLE_RANK[role] >= ROLE_RANK[minimum]
}

/** The caller's resolved role, or null. Doesn't throw — use `requireRole` to enforce a floor. */
export function callerRole(request: CallableRequest<unknown>): Role | null {
  return roleFromClaims(request.auth?.token as Record<string, unknown> | undefined)
}

/**
 * Throws `permission-denied` unless the caller's role is `minimum` or
 * higher. Returns the resolved role so a callable that needs to branch on
 * exactly which role it got (e.g. createOrder's staff discount limit) can
 * do so without a second claims read.
 */
export function requireRole(request: CallableRequest<unknown>, minimum: Role): Role {
  const role = callerRole(request)
  if (!hasRole(role, minimum)) {
    throw new HttpsError('permission-denied', `Requires ${minimum} or higher.`)
  }
  return role as Role
}
