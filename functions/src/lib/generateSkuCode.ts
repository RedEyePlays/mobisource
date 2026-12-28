import type { Grade, PartType } from './types.js'

// Fixed, short list per docs/SCHEMA.md §1 — keep it that way.
const PART_TYPES: readonly PartType[] = [
  'SCRN',
  'LOGIC',
  'HOUSASM',
  'HOUS',
  'BGLS',
  'BATT',
  'CAMR',
  'CAMF',
  'CHRG',
  'NFC',
  'SPKR',
  'EARP',
  'PROX',
  'FLSH',
  'TAPT',
]

const GRADES: readonly Grade[] = ['A', 'B', 'C', 'N', 'INC', 'OLED', 'OEM']
const MODEL_PATTERN = /^[A-Z0-9]+$/

function isPartType(value: string): value is PartType {
  return (PART_TYPES as readonly string[]).includes(value)
}

function isGrade(value: string): value is Grade {
  return (GRADES as readonly string[]).includes(value)
}

export interface GenerateSkuCodeInput {
  partType: string
  model: string
  grade: string
}

/**
 * Builds a part SKU code from field values per docs/SCHEMA.md §1:
 * MS-{PART}-{MODEL}-{GRADE}. Never accept a typed code — generate it.
 * What keeps a pull and an aftermarket part apart is the grade itself:
 * pull grades (A/B/C) and aftermarket grades (N/INC/OLED) are disjoint,
 * and OEM is its own value, so the same part and model can never produce
 * one code for two different products. (Older codes carried a fifth
 * SOURCE segment; they stay valid doc IDs, but this never generates one.)
 *
 * Fields are raw, untrusted strings (this is what validates them into the
 * known enums), not the already-narrowed PartType/Grade types.
 */
export function generateSkuCode(input: GenerateSkuCodeInput): string {
  if ('source' in (input as object)) {
    throw new Error('source is no longer part of a SKU code — the grade says where a part came from.')
  }
  const { partType, model, grade } = input
  if (!isPartType(partType)) {
    throw new Error(`Unknown partType: ${partType}`)
  }
  if (!isGrade(grade)) {
    throw new Error(`Unknown grade: ${grade}`)
  }
  if (typeof model !== 'string' || !MODEL_PATTERN.test(model)) {
    throw new Error(`Invalid model code: ${model}`)
  }

  return `MS-${partType}-${model}-${grade}`
}
