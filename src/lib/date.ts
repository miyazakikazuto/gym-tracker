// Semua operasi tanggal pakai WIB (UTC+7)
const WIB_OFFSET = 7 * 60 * 60 * 1000

export function dateKey(ts: number | Date): string {
  const d = new Date(ts)
  return new Date(d.getTime() + WIB_OFFSET).toISOString().slice(0, 10)
}

export function todayKey(): string {
  return dateKey(Date.now())
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) - WIB_OFFSET)
}

export function dayOfWeek(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function formatHM(ts: number | null): string {
  if (!ts) return '—'
  const d = new Date(ts + WIB_OFFSET)
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key)
  return dateKey(new Date(d.getTime() + n * 86400000))
}

// 12:00 WIB placeholder untuk sesi manual/Riwayat (gymstore.ts buildSession)
export function isNoonPlaceholder(ts: number, dateKeyStr: string): boolean {
  return ts === parseKey(dateKeyStr).getTime() + 12 * 60 * 60 * 1000
}

export function weekStart(key: string): string {
  const dow = dayOfWeek(key)
  return addDays(key, -dow)
}

// Senin minggu kalender tsb (untuk week program 5/3/1 — terpisah dari
// weekStart Minggu yang dipakai statistik cardio). dayOfWeek: 0=Minggu.
export function mondayOf(key: string): string {
  const dow = dayOfWeek(key)
  return addDays(key, -((dow + 6) % 7))
}

// Minggu Senin–Minggu yang mayoritas harinya jatuh di bulan [start, end].
// Tiap minggu kalender masuk tepat satu bulan — minggu yang nyebrang batas
// bulan (mis. 30 Nov–6 Des: 6 dari 7 hari di Des) ikut bulan mayoritasnya,
// jadi halaman bulanan tidak pernah campur dua bulan.
export function weeksOfMonth(start: string, end: string): Array<{ start: string; end: string }> {
  const weeks: Array<{ start: string; end: string }> = []
  let mon = mondayOf(start)
  const lastMon = mondayOf(end)
  while (mon <= lastMon) {
    let inMonth = 0
    for (let d = 0; d < 7; d++) {
      const day = addDays(mon, d)
      if (day >= start && day <= end) inMonth++
    }
    if (inMonth >= 4) weeks.push({ start: mon, end: addDays(mon, 6) })
    mon = addDays(mon, 7)
  }
  return weeks
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export function formatDMYWIB(key: string): string {
  const [y, m, d] = key.split('-')
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`
}

// Parse input tanggal gaya app "DD/MM/YYYY" (terima - . / spasi sebagai pemisah)
// → key YYYY-MM-DD, atau null bila tidak valid (tgl/bln di luar jangkauan,
// Februari 29 non-kabisat, tahun < 2000 atau > 2100).
// Dipakai form yang tidak bisa mengandalkan popup date bawaan browser.
export function parseDMY(raw: string): string | null {
  const parts = raw.trim().split(/[\s./-]+/).filter(Boolean)
  if (parts.length !== 3) return null
  const [d, m, y] = parts.map(Number)
  if (![d, m, y].every((n) => Number.isInteger(n))) return null
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d > lastDay) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// Key YYYY-MM-DD → teks input "DD/MM/YYYY" (kebalikan parseDMY).
export function formatDMYInput(key: string): string {
  const [y, m, d] = key.split('-')
  if (!y || !m || !d) return ''
  return `${d}/${m}/${y}`
}

// volume helpers
// Faktor berat badan untuk volume gerakan bodyweight (disetujui Miya 2 Des 2026):
// Pull-Up/Chin-Up/Dips mengangkat ~100% berat badan, Push-Up ~64% (kaki masih
// napak di lantai). Gerakan lain — termasuk hold isometrik (Plank, Wall Sit,
// Dead Hang) dan cardio — faktor 0, volumenya tetap dari beban yang diisi
// per set. Cardio tidak ikut.
export function bodyweightFactorFor(name: string): number {
  if (/push-up/i.test(name)) return 0.64
  if (/pull-up|chin-up|dips/i.test(name)) return 1
  return 0
}

// Berat badan terakhir dari log (tanggal terbesar). 0 bila belum ada entri —
// volume bodyweight ikut 0, sama seperti sebelum fitur ini.
export function latestBodyweightKg(bodyweights: { date: string; kg: number }[]): number {
  if (bodyweights.length === 0) return 0
  return bodyweights.reduce((a, b) => (b.date >= a.date ? b : a)).kg
}

export function volumeOf(
  sets: { weightKg: number; reps: number; durationSec?: number; exerciseId?: string }[],
  opts?: { exercises?: { id: string; name: string }[]; bodyweightKg?: number },
): number {
  const exById = opts?.exercises ? new Map(opts.exercises.map((e) => [e.id, e.name])) : undefined
  const bw = opts?.bodyweightKg ?? 0
  return sets.reduce((acc, s) => {
    const extra = exById && s.exerciseId && bw > 0 ? bodyweightFactorFor(exById.get(s.exerciseId) ?? '') * bw : 0
    return acc + (s.weightKg + extra) * (s.durationSec != null ? s.durationSec / 60 : s.reps)
  }, 0)
}