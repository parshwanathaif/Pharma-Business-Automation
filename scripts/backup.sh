#!/usr/bin/env bash
# Logical PostgreSQL backup + private document storage archive.
# Usage: DATABASE_URL=... STORAGE_LOCAL_DIR=./storage BACKUP_DIR=/var/backups/pls scripts/backup.sh
# Schedule daily (cron) and copy BACKUP_DIR off-site. Restore: pg_restore -d <db> <file>.dump
set -euo pipefail
BACKUP_DIR="${BACKUP_DIR:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
DB_URL="${DATABASE_URL%%\?*}"
pg_dump --format=custom --no-owner --file "$BACKUP_DIR/pls-db-$STAMP.dump" "$DB_URL"
if [ -d "${STORAGE_LOCAL_DIR:-./storage}" ]; then
  tar -czf "$BACKUP_DIR/pls-storage-$STAMP.tar.gz" -C "${STORAGE_LOCAL_DIR:-./storage}" .
fi
find "$BACKUP_DIR" -name 'pls-*' -mtime +"${RETENTION_DAYS:-30}" -delete
echo "Backup complete: $BACKUP_DIR (stamp $STAMP)"
