import { useMemo } from 'react'
import { buildCameraModel } from '../../spatial/camera'
import { reprojectionRms } from '../../spatial/homography'
import { app, useApp } from '../../state/store'
import { CameraFeed, useCalibratedHomography } from '../common/CameraFeed'
import { PlanView } from '../common/PlanView'
import { Prov, Readout, Section, Slider, Tiles } from '../common/primitives'
import { C, fmt } from '../common/theme'
import { StageTitle } from './Stage'
import { Maximizable, MaximizeButton } from '../common/Maximizable'

export function VisionPanel() {
  const f = useApp((s) => s.frame)
  const cfg = useApp((s) => s.config)
  const { H } = useCalibratedHomography()
  const cam = useMemo(() => buildCameraModel(cfg.camera), [cfg.camera])
  const det = f?.detections[0]
  const tr = f?.track
  const rms = useMemo(
    () => (H ? reprojectionRms(H, cfg.floorCalibration.map((p) => ({ x: p.image.u, y: p.image.v })), cfg.floorCalibration.map((p) => p.floor)) : NaN),
    [H, cfg.floorCalibration],
  )
  const setTracking = (patch: Partial<typeof cfg.tracking>) => app.setConfig({ ...cfg, tracking: { ...cfg.tracking, ...patch } })

  return (
    <div>
      <Section title="Detector" aside={cfg.camera.id}>
        <Tiles
          items={[
            { label: 'Confidence', value: fmt.n(det?.confidence, 3), p: 'MEAS', tone: det && det.confidence < cfg.tracking.minConfidence ? 'warn' : undefined },
            { label: 'Frame rate', value: fmt.n(f?.health.camera.fps, 0), unit: 'fps', p: 'MEAS' },
            { label: 'Inference', value: fmt.n(f?.health.camera.inferenceMs, 1), unit: 'ms', p: 'MEAS', tone: f && f.health.camera.inferenceMs > 33.3 ? 'warn' : undefined },
            { label: 'Track', value: tr?.id ? `#${tr.id}` : '—', unit: tr?.status, p: 'EST' },
          ]}
        />
        <div className="mt-2" />
        <Readout label="class" value={det ? det.classLabel : 'none'} tone={det ? undefined : 'dim'} />
        <Readout label="bbox u0,v0 → u1,v1" value={det ? `${fmt.i(det.bbox.u0)},${fmt.i(det.bbox.v0)} → ${fmt.i(det.bbox.u1)},${fmt.i(det.bbox.v1)}` : '—'} unit="px" p="MEAS" />
        <Readout label="bbox height" value={det ? fmt.i(det.bbox.v1 - det.bbox.v0) : '—'} unit="px" p="MEAS" />
        <Readout label="visible fraction" value={fmt.pct(det?.visibleFraction)} p="MEAS" />
      </Section>

      <Section title="Image → floor" aside={<span className="font-mono text-[10.5px] text-fg-mute">foot = bbox bottom-centre</span>}>
        <Readout label="foot pixel (u, v)" value={tr?.footPixel ? `${fmt.n(tr.footPixel.u, 1)}, ${fmt.n(tr.footPixel.v, 1)}` : '—'} unit="px" p="MEAS" />
        <Readout label="H · foot + offset" value={tr?.rawFloor ? `${fmt.m(tr.rawFloor.x)}, ${fmt.m(tr.rawFloor.y)}` : '—'} unit="m" p="EST" />
        <Readout label="α-β filtered" value={tr?.position ? `${fmt.m(tr.position.x)}, ${fmt.m(tr.position.y)}` : '—'} unit="m" p="EST" />
        <Readout label="track" value={tr?.id ? `#${tr.id} ${tr.status} · age ${(tr.ageMs / 1000).toFixed(1)} s` : 'none'} p="EST" />
        <Readout label="marker reproj. RMS" value={fmt.n(rms * 1000, 1)} unit="mm" p="DER" tone={rms > 0.03 ? 'warn' : undefined} />
        <div className="mt-2">
          <div className="mb-1 flex items-center gap-2 font-mono text-[10.5px] text-fg-mute">
            H (image px → floor m), h₃₃ = 1 <Prov p="CFG" />
          </div>
          <MatrixView m={H} />
        </div>
        <div className="mt-2 font-mono text-[10.5px] leading-snug text-fg-mute">
          Camera intrinsics: f = {cam.fx.toFixed(1)} px, c = ({cam.cx}, {cam.cy}), HFOV {cfg.camera.hfovDeg}° / VFOV {cam.vfovDeg.toFixed(1)}°. Model: {cfg.camera.model}.
        </div>
      </Section>

      <Section title="Tracker parameters" aside={<Prov p="CFG" />}>
        <Slider label="min confidence" value={cfg.tracking.minConfidence} min={0.1} max={0.9} step={0.01} onChange={(v) => setTracking({ minConfidence: v })} format={(v) => v.toFixed(2)} />
        <Slider label="α (position gain)" value={cfg.tracking.alpha} min={0.05} max={1} step={0.01} onChange={(v) => setTracking({ alpha: v })} format={(v) => v.toFixed(2)} />
        <Slider label="β (velocity gain)" value={cfg.tracking.beta} min={0} max={0.5} step={0.005} onChange={(v) => setTracking({ beta: v })} format={(v) => v.toFixed(3)} />
        <Slider label="coast before drop" value={cfg.tracking.coastMs} min={100} max={3000} step={50} unit="ms" onChange={(v) => setTracking({ coastMs: v })} />
        <Slider label="foot contact offset" value={cfg.tracking.footOffsetM} min={0} max={0.3} step={0.005} unit="m" onChange={(v) => setTracking({ footOffsetM: v })} format={(v) => v.toFixed(3)} />
        <div className="font-mono text-[10.5px] leading-snug text-fg-mute">Lower α smooths jitter but lags fast motion; watch ε and the raw/EST traces in the deck.</div>
      </Section>
    </div>
  )
}

