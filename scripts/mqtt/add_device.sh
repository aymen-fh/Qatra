#!/usr/bin/env bash
# usage: scripts/mqtt/add_device.sh <device_id>   (needs mosquitto_passwd: apt install mosquitto-clients mosquitto)
# Creates/updates the device in infra/mosquitto/passwd and prints the password ONCE (it is never stored in clear text).
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "${1:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: $0 <device_id>"; exit 1; }
PW=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)
touch infra/mosquitto/passwd
mosquitto_passwd -b infra/mosquitto/passwd "$1" "$PW"
echo "device: $1"
echo "password (shown once, put it in the device NVS / EDGE .env): $PW"
