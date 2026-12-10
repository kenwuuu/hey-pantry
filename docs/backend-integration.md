# Backend integration

The workbench talks to the world through one interface, `DataProvider`
(`src/contracts/provider.ts`). `SimulationProvider` implements it in the browser;
`HardwareProvider` implements it over a WebSocket to the Python backend. The UI never
knows which one is active. Switch with **SIM / LIVE** in the top bar.

## Run the backend locally

From the repository root, with Python 3.11+ and SQLite 3.35+:

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Run `npm run dev` in another terminal. In **LIVE**, keep the default endpoint
`ws://localhost:8000/ws/telemetry`. Inventory starts empty and is stored in
`backend/inventory.sqlite3`. Set `HEY_PANTRY_DATABASE` for a different file. The
backend registers a cabinet ID in SQLite on the first PUT to that location.

For camera capture, install the vision dependencies and set a device index or a
local video file. On the first run, leave `HEY_PANTRY_CONFIG` unset and click the real
camera's floor markers in the dashboard. Then export the kitchen config from
**Calibrate → File → Export** and use it on subsequent runs. Import that same config
into each dashboard session so its image dimensions and overlays match the backend.

```bash
python -m pip install -r backend/requirements-vision.txt
HEY_PANTRY_CAMERA=0 HEY_PANTRY_CONFIG=./kitchen-config.json \
  python -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

With `HEY_PANTRY_CAMERA` unset, the backend sends offline camera health and inventory
updates over WebSocket. With a source configured, it serves MJPEG and uses OpenCV's
built-in full-body person detector. Without a valid floor map it sends detections and
reports degraded camera health. Click the floor markers in LIVE mode, then export the
config for the next restart. `config.update` applies camera, calibration and tracker
settings in memory. The detector is a baseline for upright, fully visible people.
Pose, voice, projector actuation and Hue integration are future work.

Run one Uvicorn worker so clients share one capture and receive the same inventory
notifications. This service has no authentication and defaults to loopback. The Vite
dev and preview origins on `localhost` and `127.0.0.1` are allowed. Set
`HEY_PANTRY_ORIGINS` to a comma-separated list when using a different browser origin.

Run the backend tests with `python -m pip install httpx` and
`python -m unittest discover -s backend -t .`. The tracker test needs the vision dependencies.

## Target architecture

```
 camera ─▶ OpenCV / detector ─▶ tracker ─┐
                                         ├─▶ FastAPI ── ws://…/ws/telemetry ──▶ HardwareProvider ─▶ UI
 mic ─▶ ASR ─▶ intent parser ─▶ actions ─┤          └─ http://…/api/inventory ◀── HttpInventoryRepository
 projector mount / Hue bridge ◀──────────┘
```

## Coordinate frame

Everything uses the **kitchen frame** (`src/contracts/geometry.ts`): origin on the floor
at the back-left corner, +X along the back wall, +Y into the room, +Z up, metres. Image
coordinates are pixels with the origin top-left. The backend must use the same frame;
load the geometry from the exported config JSON (Calibrate → File → Export).

## WebSocket: `ws://<host>:8000/ws/telemetry`

JSON envelopes, `v: 1` (`src/contracts/protocol.ts`).

### Server → client

| type                | payload                                   | notes |
|---------------------|-------------------------------------------|-------|
| `hello`             | `backend`, optional `config`              | sent on connect |
| `telemetry`         | `frame: TelemetryFrame` (partial allowed) | one per vision frame, ~30 Hz |
| `event`             | `event: SystemEvent`                      | coordinates, transitions, commands, errors |
| `voice`             | `command: VoiceCommand`                   | after each utterance is handled |
| `recipe`            | `progress: { recipeId, phase, stepIndex, definition?, repeatId? }` | sent on connect and after recipe controls |
| `inventory.changed` | —                                         | client re-reads `/api/inventory` |

