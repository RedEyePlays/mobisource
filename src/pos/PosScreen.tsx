import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from '../firebase'
import { getOrCreateWalkInBuyer } from './walkInBuyer'
import { findInStockItemsForSku, resolveScan } from './lookup'
import { addItemLine, addOrIncrementBulkLine, removeCartLine, updateBulkQty } from './cart'
import type { CartLine } from './cart'
import { resolveLinePrice } from './resolveLinePrice'
import { calculateTax } from './calculateTax'
import { currentTaxRateBps } from './taxRate'
import type { DatedRate } from './taxRate'
import { skuLabel } from '../lib/labels'
import { buildReceiptFromOrder } from './receiptFromOrder'
import Cart from './Cart'
import Receipt from './Receipt'
import type { ReceiptData } from './Receipt'
import PageHeader from '../components/PageHeader'
import Money from '../components/Money'
import { cents } from '../types'
import type { Buyer, Cents, OrderLine, PaymentMethod, SalesOrder, Sku, StockItem, TaxConfig } from '../types'

interface CancelOrderResult {
  orderId: string
  status: 'cancelled'
}

interface CreateOrderDiscounts {
  lineOverrides: { skuCode: string; belowCost: boolean }[]
}

interface CreateOrderResult {
  orderId: string
  subtotal: Cents
  tax: Cents
  taxRateBps: number
  total: Cents
  lines: OrderLine[]
  discounts: CreateOrderDiscounts | null
}

interface ConfirmOrderResult {
  orderId: string
  status: 'confirmed'
  subtotal: Cents
  tax: Cents
  taxRateBps: number
  total: Cents
}

const PAYMENT_METHODS: { key: PaymentMethod; label: string }[] = [
  { key: 'cash', label: 'Cash' },
  { key: 'card', label: 'Card' },
  { key: 'eTransfer', label: 'e-Transfer' },
]

const DISCOUNT_REASONS = ['Price match', 'Manager comp', 'Loyal customer', 'Damaged packaging', 'Other']

function formatCents(cents: Cents) {
  return `$${(cents / 100).toFixed(2)}`
}

const DAY_MS = 1000 * 60 * 60 * 24

// Informational only — the 7-day auto-expiry sweep re-derives age itself,
// server-side, at run time (docs/SCHEMA.md §14), same as OrderList.tsx's
// quoteAgeDays.
function parkedAgeDays(order: SalesOrder): number {
  return Math.floor((Date.now() - order.createdAt.toDate().getTime()) / DAY_MS)
}

function cartLineKey(line: CartLine): string {
  return line.kind === 'item' ? line.itemId : line.skuCode
}

interface LineOverrideDraft {
  unitPriceStr: string
  reason: string
}

interface PaymentEntry {
  method: PaymentMethod
  amountStr: string
}

