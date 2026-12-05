# Fixes to pages-final.json from the audience check (Dec 4, 2026)

Backup: _drafts/site-keywords/pages-final.pre-fix.json. Dry run after the fixes: applied 60 skipped 0. build.py compiles with all edits applied, and the T and VT lines pass `node --check`. Every changed entry carries a `[fixer: ...]` note in its `why`.

Audience item 3 (Kreyòl strings) was not touched. It belongs to the Kreyòl team.

## Changes (edit # is the 0 based index used in audience.md)

| # | Page | Fix |
|---|------|-----|
| 30 | prayer | FAQ: "prays over every request by name" became "prays over the requests we receive each week". Private requests now say "only our pastor and one church leader will see it". Added to the anonymous answer: "We pray for your request even without a name." |
| 29 | prayer | The existing lead line also said "lifts up every request by name each week". I extended `old` to the full sentence, so the new text reads "Our prayer team prays over the requests we receive each week." It is still unique in the file. |
| 8 | prayer | Description: "private for the pastor only" became "private for the pastor and one leader. We pray weekly." (153 characters) |
| 45 | bible | FAQ answer: "reach out soon" became "reach out within a few days to set a time that works for you." The How it works list on the same page already says "Someone from our church reaches out within a few days." The question stays the same. |
| 35 | ministries | "Teens have Pathfinders" became "Pathfinders is for ages 10 and up, and teens also have their own youth gatherings." This matches the site's own line, "Pathfinders for ages 10 and up". |
| 16 | pastoral | Title: "Free Pastoral Care, Prayer and Visits in Alvarado, TX" (53 characters). "Counseling" no longer comes first. |
| 40 | pastoral | Restored the warm opening, and the text now leads with prayer, visits and pastoral support. Added "This is spiritual care, not licensed counseling." This matches the page's Good to know section, "spiritual care, not therapy... not a licensed mental health counselor". |
| 15 | give | Title: "Give Tithe and Offerings Online \| Alvarado, TX" (46 characters) |
| 23 | visit | Shorter sub that links Saturday to Sabbath: "We can’t wait to meet you. Saturday is our Sabbath: Sabbath School starts at 10:00 AM and Divine Service at 11:30 AM at 205 E Carver St, in Kreyòl, French and English. Here is what to know so you can walk in relaxed." |
| 33 | beliefs | "the seventh day Sabbath" became "the Sabbath, the seventh day of the week". This avoids both the unhyphenated form and a hyphen in prose. |

## Flags for leadership
- The prayer form checkbox still reads "Keep my request private (pastor only)". This is existing site copy that no edit touches. Private requests also reach one designated leader, and the privacy policy says "pastor and designated church leaders". Change the label to match, or confirm the wording.
- The pastoral description in build.py, which no edit touches, still says "spiritual counseling". It is accurate, but leadership may want "spiritual care" to stay consistent.

## For the Kreyòl team: edits whose English string has a Kreyòl (`kr`) counterpart
T and VT have only `en` and `kr`. There are no French strings. The new English text in each edit:

- #22 T.heroSub: "A Haitian Seventh-day Adventist church family in Alvarado, Texas. We worship in Kreyòl, French and English, and visitors are always welcome."
- #23 VT.h1: "Join us for Saturday worship in Alvarado, Texas"
- #23 VT.sub (changed in this fix): "We can’t wait to meet you. Saturday is our Sabbath: Sabbath School starts at 10:00 AM and Divine Service at 11:30 AM at 205 E Carver St, in Kreyòl, French and English. Here is what to know so you can walk in relaxed."
- #24 VT.areaD: "Our church is in Alvarado, in Johnson County. If you live in Burleson, Joshua, Keene, Cleburne, Mansfield, Arlington or Fort Worth and you are looking for a Haitian Seventh-day Adventist church in the Dallas Fort Worth area, come worship with us."
- #25 VT.faqs (two new items): "What time is Saturday worship?" / "Sabbath School starts at 10:00 AM and Divine Service at 11:30 AM every Saturday at 205 E Carver St, Alvarado, Texas 76009." and "Do you meet during the week?" / "Yes. We pray together on Zoom every Tuesday and Wednesday at 7:30 PM Central. The meeting ID is 818 9375 1524 and the passcode is 123."
- #26 T.aboutTitle: "A Haitian family of faith in Alvarado, Texas"
- #28 T.prayerTitle: "Send us your prayer request"
- #31 T.visitTitle: "Contact Shekinah SDA Church in Alvarado"
- #36 T.minTitle: "Ministries for kids, youth and adults"

The following edits add hard coded English with no T key, so Kreyòl readers will see English: #27, #29, #30, #32 to #35, and #37 to #46.
