# The "Send Steps" Shortcut

Each friend adds this once on their iPhone and sets it to run hourly. After
that it posts their step count to the leaderboard without them touching it.

## Get it

The finished shortcut is shared here:

<https://www.icloud.com/shortcuts/3d95d37896674c3dbce337c1772881f5>

Open it on the iPhone, tap **Add Shortcut**, then run it once. The first run
asks for a **Token**: paste the one you were sent. The shortcut stores it on
the phone and never asks again. iOS then asks for Health access to Steps: tap
**Allow**. Your name shows on the board a few seconds later.

The stored-token actions it uses need a recent iOS. If the link won't add on
an older phone, build it by hand from the recipe below instead, with the
token pasted into a Text action at the top.

## Actions, in order (if building it by hand)

Open the Shortcuts app → `+` → name it **Send Steps**. Add these actions:

1. **Text**
   Paste your personal token (the one the admin endpoint returned, see the
   README). Rename the output variable to `Token` (tap the variable → Rename).
   The shared version instead keeps the token in on-device storage and asks
   for it on first run, which is nicer to share. Either works.

2. **Find Health Samples**
   - Type: **Steps**
   - Add filter: **Start Date** → **is today**
   - Tap the ▸ to expand options, then set **Group By: Day**
     (Grouping is what makes Health de-duplicate iPhone and Apple Watch
     counts. Without it the sum is roughly double.)
   - Sort by: none, Limit: off

3. **Calculate Statistics**
   - Operation: **Sum**
   - Input: the **Health Samples** from step 2
   Rename the output variable to `Steps`.

4. **Format Date**
   - Date: **Current Date**
   - Date Format: **Custom**
   - Format String: `yyyy-MM-dd`
   Rename the output variable to `Day`.

5. **Get Contents of URL**
   - URL: `https://fitcheck.bello-online.workers.dev/submit`
     (your deployed Worker URL plus `/submit`)
   - Tap ▸ to expand.
   - Method: **POST**
   - Headers: add one
     | Key            | Value              |
     |----------------|--------------------|
     | `Content-Type` | `application/json` |
   - Request Body: **JSON**, add three fields:
     | Key     | Type   | Value            |
     |---------|--------|------------------|
     | `token` | Text   | `Token` variable |
     | `day`   | Text   | `Day` variable   |
     | `steps` | Number | `Steps` variable |

6. (Optional) **Show Notification** with text `Sent Steps steps` so a manual
   run gives feedback.

Run it once by tapping ▶. The first run asks for Health access to Steps:
tap **Allow**. Open the webpage and the number should be there.

Shortcuts sets the JSON content type itself when the body is JSON, so the
header in step 5 is optional.

If it errors with `unknown token`, the token in step 1 doesn't match a
member. Any other 4xx means the URL or a field name is off; the response
body says which.

## Automate it: hourly

Steps should reach the board every hour. Shortcuts has no "every hour"
trigger, so you create one **Time of Day** automation per hour. Each one
takes about 15 seconds; the whole set is a one-time 5 minute job.

Shortcuts app -> **Automation** tab -> `+` -> **Time of Day**:

- Time: the hour (7:00 AM first), Repeat: **Daily**
- Choose **Run Immediately** (not "Run After Confirmation") so it fires
  without a prompt. Turn off **Notify When Run** so it stays silent.
- Next -> pick **Send Steps** -> Done.

Repeat for every hour you're normally awake and moving, for example 7 AM
through 11 PM on the hour, plus one at **11:55 PM** to catch the final
total for the day. Re-submitting a day overwrites it, so the board just
shows the latest number, and the "x min ago" label next to each name shows
how fresh it is.

A trigger that fires while the phone is locked still runs, as long as the
phone has been unlocked at least once since it last restarted. If a run
happens before any steps are logged (right after midnight), it posts 0 for
the new day, which is correct.

If 17 automations feels like too many, every 2 hours works the same way
with half the taps.

## Fitbit users

Fitbit does not write to Apple Health, so this Shortcut can't see Fitbit
steps on its own. Two options:

- An iPhone sync app such as *Power Sync for Fitbit* or *Sync Solver*
  copies Fitbit steps into Apple Health, after which the Shortcut works
  unchanged.
- Later, add a scheduled Worker (a cron trigger) that pulls from the Fitbit
  Web API with OAuth and writes to the same `daily_steps` table. No phone
  involved.
