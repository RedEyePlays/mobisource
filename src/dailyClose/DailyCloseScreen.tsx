import '../styles/screens.css'
import { useEffect, useState } from 'react'
import { collection, doc, getDoc, getDocs, query, Timestamp, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { todayWindow } from './dayWindow'
import { orderPayments } from '../pos/orderPayments'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import type { Cents, DailyClose, SalesOrder } from '../types'

interface CloseDayResult {
  date: string
  cashSalesTotal: Cents
  cardSalesTotal: Cents
  eTransferSalesTotal: Cents
  countedCash: Cents
  cashVariance: Cents
}

export default function DailyCloseScreen() {
  const [dayWindow] = useState(todayWindow)
  const [existing, setExisting] = useState<DailyClose | null | undefined>(undefined) // undefined = loading
  const [preview, setPreview] = useState<{ cash: Cents; card: Cents; eTransfer: Cents } | null>(null)
  const [countedCash, setCountedCash] = useState('')
  const [error, setError] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(true)
  const [closing, setClosing] = useState(false)
  const [result, setResult] = useState<CloseDayResult | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      const closeSnap = await getDoc(doc(db, 'dailyCloses', dayWindow.date))
      if (cancelled) return
      if (closeSnap.exists()) {
        setExisting(closeSnap.data() as DailyClose)
        setLoadingPreview(false)
        return
      }
      setExisting(null)

      // Preview only, same shape as closeDay's own query — confirmOrder
      // freezes confirmedAt once, so this is a stable, authoritative-
      // enough estimate right up until the moment of commit.
      const snap = await getDocs(
        query(
          collection(db, 'salesOrders'),
          where('confirmedAt', '>=', Timestamp.fromMillis(dayWindow.fromMs)),
          where('confirmedAt', '<', Timestamp.fromMillis(dayWindow.toMs)),
        ),
      )
      if (cancelled) return
      let cash = 0
      let card = 0
      let eTransfer = 0
      snap.docs.forEach((d) => {
        const order = d.data() as SalesOrder
        // Same payments fallback closeDay itself uses — a split sale's
        // preview must match what the real close will record.
        for (const payment of orderPayments(order)) {
          if (payment.method === 'cash') cash += payment.amount
          else if (payment.method === 'card') card += payment.amount
          else if (payment.method === 'eTransfer') eTransfer += payment.amount
        }
      })
      setPreview({ cash: cash as Cents, card: card as Cents, eTransfer: eTransfer as Cents })
      setLoadingPreview(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [dayWindow])

  async function handleClose() {
    if (!countedCash) return
    setError('')
    setClosing(true)
    try {
      const closeDay = httpsCallable<
        { date: string; fromMs: number; toMs: number; countedCash: number },
        CloseDayResult
      >(functions, 'closeDay')
      const response = await closeDay({
        date: dayWindow.date,
        fromMs: dayWindow.fromMs,
        toMs: dayWindow.toMs,
        countedCash: Math.round(Number(countedCash) * 100),
      })
      setResult(response.data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setClosing(false)
    }
  }

  const variance = countedCash && preview ? Math.round(Number(countedCash) * 100) - preview.cash : null

  if (existing === undefined && !result) {
    return (
      <div className="page">
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      </div>
    )
  }

  const closed = result ?? (existing ? {
    date: existing.date,
    cashSalesTotal: existing.cashSalesTotal,
    cardSalesTotal: existing.cardSalesTotal,
    eTransferSalesTotal: existing.eTransferSalesTotal,
    countedCash: existing.countedCash,
    cashVariance: existing.cashVariance,
  } : null)

  if (closed) {
    return (
      <div className="page-narrow">
        <PageHeader title="Daily close" subtitle={`${closed.date} · closed`} />
        <div className="form-panel flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-muted text-[13px]">Cash sales</span>
            <Money amount={closed.cashSalesTotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-[13px]">Card sales</span>
            <Money amount={closed.cardSalesTotal} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-[13px]">e-Transfer sales</span>
            <Money amount={closed.eTransferSalesTotal} size="md" />
          </div>
          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="text-muted text-[13px]">Counted cash</span>
            <Money amount={closed.countedCash} size="md" />
          </div>
          <div className="flex items-center justify-between">
            <span className="section-title">Variance</span>
            <span className={closed.cashVariance !== 0 ? 'text-danger' : undefined}>
              {closed.cashVariance > 0 ? '+' : ''}
              <Money amount={closed.cashVariance} size="hero" />
            </span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="page-narrow">
      <PageHeader title="Daily close" subtitle={dayWindow.date} />

      <div className="form-panel flex flex-col gap-3">
        <h3 className="panel-title">Today's takings</h3>
        {loadingPreview ? (
          <div className="loading-state">
            <span className="spinner" />
            Loading today's sales…
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <span className="text-muted text-[13px]">Cash sales</span>
              <Money amount={preview!.cash} size="md" />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted text-[13px]">Card sales</span>
              <Money amount={preview!.card} size="md" />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted text-[13px]">e-Transfer sales</span>
              <Money amount={preview!.eTransfer} size="md" />
            </div>
          </>
        )}
      </div>

      <div className="form-panel flex flex-col gap-3">
      <h3 className="panel-title">Count the drawer</h3>
      <label className="field">
        Counted cash in drawer
        <input
          value={countedCash}
          onChange={(e) => setCountedCash(e.target.value)}
          type="number"
          step="0.01"
          min="0"
          className="input"
          disabled={loadingPreview}
        />
      </label>

      {variance != null && (
        <div className="flex items-center justify-between">
          <span className="text-muted text-[13px]">Variance</span>
          <span className={variance !== 0 ? 'text-danger' : undefined}>
            {variance > 0 ? '+' : ''}
            <Money amount={variance as Cents} size="md" />
          </span>
        </div>
      )}

      {error && <p className="banner-danger">{error}</p>}

      <button
        onClick={() => void handleClose()}
        disabled={closing || loadingPreview || !countedCash}
        className="btn-primary self-start"
      >
        {closing ? 'Closing…' : 'Close day'}
      </button>
      </div>
    </div>
  )
}
