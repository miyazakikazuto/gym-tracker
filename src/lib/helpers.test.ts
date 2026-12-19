import { describe, it, expect } from 'vitest'
import { categoryOfExercise, categoryKeysOfExercise, exerciseIsDuration, getExerciseName, isCountedSession, normalizeRestSession, bestSetResult, fmtNumber, fmtInput, renumberExerciseSets, moveExerciseSets, toggleFlag, fixReversedSessionTimes, isRealSet, showLifterUI } from './helpers'
import { sbdBestLifts } from './sbd'
import { parseDecimal } from './parse'
import type { Exercise, Session, SessionSet } from '../types'

function mkSession(over: Partial<Session>): Session {
  return {
    id: 's1',
    date: '2026-08-20',
    planId: null,
    planName: 'Leg Day',
    note: '',
    startedAt: Date.now(),
    endedAt: Date.now(),
    sets: [],
    ...over,
  } as Session
}

describe('categoryOfExercise', () => {
  it('home alias → easy', () => {
    expect(categoryOfExercise({ category: 'home', muscleGroup: 'Dada' })).toBe('easy')
  })
  it('explicit category diutamakan', () => {
    expect(categoryOfExercise({ category: 'pull', muscleGroup: 'Dada' })).toBe('pull')
  })
  it('fallback muscleGroup Dada/Bahu/Trisep → push', () => {
    expect(categoryOfExercise({ muscleGroup: 'Dada' } as any)).toBe('push')
    expect(categoryOfExercise({ muscleGroup: 'Bahu' } as any)).toBe('push')
    expect(categoryOfExercise({ muscleGroup: 'Trisep' } as any)).toBe('push')
  })
  it('fallback Punggung/Bisep/Forearm → pull', () => {
    expect(categoryOfExercise({ muscleGroup: 'Punggung' } as any)).toBe('pull')
    expect(categoryOfExercise({ muscleGroup: 'Bisep' } as any)).toBe('pull')
  })
  it('fallback Kaki → leg, Cardio → cardio, Core/Lainnya → easy', () => {
    expect(categoryOfExercise({ muscleGroup: 'Kaki' } as any)).toBe('leg')
    expect(categoryOfExercise({ muscleGroup: 'Cardio' } as any)).toBe('cardio')
    expect(categoryOfExercise({ muscleGroup: 'Core' } as any)).toBe('easy')
    expect(categoryOfExercise({ muscleGroup: 'Lainnya' } as any)).toBe('easy')
  })
  it('muscleGroup kosong → fallback push', () => {
    expect(categoryOfExercise({ muscleGroup: '' } as any)).toBe('push')
    expect(categoryOfExercise({ muscleGroup: 'Unknown' } as any)).toBe('push')
  })
})

describe('categoryKeysOfExercise', () => {
  it('gabung category + extraCategories unik', () => {
    const ex = { id: '1', name: 'X', muscleGroup: 'Dada', equipment: 'Barbel', category: 'push', extraCategories: ['leg', 'push'] } as Exercise
    expect(categoryKeysOfExercise(ex)).toEqual(['push', 'leg'])
  })
  it('tanpa extraCategories', () => {
    const ex = { id: '1', name: 'X', muscleGroup: 'Kaki', equipment: 'Barbel' } as Exercise
    expect(categoryKeysOfExercise(ex)).toEqual(['leg'])
  })
})

describe('exerciseIsDuration', () => {
  it('type duration → true', () => {
    const exs = [{ id: 'a', name: 'Lari', muscleGroup: 'Cardio', equipment: '', type: 'duration' } as Exercise]
    expect(exerciseIsDuration(exs, 'a')).toBe(true)
  })
  it('type reps atau undefined → false', () => {
    const exs = [{ id: 'a', name: 'Bench', muscleGroup: 'Dada', equipment: '', type: 'reps' } as Exercise]
    expect(exerciseIsDuration(exs, 'a')).toBe(false)
    expect(exerciseIsDuration([], 'unknown')).toBe(false)
  })
})

describe('getExerciseName', () => {
  it('ditemukan → nama', () => {
    const exs = [{ id: 'abc123', name: 'Squat', muscleGroup: 'Kaki', equipment: '' } as Exercise]
    expect(getExerciseName(exs, 'abc123')).toBe('Squat')
  })
  it('terhapus → placeholder slice 6', () => {
    expect(getExerciseName([], 'abcdefghij')).toBe('[Terhapus abcdef]')
  })
})

