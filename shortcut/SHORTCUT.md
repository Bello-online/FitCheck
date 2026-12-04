# The "Send Steps" Shortcut

Each friend builds this once on their iPhone (about 3 minutes), pastes in
their token, and sets it to run automatically. After that it posts their
step count to the leaderboard every day without them touching it.

Build it once yourself, then share it with friends as an iCloud link
(Shortcut → ⋯ → Share). They only have to change the token in step 1.

## Actions, in order

Open the Shortcuts app → `+` → name it **Send Steps**. Add these actions:

1. **Text**
   Paste your personal token (the one the admin endpoint returned, see the
   README). Rename the output variable to `Token` (tap the variable → Rename).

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
   - URL: `https://fitcheck.YOUR-SUBDOMAIN.workers.dev/submit`
     (the URL `npm run deploy` prints, plus `/submit`)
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

If it errors with `unknown token`, the token in step 1 doesn't match a
member. Any other 4xx means the URL or a field name is off; the response
body says which.

## Automate it

Shortcuts app → **Automation** tab → `+` → **Time of Day**.

- Time: **9:00 PM**, Repeat: **Daily**
- Choose **Run Immediately** (not "Run After Confirmation") so it fires
  without a prompt.
- Next → pick **Send Steps**.

Because re-submitting a day overwrites it, you can add more time triggers
(for example 12:00 PM and 6:00 PM too) so the board moves during the day,
and a late one at 11:50 PM to catch the final total.

Time-of-day automations run in the background as long as the phone has been
unlocked at least once since it last restarted.

## Fitbit users

Fitbit does not write to Apple Health, so this Shortcut can't see Fitbit
steps on its own. Two options:

- An iPhone sync app such as *Power Sync for Fitbit* or *Sync Solver*
  copies Fitbit steps into Apple Health, after which the Shortcut works
  unchanged.
- Later, add a scheduled Worker (a cron trigger) that pulls from the Fitbit
  Web API with OAuth and writes to the same `daily_steps` table. No phone
  involved.
