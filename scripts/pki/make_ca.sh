#!/usr/bin/env bash
# Private CA + broker server certificate (ECDSA P-256). Output: secrets/pki/ (git-ignored).
# usage: scripts/pki/make_ca.sh "DNS:localhost,IP:127.0.0.1,DNS:qatra-gw.local"     (SANs of the broker)
set -euo pipefail
cd "$(dirname "$0")/../.."
SAN="${1:-DNS:localhost,IP:127.0.0.1}"
OUT=secrets/pki; mkdir -p "$OUT"; umask 077
if [[ ! -f $OUT/ca.key ]]; then
  openssl ecparam -name prime256v1 -genkey -noout -out $OUT/ca.key
  openssl req -x509 -new -key $OUT/ca.key -sha256 -days 3650 -subj "/O=Qatra/CN=Qatra Private CA" -out $OUT/ca.crt \
    -config <(printf "[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Qatra Private CA\n[v3]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n")
fi
openssl ecparam -name prime256v1 -genkey -noout -out $OUT/server.key
openssl req -new -key $OUT/server.key -subj "/O=Qatra/CN=qatra-mqtt" -out $OUT/server.csr
printf "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n" "$SAN" > $OUT/server.ext
openssl x509 -req -in $OUT/server.csr -CA $OUT/ca.crt -CAkey $OUT/ca.key -CAcreateserial -days 825 -sha256 -extfile $OUT/server.ext -out $OUT/server.crt
rm -f $OUT/server.csr $OUT/server.ext
echo "CA:     $OUT/ca.crt  (public: copy to every device / gateway)"
echo "Server: $OUT/server.crt + server.key (broker only)"
