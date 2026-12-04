# E2E / visual verification scripts

Empty for now.

The scripts that used to live here (`verify3.js`, `track-harness.js`, `case-d-novt.js`)
all drove the real-API scroll story at `/?story=true`. That page was removed after the
Pit Wall redesign took over `/`, so they were deleted with it rather than rewritten.

The Pit Wall (`/`) and the offline mock story (`/?mock=true`) are currently checked by
hand-run Playwright MCP sessions at 390x844 and 1280x800, as `CLAUDE.md` requires. A
script added here should follow the old convention: export a single
`async (page) => { ... }` and run it through the Playwright MCP `run_code` tool (there is
no test runner wired up), with the dev server started first:

    npm run dev        # http://localhost:5173
