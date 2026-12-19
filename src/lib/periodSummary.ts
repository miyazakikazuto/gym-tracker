// Rekap mingguan/bulanan siap-tempel ke AI: agregat sesi selesai dalam periode,
// set per otot termasuk secondary (hitungan sama dengan kartu Progress),
// cardio setara lari, per gerakan dengan delta + set terbaik lalu + PR,
// dan tren berat badan.
import { addDays, mondayOf, MONTHS, todayKey, volumeOf, latestBodyweightKg } from './date'
import { getExerciseName, fmtNumber } from './helpers'
import { isRest } from './templates'
import { autoIntensityOf } from './autoreg'
import { setsPerMuscle, setTargetStatus, SET_TARGET_MIN, SET_TARGET_MAX } from './muscleSets'
import { e1rm } from './e1rm'
import type { Bodyweight, Exercise, Session } from '../types'

export interface PeriodWindow {
  start: string // YYYY-MM-DD inklusif
  end: string // YYYY-MM-DD inklusif
}

// Minggu rekap = Senin–Minggu, sama dengan kartu Set per Otot & mileage
// cardio di Progress (19 Des 2026; sebelumnya Minggu–Sabtu sehingga angka
// rekap tidak pernah cocok dengan kartu). weekWindow hanya dipakai rekap.
export function weekWindow(today?: string): PeriodWindow {
  const t = today ?? todayKey()
  const start = mondayOf(t)
  return { start, end: addDays(start, 6) }
}

// Window mileage Senin–Minggu untuk week program (offset 0 = minggu berjalan,
// 1 = minggu lalu, dst).
export function monSunWeekAgo(today: string, offset: number): PeriodWindow {
  const start = addDays(mondayOf(today), -7 * Math.max(0, offset))
  return { start, end: addDays(start, 6) }
}

// ===== TARGET MINGGUAN CARDIO (fixed — jadikan setting bila kepakai) =====
// Satuan km setara lari (sepeda ×1/3) — band 8–16 disepakati 15 Des 2026.
export const CARDIO_WEEK_MIN_KM = 8
export const CARDIO_WEEK_MAX_KM = 16

// Effort sepeda ≈ 1:3 vs lari — mileage dihitung setara lari supaya target
// mingguan ngukur beban cardio, bukan jarak mentah (3 km sepeda = 1 km lari).
export const CARDIO_BIKE_FACTOR = 1 / 3
export function cardioEquivKm(exName: string, distKm: number): number {
  return cardioCategoryOf(exName) === 'bike' ? distKm * CARDIO_BIKE_FACTOR : distKm
}

export interface CardioWeekTotal {
  dist: number // km mentah
  equiv: number // km setara lari (sepeda ×1/3)
  dur: number // detik
  sessions: number // sesi unik selesai
}

// Total jarak + durasi cardio dalam window — hanya sesi SELESAI.
// Filter gerakan sama kayak cardioMap di Progress (muscleGroup/Cardio atau category cardio).
export function cardioWeekTotal(
  sessions: Session[],
  exercises: Exercise[],
  w: PeriodWindow,
): CardioWeekTotal {
  const ids = new Set<string>()
  let dist = 0
  let equiv = 0
  let dur = 0
  for (const s of sessions) {
    if (s.endedAt === null) continue
    if (s.date < w.start || s.date > w.end) continue
    let counted = false
    for (const set of s.sets) {
      const ex = exercises.find((e) => e.id === set.exerciseId)
      if (!ex || (ex.muscleGroup !== 'Cardio' && ex.category !== 'cardio')) continue
      dist += set.distanceKm ?? 0
      equiv += cardioEquivKm(ex.name, set.distanceKm ?? 0)
      dur += set.durationSec ?? 0
      counted = true
    }
    if (counted) ids.add(s.id)
  }
  return { dist, equiv, dur, sessions: ids.size }
}

export type CardioWeekStatus = 'kurang' | 'pas' | 'lebih'

