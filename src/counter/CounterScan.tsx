import { useEffect, useRef, useState } from 'react'
import { useSpeechRecognition } from '../voice/useSpeechRecognition'

interface CounterStatus {
  configured: boolean
  model: string
  preview_url: string | null
}

interface CounterItem {
  id: number
  label: string
  ingredient: string | null
  certainty: 'identified' | 'uncertain'
  box_2d: [number, number, number, number]
  first_recipe_step: number | null
}

interface Scan {
  frame: { id: string; width: number; height: number; coordinates: 'normalized-1000-yxyx' }
  model: string
  recipe_title: string
  items: CounterItem[]
}

const primary = 'rounded-md bg-cyan px-4 py-2.5 font-semibold text-ink-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40'
const secondary = 'rounded-md border border-line-strong bg-ink-850 px-4 py-2.5 font-medium text-fg-dim transition hover:border-fg-mute hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'

async function check(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  throw new Error(typeof body?.detail === 'string' ? body.detail : `Request failed (HTTP ${response.status}).`)
}

function jpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, 2048 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (!context) return Promise.reject(new Error('Could not capture this image.'))
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => {
    canvas.toBlob((image) => image ? resolve(image) : reject(new Error('Could not create a JPEG.')), 'image/jpeg', 0.92)
  })
}

function isScanCommand(transcript: string): boolean {
  const command = transcript.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, ' ')
  return command === 'scan the counter' || command === 'scan counter' ||
    command === 'hey pantry scan the counter' || command === 'hey pantry scan counter'
}

