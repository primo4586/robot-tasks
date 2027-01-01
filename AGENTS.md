# AGENTS.md — rules for working on this app

Read this file at the start of every session. It is the rulebook. Two companion
files: `CONTEXT.md` (current state and decision log — read before you change
anything, update after) and `DESIGN.md` (the visual contract for the UI).
`TESTS.md` covers the testing policy.

## What this app is

A task manager for FRC team 4586 Primo. The users are high-schoolers on phones
plus a read-only dashboard on a lab screen. Hebrew, RTL. Two pages:

- `index.html` — manage tasks per subteam (add, edit, complete, deadlines, reorder)
- `dashboard.html` — wall view of every subteam at once, refreshes every 10s

A Google Sheet behind an Apps Script web app is the single source of truth.

## Iron rules

1. **Simplest for the user, always.** Every feature must be understandable by
   a student with zero explanation. If a change adds a concept, a setting, or
   a step for the user, it must justify itself in one line. When two designs
   both work, ship the one that makes the user think less.
2. **Use the skills in `.agents/skills/`.** Every code change goes through
   `ponytail` (smallest complete change, no bloat). Work in `poteto-mode`
   style — that skill is slash-command-only, so read
   `.agents/skills/poteto-mode/SKILL.md` directly and follow it. The
   `principle-*` skills are the reasoning rules poteto-mode cites; the
   `ponytail-*` skills cover audit, review, and debt. Do not re-derive their
   guidance locally.
3. **Visual check after every deploy.** After pushing, open the live site in a
   browser and look at it: manage page and dashboard, desktop and phone
   viewport (~390px wide). Confirm the page serves the new asset version.
   "Tests pass" is not a visual check.
4. **Keep `CONTEXT.md` current.** Any change to architecture, behavior, or a
   decision gets a log entry there in the same push. Stale context is worse
   than no context.
5. **Follow `DESIGN.md`.** No new fonts, no new accent colors, no second
   urgency hierarchy. If the design genuinely must change, update `DESIGN.md`
   in the same commit and say why.
6. **Tests before commit.** `node --test` passes locally and CI
   (`.github/workflows/ci.yml`) is green on the pushed commit. Follow
   `TESTS.md` for what deserves a test — and what does not.
7. **Bump asset versions when served assets change.** Any edit to `styles.css`,
   any `.js` file, or either `.html` bumps `?v=N` on every asset URL in both
   pages, and bumps `SW_VERSION` in `sw.js` to match (a test enforces they
   agree). This is what kills the stale-cache bug class. Docs-only changes do
   not need a bump.
8. **Hebrew RTL first.** Both pages are `lang="he" dir="rtl"`. New UI gets
   bidi handling (`unicode-bidi: plaintext` on mixed text, `dir="auto"` on
   inputs) and logical CSS properties (`border-inline-start`, never
   `border-left`) for semantic edges.
9. **Do not break the Sheet contract.** The `Code.gs` actions (`board`,
   `batch`), the tab headers, and the task shape are the API. Changing any of
   them without a migration path orphans the team's data. The localStorage
   cache format in `shared.js` must stay readable by clients that have not
   refreshed yet.
10. **No new dependencies.** Vanilla JS, no build step, no frameworks, no npm
    packages. The app is a folder of files that runs on GitHub Pages; keep it
    that way.
11. **Prove it works against the real thing.** Verify behavior in a browser
    against the live backend (or the local mock when exercising writes), not
    just "the code looks right". A change is not done until someone has seen
    it work.
12. **Auth gates settings, accounts, and private tasks.** Admin accounts (people
    with a password and `is_admin`) see the settings UI; account/people/
    subteam writes require an admin session once an active admin exists
    (bootstrap is open until then). Keep every write going through the API
    (no client-side trust), keep passwords salted/hashed server-side, and
    never send hashes/salts or plaintext passwords to the frontend. Public
    tasks stay open to everyone; an `admin_only` task is readable and writable
    only with an active admin session, enforced by the backend board and batch
    actions. A passwordless login is allowed only for a non-admin account with
    no password hash; accounts with hashes and admins must use passwords.
    Keep the Web Push shared secret and VAPID private key server-side; only the
    public VAPID key may reach the browser. Do not add a login wall to public
    task editing or the dashboard.
13. **Never push unless requested.** Do not `git push` (or deploy) unless the
    user explicitly asks in the current request. Committing locally is fine;
    pushing to `main` is what deploys the live site.

## Workflow for every change

1. Read `CONTEXT.md` and the code you will touch.
2. Make the smallest complete change that solves the stated problem.
3. `node --test` passes; add or adjust tests per `TESTS.md`.
4. Commit with a message that says what and why. Push to `main` only when the
   user explicitly requests it (rule 13).
5. CI green on the pushed commit (once pushed).
6. Visual check on the live site (rule 3).
7. Update `CONTEXT.md` if state or decisions moved (rule 4).

## Repo facts

- GitHub: `primo4586/robot-tasks`.
- Live site: `https://primo4586.github.io/robot-tasks/` (dashboard at
  `/dashboard.html`).
- Deploy = push to `main`. GitHub Pages serves the files; there is no build.
- Agent skills live in `.agents/skills/` (mirrored to `.claude/skills/` for
  Claude Code), pinned in `skills-lock.json`. Update the pin, not the folders.