# DESIGN.md — the design contract

Every visual decision in this app is governed here, so the manage page and
the dashboard keep feeling like one product, and the urgency hierarchy the
team relies on never erodes. If your change conflicts with this file, change
the change — or update this file in the same commit and say why.

## The one rule: urgency leads the eye

The user complained the board gave no focus point. The fix is a single
hierarchy — `urgencyRank` in `shared.js` — applied everywhere at once:

| Rank | State | Treatment |
|---|---|---|
| 0 | Overdue | red `#c62828` on `#fdecea`, red edge, red chip, sorts first |
| 1 | Due soon (≤ 3 days) | orange on `#fff4e8`, orange edge, orange chip |
| 2 | Normal / no deadline | white card, neutral edge `#8fa0c6` |
| 3 | Done | receded: opacity, strikethrough, under the divider |

One rule, three surfaces: stat colors, row tints, sort order. Never add a
second hierarchy or a one-off color for urgency. "Due soon" means ≤ 3 days
(`isDueSoon` in `shared.js`) — change the threshold there, not in CSS.

## Design principles

1. **What matters is what you see first.** Urgency order everywhere; the
   eye's entry point (the stats strip) sits at the top of the dashboard.
2. **Cards on a calm surface.** White task cards on light boards and
   columns; high-contrast titles (`#1f2430`, weight 600). Tasks must never
   fade into the background — that was a real complaint, not a style taste.
3. **One brand, one accent.** Navy for structure, orange for action and
   progress. Nothing else shouts.
4. **Done recedes.** Completed work stays visible but quiet: divider,
   reduced opacity, strikethrough. Done tasks never compete with active ones.
5. **States tell the truth.** Loading says loading (spinner + Hebrew text,
   primary button disabled). Failure says failure (error + retry button).
   Empty says empty ("אין משימות"). Never show an empty list as a stand-in
   for loading. Offline is not a separate visual state: the cached board and
   every control look and work the same as online, with no warning banner.

## Palette (exact values — do not approximate)

Tokens live in `:root` of `styles.css`:

| Token | Value | Used for |
|---|---|---|
| `--navy` | `#1d3a72` | Page gradient start, headings, badges, neutral chips |
| `--navy-deep` | `#142950` | Page gradient end |
| `--orange` | `#f27322` | Active tab, primary buttons, progress fill, due-soon edge |
| `--orange-deep` | `#ce621d` | Button hover, due-soon text |
| `--ink` | `#333` | Body text |
| `--ink-soft` | `#666` | Secondary text |
| `--line` | `#e9ecef` | Borders, progress tracks |

Fixed urgency and surface colors (already in the CSS, do not re-mix):
overdue `#c62828` on `#fdecea` (border `#f3c1bd`); soon `#fff4e8` (border
`#f5d7b8`); done-stat green `#2e7d32`; neutral row edge `#8fa0c6`;
dashboard column surface `#eef2fa`; reveal bar `#e9edf5` (open state fills
`--navy`); muted/empty text `#8a93a6`, `#9aa4b2`.

Assignee badges use a white fill with a 1px `#cfd6e4` hairline and `--navy`
text (the existing done-divider hairline, not a new accent).

Tag label colors (user-chosen labels, never urgency signals) - each is a
pill background with a dark text color of the same hue:
red `#fdecea`/`#b3261e`; orange `#fff1e2`/`#c2410c`; yellow
`#ffe680`/`#6b5200` (swatch `#f0c000`); green `#e6f4ea`/`#1e7a34`; blue
`#e7f0fd`/`#1d4ed8`;
purple `#f0e8fd`/`#6d28d9`; pink `#fde7f1`/`#be185d`; gray
`#e9edf5`/`var(--navy)`.

## Typography

- **Heebo only**, from Google Fonts (400/500/600/700; the dashboard loads 800
  for stat numbers). No second family, ever.
