# CONTEXT.md — living context

Last updated: 2027-01-02.

This file is the app's shared memory: what exists now, how it is wired, and
why the decisions were made. Read it before changing anything; update it in
the same push as any change to architecture, behavior, or decisions. Rules
for keeping it honest are at the bottom.

## Current state (2027-01-02)

- Live board: 7 subteams, 9 tasks (4 done, 1 with a deadline).
- Asset version: `v=46` on every served asset, matching `SW_VERSION = 46`
  in `sw.js`.
- Tests: 58 passing locally (`node --test`); CI runs on pushes and pull requests.
- Backend: configured. `API_URL` in `shared.js` points at the team's Apps
  Script web app; the Sheet is live. Accounts, admin-only missions, and push
  actions need the updated `Code.gs` published as a new web-app version.
  An anonymous request to the current `/exec` URL redirects to Google sign-in;
  the existing deployment needs **Execute as: Me** and **Who has access: Anyone**.
  The Cloudflare Worker `raspy-firefly-3867` is deployed with sanitized push
  diagnostics and a Cloudflare-compatible entrypoint (version `c2e79c0f`).
- Repo: `primo4586/robot-tasks`. Site: `https://primo4586.github.io/robot-tasks/`.

## Architecture

Static site. No build step, no dependencies.

| File | Role |
|---|---|
| `index.html` / `app.js` | Manage page: subteam tabs, task list, add/edit modal, management modal (subteams + people), login modal and account session |
| `dashboard.html` / `dashboard.js` | Read-only wall dashboard: stats strip + one column per subteam |
| `shared.js` | Everything both pages share: `API_URL`, board cache, id/date/urgency/assignee helpers, `apiPost`, service worker registration |
| `sw.js` | Service worker: offline app shell, generic push notifications, and click-to-open; `SW_VERSION` must match `?v=N` |
| `styles.css` | All styles for both pages (visual contract: `DESIGN.md`) |
| `Code.gs` | Google Apps Script backend, pasted into the team's Sheet; also syncs deadline tasks to the team Google Calendar |
| `push-worker.mjs` | Self-contained Cloudflare Worker: Web Push encryption and VAPID signing; receives only generic event kinds and subscriptions |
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
(`frc4586-auth`) and sends the token with `board`, `batch`, and notification
subscription requests.
`init` refreshes
the session via the `session` action; login/logout/`update_user` are direct
API calls, not queued. The ⚙️ button is rendered only for admin sessions (or
during first-admin bootstrap); the 🔑 button opens the login modal or logs
out. If a queued settings op is rejected as `forbidden` after the admin
logged out, `flushPending` drops protected settings/private-task ops so public
task edits behind them still sync, then alerts once; the next board refresh
restores server settings. `saveUserAuth` awaits `syncNow()` first so a just-added
person exists on the server before a password is attached. Admin-only task
operations carry queue metadata so they are discarded rather than blocking
public writes if the admin session is lost. Signing out removes private tasks
from the local board cache; the dashboard uses the same browser session and
filters its cache when that session changes. It also best-effort unregisters
the server subscription and always requests local unsubscribe.

## Data model