function MatrixView({ m }: { m: number[] | null }) {
  if (!m) return <div className="font-mono text-[11.5px] text-rose">degenerate: need ≥ 4 non-collinear markers</div>
  return (
    <div className="grid grid-cols-3 gap-px border border-line bg-line font-mono text-[11px]">
      {m.map((x, i) => (
        <div key={i} className="tnum bg-ink-850 px-1.5 py-0.5 text-right text-fg-dim">
          {Math.abs(x) < 1e-3 && x !== 0 ? x.toExponential(2) : x.toFixed(4)}
        </div>
      ))}
    </div>
  )
}

export function VisionStage() {
  const cfg = useApp((s) => s.config)
  const f = useApp((s) => s.frame)
  const tr = f?.track
  const cam = cfg.camera.position
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <Maximizable id="camera" className="flex min-h-0 flex-col border-r border-line">
        <StageTitle
          action={<MaximizeButton id="camera" />}
          aside={
            <span className="font-mono text-[10.5px] text-fg-mute">
              <span className="text-cyan">▭ bbox MEAS</span> · <span className="text-cyan">+ foot MEAS</span> · <span className="text-teal">◯ track EST</span> · <span className="text-teal">┄ calibrated grid</span> · <span className="text-fg-dim">— true grid</span>
            </span>
          }
        >
          camera space · {cfg.camera.id}
        </StageTitle>
        <div className="min-h-0 flex-1">
          <CameraFeed />
        </div>
      </Maximizable>
      <div className="flex min-h-0 flex-col">
        <StageTitle aside={<span className="font-mono text-[10.5px] text-fg-mute">H: (u,v) → (x,y)</span>}>kitchen floor space</StageTitle>
        <div className="min-h-0 flex-1 p-1.5">
          <PlanView className="h-full w-full" trail proximity={false}>
            {tr?.rawFloor && (
              <>
                <line x1={cam.x} y1={cam.y} x2={tr.rawFloor.x} y2={tr.rawFloor.y} stroke={C.cyan} strokeWidth="0.008" strokeDasharray="0.04 0.03" strokeOpacity="0.6" />
                <circle cx={tr.rawFloor.x} cy={tr.rawFloor.y} r={0.035} fill="none" stroke={C.cyan} strokeWidth="0.012" />
              </>
            )}
            {cfg.floorCalibration.map((m) => (
              <g key={m.id}>
                <path d={`M ${m.floor.x - 0.05} ${m.floor.y} h 0.1 M ${m.floor.x} ${m.floor.y - 0.05} v 0.1`} stroke={C.violet} strokeWidth="0.01" />
                <text x={m.floor.x + 0.05} y={m.floor.y - 0.05} fontSize="0.07" fill={C.violet} fontFamily="IBM Plex Mono,ui-monospace,monospace">
                  {m.id}
                </text>
              </g>
            ))}
          </PlanView>
        </div>
      </div>
    </div>
  )
}
