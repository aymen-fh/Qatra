#!/usr/bin/env bash
# Restore into an EMPTY database:  scripts/backup/pg_restore.sh /var/backups/qatra/qatra-XXXX.dump.enc qatra_restore
set -euo pipefail
f="${1:?backup file}"; db="${2:?target database (must exist and be empty)}"; : "${BACKUP_PASS_FILE:=/etc/qatra/backup.pass}"
sha256sum -c "$f.sha256"
openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:$BACKUP_PASS_FILE" -in "$f" | pg_restore --no-owner -d "$db"
echo "restored; now run: alembic current  and  GET /security/audit-logs/verify-chain + /security/custody/verify-chain"
