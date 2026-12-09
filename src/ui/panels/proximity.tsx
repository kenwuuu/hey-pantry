import { useMemo, type ReactNode } from 'react'
import type { KitchenConfig, OcclusionMode, SelectionParams } from '../../contracts/kitchen'
import type { ProximityEntry } from '../../contracts/telemetry'
import { bestCandidate, computeProximity, withoutVisibilityRules } from '../../spatial/proximity'
import { projectableSurfaces } from '../../spatial/surfaces'
import { app, useApp } from '../../state/store'
import { useTaskSurfaceIds } from '../common/useTask'
import { PlanView } from '../common/PlanView'
import { Bar, Btn, Prov, Readout, Section, Seg, Slider, Tiles } from '../common/primitives'
import { TimeSeries } from '../common/TimeSeries'
import { C, fmt, surfaceColor } from '../common/theme'
import { StageTitle } from './Stage'

const REASON: Record<ProximityEntry['reason'], string> = {
  ok: 'eligible',
  'too-far': 'beyond max distance',
  behind: 'behind operator',
  'oblique-view': 'view angle too oblique',
  'oblique-throw': 'projector incidence / mount limit',
  'outside-raster': 'outside the fixed projector image',
  unmapped: 'no saved projector corners',
  'not-facing': 'operator turned away',
  occluded: 'sightline blocked',
  shadowed: 'in your own shadow',
  'no-track': 'no track',
}

const reasonText = (e: ProximityEntry) => (e.reason === 'occluded' && e.blockedBy ? `blocked by ${e.blockedBy}` : REASON[e.reason])

/** The distance the score ranks by: apparent-size distance when that rule is on. */
const rankDist = (e: ProximityEntry, cfg: KitchenConfig) => (cfg.selection.apparentSize && e.effDistanceM !== undefined ? e.effDistanceM : e.distanceM)

function scoreBreakdown(e: ProximityEntry, cfg: KitchenConfig): string {
  const parts = [`${cfg.selection.apparentSize ? 'effective distance' : 'floor distance'} ${fmt.n(rankDist(e, cfg), 2)} m`]
  if (Number.isFinite(e.gazeAngleDeg)) parts.push(`gaze ${fmt.n(e.gazeAngleDeg, 0)}°`)
  if (e.visibleFraction !== undefined && e.visibleFraction < 1) parts.push(`visible ${Math.round(e.visibleFraction * 100)}%${e.blockedBy ? ` (${e.blockedBy} in the way)` : ''}`)
  if (e.shadowFraction) parts.push(`shadowed ${Math.round(e.shadowFraction * 100)}%`)
  if (e.taskBonusM) parts.push(`recipe bonus −${e.taskBonusM.toFixed(2)} m`)
  return parts.join(' · ')
}

