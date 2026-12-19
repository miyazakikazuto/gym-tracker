import { describe, expect, it } from 'vitest'
import type { Exercise, Session, SessionSet } from '../types'
import { buildTemplateSets, cleanEmptySets, lastSameTypeSession, openDurationLabel, stuckSessions } from './quickStart'
import { setsPerMuscle } from './muscleSets'

const EX: Exercise[] = [
  { id: 'pullup', name: 'Pull-Up', muscleGroup: 'Punggung', equipment: 'Bodyweight', category: 'pull' },
  { id: 'row', name: 'Single DB Row', muscleGroup: 'Punggung', equipment: 'Dumbbell', category: 'pull' },
  { id: 'plank', name: 'Plank', muscleGroup: 'Core', equipment: 'Bodyweight', category: 'easy', type: 'duration' },
  { id: 'run', name: 'Easy Running', muscleGroup: 'Cardio', equipment: 'Bodyweight', category: 'cardio', type: 'duration' },
]

let n = 0
const set = (exerciseId: string, setNumber: number, patch: Partial<SessionSet> = {}): SessionSet => ({
  id: `s${++n}`, exerciseId, setNumber, weightKg: 0, reps: 0, ...patch,
})
const sess = (patch: Partial<Session>): Session => ({
  id: 'x', date: '2026-12-18', planId: null, planName: 'Upper', note: '',
  startedAt: 0, endedAt: 1, sets: [], ...patch,
})

const upper18 = sess({
  id: 'u18', date: '2026-12-18',
  sets: [
    set('pullup', 1, { reps: 5 }), set('pullup', 2, { reps: 4 }), set('pullup', 3, { reps: 3 }),
    set('row', 1, { weightKg: 8, reps: 10 }), set('row', 2, { weightKg: 10, reps: 8 }),
    set('row', 3, { weightKg: 10, reps: 0 }), // kosong — tidak disalin
    set('plank', 1, { durationSec: 60 }),
    set('run', 1, { durationSec: 600, distanceKm: 1.5 }), // cardio — dilewati
  ],
})
const upperOld = sess({
  id: 'u10', date: '2026-12-10',
  sets: [set('row', 1, { weightKg: 12, reps: 6 }), set('row', 2, { weightKg: 99, reps: 0 })],
})

describe('lastSameTypeSession', () => {
  it('jenis sama, selesai, terbaru; cardio dan sesi terbuka bukan sumber', () => {
    const all = [
      upperOld, upper18,
      sess({ id: 'leg', date: '2026-12-19', planName: 'Lower', sets: [set('row', 1, { weightKg: 10, reps: 5 })] }),
      sess({ id: 'open', date: '2026-12-19', endedAt: null, sets: [set('pullup', 1, { reps: 5 })] }),
      sess({ id: 'kosong', date: '2026-12-19', sets: [set('pullup', 1)] }),
    ]
    expect(lastSameTypeSession(all, EX, 'pull')?.id).toBe('u18')
    expect(lastSameTypeSession(all, EX, 'cardio')).toBeUndefined()
    expect(lastSameTypeSession(all, EX, 'push')).toBeUndefined()
  })
})

