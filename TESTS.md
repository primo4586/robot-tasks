# Testing

This project is a static site plus a small Apps Script backend. The test suite is
deliberately small. Every test must be able to fail for a real reason. A test that
cannot fail is noise, and noise hides real failures.

Run everything locally with:

```
node --test
```

No dependencies, no browser, no network. The same command runs in CI
(`.github/workflows/ci.yml`) on every push and pull request.

## What we test (targets)

1. **Shared logic (`shared.js`)** — the pure functions both pages and the tests rely
   on: date formatting, overdue and due-soon math, id generation, row normalization,
   urgency ordering, and the `apiPost` error paths. These are pure, so they are
   tested directly.
2. **Backend (`Code.gs`)** — the write path is where silent data corruption would
   hurt. Tests stub `SpreadsheetApp` and `LockService` in memory and verify that
   `setup` creates tabs with correct Hebrew defaults, `board` converts stored
   strings to proper types, `batch` insert/update/delete behave, and forbidden
   sheets and unknown ops are rejected.
3. **Page wiring (`index.html`, `dashboard.html`)** — the cheap guards that catch
   past breakages: script order (`shared.js` before `app.js`/`dashboard.js`),
   Hebrew RTL on every page, versioned asset URLs, and that pure logic is not
   duplicated into the page scripts.

## What we do NOT test

- CSS values, layout, fonts, or anything purely visual. Those are checked by
  looking at the page (screenshot or browser), not by assertions.
- Copy and translations, unless a bug proves they need a guard.
- The Google Sheet itself. It is the datastore, not the code.

## When to add tests

- **New pure logic.** If you add a function with a decision in it (a rule, a
  calculation, a coercion), give it a test in `tests/shared.test.js`.
- **Backend change.** Any change to `Code.gs` ops, headers, or defaults gets a
  stub test in `tests/backend.test.js`.
- **Bug fix.** Add a regression test that fails before the fix and passes after.
  This is the highest-value test you can write.
- **New page.** Add a wiring guard in `tests/pages.test.js` for script order and
  RTL.

When you change only styles or text, do not add a test. Verify by eye instead.

## Test types used

- `node:test` unit tests for pure logic.
- In-memory stubs (`vm` + fake sheet objects) for the backend, so the real
  `Code.gs` code runs without Google.
- Static file guards for page wiring.
- Manual/live verification (browser screenshots, cross-tab sync check) for
  anything visual or end-to-end. This is part of the workflow for UI changes;
  it is not automated because automating a screenshot judgment adds a billion
  brittle assertions that test nothing.

## Rules for keeping tests honest

- A test must assert behavior a user would notice, not implementation trivia.
- Prefer one test per rule. Do not split one rule into five mirror tests.
- If a test needs heavy mocking of the thing under test, it is testing the mock.
  Rethink the design instead.
- Delete tests that only assert constants that never change.