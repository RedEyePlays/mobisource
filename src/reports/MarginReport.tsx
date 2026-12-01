import '../styles/screens.css'
import { useMemo, useState } from 'react'
import { bulkMarginBySku, marginBySku } from './aggregations'
import type { SalesOrderForBulkMargin } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { skuLabel } from '../lib/labels'
import type { Cents, Return, SkuKind, StockItem, Sku } from '../types'

type SkuMarginRow = ReturnType<typeof marginBySku>[number]

/** docs/SCHEMA.md §22 — allocatedCost lives in stockItemCosts, not on the public StockItem doc; Reports.tsx joins the two before passing items here. */
type StockItemWithCost = StockItem & { allocatedCost: Cents }

function formatPct(pct: number | null) {
  return pct == null ? '—' : `${(pct * 100).toFixed(1)}%`
}

export default function MarginReport({
  stockItems,
  salesOrders,
  returns,
  skus,
  netCostShareByLine,
}: {
  stockItems: StockItemWithCost[]
  /** Confirmed/shipped/paid orders — bulkMarginBySku's own revenue/cost basis for bulk SKUs. */
  salesOrders: SalesOrderForBulkMargin[]
  returns: Return[]
  skus: Sku[]
  /** docs/SCHEMA.md §20 — each line's share of its order's sale costs, serialized and bulk alike. Omit to render without the net margin column's values (shows '—'), e.g. before order costs are wired up. */
  netCostShareByLine?: Map<string, Cents>
}) {
  const [kindFilter, setKindFilter] = useState<SkuKind | 'all'>('all')

  const skuByCode = useMemo(() => new Map(skus.map((sku) => [sku.skuCode, sku])), [skus])

  const rows = useMemo(() => {
    const serialized = marginBySku(stockItems, netCostShareByLine)
    const bulk = bulkMarginBySku(salesOrders, returns, skus, netCostShareByLine)
    return [...serialized, ...bulk].sort((a, b) => b.totalMargin - a.totalMargin)
  }, [stockItems, salesOrders, returns, skus, netCostShareByLine])

  const filteredRows = useMemo(
    () => (kindFilter === 'all' ? rows : rows.filter((row) => row.kind === kindFilter)),
    [rows, kindFilter],
  )

  const columns: DataListColumn<SkuMarginRow>[] = [
    {
      key: 'sku',
      header: 'SKU',
      cardTitle: true,
      cell: (row) => skuLabel(skuByCode.get(row.skuCode) ?? { skuCode: row.skuCode }),
    },
    {
      key: 'skuCode',
      header: 'SKU code',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-[12px]">{row.skuCode}</span>,
    },
    { key: 'kind', header: 'Kind', cell: (row) => (row.kind === 'accessory' ? 'Accessory' : 'Part') },
    { key: 'sold', header: 'Sold', cell: (row) => row.soldCount },
    { key: 'inStock', header: 'Still inStock', cell: (row) => row.inStockCount },
    {
      key: 'returned',
      header: 'Returned (DOA)',
      cell: (row) => <span className={row.returnedCount > 0 ? 'text-danger' : undefined}>{row.returnedCount}</span>,
    },
    { key: 'revenue', header: 'Revenue', cell: (row) => <Money amount={row.totalRevenue} size="sm" /> },
    { key: 'cost', header: 'Cost', cell: (row) => <Money amount={row.totalCost} size="sm" /> },
    { key: 'margin', header: 'Margin', className: 'num-md', cell: (row) => <Money amount={row.totalMargin} size="sm" /> },
    {
      key: 'netMargin',
      header: 'Net margin',
      cell: (row) => (row.totalNetMargin == null ? '—' : <Money amount={row.totalNetMargin} size="sm" />),
    },
    {
      key: 'avgMargin',
      header: 'Avg margin/unit',
      cell: (row) => (row.avgMargin == null ? '—' : <Money amount={row.avgMargin} size="sm" />),
    },
    {
      key: 'marginPct',
      header: 'Margin %',
      className: 'num-md',
      cell: (row) => formatPct(row.marginPct),
    },
  ]

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as SkuKind | 'all')}
          className="select w-auto"
        >
          <option value="all">All kinds</option>
          <option value="part">Parts</option>
          <option value="accessory">Accessories</option>
        </select>
      </div>
      <DataList
        items={filteredRows}
        getRowKey={(row) => row.skuCode}
        columns={columns}
        emptyMessage="No sales yet."
      />
    </div>
  )
}
