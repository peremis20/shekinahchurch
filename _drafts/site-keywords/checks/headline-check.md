# Headline check: pages-final.json (Dec 4, 2026)

Checked every title, meta description, H1, H2 and H3 in the "new" strings against research/pages.md (keyword map) and research/local.md. Rules: about the reader's search, real search words, honest, title under 60, description 120 to 155, brand only on home (local titles may say "Alvarado, TX"), unique titles, no dashes except "Seventh-day".

## Fixed in place

| # | Page | Before | After | Why |
|---|---|---|---|---|
| 2 | about title | About Shekinah and Pastor Marc Vilmeus \| Alvarado, TX | Pastor Marc Vilmeus and Our Church Family \| Alvarado, TX (56) | Brand off; leads with primary "pastor marc vilmeus" |
| 13 | resources title | Free Help in Johnson County, TX: Food, Rent, Utilities | Free Community Resources in Johnson County, TX (46) | Old title missed the primary "community resources johnson county tx"; description still lists food, rent and utilities |
| 15 | give title | Give Tithe and Offerings Online \| Alvarado, TX | Give Adventist Tithe and Offerings Online \| Alvarado, TX (56) | Primary is "adventist tithe online" |
| 17 | membership title | Transfer Your Adventist Church Membership \| Alvarado, TX | Transfer Your Seventh-day Adventist Church Membership (53) | Primary is "transfer membership seventh day adventist church" |
| 41 | membership H1 | Transfer Your Adventist Church Membership | Transfer Your Seventh-day Adventist Church Membership | Same primary in the H1 |

## Passed as is
Titles 0, 4, 6, 7, 11, 16, 18, 47, 49, 53, 57 (all 46 to 59 chars, each leads with its page's primary or need). Descriptions 1, 3, 5, 8, 10, 12, 14, 19, 20, 54, 58 run 126 to 154 chars. H1s and headings 23, 26, 28, 30, 31, 34, 36, 39, 43, 45, 50 to 52, 55, 59 are plain and match the page need. All titles are unique.

## Exceptions kept (caller may overrule)
- Contact (9, 10, 31) keeps "Shekinah SDA Church": its assigned primary is the brand query "shekinah sda church address", so the brand is the reader's search.
- Gallery description (20) keeps the full church name: primary is "shekinah haitian church photos".
- Contact description (10) has the phone "(888) 219-3842"; the hyphen is part of the number, not prose. Other hyphens are URL slugs only.
- Ministries title leaves out Pathfinders until leadership confirms it meets; description and hero still name it, as the live site already does.

## Validation
JSON loads; 60 entries; every "old" occurs exactly once in its file under /home/claude/shekinahchurch; no em or en dashes; no prose hyphens except "Seventh-day".
