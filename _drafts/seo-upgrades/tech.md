# Gate 10: Technical check, SEO upgrades to 35 posts (Dec 4, 2026)

Verdict: PASS on build and rendering. 4 posts carry NEW guardrail errors (not build breaking) listed below.

## 1. Nightly build (worktree only)
- `python3 _build/build.py` with RX_MODULES pointed at local React 18.3.1 and PRERENDER_DIR in scratchpad: exit 0, "built 55 pages", podcast feed 23 episodes.
- First run without RX_MODULES failed only because the default path /tmp/claude-0/rx/node_modules does not exist (environment, not content).
- 3 KREYOL LINT notes printed (batem, sali, ki-moun-sentespri-a-ye): Kreyol study pages, unrelated to these upgrades.

## 2. Guardrails (_build/guardrails.py GR.run + add_posts.check, replace=True), after vs before
Intake-only metadata errors appear on all 35 both before and after (factcheck, featured, images, Unsplash id); ignored as not applicable to stored posts.
Fixed by the upgrade: 18 errors (short answer length on 7 posts, missing link cards on 5, keyword in first 100 words on 4, metaDesc keyword on daniel-7).
NEW errors introduced (6):
1. history-of-the-sabbath-change-saturday-to-sunday: primary keyword "history of the sabbath change from saturday to sunday" missing from new seoTitle and metaDesc.
2. haitian-epis-recipe: primary keyword "haitian epis recipe" missing from new metaDesc.
3. daniel-2-prophecy-explained: primary keyword "daniel 2 prophecy explained" missing from new metaDesc.
4. does-hell-burn-forever-what-the-bible-says: "## The short answer" first paragraph is now 97 words (limit 40 to 80).
5. what-happens-when-you-die-bible: duplicate overlap warning moved 5% to 6% (warning only).
Remaining pre-existing: 12 posts lack keywords list, 6 still under 2 link cards, 4 primary keyword not in title.

## 3. Browser (Playwright, Chromium, 390x844, external requests aborted)
Pages: what-do-seventh-day-adventists-eat, daniel-7-explained, clean-and-unclean-foods-in-the-bible, eight-laws-of-health, did-constantine-change-the-bible, diri-djon-djon-recipe, does-hell-burn-forever-what-the-bible-says, history-of-the-sabbath-change-saturday-to-sunday.
All 8: no page JS errors; new opening paragraph from after.json visible; "Questions people ask" renders as h2 with 4 to 5 question headings, each with an answer paragraph; no visible undefined/null/##/[[ ]]; no horizontal scroll at 390px. Post pages are static SSR; no unpkg React or Babel request was made.
Built HTML, all 35 posts: <title> and meta description equal after.json seoTitle/metaDesc; FAQPage and BlogPosting JSON-LD present and parse as valid JSON (diri-djon-djon also has Recipe).

## 4. Cleanup
Worktree removed with `git worktree remove --force`. /home/claude/shekinahchurch untouched.
