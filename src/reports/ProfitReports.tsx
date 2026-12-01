import '../styles/screens.css'
import { useEffect, useMemo, useState } from 'react'
import DataList from '../components/DataList'
import type { DataListColumn } from '../components/DataList'
import Money from '../components/Money'
import { useAuth } from '../AuthContext'
import { canViewProfitReports } from '../sectionRoles'
import { donorStatusLabel, modelLabel, partTypeLabel, accessoryCategoryLabel, shortId, stockItemStatusLabel } from '../lib/labels'
import type { Cents } from '../types'
import {
  ALL_TIME,
  ProfitReconciliationError,
  buildSaleLines,
  byBatch,
  byModelGrade,
  bySupplier,
  figureColumns,
  formatPct,
  groupColumns,
  localVsExport,
  marginColumns,
  phoneParts,
  phoneProfitRows,
  reconcileProfit,
  toCsv,
  totalRow,
} from './profit'
import type {
  CountryRow,
  DateRange,
  LocalVsExportReport,
  MarginFigures,
  PartDetailRow,
  PhoneProfitRow,
  ProfitGroupRow,
  ReportColumn,
} from './profit'
import { loadLookups, loadPhoneData, loadSaleData } from './profitData'
import type { PhoneData, ProfitLookups, SalesData } from './profitData'

export type ProfitTab = 'supplier' | 'batch' | 'phone' | 'modelGrade' | 'localExport'

export const PROFIT_TABS: { key: ProfitTab; label: string }[] = [
  { key: 'supplier', label: 'By supplier' },
  { key: 'batch', label: 'By batch' },
  { key: 'phone', label: 'By phone' },
  { key: 'modelGrade', label: 'By model & grade' },
  { key: 'localExport', label: 'Local vs export' },
]

function toCell<T>(col: ReportColumn<T>): (row: T) => React.ReactNode {
  return (row) => {
    const v = col.value(row)
    if (v == null) return '—'
    if (col.kind === 'money') return <Money amount={v as Cents} size="sm" />
    if (col.kind === 'pct') return formatPct(v as number)
    return String(v)
  }
}

/** The screen's columns are the CSV's columns — one definition, so the two can't disagree. */
function toDataListColumns<T>(cols: ReportColumn<T>[]): DataListColumn<T>[] {
  return cols.map((col, i) => ({
    key: col.key,
    header: col.header,
    cell: toCell(col),
    cardTitle: i === 0,
    className: col.kind === 'money' ? 'num-md' : undefined,
  }))
}

