import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  getDocs,
  onSnapshot,
  setDoc,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore'
import { getDb } from './db'
import { parseKey } from './date'
import type {
  Exercise,
  WorkoutPlan,
  Session,
  SessionSet,
  Bodyweight,
  UserSettings,
} from '../types'

export function userGymRef(uid: string, sub: string) {
  return collection(getDb(), 'users', uid, sub)
}

// ===== BODYWEIGHT =====
export function bodyweightRef(uid: string) {
  return collection(getDb(), 'users', uid, 'bodyweight')
}

export function subscribeBodyweights(uid: string, cb: (list: Bodyweight[]) => void, onError?: () => void) {
  return onSnapshot(
    bodyweightRef(uid),
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Bodyweight, 'id'>) })))
    },
    (err) => {
      console.warn('[gymstore] subscribe bodyweight gagal:', err)
      onError?.()
    },
  )
}

// 1 doc per tanggal (id = YYYY-MM-DD) — upsert otomatis saat tanggal sama
export function upsertBodyweight(uid: string, date: string, kg: number) {
  return setDoc(doc(getDb(), 'users', uid, 'bodyweight', date), { date, kg })
}

export function deleteBodyweight(uid: string, date: string) {
  return deleteDoc(doc(getDb(), 'users', uid, 'bodyweight', date))
}

// ===== EXERCISES =====
export async function fetchExercises(uid: string): Promise<Exercise[]> {
  const snap = await getDocs(userGymRef(uid, 'exercises'))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Exercise, 'id'>) }))
}

// meta.fromServer = true saat data datang dari server Firestore (bukan cache
// lokal). Dipakai DataContext untuk memastikan seed default hanya jalan SETELAH
// kita yakin akun benar-benar kosong — bukan sekadar cache yang belum terisi.
export function subscribeExercises(
  uid: string,
  cb: (list: Exercise[], meta?: { fromServer: boolean }) => void,
  onError?: () => void,
) {
  return onSnapshot(
    userGymRef(uid, 'exercises'),
    (snap) => {
      cb(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Exercise, 'id'>) })),
        { fromServer: !snap.metadata.fromCache },
      )
    },
    (err) => {
      console.warn('[gymstore] subscribe exercises gagal:', err)
      onError?.()
    },
  )
}

export async function createExercise(uid: string, data: Omit<Exercise, 'id'>) {
  return addDoc(userGymRef(uid, 'exercises'), data)
}

