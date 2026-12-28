# CONTEXT.md — living context

Last updated: 2026-12-28.

This file is the app's shared memory: what exists now, how it is wired, and
why the decisions were made. Read it before changing anything; update it in
the same push as any change to architecture, behavior, or decisions. Rules
for keeping it honest are at the bottom.

## Current state (2026-12-28)

- Live board: 7 subteams, 9 tasks (4 done, 1 with a deadline).
- Asset version: `v=22` on every served asset, matching `SW_VERSION = 22`
  in `sw.js`.
- Tests: 39 passing (`node --test`); CI green on `main`.
- Backend: configured. `API_URL` in `shared.js` points at the team's Apps
  Script web app; the Sheet is live and shared. Accounts need the updated
  `Code.gs` published as a new web-app version (see README "Accounts and
  admin setup") before the login/admin UI works against the live backend.
- Repo: `primo4586/robot-tasks`. Site: `https://primo4586.github.io/robot-tasks/`.

## Architecture

Static site. No build step, no dependencies.

| File | Role |
|---|---|
| `index.html` / `app.js` | Manage page: subteam tabs, task list, add/edit modal, management modal (subteams + people), login modal and account session |
| `dashboard.html` / `dashboard.js` | Read-only wall dashboard: stats strip + one column per subteam |
| `shared.js` | Everything both pages share: `API_URL`, board cache, id/date/urgency/assignee helpers, `apiPost`, service worker registration |
| `sw.js` | Service worker: network-first app-shell cache so both pages open offline; `SW_VERSION` must match `?v=N` |
| `styles.css` | All styles for both pages (visual contract: `DESIGN.md`) |
| `Code.gs` | Google Apps Script backend, pasted into the team's Sheet; also syncs deadline tasks to the team Google Calendar |
| `mock-server.js` | DEV ONLY, never served or linked: serves the pages and runs the real `Code.gs` in memory (fake SpreadsheetApp), rewriting `API_URL` to `/api` so writes can be tested without touching the live Sheet |
| `tests/` | node:test suite: shared logic, backend stub, page wiring |
| `.github/workflows/ci.yml` | Runs `node --test` on every push and PR |

Data flow: a page loads → service worker serves the app shell from cache if
the network is down → the page paints the cached board from localStorage
instantly → fetches `board` from the Apps Script URL → renders and rewrites
the cache. Both pages poll every 10 seconds. Writes go through a single
`batch` POST (insert/update/delete ops), then re-render. First visit with no
cache shows a spinner; a failed first fetch shows an error with retry.

Offline: the app looks and behaves the same with or without a connection.
The service worker serves the cached shell; the board comes from localStorage;
all controls stay enabled and there is no offline warning. Every mutation
updates local state/cache immediately and appends its ops to a persisted
localStorage queue (`frc4586-pending-ops`). `syncNow()` (guarded against
overlap) flushes the queue in order in batches of ≤200 via `batch`, then
fetches the fresh board once the queue is empty. Polling, focus and the
`online` event all call `syncNow()`; failures leave the queue intact and the
local board untouched until the next retry. `refreshFromRemote` never applies
a board while local ops are pending or a write happened mid-fetch (epoch
guard). Dashboard hides its error pill once any board is on screen and
refreshes immediately on `online`. The service worker caches only same-origin
GETs; cross-origin API/font requests are untouched.

Accounts: the browser stores `{token, person}` in localStorage
(`frc4586-auth`) and sends the token with `batch` flushes. `init` refreshes
the session via the `session` action; login/logout/`update_user` are direct
API calls, not queued. The ⚙️ button is rendered only for admin sessions (or
during first-admin bootstrap); the 🔑 button opens the login modal or logs
out. If a queued settings op is rejected as `forbidden` after the admin
logged out, `flushPending` drops those settings ops so task edits behind them
still sync, then alerts once; the next board refresh restores the server's
settings. `saveUserAuth` awaits `syncNow()` first so a just-added person exists
on the server before a password is attached.

## Data model

- Task: `{ id, subteam_id, title, deadline (ISO date or null), done (bool), sort (number), description (string), subtasks (string), tags (string), tag_colors (string), assignee (string) }`. The Sheet also stores `calendar_event_id` (the synced Google Calendar event ID); `normalizeRow` ignores it and clients never send it.
- Description is a tiny Markdown subset: `**bold**` inline, lines starting
  with `- ` are bullets. Stored as text; `descriptionToHtml` / `htmlToMd`
  in `shared.js` convert (escape-first, so user text can never inject HTML).
- Subtasks are checklist lines `- [ ] text` / `- [x] text`, one per line;
  `parseSubtasks` / `serializeSubtasks` convert. An optional subtask assignee
  rides at the end of the line as ` [@name]`, so it moves with the line and
  old clients keep the suffix as readable text. `renameAssigneeInSubtasks`
  rewrites or clears one person's suffix without touching other lines.
- Tags are comma-separated names; `parseTagEntries` / `serializeTagEntries`
  trim, dedupe and pair each with a color. Colors live in `tag_colors` as a
  JSON map keyed by tag name (`gray` is the default and omitted), so `tags`
  stays plain names for older clients. The palette is `red, orange, yellow,
  green, blue, purple, pink, gray`; `createTagList` renders colored pills.
  The add/edit modal has tag rows with a name input and Hebrew color select;
  no tag manager or filtering.
- Person: client shape `{ id, name, sort, is_admin, has_password }`. The Sheet
  `people` tab stores `id`, `name`, `sort`, `is_admin`, `password_salt`,
  `password_hash`; legacy rows missing auth columns read as non-admin without
  a password, and `update_user` appends the new columns on first use. Passwords
  are never stored or sent in plaintext: the backend stores a random salt and
  `SHA_256(salt + ':' + password)` hex, and `board` exposes only
  `has_password`. The management modal adds, renames and removes names and,
  for admins, sets passwords and toggles `מנהל/ת`. Task/subtask assignments
  store the person's name (task `assignee` string, subtask `[@name]` suffix);
  `createAssigneeBadge` renders the visible `👤 name` badge on both pages.
- Subteam: `{ id, name }`
- Sheet tabs: `subteams`, `tasks` and `people`, each with a header row.
  `Code.gs` converts stored strings to proper types on read; `normalizeRow` /
  `normalizePeople` in `shared.js` mirror that shape on the client (new fields
  default to empty/false, so pre-migration rows and old caches stay readable).
- API: POST `{action:'board'}` reads everything (`subteams`, `tasks`,
  sanitized `people`); `{action:'batch', ops:[...], token}` writes; plus
  `login` (`id`, `password` → `{token, person}`), `logout` (`token`),
  `session` (`token` → `{person}` or null) and `update_user` (`id` plus
  `password` and/or `is_admin`, `token`). `batch` strips the auth fields from
  `people` inserts/updates so normal writes cannot forge admin flags.
- Auth gating: an active admin is a person with `is_admin` and a password.
  While none exists, settings/account changes work without a token so the
  first admin can be created (bootstrap). Once one exists, `batch` ops touching
  `people` or `subteams` and all `update_user` calls require a token belonging
  to an active admin. Promoting without a password returns `password_required`;
  demoting or deleting the last active admin returns `last_admin`.

## Decision log (newest first)

- **2026-12-28 - Accounts, login, and admin-only settings.** User asked for a
  password per person, an `is_admin` flag, a login option, and settings
  restricted to admin accounts. Accounts reuse the `people` tab, extended with
  `is_admin`, `password_salt`, `password_hash` (legacy rows stay readable;
  hashes never leave the backend). Passwords are salted SHA-256; sessions are
  random tokens stored in Script Properties (`SESSION_<token>`). New backend
  actions: `login`, `logout`, `session`, `update_user` (password and/or admin
  flag). While no active admin exists, settings are open for first-admin
  bootstrap; afterward `batch` writes touching `people`/`subteams` and all
  `update_user` calls need an admin token. `batch` strips auth fields so
  normal writes cannot forge admin; promotion needs a password; the last admin
  cannot be demoted or deleted. Frontend: hidden ⚙️ unless admin (or
  bootstrap), 🔑 login/name logout button, login modal, management modal
  password/admin controls per person, and first-admin setup opens a prefilled
  login. Task editing remains open to everyone; settings/account actions are
  admin-gated. Assets bumped to `v=22`, matching `SW_VERSION = 22`; tests
  37 → 39. Verified in Chrome against `mock-server.js` at desktop and 390px
  phone widths; live needs the updated `Code.gs` deployed (README).
- **2026-12-28 - Google Calendar sync.** One-way mirror from the Sheet to a
  dedicated Google Calendar `FRC 4586 משימות`, owned by the team Google
  account. `setupCalendar()` creates/adopts it, stores `CALENDAR_ID` in Script
  Properties, and runs `syncCalendar()`; `batch_()` keeps events in sync on
  every task insert/update/delete via `CalendarApp` (`createAllDayEvent`,
  `setAllDayDate`, `deleteEvent`). Open tasks with a deadline have an all-day
  event on the deadline date titled `[תת-צוות] title`, with assignee, tags,
  description, subtasks and a board link; done/no-deadline/deleted tasks have
  no event. Event ID lives in the new `tasks.calendar_event_id` column
  (auto-appended on legacy sheets, ignored by clients). Calendar failures are
  swallowed so Sheet writes still succeed; `syncCalendar()` repairs missing or
  stale events and can run on a time-driven trigger. No frontend, auth, or
  offline changes; Calendar permission is on the script owner only. README has
  the exact one-time setup steps. Tests 34 → 37.
- **2026-12-28 - 10s polling restored.** Both pages had been polling every
  500ms on `dev` (from the Apps Script URL change); restored to the documented
  10s interval. Assets bumped to `v=21`, matching `SW_VERSION = 21`.
- **2026-12-28 - Team members and assignments.** User wanted names added or
  removed in the management modal, assigned to any task or subtask, and shown
  as the person responsible on both pages. People live in a new `people` Sheet
  tab (`id`, `name`, `sort`) returned by `board`; one management modal now has
  `תת-צוותים` and `חברי צוות` sections (add, inline rename, confirm remove).
  Task-level `assignee` is a new `tasks` column; subtask assignees live inline
  as ` [@name]` at the end of the checklist line so old clients keep the
  suffix and it moves with the line. Renaming or removing a person cascades
  through every local task and subtask (clearing on remove) and queues normal
  `people` / `tasks` ops, so offline edits sync in order. Unknown names from
  hand-edited rows stay visible and selectable in the edit modal. `Code.gs`
  also seeds headers when a missing tab is first written, so a new `people`
  tab migrates on first use. Assets bumped to `v=20`, matching
  `SW_VERSION = 20`; 34 tests passing.
- **2026-12-28 - Tag colors.** User asked to pick a color per tag from red,
  orange, yellow, green, blue, purple, pink and gray. Colors are stored in a
  separate `tag_colors` JSON cell keyed by tag name (`gray` is the default
  and omitted), keeping `tags` plain names so old rows and clients stay
  readable. Modal tags are rows with a name input, Hebrew color select and
  delete button; `createTagList` paints the pills. Tag colors are labels
  only and never signal urgency. Assets bumped to `v=19`, matching
  `SW_VERSION = 19`.
- **2026-12-28 - Custom tags.** Free-form comma-separated `tags` string on
  each task (new `tags` header column; `Code.gs` `ensure()` migrates the
  live Sheet on the next write, and `normalizeRow` defaults old rows/caches
  to `''`). `parseTags`/`serializeTags` trim, drop empties and dedupe in
  `shared.js`; `createTagList` renders neutral navy-on-`#e9edf5` pills on
  manage cards and dashboard rows. Single `תגיות` input in the add/edit
  modal; tags ride along in insert/update ops so the offline queue syncs
  them automatically. No tag management or filtering yet. Assets bumped to
  `v=18`, matching `SW_VERSION = 18`.
- **2026-12-28 - Offline mode: same app, with a sync queue.** User asked for
  the app to work identically offline: no warnings, tasks stay editable, and
  changes sync when the connection returns. `sw.js` (network-first shell
  cache, registered from `shared.js`) makes both pages open offline; the
  board cache already existed. Every mutation updates local state/cache and
  appends its ops to a persisted localStorage queue; `syncNow()` flushes the
  queue in order then refreshes the board, triggered by writes, the 10s poll,
  focus and `online`. Failed writes stay queued and retry silently instead of
  rolling back or alerting. Dashboard keeps cached tasks and hides its error
  when a board is on screen. No offline banner, no disabled controls. Assets
  bumped to `v=16`, matching `SW_VERSION = 16`. Verified in Chrome via CDP
  against `mock-server.js`: offline add/edit/delete/toggle/subteam, offline
  reload, reconnect flush + remote change, dashboard offline reload.
- **2026-12-27 — Merge with main + editor markup restored.** Merging
  `origin/main`'s faster-open changes resolved `index.html` from main,
  which dropped the description/subtasks editor fields; live verification
  caught the empty task list. Restored the editor markup on top of main's
  font/preconnect changes and bumped assets to `v=14`.
- **2026-12-27 — Slimmer reveal bar.** User wanted more tasks on screen:
  the bar dropped from 40px to 28px on the manage card (24px on the
  dashboard row), with a 14px/12px chevron, tighter margins and smaller
  labels. Assets bumped to `v=13`.
- **2026-12-27 — Reveal bar on both pages; dashboard expands inline.** User
  feedback: the tiny chevron was not indicative enough, and the dashboard
  detail popup was unwanted. Chosen from four explored options: a
  full-width reveal bar (`createExpandBar`/`setExpandBar` in `shared.js`,
  `.task-expand-bar` in `styles.css`). Closed: `#e9edf5` bar, navy bold
  `הצג פרטים` + chevron; open: navy bar, white `הסתר פרטים`, chevron
  rotated. The bar sits between the summary and the body on both the manage
  card (40px) and the dashboard row (34px), so it stays put when toggled.
  The dashboard detail modal is removed; rows with details now expand
  inline with the same read-only checklist + description body, and open ids
  persist across the 10s poll in `dashExpandedTasks`. Assets bumped to
  `v=12`.
- **2026-12-27 — Faster open.** Google Fonts CSS now loads via
  `preload` + `onload` swap instead of blocking first paint, `logo.png`
  shrunk from 447px/43KB to 192px/15KB (still displayed at ≤88px), and both
  pages preconnect to `script.googleusercontent.com` with `crossorigin` so
  the Apps Script 302 redirect's second hop reuses a warm connection.
  `?v=10` on every asset.
- **2026-12-27 — Card UX pass + dashboard detail view.** User feedback on
  the first cut: a card with subtasks or a description starts collapsed as
  its summary row (title, deadline, chevron) and one tap anywhere on the
  card opens both blocks together (`expandedTasks` in `app.js` keeps it
  open across the 10s poll re-render; taps on the card's controls never
  toggle). Subtasks sit in a white bordered panel so they stand out; the
  edit/delete buttons moved into the title row (`.task-head`) so they no
  longer float mid-card on tall tasks. The dashboard now opens a read-only
  detail modal (title, deadline, checklist, full description) when a task
  with a description or subtasks is tapped — supersedes the "dashboard
  gets no surface" call below; it still has no editing surface. Assets
  bumped to `v=11`.
- **2026-12-27 — Task descriptions + subtasks.** Additive feature: a
  Markdown-subset WYSIWYG description (Bold + bullet list only, two toolbar
  buttons, paste stripped to plain text) and checklist subtasks stored as
  `- [ ] line` text with immediate-commit toggles on the card. Converters
  live in `shared.js` as pure functions (escape-first render, stateful
  tokenizer back — browser-generated editor HTML is not always well-formed,
  caught in browser testing). Dashboard deliberately gets no surface.
  `Code.gs` gains two header columns and `ensure()` migrates the live Sheet
  on the next write; old caches and rows stay readable. Dev-only
  `mock-server.js` runs the real backend in memory for write testing.
- **2026-12-27 — Audit fixes.** One wave, five findings: a poll landing
  mid-write no longer repaints stale state over the write (epoch guard in
  `app.js`); `apiPost` aborts hung requests after 15s; the unreachable
  legacy plain-array cache branch is deleted with its test; `app.js` reuses
  `normalizeRow` instead of an inline copy; `formatDate` shows unparseable
  deadlines as typed, not "Invalid Date".
- **2026-12-27 — Agent docs.** Added `AGENTS.md`, `CONTEXT.md`, `DESIGN.md`
  so future agents inherit the rules and the design instead of re-deriving
  them from scratch.
- **2026-12-27 — Project skills.** Vendored ponytail + pstack skills into
  `.agents/skills/` (mirrored to `.claude/skills/`), pinned in
  `skills-lock.json`.
- **2026-12-26 — Cache-first paint.** The board renders from localStorage
  before the network answer arrives; first visit shows a spinner, a failed
  first fetch shows an error + retry. Fixes the "few seconds of blank
  screen" complaint. Tradeoff: the instant paint can be seconds stale.
- **2026-12-26 — Completed sections.** Done tasks move under a "הושלמו"
  divider on both pages. The split happens at render time; the Sheet order
  is never touched by it.
- **2026-12-26 — Test suite + CI.** 20 tests guarding the failure classes
  this project actually hit (script order, deadline math, backend ops,
  Hebrew encoding, cache). Policy in `TESTS.md`.
- **2026-12-26 — Versioned asset URLs.** Fixes the stale-cache bug class
  where new HTML met old CSS. Every deploy bumps `?v=N` on all assets.
- **2026-12-26 — Dashboard redesign.** Stats strip, urgency ordering,
  high-contrast rows — after the user reported the board felt unorganized
  and tasks faded into the background. The contract is now `DESIGN.md`.
- **2026-12-26 — Mobile arrows removed.** Reordering is desktop drag-only.
  Touch reorder is a known gap; do not re-add arrows without designing a
  real touch gesture first.
- **2026-12-26 — Edit reuses the add modal.** One task modal serves add and
  edit; the task id (not the row index) anchors an edit so a poll refresh
  mid-edit cannot retarget the wrong task.
- **2026-12-25 — Hebrew RTL localization.** The team's language is Hebrew;
  bidi handling added because task titles mix Hebrew and English.
- **2026-12-25 — Google Sheet backend.** Shared board replaced per-device
  storage. The Apps Script web app is the API; the Sheet tabs stay
  hand-fixable by the team at any time.
- **2026-12-25 — First version.** Per-subteam lists, optional deadlines,
  done toggles, drag reorder.

## Known limits (accepted, not bugs)

- **Calendar sync is one-way and best effort.** Editing an event in Google
  Calendar does not change its task, and a hand-deleted Sheet row leaves its
  event behind (delete in the app or remove the event manually). Run
  `syncCalendar()` (or the optional trigger) to repair task-side drift.
- **Concurrent edits: last save wins.** No merge, no conflict prompt. Fine
  at team scale; revisit only if it actually bites.
- **No touch reorder.** Drag works on desktop only (see log above).
- **Auth gates settings, not tasks.** Anyone with the URL can still add, edit,
  complete, or delete tasks; only subteam/person management and account
  changes require an admin. This is deliberate so students can work from any
  shared phone without login friction.
- **First-admin bootstrap is open.** Until an active admin exists, any visitor
  can create one. Set up the first admin right after deploying the updated
  `Code.gs`; after that the bootstrap path closes.
- **Sessions never expire and are not revoked on password change.** A token
  stays valid until logout or its Script Property is removed. Password
  changes do not kill existing sessions. Passwords use salted SHA-256 (no slow
  KDF or rate limiting available in Apps Script); fine for a team task board,
  not bank-grade auth.
- **Account changes need a connection.** Login, password changes, and admin
  toggles call the API directly; offline settings edits are queued like other
  writes, but if the admin logs out before they flush they are dropped (with
  one alert) rather than blocking later task sync.
- **10s poll, not push.** The dashboard can be up to 10 seconds stale.
- **Markdown subset, not Markdown.** Descriptions support bold and bullets
  only; anything else (headings, links, bold spanning lines) degrades to
  plain text rather than failing.
- **Cache paint can be briefly stale** after load; the network answer
  replaces it. Accepted trade for instant paint.
- **Offline queue is per browser.** Edits made offline live in that device's
  localStorage until they sync; there is no cross-device merge, so last save
  wins just like online. The dashboard's cached board only reflects local
  manage-page edits after they flush.
- **Assignments store names, not person ids.** Keeps the Sheet hand-readable
  and old clients compatible. Rename/remove cascades through the local board;
  a stale offline device can still write an old name, which then shows as-is
  in badges and edit modals until reassigned.
- **First-ever visit needs a connection.** The service worker can only serve
  the shell after one online visit; with no cached board either, offline
  startup shows the error/retry state. Google Fonts also fall back to system
  fonts offline.

## Keeping this file honest

- Update it in the same push as any change to architecture, behavior, or a
  decision. Add a dated log entry: what changed and why, one or two lines.
- Keep "Current state" numbers true. Asset version, test count, and
  subteam/task counts change often — re-check them, do not trust memory.
- Delete or correct entries that stop being true. This file describes what
  is, not what was — except in the log.