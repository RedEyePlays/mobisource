import { useEffect, useState } from 'react'
import { doc, getDoc } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { Timestamp } from 'firebase/firestore'
import { db, functions } from '../firebase'
import type { TaxConfig, TaxRateEntry, SalesConfig } from '../types'

function todayInputValue(): string {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function formatDate(ts: Timestamp): string {
  return ts.toDate().toLocaleDateString('en-CA', { dateStyle: 'medium' })
}

export default function TaxSalesSettings() {
  const [rates, setRates] = useState<TaxRateEntry[]>([])
  const [loadingTax, setLoadingTax] = useState(true)
  const [taxError, setTaxError] = useState('')

  const [effectiveFrom, setEffectiveFrom] = useState(todayInputValue())
  const [ratePct, setRatePct] = useState('')
  const [addingRate, setAddingRate] = useState(false)

  const [salesConfig, setSalesConfig] = useState<SalesConfig>({ staffDiscountLimitPct: 0, defaultUsdCadRate: null })
  const [loadingSales, setLoadingSales] = useState(true)
  const [salesError, setSalesError] = useState('')
  const [savingSales, setSavingSales] = useState(false)
  const [salesSaved, setSalesSaved] = useState(false)
  const [labourDollars, setLabourDollars] = useState('0')

  async function loadTax() {
    setLoadingTax(true)
    setTaxError('')
    try {
      const snap = await getDoc(doc(db, 'config', 'tax'))
      const config = (snap.exists() ? (snap.data() as TaxConfig) : { rates: [] })
      setRates([...config.rates].sort((a, b) => b.effectiveFrom.toMillis() - a.effectiveFrom.toMillis()))
    } catch (err) {
      setTaxError((err as Error).message)
    } finally {
      setLoadingTax(false)
    }
  }

  async function loadSales() {
    setLoadingSales(true)
    setSalesError('')
    try {
      const snap = await getDoc(doc(db, 'config', 'sales'))
      if (snap.exists()) {
        const config = snap.data() as SalesConfig
        setSalesConfig(config)
        setLabourDollars(((config.teardownLabourPerPhone ?? 0) / 100).toFixed(2))
      }
    } catch (err) {
      setSalesError((err as Error).message)
    } finally {
      setLoadingSales(false)
    }
  }

  useEffect(() => {
    void loadTax()
    void loadSales()
  }, [])

  async function handleAddRate() {
    setTaxError('')
    setAddingRate(true)
    try {
      const pct = Number(ratePct)
      if (!Number.isFinite(pct)) throw new Error('Enter a tax rate as a percentage, e.g. 13.')
      const rateBps = Math.round(pct * 100)
      const addTaxRate = httpsCallable(functions, 'addTaxRate')
      await addTaxRate({ effectiveFrom, rateBps })
      setRatePct('')
      await loadTax()
    } catch (err) {
      setTaxError((err as Error).message)
    } finally {
      setAddingRate(false)
    }
  }

  async function handleSaveSales() {
    setSalesError('')
    setSalesSaved(false)
    setSavingSales(true)
    try {
      const labour = Number(labourDollars || '0')
      if (!Number.isFinite(labour) || labour < 0) throw new Error('Teardown labour must be $0 or more.')
      const updateSalesConfig = httpsCallable(functions, 'updateSalesConfig')
      await updateSalesConfig({ ...salesConfig, teardownLabourPerPhone: Math.round(labour * 100) })
      setSalesSaved(true)
    } catch (err) {
      setSalesError((err as Error).message)
    } finally {
      setSavingSales(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-6 p-4 sm:p-6">
      <section className="card flex flex-col gap-3 p-4">
        <h3 className="section-title">Tax rate history</h3>
        {taxError && <p className="banner-danger">{taxError}</p>}
        {loadingTax ? (
          <div className="loading-state">
            <span className="spinner" />
            Loading…
          </div>
        ) : rates.length === 0 ? (
          <p className="text-muted text-sm">No tax rate has been set yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {rates.map((r, i) => (
              <li key={i} className="flex justify-between border-b border-slate-100 py-1 last:border-0 dark:border-slate-800">
                <span>{formatDate(r.effectiveFrom)}</span>
                <span className="font-medium">{(r.rateBps / 100).toFixed(2)}%</span>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-2 flex flex-col gap-2 border-t border-slate-200 pt-3 sm:flex-row dark:border-slate-800">
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Effective from</span>
            <input
              type="date"
              min={todayInputValue()}
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              className="input"
            />
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-sm font-medium">Rate (%)</span>
            <input
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={ratePct}
              onChange={(e) => setRatePct(e.target.value)}
              className="input"
            />
          </label>
          <button
            onClick={() => void handleAddRate()}
            disabled={addingRate || !ratePct}
            className="btn-secondary self-end sm:w-auto"
          >
            {addingRate ? 'Adding…' : 'Add rate'}
          </button>
        </div>
        <p className="text-muted text-xs">
          A new rate can only take effect today or later — it can never be backdated onto a past sale.
        </p>
      </section>

      <section className="card flex flex-col gap-3 p-4">
        <h3 className="section-title">Sales</h3>
        {salesError && <p className="banner-danger">{salesError}</p>}
        {salesSaved && <p className="banner-success">Saved.</p>}
        {loadingSales ? (
          <div className="loading-state">
            <span className="spinner" />
            Loading…
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Staff discount limit (%)</span>
              <input
                type="number"
                min="0"
                max="100"
                value={salesConfig.staffDiscountLimitPct}
                onChange={(e) =>
                  setSalesConfig({ ...salesConfig, staffDiscountLimitPct: Number(e.target.value) })
                }
                className="input"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Default USD→CAD rate</span>
              <input
                type="number"
                step="0.0001"
                min="0"
                placeholder="e.g. 1.35"
                value={salesConfig.defaultUsdCadRate ?? ''}
                onChange={(e) =>
                  setSalesConfig({
                    ...salesConfig,
                    defaultUsdCadRate: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="input"
              />
              <span className="text-muted text-xs">Pre-fills USD sale forms — never applied automatically.</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Teardown labour per phone ($)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={labourDollars}
                onChange={(e) => setLabourDollars(e.target.value)}
                className="input"
              />
              <span className="text-muted text-xs">
                Reports only — shown as its own column and subtracted in "profit after labour" for each torn-down phone.
                It never changes any part's allocated cost, the ledger, or any stored number, and every Profit report
                re-labels with the new figure the next time it's opened. $0 hides the column.
              </span>
            </label>
            <button onClick={() => void handleSaveSales()} disabled={savingSales} className="btn-primary btn-block">
              {savingSales ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      </section>
    </div>
  )
}
