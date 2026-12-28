#!/usr/bin/env bash
# Usage: ./test-app.sh stripe|hubspot|gmail|sheets [value]
#   gmail  <to-address>      sends one test email
#   sheets <spreadsheet-id>  appends one row to Sheet1
# Saves a one-step workflow called "App test: <app>", runs it, and prints the result.
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./.env; set +a
APP="${1:?say which app: stripe, hubspot, gmail or sheets}"; ARG="${2:-}"
API="http://localhost:${PORT:-3000}"
call() { curl -fsS -H @<(printf 'authorization: Bearer %s' "$ADMIN_TOKEN") -H 'content-type: application/json' "$@"; }

BODY=$(APP="$APP" ARG="$ARG" python3 -c '
import json, os, sys, datetime
app, arg = os.environ["APP"], os.environ["ARG"].strip()
stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
steps = {
  "stripe":  ("stripe.createCustomer", "stripe",  {"email": "flowforge-test@example.com", "name": "FlowForge test " + stamp}),
  "hubspot": ("hubspot.upsertContact", "hubspot", {"email": "flowforge-test@example.com", "properties": {"firstname": "FlowForge", "lastname": "Test"}}),
  "gmail":   ("gmail.send",            "google",  {"to": arg, "subject": "FlowForge test " + stamp, "text": "Sent by the FlowForge gmail.send node."}),
  "sheets":  ("sheets.append",         "google",  {"spreadsheetId": arg, "range": "Sheet1!A1", "values": [stamp, "FlowForge test", "ok"]}),
}
if app not in steps: sys.exit("unknown app " + app)
if app in ("gmail", "sheets") and not arg: sys.exit(app + " needs a second value (see the top of this script)")
t, cred, params = steps[app]
print(json.dumps({"name": "App test: " + app, "definition": {"trigger": {"type": "manual"},
  "nodes": [{"id": app, "type": t, "credential": cred, "params": params, "retries": 0}], "edges": []}}))')

ID=$(call "$API/api/workflows" | APP="$APP" python3 -c 'import json,sys,os; n="App test: "+os.environ["APP"]; print(next((w["id"] for w in json.load(sys.stdin) if w["name"]==n), ""))')
if [ -n "$ID" ]; then call -X PUT "$API/api/workflows/$ID" -d "$BODY" >/dev/null
else ID=$(call -X POST "$API/api/workflows" -d "$BODY" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])'); fi

RUN=$(call -X POST "$API/api/workflows/$ID/run" -d '{}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["runId"])')
echo "Running $APP (run $RUN)..."
for _ in $(seq 1 30); do
  sleep 1
  OUT=$(call "$API/api/runs/$RUN" | python3 -c '
import json, sys
s = json.load(sys.stdin)["steps"]
if not s: print(""); sys.exit()
st = s[0]
print(("OK  " + json.dumps(st["output"])[:400]) if st["status"] == "succeeded" else ("FAILED  " + str(st["error"])[:400]))')
  if [ -n "$OUT" ]; then echo "$OUT"; exit 0; fi
  ERR=$(RUN="$RUN" call "$API/api/runs" | RUN="$RUN" python3 -c '
import json, os, sys
r = next((r for r in json.load(sys.stdin) if r["id"] == os.environ["RUN"]), None)
print("FAILED  " + str(r["error"]) if r and r["status"] == "failed" else "")')
  if [ -n "$ERR" ]; then echo "$ERR"; exit 0; fi
done
echo "Still running after 30 seconds. Check the Runs tab in FlowForge."