describe('isCountedSession', () => {
  it('selesai leg day → counted true', () => {
    expect(isCountedSession(mkSession({ planName: 'Leg Day', endedAt: Date.now() }))).toBe(true)
  })
  it('endedAt null → false', () => {
    expect(isCountedSession(mkSession({ endedAt: null }))).toBe(false)
  })
  it('isExtra → false', () => {
    expect(isCountedSession(mkSession({ isExtra: true } as any))).toBe(false)
  })
  it('Rest Day → false', () => {
    expect(isCountedSession(mkSession({ planName: 'Rest Day' }))).toBe(false)
  })
  it('Rest Day berstiker → tetap false (bug 13 Okt)', () => {
    expect(isCountedSession(mkSession({ planName: '[C5-S05] Rest Day — 3×3' }))).toBe(false)
  })
  it('cardio case-insensitive → false', () => {
    expect(isCountedSession(mkSession({ planName: 'Cardio Lari' }))).toBe(false)
    expect(isCountedSession(mkSession({ planName: 'CARDIO' }))).toBe(false)
  })
  it('Skip prefix → false', () => {
    expect(isCountedSession(mkSession({ planName: 'Skip — sakit' }))).toBe(false)
    expect(isCountedSession(mkSession({ planName: '  skip lama' }))).toBe(false)
  })
  it('trim skip tidak match bila bukan prefix', () => {
    expect(isCountedSession(mkSession({ planName: 'Leg Skip' }))).toBe(true)
  })
})

describe('normalizeRestSession', () => {
  it('Rest rusak (stiker+extra+Berlangsung+set) → patch kanonis penuh', () => {
    const s = mkSession({
      planName: '[C5-S05] Rest Day — 3×3',
      isExtra: true,
      startedAt: 1000,
      endedAt: null,
      sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 0, reps: 0 } as never],
    })
    expect(normalizeRestSession(s)).toEqual({ planName: 'Rest', isExtra: false, endedAt: 1000, sets: [] })
  })
  it('Rest kanonis → patch kosong (idempoten)', () => {
    expect(normalizeRestSession(mkSession({ planName: 'Rest' }))).toEqual({})
  })
  it('Rest nama lama → patch ganti nama ke Rest', () => {
    expect(normalizeRestSession(mkSession({ planName: 'Rest Day' }))).toEqual({ planName: 'Rest' })
  })
  it('bukan rest → patch kosong', () => {
    expect(normalizeRestSession(mkSession({ planName: 'Leg Day' }))).toEqual({})
    expect(normalizeRestSession(mkSession({ planName: '[C1-S01] Leg Day — 3×5' }))).toEqual({})
  })
})

describe('bestSetResult', () => {
  it('pilih weight tertinggi', () => {
    const sessions = [
      mkSession({ id: 's1', date: '2026-08-10', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 50, reps: 5 } as any] }),
      mkSession({ id: 's2', date: '2026-08-11', endedAt: Date.now(), sets: [{ id: 'y', exerciseId: 'e1', setNumber: 1, weightKg: 60, reps: 3 } as any] }),
    ]
    expect(bestSetResult(sessions, 'exclude', 'e1')).toEqual(expect.objectContaining({ weightKg: 60, reps: 3 }))
  })
  it('distanceKm >0 bila weight 0', () => {
    const sessions = [
      mkSession({ id: 's1', date: '2026-08-10', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 0, reps: 0, distanceKm: 5 } as any] }),
    ]
    expect(bestSetResult(sessions, 'exclude', 'e1')?.distanceKm).toBe(5)
  })
  it('durationSec fallback bila weight & distance 0', () => {
    const sessions = [
      mkSession({ id: 's1', date: '2026-08-10', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 0, reps: 0, durationSec: 120 } as any] }),
    ]
    expect(bestSetResult(sessions, 'exclude', 'e1')?.durationSec).toBe(120)
  })
  it('skip set tanpa data (0, null, 0)', () => {
    const sessions = [
      mkSession({ id: 's1', date: '2026-08-10', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 0, reps: 0 } as any] }),
    ]
    expect(bestSetResult(sessions, 'exclude', 'e1')).toBeNull()
  })
  it('excludeId & endedAt null dilewati', () => {
    const sessions = [
      mkSession({ id: 'exclude', date: '2026-08-11', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 100, reps: 1 } as any] }),
      mkSession({ id: 's2', date: '2026-08-10', endedAt: null, sets: [{ id: 'y', exerciseId: 'e1', setNumber: 1, weightKg: 200, reps: 1 } as any] }),
    ]
    expect(bestSetResult(sessions, 'exclude', 'e1')).toBeNull()
  })
  it('tie-break tanggal terbaru', () => {
    const sessions = [
      mkSession({ id: 's1', date: '2026-08-10', endedAt: Date.now(), sets: [{ id: 'x', exerciseId: 'e1', setNumber: 1, weightKg: 50, reps: 5 } as any] }),
      mkSession({ id: 's2', date: '2026-08-11', endedAt: Date.now(), sets: [{ id: 'y', exerciseId: 'e1', setNumber: 1, weightKg: 50, reps: 5 } as any] }),
    ]
    // kedua 50kg, yang terbaru s2 menang karena date lebih besar
    expect(bestSetResult(sessions, 'exclude', 'e1')?.weightKg).toBe(50)
    // tidak bisa bedakan selain primary, tapi pastika tidak null
    expect(bestSetResult(sessions, 'exclude', 'e1')).not.toBeNull()
  })
})