function downloadCsv<T>(filename: string, cols: ReportColumn<T>[], rows: T[]) {
  const blob = new Blob([toCsv(cols, rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function dateInputToRange(from: string, to: string): DateRange {
  return {
    from: from ? new Date(`${from}T00:00:00`) : null,
    to: to ? new Date(`${to}T23:59:59.999`) : null,
  }
}

function partTypeName(code: string): string {
  return code.startsWith('ACC-') ? `Accessory · ${accessoryCategoryLabel(code.slice(4))}` : partTypeLabel(code)
}

function Table<T>({
  title,
  csvName,
  columns,
  rows,
  getRowKey,
  onOpen,
  openLabel = 'Open',
}: {
  title?: string
  csvName: string
  columns: ReportColumn<T>[]
  rows: T[]
  getRowKey: (row: T) => string
  onOpen?: (row: T) => void
  openLabel?: string
}) {
  return (
    <div className="mb-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        {title ? <h3 className="section-title">{title}</h3> : <span />}
        <button onClick={() => downloadCsv(csvName, columns, rows)} className="btn-secondary btn-sm" disabled={rows.length === 0}>
          Export CSV
        </button>
      </div>
      <DataList
        items={rows}
        getRowKey={getRowKey}
        columns={toDataListColumns(columns)}
        emptyMessage="Nothing in this range."
        actions={
          onOpen
            ? (row) => (
                <button onClick={() => onOpen(row)} className="btn-secondary btn-sm">
                  {openLabel}
                </button>
              )
            : undefined
        }
      />
    </div>
  )
}

export default function ProfitReports({ tab }: { tab: ProfitTab }) {
  const { role } = useAuth()
  const allowed = canViewProfitReports(role)

  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const range = useMemo(() => dateInputToRange(from, to), [from, to])

  const [lookups, setLookups] = useState<ProfitLookups | null>(null)
  const [phoneData, setPhoneData] = useState<PhoneData | null>(null)
  const [saleData, setSaleData] = useState<(SalesData & { phonePartIds: Set<string> }) | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [supplierKey, setSupplierKey] = useState<string | null>(null)
  const [batchKey, setBatchKey] = useState<string | null>(null)
  const [donorId, setDonorId] = useState<string | null>(null)

  const isSaleView = tab === 'localExport'

  useEffect(() => {
    setSupplierKey(null)
    setBatchKey(null)
    setDonorId(null)
  }, [tab])

  useEffect(() => {
    if (!allowed) return
    let cancelled = false
    async function load() {
      setLoading(true)
      setLoadError('')
      try {
        const [l, data] = await Promise.all([
          lookups ? Promise.resolve(lookups) : loadLookups(),
          isSaleView ? loadSaleData(range) : loadPhoneData(range),
        ])
        if (cancelled) return
        setLookups(l)
        if (isSaleView) setSaleData(data as SalesData & { phonePartIds: Set<string> })
        else setPhoneData(data as PhoneData)
      } catch (err) {
        if (!cancelled) setLoadError((err as Error).message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, isSaleView, range])

  const phoneView = useMemo(() => {
    if (!phoneData || !lookups) return null
    try {
      const saleLines = buildSaleLines(phoneData.orders, phoneData.returns, phoneData.costs, lookups.buyers)
      // Loaded donors are already narrowed by purchase date, so no second filter here.
      const rows = phoneProfitRows(phoneData.phones, phoneData.parts, saleLines, { labourPerPhone: lookups.labourPerPhone })
      const suppliers = bySupplier(rows, lookups.supplierNameById)
      const batches = byBatch(rows, lookups.batchLabelById)
      const modelGrades = byModelGrade(rows, modelLabel)
      // Fail loudly (CLAUDE.md): if any two views disagree about the same
      // money, show the error instead of numbers that can't both be right.
      reconcileProfit({
        phones: phoneData.phones,
        phoneRows: rows,
        groupings: [suppliers, batches, modelGrades],
        localExport: localVsExport(saleLines, lookups.skus, new Set(phoneData.parts.map((p) => p.itemId)), ALL_TIME),
        saleLines,
        orders: phoneData.orders,
        costs: phoneData.costs,
      })
      return { saleLines, rows, suppliers, batches, modelGrades, error: '' }
    } catch (err) {
      if (err instanceof ProfitReconciliationError) console.error(err)
      return { error: (err as Error).message }
    }
  }, [phoneData, lookups])

  const saleView = useMemo((): { report: LocalVsExportReport; error: string } | { error: string } | null => {
    if (!saleData || !lookups) return null
    try {
      const saleLines = buildSaleLines(saleData.orders, saleData.returns, saleData.costs, lookups.buyers)
      const report = localVsExport(saleLines, lookups.skus, saleData.phonePartIds, range)
      return { report, error: '' }
    } catch (err) {
      return { error: (err as Error).message }
    }
  }, [saleData, lookups, range])

  if (!allowed) {
    return <p className="banner-danger">Profit reports are for managers and owners only.</p>
  }

  const showLabour = (lookups?.labourPerPhone ?? 0) > 0

  const filter = (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">{isSaleView ? 'Sold from' : 'Bought from'}</span>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="input" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[13px] font-medium">to</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="input" />
      </label>
      {(from || to) && (
        <button onClick={() => { setFrom(''); setTo('') }} className="btn-secondary btn-sm">
          All time
        </button>
      )}
      <p className="text-muted w-full text-[12px]">
        {isSaleView
          ? 'Filtered by sale (confirm) date.'
          : 'Filtered by purchase date. Every sale of those phones’ parts counts, whenever it happened.'}
      </p>
    </div>
  )

  const labourNote = showLabour ? (
    <p className="text-muted mb-4 text-[13px]">
      Teardown labour of <Money amount={lookups!.labourPerPhone} size="sm" /> per torn-down phone (Settings → Tax &amp;
      Sales) is shown as its own column and only subtracted in “Profit after labour”. It never changes a stored number;
      changing the setting re-labels these reports the next time they open.
    </p>
  ) : null

  const shelfNote = (
    <p className="text-muted mb-4 text-[13px]">
      “Still on shelf” is unsold parts at their allocated cost — not profit and not a loss. A phone bought last week with
      nothing sold yet shows a negative realized profit with its cost still on the shelf beside it.
    </p>
  )

  if (loading) {
    return (
      <>
        {filter}
        <div className="loading-state">
          <span className="spinner" />
          Loading…
        </div>
      </>
    )
  }
  if (loadError) return <>{filter}<p className="banner-danger">{loadError}</p></>

  if (isSaleView) {
    if (!saleView) return filter
    if ('error' in saleView && saleView.error) return <>{filter}<p className="banner-danger">{saleView.error}</p></>
    const { report } = saleView as { report: LocalVsExportReport }
    const summaryRows: (MarginFigures & { label: string })[] = [
      { label: 'Local (CA)', ...report.local },
      { label: 'Export (outside CA)', ...report.export },
    ]
    const summaryCols: ReportColumn<MarginFigures & { label: string }>[] = [
      { key: 'label', header: 'Market', kind: 'text', value: (r) => r.label },
      ...marginColumns<MarginFigures & { label: string }>(),
    ]
    const countryCols: ReportColumn<CountryRow>[] = [
      { key: 'country', header: 'Country', kind: 'text', value: (r) => r.country },
      ...marginColumns<CountryRow>(),
    ]
    type TypeRow = { partType: string; local: MarginFigures; export: MarginFigures }
    const typeCols: ReportColumn<TypeRow>[] = [
      { key: 'partType', header: 'Part type', kind: 'text', value: (r) => partTypeName(r.partType) },
      { key: 'localRevenue', header: 'Local revenue', kind: 'money', value: (r) => r.local.revenue },
      { key: 'localNet', header: 'Local net margin', kind: 'money', value: (r) => r.local.netMargin },
      { key: 'localPct', header: 'Local net %', kind: 'pct', value: (r) => r.local.netMarginPct },
      { key: 'exportRevenue', header: 'Export revenue', kind: 'money', value: (r) => r.export.revenue },
      { key: 'exportSaleCosts', header: 'Export sale costs', kind: 'money', value: (r) => r.export.saleCosts },
      { key: 'exportNet', header: 'Export net margin', kind: 'money', value: (r) => r.export.netMargin },
      { key: 'exportPct', header: 'Export net %', kind: 'pct', value: (r) => r.export.netMarginPct },
    ]
    return (
      <>
        {filter}
        <p className="text-muted mb-4 text-[13px]">
          Every confirmed sale, serialized parts and bulk/accessory lines alike, after returns and each line’s share of its
          order’s shipping, courier and fees. Country is the one frozen on the order at confirm; rows marked “Estimated”
          include older orders that predate that snapshot and use the buyer’s current country instead.
        </p>
        <Table title="Local vs export" csvName="profit-local-vs-export.csv" columns={summaryCols} rows={summaryRows} getRowKey={(r) => r.label} />
        <Table title="By country" csvName="profit-by-country.csv" columns={countryCols} rows={report.byCountry} getRowKey={(r) => r.country} />
        <Table title="By part type" csvName="profit-by-part-type.csv" columns={typeCols} rows={report.byPartType} getRowKey={(r) => r.partType} />
      </>
    )
  }

  if (!phoneView) return filter
  if (phoneView.error || !('rows' in phoneView)) return <>{filter}<p className="banner-danger">{phoneView.error}</p></>
  const { rows, suppliers, batches, modelGrades, saleLines } = phoneView as Required<typeof phoneView>

  // Drill-down: supplier → its batches → a batch's phones → one phone's parts.
  if (donorId) {
    const phoneRow = rows.find((r) => r.donorId === donorId)
    const parts = phoneParts(donorId, phoneData!.parts, saleLines)
    const partCols: ReportColumn<PartDetailRow>[] = [
      { key: 'sku', header: 'SKU', kind: 'text', value: (r) => r.skuCode },
      { key: 'status', header: 'Status', kind: 'text', value: (r) => stockItemStatusLabel(r.status) },
      { key: 'allocated', header: 'Allocated cost', kind: 'money', value: (r) => r.allocatedCost },
      { key: 'price', header: 'Sale price', kind: 'money', value: (r) => r.lastSale?.grossRevenue ?? null },
      { key: 'refunded', header: 'Refunded', kind: 'money', value: (r) => (r.sales.length ? r.sales.reduce((s, l) => s + l.refunded, 0) : null) },
      { key: 'buyer', header: 'Buyer', kind: 'text', value: (r) => r.lastSale?.buyerName ?? null },
      {
        key: 'country',
        header: 'Buyer country',
        kind: 'text',
        value: (r) => (r.lastSale ? `${r.lastSale.country}${r.lastSale.countryEstimated ? ' (estimated)' : ''}` : null),
      },
      { key: 'date', header: 'Sale date', kind: 'text', value: (r) => r.lastSale?.saleDate?.toISOString().slice(0, 10) ?? null },
      { key: 'share', header: 'Cost share', kind: 'money', value: (r) => (r.lastSale ? r.costShare : null) },
      { key: 'net', header: 'Net', kind: 'money', value: (r) => r.net },
    ]
    return (
      <>
        <button onClick={() => setDonorId(null)} className="text-muted mb-2">← Back</button>
        {phoneRow && (
          <Table
            title={`${modelLabel(phoneRow.model)} · Grade ${phoneRow.condition} · #${shortId(phoneRow.donorId)}`}
            csvName={`profit-phone-${phoneRow.donorId}.csv`}
            columns={phoneColumns(showLabour)}
            rows={[phoneRow]}
            getRowKey={(r) => r.donorId}
          />
        )}
        <Table title="Where every part went" csvName={`profit-phone-${donorId}-parts.csv`} columns={partCols} rows={parts} getRowKey={(r) => r.itemId} />
        <p className="text-muted text-[13px]">
          Sale price, buyer and date are the part’s latest sale; Refunded is every refund against any of its sales. Net
          is what it brought in after refunds, minus its share of its orders’ sale costs and its allocated cost, once the
          part has left the shelf for good. A part returned and restocked is back on the shelf, so it has no net yet.
        </p>
      </>
    )
  }

  const phoneFilter = (r: PhoneProfitRow) =>
    (supplierKey == null || (r.supplierId || '') === supplierKey) && (batchKey == null || (r.batchId || '') === batchKey)

  const backLink = (onBack: () => void) => (
    <button onClick={onBack} className="text-muted mb-2">← Back</button>
  )

  if (tab === 'phone' || batchKey != null) {
    const visible = rows.filter(phoneFilter)
    return (
      <>
        {batchKey != null && backLink(() => setBatchKey(null))}
        {batchKey == null && filter}
        {labourNote}
        {shelfNote}
        <Table
          title={batchKey != null ? `Phones in ${batches.find((b) => b.key === batchKey)?.label ?? 'batch'}` : undefined}
          csvName="profit-by-phone.csv"
          columns={phoneColumns(showLabour)}
          rows={visible}
          getRowKey={(r) => r.donorId}
          onOpen={(r) => setDonorId(r.donorId)}
          openLabel="Parts"
        />
        <TotalLine row={totalRow(visible)} showLabour={showLabour} />
      </>
    )
  }

  if (tab === 'batch' || supplierKey != null) {
    const visibleRows = rows.filter(phoneFilter)
    const visible = supplierKey != null ? byBatch(visibleRows, lookups!.batchLabelById) : batches
    return (
      <>
        {supplierKey != null && backLink(() => setSupplierKey(null))}
        {supplierKey == null && filter}
        {labourNote}
        {shelfNote}
        <Table
          title={supplierKey != null ? `Batches from ${suppliers.find((s) => s.key === supplierKey)?.label ?? 'supplier'}` : undefined}
          csvName="profit-by-batch.csv"
          columns={groupColumns('Batch', showLabour)}
          rows={visible}
          getRowKey={(r) => r.key || 'none'}
          onOpen={(r) => setBatchKey(r.key)}
          openLabel="Phones"
        />
        <TotalLine row={totalRow(visibleRows)} showLabour={showLabour} />
      </>
    )
  }

  if (tab === 'modelGrade') {
    return (
      <>
        {filter}
        {labourNote}
        {shelfNote}
        <Table csvName="profit-by-model-grade.csv" columns={groupColumns('Model · grade', showLabour)} rows={modelGrades} getRowKey={(r) => r.key} />
        <p className="text-muted text-[13px]">
          Recovered % is pooled — Σ revenue ÷ Σ cost for every phone in the group — never an average of each phone’s own
          ratio, so one cheap phone with a lucky sale can’t skew the answer.
        </p>
        <TotalLine row={totalRow(rows)} showLabour={showLabour} />
      </>
    )
  }

  return (
    <>
      {filter}
      {labourNote}
      {shelfNote}
      <Table
        csvName="profit-by-supplier.csv"
        columns={groupColumns('Supplier', showLabour)}
        rows={suppliers}
        getRowKey={(r) => r.key || 'walk-in'}
        onOpen={(r) => setSupplierKey(r.key)}
        openLabel="Batches"
      />
      <TotalLine row={totalRow(rows)} showLabour={showLabour} />
      <p className="text-muted text-[13px]">
        Phones only. Bulk aftermarket stock has no lot tracking (one average cost per SKU) and a bulk receipt’s supplier is
        free text, not a link to a supplier, so there is no honest per-supplier profit for it — it isn’t included here.
        Bulk and accessory sales do appear under Local vs export.
      </p>
    </>
  )
}

function phoneColumns(showLabour: boolean): ReportColumn<PhoneProfitRow>[] {
  return [
    { key: 'phone', header: 'Phone', kind: 'text', value: (r) => `${modelLabel(r.model)} · Grade ${r.condition} · #${shortId(r.donorId)}` },
    { key: 'bought', header: 'Bought', kind: 'text', value: (r) => r.purchaseDate.toISOString().slice(0, 10) },
    { key: 'status', header: 'Status', kind: 'text', value: (r) => donorStatusLabel(r.status) },
    { key: 'source', header: 'Source', kind: 'text', value: (r) => r.source },
    ...figureColumns<PhoneProfitRow>(showLabour).filter((c) => c.key !== 'phones'),
    { key: 'parts', header: 'Parts sold / total', kind: 'text', value: (r) => `${r.partsSold} / ${r.partsTotal}` },
  ]
}

function TotalLine({ row, showLabour }: { row: ProfitGroupRow; showLabour: boolean }) {
  return (
    <div className="card mb-4 flex flex-wrap gap-x-6 gap-y-1 p-3 text-[13px]">
      <span className="font-medium">Total · {row.phones} phones</span>
      <span>Cost <Money amount={row.cost} size="sm" /></span>
      <span>Revenue <Money amount={row.revenue} size="sm" /></span>
      <span>Sale costs <Money amount={row.saleCosts} size="sm" /></span>
      <span>Profit <Money amount={row.profit} size="sm" /></span>
      {showLabour && <span>After labour <Money amount={row.profitAfterLabour} size="sm" /></span>}
      <span>On shelf <Money amount={row.onShelf} size="sm" /></span>
      <span>Recovered {formatPct(row.recoveredPct)}</span>
    </div>
  )
}
