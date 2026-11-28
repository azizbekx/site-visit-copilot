import { AlertTriangle, ChevronRight, QrCode, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { Item, ItemAnswer, ZoneId, ZoneReport, ZoneState } from './api'
import { shown, StatusChip } from './ui'

// One look per zone state. Colour is never the only signal: each state also has its own glyph and outline.
export const ZONE_TONE: Record<ZoneState, { stroke: string; fill: string; ink: string; word: string }> = {
  ok: { stroke: '#059669', fill: '#ECFDF5', ink: '#047857', word: 'Verified' },
  conflict: { stroke: '#E11D48', fill: '#FFE4E6', ink: '#BE123C', word: 'Sources disagree' },
  review: { stroke: '#D97706', fill: '#FEF3C7', ink: '#B45309', word: 'Please check' },
  missing: { stroke: '#64748B', fill: 'url(#zone-hatch)', ink: '#475569', word: 'Missing' },
  empty: { stroke: '#94A3B8', fill: '#FFFFFF', ink: '#64748B', word: 'Nothing required' },
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function zoneSummary(z: ZoneReport): string {
  const parts = [
    z.conflict > 0 && plural(z.conflict, 'conflict'),
    z.review > 0 && `${z.review} to check`,
    z.missing > 0 && `${z.missing} missing`,
  ].filter(Boolean) as string[]
  if (!parts.length) return z.ok > 0 ? `${z.ok} verified` : 'Nothing required'
  if (parts.length === 1 && z.ok > 0) parts.push(`${z.ok} verified`)
  return parts.slice(0, 2).join(' · ')
}

// ---- isometric projection: x runs along the long facade, y along the gable end, z is up
const U = 30
const CX = Math.cos(Math.PI / 6)
const iso = (x: number, y: number, z: number): [number, number] => [(x - y) * CX * U, ((x + y) * 0.5 - z) * U]
const poly = (...p: [number, number, number][]) => p.map((q) => iso(...q).map((n) => n.toFixed(1)).join(',')).join(' ')

const W = 9 // length of the long facade
const D = 6.5 // depth (gable end)
const H = 4.2 // eaves height
const R = 2.4 // ridge above the eaves
const G = 2.3 // ground-floor ceiling
const SLOPE = R / (D / 2)
const O = 0.3 // roof overhang along the ridge
const E = 0.4 // roof overhang past the eaves

const A = (x: number, z: number): [number, number, number] => [x, D, z] // a point on the long facade
const B = (y: number, z: number): [number, number, number] => [W, y, z] // a point on the gable end
const rectA = (x0: number, x1: number, z0: number, z1: number) => poly(A(x0, z0), A(x1, z0), A(x1, z1), A(x0, z1))
const rectB = (y0: number, y1: number, z0: number, z1: number) => poly(B(y0, z0), B(y1, z0), B(y1, z1), B(y0, z1))
const line = (a: [number, number, number], b: [number, number, number]) => {
  const [x1, y1] = iso(...a)
  const [x2, y2] = iso(...b)
  return { x1, y1, x2, y2 }
}
const ring = (at: (u: number, v: number) => [number, number, number], cu: number, cv: number, r: number) =>
  poly(...Array.from({ length: 28 }, (_, i) => at(cu + r * Math.cos((i / 28) * 2 * Math.PI), cv + r * Math.sin((i / 28) * 2 * Math.PI))))

// outdoor unit, a box standing beside the gable end
const UX0 = W + 1.3, UX1 = W + 2.9, UY0 = 2.2, UY1 = 3.6, UZ = 1.25

const INK = '#0B1A3C'

interface LabelSpec { x: number; y: number; anchor: [number, number]; from: 'left' | 'right' | 'top' }
const LABEL_W = 178
const LABEL_H = 42
const LABELS: Record<ZoneId, LabelSpec> = {
  roof: { x: -366, y: -152, anchor: iso(3.2, 5.0, 5.31), from: 'right' },
  facade: { x: -366, y: 22, anchor: iso(1.4, D, 2.5), from: 'right' },
  documents: { x: -326, y: 232, anchor: [-345, 253], from: 'left' },
  heating: { x: 266, y: 22, anchor: iso(W, 1.7, 1.15), from: 'left' },
  outdoor: { x: 266, y: 150, anchor: iso((UX0 + UX1) / 2, (UY0 + UY1) / 2, UZ), from: 'left' },
  electrical: { x: 22, y: 268, anchor: iso(W, 4.8, 1.15), from: 'top' },
}

function Glyph({ state, cx, cy }: { state: ZoneState; cx: number; cy: number }) {
  const t = ZONE_TONE[state]
  if (state === 'missing' || state === 'empty') {
    return (
      <g>
        <circle cx={cx} cy={cy} r={8} fill="#fff" stroke={t.stroke} strokeWidth={1.5} strokeDasharray={state === 'missing' ? '3 2.5' : undefined} />
        {state === 'missing' && <line x1={cx - 3.5} y1={cy} x2={cx + 3.5} y2={cy} stroke={t.stroke} strokeWidth={1.8} strokeLinecap="round" />}
      </g>
    )
  }
  return (
    <g>
      <circle cx={cx} cy={cy} r={8.5} fill={t.stroke} />
      {state === 'ok' ? (
        <path d={`M${cx - 3.8} ${cy + 0.2} L${cx - 1.1} ${cy + 2.9} L${cx + 3.9} ${cy - 2.8}`} fill="none" stroke="#fff" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="#fff">{state === 'conflict' ? '!' : '?'}</text>
      )}
    </g>
  )
}

function HazardMark({ x, y, high, n }: { x: number; y: number; high: boolean; n: number }) {
  const c = high ? '#E11D48' : '#D97706'
  return (
    <g>
      <rect x={x} y={y} width={n > 1 ? 34 : 24} height={17} rx={8.5} fill={c} stroke="#fff" strokeWidth={1.5} />
      <path d={`M${x + 12} ${y + 4} L${x + 17} ${y + 12.5} L${x + 7} ${y + 12.5} Z`} fill="#fff" />
      {n > 1 && <text x={x + 25.5} y={y + 12.3} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">{n}</text>}
    </g>
  )
}

export function House({ zones, selected, onSelect }: { zones: ZoneReport[]; selected: ZoneId | null; onSelect: (z: ZoneId | null) => void }) {
  const by = Object.fromEntries(zones.map((z) => [z.id, z])) as Record<ZoneId, ZoneReport>
  const look = (id: ZoneId) => {
    const t = ZONE_TONE[by[id]?.state ?? 'empty']
    const on = selected === id
    // an area with verified items and a gap keeps the verified fill; only an area with nothing in it is hatched
    const partly = by[id]?.state === 'missing' && by[id].ok > 0
    return {
      fill: partly ? ZONE_TONE.ok.fill : t.fill,
      stroke: t.stroke,
      strokeWidth: on ? 2.8 : 1.6,
      strokeDasharray: by[id]?.state === 'missing' ? '6 4' : undefined,
      strokeLinejoin: 'round' as const,
    }
  }
  const zone = (id: ZoneId) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': `${by[id]?.label ?? id}: ${by[id] ? zoneSummary(by[id]) : ''}`,
    'aria-pressed': selected === id,
    onClick: () => onSelect(selected === id ? null : id),
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(selected === id ? null : id) } },
    className: 'house-zone cursor-pointer outline-none',
    opacity: selected && selected !== id ? 0.5 : 1,
  })
  const detail = { stroke: INK, strokeWidth: 1, opacity: 0.5, fill: 'none', strokeLinejoin: 'round' as const, pointerEvents: 'none' as const }
  const pane = { ...detail, fill: '#fff', opacity: 0.75 }

  // roof planes, with their overhang
  const eaveZ = H - E * SLOPE
  const frontRoof = poly([-O, D + E, eaveZ], [W + O, D + E, eaveZ], [W + O, D / 2, H + R], [-O, D / 2, H + R])
  const backRoof = poly([-O, -E, eaveZ], [W + O, -E, eaveZ], [W + O, D / 2, H + R], [-O, D / 2, H + R])
  const courses = Array.from({ length: 6 }, (_, i) => {
    const t = (i + 1) / 7
    const y = D / 2 + t * (D / 2 + E)
    const z = H + R - t * (R + E * SLOPE)
    return line([-O, y, z], [W + O, y, z])
  })

  return (
    <svg viewBox="-378 -178 838 506" className="h-auto w-full" role="group" aria-label="Schematic of the home, by area">
      <defs>
        <pattern id="zone-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="#F8FAFC" />
          <line x1="0" y1="0" x2="0" y2="7" stroke="#CBD5E1" strokeWidth="2" />
        </pattern>
      </defs>

      {/* ground */}
      <polygon points={poly([-0.8, -0.6, 0], [W + 3.6, -0.6, 0], [W + 3.6, D + 0.9, 0], [-0.8, D + 0.9, 0])} fill="#EAF0F8" />
      <polygon points={poly([3.9, D, 0], [4.9, D, 0], [4.9, D + 0.9, 0], [3.9, D + 0.9, 0])} fill="#DCE5F2" />

      {/* roof, far side */}
      <g {...zone('roof')}>
        <polygon points={backRoof} {...look('roof')} />
      </g>

      {/* walls */}
      <g {...zone('facade')}>
        <polygon points={poly(A(0, 0), A(W, 0), A(W, H), A(0, H))} {...look('facade')} />
        <polygon points={poly(B(D, 0), B(0, 0), B(0, H), B(D / 2, H + R), B(D, H))} {...look('facade')} />
        <polygon points={rectA(3.9, 4.9, 0, 1.9)} {...pane} />
        <circle cx={iso(...A(4.7, 0.95))[0]} cy={iso(...A(4.7, 0.95))[1]} r={1.4} fill={INK} opacity={0.5} />
        {[[1.0, 2.4, 0.9, 1.9], [6.2, 7.6, 0.9, 1.9], [1.0, 2.4, 2.9, 3.75], [3.7, 5.1, 2.9, 3.75], [6.2, 7.6, 2.9, 3.75]].map(([x0, x1, z0, z1]) => (
          <g key={`${x0}-${z0}`}>
            <polygon points={rectA(x0, x1, z0, z1)} {...pane} />
            <line {...line(A((x0 + x1) / 2, z0), A((x0 + x1) / 2, z1))} {...detail} />
          </g>
        ))}
        <polygon points={rectB(2.55, 3.95, 2.95, 3.75)} {...pane} />
        <line {...line(B(3.25, 2.95), B(3.25, 3.75))} {...detail} />
        <line {...line(B(0, G), B(D, G))} {...detail} strokeDasharray="3 3" />
      </g>

      {/* roof, near side */}
      <g {...zone('roof')}>
        <polygon points={frontRoof} {...look('roof')} />
        {courses.map((c, i) => <line key={i} {...c} {...detail} opacity={0.3} />)}
      </g>

      {/* heating room, seen through the gable end */}
      <g {...zone('heating')}>
        <polygon points={rectB(0.45, 2.95, 0.2, 2.05)} {...look('heating')} />
        <polygon points={rectB(0.75, 1.5, 0.75, 1.8)} {...pane} />
        <polygon points={ring(B, 1.12, 1.45, 0.17)} {...detail} />
        <line {...line(B(1.12, 1.8), B(1.12, 2.05))} {...detail} />
        <polygon points={rectB(1.85, 2.65, 0.3, 1.8)} {...pane} />
        <line {...line(B(1.85, 1.45), B(2.65, 1.45))} {...detail} />
        <line {...line(B(1.85, 0.65), B(2.65, 0.65))} {...detail} />
      </g>

      {/* meter cabinet, seen through the gable end */}
      <g {...zone('electrical')}>
        <polygon points={rectB(3.55, 6.05, 0.2, 2.05)} {...look('electrical')} />
        <polygon points={rectB(4.0, 5.6, 0.5, 1.8)} {...pane} />
        <polygon points={rectB(4.15, 4.8, 1.1, 1.65)} {...detail} />
        <polygon points={ring(B, 4.47, 1.38, 0.17)} {...detail} />
        {[4.95, 5.12, 5.29].map((y) => <polygon key={y} points={rectB(y, y + 0.12, 1.2, 1.6)} {...detail} />)}
        {[4.2, 4.4, 4.6, 4.8, 5.0, 5.2].map((y) => <polygon key={y} points={rectB(y, y + 0.13, 0.65, 0.95)} {...detail} />)}
      </g>

      {/* outdoor unit */}
      <g {...zone('outdoor')}>
        <line {...line([W, 2.9, 0.4], [UX0, 2.9, 0.4])} stroke={INK} strokeWidth={1.2} opacity={0.5} />
        <polygon points={poly([UX0, UY0, UZ], [UX1, UY0, UZ], [UX1, UY1, UZ], [UX0, UY1, UZ])} {...look('outdoor')} />
        <polygon points={poly([UX0, UY1, 0], [UX1, UY1, 0], [UX1, UY1, UZ], [UX0, UY1, UZ])} {...look('outdoor')} />
        <polygon points={poly([UX1, UY0, 0], [UX1, UY1, 0], [UX1, UY1, UZ], [UX1, UY0, UZ])} {...look('outdoor')} />
        <polygon points={ring((u, v) => [u, UY1, v], (UX0 + UX1) / 2, UZ / 2, 0.45)} {...pane} />
        <polygon points={ring((u, v) => [u, UY1, v], (UX0 + UX1) / 2, UZ / 2, 0.1)} {...detail} />
        {[0.3, 0.55, 0.8].map((z) => <line key={z} {...line([UX1, UY0 + 0.2, z], [UX1, UY1 - 0.2, z])} {...detail} />)}
      </g>

      {/* paperwork: not a place on the house, so it sits beside it */}
      <g {...zone('documents')}>
        <path d="M-362 232 h22 l10 10 v32 h-32 Z" {...look('documents')} />
        <path d="M-340 232 v10 h10" {...detail} />
        {[250, 257, 264].map((y) => <line key={y} x1={-356} y1={y} x2={-336} y2={y} {...detail} />)}
      </g>

      {/* callouts */}
      {zones.map((z) => {
        const s = LABELS[z.id]
        if (!s) return null
        const t = ZONE_TONE[z.state]
        const on = selected === z.id
        const start: [number, number] = s.from === 'right' ? [s.x + LABEL_W, s.y + LABEL_H / 2] : s.from === 'left' ? [s.x, s.y + LABEL_H / 2] : [s.x + LABEL_W / 2, s.y]
        const high = z.hazards.some((h) => h.level === 'high')
        return (
          <g key={z.id} {...zone(z.id)} opacity={selected && !on ? 0.6 : 1}>
            {z.id !== 'documents' && (
              <>
                <line x1={start[0]} y1={start[1]} x2={s.anchor[0]} y2={s.anchor[1]} stroke={on ? t.stroke : '#94A3B8'} strokeWidth={on ? 1.6 : 1} />
                {z.hazards.length > 0 ? (
                  // a hazard is marked on the house itself, whatever the fill state of the area
                  <g>
                    <path d={`M${s.anchor[0]} ${s.anchor[1] - 12} L${s.anchor[0] + 12} ${s.anchor[1] + 9} L${s.anchor[0] - 12} ${s.anchor[1] + 9} Z`}
                      fill={high ? '#E11D48' : '#D97706'} stroke="#fff" strokeWidth={2} strokeLinejoin="round" />
                    <text x={s.anchor[0]} y={s.anchor[1] + 6} textAnchor="middle" fontSize={12} fontWeight={800} fill="#fff">!</text>
                  </g>
                ) : (
                  <circle cx={s.anchor[0]} cy={s.anchor[1]} r={3.2} fill="#fff" stroke={on ? t.stroke : '#64748B'} strokeWidth={1.4} />
                )}
              </>
            )}
            <rect x={s.x} y={s.y} width={LABEL_W} height={LABEL_H} rx={10} fill="#fff" stroke={on ? t.stroke : '#CBD5E1'} strokeWidth={on ? 2 : 1} />
            <Glyph state={z.state} cx={s.x + 18} cy={s.y + LABEL_H / 2} />
            <text x={s.x + 34} y={s.y + 18} fontSize={12} fontWeight={700} fill={INK}>{z.label}</text>
            <text x={s.x + 34} y={s.y + 32} fontSize={10.5} fontWeight={500} fill={t.ink}>{zoneSummary(z)}</text>
            {z.hazards.length > 0 && <HazardMark x={s.x + LABEL_W - (z.hazards.length > 1 ? 30 : 20)} y={s.y - 9} high={high} n={z.hazards.length} />}
          </g>
        )
      })}
    </svg>
  )
}

