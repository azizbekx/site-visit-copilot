import { CheckCircle2, Loader2, Play, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type EvalSummary } from './api'
import { Button, shown } from './ui'

const KIND: Record<string, string> = {
  item: 'Checklist answers',
  trap: 'Planted traps caught',
  flag: 'Expected flags raised',
  false_alarm: 'False alarms avoided',
  slot: 'Photos in the right slot',
  quality: 'Bad photos detected',
  evidence: 'Answers backed by evidence',
}
const pct = (p: number, t: number) => (t ? Math.round((p / t) * 100) : 0)

export default function Scoreboard({ labels, onOpenVisit, onError }: { labels: Record<string, string>; onOpenVisit: (id: string) => void; onError: (m: string) => void }) {
  const [data, setData] = useState<Record<string, EvalSummary>>({})
  const [provider, setProvider] = useState<string | null>(null)
  const [running, setRunning] = useState(false)

  const load = () => api.evals().then((d) => {
    setData(d)
    setProvider((p) => p ?? (d.gemini ? 'gemini' : Object.keys(d)[0] ?? null))
  })
  useEffect(() => { load() }, [])

  const run = async () => {
    setRunning(true)
    try {
      const s = await api.runEvals()
      await load()
      setProvider(s.provider)
    } catch (e) {
      onError((e as Error).message)
    } finally {
      setRunning(false)
    }
  }

  const s = provider ? data[provider] : null
  return (
    <main className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto max-w-6xl p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold tracking-tight text-[#0B1A3C]">Validation Suite — How We Know It Works</h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Complete site visits with ground-truth answers decided in advance and planted edge-case traps (asbestos roofs, outdated meter boards,
              photo vs. customer contradictions, missing required photos, and held-out visits never used for tuning).
            </p>
          </div>
          <Button primary onClick={run} disabled={running}>{running ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}Run all test visits</Button>
        </div>

        {Object.keys(data).length > 1 && (
          <div className="mt-4 flex gap-1 text-sm">
            {Object.keys(data).map((p) => (
              <button key={p} onClick={() => setProvider(p)} className={`rounded-md px-3 py-1 ${provider === p ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 ring-inset'}`}>{p === 'fake' ? 'Offline stand-in' : 'Gemini'}</button>
            ))}
          </div>
        )}

        {!s ? (
          <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">No run yet. Press “Run all test visits”.</div>
        ) : (
          <>
            {s.provider === 'fake' && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
                This run used the offline stand-in, which answers from hand-written photo labels instead of a model. It proves the cross-checking, flag rules and
                corrections work. It says nothing about how well a model reads the photos. Set a Gemini key and run again for the real numbers.
              </div>
            )}
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 lg:row-span-2">
                <div className="text-xs font-medium text-slate-500">All checks</div>
                <div className="mt-1 text-4xl font-semibold tabular-nums">{pct(s.passed, s.total)}%</div>
                <div className="text-sm text-slate-600">{s.passed} of {s.total} passed</div>
                <div className="mt-3 text-xs text-slate-500">{s.visits.length} test visits · {s.model ?? (s.provider === 'fake' ? 'no model' : s.provider)}<br />{new Date(s.created_at).toLocaleString()}</div>
              </div>
              {Object.entries(KIND).filter(([k]) => s.by_kind[k]).map(([k, label]) => {
                const v = s.by_kind[k]
                const full = v.passed === v.total
                return (
                  <div key={k} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-medium text-slate-500">{label}</div>
                    <div className={`mt-1 text-2xl font-semibold tabular-nums ${full ? '' : 'text-rose-600'}`}>{v.passed}<span className="text-base font-normal text-slate-400"> / {v.total}</span></div>
                  </div>
                )
              })}
            </div>

            <h2 className="mt-8 mb-2 text-sm font-semibold">By test visit</h2>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              {s.visits.map((v) => {
                const traps = v.rows.filter((r) => r.kind === 'trap')
                const misses = v.rows.filter((r) => !r.ok)
                return (
                  <div key={v.visit_id} className="border-b border-slate-100 p-4 last:border-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <button onClick={() => onOpenVisit(v.visit_id)} className="text-left text-sm font-medium underline decoration-slate-300 underline-offset-2 hover:decoration-slate-700">{v.title}</button>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${misses.length ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{v.passed}/{v.total}</span>
                    </div>
                    <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm md:grid-cols-2">
                      {traps.map((t, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          {t.ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" /> : <XCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />}
                          <span className={t.ok ? 'text-slate-700' : 'text-rose-700'}>{t.label}</span>
                        </li>
                      ))}
                    </ul>
                    {misses.filter((m) => m.kind !== 'trap').length > 0 && (
                      <div className="mt-2 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-800">
                        <div className="mb-1 font-semibold">Where it failed</div>
                        {misses.filter((m) => m.kind !== 'trap').map((m, i) => (
                          <div key={i}>{KIND[m.kind] ?? m.kind}: {m.kind === 'item' || m.kind === 'evidence' ? labels[m.ref] ?? m.ref : m.label} · expected {shown(m.expected)}, got {shown(m.got)}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <h2 className="mt-8 mb-2 text-sm font-semibold">By checklist field</h2>
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr><th className="px-4 py-2 font-medium">Field</th><th className="w-56 px-4 py-2 font-medium">Correct</th><th className="px-4 py-2 font-medium">Misses</th></tr>
                </thead>
                <tbody>
                  {Object.entries(s.by_field).sort((a, b) => a[1].passed / a[1].total - b[1].passed / b[1].total).map(([id, f]) => (
                    <tr key={id} className="border-t border-slate-100 align-top">
                      <td className="px-4 py-2">{labels[id] ?? id}</td>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-200"><div className={`h-full ${f.passed === f.total ? 'bg-emerald-500' : 'bg-rose-500'}`} style={{ width: `${pct(f.passed, f.total)}%` }} /></div>
                          <span className="tabular-nums text-slate-600">{f.passed}/{f.total}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2 text-xs text-rose-700">{f.misses.map((m, i) => <div key={i}>{m.visit_id}: expected {shown(m.expected)}, got {shown(m.got)}</div>)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </main>
  )
}
