import { describe, expect, it } from 'vitest'
import { validateSupplierFields } from './validateSupplier.js'
import type { SupplierFieldsInput } from './validateSupplier.js'

function baseSupplier(overrides: Partial<SupplierFieldsInput> = {}): SupplierFieldsInput {
  return {
    name: 'Ali Wholesale',
    country: 'Hong Kong',
    contact: { phone: '555-0100', email: 'ali@example.com' },
    notes: '',
    ...overrides,
  }
}

describe('validateSupplierFields', () => {
  it('accepts a valid supplier (requireAll)', () => {
    expect(() => validateSupplierFields(baseSupplier(), { requireAll: true })).not.toThrow()
  })

  it('throws on an empty name', () => {
    expect(() => validateSupplierFields(baseSupplier({ name: '  ' }), { requireAll: true })).toThrow(/name/)
  })

  it('throws on a missing name', () => {
    expect(() => validateSupplierFields({ country: 'CA' }, { requireAll: true })).toThrow(/name/)
  })

  it('throws on an empty country', () => {
    expect(() => validateSupplierFields(baseSupplier({ country: '' }), { requireAll: true })).toThrow(/country/)
  })

  it('throws on a non-object contact', () => {
    expect(() => validateSupplierFields(baseSupplier({ contact: 'phone me' }), { requireAll: true })).toThrow(
      /contact/,
    )
  })

  it('throws on a non-string contact.phone', () => {
    expect(() =>
      validateSupplierFields(baseSupplier({ contact: { phone: 5550100 } }), { requireAll: true }),
    ).toThrow(/contact.phone/)
  })

  it('throws on a non-string contact.email', () => {
    expect(() => validateSupplierFields(baseSupplier({ contact: { email: 123 } }), { requireAll: true })).toThrow(
      /contact.email/,
    )
  })

  it('throws on a non-string notes', () => {
    expect(() => validateSupplierFields(baseSupplier({ notes: 42 }), { requireAll: true })).toThrow(/notes/)
  })

  it('throws on a non-boolean active', () => {
    expect(() => validateSupplierFields({ active: 'yes' })).toThrow(/active/)
  })

  it('without requireAll, only validates fields that are present', () => {
    expect(() => validateSupplierFields({ notes: 'updated' })).not.toThrow()
    expect(() => validateSupplierFields({ name: '' })).toThrow(/name/)
  })
})
