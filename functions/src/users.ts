import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createUserWithRole as createUserWithRoleCore,
  disableUser as disableUserCore,
  listUsersWithRoles as listUsersWithRolesCore,
  setUserRole as setUserRoleCore,
} from './lib/userRoles.js'
import type {
  CreateUserWithRoleInput,
  DisableUserInput,
  SetUserRoleInput,
} from './lib/userRoles.js'
import { requireRole } from './lib/roles.js'

// docs/SCHEMA.md §22: "Settings: business, tax, users" is owner-only.
// Every callable in this file requires 'owner' — there is no manager-level
// access to any part of user/role administration.

export const setUserRole = onCall<Omit<SetUserRoleInput, 'actingUid'>>(async (request) => {
  requireRole(request, 'owner')
  try {
    const { targetUid, role } = request.data ?? {}
    return await setUserRoleCore(getAuth(), getFirestore(), { actingUid: request.auth!.uid, targetUid, role })
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const disableUser = onCall<Omit<DisableUserInput, 'actingUid'>>(async (request) => {
  requireRole(request, 'owner')
  try {
    const { targetUid, disabled } = request.data ?? {}
    return await disableUserCore(getAuth(), getFirestore(), { actingUid: request.auth!.uid, targetUid, disabled })
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const createUserWithRole = onCall<CreateUserWithRoleInput>(async (request) => {
  requireRole(request, 'owner')
  try {
    const { email, role } = request.data ?? {}
    return await createUserWithRoleCore(getAuth(), { email, role })
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const listUsersWithRoles = onCall(async (request) => {
  requireRole(request, 'owner')
  try {
    return { users: await listUsersWithRolesCore(getAuth()) }
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
