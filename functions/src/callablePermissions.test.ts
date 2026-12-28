import { describe, expect, it } from 'vitest'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { intakeDonor } from './donors.js'
import { performTeardown } from './teardown.js'
import { receivePhoneBatch } from './phoneBatches.js'
import { createSku, updateSku, deactivateSku, activateSku, assignSkuNumbers } from './skus.js'
import { createBuyer, updateBuyer } from './buyers.js'
import { createSupplier, updateSupplier } from './suppliers.js'
import { receiveBulkShipment, applyReceiptShipping, addOpeningStock } from './receiving.js'
import { createOrder, confirmOrder, cancelOrder, addOrderCost } from './orders.js'
import { adjustStock } from './inventory.js'
import { getInvoicePdf } from './invoices.js'
import { processReturn, getCreditNotePdf } from './returns.js'
import { createTeardownProfile, updateTeardownProfile, deleteTeardownProfile } from './teardownProfiles.js'
import { closeDay } from './dailyClose.js'
import { recordExpense } from './expenses.js'
import { migrateCostSplit } from './migration.js'
import { setUserRole, disableUser, createUserWithRole, listUsersWithRoles } from './users.js'
import { updateBusinessConfig, addTaxRate, updateSalesConfig } from './config.js'

// A minimal fake — just enough shape for CallableFunction.run() (the
// official unit-test entry point firebase-functions v2 provides, see
// node_modules/firebase-functions/lib/v2/providers/https.d.ts) to reach
// each wrapper's own requireRole() call. requireRole throws before any
// Firestore/Auth access, so these never touch the emulator — a callable
// that let a below-minimum request get past requireRole and fail for a
// *different* reason afterward (a Firestore error, say) would still show
// up here as "did not reject with /Requires/", which is exactly the
// leak this test exists to catch.
function request(claims: Record<string, unknown> | null): CallableRequest<unknown> {
  return {
    auth: claims ? { uid: 'u1', token: claims } : undefined,
    data: {},
    rawRequest: {} as never,
  } as CallableRequest<unknown>
}

const UNAUTHENTICATED = request(null)
const STAFF = request({ role: 'staff' })
const MANAGER = request({ role: 'manager' })

interface Case {
  name: string
  fn: { run: (request: CallableRequest<unknown>) => unknown }
  minimum: 'staff' | 'manager' | 'owner'
}

const CASES: Case[] = [
  { name: 'intakeDonor', fn: intakeDonor, minimum: 'staff' },
  { name: 'performTeardown', fn: performTeardown, minimum: 'staff' },
  { name: 'receivePhoneBatch', fn: receivePhoneBatch, minimum: 'manager' },
  { name: 'createSku', fn: createSku, minimum: 'manager' },
  { name: 'updateSku', fn: updateSku, minimum: 'manager' },
  { name: 'deactivateSku', fn: deactivateSku, minimum: 'manager' },
  { name: 'activateSku', fn: activateSku, minimum: 'manager' },
  { name: 'assignSkuNumbers', fn: assignSkuNumbers, minimum: 'staff' },
  { name: 'createBuyer', fn: createBuyer, minimum: 'manager' },
  { name: 'updateBuyer', fn: updateBuyer, minimum: 'manager' },
  { name: 'createSupplier', fn: createSupplier, minimum: 'manager' },
  { name: 'updateSupplier', fn: updateSupplier, minimum: 'manager' },
  { name: 'receiveBulkShipment', fn: receiveBulkShipment, minimum: 'manager' },
  { name: 'addOpeningStock', fn: addOpeningStock, minimum: 'manager' },
  { name: 'applyReceiptShipping', fn: applyReceiptShipping, minimum: 'manager' },
  { name: 'createOrder', fn: createOrder, minimum: 'staff' },
  { name: 'confirmOrder', fn: confirmOrder, minimum: 'staff' },
  { name: 'cancelOrder', fn: cancelOrder, minimum: 'staff' },
  { name: 'addOrderCost', fn: addOrderCost, minimum: 'manager' },
  { name: 'adjustStock', fn: adjustStock, minimum: 'staff' },
  { name: 'getInvoicePdf', fn: getInvoicePdf, minimum: 'staff' },
  { name: 'processReturn', fn: processReturn, minimum: 'manager' },
  { name: 'getCreditNotePdf', fn: getCreditNotePdf, minimum: 'manager' },
  { name: 'createTeardownProfile', fn: createTeardownProfile, minimum: 'manager' },
  { name: 'updateTeardownProfile', fn: updateTeardownProfile, minimum: 'manager' },
  { name: 'deleteTeardownProfile', fn: deleteTeardownProfile, minimum: 'manager' },
  { name: 'closeDay', fn: closeDay, minimum: 'staff' },
  { name: 'recordExpense', fn: recordExpense, minimum: 'manager' },
  { name: 'migrateCostSplit', fn: migrateCostSplit, minimum: 'owner' },
  { name: 'setUserRole', fn: setUserRole, minimum: 'owner' },
  { name: 'disableUser', fn: disableUser, minimum: 'owner' },
  { name: 'createUserWithRole', fn: createUserWithRole, minimum: 'owner' },
  { name: 'listUsersWithRoles', fn: listUsersWithRoles, minimum: 'owner' },
  { name: 'updateBusinessConfig', fn: updateBusinessConfig, minimum: 'owner' },
  { name: 'addTaxRate', fn: addTaxRate, minimum: 'owner' },
  { name: 'updateSalesConfig', fn: updateSalesConfig, minimum: 'owner' },
]

describe('every callable rejects a caller below its minimum role', () => {
  for (const { name, fn, minimum } of CASES) {
    it(`${name} (requires ${minimum}): denies an unauthenticated caller`, async () => {
      await expect(fn.run(UNAUTHENTICATED)).rejects.toThrow(/Requires/)
    })

    if (minimum === 'manager' || minimum === 'owner') {
      it(`${name} (requires ${minimum}): denies a staff caller`, async () => {
        await expect(fn.run(STAFF)).rejects.toThrow(/Requires/)
      })
    }

    if (minimum === 'owner') {
      it(`${name} (requires owner): denies a manager caller`, async () => {
        await expect(fn.run(MANAGER)).rejects.toThrow(/Requires/)
      })
    }
  }
})
