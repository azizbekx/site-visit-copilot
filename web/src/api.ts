export type Status = 'filled' | 'missing' | 'conflict' | 'needs_human' | 'corrected' | 'skipped'

export interface Evidence {
  type: 'photo' | 'transcript' | 'human' | 'rule'
  photo_id?: string | null
  segment?: number | null
  quote?: string | null
  note?: string | null
  verified: boolean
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
}
export interface Flag { code: string; level: 'high' | 'medium' | 'low'; text: string; advice: string | null; item_id: string | null; evidence: Evidence[] }
export interface PhotoReading {
  photo_id: string
  description: string
  slots: string[]
  quality: { usable: boolean; issues: string[] }
  observations: { item_id: string; values: string[]; confidence: number; evidence: Evidence }[]
  findings: { code: string; confidence: number; detail: string }[]
  error: string | null
}
export interface Step { name: string; ms: number; detail: string }
export interface Result {
  visit_id: string
  provider: string
  created_at: string
  items: Record<string, ItemAnswer>
  flags: Flag[]
  photos: PhotoReading[]
  transcript: { statements: unknown[]; error: string | null }
  trace: Step[]
}
export interface Photo { id: string; url: string; added_later: boolean }
export interface Segment { idx: number; speaker: string; start: string | null; text: string }
export interface Visit { id: string; title: string; description: string; kind: 'test' | 'upload'; checklist: string; photos: Photo[]; transcript: Segment[]; traps: { label: string }[] }
export interface ScoreRow { kind: string; ref: string; label: string; expected: unknown; got: unknown; ok: boolean }
export interface Score { visit_id: string; title: string; provider: string; passed: number; total: number; rows: ScoreRow[]; photos_present: number }
export interface Payload { visit: Visit; result: Result | null; score: Score | null; checklist: Checklist }
export interface VisitSummary {
  id: string; title: string; description: string; kind: 'test' | 'upload'; photos: number; segments: number; traps: number
  checklist: string; has_result: boolean; provider: string | null; status_counts: Record<string, number>; high_flags: number
}
export interface Item { id: string; type: string; label: string; options: string[]; required: boolean; hint: string | null; computed: string | null; description: string | null; group: string | null }
export interface Checklist { id: string; title: string; name: string; blocks: { id: string; title: string; segments: { id: string; title: string; items: Item[] }[] }[] }
export interface AppStatus { default_provider: string; gemini: boolean; gradium: boolean; clickhouse: boolean; vonage: boolean }
export interface EvalSummary {
  provider: string; model: string | null; created_at: string; passed: number; total: number
  by_kind: Record<string, { passed: number; total: number }>
  by_field: Record<string, { passed: number; total: number; misses: { visit_id: string; expected: unknown; got: unknown }[] }>
  visits: Score[]
}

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
  visits: () => call<VisitSummary[]>('/api/visits'),
  visit: (id: string) => call<Payload>(`/api/visits/${id}`),
  run: (id: string, fresh = false) => call<Payload>(`/api/visits/${id}/run?fresh=${fresh}`, { method: 'POST' }),
  copy: (id: string, without: string[] = []) => call<Payload>(`/api/visits/${id}/copy`, json('POST', { without_photos: without })),
  correct: (id: string, item: string, value: string | string[] | null) => call<Payload>(`/api/visits/${id}/items/${item}`, json('PATCH', { value })),
  unlock: (id: string, item: string) => call<Payload>(`/api/visits/${id}/items/${item}/lock`, { method: 'DELETE' }),
  addNote: (id: string, text: string) => call<Payload>(`/api/visits/${id}/notes`, json('POST', { text })),
  remove: (id: string) => call<{ deleted: string }>(`/api/visits/${id}`, { method: 'DELETE' }),
  addPhotos: (id: string, files: File[]) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f))
    return call<Payload>(`/api/visits/${id}/photos`, { method: 'POST', body: fd })
  },
  create: (title: string, transcript: string, files: File[]) => {
    const fd = new FormData()
    fd.append('title', title)
    fd.append('transcript', transcript)
    files.forEach((f) => fd.append('files', f))
    return call<Payload>('/api/visits', { method: 'POST', body: fd })
  },
  transcribe: (audio: Blob, name = 'note.webm') => {
    const fd = new FormData()
    fd.append('file', audio, name)
    return call<{ text: string }>('/api/transcribe', { method: 'POST', body: fd })
  },
  evals: () => call<Record<string, EvalSummary>>('/api/evals'),
  runEvals: () => call<EvalSummary>('/api/evals/run', { method: 'POST' }),
}
