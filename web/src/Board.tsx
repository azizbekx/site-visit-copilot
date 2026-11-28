import { AlertTriangle, Camera, Check, CheckCircle2, CircleHelp, Clock, Plus, RotateCcw, Scale, Sparkles, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { CardIssue, Stage, VisitSummary } from './api'
import { ZONE_TONE } from './House'

type BoardFilter = 'all' | 'reonic' | 'sample' | 'uploads'

const COLUMNS: { id: Stage; title: string; hint: string; accent: string }[] = [
  { id: 'new', title: 'To analyse', hint: 'Not read yet', accent: 'bg-slate-400' },
  { id: 'decide', title: 'Needs decision', hint: 'Conflicts or checks', accent: 'bg-rose-500' },
  { id: 'gaps', title: 'Missing info', hint: 'Required photo or field', accent: 'bg-amber-500' },
  { id: 'waiting', title: 'Waiting on homeowner', hint: 'Photo request sent', accent: 'bg-indigo-500' },
  { id: 'ready', title: 'Ready for planner', hint: 'Everything verified', accent: 'bg-emerald-500' },
  { id: 'done', title: 'Done', hint: 'Closed', accent: 'bg-[#1E4FD8]' },
]

const ISSUE: Record<CardIssue['tone'], { cls: string; icon: ReactNode }> = {
  hazard: { cls: 'text-rose-700', icon: <AlertTriangle size={12} /> },
  conflict: { cls: 'text-rose-700', icon: <Scale size={12} /> },
  review: { cls: 'text-amber-700', icon: <CircleHelp size={12} /> },
  missing: { cls: 'text-slate-600', icon: <Camera size={12} /> },
  note: { cls: 'text-slate-500', icon: <AlertTriangle size={12} /> },
  ok: { cls: 'text-emerald-700', icon: <Check size={12} strokeWidth={2.5} /> },
  muted: { cls: 'text-slate-500', icon: <Sparkles size={12} /> },
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null)

function Card({
  v,
  onOpen,
  onDone,
  onReopen,
  busy,
}: {
  v: VisitSummary
  onOpen: () => void
  onDone: () => void
  onReopen: () => void
  busy: boolean
}) {
  const named = v.subtitle !== ''
  const pct = v.progress.tracked ? Math.round((v.progress.verified / v.progress.tracked) * 100) : 0
  return (
    <div className="rounded-xl border border-slate-200/90 bg-white shadow-2xs transition hover:-translate-y-0.5 hover:border-[#1E4FD8]/50 hover:shadow-sm">
      <button type="button" onClick={onOpen} className="block w-full rounded-t-xl px-3.5 pt-3 pb-2.5 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-[#0B1A3C]">{named ? `${v.customer} home visit` : v.customer}</div>
            {named && <div className="mt-0.5 line-clamp-1 text-xs text-slate-500">{v.subtitle}</div>}
          </div>
          {v.added_at && (
            <span className="shrink-0 text-[11px] text-slate-400 tabular-nums" title="When this visit was added">
              {day(v.added_at)}
            </span>
          )}
        </div>

        <ul className="mt-2.5 space-y-1">
          {v.issues.slice(0, 3).map((i) => (
            <li key={i.text} className={`flex items-start gap-1.5 text-xs font-medium ${ISSUE[i.tone].cls}`}>
              <span className="mt-0.5 shrink-0">{ISSUE[i.tone].icon}</span>
              <span className="min-w-0">{i.text}</span>
            </li>
          ))}
          {v.open_requests > 0 && (
            <li className="flex items-start gap-1.5 text-xs font-medium text-indigo-700">
              <Clock size={12} className="mt-0.5 shrink-0" />
              Homeowner asked for {v.open_requests} photo{v.open_requests > 1 ? 's' : ''}
            </li>
          )}
        </ul>

        {v.has_result && (
          <>
            <div className="mt-3 flex items-center gap-1" aria-label="State of each area of the home">
              {v.zones.map((z) => (
                <span
                  key={z.id}
                  title={`${z.label}: ${ZONE_TONE[z.state].word}${z.hazard ? ' · hazard' : ''}`}
                  className="relative h-1.5 flex-1 rounded-full"
                  style={{
                    backgroundColor:
                      z.state === 'missing' ? '#CBD5E1' : z.state === 'empty' ? '#E2E8F0' : ZONE_TONE[z.state].stroke,
                  }}
                >
                  {z.hazard && (
                    <span
                      className={`absolute -top-1 right-0 h-2 w-2 rounded-full ring-2 ring-white ${
                        z.hazard === 'high' ? 'bg-rose-600' : 'bg-amber-500'
                      }`}
                    />
                  )}
                </span>
              ))}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
              <span>
                {v.progress.verified}/{v.progress.tracked} verified
              </span>
              <span className="font-semibold text-slate-700">{pct}%</span>
            </div>
          </>
        )}
      </button>

      <div className="flex items-center gap-1.5 border-t border-slate-100 px-3.5 py-1.5 text-[11px] text-slate-500">
        <span>{v.photos} photos</span>
        {v.checklist === 'reonic' && <span className="rounded bg-blue-50 px-1.5 font-medium text-[#1E4FD8]">Reonic</span>}
        {v.checklist.startsWith('custom_') && <span className="rounded bg-indigo-50 px-1.5 font-medium text-indigo-700">Custom</span>}
        {v.id.includes('held_out') && <span className="rounded bg-indigo-50 px-1.5 font-semibold text-indigo-700">Held-out</span>}
        {v.kind === 'upload' && v.source_id && <span className="rounded bg-slate-100 px-1.5 font-medium text-slate-600">Copy</span>}
        <span className="ml-auto">
          {v.stage === 'ready' && (
            <button
              type="button"
              onClick={onDone}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 size={11} />Mark done
            </button>
          )}
          {v.stage === 'done' && (
            <button
              type="button"
              onClick={onReopen}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
            >
              <Undo2 size={11} />Reopen
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

export default function Board({
  visits,
  busy,
  onOpen,
  onNew,
  onDone,
  onReopen,
  onRefresh,
}: {
  visits: VisitSummary[]
  busy: boolean
  onOpen: (id: string) => void
  onNew: () => void
  onDone: (id: string) => void
  onReopen: (id: string) => void
  onRefresh: () => void
}) {
  const [filter, setFilter] = useState<BoardFilter>('all')

  // One card per home: a sample visit that has a working copy is represented by the copy
  const copied = new Set(visits.map((v) => v.source_id).filter(Boolean))
  const allCards = visits.filter((v) => !copied.has(v.id))
  const cards = allCards.filter((v) => {
    if (filter === 'reonic') return v.checklist === 'reonic'
    if (filter === 'sample') return v.checklist !== 'reonic' && v.kind === 'test'
    if (filter === 'uploads') return v.kind === 'upload'
    return true
  })
  const columns = COLUMNS.filter((c) => c.id !== 'new' || cards.some((v) => v.stage === 'new'))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h1 className="text-base font-bold tracking-tight text-[#0B1A3C]">Site visits</h1>
            <p className="text-xs text-slate-500">
              {cards.length} home{cards.length === 1 ? '' : 's'} · cards move automatically as conflicts and gaps are resolved
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200/90 bg-slate-100/70 p-0.5 text-xs font-medium">
            {([
              ['all', 'All'],
              ['reonic', 'Reonic checklist'],
              ['sample', 'Trap tests'],
              ['uploads', 'Working copies'],
            ] as [BoardFilter, string][]).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-md px-2.5 py-1 transition ${
                  filter === id ? 'bg-white font-semibold text-[#0B1A3C] shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Reload the board"
          >
            <RotateCcw size={13} />Refresh
          </button>
          <button
            type="button"
            onClick={onNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4FD8] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#1841B5]"
          >
            <Plus size={15} />New site visit
          </button>
        </div>
      </div>

      {visits.length > 0 && visits.every((v) => !v.stage) && (
        <div className="mx-5 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          The server is running an older version of the code. Restart uvicorn and reload this page.
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-5">
        <div
          className="grid h-full min-w-[980px] gap-3"
          style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
        >
          {columns.map((c) => {
            const list = cards.filter((v) => v.stage === c.id)
            return (
              <section key={c.id} className="flex min-h-0 flex-col rounded-2xl border border-slate-200/70 bg-slate-100/70" aria-label={c.title}>
                <header className="shrink-0 px-3 pt-3 pb-2">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${c.accent}`} />
                    <h2 className="text-xs font-bold text-[#0B1A3C]">{c.title}</h2>
                    <span className="ml-auto rounded-full bg-white px-2 py-0.2 text-[11px] font-semibold text-slate-600 tabular-nums shadow-2xs">
                      {list.length}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">{c.hint}</p>
                </header>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {list.map((v) => (
                    <Card
                      key={v.id}
                      v={v}
                      busy={busy}
                      onOpen={() => onOpen(v.id)}
                      onDone={() => onDone(v.id)}
                      onReopen={() => onReopen(v.id)}
                    />
                  ))}
                  {list.length === 0 && (
                    <div className="rounded-xl border border-dashed border-slate-300/80 px-3 py-6 text-center text-[11px] text-slate-400">
                      Nothing here
                    </div>
                  )}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
