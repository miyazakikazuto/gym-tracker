import { useCallback, useEffect, useMemo, useRef, useState, memo, type CSSProperties } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useUid } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import { updateSession, deleteSession, makeSetId } from '../lib/gymstore'
import { formatHM, formatDMYWIB, parseKey, isNoonPlaceholder, latestBodyweightKg } from '../lib/date'
import { getExerciseName, categoryKeysOfExercise, exerciseIsDuration, bestSetResult, fmtNumber, isCountedSession, normalizeRestSession, renumberExerciseSets, moveExerciseSets, toggleFlag } from '../lib/helpers'
import { e1rm } from '../lib/e1rm'
import { presetByName, presetByLooseName, stripSticker, isRestLoose } from '../lib/templates'
import { AUTO_INTENSITIES, autoIntensityOf, autoPrefillWeight, intensityForRpe } from '../lib/autoreg'
import { rampWeights } from '../lib/setRamp'
import { deleteField } from 'firebase/firestore'
import { getPrescribedWeights, getScheme, getSbdLiftForSession, computeExcludedTypes, computePosition } from '../lib/progression'
import { formatSessionForAI, findPrevSessionsByExercise } from '../lib/sessionSummary'
import { REHAB_ISO_HOLD_SEC, REHAB_PAIN_STOP, rehabWaveAt, rehabPoolKeys } from '../lib/rehab'
import Modal from '../components/Modal'
import StuckSessionBanner from '../components/StuckSessionBanner'
import { cleanEmptySets, stuckSessions } from '../lib/quickStart'
import DecimalInput from '../components/DecimalInput'
import type { AutoIntensity, SessionSet } from '../types'

interface SetResult {
  weightKg: number
  reps: number
  durationSec?: number
  distanceKm?: number
  elevationM?: number
}

// Jam mulai/selesai di header sesi bisa diedit (ketuk jamnya) — picker
// time bawaan HP, 24 jam tanpa PM (ikut format jam HP, HP Miya sudah 24 jam).
const TIME_BTN_STYLE: CSSProperties = {
  background: 'none',
  border: 'none',
  padding: 0,
  font: 'inherit',
  fontSize: 'inherit',
  color: 'var(--muted)',
  textDecoration: 'underline',
  textDecorationStyle: 'dashed',
  textUnderlineOffset: 2,
  cursor: 'pointer',
}

const TIME_INPUT_STYLE: CSSProperties = {
  background: 'transparent',
  border: '1px solid var(--border)',
  borderRadius: 6,
  padding: '1px 6px',
  font: 'inherit',
  fontSize: 'inherit',
  color: 'var(--text)',
  width: 92,
}

// Kode error Firebase (permission-denied/unavailable/…) — toast generik
// "cek koneksi" menelan info ini sehingga gagal-hapus tak terdiagnosis.
function errCode(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'code' in e) return String((e as { code: unknown }).code)
  return e instanceof Error ? e.message : 'unknown'
}

