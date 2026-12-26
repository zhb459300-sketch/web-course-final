#!/usr/bin/env bash
set -euo pipefail
cd /home/deploy/repair-retention-v1
jar=/opt/campus-repair/app.jar
js=/var/www/campus-repair/app.js
new=campus-repair-0.1.0.jar
sha256sum --check <<'FILES'
df0f7e7120edd727d75960e8f776bc2d6b3a8b1211d6659c1d07c9964a1d7003  campus-repair-0.1.0.jar
f40f8b9daa881cccf25ce61dfc7dd45118480bd9e810b1da3cef71b8f4d56e55  app.js
7fe51820a3b93d8e0d1c1375574d81df65557fe1517666d67a6a67672570beb3  app.before.jar
a1c5ad26b88af9855d1b996b18cae9fc55fd7a7e6b62aae8434fdfcf0a366151  app.before.js
FILES
if cmp -s "$new" "$jar" && cmp -s app.js "$js"; then
  systemctl is-active campus-repair
  echo "Already installed."
  exit 0
fi
cmp app.before.jar "$jar"
cmp app.before.js "$js"
systemctl is-active campus-repair
command -v curl >/dev/null
curl --fail --silent --max-time 5 http://127.0.0.1:8080/api/v1/auth/csrf >/dev/null
if [[ ${1:-} == --check ]]; then echo "Preflight passed."; exit 0; fi
sudo -v
replace() {
  sudo install -o root -g root -m 0644 "$1" "$2.retention-new"
  sudo mv -fT "$2.retention-new" "$2"
}
wait_for_app() {
  for i in {1..60}; do
    if curl -fs --max-time 2 http://127.0.0.1:8080/api/v1/auth/csrf >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
rollback() {
  trap - ERR INT TERM HUP
  echo "Release failed, restoring previous files."
  replace app.before.js "$js"
  replace app.before.jar "$jar"
  sudo systemctl restart campus-repair
  wait_for_app && echo "Previous application restarted."
  exit 1
}
trap rollback ERR INT TERM HUP
replace "$new" "$jar"
sudo systemctl restart campus-repair
wait_for_app
test "$(curl -s --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/v1/order-retention)" = 401
replace app.js "$js"
cmp "$new" "$jar"
cmp app.js "$js"
systemctl is-active campus-repair
trap - ERR INT TERM HUP
echo "Release OK"
