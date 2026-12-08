import { useMemo } from 'react'
import { SCENARIOS } from '../../sim/scenarios'
import { constrainToWalkable, projectableSurfaces } from '../../spatial/surfaces'
import { v2 } from '../../spatial/vec'
import { app, useApp } from '../../state/store'
import { PlanView } from '../common/PlanView'
import { Btn, Readout, Section, Tiles } from '../common/primitives'
import { LayerGrid } from '../twin/TwinViewport'
import { fmt } from '../common/theme'

export function TwinPanel() {
  const f = useApp((s) => s.frame)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const cfg = useApp((s) => s.config)
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const tr = f?.track
  const truth = f?.truth
  const err = tr?.position && truth ? Math.hypot(tr.position.x - truth.position.x, tr.position.y - truth.position.y) : NaN
  const speed = tr?.velocity ? Math.hypot(tr.velocity.x, tr.velocity.y) : NaN
  const scenarioId = truth?.scenario ? SCENARIOS.find((s) => truth.scenario!.startsWith(s.label))?.id : null

  return (
    <div>
      <Section title="Operator" aside="frame K · metres">
        <Tiles
          items={[
            { label: 'X', value: fmt.m(tr?.position?.x), unit: 'm', p: 'EST' },
            { label: 'Y', value: fmt.m(tr?.position?.y), unit: 'm', p: 'EST' },
            { label: 'Speed', value: fmt.n(speed, 2), unit: 'm/s', p: 'DER' },
            { label: 'Track', value: tr?.id ? `#${tr.id}` : '—', unit: tr?.status, p: 'EST', tone: tr?.status === 'confirmed' ? 'ok' : tr?.status === 'lost' ? 'bad' : 'warn' },
            { label: 'Surface', value: f?.selection.activeId ?? '∅', p: 'DER', tone: 'accent' },
            { label: 'Error ε', value: Number.isFinite(err) ? fmt.i(err * 1000) : '—', unit: 'mm', p: 'SIM', tone: err > 0.15 ? 'warn' : undefined },
          ]}
        />
        <div className="mt-2" />
        <Readout label="x, y (raw fix)" value={tr?.rawFloor ? `${fmt.m(tr.rawFloor.x)}, ${fmt.m(tr.rawFloor.y)}` : '—'} unit="m" p="EST" />
        <Readout label="velocity" value={tr?.velocity ? `${fmt.n(tr.velocity.x, 2)}, ${fmt.n(tr.velocity.y, 2)}` : '—'} unit="m/s" p="EST" />
        {truth && (
          <>
            <Readout label="x, y (ground truth)" value={`${fmt.m(truth.position.x)}, ${fmt.m(truth.position.y)}`} unit="m" p="SIM" tone="dim" />
          </>
        )}
      </Section>

      <Section title="Plan" aside={sim ? 'click walk · drag place' : undefined}>
        <div className="border border-line">
          <PlanView interactive={sim} className="h-[250px] w-full" />
        </div>
      </Section>

      {sim ? (
        <>
          <Section title="Movement scenarios" aside={<span className="text-violet">SIM</span>}>
            <div className="grid grid-cols-2 gap-1">
              {SCENARIOS.map((s) => (
                <Btn key={s.id} active={scenarioId === s.id} title={s.description} onClick={() => app.get().send({ type: 'sim.scenario', scenario: scenarioId === s.id ? null : s.id })}>
                  {s.label}
                </Btn>
              ))}
            </div>
            {truth?.scenario && <div className="mt-1.5 font-mono text-[11px] text-violet">▸ {truth.scenario}</div>}
          </Section>
          <Section title="Stand at surface" aside={<span className="text-violet">SIM</span>}>
            <div className="grid grid-cols-4 gap-1">
              {faces.map((face) => (
                <Btn
                  key={face.id}
                  active={f?.selection.activeId === face.id}
                  onClick={() => {
                    const p = constrainToWalkable(v2(face.center.x + face.normal.x * 0.62, face.center.y + face.normal.y * 0.62), cfg)
                    app.get().send({ type: 'sim.setTarget', target: p })
                  }}
                  title={`Walk to 0.62 m in front of ${face.label}`}
                >
                  {face.label}
                </Btn>
              ))}
            </div>
          </Section>
        </>
      ) : (
        <Section title="Movement">
          <div className="font-mono text-[11.5px] text-fg-mute">Live hardware: position comes from the vision pipeline. Movement controls are simulation-only.</div>
        </Section>
      )}

      <Section title="Scene layers">
        <LayerGrid />
      </Section>

      <Section title="Devices" aside="CFG">
        <Readout label={`${cfg.camera.id} position`} value={`${fmt.n(cfg.camera.position.x, 2)}, ${fmt.n(cfg.camera.position.y, 2)}, ${fmt.n(cfg.camera.position.z, 2)}`} unit="m" p="CFG" />
        <Readout label={`${cfg.projector.id} position`} value={`${fmt.n(cfg.projector.position.x, 2)}, ${fmt.n(cfg.projector.position.y, 2)}, ${fmt.n(cfg.projector.position.z, 2)}`} unit="m" p="CFG" />
        <Readout label="room W × D × H" value={`${cfg.room.width.toFixed(2)} × ${cfg.room.depth.toFixed(2)} × ${cfg.room.height.toFixed(2)}`} unit="m" p="CFG" />
        <Readout label="projectable surfaces" value={faces.length} p="CFG" />
        <div className="mt-1 font-mono text-[10.5px] leading-snug text-fg-mute">Placeholder geometry until the site survey. Edit in 08 Calibrate.</div>
      </Section>
    </div>
  )
}
