import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Crosshair,
  FileJson,
  FileUp,
  Filter,
  FlaskConical,
  ImagePlus,
  Layers,
  Loader2,
  Mic,
  Play,
  Plus,
  QrCode,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnnotatedPhoto, extractPhotoBoxes, PhotoAnalysisDetails } from './AnnotatedPhoto'
import {
  api,
  type AppStatus,
  type ChecklistMeta,
  type Evidence,
  type EvalSummary,
  type Flag,
  type Item,
  type ItemAnswer,
  type Payload,
  type PhotoReading,
  type PhotoRequest,
  type StreamEvent,
  type VisitSummary,
} from './api'
import { RequestPhotoModal } from './RequestPhotoModal'
import Scoreboard from './Scoreboard'
import { Button, Confidence, EvidenceChip, Modal, OPTIONAL, ReonicMark, shown, STATUS, StatusChip } from './ui'

type Focus = { photo?: string; segment?: number; quote?: string | null; box?: number[] | null }
type RightTab = 'photos' | 'transcript' | 'checks'
type WorkMode = 'queue' | 'checklist'
type ChecklistFilter = 'all' | 'attention' | 'verified' | 'missing'

interface LiveProgress {
  totalPhotos: number
  photos: PhotoReading[]
  transcriptDone: boolean
  transcriptDetail: string
  reconcileDone: boolean
}

const LEVEL: Record<Flag['level'], string> = {
  high: 'bg-rose-600 text-white',
  medium: 'bg-amber-400 text-amber-950',
  low: 'bg-slate-200 text-slate-700',
}

const EURO_RISK: Record<string, [number, number]> = {
  old_meter_cabinet: [2500, 4500],
  asbestos_suspect: [1500, 4000],
  no_hot_water_tank: [1200, 2000],
  existing_solar_thermal: [800, 1500],
  difficult_access: [600, 1800],
  roof_damage: [500, 1500],
}

function estimateImpact(flags: Flag[], filledCount: number) {
  let minEur = 0
  let maxEur = 0
  let secondVisitAvoided = false
  for (const f of flags) {
    if (EURO_RISK[f.code]) {
      minEur += EURO_RISK[f.code][0]
      maxEur += EURO_RISK[f.code][1]
    } else if (f.code.startsWith('missing_photo:') && !secondVisitAvoided) {
      minEur += 250
      maxEur += 400
      secondVisitAvoided = true
    }
  }
  const minutesSaved = Math.max(5, Math.round(filledCount * 0.65))
  return { minEur, maxEur, minutesSaved }
}

