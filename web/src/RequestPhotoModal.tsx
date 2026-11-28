import { Check, CheckCircle2, Copy, ExternalLink, Loader2, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type PhotoRequest } from './api'
import { Button, Modal } from './ui'

export function RequestPhotoModal({
  request,
  onClose,
  onFulfilled,
}: {
  request: PhotoRequest
  onClose: () => void
  onFulfilled: (visitId: string, photoId: string) => void
}) {
  const [status, setStatus] = useState<'pending' | 'uploaded'>(request.status)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (status === 'uploaded') return
    const timer = window.setInterval(async () => {
      try {
        const latest = await api.pollPhotoRequest(request.token)
        if (latest.status === 'uploaded' && latest.photo_id) {
          setStatus('uploaded')
          window.clearInterval(timer)
          setTimeout(() => onFulfilled(latest.visit_id, latest.photo_id!), 900)
        }
      } catch {
        /* keep polling */
      }
    }, 1500)
    return () => window.clearInterval(timer)
  }, [request.token, status, onFulfilled])

  const copyMessage = async () => {
    await navigator.clipboard.writeText(request.message)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Modal title="Request Missing Photo from Homeowner" onClose={onClose} wide>
      {status === 'uploaded' ? (
        <div className="flex flex-col items-center py-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 size={32} />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-slate-900">Photo received from homeowner!</h3>
          <p className="mt-1 text-sm text-slate-600">
            Gemini just analyzed the new photo and updated the checklist automatically.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-[240px_minmax(0,1fr)]">
          <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-[#F4F7FB] p-4 text-center">
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
              <img
                src={`/api/request/${request.token}/qr.svg`}
                alt="QR code to upload missing photo"
                className="h-44 w-44"
              />
            </div>
            <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B1A3C]">
              <Smartphone size={14} className="text-[#1E4FD8]" />
              Scan on phone to test live
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Any photo snapped on mobile flows straight into this visit and clears the gap in real time.
            </p>
          </div>

          <div className="flex flex-col justify-between space-y-4">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-200 ring-inset">
                <Loader2 size={12} className="animate-spin text-amber-600" />
                Waiting for photo: {request.slot_label}
              </div>
              <p className="mt-3 text-sm text-slate-600">
                Avoid scheduling a €250–€400 second site visit. Send this one-tap upload link to the homeowner via WhatsApp or SMS:
              </p>

              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm whitespace-pre-wrap text-slate-800">
                {request.message}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button primary onClick={copyMessage}>
                {copied ? <><Check size={15} />Copied message</> : <><Copy size={15} />Copy WhatsApp / SMS</>}
              </Button>
              <a
                href={request.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink size={14} />Open mobile uploader
              </a>
              <span className="ml-auto font-mono text-[11px] text-slate-400">{request.lan_url}</span>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
