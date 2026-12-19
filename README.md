# Household Dashboard

A free, TV-first morning dashboard for the two TCL Google TVs. It uses an 8x4 grid of dark glass tiles:

| Position | Size | Widget |
|---|---|---|
| Top-left | 4x2 | Combined Google Calendar (today + coming up, next 3 days) |
| Top-right | 4x2 | Household to-do lists: Estian, Lynn, Claudette, Casey |
| Bottom-left | 2x2 | Bible Verse of the Day (English, getBible v2 WEB) |
| Bottom-middle-left | 2x2 | Lynn's commute to Hoerskool Alberton: route map, ETA, leave-by time for 06:30 arrival |
| Bottom-right | 4x2 | Grocery list + daily recipe recommendation (TheMealDB) |

Data refreshes every 10 minutes, the clock every second, and the page reloads itself at 04:50 SAST.

## Files
- `index.html`, `styles.css`, `app.js`, `config.js`: the static site (GitHub Pages).
- `apps-script/Code.gs`: Google Apps Script feed that reads the calendars and the "Household Notes" Google Doc.

## Data sources
- **Household Notes** Google Doc (ID `1uuLLQXkqwwsQ28YpAWRPKUG3ASt0v034HVKiGFPsOlA`): headings `Estian`, `Lynn`, `Claudette`, `Casey`, `Grocery List`. One item per line. Mark an item done with `[x]` or delete it.
- **Calendar**: the "Family" Google calendar via Apps Script (extra calendars optional via Script Properties).
- **Bible verse**: `https://api.getbible.net/v2/web/{book}/{chapter}.json`, with a built-in offline list and verses for SA public holidays.
- **Recipe**: `https://www.themealdb.com/api/json/v1/1/` (`filter.php?i=`, `lookup.php?i=`, `random.php`), matched to grocery items when possible, with an offline fallback.
- **Map**: keyless Google Maps embed (`https://www.google.com/maps?saddr=...&daddr=...&dirflg=d&output=embed`).
- **Live ETA**: TomTom Routing API (free tier, no credit card), optional.

## Private settings (never committed)
Supply them in the URL once per TV browser. They are stored in localStorage and removed from the address bar:
```
https://eleroux1997.github.io/household-dashboard/#feed=<AppsScript /exec URL>&tomtom=<TomTom key>
```
`#origin=<address>` overrides the start point. `#reset=1` clears stored settings.
The Apps Script can also provide the origin and TomTom key from Script Properties (`ORIGIN_ADDRESS`, `TOMTOM_API_KEY`).
The public default origin is suburb-level only: `Rynfield, Benoni, South Africa`.

Leave-by time = 06:30 - live drive time - 5 min buffer.
Traffic pill: delay < 5 min = Light, < 12 min = Moderate, otherwise Heavy.

## Mobile editor (edit.html)
`edit.html` is a phone-friendly page for adding, ticking off and deleting To-Dos (Lynn, Estian, Claudette, Casey) and Groceries in the "Household Notes" doc, without the Google Docs app or a Google sign-in.

- Open once with the private feed link: `https://eleroux1997.github.io/household-dashboard/edit.html?feed=<AppsScript /exec URL>` (add `&pin=<PIN>` if `EDIT_PIN` is set). The link and PIN are saved in the phone browser and removed from the address bar, so afterwards the plain `edit.html` URL (or a home-screen shortcut) works.
- Ticking an item writes `[x]` in front of it in the doc (the TV dashboard then hides it); unticking removes the `[x]`. Delete removes the line.
- Requires the updated `apps-script/Code.gs` (adds `doPost`). After pasting it into the Apps Script project: **Deploy -> Manage deployments -> edit (pencil) -> Version: New version -> Deploy**. This keeps the same `/exec` URL.
- Optional: Script Property `EDIT_PIN` makes every change require that PIN.
