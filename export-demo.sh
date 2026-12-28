#!/usr/bin/env bash
# Usage: ./export-demo.sh            (FlowForge must be running)
# Saves workflows, recorded runs and three AI-generated sample workflows to
# demo-export.json for the public demo. Credentials are never included.
# Generating the three samples calls Claude once each (a few cents).
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./.env; set +a
API="http://localhost:${PORT:-3000}"
OUT="${1:-demo-export.json}"
API="$API" ADMIN_TOKEN="$ADMIN_TOKEN" OUT="$OUT" python3 - <<'EOF'
import json, os, urllib.request
API, TOKEN = os.environ["API"], os.environ["ADMIN_TOKEN"]
def call(path, body=None):
    req = urllib.request.Request(API + path, method="POST" if body is not None else "GET",
        data=None if body is None else json.dumps(body).encode(),
        headers={"authorization": "Bearer " + TOKEN, "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)

PROMPTS = [
    "When a new lead arrives by webhook, classify it as hot, warm or cold. If it is hot, draft a friendly reply, ask me to approve it, then post it to Slack #leads.",
    "Every weekday at 9am, summarise yesterday's support tickets from our API and post the summary to Slack.",
    "When a new customer signs up by webhook, create them in Stripe and HubSpot, then add a row to our Google Sheet.",
]
data = {"nodeTypes": call("/api/node-types"), "workflows": [], "runs": [], "generated": []}
for w in call("/api/workflows"):
    w.pop("webhook_key", None)
    data["workflows"].append(w)
for r in call("/api/runs"):
    r["steps"] = call("/api/runs/" + r["id"])["steps"]
    data["runs"].append(r)
for p in PROMPTS:
    try:
        g = call("/api/generate", {"prompt": p})
        data["generated"].append({"prompt": p, "name": g["name"], "definition": g["definition"]})
        print("generated:", g["name"])
    except Exception as e:
        print("generate failed:", e)
json.dump(data, open(os.environ["OUT"], "w"), indent=1, default=str)
print(f"saved {len(data['workflows'])} workflows, {len(data['runs'])} runs to {os.environ['OUT']}")
EOF
