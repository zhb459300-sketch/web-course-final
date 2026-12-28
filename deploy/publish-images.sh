#!/usr/bin/env bash
# Stage this script with app.jar, app.js, style.css and their SHA256SUMS.
# Run --check as deploy. Publication requires a local sudo prompt.
set -Eeuo pipefail
cd "$(dirname "$(readlink -f "$0")")"
jar=/opt/campus-repair/app.jar
web=/var/www/campus-repair
url=http://127.0.0.1:8080/api/v1/auth/csrf
check_health() {
  systemctl is-active --quiet campus-repair &&
    curl -fs --max-time 4 "$url" >/dev/null
}
wait_ready() {
  for attempt in {1..60}; do
    if check_health; then return 0; fi
    sleep 1
  done
  return 1
}
verify_current() {
  sha256sum --check <<'BASELINE'
df0f7e7120edd727d75960e8f776bc2d6b3a8b1211d6659c1d07c9964a1d7003  /opt/campus-repair/app.jar
25f5e9b64f063e55c437a681854086f74fb5a628352246b7047c49e0a8eb24b8  /var/www/campus-repair/app.js
f43940b6f7dbd77ccde0c24ed4c6fc765f7cd6219259ba887c86a7b5a81132ed  /var/www/campus-repair/style.css
BASELINE
}
matches() {
  cmp -s app.jar "$jar" && cmp -s app.js "$web/app.js" && cmp -s style.css "$web/style.css"
}
if matches; then
  check_health
  echo "Already installed."
  exit 0
fi
sha256sum app.jar app.js style.css | cmp - SHA256SUMS
verify_current
check_health
if [[ ${1:-} == --check ]]; then echo "Preflight passed."; exit 0; fi
[[ $# == 0 && $EUID == 0 ]] || { echo 'Run with sudo bash publish-images.sh'; exit 1; }
umask 077
exec 9>/run/lock/campus-repair-backup.lock
flock -n 9 || { echo 'Backup or publication in progress. Retry later.'; exit 1; }
verify_current
backup=$(mktemp -d /var/backups/campus-images.XXXXXXXX)
cp "$jar" "$web/app.js" "$web/style.css" "$backup/"
echo "Rollback files: $backup"
replace() {
  local tmp
  tmp=$(mktemp "$2.images.XXXXXXXX")
  install -o root -g root -m 0644 "$1" "$tmp"
  mv -fT "$tmp" "$2"
}
rollback() {
  trap - ERR INT TERM HUP
  echo "Release interrupted, restoring previous files."
  replace "$backup/app.jar" "$jar"
  replace "$backup/app.js" "$web/app.js"
  replace "$backup/style.css" "$web/style.css"
  systemctl restart campus-repair
  wait_ready && verify_current && echo "Rollback OK"
  exit 1
}
trap rollback ERR INT TERM HUP
replace app.jar "$jar"
systemctl restart campus-repair
wait_ready
replace style.css "$web/style.css"
replace app.js "$web/app.js"
matches
check_health
trap - ERR INT TERM HUP
echo "Release OK"
