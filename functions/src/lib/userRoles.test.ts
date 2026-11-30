import { describe, expect, it, vi } from 'vitest'
import {
  createUserWithRole,
  disableUser,
  listUsersWithRoles,
  setUserRole,
} from './userRoles.js'

interface FakeUser {
  uid: string
  email?: string
  customClaims?: Record<string, unknown>
  disabled: boolean
  lastSignInTime?: string
}

function fakeAuth(users: FakeUser[]) {
  const byUid = new Map(users.map((u) => [u.uid, u]))
  let nextUid = users.length + 1

  return {
    byUid,
    listUsers: vi.fn(async () => ({
      users: [...byUid.values()].map((u) => ({
        uid: u.uid,
        email: u.email,
        customClaims: u.customClaims,
        disabled: u.disabled,
        metadata: { lastSignInTime: u.lastSignInTime ?? null },
      })),
      pageToken: undefined,
    })),
    getUser: vi.fn(async (uid: string) => {
      const u = byUid.get(uid)
      if (!u) throw new Error(`no such user: ${uid}`)
      return { uid: u.uid, email: u.email, customClaims: u.customClaims, disabled: u.disabled }
    }),
    setCustomUserClaims: vi.fn(async (uid: string, claims: Record<string, unknown>) => {
      const u = byUid.get(uid)
      if (u) u.customClaims = claims
    }),
    revokeRefreshTokens: vi.fn(async () => {}),
    updateUser: vi.fn(async (uid: string, fields: { disabled?: boolean }) => {
      const u = byUid.get(uid)
      if (u && fields.disabled != null) u.disabled = fields.disabled
    }),
    createUser: vi.fn(async ({ email }: { email: string }) => {
      const uid = `u${nextUid++}`
      const u: FakeUser = { uid, email, disabled: false }
      byUid.set(uid, u)
      return { uid, email }
    }),
  }
}

function fakeDb() {
  const docs = new Map<string, unknown>()
  return {
    docs,
    collection: vi.fn((name: string) => ({
      doc: vi.fn((id: string) => ({
        set: vi.fn(async (data: unknown) => {
          docs.set(`${name}/${id}`, data)
        }),
      })),
    })),
  }
}

describe('setUserRole', () => {
  it('changes the target role, revokes tokens, and bumps userRoleVersions', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', customClaims: { role: 'owner' }, disabled: false },
      { uid: 'staff1', customClaims: { role: 'staff' }, disabled: false },
    ])
    const db = fakeDb()

    const result = await setUserRole(auth as never, db as never, {
      actingUid: 'owner1',
      targetUid: 'staff1',
      role: 'manager',
    })

    expect(result).toEqual({ uid: 'staff1', role: 'manager' })
    expect(auth.byUid.get('staff1')!.customClaims).toEqual({ role: 'manager' })
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('staff1')
    expect(db.docs.get('userRoleVersions/staff1')).toBeTruthy()
  })

  it('rejects changing your own role', async () => {
    const auth = fakeAuth([{ uid: 'owner1', customClaims: { role: 'owner' }, disabled: false }])
    const db = fakeDb()

    await expect(
      setUserRole(auth as never, db as never, { actingUid: 'owner1', targetUid: 'owner1', role: 'manager' }),
    ).rejects.toThrow(/Nobody can change their own role/)
  })

  it('rejects demoting the last owner', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', customClaims: { role: 'owner' }, disabled: false },
      { uid: 'owner2', customClaims: { role: 'owner' }, disabled: false },
    ])
    const db = fakeDb()

    // Two owners -> demoting one is fine.
    await setUserRole(auth as never, db as never, { actingUid: 'owner1', targetUid: 'owner2', role: 'manager' })
    expect(auth.byUid.get('owner2')!.customClaims).toEqual({ role: 'manager' })

    // Now only one owner left -> demoting them is rejected.
    const auth2 = fakeAuth([{ uid: 'owner1', customClaims: { role: 'owner' }, disabled: false }])
    await expect(
      setUserRole(auth2 as never, db as never, { actingUid: 'manager1', targetUid: 'owner1', role: 'manager' }),
    ).rejects.toThrow(/last owner/)
  })

  it('allows promoting the last owner to owner again (no-op role, not a demotion)', async () => {
    const auth = fakeAuth([{ uid: 'owner1', customClaims: { role: 'owner' }, disabled: false }])
    const db = fakeDb()
    const result = await setUserRole(auth as never, db as never, {
      actingUid: 'someone-else',
      targetUid: 'owner1',
      role: 'owner',
    })
    expect(result.role).toBe('owner')
  })

  it('never promotes a legacy staff:true account automatically — a role must be supplied explicitly', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', customClaims: { role: 'owner' }, disabled: false },
      { uid: 'legacy1', customClaims: { staff: true }, disabled: false },
    ])
    const db = fakeDb()
    const result = await setUserRole(auth as never, db as never, {
      actingUid: 'owner1',
      targetUid: 'legacy1',
      role: 'manager',
    })
    expect(result.role).toBe('manager')
    expect(auth.byUid.get('legacy1')!.customClaims).toEqual({ staff: true, role: 'manager' })
  })

  it('rejects an invalid role', async () => {
    const auth = fakeAuth([{ uid: 'owner1', customClaims: { role: 'owner' }, disabled: false }])
    const db = fakeDb()
    await expect(
      setUserRole(auth as never, db as never, { actingUid: 'owner1', targetUid: 'staff1', role: 'admin' }),
    ).rejects.toThrow(/role must be one of/)
  })
})

