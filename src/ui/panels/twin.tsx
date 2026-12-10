import { useMemo } from 'react'
import { SCENARIOS } from '../../sim/scenarios'
import { constrainToWalkable, projectableSurfaces } from '../../spatial/surfaces'
import { v2 } from '../../spatial/vec'
import { app, useApp } from '../../state/store'
import { PlanView } from '../common/PlanView'
import { Btn, Readout, Section } from '../common/primitives'
import { LayerGrid } from '../twin/TwinViewport'
import { fmt } from '../common/theme'

export function TwinPanel() {
  const f = useApp((s) => s.frame)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const cfg = useApp((s) => s.config)
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  const truth = f?.truth
  const scenarioId = truth?.scenario ? SCENARIOS.find((s) => truth.scenario!.startsWith(s.label))?.id : null

  return (
    <div>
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
