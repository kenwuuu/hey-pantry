import { hasStage } from '../panels/Stage'
import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import type { Vec2 } from '../../contracts/geometry'
import type { KitchenConfig } from '../../contracts/kitchen'
import { buildCameraModel } from '../../spatial/camera'
import { isMotorizedProjector, projectorPose, projectorTarget } from '../../spatial/projector'
import { toThree } from '../../spatial/frames'
import { v2, v3 } from '../../spatial/vec'
import { app, useApp, type LayerId, type ViewPreset } from '../../state/store'
import { Prov } from '../common/primitives'
import { fmt } from '../common/theme'
import { CameraRig } from './scene/CameraRig'
import { Cabinets, Fixtures, Room } from './scene/Kitchen'
import { Animations } from './scene/Animations'
import { FloorInteraction, ProximityLines, SimBody, TrackMarker, Trail } from './scene/Operator'
import { ProjectorRig } from './scene/ProjectorRig'
import { Zones } from './scene/Zones'
import { LayoutEditor } from './scene/LayoutEditor'
import { Maximizable, MaximizeButton } from '../common/Maximizable'

const LAYERS: { id: LayerId; label: string; title: string }[] = [
  { id: 'grid', label: 'Grid', title: 'Floor grid (0.1 m / 0.5 m) and kitchen axes' },
  { id: 'annotations', label: 'Dimensions', title: 'Dimensions and device annotations' },
  { id: 'labels', label: 'Labels', title: 'Surface, track and trail labels' },
  { id: 'cameraFov', label: 'Camera FOV', title: 'Camera frustum' },
  { id: 'coverage', label: 'Coverage', title: 'Floor cells where a standing body is fully (cyan) / partly (amber) in frame' },
  { id: 'frustum', label: 'Projector beam', title: 'Projector frustum and footprint' },
  { id: 'trail', label: 'Trail', title: 'Fading EST trajectory, 3 s fixes' },
  { id: 'zones', label: 'Select zones', title: 'Selection zones and hysteresis band' },
  { id: 'proximity', label: 'Distances', title: 'Distances to surfaces' },
  { id: 'truth', label: 'Error ε', title: 'Estimation error vector vs. simulated truth' },
]

const VIEWS: { id: ViewPreset; label: string }[] = [
  { id: 'iso', label: 'Iso' },
  { id: 'top', label: 'Top' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'camera', label: 'Camera POV' },
  { id: 'projector', label: 'Projector POV' },
]

