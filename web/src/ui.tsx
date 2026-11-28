import { AlertTriangle, Camera, Check, CircleHelp, Crosshair, MessageSquareQuote, PenLine, Scale, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Evidence, Status } from './api'

export const STATUS: Record<Status, { label: string; short: string; chip: string; bar: string; icon: ReactNode }> = {
  filled: {
    label: 'Verified',
    short: 'Verified',
    chip: 'bg-emerald-50/90 text-emerald-700 ring-emerald-200/80',
    bar: 'bg-emerald-500',
    icon: <Check size={12} strokeWidth={2.5} />,
  },
  corrected: {
    label: 'Confirmed',
    short: 'Confirmed',
    chip: 'bg-blue-50/90 text-[#1E4FD8] ring-blue-200/80',
    bar: 'bg-[#1E4FD8]',
    icon: <Check size={12} strokeWidth={2.5} />,
  },
  conflict: {
    label: 'Conflict',
    short: 'Conflict',
    chip: 'bg-rose-50 text-rose-700 ring-rose-200/90',
    bar: 'bg-rose-500',
    icon: <Scale size={12} />,
  },
  missing: {
    label: 'Missing',
    short: 'Missing',
    chip: 'bg-amber-50 text-amber-800 ring-amber-200/90',
    bar: 'bg-amber-400',
    icon: <AlertTriangle size={12} />,
  },
  needs_human: {
    label: 'Review',
    short: 'Review',
    chip: 'bg-indigo-50 text-indigo-700 ring-indigo-200/90',
    bar: 'bg-indigo-500',
    icon: <CircleHelp size={12} />,
  },
  skipped: {
    label: 'N/A',
    short: 'N/A',
    chip: 'bg-slate-100 text-slate-500 ring-slate-200',
    bar: 'bg-slate-300',
    icon: <PenLine size={11} />,
  },
}

export const OPTIONAL = {
  label: 'Optional',
  chip: 'bg-slate-50 text-slate-500 ring-slate-200/80',
  bar: 'bg-slate-200',
  icon: null,
}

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
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${s.chip}`}>
      {s.icon}
      {s.label}
    </span>
  )
}

/** Crisp status tick circle used in lists and item headers */
export function StatusTick({ status, optional }: { status: Status; optional?: boolean }) {
  if (status === 'filled' || status === 'corrected') {
    return (
      <span
        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          status === 'corrected' ? 'bg-[#1E4FD8] text-white' : 'bg-emerald-500 text-white'
        }`}
        title={status === 'corrected' ? 'Confirmed by you' : 'Verified from evidence'}
      >
        <Check size={12} strokeWidth={2.75} />
      </span>
    )
  }
  if (status === 'conflict') {
    return (
      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-600 text-[11px] font-bold text-white" title="Sources disagree">
        !
      </span>
    )
  }
  if (status === 'needs_human') {
    return (
      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[11px] font-bold text-white" title="Please check">
        ?
      </span>
    )
  }
  if (status === 'missing' && !optional) {
    return (
      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-dashed border-amber-500 bg-amber-50/70" title="Required, missing">
        <span className="h-0.5 w-2 rounded-full bg-amber-600" />
      </span>
    )
  }
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white" title="Optional" />
  )
}

export function Confidence({ value }: { value: number | null }) {
  if (value == null) return null
  const pct = Math.round(value * 100)
  const tone = pct >= 80 ? 'bg-emerald-500' : pct >= 60 ? 'bg-amber-400' : 'bg-rose-400'
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums" title="Copilot confidence">
      <span className="h-1.5 w-9 overflow-hidden rounded-full bg-slate-200">
        <span className={`block h-full ${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {pct}%
    </span>
  )
}

export function EvidenceChip({ ev, onOpen, thumb }: { ev: Evidence; onOpen: (ev: Evidence) => void; thumb?: string }) {
  if (ev.type === 'human') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-xs font-medium text-[#1E4FD8]">
        <Check size={12} strokeWidth={2.5} />Confirmed by you
      </span>
    )
  }
  if (ev.type === 'rule' && !ev.photo_id) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600">
        <Check size={12} />{ev.note}
      </span>
    )
  }
  if (ev.photo_id) {
    return (
      <button
        onClick={() => onOpen(ev)}
        title={ev.note ?? ''}
        className="group inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200/90 bg-white py-1 pr-2.5 pl-1 text-left text-xs text-slate-700 transition hover:border-[#1E4FD8] hover:shadow-xs"
      >
        {thumb ? (
          <img src={thumb} alt="" className="h-7 w-10 shrink-0 rounded-md object-cover" />
        ) : (
          <Camera size={13} className="ml-1 shrink-0 text-slate-400" />
        )}
        <span className="min-w-0">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
            {ev.photo_id}
            {ev.box_2d && (
              <span className="inline-flex items-center gap-0.5 rounded bg-blue-50 px-1 py-0.2 text-[10px] font-semibold text-[#1E4FD8]">
                <Crosshair size={9} />region
              </span>
            )}
          </span>
          {ev.note && <span className="ml-1.5 text-slate-500">{ev.note}</span>}
        </span>
      </button>
    )
  }
  return (
    <button
      onClick={() => onOpen(ev)}
      className="inline-flex max-w-full items-start gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 text-left text-xs text-slate-700 transition hover:border-[#1E4FD8] hover:shadow-xs"
    >
      <MessageSquareQuote size={13} className="mt-0.5 shrink-0 text-[#1E4FD8]" />
      <span className="min-w-0">
        <span className="font-semibold text-slate-900">Seg {ev.segment}</span>
        {ev.quote && <span className="ml-1.5 text-slate-600 italic">“{ev.quote}”</span>}
        {!ev.verified && <span className="ml-1.5 rounded bg-rose-50 px-1 text-rose-600 not-italic">quote not verified</span>}
      </span>
    </button>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A3C]/55 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className={`animate-fade-in max-h-[92vh] w-full overflow-auto rounded-2xl border border-slate-200/80 bg-white shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-xl'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200/80 bg-white/95 px-5 py-3.5 backdrop-blur">
          <h2 className="text-sm font-semibold text-[#0B1A3C]">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800">
            <X size={16} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Button({
  children,
  onClick,
  primary,
  disabled,
  title,
  size = 'md',
}: {
  children: ReactNode
  onClick?: () => void
  primary?: boolean
  disabled?: boolean
  title?: string
  size?: 'sm' | 'md'
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-1.5 text-sm'
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-lg font-medium transition disabled:opacity-50 ${pad} ${
        primary
          ? 'bg-[#1E4FD8] text-white shadow-xs hover:bg-[#1841B5]'
          : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      {children}
    </button>
  )
}

export const shown = (v: unknown): string => (Array.isArray(v) ? v.join(', ') || 'none' : v == null ? 'empty' : String(v))
