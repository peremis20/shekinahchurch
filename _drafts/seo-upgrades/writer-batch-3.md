# Writer check, batch 3 (independent checker, Dec 4, 2026)

Compared /home/claude/seo/batch-3.json with /home/claude/seo/packages/batch-3.json, line by line. Backup before fixes: /home/claude/seo/packages/batch-3.pre-check.json.

## Overall verdict: FIX (4 small fixes applied; package now passes)

## Fixes made
1. p22: "John D. Meade of The Gospel Coalition" changed to "John D. Meade, writing for The Gospel Coalition". The TGC page says Meade is a professor at Midwestern Baptist Theological Seminary and co-director of the Text & Canon Institute, not TGC staff.
2. p22: removed ", together with their list of Old Testament books" from the Hippo and Carthage paragraph. It was true (canon XXIV) but that list includes the deuterocanonical books. In a neutral doctrine article that holds the 66 book canon, the clause added nothing and could read as approval.
3. p19: short answer says the living righteous are "changed". That word comes from 1 Corinthians 15:52, not 1 Thessalonians 4:16 to 17. Added "1 Corinthians 15:52;" to the reference. The answer is now 60 words.
4. p1: "that belief feeds much of the burnout and anxiety we carry into each weekend" was softened to "that belief can feed burnout and anxiety". The original was an unsourced general claim.

## 1. KJV quotes: PASS
Each new or changed quote was checked word for word against two sources, thiagobodruk en_kjv.json (BOM stripped) and scrollmapper KJV.json. All match: Daniel 2:35, 39, 41, 44; Matthew 24:3, 4, 36; Mark 13:33; 1 Thessalonians 4:16, 17, 18; Titus 2:13; Exodus 20:8; Deuteronomy 5:15; Genesis 2:2; Hebrews 4:3; Mark 2:27; Luke 23:54; Hebrews 11:8, 11:19; Genesis 15:5, 17:5, 22:5, 22:14; Galatians 3:7. Hebrews 11:11 (the one the maker flagged), "Through faith also Sara herself received strength to conceive seed", matches both sources. I also checked these references in context: Lev 11:13 to 19, Deut 14:4 to 20, Gen 9:4, Acts 15:29, Acts 10:14, Gen 15:18, Gen 18:12, Ex 5:7 to 8, Rev 17:12, Dan 7:24, John 5:28 to 29, Matt 24:4 to 14 (list of signs), Matt 24:27 and 1 Thess 4:15 (parousia), Romans 4:11, Revelation 1:7.

## 2. Facts and sources: PASS after fix 1
- Meade, TGC (opened): Synodicon Vetus, late ninth century; Pappus, 1601, Strasbourg ("Strasburg"); Voltaire, Philosophical Dictionary; Dan Brown, 2003. Confirmed.
- Eusebius, Life of Constantine 4.36 (New Advent, opened): "order fifty copies of the sacred Scriptures" and "on prepared parchment in a legible manner". Confirmed.
- Synod of Hippo 393 and Carthage 397 (Wikipedia, opened): the 397 council approved the Hippo list, and its New Testament list adds up to 27 books. Constantine died in AD 337. Twenty canons at Nicaea and Athanasius in 367 are standard facts.
- Clean animals: the table matches Leviticus 11 and Deuteronomy 14. Unclean birds named in Lev 11:13 to 19 include the eagle, vulture, raven, owl, heron and bat. Lev 11:22 names the locust and grasshopper, and Deut 14:5 the hart, roebuck and fallow deer. The text says plainly that clean birds are judged by their absence from the list. Turkey is native to the Americas, which is correct.
- Daniel 2: the history in the new lines (the Maccabean reading, the NABRE notes, the futurist view) is labeled as interpretation. Rev 17:12 and Dan 7:24 are cited correctly.
- Epis (Wikipedia, opened): epise and zepis, Taíno and African origins, and munsh pilon are confirmed. The Kaikki zepis entry confirms the French épice ("spice") and the alternative form epis. Table Magazine (opened) lists "2 chicken bouillon cubes". Wikipedia does not use "Haitian green seasoning", but the article never attributes that name to it, and the name is in common use.
- Soup joumou: UNESCO's Haiti page (opened) lists 2021 Joumou soup, 2024 cassava bread and 2025 Compas. Al Jazeera, dated Dec 16, 2021, says the committee "decided on Thursday", and Dec 16, 2021 was a Thursday. The Smithsonian article says "Haitian pumpkin soup". The UNESCO element page confirms the Sunday breakfast and giraumon.
- Not reopened: the FoodSafety.gov cold storage chart (the fetch was blocked by a permission timeout). The 3 to 4 days and 2 to 3 months figures for soups and stews were already in the original article and are unchanged in meaning. Recheck before apply if wanted.
- Second Coming: October 22, 1844, 1863, and the wording of FB 25 and FB 27 are consistent with adventist.org.

## 3. Doctrine and tone: PASS after fix 2
The doctrine is Seventh-day Adventist throughout: the Sabbath runs from Friday sunset to Saturday sunset (FB 20), the second coming is literal and visible, the rapture is part of the second coming, no dates are set, and the millennium is spent in heaven. Other views (pretribulation, futurist, Maccabean) are described fairly and respectfully, and no church is named negatively. p22, p23 and p33 stay neutral: no "Adventist" or "SDA" in the body, and they say "Shekinah church in Alvarado, Texas". p33 dropped its salvation FAQ, but grace before obedience (Ephesians 2:8 to 10) is still stated in the body and in the second paragraph.

## 4. Answer first and FAQ: PASS
Short answers are 51 to 60 words (p19 now 60), and each answers the title directly. Every post has one "## Questions people ask" section (p9: "...about Abraham's faith") with 4 or 5 ### questions. Every answer is 50 to 70 words and opens with a direct answer.

## 5. Keyword stuffing and readability: PASS
The primary keyword's share of words is at most 0.44 percent (p33). The new sentences read naturally.

## 6. Style and protected fields: PASS
No new em or en dashes. The only hyphens are in "Seventh-day", in URLs, and in existing link titles. id, slug, date, author, cat, title, seoTitle, read and verse are unchanged. Every original [[ line is still present (multiset check). The keywords keys were changed only where they existed. p1 and p5 still have none, as the maker noted.
