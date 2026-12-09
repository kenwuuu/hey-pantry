import type { FaultId } from '../../contracts/provider'
import type { LinkState } from '../../contracts/telemetry'
import { isMotorizedProjector } from '../../spatial/projector'
import { app, useApp } from '../../state/store'
import { EventLog } from '../deck/EventLog'
import { Btn, Dot, Prov, Readout, Section, Slider, Tiles } from '../common/primitives'
import { TimeSeries } from '../common/TimeSeries'
import { C, fmt } from '../common/theme'
import { StageTitle } from './Stage'

const FAULTS: { id: FaultId; label: string; effect: string }[] = [
  { id: 'camera', label: 'Camera link', effect: 'no frames → track coasts, then drops; projection holds last surface' },
  { id: 'inference-overload', label: 'Inference overload', effect: '+38 ms/frame → frame skipping, FPS ≈ 15, higher e2e latency' },
  { id: 'projector', label: 'Projector link', effect: 'mount freezes, shutter closes; selection continues' },
  { id: 'hue', label: 'Hue bridge', effect: 'light commands fail; ambient stays at last level' },
]

function LinkRow({ name, state, detail }: { name: string; state: LinkState; detail: string }) {
  return (
    <div className="flex items-center gap-2 py-[3px] font-mono text-[12px]">
      <Dot state={state} />
      <span className="w-20 text-fg">{name}</span>
      <span className={`w-16 uppercase ${state === 'online' ? 'text-teal' : state === 'degraded' ? 'text-amber' : 'text-rose'}`}>{state}</span>
      <span className="min-w-0 flex-1 truncate text-right text-fg-dim">{detail}</span>
    </div>
  )
}

