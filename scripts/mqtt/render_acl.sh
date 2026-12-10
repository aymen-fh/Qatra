#!/usr/bin/env bash
# usage: scripts/mqtt/render_acl.sh <farm_id>   -> writes infra/mosquitto/acl (git-ignored)
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "${1:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: $0 <farm_id>  (letters, digits, - and _ only)"; exit 1; }
sed "s/@FARM_ID@/$1/g" infra/mosquitto/acl.template > infra/mosquitto/acl
echo "wrote infra/mosquitto/acl for farm $1"