export function cardioWeekStatus(dist: number): { status: CardioWeekStatus; diff: number } {
  if (dist < CARDIO_WEEK_MIN_KM) return { status: 'kurang', diff: CARDIO_WEEK_MIN_KM - dist }
  if (dist <= CARDIO_WEEK_MAX_KM) return { status: 'pas', diff: dist - CARDIO_WEEK_MIN_KM }
  return { status: 'lebih', diff: dist - CARDIO_WEEK_MAX_KM }
}

// ===== BREAKDOWN BULANAN CARDIO — 6 kategori (Plan B) =====
// Jalan Kaki | Hiking(+Trail) | Running(Easy Running/Lari) | Treadmill | Bike | Lainnya(terhapus)
// Treadmill dipisah dari Running supaya elevasi outdoor tidak terdilusi (0 treadmill).
export type CardioCategory = 'jalan' | 'hiking' | 'running' | 'treadmill' | 'bike' | 'lain'
export const CARDIO_CATEGORY_LABEL: Record<CardioCategory, string> = {
  jalan: 'Jalan Kaki',
  hiking: 'Hiking',
  running: 'Running',
  treadmill: 'Treadmill',
  bike: 'Bersepeda',
  lain: 'Lainnya',
}

export function cardioCategoryOf(exName: string): CardioCategory {
  const n = exName.toLowerCase()
  if (n.includes('jalan kaki')) return 'jalan'
  if (n.includes('hiking') || n.includes('hike') || n.includes('trail')) return 'hiking'
  if (n.includes('treadmill')) return 'treadmill'
  if (n.includes('bike') || n.includes('sepeda') || n.includes('gowes')) return 'bike'
  if (n.includes('run') || (n.includes('lari') && !n.includes('lari kecil'))) return 'running'
  return 'lain'
}

export interface CardioBreakdown { key: CardioCategory; label: string; dist: number; equiv: number; dur: number; elev: number; sessions: number }

export function cardioMonthBreakdown(
  sessions: Session[],
  exercises: Exercise[],
  w: PeriodWindow,
): { total: CardioWeekTotal; byCat: CardioBreakdown[] } {
  const totalIds = new Set<string>()
  let totalDist = 0
  let totalEquiv = 0
  let totalDur = 0
  const byCat = new Map<CardioCategory, { dist: number; equiv: number; dur: number; elev: number; ids: Set<string> }>()
  const ensure = (k: CardioCategory) => {
    let v = byCat.get(k)
    if (!v) { v = { dist: 0, equiv: 0, dur: 0, elev: 0, ids: new Set<string>() }; byCat.set(k, v) }
    return v
  }
  for (const s of sessions) {
    if (s.endedAt === null) continue
    if (s.date < w.start || s.date > w.end) continue
    let countedTotal = false
    const catSeen = new Set<CardioCategory>()
    for (const set of s.sets) {
      const ex = exercises.find((e) => e.id === set.exerciseId)
      if (!ex || (ex.muscleGroup !== 'Cardio' && ex.category !== 'cardio')) continue
      const cat = cardioCategoryOf(ex.name)
      const bucket = ensure(cat)
      bucket.dist += set.distanceKm ?? 0
      bucket.equiv += cardioEquivKm(ex.name, set.distanceKm ?? 0)
      bucket.dur += set.durationSec ?? 0
      bucket.elev += set.elevationM ?? 0
      catSeen.add(cat)
      totalDist += set.distanceKm ?? 0
      totalEquiv += cardioEquivKm(ex.name, set.distanceKm ?? 0)
      totalDur += set.durationSec ?? 0
      countedTotal = true
    }
    if (countedTotal) totalIds.add(s.id)
    for (const c of catSeen) ensure(c).ids.add(s.id)
  }
  const ORDER: CardioCategory[] = ['jalan', 'hiking', 'running', 'treadmill', 'bike', 'lain']
  const out: CardioBreakdown[] = ORDER.filter((k) => byCat.has(k)).map((k) => {
    const v = byCat.get(k)!
    return { key: k, label: CARDIO_CATEGORY_LABEL[k], dist: v.dist, equiv: v.equiv, dur: v.dur, elev: v.elev, sessions: v.ids.size }
  }).sort((a, b) => b.dist - a.dist)
  return { total: { dist: totalDist, equiv: totalEquiv, dur: totalDur, sessions: totalIds.size }, byCat: out }
}