- Sizes in use: page title 2.5rem (1.9rem mobile), section headings
  1.3–1.5rem, dashboard column name 1.45rem, task title 1.1–1.15rem at
  weight 600, meta text 0.8–0.9rem, stat number 2rem at weight 800.

## Layout

- **Manage page:** `.container` max-width 900px, centered. The white
  `.task-board` card: radius 16px, padding 25px (16px on mobile), deep
  shadow on the navy gradient.
- **Dashboard:** max-width 1600px. Stats strip on top (flex row of white
  cards, each with a 6px inline-start accent edge). `.dash-grid` is
  `repeat(auto-fit, minmax(300px, 1fr))`, gap 18px (24px and min 360px
  columns at ≥1500px). Columns: `#eef2fa`, radius 14px, 5px orange top edge.
- **Radius scale:** 8px buttons/inputs, 10px rows, 12px modals, 14px
  columns/stat cards, 16px main board. Pills are 999px.
- **Shadows:** soft dark over the navy background (`rgba(0,0,0,.25–.35)`);
  faint navy tint over white cards (`rgba(29,58,114,.08)`).

## RTL and Hebrew (non-negotiable)

- Both pages: `<html lang="he" dir="rtl">`; all UI copy is Hebrew.
- Mixed-content text (task titles, subteam names, chips) gets
  `unicode-bidi: plaintext`; user-input fields get `dir="auto"`.
- Empty inputs and placeholders render RTL (`input:placeholder-shown` and
  `.md-editor:empty`) so Hebrew placeholder text aligns right; once a value is
  typed, `dir="auto"` still picks direction from its first strong character.
  Native date inputs align to the right as well, since Chrome locks their
  internal direction to LTR.
- Directional CSS uses logical properties: `border-inline-start`,
  `margin-inline`. Never `left`/`right` for semantic edges.
- Dates render through `formatDate` (he-IL locale), never as raw ISO strings.

## Components

- **Task row (manage page):** orange-accent checkbox + title/deadline + a
  title row that carries the actions (✏️ edit, 🗑️ delete) at its inline end
  (`.task-head`), so nothing floats mid-card on a tall task. Cards are
  top-aligned: done checkbox and drag handle sit level with the title.
  Completed rows: opacity .6, strikethrough, moved under the divider.
- **Collapsible task card:** one collapse for the whole card. A card with a
  checklist or description starts as its summary (title, deadline, done box,
  actions) plus a full-width reveal bar (`.task-expand-bar`) directly under
  the deadline: `#e9edf5` fill, navy bold `הצג פרטים`, 14px chevron
  (28px tall, so collapsed cards stay compact).
  Tapping the bar (or anywhere on the card except its own controls) opens
  `.task-body` below the bar — checklist then description — and the bar
  stays in place, fills navy and switches to white `הסתר פרטים` with the
  chevron rotated up. Taps on the card's own controls (done box, subtask
  ticks, edit, delete) never toggle it. Open state survives re-renders for
  the session (`expandedTasks`, so the 10s poll and ticking a subtask never
  snap it shut). Cards with neither block have no bar and stay as they are.
- **Subtask checklist (card):** a white bordered panel (`.task-subtasks`)
  on the `#f8f9fa` card so the checklist reads as its own block. Label and
  navy `2/3` count side by side, orange-accent checkboxes, done items
  struck through in `--ink-soft`. A subtask assignee shows as the same
  assignee badge inline after its text. Ticking commits through the normal write
  path — no modal.
- **Assignee badge:** outlined white pill (1px `#cfd6e4`, `--navy` text,
  weight 600, 999px radius, 0.8rem on manage cards and subtask rows, 0.85rem
  on dashboard rows, 0.95rem at ≥1500px) reading `👤 name`. On a manage
  card it sits under the deadline and before the tags; on a dashboard row it
  sits under the title row before the tags; on a subtask row it sits after
  the text. It never uses urgency or tag colors, and the task-level badge is
  visible while the card is collapsed.
