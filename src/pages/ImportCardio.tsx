// Impor batch cardio dari link (dibuat Muse dari screenshot Strava).
// Rute tersembunyi /impor — tidak ada di tab, dibuka dari link saja.
// Format parameter ada di lib/cardioImport.ts. Menulis Firestore pakai
// auth user sendiri, sama seperti quick-log; tidak ada panggilan jaringan lain.
import { useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useData } from '../context/DataContext'
import { useUid } from '../context/AuthContext'
import { formatDMYWIB } from '../lib/date'
import { fmtInput } from '../lib/helpers'
import { AUTO_INTENSITIES } from '../lib/autoreg'
import { buildQuickWalkSet, createSession, updateSession } from '../lib/gymstore'
import {
  parseCardioImportParams,
  findImportExercise,
  findImportDuplicate,
  findEmptyCardioSession,
  importExerciseLabel,
  fmtImportDuration,
} from '../lib/cardioImport'
import type { AutoIntensity } from '../types'

export default function ImportCardio() {
  const { sessions, exercises, ready, showToast } = useData()
  const uid = useUid()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const items = parseCardioImportParams(params.getAll('a'))

  const [checked, setChecked] = useState<Record<number, boolean>>({})
  const [intensities, setIntensities] = useState<Record<number, AutoIntensity>>({})
  const [savedIdx, setSavedIdx] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  if (!ready) return <div className="empty">Memuat…</div>

  const rows = items.map((item, i) => {
    if (!item.ok) return { i, item, exercise: undefined, dup: null, eligible: false }
    const exercise = findImportExercise(exercises, item.type)
    // Yang baru saja disimpan di tampilan ini jangan berubah label jadi
    // "sudah ada" gara-gara snapshot Firestore datang belakangan.
    const dup = savedIdx.has(i) ? null : findImportDuplicate(item, sessions, exercises)
    return { i, item, exercise, dup, eligible: !!exercise && !dup && !savedIdx.has(i) }
  })
  const isChecked = (i: number, eligible: boolean) => eligible && (checked[i] ?? true)
  const selected = rows.filter((r) => isChecked(r.i, r.eligible))

  async function saveAll() {
    if (busy || selected.length === 0) return
    setBusy(true)
    setResult(null)
    // Bekukan pilihan + data lama sekarang: snapshot yang datang di tengah
    // simpan tidak boleh bikin ride kedua yang jaraknya mirip ikut tertolak.
    const todo = selected
    const sessionsAtStart = sessions
    const reused = new Set<string>()
    const saved: number[] = []
    let failed = 0
    for (const r of todo) {
      if (!r.item.ok || !r.exercise) continue
      const item = r.item
      const intensity = intensities[r.i] ?? 'medium'
      try {
        const set = buildQuickWalkSet(r.exercise.id, 1, item.distanceKm, item.durationSec, item.elevationM)
        if (!set) throw new Error('invalid')
        const endedAt = item.startedAt + item.durationSec * 1000
        const empty = findEmptyCardioSession(sessionsAtStart, item.date, reused)
        if (empty) {
          reused.add(empty.id)
          await updateSession(uid, empty.id, { startedAt: item.startedAt, endedAt, intensity, sets: [set] })
        } else {
          await createSession(uid, {
            date: item.date,
            planId: null,
            planName: 'Cardio',
            note: '',
            startedAt: item.startedAt,
            endedAt,
            intensity,
            sets: [set],
          })
        }
        saved.push(r.i)
      } catch {
        failed++
      }
    }
    setSavedIdx((prev) => new Set([...prev, ...saved]))
    const skipped = rows.length - todo.length
    setResult(
      `${saved.length} aktivitas tersimpan` +
        (skipped > 0 ? ` · ${skipped} dilewati (sudah ada / tidak dipilih / tidak valid)` : '') +
        (failed > 0 ? ` · ${failed} gagal — cek koneksi, lalu ketuk Simpan lagi` : ''),
    )
    if (saved.length > 0) showToast(`${saved.length} aktivitas cardio tersimpan`)
    setBusy(false)
  }

  return (
    <>
      <div className="page-title">Impor Cardio</div>
      {items.length === 0 ? (
        <div className="card">
          <div className="small muted">Link ini tidak berisi aktivitas. Minta link impor baru dari screenshot Strava.</div>
        </div>
      ) : (
        <>
          <div className="small muted" style={{ marginBottom: 8 }}>
            Cek dulu, lalu simpan sekali. Yang sudah tercatat otomatis dilewati.
          </div>
          {rows.map((r) => (
            <div className="card" key={r.i}>
              {!r.item.ok ? (
                <>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="badge warn">Tidak valid</span>
                    <span className="small">{r.item.error}</span>
                  </div>
                  <div className="small muted" style={{ marginTop: 4, wordBreak: 'break-all' }}>{r.item.raw}</div>
                </>
              ) : (
                <>
                  <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
                    <input
                      type="checkbox"
                      checked={isChecked(r.i, r.eligible)}
                      disabled={!r.eligible || busy}
                      onChange={(e) => setChecked((c) => ({ ...c, [r.i]: e.target.checked }))}
                      style={{ marginTop: 3 }}
                    />
                    <span>
                      <b>{r.exercise?.name ?? importExerciseLabel(r.item.type)}</b>{' '}
                      <span className="muted">
                        {formatDMYWIB(r.item.date)} · {r.item.time}
                      </span>
                      <div className="small">
                        {fmtInput(r.item.distanceKm)} km · {fmtImportDuration(r.item.durationSec)}
                        {r.item.elevationM != null ? ` · elevasi ${r.item.elevationM} m` : ''}
                      </div>
                    </span>
                  </label>
                  {savedIdx.has(r.i) ? (
                    <div style={{ marginTop: 6 }}><span className="badge ok">Tersimpan</span></div>
                  ) : r.dup ? (
                    <div className="small muted" style={{ marginTop: 6 }}>
                      <span className="badge warn">Sudah ada</span> tanggal ini sudah tercatat {r.dup.exerciseName}{' '}
                      {fmtInput(r.dup.distanceKm)} km
                    </div>
                  ) : !r.exercise ? (
                    <div className="small muted" style={{ marginTop: 6 }}>
                      <span className="badge warn">Gerakan tidak ada</span> “{importExerciseLabel(r.item.type)}” belum ada di
                      library
                    </div>
                  ) : (
                    <div className="row" style={{ gap: 6, marginTop: 8 }}>
                      <span className="small muted">Intensitas</span>
                      <select
                        value={intensities[r.i] ?? 'medium'}
                        disabled={busy}
                        onChange={(e) => setIntensities((s) => ({ ...s, [r.i]: e.target.value as AutoIntensity }))}
                        aria-label="Intensitas"
                      >
                        {AUTO_INTENSITIES.map((o) => (
                          <option key={o.key} value={o.key}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {result && (
            <div className="card">
              <div className="small">{result}</div>
            </div>
          )}
          <button className="btn primary wide" disabled={busy || selected.length === 0} onClick={() => void saveAll()}>
            {busy ? 'Menyimpan…' : `Simpan semua (${selected.length})`}
          </button>
          <button className="btn ghost wide" style={{ marginTop: 8 }} onClick={() => navigate('/progress')}>
            Lihat Progress
          </button>
        </>
      )}
    </>
  )
}
