# The "Send Steps" Shortcut

Each friend adds this once on their iPhone and sets it to run on its own. After
that it posts their step count to the leaderboard without them touching it.

## Get it

The finished shortcut is shared here:

<https://www.icloud.com/shortcuts/84927de32bdc44898289226389cf1ec9>

It's called **Submit Steps with Stored Token**; pick that name when setting up
the automations below. It sends the last 7 days on every run.

Open it on the iPhone, tap **Add Shortcut**, then run it once. The first run
asks for a **Token**: paste the one you were sent. The shortcut stores it on
the phone and never asks again. iOS then asks for Health access to Steps: tap
**Allow**. Your name shows on the board a few seconds later.

The stored-token actions it uses need a recent iOS. If the link won't add on
an older phone, build it by hand from the recipe below instead, with the
token pasted into a Text action at the top.

## What it sends

Every run sends the token and one line per day, `date,steps`, for each day
in the shortcut's window (the last 7 days in the shared version) up to today:

```json
{ "token": "…", "data": "2026-12-01,3459\n2026-12-02,7922\n2026-12-03,7496" }
```

Sending the whole history each time, instead of only today's sum, means:

- Steps taken after the last run of a day still get counted: the next run,
  the next morning, sends that day again with its final total.
- Apple Watch steps that reach the iPhone late are picked up the same way.
- A run that can't read Health (the phone was locked) stops with an error
  before sending anything, so nothing is overwritten with 0.

Re-sending a day overwrites it, except that a 0 never replaces a count
already stored. Days before the board's `START_DATE` (in `wrangler.jsonc`) are
skipped, so the shortcut's own start date can be earlier without harm. A line
that isn't exactly `YYYY-MM-DD,number` is skipped and counted in the reply as
`skipped_malformed`.

## Actions, in order (if building it by hand)

Open the Shortcuts app → `+` → name it **Send Steps**. Add these actions:

1. **The token.** The shared version does this with stored content, so it
   asks once:
   - **Get Stored Content** for key `fitcheck_token`
   - **If** Stored Content **has any value** → **Get Variable** Stored Content
   - **Otherwise** → **Ask for Input** with prompt `Token`, then **Set Stored
     Content** `fitcheck_token` to Provided Input, then **Get Variable**
     Provided Input
   - **End If**. Its output, **If Result**, is the token.

   Building it for yourself, a single **Text** action holding your token
   does the same job.

2. **Find Health Samples**
   - Type: **Steps**
   - Add filter: **Start Date** → **is in the last** `7` **days**.
     The filter applies to the grouped daily totals, which start at
     midnight, so each day is either sent whole or left out, never cut
     short. A run seven days ago at noon leaves that day out rather than
     sending half of it. A wider window catches up after a longer gap
     without runs; 7 days keeps each request small.
     (A fixed **is after** date works too; set its time to **12:00 AM**,
     because any later time leaves that whole day out.)
   - Tap the ▸ to expand options, then set **Group By: Day**
     (Grouping gives one sample per day and makes Health de-duplicate iPhone
     and Apple Watch counts. Without it steps are counted about twice and
     each day turns into hundreds of small samples.)
   - Sort by: **Start Date**, **Oldest First**. Limit: off.
   - No **Source** filter. Filtering to one device (say, an Apple Watch)
     leaves out the steps counted by the other, and on anyone else's phone
     it matches nothing at all.

3. **Repeat with Each** item in **Health Samples**. Inside the repeat:
   1. **Format Date**
      - Date: **Repeat Item**, then tap it and choose **Start Date**.
        This matters: a bare Repeat Item formats as two dates, its start and
        its end, on two lines. The count then lands on the end date, which
        for a day whose last steps ran past midnight is the next day.
      - Date Format: **ISO 8601**, **Include ISO 8601 Time** off. This writes
        `2026-12-04` whatever calendar the phone uses; a Custom `yyyy-MM-dd`
        can come out as a Buddhist or Japanese year on phones set to those
        calendars.
   2. **Get Details of Health Sample** → **Value** of **Repeat Item**
   3. **Text**: `Formatted Date`, a comma, `Value`, nothing else, so each
      line reads like `2026-12-02,7922`.

   **End Repeat**

4. **Combine Text**
   - Input: **Repeat Results**
   - Combine with: **New Lines**

5. **Get Contents of URL**
   - URL: `https://fitcheck.bello-online.workers.dev/submit`
     (your deployed Worker URL plus `/submit`)
   - Tap ▸ to expand.
   - Method: **POST**
   - Request Body: **JSON**, add two fields:
     | Key     | Type | Value                        |
     |---------|------|------------------------------|
     | `token` | Text | the token from step 1        |
     | `data`  | Text | **Combined Text** from step 4 |

