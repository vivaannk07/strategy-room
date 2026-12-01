# Pit Wall redesign — design spec

Source of truth for the new Strategy Room UI. The two mockup files next to this one
(`Main.dc.html` = desktop, `Phone.dc.html` = phone 390×844) show the exact look: copy
colours, sizes, spacing and copy from their inline styles. They use a design-tool
template syntax (`<x-dc>`, `<sc-for>`, `{{…}}`, `renderVals()`) — read them as markup
reference only; do not ship or import them.

Sample numbers in the mockups (sim delta, P10/P90, distribution %, fitted degradation,
car dots, green/yellow lap cells) are placeholders. Real values come from the API.

## Layout

One screen, no scroll story. Short intro animation (later batch) then this page.

**Desktop (≥ 1024px):** header bar, then a 3-column row separated by 1px `#22262D` gaps:
1. **Left — Timing tower** (260–320px): classification of the selected race; click a row
   to select the driver.
2. **Centre — flexible:** Strategy panel (driver heading, lap ruler, Actual / Your call
   stint bars, multi-stop editor) → Lap time trace → [Track map | Race control] row →
   Lap timing grid.
3. **Right — Sim output** (300–380px): Δ vs actual, P10/P90, Finish / Race time / SC runs /
   Tyre model tier tiles, finish-position distribution bars, Engineer's read, Tyre model
   readout, Position-by-lap mini chart.

**Phone (< 768px):** header (wordmark + RUN button), one-line session strip, then a bottom
tab bar with three tabs — **Timing** (tower), **Strategy** (driver card, stint bars,
stop editor, sim summary), **Trace** (charts, track map, race control, timing grid).
Same content as desktop, regrouped. Tab bar respects `env(safe-area-inset-bottom)`.
Tablet (768–1023): tower + centre side by side, sim output wraps below.

## Tokens

| Token | Value | Use |
|---|---|---|
| bg | `#0A0B0D` | page |
| panel | `#0D0F12` | panels |
| panel-2 | `#111317` | rows, tiles, editor rows |
| control | `#181B20` | stepper buttons |
| line | `#22262D` | 1px dividers / panel gaps |
| line-2 | `#2C3038` | button borders |
| text | `#ECEEF1` | primary |
| text-2 | `#C9CDD3` | secondary numbers |
| muted | `#9AA0A8` | labels (passes 4.5:1 on panel) |
| accent | `#FF3B30` | brand mark, RUN button, "Your call", your-call lines |
| accent-text | `#FF6B61` | red text on dark (add stop, DNF) |
| purple | `#B98CFF` | best / fastest / S1 |
| green | `#3DDC84` | faster delta, dry status, S2 |
| yellow | `#FFD60A` | sample badge, S3, medium tyre |
| tyre-soft | `#FF4D4D` | |
| tyre-medium | `#FFD60A` | |
| tyre-hard | `#F2F2F2` | |
| selected row | bg `#2A1214` + inset 3px `#FF3B30` left bar | |

Team colours (tower bars, map dots): Ferrari `#E8002D`, McLaren `#FF8000`, Red Bull
`#3671C6`, Mercedes `#27F4D2`, Aston Martin `#229971`, Alpine `#FF87BC`, Williams
`#64C4FF`, RB `#6692FF`, Sauber `#52E252`, Haas `#B6BABD`. Key by `constructor_id`;
unknown → `#6B6F78`.

Fonts (Google Fonts): **Titillium Web** 400/600/700 for names and headings,
**JetBrains Mono** 400/500/700 with `tabular-nums` for every number, label and code.
Labels: mono, 11px (10px phone), letter-spacing .12em, uppercase, muted.

No rounded cards — square panels, hairline dividers. Tyre chips are the only circles.

## Components

- **Header:** red skewed bar + "STRATEGY ROOM"; session chips (season·round, race ·
  circuit, total laps, conditions); "Change race" button; red "RUN 500 SIMS ▸" button.
  Conditions chip: green "DRY · SIMULATABLE", or red "WET/MIXED · CAN'T SIMULATE" after a 409.
- **Timing tower:** position, team bar (4×18px), 3-letter code, gap. Gap = `+x.xxx` from the
  winner's `actual_finish_time_seconds`; `+N LAP(S)` when laps < total; `DNF L{laps}` in
  accent-text for retirements. Rows ≥ 44px, real `<button>`s.
- **Stint bars:** lap ruler (1 … total_laps), Actual row all grey (no compound — Jolpica has
  none), Your call row coloured by the compound fitted at each stop; the opening stint is
  grey on both rows. Segment widths = laps in stint (flex-grow).
- **Multi-stop editor:** one row per stop: label, − / L{lap} / + stepper (44px), S/M/H tyre
  circles (44px; selected = 3px ring in tyre colour), delta text vs the matching actual stop,
  REMOVE button. "+ ADD STOP" row under the list. A stop can't cross its neighbours
  (min = previous stop + 1, max = next stop − 1, last stop ≤ driver's last lap − 1). Note
  under the list: "Opening-stint compound isn't published by the data source, so it stays
  grey on both rows."
- **Sim output:** Δ vs actual median, 48px mono, green if negative, accent-text if positive;
  P10/P90 line from `p10_time_seconds`/`p90_time_seconds` minus baseline; tiles; distribution
  bars (top bar purple, rest grey) from `finish_position_distribution`; Engineer's read =
  template sentence built from the result (no LLM); tyre model block from `pace_model`
  (tier caveats per api-contract.md); position-by-lap from `lap_by_lap`.
- **Lap time trace / timing grid:** from GET `.../drivers/{id}/laps`. Grid cells: purple =
  driver's fastest lap, green = new personal best at that point, yellow = slower, grey = lap 1,
  in-laps and out-laps.
- **Track map / race control / car dots:** later batch (needs circuit geometry + race-wide laps).

## Rules carried over

All CLAUDE.md mobile-parity rules apply. No compound label on any actual stint. Keep the
existing API client (`src/lib/api.js`, `useApiResource`) and `?mock=true`.
