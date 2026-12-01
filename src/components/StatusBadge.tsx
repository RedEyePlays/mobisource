import {
  buyerTaxStatusLabel,
  donorStatusLabel,
  receiptShippingStatusLabel,
  salesOrderStatusLabel,
  stockItemStatusLabel,
} from '../lib/labels'
import type { BuyerTaxStatus, DonorStatus, ReceiptShippingStatus, SalesOrderStatus, StockItemStatus } from '../types'

type Tone = 'green' | 'amber' | 'red' | 'blue' | 'indigo' | 'slate'

const STOCK_ITEM_TONE: Record<StockItemStatus, Tone> = {
  inStock: 'green',
  reserved: 'blue',
  sold: 'indigo',
  scrapped: 'slate',
  returned: 'amber',
}

const DONOR_TONE: Record<DonorStatus, Tone> = {
  intact: 'green',
  tornDown: 'slate',
  resoldWhole: 'blue',
}

const SALES_ORDER_TONE: Record<SalesOrderStatus, Tone> = {
  quoted: 'amber',
  confirmed: 'blue',
  shipped: 'indigo',
  paid: 'green',
  cancelled: 'slate',
}

const BUYER_TAX_TONE: Record<BuyerTaxStatus, Tone> = {
  taxable: 'slate',
  exempt: 'amber',
  zeroRated: 'amber',
}

const RECEIPT_SHIPPING_TONE: Record<ReceiptShippingStatus, Tone> = {
  included: 'green',
  pending: 'amber',
  applied: 'blue',
}

function Badge({ tone, label }: { tone: Tone; label: string }) {
  return <span className={`badge badge-${tone}`}>{label}</span>
}

export function StockItemStatusBadge({ status }: { status: StockItemStatus }) {
  return <Badge tone={STOCK_ITEM_TONE[status] ?? 'slate'} label={stockItemStatusLabel(status)} />
}

export function DonorStatusBadge({ status }: { status: DonorStatus }) {
  return <Badge tone={DONOR_TONE[status] ?? 'slate'} label={donorStatusLabel(status)} />
}

export function SalesOrderStatusBadge({ status }: { status: SalesOrderStatus }) {
  return <Badge tone={SALES_ORDER_TONE[status] ?? 'slate'} label={salesOrderStatusLabel(status)} />
}

export function BuyerTaxStatusBadge({ status }: { status: BuyerTaxStatus }) {
  return <Badge tone={BUYER_TAX_TONE[status] ?? 'slate'} label={buyerTaxStatusLabel(status)} />
}

export function ReceiptShippingStatusBadge({ status }: { status: ReceiptShippingStatus }) {
  return <Badge tone={RECEIPT_SHIPPING_TONE[status] ?? 'slate'} label={receiptShippingStatusLabel(status)} />
}

/** For an active/inactive boolean flag (suppliers, SKUs) — same pill shape. */
export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? 'green' : 'slate'} label={active ? 'Active' : 'Inactive'} />
}
