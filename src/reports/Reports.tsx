import { useEffect, useMemo, useState } from 'react'
import { collection, collectionGroup, getDocs } from 'firebase/firestore'
import { db } from '../firebase'
import type {
  BulkReceipt,
  Buyer,
  Cents,
  Donor,
  DonorCosts,
  Expense,
  OrderCost,
  Return,
  SalesOrder,
  SalesOrderLineCosts,
  Sku,
  StockItem,
  StockItemCosts,
  StockMovement,
} from '../types'
import { netCostSharesByLine } from './aggregations'
import type { OrderLineForCostShare } from './aggregations'
import DonorRoiReport from './DonorRoiReport'
import MarginReport from './MarginReport'
import YieldReport from './YieldReport'
import AgingReportView from './AgingReportView'
import BuyerRevenueReport from './BuyerRevenueReport'
import AdjustmentsReport from './AdjustmentsReport'
import SalesSummaryReport from './SalesSummaryReport'
import HstRemittanceReport from './HstRemittanceReport'
import PageHeader from '../components/PageHeader'
import ProfitReports, { PROFIT_TABS } from './ProfitReports'
import type { ProfitTab } from './ProfitReports'

type ReportTab =
  | 'donorRoi'
  | 'margin'
  | 'yield'
  | 'aging'
  | 'buyerRevenue'
  | 'adjustments'
  | 'salesSummary'
  | 'hstRemittance'

const TABS: { key: ReportTab; label: string }[] = [
  { key: 'donorRoi', label: 'Donor ROI by model' },
  { key: 'margin', label: 'Margin per SKU' },
  { key: 'yield', label: 'Yield rate' },
  { key: 'aging', label: 'Aging' },
  { key: 'buyerRevenue', label: 'Buyer revenue' },
  { key: 'adjustments', label: 'Adjustments' },
  { key: 'salesSummary', label: 'Sales summary' },
  { key: 'hstRemittance', label: 'HST remittance' },
]

