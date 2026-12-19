import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth, useUid } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import { DAY_NAMES, type WorkoutPlan, type PlanItem } from '../types'
import { todayKey, addDays, dayOfWeek, MONTHS } from '../lib/date'
import { buildSession, createSession, deleteSession, createExercise, updateSession, makeSetId } from '../lib/gymstore'
import { shortLabelFor, isRestLoose, presetByKey, presetByName, presetByLooseName, stripSticker, dotColorFor, PLAN_PRESETS, baseCategoryForPresetKey, typeForPresetExercise, type PlanPreset } from '../lib/templates'
import { exerciseIsDuration } from '../lib/helpers'
import {
  rotationOf,
  suggestKey,
  planForKey,
  daysSinceLast,
  lastFinishedSession,
} from '../lib/rotation'
import { shiftForDate, SHIFT_LABELS, SHIFT_COLORS } from '../lib/shift'
import { computePosition, getFullLabel, getScheme, getPrescribedWeights, getSbdLiftForSession, suggestKey531, get531Sequence, computeExcludedTypes, dynamicCycleLength } from '../lib/progression'
import { rehabPosition, rehabKeyAt, rehabFullLabel, rehabWaveAt, rehabRound, rehabCellStatus, REHAB_WAVES } from '../lib/rehab'
import { AUTO_INTENSITIES, autoIntensityOf } from '../lib/autoreg'
import type { AutoIntensity, Session, SessionSet } from '../types'
import { buildTemplateSets, cleanEmptySets, lastSameTypeSession, stuckSessions } from '../lib/quickStart'
import StuckSessionBanner from '../components/StuckSessionBanner'
import { FREE_WEEK_KEYS, weekProgressFreeOrder, freeNextKey } from '../lib/rotation'
import Modal from '../components/Modal'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: string }>
}