// ID dokumen deterministik dari nama gerakan — dipakai syncPresetExercises
// supaya dua instance app (Vercel + Pages, atau dua tab) yang sync
// bersamaan menulis dokumen yang SAMA, bukan duplikat (kasus 7 Des 2026:
// Front Squat ganda di library karena sync jalan di Vercel dan Pages
// sebelum snapshot Firestore yang satu sampai ke yang lain).
export function presetExerciseDocId(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// Sinkronisasi gerakan preset ke library (sekali jalan per akun lama):
// preset baru (mis. Jalan Kaki) tidak masuk akun lama lewat
// seed (seed hanya akun kosong) maupun templatePlan (bypass bila plan sudah
// ada). Fungsi ini membuat yang HILANG saja via 1 batch — tidak pernah
// menghapus/mengubah yang sudah ada. Return jumlah yang dibuat.
export async function syncPresetExercises(uid: string, exercises: Exercise[]): Promise<number> {
  const { PLAN_PRESETS, baseCategoryForPresetKey, typeForPresetExercise } = await import('./templates')
  const known = new Set(exercises.map((e) => e.name.trim().toLowerCase()))
  const missing: Array<Omit<Exercise, 'id'>> = []
  for (const preset of PLAN_PRESETS) {
    if (preset.key === 'rest') continue
    for (const pe of preset.exercises) {
      const key = pe.name.trim().toLowerCase()
      if (known.has(key)) continue
      known.add(key)
      const type = typeForPresetExercise(pe.name, pe.muscleGroup)
      missing.push({
        name: pe.name,
        muscleGroup: pe.muscleGroup,
        equipment: pe.equipment,
        category: baseCategoryForPresetKey(preset.key, pe.muscleGroup),
        ...(type === 'duration' ? { type } : {}),
      })
    }
  }
  if (missing.length === 0) return 0
  const db = getDb()
  const batch = writeBatch(db)
  for (const m of missing) {
    batch.set(doc(collection(db, 'users', uid, 'exercises'), presetExerciseDocId(m.name)), m)
  }
  await batch.commit()
  return missing.length
}

export async function updateExercise(uid: string, id: string, data: Omit<Exercise, 'id'>) {
  return updateDoc(doc(getDb(), 'users', uid, 'exercises', id), data as object)
}

export async function deleteExercise(uid: string, id: string) {
  return deleteDoc(doc(getDb(), 'users', uid, 'exercises', id))
}

/**
 * Restore exercise terhapus: buat ulang document dengan ID lama pakai setDoc
 * (bukan addDoc) supaya semua session lama otomatis ter-link kembali.
 */
export async function restoreExercise(uid: string, id: string, data: Omit<Exercise, 'id'>) {
  return setDoc(doc(getDb(), 'users', uid, 'exercises', id), data)
}

export function patchExerciseCategory(uid: string, id: string, category: string) {
  return updateDoc(doc(getDb(), 'users', uid, 'exercises', id), { category })
}

// Batch: satu round-trip untuk banyak update kategori (migrasi akun lama).
export async function patchExerciseCategories(
  uid: string,
  entries: Array<{ id: string; category: string }>,
) {
  if (entries.length === 0) return
  const db = getDb()
  const CHUNK = 400
  for (let i = 0; i < entries.length; i += CHUNK) {
    const batch = writeBatch(db)
    for (const { id, category } of entries.slice(i, i + CHUNK)) {
      batch.update(doc(db, 'users', uid, 'exercises', id), { category })
    }
    await batch.commit()
  }
}

// ===== PLANS =====
export async function fetchPlans(uid: string): Promise<WorkoutPlan[]> {
  const snap = await getDocs(userGymRef(uid, 'plans'))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutPlan, 'id'>) }))
}

export function subscribePlans(uid: string, cb: (list: WorkoutPlan[]) => void, onError?: () => void) {
  return onSnapshot(
    userGymRef(uid, 'plans'),
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkoutPlan, 'id'>) })))
    },
    (err) => {
      console.warn('[gymstore] subscribe plans gagal:', err)
      onError?.()
    },
  )
}

export async function createPlan(uid: string, data: Omit<WorkoutPlan, 'id'>) {
  return addDoc(userGymRef(uid, 'plans'), data)
}

export async function updatePlan(uid: string, id: string, data: Omit<WorkoutPlan, 'id'>) {
  return updateDoc(doc(getDb(), 'users', uid, 'plans', id), data as object)
}

export async function deletePlan(uid: string, id: string) {
  return deleteDoc(doc(getDb(), 'users', uid, 'plans', id))
}

// ===== SESSIONS =====
export async function fetchSessions(uid: string): Promise<Session[]> {
  const snap = await getDocs(userGymRef(uid, 'sessions'))
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Session, 'id'>),
  }))
}

export function subscribeSessions(uid: string, cb: (list: Session[]) => void, onError?: () => void) {
  return onSnapshot(
    userGymRef(uid, 'sessions'),
    (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Session, 'id'>) })))
    },
    (err) => {
      console.warn('[gymstore] subscribe sessions gagal:', err)
      onError?.()
    },
  )
}

export async function createSession(uid: string, data: Omit<Session, 'id'>) {
  return addDoc(userGymRef(uid, 'sessions'), data)
}

export async function updateSession(uid: string, id: string, fields: Partial<Session>) {
  return updateDoc(doc(getDb(), 'users', uid, 'sessions', id), fields as object)
}

export async function deleteSession(uid: string, id: string) {
  return deleteDoc(doc(getDb(), 'users', uid, 'sessions', id))
}

