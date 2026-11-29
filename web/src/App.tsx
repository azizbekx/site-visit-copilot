import {
  Activity,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  FileJson,
  FileUp,
  Home,
  ImagePlus,
  Link2,
  Loader2,
  MessageCircle,
  Mic,
  MoreHorizontal,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnnotatedPhoto, extractPhotoBoxes, PhotoAnalysisDetails } from './AnnotatedPhoto'
import Board from './Board'
import { House, HouseLegend } from './House'
import { ItemCard } from './ItemControls'
import {
  api,
  type AppStatus,
  type ChecklistMeta,
  type Evidence,
  type EvalSummary,
  type Item,
  type Payload,
  type PhotoReading,
  type StreamEvent,
  type VisitSummary,
  type ZoneId,
} from './api'
import { type MissingCandidate, RequestPhotoModal } from './RequestPhotoModal'
import Scoreboard from './Scoreboard'
import { Button, Modal, ReonicMark } from './ui'
import { type GlobalDrawerMode, VisitInspector } from './VisitInspector'

type Focus = { photo?: string; segment?: number; quote?: string | null; box?: number[] | null }
type WorkspaceMode = 'overview' | 'checklist'
type ChecklistFilter = 'all' | 'attention' | 'verified' | 'missing'

interface LiveProgress {
  totalPhotos: number
  photos: PhotoReading[]
  transcriptDone: boolean
  transcriptDetail: string
  reconcileDone: boolean
}