- Task: `{ id, subteam_id, title, deadline (ISO date or null), done (bool), sort (number), description (string), subtasks (string), tags (string), tag_colors (string), assignee (string), admin_only (bool) }`. Existing rows without `admin_only` are public. The Sheet also stores `calendar_event_id` (the synced Google Calendar event ID); `normalizeRow` ignores it and clients never send it.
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
  Labels also have a shared catalog in the `labels` Sheet tab
  (`id`, `name`, `color`, `sort`) returned by `board`; `normalizeLabels`
  parses it and `mergeLabelCatalog` folds in any tags found only on old tasks
  so existing data stays visible. The task modal shows selected labels as
  colored pills; `ניהול תגיות` opens a separate dialog with the catalog
  checkbox list and `＋ יצירת תגית חדשה` name + color form. Label insertion
  and edits are public and offline-queued. Anyone can edit a saved label; the
  backend updates matching tags and colors on every task, including private
  tasks, in the same locked write. This only changes copied label metadata on
  private tasks; all other private-task writes remain admin-gated. Task saves
  still write `tags` / `tag_colors` for compatibility.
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
- Push subscription: `{ endpoint, keys: { p256dh, auth } }`, stored only in
  the private `push_subscriptions` sheet with its owning `person_id`. Register
  and remove actions require a valid session token. Worker events are
  `{ personId, kind: 'assigned' | 'deadline' }`; only the subscription and
  generic kind reach Cloudflare. The Worker maps kind to generic Hebrew copy,
  encrypts with RFC 8291 Web Push, and signs VAPID requests with its private
  key. Apps Script stores the shared secret and public VAPID key; only the
  public key reaches the browser.
- Subteam: `{ id, name }`
- Sheet tabs: `subteams`, `tasks`, `people`, and `labels`, each with a header
  row. `labels` is created/migrated automatically on its first write.
  `Code.gs` converts stored strings to proper types on read; `normalizeRow` /
  `normalizeLabels` / `normalizePeople` in `shared.js` mirror that shape on
  the client (new fields default to empty/false, so pre-migration rows and
  old caches stay readable).
- API: POST `{action:'board', token}` reads `subteams`, sanitized `people`,
  `labels`, and only public tasks unless the token belongs to an active admin;
  `{action:'batch', ops:[...], token}` writes; plus
  `login` (`id`, optional `password` → `{token, person}`; empty passwords
  work only for non-admin accounts without a password hash), `logout` (`token`),
  `session` (`token` → `{person}` or null) and `update_user` (`id` plus
  `password` and/or `is_admin`, `token`); `push_config`, `push_subscription`,
  and `push_unsubscribe` require a valid session. `batch` strips the auth
  fields from `people` inserts/updates so normal writes cannot forge admin
  flags.
- Auth gating: an active admin is a person with `is_admin` and a password.
  While none exists, settings/account changes work without a token so the
  first admin can be created (bootstrap). Once one exists, `batch` ops touching
  `people` or `subteams` and all `update_user` calls require a token belonging
  to an active admin. Promoting without a password returns `password_required`;
  demoting or deleting the last active admin returns `last_admin`.
  Public task writes remain open. Creating, editing, un-hiding, or deleting an
  admin-only task requires an active admin session, checked in the API before
  any batch operation is applied. Admin-only tasks are not sent to the shared
  Google Calendar. API filtering does not protect rows from anyone directly
  granted access to the Google Sheet.
- Notification assignment events are derived from persisted task changes, so
  unchanged poll/replay writes do not resend them. `setupPushNotifications()`
  creates private subscription and reminder tabs and installs an hourly
  `checkDeadlineReminders` trigger. Deadline sends are deduplicated by person,
  task, and deadline. Apps Script task writes succeed even if a Worker send
  fails; expired push endpoints are removed. Deleting a person also removes
  their stored subscriptions and reminder dedup rows.

## Decision log (newest first)

- **2027-01-02 - Add subtasks with Enter.** Pressing Enter in a subtask text
  field inserts a new subtask immediately after it and focuses the new row.
  Composition input remains uninterrupted; task title Enter keeps the prior
  form navigation. Assets bumped to `v=46`.
- **2027-01-01 - Make shared label edits public.** Any user can rename or
  recolor catalog labels, even after an admin is configured. The backend
  migrates matching copied tag metadata on public and admin-only tasks;
  unrelated private-task fields remain protected. Assets bumped to `v=44`.
- **2027-01-01 - Manage and edit shared labels.** Renamed the task-modal
  control to `ניהול תגיות`; saved catalog labels now have an edit flow for
  name and color. The backend requires settings access and migrates matching
  tags/colors on all task rows in the same write, including private tasks.
  Legacy-only task tags remain selectable. Assets bumped to `v=43`.
