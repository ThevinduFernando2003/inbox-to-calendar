# Privacy: Inbox to Calendar

Inbox to Calendar is a Google Apps Script that **you** install in **your own** Google account. It is not a hosted service.

- **No one else receives your data.** The script runs on Google's servers under your account. The author, and anyone else, has no access to your email, calendar or settings.
- **What it reads:** recent Gmail messages (subject, text and calendar-invite attachments), to find meetings and dates.
- **What it writes:** events and reminders in your Google Calendar, a Gmail label ("Added to Calendar") on emails it used, and optional summary emails sent to yourself.
- **What it stores:** your settings, the time of the last check and a short activity log (titles of added events), in the script's private user properties.
- **No AI or third-party services.** Dates are found with text rules inside the script. There are no external network requests.
- **Removing it:** use **Turn off** in the dashboard, or delete the project at script.google.com, then remove its access at https://myaccount.google.com/permissions.
