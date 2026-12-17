# Strategy Room

## What this is
A full-stack web app where a user picks a real past Formula 1 race, changes a driver's pit-stop strategy (which lap they pit, which tire compound they switch to), and sees a simulated outcome compared against what actually happened in that race.

## Tech stack
**Frontend**
- React + Vite
- Tailwind CSS
- Framer Motion (animations)
- Recharts (position/time comparison charts)

**Backend**
- FastAPI (Python)
- PostgreSQL (caches race data locally so we're not hitting the external API on every request)

**Data source**
- Jolpica API — free public F1 statistics API, actively maintained successor to Ergast. No API key required. Base URL: `https://api.jolpi.ca/ergast/f1`

## How the app works (high level)
1. User picks a past race from a list.
2. User picks a driver from that race and changes their pit strategy — lap number(s) and tire compound(s) — on a timeline UI.
3. Backend re-simulates the race lap by lap under the new strategy using tire degradation curves + a pit-stop time penalty, and runs ~500 Monte Carlo iterations (pit-loss, tyre-wear and pace-noise draws; the race's real safety cars are replayed in every run, not randomised), each paired with a run of the model's replay of the real strategy on the same draws.
4. Frontend shows the simulated result (finish time/position) against the real result, plus a lap-by-lap track-position chart comparing both.

Full simulation logic: see `simulation-logic.md`.
Tire degradation derivation (Step 0 of the sim): see `degradation-model.md`.
Full API surface: see `api-contract.md`.
Full schema: see `data-model.md`.
Screen-by-screen frontend plan: see `frontend-plan.md`.

(These live at the project root, not in a `docs/` subfolder.)

## Workflow / conventions
- Prompts are written as numbered, batched steps and run through the `claude` command in PowerShell.
- Review every change before committing — don't auto-commit.
- Commits happen manually through GitHub Desktop, not from the CLI.
- Keep responses direct — don't re-explain things already covered in this file.

## Folder structure
```
backend/
  app/            FastAPI app: main.py, routers/ (races, simulate), simulation.py, pace_model.py,
                  jolpica.py (upstream client), ingest.py + repository.py + db.py (Postgres cache)
  migrations/     SQL migrations on top of schema.sql
  scripts/        ingest_race.py, fit_pace_model.py, check_positions.py (position invariants, all races),
                  backtest.py (dry-race accuracy -> backtest_final.txt)
design/pit-wall/  DESIGN-SPEC.md + HTML mockups (Main, Phone) for the Pit Wall
frontend/
  src/pages/      PitWallPage.jsx (`/`), MockLandingPage.jsx (`?mock=true`)
  src/components/pitwall/   Pit Wall panels
  src/components/landing/   charts the Pit Wall reuses (LapPaceChart, PositionChart, RequestError)
                            + pieces the mock story uses (SceneFrame, StintBar, CircuitBackdrop,
                            TrackOutline); landing/mock/ holds the mock story's scenes
  src/components/ScrollStory.jsx   pinned/crossfade scroll engine (mock story only)
  src/lib/        api.js, useApiResource.js, useMedia.js, raceData.js (+ raceData.check.js),
                  mockRaceData.js
  src/data/       circuitOutlines.js (generated, Pit Wall track map), circuits.js (mock art)
  tools/          build-circuit-outlines.mjs, regenerates src/data/circuitOutlines.js
tests/e2e/        empty; see its README
```

## Current status
Backend implemented through the simulation endpoints, plus a read-only per-driver laps route (see `api-contract.md`). Simulations are deterministic (seed derived from the request) and return a `paired` comparison against the model's replay of the real stops. Red flags are detected at load time (field median > 3× green reference pace, no stored column): only the running order survives, handed over at the end of the neutralised block around the flag, and a stop on the red-flag lap or the lap before is free (simulation-logic.md Step 5b). Race detail exposes `red_flag_laps` and `free_change_laps`; the UI uses them to seed the free tyre change into a driver's strategy, mark red-flag laps on the trace, timing grid and race control, and caveat the sim output. Race list and detail carry `conditions` and `simulatable`; each driver and the simulate response carry `finish_status`. Run i of the strategy and run i of the control share every random draw (true pairing). Race list, race detail and the simulation baseline sit in a 15-minute in-process cache (`repository.py`), cleared by an in-process ingest or refit; DB reads retry once on a dropped connection (`db.run`).

Frontend: Vite + Tailwind v4 + Framer Motion, no router. `/` is the **Pit Wall** (`src/pages/PitWallPage.jsx`, components in `src/components/pitwall/`, spec in `design/pit-wall/DESIGN-SPEC.md`): responsive shell (desktop 3-column, tablet 2-column, phone Timing/Strategy/Trace tabs), header with the conditions chip, race picker, classification tower, and multi-stop strategy editor. RUN 500 SIMS calls `POST /api/simulate`, and `SimOutput.jsx` shows the result (desktop right column; phone summary card on Strategy, full panel on Trace). The headline is `paired.median_seconds` vs the model's replay of the real strategy, with a verdict badge from the win share, `paired.faster_share` + half the ties (CLEARLY/LEANS FASTER, TOSS-UP, LEANS/CLEARLY SLOWER); SAME AS THE REPLAY when no run is faster and none slower, and a 0.0s median with P10/P90 within ±0.5s is a TOSS-UP whatever the share (simulation-logic.md Step 6). A smaller "vs real race" line sits under it. A result goes STALE when the race, driver or stops change, and a 409 turns the conditions chip red. Below the editor: lap time trace (actual laps in grey, the median run's "your call" laps in red, pit laps as gaps), track map (`TrackPanel.jsx`, real outlines for the 2023–24 circuits from `src/data/circuitOutlines.js`, named from race detail's `circuit_name`), race control (neutralised laps from race detail, before any run) and lap timing grid. Pure helpers live in `src/lib/raceData.js`, with the self-check `node src/lib/raceData.check.js`.

`?mock=true` mounts `src/pages/MockLandingPage.jsx`, the original scroll-scrubbed landing story (`ScrollStory.jsx` driving the scenes in `src/components/landing/mock/`), fed by `src/lib/mockRaceData.js` with no network calls, for offline dev/demos. The real-API version of that story (`?story=true`) has been removed. Screens 1–4 from `frontend-plan.md` are not built as separate screens.

## Mobile parity (applies to every change)
- Every UI change, animation, and scroll effect must feel the same on phone as on desktop. Not a reduced version, the same experience adapted to the screen.
- Test every change at two viewports using Playwright MCP: 390x844 (phone) and 1280x800 (desktop). Report results for both. A change is not done until both pass.
- Use svh/dvh instead of vh for full-height sections, so the mobile address bar doesn't cause jumps.
- Respect safe areas with env(safe-area-inset-*) where content touches screen edges.
- No hover-only interactions. Anything that works on hover must also work on tap.
- Touch targets must be at least 44x44px.
- Animate only transform, opacity, and stroke-dashoffset. No animated blur, box-shadow, or filters, because they stutter on phones.
- Respect prefers-reduced-motion: keep the content and state changes, and drop or shorten the motion.
- Text must stay readable over any background layer at 390px width. Check contrast when a background sits behind text.
- iOS Safari support for native scroll-driven animations is incomplete. Any scroll effect must still work when Framer Motion falls back to its JS path. Verify this by testing with the native ViewTimeline unavailable.
