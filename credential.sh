#!/usr/bin/env bash
# Usage: ./credential.sh slack slack.com      (asks for the token without echoing it)
set -euo pipefail
cd "$(dirname "$0")"; set -a; . ./.env; set +a
read -rsp "Token for $1: " TOKEN; echo
# Spaces copied around a token are a common cause of "invalid key", so they are trimmed.
TOKEN="$TOKEN" HOST="$2" python3 -c '
import json, os
print(json.dumps({"data": {"token": os.environ["TOKEN"].strip()}, "allowedHosts": [os.environ["HOST"].strip()]}))' |
  curl -fsS -X PUT "http://localhost:${PORT:-3000}/api/credentials/$1" \
    -H @<(printf 'authorization: Bearer %s' "$ADMIN_TOKEN") -H 'content-type: application/json' -d @-; echo
