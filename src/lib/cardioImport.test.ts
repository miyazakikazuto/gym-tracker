import { describe, it, expect } from 'vitest'
import {
  parseCardioImportParams,
  findImportExercise,
  findImportDuplicate,
  findEmptyCardioSession,
  fmtImportDuration,
  type CardioImportItem,
} from './cardioImport'
import { parseKey, formatHM, dateKey } from './date'
import type { Exercise, Session } from '../types'

const ex = (id: string, name: string, muscleGroup = 'Cardio'): Exercise => ({
  id,
  name,
  muscleGroup,
  equipment: 'Bodyweight',
  category: muscleGroup === 'Cardio' ? 'cardio' : 'pull',
  type: 'duration',
})

const exercises = [
  ex('easy', 'Easy Running'),
  ex('bike', 'Bike'),
  ex('walk', 'Jalan Kaki'),
  ex('hike', 'Hiking Gunung'),
  ex('pull', 'Pull-Up', 'Punggung'),
]

function session(patch: Partial<Session>): Session {
  return {
    id: 's1',
    date: '2026-12-14',
    planId: null,
    planName: 'Cardio',
    note: '',
    startedAt: 0,
    endedAt: 1,
    sets: [],
    ...patch,
  }
}

const set = (exerciseId: string, distanceKm?: number, durationSec?: number) => ({
  id: 'x' + exerciseId + String(distanceKm),
  exerciseId,
  setNumber: 1,
  weightKg: 0,
  reps: 0,
  ...(distanceKm != null ? { distanceKm } : {}),
  ...(durationSec != null ? { durationSec } : {}),
})

function okItem(raw: string): CardioImportItem {
  const [item] = parseCardioImportParams([raw])
  if (!item.ok) throw new Error(item.error)
  return item
}

describe('parseCardioImportParams', () => {
  it('parse lari tanpa elevasi, jam WIB persis', () => {
    const item = okItem('2026-12-15T17:09|run|3.74|2591|')
    expect(item).toMatchObject({ date: '2026-12-15', time: '17:09', type: 'run', distanceKm: 3.74, durationSec: 2591 })
    expect(item.elevationM).toBeUndefined()
    expect(item.startedAt).toBe(parseKey('2026-12-15').getTime() + (17 * 60 + 9) * 60000)
    expect(dateKey(item.startedAt)).toBe('2026-12-15')
    expect(formatHM(item.startedAt)).toBe('17:09')
  })

  it('parse sepeda dengan elevasi, elevasi boleh dihilangkan sama sekali', () => {
    expect(okItem('2026-12-12T12:14|bike|2.31|556|3').elevationM).toBe(3)
    expect(okItem('2026-12-12T12:14|bike|2.31|556').elevationM).toBeUndefined()
  })

  it('tolak tanggal, jenis, dan angka rusak', () => {
    const bad = [
      '2026-02-30T10:00|run|3|1000|',
      '2026-12-15T24:00|run|3|1000|',
      '15-12-2026|run|3|1000|',
      '2026-12-15T17:09|swim|3|1000|',
      '2026-12-15T17:09|run|0|1000|',
      '2026-12-15T17:09|run|-3|1000|',
      '2026-12-15T17:09|run|3,74|1000|',
      '2026-12-15T17:09|run|3|0|',
      '2026-12-15T17:09|run|3|43.5|',
      '2026-12-15T17:09|run|3|1000|tinggi',
      'ngawur',
      '2026-12-15T17:09|run|3|1000|3|ekstra',
    ]
    for (const raw of bad) expect(parseCardioImportParams([raw])[0].ok, raw).toBe(false)
  })

  it('batas 30 aktivitas', () => {
    const many = Array.from({ length: 32 }, () => '2026-12-15T17:09|run|3|1000|')
    const out = parseCardioImportParams(many)
    expect(out.filter((i) => i.ok)).toHaveLength(30)
    expect(out[30].ok).toBe(false)
  })
})

describe('findImportExercise', () => {
  it('nama persis case-insensitive, tidak bikin gerakan', () => {
    expect(findImportExercise(exercises, 'run')?.id).toBe('easy')
    expect(findImportExercise([ex('b', ' bike ')], 'bike')?.id).toBe('b')
    expect(findImportExercise(exercises, 'interval')).toBeUndefined()
  })

  it('interval fallback berurutan', () => {
    expect(findImportExercise([...exercises, ex('r', 'Running')], 'interval')?.id).toBe('r')
    expect(
      findImportExercise([...exercises, ex('r', 'Running'), ex('ir', 'Interval Running')], 'interval')?.id,
    ).toBe('ir')
  })
})

describe('findImportDuplicate', () => {
  const run14 = () => okItem('2026-12-14T17:33|run|2.82|1623|')

  it('2,82 Strava vs 2,8 manual di gerakan run lain = sudah ada', () => {
    const old = session({ sets: [set('lama', 2.8, 1620)] })
    const dup = findImportDuplicate(run14(), [old], [...exercises, ex('lama', 'Running')])
    expect(dup).toEqual({ distanceKm: 2.8, exerciseName: 'Running' })
  })

  it('jarak beda jauh atau tanggal lain lolos', () => {
    expect(findImportDuplicate(run14(), [session({ sets: [set('easy', 3.5, 1)] })], exercises)).toBeNull()
    expect(
      findImportDuplicate(run14(), [session({ date: '2026-12-13', sets: [set('easy', 2.82, 1)] })], exercises),
    ).toBeNull()
  })

  it('dua ride mirip dalam satu batch tidak saling membunuh', () => {
    // Dedupe hanya lawan data lama; batch-nya sendiri tidak pernah diumpankan ke sini.
    const a = okItem('2026-12-12T12:14|bike|2.31|556|3')
    const b = okItem('2026-12-12T10:13|bike|2.34|504|2')
    expect(findImportDuplicate(a, [], exercises)).toBeNull()
    expect(findImportDuplicate(b, [], exercises)).toBeNull()
  })

  it('set strength tanpa jarak tidak dihitung', () => {
    expect(findImportDuplicate(run14(), [session({ sets: [set('pull')] })], exercises)).toBeNull()
  })
})

describe('findEmptyCardioSession', () => {
  it('sesi Cardio 15 Des dengan set 0 ketemu, yang berisi tidak', () => {
    const empty = session({ id: 'kosong', date: '2026-12-15', sets: [set('easy', 0, 0)] })
    const full = session({ id: 'isi', date: '2026-12-15', sets: [set('easy', 3, 1000)] })
    const upper = session({ id: 'upper', date: '2026-12-15', planName: 'Upper', sets: [] })
    expect(findEmptyCardioSession([full, upper, empty], '2026-12-15')?.id).toBe('kosong')
    expect(findEmptyCardioSession([full, upper], '2026-12-15')).toBeUndefined()
    expect(findEmptyCardioSession([empty], '2026-12-15', new Set(['kosong']))).toBeUndefined()
  })
})

describe('fmtImportDuration', () => {
  it('menit/detik/jam', () => {
    expect(fmtImportDuration(2591)).toBe('43 mnt 11 dtk')
    expect(fmtImportDuration(504)).toBe('8 mnt 24 dtk')
    expect(fmtImportDuration(4380)).toBe('1 j 13 mnt')
    expect(fmtImportDuration(1800)).toBe('30 mnt')
  })
})
