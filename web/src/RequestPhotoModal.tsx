import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquareText,
  Send,
  Sparkles,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type PhotoRequest, type RequestSlotInput } from './api'
import { Button, Modal } from './ui'

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/

export interface MissingCandidate extends RequestSlotInput {
  required: boolean
}

export function RequestPhotoModal({
  visitId,
  customerName,
  customerEmail,
  missingItems,
  initialFocusItemId,
  existingRequest,
  onClose,
  onCreated,
  onProgress,
  onFulfilled,
}: {
  visitId: string
  customerName: string
  /** The homeowner's address on file; fills the recipient field once, the consultant can still change it. */
  customerEmail?: string | null
  missingItems: MissingCandidate[]
  initialFocusItemId?: string | null
  existingRequest?: PhotoRequest | null
  onClose: () => void
  onCreated?: (request: PhotoRequest) => void
  onProgress?: (visitId: string) => void
  onFulfilled: (visitId: string) => void
}) {
  const [request, setRequest] = useState<PhotoRequest | null>(existingRequest ?? null)
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    // Common sense default: pre-select ALL missing items so the homeowner gets ONE single form instead of 3 separate links
    if (missingItems.length > 0) return missingItems.map((m) => m.item_id)
    return initialFocusItemId ? [initialFocusItemId] : []
  })
  const [customNote, setCustomNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [recipient, setRecipient] = useState(customerEmail ?? '')
  const prevDoneCountRef = useRef(0)

  const itemsState = useMemo(() => {
    if (!request) return []
    if (request.items && request.items.length > 0) return request.items
    return [
      {
        item_id: request.item_id,
        label: request.slot_label,
        kind: 'photo' as const,
        item_type: 'Image',
        options: [],
        zone_label: null,
        status: request.status === 'uploaded' ? ('uploaded' as const) : ('pending' as const),
        photo_id: request.photo_id,
        answer: null,
      },
    ]
  }, [request])

  const doneCount = itemsState.filter((i) => i.status === 'uploaded' || i.status === 'answered').length
  const allDone = request?.status === 'uploaded' || (itemsState.length > 0 && doneCount === itemsState.length)

  // Poll live status while waiting for homeowner submissions
  useEffect(() => {
    if (!request || allDone) return
    const timer = window.setInterval(async () => {
      try {
        const latest = await api.pollPhotoRequest(request.token)
        setRequest(latest)
        const latestItems = latest.items ?? []
        const latestDone = latestItems.filter((i) => i.status === 'uploaded' || i.status === 'answered').length
        if (latestDone > prevDoneCountRef.current) {
          prevDoneCountRef.current = latestDone
          onProgress?.(latest.visit_id)
        }
        if (latest.status === 'uploaded') {
          window.clearInterval(timer)
          setTimeout(() => onFulfilled(latest.visit_id), 950)
        }
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => window.clearInterval(timer)
  }, [request, allDone, onProgress, onFulfilled])

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleCreate = async () => {
    const chosen = missingItems.filter((m) => selectedIds.includes(m.item_id))
    if (!chosen.length) return
    setCreating(true)
    setError(null)
    try {
      const req = await api.requestItems(
        visitId,
        chosen.map(({ item_id, label, kind, item_type, options, zone_label }) => ({
          item_id,
          label,
          kind,
          item_type,
          options,
          zone_label,
        })),
        customNote.trim() || undefined,
      )
      setRequest(req)
      onCreated?.(req)
      if (req.visit_id !== visitId) {
        onProgress?.(req.visit_id)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setCreating(false)
    }
  }

  const copyLink = async () => {
    if (!request) return
    await navigator.clipboard.writeText(request.lan_url)
    setCopiedLink(true)
    setTimeout(() => setCopiedLink(false), 2000)
  }

  // Email draft of the same request. Requests saved before email existed only carry the chat message.
  const emailSubject = request?.email_subject ?? `Quick follow-up for your quote${customerName ? ` (${customerName})` : ''}`
  const emailBody = request?.email_body ?? request?.message ?? ''
  const to = recipient.trim()
  const recipientOk = to === '' || EMAIL_RE.test(to)
  // encodeURIComponent on each part: spaces stay spaces in the draft and the address cannot add headers
  const mailQuery = `subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`
  // mail apps expect a literal @ in the address (RFC 6068); some show %40 as typed
  const mailtoHref = `mailto:${encodeURIComponent(to).replace('%40', '@')}?${mailQuery}`
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(request?.message ?? '')}`

  const photoItems = missingItems.filter((m) => m.kind === 'photo')
  const infoItems = missingItems.filter((m) => m.kind === 'info')

  return (
    <Modal
      title={
        request
          ? `Homeowner Follow-Up Link (${doneCount}/${itemsState.length} received)`
          : `Ask ${customerName || 'Homeowner'} in One Form`
      }
      onClose={onClose}
      wide
    >
      {!request ? (
        /* PHASE 1: Single unified form builder for all missing items */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-[#EFF4FF]/70 px-3.5 py-2.5">
            <div className="text-xs text-[#0B1A3C]">
              <span className="font-bold">Bundle everything into one link.</span>{' '}
              <span className="text-slate-600">
                {customerName || 'The homeowner'} gets one simple mobile page to upload photos &amp; answer missing details—no back-and-forth.
              </span>
            </div>
            {missingItems.length > 1 && (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setSelectedIds(missingItems.map((m) => m.item_id))}
                  className="rounded-md bg-white px-2 py-1 text-[#1E4FD8] ring-1 ring-blue-200 hover:bg-blue-50"
                >
                  All missing ({missingItems.length})
                </button>
                {initialFocusItemId && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([initialFocusItemId])}
                    className="rounded-md bg-white px-2 py-1 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"
                  >
                    Only selected
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Missing Photos Column */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase">
                <Camera size={12} className="text-amber-600" />
                Missing photos ({photoItems.length})
              </div>
              {photoItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-3 text-xs text-slate-400">
                  No required photos missing.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {photoItems.map((m) => {
                    const on = selectedIds.includes(m.item_id)
                    const focused = initialFocusItemId === m.item_id
                    return (
                      <label
                        key={m.item_id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                          on
                            ? 'border-[#1E4FD8]/60 bg-[#EFF4FF]/50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleItem(m.item_id)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E4FD8]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#0B1A3C]">{m.label}</span>
                            {focused && (
                              <span className="rounded bg-[#1E4FD8] px-1.5 py-0.2 text-[9px] font-semibold text-white">
                                Selected
                              </span>
                            )}
                          </div>
                          {m.zone_label && <div className="mt-0.5 text-[11px] text-slate-500">{m.zone_label}</div>}
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Missing Questions / Details Column */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase">
                <MessageSquareText size={12} className="text-[#1E4FD8]" />
                Missing details ({infoItems.length})
              </div>
              {infoItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 p-3 text-xs text-slate-400">
                  All required questions are already answered.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {infoItems.map((m) => {
                    const on = selectedIds.includes(m.item_id)
                    const focused = initialFocusItemId === m.item_id
                    return (
                      <label
                        key={m.item_id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                          on
                            ? 'border-[#1E4FD8]/60 bg-[#EFF4FF]/50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => toggleItem(m.item_id)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E4FD8]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#0B1A3C]">{m.label}</span>
                            {focused && (
                              <span className="rounded bg-[#1E4FD8] px-1.5 py-0.2 text-[9px] font-semibold text-white">
                                Selected
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {m.zone_label ? `${m.zone_label} · ` : ''}
                            {m.options && m.options.length > 0 ? `Tap choice (${m.options.length} options)` : 'Short text reply'}
                          </div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-700">Optional personal note for {customerName || 'the homeowner'}</span>
            <input
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="e.g. The connection box is behind the cellar shelves — a quick straight-on shot is perfect."
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#1E4FD8] focus:ring-2 focus:ring-[#1E4FD8]/15"
            />
          </label>

          {error && <p className="text-xs font-medium text-rose-600">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <span className="text-xs text-slate-500">
              {selectedIds.length} item{selectedIds.length === 1 ? '' : 's'} will be combined into 1 mobile follow-up link.
            </span>
            <div className="flex items-center gap-2">
              <Button onClick={onClose}>Cancel</Button>
              <Button primary disabled={creating || selectedIds.length === 0} onClick={handleCreate}>
                {creating ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />Creating link…
                  </>
                ) : (
                  <>
                    <Send size={14} />Create 1 form for {selectedIds.length} item{selectedIds.length === 1 ? '' : 's'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : allDone ? (
        /* PHASE 3: All items received! */
        <div className="flex flex-col items-center py-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 size={32} />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-slate-900">
            All {itemsState.length} item{itemsState.length === 1 ? '' : 's'} received!
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Your checklist and house overview have updated automatically.
          </p>
        </div>
      ) : (
        /* PHASE 2: Share single link & watch live per-item updates */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-200 ring-inset">
              <Loader2 size={12} className="animate-spin text-amber-600" />
              Waiting on homeowner ({doneCount}/{itemsState.length} received)
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
              <Sparkles size={12} />1 link for all missing items · updates live
            </span>
          </div>

          {/* Direct shareable link card */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200/80 bg-[#EFF4FF]/60 p-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1E4FD8] text-white">
                <Link2 size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-[#0B1A3C]">Shareable homeowner link</div>
                <a
                  href={request.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate font-mono text-xs text-[#1E4FD8] hover:underline"
                >
                  {request.lan_url}
                </a>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E4FD8] transition hover:bg-blue-50"
              >
                {copiedLink ? <><Check size={13} />Copied link</> : <><Copy size={13} />Copy link</>}
              </button>
              <a
                href={request.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1A3C] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1E4FD8]"
              >
                <ExternalLink size={13} />Open form
              </a>
            </div>
          </div>

          {/* Live per-item progress chips */}
          <div className="space-y-1.5">
            {itemsState.map((it) => {
              const done = it.status === 'uploaded' || it.status === 'answered'
              return (
                <div
                  key={it.item_id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                    done
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {done ? (
                      <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                    ) : it.kind === 'photo' ? (
                      <Camera size={13} className="shrink-0 text-amber-600" />
                    ) : (
                      <MessageSquareText size={13} className="shrink-0 text-[#1E4FD8]" />
                    )}
                    <span className="truncate font-semibold">{it.label}</span>
                  </div>
                  <span className={`shrink-0 text-[11px] font-semibold ${done ? 'text-emerald-700' : 'text-slate-400'}`}>
                    {done
                      ? it.photo_id
                        ? `Received (${it.photo_id})`
                        : `Answered`
                      : 'Waiting…'}
                  </span>
                </div>
              )
            })}
          </div>

          {/* One message preview: the email draft (WhatsApp sends the same request as a short chat message) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800">
            <label className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
              <span className="w-14 shrink-0 text-slate-500">To:</span>
              <input
                type="email"
                inputMode="email"
                autoComplete="off"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder="name@example.com (or pick it in your email app)"
                aria-invalid={!recipientOk}
                title={
                  customerEmail && to === customerEmail
                    ? `Filled in for ${customerName || 'this homeowner'}. Change it if they prefer another address.`
                    : undefined
                }
                className={`min-w-0 flex-1 rounded-md border bg-white px-2 py-1 text-xs text-slate-800 outline-none focus:ring-2 ${
                  recipientOk
                    ? 'border-slate-200 focus:border-[#1E4FD8] focus:ring-[#1E4FD8]/15'
                    : 'border-rose-300 focus:border-rose-400 focus:ring-rose-200/60'
                }`}
              />
            </label>
            {!recipientOk && (
              <p className="border-b border-slate-200 px-3 py-1.5 text-[11px] font-medium text-rose-600">
                This does not look like an email address.
              </p>
            )}
            <div className="flex gap-2 border-b border-slate-200 px-3 py-2">
              <span className="w-14 shrink-0 text-slate-500">Subject:</span>
              <span className="font-semibold">{emailSubject}</span>
            </div>
            <div className="max-h-64 overflow-auto px-3 py-2 break-words whitespace-pre-wrap">{emailBody}</div>
          </div>

          {/* Two ways to send it, both carrying the same link */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <p className="min-w-0 flex-1 text-[11px] text-slate-500">
              Opens a ready draft in your own app — nothing is sent from here. Whatever the homeowner submits updates
              this visit automatically.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={mailtoHref}
                aria-disabled={!recipientOk}
                className={`inline-flex items-center gap-2 rounded-lg bg-[#1E4FD8] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#0B1A3C] ${
                  recipientOk ? '' : 'pointer-events-none opacity-50'
                }`}
              >
                <Mail size={16} />Send in email app
              </a>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
              >
                <MessageCircle size={16} />Send in WhatsApp
              </a>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