export function HouseLegend() {
  const row = (state: ZoneState, text: string) => (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="18" viewBox="-9.5 -9.5 19 19" aria-hidden="true"><Glyph state={state} cx={0} cy={0} /></svg>
      {text}
    </span>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
      {row('ok', 'Verified')}
      {row('conflict', 'Sources disagree')}
      {row('review', 'Please check')}
      {row('missing', 'Required, not there yet')}
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-flex h-4 w-5 items-center justify-center rounded-full bg-rose-600 text-white"><AlertTriangle size={10} /></span>
        Hazard for the planner
      </span>
    </div>
  )
}

/** The checklist grouped by area of the home. The open area lists its items; a click on one opens its evidence. */
export function ZonePanel({
  zones, selected, onSelect, items, answers, onJump, onRequestPhoto, footer,
}: {
  zones: ZoneReport[]
  selected: ZoneId | null
  onSelect: (z: ZoneId | null) => void
  items: Record<string, Item>
  answers: Record<string, ItemAnswer>
  onJump: (itemId: string) => void
  onRequestPhoto: (itemId: string, label: string) => void
  footer?: ReactNode
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
        <h3 className="text-sm font-bold text-[#0B1A3C]">Checklist by area</h3>
        {selected && (
          <button onClick={() => onSelect(null)} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-200">
            <X size={11} />Show all areas
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-auto px-2.5 pb-2.5">
        {zones.map((z) => {
          const t = ZONE_TONE[z.state]
          const open = selected === z.id
          const rows = z.items
            .map((id) => ({ item: items[id], answer: answers[id] }))
            .filter((r) => r.item && r.answer && r.answer.status !== 'skipped' && !(r.answer.status === 'missing' && !r.item.required))
          return (
            <div key={z.id} className={`rounded-xl border transition ${open ? 'border-slate-300 bg-white shadow-xs' : 'border-transparent hover:bg-slate-50'}`}>
              <button onClick={() => onSelect(open ? null : z.id)} aria-expanded={open} className="flex w-full items-center gap-2.5 px-2.5 py-2 text-left">
                <svg width="20" height="20" viewBox="-10 -10 20 20" className="shrink-0" aria-hidden="true"><Glyph state={z.state} cx={0} cy={0} /></svg>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-[#0B1A3C]">{z.label}</span>
                  <span className="block text-[11px] font-medium" style={{ color: t.ink }}>{zoneSummary(z)}</span>
                </span>
                {z.hazards.length > 0 && (
                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white ${z.hazards.some((h) => h.level === 'high') ? 'bg-rose-600' : 'bg-amber-600'}`}>
                    <AlertTriangle size={10} />{z.hazards.length}
                  </span>
                )}
                <ChevronRight size={14} className={`shrink-0 text-slate-400 transition ${open ? 'rotate-90' : ''}`} />
              </button>
              {open && (
                <div className="border-t border-slate-100 px-2.5 py-2">
                  {z.hazards.map((h) => (
                    <div key={h.code} className={`mb-1.5 flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium ${h.level === 'high' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-900'}`}>
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" />{h.text}
                    </div>
                  ))}
                  {rows.length === 0 && <p className="px-1 py-1 text-[11px] text-slate-500">No required items in this area.</p>}
                  <ul className="space-y-0.5">
                    {rows.map(({ item, answer }) => (
                      <li key={item.id} className="group flex items-center gap-1">
                        <button onClick={() => onJump(item.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-slate-50" title="Open this item and its evidence">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-slate-800">{item.label}</span>
                            {answer.status !== 'missing' && item.type !== 'Image' && (
                              <span className="block truncate text-[11px] text-slate-500">{shown(answer.value)}</span>
                            )}
                            {item.type === 'Image' && Array.isArray(answer.value) && answer.value.length > 0 && (
                              <span className="block truncate text-[11px] text-slate-500">{plural(answer.value.length, 'photo')}</span>
                            )}
                          </span>
                          <StatusChip status={answer.status} />
                        </button>
                        {item.type === 'Image' && answer.status === 'missing' && (
                          <button onClick={() => onRequestPhoto(item.id, item.label)} title="Ask the homeowner for this photo" aria-label={`Ask the homeowner for: ${item.label}`}
                            className="shrink-0 rounded-lg border border-slate-200 p-1.5 text-[#1E4FD8] hover:border-[#1E4FD8] hover:bg-blue-50">
                            <QrCode size={13} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {footer}
    </div>
  )
}
