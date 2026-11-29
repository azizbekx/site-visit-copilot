export type Status = 'filled' | 'missing' | 'conflict' | 'needs_human' | 'corrected' | 'skipped'

export interface Evidence {
  type: 'photo' | 'transcript' | 'human' | 'rule'
  photo_id?: string | null
  segment?: number | null
  quote?: string | null
  note?: string | null
  verified: boolean
  box_2d?: number[] | null
}
export interface Candidate { source: 'photo' | 'transcript'; values: string[]; confidence: number }
export interface ItemAnswer {
  item_id: string
  type: string
  value: string | string[] | null
  status: Status
  confidence: number | null
  evidence: Evidence[]
  candidates: Candidate[]
  note: string | null
  locked: boolean
  elsewhere?: string[] // photos that show a different part of the house, left out of this item
}
export interface Flag {
  code: string
  level: 'high' | 'medium' | 'low'
  text: string
  advice: string | null
  impact?: string | null
  item_id: string | null
  evidence: Evidence[]
}
export interface PhotoReading {
  photo_id: string
  description: string
  slots: string[]
  quality: { usable: boolean; issues: string[]; box_2d?: number[] | null }
  observations: { item_id: string; values: string[]; confidence: number; evidence: Evidence }[]
  findings: { code: string; confidence: number; detail: string; box_2d?: number[] | null }[]
  error: string | null
}
export interface TranscriptStatement {
  item_id: string
  values: string[]
  confidence: number
  evidence: Evidence
}
export interface Step { name: string; ms: number; detail: string }
export interface Result {
  visit_id: string
  provider: string
  created_at: string
  items: Record<string, ItemAnswer>
  flags: Flag[]
  photos: PhotoReading[]
  transcript: { statements: TranscriptStatement[]; findings?: { code: string; detail?: string; evidence?: Evidence | null }[]; error: string | null }
  trace: Step[]
}
export interface Photo { id: string; url: string; added_later: boolean }
export interface Segment { idx: number; speaker: string; start: string | null; text: string }
export interface Visit { id: string; title: string; description: string; kind: 'test' | 'upload'; checklist: string; photos: Photo[]; transcript: Segment[]; audio_url?: string | null; traps: { label: string }[] }
export interface ScoreRow { kind: string; ref: string; label: string; expected: unknown; got: unknown; ok: boolean }
export interface Score { visit_id: string; title: string; provider: string; passed: number; total: number; rows: ScoreRow[]; photos_present: number }
export type ZoneId = 'roof' | 'facade' | 'electrical' | 'heating' | 'outdoor' | 'documents'
export type ZoneState = 'ok' | 'conflict' | 'review' | 'missing' | 'empty'
export type Stage = 'new' | 'decide' | 'gaps' | 'waiting' | 'ready' | 'done'
export interface ZoneHazard { code: string; level: Flag['level']; text: string }
export interface ZoneReport {
  id: ZoneId; label: string; state: ZoneState
  ok: number; conflict: number; review: number; missing: number
  hazards: ZoneHazard[]; items: string[]
}
export interface CardIssue { tone: 'hazard' | 'conflict' | 'review' | 'missing' | 'note' | 'ok' | 'muted'; text: string }
export type FeatureSource = 'photo' | 'transcript' | 'conflict'
export interface HouseTrait { label: string; source: FeatureSource; detail?: string }
export interface HouseProfile {
  derived: boolean
  roof_type: 'gable' | 'flat'
  roof_pitch: number
  roof_material: 'tiles' | 'beaver_tail' | 'corrugated' | 'flat_gravel'
  roof_features: ('pv' | 'solar_thermal' | 'chimney' | 'skylights' | 'dormer' | 'satellite_dish' | 'damage')[]
  /** set when PV and solar thermal are two readings of one disputed array: the kind a photo shows */
  solar_array?: 'pv' | 'solar_thermal' | null
  /** roof features photographed on the slope without the solar array */
  roof_far_side?: ('dormer' | 'skylights')[]
  solar_thermal_count?: number
  building_style: 'standard' | 'half_timbered' | 'terraced'
  stories: 1 | 2
  facade_features: ('wallbox' | 'conservatory' | 'shading_tree')[]
  heating_type: 'gas_wall' | 'floor_boiler' | 'oil'
  has_hot_water_tank: boolean
  meter_style: 'modern' | 'old'
  close_neighbour: boolean
  neighbour_distance?: string | null
  feature_sources?: Record<string, FeatureSource>
  feature_notes?: Record<string, string>
  trait_items?: HouseTrait[]
  traits: string[]
}
interface OverviewBase {
  stage: Stage; progress: { verified: number; tracked: number }; issues: CardIssue[]; open_requests: number
  house?: HouseProfile
  customer: string; customer_email?: string | null; subtitle: string; added_at: string | null; analysed_at: string | null
}
export interface Overview extends OverviewBase { zones: ZoneReport[] }
export interface Payload {
  visit: Visit; result: Result | null; score: Score | null; checklist: Checklist
  overview: Overview; item_zones: Record<string, ZoneId>
  /** Rough euro ranges per hazard code and for one extra site visit; the single source is copilot/flags.py. */
  risk_estimates?: RiskEstimates
}
export interface RiskEstimates { hazards: Record<string, [number, number]>; second_visit: [number, number] }
export interface VisitSummary extends OverviewBase {
  zones: { id: ZoneId; label: string; state: ZoneState; hazard: Flag['level'] | null }[]
  source_id: string | null
  id: string; title: string; description: string; kind: 'test' | 'upload'; photos: number; segments: number; traps: number
  has_audio?: boolean
  checklist: string; has_result: boolean; provider: string | null; status_counts: Record<string, number>; high_flags: number
}
export interface Item { id: string; type: string; label: string; options: string[]; required: boolean; hint: string | null; computed: string | null; description: string | null; group: string | null }
export interface Checklist {
  id: string; title: string; name: string
  blocks: {
    id: string; title: string; color?: string | null; bg_color?: string | null
    segments: { id: string; title: string; color?: string | null; bg_color?: string | null; items: Item[] }[]
  }[]
}
export interface ChecklistMeta { name: string; id: string; title: string; items: number; photo_slots: number; custom: boolean }
export interface RequestSlotInput {
  item_id: string
  label: string
  kind: 'photo' | 'info'
  item_type?: string
  options?: string[]
  zone_label?: string
}
export interface RequestItemState {
  item_id: string
  label: string
  kind: 'photo' | 'info'
  item_type: string
  options: string[]
  zone_label?: string | null
  status: 'pending' | 'uploaded' | 'answered'
  photo_id?: string | null
  answer?: string | string[] | null
}
export interface PhotoRequest {
  token: string; visit_id: string; visit_title: string; item_id: string; slot_label: string
  items?: RequestItemState[]
  custom_note?: string | null
  status: 'pending' | 'uploaded'; photo_id: string | null; url: string; lan_url: string; message: string
  /** Email draft of the same request; absent on requests saved before email was added. */
  email_subject?: string; email_body?: string
}
export interface GuidanceSource { title: string; url: string; domain: string; snippet: string }
export interface GuidanceResult {
  code: string | null
  topic: string
  query: string
  answer: string | null
  sources: GuidanceSource[]
  cached: boolean
  fetched_at: string
  provider: string
}
export interface AppStatus { default_provider: string; gemini: boolean; gradium: boolean; tavily: boolean; clickhouse: boolean; vonage: boolean }
export interface EvalSummary {
  provider: string; model: string | null; created_at: string; passed: number; total: number
  by_kind: Record<string, { passed: number; total: number }>
  by_field: Record<string, { passed: number; total: number; misses: { visit_id: string; expected: unknown; got: unknown }[] }>
  visits: Score[]
}
export type StreamEvent =
  | { type: 'start'; total_photos: number; todo_photos: number; segments: number; provider: string }
  | { type: 'photo'; reused: boolean; ms?: number; photo: PhotoReading }
  | { type: 'transcript'; reused: boolean; statements: number; findings?: number; ms: number; detail?: string }
  | { type: 'reconcile'; flags: number; conflicts: number; filled: number }
  | { type: 'complete'; payload: Payload }
  | { type: 'error'; message: string }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    let detail = res.statusText
    try { detail = (await res.json()).detail ?? detail } catch { /* not json */ }
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail))
  }
  return res.json()
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  status: () => call<AppStatus>('/api/status'),
  labels: () => call<Record<string, string>>('/api/labels'),
  checklists: () => call<ChecklistMeta[]>('/api/checklists'),
  uploadChecklist: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return call<ChecklistMeta>('/api/checklists', { method: 'POST', body: fd })
  },
  visits: () => call<VisitSummary[]>('/api/visits'),
  visit: (id: string) => call<Payload>(`/api/visits/${id}`),
  run: (id: string, fresh = false) => call<Payload>(`/api/visits/${id}/run?fresh=${fresh}`, { method: 'POST' }),
  runStream: async (id: string, fresh: boolean, onEvent: (ev: StreamEvent) => void): Promise<Payload> => {
    const res = await fetch(`/api/visits/${id}/run/stream?fresh=${fresh}`, { method: 'POST' })
    if (!res.ok || !res.body) {
      let detail = res.statusText
      try { detail = (await res.json()).detail ?? detail } catch { /* not json */ }
      throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail))
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let finalPayload: Payload | null = null
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() ?? ''
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((l) => l.startsWith('data: '))
        if (!line) continue
        const ev = JSON.parse(line.slice(6)) as StreamEvent
        onEvent(ev)
        if (ev.type === 'error') throw new Error(ev.message)
        if (ev.type === 'complete') finalPayload = ev.payload
      }
    }
    if (!finalPayload) throw new Error('Stream ended before completion')
    return finalPayload
  },
  copy: (id: string, without: string[] = []) => call<Payload>(`/api/visits/${id}/copy`, json('POST', { without_photos: without })),
  correct: (id: string, item: string, value: string | string[] | null) => call<Payload>(`/api/visits/${id}/items/${item}`, json('PATCH', { value })),
  unlock: (id: string, item: string) => call<Payload>(`/api/visits/${id}/items/${item}/lock`, { method: 'DELETE' }),
  addNote: (id: string, text: string) => call<Payload>(`/api/visits/${id}/notes`, json('POST', { text })),
  remove: (id: string) => call<{ deleted: string }>(`/api/visits/${id}`, { method: 'DELETE' }),
  markDone: (id: string) => call<{ id: string; stage: Stage }>(`/api/visits/${id}/done`, { method: 'POST' }),
  reopen: (id: string) => call<{ id: string; stage: Stage }>(`/api/visits/${id}/done`, { method: 'DELETE' }),
  addPhotos: (id: string, files: File[]) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    return call<Payload>(`/api/visits/${id}/photos`, { method: 'POST', body: fd })
  },
  create: (title: string, transcript: string, files: File[], checklist?: string, audio?: File | null) => {
    const fd = new FormData()
    fd.append('title', title)
    fd.append('transcript', transcript)
    if (checklist) fd.append('checklist', checklist)
    files.forEach((f) => fd.append('files', f))
    if (audio) fd.append('audio', audio, audio.name)
    return call<Payload>('/api/visits', { method: 'POST', body: fd })
  },
  requestPhoto: (visitId: string, item_id: string, slot_label: string) =>
    call<PhotoRequest>(`/api/visits/${visitId}/request-photo`, json('POST', { item_id, slot_label })),
  requestItems: (visitId: string, items: RequestSlotInput[], custom_note?: string) =>
    call<PhotoRequest>(`/api/visits/${visitId}/request-photo`, json('POST', { items, custom_note })),
  pollPhotoRequest: (token: string) => call<PhotoRequest>(`/api/request/${token}`),
  transcribe: (audio: Blob, name = 'note.webm') => {
    const fd = new FormData()
    fd.append('file', audio, name)
    return call<{ text: string }>('/api/transcribe', { method: 'POST', body: fd })
  },
  transcribeVisit: (audio: Blob, name = 'visit.wav') => {
    const fd = new FormData()
    fd.append('file', audio, name)
    return call<{ transcript: string; segments: number; provider: string }>('/api/transcribe-visit', { method: 'POST', body: fd })
  },
  guidance: (body: { code?: string; query?: string; context?: string; fresh?: boolean }) =>
    call<GuidanceResult>('/api/guidance', json('POST', body)),
  evals: () => call<Record<string, EvalSummary>>('/api/evals'),
  runEvals: () => call<EvalSummary>('/api/evals/run', { method: 'POST' }),
}
