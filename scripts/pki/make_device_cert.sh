#!/usr/bin/env bash
# Optional client-certificate mode (mTLS) for a device or for the edge->cloud channel.
# usage: scripts/pki/make_device_cert.sh <device_id>     -> secrets/pki/devices/<id>.{key,crt}
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "${1:-}" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "usage: $0 <device_id>"; exit 1; }
OUT=secrets/pki; mkdir -p $OUT/devices; umask 077
openssl ecparam -name prime256v1 -genkey -noout -out $OUT/devices/$1.key
openssl req -new -key $OUT/devices/$1.key -subj "/O=Qatra/CN=$1" -out $OUT/devices/$1.csr
printf "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\n" > $OUT/devices/$1.ext
openssl x509 -req -in $OUT/devices/$1.csr -CA $OUT/ca.crt -CAkey $OUT/ca.key -CAcreateserial -days 365 -sha256 -extfile $OUT/devices/$1.ext -out $OUT/devices/$1.crt
rm -f $OUT/devices/$1.csr $OUT/devices/$1.ext
echo "fingerprint (store it in device_credentials.cert_fingerprint):"
openssl x509 -in $OUT/devices/$1.crt -noout -fingerprint -sha256
