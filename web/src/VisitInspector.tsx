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
  ListChecks,
  MessageSquareQuote,
  QrCode,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnnotatedPhoto, extractPhotoBoxes } from './AnnotatedPhoto'
import type {
  Checklist,
  Evidence,
  Flag,
  Item,
  ItemAnswer,
  Payload,
  ZoneId,
  ZoneReport,
} from './api'
import { ZONE_TONE, zoneSummary } from './House'
import { FieldControl } from './ItemControls'
import { Confidence, EvidenceChip, shown, StatusChip, StatusTick } from './ui'

export type InspectorTab = 'inspect' | 'photos' | 'transcript' | 'checks'

const LEVEL_PILL: Record<Flag['level'], string> = {
  high: 'bg-rose-600 text-white',
  medium: 'bg-amber-500 text-white',
  low: 'bg-slate-200 text-slate-700',
}

export function VisitInspector({
  payload,
  zone,
  activeItemId,
  tab,
  focus,
  thumbs,
  labels,
  itemMap,
  issueIds,
  busy,
  onSelectZone,
  onSelectItem,
  onTabChange,
  onOpenEvidence,
  onOpenPhoto,
  onJumpToChecklist,
  onCorrect,
  onUnlock,
  onAddPhoto,
  onRequestPhoto,
}: {
  payload: Payload
  zone: ZoneId | null
  activeItemId: string | null
  tab: InspectorTab
  focus: { photo?: string; segment?: number; quote?: string | null; box?: number[] | null }
  thumbs: Record<string, string>
  labels: Record<string, string>
  itemMap: Record<string, Item>
  issueIds: string[]
  busy: boolean
  onSelectZone: (z: ZoneId | null) => void
  onSelectItem: (itemId: string | null) => void
  onTabChange: (t: InspectorTab) => void
  onOpenEvidence: (ev: Evidence) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onJumpToChecklist: (itemId: string) => void
  onCorrect: (itemId: string, v: string | string[] | null) => void
  onUnlock: (itemId: string) => void
  onAddPhoto: () => void
  onRequestPhoto: (itemId: string, slotLabel: string) => void
}) {
  const { visit, result, checklist, overview, item_zones } = payload
  const [photoMode, setPhotoMode] = useState<'slots' | 'all'>('slots')
  const [transcriptQuery, setTranscriptQuery] = useState('')
  const [returnItemId, setReturnItemId] = useState<string | null>(null)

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

  const openEvidenceFromItem = (ev: Evidence) => {
    if (ev.segment != null && activeItemId) {
      setReturnItemId(activeItemId)
    }
    onOpenEvidence(ev)
  }

  // Image slots for the "By slot" view in Photos tab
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

  const filteredSlots = useMemo(
    () => (zone ? imageSlots.filter((s) => s.zoneId === zone) : imageSlots),
    [imageSlots, zone],
  )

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

  const filteredTranscript = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase()
    if (!q) return visit.transcript
    return visit.transcript.filter(
      (s) => s.text.toLowerCase().includes(q) || s.speaker.toLowerCase().includes(q) || String(s.idx) === q,
    )
  }, [visit.transcript, transcriptQuery])

  if (!result) return null

  const filledSlotCount = imageSlots.filter((s) => Array.isArray(s.answer.value) && s.answer.value.length > 0).length

  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-slate-200/80 bg-white">
      {/* Clean Contextual Tab Strip */}
      <div className="flex shrink-0 items-center border-b border-slate-200/80 bg-slate-50/70 px-2 pt-1.5">
        {([
          ['inspect', zone ? zoneMap[zone]?.label ?? 'Inspect' : 'Inspect', issueIds.length > 0 ? issueIds.length : null],
          ['photos', 'Photos', `${visit.photos.length}`],
          ['transcript', 'Transcript', `${visit.transcript.length}`],
          ...(payload.score ? [['checks', 'Checks', `${payload.score.passed}/${payload.score.total}`]] : []),
        ] as [InspectorTab, string, number | string | null][]).map(([id, label, badge]) => {
          const active = tab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className={`relative flex items-center gap-1.5 rounded-t-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-white text-[#0B1A3C] shadow-[0_-1px_0_0_rgba(226,232,240,0.9),1px_0_0_0_rgba(226,232,240,0.9),-1px_0_0_0_rgba(226,232,240,0.9)]'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span className="max-w-[110px] truncate">{label}</span>
              {badge != null && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                    id === 'inspect' && typeof badge === 'number' && badge > 0
                      ? 'bg-rose-100 text-rose-700'
                      : active
                      ? 'bg-slate-100 text-slate-700'
                      : 'bg-slate-200/70 text-slate-600'
                  }`}
                >
                  {badge}
                </span>
              )}
              {active && <span className="absolute inset-x-0 -bottom-px h-px bg-white" />}
            </button>
          )
        })}
      </div>

      {/* Tab Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'inspect' && (
          <>
            {activeItem && activeAnswer ? (
              <ItemDetailPane
                visit={visit}
                result={result}
                item={activeItem}
                answer={activeAnswer}
                zoneReport={zoneMap[item_zones[activeItem.id] ?? 'documents']}
                relatedHazards={hazards.filter(
                  (h) => h.item_id === activeItem.id || hazardZoneMap[h.code] === item_zones[activeItem.id],
                )}
                issueIds={issueIds}
                thumbs={thumbs}
                labels={labels}
                busy={busy}
                onBack={() => onSelectItem(null)}
                onSelectItem={(id) => {
                  onSelectItem(id)
                  const z = item_zones[id]
                  if (z) onSelectZone(z)
                }}
                onOpenEvidence={openEvidenceFromItem}
                onOpenPhoto={onOpenPhoto}
                onJumpToChecklist={() => onJumpToChecklist(activeItem.id)}
                onCorrect={(v) => onCorrect(activeItem.id, v)}
                onUnlock={() => onUnlock(activeItem.id)}
                onAddPhoto={onAddPhoto}
                onRequestPhoto={() => onRequestPhoto(activeItem.id, activeItem.label)}
              />
            ) : selectedZoneReport ? (
              <ZoneDetailList
                zoneReport={selectedZoneReport}
                hazards={hazards.filter((h) => (hazardZoneMap[h.code] ?? (h.item_id ? item_zones[h.item_id] : undefined)) === selectedZoneReport.id)}
                itemMap={itemMap}
                answers={result.items}
                thumbs={thumbs}
                onClearZone={() => onSelectZone(null)}
                onSelectItem={onSelectItem}
                onOpenEvidence={onOpenEvidence}
                onRequestPhoto={onRequestPhoto}
              />
            ) : (
              <AllIssuesOverview
                checklist={checklist}
                overview={overview}
                result={result}
                hazards={hazards}
                itemMap={itemMap}
                itemZones={item_zones}
                zoneMap={zoneMap}
                thumbs={thumbs}
                onSelectZone={onSelectZone}
                onSelectItem={(id) => {
                  const z = item_zones[id]
                  if (z) onSelectZone(z)
                  onSelectItem(id)
                }}
                onOpenEvidence={onOpenEvidence}
                onRequestPhoto={onRequestPhoto}
              />
            )}
          </>
        )}

        {tab === 'photos' && (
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
                  All photos ({visit.photos.length})
                </button>
              </div>
              {zone && (
                <button
                  type="button"
                  onClick={() => onSelectZone(null)}
                  className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-[#1E4FD8] hover:bg-blue-100"
                >
                  {zoneMap[zone]?.label} <X size={11} />
                </button>
              )}
            </div>

            {photoMode === 'slots' ? (
              <div className="space-y-2.5">
                {filteredSlots.map(({ item, answer }) => {
                  const photoIds = Array.isArray(answer.value) ? answer.value : []
                  const isMissingReq = answer.status === 'missing' && item.required
                  if (answer.status === 'missing' && !item.required) return null
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 transition ${
                        isMissingReq
                          ? 'border-amber-200/90 bg-amber-50/40'
                          : 'border-slate-200/80 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const z = item_zones[item.id]
                            if (z) onSelectZone(z)
                            onSelectItem(item.id)
                            onTabChange('inspect')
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
                                {r && !r.quality.usable && (
                                  <span className="absolute right-1 bottom-1 rounded bg-amber-500 px-1 py-0.2 text-[9px] font-bold text-amber-950">
                                    retake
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
                            onClick={() => onRequestPhoto(item.id, item.label)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1841B5] disabled:opacity-50"
                          >
                            <QrCode size={12} />Ask homeowner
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

                {unassignedPhotos.length > 0 && !zone && (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-3">
                    <div className="text-xs font-semibold text-slate-600">
                      Unassigned or flagged photos ({unassignedPhotos.length})
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {unassignedPhotos.map((p) => {
                        const r = result.photos.find((x) => x.photo_id === p.id)
                        return (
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
                            {r && !r.quality.usable && (
                              <span className="absolute right-1 bottom-1 rounded bg-amber-500 px-1 text-[9px] font-bold text-amber-950">
                                retake
                              </span>
                            )}
                          </button>
                        )
                      })}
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
                        {p.added_later && (
                          <span className="absolute top-1.5 right-1.5 rounded bg-[#1E4FD8] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            added
                          </span>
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
                          {r?.slots.length ? (
                            r.slots.map((s) => labels[s] ?? s).join(' · ')
                          ) : (
                            <span className="text-slate-400">Unassigned</span>
                          )}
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

        {tab === 'transcript' && (
          <div className="p-3">
            {returnItemId && itemMap[returnItemId] && (
              <button
                type="button"
                onClick={() => {
                  onSelectItem(returnItemId)
                  setReturnItemId(null)
                  onTabChange('inspect')
                }}
                className="mb-2.5 flex w-full items-center gap-1.5 rounded-lg border border-blue-200 bg-[#EFF4FF] px-3 py-2 text-xs font-semibold text-[#1E4FD8] hover:bg-blue-100"
              >
                <ArrowLeft size={13} />
                Back to {itemMap[returnItemId].label}
              </button>
            )}
            <div className="relative mb-2.5">
              <Search size={13} className="pointer-events-none absolute top-2.5 left-3 text-slate-400" />
              <input
                value={transcriptQuery}
                onChange={(e) => setTranscriptQuery(e.target.value)}
                placeholder="Search conversation…"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-8 pl-8 text-xs text-slate-800 outline-none focus:border-[#1E4FD8] focus:bg-white"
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
            <div className="space-y-1">
              {filteredTranscript.length === 0 && (
                <p className="p-4 text-center text-xs text-slate-500">No matching conversation segments.</p>
              )}
              {filteredTranscript.map((s) => (
                <SegmentRow
                  key={s.idx}
                  idx={s.idx}
                  speaker={s.speaker}
                  start={s.start}
                  text={s.text}
                  active={focus.segment === s.idx}
                  quote={focus.segment === s.idx ? focus.quote : transcriptQuery || null}
                />
              ))}
            </div>
          </div>
        )}

        {tab === 'checks' && payload.score && (
          <div className="space-y-1 p-3 text-xs">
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
    </aside>
  )
}

function ItemDetailPane({
  visit,
  result,
  item,
  answer,
  zoneReport,
  relatedHazards,
  issueIds,
  thumbs,
  labels,
  busy,
  onBack,
  onSelectItem,
  onOpenEvidence,
  onOpenPhoto,
  onJumpToChecklist,
  onCorrect,
  onUnlock,
  onAddPhoto,
  onRequestPhoto,
}: {
  visit: Payload['visit']
  result: NonNullable<Payload['result']>
  item: Item
  answer: ItemAnswer
  zoneReport?: ZoneReport
  relatedHazards: Flag[]
  issueIds: string[]
  thumbs: Record<string, string>
  labels: Record<string, string>
  busy: boolean
  onBack: () => void
  onSelectItem: (itemId: string) => void
  onOpenEvidence: (ev: Evidence) => void
  onOpenPhoto: (photoId: string, box?: number[] | null) => void
  onJumpToChecklist: () => void
  onCorrect: (v: string | string[] | null) => void
  onUnlock: () => void
  onAddPhoto: () => void
  onRequestPhoto: () => void
}) {
  const issueIndex = issueIds.indexOf(item.id)
  const nextIssueId =
    issueIds.length > 0
      ? issueIndex >= 0
        ? issueIds[(issueIndex + 1) % issueIds.length]
        : issueIds[0]
      : null
  const prevIssueId =
    issueIds.length > 1 && issueIndex >= 0 ? issueIds[(issueIndex - 1 + issueIds.length) % issueIds.length] : null

  const photoEv = answer.evidence.find((e) => e.photo_id)
  const spokenEv = answer.evidence.find((e) => e.segment != null)
  const photoCand = answer.candidates.find((c) => c.source === 'photo')
  const spokenCand = answer.candidates.find((c) => c.source === 'transcript')
  const primaryPhotoReading = photoEv?.photo_id ? result.photos.find((r) => r.photo_id === photoEv.photo_id) : undefined
  const primaryPhotoUrl = photoEv?.photo_id ? visit.photos.find((p) => p.id === photoEv.photo_id)?.url : undefined

  return (
    <div className="animate-panel-in flex h-full flex-col">
      {/* Sub-navigation bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 bg-white px-4 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-[#0B1A3C]"
        >
          <ArrowLeft size={13} />
          {zoneReport ? zoneReport.label : 'All issues'}
        </button>

        <div className="flex items-center gap-1">
          {issueIds.length > 1 && issueIndex >= 0 && (
            <div className="mr-1 inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 text-[11px] text-slate-600">
              <button
                type="button"
                onClick={() => prevIssueId && onSelectItem(prevIssueId)}
                className="p-1 hover:text-[#0B1A3C]"
                title="Previous open issue"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="px-1.5 font-medium tabular-nums">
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
            Full form
            <ExternalLink size={11} />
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
          <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-7">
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

        {/* Conflict Side-by-Side Resolution RIGHT IN PLACE */}
        {answer.status === 'conflict' && (
          <div className="space-y-3 rounded-xl border border-rose-200/90 bg-rose-50/40 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
              <Scale size={14} className="text-rose-600" />
              Sources disagree — pick the ground truth
            </div>
            {answer.note && <p className="text-xs leading-relaxed text-rose-800/90">{answer.note}</p>}

            {/* Photo side */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                <span>Photo evidence</span>
                {photoEv?.photo_id && <span className="font-mono text-[#0B1A3C]">{photoEv.photo_id}</span>}
              </div>
              {primaryPhotoUrl && photoEv?.photo_id && (
                <button
                  type="button"
                  onClick={() => onOpenPhoto(photoEv.photo_id!, photoEv.box_2d)}
                  className="mt-2 block w-full text-left"
                  title="Click to inspect full resolution & bounding boxes"
                >
                  <AnnotatedPhoto
                    src={`${primaryPhotoUrl}?w=640`}
                    alt={photoEv.photo_id}
                    boxes={extractPhotoBoxes(primaryPhotoReading, labels)}
                    highlightBox={photoEv.box_2d}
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
                    <Check size={13} />Use photo
                  </button>
                </div>
              )}
              {photoEv?.note && <p className="mt-1 text-xs text-slate-500">{photoEv.note}</p>}
            </div>

            {/* Transcript side */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-3">
              <div className="flex items-center justify-between text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                <span>Spoken on site</span>
                {spokenEv?.segment != null && <span className="font-mono text-slate-600">Segment #{spokenEv.segment}</span>}
              </div>
              {spokenEv?.quote && (
                <button
                  type="button"
                  onClick={() => onOpenEvidence(spokenEv)}
                  className="mt-2 block w-full rounded-lg border border-amber-200/80 bg-amber-50/70 p-2.5 text-left transition hover:border-amber-400"
                >
                  <div className="text-xs leading-relaxed text-slate-800 italic">“{spokenEv.quote}”</div>
                  <div className="mt-1.5 text-[11px] font-semibold text-amber-900">Read in conversation →</div>
                </button>
              )}
              {spokenCand && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-[#0B1A3C]">{spokenCand.values.join(', ')}</div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCorrect(item.type === 'Checkbox' ? spokenCand.values : spokenCand.values[0])}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:border-[#1E4FD8] hover:text-[#1E4FD8] disabled:opacity-50"
                  >
                    <Check size={13} />Use spoken
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Direct Field Control (always available so consultant can tick or override cleanly) */}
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
            onRequestPhoto={item.type === 'Image' ? onRequestPhoto : undefined}
          />
          {answer.status !== 'conflict' && answer.note && (
            <p className="mt-2 text-xs leading-relaxed text-slate-600">{answer.note}</p>
          )}
        </div>

        {/* Grounded Evidence (non-conflict items — photo preview + quote right here!) */}
        {answer.status !== 'conflict' && answer.evidence.length > 0 && item.type !== 'Image' && (
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Grounded evidence</div>
            {primaryPhotoUrl && photoEv?.photo_id && (
              <button
                type="button"
                onClick={() => onOpenPhoto(photoEv.photo_id!, photoEv.box_2d)}
                className="block w-full text-left"
              >
                <AnnotatedPhoto
                  src={`${primaryPhotoUrl}?w=640`}
                  alt={photoEv.photo_id}
                  boxes={extractPhotoBoxes(primaryPhotoReading, labels)}
                  highlightBox={photoEv.box_2d}
                  compact
                />
              </button>
            )}
            <div className="flex flex-wrap gap-1.5">
              {answer.evidence.map((e, i) => (
                <EvidenceChip key={i} ev={e} onOpen={onOpenEvidence} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
              ))}
            </div>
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
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Smooth Flow Footer: jump to next open issue without losing context */}
      {nextIssueId && nextIssueId !== item.id && (
        <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/80 px-4 py-2.5">
          <button
            type="button"
            onClick={() => onSelectItem(nextIssueId)}
            className="flex w-full items-center justify-between gap-2 rounded-lg bg-[#0B1A3C] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1E4FD8]"
          >
            <span className="truncate">
              Next open issue: {labels[nextIssueId] ?? nextIssueId}
            </span>
            <ArrowRight size={14} className="shrink-0" />
          </button>
        </div>
      )}
    </div>
  )
}

function ZoneDetailList({
  zoneReport,
  hazards,
  itemMap,
  answers,
  thumbs,
  onClearZone,
  onSelectItem,
  onOpenEvidence,
  onRequestPhoto,
}: {
  zoneReport: ZoneReport
  hazards: Flag[]
  itemMap: Record<string, Item>
  answers: Record<string, ItemAnswer>
  thumbs: Record<string, string>
  onClearZone: () => void
  onSelectItem: (itemId: string) => void
  onOpenEvidence: (ev: Evidence) => void
  onRequestPhoto: (itemId: string, slotLabel: string) => void
}) {
  const tone = ZONE_TONE[zoneReport.state]
  const rows = zoneReport.items
    .map((id) => ({ item: itemMap[id], answer: answers[id] }))
    .filter((r) => r.item && r.answer && r.answer.status !== 'skipped' && !(r.answer.status === 'missing' && !r.item.required))

  const attention = rows.filter((r) => r.answer.status !== 'filled' && r.answer.status !== 'corrected')
  const verified = rows.filter((r) => r.answer.status === 'filled' || r.answer.status === 'corrected')

  return (
    <div className="animate-fade-in p-4">
      {/* Zone Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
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
          onClick={onClearZone}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          <X size={12} />All areas
        </button>
      </div>

      {/* Hazards in this zone */}
      {hazards.length > 0 && (
        <div className="mt-3.5 space-y-2">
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
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Attention Items */}
      {attention.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <div className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
            Needs attention ({attention.length})
          </div>
          {attention.map(({ item, answer }) => (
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
                    {answer.status === 'conflict'
                      ? 'Photo & transcript disagree — click to resolve'
                      : answer.status === 'missing'
                      ? item.type === 'Image'
                        ? 'Required photo missing'
                        : 'Not mentioned or visible'
                      : answer.note ?? 'Needs quick check'}
                  </div>
                </div>
                <StatusChip status={answer.status} />
                <ChevronRight size={14} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#1E4FD8]" />
              </button>
              {item.type === 'Image' && answer.status === 'missing' && (
                <button
                  type="button"
                  onClick={() => onRequestPhoto(item.id, item.label)}
                  title="Ask homeowner via QR / WhatsApp"
                  className="mr-1 shrink-0 rounded-lg border border-blue-200 bg-[#EFF4FF] p-2 text-[#1E4FD8] hover:bg-blue-100"
                >
                  <QrCode size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Verified Items */}
      {verified.length > 0 && (
        <div className="mt-4 space-y-1">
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
  )
}

function AllIssuesOverview({
  overview,
  result,
  hazards,
  itemMap,
  itemZones,
  zoneMap,
  thumbs,
  onSelectZone,
  onSelectItem,
  onOpenEvidence,
  onRequestPhoto,
}: {
  checklist: Checklist
  overview: Payload['overview']
  result: NonNullable<Payload['result']>
  hazards: Flag[]
  itemMap: Record<string, Item>
  itemZones: Record<string, ZoneId>
  zoneMap: Record<ZoneId, ZoneReport>
  thumbs: Record<string, string>
  onSelectZone: (z: ZoneId) => void
  onSelectItem: (itemId: string) => void
  onOpenEvidence: (ev: Evidence) => void
  onRequestPhoto: (itemId: string, slotLabel: string) => void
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
            Photos and homeowner statements agree with zero gaps. Click any area on the house to inspect its evidence.
          </p>
        </div>
      ) : (
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#0B1A3C]">Action queue</h2>
            <p className="text-xs text-slate-500">Click any item to inspect evidence and resolve right here.</p>
          </div>
          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 tabular-nums">
            {totalOpen} open
          </span>
        </div>
      )}

      {/* 1. Conflicts */}
      {conflicts.length > 0 && (
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-rose-700 uppercase">
            <Scale size={12} />Conflicts ({conflicts.length})
          </div>
          {conflicts.map((a) => {
            const item = itemMap[a.item_id]
            return (
              <button
                key={a.item_id}
                type="button"
                onClick={() => onSelectItem(a.item_id)}
                className="group flex w-full items-center gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/35 px-3 py-2.5 text-left transition hover:border-rose-400 hover:bg-rose-50/70"
              >
                <StatusTick status="conflict" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-rose-950">{item.label}</span>
                    {zoneBadge(a.item_id) && (
                      <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.2 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200/70">
                        {zoneBadge(a.item_id)}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-rose-800/80">
                    {a.candidates.map((c) => `${c.source === 'photo' ? 'Photo' : 'Spoken'}: ${c.values.join(', ')}`).join(' vs ')}
                  </div>
                </div>
                <ChevronRight size={14} className="shrink-0 text-rose-400 transition group-hover:translate-x-0.5 group-hover:text-rose-700" />
              </button>
            )
          })}
        </section>
      )}

      {/* 2. Missing Required Photos */}
      {missingPhotos.length > 0 && (
        <section className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-amber-700 uppercase">
            <Camera size={12} />Missing photos ({missingPhotos.length})
          </div>
          {missingPhotos.map((a) => {
            const item = itemMap[a.item_id]
            return (
              <div
                key={a.item_id}
                className="group flex items-center gap-1.5 rounded-xl border border-amber-200/80 bg-amber-50/35 p-1.5 transition hover:border-amber-400"
              >
                <button
                  type="button"
                  onClick={() => onSelectItem(a.item_id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left"
                >
                  <StatusTick status="missing" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-slate-900">{item.label}</div>
                    <div className="text-[11px] text-slate-500">{zoneBadge(a.item_id)} · Required before quoting</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onRequestPhoto(item.id, item.label)}
                  className="mr-1 inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1E4FD8] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1841B5]"
                >
                  <QrCode size={12} />Ask
                </button>
              </div>
            )
          })}
        </section>
      )}

      {/* 3. Needs Review & Missing Info */}
      {(reviews.length > 0 || missingInfo.length > 0) && (
        <section className="space-y-1.5">
          <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
            Needs confirmation ({reviews.length + missingInfo.length})
          </div>
          {[...reviews, ...missingInfo].map((a) => {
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
                  <div className="truncate text-[11px] text-slate-500">
                    {zoneBadge(a.item_id)} · {a.status === 'needs_human' ? 'Please verify' : 'Missing detail'}
                  </div>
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

function SegmentRow({
  idx,
  speaker,
  start,
  text,
  active,
  quote,
}: {
  idx: number
  speaker: string
  start: string | null
  text: string
  active: boolean
  quote?: string | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [active, quote])
  const at = quote ? text.toLowerCase().indexOf(quote.toLowerCase()) : -1
  return (
    <div
      ref={ref}
      className={`rounded-xl px-2.5 py-2 text-xs transition ${
        active ? 'bg-amber-50 ring-1 ring-amber-300' : 'hover:bg-slate-50'
      }`}
    >
      <div className="flex items-baseline gap-2 text-[11px] text-slate-500">
        <span className="font-mono text-slate-400">#{idx}</span>
        <span className={`font-semibold ${speaker.toLowerCase().startsWith('consultant') ? 'text-[#1E4FD8]' : 'text-emerald-700'}`}>
          {speaker}
        </span>
        {start && <span className="tabular-nums">{start}</span>}
      </div>
      <p className="mt-0.5 leading-relaxed text-slate-800">
        {at >= 0 && quote ? (
          <>
            {text.slice(0, at)}
            <mark>{text.slice(at, at + quote.length)}</mark>
            {text.slice(at + quote.length)}
          </>
        ) : (
          text
        )}
      </p>
    </div>
  )
}
