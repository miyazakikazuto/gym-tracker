import { describe, expect, it } from 'vitest'
import { findDuplicateGroups, normalizeForDup } from './duplicates'
import type { Exercise } from '../types'

function ex(id: string, name: string): Exercise {
  return { id, name, muscleGroup: 'Core', equipment: 'Bodyweight', category: 'easy' }
}

describe('normalizeForDup', () => {
  it('Cable Crunch dan Crunch TIDAK sama (kasus 7 Des 2026)', () => {
    expect(normalizeForDup('Cable Crunch')).not.toBe(normalizeForDup('Crunch'))
  })

  it('varian kapital/spasi dari nama yang sama tetap sama', () => {
    expect(normalizeForDup('front squat')).toBe(normalizeForDup('Front Squat'))
    expect(normalizeForDup('  Front Squat ')).toBe(normalizeForDup('Front Squat'))
  })

  it('jamak dan curl/row tetap dikenali sebagai varian yang sama', () => {
    expect(normalizeForDup('Bicep Curls')).toBe(normalizeForDup('Bicep Curl'))
    expect(normalizeForDup('Barbell Rows')).toBe(normalizeForDup('Barbell Row'))
  })
})

describe('findDuplicateGroups', () => {
  it('Cable Crunch x2 tidak menarik Crunch ke grupnya', () => {
    const groups = findDuplicateGroups([
      ex('a', 'Cable Crunch'),
      ex('b', 'Cable Crunch'),
      ex('c', 'Crunch'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].map((e) => e.id)).toEqual(['a', 'b'])
  })

  it('duplikat nama persis terkelompok', () => {
    const groups = findDuplicateGroups([
      ex('a', 'Front Squat'),
      ex('b', 'Front Squat'),
      ex('c', 'Side Plank'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toHaveLength(2)
  })

  it('tidak ada grup kalau semua nama unik', () => {
    expect(findDuplicateGroups([ex('a', 'Crunch'), ex('b', 'Plank')])).toHaveLength(0)
  })
})
