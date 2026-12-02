# /guides/ page: draft mock (Dec 2, 2026)

DRAFT ONLY. Nothing here is live, linked from the site, or built by build.py. Headings, blurbs and summaries are placeholder copy (shown with dashed red notes); Jimmy writes the final copy.

## Files

| File | What it is |
|---|---|
| `index.html` | The catalog: featured guide, category rail, filters, sort, search, listing grid, "Coming to the shelf" list |
| `daily-peace.html` | Guide detail page for Daily Peace: 7 Nights (page gallery, what's inside, page map, details, related) |
| `guides.json` | Every guide, one row each. The only file you edit to add guides |
| `guides.js` | Small vanilla script that renders both pages from guides.json |
| `guides.css` | Styles for both pages (church rules: thin rules, square buttons, no shadow cards or pills) |
| `img/` | Page images rendered from the draft PDFs (pdftoppm, 1100 px wide JPEG) |
| `files/the-3am-page-draft.pdf` | Page 3 of the 7 night draft, split out as the free printable |
| `fonts/` | Local Libre Baskerville and Mulish for the mock |

The header and footer are copied from the live site render (same as the resources mock). Open the pages through a local web server from the repo root (for example `python3 -m http.server` and then `/_drafts/downloads/guides-page/`), because the script loads guides.json with fetch, which does not work from a file:// path.

## Add a guide

Add one object to `items` in guides.json:

```json
{
  "id": "short-unique-id",
  "title": "Title as it should show",
  "category": "peace",
  "type": "printable",
  "pages": 2,
  "format": "PDF",
  "size": "US Letter",
  "language": "English",
  "access": "free",
  "status": "available",
  "order": 4,
  "added": "2026-12-15",
  "cover": "img/short-unique-id/cover.jpg",
  "cover_alt": "Describe the cover for screen readers",
  "file": "files/short-unique-id.pdf",
  "summary": "One or two plain sentences."
}
```

* `access`: `free` (shows Free and a Download PDF link to `file`) or `donation` (shows Suggested donation; set `donation` to the amount text once Jimmy sets it, and `checkout` to the checkout link).
* `type`: one value or a list, for example `["guide", "journal"]`. Format filters are built from the types in use; add a display name under `types` for a new one.
* `status`: `available` shows it in the grid. `coming` lists it under "Coming to the shelf" only (no cover, no fake listing). Add `when` ("In preparation" or "Later").
* `featured: true` puts it in the featured slot at the top (first featured row wins).
* `page` links the listing to a detail page. The detail page is the same template with a different `data-guide` id: copy daily-peace.html, change `data-guide="..."`, and fill `bullets`, `gallery`, `inside`, `contents` and `specs` in the row. Rows without these simply show less.
* `parent` ties a free piece (a sample or a single printable) to its full guide, so it shows under "More in" on that guide's page.
* `bullets` items can be plain strings, or `{ "text": "...", "draft": "note" }` to show a red draft note under that bullet.
* Covers: render page 1 of the PDF, e.g. `pdftoppm -jpeg -jpegopt quality=86 -scale-to-x 1100 -scale-to-y -1 -f 1 -l 1 guide.pdf img/id/cover`.

## Add a category

Use a new `category` id on any row. The rail picks it up with its count automatically. To set its display name, order and blurb, add it to `categories` (optional; without it the id is title cased). A category with only `coming` rows shows "Coming" in the rail and a short note instead of a grid.

## Built to grow

* The rail lists every category with counts; on phones it turns into a scrolling row of tabs with an underline, and filters fold into a "Filters" panel.
* Search, category, filters and sort are kept in the address (`?cat=peace&access=free&q=prayer`), so any view can be linked or shared.
* The grid shows 24 listings, then a "Show more guides" button with a quiet progress line.
* Tested with 24 extra placeholder rows (`/home/claude/peace/design-review/guides-scale-desktop.png`); those rows were not saved here.

## Checkout is a placeholder

"Get the guide" points to `#checkout` until a real link is set in `checkout`. Jimmy decides how gifts are taken: the church orders system (Zelle and Cash App) or the donation page. The treasurer should confirm how donations are receipted. No prices or amounts are set by agents; the amount shows "set by Jimmy" until he fills `donation`.

## Before this goes live

* Jimmy writes the final headings, summaries and donation wording, and approves the 7 day challenge bullet (not in pricing.md).
* The 3 a.m. page bullet: pricing.md asks to add it only after that page is checked.
* Page images and the split 3 a.m. PDF come from the review draft, whose footer reads "Draft for review. Not for sale." Re-render from the final PDFs.
* Decide the live URLs (`/guides/` and `/guides/daily-peace/`), add Guides to the nav and footer, and add Product or CreativeWork structured data only for real, available guides.
