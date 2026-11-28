import { AlertTriangle, Camera, CheckCircle2, ClipboardCheck, Copy, FileJson, FlaskConical, ImagePlus, Loader2, Mic, Play, Plus, RotateCcw, Square, Trash2, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type AppStatus, type Evidence, type Flag, type Item, type ItemAnswer, type Payload, type VisitSummary } from './api'
import Scoreboard from './Scoreboard'
import { Button, Confidence, EvidenceChip, Modal, OPTIONAL, shown, STATUS, StatusChip } from './ui'

type Focus = { photo?: string; segment?: number; quote?: string | null }
type Tab = 'photos' | 'transcript' | 'checks'

const LEVEL: Record<Flag['level'], string> = {
  high: 'bg-rose-600 text-white',
  medium: 'bg-amber-400 text-amber-950',
  low: 'bg-slate-200 text-slate-700',
}

export default function App() {
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [visits, setVisits] = useState<VisitSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [payload, setPayload] = useState<Payload | null>(null)
  const [page, setPage] = useState<'visit' | 'scoreboard'>('visit')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [focus, setFocus] = useState<Focus>({})
  const [tab, setTab] = useState<Tab>('photos')
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [noting, setNoting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const refresh = useCallback(() => api.visits().then(setVisits), [])

  useEffect(() => {
    api.status().then(setStatus)
    api.labels().then(setLabels)
    api.visits().then((v) => {
      setVisits(v)
      if (v.length) setSelected(v[0].id)
    })
  }, [])

  useEffect(() => {
    if (!selected) return
    setPayload(null)
    setFocus({})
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

  const visit = payload?.visit
  const result = payload?.result
  const checklist = payload?.checklist
  const thumbs = useMemo(() => Object.fromEntries((visit?.photos ?? []).map((p) => [p.id, `${p.url}?w=240`])), [visit])

  const required = useMemo(() => Object.fromEntries((checklist?.blocks ?? []).flatMap((b) => b.segments.flatMap((s) => s.items.map((i) => [i.id, i.required])))), [checklist])

  // test visits are read-only: adding a photo or note first makes a working copy
  const editableId = async (): Promise<string | null> => {
    if (!visit) return null
    if (visit.kind === 'upload') return visit.id
    const copy = await act('Making a working copy', () => api.copy(visit.id))
    return copy?.visit.id ?? null
  }

  const openEvidence = (ev: Evidence) => {
    if (ev.photo_id) {
      setTab('photos')
      setFocus({ photo: ev.photo_id })
      setLightbox(ev.photo_id)
    } else if (ev.segment != null) {
      setTab('transcript')
      setFocus({ segment: ev.segment, quote: ev.quote })
    }
  }

  const jumpTo = (itemId: string) => document.getElementById(`item-${itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    Object.values(result?.items ?? {}).forEach((a) => {
      if (a.status === 'missing' && !required[a.item_id]) return // an empty optional field is not a gap
      c[a.status] = (c[a.status] ?? 0) + 1
    })
    return c
  }, [result, required])

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-4 border-b border-slate-200 bg-white px-5 py-2.5">
        <div className="flex items-center gap-2 font-semibold"><ClipboardCheck size={18} className="text-emerald-600" />Site Visit Copilot</div>
        <nav className="flex gap-1 text-sm">
          {(['visit', 'scoreboard'] as const).map((p) => (
            <button key={p} onClick={() => setPage(p)} className={`rounded-md px-3 py-1 ${page === p ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              {p === 'visit' ? 'Visits' : 'Scoreboard'}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-slate-500">
          {busy && <span className="inline-flex items-center gap-1.5 text-slate-700"><Loader2 size={14} className="animate-spin" />{busy}…</span>}
          {status && (
            <span className={`rounded-full px-2 py-0.5 ring-1 ring-inset ${status.default_provider === 'gemini' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}
              title={status.default_provider === 'gemini' ? 'Photos and transcript are read by Gemini' : 'No Gemini key set. Answers come from hand-written labels, not from a model.'}>
              {status.default_provider === 'gemini' ? 'Gemini' : 'Offline stand-in (no model)'}
            </span>
          )}
        </div>
      </header>

      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-rose-200 bg-rose-50 px-5 py-2 text-sm text-rose-800">
          <XCircle size={15} />{error}
          <button className="ml-auto underline" onClick={() => setError(null)}>dismiss</button>
        </div>
      )}

      {page === 'scoreboard' ? (
        <Scoreboard labels={labels} onOpenVisit={(id) => { setSelected(id); setPage('visit') }} onError={setError} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="p-3"><Button primary onClick={() => setCreating(true)}><Plus size={15} />New visit</Button></div>
            <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
              {(['upload', 'test'] as const).map((kind) => {
                const list = visits.filter((v) => v.kind === kind)
                if (!list.length) return null
                return (
                  <div key={kind} className="mb-3">
                    <div className="px-2 py-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">{kind === 'test' ? 'Test visits (known answers)' : 'Your visits'}</div>
                    {list.map((v) => (
                      <button key={v.id} onClick={() => setSelected(v.id)}
                        className={`mb-0.5 w-full rounded-lg px-2.5 py-2 text-left ${selected === v.id ? 'bg-slate-100' : 'hover:bg-slate-50'}`}>
                        <div className="text-sm leading-snug font-medium">{v.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                          <span>{v.photos} photos</span>
                          {v.checklist === 'reonic' && <span className="rounded bg-emerald-50 px-1 text-emerald-700">Reonic checklist</span>}
                          {v.has_result ? (
                            <>
                              {(v.status_counts.conflict ?? 0) > 0 && <span className="text-rose-600">{v.status_counts.conflict} conflict</span>}
                              {(v.status_counts.missing ?? 0) > 0 && <span className="text-amber-700">{v.status_counts.missing} missing</span>}
                              {v.high_flags > 0 && <span className="inline-flex items-center gap-0.5 text-rose-600"><AlertTriangle size={11} />{v.high_flags}</span>}
                            </>
                          ) : <span>not run yet</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                )
              })}
            </div>
          </aside>

          <main className="min-w-0 flex-1 overflow-auto">
            {!visit || !checklist ? (
              <div className="p-10 text-sm text-slate-500">Loading…</div>
            ) : (
              <div className="mx-auto max-w-[1500px] p-5">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h1 className="text-xl font-semibold">{visit.title}</h1>
                    {visit.description && <p className="mt-1 max-w-3xl text-sm text-slate-600">{visit.description}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={async () => { const id = await editableId(); if (id) fileInput.current?.click() }} disabled={!!busy}><ImagePlus size={15} />Add photo</Button>
                    <Button onClick={() => setNoting(true)} disabled={!!busy}><Mic size={15} />Add note</Button>
                    {visit.checklist === 'reonic' && result && <a href={`/api/visits/${visit.id}/export`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50" title="The filled checklist keyed by Reonic's item and part ids"><FileJson size={15} />Export</a>}
                    {visit.kind === 'test' && <Button onClick={() => act('Making a working copy', () => api.copy(visit.id))} disabled={!!busy} title="Same photos and transcript, free to edit"><Copy size={15} />Working copy</Button>}
                    {visit.kind === 'upload' && <Button onClick={async () => { await api.remove(visit.id); const v = await api.visits(); setVisits(v); setSelected(v[0]?.id ?? null) }} disabled={!!busy}><Trash2 size={15} /></Button>}
                    <Button primary onClick={() => act('Reading photos and transcript', () => api.run(visit.id, true))} disabled={!!busy}>
                      {result ? <><RotateCcw size={15} />Run again</> : <><Play size={15} />Fill checklist</>}
                    </Button>
                  </div>
                  <input ref={fileInput} type="file" accept="image/*" multiple hidden
                    onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length && payload) act('Reading the new photo', () => api.addPhotos(payload.visit.id, files)) }} />
                </div>

                {!result ? (
                  <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
                    <p className="text-sm text-slate-600">{visit.photos.length} unsorted photos and a {visit.transcript.length}-segment conversation are ready.</p>
                    <div className="mt-4 inline-block"><Button primary onClick={() => act('Reading photos and transcript', () => api.run(visit.id))} disabled={!!busy}><Play size={15} />Fill checklist</Button></div>
                    <div className="mt-6 flex flex-wrap justify-center gap-2">
                      {visit.photos.map((p) => <img key={p.id} src={`${p.url}?w=240`} alt={p.id} className="h-20 w-28 rounded-md object-cover" />)}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                      {(['filled', 'corrected', 'conflict', 'missing', 'needs_human'] as const).filter((s) => counts[s]).map((s) => (
                        <span key={s} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ring-inset ${STATUS[s].chip}`}>{counts[s]} {STATUS[s].label.toLowerCase()}</span>
                      ))}
                      <span className="mx-1 h-4 w-px bg-slate-300" />
                      {result.trace.map((s, i) => (
                        <span key={s.name} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-slate-600 ring-1 ring-slate-200 ring-inset" title={s.detail}>
                          <span className="font-semibold text-slate-900">{i + 1}. {s.name}</span>{s.detail}<span className="text-slate-400">{s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`}</span>
                        </span>
                      ))}
                    </div>

                    <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
                      <div className="min-w-0 space-y-5">
                        <FlagList flags={result.flags} thumbs={thumbs} onOpen={openEvidence} onJump={jumpTo} />
                        {checklist.blocks.map((b) => (
                          <section key={b.id}>
                            {b.segments.map((s) => {
                              const fields = s.items.filter((i) => !['Title', 'Description', 'Signature'].includes(i.type) && result.items[i.id])
                              const done = fields.filter((i) => ['filled', 'corrected'].includes(result.items[i.id].status)).length
                              return (
                              <div key={s.id} className="mb-4">
                                <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-slate-700">
                                  {s.title === b.title || s.title.startsWith(b.title.split(' ')[0]) ? s.title : `${b.title} · ${s.title}`}
                                  <span className="text-xs font-normal text-slate-400">{done} of {fields.length} filled</span>
                                </h3>
                                <div className="space-y-2">
                                  {s.items.map((item) => item.type === 'Description'
                                    ? <p key={item.id} className="text-xs text-slate-500">{item.label}</p>
                                    : item.type === 'Title'
                                    ? <p key={item.id} className="pt-1 text-xs font-semibold tracking-wide text-slate-400 uppercase">{item.label}</p>
                                    : result.items[item.id] && (
                                      <ItemCard key={item.id} item={item} answer={result.items[item.id]} thumbs={thumbs} busy={!!busy}
                                        onOpen={openEvidence} onPhoto={setLightbox}
                                        onCorrect={(v) => act('Updating the checklist', () => api.correct(visit.id, item.id, v))}
                                        onUnlock={() => act('Updating the checklist', () => api.unlock(visit.id, item.id))}
                                        onAddPhoto={async () => { const id = await editableId(); if (id) fileInput.current?.click() }} />
                                    ))}
                                </div>
                              </div>
                              )
                            })}
                          </section>
                        ))}
                      </div>

                      <div className="xl:sticky xl:top-0 xl:max-h-[calc(100vh-70px)] xl:self-start xl:overflow-auto">
                        <div className="rounded-xl border border-slate-200 bg-white">
                          <div className="flex border-b border-slate-200 text-sm">
                            {([['photos', `Photos (${visit.photos.length})`], ['transcript', `Conversation (${visit.transcript.length})`], ...(payload.score ? [['checks', `Checks ${payload.score.passed}/${payload.score.total}`]] : [])] as [Tab, string][]).map(([t, label]) => (
                              <button key={t} onClick={() => setTab(t)} className={`px-3.5 py-2.5 ${tab === t ? 'border-b-2 border-slate-900 font-semibold' : 'text-slate-500'}`}>{label}</button>
                            ))}
                          </div>
                          <div className="p-3">
                            {tab === 'photos' && (
                              <div className="grid grid-cols-2 gap-2.5">
                                {visit.photos.map((p) => {
                                  const r = result.photos.find((x) => x.photo_id === p.id)
                                  return (
                                    <button key={p.id} onClick={() => setLightbox(p.id)} className={`overflow-hidden rounded-lg border text-left ${focus.photo === p.id ? 'border-slate-900 ring-2 ring-slate-900' : 'border-slate-200 hover:border-slate-400'}`}>
                                      <div className="relative">
                                        <img src={`${p.url}?w=480`} alt={r?.description ?? p.id} className="h-28 w-full object-cover" />
                                        <span className="absolute top-1 left-1 rounded bg-slate-900/80 px-1.5 text-[11px] font-medium text-white">{p.id}</span>
                                        {p.added_later && <span className="absolute top-1 right-1 rounded bg-blue-600 px-1.5 text-[11px] text-white">added</span>}
                                        {r && !r.quality.usable && <span className="absolute right-1 bottom-1 rounded bg-rose-600 px-1.5 text-[11px] text-white">retake: {r.quality.issues[0]}</span>}
                                      </div>
                                      <div className="p-2 text-xs">
                                        <div className="font-medium text-slate-800">{r?.slots.length ? r.slots.map((s) => labels[s] ?? s).join(' · ') : <span className="text-slate-400">No slot</span>}</div>
                                        <div className="mt-0.5 line-clamp-2 text-slate-500">{r?.error ? <span className="text-rose-600">{r.error}</span> : r?.description}</div>
                                      </div>
                                    </button>
                                  )
                                })}
                              </div>
                            )}
                            {tab === 'transcript' && (
                              <div className="space-y-1.5">
                                {visit.transcript.length === 0 && <p className="p-3 text-sm text-slate-500">No conversation for this visit.</p>}
                                {visit.transcript.map((s) => <SegmentRow key={s.idx} idx={s.idx} speaker={s.speaker} start={s.start} text={s.text} active={focus.segment === s.idx} quote={focus.segment === s.idx ? focus.quote : null} />)}
                              </div>
                            )}
                            {tab === 'checks' && payload.score && (
                              <div className="space-y-1 text-xs">
                                <p className="mb-2 text-slate-500">This test visit has known answers. Each row compares the copilot with them. Fields you changed are scored on what the copilot had answered.</p>
                                {[...payload.score.rows].sort((a, b) => Number(a.ok) - Number(b.ok) || Number(b.kind === 'trap') - Number(a.kind === 'trap')).map((r, i) => (
                                  <div key={i} className={`flex items-start gap-2 rounded-md px-2 py-1.5 ${r.ok ? '' : 'bg-rose-50'}`}>
                                    {r.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-rose-600" />}
                                    <div className="min-w-0">
                                      <span className="mr-1.5 rounded bg-slate-100 px-1 text-[10px] text-slate-500 uppercase">{r.kind.replace('_', ' ')}</span>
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

      {lightbox && visit && (() => {
        const p = visit.photos.find((x) => x.id === lightbox)
        const r = result?.photos.find((x) => x.photo_id === lightbox)
        if (!p) return null
        return (
          <Modal title={`${p.id}${r?.slots.length ? ' · ' + r.slots.map((s) => labels[s] ?? s).join(' · ') : ''}`} onClose={() => setLightbox(null)} wide>
            <img src={`${p.url}?w=1600`} alt={r?.description ?? p.id} className="max-h-[62vh] w-full rounded-lg bg-slate-100 object-contain" />
            {r && (
              <div className="mt-3 space-y-2 text-sm">
                <p className="text-slate-700">{r.description}</p>
                {!r.quality.usable && <p className="text-rose-700">Not usable: {r.quality.issues.join(', ')}. Retake this photo.</p>}
                {r.observations.map((o, i) => (
                  <p key={i} className="text-slate-600"><span className="font-medium text-slate-900">{labels[o.item_id] ?? o.item_id}:</span> {o.values.join(', ')} <span className="text-slate-400">({Math.round(o.confidence * 100)}%)</span></p>
                ))}
                {r.findings.map((f, i) => <p key={i} className="text-rose-700"><AlertTriangle size={13} className="mr-1 inline" />{f.code.replaceAll('_', ' ')}</p>)}
              </div>
            )}
          </Modal>
        )
      })()}

      {creating && <NewVisit onClose={() => setCreating(false)} onCreate={async (title, transcript, files) => { setCreating(false); await act('Reading photos and transcript', () => api.create(title, transcript, files)) }} />}
      {noting && visit && <NoteModal voice={!!status?.gradium} onClose={() => setNoting(false)} onSave={async (text) => { setNoting(false); const id = await editableId(); if (id) await act('Reading the note', () => api.addNote(id, text)) }} />}
    </div>
  )
}

function SegmentRow({ idx, speaker, start, text, active, quote }: { idx: number; speaker: string; start: string | null; text: string; active: boolean; quote?: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (active) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, [active, quote])
  const at = quote ? text.toLowerCase().indexOf(quote.toLowerCase()) : -1
  return (
    <div ref={ref} className={`rounded-lg px-2.5 py-2 text-sm ${active ? 'bg-amber-50 ring-1 ring-amber-300' : ''}`}>
      <div className="flex items-baseline gap-2 text-xs text-slate-500">
        <span className="font-mono text-slate-400">{idx}</span>
        <span className={`font-semibold ${speaker.toLowerCase().startsWith('consultant') ? 'text-slate-700' : 'text-emerald-700'}`}>{speaker}</span>
        {start && <span>{start}</span>}
      </div>
      <p className="mt-0.5 text-slate-800">
        {at >= 0 && quote ? <>{text.slice(0, at)}<mark>{text.slice(at, at + quote.length)}</mark>{text.slice(at + quote.length)}</> : text}
      </p>
    </div>
  )
}

function FlagList({ flags, thumbs, onOpen, onJump }: { flags: Flag[]; thumbs: Record<string, string>; onOpen: (e: Evidence) => void; onJump: (id: string) => void }) {
  const isGap = (f: Flag) => f.code.startsWith('missing_photo:') || f.code.startsWith('missing_info:')
  const risks = flags.filter((f) => !isGap(f))
  const gaps = flags.filter(isGap)
  if (!flags.length) {
    return <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><CheckCircle2 size={16} />Nothing to flag. Photos and conversation agree and nothing required is missing.</div>
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold">For the planner: {risks.length ? `${risks.length} thing${risks.length > 1 ? 's' : ''} to know` : 'no risks or conflicts'}</div>
      <ul className="divide-y divide-slate-100">
        {risks.map((f) => (
          <li key={f.code} className="flex gap-3 px-4 py-2.5">
            <span className={`mt-0.5 h-fit w-16 shrink-0 rounded px-1.5 py-0.5 text-center text-[11px] font-semibold uppercase ${LEVEL[f.level]}`}>{f.level}</span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">
                {f.item_id ? <button className="text-left underline decoration-slate-300 underline-offset-2 hover:decoration-slate-700" onClick={() => onJump(f.item_id!)}>{f.text}</button> : f.text}
              </div>
              {f.advice && <div className="text-sm text-slate-600">{f.advice}</div>}
              {f.evidence.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{f.evidence.map((e, i) => <EvidenceChip key={i} ev={e} onOpen={onOpen} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />)}</div>}
            </div>
          </li>
        ))}
      </ul>
      {gaps.length > 0 && (
        <div className="border-t border-slate-200 bg-amber-50/50 px-4 py-3">
          <div className="text-sm font-semibold text-amber-900">Still missing: {gaps.length} required field{gaps.length > 1 ? 's' : ''}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {gaps.map((f) => (
              <button key={f.code} onClick={() => f.item_id && onJump(f.item_id)} className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2.5 py-1 text-xs text-amber-900 hover:border-amber-400">
                {f.code.startsWith('missing_photo:') ? <Camera size={12} /> : <AlertTriangle size={12} />}
                {f.text.replace(/^Missing (photo|information): /, '')}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ItemCard({ item, answer, thumbs, busy, onCorrect, onUnlock, onOpen, onPhoto, onAddPhoto }: {
  item: Item; answer: ItemAnswer; thumbs: Record<string, string>; busy: boolean
  onCorrect: (v: string | string[] | null) => void; onUnlock: () => void; onOpen: (e: Evidence) => void; onPhoto: (id: string) => void; onAddPhoto: () => void
}) {
  const [text, setText] = useState(typeof answer.value === 'string' ? answer.value : '')
  useEffect(() => { setText(typeof answer.value === 'string' ? answer.value : '') }, [answer.value])
  const list = Array.isArray(answer.value) ? answer.value : []
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-sm disabled:opacity-60 ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'}`
  const source = { photo: 'Photo shows', transcript: 'Conversation says' } as const

  return (
    <div id={`item-${item.id}`} className="flex overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className={`w-1 shrink-0 ${answer.status === 'missing' && !item.required ? OPTIONAL.bar : STATUS[answer.status].bar}`} />
      <div className="min-w-0 flex-1 p-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 text-sm font-medium">
            {item.group && item.group !== item.label && <span className="mr-1.5 font-normal text-slate-400">{item.group} ·</span>}
            {item.label}{item.required && <span className="ml-1 text-rose-500" title="Required">*</span>}
            {item.description && <div className="mt-0.5 text-xs font-normal text-slate-500">{item.description}</div>}
          </div>
          <Confidence value={answer.status === 'corrected' || answer.type === 'Image' ? null : answer.confidence} />
          <StatusChip status={answer.status} optional={!item.required} />
        </div>

        <div className="mt-2.5">
          {item.type === 'Radio' && (
            <div className="flex flex-wrap gap-1.5">
              {item.options.map((o) => <button key={o} disabled={busy || !!item.computed} className={pill(answer.value === o)} onClick={() => onCorrect(o)}>{o}</button>)}
            </div>
          )}
          {item.type === 'Checkbox' && (
            <div className="flex flex-wrap gap-1.5">
              {item.options.map((o) => <button key={o} disabled={busy} className={pill(list.includes(o))} onClick={() => onCorrect(list.includes(o) ? list.filter((x) => x !== o) : [...list.filter((x) => x !== 'None' && o !== 'None'), o])}>{o}</button>)}
            </div>
          )}
          {item.type === 'Freetext' && (
            <div className="flex gap-2">
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Not mentioned and not visible" disabled={busy}
                onKeyDown={(e) => { if (e.key === 'Enter' && text !== (answer.value ?? '')) onCorrect(text) }}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-slate-600" />
              {text !== (answer.value ?? '') && <Button primary onClick={() => onCorrect(text)} disabled={busy}>Save</Button>}
            </div>
          )}
          {item.type === 'Image' && (
            <div className="flex flex-wrap items-center gap-2">
              {list.map((id) => (
                <button key={id} onClick={() => onPhoto(id)} className="relative overflow-hidden rounded-lg border border-slate-200 hover:border-slate-500">
                  <img src={thumbs[id]} alt={id} className="h-16 w-24 object-cover" />
                  <span className="absolute top-0.5 left-0.5 rounded bg-slate-900/80 px-1 text-[10px] text-white">{id}</span>
                </button>
              ))}
              <button onClick={onAddPhoto} disabled={busy} className="flex h-16 w-24 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 hover:border-slate-500 hover:text-slate-700">
                <Camera size={15} />{list.length ? 'Add' : 'Add photo'}
              </button>
            </div>
          )}
          {item.type === 'Signature' && <p className="text-sm text-slate-500">Left empty on purpose. A person signs.</p>}
        </div>

        {answer.status === 'conflict' && answer.candidates.length > 0 && (
          <div className="mt-3 rounded-lg bg-rose-50 p-2.5">
            <div className="text-sm text-rose-900">{answer.note}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {answer.candidates.map((c) => (
                <button key={c.source} disabled={busy} onClick={() => onCorrect(item.type === 'Checkbox' ? c.values : c.values[0])}
                  className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-sm text-slate-800 hover:border-rose-400">
                  {source[c.source]}: <span className="font-semibold">{c.values.join(', ')}</span><span className="ml-2 text-rose-700 underline">use this</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {answer.status !== 'conflict' && answer.note && <p className="mt-2 text-sm text-slate-600">{answer.note}</p>}

        {(answer.evidence.length > 0 || answer.locked) && item.type !== 'Image' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {answer.evidence.map((e, i) => <EvidenceChip key={i} ev={e} onOpen={onOpen} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />)}
            {answer.locked && <button onClick={onUnlock} disabled={busy} className="text-xs text-slate-500 underline hover:text-slate-800">undo my change</button>}
          </div>
        )}
      </div>
    </div>
  )
}

function NewVisit({ onClose, onCreate }: { onClose: () => void; onCreate: (title: string, transcript: string, files: File[]) => void }) {
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState('')
  const [files, setFiles] = useState<File[]>([])
  return (
    <Modal title="New site visit" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <label className="block"><span className="font-medium">Customer or address</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Müller, Lindenweg 4" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-slate-600" />
        </label>
        <label className="block"><span className="font-medium">Photos</span><span className="ml-2 text-slate-500">in any order</span>
          <input type="file" accept="image/*" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} className="mt-1 block w-full rounded-lg border border-dashed border-slate-300 p-4 text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-white" />
          {files.length > 0 && <span className="mt-1 block text-slate-500">{files.length} photo{files.length > 1 ? 's' : ''} selected</span>}
        </label>
        <label className="block"><span className="font-medium">Conversation transcript</span><span className="ml-2 text-slate-500">one “Speaker: text” per line, or JSON segments</span>
          <textarea value={transcript} onChange={(e) => setTranscript(e.target.value)} rows={7} placeholder={'Consultant: Do you own the house?\nHomeowner: Yes, since 1994.'} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs outline-none focus:border-slate-600" />
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button primary disabled={!files.length && !transcript.trim()} onClick={() => onCreate(title, transcript, files)}><FlaskConical size={15} />Fill checklist</Button>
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
      setProblem('No microphone access. Allow the microphone, or upload a recording instead.')
    }
  }

  return (
    <Modal title="Add a note from the visit" onClose={onClose}>
      <p className="text-sm text-slate-600">Speak or type. The note is added to the conversation as a new segment and the checklist is updated from it.</p>
      {voice && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button onClick={record} disabled={state === 'transcribing'}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 ${state === 'recording' ? 'animate-pulse bg-rose-600' : 'bg-slate-900 hover:bg-slate-700'}`}>
            {state === 'recording' ? <><Square size={14} />Stop recording</> : <><Mic size={15} />Record voice note</>}
          </button>
          <Button onClick={() => audioFile.current?.click()} disabled={state !== 'idle'}>Upload a recording</Button>
          <input ref={audioFile} type="file" accept="audio/*,video/webm" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f, f.name) }} />
          {state === 'transcribing' && <span className="inline-flex items-center gap-1.5 text-sm text-slate-600"><Loader2 size={14} className="animate-spin" />Transcribing with Gradium…</span>}
        </div>
      )}
      {problem && <p className="mt-2 text-sm text-rose-700">{problem}</p>}
      <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="e.g. Checked the label on the house connection box: main fuse is 3 x 35 A." className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-600" />
      {voice && <p className="mt-1 text-xs text-slate-500">Check the text before adding it; speech-to-text can mishear numbers and names.</p>}
      <div className="mt-3 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button primary disabled={!text.trim() || state !== 'idle'} onClick={() => onSave(text)}>Add note</Button>
      </div>
    </Modal>
  )
}
