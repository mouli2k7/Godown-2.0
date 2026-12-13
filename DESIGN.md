# HP Gas Dealership Operations System: Design Guide

| | |
|---|---|
| **Version** | 1.0 |
| **Date** | December 2026 |
| **Companion to** | [README.md](README.md) (requirements, phases, build approach) |
| **Used by** | Anyone, or any AI coding tool, building the pages |
| **Colour status** | Our own values, inspired by the blue, red and white of HP Gas branding. **Not official brand values** |

> This file is the single source of truth for how the website looks and reads. The README says what to build; this file says how it should look and feel. If they disagree about requirements, the README wins. If they disagree about look and feel, this file wins. When a design decision changes, keep the original and add the new decision beside it.

---

## 1. Design brief

**Who uses it.** About 20 people in and around an HP Gas dealership in Rajahmundry: the owner (admin), office staff, delivery agents, drivers and godown staff. Many are not technical. The owner reviews everything from a desktop; the godown and delivery staff work on phones and tablets, often standing, often in a hurry.

**What it must do well.**

1. Make numbers (cylinders, hours, trips) instantly readable and hard to misread.
2. Keep full and empty cylinders visibly separate everywhere.
3. Make it obvious when something is confirmed and when it is not.
4. Be calm and uncluttered. A busy godown does not need a busy screen.

**Colours the owner asked for.** White as the base, with blue and red as accents (the colours of HP Gas).

### The idea: ledger paper

Every dealership keeps a ledger book: white paper, pale blue ruled lines, entries in blue ink, and a red margin line down the left. This design borrows that look because it fits the colours and the work. A stock ledger is the heart of the system (README Phase 3), so the screens should feel like a well-kept ledger that happens to be on a screen.

What that means in practice:

- **White paper.** Nearly every surface is white. Pale blue ruling lines, not boxes and shadows, separate rows and sections.
- **Blue ink.** Headings, links, buttons, figures and the active menu item are blue.
- **Red margin.** A thin red double line runs down the left of every ledger table. Red otherwise appears only where something needs attention.
- **Stamp of confirmation.** When a fingerprint confirms a transaction, a "Confirmed" stamp settles onto the screen. This is the only decorative motion in the product.

The red margin is the memorable thing. Everything around it stays quiet.

---

## 2. Colour

### Proportions

| Colour family | Share of a typical screen |
|---|---|
| White and pale neutrals (paper, ruling lines, ink text) | about 85 to 90% |
| Blue | about 8 to 12% |
| Red | under 3% |

### Palette

| Token | Hex | Used for | Contrast |
|---|---|---|---|
| `--paper` | `#FFFFFF` | Page and panel background | |
| `--paper-tint` | `#F6F8FB` | Sidebar, table header band, quiet sections | |
| `--ink` | `#101B2E` | Body text | 17.2:1 on white |
| `--ink-muted` | `#4B5B73` | Secondary text, labels, captions | 6.9:1 on white |
| `--ink-faint` | `#66758C` | Placeholder text only | 4.7:1 on white |
| `--blue-600` | `#0A4DA2` | **Primary blue.** Buttons, links, headings accents, full-cylinder chip | 8.1:1 on white; white text on it 8.1:1 |
| `--blue-700` | `#083E83` | Button hover, text on pale blue | white text on it 10.4:1 |
| `--blue-800` | `#062F65` | Button pressed | |
| `--blue-500` | `#1B63C6` | Keyboard focus ring | 5.8:1 on white |
| `--blue-100` | `#D9E6F8` | Selected row, focus halo | |
| `--blue-50` | `#EEF4FC` | Row hover, active menu item, info panels | blue-700 text on it 9.4:1 |
| `--rule` | `#CFDDF2` | Ledger ruling lines (decorative) | |
| `--red-600` | `#D3262E` | **Primary red.** Alert icons, discrepancy figures, destructive confirm button | 5.1:1 on white; white text on it 5.1:1 |
| `--red-700` | `#B01E25` | Red text on pale red or white, destructive hover | 6.9:1 on white; 6.1:1 on red-50 |
| `--red-100` | `#F8D2D4` | Pale red borders | |
| `--red-50` | `#FDEDEE` | Pale red backgrounds for problems | |
| `--margin-red` | `#E5787E` | The ledger margin line (decorative only) | |
| `--border` | `#D9E1EC` | Panel and divider borders | |
| `--border-input` | `#7C8CA5` | Form field borders | 3.4:1 on white |

