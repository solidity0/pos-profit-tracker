#!/usr/bin/env bash
# Runs every test against local Firebase emulators. Nothing touches the real database.
#   ./run.sh            all tests
#   ./run.sh rules      just the security rules
#   ./run.sh e2e        just the browser tests (also: cash, shops, pwa, email, reads)
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
# index.html must point at the current app.css / app.js (see stamp.sh).
./stamp.sh --check
# The emulator only reads rules inside this folder, so test a fresh copy of the real ones.
# (Each group its own: staff save reports at any hour in the browser tests, so those leave out the time each one opens.)

# Every suite wipes the emulators' data, so for "all" they run side by side in four groups,
# each with its own web server and emulators.
if [ "${1:-all}" = all ]; then
  mkdir -p out
  # Fetched once here: on a new machine the groups would all download it over each other.
  # (Skipped when it's already there: the command also checks in online, and can hang.)
  JAR=$(node -p "require('firebase-tools/lib/emulator/downloadableEmulators').getDownloadDetails('firestore').downloadPath")
  [ -s "$JAR" ] || npx firebase setup:emulators:firestore
  LEDGER_GROUP=1 ./run.sh quick > out/quick.log 2>&1 & A=$!
  LEDGER_GROUP=2 ./run.sh e2e > out/e2e.log 2>&1 & B=$!
  LEDGER_GROUP=3 ./run.sh cash > out/cash.log 2>&1 & C=$!
  LEDGER_GROUP=4 ./run.sh shops > out/shops.log 2>&1 & D=$!
  status=0
  wait $A || { status=1; echo "FAILED: rules, email or pwa"; }
  wait $B || { status=1; echo "FAILED: e2e"; }
  wait $C || { status=1; echo "FAILED: cash"; }
  wait $D || { status=1; echo "FAILED: shops"; }
  cat out/quick.log out/e2e.log out/cash.log out/shops.log
  [ $status = 0 ] && echo "EVERYTHING PASSED" || echo "SOMETHING FAILED (see above)"
  exit $status
fi

# Group 1 (and a suite run on its own) uses the usual ports; 2, 3 and 4 their own.
N=$(( ${LEDGER_GROUP:-1} - 1 ))
export WEB_PORT=$((8000 + N * 10)) AUTH_PORT=$((9099 + N * 10)) DB_PORT=$((8080 + N * 10))
CONFIG=.firebase-$N.json RULES=.firestore-$N.rules
case "$1" in e2e|cash|shops) sed -E "s/(onTime\('[a-z]+', )[0-9]+/\1-99999/g" ../firestore.rules > "$RULES" ;; *) cp ../firestore.rules "$RULES" ;; esac
sed -e "s/\.firestore\.rules/$RULES/" -e "s/9099/$AUTH_PORT/" -e "s/\"port\": 8080/\"port\": $DB_PORT, \"websocketPort\": $((9150 + N * 10))/" \
  -e "s/\"ui\"/\"hub\": { \"port\": $((4400 + N * 10)) }, \"logging\": { \"port\": $((4500 + N * 10)) }, \"ui\"/" firebase.json > "$CONFIG"

# The app, served the way GitHub Pages serves it.
python3 -m http.server "$WEB_PORT" --bind 127.0.0.1 --directory .. >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -f "$CONFIG" "$RULES"' EXIT

case "$1" in
  quick) CMD="node month-test.cjs && node reports-test.cjs && node ask-test.cjs && node rules-test.mjs && node email-service-test.mjs && node pwa.js && node reads.js && node chat.js" ;;
  chat)  CMD="node chat.js" ;;
  rules) CMD="node rules-test.mjs" ;;
  e2e)   CMD="node e2e.js" ;;
  cash)  CMD="node cash.js" ;;
  shops) CMD="node shops.js" ;;
  pwa)   CMD="node pwa.js && node reads.js" ;;
  reads) CMD="node reads.js" ;;
  reports) CMD="node reports-test.cjs && node ask-test.cjs" ;;
  email) CMD="node email-service-test.mjs" ;;
  *) echo "usage: ./run.sh [all|rules|email|e2e|cash|chat|shops|pwa|reads|reports]"; exit 1 ;;
esac

# Lets the page's test routes also answer the service worker's requests (pwa.js).
export PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1
npx firebase --config "$CONFIG" emulators:exec --only firestore,auth --project ledger-3c7f0 "$CMD"
