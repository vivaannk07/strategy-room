# Strategy Room

**Live demo:** https://strategy-room-theta.vercel.app

Backend runs on Render's free tier and is kept awake by a pinger; if the first request is slow, wait about a minute.

## What it is

Strategy Room lets you pick a real past Formula 1 race, change one driver's pit stops (which
laps they stop on and which tyre compound they fit), and see how that strategy would have
played out. The result is compared against the model's own replay of what the driver really
did, so the difference you see comes from your change and not from the model's general error.

## How it works

1. Pick a race. The Pit Wall shows the classification, the driver's real stops and the
   neutralised laps (safety car, VSC, red flag) from that race.
2. Pick a driver and edit their stops on the strategy editor: add, move or remove stops and
   choose a compound for each.
3. RUN 500 SIMS sends the strategy to the backend, which re-simulates the race lap by lap.
   It runs 500 paired Monte Carlo runs: each run of your strategy shares its random draws
   with a run of the model's replay of the driver's real strategy, so the two sides differ
   only by the strategy.
4. The verdict comes from the win share: the share of paired runs where your strategy was
   faster, plus half the ties. It reads CLEARLY FASTER, LEANS FASTER, TOSS-UP, LEANS SLOWER
   or CLEARLY SLOWER. It is SAME AS THE REPLAY when no run was faster and none slower (the
   real stops unchanged, or a change that cost nothing), and a TOSS-UP whatever the share
   when the median is 0.0s and P10/P90 sit within ±0.5s. The panel also shows the median
   time difference, the finishing-position spread, a lap time trace and a track-position
   chart.

What goes into a run:

- **Tyre wear** is measured per driver per race from that driver's own lap times, not from a
  generic table. When a driver has too few clean laps, it falls back to their team-mate, then
  the field, then a generic table.
- **Safety cars** are replayed from the real race (detected from lap data), not drawn at
  random.
- **Pit loss** for each stop is sampled from the race's own recorded pit stop durations.
- **Pace noise** per run and per lap is scaled from the driver's own fit residuals.
- Finishing positions are anchored to the real classification.

Full details: `simulation-logic.md`, `degradation-model.md`, `api-contract.md`,
`data-model.md`.

## Stack

