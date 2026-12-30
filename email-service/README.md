# Ledger's email service

A small Cloudflare Worker that sends Ledger's password reset, "confirm your email" and
change-of-email emails from Ledger's Gmail (`smtp.gmail.com`), and owners' weekly backup and daily summary.
Those two read Firestore as the signed-in person, so the security rules apply, and go only to the owner's own email. Firebase still creates the one-time codes, but the emails and links are Ledger's.
If this service is down or Gmail refuses an email, the app falls back to Firebase's own email.

It also alerts the owner's phone (Web Push) when a report comes out short or over: `PUSH_KEY` is the public half of the key, also in `../app.js`.

Tests: `tests/run.sh email` (runs `worker.js` against the Auth emulator).

## Deploying

From this folder:

1. `npx wrangler@4 login`
2. `npx wrangler@4 deploy`. If the URL it prints changes, update `EMAIL_SERVICE` in `../app.js`.
3. Add the three keys. They are stored by Cloudflare and never go in this repo:
   - `npx wrangler@4 secret put GMAIL_APP_PASSWORD` and paste an app password for the Gmail in
     `SENDER_EMAIL` (https://myaccount.google.com/apppasswords; that Gmail needs 2-Step
     Verification on). Changing the Gmail's own password cancels it: make a new one and run this again.
   - `npx wrangler@4 secret put SERVICE_ACCOUNT_JSON < path/to/key.json`, using a key from
     Firebase → Project settings → Service accounts → Generate new private key. Delete the
     downloaded file afterwards.
   - `npx wrangler@4 secret put PUSH_PRIVATE_KEY`, the private half of `PUSH_KEY`. If it is ever replaced, change
     `PUSH_KEY` here and in `../app.js` with it; owners' phones sign up again when they open Ledger.
4. For calls on networks that block a direct way between two phones, a relay: in the Cloudflare dashboard, under
   Realtime, make a TURN key (the first 1,000 GB each month are free), then
   `npx wrangler@4 secret put TURN_KEY_ID` and `npx wrangler@4 secret put TURN_KEY_TOKEN`. Without them calls still
   work wherever the two phones can reach each other directly.

Gmail allows about 500 emails a day. If emails stop, `npx wrangler@4 tail` shows the step that
failed: `smtp sign-in 535` means the app password no longer works.
