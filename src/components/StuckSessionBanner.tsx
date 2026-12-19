import { useState } from 'react'
import type { Session } from '../types'
import { openDurationLabel } from '../lib/quickStart'

/**
 * Pengingat sesi nyangkut: terbuka lebih dari 3 jam. Cuma mengingatkan —
 * tidak menutup sendiri (auto-close 48 jam tetap urusan DataContext).
 * "Abaikan" hanya menyembunyikan di tampilan ini; buka lagi halamannya,
 * banner kembali selama sesinya masih terbuka.
 * Penutupan diserahkan ke pemanggil: di halaman sesi harus lewat finish()
 * supaya autosave yang sedang terbang tidak menimpa write final (B10).
 */
export default function StuckSessionBanner({
  sessions,
  onClose,
  onOpen,
}: {
  sessions: Session[]
  onClose: (s: Session) => void | Promise<void>
  onOpen?: (s: Session) => void
}) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [closing, setClosing] = useState<string | null>(null)
  const shown = sessions.filter((s) => !dismissed.has(s.id))
  if (shown.length === 0) return null
  const now = Date.now()
  return (
    <>
      {shown.map((s) => (
        <div
          key={s.id}
          role="alert"
          className="card"
          style={{ borderColor: 'var(--warn)', background: 'rgba(251,191,36,0.08)' }}
        >
          <div style={{ fontWeight: 800, marginBottom: 4 }}>
            Masih latihan? Sesi ini sudah kebuka {openDurationLabel(s.startedAt, now)}
          </div>
          <div className="small muted" style={{ marginBottom: 10 }}>
            {s.planName} · {s.date} — belum ditutup, jamnya masih jalan. Tutup sekarang
            membuang set yang kosong; jam selesai tetap bisa diedit di halaman sesi.
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            <button
              className="btn sm primary"
              disabled={closing === s.id}
              onClick={() => { setClosing(s.id); void Promise.resolve(onClose(s)).finally(() => setClosing(null)) }}
            >
              Tutup sekarang
            </button>
            {onOpen && (
              <button className="btn sm ghost" onClick={() => onOpen(s)}>Buka sesi</button>
            )}
            <button
              className="btn sm ghost"
              onClick={() => setDismissed((d) => new Set(d).add(s.id))}
            >
              Abaikan
            </button>
          </div>
        </div>
      ))}
    </>
  )
}
