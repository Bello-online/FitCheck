# FitCheck

A step leaderboard for a group of friends. Each person's iPhone runs an Apple
Shortcut through the day that reads their daily step totals from Health and posts
them to a Cloudflare Worker. The same Worker stores the numbers in a D1 database and
serves the webpage.

The page shows a summary row (group total today, how many are past the goal,
the longest current streak), a ranking you can switch between today, this
week and this month with a finish line at the goal, a 14-day chart with one
row of bars per person (goal-hit days in the accent, the goal as a dashed line
through each row) where tapping a name follows that person and shows their
average, best day, days at goal and streak, a month calendar with a check on every day someone hit the
goal and the winner's name on every day (tap a day for that day's podium with
its medals, the margin of the win, the day's loser and who didn't check in;
arrows or arrow keys look back at earlier months), and a 7-day heat grid, one tile per person per day, goal
days filled in the accent. Today's lanes carry a pace marker (where
12,000 a day would put you at this hour) and an arrow when a rank changed since
yesterday. Above it all sits today's podium, three 3D steps with turning
medals (tap one for confetti), and a badge wall: out in front, loser of the
day with a fresh roast, over the line, comeback, fell off, ghost, on fire,
marathoner, couch of the week, big day and metronome. Confetti also fires
when someone crosses the goal between refreshes. Hover or tap the chart for a
day's numbers. The page follows the system light or dark setting.

One URL, no server to run, free on Cloudflare's free tier.

**Live:** <https://fitcheck.bello-online.workers.dev>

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

## Adding friends

Each friend needs a token. Ask the Worker for one. The admin secret is in
`.dev.vars` on the machine that deployed (that file is gitignored).

```powershell
curl.exe -X POST https://fitcheck.bello-online.workers.dev/admin/members -H "Authorization: Bearer YOUR-ADMIN-SECRET" -H "Content-Type: application/json" -d "{\"name\":\"Ola\"}"
```

It returns `{ name, token }`. Send each person their token privately; it's
the only thing that identifies them when their Shortcut posts steps.

List everyone, with the last day they logged:

```powershell
curl.exe https://fitcheck.bello-online.workers.dev/admin/members -H "Authorization: Bearer YOUR-ADMIN-SECRET"
```

Remove someone (their history goes too):

```powershell
curl.exe -X DELETE https://fitcheck.bello-online.workers.dev/admin/members/THEIR-TOKEN -H "Authorization: Bearer YOUR-ADMIN-SECRET"
```

Use `curl.exe`, not `Invoke-RestMethod`: Windows PowerShell 5.1 defaults to
old TLS versions that Cloudflare rejects.

Then send each friend the shortcut link from `shortcut/SHORTCUT.md` and their
token. The shortcut asks for the token on its first run and stores it on the
phone. They set up the two automations themselves.

## Making changes

Edit the page or the Worker, then:

```powershell
npm run deploy
```

To try changes locally first:

```powershell
npm run dev
```

That serves everything at <http://localhost:8787> against a local copy of the
database (create its tables once with `npm run db:init:local`). To look at the
layout with fake numbers, set `demo: true` in `web/config.js`.

## Setting up from scratch

Only needed on a new machine or a new Cloudflare account.

1. `npm install`
2. `npx wrangler login` (opens a browser to approve)
3. `npm run db:create`, then paste the printed `database_id` into
   `wrangler.jsonc`, and set `account_id` there to the account it was created
   in (needed when a login can see more than one account)
4. `npm run db:init` to create the tables
5. `npx wrangler secret put ADMIN_SECRET` and type a long random password
6. `npm run deploy`

If the account has no workers.dev subdomain yet, register one at the Workers
page of the Cloudflare dashboard before step 6.

## Notes

- Each run of the Shortcut sends the last 7 days as `date,steps` lines, so running it several times a day is fine, and a day's
  late steps are picked up by the next run. A re-sent day overwrites the
  stored one, except that a 0 never replaces a count already there.
- The server keeps nothing before `START_DATE` in `wrangler.jsonc`
  (`YYYY-MM-DD`; empty means the last 60 days). It is set to 2026-12-05, the
  day the challenge started. Change it and `npm run deploy`. `GET /api/config`
  returns it, and the page uses it too: earlier days are greyed out in the
  calendar and left out of every count.
- `/submit` also still accepts the older one-day body `{ token, day, steps }`,
  so phones on the old Shortcut keep working.
- Workers Logs are on (`observability` in `wrangler.jsonc`): errors and any
  `console.log` show in the Cloudflare dashboard under Workers & Pages →
  fitcheck → Logs. `npx wrangler tail fitcheck` streams them live.
- The day is whatever the phone says it is, so friends in different time zones
  each log their own local day.
- Fitbit doesn't sync into Apple Health by itself. See the end of
  `shortcut/SHORTCUT.md` for options.
- The page updates live. A Durable Object (`Live` in `worker/index.js`) holds
  a WebSocket to every open page and `/submit` pushes each saved batch to it,
  so a phone's check-in shows on the board within a second. A page that
  can't hold a socket polls `GET /api/version` (the newest `updated_at`)
  every 15 seconds instead, and every page still does a full refresh every
  5 minutes and whenever it comes back to the foreground.

## Later, if you want more

- **Fitbit without a phone step**: add a cron trigger to the Worker that calls
  the Fitbit Web API (OAuth) and writes to `daily_steps`.
- **Android friends**: a Tasker or Health Connect script posting to `/submit`,
  or the Fitbit path above.
- **Streaks, monthly totals, a group goal**: all derivable from `daily_steps`
  in the page with no schema change.