A minimal backend only needs to send `seq`, `t`, `detections`, `track` and `health` in
each frame. If `proximity`, `selection` or `projector` are missing, the client derives
them with the same spatial library the simulator uses (`src/providers/derive.ts`). If the
backend becomes authoritative for selection or the mount, send those sections and the
client displays them unchanged.

Minimal frame:

```json
{ "v": 1, "type": "telemetry", "frame": {
  "seq": 1042, "t": 34733.2,
  "detections": [{ "bbox": {"u0":612,"v0":180,"u1":701,"v1":472}, "confidence": 0.91, "classLabel": "person", "visibleFraction": 1,
                   "facing": { "yawRad": -1.55, "confidence": 0.81 } }],
  "track": { "id": 3, "status": "confirmed", "position": {"x":1.21,"y":0.88}, "velocity": {"x":0.02,"y":0},
             "rawFloor": {"x":1.23,"y":0.87}, "footPixel": {"u":656.5,"v":472}, "confidence": 0.91,
             "ageMs": 8123, "sinceLastDetectionMs": 0,
             "heading": -1.57, "headingSource": "pose", "headingConfidence": 0.78 },
  "health": { "camera": {"state":"online","fps":30,"inferenceMs":19.2,"pipelineMs":27.5,"droppedFrames":0,"exposureMs":9.1},
              "projector": {"state":"online","panelTempC":41.2,"uptimeS":3600},
              "hue": {"state":"online","bridgeRttMs":38,"brightness":0.65,"on":true,"ambientLux":380} }
}}
```

### Client → server

`{ "v": 1, "type": "command", "command": ProviderCommand }`. Commands are `config.update`,
`projection.testPattern`, `projection.pin`, `recipe.load`, `recipe.setStep`, `recipe.next`,
`recipe.previous`, `recipe.repeat`, `recipe.gather`, `voice.utterance` (typed text injected after ASR),
`lights.set`, and `selection.context` (the cabinets of the current recipe step, for
the `taskHint` rule). `sim.*` commands are never sent to hardware.

The LIVE backend stores the active recipe and step together in SQLite and broadcasts
them to all dashboards. Reconnecting or restarting the server restores both.
`recipe.load` takes a recipe definition with an ID, title, ordered steps, and optional
ingredients and durations. The backend derives indices from the step order. Loading a
different recipe ID starts in the `gather` phase. Loading edits with the same ID preserves the
current phase and step where possible. `phase` is `gather` (collecting every ingredient
before step one; `stepIndex` is 0) or `cook`. Clients treat a missing `phase` as `cook`.
`recipe.setStep` takes a zero-based integer `stepIndex` and switches to `cook`.
`recipe.gather` returns to the ingredient list. Next from `gather` goes to step one, and
Previous from step one goes back to `gather`. Next and Previous stop at the ends. Repeat keeps the current step and sends a new
`repeatId` so the projector redraws it. Read-aloud runs in the dashboard browser.

## Camera stream

In LIVE mode the vision views load `GET http://<host>:8000/stream/<camera.id>.mjpg`
(MJPEG) under the overlays. Overlays are drawn from telemetry, so a missing stream
still shows bounding boxes and tracks.

## Inventory REST (SQLite)

Schema: `backend/schema.sql`. Item JSON is `InventoryItem` (`src/contracts/inventory.ts`).

| method | path                    | body            | returns |
|--------|-------------------------|-----------------|---------|
| GET    | `/api/inventory`        | —               | `InventoryItem[]` |
| PUT    | `/api/inventory/{id}`   | `InventoryItem` | `InventoryItem` (upsert) |
| DELETE | `/api/inventory/{id}`   | —               | 204 |

After any change, including one made by voice, broadcast `inventory.changed` on the socket.

### Migrating from Airtable

