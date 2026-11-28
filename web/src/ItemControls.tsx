import { Camera, Check, CheckCircle2, QrCode, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Evidence, Item, ItemAnswer } from './api'
import { Button, Confidence, EvidenceChip, OPTIONAL, STATUS, StatusChip, StatusTick } from './ui'

export function FieldControl({
  item,
  answer,
  thumbs,
  busy,
  onCorrect,
  onPhoto,
  onAddPhoto,
  onRequestPhoto,
}: {
  item: Item
  answer: ItemAnswer
  thumbs: Record<string, string>
  busy: boolean
  onCorrect: (v: string | string[] | null) => void
  onPhoto: (id: string) => void
  onAddPhoto: () => void
  onRequestPhoto?: () => void
}) {
  const [text, setText] = useState(typeof answer.value === 'string' ? answer.value : '')
  useEffect(() => {
    setText(typeof answer.value === 'string' ? answer.value : '')
  }, [answer.value])
  const list = Array.isArray(answer.value) ? answer.value : []

  if (item.type === 'Radio') {
    return (
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={item.label}>
        {item.options.map((o) => {
          const on = answer.value === o
          return (
            <button
              key={o}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy || !!item.computed}
              onClick={() => onCorrect(o)}
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${
                on
                  ? 'border-[#1E4FD8] bg-[#EFF4FF] text-[#0B1A3C] ring-1 ring-[#1E4FD8]/25'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border transition ${
                  on ? 'border-[#1E4FD8] bg-[#1E4FD8]' : 'border-slate-300 bg-white'
                }`}
              >
                {on && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
              </span>
              <span>{o}</span>
            </button>
          )
        })}
      </div>
    )
  }

  if (item.type === 'Checkbox') {
    return (
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={item.label}>
        {item.options.map((o) => {
          const on = list.includes(o)
          return (
            <button
              key={o}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={busy}
              onClick={() =>
                onCorrect(
                  on
                    ? list.filter((x) => x !== o)
                    : [...list.filter((x) => x !== 'None' && o !== 'None'), o],
                )
              }
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60 ${
                on
                  ? 'border-[#1E4FD8] bg-[#EFF4FF] text-[#0B1A3C] ring-1 ring-[#1E4FD8]/25'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition ${
                  on ? 'border-[#1E4FD8] bg-[#1E4FD8] text-white' : 'border-slate-300 bg-white'
                }`}
              >
                {on && <Check size={10} strokeWidth={3} />}
              </span>
              <span>{o}</span>
            </button>
          )
        })}
      </div>
    )
  }

  if (item.type === 'Freetext') {
    const dirty = text !== (answer.value ?? '')
    return (
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Not mentioned and not visible"
          disabled={busy}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && dirty) onCorrect(text)
          }}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none transition focus:border-[#1E4FD8] focus:ring-2 focus:ring-[#1E4FD8]/15"
        />
        {dirty && (
          <Button primary size="sm" onClick={() => onCorrect(text)} disabled={busy}>
            Save
          </Button>
        )}
      </div>
    )
  }

  if (item.type === 'Image') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {list.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onPhoto(id)}
            className="group relative overflow-hidden rounded-lg border border-slate-200 transition hover:border-[#1E4FD8] hover:shadow-xs"
          >
            <img src={thumbs[id]} alt={id} className="h-16 w-24 object-cover transition group-hover:scale-[1.03]" />
            <span className="absolute top-1 left-1 rounded bg-[#0B1A3C]/85 px-1.5 py-0.2 text-[10px] font-semibold text-white">
              {id}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={onAddPhoto}
          disabled={busy}
          className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50/50 text-xs font-medium text-slate-500 transition hover:border-[#1E4FD8] hover:bg-[#EFF4FF]/50 hover:text-[#1E4FD8] disabled:opacity-50"
        >
          <Camera size={15} />
          {list.length ? 'Add photo' : 'Upload'}
        </button>
        {answer.status === 'needs_human' && list.length > 0 && (
          <button
            type="button"
            onClick={() => onCorrect(list)}
            disabled={busy}
            title="Confirm that this photo is good for this slot"
            className="flex h-16 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-60"
          >
            <CheckCircle2 size={14} />
            Accept {list.length > 1 ? 'photos' : 'photo'}
          </button>
        )}
        {!list.length && onRequestPhoto && (
          <button
            type="button"
            onClick={onRequestPhoto}
            disabled={busy}
            className="flex h-16 items-center gap-1.5 rounded-lg border border-blue-200 bg-[#EFF4FF] px-3 text-xs font-semibold text-[#1E4FD8] transition hover:bg-blue-100 disabled:opacity-60"
          >
            <QrCode size={14} />
            Ask homeowner
          </button>
        )}
      </div>
    )
  }

  if (item.type === 'Signature') {
    return <p className="text-xs text-slate-500">Left empty on purpose — signed in person on site.</p>
  }

  return null
}

