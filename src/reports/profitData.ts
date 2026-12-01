import { collection, collectionGroup, doc, documentId, getDoc, getDocs, query, where } from 'firebase/firestore'
import type { QueryConstraint, QuerySnapshot } from 'firebase/firestore'
import { db } from '../firebase'
import { cents } from '../types'
import type {
  Buyer,
  Cents,
  Donor,
  DonorCosts,
  OrderCost,
  PhoneBatch,
  Return,
  SalesConfig,
  SalesOrder,
  SalesOrderLineCosts,
  Sku,
  StockItem,
  StockItemCosts,
  Supplier,
} from '../types'
import { REALIZED_STATUSES } from './profit'
import type {
  BuyerInput,
  DateRange,
  OrderCostInput,
  OrderInput,
  PartInput,
  PhoneInput,
  ReturnInput,
  SkuTypeInput,
} from './profit'

// docs/SCHEMA.md §23 — what each Profit view reads, and where a date
// filter narrows the query rather than filtering in memory:
//   phone views (supplier/batch/phone/model×grade): donors by purchaseDate;
//     their donorCosts, stockItems and stockItemCosts by id/donorId in
//     chunks of 30. Orders, line costs, order costs and returns are loaded
//     whole — a phone bought in March can sell a part in November, so its
//     sales can't be found by date.
//   local vs export: salesOrders by confirmedAt; line costs by order id.
// Fine at today's volume. Past tens of thousands of parts, the per-phone
// rows want a server-side rollup (a scheduled/triggered function writing
// one summary doc per phone, recomputed when a part's order, return or
// cost changes) so a report reads hundreds of docs, not every order.

const IN_CHUNK = 30

function chunks<T>(xs: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += IN_CHUNK) out.push(xs.slice(i, i + IN_CHUNK))
  return out
}

async function byIds(name: string, ids: string[]): Promise<QuerySnapshot['docs']> {
  const snaps = await Promise.all(
    chunks(ids).map((ids) => getDocs(query(collection(db, name), where(documentId(), 'in', ids)))),
  )
  return snaps.flatMap((s) => s.docs)
}

async function byField(name: string, field: string, values: string[]): Promise<QuerySnapshot['docs']> {
  const snaps = await Promise.all(
    chunks(values).map((vs) => getDocs(query(collection(db, name), where(field, 'in', vs)))),
  )
  return snaps.flatMap((s) => s.docs)
}

function dateConstraints(field: string, range: DateRange): QueryConstraint[] {
  const out: QueryConstraint[] = []
  if (range.from) out.push(where(field, '>=', range.from))
  if (range.to) out.push(where(field, '<=', range.to))
  return out
}

function isFiltered(range: DateRange) {
  return range.from != null || range.to != null
}

export interface ProfitLookups {
  supplierNameById: Map<string, string>
  batchLabelById: Map<string, string>
  buyers: BuyerInput[]
  skus: SkuTypeInput[]
  labourPerPhone: Cents
}

export interface SalesData {
  orders: OrderInput[]
  returns: ReturnInput[]
  costs: OrderCostInput[]
}

export interface PhoneData extends SalesData {
  phones: PhoneInput[]
  parts: PartInput[]
}

async function loadSales(ordersSnapDocs: QuerySnapshot['docs'], lineCostDocs: QuerySnapshot['docs']): Promise<SalesData> {
  const lineCostsById = new Map(lineCostDocs.map((d) => [d.id, (d.data() as SalesOrderLineCosts).lineCosts]))
  const orders: OrderInput[] = ordersSnapDocs
    .map((d) => d.data() as SalesOrder)
    .filter((o) => REALIZED_STATUSES.includes(o.status))
    .map((o) => {
      const lineCosts = lineCostsById.get(o.orderId) ?? []
      return {
        orderId: o.orderId,
        buyerId: o.buyerId,
        status: o.status,
        confirmedAt: o.confirmedAt?.toDate() ?? null,
        buyerCountry: o.buyerCountry,
        lines: o.lines.map((line, i) => ({
          itemId: line.itemId,
          skuCode: line.skuCode,
          qty: line.qty,
          unitPrice: line.unitPrice,
          unitCost: lineCosts[i] ?? cents(0),
        })),
      }
    })
  const orderIds = new Set(orders.map((o) => o.orderId))
  const [returnsSnap, costsSnap] = await Promise.all([
    getDocs(collection(db, 'returns')),
    getDocs(collectionGroup(db, 'costs')),
  ])
  const returns: ReturnInput[] = returnsSnap.docs
    .map((d) => d.data() as Return)
    .filter((r) => orderIds.has(r.orderId))
    .map((r) => ({
      orderId: r.orderId,
      lines: r.lines.map((l) => ({
        skuCode: l.skuCode,
        itemId: l.itemId,
        qty: l.qty,
        disposition: l.disposition,
        unitPrice: l.unitPrice,
      })),
    }))
  const costs: OrderCostInput[] = costsSnap.docs
    .map((d) => d.data() as OrderCost)
    .filter((c) => orderIds.has(c.orderId))
    .map((c) => ({ orderId: c.orderId, amountCAD: c.amountCAD }))
  return { orders, returns, costs }
}

