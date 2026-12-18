# Handoff: scripted potluck demo

## Goal

Build a hardcoded, filmable performance of the conversation below in Hey Pantry.
A person speaks their lines aloud. An operator presses a key to trigger each kitchen
response, which is a spoken line plus projected visuals on the cabinets.

The owner wants this done quickly and will remove it later. Choose the simplest thing
that looks good on camera, and keep it easy to delete.

## Decisions already made

- **Hardcode everything:** lines, dishes, ingredients, shelf positions and timings.
- **No external integrations:** no speech recognition, wake word, LLM, calendar, ordering
  or new backend endpoints. The calendar and ordering lines are only spoken.
- **No food outlines** in the pantry sweep. The sweep is only a light effect.
- **It must be easy to split off and remove.** See the next section.

Don't build a general scene engine, a tool interface for a future model, or settings UI.

## Isolation rules

1. Put all code, images and tests in `src/potluck-demo/`, including this file. Import
   images from there, not from `public/`.
2. The demo may import from the app. The app may import from the demo in only two places:
   - `src/App.tsx`: one import and one `<PotluckController />`
   - `src/ui/common/ProjectorOutput.tsx`: one import and one `<PotluckOverlay config={cfg} />`
3. Change nothing else outside the folder: no new npm dependencies, and no additions to the
   shared store, contracts, voice parser, animation registry, inventory, recipes or backend.
   If you think an exception is needed, ask the owner first.
4. Activate it only with `?demo=potluck` in the URL. Without it, both components render
   nothing, add no listeners and leave the app's behavior unchanged.
5. Don't write to localStorage directly or change the saved kitchen configuration.
6. Work on a new branch from `main`, such as `demo/potluck-script`. The demo doesn't need the
   counter-scan branch. Keep demo commits free of unrelated changes.

**To remove it:** delete `src/potluck-demo/` and the two imports and two JSX lines.

## Script

The operator presses the advance key when the person finishes each line.

| Beat | Person says | Kitchen says | Projection |
|---|---|---|---|
| 0 | | | Voice visual alone on black, moving with the person's voice |
| 1 | "Hey kitchen, you there?" | "Yes, chef! What would you like to do today?" | Existing voice visual |
| 2 | "I need to make food for a Christmas potluck. What can we make?" | "Let me take a look at what we have in stock." | Sweep across the cabinets |
| 3 | | "Depending on how much time we have, I'd recommend truffle mushroom risotto or braised beef short ribs." | Two rotating dish images, each appearing about when it's named |
| 4 | "The party is in four hours, so let's keep it simple." | "Risotto it is. Your ingredients are here." | Ribs fade out and risotto stays. Then shelves are underlined with ingredient names |
| 5 | (pause) | "You'll be out of chicken broth and shallots after this. Want me to order more? I checked your calendar, and I can schedule it to arrive after your client meeting tomorrow." | Keep beat 4's visuals |
| 6 | "Yeah, that'd be great." | | Fade to black |

## Suggested implementation

**State.** Use one small module-level zustand store in the demo folder, holding the beat and its
start time from the dashboard's `performance.now()`. Drawing should depend only on that state.
`ProjectorOutput` can be mounted in the dashboard and the projector popup at the same time,
so the overlay must never advance beats, start speech or add key listeners.

**Controller** (`PotluckController`, mounted once in `App`):
- Controls: Reset, Back and Next buttons in the dashboard strip, clicked with the mouse. (Changed by the
  owner from `PageDown`/`PageUp`/`Home` keys, which compact keyboards lack.)
- Show a small strip in the dashboard, never in the projector output, with the current beat,
  the person's next line, and a warning for any cabinet used by the demo without a mapping.
- On entering a beat, stop the previous speech and animation, then start the new ones.
  Going back and resetting must work mid-line, so cancel any pending timers.

**Speech.** Use `readAloud` and `stopReadingRecipe` from `src/state/recipeSpeech.ts`. `readAloud`
uses the browser's speech synthesis and already drives the projected voice visual. Select no
voice or a local voice, not an online one. Don't wait for speech to finish before allowing
the next beat.

**Recorded voice (added by the owner).** The strip has a Recorded / Browser voice switch, and switching
resets to beat 0. Recorded clips are in `voice/`, one per beat. The calendar line moved from beat 5 to
beat 6, after "Yeah, that'd be great", and the fade to black now follows it.

**Opening and background (changed by the owner).** Beat 0 shows only the voice visual, on black, so
the person's voice moves it before the kitchen wakes. Beat 1 starts the wave with the line. The wave leaves its grid lit, which settles to
`GRID_LEVEL` (50%) and stays, with the voice visual, until the final fade. `PotluckOverlay` therefore
draws every layer itself on an opaque canvas above the app's own.