Every text and background pairing above was checked against WCAG 2.1 AA (4.5:1 for text, 3:1 for field borders and icons).

### Status colours (added beyond the three brand colours)

Stock and attendance have more states than blue and red can carry clearly, so two status colours are added. They appear only inside badges and alerts, never as decoration.

| Token | Hex | Used for | Contrast |
|---|---|---|---|
| `--green-700` | `#1B6E37` | Confirmed, present text and icon | 6.3:1 on white; 5.5:1 on green-50 |
| `--green-50` | `#E6F4EA` | Confirmed badge background | |
| `--amber-800` | `#7A4A00` | Pending, incomplete text and icon | 6.8:1 on amber-50 |
| `--amber-50` | `#FFF4D6` | Pending badge background | |
| `--amber-300` | `#F2C14E` | Pending badge border | |

> **Strict three-colour option.** If the owner prefers only white, blue and red, drop green and amber: Confirmed becomes a blue badge with a check icon, Pending becomes a grey badge with a clock icon, and problems stay red. Keep the original idea and the new decision both in the change log if this is switched.

### How colour is used

**Blue**

- One filled blue button per screen section (the main action). Other actions are outlined or plain text.
- Links are blue and underlined.
- The active menu item has pale blue background, blue text and a 3px blue bar on its left.
- Headings are ink (near black), not blue. Blue is for things you can act on, plus figures that matter.

**Red**

- Red means "look here". Do not use it for decoration or for large areas.
- Red is never a button fill except the final confirm of a destructive action (for example "Deactivate staff account" inside its confirmation dialog). Reject and Delete buttons elsewhere are outlined red.
- Red text always comes with an icon and words, never colour alone (for example "Short by 3" with a warning icon).
- The margin line uses the lighter `--margin-red`. It is decoration, so it never carries meaning on its own.

**Cylinder states.** These are used everywhere quantities appear. Colour is never the only signal: each has a label and an icon.

| State | Look | Icon |
|---|---|---|
| Full | Solid `--blue-600` chip, white text | Solid cylinder |
| Empty | White chip, 1.5px `--blue-600` border, `--blue-700` text | Outline cylinder (hollow) |
| Damaged | `--red-50` background, `--red-700` text, `--red-600` border | Warning triangle |
| Missing or disputed | `--red-50` background, `--red-700` text, dashed `--red-600` border | Question mark |

**Status badges**

| Status | Colours | Icon |
|---|---|---|
| Confirmed, present | `--green-50` background, `--green-700` text | Check |
| Pending, incomplete | `--amber-50` background, `--amber-300` border, `--amber-800` text | Clock |
| Not confirmed, failed, discrepancy | `--red-50` background, `--red-700` text | Cross |
| Information, prototype | `--blue-50` background, `--blue-700` text | Info |

---

## 3. Typography

Two free, open-licence families (both on Google Fonts), clearly different from each other. Bundle the font files in `assets/fonts/` so the site works without internet.

| Role | Family | Why |
|---|---|---|
| Headings and big figures | **Barlow Condensed** (600, 700) | Condensed, sturdy letters in the spirit of road signs and stencilled cylinder numbers. Quantities stay large without taking much width |
| Body, forms, tables | **Source Sans 3** (400, 600) | Open, highly readable at small sizes, good number shapes |
| Telugu (if added later) | **Noto Sans Telugu** | Fallback so Telugu text displays properly |

```css
--font-display: "Barlow Condensed", "Arial Narrow", "Noto Sans Telugu", sans-serif;
--font-body: "Source Sans 3", "Noto Sans Telugu", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
```

