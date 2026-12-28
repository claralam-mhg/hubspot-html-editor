# HubSpot HTML Editor

Lets MoneyHero's PCT team change HubSpot comparison pages (ranking, offers, tags, links, page text, premiums, banners) without editing code by hand. The tool writes the new module code, checks it, and PCT pastes it back into HubSpot. Publishing stays manual, in HubSpot.

**Live tool:** https://claralam-mhg.github.io/hubspot-html-editor/

## How PCT uses it

1. Pick the page tab, then the module that holds what needs changing.
2. Press **Load live version**. Or paste the module's code from HubSpot if the live copy is out of date, or if someone published in the last 15 minutes.
3. Make the change in the form.
4. Read **Check before you copy**, press **Copy new code**, paste it over that module in HubSpot, then preview and publish.

## Hide or remove a product (every page, 2026-12-08)

- **Hide** (the *Hide* button in Ranking, or *Show on the page* in the product form): the product stays in the code as `enabled:false` and drops off the page, its filters, counts, compare and any banner linked to it. *Show* brings it back. Use this for anything that may return, such as a paused offer.
- **Remove** (*Remove from the page…* at the foot of the product form, with a confirm): deletes the product from the code. Use it for plans the provider has stopped selling. *Undo remove* works until you copy; after that, the way back is HubSpot's revision history. On OSI the plan is unticked from every reward automatically.
- The page only drops a hidden product if the product-data module filters the list right after it is defined. CI has had that line since 2026-09-28 and the D11 game script does it itself. On Life, OSI, VHIS and PA the tool adds one marked line (`/* PCT editor: products switched off … */ P=P.filter(…)`) the first time a product is hidden. It is the only change the tool ever makes outside the product list, and it lives in product-data so a hide can never be half-published.
- Checks: a product missing from the code blocks the copy unless it was removed with the button; `enabled:false` typed by hand into a module without the filter line blocks the copy (it would still show); removing every product is refused.

## How it stays safe

- **Copying is blocked when the code would break the page:**
  - the code wouldn't run, or the Google structured data or CSS is broken
  - something other code relies on was removed (an id, class, data attribute, function or variable)
  - a product went missing, a link isn't https, or a required field is empty
- **Only the changed value is rewritten.** Everything else in the module is left exactly as it was.
- **Load live version starts from what's actually live.** A GitHub job reads the live page every ~15 minutes, so the tool never works from an old copy in a repo.

## Files

| File | What |
|---|---|
| `engine.js` | product-data: parse, reorder, field edits, checks |
| `modules.js` | other modules: text/link/image fields, banners, data tables, safety checks, live-page extraction |
| `review.js` | builds the new code and decides whether Copy is allowed |
| `excel.js` | reads a whole sheet pasted from the RP Product Details Excel and matches it to the page |
| `pages.js` | pages, their modules (in live order), field labels, rules |
| `app.js` + `app.src.html` | the screen; `build.mjs` bundles everything into one HTML file |
| `scripts/snapshot.mjs` | reads the live pages into `live/<page>.json` (run by the GitHub job) |
| `test.mjs` + `fixtures/` | 291 tests against real modules, saved copies of each live page, and real RP Product Details Excel exports |
| `design/` | MoneyHero design-system fonts and tokens (from the `mhg-design` skill) |

```bash
node test.mjs     # must say 0 failed
node build.mjs    # writes dist/index.html
```

## GitHub job

`.github/workflows/deploy.yml` runs on every push, every 15 minutes, and on demand (Actions → Build and publish → Run workflow). If the tests fail, nothing is published. If the live page can't be read, the tool asks PCT to paste instead.

GitHub pauses scheduled jobs in a repo with no commits for 60 days. If the live copy stops refreshing, re-enable it under Actions.

## Pages covered

Life Insurance (繁中 + EN), Critical Illness, Overseas Student Insurance, VHIS. VHIS product data (module 08) is edited here, not from the Excel (2026-10-15).

**Personal Accident 個人意外** (2026-11-30, new vertical, built in `projects/mh_pa`): same layout as VHIS. Product data (08) covers plan name, 醫療保障 type (the filter), tags, offer, apply link, ranking and premiums by age × 職業類別; the Premiums tab imports the PA Excel "Premium" sheet (plans matched by the row-2 name; "PRODUCT NOT SHOWN" never removes a price that is on the page). 09 behaviour edits provider logos. Coverage rows, documents and new plans are "Edit code directly". The live URL in pages.js (`/zh/insurance/personal-accident`) is the planned slug until the page is published.

**PA discounts 折扣** (2026-12-28): PCT adds a discount to any PA plan from *Discounts 折扣* under Common changes, or *Add a discount* in the product form. Pick the plan, type the % off (the tool fills every age and occupation, to the cent) or leave it empty and type/paste prices, choose *every year* or *first year only* (the wording next to the price), set the last day, copy. *Remove discount* goes back to the full premium. The Excel import reads the "Discounted Premium" columns. Blocked: no wording chosen, no prices, a discounted price that is not lower. Warned: no last day, ages without a discounted price. The page shows this from module 09 of 28 Dec 2026 onwards. The offer text, code and end date boxes now also show on plans that have no offer yet.

**OSI rewards 獎賞** (2026-11-30): product-data › Rewards tab edits `var REWARDS` (filter text, accordion title, gift value, image, last day, T&C link, tick list of eligible plans) and adds new rewards. It shows each reward's ad link (`?reward=<code>`); the code is locked once created. Optional tab: a product-data module from before the 30 Nov page update has no REWARDS and still opens. Blocks unknown plan ids, non-https links, bad dates and bad codes; warns when a live reward has no T&C.

**D11 CC 雙11 campaign** (2026-10-27) is a hosted file, not a module: the eligible cards live in `var CARDS` inside `hubfs/assets_moneyhero/campaign-game/d11-game-deck.js`. PCT loads the live file (or chooses one downloaded from HubSpot Files), edits rewards / gift list / end date / CTA / apply link / order / show-hide, then **Download**s the new file, **Replace**s it in HubSpot Files, opens module 2 (**custom HTML module**), pastes the page's module from HubSpot, presses **Point to the new file** (sets the new `?v=` on the script link, nothing else) and pastes the new code back. Module 2 can also be edited on its own, e.g. to add the T&C link. The snapshot job skips this page. Rebuilding the campaign (`campaigns/mh_cc_d11_campaign/build.mjs`) regenerates CARDS from `src-deck/cards.json`, so re-capture `cards.json` from the live file before a rebuild or PCT's edits are lost.

## D11: daily offer update for PCT

Each morning at 09:30 `campaigns/mh_cc_d11_campaign/tools/daily-sync.mjs` (on Clara's Mac) checks the 13 cards against the
MoneyHero product pages: gifts, offer end date, 獎賞＋迎新總價值, 推廣碼 and the 申請 link. When the live
`d11-game-deck.js` is behind, it writes the new file, the module code and a change summary to `d11-sync/` here and pushes;
the deploy copies `d11-sync/` next to the editor. The D11 tab then shows **Offer update ready** with the summary, a
download button and the upload steps, until the live files on moneyhero.com.hk match it.

