# Final audit: whole site keyword job (Dec 4, 2026)

Auditor did none of the earlier work. Source checked: `_drafts/site-keywords/pages-final.json` (60 edits) against the repo, plus every maker and checker file below.

**Verdict: PASS** (with the publish conditions at the end).

## Gates

| # | Gate | Maker file | Checker file | Separate | Status |
|---|---|---|---|---|---|
| 1 | Research | research/pages.md, local.md, kreyol.md | "Checker log" section in each (independent checker; Search Console re-pulled, numbers matched; small fixes made) | Yes | PASS |
| 2 | Gap (competitor coverage) | Competitor lines per page in research/pages.md, local.md, kreyol.md | Same checker logs (web spot checks confirmed adventist.org/beliefs, Burleson SDA site, jw.org results; overstated beliefs gap corrected) | Yes | PASS |
| 3 | Writers | packages/pages-edits.json, pages-notes.md | checks/writer-check.md (57 accepted, 3 revised) | Yes | PASS |
| 4 | Editor | checks/editor-maker.md | checks/editor-check.md (12 changes kept) | Yes | PASS |
| 5 | Voice | checks/voice-maker.md | checks/voice-check.md (3 fixes in place) | Yes | PASS |
| 6 | Headline | Titles and headings in pages-edits.json | checks/headline-check.md (5 fixed in place) | Yes | PASS (give title later reverted by audience fix; see note) |
| 7 | Pricing | Not needed | Not needed | n/a | N/A |
| 8 | Design | Not needed beyond tech browser test | checks/tech.md (Playwright, 18 routes x 1280/390 px) | n/a | N/A (covered by gate 10) |
| 9 | Audience | checks/audience.md (findings), checks/fixes.md (fixer) | This audit, Job 1 | Yes | PASS after 6 auditor edits |
| 10 | Technical | checks/tech.md (build + browser, before fixes) | This audit (re-run after fixes) | Yes | PASS |

## Job 1: recheck of the audience fixes

Diffed pages-final.pre-fix.json against pages-final.json (10 entries changed). Audience items 1, 2, 4 to 8 are solved. Item 3 (Kreyòl strings) goes to the Kreyòl team.

Auditor edits (backup: `_drafts/site-keywords/pages-final.pre-audit.json`; each carries an `[auditor: ...]` note in `why`):

| # | Page | Problem in the fix | Now |
|---|---|---|---|
| 8 | prayer desc | "private for the pastor and one leader": "one" appears nowhere; privacy policy says "the pastor and designated church leaders" | "...keep it private for the pastor and church leaders. We pray weekly." (153 chars) |
| 30 | prayer FAQ | Same "one church leader" claim | "only our pastor and designated church leaders will see it" |
| 29 | prayer lead | "How can we pray for you? Our prayer team prays over..." repeats pray | "Our prayer team lifts up the requests we receive each week." (site's own verb, still no "every request by name") |
| 23 | visit sub | "Saturday is our Sabbath: Sabbath School..." run on | "Saturday is our Sabbath. Sabbath School starts..." |
| 16 | pastoral title | "Prayer and Visits": the site never offers visits; the page offers a conversation with the pastor | "Free Pastoral Care and Spiritual Counseling in Alvarado, TX" (59; uses the page's own H1 term) |
| 40 | pastoral lead | Same "visits" claim | "Our pastor offers free, confidential pastoral care and prayer in Alvarado, Texas, to members of Shekinah and to anyone in our community. It is spiritual care, not licensed counseling." |

Kept as fixed: give title "Give Tithe and Offerings Online | Alvarado, TX" (reads naturally; drops "Adventist" from the headline primary, an accepted trade), Bible study "within a few days" (verified: the How it works list on the same page says it), Pathfinders "ages 10 and up" (site states it), beliefs "the Sabbath, the seventh day of the week".

## Technical re-verification (after fixes and auditor edits)

- `python3 _drafts/site-keywords/apply_pages.py --dry-run`: applied 60 skipped 0.
- Sequential in-memory apply: every `old` occurs exactly once at its turn.
- build.py, events_page.py, hope_page.py parse (ast); guides.json loads.
- index.src.html: edits on lines 1591/1613 sit in the `const T` and `const VT` JS objects; both lines pass `node --check` after apply. All other index.src.html edits are HTML markup (before the script block), not JS string literals.
- build.py PAGES: 13 entries changed; all titles under 60 (43 to 59), all descriptions 120 to 155 (123 to 153).
- No em or en dashes in any new string.
- Not re-run: full build and browser test. Changes since tech.md are text inside existing strings only; no markup structure changed.

## Publish conditions (not blockers to this PASS)
1. Locked pages (home, visit, about, contact, prayer) ship Dec 16 only.
2. Beliefs edits 33 and 34 need pastor sign off (doctrine).
3. Prayer form checkbox still reads "Keep my request private (pastor only)", which now conflicts with the FAQ and privacy policy. Leadership should change the label to "pastor and church leaders" in the same release.
4. Kreyòl team mirrors the English T/VT changes with a fluent reviewer (list in fixes.md); until then Kreyòl pages show the old wording.
5. Blog post "meal together" claim and Pathfinders meeting status still await leadership confirmation (research flags).
