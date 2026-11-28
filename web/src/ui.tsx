import { AlertTriangle, Camera, Check, CircleHelp, MessageSquareQuote, PenLine, Scale, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Evidence, Status } from './api'

export const STATUS: Record<Status, { label: string; chip: string; bar: string; icon: ReactNode }> = {
  filled: { label: 'Filled', chip: 'bg-emerald-50 text-emerald-700 ring-emerald-200', bar: 'bg-emerald-500', icon: <Check size={13} /> },
  corrected: { label: 'Set by you', chip: 'bg-blue-50 text-blue-700 ring-blue-200', bar: 'bg-blue-500', icon: <PenLine size={13} /> },
  conflict: { label: 'Conflict', chip: 'bg-rose-50 text-rose-700 ring-rose-200', bar: 'bg-rose-500', icon: <Scale size={13} /> },
  missing: { label: 'Missing', chip: 'bg-amber-50 text-amber-800 ring-amber-200', bar: 'bg-amber-400', icon: <AlertTriangle size={13} /> },
  needs_human: { label: 'Please check', chip: 'bg-violet-50 text-violet-700 ring-violet-200', bar: 'bg-violet-500', icon: <CircleHelp size={13} /> },
  skipped: { label: 'For a human', chip: 'bg-slate-100 text-slate-600 ring-slate-200', bar: 'bg-slate-300', icon: <PenLine size={13} /> },
}

export const OPTIONAL = { label: 'Optional, empty', chip: 'bg-slate-100 text-slate-500 ring-slate-200', bar: 'bg-slate-200', icon: null }

export function StatusChip({ status, optional }: { status: Status; optional?: boolean }) {
  const s = optional && status === 'missing' ? OPTIONAL : STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.chip}`}>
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
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title="How sure the copilot is">
      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-200">
        <span className={`block h-full ${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  )
}

export function EvidenceChip({ ev, onOpen, thumb }: { ev: Evidence; onOpen: (ev: Evidence) => void; thumb?: string }) {
  if (ev.type === 'human') {
    return <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-xs text-blue-700"><PenLine size={12} />Set by you</span>
  }
  if (ev.type === 'rule' && !ev.photo_id) {
    return <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600"><Check size={12} />{ev.note}</span>
  }
  if (ev.photo_id) {
    return (
      <button onClick={() => onOpen(ev)} title={ev.note ?? ''} className="group inline-flex max-w-full items-center gap-2 rounded-md border border-slate-200 bg-white py-1 pr-2 pl-1 text-left text-xs text-slate-700 hover:border-slate-400">
        {thumb ? <img src={thumb} alt="" className="h-8 w-11 shrink-0 rounded object-cover" /> : <Camera size={14} className="ml-1 shrink-0 text-slate-400" />}
        <span className="min-w-0">
          <span className="font-medium text-slate-900">{ev.photo_id}</span>
          {ev.note && <span className="ml-1.5 text-slate-500">{ev.note}</span>}
        </span>
      </button>
    )
  }
  return (
    <button onClick={() => onOpen(ev)} className="inline-flex max-w-full items-start gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-left text-xs text-slate-700 hover:border-slate-400">
      <MessageSquareQuote size={14} className="mt-0.5 shrink-0 text-slate-400" />
      <span className="min-w-0">
        <span className="font-medium text-slate-900">Segment {ev.segment}</span>
        {ev.quote && <span className="ml-1.5 text-slate-600 italic">“{ev.quote}”</span>}
        {!ev.verified && <span className="ml-1.5 rounded bg-rose-50 px-1 text-rose-600 not-italic">quote not found in transcript</span>}
      </span>
    </button>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className={`max-h-[92vh] w-full overflow-auto rounded-xl bg-white shadow-xl ${wide ? 'max-w-5xl' : 'max-w-xl'}`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X size={16} /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Button({ children, onClick, primary, disabled, title }: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${primary ? 'bg-slate-900 text-white hover:bg-slate-700' : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
      {children}
    </button>
  )
}

export const shown = (v: unknown): string => (Array.isArray(v) ? v.join(', ') || 'none' : v == null ? 'empty' : String(v))