export function TwinViewport() {
  const [hover, setHover] = useState<Vec2 | null>(null)
  const layers = useApp((s) => s.layers)
  const view = useApp((s) => s.view.preset)
  const sim = useApp((s) => s.providerKind === 'simulation')
  const max = useApp((s) => s.maximized === 'twin')
  const split = useApp((s) => hasStage(s.module)) && !max
  useKeyboardWalk(sim)
  useLayoutKeys()

  return (
    <Maximizable id="twin" className="relative h-full w-full">
      <div className="scene-bg relative h-full w-full flex-1">
      <Canvas camera={{ position: [7, 4.5, 7.5], fov: 38, near: 0.02, far: 80 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <fog attach="fog" args={['#0f2a42', 10, 26]} />
        <hemisphereLight args={['#bfe3ff', '#0a1a2a', 1.25]} />
        <directionalLight position={[3, 7, 6]} intensity={1.35} />
        <directionalLight position={[-4, 3, -2]} intensity={0.35} color="#7cc4ff" />
        <Room />
        <Fixtures />
        <Cabinets />
        <Animations />
        <CameraRig />
        <ProjectorRig />
        {layers.zones && <Zones />}
        {layers.trail && <Trail />}
        {layers.proximity && <ProximityLines />}
        <TrackMarker />
        <SimBody />
        <FloorInteraction onHover={setHover} />
        <LayoutEditor />
        <ViewController />
      </Canvas>

      {/* toolbar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start gap-2 whitespace-nowrap p-3">
        <div className="pointer-events-auto flex gap-0.5 rounded-[3px] border border-line-strong/80 bg-ink-900/80 p-0.5 backdrop-blur">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              onClick={() => app.setView(v.id)}
              className={`whitespace-nowrap rounded-[2px] px-2.5 py-[5px] text-[12.5px] ${view === v.id ? 'bg-cyan font-medium text-ink-950' : 'text-fg-dim hover:text-fg'}`}
            >
              {v.label}
            </button>
          ))}
        </div>
        <LayersMenu />
        <LayoutToggle />
        <div className="flex-1" />
        <SelectionBadge />
        <MaximizeButton id="twin" className="h-[30px] w-[30px] border border-line-strong/80 bg-ink-900/80 backdrop-blur" />
      </div>

      <SceneTitle compact={split} />
      <LayoutBanner />
      <LayoutReadout />

      {/* HUD */}
      <div className="pointer-events-none absolute bottom-3 right-3 z-40 flex flex-col items-end gap-1.5 font-mono text-[11px]">
        <Legend />
        <div className="rounded-[3px] bg-ink-900/70 px-2 py-1 text-fg-dim backdrop-blur">
          cursor{' '}
          {hover ? (
            <span className="tnum text-fg">
              x {fmt.m(hover.x)} · y {fmt.m(hover.y)} m
            </span>
          ) : (
            <span className="text-fg-mute">—</span>
          )}
        </div>
        <div className={`text-[10px] uppercase tracking-[0.14em] text-fg-mute/80 ${split ? 'hidden' : ''}`}>
          drag orbit · right-drag pan · scroll zoom{sim ? ' · click floor walk · drag body place · WASD walk · Q/E turn' : ''}
        </div>
      </div>
      </div>
    </Maximizable>
  )
}

function SceneTitle({ compact }: { compact: boolean }) {
  const cfg = useApp((s) => s.config)
  const track = useApp((s) => s.frame?.track ?? null)
  const active = useApp((s) => s.frame?.selection.activeId ?? null)
  return (
    <div className="pointer-events-none absolute bottom-3 left-4 z-40">
      <div className={`${compact ? 'text-[20px]' : 'text-[30px]'} font-medium leading-tight tracking-tight text-fg`} style={{ textShadow: '0 2px 12px #0008' }}>
        Kitchen digital twin
      </div>
      <div className="mt-0.5 text-[13px] text-fg-dim">
        — {cfg.room.width.toFixed(1)} × {cfg.room.depth.toFixed(1)} m placeholder · {track?.id ? `tracking #${track.id}` : 'no track'} · projecting on {active ?? '—'}
      </div>
    </div>
  )
}

function LayersMenu() {
  const [open, setOpen] = useState(false)
  const layers = useApp((s) => s.layers)
  const on = LAYERS.filter((l) => layers[l.id]).length
  return (
    <div className="pointer-events-auto relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`rounded-[3px] border px-3 py-[6px] text-[12.5px] backdrop-blur ${open ? 'border-cyan/60 bg-ink-900/90 text-cyan' : 'border-line-strong/80 bg-ink-900/80 text-fg-dim hover:text-fg'}`}
      >
        Layers <span className="font-mono text-[11px] text-fg-mute">{on}/{LAYERS.length}</span> ▾
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1.5 w-[300px] rounded-[3px] border border-line-strong bg-ink-900/95 p-2.5 shadow-2xl backdrop-blur">
          <LayerGrid />
        </div>
      )}
    </div>
  )
}

/** Two-column scene layer toggles (also used in the Twin panel). */
export function LayerGrid() {
  const layers = useApp((s) => s.layers)
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {LAYERS.map((l) => (
        <button
          key={l.id}
          title={l.title}
          onClick={() => app.toggleLayer(l.id)}
          className={`flex items-center gap-2 rounded-[3px] border px-2.5 py-[6px] text-left text-[12px] ${layers[l.id] ? 'border-cyan/50 bg-cyan/8 text-fg' : 'border-line text-fg-mute hover:text-fg-dim'}`}
        >
          <span className={`h-[7px] w-[7px] rounded-full ${layers[l.id] ? 'bg-cyan' : 'border border-fg-mute'}`} />
          {l.label}
        </button>
      ))}
    </div>
  )
}