// Minggu dalam window bulan: ceil(daysPassed/7) untuk bulan berjalan, else ceil(daysInMonth/7).
// daysPassed = min(today,end) - start +1 (inklusif), minimal 1.
export function weeksInMonthWindow(m: PeriodWindow, today?: string): number {
  const t = today ?? todayKey()
  const end = t < m.end ? t : m.end
  const startMs = new Date(m.start + 'T00:00:00Z').getTime()
  const endMs = new Date(end + 'T00:00:00Z').getTime()
  const daysPassed = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
  return Math.max(1, Math.ceil(daysPassed / 7))
}

export function cardioMonthAvgWeekly(totalDist: number, weeks: number): number {
  return weeks > 0 ? totalDist / weeks : 0
}

export function monthWindow(today?: string): PeriodWindow {
  const key = today ?? todayKey()
  const [y, m] = key.split('-').map(Number)
  const mm = String(m).padStart(2, '0')
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { start: `${y}-${mm}-01`, end: `${y}-${mm}-${String(lastDay).padStart(2, '0')}` }
}

export function prevWeekWindow(w: PeriodWindow): PeriodWindow {
  return { start: addDays(w.start, -7), end: addDays(w.end, -7) }
}

export function prevMonthWindow(w: PeriodWindow): PeriodWindow {
  const [y, m] = w.start.split('-').map(Number)
  const pm = m === 1 ? 12 : m - 1
  const py = m === 1 ? y - 1 : y
  const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate()
  const mm = String(pm).padStart(2, '0')
  return { start: `${py}-${mm}-01`, end: `${py}-${mm}-${String(lastDay).padStart(2, '0')}` }
}

function inPeriod(s: Session, w: PeriodWindow): boolean {
  return s.endedAt !== null && !isRest(s.planName) && s.date >= w.start && s.date <= w.end
}

export function fmtRange(w: PeriodWindow): string {
  const [, m1, d1] = w.start.split('-')
  const [y2, m2, d2] = w.end.split('-')
  if (w.start.slice(0, 7) === w.end.slice(0, 7)) {
    return `${d1}–${d2} ${MONTHS[Number(m2) - 1]} ${y2}`
  }
  return `${d1} ${MONTHS[Number(m1) - 1]} – ${d2} ${MONTHS[Number(m2) - 1]} ${y2}`
}

function totalVolume(sessions: Session[], opts?: { exercises?: Exercise[]; bodyweightKg?: number }): number {
  let vol = 0
  for (const s of sessions) vol += volumeOf(s.sets, opts)
  return vol
}

interface ExerciseAgg {
  sets: number
  vol: number
  bestWeight: number // set berbeban terberat (seri → rep lebih banyak)
  bestReps: number // rep pada set terberat itu
  bestE1rm: number // e1RM terbaik set berbeban (untuk PR; cap rep di e1rm.ts)
  bestBwReps: number // rep terbanyak set tanpa beban
  totalBwReps: number
  bestDurationSec: number
  durationSec: number
  distanceKm: number
  elevationM: number
  isCardioLike: boolean
}

// Set kosong = tanpa rep, durasi, dan jarak (sisa template / sesi belum diisi).
function isEmptySet(set: Session['sets'][number]): boolean {
  return !(set.reps > 0) && !((set.durationSec ?? 0) > 0) && !((set.distanceKm ?? 0) > 0)
}

function fmtKm(km: number): string {
  return String(Math.round(km * 100) / 100).replace('.', ',')
}

function fmtDur(sec: number): string {
  const t = Math.round(sec)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const d = t % 60
  if (h > 0) return `${h} j ${m} mnt`
  if (m > 0 && d > 0) return `${m} mnt ${d} dtk`
  if (m > 0) return `${m} mnt`
  return `${d} dtk`
}

