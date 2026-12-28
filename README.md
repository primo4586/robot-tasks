# FRC 4586 Primo - Robot Task Management

A simple, easy-to-use task management web app for FRC Team 4586 Primo to manage robot tasks across subteams.

## Features

- **Subteam Lists**: Separate task list per subteam (Mechanical, Electrical, Programming, and Drive by default)
- **Configurable Subteams & Team Members**: Add, rename, or delete subteams and team member names with the ⚙️ Manage button
- **Accounts & Admin Settings**: Give a team member a password and mark them as admin (`מנהל/ת`). Only admin accounts see the ⚙️ Manage button and can change subteams, people, or accounts. Anyone can sign in to their own account with the 🔑 button and sign out again
- **Task & Subtask Assignments**: Pick a responsible person for any task or subtask; their name shows as a badge on both pages, and renaming/removing a person updates assignments automatically
- **Hebrew First**: RTL interface in Hebrew with Heebo font, and bidi handling so English task titles read correctly inside Hebrew lines
- **Easy Task Management**: Add tasks with optional deadlines and custom color-coded tags, shown as pills on both pages
- **Task Completion**: Mark tasks as done with a simple checkbox
- **Deadline Tracking**: Set deadlines and see overdue tasks highlighted in red
- **Google Calendar Sync**: Tasks with deadlines appear as all-day events on a shared Google Calendar; editing, completing, or deleting a task updates the calendar automatically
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
8. Click 🔑 התחברות to sign in to your account; when signed in, the button shows your name and clicking it signs you out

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
6. Optional: connect Google Calendar by following **Google Calendar sync** below (runs `setupCalendar` once and publishes a new web app version).

The Sheet is the source of truth. Tabs `subteams`, `tasks`, and `people` can be opened and fixed by hand at any time. If the `people` tab is missing, the updated `Code.gs` creates it on the first write.

## Accounts and admin setup (one-time, ~5 min)

Accounts are optional until someone creates the first admin. Tasks and the dashboard stay open to everyone; only the ⚙️ settings (subteams, people, passwords, admin flags) are restricted.

1. Complete the **Sharing setup** above, then replace `Code.gs` in Apps Script with the current version from this repository and save.
2. Publish the backend update: **Deploy → Manage deployments → pencil → Version: New version → Deploy** (same `/exec` URL, no change to `API_URL`).
3. Open the site and click ⚙️ ניהול. While no admin exists, the window explains that you are setting up the first admin.
4. Add a team member under "חברי צוות", set a password, and tick **מנהל/ת**. The window then asks you to sign in to that account; enter the password you just set.
5. That account now sees ⚙️ ניהול. From there an admin can set or reset anyone's password, promote/demote admins (a password is required to be an admin), and add or remove people and subteams. The last admin cannot be demoted or removed.
6. Passwords are salted and hashed in the `people` tab (`password_salt`, `password_hash`); they are never sent back to the browser. Old `people` rows without the new columns still load as non-admin accounts without a password.

Notes:
- Do step 2 before sharing the new site. Until the Sheet has an active admin, anyone who opens the site can claim the first admin account, so set it up right away.
- Signing in is per browser and survives reloads. Sessions are stored in Apps Script Script Properties and end when you click your name to sign out.
- Anyone can still add, edit, complete, and delete tasks without signing in; accounts gate settings and account management only.

## Google Calendar sync (one-time, ~10 min)

The Apps Script backend mirrors open tasks that have a deadline onto a dedicated Google Calendar named `FRC 4586 משימות`. Each task becomes an all-day event on its deadline date. Editing a task updates its event; completing it, removing its deadline, or deleting it removes the event. Tasks without a deadline do not appear. The app never touches Google Calendar directly — the script does, using the team Google account. No Google Calendar credentials or secrets are added to the site.

1. Complete the **Sharing setup** above, then open the team Sheet → **Extensions → Apps Script**.
2. Replace the code in `Code.gs` with the current `Code.gs` from this repository and save (Ctrl+S).
3. At the top of the Apps Script editor, choose `setupCalendar` from the function dropdown and click **Run**.
   - The first run opens **Authorization required**: click **Review permissions** → choose the team Google account → **Advanced** → **Go to … (unsafe)** → **Allow**. (This is Google's normal screen for your own unverified script.) Grant the Calendar permission so the script can create and update events.
   - If the permission prompt does not appear, click **Run** again. `setupCalendar` creates the calendar (or reuses it), saves its ID in Script Properties as `CALENDAR_ID`, and syncs any existing deadline tasks.
4. Open [Google Calendar](https://calendar.google.com) with the same team account. Under **My calendars** you should now see `FRC 4586 משימות`.
5. Share it with the team: hover `FRC 4586 משימות` → three dots → **Settings and sharing**.
   - Option A (recommended): **Share with specific people or groups** → **+ Add people and groups** → enter each student's Google email → permission **See all event details** → **Send**. They will see the calendar under **Other calendars** after accepting.
   - Option B (public read-only link): under **Access permissions for events**, tick **Make available to public** and choose **See all event details**, then send students the calendar link or public iCal URL so they can add it via **Other calendars → + → From URL**.
6. Optional but recommended — keep the calendar repaired if tasks are edited by hand in the Sheet or a calendar call fails: in Apps Script open **Triggers** (clock icon in the left sidebar) → **+ Add Trigger** → Function `syncCalendar`, Event source `Time-driven`, Type `Minutes timer`, interval `Every 15 minutes` (or `Every hour`) → **Save**. Normal app saves already sync immediately; the trigger only retries and reconciles.
7. Publish the updated backend: Apps Script → **Deploy → Manage deployments** → click the pencil icon next to the existing web app → Version: **New version** → **Deploy**. Keep **Execute as: Me** and **Who has access: Anyone**. Editing the existing deployment keeps the same `/exec` URL, so `API_URL` in `shared.js` does not change.
8. Test it: in the app give a task a deadline — an all-day event appears on that date in `FRC 4586 משימות` (and on students' phones once they added the calendar). Change the deadline or title and see the event update; mark the task done, clear the deadline, or delete the task and the event disappears.

Notes:
- Deleting or editing tasks in the app updates the calendar. If you delete a whole row directly in the Sheet by hand, its old calendar event is not removed automatically — delete stray events in Google Calendar, or use the app's delete button.
- To use an existing calendar instead of the dedicated one, open Apps Script → **Project Settings → Script Properties**, add `CALENDAR_ID` with that calendar's ID, and run `syncCalendar` once. The account must own or have edit access to it.
- If events do not appear, run `setupCalendar` once more in the editor, check the Apps Script **Execution log** for errors, and make sure step 7 published a new deployment version.

## Future Enhancements

- Self-service password change for team members
- Shared task lists across team members
- Task categories/priorities
- Activity history

## Project docs

- [`AGENTS.md`](AGENTS.md) — rules for AI agents working on this repo (start here)
- [`CONTEXT.md`](CONTEXT.md) — living context: current state, architecture, decision log
- [`DESIGN.md`](DESIGN.md) — the visual contract: palette, layout, RTL rules
- [`TESTS.md`](TESTS.md) — testing policy