- **2027-01-01 - Use a separate label-picker dialog.** The task modal's
  `＋ הוספת תגית` button now opens a second dialog for choosing existing labels
  or creating a new one; selected labels remain visible on the task form.
  Assets bumped to `v=42`.
- **2027-01-01 - Collapse label options until requested.** The task modal now
  showed selected labels as colored pills and revealed choices inline from
  `＋ הוספת תגית`; superseded by the separate dialog below. Assets bumped to
  `v=41`.
- **2027-01-01 - Shared label catalog in the task modal.** User wanted the
  free-form tag rows replaced with preexisting labels plus a "create new label"
  option. Added a `labels` Sheet tab (`id`, `name`, `color`, `sort`) returned
  by `board`; the task modal lists labels as checkboxes with colored pills and
  an inline `＋ יצירת תגית חדשה` form that inserts a new label into the shared
  catalog and checks it. Legacy tags still on tasks are merged into the list
  so existing data stays visible/editable. Label writes are public like task
  writes and go through the offline queue. Live backend needs the updated
  `Code.gs` published. Assets bumped to `v=40`.
- **2027-01-01 - Black border on task modal buttons.** Users found the task
  creator menu's buttons hard to spot. All `<button>` elements inside
  `#task-modal` (submit, cancel, add tag/subtask, tools, close, row deletes)
  get a 1px solid `#000` border; all other buttons keep their original look.
  Assets bumped to `v=39`.
- **2027-01-01 - Brighter yellow tag.** The yellow tag background moved from
  cream `#fff6c7` to `#ffe680` with darker text `#6b5200`, and the yellow
  swatch uses a dedicated `--tag-swatch: #f0c000` so the selector reads as
  yellow instead of olive. Other tag colors unchanged. Assets bumped to
  `v=37`.
- **2027-01-01 - Color swatch tag selector.** Tag rows now show a small
  `צבע:` label above a rounded swatch select filled with the selected tag
  color (no visible text). The native dropdown keeps the Hebrew color names
  for choosing. Assets bumped to `v=36`.
- **2027-01-01 - RTL empty inputs.** Empty fields with `dir="auto"` resolved to
  LTR in Chrome, so Hebrew placeholders aligned left. CSS now forces RTL on
  `:placeholder-shown` inputs and an empty description editor, and right-aligns
  native date inputs; typed text still follows `dir="auto"` for mixed
  Hebrew/English. Assets bumped to `v=33`.
- **2027-01-01 - Trello-like task modal.** User wanted the add/edit mission
  menu to feel like Trello, especially on phones. The task modal is now a
  larger sheet with a compact header chip, a large title input, a compact
  two-column properties grid, headed description/subtask sections, and a
  sticky action footer; on phones it is a near-full-height bottom sheet with
  stacked props and two-line subtask rows. All IDs, form logic, and Enter
  navigation stay the same. `DESIGN.md` updated; assets bumped to `v=32`.
- **2027-01-01 - Enter advances in task form.** Pressing Enter in a task-form
  input (title, date, tags, subtasks) now focuses the next visible input or
  the description editor, skipping selects, and never submits the form;
  Enter inside the description editor still inserts newlines. Assets bumped
  to `v=31`.
- **2026-12-28 - Fix Worker fetch injection.** Cloudflare passes its execution
  context as the handler's third argument; exporting the testable handler
  directly caused that context to be called as `fetch`. The exported entrypoint
  now forwards only `request` and `env`. A regression test exercises the
  Cloudflare-style context. Deployed as version `c2e79c0f`.
- **2026-12-28 - Diagnose Apps Script CORS 401.** An anonymous GET to the
  configured `/exec` URL redirects to Google sign-in, so the browser's CORS
  error is caused by web-app access settings, not app-session auth. README
  documents the required public deployment settings and redeploy step.
