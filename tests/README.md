# Ledger tests

These tests run the real app and the real security rules (`../firestore.rules`) against
**local Firebase emulators**. They never touch the live database, so they're safe to run any
time, and they wipe the emulator's data at the start of each run.

| File | What it checks |
| --- | --- |
| `month-test.cjs` | Month against last month: the sums on awkward dates (the 31st, 29 March, 1 January). |
| `reports-test.cjs` | Daily Reports: thousands of made-up days, with money given, paid back, corrected, taken out and handed over. Every report must match the true cash. Also mistakes put in on purpose, which Ledger has to name. |
| `ask-test.cjs` | Ask Ledger: about a hundred questions as owners would type them, slips included (how staff are doing, advice for staff on their own, what to charge, whether the money is safe, who is online, scams, stories, plain facts, balances, every shop's profit and real life), against a small shop whose figures are known. |
| `rules-test.mjs` | The security rules: each business's data stays private, salespeople can only do what they're allowed, suspensions, usernames, email confirmation for new owners. |
| `e2e.js` | The whole app in a phone-sized browser: signing in as owner or salesperson, logging and deleting, offline logging, the team, reports, PDF, Excel/CSV and backup downloads, wrong phone clocks, sign-up with email confirmation, suspension, legal pages. |
| `reads.js` | A phone that has the ledger does not load it all again, and never misses an entry. |
| `chat.js` | Ask Ledger as a chat: Ledger, one person, all staff or both at once, in the right shop; hold for the menu, swipe to reply, ticks, Star, forward, delete. |
| `cash.js` | Pending, Daily Reports, other terminals, Transaction Log search, Money out and stamp duty on Withdraw+Transfer, on a phone and a computer screen. |
| `shops.js` | An owner with several shops: adding and switching, keeping each shop's records and staff apart, All shops, and the notification bell. |
| `pwa.js` | The installed app: it has a manifest and icons, and once loaded it opens and works with no internet, then uploads when the connection is back. A tab left open moves to a newer version by itself, but not while someone is typing. |
| `emulator.cjs` | Shared helpers: reset the emulators, seed data, open email-confirmation links. |

## Run them

You need Node.js 20 or newer, Java 11 or newer (for the Firestore emulator) and Python 3
(to serve the app locally).

```bash
cd tests
npm install
npx playwright install chromium   # first time only
./run.sh                          # everything
./run.sh rules                    # or one part: rules, email, e2e, cash, shops, pwa
```

`run.sh` serves the app at http://127.0.0.1:8000, starts the Auth and Firestore emulators,
runs the tests and stops everything afterwards. Each line prints `PASS` or `FAIL`, and a run
ends with `ALL PASSED` (or `N passed, 0 failed` for the rules). With no name given, the suites run
side by side in four groups, each with its own emulators. Screenshots go in `tests/out/`.

The browser tests open the app with `?emulator=1`, which points it at the emulators instead of
the live project. The Firebase SDK and jsPDF are served from `node_modules` rather than the
internet.

## On GitHub

`.github/workflows/tests.yml` runs everything on each pull request and on `main`. If something
fails, the screenshots are attached to the run.

## After changing the rules

Run `./run.sh rules`, then paste `firestore.rules` into Firebase console → Firestore Database
→ Rules and press **Publish**. The live app only follows the rules once they're published.