function SelectionBadge() {
  const sel = useApp((s) => s.frame?.selection ?? null)
  const proj = useApp((s) => s.frame?.projector ?? null)
  const dwellMs = useApp((s) => s.config.selection.dwellMs)
  const motorized = useApp((s) => isMotorizedProjector(s.config.projector))
  if (!sel) return null
  return (
    <div className="pointer-events-auto min-w-[190px] rounded-[3px] border border-line-strong/80 bg-ink-900/85 px-3 py-2 backdrop-blur">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-fg-mute">active surface</span>
        <div className="flex-1" />
        <Prov p="DER" />
      </div>
      <div className="mt-0.5 flex items-baseline gap-2">
        <span className="font-mono text-[20px] leading-tight text-cyan">{sel.activeId ?? '∅'}</span>
        {sel.pinnedId && <span className="font-mono text-[11px] text-amber">PINNED</span>}
        <div className="flex-1" />
        <span className={`font-mono text-[11px] ${proj?.shutterOpen ? 'text-teal' : 'text-amber'}`}>{proj?.slewing ? 'SLEWING' : proj?.shutterOpen ? 'PROJECTING' : motorized ? 'SHUTTER' : 'IDLE'}</span>
      </div>
      {sel.phase === 'dwell' && (
        <>
          <div className="tnum mt-0.5 font-mono text-[11px] text-amber">
            dwell → {sel.candidateId} {Math.round(sel.dwellMs)}/{dwellMs} ms
          </div>
          <div className="mt-1 h-[3px] rounded-full bg-ink-700">
            <div className="h-full rounded-full bg-amber" style={{ width: `${Math.min(100, (sel.dwellMs / dwellMs) * 100)}%` }} />
          </div>
        </>
      )}
    </div>
  )
}

function Legend() {
  const sim = useApp((s) => s.providerKind === 'simulation')
  return (
    <div className="flex gap-3 rounded-[3px] bg-ink-900/70 px-2 py-1 text-[11px] text-fg-dim backdrop-blur">
      {sim && (
        <span>
          <span className="mr-1.5 inline-block h-[8px] w-[8px] rounded-full bg-violet/70 align-middle" />
          body SIM
        </span>
      )}
      <span>
        <span className="mr-1.5 inline-block h-[8px] w-[8px] rounded-full border-2 border-teal align-middle" />
        track EST
      </span>
      <span>
        <span className="mr-1.5 inline-block h-[8px] w-[8px] border-2 border-cyan align-middle" />
        active surface
      </span>
    </div>
  )
}

/** Eye and look-at point for the projector's current (measured) pan/tilt. */
function projectorAim(cfg: KitchenConfig): { pos: THREE.Vector3; tgt: THREE.Vector3; fov: number } {
  const proj = app.get().frame?.projector
  const aim = projectorTarget(cfg.projector, null, proj)
  const pose = projectorPose(cfg.projector, aim.panDeg, aim.tiltDeg)
  const P = cfg.projector.position
  const reach = proj && proj.throwM > 0 ? proj.throwM : 2
  // sit just in front of the lens so the housing is not in frame
  const eye = v3(P.x + pose.forward.x * 0.15, P.y + pose.forward.y * 0.15, P.z + pose.forward.z * 0.15)
  const look = v3(P.x + pose.forward.x * reach, P.y + pose.forward.y * reach, P.z + pose.forward.z * reach)
  const fov = 2 * Math.atan(pose.tv) * (180 / Math.PI) * 1.25
  return { pos: new THREE.Vector3(...toThree(eye)), tgt: new THREE.Vector3(...toThree(look)), fov }
}

