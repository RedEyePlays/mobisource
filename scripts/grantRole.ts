// Grants a role custom claim ('owner' | 'manager' | 'staff') to a Firebase
// Auth user by email — docs/SCHEMA.md §22. This is the only thing that
// makes firestore.rules' roleOf() resolve for an account, and the only
// thing every callable's requireRole check reads — treat it like handing
// out an admin role, because for 'owner' that's exactly what it is.
//
// Replaces the old grantStaffClaim.ts (a single staff:true claim, no
// roles). An account that already has staff:true and no role claim keeps
// reading as 'staff' everywhere (functions/src/lib/roles.ts, firestore.rules)
// until an owner explicitly sets its role — this script, or Settings →
// Users once Settings exists. Nothing here touches that legacy claim.
//
// This script does NOT go through setUserRole (functions/src/users.ts) —
// there is no signed-in owner yet to call it as, which is exactly the
// bootstrap problem this script exists to solve. It skips the "can't
// change your own role" / "can't demote the last owner" checks entirely,
// since there's no existing owner to protect yet. Use it only to create
// the very first owner; every role change after that should go through
// Settings → Users (setUserRole/disableUser), which enforce those rules.
//
// Local/emulator use (default, safe):
//   npm run emulators                                          # in one terminal
//   npx tsx scripts/grantRole.ts someone@example.com owner      # in another
//
// One-time production use: this script refuses to run unless
// FIREBASE_AUTH_EMULATOR_HOST is set, so it can't be pointed at a real
// project by accident. To grant yourself owner on the real project the
// first time (before any owner exists to do it through Settings), run it
// with --production and real credentials:
//
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     npx tsx scripts/grantRole.ts you@example.com owner --production
//
// The service account needs Firebase Authentication Admin. Do this exactly
// once per deployment, to create the first owner — every role change after
// that should go through Settings → Users, not this script again.

import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

const ROLES = ['owner', 'manager', 'staff']

const email = process.argv[2]
const role = process.argv[3]
const isProduction = process.argv.includes('--production')

if (!email || !role) {
  console.error('Usage: npx tsx scripts/grantRole.ts <email> <owner|manager|staff> [--production]')
  process.exit(1)
}

if (!ROLES.includes(role)) {
  console.error(`role must be one of ${ROLES.join(', ')}, got: ${role}`)
  process.exit(1)
}

if (!isProduction && !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error(
    'FIREBASE_AUTH_EMULATOR_HOST is not set — refusing to run. This sets a real ' +
      'custom claim via the admin SDK, bypassing security rules. Run `npm run emulators` ' +
      'first, or pass --production with real service account credentials if you mean it.',
  )
  process.exit(1)
}

if (isProduction && process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error(
    'FIREBASE_AUTH_EMULATOR_HOST is set but --production was passed — refusing to run, ' +
      'since it is unclear which project this is meant to target. Unset it to target the ' +
      'real project.',
  )
  process.exit(1)
}

const app = initializeApp()
const auth = getAuth(app)

const user = await auth.getUserByEmail(email)
await auth.setCustomUserClaims(user.uid, { ...user.customClaims, role })
// Revoke so an already-signed-in session can't keep using a stale token
// that predates this claim — the same mechanism setUserRole uses.
await auth.revokeRefreshTokens(user.uid)

console.log(`Granted role '${role}' to ${email} (${user.uid}).`)
