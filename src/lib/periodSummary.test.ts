import { describe, it, expect } from 'vitest'
import {
  formatPeriodForAI,
  weekWindow,
  monSunWeekAgo,
  fmtRange,
  monthWindow,
  prevWeekWindow,
  prevMonthWindow,
  listWeekOptions,
  listMonthOptions,
  cardioWeekTotal,
  cardioWeekStatus,
  cardioCategoryOf,
  cardioMonthBreakdown,
  weeksInMonthWindow,
  cardioMonthAvgWeekly,
} from './periodSummary'
import type { Bodyweight, Exercise, Session } from '../types'

const exercises: Exercise[] = [
  { id: 'squat', name: 'Squat', muscleGroup: 'Kaki', equipment: 'Barbell' },
  { id: 'bench', name: 'Bench Press', muscleGroup: 'Dada', equipment: 'Barbell' },
  { id: 'pu', name: 'Pull-Up', muscleGroup: 'Punggung', equipment: 'Bodyweight' },
  { id: 'tread', name: 'Treadmill', muscleGroup: 'Cardio', equipment: 'Machine' },
]

function mkSession(id: string, date: string, sets: Session['sets'], over: Partial<Session> = {}): Session {
  return {
    id,
    date,
    planId: null,
    planName: 'Leg Day',
    note: '',
    startedAt: Date.UTC(2026, 7, 26, 5),
    endedAt: Date.UTC(2026, 7, 26, 6),
    sets,
    ...over,
  }
}

const WIN = { start: '2026-08-24', end: '2026-08-30' }
const PREV = { start: '2026-08-17', end: '2026-08-23' }

