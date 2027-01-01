# FRC 4586 Primo - Robot Task Management

A simple, easy-to-use task management web app for FRC Team 4586 Primo to manage robot tasks across subteams.

## Features

- **Subteam Lists**: Separate task list per subteam (Mechanical, Electrical, Programming, and Drive by default)
- **Configurable Subteams & Team Members**: Add, rename, or delete subteams and team member names with the ⚙️ Manage button
- **Accounts & Admin Settings**: Give a team member a password and mark them as admin (`מנהל/ת`). Only admin accounts see the ⚙️ Manage button and can change subteams, people, or accounts. Team accounts without passwords can also sign in by leaving the password field empty
- **Notifications**: Signed-in users can opt in to generic notifications for new assignments and approaching deadlines. Web Push works with the app closed when the browser and operating system allow it
- **Admin-only Missions**: Admins can mark a mission private; only signed-in admins can view or change it in the app or dashboard
- **Task & Subtask Assignments**: Pick a responsible person for any task or subtask; their name shows as a badge on both pages, and renaming/removing a person updates assignments automatically
- **Hebrew First**: RTL interface in Hebrew with Heebo font, and bidi handling so English task titles read correctly inside Hebrew lines
- **Easy Task Management**: Add tasks with optional deadlines and shared color-coded labels; settings managers can rename labels or change their colors across existing tasks
- **Task Completion**: Mark tasks as done with a simple checkbox
- **Deadline Tracking**: Set deadlines and see overdue tasks highlighted in red
- **Google Calendar Sync**: Tasks with deadlines appear as all-day events on a shared Google Calendar; editing, completing, or deleting a task updates the calendar automatically
- **Drag & Drop Reordering**: Reorder tasks by dragging them to your preferred position
- **Shared Board**: One Google Sheet holds every task, so everyone who opens the site sees the same list
- **Lab Dashboard**: A read-only page (`dashboard.html`) shows every subteam's tasks side by side with progress and deadline highlights. Refreshes every 10 seconds, ideal for a screen in the lab
- **Offline Friendly**: Both pages cache their app shell and board in the browser. With no connection the app looks and works the same, edits are saved on the device and sync automatically when the connection returns

The API hides admin-only missions from non-admins. Anyone with direct access to the Google Sheet can still read its rows, so do not share the Sheet with non-admins if those missions must remain confidential.

## Usage

1. Select a subteam from the tabs at the top
2. Click "+ Add Task" to create a new task
3. Enter a task title, optional deadline, pick existing labels (or create a new one with its color), and an optional task/subtask assignee
4. Add team member names in the ⚙️ Manage window under "חברי צוות"
5. Check the box to mark tasks as complete
6. Drag tasks to reorder them
7. Click the trash icon to delete a task
8. Click 🔑 התחברות to sign in to your account. Leave the password field empty if your account has no password; when signed in, the button shows your name and clicking it signs you out
9. Signed-in users can enable or turn off notifications with the button below the task list
10. Admins can check **משימה למנהלים בלבד** when adding or editing a mission; it will be hidden from everyone without an admin account.

## Running Locally

Open `index.html` in a browser to try the interface. Browser notifications
require a secure context: the deployed HTTPS site or a local server such as
`node mock-server.js`. Opening the file directly with a `file://` address
cannot register the service worker needed for push notifications.

## Full deployment

The app has three parts to deploy: the static pages on GitHub Pages, the
Apps Script API connected to the team's Google Sheet, and (for background
notifications) the Cloudflare push Worker. GitHub Pages does not run a build.
For the first setup, do these steps in order:

