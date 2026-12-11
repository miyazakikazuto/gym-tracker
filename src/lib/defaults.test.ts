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
  it('Goblet Squat ada untuk seed akun baru', () => {
    const g = DEFAULT_EXERCISES.find((e) => e.name === 'Goblet Squat')
    expect(g).toEqual({
      name: 'Goblet Squat',
      muscleGroup: 'Kaki',
      equipment: 'Dumbbell',
      category: 'leg',
      extraCategories: ['easy'],
    })
  })
  it('Front Squat ada untuk seed akun baru', () => {
    const f = DEFAULT_EXERCISES.find((e) => e.name === 'Front Squat')
    expect(f).toEqual({
      name: 'Front Squat',
      muscleGroup: 'Kaki',
      equipment: 'Barbell',
      category: 'leg',
    })
  })
  it('Glute Bridge ada untuk seed akun baru', () => {
    const g = DEFAULT_EXERCISES.find((e) => e.name === 'Glute Bridge')
    expect(g).toEqual({
      name: 'Glute Bridge',
      muscleGroup: 'Kaki',
      equipment: 'Bodyweight',
      category: 'leg',
      extraCategories: ['easy'],
    })
  })
  it('Support Hold ada untuk seed akun baru', () => {
    const s = DEFAULT_EXERCISES.find((e) => e.name === 'Support Hold')
    expect(s).toEqual({
      name: 'Support Hold',
      muscleGroup: 'Trisep',
      equipment: 'Bodyweight',
      category: 'push',
      extraCategories: ['easy'],
      type: 'duration',
    })
  })
  it('Ring Row ada untuk seed akun baru', () => {
    const r = DEFAULT_EXERCISES.find((e) => e.name === 'Ring Row')
    expect(r).toEqual({
      name: 'Ring Row',
      muscleGroup: 'Punggung',
      equipment: 'Bodyweight',
      category: 'pull',
      extraCategories: ['easy'],
    })
  })
  it('Core tambahan ada untuk seed akun baru', () => {
    expect(DEFAULT_EXERCISES.find((e) => e.name === 'Cable Crunch')).toEqual({
      name: 'Cable Crunch',
      muscleGroup: 'Core',
      equipment: 'Kabel',
      category: 'easy',
    })
    expect(DEFAULT_EXERCISES.find((e) => e.name === 'Ab Wheel Rollout')).toEqual({
      name: 'Ab Wheel Rollout',
      muscleGroup: 'Core',
      equipment: 'Bodyweight',
      category: 'easy',
    })
    expect(DEFAULT_EXERCISES.find((e) => e.name === 'Side Plank')).toEqual({
      name: 'Side Plank',
      muscleGroup: 'Core',
      equipment: 'Bodyweight',
      category: 'easy',
      type: 'duration',
    })
    expect(DEFAULT_EXERCISES.find((e) => e.name === 'Pallof Press')).toEqual({
      name: 'Pallof Press',
      muscleGroup: 'Core',
      equipment: 'Kabel',
      category: 'easy',
    })
  })
})
