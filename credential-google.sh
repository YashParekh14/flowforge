#!/usr/bin/env bash
# Usage: ./credential-google.sh [name]   (default name: google)
# Saves a Google OAuth credential that FlowForge refreshes by itself.
# Asks for the client ID, client secret and refresh token without echoing the secrets.
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./.env; set +a
NAME="${1:-google}"
read -rp  "Client ID: " CID
read -rsp "Client secret: " CSEC; echo
read -rsp "Refresh token: " RT; echo
CID="$CID" CSEC="$CSEC" RT="$RT" python3 -c '
import json, os
s = lambda k: os.environ[k].strip()
print(json.dumps({"data": {"client_id": s("CID"), "client_secret": s("CSEC"), "refresh_token": s("RT"),
  "token_url": "https://oauth2.googleapis.com/token", "expires_at": 0},
  "allowedHosts": ["gmail.googleapis.com", "sheets.googleapis.com"]}))' |
  curl -fsS -X PUT "http://localhost:${PORT:-3000}/api/credentials/$NAME" \
    -H @<(printf 'authorization: Bearer %s' "$ADMIN_TOKEN") -H 'content-type: application/json' -d @-; echo
