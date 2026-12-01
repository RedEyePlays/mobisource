import '../styles/screens.css'
import { useMemo } from 'react'
import { adjustmentsReport } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import { modelLabel, partTypeLabel } from '../lib/labels'
import type { StockMovement } from '../types'

type AdjustmentRow = ReturnType<typeof adjustmentsReport>[number]

function skuLabelFromCode(skuCode: string): string {
  const [, part, model] = skuCode.split('-')
  if (!part || !model) return skuCode
  return `${modelLabel(model)} · ${partTypeLabel(part)}`
}

export default function AdjustmentsReport({ movements }: { movements: StockMovement[] }) {
  const rows = useMemo(
    () => adjustmentsReport(movements.filter((m) => m.type === 'adjust')),
    [movements],
  )

  const columns: DataListColumn<AdjustmentRow>[] = [
    {
      key: 'sku',
      header: 'SKU',
      cardTitle: true,
      cell: (row) => skuLabelFromCode(row.skuCode),
    },
    {
      key: 'skuCode',
      header: 'SKU code',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-[12px]">{row.skuCode}</span>,
    },
    { key: 'when', header: 'When', cell: (row) => <span className="text-muted text-[13px]">{row.at.toLocaleString()}</span> },
    { key: 'item', header: 'Item', cell: (row) => <span className="font-mono text-[13px]">{row.itemId || '—'}</span> },
    {
      key: 'qty',
      header: 'Qty change',
      className: 'num-md',
      cell: (row) => (
        <span className={row.qty < 0 ? 'text-danger num-md' : 'num-md'}>{row.qty > 0 ? `+${row.qty}` : row.qty}</span>
      ),
    },
    { key: 'reason', header: 'Reason', cell: (row) => row.reason },
  ]

  return (
    <DataList
      items={rows}
      getRowKey={(row) => row.movementId}
      columns={columns}
      emptyMessage="No adjustments yet."
    />
  )
}
