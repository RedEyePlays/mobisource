import { useMemo, useState } from 'react'
import { salesSummaryByPaymentMethod } from './aggregations'
import type { PaymentMethodBucket } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import Toolbar from '../components/Toolbar'
import type { Cents, SalesOrder } from '../types'

const METHOD_LABEL: Record<PaymentMethodBucket, string> = {
  cash: 'Cash',
  card: 'Card',
  eTransfer: 'e-Transfer',
  account: 'On account',
}

interface SummaryRow {
  method: PaymentMethodBucket | 'grandTotal'
  orderCount: number
  subtotal: Cents
  tax: Cents
  total: Cents
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function firstOfThisMonth(): string {
  const now = new Date()
  return isoDate(new Date(now.getFullYear(), now.getMonth(), 1))
}

export default function SalesSummaryReport({ salesOrders }: { salesOrders: SalesOrder[] }) {
  const [fromStr, setFromStr] = useState(firstOfThisMonth())
  const [toStr, setToStr] = useState(isoDate(new Date()))

  // Whole-day range: `to` extends to the last instant of that day so a
  // sale confirmed any time on the end date is included.
  const report = useMemo(() => {
    const from = new Date(`${fromStr}T00:00:00`)
    const to = new Date(`${toStr}T23:59:59.999`)
    return salesSummaryByPaymentMethod(salesOrders, { from, to })
  }, [salesOrders, fromStr, toStr])

  const rows: SummaryRow[] = [
    ...report.byMethod,
    { method: 'grandTotal', ...report.grandTotal },
  ]

  const columns: DataListColumn<SummaryRow>[] = [
    {
      key: 'method',
      header: 'Payment method',
      cardTitle: true,
      cell: (row) => (row.method === 'grandTotal' ? 'Grand total' : METHOD_LABEL[row.method]),
    },
    { key: 'orders', header: 'Orders', cell: (row) => row.orderCount },
    { key: 'subtotal', header: 'Subtotal', cell: (row) => <Money amount={row.subtotal} size="sm" /> },
    { key: 'hst', header: 'HST', cell: (row) => <Money amount={row.tax} size="sm" /> },
    { key: 'total', header: 'Total', className: 'num-md', cell: (row) => <Money amount={row.total} size="sm" /> },
  ]

  return (
    <div>
      <Toolbar>
        <label className="field">
          From
          <input type="date" value={fromStr} onChange={(e) => setFromStr(e.target.value)} className="input" />
        </label>
        <label className="field">
          To
          <input type="date" value={toStr} onChange={(e) => setToStr(e.target.value)} className="input" />
        </label>
      </Toolbar>

      <DataList items={rows} getRowKey={(row) => row.method} columns={columns} />
    </div>
  )
}