describe('fmtNumber', () => {
  it('bulat → tanpa desimal', () => { expect(fmtNumber(10)).toBe('10') })
  it('pecahan → koma', () => { expect(fmtNumber(10.5)).toBe('10,5') })
  it('0,5 rounding bukan di fmtNumber (sudah di e1rmStr) → tampil apa adanya', () => { expect(fmtNumber(10.25)).toBe('10,3') })
})

describe('fmtInput', () => {
  it('tidak membulatkan: 2.29 tetap 2,29', () => { expect(fmtInput(2.29)).toBe('2,29') })
  it('bulat tetap polos', () => { expect(fmtInput(10)).toBe('10') })
  it('round-trip via parseDecimal tidak merusak data', () => {
    for (const n of [2.29, 10.5, 27.5, 0.5]) {
      expect(parseDecimal(fmtInput(n))).toBe(n)
    }
  })
})

describe('renumberExerciseSets (hapus set → nomor dirapikan 1..n)', () => {
  const mkSet = (id: string, exerciseId: string, setNumber: number, weightKg = 10): SessionSet => ({
    id, exerciseId, setNumber, weightKg, reps: 8,
  })
  const nums = (sets: SessionSet[], ex = 'ex1') =>
    sets.filter((s) => s.exerciseId === ex).map((s) => s.setNumber)

  it('hapus set #1: 2,3,4 jadi 1,2,3 (kasus screenshot)', () => {
    const sets = [mkSet('a', 'ex1', 2), mkSet('b', 'ex1', 3), mkSet('c', 'ex1', 4)]
    expect(nums(renumberExerciseSets(sets, 'ex1'))).toEqual([1, 2, 3])
  })
  it('hapus set tengah: 1,3 jadi 1,2', () => {
    const sets = [mkSet('a', 'ex1', 1), mkSet('b', 'ex1', 3)]
    expect(nums(renumberExerciseSets(sets, 'ex1'))).toEqual([1, 2])
  })
  it('gerakan lain tidak ikut berubah', () => {
    const sets = [mkSet('a', 'ex1', 2), mkSet('b', 'ex2', 2), mkSet('c', 'ex2', 3)]
    const r = renumberExerciseSets(sets, 'ex1')
    expect(nums(r, 'ex1')).toEqual([1])
    expect(nums(r, 'ex2')).toEqual([2, 3])
  })
  it('beban/rep tiap set tetap sama, hanya nomor berubah', () => {
    const sets = [mkSet('a', 'ex1', 2, 15), mkSet('b', 'ex1', 3, 20)]
    const r = renumberExerciseSets(sets, 'ex1')
    expect(r.map((s) => [s.setNumber, s.weightKg])).toEqual([[1, 15], [2, 20]])
  })
  it('urungkan hapus: nomor ganda ikut dirapikan', () => {
    // Hapus #1 lalu urungkan: [A#1, B#1, C#2] → [1, 2, 3]
    const sets = [mkSet('a', 'ex1', 1), mkSet('b', 'ex1', 1), mkSet('c', 'ex1', 2)]
    expect(nums(renumberExerciseSets(sets, 'ex1'))).toEqual([1, 2, 3])
  })
})