export default function PosScreen() {
  const [walkInBuyer, setWalkInBuyer] = useState<Buyer | null>(null)
  const [buyer, setBuyer] = useState<Buyer | null>(null)
  const [buyerPickerOpen, setBuyerPickerOpen] = useState(false)
  const [allBuyers, setAllBuyers] = useState<Buyer[] | null>(null)
  const [buyerQuery, setBuyerQuery] = useState('')

  const [cart, setCart] = useState<CartLine[]>([])
  const [skuCache, setSkuCache] = useState<Record<string, Sku>>({})
  const allSkusRef = useRef<Sku[] | null>(null)
  const [quickAddSkus, setQuickAddSkus] = useState<Sku[]>([])

  const [scanValue, setScanValue] = useState('')
  const [scanError, setScanError] = useState('')
  const [resolving, setResolving] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<Sku[]>([])
  const [picker, setPicker] = useState<{ sku: Sku; items: StockItem[] } | null>(null)

  const [discountOpen, setDiscountOpen] = useState(false)
  const [saleDiscountType, setSaleDiscountType] = useState<'amount' | 'percent'>('amount')
  const [saleDiscountValue, setSaleDiscountValue] = useState('')
  const [saleDiscountReason, setSaleDiscountReason] = useState('')
  const [lineOverrides, setLineOverrides] = useState<Record<string, LineOverrideDraft>>({})

  const [checkoutOpen, setCheckoutOpen] = useState(false)
  const [splitPayment, setSplitPayment] = useState(false)
  const [payments, setPayments] = useState<PaymentEntry[]>([{ method: 'cash', amountStr: '' }])
  const [cashTendered, setCashTendered] = useState('')
  const [charging, setCharging] = useState(false)
  const [parking, setParking] = useState(false)
  const [checkoutError, setCheckoutError] = useState('')
  const [pendingOrder, setPendingOrder] = useState<CreateOrderResult | null>(null)
  const [receipt, setReceipt] = useState<ReceiptData | null>(null)
  const [parkedMessage, setParkedMessage] = useState('')
  const [belowCostConfirm, setBelowCostConfirm] = useState<{ order: CreateOrderResult; skuCodes: string[] } | null>(
    null,
  )
  const [resumedOrder, setResumedOrder] = useState<SalesOrder | null>(null)
  const [resumeError, setResumeError] = useState('')
  const [cancellingResumed, setCancellingResumed] = useState(false)
  const [parkedOrders, setParkedOrders] = useState<SalesOrder[]>([])
  const [resumingOrderId, setResumingOrderId] = useState<string | null>(null)
  const [cancellingParkedId, setCancellingParkedId] = useState<string | null>(null)
  // Preview only, for the "Charge $X" button before checkout — confirmOrder
  // re-reads config/tax itself and freezes the authoritative rate.
  const [taxRates, setTaxRates] = useState<DatedRate[] | null>(null)

  const scanInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    getOrCreateWalkInBuyer().then((b) => {
      if (!cancelled) {
        setWalkInBuyer(b)
        setBuyer(b)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getDoc(doc(db, 'config', 'tax')).then((snap) => {
      if (cancelled || !snap.exists()) return
      const config = snap.data() as TaxConfig
      setTaxRates(config.rates.map((r) => ({ effectiveFrom: r.effectiveFrom.toDate(), rateBps: r.rateBps })))
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getDocs(collection(db, 'skus')).then((snap) => {
      if (cancelled) return
      const skus = snap.docs.map((d) => d.data() as Sku)
      allSkusRef.current = skus.filter((s) => s.active)
      setQuickAddSkus(skus.filter((s) => s.active && s.quickAdd))
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Parked walk-in sales (docs/SCHEMA.md §21): quoted orders waiting to be
  // resumed or cancelled at the counter, listed right on this screen.
  async function loadParkedOrders() {
    const snap = await getDocs(query(collection(db, 'salesOrders'), where('status', '==', 'quoted')))
    setParkedOrders(snap.docs.map((d) => d.data() as SalesOrder))
  }

  useEffect(() => {
    let cancelled = false
    loadParkedOrders().catch(() => {
      if (!cancelled) setResumeError('Could not load parked sales.')
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Resuming a parked sale: that order was already quoted (createOrder
  // reserved its serialized items) — jump straight to checkout against it
  // rather than re-quoting, so a second createOrder is never fired for the
  // same stock.
  async function loadResumeOrder(orderId: string) {
    setResumeError('')
    setResumingOrderId(orderId)
    try {
      const orderSnap = await getDoc(doc(db, 'salesOrders', orderId))
      if (!orderSnap.exists()) {
        setResumeError(`Order not found: ${orderId}`)
        return
      }
      const order = orderSnap.data() as SalesOrder
      if (order.status !== 'quoted') {
        setResumeError(`Order ${orderId} is '${order.status}', not a parked sale.`)
        return
      }
      const buyerSnap = await getDoc(doc(db, 'buyers', order.buyerId))

      setResumedOrder(order)
      if (buyerSnap.exists()) setBuyer(buyerSnap.data() as Buyer)
      setPendingOrder({
        orderId: order.orderId,
        subtotal: order.subtotal,
        tax: order.tax,
        taxRateBps: order.taxRateBps,
        total: order.total,
        lines: order.lines,
        discounts: (order.discounts as unknown as CreateOrderDiscounts) ?? null,
      })
      setCheckoutOpen(true)
      setPayments([{ method: 'cash', amountStr: (order.total / 100).toFixed(2) }])
    } catch (err) {
      setResumeError((err as Error).message)
    } finally {
      setResumingOrderId(null)
    }
  }

  async function handleCancelParked(orderId: string) {
    setResumeError('')
    setCancellingParkedId(orderId)
    try {
      const cancelOrder = httpsCallable<{ orderId: string }, CancelOrderResult>(functions, 'cancelOrder')
      await cancelOrder({ orderId })
      await loadParkedOrders()
    } catch (err) {
      setResumeError((err as Error).message)
    } finally {
      setCancellingParkedId(null)
    }
  }

  useEffect(() => {
    if (!receipt && !picker) scanInputRef.current?.focus()
  }, [receipt, picker, cart])

  function cacheSku(sku: Sku) {
    setSkuCache((c) => (c[sku.skuCode] ? c : { ...c, [sku.skuCode]: sku }))
  }

  async function lookupSku(skuCode: string): Promise<Sku> {
    if (skuCache[skuCode]) return skuCache[skuCode]
    const snap = await getDoc(doc(db, 'skus', skuCode))
    if (!snap.exists()) throw new Error(`SKU not found: ${skuCode}`)
    const sku = snap.data() as Sku
    cacheSku(sku)
    return sku
  }

  async function loadAllSkus(): Promise<Sku[]> {
    if (allSkusRef.current) return allSkusRef.current
    const snap = await getDocs(collection(db, 'skus'))
    const skus = snap.docs.map((d) => d.data() as Sku).filter((s) => s.active)
    allSkusRef.current = skus
    return skus
  }

  // Every cart edit invalidates any order already quoted against the old
  // cart contents (pendingOrder — see handleCharge's retry path) and any
  // checkout error from a previous attempt, so both are cleared here
  // rather than at each call site. Discounts are keyed by line, so they'd
  // silently become stale against a different cart too — cleared with it.
  function mutateCart(updater: (c: CartLine[]) => CartLine[]) {
    setCart(updater)
    setPendingOrder(null)
    setCheckoutError('')
    setLineOverrides({})
    setBelowCostConfirm(null)
  }

  async function addBulk(sku: Sku) {
    cacheSku(sku)
    const stockSnap = await getDoc(doc(db, 'bulkStock', sku.skuCode))
    const qtyOnHand = stockSnap.exists() ? (stockSnap.data().qtyOnHand as number) : 0
    mutateCart((c) => addOrIncrementBulkLine(c, sku.skuCode, sku, qtyOnHand))
  }

  async function resolveSerialized(sku: Sku) {
    cacheSku(sku)
    const items = await findInStockItemsForSku(sku.skuCode)
    if (items.length === 0) {
      setScanError(`${sku.skuCode} is out of stock.`)
      return
    }
    if (items.length === 1) {
      addItem(items[0], sku)
      return
    }
    setPicker({ sku, items })
  }

  function addItem(item: StockItem, sku: Sku) {
    cacheSku(sku)
    try {
      mutateCart((c) =>
        addItemLine(c, { kind: 'item', itemId: item.itemId, skuCode: item.skuCode, sku, grade: item.grade, qty: 1 }),
      )
      setScanError('')
    } catch (err) {
      setScanError((err as Error).message)
    }
  }

  async function handleScanSubmit(event: FormEvent) {
    event.preventDefault()
    const value = scanValue.trim()
    setScanValue('')
    if (!value) return

    setScanError('')
    setResolving(true)
    try {
      const result = await resolveScan(value)
      if (result.kind === 'item') {
        const sku = await lookupSku(result.item.skuCode)
        addItem(result.item, sku)
      } else if (result.kind === 'itemNotAvailable') {
        setScanError(`${result.item.itemId} is ${result.item.status}, not available to sell.`)
      } else if (result.kind === 'bulkSku') {
        await addBulk(result.sku)
      } else if (result.kind === 'serializedSku') {
        await resolveSerialized(result.sku)
      } else {
        setScanError(`Not found: ${value}`)
      }
    } catch (err) {
      setScanError((err as Error).message)
    } finally {
      setResolving(false)
    }
  }

  async function handleQuickAdd(sku: Sku) {
    setScanError('')
    try {
      if (sku.trackingMode === 'bulk') {
        await addBulk(sku)
      } else {
        await resolveSerialized(sku)
      }
    } catch (err) {
      setScanError((err as Error).message)
    }
  }

  async function handleSearchChange(q: string) {
    setSearchQuery(q)
    const skus = await loadAllSkus()
    const query = q.trim().toLowerCase()
    setSearchResults(
      query
        ? skus
            .filter(
              (s) =>
                s.skuCode.toLowerCase().includes(query) ||
                String(s.skuNumber ?? '').includes(query) ||
                (s.displayName ?? '').toLowerCase().includes(query),
            )
            .slice(0, 20)
        : [],
    )
  }

  async function handleSearchPick(sku: Sku) {
    setSearchOpen(false)
    setSearchQuery('')
    setSearchResults([])
    if (sku.trackingMode === 'bulk') {
      await addBulk(sku)
    } else {
      await resolveSerialized(sku)
    }
  }

  function removeLine(index: number) {
    mutateCart((c) => removeCartLine(c, index))
  }

  function changeQty(skuCode: string, qty: number) {
    mutateCart((c) => updateBulkQty(c, skuCode, Math.max(1, qty)))
  }

  async function loadAllBuyers() {
    if (allBuyers) return
    const snap = await getDocs(collection(db, 'buyers'))
    setAllBuyers(snap.docs.map((d) => d.data() as Buyer))
  }

  // A different buyer can change every line's price (tier floor), so any
  // order already quoted against the old buyer is stale — same reasoning
  // as mutateCart above.
  function selectBuyer(b: Buyer) {
    setBuyer(b)
    setBuyerPickerOpen(false)
    setPendingOrder(null)
    setCheckoutError('')
  }

  function resetSale() {
    setCart([])
    setBuyer(walkInBuyer)
    setCheckoutOpen(false)
    setCheckoutError('')
    setPendingOrder(null)
    setReceipt(null)
    setLineOverrides({})
    setSaleDiscountValue('')
    setSaleDiscountReason('')
    setDiscountOpen(false)
    setSplitPayment(false)
    setPayments([{ method: 'cash', amountStr: '' }])
    setCashTendered('')
    setParkedMessage('')
    setBelowCostConfirm(null)
    setResumedOrder(null)
    setResumeError('')
  }

  function setLineOverride(key: string, patch: Partial<LineOverrideDraft>) {
    const defaults: LineOverrideDraft = { unitPriceStr: '', reason: '' }
    setLineOverrides((o) => ({ ...o, [key]: { ...defaults, ...o[key], ...patch } }))
  }

  function clearLineOverride(key: string) {
    setLineOverrides((o) => {
      const next = { ...o }
      delete next[key]
      return next
    })
  }

  // Shared by charge and park — both quote the same way; only confirming
  // differs. Builds the discount instructions the server actually applies
  // (docs/SCHEMA.md §21): the client only ever sends *instructions*, never
  // a final price.
  async function buildCreateOrderRequest() {
    const itemIds = cart.filter((l): l is CartLine & { kind: 'item' } => l.kind === 'item').map((l) => l.itemId)
    const bulkLines = cart
      .filter((l): l is CartLine & { kind: 'bulk' } => l.kind === 'bulk')
      .map((l) => ({ skuCode: l.skuCode, qty: l.qty }))

    const overrideEntries = Object.entries(lineOverrides).filter(([, draft]) => draft.unitPriceStr.trim() !== '')
    const lineOverridesPayload = overrideEntries.map(([key, draft]) => {
      const line = cart.find((l) => cartLineKey(l) === key)!
      return {
        ...(line.kind === 'item' ? { itemId: line.itemId } : { skuCode: line.skuCode }),
        unitPrice: Math.round(Number(draft.unitPriceStr) * 100),
        reason: draft.reason || 'Price override',
      }
    })

    const saleDiscountPayload =
      saleDiscountValue.trim() !== ''
        ? {
            type: saleDiscountType,
            value: saleDiscountType === 'amount' ? Math.round(Number(saleDiscountValue) * 100) : Number(saleDiscountValue),
            reason: saleDiscountReason || 'Sale discount',
          }
        : undefined

    return {
      buyerId: buyer!.buyerId,
      itemIds,
      bulkLines,
      ...(lineOverridesPayload.length > 0 ? { lineOverrides: lineOverridesPayload } : {}),
      ...(saleDiscountPayload ? { saleDiscount: saleDiscountPayload } : {}),
    }
  }

  async function quoteOrReuse(): Promise<CreateOrderResult> {
    if (pendingOrder) return pendingOrder
    const createOrder = httpsCallable<Record<string, unknown>, CreateOrderResult>(functions, 'createOrder')
    const created = await createOrder(await buildCreateOrderRequest())
    setPendingOrder(created.data)
    return created.data
  }

  async function handlePark() {
    if (!buyer) return
    setParking(true)
    setCheckoutError('')
    try {
      await quoteOrReuse()
      setParkedMessage('Sale parked — resume or cancel it below.')
      setCart([])
      setPendingOrder(null)
      setLineOverrides({})
      setSaleDiscountValue('')
      setSaleDiscountReason('')
      setDiscountOpen(false)
      setCheckoutOpen(false)
      await loadParkedOrders()
    } catch (err) {
      setCheckoutError((err as Error).message)
    } finally {
      setParking(false)
    }
  }

  async function handleCancelResumed() {
    if (!resumedOrder) return
    setCancellingResumed(true)
    setCheckoutError('')
    try {
      const cancelOrder = httpsCallable<{ orderId: string }, CancelOrderResult>(functions, 'cancelOrder')
      await cancelOrder({ orderId: resumedOrder.orderId })
      resetSale()
      await loadParkedOrders()
    } catch (err) {
      setCheckoutError((err as Error).message)
    } finally {
      setCancellingResumed(false)
    }
  }

  function addPaymentRow() {
    setPayments((p) => [...p, { method: 'card', amountStr: '' }])
  }

  function removePaymentRow(index: number) {
    setPayments((p) => p.filter((_, i) => i !== index))
  }

  function updatePaymentRow(index: number, patch: Partial<PaymentEntry>) {
    setPayments((p) => p.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  async function finalizeCharge(order: CreateOrderResult, paymentArg: { paymentMethod?: PaymentMethod; payments?: { method: PaymentMethod; amount: number }[] }, cashChange?: Cents) {
    const confirmOrder = httpsCallable<Record<string, unknown>, ConfirmOrderResult>(functions, 'confirmOrder')
    const confirmed = await confirmOrder({ orderId: order.orderId, ...paymentArg })

    const skuByCode = new Map(Object.entries(skuCache))
    const orderForReceipt: SalesOrder = {
      orderId: order.orderId,
      buyerId: buyer!.buyerId,
      lines: order.lines,
      subtotal: confirmed.data.subtotal,
      tax: confirmed.data.tax,
      taxRateBps: confirmed.data.taxRateBps,
      taxStatus: buyer!.taxStatus ?? 'taxable',
      total: confirmed.data.total,
      status: 'confirmed',
      createdAt: null as never,
      confirmedAt: { toDate: () => new Date() } as never,
      paymentMethod: paymentArg.paymentMethod ?? null,
      payments: paymentArg.payments?.map((p) => ({ method: p.method, amount: cents(p.amount) })) ?? [],
      currency: 'CAD',
      fxRate: null,
      subtotalOriginal: null,
    }
    setReceipt(buildReceiptFromOrder(orderForReceipt, buyer!, skuByCode, cashChange))
    setCart([])
    setPendingOrder(null)
    setCheckoutOpen(false)
    await loadParkedOrders()
  }

  /**
   * Quotes (or reuses the existing quote) and checks the server's own
   * belowCost flags on any line override — docs/SCHEMA.md §21 allows a
   * below-cost override, but wants it confirmed on screen before
   * charging. Returns null (and sets belowCostConfirm) the first time a
   * fresh quote comes back with one, so the caller stops there instead of
   * charging immediately; returns the order once there's nothing new to
   * warn about (either there never was one, or the cashier already saw
   * this exact quote's warning and chose to continue).
   */
  async function quoteWithBelowCostGuard(): Promise<CreateOrderResult | null> {
    const order = await quoteOrReuse()
    const belowCostCodes = (order.discounts?.lineOverrides ?? []).filter((o) => o.belowCost).map((o) => o.skuCode)
    if (belowCostCodes.length > 0 && belowCostConfirm?.order.orderId !== order.orderId) {
      setBelowCostConfirm({ order, skuCodes: belowCostCodes })
      return null
    }
    return order
  }

  async function handleChargeSingle(paymentMethod: PaymentMethod) {
    if (!buyer) return
    setCharging(true)
    setCheckoutError('')
    try {
      const order = await quoteWithBelowCostGuard()
      if (!order) return
      let cashChange: Cents | undefined
      if (paymentMethod === 'cash' && cashTendered.trim() !== '') {
        const tendered = Math.round(Number(cashTendered) * 100)
        cashChange = cents(Math.max(0, tendered - order.total))
      }
      await finalizeCharge(order, { paymentMethod }, cashChange)
    } catch (err) {
      setCheckoutError((err as Error).message)
    } finally {
      setCharging(false)
    }
  }

  async function handleChargeSplit() {
    if (!buyer) return
    setCharging(true)
    setCheckoutError('')
    try {
      const order = await quoteWithBelowCostGuard()
      if (!order) return
      const parsedPayments = payments
        .filter((p) => p.amountStr.trim() !== '')
        .map((p) => ({ method: p.method, amount: Math.round(Number(p.amountStr) * 100) }))
      await finalizeCharge(order, { payments: parsedPayments })
    } catch (err) {
      setCheckoutError((err as Error).message)
    } finally {
      setCharging(false)
    }
  }

  if (receipt) {
    return <Receipt receipt={receipt} onNewSale={resetSale} />
  }

  if (!buyer) {
    return (
      <div className="p-6">
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      </div>
    )
  }

  const subtotalPreview = cart.reduce((sum, line) => {
    const override = lineOverrides[cartLineKey(line)]
    const unitPrice =
      override && override.unitPriceStr.trim() !== ''
        ? Math.round(Number(override.unitPriceStr) * 100)
        : resolveLinePrice({ sku: line.sku, buyer, qty: line.qty })
    return sum + unitPrice * line.qty
  }, 0) as Cents

  const saleDiscountPreview =
    saleDiscountValue.trim() !== ''
      ? saleDiscountType === 'amount'
        ? Math.round(Number(saleDiscountValue) * 100)
        : Math.round(subtotalPreview * (Number(saleDiscountValue) / 100))
      : 0
  const discountedSubtotalPreview = cents(Math.max(0, subtotalPreview - saleDiscountPreview))

  // Preview only — same caveat as resolveLinePrice above. Falls back to $0
  // tax (subtotal-only total) if config/tax hasn't loaded yet or has no
  // rate effective yet; confirmOrder is the real authority and will throw
  // for real at checkout if config/tax genuinely isn't set up.
  let previewTax = cents(0)
  if (taxRates) {
    try {
      const rateBps = currentTaxRateBps(taxRates, new Date())
      previewTax = calculateTax({ subtotal: discountedSubtotalPreview, taxStatus: buyer.taxStatus ?? 'taxable', rateBps }).tax
    } catch {
      // no rate effective yet — leave previewTax at $0
    }
  }
  const totalPreview = resumedOrder ? resumedOrder.total : cents(discountedSubtotalPreview + previewTax)

  const paymentsSum = payments.reduce((sum, p) => sum + (Math.round(Number(p.amountStr || '0') * 100) || 0), 0)
  const paymentsBalanced = splitPayment ? paymentsSum === totalPreview : true
  const hasSomethingToCheckOut = cart.length > 0 || resumedOrder != null

  return (
    <div className="mx-auto max-w-5xl p-4 pb-40 sm:p-6 lg:pb-6">
      <PageHeader title="Sell" />

      {parkedMessage && (
        <p className="banner-success mb-4">
          {parkedMessage}{' '}
          <button type="button" className="underline" onClick={() => setParkedMessage('')}>
            Dismiss
          </button>
        </p>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* Left pane: buyer, parked sales, quick-add, scan/search */}
        <div className="flex flex-col gap-4 lg:w-[360px] lg:shrink-0">
          <div className="card p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="eyebrow">Buyer</p>
                <p className="text-base font-semibold">{buyer.name}</p>
                <p className="text-muted text-sm">
                  {buyer.type === 'retail' ? 'Retail pricing' : `${buyer.tier} tier`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBuyerPickerOpen((v) => !v)
                  void loadAllBuyers()
                }}
                className="btn-secondary btn-sm"
              >
                Change buyer
              </button>
            </div>
            {buyerPickerOpen && (
              <div className="mt-3 flex flex-col gap-2">
                <input
                  value={buyerQuery}
                  onChange={(e) => setBuyerQuery(e.target.value)}
                  placeholder="Search buyers"
                  className="input min-h-9 py-1 text-sm"
                />
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {walkInBuyer && (
                    <button
                      type="button"
                      onClick={() => selectBuyer(walkInBuyer)}
                      className="card active:bg-slate-100 dark:active:bg-slate-800 px-2 py-1.5 text-left text-sm"
                    >
                      Walk-in (retail)
                    </button>
                  )}
                  {(allBuyers ?? [])
                    .filter((b) => b.name.toLowerCase().includes(buyerQuery.trim().toLowerCase()))
                    .slice(0, 20)
                    .map((b) => (
                      <button
                        type="button"
                        key={b.buyerId}
                        onClick={() => selectBuyer(b)}
                        className="card active:bg-slate-100 dark:active:bg-slate-800 px-2 py-1.5 text-left text-sm"
                      >
                        {b.name} ({b.tier})
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          {resumeError && <p className="banner-danger">{resumeError}</p>}

          {resumedOrder && (
            <div className="card flex flex-col gap-2 p-3">
              <p className="eyebrow">Resuming parked sale</p>
              <div className="table-wrap">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Qty</th>
                      <th>Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumedOrder.lines.map((line, i) => (
                      <tr key={`${line.skuCode}-${i}`}>
                        <td className="font-mono text-sm">{line.skuCode}</td>
                        <td>{line.qty}</td>
                        <td className="num-md">{formatCents(cents(line.unitPrice * line.qty))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                disabled={cancellingResumed}
                onClick={() => void handleCancelResumed()}
                className="btn-secondary btn-sm self-start"
              >
                {cancellingResumed ? '…' : 'Cancel parked sale'}
              </button>
            </div>
          )}

          {!resumedOrder && parkedOrders.length > 0 && (
            <div className="card flex flex-col gap-2 p-3">
              <p className="eyebrow">Parked sales</p>
              <div className="table-wrap">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Age</th>
                      <th>Items</th>
                      <th>Total</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {parkedOrders.map((order) => (
                      <tr key={order.orderId}>
                        <td className={parkedAgeDays(order) >= 7 ? 'text-danger' : undefined}>
                          {parkedAgeDays(order)}d
                        </td>
                        <td>{order.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                        <td className="num-md">{formatCents(order.total)}</td>
                        <td>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={resumingOrderId === order.orderId}
                              onClick={() => void loadResumeOrder(order.orderId)}
                              className="btn-secondary btn-sm"
                            >
                              {resumingOrderId === order.orderId ? '…' : 'Resume'}
                            </button>
                            <button
                              type="button"
                              disabled={cancellingParkedId === order.orderId}
                              onClick={() => void handleCancelParked(order.orderId)}
                              className="btn-secondary btn-sm"
                            >
                              {cancellingParkedId === order.orderId ? '…' : 'Cancel'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Quick-add */}
          {!resumedOrder && quickAddSkus.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {quickAddSkus.map((sku) => (
                <button
                  key={sku.skuCode}
                  type="button"
                  onClick={() => void handleQuickAdd(sku)}
                  className="btn-secondary px-4 py-3 text-base"
                >
                  {skuLabel(sku)}
                </button>
              ))}
            </div>
          )}

          {!resumedOrder && (
            <div className="card flex flex-col gap-2 p-3">
              {/* Scan */}
              <form onSubmit={handleScanSubmit} className="flex gap-2">
                <input
                  ref={scanInputRef}
                  value={scanValue}
                  onChange={(e) => setScanValue(e.target.value)}
                  placeholder="Scan a label, barcode, or type a SKU number…"
                  autoFocus
                  className="input"
                  disabled={resolving}
                />
                <button type="submit" disabled={resolving} className="btn-primary">
                  {resolving ? '…' : 'Add'}
                </button>
              </form>
              <button type="button" onClick={() => setSearchOpen((v) => !v)} className="text-muted self-start text-sm">
                {searchOpen ? 'Hide search' : 'Search SKUs manually'}
              </button>
              {scanError && <p className="banner-danger">{scanError}</p>}

              {searchOpen && (
                <div className="flex flex-col gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <input
                    value={searchQuery}
                    onChange={(e) => void handleSearchChange(e.target.value)}
                    placeholder="Search by SKU code, number, or name"
                    autoFocus
                    className="input"
                  />
                  <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                    {searchResults.map((sku) => (
                      <button
                        key={sku.skuCode}
                        type="button"
                        onClick={() => void handleSearchPick(sku)}
                        className="card active:bg-slate-100 dark:active:bg-slate-800 px-2 py-1.5 text-left"
                      >
                        <div className="font-mono text-sm">
                          #{sku.skuNumber ?? '—'} · {sku.skuCode}
                        </div>
                        <div className="text-muted text-xs">{skuLabel(sku)}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {picker && (
                <div className="flex flex-col gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <p className="text-sm">Multiple {picker.sku.skuCode} in stock — pick one:</p>
                  <div className="flex flex-col gap-1">
                    {picker.items.map((item) => (
                      <button
                        key={item.itemId}
                        type="button"
                        onClick={() => {
                          addItem(item, picker.sku)
                          setPicker(null)
                        }}
                        className="card active:bg-slate-100 dark:active:bg-slate-800 px-2 py-1.5 text-left text-sm"
                      >
                        Grade {item.grade} · {item.itemId}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={() => setPicker(null)} className="text-muted self-start text-sm">
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right pane: cart + discounts */}
        <div className="min-w-0 flex-1">
          {!resumedOrder && (
            <>
              <Cart lines={cart} buyer={buyer} onRemove={removeLine} onQtyChange={changeQty} />

              {cart.length > 0 && (
                <>
                  <button type="button" onClick={() => setDiscountOpen((v) => !v)} className="text-muted mt-3 text-sm">
                    {discountOpen ? 'Hide discounts' : 'Apply a discount'}
                  </button>

                  {discountOpen && (
                    <div className="card mt-2 flex flex-col gap-3 p-3">
                      <p className="section-title">Line overrides</p>
                      {cart.map((line) => {
                        const key = cartLineKey(line)
                        const override = lineOverrides[key]
                        return (
                          <div key={key} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-sm">{skuLabel(line.sku)}</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="New price"
                              value={override?.unitPriceStr ?? ''}
                              onChange={(e) => setLineOverride(key, { unitPriceStr: e.target.value })}
                              className="input min-h-9 w-24 py-1 text-sm"
                            />
                            {override && override.unitPriceStr.trim() !== '' && (
                              <>
                                <select
                                  value={override.reason}
                                  onChange={(e) => setLineOverride(key, { reason: e.target.value })}
                                  className="select min-h-9 py-1 text-sm"
                                >
                                  <option value="">Reason…</option>
                                  {DISCOUNT_REASONS.map((r) => (
                                    <option key={r} value={r}>
                                      {r}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => clearLineOverride(key)}
                                  className="text-danger text-xs"
                                >
                                  Clear
                                </button>
                              </>
                            )}
                          </div>
                        )
                      })}

                      <p className="section-title">Whole-sale discount</p>
                      <div className="flex items-center gap-2">
                        <select
                          value={saleDiscountType}
                          onChange={(e) => setSaleDiscountType(e.target.value as 'amount' | 'percent')}
                          className="select min-h-9 py-1 text-sm"
                        >
                          <option value="amount">$ off</option>
                          <option value="percent">% off</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={saleDiscountValue}
                          onChange={(e) => setSaleDiscountValue(e.target.value)}
                          className="input min-h-9 w-24 py-1 text-sm"
                          placeholder={saleDiscountType === 'amount' ? '10.00' : '10'}
                        />
                        {saleDiscountValue.trim() !== '' && (
                          <select
                            value={saleDiscountReason}
                            onChange={(e) => setSaleDiscountReason(e.target.value)}
                            className="select min-h-9 py-1 text-sm"
                          >
                            <option value="">Reason…</option>
                            {DISCOUNT_REASONS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {belowCostConfirm && (
            <p className="banner-danger mt-3 text-sm">
              {belowCostConfirm.skuCodes.join(', ')} {belowCostConfirm.skuCodes.length > 1 ? 'are' : 'is'} priced below
              cost on this sale — tapping Charge again confirms that's intentional.
            </p>
          )}

          {hasSomethingToCheckOut && (
            <div className="action-bar lg:sticky lg:bottom-4 lg:mt-4 lg:rounded-2xl lg:border lg:border-slate-200 lg:bg-white lg:p-4 lg:shadow-lg lg:backdrop-blur-none dark:lg:border-slate-800 dark:lg:bg-slate-900">
              <div className="mx-auto max-w-2xl lg:mx-0 lg:max-w-none">
                {checkoutError && <p className="banner-danger mb-2">{checkoutError}</p>}
                {!checkoutOpen ? (
                  <div className="flex items-center gap-3">
                    <div className="flex-1">
                      <p className="eyebrow">Total</p>
                      <Money amount={totalPreview} size="hero" />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutOpen(true)
                        setPayments([{ method: 'cash', amountStr: (totalPreview / 100).toFixed(2) }])
                      }}
                      className="btn-primary flex-1 text-lg"
                    >
                      Charge
                    </button>
                    {!resumedOrder && (
                      <button
                        type="button"
                        disabled={parking}
                        onClick={() => void handlePark()}
                        className="btn-secondary"
                      >
                        {parking ? '…' : 'Park'}
                      </button>
                    )}
                  </div>
                ) : (
              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={splitPayment}
                    onChange={(e) => setSplitPayment(e.target.checked)}
                    className="checkbox"
                  />
                  Split payment across methods
                </label>

                {!splitPayment ? (
                  <>
                    <label className="field">
                      Cash tendered (optional — shows change due)
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={cashTendered}
                        onChange={(e) => setCashTendered(e.target.value)}
                        className="input"
                        placeholder={(totalPreview / 100).toFixed(2)}
                      />
                    </label>
                    {cashTendered.trim() !== '' && (
                      <p className="text-muted text-sm">
                        Change due:{' '}
                        {formatCents(cents(Math.max(0, Math.round(Number(cashTendered) * 100) - totalPreview)))}
                      </p>
                    )}
                    <div className="flex gap-2">
                      {PAYMENT_METHODS.map((pm) => (
                        <button
                          key={pm.key}
                          type="button"
                          disabled={charging}
                          onClick={() => void handleChargeSingle(pm.key)}
                          className="btn-primary flex-1"
                        >
                          {pm.label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    {payments.map((p, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <select
                          value={p.method}
                          onChange={(e) => updatePaymentRow(i, { method: e.target.value as PaymentMethod })}
                          className="select min-h-9 py-1 text-sm"
                        >
                          {PAYMENT_METHODS.map((pm) => (
                            <option key={pm.key} value={pm.key}>
                              {pm.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={p.amountStr}
                          onChange={(e) => updatePaymentRow(i, { amountStr: e.target.value })}
                          className="input min-h-9 flex-1 py-1 text-sm"
                          placeholder="0.00"
                        />
                        {payments.length > 1 && (
                          <button type="button" onClick={() => removePaymentRow(i)} className="text-danger text-xs">
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                    <button type="button" onClick={addPaymentRow} className="text-muted text-left text-sm">
                      + Add payment method
                    </button>
                    <p className={paymentsBalanced ? 'text-muted text-sm' : 'text-danger text-sm'}>
                      {formatCents(cents(paymentsSum))} of {formatCents(totalPreview)}
                    </p>
                    <button
                      type="button"
                      disabled={charging || !paymentsBalanced}
                      onClick={() => void handleChargeSplit()}
                      className="btn-primary btn-block"
                    >
                      {charging ? '…' : 'Charge'}
                    </button>
                  </>
                )}

                <button type="button" onClick={() => setCheckoutOpen(false)} className="text-muted text-sm">
                  Back
                </button>
              </div>
            )}
          </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
