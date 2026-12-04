# FitCheck

A step leaderboard for a group of friends. Each person's iPhone runs an Apple
Shortcut once a day that reads their step count from Health and posts it to a
Cloudflare Worker. The same Worker stores the numbers in a D1 database and
serves the webpage that shows today's ranking and the last 7 days.

One URL, no server to run, free on Cloudflare's free tier.

```
iPhone Shortcut --POST /submit--> Cloudflare Worker + D1 --GET /api/steps--> web page
                                        (also serves the page)
```

## Layout

| Path                    | What it is                                                  |
|-------------------------|-------------------------------------------------------------|
| `worker/index.js`       | The Worker: `/submit`, `/api/steps`, `/admin/members`       |
| `worker/schema.sql`     | The two D1 tables                                           |
| `wrangler.jsonc`        | Cloudflare config: Worker name, D1 binding, static assets   |
| `web/`                  | The page: `index.html`, `app.js`, `style.css`, `config.js`  |
| `shortcut/SHORTCUT.md`  | The Shortcut, action by action, plus the automation         |

## Setup

You need Node.js (already installed here) and a free Cloudflare account.

### 1. Install and log in

```powershell
npm install
```

```powershell
npx wrangler login
```

The second command opens a browser to approve access.

### 2. Create the database

```powershell
npm run db:create
```

It prints a `database_id`. Paste it into `wrangler.jsonc` where it says
`REPLACE-WITH-ID-FROM-db-create`. Then create the tables:

```powershell
npm run db:init
```

### 3. Set the admin secret

This is the password you'll use to add friends. Pick something long.

```powershell
npx wrangler secret put ADMIN_SECRET
```

### 4. Deploy

```powershell
npm run deploy
```

It prints your URL, something like `https://fitcheck.yourname.workers.dev`.
Open it: the page loads with "No steps logged yet today."

### 5. Add your friends

Each friend needs a token. Ask the Worker for one (replace the URL and secret):

```powershell
Invoke-RestMethod -Method Post -Uri "https://fitcheck.yourname.workers.dev/admin/members" -Headers @{ Authorization = "Bearer YOUR-ADMIN-SECRET" } -ContentType "application/json" -Body '{"name":"Ola"}'
```

It returns `{ name, token }`. Send each person their token privately; it's
the only thing that identifies them when their Shortcut posts steps.

List everyone, with the last day they logged:

```powershell
Invoke-RestMethod -Uri "https://fitcheck.yourname.workers.dev/admin/members" -Headers @{ Authorization = "Bearer YOUR-ADMIN-SECRET" }
```

Remove someone (their history goes too):

```powershell
Invoke-RestMethod -Method Delete -Uri "https://fitcheck.yourname.workers.dev/admin/members/THEIR-TOKEN" -Headers @{ Authorization = "Bearer YOUR-ADMIN-SECRET" }
```

### 6. Each friend's phone

Follow `shortcut/SHORTCUT.md`. Build the Shortcut yourself first, test it,
then share it as an iCloud link; each friend swaps in their own token and
turns on the daily automation.

## Running it locally

```powershell
npm run db:init:local
```

```powershell
npm run dev
```

That starts the Worker at <http://localhost:8787> with a local copy of the
database. The admin secret for local runs is in `.dev.vars`. To just look at
the layout with fake numbers, set `demo: true` in `web/config.js`.

## Notes

- Re-submitting the same day overwrites it, so running the Shortcut several
  times a day is fine and keeps the board current.
- The day is whatever the phone says it is, so friends in different time zones
  each log their own local day.
- Changing the page or Worker: edit, then `npm run deploy` again.
- Fitbit doesn't sync into Apple Health by itself. See the end of
  `shortcut/SHORTCUT.md` for options.
- The page refreshes itself every 5 minutes.

## Later, if you want more

- **Fitbit without a phone step**: add a cron trigger to the Worker that calls
  the Fitbit Web API (OAuth) and writes to `daily_steps`.
- **Android friends**: a Tasker or Health Connect script posting to `/submit`,
  or the Fitbit path above.
- **Streaks, monthly totals, a group goal**: all derivable from `daily_steps`
  in the page with no schema change.