**Ingredients (changed by the owner).** The full ingredient list, without measurements, is grouped in
`script.ts` and spread by `layout.ts` over every mapped cabinet except the risotto's and the voice
visual's. This replaces the fixed shelf cabinets in the table below. The names are plain HTML placed on
each door with a CSS transform (`Ingredients.tsx`), at one physical size on every door. The strip has a
font picker; the first entry of `FONTS` is the default.

**Bright background (added by the owner).** For a weak projector, the opening wave turns the doors
near-white and everything on them dark (`BRIGHT` in `script.ts`). The strip's Bright/Dark switch changes it
at any point; Dark is the 50% grid above. The opening and ending are black either way.

**Live mic (added by the owner).** The mic is always on in the demo, so the voice visual reacts to the
person too. It only measures level; it is muted while the kitchen talks, and it never advances beats.

**Sweep.** Call `playAnimation` from `src/animation/playback.ts` with the existing `wave` effect
and target `{ kind: 'cabinets', projectableOnly: true }`. It lasts 1.9 seconds. Replay it once
if one pass feels too short; don't add a new effect.

**Overlay** (`PotluckOverlay`, dishes and shelves):
- Follow `src/voiceviz/ProjectorVoice.tsx`, which draws a canvas per cabinet and warps it into the
  projector raster with `rasterMappingFor`, `rasterQuadHomography` and `drawMappedCanvas`.
- Mount it beside `ProjectorAnimations`, under the same mode, shutter and fixed-projector
  conditions.
- The popup has no Tailwind styles, so use inline styles or canvas. Use the canvas's
  `ownerDocument.defaultView` for `requestAnimationFrame`, as the existing code does.
- Black means no projected light. Use transparent images, bright colors and large text.
- Skip unmapped cabinets without crashing.

Use the projector's existing **Blackout** mode while performing. It hides the normal recipe but still
shows animations and voice visuals. Have the operator select it; don't switch modes in code.

## Content to hardcode

Keep all of this in one `script.ts` so it can be adjusted on set. The cabinet IDs below come
from the placeholder kitchen, and **the ingredients and shelf positions are suggestions**.
The owner needs to replace them with what is really in the cabinets.

| Use | Cabinet | Position |
|---|---|---|
| Risotto image | U2 | Centered |
| Short ribs image | U3 | Centered |
| Arborio rice, dried mushrooms | U1 | Lower shelf |
| Chicken broth, shallots | U4 | Lower shelf |
| Truffle oil, white wine | U6 | Lower shelf |

Store shelf positions as a fraction of the mapped face's height. Draw a glowing underline that
extends across the shelf, with the ingredient names just above it. Keep the risotto's cabinet
separate from the ingredient cabinets, since both are visible in beat 4.

**Images:** the owner should supply two transparent PNGs, ideally shot from directly above:
`risotto.png` and `short-ribs.png`. Until then, use simple placeholder plates in the demo folder.
Rotate them slowly in the plane of the cabinet door, about 12 seconds per turn. No 3D models.

## Useful facts

- The projector popup is opened and cabinets are mapped from **04 Projection**. Mappings are in
  localStorage **per address**, so a kitchen calibrated on port 8765 isn't calibrated on Vite's
  port 5173. Export and import the kitchen config to carry it across.
- The normal app starts in simulation. `?live=1` selects the live backend, which the demo doesn't need.
- The voice visual has its own cabinet setting in **05 Voice** and may overlap demo content.
  Choose a free cabinet there, or turn it off, when setting up.
- The 3D twin will show the sweep but not the dishes or shelves. That's fine.

## Done when

- [ ] With `npm run dev` and `/?demo=potluck`, all beats play in order from the keyboard, with
      focus in either the dashboard or the projector popup.
- [ ] One key press advances one beat while both projector views are open.
- [ ] Previous and reset work during speech and animations, with nothing left over.
- [ ] Dishes and shelf lines line up with mapped cabinets in the projector output.
- [ ] Without `?demo=potluck`, the app behaves as before.
- [ ] `npm test`, `npm run lint` and `npm run build` pass. Add a small test for next, previous and
      reset; visual snapshots aren't needed.
- [ ] Removal has been tried in a scratch copy: after deleting the folder and the four hook lines,
      the build passes and there is no source difference from the starting commit.

Before handing back, run through the whole script in a browser. Report what you checked, what
you could only check without the real projector, and which content is still a placeholder.

## Needed from the owner

None of these block the build:

1. The two dish images.
2. The real cabinet IDs, shelf heights and ingredients.
3. Projector mappings for those cabinets.
