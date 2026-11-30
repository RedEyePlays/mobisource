import { describe, expect, it } from 'vitest'
import { hasRole, requireRole, roleFromClaims } from './roles.js'
import type { CallableRequest } from 'firebase-functions/v2/https'

function requestWithClaims(claims: Record<string, unknown> | null): CallableRequest<unknown> {
  return {
    auth: claims ? { token: claims, uid: 'u1' } : undefined,
  } as unknown as CallableRequest<unknown>
}

describe('roleFromClaims', () => {
  it('reads an explicit role claim', () => {
    expect(roleFromClaims({ role: 'owner' })).toBe('owner')
    expect(roleFromClaims({ role: 'manager' })).toBe('manager')
    expect(roleFromClaims({ role: 'staff' })).toBe('staff')
  })

  it('falls back to staff for a legacy staff:true claim with no role', () => {
    expect(roleFromClaims({ staff: true })).toBe('staff')
  })

  it('never promotes a legacy account past staff', () => {
    expect(roleFromClaims({ staff: true, role: undefined })).toBe('staff')
  })

  it('returns null for no claims, no auth, or an unrecognized role value', () => {
    expect(roleFromClaims(null)).toBeNull()
    expect(roleFromClaims(undefined)).toBeNull()
    expect(roleFromClaims({})).toBeNull()
    expect(roleFromClaims({ role: 'admin' })).toBeNull()
    expect(roleFromClaims({ staff: false })).toBeNull()
  })
})

describe('hasRole', () => {
  it('passes for the exact minimum and anything above it', () => {
    expect(hasRole('staff', 'staff')).toBe(true)
    expect(hasRole('manager', 'staff')).toBe(true)
    expect(hasRole('owner', 'staff')).toBe(true)
    expect(hasRole('manager', 'manager')).toBe(true)
    expect(hasRole('owner', 'manager')).toBe(true)
    expect(hasRole('owner', 'owner')).toBe(true)
  })

  it('fails for anything below the minimum', () => {
    expect(hasRole('staff', 'manager')).toBe(false)
    expect(hasRole('staff', 'owner')).toBe(false)
    expect(hasRole('manager', 'owner')).toBe(false)
  })

  it('fails for null (not signed in / no role)', () => {
    expect(hasRole(null, 'staff')).toBe(false)
  })
})

describe('requireRole', () => {
  it('returns the resolved role when it meets the minimum', () => {
    expect(requireRole(requestWithClaims({ role: 'manager' }), 'staff')).toBe('manager')
    expect(requireRole(requestWithClaims({ role: 'owner' }), 'owner')).toBe('owner')
    expect(requireRole(requestWithClaims({ staff: true }), 'staff')).toBe('staff')
  })

  it('throws permission-denied when below the minimum', () => {
    expect(() => requireRole(requestWithClaims({ role: 'staff' }), 'manager')).toThrow(/permission-denied|Requires/)
    expect(() => requireRole(requestWithClaims({ role: 'manager' }), 'owner')).toThrow(/Requires/)
  })

  it('throws permission-denied when not signed in at all', () => {
    expect(() => requireRole(requestWithClaims(null), 'staff')).toThrow(/Requires/)
  })

  it('throws for an unrecognized role claim, never granting access by accident', () => {
    expect(() => requireRole(requestWithClaims({ role: 'superadmin' }), 'staff')).toThrow(/Requires/)
  })
})
