# Hey Pantry — Spatial Workbench

Engineering dashboard for Hey Pantry. Hey Pantry tracks a person in the kitchen with a
camera and projects recipe steps onto the nearest suitable cabinet door. The workbench
covers three areas: **spatial intelligence**, **optical engineering** and
**computer vision**. It runs fully simulated, with no hardware, and switches to the
live backend without frontend changes.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # spatial + simulation tests (vitest)
npm run build
```

## Using it

- **Move the operator** (simulation): click the floor in the 3D view or the plan to
  walk there, drag the violet body to place it, use **W A S D** (hold shift to run),
  or start a scenario in *01 Twin*. Every view follows: the track, trail, X/Y traces,
  distances, selected cabinet, projector slew, projected content and event log.
  **Q / E** turn the operator. Body facing breaks ties between nearby doors.
- **Visibility rules** in *03 Proximity* decide which door the person can actually see.
  Each rule has its own switch, and the panel shows which door would win with each one
  switched off:
  - **Effective distance:** ranks by how big the content looks, so edge-on doors in a corner lose.
  - **Facing to content:** facing is measured to the content centre, with a comfort cone.
  - **Sightline check:** tall units, appliances or counters in the way.
  - **Body shadow:** the person standing between the projector and the door.
  - **Walking fallback:** a faded heading still breaks ties.
  - **Recipe hint:** favours the door that holds the current step's ingredient.
- **Enter the real kitchen** in *08 Kitchen*: measured fields in cm or inches, with a
  how-to-measure hint (ⓘ) on each one. The 3D view and the simulation update as you type.
  - Tabs:
    - **Room**: width, depth and ceiling.
    - **Cabinets**:
      - placement and size;
      - 45° corner cabinets that fill a room corner, with a diagonal door joining the door fronts of the two runs (set by the leg along each wall and the run depth);
      - angled fronts for other cabinets, defined by the two distances from the square corner to the diagonal door;
      - doors: count, slab/shaker/glass/open, gap, handle edge and keep-out;
      - finish colour and reflectance, gloss;
      - which doors get content, and an eye-level band.
    - **Counters** and **Appliances**.
    - **Camera**: lens position, aim point, field of view, resolution, fps.
    - **Projector**:
      - lens position, or its drop below the ceiling;
      - throw ratio and zoom range, lens shift, resolution, lumens, focus range, margin;
      - fixed mount by default, with a stationary lens direction for the 3D preview;
      - motorized mode with pan/tilt limits and slew speed.
    - **Light, user**: daylight and ceiling-light lux, and the person's height and shoulder width.
  - **Checks** flags anything that will not work in the real room:
    - things past a wall end or above the ceiling, overlaps, uppers too close to the counter;
    - a throw ratio outside the zoom, doors out of focus or out of reach, images too small;
    - washed-out contrast with the lights on (with the lumens needed);
    - floor the camera cannot see.
  - Undo covers field edits and 3D drags alike.
- **Edit the layout**: press **Edit layout** in the 3D toolbar, or **Drag in 3D** in *08 Kitchen*.
  - Drag a cabinet along its wall, or across to another wall. Its edges snap to neighbouring
    cabinets and to wall ends.
  - Drag the camera, its aim point (the ring on the floor) or the projector.
  - **Shift**-drag changes height.
  - Overlapping cabinets turn amber. **⌘Z / Ctrl+Z** undoes, **Esc** finishes.
  - Edits persist in the browser and can be exported from *09 Calibrate → File*.
  - Moving the simulated camera re-projects the floor markers. A real install must re-click
    them in *09 Calibrate → Floor map*.
- **Views**: Iso / Top / Front / Side / Camera POV / Projector POV. Projector POV shows
  the stationary lens direction in Fixed mode and follows each slew in Motorized mode. Use the toolbar to toggle layers: grid, annotations, camera FOV, coverage,
  projector frustum, trail, selection zones, proximity, estimation error ε.
- **Modules** (left rail): Twin · Vision · Proximity · Projection · Voice · Inventory ·
  Health · Kitchen · Calibrate. The right panel holds each module's telemetry and controls. Modules
  with a non-spatial artefact (camera image, raster, tables) open a stage below the 3D view.
- **Provenance tags** on every value: `SIM` simulator truth · `MEAS` measured ·
  `EST` model estimate · `DER` derived · `CFG` configured.
- **Recipe style** in *04 Projection* controls instruction font and size, accent color,
  ingredient rows, and the timer cue. The preview uses the active door's proportions
  when available. The settings also apply to the pre-warped raster and the 3D door,
  and are saved in the browser.

## Camera testing at home

1. Run the local dashboard and the [Python backend with camera capture](docs/backend-integration.md#run-the-backend-locally).
2. Enter your actual kitchen, camera, and projector measurements in *08 Kitchen*.
3. Switch to **Live hardware**. In *09 Calibrate → Floor map*, enter at least four
   measured floor points and match them to their positions in the live camera image.
   Export the config and use that file when restarting the backend.
4. Walk through the calibrated area. Check the track in *02 Vision*, the selected door
   in *03 Proximity*, and the pre-warped raster in *04 Projection*.

The live camera drives cabinet selection. A fixed projector connected as a second
display can show the recipe using the manual mapping below. Automatic aiming requires
a mount driver and position feedback.

## Use your webcam

No install or command line needed: open the dashboard and click **Webcam** in the top bar.

1. Allow camera access when the browser asks.
2. The pose model loads (about 6 MB from Google's model server the first time; the browser caches it).
3. If this camera's floor isn't set up yet, *Calibrate → Floor map* opens a guided setup: put four
   pieces of tape on the floor, type their measurements from the back-left corner, and click each
   one in the camera image.

Pose tracking runs in the browser (MediaPipe Pose Landmarker). It finds your feet and which way your
shoulders face, so the camera does not need to see your whole body, only your feet and shoulders.
Recipes, voice text commands and inventory work as in the simulator and stay in this browser.
For best results mount the camera high, looking down across the floor you stand on.

## Launch the workbench locally

Install Python 3.11+ and Node.js 22.12+ with npm. From the checkout, run:

```bash
python3 run.py
```

The launcher installs the dependencies on the first run, builds the dashboard,
and serves it and the backend together. Open **http://127.0.0.1:8765/?live=1**.
Press Ctrl+C in the terminal to stop both. On Windows, use `py run.py`.
For a real camera and an exported floor map, run:

```bash
python3 run.py --camera 0 --config ./kitchen-config.json
```

Use `--port` to choose a different local port. The recipe and current step are
saved in the same SQLite file as inventory (`backend/inventory.sqlite3` by default).

After a restart, return to the same dashboard address and choose **Open projector
window** in **04 Projection**. Your saved cabinet, corners, and playback mode will
be ready. Move the window to the projector display and enter fullscreen again.
If the dashboard address changes, import your kitchen config from the old address
to bring across the saved corner mappings.

## Scan the counter with Gemini

Copy `.env.example` to `.env` and set `GEMINI_API_KEY` from
[Google AI Studio](https://aistudio.google.com/apikey). Run `python3 run.py` and open
**http://127.0.0.1:8765/counter**. The API key stays on the backend. The default model
is `gemini-4-hydrogen`, configurable through `GEMINI_MODEL`.

Start your webcam, enable voice, place the ingredients on the counter and say
**scan the counter**. The existing workbench camera is reused if the launcher was
started with `--camera`. You can also select **Scan counter** or scan a saved photo.
Each scan submits one JPEG to Gemini, shows the labelled boxes on the same photo
and orders identified ingredients by their first matching recipe step.

### Spatial handoff for projection

`POST /api/counter/scan` accepts a JPEG and returns a scan ID, original image width
and height, model, recipe title and a list of detected objects. Each object has its
own ID, label, ingredient, identification status, `box_2d` and `first_recipe_step`.
`box_2d` is `[y_min, x_min, y_max, x_max]` in coordinates normalized to 0–1000.
`GET /api/counter/latest` exposes the latest successful detection result in memory.
A new scan clears the previous result while it is processing.

### Implementation stages

1. **Counter recognition — implemented.** Capture a single image on demand, detect
   and label the visible items, validate their bounding boxes and expose the result
   to the projection service. The simulated integration tests pass. Live recognition
   accuracy still needs verification with a Gemini API key and real counter photos.
2. **Recipe preparation layout — partially implemented.** Counter Scan currently
   displays ingredients in first-use order. Add explicit preparation groups to the
   recipe, such as dry and wet ingredients in a baking recipe. The recipe service
   should assign each group to a physical counter zone, laid out left to right in
   preparation order. Leave unclear or unmatched items unassigned for review. Verify
   that a sample baking recipe produces the expected dry and wet zones.
3. **Counter projection — planned.** Establish a counter coordinate system in
   physical dimensions and calibrate the projector to the counter surface. Estimate
   the image-to-counter homography from visible fixed reference points in each
   submitted photo so a cabinet-mounted camera can swing between scans. Map the
   normalized boxes to image pixels, then counter coordinates and finally projector
   pixels. Draw labels, approximate outlines, destination zones and move arrows.
   Tall items introduce perspective error on the counter plane, so place instructions
   beside their approximate footprints. Tie the projection to the scan ID and refresh
   with a new photo after items move. Verify projected positions against physical
   reference points with the cabinet door at different angles before using them to
   direct placement.

## Calibrate a fixed projector

1. Extend your desktop onto the projector. In *08 Kitchen → Projector*, leave
   **Mount type** set to **Fixed**, set the projector's native resolution, and use the
   same display resolution on the computer.
2. In *04 Projection → Projector output*, open the projector window, move it onto the
   projector display, then choose **Enter fullscreen** in that window.
3. Pick a cabinet and choose **Edit mapping** above the projector raster, or
   **Edit corners** in the Projector output panel. Drag the grid or its corners to fit
   the cabinet. Use Tab / Shift+Tab to select corners, the arrow keys to move by one
   projector pixel, and Shift+arrow keys to move by ten. Pointer edits save on release
   and keyboard edits save immediately. Use **Next cabinet** or N / Shift+N to move
   between cabinets, including when the raster is maximized.
4. Choose **Project recipe**. Select one mapped cabinet or enable **Follow cabinet
   selection during playback** to switch between mapped cabinets without moving the
   projector. **Blackout** clears the image while leaving the projector window open.
5. Use **Previous**, **Repeat**, and **Next** in the **Recipe** panel, or pick an
   instruction from the list. In LIVE mode, all connected dashboards and their
   projector windows follow the backend's current step.

The kitchen config saves manual corners per cabinet and raster resolution. Export
it in *09 Calibrate → File* to keep a copy of the layout for that projector placement.
If the projector moves, calibrate each destination again.

### Voice animations

In **04 Projection**, use the animation buttons to preview the mapped cabinet
faces. **Trace individual** traces each cabinet's own outline. **Trace groups**
follows connected outer outlines. Both give each edge equal trace time.
**Play wave** sweeps a band across the faces, and **Play ripple** expands concentric
rings from the center, clearing the mapped faces behind the final ring.
**Wave + hold** and **Ripple + hold** illuminate the mapped faces for three seconds
before wiping the color away with the respective wave or ripple geometry.

In **05 Voice**, try **Trace individual cabinets**, **Trace cabinet groups**,
**Play a wave on cabinet U2**, or **Play a ripple and hold**. A successful lookup
such as **Where is the cumin?** traces its cabinet. Recipe ingredient-location
questions trace the cabinets containing the ingredients.

The 3D twin previews effects immediately. For a fixed projector, map the corners
of each face you want to include. For traces that land on physical edges, place
calibration corners on those edges. The animation plays over the recipe in
**Project recipe** mode and over a black raster in **Blackout** mode. The raster
remains black after the animation ends.

Add effects in `src/animation/effects.ts`. A `surface` effect prepares from
the resolved front geometry and draws in local metres. A `canvas` effect draws
one 2D frame, which the renderers split across the selected faces. New cabinets
join the cabinet group automatically. For another kind of planar surface,
provide its geometry in `src/animation/surfaces.ts` and register projectable
surfaces with the calibration controls. The geometry uses kitchen coordinates
so a future renderer can use the same targets and clock for
perspective-dependent effects.

## Cook from your own recipe

In **04 Projection → Recipe**, choose **New recipe**, **Edit recipe**, or
**Import JSON**. Save the draft to load it into the projector. A new or imported
recipe starts on its first step. Editing the active recipe keeps the current
step where possible. The LIVE server stores one active recipe and its progress.
Simulation keeps changes for the current simulation session.

Recipe JSON needs a `title` and an ordered `steps` array. Each step needs an
`instruction` and may include `ingredients` and `durationS`:

```json
{
  "title": "Tea",
  "steps": [
    {"instruction": "Bring the water to a boil."},
    {"instruction": "Steep the tea for three minutes.", "ingredients": [{"name": "Tea", "amount": "1 bag"}], "durationS": 180}
  ]
}
```

**Read aloud** speaks the current instruction. **Speak on step change** enables
automatic reading for that browser tab, and **Repeat** reads the instruction
again. Speech uses the browser's available voices and plays through the device
running the dashboard.

## Architecture

```
src/
  contracts/   typed data contracts shared by everything (frames, events, config, protocol)
  spatial/     pure geometry: camera model, homography, surfaces, proximity, selection, optics
  sim/         simulator: person kinematics, synthetic detector, α-β tracker, SimulationProvider
  providers/   HardwareProvider (WebSocket) + client-side derivation for partial frames
  inventory/   InventoryRepository (local / HTTP) and stock status
  voice/       intent grammar
  state/       zustand store, telemetry ring buffer, provider runtime
  ui/          React: layout, 3D twin (react-three-fiber), panels, canvases
```

- The simulation is **causal, not random**. Body motion is seen through the camera
  model, which produces the bbox and confidence. The tracker estimates the floor position
  through the operator's homography, which drives proximity, selection, mount slew,
  footprint, pixel density and illuminance. Hue brightness changes ambient lux, and with
  it the projection contrast. Noise is smooth and seeded. Faults (camera, inference
  overload, projector, Hue) enter at the same points real ones would.
- **Kitchen geometry is placeholder** (`src/config/defaultKitchen.ts`). Enter the real
  measurements in *08 Kitchen*. Then calibrate in *09 Calibrate* (floor markers, per-door warp), or
  import a JSON file. Config and inventory persist in the browser's localStorage.
- Backend contract (FastAPI, WebSocket telemetry, MJPEG, SQLite inventory replacing
  Airtable): [docs/backend-integration.md](docs/backend-integration.md),
  [backend/schema.sql](backend/schema.sql).
