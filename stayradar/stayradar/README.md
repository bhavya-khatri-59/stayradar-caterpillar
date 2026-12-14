# StayRadar — find every PG around Caterpillar, RMZ NXT Whitefield

A light, modern web app that sweeps a 2.5 km circle around the Caterpillar office (3rd Floor, Campus 1A, RMZ NXT, Whitefield Road, Bangalore), flags **every** PG / hostel / co-living / dorm that Google Maps knows about (even the ones that only appear when you zoom all the way in), measures real walking and driving directions to the park entrance, and lets you track rent, food, AC, contacts and notes for each one.

Everything runs in your browser. No server, no build step. Your data is stored locally (localStorage) — use **⋯ → Backup (JSON)** to keep a copy.

---

## 1. Get a Google Maps API key (5 minutes, one time)

1. Go to <https://console.cloud.google.com/projectcreate>, create a project, and **enable billing** (Google requires it even though the free monthly allowance usually covers this app).
2. Enable these three APIs (search for them in *APIs & Services → Library*):
   - **Maps JavaScript API**
   - **Places API (New)** ← the "(New)" one
   - **Routes API**
3. *APIs & Services → Credentials → Create credentials → API key*.
   Recommended restrictions: limit it to those three APIs, and under *Websites* allow `http://localhost:8080/*`.
4. In Billing, set a budget alert (e.g. ₹500) for peace of mind.

## 2. Run it

| Windows | macOS / Linux |
|---|---|
| double-click **start.bat** | run `./start.sh` |

Both start a tiny local server on <http://localhost:8080> (needs Python 3 or Node.js) and open the browser.
No Python/Node? Double-clicking `index.html` also works, but only with an **unrestricted** API key (Google can't match a referrer restriction against a `file://` page).

First launch shows a setup screen — paste the key. (Or put it in `js/config.js`.)

## 3. Use it

1. **Scan area** → choose radius (default 2.5 km) and thoroughness → Start. Pins appear live while it runs.
2. Click any pin or list card → details panel: distances, rent grid (single/twin/triple × AC/non-AC), AC yes/no, meals, amenities, contact, status, visit date, your rating and notes. Everything autosaves.
3. ★ marks **high priority**; the eye icon **eliminates** a place (it hides, restorable from the *Eliminated* tab). Everything starts enabled.
4. Tick the small checkbox on 2–4 cards → **Compare**.
5. Women-only places are shown **greyed out** (toggle *Hide women-only* in Filters).
6. ✎ on the map lets you drag the campus corners and the green **entrance gate**. All distances are measured to that gate, so put it exactly where you walk in.

Keyboard: `/` search · `J`/`K` next/prev · `P` priority · `E` eliminate · `C` compare · `Esc` close.

---

## How "nothing gets missed" works

Google returns at most 20 results per request, which is why a normal search only shows a handful. StayRadar instead:

- cuts the circle into small square cells (500–800 m) and searches **every cell** with 5–21 keywords (PG, paying guest, hostel, co-living, dorm, boys/ladies/gents/girls variants, working men/women, bachelor/student accommodation, single/twin/triple sharing…) **plus** a place-type sweep (hostel, guest house, lodging…);
- whenever a cell comes back "full", it **splits it into four and searches again, recursively** (down to ~80–160 m), until nothing is being cut off;
- classifies each result from its name *and* Google category: **match** (PG/hostel/co-living/dorm in the name or category), **possible** (weaker signals like "Residency", "Stay", "Boys…" on a lodging place) — both appear on the map. Borderline stuff goes to **⋯ → Review rejected candidates** so you can promote anything it got wrong. Nothing is silently discarded except obviously unrelated places (shops, restaurants…);
- the **grid button** on the map shows exactly which areas were scanned (green = fully covered, amber = still full at the finest zoom).

Pick **Exhaustive** if the final summary mentions saturated cells.

## What comes from Google vs. what you enter

| From Google (automatic) | You enter (autosaved) |
|---|---|
| Name, address, location, category | Rent: single / twin / triple × AC / non-AC, deposit |
| Rating + review count, top reviews (on demand) | AC yes / no / optional |
| Phone, website | Breakfast / lunch / dinner, amenities |
| Walking + driving distance and time PG → entrance (real routes) | Email, contact person, status, visit date, notes, your own rating |

Google Maps **does not publish email addresses or rents**, so those are manual fields.
Driving time is "typical" by default; **Settings** can switch it to a weekday 9:30 AM traffic forecast.

## Cost

Google bills per API call, with a free monthly allowance per product (at the time of writing, for example: 5,000 Text Search Pro calls and 1,000 Place Details Enterprise calls per month). A *Standard* scan uses roughly 1–2k Text Search calls; the scan dialog shows an estimate and has a **hard cap** on calls. Check <https://developers.google.com/maps/billing-and-pricing/pricing> for current numbers.

## Files

```
index.html        app shell
css/styles.css    light theme
js/classifier.js  PG / hostel / co-living detection (unit-tested: node tests/classifier.test.js)
js/scanner.js     adaptive grid scanner (Places API)
js/routes.js      walking & driving directions (Routes API)
js/google.js      Maps loader, details, reviews, campus lookup
js/map.js         map layer: campus, gate, rings, pins
js/store.js       state, filters, persistence
js/ui.js          list, detail panel, dialogs
```

## Troubleshooting

- **Grey map / "Google rejected the API key"** → billing not enabled, an API from step 2 isn't enabled, or the *Websites* restriction doesn't include the exact address in your browser bar (`http://localhost:8080/*`).
- **Scan stops immediately** → *Places API (New)* isn't enabled (the old "Places API" doesn't work).
- **Directions missing** → enable *Routes API*, then press **Directions** in the top bar.
