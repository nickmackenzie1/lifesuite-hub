# Design rules for the House

How every app in the suite looks, reads and behaves. Read this before you design or build a screen. If something here
is wrong or missing, change it in a pull request and say why; the rules are meant to grow.

The first sketch of the look is the "LIFE SUITE hub sketch" design canvas (the front room, and one app's page).
`design/tokens.css` has the values below as CSS variables.

## The feeling

Library set the tone, and the suite follows it: **a quiet government archive in a house where something is slightly
off.** Think a well-run records office after hours: black and white, typed labels, everything filed, one orange light
left on. Uneasy, never creepy. Dry, never mean. It should feel like the house has a very organised, slightly too
self-aware filing clerk.

And Kubrick (user, 2026-11-30: "love the lines, stanley kubrick ya know"): **perfect symmetry, one-point perspective,
hairlines everywhere, a Futura-style capital typeface with wide tracking, cold and exact spacing.** Things are centred
on purpose.

Three words to check a screen against: **filed, calm, dry.**
- *Filed:* everything has a place, a label and a number. Nothing floats.
- *Calm:* nothing shouts, flashes, counts down or nags (see Calm, below).
- *Dry:* the words have a straight face. The humour is in the understatement.

## Names

**Every app is named after a room or a thing in a house.** One plain word that anyone in the family understands
without explaining (user, 2026-11-30). The suite itself is **the House** (`mackenzie.house`); each app lives at
`<name>.mackenzie.house`.

| App | Name | What it is |
|---|---|---|
| The hub | **Hub** | Members, app access, updates, plugins. Stays "Hub". |
| Movies and records | **Library** | The shelf. |
| Music (was CRATE DIGGER) | **Stereo** | Radio, charts, the records' radio life. |
| Tasks and life admin (was THING) | **Desk** | Lists, plans, the life admin. |
| Recipes | **Kitchen** | Recipes, meal plans, the grocery list. |
| House manual (`mackenzie.wiki`) | **Manual** | Paint colours, filter sizes, the water shut-off. |
| Kitchen screen | **Corkboard** | What's pinned up today. |
| Kids' art archive | **Fridge** | Where every drawing ends up. |
| Chore chart | **Stickers** | Stickers, not points. |
| Budget | **Ledger** | Plain and serious, no jokes. |
| Cameras | **Porch** | The door and the driveway. |
| Documents (Paperless-ngx) | **Cabinet** | The filing cabinet. |
| This day, across the House | **Almanac** | A record of days. |
| Photos (Immich) | **Photos** | Plugged in, so it keeps its own name. |

- The plain name is what the switcher, the address and the hub show. An app may keep its old name as character inside
  itself (CRATE DIGGER across Stereo's own header, THING inside Desk): plain label first, character underneath.
- A new app: pick the room or object it would live in. If you have to explain the name, pick another.

## Colour

Dark by default. One accent. Colour is for meaning, not decoration.

| Token | Value | Use |
|---|---|---|
| `--ls-ground` | `#0E0E10` | The page. Near-black, not pure black. |
| `--ls-raised` | `#151518` | Cards and panels that sit on the page. |
| `--ls-line` | `#2A2A2E` | Hairlines, dividers, quiet card borders. |
| `--ls-line-strong` | `#3A3A40` | Dashed borders, secondary button borders. |
| `--ls-text` | `#EDEAE3` | Main text. Warm paper white, not pure white. |
| `--ls-text-2` | `#B8B4AC` | Body copy and descriptions. |
| `--ls-text-3` | `#9A968E` | Labels, metadata, footers. The faintest text allowed. |
| `--ls-accent` | `#F28C38` | The one orange light: primary buttons, "something new", the current thing. Kubrick orange (*2001*, *A Clockwork Orange*); warm, not an alarm. |
| `--ls-accent-soft` | `#F7A866` | Links. |
| `--ls-on-accent` | `#0E0E10` | Text on the accent. |

Rules:
- **One accent per screen, used sparingly.** If three things are orange, none of them is special.
- **No red, ever, for status.** Errors and warnings use plain words and the normal text colours; something that needs
  attention gets the accent, not an alarm colour.
- **No text fainter than `--ls-text-3`** (it passes 4.5:1 on the ground). Don't invent a lighter grey for "subtle".
- No gradients, glows or drop shadows. Flat surfaces, hairlines.
- **Light mode** (for the kitchen screen in daylight, printing): ground `#F2F0EA`, text `#141416`, the same orange
  darkened to `#A8480A` so it still passes. Same rules.
- **Why not red:** tried and rejected 2026-11-30. It reads as an alarm (every "update ready" would look like an
  error) and, next to the Kubrick look, as horror. Orange does the same job calmly.

## Type

Three faces, three jobs (all on Google Fonts; Jost replaced Archivo Black on 2026-11-30 for the Kubrick look):

| Face | Job | Notes |
|---|---|---|
| **Jost** (Futura-style) | App names and page titles | Capitals, 700–800, wide tracking (0.16–0.18em). Centred. Never for body text. |
| **IBM Plex Mono** | Labels, file numbers, versions, metadata | UPPERCASE, 12–13px, letter-spacing 0.08–0.12em. The "typed label on a folder". |
| **Inter** | Everything you read | 14–17px, line-height 1.5–1.6. |

- App names are plain words with a capital: Hub, Library, Stereo, Desk. An old name kept as character inside an app
  (CRATE DIGGER, THING) keeps its own spelling there.
- Section headings are mono labels (`ON THE SHELF`, `PATCH NOTES`), not big headings. One big title per page.
- Numbers that change (versions, counts, times) are in mono so they line up.

## Layout

- **Filed:** a top bar with the app name, where you are as a breadcrumb in mono (`LIFE SUITE / APPS / CRATE DIGGER`),
  then one title, then sections, each with a mono label.
- **Room numbers** are the suite's signature: a small accent mono label above a page title (`ROOM 03 · MUSIC`). Each
  app has its own number; the hub keeps the list. (A `FILE 001` label on the House itself was tried and dropped.) Use them on page titles, not everywhere.
- Spacing on an 8px grid: 8, 16, 24, 32, 40, 64. Pages get 32–48px padding; cards 18–22px.
- Content width up to about 1180px, centred. Every page works at phone width: rows wrap, side panels stack.
- Square corners. Hairline borders. No rounded pills, no cards floating on shadows.
- **Lines carry the layout:** registers of rooms are grids of hairlines (cells share borders, like a ledger), sections
  are divided by full-width rules, the page is framed by a heavier rule at top and bottom.
- **Symmetry:** titles, room names and the main navigation are centred; three-part header and footer rows (left,
  centre, right).
- **No decoration behind titles** (a perspective corridor of lines was tried and dropped 2026-11-30): lines divide and
  frame things; they never sit behind text for effect.
- **No redaction bars** or fake-classified gimmicks (tried 2026-11-30, didn't land). The archive feeling comes from
  labels, numbers and lines, not from pretending things are secret.

## Components

- **Cards.** Solid border = something that's here and ours. **Dashed** border = plugged in from outside (Immich,
  cameras), or not installed yet. The current or newest thing gets the accent border.
- **Buttons.** Primary: accent background, ground-coloured text, square. Secondary: transparent with a
  `--ls-line-strong` border. At least 44px tall. Plain verbs: "Install", "Update to 0.2.5", "Open the app".
- **Toggles and checkboxes.** Native inputs with `accent-color: var(--ls-accent)`, with a real `<label>`.
- **Notices** (patch notes, announcements): a row with a mono kind label on the left (`PATCH NOTES`, `NEW ON THE
  SHELF`) and the title and text on the right, divided by hairlines.
- **Icons:** Lucide, outline, at text size. Icons support a label; they don't replace it.

## Words

The voice is a dry archivist who likes you.
- **Plain first, joke second.** The label says exactly what it is; a joke may live in the description line underneath,
  never in the button or the label. "Update to 0.2.5" is the button. "It can wait" is the aside.
- **Understate.** "Older releases fold away here. They happened. We don't talk about them." Not exclamation marks.
- **No humour where it could hurt or confuse:** cameras, money, health, anything about the kids' safety, sign-in
  problems, and anything where something went wrong with your data. Those screens are plain and kind.
- **Real data only.** No AI-written text, no invented numbers, no filler. If a fact isn't known, show a placeholder
  while designing (`[VERSION]`) and nothing in the real app.
- Sentence case for buttons and text; mono labels in capitals.
- No emoji anywhere.

## Calm (from the suite rules)

- No badge counts, no red dots, no "3 updates!" Updates say "0.2.5 is ready" in the accent, and "it can wait".
- No countdowns, no streaks, no guilt ("You haven't…").
- Nothing auto-plays, flashes or moves unless you asked for it. Respect reduced motion.
- Reminders (the house manual's furnace filter) are gentle and dismissable, and never come back angrier.

## Accessibility (not optional)

- Text meets 4.5:1 (3:1 for 24px and larger). The tokens above already do; don't go fainter.
- Real buttons, links and inputs with labels. Everything works with the keyboard.
- Touch targets at least 44px.
- Colour never carries meaning alone: the dashed border, a label or a word goes with it.

## Each app inside the suite

- **The frame is shared:** top bar, breadcrumb, file number, type, colour, components, words.
- **The inside can have character.** CRATE DIGGER's themes and Library's skins can change the look of an app's own
  content, but the frame, the calm rules and accessibility always hold.
- Each app's own design notes (its CLAUDE.md or HANDOFF.md) point here and only add what's specific to it.

## Open questions

- Does each app get its own accent inside itself (Library keeping its purple), or is orange the only accent?
- The House's logo (Library's "gap" logo, a shelf of books with one missing and glowing, set the bar).
- File numbers: who gets which (the sketch used 001 for the house and 003 for CRATE DIGGER).