describe('moveExerciseSets (pindah urutan gerakan ↑ ↓)', () => {
  const mkSet = (id: string, exerciseId: string, setNumber: number, weightKg = 10): SessionSet => ({
    id, exerciseId, setNumber, weightKg, reps: 8,
  })
  const orderOf = (sets: SessionSet[]) => {
    const order: string[] = []
    for (const s of sets) if (!order.includes(s.exerciseId)) order.push(s.exerciseId)
    return order
  }
  // exA 2 set, exB 1 set, exC 1 set
  const base = [
    mkSet('a1', 'exA', 1), mkSet('a2', 'exA', 2),
    mkSet('b1', 'exB', 1),
    mkSet('c1', 'exC', 1),
  ]

  it('gerakan tengah naik: B ke atas → B, A, C', () => {
    expect(orderOf(moveExerciseSets(base, 'exB', -1))).toEqual(['exB', 'exA', 'exC'])
  })
  it('gerakan tengah turun: B ke bawah → A, C, B', () => {
    expect(orderOf(moveExerciseSets(base, 'exB', 1))).toEqual(['exA', 'exC', 'exB'])
  })
  it('paling atas naik / paling bawah turun: tidak berubah', () => {
    expect(moveExerciseSets(base, 'exA', -1)).toBe(base)
    expect(moveExerciseSets(base, 'exC', 1)).toBe(base)
  })
  it('gerakan tidak dikenal: tidak berubah', () => {
    expect(moveExerciseSets(base, 'exX', -1)).toBe(base)
  })
  it('set dalam gerakan tetap berurutan & datanya utuh', () => {
    const r = moveExerciseSets(base, 'exB', -1)
    expect(r.filter((s) => s.exerciseId === 'exA').map((s) => [s.setNumber, s.weightKg]))
      .toEqual([[1, 10], [2, 10]])
    expect(r.map((s) => s.id)).toEqual(['b1', 'a1', 'a2', 'c1'])
  })
})

describe('toggleFlag (hide/unhide tambah set cepat)', () => {
  it('id belum ada → true', () => {
    expect(toggleFlag({}, 'exA')).toEqual({ exA: true })
  })
  it('true → false dan sebaliknya', () => {
    expect(toggleFlag({ exA: true }, 'exA')).toEqual({ exA: false })
    expect(toggleFlag({ exA: false }, 'exA')).toEqual({ exA: true })
  })
  it('id lain tidak berubah, record lama tidak dimutasi', () => {
    const m = { exA: true, exB: false }
    const r = toggleFlag(m, 'exB')
    expect(r).toEqual({ exA: true, exB: true })
    expect(m).toEqual({ exA: true, exB: false })
  })
})

describe('fixReversedSessionTimes (sesi selesai < mulai → mulai = selesai − 90 mnt)', () => {
  const mk = (startedAt: number, endedAt: number | null) =>
    ({ id: 'x', startedAt, endedAt }) as Session

  it('sesi kebalik: mulai digeser ke selesai − 90 menit, selesai tidak berubah', () => {
    const s = mk(1788152400000, 1788147053058)
    const r = fixReversedSessionTimes([s])
    expect(r[0].startedAt).toBe(1788147053058 - 90 * 60 * 1000)
    expect(r[0].endedAt).toBe(1788147053058)
    expect(r[0]).not.toBe(s)
  })
  it('sesi normal, sesi berjalan, dan mulai = selesai: tidak berubah (referensi sama)', () => {
    const ok = mk(1000, 2000)
    const running = mk(1000, null)
    const equal = mk(1000, 1000)
    const r = fixReversedSessionTimes([ok, running, equal])
    expect(r[0]).toBe(ok)
    expect(r[1]).toBe(running)
    expect(r[2]).toBe(equal)
  })
  it('campuran: hanya yang kebalik yang berubah', () => {
    const bad = mk(5000, 4000)
    const good = mk(1000, 2000)
    const r = fixReversedSessionTimes([bad, good])
    expect(r[0].startedAt).toBe(4000 - 90 * 60 * 1000)
    expect(r[1]).toBe(good)
  })
})

describe('bersih-bersih 19 Des 2026', () => {
  it('isRealSet: beban x 0 rep bukan set nyata; rep/durasi/jarak nyata', () => {
    expect(isRealSet({ reps: 0 })).toBe(false)
    expect(isRealSet({ reps: 1 })).toBe(true)
    expect(isRealSet({ reps: 0, durationSec: 30 })).toBe(true)
    expect(isRealSet({ reps: 0, distanceKm: 3.74 })).toBe(true)
  })
  it('SBD: 200kg x 0 rep tidak jadi PR', () => {
    const ex = [{ id: 'sq', name: 'Squat', muscleGroup: 'Kaki', equipment: 'Barbell' }] as Exercise[]
    const ses = [mkSession({ sets: [
      { id: 'a', exerciseId: 'sq', setNumber: 1, weightKg: 200, reps: 0 },
      { id: 'b', exerciseId: 'sq', setNumber: 2, weightKg: 75, reps: 1 },
    ] })]
    expect(sbdBestLifts(ses, ex).find((l) => l.key === 'squat')?.best).toBe(75)
  })
  it('UI lifter sembunyi saat autoregulasi, kembali saat mati', () => {
    expect(showLifterUI({ autoRegMode: true })).toBe(false)
    expect(showLifterUI({ autoRegMode: false })).toBe(true)
    expect(showLifterUI({})).toBe(true)
  })
})
