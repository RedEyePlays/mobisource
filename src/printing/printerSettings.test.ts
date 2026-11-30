import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPrinterSettings, setPrinterSettings } from './printerSettings'

// See printClient.test.ts's comment — this test environment is plain
// Node, so `localStorage` has to be stubbed in per test.
function fakeLocalStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
    key: () => null,
    get length() {
      return store.size
    },
  } as Storage
}

describe('printerSettings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns sensible defaults when nothing is stored yet', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
  })

  it('round-trips a stored value', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: 'http://192.168.1.50:9100', dpi: 300 })
    expect(getPrinterSettings()).toEqual({ serviceUrl: 'http://192.168.1.50:9100', dpi: 300 })
  })

  it('round-trips a null serviceUrl (meaning "use the build-time fallback")', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: null, dpi: 300 })
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 300 })
  })

  it('falls back to defaults for corrupted JSON, without throwing', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage({ 'mobisource.printerSettings.v1': '{not json' }))
    expect(() => getPrinterSettings()).not.toThrow()
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
  })

  it('falls back to defaults for a structurally invalid stored value, without throwing', () => {
    vi.stubGlobal(
      'localStorage',
      fakeLocalStorage({ 'mobisource.printerSettings.v1': JSON.stringify({ serviceUrl: null, dpi: 600 }) }),
    )
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
  })

  it('falls back to defaults when serviceUrl is the wrong type', () => {
    vi.stubGlobal(
      'localStorage',
      fakeLocalStorage({ 'mobisource.printerSettings.v1': JSON.stringify({ serviceUrl: 42, dpi: 203 }) }),
    )
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
  })

  it('does not throw when localStorage.getItem itself throws (e.g. a private-browsing restriction)', () => {
    const storage = fakeLocalStorage()
    storage.getItem = () => {
      throw new Error('access denied')
    }
    vi.stubGlobal('localStorage', storage)
    expect(() => getPrinterSettings()).not.toThrow()
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
  })

  it('does not throw when localStorage.setItem itself throws (e.g. quota exceeded)', () => {
    const storage = fakeLocalStorage()
    storage.setItem = () => {
      throw new Error('quota exceeded')
    }
    vi.stubGlobal('localStorage', storage)
    expect(() => setPrinterSettings({ serviceUrl: null, dpi: 300 })).not.toThrow()
  })

  it('does not throw when localStorage is unavailable at all', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => getPrinterSettings()).not.toThrow()
    expect(getPrinterSettings()).toEqual({ serviceUrl: null, dpi: 203 })
    expect(() => setPrinterSettings({ serviceUrl: null, dpi: 300 })).not.toThrow()
  })
})