/** Animates the orbit camera to preset viewpoints. */
function ViewController() {
  const { camera, controls } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update: () => void } | null }
  const view = useApp((s) => s.view)
  const cfg = useApp((s) => s.config)
  const anim = useRef<{ from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; fovFrom: number; fovTo: number; k: number } | null>(null)

  useEffect(() => {
    const { width: W, depth: D, height: H } = cfg.room
    const P = (x: number, y: number, z: number) => new THREE.Vector3(...toThree(v3(x, y, z)))
    let pos: THREE.Vector3
    let tgt: THREE.Vector3
    let fov = 38
    switch (view.preset) {
      case 'top':
        pos = P(W / 2, D / 2 + 0.001, 8.2)
        tgt = P(W / 2, D / 2, 0)
        break
      case 'front':
        pos = P(W / 2, D + 4.6, 1.5)
        tgt = P(W / 2, 0.4, 1.2)
        break
      case 'side':
        pos = P(W + 4.8, D * 0.45, 1.7)
        tgt = P(0, D * 0.45, 1.1)
        break
      case 'camera': {
        const cam = buildCameraModel(cfg.camera)
        pos = P(cfg.camera.position.x, cfg.camera.position.y, cfg.camera.position.z)
        tgt = P(cfg.camera.target.x, cfg.camera.target.y, cfg.camera.target.z)
        fov = cam.vfovDeg
        pos.lerp(tgt, 0.02)
        break
      }
      case 'projector': {
        const aim = projectorAim(cfg)
        pos = aim.pos
        tgt = aim.tgt
        fov = aim.fov
        break
      }
      default:
        pos = P(W + 2.6, D + 3.9, H + 1.6)
        tgt = P(W * 0.45, D * 0.4, 0.6)
    }
    if (!controls) return
    anim.current = { from: camera.position.clone(), to: pos, tFrom: controls.target.clone(), tTo: tgt, fovFrom: camera.fov, fovTo: fov, k: 0 }
    // only re-run on explicit preset requests
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.nonce, controls])

  // Projector POV stays at the configured fixed aim or follows motorized pan/tilt.
  const following = view.preset === 'projector'
  useEffect(() => {
    if (!controls) return
    ;(controls as unknown as { enabled: boolean }).enabled = !following
    return () => {
      ;(controls as unknown as { enabled: boolean }).enabled = true
    }
  }, [following, controls])

  useFrame((_, dt) => {
    const a = anim.current
    if (!a && following && controls) {
      const aim = projectorAim(cfg)
      camera.position.copy(aim.pos)
      controls.target.copy(aim.tgt)
      if (Math.abs(camera.fov - aim.fov) > 0.01) {
        camera.fov = aim.fov
        camera.updateProjectionMatrix()
      }
      controls.update()
      return
    }
    if (a && following) {
      // keep the animation's destination on the moving aim
      const aim = projectorAim(cfg)
      a.to.copy(aim.pos)
      a.tTo.copy(aim.tgt)
    }
    if (!a || !controls) return
    a.k = Math.min(1, a.k + dt / 0.6)
    const e = 1 - Math.pow(1 - a.k, 3)
    camera.position.lerpVectors(a.from, a.to, e)
    controls.target.lerpVectors(a.tFrom, a.tTo, e)
    camera.fov = a.fovFrom + (a.fovTo - a.fovFrom) * e
    camera.updateProjectionMatrix()
    controls.update()
    if (a.k >= 1) anim.current = null
  })

  return <OrbitControls makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI * 0.495} minDistance={0.3} maxDistance={25} />
}

