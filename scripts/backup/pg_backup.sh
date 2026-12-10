#!/usr/bin/env bash
# Nightly PostgreSQL backup (cron: 15 2 * * * /opt/qatra/scripts/backup/pg_backup.sh). Keeps 14 days. Encrypts with a passphrase file (AES-256).
set -euo pipefail
: "${PGHOST:=localhost}" "${PGUSER:=qatra_owner}" "${PGDATABASE:=qatra}" "${BACKUP_DIR:=/var/backups/qatra}" "${BACKUP_PASS_FILE:=/etc/qatra/backup.pass}"
mkdir -p "$BACKUP_DIR"; umask 077
f="$BACKUP_DIR/qatra-$(date +%Y%m%d-%H%M%S).dump.enc"
pg_dump -Fc "$PGDATABASE" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$BACKUP_PASS_FILE" -out "$f"
sha256sum "$f" > "$f.sha256"
find "$BACKUP_DIR" -name 'qatra-*.enc*' -mtime +14 -delete
# Evidence blobs are already AES-GCM encrypted; copy them with their key:  rsync -a "$EVIDENCE_DIR/" backup-host:/qatra/evidence/   (keep the evidence key OFF the same host)
echo "ok $f"
