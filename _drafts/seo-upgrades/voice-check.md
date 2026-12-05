# Human voice check, batches 0 to 3 (Dec 4, 2026)

Independent checker (did not make the voice edits). I diffed `packages/batch-N.pre-voice.json` against `packages/batch-N.json` and judged each change against voice-brief.md. Then I scanned all new project text (original `seo/batch-N.json` against current) for remaining AI patterns.

## Counts

| Batch | Voice changes reviewed | Kept | Improved | Reverted | New fixes from scan |
|---|---|---|---|---|---|
| 0 | 14 | 12 | 1 | 1 | 0 |
| 1 | 9 | 6 | 0 | 3 | 0 |
| 2 | 21 | 17 | 1 | 3 | 0 |
| 3 | 16 | 14 | 0 | 2 | 1 |
| Total | 60 | 49 | 2 | 9 | 1 |

## Reverted (SEO key phrase, answer first definition, or fact risk)

- p34 body[0]: "Daniel 7 is a vision of four beasts" was restored. The answer first definition and the term "vision" carry the query.
- p38 body[4]: "Daniel 8 is the vision of the ram and the goat" was restored, because it is the key phrase.
- p27 body[8]: the "At its simplest" opener was removed, since it is filler in front of a definition.
- p11 body[4]: "Haitian legim ... is a thick stew" was restored. It is the key phrase and the definition.
- p41 body[78]: reverted. The edit said "the purpose John named," a new attribution to John that the text does not support.
- p4 body[1]: "Most adults need at least 7 hours" was restored because it matches the "how much sleep do adults need" query.
- p12 body[1]: "To manage stress, start with..." was restored. The answer has to lead, not the sources.
- p19 body[1]: "The Bible says the second coming of Jesus will be..." was restored because it matches the query wording.
- p1 body[1]: "The meaning of Sabbath rest is trust in God" was restored because it is the key phrase.

## Improved

- p15 body[0]: the voice edit had dropped "its results last forever" (doctrine: the destruction is final). I put that back with shorter wording, and the paragraph is now 55 words.
- p37 body[46]: "So the councils were writing down ..., so that" became "The councils were recording ..., so that", which removes the doubled "so".

## New fix from scan

- p1 body[18]: "The Sabbath gently breaks that lie" became "The Sabbath breaks that lie". The balanced pair "They did not begin their lives working toward rest. They began their lives resting..." became one plain sentence.

## Scan results (all new text)

- **Stock phrases:** none left. The only hits were KJV text or natural uses: "let us reason together", "deeply" and "truly" used literally.
- **"Not X, but Y":** 1 to 4 per batch, and most of them are KJV quotes. That is acceptable.
- **Text rules:** no em or en dashes, and no new prose hyphens other than "Seventh-day".
- **Visible labels:** no "draft", "AI", "agent", "generated" or "placeholder" text appears in body or metadata.

## Validation

- **JSON:** all four files parse.
- **Protected fields:** id, slug, cat, title, date, author, seoTitle, metaDesc, excerpt, verse, keywords and read are unchanged from pre-voice.
- **Body:** each body is the same length, and headings, link cards and image lines are untouched.
- **Quotes:** every quoted string from pre-voice is still present.

Note (not voice, left alone): p38 body[90], the FAQ answer to "Did anyone expect Jesus to return in 1844?", is 86 words, over the 40 to 70 word FAQ rule. Flag it to the editor pair.

## Verdict: FIX

The voice edits were mostly good, but 9 were reverted, 2 improved and 1 new fix applied in place. Once those corrections were in, the files are clean and ready for the next step.
