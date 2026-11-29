import { BookOpen, ExternalLink, Loader2, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { api, type GuidanceResult } from './api'

const TOPIC_HINT: Record<string, string> = {
  asbestos_suspect: 'TRGS 519',
  old_meter_cabinet: 'VDE-AR-N 4100',
  main_fuse_not_visible: '§14a EnWG',
  no_hot_water_tank: 'GEG / BEG',
  existing_pv: 'EEG',
  existing_solar_thermal: 'BEG',
  existing_wallbox: '§14a EnWG',
  roof_damage: 'DIN mounting',
  shading: 'PV shading',
  hp_close_to_neighbours: 'TA Lärm',
  difficult_access: 'TRBS 2121',
  listed_building: '§2 EEG / Heritage',
}

export function GuidanceBox({ code, text }: { code: string; text: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState<GuidanceResult | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const topic = TOPIC_HINT[code]
  if (!topic && code.startsWith('poor_photo:')) return null

  const fetchGuidance = async (fresh = false) => {
    setOpen(true)
    setLoading(true)
    setErr(null)
    try {
      const res = await api.guidance({ code: topic ? code : undefined, query: topic ? undefined : `Germany solar PV heat pump regulations ${text}`, fresh })
      setData(res)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mt-2">
      {!open ? (
        <button
          type="button"
          onClick={() => fetchGuidance(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#1E4FD8] shadow-2xs transition hover:border-[#1E4FD8]/60 hover:bg-[#EFF4FF]"
        >
          <BookOpen size={11} />
          <span>Live rules{topic ? ` · ${topic}` : ''}</span>
          <span className="rounded bg-blue-50 px-1 py-0.2 text-[9px] font-bold tracking-wide text-[#1E4FD8] uppercase">
            Tavily
          </span>
        </button>
      ) : (
        <div className="rounded-xl border border-blue-200/80 bg-white/95 p-2.5 text-[11px] text-slate-700 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-[#0B1A3C]">
              <BookOpen size={12} className="text-[#1E4FD8]" />
              <span>{data?.topic ?? (topic ? `Live rules · ${topic}` : 'Live regulatory guidance')}</span>
              <span className="rounded bg-blue-50 px-1.5 py-0.2 text-[9px] font-bold tracking-wide text-[#1E4FD8] uppercase">
                Tavily{data?.cached ? ' · cached' : ' · live'}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={loading}
                onClick={() => fetchGuidance(true)}
                title="Refresh live search"
                className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-[#1E4FD8] disabled:opacity-40"
              >
                <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                Hide
              </button>
            </div>
          </div>

          {loading && !data && (
            <div className="mt-2 flex items-center gap-1.5 text-slate-500">
              <Loader2 size={12} className="animate-spin text-[#1E4FD8]" />
              <span>Searching live German installation rules via Tavily…</span>
            </div>
          )}

          {err && (
            <p className="mt-1.5 rounded-lg bg-rose-50 px-2 py-1.5 text-rose-700">{err}</p>
          )}

          {data && (
            <div className="mt-2 space-y-2">
              {data.answer && (
                <p className="leading-relaxed text-slate-700">{data.answer}</p>
              )}
              {data.sources.length > 0 && (
                <div className="space-y-1 border-t border-slate-100 pt-1.5">
                  {data.sources.slice(0, 3).map((s, idx) => (
                    <a
                      key={idx}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-start justify-between gap-2 rounded-lg px-1.5 py-1 transition hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-[#1E4FD8] group-hover:underline">
                          {s.title}
                        </div>
                        {s.snippet && (
                          <div className="line-clamp-2 text-[10px] text-slate-500">{s.snippet}</div>
                        )}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-500">
                        {s.domain}
                        <ExternalLink size={9} />
                      </span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