/** WASD / arrow keys drive the simulated operator. */
function useKeyboardWalk(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const keys = new Set<string>()
    const update = () => {
      let x = 0
      let y = 0
      if (keys.has('a') || keys.has('arrowleft')) x -= 1
      if (keys.has('d') || keys.has('arrowright')) x += 1
      if (keys.has('w') || keys.has('arrowup')) y -= 1
      if (keys.has('s') || keys.has('arrowdown')) y += 1
      const run = keys.has('shift') ? 1 : 0.6
      app.get().send({ type: 'sim.setVelocity', velocity: v2(x * run, y * run) })
      // Q/E turn on the spot. Frame K seen from above has +Y toward the viewer,
      // so increasing heading is clockwise on screen: Q (turn left) is negative.
      const turn = (keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0)
      app.get().send({ type: 'sim.turn', rate: turn * 2.4 })
    }
    const isTyping = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    }
    const down = (e: KeyboardEvent) => {
      if (isTyping(e)) return
      const k = e.key.toLowerCase()
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        if (k.startsWith('arrow')) e.preventDefault()
        keys.add(k)
        update()
      }
    }
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if (keys.delete(k)) update()
    }
    const blur = () => {
      keys.clear()
      update()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [enabled])
}

function LayoutToggle() {
  const on = useApp((s) => s.layoutEdit)
  const undo = useApp((s) => s.layoutUndo.length)
  return (
    <div className="pointer-events-auto flex gap-1.5">
      <button
        onClick={() => app.setLayoutEdit(!on)}
        title="Drag cabinets, camera and projector to place them"
        className={`rounded-[3px] border px-3 py-[6px] text-[12.5px] backdrop-blur ${on ? 'border-amber/70 bg-amber font-medium text-ink-950' : 'border-line-strong/80 bg-ink-900/80 text-fg-dim hover:text-fg'}`}
      >
        {on ? 'Done editing' : 'Edit layout'}
      </button>
      {on && (
        <button
          onClick={() => app.undoLayout()}
          disabled={!undo}
          title="Undo last move (⌘Z / Ctrl+Z)"
          className="rounded-[3px] border border-line-strong/80 bg-ink-900/80 px-2.5 py-[6px] text-[12.5px] text-fg-dim backdrop-blur hover:text-fg disabled:opacity-40"
        >
          ↶ Undo <span className="font-mono text-[11px] text-fg-mute">{undo}</span>
        </button>
      )}
    </div>
  )
}

function LayoutBanner() {
  const on = useApp((s) => s.layoutEdit)
  if (!on) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[60px] z-40 flex justify-center px-3">
      <div className="max-w-full truncate rounded-[3px] border border-amber/50 bg-ink-900/90 px-3 py-1.5 text-[12px] text-fg-dim backdrop-blur">
        <span className="mr-2 font-mono text-[10.5px] uppercase tracking-[0.16em] text-amber">Layout edit</span>
        drag a cabinet along its wall, or across to another wall · drag the <span className="text-cyan">camera</span>, its{' '}
        <span className="text-cyan">aim point</span> or the <span className="text-teal">projector</span> · <b className="font-medium text-fg">Shift</b>-drag = height ·
        ⌘Z undo · Esc done
      </div>
    </div>
  )
}

/** Esc leaves layout edit; ⌘Z / Ctrl+Z undoes the last move while editing. */
function useLayoutKeys() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!app.get().layoutEdit) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Escape') app.setLayoutEdit(false)
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        app.undoLayout()
      }
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])
}

/** HUD card for whatever the layout editor is hovering or dragging. */
function LayoutReadout() {
  const r = useApp((s) => (s.layoutEdit ? s.layoutReadout : null))
  if (!r) return null
  return (
    <div className="pointer-events-none absolute left-4 top-[104px] z-40 min-w-[230px] rounded-[3px] border border-amber/50 bg-ink-900/92 px-3 py-2 font-mono text-[11.5px] leading-[18px] shadow-xl backdrop-blur">
      <div className="mb-0.5 flex items-center gap-2 font-sans text-[13px] text-fg">
        {r.title}
        <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.14em] text-amber">{r.dragging ? 'moving' : 'drag to move'}</span>
      </div>
      {r.lines.map((l) => (
        <div key={l} className="tnum whitespace-nowrap text-fg-dim">
          {l}
        </div>
      ))}
      {r.warn && <div className="text-amber">⚠ {r.warn}</div>}
    </div>
  )
}
