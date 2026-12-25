# Inbox to Calendar

**Never miss a meeting buried in your email.** Inbox to Calendar reads your Gmail every 15 minutes and puts meetings, appointments and important dates into Google Calendar, with reminders **1 day before** and **1 hour before**.

It works even if you never opened the email, and even when your computer is off. It runs inside your own Google account as a Google Apps Script.

<p align="center">
  <img src="docs/screenshots/dashboard.png" width="640" alt="Inbox to Calendar dashboard showing events added from email and recent activity">
  <br><sub>The dashboard, shown here with sample data.</sub>
</p>

## What it picks up
- **Calendar invitations** (Google, Outlook, Zoom, Teams). If the invitation is already in your calendar, it just adds the reminders.
- **Plain emails about meetings and dates**, for example:
  - "Kickoff meeting on Monday, January 5, 2027 at 10:30 AM"
  - "Can we do a call tomorrow at 4pm?" · "Catch up next Friday 11am?"
  - "Your interview is on 7th January at 14:00 (GMT+5:30)"
  - "Submission deadline is 10 January", "Sarah's birthday party on Jan 3rd"
- **Meeting links** (Google Meet, Zoom, Teams, Webex) are put in the event's location, so you can join from the reminder.
- **Cancellations** ("Cancelled: Team sync") mark the event as cancelled and remove its reminders.
- Every event links back to the email it came from, and you get a short summary email when new events are added.
- Each event is added once, no matter how many replies mention it.

It ignores quoted old replies, the Promotions, Social and Forums tabs (configurable), and anything already in the past.

## Private by design
- It runs in **your** Google account. There is no server, and no one else (including the author) can see your email.
- Dates are found with fixed text rules in the script itself. No AI service reads your mail.
- The dashboard is set to "Only myself".

## Install (about 5 minutes)
1. Go to **https://script.google.com** → **New project**. Name it *Inbox to Calendar*.
   (Get the files by downloading this repo: **Code → Download ZIP**.)
2. In the editor, delete the sample code in `Code.gs` and paste [`src/Code.gs`](src/Code.gs).
3. Click **+** → **Script**, name it `Parser`, and paste [`src/Parser.gs`](src/Parser.gs).
4. Click **+** → **HTML**, name it `Dashboard`, and paste [`src/Dashboard.html`](src/Dashboard.html).
5. Click ⚙️ **Project Settings** → tick **Show "appsscript.json" manifest file**. Go back to the editor, open `appsscript.json` and replace it with [`src/appsscript.json`](src/appsscript.json).
6. In the toolbar, choose the function **`setup`** and press **Run**. Approve the permissions. Google will say *"Google hasn't verified this app"* because it's your own private script: click **Advanced → Go to Inbox to Calendar (unsafe)** → **Allow**.
7. **Dashboard:** **Deploy → New deployment** → type **Web app** → *Execute as: Me*, *Who has access: Only myself* → **Deploy**. Open the URL and bookmark it.

That's it. `setup` scanned the last 14 days and now checks every 15 minutes.

**Developers:** `npm run login`, `npm run create`, `npm run push` does steps 1–5 with [clasp](https://github.com/google/clasp). Enable the Apps Script API first at https://script.google.com/home/usersettings.

## Two email addresses
| Your situation | What to do |
|---|---|
| **Both addresses arrive in the same Gmail** (an alias, a forwarded work address, or Gmail's *Check mail from other accounts*) | Nothing extra. It reads everything in that Gmail. To limit it, list the addresses under **Only watch these addresses**. |
| **Two separate Google accounts** | Install it in **both** accounts. Then pick one of these: **(a)** each account keeps its own calendar, and you add the other calendar to your Google Calendar view; or **(b)** everything goes into one calendar: in the main account, share your calendar with the second account (Calendar settings → *Share with specific people* → *Make changes to events*), copy the main calendar's **Calendar ID** (*Integrate calendar* section), and paste it into **Calendar ID** in the second account's dashboard. |
| **A non-Gmail address** (Outlook, Yahoo, work) | In Gmail: Settings → *Accounts and Import* → *Check mail from other accounts*, or set up forwarding in that service. It then counts as the first case. |

The 1-day and 1-hour reminders appear on every device signed in to that Google Calendar.

## Dashboard
Shows whether it's on, when it last checked, upcoming events it added, and recent activity. You can also:
- **Check email now**, or **Rescan the last 30 days**
- Change the reminders (e.g. `1440, 60`, or add `10080` for a week before)
- Set the meeting length when an email gives no end time, and the time used for date-only items (default 9:00, or make them all-day)
- Choose how to read dates like 05/01/2027 (day first or month first)
- Relative phrases include “in 3 days” and “end of the month”, based on when the email was received. Times with no am/pm between 1 and 6 (“half past two”, “3:30”) are read as afternoon, because meetings are rarely at that time of night. Write “2:30 am” or “02:30” for early morning.
- Choose the calendar, the addresses to watch, and the summary emails
- **Turn off.** Events already added stay in your calendar.

<p align="center">
  <img src="docs/screenshots/settings.png" width="640" alt="Dashboard settings: reminders, meeting length, date order and addresses to watch">
</p>

## Limits
- The parser recognizes common Spanish dates and times such as “reunión el 5 de enero a las 10” and “el próximo miércoles”.
- Reading natural language is never perfect. Unusual date formats may be missed, and occasionally a non-event email with a date and a word like "meeting" may be added. Added events are light blue and link to their email, so they're easy to check or delete.
- Google's free quotas allow roughly 90 minutes of script time per day for personal accounts, which is plenty for checks every 15 minutes.
- Invitations Gmail already put in your calendar are found by their ID; only reminders are added to them.

## Development
```bash
npm test   # parser tests + end-to-end tests with stand-ins for Gmail and Calendar (Node 22+)
```
`src/Parser.gs` holds all the text understanding with no Google services, so most improvements, such as new date formats or languages, can be tested locally. Add a case to `tests/parser.test.js`.

## Contributing
Missed an email or got a date wrong? Open an issue with the (anonymised) wording, or teach the parser yourself: see [CONTRIBUTING.md](CONTRIBUTING.md).

See also [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md). Licensed under [MIT](LICENSE).
