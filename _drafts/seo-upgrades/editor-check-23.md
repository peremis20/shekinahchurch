# Editor check 23: batch 2 and batch 3 (independent checker, Dec 4, 2026)

Method: diffed batch-2.pre-editor.json vs batch-2.json and batch-3.pre-editor.json vs batch-3.json in python (body line alignment plus word diff). Judged the text, not the maker's log. Research files batch-2.md and batch-3.md checked for real queries, FAQ questions and key phrases. Nothing published.

## Counts
- Changed hunks reviewed: 134 (81 in batch 2, 53 in batch 3)
- Kept as is: 124
- Improved: 7 (one hunk, #43, got two fixes)
- Reverted: 3

## Reverted
- p29 line 6: restored "and many churches today use the memory word NEWSTART to keep them in mind." Cutting it removed a fact and a research entity (NEWSTART, FAQ "What does NEWSTART stand for?").
- p33 line 98 (FAQ "Is it a sin to eat pork?"): restored the original answer. The edit changed the stance from "this article reads those passages as still describing God's wise guidance" to "God's people should still avoid pork", which changes the meaning.
- p9 line 14: restored heading "Abraham's journey, step by step". The edit to "road" removed the only body use of "journey", the page's keyword (slug, title, "abraham faith journey").

## Improved
- p41 line 108 and p1 line 69: fixed "11:30 a.m.." double period.
- p37 line 85: restored "even a genuine one" (meaning nuance), trimmed elsewhere to stay at 70 words.
- p29 line 73: restored "drinking water" to the list the edit had cut (content change); trimmed to 67 words.
- p18 line 60: fixed an unclear "it" (could read as melanin) and restored the Haitian families line in shorter form (69 words).
- p4 line 65: "Psalm 3:5 and Psalm 121:4 add that the Lord sustains us" generalized David's words; now "In Psalm 3:5 David woke because the Lord sustained him, and Psalm 121:4 says God never slumbers." (68 words)

## Kept (notable judgment calls)
- AP numerals and times (10 a.m., 11:30 a.m., 7:30 p.m., Oct. 4), filler trims, question headings with direct first sentence answers.
- Short answer paragraphs untouched in all 17 posts; changed lines at p14 line 3, p37 line 3, p4 line 3, p33 line 2 are below the short answer, not the first paragraph.
- p14 FAQ answers now open with "No," and keep every reference (Colossians 2:16 to 17, Romans 14:5, Isaiah 58:13, Mark 2:28).
- p19 reader worry heading "2,000 years" is not a Bible quote; kept.

## Validation (python, after fixes)
- Both files load as JSON; keys and order unchanged; every field except body identical to the pre-editor backup (id, slug, cat, title, date, author, read, seoTitle, metaDesc, excerpt, verse, keywords).
- Every [[ line, image line and > block quote identical and in order.
- Every quoted string from the pre-editor body still present, except the p19 heading number noted above.
- No em or en dashes or hyphens in any changed line except "Seventh-day". No double periods.
- FAQ answers I touched are 40 to 70 words. (The first H3 count in each post's tally is body text, not FAQ.)

## Verdict: FIX
Ten fixes applied in place (3 reverts, 7 improvements). With them applied, batches 2 and 3 are ready for the next stage.