export default function App() {
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [checklists, setChecklists] = useState<ChecklistMeta[]>([])
  const [evalBadge, setEvalBadge] = useState<{ pct: number; total: number } | null>(null)
  const [visits, setVisits] = useState<VisitSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [payload, setPayload] = useState<Payload | null>(null)
  const [page, setPage] = useState<'visit' | 'scoreboard'>('visit')
  const [workMode, setWorkMode] = useState<WorkMode>('queue')
  const [clFilter, setClFilter] = useState<ChecklistFilter>('all')
  const [hideOptional, setHideOptional] = useState(true)
  const [showTrace, setShowTrace] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [live, setLive] = useState<LiveProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState<Focus>({})
  const [tab, setTab] = useState<RightTab>('photos')
  const [lightbox, setLightbox] = useState<{ photoId: string; box?: number[] | null } | null>(null)
  const [creating, setCreating] = useState(false)
  const [noting, setNoting] = useState(false)
  const [photoReq, setPhotoReq] = useState<PhotoRequest | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => api.visits().then(setVisits), [])
  const refreshChecklists = useCallback(() => api.checklists().then(setChecklists), [])

  useEffect(() => {
    api.status().then(setStatus)
    api.labels().then(setLabels)
    refreshChecklists()
    api.evals().then((d: Record<string, EvalSummary>) => {
      const s = d.gemini ?? Object.values(d)[0]
      if (s && s.total > 0) setEvalBadge({ pct: Math.round((s.passed / s.total) * 100), total: s.total })
    }).catch(() => {})
    api.visits().then((v) => {
      setVisits(v)
      if (v.length) setSelected(v[0].id)
    })
  }, [refreshChecklists])

  useEffect(() => {
    if (!selected) return
    setPayload(null)
    setFocus({})
    setWorkMode('queue')
    api.visit(selected).then(setPayload).catch((e) => setError(e.message))
  }, [selected])

  const act = useCallback(async (label: string, fn: () => Promise<Payload>) => {
    setBusy(label)
    setError(null)
    try {
      const p = await fn()
      setPayload(p)
      if (p.visit.id !== selected) setSelected(p.visit.id)
      await refresh()
      return p
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }, [refresh, selected])

  const runLiveStream = useCallback(async (visitId: string, fresh: boolean) => {
    setBusy(fresh ? 'Analyzing photos & conversation live' : 'Filling checklist live')
    setError(null)
    setLive({ totalPhotos: payload?.visit.photos.length ?? 0, photos: [], transcriptDone: false, transcriptDetail: '', reconcileDone: false })
    try {
      const p = await api.runStream(visitId, fresh, (ev: StreamEvent) => {
        if (ev.type === 'start') {
          setLive({ totalPhotos: ev.total_photos, photos: [], transcriptDone: false, transcriptDetail: '', reconcileDone: false })
        } else if (ev.type === 'photo') {
          setLive((prev) =>
            prev
              ? { ...prev, photos: [...prev.photos.filter((x) => x.photo_id !== ev.photo.photo_id), ev.photo] }
              : prev,
          )
        } else if (ev.type === 'transcript') {
          setLive((prev) =>
            prev
              ? { ...prev, transcriptDone: true, transcriptDetail: ev.detail ?? `${ev.statements} statements grounded` }
              : prev,
          )
        } else if (ev.type === 'reconcile') {
          setLive((prev) => (prev ? { ...prev, reconcileDone: true } : prev))
        }
      })
      setPayload(p)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
      setLive(null)
    }
  }, [payload?.visit.photos.length, refresh])

  const visit = payload?.visit
  const result = payload?.result
  const checklist = payload?.checklist
  const thumbs = useMemo(() => Object.fromEntries((visit?.photos ?? []).map((p) => [p.id, `${p.url}?w=320`])), [visit])

  const itemMap = useMemo(() => {
    const m: Record<string, Item> = {}
    checklist?.blocks.forEach((b) => b.segments.forEach((s) => s.items.forEach((i) => { m[i.id] = i })))
    return m
  }, [checklist])

  const required = useMemo(() => Object.fromEntries(Object.values(itemMap).map((i) => [i.id, i.required])), [itemMap])

  const editableId = async (): Promise<string | null> => {
    if (!visit) return null
    if (visit.kind === 'upload') return visit.id
    const copy = await act('Creating editable visit copy', () => api.copy(visit.id))
    return copy?.visit.id ?? null
  }

  const openEvidence = (ev: Evidence) => {
    if (ev.photo_id) {
      setTab('photos')
      setFocus({ photo: ev.photo_id, box: ev.box_2d })
      setLightbox({ photoId: ev.photo_id, box: ev.box_2d })
    } else if (ev.segment != null) {
      setTab('transcript')
      setFocus({ segment: ev.segment, quote: ev.quote })
    }
  }

  const jumpToItem = (itemId: string) => {
    setWorkMode('checklist')
    setClFilter('all')
    setHideOptional(false)
    setTimeout(() => document.getElementById(`item-${itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60)
  }

  const handleRequestPhoto = async (itemId: string, slotLabel: string) => {
    if (!visit) return
    setBusy('Creating homeowner upload link')
    setError(null)
    try {
      const req = await api.requestPhoto(visit.id, itemId, slotLabel)
      if (req.visit_id !== visit.id) {
        setSelected(req.visit_id)
        await refresh()
      }
      setPhotoReq(req)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const stats = useMemo(() => {
    const items = Object.values(result?.items ?? {})
    let filled = 0
    let conflicts = 0
    let missingReq = 0
    let review = 0
    let totalTracked = 0
    for (const a of items) {
      if (a.status === 'skipped') continue
      const isReq = !!required[a.item_id]
      if (a.status === 'filled' || a.status === 'corrected') {
        filled++
        totalTracked++
      } else if (a.status === 'conflict') {
        conflicts++
        totalTracked++
      } else if (a.status === 'needs_human') {
        review++
        totalTracked++
      } else if (a.status === 'missing' && isReq) {
        missingReq++
        totalTracked++
      }
    }
    const flags = result?.flags ?? []
    const highHazards = flags.filter((f) => f.level === 'high' && !f.code.startsWith('conflict:'))
    const otherHazards = flags.filter(
      (f) => f.level !== 'high' && !f.code.startsWith('missing_') && !f.code.startsWith('needs_human:'),
    )
    const missingPhotoFlags = flags.filter((f) => f.code.startsWith('missing_photo:'))
    const missingInfoFlags = flags.filter((f) => f.code.startsWith('missing_info:'))
    const attentionCount = conflicts + highHazards.length + otherHazards.length + missingPhotoFlags.length + missingInfoFlags.length + review
    const ready = conflicts === 0 && highHazards.length === 0 && missingPhotoFlags.length === 0 && missingInfoFlags.length === 0
    const pct = totalTracked > 0 ? Math.round((filled / totalTracked) * 100) : 100
    const impact = estimateImpact(flags, filled)
    return {
      filled,
      conflicts,
      missingReq,
      review,
      totalTracked,
      highHazards,
      otherHazards,
      missingPhotoFlags,
      missingInfoFlags,
      attentionCount,
      ready,
      pct,
      impact,
    }
  }, [result, required])

  const conflictItems = useMemo(
    () =>
      Object.values(result?.items ?? {})
        .filter((a) => a.status === 'conflict' && itemMap[a.item_id])
        .map((a) => ({ item: itemMap[a.item_id], answer: a })),
    [result, itemMap],
  )

  const reviewItems = useMemo(
    () =>
      Object.values(result?.items ?? {})
        .filter((a) => a.status === 'needs_human' && itemMap[a.item_id])
        .map((a) => ({ item: itemMap[a.item_id], answer: a })),
    [result, itemMap],
  )

  return (
    <div className="flex h-full flex-col bg-[#F4F7FB]">
      {/* Reonic Navy Header */}
      <header className="flex shrink-0 items-center gap-4 bg-[#0B1A3C] px-5 py-2.5 text-white shadow-sm">
        <button onClick={() => setPage('visit')} className="flex items-center gap-2.5 text-left">
          <ReonicMark className="h-7 w-7" />
          <div>
            <div className="flex items-center gap-2 text-sm leading-none font-semibold tracking-tight">
              Site Visit Copilot
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-blue-200 uppercase">Reonic</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300/80">Photos &amp; field conversation → verified planner checklist</div>
          </div>
        </button>

        <div className="ml-auto flex items-center gap-2.5 text-xs">
          {busy && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-blue-100">
              <Loader2 size={13} className="animate-spin text-sky-300" />
              {busy}…
            </span>
          )}
          {status && (
            <span
              className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 sm:inline-flex ${
                status.default_provider === 'gemini'
                  ? 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-400/30 ring-inset'
                  : 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/30 ring-inset'
              }`}
              title={status.default_provider === 'gemini' ? 'Live Gemini multimodal pipeline' : 'Offline stand-in mode'}
            >
              <Sparkles size={12} />
              {status.default_provider === 'gemini' ? 'Gemini Live' : 'Offline Mode'}
              {status.gradium && <span className="text-blue-200/80">· Gradium Voice</span>}
            </span>
          )}
          <button
            onClick={() => setPage(page === 'scoreboard' ? 'visit' : 'scoreboard')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              page === 'scoreboard'
                ? 'bg-[#1E4FD8] text-white'
                : 'bg-white/10 text-slate-200 hover:bg-white/20'
            }`}
          >
            <FlaskConical size={13} />
            {page === 'scoreboard' ? 'Back to Visits' : 'Validation Suite'}
            {evalBadge && page !== 'scoreboard' && (
              <span className="rounded-full bg-emerald-400/20 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-200 tabular-nums">
                {evalBadge.pct}%
              </span>
            )}
          </button>
        </div>
      </header>

      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-200 bg-rose-50 px-5 py-2 text-sm text-rose-800">
          <XCircle size={15} />
          {error}
          <button className="ml-auto font-medium underline" onClick={() => setError(null)}>dismiss</button>
        </div>
      )}

      {page === 'scoreboard' ? (
        <Scoreboard labels={labels} onOpenVisit={(id) => { setSelected(id); setPage('visit') }} onError={setError} />
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* Customer Visit Sidebar */}
          <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200/90 bg-white">
            <div className="border-b border-slate-100 p-3">
              <button
                onClick={() => setCreating(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E4FD8] px-3 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#1841B5]"
              >
                <Plus size={16} />New site visit
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-2.5 py-2">
              {(['upload', 'test'] as const).map((kind) => {
                const list = visits.filter((v) => v.kind === kind)
                if (!list.length) return null
                return (
                  <div key={kind} className="mb-4">
                    <div className="px-2 py-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                      {kind === 'upload' ? 'Active visits' : 'Sample site visits'}
                    </div>
                    <div className="space-y-0.5">
                      {list.map((v) => {
                        const conflicts = v.status_counts.conflict ?? 0
                        const missing = v.status_counts.missing ?? 0
                        const isReady = v.has_result && conflicts === 0 && v.high_flags === 0 && missing === 0
                        const active = selected === v.id
                        return (
                          <button
                            key={v.id}
                            onClick={() => setSelected(v.id)}
                            className={`w-full rounded-xl px-2.5 py-2.5 text-left transition ${
                              active
                                ? 'bg-[#EFF4FF] ring-1 ring-[#1E4FD8]/25 ring-inset'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              <span
                                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                  !v.has_result
                                    ? 'bg-slate-300'
                                    : v.high_flags > 0 || conflicts > 0
                                    ? 'bg-rose-500'
                                    : missing > 0
                                    ? 'bg-amber-400'
                                    : 'bg-emerald-500'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className={`truncate text-sm font-semibold ${active ? 'text-[#0B1A3C]' : 'text-slate-800'}`}>
                                  {v.title}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                  <span>{v.photos} photos</span>
                                  {v.checklist === 'reonic' && (
                                    <span className="rounded bg-blue-50 px-1.5 font-medium text-[#1E4FD8]">Reonic</span>
                                  )}
                                  {v.checklist.startsWith('custom_') && (
                                    <span className="rounded bg-indigo-50 px-1.5 font-medium text-indigo-700">Custom</span>
                                  )}
                                  {v.has_result ? (
                                    isReady ? (
                                      <span className="font-medium text-emerald-700">Ready</span>
                                    ) : (
                                      <>
                                        {conflicts > 0 && <span className="font-medium text-rose-600">{conflicts} conflict</span>}
                                        {missing > 0 && <span className="font-medium text-amber-700">{missing} missing</span>}
                                        {v.high_flags > 0 && (
                                          <span className="inline-flex items-center gap-0.5 font-medium text-rose-600">
                                            <AlertTriangle size={10} />{v.high_flags}
                                          </span>
                                        )}
                                      </>
                                    )
                                  ) : (
                                    <span className="text-slate-400">pending</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </aside>

          {/* Main Workspace */}
          <main className="min-w-0 flex-1 overflow-auto">
            {!visit || !checklist ? (
              <div className="p-10 text-sm text-slate-500">Loading site visit…</div>
            ) : (
              <div className="mx-auto max-w-[1520px] p-5">
                {/* Visit Header & Quick Actions */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl font-bold tracking-tight text-[#0B1A3C]">{visit.title}</h1>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200 ring-inset">
                        {checklist.title}
                      </span>
                    </div>
                    {visit.description && <p className="mt-1 max-w-3xl text-sm text-slate-600">{visit.description}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setNoting(true)}
                      disabled={!!busy}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1A3C] px-3.5 py-1.5 text-sm font-medium text-white shadow-xs transition hover:bg-[#132857] disabled:opacity-50"
                    >
                      <Mic size={15} className="text-sky-300" />
                      {status?.gradium ? 'Voice note' : 'Add note'}
                    </button>
                    <Button
                      onClick={async () => { const id = await editableId(); if (id) fileInput.current?.click() }}
                      disabled={!!busy}
                    >
                      <ImagePlus size={15} />Add photo
                    </Button>
                    {(visit.checklist === 'reonic' || visit.checklist.startsWith('custom_')) && result && (
                      <a
                        href={`/api/visits/${visit.id}/export`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        title="Export filled checklist keyed by Reonic's item and part UUIDs"
                      >
                        <FileJson size={15} />Export Reonic JSON
                      </a>
                    )}
                    {visit.kind === 'test' && (
                      <Button onClick={() => act('Creating working copy', () => api.copy(visit.id))} disabled={!!busy} title="Make an editable copy">
                        <Copy size={15} />Working copy
                      </Button>
                    )}
                    {visit.kind === 'upload' && (
                      <Button
                        onClick={async () => {
                          await api.remove(visit.id)
                          const v = await api.visits()
                          setVisits(v)
                          setSelected(v[0]?.id ?? null)
                        }}
                        disabled={!!busy}
                        title="Delete visit"
                      >
                        <Trash2 size={15} />
                      </Button>
                    )}
                    <Button primary onClick={() => runLiveStream(visit.id, !!result)} disabled={!!busy}>
                      {result ? <><RotateCcw size={15} />Re-run live</> : <><Play size={15} />Fill checklist</>}
                    </Button>
                  </div>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = [...(e.target.files ?? [])]
                      e.target.value = ''
                      if (files.length && payload) act('Analyzing added photo', () => api.addPhotos(payload.visit.id, files))
                    }}
                  />
                </div>

                {/* Live SSE Streaming Panel */}
                {live && (
                  <LivePipelinePanel live={live} thumbs={thumbs} labels={labels} />
                )}

                {!result && !live ? (
                  <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF4FF] text-[#1E4FD8]">
                      <Sparkles size={22} />
                    </div>
                    <h2 className="mt-3 text-base font-semibold text-[#0B1A3C]">Ready to process this site visit</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {visit.photos.length} unsorted photos and {visit.transcript.length} conversation segments will be analyzed independently, then cross-checked.
                    </p>
                    <div className="mt-4 inline-block">
                      <Button primary onClick={() => runLiveStream(visit.id, false)} disabled={!!busy}>
                        <Play size={15} />Fill checklist live
                      </Button>
                    </div>
                    <div className="mt-6 flex flex-wrap justify-center gap-2">
                      {visit.photos.map((p) => (
                        <img key={p.id} src={`${p.url}?w=240`} alt={p.id} className="h-20 w-28 rounded-lg border border-slate-200 object-cover" />
                      ))}
                    </div>
                  </div>
                ) : result && (
                  <>
                    {/* Planner Readiness & Business Impact Hero Card */}
                    <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
                      <div className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_auto]">
                        <div className="flex items-start gap-4">
                          <CompletionRing pct={stats.pct} ready={stats.ready} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                  stats.ready
                                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 ring-inset'
                                    : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 ring-inset'
                                }`}
                              >
                                {stats.ready ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                                {stats.ready ? 'Ready to Quote' : 'Review Required Before Quoting'}
                              </span>
                              <span className="text-xs text-slate-500">
                                {stats.filled} of {stats.totalTracked} tracked fields verified
                              </span>
                            </div>
                            <p className="mt-1.5 text-sm text-slate-700">
                              {stats.ready
                                ? 'Photos and homeowner statements agree with zero unverified answers or missing required photos.'
                                : [
                                    stats.highHazards.length > 0 && `${stats.highHazards.length} high-cost site hazard${stats.highHazards.length > 1 ? 's' : ''}`,
                                    stats.conflicts > 0 && `${stats.conflicts} photo vs. customer conflict${stats.conflicts > 1 ? 's' : ''}`,
                                    stats.missingPhotoFlags.length > 0 && `${stats.missingPhotoFlags.length} missing photo${stats.missingPhotoFlags.length > 1 ? 's' : ''}`,
                                    stats.missingInfoFlags.length > 0 && `${stats.missingInfoFlags.length} missing detail${stats.missingInfoFlags.length > 1 ? 's' : ''}`,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') + ' flagged before planning.'}
                            </p>
                          </div>
                        </div>

                        {/* Installer Business Impact Strip */}
                        <div className="flex flex-wrap items-center gap-3 lg:border-l lg:border-slate-100 lg:pl-5">
                          {stats.impact.maxEur > 0 && (
                            <div className="rounded-xl border border-rose-100 bg-rose-50/70 px-3.5 py-2">
                              <div className="text-[11px] font-semibold tracking-wide text-rose-700 uppercase">Surprise cost caught</div>
                              <div className="mt-0.5 text-base font-bold text-rose-900 tabular-nums">
                                €{stats.impact.minEur.toLocaleString()}–€{stats.impact.maxEur.toLocaleString()}
                              </div>
                            </div>
                          )}
                          <div className="rounded-xl border border-blue-100 bg-[#EFF4FF]/70 px-3.5 py-2">
                            <div className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-[#1E4FD8] uppercase">
                              <Clock size={11} />Paperwork saved
                            </div>
                            <div className="mt-0.5 text-base font-bold text-[#0B1A3C] tabular-nums">
                              ~{stats.impact.minutesSaved} min
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Subtle collapsible pipeline trace */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setWorkMode('queue')}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                              workMode === 'queue' ? 'bg-[#0B1A3C] text-white' : 'text-slate-600 hover:bg-slate-200/70'
                            }`}
                          >
                            Decision Queue
                            <span
                              className={`rounded-full px-1.5 py-0.2 text-[11px] tabular-nums ${
                                workMode === 'queue' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {stats.attentionCount}
                            </span>
                          </button>
                          <button
                            onClick={() => setWorkMode('checklist')}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition ${
                              workMode === 'checklist' ? 'bg-[#0B1A3C] text-white' : 'text-slate-600 hover:bg-slate-200/70'
                            }`}
                          >
                            <Layers size={13} />
                            Full Checklist
                            <span
                              className={`rounded-full px-1.5 py-0.2 text-[11px] tabular-nums ${
                                workMode === 'checklist' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {Object.keys(result.items).length}
                            </span>
                          </button>
                        </div>

                        <button
                          onClick={() => setShowTrace((v) => !v)}
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800"
                        >
                          {showTrace ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          Pipeline trace ({result.trace.length} steps)
                        </button>
                      </div>

                      {showTrace && (
                        <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-white px-5 py-2.5 text-xs">
                          {result.trace.map((s, i) => (
                            <span key={s.name} className="inline-flex items-center gap-1.5 rounded-md bg-slate-50 px-2.5 py-1 text-slate-600 ring-1 ring-slate-200 ring-inset">
                              <span className="font-semibold text-[#0B1A3C]">{i + 1}. {s.name}</span>
                              <span>{s.detail}</span>
                              <span className="font-mono text-slate-400">{s.ms < 1000 ? `${s.ms}ms` : `${(s.ms / 1000).toFixed(1)}s`}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Two-Column Main Area */}
                    <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
                      <div className="min-w-0 space-y-5">
                        {workMode === 'queue' ? (
                          <DecisionQueue
                            visit={visit}
                            result={result}
                            conflictItems={conflictItems}
                            reviewItems={reviewItems}
                            hazards={[...stats.highHazards, ...stats.otherHazards]}
                            missingPhotos={stats.missingPhotoFlags}
                            missingInfo={stats.missingInfoFlags}
                            itemMap={itemMap}
                            thumbs={thumbs}
                            labels={labels}
                            busy={!!busy}
                            onOpenEvidence={openEvidence}
                            onOpenPhoto={(photoId, box) => setLightbox({ photoId, box })}
                            onJump={jumpToItem}
                            onCorrect={(id, v) => act('Updating checklist', () => api.correct(visit.id, id, v))}
                            onUnlock={(id) => act('Reopening item', () => api.unlock(visit.id, id))}
                            onAddPhoto={async () => { const id = await editableId(); if (id) fileInput.current?.click() }}
                            onRequestPhoto={handleRequestPhoto}
                            onViewFull={() => setWorkMode('checklist')}
                          />
                        ) : (
                          <>
                            {/* Filter bar for full checklist */}
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Filter size={13} className="text-slate-400" />
                                {([
                                  ['all', 'All fields'],
                                  ['attention', 'Needs attention'],
                                  ['verified', 'Verified'],
                                  ['missing', 'Missing'],
                                ] as [ChecklistFilter, string][]).map(([f, lbl]) => (
                                  <button
                                    key={f}
                                    onClick={() => setClFilter(f)}
                                    className={`rounded-full px-2.5 py-1 font-medium transition ${
                                      clFilter === f ? 'bg-[#0B1A3C] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                ))}
                              </div>
                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-600">
                                <input
                                  type="checkbox"
                                  checked={hideOptional}
                                  onChange={(e) => setHideOptional(e.target.checked)}
                                  className="rounded border-slate-300 accent-[#1E4FD8]"
                                />
                                Hide empty optional fields
                              </label>
                            </div>

                            {checklist.blocks.map((b) => (
                              <section key={b.id} className="space-y-4">
                                {b.segments.map((s) => {
                                  const rawFields = s.items.filter((i) => !['Title', 'Description', 'Signature'].includes(i.type) && result.items[i.id])
                                  const done = rawFields.filter((i) => ['filled', 'corrected'].includes(result.items[i.id].status)).length
                                  const visibleItems = s.items.filter((item) => {
                                    if (item.type === 'Title' || item.type === 'Description') return clFilter === 'all'
                                    const ans = result.items[item.id]
                                    if (!ans) return false
                                    if (hideOptional && !item.required && ans.status === 'missing') return false
                                    if (ans.status === 'skipped' && ans.note === 'Hidden by checklist condition.') return false
                                    if (clFilter === 'attention') return ['conflict', 'needs_human'].includes(ans.status) || (ans.status === 'missing' && item.required)
                                    if (clFilter === 'verified') return ['filled', 'corrected'].includes(ans.status)
                                    if (clFilter === 'missing') return ans.status === 'missing'
                                    return true
                                  })
                                  if (!visibleItems.length) return null
                                  const accent = s.bg_color || b.bg_color || '#1E4FD8'
                                  return (
                                    <div key={s.id} className="space-y-2">
                                      <div className="flex items-center gap-2.5 px-1">
                                        <span className="h-3.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
                                        <h3 className="text-sm font-bold text-[#0B1A3C]">
                                          {s.title === b.title || s.title.startsWith(b.title.split(' ')[0]) ? s.title : `${b.title} · ${s.title}`}
                                        </h3>
                                        <span className="text-xs font-medium text-slate-400 tabular-nums">
                                          {done}/{rawFields.length} verified
                                        </span>
                                      </div>
                                      <div className="space-y-2">
                                        {visibleItems.map((item) =>
                                          item.type === 'Description' ? (
                                            <p key={item.id} className="px-1 text-xs text-slate-500">{item.label}</p>
                                          ) : item.type === 'Title' ? (
                                            <p key={item.id} className="px-1 pt-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{item.label}</p>
                                          ) : result.items[item.id] && (
                                            <ItemCard
                                              key={item.id}
                                              item={item}
                                              answer={result.items[item.id]}
                                              thumbs={thumbs}
                                              busy={!!busy}
                                              onOpen={openEvidence}
                                              onPhoto={(pid) => setLightbox({ photoId: pid })}
                                              onCorrect={(v) => act('Updating checklist', () => api.correct(visit.id, item.id, v))}
                                              onUnlock={() => act('Reopening item', () => api.unlock(visit.id, item.id))}
                                              onAddPhoto={async () => { const id = await editableId(); if (id) fileInput.current?.click() }}
                                              onRequestPhoto={item.type === 'Image' ? () => handleRequestPhoto(item.id, item.label) : undefined}
                                            />
                                          ),
                                        )}
                                      </div>
                                    </div>
                                  )
                                })}
                              </section>
                            ))}
                          </>
                        )}
                      </div>

                      {/* Sticky Right Evidence Inspector */}
                      <div className="xl:sticky xl:top-5 xl:max-h-[calc(100vh-100px)] xl:self-start xl:overflow-auto">
                        <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
                          <div className="flex border-b border-slate-200 bg-slate-50/60 text-xs font-semibold">
                            {([
                              ['photos', `Site Photos (${visit.photos.length})`],
                              ['transcript', `Transcript (${visit.transcript.length})`],
                              ...(payload.score ? [['checks', `Checks ${payload.score.passed}/${payload.score.total}`]] : []),
                            ] as [RightTab, string][]).map(([t, lbl]) => (
                              <button
                                key={t}
                                onClick={() => setTab(t)}
                                className={`flex-1 px-3 py-3 text-center transition ${
                                  tab === t ? 'border-b-2 border-[#1E4FD8] bg-white text-[#0B1A3C]' : 'text-slate-500 hover:text-slate-800'
                                }`}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                          <div className="p-3">
                            {tab === 'photos' && (
                              <div className="grid grid-cols-2 gap-2.5">
                                {visit.photos.map((p) => {
                                  const r = result.photos.find((x) => x.photo_id === p.id)
                                  const boxCount = extractPhotoBoxes(r, labels).length
                                  return (
                                    <button
                                      key={p.id}
                                      onClick={() => setLightbox({ photoId: p.id })}
                                      className={`group overflow-hidden rounded-xl border text-left transition ${
                                        focus.photo === p.id
                                          ? 'border-[#1E4FD8] ring-2 ring-[#1E4FD8]/30'
                                          : 'border-slate-200 hover:border-[#1E4FD8]/60 hover:shadow-sm'
                                      }`}
                                    >
                                      <div className="relative">
                                        <img src={`${p.url}?w=480`} alt={r?.description ?? p.id} className="h-28 w-full object-cover transition group-hover:scale-[1.02]" />
                                        <span className="absolute top-1.5 left-1.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">{p.id}</span>
                                        {p.added_later && (
                                          <span className="absolute top-1.5 right-1.5 rounded bg-[#1E4FD8] px-1.5 py-0.5 text-[10px] font-semibold text-white">added</span>
                                        )}
                                        {boxCount > 0 && !p.added_later && (
                                          <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                                            <Crosshair size={10} />{boxCount}
                                          </span>
                                        )}
                                        {r && r.findings.length > 0 && (
                                          <span className="absolute right-1.5 bottom-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                            {r.findings[0].code.replaceAll('_', ' ')}
                                          </span>
                                        )}
                                        {r && !r.quality.usable && (
                                          <span className="absolute bottom-1.5 left-1.5 rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                                            retake
                                          </span>
                                        )}
                                      </div>
                                      <div className="p-2 text-xs">
                                        <div className="truncate font-semibold text-slate-800">
                                          {r?.slots.length ? r.slots.map((s) => labels[s] ?? s).join(' · ') : <span className="text-slate-400">Unassigned</span>}
                                        </div>
                                        <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                                          {r?.error ? <span className="text-rose-600">{r.error}</span> : r?.description}
                                        </div>
                                      </div>
                                    </button>
                                  )
                                })}
                              </div>
                            )}
                            {tab === 'transcript' && (
                              <div className="space-y-1.5">
                                {visit.transcript.length === 0 && <p className="p-3 text-sm text-slate-500">No conversation transcript for this visit.</p>}
                                {visit.transcript.map((s) => (
                                  <SegmentRow
                                    key={s.idx}
                                    idx={s.idx}
                                    speaker={s.speaker}
                                    start={s.start}
                                    text={s.text}
                                    active={focus.segment === s.idx}
                                    quote={focus.segment === s.idx ? focus.quote : null}
                                  />
                                ))}
                              </div>
                            )}
                            {tab === 'checks' && payload.score && (
                              <div className="space-y-1 text-xs">
                                <p className="mb-2 text-slate-500">
                                  Ground-truth assertions for this sample visit. Human edits are scored on what the copilot answered first.
                                </p>
                                {[...payload.score.rows]
                                  .sort((a, b) => Number(a.ok) - Number(b.ok) || Number(b.kind === 'trap') - Number(a.kind === 'trap'))
                                  .map((r, i) => (
                                    <div key={i} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 ${r.ok ? '' : 'bg-rose-50'}`}>
                                      {r.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-rose-600" />}
                                      <div className="min-w-0">
                                        <span className="mr-1.5 rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500 uppercase">{r.kind.replace('_', ' ')}</span>
                                        <span className="text-slate-800">{r.kind === 'item' || r.kind === 'evidence' ? labels[r.ref] ?? r.ref : r.label}</span>
                                        {!r.ok && <div className="text-rose-700">expected {shown(r.expected)}, got {shown(r.got)}</div>}
                                      </div>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </main>
        </div>
      )}

      {/* Annotated Photo Lightbox */}
      {lightbox && visit && (() => {
        const p = visit.photos.find((x) => x.id === lightbox.photoId)
        const r = result?.photos.find((x) => x.photo_id === lightbox.photoId)
        if (!p) return null
        const boxes = extractPhotoBoxes(r, labels)
        return (
          <Modal
            title={`${p.id}${r?.slots.length ? ' · ' + r.slots.map((s) => labels[s] ?? s).join(' · ') : ''}`}
            onClose={() => setLightbox(null)}
            wide
          >
            <div className="flex justify-center">
              <AnnotatedPhoto
                src={`${p.url}?w=1600`}
                alt={r?.description ?? p.id}
                boxes={boxes}
                highlightBox={lightbox.box}
              />
            </div>
            {r && (
              <div className="mt-4">
                <PhotoAnalysisDetails
                  reading={r}
                  labels={labels}
                  onRerun={
                    status?.default_provider === 'gemini'
                      ? () => {
                          setLightbox(null)
                          runLiveStream(visit.id, true)
                        }
                      : undefined
                  }
                />
              </div>
            )}
          </Modal>
        )
      })()}

      {/* Live Homeowner Photo Request Modal */}
      {photoReq && (
        <RequestPhotoModal
          request={photoReq}
          onClose={() => setPhotoReq(null)}
          onFulfilled={async (vid) => {
            setPhotoReq(null)
            const freshPayload = await api.visit(vid)
            setSelected(vid)
            setPayload(freshPayload)
            await refresh()
          }}
        />
      )}

      {creating && (
        <NewVisit
          checklists={checklists}
          onUploadedChecklist={async () => { await refreshChecklists(); api.labels().then(setLabels) }}
          onClose={() => setCreating(false)}
          onCreate={async (title, transcript, files, clName) => {
            setCreating(false)
            await act('Analyzing new site visit', () => api.create(title, transcript, files, clName))
          }}
        />
      )}

      {noting && visit && (
        <NoteModal
          voice={!!status?.gradium}
          onClose={() => setNoting(false)}
          onSave={async (text) => {
            setNoting(false)
            const id = await editableId()
            if (id) await act('Updating checklist from voice note', () => api.addNote(id, text))
          }}
        />
      )}
    </div>
  )
}

function CompletionRing({ pct, ready }: { pct: number; ready: boolean }) {
  const r = 24
  const c = 2 * Math.PI * r
  const offset = c * (1 - pct / 100)
  return (
    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
      <svg className="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={r} fill="none" stroke="#E2E8F0" strokeWidth="5" />
        <circle
          cx="30"
          cy="30"
          r={r}
          fill="none"
          stroke={ready ? '#10B981' : '#1E4FD8'}
          strokeWidth="5"
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-xs font-bold text-[#0B1A3C] tabular-nums">{pct}%</span>
    </div>
  )
}

function LivePipelinePanel({
  live,
  thumbs,
  labels,
}: {
  live: LiveProgress
  thumbs: Record<string, string>
  labels: Record<string, string>
}) {
  const pct = live.totalPhotos > 0 ? Math.round((live.photos.length / live.totalPhotos) * 100) : 100
  return (
    <div className="mt-5 overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#0B1A3C] to-[#173373] px-5 py-3 text-white">
        <div className="flex items-center gap-2.5 text-sm font-semibold">
          <Loader2 size={16} className="animate-spin text-sky-300" />
          Live Multi-Step Pipeline
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-medium">
            1. Photos: {live.photos.length}/{live.totalPhotos}
          </span>
          <span className={`rounded-full px-2.5 py-0.5 font-medium ${live.transcriptDone ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-blue-200'}`}>
            2. Transcript: {live.transcriptDone ? live.transcriptDetail : 'reading…'}
          </span>
          <span className={`rounded-full px-2.5 py-0.5 font-medium ${live.reconcileDone ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-blue-200'}`}>
            3. Cross-check
          </span>
        </div>
      </div>
      <div className="h-1 bg-slate-100">
        <div className="h-full bg-[#1E4FD8] transition-all duration-300" style={{ width: `${Math.max(8, pct)}%` }} />
      </div>
      {live.photos.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-3 md:grid-cols-5">
          {live.photos.map((r) => (
            <div key={r.photo_id} className="animate-fade-in overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              <div className="relative">
                {thumbs[r.photo_id] && <img src={thumbs[r.photo_id]} alt={r.photo_id} className="h-20 w-full object-cover" />}
                <span className="absolute top-1 left-1 rounded bg-[#0B1A3C]/85 px-1.5 text-[10px] font-semibold text-white">{r.photo_id}</span>
                {r.findings.length > 0 && (
                  <span className="absolute right-1 bottom-1 rounded bg-rose-600 px-1.5 text-[10px] font-semibold text-white">
                    {r.findings[0].code.replaceAll('_', ' ')}
                  </span>
                )}
              </div>
              <div className="truncate p-2 text-[11px] font-semibold text-slate-700">
                {r.slots.length ? r.slots.map((s) => labels[s] ?? s).join(' · ') : 'Classified'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function DecisionQueue({
  visit,
  result,
  conflictItems,
  reviewItems,
  hazards,
  missingPhotos,
  missingInfo,
  itemMap,
  thumbs,
  labels,
  busy,
  onOpenEvidence,
  onOpenPhoto,
  onJump,
  onCorrect,
  onUnlock,
  onAddPhoto,
  onRequestPhoto,
  onViewFull,
}: {
  visit: Payload['visit']
  result: Payload['result'] & object
  conflictItems: { item: Item; answer: ItemAnswer }[]
  reviewItems: { item: Item; answer: ItemAnswer }[]
  hazards: Flag[]
  missingPhotos: Flag[]
  missingInfo: Flag[]
  itemMap: Record<string, Item>
  thumbs: Record<string, string>
  labels: Record<string, string>
  busy: boolean
  onOpenEvidence: (ev: Evidence) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onJump: (id: string) => void
  onCorrect: (itemId: string, v: string | string[] | null) => void
  onUnlock: (itemId: string) => void
  onAddPhoto: () => void
  onRequestPhoto: (itemId: string, slotLabel: string) => void
  onViewFull: () => void
}) {
  const empty =
    conflictItems.length === 0 &&
    hazards.length === 0 &&
    missingPhotos.length === 0 &&
    missingInfo.length === 0 &&
    reviewItems.length === 0

  if (empty) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <CheckCircle2 size={26} />
        </div>
        <h3 className="mt-3 text-base font-bold text-emerald-950">All clear — ready for system design &amp; quote</h3>
        <p className="mt-1 text-sm text-emerald-800">
          Every required photo is present, photos and conversation agree, and no site hazards remain unresolved.
        </p>
        <div className="mt-4">
          <Button onClick={onViewFull}>Inspect full checklist</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* 1. Side-by-Side Source Conflicts */}
      {conflictItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center gap-2 px-1">
            <Scale size={15} className="text-rose-600" />
            <h2 className="text-sm font-bold text-[#0B1A3C]">
              Photo vs. Homeowner Conflicts ({conflictItems.length})
            </h2>
            <span className="text-xs text-slate-500">Pick the ground truth — your decision locks this field</span>
          </div>
          {conflictItems.map(({ item, answer }) => {
            const photoEv = answer.evidence.find((e) => e.photo_id)
            const spokenEv = answer.evidence.find((e) => e.segment != null)
            const photoCand = answer.candidates.find((c) => c.source === 'photo')
            const spokenCand = answer.candidates.find((c) => c.source === 'transcript')
            const reading = photoEv?.photo_id ? result.photos.find((r) => r.photo_id === photoEv.photo_id) : undefined
            const photoUrl = visit.photos.find((p) => p.id === photoEv?.photo_id)?.url
            return (
              <div key={item.id} className="overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 bg-rose-50/70 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">Conflict</span>
                    <span className="text-sm font-bold text-rose-950">{item.label}</span>
                  </div>
                  <button onClick={() => onJump(item.id)} className="text-xs font-medium text-rose-700 underline hover:text-rose-900">
                    Show in checklist
                  </button>
                </div>

                <div className="grid divide-y divide-slate-100 md:grid-cols-2 md:divide-x md:divide-y-0">
                  {/* Left: Photo Evidence */}
                  <div className="flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                        <span>What the photo shows</span>
                        {photoEv?.photo_id && <span className="font-mono text-[#0B1A3C]">{photoEv.photo_id}</span>}
                      </div>
                      {photoUrl && photoEv?.photo_id && (
                        <button
                          onClick={() => onOpenPhoto(photoEv.photo_id!, photoEv.box_2d)}
                          className="mt-2.5 block w-full text-left"
                          title="Click to inspect full photo & bounding boxes"
                        >
                          <AnnotatedPhoto
                            src={`${photoUrl}?w=640`}
                            alt={photoEv.photo_id}
                            boxes={extractPhotoBoxes(reading, labels)}
                            highlightBox={photoEv.box_2d}
                            compact
                            className="w-full ring-1 ring-slate-200"
                          />
                        </button>
                      )}
                      {photoCand && (
                        <div className="mt-2.5 text-sm font-bold text-[#0B1A3C]">{photoCand.values.join(', ')}</div>
                      )}
                      {photoEv?.note && <p className="mt-0.5 text-xs text-slate-600">{photoEv.note}</p>}
                    </div>
                    {photoCand && (
                      <button
                        disabled={busy}
                        onClick={() => onCorrect(item.id, item.type === 'Checkbox' ? photoCand.values : photoCand.values[0])}
                        className="mt-3 w-full rounded-xl bg-[#0B1A3C] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1E4FD8] disabled:opacity-50"
                      >
                        Use photo answer: “{photoCand.values.join(', ')}”
                      </button>
                    )}
                  </div>

                  {/* Right: Spoken Evidence */}
                  <div className="flex flex-col justify-between bg-slate-50/40 p-4">
                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-500 uppercase">
                        <span>What was said on site</span>
                        {spokenEv?.segment && <span className="font-mono text-slate-600">Segment {spokenEv.segment}</span>}
                      </div>
                      {spokenEv ? (
                        <button
                          onClick={() => onOpenEvidence(spokenEv)}
                          className="mt-2.5 block w-full rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-left transition hover:border-amber-400"
                        >
                          <div className="text-sm leading-relaxed text-slate-800 italic">“{spokenEv.quote}”</div>
                          <div className="mt-2 text-[11px] font-semibold text-amber-900">Jump to conversation →</div>
                        </button>
                      ) : (
                        <p className="mt-2.5 text-xs text-slate-500">Competing photo evidence detected.</p>
                      )}
                      {spokenCand && (
                        <div className="mt-3 text-sm font-bold text-[#0B1A3C]">{spokenCand.values.join(', ')}</div>
                      )}
                    </div>
                    {spokenCand && (
                      <button
                        disabled={busy}
                        onClick={() => onCorrect(item.id, item.type === 'Checkbox' ? spokenCand.values : spokenCand.values[0])}
                        className="mt-3 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 transition hover:border-[#1E4FD8] hover:text-[#1E4FD8] disabled:opacity-50"
                      >
                        Use spoken answer: “{spokenCand.values.join(', ')}”
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </section>
      )}

      {/* 2. Site Hazards & Overlooked Risks */}
      {hazards.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1A3C]">
              <ShieldAlert size={16} className="text-rose-600" />
              Site Hazards &amp; Planner Warnings ({hazards.length})
            </div>
            <span className="text-xs text-slate-500">Click evidence to inspect grounded region</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {hazards.map((f) => (
              <li key={f.code} className="flex gap-3.5 px-4 py-3.5">
                <span className={`mt-0.5 h-fit w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center text-[10px] font-bold tracking-wide uppercase ${LEVEL[f.level]}`}>
                  {f.level}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {f.item_id ? (
                        <button className="text-left hover:text-[#1E4FD8] hover:underline" onClick={() => onJump(f.item_id!)}>
                          {f.text}
                        </button>
                      ) : (
                        f.text
                      )}
                    </span>
                    {f.impact && (
                      <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-rose-200 ring-inset">
                        {f.impact}
                      </span>
                    )}
                  </div>
                  {f.advice && <p className="mt-1 text-sm text-slate-600">{f.advice}</p>}
                  {f.evidence.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {f.evidence.map((e, i) => (
                        <EvidenceChip key={i} ev={e} onOpen={onOpenEvidence} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 3. Missing Required Photos — with Live Homeowner Request Loop */}
      {missingPhotos.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/70 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
              <Camera size={16} className="text-amber-600" />
              Missing Required Photos ({missingPhotos.length})
            </div>
            <span className="text-xs font-medium text-amber-800">Get them now to avoid a €250–€400 second visit</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {missingPhotos.map((f) => {
              const slotLabel = f.text.replace(/^Missing photo:\s*/, '')
              return (
                <li key={f.code} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{slotLabel}</div>
                    <div className="text-xs text-slate-500">Required before planner can finalize system design</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {f.item_id && (
                      <button
                        disabled={busy}
                        onClick={() => onRequestPhoto(f.item_id!, slotLabel)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1841B5] disabled:opacity-50"
                      >
                        <QrCode size={14} />Request from homeowner
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={onAddPhoto}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <ImagePlus size={14} />Upload here
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* 4. Missing Required Info & Needs Review — editable inline */}
      {(missingInfo.length > 0 || reviewItems.length > 0) && (
        <section className="space-y-2.5">
          <div className="px-1 text-sm font-bold text-[#0B1A3C]">
            Needs Quick Confirmation ({missingInfo.length + reviewItems.length})
          </div>
          {reviewItems.map(({ item, answer }) => (
            <ItemCard
              key={item.id}
              item={item}
              answer={answer}
              thumbs={thumbs}
              busy={busy}
              onOpen={onOpenEvidence}
              onPhoto={(pid) => onOpenPhoto(pid)}
              onCorrect={(v) => onCorrect(item.id, v)}
              onUnlock={() => onUnlock(item.id)}
              onAddPhoto={onAddPhoto}
            />
          ))}
          {missingInfo.map((f) => {
            const item = f.item_id ? itemMap[f.item_id] : undefined
            const answer = f.item_id ? result.items[f.item_id] : undefined
            if (!item || !answer) return null
            return (
              <ItemCard
                key={item.id}
                item={item}
                answer={answer}
                thumbs={thumbs}
                busy={busy}
                onOpen={onOpenEvidence}
                onPhoto={(pid) => onOpenPhoto(pid)}
                onCorrect={(v) => onCorrect(item.id, v)}
                onUnlock={() => onUnlock(item.id)}
                onAddPhoto={onAddPhoto}
              />
            )
          })}
        </section>
      )}
    </div>
  )
}

function SegmentRow({ idx, speaker, start, text, active, quote }: { idx: number; speaker: string; start: string | null; text: string; active: boolean; quote?: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (active) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [active, quote])
  const at = quote ? text.toLowerCase().indexOf(quote.toLowerCase()) : -1
  return (
    <div ref={ref} className={`rounded-xl px-2.5 py-2 text-sm transition ${active ? 'bg-amber-50 ring-1 ring-amber-300' : ''}`}>
      <div className="flex items-baseline gap-2 text-xs text-slate-500">
        <span className="font-mono text-slate-400">#{idx}</span>
        <span className={`font-semibold ${speaker.toLowerCase().startsWith('consultant') ? 'text-[#1E4FD8]' : 'text-emerald-700'}`}>{speaker}</span>
        {start && <span className="tabular-nums">{start}</span>}
      </div>
      <p className="mt-0.5 leading-relaxed text-slate-800">
        {at >= 0 && quote ? <>{text.slice(0, at)}<mark>{text.slice(at, at + quote.length)}</mark>{text.slice(at + quote.length)}</> : text}
      </p>
    </div>
  )
}

function ItemCard({
  item,
  answer,
  thumbs,
  busy,
  onCorrect,
  onUnlock,
  onOpen,
  onPhoto,
  onAddPhoto,
  onRequestPhoto,
}: {
  item: Item
  answer: ItemAnswer
  thumbs: Record<string, string>
  busy: boolean
  onCorrect: (v: string | string[] | null) => void
  onUnlock: () => void
  onOpen: (e: Evidence) => void
  onPhoto: (id: string) => void
  onAddPhoto: () => void
  onRequestPhoto?: () => void
}) {
  const [text, setText] = useState(typeof answer.value === 'string' ? answer.value : '')
  useEffect(() => { setText(typeof answer.value === 'string' ? answer.value : '') }, [answer.value])
  const list = Array.isArray(answer.value) ? answer.value : []
  const pill = (on: boolean) =>
    `rounded-full border px-3 py-1 text-xs font-medium transition disabled:opacity-60 ${
      on ? 'border-[#1E4FD8] bg-[#1E4FD8] text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-[#1E4FD8]'
    }`
  const source = { photo: 'Photo shows', transcript: 'Conversation says' } as const

  return (
    <div id={`item-${item.id}`} className="flex overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-2xs">
      <div className={`w-1 shrink-0 ${answer.status === 'missing' && !item.required ? OPTIONAL.bar : STATUS[answer.status].bar}`} />
      <div className="min-w-0 flex-1 p-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 text-sm font-semibold text-slate-900">
            {item.group && item.group !== item.label && <span className="mr-1.5 font-normal text-slate-400">{item.group} ·</span>}
            {item.label}
            {item.required && <span className="ml-1 text-rose-500" title="Required">*</span>}
            {item.description && <div className="mt-0.5 text-xs font-normal text-slate-500">{item.description}</div>}
          </div>
          <Confidence value={answer.status === 'corrected' || answer.type === 'Image' ? null : answer.confidence} />
          <StatusChip status={answer.status} optional={!item.required} />
        </div>

        <div className="mt-2.5">
          {item.type === 'Radio' && (
            <div className="flex flex-wrap gap-1.5">
              {item.options.map((o) => (
                <button key={o} disabled={busy || !!item.computed} className={pill(answer.value === o)} onClick={() => onCorrect(o)}>
                  {o}
                </button>
              ))}
            </div>
          )}
          {item.type === 'Checkbox' && (
            <div className="flex flex-wrap gap-1.5">
              {item.options.map((o) => (
                <button
                  key={o}
                  disabled={busy}
                  className={pill(list.includes(o))}
                  onClick={() => onCorrect(list.includes(o) ? list.filter((x) => x !== o) : [...list.filter((x) => x !== 'None' && o !== 'None'), o])}
                >
                  {o}
                </button>
              ))}
            </div>
          )}
          {item.type === 'Freetext' && (
            <div className="flex gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Not mentioned and not visible"
                disabled={busy}
                onKeyDown={(e) => { if (e.key === 'Enter' && text !== (answer.value ?? '')) onCorrect(text) }}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-[#1E4FD8]"
              />
              {text !== (answer.value ?? '') && <Button primary onClick={() => onCorrect(text)} disabled={busy}>Save</Button>}
            </div>
          )}
          {item.type === 'Image' && (
            <div className="flex flex-wrap items-center gap-2">
              {list.map((id) => (
                <button key={id} onClick={() => onPhoto(id)} className="relative overflow-hidden rounded-lg border border-slate-200 hover:border-[#1E4FD8]">
                  <img src={thumbs[id]} alt={id} className="h-16 w-24 object-cover" />
                  <span className="absolute top-0.5 left-0.5 rounded bg-[#0B1A3C]/85 px-1 text-[10px] text-white">{id}</span>
                </button>
              ))}
              <button
                onClick={onAddPhoto}
                disabled={busy}
                className="flex h-16 w-24 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 hover:border-[#1E4FD8] hover:text-[#1E4FD8]"
              >
                <Camera size={15} />{list.length ? 'Add' : 'Upload'}
              </button>
              {!list.length && onRequestPhoto && (
                <button
                  onClick={onRequestPhoto}
                  disabled={busy}
                  className="flex h-16 items-center gap-1.5 rounded-lg border border-blue-200 bg-[#EFF4FF] px-3 text-xs font-semibold text-[#1E4FD8] hover:bg-blue-100"
                >
                  <QrCode size={14} />Ask homeowner
                </button>
              )}
            </div>
          )}
          {item.type === 'Signature' && <p className="text-xs text-slate-500">Left empty on purpose. Signed in person on site.</p>}
        </div>

        {answer.status === 'conflict' && answer.candidates.length > 0 && (
          <div className="mt-3 rounded-xl bg-rose-50 p-2.5">
            <div className="text-xs font-medium text-rose-900">{answer.note}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {answer.candidates.map((c) => (
                <button
                  key={c.source}
                  disabled={busy}
                  onClick={() => onCorrect(item.type === 'Checkbox' ? c.values : c.values[0])}
                  className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs text-slate-800 hover:border-rose-400"
                >
                  {source[c.source]}: <span className="font-semibold">{c.values.join(', ')}</span>
                  <span className="ml-2 font-semibold text-rose-700 underline">use this</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {answer.status !== 'conflict' && answer.note && <p className="mt-2 text-xs text-slate-600">{answer.note}</p>}

        {(answer.evidence.length > 0 || answer.locked) && item.type !== 'Image' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {answer.evidence.map((e, i) => (
              <EvidenceChip key={i} ev={e} onOpen={onOpen} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
            ))}
            {answer.locked && (
              <button onClick={onUnlock} disabled={busy} className="text-xs text-slate-500 underline hover:text-slate-800">
                undo confirmation
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function NewVisit({
  checklists,
  onUploadedChecklist,
  onClose,
  onCreate,
}: {
  checklists: ChecklistMeta[]
  onUploadedChecklist: () => Promise<void>
  onClose: () => void
  onCreate: (title: string, transcript: string, files: File[], checklist?: string) => void
}) {
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [selectedChecklist, setSelectedChecklist] = useState(checklists[0]?.name ?? '')
  const [uploadingCl, setUploadingCl] = useState(false)
  const [clError, setClError] = useState<string | null>(null)
  const clInput = useRef<HTMLInputElement>(null)

  const handleUploadChecklist = async (f: File) => {
    setUploadingCl(true)
    setClError(null)
    try {
      const meta = await api.uploadChecklist(f)
      await onUploadedChecklist()
      setSelectedChecklist(meta.name)
    } catch (e) {
      setClError((e as Error).message)
    } finally {
      setUploadingCl(false)
    }
  }

  return (
    <Modal title="New site visit" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <label className="block">
          <span className="font-semibold text-slate-800">Customer or address</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Müller, Lindenweg 4"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-[#1E4FD8]"
          />
        </label>

        <div>
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800">Checklist template</span>
            <button
              type="button"
              onClick={() => clInput.current?.click()}
              disabled={uploadingCl}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E4FD8] hover:underline"
            >
              <FileUp size={13} />{uploadingCl ? 'Loading JSON…' : 'Upload any Reonic JSON'}
            </button>
            <input
              ref={clInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleUploadChecklist(f) }}
            />
          </div>
          <select
            value={selectedChecklist}
            onChange={(e) => setSelectedChecklist(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-[#1E4FD8]"
          >
            {checklists.map((c) => (
              <option key={c.name} value={c.name}>
                {c.title} ({c.items} fields, {c.photo_slots} photo slots){c.custom ? ' · Custom JSON' : ''}
              </option>
            ))}
          </select>
          {clError && <p className="mt-1 text-xs text-rose-600">{clError}</p>}
        </div>

        <label className="block">
          <span className="font-semibold text-slate-800">Site photos</span>
          <span className="ml-2 text-xs text-slate-500">unsorted, any angle</span>
          <input
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => setFiles([...(e.target.files ?? [])])}
            className="mt-1 block w-full rounded-xl border border-dashed border-slate-300 p-4 text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-[#0B1A3C] file:px-3 file:py-1.5 file:text-white"
          />
          {files.length > 0 && <span className="mt-1 block text-xs text-slate-500">{files.length} photo{files.length > 1 ? 's' : ''} selected</span>}
        </label>

        <label className="block">
          <span className="font-semibold text-slate-800">Conversation transcript</span>
          <span className="ml-2 text-xs text-slate-500">“Speaker: text” lines or Reonic JSON</span>
          <textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={5}
            placeholder={'Consultant: Do you own the house?\nHomeowner: Yes, since 1994.'}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs outline-none focus:border-[#1E4FD8]"
          />
        </label>

        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button primary disabled={!files.length && !transcript.trim()} onClick={() => onCreate(title, transcript, files, selectedChecklist || undefined)}>
            <Sparkles size={15} />Fill checklist
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function NoteModal({ onClose, onSave, voice }: { onClose: () => void; onSave: (text: string) => void; voice: boolean }) {
  const [text, setText] = useState('')
  const [state, setState] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const audioFile = useRef<HTMLInputElement>(null)

  const send = async (audio: Blob, name?: string) => {
    setState('transcribing')
    setProblem(null)
    try {
      const { text: heard } = await api.transcribe(audio, name)
      setText((t) => (t.trim() ? `${t.trim()} ${heard}` : heard))
    } catch (e) {
      setProblem((e as Error).message)
    } finally {
      setState('idle')
    }
  }

  const record = async () => {
    if (state === 'recording') return recorder.current?.stop()
    setProblem(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      const rec = new MediaRecorder(stream)
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        send(new Blob(chunks, { type: rec.mimeType }), rec.mimeType.includes('mp4') ? 'note.m4a' : 'note.webm')
      }
      recorder.current = rec
      rec.start()
      setState('recording')
    } catch {
      setProblem('No microphone access. Allow the microphone, or upload an audio clip instead.')
    }
  }

  return (
    <Modal title="On-Site Voice Note (Gradium STT)" onClose={onClose}>
      <p className="text-sm text-slate-600">
        Record a quick update on site. Only the new segment is analyzed (~5 s) and the checklist updates incrementally without overwriting your confirmations.
      </p>
      {voice && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            onClick={record}
            disabled={state === 'transcribing'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              state === 'recording' ? 'animate-pulse bg-rose-600' : 'bg-[#0B1A3C] hover:bg-[#1E4FD8]'
            }`}
          >
            {state === 'recording' ? <><Square size={14} />Stop recording</> : <><Mic size={15} />Record voice note</>}
          </button>
          <Button onClick={() => audioFile.current?.click()} disabled={state !== 'idle'}>Upload audio</Button>
          <input ref={audioFile} type="file" accept="audio/*,video/webm" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f, f.name) }} />
          {state === 'transcribing' && (
            <span className="inline-flex items-center gap-1.5 text-sm text-[#1E4FD8]">
              <Loader2 size={14} className="animate-spin" />Transcribing with Gradium…
            </span>
          )}
        </div>
      )}
      {problem && <p className="mt-2 text-sm text-rose-700">{problem}</p>}
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="e.g. Opened the house connection box: main fuse is 3 x 35 A. Customer also decided to skip the wallbox."
        className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#1E4FD8]"
      />
      {voice && <p className="mt-1 text-xs text-slate-500">Review numbers and serial IDs before applying to the checklist.</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!text.trim() || state !== 'idle'} onClick={() => onSave(text)}>
          Apply to checklist
        </Button>
      </div>
    </Modal>
  )
}
