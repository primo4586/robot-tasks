# FRC 4586 Primo - Robot Task Management

A simple, easy-to-use task management web app for FRC Team 4586 Primo to manage robot tasks across subteams.

## Features

- **Subteam Lists**: Separate task list per subteam (Mechanical, Electrical, Programming, and Drive by default)
- **Configurable Subteams & Team Members**: Add, rename, or delete subteams and team member names with the ⚙️ Manage button
- **Task & Subtask Assignments**: Pick a responsible person for any task or subtask; their name shows as a badge on both pages, and renaming/removing a person updates assignments automatically
- **Hebrew First**: RTL interface in Hebrew with Heebo font, and bidi handling so English task titles read correctly inside Hebrew lines
- **Easy Task Management**: Add tasks with optional deadlines and custom color-coded tags, shown as pills on both pages
- **Task Completion**: Mark tasks as done with a simple checkbox
- **Deadline Tracking**: Set deadlines and see overdue tasks highlighted in red
- **Drag & Drop Reordering**: Reorder tasks by dragging them to your preferred position
- **Shared Board**: One Google Sheet holds every task, so everyone who opens the site sees the same list
- **Lab Dashboard**: A read-only page (`dashboard.html`) shows every subteam's tasks side by side with progress and deadline highlights. Refreshes every 10 seconds, ideal for a screen in the lab
- **Offline Friendly**: Both pages cache their app shell and board in the browser. With no connection the app looks and works the same, edits are saved on the device and sync automatically when the connection returns

## Usage

1. Select a subteam from the tabs at the top
2. Click "+ Add Task" to create a new task
3. Enter a task title, optional deadline, custom tags with a color for each, and an optional task/subtask assignee
4. Add team member names in the ⚙️ Manage window under "חברי צוות"
5. Check the box to mark tasks as complete
6. Drag tasks to reorder them
7. Click the trash icon to delete a task

## Running Locally

Simply open `index.html` in a web browser. No server required!

## Deployment

This is a static site that can be deployed to GitHub Pages:

1. Push this repository to GitHub
2. Go to Settings > Pages
3. Select the main branch as the source
4. Your site will be available at `https://your-username.github.io/repository-name/`

## Sharing setup (one-time, ~15 min)

The site is static, so shared tasks live in a Google Sheet behind a small Google Apps Script API. Do this once with the team's Google account:

1. Create a Google Sheet (sheets.new) and name it, e.g. `FRC 4586 robot tasks`.
2. Extensions → Apps Script. Delete the starter code, paste all of `Code.gs`, save.
3. Run the `setup` function once (approve the permissions Google asks for).
4. Deploy → New deployment → Web app. Execute as: **Me**. Who has access: **Anyone**. Deploy and copy the `/exec` URL.
5. Put that URL into `shared.js` as `API_URL` and commit. Until then the site runs per-device and shows a note saying so.

The Sheet is the source of truth. Tabs `subteams`, `tasks`, and `people` can be opened and fixed by hand at any time. If the `people` tab is missing, the updated `Code.gs` creates it on the first write.

## Future Enhancements

- Authentication for team members
- Shared task lists across team members
- Task categories/priorities
- Activity history

## Project docs

- [`AGENTS.md`](AGENTS.md) — rules for AI agents working on this repo (start here)
- [`CONTEXT.md`](CONTEXT.md) — living context: current state, architecture, decision log
- [`DESIGN.md`](DESIGN.md) — the visual contract: palette, layout, RTL rules
- [`TESTS.md`](TESTS.md) — testing policy
