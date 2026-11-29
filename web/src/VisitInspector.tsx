import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ExternalLink,
  ImagePlus,
  LayoutGrid,
  Link2,
  ListChecks,
  MessageCircle,
  Mic,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { AnnotatedPhoto, extractPhotoBoxes } from './AnnotatedPhoto'
import type {
  Evidence,
  Flag,
  Item,
  ItemAnswer,
  Payload,
  PhotoReading,
  ZoneId,
  ZoneReport,
} from './api'
import { type ChatHighlight, ChatThread } from './ChatThread'
import { GuidanceBox } from './GuidanceBox'
import { ZONE_TONE, zoneSummary } from './House'
import { FieldControl } from './ItemControls'
import { Confidence, EvidenceChip, shown, StatusChip, StatusTick } from './ui'

export type GlobalDrawerMode = 'issues' | 'photos' | 'transcript' | 'checks'
export type ZoneSubTab = 'overview' | 'photos' | 'chat'

const LEVEL_PILL: Record<Flag['level'], string> = {
  high: 'bg-rose-600 text-white',
  medium: 'bg-amber-500 text-white',
  low: 'bg-slate-200 text-slate-700',
}

export function VisitInspector({
  payload,
  zone,
  activeItemId,
  globalMode,
  focus,
  thumbs,
  labels,
  itemMap,
  issueIds,
  missingCount,
  busy,
  onClose,
  onSelectZone,
  onSelectItem,
  onOpenGlobal,
  onOpenEvidence,
  onOpenPhoto,
  onJumpToChecklist,
  onCorrect,
  onUnlock,
  onAddPhoto,
  onAddVoiceNote,
  onAskHomeowner,
}: {
  payload: Payload
  zone: ZoneId | null
  activeItemId: string | null
  globalMode: GlobalDrawerMode | null
  focus: { photo?: string; segment?: number; quote?: string | null; box?: number[] | null }
  thumbs: Record<string, string>
  labels: Record<string, string>
  itemMap: Record<string, Item>
  issueIds: string[]
  missingCount: number
  busy: boolean
  onClose: () => void
  onSelectZone: (z: ZoneId | null) => void
  onSelectItem: (itemId: string | null) => void
  onOpenGlobal: (mode: GlobalDrawerMode) => void
  onOpenEvidence: (ev: Evidence) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onJumpToChecklist: (itemId: string) => void
  onCorrect: (itemId: string, v: string | string[] | null) => void
  onUnlock: (itemId: string) => void
  onAddPhoto: () => void
  onAddVoiceNote: () => void
  onAskHomeowner: (focusItemId?: string | null) => void
}) {
  const { visit, result, checklist, overview, item_zones } = payload
  const [zoneTab, setZoneTab] = useState<ZoneSubTab>('overview')
  const [photoMode, setPhotoMode] = useState<'slots' | 'all'>('slots')
  const [transcriptQuery, setTranscriptQuery] = useState('')

  // Reset local zone tab to 'overview' whenever user clicks a different part of the house
  useEffect(() => {
    setZoneTab('overview')
  }, [zone])

  const zoneMap = useMemo(
    () => Object.fromEntries(overview.zones.map((z) => [z.id, z])) as Record<ZoneId, ZoneReport>,
    [overview.zones],
  )
  const selectedZoneReport = zone ? zoneMap[zone] : null
  const activeItem = activeItemId ? itemMap[activeItemId] : null
  const activeAnswer = activeItemId && result ? result.items[activeItemId] : null

  const hazards = useMemo(
    () =>
      (result?.flags ?? []).filter(
        (f) =>
          !f.code.startsWith('conflict:') &&
          !f.code.startsWith('missing_') &&
          !f.code.startsWith('needs_human:') &&
          !f.code.startsWith('read_failed:'),
      ),
    [result?.flags],
  )

  const hazardZoneMap = useMemo(() => {
    const m: Record<string, ZoneId> = {}
    overview.zones.forEach((z) => z.hazards.forEach((h) => { m[h.code] = z.id }))
    return m
  }, [overview.zones])

  // Global image slots for "All Photos" drawer
  const imageSlots = useMemo(() => {
    if (!result) return []
    const slots: { item: Item; answer: ItemAnswer; zoneId: ZoneId }[] = []
    for (const b of checklist.blocks) {
      for (const s of b.segments) {
        for (const i of s.items) {
          if (i.type === 'Image' && result.items[i.id] && result.items[i.id].status !== 'skipped') {
            slots.push({
              item: i,
              answer: result.items[i.id],
              zoneId: item_zones[i.id] ?? 'documents',
            })
          }
        }
      }
    }
    return slots
  }, [checklist, result, item_zones])

  const assignedPhotoIds = useMemo(() => {
    const s = new Set<string>()
    imageSlots.forEach((slot) => {
      if (Array.isArray(slot.answer.value)) slot.answer.value.forEach((id) => s.add(id))
    })
    return s
  }, [imageSlots])

  const unassignedPhotos = useMemo(
    () => visit.photos.filter((p) => !assignedPhotoIds.has(p.id)),
    [visit.photos, assignedPhotoIds],
  )

  // All highlights across the entire visit (used in Full Visit Chat drawer)
  const allVisitHighlights = useMemo<ChatHighlight[]>(() => {
    if (!result) return []
    const out: ChatHighlight[] = []
    for (const a of Object.values(result.items)) {
      const lbl = itemMap[a.item_id]?.label ?? labels[a.item_id] ?? a.item_id
      for (const e of a.evidence) {
        if (e.segment != null) {
          out.push({
            segment: e.segment,
            quote: e.quote,
            tag: a.status === 'conflict' ? `Conflict · ${lbl}` : lbl,
            tone: a.status === 'conflict' ? 'conflict' : 'evidence',
          })
        }
      }
    }
    return out
  }, [result, itemMap, labels])

  const filteredTranscript = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase()
    if (!q) return visit.transcript
    return visit.transcript.filter(
      (s) => s.text.toLowerCase().includes(q) || s.speaker.toLowerCase().includes(q) || String(s.idx) === q,
    )
  }, [visit.transcript, transcriptQuery])

  if (!result) return null

  const filledSlotCount = imageSlots.filter((s) => Array.isArray(s.answer.value) && s.answer.value.length > 0).length

  // Determine which view is active inside the floating drawer
  const showItemDetail = !globalMode && !!activeItem && !!activeAnswer
  const showZoneDetail = !globalMode && !showItemDetail && !!selectedZoneReport

  return (
    <aside
      aria-label="Site visit inspector"
      className="animate-drawer-in flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/98 shadow-2xl backdrop-blur"
    >
      {/* 1. ITEM / ISSUE DETAIL VIEW */}
      {showItemDetail && activeItem && activeAnswer && (
        <ItemDetailPane
          visit={visit}
          result={result}
          customerName={overview.customer}
          item={activeItem}
          answer={activeAnswer}
          zoneReport={zoneMap[item_zones[activeItem.id] ?? 'documents']}
          relatedHazards={hazards.filter(
            (h) => h.item_id === activeItem.id || hazardZoneMap[h.code] === item_zones[activeItem.id],
          )}
          issueIds={issueIds}
          missingCount={missingCount}
          thumbs={thumbs}
          labels={labels}
          busy={busy}
          onBack={() => onSelectItem(null)}
          onClose={onClose}
          onSelectItem={(id) => {
            const z = item_zones[id]
            if (z) onSelectZone(z)
            onSelectItem(id)
          }}
          onOpenPhoto={onOpenPhoto}
          onOpenFullChat={() => onOpenGlobal('transcript')}
          onJumpToChecklist={() => onJumpToChecklist(activeItem.id)}
          onCorrect={(v) => onCorrect(activeItem.id, v)}
          onUnlock={() => onUnlock(activeItem.id)}
          onAddPhoto={onAddPhoto}
          onAskHomeowner={() => onAskHomeowner(activeItem.id)}
        />
      )}

      {/* 2. SCOPED ZONE VIEW (Click a part on the house -> strictly THIS part's photos, chat, issues) */}
      {showZoneDetail && selectedZoneReport && (
        <ZoneScopedPane
          visit={visit}
          result={result}
          customerName={overview.customer}
          zoneReport={selectedZoneReport}
          zoneTab={zoneTab}
          hazards={hazards.filter(
            (h) => (hazardZoneMap[h.code] ?? (h.item_id ? item_zones[h.item_id] : undefined)) === selectedZoneReport.id,
          )}
          itemMap={itemMap}
          itemZones={item_zones}
          thumbs={thumbs}
          labels={labels}
          missingCount={missingCount}
          busy={busy}
          onTabChange={setZoneTab}
          onClose={onClose}
          onSelectItem={onSelectItem}
          onOpenPhoto={onOpenPhoto}
          onOpenEvidence={onOpenEvidence}
          onOpenFullChat={() => onOpenGlobal('transcript')}
          onOpenAllPhotos={() => onOpenGlobal('photos')}
          onAddPhoto={onAddPhoto}
          onAddVoiceNote={onAddVoiceNote}
          onAskHomeowner={onAskHomeowner}
        />
      )}

      {/* 3. GLOBAL DRAWER VIEWS (All Issues / All Photos / Full Visit Chat / Checks) */}
      {globalMode && (
        <div className="flex h-full min-h-0 flex-col">
          {/* Global drawer header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-3">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['issues', 'Open issues', issueIds.length > 0 ? issueIds.length : null],
                  ['photos', 'All photos', visit.photos.length],
                  ['transcript', 'Full chat', visit.transcript.length],
                  ...(payload.score ? [['checks', 'Checks', `${payload.score.passed}/${payload.score.total}`]] : []),
                ] as [GlobalDrawerMode, string, number | string | null][]
              ).map(([id, label, badge]) => {
                const active = globalMode === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onOpenGlobal(id)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? 'bg-[#0B1A3C] text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-200/70 hover:text-[#0B1A3C]'
                    }`}
                  >
                    <span>{label}</span>
                    {badge != null && (
                      <span
                        className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X size={16} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {globalMode === 'issues' && (
              <AllIssuesOverview
                visit={visit}
                overview={overview}
                result={result}
                hazards={hazards}
                itemMap={itemMap}
                itemZones={item_zones}
                zoneMap={zoneMap}
                thumbs={thumbs}
                missingCount={missingCount}
                onSelectZone={(z) => onSelectZone(z)}
                onSelectItem={(id) => {
                  const z = item_zones[id]
                  if (z) onSelectZone(z)
                  onSelectItem(id)
                }}
                onOpenEvidence={onOpenEvidence}
                onAskHomeowner={onAskHomeowner}
              />
            )}

            {globalMode === 'photos' && (
              <div className="p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setPhotoMode('slots')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                        photoMode === 'slots' ? 'bg-white text-[#0B1A3C] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <ListChecks size={13} />
                      By slot ({filledSlotCount}/{imageSlots.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoMode('all')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
                        photoMode === 'all' ? 'bg-white text-[#0B1A3C] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <LayoutGrid size={13} />
                      All ({visit.photos.length})
                    </button>
                  </div>
                  {missingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onAskHomeowner(null)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1E4FD8] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1841B5]"
                    >
                      <Link2 size={11} />Ask homeowner ({missingCount})
                    </button>
                  )}
                </div>

                {photoMode === 'slots' ? (
                  <div className="space-y-2.5">
                    {imageSlots.map(({ item, answer }) => {
                      const photoIds = Array.isArray(answer.value) ? answer.value : []
                      const isMissingReq = answer.status === 'missing' && item.required
                      if (answer.status === 'missing' && !item.required) return null
                      return (
                        <div
                          key={item.id}
                          className={`rounded-xl border p-3 transition ${
                            isMissingReq ? 'border-amber-200/90 bg-amber-50/40' : 'border-slate-200/80 bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const z = item_zones[item.id]
                                if (z) onSelectZone(z)
                                onSelectItem(item.id)
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-[#1E4FD8]"
                            >
                              <StatusTick status={answer.status} optional={!item.required} />
                              <span className="truncate text-xs font-semibold text-slate-900">{item.label}</span>
                            </button>
                            <StatusChip status={answer.status} optional={!item.required} />
                          </div>

                          {photoIds.length > 0 ? (
                            <div className="mt-2.5 flex flex-wrap gap-2 pl-7">
                              {photoIds.map((pid) => {
                                const r = result.photos.find((x) => x.photo_id === pid)
                                const boxCount = extractPhotoBoxes(r, labels).length
                                return (
                                  <button
                                    key={pid}
                                    type="button"
                                    onClick={() => onOpenPhoto(pid)}
                                    className="group relative overflow-hidden rounded-lg border border-slate-200 transition hover:border-[#1E4FD8]"
                                  >
                                    <img
                                      src={thumbs[pid]}
                                      alt={r?.description ?? pid}
                                      className="h-20 w-28 object-cover transition group-hover:scale-[1.03]"
                                    />
                                    <span className="absolute top-1 left-1 rounded bg-[#0B1A3C]/85 px-1.5 py-0.2 text-[10px] font-semibold text-white">
                                      {pid}
                                    </span>
                                    {boxCount > 0 && (
                                      <span className="absolute top-1 right-1 inline-flex items-center gap-0.5 rounded bg-[#0B1A3C]/85 px-1 py-0.2 text-[9px] font-medium text-sky-200">
                                        <Crosshair size={9} />{boxCount}
                                      </span>
                                    )}
                                  </button>
                                )
                              })}
                            </div>
                          ) : (
                            <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-7">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => onAskHomeowner(item.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1841B5] disabled:opacity-50"
                              >
                                <Link2 size={12} />Ask homeowner
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={onAddPhoto}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <ImagePlus size={12} />Upload
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {unassignedPhotos.length > 0 && (
                      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3">
                        <div className="text-xs font-semibold text-slate-600">
                          Unassigned or flagged photos ({unassignedPhotos.length})
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {unassignedPhotos.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => onOpenPhoto(p.id)}
                              className="group relative overflow-hidden rounded-lg border border-slate-200 hover:border-[#1E4FD8]"
                            >
                              <img src={`${p.url}?w=320`} alt={p.id} className="h-16 w-24 object-cover" />
                              <span className="absolute top-1 left-1 rounded bg-[#0B1A3C]/85 px-1 text-[10px] font-semibold text-white">
                                {p.id}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    {visit.photos.map((p) => {
                      const r = result.photos.find((x) => x.photo_id === p.id)
                      const boxCount = extractPhotoBoxes(r, labels).length
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onOpenPhoto(p.id)}
                          className={`group overflow-hidden rounded-xl border text-left transition ${
                            focus.photo === p.id
                              ? 'border-[#1E4FD8] ring-2 ring-[#1E4FD8]/25'
                              : 'border-slate-200/90 hover:border-[#1E4FD8]/60 hover:shadow-xs'
                          }`}
                        >
                          <div className="relative">
                            <img
                              src={`${p.url}?w=480`}
                              alt={r?.description ?? p.id}
                              className="h-28 w-full object-cover transition group-hover:scale-[1.02]"
                            />
                            <span className="absolute top-1.5 left-1.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {p.id}
                            </span>
                            {boxCount > 0 && (
                              <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
                                <Crosshair size={10} />{boxCount}
                              </span>
                            )}
                            {r && r.findings.length > 0 && (
                              <span className="absolute right-1.5 bottom-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                {r.findings[0].code.replaceAll('_', ' ')}
                              </span>
                            )}
                          </div>
                          <div className="p-2 text-xs">
                            <div className="truncate font-semibold text-slate-800">
                              {r?.slots.length ? r.slots.map((s) => labels[s] ?? s).join(' · ') : 'Unassigned'}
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
              </div>
            )}

            {globalMode === 'transcript' && (
              <div className="p-4">
                {visit.audio_url && (
                  <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                      <Mic size={12} className="text-[#1E4FD8]" />
                      Site-visit audio recording
                    </div>
                    <audio controls preload="metadata" src={visit.audio_url} className="h-8 w-full" />
                  </div>
                )}
                <div className="relative mb-3">
                  <Search size={13} className="pointer-events-none absolute top-2.5 left-3 text-slate-400" />
                  <input
                    value={transcriptQuery}
                    onChange={(e) => setTranscriptQuery(e.target.value)}
                    placeholder="Search messages or speaker…"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-8 pl-8 text-xs text-slate-800 outline-none focus:border-[#1E4FD8] focus:bg-white"
                  />
                  {transcriptQuery && (
                    <button
                      type="button"
                      onClick={() => setTranscriptQuery('')}
                      className="absolute top-2 right-2.5 text-slate-400 hover:text-slate-700"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <ChatThread
                  segments={filteredTranscript}
                  customerName={overview.customer}
                  highlights={allVisitHighlights}
                  focusSegment={focus.segment}
                  focusQuote={focus.quote ?? (transcriptQuery || null)}
                  emptyLabel="No matching conversation messages."
                />
              </div>
            )}

            {globalMode === 'checks' && payload.score && (
              <div className="space-y-1 p-4 text-xs">
                <p className="mb-2 text-slate-500">
                  Ground-truth assertions for this sample visit. Human edits are scored on what the copilot answered first.
                </p>
                {[...payload.score.rows]
                  .sort((a, b) => Number(a.ok) - Number(b.ok) || Number(b.kind === 'trap') - Number(a.kind === 'trap'))
                  .map((r, i) => (
                    <div key={i} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 ${r.ok ? '' : 'bg-rose-50'}`}>
                      {r.ok ? (
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle size={14} className="mt-0.5 shrink-0 text-rose-600" />
                      )}
                      <div className="min-w-0">
                        <span className="mr-1.5 rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500 uppercase">
                          {r.kind.replace('_', ' ')}
                        </span>
                        <span className="text-slate-800">
                          {r.kind === 'item' || r.kind === 'evidence' ? labels[r.ref] ?? r.ref : r.label}
                        </span>
                        {!r.ok && (
                          <div className="text-rose-700">
                            expected {shown(r.expected)}, got {shown(r.got)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}

function conflictPreview(
  answer: ItemAnswer,
  transcript: Payload['visit']['transcript'],
  customerName: string,
): {
  photoValue: string | null
  chatValue: string | null
  fallbackNote: string
  quote: string | null
  speaker: string | null
} {
  const photoCand = answer.candidates.find((c) => c.source === 'photo')
  const spokenCand = answer.candidates.find((c) => c.source === 'transcript')
  const photoVal = photoCand ? photoCand.values.join(', ') : null
  const chatVal = spokenCand ? spokenCand.values.join(', ') : null
  const photoVsChat = !!(photoVal && chatVal && photoVal !== chatVal)

  const spokenEv =
    answer.evidence.find((e) => e.segment != null && e.quote) ??
    answer.evidence.find((e) => e.segment != null)
  const seg = spokenEv?.segment != null ? transcript.find((s) => s.idx === spokenEv.segment) : undefined
  const quote = spokenEv?.quote?.trim() || seg?.text?.trim() || null

  let speaker: string | null = null
  if (seg?.speaker) {
    const s = seg.speaker.toLowerCase()
    if (
      s.startsWith('consultant') ||
      s.startsWith('installer') ||
      s.startsWith('berater') ||
      s.startsWith('technician') ||
      s.startsWith('planner') ||
      s === 'you'
    ) {
      speaker = 'You'
    } else if (
      s.startsWith('homeowner') ||
      s.startsWith('customer') ||
      s.startsWith('kunde') ||
      s.startsWith('kundin') ||
      s === 'speaker'
    ) {
      speaker = customerName.trim() || 'Homeowner'
    } else {
      speaker = seg.speaker
    }
  }

  return {
    photoValue: photoVsChat ? photoVal : null,
    chatValue: photoVsChat ? chatVal : null,
    fallbackNote: answer.note ?? 'Sources disagree — click to compare',
    quote,
    speaker,
  }
}

/**
 * Zone-scoped Inspector: opened when clicking any part on the 3D house.
 * Everything shown here (Photos, Chat messages, Issues, Verified facts) belongs strictly to THIS part.
 */
function ZoneScopedPane({
  visit,
  result,
  customerName,
  zoneReport,
  zoneTab,
  hazards,
  itemMap,
  itemZones,
  thumbs,
  labels,
  missingCount,
  busy,
  onTabChange,
  onClose,
  onSelectItem,
  onOpenPhoto,
  onOpenEvidence,
  onOpenFullChat,
  onOpenAllPhotos,
  onAddPhoto,
  onAddVoiceNote,
  onAskHomeowner,
}: {
  visit: Payload['visit']
  result: NonNullable<Payload['result']>
  customerName: string
  zoneReport: ZoneReport
  zoneTab: ZoneSubTab
  hazards: Flag[]
  itemMap: Record<string, Item>
  itemZones: Record<string, ZoneId>
  thumbs: Record<string, string>
  labels: Record<string, string>
  missingCount: number
  busy: boolean
  onTabChange: (t: ZoneSubTab) => void
  onClose: () => void
  onSelectItem: (itemId: string) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onOpenEvidence: (ev: Evidence) => void
  onOpenFullChat: () => void
  onOpenAllPhotos: () => void
  onAddPhoto: () => void
  onAddVoiceNote: () => void
  onAskHomeowner: (focusItemId?: string | null) => void
}) {
  const tone = ZONE_TONE[zoneReport.state]
  const zoneItemSet = useMemo(() => new Set(zoneReport.items), [zoneReport.items])

  const rows = useMemo(
    () =>
      zoneReport.items
        .map((id) => ({ item: itemMap[id], answer: result.items[id] }))
        .filter((r) => r.item && r.answer && r.answer.status !== 'skipped' && !(r.answer.status === 'missing' && !r.item.required)),
    [zoneReport.items, itemMap, result.items],
  )

  const attention = rows.filter((r) => r.answer.status !== 'filled' && r.answer.status !== 'corrected')
  const zoneConflicts = attention.filter((r) => r.answer.status === 'conflict')
  const otherAttention = attention.filter((r) => r.answer.status !== 'conflict')
  const verified = rows.filter((r) => r.answer.status === 'filled' || r.answer.status === 'corrected')
  const zoneMissingItems = otherAttention.filter((r) => r.answer.status === 'missing')

  // Strictly compute photos related to THIS part of the house
  const zonePhotos = useMemo(() => {
    const ids = new Set<string>()
    for (const id of zoneReport.items) {
      const a = result.items[id]
      if (!a) continue
      if (itemMap[id]?.type === 'Image' && Array.isArray(a.value)) {
        a.value.forEach((pid) => ids.add(pid))
      }
      a.evidence.forEach((e) => {
        if (e.photo_id) ids.add(e.photo_id)
      })
    }
    for (const h of hazards) {
      h.evidence.forEach((e) => {
        if (e.photo_id) ids.add(e.photo_id)
      })
    }
    for (const pr of result.photos) {
      if (pr.slots.some((s) => zoneItemSet.has(s)) || pr.observations.some((o) => zoneItemSet.has(o.item_id))) {
        ids.add(pr.photo_id)
      }
    }
    // a photo an answer here set aside as showing a different part of the house belongs to that part
    const elsewhere = new Set(zoneReport.items.flatMap((id) => result.items[id]?.elsewhere ?? []))
    const ownHazards = new Set(hazards.flatMap((h) => h.evidence.map((e) => e.photo_id)))
    return visit.photos
      .filter((p) => ids.has(p.id) && (!elsewhere.has(p.id) || ownHazards.has(p.id)))
      .map((p) => ({
        photo: p,
        reading: result.photos.find((r) => r.photo_id === p.id),
      }))
  }, [zoneReport.items, zoneItemSet, result, itemMap, hazards, visit.photos])

  // Strictly compute transcript messages & highlights related to THIS part of the house
  const { zoneSegIndices, zoneHighlights } = useMemo(() => {
    const segSet = new Set<number>()
    const hl: ChatHighlight[] = []
    for (const id of zoneReport.items) {
      const a = result.items[id]
      if (!a) continue
      const lbl = itemMap[id]?.label ?? labels[id] ?? id
      for (const e of a.evidence) {
        if (e.segment != null) {
          segSet.add(e.segment)
          hl.push({
            segment: e.segment,
            quote: e.quote,
            tag: a.status === 'conflict' ? `Conflict · ${lbl}` : lbl,
            tone: a.status === 'conflict' ? 'conflict' : 'evidence',
          })
        }
      }
    }
    for (const h of hazards) {
      for (const e of h.evidence) {
        if (e.segment != null) {
          segSet.add(e.segment)
          hl.push({ segment: e.segment, quote: e.quote, tag: h.text, tone: 'hazard' })
        }
      }
    }
    for (const st of result.transcript.statements ?? []) {
      if (itemZones[st.item_id] === zoneReport.id && st.evidence?.segment != null) {
        segSet.add(st.evidence.segment)
        if (!hl.some((x) => x.segment === st.evidence.segment && x.quote === st.evidence.quote)) {
          hl.push({
            segment: st.evidence.segment,
            quote: st.evidence.quote,
            tag: itemMap[st.item_id]?.label ?? labels[st.item_id] ?? st.item_id,
            tone: 'evidence',
          })
        }
      }
    }
    return {
      zoneSegIndices: Array.from(segSet).sort((a, b) => a - b),
      zoneHighlights: hl,
    }
  }, [zoneReport.items, zoneReport.id, result, itemMap, itemZones, labels, hazards])

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Zone Header + Local View Switcher */}
      <div className="shrink-0 border-b border-slate-200/80 bg-white px-4 pt-3.5 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: tone.stroke }} />
              <h2 className="text-base font-bold text-[#0B1A3C]">{zoneReport.label}</h2>
            </div>
            <p className="mt-0.5 text-xs font-medium" style={{ color: tone.ink }}>
              {zoneSummary(zoneReport)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            title="Close (Esc)"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        </div>

        {/* Local Part-Scoped Switcher: Overview / Photos (N) / Chat (N) */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-100/90 p-1 text-xs font-semibold">
          {(
            [
              ['overview', 'Overview', attention.length > 0 ? attention.length : null],
              ['photos', 'Photos', zonePhotos.length],
              ['chat', 'Messages', zoneSegIndices.length],
            ] as [ZoneSubTab, string, number | null][]
          ).map(([id, label, count]) => {
            const active = zoneTab === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => onTabChange(id)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                  active
                    ? 'bg-white text-[#0B1A3C] shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {id === 'photos' && <Camera size={12} />}
                {id === 'chat' && <MessageCircle size={12} />}
                <span>{label}</span>
                {count != null && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                      id === 'overview' && count > 0
                        ? 'bg-rose-100 text-rose-700'
                        : active
                        ? 'bg-slate-100 text-slate-700'
                        : 'bg-slate-200/70 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Zone Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {zoneTab === 'overview' && (
          <div className="animate-fade-in space-y-4">
            {/* Instant Photo Strip for this part — clicking a house area immediately reveals its photos */}
            {zonePhotos.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                    Photos of {zoneReport.label} ({zonePhotos.length})
                  </span>
                  {zoneSegIndices.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onTabChange('chat')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E4FD8] hover:underline"
                    >
                      <MessageCircle size={11} />
                      {zoneSegIndices.length} related message{zoneSegIndices.length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
                {zonePhotos.length === 1 ? (
                  <button
                    type="button"
                    onClick={() => onOpenPhoto(zonePhotos[0].photo.id)}
                    className="group relative block w-full overflow-hidden rounded-xl border border-slate-200/90 transition hover:border-[#1E4FD8]"
                  >
                    <AnnotatedPhoto
                      src={`${zonePhotos[0].photo.url}?w=720`}
                      alt={zonePhotos[0].reading?.description ?? zonePhotos[0].photo.id}
                      boxes={extractPhotoBoxes(zonePhotos[0].reading, labels)}
                      compact
                    />
                    <span className="absolute top-2 left-2 rounded-md bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {zonePhotos[0].photo.id}
                    </span>
                  </button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {zonePhotos.slice(0, 4).map(({ photo, reading }) => {
                      const boxCount = extractPhotoBoxes(reading, labels).length
                      return (
                        <button
                          key={photo.id}
                          type="button"
                          onClick={() => onOpenPhoto(photo.id)}
                          className="group relative overflow-hidden rounded-xl border border-slate-200/90 text-left transition hover:border-[#1E4FD8]"
                        >
                          <img
                            src={`${photo.url}?w=480`}
                            alt={reading?.description ?? photo.id}
                            className="h-24 w-full object-cover transition group-hover:scale-[1.03]"
                          />
                          <span className="absolute top-1.5 left-1.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            {photo.id}
                          </span>
                          {boxCount > 0 && (
                            <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 rounded bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[9px] font-medium text-sky-200">
                              <Crosshair size={9} />{boxCount}
                            </span>
                          )}
                          {reading && reading.findings.length > 0 && (
                            <span className="absolute right-1.5 bottom-1.5 rounded bg-rose-600 px-1.5 py-0.2 text-[9px] font-semibold text-white">
                              {reading.findings[0].code.replaceAll('_', ' ')}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Quick Conflict Showcase in this zone — surfaced right below the photo */}
            {zoneConflicts.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-rose-700 uppercase">
                  <Scale size={12} />
                  Conflicts ({zoneConflicts.length})
                </div>
                {zoneConflicts.map(({ item, answer }) => {
                  const preview = conflictPreview(answer, visit.transcript, customerName)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="group block w-full rounded-xl border border-rose-200/90 bg-rose-50/50 p-3 text-left transition hover:border-rose-400 hover:bg-rose-50/80"
                    >
                      <div className="flex items-center gap-2">
                        <StatusTick status="conflict" />
                        <span className="min-w-0 flex-1 truncate text-xs font-bold text-rose-950">{item.label}</span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-rose-700 group-hover:text-rose-900">
                          Compare
                          <ChevronRight size={13} className="transition group-hover:translate-x-0.5" />
                        </span>
                      </div>

                      {preview.photoValue && preview.chatValue ? (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 rounded-md border border-slate-200/90 bg-white px-2 py-0.5 font-medium text-slate-700">
                            <Camera size={10} className="text-slate-400" />
                            <span className="text-slate-500">Photo:</span>
                            <strong className="text-[#0B1A3C]">{preview.photoValue}</strong>
                          </span>
                          <span className="font-semibold text-rose-500">vs</span>
                          <span className="inline-flex items-center gap-1 rounded-md border border-rose-200/90 bg-white px-2 py-0.5 font-medium text-rose-900">
                            <MessageCircle size={10} className="text-rose-500" />
                            <span className="text-rose-600/80">Chat:</span>
                            <strong>{preview.chatValue}</strong>
                          </span>
                        </div>
                      ) : (
                        <p className="mt-1.5 text-[11px] leading-relaxed text-rose-900/90">{preview.fallbackNote}</p>
                      )}

                      {preview.quote && (
                        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-200/70 bg-white/90 px-2.5 py-1.5 text-[11px] leading-snug text-slate-700">
                          <MessageCircle size={11} className="mt-0.5 shrink-0 text-rose-500" />
                          <span className="line-clamp-2 min-w-0">
                            {preview.speaker && <span className="font-semibold text-slate-900">{preview.speaker}: </span>}
                            <span className="italic">“{preview.quote}”</span>
                          </span>
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Planner warnings in this zone */}
            {hazards.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  Planner warnings ({hazards.length})
                </div>
                {hazards.map((h) => (
                  <div
                    key={h.code}
                    className={`rounded-xl border p-3 ${
                      h.level === 'high' ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200/80 bg-amber-50/40'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.2 text-[10px] font-bold uppercase ${LEVEL_PILL[h.level]}`}>
                        {h.level}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-900">{h.text}</div>
                        {h.advice && <p className="mt-0.5 text-xs text-slate-600">{h.advice}</p>}
                        {h.evidence.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {h.evidence.map((e, i) => (
                              <EvidenceChip key={i} ev={e} onOpen={onOpenEvidence} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
                            ))}
                          </div>
                        )}
                        <GuidanceBox code={h.code} text={h.text} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Remaining needs attention in this zone (missing / review) */}
            {otherAttention.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  Needs attention ({otherAttention.length})
                </div>
                {otherAttention.map(({ item, answer }) => (
                  <div
                    key={item.id}
                    className="group flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white p-1.5 transition hover:border-[#1E4FD8]/60 hover:bg-[#F8FAFF]"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left"
                    >
                      <StatusTick status={answer.status} optional={!item.required} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-[#0B1A3C]">{item.label}</div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500">
                          {answer.status === 'missing'
                            ? item.type === 'Image'
                              ? 'Required photo missing'
                              : 'Missing required answer'
                            : answer.note ?? 'Needs quick check'}
                        </div>
                      </div>
                      <StatusChip status={answer.status} />
                      <ChevronRight size={14} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#1E4FD8]" />
                    </button>
                  </div>
                ))}

                {/* Single unified Ask Homeowner action when anything is missing here */}
                {zoneMissingItems.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAskHomeowner(zoneMissingItems[0].item.id)}
                    className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-[#EFF4FF] px-3 py-2 text-xs font-semibold text-[#1E4FD8] transition hover:bg-blue-100 disabled:opacity-50"
                  >
                    <Link2 size={13} />
                    {missingCount > 1
                      ? `Ask ${customerName} for all ${missingCount} missing items in 1 form`
                      : `Ask ${customerName} via 1-tap link`}
                  </button>
                )}
              </div>
            )}

            {/* Verified items in this zone */}
            {verified.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  Verified ({verified.length})
                </div>
                {verified.map(({ item, answer }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectItem(item.id)}
                    className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                  >
                    <StatusTick status={answer.status} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-slate-800">{item.label}</div>
                      <div className="truncate text-[11px] text-slate-500">
                        {item.type === 'Image' && Array.isArray(answer.value)
                          ? `${answer.value.length} photo${answer.value.length === 1 ? '' : 's'} assigned`
                          : shown(answer.value)}
                      </div>
                    </div>
                    <ChevronRight size={13} className="shrink-0 text-slate-300 opacity-0 transition group-hover:opacity-100" />
                  </button>
                ))}
              </div>
            )}

            {rows.length === 0 && hazards.length === 0 && (
              <p className="mt-6 text-center text-xs text-slate-500">No required items in this area.</p>
            )}
          </div>
        )}

        {/* SCOPED PHOTOS TAB FOR THIS PART */}
        {zoneTab === 'photos' && (
          <div className="animate-fade-in space-y-3">
            {zonePhotos.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center">
                <Camera size={20} className="mx-auto text-slate-400" />
                <p className="mt-2 text-xs font-medium text-slate-600">No photos linked to {zoneReport.label} yet.</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onAddPhoto}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1A3C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E4FD8]"
                  >
                    <ImagePlus size={12} />Upload photo
                  </button>
                  {missingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onAskHomeowner(zoneMissingItems[0]?.item.id ?? null)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-[#EFF4FF] px-3 py-1.5 text-xs font-semibold text-[#1E4FD8] hover:bg-blue-100"
                    >
                      <Link2 size={12} />Ask homeowner
                    </button>
                  )}
                </div>
              </div>
            ) : (
              zonePhotos.map(({ photo, reading }) => (
                <div key={photo.id} className="overflow-hidden rounded-xl border border-slate-200/90 bg-white">
                  <button
                    type="button"
                    onClick={() => onOpenPhoto(photo.id)}
                    className="relative block w-full text-left"
                    title="Click to inspect full resolution & bounding boxes"
                  >
                    <AnnotatedPhoto
                      src={`${photo.url}?w=720`}
                      alt={reading?.description ?? photo.id}
                      boxes={extractPhotoBoxes(reading, labels)}
                      compact
                    />
                    <span className="absolute top-2 left-2 rounded-md bg-[#0B1A3C]/85 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {photo.id}
                    </span>
                  </button>
                  <div className="space-y-1.5 p-3 text-xs">
                    {reading?.slots.length ? (
                      <div className="font-semibold text-[#0B1A3C]">
                        {reading.slots.map((s) => labels[s] ?? s).join(' · ')}
                      </div>
                    ) : null}
                    {reading?.description && <p className="leading-relaxed text-slate-600">{reading.description}</p>}
                    {reading && reading.findings.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {reading.findings.map((f, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200/80"
                          >
                            <AlertTriangle size={10} />
                            {f.code.replaceAll('_', ' ')}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}

            <div className="flex items-center justify-between pt-1 text-[11px]">
              <button
                type="button"
                onClick={onAddPhoto}
                className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-[#0B1A3C]"
              >
                <ImagePlus size={12} />Add another photo
              </button>
              <button
                type="button"
                onClick={onOpenAllPhotos}
                className="font-semibold text-[#1E4FD8] hover:underline"
              >
                All visit photos ({visit.photos.length}) →
              </button>
            </div>
          </div>
        )}

        {/* SCOPED MESSAGING-APP CHAT TAB FOR THIS PART */}
        {zoneTab === 'chat' && (
          <div className="animate-fade-in space-y-3">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                Messages &amp; voice notes about <strong className="text-slate-800">{zoneReport.label}</strong>
              </span>
              <button
                type="button"
                onClick={onAddVoiceNote}
                className="inline-flex items-center gap-1 font-semibold text-[#1E4FD8] hover:underline"
              >
                <Mic size={11} />Add voice note
              </button>
            </div>

            <ChatThread
              segments={visit.transcript}
              customerName={customerName}
              highlights={zoneHighlights}
              scopedIndices={zoneSegIndices}
              onShowFullChat={onOpenFullChat}
              emptyLabel={`Nothing was spoken about ${zoneReport.label} in the recording yet.`}
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Issue / Item Detail Pane:
 * Shows the item's related annotated photo(s) AND its messaging-app conversation exchange inline,
 * with direct resolution buttons and smooth 1/N open-issue stepping.
 */
function ItemDetailPane({
  visit,
  result,
  customerName,
  item,
  answer,
  zoneReport,
  relatedHazards,
  issueIds,
  missingCount,
  thumbs,
  labels,
  busy,
  onBack,
  onClose,
  onSelectItem,
  onOpenPhoto,
  onOpenFullChat,
  onJumpToChecklist,
  onCorrect,
  onUnlock,
  onAddPhoto,
  onAskHomeowner,
}: {
  visit: Payload['visit']
  result: NonNullable<Payload['result']>
  customerName: string
  item: Item
  answer: ItemAnswer
  zoneReport?: ZoneReport
  relatedHazards: Flag[]
  issueIds: string[]
  missingCount: number
  thumbs: Record<string, string>
  labels: Record<string, string>
  busy: boolean
  onBack: () => void
  onClose: () => void
  onSelectItem: (itemId: string) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onOpenFullChat: () => void
  onJumpToChecklist: () => void
  onCorrect: (v: string | string[] | null) => void
  onUnlock: () => void
  onAddPhoto: () => void
  onAskHomeowner: () => void
}) {
  const [evidenceFilter, setEvidenceFilter] = useState<'both' | 'photo' | 'chat'>('both')

  useEffect(() => {
    setEvidenceFilter('both')
  }, [item.id])

  const issueIndex = issueIds.indexOf(item.id)
  const nextIssueId =
    issueIds.length > 0
      ? issueIndex >= 0
        ? issueIds[(issueIndex + 1) % issueIds.length]
        : issueIds[0]
      : null
  const prevIssueId =
    issueIds.length > 1 && issueIndex >= 0 ? issueIds[(issueIndex - 1 + issueIds.length) % issueIds.length] : null

  // Collect all photos & transcript segments specifically tied to this item/issue
  const photoEv = answer.evidence.find((e) => e.photo_id)
  const photoCand = answer.candidates.find((c) => c.source === 'photo')
  const spokenCand = answer.candidates.find((c) => c.source === 'transcript')

  const itemPhotoIds = useMemo(() => {
    const ids = new Set<string>()
    if (item.type === 'Image' && Array.isArray(answer.value)) {
      answer.value.forEach((pid) => ids.add(pid))
    }
    answer.evidence.forEach((e) => {
      if (e.photo_id) ids.add(e.photo_id)
    })
    return Array.from(ids)
  }, [item.type, answer.value, answer.evidence])

  const primaryPhotoId = photoEv?.photo_id ?? itemPhotoIds[0]
  const primaryPhotoReading: PhotoReading | undefined = primaryPhotoId
    ? result.photos.find((r) => r.photo_id === primaryPhotoId)
    : undefined
  const primaryPhotoUrl = primaryPhotoId ? visit.photos.find((p) => p.id === primaryPhotoId)?.url : undefined

  const { itemSegIndices, itemHighlights } = useMemo(() => {
    const segs = new Set<number>()
    const hl: ChatHighlight[] = []
    for (const e of answer.evidence) {
      if (e.segment != null) {
        segs.add(e.segment)
        hl.push({
          segment: e.segment,
          quote: e.quote,
          tag: answer.status === 'conflict' ? 'Conflicting statement' : item.label,
          tone: answer.status === 'conflict' ? 'conflict' : 'evidence',
        })
      }
    }
    for (const st of result.transcript.statements ?? []) {
      if (st.item_id === item.id && st.evidence?.segment != null) {
        segs.add(st.evidence.segment)
        if (!hl.some((x) => x.segment === st.evidence.segment)) {
          hl.push({
            segment: st.evidence.segment,
            quote: st.evidence.quote,
            tag: answer.status === 'conflict' ? 'Conflicting statement' : item.label,
            tone: answer.status === 'conflict' ? 'conflict' : 'evidence',
          })
        }
      }
    }
    return {
      itemSegIndices: Array.from(segs).sort((a, b) => a - b),
      itemHighlights: hl,
    }
  }, [answer.evidence, answer.status, item.id, item.label, result.transcript.statements])

  const hasPhoto = !!primaryPhotoUrl && !!primaryPhotoId
  const hasChat = itemSegIndices.length > 0

  return (
    <div className="animate-panel-in flex h-full min-h-0 flex-col">
      {/* Sub-navigation bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-[#0B1A3C]"
        >
          <ArrowLeft size={13} />
          {zoneReport ? zoneReport.label : 'Back'}
        </button>

        <div className="flex items-center gap-1">
          {issueIds.length > 1 && issueIndex >= 0 && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
              <button
                type="button"
                onClick={() => prevIssueId && onSelectItem(prevIssueId)}
                className="p-1 hover:text-[#0B1A3C]"
                title="Previous open issue"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="px-1.5 font-semibold tabular-nums">
                {issueIndex + 1}/{issueIds.length}
              </span>
              <button
                type="button"
                onClick={() => nextIssueId && onSelectItem(nextIssueId)}
                className="p-1 hover:text-[#0B1A3C]"
                title="Next open issue"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onJumpToChecklist}
            title="Show this item in the full checklist"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#1E4FD8]"
          >
            Form
            <ExternalLink size={11} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Main In-Place Detail Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* Item Title & Status */}
        <div>
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5">
              <StatusTick status={answer.status} optional={!item.required} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] leading-snug font-bold text-[#0B1A3C]">
                {item.label}
                {item.required && <span className="ml-1 text-rose-500">*</span>}
              </h3>
              {item.description && <p className="mt-0.5 text-xs text-slate-500">{item.description}</p>}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 pl-7">
            <StatusChip status={answer.status} optional={!item.required} />
            <Confidence value={answer.status === 'corrected' || answer.type === 'Image' ? null : answer.confidence} />
            {answer.locked && (
              <button
                type="button"
                onClick={onUnlock}
                disabled={busy}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <RotateCcw size={11} />Undo confirmation
              </button>
            )}
          </div>
        </div>

        {/* Evidence Focus Switcher when both Photo & Chat exist */}
        {hasPhoto && hasChat && (
          <div className="inline-flex w-full rounded-xl bg-slate-100/90 p-1 text-xs font-semibold">
            {(
              [
                ['both', 'Photo + Chat'],
                ['photo', 'Photo only'],
                ['chat', `Chat (${itemSegIndices.length})`],
              ] as ['both' | 'photo' | 'chat', string][]
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setEvidenceFilter(k)}
                className={`flex-1 rounded-lg py-1 transition ${
                  evidenceFilter === k ? 'bg-white text-[#0B1A3C] shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        )}

        {/* CONFLICT RESOLUTION: Photo + Messaging-App Chat side-by-side / stacked */}
        {answer.status === 'conflict' ? (
          <div className="space-y-3 rounded-2xl border border-rose-200/90 bg-rose-50/45 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
              <Scale size={14} className="text-rose-600" />
              Photo &amp; conversation disagree — pick the ground truth
            </div>
            {answer.note && <p className="text-xs leading-relaxed text-rose-800/90">{answer.note}</p>}

            {/* 1. Photo Evidence */}
            {evidenceFilter !== 'chat' && (
              <div className="rounded-xl border border-slate-200/90 bg-white p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                  <span className="inline-flex items-center gap-1">
                    <Camera size={12} />What the photo shows
                  </span>
                  {primaryPhotoId && <span className="font-mono text-[#0B1A3C]">{primaryPhotoId}</span>}
                </div>
                {primaryPhotoUrl && primaryPhotoId && (
                  <button
                    type="button"
                    onClick={() => onOpenPhoto(primaryPhotoId, photoEv?.box_2d)}
                    className="mt-2 block w-full text-left"
                    title="Click to inspect full resolution & bounding boxes"
                  >
                    <AnnotatedPhoto
                      src={`${primaryPhotoUrl}?w=640`}
                      alt={primaryPhotoId}
                      boxes={extractPhotoBoxes(primaryPhotoReading, labels)}
                      highlightBox={photoEv?.box_2d}
                      compact
                    />
                  </button>
                )}
                {photoCand && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-bold text-[#0B1A3C]">{photoCand.values.join(', ')}</div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onCorrect(item.type === 'Checkbox' ? photoCand.values : photoCand.values[0])}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1A3C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1E4FD8] disabled:opacity-50"
                    >
                      <Check size={13} />Trust photo
                    </button>
                  </div>
                )}
                {photoEv?.note && <p className="mt-1 text-xs text-slate-500">{photoEv.note}</p>}
              </div>
            )}

            {/* 2. Messaging-App Chat Snippet */}
            {evidenceFilter !== 'photo' && (
              <div className="rounded-xl border border-slate-200/90 bg-white p-3">
                <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle size={12} />What was said on site
                  </span>
                  <span className="font-normal text-slate-400 normal-case">{customerName} &amp; You</span>
                </div>

                <ChatThread
                  segments={visit.transcript}
                  customerName={customerName}
                  highlights={itemHighlights}
                  scopedIndices={itemSegIndices}
                  compact
                  onShowFullChat={onOpenFullChat}
                />

                {spokenCand && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div className="text-sm font-bold text-[#0B1A3C]">{spokenCand.values.join(', ')}</div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onCorrect(item.type === 'Checkbox' ? spokenCand.values : spokenCand.values[0])}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:border-[#1E4FD8] hover:text-[#1E4FD8] disabled:opacity-50"
                    >
                      <Check size={13} />Trust conversation
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* NON-CONFLICT EVIDENCE: Inline Photo + Messaging-App Chat */
          <>
            {hasPhoto && evidenceFilter !== 'chat' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                  <span>Photo evidence</span>
                  <span className="font-mono text-slate-500">{primaryPhotoId}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenPhoto(primaryPhotoId!, photoEv?.box_2d)}
                  className="block w-full text-left"
                >
                  <AnnotatedPhoto
                    src={`${primaryPhotoUrl}?w=640`}
                    alt={primaryPhotoId!}
                    boxes={extractPhotoBoxes(primaryPhotoReading, labels)}
                    highlightBox={photoEv?.box_2d}
                    compact
                  />
                </button>
                {photoEv?.note && <p className="text-xs text-slate-500">{photoEv.note}</p>}
              </div>
            )}

            {hasChat && evidenceFilter !== 'photo' && (
              <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle size={12} />Related conversation
                  </span>
                  <span className="font-normal text-slate-400 normal-case">{customerName} &amp; You</span>
                </div>
                <ChatThread
                  segments={visit.transcript}
                  customerName={customerName}
                  highlights={itemHighlights}
                  scopedIndices={itemSegIndices}
                  compact
                  onShowFullChat={onOpenFullChat}
                />
              </div>
            )}
          </>
        )}

        {/* Missing item unified Homeowner CTA (works for BOTH missing photos and missing required details!) */}
        {answer.status === 'missing' && item.required && (
          <div className="rounded-xl border border-blue-200/90 bg-[#EFF4FF]/70 p-3">
            <div className="flex items-start gap-2">
              <Sparkles size={14} className="mt-0.5 shrink-0 text-[#1E4FD8]" />
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-bold text-[#0B1A3C]">
                  {item.type === 'Image' ? 'Missing required photo' : 'Missing required detail'}
                </div>
                <p className="mt-0.5 text-slate-600">
                  {missingCount > 1
                    ? `Send one combined link to ${customerName} for all ${missingCount} missing items at once.`
                    : `Send a 1-tap mobile link to ${customerName} so they can submit this without a second visit.`}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onAskHomeowner}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1841B5] disabled:opacity-50"
                  >
                    <Link2 size={13} />
                    {missingCount > 1 ? `Ask in 1 form (${missingCount} missing)` : 'Ask homeowner'}
                  </button>
                  {item.type === 'Image' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onAddPhoto}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <ImagePlus size={13} />Upload photo
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Direct Field Control. A missing required photo has no photos to show yet, and the card above already
            offers Ask homeowner and Upload photo, so the box would only repeat those two buttons. */}
        {!(answer.status === 'missing' && item.required && item.type === 'Image') && (
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5">
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            {answer.status === 'conflict'
              ? 'Or choose any answer directly'
              : item.type === 'Image'
              ? 'Assigned photos'
              : 'Checklist answer'}
          </div>
          <FieldControl
            item={item}
            answer={answer}
            thumbs={thumbs}
            busy={busy}
            onCorrect={onCorrect}
            onPhoto={(pid) => onOpenPhoto(pid)}
            onAddPhoto={onAddPhoto}
            onRequestPhoto={item.type === 'Image' ? onAskHomeowner : undefined}
          />
          {answer.status !== 'conflict' && answer.note && (
            <p className="mt-2 text-xs leading-relaxed text-slate-600">{answer.note}</p>
          )}
        </div>
        )}

        {/* Related Hazards in this area */}
        {relatedHazards.length > 0 && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              Planner notes for {zoneReport?.label ?? 'this area'}
            </div>
            {relatedHazards.map((h) => (
              <div
                key={h.code}
                className={`rounded-xl border px-3 py-2.5 text-xs ${
                  h.level === 'high'
                    ? 'border-rose-200/80 bg-rose-50/50 text-rose-950'
                    : 'border-amber-200/80 bg-amber-50/50 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle size={13} className={h.level === 'high' ? 'text-rose-600' : 'text-amber-600'} />
                  <span>{h.text}</span>
                </div>
                {h.advice && <p className="mt-1 text-slate-600">{h.advice}</p>}
                <GuidanceBox code={h.code} text={h.text} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Smooth Flow Footer */}
      {nextIssueId && nextIssueId !== item.id && (
        <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/80 px-4 py-2.5">
          <button
            type="button"
            onClick={() => onSelectItem(nextIssueId)}
            className="flex w-full items-center justify-between gap-2 rounded-xl bg-[#0B1A3C] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1E4FD8]"
          >
            <span className="truncate">Next open issue: {labels[nextIssueId] ?? nextIssueId}</span>
            <ArrowRight size={14} className="shrink-0" />
          </button>
        </div>
      )}
    </div>
  )
}

function AllIssuesOverview({
  visit,
  overview,
  result,
  hazards,
  itemMap,
  itemZones,
  zoneMap,
  thumbs,
  missingCount,
  onSelectZone,
  onSelectItem,
  onOpenEvidence,
  onAskHomeowner,
}: {
  visit: Payload['visit']
  overview: Payload['overview']
  result: NonNullable<Payload['result']>
  hazards: Flag[]
  itemMap: Record<string, Item>
  itemZones: Record<string, ZoneId>
  zoneMap: Record<ZoneId, ZoneReport>
  thumbs: Record<string, string>
  missingCount: number
  onSelectZone: (z: ZoneId) => void
  onSelectItem: (itemId: string) => void
  onOpenEvidence: (ev: Evidence) => void
  onAskHomeowner: (focusItemId?: string | null) => void
}) {
  const allItems = Object.values(result.items).filter((a) => itemMap[a.item_id] && a.status !== 'skipped')
  const conflicts = allItems.filter((a) => a.status === 'conflict')
  const reviews = allItems.filter((a) => a.status === 'needs_human')
  const missingPhotos = allItems.filter((a) => a.status === 'missing' && itemMap[a.item_id].required && itemMap[a.item_id].type === 'Image')
  const missingInfo = allItems.filter((a) => a.status === 'missing' && itemMap[a.item_id].required && itemMap[a.item_id].type !== 'Image')
  const totalOpen = conflicts.length + reviews.length + missingPhotos.length + missingInfo.length
  const zoneBadge = (itemId: string) => zoneMap[itemZones[itemId]]?.label

  return (
    <div className="animate-fade-in space-y-4 p-4">
      {totalOpen === 0 ? (
        <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/70 p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
            <CheckCircle2 size={17} className="text-emerald-600" />
            All required items verified
          </div>
          <p className="mt-1 text-xs leading-relaxed text-emerald-800">
            Photos and homeowner statements agree with zero gaps. Click any area on the house to inspect its photos &amp; messages.
          </p>
        </div>
      ) : (
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#0B1A3C]">Action queue</h2>
            <p className="text-xs text-slate-500">Click any item to compare its photo &amp; chat snippet.</p>
          </div>
          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 tabular-nums">
            {totalOpen} open
          </span>
        </div>
      )}

      {/* One-form homeowner request banner whenever any required items are missing */}
      {missingCount > 0 && (
        <button
          type="button"
          onClick={() => onAskHomeowner(null)}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-blue-200 bg-[#EFF4FF] px-3.5 py-2.5 text-left transition hover:bg-blue-100/80"
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1E4FD8] text-white">
              <Link2 size={15} />
            </span>
            <div>
              <div className="text-xs font-bold text-[#0B1A3C]">
                Ask {overview.customer} for {missingCount === 1 ? '1 missing item' : `all ${missingCount} missing items`}
              </div>
              <div className="text-[11px] text-slate-600">Combine photos &amp; questions into one mobile link</div>
            </div>
          </div>
          <ArrowRight size={14} className="shrink-0 text-[#1E4FD8]" />
        </button>
      )}

      {/* 1. Conflicts */}
      {conflicts.length > 0 && (
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-rose-700 uppercase">
            <Scale size={12} />Conflicts ({conflicts.length})
          </div>
          {conflicts.map((a) => {
            const item = itemMap[a.item_id]
            const preview = conflictPreview(a, visit.transcript, overview.customer)
            return (
              <button
                key={a.item_id}
                type="button"
                onClick={() => onSelectItem(a.item_id)}
                className="group flex w-full items-start gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/35 px-3 py-2.5 text-left transition hover:border-rose-400 hover:bg-rose-50/70"
              >
                <div className="mt-0.5">
                  <StatusTick status="conflict" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-rose-950">{item.label}</span>
                    {zoneBadge(a.item_id) && (
                      <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.2 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200/70">
                        {zoneBadge(a.item_id)}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-rose-800/85">
                    {preview.photoValue && preview.chatValue
                      ? `Photo: ${preview.photoValue} vs Chat: ${preview.chatValue}`
                      : preview.fallbackNote}
                  </div>
                  {preview.quote && (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-rose-200/70 bg-white/85 px-2 py-1 text-[11px] leading-snug text-slate-700">
                      <MessageCircle size={11} className="mt-0.5 shrink-0 text-rose-500" />
                      <span className="line-clamp-2 min-w-0">
                        {preview.speaker && <span className="font-semibold text-slate-900">{preview.speaker}: </span>}
                        <span className="italic">“{preview.quote}”</span>
                      </span>
                    </div>
                  )}
                </div>
                <ChevronRight size={14} className="mt-0.5 shrink-0 text-rose-400 transition group-hover:translate-x-0.5 group-hover:text-rose-700" />
              </button>
            )
          })}
        </section>
      )}

      {/* 2. Missing Required Photos & Info */}
      {(missingPhotos.length > 0 || missingInfo.length > 0) && (
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-amber-700 uppercase">
            <Camera size={12} />Missing ({missingPhotos.length + missingInfo.length})
          </div>
          {[...missingPhotos, ...missingInfo].map((a) => {
            const item = itemMap[a.item_id]
            return (
              <button
                key={a.item_id}
                type="button"
                onClick={() => onSelectItem(a.item_id)}
                className="group flex w-full items-center gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/30 px-3 py-2 text-left transition hover:border-amber-400"
              >
                <StatusTick status="missing" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-slate-900">{item.label}</div>
                  <div className="text-[11px] text-slate-500">
                    {zoneBadge(a.item_id)} · {item.type === 'Image' ? 'Required photo' : 'Required answer'}
                  </div>
                </div>
                <ChevronRight size={14} className="shrink-0 text-amber-500 transition group-hover:translate-x-0.5" />
              </button>
            )
          })}
        </section>
      )}

      {/* 3. Needs Review */}
      {reviews.length > 0 && (
        <section className="space-y-1.5">
          <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Needs confirmation ({reviews.length})
          </div>
          {reviews.map((a) => {
            const item = itemMap[a.item_id]
            return (
              <button
                key={a.item_id}
                type="button"
                onClick={() => onSelectItem(a.item_id)}
                className="group flex w-full items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-left transition hover:border-[#1E4FD8]/60 hover:bg-[#F8FAFF]"
              >
                <StatusTick status={a.status} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[#0B1A3C]">{item.label}</div>
                  <div className="truncate text-[11px] text-slate-500">{zoneBadge(a.item_id)} · Please verify</div>
                </div>
                <StatusChip status={a.status} />
                <ChevronRight size={14} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#1E4FD8]" />
              </button>
            )
          })}
        </section>
      )}

      {/* 4. Site Hazards */}
      {hazards.length > 0 && (
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            <ShieldAlert size={12} className="text-rose-600" />Planner warnings ({hazards.length})
          </div>
          {hazards.map((h) => (
            <div
              key={h.code}
              className={`rounded-xl border p-2.5 text-xs ${
                h.level === 'high' ? 'border-rose-200/80 bg-rose-50/40' : 'border-slate-200/80 bg-slate-50/60'
              }`}
            >
              <div className="flex items-start gap-2">
                <span className={`mt-0.5 shrink-0 rounded px-1.5 py-0.2 text-[9px] font-bold uppercase ${LEVEL_PILL[h.level]}`}>
                  {h.level}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">{h.text}</div>
                  {h.impact && <div className="mt-0.5 text-[11px] font-medium text-rose-700">{h.impact}</div>}
                  {h.evidence.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {h.evidence.map((e, i) => (
                        <EvidenceChip key={i} ev={e} onOpen={onOpenEvidence} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
                      ))}
                    </div>
                  )}
                  <GuidanceBox code={h.code} text={h.text} />
                </div>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* 5. Home Areas at a Glance */}
      <section className="space-y-1 border-t border-slate-100 pt-3">
        <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Areas of the home</div>
        {overview.zones.map((z) => {
          const t = ZONE_TONE[z.state]
          return (
            <button
              key={z.id}
              type="button"
              onClick={() => onSelectZone(z.id)}
              className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: t.stroke }} />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#0B1A3C]">{z.label}</span>
              <span className="text-[11px] font-medium" style={{ color: t.ink }}>
                {zoneSummary(z)}
              </span>
              {z.hazards.length > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-1.5 py-0.2 text-[10px] font-bold text-rose-700">
                  <AlertTriangle size={9} />{z.hazards.length}
                </span>
              )}
              <ChevronRight size={13} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-600" />
            </button>
          )
        })}
      </section>
    </div>
  )
}
