import { describe, expect, it } from 'vitest'
import { gradeLabel, sourceFromGrade } from './labels'
import { gradeLabel as beGradeLabel, skuDescription as beSkuDescription } from '../../functions/src/lib/skuDescription.js'
import { skuDescription } from '../pos/skuDescription'

const GRADES = ['A', 'B', 'C', 'N', 'INC', 'OLED', 'OEM'] as const

describe('grade labels: frontend and functions agree', () => {
  it('labels every grade the same on both sides', () => {
    for (const g of GRADES) expect(gradeLabel(g)).toBe(beGradeLabel(g))
    expect(gradeLabel('XYZ')).toBe(beGradeLabel('XYZ'))
  })

  it('describes every grade the same on both sides', () => {
    for (const grade of GRADES) {
      const sku = { kind: 'part' as const, skuCode: `MS-SCRN-IP13P-${grade}`, partType: 'SCRN' as const, model: 'IP13P', grade }
      expect(skuDescription(sku)).toBe(beSkuDescription(sku))
    }
  })
})

describe('sourceFromGrade', () => {
  it('derives the source from the grade', () => {
    expect(['A', 'B', 'C'].map(sourceFromGrade)).toEqual(['Pull', 'Pull', 'Pull'])
    expect(['N', 'INC', 'OLED'].map(sourceFromGrade)).toEqual(['Aftermarket', 'Aftermarket', 'Aftermarket'])
    expect(sourceFromGrade('OEM')).toBe('OEM')
  })

  it('returns null for an unknown grade rather than guessing', () => {
    expect(sourceFromGrade('PULL')).toBeNull()
    expect(sourceFromGrade('')).toBeNull()
  })
})
