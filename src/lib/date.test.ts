import { describe, it, expect } from 'vitest'
import { dateKey, parseKey, addDays, weekStart, mondayOf, formatDMYWIB, formatDMYInput, parseDMY, volumeOf, bodyweightFactorFor, latestBodyweightKg, MONTHS } from './date'

describe('dateKey / parseKey round-trip WIB', () => {
  it('round-trip', () => {
    const key = '2026-08-15'
    expect(dateKey(parseKey(key))).toBe(key)
    expect(dateKey(parseKey('2026-01-01'))).toBe('2026-01-01')
  })
  it('addDays', () => {
    expect(addDays('2026-08-12', 1)).toBe('2026-08-13')
    expect(addDays('2026-08-12', -1)).toBe('2026-08-11')
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
  })
  it('addDays lintas tahun', () => {
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01')
  })
})

describe('weekStart', () => {
  it('Minggu sebagai awal minggu', () => {
    // 2026-08-12 adalah Rabu → weekStart harus Minggu 2026-08-09
    expect(weekStart('2026-08-12')).toBe('2026-08-09')
    expect(weekStart('2026-08-09')).toBe('2026-08-09')
    expect(weekStart('2026-08-10')).toBe('2026-08-09')
  })
})

describe('mondayOf', () => {
  it('Senin sebagai awal minggu program', () => {
    // Kamis 2026-09-24 → Senin 2026-09-21; Minggu 2026-09-27 → Senin yang sama
    expect(mondayOf('2026-09-24')).toBe('2026-09-21')
    expect(mondayOf('2026-09-27')).toBe('2026-09-21')
    expect(mondayOf('2026-09-21')).toBe('2026-09-21')
    expect(mondayOf('2026-09-28')).toBe('2026-09-28')
  })
})

describe('formatDMYWIB', () => {
  it('format ke d MMM y Indonesia', () => {
    expect(formatDMYWIB('2026-08-12')).toBe('12 Agu 2026')
    expect(formatDMYWIB('2026-01-05')).toBe('05 Jan 2026')
  })
  it('MONTHS 12 bulan', () => {
    expect(MONTHS).toEqual(['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'])
  })
})

describe('parseDMY / formatDMYInput', () => {
  it('format valid → key', () => {
    expect(parseDMY('12/09/2026')).toBe('2026-09-12')
    expect(parseDMY('1/2/2026')).toBe('2026-02-01')
    expect(parseDMY('12-09-2026')).toBe('2026-09-12')
    expect(parseDMY(' 12.09.2026 ')).toBe('2026-09-12')
  })
  it('kabisat: 29/02/2024 ok, 29/02/2025 nolak', () => {
    expect(parseDMY('29/02/2024')).toBe('2024-02-29')
    expect(parseDMY('29/02/2025')).toBeNull()
  })
  it('nolak tanggal mustahil', () => {
    expect(parseDMY('32/01/2026')).toBeNull()
    expect(parseDMY('12/13/2026')).toBeNull()
    expect(parseDMY('12/09')).toBeNull()
    expect(parseDMY('asal')).toBeNull()
    expect(parseDMY('12/09/1999')).toBeNull()
  })
  it('round-trip key → teks → key', () => {
    expect(parseDMY(formatDMYInput('2026-09-12'))).toBe('2026-09-12')
    expect(formatDMYInput('2026-09-12')).toBe('12/09/2026')
  })
})

describe('volumeOf', () => {
  it('reps: weight * reps', () => {
    expect(volumeOf([{ weightKg: 50, reps: 5 }])).toBe(250)
    expect(volumeOf([{ weightKg: 50, reps: 5 }, { weightKg: 60, reps: 3 }])).toBe(250+180)
  })
  it('durationSec pakai duration/60 bukan reps', () => {
    // duration 60 detik = 1 menit → volume = weight * 1
    expect(volumeOf([{ weightKg: 20, reps: 99, durationSec: 60 }])).toBe(20)
    expect(volumeOf([{ weightKg: 20, reps: 10, durationSec: 120 }])).toBe(40)
  })
  it('reps dipakai bila durationSec null/undefined', () => {
    expect(volumeOf([{ weightKg: 10, reps: 10 }])).toBe(100)
  })
  it('0 sets → 0', () => {
    expect(volumeOf([])).toBe(0)
  })
  it('bodyweight: beban badan + beban tambahan', () => {
    const exs = [
      { id: 'pu', name: 'Pull-Up' },
      { id: 'po', name: 'Push-Up' },
      { id: 'sq', name: 'Squat' },
    ]
    const opts = { exercises: exs, bodyweightKg: 56 }
    // Pull-Up 5 kg × 4 = (56 + 5) × 4 = 244
    expect(volumeOf([{ weightKg: 5, reps: 4, exerciseId: 'pu' }], opts)).toBe(244)
    // Push-Up 0 kg × 10 = 0,64 × 56 × 10 = 358,4
    expect(volumeOf([{ weightKg: 0, reps: 10, exerciseId: 'po' }], opts)).toBeCloseTo(358.4)
    // Squat tidak kena faktor
    expect(volumeOf([{ weightKg: 100, reps: 5, exerciseId: 'sq' }], opts)).toBe(500)
    // tanpa opts → perilaku lama (0 kg)
    expect(volumeOf([{ weightKg: 5, reps: 4, exerciseId: 'pu' }])).toBe(20)
    // tanpa entri berat badan → 0
    expect(volumeOf([{ weightKg: 5, reps: 4, exerciseId: 'pu' }], { exercises: exs, bodyweightKg: 0 })).toBe(20)
    // gerakan tak dikenal → 0
    expect(volumeOf([{ weightKg: 0, reps: 8, exerciseId: '???' }], opts)).toBe(0)
  })
})

describe('bodyweightFactorFor / latestBodyweightKg', () => {
  it('Pull-Up/Chin-Up/Dips = 1, Push-Up = 0.64, lain = 0', () => {
    expect(bodyweightFactorFor('Pull-Up')).toBe(1)
    expect(bodyweightFactorFor('Chin-Up')).toBe(1)
    expect(bodyweightFactorFor('Chest Dips')).toBe(1)
    expect(bodyweightFactorFor('Tricep Dips')).toBe(1)
    expect(bodyweightFactorFor('Dips')).toBe(1)
    expect(bodyweightFactorFor('Push-Up')).toBe(0.64)
    expect(bodyweightFactorFor('Squat')).toBe(0)
    expect(bodyweightFactorFor('Plank')).toBe(0)
    expect(bodyweightFactorFor('Wall Sit')).toBe(0)
    expect(bodyweightFactorFor('Treadmill')).toBe(0)
  })
  it('latestBodyweightKg: entri tanggal terbesar; kosong → 0', () => {
    expect(latestBodyweightKg([])).toBe(0)
    expect(latestBodyweightKg([{ date: '2026-11-06', kg: 55.3 }, { date: '2026-12-02', kg: 56 }])).toBe(56)
    expect(latestBodyweightKg([{ date: '2026-12-02', kg: 56 }, { date: '2026-11-06', kg: 55.3 }])).toBe(56)
  })
})
