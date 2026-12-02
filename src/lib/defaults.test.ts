import { describe, it, expect } from 'vitest'
import { DEFAULT_EXERCISES } from './defaults'

describe('DEFAULT_EXERCISES', () => {
  it('Zottman Curl ada untuk seed akun baru', () => {
    const z = DEFAULT_EXERCISES.find((e) => e.name === 'Zottman Curl')
    expect(z).toEqual({
      name: 'Zottman Curl',
      muscleGroup: 'Bisep',
      equipment: 'Dumbbell',
      category: 'push',
      extraCategories: ['easy'],
    })
  })
  it('Chest Dips ada untuk seed akun baru', () => {
    const d = DEFAULT_EXERCISES.find((e) => e.name === 'Chest Dips')
    expect(d).toEqual({
      name: 'Chest Dips',
      muscleGroup: 'Dada',
      equipment: 'Bodyweight',
      category: 'push',
      extraCategories: ['easy'],
    })
  })
  it('Wall Sit ada untuk seed akun baru', () => {
    const w = DEFAULT_EXERCISES.find((e) => e.name === 'Wall Sit')
    expect(w).toEqual({
      name: 'Wall Sit',
      muscleGroup: 'Kaki',
      equipment: 'Bodyweight',
      category: 'leg',
      extraCategories: ['easy'],
      type: 'duration',
    })
  })
  it('Tricep Dips ada untuk seed akun baru', () => {
    const d = DEFAULT_EXERCISES.find((e) => e.name === 'Tricep Dips')
    expect(d).toEqual({
      name: 'Tricep Dips',
      muscleGroup: 'Trisep',
      equipment: 'Bodyweight',
      category: 'push',
      extraCategories: ['easy'],
    })
  })
})