| Use | Family | Size / line height | Weight |
|---|---|---|---|
| Page title | Display | 2.25rem (36px) / 1.1 | 700 |
| Section heading | Display | 1.5rem (24px) / 1.2 | 600 |
| Subheading | Body | 1.125rem (18px) / 1.35 | 600 |
| Body text | Body | 1rem (16px) / 1.55 | 400 |
| Table text, helper text | Body | 0.9375rem (15px) / 1.45 | 400 |
| Caption | Body | 0.8125rem (13px) / 1.4 | 400 |
| Total figure (tally strip) | Display | 3rem (48px) / 1 | 600 |
| Quantity input (godown) | Display | 3rem (48px) / 1 | 600 |
| Kiosk clock | Display | 4.5rem (72px) / 1 | 500 |

Rules:

- Never go below 13px. Body text is 16px minimum.
- Labels, column headings and buttons use **sentence case** ("Full cylinders out"), not all capitals.
- Use `font-variant-numeric: tabular-nums` on every column of numbers so digits line up. Big single figures in the display font do not need it.
- Keep paragraphs under about 70 characters wide. Forms are at most 36rem wide.
- Do not use a monospace font.

---

## 4. Spacing, shape and depth

| Token | Value | Use |
|---|---|---|
| Spacing scale | 4, 8, 12, 16, 24, 32, 48, 64 px | Every margin, padding and gap. Nothing in between |
| `--radius-chip` | 6px | Badges and chips |
| `--radius-control` | 10px | Buttons and form fields |
| `--radius-panel` | 14px | Panels, dialogs, bottom sheets |
| `--shadow-pop` | `0 8px 24px rgba(16, 27, 46, 0.14)` | Dialogs, menus and toasts only |

Depth comes from ruling lines and borders, not shadows. Panels have a 1px `--border` and no shadow. Do not use gradients, glass effects or decorative blur.

---

## 5. Layout and breakpoints

| Name | Width | Layout |
|---|---|---|
| Phone | up to 639px | One column. Top bar with a menu button. Godown and delivery roles also get a bottom tab bar (Dispatch, Return, Trips, More) |
| Tablet | 640 to 1023px | One or two columns. Sidebar collapses to an icon rail |
| Desktop | 1024px and up | Sidebar 240px plus content. Content is at most 1200px wide |

### App shell

1. **Prototype strip** (only while the prototype layer is in use, see section 11).
2. **Brand rule.** A 4px line across the very top of the page: blue for the first 88% of the width, red for the last 12%. This is the only brand mark besides the dealership name.
3. **Top bar.** Dealership name on the left (text, see section 9), then the role switcher (prototype only), then the signed-in person.
4. **Sidebar** (desktop). White, with a right border. Plain text items, 44px tall, with a line icon.
5. **Page header.** Title in the display font, a muted line under it (date, role or filters), actions on the right.
6. **Page body.** Sections separated by ruling lines and generous space, not by boxes.

### Godown mode

Screens for dispatch and return (and anything godown staff use on a phone) follow stricter rules:

- Primary controls are at least 56px tall; everything else at least 44px.
- One task per screen, shown as steps: agent, quantities, review, confirm.
- Full and empty quantities are always in separate, labelled blocks with their cylinder chips.
- The bottom tab bar stays visible; the main button sits above it, full width.

---

## 6. Components

### Buttons

| Type | Look | Use |
|---|---|---|
| Primary | `--blue-600` fill, white text. Hover `--blue-700`, pressed `--blue-800` | The main action. One per section |
| Secondary | White fill, 1.5px `--blue-600` border, `--blue-700` text. Hover `--blue-50` | Other actions |
| Quiet | No border, blue text, underline on hover | Low-priority actions |
| Danger outline | White fill, 1.5px `--red-600` border, `--red-700` text | Reject, deactivate (before confirming) |
| Danger confirm | `--red-600` fill, white text | Only the final button in a destructive dialog |

Height 44px (56px in godown mode), radius 10px, padding 0 20px. Disabled buttons are `--paper-tint` with `--ink-faint` text and say why in a line below.

### Form fields

