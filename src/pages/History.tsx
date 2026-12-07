import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useData } from '../context/DataContext'
import { useUid } from '../context/AuthContext'
import { parseKey, todayKey, formatDMYWIB, MONTHS, dayOfWeek } from '../lib/date'
import { buildSession, createSession, removeShiftOverride, removeShiftNote } from '../lib/gymstore'
import { isRestLoose, dotColorFor, shortLabelFor, presetByLooseName, presetByName, stripSticker, PLAN_PRESETS } from '../lib/templates'
import { planForKey } from '../lib/rotation'
import { shiftForDate, SHIFT_LABELS, SHIFT_COLORS, SHIFT_TYPES } from '../lib/shift'
import { computePosition, getScheme, computeExcludedTypes } from '../lib/progression'
import { rehabFullLabel, REHAB_CYCLE_LENGTH, isRehabSession } from '../lib/rehab'
import Modal from '../components/Modal'
import SessionRow from '../components/SessionRow'
import { exerciseIsDuration } from '../lib/helpers'
import type { WorkoutPlan } from '../types'

function monthGrid(year: number, month: number): (string | null)[] {
  const key = year + '-' + String(month + 1).padStart(2, '0') + '-01'
  const startDow = dayOfWeek(key)
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const cells: (string | null)[] = []
  for (let i = 0; i < startDow; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(year + '-' + String(month + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'))
  }
  return cells
}

export default function History() {
  const { sessions, plans, exercises, settings, saveSettings, showToast } = useData()
  const uid = useUid()
  const navigate = useNavigate()

  // Ekstrak langsung dari todayKey() — parseKey() pakai WIB offset jadi getUTC*() salah
  const [todayY, todayM] = todayKey().split('-').map(Number)
  const [viewYear, setViewYear] = useState(todayY)
  const [viewMonth, setViewMonth] = useState(todayM - 1) // 0-indexed
  // Preferensi tampilan kalender — tersimpan di localStorage (gt:calPrefs)
  // Default Off (kosong bersih) — Detail hanya bila user memilih
  const [expanded, setExpanded] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('gt:calPrefs')
      if (raw) {
        const p = JSON.parse(raw) as { expanded?: boolean; showShift?: boolean }
        if (typeof p.expanded === 'boolean') return p.expanded
      }
    } catch {
      /* localStorage tidak tersedia — pakai default */
    }
    return false
  })
  const [showShift, setShowShift] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('gt:calPrefs')
      if (raw) {
        const p = JSON.parse(raw) as { expanded?: boolean; showShift?: boolean }
        if (typeof p.showShift === 'boolean') return p.showShift
      }
    } catch {
      /* localStorage tidak tersedia — pakai default */
    }
    return true
  })

  // Simpan preferensi setiap kali berubah
  useEffect(() => {
    try {
      localStorage.setItem('gt:calPrefs', JSON.stringify({ expanded, showShift }))
    } catch {
      /* mode private / penuh — abaikan */
    }
  }, [expanded, showShift])
  const [selKey, setSelKey] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [visibleCount, setVisibleCount] = useState(30)

  const cells = monthGrid(viewYear, viewMonth)
  const selShift = selKey ? shiftForDate(selKey, settings) : null

  function shift(delta: number) {
    let m = viewMonth + delta
    let y = viewYear
    if (m < 0) { m = 11; y-- }
    if (m > 11) { m = 0; y++ }
    setViewMonth(m)
    setViewYear(y)
    setVisibleCount(30)
  }

    const monthPrefix = viewYear + '-' + String(viewMonth + 1).padStart(2, '0')
  const rehabMode = settings.rehabMode === true
  const list = sessions
    .filter((s) => s.date.startsWith(monthPrefix) && !isRestLoose(s.planName) && (rehabMode || !isRehabSession(s, exercises)))
    .sort((a, b) => (b.date < a.date ? -1 : 1))
  const daySessionsAll2 = selKey ? sessions.filter((s) => s.date === selKey) : []
  const daySessions = rehabMode ? daySessionsAll2 : daySessionsAll2.filter((s) => !isRehabSession(s, exercises))
  // Nama kanonis (polos) — sesi lama berstiker "[C1-S01] Leg Day — 3×5"
  // harus tetap terhitung sudah dipakai, kalau tidak tombol "+ Leg Day"
  // muncul lagi dan sesi duplikat bisa dibuat di tanggal yang sama.
  const usedPlanNames = daySessions.map((s) => presetByLooseName(s.planName)?.name ?? stripSticker(s.planName))
  // Rehab ON: sembunyikan preset bilateral (leg/push/pull/easy) — butuh grip
  // tangan kiri. Tersisa preset rehab + cardio + rest. Custom plans tetap tampil.
  // Rehab OFF (Opsi A): sembunyikan preset rehab dari picker + list
  const REHAB_PRESET_KEYS = ['leg-iso', 'leg-light', 'upper-r', 'cardio', 'rest']
  const addOptions = PLAN_PRESETS
    .filter(({ key }) => rehabMode ? REHAB_PRESET_KEYS.includes(key) : !['leg-iso', 'leg-light', 'upper-r'].includes(key))
    .map((preset) => ({
      preset,
      // planForKey menerima nama lama juga — plan "Leg Day" tetap kepakai untuk Lower.
      plan: planForKey(plans, preset.key),
    }))
    .filter(({ preset }) => !usedPlanNames.includes(preset.name))
  // Jadwal kustom milik user (bukan preset) — juga bisa dipakai untuk sesi manual.
  // presetByName alias-aware: plan "Leg Day" bukan kustom, itu Lower.
  const customPlans = plans.filter((p) => !presetByName(p.name) && !usedPlanNames.includes(p.name))

  async function handleCreate(plan: WorkoutPlan | null | undefined, name: string) {
    if (!selKey) return
    setCreating(true)
    setError('')
    try {
      const startAt = parseKey(selKey).getTime() + 12 * 60 * 60 * 1000
      let payload: ReturnType<typeof buildSession>
      if (isRestLoose(name)) {
        // Rest Day langsung selesai (tanpa stiker/extra) — tidak ada Rest "Berlangsung"
        payload = buildSession(plan, selKey, (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'), startAt, undefined, false)
        payload.planName = 'Rest'
        payload.endedAt = payload.startedAt
        payload.sets = []
      } else if (settings.rehabMode === true) {
        // Rehab: stiker [R..-S..] tanpa wave/scheme TM (hitung sesi rehab saja)
        const before = sessions.filter((x) => isRehabSession(x, exercises) && (x.date < selKey || (x.date === selKey && x.startedAt < startAt)))
        const idx = before.length % REHAB_CYCLE_LENGTH
        const stiker = rehabFullLabel(idx, name)
        payload = buildSession(
          plan,
          selKey,
          (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
          startAt,
          { cycle: 0, sessionIndex: idx, cycleLabel: stiker },
          false,
        )
      } else if (settings.autoRegMode === true) {
        // Autoregulasi: tanpa label siklus 5/3/1.
        payload = buildSession(
          plan,
          selKey,
          (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
          startAt,
          undefined,
          false,
        )
        // Default Sedang — sama seperti Beranda — supaya badge intensitas tampil.
        // Tanpa ini sesi dari Riwayat tidak punya intensity dan badge-nya hilang.
        payload.intensity = 'medium'
      } else {
        const ex = computeExcludedTypes(settings)
        const before = sessions.filter((x) => x.endedAt !== null && !x.isExtra && (x.date < selKey || (x.date === selKey && x.startedAt < startAt)))
        const pos = computePosition(before, ex, settings.skippedSessions ?? 0)
        const wave = getScheme(pos.sessionIndex, ex)?.label ?? null
        const stiker = `[C${pos.cycle}-S${String(pos.sessionIndex + 1).padStart(2, '0')}] ${name}${wave ? ` — ${wave}` : ''}`
        payload = buildSession(
          plan,
          selKey,
          (id) => (exerciseIsDuration(exercises, id) ? 'duration' : 'reps'),
          startAt,
          wave
            ? { cycle: pos.cycle, sessionIndex: pos.sessionIndex, cycleLabel: stiker, scheme: wave }
            : { cycle: pos.cycle, sessionIndex: pos.sessionIndex, cycleLabel: stiker },
          false,
        )
      }
      payload.planName = name
      const ref = await createSession(uid, payload)
      setSelKey(null)
      navigate(`/session/${ref.id}`)
    } catch (e) {
      setError((e as Error).message)
      setCreating(false)
    }
  }

  return (
    <div className="page">
      <div className="page-title">Riwayat</div>
      <div className="subtitle">Kalender latihan — ketuk tanggal untuk buka sesi / tambah data lama</div>

      <div className="card">
        <div className="cal-head">
          <button onClick={() => shift(-1)}>‹</button>
          <b>{MONTHS[viewMonth]} {viewYear}</b>
          <button onClick={() => shift(1)}>›</button>
        </div>
        <div className="cal-tools">
          <button
            className={'cal-shift-toggle' + (showShift ? ' on' : '')}
            onClick={() => setShowShift((v) => !v)}
            aria-pressed={showShift}
          >
            <span className="chip-dot" style={{ background: showShift ? 'var(--accent)' : 'var(--muted)' }} />
            Shift {showShift ? 'On' : 'Off'}
          </button>
          <div className="cal-toggle">
            <button className={!expanded ? 'active' : ''} onClick={() => setExpanded(false)}>Off</button>
            <button className={expanded ? 'active' : ''} onClick={() => setExpanded(true)}>Detail</button>
          </div>
        </div>
        <div className={'cal-grid' + (expanded ? ' detail' : '')}>
          {['M', 'S', 'S', 'R', 'K', 'J', 'S'].map((d, i) => (
            <div className="cal-dow" key={i}>{d}</div>
          ))}
          {cells.map((key, i) => {
            if (!key) return <div className="cal-cell empty" key={i} />
            const daySessionsAll = sessions.filter((s) => s.date === key)
            const daySessions = rehabMode ? daySessionsAll : daySessionsAll.filter((s) => !isRehabSession(s, exercises))
            const has = daySessions.length > 0
            const isToday = key === todayKey()
            const isSelected = key === selKey
            const isRestDay = daySessions.some((s) => isRestLoose(s.planName))
            const labels = Array.from(new Set(daySessions.map((s) => s.planName))).map((name) => ({
              text: shortLabelFor(name) || name.toUpperCase().slice(0, 4),
              color: dotColorFor(name) ?? (isRestLoose(name) ? '#ff5c5c' : 'var(--muted)'),
            }))
            const sh = shiftForDate(key, settings)
            return (
              <div
                key={i}
                role="button"
                tabIndex={0}
                className={'cal-cell' + (has ? ' has-session' : '') + (isToday ? ' today' : '') + (isSelected ? ' selected' : '') + (isRestDay ? ' rest-day' : '')}
                onClick={() => setSelKey(key)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setSelKey(key)
                  }
                }}
              >
                <span className="cal-day">{Number(key.slice(8, 10))}</span>
                {showShift && <span className="cal-shift" style={{ color: SHIFT_COLORS[sh] }}>{SHIFT_LABELS[sh][0]}</span>}
                {expanded && has && (
                  <>
                    {labels.slice(0, 3).map((l, j) => (
                      <span key={j} className="cal-tag" style={{ color: l.color }}>{l.text}</span>
                    ))}
                    {labels.length > 3 && <span className="cal-tag extra">+{labels.length - 3}</span>}
                  </>
                )}
              </div>
            )
          })}
        </div>
        {showShift && (
          <>
            <div className="cal-legend">
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.pagi }} />Pagi</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.sore }} />Sore</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.malam }} />Malam</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.libur }} />Libur</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.cuti }} />Cuti</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.backup }} />Backup Cuti</span>
              <span><span className="legend-dot" style={{ background: SHIFT_COLORS.tukar }} />Tukar Shift</span>
            </div>
            <div className="small muted" style={{ margin: '10px 0 4px' }}>Rekap {MONTHS[viewMonth]} {viewYear}:</div>
            <div className="row wrap" style={{ gap: 6, marginBottom: 4 }}>
              {SHIFT_TYPES.map((sh) => {
                const n = cells.filter((k) => k && shiftForDate(k, settings) === sh).length
                return (
                  <span key={sh} className="badge" style={{ color: SHIFT_COLORS[sh], background: 'rgba(255,255,255,.07)' }}>
                    <span className="chip-dot" style={{ background: SHIFT_COLORS[sh] }} /> {SHIFT_LABELS[sh]} {n}
                  </span>
                )
              })}
            </div>
          </>
        )}
      </div>

      <div className="row spread">
        <div className="card-title">Sesi latihan</div>
        <span className="small muted">{list.length} sesi bulan ini</span>
      </div>

      {list.length === 0 ? (
        <div className="card empty">Tidak ada sesi di bulan ini. Geser ‹ ›, atau ketuk tanggal di kalender.</div>
      ) : (
        <>
          {list.slice(0, visibleCount).map((s) => <SessionRow key={s.id} s={s} onOpen={() => navigate(`/session/${s.id}`)} />)}
          {list.length > visibleCount && (
            <button className="btn ghost wide" style={{ marginTop: 8 }} onClick={() => setVisibleCount((c) => c + 30)}>
              Tampilkan lebih banyak ({list.length - visibleCount} sisanya)
            </button>
          )}
        </>
      )}

      {selKey && (
        <Modal onClose={() => { if (!creating) setSelKey(null) }} label="Sesi">
            <h3>Sesi · {formatDMYWIB(selKey)}</h3>

            {selShift && (
              <div className="small" style={{ marginBottom: 8 }}>
                Shift: <b style={{ color: SHIFT_COLORS[selShift] }}>{SHIFT_LABELS[selShift]}</b>{' '}
                <span className={'badge ' + (settings.shiftOverride?.[selKey] ? 'warn' : 'ok')}>
                  {settings.shiftOverride?.[selKey] ? 'ditimpa' : 'otomatis'}
                </span>
              </div>
            )}
            <div className="small muted" style={{ marginBottom: 6 }}>
              Timpa shift tanggal ini (opsional):
            </div>
            <div className="row wrap" style={{ gap: 6, marginBottom: settings.shiftOverride?.[selKey] ? 8 : 12 }}>
              {SHIFT_TYPES.map((sh) => (
                <button
                  key={sh}
                  className={'chipb' + (selShift === sh ? ' on' : '')}
                  style={selShift === sh ? { background: SHIFT_COLORS[sh], borderColor: SHIFT_COLORS[sh], color: '#1a1230' } : undefined}
                  onClick={() => saveSettings({ shiftOverride: { ...settings.shiftOverride, [selKey]: sh } })}
                >
                  <span className="chip-dot" style={{ background: SHIFT_COLORS[sh] }} />
                  {SHIFT_LABELS[sh]}
                </button>
              ))}
            </div>
            {settings.shiftOverride?.[selKey] && (
              <div className="small muted" style={{ marginBottom: 12 }}>
                Tanggal ini ditimpa manual.{' '}
                <button
                  className="btn sm ghost"
                  style={{ marginLeft: 4 }}
                  onClick={() => {
                    // Jangan hapus key lalu saveSettings: setDoc merge tidak
                    // menghapus key map yang absen — override akan tetap ada.
                    removeShiftOverride(uid, selKey).catch(() =>
                      showToast('Gagal mengembalikan — cek koneksi internet', 'error'),
                    )
                  }}
                >
                  Kembalikan ke siklus otomatis
                </button>
              </div>
            )}
            <div className="small muted" style={{ marginBottom: 6 }}>
              Keterangan shift (opsional):
            </div>
            <input
              key={selKey}
              className="input"
              defaultValue={settings.shiftNote?.[selKey] ?? ''}
              placeholder="mis. Pagi→Sore, libur 20 Nov"
              aria-label="Keterangan shift"
              onBlur={(e) => {
                const t = e.target.value.trim()
                if (t) saveSettings({ shiftNote: { ...settings.shiftNote, [selKey]: t } })
                else if (settings.shiftNote?.[selKey]) {
                  removeShiftNote(uid, selKey).catch(() =>
                    showToast('Gagal menghapus keterangan — cek koneksi internet', 'error'),
                  )
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
              style={{ marginBottom: 12 }}
            />

            {daySessions.length > 0 && (
              <>
                <div className="small muted" style={{ marginBottom: 8 }}>
                  {daySessions.length} sesi di tanggal ini:
                </div>
                {daySessions.map((s) => (
                  <div className="list-item" key={s.id}>
                    <div>
                      <div style={{ fontWeight: 700 }}>{s.planName}</div>
                      <div className="small muted">{s.sets.length} set · {s.endedAt ? 'Selesai' : 'Berjalan'}</div>
                    </div>
                    <button
                      className="btn sm accent"
                      onClick={() => { const id = s.id; setSelKey(null); navigate(`/session/${id}`) }}
                    >
                      Buka
                    </button>
                  </div>
                ))}
              </>
            )}

            <div className="small muted" style={{ margin: daySessions.length ? '12px 0 8px' : '0 0 8px' }}>
              Tambah sesi untuk tanggal ini (butuh extra? centang di dalam halaman sesi):
            </div>

            {addOptions.length === 0 && customPlans.length === 0 ? (
              <div className="small muted">Semua jadwal sudah punya sesi di tanggal ini.</div>
            ) : (
              <>
                {addOptions.map(({ preset, plan }) => (
                  <button
                    key={preset.name}
                    className="btn ghost wide"
                    style={{ justifyContent: 'flex-start', marginBottom: 8 }}
                    disabled={creating}
                    // Sesi mulai kosong — gerakan ditambah manual di halaman
                    // sesi. Mode rehab tetap pakai plan (gerakan terprogram).
                    onClick={() => void handleCreate(settings.rehabMode === true ? plan : null, preset.name)}
                  >
                    + {preset.name}
                  </button>
                ))}
                {customPlans.length > 0 && (
                  <>
                    <div className="small muted" style={{ margin: '8px 0 6px' }}>Jadwal kustom:</div>
                    {customPlans.map((plan) => (
                      <button
                        key={plan.id}
                        className="btn ghost wide"
                        style={{ justifyContent: 'flex-start', marginBottom: 8 }}
                        disabled={creating}
                        onClick={() => void handleCreate(plan, plan.name)}
                      >
                        + {plan.name}
                      </button>
                    ))}
                  </>
                )}
              </>
            )}

            {error && <div className="auth-error" style={{ marginTop: 10 }}>{error}</div>}

            <div className="form-actions">
              <button className="btn ghost" disabled={creating} onClick={() => setSelKey(null)}>Tutup</button>
            </div>
        </Modal>
      )}
    </div>
  )
}


