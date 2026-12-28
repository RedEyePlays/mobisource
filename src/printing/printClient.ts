// Client for the local print service (print-service/, at the repo root) —
// a small HTTP server that runs on the same machine as the USB-attached
// Zebra ZD421, since the browser itself has no way to reach a USB printer.
// See print-service/README.md for the HTTP contract this mirrors.
//
// Printing is always a best-effort side action *after* the real write
// (performTeardown / receiveBulkShipment) has already succeeded — a caller
// should catch failures from these functions and show a dismissible
// warning, never treat a print failure as a reason to undo or block the
// business transaction that already committed.

import { getPrinterSettings } from './printerSettings'
import type { PrinterDpi } from './printerSettings'
import type { SkuKind } from '../types'

export type { PrinterDpi }

/**
 * The price-line default for a SKU label: on for an accessory, off for a
 * part. One place this decision is made — src/products/ (ProductsPage,
 * PrintLabelDialog) and SkuForm.tsx all use it, so the default can't drift between the two
 * print entry points.
 */
export function defaultShowPrice(kind: SkuKind | undefined): boolean {
  return (kind ?? 'part') === 'accessory'
}

const BUILD_TIME_PRINT_SERVICE_URL = import.meta.env.VITE_PRINT_SERVICE_URL ?? 'http://localhost:9100'

export interface HarvestedLabelFields {
  itemId: string
  skuCode: string
  grade: string
  model: string
}

/**
 * The one SKU-level label — for every SKU, part or accessory, bulk or
 * serialized tracking mode (docs/SCHEMA.md §2). Mirrors print-service's
 * `SkuLabelFields` (print-service/src/zpl.ts): `name` is the SKU's full
 * display name, built via `skuLabel()` (src/lib/labels.ts) rather than
 * reformatted here or in the print service. `priceCents`/`showPrice`/
 * `printDateLabel` control the optional retail-price line — see
 * src/products/PrintLabelDialog.tsx and src/skus/SkuForm.tsx for the
 * on/off default per SKU kind.
 */
export interface SkuLabelFields {
  skuCode: string
  skuNumber: number
  name: string
  /** Cents. Required when showPrice is true. */
  priceCents?: number
  showPrice?: boolean
  printDateLabel?: string
}

interface PrintResponse {
  ok: boolean
  error?: string
}

function resolveServiceUrl(): string {
  return getPrinterSettings().serviceUrl ?? BUILD_TIME_PRINT_SERVICE_URL
}

function resolveDpi(override?: PrinterDpi): PrinterDpi {
  return override ?? getPrinterSettings().dpi
}

async function postPrintJob(
  template: 'harvested' | 'sku',
  fields: HarvestedLabelFields | SkuLabelFields,
  copies: number,
  dpi: PrinterDpi,
): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${resolveServiceUrl()}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template, copies, dpi, fields }),
    })
  } catch {
    throw new Error('Could not reach the print service. Is it running on this machine?')
  }

  const body = (await response.json().catch(() => null)) as PrintResponse | null
  if (!response.ok || !body?.ok) {
    throw new Error(body?.error ?? `Print service returned ${response.status}.`)
  }
}

/**
 * One harvested-part label — the QR encodes this specific stockItem's
 * itemId. `dpi` defaults to the device's stored printer setting
 * (`printerSettings.ts`); pass it explicitly to override (mainly for
 * tests).
 */
export function printHarvestedLabel(fields: HarvestedLabelFields, dpi?: PrinterDpi): Promise<void> {
  return postPrintJob('harvested', fields, 1, resolveDpi(dpi))
}

/**
 * `copies` identical SKU-level labels — the QR encodes skuCode, the same
 * on every unit. `dpi` defaults to the device's stored printer setting
 * (`printerSettings.ts`); pass it explicitly to override (mainly for
 * tests).
 */
export function printBulkLabels(fields: SkuLabelFields, copies: number, dpi?: PrinterDpi): Promise<void> {
  return postPrintJob('sku', fields, copies, resolveDpi(dpi))
}