6. (Optional) **Show Notification** with **Contents of URL** so a manual run
   shows the reply: how many days were saved, how many were skipped, and the
   numbers received.

Run it once by tapping ▶. The first run asks for Health access to Steps:
tap **Allow**. Open the webpage and the numbers should be there, including
earlier days back to the start date.

If it errors with `unknown token`, the token doesn't match a member. Any
other 4xx means a URL or field is off; the response body says which (for
example a date that doesn't exist, or a step count with a decimal point). If
the reply shows `saved: 0` with the phone unlocked, check the Find Health
Samples filters.

Older copies of the shortcut that send `{ token, day, steps }` for today
still work, so friends can switch over whenever they update.

## Automate it

The board should update through the day. Shortcuts has no "every hour"
repeat, so instead hang the shortcut on things you do anyway. Every
automation below is set up the same way: Shortcuts app -> **Automation** tab
-> `+` -> pick the trigger -> **Run Immediately**, **Notify When Run** off ->
pick the shortcut (**Submit Steps with Stored Token**, or **Send Steps** if you
built it by hand) -> Done.

Each run sends the last 7 days, so how often it runs only decides how fresh
today's number is. Nothing is lost between runs: a late walk is picked up by
the next run, even the next morning.

### The main one: closing apps you use all day

**App** -> **Choose** -> select several apps you open many times a day
(Messages, WhatsApp, Instagram, Safari, Mail, Maps, Music...). One automation
can watch many apps. Tick **Is Closed**, untick Is Opened.

This is the best trigger by far. It fires dozens of times a day, always while
the phone is unlocked (so Health can be read), and mostly while you are up
and about, which is when the count changes. **Is Closed** runs as you leave
the app, so it never slows down opening one.

### Locked phone: the catch with every other trigger

iOS encrypts Health data while the phone is locked. A run that fires then
can't read steps: it stops at Find Health Samples with the notification
**"Protected health data is inaccessible"** and sends nothing. No harm is done
(nothing is overwritten, and the next unlocked run sends the last 7 days),
but the error banner shows up every time, and Shortcuts has no way to catch
or hide it.

So the app trigger is the one to rely on. Triggers that usually fire with the
phone locked or in a pocket mostly produce that error instead of an update:

- **Charger** -> **Is Disconnected**: you usually unplug before unlocking.
- **Time of Day**: often fires while the phone sits locked.
- **Wi-Fi** joins / leaves, **Leave** / **Arrive**: the phone is usually in a
  pocket. (Leave / Arrive needs location access but isn't a battery drain:
  iOS watches for crossing a ~100-200 m boundary using cell and Wi-Fi signals
  it tracks anyway, not continuous GPS, and the location never leaves the
  phone.)
- **Apple Watch Workout** -> **Ends**: works only if the phone happens to be
  unlocked, or was locked very recently, when the workout ends.

Add one of these only if the occasional error banner doesn't bother you.
To keep one without the banner, turn off Shortcuts notifications: Settings ->
**Notifications** -> **Shortcuts** -> **Allow Notifications** off. That also hides
the "running your automation" banners, but it hides real errors too (a wrong
token, the server down) and notifications from your other shortcuts, so test
it once and only do it if the app trigger isn't enough. If
iOS asks "Run Submit Steps…?" when the trigger fires, that automation is set
to Ask Before Running; switch it to **Run Immediately**.

### What doesn't work, or isn't needed

- There is no hourly or "every N minutes" trigger. A handful of Time of Day
  automations (9 AM, 12 PM, 3 PM, 6 PM, 9 PM) is the closest, but they hit
  the locked-phone error whenever the phone is locked at that time.
- An 11:55 PM run isn't needed for the final total: the next morning's first
  run sends yesterday's full count.
- Running often is fine: each run is one small request that overwrites the
  same 7 days, with no rate limit and no noticeable battery cost.
- Low Power Mode and Focus modes can delay or skip background runs. The
  next app close makes up for it.
- Right after midnight there is no sample for the new day yet, so the new day
  shows as not logged until the first steps.

If the board stops updating for someone, open the shortcut and tap ▶ with
the phone unlocked. An error there says what is wrong ("Protected health
data is inaccessible" means the phone was locked; that's expected for locked
runs and not a fault). If the manual run
updates the board, the shortcut is fine: check that the automations are
still on and set to Run Immediately.

## Fitbit users

Fitbit does not write to Apple Health, so this Shortcut can't see Fitbit
steps on its own. Two options:

- An iPhone sync app such as *Power Sync for Fitbit* or *Sync Solver*
  copies Fitbit steps into Apple Health, after which the Shortcut works
  unchanged.
- Later, add a scheduled Worker (a cron trigger) that pulls from the Fitbit
  Web API with OAuth and writes to the same `daily_steps` table. No phone
  involved.