// Build a new session payload for a given date (default 12:00 WIB untuk sesi manual/Riwayat — bukan jam latihan asli)
export function buildSession(
  plan: WorkoutPlan | null | undefined,
  dateKey: string,
  typeOf?: (exerciseId: string) => 'reps' | 'duration',
  startAt?: number,
  cycleSnapshot?: { cycle: number; sessionIndex: number; cycleLabel: string; scheme?: string },
  isExtra?: boolean,
): Omit<Session, 'id'> {
  const start = startAt ?? parseKey(dateKey).getTime() + 12 * 60 * 60 * 1000
  return {
    date: dateKey,
    planId: plan?.id ?? null,
    planName: plan?.name ?? 'Sesi bebas',
    note: '',
    startedAt: start,
    endedAt: null,
    ...(cycleSnapshot
      ? {
          cycle: cycleSnapshot.cycle,
          sessionIndex: cycleSnapshot.sessionIndex,
          cycleLabel: cycleSnapshot.cycleLabel,
          ...(cycleSnapshot.scheme ? { scheme: cycleSnapshot.scheme } : {}),
        }
      : {}),
    ...(isExtra ? { isExtra: true as const } : {}),
    sets: (plan?.items ?? [])
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((it, i) => ({
        id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        exerciseId: it.exerciseId,
        setNumber: i + 1,
        weightKg: 0,
        reps: typeOf?.(it.exerciseId) === 'duration' ? 0 : it.reps,
        ...(typeOf?.(it.exerciseId) === 'duration' ? { durationSec: it.reps } : {}),
      })),
  }
}

// sets are stored inline inside session.sets
export function makeSetId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

// ===== QUICK-LOG JALAN KAKI (catat lapangan/Strava tanpa buka halaman sesi) =====
// Cari sesi tanggal tsb yang sudah berisi set cardio (selesai maupun berjalan)
// untuk ditempeli set baru. Return undefined bila tidak ada.
export function findTodayCardioSession(
  sessions: Session[],
  exercises: Exercise[],
  dateKey: string,
): Session | undefined {
  const cardioIds = new Set(
    exercises.filter((e) => e.muscleGroup === 'Cardio' || e.category === 'cardio').map((e) => e.id),
  )
  const sameDay = sessions.filter((s) => s.date === dateKey)
  // Berjalan Cardio didahulukan, lalu Cardio Selesai terbaru
  const runningCardio = sameDay.find((s) => s.endedAt === null && s.sets.some((st) => cardioIds.has(st.exerciseId)))
  if (runningCardio) return runningCardio
  const finishedCardio = sameDay
    .filter((s) => s.endedAt !== null && s.sets.some((st) => cardioIds.has(st.exerciseId)))
    .sort((a, b) => b.startedAt - a.startedAt)
  if (finishedCardio[0]) return finishedCardio[0]
  // Fallback clean: kalau tidak ada Cardio hari itu, tempel ke sesi hari itu apa aja (mis Leg Day) biar 1 sesi/hari
  const runningAny = sameDay.find((s) => s.endedAt === null)
  if (runningAny) return runningAny
  const finishedAny = sameDay.filter((s) => s.endedAt !== null).sort((a, b) => b.startedAt - a.startedAt)
  return finishedAny[0]
}

// Gabung input menit + detik quick-log jadi total detik (normalisasi otomatis:
// 75 dtk → carry 1 mnt 15 dtk; 1,5 mnt → 90 dtk). Return null bila input negatif/NaN.
export function combineMinSec(min: number, sec: number): number | null {
  if (!Number.isFinite(min) || !Number.isFinite(sec) || min < 0 || sec < 0) return null
  return Math.round(min * 60 + sec)
}

// Bangun 1 set jalan kaki murni (testable): jarak > 0, durasi/elevasi opsional.
export function buildQuickWalkSet(
  exerciseId: string,
  setNumber: number,
  distanceKm: number,
  durationSec: number,
  elevationM?: number,
): SessionSet | null {
  if (!exerciseId || !(distanceKm > 0) || !(durationSec >= 0)) return null
  return {
    id: makeSetId(),
    exerciseId,
    setNumber,
    weightKg: 0,
    reps: 0,
    durationSec: Math.round(durationSec),
    distanceKm: Math.round(distanceKm * 100) / 100,
    ...(elevationM != null && elevationM > 0 ? { elevationM } : {}),
  }
}

