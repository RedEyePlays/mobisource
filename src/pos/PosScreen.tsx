import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { collection, doc, getCountFromServer, getDoc, getDocs, query, where } from 'firebase/firestore'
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
import { accessoryCategoryLabel, gradeLabel, sourceFromGrade, modelLabel, partTypeLabel, skuLabel } from '../lib/labels'
import { buildReceiptFromOrder } from './receiptFromOrder'
import Cart from './Cart'
import Receipt from './Receipt'
import type { ReceiptData } from './Receipt'
import PageHeader from '../components/PageHeader'
import { formatMoney } from '../components/Money'
import { IconClose, IconPause, IconScan, IconSearch, IconTag } from '../components/icons'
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

/** Tile name: "iPhone 14 Pro Screen" for a part, the display name for an accessory. */
function tileName(sku: Sku): string {
  if ((sku.kind ?? 'part') === 'accessory') return sku.displayName || skuLabel(sku)
  if (sku.model && sku.partType) return `${modelLabel(sku.model)} ${partTypeLabel(sku.partType)}`
  return skuLabel(sku)
}

/** Tile sub-line: "Grade A · Pull" / "Incell · Aftermarket" / "OEM" for a part, "Accessory" for an accessory. The source comes from the grade (sourceFromGrade); a stored `source` on older SKUs is ignored. */
function tileSub(sku: Sku): string {
  if ((sku.kind ?? 'part') === 'accessory') return 'Accessory'
  if (!sku.grade) return ''
  const grade = gradeLabel(sku.grade)
  const source = sourceFromGrade(sku.grade)
  return source && source !== grade ? `${grade} · ${source}` : grade
}

/** Category pill key for a quick-add SKU: its accessory category, or its part type. */
function tileCategory(sku: Sku): string {
  return (sku.kind ?? 'part') === 'accessory' ? `ACC-${sku.category ?? 'OTHR'}` : (sku.partType ?? 'OTHER')
}

