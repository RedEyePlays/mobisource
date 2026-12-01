import '../styles/screens.css'
import { useMemo } from 'react'
import { yieldRateByModel } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { modelLabel } from '../lib/labels'
import type { Sku, StockItem } from '../types'

type YieldRow = ReturnType<typeof yieldRateByModel>[number]

function formatPct(pct: number | null) {
  return pct == null ? '—' : `${(pct * 100).toFixed(1)}%`
}

export default function YieldReport({ stockItems, skus }: { stockItems: StockItem[]; skus: Sku[] }) {
  const rows = useMemo(() => yieldRateByModel(stockItems, skus), [stockItems, skus])

  const columns: DataListColumn<YieldRow>[] = [
    { key: 'model', header: 'Model', cardTitle: true, cell: (row) => modelLabel(row.model) },
    {
      key: 'modelCode',
      header: 'Model code',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-[12px]">{row.model}</span>,
    },
    { key: 'created', header: 'Created', cell: (row) => row.totalCreated },
    { key: 'scrapped', header: 'Scrapped', cell: (row) => row.scrapped },
    { key: 'rate', header: 'Scrap rate', className: 'num-md', cell: (row) => formatPct(row.scrapRate) },
  ]

  return (
    <DataList
      items={rows}
      getRowKey={(row) => row.model}
      columns={columns}
      emptyMessage="No stock items yet."
    />
  )
}
