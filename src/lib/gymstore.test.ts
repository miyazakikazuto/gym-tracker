import { describe, expect, it } from 'vitest'
import { presetExerciseDocId } from './gymstore'

describe('presetExerciseDocId', () => {
  it('slug dasar dari nama', () => {
    expect(presetExerciseDocId('Front Squat')).toBe('front-squat')
    expect(presetExerciseDocId('Goblet Squat')).toBe('goblet-squat')
  })

  it('huruf besar, spasi berlebih, dan tanda baca dirapikan', () => {
    expect(presetExerciseDocId('  Pec Fly (Machine) ')).toBe('pec-fly-machine')
    expect(presetExerciseDocId('Isometrik Quad 60°')).toBe('isometrik-quad-60')
    expect(presetExerciseDocId('Bicep Curl DB')).toBe('bicep-curl-db')
  })

  it('nama berbeda tidak bertabrakan', () => {
    expect(presetExerciseDocId('Chest Dips')).not.toBe(presetExerciseDocId('Tricep Dips'))
    expect(presetExerciseDocId('Front Squat')).not.toBe(presetExerciseDocId('Barbell Squat'))
  })
})
