import { ChevronDown, ChevronUp, Mic, Smartphone } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Segment } from './api'

export interface ChatHighlight {
  segment: number
  quote?: string | null
  tag?: string
  tone?: 'conflict' | 'evidence' | 'hazard'
}

function isConsultantSpeaker(speaker: string): boolean {
  const s = speaker.toLowerCase()
  return (
    s.startsWith('consultant') ||
    s.startsWith('installer') ||
    s.startsWith('berater') ||
    s.startsWith('technician') ||
    s.startsWith('planner') ||
    s === 'you'
  )
}

function isVoiceNote(speaker: string): boolean {
  const s = speaker.toLowerCase()
  return s.includes('voice') || s.includes('note')
}

function isFollowUpForm(speaker: string): boolean {
  return speaker.toLowerCase().includes('follow-up')
}

const CUSTOMER_TONE = { avatar: 'border border-emerald-200 bg-emerald-50 text-emerald-800', name: 'text-slate-600' }

// A diarised transcript only knows "Speaker 1", "Speaker 2" …: nobody told us who the consultant is, so we do not
// guess. Each voice gets its own colour and numbered avatar so the reader can still follow who says what.
const NUMBERED_TONES = [
  { avatar: 'border border-sky-200 bg-sky-50 text-sky-800', name: 'text-sky-700' },
  { avatar: 'border border-emerald-200 bg-emerald-50 text-emerald-800', name: 'text-emerald-700' },
  { avatar: 'border border-violet-200 bg-violet-50 text-violet-800', name: 'text-violet-700' },
  { avatar: 'border border-amber-200 bg-amber-50 text-amber-800', name: 'text-amber-700' },
]

function numberedSpeaker(speaker: string): number | null {
  const m = /^(?:speaker|sprecher)[\s_-]*(\d+)$/i.exec(speaker.trim())
  return m ? Number(m[1]) : null
}

/** Two segments belong to different people when their roles differ, or when neither is the consultant and the labels differ. */
function differentPerson(a: string, b: string): boolean {
  const aSelf = isConsultantSpeaker(a)
  if (aSelf !== isConsultantSpeaker(b)) return true
  return !aSelf && a.trim().toLowerCase() !== b.trim().toLowerCase()
}

interface Who { name: string; initial: string; self: boolean; voice: boolean; form: boolean; tone: { avatar: string; name: string } }

function displaySpeaker(speaker: string, customerName: string): Who {
  const self = isConsultantSpeaker(speaker)
  const voice = isVoiceNote(speaker)
  const form = isFollowUpForm(speaker)
  if (self) {
    return { name: 'You', initial: 'Y', self: true, voice, form, tone: { avatar: 'bg-[#0B1A3C] text-white', name: 'text-[#1E4FD8]' } }
  }
  const n = numberedSpeaker(speaker)
  if (n != null) {
    return { name: speaker.trim(), initial: `S${n}`, self: false, voice, form, tone: NUMBERED_TONES[(Math.max(n, 1) - 1) % NUMBERED_TONES.length] }
  }
  const s = speaker.toLowerCase()
  const isGenericCustomer =
    s.startsWith('homeowner') || s.startsWith('customer') || s.startsWith('kunde') || s.startsWith('kundin') || s === 'speaker'
  const cleanCustomer = customerName.trim() || 'Homeowner'
  const name = isGenericCustomer ? cleanCustomer : speaker
  return { name, initial: name.charAt(0).toUpperCase() || 'H', self: false, voice, form, tone: CUSTOMER_TONE }
}

function renderHighlightedText(text: string, quote?: string | null) {
  if (!quote || !quote.trim()) return text
  const q = quote.trim()
  const idx = text.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-amber-200/90 px-0.5 font-medium text-slate-950">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  )
}

/**
 * Messaging-app style transcript renderer.
 * - Customer messages appear on the left with their name & avatar.
 * - Your messages / voice notes appear on the right in crisp blue bubbles.
 * - Unnamed voices ("Speaker 1", "Speaker 2") stay on the left, each with its own colour and numbered avatar.
 * - Supports scoped snippets (showing cited segments + immediate conversational context)
 *   as well as full visit conversations.
 */
