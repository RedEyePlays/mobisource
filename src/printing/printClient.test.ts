import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultShowPrice, printBulkLabels, printHarvestedLabel } from './printClient'
import { setPrinterSettings } from './printerSettings'

// printerSettings.ts reads/writes `localStorage` directly; this test
// environment runs in plain Node (vite.config.ts: environment: 'node'),
// so there's no browser global unless we stub one in. A trivial in-memory
// Storage stand-in, stubbed per test, lets printerSettings' real code run
// unmodified rather than mocking the module itself.
function fakeLocalStorage(): Storage {
  const store = new Map<string, string>()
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

describe('printClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts a harvested label job with the right template and fields, and the stored dpi', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: null, dpi: 203 })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    return printHarvestedLabel({ itemId: 'item1', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' }).then(
      () => {
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, options] = fetchMock.mock.calls[0]
        expect(url).toContain('/print')
        const body = JSON.parse(options.body)
        expect(body).toEqual({
          template: 'harvested',
          copies: 1,
          dpi: 203,
          fields: { itemId: 'item1', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' },
        })
      },
    )
  })

  it('posts a sku label job with the requested copy count', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    await printBulkLabels({ skuCode: 'MS-BATT-IP14P-N-AFT', skuNumber: 10001, name: 'iPhone 14 Pro · Battery · New' }, 25)

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.template).toBe('sku')
    expect(body.copies).toBe(25)
  })

  it('sources dpi from printerSettings when no override is passed', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: null, dpi: 300 })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    await printBulkLabels({ skuCode: 'x', skuNumber: 1, name: 'x' }, 1)

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.dpi).toBe(300)
  })

  it('an explicit dpi override wins over the stored setting', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: null, dpi: 300 })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    await printHarvestedLabel({ itemId: 'x', skuCode: 'x', grade: 'A', model: 'IP14P' }, 203)

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.dpi).toBe(203)
  })

  it('posts to the stored serviceUrl when one is configured', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    setPrinterSettings({ serviceUrl: 'http://192.168.1.50:9100', dpi: 203 })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    await printBulkLabels({ skuCode: 'x', skuNumber: 1, name: 'x' }, 1)

    expect(fetchMock.mock.calls[0][0]).toBe('http://192.168.1.50:9100/print')
  })

  it('throws with the service error message when the print service rejects the job', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ ok: false, error: 'fields.itemId is required.' }) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      printHarvestedLabel({ itemId: '', skuCode: 'x', grade: 'A', model: 'IP14P' }),
    ).rejects.toThrow('fields.itemId is required.')
  })

  it('throws a clear error when the print service is unreachable', async () => {
    vi.stubGlobal('localStorage', fakeLocalStorage())
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      printHarvestedLabel({ itemId: 'x', skuCode: 'x', grade: 'A', model: 'IP14P' }),
    ).rejects.toThrow('Could not reach the print service')
  })
})

describe('defaultShowPrice', () => {
  it('defaults on for an accessory', () => {
    expect(defaultShowPrice('accessory')).toBe(true)
  })

  it('defaults off for a part, and for an undefined kind (treated as a part)', () => {
    expect(defaultShowPrice('part')).toBe(false)
    expect(defaultShowPrice(undefined)).toBe(false)
  })
})
