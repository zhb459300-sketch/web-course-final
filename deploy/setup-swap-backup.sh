#!/usr/bin/env bash
# Run as root on the project's Ubuntu server. Does not read passwords into output.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo.' >&2; exit 1; }
if ! swapon --noheadings --show=NAME | grep -qx /swapfile; then
  if [[ -e /swapfile ]]; then
    echo '/swapfile already exists but is inactive; inspect it before proceeding.' >&2
    exit 1
  fi
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi
grep -Eq '^/swapfile[[:space:]]' /etc/fstab || printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
printf 'vm.swappiness=10\n' > /etc/sysctl.d/90-campus-swap.conf
sysctl -p /etc/sysctl.d/90-campus-swap.conf
install -d -m 700 /var/backups/campus-repair
cat > /usr/local/sbin/campus-repair-backup <<'BACKUP'
#!/usr/bin/env bash
set -euo pipefail
umask 077
exec 9>/run/lock/campus-repair-backup.lock
flock -n 9 || exit 0
base=/var/backups/campus-repair
stamp=$(date -u +%Y%m%dT%H%M%SZ)
work=$(mktemp -d "$base/.partial.XXXXXX")
cleanup() { rm -rf -- "$work"; }
trap cleanup EXIT
was_active=false
if systemctl is-active --quiet campus-repair; then was_active=true; fi
restart() { if "$was_active"; then systemctl start campus-repair; fi; }
trap 'restart; cleanup' EXIT
# Briefly stop writes so the SQL and attachment files belong to one consistent snapshot.
if "$was_active"; then systemctl stop campus-repair; fi
mysqldump --single-transaction --routines --triggers --events --no-tablespaces --set-gtid-purged=OFF campus_repair | gzip > "$work/database.sql.gz"
tar -czf "$work/uploads.tar.gz" -C /var/lib/campus-repair uploads
restart
was_active=false
gzip -t "$work/database.sql.gz"
tar -tzf "$work/uploads.tar.gz" >/dev/null
(cd "$work"; sha256sum database.sql.gz uploads.tar.gz > SHA256SUMS)
printf 'UTC snapshot: %s\nDatabase: campus_repair\n' "$stamp" > "$work/manifest.txt"
mv "$work" "$base/$stamp"
trap - EXIT
# Keep 14 days of successful snapshots. Ignore partial directories.
find "$base" -mindepth 1 -maxdepth 1 -type d -name '20*T*Z' -mtime +14 -exec rm -rf -- {} +
echo "Backup completed: $base/$stamp"
BACKUP
chmod 700 /usr/local/sbin/campus-repair-backup
cat > /etc/systemd/system/campus-repair-backup.service <<'SERVICE'
[Unit]
Description=Campus repair database and pictures backup
After=mysql.service
Requires=mysql.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/campus-repair-backup
TimeoutStartSec=10min
UMask=0077
SERVICE
cat > /etc/systemd/system/campus-repair-backup.timer <<'TIMER'
[Unit]
Description=Daily campus repair backup at 03:00 Shanghai time
[Timer]
OnCalendar=*-*-* 03:00:00 Asia/Shanghai
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
TIMER
systemctl daemon-reload
systemctl enable --now campus-repair-backup.timer
systemctl start campus-repair-backup.service
swapon --show
systemctl list-timers campus-repair-backup.timer --no-pager