- **2026-12-28 - Pinpoint notification TypeErrors.** Track whether a failure
  came from fetching push configuration, browser subscription/VAPID setup, or
  saving the subscription; report tailored guidance and test each branch.
  The reported `service_worker` failure happens before the Cloudflare sender:
  the browser registers same-origin `sw.js`, while Cloudflare sends pushes
  after registration. Assets bumped to `v=28`; 50 tests pass.
- **2026-12-28 - Handle Apps Script reminder trigger events.** Time-driven
  Apps Script triggers pass an event object to `checkDeadlineReminders`, not a
  `Date`. The function now uses the script's current date for that event shape;
  the backend regression test exercises the actual trigger argument.
- **2026-12-28 - Diagnose Web Push 502 responses safely.** Worker logs now
  report whether a failed push was during encryption, VAPID signing, or the
  push service response status. Thrown fetch errors include a sanitized,
  bounded message with subscription URLs redacted. Deployed to Cloudflare as
  version `ba933190`.
- **2026-12-28 - Test notification setup errors.** Centralize the client-side
  notification error mapping in the shared pure helpers, add coverage for
  configured/API/VAPID/browser failures, and include a safe error identifier
  when the failure is otherwise unknown. Assets bumped to `v=27`.
- **2026-12-28 - Make notification setup errors actionable.** Replace the
  generic failure alert with specific guidance for an outdated Apps Script
  action, missing Worker configuration, and invalid VAPID keys. Added matching
  README troubleshooting steps; assets bumped to `v=26`.
- **2026-12-28 - Make notification setup failures visible.** Firefox showed a
  pending service-worker `ready` promise when no worker was activated, leaving
  the notification button hanging. The app now registers the worker directly,
  bounds activation wait to 10 seconds, and explains insecure-context and
  worker-start failures; signing out no longer waits for a nonexistent worker.
  Local push requires HTTPS or localhost. Assets bumped to `v=25`.
- **2026-12-28 - Passwordless accounts and Web Push.** Team accounts with no
  password hash can sign in without a password only when not marked admin;
  hashed accounts and admins still require passwords. Signed-in users opt in
  to generic assignment and deadline push notifications. Apps Script owns
  subscriptions and the Worker secret; the Cloudflare Worker performs RFC
  8291 encryption/VAPID signing without receiving task details. An hourly
  trigger checks the existing three-day deadline window and stores
  person/task/deadline dedup keys. Account deletion clears their push data.
  Setup remains manual; no external service was contacted or deployed in this
  change. Tests 41 → 49.
- **2026-12-28 - Admin-only missions.** User asked for missions that only admins
  can view. Added `admin_only` to the task shape; old tasks default to public.
  Active admins get a checkbox in the task modal and a neutral lock badge.
  `board` requires a valid admin session to include private tasks; `batch`
  preflights private task inserts/updates/deletes so unauthorized batches make
  no partial writes. The manage page and dashboard pass the existing session
  token, and signing out removes private tasks from their local caches and
  queued writes. Calendar sync removes an event when a task becomes private and
  never creates one for private tasks. Sheet direct access is not covered by
  the API permission check; keep the Sheet unshared with non-admins. Assets
  bumped to `v=23`, matching `SW_VERSION`; tests 39 → 41. Updated `Code.gs`
  must be deployed before the feature works on the live backend; no push or
  deploy in this change.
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
  login. Public task editing remains open to everyone; settings/account actions are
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
- **Auth gates settings and private tasks, not public tasks.** Anyone with the
  URL can add, edit, complete, or delete public tasks; only subteam/person
  management and account changes require an admin. This is deliberate so
  students can work from any shared phone without login friction.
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
- **Board polling and push delivery are separate.** The dashboard can be up to
  10 seconds stale. Push delivery requires a configured Worker, permission,
  network access, and a live browser push subscription; transient assignment
  send failures do not retry an unchanged assignment.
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