describe('disableUser', () => {
  it('disables a user, revokes tokens, and bumps userRoleVersions', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', customClaims: { role: 'owner' }, disabled: false },
      { uid: 'staff1', customClaims: { role: 'staff' }, disabled: false },
    ])
    const db = fakeDb()

    const result = await disableUser(auth as never, db as never, {
      actingUid: 'owner1',
      targetUid: 'staff1',
      disabled: true,
    })

    expect(result).toEqual({ uid: 'staff1', disabled: true })
    expect(auth.byUid.get('staff1')!.disabled).toBe(true)
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('staff1')
    expect(db.docs.get('userRoleVersions/staff1')).toBeTruthy()
  })

  it('rejects disabling the last owner', async () => {
    const auth = fakeAuth([{ uid: 'owner1', customClaims: { role: 'owner' }, disabled: false }])
    const db = fakeDb()
    await expect(
      disableUser(auth as never, db as never, { actingUid: 'owner1', targetUid: 'owner1', disabled: true }),
    ).rejects.toThrow(/last owner/)
  })

  it('allows disabling one of several owners', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', customClaims: { role: 'owner' }, disabled: false },
      { uid: 'owner2', customClaims: { role: 'owner' }, disabled: false },
    ])
    const db = fakeDb()
    const result = await disableUser(auth as never, db as never, {
      actingUid: 'owner1',
      targetUid: 'owner2',
      disabled: true,
    })
    expect(result.disabled).toBe(true)
  })

  it('allows re-enabling a disabled user, no revocation needed', async () => {
    const auth = fakeAuth([{ uid: 'staff1', customClaims: { role: 'staff' }, disabled: true }])
    const db = fakeDb()
    const result = await disableUser(auth as never, db as never, {
      actingUid: 'owner1',
      targetUid: 'staff1',
      disabled: false,
    })
    expect(result.disabled).toBe(false)
    expect(auth.revokeRefreshTokens).not.toHaveBeenCalled()
  })
})

describe('createUserWithRole', () => {
  it('creates an account with no password and a role claim', async () => {
    const auth = fakeAuth([])
    const result = await createUserWithRole(auth as never, { email: 'new@example.com', role: 'manager' })
    expect(result.email).toBe('new@example.com')
    expect(result.role).toBe('manager')
    expect(auth.byUid.get(result.uid)!.customClaims).toEqual({ role: 'manager' })
  })

  it('rejects a missing email or invalid role', async () => {
    const auth = fakeAuth([])
    await expect(createUserWithRole(auth as never, { email: '', role: 'manager' })).rejects.toThrow(/email/)
    await expect(createUserWithRole(auth as never, { email: 'a@b.com', role: 'admin' })).rejects.toThrow(
      /role must be one of/,
    )
  })
})

describe('listUsersWithRoles', () => {
  it('lists every user with their resolved role, disabled state, and last sign-in', async () => {
    const auth = fakeAuth([
      { uid: 'owner1', email: 'owner@x.com', customClaims: { role: 'owner' }, disabled: false, lastSignInTime: '2026-01-01' },
      { uid: 'legacy1', email: 'legacy@x.com', customClaims: { staff: true }, disabled: false },
      { uid: 'nobody1', email: 'nobody@x.com', disabled: true },
    ])
    const result = await listUsersWithRoles(auth as never)
    expect(result).toEqual([
      { uid: 'legacy1', email: 'legacy@x.com', role: 'staff', disabled: false, lastSignInTime: null },
      { uid: 'nobody1', email: 'nobody@x.com', role: null, disabled: true, lastSignInTime: null },
      { uid: 'owner1', email: 'owner@x.com', role: 'owner', disabled: false, lastSignInTime: '2026-01-01' },
    ])
  })
})