export default function CounterScan() {
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const mounted = useRef(false)
  const pending = useRef(false)
  const voiceScan = useRef<() => void>(() => {})
  const speech = useSpeechRecognition()
  const [status, setStatus] = useState<CounterStatus | null>(null)
  const [ready, setReady] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [result, setResult] = useState<Scan | null>(null)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    fetch('/api/counter/status', { signal: controller.signal, cache: 'no-store' })
      .then(check).then((response) => response.json()).then((value: CounterStatus) => {
        if (!controller.signal.aborted) setStatus(value)
      }).catch((reason: Error) => {
        if (!controller.signal.aborted) setError(reason.message)
      })
    return () => {
      mounted.current = false
      controller.abort()
      stream.current?.getTracks().forEach((track) => track.stop())
      stream.current = null
    }
  }, [])

  useEffect(() => () => {
    if (photo) URL.revokeObjectURL(photo)
  }, [photo])

  function stopCamera() {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    if (video.current) video.current.srcObject = null
    setReady(false)
    speech.cancel()
  }

  async function startCamera() {
    setError('')
    setStarting(true)
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable. Open the local dashboard in a supported browser.')
      const next = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
      })
      if (!mounted.current) {
        next.getTracks().forEach((track) => track.stop())
        return
      }
      stream.current = next
      if (!video.current) { next.getTracks().forEach((track) => track.stop()); return }
      video.current.srcObject = next
      await video.current.play()
      next.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
        if (stream.current === next) {
          stopCamera()
          setError('The camera disconnected. Reconnect it and start the camera again.')
        }
      }))
    } catch (reason) {
      stopCamera()
      setError(reason instanceof DOMException && reason.name === 'NotAllowedError'
        ? 'Allow camera access in your browser and try again.'
        : reason instanceof Error ? reason.message : 'Could not open the camera.')
    } finally {
      setStarting(false)
    }
  }

  async function analyze(getImage: () => Promise<Blob>) {
    if (pending.current || !status?.configured) return
    pending.current = true
    setBusy(true)
    setError('')
    setResult(null)
    setSelected(null)
    try {
      const image = await getImage()
      if (!mounted.current) return
      setPhoto(URL.createObjectURL(image))
      const response = await check(await fetch('/api/counter/scan', {
        method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: image,
      }))
      if (mounted.current) setResult(await response.json() as Scan)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'The scan failed.')
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function scanCamera() {
    if (!ready) return
    await analyze(async () => {
      if (status?.preview_url) return (await check(await fetch('/api/counter/frame', { cache: 'no-store' }))).blob()
      const source = video.current
      if (!source || !source.videoWidth || source.readyState < 2) throw new Error('The camera is still opening.')
      return jpeg(source, source.videoWidth, source.videoHeight)
    })
  }

  useEffect(() => { voiceScan.current = () => { void scanCamera() } })

  function enableVoice() {
    if (speech.listening) { speech.cancel(); return }
    speech.listen((transcript) => {
      if (isScanCommand(transcript)) voiceScan.current()
    }, true)
  }

  function scanFile(file: File) {
    void analyze(async () => {
      const bitmap = await createImageBitmap(file)
      try { return await jpeg(bitmap, bitmap.width, bitmap.height) }
      finally { bitmap.close() }
    })
  }

  const disabled = busy || !status?.configured
  const ordered = [...(result?.items ?? [])].sort((a, b) =>
    (a.first_recipe_step ?? Infinity) - (b.first_recipe_step ?? Infinity) || a.id - b.id)

  return (
    <main className="h-full overflow-y-auto bg-ink-950 text-fg">
      <div className="mx-auto max-w-[1440px] px-5 py-7 sm:px-9 lg:px-12">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
          <div>
            <a href="/" className="text-xs font-semibold tracking-wide text-cyan hover:text-fg">Hey Pantry</a>
            <h1 className="mt-2 text-[2.1rem] font-semibold tracking-tight">Counter scan</h1>
            <p className="mt-1 text-sm text-fg-dim">Place your ingredients on the counter, then say “scan the counter.”</p>
          </div>
          {status && <span className="rounded-md border border-line bg-ink-900 px-3 py-2 font-mono text-xs text-fg-dim">{status.model}</span>}
        </header>

        {status && !status.configured && (
          <p className="mt-4 rounded-md border border-amber/35 bg-amber/8 p-3 text-amber" role="status">
            Set GEMINI_API_KEY in .env and restart Hey Pantry to enable scans.
          </p>
        )}
        {(error || speech.error) && <p className="mt-4 rounded-md border border-rose/35 bg-rose/8 p-3 text-rose" role="alert">{error || speech.error}</p>}

        <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
          <section className="min-w-0 rounded-xl border border-line bg-ink-900 p-4 sm:p-5" aria-label="Camera and submitted image">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">{photo ? 'Submitted photo' : 'Camera preview'}</h2>
              {ready && <span className="flex items-center gap-2 text-xs text-teal"><span className="size-2 rounded-full bg-teal" />Camera ready</span>}
            </div>
            <div className={photo ? 'hidden' : 'relative grid min-h-40 place-items-center overflow-hidden rounded-lg bg-ink-950'}>
              {status?.preview_url ? (
                <img src={status.preview_url} alt="Workbench camera" className="block max-h-[60vh] w-full object-contain"
                  onLoad={() => setReady(true)} onError={() => { setReady(false); setError('Workbench camera preview unavailable.') }} />
              ) : (
                <>
                  <video ref={video} autoPlay muted playsInline onLoadedData={() => setReady(true)}
                    className={ready ? 'block max-h-[60vh] w-full object-contain' : 'hidden'} aria-label="Live webcam preview" />
                  {!ready && <p className="mx-3 my-14 text-center text-fg-mute">{starting ? 'Opening camera…' : 'Start the camera to frame the whole counter.'}</p>}
                </>
              )}
            </div>
            {photo && (
              <div className="relative overflow-hidden rounded-lg bg-ink-950">
                <img src={photo} alt="Photo submitted for ingredient detection" className="block h-auto w-full" />
                {result?.items.map((item) => {
                  const [top, left, bottom, right] = item.box_2d
                  const uncertain = item.certainty === 'uncertain'
                  return <button key={item.id} type="button" aria-label={`Detected ${item.label}`} title={item.label}
                    onClick={() => setSelected(selected === item.id ? null : item.id)}
                    className={`absolute cursor-pointer border-2 text-left ${uncertain ? 'border-amber' : 'border-teal'} ${selected === item.id ? 'bg-cyan/25 ring-2 ring-white' : 'hover:bg-white/10'}`}
                    style={{ top: `${top / 10}%`, left: `${left / 10}%`, width: `${(right - left) / 10}%`, height: `${(bottom - top) / 10}%` }}>
                    <span className={`absolute left-0 top-0 block max-w-full truncate rounded-br-sm px-1.5 py-0.5 text-[11px] font-semibold text-ink-950 ${uncertain ? 'bg-amber' : 'bg-teal'}`}>
                      {item.id} {item.label}
                    </span>
                  </button>
                })}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {!status?.preview_url && (
                <button type="button" className={secondary} disabled={starting || busy} onClick={ready ? stopCamera : () => { void startCamera() }}>
                  {ready ? 'Stop camera' : 'Start camera'}
                </button>
              )}
              <button type="button" className={primary} disabled={disabled || !ready} onClick={() => { void scanCamera() }}>{busy ? 'Scanning…' : 'Scan counter'}</button>
              {speech.supported && (
                <button type="button" className={secondary} disabled={!speech.listening && (disabled || !ready)} onClick={enableVoice}>
                  {speech.listening ? 'Stop listening' : 'Enable voice'}
                </button>
              )}
              <label className={`${secondary} ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}>
                Scan photo…
                <input type="file" className="sr-only" accept="image/*" disabled={disabled}
                  onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) scanFile(file) }} />
              </label>
              {photo && <button type="button" disabled={busy} className={secondary} onClick={() => { setPhoto(null); setResult(null) }}>Live view</button>}
            </div>
            <p className="mt-3 text-xs text-fg-mute">{speech.listening ? 'Listening for “scan the counter.”' : 'Each scan sends one still image to Gemini.'}</p>
          </section>

          <section aria-label="Detected items" className="min-w-0 rounded-xl border border-line bg-ink-900 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold">Detected items</h2>
              {result && <span className="rounded-full bg-ink-800 px-2.5 py-1 text-xs text-fg-dim">{result.items.length} items</span>}
            </div>
            {busy ? (
              <p className="mt-5 animate-pulse text-fg-dim" role="status">Identifying objects and their positions…</p>
            ) : result ? (
              <>
                <p className="mt-3 text-xs text-fg-mute">Prep order, left to right · {result.recipe_title}</p>
                {ordered.length ? <ol className="mt-2">
                  {ordered.map((item) => (
                    <li key={item.id} className="border-b border-line last:border-0">
                      <button type="button" onClick={() => setSelected(selected === item.id ? null : item.id)}
                        className={`flex w-full items-start gap-3 rounded-md px-2 py-3 text-left hover:bg-ink-800 ${selected === item.id ? 'bg-ink-800' : ''}`}>
                        <span className={`grid size-7 shrink-0 place-items-center rounded-md font-mono font-medium text-ink-950 ${item.certainty === 'uncertain' ? 'bg-amber' : 'bg-teal'}`}>{item.id}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words font-medium">{item.label}</span>
                          <span className="mt-1 block text-xs text-fg-mute">
                            {item.certainty === 'uncertain' ? 'Check identification' : item.first_recipe_step ? `First used in step ${item.first_recipe_step}` : 'Unassigned'}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ol> : <p className="mt-5 text-fg-dim">No visible counter items identified.</p>}
              </>
            ) : <p className="mt-5 text-fg-dim">Labels and recipe order will appear after the first scan.</p>}
          </section>
        </div>
      </div>
    </main>
  )
}
