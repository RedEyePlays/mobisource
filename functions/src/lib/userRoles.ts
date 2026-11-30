import type { Auth, UserRecord } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { roleFromClaims } from './roles.js'
import type { Role } from './roles.js'

const ROLES: readonly Role[] = ['owner', 'manager', 'staff']

function isRole(value: unknown): value is Role {
  return (ROLES as readonly string[]).includes(value as string)
}

/**
 * Every Auth user, paginated — this project's account list is small
 * (a phone-parts shop's staff, not a consumer app), so a full scan per
 * call is the simplest correct way to answer "how many owners exist,"
 * with no separate counter doc (functions/src/lib/types.ts's "one source
 * of truth" reasoning: Auth's own custom claims already are that source;
 * mirroring a count into Firestore would just be a second place it could
 * drift from).
 */
async function listAllUsers(auth: Auth): Promise<UserRecord[]> {
  const users: UserRecord[] = []
  let pageToken: string | undefined
  do {
    const page = await auth.listUsers(1000, pageToken)
    users.push(...page.users)
    pageToken = page.pageToken
  } while (pageToken)
  return users
}

async function countOwners(auth: Auth, excludingUid?: string): Promise<number> {
  const users = await listAllUsers(auth)
  return users.filter((u) => u.uid !== excludingUid && roleFromClaims(u.customClaims) === 'owner').length
}

/** Bumps userRoleVersions/{uid} so that user's own open session (AuthContext.tsx, watching its own doc) notices and refreshes its ID token. */
async function bumpRoleVersion(db: Firestore, uid: string): Promise<void> {
  await db.collection('userRoleVersions').doc(uid).set({ bumpedAt: FieldValue.serverTimestamp() })
}

export interface SetUserRoleInput {
  actingUid: string
  targetUid: string
  role: unknown
}

export interface SetUserRoleResult {
  uid: string
  role: Role
}

/**
 * Changes a user's role — docs/SCHEMA.md §22's "no lockout, no escalation"
 * rules, enforced here (not just in the UI):
 * - nobody can change their own role (including an owner — an owner
 *   demotes/promotes someone else, never themself);
 * - the last owner can't be demoted away from 'owner'.
 *
 * Revokes the target's refresh tokens and bumps their userRoleVersions
 * doc so the change takes effect without them signing out themselves —
 * their own open session's AuthContext.tsx watches that doc and forces a
 * fresh ID token fetch (which picks up the new claim) the moment it
 * changes; if they're signed out when this runs, they simply get the new
 * role the next time they sign in.
 */
export async function setUserRole(
  auth: Auth,
  db: Firestore,
  { actingUid, targetUid, role }: SetUserRoleInput,
): Promise<SetUserRoleResult> {
  if (!isRole(role)) {
    throw new Error(`role must be one of ${ROLES.join(', ')}.`)
  }
  if (!targetUid) {
    throw new Error('targetUid is required.')
  }
  if (targetUid === actingUid) {
    throw new Error('Nobody can change their own role.')
  }

  const target = await auth.getUser(targetUid)
  const currentRole = roleFromClaims(target.customClaims)
  if (currentRole === 'owner' && role !== 'owner') {
    const remainingOwners = await countOwners(auth, targetUid)
    if (remainingOwners === 0) {
      throw new Error('The last owner can’t be demoted.')
    }
  }

  await auth.setCustomUserClaims(targetUid, { ...target.customClaims, role })
  await auth.revokeRefreshTokens(targetUid)
  await bumpRoleVersion(db, targetUid)

  return { uid: targetUid, role }
}

export interface DisableUserInput {
  actingUid: string
  targetUid: string
  disabled: unknown
}

export interface DisableUserResult {
  uid: string
  disabled: boolean
}

/**
 * Enables or disables a user. Disabling signs them out everywhere
 * (revokes refresh tokens; a disabled Auth user also can't mint a new
 * one). The last owner can't be disabled, same reasoning as can't-be-
 * demoted — disabling is a stronger action than a role change, so it
 * gets the same guard, even though the brief's exact wording ("can't be
 * demoted, disabled or removed") already calls this out separately.
 */
export async function disableUser(
  auth: Auth,
  db: Firestore,
  // actingUid is accepted (and required by callers, same as setUserRole)
  // for symmetry and in case a future rule needs it, but nothing here
  // currently restricts disabling your own account — see the doc comment
  // above.
  { targetUid, disabled }: DisableUserInput,
): Promise<DisableUserResult> {
  if (typeof disabled !== 'boolean') {
    throw new Error('disabled must be a boolean.')
  }
  if (!targetUid) {
    throw new Error('targetUid is required.')
  }

  const target = await auth.getUser(targetUid)
  if (disabled && roleFromClaims(target.customClaims) === 'owner') {
    const remainingOwners = await countOwners(auth, targetUid)
    if (remainingOwners === 0) {
      throw new Error('The last owner can’t be disabled.')
    }
  }

  await auth.updateUser(targetUid, { disabled })
  if (disabled) {
    await auth.revokeRefreshTokens(targetUid)
  }
  await bumpRoleVersion(db, targetUid)

  return { uid: targetUid, disabled }
}

export interface CreateUserWithRoleInput {
  email: unknown
  role: unknown
}

export interface CreateUserWithRoleResult {
  uid: string
  email: string
  role: Role
}

/**
 * Creates a new Auth account with no password set and a role claim —
 * docs/SCHEMA.md §22's "Add a user by email and role." The caller (the
 * Settings UI) sends the new user a set-your-password email right after,
 * via the client Auth SDK's sendPasswordResetEmail — a plain, unauthenticated
 * request to Firebase Auth for that email address, using Firebase's own
 * hosted email template, no custom email infrastructure needed, and not
 * something this (admin, server-side) callable can do itself.
 */
export async function createUserWithRole(
  auth: Auth,
  { email, role }: CreateUserWithRoleInput,
): Promise<CreateUserWithRoleResult> {
  if (typeof email !== 'string' || !email.trim()) {
    throw new Error('email is required.')
  }
  if (!isRole(role)) {
    throw new Error(`role must be one of ${ROLES.join(', ')}.`)
  }

  const user = await auth.createUser({ email: email.trim() })
  await auth.setCustomUserClaims(user.uid, { role })

  return { uid: user.uid, email: user.email as string, role }
}

export interface UserWithRole {
  uid: string
  email: string | null
  role: Role | null
  disabled: boolean
  lastSignInTime: string | null
}

/** Settings → Users' own list — docs/SCHEMA.md §22: "List users with role and last sign-in." */
export async function listUsersWithRoles(auth: Auth): Promise<UserWithRole[]> {
  const users = await listAllUsers(auth)
  return users
    .map((u) => ({
      uid: u.uid,
      email: u.email ?? null,
      role: roleFromClaims(u.customClaims),
      disabled: u.disabled,
      lastSignInTime: u.metadata.lastSignInTime ?? null,
    }))
    .sort((a, b) => (a.email ?? '').localeCompare(b.email ?? ''))
}