describe('cardioWeekTotal / cardioWeekStatus', () => {
  const set = (exerciseId: string, distanceKm: number, durationSec: number) => ({
    id: `${exerciseId}-${distanceKm}`, exerciseId, setNumber: 1, weightKg: 0, reps: 0, durationSec, distanceKm,
  })
  it('jumlah 2 sesi seminggu; sesi minggu lain & berjalan dikecualikan', () => {
    const sessions = [
      mkSession('a', '2026-08-25', [set('tread', 5, 1800)]),
      mkSession('b', '2026-08-27', [set('tread', 7.4, 2400)]),
      mkSession('c', '2026-08-20', [set('tread', 100, 9999)]),
      mkSession('d', '2026-08-26', [set('tread', 50, 9999)], { endedAt: null }),
      mkSession('e', '2026-08-26', [set('squat', 0, 0)]),
    ]
    const t = cardioWeekTotal(sessions, exercises, WIN)
    expect(t.dist).toBeCloseTo(12.4)
    expect(t.dur).toBe(4200)
    expect(t.sessions).toBe(2)
  })
  it('status kurang/pas/lebih vs 8-16 km setara lari', () => {
    expect(cardioWeekStatus(6)).toEqual({ status: 'kurang', diff: expect.closeTo(2) })
    expect(cardioWeekStatus(8).status).toBe('pas')
    expect(cardioWeekStatus(16).status).toBe('pas')
    expect(cardioWeekStatus(21)).toEqual({ status: 'lebih', diff: 5 })
  })
  it('equiv: sepeda dihitung 1:3 setara lari, dist tetap mentah', () => {
    const exs: Exercise[] = [
      { id: 'bike', name: 'Bike', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
      { id: 'run', name: 'Easy Running', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    ]
    const sessions = [
      mkSession('a', '2026-08-25', [set('bike', 29.7, 7080)]),
      mkSession('b', '2026-08-27', [set('run', 2.8, 1620)]),
    ]
    const t = cardioWeekTotal(sessions, exs, WIN)
    expect(t.dist).toBeCloseTo(32.5)
    expect(t.equiv).toBeCloseTo(12.7) // 29,7/3 + 2,8
  })
})

describe('listWeekOptions / listMonthOptions', () => {
  it('tanpa data → hanya periode berjalan', () => {
    const w = listWeekOptions([], '2026-08-26')
    expect(w).toHaveLength(1)
    expect(w[0].start).toBe('2026-08-24') // Senin
    expect(w[0].label).toBe('24–30 Agu 2026')

    const m = listMonthOptions([], '2026-08-26')
    expect(m).toHaveLength(1)
    expect(m[0].label).toBe('Agu 2026')
  })

  it('span data Juni→Agustus: bulan terurut terbaru dulu, termasuk bulan berjalan', () => {
    const sessions = [
      mkSession('a', '2026-06-15', []),
      mkSession('b', '2026-07-02', []),
      mkSession('c', '2026-08-10', []),
    ]
    const m = listMonthOptions(sessions, '2026-08-26')
    expect(m.map((o) => o.label)).toEqual(['Agu 2026', 'Jul 2026', 'Jun 2026'])
    expect(m[2]).toMatchObject({ start: '2026-06-01', end: '2026-06-30' })
  })

  it('minggu lintas bulan memakai label rentang dua bulan; cap 52', () => {
    const cross = listWeekOptions([mkSession('a', '2026-08-30', [])], '2026-09-01')
    const newest = cross[0]
    expect(newest.label).toContain('Agu')
    expect(newest.label).toContain('Sep')

    // cap: sesi pertama >1 tahun lalu → maksimal 52 MINGGU TERBARU (yang tua dipangkas)
    const old = listWeekOptions([mkSession('b', '2024-01-05', [])], '2026-08-26')
    expect(old).toHaveLength(52)
    expect(old[0].start).toBe(weekWindow('2026-08-26').start)
    expect(old[51].start).toBe('2025-09-01') // tepat 51 minggu sebelum minggu berjalan
  })
})

describe('windows', () => {
  it('weekWindow Senin–Minggu (sama dengan kartu Progress)', () => {
    // 26 Agu 2026 = Rabu → Senin 24 Agu s.d. Minggu 30 Agu
    const w = weekWindow('2026-08-26')
    expect(w.start).toBe('2026-08-24')
    expect(w.end).toBe('2026-08-30')
    // Minggu tetap minggu yang sama, Senin buka minggu baru
    expect(weekWindow('2026-08-30').start).toBe('2026-08-24')
    expect(weekWindow('2026-08-31').start).toBe('2026-08-31')
  })

  it('monSunWeekAgo: offset 0 = Senin–Minggu berjalan (Kamis 24 Sep → 21–27)', () => {
    expect(monSunWeekAgo('2026-09-24', 0)).toEqual({ start: '2026-09-21', end: '2026-09-27' })
    expect(monSunWeekAgo('2026-09-24', 1)).toEqual({ start: '2026-09-14', end: '2026-09-20' })
  })

  it('monSunWeekAgo edge: Minggu masuk week sama, Senin buka week baru', () => {
    expect(monSunWeekAgo('2026-09-27', 0)).toEqual({ start: '2026-09-21', end: '2026-09-27' })
    expect(monSunWeekAgo('2026-09-28', 0)).toEqual({ start: '2026-09-28', end: '2026-10-04' })
  })

  it('monSunWeekAgo offset negatif dijepit ke 0', () => {
    expect(monSunWeekAgo('2026-09-24', -2)).toEqual({ start: '2026-09-21', end: '2026-09-27' })
  })

  it('fmtRange label rentang se-bulan & lintas bulan', () => {
    expect(fmtRange({ start: '2026-09-21', end: '2026-09-27' })).toBe('21–27 Sep 2026')
    expect(fmtRange({ start: '2026-09-28', end: '2026-10-04' })).toBe('28 Sep – 04 Okt 2026')
  })

  it('monthWindow batas bulan & tahun kabisat', () => {
    expect(monthWindow('2026-08-26').end).toBe('2026-08-31')
    expect(monthWindow('2024-02-10').end).toBe('2024-02-29') // kabisat
  })

  it('prevMonthWindow dari Januari → Desember tahun lalu', () => {
    const p = prevMonthWindow({ start: '2027-01-01', end: '2027-01-31' })
    expect(p.start).toBe('2026-12-01')
    expect(p.end).toBe('2026-12-31')
  })

  it('prevWeekWindow geser tepat 7 hari', () => {
    const p = prevWeekWindow(WIN)
    expect(p.start).toBe('2026-08-17')
    expect(p.end).toBe('2026-08-23')
  })
})

describe('formatPeriodForAI', () => {
  it('periode kosong', () => {
    const out = formatPeriodForAI({ sessions: [], exercises, bodyweights: [], window: WIN })
    expect(out).toContain('Tidak ada sesi selesai dalam periode ini.')
  })

  it('agregasi sesi selesai saja + total + per otot + per gerakan', () => {
    const s1 = mkSession('a', '2026-08-25', [
      { id: 'x1', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 },
      { id: 'x2', exerciseId: 'squat', setNumber: 2, weightKg: 100, reps: 5 },
    ])
    const s2 = mkSession('b', '2026-08-27', [
      { id: 'y1', exerciseId: 'bench', setNumber: 1, weightKg: 60, reps: 5 },
      { id: 'y2', exerciseId: 'tread', setNumber: 1, weightKg: 0, reps: 0, durationSec: 1200, distanceKm: 3.2 },
    ], { planName: 'Push Day' })
    const running = mkSession('z', '2026-08-28', [{ id: 'z1', exerciseId: 'squat', setNumber: 1, weightKg: 999, reps: 5 }], { endedAt: null })

    const out = formatPeriodForAI({ sessions: [s1, s2, running], exercises, bodyweights: [], window: WIN })
    expect(out).toContain('Rekap Mingguan Latihan — 24–30 Agu 2026')
    expect(out).toContain('Sesi selesai: 2 (Leg Day · Push Day)')
    expect(out).toContain('- Kaki: 2 set · Kurang')
    expect(out).toContain('- Dada: 1 set · Kurang')
    expect(out).toContain('- Trisep: 0,5 set · Kurang') // secondary bench, dulu hilang
    expect(out).toContain('Cardio: 3,2 km setara lari (target 8–16 · Kurang 4,8 km)')
    expect(out).toContain('- Treadmill: 3,2 km · 20 mnt · pace 6:15/km')
    expect(out).toContain('terbaik 100kg×5')
    expect(out).not.toContain('999') // sesi berjalan tidak dihitung
  })

  it('delta volume vs periode lalu: naik / turun / baru', () => {
    const cur = mkSession('c', '2026-08-26', [
      { id: 'c1', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }, // vol 500
      { id: 'c2', exerciseId: 'bench', setNumber: 1, weightKg: 60, reps: 5 }, // vol 300
    ])
    const old = mkSession('o', '2026-08-18', [
      { id: 'o1', exerciseId: 'squat', setNumber: 1, weightKg: 90, reps: 5 }, // vol 450
    ])

    const out = formatPeriodForAI({
      sessions: [cur, old], exercises, bodyweights: [], window: WIN, prev: PREV,
    })
    expect(out).toMatch(/Squat[^\n]*↑50 kg vs periode lalu/)
    expect(out).toMatch(/Bench Press[^\n]*baru periode ini/)
  })

  it('berat badan: ≥2 entri → delta; 1 entri → nilai tunggal', () => {
    const bw: Bodyweight[] = [
      { id: '2026-08-24', date: '2026-08-24', kg: 70.2 },
      { id: '2026-08-29', date: '2026-08-29', kg: 69.8 },
    ]
    const s = mkSession('a', '2026-08-25', [{ id: 'x', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }])
    let out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: bw, window: WIN })
    expect(out).toContain('Berat badan: 70,2 → 69,8 kg (−0,4)')

    out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: [bw[0]], window: WIN })
    expect(out).toContain('Berat badan: 70,2 kg')
  })

  it('berat badan: 1 entri dalam window + riwayat sebelum window → delta vs lastBefore', () => {
    const bw: Bodyweight[] = [
      { id: '2026-08-23', date: '2026-08-23', kg: 70.2 },
      { id: '2026-08-29', date: '2026-08-29', kg: 69.8 },
    ]
    const s = mkSession('a', '2026-08-25', [{ id: 'x', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }])
    const out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: bw, window: WIN })
    // sebelum fix: hanya "69,8 kg" tanpa delta; setelah fix harus 70,2 → 69,8 (−0,4)
    expect(out).toContain('Berat badan: 70,2 → 69,8 kg (−0,4)')
  })

  it('berat badan: 1 entri tanpa riwayat → tetap nilai tunggal tanpa panah', () => {
    const bw: Bodyweight[] = [{ id: '2026-08-29', date: '2026-08-29', kg: 69.8 }]
    const s = mkSession('a', '2026-08-25', [{ id: 'x', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }])
    const out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: bw, window: WIN })
    expect(out).toContain('Berat badan: 69,8 kg')
    expect(out).not.toContain('→')
  })

  it('berat badan: 2 entri dalam window tanpa riwayat → delta internal (kompatibilitas)', () => {
    const bw: Bodyweight[] = [
      { id: '2026-08-24', date: '2026-08-24', kg: 71 },
      { id: '2026-08-29', date: '2026-08-29', kg: 70.2 },
    ]
    const s = mkSession('a', '2026-08-25', [{ id: 'x', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }])
    const out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: bw, window: WIN })
    expect(out).toContain('Berat badan: 71 → 70,2 kg')
  })

  it('volume bodyweight: Pull-Up pakai berat badan terakhir', () => {
    const bw: Bodyweight[] = [{ id: '2026-08-24', date: '2026-08-24', kg: 56 }]
    const s = mkSession('a', '2026-08-25', [
      { id: 'x', exerciseId: 'pu', setNumber: 1, weightKg: 5, reps: 4 }, // (56 + 5) × 4 = 244
    ])
    const out = formatPeriodForAI({ sessions: [s], exercises, bodyweights: bw, window: WIN })
    expect(out).toContain('244 kg volume')
    expect(out).toContain('- Punggung: 1 set · Kurang')
  })
})