function fmtPace(durationSec: number, distanceKm: number): string {
  const per = Math.round(durationSec / distanceKm)
  return `${Math.floor(per / 60)}:${String(per % 60).padStart(2, '0')}/km`
}

function capitalize(x: string): string {
  return x.charAt(0).toUpperCase() + x.slice(1)
}

function aggregateByExercise(sessions: Session[], cardioIds: Set<string>, opts?: { exercises?: Exercise[]; bodyweightKg?: number }): Map<string, ExerciseAgg> {
  const map = new Map<string, ExerciseAgg>()
  for (const s of sessions) {
    for (const set of s.sets) {
      if (isEmptySet(set)) continue
      let a = map.get(set.exerciseId)
      if (!a) {
        a = {
          sets: 0,
          vol: 0,
          bestWeight: 0,
          bestReps: 0,
          bestE1rm: 0,
          bestBwReps: 0,
          totalBwReps: 0,
          bestDurationSec: 0,
          durationSec: 0,
          distanceKm: 0,
          elevationM: 0,
          isCardioLike: cardioIds.has(set.exerciseId),
        }
        map.set(set.exerciseId, a)
      }
      a.sets += 1
      a.vol += volumeOf([set], opts)
      if (set.weightKg > a.bestWeight || (set.weightKg === a.bestWeight && set.weightKg > 0 && set.reps > a.bestReps)) {
        a.bestWeight = set.weightKg
        a.bestReps = set.reps
      }
      a.bestE1rm = Math.max(a.bestE1rm, e1rm(set.weightKg, set.reps))
      if (!(set.weightKg > 0) && set.reps > 0) {
        a.bestBwReps = Math.max(a.bestBwReps, set.reps)
        a.totalBwReps += set.reps
      }
      a.bestDurationSec = Math.max(a.bestDurationSec, set.durationSec ?? 0)
      a.durationSec += set.durationSec ?? 0
      a.distanceKm += set.distanceKm ?? 0
      a.elevationM += set.elevationM ?? 0
    }
  }
  return map
}

function deltaMarker(cur: number, prev: number, hadPrev: boolean): string {
  if (!hadPrev) return '· baru periode ini'
  if (prev <= 0 && cur <= 0) return ''
  const d = cur - prev
  if (Math.abs(d) < 0.5) return '→ volume sama dengan periode lalu'
  return d > 0
    ? `↑${fmtNumber(Math.round(d))} kg vs periode lalu`
    : `↓${fmtNumber(Math.round(-d))} kg vs periode lalu`
}

