import { AlertTriangle, Camera, Check, CircleHelp, Crosshair, MessageSquareQuote, PenLine, Scale, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Evidence, Status } from './api'

export const STATUS: Record<Status, { label: string; chip: string; bar: string; icon: ReactNode }> = {
  filled: { label: 'Verified', chip: 'bg-emerald-50 text-emerald-700 ring-emerald-200', bar: 'bg-emerald-500', icon: <Check size={12} /> },
  corrected: { label: 'Confirmed by you', chip: 'bg-blue-50 text-[#1E4FD8] ring-blue-200', bar: 'bg-[#1E4FD8]', icon: <PenLine size={12} /> },
  conflict: { label: 'Conflict', chip: 'bg-rose-50 text-rose-700 ring-rose-200', bar: 'bg-rose-500', icon: <Scale size={12} /> },
  missing: { label: 'Missing', chip: 'bg-amber-50 text-amber-800 ring-amber-200', bar: 'bg-amber-400', icon: <AlertTriangle size={12} /> },
  needs_human: { label: 'Review', chip: 'bg-indigo-50 text-indigo-700 ring-indigo-200', bar: 'bg-indigo-500', icon: <CircleHelp size={12} /> },
  skipped: { label: 'Not applicable', chip: 'bg-slate-100 text-slate-500 ring-slate-200', bar: 'bg-slate-300', icon: <PenLine size={12} /> },
}

export const OPTIONAL = { label: 'Optional', chip: 'bg-slate-100 text-slate-500 ring-slate-200', bar: 'bg-slate-200', icon: null }

export function ReonicMark({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
      <rect width="28" height="28" rx="7" fill="#1E4FD8" />
      <path d="M8.5 9.5L13 14L8.5 18.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 9.5L19.5 14L15 18.5" stroke="#93C5FD" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function StatusChip({ status, optional }: { status: Status; optional?: boolean }) {
  const s = optional && status === 'missing' ? OPTIONAL : STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${s.chip}`}>
      {s.icon}
      {s.label}
    </span>
  )
}

export function Confidence({ value }: { value: number | null }) {
  if (value == null) return null
  const pct = Math.round(value * 100)
  const tone = pct >= 80 ? 'bg-emerald-500' : pct >= 60 ? 'bg-amber-400' : 'bg-rose-400'
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 tabular-nums" title="Copilot confidence">
      <span className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-200">
        <span className={`block h-full ${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  )
}

export function EvidenceChip({ ev, onOpen, thumb }: { ev: Evidence; onOpen: (ev: Evidence) => void; thumb?: string }) {
  if (ev.type === 'human') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-xs font-medium text-[#1E4FD8]"><PenLine size={12} />Confirmed by you</span>
  }
  if (ev.type === 'rule' && !ev.photo_id) {
    return <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600"><Check size={12} />{ev.note}</span>
  }
  if (ev.photo_id) {
    return (
      <button onClick={() => onOpen(ev)} title={ev.note ?? ''} className="group inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white py-1 pr-2.5 pl-1 text-left text-xs text-slate-700 shadow-2xs transition hover:border-[#1E4FD8] hover:shadow-sm">
        {thumb ? <img src={thumb} alt="" className="h-8 w-11 shrink-0 rounded-md object-cover" /> : <Camera size={14} className="ml-1 shrink-0 text-slate-400" />}
        <span className="min-w-0">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
            {ev.photo_id}
            {ev.box_2d && <span className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1 py-0.2 text-[10px] font-semibold text-[#1E4FD8]"><Crosshair size={10} />box</span>}
          </span>
          {ev.note && <span className="ml-1.5 text-slate-500">{ev.note}</span>}
        </span>
      </button>
    )
  }
  return (
    <button onClick={() => onOpen(ev)} className="inline-flex max-w-full items-start gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs text-slate-700 shadow-2xs transition hover:border-[#1E4FD8] hover:shadow-sm">
      <MessageSquareQuote size={14} className="mt-0.5 shrink-0 text-[#1E4FD8]" />
      <span className="min-w-0">
        <span className="font-semibold text-slate-900">Segment {ev.segment}</span>
        {ev.quote && <span className="ml-1.5 text-slate-600 italic">“{ev.quote}”</span>}
        {!ev.verified && <span className="ml-1.5 rounded bg-rose-50 px-1 text-rose-600 not-italic">quote not found in transcript</span>}
      </span>
    </button>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A3C]/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div className={`max-h-[92vh] w-full overflow-auto rounded-2xl bg-white shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-xl'}`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white/95 px-5 py-3.5 backdrop-blur">
          <h2 className="text-sm font-semibold text-[#0B1A3C]">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X size={16} /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Button({ children, onClick, primary, disabled, title }: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition disabled:opacity-50 ${
        primary
          ? 'bg-[#1E4FD8] text-white shadow-xs hover:bg-[#1841B5]'
          : 'border border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
      }`}>
      {children}
    </button>
  )
}

export const shown = (v: unknown): string => (Array.isArray(v) ? v.join(', ') || 'none' : v == null ? 'empty' : String(v))
