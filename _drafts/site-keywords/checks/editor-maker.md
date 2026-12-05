# Editor maker: pages-final.json (Dec 4, 2026)

Backup: packages/pages-final.pre-editor.json. Only "new" strings were edited. 12 changes across 11 entries; the other 49 entries already read well and were left alone.

## Consistency rules applied
- Service times use the site's most common form: "Sabbath School at 10:00 AM and Divine Service at 11:30 AM" (the site uses "Divine Service" about 22 times and "Divine Worship" 5 times). The site's "10:00 AM" format was kept over AP's "10 a.m." so it matches every other page and the schema.
- Zoom prayer time reads "7:30 PM Central" in both places it appears (visit FAQ, prayer FAQ).
- Church name: "Shekinah SDA Church" only where it is the contact keyword; the full name stays on gallery; elsewhere "Shekinah" or "our church".
- AP serial comma removed where one remained.

## Changes
| # | Page | Change | Why |
|---|---|---|---|
| 1 | visit desc | "Sabbath School 10 AM and worship 11:30 AM ... what we offer kids" to "Saturday church service in Alvarado, TX: Sabbath School at 10:00 AM and Divine Service at 11:30 AM ... See what to expect." (149 chars) | Full primary keyword, same times wording as the rest of the site, drops a clumsy clause |
| 20 | gallery desc | "outreach, and fellowship" to "outreach and fellowship" (126 chars) | AP serial comma |
| 23 | visit sub | "Divine Worship" to "Divine Service"; languages split into their own sentence | Consistency; shorter sentences |
| 25 | visit FAQ | "Divine Worship" to "Divine Service"; "7:30 PM" to "7:30 PM Central" | Consistency with prayer FAQ and site |
| 33 | beliefs intro | One long sentence split in two; "look for His return" to "look forward to His return" | Grade 8 readability; meaning kept |
| 34 | beliefs FAQ | "one God, Father, Son and Holy Spirit, and we are saved" to "one God: Father, Son and Holy Spirit. We are saved" | Clearer list; shorter sentence |
| 37 | ministries | "A place for you to serve and grow." to "There is a place for you to serve and grow." | Fragment to full sentence |
| 44 | bible study intro | Removed "for free" plus "There is no cost" repetition; ends "It is free, with no pressure." | Redundancy; "free" stays in the H1 and this line |
| 45 | bible study FAQ | "Choose in person ... on the form." to "On the form, choose to meet at church in Alvarado, talk by phone or join an online video call." | Clearer order; matches intro wording |
| 48, 50 | Daily Peace summary (guides.json and static slot) | "anxiety at night, for the hours when worry" to "anxiety at night, when worry" | Removes double "for"; both copies kept identical so guides.js shows the same text |

## Checks
- JSON loads. build.py strings keep straight single quotes; the women’s curly apostrophe and HTML escapes (&#39; &quot;) untouched.
- Titles 46 to 59 chars; descriptions 126 to 154 (events DESC joined is 154).
- No dashes or hyphens in prose except "Seventh-day" (CSS, URLs and phone excluded).
- No facts, links, handlers, template tags or research keywords changed.
- Pastoral review still required for beliefs edits 33 and 34.