export default function Reports() {
  const [tab, setTab] = useState<ReportTab>('donorRoi')
  // docs/SCHEMA.md §23 — the Profit group opens first; the older tabs'
  // whole-collection load below only runs once one of them is opened.
  const [profitTab, setProfitTab] = useState<ProfitTab | null>('supplier')
  const [legacyRequested, setLegacyRequested] = useState(false)
  const [donors, setDonors] = useState<(Donor & { purchaseCost: Cents })[]>([])
  const [stockItems, setStockItems] = useState<(StockItem & { allocatedCost: Cents })[]>([])
  const [skus, setSkus] = useState<Sku[]>([])
  const [salesOrders, setSalesOrders] = useState<(SalesOrder & { lines: OrderLineForCostShare[] })[]>([])
  const [buyers, setBuyers] = useState<Buyer[]>([])
  const [movements, setMovements] = useState<StockMovement[]>([])
  const [bulkReceipts, setBulkReceipts] = useState<BulkReceipt[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [orderCosts, setOrderCosts] = useState<OrderCost[]>([])
  const [returns, setReturns] = useState<Return[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  const now = useMemo(() => new Date(), [refreshKey])
  const netCostShareByLine = useMemo(
    () => netCostSharesByLine(salesOrders, orderCosts),
    [salesOrders, orderCosts],
  )

  useEffect(() => {
    if (profitTab == null) setLegacyRequested(true)
  }, [profitTab])

  useEffect(() => {
    if (!legacyRequested) return
    let cancelled = false

    async function load() {
      setLoading(true)
      const [
        donorsSnap,
        donorCostsSnap,
        itemsSnap,
        itemCostsSnap,
        skusSnap,
        ordersSnap,
        lineCostsSnap,
        buyersSnap,
        movementsSnap,
        receiptsSnap,
        expensesSnap,
        orderCostsSnap,
        returnsSnap,
      ] = await Promise.all([
        getDocs(collection(db, 'donors')),
        getDocs(collection(db, 'donorCosts')),
        getDocs(collection(db, 'stockItems')),
        getDocs(collection(db, 'stockItemCosts')),
        getDocs(collection(db, 'skus')),
        getDocs(collection(db, 'salesOrders')),
        getDocs(collection(db, 'salesOrderLineCosts')),
        getDocs(collection(db, 'buyers')),
        getDocs(collection(db, 'stockMovements')),
        getDocs(collection(db, 'bulkReceipts')),
        getDocs(collection(db, 'expenses')),
        getDocs(collectionGroup(db, 'costs')),
        getDocs(collection(db, 'returns')),
      ])
      if (cancelled) return

      // docs/SCHEMA.md §22 — purchaseCost/allocatedCost/unitCost moved off
      // these public docs to sibling manager+-only collections; this
      // screen (manager+ only) joins them back in here, once, for every
      // report tab below rather than each tab re-deriving its own join.
      const purchaseCostByDonorId = new Map(
        donorCostsSnap.docs.map((d) => [d.id, (d.data() as DonorCosts).purchaseCost]),
      )
      const allocatedCostByItemId = new Map(
        itemCostsSnap.docs.map((d) => [d.id, (d.data() as StockItemCosts).allocatedCost]),
      )
      const lineCostsByOrderId = new Map(
        lineCostsSnap.docs.map((d) => [d.id, (d.data() as SalesOrderLineCosts).lineCosts]),
      )

      setDonors(
        donorsSnap.docs.map(
          (d) => ({ id: d.id, ...d.data(), purchaseCost: purchaseCostByDonorId.get(d.id) ?? (0 as Cents) }) as Donor & {
            purchaseCost: Cents
          },
        ),
      )
      setStockItems(
        itemsSnap.docs.map(
          (d) =>
            ({ id: d.id, ...d.data(), allocatedCost: allocatedCostByItemId.get(d.id) ?? (0 as Cents) }) as StockItem & {
              allocatedCost: Cents
            },
        ),
      )
      setSkus(skusSnap.docs.map((d) => d.data() as Sku))
      setSalesOrders(
        ordersSnap.docs.map((d) => {
          const order = d.data() as SalesOrder
          const lineCosts = lineCostsByOrderId.get(order.orderId) ?? []
          return { ...order, lines: order.lines.map((line, i) => ({ ...line, unitCost: lineCosts[i] ?? (0 as Cents) })) }
        }),
      )
      setBuyers(buyersSnap.docs.map((d) => d.data() as Buyer))
      setMovements(movementsSnap.docs.map((d) => d.data() as StockMovement))
      setBulkReceipts(receiptsSnap.docs.map((d) => d.data() as BulkReceipt))
      setExpenses(expensesSnap.docs.map((d) => d.data() as Expense))
      setOrderCosts(orderCostsSnap.docs.map((d) => d.data() as OrderCost))
      setReturns(returnsSnap.docs.map((d) => d.data() as Return))
      setLoading(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey, legacyRequested])

  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title="Reports"
        action={
          <button onClick={() => setRefreshKey((k) => k + 1)} className="btn-secondary btn-sm">
            Refresh
          </button>
        }
      />

      <div className="mb-4 flex flex-col gap-2">
        <div className="overflow-x-auto">
          <div className="flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
            <span className="eyebrow shrink-0">Profit</span>
            {PROFIT_TABS.map((t) => (
              <button key={t.key} onClick={() => setProfitTab(t.key)} className={profitTab === t.key ? 'tab-link-on' : 'tab-link-off'}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <div className="flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
            <span className="eyebrow shrink-0">Other</span>
            {TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => {
                  setProfitTab(null)
                  setTab(t.key)
                }}
                className={profitTab == null && tab === t.key ? 'tab-link-on' : 'tab-link-off'}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {profitTab != null ? (
        <ProfitReports key={refreshKey} tab={profitTab} />
      ) : loading ? (
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      ) : (
        <>
          {tab === 'donorRoi' && <DonorRoiReport donors={donors} stockItems={stockItems} />}
          {tab === 'margin' && (
            <MarginReport
              stockItems={stockItems}
              salesOrders={salesOrders}
              returns={returns}
              skus={skus}
              netCostShareByLine={netCostShareByLine}
            />
          )}
          {tab === 'yield' && <YieldReport stockItems={stockItems} skus={skus} />}
          {tab === 'aging' && <AgingReportView stockItems={stockItems} now={now} />}
          {tab === 'buyerRevenue' && <BuyerRevenueReport salesOrders={salesOrders} buyers={buyers} />}
          {tab === 'adjustments' && <AdjustmentsReport movements={movements} />}
          {tab === 'salesSummary' && <SalesSummaryReport salesOrders={salesOrders} />}
          {tab === 'hstRemittance' && (
            <HstRemittanceReport salesOrders={salesOrders} bulkReceipts={bulkReceipts} expenses={expenses} />
          )}
        </>
      )}
    </div>
  )
}