Export the Airtable table to CSV. Map `Name → name`, `Qty → quantity`, `Unit → unit`,
`Cabinet → location_id` (must match a cabinet id in the kitchen config), and
`Opened / Expires → opened_on / expires_on` (ISO dates). Insert with
`source = 'import'` in `inventory_event`. The workbench's Inventory → CSV export uses
the same column names, so it round-trips.

## Pipeline contract the backend should reproduce

The simulator implements the reference behaviour that the Python side should match.
Unit tests pin it down (`src/spatial/spatial.test.ts`, `src/sim/simulation.test.ts`).

1. **Foot point** = bbox bottom-centre (u, v).
2. **Floor** = `H · (u, v, 1)`, where `H` is estimated by normalised DLT from ≥ 4 floor
   markers (`floorCalibration`).
3. **Contact offset**: push the floor point `tracking.footOffsetM` away from the camera.
   The lowest silhouette point is the body's near edge, about one body radius.
4. **α-β filter** with `tracking.alpha` and `tracking.beta`. Lifecycle: tentative (3 hits) →
   confirmed → coasting (no detection) → lost after `coastMs`.
4b. **Body facing (optional)** is torso yaw, not head pose or eye gaze. From a pose model
   (e.g. YOLOv8-pose, COCO-17):
   - Take the shoulder midpoint and the hip midpoint. The facing direction is the floor normal of
     the shoulder line: map both shoulder keypoints through `H` at shoulder height, or use the
     2D line with the camera model.
   - Resolve front versus back from the face keypoints. If nose and eyes are visible, the person
     is facing the camera. If they are missing, the person is facing away.
   - Report `detections[].facing = { yawRad, confidence }` in frame K, where 0 = +X and π/2 = +Y.
     The confidence should be the shoulder/hip keypoint confidences, scaled down as the
     shoulder line foreshortens toward profile.

   Filter the readings as `FloorTracker.updateHeading` does:
   - Blend each new reading in by its confidence.
   - Treat a jump of more than 120° as a left/right or front/back keypoint flip. Accept it only
     after 6 frames in a row.
   - When there is no pose reading, fall back to the walking direction above 0.3 m/s, then hold
     the last heading while confidence decays.

   Omitting all of this is valid: selection then uses distance only.
5. **Proximity**: for each projectable door, a ranking distance plus penalties. A door is
   eligible when it is within `maxDistanceM`, in front of the operator, at a view angle
   ≤ `maxViewAngleDeg`, and reachable by the mount with incidence ≤ `maxIncidenceDeg`.
   The reference is `computeProximity` in `src/spatial/proximity.ts`. Each visibility rule
   below is a switch in `selection`; with all of them off, the rule is the original
   floor distance + facing.
   - **Distance.** With `apparentSize` on (default), rank by the effective distance:
     eye = (x, y, 0.93 · `occupant.heightM`), c = the content-rectangle centre,
     θ = angle between the door normal and c → eye, and
     `effDistance = |eye − c| / √max(0.05, cos θ)`. With it off, use the horizontal
     distance to the door's floor segment. `maxDistanceM` applies to whichever is used.
   - **Facing** (`useFacing`): add `w · penalty(gaze)`, where `w = gazeWeightM · trust`
     and `trust` = clamp((headingConfidence − 0.3) / 0.45, 0, 1).
     - With `gazeToContent` on (default), `gaze` is measured to the content centre, and
       `penalty = 1 − cos g'`. Here `g' = 90 · (gaze − comfortConeDeg)/(90 − comfortConeDeg)`
       for gaze below 90°, clamped at 0, and `g' = gaze` from 90°.
     - With it off, `gaze` is measured to the closest floor point and `penalty = 1 − cos gaze`.
     - With `walkingFallback` on, `w = max(w, walkingWeightM)` whenever a heading is known,
       even a held one.
     - Facing excludes a door (gaze > `maxGazeAngleDeg`) only when
       headingConfidence ≥ `facingExcludeConfidence`.
   - **Occlusion** applies only to doors that pass every check above. It tests five sample
     points: the content centre, and the content corners pulled 15 % toward it.
     - `sightline`: segments eye → sample, against every other cabinet, appliance and
       countertop box. The result is `visibleFraction`.
     - `bodyShadow`: segments projector → sample, against a vertical cylinder at the
       operator (radius `shoulderWidthM / 2`, height `heightM`). The result is
       `shadowFraction`.
     - `penalise` adds `occlusionPenaltyM · (1 − visibleFraction)` and
       `occlusionPenaltyM · shadowFraction`. `exclude` also drops the door: reason
       `occluded` when visibleFraction < 0.5, and `shadowed` when shadowFraction ≥ 0.4.
   - **Recipe hint** (`taskHint`): subtract `taskBonusM` for doors that hold an ingredient of
     the current recipe step. The client sends the list as the `selection.context` command
     (`taskSurfaceIds`) whenever the step or the inventory changes.
   - Report `effDistanceM`, `visibleFraction`, `blockedBy`, `shadowFraction` and `taskBonusM`
     on each proximity entry, so the Proximity panel can explain the ranking.
