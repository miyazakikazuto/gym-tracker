// Input cepat: mulai seperti sesi terakhir + pengingat sesi nyangkut.
//
// "Seperti terakhir" menyalin gerakan dan jumlah set dari sesi selesai
// terakhir dengan jenis yang sama, TAPI rep/durasi dikosongkan — yang
// diisi user cuma hasil nyatanya, jadi tidak ada data palsu kalau sesi
// ditutup buru-buru. Beban ikut pola sesi lalu, ditambatkan ke
// autoregulasi (bestSetResult + autoPrefillWeight): set terberat sesi lalu
// jadi set terbaik sepanjang riwayat x faktor intensitas, set lain menjaga
// rasio mereka terhadap set terberat itu. Ramp 70/80/90 dengan terbaik 90
// di Sedang jadi 63/72/81, bukan rata 81/81/81.
import type { AutoIntensity, Exercise, Session, SessionSet } from '../types'
import { autoPrefillWeight } from './autoreg'
import { bestSetResult, isRealSet, renumberExerciseSets } from './helpers'
import { isRestLoose, presetByLooseName } from './templates'

export const STRENGTH_KEYS = ['leg', 'push', 'pull', 'easy']

function isCardioExercise(ex: Exercise): boolean {
  return ex.muscleGroup === 'Cardio' || ex.category === 'cardio'
}

/** Set yang layak disalin: nyata, gerakannya masih ada, bukan cardio. */
function copyableSets(s: Session, exById: Map<string, Exercise>): SessionSet[] {
  return s.sets.filter((set) => {
    const ex = exById.get(set.exerciseId)
    return isRealSet(set) && !!ex && !isCardioExercise(ex)
  })
}

/** Sesi selesai terakhir dengan key preset yang sama dan minimal satu set
 *  kekuatan nyata. Cardio/Rest/rehab tidak pernah jadi sumber. */
export function lastSameTypeSession(
  sessions: Session[],
  exercises: Exercise[],
  key: string,
): Session | undefined {
  if (!STRENGTH_KEYS.includes(key)) return undefined
  const exById = new Map(exercises.map((e) => [e.id, e]))
  return sessions
    .filter(
      (s) =>
        s.endedAt !== null &&
        presetByLooseName(s.planName)?.key === key &&
        copyableSets(s, exById).length > 0,
    )
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt)[0]
}

/**
 * Set awal dari sesi sumber: urutan gerakan sama, jumlah set per gerakan
 * sama (set nyata saja, cardio dilewati), rep/durasi kosong.
 * Beban: gerakan bodyweight dan durasi = 0. Selain itu pola sesi lalu
 * dipertahankan — set terberat sesi sumber ditambatkan ke set terbaik
 * sepanjang riwayat (set nyata saja) x faktor intensitas, set lain diskala
 * menurut rasio mereka terhadap set terberat itu, semua bulat 0,5 kg.
 * Tanpa intensitas (bukan autoregulasi) beban sesi lalu disalin apa adanya.
 */
export function buildTemplateSets(
  source: Session,
  sessions: Session[],
  exercises: Exercise[],
  intensity: AutoIntensity | undefined,
  makeId: () => string,
): SessionSet[] {
  const exById = new Map(exercises.map((e) => [e.id, e]))
  // bestSetResult menganggap beban x 0 rep sebagai data — saring dulu
  // supaya set kosong lama tidak jadi patokan beban.
  const realSessions = sessions.map((s) => ({ ...s, sets: s.sets.filter(isRealSet) }))
  const order: string[] = []
  const byEx = new Map<string, SessionSet[]>()
  for (const set of copyableSets(source, exById)) {
    if (!byEx.has(set.exerciseId)) order.push(set.exerciseId)
    byEx.set(set.exerciseId, [...(byEx.get(set.exerciseId) ?? []), set])
  }
  const out: SessionSet[] = []
  for (const exId of order) {
    const ex = exById.get(exId)!
    const sets = byEx.get(exId)!.slice().sort((a, b) => a.setNumber - b.setNumber)
    const duration = ex.type === 'duration'
    const topLast = Math.max(0, ...sets.map((s) => s.weightKg))
    let weightOf = (_s: SessionSet) => 0
    if (!duration && ex.equipment !== 'Bodyweight' && topLast > 0) {
      if (!intensity) {
        weightOf = (s) => s.weightKg
      } else {
        const best = bestSetResult(realSessions, '', exId)
        const anchor = best ? autoPrefillWeight(best.weightKg, intensity) : 0
        if (anchor > 0) weightOf = (s) => Math.round((s.weightKg / topLast) * anchor * 2) / 2
      }
    }
    sets.forEach((s, i) => {
      out.push({
        id: makeId(),
        exerciseId: exId,
        setNumber: i + 1,
        weightKg: weightOf(s),
        reps: 0,
        ...(duration ? { durationSec: 0 } : {}),
      })
    })
  }
  return out
}

/** Buang set kosong (tanpa rep/durasi/jarak) dan rapikan nomor set.
 *  Dipakai saat sesi ditutup/disimpan — set template yang tidak dikerjakan
 *  tidak ikut tersimpan. Semua kosong = daftar kosong, sesinya tetap ada. */
export function cleanEmptySets(sets: SessionSet[]): SessionSet[] {
  let out = sets.filter(isRealSet)
  for (const exId of new Set(out.map((s) => s.exerciseId))) {
    out = renumberExerciseSets(out, exId)
  }
  return out
}

export const STUCK_AFTER_MS = 3 * 60 * 60 * 1000

/** Sesi terbuka lebih dari 3 jam, tertua dulu. Ini cuma pengingat —
 *  auto-close 48 jam di DataContext tetap satu-satunya yang menutup sendiri. */
export function stuckSessions(sessions: Session[], now: number): Session[] {
  return sessions
    .filter((s) => s.endedAt === null && !isRestLoose(s.planName) && now - s.startedAt > STUCK_AFTER_MS)
    .slice()
    .sort((a, b) => a.startedAt - b.startedAt)
}

export function openDurationLabel(startedAt: number, now: number): string {
  const totalMin = Math.max(0, Math.floor((now - startedAt) / 60000))
  const jam = Math.floor(totalMin / 60)
  const menit = totalMin % 60
  if (jam === 0) return `${menit} menit`
  return menit === 0 ? `${jam} jam` : `${jam} jam ${menit} menit`
}
