import '../styles/screens.css'
import { useMemo } from 'react'
import { agingBuckets } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { modelLabel, partTypeLabel } from '../lib/labels'
import type { Cents, StockItem } from '../types'

type BucketRow = ReturnType<typeof agingBuckets>['buckets'][number]
type OldestRow = ReturnType<typeof agingBuckets>['oldest'][number]

/** docs/SCHEMA.md §22 — allocatedCost lives in stockItemCosts, not on the public StockItem doc; Reports.tsx joins the two before passing items here. */
type StockItemWithCost = StockItem & { allocatedCost: Cents }

function skuLabelFromCode(skuCode: string): string {
  const [, part, model] = skuCode.split('-')
  if (!part || !model) return skuCode
  return `${modelLabel(model)} · ${partTypeLabel(part)}`
}

export default function AgingReportView({ stockItems, now }: { stockItems: StockItemWithCost[]; now: Date }) {
  const report = useMemo(() => agingBuckets(stockItems, now), [stockItems, now])

  const bucketColumns: DataListColumn<BucketRow>[] = [
    { key: 'bucket', header: 'Age', cardTitle: true, cell: (row) => `${row.bucket} days` },
    { key: 'count', header: 'Items', cell: (row) => row.count },
    { key: 'value', header: 'Value', className: 'num-md', cell: (row) => <Money amount={row.totalValue} size="sm" /> },
  ]

  const oldestColumns: DataListColumn<OldestRow>[] = [
    { key: 'sku', header: 'SKU', cardTitle: true, cell: (row) => skuLabelFromCode(row.skuCode) },
    {
      key: 'skuCode',
      header: 'SKU code',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-[12px]">{row.skuCode}</span>,
    },
    { key: 'days', header: 'Days in stock', cell: (row) => row.days },
    {
      key: 'cost',
      header: 'Allocated cost',
      className: 'num-md',
      cell: (row) => <Money amount={row.allocatedCost} size="sm" />,
    },
  ]

  return (
    <div>
      <h3 className="section-title mb-2">Days in stock (inStock items only)</h3>
      <div className="mb-6">
        <DataList items={report.buckets} getRowKey={(row) => row.bucket} columns={bucketColumns} />
      </div>

      <h3 className="section-title mb-2">Oldest items</h3>
      <DataList
        items={report.oldest}
        getRowKey={(row) => row.itemId}
        columns={oldestColumns}
        emptyMessage="No items in stock."
      />
    </div>
  )
}
