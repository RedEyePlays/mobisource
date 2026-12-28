import { isAtLeast } from './roles'
import type { Role } from './roles'

/**
 * docs/SCHEMA.md §22 — the minimum role for each nav section that isn't
 * open to every signed-in role. App.tsx filters the nav with this and
 * bounces a demoted user out of a section they can no longer open.
 */
export const SECTION_MIN_ROLE: Partial<Record<string, Role>> = {
  teardownProfiles: 'manager', // catalog/config content adjacent to "SKUs: create and edit"
  phoneBatches: 'manager',
  receiving: 'manager',
  expenses: 'manager',
  reports: 'manager',
}

/** docs/SCHEMA.md §23 — the Profit reports read every cost collection; manager and owner only. */
export const PROFIT_REPORTS_MIN_ROLE: Role = 'manager'

export function canViewProfitReports(role: Role | null): boolean {
  return isAtLeast(role, PROFIT_REPORTS_MIN_ROLE) && isAtLeast(role, SECTION_MIN_ROLE.reports ?? 'staff')
}

/**
 * Section keys that used to be their own pages and now live on Products
 * (the catalog and its stock on one page). Old links — Home's attention
 * rows, any caller still passing the old key — land on Products instead
 * of on a blank screen.
 */
export const SECTION_ALIASES: Readonly<Record<string, string>> = {
  skus: 'products',
  inventory: 'products',
}

export function resolveSection(key: string): string {
  return SECTION_ALIASES[key] ?? key
}
