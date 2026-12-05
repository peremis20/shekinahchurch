# Editor check 01, batches 0 and 1 (Dec 4, 2026)

Independent checker. Diffed packages/batch-0.pre-editor.json vs batch-0.json and batch-1.pre-editor.json vs batch-1.json with python (difflib on body lines). Judged the text, not the maker log.

## Counts
- Diff hunks reviewed: 53 (batch 0: 29, batch 1: 24). Moves count as an insert plus a delete.
- Kept: 49
- Improved: 1
- Reverted: 3

## Reverted
1. p34 daniel-7-explained, "Notice that the chapter gives its own key..." The edit deleted the Daniel 7:14 quote ("which shall not be destroyed") and left "the way the chapter ends is beyond debate" with nothing after it. Removes a quote and reference. Restored.
2. p32 what-do-seventh-day-adventists-eat, FAQ answer "No, not all Seventh-day Adventists are vegetarian..." The edit cut the 28 percent lacto ovo and 8 percent vegan figures. research/batch-0.md asks this answer to carry the percentages for the real query "what percentage of seventh day adventists are vegetarian." Restored.
3. p27 diri-djon-djon-recipe, Saveur paragraph. The edit cut the Psathyrella cf. hymenocephala species note and the sentence on why a bag costs more. research/batch-1.md lists "cost and why it is pricey" as a missing related term and "what type of mushrooms?" as a query. Restored.

## Improved
- p10 water-first, "Simple habits help most..." changed to "Simple habits work best..." so the line states no ranking claim the sources do not make.

## Kept (notes on the closer calls)
- p15: the separate "Seventh-day Adventists believe..." paragraph was folded away; the same position stays in the first paragraph and the FAQ ("What do Seventh-day Adventists believe about hell?"). [[stats]] line only moved.
- p24: short answer now says "a law and a church council added weight in the fourth" century; Constantine AD 321 and Laodicea remain named in the first paragraph. Accurate, no fact altered.
- p10: "That total includes water from all drinks and from food" removed from the moved paragraph; the first paragraph and the 80/20 paragraph still say it.
- p38: repeated Daniel 8:20 quote replaced by "verse 20"; the full quote stays two paragraphs earlier.
- Statement headings turned into questions (p32, p16, p15, p2, p6, p10, p13, p7, p17, p11): all match the page topic and research secondary terms; none replaced a heading that matched a logged query.

## Validation (python, after fixes)
- Both files load as JSON; same ids and order.
- id, slug, cat, title, date, author, read, seoTitle, metaDesc, excerpt, verse, keywords identical to pre-editor.
- First paragraph (answer first block) identical to pre-editor in all 18 posts.
- FAQ ### questions identical to pre-editor.
- Multisets of [[ , > and ! lines identical.
- No en dash, em dash or hyphen in any new prose line except "Seventh-day".
- Quotes: only the duplicate Daniel 8:20 quote (p38) and a comma placement in the Isaiah 1:18 quote (p35, moved outside the quote) differ; both acceptable.

## Verdict: FIX
Three reverts and one improvement applied in place to batch-0.json and batch-1.json. With those, both files pass.
