// Pure role helpers — no Firebase import, so anything that only needs to
// reason about roles (src/sectionRoles.ts, its tests) can load without
// initializing the SDK. AuthContext re-exports these.
// Mirrors functions/src/lib/roles.ts's roleFromClaims/hasRole — duplicated
// rather than imported, same reasoning as src/pos/orderPayments.ts (the
// frontend bundle and the functions codebase are deployed independently).
export const ROLES = ['staff', 'manager', 'owner'] as const
export type Role = (typeof ROLES)[number]

const ROLE_RANK: Record<Role, number> = { staff: 0, manager: 1, owner: 2 }

function isRole(value: unknown): value is Role {
  return value === 'staff' || value === 'manager' || value === 'owner'
}

export function roleFromClaims(claims: Record<string, unknown> | undefined): Role | null {
  if (!claims) return null
  if (isRole(claims.role)) return claims.role
  if (claims.staff === true) return 'staff'
  return null
}

/** Does `role` meet at least `minimum`? Use this for every role-gated UI check — never compare roles with `===`. */
export function isAtLeast(role: Role | null, minimum: Role): boolean {
  return role != null && ROLE_RANK[role] >= ROLE_RANK[minimum]
}