- Label above the field, 15px semibold, in `--ink`. Mark optional fields with "(optional)", not required ones with an asterisk.
- Field height 48px, 1.5px `--border-input` border, radius 10px, white fill.
- Focus: border `--blue-600` plus a 3px `--blue-100` halo, and the standard focus ring in section 12.
- Helper text below in 13px `--ink-muted`.
- Error: border `--red-600`, an icon, and a message in `--red-700` that says what is wrong and how to fix it.

### Quantity stepper (godown)

A row of three: a 56px minus button, the number in 48px display font (still typeable), a 56px plus button. A cylinder chip (Full or Empty) and the label sit above it. The minimum is 0.

### Agent picker

A searchable list of delivery agents, one per 56px row, showing name and today's open trip count. The chosen agent is shown again, large, on the review screen.

### Ledger table (the signature component)

Used for stock movements, attendance history, trips and the audit log.

- White background, no outer box.
- Header row: sentence-case column names in 15px semibold, a 2px `--blue-600` line under it.
- Rows: 52px tall, a 1px `--rule` line under each. Hover: `--blue-50`. Selected: `--blue-100`.
- **Margin.** The first column (date, trip number or ID) has a double red line on its right edge.
- Numbers right-aligned with tabular figures. Negative or short quantities show a minus sign, `--red-700` text and a warning icon.
- Closing balances and grand totals: bold, a 2px `--blue-600` line above, and a double underline below the final figure.
- Column headers stay visible when scrolling (sticky).

```css
.ledger th:first-child,
.ledger td:first-child { border-right: 3px double var(--margin-red); }
.ledger tbody tr { border-bottom: 1px solid var(--rule); }
.ledger .total { border-top: 2px solid var(--blue-600); font-weight: 600; }
.ledger .total .figure { border-bottom: 3px double var(--blue-600); }
```

On a phone, each row becomes an entry: the ID or date in display font, then label and value lines underneath. The red margin line runs down the left edge of the whole list.

### Tally strip (replaces a row of dashboard cards)

One band, not four boxes: a 2px `--blue-600` line above and below, with figures separated by vertical `--rule` lines, like the totals line at the foot of a ledger page.

Each figure is in the display font at 48px with a short label below ("Full cylinders", "Empty cylinders", "Delivered today", "Open trips"). Full uses `--blue-700`, others use `--ink`. A shortfall or discrepancy figure uses `--red-700` with a warning icon. On a phone the strip becomes two columns by two rows with ruling lines between.

### Badges and chips

Radius 6px, 13px semibold text, a 16px icon on the left, 4px 10px padding. Colours as in section 2. Always include the word, never only the colour.

### Alerts and toasts

- **Alert:** a 4px bar on the left in the status colour, a pale background, an icon, one sentence of what happened, and (if it helps) one action.
- **Toast:** bottom centre on a phone, top right on desktop, `--shadow-pop`. Success disappears after 5 seconds. Errors stay until closed.

### Dialogs

Centred panel on desktop, bottom sheet on a phone, with `--shadow-pop`. Title, one or two sentences, and two buttons (the safe choice on the left). Used for destructive actions and for anything that changes confirmed records.

### Review screen

Shown before any fingerprint confirmation. A ruled summary of the transaction: who, what type (dispatch or return), full and empty quantities with their chips, and the time. A secondary "Edit" button and a primary "Confirm with fingerprint" button.

### Fingerprint panel

One panel with five states. The words matter as much as the look.

| State | Look | Message |
|---|---|---|
| Waiting | Blue outline fingerprint icon | "Ask Agent A to place a registered finger on the scanner." |
| Reading | The same icon with a gentle pulse | "Reading fingerprint." |
| Confirmed | The **Confirmed stamp** (section 10) with the time | "Confirmed. Dispatch saved at 10:42." |
| Not matched | Red alert panel | "Fingerprint not recognised. Nothing was saved. Try again or use another registered finger." |
| No connection | Red alert panel | "Not confirmed. The scanner lost its connection. Nothing was saved." with "Try again" and "Cancel dispatch" |

### Correction comparison