- Frontend: React, Vite, Tailwind CSS v4, Framer Motion, Recharts
- Backend: FastAPI (Python 3.13), psycopg 3 with a connection pool
- Database: PostgreSQL, used as a local cache of race data
- Data: [Jolpica API](https://api.jolpi.ca/ergast/f1) (successor to Ergast, no key needed)

## Run locally

### Configuration

Copy `.env.example` to `.env` at the project root. The backend reads it from there
(`backend/app/config.py`), so the API and the scripts share one file.

| Variable | Used by | Meaning |
|---|---|---|
| `DATABASE_URL` | backend | Postgres connection string. Required. |
| `CORS_ORIGINS` | backend | Extra allowed origins, comma-separated. The localhost dev and preview ports are always allowed. |
| `ALLOW_LIVE_INGEST` | backend | `false` by default. When off, an uncached race returns 404 and you fill the cache with `scripts/ingest_race.py`. |
| `JOLPICA_API_BASE` | backend | Optional, defaults to `https://api.jolpi.ca/ergast/f1`. |
| `VITE_API_BASE_URL` | frontend | API base URL, default `http://localhost:8000/api`. Set in the shell or `frontend/.env` at build time. |

### Backend

From `backend/` (commands shown for Windows; on macOS/Linux use `.venv/bin/python`):

```
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt
```

Create the schema. On a new database `schema.sql` is enough; it already includes what the
migrations add. The files in `migrations/` are for a database created from an older
schema, and are idempotent.

```
psql "$DATABASE_URL" -f schema.sql
psql "$DATABASE_URL" -f migrations/001_pace_model_tables.sql
psql "$DATABASE_URL" -f migrations/002_green_reference_pace.sql
```

Note that `schema.sql` drops and recreates the tables, so do not run it against a database
whose cache you want to keep.

Ingest races (season, round) and fit their pace models:

```
./.venv/Scripts/python.exe -m scripts.ingest_race 2024 16
./.venv/Scripts/python.exe -m scripts.fit_pace_model --all
```

`ingest_race` also fits the race it ingests. Run `fit_pace_model --all` after ingesting a
batch, because the wet-race check compares each race against other races at the same
circuit.

Start the API:

```
./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8000
```

It serves `http://localhost:8000/api`, with a health check at `/health`.

### Frontend

From `frontend/`:

```
npm install
npm run dev
```

Vite serves on port 5173. `?mock=true` loads an offline scroll story with built-in data and
no API calls.

## Deployment notes

Backend host:

- Python 3.13.3 (pinned in `backend/.python-version`; verified on 3.13).
- Start command, run from `backend/`:
  `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- `DATABASE_URL`: any Postgres, for example Neon. A pooled URL is fine; the API retries a
  query once on a fresh connection if the connection was dropped.
- `CORS_ORIGINS`: the deployed frontend origin.
- `ALLOW_LIVE_INGEST=false`. Fill the database with the ingest scripts instead of letting
  requests fetch from Jolpica.

Frontend: build with `VITE_API_BASE_URL` set to the API's `/api` URL, then serve `dist/`.

```
VITE_API_BASE_URL=https://your-api.example/api npm run build
```

Limits built into the API:

- Request bodies over 32 KB get a 413.
- `num_simulations` must be between 1 and 1000 (default 500).
- The race list and race detail are cached in-process for 15 minutes. A refit done by a
  script shows up after that or after an API restart.

## Accuracy

From `backend/backtest_final.txt` (MODEL_VERSION 6, run with `scripts/backtest.py`).
Protocol: for every classified finisher with a recorded race time, the driver's real stop
laps are replayed (every stint on medium, 500 runs) and the simulated median is compared
with their real finish time. D = simulated median minus real time, so negative means the
model was faster than reality. Coverage is the share of drivers whose real time fell inside
the simulated P10-P90 range.

| Set | Drivers | Mean \|D\| (s) | Mean D (s) | In P10-P90 | Median \|D\| (s) |
|---|---|---|---|---|---|
| All dry races (28) | 507 | 9.8 | -5.3 | 81% | 6.2 |
| Dry, excluding red-flag races (26) | 471 | 9.9 | -5.4 | 82% | 6.3 |
| Dry, excluding hand-corrected Mexico 2026 (27) | 490 | 9.8 | -5.3 | 82% | 6.2 |

Selected races:

| Race | Drivers | Mean \|D\| (s) | Mean D (s) | In P10-P90 | Median \|D\| (s) |
|---|---|---|---|---|---|
| 2023 Japanese GP | 15 | 5.2 | -4.2 | 93% | 2.4 |
| 2024 Italian GP | 19 | 7.8 | -1.0 | 89% | 5.5 |
| 2026 Mexico City GP | 17 | 9.3 | -6.4 | 47% | 6.7 |
| 2026 Hungarian GP | 19 | 27.0 | -27.0 | 32% | 25.5 |

Two cached races were refused with a 409 as wet/mixed and are not in the backtest: 2024
British GP and 2023 Dutch GP.

## Honest limits

- **Tyre compound is user input.** Jolpica publishes no compound data, so the model never
  knows which compound a driver really ran. The replay of the real strategy runs every stint
  on medium, and the compound you pick only scales the degradation measured from that
  driver's laps.
- **Wet and mixed races are refused** with a 409. The tyre model only covers dry running.
  A race that was wet from start to finish is only caught when a dry race at the same
  circuit is cached to compare against; otherwise it will still be simulated.
- **The model runs fast on average**: a mean D of -5.3 s across all dry races. The paired
  verdict compares your strategy against the model's replay rather than the real result,
  which cancels most of this, but the "vs real race" line does not.
- **Mexico City 2026 is not a blind test.** Its safety-car laps (59-63) were corrected by
  hand, and its P10-P90 range is too narrow: only 47% of real times fell inside it.
- **Red flags are not simulated lap by lap.** Only the running order survives a red flag; it
  is handed over at the end of the neutralised block, and a stop on the red-flag lap or the
  lap before is free.
- **Cold starts.** On a free host the first request can take up to a minute while the
  server wakes up. The Pit Wall shows a notice while it waits.

## v2 ideas

- A learned correction for the bias, so the simulated times are not systematically fast.
- Simulating wet and mixed races instead of refusing them.

## Credits

Built with AI assistance (Claude Code) and independently verified: the backtest above, the
position invariant checks in `backend/check_positions.txt` (0 violations on checks a-c,
across 559 drivers and 5447 simulations), and an independent review.