export function HealthPanel() {
  const f = useApp((s) => s.frame)
  const caps = useApp((s) => s.providerKind === 'simulation')
  const send = useApp((s) => s.send)
  const cfg = useApp((s) => s.config)
  const motorized = isMotorizedProjector(cfg.projector)
  const faults = useApp((s) => s.faults)
  const h = f?.health
  const toggle = (id: FaultId) => {
    const active = !faults.includes(id)
    app.set({ faults: active ? [...faults, id] : faults.filter((x) => x !== id) })
    send({ type: 'sim.fault', fault: id, active })
  }

  return (
    <div>
      <Section title="Links" aside={<Prov p="MEAS" />}>
        {h ? (
          <>
            <LinkRow name="camera" state={h.camera.state} detail={`${fmt.i(h.camera.fps)} fps · ${fmt.n(h.camera.inferenceMs)} ms`} />
            <LinkRow name="tracker" state={f.track.status === 'confirmed' ? 'online' : f.track.status === 'lost' ? 'offline' : 'degraded'} detail={`${f.track.status}${f.track.id ? ` #${f.track.id}` : ''}`} />
            {caps || motorized ? (
              <LinkRow name="projector" state={h.projector.state} detail={`${fmt.n(h.projector.panelTempC, 1)} °C · up ${fmt.i(h.projector.uptimeS)} s`} />
            ) : <Readout label="projector" value="Fixed display" p="CFG" />}
            <LinkRow name="hue bridge" state={h.hue.state} detail={`rtt ${fmt.i(h.hue.bridgeRttMs)} ms`} />
          </>
        ) : (
          <div className="font-mono text-[11.5px] text-fg-mute">no telemetry</div>
        )}
      </Section>

      <Section title="Vision pipeline" aside={<Prov p="MEAS" />}>
        <Tiles
          items={[
            { label: 'Frame rate', value: fmt.n(h?.camera.fps, 0), unit: 'fps', p: 'MEAS', tone: h && h.camera.fps < 20 ? 'warn' : undefined },
            { label: 'Inference', value: fmt.n(h?.camera.inferenceMs, 1), unit: 'ms', p: 'MEAS', tone: h && h.camera.inferenceMs > 33.3 ? 'warn' : undefined },
            { label: 'End-to-end', value: fmt.n(h?.camera.pipelineMs, 1), unit: 'ms', p: 'MEAS' },
            { label: 'Det. conf.', value: fmt.n(f?.detections[0]?.confidence, 2), p: 'MEAS' },
          ]}
        />
        <div className="mt-2" />
        <Readout label="frame budget" value={`${(1000 / cfg.camera.nominalFps).toFixed(1)}`} unit="ms" p="CFG" />
        <Readout label="exposure" value={fmt.n(h?.camera.exposureMs, 1)} unit="ms" p="MEAS" />
        <Readout label="dropped frames" value={fmt.i(h?.camera.droppedFrames)} p="MEAS" />
        <Readout label="track confidence" value={fmt.n(f?.track.confidence, 3)} p="EST" />
        <Readout label="since last detection" value={fmt.i(f?.track.sinceLastDetectionMs)} unit="ms" p="EST" />
      </Section>

      <Section title="Hue group" aside={<Prov p="MEAS" />}>
        <div className="mb-1 flex gap-1">
          <Btn active={h?.hue.on} onClick={() => send({ type: 'lights.set', on: true, brightness: h?.hue.brightness ?? 0.65 })}>
            On
          </Btn>
          <Btn active={h ? !h.hue.on : false} onClick={() => send({ type: 'lights.set', on: false, brightness: h?.hue.brightness ?? 0.65 })}>
            Off
          </Btn>
        </div>
        <Slider label="brightness" value={Math.round((h?.hue.brightness ?? 0) * 100)} min={1} max={100} step={1} unit="%" p="MEAS" onChange={(v) => send({ type: 'lights.set', on: true, brightness: v / 100 })} />
        <Readout label="ambient at counter" value={fmt.i(h?.hue.ambientLux)} unit="lx" p="DER" />
        <Readout label="projection contrast" value={f ? `${fmt.n(f.projector.contrastRatio, 2)}:1` : '—'} p="DER" />
      </Section>

      {caps && (
        <Section title="Fault injection" aside={<span className="font-mono text-[10.5px] text-violet">SIM</span>}>
          <div className="space-y-1.5">
            {FAULTS.map((x) => (
              <div key={x.id}>
                <Btn active={faults.includes(x.id)} tone="bad" onClick={() => toggle(x.id)} className="w-full text-left">
                  {faults.includes(x.id) ? '■' : '□'} {x.label}
                </Btn>
                <div className="mt-0.5 font-mono text-[10.5px] leading-snug text-fg-mute">{x.id === 'projector' && !motorized ? 'simulated projection goes dark' : x.effect}</div>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}

export function HealthStage() {
  const cfg = useApp((s) => s.config)
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="grid min-h-0 grid-cols-2 grid-rows-2 border-r border-line">
        <div className="min-h-0 border-b border-r border-line py-1">
          <TimeSeries title="camera fps" range={[0, cfg.camera.nominalFps * 1.2]} decimals={0} refs={[{ value: cfg.camera.nominalFps, color: C.mute, label: 'nominal' }]} series={[{ col: 'fps', color: C.cyan, label: 'fps' }]} windowMs={60000} />
        </div>
        <div className="min-h-0 border-b border-line py-1">
          <TimeSeries
            title="latency ms"
            range="auto"
            minSpan={20}
            decimals={0}
            refs={[{ value: 1000 / cfg.camera.nominalFps, color: C.amber, label: 'frame budget' }]}
            series={[
              { col: 'inferenceMs', color: C.cyan, label: 'inference' },
              { col: 'pipelineMs', color: C.teal, label: 'e2e' },
            ]}
            windowMs={60000}
          />
        </div>
        <div className="min-h-0 border-r border-line py-1">
          <TimeSeries title="track confidence" range={[0, 1]} decimals={1} refs={[{ value: cfg.tracking.minConfidence, color: C.amber, label: 'min' }]} series={[{ col: 'confidence', color: C.teal, label: 'conf' }]} windowMs={60000} />
        </div>
        <div className="min-h-0 py-1">
          <TimeSeries title="ambient lx (Hue + daylight)" range="auto" minSpan={50} decimals={0} series={[{ col: 'lux', color: C.amber, label: 'ambient lx' }]} windowMs={60000} />
        </div>
      </div>
      <div className="flex min-h-0 flex-col">
        <StageTitle>structured event log</StageTitle>
        <div className="min-h-0 flex-1">
          <EventLog />
        </div>
      </div>
    </div>
  )
}