export function formatPeriodForAI(input: {
  sessions: Session[]
  exercises: Exercise[]
  bodyweights: Bodyweight[]
  window: PeriodWindow
  prev?: PeriodWindow
  kind?: 'mingguan' | 'bulanan'
}): string {
  const { sessions, exercises, bodyweights, window: w, prev, kind = 'mingguan' } = input
  // Volume gerakan bodyweight pakai berat badan terakhir dari log.
  const volOpts = { exercises, bodyweightKg: latestBodyweightKg(bodyweights) }

  const title =
    kind === 'bulanan'
      ? `Rekap Bulanan Latihan — ${MONTHS[Number(w.start.slice(5, 7)) - 1]} ${w.start.slice(0, 4)}`
      : `Rekap Mingguan Latihan — ${fmtRange(w)}`

  const finished = [...sessions.filter((s) => inPeriod(s, w))].sort((a, b) => a.date.localeCompare(b.date))
  const lines: string[] = [title, '']

  if (finished.length === 0) {
    lines.push('Tidak ada sesi selesai dalam periode ini.')
    return lines.join('\n')
  }

  // Sesi per plan
  const byPlan = new Map<string, number>()
  for (const s of finished) byPlan.set(s.planName, (byPlan.get(s.planName) ?? 0) + 1)
  const planText = Array.from(byPlan.entries()).map(([p, n]) => (n > 1 ? `${p} ×${n}` : p)).join(' · ')
  lines.push(`Sesi selesai: ${finished.length} (${planText})`)
  lines.push('Daftar sesi:')
  // Tanpa label siklus 5/3/1 (19 Des 2026: sudah tidak dipakai) — cukup
  // nama sesi + intensitas autoregulasi kalau tercatat + penanda extra.
  for (const s of finished) {
    const bits = [s.planName]
    if (s.intensity) bits.push(autoIntensityOf(s.intensity).label)
    if (s.isExtra) bits.push('extra')
    lines.push(`- ${s.date} ${bits.join(' · ')}`)
  }
  lines.push('')

  // Tanpa total durasi: jam sesi manual itu estimasi / sering telat ditutup,
  // angkanya tidak bisa dipercaya (pernah 20 j 35 mnt seminggu).
  const totalSets = finished.reduce((a, s) => a + s.sets.filter((x) => !isEmptySet(x)).length, 0)
  lines.push(
    `Total: ${totalSets} set · ${fmtNumber(Math.round(totalVolume(finished, volOpts)))} kg volume`,
    '',
  )

  // Set per otot termasuk secondary — hitungan persis kartu Progress.
  // Bulanan: rata-rata per minggu, bukan total bulan lawan target mingguan.
  const muscleRows = setsPerMuscle(finished, exercises, true)
  if (kind === 'bulanan') {
    const weeks = weeksInMonthWindow(w)
    lines.push(`Set per otot (rata-rata/minggu dari ${weeks} minggu, termasuk secondary, target ${SET_TARGET_MIN}–${SET_TARGET_MAX}):`)
    for (const r of [...muscleRows].sort((a, b) => b.sets - a.sets)) {
      const avg = r.sets / weeks
      lines.push(`- ${r.muscle}: ${fmtNumber(Math.round(avg * 10) / 10)} set/minggu · ${capitalize(setTargetStatus(avg))} (${fmtNumber(Math.round(r.sets * 10) / 10)} set total)`)
    }
  } else {
    lines.push(`Set per otot (termasuk secondary, target ${SET_TARGET_MIN}–${SET_TARGET_MAX}/minggu):`)
    for (const r of [...muscleRows].sort((a, b) => b.sets - a.sets)) {
      lines.push(`- ${r.muscle}: ${fmtNumber(Math.round(r.sets * 10) / 10)} set · ${capitalize(setTargetStatus(r.sets))}`)
    }
  }
  lines.push('')

  // Cardio bagian sendiri: setara lari vs target, bukan tenggelam di per
  // gerakan strength karena volumenya 0 kg.
  const cardio = cardioMonthBreakdown(finished, exercises, w)
  if (cardio.total.dist > 0 || cardio.total.dur > 0) {
    const t = cardio.total
    const statusText = (km: number) => {
      const st = cardioWeekStatus(km)
      return st.status === 'pas' ? 'Pas' : `${capitalize(st.status)} ${fmtKm(st.diff)} km`
    }
    const head = kind === 'bulanan'
      ? `Cardio: ${fmtKm(t.equiv)} km setara lari · rata-rata ${fmtKm(cardioMonthAvgWeekly(t.equiv, weeksInMonthWindow(w)))} km/minggu (target ${CARDIO_WEEK_MIN_KM}–${CARDIO_WEEK_MAX_KM} · ${statusText(cardioMonthAvgWeekly(t.equiv, weeksInMonthWindow(w)))})`
      : `Cardio: ${fmtKm(t.equiv)} km setara lari (target ${CARDIO_WEEK_MIN_KM}–${CARDIO_WEEK_MAX_KM} · ${statusText(t.equiv)})`
    const headBits = [head]
    if (Math.abs(t.dist - t.equiv) > 0.05) headBits.push(`${fmtKm(t.dist)} km mentah`)
    if (t.dur > 0) headBits.push(fmtDur(t.dur))
    headBits.push(`${t.sessions} sesi`)
    lines.push(headBits.join(' · '))
    for (const c of cardio.byCat) {
      if (!(c.dist > 0) && !(c.dur > 0)) continue
      const bits: string[] = []
      if (c.dist > 0) bits.push(Math.abs(c.dist - c.equiv) > 0.05 ? `${fmtKm(c.dist)} km (${fmtKm(c.equiv)} setara lari)` : `${fmtKm(c.dist)} km`)
      if (c.dur > 0) bits.push(fmtDur(c.dur))
      if (c.dist > 0 && c.dur > 0) bits.push(`pace ${fmtPace(c.dur, c.dist)}`)
      if (c.elev > 0) bits.push(`${fmtNumber(Math.round(c.elev))} m naik`)
      lines.push(`- ${c.label}: ${bits.join(' · ')}`)
    }
    lines.push('')
  }

  // Per gerakan strength + delta vs periode sebelumnya + PR vs semua riwayat
  const cardioIds = new Set(
    exercises.filter((e) => e.muscleGroup === 'Cardio' || e.category === 'cardio').map((e) => e.id),
  )
  const agg = aggregateByExercise(finished, cardioIds, volOpts)
  const aggPrev = prev ? aggregateByExercise(sessions.filter((s) => inPeriod(s, prev)), cardioIds, volOpts) : null
  const aggHistory = aggregateByExercise(
    sessions.filter((s) => s.endedAt !== null && !isRest(s.planName) && s.date < w.start),
    cardioIds, volOpts,
  )
  // Fallback via nama bila ID ganti (hapus-buat ulang library)
  const lookup = (map: Map<string, ExerciseAgg> | null, exId: string): ExerciseAgg | undefined => {
    if (!map) return undefined
    const direct = map.get(exId)
    if (direct) return direct
    const curName = getExerciseName(exercises, exId).toLowerCase().trim()
    if (curName.startsWith('[terhapus')) return undefined
    for (const [id, a] of map) {
      if (getExerciseName(exercises, id).toLowerCase().trim() === curName) return a
    }
    return undefined
  }

  const strength = [...agg.entries()]
    .filter(([, a]) => !a.isCardioLike)
    .sort((x, y) => y[1].vol - x[1].vol || y[1].sets - x[1].sets)
  if (strength.length > 0) {
    lines.push('Per gerakan:')
    let idx = 1
    for (const [exId, a] of strength) {
      const name = getExerciseName(exercises, exId)
      const prevAgg = lookup(aggPrev, exId)
      const hist = lookup(aggHistory, exId)
      const bits: string[] = []
      let isPr = false
      if (a.bestWeight > 0) {
        const lalu = prevAgg && prevAgg.bestWeight > 0 && (prevAgg.bestWeight !== a.bestWeight || prevAgg.bestReps !== a.bestReps)
          ? ` (lalu ${fmtNumber(prevAgg.bestWeight)}kg×${prevAgg.bestReps})` : ''
        bits.push(`terbaik ${fmtNumber(a.bestWeight)}kg×${a.bestReps}${lalu}`)
        // PR = e1RM terbaik ngalahin semua riwayat sebelum window.
        // Tanpa riwayat bukan PR, itu baru.
        isPr = !!hist && hist.bestE1rm > 0 && a.bestE1rm > hist.bestE1rm + 1e-9
      } else if (a.bestBwReps > 0) {
        const lalu = prevAgg && prevAgg.bestBwReps > 0 && prevAgg.bestBwReps !== a.bestBwReps
          ? ` (lalu BW×${prevAgg.bestBwReps})` : ''
        bits.push(`terbaik BW×${a.bestBwReps}${lalu}`)
        bits.push(`total ${a.totalBwReps} rep`)
        isPr = !!hist && hist.bestBwReps > 0 && a.bestBwReps > hist.bestBwReps
      } else if (a.durationSec > 0) {
        const lalu = prevAgg && prevAgg.bestDurationSec > 0 && prevAgg.bestDurationSec !== a.bestDurationSec
          ? ` (lalu ${fmtDur(prevAgg.bestDurationSec)})` : ''
        bits.push(`terbaik ${fmtDur(a.bestDurationSec)}${lalu}`)
        if (a.durationSec !== a.bestDurationSec) bits.push(`total ${fmtDur(a.durationSec)}`)
      }
      if (a.vol > 0) bits.push(`vol ${fmtNumber(Math.round(a.vol))} kg`)
      const marker = aggPrev ? deltaMarker(a.vol, prevAgg?.vol ?? 0, !!prevAgg) : ''
      lines.push(`${idx}. ${name} — ${a.sets} set · ${bits.join(' · ')}${marker ? ` ${marker}` : ''}${isPr ? ' · PR' : ''}`)
      idx++
    }
    lines.push('')
  }

  // Berat badan dalam periode — delta vs acuan: bila ≥2 timbang dalam window pakai first→last di window; bila 1 pakai lastBefore
  const bwIn = bodyweights.filter((b) => b.date >= w.start && b.date <= w.end).sort((a, b) => a.date.localeCompare(b.date))
  const bwBefore = bodyweights.filter((b) => b.date < w.start).sort((a, b) => a.date.localeCompare(b.date))
  const lastBefore = bwBefore.length ? bwBefore[bwBefore.length - 1] : null
  if (bwIn.length >= 1) {
    const cur = bwIn[bwIn.length - 1]
    const startKg = bwIn.length >= 2 ? bwIn[0].kg : lastBefore ? lastBefore.kg : null
    const endKg = cur.kg
    if (startKg != null) {
      const d = endKg - startKg
      lines.push(`Berat badan: ${fmtNumber(startKg)} → ${fmtNumber(endKg)} kg (${d >= 0 ? '+' : '−'}${fmtNumber(Math.abs(Math.round(d * 10) / 10))})`)
    } else {
      lines.push(`Berat badan: ${fmtNumber(endKg)} kg`)
    }
  }

  return lines.join('\n')
}

