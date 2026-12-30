# Tharunam Ops design system

Material Design 3, applied to compact windows first (phones at 360 dp), because shop staff use Android phones in
bright, busy kitchens and the office uses the same app on laptops. Operate mode: the screen exists to get a task done.
Calm, legible, one idea per card. Tokens live at the top of `web/src/styles.css`; this file explains them.

## Colour

Light scheme only (shops are bright). Built from Tharunam green with the amber of the த mark as tertiary.

| Role | Value | Use |
|---|---|---|
| primary / on-primary | `#25684f` / `#fff` | Filled buttons, active tab, links, focus ring |
| primary-container | `#aef0d0` | Done steps |
| secondary-container | `#cde9dc` | Chosen option, tile icon, tonal button, picked item |
| tertiary | `#7a5900` | Waiting badges |
| error / error-container | `#ba1a1a` / `#ffdad6` | Danger text, red badges, "take up with vendor", error boxes |
| success-container | `#b7f1bf` | "Reconciled", ok chips |
| warning-container | `#ffddb0` | "Check our entry", recount rows, waiting chips |
| info-container | `#dae2ff` | Hints |
| surface | `#f5fbf6` | Page |
| surface containers | lowest `#fff`, low `#eff5f0`, base `#e9efea`, high `#e4eae5`, highest `#dee4df` | Cards, tiles, app bar, sheets, dividers |
| on-surface / variant | `#171d1a` / `#3f4945` | Text / secondary text |
| outline / variant | `#6f7975` / `#bfc9c3` | Field and button borders / card borders |
| inverse surface | `#2c322f` | Snackbar |

Rules: hierarchy comes from tonal surfaces, not shadows. Status is always a word plus a colour, never colour alone.
Severity on the owner board is a coloured dot in one list, not a red card per alert. No coloured side stripes.

## Type

Roboto with Noto Sans Tamil and Noto Sans Devanagari (loaded from Google Fonts, system fallback). Base 16 px.
Headline small 24/32 for page titles, title large 22/28 for sheet titles and the greeting, title medium 16/24 (500)
for section heads, title small and label large 14/20 (500) for buttons, tabs and field labels, body 16/24,
body small 12/16 for hints. Numbers use tabular figures.

## Shape, spacing, size

4 dp grid. Page margin 16 (24 from 700 px). Corners: fields 4, chips and options 8, cards and tiles 12, big
buttons 16, sheets 28 (top corners on phones), buttons and badges fully round. Touch targets at least 48 dp
(40 dp for small buttons in dense rows). Fields 52 dp tall, outlined.

## Components

- Top app bar: surface container, logo tile, title, menu icon. No dark band.
- Buttons: filled (primary action, one per view), outlined (default), tonal, text (ghost), danger (outlined, red text).
- Home tiles: elevated cards with an icon in a secondary-container square, title, one-line hint, badge top right.
- Dashboard numbers: at most three headline tiles (32 px figure at the end, what it is made of under the label); red container only when
  money was lost; “—” with the reason when it cannot be known, never a false ₹0. Lists and tables, no charts.
- Record cards (`.card.link`): name and amount on the first line, one muted line of facts, then status chips.
- Signature: outlined white pad, 160 dp tall, *Clear* below; the button says what is still missing until it can be saved.
- Tabs: primary tabs with a 3 dp rounded indicator.
- Options (`Choice`, `seg`, language): outlined; the chosen one fills with secondary-container (with a tick for choices).
- Bottom sheets: 28 dp top corners, drag handle, title large heading, close icon; centred dialog from 700 px.
- Snackbar: inverse surface, bottom, 3 s; red or amber container for problems.
- Icons: Material Symbols Rounded, inlined as SVG paths in `web/src/icons.ts` so they work offline. Add one by copying its
  path from `@material-symbols/svg-400/rounded/<name>.svg`.

## States and motion

State layers: hover 8 %, pressed 12 % of the content colour. Focus: 3 px primary ring. Disabled: 38 % text, 12 % fill.
Motion: standard easing `cubic-bezier(.2,0,0,1)` at 200 ms for state changes; sheets and menus enter with the emphasized
decelerate curve (250 to 400 ms). All entrance motion is off under `prefers-reduced-motion`.
