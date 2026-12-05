# Writer check: pages-edits.json (Dec 4, 2026)

Independent checker. Source of truth: _build/index.src.html, _build/build.py, guides/guides.json, guides/guides.js, _build/hope_page.py, 7-days-of-hope/index.html, plus research/pages.md and local.md.

**Verdict: PASS with revisions.** 60 proposed: 57 accepted, 3 revised, 0 rejected. Final list: packages/pages-final.json (60 edits).

Python check: every old occurs exactly once in its file, all 60 apply in order with no overlap, and build.py, events_page.py, hope_page.py parse (ast) and guides.json loads after the edits.

## Revised
| # | Page | Problem | Fix |
|---|---|---|---|
| 5 | ministries description | Straight apostrophe in "women's" closed the single quoted Python string, so build.py would not run | Curly apostrophe "women’s" (152 characters) |
| 30 | prayer FAQ | "Tick" is British usage | "Check" |
| 45 | bible study FAQ | "within a few days" is not stated anywhere; the Bible study confirmation says "will reach out soon" | "Someone from our church family will reach out soon." |

## Accepted (fact checks)
- Titles all 46 to 59 characters; descriptions 127 to 154 characters (events DESC is two joined strings, 154).
- Service times, address 205 E Carver St, phone (888) 219-3842, Zoom Tue and Wed 7:30 PM with ID 818 9375 1524 and passcode 123, Pastor Marc Vilmeus: all already on the site.
- Ministries: Children's Ministry, Youth & Pathfinders, Women's Ministry, Music & Choir, Community Services are in the ministries list; Adventurers is in home connectText. Pathfinders is site stated, but pages.md asks leadership to confirm it meets now before a Pathfinders title; the description and intro only repeat existing site text.
- Prayer: "by name each week", "Keep my request private (pastor only)", anonymous option, #zoom-prayer anchor on contact, /7-days-of-hope/ and /guides/daily-peace/ exist.
- Bible study: free, no pressure, Kreyòl/French/English, in person, phone or video call: all on the page. /kreyol/ and /guides/ exist.
- Beliefs blog slugs (Saturday, eat, death, hell) all exist. Hope page verses are King James Version, so "with KJV verses" is true.
- Guide static slots repeat guides.json title, subtitle and summary; guides.js overwrites the slot.
- Edit 24 removes the unverified "families drive in from" claim; no edit says the church is in another town.
- Handlers goPastoral, goVisit, goResources, goContactPage exist; visitTitle is used only on the contact H1.
- No dashes or hyphens in prose except "Seventh-day" (phone number and URLs only). No keyword stuffing found.

## Doctrine (needs pastor review before publish)
Edits 33 and 34 (beliefs short answer and five FAQ answers) are faithful to the Fundamental Beliefs: Trinity, salvation by grace through faith, seventh day Sabbath sunset to sunset, body as temple, death as sleep until the resurrection at Jesus' return, final destruction of the lost rather than eternal torment. Plain and accurate; still require pastoral sign off.

## Reminders
Locked pages (home, visit, about, contact, prayer) stay scheduled for Dec 16 (row 62). Edits 22 to 36 marked English only: Kreyòl team to mirror later with a fluent reviewer.
