# Tharunam Ops design system

For phones first (360 px), because shop staff use Android phones in bright, busy kitchens; the office uses the same app on
laptops. The screen exists to get a task done: calm, legible, one job at a time. Tokens live at the top of
`web/src/styles.css`; this file explains them.

## Colour: one job each

Light scheme only (shops are bright).

| Colour | Values | Means |
|---|---|---|
| Signboard blue | `#1a4687` on white, deep `#0f2b57`, pale `#dde8f8` | You can press this, or this is where you are |
| Green | `#146c3a`, pale `#d9f2e2` | Good, done, paid |
| Amber | `#8a5200` text, pale `#ffecc8`, badge `#f5b52e` | Waiting for someone |
| Red | `#b3221d`, pale `#fde4e1` | Wrong, short, money lost |
| Cool greys | page `#f3f5f8`, records `#fff`, text `#141a24` / `#4c5566`, lines `#d5dae3` | Everything else |
| த yellow | `#f5b52e` with deep blue | The logo tile and app icon only |

Why not green for the brand any more: green was the colour of buttons and links and also of "good", so a green word could be
either. Now a green, amber or red mark always says something about the business. Never use the three for decoration or for buttons.
Status is always a word plus a colour. Text contrast is at least 4.5:1. No coloured side stripes, no gradients on text.

## Type

Anek (Ek Type, OFL), one family drawn for Latin, Tamil and Devanagari, so the three languages look like one app. The files are in
`web/src/fonts` and load by script, so it works offline and nothing is asked of Google. Base 17 px (16 in Tamil), nothing under
14 px except bar labels and badges. Page title 22/650, section 18/650, the one big figure 46/700. Figures are tabular.

## Moving around

- Phones: a bar at the bottom with the four or five places that role uses most (`web/src/nav.tsx`). It is always there, except
  on single tasks (receiving, a delivery note, one bill) where the task's own button takes the place.
- From 960 px: the bar becomes a side panel listing every section.
- Owner and admins open on the Dashboard and *Home* always means the Dashboard. The full list of sections is *More*.
  Everyone else opens on their own list of jobs.
- One header per screen (`Page`): back arrow, title, at most two actions, account button (language, install, sign out).

## Pieces

- Records (`Table` on phones, `ul.rows`): one white block with a line between records: name and amount, one line of facts, then
  status words. Columns say their part with `p`: `title`, `amount`, `chip`, `bare` (no label), `hide` (laptop and file only).
  From 760 px the same data is a real table.
- `compare`: tables whose point is comparing numbers across rows stay tables on phones, with the first column pinned.
- Totals (`.stats`): one block split by hairlines; an odd first figure takes the full width.
- Dashboard (`.takings`): money in first and largest, against the same period before; then food and slippage. The slippage part
  turns pale red only when money was lost; “—” with the reason when it cannot be known, never a false ₹0. Length bars compare
  shops. No other charts.
- `seg`: a track for one of a few; the chosen one is raised. `Choice`: bigger boxes with a tick.
- Buttons: filled blue (one per view), outlined, tonal (an action on one record, such as *Mark paid*), text, danger.
- Sheets from the bottom on phones, centred from 700 px, the action fixed at the foot.
- Loading shows grey blocks in the shape of what is coming. Snackbar sits above the bar.
- Icons: Material Symbols Rounded as SVG paths in `web/src/icons.ts`. Add one from `@material-symbols/svg-400/rounded/<name>.svg`.

## Size, states, motion

Page margin 16 (24 from 760). Corners: controls 10, blocks 14, dashboard panel 18, sheets 24. Targets 48 px, 40 at the least in dense rows.
Hover 7 %, pressed 13 % of the content colour; focus is a 3 px blue ring. 180 ms for state changes, sheets 250 to 400 ms, all
off under `prefers-reduced-motion`.

## What this is based on

- Navigation in view beats navigation behind a menu: https://www.nngroup.com/articles/hamburger-menus/
- Three to five places in a bottom bar, side navigation on large screens: https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
- Tables on phones, pinned first column: https://www.nngroup.com/articles/mobile-tables/
- Amounts by position and length, colour second: https://www.nngroup.com/articles/dashboards-preattentive/
- Neutral screens with colour kept for status: https://shopify.dev/docs/apps/design-guidelines/visual-design
- The typeface: https://github.com/EkType/Anek
