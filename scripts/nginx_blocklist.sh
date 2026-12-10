#!/usr/bin/env bash
# Renders active blocked IPs (scope cloud|both) into an nginx include. Needs a super_admin API token in $QATRA_TOKEN (short-lived: use a service-account-style admin).
set -euo pipefail
: "${QATRA_TOKEN:?set QATRA_TOKEN}"; API="${QATRA_API:-https://localhost/api/v1}"; OUT="${1:-/etc/nginx/qatra-blocklist.conf}"
curl -fsS -H "Authorization: Bearer $QATRA_TOKEN" "$API/security/blocked-ips" \
 | python3 -c 'import sys,json,ipaddress,datetime as d
now=d.datetime.now(d.timezone.utc)
for b in json.load(sys.stdin)["items"]:
    exp=b["expires_at"]
    if b["scope"] in ("cloud","both") and (exp is None or d.datetime.fromisoformat(exp.replace("Z","+00:00"))>now): print("deny %s;" % ipaddress.ip_address(b["ip"]))' > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"; nginx -t && nginx -s reload
