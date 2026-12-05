# Gate 9: Audience check, pages-final.json (60 edits, 20 pages)

Verified against the site source: service times (10:00 AM Sabbath School, 11:30 AM Divine Service), 205 E Carver St, (888) 219-3842, Zoom Tue/Wed 7:30 PM (ID 818 9375 1524 / passcode 123, `#zoom-prayer` anchor exists), Adventurers and Pathfinders, the "Online video call" form option, the Haitian recipe posts, and the KJV verses on 7 Days of Hope. All match. None of the guides copy (#47 to #52) uses the church name or "anyone/everyone", and all of it speaks to adults. Only the problems are listed below.

## 1. prayer (#30): the promise contradicts private and anonymous requests
- Old snippet: `"Pray for each other… The prayer of a righteous person is powerful." James 5:16</p>` (new FAQ block added after it)
- Issue: "Our prayer team prays over every request by name each week" is followed by "Check 'Keep my request private' and only the pastor sees it" and "Your name... optional." A private request never reaches the team, and an anonymous one has no name. The church can't keep this promise as written.
- Suggested new: "Our prayer team prays over the requests we receive each week. Check \"Keep my request private\" and only the pastor will see it."

## 2. bible (#45): the FAQ answer does not answer the question
- Old snippet: `<li>Study together at your own pace. No pressure and no cost.</li>`
- Issue: The question is "How soon will someone reach out?" and the answer is only "soon". Visitors get no real expectation. Either confirm an actual response time with leadership or reword the question.
- Suggested new: H3 "What happens after I sign up?" / "Someone from our church family will contact you to set a time that works for you. Prefer to study alone first? Try our printable Bible guides."

## 3. home, visit, about, prayer, ministries, contact (#22 to #26, #28, #31, #36): the Kreyòl strings did not change
- Old snippet: `"visitTitle": "We saved you a seat."` (and heroSub, visit h1/sub, areaD, visit FAQ, aboutTitle, prayerTitle, minTitle)
- Issue: Only the English keys changed, so Kreyòl readers now see different content. The English contact H1 becomes "Contact Shekinah SDA Church in Alvarado", but the Kreyòl one stays "Nou kenbe yon plas pou ou". The new visit FAQs (worship times, Zoom prayer) do not exist in Kreyòl.
- Suggested new: Add matching Kreyòl strings, reviewed by a fluent speaker, in the same release. At minimum, add the two visit FAQs and update visitTitle (for example "Kontakte legliz Shekinah nan Alvarado"). Otherwise, list this as a known gap.

## 4. ministries (#35): Pathfinders is not only for teens
- Old snippet: `{{ t.minTitle }}</h1>` (new intro paragraph)
- Issue: The site says "Pathfinders for ages 10 and up", so "Teens have Pathfinders" leaves out 10 to 12 year olds and gives parents the wrong idea.
- Suggested new: "Older kids and teens have Pathfinders and their own youth gatherings."

## 5. pastoral (#16, #40): "Free Pastoral Counseling" can be read as professional therapy
- Old snippet: `'Pastoral Care and Counseling | Shekinah SDA Church'` / `When life gets heavy, talk to someone who will listen...`
- Issue: Putting "counseling" first in the title and in the opening line can suggest licensed or clinical counseling to people in crisis. It also drops the warm opening line.
- Suggested new: Title "Free Pastoral Care and Spiritual Counseling in Alvarado, TX". Body: "When life gets heavy, talk to someone who will listen. Our pastor offers free, confidential spiritual care in Alvarado, Texas, to members of Shekinah and to anyone in our community."

## 6. give (#15): the title phrasing is awkward
- Old snippet: `'Give | Shekinah Haitian SDA Church in Alvarado, TX'`
- Issue: "Give Adventist Tithe" reads strangely to newcomers and members alike.
- Suggested new: `'Give Tithe and Offerings Online | Alvarado, TX'`

## 7. visit (#23): the sub paragraph is overloaded
- Old snippet: `"sub": "Here is what to know before your first Sabbath at Shekinah..."`
- Issue: Four sentences in one lead block. "Saturday" and "Sabbath" both appear with no bridge between them, which may confuse first-time visitors who don't know they mean the same day.
- Suggested new: "We can’t wait to meet you. Every Saturday, our Sabbath, Sabbath School starts at 10:00 AM and Divine Service at 11:30 AM at 205 E Carver St, in Kreyòl, French and English. Here is what to know so you can walk in relaxed."

## 8. beliefs (#33): inconsistent hyphenation
- Old snippet: `>At Shekinah Haitian Seventh-day Adventist Church in Alvarado, Texas, everything we teach...`
- Issue: "the seventh day Sabbath" is unhyphenated, but "Seventh-day" is hyphenated everywhere else.
- Suggested new: "...we rest and worship on the seventh-day Sabbath..."
