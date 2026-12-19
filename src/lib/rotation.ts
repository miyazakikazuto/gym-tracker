import { addDays, mondayOf, parseKey, todayKey } from './date'
import { presetByName, presetByLooseName, presetByKey, OLD_PRESET_NAMES } from './templates'
import { resolveShiftAnchor, type ShiftType } from './shift'
import { isCountedSession } from './helpers'
import type { Session, WorkoutPlan, UserSettings } from '../types'
// Urutan default: Lower → Upper (dada+back ringan) → Arm & Shoulder.
// Full Body TIDAK masuk rotasi — cuma untuk ngejar volume mingguan /
// maintain otot (mis. saat fokus cardio keras seperti naik gunung).
// Full Body tetap bisa dipilih manual lewat "Pilih plan lain" / kalender.
// User bisa mengubah urutan di Pengaturan.
const DEFAULT_ROTATION = ['leg', 'pull', 'push']
// Rotasi default lama (sebelum rename 23 Nov 2026): Leg → Easy → Push → Pull.
const LEGACY_DEFAULT_ROTATION = ['leg', 'easy', 'push', 'pull']

export interface RotationState {
  rotation: string[]
  anchor: string
}

export function rotationOf(settings: Partial<UserSettings>): RotationState {
  const saved = settings.rotation && settings.rotation.length > 0 ? settings.rotation : DEFAULT_ROTATION
  // Migrasi sekali jalan: yang belum pernah ubah urutan (masih default lama)
  // ikut urutan baru. Yang sudah ubah sendiri tidak disentuh.
  if (saved.length === LEGACY_DEFAULT_ROTATION.length && saved.every((k, i) => k === LEGACY_DEFAULT_ROTATION[i])) {
    return { rotation: DEFAULT_ROTATION, anchor: resolveShiftAnchor(settings.shiftAnchor) }
  }
  // Full Body keluar dari rotasi — buang 'easy' dari rotasi simpanan apa pun;
  // kalau kosong, pakai default.
  const filtered = saved.filter((k) => k !== 'easy')
  return {
    rotation: filtered.length > 0 ? filtered : DEFAULT_ROTATION,
    anchor: resolveShiftAnchor(settings.shiftAnchor),
  }
}

// Sesi yang tidak dihitung sebagai latihan gym: Rest, Cardio, Skip lama
// ("Skip — …") dan sesi tambahan manual. Disamakan dengan filter progression
// agar cycle Wendler dan rotasi tidak divergen — sumber tunggal di helpers.isCountedSession.
function isNonCountingSession(s: Session): boolean {
  return !isCountedSession(s)
}

function isRestSession(s: Session): boolean {
  return isNonCountingSession(s)
}

export function lastFinishedSession(sessions: Session[]): Session | null {
  let best: Session | null = null
  for (const s of sessions) {
    if (s.endedAt === null || isRestSession(s)) continue
    if (!best || s.date > best.date || (s.date === best.date && s.startedAt > best.startedAt)) best = s
  }
  return best
}

// Hari sejak sesi terakhir selesai (0 = hari ini, null = belum pernah)
export function daysSinceLast(sessions: Session[], today: string): number | null {
  const last = lastFinishedSession(sessions)
  if (!last) return null
  const diff = parseKey(today).getTime() - parseKey(last.date).getTime()
  return Math.max(0, Math.round(diff / 86400000))
}

// Key berikutnya dalam rotasi — setelah sesi terakhir yang selesai
function nextRotationKey(settings: Partial<UserSettings>, sessions: Session[]): string {
  const { rotation } = rotationOf(settings)
  if (rotation.length === 0) return DEFAULT_ROTATION[0]
  const last = lastFinishedSession(sessions)
  if (!last) return rotation[0]
  const lastKey = (presetByLooseName(last.planName) ?? presetByName(last.planName))?.key
  if (!lastKey) return rotation[0]
  const idx = rotation.indexOf(lastKey)
  if (idx === -1) return rotation[0]
  return rotation[(idx + 1) % rotation.length]
}

