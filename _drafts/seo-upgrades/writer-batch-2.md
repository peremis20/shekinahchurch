# Writer check, batch 2 (independent checker, Dec 4, 2026)

Compared /home/claude/seo/batch-2.json with /home/claude/seo/packages/batch-2.json, post by post, and judged the changes before reading the maker's notes. Backup of the maker's version: /home/claude/seo/packages/batch-2.pre-check.json. Nothing was published.

## Overall verdict: FIX (8 fixes applied, now PASS)

## Checks run on every post
- KJV: all 39 block quotes in the package, plus every new inline quote, checked word for word against two KJV texts (thiagobodruk en_kjv.json with BOM stripped, and scrollmapper KJV.json, 1769). Only failure: 2 Timothy 3:17 in p37 ("thoroughly"), now fixed. New quotes that pass: John 20:31, 2 Timothy 3:15, 2 Peter 1:21, 1 Timothy 5:18, 1 Corinthians 6:19 to 20, Genesis 6:4, Exodus 20:10, Luke 4:16, Leviticus 23:32, Psalm 127:2, Isaiah 41:10, John 14:27, Proverbs 3:5.
- Protected fields: id, slug, date, author, cat and title are unchanged in all 9 posts. Every original [[ line is still present.
- Dashes: no new em or en dashes. The only hyphens in new lines are inside link slugs and "Seventh-day".
- Answer first: every post now opens with "## The short answer", and its first paragraph runs 54 to 58 words and answers the question. p29 ran 60 words before the fix.
- FAQ: the new questions use ### headings, give a direct answer in the first sentence, and run 60 to 70 words. The two question headings outside the FAQ sections (p37 at 112 words, p18 at 99) follow the spec rules for question headings.
- metaDesc lengths run 138 to 156 characters, all in range.
- Doctrine: Sabbath, grace and the Fundamental Belief 20 lines are accurate. p37 stays neutral. No other church is attacked. 1 Timothy 5:18 gives both readings fairly.

## Fixes
1. p37, 2 Timothy 3:16 to 17: "thoroughly furnished" changed to "throughly furnished" (1769 KJV, both sources). FIX
2. p41, Papias: the old wording said Mark wrote down "what Peter remembered". Eusebius (Church History 3.39.15) says Mark, as Peter's interpreter, "wrote down accurately ... whatsoever he remembered of the things said or done by Christ." The sentence now follows that, names Papias as bishop of Hierapolis in the early second century (Britannica: flourished c. 101 to c. 150), and drops the colon. Added a [[source]] line for Eusebius 3.39 on CCEL. FIX
3. p37, Marcion and Irenaeus: verified. Watkins (Tyndale House) puts Marcion around AD 140, and Britannica says his canon held only Luke and Paul's letters. Britannica dates Against Heresies to about 180. Added a [[source]] line for Britannica's Saint Irenaeus. Trent 1546 and Luther's separate Apocrypha section are confirmed by Watkins and Britannica. "Apostolicity, orthodoxy, catholicity" is a standard scholarly summary and is attributed to scholars in the text, so it stands. FIX (source added)
4. p14, Leviticus 23:32: in context this verse is about the Day of Atonement. The line now says the Bible counts days evening to evening "as in Genesis 1:5, and it matches Leviticus 23:32, where God tells Israel to keep the Day of Atonement 'from even unto even.'" FIX
5. p4, sleep: Mayo Clinic's sleep tips page does not name "insomnia or sleep apnea", but the text credited that to Mayo. Reverted to the original wording. FIX
6. p29, short answer: "The 8 laws of health, also called the eight laws of health" repeated the keyword in a way that read as stuffing. It now reads "also called the eight natural remedies" and adds "Seventh-day Adventists draw them from Ellen G. White's The Ministry of Healing, page 127" for GEO attribution. 56 words. FIX
7. p14, two FAQ sections: the older "## Honest questions people ask" sat next to the new "## Questions people ask", so it was renamed "## Honest questions about the Sunday passages". Its questions are unchanged. FIX
8. p29, Bible study card at the top: briefly moved, then restored to its place after board row 36, the convert team's planned placement. No net change. PASS

## Facts verified (PASS)
- p18: Linus Pauling Institute post by Alexander Michels, PhD (UV index under 3, November to February, shadow test, levels lowest in January or February) confirmed at the cited URL. The NIH UL of 100 mcg (4,000 IU) for ages 19 and up, counting food, beverages and supplements, is confirmed. NIH confirms D2 is ergocalciferol and D3 is cholecalciferol, and that sunlight through a window makes no vitamin D.
- p4: Mayo Clinic napping page confirms "A 20- to 30-minute nap is ideal", early afternoon naps, after 3 p.m. harming night sleep, and talking with a professional if you need naps more than usual.
- p29: Adventist Family Ministries "A Prescription for Optimum Health" quotes "There is no exercise that can take the place of walking" (Counsels on Health, p. 200) and has a hydrotherapy section under water. The 1 Corinthians 6 context (sexual sin, 6:18) is correct.
- p26: the Ge'ez full text, Jude 9 and the Moses tradition, Nephilim in Genesis 6:4 rendered "giants", and the Ethiopian canon are standard and agree with the article's existing sources. The new dating line repeats the Fitzmyer claim already in the body and timeline. I could not reopen the Fitzmyer PDF (theologicalstudies.net was blocked by a permission timeout), so the claim stands on the earlier checkers' verification. Encyclopedia.com agrees that the section was fixed early in the second century BC.
- p41: Tanakh, Masoretic Text, Septuagint, Synoptic Gospels, Markan priority and pseudepigrapha are standard definitions, stated with care.
- p8: pwa rouj, pwa nwa and diri kole are correct Kreyòl.
- p12: the acute and chronic stress terms and the table rows match the existing header.
- p14 visit details (10:00 AM, 11:30 AM, meal after service) match the verified church facts in ARTICLE_SPEC.

## Per post verdict after fixes
p41 PASS (fixed) · p37 PASS (fixed) · p29 PASS (fixed) · p26 PASS · p18 PASS · p14 PASS (fixed) · p4 PASS (fixed) · p8 PASS · p12 PASS

## Left for the maker or editor
- Kept the maker's flag: p18, p4 and p12 have no Search Console rows yet.
- The p41 short answer cites 2 Timothy 3:16 by reference only. That is fine.
