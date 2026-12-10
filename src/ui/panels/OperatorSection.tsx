import { useApp } from '../../state/store'
import { Readout, Section, Tiles } from '../common/primitives'
import { fmt } from '../common/theme'

/** Tracked operator: the numbers from the 3D callout, kept in the sidebar on every screen. */
export function OperatorSection() {
  const f = useApp((s) => s.frame)
  const tr = f?.track
  const truth = f?.truth
  const err = tr?.position && truth ? Math.hypot(tr.position.x - truth.position.x, tr.position.y - truth.position.y) : NaN
  const speed = tr?.velocity ? Math.hypot(tr.velocity.x, tr.velocity.y) : NaN
  const act = f?.proximity.find((e) => e.surfaceId === f.selection.activeId)
  const facing = tr && tr.heading !== null ? `${fmt.i((((tr.heading * 180) / Math.PI) + 360) % 360)}° · ${fmt.n(tr.headingConfidence, 2)}` : '—'

  return (
    <Section title="Operator" aside="frame K · metres">
      <Tiles
        items={[
          { label: 'X', value: fmt.m(tr?.position?.x), unit: 'm', p: 'EST' },
          { label: 'Y', value: fmt.m(tr?.position?.y), unit: 'm', p: 'EST' },
          { label: 'Speed', value: fmt.n(speed, 2), unit: 'm/s', p: 'DER' },
          { label: 'Track', value: tr?.id ? `#${tr.id}` : '—', unit: tr?.status, p: 'EST', tone: tr?.status === 'confirmed' ? 'ok' : tr?.status === 'lost' ? 'bad' : 'warn' },
          { label: 'Surface', value: f?.selection.activeId ?? '∅', unit: act ? `${fmt.n(act.distanceM, 2)} m` : undefined, p: 'DER', tone: 'accent' },
          { label: 'Error ε', value: Number.isFinite(err) ? fmt.i(err * 1000) : '—', unit: 'mm', p: 'SIM', tone: err > 0.15 ? 'warn' : undefined },
        ]}
      />
      <div className="mt-2" />
      <Readout label="facing · confidence" value={facing} p="EST" tone={tr && tr.headingConfidence < 0.3 ? 'dim' : undefined} />
      <Readout label="x, y (raw fix)" value={tr?.rawFloor ? `${fmt.m(tr.rawFloor.x)}, ${fmt.m(tr.rawFloor.y)}` : '—'} unit="m" p="EST" />
      <Readout label="velocity" value={tr?.velocity ? `${fmt.n(tr.velocity.x, 2)}, ${fmt.n(tr.velocity.y, 2)}` : '—'} unit="m/s" p="EST" />
      {truth && <Readout label="x, y (ground truth)" value={`${fmt.m(truth.position.x)}, ${fmt.m(truth.position.y)}`} unit="m" p="SIM" tone="dim" />}
    </Section>
  )
}
