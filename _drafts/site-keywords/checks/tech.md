# Gate 10: Technical check (whole site keyword pages)

Date: 2026-12-04. Result: **PASS** (no regressions vs HEAD 7cce7ed8).

## Method
- Throwaway worktree of HEAD; copied `_drafts/site-keywords/{apply_pages.py,pages-final.json}` (untracked in main repo).
- `apply_pages.py`: applied 60, skipped 0, 65 files touched.
- `_build/build.py` (with `RX_MODULES` pointed at local React 18.3.1 and a private `PRERENDER_DIR`): exit 0, "live content not loaded, using defaults", built 55 pages, podcast feed 23 episodes.
- A second HEAD worktree was built the same way as a baseline. Both served locally; 18 routes x 1280/390 px checked with Playwright (unpkg React routed locally, all other external requests aborted).

## Results (36/36 page loads)
- Built `<title>` and meta description match the new values on all 18 routes (PAGES table, events, 7 days of hope, guides, daily peace).
- New headings and text visible on every page.
- No raw `{{` or `undefined` in visible text.
- No horizontal scroll at 390 px.
- JSON-LD: 32 blocks, all parse; same count as baseline.
- Sitemap: 85 URLs, identical URL list to HEAD.

## Pre-existing (same on HEAD baseline, not caused by this change)
1. React SPA pages log `TypeError: Cannot read properties of undefined (reading 'page')` in componentDidUpdate (support.js eval logic) and a 404 for `/{{ galBig }}` (unrendered gallery image src).
2. Build prints 3 KREYOL LINT warnings (batem related slug `pwochen-etap-ou` missing; two audio-script fragment checks).
3. Plan Your Visit "A Haitian church near you" card (new areaD text with Burleson, Joshua, Keene...) has class `m-hide`, so it is hidden on mobile by design.
4. `render.js` defaults RX_MODULES to `/tmp/claude-0/rx/node_modules`, which does not exist here; build needs `RX_MODULES` set.
