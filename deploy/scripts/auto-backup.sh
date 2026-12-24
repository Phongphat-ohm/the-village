#!/bin/sh
set -eu

RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
CRON_SCHEDULE="${BACKUP_CRON:-0 2 * * *}"

run_backup() {
  TS="$(date +%Y%m%d_%H%M%S)"
  TMP_FILE="/backups/village_pg_${TS}.sql.gz.tmp"
  OUT_FILE="/backups/village_pg_${TS}.sql.gz"
  if pg_dump "$DATABASE_URL" --clean --if-exists | gzip -9 > "$TMP_FILE"; then
    mv "$TMP_FILE" "$OUT_FILE"
    chmod 600 "$OUT_FILE"
    echo "[auto-backup] Created $OUT_FILE (mode 0600)"
    find /backups -name "village_pg_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete || true
  else
    rm -f "$TMP_FILE"
    echo "[auto-backup] ERROR: pg_dump failed" >&2
    return 1
  fi
}

if [ "${1:-}" = "--once" ]; then
  run_backup
  exit 0
fi

echo "$CRON_SCHEDULE /bin/sh /auto-backup.sh --once" > /etc/crontabs/root
echo "[auto-backup] Scheduled PostgreSQL backup: $CRON_SCHEDULE (retention: ${RETENTION_DAYS}d)"
exec crond -f -l 6
