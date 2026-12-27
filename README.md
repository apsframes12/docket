# Docket

Avy's calendar and task hub, part of **The Hideaway** (with Fit Check and Stack).
Live at https://apsframes12.github.io/docket/ · preview with sample data: `?demo`

- Today: greeting, weather, heads-up cards (tests coming, due soon, overdue, double-booked), hour-by-hour day with free time, to-dos, next 7 days.
- Calendar: month grid, week and day hour views. Tap empty time to add.
- Tasks, tests, assignments, reminders, notes, checklists, repeating items, categories with colors.
- Ask: a chat that answers questions about your schedule and adds, moves, edits or checks off items in plain words ("Miss Simpson announced an algebra test Friday"). Runs on Avy's own free Gemini key (Settings > Ask), straight from the page; deletes wait for a tap, every change has Undo.
- Quick add understands plain words: "chem test fri", "karate every tue and thu 6-7pm".
- Study plan: finds free evenings before a test and blocks study time.
- Google Classroom: assignments, due dates, turned-in status, and tests mentioned in announcements.
- .ics import, backup file, reminders while open.

## Data
No server and no database service. Data stays on the device (IndexedDB) and, if connected, syncs through a hidden
app-data folder in Avy's own Google Drive. The shared layer lives in `kit/` (same in every Hideaway app).
Device passcode is shared with The Avenue. Nothing personal is in this repo.

## Google setup (one time, for every Hideaway app)
See Settings > Google setup in the app. The OAuth client ID goes in `kit/config.js` (`googleClientId`) or in Settings.
It is not a secret. No client secret is used.

## Pop-up notifications (with Docket closed)
`worker/hideaway-push.js` is a free Cloudflare Worker (KV binding `PUSH`, secret `PAIR_CODE`, cron `* * * * *`).
Docket sends it only reminder times plus notes sealed with a key that stays on the device; the service worker
opens them when the push arrives. The Worker makes its own push (VAPID) keys on first run. Setup steps are in
Docket > Settings > Pop-up notifications.