// Saran final: shift malam → ringankan ke 'pull' (Upper: dada+back ringan,
// bisa ditimpa manual oleh user). 'easy' dulu Easy Day, sekarang Full Body —
// bukan hari ringan lagi, jadi jangan dipakai sebagai night-light.
// todayShift dihitung dari siklus shift + override (lihat src/lib/shift.ts).
export function suggestKey(
  settings: Partial<UserSettings>,
  sessions: Session[],
  todayShift?: ShiftType | null,
): { key: string; isNightLight: boolean } {
  const key = nextRotationKey(settings, sessions)
  const isNightLight = todayShift === 'malam' && key !== 'pull'
  return { key: isNightLight ? 'pull' : key, isNightLight }
}

// Plan milik user untuk suatu key preset (dicocokkan lewat nama preset,
// atau nama lama sebelum rename — plan "Leg Day" tetap kepakai untuk Lower).
export function planForKey(plans: WorkoutPlan[], key: string): WorkoutPlan | undefined {
  const preset = presetByKey(key)
  if (!preset) return undefined
  return plans.find((p) => p.name === preset.name || p.name === (OLD_PRESET_NAMES[key] ?? ''))
}

// Mode bebas Week-3: Upper/Arm & Shoulder/Lower bebas urut, 3/3 baru lanjut, duplicate=1.
// Full Body (key 'easy', bukan hari rutin) juga dihitung: satu sesi Full Body
// melatih semua, jadi memenuhi ketiga centang Upper + Lower + Arm & Shoulder
// sekaligus (keputusan Zayy 19 Des 2026). Tetap manual, tidak masuk rotasi.
export const FREE_WEEK_KEYS = ['pull', 'push', 'leg'] as const

export function freeNextKey(doneKeys: Set<string>): string | null {
  for (const k of FREE_WEEK_KEYS) if (!doneKeys.has(k)) return k
  return null
}

export function weekProgressFreeOrder(
  sessions: Session[],
  _excludedTypes: Set<string>,
  skippedSessions: number,
  settings?: Partial<UserSettings>,
  refToday?: string,
): { cycle: number; sessionIndex: number; doneKeys: Set<string>; isWeekComplete: boolean; progress: string } {
  const WEEK = 3
  // Week program by kalender beneran: Senin–Minggu minggu berjalan.
  // Sesi minggu lalu yang tak komplet hangus (tidak carry-over).
  const ref = refToday ?? todayKey()
  const mon = mondayOf(ref)
  const sun = addDays(mon, 6)
  const weekSessions = sessions
    .filter((s) => isCountedSession(s) && s.date >= mon && s.date <= sun)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startedAt - b.startedAt)
  // Unique per key = duplicate otomatis 1 (Pull 2× tetap 1)
  const doneKeys = new Set<string>()
  for (const s of weekSessions) {
    const k = (presetByLooseName(s.planName) ?? presetByName(s.planName))?.key
    if (k === 'easy') {
      // Full Body melatih semua dalam satu sesi → ketiga centang week
      // (Upper + Lower + Arm & Shoulder) terpenuhi, week 3/3 lengkap.
      for (const fk of FREE_WEEK_KEYS) doneKeys.add(fk)
    } else if (k && (FREE_WEEK_KEYS as readonly string[]).includes(k)) {
      doneKeys.add(k)
    }
  }
  // Nomor week = index minggu kalender sejak jangkar (snap ke Senin, min 1)
  const anchorMon = mondayOf(settings?.freeOrderSince ?? ref)
  const cycle = Math.max(1, Math.round((parseKey(mon).getTime() - parseKey(anchorMon).getTime()) / 86400000 / 7) + 1)
  const total = weekSessions.length + (skippedSessions ?? 0)
  return {
    cycle,
    sessionIndex: total % WEEK,
    doneKeys,
    isWeekComplete: doneKeys.size === 3,
    progress: `${doneKeys.size}/3`,
  }
}