export async function loadLookups(): Promise<ProfitLookups> {
  const [suppliersSnap, batchesSnap, buyersSnap, skusSnap, salesConfigSnap] = await Promise.all([
    getDocs(collection(db, 'suppliers')),
    getDocs(collection(db, 'phoneBatches')),
    getDocs(collection(db, 'buyers')),
    getDocs(collection(db, 'skus')),
    getDoc(doc(db, 'config', 'sales')),
  ])
  const supplierNameById = new Map(suppliersSnap.docs.map((d) => [d.id, (d.data() as Supplier).name]))
  const batchLabelById = new Map(
    batchesSnap.docs.map((d) => {
      const b = d.data() as PhoneBatch
      return [d.id, `${b.supplierName} · ${b.purchaseDate.toDate().toISOString().slice(0, 10)}`]
    }),
  )
  const buyers: BuyerInput[] = buyersSnap.docs.map((d) => {
    const b = d.data() as Buyer
    return { buyerId: d.id, name: b.name, country: b.country }
  })
  const skus: SkuTypeInput[] = skusSnap.docs.map((d) => {
    const s = d.data() as Sku
    return { skuCode: s.skuCode, kind: s.kind, partType: s.partType, category: s.category }
  })
  const labourPerPhone = salesConfigSnap.exists()
    ? ((salesConfigSnap.data() as SalesConfig).teardownLabourPerPhone ?? cents(0))
    : cents(0)
  return { supplierNameById, batchLabelById, buyers, skus, labourPerPhone }
}

/** Everything the phone-based views need, donors narrowed by purchase date. */
export async function loadPhoneData(purchaseRange: DateRange): Promise<PhoneData> {
  const filtered = isFiltered(purchaseRange)
  const donorsSnap = await getDocs(query(collection(db, 'donors'), ...dateConstraints('purchaseDate', purchaseRange)))
  const donorIds = donorsSnap.docs.map((d) => d.id)

  const [donorCostDocs, itemDocs, ordersSnap, lineCostsSnap] = await Promise.all([
    filtered ? byIds('donorCosts', donorIds) : getDocs(collection(db, 'donorCosts')).then((s) => s.docs),
    filtered ? byField('stockItems', 'donorId', donorIds) : getDocs(collection(db, 'stockItems')).then((s) => s.docs),
    getDocs(collection(db, 'salesOrders')),
    getDocs(collection(db, 'salesOrderLineCosts')),
  ])
  const itemIds = itemDocs.map((d) => d.id)
  const itemCostDocs = filtered
    ? await byIds('stockItemCosts', itemIds)
    : (await getDocs(collection(db, 'stockItemCosts'))).docs

  const costsByDonor = new Map(donorCostDocs.map((d) => [d.id, d.data() as DonorCosts]))
  const allocatedByItem = new Map(itemCostDocs.map((d) => [d.id, (d.data() as StockItemCosts).allocatedCost]))

  const phones: PhoneInput[] = donorsSnap.docs.map((d) => {
    const donor = d.data() as Donor
    const costs = costsByDonor.get(d.id)
    return {
      donorId: d.id,
      model: donor.model,
      condition: donor.condition,
      status: donor.status,
      purchaseDate: donor.purchaseDate.toDate(),
      source: donor.source,
      supplierId: donor.supplierId ?? '',
      batchId: donor.batchId ?? '',
      purchaseCost: costs?.purchaseCost ?? cents(0),
      resoldPrice: costs?.resoldPrice ?? null,
    }
  })
  const parts: PartInput[] = itemDocs
    .map((d) => d.data() as StockItem)
    .filter((i) => i.donorId)
    .map((i) => ({
      itemId: i.itemId,
      donorId: i.donorId,
      skuCode: i.skuCode,
      status: i.status,
      allocatedCost: allocatedByItem.get(i.itemId) ?? cents(0),
    }))

  const sales = await loadSales(ordersSnap.docs, lineCostsSnap.docs)
  return { phones, parts, ...sales }
}

/** Sales for Local vs export, narrowed by confirmedAt. Phone part ids come along so phone-derived revenue can be shown. */
export async function loadSaleData(saleRange: DateRange): Promise<SalesData & { phonePartIds: Set<string> }> {
  const ordersSnap = await getDocs(query(collection(db, 'salesOrders'), ...dateConstraints('confirmedAt', saleRange)))
  const orderIds = ordersSnap.docs.map((d) => d.id)
  const [lineCostDocs, phonePartsSnap] = await Promise.all([
    isFiltered(saleRange) ? byIds('salesOrderLineCosts', orderIds) : getDocs(collection(db, 'salesOrderLineCosts')).then((s) => s.docs),
    getDocs(query(collection(db, 'stockItems'), where('donorId', '!=', null))),
  ])
  const sales = await loadSales(ordersSnap.docs, lineCostDocs)
  return { ...sales, phonePartIds: new Set(phonePartsSnap.docs.map((d) => d.id)) }
}
