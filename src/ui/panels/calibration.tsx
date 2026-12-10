import { useEffect, useMemo, useRef, useState } from 'react'
import { createDefaultKitchen, markersFromCamera, normaliseConfig } from '../../config/defaultKitchen'
import type { KitchenConfig } from '../../contracts/kitchen'
import { buildCameraModel, projectFloor } from '../../spatial/camera'
import { applyHomography, estimateHomography } from '../../spatial/homography'
import { projectableSurfaces } from '../../spatial/surfaces'
import { app, useApp } from '../../state/store'
import { CameraFeed } from '../common/CameraFeed'
import { DoorView } from '../common/OpticsViews'
import { Btn, NumField, Prov, Readout, Section, Seg } from '../common/primitives'
import { fmt } from '../common/theme'
import { PATTERNS } from './projection'
import { StageTitle } from './Stage'
import { Maximizable, MaximizeButton } from '../common/Maximizable'

type Tab = 'floor' | 'projector' | 'file'

const log = (message: string, data?: Record<string, string | number | boolean | null>) =>
  app.pushEvent({ id: `cal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, t: app.get().frame?.t ?? 0, wallMs: Date.now(), kind: 'calibration', level: 'info', source: 'ui.calibration', message, data })

export function CalibrationPanel() {
  const [tab, setTab] = useState<Tab>('floor')
  return (
    <div>
      <div className="border-b border-line px-3 py-2">
        <Seg
          size="xs"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'floor', label: 'Floor map' },
            { value: 'projector', label: 'Projector → doors' },
            { value: 'file', label: 'File' },
          ]}
        />
      </div>
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="flex-1 text-[12px] leading-snug text-fg-dim">Room, cabinet, camera and projector measurements are in 08 Kitchen.</div>
        <Btn onClick={() => app.setModule('kitchen')}>Open Kitchen</Btn>
      </div>
      {tab === 'floor' && <FloorTab />}
      {tab === 'projector' && <ProjectorTab />}
      {tab === 'file' && <FileTab />}
    </div>
  )
}

function useCfg() {
  const cfg = useApp((s) => s.config)
  const set = (next: KitchenConfig) => app.setConfig(next)
  return [cfg, set] as const
}

/** SIM-only: mean pixel distance between stored marker clicks and where the current camera model sees them. */
function useMarkerStaleness(): number | null {
  const cfg = useApp((s) => s.config)
  const sim = useApp((s) => s.providerKind === 'simulation')
  return useMemo(() => {
    if (!sim) return null
    const cam = buildCameraModel(cfg.camera)
    const d = cfg.floorCalibration.map((m) => {
      const p = projectFloor(cam, m.floor)
      return p ? Math.hypot(p.u - m.image.u, p.v - m.image.v) : 0
    })
    return d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0
  }, [cfg.camera, cfg.floorCalibration, sim])
}

type WizardStep = { kind: 'intro' } | { kind: 'measure' } | { kind: 'pick'; index: number } | { kind: 'check' }
type Spot = { x: number; y: number }

/** Four spread-out spots in the open floor, as a starting suggestion. */
function suggestedSpots(cfg: KitchenConfig): Spot[] {
  const x0 = +Math.min(1.0, cfg.room.width * 0.3).toFixed(2)
  const x1 = +Math.max(x0 + 0.8, cfg.room.width * 0.6).toFixed(2)
  const y0 = +Math.min(1.0, cfg.room.depth * 0.3).toFixed(2)
  const y1 = +Math.max(y0 + 0.8, cfg.room.depth * 0.65).toFixed(2)
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
}

/**
 * Guided floor setup for a real camera: tape four spots, type their
 * measurements, click each in the camera image. Replaces the markers.
 */
function FloorWizard({ onClose }: { onClose: () => void }) {
  const [cfg, set] = useCfg()
  const pickId = useApp((s) => s.floorPickId)
  const pos = useApp((s) => s.frame?.track.position ?? null)
  const [step, setStep] = useState<WizardStep>({ kind: 'intro' })
  const [spots, setSpots] = useState<Spot[]>(() => suggestedSpots(cfg))
  const ids = ['F1', 'F2', 'F3', 'F4']

  // a click in the camera image clears the pick; move on to the next spot
  useEffect(() => {
    if (step.kind !== 'pick' || pickId) return
    if (step.index < 3) {
      setStep({ kind: 'pick', index: step.index + 1 })
      app.set({ floorPickId: ids[step.index + 1] })
    } else {
      set({ ...app.get().config, floorCalibrationMeasured: true })
      log('Floor set up with 4 measured spots')
      setStep({ kind: 'check' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickId])
  useEffect(() => () => app.set({ floorPickId: null }), [])

  const spread = Math.min(...spots.flatMap((a, i) => spots.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))))
  const startPicking = () => {
    const centre = { u: cfg.camera.resolution.width / 2, v: cfg.camera.resolution.height / 2 }
    set({ ...cfg, floorCalibration: spots.map((p, i) => ({ id: ids[i], floor: p, image: centre })) })
    app.set({ floorPickId: ids[0], calibrationMarkerId: ids[0] })
    setStep({ kind: 'pick', index: 0 })
  }

  return (
    <Section title="Set up the floor" aside={<Btn onClick={() => { app.set({ floorPickId: null }); onClose() }}>Close</Btn>}>
      {step.kind === 'intro' && (
        <div className="space-y-2 text-[12.5px] leading-snug text-fg-dim">
          <p>This teaches the camera where the floor is, so it can tell where you're standing. It takes about two minutes and only has to be done once per camera position.</p>
          <ol className="ml-4 list-decimal space-y-1">
            <li>Put four pieces of tape on the floor where the camera can see them, spread out across the area you'll stand in (at least a step apart).</li>
            <li>Measure each one from the corner where the back wall meets the left wall.</li>
            <li>Click each piece of tape in the camera image.</li>
          </ol>
          <Btn active onClick={() => setStep({ kind: 'measure' })}>Start</Btn>
        </div>
      )}
      {step.kind === 'measure' && (
        <div className="space-y-2 text-[12.5px] text-fg-dim">
          <p>For each piece of tape: <b className="text-fg">x</b> is the distance along the back wall from the left wall, <b className="text-fg">y</b> is the distance out from the back wall, both in metres. You can put the tape on these suggested spots.</p>
          {spots.map((p, i) => (
            <div key={ids[i]} className="flex items-center gap-2">
              <span className="w-7 font-mono text-[11.5px] text-fg">{ids[i]}</span>
              <NumField label="x" value={p.x} step={0.01} onChange={(x) => setSpots(spots.map((q, j) => (j === i ? { ...q, x } : q)))} />
              <NumField label="y" value={p.y} step={0.01} onChange={(y) => setSpots(spots.map((q, j) => (j === i ? { ...q, y } : q)))} />
            </div>
          ))}
          {spread < 0.5 && <p className="text-amber">Spread the spots at least 50 cm apart; close spots make positions far from them inaccurate.</p>}
          <div className="flex gap-1">
            <Btn onClick={() => setStep({ kind: 'intro' })}>Back</Btn>
            <Btn active disabled={spread < 0.3} onClick={startPicking}>Next: click them in the image</Btn>
          </div>
        </div>
      )}
      {step.kind === 'pick' && (
        <div className="space-y-2 text-[12.5px] text-fg-dim">
          <p className="text-fg">Click tape <b>{ids[step.index]}</b> (x {fmt.n(spots[step.index].x, 2)}, y {fmt.n(spots[step.index].y, 2)} m) in the camera image.</p>
          <p>{step.index + 1} of 4. Step out of the camera's view if you're standing on it.</p>
          <div className="flex gap-1">
            <Btn onClick={() => { app.set({ floorPickId: null }); setStep({ kind: 'measure' }) }}>Back</Btn>
            {step.index > 0 && <Btn onClick={() => { setStep({ kind: 'pick', index: step.index - 1 }); app.set({ floorPickId: ids[step.index - 1] }) }}>Redo {ids[step.index - 1]}</Btn>}
          </div>
        </div>
      )}
      {step.kind === 'check' && (
        <div className="space-y-2 text-[12.5px] text-fg-dim">
          <p className="text-teal">Floor set up.</p>
          <p>Check it: stand on each piece of tape. The position below should read close to that spot's numbers (within about 10 cm).</p>
          <Readout label="you are at" value={pos ? `${fmt.n(pos.x, 2)}, ${fmt.n(pos.y, 2)}` : 'not seen'} unit="m" p="EST" />
          <p>If it's off, drag the markers in the camera image onto the tape, or run the setup again.</p>
          <div className="flex gap-1">
            <Btn onClick={() => setStep({ kind: 'intro' })}>Run again</Btn>
            <Btn active onClick={onClose}>Done</Btn>
          </div>
        </div>
      )}
    </Section>
  )
}

function FloorTab() {
  const [cfg, set] = useCfg()
  const kind = useApp((s) => s.providerKind)
  const [wizard, setWizard] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const needsSetup = kind === 'webcam' && !cfg.floorCalibrationMeasured
  const selId = useApp((s) => s.calibrationMarkerId)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const stale = useMarkerStaleness()
  const H = useMemo(
    () => estimateHomography(cfg.floorCalibration.map((m) => ({ x: m.image.u, y: m.image.v })), cfg.floorCalibration.map((m) => m.floor)),
    [cfg.floorCalibration],
  )
  const residual = (m: (typeof cfg.floorCalibration)[number]) => {
    const p = H ? applyHomography(H, { x: m.image.u, y: m.image.v }) : null
    return p ? Math.hypot(p.x - m.floor.x, p.y - m.floor.y) : NaN
  }
  const rms = Math.sqrt(cfg.floorCalibration.reduce((s, m) => s + residual(m) ** 2, 0) / Math.max(1, cfg.floorCalibration.length))
  const patchMarker = (id: string, p: Partial<(typeof cfg.floorCalibration)[number]>) => set({ ...cfg, floorCalibration: cfg.floorCalibration.map((m) => (m.id === id ? { ...m, ...p } : m)) })
  const add = () => {
    let n = cfg.floorCalibration.length + 1
    while (cfg.floorCalibration.some((m) => m.id === `M${n}`)) n++
    const floor = { x: cfg.room.width / 2, y: cfg.room.depth / 2 }
    const px = projectFloor(buildCameraModel(cfg.camera), floor) ?? { u: 640, v: 360 }
    set({ ...cfg, floorCalibration: [...cfg.floorCalibration, { id: `M${n}`, floor, image: px }] })
    app.set({ calibrationMarkerId: `M${n}` })
    log(`Marker M${n} added`)
  }
  const redetect = () => {
    set({ ...cfg, floorCalibration: markersFromCamera(cfg, cfg.floorCalibration.map((m) => ({ id: m.id, x: m.floor.x, y: m.floor.y }))) })
    log('Markers re-detected from camera image', { markers: cfg.floorCalibration.length })
  }
  if (wizard || (needsSetup && !dismissed)) return <FloorWizard onClose={() => { setWizard(false); setDismissed(true) }} />
  return (
    <>
      {kind !== 'simulation' && (
        <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
          <div className="flex-1 text-[12px] leading-snug text-fg-dim">Moved the camera? Run the guided setup again.</div>
          <Btn onClick={() => setWizard(true)}>Set up the floor</Btn>
        </div>
      )}
      <Section title="Camera → floor mapping" aside={<Prov p="CFG" />}>
        <Readout label="markers" value={cfg.floorCalibration.length} p="CFG" />
        <Readout label="homography" value={H ? 'solved (DLT, normalised)' : 'degenerate'} tone={H ? 'ok' : 'bad'} p="DER" />
        <Readout label="residual RMS" value={fmt.n(rms * 1000, 1)} unit="mm" p="DER" tone={rms > 0.03 ? 'warn' : undefined} />
        {stale !== null && <Readout label="clicks vs. true image" value={fmt.n(stale, 1)} unit="px" p="SIM" tone={stale > 3 ? 'warn' : undefined} />}
        <div className="mt-2 flex gap-1">
          <Btn onClick={add}>+ Marker</Btn>
          {sim && <Btn onClick={redetect} title="Locate markers in the camera image (simulated detection, ±0.5 px)">Re-detect</Btn>}
        </div>
        <div className="mt-2 font-mono text-[10.5px] leading-snug text-fg-mute">Tape markers on the floor, measure their (x, y), then drag each crosshair in the camera image onto its marker. Red whiskers show residuals ×10.</div>
      </Section>
      <Section title="Markers">
        <div className="space-y-1">
          {cfg.floorCalibration.map((m) => {
            const r = residual(m)
            return (
              <div key={m.id} className={`border px-1.5 py-1 ${selId === m.id ? 'border-amber/50' : 'border-line'}`} onClick={() => app.set({ calibrationMarkerId: m.id })}>
                <div className="mb-1 flex items-center gap-2 font-mono text-[11px]">
                  <span className={selId === m.id ? 'text-amber' : 'text-violet'}>{m.id}</span>
                  <span className="text-fg-mute">
                    px ({m.image.u.toFixed(1)}, {m.image.v.toFixed(1)})
                  </span>
                  <div className="flex-1" />
                  <span className={`tnum ${r > 0.03 ? 'text-amber' : 'text-fg-dim'}`}>{fmt.n(r * 1000, 1)} mm</span>
                  <button
                    className="text-fg-mute hover:text-rose disabled:opacity-30"
                    disabled={cfg.floorCalibration.length <= 4}
                    title={cfg.floorCalibration.length <= 4 ? 'At least 4 markers are required' : 'Remove'}
                    onClick={(e) => {
                      e.stopPropagation()
                      set({ ...cfg, floorCalibration: cfg.floorCalibration.filter((x) => x.id !== m.id) })
                    }}
                  >
                    ✕
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <NumField label="x" value={m.floor.x} onChange={(v) => patchMarker(m.id, { floor: { ...m.floor, x: v } })} />
                  <NumField label="y" value={m.floor.y} onChange={(v) => patchMarker(m.id, { floor: { ...m.floor, y: v } })} />
                </div>
              </div>
            )
          })}
        </div>
      </Section>
    </>
  )
}

function ProjectorTab() {
  const [cfg, set] = useCfg()
  const send = useApp((s) => s.send)
  const pattern = useApp((s) => s.frame?.projector.testPattern ?? 'none')
  const surfaceId = useApp((s) => s.calibrationSurfaceId ?? s.frame?.projector.surfaceId ?? null)
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const warp = cfg.surfaceWarps.find((w) => w.surfaceId === surfaceId)
  return (
    <>
      <Section title="Projector → surface mapping" aside={<Prov p="CFG" />}>
        <div className="mb-2 grid grid-cols-4 gap-1">
          {faces.map((f) => (
            <Btn
              key={f.id}
              active={surfaceId === f.id}
              onClick={() => {
                app.set({ calibrationSurfaceId: f.id })
                send({ type: 'projection.pin', surfaceId: f.id })
              }}
            >
              {f.label}
            </Btn>
          ))}
        </div>
        <div className="mb-2 font-mono text-[10.5px] text-fg-mute">In Simulation, selecting a surface pins it for testing. Release in 04 Projection or below.</div>
        <Seg size="xs" value={pattern} options={PATTERNS} onChange={(v) => send({ type: 'projection.testPattern', pattern: v })} />
        <div className="mt-2 flex gap-1">
          <Btn
            onClick={() => {
              send({ type: 'projection.pin', surfaceId: null })
              send({ type: 'projection.testPattern', pattern: 'none' })
              app.set({ calibrationSurfaceId: null })
            }}
          >
            Release & clear
          </Btn>
          <Btn
            disabled={!warp}
            onClick={() => {
              set({ ...cfg, surfaceWarps: cfg.surfaceWarps.filter((w) => w.surfaceId !== surfaceId) })
              log(`Warp reset for ${surfaceId}`)
            }}
          >
            Reset warp
          </Btn>
        </div>
        <div className="mt-2 font-mono text-[10.5px] leading-snug text-fg-mute">Preview the 5 cm grid and drag the amber corners in the door view to adjust the mapped area.</div>
      </Section>
    </>
  )
}

function FileTab() {
  const [cfg, set] = useCfg()
  const fileRef = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  return (
    <Section title="Configuration file" aside={<Prov p="CFG" />}>
      <Readout label="name" value={cfg.name} />
      <Readout label="schema version" value={cfg.version} />
      <div className="mt-2 flex flex-wrap gap-1">
        <Btn
          onClick={() => {
            const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' })
            const a = document.createElement('a')
            a.href = URL.createObjectURL(blob)
            a.download = 'kitchen-config.json'
            a.click()
            URL.revokeObjectURL(a.href)
          }}
        >
          Export JSON
        </Btn>
        <Btn onClick={() => fileRef.current?.click()}>Import JSON</Btn>
        <Btn
          tone="bad"
          active
          onClick={() => {
            set(createDefaultKitchen())
            log('Configuration reset to placeholder defaults')
          }}
        >
          Reset defaults
        </Btn>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          if (!f) return
          try {
            const next = normaliseConfig(JSON.parse(await f.text()))
            if (!next) throw new Error('not a v1 kitchen config')
            set(next)
            log(`Configuration imported from ${f.name}`)
            setErr(null)
          } catch (x) {
            setErr(x instanceof Error ? x.message : String(x))
          }
          e.target.value = ''
        }}
      />
      {err && <div className="mt-2 font-mono text-[11px] text-rose">{err}</div>}
      <div className="mt-2 font-mono text-[10.5px] leading-snug text-fg-mute">The same JSON is what the backend loads (docs/backend-integration.md). Stored in this browser until exported.</div>
    </Section>
  )
}

export function CalibrationStage() {
  const surfaceId = useApp((s) => s.calibrationSurfaceId ?? s.frame?.projector.surfaceId ?? null)
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <Maximizable id="camera" className="flex min-h-0 flex-col border-r border-line">
        <StageTitle action={<MaximizeButton id="camera" />} aside={<span className="font-mono text-[10.5px] text-fg-mute">drag ⊕ markers · <span className="text-rose">residual ×10</span></span>}>floor calibration · camera image</StageTitle>
        <div className="min-h-0 flex-1">
          <CameraFeed markers editable />
        </div>
      </Maximizable>
      <div className="flex min-h-0 flex-col">
        <StageTitle aside={<span className="font-mono text-[10.5px] text-fg-mute">drag corners to correct warp</span>}>surface warp · {surfaceId ?? '∅'}</StageTitle>
        <div className="min-h-0 flex-1">
          <DoorView surfaceId={surfaceId} editable />
        </div>
      </div>
    </div>
  )
}
