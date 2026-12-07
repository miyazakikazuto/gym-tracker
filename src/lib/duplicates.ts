import type { Exercise } from '../types'

// Normalisasi nama untuk deteksi duplikat — hanya varian penulisan dari
// gerakan yang SAMA (kapital, spasi, jamak, curl/row).
//
// JANGAN strip kata equipment di depan/belakang nama: "Cable Crunch" vs
// "Crunch" adalah dua gerakan berbeda, tapi strip "cable " bikin keduanya
// normalisasi ke "crunch" dan terkelompok sebagai duplikat. Kalau grup itu
// digabungkan, Crunch (gerakan lama, ada riwayat sesi) ikut terhapus dan
// set-nya pindah ke Cable Crunch — kasus 7 Des 2026.
export function normalizeForDup(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\bpress\b/g, 'press')
    .replace(/\bcurls?\b/g, 'curl')
    .replace(/\brows?\b/g, 'row')
    .replace(/\bs\b/g, '')
}

export function findDuplicateGroups(exercises: Exercise[]): Exercise[][] {
  const groups = new Map<string, Exercise[]>()
  for (const ex of exercises) {
    const key = normalizeForDup(ex.name)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(ex)
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .sort((a, b) => b.length - a.length)
}