export default function App() {
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [checklists, setChecklists] = useState<ChecklistMeta[]>([])
  const [evalBadge, setEvalBadge] = useState<{ pct: number; total: number } | null>(null)
  const [visits, setVisits] = useState<VisitSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [payload, setPayload] = useState<Payload | null>(null)
  const [page, setPage] = useState<'board' | 'visit' | 'scoreboard'>('board')
  const [zone, setZone] = useState<ZoneId | null>(null)
  const [activeItemId, setActiveItemId] = useState<string | null>(null)
  const [highlightedItem, setHighlightedItem] = useState<string | null>(null)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('overview')
  const [clFilter, setClFilter] = useState<ChecklistFilter>('all')
  const [hideOptional, setHideOptional] = useState(true)
  const [showTrace, setShowTrace] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [live, setLive] = useState<LiveProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState<Focus>({})
  const [globalDrawer, setGlobalDrawer] = useState<GlobalDrawerMode | null>(null)
  const [lightbox, setLightbox] = useState<{ photoId: string; box?: number[] | null } | null>(null)
  const [creating, setCreating] = useState(false)
  const [noting, setNoting] = useState(false)
  const [askModal, setAskModal] = useState<{ focusItemId?: string | null } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const linked = useRef(new URLSearchParams(window.location.hash.slice(1)).get('visit'))
  const linkedZone = useRef(new URLSearchParams(window.location.hash.slice(1)).get('zone') as ZoneId | null)

  const refresh = useCallback(() => api.visits().then(setVisits), [])
  const refreshChecklists = useCallback(() => api.checklists().then(setChecklists), [])

  useEffect(() => {
    api.status().then(setStatus)
    api.labels().then(setLabels)
    refreshChecklists()
    api.evals()
      .then((d: Record<string, EvalSummary>) => {
        const s = d.gemini ?? Object.values(d)[0]
        if (s && s.total > 0) setEvalBadge({ pct: Math.round((s.passed / s.total) * 100), total: s.total })
      })
      .catch(() => {})
    api.visits().then((v) => {
      setVisits(v)
      const wanted = linked.current
      linked.current = null
      if (wanted && v.some((x) => x.id === wanted)) {
        setSelected(wanted)
        setPage('visit')
      }
    })
  }, [refreshChecklists])

  useEffect(() => {
    if (!selected) return
    setPayload(null)
    setFocus({})
    setActiveItemId(null)
    setWorkspaceMode('overview')
    setGlobalDrawer(null)
    setMenuOpen(false)
    setShowTrace(false)
    setZone(linkedZone.current)
    linkedZone.current = null
    api.visit(selected).then(setPayload).catch((e) => setError(e.message))
  }, [selected])

  // Press Escape to close the floating inspector back to the full immersive house
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (lightbox || creating || noting || askModal) return
      setZone(null)
      setActiveItemId(null)
      setGlobalDrawer(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox, creating, noting, askModal])

  useEffect(() => {
    if (linked.current) return
    const hash = page === 'visit' && selected ? `#visit=${selected}` : ''
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash || window.location.pathname)
  }, [page, selected])

  useEffect(() => {
    if (page !== 'board') return
    const timer = window.setInterval(() => {
      refresh().catch(() => {})
    }, 5000)
    return () => window.clearInterval(timer)
  }, [page, refresh])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  const openVisit = useCallback((id: string) => {
    setSelected(id)
    setPage('visit')
  }, [])

  const act = useCallback(
    async (label: string, fn: () => Promise<Payload>) => {
      setBusy(label)
      setError(null)
      try {
        const p = await fn()
        setPayload(p)
        if (p.visit.id !== selected) setSelected(p.visit.id)
        setPage('visit')
        await refresh()
        return p
      } catch (e) {
        setError((e as Error).message)
      } finally {
        setBusy(null)
      }
    },
    [refresh, selected],
  )

  const runLiveStream = useCallback(
    async (visitId: string, fresh: boolean) => {
      setBusy(fresh ? 'Analyzing photos & conversation' : 'Filling checklist')
      setError(null)
      setLive({
        totalPhotos: payload?.visit.photos.length ?? 0,
        photos: [],
        transcriptDone: false,
        transcriptDetail: '',
        reconcileDone: false,
      })
      try {
        const p = await api.runStream(visitId, fresh, (ev: StreamEvent) => {
          if (ev.type === 'start') {
            setLive({ totalPhotos: ev.total_photos, photos: [], transcriptDone: false, transcriptDetail: '', reconcileDone: false })
          } else if (ev.type === 'photo') {
            setLive((prev) =>
              prev ? { ...prev, photos: [...prev.photos.filter((x) => x.photo_id !== ev.photo.photo_id), ev.photo] } : prev,
            )
          } else if (ev.type === 'transcript') {
            setLive((prev) =>
              prev ? { ...prev, transcriptDone: true, transcriptDetail: ev.detail ?? `${ev.statements} statements` } : prev,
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
    },
    [payload?.visit.photos.length, refresh],
  )

  const visit = payload?.visit
  const result = payload?.result
  const checklist = payload?.checklist
  const thumbs = useMemo(
    () => Object.fromEntries((visit?.photos ?? []).map((p) => [p.id, `${p.url}${p.url.includes('?') ? '&' : '?'}w=320`])),
    [visit],
  )

  const itemMap = useMemo(() => {
    const m: Record<string, Item> = {}
    checklist?.blocks.forEach((b) => b.segments.forEach((s) => s.items.forEach((i) => { m[i.id] = i })))
    return m
  }, [checklist])

  const required = useMemo(() => Object.fromEntries(Object.values(itemMap).map((i) => [i.id, i.required])), [itemMap])

  const inZone = (itemId?: string | null) => !zone || (!!itemId && payload?.item_zones[itemId] === zone)

  // Ordered open issue IDs (conflicts -> needs_human -> missing photos -> missing info) for effortless stepping
  const openIssueIds = useMemo(() => {
    if (!result) return []
    const items = Object.values(result.items).filter((a) => itemMap[a.item_id] && a.status !== 'skipped')
    const conflicts = items.filter((a) => a.status === 'conflict').map((a) => a.item_id)
    const reviews = items.filter((a) => a.status === 'needs_human').map((a) => a.item_id)
    const missingPhotos = items
      .filter((a) => a.status === 'missing' && itemMap[a.item_id].required && itemMap[a.item_id].type === 'Image')
      .map((a) => a.item_id)
    const missingInfo = items
      .filter((a) => a.status === 'missing' && itemMap[a.item_id].required && itemMap[a.item_id].type !== 'Image')
      .map((a) => a.item_id)
    return [...conflicts, ...reviews, ...missingPhotos, ...missingInfo]
  }, [result, itemMap])

  const stats = useMemo(() => {
    const items = Object.values(result?.items ?? {})
    let filled = 0
    let conflicts = 0
    let missingReq = 0
    let review = 0
    let totalTracked = 0
    let hiddenOptional = 0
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
      } else if (a.status === 'missing' && !isReq) {
        hiddenOptional++
      }
    }
    const flags = result?.flags ?? []
    const highHazards = flags.filter((f) => f.level === 'high' && !f.code.startsWith('conflict:'))
    const otherHazards = flags.filter(
      (f) => f.level !== 'high' && !f.code.startsWith('missing_') && !f.code.startsWith('needs_human:') && !f.code.startsWith('read_failed:'),
    )
    const missingPhotoFlags = flags.filter((f) => f.code.startsWith('missing_photo:'))
    const missingInfoFlags = flags.filter((f) => f.code.startsWith('missing_info:'))
    const ready = payload?.overview.stage === 'ready' || payload?.overview.stage === 'done'
    const pct = totalTracked > 0 ? Math.round((filled / totalTracked) * 100) : 100
    return {
      filled,
      conflicts,
      missingReq,
      review,
      totalTracked,
      hiddenOptional,
      highHazards,
      otherHazards,
      missingPhotoFlags,
      missingInfoFlags,
      ready,
      pct,
    }
  }, [result, required, payload?.overview.stage])

  const canEditSources = visit?.kind === 'upload'

  const requireEditable = (): string | null => {
    if (!visit) return null
    if (visit.kind === 'upload') return visit.id
    setError('Benchmark fixtures are read-only so validation scores stay clean. Create or edit customer visits from the Visits board.')
    return null
  }

  const missingCandidates = useMemo<MissingCandidate[]>(() => {
    if (!result || !payload) return []
    const zoneLabelById = Object.fromEntries(payload.overview.zones.map((z) => [z.id, z.label]))
    const list: MissingCandidate[] = []
    for (const a of Object.values(result.items)) {
      const item = itemMap[a.item_id]
      if (!item || a.status !== 'missing' || !item.required || item.type === 'Signature') continue
      list.push({
        item_id: item.id,
        label: item.label,
        kind: item.type === 'Image' ? 'photo' : 'info',
        item_type: item.type,
        options: item.options,
        zone_label: zoneLabelById[payload.item_zones[item.id]],
        required: item.required,
      })
    }
    // Missing photos first, then missing questions
    return list.sort((a, b) => Number(b.kind === 'photo') - Number(a.kind === 'photo'))
  }, [result, payload, itemMap])

  const closeDrawer = useCallback(() => {
    setZone(null)
    setActiveItemId(null)
    setGlobalDrawer(null)
  }, [])

  const openEvidence = (ev: Evidence) => {
    if (ev.photo_id) {
      setFocus({ photo: ev.photo_id, box: ev.box_2d })
      setLightbox({ photoId: ev.photo_id, box: ev.box_2d })
    } else if (ev.segment != null) {
      setGlobalDrawer('transcript')
      setFocus({ segment: ev.segment, quote: ev.quote })
    }
  }

  const inspectItemInPlace = (itemId: string) => {
    const z = payload?.item_zones[itemId]
    if (z) setZone(z)
    setActiveItemId(itemId)
    setGlobalDrawer(null)
  }

  const jumpToChecklistItem = (itemId: string) => {
    setWorkspaceMode('checklist')
    setClFilter('all')
    closeDrawer()
    setHideOptional(false)
    setHighlightedItem(itemId)
    setTimeout(() => {
      document.getElementById(`item-${itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
    setTimeout(() => setHighlightedItem((cur) => (cur === itemId ? null : cur)), 2400)
  }

  const openAskHomeowner = (focusItemId?: string | null) => {
    setAskModal({ focusItemId: focusItemId ?? null })
  }

  const drawerOpen = !!zone || !!activeItemId || !!globalDrawer

  const handleMarkDone = async () => {
    if (!visit) return
    setBusy('Closing visit')
    try {
      await api.markDone(visit.id)
      const freshPayload = await api.visit(visit.id)
      setPayload(freshPayload)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const handleReopen = async () => {
    if (!visit) return
    setBusy('Reopening visit')
    try {
      await api.reopen(visit.id)
      const freshPayload = await api.visit(visit.id)
      setPayload(freshPayload)
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const stage = payload?.overview.stage
  const isHeldOut = !!visit?.id.includes('held_out')

  return (
    <div className="flex h-full flex-col bg-[#F5F7FA]">
      {/* Unified Top Bar */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-4">
        {/* Left: Brand + Navigation / Breadcrumb */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setPage('board')
              refresh()
            }}
            className="flex shrink-0 items-center gap-2 text-left transition hover:opacity-80"
          >
            <ReonicMark className="h-5 w-5" />
            <span className="text-[13px] font-semibold tracking-tight text-slate-900">Site Visit Copilot</span>
          </button>

          <span className="h-4 w-px shrink-0 bg-slate-200" />

          {page === 'visit' ? (
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
              <button
                type="button"
                onClick={() => {
                  setPage('board')
                  refresh()
                }}
                className="shrink-0 font-medium text-slate-500 transition hover:text-slate-900"
              >
                Visits
              </button>
              <span className="text-slate-300">/</span>
              <span
                className="truncate font-semibold text-slate-900"
                title={visit?.description || (payload?.overview.subtitle ? `${payload.overview.customer} · ${payload.overview.subtitle}` : undefined)}
              >
                {payload ? payload.overview.customer : 'Loading…'}
              </span>
              {checklist && (
                <span className="hidden truncate text-xs text-slate-400 xl:inline">· {checklist.title}</span>
              )}
              {isHeldOut && (
                <span
                  className="hidden shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 sm:inline"
                  title={visit?.description}
                >
                  Held-out
                </span>
              )}
              {visit?.kind === 'test' && (
                <span
                  className="hidden shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 sm:inline"
                  title="Ground-truth benchmark fixture from Validation"
                >
                  Benchmark
                </span>
              )}
            </nav>
          ) : (
            <nav aria-label="Main navigation" className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setPage('board')
                  refresh()
                }}
                className={`rounded-md px-2.5 py-1 text-[13px] font-medium transition ${
                  page === 'board' ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                Visits
              </button>
              <button
                type="button"
                onClick={() => setPage('scoreboard')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px] font-medium transition ${
                  page === 'scoreboard' ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                Validation
                {evalBadge && (
                  <span className="text-[11px] font-normal text-slate-400 tabular-nums">{evalBadge.pct}%</span>
                )}
              </button>
            </nav>
          )}
        </div>

        {/* Center: Visit View Switcher */}
        {page === 'visit' && visit && checklist && result && (
          <div className="hidden rounded-lg bg-slate-100 p-0.5 text-xs font-medium md:inline-flex">
            <button
              type="button"
              onClick={() => setWorkspaceMode('overview')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                workspaceMode === 'overview'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Home size={13} />
              House
              {openIssueIds.length > 0 && (
                <span className="text-[11px] font-semibold text-rose-600 tabular-nums">{openIssueIds.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('checklist')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                workspaceMode === 'checklist'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <ClipboardList size={13} />
              Checklist
              <span className="text-[11px] font-normal text-slate-400 tabular-nums">
                {stats.filled}/{stats.totalTracked}
              </span>
            </button>
          </div>
        )}

        {/* Right: Contextual Actions */}
        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          {busy && (
            <span className="mr-1 inline-flex items-center gap-1.5 text-slate-500">
              <Loader2 size={13} className="animate-spin text-[#1E4FD8]" />
              <span className="hidden sm:inline">{busy}…</span>
            </span>
          )}

          {page === 'visit' && visit && checklist ? (
            <>
              {canEditSources && (
                <>
                  <button
                    type="button"
                    onClick={() => setNoting(true)}
                    disabled={!!busy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                  >
                    <Mic size={13} className="text-slate-500" />
                    <span className="hidden sm:inline">{status?.gradium ? 'Voice note' : 'Add note'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={!!busy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                  >
                    <ImagePlus size={13} className="text-slate-500" />
                    <span className="hidden sm:inline">Add photo</span>
                  </button>
                </>
              )}

              {/* Secondary Actions Overflow Menu */}
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  aria-label="More visit actions"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                >
                  <MoreHorizontal size={15} />
                </button>
                {menuOpen && (
                  <div className="animate-fade-in absolute right-0 z-30 mt-1.5 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-xs shadow-lg">
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => {
                        setMenuOpen(false)
                        runLiveStream(visit.id, !!result)
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RotateCcw size={13} className="text-slate-400" />
                      {result ? 'Re-run live with Gemini' : 'Fill checklist live'}
                    </button>
                    {result && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false)
                          setShowTrace((v) => !v)
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Activity size={13} className="text-slate-400" />
                        {showTrace ? 'Hide pipeline trace' : `Pipeline trace (${result.trace.length} steps)`}
                      </button>
                    )}
                    {(visit.checklist === 'reonic' || visit.checklist === 'wallbox_battery' || visit.checklist.startsWith('custom_')) && result && (
                      <a
                        href={`/api/visits/${visit.id}/export`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => setMenuOpen(false)}
                        className="flex w-full items-center gap-2 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <FileJson size={13} className="text-slate-400" />
                        Export Reonic JSON
                      </a>
                    )}
                    {visit.kind === 'upload' && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={async () => {
                          setMenuOpen(false)
                          await api.remove(visit.id)
                          setVisits(await api.visits())
                          setSelected(null)
                          setPage('board')
                        }}
                        className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left font-medium text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={13} />
                        Delete visit
                      </button>
                    )}
                    {status && (
                      <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2 text-[11px] text-slate-400">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            status.default_provider === 'gemini' ? 'bg-emerald-500' : 'bg-amber-400'
                          }`}
                        />
                        {status.default_provider === 'gemini' ? 'Gemini pipeline' : 'Offline stand-in'}
                        {status.gradium && ' · Gradium STT'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Contextual Primary CTA */}
              {!result ? (
                <Button primary size="sm" onClick={() => runLiveStream(visit.id, false)} disabled={!!busy}>
                  <Play size={13} />Fill checklist
                </Button>
              ) : stage === 'ready' ? (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={handleMarkDone}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 size={13} />Mark done
                </button>
              ) : stage === 'done' ? (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={handleReopen}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  <Undo2 size={13} />Reopen
                </button>
              ) : null}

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
            </>
          ) : (
            <>
              {status && (
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400"
                  title={
                    status.default_provider === 'gemini'
                      ? `Connected: Gemini${status.gradium ? ' + Gradium STT' : ''}`
                      : 'Running in offline stand-in mode'
                  }
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      status.default_provider === 'gemini' ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                </span>
              )}
              {page === 'board' && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-3 font-medium text-white transition hover:bg-[#1841B5]"
                >
                  <Plus size={14} />New visit
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
          <XCircle size={14} />
          <span className="flex-1">{error}</span>
          <button type="button" className="font-semibold underline" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {page === 'scoreboard' ? (
        <Scoreboard labels={labels} onOpenVisit={openVisit} onError={setError} />
      ) : page === 'board' ? (
        <Board
          visits={visits}
          busy={!!busy}
          onOpen={openVisit}
          onRefresh={refresh}
          onDone={(id) => api.markDone(id).then(refresh).catch((e) => setError(e.message))}
          onReopen={(id) => api.reopen(id).then(refresh).catch((e) => setError(e.message))}
        />
      ) : !visit || !checklist ? (
        <div className="flex flex-1 items-center justify-center text-sm text-slate-500">Loading site visit…</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Compact mobile view switcher */}
          {result && (
            <div className="flex shrink-0 items-center justify-center border-b border-slate-200/80 bg-white px-4 py-1.5 md:hidden">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('overview')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition ${
                    workspaceMode === 'overview' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  <Home size={13} />House
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('checklist')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition ${
                    workspaceMode === 'checklist' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  <ClipboardList size={13} />Checklist
                </button>
              </div>
            </div>
          )}

          {/* Optional Collapsible Pipeline Trace Strip */}
          {showTrace && result && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200/80 bg-slate-50 px-4 py-2 text-xs">
              <span className="font-semibold text-slate-500">Pipeline:</span>
              {result.trace.map((s, i) => (
                <span
                  key={s.name}
                  className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-0.5 text-slate-600 ring-1 ring-slate-200/80"
                >
                  <span className="font-semibold text-[#0B1A3C]">{i + 1}. {s.name}</span>
                  <span>{s.detail}</span>
                  <span className="font-mono text-slate-400">
                    {s.ms < 1000 ? `${s.ms}ms` : `${(s.ms / 1000).toFixed(1)}s`}
                  </span>
                </span>
              ))}
              <button type="button" onClick={() => setShowTrace(false)} className="ml-auto text-slate-400 hover:text-slate-700">
                <X size={14} />
              </button>
            </div>
          )}

          {/* Live SSE Streaming Progress */}
          {live && (
            <div className="shrink-0 border-b border-blue-200 bg-white px-4 py-3">
              <LivePipelinePanel live={live} thumbs={thumbs} labels={labels} />
            </div>
          )}

          {/* Unrun Empty State */}
          {!result && !live ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF4FF] text-[#1E4FD8]">
                  <Sparkles size={22} />
                </div>
                <h2 className="mt-3 text-base font-bold text-[#0B1A3C]">Ready to analyse this site visit</h2>
                <p className="mt-1 text-sm text-slate-600">
                  {visit.photos.length} unsorted photos and {visit.transcript.length} conversation segments will be read independently and cross-checked.
                </p>
                <div className="mt-4 inline-block">
                  <Button primary onClick={() => runLiveStream(visit.id, false)} disabled={!!busy}>
                    <Play size={14} />Fill checklist live
                  </Button>
                </div>
                {visit.photos.length > 0 && (
                  <div className="mt-6 flex flex-wrap justify-center gap-2">
                    {visit.photos.slice(0, 8).map((p) => (
                      <img key={p.id} src={`${p.url}?w=240`} alt={p.id} className="h-16 w-24 rounded-lg border border-slate-200 object-cover" />
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            result && (
              /* Full-Viewport Workspace */
              <div className="relative flex min-h-0 flex-1 overflow-hidden">
                {workspaceMode === 'overview' ? (
                  /* Spatial 3D House Canvas */
                  <section
                    onClick={(e) => {
                      if (!drawerOpen) return
                      const target = e.target as HTMLElement
                      if (!target.closest('button, a, .house-zone, aside')) {
                        closeDrawer()
                      }
                    }}
                    className={`drafting-surface relative flex min-h-0 flex-1 flex-col justify-between overflow-hidden transition-[padding] duration-200 ease-out ${
                      drawerOpen ? 'lg:pr-[468px]' : ''
                    }`}
                  >
                    {/* Clean Flush Status & Media Strip */}
                    <div className="z-10 flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-slate-200/80 bg-white/95 px-4 py-1.5 backdrop-blur">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200">
                            <span
                              className={`block h-full rounded-full transition-all ${stats.ready ? 'bg-emerald-500' : 'bg-[#1E4FD8]'}`}
                              style={{ width: `${stats.pct}%` }}
                            />
                          </span>
                          <span className="font-medium text-slate-800 tabular-nums">
                            {stats.filled}/{stats.totalTracked}
                          </span>
                          <span className="text-slate-400">verified</span>
                        </div>

                        {(stats.conflicts > 0 || stats.missingPhotoFlags.length > 0 || stats.review > 0 || stats.highHazards.length > 0 || stats.ready) && (
                          <span className="h-3.5 w-px bg-slate-200" />
                        )}

                        {stats.ready && stats.conflicts === 0 && stats.missingPhotoFlags.length === 0 && stats.review === 0 && stats.highHazards.length === 0 && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            Ready for planner
                          </span>
                        )}

                        {stats.conflicts > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const first = Object.values(result.items).find((a) => a.status === 'conflict')
                              if (first) inspectItemInPlace(first.item_id)
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-rose-700 transition hover:bg-rose-50"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                            {stats.conflicts} conflict{stats.conflicts > 1 ? 's' : ''}
                          </button>
                        )}
                        {stats.missingPhotoFlags.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const id = stats.missingPhotoFlags[0].item_id
                              if (id) inspectItemInPlace(id)
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-amber-800 transition hover:bg-amber-50"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                            {stats.missingPhotoFlags.length} missing photo{stats.missingPhotoFlags.length > 1 ? 's' : ''}
                          </button>
                        )}
                        {stats.review > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const first = Object.values(result.items).find((a) => a.status === 'needs_human')
                              if (first) inspectItemInPlace(first.item_id)
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-indigo-700 transition hover:bg-indigo-50"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                            {stats.review} to review
                          </button>
                        )}
                        {stats.highHazards.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const hz = payload.overview.zones.find((z) => z.hazards.some((h) => h.level === 'high'))
                              if (hz) {
                                setZone(hz.id)
                                setActiveItemId(null)
                                setGlobalDrawer(null)
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium text-slate-700 transition hover:bg-slate-100"
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
                            {stats.highHazards.length} hazard{stats.highHazards.length > 1 ? 's' : ''}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => setGlobalDrawer(globalDrawer === 'photos' ? null : 'photos')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                            globalDrawer === 'photos'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          <Camera size={13} />
                          Photos
                          <span className={`text-[11px] font-normal tabular-nums ${globalDrawer === 'photos' ? 'text-slate-300' : 'text-slate-400'}`}>
                            {visit.photos.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setGlobalDrawer(globalDrawer === 'transcript' ? null : 'transcript')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                            globalDrawer === 'transcript'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          <MessageCircle size={13} />
                          Chat
                          <span className={`text-[11px] font-normal tabular-nums ${globalDrawer === 'transcript' ? 'text-slate-300' : 'text-slate-400'}`}>
                            {visit.transcript.length}
                          </span>
                        </button>
                        {payload.score && (
                          <button
                            type="button"
                            onClick={() => setGlobalDrawer(globalDrawer === 'checks' ? null : 'checks')}
                            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                              globalDrawer === 'checks'
                                ? 'bg-slate-900 text-white'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            Checks
                            <span className={`text-[11px] font-normal tabular-nums ${globalDrawer === 'checks' ? 'text-emerald-300' : 'text-slate-400'}`}>
                              {payload.score.passed}/{payload.score.total}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Centered 3D Isometric House */}
                    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-2">
                      <div className={`w-full transition-all duration-200 ${drawerOpen ? 'max-w-[760px]' : 'max-w-[880px]'}`}>
                        <House
                          zones={payload.overview.zones}
                          profile={payload.overview.house}
                          selected={zone}
                          onSelect={(z) => {
                            setZone(z)
                            setActiveItemId(null)
                            setGlobalDrawer(null)
                          }}
                        />
                      </div>
                      {payload.overview.house?.derived && ((payload.overview.house.trait_items?.length ?? 0) > 0 || payload.overview.house.traits.length > 0) && (
                        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                          <span className="text-[11px] text-slate-400">Site profile:</span>
                          {(payload.overview.house.trait_items ?? payload.overview.house.traits.map((label) => ({ label, source: 'photo' as const, detail: undefined }))).map((t) => {
                            const tone =
                              t.source === 'conflict'
                                ? 'border-rose-200 bg-rose-50/80 text-rose-700'
                                : t.source === 'transcript'
                                  ? 'border-dashed border-slate-300/80 bg-white/70 text-slate-500'
                                  : 'border-slate-200/80 bg-white/80 text-slate-600'
                            const suffix = t.source === 'conflict' ? ' · conflict' : t.source === 'transcript' ? ' · said only' : ''
                            const tip =
                              t.detail ??
                              (t.source === 'conflict'
                                ? 'Photos or conversation disagree on this item'
                                : t.source === 'transcript'
                                  ? 'Mentioned in conversation, not visible in uploaded photos'
                                  : 'Confirmed in uploaded site photos')
                            return (
                              <span
                                key={`${t.label}-${t.source}`}
                                title={tip}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${tone}`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    t.source === 'conflict' ? 'bg-rose-500' : t.source === 'transcript' ? 'bg-slate-400' : 'bg-emerald-500'
                                  }`}
                                />
                                {t.label}
                                {suffix && <span className="text-[10px] opacity-75">{suffix}</span>}
                              </span>
                            )
                          })}
                        </div>
                      )}
                      {!drawerOpen && (
                        <p className="mt-2 text-xs text-slate-400">
                          Click any area on the house to inspect its photos &amp; messages
                        </p>
                      )}
                    </div>

                    {/* Bottom Legend + Unified Ask Homeowner + Step-Through CTA */}
                    <div className="z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-white/90 px-4 py-2 backdrop-blur">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <HouseLegend />
                        <span
                          className="hidden cursor-help text-[11px] text-slate-400 xl:inline"
                          title={
                            payload.overview.house?.derived
                              ? 'Parametric schematic adapted from this visit’s photos, checklist answers, and hazards.'
                              : 'Schematic of a typical home used to group checklist items spatially.'
                          }
                        >
                          · {payload.overview.house?.derived ? 'Evidence-adapted schematic' : 'Schematic view'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {missingCandidates.length > 0 && (
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => openAskHomeowner(null)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-[#EFF4FF] px-3 py-1.5 text-xs font-semibold text-[#1E4FD8] transition hover:bg-blue-100 disabled:opacity-50"
                          >
                            <Link2 size={13} />
                            Ask homeowner ({missingCandidates.length} missing)
                          </button>
                        )}
                        {openIssueIds.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              const next = activeItemId
                                ? openIssueIds[(openIssueIds.indexOf(activeItemId) + 1) % openIssueIds.length]
                                : openIssueIds[0]
                              inspectItemInPlace(next)
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1A3C] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#1E4FD8]"
                          >
                            {activeItemId ? 'Next open issue' : `Review ${openIssueIds.length} open issue${openIssueIds.length > 1 ? 's' : ''}`}
                            <ArrowRight size={13} />
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                            <Check size={14} strokeWidth={2.5} />All required items verified
                          </span>
                        )}
                      </div>
                    </div>
                  </section>
                ) : (
                  /* Full Checklist Form (smoothly makes room if floating evidence drawer opens) */
                  <section
                    className={`flex min-h-0 flex-1 flex-col bg-[#F5F7FA] transition-[padding] duration-200 ease-out ${
                      drawerOpen ? 'lg:pr-[468px]' : ''
                    }`}
                  >
                    <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1">
                        {([
                          ['all', 'All fields'],
                          ['attention', 'Needs attention'],
                          ['verified', 'Verified'],
                          ['missing', 'Missing'],
                        ] as [ChecklistFilter, string][]).map(([f, lbl]) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setClFilter(f)}
                            className={`rounded-md px-2.5 py-1 font-medium transition ${
                              clFilter === f
                                ? 'bg-slate-100 text-slate-900'
                                : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                        {zone && (
                          <button
                            type="button"
                            onClick={() => setZone(null)}
                            className="ml-1 inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-1 font-medium text-[#1E4FD8] hover:bg-blue-100"
                          >
                            {payload.overview.zones.find((z) => z.id === zone)?.label}
                            <X size={11} />
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-500 hover:text-slate-700">
                          <input
                            type="checkbox"
                            checked={hideOptional}
                            onChange={(e) => setHideOptional(e.target.checked)}
                            className="rounded border-slate-300 accent-[#1E4FD8]"
                          />
                          Hide empty optional
                          {stats.hiddenOptional > 0 && (
                            <span className="text-slate-400 tabular-nums">({stats.hiddenOptional})</span>
                          )}
                        </label>
                        {missingCandidates.length > 0 && (
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={() => openAskHomeowner(null)}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-[#EFF4FF] px-2.5 py-1 text-xs font-medium text-[#1E4FD8] hover:bg-blue-100 disabled:opacity-50"
                          >
                            <Link2 size={12} />Ask homeowner ({missingCandidates.length})
                          </button>
                        )}
                        <div className="flex items-center gap-1 font-medium">
                          <button
                            type="button"
                            onClick={() => setGlobalDrawer(globalDrawer === 'photos' ? null : 'photos')}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                              globalDrawer === 'photos' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <Camera size={12} />
                            <span className="tabular-nums">{visit.photos.length}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setGlobalDrawer(globalDrawer === 'transcript' ? null : 'transcript')}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition ${
                              globalDrawer === 'transcript' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                          >
                            <MessageCircle size={12} />
                            <span className="tabular-nums">{visit.transcript.length}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto p-5">
                      <div className="mx-auto max-w-3xl space-y-6">
                        {checklist.blocks.map((b) => (
                          <section key={b.id} className="space-y-5">
                            {b.segments.map((s) => {
                              const trackedInSeg = s.items.filter((i) => {
                                const a = result.items[i.id]
                                if (!a || ['Title', 'Description', 'Signature'].includes(i.type) || a.status === 'skipped') return false
                                return i.required || a.status !== 'missing'
                              })
                              const doneInSeg = trackedInSeg.filter((i) =>
                                ['filled', 'corrected'].includes(result.items[i.id].status),
                              ).length
                              const segComplete = trackedInSeg.length > 0 && doneInSeg === trackedInSeg.length

                              const visibleItems = s.items.filter((item) => {
                                if (item.type === 'Title' || item.type === 'Description') return clFilter === 'all' && !zone
                                const ans = result.items[item.id]
                                if (!ans) return false
                                if (!inZone(item.id)) return false
                                if (hideOptional && !item.required && ans.status === 'missing') return false
                                if (ans.status === 'skipped' && ans.note === 'Hidden by checklist condition.') return false
                                if (clFilter === 'attention') {
                                  return ['conflict', 'needs_human'].includes(ans.status) || (ans.status === 'missing' && item.required)
                                }
                                if (clFilter === 'verified') return ['filled', 'corrected'].includes(ans.status)
                                if (clFilter === 'missing') return ans.status === 'missing'
                                return true
                              })
                              if (!visibleItems.length) return null
                              const accent = s.bg_color || b.bg_color || '#1E4FD8'
                              return (
                                <div key={s.id} className="space-y-2">
                                  <div className="flex items-center gap-2 px-1">
                                    <span className="h-3.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
                                    <h3 className="text-sm font-bold text-[#0B1A3C]">
                                      {s.title === b.title || s.title.startsWith(b.title.split(' ')[0])
                                        ? s.title
                                        : `${b.title} · ${s.title}`}
                                    </h3>
                                    <span
                                      className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                        segComplete
                                          ? 'bg-emerald-50 text-emerald-700'
                                          : 'bg-slate-200/60 text-slate-600'
                                      }`}
                                    >
                                      {segComplete && <Check size={11} strokeWidth={2.75} />}
                                      {doneInSeg}/{trackedInSeg.length}
                                    </span>
                                  </div>
                                  <div className="space-y-2">
                                    {visibleItems.map((item) =>
                                      item.type === 'Description' ? (
                                        <p key={item.id} className="px-1 text-xs text-slate-500">
                                          {item.label}
                                        </p>
                                      ) : item.type === 'Title' ? (
                                        <p key={item.id} className="px-1 pt-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                                          {item.label}
                                        </p>
                                      ) : (
                                        result.items[item.id] && (
                                          <ItemCard
                                            key={item.id}
                                            item={item}
                                            answer={result.items[item.id]}
                                            thumbs={thumbs}
                                            busy={!!busy}
                                            highlighted={highlightedItem === item.id}
                                            onOpen={openEvidence}
                                            onPhoto={(pid) => setLightbox({ photoId: pid })}
                                            onCorrect={(v) => act('Updating checklist', () => api.correct(visit.id, item.id, v))}
                                            onUnlock={() => act('Reopening item', () => api.unlock(visit.id, item.id))}
                                            onAddPhoto={() => {
                                              if (requireEditable()) fileInput.current?.click()
                                            }}
                                            onRequestPhoto={
                                              item.type === 'Image' ? () => openAskHomeowner(item.id) : undefined
                                            }
                                          />
                                        )
                                      ),
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </section>
                        ))}
                      </div>
                    </div>
                  </section>
                )}

                {/* FLOATING CONTEXTUAL INSPECTOR: only appears when a house part, issue, or global media view is clicked */}
                {drawerOpen && (
                  <div className="absolute top-3 right-3 bottom-3 z-20 w-[448px] max-w-[calc(100vw-24px)]">
                    <VisitInspector
                      payload={payload}
                      zone={zone}
                      activeItemId={activeItemId}
                      globalMode={globalDrawer}
                      focus={focus}
                      thumbs={thumbs}
                      labels={labels}
                      itemMap={itemMap}
                      issueIds={openIssueIds}
                      missingCount={missingCandidates.length}
                      busy={!!busy}
                      onClose={closeDrawer}
                      onSelectZone={(z) => {
                        setZone(z)
                        setActiveItemId(null)
                        setGlobalDrawer(null)
                      }}
                      onSelectItem={(id) => {
                        setActiveItemId(id)
                        if (id) setGlobalDrawer(null)
                      }}
                      onOpenGlobal={(mode) => setGlobalDrawer(mode)}
                      onOpenEvidence={openEvidence}
                      onOpenPhoto={(photoId, box) => setLightbox({ photoId, box })}
                      onJumpToChecklist={jumpToChecklistItem}
                      onCorrect={(id, v) => act('Updating checklist', () => api.correct(visit.id, id, v))}
                      onUnlock={(id) => act('Reopening item', () => api.unlock(visit.id, id))}
                      onAddPhoto={() => {
                        if (requireEditable()) fileInput.current?.click()
                      }}
                      onAddVoiceNote={() => {
                        if (requireEditable()) setNoting(true)
                      }}
                      onAskHomeowner={openAskHomeowner}
                    />
                  </div>
                )}
              </div>
            )
          )}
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
            <AnnotatedPhoto
              src={`${p.url}?w=1600`}
              alt={r?.description ?? p.id}
              boxes={boxes}
              highlightBox={lightbox.box}
            />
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

      {/* Unified Homeowner Follow-Up Modal (all missing photos & questions in 1 form) */}
      {askModal && visit && payload && (() => {
        const fallbackItem = askModal.focusItemId ? itemMap[askModal.focusItemId] : null
        const itemsForModal: MissingCandidate[] =
          missingCandidates.length > 0
            ? missingCandidates
            : fallbackItem
            ? [
                {
                  item_id: fallbackItem.id,
                  label: fallbackItem.label,
                  kind: fallbackItem.type === 'Image' ? 'photo' : 'info',
                  item_type: fallbackItem.type,
                  options: fallbackItem.options,
                  zone_label: payload.overview.zones.find((z) => z.id === payload.item_zones[fallbackItem.id])?.label,
                  required: fallbackItem.required,
                },
              ]
            : []
        return (
          <RequestPhotoModal
            visitId={visit.id}
            customerName={payload.overview.customer}
            missingItems={itemsForModal}
            initialFocusItemId={askModal.focusItemId}
            onClose={() => setAskModal(null)}
            onProgress={async (vid) => {
              const freshPayload = await api.visit(vid)
              if (vid !== selected) setSelected(vid)
              setPayload(freshPayload)
              await refresh()
            }}
            onFulfilled={async (vid) => {
              setAskModal(null)
              const freshPayload = await api.visit(vid)
              setSelected(vid)
              setPayload(freshPayload)
              await refresh()
            }}
          />
        )
      })()}

      {creating && (
        <NewVisit
          checklists={checklists}
          canTranscribe={!!(status?.gemini || status?.gradium)}
          onUploadedChecklist={async () => {
            await refreshChecklists()
            api.labels().then(setLabels)
          }}
          onClose={() => setCreating(false)}
          onCreate={async (title, transcript, files, clName, audioFile) => {
            setCreating(false)
            await act('Analyzing new site visit', () => api.create(title, transcript, files, clName, audioFile))
          }}
        />
      )}

      {noting && visit && (
        <NoteModal
          voice={!!status?.gradium}
          onClose={() => setNoting(false)}
          onSave={async (text) => {
            setNoting(false)
            const id = requireEditable()
            if (id) await act('Updating checklist from voice note', () => api.addNote(id, text))
          }}
        />
      )}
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
    <div className="overflow-hidden rounded-xl border border-blue-200 bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0B1A3C] px-4 py-2 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Loader2 size={14} className="animate-spin text-sky-300" />
          Live Multi-Step Pipeline
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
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
        <div className="flex gap-2 overflow-x-auto p-3">
          {live.photos.map((r) => (
            <div key={r.photo_id} className="animate-fade-in w-32 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
              <div className="relative">
                {thumbs[r.photo_id] && <img src={thumbs[r.photo_id]} alt={r.photo_id} className="h-16 w-full object-cover" />}
                <span className="absolute top-1 left-1 rounded bg-[#0B1A3C]/85 px-1 text-[9px] font-semibold text-white">{r.photo_id}</span>
                {r.findings.length > 0 && (
                  <span className="absolute right-1 bottom-1 rounded bg-rose-600 px-1 text-[9px] font-semibold text-white">
                    {r.findings[0].code.replaceAll('_', ' ')}
                  </span>
                )}
              </div>
              <div className="truncate px-2 py-1 text-[10px] font-semibold text-slate-700">
                {r.slots.length ? r.slots.map((s) => labels[s] ?? s).join(' · ') : 'Classified'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function NewVisit({
  checklists,
  canTranscribe,
  onUploadedChecklist,
  onClose,
  onCreate,
}: {
  checklists: ChecklistMeta[]
  canTranscribe: boolean
  onUploadedChecklist: () => Promise<void>
  onClose: () => void
  onCreate: (title: string, transcript: string, files: File[], checklist?: string, audioFile?: File | null) => void
}) {
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [audioState, setAudioState] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [audioErr, setAudioErr] = useState<string | null>(null)
  const [audioInfo, setAudioInfo] = useState<string | null>(null)
  const [selectedChecklist, setSelectedChecklist] = useState(checklists[0]?.name ?? '')
  const [uploadingCl, setUploadingCl] = useState(false)
  const [clError, setClError] = useState<string | null>(null)
  const clInput = useRef<HTMLInputElement>(null)
  const audioInput = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)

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

  const handleAudioFile = async (f: File) => {
    setAudioFile(f)
    setAudioErr(null)
    setAudioInfo(null)
    if (!canTranscribe) return
    setAudioState('transcribing')
    try {
      const res = await api.transcribeVisit(f, f.name)
      setTranscript(res.transcript)
      setAudioInfo(`Transcribed ${res.segments} turns via ${res.provider === 'gemini' ? 'Gemini audio' : 'Gradium'}`)
    } catch (e) {
      setAudioErr((e as Error).message)
    } finally {
      setAudioState('idle')
    }
  }

  const toggleRecord = async () => {
    if (audioState === 'recording') return recorder.current?.stop()
    setAudioErr(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      const rec = new MediaRecorder(stream)
      rec.ondataavailable = (e) => chunks.push(e.data)
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const name = rec.mimeType.includes('mp4') ? 'visit-recording.m4a' : 'visit-recording.webm'
        const recorded = new File(chunks, name, { type: rec.mimeType || 'audio/webm' })
        void handleAudioFile(recorded)
      }
      recorder.current = rec
      rec.start()
      setAudioState('recording')
    } catch {
      setAudioErr('No microphone access. Allow the microphone, or upload an audio file instead.')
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
            placeholder="e.g. Müller: 1982 detached home, PV + heat pump"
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
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) handleUploadChecklist(f)
              }}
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
          {files.length > 0 && (
            <span className="mt-1 block text-xs text-slate-500">
              {files.length} photo{files.length > 1 ? 's' : ''} selected
            </span>
          )}
        </label>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-slate-800">Site-visit audio</span>
              <span className="ml-2 text-xs text-slate-500">MP3, WAV, M4A, WebM — auto-diarised</span>
            </div>
            <div className="flex items-center gap-1.5">
              {canTranscribe && (
                <button
                  type="button"
                  onClick={toggleRecord}
                  disabled={audioState === 'transcribing'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50 ${
                    audioState === 'recording' ? 'animate-pulse bg-rose-600' : 'bg-[#0B1A3C] hover:bg-[#1E4FD8]'
                  }`}
                >
                  {audioState === 'recording' ? <><Square size={11} />Stop</> : <><Mic size={12} />Record</>}
                </button>
              )}
              <button
                type="button"
                onClick={() => audioInput.current?.click()}
                disabled={audioState !== 'idle'}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Upload audio
              </button>
              <input
                ref={audioInput}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void handleAudioFile(f)
                }}
              />
            </div>
          </div>
          {audioState === 'transcribing' && (
            <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-[#1E4FD8]">
              <Loader2 size={12} className="animate-spin" />Transcribing speakers with Gemini audio…
            </p>
          )}
          {audioFile && audioState === 'idle' && (
            <div className="mt-1.5 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
              <span className="truncate">
                {audioFile.name}
                {audioInfo && <span className="ml-2 text-emerald-700">· {audioInfo}</span>}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAudioFile(null)
                  setAudioInfo(null)
                }}
                className="ml-2 text-slate-400 hover:text-slate-700"
              >
                <X size={13} />
              </button>
            </div>
          )}
          {audioErr && <p className="mt-1 text-xs text-rose-600">{audioErr}</p>}
        </div>

        <label className="block">
          <span className="font-semibold text-slate-800">Conversation transcript</span>
          <span className="ml-2 text-xs text-slate-500">auto-filled from audio, or paste “Speaker: text” / JSON</span>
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
          <Button
            primary
            disabled={audioState !== 'idle' || (!files.length && !transcript.trim() && !audioFile)}
            onClick={() => onCreate(title, transcript, files, selectedChecklist || undefined, audioFile)}
          >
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
        Record a quick update on site. Only the new segment is read (~5 s) and the checklist updates incrementally without overwriting your confirmations.
      </p>
      {voice && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={record}
            disabled={state === 'transcribing'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              state === 'recording' ? 'animate-pulse bg-rose-600' : 'bg-[#0B1A3C] hover:bg-[#1E4FD8]'
            }`}
          >
            {state === 'recording' ? <><Square size={14} />Stop recording</> : <><Mic size={15} />Record voice note</>}
          </button>
          <Button onClick={() => audioFile.current?.click()} disabled={state !== 'idle'}>
            Upload audio
          </Button>
          <input
            ref={audioFile}
            type="file"
            accept="audio/*,video/webm"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) send(f, f.name)
            }}
          />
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
