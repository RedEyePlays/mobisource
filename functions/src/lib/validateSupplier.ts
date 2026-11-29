export interface SupplierContactInput {
  phone?: unknown
  email?: unknown
}

export interface SupplierFieldsInput {
  name?: unknown
  country?: unknown
  contact?: unknown
  notes?: unknown
  active?: unknown
}

/**
 * Validates supplier fields per docs/SCHEMA.md §19. With `requireAll`,
 * checks name/country are present and valid (for create). Without it,
 * checks only whichever fields are present (for a partial update) — a
 * caller must still ensure at least one field was actually submitted.
 * Name uniqueness is not checked here — that needs a transactional
 * Firestore read and lives in suppliers.ts instead.
 */
export function validateSupplierFields(fields: SupplierFieldsInput, { requireAll = false } = {}): void {
  if (requireAll || 'name' in fields) {
    if (typeof fields.name !== 'string' || !fields.name.trim()) {
      throw new Error('name must be a non-empty string.')
    }
  }
  if (requireAll || 'country' in fields) {
    if (typeof fields.country !== 'string' || !fields.country.trim()) {
      throw new Error('country must be a non-empty string.')
    }
  }
  if ('contact' in fields && fields.contact !== undefined) {
    if (typeof fields.contact !== 'object' || fields.contact === null || Array.isArray(fields.contact)) {
      throw new Error('contact must be an object.')
    }
    const contact = fields.contact as SupplierContactInput
    if (contact.phone !== undefined && typeof contact.phone !== 'string') {
      throw new Error('contact.phone must be a string.')
    }
    if (contact.email !== undefined && typeof contact.email !== 'string') {
      throw new Error('contact.email must be a string.')
    }
  }
  if ('notes' in fields && fields.notes !== undefined) {
    if (typeof fields.notes !== 'string') {
      throw new Error('notes must be a string.')
    }
  }
  if ('active' in fields && fields.active !== undefined) {
    if (typeof fields.active !== 'boolean') {
      throw new Error('active must be a boolean.')
    }
  }
}
