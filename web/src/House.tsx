import { AlertTriangle, ChevronRight, QrCode, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { HouseProfile, Item, ItemAnswer, ZoneId, ZoneReport, ZoneState } from './api'
import { shown, StatusChip } from './ui'

// One look per zone state. Colour is never the only signal: each state also has its own glyph and outline.
export const ZONE_TONE: Record<ZoneState, { stroke: string; fill: string; ink: string; word: string }> = {
  ok: { stroke: '#059669', fill: '#ECFDF5', ink: '#047857', word: 'Verified' },
  conflict: { stroke: '#E11D48', fill: '#FFE4E6', ink: '#BE123C', word: 'Sources disagree' },
  review: { stroke: '#D97706', fill: '#FEF3C7', ink: '#B45309', word: 'Please check' },
  missing: { stroke: '#64748B', fill: 'url(#zone-hatch)', ink: '#475569', word: 'Missing' },
  empty: { stroke: '#94A3B8', fill: '#FFFFFF', ink: '#64748B', word: 'Nothing required' },
}

export const DEFAULT_HOUSE: HouseProfile = {
  derived: false,
  roof_type: 'gable',
  roof_pitch: 35,
  roof_material: 'tiles',
  roof_features: [],
  building_style: 'standard',
  stories: 2,
  facade_features: [],
  heating_type: 'gas_wall',
  has_hot_water_tank: true,
  meter_style: 'modern',
  close_neighbour: false,
  traits: [],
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
const G = 2.3 // ground-floor ceiling

const A = (x: number, z: number): [number, number, number] => [x, D, z] // point on the long facade
const B = (y: number, z: number): [number, number, number] => [W, y, z] // point on the gable end
const rectA = (x0: number, x1: number, z0: number, z1: number) => poly(A(x0, z0), A(x1, z0), A(x1, z1), A(x0, z1))
const rectB = (y0: number, y1: number, z0: number, z1: number) => poly(B(y0, z0), B(y1, z0), B(y1, z1), B(y0, z1))
const line = (a: [number, number, number], b: [number, number, number]) => {
  const [x1, y1] = iso(...a)
  const [x2, y2] = iso(...b)
  return { x1, y1, x2, y2 }
}
const ring = (at: (u: number, v: number) => [number, number, number], cu: number, cv: number, r: number) =>
  poly(...Array.from({ length: 24 }, (_, i) => at(cu + r * Math.cos((i / 24) * 2 * Math.PI), cv + r * Math.sin((i / 24) * 2 * Math.PI))))

const INK = '#0B1A3C'

function isTightDistance(distance: string, close: boolean): boolean {
  if (close) return true
  const s = distance.toLowerCase().replace(/\s+/g, '')
  if (s.startsWith('<')) return true
  const m = s.match(/^(\d+(?:\.\d+)?)/)
  return m ? parseFloat(m[1]) < 5 : false
}

interface LabelSpec { x: number; y: number; anchor: [number, number]; from: 'left' | 'right' | 'top' }
const LABEL_W = 178
const LABEL_H = 42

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

export function House({
  zones,
  selected,
  onSelect,
  profile,
}: {
  zones: ZoneReport[]
  selected: ZoneId | null
  onSelect: (z: ZoneId | null) => void
  profile?: HouseProfile | null
}) {
  const p = profile ?? DEFAULT_HOUSE
  const by = Object.fromEntries(zones.map((z) => [z.id, z])) as Record<ZoneId, ZoneReport>

  // Derived architectural dimensions
  const isFlat = p.roof_type === 'flat'
  const stories = p.stories === 1 ? 1 : 2
  const H = stories === 1 ? 2.95 : 4.2
  const pitchDeg = isFlat ? 0 : Math.max(18, Math.min(48, p.roof_pitch || 35))
  const R = isFlat ? 0 : Math.max(1.25, Math.min(3.1, (D / 2) * Math.tan((pitchDeg * Math.PI) / 180)))
  const SLOPE = R / (D / 2)
  const O = isFlat ? 0.08 : 0.3 // overhang along ridge
  const E = isFlat ? 0.08 : 0.4 // overhang past eaves
  const PARAPET = 0.34

  // Outdoor unit beside the gable end
  const UX0 = W + 1.3
  const UX1 = W + 2.9
  const UY0 = 2.2
  const UY1 = 3.6
  const UZ = 1.25

  // Neighbouring boundary wall: a true slab running along the plot edge, parallel to the gable end
  const nbTight = p.neighbour_distance ? isTightDistance(p.neighbour_distance, p.close_neighbour) : false
  const NX0 = nbTight ? W + 4.65 : W + 5.15 // face towards the outdoor unit
  const NX1 = NX0 + 0.28 // outer face
  const NY0 = -0.6 // back edge of the plot
  const NY1 = UY1 // stops level with the unit so the clearance stays in view
  const NH = 1.45 // cut just above the unit, low enough that it never hides it

  const rf = new Set(p.roof_features)
  const ff = new Set(p.facade_features)
  // The near slope is the side with the solar array. One disputed array (photo says thermal, chat says PV)
  // is drawn once, and windows photographed on the other side of the house go on the far slope.
  const far = new Set<string>(isFlat ? [] : p.roof_far_side ?? [])
  const hasPv = rf.has('pv') && (!p.solar_array || p.solar_array === 'pv')
  const hasSt = rf.has('solar_thermal') && (!p.solar_array || p.solar_array === 'solar_thermal')
  const hasChimney = rf.has('chimney')
  const hasSkylights = rf.has('skylights') && !far.has('skylights')
  const hasFarSkylights = rf.has('skylights') && far.has('skylights')
  const hasDormer = rf.has('dormer') && !isFlat && !far.has('dormer')
  const hasFarDormer = rf.has('dormer') && far.has('dormer')
  const hasDish = rf.has('satellite_dish')
  const hasConservatory = ff.has('conservatory')
  const hasWallbox = ff.has('wallbox')
  const isHalfTimbered = p.building_style === 'half_timbered'
  const leftO = O
  const srcOf = (key: string) => p.feature_sources?.[key] ?? 'photo'
  const noteOf = (key: string) => p.feature_notes?.[key]
  // Visual treatment by evidence source:
  // - photo: solid, crisp
  // - transcript (said only, not seen in photos): translucent + dashed outline so it is never mistaken for photo proof
  // - conflict (photos disagree or photo vs. conversation disagree): highlighted in rose dashed outline
  const fx = (key: string) => {
    const s = srcOf(key)
    return {
      isConflict: s === 'conflict',
      isSaidOnly: s === 'transcript',
      opacity: s === 'transcript' ? 0.5 : 1,
      strokeDash: s === 'photo' ? undefined : '3.5 2.5',
      accentStroke: s === 'conflict' ? '#E11D48' : undefined,
      title: noteOf(key) ?? (s === 'transcript' ? 'Mentioned in conversation (not shown in photos)' : s === 'conflict' ? 'Sources disagree on this feature' : undefined),
    }
  }

  const roofZ = (y: number) => (isFlat ? H + PARAPET : H + R - Math.abs(y - D / 2) * SLOPE)
  const roofPt = (x: number, y: number, dz = 0): [number, number, number] => [x, y, roofZ(y) + dz]
  const roofQuad = (x0: number, x1: number, y0: number, y1: number, dz = 0) =>
    poly(roofPt(x0, y0, dz), roofPt(x1, y0, dz), roofPt(x1, y1, dz), roofPt(x0, y1, dz))

  const LABELS: Record<ZoneId, LabelSpec> = {
    roof: { x: -384, y: -158, anchor: iso(hasDormer ? 1.55 : 3.2, hasDormer ? 4.85 : 5.0, roofZ(hasDormer ? 4.85 : 5.0)), from: 'right' },
    facade: { x: -384, y: 22, anchor: iso(1.4, D, H * 0.58), from: 'right' },
    documents: { x: -344, y: 234, anchor: [-363, 255], from: 'left' },
    heating: { x: 282, y: 22, anchor: iso(W, 1.7, 2.02), from: 'left' },
    outdoor: { x: 282, y: 96, anchor: iso((UX0 + UX1) / 2, (UY0 + UY1) / 2, UZ), from: 'left' },
    electrical: { x: 22, y: 272, anchor: iso(W, 4.8, 0.22), from: 'top' },
  }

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
  const pane = { ...detail, fill: '#fff', opacity: 0.78 }

  // Roof planes
  const eaveZ = H - E * SLOPE
  const frontRoof = poly([-leftO, D + E, eaveZ], [W + O, D + E, eaveZ], [W + O, D / 2, H + R], [-leftO, D / 2, H + R])
  const backRoof = poly([-leftO, -E, eaveZ], [W + O, -E, eaveZ], [W + O, D / 2, H + R], [-leftO, D / 2, H + R])

  const courseCount = p.roof_material === 'beaver_tail' ? 9 : 6
  const courses = !isFlat && p.roof_material !== 'corrugated'
    ? Array.from({ length: courseCount }, (_, i) => {
        const t = (i + 1) / (courseCount + 1)
        const y = D / 2 + t * (D / 2 + E)
        const z = H + R - t * (R + E * SLOPE)
        return line([-leftO, y, z], [W + O, y, z])
      })
    : []

  const corrugatedRibs = !isFlat && p.roof_material === 'corrugated'
    ? Array.from({ length: 18 }, (_, i) => {
        const x = -leftO + ((i + 0.5) / 18) * (W + O + leftO)
        return line([x, D / 2, H + R], [x, D + E, eaveZ])
      })
    : []

  // Non-overlapping roof feature slots
  const skylightSlots: [number, number, number, number][] = hasSkylights && !isFlat
    ? hasDormer
      ? [[0.7, 1.55, 4.75, 5.7]]
      : hasPv || hasSt
        ? [[1.15, 2.05, 4.55, 5.65], [2.5, 3.4, 4.55, 5.65]]
        : [[2.1, 3.15, 4.45, 5.65], [5.6, 6.65, 4.45, 5.65]]
    : []

  const stBounds: [number, number, number, number] = hasPv
    ? [4.45, 6.0, 4.15, 5.95]
    : [5.35, 7.9, 4.1, 5.95]
  const pvBounds: [number, number, number, number] = hasSt
    ? [6.35, 8.55, 3.9, 6.05]
    : [4.85, 8.45, 3.9, 6.05]
  const pvCols = hasSt ? 3 : 4
  const pvRows = 2

  // Windows on long facade (omit lower-right window if conservatory sits there; omit upper floor on 1-story)
  const frontWindows: [number, number, number, number][] = [
    [1.0, 2.4, 0.9, 1.9],
    ...(!hasConservatory ? [[6.2, 7.6, 0.9, 1.9] as [number, number, number, number]] : []),
    ...(stories === 2
      ? [
          [1.0, 2.4, 2.9, 3.75] as [number, number, number, number],
          [3.7, 5.1, 2.9, 3.75] as [number, number, number, number],
          [6.2, 7.6, 2.9, 3.75] as [number, number, number, number],
        ]
      : []),
  ]

  // Far-slope slots mirror the near ones across the ridge
  const farSkylightSlots: [number, number, number, number][] = hasFarSkylights
    ? hasFarDormer
      ? [[5.6, 6.65, 0.85, 2.05]]
      : [[2.1, 3.15, 0.85, 2.05], [5.6, 6.65, 0.85, 2.05]]
    : []

  return (
    <svg viewBox="-394 -202 872 534" className="h-auto w-full" role="group" aria-label="Schematic of the home, by area">
      <defs>
        <pattern id="zone-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="#F8FAFC" />
          <line x1="0" y1="0" x2="0" y2="7" stroke="#CBD5E1" strokeWidth="2" />
        </pattern>
      </defs>

      {/* ground */}
      {(() => {
        const gFront = D + (hasConservatory ? 1.55 : 1.0)
        // the plot reaches just past the neighbour's wall, without running off the bottom of the drawing
        const gRight = p.neighbour_distance ? Math.min(22.1 - gFront, NX1 + 0.12) : W + 3.8
        return (
          <>
            <polygon points={poly([-1.0, -0.6, 0], [gRight, -0.6, 0], [gRight, gFront, 0], [-1.0, gFront, 0])} fill="#EAF0F8" />
            <polygon points={poly([3.9, D, 0], [4.9, D, 0], [4.9, gFront, 0], [3.9, gFront, 0])} fill="#DCE5F2" />
          </>
        )
      })()}

      {/* roof, far side (pitched only) */}
      {!isFlat && (
        <g {...zone('roof')}>
          <polygon points={backRoof} {...look('roof')} />

          {/* skylights seen on the other side of the house */}
          {farSkylightSlots.map(([x0, x1, y0, y1], i) => (
            <polygon key={`fsky-${i}`} points={roofQuad(x0, x1, y0, y1, 0.03)} fill="#E0F2FE" stroke={fx('skylights').accentStroke ?? INK} strokeWidth={1} strokeDasharray={fx('skylights').strokeDash} opacity={0.92 * fx('skylights').opacity} pointerEvents="none" />
          ))}

          {/* dormer on the other side of the house: only its cheek and shed roof show over the ridge */}
          {hasFarDormer && (() => {
            const d = fx('dormer')
            const x0 = 2.45, x1 = 4.05, y0 = D - 4.25, y1 = D - 5.6
            const zBack = roofZ(y0)
            const zOuterBottom = roofZ(y1)
            const zOuterTop = Math.max(zOuterBottom + 0.65, zBack - 0.28)
            const strokeCol = d.accentStroke ?? INK
            return (
              <g opacity={d.opacity} pointerEvents="none">
                <polygon points={poly([x1, y0, zBack], [x1, y1, zOuterBottom], [x1, y1, zOuterTop])} fill="#F8FAFC" stroke={strokeCol} strokeWidth={1} strokeDasharray={d.strokeDash} opacity={0.92} />
                <polygon points={poly([x0 - 0.06, y0, zBack], [x1 + 0.06, y0, zBack], [x1 + 0.06, y1 - 0.08, zOuterTop], [x0 - 0.06, y1 - 0.08, zOuterTop])} fill="#CBD5E1" stroke={strokeCol} strokeWidth={1.1} strokeDasharray={d.strokeDash} />
              </g>
            )
          })()}
        </g>
      )}

      {/* walls */}
      <g {...zone('facade')}>
        <polygon points={poly(A(0, 0), A(W, 0), A(W, H), A(0, H))} {...look('facade')} />
        <polygon
          points={isFlat ? poly(B(D, 0), B(0, 0), B(0, H), B(D, H)) : poly(B(D, 0), B(0, 0), B(0, H), B(D / 2, H + R), B(D, H))}
          {...look('facade')}
        />

        {/* half-timbered (Fachwerk) framing for listed / historic homes */}
        {isHalfTimbered && (
          <g pointerEvents="none" stroke="#5C4033" strokeWidth={1.55} opacity={0.58}>
            {/* horizontal floor & eave beams */}
            <line {...line(A(0, G), A(W, G))} />
            <line {...line(A(0, H - 0.12), A(W, H - 0.12))} />
            <line {...line(B(0, G), B(D, G))} />
            <line {...line(B(0, H - 0.12), B(D, H - 0.12))} />
            {/* vertical posts on long facade */}
            {[0.2, 3.0, 5.7, 8.8].map((x) => <line key={`vp-${x}`} {...line(A(x, 0), A(x, H))} />)}
            {/* diagonal corner braces on long facade */}
            <line {...line(A(0.2, G), A(1.0, H - 0.12))} />
            <line {...line(A(3.0, G), A(2.35, H - 0.12))} />
            <line {...line(A(5.7, G), A(6.3, H - 0.12))} />
            <line {...line(A(8.8, G), A(8.0, H - 0.12))} />
            {/* diagonal braces on gable triangle */}
            {!isFlat && (
              <>
                <line {...line(B(D / 2, H), B(D / 2, H + R))} />
                <line {...line(B(1.4, H), B(D / 2, H + R * 0.58))} />
                <line {...line(B(D - 1.4, H), B(D / 2, H + R * 0.58))} />
              </>
            )}
          </g>
        )}

        {/* front door */}
        <polygon points={rectA(3.9, 4.9, 0, 1.9)} {...pane} />
        <circle cx={iso(...A(4.7, 0.95))[0]} cy={iso(...A(4.7, 0.95))[1]} r={1.4} fill={INK} opacity={0.5} />

        {/* windows */}
        {frontWindows.map(([x0, x1, z0, z1]) => (
          <g key={`${x0}-${z0}`}>
            <polygon points={rectA(x0, x1, z0, z1)} {...pane} />
            <line {...line(A((x0 + x1) / 2, z0), A((x0 + x1) / 2, z1))} {...detail} />
          </g>
        ))}

        {/* upper gable window + floor line (2-story homes) */}
        {stories === 2 && (
          <>
            <polygon points={rectB(2.55, 3.95, 2.95, 3.75)} {...pane} />
            <line {...line(B(3.25, 2.95), B(3.25, 3.75))} {...detail} />
            {!isHalfTimbered && <line {...line(B(0, G), B(D, G))} {...detail} strokeDasharray="3 3" />}
          </>
        )}

        {/* EV wallbox mounted beside the front entrance */}
        {hasWallbox && (
          <g pointerEvents="none">
            <polygon points={rectA(2.95, 3.55, 0.95, 1.62)} fill="#EFF6FF" stroke="#1E4FD8" strokeWidth={1.35} />
            <polygon points={rectA(3.08, 3.42, 1.25, 1.48)} fill="#1E4FD8" opacity={0.75} />
            {/* coiled cable loop hanging below wallbox */}
            <path
              d={`M${iso(...A(3.25, 0.95))[0].toFixed(1)} ${iso(...A(3.25, 0.95))[1].toFixed(1)} q 5 11 -4 14 q -9 2 -5 -9`}
              fill="none"
              stroke="#1E4FD8"
              strokeWidth={1.3}
              strokeLinecap="round"
            />
          </g>
        )}

        {/* glass conservatory attached to the front-right facade */}
        {hasConservatory && (
          <g pointerEvents="none">
            {/* glass side & front walls */}
            <polygon points={poly([5.4, D + 1.35, 0], [8.5, D + 1.35, 0], [8.5, D + 1.35, 1.75], [5.4, D + 1.35, 1.75])} fill="#E0F2FE" fillOpacity={0.78} stroke="#0369A1" strokeWidth={1.1} />
            <polygon points={poly([8.5, D, 0], [8.5, D + 1.35, 0], [8.5, D + 1.35, 1.75], [8.5, D, 2.3])} fill="#BAE6FD" fillOpacity={0.68} stroke="#0369A1" strokeWidth={1.1} />
            {/* sloped glass roof */}
            <polygon points={poly([5.4, D, 2.3], [8.5, D, 2.3], [8.5, D + 1.35, 1.75], [5.4, D + 1.35, 1.75])} fill="#F0F9FF" fillOpacity={0.85} stroke="#0369A1" strokeWidth={1.1} />
            {[6.43, 7.46].map((x) => (
              <g key={`cm-${x}`} stroke="#0369A1" strokeWidth={0.85} opacity={0.65}>
                <line {...line([x, D + 1.35, 0], [x, D + 1.35, 1.75])} />
                <line {...line([x, D, 2.3], [x, D + 1.35, 1.75])} />
              </g>
            ))}
          </g>
        )}
      </g>

      {/* roof, near side (or flat roof deck + parapet) */}
      <g {...zone('roof')}>
        {isFlat ? (
          <>
            {/* raised parapet outer faces */}
            <polygon points={poly([0, D, H], [W, D, H], [W, D, H + PARAPET], [0, D, H + PARAPET])} {...look('roof')} />
            <polygon points={poly([W, D, H], [W, 0, H], [W, 0, H + PARAPET], [W, D, H + PARAPET])} {...look('roof')} />
            {/* flat gravel roof surface */}
            <polygon points={poly([0, 0, H + PARAPET], [W, 0, H + PARAPET], [W, D, H + PARAPET], [0, D, H + PARAPET])} {...look('roof')} />
            <polygon points={poly([0.35, 0.35, H + PARAPET], [W - 0.35, 0.35, H + PARAPET], [W - 0.35, D - 0.35, H + PARAPET], [0.35, D - 0.35, H + PARAPET])} {...detail} opacity={0.35} />
            {/* gravel texture + roof hatch + vent pipe */}
            {[[1.6, 1.8], [3.4, 2.4], [5.2, 1.4], [6.8, 3.2], [2.4, 4.8], [4.6, 4.9], [7.2, 5.1]].map(([gx, gy]) => {
              const [cx, cy] = iso(gx, gy, H + PARAPET)
              return <circle key={`${gx}-${gy}`} cx={cx} cy={cy} r={1.1} fill={INK} opacity={0.28} pointerEvents="none" />
            })}
            <polygon points={poly([2.2, 2.0, H + PARAPET], [3.5, 2.0, H + PARAPET], [3.5, 3.1, H + PARAPET], [2.2, 3.1, H + PARAPET])} {...pane} />
            <line {...line([6.8, 2.0, H + PARAPET], [6.8, 2.0, H + PARAPET + 0.55])} stroke={INK} strokeWidth={2} opacity={0.55} pointerEvents="none" />
          </>
        ) : (
          <>
            <polygon points={frontRoof} {...look('roof')} />
            {courses.map((c, i) => <line key={`c-${i}`} {...c} {...detail} opacity={p.roof_material === 'beaver_tail' ? 0.36 : 0.3} />)}
            {corrugatedRibs.map((c, i) => <line key={`rib-${i}`} {...c} {...detail} strokeWidth={1.15} opacity={0.42} />)}
          </>
        )}

        {/* chimney near ridge */}
        {hasChimney && (
          <g pointerEvents="none">
            {(() => {
              const x0 = 1.05, x1 = 1.75, y0 = 2.9, y1 = 3.55
              const zBase = isFlat ? H + PARAPET : H + R - 0.15
              const zTop = zBase + 0.9
              return (
                <>
                  <polygon points={poly([x0, y1, zBase], [x1, y1, zBase], [x1, y1, zTop], [x0, y1, zTop])} fill="#E2E8F0" stroke={INK} strokeWidth={1} opacity={0.92} />
                  <polygon points={poly([x1, y0, zBase], [x1, y1, zBase], [x1, y1, zTop], [x1, y0, zTop])} fill="#CBD5E1" stroke={INK} strokeWidth={1} opacity={0.92} />
                  <polygon points={poly([x0 - 0.06, y0 - 0.06, zTop], [x1 + 0.06, y0 - 0.06, zTop], [x1 + 0.06, y1 + 0.06, zTop], [x0 - 0.06, y1 + 0.06, zTop])} fill="#94A3B8" stroke={INK} strokeWidth={1} />
                </>
              )
            })()}
          </g>
        )}

        {/* dormer projecting from the front slope */}
        {hasDormer && (
          <g opacity={fx('dormer').opacity} pointerEvents="none">
            {(() => {
              const d = fx('dormer')
              const x0 = 2.45, x1 = 4.05, y0 = 4.25, y1 = 5.6
              const zBack = roofZ(y0)
              const zFrontBottom = roofZ(y1)
              const zFrontTop = Math.max(zFrontBottom + 0.65, zBack - 0.28)
              const strokeCol = d.accentStroke ?? INK
              return (
                <>
                  {/* dormer right cheek */}
                  <polygon points={poly([x1, y0, zBack], [x1, y1, zFrontBottom], [x1, y1, zFrontTop], [x1, y0, zBack])} fill="#F8FAFC" stroke={strokeCol} strokeWidth={1} strokeDasharray={d.strokeDash} opacity={0.92} />
                  {/* dormer front face + window */}
                  <polygon points={poly([x0, y1, zFrontBottom], [x1, y1, zFrontBottom], [x1, y1, zFrontTop], [x0, y1, zFrontTop])} fill="#FFFFFF" stroke={strokeCol} strokeWidth={1.1} strokeDasharray={d.strokeDash} />
                  <polygon points={poly([x0 + 0.24, y1, zFrontBottom + 0.14], [x1 - 0.24, y1, zFrontBottom + 0.14], [x1 - 0.24, y1, zFrontTop - 0.14], [x0 + 0.24, y1, zFrontTop - 0.14])} fill="#E0F2FE" stroke={strokeCol} strokeWidth={0.85} strokeDasharray={d.strokeDash} />
                  <line {...line([(x0 + x1) / 2, y1, zFrontBottom + 0.14], [(x0 + x1) / 2, y1, zFrontTop - 0.14])} {...detail} />
                  {/* dormer shed roof */}
                  <polygon points={poly([x0 - 0.06, y0, zBack], [x1 + 0.06, y0, zBack], [x1 + 0.06, y1 + 0.08, zFrontTop], [x0 - 0.06, y1 + 0.08, zFrontTop])} fill="#CBD5E1" stroke={strokeCol} strokeWidth={1.1} strokeDasharray={d.strokeDash} />
                </>
              )
            })()}
          </g>
        )}

        {/* flush skylights in the roof plane */}
        {skylightSlots.map(([x0, x1, y0, y1], i) => (
          <g key={`sky-${i}`} opacity={fx('skylights').opacity} pointerEvents="none">
            <polygon points={roofQuad(x0, x1, y0, y1, 0.03)} fill="#E0F2FE" stroke={fx('skylights').accentStroke ?? INK} strokeWidth={1.1} strokeDasharray={fx('skylights').strokeDash} opacity={0.92} />
            <line {...line(roofPt(x0, (y0 + y1) / 2, 0.04), roofPt(x1, (y0 + y1) / 2, 0.04))} stroke={INK} strokeWidth={0.75} opacity={0.45} />
          </g>
        ))}

        {/* solar thermal collectors (glazed panels + copper header pipe) */}
        {hasSt && (
          <g opacity={fx('solar_thermal').opacity} pointerEvents="none">
            {(() => {
              const st = fx('solar_thermal')
              const [x0, x1, y0, y1] = stBounds
              const wanted = Math.max(1, Math.min(4, p.solar_thermal_count ?? 2))
              const count = hasPv ? Math.min(2, wanted) : wanted
              const gap = 0.12
              const maxTotalW = x1 - x0
              const pw = Math.min(0.95, (maxTotalW - gap * (count - 1)) / count)
              const totalW = count * pw + (count - 1) * gap
              const startX = (x0 + x1 - totalW) / 2
              const endX = startX + totalW
              return (
                <>
                  {/* copper header pipe along the bottom rail */}
                  <line {...line(roofPt(startX - 0.05, y1 + 0.08, 0.05), roofPt(endX + 0.05, y1 + 0.08, 0.05))} stroke="#B45309" strokeWidth={1.7} opacity={0.85} />
                  {Array.from({ length: count }, (_, idx) => {
                    const px0 = startX + idx * (pw + gap)
                    const px1 = px0 + pw
                    return (
                      <g key={`st-${idx}`}>
                        <polygon points={roofQuad(px0, px1, y0, y1, 0.06)} fill={st.isSaidOnly ? '#64748B' : '#334155'} stroke="#E2E8F0" strokeWidth={1.3} opacity={0.92} />
                        {/* subtle diagonal glass reflection band */}
                        <polygon
                          points={poly(
                            roofPt(px0 + pw * 0.14, y0 + 0.25, 0.07),
                            roofPt(px0 + pw * 0.42, y0 + 0.25, 0.07),
                            roofPt(px0 + pw * 0.24, y1 - 0.3, 0.07),
                            roofPt(px0 + pw * 0.08, y1 - 0.3, 0.07),
                          )}
                          fill="#FFFFFF"
                          opacity={0.18}
                        />
                      </g>
                    )
                  })}
                  {/* single clean conflict outline around the whole collector array */}
                  {st.isConflict && (
                    <polygon points={roofQuad(startX - 0.1, endX + 0.1, y0 - 0.1, y1 + 0.14, 0.08)} fill="none" stroke="#E11D48" strokeWidth={1.8} strokeDasharray="4 3" />
                  )}
                </>
              )
            })()}
          </g>
        )}

        {/* existing PV module array (blue/navy cell grid) */}
        {hasPv && (
          <g opacity={fx('pv').opacity} pointerEvents="none">
            {(() => {
              const pv = fx('pv')
              const [x0, x1, y0, y1] = pvBounds
              const dx = (x1 - x0) / pvCols
              const dy = (y1 - y0) / pvRows
              return (
                <>
                  <polygon points={roofQuad(x0, x1, y0, y1, 0.06)} fill={pv.isSaidOnly ? '#3B82F6' : '#1E3A8A'} stroke={pv.isConflict ? '#E11D48' : '#BFDBFE'} strokeWidth={pv.isConflict ? 1.8 : 1.1} strokeDasharray={pv.strokeDash} opacity={pv.isSaidOnly ? 0.55 : 0.88} />
                  {Array.from({ length: pvCols - 1 }, (_, i) => (
                    <line key={`pvc-${i}`} {...line(roofPt(x0 + (i + 1) * dx, y0, 0.07), roofPt(x0 + (i + 1) * dx, y1, 0.07))} stroke="#93C5FD" strokeWidth={0.85} opacity={0.75} />
                  ))}
                  {Array.from({ length: pvRows - 1 }, (_, i) => (
                    <line key={`pvr-${i}`} {...line(roofPt(x0, y0 + (i + 1) * dy, 0.07), roofPt(x1, y0 + (i + 1) * dy, 0.07))} stroke="#93C5FD" strokeWidth={0.85} opacity={0.75} />
                  ))}
                </>
              )
            })()}
          </g>
        )}

        {/* satellite dish near right eave */}
        {hasDish && (
          <g pointerEvents="none">
            {(() => {
              const [bx, by2] = iso(...roofPt(8.25, 6.1, 0.04))
              const [tx, ty] = iso(...roofPt(8.25, 6.1, 0.55))
              return (
                <>
                  <line x1={bx} y1={by2} x2={tx} y2={ty} stroke={INK} strokeWidth={1.4} opacity={0.7} />
                  <ellipse cx={tx + 2} cy={ty - 3} rx={7} ry={4.5} transform={`rotate(-28 ${tx + 2} ${ty - 3})`} fill="#F8FAFC" stroke={INK} strokeWidth={1.1} />
                </>
              )
            })()}
          </g>
        )}
      </g>

      {/* heating room, seen through the gable end */}
      <g {...zone('heating')}>
        <polygon points={rectB(0.45, 2.95, 0.2, 2.05)} {...look('heating')} />
        {p.heating_type === 'oil' ? (
          <>
            {/* floor-standing oil boiler + flue */}
            <polygon points={rectB(0.65, 1.4, 0.28, 1.55)} {...pane} />
            <polygon points={rectB(0.82, 1.22, 0.65, 1.05)} fill="#FB923C" stroke={INK} strokeWidth={0.8} opacity={0.75} pointerEvents="none" />
            <line {...line(B(1.02, 1.55), B(1.02, 2.05))} {...detail} />
            {/* twin oil storage tanks */}
            <polygon points={rectB(1.65, 2.15, 0.3, 1.65)} {...pane} />
            <polygon points={rectB(2.25, 2.75, 0.3, 1.65)} {...pane} />
            {[0.7, 1.2].map((z) => (
              <g key={`ot-${z}`}>
                <line {...line(B(1.65, z), B(2.15, z))} {...detail} />
                <line {...line(B(2.25, z), B(2.75, z))} {...detail} />
              </g>
            ))}
          </>
        ) : (
          <>
            {p.heating_type === 'floor_boiler' ? (
              <>
                {/* floor-standing boiler resting on floor */}
                <polygon points={rectB(0.68, 1.56, 0.28, 1.68)} {...pane} />
                <polygon points={rectB(0.84, 1.4, 0.52, 0.96)} {...detail} />
                <polygon points={ring(B, 1.12, 1.32, 0.14)} {...detail} />
                <line {...line(B(1.12, 1.68), B(1.12, 2.05))} {...detail} />
              </>
            ) : (
              <>
                {/* compact wall-hung gas boiler */}
                <polygon points={rectB(0.75, 1.5, 0.85, 1.82)} {...pane} />
                <polygon points={ring(B, 1.12, 1.45, 0.16)} {...detail} />
                <line {...line(B(1.12, 1.82), B(1.12, 2.05))} {...detail} />
                <line {...line(B(0.95, 0.85), B(0.95, 0.32))} {...detail} />
                <line {...line(B(1.28, 0.85), B(1.28, 0.32))} {...detail} />
              </>
            )}

            {/* hot water storage cylinder OR empty dashed outline when missing */}
            {p.has_hot_water_tank ? (
              <>
                <polygon points={rectB(1.85, 2.65, 0.3, 1.8)} {...pane} />
                <line {...line(B(1.85, 1.45), B(2.65, 1.45))} {...detail} />
                <line {...line(B(1.85, 0.65), B(2.65, 0.65))} {...detail} />
              </>
            ) : (
              <g pointerEvents="none">
                <polygon
                  points={rectB(1.88, 2.62, 0.35, 1.72)}
                  fill={fx('hot_water_tank').isConflict ? '#FFE4E6' : 'none'}
                  fillOpacity={0.55}
                  stroke={fx('hot_water_tank').isConflict ? '#E11D48' : INK}
                  strokeWidth={fx('hot_water_tank').isConflict ? 1.4 : 1}
                  strokeDasharray="3 2.5"
                  opacity={fx('hot_water_tank').isConflict ? 0.95 : 0.35}
                />
                <line {...line(B(2.02, 0.78), B(2.48, 1.32))} stroke={fx('hot_water_tank').isConflict ? '#E11D48' : '#D97706'} strokeWidth={1.3} opacity={0.8} />
                <line {...line(B(2.48, 0.78), B(2.02, 1.32))} stroke={fx('hot_water_tank').isConflict ? '#E11D48' : '#D97706'} strokeWidth={1.3} opacity={0.8} />
              </g>
            )}
          </>
        )}
      </g>

      {/* meter cabinet, seen through the gable end */}
      <g {...zone('electrical')}>
        <polygon points={rectB(3.55, 6.05, 0.2, 2.05)} {...look('electrical')} />
        {p.meter_style === 'old' ? (
          <>
            {/* vintage wooden panel with Ferraris wheel meter + round screw-in fuses */}
            <polygon
              points={rectB(3.95, 5.65, 0.48, 1.82)}
              fill="#F3E8D2"
              stroke={fx('meter_style').isConflict ? '#E11D48' : '#785A3A'}
              strokeWidth={fx('meter_style').isConflict ? 1.6 : 1.15}
              strokeDasharray={fx('meter_style').strokeDash}
              opacity={0.92}
              pointerEvents="none"
            />
            <polygon points={rectB(4.12, 4.82, 1.05, 1.68)} {...pane} />
            {/* Ferraris rotating disc + dial slot */}
            <polygon points={ring(B, 4.47, 1.36, 0.19)} {...detail} />
            <line {...line(B(4.32, 1.36), B(4.62, 1.36))} stroke={INK} strokeWidth={1.3} opacity={0.65} pointerEvents="none" />
            {/* four round screw-in porcelain fuses */}
            {[[5.12, 1.48], [5.44, 1.48], [5.12, 1.08], [5.44, 1.08]].map(([fy, fz]) => (
              <polygon key={`fuse-${fy}-${fz}`} points={ring(B, fy, fz, 0.11)} fill="#fff" stroke="#B45309" strokeWidth={1.1} pointerEvents="none" />
            ))}
          </>
        ) : (
          <>
            {/* modern white cabinet with digital LCD meter + DIN-rail breakers */}
            <polygon points={rectB(4.0, 5.6, 0.5, 1.8)} {...pane} />
            <polygon points={rectB(4.15, 4.82, 1.1, 1.65)} {...detail} />
            {/* digital LCD display */}
            <polygon points={rectB(4.24, 4.73, 1.34, 1.54)} fill="#DBEAFE" stroke="#1E4FD8" strokeWidth={0.85} pointerEvents="none" />
            {[4.95, 5.12, 5.29].map((y) => <polygon key={y} points={rectB(y, y + 0.12, 1.2, 1.6)} {...detail} />)}
            {[4.2, 4.4, 4.6, 4.8, 5.0, 5.2].map((y) => <polygon key={y} points={rectB(y, y + 0.13, 0.65, 0.95)} {...detail} />)}
          </>
        )}
      </g>

      {/* outdoor unit */}
      <g {...zone('outdoor')}>
        <line {...line([W, 2.9, 0.4], [UX0, 2.9, 0.4])} stroke={INK} strokeWidth={1.2} opacity={0.5} />
        <polygon points={poly([UX0, UY0, UZ], [UX1, UY0, UZ], [UX1, UY1, UZ], [UX0, UY1, UZ])} {...look('outdoor')} />
        <polygon points={poly([UX0, UY1, 0], [UX1, UY1, 0], [UX1, UY1, UZ], [UX0, UY1, UZ])} {...look('outdoor')} />
        <polygon points={poly([UX1, UY0, 0], [UX1, UY1, 0], [UX1, UY1, UZ], [UX1, UY0, UZ])} {...look('outdoor')} />
        <polygon points={ring((u, v) => [u, UY1, v], (UX0 + UX1) / 2, UZ / 2, 0.42)} {...pane} />
        <polygon points={ring((u, v) => [u, UY1, v], (UX0 + UX1) / 2, UZ / 2, 0.1)} {...detail} />
        {[0.3, 0.55, 0.8].map((z) => <line key={z} {...line([UX1, UY0 + 0.2, z], [UX1, UY1 - 0.2, z])} {...detail} />)}

        {/* isometric neighbouring building wall + blueprint distance metric */}
        {p.neighbour_distance && (() => {
          const distFx = fx('close_neighbour')
          const tight = isTightDistance(p.neighbour_distance, p.close_neighbour)
          const isConflict = distFx.isConflict

          const accent = isConflict ? '#E11D48' : tight ? '#D97706' : '#64748B'
          const dotCol = isConflict ? '#E11D48' : tight ? '#D97706' : '#059669'
          const washFill = isConflict ? '#FFE4E6' : tight ? '#FEF3C7' : '#CBD5E1'
          const washOpacity = isConflict || tight ? 0.72 : 0.22
          const pillFill = isConflict ? '#FFE4E6' : tight ? '#FEF3C7' : '#FFFFFF'
          const pillStroke = isConflict ? '#E11D48' : tight ? '#D97706' : '#CBD5E1'
          const pillInk = isConflict ? '#BE123C' : tight ? '#B45309' : INK

          const xWall = NX0
          const y0 = UY0
          const y1 = UY1
          const wallStroke = '#94A3B8'

          // Architectural dimension line along the front of the clearance gap
          const yDim = 4.02
          const [sx, sy] = iso(UX1, yDim, 0)
          const [ex, ey] = iso(xWall, yDim, 0)
          const mx = (sx + ex) / 2
          const my = (sy + ey) / 2
          // Unit vector along isometric +x axis (30 deg) for crisp CAD arrowheads
          const ux = CX
          const uy = 0.5
          const vx = -0.5
          const vy = CX
          const arrowS = `${sx.toFixed(1)},${sy.toFixed(1)} ${(sx + 5.2 * ux + 2.6 * vx).toFixed(1)},${(sy + 5.2 * uy + 2.6 * vy).toFixed(1)} ${(sx + 5.2 * ux - 2.6 * vx).toFixed(1)},${(sy + 5.2 * uy - 2.6 * vy).toFixed(1)}`
          const arrowE = `${ex.toFixed(1)},${ey.toFixed(1)} ${(ex - 5.2 * ux + 2.6 * vx).toFixed(1)},${(ey - 5.2 * uy + 2.6 * vy).toFixed(1)} ${(ex - 5.2 * ux - 2.6 * vx).toFixed(1)},${(ey - 5.2 * uy - 2.6 * vy).toFixed(1)}`

          const labelText = p.neighbour_distance
          const pillW = Math.max(54, Math.round(labelText.length * 6.2 + 24))
          const pillH = 21
          const pillX = Math.max(218, Math.round(mx - pillW / 2))
          const pillY = 284
          const tickX = Math.max(pillX + 12, Math.min(pillX + pillW - 12, mx))

          return (
            <g pointerEvents="none" opacity={distFx.opacity}>
              <title>
                {`Distance to neighbouring building: ${labelText}${tight ? ' (under 5 m setback)' : ''}`}
              </title>

              {/* clearance strip on the ground between outdoor unit and neighbour wall */}
              <polygon
                points={poly([UX1 + 0.04, y0, 0], [xWall, y0, 0], [xWall, y1, 0], [UX1 + 0.04, y1, 0])}
                fill={washFill}
                fillOpacity={washOpacity}
              />

              {/* crisp cast ground shadow along the base of the neighbour wall */}
              <polygon
                points={poly([xWall - 0.24, y0, 0], [xWall, y0, 0], [xWall, y1, 0], [xWall - 0.24, y1, 0])}
                fill="#94A3B8"
                fillOpacity={0.2}
              />

              {/* neighbouring wall as one solid slab in true projection: the three faces the viewer sees */}
              <polygon
                points={poly([NX1, NY0, 0], [NX1, NY1, 0], [NX1, NY1, NH], [NX1, NY0, NH])}
                fill="#E2E8F0"
                stroke={wallStroke}
                strokeWidth={1.1}
                strokeLinejoin="round"
              />
              <polygon
                points={poly([NX0, NY1, 0], [NX1, NY1, 0], [NX1, NY1, NH], [NX0, NY1, NH])}
                fill="#F1F5F9"
                stroke={wallStroke}
                strokeWidth={1.1}
                strokeLinejoin="round"
              />
              <polygon
                points={poly([NX0, NY0, NH], [NX1, NY0, NH], [NX1, NY1, NH], [NX0, NY1, NH])}
                fill="#CBD5E1"
                stroke={wallStroke}
                strokeWidth={1.1}
                strokeLinejoin="round"
              />
              {/* masonry courses along the outer face */}
              {[0.36, 0.72, 1.08].map((z) => (
                <line key={`nb-${z}`} {...line([NX1, NY0, z], [NX1, NY1, z])} stroke={wallStroke} strokeWidth={0.75} opacity={0.5} />
              ))}

              {/* architectural extension lines from outdoor unit corner and neighbour wall corner */}
              <line {...line([UX1, y1 + 0.06, 0], [UX1, yDim + 0.14, 0])} stroke={accent} strokeWidth={0.95} opacity={0.55} />
              <line {...line([xWall, y1 + 0.06, 0], [xWall, yDim + 0.14, 0])} stroke={accent} strokeWidth={0.95} opacity={0.55} />

              {/* isometric double-ended dimension arrow */}
              <line x1={sx + 3 * ux} y1={sy + 3 * uy} x2={ex - 3 * ux} y2={ey - 3 * uy} stroke={accent} strokeWidth={1.3} strokeDasharray={distFx.strokeDash} />
              <polygon points={arrowS} fill={accent} />
              <polygon points={arrowE} fill={accent} />

              {/* short leader + clean metric pill matching the schematic's card/chip style */}
              <line x1={mx} y1={my + 1.5} x2={tickX} y2={pillY} stroke={accent} strokeWidth={0.95} opacity={0.55} />
              <rect x={pillX} y={pillY} width={pillW} height={pillH} rx={10.5} fill={pillFill} stroke={pillStroke} strokeWidth={isConflict || tight ? 1.15 : 1} />
              <circle cx={pillX + 10.5} cy={pillY + pillH / 2} r={2.8} fill={dotCol} />
              <text x={pillX + 17.5} y={pillY + 14} fontSize={10} fontWeight={700} fill={pillInk}>
                {labelText}
              </text>
            </g>
          )
        })()}
      </g>

      {/* paperwork: not a place on the house, so it sits beside it */}
      <g {...zone('documents')}>
        <path d="M-380 234 h22 l10 10 v32 h-32 Z" {...look('documents')} />
        <path d="M-358 234 v10 h10" {...detail} />
        {[252, 259, 266].map((y) => <line key={y} x1={-374} y1={y} x2={-354} y2={y} {...detail} />)}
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