6. **Selection**: switch only when a candidate's score beats the active door by `hysteresisM`
   for `dwellMs`. A voice pin overrides selection.
7. **Projection**: in Motorized mode, aim the mount so the *image centre* lands on the door centre. With a lens
   shift (`projector.lensOffset`), that means adding `atan(lensOffset · tv)` to the tilt, where
   `tv = (0.5 / throwRatio) · height / width` (`aimImageCenter` in `src/spatial/projector.ts`).
   Close the shutter while slewing, then
   pre-warp the door's content rectangle into the raster. The content rectangle is the door
   (or its `projectionBand`) minus the margin, the shaker frame and the handle keep-out
   (`contentInsets` in `src/spatial/surfaces.ts`) (homography: unit square →
   projected door corners, plus per-surface `surfaceWarps`).

   In Fixed mode, the dashboard keeps one lens direction and uses saved cabinet
   corners at the current resolution for coverage and warping. Before any corners
   are saved, the modeled raster provides a setup preview. Live fixed projection
   uses the browser's selector and display output, so a vision-only backend suffices.

## Kitchen config additions (all optional in older files)

`normaliseConfig` in `src/config/defaultKitchen.ts` fills these in when they are missing.

| Field | Meaning |
|---|---|
| `cabinets[].door` | Door details. See the next table. |
| `projector.mountMode` | `fixed` by default. Set `motorized` to enable the pan/tilt model and motor telemetry. |
| `projector.fixedAim` | `{ panDeg, tiltDeg }` for the stationary lens axis. Pan 0 faces the back wall and positive tilt points down. |
| `projector.lensOffset` | Vertical lens shift as a fraction of half the image height. 0 = centred, 1 = the image's bottom edge is on the lens axis. |
| `projector.zoomRange` | `[shortest, longest]` throw ratio of the zoom lens. |
| `projector.focusRangeM` | `[near, far]` focus distance, in metres. |
| `environment.daylightLux` | Daylight at the counter with the room lights off. |
| `environment.roomLightLux` | Light the ceiling lights add at full brightness. |
| `occupant.heightM` | The person's height. Sizes the body the detector sees. |
| `occupant.shoulderWidthM` | The person's shoulder width. Sizes the body the detector sees. |

`cabinets[].door` has these fields:

| Field | Meaning |
|---|---|
| `count` | Number of doors, 1 or 2. |
| `style` | `slab`, `shaker`, `glass` or `open`. Glass and open doors are never projection surfaces. |
| `railM` | Frame width of a shaker door. |
| `gapM` | Reveal between doors. |
| `handle` | Where the handles are: `none`, `top`, `bottom`, `left` or `right`, as seen facing the door. |
| `handleClearM` | How far content stays from the handles. |
| `color`, `reflectance`, `gloss` | Door finish. |

The backend should use the same content rectangle and aim rule as the simulator.