// Grid 16 kotak program rehab sebulan (4 baris W1-W4). — Opsi A balik
// Gelap = sudah dilakukan, garis ungu = sesi saat ini, terang = jadwal ke depan.
function RehabProgramGrid({ totalCompleted }: { totalCompleted: number }) {
  const round = rehabRound(totalCompleted)
  const base = (round - 1) * 16
  return (
    <div className="card">
      <div className="card-title">
        <span>Program Rehab 1 Bulan</span>
        <span className="badge accent">R{round}</span>
      </div>
      {[0, 1, 2, 3].map((w) => {
        const wave = REHAB_WAVES[w]
        return (
          <div key={wave.label} style={{ marginTop: 8 }}>
            <div className="small muted" style={{ fontWeight: 800, letterSpacing: 1, marginBottom: 4 }}>
              {wave.label} {wave.name}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
              {[0, 1, 2, 3].map((i) => {
                const rel = w * 4 + i
                const idx = base + rel
                const key = rehabKeyAt(idx)
                const st = rehabCellStatus(totalCompleted, idx)
                const preset = presetByKey(key)
                const tag = key === 'leg-iso' ? `${wave.isoHoldSec}d` : wave.label
                return (
                  <div
                    key={idx}
                    className={'shift-week-cell' + (st === 'current' ? ' today' : '')}
                    style={
                      st === 'current'
                        ? { borderColor: 'var(--accent)', background: 'rgba(99,102,241,0.1)' }
                        : st === 'done'
                          ? { opacity: 0.4 }
                          : undefined
                    }
                  >
                    <div className="sw-dow" style={{ fontSize: 10 }}>
                      S{rel + 1}
                    </div>
                    <div className="sw-dnum" style={{ fontSize: 11 }}>
                      {preset?.shortLabel ?? key.toUpperCase()}
                    </div>
                    <span
                      className="sw-shift"
                      style={{
                        background: dotColorFor(preset?.name ?? '') ?? 'var(--muted)',
                        fontSize: 10,
                        padding: '1px 4px',
                      }}
                    >
                      {tag}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
      <div className="small muted" style={{ marginTop: 8 }}>
        Gelap = sudah dilakukan · garis ungu = sesi saat ini
      </div>
    </div>
  )
}

export default function Today() {
  const { user } = useAuth()
  const uid = useUid()
  const navigate = useNavigate()
  const { plans, exercises, sessions, settings, ready, showToast, saveSettings } = useData()
  const [installEvt, setInstallEvt] = useState<BeforeInstallPromptEvent | null>(null)
  const [showInstallGuide, setShowInstallGuide] = useState(false)
  const [showPick, setShowPick] = useState(false)
  // Guard double-tap: satu sesi per tekan Mulai (Firestore await bisa >1 detik)
  const [creating, setCreating] = useState(false)

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstallEvt(e as BeforeInstallPromptEvent)
    }
    const onInstalled = () => setInstallEvt(null)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  async function installApp() {
    if (installEvt) {
      await installEvt.prompt()
      setInstallEvt(null)
    } else if (isIos) {
      setShowInstallGuide(true)
    }
  }

  const base = todayKey()

  // ===== Rotasi (satu-satunya mode jadwal — mode Mingguan dihapus) =====
  const rot = rotationOf(settings)
  const last = lastFinishedSession(sessions)
  const lastKey = last ? (presetByLooseName(last.planName) ?? presetByName(last.planName))?.key : undefined
  const todayShift = shiftForDate(base, settings)
  const sug = suggestKey(settings, sessions, todayShift)
  const dsl = daysSinceLast(sessions, base)

  // ===== 5/3/1 =====
  const excludedTypes = computeExcludedTypes(settings)
  const cycleLen = dynamicCycleLength(excludedTypes)
  const cyclePos = computePosition(sessions, excludedTypes, settings.skippedSessions ?? 0)
  const cycleScheme = getScheme(cyclePos.sessionIndex, excludedTypes)
  const cycleLabel = getFullLabel(cyclePos.cycle, cyclePos.sessionIndex, excludedTypes)
  const cycleTM = settings.trainingMax
  const tmForLift = getSbdLiftForSession(cyclePos.sessionIndex, excludedTypes)
  const prescribed = cycleScheme && tmForLift && cycleTM ?
    getPrescribedWeights(cycleScheme, cycleTM[tmForLift] ?? 0) : []
  const prescribedSummary = prescribed.length > 0
    ? prescribed.map((p) => `${p.weight}kg×${p.reps}`).join(' · ') : ''

  // Mode Rehab: 5/3/1 & TM dimatikan — saran ikut siklus rehab 8 sesi
  const rehabMode = settings.rehabMode === true
  const rehabPos = rehabPosition(sessions, exercises)
  const rehabKey = rehabKeyAt(rehabPos.sessionIndex)
  const rehabLbl = rehabFullLabel(rehabPos.sessionIndex, presetByKey(rehabKey)?.name ?? rehabKey)
  const rehabWave = rehabWaveAt(rehabPos.sessionIndex)
  const rehabRx = rehabKey === 'leg-iso'
    ? `iso ${rehabWave.isoSets}×${rehabWave.isoHoldSec} dtk`
    : rehabKey === 'leg-light'
      ? `${rehabWave.lightSets} set ringan`
      : rehabKey === 'upper-r'
        ? 'ringan bebas'
        : 'santai'
  // Mode Autoregulasi: 5/3/1 & TM dimatikan — saran ikut rotasi, tiap sesi
  // pilih intensitas sesuai kondisi fisik (lib/autoreg.ts).
  const autoReg = settings.autoRegMode === true
  const [intensity, setIntensity] = useState<AutoIntensity>('medium')
  // 5/3/1 aktif jika TM sudah diset (minimal satu lift > 0) dan bukan rehab/autoreg
  const is531Active = !rehabMode && !autoReg && !!(cycleTM && (cycleTM.squat > 0 || cycleTM.bench > 0 || cycleTM.deadlift > 0))
  const freeOrder = settings.freeOrder === true
  const freeProg = freeOrder ? weekProgressFreeOrder(sessions, excludedTypes, settings.skippedSessions ?? 0, settings) : null
  // Week fresh (0/3, termasuk awal program) = bebas urut tanpa default — saran '—' sampai user pilih via grid
  const freeNext = freeOrder && freeProg && freeProg.doneKeys.size > 0 ? freeNextKey(freeProg.doneKeys) : null
  const effectiveKey = rehabMode ? rehabKey : freeNext ? freeNext : is531Active ? suggestKey531(cyclePos.sessionIndex, excludedTypes) : sug.key
  const effectivePreset = presetByKey(effectiveKey)
  const effectivePlan = planForKey(plans, effectiveKey)

  const todaySessions = sessions.filter((s) => s.date === base)
  // Istirahat hari ini = ada sesi Rest Day tersimpan (bukan state lokal) —
  // sehingga muncul juga di kalender Riwayat & bertahan setelah reload.
  const restToday = todaySessions.some((s) => isRestLoose(s.planName))
  const todayDone = todaySessions.some((s) => s.endedAt !== null && !isRestLoose(s.planName))
  const activeSession = sessions.find((s) => s.date === base && s.endedAt === null && !isRestLoose(s.planName))

  // Semua preset — supaya Lower/Upper/Arm & Shoulder/Full Body/Cardio
  // selalu bisa dipilih langsung. Rest Day dikecualikan (ada tombol
  // "Istirahat hari ini").
  // Filter ikut mode: rehab OFF = leg/push/pull/cardio (+easy bila tidak di-exclude),
  // rehab ON = leg-iso/leg-light/upper-r/cardio — item rehab tidak muncul di mode normal.
  // Sesi mulai kosong — gerakan ditambah manual di halaman sesi.
  // (templatePlan hanya dipakai mode rehab, yang gerakannya terprogram.)
  const REHAB_PICK_KEYS = ['leg-iso', 'leg-light', 'upper-r', 'cardio']
  const NORMAL_PICK_KEYS = ['leg', 'push', 'pull', 'easy', 'cardio']
  const pickOptions = PLAN_PRESETS
    .filter((p) => p.key !== 'rest' && !(settings.excludeEasyDay && p.key === 'easy'))
    .filter((p) => (rehabMode ? REHAB_PICK_KEYS : NORMAL_PICK_KEYS).includes(p.key))
    .map((p) => ({
      key: p.key,
      name: p.name,
      suggested: p.key === effectiveKey,
      sub: '',
    }))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested))

  const showStart = !restToday && !todayDone
  // CTA bawah hanya tampil saat kartu Saran (dengan tombol Mulai inline) tidak tampak —
  // hindari dua tombol Mulai serentak di satu layar.
  const showBottomStart = showStart && restToday

  const startLabel = activeSession
    ? 'Lanjutkan sesi hari ini'
    : autoReg
      ? `Mulai ${effectivePreset?.name ?? effectiveKey} · ${autoIntensityOf(intensity).label}`
      : `Mulai ${rehabMode ? rehabLbl : cycleLabel}`

  // Plan virtual dari preset — dipakai saat belum ada plan tersimpan.
  // Gerakan preset dicocokkan dengan library; yang belum ada otomatis dibuat ke
  // library (supaya nama gerakan selalu bisa di-resolve untuk volume otot & riwayat).
  async function templatePlan(preset: PlanPreset): Promise<WorkoutPlan> {
    const items: PlanItem[] = []
    for (let i = 0; i < preset.exercises.length; i++) {
      const pe = preset.exercises[i]
      let ex = exercises.find((e) => e.name.trim().toLowerCase() === pe.name.trim().toLowerCase())
      if (!ex) {
        try {
          // Kategori dipetakan ke tab library (key rehab bukan kategori valid),
          // tipe iso/cardio = durasi agar input detik + rekap benar.
          const category = baseCategoryForPresetKey(preset.key, pe.muscleGroup)
          const type = typeForPresetExercise(pe.name, pe.muscleGroup)
          const ref = await createExercise(uid, {
            name: pe.name,
            muscleGroup: pe.muscleGroup,
            equipment: pe.equipment,
            category,
            ...(type === 'duration' ? { type } : {}),
          })
          ex = { id: ref.id, name: pe.name, muscleGroup: pe.muscleGroup, equipment: pe.equipment, category }
        } catch {
          continue // gagal offline — lewati gerakan ini (best-effort)
        }
      }
      items.push({ exerciseId: ex.id, order: i, targetSets: 3, reps: 10, restSec: 60 })
    }
    return { id: '', name: preset.name, dayOfWeek: -1, items }
  }

  async function createAndOpen(plan: WorkoutPlan | undefined | null, name?: string, isExtra?: boolean, autoIntensity?: AutoIntensity, templateSets?: SessionSet[]) {
    if (creating) return
    setCreating(true)
    // Rest Day bukan workout: paksa payload kanonis (langsung selesai, tanpa
    // stiker/extra/set) — tidak ada lagi Rest "Berlangsung" + editor gerakan.
    if (isRestLoose(name ?? plan?.name ?? '')) {
      try {
        const payload = buildSession(null, base, () => 'reps', Date.now(), undefined, false)
        payload.planName = 'Rest'
        payload.endedAt = payload.startedAt
        payload.sets = []
        const ref = await createSession(uid, payload)
        navigate(`/session/${ref.id}`)
      } catch {
        showToast('Gagal menyimpan istirahat — cek koneksi internet', 'error')
      } finally {
        setCreating(false)
      }
      return
    }
    let payload: ReturnType<typeof buildSession>
    if (isExtra) {
      payload = buildSession(plan, base, (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'), Date.now(), undefined, true)
      if (name) payload.planName = name
    } else if (rehabMode) {
      // Rehab: stiker [R..-S..] tanpa wave/scheme TM
      const rawName = name ?? plan?.name ?? presetByKey(rehabKey)?.name ?? rehabKey
      const chosenName = stripSticker(rawName)
      const snapLabel = rehabFullLabel(rehabPos.sessionIndex, chosenName)
      payload = buildSession(
        plan,
        base,
        (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
        Date.now(),
        { cycle: 0, sessionIndex: rehabPos.sessionIndex, cycleLabel: snapLabel },
        false,
      )
      if (chosenName) payload.planName = chosenName
    } else {
      // planName harus nama plan POLOS ("Leg Day"), bukan cycleLabel
      // ("[C1-S01] Leg Day — 3×5"). Kalau name yang dioper ternyata label
      // siklus, kupas stikernya dan pakai nama plan — "Push" dari label
      // bukan nama preset, jadi fallback ke plan?.name ("Push Day").
      const bareName = name ? stripSticker(name) : plan?.name ?? null
      const preset = bareName ? (presetByLooseName(bareName) ?? presetByName(bareName)) : undefined
      const chosenName = plan?.name ?? preset?.name ?? bareName
      // Autoregulasi: tanpa snapshot siklus 5/3/1 (tanpa cycleLabel/scheme),
      // intensitas yang dipilih tersimpan di sesi.
      if (autoReg) {
        payload = buildSession(
          plan,
          base,
          (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
          Date.now(),
          undefined,
          false,
        )
        payload.intensity = autoIntensity ?? 'medium'
        if (chosenName) payload.planName = chosenName
        // lanjut ke createSession di bawah
      } else {
        const wave = getScheme(cyclePos.sessionIndex, excludedTypes)?.label ?? null
        const stikerName = chosenName ?? stripSticker(getFullLabel(cyclePos.cycle, cyclePos.sessionIndex, excludedTypes))
        const snapLabel = `[C${cyclePos.cycle}-S${String(cyclePos.sessionIndex + 1).padStart(2, '0')}] ${stikerName}${wave ? ` — ${wave}` : ''}`
        payload = buildSession(
          plan,
          base,
          (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
          Date.now(),
          wave
            ? { cycle: cyclePos.cycle, sessionIndex: cyclePos.sessionIndex, cycleLabel: snapLabel, scheme: wave }
            : { cycle: cyclePos.cycle, sessionIndex: cyclePos.sessionIndex, cycleLabel: snapLabel },
          false,
        )
        if (chosenName) payload.planName = chosenName
      }
    }
    // "Seperti terakhir": gerakan + set dari sesi lalu, rep kosong (quickStart.ts)
    if (templateSets) payload.sets = templateSets
    try {
      const ref = await createSession(uid, payload)
      navigate(`/session/${ref.id}`)
    } catch {
      showToast('Gagal membuat sesi — cek koneksi internet', 'error')
    } finally {
      setCreating(false)
    }
  }

  async function handleStart() {
    if (creating) return
    if (activeSession) {
      navigate(`/session/${activeSession.id}`)
      return
    }
    // Sesi mulai kosong — gerakan ditambah manual di halaman sesi.
    // Mode rehab tetap pakai plan/template (gerakan iso-nya terprogram).
    const plan = rehabMode ? effectivePlan ?? (effectivePreset ? await templatePlan(effectivePreset) : undefined) : null
    // Nama ikut plan polos ("Lower") — JANGAN oper cycleLabel 5/3/1
    // ("[C1-S01] Lower — 3×5"), itu yang bikin planName berstiker dan
    // cycleLabel ganda. Stiker siklus dihitung di createAndOpen.
    void createAndOpen(plan, rehabMode ? undefined : (effectivePreset?.name ?? effectiveKey), false, autoReg ? intensity : undefined)
  }

  async function handleSkip() {
    try {
      await saveSettings({ skippedSessions: (settings.skippedSessions ?? 0) + 1 })
      showToast(`${effectivePreset?.shortLabel ?? effectiveKey} dilewati → lanjut ke sesi berikutnya`)
    } catch {
      showToast('Gagal skip — cek koneksi internet', 'error')
    }
  }

  async function handleUndoSkip() {
    const n = settings.skippedSessions ?? 0
    if (n <= 0) return
    try {
      await saveSettings({ skippedSessions: n - 1 })
      showToast('Skip dikembalikan — posisi mundur 1')
    } catch {
      showToast('Gagal mengembalikan skip', 'error')
    }
  }

  // Simpan sesi Rest Day — tersimpan di Firestore, muncul di kalender Riwayat
  async function markRestToday() {
    try {
      await createSession(uid, {
        date: base,
        planId: null,
        planName: 'Rest',
        note: '',
        startedAt: Date.now(),
        endedAt: Date.now(),
        sets: [],
      })
    } catch {
      showToast('Gagal menyimpan istirahat — cek koneksi internet', 'error')
    }
  }

  // Batalkan istirahat — hapus sesi Rest Day hari ini
  async function cancelRestToday() {
    const rest = todaySessions.find((s) => isRestLoose(s.planName))
    if (!rest) return
    try {
      await deleteSession(uid, rest.id)
    } catch {
      showToast('Gagal membatalkan istirahat — cek koneksi internet', 'error')
    }
  }

  // ===== Input cepat: seperti sesi terakhir + sesi nyangkut (quickStart.ts) =====
  const shortDate = (key: string) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`
  const likeLastLabel = (name: string, src: Session) =>
    `Seperti ${name} terakhir (${shortDate(src.date)})${autoReg ? ` · ${autoIntensityOf(intensity).label}` : ''}`
  function startLikeLast(key: string, name: string) {
    const src = lastSameTypeSession(sessions, exercises, key)
    if (!src || creating) return
    const sets = buildTemplateSets(src, sessions, exercises, autoReg ? intensity : undefined, makeSetId)
    void createAndOpen(null, name, false, autoReg ? intensity : undefined, sets)
  }
  const effectiveLast = !activeSession && !rehabMode
    ? lastSameTypeSession(sessions, exercises, effectiveKey)
    : undefined
  async function closeStuck(s: Session) {
    try {
      await updateSession(uid, s.id, { endedAt: Date.now(), sets: cleanEmptySets(s.sets) } as never)
      showToast(`${s.planName} ditutup — set kosong dibuang`)
    } catch {
      showToast('Gagal menutup sesi — cek koneksi internet', 'error')
    }
  }

  return (
    <div className="page">
      <div className="row spread">
        <div>
          <div className="page-title">Gym Tracker</div>
          <div className="subtitle">Hari ini · {user?.email?.split('@')[0]}</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {!isStandalone && (installEvt || isIos) && (
            <button className="btn sm primary" onClick={() => void installApp()}>Pasang</button>
          )}
        </div>
      </div>

      <StuckSessionBanner
        sessions={stuckSessions(sessions, Date.now())}
        onClose={closeStuck}
        onOpen={(s) => navigate(`/session/${s.id}`)}
      />

      <>
        <div className="card shift-card">
            <div className="card-title">
              <span className="row" style={{ gap: 8 }}>
                <span className="shift-dot" style={{ background: SHIFT_COLORS[todayShift] }} />
                <span>Shift minggu ini</span>
              </span>
              <span className="row" style={{ gap: 6 }}>
                <span className="badge" style={{ color: SHIFT_COLORS[todayShift], background: 'rgba(255,255,255,.07)' }}>
                  {SHIFT_LABELS[todayShift]}
                </span>
                <span className={'badge ' + (settings.shiftOverride?.[base] ? 'warn' : 'ok')}>
                  {settings.shiftOverride?.[base] ? 'ditimpa' : 'otomatis'}
                </span>
              </span>
            </div>
            <div className="shift-week">
              {Array.from({ length: 7 }, (_, i) => {
                const k = addDays(base, i)
                const sh = shiftForDate(k, settings)
                const isToday = k === base
                return (
                  <div
                    key={k}
                    className={'shift-week-cell' + (isToday ? ' today' : '')}
                    style={isToday ? { borderColor: SHIFT_COLORS[sh] } : undefined}
                  >
                    <div className="sw-dow">{i === 0 ? 'Hari ini' : DAY_NAMES[dayOfWeek(k)].slice(0, 3)}</div>
                    <div className="sw-dnum">{k.slice(8, 10)}</div>
                    <span className="sw-shift" style={{ background: SHIFT_COLORS[sh] }}>{SHIFT_LABELS[sh][0]}</span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="card suggest">
            <div className="card-title">
              <span>Saran Hari Ini</span>
              {todayDone ? (
                <span className="badge" style={{ background: 'rgba(74,222,128,0.15)', color: '#4ade80' }}>SELESAI ✓</span>
              ) : (
                <span className="badge warn">shift: {SHIFT_LABELS[todayShift]}</span>
              )}
            </div>
            {todayDone ? (
              <>
                <div className="suggest-big">
                  <span className="dot" style={{ background: last ? dotColorFor(last.planName) : 'var(--accent)' }} />
                  <span className="name">{last ? shortLabelFor(last.planName) || last.planName : 'Latihan'}</span>
                </div>
                <div className="suggest-meta">Sudah selesai hari ini — tidak ada saran tambahan.</div>
                <div className="small muted" style={{ marginTop: 4 }}>
                  {freeOrder && freeProg ? (
                    freeProg.isWeekComplete ? `Week-${freeProg.cycle} 3/3 ✓ — next sesi otomatis Week-${freeProg.cycle + 1}` : `Sesi berikutnya (bebas): ${freeNext ? presetByKey(freeNext)?.shortLabel : '—'}`
                  ) : autoReg ? (
                    <>Sesi berikutnya: {presetByKey(sug.key)?.name ?? sug.key} — autoregulasi, intensitas ikut kondisi</>
                  ) : (
                    <>Sesi berikutnya: {getFullLabel(cyclePos.cycle, cyclePos.sessionIndex, excludedTypes)} — {presetByKey(suggestKey531(cyclePos.sessionIndex, excludedTypes))?.shortLabel ?? ''}</>
                  )}
                </div>
                <div style={{ height: 10 }} />
                <button className="btn sm ghost wide" onClick={() => setShowPick(true)}>Tambah sesi lagi</button>
              </>
            ) : (
              <>
                <div className="suggest-big">
                  <span className="dot" style={{ background: dotColorFor(effectivePreset?.name ?? '') ?? 'var(--accent)' }} />
                  <span className="name">{effectivePreset?.shortLabel ?? effectiveKey.toUpperCase()}</span>
                </div>
                <div className="small" style={{ fontWeight: 800, marginBottom: 2 }}>
                  {rehabMode ? rehabLbl : autoReg ? `${effectivePreset?.name ?? effectiveKey} — autoregulasi` : freeNext ? `${presetByKey(freeNext)?.name ?? freeNext} — bebas ${freeProg?.progress ?? ''}` : cycleLabel}
                </div>
                {rehabMode && (
                  <div className="small muted" style={{ marginBottom: 4 }}>
                    {rehabWave.label} {rehabWave.name} · {rehabRx} · {rehabWave.note} · stop bila nyeri/panas &gt;5/10
                  </div>
                )}
                {autoReg && (
                  <div className="small muted" style={{ marginBottom: 4 }}>
                    Intensitas ikut kondisi hari ini — beban awal dari set terbaikmu, bukan dari TM.
                  </div>
                )}
                {prescribedSummary && !autoReg && (
                  <div className="small muted" style={{ marginBottom: 4 }}>
                    {cycleScheme?.label} · {tmForLift && cycleTM ? `${tmForLift.charAt(0).toUpperCase() + tmForLift.slice(1)} TM ${cycleTM[tmForLift]}kg` : ''} · {prescribedSummary}
                  </div>
                )}
                <div className="suggest-meta">
                  {last
                    ? `Latihan terakhir: ${shortLabelFor(last.planName) || last.planName} · ${dsl === 0 ? 'hari ini' : dsl === 1 ? 'kemarin' : dsl + ' hari lalu'}`
                    : 'Belum ada sesi — rotasi mulai dari Leg'}
                  {sug.isNightLight && ' · disarankan ringan (shift malam)'}
                </div>
                <div style={{ height: 10 }} />
                {autoReg && !restToday && (
                  <>
                    <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>Intensitas hari ini — ikut kondisi badan:</div>
                    <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
                      {AUTO_INTENSITIES.map((o) => (
                        <button
                          key={o.key}
                          className={'chipb' + (intensity === o.key ? ' on' : '')}
                          style={intensity === o.key ? { background: 'var(--accent)', borderColor: 'var(--accent)', color: '#fff' } : undefined}
                          onClick={() => setIntensity(o.key)}
                          title={o.desc}
                        >
                          {o.label} · {o.rpe}
                        </button>
                      ))}
                    </div>
                    <div className="small muted" style={{ marginBottom: 10 }}>{autoIntensityOf(intensity).desc}</div>
                  </>
                )}
                {restToday ? (
                  <button className="btn sm ghost wide" onClick={() => void cancelRestToday()}>Batalkan istirahat</button>
                ) : (
                  <>
                    <div className="action-row">
                      <button className="btn primary" disabled={creating} onClick={handleStart}>
                        {startLabel}
                      </button>
                      <button className="btn ghost" onClick={() => setShowPick(true)}>Pilih plan lain</button>
                      <button className="btn ghost" onClick={() => void markRestToday()}>Istirahat</button>
                      <button className="btn ghost" onClick={() => void handleSkip()}>Skip</button>
                    </div>
                    {effectiveLast && (
                      <button
                        className="btn ghost wide"
                        style={{ marginTop: 6 }}
                        disabled={creating}
                        onClick={() => startLikeLast(effectiveKey, effectivePreset?.name ?? effectiveKey)}
                      >
                        {likeLastLabel(effectivePreset?.name ?? effectiveKey, effectiveLast)} — gerakan keisi, rep kosong
                      </button>
                    )}
                    {(settings.skippedSessions ?? 0) > 0 && (
                      <button className="btn sm ghost wide" onClick={() => void handleUndoSkip()} style={{ marginTop: 6 }}>
                        ↩ Kembalikan skip terakhir ({settings.skippedSessions} di-skip)
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Quick-log "Catat jalan" dihapus (24 Okt 2026): user pakai Huawei band
              yang mendeteksi jalan otomatis. Komponen & helper tetap ada
              (src/components/QuickWalkCard.tsx) bila mau dipasang lagi;
              mileage mingguan di Progress tetap jalan dari sesi Cardio Day. */}

          {freeOrder && !rehabMode ? (
            <div className="card">
              <div className="card-title">
                Week-{freeProg!.cycle} <span className="badge accent">{freeProg!.progress}</span>
              </div>
              <div className="small muted" style={{ marginBottom: 8 }}>Bebas urut · 3 hari dalam seminggu</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                {FREE_WEEK_KEYS.map((k) => {
                  const preset = presetByKey(k)!
                  const done = freeProg!.doneKeys.has(k)
                  return (
                    <button
                      key={k}
                      className={'shift-week-cell' + (done ? '' : '')}
                      style={done ? { background: 'rgba(52,211,153,.14)', borderColor: 'var(--ok)' } : undefined}
                      disabled={creating || !!activeSession}
                      onClick={async () => {
                        if (activeSession) { navigate(`/session/${activeSession.id}`); return }
                        const already = done
                        void createAndOpen(null, preset.name, false).then(() => {
                          if (already) showToast(`${preset.shortLabel} sudah di week ini — tetap 1`)
                        })
                      }}
                    >
                      <div className="sw-dow" style={{ fontSize: 11 }}>{preset.shortLabel}</div>
                      <div className="sw-dnum" style={{ fontSize: 14 }}>{done ? '✓' : '○'}</div>
                      <span className="sw-shift" style={{ background: done ? 'var(--ok)' : dotColorFor(preset.name) ?? 'var(--muted)' }}>{preset.shortLabel[0]}</span>
                    </button>
                  )
                })}
              </div>
              <div className="small muted" style={{ marginTop: 8 }}>{freeProg!.doneKeys.size}/3{freeProg!.doneKeys.size>0 && ` · ${Array.from(freeProg!.doneKeys).map((k)=>presetByKey(k)?.shortLabel).join(' ✓ ')} ✓`}</div>
              {freeProg!.isWeekComplete && (
                <div className="small" style={{ marginTop: 8, color: 'var(--ok)', fontWeight: 800 }}>✓ Siap lanjut — next sesi otomatis Week-{freeProg!.cycle + 1}</div>
              )}
            </div>
          ) : rehabMode ? (
            <RehabProgramGrid totalCompleted={rehabPos.totalCompleted} />
          ) : (
          <div className="card">
            <div className="card-title">
              {is531Active ? (
                <>Urutan 5/3/1 <span className="badge accent">C{cyclePos.cycle}</span> <span className="badge">{cycleLen} sesi</span></>
              ) : (
                <>Rotasi <span className="badge accent">auto</span></>
              )}
            </div>
            {is531Active ? (
              <>
                {(() => {
                  const seq = get531Sequence(excludedTypes)
                  const cols = cycleLen / 4 // 3 saat 12, 4 saat 16
                  const waves = [
                    { label: 'W1 3×5', key: 'W1' },
                    { label: 'W2 3×3', key: 'W2' },
                    { label: 'W3 5/3/1', key: 'W3' },
                    { label: 'W4 Deload', key: 'W4' },
                  ]
                  return (
                    <>
                      {waves.map((wave, wIdx) => (
                        <div key={wave.key} style={{ marginTop: wIdx === 0 ? 0 : 8 }}>
                          <div className="small muted" style={{ fontWeight: 800, letterSpacing: 0.5, marginBottom: 4 }}>
                            {wave.label}
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 4 }}>
                            {Array.from({ length: cols }, (_, c) => {
                              const i = wIdx * cols + c
                              const s = seq[i]
                              if (!s) return null
                              const isCurrent = i === cyclePos.sessionIndex
                              const isDone = i < cyclePos.sessionIndex
                              return (
                                <div
                                  key={i}
                                  className={'shift-week-cell' + (isCurrent ? ' today' : '')}
                                  style={
                                    isCurrent
                                      ? { borderColor: 'var(--accent)', background: 'rgba(99,102,241,0.1)' }
                                      : isDone
                                        ? { opacity: 0.4 }
                                        : undefined
                                  }
                                >
                                  <div className="sw-dow" style={{ fontSize: 10 }}>
                                    {wave.label.split(' ')[1]}
                                  </div>
                                  <div className="sw-dnum" style={{ fontSize: 11 }}>
                                    S{i + 1}
                                  </div>
                                  <span
                                    className="sw-shift"
                                    style={{
                                      background:
                                        s.key === 'leg'
                                          ? '#6366f1'
                                          : s.key === 'push'
                                            ? '#f59e0b'
                                            : s.key === 'pull'
                                              ? '#10b981'
                                              : '#6b7280',
                                      fontSize: 10,
                                      padding: '1px 4px',
                                    }}
                                  >
                                    {s.key === 'leg' ? 'L' : s.key === 'push' ? 'P' : s.key === 'pull' ? 'Pl' : 'E'}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                      <div className="small muted" style={{ marginTop: 8 }}>
                        1 cycle = {cycleLen} sesi · 4 tingkat (W1-W4) × {cols} sesi/minggu · S{cyclePos.sessionIndex + 1} = sesi saat ini
                      </div>
                    </>
                  )
                })()}
              </>
            ) : (
              <>
                <div className="flow">
                  {rot.rotation.map((k, i) => (
                    <Fragment key={k}>
                      {i > 0 && <span className="arr">→</span>}
                      <span className={'chip' + (k === effectiveKey ? ' next' : '') + (lastKey === k ? ' done' : '')}>
                        {presetByKey(k)?.shortLabel ?? k.toUpperCase()}
                      </span>
                    </Fragment>
                  ))}
                </div>
                <div className="small muted" style={{ marginTop: 8 }}>
                  Urutan rotasi diatur di Pengaturan.
                </div>
              </>
            )}
          </div>
          )}

          {restToday && (
            <div className="card">
              <div className="card-title">
                <span>Hari ini istirahat</span>
                <span className="badge" style={{ background: 'rgba(248,113,113,0.15)', color: 'var(--danger)' }}>REST</span>
              </div>
              <div className="small muted">
                Pulihkan otot, tidur cukup. Saran berikutnya tetap dihitung otomatis.
              </div>
            </div>
          )}
      </>

      {!ready ? (
        <div className="empty">Memuat…</div>
      ) : (
        <>
          {showBottomStart && (
            <button className="btn primary wide" disabled={creating} onClick={handleStart}>
              {startLabel}
            </button>
          )}
        </>
      )}

      {showPick && (
        <Modal onClose={() => setShowPick(false)} label="Pilih plan">
          <h3>Pilih plan untuk hari ini</h3>
          <div className="small muted" style={{ marginBottom: 10 }}>
            Butuh sesi tambahan? Buat seperti biasa — centang Extra di dalam halaman sesi (bisa juga setelah selesai).
          </div>
          {pickOptions.length === 0 ? (
            <div className="small muted">Tidak ada plan yang bisa dipilih.</div>
          ) : (
            pickOptions.map((o) => {
              const src = rehabMode ? undefined : lastSameTypeSession(sessions, exercises, o.key)
              return (
                <div key={o.key}>
                  <button
                    className={'opt' + (o.suggested ? ' suggested' : '')}
                    onClick={async () => {
                      setShowPick(false)
                      void createAndOpen(null, o.name, false, autoReg ? intensity : undefined)
                    }}
                  >
                    {o.name}{o.suggested && <span className="tag" style={{ marginLeft: 6 }}>saran</span>}
                    <span className="sub">{o.sub}</span>
                  </button>
                  {src && (
                    <button
                      className="btn sm ghost wide"
                      style={{ margin: '-2px 0 8px' }}
                      disabled={creating}
                      onClick={() => { setShowPick(false); startLikeLast(o.key, o.name) }}
                    >
                      {likeLastLabel(o.name, src)} — gerakan keisi, rep kosong
                    </button>
                  )}
                </div>
              )
            })
          )}
        </Modal>
      )}

      {showInstallGuide && (
        <Modal onClose={() => setShowInstallGuide(false)} label="Cara pasang aplikasi di iPhone">
            <h3>Pasang aplikasi di iPhone</h3>
            <div className="small muted" style={{ marginBottom: 10 }}>
              Di iPhone tidak ada tombol instal dari dalam aplikasi. Ikuti 3 langkah ini sekali saja:
            </div>
            {[
              ['Ketuk tombol Share', 'Tombol ⬆️ di bilah bawah Safari (ikon kotak dengan panah ke atas).'],
              ['Pilih "Add to Home Screen"', 'Gulir menu Share lalu ketuk "Add to Home Screen" (Tambah ke Layar Utama).'],
              ['Ketuk "Add"', 'Konfirmasi di kanan atas. Ikon Gym Tracker akan muncul di layar utama.'],
            ].map(([title, desc], i) => (
              <div className="row" key={i} style={{ padding: '6px 0', gap: 10 }}>
                <span className="badge accent" style={{ flex: 'none', minWidth: 26, textAlign: 'center' }}>{i + 1}</span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
                  <div className="small muted">{desc}</div>
                </div>
              </div>
            ))}
            <div className="form-actions">
              <button className="btn primary" onClick={() => setShowInstallGuide(false)}>Mengerti</button>
            </div>
        </Modal>
      )}

    </div>
  )
}
