# Contributing to Inbox to Calendar

Thanks for helping!

## The easiest way to help: teach it new date formats
All the text understanding is in `src/Parser.gs`, written in plain JavaScript with no Google services.
1. Add a failing case to `tests/parser.test.js`, using **made-up** text.
2. Improve `findDates_`, `findTimes_` or `EVENT_WORDS_` until `npm test` passes (Node 22+).
3. Open a pull request.

Ideas: other languages ("reunión el 5 de enero"), "half past two", "end of month", more time zone names.

## Changing Code.gs
`tests/code.test.js` runs the whole scan against stand-ins for Gmail and Calendar. Please extend it for any behaviour change, and also try your change in a real Apps Script project with a test Google account.

## Rules
- Never send email content to any external service.
- Never change or delete events this script didn't create (check the `inbox2cal` tag).
- Keep the dashboard "Only myself".
- Don't paste real emails into issues or tests.

By contributing you agree to the [Code of Conduct](CODE_OF_CONDUCT.md) and to license your work under MIT.
