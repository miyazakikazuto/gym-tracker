import { describe, it, expect } from 'vitest'
import { AUTO_INTENSITIES, autoIntensityOf, autoPrefillWeight, intensityForRpe } from './autoreg'

describe('AUTO_INTENSITIES', () => {
  it('tiga pilihan: Ringan / Sedang / Berat', () => {
    expect(AUTO_INTENSITIES.map((o) => o.key)).toEqual(['light', 'medium', 'heavy'])
    expect(AUTO_INTENSITIES.map((o) => o.label)).toEqual(['Ringan', 'Sedang', 'Berat'])
  })
  it('faktor naik seiring intensitas', () => {
    expect(AUTO_INTENSITIES[0].factor).toBeLessThan(AUTO_INTENSITIES[1].factor)
    expect(AUTO_INTENSITIES[1].factor).toBeLessThan(AUTO_INTENSITIES[2].factor)
  })
})

describe('autoIntensityOf', () => {
  it('kenal semua key', () => {
    expect(autoIntensityOf('light').label).toBe('Ringan')
    expect(autoIntensityOf('medium').label).toBe('Sedang')
    expect(autoIntensityOf('heavy').label).toBe('Berat')
  })
})

describe('intensityForRpe', () => {
  it('6 → Ringan, 7–8 → Sedang, 9–10 → Berat', () => {
    expect(intensityForRpe(6)?.key).toBe('light')
    expect(intensityForRpe(7)?.key).toBe('medium')
    expect(intensityForRpe(8)?.key).toBe('medium')
    expect(intensityForRpe(9)?.key).toBe('heavy')
    expect(intensityForRpe(10)?.key).toBe('heavy')
  })
  it('label + pita RPE cocok dengan opsi autoregulasi', () => {
    expect(intensityForRpe(6)).toMatchObject({ label: 'Ringan', rpe: 'RPE 6' })
    expect(intensityForRpe(7)).toMatchObject({ label: 'Sedang', rpe: 'RPE 7–8' })
    expect(intensityForRpe(9)).toMatchObject({ label: 'Berat', rpe: 'RPE 8–9' })
  })
  it('1–5 di bawah pita autoregulasi → null', () => {
    for (const v of [1, 2, 3, 4, 5]) expect(intensityForRpe(v)).toBeNull()
  })
})

describe('autoPrefillWeight', () => {
  it('skala dari set terbaik: 100 kg → 80 / 90 / 100', () => {
    expect(autoPrefillWeight(100, 'light')).toBe(80)
    expect(autoPrefillWeight(100, 'medium')).toBe(90)
    expect(autoPrefillWeight(100, 'heavy')).toBe(100)
  })
  it('dibulatkan ke 0,5 kg terdekat', () => {
    // 87,5 × 0,9 = 78,75 → 79? tidak — 78,75 × 2 = 157,5 → round 158 / 2 = 79
    expect(autoPrefillWeight(87.5, 'medium')).toBe(79)
    expect(autoPrefillWeight(42.5, 'light')).toBe(34)
  })
  it('tanpa riwayat (0) → 0, bukan beban ngawur', () => {
    expect(autoPrefillWeight(0, 'heavy')).toBe(0)
    expect(autoPrefillWeight(-5, 'medium')).toBe(0)
  })
})