describe('buildTemplateSets', () => {
  it('gerakan+jumlah set sama, rep kosong, beban autoregulasi dari set terbaik nyata', () => {
    let i = 0
    const out = buildTemplateSets(upper18, [upperOld, upper18], EX, 'light', () => `t${++i}`)
    expect(out.map((s) => s.exerciseId)).toEqual(['pullup', 'pullup', 'pullup', 'row', 'row', 'plank'])
    expect(out.every((s) => s.reps === 0)).toBe(true)
    // Row: terbaik nyata 12 kg (99 x 0 rep diabaikan) x 80% = tambatan 9,5;
    // pola sesi lalu 8/10 dijaga: 8/10 x 9,5 = 7,6 -> 7,5, set terberat 9,5
    expect(out.filter((s) => s.exerciseId === 'row').map((s) => s.weightKg)).toEqual([7.5, 9.5])
    expect(out.filter((s) => s.exerciseId === 'pullup').every((s) => s.weightKg === 0)).toBe(true)
    expect(out.find((s) => s.exerciseId === 'plank')).toMatchObject({ weightKg: 0, durationSec: 0 })
  })

  it('tanpa intensitas beban sesi lalu disalin apa adanya', () => {
    const out = buildTemplateSets(upper18, [upperOld, upper18], EX, undefined, () => 't')
    expect(out.filter((s) => s.exerciseId === 'row').map((s) => s.weightKg)).toEqual([8, 10])
  })

  it('ramp dipertahankan, ditambatkan ke autoregulasi', () => {
    const exs: Exercise[] = [...EX, { id: 'legpress', name: 'Leg Press', muscleGroup: 'Kaki', equipment: 'Machine', category: 'leg' }]
    const last = (weights: number[]) => sess({
      id: 'last', date: '2026-12-19', planName: 'Lower',
      sets: weights.map((w, i) => set('legpress', i + 1, { weightKg: w, reps: 6 })),
    })
    const kg = (src: Session, all: Session[], intensity: 'light' | 'medium' | 'heavy') =>
      buildTemplateSets(src, all, exs, intensity, () => 't').map((s) => s.weightKg)

    // 70/80/90, terbaik 90: Sedang tambatan 81 -> 63/72/81; Ringan 72 -> 56/64/72
    const ramp = last([70, 80, 90])
    expect(kg(ramp, [ramp], 'medium')).toEqual([63, 72, 81])
    expect(kg(ramp, [ramp], 'light')).toEqual([56, 64, 72])
    // Set tunggal = tambatan; rata tetap rata
    expect(kg(last([90]), [ramp], 'medium')).toEqual([81])
    expect(kg(last([80, 80, 80]), [ramp], 'medium')).toEqual([81, 81, 81])
    // Terbaik sepanjang riwayat di atas terberat sesi lalu: Berat boleh lewat
    const pr = sess({ id: 'pr', date: '2026-12-01', planName: 'Lower', sets: [set('legpress', 1, { weightKg: 100, reps: 3 })] })
    expect(kg(ramp, [pr, ramp], 'heavy')).toEqual([78, 89, 100])
  })

  it('bodyweight berbeban tambahan dan top 0 tetap tanpa beban', () => {
    const src = sess({
      id: 'bw', sets: [
        set('pullup', 1, { weightKg: 5, reps: 4 }), set('pullup', 2, { weightKg: 5, reps: 3 }),
        set('row', 1, { reps: 10 }), set('row', 2, { reps: 8 }),
      ],
    })
    const out = buildTemplateSets(src, [upperOld, src], EX, 'heavy', () => 't')
    expect(out.every((s) => s.weightKg === 0)).toBe(true)
  })
})

describe('cleanEmptySets + setsPerMuscle', () => {
  it('set kosong dibuang, nomor dirapikan, semua kosong = kosong', () => {
    const sets = [set('row', 1, { weightKg: 10, reps: 8 }), set('row', 2, { weightKg: 10 }), set('row', 3, { weightKg: 10, reps: 6 })]
    expect(cleanEmptySets(sets).map((s) => s.setNumber)).toEqual([1, 2])
    expect(cleanEmptySets([set('row', 1, { weightKg: 10 })])).toEqual([])
  })

  it('set kosong di sesi selesai tidak dihitung per otot', () => {
    const s = sess({ sets: [set('pullup', 1, { reps: 5 }), set('pullup', 2), set('pullup', 3)] })
    expect(setsPerMuscle([s], EX, false).find((r) => r.muscle === 'Punggung')?.sets).toBe(1)
  })
})

describe('stuckSessions', () => {
  const H = 3600000
  it('terbuka >3 jam saja, tertua dulu, Rest dilewati', () => {
    const now = 100 * H
    const all = [
      sess({ id: 'baru', endedAt: null, startedAt: now - 2 * H }),
      sess({ id: 'pas3', endedAt: null, startedAt: now - 3 * H }),
      sess({ id: 'lama', endedAt: null, startedAt: now - 5 * H }),
      sess({ id: 'paling', endedAt: null, startedAt: now - 20 * H }),
      sess({ id: 'selesai', endedAt: now, startedAt: now - 20 * H }),
      sess({ id: 'rest', endedAt: null, startedAt: now - 20 * H, planName: 'Rest' }),
    ]
    expect(stuckSessions(all, now).map((s) => s.id)).toEqual(['paling', 'lama'])
    expect(openDurationLabel(now - 5 * H - 20 * 60000, now)).toBe('5 jam 20 menit')
    expect(openDurationLabel(now - 20 * H, now)).toBe('20 jam')
  })
})