// ===== Opsi periode untuk dropdown rekap =====

export interface PeriodOption {
  start: string
  end: string
  label: string
}

function earliestSessionDate(sessions: Session[]): string | null {
  let earliest: string | null = null
  for (const s of sessions) {
    if (s.endedAt === null) continue
    if (!earliest || s.date < earliest) earliest = s.date
  }
  return earliest
}

// Daftar minggu dari minggu sesi pertama sampai minggu berjalan (terbaru dulu).
// Tanpa data → cukup minggu berjalan. Cap 52 minggu TERBARU (yang tua dipangkas).
export function listWeekOptions(sessions: Session[], today?: string): PeriodOption[] {
  const t = today ?? todayKey()
  const earliest = earliestSessionDate(sessions)
  const current = weekWindow(t)
  let cursor = mondayOf(earliest && earliest < t ? earliest : t)
  // Jaga-jaga data masa depan aneh: mulai tak boleh lewat dari minggu berjalan.
  if (cursor > current.start) cursor = current.start

  // Cap dari sisi terbaru: minggu berjalan wajib ikut.
  const floor = addDays(current.start, -51 * 7)
  if (cursor < floor) cursor = floor

  const options: PeriodOption[] = []
  while (cursor <= current.start && options.length < 52) {
    const end = addDays(cursor, 6)
    options.push({ start: cursor, end, label: fmtRange({ start: cursor, end }) })
    cursor = addDays(cursor, 7)
  }
  return options.reverse()
}

// Daftar bulan kalender dari bulan sesi pertama sampai bulan berjalan (terbaru dulu).
export function listMonthOptions(sessions: Session[], today?: string): PeriodOption[] {
  const t = today ?? todayKey()
  const ty = Number(t.slice(0, 4))
  const tm = Number(t.slice(5, 7))
  const earliest = earliestSessionDate(sessions)

  let y = earliest ? Number(earliest.slice(0, 4)) : ty
  let m = earliest ? Number(earliest.slice(5, 7)) : tm

  const options: PeriodOption[] = []
  while (y < ty || (y === ty && m <= tm)) {
    const mm = String(m).padStart(2, '0')
    const w = monthWindow(`${y}-${mm}-15`)
    options.push({ ...w, label: `${MONTHS[m - 1]} ${y}` })
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return options.reverse()
}