Two ruled columns side by side: "Original" (neutral, value struck through once approved) and "Requested" (`--blue-50` background). Under them: the reason, who asked and when. Approve is primary blue; Reject is danger outline. After a decision, the decision, time and person are added to the audit timeline.

### Audit timeline

A vertical blue line with small round markers. Each entry shows who, what, when, old value and new value. A rejected correction uses a red marker with the word "Rejected".

### Empty states

A simple outline cylinder drawing, one sentence saying what will appear here, and the action that fills it ("No dispatches yet today. Record the first dispatch.").

---

## 7. Key screens

Rough sketches. Follow the structure, not the exact spacing.

**Desktop: daily overview**

```
+----------------------------------------------------------------------+
| Prototype: sample data saved in this browser. Scans are simulated.   |
+======================================================================+  blue rule, red end
| [Dealership name]                    Viewing as: Admin v        (RK) |
+--------------+-------------------------------------------------------+
| Daily        | Daily overview                                        |
|   overview   | Saturday 12 December 2026                             |
| Staff        |                                                       |
| Attendance   | ----------------------------------------------------- |
| Stock        |  184 Full  |  96 Empty  |  142 Delivered  |  3 Open   |
| Trips        | ----------------------------------------------------- |
| Corrections  |                                                       |
| Reports      | Trips today                                           |
|              |  Trip   || Agent    | Out | Back | Delivered | Status |
|              |  T-0412 || Agent A  |  6  |  2   |    4      | Done   |
|              |  T-0413 || Agent B  |  5  |  -   |    -      | Open   |
+--------------+-------------------------------------------------------+
   || = the red double margin line
```

**Phone: dispatch (steps 1 and 3)**

```
+----------------------------+      +----------------------------+
| Dispatch                   |      | Review dispatch            |
| Agent > Quantity > Confirm |      | Agent A                    |
|                            |      | [Full] 5 cylinders out     |
| Who is taking cylinders?   |      | Saturday 10:41             |
| [ Agent A               v ]|      |                            |
|                            |      |  +----------------------+  |
| [Full] cylinders out       |      |  | Place finger on the  |
|  [ - ]    5    [ + ]       |      |  | scanner (simulated)  |
|                            |      |  +----------------------+  |
| [      Review dispatch   ] |      | [ Edit ] [ Confirm with    |
|                            |      |            fingerprint ]   |
+----------------------------+      +----------------------------+
| Dispatch | Return | Trips | More|
+----------------------------+
```

**Tablet at the entrance: attendance kiosk**

```
+----------------------------------------------------+
|==================================================== |
|                                                    |
|                     09:12                          |
|             Saturday 12 December                   |
|                                                    |
|        Place your finger on the scanner            |
|                                                    |
|   +--------------------------------------------+   |
|   | Last scan: Agent A, checked in at 09:11    |   |
|   +--------------------------------------------+   |
|                                                    |
|  Today || Name         | In    | Out               |
|        || Agent A      | 09:11 | -                 |
+----------------------------------------------------+
```

---

## 8. Layout notes by phase

The page lists are in each phase's **Viewable checkpoint** in the README. The visual rules for each group:

| Pages | Design notes |
|---|---|
| Style guide (Phase 0) | One long page showing every token, component and state in this file, on white. This is what the owner approves first |
| Login, dashboard shell, staff, audit log (Phase 1) | Establish the shell, ledger table and empty states. Login is a single centred panel on white with the brand rule above |
| Attendance and enrollment (Phase 2) | Kiosk uses the fingerprint panel and the largest type in the product. Enrollment shows three finger positions as a three-step progress with the text "Any one of these three fingers will work" |
| Stock (Phase 3) | Balances in a tally strip with cylinder chips; ledger as a ledger table; the physical count shows system figure, counted figure and the difference (red with a warning icon if not zero) |
| Dispatch and return (Phase 4) | Godown mode. Dispatch and return have the same layout so staff learn it once |
| Corrections (Phase 5) | Correction comparison and audit timeline |
| Daily report and planning (Phase 6) | Tally strip at the top, ledger tables below. Planning shows a worked sum: available, incoming, demand, then the shortfall in red |
| Responsive polish (Phase 7) | Check every page at 360px, 768px and 1280px |