function categoryLabel(key: string): string {
  const label = key.startsWith('ACC-') ? accessoryCategoryLabel(key.slice(4)) : partTypeLabel(key)
  if (/s$/i.test(label) || key === 'ACC-OTHR') return label
  return /[^aeiou]y$/i.test(label) ? `${label.slice(0, -1)}ies` : `${label}s`
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

function ageLabel(days: number): string {
  return days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`
}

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

  const [, setCheckoutOpen] = useState(false)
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
  const parkedRef = useRef<HTMLDivElement>(null)
  // Presentation only: which payment method the segmented control has
  // selected, and the quick-add category pill. Charging still goes through
  // handleChargeSingle(method) / handleChargeSplit exactly as before.
  const [payMethod, setPayMethod] = useState<PaymentMethod>('card')
  const [tileCategoryFilter, setTileCategoryFilter] = useState<string | null>(null)
  const [tileStock, setTileStock] = useState<Record<string, { qty: number; low: boolean; units: boolean }>>({})

  // `/` focuses the scan bar from anywhere on the screen (not while typing elsewhere).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !isTypingTarget(e.target)) {
        e.preventDefault()
        scanInputRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Stock shown on the quick-add tiles (reads only).
  useEffect(() => {
    let cancelled = false
    Promise.all(
      quickAddSkus.map(async (sku) => {
        if (sku.trackingMode === 'bulk') {
          const snap = await getDoc(doc(db, 'bulkStock', sku.skuCode))
          const qty = snap.exists() ? (snap.data().qtyOnHand as number) : 0
          const reorder = snap.exists() ? ((snap.data().reorderPoint as number) ?? 0) : 0
          return [sku.skuCode, { qty, low: qty <= reorder, units: false }] as const
        }
        const count = await getCountFromServer(
          query(collection(db, 'stockItems'), where('skuCode', '==', sku.skuCode), where('status', '==', 'inStock')),
        )
        return [sku.skuCode, { qty: count.data().count, low: false, units: true }] as const
      }),
    )
      .then((entries) => {
        if (!cancelled) setTileStock(Object.fromEntries(entries))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [quickAddSkus])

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
    void loadAllBuyers().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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
    if (!receipt && !picker && !resolving) scanInputRef.current?.focus()
  }, [receipt, picker, cart, resolving])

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

  let taxRatePct: number | null = null
  if (taxRates) {
    try {
      taxRatePct = currentTaxRateBps(taxRates, new Date()) / 100
    } catch {
      taxRatePct = null
    }
  }
  const taxable = (buyer.taxStatus ?? 'taxable') === 'taxable'
  const taxLabel = taxable && taxRatePct != null ? `HST ${taxRatePct}%` : 'Tax'
  const pricingLabel = buyer.type === 'retail' ? 'Retail pricing' : `${buyer.tier} tier`
  const itemCount = resumedOrder
    ? resumedOrder.lines.reduce((sum, line) => sum + line.qty, 0)
    : cart.reduce((sum, line) => sum + line.qty, 0)
  const subtotalShown = resumedOrder ? resumedOrder.subtotal : subtotalPreview
  const taxShown = resumedOrder ? resumedOrder.tax : previewTax
  const chargeDisabled = charging || !hasSomethingToCheckOut || (splitPayment && !paymentsBalanced)
  const buyerNameById = new Map((allBuyers ?? []).map((b) => [b.buyerId, b.name]))

  function charge() {
    if (splitPayment) void handleChargeSplit()
    else void handleChargeSingle(payMethod)
  }

  function toggleSplit() {
    if (!splitPayment) setPayments([{ method: payMethod, amountStr: (totalPreview / 100).toFixed(2) }])
    setSplitPayment(!splitPayment)
  }

  function openBuyerPicker() {
    setBuyerPickerOpen((v) => !v)
    void loadAllBuyers()
  }

  const narrowScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 639px)').matches
  const categories = Array.from(new Set(quickAddSkus.map(tileCategory))).sort()
  const visibleTiles = tileCategoryFilter ? quickAddSkus.filter((s) => tileCategory(s) === tileCategoryFilter) : quickAddSkus
  const paymentOptions = [...PAYMENT_METHODS].sort((x, y) => (x.key === 'card' ? -1 : y.key === 'card' ? 1 : 0))

  return (
    <div className="flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_400px]">
      <PageHeader
        title="Sell"
        action={
          parkedOrders.length > 0 ? (
            <button
              type="button"
              onClick={() => parkedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              className="btn-secondary max-sm:btn-sm"
            >
              <IconPause />
              <span className="hidden sm:inline">Parked ·</span> {parkedOrders.length}
            </button>
          ) : undefined
        }
      />

      {/* Left: scan, categories, quick-add tiles, parked sales */}
      <div className="min-w-0 px-4 pt-3.5 sm:px-6 sm:pt-5 lg:pb-6">
        {parkedMessage && (
          <p className="banner-success mb-3">
            {parkedMessage}{' '}
            <button type="button" className="underline" onClick={() => setParkedMessage('')}>
              Dismiss
            </button>
          </p>
        )}
        {resumeError && <p className="banner-danger mb-3">{resumeError}</p>}

        {resumedOrder ? (
          <div className="banner-info flex flex-wrap items-center justify-between gap-2">
            <span>Resuming a parked sale — its lines are in the cart. Charge it, or cancel it.</span>
            <button
              type="button"
              disabled={cancellingResumed}
              onClick={() => void handleCancelResumed()}
              className="btn-secondary btn-sm"
            >
              {cancellingResumed ? '…' : 'Cancel parked sale'}
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={handleScanSubmit} className="scan-bar max-sm:h-12">
              <span className="text-ink">
                <IconScan size={20} />
              </span>
              <input
                ref={scanInputRef}
                value={scanValue}
                onChange={(e) => setScanValue(e.target.value)}
                placeholder={narrowScreen ? 'Scan or type SKU #' : 'Scan a label or barcode, or type a SKU number…'}
                aria-label="Scan or type a SKU number"
                autoFocus
                readOnly={resolving}
                className="max-sm:text-[14px]"
              />
              {resolving ? (
                <span className="spinner" />
              ) : (
                <span className="hidden items-center gap-1.5 text-[12px] whitespace-nowrap text-ink-3 sm:flex">
                  <kbd className="kbd">/</kbd> to focus
                </span>
              )}
            </form>

            {scanError && <p className="banner-danger mt-2">{scanError}</p>}

            {picker && (
              <div className="panel mt-3 p-3">
                <p className="mb-2">
                  More than one <span className="mono">{picker.sku.skuNumber ? `#${picker.sku.skuNumber}` : picker.sku.skuCode}</span>{' '}
                  {tileName(picker.sku)} in stock — pick the unit:
                </p>
                <div className="flex flex-wrap gap-2">
                  {picker.items.map((item) => (
                    <button
                      key={item.itemId}
                      type="button"
                      onClick={() => {
                        addItem(item, picker.sku)
                        setPicker(null)
                      }}
                      className="btn-secondary"
                    >
                      <span className="grade">{item.grade}</span>
                      <span className="mono">{item.location ? `${item.itemId} · ${item.location}` : item.itemId}</span>
                    </button>
                  ))}
                  <button type="button" onClick={() => setPicker(null)} className="btn-ghost">
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {quickAddSkus.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setTileCategoryFilter(null)}
                    className={tileCategoryFilter == null ? 'chip-on' : 'chip-off'}
                  >
                    Quick add
                  </button>
                  {categories.map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTileCategoryFilter(key)}
                      className={tileCategoryFilter === key ? 'chip-on' : 'chip-off'}
                    >
                      {categoryLabel(key)}
                    </button>
                  ))}
                </>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                className={`ml-auto shrink-0 gap-1 ${searchOpen ? 'chip-on' : 'chip-off'}`}
              >
                <IconSearch size={14} />
                Search
              </button>
            </div>

            {searchOpen && (
              <div className="panel mb-3 p-3">
                <input
                  value={searchQuery}
                  onChange={(e) => void handleSearchChange(e.target.value)}
                  placeholder="Search by SKU code, number, or name"
                  autoFocus
                  className="input"
                />
                {searchResults.length > 0 && (
                  <div className="mt-2 flex max-h-56 flex-col overflow-y-auto">
                    {searchResults.map((sku) => (
                      <button
                        key={sku.skuCode}
                        type="button"
                        onClick={() => void handleSearchPick(sku)}
                        className="flex items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-panel-2"
                      >
                        <span className="mono w-14 shrink-0">#{sku.skuNumber ?? '—'}</span>
                        <span className="min-w-0 flex-1 truncate">{tileName(sku)}</span>
                        <span className="text-[12px] text-ink-3">{tileSub(sku)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {visibleTiles.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
                {visibleTiles.map((sku) => {
                  const stock = tileStock[sku.skuCode]
                  return (
                    <button
                      key={sku.skuCode}
                      type="button"
                      onClick={() => void handleQuickAdd(sku)}
                      className="tile max-sm:min-h-[92px]"
                    >
                      <span className="tile-no">{sku.skuNumber ? `#${sku.skuNumber}` : sku.skuCode}</span>
                      <span className="tile-name">{tileName(sku)}</span>
                      <span className="tile-sub max-sm:hidden">{tileSub(sku)}</span>
                      <span className="tile-foot">
                        <span className="tile-price">{formatMoney(resolveLinePrice({ sku, buyer, qty: 1 }))}</span>
                        {stock && (
                          <span className={stock.low ? 'tile-stock-low' : 'tile-stock'}>
                            {stock.low ? `${stock.qty} left` : stock.units ? `${stock.qty} unit${stock.qty === 1 ? '' : 's'}` : stock.qty}
                            {!stock.low && !stock.units && <span className="max-sm:hidden"> in stock</span>}
                          </span>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {parkedOrders.length > 0 && (
              <div ref={parkedRef}>
                <h4 className="eyebrow mt-5 mb-2.5">Parked sales</h4>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {parkedOrders.map((order) => {
                    const items = order.lines.reduce((sum, line) => sum + line.qty, 0)
                    const age = parkedAgeDays(order)
                    const name =
                      walkInBuyer && order.buyerId === walkInBuyer.buyerId
                        ? 'Walk-in'
                        : (buyerNameById.get(order.buyerId) ?? 'Buyer')
                    return (
                      <div key={order.orderId} className="panel flex items-center gap-3 rounded-[10px] px-3 py-2.5">
                        <span className="att-icon bg-brand-soft text-brand-text">
                          <IconPause />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{name}</span>
                          <span className={`block truncate text-[12px] ${age >= 7 ? 'text-danger' : 'text-ink-3'}`}>
                            {items} item{items === 1 ? '' : 's'} · {ageLabel(age)}
                          </span>
                        </span>
                        <span className="font-semibold tabular-nums">{formatCents(order.total)}</span>
                        <span className="flex shrink-0 items-center gap-0.5">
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
                            className="overflow-menu-trigger"
                            aria-label="Cancel parked sale"
                            title="Cancel parked sale"
                          >
                            {cancellingParkedId === order.orderId ? '…' : <IconClose size={14} />}
                          </button>
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* Phone/tablet: the cart sits inline, under the tiles */}
        <div className="mt-5 mb-2.5 flex items-center justify-between lg:hidden">
          <h4 className="eyebrow">
            Cart · {itemCount} item{itemCount === 1 ? '' : 's'}
          </h4>
          <button type="button" onClick={openBuyerPicker} className="btn-ghost btn-sm">
            {buyer.name}
          </button>
        </div>
      </div>

      {/* Cart: a full-height 400px column on desktop, an inline panel below it */}
      <aside className="mx-4 mb-[150px] flex flex-col overflow-hidden rounded-panel border border-line bg-panel sm:mx-6 sm:mb-[92px] lg:sticky lg:top-[56px] lg:m-0 lg:h-[calc(100vh-56px)] lg:rounded-none lg:border-0 lg:border-l">
        <div className="hidden items-center gap-2.5 border-b border-line-2 px-[18px] py-3.5 lg:flex">
          <span className="avatar border border-line bg-panel-2 text-ink-2">{buyer.name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <b className="block truncate font-semibold">{buyer.name}</b>
            <small className="block text-[12px] text-ink-3">
              {pricingLabel} · {taxLabel}
            </small>
          </span>
          <button type="button" onClick={openBuyerPicker} className="btn-secondary btn-sm">
            Change
          </button>
        </div>

        {buyerPickerOpen && (
          <div className="flex flex-col gap-2 border-b border-line-2 px-[18px] py-3">
            <input
              value={buyerQuery}
              onChange={(e) => setBuyerQuery(e.target.value)}
              placeholder="Search buyers"
              className="input"
              autoFocus
            />
            <div className="flex max-h-44 flex-col overflow-y-auto">
              {walkInBuyer && (
                <button
                  type="button"
                  onClick={() => selectBuyer(walkInBuyer)}
                  className="rounded-md px-2 py-1.5 text-left hover:bg-panel-2"
                >
                  Walk-in <span className="text-ink-3">· retail</span>
                </button>
              )}
              {(allBuyers ?? [])
                .filter((b) => walkInBuyer == null || b.buyerId !== walkInBuyer.buyerId)
                .filter((b) => b.name.toLowerCase().includes(buyerQuery.trim().toLowerCase()))
                .slice(0, 20)
                .map((b) => (
                  <button
                    type="button"
                    key={b.buyerId}
                    onClick={() => selectBuyer(b)}
                    className="rounded-md px-2 py-1.5 text-left hover:bg-panel-2"
                  >
                    {b.name} <span className="text-ink-3">· {b.tier}</span>
                  </button>
                ))}
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {resumedOrder ? (
            resumedOrder.lines.map((line, i) => (
              <div key={`${line.skuCode}-${i}`} className="cart-line">
                <div className="truncate font-medium">{line.skuCode}</div>
                <div className="row-span-2 text-right font-semibold tabular-nums">
                  {formatCents(cents(line.unitPrice * line.qty))}
                  {line.qty > 1 && (
                    <span className="block text-[12px] font-normal text-ink-3">{formatCents(line.unitPrice)} ea</span>
                  )}
                </div>
                <div className="text-[12px] text-ink-3">Qty {line.qty}</div>
              </div>
            ))
          ) : (
            <Cart lines={cart} buyer={buyer} onRemove={removeLine} onQtyChange={changeQty} />
          )}

          {discountOpen && cart.length > 0 && !resumedOrder && (
            <div className="flex flex-col gap-3 border-b border-line-2 px-[18px] py-3">
              <p className="section-title">Line price overrides</p>
              {cart.map((line) => {
                const key = cartLineKey(line)
                const override = lineOverrides[key]
                return (
                  <div key={key} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{tileName(line.sku)}</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="New price"
                      value={override?.unitPriceStr ?? ''}
                      onChange={(e) => setLineOverride(key, { unitPriceStr: e.target.value })}
                      className="input w-24"
                    />
                    {override && override.unitPriceStr.trim() !== '' && (
                      <>
                        <select
                          value={override.reason}
                          onChange={(e) => setLineOverride(key, { reason: e.target.value })}
                          className="select w-auto"
                        >
                          <option value="">Reason…</option>
                          {DISCOUNT_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <button type="button" onClick={() => clearLineOverride(key)} className="btn-ghost btn-sm">
                          Clear
                        </button>
                      </>
                    )}
                  </div>
                )
              })}

              <p className="section-title">Whole-sale discount</p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={saleDiscountType}
                  onChange={(e) => setSaleDiscountType(e.target.value as 'amount' | 'percent')}
                  className="select w-auto"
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
                  className="input w-24"
                  placeholder={saleDiscountType === 'amount' ? '10.00' : '10'}
                />
                {saleDiscountValue.trim() !== '' && (
                  <select
                    value={saleDiscountReason}
                    onChange={(e) => setSaleDiscountReason(e.target.value)}
                    className="select w-auto"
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
        </div>

        {/* Totals, payment and Charge — pinned to the bottom of the cart column */}
        <div className="border-t border-line bg-panel-2 px-[18px] py-3.5">
          <div className="flex justify-between py-[3px] text-ink-2">
            <span>
              Subtotal · {itemCount} item{itemCount === 1 ? '' : 's'}
            </span>
            <span className="tabular-nums">{formatMoney(subtotalShown)}</span>
          </div>
          {!resumedOrder && saleDiscountPreview > 0 && (
            <div className="flex justify-between py-[3px] font-medium text-ok-ink">
              <span>Discount{saleDiscountReason ? ` · ${saleDiscountReason}` : ''}</span>
              <span className="tabular-nums">−{formatMoney(cents(saleDiscountPreview))}</span>
            </div>
          )}
          <div className="flex justify-between py-[3px] text-ink-2">
            <span>{taxLabel}</span>
            <span className="tabular-nums">{formatMoney(taxShown)}</span>
          </div>
          <div className="mt-2 hidden border-t border-dashed border-line pt-2.5 font-semibold lg:block">Total</div>
          <div className="num-total mt-0.5 mb-3 hidden text-right lg:block">{formatMoney(totalPreview)}</div>
          <p className="mt-1 mb-2.5 text-[11.5px] text-ink-3 lg:hidden">Prices are an estimate until checkout.</p>

          {belowCostConfirm && (
            <p className="banner-danger mb-2">
              {belowCostConfirm.skuCodes.join(', ')} {belowCostConfirm.skuCodes.length > 1 ? 'are' : 'is'} priced below
              cost on this sale — tapping Charge again confirms that's intentional.
            </p>
          )}
          {checkoutError && <p className="banner-danger mb-2">{checkoutError}</p>}

          {!splitPayment ? (
            <>
              <div className="mb-2.5 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Payment method">
                {paymentOptions.map((pm) => (
                  <button
                    key={pm.key}
                    type="button"
                    role="radio"
                    aria-checked={payMethod === pm.key}
                    onClick={() => setPayMethod(pm.key)}
                    className={payMethod === pm.key ? 'pay-option-on' : 'pay-option'}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>
              {payMethod === 'cash' && (
                <div className="mb-2.5 flex items-center gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    className="input flex-1"
                    placeholder={`Cash tendered · ${(totalPreview / 100).toFixed(2)}`}
                    aria-label="Cash tendered (optional — shows change due)"
                  />
                  {cashTendered.trim() !== '' && (
                    <span className="shrink-0 text-ink-2">
                      Change{' '}
                      <b className="tabular-nums">
                        {formatCents(cents(Math.max(0, Math.round(Number(cashTendered) * 100) - totalPreview)))}
                      </b>
                    </span>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="mb-2.5 flex flex-col gap-2">
              {payments.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <select
                    value={p.method}
                    onChange={(e) => updatePaymentRow(i, { method: e.target.value as PaymentMethod })}
                    className="select w-auto"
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
                    className="input flex-1"
                    placeholder="0.00"
                  />
                  {payments.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removePaymentRow(i)}
                      className="overflow-menu-trigger"
                      aria-label="Remove payment"
                    >
                      <IconClose size={14} />
                    </button>
                  )}
                </div>
              ))}
              <div className="flex items-center justify-between">
                <button type="button" onClick={addPaymentRow} className="btn-ghost btn-sm -ml-2">
                  + Add payment method
                </button>
                <span className={`tabular-nums ${paymentsBalanced ? 'text-ink-3' : 'text-danger'}`}>
                  {formatCents(cents(paymentsSum))} of {formatCents(totalPreview)}
                </span>
              </div>
            </div>
          )}

          <button type="button" disabled={chargeDisabled} onClick={charge} className="charge-btn hidden lg:flex">
            {charging ? 'Charging…' : `Charge ${formatMoney(totalPreview)}`}
          </button>

          <div className="mt-2.5 flex justify-between">
            <button
              type="button"
              disabled={cart.length === 0 || resumedOrder != null}
              onClick={() => setDiscountOpen((v) => !v)}
              className="btn-ghost btn-sm"
            >
              <IconTag />
              Discount
            </button>
            <button type="button" disabled={!hasSomethingToCheckOut} onClick={toggleSplit} className="btn-ghost btn-sm">
              {splitPayment ? 'Single payment' : 'Split payment'}
            </button>
            {!resumedOrder && (
              <button
                type="button"
                disabled={parking || cart.length === 0}
                onClick={() => void handlePark()}
                className="btn-ghost btn-sm"
              >
                <IconPause />
                {parking ? '…' : 'Park'}
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Below desktop: total + Charge pinned above the tab bar */}
      <div className="fixed inset-x-0 bottom-[58px] z-10 border-t border-line bg-panel px-4 pt-2.5 pb-2 sm:bottom-0 sm:left-[232px] lg:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <small className="block text-[12px] text-ink-3">Total{taxable ? ' incl. HST' : ''}</small>
            <b className="text-[22px] font-bold tracking-[-0.02em] tabular-nums">{formatMoney(totalPreview)}</b>
          </div>
          <button type="button" disabled={chargeDisabled} onClick={charge} className="charge-btn h-12 w-[170px] text-[15px]">
            {charging ? '…' : 'Charge'}
          </button>
        </div>
      </div>
    </div>
  )
}
