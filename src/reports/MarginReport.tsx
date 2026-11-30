import { useMemo } from 'react'
import { marginBySku } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { modelLabel, partTypeLabel } from '../lib/labels'
import type { Cents, StockItem } from '../types'

type SkuMarginRow = ReturnType<typeof marginBySku>[number]

function formatPct(pct: number | null) {
  return pct == null ? '—' : `${(pct * 100).toFixed(1)}%`
}

function skuLabelFromCode(skuCode: string): string {
  const [, part, model] = skuCode.split('-')
  if (!part || !model) return skuCode
  return `${modelLabel(model)} · ${partTypeLabel(part)}`
}

export default function MarginReport({
  stockItems,
  netCostShareByItemId,
}: {
  stockItems: StockItem[]
  /** docs/SCHEMA.md §20 — each sold item's share of its order's sale costs. Omit to render without the net margin column's values (shows '—'), e.g. before order costs are wired up. */
  netCostShareByItemId?: Map<string, Cents>
}) {
  const rows = useMemo(() => marginBySku(stockItems, netCostShareByItemId), [stockItems, netCostShareByItemId])

  const columns: DataListColumn<SkuMarginRow>[] = [
    { key: 'sku', header: 'SKU', cardTitle: true, cell: (row) => skuLabelFromCode(row.skuCode) },
    {
      key: 'skuCode',
      header: 'SKU code',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-xs">{row.skuCode}</span>,
    },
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
    <DataList
      items={rows}
      getRowKey={(row) => row.skuCode}
      columns={columns}
      emptyMessage="No stock items yet."
    />
  )
}