export function ChatThread({
  segments,
  customerName,
  highlights = [],
  focusSegment,
  focusQuote,
  scopedIndices,
  compact = false,
  onShowFullChat,
  emptyLabel = 'No conversation snippets linked to this area.',
}: {
  segments: Segment[]
  customerName: string
  highlights?: ChatHighlight[]
  focusSegment?: number
  focusQuote?: string | null
  /** When set, only shows these segment indices (plus optional surrounding context toggle). */
  scopedIndices?: number[]
  compact?: boolean
  onShowFullChat?: () => void
  emptyLabel?: string
}) {
  const [contextRadius, setContextRadius] = useState(0)
  const activeRef = useRef<HTMLDivElement>(null)

  const highlightBySeg = useMemo(() => {
    const m = new Map<number, ChatHighlight[]>()
    for (const h of highlights) {
      const list = m.get(h.segment) ?? []
      list.push(h)
      m.set(h.segment, list)
    }
    return m
  }, [highlights])

  const segByIdx = useMemo(() => new Map(segments.map((s) => [s.idx, s])), [segments])

  // Build visible segment list:
  // If scopedIndices is given, include those segments + the immediate preceding turn from the other speaker
  // (so answers always have the question that prompted them!) + optional expanded radius.
  const { visible, citedSet, canExpand } = useMemo(() => {
    if (!scopedIndices) {
      return {
        visible: segments,
        citedSet: new Set(highlights.map((h) => h.segment)),
        canExpand: false,
      }
    }
    const cited = new Set(scopedIndices)
    const keep = new Set<number>(scopedIndices)
    for (const idx of scopedIndices) {
      const cur = segByIdx.get(idx)
      const prev = segByIdx.get(idx - 1)
      // Always pull the immediate question/prompt right before a cited answer if spoken by the other person
      if (cur && prev && differentPerson(prev.speaker, cur.speaker)) {
        keep.add(prev.idx)
      }
      for (let d = 1; d <= contextRadius; d++) {
        if (segByIdx.has(idx - d)) keep.add(idx - d)
        if (segByIdx.has(idx + d)) keep.add(idx + d)
      }
    }
    const list = segments.filter((s) => keep.has(s.idx))
    return {
      visible: list,
      citedSet: cited,
      canExpand: list.length < segments.length,
    }
  }, [segments, scopedIndices, segByIdx, contextRadius, highlights])

  useEffect(() => {
    if (focusSegment != null) {
      activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [focusSegment, focusQuote])

  if (visible.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center">
        <p className="text-xs text-slate-500">{emptyLabel}</p>
        {onShowFullChat && segments.length > 0 && (
          <button
            type="button"
            onClick={onShowFullChat}
            className="mt-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E4FD8] hover:border-[#1E4FD8]"
          >
            View full visit chat ({segments.length})
          </button>
        )}
      </div>
    )
  }

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {visible.map((seg, i) => {
        const prevVisible = i > 0 ? visible[i - 1] : null
        const hasGap = prevVisible != null && seg.idx - prevVisible.idx > 1
        const who = displaySpeaker(seg.speaker, customerName)
        const segHighlights = highlightBySeg.get(seg.idx) ?? []
        const isCited = citedSet.has(seg.idx) || focusSegment === seg.idx
        const isContextOnly = scopedIndices != null && !isCited
        const hasConflict = segHighlights.some((h) => h.tone === 'conflict')
        const primaryQuote = (focusSegment === seg.idx ? focusQuote : null) ?? segHighlights.find((h) => h.quote)?.quote ?? null
        const tags = Array.from(new Set(segHighlights.map((h) => h.tag).filter(Boolean))) as string[]

        return (
          <div key={seg.idx} ref={focusSegment === seg.idx ? activeRef : undefined}>
            {hasGap && (
              <div className="my-2 flex items-center gap-2 text-[10px] font-medium text-slate-400">
                <span className="h-px flex-1 bg-slate-200/80" />
                <span>earlier / later in visit</span>
                <span className="h-px flex-1 bg-slate-200/80" />
              </div>
            )}

            <div className={`flex items-end gap-2 ${who.self ? 'flex-row-reverse' : 'flex-row'} ${isContextOnly ? 'opacity-75' : ''}`}>
              {/* Avatar */}
              <div
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold shadow-2xs ${who.tone.avatar}`}
                title={seg.speaker}
              >
                {who.voice ? <Mic size={11} /> : who.form ? <Smartphone size={11} /> : who.initial}
              </div>

              {/* Message bubble */}
              <div className={`max-w-[85%] min-w-0 ${who.self ? 'items-end' : 'items-start'} flex flex-col`}>
                <div className={`mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-slate-400 ${who.self ? 'flex-row-reverse' : ''}`}>
                  <span className={`font-semibold ${who.tone.name}`}>{who.name}</span>
                  {who.voice && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1 py-0.2 text-[9px] font-semibold text-indigo-700">
                      <Mic size={8} />Voice note
                    </span>
                  )}
                  {who.form && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1 py-0.2 text-[9px] font-semibold text-emerald-700">
                      <Smartphone size={8} />Follow-up form
                    </span>
                  )}
                  {seg.start && <span className="tabular-nums">{seg.start}</span>}
                  <span className="font-mono text-[9px] text-slate-300">#{seg.idx}</span>
                </div>

                <div
                  className={`rounded-2xl px-3 py-2 text-xs leading-relaxed shadow-2xs transition ${
                    hasConflict
                      ? 'rounded-bl-md border border-rose-300 bg-rose-50/90 text-slate-900 ring-2 ring-rose-200/60'
                      : focusSegment === seg.idx
                      ? 'border border-amber-300 bg-amber-50 text-slate-900 ring-2 ring-amber-200/70'
                      : who.self
                      ? isCited
                        ? 'rounded-br-md border border-[#1E4FD8]/30 bg-[#EFF4FF] text-[#0B1A3C]'
                        : 'rounded-br-md border border-slate-200/80 bg-slate-100/90 text-slate-700'
                      : isCited
                      ? 'rounded-bl-md border border-slate-200 bg-white text-slate-900 ring-1 ring-slate-200/60'
                      : 'rounded-bl-md border border-slate-200/70 bg-slate-50 text-slate-600'
                  }`}
                >
                  <p>{renderHighlightedText(seg.text, primaryQuote)}</p>

                  {tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            hasConflict
                              ? 'bg-rose-600/10 text-rose-800'
                              : 'bg-slate-900/5 text-slate-600'
                          }`}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      })}

      {/* Context / Full chat controls when scoped */}
      {scopedIndices && (canExpand || onShowFullChat) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
          {canExpand ? (
            <button
              type="button"
              onClick={() => setContextRadius((r) => r + 2)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0B1A3C]"
            >
              <ChevronDown size={12} />
              Show surrounding messages
            </button>
          ) : contextRadius > 0 ? (
            <button
              type="button"
              onClick={() => setContextRadius(0)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#0B1A3C]"
            >
              <ChevronUp size={12} />
              Show only cited messages
            </button>
          ) : (
            <span />
          )}
          {onShowFullChat && (
            <button
              type="button"
              onClick={onShowFullChat}
              className="text-[11px] font-semibold text-[#1E4FD8] hover:underline"
            >
              Full visit chat ({segments.length}) →
            </button>
          )}
        </div>
      )}
    </div>
  )
}
