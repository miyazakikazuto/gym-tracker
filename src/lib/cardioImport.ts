// Impor batch cardio dari URL (screenshot Strava → link → preview → simpan).
// Format satu aktivitas per parameter `a` yang diulang:
//   a=2026-12-15T17:09|run|3.74|2591|
//   a=2026-12-12T12:14|bike|2.31|556|3
// datetime lokal WIB | jenis | jarak km | durasi detik | elevasi m (boleh kosong)
// Jenis: run | interval | bike | walk | hike
// Modul ini murni (tanpa Firestore/jaringan) supaya parsing + dedupe teruji.
import { parseKey } from './date'
import type { Exercise, Session } from '../types'

export const CARDIO_IMPORT_TYPES = ['run', 'interval', 'bike', 'walk', 'hike'] as const
export type CardioImportType = (typeof CARDIO_IMPORT_TYPES)[number]

export const CARDIO_IMPORT_MAX = 30
// Strava 2,82 km vs catatan manual 2,8 km = aktivitas yang sama.
export const CARDIO_IMPORT_DEDUPE_KM = 0.06

const EXERCISE_NAMES: Record<CardioImportType, string[]> = {
  run: ['Easy Running'],
  interval: ['Interval Running', 'Interval Run', 'Running'],
  bike: ['Bike'],
  walk: ['Jalan Kaki'],
  hike: ['Hiking Gunung'],
}

export interface CardioImportItem {
  ok: true
  raw: string
  date: string // YYYY-MM-DD (WIB)
  time: string // HH:MM (WIB)
  startedAt: number
  type: CardioImportType
  distanceKm: number
  durationSec: number
  elevationM?: number
}

export interface CardioImportInvalid {
  ok: false
  raw: string
  error: string
}

export type CardioImportParsed = CardioImportItem | CardioImportInvalid

function invalid(raw: string, error: string): CardioImportInvalid {
  return { ok: false, raw, error }
}

function parseOne(raw: string): CardioImportParsed {
  const parts = raw.split('|')
  if (parts.length < 4 || parts.length > 5) return invalid(raw, 'Format tidak dikenal')
  const [datetime, typeRaw, distRaw, durRaw, elevRaw = ''] = parts.map((p) => p.trim())

  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(datetime)
  if (!m) return invalid(raw, 'Tanggal/jam tidak valid')
  const [y, mo, d, hh, mm] = m.slice(1).map(Number)
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || hh > 23 || mm > 59) return invalid(raw, 'Tanggal/jam tidak valid')
  if (d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return invalid(raw, 'Tanggal/jam tidak valid')
  const date = datetime.slice(0, 10)
  const time = datetime.slice(11)

  if (!(CARDIO_IMPORT_TYPES as readonly string[]).includes(typeRaw)) return invalid(raw, 'Jenis tidak dikenal')
  const type = typeRaw as CardioImportType

  if (!/^\d+(\.\d+)?$/.test(distRaw)) return invalid(raw, 'Jarak tidak valid')
  const distanceKm = Number(distRaw)
  if (!(distanceKm > 0) || distanceKm > 500) return invalid(raw, 'Jarak tidak valid')

  if (!/^\d+$/.test(durRaw)) return invalid(raw, 'Durasi tidak valid')
  const durationSec = Number(durRaw)
  if (!(durationSec > 0) || durationSec > 48 * 3600) return invalid(raw, 'Durasi tidak valid')

  let elevationM: number | undefined
  if (elevRaw !== '') {
    if (!/^\d+$/.test(elevRaw)) return invalid(raw, 'Elevasi tidak valid')
    elevationM = Number(elevRaw)
    if (elevationM > 10000) return invalid(raw, 'Elevasi tidak valid')
  }

  return {
    ok: true,
    raw,
    date,
    time,
    startedAt: parseKey(date).getTime() + (hh * 60 + mm) * 60000,
    type,
    distanceKm,
    durationSec,
    ...(elevationM != null ? { elevationM } : {}),
  }
}

export function parseCardioImportParams(values: string[]): CardioImportParsed[] {
  return values.map((raw, i) =>
    i >= CARDIO_IMPORT_MAX ? invalid(raw, `Melebihi batas ${CARDIO_IMPORT_MAX} aktivitas`) : parseOne(raw),
  )
}

/** Gerakan library untuk jenis impor, dicari dari nama persis (case-insensitive).
 *  Tidak pernah bikin gerakan baru — undefined berarti item ditampilkan error. */
export function findImportExercise(exercises: Exercise[], type: CardioImportType): Exercise | undefined {
  for (const name of EXERCISE_NAMES[type]) {
    const ex = exercises.find((e) => e.name.trim().toLowerCase() === name.toLowerCase())
    if (ex) return ex
  }
  return undefined
}

export function importExerciseLabel(type: CardioImportType): string {
  return EXERCISE_NAMES[type][0]
}

/** Set cardio lama di tanggal yang sama dengan jarak nyaris sama, atau null.
 *  Sengaja tidak peduli gerakannya: lari yang sama bisa tercatat manual di
 *  gerakan run lain. Hanya lawan data LAMA — dua ride sehari yang jaraknya
 *  mirip (2,31 vs 2,34 km) dalam satu batch dua-duanya harus lolos. */
export function findImportDuplicate(
  item: CardioImportItem,
  sessions: Session[],
  exercises: Exercise[],
): { distanceKm: number; exerciseName: string } | null {
  const byId = new Map(exercises.map((e) => [e.id, e]))
  for (const s of sessions) {
    if (s.date !== item.date) continue
    for (const set of s.sets) {
      const km = set.distanceKm ?? 0
      if (!(km > 0)) continue
      const ex = byId.get(set.exerciseId)
      // Gerakan terhapus tapi punya jarak tetap dihitung cardio.
      if (ex && ex.muscleGroup !== 'Cardio' && ex.category !== 'cardio') continue
      if (Math.abs(km - item.distanceKm) <= CARDIO_IMPORT_DEDUPE_KM) {
        return { distanceKm: km, exerciseName: ex?.name ?? 'Cardio' }
      }
    }
  }
  return null
}

/** Sesi Cardio tanggal tsb yang masih kosong total (semua set tanpa jarak &
 *  durasi) — diisi ulang alih-alih bikin sesi dobel. */
export function findEmptyCardioSession(
  sessions: Session[],
  date: string,
  excludeIds: ReadonlySet<string> = new Set(),
): Session | undefined {
  return sessions.find(
    (s) =>
      s.date === date &&
      !excludeIds.has(s.id) &&
      /cardio/i.test(s.planName) &&
      s.sets.every((set) => !(set.distanceKm ?? 0) && !(set.durationSec ?? 0)),
  )
}

export function fmtImportDuration(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return s > 0 ? `${h} j ${m} mnt ${s} dtk` : `${h} j ${m} mnt`
  return s > 0 ? `${m} mnt ${s} dtk` : `${m} mnt`
}