1. **Set up the Sheet and Apps Script API** by following
   [Sharing setup](#sharing-setup-one-time-15-min). Use the current `Code.gs`
   from this repository. Deploy the web app as **Execute as: Me** and
   **Who has access: Anyone**. Copy its `/exec` URL into `API_URL` in
   `shared.js`.
2. **Deploy the push sender** by following
   [Push notifications setup](#push-notifications-setup-one-time-15-min).
   This is required only for notifications; login and task management use the
   Apps Script API directly.
3. **Publish the current Apps Script backend.** In Apps Script, choose
   **Deploy → Manage deployments**, edit the existing web-app deployment,
   select **New version**, and click **Deploy**. Keep the same `/exec` URL and
   access settings. This publishes passwordless login, admin-only missions,
   assignment alerts, and scheduled deadline reminders. Do not share the Sheet
   with students: it contains private missions and push subscription data.
4. **Publish the pages.** Push the reviewed repository changes to the `main`
   branch used by GitHub Pages. In the repository, open **Settings → Pages**
   and select `main` as the source if Pages is not set up yet. The live pages
   will be at `https://primo4586.github.io/robot-tasks/`.
5. **Create the first admin** using
   [Accounts and admin setup](#accounts-and-admin-setup-one-time-5-min).
   Do this before sharing the site, because first-admin setup is open until
   the first admin account exists.
6. **Verify the live deployment.** Sign in, test public and admin-only tasks,
   and enable notifications from the button below the task list. Test an
   assignment notification with a separate signed-in person's device, then
   test a deadline reminder with an assigned task due within three days.
   Notifications require HTTPS, browser permission, and a browser/OS that
   supports Web Push.

For later updates, publish the changed `Code.gs` as a new Apps Script version
and push the reviewed page changes to `main`. If `push-worker.mjs` changed,
deploy that file to the existing Cloudflare Worker too. Keep the Apps Script
`/exec` URL unchanged when editing its existing deployment. When served HTML,
JavaScript, or CSS changes, keep the asset query versions on both pages and
`SW_VERSION` in `sw.js` in sync; the tests check this.

## Sharing setup (one-time, ~15 min)

The site is static, so shared tasks live in a Google Sheet behind a small Google Apps Script API. Do this once with the team's Google account:

1. Create a Google Sheet (sheets.new) and name it, e.g. `FRC 4586 robot tasks`.
2. Extensions → Apps Script. Delete the starter code, paste all of `Code.gs`, save.
3. Run the `setup` function once (approve the permissions Google asks for).
4. Deploy → New deployment → Web app. Execute as: **Me**. Who has access: **Anyone**. Deploy and copy the `/exec` URL.
5. Put that URL into `shared.js` as `API_URL` and commit. Until then the site runs per-device and shows a note saying so.
6. Optional: connect Google Calendar by following **Google Calendar sync** below (runs `setupCalendar` once and publishes a new web app version).

The Sheet is the source of truth. Tabs `subteams`, `tasks`, `people`, and `labels` can be opened and fixed by hand at any time. If the `people` or `labels` tab is missing, the updated `Code.gs` creates it on the first write. Publish the current `Code.gs` as a new Apps Script version before using the shared label picker or editing labels on the live site.

## Accounts and admin setup (one-time, ~5 min)

Accounts are optional until someone creates the first admin. Public tasks and the dashboard stay open to everyone; only the ⚙️ settings (subteams, people, passwords, admin flags) and missions marked admin-only require an admin session.

1. Complete the **Sharing setup** above, then replace `Code.gs` in Apps Script with the current version from this repository and save.
2. Publish the backend update: **Deploy → Manage deployments → pencil → Version: New version → Deploy** (same `/exec` URL, no change to `API_URL`).
3. Open the site and click ⚙️ ניהול. While no admin exists, the window explains that you are setting up the first admin.
4. Add a team member under "חברי צוות", set a password, and tick **מנהל/ת**. The window then asks you to sign in to that account; enter the password you just set.
5. That account now sees ⚙️ ניהול. From there an admin can set or reset anyone's password, promote/demote admins (a password is required to be an admin), and add or remove people and subteams. The last admin cannot be demoted or removed.
6. Passwords are salted and hashed in the `people` tab (`password_salt`, `password_hash`); they are never sent back to the browser. Old `people` rows without the new columns still load as non-admin accounts without a password.

Notes:
- Do step 2 before sharing the new site. Until the Sheet has an active admin, anyone who opens the site can claim the first admin account, so set it up right away.
- Signing in is per browser and survives reloads. Sessions are stored in Apps Script Script Properties and end when you click your name to sign out.
- On a shared device, sign out when finished; private missions are removed from that browser's task caches and its local push subscription is unsubscribed.
- Accounts without a password can sign in with their name and an empty password field. Accounts with a password, including admins, must enter it.
- Anyone can add, edit, complete, and delete public tasks without signing in; admin-only tasks require an active admin session for reading and writing.
- An admin-only mission is filtered by the Apps Script API, not merely hidden in the page. Sign in as an admin on the management page to see it on the dashboard too. These missions are not copied to the shared Google Calendar.
- If an existing public mission is made admin-only, publish the updated `Code.gs` first, then run `syncCalendar()` once in Apps Script to remove its old shared-calendar event.

## Push notifications setup (one-time, ~15 min)

Notifications use the self-contained `push-worker.mjs` Cloudflare Worker. The Apps Script keeps the shared secret and public VAPID key; only the VAPID public key reaches browsers. Worker requests contain the push subscription and a generic event kind, never task titles, descriptions, or mission data.

1. Generate a VAPID key pair and shared secret with Node.js. This PowerShell
   command prints secrets to the terminal; do not paste them into chat or
   commit them. Keep the private key and shared secret private:

   ```powershell
   node -e "const {webcrypto,randomBytes}=require('node:crypto');(async()=>{const k=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);console.log('VAPID_PUBLIC_KEY='+Buffer.from(await webcrypto.subtle.exportKey('raw',k.publicKey)).toString('base64url'));console.log('VAPID_PRIVATE_KEY='+Buffer.from(await webcrypto.subtle.exportKey('pkcs8',k.privateKey)).toString('base64url'));console.log('PUSH_SHARED_SECRET='+randomBytes(32).toString('base64url'));})();"
   ```

2. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open
   **Workers & Pages → Create application → Create Worker**. After creating it,
   choose **Edit code**, replace the starter code with all of `push-worker.mjs`,
   then **Save and deploy**. Under the Worker **Settings → Variables and
   Secrets**, add:
   - `VAPID_PUBLIC_KEY` as a text variable, using the public key from step 1.
   - `VAPID_PRIVATE_KEY` as a secret, using the private key from step 1.
   - `VAPID_SUBJECT` as a text variable, for example `mailto:team@example.com`.
   - `PUSH_SHARED_SECRET` as a secret, using the shared secret from step 1.

   Save and deploy again after adding the settings. The Worker URL is
   `https://<worker-name>.<account-subdomain>.workers.dev/send`; use the
   actual hostname Cloudflare assigned to the Worker.
3. In the Sheet's Apps Script project, open **Project Settings → Script
   Properties → Add script property** and add:
   - `PUSH_WORKER_URL` = the full Worker `/send` URL from step 2.
   - `PUSH_WORKER_SECRET` = the same shared secret set on the Worker.
   - `PUSH_VAPID_PUBLIC_KEY` = the public key from step 1.

   Do not add the private key to Apps Script or the website. Do not share the
   Sheet with students; it stores push subscription endpoints and admin-only
   missions.
4. In the Apps Script editor, select `setupPushNotifications` in the function
   list and click **Run**. Approve the requested permissions. This creates the
   private subscription/reminder tabs and installs one hourly
   `checkDeadlineReminders` trigger.
5. Replace the Apps Script editor contents with the current `Code.gs` from
   this repository if you have not already done so. Save, then open
   **Deploy → Manage deployments**, edit the existing web-app deployment,
   select **New version**, and click **Deploy**. Keep **Execute as: Me** and
   **Who has access: Anyone**; this keeps the existing `/exec` URL working.
6. Publish the website to GitHub Pages by pushing the reviewed page changes
   to `main`. Open the site over HTTPS, sign in, and choose
   **הפעלת התראות** below the task list. Allow notifications when Firefox or
   the operating system asks. The same button turns them off; signing out
   unsubscribes that device.

Assignment notifications are sent after a saved task/subtask assignment changes. Deadline reminders are sent once per assigned person, task, and deadline during the existing three-day due-soon window. Failed assignment sends do not undo task saves; stale endpoints are removed when the Worker reports that they expired. Delivery still depends on browser permission, network availability, and the push service.

Troubleshooting:
- If enabling notifications says the server does not recognize the action, publish the current `Code.gs` as a new web-app version.
- If push setup is missing, verify all three Apps Script Script Properties and the matching Cloudflare Worker variables/secrets.
- If the VAPID keys are rejected, make sure the same key pair was used: the public key in Apps Script and the Worker must match the private key in the Worker.
- If the Worker returns 502, check its Logs for the safe failure stage, sanitized fetch error, or push-service status; never share the VAPID private key or shared secret.
- If the browser reports CORS with status 401 for the Apps Script `/exec` URL, edit the existing web-app deployment: **Execute as: Me**, **Who has access: Anyone**, select **New version**, and deploy. Keep the `/exec` URL unchanged. A Google sign-in redirect causes this browser error; it is not the app's account login.
- If the hourly reminder trigger fails with `now.getFullYear is not a function`, update the Apps Script project with the current `Code.gs`; time-driven triggers pass an event object, not a date.
- The browser loads `sw.js` from the app's own origin; Cloudflare's Worker sends pushes only after that registration succeeds. A `service_worker` error happens before Cloudflare is contacted.
- Use the HTTPS site (or `http://localhost`) rather than a `file://` page.
- If an error includes a code in parentheses, share that code when troubleshooting; it identifies the failing browser/API step without exposing keys.

## Google Calendar sync (one-time, ~10 min)

The Apps Script backend mirrors public open tasks that have a deadline onto a dedicated Google Calendar named `FRC 4586 משימות`. Each task becomes an all-day event on its deadline date. Editing a task updates its event; making it admin-only, completing it, removing its deadline, or deleting it removes the event. Admin-only tasks are never added to this shared calendar. The app never touches Google Calendar directly — the script does, using the team Google account. No Google Calendar credentials or secrets are added to the site.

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
