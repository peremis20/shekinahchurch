# Audience check (gate 9): SEO upgrades, before.json vs after.json

Scope: every new or changed title, seoTitle, metaDesc, excerpt, keywords and body paragraph in all 35 posts.
Automated scans: no church name in any seoTitle or metaDesc; no dashes or hyphens in new prose (the only hits are inside URLs and link paths, which is fine).
Only problems are listed. 18 problems.

## Titles and meta descriptions

1. **daniel-7-explained | metaDesc**
   Text: "Daniel 7 explained: the four beasts are Babylon, Medo Persia, Greece and Rome, the ten horns are the kingdoms that followed, then the little horn."
   Problem: ends on a dangling fragment ("then the little horn."); reads unfinished in Google.
   Fix: "Daniel 7 explained: the four beasts are Babylon, Medo Persia, Greece and Rome, the ten horns are the kingdoms that followed, and the little horn rises among them."

2. **daniel-8-explained | metaDesc**
   Text: "Daniel 8 explained: the ram is Media and Persia, the goat is Greece, then the little horn, the 2,300 days of Daniel 8:14, and the sanctuary cleansed."
   Problem: choppy list with no verb after "then"; not inviting.
   Fix: "Daniel 8 explained: the ram is Media and Persia and the goat is Greece. Learn who the little horn is and what the 2,300 days of Daniel 8:14 mean."

3. **does-hell-burn-forever-what-the-bible-says | metaDesc**
   Text: "Does hell burn forever? The Bible says the lost are destroyed, not tormented without end."
   Problem: states a contested reading as flat fact; many sincere Christians read these texts differently, and the article itself presents three views respectfully.
   Fix: "Does hell burn forever? Many Bible readers, including Seventh-day Adventists, see the lost destroyed, not tormented without end. See Gehenna, eternal fire and God's love."

4. **faith-for-the-journey-lessons-from-abraham | metaDesc**
   Text: "Lessons from Abraham's faith for anyone starting over: ..."
   Problem: "anyone" addressing.
   Fix: "Starting over? Lessons from Abraham's faith: Hebrews 11:8, his honest failures, Isaac on Moriah, and trusting God when the road is unclear."

5. **clean-and-unclean-foods-in-the-bible | seoTitle**
   Text: "Clean and Unclean Foods in the Bible: List and Pork"
   Problem: "List and Pork" is keyword stacking and reads awkwardly.
   Fix: "Clean and Unclean Foods in the Bible: A Simple List"

6. **what-do-seventh-day-adventists-eat | seoTitle** (minor)
   Text: "Do Seventh-day Adventists Eat Meat or Pork? Food List"
   Problem: "Food List" is tacked on as a keyword fragment.
   Fix: "Do Seventh-day Adventists Eat Meat? A Simple Food List"

## Openings (answer first paragraphs)

7. **daniel-8-explained | body[4]**
   Text: "A little horn then grows exceeding great, read here as Rome, pagan then papal."
   Problem: the snippet AI assistants will quote names the papacy with no context; the respectful caveat only appears 28 paragraphs later. Daniel 7's opening labels its reading "historicist"; this one does not.
   Fix: "A little horn then grows exceeding great, which the historicist reading identifies as Rome, first imperial and later papal, a view about a system of power, not about Catholic believers."

8. **sunlight-in-the-shorter-days-vitamin-d-and-mood | body[1]**
   Text: "In winter the sun is weaker and we stay indoors, and sunlight through a window makes none."
   Problem: unclear ("makes none" of what?) for plain readers.
   Fix: "In winter the sun is weaker and we stay indoors, and sun through a window gives your skin no vitamin D at all."

9. **water-first-small-habits-for-big-energy | body[0]**
   Text: "Mayo Clinic says the average healthy adult gets enough water from about 11.5 to 15.5 cups of total fluid a day"
   Problem: the range is really women vs men; as written readers may think any amount in the range fits them.
   Fix: "Mayo Clinic says healthy women need about 11.5 cups and men about 15.5 cups of total fluid a day, roughly 2.7 and 3.7 liters."

10. **daniel-2-prophecy-explained | body[3]**
    Text: "If you want to study Daniel with someone beside you, Shekinah church in Alvarado, Texas, offers free Bible studies, and this chapter is a good place to begin."
    Problem: a church promotion placed before the article has even begun, and repeated almost word for word at body[102]; feels salesy to a first time searcher.
    Fix: delete body[3]; keep the closing invitation at body[102].

11. **did-constantine-change-the-bible | body[3]**
    Text: "If you would like to weigh this evidence with someone beside you, Shekinah church in Alvarado, Texas, offers free Bible studies in Kreyòl, French, or English. Bring this exact question..."
    Problem: same as above; duplicates the closing invitation at body[85].
    Fix: delete body[3], or move its warm line ("Bring this exact question, and we will open the Scriptures and the ancient writers together.") into body[85].

## Body text and FAQ answers

12. **faith-for-the-journey-lessons-from-abraham | body[7]**
    Text: "It is honest, and it gives hope to anyone starting over."
    Problem: "anyone" addressing.
    Fix: "It is honest, and it gives hope when you are starting over."

13. **water-first-small-habits-for-big-energy | body[64]**
    Text: "Anyone who is thirsty may come and drink."
    Problem: "anyone" addressing.
    Fix: "If you are thirsty, you may come and drink."

14. **who-decided-which-books-are-in-the-bible | body[94]**
    Text: "it still speaks to anyone who comes looking for God."
    Problem: "anyone" addressing.
    Fix: "and it still speaks when you come looking for God."

15. **who-decided-which-books-are-in-the-bible | body[89]** (FAQ answer)
    Text: "The Council of Trent, a Catholic council whose decision Watkins dates to 1546, confirmed the larger Catholic list."
    Problem: FAQ answers get quoted on their own; "Watkins" is never introduced inside the answer, so readers will not know who he is.
    Fix: "The Council of Trent, a Catholic council, confirmed the larger Catholic list in 1546."

16. **why-do-seventh-day-adventists-worship-on-saturday | body[84]** (FAQ heading)
    Text: "### Why do SDA worship on Saturday?"
    Problem: ungrammatical keyword heading; reads as stuffed.
    Fix: "### Why do SDA members worship on Saturday?"

17. **what-do-seventh-day-adventists-eat | body[36] and body[60]**
    Text: both FAQ answers repeat the same Adventist Health Study 2 figures ("48 percent of its participants are non vegetarian ... 28 percent ... 8 percent are vegan").
    Problem: back to back repetition feels padded.
    Fix: keep the full breakdown in body[36]; in body[60] say "As the Adventist Health Study 2 figures above show, about half of members eat some meat. The church encourages plant based eating but does not require it."

18. **why-do-seventh-day-adventists-worship-on-saturday | body[80]** (minor)
    Text: "At Shekinah in Alvarado, Sabbath School begins at 10 a.m. and the Divine Service at 11:30 a.m., with worship in Kreyòl, French, and English."
    Problem: service times and address details are repeated again in the closing invitation at body[98], so the page gives the same schedule twice.
    Fix: in body[80] drop the times: "At Shekinah in Alvarado, worship is in Kreyòl, French, and English, and after the service the church family shares a meal together..."
