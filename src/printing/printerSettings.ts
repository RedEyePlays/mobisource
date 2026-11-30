// Device-local printer settings — which print-service to talk to and what
// dpi it should render labels at. This is deliberately NOT Firestore: the
// printer attached to a given bench machine is a property of that browser/
// machine, not of the business, so it lives in that browser's own
// localStorage. The eventual Settings page reads/writes this through
// getPrinterSettings()/setPrinterSettings(); printClient.ts also reads it
// as the default dpi/base-URL for every print job, with an optional
// override for callers (tests, mainly) that want to pin a specific value.

export type PrinterDpi = 203 | 300

export interface PrinterSettings {
  /** null means "use the VITE_PRINT_SERVICE_URL build-time fallback in printClient.ts". */
  serviceUrl: string | null
  dpi: PrinterDpi
}

const STORAGE_KEY = 'mobisource.printerSettings.v1'

const DEFAULT_SETTINGS: PrinterSettings = {
  serviceUrl: null,
  dpi: 203,
}

function isPrinterDpi(value: unknown): value is PrinterDpi {
  return value === 203 || value === 300
}

function isValidSettings(value: unknown): value is PrinterSettings {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const serviceUrlOk = v.serviceUrl === null || typeof v.serviceUrl === 'string'
  return serviceUrlOk && isPrinterDpi(v.dpi)
}

/** `localStorage` isn't available in every context this module can be
 * imported into (SSR, a test environment without a DOM) — this is the one
 * place that checks, so every other function here can assume it either
 * gets a working Storage or null. */
function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

/**
 * Reads the stored printer settings, falling back to defaults when
 * nothing has been stored yet, or when what's stored is missing/corrupted
 * — a browser storage read can fail or come back with garbage across
 * contexts (private windows, cleared site data, a bad previous write),
 * and that must never crash the app.
 */
export function getPrinterSettings(): PrinterSettings {
  const storage = getStorage()
  if (!storage) return { ...DEFAULT_SETTINGS }
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(raw)
    if (!isValidSettings(parsed)) return { ...DEFAULT_SETTINGS }
    return parsed
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * Writes the printer settings. Swallows a failing write (storage
 * disabled, quota exceeded, a private-browsing restriction) rather than
 * throwing — this is a per-device convenience, not state anything else
 * depends on being durable, so a flaky write should never crash the
 * caller (e.g. the Settings page saving a change).
 */
export function setPrinterSettings(settings: PrinterSettings): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Best-effort — see doc comment above.
  }
}
