import '../styles/screens.css'
import { useMemo } from 'react'
import { donorRoiByModel } from './aggregations'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { modelLabel, shortId } from '../lib/labels'
import type { Cents, Donor, StockItem } from '../types'

type ModelRoiRow = ReturnType<typeof donorRoiByModel>['byModel'][number]
type DonorRoiRow = ReturnType<typeof donorRoiByModel>['byDonor'][number]

/** docs/SCHEMA.md §22 — purchaseCost lives in donorCosts, not on the public Donor doc; Reports.tsx joins the two before passing donors here. */
type DonorWithCost = Donor & { purchaseCost: Cents }

function formatRoi(roi: number | null) {
  return roi == null ? '—' : `${(roi * 100).toFixed(1)}%`
}

export default function DonorRoiReport({ donors, stockItems }: { donors: DonorWithCost[]; stockItems: StockItem[] }) {
  const report = useMemo(() => donorRoiByModel(donors, stockItems), [donors, stockItems])

  const byModelColumns: DataListColumn<ModelRoiRow>[] = [
    { key: 'model', header: 'Model', cardTitle: true, cell: (row) => modelLabel(row.model) },
    { key: 'donors', header: 'Donors', cell: (row) => row.donorCount },
    {
      key: 'parts',
      header: 'Parts sold / created',
      cell: (row) => (
        <>
          {row.soldParts} / {row.totalParts}
        </>
      ),
    },
    {
      key: 'revenue',
      header: 'Revenue so far',
      className: 'num-md',
      cell: (row) => <Money amount={row.totalSoldRevenue} size="sm" />,
    },
    {
      key: 'cost',
      header: 'Donor cost',
      className: 'num-md',
      cell: (row) => <Money amount={row.totalDonorCost} size="sm" />,
    },
    { key: 'roi', header: 'ROI', className: 'num-md', cell: (row) => formatRoi(row.roi) },
  ]

  const byDonorColumns: DataListColumn<DonorRoiRow>[] = [
    { key: 'donor', header: 'Donor', cardTitle: true, cell: (row) => modelLabel(row.model) },
    {
      key: 'donorId',
      header: 'Donor id',
      cardSubtitle: true,
      cell: (row) => <span className="font-mono text-[12px]">{shortId(row.donorId)}</span>,
    },
    {
      key: 'parts',
      header: 'Parts sold / created',
      cell: (row) => (
        <>
          {row.soldParts} / {row.totalParts}
        </>
      ),
    },
    {
      key: 'revenue',
      header: 'Revenue so far',
      className: 'num-md',
      cell: (row) => <Money amount={row.soldRevenue} size="sm" />,
    },
    {
      key: 'cost',
      header: 'Donor cost',
      className: 'num-md',
      cell: (row) => <Money amount={row.donorCost} size="sm" />,
    },
    { key: 'roi', header: 'ROI', className: 'num-md', cell: (row) => formatRoi(row.roi) },
  ]

  return (
    <div>
      <h3 className="section-title mb-2">By model</h3>
      <div className="mb-6">
        <DataList
          items={report.byModel}
          getRowKey={(row) => row.model}
          columns={byModelColumns}
          emptyMessage="No torn-down donors yet."
        />
      </div>

      <h3 className="section-title mb-2">By donor</h3>
      <DataList
        items={report.byDonor}
        getRowKey={(row) => row.donorId}
        columns={byDonorColumns}
        emptyMessage="No torn-down donors yet."
      />
    </div>
  )
}