export default function Session() {
  const { id } = useParams<{ id: string }>()
  const uid = useUid()
  const navigate = useNavigate()
  const { sessions, exercises, bodyweights, settings, ready, showToast } = useData()

  const session = sessions.find((s) => s.id === id)
  const [note, setNote] = useState(session?.note ?? '')
  const [localSets, setLocalSets] = useState<SessionSet[]>(session?.sets ?? [])
  const [localRpe, setLocalRpe] = useState<number | null>(() => {
    if (session?.rpe != null) return session.rpe
    const vals = Object.values(session?.rpes ?? {})
    if (vals.length > 0) return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
    return null
  })
  const [syncPending, setSyncPending] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  // Undo hapus set: snapshot ditahan 5 detik sebelum dianggap final.
  const [undoDelete, setUndoDelete] = useState<{ set: SessionSet; index: number } | null>(null)
  const undoRef = useRef<{ set: SessionSet; index: number } | null>(null)
  const undoTimer = useRef<number | undefined>(undefined)
  // Timer terpisah per jenis data — aksi satu jenis tidak membatalkan write jenis lain
  const setsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rpeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [editingWhich, setEditingWhich] = useState<'start' | 'end' | null>(null)
  // Daftar gerakan di luar kategori hari ini — dibuka manual, default tertutup
  const [showOtherEx, setShowOtherEx] = useState(false)
  const [exQuery, setExQuery] = useState('')
  // Kotak "Tambah set cepat" yang ditampilkan per gerakan — default tersembunyi,
  // tampilkan lewat tombol "▸ Tambah set cepat" (sementara, selama halaman sesi dibuka).
  const [quickAddShown, setQuickAddShown] = useState<Record<string, boolean>>({})
  const lastWrittenRef = useRef('')
  const lastWrittenSetsRef = useRef<SessionSet[] | null>(null)
  const pendingCount = useRef(0)
  // Perubahan yang belum sukses ditulis — dipakai untuk flush saat keluar halaman
  const dirtyRef = useRef<{ sets?: SessionSet[]; note?: string; rpe?: number | null }>({})
  // Write autosave yang sedang terbang. finish/saveDone menunggu ini dulu,
  // supaya write lama tidak mendarat setelah write final dan menimpanya (B10).
  const inFlightRef = useRef<Set<Promise<unknown>>>(new Set())
  const trackedUpdate = useCallback((sid: string, payload: never) => {
    const pr = updateSession(uid, sid, payload)
    inFlightRef.current.add(pr)
    void pr.catch(() => undefined).finally(() => inFlightRef.current.delete(pr))
    return pr
  }, [uid])
  // Lookup best e1RM per gerakan — dibangun sekali per data, bukan scan per render
  const bestE1RmMap = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of sessions) {
      if (s.id === id || s.endedAt === null) continue
      for (const set of s.sets) {
        if (set.weightKg <= 0) continue
        const e = e1rm(set.weightKg, set.reps)
        if (e > (map.get(set.exerciseId) ?? 0)) map.set(set.exerciseId, e)
      }
    }
    return map
  }, [sessions, id])

  // Lookup hasil set terakhir per (gerakan, set ke-N) — sesi selesai, terbaru dulu
  const lastSetMap = useMemo(() => {
    const map = new Map<string, Map<number, SetResult>>()
    const finished = sessions
      .filter((s) => s.id !== id && s.endedAt !== null)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.startedAt - a.startedAt))
    for (const s of finished) {
      for (const set of s.sets) {
        const hasData = set.weightKg > 0 || set.durationSec != null || (set.distanceKm ?? 0) > 0
        if (!hasData) continue
        let bySet = map.get(set.exerciseId)
        if (!bySet) {
          bySet = new Map()
          map.set(set.exerciseId, bySet)
        }
        if (!bySet.has(set.setNumber)) {
          bySet.set(set.setNumber, {
            weightKg: set.weightKg,
            reps: set.reps,
            durationSec: set.durationSec,
            distanceKm: set.distanceKm,
            elevationM: set.elevationM,
          })
        }
      }
    }
    return map
  }, [sessions, id])

  // Autosave dengan diff: tulis Firestore hanya jika nilai benar-benar berubah
  const scheduleSync = useCallback(
    (nextSets: SessionSet[]) => {
      if (!id) return
      // Fast-path: kesamaan referensi → tidak perlu stringify (mutateSets selalu buat array baru,
      // jadi kasus ini hanya terjadi bila nextSets sudah pernah dijadwalkan dan belum berubah).
      if (nextSets === lastWrittenSetsRef.current) {
        delete dirtyRef.current.sets
        return
      }
      if (dirtyRef.current.sets === nextSets) {
        // Sudah pending dengan referensi yang sama — biarkan timer yang berjalan
        return
      }
      const json = JSON.stringify(nextSets)
      if (json === lastWrittenRef.current) {
        // Sudah tersimpan di server → tidak ada yang perlu ditulis
        lastWrittenSetsRef.current = nextSets
        delete dirtyRef.current.sets
        return
      }
      dirtyRef.current.sets = nextSets
      setSyncPending(true)
      pendingCount.current++
      if (setsTimer.current) clearTimeout(setsTimer.current)
      setsTimer.current = setTimeout(async () => {
        try {
          await trackedUpdate(id, { sets: nextSets } as never)
          // Ref baru di-update SETELAH write sukses — kalau gagal, edit tetap dicoba lagi
          lastWrittenRef.current = json
          lastWrittenSetsRef.current = nextSets
          if (dirtyRef.current.sets === nextSets) delete dirtyRef.current.sets
        } catch {
          /* gagal: tetap dirty → ditulis ulang saat aksi berikutnya / keluar halaman */
        } finally {
          pendingCount.current = Math.max(0, pendingCount.current - 1)
          if (pendingCount.current === 0) setSyncPending(false)
        }
      }, 400)
    },
    [id, trackedUpdate],
  )

  const mutateSets = useCallback(
    (next: SessionSet[]) => {
      setLocalSets(next)
      scheduleSync(next)
    },
    [scheduleSync],
  )

  const patchSet = useCallback(
    (setId: string, patch: Partial<SessionSet>) => {
      setLocalSets((cur) => {
        const next = cur.map((s) => (s.id === setId ? { ...s, ...patch } : s))
        scheduleSync(next)
        return next
      })
    },
    [scheduleSync],
  )

  const removeSet = useCallback(
    (setId: string) => {
      let removed: { set: SessionSet; index: number } | null = null
      setLocalSets((cur) => {
        const index = cur.findIndex((s) => s.id === setId)
        if (index >= 0) removed = { set: cur[index], index }
        if (index < 0) return cur
        // Set yang tersisa dinomori ulang 1..n — daftar jangan mulai dari 2.
        const next = renumberExerciseSets(cur.filter((s) => s.id !== setId), cur[index].exerciseId)
        scheduleSync(next)
        return next
      })
      // Tunda sampai updater selesai (StrictMode bisa memanggilnya 2×),
      // lalu tawarkan undo selama 5 detik.
      void Promise.resolve().then(() => {
        if (!removed) return
        undoRef.current = removed
        setUndoDelete(removed)
        window.clearTimeout(undoTimer.current)
        undoTimer.current = window.setTimeout(() => {
          undoRef.current = null
          setUndoDelete(null)
        }, 5000)
      })
    },
    [scheduleSync],
  )

  // Pindah urutan satu gerakan dalam sesi (naik/turun satu posisi) —
  // gerakan yang kelupaan dan baru ditambah belakangan bisa dipindah ke atas.
  const moveExercise = useCallback(
    (exerciseId: string, dir: -1 | 1) => {
      setLocalSets((cur) => {
        const next = moveExerciseSets(cur, exerciseId, dir)
        if (next === cur) return cur
        scheduleSync(next)
        return next
      })
    },
    [scheduleSync],
  )

  // Sembunyikan / tampilkan kotak "Tambah set cepat" per gerakan.
  const toggleQuickAdd = useCallback((exerciseId: string) => {
    setQuickAddShown((cur) => toggleFlag(cur, exerciseId))
  }, [])

  const restoreDeleted = useCallback(() => {
    const d = undoRef.current
    window.clearTimeout(undoTimer.current)
    undoRef.current = null
    setUndoDelete(null)
    if (!d) return
    setLocalSets((cur) => {
      if (cur.some((s) => s.id === d.set.id)) return cur
      const next = [...cur]
      next.splice(Math.min(d.index, next.length), 0, d.set)
      // Set yang dikembalikan ikut dihitung ulang dari posisinya.
      const renumbered = renumberExerciseSets(next, d.set.exerciseId)
      scheduleSync(renumbered)
      return renumbered
    })
  }, [scheduleSync])

  const stepWeight = useCallback(
    (setId: string, delta: number) => {
      setLocalSets((cur) => {
        const s = cur.find((x) => x.id === setId)
        if (!s) return cur
        const next = cur.map((x) =>
          x.id === setId ? { ...x, weightKg: Math.max(0, Math.round((s.weightKg + delta) * 10) / 10) } : x,
        )
        scheduleSync(next)
        return next
      })
    },
    [scheduleSync],
  )

  useEffect(() => {
    if (session) {
      setNote(session.note ?? '')
      setLocalSets(session.sets)
      if (session.rpe != null) setLocalRpe(session.rpe)
      else {
        const vals = Object.values(session.rpes ?? {})
        setLocalRpe(vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null)
      }
    }
  }, [id, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // Flush best-effort saat keluar halaman: tulis perubahan yang belum sempat tersimpan
  useEffect(() => {
    return () => {
      ;[setsTimer, noteTimer, rpeTimer].forEach((t) => { if (t.current) clearTimeout(t.current) })
      const d = dirtyRef.current
      const payload: { sets?: SessionSet[]; note?: string; rpe?: number | null } = {}
      if (d.sets) payload.sets = d.sets
      if (d.note != null) payload.note = d.note
      if (d.rpe !== undefined) payload.rpe = d.rpe
      if (Object.keys(payload).length > 0 && id) {
        updateSession(uid, id, payload as never).catch(() => undefined)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Normalisasi sekali per sesi: Rest rusak-data (stiker siklus / extra /
  // Berlangsung / berisi set) dirapikan jadi Rest Day selesai — tanpa ubah makna.
  const normalizedRef = useRef('')
  useEffect(() => {
    if (!ready || !session || !isRestLoose(session.planName)) return
    if (normalizedRef.current === session.id) return
    normalizedRef.current = session.id
    const patch: Record<string, unknown> = { ...normalizeRestSession(session) }
    if (session.cycleLabel !== undefined) patch.cycleLabel = deleteField()
    if (session.scheme !== undefined) patch.scheme = deleteField()
    if (session.cycle !== undefined) patch.cycle = deleteField()
    if (session.sessionIndex !== undefined) patch.sessionIndex = deleteField()
    if (Object.keys(patch).length === 0) return
    updateSession(uid, session.id, patch as never).catch((e) => {
      console.error('[session] normalisasi rest gagal:', e)
      showToast(`Gagal merapikan sesi Rest (${errCode(e)}) — cek koneksi`, 'error')
    })
  }, [ready, session, uid, showToast])

  if (!ready || !session) {
    return <div className="empty">Memuat sesi…</div>
  }

  // sid di atas SEMUA early-return: del() (hoisted) dipakai branch Rest —
  // const di bawah return tak pernah terinisialisasi → TDZ saat Hapus diklik.
  const sid = session.id

  // Rest Day = hari istirahat: tanpa gerakan, set, RPE, stiker, atau tombol
  // workout. Tampil sebagai kartu info + hapus saja.
  if (isRestLoose(session.planName)) {
    return (
      <div className="page">
        <div className="row spread">
          <div>
            <div className="page-title">😴 Rest</div>
            <div className="subtitle" style={{ marginBottom: 0 }}>
              {formatDMYWIB(session.date)} · hari istirahat — tanpa gerakan
            </div>
          </div>
          <button className="icon-btn" aria-label="Hapus sesi" onClick={() => setConfirmDel(true)}>🗑</button>
        </div>
        <div className="card">
          <div className="card-title">Istirahat penuh</div>
          <div className="small muted">
            Tidak ada gerakan, set, RPE, atau stiker siklus. Sesi ini tidak majuin siklus maupun rotasi.
          </div>
        </div>
        <div className="form-actions">
          <button className="btn ghost" onClick={() => navigate(-1)}>Kembali</button>
        </div>
        {confirmDel && (
          <Modal onClose={() => setConfirmDel(false)} label="Hapus sesi">
            <h3>Hapus sesi ini?</h3>
            <div className="small muted" style={{ marginBottom: 10 }}>
              "Rest" ({formatDMYWIB(session.date)}) akan dihapus permanen.
            </div>
            <div className="form-actions sticky">
              <button className="btn ghost" onClick={() => setConfirmDel(false)}>Batal</button>
              <button className="btn danger" onClick={() => { setConfirmDel(false); void del() }}>Hapus</button>
            </div>
          </Modal>
        )}
      </div>
    )
  }

  const isActive = session.endedAt === null

  // Parse 5/3/1 context dari planName — mis. "[C1-S05] Leg Day — 3×3"
  const cycleMatch = session.planName.match(/\[C(\d+)-S(\d+)\]/)
  const planSessionIdx = cycleMatch ? Number(cycleMatch[2]) - 1 : -1
  const planExcluded = computeExcludedTypes(settings)
  const planScheme = planSessionIdx >= 0 ? getScheme(planSessionIdx, planExcluded) : null
  const planLift = planSessionIdx >= 0 ? getSbdLiftForSession(planSessionIdx, planExcluded) : undefined
  const planTM = settings.trainingMax
  // 5/3/1 aktif hanya bila TM diset dan bukan autoregulasi/rehab — label
  // siklus & wave ("[C7-S03] Upper — 3×5") cuma tampil di mode itu.
  const is531Active =
    settings.autoRegMode !== true &&
    settings.rehabMode !== true &&
    !!(planTM && (planTM.squat > 0 || planTM.bench > 0 || planTM.deadlift > 0))

  function addSet(exerciseId: string) {
    const dur = exerciseIsDuration(exercises, exerciseId)
    // Cardio (mis. Jalan Kaki) TIDAK di pre-fill: tiap jalan beda — nilai lama
    // hanya tampil sebagai placeholder abu-abu, bukan data. Berlaku juga untuk
    // pre-fill rehab-hold (cardio bukan isometrik 30 dtk).
    const cardio = isCardio(exerciseId)
    const prev = cardio
      ? undefined
      : localSets
        .filter((s) => s.exerciseId === exerciseId)
        .slice()
        .sort((a, b) => b.setNumber - a.setNumber)[0]
    const maxNo = localSets
      .filter((s) => s.exerciseId === exerciseId)
      .reduce((m, s) => Math.max(m, s.setNumber), 0)
    const setNo = maxNo + 1
    let w = 0
    let r = 0
    // Rehab: gerakan durasi (isometrik) pre-fill ikut wave sesi (W1 30s → W2 35s → W3 40s → W4 30s)
    const rehabHold = settings.rehabMode === true ? rehabWaveAt(session?.sessionIndex ?? 0).isoHoldSec : REHAB_ISO_HOLD_SEC
    let d: number | undefined = dur ? (settings.rehabMode === true && !cardio ? rehabHold : 0) : undefined
    let d2: number | undefined = undefined
    let elev: number | undefined = undefined
    if (prev) {
      w = prev.weightKg
      r = dur ? 0 : prev.reps
      d = dur ? prev.durationSec ?? 0 : undefined
      d2 = prev.distanceKm
      elev = prev.elevationM
    } else if (!cardio && settings.autoRegMode === true && session?.intensity) {
      // Autoregulasi: pre-fill dari set terbaik sebelumnya, dikali faktor
      // intensitas sesi (Ringan 80% / Sedang 90% / Berat 100%) — bukan dari TM.
      const best = bestSetResult(sessions, sid, exerciseId)
      if (best) {
        w = autoPrefillWeight(best.weightKg, session.intensity)
        r = dur ? 0 : best.reps
        d = dur ? best.durationSec ?? 0 : undefined
        d2 = best.distanceKm
      }
    } else if (!cardio && planScheme && planTM && planLift) {
      // 5/3/1: pre-fill dari TM sesuai tipe sesi (Leg→Squat, Push→Bench, Pull→Deadlift)
      if (planTM[planLift] > 0) {
        const weights = getPrescribedWeights(planScheme, planTM[planLift])
        const prescribed = weights[setNo - 1] ?? weights[weights.length - 1]
        if (prescribed) { w = prescribed.weight; r = typeof prescribed.reps === 'number' ? prescribed.reps : 0 }
      }
      if (w === 0) {
        const best = bestSetResult(sessions, sid, exerciseId)
        if (best) {
          w = best.weightKg
          r = dur ? 0 : best.reps
          d = dur ? best.durationSec ?? 0 : undefined
          d2 = best.distanceKm
        }
      }
    } else if (!cardio) {
      const best = bestSetResult(sessions, sid, exerciseId)
      if (best) {
        w = best.weightKg
        r = dur ? 0 : best.reps
        d = dur ? best.durationSec ?? 0 : undefined
        d2 = best.distanceKm
      }
    }
    mutateSets([
      ...localSets,
      { id: makeSetId(), exerciseId, setNumber: setNo, weightKg: w, reps: r, ...(d !== undefined ? { durationSec: d } : {}), ...(d2 !== undefined ? { distanceKm: d2 } : {}), ...(elev !== undefined ? { elevationM: elev } : {}) },
    ])
  }

  // Prefill tambah-set-cepat: set terakhir sesi ini → set terbaik sesi lalu
  // (× faktor intensitas kalau autoregulasi). Awal & puncak mulai dari nilai
  // yang sama (ramp datar) sampai user mengubahnya.
  function quickPrefill(exerciseId: string): { w: number; r: number } {
    const prev = localSets
      .filter((s) => s.exerciseId === exerciseId)
      .slice()
      .sort((a, b) => b.setNumber - a.setNumber)[0]
    if (prev) return { w: prev.weightKg, r: prev.reps }
    const best = bestSetResult(sessions, sid, exerciseId)
    if (!best) return { w: 0, r: 0 }
    const w = settings.autoRegMode === true && session?.intensity
      ? autoPrefillWeight(best.weightKg, session.intensity)
      : best.weightKg
    return { w, r: best.reps }
  }

  // Buat N set sekaligus dengan bobot ramp awal → puncak (lihat setRamp.ts).
  function addQuickSets(exerciseId: string, weights: number[], reps: number) {
    const maxNo = localSets
      .filter((s) => s.exerciseId === exerciseId)
      .reduce((m, s) => Math.max(m, s.setNumber), 0)
    mutateSets([
      ...localSets,
      ...weights.map((weightKg, i) => ({
        id: makeSetId(),
        exerciseId,
        setNumber: maxNo + i + 1,
        weightKg,
        reps,
      })),
    ])
  }

  function patchNote(next: string) {
    setNote(next)
    const trimmed = next.trim()
    dirtyRef.current.note = trimmed
    setSyncPending(true)
    pendingCount.current++
    if (noteTimer.current) clearTimeout(noteTimer.current)
    noteTimer.current = setTimeout(async () => {
      try {
        await trackedUpdate(sid, { note: trimmed } as never)
        if (dirtyRef.current.note === trimmed) delete dirtyRef.current.note
      } catch {
        /* gagal: tetap dirty, ditulis ulang saat keluar halaman */
      } finally {
        pendingCount.current = Math.max(0, pendingCount.current - 1)
        if (pendingCount.current === 0) setSyncPending(false)
      }
    }, 600)
  }

  function patchSessionRpe(value: number | null) {
    setLocalRpe(value)
    dirtyRef.current.rpe = value
    setSyncPending(true)
    pendingCount.current++
    if (rpeTimer.current) clearTimeout(rpeTimer.current)
    rpeTimer.current = setTimeout(async () => {
      try {
        await trackedUpdate(sid, { rpe: value } as never)
        if (dirtyRef.current.rpe === value) delete dirtyRef.current.rpe
      } catch {
        /* gagal: tetap dirty */
      } finally {
        pendingCount.current = Math.max(0, pendingCount.current - 1)
        if (pendingCount.current === 0) setSyncPending(false)
      }
    }, 400)
  }

  function patchSessionIntensity(value: AutoIntensity) {
    if (!uid) return
    void updateSession(uid, sid, { intensity: value } as never)
      .catch(() => showToast('Gagal ubah intensitas — cek koneksi', 'error'))
  }

  function isCardio(exId: string): boolean {
    const ex = exercises.find((e) => e.id === exId)
    if (!ex) return false
    return ex.muscleGroup === 'Cardio' || ex.category === 'cardio'
  }

  async function drainAutosave() {
    ;[setsTimer, noteTimer, rpeTimer].forEach((t) => { if (t.current) clearTimeout(t.current) })
    await Promise.allSettled([...inFlightRef.current])
  }

  async function finish() {
    await drainAutosave()
    try {
      await updateSession(uid, sid, { note: note.trim(), endedAt: Date.now(), sets: cleanEmptySets(localSets), rpe: localRpe } as never)
    } catch {
      showToast('Gagal menyelesaikan sesi — cek koneksi internet', 'error')
      return
    }
    dirtyRef.current = {}
    ;[setsTimer, noteTimer, rpeTimer].forEach((t) => { if (t.current) clearTimeout(t.current) })
    navigate('/history')
  }

  async function saveDone() {
    await drainAutosave()
    try {
      await updateSession(uid, sid, { note: note.trim(), sets: cleanEmptySets(localSets), rpe: localRpe } as never)
    } catch {
      showToast('Gagal menyimpan — cek koneksi internet', 'error')
      return
    }
    dirtyRef.current = {}
    ;[setsTimer, noteTimer, rpeTimer].forEach((t) => { if (t.current) clearTimeout(t.current) })
    setSyncPending(false)
    navigate(-1)
  }

  async function del() {
    try {
      await deleteSession(uid, sid)
    } catch (e) {
      console.error('[session] hapus gagal:', e)
      showToast(`Gagal menghapus sesi (${errCode(e)}) — cek koneksi internet`, 'error')
      return
    }
    navigate('/')
  }

  const grouped = new Map<string, SessionSet[]>()
  for (const s of localSets) {
    const arr = grouped.get(s.exerciseId) ?? []
    arr.push(s)
    grouped.set(s.exerciseId, arr)
  }

  const addPool = (() => {
    const cat = (presetByLooseName(session.planName) ?? presetByName(session.planName))?.key
    if (!cat) return exercises
    // Full Body (key 'easy') bisa akses SEMUA gerakan — tanpa filter.
    if (cat === 'easy') return exercises
    // Arm & Shoulder (key 'push'): bahu + lengan — filter per muscleGroup,
    // karena kategori push/pull tidak membedakan lengan dari dada/punggung.
    if (cat === 'push') {
      return exercises.filter((e) => ['Bahu', 'Bisep', 'Trisep', 'Forearm'].includes(e.muscleGroup))
    }
    // Upper (key 'pull'): dada + punggung → kategori push + pull.
    // Key rehab (leg-iso/upper-r) tidak match kategori library — petakan dulu
    const keys = cat === 'pull' ? ['push', 'pull'] : rehabPoolKeys(cat)
    return exercises.filter((e) => categoryKeysOfExercise(e).some((k) => keys.includes(k)))
  })()

  // Gerakan di luar kategori hari ini — tetap bisa ditambahkan (mis. Bench Press
  // di Leg Day). Dipisah dari daftar saran supaya urutan saran tetap fokus
  // pada kategori hari, tapi tidak ada lagi yang benar-benar terkunci.
  const otherExercises = (() => {
    const inPool = new Set(addPool.map((e) => e.id))
    return exercises
      .filter((e) => !inPool.has(e.id))
      .sort((a, b) => a.name.localeCompare(b.name))
  })()

  // Daftar tambah gerakan polos (alfabetis) — tanpa saran/ranking.
  // Gerakan yang sudah ada di sesi tidak ditampilkan lagi.
  const usedExerciseIds = new Set(localSets.map((s) => s.exerciseId))
  const poolToAdd = [...addPool]
    .filter((e) => !usedExerciseIds.has(e.id))
    .sort((a, b) => a.name.localeCompare(b.name))
  // Cari gerakan: ketik nama / grup otot → hasil dari SEMUA gerakan
  // (bukan cuma pool hari ini), alfabetis, tanpa yang sudah ada di sesi.
  const exQueryNorm = exQuery.trim().toLowerCase()
  const searchResults =
    exQueryNorm.length === 0
      ? null
      : exercises
          .filter(
            (e) =>
              !usedExerciseIds.has(e.id) &&
              (e.name.toLowerCase().includes(exQueryNorm) || e.muscleGroup.toLowerCase().includes(exQueryNorm)),
          )
          .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="page">
      <div className="row spread">
        <div>
          <div className="page-title">{session.planName}</div>
          <div className="subtitle" style={{ marginBottom: 0 }}>
            {formatDMYWIB(session.date)} · mulai{' '}
            {editingWhich === 'start' ? (
              <input
                type="time"
                autoFocus
                value={formatHM(session.startedAt)}
                onBlur={() => setEditingWhich(null)}
                onKeyDown={(e) => { if (e.key === 'Escape') setEditingWhich(null) }}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(':').map(Number)
                  if (!Number.isFinite(h) || !Number.isFinite(m)) return
                  const base = parseKey(session.date).getTime()
                  const next = base + h * 3600000 + m * 60000
                  if (session.endedAt && next >= session.endedAt) {
                    showToast('Jam mulai harus sebelum jam selesai', 'error')
                    return
                  }
                  void updateSession(uid, session.id, { startedAt: next } as never)
                    .then(() => setEditingWhich(null))
                    .catch(() => showToast('Gagal ubah jam — cek koneksi', 'error'))
                }}
                style={TIME_INPUT_STYLE}
              />
            ) : (
              <button
                onClick={() => setEditingWhich('start')}
                title="ubah jam mulai"
                style={TIME_BTN_STYLE}
              >
                {formatHM(session.startedAt)}
                {isNoonPlaceholder(session.startedAt, session.date) ? ' · estimasi ✎' : ' ✎'}
              </button>
            )}
            {session.endedAt && (
              <>
                {' · selesai '}
                {editingWhich === 'end' ? (
                  <input
                    type="time"
                    autoFocus
                    value={formatHM(session.endedAt)}
                    onBlur={() => setEditingWhich(null)}
                    onKeyDown={(e) => { if (e.key === 'Escape') setEditingWhich(null) }}
                    onChange={(e) => {
                      const [h, m] = e.target.value.split(':').map(Number)
                      if (!Number.isFinite(h) || !Number.isFinite(m)) return
                      const base = parseKey(session.date).getTime()
                      const next = base + h * 3600000 + m * 60000
                      if (next <= session.startedAt) {
                        showToast('Jam selesai harus setelah jam mulai', 'error')
                        return
                      }
                      void updateSession(uid, session.id, { endedAt: next } as never)
                        .then(() => setEditingWhich(null))
                        .catch(() => showToast('Gagal ubah jam — cek koneksi', 'error'))
                    }}
                    style={TIME_INPUT_STYLE}
                  />
                ) : (
                  <button
                    onClick={() => setEditingWhich('end')}
                    title="ubah jam selesai"
                    style={TIME_BTN_STYLE}
                  >
                    {formatHM(session.endedAt)} ✎
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <button className="icon-btn" aria-label="Hapus sesi" onClick={() => setConfirmDel(true)}>🗑</button>
      </div>

      <StuckSessionBanner
        sessions={stuckSessions([session], Date.now())}
        onClose={() => void finish()}
      />

      <div className="row" style={{ margin: '12px 0' }}>
        <span className={'badge ' + (isActive ? 'warn' : 'ok')}>
          {isActive ? 'Berlangsung' : 'Selesai'}
        </span>
        {(() => {
          // 5/3/1 mati (autoreg/rehab/TM kosong) — tidak ada label siklus /
          // wave; cuma badge Extra & intensitas yang tampil.
          if (!is531Active) {
            if (!session.isExtra && !session.intensity) return null
            return (
              <>
                {session.isExtra && <span className="badge warn">Extra</span>}
                {session.intensity && (
                  <span className="badge accent">
                    {autoIntensityOf(session.intensity).label} · {autoIntensityOf(session.intensity).rpe}
                  </span>
                )}
              </>
            )
          }
          // Stiker salah (mis. Leg Day ditempel Easy Day) → benerin di layar langsung
          let label: string | null = session.cycleLabel ?? null
          let wave: string | null = session.scheme ?? null
          // Nama kanonis polos — planName berstiker ("[C1-S01] Leg Day — 3×5")
          // membuat includes() lama selalu true, jadi label ganda lolos.
          const barePlan = presetByLooseName(session.planName)?.name ?? stripSticker(session.planName)
          const mismatch = !!(label && !label.includes(barePlan))
          if (!label || mismatch) {
            const before = sessions.filter(
              (x) => isCountedSession(x) && (x.date < session.date || (x.date === session.date && x.startedAt < session.startedAt)),
            )
            try {
              const ex = computeExcludedTypes(settings)
              const pos = computePosition(before, ex, settings.skippedSessions ?? 0)
              const correctWave = getScheme(pos.sessionIndex, ex)?.label ?? wave
              const correctLabel = `[C${pos.cycle}-S${String(pos.sessionIndex + 1).padStart(2, '0')}] ${barePlan}${correctWave ? ` — ${correctWave}` : ''}`
              label = correctLabel
              wave = correctWave
            } catch { /* biarkan label lama */ }
          } else if (!wave) {
            const idx = session.sessionIndex ?? null
            if (idx != null) try { wave = getScheme(idx, computeExcludedTypes(settings))?.label ?? null } catch { /* ignore */ }
          }
          // Deteksi diluar jadwal untuk info (bukan error): planName beda dari yang dihitung retroaktif
          // Sudah ditangani oleh guard mismatch di atas — badge warning tidak perlu lagi bila sudah dibenerin
          if (!label && !wave && !session.isExtra && !session.intensity) return null
          return (
            <>
              {session.isExtra && <span className="badge warn">Extra</span>}
              {session.intensity && (
                <span className="badge accent">
                  {autoIntensityOf(session.intensity).label} · {autoIntensityOf(session.intensity).rpe}
                </span>
              )}
              {label && <span className="badge accent">{label}</span>}
              {wave && <span className="badge">{wave}</span>}
            </>
          )
        })()}
        <span className="badge">{localSets.length} set</span>
        {syncPending && <span className="badge">•• menyimpan</span>}
        <button
          className="btn sm ghost"
          style={{ marginLeft: 'auto' }}
          onClick={() => {
            if (!session) return
            const snapshot: typeof session = { ...session, sets: localSets }
            const text = formatSessionForAI(snapshot, exercises, findPrevSessionsByExercise(sessions, snapshot), latestBodyweightKg(bodyweights))
            navigator.clipboard.writeText(text).then(
              () => showToast('Ringkasan disalin — tempel ke Claude'),
              () => showToast('Gagal menyalin — coba lagi', 'error'),
            )
          }}
        >
          📋 Salin untuk AI
        </button>
      </div>

      <label className="row small muted" style={{ gap: 6, margin: '-4px 0 12px', cursor: 'pointer' }} title="Extra = sesi tambahan, tidak majuin siklus 5/3/1, rotasi, maupun rehab. Bisa diubah kapan saja — siklus kehitung ulang otomatis.">
        <input
          type="checkbox"
          checked={session.isExtra === true}
          onChange={(e) => {
            const checked = e.target.checked
            void updateSession(uid, session.id, { isExtra: checked } as never)
              .then(() => showToast(checked ? 'Ditandai extra — siklus kehitung ulang' : 'Balik counted — siklus kehitung ulang'))
              .catch(() => showToast('Gagal ubah status extra — cek koneksi', 'error'))
          }}
        />
        Sesi tambahan (extra — tidak majuin siklus)
      </label>

      {undoDelete && (
        <div className="card row spread" style={{ padding: '10px 12px', borderColor: 'var(--danger)' }}>
          <span className="small">1 set dihapus</span>
          <button className="btn sm ghost" onClick={restoreDeleted}>↩ Urungkan</button>
        </div>
      )}

      {grouped.size === 0 && (
        <div className="card empty">Belum ada gerakan. Tambahkan lewat tombol di bawah.</div>
      )}

      {Array.from(grouped.entries()).map(([exId, sets], idx) => {
        const dur = exerciseIsDuration(exercises, exId)
        const cardio = isCardio(exId)
        const e1RmRef = bestE1RmMap.get(exId) ?? 0
        return (
        <div className="card" key={exId}>
            <div className="card-title">
              <span>
                {getExerciseName(exercises, exId)}
                {/* e1RM Epley tidak valid untuk hold isometrik (durasi) — badge disembunyikan */}
                {!cardio && !dur && e1RmRef > 0 && (
                  <span className="badge accent" style={{ marginLeft: 8 }}>e1RM ~{fmtNumber(e1RmRef)} kg</span>
                )}
              </span>
              <div className="row" style={{ gap: 4 }}>
                <button className="btn sm ghost" disabled={idx === 0} onClick={() => moveExercise(exId, -1)} aria-label="Pindah gerakan ke atas">↑</button>
                <button className="btn sm ghost" disabled={idx === grouped.size - 1} onClick={() => moveExercise(exId, 1)} aria-label="Pindah gerakan ke bawah">↓</button>
                <button className="btn sm ghost" onClick={() => addSet(exId)}>+ Set</button>
              </div>
            </div>
          <div className="row small muted" style={{ padding: '2px 0 6px' }}>
            <span className="num">#</span>
            {!cardio && <span className="grow">Beban (kg)</span>}
            {cardio ? (
              <>
                <span style={{ width: 76, textAlign: 'center' }}>Durasi</span>
                <span style={{ width: 60, textAlign: 'center' }}>Jarak</span>
                <span style={{ width: 60, textAlign: 'center' }}>Elevasi</span>
                <span style={{ width: 56, textAlign: 'center' }}>Pace</span>
              </>
            ) : (
              <>
                <span style={{ width: 76, textAlign: 'center' }}>{dur ? 'Durasi (j·m·d)' : 'Rep'}</span>
                <span className="int">Int</span>
              </>
            )}
            <span style={{ width: 32 }} />
          </div>
          {sets.slice().sort((a, b) => a.setNumber - b.setNumber).map((s) => {
            const prev = lastSetMap.get(exId)?.get(s.setNumber) ?? null
            const pct = !cardio && !dur && s.weightKg > 0 && s.reps > 0 && e1RmRef > 0
              ? (s.weightKg / e1RmRef) * 100
              : null
            return (
              <SetRow
                key={s.id}
                s={s}
                dur={dur}
                isCardio={cardio}
                prev={prev}
                pct={pct}
                onStep={stepWeight}
                onPatch={patchSet}
                onRemove={removeSet}
              />
            )
          })}
          {!cardio && !dur && (
            <>
              <div style={{ display: quickAddShown[exId] ? undefined : 'none' }}>
                <QuickAddSets prefill={quickPrefill(exId)} onAdd={(weights, reps) => addQuickSets(exId, weights, reps)} onHide={() => toggleQuickAdd(exId)} />
              </div>
              {!quickAddShown[exId] && (
                <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => toggleQuickAdd(exId)} aria-label="Tampilkan tambah set cepat">▸ Tambah set cepat</button>
              )}
            </>
          )}

        </div>
        )
      })}

      <div className="card">
        <div className="card-title">Tambahkan gerakan</div>
        {exercises.length === 0 ? (
          <div className="small muted">Belum ada gerakan di database. Tambahkan di tab Gerakan.</div>
        ) : (
          <>
            {addPool.length === 0 && (
              <div className="small muted" style={{ marginBottom: 8 }}>
                Belum ada gerakan kategori {(presetByLooseName(session.planName) ?? presetByName(session.planName))?.name}. Tambahkan di tab Gerakan,
                atau pakai gerakan kategori lain di bawah.
              </div>
            )}
            <div className="row" style={{ gap: 6, marginBottom: 10 }}>
              <input
                className="input"
                value={exQuery}
                onChange={(e) => setExQuery(e.target.value)}
                placeholder="Cari gerakan… (mis. squat, bahu)"
                aria-label="Cari gerakan"
              />
              {exQuery.length > 0 && (
                <button className="btn sm ghost" onClick={() => setExQuery('')} aria-label="Bersihkan pencarian">
                  ✕
                </button>
              )}
            </div>
            {searchResults !== null ? (
              searchResults.length === 0 ? (
                <div className="small muted">Tidak ada gerakan yang cocok dengan “{exQuery.trim()}”.</div>
              ) : (
                <div className="row wrap">
                  {searchResults.map((ex) => (
                    <button key={ex.id} className="btn sm ghost" onClick={() => addSet(ex.id)}>
                      + {ex.name}
                    </button>
                  ))}
                </div>
              )
            ) : (
              <>
                {poolToAdd.length > 0 && (
                  <div className="row wrap">
                    {poolToAdd.map((ex) => (
                      <button key={ex.id} className="btn sm ghost" onClick={() => addSet(ex.id)}>
                        + {ex.name}
                      </button>
                    ))}
                  </div>
                )}
                {otherExercises.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <button className="btn sm ghost" onClick={() => setShowOtherEx((v) => !v)}>
                      {showOtherEx ? '▾' : '▸'} Gerakan kategori lain ({otherExercises.length})
                    </button>
                    {showOtherEx && (
                      <div className="row wrap" style={{ marginTop: 8 }}>
                        {otherExercises.map((ex) => (
                          <button key={ex.id} className="btn sm ghost" onClick={() => addSet(ex.id)}>
                            + {ex.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      <div className="field">
        <label>Catatan sesi</label>
        <textarea
          className="input"
          value={note}
          onChange={(e) => patchNote(e.target.value)}
          rows={2}
          placeholder="Cara badan hari ini, PR, dll…"
        />
      </div>

      {/* Intensitas sesi — bisa diubah di sini (sesi dari Riwayat tidak bawa intensitas) */}
      {settings.autoRegMode === true && (
        <div className="card">
          <div className="card-title">Intensitas sesi</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {AUTO_INTENSITIES.map((o) => (
              <button
                key={o.key}
                className={'rpe-chip' + (session.intensity === o.key ? ' active' : '')}
                onClick={() => patchSessionIntensity(o.key)}
                title={`${o.desc} (≈ ${o.rpe})`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            {session.intensity ? autoIntensityOf(session.intensity).desc : 'Belum dipilih — badge intensitas tidak tampil'}
          </div>
        </div>
      )}

      {/* RPE sesi 1-10 di bawah — bukan per gerakan */}
      <div className="card">
        <div className="card-title">RPE Sesi (1-10)</div>
        <div className="row wrap" style={{ gap: 6 }}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
            <button
              key={v}
              className={'rpe-chip' + (localRpe === v ? ' active' : '') + (v > 8 ? ' danger' : '')}
              onClick={() => patchSessionRpe(localRpe === v ? null : v)}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="small muted" style={{ marginTop: 6 }}>
          {localRpe == null
            ? '6: Ringan · 7–8: Sedang · 9–10: Berat'
            : (() => {
                const opt = intensityForRpe(localRpe)
                return opt ? `RPE ${localRpe} → ${opt.label} · ${opt.rpe}` : `RPE ${localRpe} — di bawah Ringan`
              })()}
        </div>
      </div>

      {settings.rehabMode === true && (
        <div className="card">
          <div className="card-title">Nyeri / panas (0–10)</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
              <button
                key={v}
                className={'rpe-chip' + (v > REHAB_PAIN_STOP ? ' danger' : '')}
                onClick={() => patchNote((note.replace(/\s*nyeri:\d+/g, '').trim() + ` nyeri:${v}`).trim())}
              >
                {v}
              </button>
            ))}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            Stop gerakan bila &gt;{REHAB_PAIN_STOP} (aturan rehab). Tercatat di note sesi.
          </div>
        </div>
      )}

      <div className="form-actions">
        {isActive ? (
          <button className="btn ok" onClick={() => finish()}>✓ Selesai latihan</button>
        ) : (
          <button className="btn ok" onClick={() => saveDone()}>✓ Simpan perubahan</button>
        )}
        <button className="btn ghost" onClick={() => navigate(-1)}>Kembali</button>
      </div>

      {confirmDel && (
        <Modal onClose={() => setConfirmDel(false)} label="Hapus sesi">
          <h3>Hapus sesi ini?</h3>
          <div className="small muted" style={{ marginBottom: 10 }}>
            "{session.planName}" ({formatDMYWIB(session.date)}) akan dihapus permanen.
          </div>
      <div className="form-actions sticky">
            <button className="btn ghost" onClick={() => setConfirmDel(false)}>Batal</button>
            <button className="btn danger" onClick={() => { setConfirmDel(false); void del() }}>Hapus</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

// Input durasi jam·menit·DETIK — detik wajib ada untuk hold isometrik 30-45 dtk.
// Tanpa kolom detik, hold 30 dtk tampil kosong dan ke-wipe jadi 0 saat diedit.
function DurInputs({ value, onChange }: { value: number; onChange: (sec: number) => void }) {
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const sec = value % 60
  const num = (v: string, min: number, max?: number) => {
    const n = Math.floor(Number(v) || 0)
    return Math.max(min, max === undefined ? n : Math.min(max, n))
  }
  // Lebar via CSS .wt.dur (46px, tanpa spinner) — JANGAN inline width kecil,
  // spinner desktop memakan tempat sehingga digit tidak kelihatan di web.
  return (
    <div className="row" style={{ gap: 2, alignItems: 'center' }}>
      <input
        className="wt dur"
        type="number"
        inputMode="numeric"
        min={0}
        value={h || ''}
        placeholder="0"
        aria-label="Jam"
        onChange={(e) => onChange(num(e.target.value, 0) * 3600 + m * 60 + sec)}
      />
      <span className="small muted">j</span>
      <input
        className="wt dur"
        type="number"
        inputMode="numeric"
        min={0}
        max={59}
        value={m || ''}
        placeholder="0"
        aria-label="Menit"
        onChange={(e) => onChange(h * 3600 + num(e.target.value, 0, 59) * 60 + sec)}
      />
      <span className="small muted">mnt</span>
      <input
        className="wt dur"
        type="number"
        inputMode="numeric"
        min={0}
        max={59}
        value={sec || ''}
        placeholder="0"
        aria-label="Detik"
        onChange={(e) => onChange(h * 3600 + m * 60 + num(e.target.value, 0, 59))}
      />
      <span className="small muted">dtk</span>
    </div>
  )
}

// Tambah-set-cepat: slider jumlah set (1–7) + beban awal & puncak + reps
// sekali isi. Bobot tiap set = ramp awal → puncak (lihat setRamp.ts).
// Set yang sudah dibuat tetap bisa diubah satu-satu di barisnya.
function QuickAddSets({ prefill, onAdd, onHide }: {
  prefill: { w: number; r: number }
  onAdd: (weights: number[], reps: number) => void
  onHide: () => void
}) {
  const [count, setCount] = useState(3)
  const [startW, setStartW] = useState(prefill.w)
  const [peakW, setPeakW] = useState(prefill.w)
  const [reps, setReps] = useState(prefill.r)
  const preview = rampWeights(startW, peakW, count)
  return (
    <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: '10px 12px', marginTop: 8 }}>
      <div className="row spread small muted" style={{ marginBottom: 2 }}>
        <span>Tambah set cepat</span>
        <span>{count} set</span>
        <button className="btn sm ghost" onClick={onHide} aria-label="Sembunyikan tambah set cepat">Sembunyikan</button>
      </div>
      <input
        type="range"
        min={1}
        max={7}
        step={1}
        value={count}
        onChange={(e) => setCount(Number(e.target.value))}
        aria-label="Jumlah set"
        style={{ width: '100%', accentColor: 'var(--accent)' }}
      />
      <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Awal (kg)
          <DecimalInput value={startW} onCommit={(n) => setStartW(n)} placeholder="0" ariaLabel="Beban awal kg" />
        </label>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Puncak (kg)
          <DecimalInput value={peakW} onCommit={(n) => setPeakW(n)} placeholder="0" ariaLabel="Beban puncak kg" />
        </label>
        <label className="small muted" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          Rep
          <input
            className="wt"
            type="number"
            inputMode="numeric"
            min={0}
            value={reps || ''}
            placeholder="0"
            aria-label="Rep per set"
            onChange={(e) => setReps(Number(e.target.value))}
          />
        </label>
        <button className="btn sm" style={{ alignSelf: 'flex-end' }} onClick={() => onAdd(preview, reps)}>
          ＋ Buat {count} set
        </button>
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>
        {preview.map((w) => fmtNumber(w)).join(' → ')} kg · {reps || 0} rep/set
      </div>
    </div>
  )
}

const SetRow = memo(function SetRow({
  s,
  dur,
  isCardio,
  prev,
  pct,
  onStep,
  onPatch,
  onRemove,
}: {
  s: SessionSet
  dur: boolean
  isCardio: boolean
  prev: SetResult | null
  pct: number | null
  onStep: (id: string, delta: number) => void
  onPatch: (id: string, patch: Partial<SessionSet>) => void
  onRemove: (id: string) => void
}) {
  return (
    <div className="set-row">
      <span className="num">{s.setNumber}</span>
      {isCardio ? (
        <>
          <DurInputs value={s.durationSec ?? 0} onChange={(sec) => onPatch(s.id, { durationSec: sec })} />
          <DecimalInput
            value={s.distanceKm ?? 0}
            onCommit={(n) => onPatch(s.id, { distanceKm: n })}
            placeholder={prev && prev.distanceKm ? fmtNumber(prev.distanceKm) : '0'}
            className="wt dist"
            ariaLabel="Jarak km"
          />
          <input
            className="wt"
            type="number"
            inputMode="numeric"
            min={0}
            value={s.elevationM || ''}
            placeholder={prev && prev.elevationM ? String(prev.elevationM) : '0'}
            onChange={(e) => onPatch(s.id, { elevationM: Number(e.target.value) })}
          />
          <span className="small muted" style={{ width: 56, textAlign: 'center' }}>
            {s.durationSec && s.distanceKm ? paceStr(s.durationSec / 60, s.distanceKm) + '/km' : '—'}
          </span>
        </>
      ) : (
        <>
          <button className="step-btn" onClick={() => onStep(s.id, -0.5)} disabled={!s.weightKg}>−</button>
          <DecimalInput
            value={s.weightKg}
            onCommit={(n) => onPatch(s.id, { weightKg: n })}
            placeholder={prev ? fmtNumber(prev.weightKg) : '0'}
            ariaLabel="Beban kg"
          />
          <button className="step-btn" onClick={() => onStep(s.id, 0.5)}>＋</button>
          {dur ? (
            // Durasi pakai jam·menit·detik — detik wajib untuk hold isometrik.
            // Backend tetap simpan durationSec.
            <DurInputs value={s.durationSec ?? 0} onChange={(sec) => onPatch(s.id, { durationSec: sec })} />
          ) : (
            <input
              className="wt"
              type="number"
              inputMode="numeric"
              min={0}
              value={s.reps || ''}
              placeholder={prev ? String(prev.reps) : '0'}
              onChange={(e) => onPatch(s.id, { reps: Number(e.target.value) })}
            />
          )}
          {pct !== null ? (
            <span className={'int int-' + intZone(pct)}>~{Math.round(pct)}%</span>
          ) : (
            <span className="int" />
          )}
        </>
      )}
      <button className="icon-btn danger" aria-label={`Hapus set ${s.setNumber}`} onClick={() => onRemove(s.id)}>✕</button>
    </div>
  )
})

function intZone(pct: number): string {
  if (pct < 60) return 'recovery'
  if (pct < 75) return 'hypert'
  if (pct < 90) return 'strength'
  return 'peak'
}

function paceStr(minutes: number, km: number): string {
  const p = minutes / km
  const m = Math.floor(p)
  const s = Math.round((p - m) * 60)
  return m + ':' + (s < 10 ? '0' + s : s)
}