export function ItemCard({
  item,
  answer,
  thumbs,
  busy,
  highlighted = false,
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
  highlighted?: boolean
  onCorrect: (v: string | string[] | null) => void
  onUnlock: () => void
  onOpen: (e: Evidence) => void
  onPhoto: (id: string) => void
  onAddPhoto: () => void
  onRequestPhoto?: () => void
}) {
  const source = { photo: 'Photo shows', transcript: 'Conversation says' } as const

  return (
    <div
      id={`item-${item.id}`}
      className={`flex overflow-hidden rounded-xl border bg-white transition ${
        highlighted
          ? 'animate-focus-pulse border-[#1E4FD8] ring-2 ring-[#1E4FD8]/25'
          : 'border-slate-200/80 hover:border-slate-300/90'
      }`}
    >
      <div
        className={`w-1 shrink-0 ${
          answer.status === 'missing' && !item.required ? OPTIONAL.bar : STATUS[answer.status].bar
        }`}
      />
      <div className="min-w-0 flex-1 p-3.5">
        <div className="flex flex-wrap items-start gap-2.5">
          <div className="mt-0.5">
            <StatusTick status={answer.status} optional={!item.required} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">
              {item.group && item.group !== item.label && (
                <span className="mr-1.5 font-normal text-slate-400">{item.group} ·</span>
              )}
              {item.label}
              {item.required && (
                <span className="ml-1 text-rose-500" title="Required">
                  *
                </span>
              )}
            </div>
            {item.description && <div className="mt-0.5 text-xs text-slate-500">{item.description}</div>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Confidence value={answer.status === 'corrected' || answer.type === 'Image' ? null : answer.confidence} />
            <StatusChip status={answer.status} optional={!item.required} />
          </div>
        </div>

        <div className="mt-2.5 pl-7">
          <FieldControl
            item={item}
            answer={answer}
            thumbs={thumbs}
            busy={busy}
            onCorrect={onCorrect}
            onPhoto={onPhoto}
            onAddPhoto={onAddPhoto}
            onRequestPhoto={onRequestPhoto}
          />

          {answer.status === 'conflict' && answer.candidates.length > 0 && (
            <div className="mt-3 rounded-xl border border-rose-200/80 bg-rose-50/70 p-2.5">
              {answer.note && <div className="text-xs font-medium text-rose-900">{answer.note}</div>}
              <div className="mt-2 flex flex-wrap gap-2">
                {answer.candidates.map((c) => (
                  <button
                    key={c.source}
                    disabled={busy}
                    onClick={() => onCorrect(item.type === 'Checkbox' ? c.values : c.values[0])}
                    className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs text-slate-800 transition hover:border-rose-400 disabled:opacity-50"
                  >
                    {source[c.source]}: <span className="font-semibold">{c.values.join(', ')}</span>
                    <span className="ml-2 font-semibold text-rose-700 underline">use this</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {answer.status !== 'conflict' && answer.note && (
            <p className="mt-2 text-xs text-slate-600">{answer.note}</p>
          )}

          {(answer.evidence.length > 0 || answer.locked) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {item.type !== 'Image' &&
                answer.evidence.map((e, i) => (
                  <EvidenceChip key={i} ev={e} onOpen={onOpen} thumb={e.photo_id ? thumbs[e.photo_id] : undefined} />
                ))}
              {answer.locked && (
                <button
                  type="button"
                  onClick={onUnlock}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                >
                  <RotateCcw size={11} />
                  Undo confirmation
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
