# The "Send Steps" Shortcut

Each friend adds this once on their iPhone and sets it to run on its own. After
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

## Automate it

The board should update through the day. Shortcuts has no "every hour"
repeat (Time of Day only offers Daily, Weekly, Monthly), so use two
automations that together behave like hourly updates:

**1. App trigger, for updates all day**

Shortcuts app -> **Automation** tab -> `+` -> **App**.

- Choose an app you open many times a day, such as Messages, Safari or
  Instagram. Tick **Is Closed**, untick Is Opened.
- Choose **Run Immediately** and turn off **Notify When Run**.
- Next -> pick **Send Steps** -> Done.

Each time that app is closed, the shortcut posts the current count in the
background. On a normal day that is many updates, and none when the phone is
idle, which is fine because the count isn't changing then.

**2. Time trigger, for the final total**

`+` -> **Time of Day** -> **11:55 PM**, Repeat **Daily**, **Run Immediately**,
Notify When Run off -> pick **Send Steps**.

This locks in the day's number even if you never touch the phone late.

Re-submitting a day overwrites it, so the board always shows the latest
count, and the "x min ago" label next to each name shows how fresh it is.

If you'd rather not tie it to an app, add a handful of Time of Day
automations instead, for example 9 AM, 12 PM, 3 PM, 6 PM, 9 PM and 11:55 PM.
Each one is 15 seconds to set up.

A trigger that fires while the phone is locked still runs, as long as the
phone has been unlocked at least once since it last restarted. If a run
happens before any steps are logged (right after midnight), it posts 0 for
the new day, which is correct.

## Fitbit users

Fitbit does not write to Apple Health, so this Shortcut can't see Fitbit
steps on its own. Two options:

- An iPhone sync app such as *Power Sync for Fitbit* or *Sync Solver*
  copies Fitbit steps into Apple Health, after which the Shortcut works
  unchanged.
- Later, add a scheduled Worker (a cron trigger) that pulls from the Fitbit
  Web API with OAuth and writes to the same `daily_steps` table. No phone
  involved.