- **Admin-only badge:** small neutral `#e9edf5` pill reading `🔒 מנהלים בלבד`
  on private mission cards and dashboard rows. It identifies the visibility
  rule without introducing a second accent or urgency color.
- **Card description (manage page):** the rendered description
  (`.task-description`) sits under the checklist inside `.task-body`, in
  `--ink-soft`, bullets indented on the inline start.
- **Tags:** colored label pills (`.task-tags`, flex-wrap, 6px gap; `.tag`
  uses the tag palette above, weight 600, 999px radius, 0.8rem on manage
  cards, 0.85rem on dashboard rows, 0.95rem at ≥1500px). They sit under the
  deadline on manage cards and under the title row on dashboard rows. A tag
  color is a user label only - it never changes card tints, edges, sorting or
  deadline chips. Default gray is the old neutral pill.
- **Label picker (modal):** the task form shows selected labels as colored
  pills and a `ניהול תגיות` button. That button opens a separate dialog with
  the shared label catalog as checkbox rows (`label-option`: checkbox +
  colored `.tag` pill; full-width pill) and a `＋ יצירת תגית חדשה` button.
  Saved labels have an `עריכה` control for settings managers; it edits name
  and color and updates all existing task uses. Legacy-only task tags remain
  selectable but are not editable until they are added to the catalog.
  Creating a label or editing one uses an inline form with a `dir="auto"` name
  input, the `צבע:` color swatch selector (same swatch contract as above), and
  `יצירה` / `שמירה` plus `ביטול` buttons. `סיום` returns to the task form.
  Creating a label adds it to the shared catalog immediately and checks it
  for the current task. No per-row delete in the task modal.
- **Description editor (modal):** two toolbar buttons (Bold, bullet list)
  on the secondary-button surface, above a contenteditable box styled like
  every other input. Two commands only, never more; pasted text arrives
  stripped to plain text. The user never sees Markdown syntax.
- **Subtask rows (modal):** checkbox + `dir="auto"` text input + `אחראי/ת`
  select + delete button per row, with the add button and the same count style
  below. The select defaults to `לא משויך/ת` and lists the managed people.
  The task modal also has a full-width `אחראי/ת` select after the deadline.
  Selects shrink so a row fits a 390px phone. Admin sessions also see a
  checkbox labeled `משימה למנהלים בלבד` with a short explanation; others
  don't see the control.
- **Corner buttons:** two translucent-white pills on the navy header, fixed
  top corners: ⚙️ ניהול at the top-left (`left: 14px`) and auth at the
  top-right (`right: 14px`). The auth pill reads `🔑 התחברות` when signed out
  and `👤 name · יציאה` when signed in, truncating with ellipsis and capped at
  `calc(50vw - 20px)` so both pills fit a 390px phone; `hidden` removes
  either pill. Only admins (or everyone during first-admin bootstrap) get the
  manage pill.
- **Login modal:** standard modal card (bottom sheet on phones) titled
  `התחברות`: person select (`מי אתם?`), optional password input, short hint
  that accounts without a password leave it blank, inline `.form-error`
  message in the overdue red `#c62828`, secondary `ביטול` and
  primary `התחברות` buttons. Errors stay inline inside the modal; wrong
  password and a password entered for a passwordless account each get a
  plain Hebrew sentence.
- **Notifications:** a secondary button below the task list appears for a
  signed-in user when browser push is available. It toggles between
  `🔔 הפעלת התראות` and `🔕 כיבוי התראות`; permission is requested only after
  the user chooses to enable it. No task-specific content appears in a push.
- **Management modal:** title `ניהול`, two sections separated by a hairline:
  `תת-צוותים` and `חברי צוות`. Both use the same input + delete row and
  add-input + button pattern. The modal scrolls vertically when the list
  grows. During first-admin bootstrap a `.manage-hint` note on `#e9edf5`
  with navy text explains that a password plus `מנהל/ת` creates the first
  admin. Each person row adds a wrapping `.person-auth-row` under the name
  row: password status (`סיסמה מוגדרת` / `אין סיסמה`), password input,
  small secondary save button, and an orange-accented `מנהל/ת` checkbox.