describe('cardioCategoryOf / cardioMonthBreakdown / weeksInMonthWindow', () => {
  const exs: Exercise[] = [
    { id: 'jk', name: 'Jalan Kaki', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    { id: 'hik', name: 'Hiking', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    { id: 'run', name: 'Easy Running', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    { id: 'tm', name: 'Treadmill', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    { id: 'bike', name: 'Stationary Bike', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
  ]
  const cSet = (exerciseId: string, distanceKm: number, durationSec: number, elevationM = 0) => ({
    id: `${exerciseId}-${distanceKm}-${durationSec}`, exerciseId, setNumber: 1, weightKg: 0, reps: 0, durationSec, distanceKm, elevationM,
  })
  it('cardioCategoryOf 6 kategori (treadmill sebelum running)', () => {
    expect(cardioCategoryOf('Jalan Kaki')).toBe('jalan')
    expect(cardioCategoryOf('Hiking Trail Ungaran')).toBe('hiking')
    expect(cardioCategoryOf('Easy Running')).toBe('running')
    expect(cardioCategoryOf('Treadmill')).toBe('treadmill')
    expect(cardioCategoryOf('Stationary Bike')).toBe('bike')
    expect(cardioCategoryOf('Bike')).toBe('bike')
    expect(cardioCategoryOf('Lari Pagi')).toBe('running')
    expect(cardioCategoryOf('Interval Run')).toBe('running')
  })
  it('breakdown September: 6 kategori, treadmill elev 0 tidak campur running', () => {
    const m = monthWindow('2026-09-15') // 2026-09-01 — 2026-09-30
    const sessions = [
      mkSession('a', '2026-09-05', [cSet('jk', 5, 1800, 20)]),
      mkSession('b', '2026-09-10', [cSet('hik', 4, 2000, 300), cSet('run', 3, 1200, 50)]),
      mkSession('c', '2026-09-12', [cSet('tm', 6, 1800, 0)]),
      mkSession('f', '2026-09-20', [cSet('bike', 7, 1500, 10)]),
      mkSession('d', '2026-08-20', [cSet('jk', 99, 9999)]), // luar bulan
      mkSession('e', '2026-09-15', [cSet('jk', 2, 600)], { endedAt: null }), // berjalan
    ]
    const { total, byCat } = cardioMonthBreakdown(sessions, exs, m)
    expect(total.dist).toBeCloseTo(25)
    expect(total.equiv).toBeCloseTo(25 - 7 + 7 / 3) // sepeda 7 km → setara 2,33
    expect(total.sessions).toBe(4)
    const jalan = byCat.find((c) => c.key === 'jalan')!
    const hik = byCat.find((c) => c.key === 'hiking')!
    const run = byCat.find((c) => c.key === 'running')!
    const tm = byCat.find((c) => c.key === 'treadmill')!
    const bike = byCat.find((c) => c.key === 'bike')!
    expect(jalan.dist).toBeCloseTo(5)
    expect(hik.dist).toBeCloseTo(4)
    expect(hik.elev).toBe(300)
    expect(run.elev).toBe(50)
    expect(tm.elev).toBe(0) // tidak terdilusi ke running
    expect(bike.dist).toBeCloseTo(7)
    expect(bike.equiv).toBeCloseTo(7 / 3)
    expect(bike.elev).toBe(10)
    expect(byCat.find((c) => c.key === 'lain')).toBeUndefined()
  })
  it('weeksInMonth: bulan penuh 31 hari =5, bulan berjalan 09 Sep =2, kabisat Feb 2024=5', () => {
    expect(weeksInMonthWindow({ start: '2026-09-01', end: '2026-09-30' }, '2026-09-09')).toBe(2) // 9 hari → 2 minggu
    expect(weeksInMonthWindow({ start: '2026-09-01', end: '2026-09-30' }, '2026-09-30')).toBe(5) // 30 hari →5
    expect(weeksInMonthWindow({ start: '2024-02-01', end: '2024-02-29' }, '2024-02-29')).toBe(5) // 29 hari →5
    expect(cardioMonthAvgWeekly(18, 2)).toBe(9)
  })
  it('sesi mix jalan+hiking dalam 1 sesi: sesi dihitung di kedua kategori tapi total 1', () => {
    const m = monthWindow('2026-09-15')
    const sessions = [mkSession('mix', '2026-09-10', [cSet('jk', 2, 600), cSet('hik', 3, 900, 100)])]
    const { total, byCat } = cardioMonthBreakdown(sessions, exs, m)
    expect(total.sessions).toBe(1)
    expect(byCat.find((c) => c.key === 'jalan')!.sessions).toBe(1)
    expect(byCat.find((c) => c.key === 'hiking')!.sessions).toBe(1)
  })
})

describe('daftar sesi rekap tanpa label siklus 5/3/1', () => {
  const set = { id: 'x', exerciseId: 'squat', setNumber: 1, weightKg: 100, reps: 5 }
  it('sesi autoregulasi: nama + intensitas + extra, tanpa [C', () => {
    const out = formatPeriodForAI({
      sessions: [
        mkSession('a', '2026-08-25', [set], { planName: 'Upper', intensity: 'light' }),
        mkSession('b', '2026-08-26', [set], { planName: 'Cardio', intensity: 'medium', isExtra: true }),
        mkSession('c', '2026-08-27', [set], { planName: 'Full Body' }),
      ],
      exercises, bodyweights: [], window: WIN,
    })
    expect(out).toContain('- 2026-08-25 Upper · Ringan')
    expect(out).toContain('- 2026-08-26 Cardio · Sedang · extra')
    expect(out).toContain('- 2026-08-27 Full Body')
    expect(out).not.toMatch(/\[C\d/)
    expect(out).not.toContain('5/3/1')
  })

  it('cycleLabel lama yang tersimpan juga tidak dicetak', () => {
    const out = formatPeriodForAI({
      sessions: [mkSession('a', '2026-08-25', [set], {
        planName: 'Full Body', intensity: 'heavy',
        cycleLabel: '[C8-S07] Full Body — 5/3/1', cycle: 8, sessionIndex: 6, scheme: '5/3/1',
      })],
      exercises, bodyweights: [], window: WIN,
    })
    expect(out).toContain('- 2026-08-25 Full Body · Berat')
    expect(out).not.toContain('C8-S07')
    expect(out).not.toContain('5/3/1')
  })
})

describe('rekap diperbarui 19 Des 2026', () => {
  const exs: Exercise[] = [
    ...exercises,
    { id: 'lp', name: 'Leg Press', muscleGroup: 'Kaki', equipment: 'Machine' },
    { id: 'hlr', name: 'Hanging Leg Raise', muscleGroup: 'Core', equipment: 'Bodyweight' },
    { id: 'dh', name: 'Dead Hang', muscleGroup: 'Forearm', equipment: 'Bodyweight', type: 'duration' },
    { id: 'run', name: 'Easy Running', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
    { id: 'bike', name: 'Bike', muscleGroup: 'Cardio', equipment: 'Bodyweight' },
  ]
  let n = 0
  const set = (exerciseId: string, over: Partial<Session['sets'][number]> = {}) => ({
    id: `s${n++}`, exerciseId, setNumber: 1, weightKg: 0, reps: 0, ...over,
  })

  it('bodyweight: rep terbaik + total rep, bukan jumlah set; set kosong dan durasi total dibuang', () => {
    const s = mkSession('a', '2026-08-25', [
      set('pu', { reps: 5 }), set('pu', { reps: 4 }), set('pu', { reps: 3 }), set('pu', { reps: 5 }),
      set('dh', { durationSec: 20 }), set('dh', { durationSec: 15 }),
      set('squat', { weightKg: 100 }), // kosong: beban saja tanpa rep
    ], { endedAt: Date.UTC(2026, 7, 27, 6) }) // telat ditutup 2 hari
    const out = formatPeriodForAI({ sessions: [s], exercises: exs, bodyweights: [], window: WIN })
    expect(out).toContain('Pull-Up — 4 set · terbaik BW×5 · total 17 rep')
    expect(out).not.toContain('BW×4')
    expect(out).not.toContain('(isi beban)')
    expect(out).toContain('Dead Hang — 2 set · terbaik 20 dtk · total 35 dtk')
    expect(out).toMatch(/^Total: 6 set · [^\n]*kg volume$/m) // tanpa durasi, set kosong tidak dihitung
    expect(out).not.toContain('Squat —')
  })

  it('set per otot termasuk secondary: Core dan Trisep kelihatan, 8 otot semua ada', () => {
    const s = mkSession('a', '2026-08-25', [
      set('bench', { weightKg: 40, reps: 8 }), set('bench', { weightKg: 40, reps: 8 }),
      ...Array.from({ length: 6 }, () => set('hlr', { reps: 8 })),
    ])
    const out = formatPeriodForAI({ sessions: [s], exercises: exs, bodyweights: [], window: WIN })
    expect(out).toContain('- Core: 6 set · Pas') // dulu 0 kg
    expect(out).toContain('- Trisep: 1 set · Kurang') // 2 bench × 0,5, dulu hilang
    for (const m of ['Dada', 'Punggung', 'Kaki', 'Bahu', 'Bisep', 'Trisep', 'Forearm', 'Core']) {
      expect(out).toMatch(new RegExp(`^- ${m}: `, 'm'))
    }
  })

  it('cardio bagian sendiri: setara lari, mentah, pace; keluar dari per gerakan', () => {
    const sessions = [
      mkSession('a', '2026-08-24', [set('run', { distanceKm: 2.82, durationSec: 1623 })], { planName: 'Cardio' }),
      mkSession('b', '2026-08-25', [set('run', { distanceKm: 3.74, durationSec: 2591 })], { planName: 'Cardio' }),
      mkSession('c', '2026-08-26', [set('bike', { distanceKm: 9, durationSec: 1800, elevationM: 30 })], { planName: 'Cardio' }),
      mkSession('d', '2026-08-27', [set('squat', { weightKg: 70, reps: 5 })]),
    ]
    const out = formatPeriodForAI({ sessions, exercises: exs, bodyweights: [], window: WIN })
    // 6,56 lari + 9/3 sepeda = 9,56 setara lari, mentah 15,56
    expect(out).toContain('Cardio: 9,56 km setara lari (target 8–16 · Pas) · 15,56 km mentah')
    expect(out).toContain('- Running: 6,56 km · 1 j 10 mnt · pace 10:42/km')
    expect(out).toContain('- Bersepeda: 9 km (3 setara lari) · 30 mnt · pace 3:20/km · 30 m naik')
    expect(out).not.toMatch(/^\d+\. (Easy Running|Bike) —/m)
  })

  it('set terbaik lalu + PR e1RM; riwayat lebih tinggi bukan PR; tanpa riwayat itu baru', () => {
    const cur = mkSession('c', '2026-08-26', [
      set('lp', { weightKg: 90, reps: 5 }),
      set('squat', { weightKg: 70, reps: 5 }),
      set('bench', { weightKg: 40, reps: 8 }),
      set('pu', { reps: 6 }),
    ])
    const prev = mkSession('p', '2026-08-19', [
      set('lp', { weightKg: 80, reps: 8 }), set('lp', { weightKg: 80, reps: 8 }),
      set('squat', { weightKg: 65, reps: 5 }),
      set('pu', { reps: 5 }),
    ])
    const older = mkSession('o', '2026-07-01', [set('squat', { weightKg: 100, reps: 5 })])
    const out = formatPeriodForAI({ sessions: [cur, prev, older], exercises: exs, bodyweights: [], window: WIN, prev: PREV })
    // volume leg press turun tapi beban puncak naik → dua-duanya kelihatan, plus PR
    expect(out).toMatch(/Leg Press — 1 set · terbaik 90kg×5 \(lalu 80kg×8\)[^\n]*↓830 kg vs periode lalu · PR/)
    expect(out).toMatch(/Squat —[^\n]*\(lalu 65kg×5\)/)
    expect(out).not.toMatch(/Squat —[^\n]*PR/) // riwayat Juli 100kg lebih tinggi
    expect(out).toMatch(/Pull-Up — 1 set · terbaik BW×6 \(lalu BW×5\)[^\n]*· PR/)
    expect(out).toMatch(/Bench Press —[^\n]*baru periode ini/)
    expect(out).not.toMatch(/Bench Press —[^\n]*PR/)
  })

  it('bulanan: set per otot dan cardio rata-rata per minggu', () => {
    const m = monthWindow('2026-08-15') // 31 hari = 5 minggu
    const sessions = [
      mkSession('a', '2026-08-10', Array.from({ length: 10 }, () => set('lp', { weightKg: 80, reps: 8 }))),
      mkSession('b', '2026-08-12', [set('run', { distanceKm: 25, durationSec: 12000 })], { planName: 'Cardio' }),
    ]
    const out = formatPeriodForAI({ sessions, exercises: exs, bodyweights: [], window: m, kind: 'bulanan' })
    expect(out).toContain('rata-rata/minggu dari 5 minggu')
    expect(out).toContain('- Kaki: 2 set/minggu · Kurang (10 set total)')
    expect(out).toContain('Cardio: 25 km setara lari · rata-rata 5 km/minggu (target 8–16 · Kurang 3 km)')
  })
})