export function ProximityPanel() {
  const f = useApp((s) => s.frame)
  const cfg = useApp((s) => s.config)
  const sel = f?.selection
  const entries = useMemo(() => [...(f?.proximity ?? [])].sort((a, b) => (a.eligible === b.eligible ? (a.scoreM || 99) - (b.scoreM || 99) : a.eligible ? -1 : 1)), [f?.proximity])
  const setSel = (patch: Partial<typeof cfg.selection>) => app.setConfig({ ...cfg, selection: { ...cfg.selection, ...patch } })
  const maxD = cfg.selection.maxDistanceM

  return (
    <div>
      <Section title="Selector state" aside={<Prov p="DER" />}>
        <Tiles
          items={[
            { label: 'Active', value: sel?.activeId ?? '∅', p: 'DER', tone: 'accent' },
            { label: 'Phase', value: sel?.phase ?? '—', p: 'DER', tone: sel?.phase === 'dwell' ? 'warn' : undefined },
            { label: 'Candidate', value: sel?.candidateId ?? '—', p: 'DER' },
            { label: 'Margin', value: sel && Number.isFinite(sel.marginM) ? fmt.m(sel.marginM) : '—', unit: 'm', p: 'DER', tone: sel && sel.marginM >= cfg.selection.hysteresisM ? 'warn' : undefined },
          ]}
        />
        <div className="mt-1.5 font-mono text-[11px] text-fg-mute">
          dwell {Math.round(sel?.dwellMs ?? 0)} / {cfg.selection.dwellMs} ms
        </div>
        <Bar value={(sel?.dwellMs ?? 0) / cfg.selection.dwellMs} color="var(--color-amber)" />
        <div className="mt-1.5 font-mono text-[11px] text-fg-mute">
          margin {fmt.m(sel?.marginM)} / hysteresis {cfg.selection.hysteresisM.toFixed(3)} m
        </div>
        <Bar value={Math.max(0, (sel?.marginM ?? 0) / (cfg.selection.hysteresisM * 2))} marker={0.5} color="var(--color-cyan)" />
        {sel?.pinnedId && <div className="mt-1.5 font-mono text-[11px] text-amber">Pinned to {sel.pinnedId}: selection suspended.</div>}
      </Section>

      <FacingSection />

      <Section title="Surface ranking" aside={<span className="font-mono text-[10.5px] text-fg-mute">best score first</span>}>
        <div className="space-y-1.5">
          {entries.map((e) => {
            const idx = cfg.cabinets.findIndex((c) => c.id === e.surfaceId)
            const isActive = e.surfaceId === sel?.activeId
            const isCand = e.surfaceId === sel?.candidateId && sel?.phase === 'dwell'
            return (
              <div key={e.surfaceId} className={`font-mono text-[11.5px] ${e.eligible ? '' : 'opacity-50'}`}>
                <div className="flex items-baseline gap-2">
                  <span className="inline-block h-[7px] w-[7px]" style={{ background: surfaceColor(idx) }} />
                  <span className={`w-7 ${isActive ? 'text-cyan' : isCand ? 'text-amber' : 'text-fg'}`}>{e.surfaceId}</span>
                  <span className="tnum w-14 text-right text-fg" title={cfg.selection.apparentSize ? 'effective distance: eye → content ÷ √cos θ' : 'floor distance to the door'}>{fmt.m(rankDist(e, cfg))}</span>
                  <span className="text-fg-mute">m</span>
                  <span className="tnum w-10 text-right text-fg-dim" title="gaze angle: facing direction vs. bearing to the door">{Number.isFinite(e.gazeAngleDeg) ? `${fmt.n(e.gazeAngleDeg, 0)}°` : '—'}</span>
                  <span className="tnum w-12 text-right text-teal" title={scoreBreakdown(e, cfg)}>{fmt.n(e.scoreM, 2)}</span>
                  <span className={`flex-1 truncate text-right ${e.eligible ? 'text-fg-mute' : 'text-rose'}`}>
                    {e.taskBonusM ? <span className="mr-1 text-violet" title="holds an ingredient of this recipe step">★</span> : null}
                    {isActive ? 'ACTIVE' : isCand ? 'DWELL' : reasonText(e)}
                  </span>
                </div>
                <Bar value={Number.isFinite(e.distanceM) ? rankDist(e, cfg) / maxD : 0} color={isActive ? C.cyan : isCand ? C.amber : e.eligible ? C.dim : C.rose} />
              </div>
            )
          })}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[10px] text-fg-mute">
          <span>0</span>
          <span>max {maxD.toFixed(2)} m</span>
        </div>
        <div className="font-mono text-[10px] text-fg-mute">columns: {cfg.selection.apparentSize ? 'effective distance' : 'distance'} · gaze angle · score (lower wins; hover for the breakdown)</div>
      </Section>

      <VisibilitySection />

      <Section title="Selection policy" aside={<Prov p="CFG" />}>
        <Slider label="dwell time" value={cfg.selection.dwellMs} min={0} max={2500} step={25} unit="ms" onChange={(v) => setSel({ dwellMs: v })} />
        <Slider label="hysteresis margin" value={cfg.selection.hysteresisM} min={0} max={0.5} step={0.005} unit="m" onChange={(v) => setSel({ hysteresisM: v })} format={(v) => v.toFixed(3)} />
        <Slider label="max distance" value={cfg.selection.maxDistanceM} min={0.5} max={3.5} step={0.05} unit="m" onChange={(v) => setSel({ maxDistanceM: v })} format={(v) => v.toFixed(2)} />
        <Slider label="max view angle" value={cfg.selection.maxViewAngleDeg} min={20} max={90} step={1} unit="°" onChange={(v) => setSel({ maxViewAngleDeg: v })} />
        <Slider label="max throw incidence" value={cfg.selection.maxIncidenceDeg} min={20} max={89} step={1} unit="°" onChange={(v) => setSel({ maxIncidenceDeg: v })} />
        <div className="mt-2 flex items-center gap-2">
          <span className="flex-1 text-[12.5px] text-fg-dim">use body facing</span>
          <Seg size="xs" value={cfg.selection.useFacing ? 'on' : 'off'} onChange={(v) => setSel({ useFacing: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off (distance only)' }]} />
        </div>
        {cfg.selection.useFacing && (
          <>
            <Slider label="facing weight (full confidence)" value={cfg.selection.gazeWeightM} min={0} max={1.2} step={0.05} unit="m" onChange={(v) => setSel({ gazeWeightM: v })} format={(v) => v.toFixed(2)} />
            <Slider label="exclude beyond gaze angle" value={cfg.selection.maxGazeAngleDeg} min={45} max={180} step={5} unit="°" onChange={(v) => setSel({ maxGazeAngleDeg: v })} />
            <Slider label="…only above facing confidence" value={cfg.selection.facingExcludeConfidence} min={0.3} max={1} step={0.05} onChange={(v) => setSel({ facingExcludeConfidence: v })} format={(v) => v.toFixed(2)} />
          </>
        )}
        <div className="font-mono text-[10.5px] leading-snug text-fg-mute">
          Score = {cfg.selection.apparentSize ? 'effective distance' : 'distance'} + facing penalty{cfg.selection.sightline !== 'off' || cfg.selection.bodyShadow !== 'off' ? ' + occlusion penalty' : ''}{cfg.selection.taskHint ? ' − recipe bonus' : ''}. A surface replaces the active one only if it beats it by the hysteresis margin and stays so for the dwell time. Try the <span className="text-violet">Boundary probe</span> scenario.
        </div>
      </Section>
    </div>
  )
}

export function ProximityStage() {
  const cfg = useApp((s) => s.config)
  const events = useApp((s) => s.events)
  const transitions = useMemo(() => events.filter((e) => e.kind === 'transition').slice(-40).reverse(), [events])
  const sim = useApp((s) => s.providerKind === 'simulation')
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-line">
        <StageTitle
          aside={
            <span className="font-mono text-[10.5px] text-fg-mute">
              tint: nearest eligible surface · <span className="text-amber">hatch: hysteresis band ±{cfg.selection.hysteresisM.toFixed(2)} m</span> · bright: active retained
            </span>
          }
        >
          selection zones
        </StageTitle>
        <div className="min-h-0 flex-1 p-1.5">
          <PlanView zones interactive={sim} className="h-full w-full" fov={false} />
        </div>
      </div>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-h-0 border-b border-line py-1">
          <TimeSeries
            title="d(active) m"
            range={[0, cfg.selection.maxDistanceM]}
            decimals={2}
            refs={[{ value: cfg.selection.maxDistanceM * 0.999, color: C.rose, label: 'max' }]}
            surfaceStrip={{ colors: surfaceColor }}
            series={[{ col: 'activeDist', color: C.cyan, label: 'd', width: 1.5 }]}
            unit=" m"
          />
        </div>
        <div className="flex min-h-0 flex-col">
          <StageTitle>surface transitions</StageTitle>
          <div className="min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px]">
            <table className="w-full">
              <thead className="sticky top-0 bg-ink-900 text-left text-[10.5px] uppercase tracking-wider text-fg-mute">
                <tr>
                  <th className="px-2 py-1 font-normal">t</th>
                  <th className="font-normal">from → to</th>
                  <th className="font-normal">reason</th>
                  <th className="pr-2 text-right font-normal">margin</th>
                  <th className="pr-2 text-right font-normal">dwell</th>
                </tr>
              </thead>
              <tbody>
                {transitions.map((e) => (
                  <tr key={e.id} className="border-t border-line/60">
                    <td className="tnum px-2 py-[3px] text-fg-mute">{fmt.clock(e.t)}</td>
                    <td className="text-cyan">{e.data?.from !== undefined ? `${e.data.from ?? '∅'} → ${e.data.to ?? '∅'}` : e.message}</td>
                    <td className="text-fg-dim">{String(e.data?.reason ?? e.data?.by ?? '')}</td>
                    <td className="tnum pr-2 text-right text-fg-dim">{e.data?.marginM != null ? `${Number(e.data.marginM).toFixed(3)} m` : ''}</td>
                    <td className="tnum pr-2 text-right text-fg-dim">{e.data?.dwellMs != null ? `${e.data.dwellMs} ms` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!transitions.length && <div className="px-2 py-3 text-fg-mute">no transitions yet</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

const SOURCE_LABEL = { pose: 'pose keypoints', motion: 'walking direction', held: 'held (no fresh cue)' } as const

/** Body facing estimate and the controls to turn the simulated operator. */
function FacingSection() {
  const tr = useApp((s) => s.frame?.track ?? null)
  const det = useApp((s) => s.frame?.detections[0] ?? null)
  const truth = useApp((s) => s.frame?.truth ?? null)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const send = useApp((s) => s.send)
  const compass = (h: number | null | undefined) => (h === null || h === undefined ? '—' : `${(((h * 180) / Math.PI + 360) % 360).toFixed(0)}°`)
  const err =
    tr?.heading !== null && tr?.heading !== undefined && truth
      ? Math.abs(Math.atan2(Math.sin(tr.heading - truth.heading), Math.cos(tr.heading - truth.heading))) * (180 / Math.PI)
      : NaN
  const conf = tr?.headingConfidence ?? 0
  return (
    <Section title="Body facing" aside="torso, not head">
      <Tiles
        items={[
          { label: 'Heading', value: compass(tr?.heading), p: 'EST' },
          { label: 'Confidence', value: fmt.n(conf, 2), p: 'EST', tone: conf < 0.3 ? 'bad' : conf < 0.6 ? 'warn' : 'ok' },
        ]}
      />
      <div className="mt-2" />
      <Readout label="source" value={tr?.headingSource ? SOURCE_LABEL[tr.headingSource] : '—'} p="EST" />
      <Readout label="pose yaw (this frame)" value={det?.facing ? `${compass(det.facing.yawRad)} · c ${det.facing.confidence.toFixed(2)}` : '—'} p="MEAS" />
      {sim && <Readout label="error vs. truth" value={Number.isFinite(err) ? fmt.n(err, 0) : '—'} unit="°" p="SIM" tone={err > 45 ? 'warn' : undefined} />}
      {sim && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Btn onClick={() => send({ type: 'sim.turn', delta: -Math.PI / 4 })} title="Turn left 45° (or hold Q)">⟲ 45°</Btn>
          <Btn onClick={() => send({ type: 'sim.turn', delta: Math.PI / 4 })} title="Turn right 45° (or hold E)">⟳ 45°</Btn>
          <Btn onClick={() => send({ type: 'sim.turn', delta: Math.PI })} title="About face">180°</Btn>
          <span className="font-mono text-[10.5px] text-fg-mute">or hold Q / E</span>
        </div>
      )}
      <div className="mt-2 font-mono text-[10.5px] leading-snug text-fg-mute">
        Heading 0° = +X, 90° = +Y (into the room). From one overhead camera, torso yaw is a soft cue: it is weakest in profile and from behind, so it only breaks ties.
      </div>
    </Section>
  )
}

type RuleKey = 'apparentSize' | 'gazeToContent' | 'sightline' | 'bodyShadow' | 'walkingFallback' | 'taskHint'

const RULES: { key: RuleKey; label: string; off: Partial<SelectionParams> }[] = [
  { key: 'apparentSize', label: 'effective distance', off: { apparentSize: false } },
  { key: 'gazeToContent', label: 'facing to content', off: { gazeToContent: false } },
  { key: 'sightline', label: 'sightline check', off: { sightline: 'off' } },
  { key: 'bodyShadow', label: 'body shadow', off: { bodyShadow: 'off' } },
  { key: 'walkingFallback', label: 'walking fallback', off: { walkingFallback: false } },
  { key: 'taskHint', label: 'recipe hint', off: { taskHint: false } },
]

const isOn = (s: SelectionParams, k: RuleKey) => (k === 'sightline' || k === 'bodyShadow' ? s[k] !== 'off' : !!s[k])

function Rule({ label, hint, control, children }: { label: string; hint: string; control: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-t border-line/60 py-1.5 first:border-t-0">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[12.5px] text-fg-dim">{label}</span>
        {control}
      </div>
      <div className="mt-0.5 font-mono text-[10.5px] leading-snug text-fg-mute">{hint}</div>
      {children}
    </div>
  )
}

/** Which door would win right now with each rule switched off. */
function useRuleEffects() {
  const cfg = useApp((s) => s.config)
  const track = useApp((s) => s.frame?.track ?? null)
  const task = useTaskSurfaceIds()
  const faces = useMemo(() => projectableSurfaces(cfg), [cfg])
  // variant configs are memoised so the per-config geometry cache in computeProximity stays warm
  const variants = useMemo(
    () => ({
      all: withoutVisibilityRules(cfg),
      ...Object.fromEntries(RULES.map((r) => [r.key, { ...cfg, selection: { ...cfg.selection, ...r.off } }])),
    }) as Record<RuleKey | 'all', KitchenConfig>,
    [cfg],
  )
  if (!track?.position) return null
  const best = (c: KitchenConfig) => bestCandidate(computeProximity(c, faces, track.position, track.heading, track.headingConfidence, { taskSurfaceIds: task }))?.surfaceId ?? '∅'
  const now = best(cfg)
  return {
    now,
    rules: RULES.filter((r) => isOn(cfg.selection, r.key)).map((r) => ({ ...r, alt: best(variants[r.key]) })),
    allOff: best(variants.all),
  }
}

function VisibilitySection() {
  const cfg = useApp((s) => s.config)
  const sel = cfg.selection
  const setSel = (patch: Partial<SelectionParams>) => app.setConfig({ ...cfg, selection: { ...sel, ...patch } })
  const fx = useRuleEffects()
  const onOff = (k: 'apparentSize' | 'gazeToContent' | 'walkingFallback' | 'taskHint') => (
    <Seg size="xs" value={sel[k] ? 'on' : 'off'} onChange={(v) => setSel({ [k]: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
  )
  const occ = (k: 'sightline' | 'bodyShadow') => (
    <Seg<OcclusionMode>
      size="xs"
      value={sel[k]}
      onChange={(v) => setSel({ [k]: v })}
      options={[
        { value: 'off', label: 'Off' },
        { value: 'penalise', label: 'Penalise', title: 'add the occlusion penalty in proportion to how much is hidden' },
        { value: 'exclude', label: 'Exclude', title: 'penalise, and drop the door when mostly hidden' },
      ]}
    />
  )
  return (
    <Section title="Visibility rules" aside={<Prov p="CFG" />}>
      <Rule label="Effective distance" hint="Rank by how big the content looks: eye → content distance ÷ √cos θ. Edge-on doors in a corner count as farther." control={onOff('apparentSize')} />
      <Rule label="Facing to content" hint="Measure facing to the content centre; no penalty inside the comfort cone, full at 90° and beyond." control={onOff('gazeToContent')}>
        {sel.gazeToContent && <Slider label="comfort cone" value={sel.comfortConeDeg} min={0} max={60} step={5} unit="°" onChange={(v) => setSel({ comfortConeDeg: v })} />}
      </Rule>
      <Rule label="Sightline check" hint="Cabinets, appliances or counters between your eyes and the content. Exclude drops a door under 50 % visible." control={occ('sightline')} />
      <Rule label="Body shadow" hint="Your body between the projector and the content. Exclude drops a door 40 % or more in shadow." control={occ('bodyShadow')} />
      {(sel.sightline !== 'off' || sel.bodyShadow !== 'off') && (
        <Slider label="occlusion penalty (fully hidden)" value={sel.occlusionPenaltyM} min={0} max={1.5} step={0.05} unit="m" onChange={(v) => setSel({ occlusionPenaltyM: v })} format={(v) => v.toFixed(2)} />
      )}
      <Rule label="Walking fallback" hint="Standing still, facing confidence fades. Keep the held heading (last walking or pose direction) as a weak tie-breaker." control={onOff('walkingFallback')}>
        {sel.walkingFallback && <Slider label="fallback weight" value={sel.walkingWeightM} min={0} max={0.6} step={0.05} unit="m" onChange={(v) => setSel({ walkingWeightM: v })} format={(v) => v.toFixed(2)} />}
      </Rule>
      <Rule label="Recipe hint" hint="Favour the door that holds an ingredient of the current recipe step (★ in the ranking)." control={onOff('taskHint')}>
        {sel.taskHint && <Slider label="recipe bonus" value={sel.taskBonusM} min={0} max={0.5} step={0.05} unit="m" onChange={(v) => setSel({ taskBonusM: v })} format={(v) => v.toFixed(2)} />}
      </Rule>

      <div className="mt-2 rounded-[3px] border border-line bg-ink-950/50 p-2 font-mono text-[11px]">
        <div className="mb-1 text-[10.5px] uppercase tracking-wider text-fg-mute">What each rule changes, right now</div>
        {!fx ? (
          <div className="text-fg-mute">no track</div>
        ) : (
          <>
            <div className="flex justify-between">
              <span className="text-fg-dim">best with current rules</span>
              <span className="text-cyan">{fx.now}</span>
            </div>
            {fx.rules.map((r) => (
              <div key={r.key} className="flex justify-between">
                <span className="text-fg-mute">without {r.label}</span>
                <span className={r.alt !== fx.now ? 'text-amber' : 'text-fg-mute'}>{r.alt}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-line/60 pt-0.5">
              <span className="text-fg-mute">all rules off (original)</span>
              <span className={fx.allOff !== fx.now ? 'text-amber' : 'text-fg-mute'}>{fx.allOff}</span>
            </div>
          </>
        )}
      </div>
    </Section>
  )
}
