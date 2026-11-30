import { useMemo } from 'react'
import { buyerRevenue } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import type { Buyer, SalesOrder } from '../types'

type BuyerRevenueRow = ReturnType<typeof buyerRevenue>[number]

export default function BuyerRevenueReport({ salesOrders, buyers }: { salesOrders: SalesOrder[]; buyers: Buyer[] }) {
  const rows = useMemo(() => buyerRevenue(salesOrders, buyers), [salesOrders, buyers])

  const columns: DataListColumn<BuyerRevenueRow>[] = [
    { key: 'buyer', header: 'Buyer', cardTitle: true, cell: (row) => row.buyerName },
    { key: 'orders', header: 'Orders', cell: (row) => row.orderCount },
    {
      key: 'revenue',
      header: 'Revenue',
      className: 'num-md',
      cell: (row) => <Money amount={row.totalRevenue} size="sm" />,
    },
  ]

  return (
    <DataList
      items={rows}
      getRowKey={(row) => row.buyerId}
      columns={columns}
      emptyMessage="No realized revenue yet."
    />
  )
}
