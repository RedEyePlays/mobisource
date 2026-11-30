import { useMemo, useState } from 'react'
import { hstRemittanceReport } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import type { BulkReceipt, Expense, SalesOrder } from '../types'

type Grouping = 'month' | 'quarter'
type RemittanceRow = ReturnType<typeof hstRemittanceReport>['byMonth'][number]

export default function HstRemittanceReport({
  salesOrders,
  bulkReceipts,
  expenses,
}: {
  salesOrders: SalesOrder[]
  bulkReceipts: BulkReceipt[]
  expenses: Expense[]
}) {
  const [grouping, setGrouping] = useState<Grouping>('month')

  const report = useMemo(() => {
    const purchases = [
      ...bulkReceipts.map((r) => ({ at: r.receivedAt, hstPaidCAD: r.hstPaidCAD })),
      ...expenses.map((e) => ({ at: e.date, hstPaidCAD: e.hstPaidCAD })),
    ]
    return hstRemittanceReport(salesOrders, purchases)
  }, [salesOrders, bulkReceipts, expenses])

  const rows = grouping === 'month' ? report.byMonth : report.byQuarter

  const columns: DataListColumn<RemittanceRow>[] = [
    { key: 'period', header: 'Period', cardTitle: true, cell: (row) => row.period },
    {
      key: 'collected',
      header: 'HST collected',
      cell: (row) => <Money amount={row.hstCollected} size="sm" />,
    },
    { key: 'paid', header: 'HST paid (ITCs)', cell: (row) => <Money amount={row.hstPaid} size="sm" /> },
    {
      key: 'net',
      header: 'Net owing',
      className: 'num-md',
      cell: (row) => <Money amount={row.netOwing} size="sm" />,
    },
  ]

  return (
    <div>
      <div className="mb-4 flex gap-2">
        <button
          onClick={() => setGrouping('month')}
          className={grouping === 'month' ? 'tab-link-on' : 'tab-link-off'}
        >
          By month
        </button>
        <button
          onClick={() => setGrouping('quarter')}
          className={grouping === 'quarter' ? 'tab-link-on' : 'tab-link-off'}
        >
          By quarter
        </button>
      </div>

      <DataList items={rows} getRowKey={(row) => row.period} columns={columns} emptyMessage="No HST activity yet." />
    </div>
  )
}
