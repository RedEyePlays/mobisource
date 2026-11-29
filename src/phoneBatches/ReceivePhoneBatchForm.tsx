import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import type { Cents, DonorCondition, DonorSource, PurchaseCurrency, Supplier } from '../types'

const CONDITIONS: readonly DonorCondition[] = ['A', 'B', 'C', 'D']
const SOURCES: readonly DonorSource[] = ['local', 'china', 'trade-in']
const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function dollarsToCents(value: string): number {
  return Math.round(Number(value) * 100)
}

function formatCents(cents: number) {
  return `$${(cents / 100).toFixed(2)}`
}

interface PhoneRowState {
  key: number
  model: string
  imei: string
  imeiBlankReason: string
  condition: DonorCondition
  priceDollars: string
  notes: string
}

function newPhoneRow(key: number, model = '', condition: DonorCondition = 'A'): PhoneRowState {
  return { key, model, imei: '', imeiBlankReason: '', condition, priceDollars: '', notes: '' }
}

interface ReceivePhoneBatchResult {
  batchId: string
  donorIds: string[]
  phoneCostsCAD: Cents[]
  imeiWarnings: string[]
}

export default function ReceivePhoneBatchForm({ onDone }: { onDone: () => void }) {
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [supplierId, setSupplierId] = useState('')
  const [purchaseDate, setPurchaseDate] = useState('')
  const [currency, setCurrency] = useState<PurchaseCurrency>('CAD')
  const [fxRate, setFxRate] = useState('')
  const [totalPaid, setTotalPaid] = useState('')
  const [source, setSource] = useState<DonorSource>('local')
  const [notes, setNotes] = useState('')
  const [phones, setPhones] = useState<PhoneRowState[]>([newPhoneRow(0)])
  const [nextKey, setNextKey] = useState(1)

  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<ReceivePhoneBatchResult | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const snap = await getDocs(query(collection(db, 'suppliers'), where('active', '==', true)))
      if (!cancelled) {
        setSuppliers(snap.docs.map((d) => d.data() as Supplier).sort((a, b) => a.name.localeCompare(b.name)))
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  function updatePhone(key: number, patch: Partial<PhoneRowState>) {
    setPhones((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  }

  function addPhone() {
    const last = phones[phones.length - 1]
    setPhones((ps) => [...ps, newPhoneRow(nextKey, last?.model ?? '', last?.condition ?? 'A')])
    setNextKey((k) => k + 1)
  }

  function removePhone(key: number) {
    setPhones((ps) => (ps.length > 1 ? ps.filter((p) => p.key !== key) : ps))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const receivePhoneBatch = httpsCallable<Record<string, unknown>, ReceivePhoneBatchResult>(
        functions,
        'receivePhoneBatch',
      )
      const response = await receivePhoneBatch({
        supplierId,
        purchaseDate,
        currency,
        fxRate: currency === 'CAD' ? null : Number(fxRate),
        totalPaidCents: dollarsToCents(totalPaid),
        source,
        notes,
        phones: phones.map((p) => ({
          model: p.model,
          imei: p.imei,
          imeiBlankReason: p.imei ? '' : p.imeiBlankReason,
          condition: p.condition,
          priceCents: p.priceDollars.trim() ? dollarsToCents(p.priceDollars) : null,
          notes: p.notes,
        })),
      })
      setResult(response.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    return (
      <div className="p-4 sm:p-6 md:mx-auto md:max-w-md">
        <h2 className="page-title mb-4">Batch received</h2>

        {result.imeiWarnings.length > 0 && (
          <div className="banner-warning mb-4 flex flex-col gap-1">
            {result.imeiWarnings.map((warning, i) => (
              <p key={i}>{warning}</p>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2">
          {phones.map((phone, i) => (
            <div key={phone.key} className="card flex items-center justify-between p-3">
              <div>
                <div className="font-medium">{phone.model || `Phone ${i + 1}`}</div>
                <div className="text-muted font-mono text-sm">{phone.imei || phone.imeiBlankReason}</div>
              </div>
              <span className="num-md">{formatCents(result.phoneCostsCAD[i])}</span>
            </div>
          ))}
        </div>

        <button onClick={onDone} className="btn-primary btn-block mt-4">
          Done
        </button>
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-6 md:mx-auto md:max-w-2xl">
      <h2 className="page-title mb-4">Receive a phone batch</h2>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <label className="field">
          Supplier
          <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="select" required>
            <option value="" disabled>
              Select a supplier
            </option>
            {suppliers.map((s) => (
              <option key={s.supplierId} value={s.supplierId}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-3 sm:grid sm:grid-cols-2">
          <label className="field">
            Purchase date
            <input
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              type="date"
              className="input"
              required
            />
          </label>
          <label className="field">
            Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value as PurchaseCurrency)} className="select">
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        {currency !== 'CAD' && (
          <label className="field">
            FX rate (to CAD)
            <input
              value={fxRate}
              onChange={(e) => setFxRate(e.target.value)}
              type="number"
              step="0.0001"
              min="0"
              className="input"
              required
            />
          </label>
        )}

        <label className="field">
          Total paid ({currency})
          <input
            value={totalPaid}
            onChange={(e) => setTotalPaid(e.target.value)}
            type="number"
            step="0.01"
            min="0"
            className="input"
            required
          />
        </label>

        <label className="field">
          Source
          <select value={source} onChange={(e) => setSource(e.target.value as DonorSource)} className="select">
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="input" rows={2} />
        </label>

        <div className="flex flex-col gap-3">
          <p className="section-title">
            Phones ({phones.length}) — leave a phone's price blank to share the lump sum evenly
          </p>
          {phones.map((phone, i) => (
            <div key={phone.key} className="card flex flex-col gap-3 p-3">
              <div className="flex items-center justify-between">
                <span className="eyebrow">Phone {i + 1}</span>
                {phones.length > 1 && (
                  <button type="button" onClick={() => removePhone(phone.key)} className="btn-ghost btn-sm">
                    Remove
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-3 sm:grid sm:grid-cols-2">
                <label className="field text-sm">
                  Model
                  <input
                    value={phone.model}
                    onChange={(e) => updatePhone(phone.key, { model: e.target.value })}
                    className="input"
                    placeholder="IP14P"
                    required
                  />
                </label>
                <label className="field text-sm">
                  Grade
                  <select
                    value={phone.condition}
                    onChange={(e) => updatePhone(phone.key, { condition: e.target.value as DonorCondition })}
                    className="select"
                  >
                    {CONDITIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field text-sm">
                IMEI (leave blank if unreadable)
                <input
                  value={phone.imei}
                  onChange={(e) => updatePhone(phone.key, { imei: e.target.value })}
                  className="input"
                />
              </label>

              {!phone.imei && (
                <label className="field text-sm">
                  Reason IMEI is blank
                  <input
                    value={phone.imeiBlankReason}
                    onChange={(e) => updatePhone(phone.key, { imeiBlankReason: e.target.value })}
                    className="input"
                    required
                  />
                </label>
              )}

              <label className="field text-sm">
                Own price ({currency}, optional — blank shares the lump sum)
                <input
                  value={phone.priceDollars}
                  onChange={(e) => updatePhone(phone.key, { priceDollars: e.target.value })}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Blank = share lump sum"
                  className="input"
                />
              </label>

              <label className="field text-sm">
                Notes
                <input
                  value={phone.notes}
                  onChange={(e) => updatePhone(phone.key, { notes: e.target.value })}
                  className="input"
                />
              </label>
            </div>
          ))}
          <button type="button" onClick={addPhone} className="btn-secondary text-left text-slate-700 dark:text-slate-200">
            + Add phone
          </button>
        </div>

        {error && <p className="banner-danger">{error}</p>}

        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <button type="submit" disabled={submitting} className="btn-primary sm:flex-1">
            {submitting ? 'Receiving…' : 'Receive batch'}
          </button>
          <button type="button" onClick={onDone} className="btn-secondary sm:flex-1">
            Cancel
          </button>
        </div>
      </form>
    </div>
  )
}