---

## 9. Words in the interface

Words are part of the design. Keep them short, plain and in sentence case.

- **Buttons name the action:** "Save dispatch", "Send correction request", "Approve correction". Not "Submit" or "OK".
- **The same action keeps the same name** from button to message: the button "Confirm dispatch" leads to "Dispatch confirmed".
- **Errors say what happened and what to do.** They do not apologise or blame. "Return not saved. The agent has no open trip. Start a dispatch first."
- **Empty screens invite action** (see empty states).
- **Say "not confirmed" clearly** whenever a fingerprint step fails or the connection drops. Nothing is ever shown as saved when it was not.
- **Use the dealership's own words:** godown, dispatch, return, empty, full, trip.
- No jargon such as "payload", "sync", "token" or "null". No exclamation marks.
- Keep text out of images so a Telugu version stays possible (see open decisions).

**Dealership name and footer.** The top bar shows the dealership name as plain text in the display font (the placeholder `[Dealership name]`, set once in `seed-data.js`). The footer says: "Internal operations system for [Dealership name], HP Gas dealer, Rajahmundry. Not an official HPCL application."

---

## 10. Icons, logo and motion

### Icons

- Simple line icons on a 24px grid with a 1.75px stroke and round ends, drawn as **inline SVG** (no icon font, no CDN). A free open-source set such as Lucide can be copied into the project.
- Two custom icons: a solid cylinder (full) and an outline cylinder (empty). Draw them as a simple capsule with a collar and valve. They must not copy any brand artwork.

### Logo

Do not draw, copy or approximate the official HP Gas or HPCL logo. Until the owner supplies an approved logo file, use the text placeholder from section 9. If a logo file is supplied (`assets/img/logo.svg`), place it at the left of the top bar at 32px tall and keep clear space around it equal to its height.

### Motion

Motion is rare and always answers something the person did.

- State changes (hover, press, open, close): 120 to 180ms, ease-out.
- **The Confirmed stamp.** When a fingerprint confirms a transaction, a "Confirmed" stamp (2px `--blue-600` outlined box, display font, 28px, the time beneath, rotated about 2 degrees) settles onto the review panel: it starts 12% larger and 0% opacity and lands in 160ms. This is the only decorative animation.
- The fingerprint "Reading" state pulses gently, twice a second at most.
- No page-load animations, no sliding sections, no hover lifts on cards.
- When `prefers-reduced-motion` is set, remove all of the above; the stamp simply appears.

---

## 11. Prototype-only elements

While the prototype layer is in use (README section 5), these elements are visible. They all use the class `proto-only` and a dashed `--blue-600` border so they are easy to find and remove in Phase 7.

| Element | Look |
|---|---|
| Prototype strip | A thin band at the very top: `--blue-50` background, `--blue-700` text, an info icon: "Prototype. Data is sample data saved in this browser, and fingerprint scans are simulated." Admin sees a "Reset sample data" action at the right |
| Role switcher | A select in the top bar labelled "Viewing as" |
| Scanner simulator | A dashed panel under the fingerprint panel titled "Scanner simulator (prototype only)" with three buttons: "Simulate success", "Simulate failed scan", "Simulate no connection" |

---

## 12. Accessibility

- Text contrast is at least 4.5:1; borders of form fields and icons are at least 3:1 (checked, see section 2).
- Never rely on colour alone. Every colour state has a word and an icon.
- Visible keyboard focus on everything: a 3px `--blue-500` outline with a 2px offset. Never remove outlines.
- Tap targets are at least 44px (56px for primary godown controls), with at least 8px between neighbouring targets.
- Every form field has a real label. Error messages are announced to screen readers (`aria-live="polite"`).
- Tables have a caption or heading, and header cells are marked as headers.
- Respect `prefers-reduced-motion`.
- Set the page language with the `lang` attribute (`en` now; `te` for any Telugu text later).
- Text must stay readable when zoomed to 200% and when the browser text size is increased.

---

