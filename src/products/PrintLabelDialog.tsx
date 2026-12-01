import { useState } from 'react'
import { defaultShowPrice } from '../printing/printClient'
import { IconPrint } from '../components/icons'
import { skuLabel } from '../lib/labels'
import type { Sku } from '../types'

/** Copies + show-price for one SKU's labels (moved from the old SKUs list). */
export default function PrintLabelDialog({
  sku,
  onCancel,
  onPrint,
}: {
  sku: Sku
  onCancel: () => void
  onPrint: (copies: number, showPrice: boolean) => void
}) {
  const [copies, setCopies] = useState('1')
  const [showPrice, setShowPrice] = useState(defaultShowPrice(sku.kind))

  return (
    <>
      <div className="overlay-backdrop" onClick={onCancel} />
      <div className="dialog-panel" role="dialog" aria-modal="true" aria-labelledby="sku-print-title">
        <h3 id="sku-print-title" className="section-title mb-1">
          Print label
        </h3>
        <p className="mb-4 text-[13px] text-ink-2">
          {skuLabel(sku)} <span className="mono">#{sku.skuNumber ?? '—'}</span>
        </p>
        <div className="mb-4 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-[13px]">
            Copies
            <input
              type="number"
              min="1"
              step="1"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              className="input w-20"
              aria-label={`Copies for ${sku.skuCode}`}
            />
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={showPrice}
              onChange={(e) => setShowPrice(e.target.checked)}
              className="checkbox"
              aria-label={`Show price on ${sku.skuCode}'s label`}
            />
            Show price
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="btn-secondary btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onPrint(Math.max(1, Math.round(Number(copies || '1'))), showPrice)}
            className="btn-primary btn-sm"
          >
            <IconPrint />
            Print
          </button>
        </div>
      </div>
    </>
  )
}
