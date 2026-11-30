import { useMemo } from 'react'
import { marginBySku } from './aggregations'
import type { Cents, StockItem } from '../types'

function formatCents(cents: Cents) {
  return `$${(cents / 100).toFixed(2)}`
}

function formatNetCents(cents: Cents | null) {
  return cents == null ? '—' : formatCents(cents)
}

function formatPct(pct: number | null) {
  return pct == null ? '—' : `${(pct * 100).toFixed(1)}%`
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

  return (
    <div>
      {rows.length === 0 ? (
        <p className="empty-state">No stock items yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table-base">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Sold</th>
                <th>Still inStock</th>
                <th>Returned (DOA)</th>
                <th>Revenue</th>
                <th>Cost</th>
                <th>Margin</th>
                <th>Net margin</th>
                <th>Avg margin/unit</th>
                <th>Margin %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.skuCode}>
                  <td className="font-mono text-sm">{row.skuCode}</td>
                  <td>{row.soldCount}</td>
                  <td>{row.inStockCount}</td>
                  <td className={row.returnedCount > 0 ? 'text-danger' : undefined}>{row.returnedCount}</td>
                  <td>{formatCents(row.totalRevenue)}</td>
                  <td>{formatCents(row.totalCost)}</td>
                  <td>
                    <span className="num-md">{formatCents(row.totalMargin)}</span>
                  </td>
                  <td>{formatNetCents(row.totalNetMargin)}</td>
                  <td>{row.avgMargin == null ? '—' : formatCents(row.avgMargin)}</td>
                  <td>
                    <span className="num-md">{formatPct(row.marginPct)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