## 13. Design tokens

Copy this into `assets/css/tokens.css`. It is the only place colours, fonts and spacing are defined; every other file refers to these variables.

```css
:root {
  /* paper and ink */
  --paper: #FFFFFF;
  --paper-tint: #F6F8FB;
  --ink: #101B2E;
  --ink-muted: #4B5B73;
  --ink-faint: #66758C;

  /* blue */
  --blue-50: #EEF4FC;
  --blue-100: #D9E6F8;
  --blue-500: #1B63C6;
  --blue-600: #0A4DA2;
  --blue-700: #083E83;
  --blue-800: #062F65;

  /* red */
  --red-50: #FDEDEE;
  --red-100: #F8D2D4;
  --red-600: #D3262E;
  --red-700: #B01E25;
  --margin-red: #E5787E;

  /* lines */
  --rule: #CFDDF2;
  --border: #D9E1EC;
  --border-input: #7C8CA5;

  /* status (badges and alerts only) */
  --green-50: #E6F4EA;
  --green-700: #1B6E37;
  --amber-50: #FFF4D6;
  --amber-300: #F2C14E;
  --amber-800: #7A4A00;

  /* type */
  --font-display: "Barlow Condensed", "Arial Narrow", "Noto Sans Telugu", sans-serif;
  --font-body: "Source Sans 3", "Noto Sans Telugu", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  /* spacing */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 24px;
  --space-6: 32px;
  --space-7: 48px;
  --space-8: 64px;

  /* shape and depth */
  --radius-chip: 6px;
  --radius-control: 10px;
  --radius-panel: 14px;
  --shadow-pop: 0 8px 24px rgba(16, 27, 46, 0.14);

  /* motion */
  --ease: cubic-bezier(0.2, 0, 0, 1);
  --t-fast: 120ms;
  --t-base: 180ms;

  /* layout */
  --content-max: 1200px;
  --sidebar-width: 240px;
}

/* Breakpoints (media queries cannot use variables):
   phone up to 639px, tablet 640px to 1023px, desktop 1024px and up */

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
```

Suggested class names, so every phase uses the same vocabulary: `.btn`, `.btn-primary`, `.btn-secondary`, `.btn-quiet`, `.btn-danger`, `.field`, `.stepper`, `.chip`, `.chip-full`, `.chip-empty`, `.chip-damaged`, `.chip-disputed`, `.badge`, `.alert`, `.toast`, `.dialog`, `.ledger`, `.tally`, `.panel`, `.timeline`, `.stamp`, `.proto-only`.

---

## 14. What to avoid

These are the habits that make a site look like every other site. Keep them out.

- Rows of identical rounded cards with the same soft shadow. Use the tally strip and ledger tables instead.
- Gradients, glass blur, glowing buttons and decorative illustrations.
- All-capital labels, small labels stacked above every heading, or numbering on things that are not a sequence.
- Large areas of red. Red is a margin line and a warning, not a theme.
- Any colour not defined in section 2.
- Sliding, fading or bouncing animations on page load or on hover.
- Any look that suggests the site is an official HPCL application.

---

## 15. Open design decisions

| Question | Status |
|---|---|
| Official HP Gas logo and brand colours (supplied and permitted?) | TBD. Placeholder text is used until then |
| Interface language: English only, or English and Telugu? | TBD (also in the README open questions) |
| Device for the attendance kiosk (tablet, or a PC with the scanner)? | TBD. The design assumes a 10 inch tablet in landscape or a desktop monitor |
| Strict three-colour palette (no green and amber)? | TBD. Status colours are included for now, with the option described in section 2 |
| Printing: should the daily report have a print layout? | TBD (exports are not a confirmed requirement) |

---

## 16. Design change log

| Version | Date | Notes |
|---|---|---|
| 1.0 | December 2026 | First version. White base with blue and red accents, built around a ledger-paper look (pale blue ruling, blue ink, red margin line). Green and amber status colours added for badges. Tokens, components, key screens and accessibility rules defined |

> Future changes are appended, not overwritten. When a design decision changes, record both the original and the new decision.
