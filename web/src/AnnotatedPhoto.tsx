import { AlertTriangle, Crosshair, Eye, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import type { PhotoReading } from './api'

export interface BoxOverlay {
  id: string
  label: string
  detail?: string
  box: number[] // [ymin, xmin, ymax, xmax] scaled 0..1000
  tone: 'danger' | 'primary' | 'warning'
}

const TONE = {
  danger: {
    border: 'border-rose-500',
    bg: 'bg-rose-500/15',
    badge: 'bg-rose-600 text-white',
    ring: 'ring-rose-500/45',
  },
  warning: {
    border: 'border-amber-400',
    bg: 'bg-amber-400/15',
    badge: 'bg-amber-500 text-amber-950',
    ring: 'ring-amber-400/45',
  },
  primary: {
    border: 'border-[#1E4FD8]',
    bg: 'bg-[#1E4FD8]/15',
    badge: 'bg-[#1E4FD8] text-white',
    ring: 'ring-[#1E4FD8]/40',
  },
}

export function extractPhotoBoxes(reading: PhotoReading | undefined, labels: Record<string, string>): BoxOverlay[] {
  if (!reading) return []
  const out: BoxOverlay[] = []
  reading.findings.forEach((f, idx) => {
    if (f.box_2d && f.box_2d.length === 4) {
      out.push({
        id: `finding-${idx}`,
        label: f.code.replaceAll('_', ' '),
        detail: f.detail,
        box: f.box_2d,
        tone: 'danger',
      })
    }
  })
  if (!reading.quality.usable && reading.quality.box_2d && reading.quality.box_2d.length === 4) {
    out.push({
      id: 'quality',
      label: `Retake: ${reading.quality.issues[0] ?? 'unusable'}`,
      detail: reading.quality.issues.join(', '),
      box: reading.quality.box_2d,
      tone: 'warning',
    })
  }
  reading.observations.forEach((o, idx) => {
    const box = o.evidence?.box_2d
    if (box && box.length === 4) {
      out.push({
        id: `obs-${idx}`,
        label: `${labels[o.item_id] ?? o.item_id}: ${o.values.join(', ')}`,
        detail: o.evidence.note ?? undefined,
        box,
        tone: 'primary',
      })
    }
  })
  return out
}

export function AnnotatedPhoto({
  src,
  alt,
  boxes,
  highlightBox,
  compact = false,
  className = '',
}: {
  src: string
  alt: string
  boxes: BoxOverlay[]
  highlightBox?: number[] | null
  compact?: boolean
  className?: string
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const effectiveBoxes =
    boxes.length > 0
      ? boxes
      : highlightBox && highlightBox.length === 4
      ? [{ id: 'focus', label: 'Evidence region', box: highlightBox, tone: 'danger' as const }]
      : []

  // Keep the <img> aspect ratio intact inside a tight inline-block wrapper so
  // percentage bounding boxes (0..1000) align 1:1 with the rendered pixels.
  return (
    <div className={`flex justify-center overflow-hidden rounded-xl bg-slate-950/95 ${className}`}>
      <div className="relative inline-block max-w-full leading-none">
        <img
          src={src}
          alt={alt}
          className={`block h-auto w-auto max-w-full ${compact ? 'max-h-48' : 'max-h-[60vh]'}`}
        />
        {effectiveBoxes.map((b) => {
          const [ymin, xmin, ymax, xmax] = b.box
          const top = ymin / 10
          const left = xmin / 10
          const height = Math.max(2, (ymax - ymin) / 10)
          const width = Math.max(2, (xmax - xmin) / 10)
          const active = hovered === b.id || (highlightBox && JSON.stringify(highlightBox) === JSON.stringify(b.box))
          const style = TONE[b.tone]
          const labelInside = top < 9
          return (
            <div
              key={b.id}
              onMouseEnter={() => setHovered(b.id)}
              onMouseLeave={() => setHovered(null)}
              style={{ top: `${top}%`, left: `${left}%`, width: `${width}%`, height: `${height}%` }}
              className={`absolute rounded-md border-2 transition-all ${style.border} ${active ? `${style.bg} ring-4 ${style.ring} z-20` : 'bg-transparent z-10'}`}
            >
              {!compact && (
                <span
                  className={`absolute left-0 max-w-[260px] truncate rounded px-1.5 py-0.5 text-[11px] font-semibold shadow-sm ${style.badge} ${
                    labelInside ? 'top-1 left-1' : '-top-6'
                  }`}
                >
                  {b.label}
                </span>
              )}
            </div>
          )
        })}
        {effectiveBoxes.length > 0 && !compact && (
          <div className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1.5 rounded-full bg-[#0B1A3C]/85 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur">
            <Crosshair size={12} className="text-sky-300" />
            {effectiveBoxes.length} region{effectiveBoxes.length > 1 ? 's' : ''} grounded
          </div>
        )}
      </div>
    </div>
  )
}

export function PhotoAnalysisDetails({
  reading,
  labels,
  onRerun,
}: {
  reading: PhotoReading
  labels: Record<string, string>
  onRerun?: () => void
}) {
  const hasBoxes =
    reading.findings.some((f) => f.box_2d?.length === 4) ||
    reading.observations.some((o) => o.evidence?.box_2d?.length === 4) ||
    reading.quality.box_2d?.length === 4

  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-700">{reading.description}</p>
      {!hasBoxes && onRerun && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
          <span className="inline-flex items-center gap-1.5">
            <Eye size={14} className="text-[#1E4FD8]" />
            Cached run predates region grounding. Re-run with Gemini to draw visual bounding boxes on this photo.
          </span>
          <button onClick={onRerun} className="shrink-0 rounded-md bg-[#1E4FD8] px-2.5 py-1 font-semibold text-white hover:bg-[#1841B5]">
            Localize now
          </button>
        </div>
      )}
      {!reading.quality.usable && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Unusable photo — retake recommended</div>
            <div className="text-xs">{reading.quality.issues.join(', ')}</div>
          </div>
        </div>
      )}
      {reading.findings.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-semibold tracking-wide text-slate-400 uppercase">Hazards spotted</div>
          {reading.findings.map((f, i) => (
            <div key={i} className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-rose-900">
              <ShieldAlert size={15} className="shrink-0 text-rose-600" />
              <div className="min-w-0 flex-1">
                <span className="font-semibold capitalize">{f.code.replaceAll('_', ' ')}</span>
                {f.detail && <span className="ml-1.5 text-xs text-rose-700">— {f.detail}</span>}
              </div>
              {f.box_2d && <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">BOXED</span>}
            </div>
          ))}
        </div>
      )}
      {reading.observations.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-semibold tracking-wide text-slate-400 uppercase">Checklist facts read from pixels</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {reading.observations.map((o, i) => (
              <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{labels[o.item_id] ?? o.item_id}</span>
                  <span className="tabular-nums text-slate-400">{Math.round(o.confidence * 100)}%</span>
                </div>
                <div className="mt-0.5 font-medium text-[#1E4FD8]">{o.values.join(', ')}</div>
                {o.evidence.note && <div className="mt-0.5 text-slate-500">{o.evidence.note}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
