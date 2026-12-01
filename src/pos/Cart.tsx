import { resolveLinePrice } from './resolveLinePrice'
import { accessoryCategoryLabel, modelLabel, partTypeLabel, skuLabel } from '../lib/labels'
import { formatMoney } from '../components/Money'
import { IconClose } from '../components/icons'
import type { CartLine } from './cart'
import type { Buyer, Cents } from '../types'

function lineLabel(line: CartLine): string {
  const sku = line.sku
  if (sku.kind === 'accessory') return sku.displayName || skuLabel(sku)
  if (sku.model && sku.partType) return `${modelLabel(sku.model)} ${partTypeLabel(sku.partType)}`
  return skuLabel(sku)
}

function lineSub(line: CartLine): string | null {
  if (line.sku.kind === 'accessory') return line.sku.category ? accessoryCategoryLabel(line.sku.category) : null
  return null
}

export default function Cart({
  lines,
  buyer,
  onRemove,
  onQtyChange,
}: {
  lines: CartLine[]
  buyer: Buyer
  onRemove: (index: number) => void
  onQtyChange: (skuCode: string, qty: number) => void
}) {
  if (lines.length === 0) {
    return (
      <p className="px-[18px] py-8 text-center text-ink-3">Cart is empty — scan or tap a part to add it.</p>
    )
  }

  return (
    <div>
      {lines.map((line, i) => {
        const unitPrice = resolveLinePrice({ sku: line.sku, buyer, qty: line.qty })
        const lineTotal = (unitPrice * line.qty) as Cents
        const sub = lineSub(line)
        return (
          <div key={line.kind === 'item' ? line.itemId : line.skuCode} className="cart-line">
            <div className="flex min-w-0 items-center gap-1.5">
              {line.kind === 'item' && <span className="grade">{line.grade}</span>}
              <span className="truncate font-medium">{lineLabel(line)}</span>
            </div>
            <div className="row-span-2 flex flex-col items-end gap-1">
              <span className="font-semibold tabular-nums">{formatMoney(lineTotal)}</span>
              {line.qty > 1 && <span className="text-[12px] text-ink-3 tabular-nums">{formatMoney(unitPrice)} ea</span>}
            </div>
            <div className="flex min-w-0 items-center gap-2 text-[12px] text-ink-3">
              {line.kind === 'bulk' && (
                <span className="qty-stepper">
                  <button
                    type="button"
                    onClick={() => onQtyChange(line.skuCode, Math.max(1, line.qty - 1))}
                    aria-label={`Decrease quantity for ${line.skuCode}`}
                  >
                    −
                  </button>
                  <span>{line.qty}</span>
                  <button
                    type="button"
                    onClick={() => onQtyChange(line.skuCode, line.qty + 1)}
                    aria-label={`Increase quantity for ${line.skuCode}`}
                  >
                    +
                  </button>
                </span>
              )}
              <span className="mono">{line.sku.skuNumber ? `#${line.sku.skuNumber}` : line.skuCode}</span>
              {sub && <span className="truncate">· {sub}</span>}
              <button
                type="button"
                onClick={() => onRemove(i)}
                className="ml-auto rounded p-0.5 text-ink-3 hover:text-danger"
                aria-label={`Remove ${line.skuCode}`}
              >
                <IconClose size={14} />
              </button>
            </div>
            {line.kind === 'bulk' && line.qty > line.qtyOnHand && (
              <p className="col-span-2 text-[12px] text-danger">Only {line.qtyOnHand} in stock as of last check</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