- **Dashboard task:** white card, 6px inline-start urgency edge, bold title
  + deadline chip. Done tasks: transparent background, quiet, under divider.
  A task with a description or subtasks gets the same reveal bar as the
  manage card (24px tall, `.dash-task .task-expand-bar`) between its title
  row and its details; tapping the row or the bar expands the read-only
  checklist (same panel style) and full description inline, below the bar.
  No popup. Rows without either stay inert. Everything on the dashboard is
  read-only. Private missions are returned only to an active admin session;
  the signed-in admin's dashboard includes them with the same neutral badge.
- **Stats strip:** four white cards — active (navy), overdue (red), due soon
  (orange), done (green). Big number and label share one baseline row.
- **Column header:** subteam name + count badge (navy pill), then a progress
  line and a 6px progress bar (orange fill on `--line` track).
- **Divider:** "הושלמו" between two hairlines, muted, rendered only when
  done tasks exist. Both pages use the same pattern.
- **Modal:** white card, radius 12px, dimmed backdrop. On ≤600px it becomes
  a bottom sheet (full width, rounded top corners). Add and edit share one
  modal; only the title and submit label change.
- **Task modal (add/edit):** larger card sheet (max 640px) with a compact
  top bar: the modal name in an `#e9edf5` navy chip and a close button.
  The title is a large borderless input (1.45rem desktop / 1.3rem phone,
  weight 600) with a bottom hairline that turns orange on focus. Properties
  sit in a two-column grid: date and assignee side by side, with tags and
  the admin-only checkbox spanning both columns. Description and subtasks
  are their own sections separated by a hairline; description toolbar and
  box stay as before. Cancel and submit sit in a white sticky footer below
  the scrolling body. On ≤600px the sheet is near-full-height, properties
  stack to one column, and each subtask row puts the assignee select on a
  second line under the text input. Enter moves to the next input or
  description without submitting.
- **Buttons:** primary = orange background, white text; secondary =
  `#e6e9ef` background, ink text. Inside the task modal (`#task-modal`), all
  buttons (submit, cancel, new label/subtask, bold/list tools, close, row
  deletes) carry a 1px solid `#000` border so they stay visible against the
  white sheet; other buttons keep their original surfaces. Hover lifts 1px
  and deepens the color. Disabled = 50% opacity, no pointer events.
- **Empty / loading / error:** centered, muted `#9aa4b2`. Spinner: 34px ring,
  orange top arc, 0.8s spin. Error state always includes a retry button. The
  dashboard error pill (`.dash-error`) shows only when no board has ever
  loaded; once cached tasks are on screen a network drop adds no warning.

## Mobile (≤600px)

- Body padding 12px; subteam tabs wrap two per row; primary button full width.
- Action buttons keep generous padding (≥10px) for touch targets.
- **No up/down arrows, ever.** Reordering is desktop drag-only; do not add
  touch arrows back without designing a real touch gesture first.
- Modals become bottom sheets.

## Do not

- Add fonts, accent colors, or urgency shades that are not in this file.
- Let task titles sit at low contrast on any surface.
- Use physical-direction CSS (`border-left`) for semantic edges.
- Show done tasks above active ones, or without the divider.
- Add settings screens, jargon, or flows aimed at adults. The user is a
  student who should never need a manual (`AGENTS.md` rule 1).

## Extending the design

1. New token? Add it to `:root` in `styles.css` and to the palette table here.
2. New component? Reuse an existing pattern (card, chip, divider, button,
   modal) before inventing one.
3. Any visual change: bump `?v=N`, then check both pages on desktop and a
   ~390px phone viewport after deploy (`AGENTS.md` rule 3).