// Cari exercise "Jalan Kaki" (case-insensitive), fallback gerakan cardio pertama.
export function findWalkExercise(exercises: Exercise[]): Exercise | undefined {
  const walk = exercises.find((e) => e.name.trim().toLowerCase() === 'jalan kaki')
  if (walk) return walk
  return exercises.find((e) => e.muscleGroup === 'Cardio' || e.category === 'cardio')
}

// ===== USER SETTINGS =====
export function settingsRef(uid: string) {
  return doc(getDb(), 'users', uid, 'settings', 'prefs')
}

export function subscribeSettings(uid: string, cb: (s: Partial<UserSettings>) => void, onError?: () => void) {
  return onSnapshot(
    settingsRef(uid),
    (snap) => {
      cb((snap.data() ?? {}) as Partial<UserSettings>)
    },
    (err) => {
      console.warn('[gymstore] subscribe settings gagal:', err)
      onError?.()
    },
  )
}

export function updateSettings(uid: string, patch: Partial<UserSettings>) {
  return setDoc(settingsRef(uid), patch, { merge: true })
}

// Hapus satu override shift (tanggal kembali ikut siklus otomatis).
// setDoc merge TIDAK menghapus key map yang absen dari patch — key yang
// di-delete lokal tetap tersimpan di Firestore — jadi harus pakai
// deleteField() via updateDoc dengan path 'shiftOverride.<tanggal>'.
export function removeShiftOverride(uid: string, date: string) {
  return updateDoc(settingsRef(uid), { [`shiftOverride.${date}`]: deleteField() })
}

// Hapus satu keterangan shift.
// Sama seperti removeShiftOverride: setDoc merge tidak menghapus key map
// yang absen — harus pakai deleteField() via updateDoc.
export function removeShiftNote(uid: string, date: string) {
  return updateDoc(settingsRef(uid), { [`shiftNote.${date}`]: deleteField() })
}

// ===== IMPORT BACKUP (restore) =====
// Tulis ulang data backup dengan ID asli (setDoc, bukan addDoc) supaya referensi
// antar dokumen (session.planId, set.exerciseId, planItem.exerciseId) tetap utuh.
// ID yang sudah ada akan ditimpa — perilaku restore. Bodyweight: id = tanggal.
// Peringatan: chunk 400 commit sequential — tidak atomik lintas-chunk. Jika chunk
// tengah gagal, data menjadi parsial; user harus retry restore penuh.
export async function importBackup(
  uid: string,
  data: {
    exercises: Exercise[]
    plans: WorkoutPlan[]
    sessions: Session[]
    bodyweights: Bodyweight[]
    settings?: Partial<UserSettings>
  },
): Promise<number> {
  const db = getDb()
  const writes: Array<{ ref: DocumentReference; value: object }> = []

  if (data.settings && Object.keys(data.settings).length > 0) {
    writes.push({ ref: doc(db, 'users', uid, 'settings', 'prefs'), value: data.settings })
  }

  for (const e of data.exercises) {
    const { id, ...rest } = e
    if (!id || id.includes('/')) continue
    writes.push({ ref: doc(db, 'users', uid, 'exercises', id), value: rest })
  }
  for (const p of data.plans) {
    const { id, ...rest } = p
    if (!id || id.includes('/')) continue
    writes.push({ ref: doc(db, 'users', uid, 'plans', id), value: rest })
  }
  for (const s of data.sessions) {
    const { id, ...rest } = s
    if (!id || id.includes('/')) continue
    writes.push({ ref: doc(db, 'users', uid, 'sessions', id), value: rest })
  }
  for (const w of data.bodyweights) {
    if (!w.date || typeof w.kg !== 'number') continue
    writes.push({
      ref: doc(db, 'users', uid, 'bodyweight', w.date),
      value: { date: w.date, kg: w.kg },
    })
  }

  const CHUNK = 400 // batas maksimal 500 tulis per batch Firestore
  for (let i = 0; i < writes.length; i += CHUNK) {
    const batch = writeBatch(db)
    for (const { ref, value } of writes.slice(i, i + CHUNK)) {
      batch.set(ref, value)
    }
    try {
      await batch.commit()
    } catch (err) {
      console.warn('[gymstore] importBackup chunk failed at', i, err)
      throw err
    }
  }
  return writes.length
}

